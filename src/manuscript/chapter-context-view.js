import { capabilityPolicy, capabilityState, formalPremiseHint } from '../workspace/capability-policy.js';
import { escape, pad, badge, button } from '../shared/ui/dom.js';
import { field, memo, requireText } from '../shared/ui/fields.js';
import { chapterContext } from './chapter-context.js';
import { draftContext } from './draft-workflow.js';
import { chapterNumber } from '../chapters/chapter-model.js';
import { characterStateSection } from '../project/formal-writing.js';
import { isFormal } from '../project/formal-production.js';
import { techniquesOf, techniqueUsage } from '../techniques/model.mjs';
import { techniquesUsedLine } from '../techniques/technique-view.js';

const stateLabels = { location: '位置', goal: '目标', state: '当前状态', abilities: '能力或伤势', relationships: '关系', knowledge: '知道什么', openThreads: '未了结的线' };
const stateLines = (row) => Object.entries(stateLabels).filter(([key]) => row[key]).map(([key, label]) => `<p>${escape(label + '：' + row[key])}</p>`).join('');
// 一条发给模型的依据：来源标签、章号、相隔几章、时间间隔与原句，不给现状结论。
const basisLine = (row) => [row.source, row.chapter ? '第 ' + row.chapter + ' 章' : '', row.gap ? '距本章 ' + row.gap + ' 章' : '', row.time || '', row.name + (row.quote ? '：' + row.quote : '')].filter(Boolean).join(' · ');

