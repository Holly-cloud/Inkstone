import { escape, fmt, button } from '../shared/ui/dom.js';
import { field, memo, requireText, select } from '../shared/ui/fields.js';
import { page } from '../shared/ui/pages.js';
import { trialCount, trialDirectory, trialProject } from './trial-production.js';
import { formalProject, formalModes, formalCallLimits, sendingScope } from './formal-production.js';
import { canBootstrap } from './project-model.js';
import { countWords, id } from '../chapters/chapter-model.js';

// 选项名的标准是只看名字就知道会得到什么，所以按「会发生什么」而不是实现方式取名。
export const modeHint = (mode) => Object.hasOwn(formalModes, mode) ? '先准备章纲再写正文，全部准备完、你放行后才开始生成。' : mode === 'manual' ? '直接建一本空书，章节随时加，AI 帮你写正文。' : '';

export function projectPage(book) {
  return page('作品', book.title, escape(book.genre || '未设置题材'), button('编辑作品', 'edit-project', { graphic: 'pen', style: 'primary' }),
    `<div class="stats"><div><strong>${book.chapters.length}</strong><span>章节</span></div><div><strong>${fmt(book.chapters.reduce((sum, item) => sum + countWords(item.body), 0))}</strong><span>正文字数</span></div><div><strong>${book.threads.length}</strong><span>伏笔</span></div></div>
    <section class="sheet"><div class="card-head"><h2>内容简介</h2>${button('AI 润色', 'ai-intro', { graphic: 'sparkle', style: 'toolbar' })}</div><p>${escape(book.intro || '还没有填写简介。')}</p></section>
    ${canBootstrap(book) ? `<section class="sheet"><div class="card-head"><h2>故事起步</h2>${button('生成起步方案', 'ai-bootstrap', { graphic: 'sparkle', style: 'toolbar' })}</div><p>根据书名、题材和简介，规划全书走向、开篇大纲和核心设定。审阅后再写入。</p></section>` : ''}
    ${book.premise ? `<section class="sheet"><h2>全书走向</h2><p>${escape(book.premise)}</p></section>` : ''}
    <section class="sheet"><h2>全书创作指导</h2><p>${escape(book.guide || '还没有设置创作指导。')}</p></section>`);
}

export function editProject(book, { showDialog, addProject, allowTrial, allowFormal }) {
  showDialog(book ? '编辑作品' : '新建作品',
    `${field('书名', 'title', book?.title, 'required maxlength="80"')}${field('题材', 'genre', book?.genre, 'maxlength="60"')}${!book && (allowFormal || allowTrial) ? select('建项方式', 'mode', [['manual', '自由写作（章节自己加）'], ...(allowFormal ? [['formal60','计划写作 · 60 章'], ['formal80','计划写作 · 80 章']] : []), ...(allowTrial ? [[trialDirectory, '开发试用档 · ' + trialCount + ' 章']] : [])], 'manual') : ''}${!book && (allowFormal || allowTrial) ? `<p class="dialog-hint" data-mode-hint>${escape(modeHint('manual'))}</p>` : ''}${!book && allowFormal ? `<div data-formal hidden>${memo('核心冲突或创作意图', 'premise', '')}</div>` : ''}${book ? `${memo('内容简介', 'intro', book.intro)}${book.premise ? memo('全书走向', 'premise', book.premise) : ''}${memo('全书创作指导', 'guide', book.guide)}` : `<details class="dialog-more"><summary>更多设置</summary><div class="dialog-more-body">${allowFormal ? `<div data-formal hidden>${field('默认目标字数', 'defaultGoal', '2500', 'type="number" min="1" max="20000"')}${field('调用上限', 'callLimit', '30', 'type="number" min="1" max="40"')}<label class="consent"><input type="checkbox" name="formalConsent"> 我确认素材范围与调用上限</label><p class="dialog-hint">${escape(sendingScope)}</p></div>` : ''}${memo('内容简介', 'intro', '')}${memo('全书创作指导', 'guide', '')}</div></details>`}`,
    (values) => {
      const details = { title: requireText(values, 'title', '书名'), genre: values.get('genre').trim(), intro: values.get('intro').trim(), guide: values.get('guide').trim() };
      if (book && values.has('premise')) details.premise = values.get('premise').trim();
      if (book) Object.assign(book, details);
      else {
        const mode = values.get('mode');
        if (allowFormal && Object.hasOwn(formalModes, mode)) {
          const defaultGoal = Number(values.get('defaultGoal')), callLimit = Number(values.get('callLimit'));
          if (!values.has('formalConsent')) throw new Error('请确认素材范围与调用上限。');
          if (!Number.isInteger(defaultGoal) || defaultGoal < 1 || defaultGoal > 20000 || !Number.isInteger(callLimit) || callLimit < 1 || callLimit > formalCallLimits[mode]) throw new Error('请检查目标字数和调用上限（本档最多 ' + formalCallLimits[mode] + ' 次）。');
          return addProject(formalProject({ ...details, genre: requireText(values, 'genre', '题材'), premise: requireText(values, 'premise', '创作意图'), defaultGoal, callLimit }, mode));
        }
        const newBook = allowTrial && values.get('mode') === trialDirectory ? trialProject(details) : { ...details, id: id(), chapters: [], entries: [], relations: [], threads: [] };
        return addProject(newBook);
      }
      return '作品信息已更新';
    }, book ? '保存' : '创建作品');
}
