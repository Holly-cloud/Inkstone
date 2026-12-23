// 写作台正式界面（方案 A 双区工作台）：左侧可编辑写作准备，右侧章节目录与正文。
// 界面文案只用直白产品用语；讨论阶段的比喻不进入用户可见文本。
import { escape, fmt, pad, badge, button } from '../shared/ui/dom.js';
import { icon } from '../shared/ui/icons.js';
import { textField, textAreaField, selectField, foldSection } from '../shared/ui/fields.js';
import { capabilityPolicy, capabilityState } from '../workspace/capability-policy.js';
import { MIGRATION_STEP_LABELS } from '../book-migration/migration-model.mjs';
import { WORKBENCH_GROUPS } from './writing-workbench.js';

const excerpt = (text, limit = 90) => { const value = String(text ?? '').trim(); return value.length > limit ? value.slice(0, limit) + '…' : value; };
const muted = (text) => '<p class="wb-note">' + escape(text) + '</p>';
const emptyLine = (text) => '<p class="wb-empty">' + escape(text) + '</p>';
const chip = (text, tone = '') => '<span class="wb-chip"' + (tone ? ' data-tone="' + escape(tone) + '"' : '') + '>' + escape(text) + '</span>';

function checkGrid(name, items, selected, disabled) {
  if (!items.length) return emptyLine('暂无可选项');
  const picked = new Set(selected ?? []);
  return '<div class="wb-check-grid">' + items.map(([id, label]) => '<label class="wb-check"><input type="checkbox" name="' + escape(name) + '" value="' + escape(id) + '"' + (picked.has(id) ? ' checked' : '') + (disabled ? ' disabled' : '') + '><span>' + escape(label) + '</span></label>').join('') + '</div>';
}

function outlineBody(book, wb) {
  const locked = wb.locked;
  if (!wb.outlineAvailable) {
    return '<div class="wb-group-copy">'
      + '<p class="wb-lead">每章写作安排还没生成。先完成「上游筹备与生成过程」里的准备，再回来修改这一章。</p>'
      + '<div class="wb-actions">' + button('打开准备进度', 'wb-secondary', { value: 'prep', style: 'toolbar' }) + '</div></div>';
  }
  const o = wb.outline;
  const peopleItems = [['', '未指定'], ...wb.people.map((row) => [row.id, row.name])];
  const placeItems = [['', '未指定'], ...wb.places.map((row) => [row.id, row.name])];
  if (o.placeId && !placeItems.some(([value]) => value === o.placeId)) placeItems.push([o.placeId, o.placeId]);
  const refs = wb.entries.map((row) => [row.id, row.name]);
  const threadItems = wb.allThreads.map((row) => [row.id, row.title]);
  const actionRows = o.actions.length
    ? o.actions.map((row, index) => '<div class="wb-action-row" data-wb-action-row data-action-index="' + index + '">'
      + selectField({ id: 'wb-action-actor-' + index, name: 'actionActor:' + index, label: '角色', items: wb.people.map((person) => [person.id, person.name]), value: row.actorId ?? '', disabled: locked })
      + textAreaField({ id: 'wb-action-text-' + index, name: 'actionText:' + index, label: '行动', value: row.action ?? '', rows: 2, disabled: locked })
      + textAreaField({ id: 'wb-action-cause-' + index, name: 'actionCause:' + index, label: '原因', value: row.cause ?? '', rows: 2, disabled: locked })
      + '</div>').join('')
    : emptyLine('还没有安排本章人物行动。');
  const actionsFold = foldSection({ title: '人物行动', hint: o.actions.length + ' 条', body: actionRows, open: false });
  const refsFold = foldSection({
    title: '引用资料与伏笔', hint: '资料 ' + o.referenceIds.length + ' · 伏笔 ' + o.threadIds.length, open: false,
    body: '<p class="wb-note">被引用的资料和本章涉及的伏笔会随本章进入生成；不勾选也会按视角与出场名字自动筛选相关人物。</p>'
      + '<p class="wb-mini-label">引用故事资料</p>' + checkGrid('referenceIds', refs, o.referenceIds, locked)
      + '<p class="wb-mini-label">涉及伏笔</p>' + checkGrid('threadIds', threadItems, o.threadIds, locked),
  });
  const formal = wb.formal;
  const metaBits = [formal ? '故事日：' + (o.day || '未指定') : '', '目标字数：' + fmt(o.goal) + ' 字'].filter(Boolean);
  return '<div class="wb-group-copy"><form class="wb-form ui-form" data-wb-form novalidate>'
    + '<p class="wb-meta-line">' + escape(metaBits.join(' · ')) + ' · 改动保存后，下一次生成或重写本章时读取。</p>'
    + textField({ id: 'wb-outline-title', name: 'title', label: '章节标题', value: o.title, maxlength: 100, disabled: locked, span: 'full' })
    + '<div class="wb-field-row">'
    + selectField({ id: 'wb-outline-pov', name: 'povId', label: '主视角', items: peopleItems, value: o.povId, disabled: locked })
    + selectField({ id: 'wb-outline-place', name: 'placeId', label: '发生地点', items: placeItems, value: o.placeId, disabled: locked })
    + (formal ? '' : textField({ id: 'wb-outline-goal', name: 'goal', label: '目标字数', value: String(o.goal || 2500), type: 'number', disabled: locked }))
    + '</div>'
    + textAreaField({ id: 'wb-outline-beat', name: 'beat', label: '本章剧情', value: o.beat, rows: 3, maxlength: 2000, disabled: locked, span: 'full', hint: '这一章要发生什么；影响本章生成与后续承接。' })
    + (formal
      ? '<div class="wb-field-row">'
        + textAreaField({ id: 'wb-outline-must', name: 'mustDeliver', label: '本章必须落地', value: o.mustDeliver, rows: 2, maxlength: 1000, disabled: locked, span: 'full' })
        + textAreaField({ id: 'wb-outline-hold', name: 'hold', label: '本章先不揭示', value: o.hold, rows: 2, maxlength: 1000, disabled: locked, span: 'full' })
        + '</div>'
      : '')
    + textAreaField({ id: 'wb-outline-brief', name: 'writingBrief', label: '写作提示', value: o.writingBrief, rows: 2, maxlength: 2000, disabled: locked, span: 'full', hint: '视角、语气、节奏等希望 AI 遵守的本章要求。' })
    + actionsFold
    + refsFold
    + '</form>'
    + '<div class="wb-actions">'
    + (formal ? button('完整编辑本章安排', 'prep-edit', { style: 'toolbar', disabled: locked, data: { kind: 'outline', outlineId: wb.chapterId } }) : button('章节设置', 'edit-chapter', { value: wb.chapterId, style: 'toolbar' }))
    + '</div></div>';
}

