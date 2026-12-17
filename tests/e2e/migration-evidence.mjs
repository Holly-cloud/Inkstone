import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { openStore } from '../../src/desktop/storage/store.mjs';
import { seed } from '../../src/project/example-project.js';

const root = 'C:/Users/holly/Documents/Palace/Inkstone';
const out = join(root, 'tests', 'artifacts', 'migration-evidence');
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'inkstone-migration-evidence-'));
const baseline = join(work, 'baseline');
mkdirSync(baseline);
const zip = join(work, 'baseline.zip');
execFileSync('git', ['archive', '--format=zip', '-o', zip, 'HEAD'], { cwd: root });
execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Expand-Archive -LiteralPath "' + zip + '" -DestinationPath "' + baseline + '" -Force'], { stdio: 'inherit' });
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_.*)$/u.test(key)));
const executable = (await import('electron')).default;

const sample = structuredClone(seed.projects[0]);
sample.id = 'evidence-work';
sample.title = '验收样书';
const sampleSnapshot = { projects: [sample], projectId: sample.id, chapterId: sample.chapters[0]?.id ?? '' };
function seedProfile(profile) {
  mkdirSync(profile, { recursive: true });
  const db = openStore(join(profile, 'writing.sqlite'));
  try { db.putSnapshot(JSON.stringify(sampleSnapshot), 0); } finally { db.close(); }
}

async function launch(appRoot, profile, { transport = false, envExtra = {} } = {}) {
  const args = transport
    ? [join(root, 'tests/fixtures/transport-entry.mjs'), '--inkstone-test-transports', '--user-data-dir=' + profile]
    : [appRoot, '--user-data-dir=' + profile];
  const app = await electron.launch({ executablePath: executable, args, cwd: transport ? root : appRoot, env: { ...env, ...envExtra } });
  const page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setContentSize(1424, 921);
    win.center();
  });
  await page.waitForTimeout(200);
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  if (size.width !== 1424 || size.height !== 921) throw new Error('窗口内容尺寸不是 1424x921：' + JSON.stringify(size));
  return { app, page };
}

async function shot(page, name) {
  await page.screenshot({ path: join(out, name), animations: 'disabled' });
  console.log('shot', name);
}

