import { readBody, waitBody, bodyMatches, bodyIncludes, bodyEndsWith } from './helpers/body-view.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { addRule, rulesOf } from '../../src/writing-rules/rules-model.mjs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { formalProject } from '../../src/project/formal-production.js';
import { trialDirectory, trialProject } from '../../src/project/trial-production.js';
import { seed } from '../../src/project/example-project.js';
import { legacyStore } from '../fixtures/legacy-store.mjs';
import { openHomeProject } from '../fixtures/desktop-work.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const artifacts = join(root, 'tests', 'artifacts');
mkdirSync(artifacts, { recursive: true });
const profile = mkdtempSync(join(artifacts, 'normal-data-'));
const database = join(profile, 'writing.sqlite');
const packaged = process.argv[2];
const executablePath = packaged || (await import('electron')).default;
const env = { ...process.env };
for (const name of Object.keys(env)) {
  if (/^(?:NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_TRIAL_.*|WRITING_AI_.*)$/i.test(name)) delete env[name];
}
const original = structuredClone(seed);
original.projects[0].title = '旧库夹具 · 潮汐档案';
const raw = JSON.stringify(original);
legacyStore(database, raw, { version: 1 }).close();

async function launch(dataDir = profile) {
  const app = await electron.launch({ executablePath, args: [...(packaged ? [] : [root]), '--user-data-dir=' + dataDir], env, cwd: root, timeout: 30000 });
  try {
    assert.deepEqual(await app.evaluate(({ app }) => ({ profile: app.getPath('userData'), packaged: app.isPackaged })), { profile: dataDir, packaged: Boolean(packaged) });
    return app;
  } catch (error) { await app.close(); throw error; }
}

const updated = structuredClone(original);
updated.projects[0].title = '重启夹具 · 潮汐档案';
let app = await launch();
try {
  const page = await app.firstWindow();
  await openHomeProject(page, original.projects[0].title);
  await page.locator('.nav [data-value="workbench"]').click();
  assert.match(await page.locator('.project-switch').innerText(), /旧库夹具/);
  assert.match(await readBody(page), /雾是从海上来的/);
  assert.equal(await page.evaluate(async () => (await globalThis.zhijianDesktop.modelStatus()).value.mode), 'unavailable');
  const backups = readdirSync(profile).filter((name) => name.startsWith('writing.sqlite.pre-v'));
  assert.equal(backups.length, 1);
  assert.equal(readFileSync(join(profile, backups[0]), 'utf8'), raw);
  assert.deepEqual(await page.evaluate((snapshot) => globalThis.zhijianDesktop.save(snapshot), JSON.stringify(updated)), { ok: true, value: true });
  const stale = await page.evaluate((snapshot) => globalThis.zhijianDesktop.save(snapshot, 0), raw);
  assert.equal(stale.ok, false);
  assert.match(stale.error, /保存冲突.*重新读取/);
} finally { await app.close(); }
console.log('✓ 正常入口加载旧库、保留升级前快照、无可用模型设置、IPC 保存');

app = await launch();
try {
  const page = await app.firstWindow();
  await openHomeProject(page, updated.projects[0].title);
  await page.locator('.nav [data-value="workbench"]').click();
  assert.match(await page.locator('.project-switch').innerText(), /重启夹具/);
  assert.equal(readdirSync(profile).filter((name) => name.startsWith('writing.sqlite.pre-v')).length, 1);
} finally { await app.close(); }
assert.equal(existsSync(database + '.initialized'), true);
console.log('✓ 退出重启恢复作品，不重复升级（' + (packaged ? '打包程序' : '开发入口') + '）');

