import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProject, formalBasis, nextFormalRequest, formalInput, formalTask, updatePreparation, applyPreparation, validateFormalPlan, formalCanDraft, formalProgress } from '../src/project/formal-production.js';
import { formalTransport } from '../src/model-access/formal-stub.mjs';
import { runModel } from '../src/model-access/service.mjs';
import { formalWritingInput } from '../src/project/formal-writing.js';
import { addRule, setRuleEnabled } from '../src/writing-rules/rules-model.mjs';
import { addTechniqueCard, setTechniquesEnabled } from '../src/techniques/model.mjs';
import { lockedManuscript } from '../src/manuscript/manuscript-view.js';
import { workbenchPage } from '../src/project/workbench-view.js';
import { writingWorkbench } from '../src/project/writing-workbench.js';

test('未生成章节的锁定空状态在纸外，纸面内不出现标题与按钮', () => {
  const book = formalProject({ title: '空状态验收', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  const current = book.chapters[0];
  const html = lockedManuscript();
  assert.equal(html.includes('<h1'), false);
  assert.equal(html.includes('<h2'), false);
  assert.equal(html.includes('class="paper"'), false, '锁定空状态不渲染纸面');
  assert.match(html, /class="paper-workspace"/);
  assert.match(html, /写作准备尚未完成或正在更新，完成后即可生成正文。/);
  assert.match(html, /data-action="wb-prep-open"/);
  assert.match(html, /前往写作准备/);
  assert.equal(html.includes(escapeHtml(current.title)), false, '章节标题不在正文区重复');
  const page = workbenchPage(book, writingWorkbench(book, current.id), { bodyHtml: html, headerOpts: { bodyLocked: true } });
  assert.equal((page.match(/id="chapter-heading"/g) ?? []).length, 1, '章节标题只在顶部出现一次');
  const emptyAt = page.indexOf('class="wb-body-empty"');
  const wsAt = page.indexOf('class="paper-workspace"');
  assert.ok(emptyAt > wsAt, '空状态位于纸面工作区内、纸面之外');
  assert.equal(page.slice(page.indexOf('<article'), page.indexOf('</article>') + 10).includes('wb-body-empty'), false);
});

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/gu, (mark) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[mark]);

test('正式档新作可在六组空状态手动写入并保存；后续生成读取手写内容且不被覆盖', async () => {
  const book = formalProject({ title: '手写筹备', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  const [first, second] = book.chapters;
  const summary = updatePreparation(book, {
    book: { title: '手写筹备·改', genre: '悬疑', premise: '新的主题' },
    story: { proposition: '一个具体命题', conflict: '一个具体冲突', stakes: '一个失败代价', opening: '一个故事开局', turningPoint: '一个关键转折', climax: '一个故事高潮', ending: '一个故事结局', looseEnds: ['留给续篇的悬念'] },
    world: {
      entries: [
        { create: true, group: '人物', name: '许灯', description: '港务抄写员，想保住交接记录' },
        { create: true, group: '世界观', name: '潮门港', description: '开闸须双人签章，越权即停职' },
      ],
      relations: [],
    },
    timeline: { threads: [{ create: true, title: '缺页的交接簿', clue: '账本少了第七页', secret: '第七页被主角藏起', setupId: first.id, closureIntent: 'carry' }] },
    outlines: [{ id: first.id, title: '手写第一章', beat: '许灯在码头核对交接簿，发现缺页。', writingBrief: '克制悬疑，先铺线索。' }],
  });
  assert.equal(summary.applied, false);
  const p = book.production;
  assert.ok(p.pendingPlan, '未生成时也能保存手写筹备');
  assert.equal(p.pendingPlan.manual, true);
  assert.equal(p.pendingPlan.outlineEdits[first.id].title, '手写第一章');
  assert.equal(book.title, '手写筹备·改');
  const wb = writingWorkbench(book, first.id);
  assert.equal(wb.outline.title, '手写第一章', '写作准备视图读到待应用的手写章纲');
  assert.equal(wb.entries.length, 2, '写作准备视图读到手写人物与世界');
  assert.equal(wb.allThreads.length, 1, '写作准备视图读到手写伏笔');
  // 桩模型只补剩余批次；手写章纲与手写世界/伏笔保留，不被覆盖。
  const calls = [];
  while (nextFormalRequest(book)) {
    const batch = nextFormalRequest(book);
    calls.push(batch.kind);
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, batch), undefined, undefined, formalTransport));
    p.usedCalls += 1;
    if (batch.kind === 'segments') {
      (p.pendingPlan.segmentDraft ??= []).push(...result);
      if (batch.end !== 20) continue;
      p.pendingPlan.segments = p.pendingPlan.segmentDraft;
      delete p.pendingPlan.segmentDraft;
    } else if (batch.kind === 'outlines') {
      const merged = result.map((row) => ({ ...row, ...(p.pendingPlan.outlineEdits?.[row.id] ?? {}) }));
      p.pendingPlan.outlines = [...(p.pendingPlan.outlines ?? []), ...merged];
    } else p.pendingPlan[batch.kind] = result;
  }
  assert.equal(calls.includes('story'), false, '手写故事主线后不再让模型重写');
  assert.equal(calls.includes('world'), false, '手写人物与世界后不再让模型重写');
  assert.equal(calls.includes('timeline'), false, '手写伏笔后不再让模型重写');
  assert.deepEqual(validateFormalPlan(book), []);
  applyPreparation(book, { validated: true });
  assert.equal(book.production.plan.outlines[0].title, '手写第一章');
  assert.equal(book.production.plan.outlines[0].beat, '许灯在码头核对交接簿，发现缺页。');
  assert.ok(book.production.plan.outlines[0].povId, '手写章纲保留 AI 补齐的其余结构字段');
  assert.equal(book.chapters[0].title, '手写第一章');
  assert.ok(book.entries.some((row) => row.name === '许灯'));
  assert.ok(book.entries.some((row) => row.name === '潮门港'));
  assert.ok(book.threads.some((row) => row.title === '缺页的交接簿'));
  assert.equal(formalCanDraft(book), true);
  assert.equal(book.production.plan.manual, undefined);
  // 手写规则与补充参考按现行口径进入正文生成输入：启用规则与可用手工卡进入，停用/关闭不进入。
  const ruleOn = addRule(book, '手写启用规则');
  const ruleOff = addRule(book, '手写停用规则');
  setRuleEnabled(book, ruleOff.id, false);
  addTechniqueCard(book, { title: '手写章尾钩子', type: '悬念', scope: 'chapter-hook', status: 'ready', enabled: true, provenance: 'manual' });
  setTechniquesEnabled(book, true);
  const batch = { planVersion: book.production.planVersion, parts: [] };
  const input = formalWritingInput(book, book.chapters[0], batch);
  assert.deepEqual(input.writingRules, ['手写启用规则'], '仅已启用规则进入生成输入');
  assert.ok(Array.isArray(input.techniques) && input.techniques.some((card) => card.title === '手写章尾钩子'), '手写补充参考进入生成输入');
  setTechniquesEnabled(book, false);
  assert.equal(formalWritingInput(book, book.chapters[0], batch).techniques, undefined, '总开关关闭时补充参考不进入生成输入');
  assert.equal(ruleOn.enabled, true);
});

