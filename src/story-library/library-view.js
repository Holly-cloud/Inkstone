import { dialogCopy } from '../shared/ui/dialog.js';
import { capabilityPolicy, capabilityState } from '../workspace/capability-policy.js';
import { escape, badge, button } from '../shared/ui/dom.js';
import { page, tabs } from '../shared/ui/pages.js';
import { field, memo, select, choices, requireText } from '../shared/ui/fields.js';
import { chapterLabel, id } from '../chapters/chapter-model.js';
import { entryGroups } from '../project/project-model.js';
import { resolvePlanValue } from '../project/prep-drawer.js';
import { libraryEdits, withLibraryEdits } from './formal-library.js';
import { factStatus, confirmFact, factKinds, factScopes } from './continuity.js';

export function libraryPage(book, group, factChapterId, currentChapterId, state) {
  const capabilities = capabilityState(book, null, { activeTask: state?.formalBusy, editLocked: state?.editLocked });
  const action = (label, name, options) => {
    const decision = capabilityPolicy(name, capabilities, 'library');
    return decision.visible ? button(label, name, { ...options, disabled: !decision.clickable }) : '';
  };
  if (group === '事实账本') return ledgerPage(book, group, factChapterId, currentChapterId, state);
  const world = capabilities.formal ? withLibraryEdits(resolvePlanValue(book, 'world') ?? { entries: [], relations: [] }, libraryEdits(book)) : null;
  const entries = capabilities.formal ? (Array.isArray(world?.entries) ? world.entries : []) : book.entries;
  const relations = capabilities.formal ? (Array.isArray(world?.relations) ? world.relations : []) : book.relations;
  const entryName = (key) => entries.find((item) => item.id === key)?.name || '未知条目';
  const rows = group === '关系' ? relations.map((relation) => ({ ...relation, name: `${entryName(relation.from)} → ${entryName(relation.to)}` })) : entries.filter((entry) => entry.group === group);
  const createButton = capabilities.formal
    ? button(`新建${group}`, 'prep-edit', { graphic: 'plus', style: 'primary', disabled: capabilities.editLocked, data: { kind: group === '关系' ? 'world-relation-new' : 'world-entry-new', group: group === '关系' ? '' : group } })
    : action(`新建${group}`, 'edit-entry', { graphic: 'plus', style: 'primary' });
  return page(createButton + (capabilities.draftable && capabilities.formal ? button('用当前资料重新生成', 'production-restart', { style: 'toolbar', disabled: !capabilityPolicy('production-restart', capabilities, 'confirm').allowed }) : ''),
    `${capabilities.editLocked ? '<p class="prep-note" data-prep-lock-hint role="status">AI 正在生成或改写，本批结束后即可编辑筹备内容。</p>' : ''}${tabs([...entryGroups, '事实账本'], group, 'group', '资料类别')}<div class="cards">${rows.map((item) => `<article class="sheet library-card"><div class="card-head"><div>${badge(item.label || group)}<h2>${escape(item.name)}</h2></div>${action('', 'edit-entry', { value: item.id, graphic: 'pen', title: `编辑${item.name}`, style: 'icon-button' })}</div><p>${escape(item.description || '暂无详情。')}</p></article>`).join('') || `<p class="empty">还没有这类条目。</p>`}</div>`);
}

function ledgerPage(book, group, factChapterId, currentChapterId, state) {
  const sources = book.chapters.filter((item) => item.state === '已完成' && item.body.trim());
  const selected = sources.find((item) => item.id === factChapterId) ?? sources.find((item) => item.id === currentChapterId) ?? sources[0];
  const candidateBatch = state.factBatch?.chapterId === selected?.id && state.factBatch?.revision === selected?.version ? state.factBatch : null;
  return page('',
    `${tabs([...entryGroups, '事实账本'], group, 'group', '资料类别')}
    <section class="sheet"><h2>从已完成章节添加事实</h2>${selected ? `<div class="fact-source">${select('来源章节', 'fact-source', sources.map((item) => [item.id, chapterLabel(book, item.id)]), selected.id)}<div class="row-actions">${button('手动添加', 'add-fact', { value: selected.id, style: 'toolbar' })}${button('DeepSeek 提取候选', 'extract-facts', { value: selected.id, style: 'primary', disabled: !!state.job })}${state.job?.label === '提取事实候选' ? button('取消', 'cancel-ai', { style: 'toolbar' }) : ''}</div></div>` : '<p>还没有已完成的章节，可以先写作生成正文。</p>'}
    ${state.job?.label === '提取事实候选' ? '<p role="status">正在提取已完成正文中的候选事实…</p>' : ''}${selected && state.chapterFeedback.get(selected.id) ? `<p role="status">${escape(state.chapterFeedback.get(selected.id))}</p>` : ''}
    ${candidateBatch ? `<p>候选不参与生成。请逐项核对原文、可见范围和伏笔归属。</p>${candidateBatch.items.map((item) => `<details class="review-item"><summary>${escape(item.kind)} · ${escape(item.claim)}</summary><p>${escape(item.quote)}</p>${button('核对并确认', 'review-fact', { value: item.key, style: 'toolbar' })}</details>`).join('') || '<p>这次没有可核对的候选。</p>'}` : ''}</section>
    ${(book.facts ?? []).map((fact) => `<article class="sheet"><div class="card-head"><div>${badge(fact.kind)} ${badge(factStatus(book, fact))}<h2>${escape(fact.claim)}</h2></div>${button('核对事实', 'edit-fact', { value: fact.id, style: 'toolbar' })}</div><p>${escape(chapterLabel(book, fact.chapterId))} · 原文版本 ${fact.revision} · ${escape(fact.scope)}</p><details class="review-item"><summary>查看来源原文</summary><p>${escape(fact.quote)}</p></details></article>`).join('') || '<p class="empty">还没有确认的事实。</p>'}`);
}

