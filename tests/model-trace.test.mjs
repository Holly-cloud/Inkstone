import test from 'node:test';
import { responsesFixture } from './fixtures/responses-fixture.mjs';
import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { trialTemp } from './fixtures/trial-temp.mjs';
import { createModelTrace, traceLimits } from '../src/desktop/storage/model-trace.mjs';
import { lineConfig } from '../src/model-access/routes.js';
import { createRedaction, runModel } from '../src/model-access/service.mjs';

// 调用方只拿到端点、请求头与脱敏能力，拿不到密钥本身。
const liveConfig = (line, key) => ({ ...lineConfig(line, key), redaction: createRedaction(key) });

const root = import.meta.dirname + '/..';

test('开发者模式默认开启；本机明确关闭后重新读取仍是关闭', (t) => {
  const { dir, cleanup } = trialTemp(root, 'trace-default-');
  t.after(cleanup);
  assert.equal(createModelTrace(dir).enabled(), true);
  const trace = createModelTrace(dir);
  trace.setEnabled(false);
  assert.equal(readFileSync(join(dir, 'developer', 'settings.json'), 'utf8'), 'false');
  assert.equal(createModelTrace(dir).enabled(), false, '显式关闭后重启不应回到默认开启');
  trace.setEnabled(true);
  assert.equal(createModelTrace(dir).enabled(), true);
});

test('关闭开发者模式后不落盘；开启后两种协议均在发送前落盘，返回后补全，不落凭据', async (t) => {
  const { dir, cleanup } = trialTemp(root, 'trace-unit-');
  t.after(cleanup);
  const file = join(dir, 'developer', 'model-traces.json');
  const trace = createModelTrace(dir);
  trace.setEnabled(false);
  const key = 'synthetic-trace-credential';
  const input = { text: '第一行\n另起一行，保留原文。' };
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body);
    const native = Boolean(body.contents);
    if (trace.enabled()) {
      const row = createModelTrace(dir).list()[0];
      assert.equal(row.status, 'sent');
      assert.equal(row.system, native ? body.systemInstruction.parts[0].text : body.instructions);
      assert.equal(row.systemParts.map((part) => part.text).join('\n'), row.system);
      assert.equal(row.user, native ? body.contents[0].parts[0].text : body.input[0].content);
      assert.equal(row.finishedAt, null);
    } else assert.equal(existsSync(file), false);
    return Response.json({ ...(native ? { candidates: [{ content: { parts: [{ text: '桩回包' }] }, finishReason: 'STOP' }], usageMetadata: { totalTokenCount: 10 } } : responsesFixture(body.model, '桩回包')), authorization: options.headers.Authorization, diagnostic: key });
  });
  const config = liveConfig('deepseek', key);
  await runModel(config, 'intro', input, undefined, trace);
  assert.equal(existsSync(file), false);
  trace.setEnabled(true);
  assert.equal(createModelTrace(dir).enabled(), true);
  for (const [task, line] of [['intro', 'deepseek'], ['dialogue', 'gemini']]) {
    assert.equal(await runModel(liveConfig(line, key), task, input, undefined, trace), '桩回包');
    const row = trace.list()[0];
    assert.equal(row.line, line);
    assert.equal(row.status, 'ok');
    assert.equal(row.httpStatus, 200);
    assert.equal(row.user, JSON.stringify(input));
    assert.equal(row.parameters.protocol, line === 'gemini' ? 'gemini' : 'responses');
    assert.deepEqual(row.usage, line === 'gemini' ? { totalTokenCount: 10 } : { input_tokens: 20, output_tokens: 12, total_tokens: 32 });
    assert.match(row.response, /桩回包/);
    assert.ok(row.finishedAt && row.durationMs >= 0);
  }
  assert.ok(!readFileSync(file, 'utf8').includes(key));
  trace.setEnabled(false);
  assert.equal(createModelTrace(dir).enabled(), false);
});

test('UTF-8 单条截断、总量和条数轮转、清空后在途记录不复活', (t) => {
  const { dir, cleanup } = trialTemp(root, 'trace-limits-');
  t.after(cleanup);
  const trace = createModelTrace(dir);
  trace.setEnabled(true);
  const file = join(dir, 'developer', 'model-traces.json');
  let first;
  for (let i = 0; i <= traceLimits.maxEntries; i++) {
    const id = trace.start({ task: 'draft' });
    first ??= id;
  }
  assert.equal(trace.list().length, traceLimits.maxEntries);
  assert.ok(trace.list().every(({ id }) => id !== first));
  trace.clear();
  for (let i = 0; i < 17; i++) {
    const id = trace.start({ task: 'draft' });
    trace.finish(id, { response: '字'.repeat(180000), status: 'ok' });
  }
  const rows = trace.list();
  assert.ok(rows.length < 17 && statSync(file).size <= traceLimits.maxFileBytes);
  assert.ok(rows.every((row) => row.truncated && Buffer.byteLength(JSON.stringify(row)) <= traceLimits.maxEntryBytes));
  const pending = trace.start({ task: 'assistant' });
  trace.clear();
  trace.finish(pending, { response: '晚到' });
  assert.deepEqual(trace.list(), []);
});

