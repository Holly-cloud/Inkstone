// 吸引读者的写法面板与章节折叠区的纯展示函数；不取原文、不发请求，只读传入的视图数据。
import { escape, badge, button } from '../shared/ui/dom.js';
import { SCOPE_LABELS, MAX_PROMPT_CARDS, MAX_SOURCE_CHARS, MAX_TECHNIQUE_CARDS, techniquesOf, visibleTechniquesUsed } from './model.mjs';
import { originalityBlocked, originalityFindingKey } from './originality.mjs';

export const techniqueUsageText = (used) => (Array.isArray(used) && used.length
  ? used.map((item) => item.title + '〔' + item.type + '〕').join('、') : '');

export function techniquesUsedLine(used, book) {
  const visible = book ? visibleTechniquesUsed(book, used) : (Array.isArray(used) ? used : []);
  const text = techniqueUsageText(visible);
  return text ? `<p class="technique-use">本章技法 · ${escape(text)}</p>` : '';
}

export function originalityPanel(report) {
  const findings = report?.findings ?? [];
  if (!findings.length) return '';
  const order = { hard: 0, ack: 1 };
  const rows = [...findings].sort((a, b) => order[a.level] - order[b.level] || a.paragraph - b.paragraph);
  const blocked = originalityBlocked(report);
  const label = { hard: '必须改', ack: '需核对' };
  return `<details class="originality-check" role="group" aria-label="原创性提示"${blocked ? ' open' : ''}><summary>原创性提示 ${rows.length} 条${blocked ? ' · 含有硬性重合，需改写后再通过' : ' · 只作提示，不阻断通过'}</summary><ul>${rows.map((item) => {
    const key = originalityFindingKey(item);
    const noted = report.acks?.[key];
    return `<li><strong>${escape(label[item.level] ?? item.level)}</strong> · 第 ${item.paragraph} 段 · ${escape(item.message)}${item.level === 'ack' ? (noted ? ` · 已保留：${escape(noted)}` : button('写保留理由', 'originality-ack', { value: key, style: 'ghost subtle' })) : ''}</li>`;
  }).join('')}</ul></details>`;
}

const input = (label, name, value, attrs = '') => `<label>${escape(label)}<input name="${name}" value="${escape(value ?? '')}" ${attrs}></label>`;
const area = (label, name, value, rows = 2, attrs = '') => `<label>${escape(label)}<textarea name="${name}" rows="${rows}" ${attrs}>${escape(value ?? '')}</textarea></label>`;

