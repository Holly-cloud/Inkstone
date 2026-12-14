import { capabilityPolicy, capabilityState, formalPremiseHint } from '../workspace/capability-policy.js';
import { icon } from '../shared/ui/icons.js';
import { escape, fmt, pad, badge, button } from '../shared/ui/dom.js';
import { field, memo, select, requireText } from '../shared/ui/fields.js';
import { page, tabs } from '../shared/ui/pages.js';
import { isFormal } from '../project/formal-production.js';
import { chapterMatches, chapterStatus, chapterNumber, countWords, workflowStages, makeChapter } from './chapter-model.js';

export function formalChapterStatus(book, chapter) {
  const batch = book.production.writingBatch;
  if (batch?.state === 'running' && batch.chapterIds[batch.cursor] === chapter.id) return '生成中';
  if (chapter.state === '已完成') return '已定稿';
  if (batch?.state === 'paused' && batch.chapterIds[batch.cursor] === chapter.id) return '已暂停';
  return chapter.body.trim() ? '写作中' : '未生成';
}

function formalStatusText(book, chapter) {
  const checks = chapter.recheck ?? [];
  return formalChapterStatus(book, chapter) + (checks.length ? (checks.some(item => item.hard) ? ' · 需重核（阻塞）' : ' · 需重核') : '');
}

export const formalChapterFilters = ['未生成', '生成中', '已暂停', '写作中', '已定稿', '需重核'];

export function chapterPage(book, isOutline, filter) {
  const formal = isFormal(book);
  const state = capabilityState(book);
  const action = (label, name, options) => {
    const decision = capabilityPolicy(name, state, isOutline ? 'outline' : 'chapters');
    return decision.visible ? button(label, name, { ...options, disabled: !decision.clickable }) : '';
  };
  const filters = ['全部', ...(formal ? formalChapterFilters : workflowStages)];
  if (!filters.includes(filter)) filter = '全部';
  const visible = book.chapters.filter(item => isOutline || filter === '全部' || (formal
    ? (filter === '需重核' ? item.recheck?.length : formalChapterStatus(book, item) === filter)
    : chapterStatus(item) === filter));
  return page('故事结构', isOutline ? '剧情大纲' : '全部章节', formal ? (isOutline ? '只读查看各章的核心情节。' : '查看各章进度，或打开章节。章序与章纲不在这里修改。') + formalPremiseHint : isOutline ? '敲定每章的核心情节；在这里改名，也会更新正文。' : '查看各章进度、调整顺序，或直接打开正文。',
    formal ? button('编辑作品', 'edit-project', { style: 'toolbar' }) : action('新建章节', 'add-chapter', { graphic: 'plus', style: 'primary' }),
    `${isOutline ? '' : tabs(filters, filter, 'filter', '章节进度')}
    <div class="list">${visible.map((item) => `<article class="list-row"><span class="row-number">${pad(chapterNumber(book, item.id))}</span><div class="row-main"><button class="row-title" data-action="write" data-value="${escape(item.id)}">${escape(item.title)}</button><p>${escape(isOutline ? item.beat || (formal && !state.released ? '章纲将在筹备放行后显示。' : '暂无章节核心内容。') : `${fmt(countWords(item.body))} / ${fmt(item.goal)} 字`)}</p></div>${badge(formal ? formalStatusText(book, item) : chapterStatus(item), item.pendingDraft ? 'chapter-state' : '')}<div class="row-actions">${action('上移', 'reorder-up', { value: item.id, style: 'ghost' })}${action('下移', 'reorder-down', { value: item.id, style: 'ghost' })}${action('', 'edit-chapter', { value: item.id, graphic: 'pen', title: '编辑章节', style: 'icon-button' })}</div></article>`).join('') || '<p class="empty">这里还没有符合条件的章节。</p>'}</div>`);
}

export function directoryRows(book, current, directoryQuery) {
  const rows = book.chapters.map((item, index) => ({ item, index })).filter(({ item, index }) => chapterMatches(item, index, directoryQuery));
  return rows.map(({ item, index }) => {
    const status = isFormal(book) ? formalStatusText(book, item) : book.production?.mode === 'trial20' ? item.pendingDraft ? '已生成 · 待审阅' : item.body ? chapterStatus(item) : item.beat ? '已准备' : '待准备' : chapterStatus(item);
    const title = isFormal(book) && item.recheck?.length ? [item.title, ...item.recheck.map(check => `${check.key}：${check.reason}`)].join('\n') : item.title;
    return `<button class="chapter-tab" data-action="write" data-value="${escape(item.id)}" ${item.id === current?.id ? 'aria-current="page"' : ''} title="${escape(title)}"><span class="chapter-index">${pad(index + 1)}</span><span class="chapter-row-text"><strong class="chapter-name">${escape(item.title)}</strong><span class="chapter-row-state" data-state="${escape(status)}">${escape(status)}</span></span></button>`;
  }).join('') || '<p class="directory-empty">未找到匹配章节</p>';
}

export function chapterDirectory(book, current, directoryQuery) {
  return `<aside class="chapter-directory" aria-label="章节目录"><div class="strip-heading"><div><h2>章节目录</h2><p>共 ${book.chapters.length} 章</p></div><div class="strip-tools">${button('全部章节', 'navigate', { value: 'chapters', style: 'prep-link' })}${capabilityPolicy('add-chapter', capabilityState(book), 'directory').visible ? button('', 'add-chapter', { graphic: 'plus', style: 'icon-button add-chapter', title: '新建章节' }) : ''}</div></div>
    <label class="directory-search">${icon('search')}<span class="sr-only">搜索章节</span><input id="directory-search" type="search" value="${escape(directoryQuery)}" placeholder="搜索章名或章号"></label>
    <nav class="chapter-nav" aria-label="切换章节">${directoryRows(book, current, directoryQuery)}</nav></aside>`;
}

export function editChapter(book, current, { showDialog, openChapter }) {
  const picked = current?.referenceIds ?? [];
  const references = book.entries.length ? `<fieldset><legend>引用的故事资料</legend><div class="check-grid">${book.entries.map((item) => `<label><input name="refs" type="checkbox" value="${escape(item.id)}"${picked.includes(item.id) ? ' checked' : ''}>${escape(item.name)}</label>`).join('')}</div></fieldset>` : '';
  showDialog(current ? '编辑章节' : '新建章节',
    `${field('章节名', 'title', current?.title, 'required maxlength="100"')}${memo('本章核心内容', 'beat', current?.beat)}${select('本章视角', 'povId', [['', '未指定'], ...book.entries.filter((item) => item.group === '人物').map((item) => [item.id, item.name])], current?.povId || '')}<label>目标字数<input name="goal" type="number" min="1" max="1000000" required value="${current?.goal ?? 2500}"></label>${references}`,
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
