import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { openStore } from '../../src/desktop/storage/store.mjs';
import { seed } from '../../src/project/example-project.js';
import { extractZip } from './helpers/platform.mjs';
import { openPrepCard } from '../fixtures/desktop-work.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const out = join(root, 'tests', 'artifacts', 'migration-evidence');
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'inkstone-migration-evidence-'));
const baseline = join(work, 'baseline');
mkdirSync(baseline);
const zip = join(work, 'baseline.zip');
execFileSync('git', ['archive', '--format=zip', '-o', zip, 'HEAD'], { cwd: root });
extractZip(zip, baseline);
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

async function openMigrationSettings(page) {
  if (await page.locator('.wb-overlay').count()) {
    await page.keyboard.press('Escape');
    await page.locator('.wb-overlay').first().waitFor({ state: 'detached' });
  }
  await page.locator('.archive-btn').click();
  await page.locator('.wb-archive-drawer').waitFor();
  await page.locator('.wb-archive-drawer [data-action="wb-secondary"][data-value="migration"]').click();
  await page.locator('.wb-secondary-drawer #migration-card').waitFor();
}

try {
  // 改前：基线 开书弹窗 + 同一作品写作准备
  const beforeProfile = join(work, 'before-profile'); seedProfile(beforeProfile);
  const before = await launch(baseline, beforeProfile);
  try {
    await before.page.locator('.home').waitFor();
    await before.page.locator('.home [data-action="new-project"]').click();
    const beforeDialog = before.page.locator('dialog[open]');
    await beforeDialog.locator('[name="modeFamily"]').first().waitFor();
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
    const afterDialog = after.page.locator('dialog[open]');
    await afterDialog.locator('[name="modeFamily"]').first().waitFor();
    await shot(after.page, '02-open-book-after-1424x921.png');
    await afterDialog.locator('[name="modeFamily"][value="migration"]').check();
    await afterDialog.locator('[name="chapterCount"][value="migrationSource"]').check();
    await shot(after.page, '02b-open-book-after-migration-source-1424x921.png');
    await after.page.keyboard.press('Escape');
    await after.page.locator('.home button.home-card').first().click();
    await after.page.locator('.wb').waitFor();
    await shot(after.page, '04-writing-prep-after-1424x921.png');
  } finally { await after.app.close(); }

  // 改后：迁书第 3 步单张「检查新书设定」流程（合成文本 + 模型桩，隔离数据目录）
  const migProfile = join(work, 'mig-profile'); mkdirSync(migProfile, { recursive: true });
  const file = join(work, '原书.txt');
  writeFileSync(file, '第一章 潮起\n' + '青岚宗的晨钟响了三遍，林阿九背着旧木匣走进山门，石阶上还留着昨夜的水光。'.repeat(6) + '\n第二章 试剑\n' + '演武场上风声很紧，少年握紧木剑，面对师兄的追问，他把那页残缺的旧账收进袖中。'.repeat(6) + '\n第三章 收束\n' + '长老在灯下翻开旧案卷宗，终于说出当年那场比试的真相，众人一时沉默。'.repeat(6) + '……（未完待续）', 'utf8');
  const mig = await launch(root, migProfile, { transport: true, envExtra: { ZHIJIAN_MIGRATION_STUB: 'map-slow' } });
  try {
    const page = mig.page;
    await page.locator('.home').waitFor();
    await page.locator('.home [data-action="new-project"]').click();
    const dialog = page.locator('dialog[open]');
    await dialog.locator('[name="modeFamily"][value="migration"]').check();
    await dialog.locator('[name="chapterCount"][value="migration20"]').check();
    await dialog.locator('[data-create-next]').click();
    await dialog.locator('.step[data-step="info"]').waitFor();
    await dialog.getByLabel('书名').fill('迁书界面验收');
    await dialog.getByRole('button', { name: '新建作品', exact: true }).click();
    await page.locator('#migration-card').waitFor();
    await shot(page, '05-migration-step1-import-1424x921.png');
    await page.locator('#migration-source-file').setInputFiles(file);
    await page.locator('#migration-card').getByText('章节预览与调整').waitFor();
    await page.locator('#migration-card .mig-warnings').filter({ hasText: /未收束|未完结/ }).waitFor();
    await shot(page, '06-migration-step1-preview-1424x921.png');
    await page.getByRole('button', { name: '保存章节结果', exact: true }).click();
    await page.getByRole('button', { name: '开始 AI 读书', exact: true }).waitFor();
    await page.getByRole('button', { name: '开始 AI 读书', exact: true }).click();
    await page.locator('#migration-card').getByText('旧书结构（待确认）').waitFor({ timeout: 60000 });
    await shot(page, '08-migration-step2-blueprint-1424x921.png');
    await page.getByRole('button', { name: '确认旧书结构', exact: true }).click();
    await page.locator('[data-migration-settings-view="choose"]').waitFor();
    await page.locator('#migration-card').getByRole('heading', { name: '选一种写法，按这条路走', exact: true }).waitFor();
    await shot(page, '09-migration-step3-choose-1424x921.png');
    await page.locator('[data-action="migration-settings-mode"][data-value="self"]').click();
    await page.locator('[data-migration-settings-view="form"][data-migration-settings-mode="self"]').waitFor();
    await page.locator('#migration-new-genre').fill('奇幻');
    await page.locator('#migration-premise').fill('记忆会流失的修复师，在公开校验仪式上复原被篡改的契约，揭开旧案。');
    await page.locator('#migration-world-direction').fill('契约力量必须支付可追溯的记忆代价');
    await page.locator('#migration-protagonist').fill('修复行会的年轻抄录员沈砚');
    await page.locator('#migration-characters').fill('沈砚：抄录员；陆衡：审查官');
    const evidenceIdeaFold = page.locator('[data-migration-settings-view="form"] details.ui-opt-fold').filter({ hasText: '核心创意' });
    await evidenceIdeaFold.locator('summary').click();
    await page.locator('#migration-idea').fill('失忆的修复师靠公开校验复原被篡改的契约，一边查旧案，一边保住师妹的记忆。');
    await page.evaluate(() => { const scroller = document.querySelector('.main-scroll'); if (scroller) scroller.scrollTop = 0; });
    await shot(page, '09-migration-step3-self-1424x921.png');

    // 点一次主按钮：只调用 1 次 migration-map，真实进度后进入唯一检查页
    await page.getByRole('button', { name: '下一步：生成并检查新书设定', exact: true }).click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '生成新书设定不弹确认框');
    await page.locator('[data-migration-map-live]').waitFor({ timeout: 10000 });
    await page.locator('.task-trigger').click();
    await page.locator('.task-panel').waitFor();
    await page.locator('.task-panel .task-view[data-task-state="running"]').filter({ hasText: '生成新书设定' }).waitFor();
    await shot(page, '13-migration-task-map-running-1424x921.png');
    const readView = page.locator('[data-migration-settings-view="read"]');
    await readView.waitFor({ timeout: 30000 });
    await page.locator('.task-panel .task-view[data-task-state="done"]').filter({ hasText: '生成新书设定' }).first().waitFor();
    await shot(page, '14-migration-task-map-done-1424x921.png');
    await page.locator('.task-panel [data-action="close-task-panel"]').click();
    await page.locator('.task-panel').waitFor({ state: 'detached' });

    // 单张检查页：四张固定阅读卡、每张初始可见修改、唯一主操作、无旧入口
    await readView.getByRole('heading', { name: '检查新书设定', exact: true }).waitFor();
    assert.equal(await readView.locator('.ui-check-card').count(), 4, '四张固定阅读卡');
    assert.equal(await readView.locator('.ui-check-card .ui-card-edit-btn').count(), 4, '四张卡初始都有修改按钮');
    for (const key of ['genre', 'premise', 'world', 'cast']) {
      assert.equal(await readView.locator('[data-settings-card="' + key + '"] .ui-card-edit-btn').isVisible(), true, key + ' 修改按钮可见');
    }
    const rail = page.locator('[data-migration-settings-view="read"] [data-info-rail]');
    assert.equal(await rail.locator('.ui-info-rail-item').count(), 4, '右侧只列 01-04 目录');
    assert.equal(await rail.locator('[data-info-rail-actions] [data-action="migration-confirm-mapping"]').count(), 1, '唯一主操作');
    assert.equal((await rail.locator('[data-info-rail-actions] [data-action="migration-confirm-mapping"]').innerText()).trim(), '下一步：准备与写作');
    assert.equal(await rail.locator('[data-info-rail-actions] [data-action="migration-confirm-mapping"]').isDisabled(), false);
    const readingText = await readView.innerText();
    for (const removed of ['重构对照', '新旧对比', '角色作用对照', '读者期待与回报', '每章写作安排预览', '结构校验码', '记录详情', '待确认', '待补齐', '缺少核心内容', '返回修改', '查看准备进度', '改写设定', '随时可改', '新书设定草案']) {
      assert.equal(readingText.includes(removed), false, '检查页不出现旧内容：' + removed);
    }
    assert.equal(await readView.locator('[data-migration-rewrite-toggle], .ui-pen-button, .ui-info-rail-overview, [data-info-rail-top]').count(), 0);
    await page.evaluate(() => { const scroller = document.querySelector('.main-scroll'); if (scroller) scroller.scrollTop = 0; });
    await shot(page, '09b-migration-step3-reading-1424x921.png');
    // 常驻侧栏与唯一主按钮：滚动到正文中部与底部仍可见
    await page.evaluate(() => { const s = document.querySelector('.main-scroll'); s.scrollTop = Math.round((s.scrollHeight - s.clientHeight) * 0.5); });
    await page.waitForTimeout(200);
    await shot(page, '09d-migration-step3-reading-scrolled-mid-1424x921.png');
    await page.evaluate(() => { const s = document.querySelector('.main-scroll'); s.scrollTop = s.scrollHeight; });
    await page.waitForTimeout(200);
    await shot(page, '09e-migration-step3-reading-scrolled-bottom-1424x921.png');
    await page.evaluate(() => { const s = document.querySelector('.main-scroll'); if (s) s.scrollTop = 0; });
    await page.waitForTimeout(150);

    // 原地编辑态：与阅读态同版式，底部取消/保存修改；保存只更新该卡
    await page.locator('[data-action="migration-card-edit"][data-value="premise"]').click();
    const premiseEditor = page.locator('#migration-premise');
    await premiseEditor.waitFor();
    await shot(page, '09f-migration-step3-inline-edit-1424x921.png');
    await premiseEditor.fill('记忆会流失的修复师，在公开校验仪式上复原被篡改的契约，揭开旧案。（证据修订）');
    await page.getByRole('button', { name: '保存修改', exact: true }).click();
    await premiseEditor.waitFor({ state: 'detached' });
    assert.match(await readView.locator('[data-settings-card="premise"]').innerText(), /证据修订/);

    // 划选添加批注态与带批注阅读态
    await page.evaluate(() => {
      const body = document.querySelector('#migration-card [data-settings-card="premise"] .ui-reading-card-body .ui-read-prose p');
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      const quote = '公开校验仪式';
      let node;
      while ((node = walker.nextNode())) {
        const index = node.textContent.indexOf(quote);
        if (index >= 0) {
          const range = document.createRange();
          range.setStart(node, index);
          range.setEnd(node, index + quote.length);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
          return;
        }
      }
    });
    await page.locator('#migration-annotation-bar button').waitFor();
    await shot(page, '09g-migration-step3-annotation-select-1424x921.png');
    await page.locator('#migration-annotation-bar button').click();
    await page.locator('#migration-annotation-input').fill('公开校验仪式的规则可以再具体些，写清代价。');
    await page.getByRole('button', { name: '保存批注', exact: true }).click();
    await page.locator('#migration-card [data-settings-card="premise"] .ui-annotation-item').waitFor();
    await shot(page, '09h-migration-step3-annotated-1424x921.png');
    await page.locator('#migration-card [data-action="migration-annotation-delete"]').click();
    await page.locator('#migration-card [data-settings-card="premise"] .ui-annotation-item').waitFor({ state: 'detached' });

    // 760 窄屏：吸顶目录折叠、唯一主按钮常驻、无横向溢出
    await mig.app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(760, 860); win.center(); });
    await page.waitForTimeout(300);
    await page.evaluate(() => { const s = document.querySelector('.main-scroll'); if (s) s.scrollTop = 0; });
    await page.waitForTimeout(150);
    const narrow = await page.evaluate(() => {
      const scroller = document.querySelector('.main-scroll');
      const rail = document.querySelector('[data-migration-settings-view="read"] [data-info-rail]');
      const primary = rail?.querySelector('[data-action="migration-confirm-mapping"]');
      const fold = rail?.querySelector('[data-info-rail-fold]');
      const rect = primary?.getBoundingClientRect(), viewport = scroller?.getBoundingClientRect();
      return { overflow: (scroller?.scrollWidth ?? 0) - (scroller?.clientWidth ?? 0), doc: document.documentElement.scrollWidth - innerWidth, foldOpen: fold?.open, primaryVisible: Boolean(rect && viewport && rect.top >= viewport.top && rect.bottom <= viewport.bottom && rect.right <= innerWidth) };
    });
    assert.ok(narrow.overflow <= 1 && narrow.doc <= 1, '760 检查页无横向溢出：' + JSON.stringify(narrow));
    assert.equal(narrow.foldOpen, false, '760 目录默认折叠');
    assert.equal(narrow.primaryVisible, true, '760 初始主按钮在视口内');
    await shot(page, '09i-migration-step3-reading-760x860.png');
    await page.evaluate(() => { const s = document.querySelector('.main-scroll'); s.scrollTop = Math.round((s.scrollHeight - s.clientHeight) * 0.6); });
    await page.waitForTimeout(200);
    const narrowScrolled = await page.evaluate(() => {
      const rail = document.querySelector('[data-migration-settings-view="read"] [data-info-rail]');
      const primary = rail?.querySelector('[data-action="migration-confirm-mapping"]');
      const scroller = document.querySelector('.main-scroll');
      const rect = primary?.getBoundingClientRect(), viewport = scroller?.getBoundingClientRect();
      return { primaryVisible: Boolean(rect && viewport && rect.top >= viewport.top && rect.bottom <= viewport.bottom && rect.left >= 0 && rect.right <= innerWidth) };
    });
    assert.equal(narrowScrolled.primaryVisible, true, '760 滚动后唯一主按钮仍可见');
    await shot(page, '09j-migration-step3-reading-760-scrolled.png');
    await mig.app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1424, 921); win.center(); });
    await page.waitForTimeout(300);
    await page.evaluate(() => { const s = document.querySelector('.main-scroll'); if (s) s.scrollTop = 0; });
    await page.waitForTimeout(150);

    // 唯一主操作：确认并进入第 4 步；再回看已确认检查页（四卡与修改入口保留、无旧入口）
    await rail.locator('[data-info-rail-actions] [data-action="migration-confirm-mapping"]').click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '下一步不弹第二道确认');
    await openMigrationSettings(page);
    await page.locator('[data-action="migration-step"][data-value="3"]').click();
    const confirmedView = page.locator('[data-migration-settings-view="read"][data-migration-settings-state="confirmed"]');
    await confirmedView.waitFor();
    assert.equal(await confirmedView.locator('.ui-check-card').count(), 4, '已确认回看仍是一张四卡检查页');
    assert.equal(await confirmedView.locator('.ui-check-card .ui-card-edit-btn').count(), 4, '已确认回看仍可修改');
    assert.equal(await confirmedView.locator('[data-info-rail-actions] [data-action="migration-confirm-mapping"]').isDisabled(), false);
    await page.evaluate(() => { const s = document.querySelector('.main-scroll'); if (s) s.scrollTop = 0; });
    await shot(page, '10-migration-step3-confirmed-1424x921.png');
    await confirmedView.locator('[data-info-rail-actions] [data-action="migration-confirm-mapping"]').click();
    await page.waitForTimeout(200);
    await openPrepCard(page);
    await page.locator('#formal-preparation-card').getByText('已按旧书结构设置').waitFor();
    await page.evaluate(() => { const s = document.querySelector('.main-scroll'); if (s) s.scrollTop = 0; });
    await shot(page, '11-migration-preparation-applied-1424x921.png');
  } finally { await mig.app.close(); }
  console.log('evidence-dir', out);
} finally {
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
