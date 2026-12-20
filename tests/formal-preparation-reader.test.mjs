import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalView } from '../src/project/formal-view.js';
import { formalProject, formalBasis, formalChainLabel, formalPreparationKinds } from '../src/project/formal-production.js';
import { materialFromInput } from '../src/project/material.js';
import { prepDrawerContent } from '../src/project/prep-drawer.js';

const bookWith = () => {
  const book = formalProject({ title: '筹备阅读', genre: '悬疑', premise: '选择的代价', defaultGoal: 2500 }, 'formal60');
  book.production.phase = 'plan';
  book.production.usedCalls = 2;
  book.production.pendingPlan = {
    id: 'candidate', basePlanVersion: 0, status: 'draft', basis: formalBasis(book),
    story: { proposition: '许灯必须决定是否承担越权代价', conflict: '说服宁舟延后闭港', stakes: '错过潮窗没有返港机会', opening: '发现半枚印章', turningPoint: '值班长拒绝例外签章', climax: '两人合开潮门', ending: '失联船返港', closed: true, looseEnds: [{ intent: 'carry', text: '航标员下一站未定' }] },
    world: {
      entries: [
        { id: 'lead', group: '人物', name: '许灯', description: '港务抄写员，想保住交接记录' },
        { id: 'rival', group: '人物', name: '宁舟', description: '值班长，想在闭港前避免事故' },
        { id: 'port', group: '世界观', name: '潮门港', description: '开闸须双人签章，越权即停职' },
      ],
      relations: [{ id: 'duty', from: 'lead', to: 'rival', label: '共同值守', description: '前期依规互相监督' }],
    },
  };
  return book;
};

