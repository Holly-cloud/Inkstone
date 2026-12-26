import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import {
  MAX_MATERIAL_BYTES, SPLIT_INPUT_LIMIT_BYTES, chapterSplitChunkPlan, mergeChapterSplitChunks,
  confirmedMaterialFromMapping, formalImportRows, materialFromInput, materialLimitMessage, materialLines, utf8Bytes, validateChapterSplit,
} from '../src/project/material.js';
import { formalProject } from '../src/project/formal-production.js';
import { formalInput, formalInputProblem, sendingScope } from '../src/project/formal-production.js';
import { continuationMode, formalWrittenScopeNote } from '../src/project/material-context.js';

test('1 MiB = 1,048,576 字节：边界接受、超 1 字节拒绝并显示实际字节且不截断；清理 256 KiB 文案', () => {
  assert.equal(MAX_MATERIAL_BYTES, 1048576);
  const exact = 'a'.repeat(MAX_MATERIAL_BYTES);
  const created = materialFromInput({ rawText: exact, kind: 'outline' });
  assert.equal(utf8Bytes(created.rawText), MAX_MATERIAL_BYTES);
  assert.equal(created.rawText.length, MAX_MATERIAL_BYTES, '不截断');
  const over = 'a'.repeat(MAX_MATERIAL_BYTES + 1);
  assert.throws(() => materialFromInput({ rawText: over, kind: 'outline' }), (error) => error.message.includes('1 MiB 上限') && error.message.includes(String(MAX_MATERIAL_BYTES + 1)) && error.message.includes('未保存'));
  const message = materialLimitMessage(MAX_MATERIAL_BYTES + 1);
  assert.match(message, /当前 1048577 字节/u);
  assert.match(message, /未保存/u);
  // 多字节字符按 UTF-8 换算：349526 个汉字 ≈ 1,048,578 字节 → 拒绝
  assert.throws(() => materialFromInput({ rawText: '字'.repeat(349526), kind: 'outline' }), /1 MiB 上限/u);
  // 规范化（CRLF→LF）后按 UTF-8 字节校验
  const crlf = 'a\r\n'.repeat(300000); // 原始 900,000 字节，规范化后 600,000 字节
  assert.equal(materialFromInput({ rawText: crlf, kind: 'outline' }).rawText.includes('\r'), false);
  const source = fs.readFileSync('src/project/material.js', 'utf8');
  assert.equal(source.includes('256 KiB'), false, 'material.js 不再含 256 KiB 硬编码');
  assert.equal(source.includes('256 * 1024'), false);
});

test('超过 500 段显式拒绝（不静默 slice）：确认映射与自动识别两条路径都报错', () => {
  const lines = [];
  for (let i = 1; i <= 501; i++) lines.push('第 ' + i + ' 章 标题' + i, '正文' + i + '。');
  const text = lines.join('\n');
  assert.throws(() => materialFromInput({ rawText: text, kind: 'manuscript' }), /超过 500 项上限/u);
  const sections = Array.from({ length: 501 }, (_, i) => ({ id: 's' + i, title: '第 ' + (i + 1) + ' 章', start: i * 10, end: i * 10 + 8, owner: i + 1, body: '正文' }));
  assert.throws(() => materialFromInput({ rawText: text, kind: 'manuscript', sections }), /超过 500 项上限/u);
  const tooMany = { splitSource: 'headings', layoutFeature: null, preface: null, segments: Array.from({ length: 501 }, (_, i) => ({ title: '第 ' + (i + 1) + ' 章', startLine: i * 2 + 1, titleLine: i * 2 + 1, suggestedOwner: i + 1, confidence: 0.9, basis: '标题' })) };
  assert.throws(() => validateChapterSplit(text, tooMany), /segments 数量无效/u);
});

test('排除中间章的区间修复：先按全部原始段算区间再筛 removed，被排除章正文不并入前章', () => {
  const text = ['序言', '第一章 甲', '甲正文。', '第二章 乙', '乙正文。', '第三章 丙', '丙正文。'].join('\n');
  const mapping = {
    prefaceMode: 'exclude',
    segments: [
      { id: 'seg-1', title: '第一章 甲', startLine: 2, titleLine: 2, owner: 1, confidence: 0.9, basis: '标题' },
      { id: 'seg-2', title: '第二章 乙', startLine: 4, titleLine: 4, owner: 2, confidence: 0.9, basis: '标题', removed: true },
      { id: 'seg-3', title: '第三章 丙', startLine: 6, titleLine: 6, owner: 2, confidence: 0.9, basis: '标题' },
    ],
  };
  const confirmed = confirmedMaterialFromMapping(text, mapping, { targetCount: 20, free: false });
  assert.deepEqual(confirmed.issues, []);
  assert.equal(confirmed.sections.length, 2);
  const material = materialFromInput({ rawText: text, kind: 'manuscript', usage: 'continuation', sections: confirmed.sections, prefaceMode: confirmed.prefaceMode });
  const rows = formalImportRows(material, 20);
  assert.equal(rows[0].body, '甲正文。', '被排除的中间章不并入前章');
  assert.equal(rows[1].body, '丙正文。');
  assert.equal(rows[1].title, '第三章 丙');
});

