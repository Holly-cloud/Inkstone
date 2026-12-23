import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { applyIndexOps, decodeSourceBytes, MAX_SOURCE_BYTES, normalizeIndex, PARSER_VERSION, parseSourceText, validateChapterIndex } from '../../book-migration/source-parse.mjs';

export const migrationFolder = 'book-migration';
const safeKey = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/u;
const cacheKeyPattern = /^[a-z0-9][a-z0-9-]{0,60}$/u;
const sha256 = buffer => createHash('sha256').update(buffer).digest('hex');
const within = (parent, child) => { const rel = relative(parent, child); return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)); };

export function migrationRoot(userData) { return join(userData, migrationFolder); }

function safeChild(root, ...parts) {
  for (const part of parts) if (typeof part !== 'string' || !safeKey.test(part)) throw new Error('旧书资料标识无效。');
  const path = resolve(root, ...parts);
  if (!within(root, path)) throw new Error('旧书资料路径无效。');
  return path;
}

function ensureDir(path) { mkdirSync(path, { recursive: true }); }

function atomicWrite(path, data) {
  ensureDir(dirname(path));
  const temp = path + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, data, { mode: 0o600, flush: true });
  try { renameSync(temp, path); }
  catch (error) { try { unlinkSync(temp); } catch {} throw error; }
}

function writeJson(path, value) { atomicWrite(path, JSON.stringify(value)); }
function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw new Error('旧书资料损坏或无法读取。'); }
}

export function sourceDir(root, projectId, sourceId) { return safeChild(root, projectId, sourceId); }
export function stagingDir(root) { return join(root, '.staging'); }

export function stageSourceBytes(root, bytes, { fileName = '旧书.txt', originPath = '' } = {}) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length > MAX_SOURCE_BYTES) throw new Error('文本超过 8 MiB，无法导入。');
  const { text, encoding } = decodeSourceBytes(data);
  const normalized = text.replace(/^\ufeff/u, '');
  const parsed = parseSourceText(normalized);
  if (!parsed.ok) throw new Error(parsed.reason || '旧书文本无法解析。');
  const token = randomUUID();
  const dir = stagingDir(root);
  ensureDir(dir);
  atomicWrite(join(dir, token + '.bin'), Buffer.from(data));
  writeJson(join(dir, token + '.json'), { token, fileName: String(fileName || '旧书.txt').slice(0, 200), originPath: String(originPath || '').slice(0, 600),
    bytes: data.length, encoding, sha256: sha256(Buffer.from(data)), textSha: sha256(Buffer.from(normalized, 'utf8')), stagedAt: new Date().toISOString() });
  return { token, fileName: String(fileName || '旧书.txt').slice(0, 200), encoding, bytes: data.length, sha256: sha256(Buffer.from(data)),
    parserVersion: PARSER_VERSION, totalChapters: parsed.totalChapters, chapterCount: parsed.chapterCount, charCount: parsed.charCount,
    totalChars: parsed.totalChars, chapters: parsed.chapters, warnings: parsed.warnings };
}

export function stageSourceFile(root, filePath) {
  let data;
  try {
    const stat = lstatSync(filePath);
    if (!stat.isFile()) throw new Error('请选择 8 MiB 以内的 TXT 文本文件。');
    if (stat.size > MAX_SOURCE_BYTES) throw new Error('文本超过 8 MiB，无法导入。');
    data = readFileSync(filePath);
  } catch (error) { if (error.message?.includes('8 MiB') || error.message?.includes('TXT')) throw error; throw new Error('无法读取所选文件。'); }
  const base = filePath.split(/[\\/]/u).pop() || '旧书.txt';
  return stageSourceBytes(root, data, { fileName: base, originPath: filePath });
}

export function discardStaged(root, token) {
  if (typeof token !== 'string' || !/^[a-f0-9-]{36}$/u.test(token)) return;
  const dir = stagingDir(root);
  for (const suffix of ['.bin', '.json']) { try { unlinkSync(join(dir, token + suffix)); } catch {} }
}

