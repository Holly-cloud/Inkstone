import { escape, fmt, button } from '../shared/ui/dom.js';
import { formalDisplayText } from './formal-copy.js';
import { strategyPlain } from './prep-ui.js';

export const STORY_FIELDS = [['核心主题', 'proposition'], ['主要冲突', 'conflict'], ['失败代价', 'stakes'], ['故事开局', 'opening'], ['关键转折', 'turningPoint'], ['故事高潮', 'climax'], ['故事结局', 'ending']];
export const RESULT_TABS = [['story', '故事主线'], ['world', '人物与世界设定'], ['timeline', '事件与伏笔'], ['volumes', '分卷'], ['segments', '按剧情分段'], ['outlines', '每章写作安排']];
export const STAGE_LABELS = { story: '故事主线', world: '人物与世界设定', timeline: '事件与伏笔', volumes: '分卷', segments: '按剧情分段', outlines: '每章写作安排' };

export function resolvePlanValue(book, key) {
  const p = book.production ?? {};
  const pending = p.pendingPlan, plan = p.plan;
  if (key === 'outlines') return pending?.outlines?.length ? pending.outlines : (plan?.outlines?.length ? plan.outlines : null);
  if (key === 'segments') return pending?.segments ?? (pending?.segmentDraft?.length ? pending.segmentDraft : null) ?? plan?.segments ?? null;
  return pending?.[key] ?? plan?.[key] ?? null;
}
export function resolveTimeline(book) {
  const value = resolvePlanValue(book, 'timeline') ?? {};
  const events = (Array.isArray(value.events) ? value.events : []).filter((row) => row && typeof row === 'object');
  const threads = (Array.isArray(value.threads) ? value.threads : []).filter((row) => row && typeof row === 'object');
  return { events, threads };
}
export function sortTimelineEvents(book, events) {
  const order = new Map((book.chapters ?? []).map((chapter, index) => [chapter.id, index + 1]));
  const num = (id) => order.get(id) ?? 0;
  return [...events].sort((a, b) => (a.day ?? 0) - (b.day ?? 0) || num(a.chapterId) - num(b.chapterId));
}
export function sortedOutlines(book, outlines) {
  const order = new Map((book.chapters ?? []).map((chapter, index) => [chapter.id, index + 1]));
  const num = (id) => order.get(id) ?? 0;
  return [...outlines].sort((a, b) => num(a.id) - num(b.id));
}
export function worldGroups(entries) {
  return [...Map.groupBy(entries, (row) => row.group || '其他')];
}

function kv(rows) {
  return '<dl class="prep-kv">' + rows.filter((row) => row && row[1] !== undefined && row[1] !== null && row[1] !== '').map(([label, value]) => '<div class="prep-kv-row"><dt>' + escape(label) + '</dt><dd>' + value + '</dd></div>').join('') + '</dl>';
}
function dcard(title, body, sub = '') {
  return '<article class="prep-dcard">' + (title ? '<div class="prep-dcard-head"><h3>' + escape(title) + '</h3>' + (sub ? '<span class="prep-dcard-sub">' + sub + '</span>' : '') + '</div>' : '') + body + '</article>';
}
function tags(items) {
  return '<span class="prep-tags">' + items.map((item) => '<span class="prep-tag">' + escape(item) + '</span>').join('') + '</span>';
}
function closureText(intent) {
  return intent === 'close' ? '已安排回收' : intent === 'carry' ? '留给续篇' : '未安排';
}
function chapterLabel(book, id) {
  const index = (book.chapters ?? []).findIndex((chapter) => chapter.id === id);
  return index >= 0 ? '第 ' + (index + 1) + ' 章' : '未指定章节';
}

