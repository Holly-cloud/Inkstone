import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeSourceBytes, parseSourceText, applyIndexOps, MAX_SOURCE_CHAPTERS } from '../src/book-migration/source-parse.mjs';
import { migrationRoot, stageSourceBytes, stageSourceFile, commitStagedSource, readSourceText, readSourceChapter, readSourceRange, sourceStatus, clearSourceData, writeForbidden, readForbidden, cacheSet, cacheGet, removeProjectData, updateSourceIndex, readSourceIndex } from '../src/desktop/storage/migration-sidecar.mjs';

const sample = [
  '目录', '第一章 开端', '第二章 发展', '第三章 收束', '',
  '第一章 开端', '天地玄黄，宇宙洪荒。'.repeat(30),
  '第二章 发展', '日月盈昃，辰宿列张。'.repeat(30),
  '第三章 收束', '寒来暑往，秋收冬藏。'.repeat(30),
].join('\n');

test('编码识别：UTF-8 BOM、UTF-16LE/BE、GB18030', () => {
  const text = '第一章 测试\n正文内容在这里。';
  const utf8 = new TextEncoder().encode(text);
  assert.equal(decodeSourceBytes(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8])).encoding, 'utf-8');
  const le = Buffer.from('\ufeff' + text, 'utf16le');
  assert.equal(decodeSourceBytes(new Uint8Array(le)).encoding, 'utf-16le');
  assert.equal(decodeSourceBytes(new Uint8Array(le)).text, text);
  const be = Buffer.from(le); be.swap16();
  // swap16 includes BOM; put BOM first for detection
  const beBody = Buffer.from(text, 'utf16le'); beBody.swap16();
  const beWithBom = Buffer.concat([Buffer.from([0xfe, 0xff]), beBody]);
  assert.equal(decodeSourceBytes(new Uint8Array(beWithBom)).encoding, 'utf-16be');
  assert.equal(decodeSourceBytes(new Uint8Array(beWithBom)).text, text);
  const gbk = Buffer.from([0xb5, 0xda, 0x31, 0xd5, 0xc2, 0x20, 0x61, 0x0a, 0xd6, 0xd0, 0xce, 0xc4]);
  const decoded = decodeSourceBytes(new Uint8Array(gbk));
  assert.equal(decoded.encoding, 'gb18030');
  assert.match(decoded.text, /^第1章 a\n中文/);
});

test('切章识别跳过目录页，按去空白字数计数并给出异常标记', () => {
  const parsed = parseSourceText(sample);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.chapterCount, 3);
  assert.equal(parsed.chapters[0].title, '卷首');
  assert.equal(parsed.chapters[0].ignored, true);
  assert.deepEqual(parsed.chapters.filter(c => !c.ignored).map(c => c.title), ['第一章 开端', '第二章 发展', '第三章 收束']);
  assert.ok(parsed.warnings.some(w => w.code === 'toc'));
  assert.ok(parsed.chapters.find(c => c.title === '第一章 开端').words > 200);
  const jump = parseSourceText('第一章 开端\n'+'正文'.repeat(300)+'\n第三章 收束\n'+'正文'.repeat(300));
  assert.ok(jump.warnings.some(w => w.code === 'chapter-jump'));
  assert.ok(jump.chapters[1].flags.includes('疑似漏章') === false);
  const dup = parseSourceText('第一章 开端\n'+'正文'.repeat(300)+'\n第一章 开端\n'+'正文'.repeat(300));
  assert.ok(dup.chapters.some(c => c.flags.includes('重复标题')));
  const noHeading = parseSourceText('只有一段没有标题的文字。'.repeat(20));
  assert.equal(noHeading.chapterCount, 1);
  assert.ok(noHeading.warnings.some(w => w.code === 'no-heading'));
  // 章标题常以感叹号/问号收尾，不能被当成普通句子跳过而并进前一章。
  const punctuated = parseSourceText('第257章 神秘的青衣女人\n' + '正文'.repeat(300) + '\n第258章 三名斗皇强者的战斗！\n' + '正文'.repeat(300) + '\n第259章 异火相融，佛怒火莲？\n' + '正文'.repeat(300));
  assert.deepEqual(punctuated.chapters.map(c => c.title), ['第257章 神秘的青衣女人', '第258章 三名斗皇强者的战斗！', '第259章 异火相融，佛怒火莲？']);
  assert.equal(punctuated.chapterCount, 3);
  assert.equal(punctuated.warnings.some(w => w.code === 'chapter-jump'), false);
  const long = parseSourceText('第一章 超长\n' + '长'.repeat(20050));
  assert.ok(long.chapters[0].flags.includes('超长章'));
  const unfinished = parseSourceText('第一章 开端\n' + '正文内容足够长但作者还没有写完'.repeat(20) + '（未完待续）');
  assert.ok(unfinished.warnings.some(w => w.code === 'unfinished' && /仍未|未收束|试做/.test(w.message)));
  const clipped = parseSourceText('第一章 开端\n' + '正文内容足够长但作者还没有写完'.repeat(20));
  assert.ok(clipped.warnings.some(w => w.code === 'unfinished'));
  assert.equal(parsed.warnings.some(w => w.code === 'unfinished'), false);
});