function worldBody(book, wb) {
  const locked = wb.locked;
  const entries = wb.entries.filter((row) => row.group !== '人物');
  const cards = entries.length
    ? '<div class="wb-entry-grid">' + entries.map((row) => '<article class="wb-entry-card">'
      + '<div class="wb-entry-head"><strong>' + escape(row.name) + '</strong>' + (row.label ? chip(row.label) : '') + '</div>'
      + '<p>' + escape(excerpt(row.description || '暂无详情。', 120)) + '</p>'
      + '<div class="wb-entry-foot">' + button('编辑', 'edit-entry', { value: row.id, style: 'ghost subtle', disabled: locked }) + '</div></article>').join('') + '</div>'
    : emptyLine('还没有世界与地点条目。');
  const editsNote = wb.edits ? '<p class="wb-note" data-wb-edits>你改过设定条目：后续正文按改动生成；重排每章写作安排后同步写作计划。</p>' : '';
  return '<div class="wb-group-copy">'
    + '<p class="wb-lead">《' + escape(book.title) + '》' + (book.genre ? ' · ' + escape(book.genre) : '') + (wb.formal ? ' · 规划 ' + wb.chapterCount + ' 章 · 每章 ' + fmt(book.production?.defaultGoal ?? wb.chapter?.goal ?? 2500) + ' 字' : '') + '</p>'
    + cards + editsNote
    + muted('世界、地点与组织条目按本章引用、视角和出场名字筛选后进入生成；内容简介、故事主线与全书指导属于上游筹备，收在下方折叠里。')
    + '<div class="wb-actions">'
    + button('编辑作品信息', 'edit-project', { style: 'toolbar', disabled: locked })
    + button('打开故事资料', 'navigate', { value: 'library', style: 'toolbar' })
    + '</div></div>';
}

function peopleBody(book, wb) {
  const locked = wb.locked;
  const people = wb.people.length
    ? '<div class="wb-person-grid">' + wb.people.map((row) => {
      const traits = row.character ?? {};
      return '<article class="wb-person-card"><div class="wb-person-head"><strong>' + escape(row.name) + '</strong>' + (row.label ? chip(row.label) : '') + '</div>'
        + '<div class="wb-traits">'
        + (traits.anchor ? '<span><b>习惯</b> ' + escape(traits.anchor) + '</span>' : '')
        + (traits.voice ? '<span><b>说话</b> ' + escape(traits.voice) + '</span>' : '')
        + (traits.arc ? '<span><b>成长</b> ' + escape(traits.arc) + '</span>' : '')
        + (row.description ? '<span><b>说明</b> ' + escape(excerpt(row.description, 100)) + '</span>' : '')
        + '</div>'
        + '<div class="wb-entry-foot">' + button('编辑', 'edit-entry', { value: row.id, style: 'ghost subtle', disabled: locked }) + '</div></article>';
    }).join('') + '</div>'
    : emptyLine('还没有人物条目。');
  const nameOf = (id) => wb.entries.find((row) => row.id === id)?.name ?? '未指定';
  const relations = wb.relations.length
    ? '<ul class="wb-line-list">' + wb.relations.map((row) => '<li class="wb-line-row"><span class="wb-line-kind">关系</span><div><strong>' + escape(nameOf(row.from) + ' → ' + nameOf(row.to)) + (row.label ? '「' + escape(row.label) + '」' : '') + '</strong>'
      + (row.description ? '<span>' + escape(excerpt(row.description, 90)) + '</span>' : '') + '</div>'
      + button('编辑', 'prep-edit', { style: 'ghost subtle', disabled: locked, data: { kind: 'world-relation', id: row.id } }) + '</li>').join('') + '</ul>'
    : emptyLine('还没有人物关系。');
  return '<div class="wb-group-copy">'
    + people
    + '<p class="wb-mini-label">人物关系</p>' + relations
    + muted('本章在场人物按视角、引用、人物行动和出场名字筛选；关系只在两端都相关时进入。')
    + '<div class="wb-actions">' + button('打开人物与关系', 'navigate', { value: 'library', style: 'toolbar' }) + '</div></div>';
}

