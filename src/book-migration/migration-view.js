import { escape, button, badge, fmt, noticeBar, buttonGroup } from '../shared/ui/dom.js';
import { pixelReader } from '../shared/ui/pixel-reader.js';
import { textField, textAreaField, selectField, formGroup, foldSection, inlineEditor } from '../shared/ui/fields.js';
import { entryCards, readingCard, readingHeader, readingProse } from '../shared/ui/cards.js';
import { infoRail, infoRailLayout } from '../shared/ui/info-rail.js';
import { elapsedText } from '../assistant/task-model.js';
import { migrationModeLabel, migrationStageLabels, migrationStepDone, migrationStepOf, migrationSourceCostNote, normalizeMappingDraft, MIGRATION_STEP_LABELS, SETTINGS_ANNOTATION_LIMITS } from './migration-model.mjs';
import { prepHead, prepPill, prepAcc, prepFact, prepUuidOfChapter, strategyPlain, fmtDateTime, PREP_CHEV } from '../project/prep-ui.js';

const STAGE_TONES = Object.freeze({ confirmed: 'ok', analyzed: 'accent', parsed: 'warn', cleared: 'warn' });

function stageBadge(stage) {
  return { badge: migrationStageLabels[stage] ?? '', tone: STAGE_TONES[stage] ?? 'neutral' };
}
function stepper(vm) {
  const unlocked = vm.derivedStep ?? migrationStepOf(vm.stage);
  return '<ol class="mig-steps prep-stepper" aria-label="参考旧书写新书步骤">' + MIGRATION_STEP_LABELS.map((label, index) => {
    const number = index + 1;
    const done = migrationStepDone(vm.stage, number);
    const current = number === vm.step;
    const state = current ? 'current' : done ? 'done' : 'pending';
    const locked = number > unlocked;
    const tip = locked ? '先完成第 ' + (number - 1) + ' 步「' + MIGRATION_STEP_LABELS[number - 2] + '」后可进入' : '';
    return '<li class="mig-step" data-state="' + state + '"><button type="button" class="button toolbar mig-step-button" data-action="migration-step" data-value="' + number + '"' + (current ? ' aria-current="step"' : '') + (locked ? ' aria-disabled="true" title="' + escape(tip) + '"' : '') + '><span class="mig-step-no">' + (done ? '✓' : number) + '</span>' + escape(label) + '</button></li>';
  }).join('') + '</ol>';
}

function formatBytes(bytes) {
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(2) + ' MiB' : bytes >= 1024 ? Math.round(bytes / 1024) + ' KB' : bytes + ' 字节';
}