function migrationProfile(book, vm) {
  return vm?.profile ?? book.migration?.profile ?? null;
}
function mappingState(book, vm) {
  const m = book.migration ?? {};
  const confirmed = m.confirmedMapping;
  const draft = confirmed?.reconstruction ?? vm?.mappingDraft ?? m.mapping?.draft ?? {};
  const settings = m.mapping?.settings ?? {};
  return {
    version: confirmed?.mappingVersion ?? m.mapping?.version ?? 1,
    confirmedAt: confirmed?.confirmedAt ?? '',
    profileHash: confirmed?.profileHash ?? m.profile?.hash ?? '',
    newGenre: confirmed?.newGenre ?? settings.newGenre ?? '',
    premise: confirmed?.premise ?? settings.premise ?? '',
    worldDirection: confirmed?.worldDirection ?? settings.worldDirection ?? '',
    protagonist: confirmed?.protagonist ?? settings.protagonist ?? '',
    charactersText: confirmed?.characters ?? settings.characters ?? '',
    forbidden: confirmed?.forbidden ?? settings.forbidden ?? '',
    strategy: confirmed?.strategy ?? settings.strategy ?? '',
    worldRules: draft.worldRules ?? [], conflict: draft.conflict ?? '', solutions: draft.solutions ?? '', costs: draft.costs ?? '', consequences: draft.consequences ?? '',
    characters: draft.characters ?? [], payoffDesign: draft.payoffDesign ?? [], notes: draft.notes ?? '',
    targets: confirmed?.chapterTargets ?? vm?.targetPreview?.targets ?? [],
  };
}

function blueprintBody(vm, section) {
  const profile = vm?.profile;
  if (!profile) return '';
  const segments = profile.structure?.segments ?? [];
  const rhythm = profile.rhythm?.chapters ?? [];
  const chains = profile.payoffChains ?? [];
  const roles = profile.roleSlots ?? [];
  const gaps = profile.knowledge?.gaps ?? [];
  if (section === 'rhythm') {
    const groups = [];
    for (let i = 0; i < rhythm.length; i += 5) groups.push(rhythm.slice(i, i + 5));
    return groups.map((group, gi) => '<details class="prep-acc prep-drawer-fold"' + (gi === 0 ? ' open' : '') + '><summary><span class="prep-acc-title">旧书第 ' + group[0].index + '–' + group[group.length - 1].index + ' 章</span><span class="prep-acc-meta">' + group.length + ' 章</span><span class="prep-acc-right"></span></summary><div class="prep-acc-body">' + group.map((row) => dcard('旧书第 ' + row.index + ' 章', kv([
      ['强度与冲突走向', '强度 <strong>' + escape(row.intensity) + '</strong> · ' + escape(row.tension ?? '')],
      ['情绪', escape(row.emotion ?? '')], ['开头悬念', escape(row.hookIn ?? '')], ['结尾悬念', escape(row.hookOut ?? '')],
      ['压力来源', escape(row.pressure ?? '')], ['章节结果', escape(row.payoff ?? '')]
    ]), '强度 ' + escape(row.intensity))).join('') + '</div></details>').join('');
  }
  if (section === 'chains') return chains.map((row) => dcard(row.id + ' · ' + (row.type ?? ''), kv([
    ['铺垫', escape(row.setup ?? '')], ['压抑', escape(row.pressure ?? '')], ['回报', escape(row.payoff ?? '')], ['升级', escape(row.upgrade ?? '')],
    ['读者期待', escape(row.expectation ?? '')], ['出现位置', escape(row.interval ?? '')], ['作用', escape(row.effect ?? '')]
  ]), escape(row.interval ?? ''))).join('');
  if (section === 'roles') return roles.map((row) => dcard(row.function ?? row.id, kv([
    ['想要什么', escape(row.motivation ?? '')], ['遇到什么阻碍', escape(row.obstacle ?? '')], ['成长变化', escape(row.arc ?? '')],
    ['说话风格', escape([row.voice?.sentenceLength, row.voice?.directness, row.voice?.emotionality].filter(Boolean).join(' / '))]
  ]), '编号 ' + escape(row.id))).join('');
  if (section === 'gaps') {
    const roleNames = new Map(roles.map((row) => [row.id, row.function ?? row.id]));
    return gaps.map((row) => dcard(row.id + ' · 读者多知道的事', kv([
      ['知道的人', tags(String(row.whoKnowsSlot ?? '').split(',').map((id) => id.trim()).filter(Boolean).map((id) => roleNames.get(id) ?? id))],
      ['读者多知道什么', escape(row.readerAdvantage ?? '')], ['何时告诉读者', escape(row.revealAt ?? '')], ['保留到哪章再揭晓', escape(row.holdUntil ?? '')]
    ]))).join('');
  }
  return segments.map((row) => dcard(row.id + ' · ' + (row.role ?? ''), kv([
    ['旧书章节', '第 ' + escape((row.sourceRange ?? []).join('–')) + ' 章'], ['段落作用', escape(row.role ?? '')], ['内容要点', escape(row.function ?? '')], ['转折变化', escape(row.turn ?? '')]
  ]), '旧书第 ' + escape((row.sourceRange ?? []).join('–')) + ' 章')).join('');
}