function continuityBody(book, wb) {
  const threads = wb.threads.length
    ? '<ul class="wb-line-list">' + wb.threads.map((row) => '<li class="wb-line-row"><span class="wb-line-kind">伏笔</span><div><strong>' + escape(row.title) + '</strong>'
      + '<span>' + escape(row.position + (row.clue ? ' · ' + excerpt(row.clue, 80) : '')) + '</span></div>'
      + button('编辑', 'edit-thread', { value: row.id, style: 'ghost subtle', disabled: wb.locked }) + '</li>').join('') + '</ul>'
    : emptyLine('本章没有活跃伏笔。');
  const facts = wb.sceneFacts.length
    ? '<ul class="wb-line-list">' + wb.sceneFacts.map((row) => '<li class="wb-line-row"><span class="wb-line-kind">事实</span><div><strong>' + escape(row.claim) + '</strong>'
      + '<span>已确认 · ' + escape(row.kind) + ' · 来自第 ' + escape(row.sourceChapter) + ' 章</span></div></li>').join('') + '</ul>'
    : emptyLine('本章预计没有已确认事实进入。');
  const states = wb.incomingStates.length
    ? '<ul class="wb-line-list">' + wb.incomingStates.slice(0, 6).map((row) => '<li class="wb-line-row"><span class="wb-line-kind">角色</span><div><strong>' + escape(row.name) + '</strong>'
      + '<span>' + escape(excerpt(row.note ?? '', 90)) + '</span></div></li>').join('') + '</ul>'
    : '';
  const handoffRows = wb.confirmedHandoff?.rows?.length
    ? '<ul class="wb-line-list">' + wb.confirmedHandoff.rows.map((row) => '<li class="wb-line-row"><span class="wb-line-kind">交接</span><div><strong>' + escape(row.category || row.key) + '</strong><span>' + escape(excerpt(row.value ?? '', 100)) + '</span></div></li>').join('') + '</ul>'
    : emptyLine(wb.hasBody ? '本章还没有确认的交接记录。' : '生成正文后会自动提取本章交接、事实与角色状态。');
  const extracted = wb.characterStates.length
    ? '<p class="wb-note">本章已提取 ' + wb.characterStates.length + ' 条角色状态' + (wb.characterMentions.length ? '、' + wb.characterMentions.length + ' 条他人转述' : '') + '；可在章节资料里核对。</p>'
    : '';
  const stale = wb.stale
    ? '<div class="wb-alert" role="status"><span>事实与角色状态未更新；过期结果不会用于后续起稿。</span>' + button('重新提取事实与角色状态', 'review-reextract', { value: wb.chapterId, style: 'toolbar', disabled: wb.locked }) + '</div>'
    : '';
  return '<div class="wb-group-copy">'
    + '<p class="wb-mini-label">本章活跃伏笔</p>' + threads
    + '<p class="wb-mini-label">进入本章生成的事实</p>' + facts
    + '<p class="wb-note">已确认 ' + wb.confirmedFacts.length + ' 条事实' + (wb.pendingFacts.length ? '，待复核 ' + wb.pendingFacts.length + ' 条' : '') + '；待复核不会进入生成。</p>'
    + (states ? '<p class="wb-mini-label">本章在场角色状态</p>' + states : '')
    + '<p class="wb-mini-label">本章自动提取</p>' + handoffRows + extracted + stale
    + muted('自动提取 · 待复核不计入生成；修改正文或重新提取后这里会更新。')
    + '<div class="wb-actions">'
    + button('核对事实账本', 'ledger', { style: 'toolbar' })
    + button('章节资料', 'chapter-context', { style: 'toolbar' })
    + (wb.formal && wb.hasBody && !wb.handoffCurrent ? button('重新提取事实与角色状态', 'review-reextract', { value: wb.chapterId, style: 'toolbar', disabled: wb.locked }) : '')
    + '</div></div>';
}