test('调用记录过滤编码密钥、任意认证方案、查询参数及 usage 凭据', async (t) => {
  const { dir, cleanup } = trialTemp(root, 'trace-redaction-');
  t.after(cleanup);
  const trace = createModelTrace(dir);
  trace.setEnabled(true);
  const config = liveConfig('deepseek', 'fixture+token with space');
  const variants = ['fixture%2btoken%20with%20space', 'fixture%2Btoken+with+space', '%66ixture%2btoken+with%20space'];
  const diagnostics = [
    'https://example.invalid/?key=fixture%2btoken&token=query-credential&chapter=7&%61pi_key=encoded-name-secret',
    'Authorization: Basic dXNlcjpwYXNz',
    'Proxy-Authorization: Token proxy-credential',
    'Authorization: ApiKey another-credential',
    'Authorization: Custom arbitrary-scheme-credential',
    ...variants,
  ].join('\n');
  const usage = { total_tokens: 42, access_token: 'usage-access-secret', apiKey: 'usage-api-secret', key: 'usage-key-secret', client_secret: 'usage-client-secret' };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...responsesFixture(config.model, '正文未变'), diagnostics, usage }));
  assert.equal(await runModel(config, 'intro', { text: diagnostics }, undefined, trace), '正文未变');
  t.mock.method(globalThis, 'fetch', async () => new Response(diagnostics, { status: 502 }));
  await assert.rejects(runModel(config, 'intro', {}, undefined, trace), /HTTP 502/);
  const [failed, success] = trace.list();
  assert.match(failed.response, /chapter=7/);
  assert.match(success.response, /key=［已隐藏］&token=［已隐藏］&chapter=7/);
  assert.equal(success.usage.total_tokens, 42);
  for (const field of ['access_token', 'apiKey', 'key', 'client_secret']) assert.equal(success.usage[field], '［已隐藏］');
  const disk = readFileSync(join(dir, 'developer', 'model-traces.json'), 'utf8');
  for (const secret of ['fixture+token with space', ...variants, 'fixture%2btoken', 'query-credential', 'encoded-name-secret', 'dXNlcjpwYXNz', 'proxy-credential', 'another-credential', 'arbitrary-scheme-credential', ...Object.values(usage).slice(1)]) assert.ok(!disk.includes(secret), '记录未过滤合成凭据：' + secret);
});

test('旧设置与记录迁移后仍可读；冲突时不覆盖或写入任一副本', (t) => {
  const { dir, cleanup } = trialTemp(root, 'trace-migrate-');
  t.after(cleanup);
  const oldSetting = join(dir, 'developer-mode.json');
  const oldTrace = join(dir, 'model-traces.json');
  const developer = join(dir, 'developer');
  const newTrace = join(developer, 'model-traces.json');
  const rows = '[{"id":"old","user":"旧正文"}]';
  writeFileSync(oldSetting, 'true');
  writeFileSync(oldTrace, rows);
  const trace = createModelTrace(dir);
  assert.equal(trace.enabled(), true);
  assert.deepEqual(trace.list(), JSON.parse(rows));
  assert.equal(readFileSync(join(developer, 'settings.json'), 'utf8'), 'true');
  assert.equal(existsSync(oldSetting), false);
  assert.equal(existsSync(oldTrace), false);
  writeFileSync(oldTrace, '[]');
  assert.throws(() => trace.start({ user: '新正文' }), /Conflicting/);
  assert.equal(readFileSync(oldTrace, 'utf8'), '[]');
  assert.equal(readFileSync(newTrace, 'utf8'), rows);
});

test('开发者目录联接不会被读取或写入', (t) => {
  const { dir, cleanup } = trialTemp(root, 'trace-link-');
  t.after(cleanup);
  const outside = join(dir, 'other');
  mkdirSync(outside);
  writeFileSync(join(outside, 'settings.json'), 'true');
  symlinkSync(outside, join(dir, 'developer'), 'junction');
  const trace = createModelTrace(dir);
  assert.equal(trace.enabled(), false);
  assert.throws(() => trace.setEnabled(true), /Unsafe developer directory/);
  assert.equal(readFileSync(join(outside, 'settings.json'), 'utf8'), 'true');
});

