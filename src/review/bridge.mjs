import { blockPlaceholder, placeholderNotice } from '../project/legacy-placeholder.js';
// 审阅模块与纸间工作区之间的适配层：纸间侧唯一认识审阅引擎的入口。
//
// 职责边界：
//   review/core   纯逻辑（段落 id、批注与指纹、stale 判定、修订输入、提案校验、diff、状态机），不认识纸间。
//   review/bridge 本文件：纸间作品/章节 ↔ 引擎状态 的映射、段落派生、正文写回、provider 装配。
//   app.js        界面：只调用本文件暴露的函数，不直接碰引擎。
import { Engine } from './core/engine.mjs';
import { fingerprint, nextId } from './core/ids.mjs';
import { splitParagraphs } from './core/text.mjs';
import { registerProvider } from './core/provider.mjs';
import { sceneBrief } from '../story-library/continuity.js';
import { protectedSecrets } from '../foreshadowing/thread-context.js';
import { replaceChapterBody } from '../manuscript/change-log.js';
import { formalCanDraft, isFormal } from '../project/formal-production.js';
import { refreshWritingChecks, validateFormalText } from '../project/formal-writing.js';
import { writeBody } from '../chapters/chapter-model.js';
import { ZhijianRevisionProvider } from './zhijian-provider.mjs';
import { rulesPromptInput } from '../writing-rules/bridge.mjs';

registerProvider('zhijian', new ZhijianRevisionProvider());

export const DEFAULT_PROVIDER = 'zhijian';
const runtimeProviderAllowed = id => id === DEFAULT_PROVIDER || !blockPlaceholder(true);
export const PARAGRAPH_SEPARATOR = '\n\n';

/** 这一轮界面会用到的引擎操作；其余（导入章节、快照、段落锁定）没有入口，不开放。 */
const OPS = new Set([
  'createAnnotation',
  'updateAnnotation',
  'setAnnotationStatus',
  'relocateAnnotation',
  'generateProposal',
  'acceptChange',
  'rejectChange',
  'acceptAll',
  'undoRevision',
  'setProvider'
]);

function projectOf(db) {
  const project = db.projects.find((item) => item.id === db.projectId);
  if (!project) throw new Error('没有可审阅的作品。');
  return project;
}

function chapterOf(project, chapterId) {
  const chapter = project.chapters.find((item) => item.id === chapterId);
  if (!chapter) throw new Error('章节不存在。');
  return chapter;
}

/** 取出并补齐作品上的审阅容器：批注、提案、修订记录、快照、计数器、provider 设置。 */
export function reviewOf(project) {
  if (!project.review || typeof project.review !== 'object') {
    project.review = { version: 1, counters: {}, annotations: [], proposals: [], revisions: [], snapshots: [], settings: {} };
  }
  const review = project.review;
  for (const key of ['annotations', 'proposals', 'revisions', 'snapshots']) {
    if (!Array.isArray(review[key])) review[key] = [];
  }
  if (!review.counters || typeof review.counters !== 'object') review.counters = {};
  if (!review.settings || typeof review.settings !== 'object') review.settings = {};
  if (typeof review.settings.provider !== 'string') review.settings.provider = DEFAULT_PROVIDER;
  return review;
}

const MAX_ALIGN_CELLS = 4_000_000;

/**
 * 新旧段落文本的对齐结果：每段新文本对应哪一段旧文本（null 表示新插入）。
 * 文本没变的段落原样对应；一段删除紧跟一段插入视为「改写」，仍对应被改写的那一段；
 * 多出来的插入是新增，多出来的删除是消失。
 */
