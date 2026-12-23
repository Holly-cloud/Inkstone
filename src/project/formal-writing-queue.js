import { formalDisplayText } from './formal-copy.js';
import { failures, failureCode, failureError, failureText, isInvalidResponseFailure } from '../model-access/failures.js';
import { id } from '../chapters/chapter-model.js';
import { formalWritingInput, stageFormalDraft, applyFormalDraft, stageFormalExtractionAttempt, commitFormalExtraction, validateGeneratedBody, writingFingerprint, writingParts, proseRepairInput, applyProseRepair, PROSE_REPAIR_ROUNDS } from './formal-writing.js';

// 批量生成只处理未完成且无正文的章节；显式整章重写可把已完成章节生成新正文并自动应用，旧稿保存在版本历史。
const eligible = (chapter, rewrite) => chapter.imported?.locked !== true &&
  (rewrite || (chapter.state !== '已完成' && !chapter.body.trim()));

export function rangeBudget(book, startId, kind, count) {
  const start = book.chapters.findIndex(chapter => chapter.id === startId);
  const span = kind === 'all' ? book.chapters : start < 0 ? [] :
    kind === 'range' && Number.isSafeInteger(count) && count > 0 ? book.chapters.slice(start, start + count) :
    ['single', 'rewrite'].includes(kind) ? book.chapters.slice(start, start + 1) : [];
  const chapterIds = [], skippedIds = [];
  let estimated = 0, perChapterLimit = 0;
  for (const chapter of span) {
    if (!eligible(chapter, kind === 'rewrite')) {
      skippedIds.push(chapter.id);
      continue;
    }
    chapterIds.push(chapter.id);
    const parts = writingParts(chapter.goal);
    estimated += parts + 1;
    perChapterLimit = Math.max(perChapterLimit, (parts + 3) * 2);
  }
  return { chapterIds, skippedIds, estimated, perChapterLimit, callLimit: (estimated + 2 * chapterIds.length) * 2 };
}

// 传输类失败的消息已是带线路前缀的整句，再塞进失败文案会重复；只保留解析出的作者详情。
const errorDetail = error => error?.authorDetail ?? (error?.failureCode && failures[failureCode(error.failureCode)]?.[0] === 'transport' ? undefined : error?.message);
const retryable = error => ['rate-limit', 'local-timeout', 'upstream-timeout'].includes(error?.failureCode);
const TRANSIENT_RETRIES = 4;
const INVALID_RESPONSE_RETRIES = 2;
const BUDGET_SUFFIX = ' 本批调用额度已用完，请重新发起生成。';
const stale = 'stale';
const stopped = 'cancelled';
const activeRuns = new WeakSet();

function backoff(delay, signal) {
  if (signal?.aborted) return;
  return new Promise(resolve => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, delay);
    signal?.addEventListener('abort', done, { once: true });
  });
}