function rulesBody(book, wb) {
  const rows = wb.rules.length
    ? '<ul class="wb-rule-list">' + wb.rules.map((rule) => '<li class="wb-rule-row' + (rule.enabled ? '' : ' is-off') + '"><span class="wb-rule-mark" aria-hidden="true">' + (rule.enabled ? '✓' : '') + '</span><p>' + escape(rule.text) + '</p><span class="wb-rule-state">' + (rule.enabled ? '启用' : '已停用') + '</span></li>').join('') + '</ul>'
    : emptyLine('还没有写作规则。');
  return '<div class="wb-group-copy">' + rows
    + muted('只有已保存且启用的规则会进入正文生成；停用规则不会进入模型输入。')
    + '<div class="wb-actions">' + button('管理写作规则', 'rules-open', { style: 'toolbar', disabled: wb.locked }) + '</div></div>';
}

function extrasBody(book, wb) {
  const locked = wb.locked;
  const parts = [];
  if (wb.migrationSlot) {
    const slot = wb.migrationSlot;
    const range = Array.isArray(slot.sourceRange) ? slot.sourceRange.join('–') : '';
    parts.push('<article class="wb-extra-card is-blueprint"><div class="wb-extra-head"><strong>来自旧书蓝图</strong>' + chip('正文直接输入', 'accent') + '</div>'
      + '<p>旧书第 ' + escape(range) + ' 章 → 本章' + (slot.function ? ' · 功能位「' + escape(slot.function) + '」' : '') + (slot.role ? ' · ' + escape(slot.role) : '') + '</p>'
      + '<p>' + [slot.tension ? '冲突 ' + slot.tension : '', slot.emotion ? '情绪 ' + slot.emotion : '', slot.intensity ? '强度 ' + slot.intensity : '', slot.hookOut ? '章尾钩子「' + slot.hookOut + '」' : ''].filter(Boolean).map(escape).join(' · ') + '</p>'
      + muted('旧书原文不会整本发送；约束来自已确认蓝图，不因输入预算被舍弃。') + '</article>');
  }
  parts.push('<article class="wb-extra-card"><div class="wb-extra-head"><strong>吸引读者的写法</strong>' + chip(wb.techniquesEnabled ? '已开启' : '未开启', wb.techniquesEnabled ? 'ok' : '') + chip('可选', 'warn') + '</div>'
    + '<p>' + (wb.techniqueCards.length ? '可用 ' + wb.usableCards.length + ' 张' + (wb.usedTechniques.length ? ' · 本章会带入：' + wb.usedTechniques.map((card) => card.title).join('、') : '') : '还没有技法卡') + '。最多 2 张、合计 1,200 字；超出输入预算时先舍弃。</p>'
    + '<div class="wb-actions">' + button('管理吸引读者的写法', 'techniques-open', { style: 'toolbar', disabled: locked }) + '</div></article>');
  if (wb.material) {
    const m = wb.material;
    parts.push('<article class="wb-extra-card"><div class="wb-extra-head"><strong>作品素材</strong>' + chip(m.kindLabel) + (m.usageLabel ? chip(m.usageLabel) : '') + chip('可选', 'warn') + '</div>'
      + '<p>' + escape(m.chars + ' 字 · ' + m.sectionCount + ' ' + m.unit + (m.summaryChars ? ' · 摘要 ' + m.summaryChars + ' 字' : '')) + '。只取对应本章的片段；超出输入预算时可整体舍弃。</p>'
      + '<div class="wb-actions">' + button('查看原文', 'view-material', { style: 'toolbar' }) + '</div></article>');
  }
  if (wb.migration.is && wb.migration.archived) {
    parts.push('<div class="wb-actions">' + button('打开旧书参考 · 已归档', 'wb-archive', { style: 'toolbar' }) + '</div>');
  }
  if (!wb.migrationSlot && !wb.techniqueCards.length && !wb.material) parts.unshift(emptyLine('没有补充参考；本章只使用上面的必需资料。'));
  return '<div class="wb-group-copy">' + parts.join('') + '</div>';
}