function alignParagraphs(oldTexts, newTexts) {
  const n = oldTexts.length;
  const m = newTexts.length;
  const result = [];
  if (n * m > MAX_ALIGN_CELLS) {
    // 段落太多时退化为按位置对应，避免为一次派生占用大量内存。
    const shared = Math.min(n, m);
    for (let index = 0; index < shared; index++) result.push({ oldIndex: index, text: newTexts[index] });
    for (let index = shared; index < m; index++) result.push({ oldIndex: null, text: newTexts[index] });
    return result;
  }
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = oldTexts[i] === newTexts[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (oldTexts[i] === newTexts[j]) { ops.push(['keep', i, j]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push(['drop', i, j]); i++; }
    else { ops.push(['add', i, j]); j++; }
  }
  while (i < n) { ops.push(['drop', i, j]); i++; }
  while (j < m) { ops.push(['add', i, j]); j++; }
  let k = 0;
  while (k < ops.length) {
    if (ops[k][0] === 'keep') {
      result.push({ oldIndex: ops[k][1], text: newTexts[ops[k][2]] });
      k++;
      continue;
    }
    const drops = [];
    const adds = [];
    while (k < ops.length && ops[k][0] !== 'keep') {
      if (ops[k][0] === 'drop') drops.push(ops[k][1]);
      else adds.push(ops[k][2]);
      k++;
    }
    const shared = Math.min(drops.length, adds.length);
    for (let t = 0; t < shared; t++) result.push({ oldIndex: drops[t], text: newTexts[adds[t]] });
    for (let t = shared; t < adds.length; t++) result.push({ oldIndex: null, text: newTexts[adds[t]] });
  }
  return result;
}

/**
 * 正文 → 段落，尽量保住原有段落 id：
 *   文本没变的段落沿用原 id；被改写的段落也沿用原 id（批注因此走「指纹不匹配」而失效）；
 *   新插入的段落取新 id；被删掉的段落消失（锚定在它上面的批注走「段落已不存在」而失效）。
 */
function formalBodyParts(body) {
  const parts = body.split(/((?:\r\n|\r(?!\n)|\n)[ \t\u3000]*(?:\r\n|\r|\n)(?:[ \t\u3000]*(?:\r\n|\r|\n))*)/u);
  return parts.length > 1 ? parts : body.split(/(\r\n|\r|\n)/u);
}

function deriveParagraphs(chapter, counters, formal) {
  const old = chapter.paragraphs ?? [];
  const next = formal ? formalBodyParts(chapter.body).filter((part, i) => i % 2 === 0 && part.trim()).map(part => part.trim()) : splitParagraphs(chapter.body);
  return alignParagraphs(old.map((para) => para.text), next).map(({ oldIndex, text }) => ({
    id: oldIndex === null ? nextId({ counters }, 'para', 'p') : old[oldIndex].id,
    text,
    finalized: false
  }));
}

/** 让所有章节的段落结构与当前正文一致；返回这次重新派生了几章。 */
export function ensureParagraphs(project, chapterId = null) {
  const review = reviewOf(project);
  let derived = 0;
  for (const chapter of project.chapters) {
    if (chapterId && chapter.id !== chapterId) continue;
    const hash = fingerprint(chapter.body);
    if (Array.isArray(chapter.paragraphs) && chapter.paragraphsBodyHash === hash) continue;
    chapter.paragraphs = deriveParagraphs(chapter, review.counters, isFormal(project));
    chapter.paragraphsBodyHash = hash;
    derived++;
  }
  return derived;
}

function toEngineState(project, chapterId) {
  const review = reviewOf(project);
  return {
    version: 1,
    counters: review.counters,
    chapters: project.chapters.map((chapter) => ({
      id: chapter.id,
      title: chapter.title,
      source: 'zhijian',
      createdAt: chapter.createdAt ?? '',
      updatedAt: chapter.updatedAt ?? '',
      finalizedAt: null,
      ...(isFormal(project) ? { targetOnly: true } : {}),
      paragraphs: chapter.paragraphs ?? []
    })),
    currentChapterId: chapterId,
    annotations: review.annotations,
    proposals: review.proposals,
    revisions: review.revisions,
    snapshots: review.snapshots,
    settings: { provider: runtimeProviderAllowed(review.settings.provider) ? review.settings.provider : DEFAULT_PROVIDER }
  };
}

/** 把引擎里的改动写回纸间：计数与设置、段落结构，以及正文（经 writeBody，版本与章节状态随之更新）。 */
function commit(project, engine, chapterId, bodyBefore, snapshot) {
  const review = reviewOf(project);
  review.counters = engine.state.counters;
  if (runtimeProviderAllowed(review.settings.provider) || engine.state.settings.provider !== DEFAULT_PROVIDER) review.settings = { ...review.settings, provider: engine.state.settings.provider };
  const chapter = project.chapters.find((item) => item.id === chapterId);
  const view = engine.state.chapters.find((item) => item.id === chapterId);
  if (!chapter || !view) return;
  const body = view.paragraphs.map((para) => para.text).join(PARAGRAPH_SEPARATOR);
  if (bodyBefore !== null && body !== bodyBefore) {
    writeBody(chapter, body, snapshot);
    delete chapter.aiReview;
  }
  chapter.paragraphs = view.paragraphs.map((para) => ({ id: para.id, text: para.text, finalized: Boolean(para.finalized) }));
  chapter.paragraphsBodyHash = fingerprint(chapter.body);
}

/** 纸间侧注入的补充输入：本章契约、出场角色状态卡、场景简报。引擎只负责原样带给 provider。 */
function inputExtra(project, chapter, annotation) {
  const brief = sceneBrief(project, chapter, protectedSecrets(project, chapter));
  const character = annotation.characterId
    ? project.entries.find((item) => item.group === '人物' && (item.id === annotation.characterId || item.name === annotation.characterId))
    : null;
  return {
    chapterContract: {
      state: chapter.state,
      goal: chapter.goal,
      beat: chapter.beat,
      writingBrief: chapter.writingBrief ?? '',
      pov: brief.pov ?? null
    },
    characterCards: character
      ? [{
          id: character.id,
          name: character.name,
          fixedTraits: character.character?.anchor ?? '',
          voice: character.character?.voice ?? '',
          changeBoundary: character.character?.arc ?? '',
          profile: character.description ?? ''
        }]
      : [],
    sceneBrief: brief,
    ...rulesPromptInput(project),
    ...(isFormal(project) ? { targetOnly: true } : {})
  };
}

function prepare(db, chapterId) {
  const project = projectOf(db);
  const chapter = chapterOf(project, chapterId);
  ensureParagraphs(project, isFormal(project) ? chapterId : null);
  const engine = new Engine(toEngineState(project, chapterId));
  const view = engine.state.chapters.find((item) => item.id === chapterId);
  engine.refreshAnchors(view);
  return { project, chapter, engine, view, bodyBefore: view.paragraphs.map((para) => para.text).join(PARAGRAPH_SEPARATOR) };
}

/** 进入审阅：派生段落、按当前正文校验批注锚点，返回界面用的视图状态。 */
export function openReview(db, chapterId) {
  const { project, engine } = prepare(db, chapterId);
  commit(project, engine, chapterId, null);
  return engine.getViewState();
}

/** 执行一次审阅操作并落盘；失败时引擎已经做的标记（如提案失效）也会写回。 */
export async function runReviewOp(db, chapterId, op, payload = {}) {
  if (!OPS.has(op)) throw new Error('未知的审阅操作。');
  if (op === 'setProvider' && !runtimeProviderAllowed(payload.providerId)) throw new Error('正常入口只使用纸间模型设置。');
  if (['acceptChange', 'acceptAll'].includes(op) && blockPlaceholder(projectOf(db).review?.proposals?.some(item => item.id === payload.proposalId && item.providerId === 'fake'))) throw new Error(placeholderNotice + '；不可采纳离线提案。');
  const { project, chapter, engine, view, bodyBefore } = prepare(db, chapterId);
  if (isFormal(project)) return runFormalReview(project, chapter, engine, view, op, payload);
  let request = payload;
  if (op === 'generateProposal') {
    const annotation = engine.state.annotations.find((item) => item.id === payload.annotationId);
    if (annotation) request = { ...payload, inputExtra: inputExtra(project, chapter, annotation) };
  }
  try {
    const data = await engine[op](request);
    commit(project, engine, chapterId, bodyBefore, ['acceptChange', 'acceptAll', 'undoRevision'].includes(op) ? '段落修订前' : undefined);
    return { data, view: engine.getViewState() };
  } catch (error) {
    commit(project, engine, chapterId, bodyBefore);
    throw error;
  }
}

async function runFormalReview(project, chapter, source, view, op, payload) {
  const writable = () => formalCanDraft(project) && chapter.body.trim() && !chapter.pendingDraft && project.production.writingBatch?.state !== 'running';
  if (!writable()) throw new Error('请先通过审阅本章正文，并等当前任务结束。');
  if (op === 'acceptAll') throw new Error('正式正文须逐段接受。');
  const original = chapter.body;
  const version = chapter.version;
  const review = reviewOf(project);
  const engine = new Engine(structuredClone(source.state));
  const state = engine.state;
  const annotation = state.annotations.find(item => item.id === payload.annotationId);
  const proposal = state.proposals.find(item => item.id === payload.proposalId);
  const revision = state.revisions.find(item => item.id === payload.revisionId);
  if ((payload.annotationId && annotation?.chapterId !== chapter.id) || (payload.proposalId && proposal?.chapterId !== chapter.id) || (payload.revisionId && revision?.chapterId !== chapter.id)) throw new Error('审阅操作只能用于本章。');
  if (op === 'acceptChange' && !proposal?.input?.target?.some(para => para.id === proposal.changes.find(change => change.id === payload.changeId)?.paraId)) throw new Error('只能接受所选段落的修改。');
  const request = op === 'generateProposal' && annotation ? { ...payload, inputExtra: inputExtra(project, chapter, annotation) } : payload;
  const data = await engine[op](request);
  if (!writable() || chapter.version !== version || chapter.body !== original || project.review !== review || !project.chapters.includes(chapter)) throw new Error('正文版本已变，请重新审阅。');
  const next = state.chapters.find(item => item.id === chapter.id);
  let index = 0;
  const body = formalBodyParts(original).map((part, i) => {
    if (i % 2 || !part.trim()) return part;
    const before = view.paragraphs[index].text;
    const after = next.paragraphs[index++].text;
    if (before === after) return part;
    if (part.trim() !== before || !after.trim() || (op === 'acceptChange' && /[\r\n]/u.test(after))) throw new Error('段落与正本不一致，请重新审阅。');
    return part.replace(before, () => after);
  }).join('');
  if (body !== original) {
    validateFormalText(project, chapter, body);
    const approved = chapter.state === '已完成';
    replaceChapterBody(project, chapter, body, true, true);
    if (approved && body.trim()) chapter.state = '已完成';
    refreshWritingChecks(project);
  }
  for (const key of ['annotations', 'proposals', 'revisions', 'snapshots']) review[key] = state[key];
  commit(project, engine, chapter.id, null);
  return { data, view: engine.getViewState() };
}

/** 某条改动对应的可撤销修订记录（没有则 null）。 */
export function revisionIdFor(review, proposalId, changeId) {
  const matches = review.revisions.filter(
    (item) => item.proposalId === proposalId && item.changeId === changeId && (item.kind === 'accept' || item.kind === 'reject') && !item.undone
  );
  return matches.at(-1)?.id ?? null;
}

/** 待审区用：不进引擎，直接读作品上的待处理提案与对应批注。 */
export function pendingProposals(db, chapterId) {
  const project = projectOf(db);
  const review = reviewOf(project);
  const chapter = project.chapters.find((item) => item.id === chapterId);
  const paragraphsCurrent = Boolean(chapter && Array.isArray(chapter.paragraphs) && chapter.paragraphsBodyHash === fingerprint(chapter.body));
  return {
    paragraphsCurrent,
    proposals: review.proposals
      .filter((item) => item.chapterId === chapterId && !item.invalidated && item.changes.some((change) => change.decision === 'pending'))
      .map((item) => ({
        proposal: item,
        annotation: review.annotations.find((ann) => ann.id === item.annotationId) ?? null,
        revisionIds: Object.fromEntries(item.changes.map((change) => [change.id, revisionIdFor(review, item.id, change.id)]))
      }))
  };
}
