import { blockPlaceholder, placeholderNotice } from '../project/legacy-placeholder.js';
// 审阅界面的渲染函数：只产出 HTML，不改状态。
// 视觉按纸间现有的设计变量来：按钮、徽标、卡片、浮层都复用 styles.css 里的既有类与变量。
import { escape, button, badge } from '../shared/ui/dom.js';
import { diffText } from './core/diff.mjs';
import { TYPE_LABELS, SEVERITY_LABELS, STATUS_LABELS } from './core/annotation.mjs';
import { toneOf, cut, fmtTime, selectedRange } from './review-ui.js';

const KIND_LABELS = { accept: '接受', reject: '拒绝', 'undo-accept': '撤销接受', 'undo-reject': '撤销拒绝', 'hand-edit': '人工修改', rollback: '回滚快照' };
const DECISION_LABELS = { pending: '待定', accepted: '已接受', rejected: '已拒绝' };
const PROVIDER_LABELS = { fake: placeholderNotice, zhijian: '纸间模型设置' };

const typeLabel = (type) => TYPE_LABELS[type] || type || '未分类';
const statusLabel = (status) => STATUS_LABELS[status] ?? status;
const severityLabel = (severity) => SEVERITY_LABELS[severity] || '未分级';

function diffInline(ops) {
  return ops.map((op) => (op.type === 'equal' ? `<span>${escape(op.text)}</span>` : op.type === 'delete' ? `<del>${escape(op.text)}</del>` : `<ins>${escape(op.text)}</ins>`)).join('');
}

function diffSide(ops, side) {
  return ops
    .filter((op) => (side === 'before' ? op.type !== 'insert' : op.type !== 'delete'))
    .map((op) => (op.type === 'equal' ? `<span>${escape(op.text)}</span>` : op.type === 'delete' ? `<del>${escape(op.text)}</del>` : `<ins>${escape(op.text)}</ins>`))
    .join('');
}

function changeDiff(change, mode) {
  const ops = diffText(change.before, change.after);
  if (mode !== 'split') return diffInline(ops);
  return `<div class="review-split">
    <div class="review-split-col"><span class="review-split-head">原文</span><p>${diffSide(ops, 'before')}</p></div>
    <div class="review-split-col"><span class="review-split-head">修订后</span><p>${diffSide(ops, 'after')}</p></div>
  </div>`;
}

// ───────── 正文：段落视图 ─────────

export function reviewAnnotationsMap(view) {
  return new Map((view?.annotations ?? []).map((ann) => [ann.id, ann]));
}

/**
 * 改稿模式下仍是同一个可编辑纸面段落：正文文本节点保持 clean（批注标记用空元素 + CSS 伪内容），
 * 确保点击、删改、划词与正文读取不会把标记文字带进正文。
 */
export function reviewParagraphHtml(view, ui, annotations, para, text, index) {
  const anns = (para.annotationIds ?? []).map((id) => annotations.get(id)).filter(Boolean);
  const bars = anns
    .map((ann) => `<i class="review-mark tone-${toneOf(ann.id)}${ann.status === 'stale' ? ' is-stale' : ''}" aria-hidden="true" title="${escape(`${ann.id} · ${typeLabel(ann.type)} · ${statusLabel(ann.status)}`)}"></i>`)
    .join('');
  const count = anns.length
    ? `<button type="button" class="button review-count" contenteditable="false" data-action="review-open-annotations" data-value="${escape(para.id)}" data-review-count="${anns.length}" title="${escape(`这一段有 ${anns.length} 条批注`)}" aria-label="${escape(`这一段有 ${anns.length} 条批注`)}"></button>`
    : '';
  const mark = bars || count ? `<span class="review-para-mark" contenteditable="false">${bars}${count}</span>` : '';
  const tags = [];
  if (para.lastChange) {
    const label = `改因 ${para.lastChange.annotationId} · ${para.lastChange.typeLabel}`;
    tags.push(`<span class="review-tag tone-${toneOf(para.lastChange.annotationId)}" contenteditable="false" data-label="${escape(label)}" title="${escape(label)}"></span>`);
  }
  for (const proposalId of para.pendingProposalIds ?? []) {
    tags.push(`<button type="button" class="review-chip" contenteditable="false" data-action="review-jump-proposal" data-value="${escape(proposalId)}" data-label="提案待审" title="查看提案" aria-label="查看提案"></button>`);
  }
  const selected = selectedRange(view.chapter.paragraphs, ui.selection).some((item) => item.id === para.id);
  const classes = ['review-para', 'review-text'];
  if (selected) classes.push('is-selected');
  if (tags.length) classes.push('has-review-tags');
  return `<p class="${classes.join(' ')}" data-para-id="${escape(para.id)}" data-review="text" data-para-index="${index}">${escape(text)}${mark}${tags.length ? `<span class="review-tags" contenteditable="false">${tags.join('')}</span>` : ''}</p>`;
}