function upstreamFold(book, wb) {
  const { intro, premise, guide, story, volumes, segments, timeline, outlines } = wb.upstream;
  const storyText = story ? [story.proposition, story.conflict, story.stakes, story.opening, story.turningPoint, story.climax, story.ending].filter(Boolean).join('；') : '';
  const rows = [
    ['内容简介', intro || '未填写'],
    ['故事主线与结局', premise || storyText || '未填写'],
    ['全书写作指导', guide || '未填写'],
    ['分卷 / 分段 / 时间线', volumes.length + ' 卷 · ' + segments.length + ' 段 · ' + timeline.events.length + ' 个事件 · ' + outlines.length + ' 章安排'],
    ['准备进度', wb.formal ? (outlines.length ? outlines.length + ' / ' + wb.chapterCount + ' 章已有安排' : '尚未生成每章写作安排') : '自由写作不生成筹备'],
  ];
  return '<details class="wb-upstream"><summary><span class="wb-upstream-title">上游筹备与生成过程</span><span class="wb-upstream-hint">不直接进入正文生成</span></summary>'
    + '<div class="wb-upstream-body">'
    + muted('内容简介、故事主线与结局、全书写作指导、分卷与分段先用于生成或重排每章写作安排，再通过上面的章纲、世界观、伏笔与人物进入正文。')
    + '<dl class="wb-kv">' + rows.map(([label, value]) => '<div><dt>' + escape(label) + '</dt><dd>' + escape(excerpt(value, 140)) + '</dd></div>').join('') + '</dl>'
    + '<div class="wb-actions">'
    + button('编辑作品', 'edit-project', { style: 'toolbar', disabled: wb.locked })
    + (story ? button('编辑故事主线', 'prep-edit', { style: 'toolbar', disabled: wb.locked, data: { kind: 'story' } }) : '')
    + button('准备进度', 'wb-secondary', { value: 'prep', style: 'toolbar' })
    + button('生成结果', 'wb-secondary', { value: 'results', style: 'toolbar' })
    + button('故事资料总览', 'wb-secondary', { value: 'library', style: 'toolbar' })
    + button('完整写作准备资料', 'wb-secondary', { value: 'basics', style: 'toolbar' })
    + (wb.migration.is ? button(wb.migration.archived ? '旧书参考 · 已归档' : '旧书参考 · 进行中', 'wb-archive', { style: 'toolbar' }) : '')
    + '</div>'
    + muted('准备进度、批次记录与生成结果收在这里，不占核心写作区；点开后在右侧完整查看和编辑。')
    + '</div></details>';
}

export function workbenchPrepPanel(book, wb, { activeGroup = 'outline', prepOpen = false } = {}) {
  const active = WORKBENCH_GROUPS.some((group) => group.id === activeGroup) ? activeGroup : 'outline';
  const bodies = { outline: outlineBody, world: worldBody, people: peopleBody, continuity: continuityBody, rules: rulesBody, extras: extrasBody };
  const groups = wb.groups.map((group) => {
    const open = group.id === active;
    const body = open ? '<div class="wb-group-body">' + bodies[group.id](book, wb) + '</div>' : '';
    return '<section class="wb-group' + (open ? ' is-active' : '') + '" data-wb-group="' + escape(group.id) + '">'
      + '<button type="button" class="wb-group-head" data-action="wb-group" data-value="' + escape(group.id) + '" aria-expanded="' + open + '">'
      + '<span class="wb-group-no">' + escape(group.no) + '</span><span class="wb-group-name">' + escape(group.name) + '</span>'
      + '<span class="wb-scope" data-tone="' + escape(group.tone) + '">' + escape(group.scope) + '</span>'
      + '<span class="wb-group-brief">' + escape(group.brief) + '</span>'
      + '<span class="wb-chev" aria-hidden="true">›</span></button>' + body + '</section>';
  }).join('');
  const migrationNote = wb.migration.is && !wb.migration.archived
    ? '<div class="wb-alert is-warn" role="status"><span>新建阶段：旧书分析与新书设定还没完成，完成后这里回到写作准备与正文。</span>' + button('继续迁书', 'wb-archive', { style: 'toolbar' }) + '</div>'
    : '';
  return '<aside class="wb-prep' + (prepOpen ? ' is-open' : '') + '" id="wbPrep" aria-label="写作准备">'
    + '<div class="wb-prep-head"><div class="wb-prep-head-row"><div class="wb-prep-head-main">'
    + '<p class="wb-eyebrow">' + icon('pen') + '写作准备' + chip('直接进入正文', 'accent') + '</p>'
    + '<h1 class="wb-prep-title">' + (wb.chapterIndex ? '第 ' + wb.chapterIndex + ' 章的写作准备' : '写作准备') + '</h1></div>'
    + button('', 'wb-prep-close', { graphic: 'close', style: 'icon-button wb-prep-close', title: '关闭写作准备' }) + '</div>'
    + '<p class="wb-prep-sub">只列直接参与正文生成的资料；保存后在下一次生成或重写本章时读取，不覆盖已有正文。</p></div>'
    + '<div class="wb-scroll">' + migrationNote + groups + upstreamFold(book, wb) + '</div>'
    + '<div class="wb-prep-foot"><p class="wb-foot-note" data-wb-save-note role="status">已保存 · 生成时读取<br>修改不覆盖已有正文</p>'
    + button('保存修改', 'wb-save-prep', { style: 'primary small wb-save', disabled: true }) + '</div></aside>';
}

