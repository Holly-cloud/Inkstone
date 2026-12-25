import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProject, formalInput, formalInputProblem, formalBasis, formalTask, nextFormalBatch } from '../src/project/formal-production.js';
import { materialFromInput, utf8Bytes } from '../src/project/material.js';
import {
  MATERIAL_BATCH_BYTES, MATERIAL_CHAPTER_BYTES, MODEL_INPUT_LIMIT, MODEL_INPUT_RESERVE,
  bootstrapMaterialContext, buildMaterialBlock, chapterMaterialExcerpt, draftMaterialContext, formalMaterialBlock, withFormalMaterial,
} from '../src/project/material-context.js';
import { draftContext, stageDraft, draftIsCurrent } from '../src/manuscript/draft-workflow.js';
import { runModel, createRedaction } from '../src/model-access/service.mjs';

const longBook = (count = 60) => Array.from({ length: count }, (_, i) => {
  const body = '这是第' + (i + 1) + '章的内容，包含事件' + (i + 1) + '和人物动作。';
  return '第' + (i + 1) + '章 标题' + (i + 1) + '\n' + body.repeat(10);
}).join('\n\n');
const longMaterial = materialFromInput({ rawText: longBook(60), kind: 'manuscript', summary: '全书主线摘要', createdAt: '2026-12-18T00:00:00.000Z' });
const shortMaterial = materialFromInput({ rawText: '主线：查清旧案。\n结局：父女和解。', kind: 'outline', createdAt: '2026-12-18T00:00:00.000Z' });

test('素材上下文：短素材发送全文并标注覆盖范围，长素材只发送摘要与节选', () => {
  const full = buildMaterialBlock(shortMaterial, { capBytes: 4096 });
  assert.equal(full.coverage, 'full');
  assert.equal(full.excerpts.length, 1);
  assert.match(full.note, /原文共 \d+ 字.*本次发送全文/u);
  assert.deepEqual(full.excerpts[0], { range: '全文', text: shortMaterial.rawText });
  const partial = buildMaterialBlock(longMaterial, { capBytes: MATERIAL_BATCH_BYTES.story });
  assert.equal(partial.coverage, 'excerpts');
  assert.equal(partial.summary, '全书主线摘要');
  assert.ok(partial.excerpts.length > 0);
  assert.match(partial.note, /不是全文/u);
  assert.match(partial.note, /作者摘要/u);
  assert.ok(utf8Bytes(partial.summary) + partial.excerpts.reduce((sum, row) => sum + utf8Bytes(row.text), 0) <= MATERIAL_BATCH_BYTES.story);
  assert.deepEqual(buildMaterialBlock(longMaterial, { capBytes: MATERIAL_BATCH_BYTES.story }), partial, '相同输入必须得到相同选段');
});

test('素材上下文：各批次按预算取对应范围，六类筹备都接入素材', () => {
  const book = formalProject({ title: '六类素材', genre: '悬疑', premise: '查清旧案。' }, 'formal60');
  book.material = longMaterial;
  book.production.pendingPlan = {};
  const batches = [{ kind: 'story' }, { kind: 'world' }, { kind: 'timeline' }, { kind: 'volumes' }, { kind: 'segments', start: 0, end: 20 }, { kind: 'outlines', start: 20, end: 25 }];
  for (const batch of batches) {
    const input = formalInput(book, batch);
    assert.ok(input.authorMaterial, batch.kind + ' 应含素材');
    assert.equal(input.authorMaterial.kind, 'manuscript');
    assert.ok(utf8Bytes(JSON.stringify(input)) <= MODEL_INPUT_LIMIT - MODEL_INPUT_RESERVE, batch.kind + ' 不超预算');
    assert.match(input.authorMaterial.note, /原文共/u);
    assert.equal(input.authorMaterial.coverage, 'excerpts');
  }
  const later = formalInput(book, { kind: 'outlines', start: 20, end: 25 }).authorMaterial;
  assert.ok(later.excerpts.some((row) => /第2[1-5]章/u.test(row.title ?? '')), '章纲批优先取对应 20–25 章片段');
  const first = formalInput(book, { kind: 'story' }).authorMaterial;
  assert.ok(first.excerpts.length >= 1);
  assert.ok(MATERIAL_BATCH_BYTES.volumes < MATERIAL_BATCH_BYTES.story);
});

