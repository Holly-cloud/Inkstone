// 主进程保存入口差异保护：AI 任务运行期间放行自身检查点保存，拒绝绕过界面的筹备改动。
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const has = (set, ...keys) => keys.some((key) => set.has(key));

function outgoingKinds(prev) {
  const kinds = new Set(), p = prev?.production ?? {};
  if (p.writingBatch?.state === 'running') kinds.add('writing');
  if (p.preparation?.state === 'running') kinds.add('prepare');
  if (p.append?.running === true) kinds.add('append');
  if (p.importedHandoff?.state === 'running') kinds.add('handoff');
  if (prev?.migration?.analysis?.state === 'running') kinds.add('migration-analysis');
  if (prev?.migration?.mappingRunning === true) kinds.add('migration-map');
  return kinds;
}

function pendingPlanCheckpointOnly(prevPending, nextPending) {
  if (!prevPending) return true;
  if (!nextPending) return true;
  if (!same(prevPending.id, nextPending.id) && !same(prevPending.basePlanVersion, nextPending.basePlanVersion)) return false;
  for (const kind of ['story', 'world', 'timeline', 'volumes', 'segments']) {
    if (prevPending[kind] !== undefined && !same(prevPending[kind], nextPending[kind])) return false;
  }
  if (Array.isArray(prevPending.outlines)) {
    if (!Array.isArray(nextPending.outlines) || nextPending.outlines.length < prevPending.outlines.length) return false;
    for (let i = 0; i < prevPending.outlines.length; i++) if (!same(prevPending.outlines[i], nextPending.outlines[i])) return false;
  } else if (prevPending.outlines !== undefined && !same(prevPending.outlines, nextPending.outlines)) return false;
  return true;
}

const chapterPlanFields = chapter => ({ planVersion: chapter?.planVersion, title: chapter?.title, beat: chapter?.beat, writingBrief: chapter?.writingBrief, planMeta: chapter?.planMeta, segmentId: chapter?.segmentId, povId: chapter?.povId, referenceIds: chapter?.referenceIds });

export function preparationSaveViolation(previousDb, nextDb, activeKindsByBook = {}) {
  for (const next of nextDb?.projects ?? []) {
    const prev = previousDb?.projects?.find((item) => item.id === next.id);
    if (!prev) continue;
    const kinds = outgoingKinds(prev);
    for (const kind of activeKindsByBook?.[next.id] ?? []) kinds.add(kind);
    if (!kinds.size) continue;
    const prevP = prev.production ?? {}, nextP = next.production ?? {};
    if (['title', 'genre', 'intro', 'guide', 'premise'].some((key) => !same(prev[key], next[key]))) return 'AI 正在生成或改写，本批结束前不能改动作品信息。';
    if (!same(prev.entries, next.entries) || !same(prev.relations, next.relations) || !same(prev.threads, next.threads)) {
      if (!has(kinds, 'prepare', 'append')) return 'AI 正在生成或改写，本批结束前不能改动故事资料或伏笔。';
    }
    if (!same(prevP.pendingPlan, nextP.pendingPlan)) {
      if (!kinds.has('prepare')) return 'AI 正在生成或改写，本批结束前不能改动筹备内容。';
      if (!pendingPlanCheckpointOnly(prevP.pendingPlan, nextP.pendingPlan)) return 'AI 正在生成或改写，本批结束前不能编辑筹备内容。';
    }
    if (!same(prevP.plan, nextP.plan) || !same(prevP.planVersion, nextP.planVersion) || !same(prevP.previousPlans, nextP.previousPlans) || !same(prevP.phase, nextP.phase)) {
      if (!has(kinds, 'prepare', 'append')) return 'AI 正在生成或改写，本批结束前不能改动写作计划。';
    }
    const prevChapters = prev.chapters ?? [], nextChapters = next.chapters ?? [];
    if (prevChapters.length !== nextChapters.length && !kinds.has('append')) return 'AI 正在生成或改写，本批结束前不能改动章节。';
    for (const chapter of prevChapters) {
      const after = nextChapters.find((item) => item.id === chapter.id);
      if (after && !same(chapterPlanFields(chapter), chapterPlanFields(after)) && !has(kinds, 'prepare', 'append')) return 'AI 正在生成或改写，本批结束前不能改动每章写作安排。';
    }
    const prevM = prev.migration ?? {}, nextM = next.migration ?? {};
    if (!same(prevM.profile, nextM.profile) && !kinds.has('migration-analysis')) return 'AI 读书正在进行，暂时不能改动旧书结构。';
    if (!same(prevM.confirmedMapping, nextM.confirmedMapping) || !same(prevM.settingsSeed, nextM.settingsSeed)) return 'AI 正在生成或改写，本批结束前不能改动新书设定。';
    if (!same(prevM.mapping, nextM.mapping) && !kinds.has('migration-map')) return 'AI 正在生成或改写，本批结束前不能改动新书设定。';
    if (!same(prevM.analysis, nextM.analysis) && !has(kinds, 'migration-analysis', 'migration-map')) return 'AI 正在生成或改写，本批结束前不能改动 AI 读书进度。';
  }
  return '';
}
