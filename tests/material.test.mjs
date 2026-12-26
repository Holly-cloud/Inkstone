import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CHAPTER_SPLIT_TASK, FORMAL_IMPORT_HISTORY_BYTES, MAX_MATERIAL_BYTES, MAX_MATERIAL_SUMMARY_BYTES, SPLIT_LAYOUT_MIN_CHARS, SPLIT_NO_TITLE_NOTE, analyzeMaterial, chapterOrdinal, chapterSplitInput,
  confirmedMaterialFromMapping, detectMaterialKind, formalImportIssue, formalImportIssues, formalImportRows, isChapterHeading, isSceneHeading, materialAllowsBootstrap, materialBrief, materialFingerprint,
  materialFromInput, materialLines, materialTextIssue, normalizeMaterialText, recalculateSplitResult, resolveMaterialUsage, takeUtf8, utf8Bytes, validateChapterSplit,
} from '../src/project/material.js';
import { materialIntakeHtml, computeMaterialSplitModel } from '../src/project/material-intake-view.js';
import { editProject, prepSecondary } from '../src/project/project-view.js';
import { editChapter } from '../src/chapters/chapter-views.js';
import { formalProject } from '../src/project/formal-production.js';
import { writeBody } from '../src/chapters/chapter-model.js';
import { exportText, mergeBackup, parseBackup } from '../src/project-transfer/backup.js';
import { trialDirectory } from '../src/project/trial-production.js';

const outline = '书名：雾港旧案\n主线：记者林岚查清旧案，与父亲和解。\n人物：林岚、父亲、市长\n结局：真相公开。';
const manuscript = '旧稿序言\n\n第一章 来信\n林岚回到雾港，在旧屋门口发现父亲留下的信。\n\n第二章 旧案\n她沿着码头找到当年的仓库。\n\n第三章 真相\n父亲承认当年改过记录。';
const script = '第一场 码头 日\n外景 码头 清晨\n林岚：这封信是谁留下的？\n父亲：等你回来再说。\n△ 潮水漫过石阶\n\n第二场 旧屋 夜\n内景 旧屋 夜\n林岚：账本在哪里？\n父亲：柜子最底层。';

test('素材：换行规范化、UTF-8 字节与按码点截取', () => {
  assert.equal(normalizeMaterialText('  第一行\r\n第二行\r第三行  '), '第一行\n第二行\n第三行');
  assert.equal(utf8Bytes('汉字a'), 7);
  assert.equal(utf8Bytes('😀'), 4);
  assert.equal(takeUtf8('汉字😀', 10).text, '汉字😀');
  assert.equal(takeUtf8('汉字😀', 9).text, '汉字');
  assert.equal(takeUtf8('😀😀', 5).text, '😀');
  assert.equal(takeUtf8('😀😀', 8).text, '😀😀');
});

test('素材：二进制阻止提交，替换字符与疑似乱码提示', () => {
  const file = '正常正文\u0000后接二进制';
  assert.match(materialTextIssue(file).blocking, /二进制/u);
  assert.equal(materialTextIssue('正常正文。').blocking, '');
  assert.match(materialTextIssue('正常正文\uFFFD。').warning, /替换字符/u);
  assert.match(materialTextIssue('锟斤拷锟斤拷').warning, /乱码/u);
  assert.equal(materialTextIssue('正常正文。').warning, '');
  assert.throws(() => materialFromInput({ rawText: file, kind: 'manuscript' }), /二进制/u);
});

test('素材：自动识别只给建议，大纲、已有正文、剧本可区分', () => {
  assert.equal(detectMaterialKind(outline), 'outline');
  assert.equal(detectMaterialKind(manuscript), 'manuscript');
  assert.equal(detectMaterialKind(script), 'script');
  const parsed = analyzeMaterial(manuscript, { kind: 'outline' });
  assert.equal(parsed.suggestion, 'manuscript');
  assert.equal(parsed.kind, 'outline');
  assert.equal(analyzeMaterial(script).suggestion, 'script');
  // 单个冒号或单独「第几场」不足以把小说正文认成剧本。
  assert.equal(isChapterHeading('第一章 来信'), true);
  assert.equal(isChapterHeading('第 12 回 归途'), true);
  assert.equal(isChapterHeading('Chapter 3 The Letter'), true);
  assert.equal(isChapterHeading('第一章讲述了林岚回到雾港。'), false);
  assert.equal(isSceneHeading('第一场 码头 日'), true);
  assert.equal(isSceneHeading('INT. HARBOR - DAY'), true);
  assert.equal(isSceneHeading('外景 山脚'), true);
  assert.equal(chapterOrdinal('第十二章 雨夜'), 12);
  assert.equal(chapterOrdinal('第3回 归途'), 3);
});

test('素材：分章预览含前言、边界与异常检测，分场预览统计场次', () => {
  const parsed = analyzeMaterial(manuscript, { kind: 'manuscript' });
  assert.equal(parsed.suggestion, 'manuscript');
  assert.equal(parsed.sections.length, 3);
  assert.equal(parsed.preface.title, '正文之前');
  assert.match(parsed.preface.head, /旧稿序言/u);
  assert.deepEqual(parsed.sections.map((row) => row.title), ['第一章 来信', '第二章 旧案', '第三章 真相']);
  assert.equal(parsed.sections[0].chars, 21);
  assert.match(parsed.sections[0].head, /林岚回到雾港/u);
  assert.deepEqual(parsed.anomalies, []);
  assert.equal(parsed.importable, true);
  const noHeading = analyzeMaterial('林岚回到雾港。\n\n她发现一封旧信。', { kind: 'manuscript' });
  assert.equal(noHeading.sections.length, 0);
  assert.equal(noHeading.canWholeChapter, true);
  assert.equal(noHeading.importable, false);
  const broken = analyzeMaterial('第一章 来信\n\n第一章 重复\n有些内容。\n\n第二章\n', { kind: 'manuscript' });
  assert.ok(broken.anomalies.some((item) => /重复章号/u.test(item)));
  assert.ok(broken.anomalies.some((item) => /空章/u.test(item)));
  assert.equal(broken.importable, false);
  const scenes = analyzeMaterial(script, { kind: 'script' });
  assert.equal(scenes.sections.length, 2);
  assert.deepEqual(scenes.sections.map((row) => row.title), ['第一场 码头 日', '第二场 旧屋 夜']);
  assert.match(scenes.sections[0].head, /这封信/u);
});

