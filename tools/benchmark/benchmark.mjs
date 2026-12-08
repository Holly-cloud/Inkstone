import { randomInt, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { runModel } from '../../src/model-access/service.mjs';
import { benchmarkInput, casesFromMarkdown, reviewerContext } from './benchmark-fixtures.mjs';
import { countWords } from '../../src/chapters/chapter-model.js';
import { lineFor, packyModelConfig } from '../../src/model-access/routes.js';

function shuffled(items) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    const other = randomInt(index + 1);
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

async function readJson(path) { return JSON.parse(await readFile(path, 'utf8')); }
async function saveJson(path, value) { await writeFile(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' }); }

async function prepare(options) {
  const cases = casesFromMarkdown(await readFile(new URL('./continuity-benchmark.md', import.meta.url), 'utf8'));
  const ids = options.cases ? [...new Set(options.cases.split(',').map((item) => item.trim()))] : cases.slice(0, 29).map((item) => item.id);
  if (ids.some((key) => !cases.some((item) => item.id === key) || key === '30')) throw new Error('批量用例编号为 01–29。用例 30 请按说明手动执行。');
  const repeats = Number(options.repeats ?? 3);
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 5) throw new Error('每组重复次数须为 1–5。');
  const key = process.env.WRITING_BENCHMARK_API_KEY?.trim();
  if (options.live && !key) throw new Error('真实评测需要 WRITING_BENCHMARK_API_KEY；未发送请求。');

  const root = resolve('benchmark-output');
  await mkdir(root, { recursive: true });
  const folder = await mkdtemp(join(root, options.live ? 'live-' : 'dry-run-'));
  const privateFolder = join(folder, 'operator-only');
  const reviewerFolder = join(folder, 'send-to-reviewers');
  await Promise.all([mkdir(privateFolder), mkdir(reviewerFolder)]);
  const createdAt = new Date().toISOString();
  const mode = options.live ? 'live' : 'dry-run';
  const manifest = { createdAt, mode, repeats, versions: { baseline: '0.3.0', candidate: '0.3.1' }, requests: [] };
  const selected = cases.filter((test) => ids.includes(test.id));
  const drafts = [];
  let attempt = 0;
  const total = ids.length * repeats * 2;
  console.log(`${mode === 'live' ? '真实模型' : '离线占位'}：${total} 个样本 → ${folder}`);

  for (const item of shuffled(selected)) {
    const config = packyModelConfig(lineFor(item.task), key);
    for (let repeat = 1; repeat <= repeats; repeat++) {
      const voiceOrder = item.task === 'dialogue' ? shuffled(['周渡', '许澄']) : null;
      for (const variant of shuffled(['baseline', 'candidate'])) {
        const id = randomUUID();
        const input = benchmarkInput(item, variant, voiceOrder);
        const startedAt = new Date().toISOString();
        const started = performance.now();
        const record = { id, caseId: item.id, repeat, variant, task: item.task, model: config.model, protocol: config.protocol, startedAt, input, ...(voiceOrder ? { voiceOrder } : {}) };
        try {
          const text = options.live ? await runModel(config, item.task, input)
            : '这是离线流程验证占位稿，不是模型输出，不能用于质量评分。';
          drafts.push({ id, caseId: item.id, prompt: item.prompt, criterion: item.criterion, text });
          record.status = 'ok';
          record.words = countWords(text);
        } catch (error) {
          record.status = 'error';
          record.error = error.message;
        }
        record.elapsedMs = Math.round(performance.now() - started);
        manifest.requests.push(record);
        attempt++;
        console.log(`[${attempt}/${total}] 用例 ${item.id} ${record.status}`);
      }
    }
  }
  const failed = manifest.requests.filter((item) => item.status !== 'ok').length;
  const ordered = shuffled(drafts);
  await saveJson(join(reviewerFolder, 'drafts.json'), { mode, drafts: ordered });
  await saveJson(join(reviewerFolder, 'reference.json'), Object.fromEntries(selected.map((test) => [test.id, reviewerContext(test)])));
  await saveJson(join(reviewerFolder, 'scores-template.json'), ordered.map(({ id }) => ({ id, characterErrors: null, logicErrors: null, taskMet: null, voiceA: null, evidence: '' })));
  await saveJson(join(privateFolder, 'manifest.json'), manifest);
  console.log(`完成：${drafts.length}/${total} 份稿件，${failed} 次失败。仅分发 send-to-reviewers。`);
  if (failed) process.exitCode = 1;
}

async function score(options) {
  if (!options.manifest || !options.scores) throw new Error('汇总需要 --manifest 和 --scores。');
  const manifest = await readJson(options.manifest);
  if (manifest.mode !== 'live') throw new Error('离线占位稿不允许出具质量结果。');
  const submitted = await readJson(options.scores);
  if (!Array.isArray(submitted)) throw new Error('评分文件不是列表。');
  const byId = new Map(submitted.map((item) => [item.id, item]));
  const good = manifest.requests.filter((item) => item.status === 'ok');
  if (byId.size !== submitted.length || byId.size !== good.length || good.some((item) => !byId.has(item.id))) throw new Error('评分须覆盖全部成功稿件，每份仅一条。');
  for (const item of good) {
    const review = byId.get(item.id);
    const errors = [review.characterErrors, review.logicErrors];
    const invalidVoice = item.voiceOrder ? ![null, '无法辨认', '周渡', '许澄'].includes(review.voiceA) || (review.voiceA === null && review.taskMet)
      : item.task === 'dialogue' ? typeof review.voiceIdentified !== 'boolean' : (review.voiceA ?? review.voiceIdentified ?? null) !== null;
    if (errors.some((number) => !Number.isSafeInteger(number) || number < 0) || typeof review.taskMet !== 'boolean' ||
      invalidVoice || ((errors.some(Boolean) || (item.voiceOrder && review.voiceA === null)) && !(typeof review.evidence === 'string' && review.evidence.trim()))) throw new Error(`稿件 ${item.id} 的评分或证据不完整。`);
  }
  const pairs = new Map();
  for (const item of good) {
    const pairId = `${item.caseId}:${item.repeat}`;
    if (!pairs.has(pairId)) pairs.set(pairId, []);
    pairs.get(pairId).push(item);
  }
  const completePairs = [...pairs.values()].filter((pair) => pair.length === 2 && new Set(pair.map(({ variant }) => variant)).size === 2);
  const complete = completePairs.flat();
  const voicePairs = completePairs.filter((pair) => pair.every((item) => item.task === 'dialogue' && (!item.voiceOrder || byId.get(item.id).voiceA !== null))).flat();
  const stats = (variant) => {
    const works = complete.filter((item) => item.variant === variant);
    const words = works.reduce((sum, item) => sum + item.words, 0);
    const issues = (key) => works.reduce((sum, item) => sum + byId.get(item.id)[key], 0);
    const rate = (key) => words ? issues(key) / words * 10000 : null;
    const dialogue = voicePairs.filter((item) => item.variant === variant);
    return { drafts: works.length, words, characterErrorsPer10k: rate('characterErrors'), logicErrorsPer10k: rate('logicErrors'),
      totalErrorsPer10k: words ? (issues('characterErrors') + issues('logicErrors')) / words * 10000 : null,
      taskCompletion: works.length ? works.filter((item) => byId.get(item.id).taskMet).length / works.length : null,
      voiceRecognition: dialogue.length ? dialogue.filter((item) => item.voiceOrder ? byId.get(item.id).voiceA === item.voiceOrder[0] : byId.get(item.id).voiceIdentified).length / dialogue.length : null,
      usableVoiceDrafts: dialogue.length, totalDialogueDrafts: works.filter((item) => item.task === 'dialogue').length,
      failed: manifest.requests.filter((item) => item.variant === variant && item.status !== 'ok').length };
  };
  const baseline = stats('baseline');
  const candidate = stats('candidate');
  console.log(JSON.stringify({ matchedPairs: complete.length / 2, excludedPairs: manifest.requests.length / 2 - complete.length / 2,
    baseline, candidate, relativeReduction: baseline.totalErrorsPer10k ? 1 - candidate.totalErrorsPer10k / baseline.totalErrorsPer10k : null }, null, 2));
}

try {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'score') await score(parseArgs({ args, options: { manifest: { type: 'string' }, scores: { type: 'string' } } }).values);
  else if (command === 'prepare' || command === undefined) await prepare(parseArgs({ args, options: { live: { type: 'boolean' }, cases: { type: 'string' }, repeats: { type: 'string' } } }).values);
  else throw new Error('用法：benchmark prepare [--live --cases 01,24 --repeats 1] 或 benchmark score --manifest FILE --scores FILE');
} catch (error) { console.error(error.message); process.exitCode = 1; }