const BP_SECTIONS = [['segments', '按剧情分段'], ['rhythm', '每章起伏与悬念'], ['chains', '读者期待与回报'], ['roles', '角色作用与说话风格'], ['gaps', '读者多知道的事']];
function bpSummary(vm, section) {
  const profile = vm?.profile ?? {};
  return {
    segments: profile.structure?.segments?.length ?? 0,
    rhythm: profile.rhythm?.chapters?.length ?? 0,
    chains: profile.payoffChains?.length ?? 0,
    roles: profile.roleSlots?.length ?? 0,
    gaps: profile.knowledge?.gaps?.length ?? 0
  }[section] ?? 0;
}

function threadsBody(book, display, editBtn) {
  const { threads } = resolveTimeline(book);
  return threads.map((row) => dcard((row.id ? row.id + ' · ' : '') + display(row.title ?? ''), kv([
    ['埋在哪', chapterLabel(book, row.setupId) + ' · ' + escape(display(row.clue ?? ''))],
    ['在哪回收', (row.payoffId ? chapterLabel(book, row.payoffId) : closureText(row.closureIntent)).toString().replace(/</g, '&lt;') + ' · ' + escape(display(row.secret ?? ''))],
    ['是否收尾', escape(closureText(row.closureIntent))]
  ]) + (editBtn ? '<div class="prep-footer">' + editBtn('timeline-thread', { id: row.id }) + '</div>' : ''))).join('');
}

