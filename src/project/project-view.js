import { escape, fmt, button } from '../shared/ui/dom.js';
import { field, memo, requireText } from '../shared/ui/fields.js';
import { page } from '../shared/ui/pages.js';
import { canBootstrap } from './project-model.js';
import { countWords, id } from '../chapters/chapter-model.js';

export function projectPage(book) {
  return page('作品', book.title, escape(book.genre || '未设置题材'), button('编辑作品', 'edit-project', { graphic: 'pen', style: 'primary' }),
    `<div class="stats"><div><strong>${book.chapters.length}</strong><span>章节</span></div><div><strong>${fmt(book.chapters.reduce((sum, item) => sum + countWords(item.body), 0))}</strong><span>正文字数</span></div><div><strong>${book.threads.length}</strong><span>伏笔</span></div></div>
    <section class="sheet"><div class="card-head"><h2>内容简介</h2>${button('AI 润色', 'ai-intro', { graphic: 'sparkle', style: 'toolbar' })}</div><p>${escape(book.intro || '还没有填写简介。')}</p></section>
    ${canBootstrap(book) ? `<section class="sheet"><div class="card-head"><h2>故事起步</h2>${button('生成起步方案', 'ai-bootstrap', { graphic: 'sparkle', style: 'toolbar' })}</div><p>根据书名、题材和简介，规划全书走向、开篇大纲和核心设定。审阅后再写入。</p></section>` : ''}
    ${book.premise ? `<section class="sheet"><h2>全书走向</h2><p>${escape(book.premise)}</p></section>` : ''}
    <section class="sheet"><h2>全书创作指导</h2><p>${escape(book.guide || '还没有设置创作指导。')}</p></section>`);
}

export function editProject(book, { showDialog, addProject }) {
  showDialog(book ? '编辑作品' : '新建作品',
    `${field('书名', 'title', book?.title, 'required maxlength="80"')}${field('题材', 'genre', book?.genre, 'maxlength="60"')}${memo('内容简介', 'intro', book?.intro)}${book?.premise ? memo('全书走向', 'premise', book.premise) : ''}${memo('全书创作指导', 'guide', book?.guide)}`,
    (values) => {
      const details = { title: requireText(values, 'title', '书名'), genre: values.get('genre').trim(), intro: values.get('intro').trim(), guide: values.get('guide').trim() };
      if (values.has('premise')) details.premise = values.get('premise').trim();
      if (book) Object.assign(book, details);
      else {
        const newBook = { ...details, id: id(), chapters: [], entries: [], relations: [], threads: [] };
        addProject(newBook);
      }
      return book ? '作品信息已更新' : '作品已创建';
    }, book ? '保存' : '创建作品');
}