test('素材上下文：叙事段批次按实际 20 章范围完整覆盖对应章节素材', () => {
  const raw = Array.from({ length: 60 }, (_, i) => '第' + (i + 1) + '章 标题' + (i + 1) + '\n' + ('第' + (i + 1) + '章正文事件。').repeat(25)).join('\n\n');
  const book = formalProject({ title: '分段范围', genre: '悬疑', premise: '查清旧案。' }, 'formal60');
  book.material = materialFromInput({ rawText: raw, kind: 'manuscript' });
  book.production.pendingPlan = {};
  const segment = formalInput(book, { kind: 'segments', start: 20, end: 40 }).authorMaterial;
  assert.equal(segment.coverage, 'excerpts');
  for (let n = 21; n <= 40; n++) {
    const row = segment.excerpts.find((item) => item.title === '第' + n + '章 标题' + n);
    assert.ok(row, '覆盖第 ' + n + ' 章');
    assert.ok(!row.range.includes('节选') && row.text.endsWith('。'), '第 ' + n + ' 章完整覆盖，不被边界章挤占预算');
  }
  assert.ok(!segment.excerpts.some((row) => row.title === '第60章 标题60'), '预算优先本段范围');
});

test('素材上下文：无素材原样返回，含素材预算预留 8 KiB 且超限可预检不扣额度', () => {
  const base = { kind: 'story', title: '预算' };
  assert.equal(withFormalMaterial(base, formalProject({ title: '无素材' }), { kind: 'story' }), base, '无素材对象不复制、不添加字段');
  const book = formalProject({ title: '预算', genre: '悬疑', premise: '查清旧案。' }, 'formal60');
  book.material = shortMaterial;
  book.production.pendingPlan = {};
  const input = formalInput(book, { kind: 'story' });
  assert.ok(utf8Bytes(JSON.stringify(input)) <= MODEL_INPUT_LIMIT - MODEL_INPUT_RESERVE);
  // 基础输入本身接近可用上限：不挤掉基础资料，超限时预检给出明确原因。
  const near = formalProject({ title: '预算', genre: '悬疑', premise: '查'.repeat(190000) }, 'formal60');
  near.material = shortMaterial;
  near.production.pendingPlan = {};
  const problem = formalInputProblem(near, { kind: 'story' });
  assert.match(problem, /超过发送上限.*未计入调用次数/u);
  // 中文/emoji/换行/引号按 UTF-8 字节计算，不按字符数误判。
  const tricky = formalProject({ title: '预算', genre: '悬疑', premise: '查清旧案。' }, 'formal60');
  tricky.material = materialFromInput({ rawText: '😀"\\\n'.repeat(5000), kind: 'outline' });
  tricky.production.pendingPlan = {};
  const trimmed = formalInput(tricky, { kind: 'story' });
  assert.ok(utf8Bytes(JSON.stringify(trimmed)) <= MODEL_INPUT_LIMIT - MODEL_INPUT_RESERVE);
  assert.ok(trimmed.authorMaterial);
  assert.equal(formalInputProblem(book, { kind: 'story' }), '');
});

test('素材上下文：自由写作草稿与起步方案接入有界素材并过滤未揭晓伏笔，指纹随素材变化', () => {
  const book = { id: 'free1', title: '自由书', genre: '悬疑', intro: '', guide: '', chapters: [{ id: 'c1', title: '第一章', goal: 2500, beat: '', body: '', version: 0, state: '已规划', referenceIds: [], history: [] }], entries: [], relations: [], threads: [] };
  book.material = materialFromInput({ rawText: '主线：林岚回到雾港。\n结局：父亲说出真相。', kind: 'outline' });
  const draft = draftContext(book, book.chapters[0], false, false, undefined, true);
  assert.equal(draft.authorMaterial.kind, 'outline');
  assert.match(draft.authorMaterial.note, /原文共/u);
  // 默认调用（台词、审阅等）不携带素材。
  assert.equal(Object.hasOwn(draftContext(book, book.chapters[0]), 'authorMaterial'), false);
  // 旧版上下文不带素材。
  assert.equal(Object.hasOwn(draftContext(book, book.chapters[0], true, false, undefined, true), 'authorMaterial'), false);
  // 正式档/试用档上下文不带素材（由 formalWritingInput 独立控制）。
  const trial = { ...structuredClone(book), production: { mode: 'trial20' } };
  assert.equal(Object.hasOwn(draftContext(trial, trial.chapters[0], false, false, undefined, true), 'authorMaterial'), false);
  const bootstrap = bootstrapMaterialContext(book);
  assert.ok(bootstrap);
  assert.ok(utf8Bytes(JSON.stringify(bootstrap)) <= 24 * 1024);
  // 草稿待审依据包含素材；素材指纹变化令旧草稿失效。
  const proposal = stageDraft(book, book.chapters[0], '新稿。');
  assert.equal(draftIsCurrent(book, book.chapters[0], proposal), true);
  assert.ok(proposal.context.includes('authorMaterial'));
  book.material = materialFromInput({ rawText: '另一份大纲：不同的走向。', kind: 'outline' });
  assert.equal(draftIsCurrent(book, book.chapters[0], proposal), false);
  // 未揭晓伏笔真相过滤。
  const secretBook = structuredClone(book);
  secretBook.threads = [{ id: 't1', title: '旧案', clue: '一封信', secret: '父亲改过记录', status: '已埋设', setupId: 'c1', payoffId: 'c2', actualId: '' }];
  secretBook.chapters.push({ id: 'c2', title: '第二章', goal: 2500, beat: '', body: '', version: 0, state: '已规划', referenceIds: [], history: [] });
  secretBook.material = materialFromInput({ rawText: '第一章\n父亲改过记录。\n\n第二章\n真相。', kind: 'manuscript' });
  const scrubbed = draftContext(secretBook, secretBook.chapters[0], false, false, undefined, true);
  assert.ok(!JSON.stringify(scrubbed.authorMaterial).includes('父亲改过记录'), '起稿上下文不泄漏未到揭示时点的真相');
  assert.match(JSON.stringify(scrubbed.authorMaterial), /未揭晓/u);
});

