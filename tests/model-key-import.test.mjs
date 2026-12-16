import test from 'node:test';
import assert from 'node:assert/strict';
import { maxBuiltinKeyFileBytes, parseBuiltinKeys } from '../src/model-access/credentials/builtin-key.mjs';

const fakePa = 'synthetic-import-pa-00000001';
const fakeGc = 'synthetic-import-gc-00000002';
const fakeBl = 'synthetic-import-bl-00000003';

test('密钥文件：apiKey 映射 Pa，gatewayKeys 按网关映射并可一次导入多条', () => {
  const parsed = parseBuiltinKeys(JSON.stringify({ apiKey: fakePa, gatewayKeys: { gc: fakeGc, bl: fakeBl } }));
  assert.deepEqual(parsed.keys, { pa: fakePa, gc: fakeGc, bl: fakeBl });
  assert.deepEqual(parsed.skipped, []);
});

test('密钥文件：单条无效只跳过对应线路，其余仍可导入', () => {
  const parsed = parseBuiltinKeys(JSON.stringify({ apiKey: fakePa, gatewayKeys: { gc: 'short', na: fakeGc } }));
  assert.deepEqual(parsed.keys, { pa: fakePa });
  assert.deepEqual(parsed.skipped.map((item) => [item.id, item.reason]), [['gc', '密钥格式无效'], ['na', '不是已知线路']]);
  assert.equal(JSON.stringify(parsed).includes('short'), false);
});

test('密钥文件：非 JSON、非对象与缺少字段给出明确中文错误且不回显内容', () => {
  assert.throws(() => parseBuiltinKeys('not-json ' + fakePa), (error) => error.publicMessage === '密钥文件不是有效的 JSON。' && !error.publicMessage.includes(fakePa));
  assert.throws(() => parseBuiltinKeys(JSON.stringify([fakePa])), (error) => error.publicMessage === '密钥文件格式不正确，应为 JSON 对象。');
  assert.throws(() => parseBuiltinKeys('{}'), (error) => error.publicMessage === '密钥文件格式不正确：缺少 apiKey 或 gatewayKeys。');
});

test('密钥文件：gatewayKeys 不是对象时记录未导入且不误读', () => {
  const parsed = parseBuiltinKeys(JSON.stringify({ apiKey: fakePa, gatewayKeys: [fakeGc] }));
  assert.deepEqual(parsed.keys, { pa: fakePa });
  assert.deepEqual(parsed.skipped.map((item) => [item.id, item.reason]), [['gatewayKeys', 'gatewayKeys 必须是对象']]);
});

test('密钥文件：大小上限供主进程读取时限制', () => {
  assert.equal(maxBuiltinKeyFileBytes, 64 * 1024);
});