/** 点选段落后的操作条：只用于重新定位；新建批注走正文里的划词小窗。 */
function selectionBar(view, ui) {
  const range = selectedRange(view.chapter.paragraphs, ui.selection);
  if (!range.length) return '';
  const label = range.length === 1 ? `¶${range[0].id}` : `¶${range[0].id} – ¶${range.at(-1).id}`;
  return `<div class="review-bar" role="toolbar" aria-label="已选段落">
    <span class="review-bar-label">已选 ${escape(label)}（${range.length} 段）</span>
    ${ui.formal && !ui.relocating ? button('添加批注', 'review-compose', { style: 'primary' }) : ''}
    ${button('取消选择', 'review-clear-selection', { style: 'ghost subtle' })}
  </div>`;
}

function relocateBar(view, ui) {
  const ann = view.annotations.find((item) => item.id === ui.relocating);
  return `<div class="review-notice" role="status">重新定位 ${escape(ann?.id ?? '')}：在正文里点选新的段落，再确认。
    <span class="review-notice-actions">${button('定位到所选段落', 'review-relocate-confirm', { style: 'primary', disabled: !ui.selection })}${button('取消', 'review-relocate-cancel', { style: 'ghost' })}</span>
  </div>`;
}

/** 改稿纸面上方的临时操作条（重新定位 / 已选段落）；旧长说明已移除，常驻提示在纸外工具行。 */
export function reviewPaperBars(view, ui) {
  if (!view?.chapter) return '';
  let html = '';
  if (ui.relocating) html += relocateBar(view, ui);
  if (ui.selection) html += selectionBar(view, ui);
  return html;
}

// ───────── 待审区：修订提案 ─────────

function inputView(proposal) {
  const input = proposal.input ?? {};
  const rows = [
    ['被批注段落', (input.target ?? []).map((para) => `¶${para.id}「${cut(para.text, 40)}」`).join('；') || '（无）'],
    ['前文', (input.context?.before ?? []).map((para) => `¶${para.id}`).join('、') || '（无）'],
    ['后文', (input.context?.after ?? []).map((para) => `¶${para.id}`).join('、') || '（无）'],
    ['被引用原文', input.referencedExcerpt?.text ? `${input.referencedExcerpt.chapterTitle} ¶${input.referencedExcerpt.paraId}「${cut(input.referencedExcerpt.text, 60)}」` : '（无）'],
    ['设定原文', input.settingText ? cut(input.settingText, 60) : '（无）'],
    ['本章契约', input.chapterContract ? `状态 ${input.chapterContract.state} · 视角 ${input.chapterContract.pov ?? '未指定'} · 章纲 ${cut(input.chapterContract.beat, 40) || '（无）'}` : '（无）'],
    ['角色状态卡', (input.characterCards ?? []).map((card) => `${card.name}：${cut([card.fixedTraits, card.voice, card.changeBoundary].filter(Boolean).join(' / '), 60)}`).join('；') || '（无）'],
    ['场景简报', input.sceneBrief ? `人物 ${input.sceneBrief.characters.length} · 关系 ${input.sceneBrief.relations.length} · 已确认事实 ${input.sceneBrief.facts.length}` : '（无）'],
    ['可改范围', `已锁定 ${input.finalizedBoundary?.finalizedParaIds?.length ?? 0} 段 / 草稿 ${input.finalizedBoundary?.draftParaIds?.length ?? 0} 段`],
    ['历史提案', (input.history ?? []).map((item) => `${item.proposalId}：${item.changes.map((change) => `¶${change.paraId} ${DECISION_LABELS[change.decision] ?? change.decision}${change.rejectReason ? `（${cut(change.rejectReason, 20)}）` : ''}`).join('、')}`).join('；') || '（无）']
  ];
  return `<div class="review-input"><h4>这次送给模型的输入</h4><dl>${rows.map(([term, value]) => `<dt>${escape(term)}</dt><dd>${escape(value)}</dd>`).join('')}</dl></div>`;
}