export function workbenchBodyHeader(book, wb, { flags = {}, desktop = false, closing = false, reviewMode = false, consoleOpen = false } = {}) {
  const current = wb.chapter;
  if (!current) return '';
  const baseState = capabilityState(book, current, { desktop, closing, ...flags, editLocked: wb.locked });
  const batch = book.production?.writingBatch;
  const running = batch?.state === 'running';
  const generating = running && batch.chapterIds?.[batch.cursor] === current.id;
  const resumable = ['paused', 'blocked', 'interrupted'].includes(batch?.state) && batch.cursor < batch.chapterIds.length;
  const nextChapter = wb.body.nextChapterId ? book.chapters.find((row) => row.id === wb.body.nextChapterId) : null;
  const nextDone = Boolean(nextChapter && (nextChapter.state === '已完成' || nextChapter.body?.trim()));
  let primary = null;
  if (wb.formal) {
    if (running) {
      const decision = capabilityPolicy('production-write-pause', baseState, 'confirm');
      if (decision.visible) primary = { label: '暂停正文生成', action: 'production-write-pause', value: book.id, disabled: !decision.clickable };
    }
    if (!primary && resumable) {
      const decision = capabilityPolicy('production-resume', baseState, 'confirm');
      if (decision.visible && decision.clickable) primary = { label: '继续正文生成', action: 'production-resume', value: book.id, disabled: false };
    }
    if (!primary) {
      const done = wb.status === '已完成' || current.state === '已完成';
      if (!done) {
        const decision = capabilityPolicy('production-single', capabilityState(book, current, { ...baseState, canStart: !current.body.trim() && current.state !== '已完成' }), 'confirm');
        primary = { label: '从写作准备生成本章', action: 'wb-generate-chapter', value: current.id, disabled: !decision.clickable };
      } else if (nextChapter) {
        if (nextDone) primary = { label: '下一章 · 第 ' + wb.body.nextChapterNumber + ' 章', action: 'write', value: nextChapter.id, disabled: false };
        else {
          const decision = capabilityPolicy('production-single', capabilityState(book, nextChapter, { desktop, closing, ...flags, editLocked: wb.locked, canStart: true }), 'confirm');
          primary = { label: '生成下一章 · 第 ' + wb.body.nextChapterNumber + ' 章', action: 'wb-generate-next', value: nextChapter.id, disabled: !decision.clickable };
        }
      } else primary = { label: '已到最后一章', action: '', value: '', disabled: true };
    }
  } else if (!wb.hasBody) {
    primary = { label: '从写作准备生成本章', action: 'wb-generate-free', value: current.id, disabled: false };
  } else if (nextChapter) {
    primary = nextDone
      ? { label: '下一章 · 第 ' + wb.body.nextChapterNumber + ' 章', action: 'write', value: nextChapter.id, disabled: false }
      : { label: '生成下一章 · 第 ' + wb.body.nextChapterNumber + ' 章', action: 'wb-generate-next', value: nextChapter.id, disabled: false };
  } else primary = { label: '已到最后一章', action: '', value: '', disabled: true };
  const review = wb.body.reviewVisible
    ? button(reviewMode ? '结束修改' : '我要修改', 'review-toggle', { graphic: 'pen', style: 'toolbar wb-review', title: reviewMode ? '回到正文' : '在正文里划选文字写批注或修改意见', pressed: reviewMode })
    : '';
  const meta = '第 ' + wb.chapterIndex + ' / ' + wb.chapterCount + ' 章 · ' + fmt(wb.body.words) + ' / ' + fmt(wb.body.goal) + ' 字 · ' + (wb.formal ? (wb.hasBody ? '正文已自动应用' : '写作准备已备好，可生成') : (wb.hasBody ? '可直接修改或批阅' : '还没有正文'));
  return '<header class="wb-body-head"><div class="wb-body-head-main">'
    + '<p class="wb-body-eyebrow">' + icon('sparkle') + '正文</p>'
    + '<div class="wb-body-title-row"><h1 class="wb-body-title">第 ' + wb.chapterIndex + ' 章 · ' + escape(current.title) + '</h1>'
    + badge(generating ? '生成中' : wb.status, 'chapter-state') + '</div>'
    + '<p class="wb-body-meta">' + escape(meta) + '</p></div>'
    + '<div class="wb-body-actions">'
    + button(consoleOpen ? '收起章节操作' : '章节操作', 'wb-console-toggle', { style: 'toolbar wb-console-toggle', pressed: consoleOpen, title: '打开章节操作：重写、批量生成、重新提取与续篇' })
    + review
    + (primary.action ? button(primary.label, primary.action, { value: primary.value || undefined, style: 'primary wb-primary', disabled: primary.disabled }) : button(primary.label, '', { style: 'primary wb-primary', disabled: true }))
    + '</div></header>';
}

function workbenchAlerts(book, wb) {
  const batch = book.production?.writingBatch;
  const items = [];
  if (batch?.state === 'running') {
    const current = batch.chapterIds?.[batch.cursor] === wb.chapterId;
    items.push('<div class="wb-alert is-running" role="status"><span class="task-dot" aria-hidden="true"></span><span>' + (current ? '正在生成本章正文…' : '正在生成其他章节正文…') + '完成后自动写入最新正文，并自动提取事实与角色状态。</span></div>');
  } else if (batch?.reason && ['paused', 'blocked', 'interrupted'].includes(batch.state)) {
    items.push('<div class="wb-alert is-warn" role="status"><span>' + escape(batch.reason) + '</span></div>');
  }
  if (wb.locked) items.push('<div class="wb-alert" role="status"><span>' + escape(wb.lockMessage) + '</span></div>');
  return items.length ? '<div class="wb-alerts">' + items.join('') + '</div>' : '';
}