test('素材上下文：正式正文只给可靠对应片段，最多 6 KiB，经过未揭晓伏笔过滤', () => {
  const book = formalProject({ title: '正文素材', genre: '悬疑', premise: '查清旧案。' }, 'formal20');
  book.material = longMaterial;
  // 按章节顺序对应正文素材第 2 章。
  const excerpt = chapterMaterialExcerpt(book, book.chapters[1]);
  assert.equal(excerpt.kind, 'manuscript');
  assert.match(excerpt.range, /第2章/u);
  assert.match(excerpt.text, /这是第2章的内容/u);
  assert.ok(utf8Bytes(excerpt.text) <= MATERIAL_CHAPTER_BYTES);
  assert.match(excerpt.note, /最多约 6 KiB/u);
  // 没有章节的正文素材不做猜测。
  const plain = structuredClone(book);
  plain.material = materialFromInput({ rawText: '没有章标题的正文。', kind: 'manuscript' });
  assert.equal(chapterMaterialExcerpt(plain, plain.chapters[0]), null);
  // 超长单章按码点截断到 6 KiB。
  const big = structuredClone(book);
  big.material = materialFromInput({ rawText: '第一章 长章\n' + '字'.repeat(5000), kind: 'manuscript' });
  const bigExcerpt = chapterMaterialExcerpt(big, big.chapters[0]);
  assert.ok(utf8Bytes(bigExcerpt.text) <= MATERIAL_CHAPTER_BYTES);
  assert.match(bigExcerpt.range, /节选/u);
  // 过滤未揭晓真相。
  const scrubbed = chapterMaterialExcerpt(big, big.chapters[0], (text) => text.replaceAll('父亲改过', '［未揭晓］'));
  assert.ok(scrubbed);
  // 剧本/大纲没有逐章标题且数量不匹配时不提供片段。
  const outline = structuredClone(book);
  outline.material = materialFromInput({ rawText: '主线：查案。\n人物：林岚。', kind: 'outline' });
  assert.equal(chapterMaterialExcerpt(outline, outline.chapters[0]), null);
  // 章节数与分段数一致时按序对应。
  outline.material = materialFromInput({ rawText: '第一章 A\n内容甲。\n\n第二章 B\n内容乙。\n\n' + longBook(18), kind: 'outline' });
  const mapped = chapterMaterialExcerpt(outline, outline.chapters[1]);
  assert.match(mapped.text, /内容乙/u);
});

test('提示词与调用记录：仅含素材时追加作者素材块；调用记录只留类型、长度与片段数量', async () => {
  const book = formalProject({ title: '提示词', genre: '悬疑', premise: '查清旧案。' }, 'formal20');
  book.production.pendingPlan = {};
  const base = formalInput(book, { kind: 'story' });
  const systemOf = async (input) => {
    let captured;
    await runModel({ mode: 'live', model: 'stub', redaction: createRedaction(null) }, formalTask, input, undefined, undefined, async (_url, options) => {
      captured = JSON.parse(options.body);
      return Response.json({ choices: [{ message: { content: '{}' } }] });
    });
    return captured.messages[0].content;
  };
  const plainSystem = await systemOf(base);
  assert.doesNotMatch(plainSystem, /作者素材/u);
  const withMaterial = formalInput({ ...book, material: shortMaterial }, { kind: 'story' });
  assert.ok(withMaterial.authorMaterial);
  const materialSystem = await systemOf(withMaterial);
  assert.match(materialSystem, /输入里的 authorMaterial 是作者自备的开书依据/u);
  assert.equal(materialSystem.replace(/\n输入里的 authorMaterial[\s\S]*$/u, ''), plainSystem, '无素材提示词与含素材相比只多条件块');
  // 调用记录脱敏：保留类型/长度/片段数量，不写原文。
  let started;
  const trace = { enabled: () => true, start: (row) => { started = row; return 'trace-id'; }, finish: () => {}, warn: () => {} };
  const secretText = '不应进入调用记录的素材原文';
  const secretMaterial = materialFromInput({ rawText: '第一章 ' + secretText + '\n' + secretText.repeat(3), kind: 'manuscript' });
  const traced = formalInput({ ...book, material: secretMaterial }, { kind: 'story' });
  await runModel({ mode: 'live', model: 'stub', redaction: createRedaction(null) }, formalTask, traced, undefined, trace, async () => Response.json({ choices: [{ message: { content: '{}' } }] }));
  assert.ok(started);
  assert.ok(!started.user.includes(secretText), '调用记录的 user 不得保存素材原文');
  const logged = JSON.parse(started.user);
  assert.equal(logged.authorMaterial.kind, 'manuscript');
  assert.ok(logged.authorMaterial.excerptCount >= 1);
  assert.ok(logged.authorMaterial.chars > 0);
  assert.ok(!JSON.stringify(started.systemParts).includes(secretText));
});