function changeBlock(proposal, change, annotation, ui, revisionId) {
  const pending = change.decision === 'pending';
  let html = `<div class="review-change is-${escape(change.kind)}" data-change-id="${escape(change.id)}">
    <div class="review-change-head">
      <span class="review-tag tone-${toneOf(annotation?.id ?? proposal.id)}">${change.kind === 'primary' ? '主改' : '连带'} ¶${escape(change.paraId)}</span>
      <span class="review-muted">改因 ${escape(annotation?.id ?? '')} · ${escape(typeLabel(annotation?.type))}</span>
      ${pending ? '' : badge(DECISION_LABELS[change.decision] ?? change.decision, change.decision === 'accepted' ? 'is-accepted' : 'is-rejected')}
    </div>
    <div class="review-diff">${changeDiff(change, ui.diffMode)}</div>
    <p class="review-reason">理由：${escape(change.reason)}</p>`;
  if (change.decision === 'rejected' && change.rejectReason) html += `<p class="review-reject-reason">拒绝理由：${escape(change.rejectReason)}</p>`;
  if (pending) {
    if (ui.rejectDraft && ui.rejectDraft.changeId === change.id) {
      html += `<div class="review-reject-box">
        <label for="review-reject-reason">拒绝理由（可选，会进入下一次修订）</label>
        <input id="review-reject-reason" name="review-reject-reason" type="text" value="${escape(ui.rejectDraft.reason)}" maxlength="2000" autocomplete="off">
        <div class="review-actions">${button('确认拒绝', 'review-reject-confirm', { style: 'primary', data: { proposal: proposal.id, change: change.id } })}${button('取消', 'review-reject-cancel', { style: 'ghost' })}</div>
      </div>`;
    } else {
      html += `<div class="review-actions">${button('接受', 'review-accept', { style: 'primary', disabled: blockPlaceholder(proposal.providerId === 'fake'), data: { proposal: proposal.id, change: change.id } })}${button('拒绝', 'review-reject-open', { style: 'toolbar', data: { proposal: proposal.id, change: change.id } })}</div>`;
    }
  } else if (revisionId) {
    html += `<div class="review-actions">${button(change.decision === 'accepted' ? '撤销接受' : '撤销拒绝', 'review-undo', { style: 'ghost subtle', value: revisionId })}</div>`;
  }
  return html + '</div>';
}

function proposalCard(entry, ui) {
  const { proposal, annotation, revisionIds } = entry;
  const pendingCount = proposal.changes.filter((change) => change.decision === 'pending').length;
  let html = `<article class="review-proposal" data-proposal-id="${escape(proposal.id)}">
    <header class="review-proposal-head">
      ${badge(typeLabel(annotation?.type), 'chapter-state')}${badge(severityLabel(annotation?.severity))}
      <strong>${escape(annotation?.id ?? '')}</strong>
      <span class="review-muted">${escape(proposal.id)} · ${escape(PROVIDER_LABELS[proposal.providerId] ?? proposal.providerId)} · ${fmtTime(proposal.createdAt)}</span>
    </header>`;
  if (annotation?.note) html += `<p class="review-note">说明：${escape(annotation.note)}</p>`;
  html += `<p class="review-impact">影响面：${escape(proposal.impact?.summary ?? '')}</p>`;
  html += `<div class="review-tools">
    <span class="review-seg" role="group" aria-label="对比方式">${button('行内', 'review-diff-mode', { style: ui.diffMode === 'inline' ? 'is-on' : '', value: 'inline' })}${button('双栏', 'review-diff-mode', { style: ui.diffMode === 'split' ? 'is-on' : '', value: 'split' })}</span>
    ${ui.developerMode ? button(ui.showInput[proposal.id] ? '收起输入' : '输入摘要', 'review-toggle-input', { style: 'ghost subtle', value: proposal.id }) : ''}
  </div>`;
  html += proposal.changes.map((change) => changeBlock(proposal, change, annotation, ui, revisionIds?.[change.id])).join('');
  if (!ui.formal && pendingCount >= 2 && !blockPlaceholder(proposal.providerId === 'fake')) {
    html += ui.confirmAll === proposal.id
      ? `<div class="review-confirm" role="alert"><p>确认接受全部 ${pendingCount} 处修改（含连带）？</p><div class="review-actions">${button('确认', 'review-accept-all-confirm', { style: 'primary', value: proposal.id })}${button('取消', 'review-accept-all-cancel', { style: 'ghost' })}</div></div>`
      : `<div class="review-actions">${button(`全部接受（${pendingCount}）`, 'review-accept-all-open', { style: 'toolbar', value: proposal.id })}</div>`;
  }
  if (ui.developerMode && ui.showInput[proposal.id]) html += inputView(proposal);
  return html + '</article>';
}