export function commitStagedSource(root, { projectId, sourceId, token, chapters, expectedSha = '' }) {
  if (typeof token !== 'string' || !/^[a-f0-9-]{36}$/u.test(token)) throw new Error('待保存的导入文件已失效，请重新选择 TXT。');
  const dir = stagingDir(root);
  const meta = readJson(join(dir, token + '.json'));
  if (!meta) throw new Error('待保存的导入文件已失效，请重新选择 TXT。');
  if (expectedSha && meta.sha256 !== expectedSha) throw new Error('所选旧书的 SHA-256 与旧书记录不一致；如需换书，请先删除旧书副本和 AI 读书结果。');
  const raw = readFileSync(join(dir, token + '.bin'));
  const { text } = decodeSourceBytes(new Uint8Array(raw));
  const normalized = text.replace(/^\ufeff/u, '');
  const requested = chapters ? normalizeIndex(chapters, normalized) : parseSourceText(normalized).chapters;
  if (!requested) throw new Error('切章范围不连续或不完整，未保存。');
  const finalChapters = applyIndexOps(normalized, requested, []);
  const problem = validateChapterIndex(normalized, finalChapters);
  if (problem) throw new Error(problem);
  const effective = finalChapters.filter(item => !item.ignored);
  if (!effective.length) throw new Error('至少保留一章参与 AI 读书。');
  if (effective.length > 1000) throw new Error('参与 AI 读书的章节超过 1000 章上限，未保存。');
  const target = sourceDir(root, projectId, sourceId);
  ensureDir(target);
  atomicWrite(join(target, 'source.txt'), normalized);
  writeJson(join(target, 'chapters.json'), { parserVersion: PARSER_VERSION, textSha256: sha256(Buffer.from(normalized, 'utf8')), chapters: finalChapters, updatedAt: new Date().toISOString() });
  const ref = { fileName: meta.fileName, originPath: meta.originPath, sha256: meta.sha256, encoding: meta.encoding, bytes: meta.bytes, textSha256: sha256(Buffer.from(normalized, 'utf8')), importedAt: new Date().toISOString() };
  writeJson(join(target, 'source-ref.json'), ref);
  discardStaged(root, token);
  return sourceMeta(sourceId, ref, finalChapters, normalized.length);
}

function sourceMeta(sourceId, ref, chapters, totalChars) {
  const effective = chapters.filter(item => !item.ignored);
  return { source: {
    sourceId, fileName: ref.fileName, originPath: ref.originPath, sha256: ref.sha256, encoding: ref.encoding, bytes: ref.bytes,
    chapterCount: effective.length, indexCount: chapters.length, charCount: effective.reduce((sum, item) => sum + (item.words || 0), 0),
    totalChars, parserVersion: PARSER_VERSION, importedAt: ref.importedAt, copyState: 'stored',
  }, chapters };
}

export function updateSourceIndex(root, projectId, sourceId, chapters) {
  const dir = sourceDir(root, projectId, sourceId);
  const text = readSourceText(root, projectId, sourceId);
  if (text === null) throw new Error('旧书副本不在，无法修改章节结果；请先重新导入同一本旧书。');
  const requested = normalizeIndex(chapters, text);
  if (!requested) throw new Error('切章范围不连续或不完整，未保存。');
  const finalChapters = applyIndexOps(text, requested, []);
  const problem = validateChapterIndex(text, finalChapters);
  if (problem) throw new Error(problem);
  const effective = finalChapters.filter(item => !item.ignored);
  if (!effective.length) throw new Error('至少保留一章参与 AI 读书。');
  if (effective.length > 1000) throw new Error('参与 AI 读书的章节超过 1000 章上限，未保存。');
  const stored = readJson(join(dir, 'chapters.json')) ?? {};
  writeJson(join(dir, 'chapters.json'), { ...stored, parserVersion: PARSER_VERSION, textSha256: sha256(Buffer.from(text, 'utf8')), chapters: finalChapters, updatedAt: new Date().toISOString() });
  const ref = readJson(join(dir, 'source-ref.json'));
  return sourceMeta(sourceId, ref ?? {}, finalChapters, text.length);
}

export function readSourceIndex(root, projectId, sourceId) {
  const dir = sourceDir(root, projectId, sourceId);
  const stored = readJson(join(dir, 'chapters.json'));
  if (!stored || !Array.isArray(stored.chapters)) return null;
  return stored;
}

export function readSourceRef(root, projectId, sourceId) { return readJson(join(sourceDir(root, projectId, sourceId), 'source-ref.json')); }