export function editEntry(book, key, group, { notice, showDialog }) {
  const relation = book.relations.find((item) => item.id === key);
  const entry = book.entries.find((item) => item.id === key);
  if (relation || (!entry && group === '关系')) {
    const people = book.entries.filter((item) => item.group !== '世界观').map((item) => [item.id, `${item.name} · ${item.group}`]);
    if (people.length < 2) { notice('请先添加至少两个人物或组织。'); return; }
    showDialog(relation ? '编辑关系' : '新建关系',
      `<div class="form-grid">${select('起点', 'from', people, relation?.from ?? people[0][0])}${select('终点', 'to', people, relation?.to ?? people[1][0])}</div>${field('关系名称', 'label', relation?.label, 'required maxlength="60"')}${memo('详情', 'description', relation?.description)}`,
      (values) => {
        if (![values.get('from'), values.get('to')].every(key => people.some(([id]) => id === key))) throw new Error('请选择现有的人物或组织。');
        if (values.get('from') === values.get('to')) throw new Error('关系的两个端点不能相同。');
        const details = { ...Object.fromEntries(values), label: requireText(values, 'label', '关系名称') };
        if (relation) Object.assign(relation, details);
        else book.relations.push({ ...details, id: id() });
        return '关系已保存';
      });
    return;
  }
  const isCharacter = (entry?.group || group) === '人物';
  showDialog(`${entry ? '编辑' : '新建'}${entry?.group || group}`,
    `${field('名称', 'name', entry?.name, 'required maxlength="80"')}${field('简短标签', 'label', entry?.label, 'maxlength="60"')}${memo('详情', 'description', entry?.description)}${isCharacter ? `${field('长期人设', 'anchor', entry?.character?.anchor, 'maxlength="300"')}${field('台词声线', 'voice', entry?.character?.voice, 'maxlength="240"')}${field('允许变化与触发条件', 'arc', entry?.character?.arc, 'maxlength="300"')}` : ''}`,
    (values) => {
      const details = { name: requireText(values, 'name', '名称'), label: values.get('label'), description: values.get('description') };
      if (isCharacter) details.character = { anchor: values.get('anchor').trim(), voice: values.get('voice').trim(), arc: values.get('arc').trim() };
      if (entry) Object.assign(entry, details);
      else book.entries.push({ ...details, id: id(), group });
      return '资料已保存';
    });
}

export function editFact(book, chapterId, existing, candidate, { notice, showDialog, discardCandidate }) {
  const source = book.chapters.find((item) => item.id === chapterId);
  if (!source || source.state !== '已完成') { notice('请先完成来源章节，再核对事实。'); return; }
  const revision = source.version;
  const initial = existing ?? candidate;
  const checklist = (label, name, items, checked) => `<fieldset><legend>${label}</legend><div class="check-grid">${items.map((item) => `<label><input name="${name}" type="checkbox" value="${escape(item.id)}"${checked.includes(item.id) ? ' checked' : ''}>${escape(item.name)}</label>`).join('')}</div></fieldset>`;
  showDialog(existing ? '核对事实' : '确认入库', `${dialogCopy(`核对${escape(chapterLabel(book, chapterId))}的事实与原文证据。`, ['传言、未发生的计划或不确定的推断不算事实。', '未揭晓的信息保留作者可见，或关联伏笔。'], `<p>原文版本 ${revision}</p>`)}${select('事实类别', 'kind', choices(factKinds), initial?.kind || factKinds[0])}${field('事实表述', 'claim', initial?.claim, 'required maxlength="400"')}${field('原文证据（连续引文）', 'quote', initial?.quote, 'required maxlength="400"')}${select('可见范围', 'scope', choices(factScopes), initial?.scope || factScopes[0])}${checklist('关联故事资料', 'subjects', book.entries, existing?.subjectIds ?? [])}${checklist('知道这件事的角色（仅指定视角使用）', 'known', book.entries.filter((item) => item.group === '人物'), existing?.knownBy ?? [])}${select('关联伏笔', 'thread', [['', '无'], ...book.threads.map((item) => [item.id, item.title])], existing?.threadId ?? '')}`, (values) => {
    const confirmed = confirmFact(book, { chapterId, revision, id: existing?.id, kind: values.get('kind'), claim: values.get('claim'), quote: values.get('quote'), scope: values.get('scope'), subjectIds: values.getAll('subjects'), knownBy: values.getAll('known'), threadId: values.get('thread') });
    book.facts ??= [];
    if (existing) book.facts = book.facts.map((fact) => fact.id === existing.id ? confirmed : fact);
    else book.facts.push(confirmed);
    if (candidate) discardCandidate(candidate.key);
    return '事实已确认。';
  }, '确认事实');
}