/** 审阅区里的「修订提案」：与批注共用同一个入口。 */
export function reviewProposals(pending, ui) {
  if (!pending?.proposals?.length) return '';
  let html = `<section class="review-proposals" aria-label="修订提案"><h3>修订提案 <small>${pending.proposals.length}</small></h3>`;
  if (!pending.paragraphsCurrent) {
    html += '<p class="review-notice">正文在生成这些提案之后有改动。进入审阅会按当前正文重新核对，过期的提案会自动作废。</p>';
  }
  html += pending.proposals.map((entry) => proposalCard(entry, ui)).join('');
  return html + '</section>';
}

// ───────── 批注面板（默认收起） ─────────

/** 批注字段的编辑表单：说明必填，类型与严重度是可清空的标签，其余选填。 */
function annotationEditForm(view, ui, book, ann) {
  const draft = ui.editDraft;
  const characters = book.entries.filter((item) => item.group === '人物');
  const others = view.otherChapters ?? [];
  const refChapter = others.find((item) => item.id === draft.refChapterId) ?? null;
  const knownCharacter = characters.some((item) => item.id === draft.characterId);
  const knownChapter = others.some((item) => item.id === draft.refChapterId);
  const chip = (active) => `chip${active ? ' is-on' : ''}`;
  const types = Object.keys(TYPE_LABELS)
    .map((type) => button(TYPE_LABELS[type], 'review-edit-type', { style: chip(draft.type === type), value: type, pressed: draft.type === type }))
    .join('');
  const severities = Object.keys(SEVERITY_LABELS)
    .map((severity) => button(SEVERITY_LABELS[severity], 'review-edit-severity', { style: chip(draft.severity === severity), value: severity, pressed: draft.severity === severity }))
    .join('');
  return `<form class="review-edit" id="review-edit-form" data-annotation-id="${escape(ann.id)}">
    <label for="review-edit-note">说明 <small>必填</small><textarea id="review-edit-note" name="review-edit-note" rows="3" maxlength="2000">${escape(draft.note)}</textarea></label>
    <fieldset class="review-chips"><legend>问题类型 <small>选填，再点一次取消</small></legend>${types}</fieldset>
    <fieldset class="review-chips"><legend>严重度 <small>选填，再点一次取消</small></legend>${severities}</fieldset>
    <label for="review-edit-character">关联角色 <small>选填</small><select id="review-edit-character" name="review-edit-character"><option value="">不关联</option>${characters.map((item) => `<option value="${escape(item.id)}"${item.id === draft.characterId ? ' selected' : ''}>${escape(item.name)}</option>`).join('')}${draft.characterId && !knownCharacter ? `<option value="${escape(draft.characterId)}" selected>${escape(draft.characterId)}（已不在资料里）</option>` : ''}</select></label>
    <label for="review-edit-ref-chapter">引用别的章节 <small>选填</small><select id="review-edit-ref-chapter" name="review-edit-ref-chapter"><option value="">不引用</option>${others.map((item) => `<option value="${escape(item.id)}"${item.id === draft.refChapterId ? ' selected' : ''}>${escape(item.title)}</option>`).join('')}${draft.refChapterId && !knownChapter ? `<option value="${escape(draft.refChapterId)}" selected>（原章节已不存在）</option>` : ''}</select></label>
    ${refChapter ? `<label for="review-edit-ref-para">被引用的段落 <small>选填</small><select id="review-edit-ref-para" name="review-edit-ref-para">${refChapter.paragraphs.map((para) => `<option value="${escape(para.id)}"${para.id === draft.refParaId ? ' selected' : ''}>${escape(`¶${para.id} ${cut(para.text, 30)}`)}</option>`).join('')}</select></label>` : ''}
    <label for="review-edit-setting">贴设定原文 <small>选填</small><textarea id="review-edit-setting" name="review-edit-setting" rows="2" placeholder="冲突的那条设定原文">${escape(draft.settingText)}</textarea></label>
    <p class="review-form-meta">锚点 ${escape(ann.anchorLabel)}（${ann.anchorCount} 段）</p>
    ${draft.errors?.length ? `<p class="form-error" role="alert">${draft.errors.map(escape).join('；')}</p>` : ''}
    <div class="review-actions">${button('保存修改', '', { style: 'primary', type: 'submit' })}${button('取消', 'review-edit-cancel', { style: 'ghost' })}</div>
  </form>`;
}
function annotationCard(ann, view, ui, book) {
  const proposal = ann.currentProposalId ? view.proposals.find((item) => item.id === ann.currentProposalId) : null;
  const busy = Boolean(ui.busy && ui.busy[ann.id]);
  let html = `<article class="review-card is-${escape(ann.status)}" data-annotation-id="${escape(ann.id)}">
    <header class="review-card-head">
      <span class="review-dot tone-${toneOf(ann.id)}"></span>
      <strong>${escape(typeLabel(ann.type))}</strong>
      ${badge(severityLabel(ann.severity))}${badge(statusLabel(ann.status), ann.status === 'stale' ? 'is-stale' : ann.status === 'accepted' ? 'is-accepted' : ann.status === 'rejected' ? 'is-rejected' : '')}
      <span class="review-card-id">${escape(ann.id)}</span>
    </header>
    <p class="review-card-meta">${button(ann.anchorLabel, 'review-jump-para', { style: 'link', value: ann.startParaId })}<span>${ann.anchorCount} 段</span></p>`;
  if (ann.focus) html += `<p class="review-card-focus">焦点句：「${escape(ann.focus.text)}」</p>`;
  if (ann.note) html += `<p class="review-card-note">说明：${escape(ann.note)}</p>`;
  if (ann.characterId) {
    const character = book.entries.find((item) => item.id === ann.characterId);
    html += `<p class="review-card-ref">角色：${escape(character?.name ?? ann.characterId)}</p>`;
  }
  if (ann.referenceView) html += `<p class="review-card-ref">引用：${escape(ann.referenceView.chapterTitle)} ¶${escape(ann.referenceView.paraId)}${ann.referenceView.text ? `「${escape(ann.referenceView.text)}」` : '（已不存在）'}</p>`;
  if (ann.settingRef) html += `<p class="review-card-ref">设定：${escape(ann.settingRef.text)}</p>`;
  if (ui.editing === ann.id && ui.editDraft) html += annotationEditForm(view, ui, book, ann);
  if (ann.status === 'stale') html += `<p class="review-notice">已失效：${escape(ann.staleReason ?? '原文已改动')}。旧提案不会套用，请重新定位。</p>`;

  const actions = [button('编辑', 'review-edit-open', { style: 'link', value: ann.id })];
  if (ann.status === 'open' || ann.status === 'rejected') {
    actions.push(button(busy ? '生成中…' : ann.status === 'rejected' ? '重新生成修订' : '生成修订', 'review-generate', { style: 'primary', value: ann.id, disabled: busy }));
    actions.push(button('标为不修', 'review-wontfix', { style: 'ghost', value: ann.id }));
  }
  if (ann.status === 'stale') actions.push(button('重新定位', 'review-relocate', { style: 'primary', value: ann.id }));
  if (ann.status === 'wontfix') actions.push(button('恢复为待处理', 'review-reopen', { style: 'ghost', value: ann.id }));
  if (proposal && proposal.changes.length) actions.push(button('查看提案', 'review-jump-proposal', { style: 'ghost subtle', value: proposal.id }));
  if (ann.proposalIds.length) actions.push(button(ui.showHistory[ann.id] ? '收起历史' : `提案历史（${ann.proposalIds.length}）`, 'review-toggle-history', { style: 'link', value: ann.id }));
  if (actions.length) html += `<div class="review-actions">${actions.join('')}</div>`;

  if (ui.showHistory[ann.id]) {
    const history = ann.proposalIds.map((id) => view.proposals.find((item) => item.id === id)).filter(Boolean);
    html += `<div class="review-history-list">${history.map((item) => `<div class="review-history-item"><span>${escape(item.id)}</span>${badge(item.invalidated ? '已失效' : item.changes.length ? '有改动' : '无改动', item.invalidated ? 'is-stale' : '')}<span class="review-muted">${fmtTime(item.createdAt)}</span>${item.changes.map((change) => `<p>${escape(`¶${change.paraId}（${change.kind === 'primary' ? '主改' : '连带'}）${DECISION_LABELS[change.decision] ?? change.decision}${change.rejectReason ? `，理由：${change.rejectReason}` : ''}`)}</p>`).join('')}${item.cannotSatisfy ? `<p>${escape(item.cannotSatisfy)}</p>` : ''}</div>`).join('')}</div>`;
  }
  return html + '</article>';
}