export function readSourceText(root, projectId, sourceId) {
  const dir = sourceDir(root, projectId, sourceId);
  const stored = readJson(join(dir, 'chapters.json'));
  let text;
  try { text = readFileSync(join(dir, 'source.txt'), 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (stored?.textSha256 && sha256(Buffer.from(text, 'utf8')) !== stored.textSha256) return null;
  return text;
}

export function sourceStatus(root, projectId, sourceId) {
  const dir = safeChild(root, ...(typeof projectId === 'string' && typeof sourceId === 'string' ? [projectId, sourceId] : []));
  const ref = readSourceRef(root, projectId, sourceId);
  const text = readSourceText(root, projectId, sourceId);
  const index = readSourceIndex(root, projectId, sourceId);
  return { exists: Boolean(text && index), ref, verified: Boolean(text && index && ref && ref.textSha256 === sha256(Buffer.from(text, 'utf8'))), directory: dir };
}

export function readSourceRange(root, projectId, sourceId, start, end) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) throw new Error('读取范围无效。');
  const text = readSourceText(root, projectId, sourceId);
  if (text === null) throw new Error('旧书不在，请重新导入同一本旧书。');
  if (end > text.length) throw new Error('读取范围超出旧书长度。');
  return text.slice(start, end);
}

export function readSourceChapter(root, projectId, sourceId, chapterIndex) {
  const index = readSourceIndex(root, projectId, sourceId);
  const chapter = index?.chapters?.[chapterIndex];
  if (!chapter) throw new Error('章节索引无效。');
  const text = readSourceText(root, projectId, sourceId);
  if (text === null) throw new Error('旧书不在，请重新导入同一本旧书。');
  return { title: chapter.title, index: chapterIndex, ignored: Boolean(chapter.ignored), text: text.slice(chapter.start, chapter.end), words: chapter.words };
}

export function clearSourceData(root, projectId, sourceId, { keepRef = true } = {}) {
  const dir = sourceDir(root, projectId, sourceId);
  for (const name of ['source.txt', 'chapters.json', 'overlap.idx']) { try { unlinkSync(join(dir, name)); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
  try { rmSync(join(dir, 'analysis'), { recursive: true, force: true }); } catch {}
  if (keepRef) {
    const ref = readJson(join(dir, 'source-ref.json'));
    if (ref) writeJson(join(dir, 'source-ref.json'), { ...ref, clearedAt: new Date().toISOString() });
  }
  return true;
}

export function removeProjectData(root, projectId) {
  if (typeof projectId !== 'string' || !safeKey.test(projectId)) return false;
  const dir = join(root, projectId);
  if (!within(root, dir) || dir === root) return false;
  try { rmSync(dir, { recursive: true, force: true }); return true; } catch { return false; }
}

export function removeSourceData(root, projectId, sourceId) {
  const dir = sourceDir(root, projectId, sourceId);
  try { rmSync(dir, { recursive: true, force: true }); return true; } catch { return false; }
}

function cachePath(root, projectId, sourceId, key) {
  if (typeof key !== 'string' || !cacheKeyPattern.test(key)) throw new Error('AI 读书缓存标识无效。');
  return join(sourceDir(root, projectId, sourceId), 'analysis', key + '.json');
}

export function cacheGet(root, projectId, sourceId, key) {
  try { return readJson(cachePath(root, projectId, sourceId, key)); }
  catch { return null; }
}

export function cacheSet(root, projectId, sourceId, key, value) {
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text) > 8 * 1024 * 1024) throw new Error('AI 读书中间结果超过本机缓存上限。');
  writeJson(cachePath(root, projectId, sourceId, key), value);
  return true;
}

export function writeForbidden(root, projectId, sourceId, terms) {
  writeJson(join(sourceDir(root, projectId, sourceId), 'forbidden.json'), { version: 1, terms: Array.isArray(terms) ? terms.slice(0, 400).map(String) : [], at: new Date().toISOString() });
  return true;
}

export function readForbidden(root, projectId, sourceId) {
  const stored = readJson(join(sourceDir(root, projectId, sourceId), 'forbidden.json'));
  return Array.isArray(stored?.terms) ? stored.terms : [];
}

export function projectHasSidecar(root, projectId) {
  if (typeof projectId !== 'string' || !safeKey.test(projectId)) return false;
  return existsSync(join(root, projectId));
}
