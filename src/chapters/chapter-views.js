import { capabilityPolicy, capabilityState, handoffStale } from '../workspace/capability-policy.js';
import { icon } from '../shared/ui/icons.js';
import { escape, pad, badge, button } from '../shared/ui/dom.js';
import { field, memo, select, requireText } from '../shared/ui/fields.js';
import { page } from '../shared/ui/pages.js';
import { isFormal } from '../project/formal-production.js';
import { resolveMaterialUsage } from '../project/material.js';
import { chapterMatches, chapterStatus, chapterNumber, makeChapter } from './chapter-model.js';

export function formalChapterStatus(book, chapter) {
  const batch = book.production.writingBatch;
  if (batch?.state === 'running' && batch.chapterIds[batch.cursor] === chapter.id) return '生成中';
  if (chapter.pendingDraft) return '待审稿';
  if (chapter.state === '已完成') return '已通过';
  if (batch?.state === 'paused' && batch.chapterIds[batch.cursor] === chapter.id) return '已暂停';
  return chapter.body.trim() ? '写作中' : '未生成';
}

// 软提醒不影响章节目录的状态显示（已通过只显示已通过）；只有硬项阻塞才标出来。
function formalStatusText(book, chapter) {
  const checks = chapter.recheck ?? [];
  return formalChapterStatus(book, chapter) + (checks.some(item => item.hard) ? ' · 需重核（阻塞）' : '');
}

export function outlinePage(book, flags = {}) {
  const formal = isFormal(book);
  const state = capabilityState(book, null, flags);
  const action = (label, name, options) => {
    const decision = capabilityPolicy(name, state, 'outline');
    return decision.visible ? button(label, name, { ...options, disabled: !decision.clickable }) : '';
  };
  return page(formal ? button('编辑作品', 'edit-project', { style: 'toolbar', disabled: state.editLocked }) : action('新建章节', 'add-chapter', { graphic: 'plus', style: 'primary' }),
    (formal && state.editLocked ? '<p class="prep-note" data-prep-lock-hint role="status">AI 正在生成或改写，本批结束后即可编辑筹备内容。</p>' : '') + `<div class="list">${book.chapters.map((item) => `<article class="list-row"><span class="row-number">${pad(chapterNumber(book, item.id))}</span><div class="row-main"><button class="row-title" data-action="write" data-value="${escape(item.id)}">${escape(item.title)}</button><p>${escape(item.beat || (formal && !state.released ? '每章写作安排将在准备完成后显示。' : '暂无章节核心内容。'))}</p></div>${badge(formal ? formalStatusText(book, item) : chapterStatus(item), item.pendingDraft ? 'chapter-state' : '')}<div class="row-actions">${action('上移', 'reorder-up', { value: item.id, style: 'ghost' })}${action('下移', 'reorder-down', { value: item.id, style: 'ghost' })}${action('', 'edit-chapter', { value: item.id, graphic: 'pen', title: '编辑章节', style: 'icon-button' })}</div></article>`).join('') || '<p class="empty">还没有章节。</p>'}</div>`);
}

export function directoryRows(book, current, directoryQuery) {
  const formal = isFormal(book);
  const rows = book.chapters.map((item, index) => ({ item, index })).filter(({ item, index }) => chapterMatches(item, index, directoryQuery));
  return rows.map(({ item, index }) => {
    const status = formal ? formalStatusText(book, item) : book.production?.mode === 'trial20' ? item.pendingDraft ? '已生成 · 待审阅' : item.body ? chapterStatus(item) : item.beat ? '已准备' : '待准备' : chapterStatus(item);
    const stale = formal && handoffStale(capabilityState(book, item));
    const hint = '事实与角色状态未更新，需重新提取事实与角色状态';
    const title = [item.title, ...(formal && item.recheck?.length ? item.recheck.map(check => `${check.key}：${check.reason}`) : []), ...(stale ? [hint] : [])].join('\n');
    return `<button class="chapter-tab" data-action="write" data-value="${escape(item.id)}" ${item.id === current?.id ? 'aria-current="page"' : ''} title="${escape(title)}"><span class="chapter-index">${pad(index + 1)}</span><span class="chapter-row-text"><strong class="chapter-name">${escape(item.title)}</strong><span class="chapter-row-state" data-state="${escape(status)}">${escape(status)}${stale ? `<span class="chapter-row-flag" title="${escape(hint)}"> · 需重新提取</span>` : ''}</span></span></button>`;
  }).join('') || '<p class="directory-empty">未找到匹配章节</p>';
}

export function chapterDirectory(book, current, directoryQuery) {
  return `<aside class="chapter-directory" aria-label="章节目录"><div class="strip-heading"><p>共 ${book.chapters.length} 章</p>${capabilityPolicy('add-chapter', capabilityState(book), 'directory').visible ? button('', 'add-chapter', { graphic: 'plus', style: 'icon-button add-chapter', title: '新建章节' }) : ''}</div>
    <label class="directory-search">${icon('search')}<span class="sr-only">搜索章节</span><input id="directory-search" type="search" value="${escape(directoryQuery)}" placeholder="搜索章名或章号"></label>
    <nav class="chapter-nav" aria-label="切换章节">${directoryRows(book, current, directoryQuery)}</nav></aside>`;
}

export function editChapter(book, current, { showDialog, openChapter }) {
  const picked = current?.referenceIds ?? [];
  const references = book.entries.length ? `<fieldset><legend>引用的故事资料</legend><div class="check-grid">${book.entries.map((item) => `<label><input name="refs" type="checkbox" value="${escape(item.id)}"${picked.includes(item.id) ? ' checked' : ''}>${escape(item.name)}</label>`).join('')}</div></fieldset>` : '';
  const prior = !current ? book.chapters.at(-1) : null;
  const importedContinuation = book.material?.kind === 'manuscript' && resolveMaterialUsage(book.material, isFormal(book)) === 'continuation';
  const priorUnfinalized = prior && importedContinuation && prior.state !== '已完成'
    ? `<p class="material-note" role="status" data-previous-unfinalized>上一章「${escape(prior.title)}」尚未通过审阅；未通过审阅时新章节的 AI 起稿不会带入上一章结尾。建议先关闭本窗口，在上一章点「确认现稿通过」后再新建下一章。</p>`
    : '';
  showDialog(current ? '编辑章节' : '新建章节',
    `${priorUnfinalized}${field('章节名', 'title', current?.title, 'required maxlength="100"')}${memo('本章核心内容', 'beat', current?.beat)}${select('本章视角', 'povId', [['', '未指定'], ...book.entries.filter((item) => item.group === '人物').map((item) => [item.id, item.name])], current?.povId || '')}<label>目标字数<input name="goal" type="number" min="1" max="1000000" required value="${current?.goal ?? 2500}"></label>${references}`,
    (values) => {
      const title = requireText(values, 'title', '章节名');
      const update = { title, beat: values.get('beat').trim(), goal: Number(values.get('goal')), referenceIds: values.getAll('refs'), povId: values.get('povId') };
      if (current) Object.assign(current, update);
      else {
        const newChapter = { ...makeChapter(title), ...update };
        book.chapters.push(newChapter);
        openChapter(newChapter.id);
      }
      return current ? '章节设置已保存' : '章节已创建';
    }, current ? '保存' : '创建章节');
}
