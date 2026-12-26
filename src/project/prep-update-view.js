// 写作准备更新/冲突宽面板、顶栏「AI 重读」按钮、补充正文/范文弹窗：复用真实令牌与共享样式。
import { escape, button } from '../shared/ui/dom.js';
import {
  PREP_GROUP_LABELS, PREP_ORIGIN_LABELS, pendingProposals, applyPendingProposal, rejectPendingProposal,
  applyBodyOverrideBatch, undoPrepBatch, observationActive, ignoreObservation, saveObservationAsDraft, resolveReconcileProposal,
} from './prep-proposals.js';
import { scanPrepReread } from './prep-reread.js';
import { REFERENCE_SCOPE_VALUES, REFERENCE_SCOPE_LABELS, addReference, removeReference, normalizeReferenceScope } from './references.js';
import { detectMaterialSections, materialChars, materialLimitMessage, normalizeMaterialText, utf8Bytes, MAX_MATERIAL_BYTES } from './material.js';
import { supplementDuplicateInfo, suggestSupplementTargets, supplementEntryIssues, saveSupplement } from './supplement.js';
import { isFormal } from './formal-production.js';

const FIELD_LABELS = {
  title: '标题', beat: '本章剧情', writingBrief: '写作提示', mustDeliver: '本章重点', hold: '先不揭示', povId: '主视角', placeId: '发生地点', day: '相对日序',
  threadIds: '伏笔', referenceIds: '引用资料', actions: '人物行动', proposition: '故事命题', conflict: '核心冲突', stakes: '失败代价', opening: '开局',
  turningPoint: '关键转折', climax: '高潮', ending: '结局', looseEnds: '续篇留白', intro: '内容简介', premise: '故事主线与结局', guide: '全书写作指导',
  genre: '题材', name: '名称', label: '标签', description: '描述', group: '分组', from: '起点', to: '终点', 'character.anchor': '长期人设',
  'character.voice': '台词声线', 'character.arc': '允许变化与触发条件', clue: '线索', secret: '真相', closureIntent: '收束方式', setupId: '埋设章节',
  payoffId: '回收章节', event: '事件', subjectIds: '涉及人物', chapterId: '章节', text: '写法观察', card: '技法卡',
};
const chapterOrder = (book, chapterId) => {
  const at = (book.chapters ?? []).findIndex((chapter) => chapter.id === chapterId);
  return at >= 0 ? at + 1 : 0;
};
const entriesOf = (book) => {
  const map = new Map();
  for (const entry of book.entries ?? []) map.set(entry.id, entry);
  for (const entry of book.production?.pendingPlan?.world?.entries ?? []) map.set(entry.id, entry);
  for (const entry of book.production?.plan?.world?.entries ?? []) map.set(entry.id, entry);
  return [...map.values()];
};
const threadsOf = (book) => {
  const map = new Map();
  for (const thread of book.threads ?? []) map.set(thread.id, thread);
  for (const thread of book.production?.pendingPlan?.timeline?.threads ?? []) map.set(thread.id, thread);
  for (const thread of book.production?.plan?.timeline?.threads ?? []) map.set(thread.id, thread);
  return [...map.values()];
};
const refName = (book, id) => {
  if (!id) return '';
  const entry = entriesOf(book).find((row) => row.id === id);
  if (entry) return entry.name || id;
  const thread = threadsOf(book).find((row) => row.id === id);
  if (thread) return thread.title || id;
  const order = chapterOrder(book, id);
  if (order) return '第 ' + order + ' 章';
  return id;
};
function valueText(book, value) {
  if (value === undefined || value === null || value === '') return '未填写';
  if (Array.isArray(value)) {
    if (!value.length) return '未填写';
    return value.map((item) => {
      if (item && typeof item === 'object') {
        if (item.actorId) return refName(book, item.actorId) + '：' + (item.action || '') + (item.cause ? '（' + item.cause + '）' : '');
        if (item.text) return item.text;
        return JSON.stringify(item);
      }
      return refName(book, item);
    }).join('；');
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}
function targetLabel(book, proposal) {
  const fieldLabel = FIELD_LABELS[proposal.field] ?? proposal.field;
  if (proposal.group === 'outline') {
    if (proposal.targetType === 'chapter') return '本章怎么写 · 第 ' + chapterOrder(book, proposal.targetId) + ' 章 · ' + fieldLabel;
    return '第 ' + chapterOrder(book, proposal.targetId) + ' 章 · ' + fieldLabel;
  }
  if (proposal.targetType === 'book') return '作品信息 · ' + fieldLabel;
  if (proposal.targetType === 'story') return '故事主线 · ' + fieldLabel;
  if (proposal.targetType === 'entry') {
    const entry = entriesOf(book).find((row) => row.id === proposal.targetId);
    return (entry?.name || (proposal.op === 'add' ? proposal.value?.name : '新条目') || '条目') + ' · ' + fieldLabel;
  }
  if (proposal.targetType === 'relation') {
    const relation = (book.relations ?? []).find((row) => row.id === proposal.targetId);
    return '关系' + (relation ? '「' + relation.label + '」' : proposal.op === 'add' ? '（新增）' : '') + ' · ' + fieldLabel;
  }
  if (proposal.targetType === 'thread') {
    const thread = threadsOf(book).find((row) => row.id === proposal.targetId);
    return '伏笔' + (thread ? '「' + thread.title + '」' : proposal.op === 'add' ? '（新增）' : '') + ' · ' + fieldLabel;
  }
  if (proposal.targetType === 'event') return '时间线事件 · ' + fieldLabel;
  if (proposal.targetType === 'technique') return '技法卡候选' + (proposal.value?.title ? '「' + proposal.value.title + '」' : '');
  return fieldLabel;
}
function sourceLabelOf(book, source) {
  if (source?.type === 'reference') return '范文 · ' + (source.title || '未命名范文');
  return '正文 · 第 ' + chapterOrder(book, source?.chapterId) + ' 章';
}
const groupSectionKey = (group) => (group === 'world' ? 'story' : group);
const overrideCandidates = (book) => pendingProposals(book).filter((row) => row.source?.type === 'chapter' && row.certainty === 'explicit'
  && !row.inferred && !row.crossChapter && row.issue !== 'chunk-conflict'
  && ['manual', 'unknown', 'cleared'].includes(row.conflictOrigin));

// 顶栏纸外统一「AI 重读」按钮：显示待重读章数/字数/预计调用次数与计费提示。
export function prepRereadHeaderHtml(book, { running = false, progress = '', blocker = '' } = {}) {
  const scan = scanPrepReread(book);
  const count = scan.chapters.length;
  const label = count ? 'AI 重读 · ' + count + ' 章待重读（约 ' + scan.totalChars + ' 字 · 预计 ' + scan.totalCalls + ' 次模型调用）' : 'AI 重读';
  const disabled = running || Boolean(blocker);
  const title = running ? progress || '正在重读' : blocker || (count ? '点击一次重读所有改动章节的当前完整正文' : '没有需要重读的改动');
  const hint = running
    ? '<span class="prep-reread-hint">' + escape(progress || '正在重读') + '</span>'
    : count
      ? '<span class="prep-reread-hint">将调用模型，可随时取消；已发出的请求仍可能计费；若发现疑似同一条目会另加少量核对</span>'
      : '';
  return '<div class="prep-reread-wrap">'
    + '<button type="button" class="toolbar prep-reread' + (running ? ' is-running' : '') + '" data-action="prep-reread" ' + (disabled ? 'disabled ' : '') + 'title="' + escape(title) + '"' + (running ? ' aria-busy="true"' : '') + '>' + escape(label) + '</button>'
    + hint + '</div>';
}

// 写作准备 06 补充参考的「作品素材 / 补充范文」入口卡（无素材时也显示空卡入口）。
export function extrasReferencesHtml(book, wb) {
  const parts = [];
  const material = wb.material;
  const refs = Array.isArray(book.references) ? book.references : [];
  parts.push('<article class="wb-extra-card is-supplement"><div class="wb-extra-head"><strong>作品素材</strong>' + (material ? '<span class="wb-chip">' + escape(material.kindLabel) + '</span>' : '<span class="wb-chip">可补充</span>') + '</div>'
    + '<p>' + (material ? escape(material.chars + ' 字 · ' + material.sectionCount + ' ' + material.unit + '（上限 1 MiB）') : '补充正文会写入章节正文；补充范文独立保存，不切章。') + '</p>'
    + '<div class="wb-actions">'
    + button('补充正文', 'prep-supplement', { value: 'body', style: 'toolbar', disabled: wb.locked })
    + button('补充范文', 'prep-supplement', { value: 'reference', style: 'toolbar', disabled: wb.locked })
    + (material ? button('查看原文', 'view-material', { style: 'toolbar' }) : '')
    + '</div></article>');
  if (refs.length) {
    parts.push('<article class="wb-extra-card is-references"><div class="wb-extra-head"><strong>补充范文</strong><span class="wb-chip">' + refs.length + ' 份</span></div>'
      + '<ul class="prep-ref-list">' + refs.map((ref) => '<li><div><strong>' + escape(ref.title || '未命名范文') + '</strong><span>' + escape(materialChars(ref.rawText ?? '') + ' 字 · ' + normalizeReferenceScope(ref.scope).map((group) => REFERENCE_SCOPE_LABELS[group] ?? group).join('、')) + '</span></div>'
        + '<div class="prep-ref-actions">' + button('分析范文', 'prep-reference-analyze', { value: ref.id, style: 'toolbar', disabled: wb.locked }) + button('删除', 'prep-reference-remove', { value: ref.id, style: 'toolbar', disabled: wb.locked }) + '</div></li>').join('') + '</ul></article>');
  }
  return parts.join('');
}

function proposalCardHtml(book, proposal, state) {
  const applied = proposal.status === 'applied';
  const rec = proposal.reconcile;
  const suspect = !applied && proposal.status === 'pending' && rec?.action === 'pending';
  const badges = [];
  if (applied) badges.push('<span class="prep-badge ok">' + (proposal.appliedBy === 'auto' ? '已自动应用' : proposal.appliedBy === 'merge' ? '已编辑合并' : proposal.appliedBy === 'batch-override' ? '已按新正文覆盖' : proposal.appliedBy === 'reconcile-merge' ? '已合并到已有条目' : proposal.appliedBy === 'reconcile-keep' ? '已确认保持两条' : '已应用') + '</span>');
  else if (suspect) badges.push('<span class="prep-badge warn">疑似同一实体 · 待确认</span>');
  else if (proposal.crossChapter) badges.push('<span class="prep-badge warn">跨章矛盾 · 需裁定</span>');
  else if (proposal.inferred) badges.push('<span class="prep-badge warn">推断 · 需确认</span>');
  else if (proposal.conflict) badges.push('<span class="prep-badge warn">待确认</span>');
  else badges.push('<span class="prep-badge">待确认</span>');
  if (proposal.source?.type === 'reference') badges.push('<span class="prep-badge ref">范文提案</span>');
  if (proposal.major) badges.push('<span class="prep-badge warn">书级重要</span>');
  badges.push('<span class="prep-badge">' + (proposal.certainty === 'explicit' ? '明确' : '推断') + '</span>');
  const origin = proposal.baseOrigin || (proposal.op === 'add' ? 'empty' : '');
  const currentText = suspect
    ? '已有条目「' + (rec.targetName || '') + '」' + (rec.targetLabel ? ' · ' + rec.targetLabel : '') + (rec.targetDescription ? '\n' + rec.targetDescription : '') + (rec.targetQuote ? '\n出处：「' + rec.targetQuote + '」' : '')
    : proposal.op === 'add' ? '未填写（将新增）' : valueText(book, proposal.baseValue);
  const proposedText = proposal.op === 'add'
    ? (applied && rec?.action === 'merge' ? '合并到已有条目「' + (rec.targetName || '') + '」' + (rec.alias ? '，加别名「' + rec.alias + '」' : '') : JSON.stringify(proposal.value, null, 1))
    : valueText(book, proposal.value);
  const mergeOpen = state.mergeId === proposal.id;
  const actions = [];
  if (suspect) {
    actions.push('<button type="button" class="prep-btn primary" data-prep-act="reconcile-merge" data-proposal-id="' + escape(proposal.id) + '">合并到「' + escape(rec.targetName || '已有条目') + '」</button>');
    actions.push('<button type="button" class="prep-btn" data-prep-act="reconcile-keep" data-proposal-id="' + escape(proposal.id) + '">保持两条（新建）</button>');
    actions.push('<button type="button" class="prep-btn" data-prep-act="keep" data-proposal-id="' + escape(proposal.id) + '">保留</button>');
  } else if (!applied) {
    if (proposal.applicable !== false) actions.push('<button type="button" class="prep-btn primary" data-prep-act="apply" data-proposal-id="' + escape(proposal.id) + '">应用此条</button>');
    actions.push('<button type="button" class="prep-btn" data-prep-act="keep" data-proposal-id="' + escape(proposal.id) + '">保留</button>');
    actions.push('<button type="button" class="prep-btn" data-prep-act="merge-open" data-proposal-id="' + escape(proposal.id) + '">编辑合并</button>');
  }
  const mergeHtml = mergeOpen && !applied
    ? '<div class="prep-upd-merge"><label>编辑合并为手写<textarea data-prep-merge-input rows="4">' + escape(proposal.op === 'add' ? '' : (proposal.value !== undefined && typeof proposal.value === 'string' ? proposal.value : valueText(book, proposal.value))) + '</textarea></label>'
      + '<div class="prep-upd-actions"><button type="button" class="prep-btn primary" data-prep-act="merge-save" data-proposal-id="' + escape(proposal.id) + '">保存为手写</button><button type="button" class="prep-btn" data-prep-act="merge-cancel" data-proposal-id="' + escape(proposal.id) + '">取消</button></div></div>'
    : '';
  const reconcileHtml = suspect ? '<div class="prep-reconcile-box"><p><strong>疑似同一实体</strong>：新条目「' + escape(rec.newName || proposal.value?.name || '') + '」与「' + escape(rec.targetName || '') + '」' + (rec.verdict === 'uncertain' ? '是否同一个还不确定' : '可能是同一个') + (rec.reason ? '——' + escape(rec.reason) : '') + '。请选择合并到已有条目（加别名），或保持两条并新建。</p>'
    + (rec.candidates?.length > 1 ? '<p>同组候选：' + escape(rec.candidates.map((row) => row.targetName).filter(Boolean).join('、')) + '</p>' : '') + '</div>' : '';
  return '<article class="prep-upd-card' + (applied ? ' is-applied' : suspect ? ' is-reconcile' : proposal.crossChapter ? ' is-cross' : proposal.conflict ? ' is-conflict' : '') + '" data-proposal-id="' + escape(proposal.id) + '">'
    + '<header class="prep-upd-card-head"><span class="prep-upd-target">' + escape(PREP_GROUP_LABELS[proposal.group] ?? proposal.group) + ' · ' + escape(targetLabel(book, proposal)) + '</span>'
    + '<span class="prep-upd-badges">' + badges.join('') + '<span class="prep-badge source">' + escape(sourceLabelOf(book, proposal.source)) + '</span></span></header>'
    + '<div class="prep-upd-diff"><div class="prep-upd-side"><span class="prep-upd-label">当前值' + (origin ? '<span class="prep-badge origin">' + escape(PREP_ORIGIN_LABELS[origin] ?? origin) + '</span>' : '') + '</span><p>' + escape(currentText) + '</p></div>'
    + '<div class="prep-upd-side is-proposed"><span class="prep-upd-label">提议值</span><p>' + escape(proposedText) + '</p></div></div>'
    + '<blockquote class="prep-upd-quote">「' + escape(proposal.quote ?? '') + '」<cite>' + escape(sourceLabelOf(book, proposal.source)) + ' · 块 ' + ((proposal.source?.chunkIndex ?? 0) + 1) + '/' + (proposal.source?.chunkCount ?? 1) + '</cite></blockquote>'
    + '<p class="prep-upd-reason">' + escape(proposal.reason || '') + (proposal.issue ? ' <span class="prep-upd-issue">' + escape(proposal.issue) + '</span>' : '') + '</p>'
    + reconcileHtml
    + (actions.length ? '<div class="prep-upd-actions">' + actions.join('') + '</div>' : '')
    + mergeHtml + '</article>';
}
function observationCardHtml(book, observation) {
  const active = observationActive(book, observation);
  const source = observation.source ?? {};
  const sourceText = source.type === 'reference' ? '范文 · ' + ((book.references ?? []).find((row) => row.id === source.id)?.title || '未命名范文') : '正文 · 第 ' + chapterOrder(book, source.id) + ' 章';
  return '<article class="prep-upd-card is-observation" data-observation-id="' + escape(observation.id) + '">'
    + '<header class="prep-upd-card-head"><span class="prep-upd-target">⑥ 补充参考 · 写法观察候选</span><span class="prep-upd-badges"><span class="prep-badge">' + (active ? '候选' : '原文已变化 · 失效') + '</span><span class="prep-badge source">' + escape(sourceText) + '</span></span></header>'
    + '<p class="prep-upd-obs-text">' + escape(observation.text) + '</p>'
    + (observation.reason ? '<p class="prep-upd-reason">' + escape(observation.reason) + '</p>' : '')
    + '<blockquote class="prep-upd-quote">「' + escape(source.quote ?? '') + '」</blockquote>'
    + '<div class="prep-upd-actions">'
    + '<button type="button" class="prep-btn" data-prep-act="obs-draft" data-observation-id="' + escape(observation.id) + '"' + (active ? '' : ' disabled') + '>存为技法卡草稿</button>'
    + '<button type="button" class="prep-btn" data-prep-act="obs-rules" data-observation-id="' + escape(observation.id) + '"' + (active ? '' : ' disabled') + '>填入写作规则…</button>'
    + '<button type="button" class="prep-btn" data-prep-act="obs-ignore" data-observation-id="' + escape(observation.id) + '">忽略</button>'
    + '</div></article>';
}

export function prepUpdatePanelHtml(book, state = {}, { failed = [], sourceLabel = '' } = {}) {
  const pending = pendingProposals(book);
  const history = (book.prepHistory ?? []).filter((row) => !row.undoneAt).at(-1) ?? null;
  const applied = history ? (book.prepProposals ?? []).filter((row) => row.status === 'applied' && row.batchId === history.batchId && row.targetType !== 'observation') : [];
  const inferred = pending.filter((row) => row.inferred);
  const observations = (book.prepObservations ?? []).filter((row) => row.status === 'candidate');
  const status = state.status ?? 'all';
  const group = state.group ?? 'all';
  let items = status === 'pending' ? pending.filter((row) => !row.inferred) : status === 'inferred' ? inferred : status === 'applied' ? applied : [...pending, ...applied];
  if (group !== 'all') items = items.filter((row) => (group === 'story' ? ['story', 'world'].includes(row.group) : row.group === group));
  const candidates = overrideCandidates(book);
  const showObservations = observations.length && (group === 'all' || group === 'extras') && (status === 'all' || status === 'pending');
  const chips = [
    '<span class="prep-chip">自动应用 ' + applied.filter((row) => row.appliedBy === 'auto').length + '</span>',
    '<span class="prep-chip">待确认 ' + pending.filter((row) => !row.inferred).length + '</span>',
    '<span class="prep-chip">推断待确认 ' + inferred.length + '</span>',
    ...(failed.length ? ['<span class="prep-chip is-warn">未完成章 ' + failed.length + '</span>'] : []),
  ].join('');
  const statusFilters = [['all', '全部'], ['pending', '待确认'], ['applied', '已应用'], ['inferred', '推断']].map(([key, label]) => '<button type="button" class="prep-filter' + (status === key ? ' is-active' : '') + '" data-prep-act="filter-status" data-value="' + key + '" aria-pressed="' + (status === key) + '">' + label + '</button>').join('');
  const groupFilters = [['all', '全部组'], ['outline', '① 本章怎么写'], ['story', '② 作品与世界'], ['people', '③ 人物与关系'], ['continuity', '④ 伏笔与承接'], ['extras', '⑥ 补充参考']].map(([key, label]) => '<button type="button" class="prep-filter' + (group === key ? ' is-active' : '') + '" data-prep-act="filter-group" data-value="' + key + '" aria-pressed="' + (group === key) + '">' + label + '</button>').join('');
  const sections = [];
  for (const key of ['outline', 'story', 'people', 'continuity', 'extras']) {
    const rows = items.filter((row) => groupSectionKey(row.group) === key);
    if (!rows.length) continue;
    sections.push('<section class="prep-upd-section"><h3 class="prep-upd-section-title">' + escape(key === 'story' ? '② 作品与世界' : PREP_GROUP_LABELS[key]) + ' <span>' + rows.length + ' 项</span></h3>' + rows.map((row) => proposalCardHtml(book, row, state)).join('') + '</section>');
  }
  const obsHtml = showObservations ? '<section class="prep-upd-section"><h3 class="prep-upd-section-title">⑥ 补充参考 · 写法观察 <span>' + observations.length + ' 条</span></h3>' + observations.map((row) => observationCardHtml(book, row)).join('') + '</section>' : '';
  const empty = !sections.length && !obsHtml ? '<div class="prep-upd-empty"><p>没有需要更新的写作准备。</p></div>' : '';
  const failedHtml = failed.length ? '<div class="prep-upd-failed" role="status"><strong>' + failed.length + ' 章未完成，可重试</strong><ul>' + failed.map((row) => '<li>' + escape((row.label || row.chapterId || '') + '：' + (row.reason || '未完成')) + '</li>').join('') + '</ul></div>' : '';
  const alertHtml = state.alertOpen ? '<div class="prep-upd-alert-backdrop"><div class="prep-upd-alert" role="alertdialog" aria-modal="true" aria-labelledby="prep-upd-alert-title">'
    + '<h3 id="prep-upd-alert-title">以新正文为准</h3>'
    + '<p>将覆盖下列手写或来源不明的字段（仅正文明确证据；不含推断、范文与跨章矛盾）。覆盖后可撤销，后续再手改的字段不会回退。</p>'
    + '<ul class="prep-upd-alert-list">' + candidates.map((row) => '<li><label><input type="checkbox" data-prep-alert-id="' + escape(row.id) + '"' + (state.selected?.has(row.id) ? ' checked' : '') + '><span><strong>' + escape(PREP_GROUP_LABELS[row.group] + ' · ' + targetLabel(book, row)) + '</strong><span>' + escape(valueText(book, row.baseValue) + ' → ' + valueText(book, row.value)) + '</span></span></label></li>').join('') + '</ul>'
    + '<div class="prep-upd-alert-actions"><button type="button" class="prep-btn" data-prep-act="alert-cancel">取消</button><button type="button" class="prep-btn danger" data-prep-act="alert-confirm"' + ((state.selected?.size ?? 0) ? '' : ' disabled') + '>确认覆盖（' + (state.selected?.size ?? 0) + ' 项）</button></div>'
    + '</div></div>' : '';
  return '<div class="prep-upd-panel">'
    + '<header class="prep-upd-head"><div class="prep-upd-head-main"><h2 id="prep-upd-title">写作准备更新</h2><div class="prep-upd-chips">' + chips + '</div>'
    + (sourceLabel ? '<p class="prep-upd-source">来源：' + escape(sourceLabel) + '</p>' : '')
    + '</div><button type="button" class="prep-btn prep-upd-close" data-prep-close>关闭</button></header>'
    + '<div class="prep-upd-filters"><div class="prep-upd-filter-row" role="group" aria-label="按状态筛选">' + statusFilters + '<span class="prep-upd-count">共 ' + (items.length + (showObservations ? observations.length : 0)) + ' 项</span></div>'
    + '<div class="prep-upd-filter-row" role="group" aria-label="按组筛选">' + groupFilters + '</div></div>'
    + '<div class="prep-upd-scroll">' + failedHtml + (state.noticeText ? '<p class="prep-upd-error" role="alert">' + escape(state.noticeText) + '</p>' : '') + empty + sections.join('') + obsHtml + '</div>'
    + '<footer class="prep-upd-foot"><div class="prep-upd-foot-left">'
    + (history ? '<button type="button" class="prep-btn" data-prep-act="undo">撤销本次更新</button>' : '')
    + '</div><div class="prep-upd-foot-right">'
    + (candidates.length ? '<button type="button" class="prep-btn primary" data-prep-act="override-open">以新正文为准（覆盖 ' + candidates.length + ' 项手写）</button>' : '')
    + '<button type="button" class="prep-btn" data-prep-close>关闭</button></div></footer>'
    + alertHtml + '</div>';
}

export function mountPrepUpdatePanel({ book, getBook, save, notice, failed = [], sourceLabel = '', onRulesPrefill = null, onClose = null }) {
  const root = document.createElement('div');
  root.className = 'prep-upd-overlay';
  document.body.appendChild(root);
  const state = { status: 'all', group: 'all', mergeId: '', alertOpen: false, selected: new Set(), noticeText: '' };
  const current = () => (typeof getBook === 'function' ? getBook() : null) ?? book;
  let closed = false;
  const close = () => { if (closed) return; closed = true; document.removeEventListener('keydown', onKey, true); root.remove(); onClose?.(); };
  const focusFirst = () => {
    const target = root.querySelector('.prep-upd-alert [data-prep-act="alert-cancel"]') ?? root.querySelector('.prep-upd-filters button') ?? root.querySelector('.prep-upd-close');
    target?.focus?.({ preventScroll: true });
  };
  const render = () => { root.innerHTML = '<div class="prep-upd-dialog" role="dialog" aria-modal="true" aria-labelledby="prep-upd-title">' + prepUpdatePanelHtml(current(), state, { failed, sourceLabel }) + '</div>'; focusFirst(); };
  const onKey = (event) => {
    if (closed) return;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (state.alertOpen) { state.alertOpen = false; render(); } else close();
      return;
    }
    if (event.key === 'Tab') {
      const scope = root.querySelector('.prep-upd-alert') ?? root.querySelector('.prep-upd-dialog');
      if (!scope) return;
      const items = [...scope.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex="0"]')].filter((node) => node.getClientRects().length);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  };
  document.addEventListener('keydown', onKey, true);
  root.addEventListener('click', async (event) => {
    if (event.target.closest('[data-prep-close]')) { close(); return; }
    const element = event.target.closest('[data-prep-act]');
    if (!element || element.disabled) return;
    const act = element.dataset.prepAct;
    const id = element.dataset.proposalId || element.dataset.observationId || '';
    const b = current();
    state.noticeText = '';
    try {
      if (act === 'filter-status') { state.status = element.dataset.value; render(); return; }
      if (act === 'filter-group') { state.group = element.dataset.value; render(); return; }
      if (act === 'merge-open') { state.mergeId = id; render(); return; }
      if (act === 'merge-cancel') { state.mergeId = ''; render(); return; }
      if (act === 'merge-save') {
        const input = root.querySelector('[data-prep-merge-input]');
        const value = input?.value ?? '';
        await save(() => applyPendingProposal(b, id, { mergedValue: value }));
        notice?.('已保存为手写。');
        state.mergeId = ''; render(); return;
      }
      if (act === 'reconcile-merge' || act === 'reconcile-keep') {
        await save(() => resolveReconcileProposal(b, id, act === 'reconcile-merge' ? 'merge' : 'keep'));
        notice?.(act === 'reconcile-merge' ? '已合并到已有条目并补上别名。' : '已保持两条，新建独立条目。');
        render(); return;
      }
      if (act === 'apply') { await save(() => applyPendingProposal(b, id)); notice?.('已应用这条更新。'); render(); return; }
      if (act === 'keep') { await save(() => rejectPendingProposal(b, id)); render(); return; }
      if (act === 'undo') {
        const history = (b.prepHistory ?? []).filter((row) => !row.undoneAt).at(-1);
        if (!history) return;
        const result = await save(() => undoPrepBatch(b, history.id));
        notice?.(result?.skipped ? '已撤销可回退字段；后续手改已保留。' : '已撤销本次更新。');
        render(); return;
      }
      if (act === 'override-open') {
        state.alertOpen = true;
        state.selected = new Set(overrideCandidates(b).map((row) => row.id));
        render(); return;
      }
      if (act === 'alert-cancel') { state.alertOpen = false; render(); return; }
      if (act === 'alert-confirm') {
        const ids = [...state.selected];
        await save(() => applyBodyOverrideBatch(b, { ids }));
        state.alertOpen = false;
        notice?.('已按新正文覆盖所选字段，可撤销。');
        render(); return;
      }
      if (act === 'obs-ignore') { await save(() => ignoreObservation(b, id)); render(); return; }
      if (act === 'obs-draft') { await save(() => saveObservationAsDraft(b, id)); notice?.('已存为技法卡草稿（未启用）。'); render(); return; }
      if (act === 'obs-rules') {
        const observation = (b.prepObservations ?? []).find((row) => row.id === id);
        if (!observation) return;
        close();
        onRulesPrefill?.(observation.text);
        return;
      }
    } catch (error) {
      state.noticeText = error?.message || '操作没有完成。';
      notice?.(state.noticeText);
      render();
    }
  });
  root.addEventListener('change', (event) => {
    const box = event.target.closest('[data-prep-alert-id]');
    if (!box) return;
    if (box.checked) state.selected.add(box.dataset.prepAlertId); else state.selected.delete(box.dataset.prepAlertId);
    const confirm = root.querySelector('[data-prep-act="alert-confirm"]');
    if (confirm) { confirm.disabled = state.selected.size === 0; confirm.textContent = '确认覆盖（' + state.selected.size + ' 项）'; }
  });
  render();
  return { close, refresh: render };
}

function supplementSectionsFromText(text) {
  const normalized = normalizeMaterialText(text);
  if (!normalized) return [];
  const detected = detectMaterialSections(normalized, 'manuscript');
  if (!detected.length) return [{ title: '补充正文', body: normalized }];
  return detected.map((section) => {
    const block = normalized.slice(section.start, section.end).trim();
    const lines = block.split('\n');
    const body = lines.slice(1).join('\n').trim() || block;
    return { title: section.title, body };
  });
}
function buildBodyEntries(book, sections) {
  const suggestion = suggestSupplementTargets(book, sections);
  return suggestion.entries.map((entry, index) => {
    const section = sections[index] ?? { title: '', body: '' };
    const dup = supplementDuplicateInfo(book, { title: section.title, body: section.body });
    const base = { sectionIndex: index, title: section.title || entry.title || '', body: section.body, mode: entry.mode, chapterId: entry.chapterId ?? '', chapterTitle: entry.chapterTitle ?? '', reason: entry.reason ?? '', duplicate: dup };
    if (entry.mode === 'full') return base;
    if (dup.exact.length && base.mode !== 'skip') { base.mode = 'skip'; base.reason = '完全重复，默认跳过'; }
    return base;
  });
}

export function supplementDialogHtml(book, state) {
  const formal = isFormal(book);
  const tab = state.tab === 'reference' ? 'reference' : 'body';
  const tabs = '<div class="prep-sup-tabs" role="tablist"><button type="button" role="tab" class="prep-sup-tab' + (tab === 'body' ? ' is-active' : '') + '" data-sup-tab="body" aria-selected="' + (tab === 'body') + '">补充正文</button><button type="button" role="tab" class="prep-sup-tab' + (tab === 'reference' ? ' is-active' : '') + '" data-sup-tab="reference" aria-selected="' + (tab === 'reference') + '">补充范文</button></div>';
  let body = '';
  if (tab === 'body') {
    const text = state.bodyText ?? '';
    const bytes = utf8Bytes(normalizeMaterialText(text));
    const tooLong = bytes > MAX_MATERIAL_BYTES;
    const stats = text.trim() ? '已带入 ' + materialChars(text) + ' 字 · ' + bytes + ' 字节（' + (bytes / 1024).toFixed(1) + ' KiB，上限 1 MiB）' : '上限 1 MiB';
    const entries = state.bodyEntries ?? [];
    const formalFull = formal && entries.some((entry) => entry.mode === 'full');
    const sectionHtml = entries.map((entry, index) => {
      const chapterOptions = '<option value="">—</option>' + (book.chapters ?? []).map((chapter, at) => '<option value="' + escape(chapter.id) + '"' + (entry.chapterId === chapter.id ? ' selected' : '') + '>第 ' + (at + 1) + ' 章 · ' + escape(chapter.title) + (chapter.body?.trim() ? '（已有正文）' : '（空白）') + '</option>').join('');
      const modes = [['append', '追加已有章末尾'], ['fill', '填入空白计划章'], ...(!formal ? [['new', '新建章节']] : []), ['skip', '跳过']].map(([key, label]) => '<option value="' + key + '"' + (entry.mode === key ? ' selected' : '') + '>' + label + '</option>').join('');
      const badges = [];
      if (entry.duplicate?.exact?.length) badges.push('<span class="prep-badge warn">完全重复 · 默认跳过</span>');
      if (entry.duplicate?.similar?.length) badges.push('<span class="prep-badge warn">相似 ' + entry.duplicate.similar[0].ratio + '% · 请确认</span>');
      if (entry.duplicate?.sameTitle?.length) badges.push('<span class="prep-badge">同名不同内容</span>');
      if (entry.mode === 'full') badges.push('<span class="prep-badge warn">正式档已写满</span>');
      return '<div class="prep-sup-section" data-section-index="' + index + '">'
        + '<div class="prep-sup-section-head"><strong>片段 ' + (index + 1) + '</strong>' + badges.join('') + '</div>'
        + '<label>标题<input data-sup-title="' + index + '" value="' + escape(entry.title) + '" maxlength="100"></label>'
        + '<div class="prep-sup-row"><label>写入方式<select data-sup-mode="' + index + '">' + modes + '</select></label>'
        + '<label>目标章节<select data-sup-chapter="' + index + '"' + (entry.mode === 'new' || entry.mode === 'skip' || entry.mode === 'full' ? ' disabled' : '') + '>' + chapterOptions + '</select></label></div>'
        + '<p class="prep-sup-preview">' + escape((entry.body || '').slice(0, 80) + ((entry.body || '').length > 80 ? '…' : '')) + '</p>'
        + (entry.reason ? '<p class="prep-sup-reason">' + escape(entry.reason) + '</p>' : '')
        + '</div>';
    }).join('');
    const guide = formalFull ? '<div class="prep-sup-guide" role="status"><p>' + escape(entries.find((entry) => entry.mode === 'full')?.reason || '正式档章节已写满，请先「追加续篇」。') + '</p><button type="button" class="prep-btn" data-sup-act="append">打开追加续篇</button></div>' : '';
    body = '<div class="prep-sup-pane" role="tabpanel">'
      + '<div class="prep-sup-entry"><button type="button" class="prep-btn' + (state.bodyEntry === 'file' ? ' primary' : '') + '" data-sup-entry="file">导入 TXT</button><button type="button" class="prep-btn' + (state.bodyEntry === 'paste' ? ' primary' : '') + '" data-sup-entry="paste">直接粘贴</button>'
      + (state.bodyEntry === 'file' ? '<input type="file" accept=".txt,text/plain" data-sup-file hidden>' : '') + '</div>'
      + '<label class="prep-sup-textarea">正文内容<textarea data-sup-body rows="8" placeholder="粘贴或输入要补充的正文；上限 1 MiB">' + escape(text) + '</textarea></label>'
      + '<div class="prep-sup-stats" data-sup-stats>' + escape(stats) + '</div>'
      + (tooLong ? '<p class="prep-upd-error" role="alert">' + escape(materialLimitMessage(bytes)) + '</p>' : '')
      + (state.bodyError ? '<p class="prep-upd-error" role="alert">' + escape(state.bodyError) + '</p>' : '')
      + guide
      + '<div class="prep-sup-sections" data-sup-sections>' + sectionHtml + '</div>'
      + '</div>';
  } else {
    const text = state.refText ?? '';
    const bytes = utf8Bytes(normalizeMaterialText(text));
    const tooLong = bytes > MAX_MATERIAL_BYTES;
    const stats = text.trim() ? '已带入 ' + materialChars(text) + ' 字 · ' + bytes + ' 字节（' + (bytes / 1024).toFixed(1) + ' KiB，上限 1 MiB）' : '上限 1 MiB';
    const scope = new Set(normalizeReferenceScope(state.refScope));
    const scopeHtml = '<fieldset class="prep-sup-scope"><legend>影响范围</legend>'
      + REFERENCE_SCOPE_VALUES.map((group) => '<label class="prep-sup-check"><input type="checkbox" data-ref-scope="' + group + '"' + (scope.has(group) ? ' checked' : '') + '><span>' + escape(REFERENCE_SCOPE_LABELS[group]) + '</span></label>').join('')
      + '<label class="prep-sup-check is-disabled"><input type="checkbox" disabled><span>⑤ 写作规则（不参与范文分析）</span></label></fieldset>';
    body = '<div class="prep-sup-pane" role="tabpanel">'
      + '<div class="prep-sup-entry"><button type="button" class="prep-btn' + (state.refEntry === 'file' ? ' primary' : '') + '" data-sup-entry="file">导入 TXT</button><button type="button" class="prep-btn' + (state.refEntry === 'paste' ? ' primary' : '') + '" data-sup-entry="paste">直接粘贴</button>'
      + (state.refEntry === 'file' ? '<input type="file" accept=".txt,text/plain" data-sup-file hidden>' : '') + '</div>'
      + '<label>范文标题<input data-ref-title value="' + escape(state.refTitle ?? '') + '" maxlength="100" placeholder="例如：某篇短篇的节奏参考"></label>'
      + '<label class="prep-sup-textarea">范文原文<textarea data-ref-text rows="8" placeholder="粘贴或导入范文原文；上限 1 MiB">' + escape(text) + '</textarea></label>'
      + '<div class="prep-sup-stats" data-sup-stats>' + escape(stats) + '</div>'
      + (tooLong ? '<p class="prep-upd-error" role="alert">' + escape(materialLimitMessage(bytes)) + '</p>' : '')
      + (state.refError ? '<p class="prep-upd-error" role="alert">' + escape(state.refError) + '</p>' : '')
      + '<label>摘要（可选）<input data-ref-summary value="' + escape(state.refSummary ?? '') + '" maxlength="2000"></label>'
      + scopeHtml + '</div>';
  }
  const foot = tab === 'body'
    ? '<button type="button" class="prep-btn" data-sup-close>取消</button><button type="button" class="prep-btn primary" data-sup-act="save-body"' + (state.bodyBusy ? ' disabled' : '') + '>保存正文</button>'
    : '<button type="button" class="prep-btn" data-sup-close>取消</button><button type="button" class="prep-btn" data-sup-act="save-reference">仅保存</button><button type="button" class="prep-btn primary" data-sup-act="save-reference-analyze"' + (state.refBusy ? ' disabled' : '') + '>保存并分析</button>';
  return '<div class="prep-sup-panel">'
    + '<header class="prep-sup-head"><h2 id="prep-sup-title">补充材料</h2><button type="button" class="prep-btn" data-sup-close>关闭</button></header>'
    + tabs + '<div class="prep-sup-scroll">' + body + '</div>'
    + '<footer class="prep-sup-foot">' + foot + '</footer></div>';
}

export function mountSupplementDialog({ book, getBook, save, notice, initialTab = 'body', presetChapterId = '', onAnalyzeReference = null, onAppend = null, onClose = null }) {
  const root = document.createElement('div');
  root.className = 'prep-upd-overlay';
  document.body.appendChild(root);
  const state = { tab: initialTab === 'reference' ? 'reference' : 'body', bodyEntry: 'paste', refEntry: 'paste', bodyText: '', bodyEntries: [], bodyError: '', bodyBusy: false, refTitle: '', refText: '', refSummary: '', refScope: ['extras'], refError: '', refBusy: false };
  let bodyTimer = 0;
  let closed = false;
  const current = () => (typeof getBook === 'function' ? getBook() : null) ?? book;
  const close = () => { if (closed) return; closed = true; clearTimeout(bodyTimer); document.removeEventListener('keydown', onKey, true); root.remove(); onClose?.(); };
  const render = () => { root.innerHTML = '<div class="prep-sup-dialog" role="dialog" aria-modal="true" aria-labelledby="prep-sup-title">' + supplementDialogHtml(current(), state) + '</div>'; const focusTarget = root.querySelector('.prep-sup-tab.is-active') ?? root.querySelector('textarea, input, button'); focusTarget?.focus?.({ preventScroll: true }); };
  const updateStats = () => {
    const line = root.querySelector('[data-sup-stats]');
    if (!line) return;
    const text = state.tab === 'body' ? state.bodyText : state.refText;
    const bytes = utf8Bytes(normalizeMaterialText(text ?? ''));
    line.textContent = String(text ?? '').trim() ? '已带入 ' + materialChars(text) + ' 字 · ' + bytes + ' 字节（' + (bytes / 1024).toFixed(1) + ' KiB，上限 1 MiB）' : '上限 1 MiB';
  };
  const rebuildBody = () => {
    const b = current();
    const sections = supplementSectionsFromText(state.bodyText);
    state.bodyEntries = buildBodyEntries(b, sections).map((entry, index) => {
      const previous = state.bodyEntries?.[index];
      if (previous && previous.title === entry.title && previous.body === entry.body && previous.mode === 'full') return entry;
      if (previous && previous.manual) return { ...entry, mode: previous.mode, chapterId: previous.chapterId, title: previous.title, manual: true };
      return entry;
    });
    const area = root.querySelector('[data-sup-sections]');
    if (area) {
      const temp = document.createElement('div');
      temp.innerHTML = supplementDialogHtml(current(), { ...state, tab: 'body' });
      const next = temp.querySelector('[data-sup-sections]');
      if (next) area.innerHTML = next.innerHTML;
    }
  };
  const onKey = (event) => {
    if (closed) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.key === 'Tab') {
      const scope = root.querySelector('.prep-sup-dialog');
      if (!scope) return;
      const items = [...scope.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled])')].filter((node) => node.getClientRects().length);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  };
  document.addEventListener('keydown', onKey, true);
  root.addEventListener('input', (event) => {
    const target = event.target;
    if (target.matches?.('[data-sup-body]')) {
      state.bodyText = target.value; state.bodyError = ''; updateStats();
      clearTimeout(bodyTimer);
      bodyTimer = setTimeout(rebuildBody, 220);
      return;
    }
    if (target.matches?.('[data-ref-text]')) { state.refText = target.value; state.refError = ''; updateStats(); return; }
    if (target.matches?.('[data-ref-title]')) { state.refTitle = target.value; return; }
    if (target.matches?.('[data-ref-summary]')) { state.refSummary = target.value; return; }
    const titleIndex = target.dataset?.supTitle;
    if (titleIndex !== undefined) { state.bodyEntries[Number(titleIndex)].title = target.value; state.bodyEntries[Number(titleIndex)].manual = true; return; }
  });
  root.addEventListener('change', async (event) => {
    const target = event.target;
    if (target.matches?.('[data-ref-scope]')) {
      const scope = new Set(state.refScope);
      if (target.checked) scope.add(target.dataset.refScope); else scope.delete(target.dataset.refScope);
      state.refScope = normalizeReferenceScope([...scope]);
      return;
    }
    const modeIndex = target.dataset?.supMode;
    if (modeIndex !== undefined) {
      const entry = state.bodyEntries[Number(modeIndex)];
      entry.mode = target.value; entry.manual = true;
      if (entry.mode === 'new') entry.chapterId = '';
      render();
      return;
    }
    const chapterIndex = target.dataset?.supChapter;
    if (chapterIndex !== undefined) {
      const entry = state.bodyEntries[Number(chapterIndex)];
      entry.chapterId = target.value; entry.manual = true;
      return;
    }
    if (target.matches?.('[data-sup-file]')) {
      const file = target.files?.[0];
      if (!file) return;
      if (!/\.txt$/iu.test(file.name) && file.type !== 'text/plain') { if (state.tab === 'body') state.bodyError = '请选择 .txt 文本文件。'; else state.refError = '请选择 .txt 文本文件。'; render(); return; }
      if (file.size > MAX_MATERIAL_BYTES) { const message = '文件超过 1 MiB 上限（当前 ' + file.size + ' 字节，约 ' + (file.size / (1024 * 1024)).toFixed(2) + ' MiB），未保存；请删减或拆分后再试。'; if (state.tab === 'body') state.bodyError = message; else state.refError = message; render(); return; }
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const decoded = new TextDecoder('utf-8').decode(bytes);
        if (state.tab === 'body') { state.bodyText = decoded; state.bodyError = ''; state.bodyEntry = 'file'; rebuildBody(); render(); }
        else { state.refText = decoded; state.refError = ''; state.refEntry = 'file'; render(); }
      } catch { if (state.tab === 'body') state.bodyError = '文件无法读取，请确认是文本文件。'; else state.refError = '文件无法读取，请确认是文本文件。'; render(); }
    }
  });
  root.addEventListener('click', async (event) => {
    if (event.target.closest('[data-sup-close]')) { close(); return; }
    const tab = event.target.closest('[data-sup-tab]');
    if (tab) { state.tab = tab.dataset.supTab; render(); return; }
    const entry = event.target.closest('[data-sup-entry]');
    if (entry) { if (state.tab === 'body') state.bodyEntry = entry.dataset.supEntry; else state.refEntry = entry.dataset.supEntry; render(); const input = root.querySelector('[data-sup-file]'); if (entry.dataset.supEntry === 'file') input?.click(); return; }
    const act = event.target.closest('[data-sup-act]');
    if (!act || act.disabled) return;
    const b = current();
    try {
      if (act.dataset.supAct === 'append') { close(); onAppend?.(); return; }
      if (act.dataset.supAct === 'save-body') {
        rebuildBody();
        const entries = state.bodyEntries.map((row) => ({ mode: row.mode, chapterId: row.chapterId, title: row.title, body: row.body }));
        const issues = supplementEntryIssues(b, entries);
        if (issues.length) { state.bodyError = issues[0]; render(); return; }
        state.bodyBusy = true;
        const result = await save(() => saveSupplement(b, entries));
        state.bodyBusy = false;
        close();
        notice?.('已保存' + (result?.count ? ' ' + result.count + ' 章' : '') + '；可点顶部「AI 重读」整理写作准备');
        return;
      }
      if (act.dataset.supAct === 'save-reference' || act.dataset.supAct === 'save-reference-analyze') {
        state.refBusy = true;
        const reference = await save(() => addReference(b, { title: state.refTitle, rawText: state.refText, summary: state.refSummary, scope: state.refScope }));
        state.refBusy = false;
        close();
        if (act.dataset.supAct === 'save-reference-analyze') { notice?.('已保存范文，开始分析…'); onAnalyzeReference?.(reference); }
        else notice?.('已保存范文；可稍后点「分析范文」');
        return;
      }
    } catch (error) {
      if (state.tab === 'body') state.bodyError = error?.message || '保存失败。'; else state.refError = error?.message || '保存失败。';
      render();
    }
  });
  if (presetChapterId && state.tab === 'body') {
    // 预选当前章：等用户输入内容后由映射自动使用；仅记录偏好。
    state.presetChapterId = presetChapterId;
  }
  render();
  return { close, refresh: render };
}
