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
  assert.match(view(), /校验中.*调用：3\/90.*估算中/u);
  const fresh = formalView(b, { task, running: true, resultTab: '', batch: { kind: 'timeline' }, stage: '正在调用模型', batchStartedAt: new Date().toISOString() }).prep.html;
  assert.match(fresh, /data-prep-live data-prep-started="/u);
  assert.match(fresh, /第 3\/19 批 · 时间线与伏笔/u);
  assert.match(fresh, /正在调用模型/u);
  assert.match(fresh, /已完成 2\/19 批/u);
  assert.match(fresh, /本批已用 <time data-prep-elapsed="/u);
  assert.match(fresh, /data-prep-live-hint hidden/u, '刚开始不急着显示等待过久的安抚文案');
  const waited = formalView(b, { task, running: true, resultTab: '', batch: { kind: 'timeline' }, stage: '正在调用模型', batchStartedAt: stamp(0) }).prep.html;
  assert.match(waited, /通常每批需要 1–3 分钟/u);
  assert.doesNotMatch(waited, /data-prep-live-hint hidden/u, '等久了给出安抚文案');
  const liveHtml = waited.match(/<div class="prep-live"[\s\S]*?<\/p><\/div>/u)?.[0] ?? '';
  assert.match(liveHtml, /通常每批需要 1–3 分钟/u);
  assert.doesNotMatch(liveHtml, /%|剩余/u, '等待进度不伪造百分比或剩余时间');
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
  assert.doesNotMatch(overview, /限流|无效结果|formal-overview-failures/u, '完成放行后旧失败不再挂在页面上');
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

test('已成功批次的旧失败不再挂在底部，格式失败主文案是人话、技术错误留在诊断详情', () => {
  const b = book(), p = b.production;
  p.pendingPlan = { id: 'c', status: 'draft', basePlanVersion: 0, basis: formalBasis(b), story: {}, world: {} };
  p.preparation = {
    state: 'failed', index: 3, total: 19, kind: 'timeline', failureCode: 'structure',
    reason: '第 3/19 批「时间线与伏笔」：模型返回的格式不符合本批要求（不是你的操作问题）。已自动重试 2 次仍未通过，本批候选未保存。 此前已保存的候选和已发布计划不变。 可以点「重试本批」重新生成这一批。',
    diagnostic: { code: 'structure', parseError: { reason: '请将 result 改为本批契约要求的非空对象。' } }, at: stamp(9),
  };
  const task = { label: formalChainLabel, outcome: 'failed', lastAt: stamp(9), steps: [
    { label: '第 2/19 批 · 人物关系与世界规则', status: 'fail', detail: '旧回包语法错误' },
    { label: '第 2/19 批 · 人物关系与世界规则', status: 'ok', at: stamp(8), startedAt: stamp(6) },
    { label: '第 3/19 批 · 时间线与伏笔', status: 'fail', detail: '中间尝试失败' },
  ] };
  const overview = preparationOverview(b, { task });
  assert.match(overview, /第 3\/19 批/u);
  assert.doesNotMatch(overview, /旧回包语法错误|中间尝试失败/u, '已成功批次和当前批的旧尝试不重复挂出');
  const html = formalView(b, { resultTab: '' }).prep.html;
  assert.match(html, /模型返回的格式不符合本批要求（不是你的操作问题）/u);
  assert.match(html, /错误码：structure/u);
  assert.match(html, /查看诊断详情/u);
  assert.doesNotMatch(html, /failure-attempts|降级提示/u, '旧记录没有 attempts 时保持原样');
  assert.match(html, /请将 result 改为本批契约要求的非空对象/u, '技术校验错误保留在可展开诊断里');
});

test('主岗位与基础岗位都失败时同时展示两次尝试与降级提示，并保留主错误码', () => {
  const b = book(), p = b.production;
  p.pendingPlan = { id: 'c', status: 'draft', basePlanVersion: 0, basis: formalBasis(b), story: {}, world: {} };
  p.preparation = {
    state: 'failed', index: 5, total: 9, kind: 'segments', failureCode: 'syntax', reason: '模型返回的格式不符合本批要求。', at: stamp(9),
    diagnostic: { code: 'syntax', failureCode: 'syntax', task: 'formal-prepare', retryNotice: '模型未按要求返回，已尝试基础岗位重试仍失败。',
      fallbackNotice: 'AI刚才流口水了，正在让deepseek接手。',
      attempts: [
        { role: 'primary', line: 'bl', lineLabel: 'BL 线路 · GPT · gpt-6.2-sol', model: 'gpt-6.2-sol', failureCode: 'syntax', message: '主岗位回了 Markdown 细纲。' },
        { role: 'base', line: 'deepseek', lineLabel: 'Pa 线路 · DeepSeek · deepseek-flash', model: 'deepseek-flash', failureCode: 'structure', message: '基础岗位把章节 UUID 填进 setupIds。' },
      ] },
  };
  const html = formalView(b, { resultTab: '' }).prep.html;
  assert.match(html, /错误码：syntax/u, '主错误码仍是首次失败');
  assert.match(html, /aria-label="降级提示">AI刚才流口水了，正在让deepseek接手。</u);
  assert.match(html, /data-attempt="primary"[\s\S]*主岗位[\s\S]*BL 线路 · GPT · gpt-6\.2-sol[\s\S]*→ syntax[\s\S]*主岗位回了 Markdown 细纲。/u);
  assert.match(html, /data-attempt="base"[\s\S]*基础岗位[\s\S]*Pa 线路 · DeepSeek · deepseek-flash[\s\S]*→ structure[\s\S]*基础岗位把章节 UUID 填进 setupIds。/u);
  assert.match(html, /查看诊断详情/u);
  assert.match(html, /降级提示：AI刚才流口水了，正在让deepseek接手。/u);
  assert.match(html, /原模型尝试：BL 线路 · GPT · gpt-6\.2-sol[\s\S]*错误码 syntax/u);
  assert.match(html, /基础岗位尝试：Pa 线路 · DeepSeek · deepseek-flash[\s\S]*错误码 structure/u);
});

test('筹备开始前显示本批将走的模型线路，放行后不挂过期的线路提示', () => {
  const b = book();
  const routes = { prepare: 'BL 线路 · GPT · gpt-6.2-sol', draft: 'Pa 线路 · DeepSeek · deepseek-flash', extract: 'Pa 线路 · DeepSeek · deepseek-flash' };
  const before = formalView(b, { resultTab: '', routes }).prep.html;
  assert.match(before, /data-prep-route="prepare">本批模型线路：<strong>BL 线路 · GPT · gpt-6\.2-sol<\/strong>（大纲规划岗位/u);
  const running = formalView(b, { resultTab: '', routes, running: true, batch: { kind: 'story' } }).prep.html;
  assert.match(running, /data-prep-route="prepare"/u, '运行中的当前批也标明线路');
  b.production.phase = 'ready';
  const released = formalView(b, { resultTab: '', routes }).prep.html;
  assert.doesNotMatch(released, /data-prep-route/u, '已放行没有下一批，不显示线路提示');
  assert.doesNotMatch(formalView(b, { resultTab: '' }).prep.html, /data-prep-route/u, '未取到岗位线路时不显示空提示');
});

test('真实错误探针在筹备失败卡展开真实错误，同时保留诊断详情与降级提示', () => {
  const b = book(), p = b.production;
  p.pendingPlan = { id: 'c', status: 'draft', basePlanVersion: 0, basis: formalBasis(b), story: {}, world: {} };
  p.preparation = {
    state: 'failed', index: 3, total: 19, kind: 'timeline', failureCode: 'structure',
    reason: '第 3/19 批「时间线与伏笔」：模型返回的格式不符合本批要求（不是你的操作问题）。',
    authorDetail: 'events[0].day 必须为正整数，实际得到 0。', at: stamp(9),
    diagnostic: {
      code: 'structure', failureCode: 'structure', task: 'formal-prepare', responseLabel: '模型回包解析未通过',
      parseError: { reason: 'events[0].day 必须为正整数。' }, preview: 'Bad Gateway 页面内容',
      fallbackNotice: 'AI刚才流口水了，正在让deepseek接手。',
      attempts: [
        { role: 'primary', failureCode: 'structure', lineLabel: 'BL 线路 · GPT · gpt-6.2-sol', message: '主岗位事件日期写成 0。' },
        { role: 'base', failureCode: 'syntax', lineLabel: 'Pa 线路 · DeepSeek · deepseek-flash', message: '基础岗位回了 Markdown。' },
      ],
    },
  };
  const html = formalView(b, { resultTab: '' }).prep.html;
  assert.match(html, /<details class="failure-probe" data-error-probe><summary>真实错误探针<\/summary><pre>/u);
  assert.match(html, /原始错误：events\[0\]\.day 必须为正整数，实际得到 0。/u);
  assert.match(html, /校验原因：events\[0\]\.day 必须为正整数。/u);
  assert.match(html, /主岗位原始错误：错误码 structure · 主岗位事件日期写成 0。/u);
  assert.match(html, /基础岗位原始错误：错误码 syntax · 基础岗位回了 Markdown。/u);
  assert.match(html, /上游响应原文：Bad Gateway 页面内容/u);
  assert.match(html, /降级提示：AI刚才流口水了，正在让deepseek接手。/u);
  assert.match(html, /查看诊断详情/u, '既有诊断详情入口保留');
  assert.match(html, /aria-label="降级提示"/u, '既有降级提示保留');
});