export async function runFormalWriting(book, batch, { signal, save, generate, extract, repair, onProgress, migrationGuard = null }) {
  const projectId = book.id, batchId = batch.id;
  const ownsBatch = () => book.id === projectId && batch.id === batchId && book.production.writingBatch === batch;
  if (!ownsBatch() || !['running', 'paused'].includes(batch.state) || activeRuns.has(batch)) return batch;
  activeRuns.add(batch);
  const checkpoint = async () => {
    await save();
    onProgress?.(batch);
  };
  const exhausted = () => batch.usedCalls >= batch.callLimit || batch.chapterUsed >= batch.perChapterLimit;
  // 非提取调用之后至少要留一次给事实与角色状态提取，避免正文已生成却因额度见底跳过提取。
  const hasExtractionReserve = () => batch.usedCalls + 1 < batch.callLimit && batch.chapterUsed + 1 < batch.perChapterLimit;
  const noMoreRuns = () => exhausted() || !hasExtractionReserve();
  const pause = async (code, detail, transportHint, diagnostic, { budget = false, conflict = null, reasonPrefix = '' } = {}) => {
    batch.state = 'paused';
    const nextCode = failureCode(code);
    if (nextCode === 'budget' && batch.failureCode && batch.failureCode !== 'budget') {
      if (!String(batch.reason ?? '').includes('本批调用额度已用完')) batch.reason = String(batch.reason ?? failureText(batch.failureCode, 'writing')).replace(/。?$/u, '。') + BUDGET_SUFFIX;
    } else {
      batch.failureCode = nextCode;
      batch.reason = reasonPrefix + failureText(nextCode, 'writing', detail, transportHint) +
        (nextCode !== 'budget' && (budget || noMoreRuns()) ? BUDGET_SUFFIX : '');
      if (detail) batch.authorDetail = detail; else delete batch.authorDetail;
      if (conflict) batch.conflict = conflict; else delete batch.conflict;
      if (transportHint) batch.transportHint = transportHint; else delete batch.transportHint;
      if (diagnostic) batch.diagnostic = diagnostic; else delete batch.diagnostic;
    }
    delete batch.repair;
    delete batch.attempt;
    await checkpoint();
    return batch;
  };
  const planMatches = () => {
    const p = book.production;
    return ['ready', 'writing'].includes(p.phase) && p.plan?.status === 'confirmed' &&
      p.plan.planVersion === p.planVersion && p.planVersion === batch.planVersion;
  };
  // Ignore an old response if the batch, target cursor, or attempt was replaced.
  const ownsAttempt = (cursor, attempt) => ownsBatch() && batch.state === 'running' && batch.cursor === cursor &&
    batch.attempt?.id === attempt.id && batch.attempt.fingerprint === attempt.fingerprint &&
    batch.attempt.revision === attempt.revision && batch.attempt.used === attempt.used;
  const ownsRepair = (cursor, item) => ownsBatch() && batch.state === 'running' && batch.cursor === cursor &&
    batch.repair?.id === item.id && batch.repair.fingerprint === item.fingerprint &&
    batch.repair.revision === item.revision && batch.repair.used === item.used;
  try {
    batch.state = 'running';
    let retries = 0, invalidRetries = 0;
    while (ownsBatch() && batch.state === 'running' && batch.cursor < batch.chapterIds.length) {
      if (signal?.aborted) return await pause(stopped);
      if (!planMatches() || (batch.rewrite && batch.chapterIds.length !== 1)) return await pause(stale);
      const cursor = batch.cursor;
      const chapter = book.chapters.find(item => item.id === batch.chapterIds[cursor]);
      const validTarget = () => chapter && chapter.planVersion === batch.planVersion &&
        book.chapters.find(item => item.id === batch.chapterIds[cursor]) === chapter && eligible(chapter, batch.rewrite);
      if (!validTarget()) return await pause(stale);
      const existingBody = chapter.body;
      let input, fingerprint, chapterFingerprint;
      try {
        input = formalWritingInput(book, chapter, batch);
        fingerprint = writingFingerprint(input);
        const base = batch.parts.length ? formalWritingInput(book, chapter, { ...batch, parts: [] }) : input;
        chapterFingerprint = writingFingerprint({ base, revision: chapter.version, body: existingBody });
      } catch (error) {
        return await pause(error?.failureCode, errorDetail(error), error?.transportHint, error?.diagnostic, { conflict: error?.handoffConflict ?? null });
      }
      if ((batch.chapterFingerprint !== undefined && batch.chapterFingerprint !== chapterFingerprint) ||
          input.part !== batch.parts.length + 1 || !Number.isSafeInteger(input.parts) || input.parts < input.part) return await pause(stale);

      if (!hasExtractionReserve()) return await pause('budget');
      batch.chapterFingerprint = chapterFingerprint;
      delete batch.reason;
      delete batch.failureCode;
      delete batch.authorDetail;
      delete batch.conflict;
      delete batch.transportHint;
      delete batch.diagnostic;
      batch.chapterUsed += 1;
      const attempt = { id: id(), fingerprint, revision: chapter.version, used: ++batch.usedCalls };
      batch.attempt = { ...attempt };
      await checkpoint();

      const stillMatches = () => {
        if (!planMatches() || !validTarget() || chapter.version !== attempt.revision ||
            chapter.body !== existingBody || batch.usedCalls !== attempt.used) return false;
        try { return writingFingerprint(formalWritingInput(book, chapter, batch)) === attempt.fingerprint; }
        catch { return false; }
      };
      if (!ownsAttempt(cursor, attempt)) return batch;
      if (signal?.aborted) return await pause(stopped);
      if (!stillMatches()) return await pause(stale);
      let result, failure;
      try { result = await generate({ projectId, batchId, attemptId: attempt.id }, signal); }
      catch (error) { failure = { error }; }
      if (!ownsAttempt(cursor, attempt)) return batch;
      if (signal?.aborted) return await pause(stopped);
      if (!stillMatches()) return await pause(stale);

      if (failure) {
        const { error } = failure;
        if (error?.fallbackAttempted) return await pause(error?.failureCode, errorDetail(error), error?.transportHint, error?.diagnostic);
        if (isInvalidResponseFailure(error)) {
          if (invalidRetries >= INVALID_RESPONSE_RETRIES) {
            const detail = [errorDetail(error), '已自动重试 ' + INVALID_RESPONSE_RETRIES + ' 次仍失败。'].filter(Boolean).join('；');
            return await pause(error?.failureCode, detail, error?.transportHint, error?.diagnostic);
          }
          if (!hasExtractionReserve()) return await pause(error?.failureCode, errorDetail(error), error?.transportHint, error?.diagnostic, { budget: true });
          invalidRetries += 1;
          await backoff(150, signal);
          if (!ownsAttempt(cursor, attempt)) return batch;
          if (!stillMatches()) return await pause(stale);
          continue;
        }
        if (!retryable(error) || retries >= TRANSIENT_RETRIES) return await pause(error?.failureCode, errorDetail(error), error?.transportHint, error?.diagnostic);
        if (!hasExtractionReserve()) return await pause(error?.failureCode, errorDetail(error), error?.transportHint, error?.diagnostic, { budget: true });
        await backoff(150 * 2 ** retries++, signal);
        if (!ownsAttempt(cursor, attempt)) return batch;
        if (!stillMatches()) return await pause(stale);
        continue;
      }
      if (typeof result?.report === 'string' && result.report.trim()) return await pause('author-review', formalDisplayText(book)(result.report.trim().slice(0, 2000)));
      const text = typeof result?.text === 'string' && result.text.trim();
      if (!text) return await pause('structure');
      if (input.part === input.parts) {
        try {
          let body = [...batch.parts, text].join('\n\n');
          const unchanged = () => planMatches() && validTarget() && chapter.version === attempt.revision &&
            chapter.body === existingBody &&
            (() => { try { return writingFingerprint(formalWritingInput(book, chapter, batch)) === attempt.fingerprint; } catch { return false; } })();
          let repairRounds = 0;
          for (;;) {
            try { validateGeneratedBody(book, chapter, body, migrationGuard); break; }
            catch (error) {
              if (error?.migrationFindings?.length) { batch.parts = []; throw error; }
              if (!error?.proseFindings?.length || repairRounds >= PROSE_REPAIR_ROUNDS || !repair) throw error;
              if (signal?.aborted) return await pause(stopped);
              if (!unchanged()) return await pause(stale);
              if (!hasExtractionReserve()) return await pause(error?.failureCode, errorDetail(error), error?.transportHint, error?.diagnostic, { budget: true });
              repairRounds += 1;
              const repairFingerprint = writingFingerprint(proseRepairInput(book, chapter, body, repairRounds));
              const item = { id: id(), round: repairRounds, revision: chapter.version, fingerprint: repairFingerprint, body, used: ++batch.usedCalls };
              batch.chapterUsed += 1;
              batch.repair = { ...item };
              await checkpoint();
              if (!ownsRepair(cursor, item)) return batch;
              if (signal?.aborted) return await pause(stopped);
              if (!unchanged() || batch.usedCalls !== item.used) return await pause(stale);
              let result, repairFailure;
              try { result = await repair({ projectId, batchId, attemptId: item.id }, signal); }
              catch (repairError) { repairFailure = { error: repairError }; }
              if (!ownsRepair(cursor, item)) return batch;
              if (signal?.aborted) return await pause(stopped);
              if (!unchanged() || batch.usedCalls !== item.used) return await pause(stale);
              if (repairFailure) throw repairFailure.error;
              body = applyProseRepair(body, result, book, chapter);
              delete batch.repair;
            }
          }
          if (!unchanged()) return await pause(stale);
          // 生成完成后的自动校验与自动应用：不通过按本次生成失败处理，旧正文保持不变。
          const draft = stageFormalDraft(book, chapter, batch, body, input.inputs, migrationGuard);
          applyFormalDraft(book, chapter, draft, { guard: migrationGuard });
        }
        catch (error) {
          if (!ownsBatch()) throw error;
          const code = signal?.aborted ? stopped : error?.failureCode;
          if (error?.migrationFindings?.length) batch.parts = [];
          return await pause(code, code === stopped ? undefined : errorDetail(error), error?.transportHint, error?.diagnostic);
        }
        retries = 0;
        invalidRetries = 0;
        // 正文已自动应用；接着自动提取事实与角色状态，成功或失败都推进批次，不回到待审状态。
        let extractionError = null;
        if (typeof extract === 'function' && batch.usedCalls < batch.callLimit && batch.chapterUsed < batch.perChapterLimit) {
          let extAttempt = null;
          try {
            if (signal?.aborted) throw failureError('cancelled');
            extAttempt = stageFormalExtractionAttempt(book, chapter);
            chapter.handoffAttempt = extAttempt;
            batch.usedCalls += 1;
            batch.chapterUsed += 1;
            await checkpoint();
            const result = await extract({ projectId, chapterId: chapter.id, attemptId: extAttempt.id }, signal);
            if (signal?.aborted) throw failureError('cancelled');
            if (!ownsBatch()) throw failureError('stale');
            commitFormalExtraction(book, chapter, extAttempt, result);
          } catch (error) {
            if (chapter.handoffAttempt === extAttempt) delete chapter.handoffAttempt;
            extractionError = error;
          }
        }
        batch.cursor += 1;
        batch.chapterUsed = 0;
        batch.parts = [];
        for (const key of ['attempt', 'extraction', 'repair', 'chapterFingerprint', 'failureCode', 'authorDetail', 'conflict', 'transportHint', 'diagnostic', 'reason']) delete batch[key];
        if (extractionError) {
          if (!ownsBatch()) return batch;
          const code = signal?.aborted ? stopped : (extractionError?.failureCode || 'operation');
          const detail = code === stopped ? '' : (extractionError?.authorDetail ?? extractionError?.message ?? '');
          const prefix = code === stopped ? '' : '正文已自动写入，但提取事实与角色状态未完成：';
          if (batch.cursor >= batch.chapterIds.length) {
            batch.state = 'done';
            batch.reason = prefix + failureText(code, 'handoff', detail, extractionError?.transportHint);
            await checkpoint();
            return batch;
          }
          return await pause(code, detail || undefined, extractionError?.transportHint, extractionError?.diagnostic, { reasonPrefix: prefix });
        }
        await checkpoint();
        continue;
      } else {
        batch.parts.push(text);
      }
      delete batch.attempt;
      delete batch.repair;
      retries = 0;
      invalidRetries = 0;
      await checkpoint();
    }
    if (ownsBatch() && batch.state === 'running' && batch.cursor >= batch.chapterIds.length) {
      batch.state = 'done';
      batch.parts = [];
      batch.chapterUsed = 0;
      for (const key of ['attempt', 'extraction', 'repair', 'chapterFingerprint', 'failureCode', 'authorDetail', 'conflict', 'transportHint', 'diagnostic', 'reason']) delete batch[key];
      await checkpoint();
    }
    return batch;
  } finally {
    activeRuns.delete(batch);
  }
}