export function techniqueCardsWorkspace(tech, vm) {
  const cards = tech.cards;
  const evidence = vm.evidence ?? {};
  const busy = Boolean(vm.busy);
  const list = cards.length ? cards.map((card) => {
    const quotes = evidence[card.id] ?? [];
    const scopeLabel = SCOPE_LABELS[card.scope] ?? card.scope;
    const editing = vm.editingCard?.id === card.id;
    const evidenceHtml = quotes.length
      ? quotes.map((row) => `<p class="technique-evidence">「${escape(row.quote)}」 · 段落 ${row.paragraph}</p>`).join('')
      : card.provenance === 'extracted' ? '<p class="technique-evidence">原文证据已随范本删除或不可用，仅保留禁用清单。</p>' : '';
    return `<article class="technique-card" data-card-id="${escape(card.id)}">
      <div class="technique-card-head"><strong>${escape(card.title)}</strong><span class="technique-meta">${escape(scopeLabel)} · ${escape(card.type)} · ${card.provenance === 'manual' ? '手工卡' : '提取卡'}</span>${badge(card.status === 'ready' ? '可用' : '草稿', 'chapter-state')}</div>
      <p class="technique-logic">${escape(card.logic.formula || '（未填公式）')}</p>
      <p class="technique-meta">兑现：${escape(card.logic.payoff || '—')} · 禁用词 ${card.avoid.length} 个</p>
      ${evidenceHtml}
      <div class="technique-actions">
        ${button(card.enabled ? '单卡启用中' : '单卡已停用', 'technique-card-toggle', { value: card.id, style: 'ghost subtle', pressed: card.enabled, disabled: busy })}
        ${card.status === 'draft' ? button('标为可用', 'technique-card-ready', { value: card.id, style: 'toolbar', disabled: busy }) : ''}
        ${button('编辑', 'technique-card-edit', { value: card.id, style: 'ghost subtle', disabled: busy })}
        ${button('复制为手工卡', 'technique-card-copy', { value: card.id, style: 'ghost subtle', disabled: busy })}
        ${button('删除', 'technique-card-delete-ask', { value: card.id, style: 'ghost subtle', disabled: busy })}
      </div>
      ${editing ? '' : ''}
    </article>`;
  }).join('') : '<p class="empty">还没有技法卡。可以从范本提取草稿卡，也可以新建手工卡。</p>';
  const editing = vm.editingCard;
  const d = vm.cardDraft ?? {};
  const editForm = editing ? `<form class="technique-form" onsubmit="return false">
    <h3>${editing.id === 'new' ? '新建手工卡' : '编辑技法卡'}</h3>
    <div class="technique-grid">${input('名称（必填，≤40 字）', 'card-title', d.title, 'required maxlength="40"')}${input('类型（必填，≤20 字）', 'card-type', d.type, 'required maxlength="20"')}${input('标签（逗号分隔）', 'card-tags', d.tags, 'maxlength="200"')}<label>粒度<select name="card-scope">${Object.entries(SCOPE_LABELS).map(([value, label]) => `<option value="${value}"${d.scope === value ? ' selected' : ''}>${label}</option>`).join('')}</select></label></div>
    ${area('期待建立 expectation', 'card-expectation', d.expectation)}${area('铺垫 setup', 'card-setup', d.setup)}${area('压力推进 pressure', 'card-pressure', d.pressure)}${input('情绪几拍（逗号分隔）', 'card-emotion', d.emotion)}${area('触发条件 trigger', 'card-trigger', d.trigger)}${area('兑现方式 payoff', 'card-payoff', d.payoff)}${area('可见变化 change', 'card-change', d.change)}${area('后续钩子 hook', 'card-hook', d.hook)}${input('节奏比例（整数逗号分隔）', 'card-rhythm', d.rhythm)}${input('建议篇幅 lengthHint', 'card-lengthHint', d.lengthHint, 'maxlength="60"')}${area('可迁移公式 formula（不含具体专名）', 'card-formula', d.formula)}${area('禁用照搬清单 avoid（逗号分隔，仅本机比对，不发模型）', 'card-avoid', d.avoid)}
    <div class="technique-actions">${button('保存技法卡', 'technique-card-save', { style: 'primary', disabled: busy })}${button('取消', 'technique-card-edit-cancel', { style: 'ghost' })}</div>
  </form>` : '';
  return `<div class="techniques-intro"><div><p>技法只是可选结构建议，不会改动设定、每章写作安排或事实；每章默认带入 1 条、最多 ${MAX_PROMPT_CARDS} 条。只有总开关开启、卡标为可用且单卡启用时才会进入正文生成输入。</p><p class="technique-meta">投影只含抽象形成逻辑，不含范本原文、短引、来源名、禁用词表或证据；每章投影总长 ≤1,200 字。</p></div>${button(tech.enabled ? '总开关：已开启' : '总开关：已关闭', 'techniques-toggle-enabled', { style: tech.enabled ? 'primary' : 'toolbar', pressed: tech.enabled, disabled: busy })}</div>
    <div class="techniques-row"><span>已保存技法卡 ${cards.length} / ${MAX_TECHNIQUE_CARDS} 张</span>${button('新建手工卡', 'technique-card-new', { style: 'toolbar', disabled: busy })}</div>
    ${vm.confirm?.type === 'card-delete' ? `<section class="technique-confirm" role="dialog" aria-label="确认删除技法卡"><p>删除技法卡会同时删除它的原文短引证据；不会改动作品设定或已写正文。</p><div class="technique-actions">${button('确认删除技法卡', 'technique-card-delete-confirm', { style: 'primary', disabled: busy })}${button('取消', 'technique-confirm-cancel', { style: 'ghost' })}</div></section>` : ''}
    ${editForm}
    <div class="technique-list">${list}</div>`;
}