test('旧版停在 sent 的记录只读兼容：不改状态、不编造用量', (t) => {
  const { dir, cleanup } = trialTemp(root, 'trace-legacy-sent-');
  t.after(cleanup);
  const file = join(dir, 'developer', 'model-traces.json');
  mkdirSync(join(dir, 'developer'), { recursive: true });
  writeFileSync(file, JSON.stringify([{ id: 'old-sent', task: 'formal-chapter', status: 'sent', startedAt: '2026-12-19T05:10:28.440Z', finishedAt: null, durationMs: null, response: '', usage: null, httpStatus: null }]));
  const rows = createModelTrace(dir).list();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'sent');
  assert.equal(rows[0].finishedAt, null);
  assert.equal(rows[0].durationMs, null);
  assert.equal(rows[0].usage, null);
  assert.equal(JSON.parse(readFileSync(file, 'utf8'))[0].status, 'sent', '不擅改旧记录');
});

test('formal-prose-repair 与 formal-chapter 成功路径都收尾记录状态、耗时和用量', async (t) => {
  const { dir, cleanup } = trialTemp(root, 'trace-formal-ok-');
  t.after(cleanup);
  const trace = createModelTrace(dir);
  const key = 'synthetic-formal-trace-key';
  const config = liveConfig('deepseek', key);
  let reply = JSON.stringify({ paragraphs: [{ paragraph: 1, text: '改写后的段落' }] });
  t.mock.method(globalThis, 'fetch', async () => Response.json(responsesFixture(config.model, reply)));
  const repaired = await runModel(config, 'formal-prose-repair', { round: 1, targets: [] }, undefined, trace);
  assert.ok(Array.isArray(repaired.paragraphs));
  let row = trace.list()[0];
  assert.equal(row.task, 'formal-prose-repair');
  assert.equal(row.status, 'ok');
  assert.equal(row.httpStatus, 200);
  assert.ok(row.finishedAt && Number.isFinite(Date.parse(row.finishedAt)));
  assert.ok(Number.isFinite(row.durationMs) && row.durationMs >= 0);
  assert.equal(row.usage.total_tokens, 32);
  assert.ok(!JSON.stringify(row).includes(key), '记录不含密钥');

  reply = JSON.stringify({ text: '正式正文。' });
  const chapter = await runModel(config, 'formal-chapter', { part: 1, parts: 1 }, undefined, trace);
  assert.equal(chapter.text, '正式正文。');
  row = trace.list()[0];
  assert.equal(row.task, 'formal-chapter');
  assert.equal(row.status, 'ok');
  assert.equal(row.httpStatus, 200);
  assert.ok(row.finishedAt && Number.isFinite(row.durationMs) && row.durationMs >= 0);
  assert.equal(row.usage.total_tokens, 32);
});

test('formal-prose-repair 与 formal-chapter 失败路径都收尾记录错误状态与耗时', async (t) => {
  const { dir, cleanup } = trialTemp(root, 'trace-formal-fail-');
  t.after(cleanup);
  const trace = createModelTrace(dir);
  const key = 'synthetic-formal-trace-key';
  const config = liveConfig('deepseek', key);
  let respond = () => Response.json(responsesFixture(config.model, '不是合法 JSON'));
  t.mock.method(globalThis, 'fetch', async () => respond());
  await assert.rejects(runModel(config, 'formal-prose-repair', { round: 1, targets: [] }, undefined, trace), { failureCode: 'syntax' });
  let row = trace.list()[0];
  assert.equal(row.task, 'formal-prose-repair');
  assert.equal(row.status, 'error');
  assert.equal(row.httpStatus, 200);
  assert.equal(row.failureCode, 'syntax');
  assert.ok(row.finishedAt && Number.isFinite(row.durationMs) && row.durationMs >= 0);
  assert.equal(row.usage.total_tokens, 32, '已收到模型回包时失败也保留用量');

  respond = () => new Response('{"error":"bad"}', { status: 502 });
  await assert.rejects(runModel(config, 'formal-chapter', { part: 1, parts: 1 }, undefined, trace), { status: 502 });
  row = trace.list()[0];
  assert.equal(row.task, 'formal-chapter');
  assert.equal(row.status, 'error');
  assert.equal(row.httpStatus, 502);
  assert.ok(row.finishedAt && Number.isFinite(row.durationMs) && row.durationMs >= 0);

  respond = () => Response.json(responsesFixture(config.model, JSON.stringify({})));
  await assert.rejects(runModel(config, 'formal-chapter', { part: 1, parts: 1 }, undefined, trace), { failureCode: 'structure' });
  row = trace.list()[0];
  assert.equal(row.task, 'formal-chapter');
  assert.equal(row.status, 'error');
  assert.equal(row.httpStatus, 200);
  assert.equal(row.failureCode, 'structure');
  assert.ok(row.finishedAt && Number.isFinite(row.durationMs) && row.durationMs >= 0);
  assert.equal(row.usage.total_tokens, 32, '已收到模型回包时失败也保留用量');
});

