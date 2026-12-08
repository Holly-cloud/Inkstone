import { escape, pad, badge, button } from '../shared/ui/dom.js';
import { chapterContext } from './chapter-context.js';
import { draftContext } from './draft-workflow.js';
import { chapterNumber } from '../chapters/chapter-model.js';

export function contextDock(book, current) {
  if (!current) return '<p class="empty">尚未选择章节。</p>';
  const context = chapterContext(book, current);
  const brief = draftContext(book, current).sceneBrief;
  return `<div class="dock-intro"><p class="eyebrow">第 ${pad(chapterNumber(book, current.id))} 章</p><h3>${escape(current.title)}</h3><p>初稿、续写和台词共用这里的场景简报。</p></div>
    <section class="dock-section"><h4>场景简报</h4><p>视角：${escape(brief.pov || '未指定（不带入受限知情事实）')}</p>${brief.characters.map((item) => `<details><summary>${escape(item.name)}</summary><p>${escape([item.fixedTraits, item.voice, item.changeBoundary, item.profile].filter(Boolean).join('\n'))}</p></details>`).join('')}${brief.relations.map((item) => `<p>${escape(`${item.from} → ${item.to}：${item.label}`)}</p>`).join('')}${brief.facts.map((item) => `<p>${escape(`第 ${item.sourceChapter} 章 · ${item.claim}`)}</p>`).join('') || '<p>没有符合本章条件的已确认事实。</p>'}${button('打开事实账本', 'ledger', { style: 'ghost' })}</section>
    <section class="dock-section"><h4>核心内容</h4><p>${escape(current.beat || '未设置')}</p>${button('编辑章纲', 'edit-chapter', { value: current.id, graphic: 'pen', style: 'ghost' })}</section>
    <section class="dock-section"><h4>本章资料</h4>${context.references.map((item) => `<details><summary>${escape(item.name)} <small>${escape(item.group)}</small></summary><p>${escape(item.description)}</p></details>`).join('') || '<p>没有引用资料。</p>'}</section>
    <section class="dock-section"><h4>本章伏笔</h4>${context.threads.map((item) => `<div class="dock-thread"><strong>${escape(item.title)}</strong>${badge(item.position, 'chapter-state')}<p>${escape(item.clue)}</p>${item.secret ? `<p class="secret">本章可揭晓：${escape(item.secret)}</p>` : ''}${button('查看计划', 'edit-thread', { value: item.id, style: 'ghost subtle' })}</div>`).join('') || '<p>没有需要跟进的伏笔。</p>'}</section>`;
}
