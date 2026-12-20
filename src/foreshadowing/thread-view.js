import { capabilityPolicy, capabilityState } from '../workspace/capability-policy.js';
import { chapterLabel, chapterNumber, id } from '../chapters/chapter-model.js';
import { payoffConflict, threadStages } from '../project/project-model.js';
import { escape, badge, button } from '../shared/ui/dom.js';
import { field, memo, select, choices, requireText } from '../shared/ui/fields.js';
import { page } from '../shared/ui/pages.js';

export function threadsPage(book, flags = {}) {
  const state = capabilityState(book, null, flags);
  const action = (label, name, options) => {
    const decision = capabilityPolicy(name, state, 'threads');
    return decision.visible ? button(label, name, { ...options, disabled: !decision.clickable }) : '';
  };
  return page(state.formal ? button('编辑作品', 'edit-project', { style: 'toolbar', disabled: state.editLocked }) : action('新建伏笔', 'edit-thread', { graphic: 'plus', style: 'primary' }),
    `${state.editLocked ? '<p class="prep-note" data-prep-lock-hint role="status">AI 正在生成或改写，本批结束后即可编辑筹备内容。</p>' : ''}<div class="thread-list">${book.threads.map((thread) => `<article class="sheet thread-card"><div class="card-head"><div><h2>${escape(thread.title)}</h2><p>${escape(thread.clue || '没有填写线索。')}</p></div><div class="row-actions">${badge(thread.status)}${action('', 'edit-thread', { value: thread.id, graphic: 'pen', title: `编辑${thread.title}`, style: 'icon-button' })}</div></div>
    <dl class="thread-plan"><div><dt>计划埋设</dt><dd>${escape(chapterLabel(book, thread.setupId))}</dd></div><div><dt>计划回收</dt><dd>${escape(chapterLabel(book, thread.payoffId))}</dd></div><div><dt>实际回收</dt><dd>${escape(chapterLabel(book, thread.actualId))}</dd></div></dl>
    ${payoffConflict(book, thread) ? '<p class="warning">实际回收早于计划，建议检查相关正文；原稿未改动。</p>' : ''}</article>`).join('') || `<p class="empty">${state.formal && !state.released ? '准备内容生成并应用后，如有伏笔安排会在此显示。' : '还没有伏笔。'}</p>`}</div>`);
}

export function editThread(book, current, showDialog) {
  const plan = [['', '未指定'], ...book.chapters.map((item) => [item.id, chapterLabel(book, item.id)])];
  showDialog(current ? '编辑伏笔' : '新建伏笔',
    `${field('伏笔名称', 'title', current?.title, 'required maxlength="100"')}${memo('可写出的线索', 'clue', current?.clue)}${memo('回收时才能揭晓的真相', 'secret', current?.secret)}<div class="form-grid">${select('计划埋设', 'setupId', plan, current?.setupId ?? '')}${select('计划回收', 'payoffId', plan, current?.payoffId ?? '')}${select('实际回收', 'actualId', plan, current?.actualId ?? '')}${select('伏笔状态', 'status', choices(threadStages), current?.status ?? threadStages[0])}</div>`,
    (values) => {
      const title = requireText(values, 'title', '伏笔名称');
      const details = Object.fromEntries(values);
      const setup = chapterNumber(book, details.setupId);
      const payoff = chapterNumber(book, details.payoffId);
      if (payoff && !setup) throw new Error('请先指定埋设章节，再安排回收。');
      if (payoff && payoff < setup) throw new Error('回收章节不能早于埋设章节。');
      if (details.status === '已回收' && !details.actualId) throw new Error('请记录实际回收的章节。');
      if (details.actualId) details.status = '已回收';
      const updated = { ...details, title };
      if (current) Object.assign(current, updated);
      else book.threads.push({ ...updated, id: id() });
      return payoffConflict(book, updated) ? '已保存；实际回收早于计划，正文未改动。' : '伏笔已保存';
    });
}
