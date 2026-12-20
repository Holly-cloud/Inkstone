import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FORMAL_IMPORT_HISTORY_BYTES, MAX_MATERIAL_BYTES, MAX_MATERIAL_SUMMARY_BYTES, analyzeMaterial, chapterOrdinal, detectMaterialKind,
  formalImportIssue, formalImportRows, isChapterHeading, isSceneHeading, materialAllowsBootstrap, materialBrief, materialFingerprint,
  materialFromInput, materialTextIssue, normalizeMaterialText, resolveMaterialUsage, takeUtf8, utf8Bytes,
} from '../src/project/material.js';
import { editProject, projectPage } from '../src/project/project-view.js';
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

test('素材：256 KiB 上限与摘要 6 KiB 上限阻止创建并显示当前字节数，不静默截断', () => {
  const tooLong = 'a'.repeat(MAX_MATERIAL_BYTES + 1);
  assert.throws(() => materialFromInput({ rawText: tooLong, kind: 'outline' }), new RegExp('当前 ' + (MAX_MATERIAL_BYTES + 1) + ' 字节', 'u'));
  const summary = '摘'.repeat(Math.floor(MAX_MATERIAL_SUMMARY_BYTES / 3) + 1);
  assert.ok(utf8Bytes(summary) > MAX_MATERIAL_SUMMARY_BYTES);
  assert.throws(() => materialFromInput({ rawText: outline, kind: 'outline', summary }), /摘要超过 6 KiB 上限（当前 \d+ 字节）/u);
  assert.throws(() => materialFromInput({ rawText: '   ', kind: 'outline' }), /请粘贴要使用的内容/u);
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

test('开书：素材区默认关闭、不含 details/summary，并校验空/超限/乱码/计划正文确认/试用档', () => {
  let form, submit, created;
  const ui = { allowFormal: true, allowTrial: false, showDialog(_, markup, save) { form = markup; submit = save; }, addProject(book) { created = book; return '作品已创建'; } };
  editProject(null, ui);
  assert.match(form, /<input[^>]*name="materialEnabled"[^>]*value="1"[^>]*>/u);
  assert.match(form, /使用已有内容/u);
  assert.match(form, /<section class="step" data-step="material"[^>]*hidden>/u);
  assert.match(form, /name="materialKind" value="outline" checked/u);
  assert.match(form, /<fieldset class="usage-box" data-material-usage hidden><legend>已有正文的用法<\/legend>/u);
  assert.match(form, /name="materialUsage" value="reference"/u);
  assert.match(form, /name="materialUsage" value="continuation" checked/u);
  assert.match(form, /范本参考/u);
  assert.match(form, /正文续写/u);
  assert.match(form, /我知道，已有正文会作为作品的一部分，后续章节从正文之后接着续写。/u);
  assert.match(form, /name="materialUsageAck"/u);
  assert.doesNotMatch(form, /<details|<summary/u);

  const free = new URLSearchParams({ title: '续写书', genre: '悬疑', mode: 'manual', materialEnabled: '1', materialKind: 'manuscript', materialUsage: 'continuation', materialUsageAck: '1', materialText: manuscript, materialSummary: ' 自填摘要 ' });
  assert.equal(submit(free), '作品已创建');
  assert.equal(created.intro, '');
  assert.equal(created.chapters.length, 0, '自由写作创建只保存作品与素材，导入在确认弹窗后进行');
  assert.equal(created.material.kind, 'manuscript');
  assert.equal(created.material.usage, 'continuation');
  assert.equal(created.material.summary, '自填摘要');
  assert.equal(created.material.sections.length, 3);
  assert.match(projectPage(created), /data-action="import-material"/u);

  // 自由写作 + 范本参考：不要求勾选确认，不出现导入入口，可基于参考生成起步方案。
  const freeRef = new URLSearchParams({ title: '参考书', genre: '悬疑', mode: 'manual', materialEnabled: '1', materialKind: 'manuscript', materialUsage: 'reference', materialText: manuscript });
  assert.equal(submit(freeRef), '作品已创建');
  assert.equal(created.material.usage, 'reference');
  assert.equal(materialAllowsBootstrap(created), true);
  const freeRefPage = projectPage(created);
  assert.doesNotMatch(freeRefPage, /data-action="import-material"/u);
  assert.match(freeRefPage, /data-action="ai-bootstrap"/u);
  assert.match(freeRefPage, /已有正文 · 范本参考/u);

  // 旧素材没有 usage：自由写作保持可导入路径与起步方案原行为。
  const legacyFree = { ...structuredClone(created), material: materialFromInput({ rawText: manuscript, kind: 'manuscript' }), chapters: [] };
  assert.equal(resolveMaterialUsage(legacyFree.material, false), 'continuation');
  assert.equal(materialAllowsBootstrap(legacyFree), true);
  assert.match(projectPage(legacyFree), /data-action="import-material"/u);

  const clean = new URLSearchParams({ title: '无素材', genre: '', mode: 'manual' });
  submit(clean);
  assert.equal(Object.hasOwn(created, 'material'), false, '无素材时不出现 material 字段');

  assert.throws(() => submit(new URLSearchParams({ title: '空素材', genre: '', mode: 'manual', materialEnabled: '1', materialKind: 'outline', materialText: '  ' })), /请粘贴要使用的内容/u);
  assert.throws(() => submit(new URLSearchParams({ title: '超长', genre: '', mode: 'manual', materialEnabled: '1', materialKind: 'outline', materialText: 'a'.repeat(MAX_MATERIAL_BYTES + 1) })), new RegExp('当前 ' + (MAX_MATERIAL_BYTES + 1) + ' 字节', 'u'));
  assert.throws(() => submit(new URLSearchParams({ title: '二进制', genre: '', mode: 'manual', materialEnabled: '1', materialKind: 'outline', materialText: '正常\u0000内容' })), /二进制/u);
  assert.throws(() => submit(new URLSearchParams({ title: '乱码', genre: '', mode: 'manual', materialEnabled: '1', materialKind: 'outline', materialText: '正常\uFFFD内容' })), /勾选确认/u);
  submit(new URLSearchParams({ title: '乱码确认', genre: '', mode: 'manual', materialEnabled: '1', materialKind: 'outline', materialText: '正常\uFFFD内容', materialWarningAck: '1' }));
  assert.match(created.material.rawText, /\uFFFD/u);

  const formalBase = { title: '计划书', genre: '悬疑', premise: '查清旧案。', mode: 'formal60', materialEnabled: '1', materialKind: 'manuscript', materialText: manuscript };
  assert.throws(() => submit(new URLSearchParams(formalBase)), /请先勾选确认：我知道，已有正文会作为作品的一部分/u);
  assert.throws(() => submit(new URLSearchParams({ ...formalBase, materialUsage: 'reference' })), /请先勾选确认：我知道，已有正文只作参考，不算已写章节/u);
  submit(new URLSearchParams({ ...formalBase, materialUsage: 'reference', materialUsageAck: '1' }));
  assert.equal(created.production.mode, 'formal60');
  assert.equal(created.material.kind, 'manuscript');
  assert.equal(created.material.usage, 'reference');
  assert.equal(created.chapters.length, 60);
  assert.ok(created.chapters.every((chapter) => !chapter.body && !chapter.imported), '范本参考不导入正文');
  // 计划写作 + 正文续写：前 K 章占名额并保存导入保护字段。
  submit(new URLSearchParams({ ...formalBase, materialUsage: 'continuation', materialUsageAck: '1' }));
  assert.equal(created.material.usage, 'continuation');
  assert.equal(created.chapters.length, 60);
  assert.deepEqual(created.chapters.slice(0, 3).map((chapter) => chapter.title), ['第一章 来信', '第二章 旧案', '第三章 真相']);
  assert.ok(created.chapters.slice(0, 3).every((chapter) => chapter.state === '已完成' && chapter.version === 1 && chapter.body && chapter.imported?.locked === true && /^[a-f0-9]{16}$/u.test(chapter.imported.initialFingerprint)));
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
  const page = projectPage(book);
  assert.match(page, /prep-card-title">作品素材<\/h2>/u);
  assert.match(page, /小说大纲 · /u);
  assert.match(page, /查看原文/u);
  assert.match(page, /生成起步方案/u);
  assert.match(page, /素材发送/u);
  assert.match(page, /不是全文|全文/u);
  assert.doesNotMatch(page, /先填写内容简介/u);
  book.chapters = [{ id: 'c1', title: '第一章', state: '写作中', body: '已有正文。', version: 1, goal: 2500, beat: '', referenceIds: [], history: [] }];
  const imported = projectPage(book);
  assert.doesNotMatch(imported, /data-action="ai-bootstrap"/u);
  const formal = formalProject({ title: '计划书', genre: '悬疑', premise: '查清旧案。' }, 'formal60');
  formal.material = materialFromInput({ rawText: manuscript, kind: 'manuscript' });
  const formalUi = { prep: { note: '未开始', todo: true, html: '' }, results: { note: '无', todo: true, html: '' } };
  const formalPage = projectPage(formal, { formal: formalUi, group: 'basics' });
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

test('导入已有正文后新建下一章前提示上一章未通过审阅', () => {
  const book = {
    id: 'f-next', title: '续写提示', intro: '', premise: '', guide: '', entries: [],
    chapters: [{ id: 'c1', title: '第三章 原稿结尾', state: '写作中', body: '已有正文。', version: 1, goal: 2500, beat: '', referenceIds: [], history: [] }],
    material: materialFromInput({ rawText: manuscript, kind: 'manuscript', usage: 'continuation' }),
  };
  let markup = '';
  const capture = { showDialog: (_title, html) => { markup = html; }, openChapter() {} };
  editChapter(book, undefined, capture);
  assert.match(markup, /data-previous-unfinalized/u);
  assert.match(markup, /上一章「第三章 原稿结尾」尚未通过审阅/u);
  assert.match(markup, /确认现稿通过/u);
  editChapter(book, book.chapters[0], capture);
  assert.doesNotMatch(markup, /data-previous-unfinalized/u, '编辑已有章节不提示');
  book.chapters[0].state = '已完成';
  editChapter(book, undefined, capture);
  assert.doesNotMatch(markup, /data-previous-unfinalized/u, '前章已通过审阅不再提示');
  book.material = materialFromInput({ rawText: manuscript, kind: 'manuscript', usage: 'reference' });
  book.chapters[0].state = '写作中';
  editChapter(book, undefined, capture);
  assert.doesNotMatch(markup, /data-previous-unfinalized/u, '范本参考不导入正文，不显示导入通过审阅提示');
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
  assert.match(formalImportIssue(analyzeMaterial(tooBig, { kind: 'manuscript' }), 20), new RegExp('超过计划写作导入上限 ' + FORMAL_IMPORT_HISTORY_BYTES + ' 字节', 'u'));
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
  book.production.importedHandoff = { id: 'imported-handoff-1', chapterIds: book.chapters.slice(0, 3).map((chapter) => chapter.id), cursor: 1, state: 'paused', usedCalls: 2, callLimit: 6, perChapterLimit: 2, at: '2026-12-18T00:00:00.000Z', reason: '等待重试' };
  const restored = parseBackup(JSON.stringify(book)).projects[0];
  assert.deepEqual(restored.production.importedHandoff, book.production.importedHandoff);
  const running = JSON.parse(JSON.stringify(book));
  running.production.importedHandoff.state = 'running';
  assert.equal(parseBackup(JSON.stringify(running)).projects[0].production.importedHandoff.state, 'paused');
  for (const mutate of [
    (b) => { b.production.importedHandoff.callLimit = 7; },
    (b) => { b.production.importedHandoff.usedCalls = 99; },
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