test('rename 偶发失败会重试成功并完成收尾', (t) => {
  const { dir, cleanup } = trialTemp(root, 'trace-retry-');
  t.after(cleanup);
  const trace = createModelTrace(dir);
  const id = trace.start({ task: 'formal-chapter' });
  let renames = 0;
  const original = fs.renameSync;
  fs.renameSync = (...args) => {
    renames += 1;
    if (renames <= 2) { const error = new Error('synthetic busy'); error.code = 'EBUSY'; throw error; }
    return original(...args);
  };
  syncBuiltinESMExports();
  try {
    const ok = trace.finish(id, { status: 'ok', finishedAt: '2026-12-19T00:00:00.000Z', durationMs: 5, usage: { total_tokens: 9 }, httpStatus: 200 });
    assert.equal(ok, true);
    assert.equal(renames, 3, '前两次失败后第三次改名成功');
  } finally { fs.renameSync = original; syncBuiltinESMExports(); }
  const row = trace.list()[0];
  assert.equal(row.status, 'ok');
  assert.equal(row.usage.total_tokens, 9);
  assert.equal(row.httpStatus, 200);
  assert.equal(row.finishedAt, '2026-12-19T00:00:00.000Z');
  assert.equal(row.durationMs, 5);
});

test('写盘持续失败时收尾结果留在内存，下一次保存合并写回且不双记', (t) => {
  const { dir, cleanup } = trialTemp(root, 'trace-pending-');
  t.after(cleanup);
  const trace = createModelTrace(dir);
  const file = join(dir, 'developer', 'model-traces.json');
  const id = trace.start({ task: 'formal-prose-repair' });
  let fail = true;
  const original = fs.renameSync;
  fs.renameSync = (...args) => { if (fail) { const error = new Error('synthetic busy'); error.code = 'EBUSY'; throw error; } return original(...args); };
  syncBuiltinESMExports();
  const result = { status: 'ok', finishedAt: '2026-12-19T00:00:00.000Z', durationMs: 12, usage: { total_tokens: 21 }, httpStatus: 200 };
  try {
    assert.equal(trace.finish(id, result), false, '四次改名都失败时不抛并保留待补全');
    const memoryRow = trace.list()[0];
    assert.equal(memoryRow.status, 'ok');
    assert.equal(memoryRow.usage.total_tokens, 21);
    assert.equal(memoryRow.httpStatus, 200);
    const onDisk = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(onDisk.find((row) => row.id === id).status, 'sent', '写盘失败时磁盘仍是 sent');
    fail = false;
    const nextId = trace.start({ task: 'formal-chapter' });
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(saved.length, 2);
    const repaired = saved.find((row) => row.id === id);
    assert.equal(repaired.status, 'ok', '下一次保存把待补全结果合并写回');
    assert.equal(repaired.usage.total_tokens, 21);
    assert.equal(repaired.finishedAt, result.finishedAt);
    assert.equal(repaired.durationMs, 12);
    assert.equal(saved.find((row) => row.id === nextId).status, 'sent');
    assert.equal(trace.list().find((row) => row.id === id).status, 'ok');
  } finally { fs.renameSync = original; syncBuiltinESMExports(); }
});

test('诊断回调抛异常时 trace 仍正常收尾并记录状态与用量', async (t) => {
  const { dir, cleanup } = trialTemp(root, 'trace-onresult-');
  t.after(cleanup);
  const trace = createModelTrace(dir);
  const key = 'synthetic-onresult-key';
  const config = liveConfig('deepseek', key);
  const transport = async () => Response.json(responsesFixture(config.model, JSON.stringify({ paragraphs: [{ paragraph: 1, text: '改写后' }] })));
  const result = await runModel(config, 'formal-prose-repair', { round: 1, targets: [] }, undefined, trace, transport, () => { throw new Error('synthetic diagnosis failure'); });
  assert.ok(Array.isArray(result.paragraphs));
  const row = trace.list()[0];
  assert.equal(row.task, 'formal-prose-repair');
  assert.equal(row.status, 'ok');
  assert.equal(row.httpStatus, 200);
  assert.ok(row.finishedAt && Number.isFinite(row.durationMs) && row.durationMs >= 0);
  assert.equal(row.usage.total_tokens, 32);
});


