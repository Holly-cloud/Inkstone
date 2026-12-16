import { formalDisplayText } from './formal-copy.js';
import { failureCode, failureError, failureText, isInvalidResponseFailure } from '../model-access/failures.js';
import { id } from '../chapters/chapter-model.js';
import { formalWritingInput, formalHandoffInput, stageHandoff, applyFormalHandoff, validateGeneratedBody, writeFormalBody, writingFingerprint, writingParts, proseRepairInput, applyProseRepair, PROSE_REPAIR_ROUNDS } from './formal-writing.js';

const eligible = (chapter, rewrite) => chapter.state !== '已完成' &&
  (rewrite || !chapter.body.trim());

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
    perChapterLimit = Math.max(perChapterLimit, parts + 3);
  }
  return { chapterIds, skippedIds, estimated, perChapterLimit, callLimit: estimated + 2 * chapterIds.length };
}

const retryable = error => ['rate-limit', 'local-timeout', 'upstream-timeout'].includes(error?.failureCode);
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

export async function runFormalWriting(book, batch, { signal, save, generate, extract, repair, onProgress }) {
  const projectId = book.id, batchId = batch.id;
  const ownsBatch = () => book.id === projectId && batch.id === batchId && book.production.writingBatch === batch;
  if (!ownsBatch() || !['running', 'paused'].includes(batch.state) || activeRuns.has(batch)) return batch;
  activeRuns.add(batch);
  const checkpoint = async () => {
    await save();
    onProgress?.(batch);
  };
  const exhausted = () => batch.usedCalls >= batch.callLimit || batch.chapterUsed >= batch.perChapterLimit;
  const pause = async (code, detail, transportHint, diagnostic) => {
    batch.state = 'paused';
    batch.failureCode = failureCode(code);
    batch.reason = failureText(batch.failureCode, 'writing', detail, transportHint) +
      (batch.failureCode !== 'budget' && exhausted() ? ' 本批调用额度已用完，请先收口本批，再重新发起生成。' : '');
    if (transportHint) batch.transportHint = transportHint; else delete batch.transportHint;
    if (diagnostic) batch.diagnostic = diagnostic; else delete batch.diagnostic;
    delete batch.attempt;
    delete batch.extraction;
    delete batch.repair;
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
      const existingDraft = chapter.pendingDraft;
      const existingDraftBody = existingDraft?.body;
      const existingBody = chapter.body;
      let input, fingerprint, chapterFingerprint;
      try {
        input = formalWritingInput(book, chapter, batch);
        fingerprint = writingFingerprint(input);
        const base = batch.parts.length ? formalWritingInput(book, chapter, { ...batch, parts: [] }) : input;
        chapterFingerprint = writingFingerprint({ base, revision: chapter.version, body: existingBody, draft: existingDraft });
      } catch (error) {
        return await pause(error?.failureCode);
      }
      if ((batch.chapterFingerprint !== undefined && batch.chapterFingerprint !== chapterFingerprint) ||
          input.part !== batch.parts.length + 1 || !Number.isSafeInteger(input.parts) || input.parts < input.part) return await pause(stale);
      if (batch.usedCalls >= batch.callLimit || batch.chapterUsed >= batch.perChapterLimit) return await pause('budget');
      batch.chapterFingerprint = chapterFingerprint;
      delete batch.reason;
      delete batch.failureCode;
      delete batch.transportHint;
      delete batch.diagnostic;
      batch.chapterUsed += 1;
      const attempt = { id: id(), fingerprint, revision: chapter.version, used: ++batch.usedCalls };
      batch.attempt = { ...attempt };
      await checkpoint();

      const stillMatches = () => {
        if (!planMatches() || !validTarget() || chapter.version !== attempt.revision || chapter.pendingDraft !== existingDraft ||
            chapter.pendingDraft?.body !== existingDraftBody || chapter.body !== existingBody || batch.usedCalls !== attempt.used) return false;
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
        if (isInvalidResponseFailure(error)) {
          if (invalidRetries >= 1) {
            const detail = [error?.authorDetail, '已自动重试 1 次仍失败。'].filter(Boolean).join('；');
            return await pause(error?.failureCode, detail, error?.transportHint, error?.diagnostic);
          }
          if (batch.usedCalls >= batch.callLimit || batch.chapterUsed >= batch.perChapterLimit) return await pause('budget');
          invalidRetries += 1;
          await backoff(150, signal);
          if (!ownsAttempt(cursor, attempt)) return batch;
          if (!stillMatches()) return await pause(stale);
          continue;
        }
        if (!retryable(error) || retries >= 2) return await pause(error?.failureCode, error?.authorDetail, error?.transportHint, error?.diagnostic);
        if (batch.usedCalls >= batch.callLimit || batch.chapterUsed >= batch.perChapterLimit) return await pause('budget');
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
            chapter.pendingDraft === existingDraft && chapter.pendingDraft?.body === existingDraftBody && chapter.body === existingBody &&
            (() => { try { return writingFingerprint(formalWritingInput(book, chapter, batch)) === attempt.fingerprint; } catch { return false; } })();
          let repairRounds = 0;
          for (;;) {
            try { validateGeneratedBody(book, chapter, body); break; }
            catch (error) {
              if (!error?.proseFindings?.length || repairRounds >= PROSE_REPAIR_ROUNDS || !repair) throw error;
              if (signal?.aborted) return await pause(stopped);
              if (!unchanged()) return await pause(stale);
              if (batch.usedCalls >= batch.callLimit || batch.chapterUsed >= batch.perChapterLimit) throw failureError('budget');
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
              body = applyProseRepair(body, result);
              delete batch.repair;
            }
          }
          if (batch.usedCalls >= batch.callLimit || batch.chapterUsed >= batch.perChapterLimit) throw failureError('budget');
          const fingerprint = writingFingerprint(formalHandoffInput(book, chapter, body));
          batch.chapterUsed++;
          const extraction = { id: id(), fingerprint, body, revision: chapter.version, used: ++batch.usedCalls };
          batch.extraction = extraction;
          await checkpoint();
          if (signal?.aborted) return await pause(stopped);
          const result = await extract({ projectId, chapterId: chapter.id, attemptId: extraction.id }, signal);
          if (!ownsAttempt(cursor, attempt) || batch.extraction !== extraction) return batch;
          if (signal?.aborted) return await pause(stopped);
          if (!planMatches() || !validTarget() || chapter.version !== attempt.revision || chapter.body !== existingBody || batch.usedCalls !== extraction.used || writingFingerprint(formalWritingInput(book, chapter, batch)) !== attempt.fingerprint || writingFingerprint(formalHandoffInput(book, chapter, body)) !== fingerprint) return await pause(stale);
          const review = stageHandoff(book, chapter, result, body);
          writeFormalBody(book, chapter, body, input.inputs);
          applyFormalHandoff(book, chapter, review);
          delete batch.extraction;
        }
        catch (error) { if (!ownsBatch()) throw error; const code = signal?.aborted ? stopped : error?.failureCode; return await pause(code, code === stopped ? undefined : error?.authorDetail, error?.transportHint, error?.diagnostic); }
        batch.cursor += 1;
        batch.chapterUsed = 0;
        batch.parts = [];
        delete batch.chapterFingerprint;
        if (batch.cursor === batch.chapterIds.length) batch.state = 'done';
      } else {
        batch.parts.push(text);
      }
      delete batch.attempt;
      delete batch.repair;
      retries = 0;
      invalidRetries = 0;
      await checkpoint();
    }
    return batch;
  } finally {
    activeRuns.delete(batch);
  }
}