export function migrationArchiveDrawer(book, vm, wb) {
  const m = book.migration ?? {};
  const source = m.source ?? {};
  const profile = m.profile ?? vm?.profile ?? {};
  const confirmed = m.confirmedMapping ?? {};
  const chapters = vm?.chapters ?? [];
  const targets = Array.isArray(confirmed.chapterTargets) ? confirmed.chapterTargets : [];
  const target = targets.find((row) => row.chapterId === wb.chapterId) ?? targets[Math.max(0, wb.chapterIndex - 1)] ?? null;
  const archived = wb.migration.archived;
  const stateLabel = archived ? '已归档' : '进行中';
  const profileCounts = [
    ['旧书剧情段落', profile.structure?.segments?.length ?? 0],
    ['每章起伏与悬念', profile.rhythm?.chapters?.length ?? 0],
    ['读者期待与回报', profile.payoffChains?.length ?? 0],
    ['角色作用', profile.roleSlots?.length ?? 0],
  ].map(([label, value]) => '<div><dt>' + label + '</dt><dd>' + value + ' 条</dd></div>').join('');
  const chapterList = chapters.length
    ? '<ol class="wb-chapter-index">' + chapters.map((row) => '<li><span>第 ' + (row.index + 1) + ' 章</span><strong>' + escape(row.title ?? '未命名') + '</strong><em>' + fmt(row.words ?? 0) + ' 字</em></li>').join('') + '</ol>'
    : '<p class="wb-note">章节索引还在读取；可稍后再打开，或在迁书档案里查看。</p>';
  const targetHtml = target
    ? '<div class="wb-blueprint-card"><div class="wb-extra-head"><strong>旧书第 ' + escape((target.sourceRange ?? []).join('–')) + ' 章 → 新书第 ' + wb.chapterIndex + ' 章</strong>' + chip('已并入写作准备', 'accent') + '</div>'
      + '<dl class="wb-kv">'
      + '<div><dt>功能位</dt><dd>' + escape([target.function, target.role].filter(Boolean).join(' · ') || '未指定') + '</dd></div>'
      + '<div><dt>情绪与节奏</dt><dd>' + escape([target.emotion, target.tension, target.intensity ? '强度 ' + target.intensity : ''].filter(Boolean).join(' · ') || '未指定') + '</dd></div>'
      + '<div><dt>章尾钩子</dt><dd>' + escape(target.hookOut || '未指定') + '</dd></div>'
      + '<div><dt>进入方式</dt><dd>随本章章纲直接进入正文输入，不因输入预算舍弃</dd></div>'
      + '</dl><p class="wb-note">写作时不需要再打开旧书；要改约束，请改新书的章纲或上游设定，旧书原文保持只读。</p></div>'
    : '<p class="wb-note">当前章没有对应的蓝图落点。</p>';
  return '<div class="wb-overlay" role="presentation">'
    + '<button type="button" class="wb-overlay-hit" data-action="wb-archive-close" aria-label="关闭旧书参考"></button>'
    + '<aside class="wb-drawer wb-archive-drawer" role="dialog" aria-modal="true" aria-labelledby="wb-archive-title">'
    + '<header class="wb-drawer-head"><div><p class="wb-drawer-eyebrow">旧书参考 / ' + (archived ? '已归档' : '新建阶段') + '</p>'
    + '<div class="wb-drawer-title-row"><h2 class="wb-drawer-title" id="wb-archive-title">《' + escape(book.title) + '》旧书参考</h2>' + chip(stateLabel, archived ? '' : 'warn') + '</div></div>'
    + button('', 'wb-archive-close', { graphic: 'close', style: 'icon-button', title: '关闭' }) + '</header>'
    + '<div class="wb-drawer-body">'
    + '<p class="wb-drawer-lead">' + (archived ? '迁书只在新书建立时运作。完成后旧书原文、分章索引、旧书分析与蓝图映射只读保留在这里，不再占写作主区；各章约束已落在「补充参考」里。' : '新建阶段还在进行：先完成旧书分析、新书设定与蓝图确认。完成后这一栏会归档，主结构回到写作准备与正文。') + '</p>'
    + '<section class="wb-drawer-section"><h3>旧书原文与分章索引</h3><div class="wb-archive-card"><div><strong>' + escape(source.fileName || (chapters.length ? '旧书原稿' : '尚未导入旧书')) + '</strong>'
    + '<p>' + (source.chapterCount || chapters.length ? (source.chapterCount || chapters.length) + ' 章 · ' + fmt(source.charCount ?? 0) + ' 字 · ' : '') + (source.copyState === 'cleared' ? '旧书副本已删除' : '只读保留，不参与正文全文发送') + '</p></div></div>'
    + chapterList + '</section>'
    + '<section class="wb-drawer-section"><h3>旧书分析（AI 读书）</h3><dl class="wb-kv">' + profileCounts
    + '<div><dt>结构版本</dt><dd>' + (profile.confirmedAt ? '第 ' + escape(profile.version ?? 1) + ' 版 · 已确认' : '尚未确认') + '</dd></div></dl>'
    + (m.analysis?.state ? '<p class="wb-note">AI 读书状态：' + escape({ running: '进行中', paused: '已暂停', failed: '未完成', done: '已完成' }[m.analysis.state] ?? m.analysis.state) + ' · 已调用 ' + escape(m.analysis.usedCalls ?? 0) + ' 次</p>' : '') + '</section>'
    + '<section class="wb-drawer-section"><h3>蓝图映射与新书设定</h3>'
    + (confirmed.confirmedAt
      ? '<dl class="wb-kv"><div><dt>新题材</dt><dd>' + escape(confirmed.newGenre || '未填写') + '</dd></div><div><dt>主线与结局</dt><dd>' + escape(excerpt(confirmed.premise || '', 160)) + '</dd></div><div><dt>改写方式</dt><dd>' + escape(confirmed.strategy || '未填写') + '</dd></div><div><dt>章数落点</dt><dd>' + targets.length + ' 章已映射</dd></div></dl>'
      : '<p class="wb-note">新书设定还没确认；请在迁书流程里完成。</p>')
    + '<p class="wb-mini-label">第 ' + wb.chapterIndex + ' 章用到的蓝图约束</p>' + targetHtml
    + '<div class="wb-actions">'
    + button('到写作准备查看本章约束', 'wb-archive-to-extras', { style: 'toolbar' })
    + (archived ? button('打开迁书档案与设置', 'wb-secondary', { value: 'migration', style: 'toolbar' }) : button('关闭并继续迁书', 'wb-archive-close', { style: 'toolbar' }))
    + '</div></section>'
    + '<details class="wb-drawer-fold"><summary>保留的旧书数据（只读）</summary><p>旧书原文与分章索引、旧书分析结果、已确认的新书设定与蓝图映射都保存在本机作品里；写作侧只使用已经落到各章的约束，不复制一份资料库。</p></details>'
    + '</div></aside></div>';
}

