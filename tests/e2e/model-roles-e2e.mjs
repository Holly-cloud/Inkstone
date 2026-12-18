// Windows Electron 正常入口：隔离数据目录、合成密钥，不调用服务商。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import executablePath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'trial-model-roles-');
const profile = path.join(dir, 'profile');
const artifacts = path.join(root, 'tests', 'artifacts');
fs.mkdirSync(artifacts, { recursive: true });

const config = () => JSON.parse(fs.readFileSync(path.join(profile, 'app-config.json'), 'utf8'));
const waitConfig = async (predicate) => {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate(config())) return;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error('配置未写入：' + JSON.stringify(config().roleLines));
};
let app;
const launch = async () => {
  const instance = await electron.launch({ executablePath, cwd: root, args: [path.join(root, 'tests/fixtures/line-diagnosis-entry.mjs'), `--user-data-dir=${profile}`, '--inkstone-test-transports'] });
  const page = await instance.firstWindow();
  page.on('pageerror', (error) => { throw error; });
  await openHomeProject(page, '雾港来信');
  await page.locator('.nav [data-value="models"]').click();
  await page.locator('.page-rail-item[data-value="keys"][aria-current="true"]').waitFor();
  await page.locator('[data-gateway="pa"]').getByRole('radio', { name: '内置密钥' }).waitFor();
  return { instance, page };
};
const rowOf = (page, role) => page.locator('.role-row').filter({ has: page.locator('[data-role-line="' + role + '"]') });
// 两组共用左栏，一次只显示一组：每段断言先切到它要的那组。
const showGroup = async (target, key) => {
  await target.locator('.page-rail-item[data-value="' + key + '"]').click();
  await target.waitForFunction((value) => document.querySelector('.page-rail-item[aria-current="true"]')?.dataset.value === value, key);
};