try {
  // 改前：基线 开书弹窗 + 同一作品写作准备
  const beforeProfile = join(work, 'before-profile'); seedProfile(beforeProfile);
  const before = await launch(baseline, beforeProfile);
  try {
    await before.page.locator('.home').waitFor();
    await before.page.locator('.home [data-action="new-project"]').click();
    await before.page.locator('dialog[open]').getByRole('heading', { name: '开书', exact: true }).waitFor();
    await shot(before.page, '01-open-book-before-1424x921.png');
    await before.page.keyboard.press('Escape');
    await before.page.locator('.home button.home-card').first().click();
    await before.page.locator('.page-rail').waitFor();
    await shot(before.page, '03-writing-prep-before-1424x921.png');
  } finally { await before.app.close(); }

  // 改后：同作品快照 开书弹窗（含迁书写作）+ 同作品写作准备回归
  const afterProfile = join(work, 'after-profile'); seedProfile(afterProfile);
  const after = await launch(root, afterProfile);
  try {
    await after.page.locator('.home').waitFor();
    await after.page.locator('.home [data-action="new-project"]').click();
    await after.page.locator('dialog[open]').getByRole('heading', { name: '开书', exact: true }).waitFor();
    await shot(after.page, '02-open-book-after-1424x921.png');
    await after.page.locator('dialog[open] input[name="mode"][value="migrationSource"]').check();
    await shot(after.page, '02b-open-book-after-migration-source-1424x921.png');
    await after.page.keyboard.press('Escape');
    await after.page.locator('.home button.home-card').first().click();
    await after.page.locator('.page-rail').waitFor();
    await shot(after.page, '04-writing-prep-after-1424x921.png');
  } finally { await after.app.close(); }

  // 改后：迁书新界面（合成文本 + 模型桩，隔离数据目录）
  const migProfile = join(work, 'mig-profile'); mkdirSync(migProfile, { recursive: true });
  const file = join(work, '原书.txt');
  writeFileSync(file, '第一章 潮起\n' + '青岚宗的晨钟响了三遍，林阿九背着旧木匣走进山门，石阶上还留着昨夜的水光。'.repeat(6) + '\n第二章 试剑\n' + '演武场上风声很紧，少年握紧木剑，面对师兄的追问，他把那页残缺的旧账收进袖中。'.repeat(6) + '\n第三章 收束\n' + '长老在灯下翻开旧案卷宗，终于说出当年那场比试的真相，众人一时沉默。'.repeat(6) + '……（未完待续）', 'utf8');
  const mig = await launch(root, migProfile, { transport: true, envExtra: { ZHIJIAN_MIGRATION_STUB: '' } });
  try {
    const page = mig.page;
    await page.locator('.home').waitFor();
    await page.locator('.home [data-action="new-project"]').click();
    const dialog = page.locator('dialog[open]');
    await dialog.getByLabel('书名').fill('迁书界面验收');
    await dialog.locator('input[name="mode"][value="migration20"]').check();
    await dialog.getByRole('button', { name: '开书', exact: true }).click();
    await page.locator('#migration-card').waitFor();
    await shot(page, '05-migration-step1-import-1424x921.png');
    await page.locator('#migration-source-file').setInputFiles(file);
    await page.locator('#migration-card').getByText('切章预览').waitFor();
    await page.locator('#migration-card .mig-warnings').filter({ hasText: /未收束|未完结/ }).waitFor();
    await shot(page, '06-migration-step1-preview-1424x921.png');
    await page.getByRole('button', { name: '保存切章结果', exact: true }).click();
    await page.getByRole('button', { name: '开始分析', exact: true }).waitFor();
    await page.getByRole('button', { name: '开始分析', exact: true }).click();
    await page.locator('dialog[open]').waitFor();
    await shot(page, '07-migration-step2-send-confirm-1424x921.png');
    await page.locator('dialog[open] button[type="submit"]').click();
    await page.locator('#migration-card').getByText('蓝图候选（确认前可剔除条目并补充说明）').waitFor({ timeout: 60000 });
    await shot(page, '08-migration-step2-blueprint-1424x921.png');
    await page.getByRole('button', { name: '确认蓝图', exact: true }).click();
    await page.locator('#migration-new-genre').waitFor();
    await page.locator('#migration-new-genre').fill('奇幻');
    await page.locator('#migration-premise').fill('记忆会流失的修复师，在公开校验仪式上复原被篡改的契约，揭开旧案。');
    await page.locator('#migration-world-direction').fill('契约力量必须支付可追溯的记忆代价');
    await shot(page, '09-migration-step3-new-settings-1424x921.png');
    await page.getByRole('button', { name: '生成重构方案', exact: true }).click();
    await page.locator('dialog[open]').waitFor();
    await page.locator('dialog[open] button[type="submit"]').click();
    await page.locator('#migration-card').getByRole('heading', { name: '重构方案草案' }).waitFor({ timeout: 60000 });
    await shot(page, '10-migration-step3-mapping-draft-1424x921.png');
    await page.locator('.mig-edit-mapping summary').scrollIntoViewIfNeeded();
    await page.locator('.mig-edit-mapping summary').click();
    await page.locator('#migration-map-conflict').waitFor();
    await shot(page, '12-migration-step3-mapping-edit-1424x921.png');
    await page.getByRole('button', { name: '确认新设定与映射', exact: true }).click();
    await page.locator('#formal-preparation-card').waitFor();
    await page.locator('#formal-preparation-card').getByText('已套用迁书蓝图').waitFor();
    await shot(page, '11-migration-preparation-applied-1424x921.png');
  } finally { await mig.app.close(); }
  console.log('evidence-dir', out);
} finally {
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