test('写作准备顶部主按钮按状态显示开始/继续/重新生成，自由作品不显示', () => {
  const book = formalProject({ title: '主按钮', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  const wb = writingWorkbench(book, book.chapters[0].id);
  const html = workbenchPage(book, wb, { bodyHtml: '', mode: 'prep', headerOpts: { flags: { desktop: true }, prepRunning: false } });
  assert.match(html, /class="wb-prep-start"/);
  assert.match(html, /开始生成写作准备/);
  assert.match(html, /data-action="wb-prep-start"/);
  const running = workbenchPage(book, wb, { bodyHtml: '', mode: 'prep', headerOpts: { flags: { desktop: true, activeTask: true }, prepRunning: true } });
  assert.match(running, /正在生成写作准备/);
  assert.match(running, /data-action="production-pause"/);
  book.production.pendingPlan = { id: 'w', status: 'draft', basePlanVersion: 0, basis: formalBasis(book), story: { proposition: '一个命题' } };
  const pending = writingWorkbench(book, book.chapters[0].id);
  const continuing = workbenchPage(book, pending, { bodyHtml: '', mode: 'prep', headerOpts: { flags: { desktop: true }, prepRunning: false } });
  assert.match(continuing, /继续生成写作准备/);
  const released = formalProject({ title: '已完成', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  Object.assign(released.production, { phase: 'ready', planVersion: 1, plan: { planVersion: 1 } });
  const releasedWb = writingWorkbench(released, released.chapters[0].id);
  const releasedHtml = workbenchPage(released, releasedWb, { bodyHtml: '', mode: 'prep', headerOpts: { flags: { desktop: true }, prepRunning: false } });
  assert.match(releasedHtml, /重新生成写作准备/);
  assert.match(releasedHtml, /写作准备已生成/);
  const free = { id: 'free', title: '自由', chapters: [{ id: 'c1', title: '第一章', body: '', goal: 1000 }], entries: [], relations: [], threads: [] };
  const freeHtml = workbenchPage(free, writingWorkbench(free, 'c1'), { bodyHtml: '', mode: 'prep', headerOpts: { flags: { desktop: true }, prepRunning: false } });
  assert.equal(freeHtml.includes('wb-prep-start'), false);
  assert.equal(formalProgress(book).total > 0, true);
});