try {
  seedDesktopFixture(profile);
  let launched = await launch();
  app = launched.instance;
  let page = launched.page;

  const card = (gateway) => page.locator('.gateway-card[data-gateway="' + gateway + '"]');
  const builtin = (gateway = 'pa') => card(gateway).getByRole('radio', { name: '内置密钥', exact: true });
  const custom = (gateway = 'pa') => card(gateway).getByRole('radio', { name: '自定义密钥', exact: true });
  const input = () => page.locator('#model-key-input-pa');
  const keyStatus = () => page.locator('[data-gateway="pa"] .model-key-status');
  const status = () => page.evaluate(async () => (await window.zhijianDesktop.modelStatus()).value.localKey);
  const save = async (key) => {
    await input().fill(key);
    await page.locator('#model-key-form-pa').getByRole('button', { name: '保存密钥', exact: true }).click();
    await keyStatus().filter({ hasText: '已配置' }).waitFor();
    await page.getByText('密钥已加密保存。', { exact: true }).waitFor();
    assert.equal(await input().inputValue(), '');
    assert.equal(await input().getAttribute('type'), 'password');
    assert.equal((await page.content()).includes(key), false);
    assert.equal(JSON.stringify(await status()).includes(key), false);
    assert.equal(fs.readFileSync(path.join(profile, 'writing.sqlite')).includes(key), false);
  };
  const panel = () => page.locator('.line-diagnosis');
  const lineCheck = (gateway) => page.locator('.gateway-card[data-gateway="' + gateway + '"] [data-action="check-model-line"]');
  await page.setViewportSize({ width: 1424, height: 921 });
  assert.equal(await page.locator('[data-line-model="bl"]').inputValue(), 'gpt-6.3-astra', '未手动改过时 BL 默认 gpt-6.3-astra');
  await panel().waitFor();
  assert.match(await panel().innerText(), /尚无调用记录/);
  assert.match(await panel().innerText(), /会真实请求服务商，消耗一次额度。不发送作品内容。/);
  assert.equal(await panel().getByRole('button', { name: '检查连通性' }).isDisabled(), true);
  assert.deepEqual(await page.locator('.gateway-card [data-action="check-model-line"]').evaluateAll((nodes) => nodes.map((node) => [node.dataset.value, node.disabled])),
    [['gemini', true], ['deepseek', true], ['gc', true], ['bl', true]], '无可用密钥时各线路旁的检查按钮禁用');
  await page.screenshot({ path: path.join(artifacts, 'line-diagnosis-01-empty.png') });
  await page.screenshot({ path: path.join(artifacts, 'model-lines-bl-default.png') });
  for (const [line, endpoint] of [['gemini', 'v1beta/models/gemini-4-neon:generateContent'], ['deepseek', 'v1/responses']]) {
    await panel().locator('select').selectOption(line);
    await panel().getByText('https://cf.api.fan/' + endpoint, { exact: true }).waitFor();
  }
  await showGroup(page, 'keys');
  const firstKey = 'synthetic-model-key-initial';
  const secondKey = 'synthetic-model-key-replaced';
  assert.deepEqual(await page.getByRole('radio').evaluateAll(nodes => nodes.map(node => node.labels[0].textContent)), ['内置密钥', '自定义密钥', '内置密钥', '自定义密钥'], 'Pa 与 BL 线路各有内置/自定义来源开关');
  assert.equal(await builtin().isChecked(), true);
  assert.equal(await input().count(), 0);
  assert.equal(await builtin('bl').isChecked(), true);
  assert.equal(await page.locator('#model-key-input-bl').count(), 0, 'BL 线路有内置密钥选项时不默认展开输入框');
  assert.equal(await page.evaluate(() => window.zhijianDesktop.testTransports), true);
  assert.doesNotMatch(await page.locator('.model-key-sheet').innerText(), /云端|演示|示例/);
  await custom().check();
  await input().waitFor();
  assert.equal(await keyStatus().innerText(), '未保存');
  await save(firstKey);
  await builtin().check();
  await input().waitFor({ state: 'detached' });
  assert.deepEqual(await status(), { mode: 'unavailable', selected: 'builtin', saved: true });
  await custom().check();
  await input().waitFor();
  assert.deepEqual(await status(), { mode: 'live', credential: 'user', selected: 'user', saved: true });
  await save(secondKey);
  // GC 线路没有内置密钥，作者自己填的那把单独保存，不覆盖 Pa 线路。
  await page.locator('#model-key-input-gc').fill('synthetic-gc-key');
  await page.locator('#model-key-form-gc').getByRole('button', { name: '保存密钥', exact: true }).click();
  await page.locator('[data-gateway="gc"] .model-key-status').filter({ hasText: '已配置' }).waitFor();
  // BL 线路有内置密钥，切到自定义后自己填的那把与 Pa、GC 分开保存。
  await custom('bl').check();
  await page.locator('#model-key-input-bl').waitFor();
  await page.locator('#model-key-input-bl').fill('synthetic-bl-key');
  await page.locator('#model-key-form-bl').getByRole('button', { name: '保存密钥', exact: true }).click();
  await page.locator('[data-gateway="bl"] .model-key-status').filter({ hasText: '已配置' }).waitFor();
  await page.locator('[data-gateway="bl"] [data-action="check-model-line"]:not([disabled])').waitFor();
  assert.equal(await lineCheck('bl').isEnabled(), true, 'BL 线路保存密钥后可直接检查');
  await page.evaluate(() => window.zhijianDesktop.setDeveloperMode(false));
  const generated = await page.evaluate(() => window.zhijianDesktop.generate(crypto.randomUUID(), 'outline', { text: '合成测试' }));
  assert.deepEqual(generated, { ok: true, value: 'OK' });
  await panel().locator('select').selectOption('deepseek');
  assert.match(await panel().innerText(), /调用成功/);
  assert.equal(await app.evaluate(() => globalThis.diagnosisRequests.length), 1, '读取诊断不发请求');
  await page.screenshot({ path: path.join(artifacts, 'line-diagnosis-02-record.png') });
  await panel().getByRole('button', { name: '检查连通性' }).click();
  await panel().getByText('检查成功', { exact: false }).waitFor();
  await panel().getByText('命中模型', { exact: true }).waitFor();
  assert.equal(await app.evaluate(() => globalThis.diagnosisRequests.length), 2, '成功检查只发一次');
  await panel().getByRole('button', { name: '检查连通性' }).click();
  await panel().getByText('HTTP 401 · 密钥未获授权。').waitFor();
  assert.equal(await app.evaluate(() => globalThis.diagnosisRequests.length), 3, '失败检查不重试');
  assert.doesNotMatch(await panel().innerText(), /最近成功\s*尚未成功/);
  const checkDisplayedRequest = async (protocol, stream) => {
    const intercepted = await app.evaluate(() => globalThis.diagnosisRequests.at(-1));
    assert.equal(intercepted.method, 'POST');
    assert.equal(intercepted.url, await panel().locator('code').first().textContent());
    assert.equal(protocol, await panel().locator('code').nth(1).textContent());
    if (protocol === 'responses') {
      assert.equal(intercepted.body.store, false);
      if (stream !== undefined) assert.equal(intercepted.body.stream, stream, 'BL 流式，其余 Responses 线路非流式');
    } else assert.equal(intercepted.body.contents[0].parts[0].text, 'Reply OK.');
  };
  await checkDisplayedRequest('responses', false);
  await page.screenshot({ path: path.join(artifacts, 'line-diagnosis-03-failure.png') });
  await app.evaluate(({ clipboard }) => { clipboard.writeText = (text) => { globalThis.diagnosisCopied = text; }; });
  await panel().getByRole('button', { name: '复制诊断信息' }).click();
  await page.getByText('已复制诊断信息。', { exact: true }).waitFor();
  const copied = await app.evaluate(() => globalThis.diagnosisCopied);
  assert.match(copied, /deepseek-flash[\s\S]*自定义密钥[\s\S]*HTTP 401/);
  assert.match(copied, /协议：responses/);
  for (const [line, protocol, stream] of [['deepseek', 'responses', false], ['gemini', 'gemini', undefined], ['bl', 'responses', true]]) {
    await panel().locator('select').selectOption(line);
    if (line === 'gemini') await panel().getByText('尚无调用记录', { exact: true }).waitFor();
    await panel().getByRole('button', { name: '检查连通性' }).click();
    await panel().getByText('检查成功', { exact: false }).waitFor();
    await checkDisplayedRequest(protocol, stream);
  }
  assert.equal(await app.evaluate(() => globalThis.diagnosisRequests.at(-1).url), 'https://buliangrenai.com/responses', 'BL 线路走站点公布的基址与根路径 /responses');
  assert.equal(await app.evaluate(() => globalThis.diagnosisRequests.at(-1).body.model), 'gpt-6.3-astra', 'BL 默认请求体使用 gpt-6.3-astra');
  assert.equal(await app.evaluate(() => globalThis.diagnosisRequests.at(-1).body.stream), true, 'BL 线路检查使用流式 Responses');
  await panel().locator('select').selectOption('gc');
  await panel().getByText('尚无调用记录', { exact: true }).waitFor();
  assert.ok(!copied.includes(secondKey) && !(await page.content()).includes(secondKey));
  await lineCheck('bl').click();
  await panel().locator('select').evaluate((node) => { if (node.value !== 'bl') throw new Error('检查按钮未切换到 BL 线路'); return true; });
  await panel().getByText('检查成功', { exact: false }).waitFor();
  assert.match(await panel().innerText(), /BL 线路 · GPT · gpt-6.3-astra/);
  assert.equal(await app.evaluate(() => globalThis.diagnosisRequests.length), 7, '线路旁按钮只发一次检查');
  await checkDisplayedRequest('responses', true);
  await page.screenshot({ path: path.join(artifacts, 'line-diagnosis-04-line-button.png') });
  // 切换 BL 线路模型（仍可手动选回 gpt-6.2-sol）：界面、配置文件、诊断与岗位下拉同步，重启后保持。
  await page.locator('[data-line-model="bl"]').selectOption('gpt-6.2-sol');
  await waitConfig((value) => value.lineModels?.bl === 'gpt-6.2-sol');
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('gpt-6.2-sol'));
  assert.deepEqual(config().lineModels, { bl: 'gpt-6.2-sol' });
  assert.equal(await page.locator('[data-line-model="bl"]').inputValue(), 'gpt-6.2-sol');
  await panel().locator('select').selectOption('bl');
  assert.match(await panel().innerText(), /BL 线路 · GPT · gpt-6\.2-sol/);
  await panel().getByRole('button', { name: '检查连通性' }).click();
  await panel().getByText('检查成功', { exact: false }).waitFor();
  let switchedRequest = await app.evaluate(() => globalThis.diagnosisRequests.at(-1));
  assert.equal(switchedRequest.body.model, 'gpt-6.2-sol', '切换后 BL 检查请求使用新模型');
  assert.equal(switchedRequest.body.stream, true, '切换后 BL 仍走流式 Responses');
  assert.equal(switchedRequest.url, 'https://buliangrenai.com/responses');
  await showGroup(page, 'roles');
  assert.match(await page.locator('[data-role-line="plan"] option[value="bl"]').textContent(), /BL 线路 · GPT · gpt-6\.2-sol/, '岗位下拉同步显示所选模型');
  await showGroup(page, 'keys');
  await page.screenshot({ path: path.join(artifacts, 'model-lines-switched.png') });
  await page.setViewportSize({ width: 490, height: 900 });
  assert.ok(await panel().evaluate(node => node.scrollWidth - node.clientWidth <= 1));
  await page.setViewportSize({ width: 1424, height: 921 });
  await showGroup(page, 'roles');
  console.log('✓ 线路诊断：固定入口、逐线路按钮、无记录、正常调用、401、单次请求、复制脱敏和窄窗');


  const rows = page.locator('.role-row');
  assert.equal(await rows.count(), 11);
  assert.deepEqual(await page.locator('[data-role-line]').evaluateAll((nodes) => nodes.map((node) => [node.dataset.roleLine, node.value])), [
    ['plan', 'deepseek'], ['extract', 'deepseek'], ['idea', 'deepseek'], ['draft', 'deepseek'], ['intro', 'deepseek'],
    ['review', 'deepseek'], ['revise', 'deepseek'], ['assistant', 'deepseek'], ['exemplar', 'deepseek'], ['migration', 'deepseek'], ['rules', 'deepseek'],
  ]);
  assert.equal(await page.locator('[data-role-line="draft"] option').count(), 4, '任一岗位都能挑任意一条线路');
  // 每条线路各带自己的网关，组内只列这条线路的模型。
  await showGroup(page, 'keys');
  const cards = page.locator('.gateway-card');
  assert.equal(await cards.count(), 3);
  assert.deepEqual(await cards.evaluateAll((nodes) => nodes.map((node) => [node.dataset.gateway, node.querySelector('code').textContent])),
    [['pa', 'https://cf.api.fan'], ['gc', 'https://gptcodex.top/v1'], ['bl', 'https://buliangrenai.com']]);
  assert.deepEqual(await cards.evaluateAll((nodes) => nodes.map((node) => [...node.querySelectorAll('.gateway-models strong')].map((item) => item.textContent))),
    [['Gemini · gemini-4-neon', 'DeepSeek · deepseek-flash'], ['GPT · gpt-6.2-sol'], ['GPT']], '单模型线路写明模型，BL 线路名称旁提供切换');
  assert.equal(await page.locator('.gateway-models .line-model-select').count(), 1, '只有 BL 线路有多个模型可选');
  assert.equal(await page.locator('.gateway-models').getByText('仅此模型', { exact: true }).count(), 3, '单模型线路明确标出仅此模型');
  assert.deepEqual(await page.locator('[data-line-model="bl"] option').evaluateAll((nodes) => nodes.map((node) => node.textContent)), ['gpt-6.2-sol', 'gpt-6.3-astra']);
  assert.equal(await page.locator('[data-line-model="bl"]').inputValue(), 'gpt-6.2-sol', '上方切换后此处保持所选模型');
  await showGroup(page, 'roles');
  assert.deepEqual(await page.locator('[data-role-line="plan"] option').evaluateAll((nodes) => nodes.map((node) => node.textContent)),
    ['Pa 线路 · Gemini · gemini-4-neon', 'Pa 线路 · DeepSeek · deepseek-flash', 'GC 线路 · GPT · gpt-6.2-sol', 'BL 线路 · GPT · gpt-6.2-sol'], '岗位行直接写清线路名与模型，不展开下拉也知道走哪条线路');
  console.log('✓ 分组：Pa 线路（Gemini、DeepSeek）、GC 线路（GPT）与 BL 线路（GPT）各带网关，岗位下拉按线路分组');
  assert.equal(await page.locator('.role-info-pop:visible').count(), 0, '说明默认收起，不占版面');
  await page.screenshot({ path: path.join(artifacts, 'model-lines-01-custom.png') });
  console.log('✓ 岗位清单：11 个岗位默认全部走 DeepSeek，说明默认收起');

  await page.selectOption('[data-role-line="draft"]', 'gemini');
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('已保存'));
  assert.deepEqual(config().roleLines, { draft: 'gemini' }, '选择写进既有配置文件');
  assert.equal(await page.locator('[data-role-line="draft"]').inputValue(), 'gemini');
  await page.screenshot({ path: path.join(artifacts, 'model-roles-02-switched.png') });
  console.log('✓ 切换：初稿与续写改成 Gemini，提示已保存，app-config.json 记下 draft=gemini');
  await page.selectOption('[data-role-line="draft"]', 'bl');
  await waitConfig((value) => value.roleLines?.draft === 'bl');
  assert.equal(await page.locator('[data-role-line="draft"]').inputValue(), 'bl', 'BL 线路也可选为岗位线路');
  await page.screenshot({ path: path.join(artifacts, 'model-roles-04-bl.png') });
  await page.selectOption('[data-role-line="draft"]', 'gemini');
  await waitConfig((value) => value.roleLines?.draft === 'gemini');

  await rowOf(page, 'draft').locator('.role-info').hover();
  const pop = rowOf(page, 'draft').locator('.role-info-pop');
  await pop.waitFor();
  const text = await pop.innerText();
  assert.match(text, /400 到 900 字/, '说明写的是这条岗位在代码里真实的产出');
  assert.match(text, /待审区/, '说明写清做不好会怎样');
  await page.screenshot({ path: path.join(artifacts, 'model-roles-03-tooltip.png') });
  console.log('✓ 悬停 i：展开这个岗位实际干什么 → ' + text.slice(0, 28) + '…');

  await app.close();
  launched = await launch();
  app = launched.instance;
  page = launched.page;
  await showGroup(page, 'roles');
  assert.equal(await page.locator('[data-role-line="draft"]').inputValue(), 'gemini', '重启后仍是作者选过的线路');
  assert.equal(await page.locator('[data-role-line="assistant"]').inputValue(), 'deepseek', '没改的岗位回到默认');
  assert.deepEqual(config().roleLines, { draft: 'gemini' });
  console.log('✓ 重启：作者选过的岗位照旧，其余岗位仍走默认');
  await showGroup(page, 'keys');
  assert.equal(await page.locator('[data-line-model="bl"]').inputValue(), 'gpt-6.2-sol', '重启后 BL 仍使用手动切过的模型');
  await panel().locator('select').selectOption('bl');
  await panel().getByRole('button', { name: '检查连通性' }).click();
  await panel().getByText('检查成功', { exact: false }).waitFor();
  switchedRequest = await app.evaluate(() => globalThis.diagnosisRequests.at(-1));
  assert.equal(switchedRequest.body.model, 'gpt-6.2-sol');
  assert.equal(switchedRequest.body.stream, true);
  assert.match(await panel().innerText(), /BL 线路 · GPT · gpt-6\.2-sol/);
  await showGroup(page, 'roles');
  assert.match(await page.locator('[data-role-line="plan"] option[value="bl"]').textContent(), /BL 线路 · GPT · gpt-6\.2-sol/);
  await showGroup(page, 'keys');
  console.log('✓ 模型切换：BL 两个模型可切换，配置写入并跨重启保持，诊断与岗位下拉同步');
  await panel().locator('select').selectOption('gc');
  await panel().getByText('尚无调用记录', { exact: true }).waitFor();
  assert.equal(await lineCheck('bl').isEnabled(), true, '重启后 BL 线路仍可直接检查');
  assert.equal(await custom().isChecked(), true);
  assert.equal(await custom('bl').isChecked(), true, '重启后 BL 仍使用作者填的自定义密钥');
  assert.deepEqual(await status(), { mode: 'live', credential: 'user', selected: 'user', saved: true });
  assert.equal(await input().inputValue(), '');
  await page.screenshot({ path: path.join(artifacts, 'model-lines-02-reopened.png') });
  await page.locator('[data-gateway="pa"]').getByRole('button', { name: '清除密钥', exact: true }).click();
  await page.locator('dialog').getByRole('button', { name: '清除本机密钥', exact: true }).click();
  await input().waitFor({ state: 'detached' });
  assert.equal(await builtin().isChecked(), true);
  assert.deepEqual(await status(), { mode: 'unavailable', selected: 'builtin', saved: false });
  await page.locator('[data-gateway="pa"] [data-action="check-model-line"][disabled]').first().waitFor();
  assert.deepEqual(await page.locator('[data-gateway="pa"] [data-action="check-model-line"]').evaluateAll((nodes) => nodes.map((node) => node.disabled)),
    [true, true], '清除密钥后 Pa 线路检查按钮恢复禁用');
  await page.screenshot({ path: path.join(artifacts, 'model-lines-03-cleared.png') });
  console.log('✓ 密钥：正常桌面入口保存、替换、切换、重启、清除；测试传输限隔离目录');
  await page.setViewportSize({ width: 620, height: 900 });
  const overflow = await page.locator('.main-scroll').evaluate((element) => element.scrollWidth - element.clientWidth);
  assert.ok(overflow <= 1, '窄窗没有横向溢出：' + overflow);
  console.log('✓ 线路与窄窗：四条线路都在，620px 下岗位行不横向溢出');
} finally {
  try { await app?.close(); } finally { cleanup(); }
}