test('正式档素材：六类批次可完成并自动应用，依据指纹变化令旧候选失效；正文片段纳入指纹并过滤秘密', async () => {
  const { nextFormalBatch, validateFormalPlan, releaseFormalPlan } = await import('../src/project/formal-production.js');
  const { formalWritingInput, writingFingerprint } = await import('../src/project/formal-writing.js');
  const { formalTransport } = await import('../src/model-access/formal-stub.mjs');
  const book = formalProject({ title: '素材正式档', genre: '悬疑', premise: '查清旧案。' }, 'formal20');
  book.material = materialFromInput({ rawText: '主线：查清旧案。\n结局：父女和解。', kind: 'outline', summary: '摘要' });
  const noMat = structuredClone(book); delete noMat.material;
  const expectedBasis = JSON.stringify([noMat.id, noMat.title, noMat.genre, noMat.premise, noMat.production.defaultGoal, noMat.production.planVersion, noMat.chapters.map(c => [c.id,c.title,c.goal,c.beat,c.writingBrief]), noMat.entries, noMat.relations, noMat.threads]);
  assert.equal(formalBasis(noMat), expectedBasis, '无素材依据保持原序列化');
  assert.notEqual(formalBasis(book), expectedBasis);
  const basis = formalBasis(book);
  const p = book.production;
  p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis };
  const changed = structuredClone(book);
  changed.material.summary = '换个摘要';
  changed.production.pendingPlan.basis = basis;
  assert.match(validateFormalPlan(changed).join(' '), /候选依据已变化/u);
  assert.notEqual(formalBasis(changed), basis);
  let batch;
  while ((batch = nextFormalBatch(book))) {
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(book, batch), undefined, undefined, formalTransport));
    p.usedCalls++;
    p.pendingPlan[batch.kind] = batch.kind === 'outlines' ? [...(p.pendingPlan.outlines ?? []), ...result] : result;
  }
  p.pendingPlan.status = 'review';
  assert.deepEqual(validateFormalPlan(book), []);
  releaseFormalPlan(book, JSON.stringify(p.pendingPlan));
  assert.equal(p.phase, 'ready');
  assert.equal(book.material.kind, 'outline');
  // 正式正文片段：对应第 1 章的正文素材最多 6 KiB，含未揭晓真相时被替换。
  const secret = '航标员保留了另一半';
  book.material = materialFromInput({ rawText: '第一章 旧信\n父亲留下旧信，真相是' + secret + '。', kind: 'manuscript' });
  const materialInput = formalWritingInput(book, book.chapters[0], { planVersion: 1, parts: [] });
  assert.ok(materialInput.sourceExcerpt);
  assert.match(materialInput.sourceExcerpt.range, /第一章 旧信/u);
  assert.ok(!JSON.stringify(materialInput.sourceExcerpt).includes(secret), '未到回收时点的真相不发送');
  assert.match(materialInput.sourceExcerpt.text, /未揭晓/u);
  const fingerprint = writingFingerprint(materialInput);
  const noMaterialBook = structuredClone(book); delete noMaterialBook.material;
  const plainInput = formalWritingInput(noMaterialBook, noMaterialBook.chapters[0], { planVersion: 1, parts: [] });
  assert.equal(Object.hasOwn(plainInput, 'sourceExcerpt'), false);
  assert.notEqual(fingerprint, writingFingerprint(plainInput));
  book.material = materialFromInput({ rawText: '第一章 改写\n换了内容。', kind: 'manuscript' });
  assert.notEqual(writingFingerprint(formalWritingInput(book, book.chapters[0], { planVersion: 1, parts: [] })), fingerprint);
});