test('六个横向标签按真实批次排序，运行中默认选中当前批并展示执行过程，已完成候选立即可读', () => {
  const b = bookWith();
  b.production.usedCalls = 4;
  b.production.pendingPlan.timeline = { events: [{ chapterId: b.chapters[0].id, day: 1, event: '发现半枚印章', subjectIds: ['lead'] }], threads: [{ id: 'stamp', title: '缺失的第二枚印章', setupId: b.chapters[0].id, payoffId: b.chapters[0].id, clue: '印痕只剩半边', secret: '航标员保留了另一半', closureIntent: 'close' }] };
  const ui = {
    running: true, batch: { kind: 'segments', start: 0, end: 20 }, stage: '正在调用模型',
    batchStartedAt: new Date(Date.now() - 62000).toISOString(),
    task: { label: formalChainLabel, phase: '第 4/19 批 · 叙事段 · 第 1–20 章 · 正在调用模型 · 响应无法读取，正在同线路自动重试（第 2 次，已计入调用）' },
    resultTab: '',
  };
  const html = formalView(b, ui).results.html;
  const order = [...html.matchAll(/data-action="prep-result-tab" data-value="([^"]+)"/gu)].map(match => match[1]);
  assert.deepEqual(order, formalPreparationKinds);
  for (const label of ['故事主线', '人物与世界设定', '事件与伏笔', '分卷', '按剧情分段', '每章写作安排']) assert.match(html, new RegExp(label, 'u'));
  assert.match(html, /class="prep-tab[^"]*" id="prep-tab-segments"[^>]*aria-selected="true"/u, '运行中默认选中当前批次');
  assert.match(html, /id="prep-tab-story"[^>]*data-state="done"/u);
  assert.match(html, /id="prep-tab-segments"[^>]*data-state="running"/u);
  assert.match(html, /id="prep-tab-outlines"[^>]*data-state="pending"/u);
  assert.match(html, /data-prep-live[^>]*data-prep-kind="segments"/u);
  assert.match(html, /AI 正在生成.*检查内容.*保存结果/su);
  assert.match(html, /prep-step is-current">AI 正在生成/u);
  assert.match(html, /本批已用 <time data-prep-elapsed=/u);
  assert.match(html, /已完成 3\/19 批 · AI 已用 4\/90 次/u, '运行过程显示 AI 已用次数');
  assert.match(html, /自动重试（已计入 AI 使用次数）/u);
  assert.match(html, /生成中 · 本批已用 <time data-tab-elapsed=/u);

  const story = formalView(b, { ...ui, resultTab: 'story' }).results.html;
  assert.match(story, /data-selected="story"/u);
  assert.match(story, /当前工作内容/u);
  assert.match(story, /7\/7 项 · 主线有结局/u);
  assert.match(story, /许灯必须决定是否承担越权代价/u);
  assert.match(story, /留给续篇的悬念<\/span><span class="prep-acc-meta">1 条/u);
  assert.doesNotMatch(story, /data-prep-live-reader|data-prep-live data-prep-kind/u);

  const timeline = formalView(b, { ...ui, resultTab: 'timeline', running: false, task: null }).results.html;
  assert.match(timeline, /当前工作内容/u);
  assert.match(timeline, /1 件事 · 1 条伏笔/u);
  const threads = prepDrawerContent(b, { type: 'timeline-threads' }).html;
  assert.match(threads, /缺失的第二枚印章/u);
  assert.match(threads, /航标员保留了另一半/u);
});

test('素材预览：叙事段下一批按实际 20 章范围显示发送覆盖', () => {
  const b = bookWith();
  b.production.usedCalls = 4;
  b.production.pendingPlan.timeline = { events: [], threads: [] };
  b.production.pendingPlan.volumes = [];
  b.production.pendingPlan.segmentDraft = [{ id: 'seg-1', title: '第一段', firstChapterId: b.chapters[0].id, lastChapterId: b.chapters[19].id }];
  const raw = Array.from({ length: 60 }, (_, i) => '第' + (i + 1) + '章 标题' + (i + 1) + '\n' + ('第' + (i + 1) + '章正文事件。').repeat(25)).join('\n\n');
  b.material = materialFromInput({ rawText: raw, kind: 'manuscript' });
  const html = formalView(b, { running: false, resultTab: '' }).prep.html;
  const line = html.match(/data-material-coverage>([\s\S]*?)<\/p>/u)?.[1] ?? '';
  assert.match(line, /下一批发送范围/u);
  assert.match(line, /第20章 标题20/u);
  assert.match(line, /第21章 标题21/u, '第二段从第 21 章起取素材');
});

test('失败默认选中失败批并给出原因与重试；暂停同样提供继续，不覆盖已保存候选', () => {
  const b = bookWith();
  b.production.usedCalls = 3;
  b.production.preparation = { state: 'failed', index: 3, total: 19, kind: 'timeline', failureCode: 'timeout', reason: '第 3/19 批「时间线与伏笔」：等待模型返回时超时。', at: new Date().toISOString() };
  const html = formalView(b, { running: false, resultTab: '' }).results.html;
  assert.match(html, /data-selected="timeline"/u);
  assert.match(html, /id="prep-tab-timeline"[^>]*aria-selected="true"/u);
  assert.match(html, /等待模型返回时超时/u);
  assert.match(html, /data-action="production-run"[^>]*><span>重试本批/u);
  assert.match(html, /data-action="production-chain"[^>]*><span>继续准备/u);
  const world = formalView(b, { running: false, resultTab: 'world' }).results.html;
  assert.match(world, /data-selected="world"/u);
  assert.match(world, /当前工作内容/u);
  assert.match(world, /prep-acc-title">人物<\/span><span class="prep-acc-meta">2 条/u);
  assert.match(prepDrawerContent(b, { type: 'world-relations' }).html, /共同值守/u);
  b.production.preparation = { ...b.production.preparation, state: 'paused', reason: '已按你的操作停止。' };
  const paused = formalView(b, { running: false, resultTab: 'timeline' }).results.html;
  assert.match(paused, /已按你的操作停止/u);
  assert.match(paused, /data-action="production-chain"[^>]*><span>继续准备/u);
  assert.doesNotMatch(paused, /data-action="production-run"/u);
});

test('叙事段只完成部分时展示已保存段并标注，全部完成且无阻塞时不再提供手动应用按钮', () => {
  const b = bookWith();
  const p = b.production;
  p.pendingPlan.segmentDraft = [{ id: 'seg-0', title: '疑案开局', firstChapterId: b.chapters[0].id, lastChapterId: b.chapters[19].id, goal: '核实第一批证据', turn: '复核改变行动权限', entryState: '交接未开始', exitState: '已核实第1批证据', readerExpectation: '看清证据链', beats: { quarter: b.chapters[4].id, midpoint: b.chapters[9].id, threeQuarter: b.chapters[14].id, climax: b.chapters[19].id } }];
  const partial = formalView(b, { running: true, batch: { kind: 'segments', start: 0, end: 20 }, stage: '正在调用模型', batchStartedAt: new Date().toISOString(), resultTab: 'segments' }).results.html;
  assert.match(partial, /当前批次还没全部完成，下面是已经保存的内容/u);
  assert.match(partial, /疑案开局/u);
  assert.match(partial, /当前工作内容/u);
  assert.match(partial, /0 卷 · 1 段 · 已生成部分/u);

  p.pendingPlan.segmentDraft = undefined;
  p.pendingPlan.volumes = [{ id: 'volume-0', title: '潮门开局', firstChapterId: b.chapters[0].id, lastChapterId: b.chapters[39].id, function: '开篇', coreEvent: '推进证据链', entryState: '交接未开始', exitState: '已收束第1卷', payoff: '兑现第一环' }];
  p.pendingPlan.segments = Array.from({ length: 3 }, (_, index) => ({ ...p.pendingPlan.segmentDraft?.[0], id: 'seg-' + index, title: ['疑案开局', '追查代价', '潮门收束'][index], firstChapterId: b.chapters[index * 20].id, lastChapterId: b.chapters[index * 20 + 19].id }));
  p.pendingPlan.timeline = { events: [{ chapterId: b.chapters[0].id, day: 1, event: '事件', subjectIds: ['lead'] }], threads: [{ id: 't', title: '伏笔', setupId: b.chapters[0].id, payoffId: b.chapters[0].id, clue: '线索', secret: '真相', closureIntent: 'close' }] };
  const outline = (chapter, index) => ({ id: chapter.id, day: index + 1, title: chapter.title, beat: '节拍', writingBrief: '写作简报', mustDeliver: '本章兑现', hold: '暂留', povId: 'lead', placeId: 'port', segmentId: 'seg-' + Math.floor(index / 20), actions: [{ actorId: 'lead', action: '核验证据', cause: '需要确认返港手续' }] });
  p.pendingPlan.outlines = b.chapters.map(outline);
  p.usedCalls = 19;
  const view = formalView(b, { running: false, resultTab: 'story' });
  assert.doesNotMatch(view.results.html, /data-action="production-release"/u, '不再有旧的手动定稿按钮');
  assert.doesNotMatch(view.prep.html, /data-action="production-release"/u);
  assert.match(view.prep.html, /data-action="production-restart"/u, '仍可用当前资料重新生成');
  assert.match(view.results.html, /id="prep-tab-outlines"[^>]*data-state="done"/u);
  assert.match(formalView(b, { running: false, resultTab: 'outlines' }).results.html, /60\/60 章已有安排/u);

  // 收尾整套校验阻塞：kind 为空也要有明确提示与重试入口。
  p.preparation = { state: 'blocked', index: 19, total: 19, kind: '', failureCode: 'semantic', reason: '第 19/19 批：整套计划未通过收尾校验。', at: new Date().toISOString() };
  const blocked = formalView(b, { running: false, resultTab: 'story' });
  assert.match(blocked.results.html, /最终检查未通过/u);
  assert.match(blocked.results.html, /整套计划未通过收尾校验/u);
  assert.match(blocked.results.html, /data-action="production-restart"[^>]*><span>用当前资料重新生成/u);
  assert.match(blocked.prep.html, /整套内容未通过最终检查，可以修改或重新生成/u);
});

test('应用后统一读取正式计划，来源标为已应用计划并改为前往正文；候选未覆盖的类型回退正式计划并明确标注', () => {
  const b = bookWith();
  const p = b.production;
  p.phase = 'ready';
  p.planVersion = 1;
  p.plan = {
    story: p.pendingPlan.story,
    world: p.pendingPlan.world,
    timeline: { events: [{ chapterId: b.chapters[0].id, day: 1, event: '正式计划事件', subjectIds: ['lead'] }], threads: [{ id: 't', title: '正式计划伏笔', setupId: b.chapters[0].id, payoffId: b.chapters[0].id, clue: '线索', secret: '真相', closureIntent: 'close' }] },
    volumes: [], segments: [], outlines: [],
  };
  p.pendingPlan = null;
  p.usedCalls = 19;
  delete p.preparation;
  const released = formalView(b, { running: false, resultTab: 'timeline' }).results.html;
  assert.match(released, /写作计划 第 1 版/u);
  assert.match(released, /正式计划事件/u);
  assert.doesNotMatch(released, /data-action="production-release"/u);
  assert.match(released, /data-action="navigate" data-value="write"[^>]*><span>去写正文/u);
  assert.doesNotMatch(formalView(b, { running: false, resultTab: 'timeline' }).prep.html, /data-action="navigate" data-value="write"/u);

  const fallback = bookWith();
  fallback.production.planVersion = 1;
  fallback.production.plan = { ...p.plan };
  fallback.production.pendingPlan = { ...fallback.production.pendingPlan, timeline: undefined };
  const fallbackHtml = formalView(fallback, { running: false, resultTab: 'timeline' }).results.html;
  assert.match(fallbackHtml, /写作计划 第 1 版 · 新内容尚未完成/u);
  assert.match(fallbackHtml, /正式计划事件/u);
  assert.doesNotMatch(fallbackHtml, /待定稿/u);
});