function fileFormatLabel(fileName) {
  const ext = String(fileName ?? '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  return (ext || 'txt').toUpperCase();
}

function checksumPopover(p) {
  const sha = String(p.sha256 ?? '');
  if (!sha) return '';
  return '<span class="mig-checksum-wrap">'
    + '<button type="button" class="mig-checksum-btn" popovertarget="mig-checksum-pop" aria-label="查看完整校验值" title="查看完整校验值">'
    + '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.1" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 7.1v3.7M8 4.9v.3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>'
    + '</button>'
    + '<div class="mig-checksum-pop" id="mig-checksum-pop" popover role="dialog" aria-label="完整校验值">'
    + '<p class="mig-checksum-label">SHA-256 校验值</p><code class="mig-checksum-full">' + escape(sha) + '</code></div>'
    + '</span>';
}

function previewFooter(saveLabel, saveAction, vm) {
  return '<div class="prep-footer mig-preview-foot">'
    + '<span class="mig-foot-note">修改只在保存后生效</span>'
    + '<div class="mig-foot-actions">'
    + button('取消', 'migration-preview-cancel', { style: 'toolbar' })
    + button(saveLabel, saveAction, { style: 'primary', disabled: vm.busy })
    + '</div></div>';
}

function chapterRows(vm, { editable = false } = {}) {
  const rows = vm.working ?? vm.chapters ?? [];
  if (!rows.length) return '<p class="empty">还没有章节结果。</p>';
  return '<div class="mig-table-wrap"><table class="mig-table" aria-label="章节表"><thead><tr>'
    + '<th scope="col" class="mig-col-no">#</th><th scope="col" class="mig-col-title">标题</th><th scope="col" class="mig-col-words">字数</th><th scope="col" class="mig-col-flags">标记</th>'
    + (editable ? '<th scope="col" class="mig-col-actions">操作</th>' : '') + '</tr></thead><tbody>' + rows.map((row, index) => {
    const flags = Array.isArray(row.flags) ? [...row.flags] : [];
    // 可编辑行已有勾选控件表达「不参与 AI 读书」，标记列不再重复；只读表格仍用标记说明。
    if (row.ignored && !editable) flags.push('不参与 AI 读书');
    if (row.kind === 'preface') flags.push('卷首');
    const splitting = editable && vm.splitAt === index;
    return '<tr data-chapter-index="' + index + '" data-ignored="' + Boolean(row.ignored) + '"' + (splitting ? ' class="is-splitting"' : '') + '>'
      + '<td class="mig-col-no">' + (index + 1) + '</td>'
      + '<td class="mig-col-title">' + (editable
        ? '<input type="text" class="mig-title-input" aria-label="第 ' + (index + 1) + ' 章标题" maxlength="80" data-migration-title="' + index + '" value="' + escape(row.title) + '">'
        : escape(row.title)) + '</td>'
      + '<td class="mig-col-words">' + fmt(row.words ?? 0) + '</td>'
      + '<td class="mig-col-flags">' + (flags.length ? flags.map((flag) => badge(flag)).join(' ') : '—') + '</td>'
      + (editable ? '<td class="mig-row-actions"><div class="mig-actions">'
        + '<div class="mig-actions-line">'
        + '<label class="mig-ignore"><input type="checkbox" data-migration-preview-ignore="' + index + '"' + (row.ignored ? ' checked' : '') + '><span>不参与 AI 读书</span></label>'
        + '<span class="mig-action-btns">'
        + button('与上一章合并', 'migration-preview-merge', { value: String(index), style: 'toolbar', disabled: index === 0 || vm.planLocked })
        + button('拆分', 'migration-preview-split-open', { value: String(index), style: 'toolbar', disabled: vm.planLocked })
        + '</span></div>'
        + (splitting ? '<div class="mig-split"><span class="mig-split-label">本章第</span><input type="number" min="1" max="' + Math.max(1, (row.end - row.start) - 1) + '" aria-label="拆分位置（本章第几个字后）" data-migration-split-input="' + index + '" value="' + Math.floor(Math.max(1, row.end - row.start) / 2) + '"><span class="mig-split-label">字后</span>'
          + button('在此拆分', 'migration-preview-split-apply', { value: String(index), style: 'toolbar' }) + '</div>' : '')
        + '</div></td>' : '')
      + '</tr>';
  }).join('') + '</tbody></table></div>' + '<p class="prep-note">分章只记录每章在原文中的起止位置和标题，不会改动原文件；字数按去掉空白后的字符统计。</p>';
}

function stepOne(vm) {
  const parts = [];
  if (vm.planLocked) parts.push('<p class="prep-note">写作计划可以使用后，以下内容只能查看。</p>');
  if (vm.preview) {
    const p = vm.preview;
    const rowCount = (vm.working ?? vm.chapters ?? []).length;
    parts.push('<section class="prep-card mig-block mig-preview" aria-labelledby="mig-preview-title">'
      + '<div class="prep-card-head"><h2 class="prep-card-title" id="mig-preview-title">章节预览与调整</h2>' + prepPill('尚未保存', 'warn') + prepPill('仅保存在本机', 'neutral') + checksumPopover(p) + '</div>'
      + '<div class="mig-file">'
      + '<span class="mig-file-name">' + escape(p.fileName) + '</span>'
      + '<ul class="mig-chips" aria-label="文件信息">'
      + '<li class="mig-chip mig-chip-format">' + escape(fileFormatLabel(p.fileName)) + '</li>'
      + '<li class="mig-chip">' + escape(p.encoding) + '</li>'
      + '<li class="mig-chip">' + formatBytes(p.bytes) + '</li>'
      + '<li class="mig-chip">' + p.totalChapters + ' 章</li>'
      + (p.chapterCount !== p.totalChapters ? '<li class="mig-chip mig-chip-warn">参与 AI 读书 ' + p.chapterCount + ' 章</li>' : '')
      + '<li class="mig-chip">约 ' + fmt(p.charCount ?? 0) + ' 字</li>'
      + '</ul>'
      + '</div>'
      + (p.warnings?.length ? '<ul class="mig-warnings" aria-label="章节提示">' + p.warnings.map((item) => '<li>' + escape(item.message) + '</li>').join('') + '</ul>' : '')
      + '<div class="mig-list-head"><h3>章节清单</h3><span class="mig-list-meta">共 ' + rowCount + ' 章' + (vm.planLocked ? ' · 只能查看' : ' · 点标题即可修改，合并或拆分后记得保存') + '</span></div>'
      + chapterRows(vm, { editable: true })
      + previewFooter(vm.commitMode === 'index' ? '保存章节修改' : '保存章节结果', vm.commitMode === 'index' ? 'migration-commit-index' : 'migration-commit-source', vm)
      + '</section>');
    return parts.join('');
  }
  const source = vm.source;
  if (source?.sha256) {
    const cleared = source.copyState === 'cleared';
    const missing = cleared || vm.copyMissing;
    const fileCard = '<section class="prep-card mig-block"><div class="prep-card-head"><h2 class="prep-card-title">旧书文件</h2>'
      + (cleared ? prepPill('副本已删除', 'neutral') : vm.copyMissing ? prepPill('副本缺失', 'warn') : prepPill('已保存', 'ok'))
      + (vm.planLocked ? '<span class="prep-head-note">写作计划可以使用 · 内容只能查看</span>' : '') + '</div>'
      + '<div class="prep-facts prep-facts-3">'
      + prepFact('文件名', escape(source.fileName || '旧书'))
      + prepFact('文件大小', formatBytes(source.bytes ?? 0))
      + prepFact('旧书章节', (source.chapterCount ?? 0) + ' 章 <small>（共 ' + (source.indexCount ?? source.chapterCount ?? 0) + ' 个章节 · 约 ' + fmt(source.charCount ?? 0) + ' 字）</small>')
      + '</div>'
      + '<p class="prep-meta-line">校验值 ' + escape(String(source.sha256).slice(0, 16)) + '… · ' + (cleared ? '旧书副本已删除，不可查看、重新开始 AI 读书或比对原文。' : vm.copyMissing ? '本机副本缺失或损坏，请重新导入同一本旧书（按校验值关联）。' : '已保存在这台电脑的旧书资料里，可随时查看和再次使用（不会写入作品备份或导出）。') + '</p>'
      + (missing
        ? '<p class="prep-note">旧书不在，旧书原文比对不可用；已确认的旧书结构、新书设定和正文不受影响。重新导入同一本旧书可恢复查看、重新开始 AI 读书和原文比对。</p>'
          + (vm.desktop
            ? '<div class="prep-footer">' + button('重新导入同一本旧书', 'migration-choose-source', { style: 'primary', disabled: vm.busy }) + '</div>'
            : '<p class="prep-note">浏览器预览不能保存旧书副本；请在桌面版重新导入同一本旧书。</p>')
        : '<div class="prep-footer">'
          + button('查看旧书原文', 'migration-reference', { style: 'toolbar' })
          + button('章节清单（' + (source.chapterCount ?? 0) + ' 章）', 'prep-drawer', { style: 'toolbar', data: { drawer: 'chapters' } })
          + (!vm.planLocked && !vm.profileLocked ? button('编辑章节', 'migration-edit-index', { style: 'toolbar' }) : '')
          + button('删除旧书副本和 AI 读书结果', 'migration-clear-source', { style: 'toolbar' })
          + '</div>')
      + '</section>';
    parts.push(fileCard);
    if (vm.reference?.open) {
      parts.push('<section class="mig-block mig-reference prep-card"><div class="prep-card-head"><h2 class="prep-card-title">旧书原文（只能在这台电脑查看）</h2>' + prepPill('不会进入新书资料', 'neutral') + '</div>'
        + (vm.reference.chapter ? '<h4>' + escape(vm.reference.chapter.title) + '</h4><textarea class="manuscript" rows="14" readonly aria-label="旧书章节正文">' + escape(vm.reference.chapter.text) + '</textarea>' : '<p class="empty">选择章节查看旧书内容。</p>')
        + '<div class="mig-chapter-list">' + (vm.reference.chapters ?? []).map((row) => button((row.index + 1) + ' · ' + row.title + (row.ignored ? '（不参与 AI 读书）' : ''), 'migration-reference-chapter', { value: String(row.index), style: 'toolbar' })).join('') + '</div>'
        + button('收起原文', 'migration-reference-close', { style: 'ghost' }) + '</section>');
    }
    if (vm.editIndex) parts.push('<section class="prep-card mig-block mig-preview" aria-labelledby="mig-preview-title"><div class="prep-card-head"><h2 class="prep-card-title" id="mig-preview-title">编辑章节</h2>' + prepPill('尚未保存', 'warn') + '</div><div class="mig-list-head"><h3>章节清单</h3><span class="mig-list-meta">共 ' + ((vm.working ?? vm.chapters ?? []).length) + ' 章 · 点标题即可修改，合并或拆分后记得保存</span></div>' + chapterRows(vm, { editable: true }) + previewFooter('保存章节修改', 'migration-commit-index', vm) + '</section>');
    return parts.join('');
  }
  parts.push('<section class="prep-card mig-block"><div class="prep-card-head"><h2 class="prep-card-title">导入旧书 TXT</h2></div>'
    + '<p class="prep-body-text">支持 TXT，单份不超过 8 MiB。仅保存在本机，不会改动原文件。</p>'
    + '<details class="mig-help"><summary>更多说明</summary><p>支持 UTF-8 / UTF-16 / GB18030 编码，Markdown 按纯文本读取；不支持 DOCX、EPUB、PDF 或 OCR。旧书不会写入作品备份或导出，导入后可随时删除副本。旧书由你自行提供，来源与使用请自行把控；这里只整理与题材无关的故事结构，不逐章换名、改写或模仿文风。没有结局或明显未收束的旧书会在预览时提示，仍可继续。</p></details>'
    + (vm.desktop
      ? '<div class="prep-footer">' + button('选择 TXT 文件', 'migration-choose-source', { style: 'primary', disabled: vm.busy }) + '</div>'
      : '<p class="prep-note">浏览器预览不能保存旧书、本机副本或 AI 读书进度；请在桌面版应用里导入 TXT。</p>') + '</section>');
  return parts.join('');
}

function profileTabs(profile, dropped = [], editable = true, requested = '') {
  const drop = new Set(dropped);
  const keepBox = (key) => editable ? '<input type="checkbox" aria-label="保留 ' + escape(key) + '" data-migration-drop="' + escape(key) + '"' + (!drop.has(key) ? ' checked' : '') + '>' : '';
  const segments = profile.structure?.segments ?? [];
  const rhythm = profile.rhythm?.chapters ?? [];
  const chains = profile.payoffChains ?? [];
  const roles = profile.roleSlots ?? [];
  const gaps = profile.knowledge?.gaps ?? [];
  const rhythmShown = rhythm.slice(0, 24);
  const segRows = segments.map((seg) => '<tr><td>' + escape(seg.id) + '</td><td>' + escape((seg.sourceRange ?? []).join('–')) + '</td><td>' + escape(seg.role || '') + '</td><td>' + escape(seg.function || '') + '</td><td>' + escape(seg.turn || '') + '</td>' + (editable ? '<td>' + keepBox('seg:' + seg.id) + '</td>' : '') + '</tr>').join('');
  const rhythmRows = rhythmShown.map((row) => '<tr><td>' + row.index + '</td><td>' + row.intensity + '</td><td>' + escape(row.tension || '') + '</td><td>' + escape(row.emotion || '') + '</td><td>' + escape(row.hookIn || '') + '</td><td>' + escape(row.hookOut || '') + '</td>' + (editable ? '<td>' + keepBox(row.id) + '</td>' : '') + '</tr>').join('');
  const chainRows = chains.map((row) => '<tr><td>' + escape(row.id) + '</td><td>' + escape(row.type || '') + '</td><td>' + escape(row.setup || '') + '</td><td>' + escape(row.pressure || '') + '</td><td>' + escape(row.payoff || '') + '</td><td>' + escape(row.upgrade || '') + '</td><td>' + escape(row.expectation || '') + '</td>' + (editable ? '<td>' + keepBox('payoff:' + row.id) + '</td>' : '') + '</tr>').join('');
  const roleRows = roles.map((row) => '<tr><td>' + escape(row.id) + '</td><td>' + escape(row.function || '') + '</td><td>' + escape(row.motivation || '') + '</td><td>' + escape(row.obstacle || '') + '</td><td>' + escape(row.arc || '') + '</td><td>' + escape([row.voice?.sentenceLength, row.voice?.directness, row.voice?.emotionality].filter(Boolean).join(' / ')) + '</td>' + (editable ? '<td>' + keepBox('role:' + row.id) + '</td>' : '') + '</tr>').join('');
  const gapRows = gaps.map((row) => '<tr><td>' + escape(row.id) + '</td><td>' + escape(row.whoKnowsSlot || '') + '</td><td>' + escape(row.readerAdvantage || '') + '</td><td>' + escape(row.revealAt || '') + '</td><td>' + escape(row.holdUntil || '') + '</td>' + (editable ? '<td>' + keepBox('gap:' + row.id) + '</td>' : '') + '</tr>').join('');
  const droppedBy = (rows, prefix) => rows.filter((row) => drop.has(prefix + row.id)).length;
  const rhythmCount = rhythm.length > rhythmShown.length ? '显示 ' + rhythmShown.length + ' / 共 ' + rhythm.length + ' 章' : rhythm.length + ' 章';
  const sections = [
    { key: 'segments', label: '按剧情分段', total: segments.length, note: segments.length + ' 段', meta: '共 ' + segments.length + ' 段', rows: segRows, empty: '没有剧情段落。', head: '<th>编号</th><th>旧书章节</th><th>段落作用</th><th>内容要点</th><th>转折变化</th>', dropped: droppedBy(segments, 'seg:') },
    { key: 'rhythm', label: '每章起伏与悬念', total: rhythm.length, note: rhythmCount, meta: rhythm.length > rhythmShown.length ? '显示前 ' + rhythmShown.length + ' / 共 ' + rhythm.length + ' 行' : '共 ' + rhythm.length + ' 章', rows: rhythmRows, empty: '没有章节节奏行。', head: '<th>旧书章</th><th>强度</th><th>冲突走向</th><th>情绪</th><th>开头悬念</th><th>结尾悬念</th>', dropped: droppedBy(rhythm, '') },
    { key: 'chains', label: '读者期待与回报', total: chains.length, note: chains.length + ' 条', meta: '共 ' + chains.length + ' 条', rows: chainRows, empty: '没有读者期待与回报条目。', head: '<th>编号</th><th>类型</th><th>铺垫</th><th>压抑</th><th>回报</th><th>升级</th><th>读者期待</th>', dropped: droppedBy(chains, 'payoff:') },
    { key: 'roles', label: '角色作用与说话风格', total: roles.length, note: roles.length + ' 个', meta: '共 ' + roles.length + ' 个', rows: roleRows, empty: '没有角色作用条目。', head: '<th>编号</th><th>角色作用</th><th>想要什么</th><th>遇到什么阻碍</th><th>成长变化</th><th>说话风格</th>', dropped: droppedBy(roles, 'role:') },
    { key: 'gaps', label: '读者多知道的事', total: gaps.length, note: gaps.length + ' 条', meta: '共 ' + gaps.length + ' 条', rows: gapRows, empty: '没有读者多知道的事条目。', head: '<th>编号</th><th>知道的人</th><th>读者多知道什么</th><th>何时告诉读者</th><th>保留到哪章再揭晓</th>', dropped: droppedBy(gaps, 'gap:') }
  ];
  const active = sections.some((s) => s.key === requested) ? requested : (sections.find((s) => s.total > 0)?.key || 'segments');
  const activeLabel = sections.find((s) => s.key === active)?.label || '';
  const droppedTotal = sections.reduce((sum, s) => sum + s.dropped, 0);
  const tabs = sections.map((s) => '<button type="button" role="tab" class="prep-tab' + (s.key === active ? ' is-current' : '') + '" id="migration-profile-tab-' + s.key + '" aria-controls="migration-profile-panel-' + s.key + '" aria-selected="' + (s.key === active ? 'true' : 'false') + '" tabindex="' + (s.key === active ? '0' : '-1') + '" data-action="migration-profile-tab" data-value="' + s.key + '"><span class="prep-tab-name">' + escape(s.label) + '</span><span class="prep-tab-note">' + escape(s.note + (s.dropped ? ' · 已剔除 ' + s.dropped : '')) + '</span></button>').join('');
  const panels = sections.map((s) => '<section class="prep-candidate-block mig-profile-panel" id="migration-profile-panel-' + s.key + '" role="tabpanel" aria-labelledby="migration-profile-tab-' + s.key + '" data-profile-panel="' + s.key + '"' + (s.key === active ? '' : ' hidden') + '>'
    + '<div class="mig-profile-panel-head"><h3>' + escape(s.label) + '</h3><span class="prep-acc-meta">' + escape(s.meta) + '</span></div>'
    + (s.rows ? '<div class="mig-table-wrap"><table class="mig-table" aria-label="' + escape(s.label) + '"><thead><tr>' + s.head + (editable ? '<th>保留</th>' : '') + '</tr></thead><tbody>' + s.rows + '</tbody></table></div>' : '<p class="empty">' + escape(s.empty) + '</p>') + '</section>').join('');
  // 面板用 hidden 保留全部勾选框与输入，确认逻辑仍能一次读全；切换只改可见性与 ARIA。
  return '<div class="mig-profile" id="migration-profile-tabs" data-profile-tabs>'
    + '<p class="mig-profile-status">当前查看：<strong data-profile-current>' + escape(activeLabel) + '</strong> · 已剔除 <span data-profile-dropped>' + droppedTotal + '</span> 条</p>'
    + '<div class="prep-tabs mig-profile-tabs" role="tablist" aria-label="旧书结构分区">' + tabs + '</div>'
    + '<div class="mig-profile-panels">' + panels + '</div></div>';
}

function structureSummaryCard(vm, profile) {
  const analysis = vm.analysis ?? {};
  const used = analysis.usedCalls ?? 0;
  return '<section class="prep-card prep-summary-card">'
    + '<div class="prep-card-head"><h2 class="prep-card-title">旧书结构</h2>' + prepPill('已确认 · 只能查看', 'ok') + '<span class="prep-acc-meta">第 ' + escape(profile.version ?? 1) + ' 版</span>'
    + '<details class="prep-details prep-version-details"><summary>记录详情</summary><div class="prep-version-panel"><dl>'
    + '<dt>完整校验码</dt><dd>' + escape(profile.hash ?? '') + '</dd>'
    + '<dt>确认时间（原始记录）</dt><dd>' + escape(profile.confirmedAt ?? '') + '</dd>'
    + '<dt>补充说明</dt><dd>' + escape(profile.note || '无') + '</dd>'
    + '<dt>AI 读书次数说明</dt><dd>AI 读书单独计数，不占用写作计划的生成次数。已调用 ' + escape(used) + ' 次。</dd>'
    + '</dl></div></details></div>'
    + '<div class="prep-facts prep-facts-3">'
    + prepFact('结构版本', '第 ' + escape(profile.version ?? 1) + ' 版')
    + prepFact('确认时间', profile.confirmedAt ? escape(fmtDateTime(profile.confirmedAt)) : '未记录')
    + '<div class="prep-fact"><p class="prep-fact-label">AI 读书已用</p><p class="prep-fact-value">' + escape(used) + ' 次</p></div>'
    + '</div></section>';
}

const ANALYSIS_STEPS = [['extract', '抽取'], ['merge', '合并'], ['abstract', '抽象']];

function analysisLive(vm, analysis) {
  const status = vm.analysisStatus ?? { stage: 'prepare', phase: '准备 AI 读书', percent: 0 };
  const progress = analysis?.progress ?? {}, extract = progress.extract, merge = progress.merge;
  const current = ANALYSIS_STEPS.findIndex(([key]) => key === status.stage);
  const steps = ANALYSIS_STEPS.map(([key, label], index) => '<li class="prep-step' + (current > index ? ' is-done' : current === index ? ' is-current' : '') + '">' + label + '</li>').join('');
  const parts = ['整体进度 ' + status.percent + '%'];
  if (extract) parts.push('抽取 ' + (extract.done ?? 0) + '/' + extract.total + ' 批');
  if (merge) parts.push('合并 ' + (merge.done ?? 0) + '/' + merge.total + ' 批');
  parts.push('AI 已用 ' + (analysis?.usedCalls ?? 0) + ' 次');
  const startedAt = vm.analysisStartedAt || '';
  return '<div class="prep-live" data-migration-live data-prep-live data-prep-started="' + escape(startedAt) + '" role="group" aria-label="AI 正在读书">'
    + '<div class="prep-live-main">'
    + '<span class="prep-live-reader">' + pixelReader({ size: 48 }) + '</span>'
    + '<div class="prep-live-head"><strong class="prep-live-batch">AI 正在读书</strong>'
    + '<span class="prep-live-stage">' + escape(status.phase) + '</span>'
    + (startedAt ? '<span class="prep-live-elapsed">已运行 <time data-prep-elapsed="' + escape(startedAt) + '">' + escape(elapsedText(startedAt)) + '</time></span>' : '')
    + '</div></div>'
    + '<progress class="prep-budget-bar" max="100" value="' + status.percent + '" aria-label="AI 读书进度 ' + status.percent + '%"></progress>'
    + '<ol class="prep-live-steps" aria-label="AI 读书阶段">' + steps + '</ol>'
    + '<span class="prep-live-done">' + escape(parts.join(' · ')) + '</span>'
    + '<p class="prep-live-hint">AI 读书在后台进行，可随时暂停；完成后会在这里显示待确认的旧书结构。</p>'
    + '</div>';
}

function stepTwo(vm) {
  const parts = [];
  const source = vm.source;
  if (!source?.sha256) return '<section class="prep-card mig-block"><p class="prep-empty">先在 ① 导入并保存旧书 TXT。</p>' + button('去导入旧书', 'migration-step', { value: '1', style: 'toolbar' }) + '</section>';
  if (source.copyState === 'cleared' || vm.copyMissing) return '<section class="prep-card mig-block"><p class="prep-empty">旧书不在，无法开始 AI 读书；请先重新导入同一本旧书。</p>' + button('去导入旧书', 'migration-step', { value: '1', style: 'toolbar' }) + '</section>';
  const analysis = vm.analysis ?? null, profile = vm.profile;
  const running = analysis?.state === 'running';
  // 确认前：保留原有可剔除条目与补充说明的编辑表格，便于作者核对后确认。
  if (profile && !profile.confirmedAt) {
    parts.push('<section class="prep-card mig-block"><div class="prep-card-head"><h2 class="prep-card-title">旧书结构（待确认）</h2>' + prepPill('待确认', 'warn') + '<span class="prep-head-note">可取消勾选不想保留的条目</span></div>'
      + '<p class="prep-note">情绪与强度为估算值，不保证故事同样精彩或完全原创。</p>'
      + (vm.analysis?.reason ? '<p class="prep-note" role="status">' + escape(vm.analysis.reason) + '</p>' : '')
      + profileTabs(profile, profile.droppedIds ?? [], !vm.planLocked, vm.profileTab)
      + '<label class="prep-field-label mig-profile-note-label">补充说明（可选）<textarea id="migration-profile-note" rows="3" maxlength="2000">' + escape(profile.note ?? '') + '</textarea></label>'
      + (vm.planLocked ? '' : '<div class="prep-footer mig-profile-foot"><span class="mig-profile-foot-note">切换分区不会丢失已勾选和补充说明</span>' + button('确认旧书结构', 'migration-confirm-profile', { style: 'primary', disabled: vm.busy }) + '</div>')
      + '</section>');
    return parts.join('');
  }
  if (!profile?.confirmedAt) {
    parts.push('<section class="prep-card mig-block"><div class="prep-card-head"><h2 class="prep-card-title">发送范围与 AI 调用统计</h2></div>'
      + '<p class="prep-body-text"><strong>旧书正文会发送给当前线路（' + escape(vm.migrationRouteLabel || 'DeepSeek 线路') + '）的模型服务，仅用于整理故事结构；结果只保存在本机。</strong></p>'
      + '<p class="prep-note">AI 读书单独计数，不占用写作计划的生成次数；按实际调用次数统计，不限次数。</p>'
      + (vm.estimate ? '<p class="prep-note" data-migration-estimate>预计使用 AI 约 ' + vm.estimate.estimated + ' 次（片段抽取 ' + vm.estimate.extract + ' · 合并 ' + vm.estimate.merge + ' · 抽象 ' + vm.estimate.abstract + ' · 新书设定 ' + vm.estimate.map + '）。' + (analysis ? ' 已调用 ' + escape(analysis.usedCalls ?? 0) + ' 次。' : '') + '</p>' : '')
      + (analysis?.reason ? '<p class="prep-note" role="status">' + escape(analysis.reason) + '</p>' : '')
      + (vm.analyzing ? analysisLive(vm, analysis) : '')
      + (!vm.analyzing && ['paused', 'failed'].includes(analysis?.state) && analysis?.progress?.extract
        ? '<p class="prep-note" data-migration-saved-progress>已保存进度：抽取 ' + escape(analysis.progress.extract.done ?? 0) + '/' + escape(analysis.progress.extract.total ?? 0) + ' 批'
          + (analysis.progress.merge ? ' · 合并 ' + escape(analysis.progress.merge.done ?? 0) + '/' + escape(analysis.progress.merge.total ?? 0) + ' 批' : '')
          + '；AI 已调用 ' + escape(analysis.usedCalls ?? 0) + ' 次。</p>' : '')
      + '<div class="prep-footer">'
      + (vm.analyzing
        ? (running ? button('暂停读书', 'migration-pause-analysis', { style: 'primary' }) : button('正在启动…', 'migration-analyze', { style: 'primary', disabled: true }))
        : button(vm.resumeAnalysis ? '继续读书' : '开始 AI 读书', 'migration-analyze', { style: 'primary', disabled: vm.busy || vm.planLocked }))
      + '</div></section>');
    return parts.join('');
  }
  // 已确认旧书结构：按预览布局，主区只保留一屏可读摘要，完整表格进右侧抽屉。
  const segments = profile.structure?.segments ?? [];
  const rhythm = profile.rhythm?.chapters ?? [];
  const chains = profile.payoffChains ?? [];
  const roles = profile.roleSlots ?? [];
  const gaps = profile.knowledge?.gaps ?? [];
  const segRows = segments.map((seg, index) => '<button type="button" class="prep-seg-row" data-action="prep-drawer" data-drawer="seg" data-index="' + index + '" aria-label="查看 ' + escape(seg.id) + ' ' + escape(seg.role || '') + ' 的完整内容">'
    + '<span class="prep-seg-id">' + escape(seg.id) + '</span>'
    + '<span class="prep-seg-range">旧书 ' + escape((seg.sourceRange ?? []).join('–')) + ' 章</span>'
    + '<span class="prep-seg-main"><span class="prep-seg-role">' + escape(seg.role || '') + '</span><span class="prep-seg-fn">' + escape(seg.function || '') + '</span></span>'
    + PREP_CHEV + '</button>').join('');
  const collapsedRows = [
    ['rhythm', '每章起伏与悬念', rhythm.length + ' 章', '每章的强度、情绪、开头和结尾悬念'],
    ['chains', '读者期待与回报', chains.length + ' 条', '怎样铺垫、压抑、给出回报和升级'],
    ['roles', '角色作用与说话风格', roles.length + ' 个', '每个角色负责什么、想要什么、会怎样变化'],
    ['gaps', '读者多知道的事', gaps.length + ' 条', '谁知道内情、什么时候告诉读者']
  ].map(([section, title, meta, desc]) => '<button type="button" class="prep-row-btn" data-action="prep-drawer" data-drawer="blueprint" data-section="' + section + '"><span class="prep-row-btn-main"><strong>' + escape(title) + '</strong> <span class="prep-acc-meta">' + escape(meta) + '</span><span class="prep-row-btn-desc">' + escape(desc) + '</span></span><span class="prep-acc-right">查看详情' + PREP_CHEV + '</span></button>').join('');
  parts.push(structureSummaryCard(vm, profile));
  parts.push('<div class="prep-stats" aria-label="结构概览">'
    + '<div class="prep-stat"><strong>' + segments.length + '</strong><span>个剧情段落</span></div>'
    + '<div class="prep-stat"><strong>' + rhythm.length + '</strong><span>章起伏与悬念</span></div>'
    + '<div class="prep-stat"><strong>' + chains.length + '</strong><span>条期待与回报</span></div>'
    + '<div class="prep-stat"><strong>' + roles.length + '</strong><span>个角色作用</span></div>'
    + '<div class="prep-stat"><strong>' + gaps.length + '</strong><span>条读者多知道的事</span></div>'
    + '</div>');
  parts.push('<div class="prep-section-head"><h2>结构内容</h2></div>');
  parts.push('<div class="prep-block-list">'
    + '<details class="prep-acc" open><summary><span class="prep-acc-title">按剧情分段</span><span class="prep-acc-meta">' + segments.length + ' 段</span><span class="prep-acc-right">' + prepPill('已确认', 'ok') + PREP_CHEV + '</span></summary>'
    + '<div class="prep-acc-body"><div class="prep-seg-list">' + segRows + '</div><div class="prep-block-foot">' + button('查看全部 ' + segments.length + ' 段', 'prep-drawer', { style: 'toolbar small', data: { drawer: 'blueprint', section: 'segments' } }) + '</div></div></details>'
    + collapsedRows
    + '</div>');
  parts.push('<div class="prep-card-foot"><button type="button" class="button toolbar" data-action="prep-drawer" data-drawer="blueprint" data-section="segments">查看完整旧书结构</button><span class="prep-note">旧书原文与分章索引只读。</span></div>');
  return parts.join('');
}

function targetWeightLabel(target) {
  return '第 ' + target.chapterIndex + ' 章';
}

const SETTINGS_FIELD_IDS = Object.freeze({
  newGenre: 'migration-new-genre', idea: 'migration-idea', premise: 'migration-premise',
  worldDirection: 'migration-world-direction', protagonist: 'migration-protagonist',
  characters: 'migration-characters', forbidden: 'migration-forbidden', strategy: 'migration-strategy',
});
const SETTINGS_AI_KEYS = Object.freeze(['newGenre', 'premise', 'worldDirection', 'protagonist', 'characters']);
const SETTINGS_CARD_ORDER = Object.freeze(['newGenre', 'idea', 'premise', 'worldDirection', 'protagonist', 'characters', 'forbidden']);
const SETTINGS_META = Object.freeze({
  newGenre: { title: '新题材', maxlength: 60, required: true, error: '请填写新题材。', placeholder: '例如：民国悬疑、星际冒险' },
  idea: { title: '核心创意', maxlength: 600, multiline: true, rows: 3, optional: true, placeholder: '例如：奇幻悬疑，失忆的修复师靠公开校验复原被篡改的契约，一边查旧案，一边保住师妹的记忆。', hint: '题材、主角与核心冲突、想要的走向，写一两句即可。不确定的话，留空让 AI 先写。' },
  premise: { title: '新书的主线与结局', maxlength: 2400, multiline: true, rows: 7, required: true, error: '请填写新书的主线与结局。', placeholder: '写清主角想要什么、阻力是什么、结局怎样。', hint: '写清主角想要什么、遇到什么阻力、最后走向怎样的结局。' },
  worldDirection: { title: '世界设定方向', maxlength: 1200, multiline: true, rows: 4, placeholder: '力量或资源要付出什么代价，世界的边界在哪里。' },
  protagonist: { title: '主角起点', maxlength: 1200, multiline: true, rows: 4, placeholder: '开局身份、处境与最想改变的事。' },
  characters: { title: '主要角色方向', maxlength: 1600, multiline: true, rows: 5, placeholder: '可写性格、目标与关系。' },
  forbidden: { title: '不想保留的旧书内容', maxlength: 600, placeholder: '例如仍想规避的旧书元素，用顿号或逗号分隔' },
});
export const MIGRATION_CHECK_CARDS = Object.freeze([
  { key: 'genre', id: 'migration-card-genre', no: '01', title: '题材与创意', fields: Object.freeze([
    { key: 'newGenre', scope: 'settings', label: '题材', kind: 'lead', editorId: 'migration-new-genre', limit: 60 },
    { key: 'idea', scope: 'settings', label: '核心创意', kind: 'prose', editorId: 'migration-idea', limit: 600, optional: true },
  ]) },
  { key: 'premise', id: 'migration-card-premise', no: '02', title: '主线与结局', fields: Object.freeze([
    { key: 'premise', scope: 'settings', label: '主线与结局', kind: 'prose', editorId: 'migration-premise', limit: 2400 },
    { key: 'conflict', scope: 'reconstruction', label: '主要冲突', kind: 'prose', editorId: 'migration-map-conflict', limit: 600, optional: true },
    { key: 'solutions', scope: 'reconstruction', label: '如何解决', kind: 'prose', editorId: 'migration-map-solutions', limit: 600, optional: true },
    { key: 'costs', scope: 'reconstruction', label: '胜利的代价', kind: 'prose', editorId: 'migration-map-costs', limit: 600, optional: true },
    { key: 'consequences', scope: 'reconstruction', label: '留下的影响', kind: 'prose', editorId: 'migration-map-consequences', limit: 600, optional: true },
  ]) },
  { key: 'world', id: 'migration-card-world', no: '03', title: '世界设定', fields: Object.freeze([
    { key: 'worldDirection', scope: 'settings', label: '世界设定方向', kind: 'prose', editorId: 'migration-world-direction', limit: 1200 },
    { key: 'worldRules', scope: 'reconstruction', label: '世界规则', kind: 'list', editorId: 'migration-map-world', limit: 9000, optional: true },
  ]) },
  { key: 'cast', id: 'migration-card-cast', no: '04', title: '主角与其他人物', fields: Object.freeze([
    { key: 'protagonist', scope: 'settings', label: '主角', kind: 'prose', editorId: 'migration-protagonist', limit: 1200 },
    { key: 'characters', scope: 'settings', label: '其他人物', kind: 'prose', editorId: 'migration-characters', limit: 1600, optional: true },
  ]) },
]);
const SETTINGS_AI_LABELS = Object.freeze({ newGenre: '新题材', premise: '主线与结局', worldDirection: '世界设定方向', protagonist: '主角起点', characters: '主要角色方向' });
const pad2 = (number) => String(number).padStart(2, '0');

function settingsSource(vm, key) {
  const recorded = vm.settingsSources?.[key];
  if (recorded === 'ai' || recorded === 'user') return recorded;
  if (!String(vm.mappingForm?.[key] ?? '').trim()) return 'user';
  if (key === 'idea' || key === 'forbidden' || key === 'strategy') return 'user';
  // 旧数据没有来源记录：和 AI 一起写里只有新题材是用户输入，四个详细设定按 AI 内容处理；全部交给 AI 全算 AI。
  if (vm.settingsMode === 'hybrid') return key === 'newGenre' ? 'user' : 'ai';
  if (vm.settingsMode === 'ai') return 'ai';
  return 'user';
}

function aiFillLiveBlock(vm, missing) {
  if (!vm.aiFillBusy) return '';
  const count = missing.length || 5;
  const mode = vm.settingsMode;
  const heading = mode === 'ai' ? 'AI 正在构思整套设定…' : mode === 'hybrid' ? 'AI 正在按你的输入生成 ' + count + ' 项设定…' : 'AI 正在补全 ' + count + ' 项设定…';
  const stage = mode === 'ai' ? '按已确认的旧书结构构思' : mode === 'hybrid' ? '先读你的新题材与核心创意，再展开其余设定' : '按已确认的旧书结构补全空白字段';
  return '<div class="prep-live mig-ai-fill-live" data-migration-ai-fill-live role="status" aria-live="polite">'
    + '<div class="mig-live-head"><span class="mig-spinner" aria-hidden="true"></span><strong class="prep-live-batch">' + escape(heading) + '</strong><span class="prep-live-stage">' + escape(stage) + '</span></div>'
    + '<progress class="prep-budget-bar mig-progress-indeterminate" max="100" aria-label="AI 正在生成新书设定"></progress>'
    + '<p class="prep-live-hint">正在生成，请稍候；期间会暂时锁定表单与按钮。失败不会改动你写的内容，可再点一次重试。</p></div>';
}

function aiFillErrorBlock(vm) {
  return vm.aiFillError ? noticeBar(escape(vm.aiFillError), { tone: 'danger', attrs: 'data-migration-ai-fill-error' }) : '';
}

function analysisUsageText(vm) {
  return vm.analysis
    ? 'AI 读书已用 ' + escape(vm.analysis.usedCalls ?? 0) + ' 次（另计）'
    : 'AI 读书次数单独计算';
}

function settingsBackButton(formLocked) {
  return '<button type="button" class="ui-form-back" data-action="migration-settings-back"' + (formLocked ? ' disabled' : '') + '><span aria-hidden="true">←</span> 更换填写方式</button>';
}

function settingsAiNote(vm, missing, mode) {
  const keptCount = Math.max(0, 5 - missing.length);
  const idea = String(vm.mappingForm?.idea ?? '').trim();
  const genre = String(vm.mappingForm?.newGenre ?? '').trim();
  const missingNames = missing.map((key) => SETTINGS_AI_LABELS[key] ?? key).join('、');
  if (mode === 'hybrid') {
    const parts = [genre ? '新题材' : '', idea ? '核心创意' : ''].filter(Boolean);
    const basis = parts.length ? '按你写的' + parts.join('与') + '重新生成' : '按已确认的旧书结构补全';
    return missing.length
      ? '下一步会' + basis + ' ' + missing.length + ' 项详细设定（' + missingNames + '）；你写的字段保留不变。'
      : '可生成的设定都已由你写好并保留；AI 没有需要重写的字段。';
  }
  const basis = idea ? '按你的核心创意与已确认的旧书结构' : '按已确认的旧书结构';
  return missing.length
    ? '只补全空白字段：' + (mode === 'ai' ? '按已确认的旧书结构生成' : basis + '补全') + ' ' + missing.length + ' 项（' + missingNames + '）' + (keptCount ? '；已填写的 ' + keptCount + ' 项保留不变' : '') + '。'
    : '五个可填写字段都已有内容；AI 只补全空白字段，不会覆盖你写的内容。';
}

// 批注高亮：按纯文本转义后只包裹匹配片段，不把用户文字当 HTML。
function highlightAnnotations(text, annotations) {
  const plain = String(text ?? '');
  const marks = [];
  for (const ann of annotations ?? []) {
    const quote = String(ann.quote ?? '');
    if (!quote) continue;
    const parts = quote.includes('\n') ? quote.split(/\r?\n/u).map((part) => part.trim()).filter((part) => part.length >= 2) : [quote];
    for (const part of parts) {
      let from = 0;
      while (from < plain.length) {
        const index = plain.indexOf(part, from);
        if (index < 0) break;
        marks.push({ start: index, end: index + part.length, id: ann.id });
        from = index + part.length;
      }
    }
  }
  if (!marks.length) return escape(plain);
  marks.sort((a, b) => a.start - b.start || b.end - a.end);
  let out = '', cursor = 0;
  for (const mark of marks) {
    if (mark.start < cursor) continue;
    out += escape(plain.slice(cursor, mark.start))
      + '<mark class="ui-annotation-mark" data-annotation-id="' + escape(mark.id) + '">' + escape(plain.slice(mark.start, mark.end)) + '</mark>';
    cursor = mark.end;
  }
  return out + escape(plain.slice(cursor));
}

function fieldAnnotations(vm, key) {
  return (vm.annotations ?? []).filter((item) => item.field === key);
}

function annotationStale(vm, annotation) {
  return !String(vm.mappingForm?.[annotation.field] ?? '').includes(annotation.quote);
}

function settingsAnnotationList(vm, key, formLocked) {
  const list = fieldAnnotations(vm, key);
  if (!list.length) return '';
  return '<section class="ui-card-annotations" aria-label="本节批注" data-annotation-field="' + escape(key) + '">' + list.map((annotation) => {
    const stale = annotationStale(vm, annotation);
    const editing = vm.annotationDraft?.id === annotation.id;
    return '<article class="ui-annotation-item' + (editing ? ' is-editing' : '') + '" data-annotation-id="' + escape(annotation.id) + '">'
      + '<p class="ui-annotation-quote' + (stale ? ' ui-annotation-stale' : '') + '">' + (stale ? '原文已变更 · ' : '') + escape(annotation.quote) + '</p>'
      + '<p class="ui-annotation-note">' + escape(annotation.note) + '</p>'
      + (formLocked ? '' : '<div class="ui-annotation-actions">'
        + button('编辑批注', 'migration-annotation-edit', { value: annotation.id, style: 'toolbar' })
        + button('删除批注', 'migration-annotation-delete', { value: annotation.id, style: 'toolbar' })
        + '</div>')
      + '</article>';
  }).join('') + '</section>';
}

function settingsAnnotationComposer(vm, key, formLocked) {
  const draft = vm.annotationDraft;
  if (formLocked || !draft || draft.field !== key) return '';
  return '<div class="ui-annotation-composer" data-annotation-composer role="group" aria-label="批注编辑">'
    + '<p class="ui-annotation-composer-head">' + (draft.id ? '编辑批注' : '添加批注') + ' · 选中原文「' + escape(draft.quote) + '」</p>'
    + textAreaField({ id: 'migration-annotation-input', name: 'annotationNote', label: '批注内容', value: draft.note ?? '', rows: 3, maxlength: SETTINGS_ANNOTATION_LIMITS.note, counter: true, placeholder: '写下这段文字的修改意见…', hideLabel: true })
    + '<div class="ui-annotation-composer-foot">'
    + button('取消', 'migration-annotation-cancel', { style: 'toolbar' })
    + button(draft.id ? '保存批注修改' : '保存批注', 'migration-annotation-save', { style: 'primary' })
    + '</div></div>';
}

// 检查页：四张固定阅读卡，每张卡初始就带「修改」，点开只让该卡原地编辑。
function mapLiveBlock(vm) {
  if (!vm.mapBusy) return '';
  return '<div class="prep-live mig-ai-fill-live mig-map-live" data-migration-map-live role="status" aria-live="polite">'
    + '<div class="mig-live-head"><span class="mig-spinner" aria-hidden="true"></span><strong class="prep-live-batch">AI 正在生成新书设定…</strong><span class="prep-live-stage">按当前设定生成主线、世界与人物</span></div>'
    + '<progress class="prep-budget-bar mig-progress-indeterminate" max="100" aria-label="AI 正在生成新书设定"></progress>'
    + '<p class="prep-live-hint">正在生成，请稍候；期间会暂时锁定按钮。</p></div>';
}

function checkReconstructionData(vm) {
  const source = vm.confirmedMapping?.confirmedAt ? vm.confirmedMapping.reconstruction : vm.mappingDraft;
  return normalizeMappingDraft(source ?? {});
}

function fieldRawValue(vm, field, rec) {
  if (field.scope === 'reconstruction') {
    const value = rec[field.key];
    return Array.isArray(value) ? value : String(value ?? '');
  }
  return String(vm.mappingForm?.[field.key] ?? '');
}

function checkReadCardBody(vm, card) {
  const rec = checkReconstructionData(vm);
  const parts = [];
  for (const field of card.fields) {
    const value = fieldRawValue(vm, field, rec);
    const text = Array.isArray(value) ? value.join('\n') : String(value ?? '');
    if (!text.trim()) continue;
    if (field.kind === 'list') {
      const items = Array.isArray(value) ? value : text.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
      if (!items.length) continue;
      parts.push('<section class="ui-read-sub"><h4>' + escape(field.label) + '</h4><ul class="ui-read-list">' + items.map((item) => '<li>' + escape(item) + '</li>').join('') + '</ul></section>');
      continue;
    }
    if (field.scope === 'reconstruction') {
      parts.push('<section class="ui-read-sub ui-check-extra" data-check-extra="' + escape(field.key) + '"><h4>' + escape(field.label) + '</h4>' + readingProse(text, { empty: '' }) + '</section>');
      continue;
    }
    const annotations = fieldAnnotations(vm, field.key);
    const renderText = annotations.length ? (line) => highlightAnnotations(line, annotations) : null;
    const host = (className) => '<div' + (className ? ' class="' + className + '"' : '') + ' data-annotation-host="' + escape(field.key) + '">';
    if (field.key === 'newGenre') {
      parts.push(host('') + readingProse(text, { lead: true, empty: '', renderText }) + '</div>');
      continue;
    }
    if (field.key === 'protagonist' || field.key === 'characters') {
      const label = field.key === 'protagonist' ? '主角' : '其他人物';
      parts.push('<section class="ui-read-sub"><h4>' + label + '</h4>' + host('') + readingProse(text, { empty: '', renderText }) + '</div></section>');
      continue;
    }
    parts.push(host('ui-check-field') + readingProse(text, { empty: '', renderText }) + '</div>');
  }
  return parts.length ? parts.join('') : '<p class="ui-read-empty">未填写</p>';
}

function checkEditCardBody(vm, card, formLocked) {
  const rec = checkReconstructionData(vm);
  const fields = card.fields.map((field) => {
    const value = fieldRawValue(vm, field, rec);
    const raw = Array.isArray(value) ? value.join('\n') : String(value ?? '');
    const cls = field.kind === 'lead' ? 'ui-read-lead' : 'ui-read-prose';
    return '<div class="ui-card-edit-field">'
      + '<div class="ui-card-edit-label-row"><label class="ui-card-edit-label" for="' + escape(field.editorId) + '">' + escape(field.label) + (field.optional ? ' <span class="ui-card-edit-opt">选填</span>' : '') + '</label>'
      + '<span class="ui-field-counter" id="' + escape(field.editorId) + '-count" data-counter-for="' + escape(field.editorId) + '">' + raw.length + '/' + field.limit + '</span></div>'
      + inlineEditor({ id: field.editorId, name: field.key, label: field.label, value: raw, maxlength: field.limit, required: !field.optional, className: cls, attrs: 'data-migration-field-editor="' + escape(field.key) + '"' })
      + '</div>';
  }).join('');
  return '<div class="ui-card-editbox">' + fields
    + '<div class="ui-card-edit-foot"><span class="ui-card-edit-note">直接改文字；保存只更新这一节，不跳页、不会自动改写已生成计划或正文。</span>'
    + button('取消', 'migration-card-edit-cancel', { style: 'toolbar', disabled: formLocked })
    + button('保存修改', 'migration-card-edit-save', { style: 'primary', disabled: formLocked })
    + '</div></div>';
}

function checkCardAnnotations(vm, card, formLocked, editing) {
  const locked = formLocked || editing;
  return card.fields.filter((field) => field.scope === 'settings')
    .map((field) => settingsAnnotationList(vm, field.key, locked) + settingsAnnotationComposer(vm, field.key, locked)).join('');
}

function checkCard(vm, card, formLocked) {
  const editing = vm.settingsEditingCard === card.key;
  const action = editing
    ? '<span class="ui-editing-tag">正在修改</span>'
    : '<button type="button" class="ui-card-edit-btn" data-action="migration-card-edit" data-value="' + escape(card.key) + '" aria-label="修改' + escape(card.title) + '"' + (formLocked ? ' disabled' : '') + '>修改</button>';
  const body = (editing ? checkEditCardBody(vm, card, formLocked) : checkReadCardBody(vm, card)) + checkCardAnnotations(vm, card, formLocked, editing);
  const attrs = 'id="' + escape(card.id) + '" data-settings-card="' + escape(card.key) + '" tabindex="-1"' + (editing ? ' data-migration-card-editing="true"' : '');
  return readingCard({ index: card.no, title: card.title, action, body, className: 'ui-check-card', attrs });
}

function checkPage(vm) {
  const confirmed = Boolean(vm.confirmedMapping?.confirmedAt);
  const formLocked = Boolean(vm.editLocked || vm.busy || vm.mapBusy || vm.aiFillBusy || vm.reviewBusy);
  const cards = MIGRATION_CHECK_CARDS.map((card) => checkCard(vm, card, formLocked)).join('');
  const notices = [];
  if (vm.mapError && !vm.mapBusy) {
    notices.push(noticeBar('<span data-migration-map-error>上次没有生成新书设定结构（' + escape(vm.mapError) + '）；你的设定已保留，可直接下一步，或再试一次。</span> '
      + button('重试生成', 'migration-retry-map', { style: 'toolbar', disabled: formLocked }), { tone: 'info' }));
  }
  if (vm.mappingWarning) notices.push(noticeBar(escape(vm.mappingWarning), { tone: 'warn', attrs: 'data-migration-map-warning' }));
  if (vm.mapBusy) notices.push(mapLiveBlock(vm));
  const actions = '<div class="ui-rail-actions" data-migration-settings-bar>'
    + button('下一步：准备与写作', 'migration-confirm-mapping', { style: 'primary', disabled: formLocked })
    + '</div>';
  const editingCard = MIGRATION_CHECK_CARDS.find((card) => card.key === vm.settingsEditingCard);
  const rail = infoRail({
    ariaLabel: '新书设定目录与操作', heading: '本页目录', toggleLabel: '本页目录',
    items: MIGRATION_CHECK_CARDS.map((card, index) => ({ id: card.id, target: card.id, number: card.no, title: card.title,
      current: vm.settingsEditingCard ? vm.settingsEditingCard === card.key : index === 0 })),
    actions, actionsLabel: '新书设定操作', className: 'ui-settings-rail',
    attrs: editingCard ? 'data-info-rail-pin="' + escape(editingCard.id) + '"' : '',
  });
  const header = readingHeader({
    kicker: '第 3 步 · 新书设定', title: '检查新书设定',
    subtitle: confirmed ? '可随时回看和原地修改；保存只更新设定，不会自动改写已生成的计划或正文。' : '看过一遍，想改哪里就点「修改」；之后仍可回来改。',
  });
  const main = '<div class="ui-reading-column">' + header + notices.join('')
    + '<div class="ui-reading-list" data-migration-settings-cards>' + cards + '</div></div>';
  return '<section class="mig-settings ui-reading-page mig-settings-check" data-migration-settings-view="read" data-migration-settings-state="' + (confirmed ? 'confirmed' : 'draft') + '" aria-label="检查新书设定">'
    + infoRailLayout({ rail, main, className: 'ui-settings-reading-layout' }) + '</section>';
}

function settingsChoosePage(vm) {
  const formLocked = Boolean(vm.aiFillBusy || vm.mapBusy || vm.busy || vm.editLocked);
  const cards = entryCards({
    action: 'migration-settings-mode', ariaLabel: '新书设定填写方式', disabled: formLocked, attrs: 'data-migration-settings-mode-block',
    items: [
      { value: 'self', number: '01', need: '需填 5–7 项', icon: '✎', title: '我自己来写', desc: '按故事方向、世界与人物，亲手填完这本新书的全部设定。', go: '开始填写' },
      { value: 'hybrid', number: '02', need: '只需 1–2 个输入框', icon: '✎+', title: '和 AI 一起写', desc: '写下新题材或核心创意，剩下的设定交给 AI 补全。', go: '写两句' },
      { value: 'ai', number: '03', need: '无需填写', icon: '✦', title: '全部交给 AI', desc: 'AI 按旧书结构直接构思，生成后你先读、再决定。', go: '直接构思' },
    ],
  });
  return '<section class="mig-settings ui-reading-page" data-migration-settings-view="choose" aria-label="新书设定"><div class="ui-reading-column">'
    + '<div class="ui-entry-head"><p class="ui-reading-kicker">第 3 步 · 新书设定 · 填写分工</p><h2 class="ui-reading-title">选一种写法，按这条路走</h2>'
    + '<p class="ui-reading-sub">三种方式进入后看到的是完全不同的页面；选定后仍可返回更换。</p></div>'
    + cards + '<p class="ui-entry-foot">写完后点一次主按钮：AI 按需生成设定与结构，随后进入同一张检查页。</p></div></section>';
}

function settingsSelfPage(vm) {
  const form = vm.mappingForm ?? {};
  const busy = Boolean(vm.aiFillBusy || vm.mapBusy);
  const formLocked = busy || Boolean(vm.busy || vm.editLocked);
  const question = (key, number, ask) => {
    const meta = SETTINGS_META[key];
    const common = {
      id: SETTINGS_FIELD_IDS[key], name: key, label: meta.title, value: form[key] ?? '', maxlength: meta.maxlength,
      required: Boolean(meta.required), optional: Boolean(meta.optional), counter: true, readonly: formLocked,
      placeholder: meta.placeholder ?? '', hint: meta.hint ?? '', error: meta.error ?? '', question: ask, number: pad2(number),
    };
    return meta.multiline ? textAreaField({ ...common, rows: meta.rows ?? 4 }) : textField(common);
  };
  const fields = '<div class="ui-question-stack">'
    + question('newGenre', 1, '这是一个什么样的故事？')
    + question('premise', 2, '故事从哪儿开始，最后走向哪里？')
    + question('worldDirection', 3, '这个世界靠什么运转？')
    + question('protagonist', 4, '主角是谁，从哪里出发？')
    + question('characters', 5, '还会遇到哪些重要的人？')
    + '</div>';
  const optional = '<div class="ui-opt-row">'
    + foldSection({ title: '核心创意', hint: '选填 · 600 字以内', body: textAreaField({ id: SETTINGS_FIELD_IDS.idea, name: 'idea', label: '核心创意', value: form.idea ?? '', rows: 3, maxlength: 600, optional: true, counter: true, readonly: formLocked, placeholder: SETTINGS_META.idea.placeholder, hint: SETTINGS_META.idea.hint }) })
    + foldSection({ title: '不想保留的旧书内容', hint: '选填', body: textField({ id: SETTINGS_FIELD_IDS.forbidden, name: 'forbidden', label: '不想保留的旧书内容', value: form.forbidden ?? '', maxlength: 600, optional: true, counter: true, readonly: formLocked, placeholder: SETTINGS_META.forbidden.placeholder }) })
    + foldSection({ title: '改写方式', hint: '固定', className: 'ui-opt-wide', body: selectField({ id: SETTINGS_FIELD_IDS.strategy, name: 'strategy', label: '改写方式', value: form.strategy || '守住节奏与爽点位', items: [['守住节奏与爽点位', '保留旧书的起伏与回报（默认）']], disabled: formLocked, hint: '保留旧书的起伏与回报：不逐章换名、不同义改写、不模仿旧书文风。' }) })
    + '</div>';
  return '<section class="mig-settings ui-reading-page" data-migration-settings-view="form" data-migration-settings-mode="self" aria-label="新书设定"'
    + (busy ? ' aria-busy="true" data-migration-generating="true"' : '') + '><div class="ui-form-column">'
    + '<div class="prep-card ui-form-card">' + settingsBackButton(formLocked)
    + '<h2 class="ui-form-title">自己写完整设定</h2><p class="ui-form-sub">顺着下面的问题往下写，不必一次填满；所有内容只保存在这台电脑上。</p>'
    + aiFillErrorBlock(vm) + fields + optional + mapLiveBlock(vm)
    + '<div class="ui-form-actions"><span class="ui-form-note">下一步调用 1 次 AI 生成新书设定结构；不发送旧书原文 · ' + analysisUsageText(vm) + '。</span>'
    + button(vm.mapBusy ? 'AI 正在生成新书设定…' : '下一步：生成并检查新书设定', 'migration-start-generation', { style: 'primary', disabled: formLocked })
    + '</div></div></div></section>';
}

function settingsHybridPage(vm) {
  const form = vm.mappingForm ?? {};
  const busy = Boolean(vm.aiFillBusy || vm.mapBusy);
  const formLocked = busy || Boolean(vm.busy || vm.editLocked);
  const missing = Array.isArray(vm.aiFillMissing) ? vm.aiFillMissing : [];
  const fields = '<div class="ui-form-fields">'
    + textField({ id: SETTINGS_FIELD_IDS.newGenre, name: 'newGenre', label: '新题材', value: form.newGenre ?? '', maxlength: 60, counter: true, readonly: formLocked, disabled: formLocked, placeholder: '例如：奇幻悬疑、星际冒险' })
    + textAreaField({ id: SETTINGS_FIELD_IDS.idea, name: 'idea', label: '核心创意', value: form.idea ?? '', rows: 3, maxlength: 600, optional: true, counter: true, readonly: formLocked, disabled: formLocked, placeholder: SETTINGS_META.idea.placeholder, hint: 'AI 会先读你写的核心创意，再按它生成其余详细设定；不会改写你写下的文字。' })
    + '</div>';
  const optional = '<div class="ui-opt-row">' + foldSection({ title: '不想保留的旧书内容', hint: '选填 · 生成时作为规避约束', className: 'ui-opt-wide', body: textField({ id: SETTINGS_FIELD_IDS.forbidden, name: 'forbidden', label: '不想保留的旧书内容', value: form.forbidden ?? '', maxlength: 600, optional: true, counter: true, readonly: formLocked, disabled: formLocked, placeholder: SETTINGS_META.forbidden.placeholder }) }) + '</div>';
  const targets = missing.length ? '<div class="ui-taskline" data-migration-ai-targets aria-label="下一步 AI 将生成的设定"><span class="ui-taskline-lead">AI 将生成</span>' + missing.map((key) => '<span class="ui-taskchip">' + escape(SETTINGS_AI_LABELS[key] ?? key) + '</span>').join('') + '</div>' : '';
  const flow = '<p class="ui-hybrid-flow" data-migration-hybrid-flow>写下想法 <span aria-hidden="true">→</span> AI 生成设定与结构 <span aria-hidden="true">→</span> 在一张检查页看一遍、原地改</p>';
  const calls = missing.length ? 2 : 1;
  const callNote = missing.length ? '本次调用 2 次（生成设定 1 次 + 生成新书设定 1 次）' : '本次调用 1 次（生成新书设定）';
  return '<section class="mig-settings ui-reading-page" data-migration-settings-view="form" data-migration-settings-mode="hybrid" aria-label="新书设定"'
    + (busy ? ' aria-busy="true" data-migration-generating="true"' : '') + '><div class="ui-form-column">'
    + '<div class="prep-card ui-form-card">' + settingsBackButton(formLocked)
    + '<h2 class="ui-form-title">先写一点，其余交给 AI</h2><p class="ui-form-sub">写新题材或核心创意，填一项也可以；点下一步后 AI 会先完整读你写的内容，再沿它生成主线、世界、主角与角色设定，已写的字不会被改写（旧书结构只作节奏与功能参考）。</p>'
    + flow + fields + targets + optional + aiFillLiveBlock(vm, missing) + mapLiveBlock(vm) + aiFillErrorBlock(vm)
    + '<div class="ui-form-actions"><span class="ui-form-note">' + callNote + ' · 不发送旧书原文 · ' + analysisUsageText(vm) + '。' + escape(settingsAiNote(vm, missing, 'hybrid')) + '</span>'
    + button(busy ? (vm.mapBusy ? 'AI 正在生成新书设定…' : 'AI 正在生成设定…') : '下一步：生成并检查新书设定', 'migration-start-generation', { style: 'primary', disabled: formLocked })
    + '</div></div></div></section>';
}

function settingsAllAiPage(vm) {
  const form = vm.mappingForm ?? {};
  const busy = Boolean(vm.aiFillBusy || vm.mapBusy);
  const formLocked = busy || Boolean(vm.busy || vm.editLocked);
  const missing = Array.isArray(vm.aiFillMissing) ? vm.aiFillMissing : [];
  const chips = '<div class="ui-taskline">' + SETTINGS_AI_KEYS.map((key) => '<span class="ui-taskchip">' + escape(SETTINGS_AI_LABELS[key]) + '</span>').join('') + '</div>';
  const optional = '<div class="ui-opt-row">' + foldSection({ title: '不想保留的旧书内容', hint: '选填 · 告诉 AI 这次要避开什么', className: 'ui-opt-wide', body: textField({ id: SETTINGS_FIELD_IDS.forbidden, name: 'forbidden', label: '不想保留的旧书内容', value: form.forbidden ?? '', maxlength: 600, optional: true, counter: true, readonly: formLocked, disabled: formLocked, placeholder: SETTINGS_META.forbidden.placeholder }) }) + '</div>';
  const calls = missing.length ? 2 : 1;
  const callNote = missing.length ? '本次调用 2 次（生成设定 1 次 + 生成新书设定 1 次）' : '本次调用 1 次（生成新书设定）';
  return '<section class="mig-settings ui-reading-page" data-migration-settings-view="form" data-migration-settings-mode="ai" aria-label="新书设定"'
    + (busy ? ' aria-busy="true" data-migration-generating="true"' : '') + '><div class="ui-form-column ui-form-column-narrow">'
    + '<div class="prep-card ui-form-card">' + settingsBackButton(formLocked)
    + '<h2 class="ui-form-title">今天不用动笔</h2><p class="ui-form-sub">选择全部交给 AI 不需要填写任何设定。AI 会参考已确认的旧书结构，直接构思一整套新书设定，生成后进入同一张检查页。</p>'
    + chips + '<p class="ui-form-prose">改写方式固定为「守住节奏与爽点位」：保留旧书的起伏与回报，不逐章换名、不同义改写、不模仿旧书文风。生成后直接进入检查页，可逐项原地修改再决定下一步。</p>'
    + optional + aiFillLiveBlock(vm, missing) + mapLiveBlock(vm) + aiFillErrorBlock(vm)
    + '<div class="ui-form-actions"><span class="ui-form-note">' + callNote + ' · 不发送旧书原文 · ' + analysisUsageText(vm) + '。' + escape(settingsAiNote(vm, missing, 'ai')) + '</span>'
    + button(busy ? (vm.mapBusy ? 'AI 正在生成新书设定…' : 'AI 正在构思…') : '开始生成新书设定', 'migration-start-generation', { style: 'primary', disabled: formLocked })
    + '</div></div></div></section>';
}

function stepThree(vm) {
  const confirmed = vm.confirmedMapping;
  const draft = vm.mappingDraft;
  if (confirmed?.confirmedAt || draft || vm.settingsView === 'read') return checkPage(vm);
  const view = ['choose', 'form'].includes(vm.settingsView) ? vm.settingsView : 'choose';
  if (view === 'choose') return settingsChoosePage(vm);
  const mode = ['self', 'ai', 'hybrid'].includes(vm.settingsMode) ? vm.settingsMode : 'self';
  if (mode === 'self') return settingsSelfPage(vm);
  if (mode === 'hybrid') return settingsHybridPage(vm);
  return settingsAllAiPage(vm);
}
function stepFour(vm) {
  const confirmed = vm.confirmedMapping, p = vm.planWindow, plan = vm.production ?? {};
  const parts = [];
  if (vm.profile?.confirmedAt && confirmed?.confirmedAt) {
    const checks = vm.checksSummary;
    const rhythmNotes = vm.rhythmNotes ?? [];
    const chapter = vm.currentChapter;
    const warningsList = '<ul class="prep-notes-list"><li>生成时只参考旧书结构和已确认的新书设定，不带入旧书原文、中间稿或不想保留的内容。</li>'
      + '<li>旧书原文与分章索引只读；改新书设定不会自动改写已生成计划或正文。</li></ul>';
    parts.push('<section class="prep-card"><div class="prep-card-head"><h2 class="prep-card-title">开始准备前的检查</h2>' + prepPill('都已完成', 'ok') + '</div>'
      + (vm.mappingStale ? '<p class="prep-note" data-migration-settings-stale role="status">新书设定已更新；当前写作计划与已生成内容仍基于旧设定，未自动改写；重新生成筹备后会使用新设定。</p>' : '')
      + '<ul class="prep-check-list">'
      + '<li><span class="prep-tick">✓</span>旧书结构已确认 <em>第 ' + escape(vm.profile.version ?? 1) + ' 版 · ' + escape(String(vm.profile.hash || '').slice(0, 12)) + '…</em></li>'
      + '<li><span class="prep-tick">✓</span>新书设定已确认 <em>第 ' + escape(confirmed.mappingVersion ?? 1) + ' 版 · ' + escape(confirmed.newGenre || '') + '</em></li>'
      + '<li><span class="prep-tick">✓</span>计划章数 <em>' + escape(plan.targetCount ?? 0) + ' 章</em></li>'
      + '<li><span class="prep-tick">✓</span>AI 调用统计 <em>已调用 ' + escape(plan.usedCalls ?? 0) + ' 次（按实际调用统计，AI 读书次数另算）</em></li>'
      + '</ul>'
      + '<div class="prep-footer"><button type="button" class="button primary" data-action="prep-group" data-value="prep">查看准备进度</button>'
      + (vm.draftable ? button('去写正文', 'navigate', { value: 'write', style: 'toolbar' }) : '') + '</div>'
      + '</section>');
    parts.push(prepAcc({
      title: '旧书的使用规则', meta: '生成范围与只读规则',
      body: warningsList + (p?.costNote ? '<p class="prep-note mig-cost">' + escape(p.costNote) + '</p>' : ''),
     
    }));
    parts.push('<section class="prep-card"><div class="prep-card-head"><h2 class="prep-card-title">正文检查参考</h2>' + prepPill('只提示 · 不打分', 'neutral') + '</div>'
      + '<div class="prep-tool-list"><div class="prep-tool-row"><div><strong>新旧内容重复检查</strong>' + (checks ? prepPill('已检查 ' + checks.checked + ' 章', 'ok') + '<p class="prep-note">严重问题 ' + escape(checks.hard) + ' 个 · 旧书原文比对不可用 ' + escape(checks.unavailable) + ' 章</p>' : '<p class="prep-note">生成或改写正文时会自动检查。</p>') + '</div></div></div>'
      + (rhythmNotes.length ? prepAcc({ title: '旧书节奏与正文对照', meta: rhythmNotes.length + ' 条提示', body: '<ul class="prep-notes-list">' + rhythmNotes.map((note) => '<li>' + escape(note) + '</li>').join('') + '</ul>' }) : '')
      + '</section>');
    if (chapter) {
      const check = chapter.check;
      const checkText = check ? (check.hard ? '本章新旧内容重复检查有严重问题（命中不想保留的旧书内容或与旧书原文重合），改写后重新检查；问题未处理不能写入正文。' : !check.available ? '旧书不在，旧书原文比对不可用；已检查不想保留的旧书内容。' : check.findings.length ? '本章新旧内容重复检查有提示项：' + check.findings.map((f) => f.message).join(' ') : '本章新旧内容重复检查通过。') : chapter.staleCheck ? '正文已改，上次检查已失效；可点「检查当前章」重新核对。' : '本章尚未做过新旧内容重复检查（生成或重写时自动检查）。';
      parts.push('<section class="prep-card" data-migration-chapter-check><div class="prep-card-head"><h2 class="prep-card-title">当前章节</h2><span class="prep-head-note">' + escape(chapter.title || '') + '</span></div>'
        + '<div class="prep-tool-row"><div><strong>本章新旧内容重复检查</strong>' + (check?.hard ? prepPill('有问题', 'danger') : check && check.findings?.length ? prepPill('有提示', 'warn') : check ? prepPill('通过', 'ok') : prepPill('未检查', 'neutral')) + '<p class="prep-note">' + escape(checkText) + '</p></div>'
        + button('检查当前章', 'migration-check-chapter', { style: 'toolbar', disabled: !chapter.hasBody }) + '</div></section>');
    }
    if (chapter) {
      parts.push('<section class="prep-card"><div class="prep-card-head"><h2 class="prep-card-title">请 AI 点评本章（可选）</h2>' + prepPill(chapter.review ? '已点评' : '未点评', chapter.review ? 'ok' : 'neutral') + '</div>'
        + '<p class="prep-note">手动触发，每次额外计一次 AI 使用（不占写作计划次数）；只提建议，不改正文。</p>'
        + (chapter.review ? '<div class="mig-review"><p class="prep-note">上次点评（第 ' + escape(String(chapter.review.revision ?? '')) + ' 版 · ' + escape(chapter.review.at || '') + '）：</p><pre class="mig-review-text">' + escape(chapter.review.text || '') + '</pre></div>' : '')
        + '<div class="prep-footer">' + button('点评当前章', 'migration-review', { style: 'toolbar', disabled: vm.reviewBusy || !vm.canReview }) + '<span class="prep-hint">已用 ' + escape(vm.analysis?.reviewCalls ?? 0) + ' 次；' + (vm.canReview ? '' : '需先在正文生成当前章') + '</span></div></section>');
    }
  } else {
    parts.push('<section class="prep-card mig-block"><p class="prep-empty">先完成前 ' + (MIGRATION_STEP_LABELS.length - 1) + ' 步，才能开始准备。</p><div class="prep-footer">' + button('回到旧书步骤', 'migration-step', { value: String(Math.min(3, migrationStepOf(vm.stage))), style: 'primary' }) + '</div></section>');
  }
  return parts.join('');
}

export function renderMigrationCard(vm) {
  const panels = { 1: stepOne, 2: stepTwo, 3: stepThree, 4: stepFour };
  const state = stageBadge(vm.stage);
  const head = prepHead({
    title: '参考旧书写新书',
    badge: state.badge,
    tone: state.tone,
    actions: vm.step >= 3 ? '' : '<button type="button" class="button toolbar" data-action="prep-group" data-value="prep">查看准备进度</button>',
  });
  return '<article class="prep-card mig-card prep-view prep-migration" id="migration-card" aria-label="参考旧书写新书" tabindex="-1">'
    + head + stepper(vm)
    + '<input id="migration-source-file" type="file" accept=".txt,.md,text/plain" data-migration-file aria-label="选择 TXT 文件" hidden>'
    + '<div class="mig-panel prep-stack" data-step="' + vm.step + '">' + (panels[vm.step] ?? stepOne)(vm) + '</div></article>';
}

export function migrationRailGroup(vm) {
  let badge = '未开始', tone = 'neutral', detail = '等待导入旧书';
  if (vm.stage === 'confirmed') { badge = '已完成'; tone = 'ok'; detail = '旧书结构、新书设定已确认'; }
  else if (vm.stage === 'analyzed') { badge = '待设定'; tone = 'warn'; detail = '旧书结构已确认，等待新书设定'; }
  else if (vm.stage === 'parsed') {
    if (vm.profile?.confirmedAt) { badge = '待设定'; tone = 'warn'; detail = '旧书结构已确认，等待新书设定'; }
    else if (vm.profile && !vm.profile.confirmedAt) { badge = '待确认'; tone = 'warn'; detail = '旧书结构待确认'; }
    else if (vm.analysis?.state === 'running') { badge = '读书中'; tone = 'accent'; detail = 'AI 正在读书' + (vm.analysisStatus?.phase ? ' · ' + vm.analysisStatus.phase : ''); }
    else { badge = '待读书'; tone = 'warn'; detail = '旧书已导入，等待开始 AI 读书'; }
  } else if (vm.stage === 'cleared') { badge = '待处理'; tone = 'warn'; detail = '旧书副本已删除，可重新导入'; }
  else if (vm.stage === 'none') { badge = ''; detail = ''; }
  return { id: 'migration', label: '参考旧书写新书', badge, tone, detail, note: detail, todo: vm.stage !== 'confirmed', html: renderMigrationCard(vm), prefer: !vm.planLocked && vm.stage !== 'confirmed', sourceCostNote: migrationSourceCostNote(vm.production?.targetCount ?? 0) };
}