function buildLargeManuscript(chapters = 14) {
  const lines = [];
  for (let n = 1; n <= chapters; n++) {
    lines.push('第 ' + n + ' 章 潮声' + n);
    for (let k = 0; k < 160; k++) lines.push('许灯在码头核对交接簿，潮水拍打石阶，灯影摇晃，他记下第 ' + n + '-' + k + ' 条线索。');
    lines.push('');
  }
  return lines.join('\n');
}

test('单块切分同样不携带计划章数', () => {
  const plan = chapterSplitChunkPlan('林岚回到雾港。\n\n她发现一封旧信。', { targetCount: 20, free: false });
  assert.equal(plan.single, true);
  assert.equal('targetCount' in plan.chunks[0].input, false);
  assert.equal('free' in plan.chunks[0].input, false);
});

test('大文本分块 AI 切分：单块 JSON ≤130 KiB、全局行号、重叠上下文、允许空块、合并后全文重算校验', () => {
  const text = buildLargeManuscript(14);
  assert.ok(utf8Bytes(text) > SPLIT_INPUT_LIMIT_BYTES, '测试文本超过单块上限');
  const plan = chapterSplitChunkPlan(text, { targetCount: 20 });
  assert.equal(plan.single, false);
  assert.ok(plan.chunks.length >= 2);
  for (const [index, chunk] of plan.chunks.entries()) {
    assert.ok(utf8Bytes(JSON.stringify(chunk.input)) <= SPLIT_INPUT_LIMIT_BYTES, '第 ' + (index + 1) + ' 块 JSON 不超过 130 KiB');
    assert.equal(chunk.index, index);
    assert.equal(chunk.total, plan.chunks.length);
    assert.ok(chunk.input.chunk.coreStartLine <= chunk.input.chunk.coreEndLine);
    assert.equal(chunk.input.chunk.windowStartLine <= chunk.input.chunk.coreStartLine, true);
    assert.equal(chunk.input.chunk.windowEndLine, chunk.input.chunk.coreEndLine);
    for (const row of chunk.input.lines) assert.ok(Number.isInteger(row.line) && typeof row.text === 'string');
    assert.equal('targetCount' in chunk.input, false, '分块输入不携带计划章数');
    assert.equal('free' in chunk.input, false, '分块输入不携带作品档位');
    if (index > 0) {
      assert.equal(chunk.coreStartLine, plan.chunks[index - 1].coreEndLine + 1, '核心范围连续不遗漏');
      assert.ok(chunk.windowStartLine < chunk.coreStartLine, '后续块带重叠上下文');
    }
  }
  assert.equal(plan.chunks[0].coreStartLine, 1);
  const totalLines = materialLines(text).totalLines;
  assert.equal(plan.chunks.at(-1).coreEndLine, totalLines);
  // 模拟逐块模型回包：只在 core 范围内报告标题；故意让其中一块返回空结果（跨块长章允许）
  let emptyChunkUsed = false;
  const outputs = plan.chunks.map((chunk, index) => {
    const headings = chunk.input.lines.filter((row) => row.part === undefined && row.line >= chunk.coreStartLine && row.line <= chunk.coreEndLine && /^第 \d+ 章 /u.test(row.text));
    if (!headings.length && !emptyChunkUsed) { emptyChunkUsed = true; return { splitSource: 'headings', layoutFeature: null, segments: [], preface: index === 0 ? null : undefined }; }
    const segments = headings.map((row, at) => ({ title: row.text.replace(/^第 \d+ 章 /u, '潮声' + (index + at + 1)), titleLine: row.line, startLine: row.line, suggestedOwner: index * 10 + at + 1, confidence: 0.9, basis: '原文有明确章标题' }));
    return { splitSource: 'headings', layoutFeature: null, segments, ...(index === 0 ? { preface: segments[0]?.startLine === 1 ? null : { startLine: 1, endLine: segments[0].startLine - 1 } } : {}) };
  });
  const merged = mergeChapterSplitChunks(text, outputs, plan);
  assert.equal(merged.splitSource, 'headings');
  assert.equal(merged.segments.length, 14, '全部章标题合并且不丢失');
  assert.equal(merged.segments[0].startLine, 1);
  assert.equal(merged.totalLines, totalLines);
  assert.equal(merged.segments.at(-1).endLine, totalLines);
  assert.equal(merged.segments[0].charStart, 0);
  assert.ok(merged.segments.every((seg, i) => seg.startLine === (text.split('\n').findIndex((line, at) => at >= seg.startLine - 1 && /^第 \d+ 章 /u.test(line)) + 1)));
  // 混合来源：后续块按语义切分且标题行必须等于起点
  const mixedOutputs = plan.chunks.map((chunk, index) => {
    const headings = chunk.input.lines.filter((row) => row.part === undefined && row.line >= chunk.coreStartLine && row.line <= chunk.coreEndLine && /^第 \d+ 章 /u.test(row.text));
    if (index === 0) {
      const segments = headings.map((row, at) => ({ title: '章' + (at + 1), titleLine: row.line, startLine: row.line, suggestedOwner: at + 1, confidence: 0.9, basis: '章标题' }));
      return { splitSource: 'headings', layoutFeature: null, segments, preface: null };
    }
    if (index === 1) {
      const mid = chunk.coreStartLine + 2;
      return { splitSource: 'semantic', layoutFeature: null, segments: [{ title: '语义块一', titleLine: null, startLine: chunk.coreStartLine, suggestedOwner: 900, confidence: 0.5, basis: '按内容转折' }, { title: '语义块二', titleLine: null, startLine: mid, suggestedOwner: 901, confidence: 0.5, basis: '按内容转折' }] };
    }
    return { splitSource: 'headings', layoutFeature: null, segments: headings.map((row, at) => ({ title: '后章' + index + '-' + at, titleLine: row.line, startLine: row.line, suggestedOwner: 1000 + index * 10 + at, confidence: 0.9, basis: '章标题' })) };
  });
  // 混合来源需要所有块起点严格递增；若 index 1 语义块起点早于 index 0 最后标题，去掉 index 1 标题冲突
  const mixed = (() => {
    try { return mergeChapterSplitChunks(text, mixedOutputs, plan); } catch (error) { return error; }
  })();
  if (mixed instanceof Error) assert.match(mixed.message, /起点/u);
  else assert.equal(mixed.splitSource, 'mixed');
  // 标题行必须等于起点
  const badPlan = { single: true, chunks: [{ index: 0, total: 1, coreStartLine: 1, coreEndLine: totalLines, windowStartLine: 1, windowEndLine: totalLines, startsMidLine: false }] };
  const badOutput = { splitSource: 'headings', layoutFeature: null, segments: [{ title: '甲', titleLine: 2, startLine: 1, suggestedOwner: 1, confidence: 0.9, basis: '标题' }], preface: null };
  assert.throws(() => mergeChapterSplitChunks(text, [badOutput], badPlan), /标题行必须等于章节起点/u);
  // 起点超出核心范围拒收
  const outsideOutputs = plan.chunks.map((chunk, index) => index === 1
    ? { splitSource: 'headings', layoutFeature: null, segments: [{ title: '甲', titleLine: chunk.coreEndLine + 1, startLine: chunk.coreEndLine + 1, suggestedOwner: 1, confidence: 0.9, basis: '标题' }], preface: null }
    : { splitSource: 'headings', layoutFeature: null, segments: [], preface: null });
  assert.throws(() => mergeChapterSplitChunks(text, outsideOutputs, plan), /核心范围/u);
});

