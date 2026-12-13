import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalView, preparationOverview } from '../src/project/formal-view.js';
import { formalChainLabel, formalProject } from '../src/project/formal-production.js';

const book = () => formalProject({ title: '筹备测试' });
const stamp = second => new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
const step = (label, start, end) => ({ label, status: 'ok', startedAt: stamp(start), at: stamp(end) });

test('准备度只显示真实筹备；估算只用至少两个已完成批次', () => {
  const b = book();
  assert.equal(preparationOverview(b, {}), '');
  b.production.pendingPlan = { story: {}, world: {} };
  b.production.usedCalls = 3;
  const task = { label: formalChainLabel, phase: '校验中', lastAt: stamp(10), outcome: 'running', steps: [step('故事骨架', 0, 2)] };
  task.phase = '第 3/17 批 · 时间线与伏笔 · 校验中';
  const view = () => formalView(b, b.chapters[0], { task, running: true, directoryQuery: '' });
  assert.match(preparationOverview(b, { task, running: true }), /已完成 2\/17 批.*最近活动/u);
  assert.doesNotMatch(preparationOverview(b, { task, running: true }), /校验中|预计剩余|调用/u);
  assert.match(view(), /校验中.*调用：3\/45.*估算中/u);
  task.steps.push(step('世界规则', 2, 6), { status: 'fail', at: stamp(9), startedAt: stamp(0), label: '无效样本' });
  assert.match(view(), /预计剩余：约 45 秒/u);
});

test('停止原因转义、额度耗尽不提供重试，完成仅在折叠记录中保留历史失败', () => {
  const b = book(), p = b.production;
  p.preparation = { state: 'paused', kind: 'story', index: 1, reason: '<原因>', at: stamp(2) };
  assert.match(preparationOverview(b, {}), /data-state="paused".*继续筹备/u);
  p.preparation.state = 'failed';
  assert.match(formalView(b, b.chapters[0], { directoryQuery: '' }), /批次失败.*重试本批[\s\S]*本批未保存.*&lt;原因&gt;/u);
  p.usedCalls = p.callLimit;
  assert.doesNotMatch(preparationOverview(b, {}), /继续筹备|重试本批/u);
  delete p.preparation;
  p.phase = 'ready';
  const task = { label: formalChainLabel, outcome: 'done', startedAt: stamp(0), endedAt: stamp(30), lastAt: stamp(30), steps: [
    { label: '第 3/17 批 · 时间线与伏笔 · 没有完成', status: 'fail', detail: '限流' },
    { label: '第 3/17 批 · 时间线与伏笔', status: 'fail', detail: '无效结果' },
    step('第 17/17 批 · 章纲与短简报', 28, 30),
  ] };
  const overview = preparationOverview(b, { task });
  assert.match(overview, /成功完成 17\/17 批.*总耗时 30 秒/u);
  assert.doesNotMatch(overview, /失败回看|批次失败|重试本批/u);
  assert.match(overview, /<details class="formal-overview-failures"><summary>筹备记录<\/summary>.*已处理的历史记录.*限流；无效结果/u);
});
