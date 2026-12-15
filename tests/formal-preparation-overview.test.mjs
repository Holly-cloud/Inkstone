import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalView, preparationOverview } from '../src/project/formal-view.js';
import { formalBasis, formalChainLabel, formalProject } from '../src/project/formal-production.js';

const book = () => formalProject({ title: '筹备测试' });
const stamp = second => new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
const step = (label, start, end) => ({ label, status: 'ok', startedAt: stamp(start), at: stamp(end) });

test('准备度只显示真实筹备；估算只用至少两个已完成批次', () => {
  const b = book();
  assert.equal(preparationOverview(b, {}), '');
  b.production.pendingPlan = { story: {}, world: {} };
  b.production.usedCalls = 3;
  const task = { label: formalChainLabel, phase: '校验中', lastAt: stamp(10), outcome: 'running', steps: [step('故事骨架', 0, 2)] };
  task.phase = '第 3/19 批 · 时间线与伏笔 · 校验中';
  const view = () => formalView(b, { task, running: true, resultTab: '' }).prep.html;
  const runningOverview = preparationOverview(b, { task, running: true });
  assert.match(runningOverview, /已完成 2\/19 批.*最近活动/u);
  assert.doesNotMatch(runningOverview, /校验中|预计剩余|调用/u);
  assert.match(runningOverview, /class="batch-board" data-selected="timeline"/u, '进行中的阶段默认选中');
  assert.match(runningOverview, /data-kind="story" data-value="story" data-state="done"><input class="batch-radio" type="radio" name="prep-stage" value="story">/u);
  assert.match(runningOverview, /data-kind="timeline" data-value="timeline" data-state="running"><input class="batch-radio" type="radio" name="prep-stage" value="timeline" checked>/u);
  assert.match(runningOverview, /第 1–20 章[\s\S]*第 21–40 章[\s\S]*第 41–60 章/u, '批次明细按批列出章号范围');
  assert.match(view(), /校验中.*调用：3\/45.*估算中/u);
  task.steps.push(step('世界规则', 2, 6), { status: 'fail', at: stamp(9), startedAt: stamp(0), label: '无效样本' });
  assert.match(view(), /预计剩余：约 51 秒/u);
});

test('停止原因转义、额度耗尽不提供重试，完成后的历史失败只作次要记录', () => {
  const b = book(), p = b.production;
  p.preparation = { state: 'paused', kind: 'story', index: 1, reason: '<原因>', at: stamp(2) };
  assert.match(preparationOverview(b, {}), /data-state="paused".*继续筹备/u);
  p.preparation.state = 'failed';
  assert.match(formalView(b, { resultTab: '' }).prep.html, /本批未保存[\s\S]*<li>&lt;原因&gt;<\/li>[\s\S]*重试本批/u);
  p.usedCalls = p.callLimit;
  assert.doesNotMatch(preparationOverview(b, {}), /继续筹备|重试本批/u);
  delete p.preparation;
  p.phase = 'ready';
  p.plan = { story: {}, world: {}, timeline: {}, volumes: [{}], segments: Array.from({ length: 3 }, () => ({})), outlines: Array.from({ length: 60 }, () => ({})) };
  const task = { label: formalChainLabel, outcome: 'done', startedAt: stamp(0), endedAt: stamp(30), lastAt: stamp(30), steps: [
    { label: '第 3/19 批 · 时间线与伏笔 · 没有完成', status: 'fail', detail: '限流' },
    { label: '第 3/19 批 · 时间线与伏笔', status: 'fail', detail: '无效结果' },
    step('第 8/19 批 · 章纲与短简报 · 第 1–5 章', 28, 30),
  ] };
  const overview = preparationOverview(b, { task });
  assert.match(overview, /成功完成 19\/19 批.*总耗时 30 秒/u);
  assert.doesNotMatch(overview, /失败回看|批次失败|重试本批/u);
  assert.match(overview, /<div class="formal-overview-failures" aria-label="筹备记录">.*已处理的历史记录.*限流；无效结果/u);
  assert.match(overview, /class="batch-board" data-selected="outlines"/u, '完成态默认看最后的多批阶段');
  assert.match(overview, /class="batch-radio" type="radio" name="prep-stage" value="outlines" checked>/u);
  assert.match(overview, /data-kind="segments" data-value="segments" data-state="done"><input class="batch-radio" type="radio" name="prep-stage" value="segments">/u);
  assert.match(overview, /class="batch-panel" id="batch-panel-outlines" data-kind="outlines" data-state="done"[\s\S]*已完成 · 12\/12 批/u);
  assert.match(overview, /<li class="batch-item" data-kind="segments" data-state="done" data-start="20" data-end="40"><span class="batch-mark" aria-hidden="true">✓<\/span><span class="batch-range">第 21–40 章<\/span><span class="batch-state">已完成<\/span><\/li>/u, '展开后每批打勾并写明章号范围');
  assert.match(overview, /<li class="batch-item" data-kind="outlines" data-state="done" data-start="55" data-end="60"><span class="batch-mark" aria-hidden="true">✓<\/span><span class="batch-range">第 56–60 章<\/span><span class="batch-state">已完成<\/span><\/li>/u);
  assert.match(overview, /第 1–5 章[\s\S]*第 6–10 章[\s\S]*第 56–60 章/u);
  assert.match(overview, /data-kind="segments" data-state="done" data-start="0" data-end="20">/u);
  assert.match(overview, /耗时 2 秒/u);
});

test('运行中的多批阶段默认展开，当前批高亮', () => {
  const b = book(), p = b.production;
  p.pendingPlan = { id: 'c', status: 'draft', basePlanVersion: 0, basis: formalBasis(b), story: {}, world: {}, timeline: {}, volumes: [{}], segmentDraft: [{}] };
  p.usedCalls = 5;
  const html = preparationOverview(b, { running: true });
  assert.match(html, /class="batch-board" data-selected="segments"/u);
  assert.match(html, /data-kind="segments" data-value="segments" data-state="running"><input class="batch-radio" type="radio" name="prep-stage" value="segments" checked>/u);
  assert.match(html, /class="batch-panel" id="batch-panel-segments" data-kind="segments" data-state="running"/u);
  assert.match(html, /<li class="batch-item" data-kind="segments" data-state="done" data-start="0" data-end="20">[\s\S]*?✓[\s\S]*?第 1–20 章[\s\S]*?已完成/u);
  assert.match(html, /<li class="batch-item is-current" data-kind="segments" data-state="running" data-start="20" data-end="40">[\s\S]*?第 21–40 章[\s\S]*?进行中/u, '当前批高亮并写明范围');
});
