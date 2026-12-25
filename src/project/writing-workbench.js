// 写作台只读视图聚合：不迁库、不新增表、不复制资料库；直接输入摘要与正式起稿共用同一套纯函数。
// 设计来源：写作准备重设计（tests/artifacts/writing-prep-redesign/README.md）方案 A「双区工作台」。
import { chapterNumber, countWords } from '../chapters/chapter-model.js';
import { formalChapterStatus } from '../chapters/chapter-views.js';
import { isFormal, preparationEditLocked, preparationLockMessage } from './formal-production.js';
import { writingInputSummary, handoffCurrent } from './formal-writing.js';
import { libraryEdits, withLibraryEdits } from '../story-library/formal-library.js';
import { factStatus } from '../story-library/continuity.js';
import { chapterContext } from '../manuscript/chapter-context.js';
import { protectedSecrets } from '../foreshadowing/thread-context.js';
import { resolvePlanValue, resolveTimeline } from './prep-drawer.js';
import { materialBrief } from './material.js';
import { capabilityPolicy, capabilityState, handoffStale } from '../workspace/capability-policy.js';
import { ruleItems, enabledRuleTexts } from '../writing-rules/rules-model.mjs';
import { techniquesOf, techniqueUsage, techniquePromptInput } from '../techniques/model.mjs';
import { isMigrationProject, migrationStage, migrationReadyFor, migrationStepOf, MIGRATION_STEP_LABELS } from '../book-migration/migration-model.mjs';

export const WORKBENCH_GROUPS = Object.freeze([
  { id: 'outline', no: '01', name: '本章怎么写', scope: '仅本章', tone: 'local', lead: '这一章的章纲、视角、重点与写作提示；改动只影响本章及其后的生成。' },
  { id: 'world', no: '02', name: '作品与世界', scope: '全书共用', tone: 'shared', lead: '书名、题材与世界条目；按本章引用、视角和出场名字筛选后进入生成。' },
  { id: 'people', no: '03', name: '人物与关系', scope: '全书共用', tone: 'shared', lead: '人物习惯、说话方式、成长边界与关系；本章在场人物优先进入。' },
  { id: 'continuity', no: '04', name: '伏笔与承接', scope: '自动提取', tone: 'auto', lead: '活跃伏笔、已确认事实、角色状态与上章交接；自动提取的结果可核对。' },
  { id: 'rules', no: '05', name: '写作规则', scope: '全书共用', tone: 'shared', lead: '只有已保存且启用的规则会进入正文生成；停用规则不会进入。' },
  { id: 'extras', no: '06', name: '补充参考', scope: '按预算进入', tone: 'optional', lead: '可选技法卡、作品素材片段与旧书蓝图约束；超出输入预算时先舍弃可选项。' },
]);

const list = (value) => Array.isArray(value) ? value : [];
const nameOf = (entries, id) => entries.find((row) => row.id === id)?.name ?? '';