export function techniquePanel(book, vm) {
  const tech = techniquesOf(book);
  const tab = vm.tab === 'cards' ? 'cards' : 'sources';
  const sources = vm.sources ?? [];
  const sourceList = sources.length ? sources.map((source) => `<article class="technique-source-card" data-source-id="${escape(source.id)}">
      <div class="technique-card-head"><strong>${escape(source.name)}</strong><span class="technique-meta">${escape(source.genre || '未填题材')}${source.note ? ' · ' + escape(source.note) : ''}</span></div>
      <p class="technique-meta">${source.chars} 字 · 已提取 ${source.extracted?.length ?? 0} 块${source.hash ? ' · 校验值 ' + escape(source.hash.slice(0, 12)) : ''}</p>
      <div class="technique-actions">
        ${button('查看原文', 'technique-source-view', { value: source.id, style: 'ghost subtle' })}
        ${button(source.extracted?.length ? '继续提取吸引读者的写法' : '提取吸引读者的写法', 'technique-extract', { value: source.id, style: 'toolbar', disabled: Boolean(vm.busy) })}
        ${button('删除范本', 'technique-source-delete-ask', { value: source.id, style: 'ghost subtle', disabled: Boolean(vm.busy) })}
      </div>
      ${vm.viewingSource?.id === source.id ? `<details open class="technique-source-view"><summary>原文预览（仅本机）</summary><pre>${escape(vm.viewingSource.text)}</pre>${button('收起原文', 'technique-source-view-close', { style: 'ghost subtle' })}</details>` : ''}
    </article>`).join('') : '<p class="empty">还没有范本。可粘贴一段外部作品片段，或选择 TXT 文件（UTF-8 / UTF-16 / GB18030，Markdown 按纯文本；DOCX、EPUB、PDF、OCR 不做）。</p>';
  const preview = vm.preview;
  const confirm = vm.confirm;
  const progress = vm.progress;
  const form = vm.form ?? {};
  const confirmExtract = confirm?.type === 'extract' ? (() => {
    const plan = vm.extractPlan;
    const pending = plan?.pending ?? [];
    return `<section class="technique-confirm" role="dialog" aria-label="确认提取吸引读者的写法">
      <h3>确认提取吸引读者的写法</h3>
      <p>范本：《${escape(plan?.name ?? '')}》 · ${plan?.chars ?? 0} 字 · 共 ${plan?.chunks?.length ?? 0} 个分块（每块约 6,000–8,000 字，相邻重叠约 200–300 字）。</p>
      <p>待提取 ${pending.length} 块；每块 1 次提取 + 至多 1 次结构修正，预计最多 ${pending.length * 2} 次调用。提取次数单独计算，不占用写作计划的生成次数。</p>
      <p>模型岗位：范本拆解（${escape(vm.roleLabel || '默认线路')}）；可在「模型设置」按岗位切换。</p>
      <p>发送范围：仅所选范本原文片段与段落序号；不含本作品资料、正文、事实或伏笔。原文只存本机范本区，换机需重新导入。</p>
      <div class="technique-actions">${button('确认提取', 'technique-extract-confirm', { style: 'primary', disabled: Boolean(vm.busy) })}${button('取消', 'technique-confirm-cancel', { style: 'ghost' })}</div>
    </section>`;
  })() : '';
  const progressHtml = progress ? `<section class="technique-progress" role="status">
      <strong>${progress.status === 'running' ? `正在提取第 ${progress.done + 1}/${progress.total} 块…` : progress.status === 'done' ? `提取完成：${progress.total} 块，新增 ${progress.added ?? 0} 张草稿卡${progress.rejected ? `；拒收 ${progress.rejected} 条未通过校验的条目（证据不命中或字段不合规，仅保存通过校验的卡）` : ''}` : progress.status === 'cancelled' ? `已取消提取：已完成 ${progress.done}/${progress.total} 块，已完成的草稿卡保留` : `第 ${progress.failedChunk + 1} 块提取失败：${escape(progress.error || '未知错误')}；已完成 ${progress.done} 块保留`}</strong>
      <div class="technique-actions">${progress.status === 'running' ? button('取消提取', 'technique-extract-cancel', { style: 'ghost subtle' }) : ''}${progress.status === 'failed' ? button('重试剩余块', 'technique-extract-retry', { value: progress.sourceId, style: 'toolbar' }) : ''}</div>
    </section>` : '';
  const confirmDelete = confirm?.type === 'source-delete' ? (() => {
    const source = sources.find((item) => item.id === confirm.id);
    return `<section class="technique-confirm" role="dialog" aria-label="确认删除范本"><h3>删除范本《${escape(source?.name ?? '')}》</h3><p>原文和原文短引会被删除；由它提取的技法卡会保留，但失去原文证据与照搬比对，只保留禁用清单。已写正文与作品设定不受影响。</p><div class="technique-actions">${button('确认删除范本', 'technique-source-delete-confirm', { style: 'primary', disabled: Boolean(vm.busy) })}${button('取消', 'technique-confirm-cancel', { style: 'ghost' })}</div></section>`;
  })() : '';
  const sourcesHtml = `<div class="techniques-intro"><div><p>外部范本原文与原文短引只保存在本机范本区，不进作品快照、导出或备份；换机或恢复备份后需重新导入范本才能恢复原文比对与证据展示（技法卡与禁用清单仍在）。这里与「参考旧书写新书」的旧书资料互不相通，参考旧书写新书不会带出范本原文。单份范本上限 ${MAX_SOURCE_CHARS} 字。</p></div></div>
    <section class="technique-add" aria-label="添加范本">
      <h3>添加范本</h3>
      ${area('粘贴范本片段', 'technique-paste', vm.pasteText, 4, 'maxlength="120000" placeholder="粘贴一段外部作品片段…（保存前可预览原文与字数）"')}
      <div class="technique-actions">${button('选择 TXT 文件（UTF-8 / UTF-16 / GB18030）', 'technique-choose-file', { style: 'toolbar', disabled: Boolean(vm.busy) })}${preview ? `<span class="technique-meta">已选择 ${escape(preview.fileName)} · ${escape(preview.encoding)} · ${preview.chars} 字</span>` : ''}</div>
      ${preview ? `<details open class="technique-source-view"><summary>读入预览 · ${preview.chars} 字</summary><pre>${escape(preview.text)}</pre></details>` : ''}
      <div class="technique-grid">${input('范本名称（必填，≤80 字）', 'technique-source-name', form.name, 'required maxlength="80"')}${input('题材（可选）', 'technique-source-genre', form.genre, 'maxlength="40"')}${input('备注（可选）', 'technique-source-note', form.note, 'maxlength="500"')}</div>
      <div class="technique-actions">${button('保存范本到本机', 'technique-source-save', { style: 'primary', disabled: Boolean(vm.busy) })}${button('清空输入', 'technique-source-clear', { style: 'ghost', disabled: Boolean(vm.busy) })}</div>
    </section>
    ${confirmDelete}${confirmExtract}${progressHtml}
    <section class="technique-sources" aria-label="本机范本列表"><h3>本机范本</h3>${sourceList}</section>`;
  const cardsHtml = techniqueCardsWorkspace(tech, vm);
  return `<div class="techniques-panel" data-panel="techniques">
    <header class="rules-head"><div><p class="eyebrow">《${escape(book.title)}》 · 吸引读者的写法</p><h2 id="techniques-title">吸引读者的写法</h2></div>
      <div class="rules-actions">${button('', 'techniques-close', { graphic: 'close', title: '关闭吸引读者的写法', style: 'icon-button' })}</div></header>
    <nav class="techniques-tabs" role="tablist" aria-label="吸引读者的写法分区">
      ${button('范本', 'techniques-tab', { value: 'sources', style: tab === 'sources' ? 'toolbar' : 'ghost', pressed: tab === 'sources' })}
      ${button('技法卡', 'techniques-tab', { value: 'cards', style: tab === 'cards' ? 'toolbar' : 'ghost', pressed: tab === 'cards' })}
      ${vm.error ? `<span class="form-error" role="alert">${escape(vm.error)}</span>` : ''}
    </nav>
    <div class="techniques-scroll" data-mode="${tab}">${tab === 'sources' ? sourcesHtml : cardsHtml}</div>
  </div>`;
}