test('超长单行按字符分片传输并保留原行号，不在分片内制造章节边界', () => {
  const longLine = '甲'.repeat(60000); // ~180 KiB 单行
  const text = longLine + '\n' + '乙'.repeat(200) + '\n' + '丙'.repeat(200);
  const plan = chapterSplitChunkPlan(text, { targetCount: 0, free: true });
  assert.equal(plan.single, false);
  const fragmentRows = plan.chunks.flatMap((chunk) => chunk.input.lines).filter((row) => row.part !== undefined);
  assert.ok(fragmentRows.length >= 2, '超长单行被分片');
  assert.ok(fragmentRows.every((row) => row.line === 1 && row.parts === fragmentRows.length));
  assert.ok(plan.chunks.some((chunk) => chunk.startsMidLine), '存在从分片中间开始的块');
  for (const chunk of plan.chunks) assert.ok(utf8Bytes(JSON.stringify(chunk.input)) <= SPLIT_INPUT_LIMIT_BYTES);
  // 在分片中间开始的块里报告第 1 章起点 → 拒收
  const midIndex = plan.chunks.findIndex((chunk) => chunk.startsMidLine);
  const outputs = plan.chunks.map((chunk, index) => {
    if (index !== midIndex) return { splitSource: 'semantic', layoutFeature: null, segments: [] };
    return { splitSource: 'semantic', layoutFeature: null, segments: [{ title: '不该出现', titleLine: null, startLine: chunk.coreStartLine, suggestedOwner: 1, confidence: 0.6, basis: '分片' }] };
  });
  assert.throws(() => mergeChapterSplitChunks(text, outputs, plan), /超长单行分片内不能开始新章/u);
});