export function writingWorkbench(book, chapterId, { busy = false } = {}) {
  const formal = isFormal(book);
  const chapters = list(book.chapters);
  const chapter = chapters.find((row) => row.id === chapterId) ?? chapters[0] ?? null;
  const index = chapter ? chapters.indexOf(chapter) : -1;
  const plan = book.production?.plan ?? null;
  const released = Boolean(plan);
  const pendingPlan = book.production?.pendingPlan ?? null;
  const outline = resolvePlanValue(book, 'outlines')?.[index] ?? null;
  const outlineOverride = chapter ? pendingPlan?.outlineEdits?.[chapter.id] ?? null : null;
  const outlineSource = outline ?? outlineOverride;
  const locked = preparationEditLocked(book, { busy });
  const worldView = formal ? withLibraryEdits(resolvePlanValue(book, 'world') ?? { entries: [], relations: [] }, libraryEdits(book)) : null;
  const entries = formal ? list(worldView?.entries) : list(book.entries);
  const relations = formal ? list(worldView?.relations) : list(book.relations);
  const people = entries.filter((row) => row.group === '人物');
  const places = entries.filter((row) => row.group !== '人物');
  const summary = formal && chapter ? writingInputSummary(book, chapter) : null;
  const edits = book.production?.plan ? libraryEdits(book) : undefined;
  const rules = ruleItems(book).map((rule) => ({ id: rule.id, text: rule.text, enabled: rule.enabled === true }));
  const enabledRules = enabledRuleTexts(book);
  const techniques = techniquesOf(book);
  const techniqueCards = list(techniques.cards);
  const usableCards = techniqueCards.filter((card) => card.enabled && card.status === 'ready');
  const usedTechniques = chapter ? techniqueUsage(book, chapter) : [];
  const material = book.material ? materialBrief(book.material, { formal }) : null;
  const migrationSlot = summary?.migrationSlot ?? null;
  const timeline = resolveTimeline(book);
  const story = resolvePlanValue(book, 'story') ?? null;
  const volumes = list(resolvePlanValue(book, 'volumes'));
  const segments = list(resolvePlanValue(book, 'segments'));
  const outlines = list(resolvePlanValue(book, 'outlines'));
  const facts = list(book.facts);
  const confirmedFacts = facts.filter((fact) => factStatus(book, fact) === '已确认');
  const pendingFacts = facts.filter((fact) => factStatus(book, fact) === '待复核');
  const threadRows = chapter ? chapterContext(book, chapter).threads : [];
  const timelineThreads = formal ? resolveTimeline(book).threads : [];
  const allThreads = formal && timelineThreads.length
    ? timelineThreads.map((row) => ({ ...(list(book.threads).find((item) => item.id === row.id) ?? {}), ...row }))
    : list(book.threads);
  const handoffCurrentFlag = chapter && formal ? handoffCurrent(book, chapter) : true;
  const stale = chapter ? handoffStale(capabilityState(book, chapter)) : false;
  const body = chapter?.body ?? '';
  const hasBody = Boolean(body.trim());
  const state = chapter ? capabilityState(book, chapter, { editLocked: locked }) : null;
  const reviewVisible = chapter ? capabilityPolicy('review-toggle', state, 'manuscript').visible : false;
  const status = chapter ? (formal ? formalChapterStatus(book, chapter) : chapter.status ?? (hasBody ? '已完成' : '已规划')) : '';
  const next = index >= 0 ? chapters[index + 1] ?? null : null;
  const migrationIs = isMigrationProject(book);
  const stage = migrationIs ? migrationStage(book) : 'none';
  const migration = { is: migrationIs, stage, ready: migrationReadyFor(book), step: migrationStepOf(stage), stepLabel: MIGRATION_STEP_LABELS[Math.max(0, migrationStepOf(stage) - 1)] ?? '', archived: stage === 'confirmed' };
  const meta = chapter?.planMeta ?? {};
  const outlineFields = {
    title: outlineSource?.title ?? chapter?.title ?? '',
    goal: chapter?.goal ?? 0,
    povId: outlineSource?.povId ?? chapter?.povId ?? '',
    placeId: outlineSource?.placeId ?? meta.placeId ?? '',
    day: outlineSource?.day ?? meta.relativeTime ?? '',
    beat: outlineSource?.beat ?? chapter?.beat ?? '',
    mustDeliver: outlineSource?.mustDeliver ?? meta.mustDeliver ?? '',
    hold: outlineSource?.hold ?? meta.hold ?? '',
    writingBrief: outlineSource?.writingBrief ?? chapter?.writingBrief ?? '',
    referenceIds: list(outlineSource?.referenceIds ?? chapter?.referenceIds),
    threadIds: list(outlineSource?.threadIds ?? meta.threadIds),
    actions: list(outlineSource?.actions ?? meta.actions),
  };
  const presentIds = new Set([outlineFields.povId, ...outlineFields.referenceIds, ...outlineFields.actions.map((row) => row?.actorId)].filter(Boolean));
  const sample = [outlineFields.beat, outlineFields.writingBrief, body.slice(-1600)].join('\n');
  for (const person of people) if (person.name?.trim() && sample.includes(person.name.trim())) presentIds.add(person.id);
  const confirmedHandoff = formal && chapter && chapter.confirmedHandoff?.revision === chapter.version ? chapter.confirmedHandoff : null;
  const characterStates = formal && chapter && chapter.characterStates?.revision === chapter.version ? list(chapter.characterStates.entries) : [];
  const characterMentions = formal && chapter && chapter.characterMentions?.revision === chapter.version ? list(chapter.characterMentions.entries) : [];
  const groups = WORKBENCH_GROUPS.map((group) => {
    let brief = '';
    if (group.id === 'outline') brief = [nameOf(people, outlineFields.povId), nameOf(entries, outlineFields.placeId)].filter(Boolean).join(' · ') || '等待每章写作安排';
    else if (group.id === 'world') brief = entries.length ? entries.length + ' 条设定 · ' + places.length + ' 个世界条目' : '还没有设定';
    else if (group.id === 'people') brief = people.length ? people.filter((row) => presentIds.has(row.id)).length + ' 位在场 · ' + relations.length + ' 条关系' : '还没有人物';
    else if (group.id === 'continuity') brief = (formal ? allThreads.length : threadRows.length) + ' 条伏笔 · ' + confirmedFacts.length + ' 条事实' + (pendingFacts.length ? ' · 待复核 ' + pendingFacts.length : '');
    else if (group.id === 'rules') brief = '启用 ' + enabledRules.length + ' / ' + rules.length + ' 条';
    else brief = [techniqueCards.length ? '技法 ' + usedTechniques.length + '/' + usableCards.length : '无技法', material ? '素材 1 份' : '', migrationSlot ? '旧书蓝图' : ''].filter(Boolean).join(' · ') || '无补充参考';
    return { ...group, brief };
  });
  return {
    formal, released, pendingWork: Boolean(book.production?.pendingPlan), chapter, chapterId: chapter?.id ?? '', chapterIndex: index + 1, chapterCount: chapters.length,
    locked, lockMessage: preparationLockMessage, hasPlan: released, outlineAvailable: Boolean(outlineSource || !formal), groups,
    outline: outlineFields, people, places, entries, relations, edits: Boolean(edits), editsCount: (edits?.entries?.length ?? 0) + (edits?.relations?.length ?? 0),
    threads: threadRows, allThreads, confirmedFacts, pendingFacts, sceneFacts: list(summary?.scene?.facts), incomingStates: list(summary?.characterStates),
    confirmedHandoff, characterStates, characterMentions, handoffCurrent: handoffCurrentFlag, stale, hasBody, bodyWords: countWords(body), status,
    rules, enabledRules: enabledRules.length, techniqueCards, usableCards, usedTechniques, techniquesEnabled: Boolean(techniques.enabled), techniquesPrompt: Boolean(summary?.techniques),
    material, migrationSlot, currentLibrary: summary?.currentLibrary ?? null,
    upstream: { intro: book.intro ?? '', premise: book.premise ?? '', guide: book.guide ?? '', story, volumes, segments, outlines, timeline: { events: timeline.events, threads: timeline.threads } },
    body: { hasBody, words: countWords(body), goal: chapter?.goal ?? 0, previousBody: chapter?.previousBody ?? '', version: chapter?.version ?? 0, historyCount: list(chapter?.history).length,
      reviewVisible, nextChapterId: next?.id ?? '', nextChapterNumber: next ? index + 2 : 0, reviewMode: false },
    alerts: { lock: locked ? preparationLockMessage : '', pendingFacts: pendingFacts.length, libraryEdited: Boolean(edits), stale },
    migration,
  };
}