function workbenchSecondaryDrawer(html, activeGroup) {
  return '<div class="wb-overlay" role="presentation">'
    + '<button type="button" class="wb-overlay-hit" data-action="wb-secondary-close" aria-label="关闭写作准备资料"></button>'
    + '<aside class="wb-drawer wb-secondary-drawer" role="dialog" aria-modal="true" aria-label="上游筹备与生成过程">'
    + '<header class="wb-drawer-head"><div><p class="wb-drawer-eyebrow">写作台 · 次级入口</p><h2 class="wb-drawer-title">上游筹备与生成过程</h2></div>'
    + button('', 'wb-secondary-close', { graphic: 'close', style: 'icon-button', title: '关闭' }) + '</header>'
    + '<div class="wb-drawer-body">' + html + '</div></aside></div>';
}

export function workbenchPage(book, wb, {
  bodyHtml = '', activeGroup = 'outline', prepOpen = false, archiveOpen = false, archiveVm = null,
  secondaryOpen = false, secondaryHtml = '', consoleOpen = false, headerOpts = {},
} = {}) {
  return '<div class="wb' + (prepOpen ? ' wb-prep-open' : '') + (consoleOpen ? ' wb-console-open' : '') + '" data-wb tabindex="-1">'
    + workbenchPrepPanel(book, wb, { activeGroup, prepOpen })
    + '<button type="button" class="wb-prep-backdrop" data-action="wb-prep-close" aria-label="关闭写作准备" tabindex="-1"></button>'
    + '<section class="wb-body" aria-label="正文">'
    + workbenchBodyHeader(book, wb, { ...headerOpts, consoleOpen })
    + workbenchAlerts(book, wb)
    + '<div class="wb-body-stage">' + bodyHtml + '</div>'
    + '</section>'
    + (archiveOpen ? migrationArchiveDrawer(book, archiveVm, wb) : '')
    + (secondaryOpen ? workbenchSecondaryDrawer(secondaryHtml, activeGroup) : '')
    + '</div>';
}

export function workbenchMigrationStage(book, vm, wb) {
  return '<div class="wb wb-migration" data-wb tabindex="-1">'
    + '<div class="page-shell prep-shell wb-migration-shell"><div class="page-main" tabindex="-1"><section class="page-body prep-main wb-migration-stage" aria-label="新建阶段：参考旧书写新书">'
    + '<div class="wb-migration-head"><p class="wb-eyebrow">新建阶段 · ' + escape(MIGRATION_STEP_LABELS[Math.max(0, wb.migration.step - 1)] ?? '') + '</p>'
    + '<p class="wb-prep-sub">这一步只在新书建立时进行；完成后旧书参考会归档到右上角，主界面回到写作准备与正文。</p></div>'
    + vm + '</section></div></div></div>';
}
