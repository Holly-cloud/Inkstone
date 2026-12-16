import { failureText } from '../../src/model-access/failures.js';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import executablePath from 'electron';
import { _electron as electron } from 'playwright-core';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { trialTemp } from '../fixtures/trial-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'assistant-responses-e2e-');
const profile = path.join(dir, 'profile');
const title = 'Responses 助手：顺序回喂四次取数，拒绝第五次并保留进度';
const prompt = '请读取章节资料并整理线索';
const summaries = [
  '【第 1 章《雾抵达之前》】\n状态：写作中 · 目标 2500 字\n章纲：林岚重返雾港，发现地图上不存在的三号栈桥，在那里收到落款为父亲的信。\n正文开头：雾是从海上来的，但最先消失的是街灯。',
  '【第 3 章《地图上的空白》】\n状态：已规划 · 目标 2600 字\n章纲：林岚叠比旧地图，并查出三号栈桥与旧邮局的关系。\n正文开头：（尚无正文）',
  '【第 1 章《雾抵达之前》】\n状态：写作中 · 目标 2500 字\n章纲：林岚重返雾港，发现地图上不存在的三号栈桥，在那里收到落款为父亲的信。\n正文开头：雾是从海上来的，但最先消失的是街灯。',
  '【第 3 章《地图上的空白》】\n状态：已规划 · 目标 2600 字\n章纲：林岚叠比旧地图，并查出三号栈桥与旧邮局的关系。\n正文开头：（尚无正文）',
  '【第 1 章《雾抵达之前》】\n状态：写作中 · 目标 2500 字\n章纲：林岚重返雾港，发现地图上不存在的三号栈桥，在那里收到落款为父亲的信。\n正文开头：雾是从海上来的，但最先消失的是街灯。',
];
const pair = (index, id, summary) => {
  const call_id = 'call_' + index;
  return [{ type: 'function_call', name: 'get-chapter', arguments: JSON.stringify({ id }), call_id },
    { type: 'function_call_output', call_id, output: JSON.stringify({ tool: 'get-chapter', ok: true, summary }) }];
};
const final = failureText('budget', 'assistant', '本轮已走 4 步（上限 4 步），助手还想继续取数。还需要 1 步，是否继续？回复「继续」我再接着查，不会自行往下跑。');
let app;
try {
  seedDesktopFixture(profile);
  app = await electron.launch({ executablePath, cwd: root, args: [
    path.join(root, 'tests/fixtures/assistant-responses-entry.mjs'),
    '--user-data-dir=' + profile, '--inkstone-test-transports',
  ] });
  const page = await app.firstWindow();
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
  await openHomeProject(page, '雾港来信');
  await page.locator('.nav [data-value="models"]').click();
  await page.locator('[data-gateway="pa"]').getByRole('radio', { name: '自定义密钥', exact: true }).check();
  await page.locator('#model-key-input-pa').fill('synthetic-responses-key');
  await page.locator('#model-key-form-pa').getByRole('button', { name: '保存密钥', exact: true }).click();
  await page.getByText('密钥已加密保存。', { exact: true }).waitFor();
  await page.locator('#model-key-input-gc').fill('synthetic-responses-gc-key');
  await page.locator('#model-key-form-gc').getByRole('button', { name: '保存密钥', exact: true }).click();
  await page.locator('[data-gateway="gc"] .model-key-status').filter({ hasText: '已配置' }).waitFor();
  await page.locator('[data-gateway="bl"]').getByRole('radio', { name: '自定义密钥', exact: true }).check();
  await page.locator('#model-key-input-bl').fill('synthetic-responses-bl-key');
  await page.locator('#model-key-form-bl').getByRole('button', { name: '保存密钥', exact: true }).click();
  await page.locator('[data-gateway="bl"] .model-key-status').filter({ hasText: '已配置' }).waitFor();
  await page.locator('.nav [data-value="write"]').click();
  await page.click('.ai-button');
  await page.getByText('已配置 · 四条任务线路').waitFor();
  await page.fill('#assistant-input', prompt);
  await page.locator('#composer [type=submit]').click();

  const task = page.locator('#assistant-task');
  const steps = task.locator('.task-step-detail');
  const names = summaries.map(summary => summary.split('\n')[0]);
  const requests = () => app.evaluate(() => globalThis.assistantResponses.requests);
  const release = () => app.evaluate(async () => {
    const stub = globalThis.assistantResponses;
    for (let i = 0; i < 100 && !stub.release; i++) await new Promise(resolve => setTimeout(resolve, 20));
    if (!stub.release) throw new Error('预期 Responses 桩正在等候放行');
    const resolve = stub.release;
    stub.release = null;
    resolve();
  });
  const checkProgress = async (step) => {
    await task.getByText('第 ' + step + ' / 4 步', { exact: true }).waitFor();
    assert.equal(await task.getAttribute('data-task-state'), 'running');
    await task.getByRole('status').getByText('正在等模型决定下一步', { exact: true }).waitFor();
    assert.deepEqual(await steps.allTextContents(), names.slice(0, step));
  };
  await checkProgress(1);
  await release();
  await checkProgress(2);
  await release();
  await checkProgress(3);
  await release();
  await checkProgress(4);
  await release();

  await page.waitForSelector('#assistant-task[data-task-state="done"]');
  assert.deepEqual(await steps.allTextContents(), names.slice(0, 4), '结束后保留四次成功取数，第五次只收到回包');
  assert.equal((await task.locator('.task-index').innerText()).replace(/\s+/gu, ' '), '走到第 4 / 4 步');
  assert.equal(await page.getByText(final, { exact: true }).count(), 1);
  assert.equal(await page.locator('.messages').getByText(final, { exact: true }).count(), 1);

  const calls = await requests();
  assert.equal(calls.length, 5, '第五次只收到回包，不取数也不再请求');
  const author = JSON.parse(calls[0].body.input[0].content);
  assert.equal(author.request, prompt);
  assert.equal(author.currentChapter, 'arrive');
  assert.equal(Object.hasOwn(author, 'sessionHistory'), false);
  const pairRows = [pair(1, 'arrive', summaries[0]), pair(2, 'map', summaries[1]), pair(3, 'arrive', summaries[2]), pair(4, 'map', summaries[3])];
  const expected = [[]];
  for (const row of pairRows) expected.push([...expected.at(-1), ...row]);
  for (const [index, { url, method, body }] of calls.entries()) {
    assert.equal(url, 'https://cf.api.fan/v1/responses');
    assert.equal(method, 'POST');
    assert.match(body.instructions, /取数使用声明的原生函数/);
    assert.match(body.instructions, /一轮最多 4 步取数/);
    assert.equal(body.instructions, calls[0].body.instructions);
    assert.deepEqual(Object.keys(body).sort(), ['input', 'instructions', 'model', 'parallel_tool_calls', 'store', 'stream', 'tool_choice', 'tools']);
    assert.equal(body.store, false);
    assert.equal(body.stream, false);
    assert.equal(body.tool_choice, 'auto');
    assert.equal(body.parallel_tool_calls, false);
    assert.deepEqual(body.tools.map(({ type, name, parameters }) => [type, name, parameters.required]), [
      ['function', 'get-chapter', ['id']], ['function', 'get-thread', ['id']], ['function', 'get-entry', ['id']], ['function', 'search-text', ['query']],
    ]);
    assert.deepEqual(body.input, [{ role: 'user', content: JSON.stringify(author) }, ...expected[index]], '第 ' + (index + 1) + ' 次请求的 input 顺序与摘要');
  }
  console.log('✓ ' + title);
  const send = async (value) => {
    await page.fill('#assistant-input', value);
    await page.locator('#composer [type=submit]').click();
  };
  await send('全角回包');
  const chat = page.locator('.messages');
  await chat.getByText('进展正常，伏笔仍是「待埋设」。', { exact: true }).waitFor();
  assert.equal(await chat.getByText('「kind」', { exact: false }).count(), 0, '全角引号 JSON 修复后不把原文贴给作者');
  assert.equal(await task.getAttribute('data-task-state'), 'done');
  await send('坏格式');
  await chat.getByText(/模型返回的内容无法解析/).last().waitFor();
  assert.equal(await chat.getByText('「kind」', { exact: false }).count(), 0, '坏 JSON 显示失败提示而非原文');
  assert.equal(await task.getAttribute('data-task-state'), 'failed');
  console.log('✓ 模型格式容错：全角引号可恢复，坏 JSON 不再把原文暴露给作者');
  for (const [prompt, count] of [['单次收尾', 1], ['两次收尾', 2], ['非法后修正', 1]]) {
    const start = (await requests()).length;
    await send(prompt);
    const conclusion = page.getByText(prompt + '：已完成。', { exact: true });
    await conclusion.waitFor();
    assert.equal(await conclusion.count(), 1);
    assert.equal(await steps.count(), count);
    const sequence = (await requests()).slice(start).map(({ body }) => body.input);
    assert.equal(sequence.length, prompt === '单次收尾' ? 2 : 3);
    const base = sequence[0];
    assert.ok(base.every(item => ['user', 'assistant'].includes(item.role)), '跨作者轮次仅保留文本项');
    for (const input of sequence) assert.deepEqual(input.slice(0, base.length), base);
    if (prompt === '非法后修正') {
      const [call, result] = sequence[1].slice(-2);
      assert.equal(call.call_id, result.call_id);
      const failure = JSON.parse(result.output);
      assert.equal(failure.ok, false);
      assert.match(failure.summary, /章节 ID/);
    }
  }
  for (const [prompt, message] of [['限流', '模型服务限流或额度不足'], ['超时', '模型服务等待超时']]) {
    await send(prompt);
    await page.locator('.messages').getByText(message, { exact: false }).last().waitFor();
    assert.equal(await task.getAttribute('data-task-state'), 'failed');
  }
  await send('取消');
  await page.waitForSelector('#assistant-task[data-task-state="running"]');
  await app.evaluate(async () => {
    for (let i = 0; i < 100 && !globalThis.assistantResponses.release; i++) await new Promise(resolve => setTimeout(resolve, 20));
    if (!globalThis.assistantResponses.release) throw new Error('取消时没有在途请求');
  });
  const start = (await requests()).length;
  await task.getByRole('button', { name: '取消请求' }).click();
  await release();
  await send('单次收尾');
  await page.waitForFunction(() => [...document.querySelectorAll('.messages .message')].filter(item => item.textContent === '单次收尾：已完成。').length === 2);
  await page.waitForSelector('#assistant-task[data-task-state="done"]');
  assert.equal((await requests()).length, start + 2, '迟到的原生调用不得触发续跑');
  console.log('✓ 单次与连续取数后答复、非法参数回传、429/504 与取消迟到');
} finally {
  try { await app?.close(); } finally { cleanup(); }
}