test('素材：1 MiB 上限与摘要 6 KiB 上限阻止创建并显示当前字节数，不静默截断', () => {
  const tooLong = 'a'.repeat(MAX_MATERIAL_BYTES + 1);
  assert.throws(() => materialFromInput({ rawText: tooLong, kind: 'outline' }), new RegExp('当前 ' + (MAX_MATERIAL_BYTES + 1) + ' 字节', 'u'));
  const summary = '摘'.repeat(Math.floor(MAX_MATERIAL_SUMMARY_BYTES / 3) + 1);
  assert.ok(utf8Bytes(summary) > MAX_MATERIAL_SUMMARY_BYTES);
  assert.throws(() => materialFromInput({ rawText: outline, kind: 'outline', summary }), /摘要超过 6 KiB 上限（当前 \d+ 字节）/u);
  assert.throws(() => materialFromInput({ rawText: '   ', kind: 'outline' }), /请先输入要使用的内容/u);
  assert.throws(() => materialFromInput({ rawText: outline, kind: 'unknown' }), /请选择内容类型/u);
});

test('素材：保存字段只读白名单、指纹覆盖结构/摘要/类型并保持稳定', () => {
  const material = materialFromInput({ rawText: manuscript, kind: 'manuscript', summary: '作者摘要', createdAt: '2026-12-18T00:00:00.000Z' });
  assert.deepEqual(Object.keys(material), ['version', 'kind', 'rawText', 'summary', 'sections', 'createdAt']);
  assert.equal(material.version, 1);
  assert.equal(material.sections.length, 3);
  assert.ok(material.sections.every((row) => Object.keys(row).join(',') === 'id,title,start,end'));
  assert.deepEqual(materialFromInput({ rawText: '同一大纲\r\n  相同内容  ', kind: 'outline', createdAt: '2026-01-01T00:00:00.000Z' }), {
    version: 1, kind: 'outline', rawText: '同一大纲\n  相同内容', createdAt: '2026-01-01T00:00:00.000Z',
  });
  const base = materialFingerprint(material);
  assert.equal(materialFingerprint(structuredClone(material)), base);
  assert.notEqual(materialFingerprint({ ...material, summary: '改过的摘要' }), base);
  assert.notEqual(materialFingerprint({ ...material, kind: 'outline' }), base);
  const changed = structuredClone(material);
  changed.sections[0].title += '改';
  assert.notEqual(materialFingerprint(changed), base);
  const brief = materialBrief(material);
  assert.equal(brief.kindLabel, '已有正文');
  assert.equal(brief.sectionCount, 3);
  assert.equal(brief.summaryChars, 4);
});

const headingsReply = (preface = true) => ({
  splitSource: 'headings', layoutFeature: null,
  segments: [
    { title: '第一章 来信', titleLine: 3, startLine: 3, suggestedOwner: 1, confidence: 0.96, basis: '独立成行，行首为「第X章」编号' },
    { title: '第二章 旧案', titleLine: 6, startLine: 6, suggestedOwner: 2, confidence: 0.9, basis: '独立成行，行首为「第X章」编号' },
    { title: '第三章 真相', titleLine: 9, startLine: 9, suggestedOwner: 3, confidence: 0.9, basis: '独立成行，行首为「第X章」编号' },
  ],
  preface: preface ? { startLine: 1, endLine: 2 } : null,
  notes: '',
});
const mappingOf = (result, prefaceMode = 'exclude') => JSON.stringify({
  splitSource: result.splitSource, layoutFeature: result.layoutFeature ?? null, prefaceMode,
  segments: result.segments.map((seg) => ({ id: seg.id, title: seg.title, startLine: seg.startLine, endLine: seg.endLine, titleLine: seg.titleLine ?? null, owner: seg.owner ?? seg.suggestedOwner, removed: Boolean(seg.removed), confidence: seg.confidence, basis: seg.basis })),
});