test('卷首单独成块默认不参与分析；超过 1000 章明确拒绝', () => {
  const withPreface = parseSourceText('作者前言：这是卷首。\n第一章 开始\n' + '正文'.repeat(200));
  assert.equal(withPreface.chapters[0].title, '卷首');
  assert.equal(withPreface.chapters[0].ignored, true);
  assert.equal(withPreface.chapterCount, 1);
  const many = Array.from({ length: MAX_SOURCE_CHAPTERS + 1 }, (_, i) => '第' + (i + 1) + '章 标题\n' + '正文'.repeat(30)).join('\n');
  const parsed = parseSourceText(many);
  assert.equal(parsed.ok, false);
  assert.match(parsed.reason, /1000/);
});

test('切章校正：改标题、忽略、合并、拆分保持区间连续覆盖原文', () => {
  const text = '第1章 开端\n' + '甲'.repeat(80) + '\n第2章 发展\n' + '乙'.repeat(80);
  const parsed = parseSourceText(text);
  let list = applyIndexOps(text, parsed.chapters, [
    { op: 'rename', index: 0, title: '新标题' }, { op: 'ignore', index: 1, ignored: true },
    { op: 'split', index: 0, offset: 30 },
  ]);
  assert.deepEqual(list.map(c => c.title), ['新标题', '新标题（续）', '第2章 发展']);
  list = applyIndexOps(text, parsed.chapters, [{ op: 'merge', index: 1 }]);
  assert.equal(list.length, 1);
  assert.equal(list[0].start, 0);
  assert.equal(list[0].end, text.length);
});

test('侧车原子落盘、哈希校验、常驻读取与显式清除不触碰外部原文件', () => {
  const root = migrationRoot(mkdtempSync(join(tmpdir(), 'inkstone-migration-sidecar-')));
  const original = join(root, '..', '我的原书.txt');
  writeFileSync(original, sample, 'utf8');
  try {
    const staged = stageSourceFile(root, original);
    assert.equal(staged.chapterCount, 3);
    assert.equal(staged.chapters.filter(c => !c.ignored).length, 3);
    const projectId = 'proj-1111-2222';
    const sourceId = 'src-1111-2222';
    const result = commitStagedSource(root, { projectId, sourceId, token: staged.token, chapters: staged.chapters });
    assert.equal(result.source.copyState, 'stored');
    assert.equal(result.source.chapterCount, 3);
    assert.equal(readSourceText(root, projectId, sourceId), sample);
    assert.equal(sourceStatus(root, projectId, sourceId).verified, true);
    assert.equal(readSourceRange(root, projectId, sourceId, 0, 6), sample.slice(0, 6));
    assert.match(readSourceChapter(root, projectId, sourceId, 1).text, /第一章 开端/);
    // 切章校正写回，不重写原文
    const renamed = applyIndexOps(sample, readSourceIndex(root, projectId, sourceId).chapters, [{ op: 'rename', index: 1, title: '改名后' }]);
    updateSourceIndex(root, projectId, sourceId, renamed);
    assert.equal(readSourceIndex(root, projectId, sourceId).chapters[1].title, '改名后');
    // 分析缓存与禁用词表只在侧车
    cacheSet(root, projectId, sourceId, 'extract-0', { notes: [{ text: '中间体' }] });
    assert.deepEqual(cacheGet(root, projectId, sourceId, 'extract-0').notes, [{ text: '中间体' }]);
    writeForbidden(root, projectId, sourceId, ['禁用专名']);
    assert.deepEqual(readForbidden(root, projectId, sourceId), ['禁用专名']);
    // 显式清除保留禁用词表，外部来源文件原样还在
    clearSourceData(root, projectId, sourceId);
    assert.equal(readSourceText(root, projectId, sourceId), null);
    assert.equal(existsSync(join(root, projectId, sourceId, 'source.txt')), false);
    assert.equal(existsSync(join(root, projectId, sourceId, 'analysis')), false);
    assert.equal(existsSync(join(root, projectId, sourceId, 'forbidden.json')), true);
    assert.deepEqual(readForbidden(root, projectId, sourceId), ['禁用专名']);
    assert.equal(readFileSync(original, 'utf8'), sample);
    // 重新导入同一原书按 SHA-256 关联；不同原书被拒绝
    const again = stageSourceFile(root, original);
    const restored = commitStagedSource(root, { projectId, sourceId, token: again.token, chapters: again.chapters, expectedSha: result.source.sha256 });
    assert.equal(restored.source.sha256, result.source.sha256);
    const other = join(root, '..', '另一本.txt'); writeFileSync(other, '第一章 别的\n' + '丙'.repeat(50), 'utf8');
    const bad = stageSourceFile(root, other);
    assert.throws(() => commitStagedSource(root, { projectId, sourceId, token: bad.token, chapters: bad.chapters, expectedSha: result.source.sha256 }), /SHA-256/);
    // 删除作品联动清理侧车，外部原文件不动
    assert.equal(removeProjectData(root, projectId), true);
    assert.equal(existsSync(join(root, projectId)), false);
    assert.equal(existsSync(original), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(original, { force: true });
    rmSync(join(root, '..', '另一本.txt'), { force: true });
  }
});

test('超大文本与空文本被明确拒绝', () => {
  const big = new Uint8Array(8 * 1024 * 1024 + 1);
  assert.throws(() => decodeSourceBytes(big), /8 MiB/);
  const root = migrationRoot(mkdtempSync(join(tmpdir(), 'inkstone-migration-stage-')));
  try {
    const staged = stageSourceBytes(root, new TextEncoder().encode('   '));
    assert.equal(staged.token.length, 36);
  } catch (error) { assert.match(error.message, /未读取到文本内容/); }
  finally { rmSync(root, { recursive: true, force: true }); }
});