test('首版长正文续写：≤64 KiB 完整历史不回归；>64 KiB 至 1 MiB 走节选/摘要模式并明示覆盖范围与不是全文', () => {
  const book = formalProject({ title: '长正文', genre: '悬疑', premise: '选择与代价' }, 'formal20');
  const material = { version: 1, kind: 'manuscript', usage: 'continuation', rawText: '已有正文。', sections: [] };
  book.material = material;
  book.production.phase = 'ready';
  const [c0, c1, c2] = book.chapters;
  for (const [index, chapter] of [[0, c0], [1, c1], [2, c2]]) {
    chapter.imported = { locked: true, sourceId: 'material:sec-' + (index + 1), initialFingerprint: 'fp' + index };
    chapter.body = '许灯在码头核对交接簿。'.repeat(index === 0 ? 400 : 1500); // 第 1 章较短，后两章各约 30k 汉字
  }
  const bytes = [c0, c1, c2].reduce((sum, chapter) => sum + utf8Bytes(chapter.body), 0);
  assert.ok(bytes > 64 * 1024, '有效正文超过 64 KiB');
  assert.equal(continuationMode(book), 'long');
  const input = formalInput(book, { kind: 'story' });
  assert.ok(input.continuation, '长正文模式带 continuation 覆盖说明');
  assert.equal(input.continuation.mode, 'excerpts');
  assert.equal(input.writtenChapters, undefined, '不再把全部正文塞进模型输入');
  assert.equal(input.writtenChapterIds.length, 3);
  assert.ok(input.continuation.excerpts.length >= 1);
  assert.ok(input.continuation.coveredChapterIds.length >= 1);
  assert.ok(input.continuation.omittedChapterIds.length + input.continuation.coveredChapterIds.length === 3);
  assert.match(input.continuation.note, /不是全文/u);
  assert.ok(utf8Bytes(JSON.stringify(input)) <= 184 * 1024, '长正文输入不超过 184 KiB 可用预算');
  assert.equal(formalInputProblem(book, { kind: 'story' }), '', '长正文模式不再因 64 KiB 预检失败');
  assert.match(formalWrittenScopeNote(book), /长正文续写模式/u);
  assert.match(formalWrittenScopeNote(book), /不是全文/u);
  assert.match(sendingScope(book, 'prepare'), /长正文续写模式|不是全文/u);
  // 可选临时摘要优先纳入
  book.production.longBodySummary = { [c0.id]: '临时摘要：许灯发现缺页并藏起。' };
  const withSummary = formalInput(book, { kind: 'timeline' });
  assert.equal(withSummary.continuation.summaries[0].chapterId, c0.id);
  assert.match(withSummary.continuation.note, /临时摘要/u);
  // ≤64 KiB：保持现有完整历史路径
  const small = formalProject({ title: '短正文', genre: '悬疑', premise: '选择与代价' }, 'formal20');
  small.material = material;
  small.production.phase = 'ready';
  for (const [index, chapter] of small.chapters.slice(0, 2).entries()) {
    chapter.imported = { locked: true, sourceId: 'material:sec-' + (index + 1), initialFingerprint: 'fp' + index };
    chapter.body = '短正文' + index + '。'.repeat(20);
  }
  assert.equal(continuationMode(small), 'full');
  const smallInput = formalInput(small, { kind: 'story' });
  assert.equal(smallInput.continuation, undefined);
  assert.equal(smallInput.writtenChapters.length, 2);
  assert.equal(smallInput.writtenChapters[0].text, small.chapters[0].body, '≤64 KiB 完整提供正文');
  assert.match(formalWrittenScopeNote(small), /完整提供、不截断/u);
  assert.match(sendingScope(small, 'prepare'), /完整正文/u);
});
