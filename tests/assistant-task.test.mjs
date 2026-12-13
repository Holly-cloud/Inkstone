import test from 'node:test';
import assert from 'node:assert/strict';
import { beginTask, taskNote, taskStep, endTask, relativeTime, durationText, taskView, taskLimits } from '../src/assistant/task-model.js';

// 合成时间线：只用字符串时间，不依赖真实时钟。
const at = (seconds) => new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();
const zero = Date.parse(at(0));

test('任务开始后就有最近活动时间与「正在做什么」', () => {
  const task = beginTask({ label: '处理指令', phase: '正在等模型返回', at: at(0) });
  const view = taskView(task, zero + 3000);
  assert.equal(view.state, 'running');
  assert.equal(view.label, '处理指令');
  assert.equal(view.phase, '正在等模型返回');
  assert.equal(view.activity, '3 秒前');
  assert.equal(view.step, null);
  assert.deepEqual(view.steps, []);
});

test('没有新动静超过阈值才变成「疑似无响应」，之前仍是进行中', () => {
  const task = beginTask({ label: '处理指令', phase: '正在等模型返回', at: at(0) });
  assert.equal(taskView(task, zero + taskLimits.staleMs - 1000).state, 'running');
  assert.equal(taskView(task, zero + taskLimits.staleMs + 1000).state, 'stale');
});

test('每次请求都算一次活动，时钟随之归零', () => {
  let task = beginTask({ label: '处理指令', phase: '正在等模型返回', at: at(0) });
  task = taskNote(task, { at: at(50), phase: '正在等模型决定下一步' });
  const view = taskView(task, zero + 53000);
  assert.equal(view.state, 'running');
  assert.equal(view.activity, '3 秒前');
  assert.equal(view.phase, '正在等模型决定下一步');
  assert.deepEqual(view.steps, [], '心跳不新增步骤');
});

test('步骤按顺序记下，序号沿用循环里的第几步', () => {
  let task = beginTask({ label: '处理指令', phase: '正在等模型返回', at: at(0) });
  task = taskStep(task, { at: at(2), label: '读取章节资料', detail: '《雾抵达之前》', step: 1, limit: 2 });
  task = taskStep(task, { at: at(4), label: '检索正文', detail: '命中 2 处', step: 2, limit: 2 });
  const view = taskView(task, zero + 5000);
  assert.deepEqual(view.steps.map((item) => item.label), ['读取章节资料', '检索正文']);
  assert.deepEqual(view.steps.map((item) => item.status), ['ok', 'ok']);
  assert.deepEqual(view.step, { index: 2, limit: 2 });
  assert.equal(view.activity, '刚刚');
});

test('结束不清空步骤，保留失败原因与用时；失败的一步与成功分开', () => {
  let task = beginTask({ label: '处理指令', phase: '正在等模型返回', at: at(0) });
  task = taskStep(task, { at: at(1), label: '读取章节资料', detail: '《雾抵达之前》', step: 1, limit: 2 });
  task = taskStep(task, { at: at(9), label: '这一步没有完成', detail: '无法调用模型，请检查本地服务。', status: 'fail' });
  task = endTask(task, { at: at(9), outcome: 'failed' });
  const view = taskView(task, zero + 13000);
  assert.equal(view.state, 'failed');
  assert.equal(view.activity, '4 秒前');
  assert.equal(view.duration, '9 秒');
  assert.deepEqual(view.steps.map((item) => item.status), ['ok', 'fail']);
  assert.equal(view.steps[1].detail, '无法调用模型，请检查本地服务。');
  // 结束后再来的事件不改变这次记录。
  const frozen = taskStep(task, { at: at(20), label: '迟到的结果' });
  assert.equal(frozen.steps.length, 2);
  assert.equal(endTask(task, { at: at(20), outcome: 'done' }).outcome, 'failed');
});

test('取消有独立状态与用时', () => {
  let task = beginTask({ label: '续写', phase: '正在等模型返回', at: at(0) });
  task = endTask(task, { at: at(4), outcome: 'cancelled' });
  const view = taskView(task, zero + 5000);
  assert.equal(view.state, 'cancelled');
  assert.equal(view.duration, '4 秒');
});

test('相对时间与用时都按中文习惯写整句', () => {
  assert.equal(relativeTime(at(0), zero + 1000), '刚刚');
  assert.equal(relativeTime(at(0), zero + 12000), '12 秒前');
  assert.equal(relativeTime(at(0), zero + 120000), '2 分钟前');
  assert.equal(relativeTime(at(0), zero + 7200000), '2 小时前');
  assert.equal(relativeTime('不是时间', zero), '');
  assert.equal(durationText(at(0), at(8)), '8 秒');
  assert.equal(durationText(at(0), at(75)), '1 分 15 秒');
  assert.equal(durationText(at(0), at(120)), '2 分钟');
  assert.equal(durationText(at(0), '坏数据'), '');
});