test('开书：素材区渐进式入口、无确认勾选、范本参考最简、正文续写按确认映射写入', () => {
  let form, submit, created;
  const ui = { allowFormal: true, allowTrial: false, showDialog(_, markup, save) { form = markup; submit = save; }, addProject(book) { created = book; return '作品已创建'; } };
  editProject(null, ui);
  assert.match(form, /<input[^>]*name="materialEnabled"[^>]*value="1"[^>]*>/u);
  assert.match(form, /我有自备内容/u);
  assert.match(form, /<section class="step" data-step="material"[^>]*hidden>/u);
  assert.match(form, /name="materialKind" value="outline" checked/u);
  assert.match(form, /<fieldset class="usage-box" data-material-usage hidden><legend>已有正文的用法<\/legend>/u);
  assert.match(form, /name="materialUsage" value="reference"/u);
  assert.match(form, /name="materialUsage" value="continuation" checked/u);
  assert.match(form, /data-usage-desc="continuation"[^>]*>作为作品正文，从下一章接着写<\/span>/u);
  assert.match(form, /data-usage-desc="reference"[^>]*>只作写法参考，不写入正文<\/span>/u);
  assert.match(form, /data-material-intake-root/u);
  assert.match(form, /name="materialSplit"/u);
  assert.doesNotMatch(form, /materialUsageAck|materialWarningAck|我知道，已有正文|我已核对|<details|<summary/u);
  assert.doesNotMatch(form, /粘贴/u);

  const result = validateChapterSplit(manuscript, headingsReply(true));
  const mapping = mappingOf(result);
  const free = new URLSearchParams({ title: '续写书', genre: '悬疑', mode: 'manual', materialEnabled: '1', materialKind: 'manuscript', materialUsage: 'continuation', materialText: manuscript, materialSplit: mapping, materialSummary: ' 自填摘要 ' });
  assert.equal(submit(free), '作品已创建');
  assert.equal(created.intro, '');
  assert.equal(created.material.kind, 'manuscript');
  assert.equal(created.material.usage, 'continuation');
  assert.equal(created.material.summary, '自填摘要');
  assert.equal(created.material.sections.length, 3);
  assert.equal(created.chapters.length, 4, '自由写作创建时直接按确认映射写入章节，并留第 K+1 章继续写，不再二次弹窗');
  assert.deepEqual(created.chapters.slice(0, 3).map((chapter) => chapter.title), ['第一章 来信', '第二章 旧案', '第三章 真相']);
  assert.ok(created.chapters.slice(0, 3).every((chapter) => chapter.state === '已完成' && chapter.imported?.locked === true && /^[a-f0-9]{16}$/u.test(chapter.imported.initialFingerprint)));
  assert.equal(created.chapters[3].title, '第 4 章');
  assert.equal(created.chapters[3].body, '');
  assert.equal(created.chapters[3].imported, undefined);
  assert.deepEqual(created.material.sections.map((section) => section.chapterId), created.chapters.slice(0, 3).map((chapter) => chapter.id), 'sections[].chapterId 与章节 ID 对齐');
  assert.match(created.chapters[0].body, /林岚回到雾港/u);
  assert.doesNotMatch(created.chapters[0].body, /第一章 来信/u, '标题行不写进正文');

  // 自由写作 + 范本参考：不要求勾选确认、不需要切分映射、不导入章节，可基于参考生成起步方案。
  const freeRef = new URLSearchParams({ title: '参考书', genre: '悬疑', mode: 'manual', materialEnabled: '1', materialKind: 'manuscript', materialUsage: 'reference', materialText: manuscript });
  assert.equal(submit(freeRef), '作品已创建');
  assert.equal(created.material.usage, 'reference');
  assert.equal(created.chapters.length, 0);
  assert.ok(created.material.sections.every((section) => section.chapterId === undefined), '范本参考不写 chapterId');
  assert.equal(materialAllowsBootstrap(created), true);
  const freeRefPage = prepSecondary(created);
  assert.doesNotMatch(freeRefPage, /data-action="import-material"/u);
  assert.match(freeRefPage, /data-action="ai-bootstrap"/u);
  assert.match(freeRefPage, /已有正文 · 范本参考/u);

  // 旧素材没有 usage：自由写作保持可导入路径与起步方案原行为。
  const legacyFree = { ...structuredClone(created), material: materialFromInput({ rawText: manuscript, kind: 'manuscript' }), chapters: [] };
  assert.equal(resolveMaterialUsage(legacyFree.material, false), 'continuation');
  assert.equal(materialAllowsBootstrap(legacyFree), true);
  assert.match(prepSecondary(legacyFree), /data-action="import-material"/u);

  const clean = new URLSearchParams({ title: '无素材', genre: '', mode: 'manual' });
  submit(clean);
  assert.equal(Object.hasOwn(created, 'material'), false, '无素材时不出现 material 字段');

  assert.throws(() => submit(new URLSearchParams({ title: '空素材', genre: '', mode: 'manual', materialEnabled: '1', materialKind: 'outline', materialText: '  ' })), /请先输入要使用的内容/u);
  assert.throws(() => submit(new URLSearchParams({ title: '超长', genre: '', mode: 'manual', materialEnabled: '1', materialKind: 'outline', materialText: 'a'.repeat(MAX_MATERIAL_BYTES + 1) })), new RegExp('当前 ' + (MAX_MATERIAL_BYTES + 1) + ' 字节', 'u'));
  assert.throws(() => submit(new URLSearchParams({ title: '二进制', genre: '', mode: 'manual', materialEnabled: '1', materialKind: 'outline', materialText: '正常\u0000内容' })), /二进制/u);
  submit(new URLSearchParams({ title: '乱码', genre: '', mode: 'manual', materialEnabled: '1', materialKind: 'outline', materialText: '正常\uFFFD内容' }));
  assert.match(created.material.rawText, /\uFFFD/u);

  const formalBase = { title: '计划书', genre: '悬疑', premise: '查清旧案。', mode: 'formal60', materialEnabled: '1', materialKind: 'manuscript', materialText: manuscript };
  assert.throws(() => submit(new URLSearchParams({ ...formalBase, materialUsage: 'continuation' })), /请先让 AI 识别章节并确认切分与归属/u);
  submit(new URLSearchParams({ ...formalBase, materialUsage: 'reference' }));
  assert.equal(created.production.mode, 'formal60');
  assert.equal(created.material.kind, 'manuscript');
  assert.equal(created.material.usage, 'reference');
  assert.equal(created.chapters.length, 60);
  assert.ok(created.chapters.every((chapter) => !chapter.body && !chapter.imported), '范本参考不导入正文');
  // 计划写作 + 正文续写：按确认映射写入前 K 章，chapterId 对齐并保存导入保护字段。
  submit(new URLSearchParams({ ...formalBase, materialUsage: 'continuation', materialSplit: mapping }));
  assert.equal(created.material.usage, 'continuation');
  assert.equal(created.chapters.length, 60);
  assert.deepEqual(created.chapters.slice(0, 3).map((chapter) => chapter.title), ['第一章 来信', '第二章 旧案', '第三章 真相']);
  assert.ok(created.chapters.slice(0, 3).every((chapter) => chapter.state === '已完成' && chapter.version === 1 && chapter.body && chapter.imported?.locked === true && /^[a-f0-9]{16}$/u.test(chapter.imported.initialFingerprint)));
  assert.equal(created.material.sections[0].chapterId, created.chapters[0].id);
  assert.equal(created.chapters[3].title, '第 4 章');
  assert.equal(created.chapters[3].body, '');
  // 自动识别为正文但作者选择大纲时以作者选择为准。
  submit(new URLSearchParams({ title: '按选择', genre: '', mode: 'manual', materialEnabled: '1', materialKind: 'outline', materialText: manuscript }));
  assert.equal(created.material.kind, 'outline');
  // 试用档隐藏/拒绝。
  globalThis.zhijianDesktop = { testTransports: true };
  try {
    editProject(null, ui);
    assert.throws(() => submit(new URLSearchParams({ title: '试用素材', genre: '', mode: trialDirectory, materialEnabled: '1', materialKind: 'outline', materialText: outline })), /开发试用档/u);
  } finally { delete globalThis.zhijianDesktop; }
});