export function contextDock(book, current) {
  if (!current) return '<p class="empty">尚未选择章节。</p>';
  const state = capabilityState(book);
  const action = (label, name, options) => {
    const decision = capabilityPolicy(name, state, 'context');
    return decision.visible ? button(label, name, { ...options, disabled: !decision.clickable }) : '';
  };
  const context = chapterContext(book, current);
  const brief = draftContext(book, current).sceneBrief;
  const stored = current.characterStates, states = stored?.entries ?? [];
  const stale = Boolean(stored && stored.revision !== current.version);
  const mentionStore = current.characterMentions, mentions = mentionStore?.entries ?? [];
  const mentionStale = Boolean(mentionStore && mentionStore.revision !== current.version);
  // 起稿依据只说明模型会看到的来源与「当时」的记载，不在这里给出现状判断。
  const formal = isFormal(book);
  const basis = formal ? characterStateSection(book, current) : null;
  const tech = techniquesOf(book);
  const usage = techniqueUsage(book, current);
  const override = tech.chapterOverrides?.[current.id] ?? null;
  const readyCards = tech.cards.filter((card) => card.enabled && card.status === 'ready');
  const selectedIds = new Set(override?.cardIds ?? []);
  const finalizedFormal = formal && current.state === '已完成';
  const techSummary = override?.disabled ? '<p>本章已设为不用吸引读者的写法。</p>'
    : usage.length ? '<p>本章将带入 ' + usage.length + ' 张（不含范本原文与短引）：' + usage.map((item) => escape(item.title + '〔' + item.type + '〕')).join('、') + '</p>'
      : tech.enabled ? '<p>没有可用的技法卡（需标为可用并启用）。</p>' : '<p>作品总开关未开启（在「作品信息 → 吸引读者的写法」开启）。</p>';
  const techControls = !tech.enabled || finalizedFormal ? '' : '<div class="technique-dock-actions">' + button('本章不用', 'technique-chapter-disable', { style: 'ghost subtle', pressed: override?.disabled === true }) + ' ' + button('继承默认', 'technique-chapter-inherit', { style: 'ghost subtle', pressed: !override }) + '</div>'
    + (readyCards.length ? '<details class="technique-dock-pick"><summary>按章选卡（最多 2 张）</summary>' + readyCards.map((card) => button(card.title + '〔' + card.type + '〕', 'technique-chapter-card', { value: card.id, style: 'ghost subtle', pressed: selectedIds.has(card.id) })).join(' ') + '</details>' : '');
  return `<div class="dock-intro"><p class="eyebrow">第 ${pad(chapterNumber(book, current.id))} 章</p><h3>${escape(current.title)}</h3>${formal ? `<p>只读查看本章的准备资料。${formalPremiseHint}</p>${button('编辑作品', 'edit-project', { style: 'ghost' })}` : '<p>初稿、续写和台词共用这里的场景简报。</p>'}</div>
    <section class="dock-section"><h4>场景简报</h4><p>视角：${escape(brief.pov || '未指定（不带入受限知情事实）')}</p>${brief.characters.map((item) => `<details><summary>${escape(item.name)}</summary><p>${escape([item.fixedTraits, item.voice, item.changeBoundary, item.profile].filter(Boolean).join('\n'))}</p></details>`).join('')}${brief.relations.map((item) => `<p>${escape(`${item.from} → ${item.to}：${item.label}`)}</p>`).join('')}${brief.facts.map((item) => `<p>${escape(`第 ${item.sourceChapter} 章 · ${item.claim}`)}</p>`).join('') || '<p>没有符合本章条件的已确认事实。</p>'}${button('打开事实账本', 'ledger', { style: 'ghost' })}</section>
<section class="dock-section"><h4>本章角色状态</h4>
${states.length ? `<p>${stale ? '正文被修改了，建议安排 AI 重读并确认。' : '确认过的状态会进入下一章起稿输入。'}</p>` : '<p>正文生成后会自动提取；未确认的不进入起稿输入。</p>'}
${states.map((row, index) => `<details><summary>${escape(row.name)}</summary>${stateLines(row)}<p>原句：${escape(row.quote)}</p>${!capabilityPolicy('edit-character-state', { stale }, 'context').visible ? '' : button('改这一条', 'edit-character-state', { value: String(index), style: 'ghost subtle' })}</details>`).join('')}${mentions.length ? `<p>他人转述（听来的说法${mentionStale ? ' · 正文已改版，需重新确认' : ''}）</p>` + mentions.map((row, index) => `<details><summary>${escape(row.name)}${row.by ? ' · ' + escape(row.by) + ' 提到' : ''}</summary>${row.clue ? `<p>${escape('线索：' + row.clue)}</p>` : ''}<p>原句：${escape(row.quote)}</p>${!capabilityPolicy('edit-character-mention', { stale: mentionStale }, 'context').visible ? '' : button('改这一条', 'edit-character-mention', { value: String(index), style: 'ghost subtle' })}</details>`).join('') : ''}${basis ? '<p>起稿依据（按来源标注，回溯与转述不是现状）</p>' + basis.map(row => `<p>${escape(basisLine(row))}</p>`).join('') : ''}</section>
    <section class="dock-section"><h4>核心内容</h4><p>${escape(current.beat || '未设置')}</p>${action('编辑写作安排', 'edit-chapter', { value: current.id, graphic: 'pen', style: 'ghost' })}</section>
    <section class="dock-section"><h4>本章资料</h4>${context.references.map((item) => `<details><summary>${escape(item.name)} <small>${escape(item.group)}</small></summary><p>${escape(item.description)}</p></details>`).join('') || '<p>没有引用资料。</p>'}</section>
    <section class="dock-section techniques-dock" aria-label="本章吸引读者的写法"><h4>本章吸引读者的写法</h4>${finalizedFormal ? '<p>本章已完成，不再带入。</p>' : techSummary}${current.techniquesUsed?.length ? techniquesUsedLine(current.techniquesUsed, book) : ''}${techControls}</section>
    <section class="dock-section"><h4>本章伏笔</h4>${context.threads.map((item) => `<div class="dock-thread"><strong>${escape(item.title)}</strong>${badge(item.position, 'chapter-state')}<p>${escape(item.clue)}</p>${item.secret ? `<p class="secret">本章可揭晓：${escape(item.secret)}</p>` : ''}${formal ? button('查看计划', 'navigate', { value: 'threads', style: 'ghost subtle' }) : action('查看计划', 'edit-thread', { value: item.id, style: 'ghost subtle' })}</div>`).join('') || '<p>没有需要跟进的伏笔。</p>'}</section>
    ${formal ? '<p id="formal-context-action-hint" role="status"></p>' : ''}`;
}
// 手工改一条已确认状态：原句仍须是本章正文里的连续文字；改完仍按当前正文版本生效。
export function editCharacterState(current, index, { showDialog }) {
  const stored = current?.characterStates, row = stored?.entries?.[index];
  if (!row) return;
  showDialog('修改角色状态',
    '<p>原句必须是本章正文里连续的一段，用来证明这条状态确实发生在这一章。</p>' + field('角色名', 'name', row.name, 'required maxlength="80"') +
    memo('位置', 'location', row.location || '') + memo('目标', 'goal', row.goal || '') + memo('当前状态', 'state', row.state || '') +
    memo('能力或伤势', 'abilities', row.abilities || '') + memo('关系', 'relationships', row.relationships || '') +
    memo('知道什么', 'knowledge', row.knowledge || '') + memo('未了结的线', 'openThreads', row.openThreads || '') +
    memo('原句', 'quote', row.quote),
    (values) => {
      if (!current.characterStates || current.characterStates.revision !== current.version) throw new Error('正文已改版，请重新提取并确认角色状态。');
      const quote = requireText(values, 'quote', '原句');
      if (quote.length > 400 || !current.body.includes(quote)) throw new Error('原句必须与本章正文完全一致，且不超过 400 字。');
      const name = requireText(values, 'name', '角色名');
      const text = key => String(values.get(key) || '').trim().slice(0, 240);
      Object.assign(row, { name, quote, location: text('location'), goal: text('goal'), state: text('state'), abilities: text('abilities'), relationships: text('relationships'), knowledge: text('knowledge'), openThreads: text('openThreads') });
      return '角色状态已保存';
    }, '保存');
}
// 手工改一条已确认的他人转述：原句仍须是本章正文里的连续文字。
export function editCharacterMention(current, index, { showDialog }) {
  const stored = current?.characterMentions, row = stored?.entries?.[index];
  if (!row) return;
  showDialog('修改他人转述',
    '<p>原句必须是本章正文里连续的一段。转述可能不准或过时，写正文时只能据此推断他的动向。</p>' +
    field('角色名', 'name', row.name, 'required maxlength="80"') + field('提到他的人', 'by', row.by) +
    memo('关于他的线索', 'clue', row.clue) + memo('原句', 'quote', row.quote),
    (values) => {
      if (!current.characterMentions || current.characterMentions.revision !== current.version) throw new Error('正文已改版，请重新提取并确认。');
      const quote = requireText(values, 'quote', '原句');
      if (quote.length > 400 || !current.body.includes(quote)) throw new Error('原句必须与本章正文完全一致，且不超过 400 字。');
      Object.assign(row, { name: requireText(values, 'name', '角色名'), by: String(values.get('by') || '').trim().slice(0, 80),
        clue: String(values.get('clue') || '').trim().slice(0, 240), quote });
      return '他人转述已保存';
    }, '保存');
}