const fixture = fileURLToPath(new URL('../fixtures/interrupt-store.mjs', import.meta.url));
for (const [point, status] of [['allocated', 71], ['published', 72]]) {
  const dataDir = mkdtempSync(join(artifacts, 'normal-interrupted-'));
  const path = join(dataDir, 'writing.sqlite');
  const interrupted = spawnSync(process.execPath, [fixture, path, point], { env, encoding: 'utf8', timeout: 10000 });
  assert.equal(interrupted.status, status, interrupted.stderr || String(interrupted.error ?? ''));
  assert.equal(existsSync(path + '.initialized'), false);
  app = await launch(dataDir);
  try {
    const page = await app.firstWindow();
    await page.waitForSelector('.home');
    assert.equal(await page.locator('.home').getByText('首次使用').count(), 1);
    assert.deepEqual(await page.locator('.home [data-action]').evaluateAll((actions) => actions.map((button) => button.dataset.action)), ['model-settings', 'new-project']);
    assert.deepEqual(await page.evaluate(() => globalThis.zhijianDesktop.load()), { ok: true, value: null });
    assert.deepEqual(await page.evaluate((snapshot) => globalThis.zhijianDesktop.save(snapshot), JSON.stringify(updated)), { ok: true, value: true });
  } finally { await app.close(); }
  app = await launch(dataDir);
  try {
    const page = await app.firstWindow();
    await openHomeProject(page, updated.projects[0].title);
    await page.locator('.nav [data-value="workbench"]').click();
    assert.match(await page.locator('.project-switch').innerText(), /重启夹具/);
    assert.equal(readdirSync(dataDir).some((name) => name.startsWith('writing.sqlite.pre-v')), false);
  } finally { await app.close(); }
  console.log('✓ 首次建库中断后正常启动可重试，写入后重启作品仍在：' + point);
}


test('连续编辑后立即关闭，最后一次正文落盘', { timeout: 60000 }, async () => {
  const dataDir = mkdtempSync(join(artifacts, 'normal-save-race-'));
  legacyStore(join(dataDir, 'writing.sqlite'), raw, { version: 1 }).close();
  const last = '最后一个字也必须落盘：字';
  const running = await launch(dataDir);
  const child = running.process();
  try {
    const page = await running.firstWindow();
    await openHomeProject(page, original.projects[0].title);
    await page.locator('.nav [data-value="workbench"]').click();
    await running.evaluate(({ BrowserWindow, ipcMain }, lastText) => {
      const channel = 'workspace:save';
      const save = ipcMain._invokeHandlers.get(channel);
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (event, snapshot, revision) => {
        if (snapshot.includes(lastText)) {
          const contents = event.sender;
          await new Promise((release) => {
            const win = BrowserWindow.fromWebContents(contents);
            const resume = () => { contents.removeListener('destroyed', resume); release(); };
            contents.once('destroyed', resume);
            win.once('close', (event) => { if (event.defaultPrevented) resume(); });
            win.close();
          });
        }
        return save(event, snapshot, revision);
      });
    }, last);
    await page.locator('#manuscript').fill('第一笔');
    await page.locator('#manuscript').fill('第二笔');
    await Promise.all([
      page.locator('#manuscript').fill(last),
      once(child, 'exit', { signal: AbortSignal.timeout(15000) }).then((exit) => assert.deepEqual(exit, [0, null])),
    ]);
  } finally { if (child.exitCode === null && !child.signalCode) child.kill(); }
  const reopened = await launch(dataDir);
  try {
    const page = await reopened.firstWindow();
    await openHomeProject(page, original.projects[0].title);
    await page.locator('.nav [data-value="workbench"]').click();
    assert.equal(await readBody(page), last);
  } finally { await reopened.close(); }
});

test('SQLite 写失败时提示作者，且仍可导出未保存正文', { timeout: 60000 }, async () => {
  const dataDir = mkdtempSync(join(artifacts, 'normal-save-failure-'));
  legacyStore(join(dataDir, 'writing.sqlite'), raw, { version: 1 }).close();
  const running = await launch(dataDir);
  const page = await running.firstWindow();
  const text = '这次写入会失败，但正文仍可导出。';
  const exported = join(dataDir, 'failed-save-backup.json');
  const lock = new DatabaseSync(join(dataDir, 'writing.sqlite'));
  try {
    await openHomeProject(page, original.projects[0].title);
    await page.locator('.nav [data-value="workbench"]').click();
    await page.locator('#manuscript').fill('已落盘的正文');
    await page.locator('[data-saved]', { hasText: '已保存到本地' }).waitFor();
    lock.exec('BEGIN IMMEDIATE');
    await page.locator('#manuscript').fill(text);
    await page.locator('#toast', { hasText: '保存失败，请先导出备份。' }).waitFor();
    await page.locator('[data-saved]', { hasText: '未能保存到本地' }).waitFor();
    const snapshot = JSON.parse(lock.prepare('SELECT snapshot FROM workspace WHERE id = 1').get().snapshot);
    assert.equal(snapshot.projects[0].chapters[0].body, '已落盘的正文');
    const warning = await running.evaluate(({ BrowserWindow, dialog }, filePath) => new Promise((resolve) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      dialog.showMessageBoxSync = (_window, options) => { resolve(options); return options.defaultId; };
      BrowserWindow.getAllWindows()[0].close();
    }), exported);
    assert.equal(warning.message, '有修改未能保存到本地。');
    assert.equal(warning.buttons[warning.defaultId], '留在工作台');
    await page.click('.export-button');
    await page.click('dialog[open] [data-action="download"][data-value="json"]');
    await page.locator('#toast', { hasText: '导出已完成' }).waitFor();
    assert.equal(JSON.parse(readFileSync(exported, 'utf8')).chapters[0].body, text);
  } finally {
    lock.close();
    await running.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; }).catch(() => {});
    await running.close();
  }
});

