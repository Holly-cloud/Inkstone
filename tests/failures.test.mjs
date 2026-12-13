import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failures, failureText } from '../src/model-access/failures.js';
import { runModel } from '../src/model-access/service.mjs';
import { parsePlan } from '../src/model-access/client.js';

const live = { mode: 'live', model: 'stub' };
const http = status => () => new Response(null, { status });
const reply = content => () => Response.json({ choices: [{ message: { content } }] });
for (const [code, transport, retry, task] of [
  ['no-route', null, false], ['auth', http(401), false], ['rate-limit', http(429), true],
  ['upstream-timeout', http(504), true], ['network', () => { throw new TypeError('offline'); }, true],
  ['envelope', () => new Response('<html>'), true], ['incomplete', reply(''), true],
  ['syntax', reply('{'), true, 'formal-chapter'], ['structure', reply('{}'), true, 'formal-handoff'],
]) test(code + '：源头分类和用户文案', async () => {
  await assert.rejects(runModel(transport ? live : { mode: 'unavailable' }, task ?? 'formal-prepare', {}, undefined, undefined, transport), { failureCode: code });
  const [, retryable, happened, next] = failures[code];
  assert.equal(retryable, retry);
  assert.equal(failureText(code, 'prepare'), happened + ' 此前已保存的候选和已发布计划不变。 ' + next);
});

test('取消和本机超时走不同分类，不等真实计时器', async t => {
  const stop = AbortSignal.abort();
  await assert.rejects(runModel(live, 'formal-chapter', {}, stop), { failureCode: 'cancelled' });
  t.mock.method(AbortSignal, 'timeout', () => stop);
  await assert.rejects(runModel(live, 'formal-chapter', {}, undefined, undefined, (_, { signal }) => signal.throwIfAborted()), { failureCode: 'local-timeout' });
  assert.notEqual(failures.cancelled[0], failures['local-timeout'][0]);
});

test('助手区分非法 JSON 和不是对象的结果', () => {
  assert.throws(() => parsePlan('{'), { failureCode: 'syntax' });
  assert.throws(() => parsePlan('[]'), { failureCode: 'structure' });
});
