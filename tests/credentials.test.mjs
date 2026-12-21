import test from 'node:test';
import assert from 'node:assert/strict';
import * as credentials from '../src/model-access/credentials/index.mjs';
import { attach } from '../src/model-access/credentials/local-source.mjs';
import { gateways, setRoleLines } from '../src/model-access/routes.js';

const secret = 'synthetic-boundary-key';
const legacyCipher = Buffer.from([0x76, 0x31, 0x30, 0x00, 0x07, 0x08]);
let stored = null;
const gatewayStored = new Map();
attach({
  store: {
    getCredential: () => stored,
    removeCredential: () => { stored = null; },
    getGatewayCredential: (gateway) => gatewayStored.get(gateway) ?? null,
    putGatewayCredential: (gateway, value) => { gatewayStored.set(gateway, value); },
    removeGatewayCredential: (gateway) => { gatewayStored.delete(gateway); },
  },
});

const unknownLine = (error) => error.publicMessage === '找不到这个账号的模型设置。';

test('没有保存密钥时不能生成；目录给出网关与四条线路', () => {
  stored = null;
  const status = credentials.status();
  assert.equal(status.mode, 'unavailable');
  assert.equal(status.source, 'local');
  const catalog = credentials.catalog();
  assert.deepEqual(catalog.gateways.map(({ id, baseUrl }) => [id, baseUrl]), [['pa', 'https://cf.api.fan'], ['gc', 'https://gptcodex.top/v1'], ['bl', 'https://buliangrenai.com']]);
  assert.deepEqual(catalog.gateways.map(({ id, builtin }) => [id, builtin]), [['pa', true], ['gc', false], ['bl', true]], 'Pa 与 BL 线路有安装包自带密钥');
  assert.deepEqual(catalog.lines.map(({ lineId, model, gateway }) => [lineId, model, gateway]), [
    ['gemini', 'gemini-4-neon', 'pa'], ['deepseek', 'deepseek-flash', 'pa'], ['gc', 'gpt-6.2-sol', 'gc'], ['bl', 'gpt-6.3-astra', 'bl'],
  ]);
  assert.ok(catalog.lines.every(({ available }) => available === true));
  assert.deepEqual(Object.keys(catalog.lines[0]).sort(), ['available', 'gateway', 'lineId', 'model', 'name', 'purpose']);
  return assert.rejects(credentials.resolve('draft'), (error) => error.publicMessage === 'Pa 线路还没有可用的 API 密钥，无法生成。请到「模型设置」→ Pa 线路填写。');
});

test('resolve 只给端点与请求头，不给裸密钥；任务路由沿用原映射', async () => {
  stored = Buffer.from(secret, 'utf8');
  const deepseek = await credentials.resolve('draft');
  assert.equal(deepseek.mode, 'live');
  assert.equal(deepseek.line, 'deepseek');
  assert.equal(deepseek.name, 'DeepSeek');
  assert.equal(deepseek.model, 'deepseek-flash');
  assert.equal(deepseek.endpoint, gateways.pa.baseUrl + '/v1/responses');
  assert.equal(deepseek.protocol, 'responses');
  assert.equal(deepseek.headers.Authorization, 'Bearer ' + secret);
  assert.equal(Object.hasOwn(deepseek, 'key'), false, '调用方拿不到可打日志的裸值');
  assert.deepEqual(Object.keys(deepseek).sort(), ['endpoint', 'headers', 'line', 'mode', 'model', 'name', 'protocol', 'redaction']);

  const idea = await credentials.resolve('dialogue');
  assert.equal(idea.line, 'deepseek', '构思与台词默认也走 DeepSeek');
  assert.equal(idea.model, 'deepseek-flash');
  setRoleLines({ idea: 'gemini' });
  try {
    const gemini = await credentials.resolve('dialogue');
    assert.equal(gemini.protocol, 'gemini');
    assert.equal(gemini.endpoint, gateways.pa.baseUrl + '/v1beta/models/' + encodeURIComponent('gemini-4-neon') + ':generateContent');
    assert.equal(gemini.headers['x-goog-api-key'], secret);
    assert.equal(gemini.redaction.redact('Authorization: Bearer ' + secret), 'Authorization: ［已隐藏］');
  } finally { setRoleLines({}); }

  assert.equal((await credentials.resolve('rule-complete')).line, 'deepseek');
  await assert.rejects(credentials.resolve('nope'), (error) => error.publicMessage === '模型任务无法启动。');
});

test('状态：明文密钥可用，旧版密文或无效条目按无效处理并提示重输', () => {
  stored = Buffer.from(secret, 'utf8');
  assert.equal(credentials.status().mode, 'live');
  stored = legacyCipher;
  const broken = credentials.status();
  assert.equal(broken.mode, 'invalid');
  assert.match(broken.reason, /无效/);
  assert.doesNotMatch(broken.reason, /解不开|加密/);
  stored = Buffer.from(secret, 'utf8');
});