function contentFor(book, drawer, ctx) {
  const display = formalDisplayText(book);
  const vm = ctx?.migrationVm ?? null;
  const locked = Boolean(ctx?.locked);
  const editBtn = (kind, data = {}) => button('编辑', 'prep-edit', { style: 'toolbar', disabled: locked, data: { kind, ...data } });
  if (drawer.type === 'blueprint') {
    const section = BP_SECTIONS.some(([key]) => key === drawer.section) ? drawer.section : 'segments';
    const label = BP_SECTIONS.find(([key]) => key === section)[1];
    const profile = vm?.profile ?? {};
    const chips = BP_SECTIONS.map(([key, name]) => '<button type="button" class="prep-chip" data-action="prep-drawer" data-drawer="blueprint" data-section="' + key + '" aria-pressed="' + (key === section) + '">' + escape(name) + ' · ' + bpSummary(vm, key) + '</button>').join('');
    return {
      eyebrow: '参考旧书写新书 · AI 读书 · 已确认内容（只能查看）',
      title: '旧书结构 · ' + label,
      html: '<p class="prep-drawer-lead">旧书结构共 ' + (profile.structure?.segments?.length ?? 0) + ' 个剧情段落、' + (profile.rhythm?.chapters?.length ?? 0) + ' 章起伏与悬念、' + (profile.payoffChains?.length ?? 0) + ' 条读者期待与回报、' + (profile.roleSlots?.length ?? 0) + ' 个角色作用、' + (profile.knowledge?.gaps?.length ?? 0) + ' 条读者多知道的事。旧书原文与分章索引保持只读。</p>'
        + '<div class="prep-chip-row">' + chips + '</div>' + blueprintBody(vm, section)
    };
  }
  if (drawer.type === 'seg') {
    const segments = vm?.profile?.structure?.segments ?? [];
    const index = Math.max(0, Math.min(segments.length - 1, Number(drawer.index) || 0));
    const row = segments[index];
    if (!row) return { eyebrow: '参考旧书写新书 · 旧书结构', title: '故事分段', html: '<p class="prep-drawer-lead">没有可显示的分段。</p>' };
    const range = (row.sourceRange ?? []).join('–');
    const nav = '<div class="prep-drawer-nav"><button type="button" class="button toolbar" data-action="prep-drawer" data-drawer="seg" data-index="' + (index - 1) + '"' + (index === 0 ? ' disabled' : '') + '>← 上一段</button><span class="prep-acc-meta">' + (index + 1) + ' / ' + segments.length + '</span><button type="button" class="button toolbar" data-action="prep-drawer" data-drawer="seg" data-index="' + (index + 1) + '"' + (index === segments.length - 1 ? ' disabled' : '') + '>下一段 →</button></div>';
    return {
      eyebrow: '参考旧书写新书 · 旧书结构 · 按剧情分段',
      title: (row.id ?? '') + ' · ' + (row.role ?? ''),
      html: dcard('旧书第 ' + range + ' 章', kv([['段落作用', escape(row.role ?? '')], ['内容要点', escape(row.function ?? '')], ['转折变化', escape(row.turn ?? '')]]), '<span class="prep-seg-id">' + escape(row.id ?? '') + '</span>') + nav
    };
  }
  if (drawer.type === 'chapters') {
    const chapters = ctx?.migrationVm?.chapters ?? [];
    const list = chapters.length
      ? '<ul class="prep-mini-list">' + chapters.map((row) => '<li class="prep-mini-row"><span class="prep-mini-n">第 ' + (row.index + 1) + ' 章</span><span>' + escape(row.title ?? '') + '</span><span class="prep-mini-w">' + fmt(row.words ?? 0) + ' 字</span></li>').join('') + '</ul>'
      : '<p class="prep-drawer-lead">章节清单还在读取，请关闭后稍等再打开。</p>';
    return {
      eyebrow: '参考旧书写新书 · 导入旧书',
      title: '章节清单 · ' + (chapters.length || book.migration?.source?.indexCount || book.migration?.source?.chapterCount || 0) + ' 章',
      html: '<p class="prep-drawer-lead">旧书原文与分章索引保持只读；合并、拆分、改标题等编辑只在确认旧书结构前提供，不会改动你的原文件。</p>' + list
    };
  }
  if (drawer.type === 'mapping-plan' || drawer.type === 'mapping-characters' || drawer.type === 'mapping-payoffs' || drawer.type === 'mapping-targets') {
    const m = mappingState(book, vm);
    if (drawer.type === 'mapping-plan') {
      return {
        eyebrow: '参考旧书写新书 · 新书设定',
        title: '完整新书设定 · 第 ' + m.version + ' 版',
        html: '<p class="prep-drawer-lead">' + (m.confirmedAt ? '已确认的新书设定，可继续编辑；保存即更新当前设定，不会自动改写已生成计划或正文。' : '这是当前的新书设定草案。') + '以下是新书设定全文。</p>' + (m.confirmedAt ? '<div class="prep-footer"><button type="button" class="button toolbar" data-action="migration-edit-confirmed">编辑新书设定</button></div>' : '')
          + dcard('新书设定', kv([['新题材', escape(m.newGenre)], ['新书的主线与结局', escape(display(m.premise))], ['世界设定方向', escape(m.worldDirection)], ['主角起点', escape(m.protagonist)], ['主要角色方向', escape(m.charactersText)], ['不想保留的旧书内容', escape(m.forbidden)], ['改写方式', escape(strategyPlain(m.strategy))]]))
          + dcard('新书的世界规则 · ' + m.worldRules.length + ' 条', '<ol class="prep-rule-list">' + m.worldRules.map((item) => '<li>' + escape(item) + '</li>').join('') + '</ol>')
          + dcard('主要冲突', '<p>' + escape(m.conflict) + '</p>') + dcard('如何解决', '<p>' + escape(m.solutions) + '</p>')
          + dcard('胜利的代价', '<p>' + escape(m.costs) + '</p>') + dcard('留下的影响', '<p>' + escape(m.consequences) + '</p>')
          + (m.notes ? dcard('作者说明', '<p>' + escape(m.notes) + '</p>') : '')
          + dcard('版本信息', kv([['设定版本', '第 ' + m.version + ' 版' + (m.profileHash ? ' · 旧书结构校验码 ' + escape(m.profileHash) : '')], ['确认时间', m.confirmedAt ? escape(m.confirmedAt) : '尚未确认']]))
      };
    }
    if (drawer.type === 'mapping-characters') {
      return {
        eyebrow: '参考旧书写新书 · 新书设定 · 角色作用',
        title: '角色作用 · ' + m.characters.length + ' 个',
        html: '<p class="prep-drawer-lead">对应旧书里的角色分工，已经换成新书的角色名、想要什么、遇到的困难与成长变化。</p>'
          + m.characters.map((row) => dcard(row.name || '未命名角色', kv([['想要什么', escape(row.motivation ?? '')], ['遇到什么阻碍', escape(row.obstacle ?? '')], ['成长变化', escape(row.arc ?? '')]]), row.slotId ? '旧书角色编号 ' + escape(row.slotId) : '')).join('')
      };
    }
    if (drawer.type === 'mapping-payoffs') {
      return {
        eyebrow: '参考旧书写新书 · 新书设定 · 读者期待与回报',
        title: '读者期待与回报 · ' + m.payoffDesign.length + ' 条',
        html: '<p class="prep-drawer-lead">对应旧书里的读者期待与回报，已经换成新书的铺垫、压抑、回报与升级。</p>'
          + m.payoffDesign.map((row) => dcard('期待与回报 ' + (row.chainId ?? ''), kv([['铺垫', escape(row.setup ?? '')], ['压抑', escape(row.pressure ?? '')], ['回报', escape(row.payoff ?? '')], ['升级', escape(row.upgrade ?? '')]]))).join('')
      };
    }
    return {
      eyebrow: '参考旧书写新书 · 新书设定 · 每章写作安排',
      title: '每章写作安排 · ' + m.targets.length + ' 章',
      html: '<p class="prep-drawer-lead">把旧书的起伏与悬念对应到新书的每一章，方便检查高潮位置和强度分布；只作预览，不会改动正文。</p>'
        + m.targets.map((target) => dcard('第 ' + target.chapterIndex + ' 章', kv([
          ['旧书章节', '旧书第 ' + escape((target.sourceRange ?? []).join('–')) + ' 章'], ['段落作用', escape(target.role ?? '')], ['旧书内容要点', escape(target.function ?? '')],
          ['冲突走向与情绪', escape((target.tension ?? '') + ' · ' + (target.emotion ?? ''))], ['开头悬念', escape(target.hookIn ?? '')], ['结尾悬念', escape(target.hookOut ?? '')],
          ['这一章的看点', escape((target.payoffTypes ?? []).join('；'))]
        ]), '旧书第 ' + escape((target.sourceRange ?? []).join('–')) + ' 章 · 强度 ' + escape(target.intensity ?? ''))).join('')
    };
  }
  if (drawer.type === 'story-field') {
    const value = resolvePlanValue(book, 'story') ?? {};
    const entry = STORY_FIELDS.find(([, key]) => key === drawer.field);
    const text = entry ? String(display(value[entry[1]] ?? '')).trim() : '';
    return { eyebrow: '生成结果 · 故事主线', title: entry ? entry[0] : '故事主线', html: dcard('', '<p class="prep-drawer-full' + (text ? '' : ' is-empty') + '">' + escape(text || '这一项暂缺。') + '</p>') + '<div class="prep-footer">' + editBtn('story') + '</div>' };
  }
  if (drawer.type === 'world-entry') {
    const world = resolvePlanValue(book, 'world') ?? {};
    const entries = (Array.isArray(world.entries) ? world.entries : []).filter((row) => row && typeof row === 'object');
    const entry = entries.find((row) => row.id === drawer.entryId);
    if (!entry) return { eyebrow: '生成结果 · 人物与世界设定', title: '条目详情', html: '<p class="prep-drawer-lead">找不到这个条目。</p>' };
    const extra = [entry.character?.anchor, entry.character?.voice, entry.character?.arc].some(Boolean);
    const aliases = Array.isArray(entry.aliases) ? entry.aliases.map((item) => display(item)).filter(Boolean) : [];
    return {
      eyebrow: '生成结果 · 人物与世界设定 · ' + (entry.group || '其他'),
      title: display(entry.name || '未命名条目'),
      html: dcard('设定说明', '<p>' + escape(display(entry.description ?? '')) + '</p>')
        + (aliases.length ? dcard('别名', '<p>' + escape(aliases.join('、')) + '</p>') : '')
        + (extra ? dcard('人物细节', kv([['行事习惯', escape(display(entry.character?.anchor ?? ''))], ['说话方式', escape(display(entry.character?.voice ?? ''))], ['成长变化', escape(display(entry.character?.arc ?? ''))]])) : '')
        + '<div class="prep-footer">' + editBtn('world-entry', { entryId: entry.id }) + '</div>'
    };
  }
  if (drawer.type === 'world-relations') {
    const world = resolvePlanValue(book, 'world') ?? {};
    const entries = (Array.isArray(world.entries) ? world.entries : []).filter((row) => row && typeof row === 'object');
    const names = new Map(entries.map((row) => [row.id, row.name]));
    const relations = (Array.isArray(world.relations) ? world.relations : []).filter((row) => row && typeof row === 'object');
    const name = (id) => display(names.get(id) ?? '未知条目');
    return {
      eyebrow: '生成结果 · 人物与世界设定',
      title: '人物关系 · ' + relations.length + ' 条',
      html: relations.length ? relations.map((row) => dcard(name(row.from) + ' → ' + name(row.to), '<p>' + escape(display(row.description ?? '')) + '</p>', escape(display(row.label ?? ''))) + '<div class="prep-footer">' + editBtn('world-relation', { id: row.id }) + '</div>').join('') : '<p class="prep-drawer-lead">还没有人物关系。</p>'
    };
  }
  if (drawer.type === 'timeline-event') {
    const { events } = resolveTimeline(book);
    const ordered = sortTimelineEvents(book, events);
    const index = Math.max(0, Math.min(ordered.length - 1, Number(drawer.eventIndex) || 0));
    const row = ordered[index];
    if (!row) return { eyebrow: '生成结果 · 事件与伏笔', title: '事件', html: '<p class="prep-drawer-lead">找不到这件事。</p>' };
    const world = resolvePlanValue(book, 'world') ?? {};
    const names = new Map((Array.isArray(world.entries) ? world.entries : []).filter((item) => item && typeof item === 'object').map((entry) => [entry.id, entry.name]));
    const subjects = (Array.isArray(row.subjectIds) ? row.subjectIds : []).map((id) => display(names.get(id) ?? id));
    return {
      eyebrow: '生成结果 · 事件与伏笔',
      title: '第 ' + escape(row.day) + ' 天 · ' + chapterLabel(book, row.chapterId) + ' ' + display(book.chapters?.[(book.chapters ?? []).findIndex((chapter) => chapter.id === row.chapterId)]?.title ?? ''),
      html: dcard('发生了什么', '<p>' + escape(display(row.event ?? '')) + '</p>') + (subjects.length ? dcard('涉及的人物与设定', tags(subjects)) : '') + '<div class="prep-footer">' + editBtn('timeline-event', { chapterId: row.chapterId, eventDay: String(row.day ?? '') }) + '</div>'
    };
  }
  if (drawer.type === 'timeline-threads') {
    return { eyebrow: '生成结果 · 事件与伏笔', title: '伏笔：埋在哪、在哪回收 · ' + resolveTimeline(book).threads.length + ' 条', html: '<p class="prep-drawer-lead">每条伏笔都记录在哪一章埋下、在哪一章回收，以及背后的真相。</p>' + threadsBody(book, display, editBtn) };
  }
  if (drawer.type === 'outline') {
    const raw = resolvePlanValue(book, 'outlines') ?? [];
    const list = sortedOutlines(book, raw);
    const index = Math.max(0, Math.min(list.length - 1, list.findIndex((row) => row.id === drawer.outlineId) >= 0 ? list.findIndex((row) => row.id === drawer.outlineId) : (Number(drawer.index) || 0)));
    const row = list[index];
    if (!row) return { eyebrow: '生成结果 · 每章写作安排', title: '每章写作安排', html: '<p class="prep-drawer-lead">还没有章节内容。</p>' };
    const n = (book.chapters ?? []).findIndex((chapter) => chapter.id === row.id) + 1 || index + 1;
    const world = resolvePlanValue(book, 'world') ?? {};
    const entries = (Array.isArray(world.entries) ? world.entries : []).filter((item) => item && typeof item === 'object');
    const name = (id) => display(entries.find((entry) => entry.id === id)?.name ?? id ?? '');
    const actions = (Array.isArray(row.actions) ? row.actions : []).map((action) => '<div class="prep-action-item"><p class="prep-action-head"><span class="prep-tag">' + escape(name(action.actorId)) + '</span></p><p>' + escape(display(action.action ?? '')) + '</p><p class="prep-action-cause">原因：' + escape(display(action.cause ?? '')) + '</p></div>').join('');
    const nav = '<div class="prep-drawer-nav"><button type="button" class="button toolbar" data-action="prep-drawer" data-drawer="outline" data-outline-id="' + escape(list[index - 1]?.id ?? '') + '" data-index="' + (index - 1) + '"' + (index === 0 ? ' disabled' : '') + '>← 上一章</button><span class="prep-acc-meta">' + (index + 1) + ' / ' + list.length + '</span><button type="button" class="button toolbar" data-action="prep-drawer" data-drawer="outline" data-outline-id="' + escape(list[index + 1]?.id ?? '') + '" data-index="' + (index + 1) + '"' + (index === list.length - 1 ? ' disabled' : '') + '>下一章 →</button></div>';
    const facts = '<div class="prep-drawer-facts">'
      + '<div class="prep-fact"><p class="prep-fact-label">章节</p><p class="prep-fact-value">第 ' + n + ' 章</p></div>'
      + '<div class="prep-fact"><p class="prep-fact-label">主视角</p><p class="prep-fact-value">' + escape(name(row.povId) || '未指定') + '</p></div>'
      + '<div class="prep-fact"><p class="prep-fact-label">发生地点</p><p class="prep-fact-value">' + escape(name(row.placeId) || '未指定') + '</p></div>'
      + '</div>';
    return {
      eyebrow: '生成结果 · 每章写作安排 · ' + (book.production?.plan ? '写作计划 第 ' + book.production.planVersion + ' 版' : '当前工作内容'),
      title: '第 ' + n + ' 章 · ' + display(row.title || '未命名'),
      html: facts
        + dcard('本章剧情', '<p>' + escape(display(row.beat ?? '')) + '</p>')
        + dcard('本章重点与暂不揭示', kv([['本章重点', escape(display(row.mustDeliver ?? ''))], ['先不揭示', escape(display(row.hold ?? ''))]]))
        + dcard('人物行动 · ' + (row.actions?.length ?? 0) + ' 条', actions || '<p>暂无人物行动。</p>')
        + dcard('写作提示', '<p>' + escape(display(row.writingBrief ?? '')) + '</p>') + '<div class="prep-footer">' + editBtn('outline', { outlineId: row.id }) + '</div>' + nav
    };
  }
  return { eyebrow: '写作准备', title: '详情', html: '<p class="prep-drawer-lead">没有可显示的内容。</p>' };
}

export function prepDrawerContent(book, drawer, ctx = {}) {
  const info = contentFor(book, drawer ?? {}, ctx);
  return {
    eyebrow: info.eyebrow ?? '',
    title: info.title ?? '',
    html: info.html ?? ''
  };
}