if (!packaged) test('三级清除：取消与错误确认无副作用，重启后各自只清指定范围', { timeout: 60000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'clear-data-e2e-');
  const appRoot = join(dir, 'app');
  const isolated = join(dir, 'Inkstone');
  const dbPath = join(isolated, 'writing.sqlite');
  const marker = join(isolated, '.clear-data-pending');
  const scratchEnv = join(appRoot, '.env');
  const exampleEnv = join(appRoot, '.env.example');
  const paths = ['src', 'dist', 'tests', 'tools', '.tmp', 'docs'];
  const protectedPaths = paths.filter((name) => name !== '.tmp');
  const originals = () => protectedPaths.map((name) => {
    const path = join(root, name);
    return existsSync(path) ? readdirSync(path, { recursive: true }).filter((entry) => name !== 'tests' || !/^artifacts(?:[\\/]|$)/u.test(entry)) : [];
  });
  const before = originals();
  let running;
  const start = () => electron.launch({ executablePath, args: [appRoot, '--inkstone-test-transports', '--user-data-dir=' + isolated], env, cwd: appRoot, timeout: 20000 });
  try {
    mkdirSync(appRoot);
    mkdirSync(isolated);
    cpSync(join(root, 'src'), join(appRoot, 'src'), { recursive: true });
    writeFileSync(join(appRoot, 'package.json'), JSON.stringify({ name: 'inkstone-write', version: '0.3.4', type: 'module', main: 'tests/fixtures/transport-entry.mjs' }));
    for (const name of paths.slice(1)) {
      mkdirSync(join(appRoot, name));
      writeFileSync(join(appRoot, name, 'keep.txt'), name);
    }
    mkdirSync(join(appRoot, 'tests', 'fixtures'));
    for (const file of ['transport-entry.mjs', 'transport-failures.mjs', 'migration-stub.mjs']) cpSync(join(root, 'tests/fixtures', file), join(appRoot, 'tests/fixtures', file));
    writeFileSync(scratchEnv, 'RESET_FIXTURE=1');
    writeFileSync(exampleEnv, 'RESET_FIXTURE=');
    const old = structuredClone(updated);
    old.projects.push(...[60,80].map(n=>formalProject({title:'待清除正式 '+n,genre:'悬疑',premise:'仅测试',intro:'',guide:''},'formal'+n)));
    const project = old.projects[0];
    addRule(project, '清除测试规则');
    rulesOf(project).settings = { autoSuggest: false, provider: 'fake' };
    legacyStore(dbPath, JSON.stringify(old)).close();
    running = await start();
    assert.equal(await running.evaluate(({ app }) => app.getPath('userData')), isolated);
    const page = await running.firstWindow();
    await openHomeProject(page, updated.projects[0].title);
    await page.locator('.nav [data-value="workbench"]').click();
    assert.match(await page.locator('.project-switch').innerText(), /重启夹具/);
    await page.click('[data-action="review-toggle"]');
    await page.waitForSelector('.review-text');
    const pick = await page.evaluate(() => {
      const el = document.querySelectorAll('.review-text')[0];
      el.scrollIntoView({ block: 'center' });
      const node = el.firstChild;
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, Math.min(10, node.textContent.length));
      window.getSelection().removeAllRanges();
      const box = range.getBoundingClientRect();
      return { x: box.left + 1, x2: box.right - 1, y: box.top + box.height / 2 };
    });
    await page.mouse.move(pick.x, pick.y);
    await page.mouse.down();
    await page.mouse.move(pick.x2, pick.y, { steps: 8 });
    await page.mouse.up();
    await page.waitForSelector('#review-composer');
    await page.keyboard.type('待清除的批注');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('toast').textContent.includes('批注已保存'));
    await page.locator('.review-count').first().click();
    await page.locator('.review-card', { hasText: '待清除的批注' }).waitFor();
    await page.locator('[data-saved]', { hasText: '已保存到本地' }).waitFor();
    const saved = await page.evaluate(async () => {
      localStorage.setItem('old-setting', 'persisted');
      return { key: await window.zhijianDesktop.configure('save', 'synthetic-fixture-key'), snapshot: JSON.parse((await window.zhijianDesktop.load()).value) };
    });
    assert.deepEqual(saved.key, { ok: true, value: true });
    await running.evaluate(() => {
      globalThis.fetch = async (url, options) => {
        if (!url.endsWith('/v1/responses')) throw new Error('unexpected endpoint');
        const { input } = JSON.parse(options.body);
        return Response.json({ object: 'response', status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '桩回包：' + JSON.parse(input[0].content).text }] }], usage: { total_tokens: 42 }, authorization: options.headers.Authorization });
      };
    });
    await page.click('[data-action="model-settings"]');
    // 开发者模式默认开启，这里显式落一份 true，验证正常范围清除不动开发者设置。
    assert.deepEqual(await page.evaluate(() => window.zhijianDesktop.setDeveloperMode(true)), { ok: true, value: true });
    await page.locator('[data-action="model-traces"]').waitFor();
    assert.deepEqual(await page.evaluate(() => window.zhijianDesktop.generate(crypto.randomUUID(), 'intro', { text: '完整的桩调用上下文' })), { ok: true, value: '桩回包：完整的桩调用上下文' });
    const traceFile = join(isolated, 'developer', 'model-traces.json');
    const traceText = readFileSync(traceFile, 'utf8');
    assert.ok(!traceText.includes('synthetic-fixture-key'));
    await page.locator('[data-action="model-traces"]').click();
    await page.locator('.trace-list .trace-entry').first().waitFor();
    const stages = page.locator('.trace-list .trace-stage');
    assert.equal(await stages.count(), 2);
    assert.match(await stages.nth(0).locator('h3').innerText(), /即将发送/);
    assert.match(await stages.nth(1).locator('h3').innerText(), /刚刚收到/);
    assert.match(await stages.nth(0).innerText(), /来自·模型设置（固定说明）/);
    const inputBlock = page.locator('.trace-list .trace-block').filter({ hasText: '来自·作者输入' }).first();
    assert.match(await inputBlock.locator('pre').textContent(), /完整的桩调用上下文/);
    assert.match(await stages.nth(1).innerText(), /去向·/);
    assert.match(await page.locator('.trace-list .trace-block').filter({ hasText: '简介候选' }).first().innerText(), /去向·作为简介修改项/);
    await page.locator('[data-action="copy-trace"]').click();
    await page.getByText('已复制这条模型调用记录。', { exact: true }).waitFor();
    // 按任务筛出某一次调用：再补一条不同任务的记录。
    await page.evaluate(() => globalThis.zhijianDesktop.generate(crypto.randomUUID(), 'review', { title: '第三章', beat: '她登船', reviewExcerpt: '待审片段' }));
    await page.locator('#dialog [data-action="model-traces"]').click();
    await page.locator('.trace-list .trace-entry').nth(1).waitFor();
    assert.equal(await page.locator('.trace-list .trace-entry').count(), 2);
    await page.selectOption('[data-trace-filter="task"]', 'review');
    assert.equal(await page.locator('.trace-list .trace-entry').count(), 1);
    assert.match(await page.locator('.trace-list .trace-entry').first().innerText(), /review/);
    await page.selectOption('[data-trace-filter="task"]', '');
    assert.equal(await page.locator('.trace-list .trace-entry').count(), 2);
    await page.locator('[data-action="clear-traces"]').click();
    await page.getByRole('button', { name: '清空模型调用记录' }).click();
    await page.getByText('模型调用记录已清空。', { exact: true }).waitFor();
    assert.deepEqual(JSON.parse(readFileSync(traceFile, 'utf8')), []);
    // 老记录没有分块字段：仍要照常打开，按整段显示。
    writeFileSync(traceFile, JSON.stringify([{ id: 'legacy-1', task: 'intro', line: 'gc', model: 'legacy-model', startedAt: '2026-01-01T00:00:00.000Z', status: 'ok', finishedAt: '2026-01-01T00:00:02.000Z', durationMs: 2000, errorCode: null, system: '老记录的系统说明', user: JSON.stringify({ text: '老记录的输入' }), response: JSON.stringify({ choices: [{ message: { content: '老回包' } }] }) }]));
    await page.locator('[data-action="model-settings"]').click();
    await page.locator('[data-action="model-traces"]').click();
    await page.locator('.trace-list .trace-entry').first().waitFor();
    const legacyText = await page.locator('.trace-list .trace-entry').first().innerText();
    assert.match(legacyText, /老记录：整段显示/);
    assert.match(legacyText, /系统说明（这条记录没分块）/);
    assert.match(await page.locator('.trace-list .trace-block').filter({ hasText: '简介候选' }).first().innerText(), /老回包|作为简介修改项/);
    await page.locator('#dialog .dialog-head [data-action="close-dialog"]').click();
    writeFileSync(traceFile, '[]');
    // 用目录占住隔离 profile 的临时日志路径，触发真实写入失败，不影响作品数据库。
    mkdirSync(traceFile + '.tmp');
    for (const text of ['写入失败仍然返回正文', '再次失败也不阻断调用']) {
      assert.deepEqual(await page.evaluate((text) => window.zhijianDesktop.generate(crypto.randomUUID(), 'intro', { text }), text), { ok: true, value: '桩回包：' + text });
    }
    assert.deepEqual(JSON.parse(readFileSync(traceFile, 'utf8')), []);
    assert.equal(await page.locator('dialog[open]').count(), 0);
    await page.click('[data-action="model-settings"]');
    await page.locator('[data-trace-warning]').waitFor();
    assert.equal(await page.locator('[data-trace-warning]').count(), 1);
    await page.locator('#dialog .dialog-head [data-action="close-dialog"]').click();
    renameSync(traceFile + '.tmp', traceFile + '.blocked-fixture');
    assert.equal((await page.evaluate(() => window.zhijianDesktop.generate(crypto.randomUUID(), 'intro', { text: '待清除的上下文' }))).ok, true);
    assert.equal(saved.snapshot.projects[0].review.annotations.length, 1);
    assert.equal(saved.snapshot.projects[0].rules.items.length, 1);
    assert.deepEqual(saved.snapshot.projects[0].rules.settings, { autoSuggest: false, provider: 'fake' });
    await page.click('[data-action="model-settings"]');
    await page.locator('[data-action="toggle-data-manage"]').click();
    await page.getByRole('button', { name: '清除全部数据', exact: true }).click();
    const token = page.locator('[name="clear-confirmation"]');
    const submit = page.locator('[role="alertdialog"]').getByRole('button', { name: '清除并重启', exact: true });
    assert.equal(await submit.isDisabled(), true);
    await token.fill('不删');
    assert.equal(await submit.isDisabled(), true);
    assert.equal((await page.evaluate(() => window.zhijianDesktop.clearData('all', '不删'))).ok, false);
    await token.fill('清除');
    assert.equal(await submit.isEnabled(), true);
    await page.locator('[role="alertdialog"]').getByRole('button', { name: '取消', exact: true }).click();
    assert.equal(await page.getByRole('alertdialog').count(), 0);
    await page.locator('#dialog .dialog-head [data-action="close-dialog"]').click();
    await page.locator('#dialog[open]').waitFor({ state: 'detached' });
    assert.equal(existsSync(marker), false);
    assert.equal(existsSync(dbPath), true);
    assert.equal(existsSync(scratchEnv), true);
    assert.equal((await page.evaluate(() => window.zhijianDesktop.modelStatus())).value.mode, 'live');

    const snapBefore = (await page.evaluate(() => window.zhijianDesktop.load())).value;
    assert.deepEqual(JSON.parse(snapBefore).projects.slice(1).map(p=>p.production.mode), ['formal60','formal80']);
    const traceBefore = readFileSync(traceFile, 'utf8');
    const setting = join(isolated, 'developer', 'settings.json');
    const runtime = join(isolated, 'developer', 'runtime-fixture.json');
    const extra = join(isolated, 'unknown-fixture');
    writeFileSync(runtime, '{}');
    writeFileSync(extra, '保留直到全清');
    async function reset(target, name, scope, verify = () => {}) {
      const book = trialProject({ title: '隔离清除夹具', genre: '', intro: '', guide: '' }, 1);
      const trialRoot = join(isolated, trialDirectory);
      assert.equal((await target.evaluate(({ book, scope }) => window.zhijianDesktop.save(JSON.stringify({ projects: [book], projectId: book.id, chapterId: book.chapters[0].id }), 0, scope), { book, scope: trialDirectory })).ok, true);
      assert.ok(existsSync(join(trialRoot, 'writing.sqlite')));
      mkdirSync(join(trialRoot, 'developer'), { recursive: true });
      writeFileSync(join(trialRoot, 'developer', 'model-traces.json'), '[]');
      await target.click('[data-action="model-settings"]');
      await target.locator('[data-action="toggle-data-manage"]').click();
      await target.getByRole('button', { name, exact: true }).click();
      const token = target.locator('[name="clear-confirmation"]');
      const submit = target.locator('[role="alertdialog"]').getByRole('button', { name: '清除并重启', exact: true });
      await token.fill('不删');
      assert.equal(await submit.isDisabled(), true);
      assert.equal((await target.evaluate((scope) => window.zhijianDesktop.clearData(scope, '不删'), scope)).ok, false);
      assert.equal(readdirSync(isolated).some((name) => name.startsWith('.clear-data-pending')), false);
      await verify(target);
      await token.fill('清除');
      await running.evaluate(({ app }) => { app.relaunch = () => {}; });
      const exited = once(running.process(), 'exit', { signal: AbortSignal.timeout(10000) });
      await submit.evaluate((button) => setTimeout(() => button.click(), 0));
      assert.deepEqual(await exited, [0, null]);
      const pending = scope === 'all' ? marker : marker + '.' + scope;
      assert.equal(existsSync(pending), true);
      running = await start();
      const next = await running.firstWindow();
      await next.waitForSelector('.home');
      assert.equal(existsSync(pending), false);
      assert.equal(existsSync(trialRoot), false, scope + ' 应移除试用库和诊断目录');
      return next;
    }
    const afterNormal = await reset(page, '清除正常模式数据', 'normal', async (target) => {
      const detail = await target.locator('#dialog').innerText();
      assert.match(detail, /正文片段/);
      assert.match(detail, /清除开发者模式数据/);
    });
    assert.equal(readFileSync(traceFile, 'utf8'), traceBefore);
    assert.equal(readFileSync(setting, 'utf8'), 'true');
    assert.equal(existsSync(runtime), true);
    assert.equal(existsSync(extra), true);
    assert.deepEqual(await afterNormal.evaluate(async () => [await window.zhijianDesktop.load(), (await window.zhijianDesktop.modelStatus()).value.localKey.saved, localStorage.getItem('old-setting'), (await window.zhijianDesktop.modelTraces()).value.length]), [{ ok: true, value: null }, false, null, 1]);
    assert.equal(existsSync(scratchEnv), false);
    writeFileSync(scratchEnv, 'RESET_FIXTURE=1');
    assert.equal((await afterNormal.evaluate((snapshot) => window.zhijianDesktop.save(snapshot, 0), snapBefore)).ok, true);
    await afterNormal.reload();
    await openHomeProject(afterNormal, updated.projects[0].title);
    await afterNormal.evaluate(async () => {
      localStorage.setItem('old-setting', 'persisted');
      await window.zhijianDesktop.configure('save', 'synthetic-fixture-key');
    });
    const restored = await afterNormal.evaluate(() => window.zhijianDesktop.load());
    const afterDeveloper = await reset(afterNormal, '清除开发者模式数据', 'developer');
    assert.equal(existsSync(join(isolated, 'developer')), false);
    assert.equal(existsSync(scratchEnv), true);
    assert.deepEqual(await afterDeveloper.evaluate(async () => [await window.zhijianDesktop.load(), (await window.zhijianDesktop.modelStatus()).value.localKey.saved, localStorage.getItem('old-setting')]), [restored, true, 'persisted']);
    await openHomeProject(afterDeveloper, updated.projects[0].title);
    await afterDeveloper.click('[data-action="model-settings"]');
    // 开发者数据清空后回到默认（开启），所以清除入口仍在；数据管理默认折叠，展开后可见。
    await afterDeveloper.locator('[data-action="toggle-data-manage"]').click();
    assert.equal(await afterDeveloper.getByRole('button', { name: '清除开发者模式数据', exact: true }).count(), 1);
    assert.equal(await afterDeveloper.locator('#developer-mode').isChecked(), true);
    await afterDeveloper.locator('[data-action="model-traces"]').waitFor();
    await afterDeveloper.locator('#dialog .dialog-head [data-action="close-dialog"]').click();
    mkdirSync(join(isolated, 'developer'), { recursive: true });
    writeFileSync(traceFile, traceBefore);
    assert.equal(existsSync(extra), true);

    const initialized = dbPath + '.initialized';
    writeFileSync(initialized, 'old initialization marker');
    writeFileSync(dbPath + '-journal', 'old journal');
    const backup = 'writing.sqlite.pre-v99-fixture.json';
    writeFileSync(join(isolated, backup), '{}');
    mkdirSync(join(isolated, 'Cache'), { recursive: true });
    const cached = join(isolated, 'Cache', 'old-cache');
    writeFileSync(cached, 'old cache');
    const fresh = await reset(afterDeveloper, '清除全部数据', 'all');
    for (const path of [traceFile, setting, extra]) assert.equal(existsSync(path), false);
    await fresh.locator('.home').getByText('首次使用').waitFor();
    assert.equal(await fresh.locator('.home button.home-card').count(), 0);
    assert.deepEqual(await fresh.evaluate(async () => [await window.zhijianDesktop.load(), (await window.zhijianDesktop.modelStatus()).value.localKey.saved, localStorage.getItem('old-setting')]), [{ ok: true, value: null }, false, null]);
    assert.deepEqual(await fresh.evaluate((snapshot) => window.zhijianDesktop.save(snapshot, 0), JSON.stringify(seed)), { ok: true, value: true });
    await fresh.reload();
    await openHomeProject(fresh, '雾港来信');
    assert.equal(await fresh.locator('.project-switch span').innerText(), '雾港来信');
    await fresh.locator('.nav [data-value="workbench"]').click();
    assert.match(await readBody(fresh), /雾是从海上来的/);
    await fresh.locator('.nav [data-value="workbench"]').click();
    await fresh.locator('.wb-prep [data-action="wb-group"][data-value="rules"]').click();
    await fresh.locator('.wb-prep [data-action="rules-open"]').click();
    assert.equal(await fresh.locator('[data-action="rule-edit"]').count(), 0);
    await fresh.click('[data-action="rule-new"]');
    await fresh.locator('.rules-options summary').click();
    assert.equal(await fresh.locator('#rules-auto').isChecked(), true);
    assert.equal(await fresh.locator('#rules-provider').inputValue(), 'zhijian');
    await fresh.click('[data-action="rules-close"]');
    await fresh.locator('.nav [data-value="workbench"]').click();
    await fresh.click('[data-action="review-toggle"]');
    assert.equal(await fresh.locator('.review-mark').count(), 0);
    const clean = new DatabaseSync(dbPath, { readOnly: true });
    try {
      assert.equal(clean.prepare('SELECT count(*) AS count FROM credentials').get().count, 0);
      const snapshot = JSON.parse(clean.prepare('SELECT snapshot FROM workspace').get().snapshot);
      assert.deepEqual(snapshot.projects.map(({ title }) => title), ['雾港来信']);
      for (const key of ['annotations', 'proposals', 'revisions', 'snapshots']) assert.deepEqual(snapshot.projects[0].review[key], []);
    } finally { clean.close(); }
    assert.match(readFileSync(initialized, 'utf8'), /Zhijian workspace/);
    for (const path of [marker, cached, scratchEnv, dbPath + '-journal', join(isolated, backup)]) assert.equal(existsSync(path), false, path);
    assert.equal(readFileSync(exampleEnv, 'utf8'), 'RESET_FIXTURE=');
    for (const name of paths.slice(1)) assert.equal(readFileSync(join(appRoot, name, 'keep.txt'), 'utf8'), name);
    const after = originals().map((entries) => new Set(entries));
    for (const [index, entries] of before.entries()) {
      for (const entry of entries) assert.ok(after[index].has(entry), join(protectedPaths[index], entry));
    }
  } finally {
    if (running?.process().exitCode === null) await running.close();
    cleanup();
  }
});