test('按主体取凭据：本机只接受 local，账号主体转到云端实现', async () => {
  stored = Buffer.from(secret, 'utf8');
  assert.equal((await credentials.resolve('draft', 'local')).line, 'deepseek');
  assert.equal(credentials.status(undefined).mode, 'live');

  assert.throws(() => credentials.status('account-2'), unknownLine);
  await assert.rejects(credentials.resolve('draft', 'account-2'), unknownLine);
  await assert.rejects(credentials.resolve('draft', 'account:acc_other'), unknownLine);
  assert.throws(() => credentials.catalog('account-2'), unknownLine);
  assert.throws(() => credentials.status('device'), unknownLine, '来源仍是本机时不认设备主体');
  await assert.rejects(credentials.clear('account-2'), unknownLine);
  assert.equal(credentials.status().mode, 'live', '被拒的主体不动本机凭据');
});

test('清除后没有可用密钥', async () => {
  await credentials.clear();
  assert.equal(credentials.status().mode, 'unavailable');
});

test('自定义状态仅暴露已存标记，无效条目不回显底层内容', async () => {
  stored = Buffer.from(secret, 'utf8');
  assert.deepEqual(credentials.localKeyStatus(), { mode: 'live', credential: 'user', selected: 'user', saved: true });
  stored = legacyCipher;
  try {
    const status = credentials.localKeyStatus();
    assert.equal(status.mode, 'invalid');
    assert.equal(status.selected, 'user');
    assert.equal(status.saved, true);
    assert.doesNotMatch(JSON.stringify(status), /synthetic-boundary-key|解不开|加密/);
    await assert.rejects(credentials.resolve('draft'), error => error.message === '本机密钥无效。' && !error.publicMessage.includes(secret));
  } finally { stored = Buffer.from(secret, 'utf8'); }
});

test('每条线路各存各的密钥：GC 与 BL 线路没存密钥时不影响 Pa 线路', async () => {
  stored = Buffer.from(secret, 'utf8');
  gatewayStored.clear();
  setRoleLines({ plan: 'bl' });
  assert.equal((await credentials.resolve('draft')).headers.Authorization, 'Bearer ' + secret);
  await assert.rejects(credentials.resolve('outline'), (error) => error.failureCode === 'no-route');
  await assert.rejects(credentials.resolve('outline'), (error) => error.publicMessage === 'BL 线路还没有可用的 API 密钥，无法生成。请到「模型设置」→ BL 线路填写。');
  assert.throws(() => credentials.resolveLocalLine('gc'), (error) => error.publicMessage === 'GC 线路还没有可用的 API 密钥，无法生成。请到「模型设置」→ GC 线路填写。');
  assert.deepEqual(credentials.localMissingLines(), [
    { id: 'gc', name: 'GC 线路', mode: 'unavailable' },
    { id: 'bl', name: 'BL 线路', mode: 'unavailable' },
  ], '总状态点名缺密钥的线路');
  assert.deepEqual(credentials.localKeyStatuses(), {
    pa: { mode: 'live', credential: 'user', selected: 'user', saved: true },
    gc: { mode: 'unavailable', selected: 'auto', saved: false },
    bl: { mode: 'unavailable', selected: 'builtin', saved: false },
  });
  gatewayStored.set('gc', Buffer.from('synthetic-gc-key', 'utf8'));
  const gc = credentials.resolveLocalLine('gc');
  assert.equal(gc.endpoint, gateways.gc.baseUrl + '/responses');
  assert.equal(credentials.localKeyStatuses().gc.mode, 'live');
  assert.deepEqual(credentials.localMissingLines(), [{ id: 'bl', name: 'BL 线路', mode: 'unavailable' }]);
  gatewayStored.set('bl', Buffer.from('synthetic-bl-key', 'utf8'));
  const bl = await credentials.resolve('outline');
  assert.equal(bl.line, 'bl');
  assert.equal(bl.endpoint, gateways.bl.baseUrl + '/responses');
  assert.equal(bl.headers.Authorization, 'Bearer synthetic-bl-key');
  assert.equal(credentials.localKeyStatuses().bl.mode, 'live');
  assert.deepEqual(credentials.localMissingLines(), []);
  await credentials.clear('local', 'gc');
  assert.equal(gatewayStored.has('gc'), false, '清除只删这一条线路的密钥');
  assert.equal(gatewayStored.get('bl').toString(), 'synthetic-bl-key', 'BL 线路的密钥不动');
  assert.equal(stored.toString(), secret, 'Pa 线路的密钥不动');
  setRoleLines({});
});