function revisionLog(view) {
  if (!view.revisions.length) return '';
  const rows = view.revisions.map((rev) => {
    const undoable = (rev.kind === 'accept' || rev.kind === 'reject') && !rev.undone;
    const prefix = rev.kind === 'reject' ? '拒绝理由：' : rev.kind === 'accept' ? '改动理由：' : '备注：';
    return `<div class="review-rev is-${escape(rev.kind)}">
      <div class="review-rev-head">
        ${badge(KIND_LABELS[rev.kind] ?? rev.kind, rev.kind === 'accept' ? 'is-accepted' : rev.kind === 'reject' ? 'is-rejected' : '')}
        ${rev.causeTag ? `<span class="review-tag tone-${toneOf(rev.causeTag.annotationId)}">改因 ${escape(rev.causeTag.annotationId)} · ${escape(rev.causeTag.typeLabel)}</span>` : ''}
        <span class="review-muted">${escape(rev.id)}${rev.proposalId ? ` · ${escape(rev.proposalId)}/${escape(rev.changeId)}` : ''}${rev.paraId ? ` · ¶${escape(rev.paraId)}` : ''} · ${fmtTime(rev.at)}</span>
      </div>
      ${rev.diff ? `<details class="review-rev-diff"><summary>查看改动</summary><div class="review-diff">${diffInline(rev.diff)}</div></details>` : ''}
      ${rev.reason ? `<p class="review-reason">${escape(prefix + rev.reason)}</p>` : ''}
      ${rev.undone ? `<p class="review-muted">已撤销（${fmtTime(rev.undoneAt)}）</p>` : undoable ? `<div class="review-actions">${button(rev.kind === 'accept' ? '撤销接受' : '撤销拒绝', 'review-undo', { style: 'ghost subtle', value: rev.id })}</div>` : ''}
    </div>`;
  }).join('');
  return `<details class="review-log"><summary>修订记录（${view.revisions.length}）</summary>${rows}</details>`;
}