test('准备页：素材只读摘要与无简介启动起步方案；导入章节后不再提供起步方案', () => {
  const book = { id: 'f1', title: '续写书', intro: '', premise: '', guide: '', chapters: [], entries: [], relations: [], threads: [], material: materialFromInput({ rawText: outline, kind: 'outline', createdAt: '2026-12-18T00:00:00.000Z' }) };
  const page = prepSecondary(book);
  assert.match(page, /prep-card-title">作品素材<\/h2>/u);
  assert.match(page, /小说大纲 · /u);
  assert.match(page, /查看原文/u);
  assert.match(page, /生成起步方案/u);
  assert.match(page, /素材发送/u);
  assert.match(page, /不是全文|全文/u);
  assert.doesNotMatch(page, /先填写内容简介/u);
  book.chapters = [{ id: 'c1', title: '第一章', state: '写作中', body: '已有正文。', version: 1, goal: 2500, beat: '', referenceIds: [], history: [] }];
  const imported = prepSecondary(book);
  assert.doesNotMatch(imported, /data-action="ai-bootstrap"/u);
  const formal = formalProject({ title: '计划书', genre: '悬疑', premise: '查清旧案。' }, 'formal60');
  formal.material = materialFromInput({ rawText: manuscript, kind: 'manuscript' });
  const formalUi = { prep: { note: '未开始', todo: true, html: '' }, results: { note: '无', todo: true, html: '' } };
  const formalPage = prepSecondary(formal, { formal: formalUi, group: 'basics' });
  assert.match(formalPage, /作品素材/u);
  assert.match(formalPage, /已有正文 · /u);
});

test('备份：素材随 JSON 导出导入往返，TXT 不含素材，畸形与超限拒绝整份导入，旧作品照常', () => {
  const book = formalProject({ title: '素材备份', genre: '悬疑', premise: '寻找真相。' }, 'formal20');
  book.material = materialFromInput({ rawText: manuscript, kind: 'manuscript', summary: '摘要', createdAt: '2026-12-18T00:00:00.000Z' });
  const json = exportText(book, 'json');
  assert.match(json, /"material"/u);
  const parsed = parseBackup(json);
  assert.deepEqual(parsed.projects[0].material, book.material);
  assert.equal(exportText(book, 'txt').includes('旧稿序言'), false, 'TXT 只导出章节正文');
  const raw = JSON.parse(json);
  // 未知字段按白名单忽略，不放进规范化结果。
  raw.material.unknownField = '丢弃';
  assert.equal(Object.hasOwn(parseBackup(JSON.stringify(raw)).projects[0].material, 'unknownField'), false);
  for (const mutate of [
    (m) => { m.version = 2; },
    (m) => { m.kind = 'other'; },
    (m) => { m.rawText = 'a'.repeat(MAX_MATERIAL_BYTES + 1); },
    (m) => { m.summary = '字'.repeat(3000); },
    (m) => { m.sections[0].end = m.rawText.length + 1; },
    (m) => { m.sections[0].end = m.sections[0].start; },
    (m) => { m.sections[1].id = m.sections[0].id; },
    (m) => { m.createdAt = 'not-a-date'; },
    (m) => { m.rawText = '含\u0000二进制'; },
  ]) {
    const bad = JSON.parse(json);
    mutate(bad.material);
    assert.throws(() => parseBackup(JSON.stringify(bad)), /作品素材/u, mutate.toString());
  }
  const old = structuredClone(book);
  delete old.material;
  assert.equal(Object.hasOwn(parseBackup(JSON.stringify(old)).projects[0], 'material'), false);
  // 同 ID 但素材不同：按作品内容指纹视为不同，复制为新 ID。
  const existing = structuredClone(book);
  existing.material = materialFromInput({ rawText: outline, kind: 'outline' });
  const merged = mergeBackup({ projects: [existing] }, parsed, () => 'copy-material');
  assert.equal(merged.copied, 1);
  assert.equal(merged.skipped, 0);
  assert.equal(merged.db.projects.find((item) => item.id === 'copy-material').material.kind, 'manuscript');
});

const chapterText = (count) => Array.from({ length: count }, (_, i) => '第' + (i + 1) + '章 标题' + (i + 1) + '\n第' + (i + 1) + '章正文内容。').join('\n\n');
const importedBook = () => {
  const book = formalProject({ title: '续写备份', genre: '悬疑', premise: '查清旧案。' }, 'formal20');
  book.material = materialFromInput({ rawText: chapterText(3), kind: 'manuscript', usage: 'continuation', createdAt: '2026-12-18T00:00:00.000Z' });
  const rows = formalImportRows(book.material, 20);
  rows.forEach((row, index) => {
    const chapter = book.chapters[index];
    chapter.title = row.title;
    writeBody(chapter, row.body);
    chapter.state = '已完成';
    chapter.imported = { sourceId: row.sourceId, locked: true, initialFingerprint: row.initialFingerprint };
  });
  return book;
};

test('导入已有正文后新建下一章不再出现通过审阅或确认现稿通过提示', () => {
  const book = {
    id: 'f-next', title: '续写提示', intro: '', premise: '', guide: '', entries: [],
    chapters: [{ id: 'c1', title: '第三章 原稿结尾', state: '写作中', body: '已有正文。', version: 1, goal: 2500, beat: '', referenceIds: [], history: [] }],
    material: materialFromInput({ rawText: manuscript, kind: 'manuscript', usage: 'continuation' }),
  };
  let markup = '';
  const capture = { showDialog: (_title, html) => { markup = html; }, openChapter() {} };
  editChapter(book, undefined, capture);
  assert.doesNotMatch(markup, /data-previous-unfinalized|通过审阅|确认现稿通过|待审稿/u);
  editChapter(book, book.chapters[0], capture);
  assert.doesNotMatch(markup, /data-previous-unfinalized|通过审阅|确认现稿通过/u);
});

test('正文续写：正式档导入 K/N 边界、连续覆盖与完整历史 64 KiB 上限', () => {
  const material = materialFromInput({ rawText: chapterText(3), kind: 'manuscript', usage: 'continuation' });
  assert.deepEqual(formalImportRows(material, 20).map((row) => row.title), ['第1章 标题1', '第2章 标题2', '第3章 标题3']);
  assert.equal(formalImportRows(materialFromInput({ rawText: '第一章 开篇\n短正文。', kind: 'manuscript', usage: 'continuation' }), 2).length, 1);
  assert.throws(() => formalImportRows(material, 3), /少于计划总章数 3 章/u);
  assert.throws(() => formalImportRows(material, 2), /少于计划总章数 2 章/u);
  assert.match(formalImportIssue(analyzeMaterial('只有一段正文，没有章节标题。\n\n第二段。', { kind: 'manuscript' }), 20), /未识别到独立章标题/u);
  assert.match(formalImportIssue(analyzeMaterial('第一章 重复\n内容。\n\n第一章 重复\n内容。', { kind: 'manuscript' }), 20), /无法结构化导入.*重复章号/u);
  assert.match(formalImportIssue(analyzeMaterial('第一章 空章\n\n第二章 有内容\n内容。', { kind: 'manuscript' }), 20), /无法结构化导入.*空章/u);
  const tooBig = '第一章 长章\n' + '字'.repeat(Math.ceil(FORMAL_IMPORT_HISTORY_BYTES / 3) + 16);
  assert.equal(formalImportIssue(analyzeMaterial(tooBig, { kind: 'manuscript' }), 20), '', '有效正文超过 64 KiB 走长正文续写模式，不再拦截');
});

test('正文用法：指纹覆盖用法，旧素材默认规则与备份白名单/畸形拒绝', () => {
  const reference = materialFromInput({ rawText: manuscript, kind: 'manuscript', usage: 'reference' });
  const continuation = materialFromInput({ rawText: manuscript, kind: 'manuscript', usage: 'continuation' });
  const legacy = materialFromInput({ rawText: manuscript, kind: 'manuscript' });
  assert.notEqual(materialFingerprint(reference), materialFingerprint(continuation));
  assert.notEqual(materialFingerprint(legacy), materialFingerprint(reference));
  assert.equal(resolveMaterialUsage(reference, true), 'reference');
  assert.equal(resolveMaterialUsage(continuation, true), 'continuation');
  assert.equal(resolveMaterialUsage(legacy, true), 'reference');
  assert.equal(resolveMaterialUsage(legacy, false), 'continuation');
  assert.equal(materialBrief(legacy, { formal: true }).usageLabel, '范本参考');
  assert.equal(materialBrief(legacy).usageLabel, '正文续写');
  assert.equal(materialAllowsBootstrap({ material: legacy }), true);
  assert.equal(materialAllowsBootstrap({ material: continuation }), false);
  assert.equal(materialAllowsBootstrap({ material: reference }), true);
  assert.throws(() => materialFromInput({ rawText: outline, kind: 'outline', usage: 'reference' }), /只有已有正文支持选择用法/u);
  assert.throws(() => materialFromInput({ rawText: manuscript, kind: 'manuscript', usage: 'other' }), /请选择已有正文的用法/u);

  const book = importedBook();
  const json = exportText(book, 'json');
  assert.match(json, /"usage": "continuation"/u);
  const restored = parseBackup(json).projects[0];
  assert.deepEqual(restored.material, book.material);
  assert.deepEqual(restored.chapters.slice(0, 3).map((chapter) => chapter.imported), book.chapters.slice(0, 3).map((chapter) => chapter.imported));
  assert.equal(restored.chapters[3].imported, undefined);

  const mutate = (fn) => { const bad = JSON.parse(json); fn(bad); return bad; };
  for (const [bad, pattern] of [
    [mutate((row) => { row.material.usage = 'other'; }), /作品素材用法/u],
    [mutate((row) => { row.material.kind = 'outline'; }), /作品素材用法/u],
    [mutate((row) => { row.chapters[5].imported = row.chapters[2].imported; row.chapters[2].imported = undefined; }), /导入章节顺序/u],
    [mutate((row) => { row.chapters[5].imported = row.chapters[2].imported; }), /导入章节顺序/u],
    [mutate((row) => { row.chapters.forEach((chapter) => { chapter.imported = { ...row.chapters[0].imported }; }); }), /导入章节数量/u],
    [mutate((row) => { row.chapters[0].imported.locked = false; }), /导入章节数量/u],
    [mutate((row) => { row.chapters[0].imported.initialFingerprint = 'bad'; }), /导入章节指纹/u],
    [mutate((row) => { delete row.chapters[0].imported; delete row.chapters[1].imported; delete row.chapters[2].imported; }), /正文续写缺少导入章节/u],
  ]) assert.throws(() => parseBackup(JSON.stringify(bad)), pattern);
});

test('备份：导入章提取进度与旧作品默认保持不变', () => {
  const book = importedBook();
  book.production.importedHandoff = { id: 'imported-handoff-1', chapterIds: book.chapters.slice(0, 3).map((chapter) => chapter.id), cursor: 1, state: 'paused', usedCalls: 2, perChapterLimit: 2, at: '2026-12-18T00:00:00.000Z', reason: '等待重试' };
  const restored = parseBackup(JSON.stringify(book)).projects[0];
  assert.deepEqual(restored.production.importedHandoff, book.production.importedHandoff);
  const withLimit = JSON.parse(JSON.stringify(book));
  withLimit.production.importedHandoff.callLimit = 7;
  withLimit.production.importedHandoff.usedCalls = 99;
  const legacyHandoffRestored = parseBackup(JSON.stringify(withLimit)).projects[0].production.importedHandoff;
  assert.equal(legacyHandoffRestored.usedCalls, 99, '实际调用统计保留');
  assert.equal(Object.hasOwn(legacyHandoffRestored, 'callLimit'), false, '旧 callLimit 不再迁移也不再拦截');
  const running = JSON.parse(JSON.stringify(book));
  running.production.importedHandoff.state = 'running';
  assert.equal(parseBackup(JSON.stringify(running)).projects[0].production.importedHandoff.state, 'paused');
  for (const mutate of [
    (b) => { b.production.importedHandoff.chapterIds = ['nope']; },
    (b) => { b.production.importedHandoff.state = 'other'; },
    (b) => { b.production.importedHandoff.at = 'bad'; },
  ]) { const bad = JSON.parse(JSON.stringify(book)); mutate(bad); assert.throws(() => parseBackup(JSON.stringify(bad)), /导入章提取/u); }
  // 旧作品无 material.usage：计划写作默认范本参考，备份往返保留缺省。
  const legacy = formalProject({ title: '旧参考', genre: '悬疑', premise: '查清旧案。' }, 'formal20');
  legacy.material = materialFromInput({ rawText: manuscript, kind: 'manuscript', createdAt: '2026-12-18T00:00:00.000Z' });
  const legacyRestored = parseBackup(JSON.stringify(legacy)).projects[0];
  assert.equal(Object.hasOwn(legacyRestored.material, 'usage'), false);
  assert.equal(materialBrief(legacyRestored.material, { formal: true }).usageLabel, '范本参考');
  assert.equal(materialAllowsBootstrap({ ...legacyRestored, chapters: [] }), true, '旧自由素材仍可走原起步方案路径');
});

test('AI 章节切分：schema 与行号校验，按原文重算字符偏移/字数/终点与前言', () => {
  const result = validateChapterSplit(manuscript, headingsReply(true));
  assert.equal(result.totalLines, 10);
  assert.deepEqual(result.segments.map((seg) => [seg.startLine, seg.endLine]), [[3, 5], [6, 8], [9, 10]]);
  assert.deepEqual(result.segments.map((seg) => seg.titleLine), [3, 6, 9]);
  assert.deepEqual(result.segments.map((seg) => seg.body), ['林岚回到雾港，在旧屋门口发现父亲留下的信。', '她沿着码头找到当年的仓库。', '父亲承认当年改过记录。']);
  assert.equal(result.segments[0].titleExcerpt, '第一章 来信');
  assert.equal(result.preface.startLine, 1);
  assert.equal(result.preface.endLine, 2);
  assert.match(result.preface.head, /旧稿序言/u);
  const lines = materialLines(manuscript);
  assert.equal(result.segments[0].charStart, lines.lineStarts[2]);
  assert.equal(result.segments[0].charEnd, lines.lineStarts[5] - 1);
  assert.equal(result.segments[2].charEnd, manuscript.length);
  assert.equal(result.splitSource, 'headings');
  assert.equal(result.notes, '');
  assert.equal(CHAPTER_SPLIT_TASK, 'material-chapter-split');
  const input = chapterSplitInput(manuscript, { targetCount: 20, free: false, instruction: ' 第 1 行不是标题 ' });
  assert.match(input.text, /^1\|旧稿序言\n2\|\n3\|第一章 来信/u);
  assert.equal('targetCount' in input, false, '不把计划总章数传给模型');
  assert.equal('free' in input, false, '不把作品档位传给模型');
  assert.equal(input.instruction, '第 1 行不是标题');

  const bad = (mutate, pattern) => {
    const reply = headingsReply(true);
    mutate(reply);
    assert.throws(() => validateChapterSplit(manuscript, reply), (error) => error.splitInvalid === true && pattern.test(error.message));
  };
  bad((reply) => { delete reply.splitSource; }, /splitSource/u);
  bad((reply) => { reply.segments[0].startLine = 0; }, /起点行号无效/u);
  bad((reply) => { reply.segments[1].startLine = 3; }, /起点行号无效/u);
  bad((reply) => { reply.segments[0].titleLine = 99; }, /标题行号越界/u);
  bad((reply) => { reply.segments[0].titleLine = null; }, /缺少标题行号/u);
  bad((reply) => { reply.segments[0].confidence = 1.5; }, /置信度无效/u);
  bad((reply) => { reply.segments[0].suggestedOwner = 0; }, /建议归属无效/u);
  bad((reply) => { reply.preface = null; }, /前言范围/u);
  bad((reply) => { reply.layoutFeature = 'separator'; }, /layoutFeature/u);
});

test('无明确章标题：优先版式特征（块数≥2、每块≥20 字、篇幅比≤5），否则按理解切分；仅单行整段一章', () => {
  const layoutText = ['第一段：林岚回到雾港，在旧屋门口发现父亲留下的信，信封已经发黄。', '——', '第二段：她沿着码头找到当年的仓库，里面堆着旧账本和潮汐记录。', '***', '第三段：父亲承认当年改过记录，父女在雨夜把旧案重新翻开。'].join('\n');
  const layoutReply = {
    splitSource: 'layout', layoutFeature: 'separator',
    segments: [
      { title: '旧信', titleLine: null, startLine: 1, suggestedOwner: 1, confidence: 0.55, basis: '按分隔线切分' },
      { title: '仓库', titleLine: null, startLine: 3, suggestedOwner: 2, confidence: 0.55, basis: '按分隔线切分' },
      { title: '旧案', titleLine: null, startLine: 5, suggestedOwner: 3, confidence: 0.55, basis: '按分隔线切分' },
    ],
    preface: null, notes: SPLIT_NO_TITLE_NOTE,
  };
  const layout = validateChapterSplit(layoutText, layoutReply);
  assert.equal(layout.splitSource, 'layout');
  assert.equal(layout.layoutLabel, '分隔线');
  assert.equal(layout.notes, SPLIT_NO_TITLE_NOTE);
  assert.equal(layout.segments.length, 3);
  assert.ok(layout.segments.every((seg) => seg.titleLine === null && seg.chars >= SPLIT_LAYOUT_MIN_CHARS));

  const shortBlock = structuredClone(layoutReply);
  shortBlock.segments[0].startLine = 1;
  shortBlock.segments[1].startLine = 3;
  assert.throws(() => validateChapterSplit('短块。\n——\n' + '第二段：' + '很长的一段正文。'.repeat(8) + '\n***\n' + '第三段：' + '又一段正文。'.repeat(8), shortBlock), /不足 20 字/u);

  const skewedText = ['第一段：' + '短句。'.repeat(8), '——', '第二段：' + '很长的一段正文。'.repeat(30), '***', '第三段：' + '又一段正文。'.repeat(30)].join('\n');
  const skewed = structuredClone(layoutReply);
  skewed.segments[0].startLine = 1; skewed.segments[1].startLine = 3; skewed.segments[2].startLine = 5;
  assert.throws(() => validateChapterSplit(skewedText, skewed), /篇幅悬殊/u);

  const semanticReply = {
    splitSource: 'semantic', layoutFeature: null,
    segments: [
      { title: '起', titleLine: null, startLine: 1, suggestedOwner: 1, confidence: 0.5, basis: '按内容转折' },
      { title: '承', titleLine: null, startLine: 3, suggestedOwner: 2, confidence: 0.5, basis: '按内容转折' },
    ],
    preface: null, notes: SPLIT_NO_TITLE_NOTE,
  };
  const semantic = validateChapterSplit('林岚回到雾港。\n\n她发现一封旧信。', semanticReply);
  assert.equal(semantic.splitSource, 'semantic');
  assert.equal(semantic.notes, SPLIT_NO_TITLE_NOTE);
  const single = structuredClone(semanticReply);
  single.segments = [single.segments[0]];
  const oneChapter = validateChapterSplit('林岚回到雾港。\n\n她发现一封旧信。', single);
  assert.equal(oneChapter.segments.length, 1, '无明确章标题的连续一章可整段作为一章');
  assert.equal(oneChapter.segments[0].body, '林岚回到雾港。\n\n她发现一封旧信。');
  const oneLine = validateChapterSplit('林岚回到雾港，发现父亲留下的旧信。', single);
  assert.equal(oneLine.segments.length, 1);
  assert.equal(oneLine.segments[0].body, '林岚回到雾港，发现父亲留下的旧信。');
});

test('计划章数不参与 AI 切分：单章不提示写满，超计划仍按原规则提示', () => {
  const singleChapter = Array.from({ length: 20 }, (_, i) => '第 ' + (i + 1) + ' 段：潮声穿过长廊，许灯在灯下核对旧记录，纸页沙沙作响，走廊尽头的钟敲了一下。').join('\n');
  const singleReply = { splitSource: 'semantic', layoutFeature: null, segments: [{ title: '长廊', titleLine: null, startLine: 1, suggestedOwner: 1, confidence: 0.5, basis: '连续一章正文' }], preface: null, notes: SPLIT_NO_TITLE_NOTE };
  const validated = validateChapterSplit(singleChapter, singleReply);
  assert.equal(validated.segments.length, 1);
  const model = computeMaterialSplitModel({ aiResult: validated, prefaceMode: 'exclude', content: singleChapter }, { free: false, planTotal: 20 });
  assert.equal(model.rows.length, 1);
  assert.equal(model.issues.some((issue) => ['full', 'missing', 'over'].includes(issue.code)), false, '单章在 20 章计划下不显示写满/缺章/超出');
  const three = validateChapterSplit(manuscript, headingsReply(true));
  const model3 = computeMaterialSplitModel({ aiResult: three, prefaceMode: 'exclude', content: manuscript }, { free: false, planTotal: 20 });
  assert.equal(model3.rows.length, 3);
  assert.deepEqual(model3.issues, []);
  const over = { splitSource: 'headings', text: 'x', totalLines: 21, preface: null, segments: Array.from({ length: 21 }, (_, i) => ({ id: 'x' + i, title: '第 ' + (i + 1) + ' 章', startLine: i + 1, endLine: i + 1, body: '正文。', owner: i + 1, confidence: 0.9, basis: '标题', removed: false, titleLine: null })) };
  const modelOver = computeMaterialSplitModel({ aiResult: over, prefaceMode: 'exclude', content: 'x' }, { free: false, planTotal: 20 });
  assert.equal(modelOver.issues.some((issue) => issue.code === 'over'), true, '计划章数小于识别章数仍提示超出');
});

test('正文续写校验：连续前缀 1..K、K<计划总章数、64 KiB 与章号异常', () => {
  const result = validateChapterSplit(manuscript, headingsReply(true));
  const base = { sections: result.segments.map((seg) => ({ ...seg, owner: seg.suggestedOwner })), preface: result.preface, prefaceMode: 'exclude', targetCount: 20, free: false };
  const totalBytes = result.segments.reduce((sum, seg) => sum + utf8Bytes(seg.body), 0);
  assert.deepEqual(formalImportIssues({ ...base, totalBytes }), []);
  assert.equal(formalImportIssues({ ...base, totalBytes, targetCount: 3 }).some((issue) => issue.code === 'full'), true, '写满计划总章数');
  assert.equal(formalImportIssues({ ...base, totalBytes, targetCount: 2 }).some((issue) => issue.code === 'over'), true, '超出计划总章数');
  assert.equal(formalImportIssues({ ...base, totalBytes, free: true, targetCount: 0 }).length, 0, '自由写作不设总章数上限');
  assert.equal(formalImportIssues({ ...base, totalBytes: FORMAL_IMPORT_HISTORY_BYTES + 1 }).some((issue) => issue.code === 'too-big'), false, '超过 64 KiB 不再拦截，改走长正文续写模式');
  const skipped = structuredClone(base);
  skipped.sections[1].owner = 3; skipped.sections[2].owner = 4;
  assert.equal(formalImportIssues({ ...skipped, totalBytes }).some((issue) => issue.code === 'missing'), true, '跳号');
  const dup = structuredClone(base);
  dup.sections[1].owner = 1;
  assert.equal(formalImportIssues({ ...dup, totalBytes }).some((issue) => issue.code === 'duplicate'), true, '章号重复');
  const order = structuredClone(base);
  order.sections[0].owner = 2; order.sections[1].owner = 1;
  assert.equal(formalImportIssues({ ...order, totalBytes }).some((issue) => issue.code === 'order'), true, '乱序');
  const empty = structuredClone(base);
  empty.sections[1].body = '';
  assert.equal(formalImportIssues({ ...empty, totalBytes }).some((issue) => issue.code === 'empty'), true, '空章');
  assert.equal(formalImportIssues({ ...base, totalBytes, sections: [] }).some((issue) => issue.code === 'no-rows'), true, '全部排除');
});

test('确认映射：formalImportRows 按用户确认的标题/归属/前言写入，不重新解析原文，chapterId 对齐', () => {
  const result = validateChapterSplit(manuscript, headingsReply(true));
  // 用户改过的标题与原文标题不同：写入必须以确认结果为准，而不是重新按正则解析原文。
  result.segments[0].title = '雨夜来信';
  const mapping = JSON.parse(mappingOf(result, 'exclude'));
  const confirmed = confirmedMaterialFromMapping(manuscript, mapping, { targetCount: 20, free: false });
  assert.deepEqual(confirmed.issues, []);
  const material = materialFromInput({ rawText: manuscript, kind: 'manuscript', usage: 'continuation', sections: confirmed.sections, prefaceMode: confirmed.prefaceMode });
  assert.equal(material.sections.length, 3);
  assert.equal(material.sections[0].title, '雨夜来信');
  assert.equal(material.sections[0].owner, 1);
  assert.equal(material.preface.mode, 'exclude');
  const rows = formalImportRows(material, 20);
  assert.deepEqual(rows.map((row) => row.title), ['雨夜来信', '第二章 旧案', '第三章 真相']);
  assert.deepEqual(rows.map((row) => row.chapterIndex), [0, 1, 2]);
  assert.equal(rows[0].body, '林岚回到雾港，在旧屋门口发现父亲留下的信。');
  assert.equal(rows[0].initialFingerprint, formalImportRows(material, 20)[0].initialFingerprint);
  assert.match(rows[0].sourceId, /^material:sec-/u);

  // 前言并入第 1 章开头：正文与 initialFingerprint 都按并入后的正文计算，指纹与不并入不同。
  const mergedMapping = JSON.parse(mappingOf(result, 'merge'));
  const mergedConfirmed = confirmedMaterialFromMapping(manuscript, mergedMapping, { targetCount: 20, free: false });
  const mergedMaterial = materialFromInput({ rawText: manuscript, kind: 'manuscript', usage: 'continuation', sections: mergedConfirmed.sections, prefaceMode: mergedConfirmed.prefaceMode });
  const mergedRows = formalImportRows(mergedMaterial, 20);
  assert.equal(mergedRows[0].body, '旧稿序言\n\n林岚回到雾港，在旧屋门口发现父亲留下的信。');
  assert.notEqual(mergedRows[0].initialFingerprint, rows[0].initialFingerprint, '并入前言后重新计算指纹');
  assert.notEqual(materialFingerprint(mergedMaterial), materialFingerprint(material), '素材指纹反映前言处理');
  assert.equal(mergedRows[0].body.replace(/^旧稿序言\n\n/u, ''), rows[0].body, '并入后去掉前言仍是原第 1 章正文');

  // 用户调整：排除中间章后归属不连续 → 校验阻断；按原文顺序对应后可写入且被排除章正文不被吞并。
  result.segments[1].removed = true;
  const broken = JSON.parse(mappingOf(result, 'exclude'));
  const brokenConfirmed = confirmedMaterialFromMapping(manuscript, broken, { targetCount: 20, free: false });
  assert.equal(brokenConfirmed.issues[0].code, 'missing');
  result.segments[1].removed = false;
  result.segments[1].owner = 2; result.segments[2].owner = 3;
  result.segments[0].owner = 1;
  result.segments[1].removed = true;
  result.segments[2].owner = 2;
  const excluded = confirmedMaterialFromMapping(manuscript, JSON.parse(mappingOf(result, 'exclude')), { targetCount: 20, free: false });
  assert.deepEqual(excluded.issues, []);
  const excludedMaterial = materialFromInput({ rawText: manuscript, kind: 'manuscript', usage: 'continuation', sections: excluded.sections, prefaceMode: excluded.prefaceMode });
  const excludedRows = formalImportRows(excludedMaterial, 20);
  assert.deepEqual(excludedRows.map((row) => row.title), ['雨夜来信', '第三章 真相']);
  assert.equal(excludedRows[1].body, '父亲承认当年改过记录。', '排除中间章不吞并它的正文');
});

test('范本参考不走 AI：页面只留输入/统计/清空与摘要，无 AI 入口、任务态或确认勾选', () => {
  const state = { intake: 'input', content: manuscript, edited: false, source: null, aiState: 'idle', aiResult: null, history: [], editorOpen: {}, prefaceMode: 'exclude', fileError: null, failedFile: null, fileBusy: null, encodingWarning: false, encodingChoice: 'auto', clearConfirm: false, pendingReplace: null, rereadConfirm: false, emptyError: false, error: '' };
  const html = materialIntakeHtml(state, { kind: 'manuscript', usage: 'reference', free: false, planTotal: 20 });
  assert.match(html, /name="materialText"/u);
  assert.match(html, /data-mi-stats/u);
  assert.match(html, /清空/u);
  assert.match(html, /placeholder="在这里输入参考内容。"/u);
  assert.doesNotMatch(html, /让 AI 识别章节|data-mi-ai|data-mi-result|data-mi-owner|type="checkbox"|不占章节|不导入正文|不需要识别/u);
  const continuation = materialIntakeHtml({ ...state, aiState: 'done', aiResult: validateChapterSplit(manuscript, headingsReply(true)) }, { kind: 'manuscript', usage: 'continuation', free: false, planTotal: 20 });
  assert.match(continuation, /data-mi-result/u);
  assert.match(continuation, /置信度/u);
  assert.match(continuation, /data-mi-raw/u);
  assert.doesNotMatch(continuation, /type="checkbox"/u);
  // 初始入口只显示两个入口卡，不展开输入框或拖放区。
  const entry = materialIntakeHtml({ ...state, intake: 'choose', content: '' }, { kind: 'manuscript', usage: 'continuation', free: false, planTotal: 20 });
  assert.match(entry, /data-mi-intake="file"/u);
  assert.match(entry, /data-mi-intake="input"/u);
  assert.doesNotMatch(entry, /<textarea|data-mi-dropzone|让 AI 识别章节/u);
});

test('备份：确认映射素材（chapterId/前言/行号映射）随 JSON 往返，指纹与导入章节保持一致', () => {
  const result = validateChapterSplit(manuscript, headingsReply(true));
  const mapping = JSON.parse(mappingOf(result, 'merge'));
  const confirmed = confirmedMaterialFromMapping(manuscript, mapping, { targetCount: 20, free: false });
  const material = materialFromInput({ rawText: manuscript, kind: 'manuscript', usage: 'continuation', sections: confirmed.sections, prefaceMode: confirmed.prefaceMode });
  const book = formalProject({ title: '映射备份', genre: '悬疑', premise: '寻找真相。' }, 'formal20');
  const rows = formalImportRows(material, 20);
  rows.forEach((row) => {
    const chapter = book.chapters[row.chapterIndex];
    chapter.title = row.title;
    writeBody(chapter, row.body);
    chapter.state = '已完成';
    chapter.imported = { sourceId: row.sourceId, locked: true, initialFingerprint: row.initialFingerprint };
    const section = material.sections.find((item) => item.id === row.sourceId.replace(/^material:/u, ''));
    section.chapterId = chapter.id;
  });
  book.material = material;
  const json = exportText(book, 'json');
  const restored = parseBackup(json).projects[0];
  assert.deepEqual(restored.material, book.material);
  assert.equal(materialFingerprint(restored.material), materialFingerprint(book.material));
  assert.deepEqual(restored.chapters.slice(0, 3).map((chapter) => chapter.imported), book.chapters.slice(0, 3).map((chapter) => chapter.imported));
  assert.match(restored.chapters[0].body, /^旧稿序言\n\n林岚回到雾港/u);
  assert.equal(restored.material.sections[0].chapterId, restored.chapters[0].id);
  // 备份里的新字段非法时拒绝整份导入。
  const bad = JSON.parse(json);
  bad.material.sections[0].owner = 0;
  assert.throws(() => parseBackup(JSON.stringify(bad)), /作品素材/u);
  const badPreface = JSON.parse(json);
  badPreface.material.preface.mode = 'other';
  assert.throws(() => parseBackup(JSON.stringify(badPreface)), /作品素材/u);
});
