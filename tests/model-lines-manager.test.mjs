import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ManagerError, getState, parseRoutesSource, saveState, serializeRoutes } from '../tools/model-lines-manager/store.mjs';
import { startServer } from '../tools/model-lines-manager/server.mjs';

const repoRoot = join(import.meta.dirname, '..');
const routesRelative = 'src/model-access/routes.js';
const rolesRelative = 'src/model-access/roles.js';
const keyFile = 'builtin-key.json';
const fakePa = 'sk-test-pa-0000000000000000';
const fakeBl = 'sk-test-bl-1111111111111111';
const fakeCustom = 'sk-test-custom-222222222222';
const fakeOrphan = 'sk-test-orphan-333333333333';

function makeRoot(t) {
  const directory = mkdtempSync(join(tmpdir(), 'inkstone-model-lines-'));
  mkdirSync(join(directory, 'src/model-access'), { recursive: true });
  copyFileSync(join(repoRoot, routesRelative), join(directory, routesRelative));
  copyFileSync(join(repoRoot, rolesRelative), join(directory, rolesRelative));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function writeKeys(directory, value = { apiKey: fakePa, gatewayKeys: { bl: fakeBl } }) {
  writeFileSync(join(directory, keyFile), JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function payloadFromState(state, keyChanges = []) {
  return {
    revision: state.revision,
    gateways: state.gateways.map((gateway) => ({
      originalId: gateway.id,
      id: gateway.id,
      name: gateway.name,
      baseUrl: gateway.baseUrl,
      builtin: gateway.builtin,
    })),
    lines: state.lines.map((line) => ({
      originalId: line.id,
      id: line.id,
      name: line.name,
      model: line.model,
      models: [...line.models],
      protocol: line.protocol,
      gateway: line.gateway,
      baseUrl: line.baseUrl,
      purpose: line.purpose,
      stream: line.stream,
    })),
    keyChanges,
  };
}

function readSnapshot(directory) {
  return {
    routes: readFileSync(join(directory, routesRelative), 'utf8'),
    roles: readFileSync(join(directory, rolesRelative), 'utf8'),
    keys: readFileSync(join(directory, keyFile), 'utf8'),
  };
}

function assertNoTempFiles(directory) {
  const entries = readdirSync(directory, { recursive: true }).map(String);
  assert.equal(entries.some((name) => name.endsWith('.tmp') || name.includes('.model-lines-')), false, '不应残留临时文件');
}

function installCheckScripts(directory) {
  mkdirSync(join(directory, 'tools/build'), { recursive: true });
  mkdirSync(join(directory, 'src/model-access/credentials'), { recursive: true });
  copyFileSync(join(repoRoot, 'tools/build/check-builtin-key.mjs'), join(directory, 'tools/build/check-builtin-key.mjs'));
  copyFileSync(join(repoRoot, 'src/model-access/credentials/builtin-key.mjs'), join(directory, 'src/model-access/credentials/builtin-key.mjs'));
  return join(directory, 'tools/build/check-builtin-key.mjs');
}

function catchManagerError(action) {
  try { action(); } catch (error) { return error; }
  assert.fail('应当抛出配置校验错误');
}

async function importRoutes(directory) {
  return import(pathToFileURL(join(directory, routesRelative)).href + '?case=' + Date.now() + '-' + Math.random());
}

test('源码默认读取：默认值不变，routes.js 可无损往返，未读写运行数据', async (t) => {
  const directory = makeRoot(t);
  const state = getState(directory);
  assert.deepEqual(state.gateways.map((gateway) => [gateway.id, gateway.builtin, gateway.hasBuiltinKey]), [['pa', true, false], ['bl', true, false]]);
  assert.deepEqual(state.gateways.map((gateway) => gateway.baseUrl), ['https://cf.api.fan', 'https://buliangrenai.com']);
  assert.deepEqual(state.lines.map((line) => [line.id, line.model, line.models, line.protocol, line.gateway]), [
    ['gemini', 'gemini-4-neon', ['gemini-4-neon'], 'gemini', 'pa'],
    ['deepseek', 'deepseek-flash', ['deepseek-flash'], 'responses', 'pa'],
    ['bl', 'gpt-6.3-astra', ['gpt-6.3-astra'], 'responses', 'bl'],
  ]);
  assert.equal(state.roles.length, 11);
  assert.ok(state.roles.every((role) => role.line === 'deepseek'));
  assert.equal(state.meta.keyFileExists, false);
  assert.equal(state.meta.keyFileError, null);
  assert.equal(readdirSync(directory).includes(keyFile), false, '只读不应创建密钥文件');

  const source = readFileSync(join(repoRoot, routesRelative), 'utf8');
  const parsed = parseRoutesSource(source);
  assert.equal(serializeRoutes(source, parsed.gateways, parsed.lines), source, '默认格式与内容往返必须完全一致');
});

test('新增服务商、线路、模型清单与内置密钥：写回源码后可以读回并生效', async (t) => {
  const directory = makeRoot(t);
  const state = getState(directory);
  const payload = payloadFromState(state, [
    { gatewayId: 'pa', action: 'set', value: fakePa },
    { gatewayId: 'bl', action: 'set', value: fakeBl },
    { gatewayId: 'custom', action: 'set', value: fakeCustom },
  ]);
  payload.gateways.push({ originalId: null, id: 'custom', name: 'Custom 线路', baseUrl: 'https://example.test/v1', builtin: true });
  payload.lines.push({
    originalId: null, id: 'custom_line', name: 'Custom', model: 'custom-model-b',
    models: ['custom-model-a', 'custom-model-b'], protocol: 'responses', gateway: 'custom',
    baseUrl: 'https://example.test/v1', purpose: '测试新线路', stream: true,
  });
  const blLine = payload.lines.find((line) => line.originalId === 'bl');
  blLine.models.push('gpt-6.2-mini');

  const result = saveState(directory, payload);
  assert.deepEqual([...result.savedFiles].sort(), [keyFile, routesRelative].sort());
  assert.equal(result.state.gateways.find((gateway) => gateway.id === 'custom').hasBuiltinKey, true);
  assert.deepEqual(result.state.lines.find((line) => line.id === 'custom_line').models, ['custom-model-a', 'custom-model-b']);
  assert.deepEqual(result.state.lines.find((line) => line.id === 'bl').models, ['gpt-6.3-astra', 'gpt-6.2-mini']);

  const keys = JSON.parse(readFileSync(join(directory, keyFile), 'utf8'));
  assert.deepEqual(keys, { apiKey: fakePa, gatewayKeys: { bl: fakeBl, custom: fakeCustom } });
  const stateText = JSON.stringify(result.state) + JSON.stringify(getState(directory));
  for (const secret of [fakePa, fakeBl, fakeCustom]) assert.equal(stateText.includes(secret), false, '状态不能回显密钥');
  for (const file of readdirSync(join(directory, 'src/model-access'))) assert.equal(file.endsWith('.tmp'), false);

  const mod = await importRoutes(directory);
  assert.deepEqual({ ...mod.gateways.custom }, { name: 'Custom 线路', baseUrl: 'https://example.test/v1', builtin: true });
  assert.deepEqual(mod.lines.custom_line.models, ['custom-model-a', 'custom-model-b']);
  assert.equal(mod.lines.custom_line.model, 'custom-model-b');
  assert.equal(mod.lines.custom_line.stream, true);
  assert.equal(mod.lineConfig('custom_line', 'unit-key').endpoint, 'https://example.test/v1/responses');
  assert.equal(mod.lineConfig('custom_line', 'unit-key').model, 'custom-model-b');
  assert.equal(mod.lineConfig('custom_line', 'unit-key').stream, true);
  assert.equal(mod.lineLabel('custom_line'), 'Custom 线路 · Custom · custom-model-b');
  const catalog = mod.roleCatalog();
  const newLine = catalog.lines.find((line) => line.lineId === 'custom_line');
  assert.deepEqual(newLine, { lineId: 'custom_line', name: 'Custom', model: 'custom-model-b', models: ['custom-model-a', 'custom-model-b'], protocol: 'responses', gateway: 'custom', label: 'Custom 线路 · Custom · custom-model-b' });
  assert.equal(mod.lineFor('draft'), 'deepseek', '岗位默认仍走 deepseek');
  assert.equal(mod.lineConfig('bl', 'unit-key').model, 'gpt-6.3-astra', '原有默认模型不变');
  assert.deepEqual(mod.lines.bl.models, ['gpt-6.3-astra', 'gpt-6.2-mini']);
  assert.deepEqual(catalog.gateways.map((gateway) => gateway.id), ['pa', 'bl', 'custom']);

  const checkScript = installCheckScripts(directory);
  execFileSync(process.execPath, [checkScript, directory], { stdio: 'pipe' });
  assertNoTempFiles(directory);
});

test('服务商改 ID：线路引用与内置密钥一并迁移，其他密钥项保留', async (t) => {
  const directory = makeRoot(t);
  writeKeys(directory, { apiKey: fakePa, gatewayKeys: { bl: fakeBl, orphan: fakeOrphan }, extra: 'keep-me' });
  const state = getState(directory);
  assert.equal(state.gateways.find((gateway) => gateway.id === 'bl').hasBuiltinKey, true);
  const payload = payloadFromState(state);
  payload.gateways.find((gateway) => gateway.originalId === 'pa').id = 'pa2';
  payload.gateways.find((gateway) => gateway.originalId === 'bl').id = 'bl2';
  for (const line of payload.lines) {
    if (line.gateway === 'pa') line.gateway = 'pa2';
    if (line.gateway === 'bl') line.gateway = 'bl2';
  }
  const result = saveState(directory, payload);
  assert.deepEqual([...result.savedFiles].sort(), [keyFile, routesRelative].sort());
  const keys = JSON.parse(readFileSync(join(directory, keyFile), 'utf8'));
  assert.equal(Object.hasOwn(keys, 'apiKey'), false, 'pa 改名后不再占用 apiKey');
  assert.deepEqual(keys.gatewayKeys, { bl2: fakeBl, pa2: fakePa, orphan: fakeOrphan });
  assert.equal(keys.extra, 'keep-me', '其他字段保留');
  assert.deepEqual(result.state.gateways.map((gateway) => [gateway.id, gateway.hasBuiltinKey]), [['pa2', true], ['bl2', true]]);

  const mod = await importRoutes(directory);
  assert.equal(Object.hasOwn(mod.gateways, 'pa'), false);
  assert.equal(Object.hasOwn(mod.gateways, 'bl'), false);
  assert.deepEqual(Object.keys(mod.gateways), ['pa2', 'bl2']);
  assert.equal(mod.lines.gemini.gateway, 'pa2');
  assert.equal(mod.lines.deepseek.gateway, 'pa2');
  assert.equal(mod.lines.bl.gateway, 'bl2');
  assert.equal(mod.lineConfig('deepseek', 'unit-key').endpoint, 'https://cf.api.fan/v1/responses');
  assert.equal(mod.lineConfig('gemini', 'unit-key').endpoint, 'https://cf.api.fan/v1beta/models/gemini-4-neon:generateContent');
  const checkScript = installCheckScripts(directory);
  execFileSync(process.execPath, [checkScript, directory], { stdio: 'pipe' });
  assert.equal(JSON.stringify(result.state).includes(fakePa), false);
  assertNoTempFiles(directory);
});

test('线路改 ID：routes.js 与 roles.js 岗位默认引用同步，默认路由仍可用', async (t) => {
  const directory = makeRoot(t);
  writeKeys(directory);
  const state = getState(directory);
  const payload = payloadFromState(state);
  payload.lines.find((line) => line.originalId === 'deepseek').id = 'deepseek_main';
  const result = saveState(directory, payload);
  assert.deepEqual([...result.savedFiles].sort(), [rolesRelative, routesRelative].sort());
  const rolesSource = readFileSync(join(directory, rolesRelative), 'utf8');
  assert.equal((rolesSource.match(/line: 'deepseek_main'/gu) ?? []).length, 11);
  assert.doesNotMatch(rolesSource, /line: 'deepseek'/u);
  assert.equal(result.state.roles.every((role) => role.line === 'deepseek_main'), true);

  const mod = await importRoutes(directory);
  assert.equal(mod.baseLine, 'deepseek_main');
  assert.equal(mod.lineFor('draft'), 'deepseek_main');
  assert.equal(mod.lineFor('formal-prepare'), 'deepseek_main');
  assert.equal(mod.lineConfig('deepseek_main', 'unit-key').endpoint, 'https://cf.api.fan/v1/responses');
  assert.equal(mod.lineConfig('deepseek_main', 'unit-key').model, 'deepseek-flash');
  assert.ok(mod.roleCatalog().roles.every((role) => role.line === 'deepseek_main'));
  assert.ok(mod.roleCatalog().lines.some((line) => line.lineId === 'deepseek_main'));
  assert.equal(Object.hasOwn(mod.lines, 'deepseek'), false);
  assertNoTempFiles(directory);
});

test('清除内置密钥：取消内置勾选后清除对应密钥项，打包前检查仍通过', async (t) => {
  const directory = makeRoot(t);
  writeKeys(directory, { apiKey: fakePa, gatewayKeys: { bl: fakeBl, other: fakeOrphan }, extra: 'keep-me' });
  const state = getState(directory);
  const payload = payloadFromState(state, [{ gatewayId: 'bl', action: 'clear' }]);
  payload.gateways.find((gateway) => gateway.originalId === 'bl').builtin = false;
  const result = saveState(directory, payload);
  assert.deepEqual([...result.savedFiles].sort(), [keyFile, routesRelative].sort());
  const keys = JSON.parse(readFileSync(join(directory, keyFile), 'utf8'));
  assert.equal(keys.gatewayKeys.bl, undefined);
  assert.equal(keys.gatewayKeys.other, fakeOrphan, '其他网关密钥保留');
  assert.equal(keys.apiKey, fakePa, 'Pa 密钥保留');
  assert.equal(keys.extra, 'keep-me', '文件其他字段保留');
  const bl = result.state.gateways.find((gateway) => gateway.id === 'bl');
  assert.deepEqual({ builtin: bl.builtin, hasBuiltinKey: bl.hasBuiltinKey }, { builtin: false, hasBuiltinKey: false });
  const mod = await importRoutes(directory);
  assert.equal(Boolean(mod.gateways.bl.builtin), false);
  const checkScript = installCheckScripts(directory);
  execFileSync(process.execPath, [checkScript, directory], { stdio: 'pipe' });
  assert.equal(JSON.stringify(result.state).includes(fakeBl), false);
  assertNoTempFiles(directory);
});

test('校验拦截：重复、非法字段、被引用删除、缺密钥与过期版本都不落盘', async (t) => {
  const directory = makeRoot(t);
  writeKeys(directory);
  const state = getState(directory);
  const before = readSnapshot(directory);

  const noop = saveState(directory, payloadFromState(state));
  assert.deepEqual(noop.savedFiles, []);
  assert.equal(noop.state.revision, state.revision);
  assert.deepEqual(readSnapshot(directory), before);

  const cases = [
    { name: '服务商 ID 重复', mutate: (payload) => { payload.gateways.find((gateway) => gateway.originalId === 'bl').id = 'pa'; }, message: /重复/u, path: /^gateways\.[12]\.id$/u },
    { name: '服务商 ID 非法', mutate: (payload) => { payload.gateways[0].id = '1 bad'; }, message: /只能包含英文字母、数字和下划线/u, path: /^gateways\.0\.id$/u },
    { name: '服务商 ID 保留名', mutate: (payload) => { payload.gateways[0].id = '__proto__'; }, message: /保留名称/u, path: /^gateways\.0\.id$/u },
    { name: '名称为空', mutate: (payload) => { payload.gateways[0].name = '   '; }, message: /服务商名称不能为空/u, path: /^gateways\.0\.name$/u },
    { name: '地址非法', mutate: (payload) => { payload.gateways[0].baseUrl = 'ftp://example.test'; }, message: /http:\/\/ 或 https:\/\//u, path: /^gateways\.0\.baseUrl$/u },
    { name: '删除被线路引用的服务商', mutate: (payload) => { payload.gateways = payload.gateways.filter((gateway) => gateway.originalId !== 'bl'); }, message: /还被 1 条线路使用，不能删除/u, path: /^gateways$/u },
    { name: '删除最后一个服务商', mutate: (payload) => { payload.gateways = []; }, message: /至少保留一个服务商/u, path: /^gateways$/u },
    { name: '删除岗位默认线路', mutate: (payload) => { payload.lines = payload.lines.filter((line) => line.originalId !== 'deepseek'); }, message: /岗位「大纲规划」默认走线路「deepseek」，这条线路不能删除/u, path: /^lines$/u },
    { name: '删除全部线路', mutate: (payload) => { payload.lines = []; }, message: /至少保留一条线路/u, path: /^lines$/u },
    { name: '线路 ID 重复', mutate: (payload) => { payload.lines.find((line) => line.originalId === 'bl').id = 'gemini'; }, message: /线路 ID「gemini」重复/u, path: /^lines\.\d+\.id$/u },
    { name: '线路 ID 非法', mutate: (payload) => { payload.lines[0].id = 'bad id'; }, message: /线路 ID只能包含英文字母、数字和下划线/u },
    { name: '协议非法', mutate: (payload) => { payload.lines[0].protocol = 'websocket'; }, message: /协议只能是 gemini 或 responses/u },
    { name: '默认模型不在清单', mutate: (payload) => { payload.lines.find((line) => line.originalId === 'bl').model = 'not-in-list'; }, message: /默认模型「not-in-list」不在该线路的模型清单里/u, path: /^lines\.2\.model$/u },
    { name: '模型清单重复', mutate: (payload) => { const line = payload.lines.find((item) => item.originalId === 'bl'); line.models.push('gpt-6.3-astra'); }, message: /模型清单里的「gpt-6.3-astra」重复了/u },
    { name: '模型清单为空', mutate: (payload) => { payload.lines.find((line) => line.originalId === 'gemini').models = []; }, message: /模型清单至少需要一个模型/u },
    { name: '所属服务商不存在', mutate: (payload) => { payload.lines.find((line) => line.originalId === 'gemini').gateway = 'ghost'; }, message: /所属服务商「ghost」不存在/u },
    { name: '清除内置密钥后打包网关缺密钥', mutate: (payload) => { payload.keyChanges = [{ gatewayId: 'bl', action: 'clear' }]; }, message: /勾选了内置密钥，必须配置有效密钥/u, path: /^gateways\.\d+\.key$/u },
    { name: '密钥格式无效', mutate: (payload) => { payload.keyChanges = [{ gatewayId: 'bl', action: 'set', value: 'short' }]; }, message: /内置密钥格式无效/u, path: /^gateways\.\d+\.key$/u },
    { name: '密钥目标不存在', mutate: (payload) => { payload.keyChanges = [{ gatewayId: 'ghost', action: 'set', value: fakePa }]; }, message: /要修改密钥的服务商不存在/u },
    { name: '源码已被外部修改', mutate: (payload) => { payload.revision = 'stale'; }, message: /源码配置已被其他程序修改/u, status: 409 },
    { name: '提交不存在的服务商来源', mutate: (payload) => { payload.gateways[0].originalId = 'vanished'; }, message: /源码中的服务商已被外部修改/u },
  ];

  for (const item of cases) {
    const payload = payloadFromState(state);
    item.mutate(payload);
    const error = catchManagerError(() => saveState(directory, payload));
    assert.ok(error instanceof ManagerError, item.name + ' 应抛出 ManagerError');
    assert.equal(error.status, item.status ?? 400, item.name + ' 状态码');
    const matched = error.errors.some((entry) => item.message.test(entry.message) && (!item.path || item.path.test(entry.path)));
    assert.ok(matched, item.name + ' 未找到预期错误：' + JSON.stringify(error.errors));
    assert.deepEqual(readSnapshot(directory), before, item.name + ' 不应改动任何文件');
    assertNoTempFiles(directory);
  }

  const malformed = catchManagerError(() => saveState(directory, null));
  assert.equal(malformed.status, 400);
  assert.deepEqual(readSnapshot(directory), before);
});

test('损坏的内置密钥文件：状态提示但不回显内容，保存被阻止且不覆盖原文件', async (t) => {
  const directory = makeRoot(t);
  writeFileSync(join(directory, keyFile), '{ broken-json', 'utf8');
  const state = getState(directory);
  assert.match(state.meta.keyFileError, /格式无法识别/u);
  assert.equal(state.gateways.every((gateway) => gateway.hasBuiltinKey === false), true);
  assert.equal(JSON.stringify(state).includes('broken-json'), false);
  const error = catchManagerError(() => saveState(directory, payloadFromState(state, [{ gatewayId: 'pa', action: 'set', value: fakePa }])));
  assert.match(error.message, /格式无法识别/u);
  assert.equal(readFileSync(join(directory, keyFile), 'utf8'), '{ broken-json');
  assertNoTempFiles(directory);
});

test('本地服务：加载状态、保存回读、密钥不泄露、非法来源与非本机请求被拦截', async (t) => {
  const directory = makeRoot(t);
  writeKeys(directory, { apiKey: fakePa, gatewayKeys: { bl: fakeBl } });
  const handle = await startServer({ root: directory, port: 0, open: false, quiet: true });
  t.after(async () => { await handle.close(); });
  assert.match(handle.url, /^http:\/\/127\.0\.0\.1:\d+\/$/u);

  const page = await fetch(handle.url);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /模型线路管理器/u);
  assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'self'/u);
  const appJs = await fetch(handle.url + 'app.js');
  assert.equal(appJs.status, 200);
  assert.match(await appJs.text(), /syncPill/u);
  const styles = await fetch(handle.url + 'styles.css');
  assert.equal(styles.status, 200);

  const stateResponse = await fetch(handle.url + 'api/state');
  const stateBody = await stateResponse.json();
  assert.equal(stateResponse.status, 200);
  assert.equal(stateBody.ok, true);
  assert.equal(stateBody.state.gateways.find((gateway) => gateway.id === 'pa').hasBuiltinKey, true);
  const stateJson = JSON.stringify(stateBody);
  assert.equal(stateJson.includes(fakePa), false, '状态响应不能包含 Pa 密钥');
  assert.equal(stateJson.includes(fakeBl), false, '状态响应不能包含 BL 密钥');

  const payload = payloadFromState(stateBody.state);
  payload.lines.find((line) => line.originalId === 'bl').models.push('gpt-6.2-mini');
  const saveResponse = await fetch(handle.url + 'api/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const saved = await saveResponse.json();
  assert.equal(saveResponse.status, 200, JSON.stringify(saved));
  assert.equal(saved.ok, true);
  assert.deepEqual(saved.savedFiles, [routesRelative]);
  assert.equal(JSON.stringify(saved).includes(fakePa), false);
  const afterSave = await (await fetch(handle.url + 'api/state')).json();
  assert.deepEqual(afterSave.state.lines.find((line) => line.id === 'bl').models, ['gpt-6.3-astra', 'gpt-6.2-mini']);
  const imported = await importRoutes(directory);
  assert.deepEqual(imported.lines.bl.models, ['gpt-6.3-astra', 'gpt-6.2-mini']);
  assert.equal(imported.lineConfig('bl', 'unit-key').model, 'gpt-6.3-astra');

  const keysBefore = readFileSync(join(directory, keyFile), 'utf8');
  const invalidPayload = payloadFromState(afterSave.state, [{ gatewayId: 'bl', action: 'clear' }]);
  const invalidResponse = await fetch(handle.url + 'api/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(invalidPayload),
  });
  const invalidText = await invalidResponse.text();
  assert.equal(invalidResponse.status, 400);
  assert.match(invalidText, /必须配置有效密钥/u);
  assert.equal(invalidText.includes(fakeBl), false);
  assert.equal(readFileSync(join(directory, keyFile), 'utf8'), keysBefore, '校验失败不写入密钥文件');

  const evilOrigin = await fetch(handle.url + 'api/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify(invalidPayload),
  });
  assert.equal(evilOrigin.status, 403);
  const malformed = await fetch(handle.url + 'api/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{ bad' });
  assert.equal(malformed.status, 400);
  assert.match((await malformed.json()).errors[0].message, /不是有效的 JSON/u);
  const notAllowed = await fetch(handle.url + 'api/state', { method: 'POST' });
  assert.equal(notAllowed.status, 405);
});