/** 批注面板：修订模型、批注卡片、待审提案、修订记录。 */
export function reviewDock(view, ui, book, pending = null) {
  if (!view?.chapter) return '<div class="dock-scroll"><p class="empty">先打开一章正文。</p></div>';
  const providers = (view.providers ?? []).filter(item => item.id === 'zhijian' || !blockPlaceholder(true));
  const current = view.settings?.provider;
  const provider = providers.find((item) => item.id === current);
  let html = '<div class="dock-scroll review-dock">';
  html += `<label class="review-provider" for="review-provider">修订模型<select id="review-provider" name="review-provider">${providers.map((item) => `<option value="${escape(item.id)}"${item.id === current ? ' selected' : ''}>${escape(item.name)}</option>`).join('')}</select></label>`;
  if (provider) html += `<p class="review-hint">${escape(provider.note)}</p>`;
  html += '<p class="review-hint">在正文里划出一段文字，写一句批注，回车保存；按住 Shift 点击段落可整段添加批注，点段落左侧的色条或计数在这里查看。</p>';
  if (!view.annotations.length) html += '<p class="empty">这一章还没有批注。</p>';
  html += view.annotations.map((ann) => annotationCard(ann, view, ui, book)).join('');
  // 面板接管 AI 控制区那一列后，接受/拒绝提案也得在面板里够得着。
  html += reviewProposals(pending, ui);
  html += revisionLog(view);
  return html + '</div>';
}
