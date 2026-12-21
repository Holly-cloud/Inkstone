import { escape, button, badge, fmt } from '../shared/ui/dom.js';
import { migrationModeLabel, migrationStageLabels, migrationSourceCostNote } from './migration-model.mjs';
import { prepHead, prepPill, prepAcc, prepFact, prepExpand, prepText, prepUuidOfChapter, strategyPlain, fmtDateTime, PREP_CHEV } from '../project/prep-ui.js';

const STEP_LABELS = ['导入旧书', '分析旧书', '新书设定', '准备与写作'];

function stageBadge(stage) {
  const label = migrationStageLabels[stage] ?? '';
  if (stage === 'confirmed') return { badge: label, tone: 'ok' };
  if (stage === 'analyzed') return { badge: label, tone: 'accent' };
  if (stage === 'parsed') return { badge: label, tone: 'warn' };
  if (stage === 'import') return { badge: label, tone: 'neutral' };
  if (stage === 'cleared') return { badge: label, tone: 'warn' };
  return { badge: label, tone: 'neutral' };
}
function stepper(vm) {
  return '<ol class="mig-steps prep-stepper" aria-label="参考旧书写新书步骤">' + STEP_LABELS.map((label, index) => {
    const number = index + 1;
    const state = number < vm.step ? 'done' : number === vm.step ? 'current' : 'pending';
    return '<li class="mig-step" data-state="' + state + '"><button type="button" class="button toolbar mig-step-button prep-step" data-action="migration-step" data-value="' + number + '"' + (number === vm.step ? ' aria-current="step"' : '') + '><span class="mig-step-no">' + (state === 'done' ? '✓' : number) + '</span>' + escape(label) + '</button></li>';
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
    // 可编辑行已有勾选控件表达「不参与分析」，标记列不再重复；只读表格仍用标记说明。
    if (row.ignored && !editable) flags.push('不参与分析');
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
        + '<label class="mig-ignore"><input type="checkbox" data-migration-preview-ignore="' + index + '"' + (row.ignored ? ' checked' : '') + '><span>不参与分析</span></label>'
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
      + (p.chapterCount !== p.totalChapters ? '<li class="mig-chip mig-chip-warn">参与分析 ' + p.chapterCount + ' 章</li>' : '')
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
      + '<p class="prep-meta-line">校验值 ' + escape(String(source.sha256).slice(0, 16)) + '… · ' + (cleared ? '旧书副本已删除，不可查看、再次分析或比对原文。' : vm.copyMissing ? '本机副本缺失或损坏，请重新导入同一本旧书（按校验值关联）。' : '已保存在这台电脑的旧书资料里，可随时查看和再次使用（不会写入作品备份或导出）。') + '</p>'
      + (missing
        ? '<p class="prep-note">旧书不在，旧书原文比对不可用；已确认的旧书结构、新书设定和正文不受影响。重新导入同一本旧书可恢复查看、再次分析和原文比对。</p>'
          + (vm.desktop
            ? '<div class="prep-footer">' + button('重新导入同一本旧书', 'migration-choose-source', { style: 'primary', disabled: vm.busy }) + '</div>'
            : '<p class="prep-note">浏览器预览不能保存旧书副本；请在桌面版重新导入同一本旧书。</p>')
        : '<div class="prep-footer">'
          + button('查看旧书原文', 'migration-reference', { style: 'toolbar' })
          + button('章节清单（' + (source.chapterCount ?? 0) + ' 章）', 'prep-drawer', { style: 'toolbar', data: { drawer: 'chapters' } })
          + (!vm.planLocked && !vm.profileLocked ? button('编辑章节', 'migration-edit-index', { style: 'toolbar' }) : '')
          + button('删除旧书副本和分析结果', 'migration-clear-source', { style: 'toolbar' })
          + '</div>')
      + '</section>';
    parts.push(fileCard);
    if (vm.reference?.open) {
      parts.push('<section class="mig-block mig-reference prep-card"><div class="prep-card-head"><h2 class="prep-card-title">旧书原文（只能在这台电脑查看）</h2>' + prepPill('不会进入新书资料', 'neutral') + '</div>'
        + (vm.reference.chapter ? '<h4>' + escape(vm.reference.chapter.title) + '</h4><textarea class="manuscript" rows="14" readonly aria-label="旧书章节正文">' + escape(vm.reference.chapter.text) + '</textarea>' : '<p class="empty">选择章节查看旧书内容。</p>')
        + '<div class="mig-chapter-list">' + (vm.reference.chapters ?? []).map((row) => button((row.index + 1) + ' · ' + row.title + (row.ignored ? '（不参与分析）' : ''), 'migration-reference-chapter', { value: String(row.index), style: 'toolbar' })).join('') + '</div>'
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
      : '<p class="prep-note">浏览器预览不能保存旧书、本机副本或分析进度；请在桌面版应用里导入 TXT。</p>') + '</section>');
  return parts.join('');
}

function profileTables(profile, dropped = [], editable = true) {
  const drop = new Set(dropped);
  const keepBox = (key) => editable ? '<input type="checkbox" aria-label="保留 ' + escape(key) + '" data-migration-drop="' + escape(key) + '"' + (!drop.has(key) ? ' checked' : '') + '>' : '';
  const segments = profile.structure?.segments ?? [];
  const rhythm = profile.rhythm?.chapters ?? [];
  const chains = profile.payoffChains ?? [];
  const roles = profile.roleSlots ?? [];
  const gaps = profile.knowledge?.gaps ?? [];
  const table = (title, head, rows, empty) => '<section class="prep-candidate-block"><h3>' + title + '</h3>' + (rows ? '<div class="mig-table-wrap"><table class="mig-table"><thead><tr>' + head + (editable ? '<th>保留</th>' : '') + '</tr></thead><tbody>' + rows + '</tbody></table></div>' : '<p class="empty">' + empty + '</p>') + '</section>';
  const segRows = segments.map((seg) => '<tr><td>' + escape(seg.id) + '</td><td>' + escape((seg.sourceRange ?? []).join('–')) + '</td><td>' + escape(seg.role || '') + '</td><td>' + escape(seg.function || '') + '</td><td>' + escape(seg.turn || '') + '</td>' + (editable ? '<td>' + keepBox('seg:' + seg.id) + '</td>' : '') + '</tr>').join('');
  const rhythmShown = rhythm.slice(0, 24);
  const rhythmRows = rhythmShown.map((row) => '<tr><td>' + row.index + '</td><td>' + row.intensity + '</td><td>' + escape(row.tension || '') + '</td><td>' + escape(row.emotion || '') + '</td><td>' + escape(row.hookIn || '') + '</td><td>' + escape(row.hookOut || '') + '</td>' + (editable ? '<td>' + keepBox(row.id) + '</td>' : '') + '</tr>').join('');
  const chainRows = chains.map((row) => '<tr><td>' + escape(row.id) + '</td><td>' + escape(row.type || '') + '</td><td>' + escape(row.setup || '') + '</td><td>' + escape(row.pressure || '') + '</td><td>' + escape(row.payoff || '') + '</td><td>' + escape(row.upgrade || '') + '</td><td>' + escape(row.expectation || '') + '</td>' + (editable ? '<td>' + keepBox('payoff:' + row.id) + '</td>' : '') + '</tr>').join('');
  const roleRows = roles.map((row) => '<tr><td>' + escape(row.id) + '</td><td>' + escape(row.function || '') + '</td><td>' + escape(row.motivation || '') + '</td><td>' + escape(row.obstacle || '') + '</td><td>' + escape(row.arc || '') + '</td><td>' + escape([row.voice?.sentenceLength, row.voice?.directness, row.voice?.emotionality].filter(Boolean).join(' / ')) + '</td>' + (editable ? '<td>' + keepBox('role:' + row.id) + '</td>' : '') + '</tr>').join('');
  const gapRows = gaps.map((row) => '<tr><td>' + escape(row.id) + '</td><td>' + escape(row.whoKnowsSlot || '') + '</td><td>' + escape(row.readerAdvantage || '') + '</td><td>' + escape(row.revealAt || '') + '</td><td>' + escape(row.holdUntil || '') + '</td>' + (editable ? '<td>' + keepBox('gap:' + row.id) + '</td>' : '') + '</tr>').join('');
  return '<div class="mig-profile">'
    + table('按剧情分段', '<th>编号</th><th>旧书章节</th><th>段落作用</th><th>内容要点</th><th>转折变化</th>', segRows, '没有剧情段落。')
    + table('每章起伏与悬念' + (rhythm.length > rhythmShown.length ? ' · 显示前 ' + rhythmShown.length + ' / 共 ' + rhythm.length + ' 行' : ''), '<th>旧书章</th><th>强度</th><th>冲突走向</th><th>情绪</th><th>开头悬念</th><th>结尾悬念</th>', rhythmRows, '没有章节节奏行。')
    + table('读者期待与回报', '<th>编号</th><th>类型</th><th>铺垫</th><th>压抑</th><th>回报</th><th>升级</th><th>读者期待</th>', chainRows, '没有读者期待与回报条目。')
    + table('角色作用与说话风格', '<th>编号</th><th>角色作用</th><th>想要什么</th><th>遇到什么阻碍</th><th>成长变化</th><th>说话风格</th>', roleRows, '没有角色作用条目。')
    + table('读者多知道的事', '<th>编号</th><th>知道的人</th><th>读者多知道什么</th><th>何时告诉读者</th><th>保留到哪章再揭晓</th>', gapRows, '没有读者多知道的事条目。')
    + '</div>';
}

function structureSummaryCard(vm, profile) {
  const analysis = vm.analysis ?? {};
  const total = analysis.callLimit ?? 10;
  const used = analysis.usedCalls ?? 0;
  const pct = total ? Math.min(100, Math.round((used / total) * 100)) : 0;
  return '<section class="prep-card prep-summary-card">'
    + '<div class="prep-card-head"><h2 class="prep-card-title">旧书结构</h2>' + prepPill('已确认 · 只能查看', 'ok') + '<span class="prep-acc-meta">第 ' + escape(profile.version ?? 1) + ' 版</span>'
    + '<details class="prep-details prep-version-details"><summary>记录详情</summary><div class="prep-version-panel"><dl>'
    + '<dt>完整校验码</dt><dd>' + escape(profile.hash ?? '') + '</dd>'
    + '<dt>确认时间（原始记录）</dt><dd>' + escape(profile.confirmedAt ?? '') + '</dd>'
    + '<dt>补充说明</dt><dd>' + escape(profile.note || '无') + '</dd>'
    + '<dt>AI 分析次数说明</dt><dd>旧书分析单独计数，不占用写作计划的生成上限。本次已用 ' + escape(used) + ' / ' + escape(total) + ' 次。</dd>'
    + '</dl></div></details></div>'
    + '<div class="prep-facts prep-facts-3">'
    + prepFact('结构版本', '第 ' + escape(profile.version ?? 1) + ' 版')
    + prepFact('确认时间', profile.confirmedAt ? escape(fmtDateTime(profile.confirmedAt)) : '未记录')
    + '<div class="prep-fact"><p class="prep-fact-label">AI 分析次数</p><p class="prep-fact-value">' + escape(used) + ' / ' + escape(total) + ' 次</p><progress class="prep-budget-bar" aria-hidden="true" max="' + total + '" value="' + used + '"></progress></div>'
    + '</div></section>';
}

function stepTwo(vm) {
  const parts = [];
  const source = vm.source;
  if (!source?.sha256) return '<section class="prep-card mig-block"><p class="prep-empty">先在 ① 导入并保存旧书 TXT。</p>' + button('去导入旧书', 'migration-step', { value: '1', style: 'toolbar' }) + '</section>';
  if (source.copyState === 'cleared' || vm.copyMissing) return '<section class="prep-card mig-block"><p class="prep-empty">旧书不在，无法分析；请先重新导入同一本旧书。</p>' + button('去导入旧书', 'migration-step', { value: '1', style: 'toolbar' }) + '</section>';
  const analysis = vm.analysis ?? null, profile = vm.profile;
  const running = analysis?.state === 'running';
  // 确认前：保留原有可剔除条目与补充说明的编辑表格，便于作者核对后确认。
  if (profile && !profile.confirmedAt) {
    parts.push('<section class="prep-card mig-block"><div class="prep-card-head"><h2 class="prep-card-title">旧书结构（待确认）</h2>' + prepPill('待确认', 'warn') + '<span class="prep-head-note">可取消勾选不想保留的条目</span></div>'
      + '<p class="prep-note">情绪与强度为估算值，不保证故事同样精彩或完全原创。</p>'
      + (vm.analysis?.reason ? '<p class="prep-note" role="status">' + escape(vm.analysis.reason) + '</p>' : '')
      + profileTables(profile, profile.droppedIds ?? [], !vm.planLocked)
      + '<label class="prep-field-label">补充说明（可选）<textarea id="migration-profile-note" rows="3" maxlength="2000">' + escape(profile.note ?? '') + '</textarea></label>'
      + '<div class="prep-footer">' + (vm.planLocked ? '' : button('确认旧书结构', 'migration-confirm-profile', { style: 'primary', disabled: vm.busy })) + '</div></section>');
    return parts.join('');
  }
  if (!profile?.confirmedAt) {
    parts.push('<section class="prep-card mig-block"><div class="prep-card-head"><h2 class="prep-card-title">发送范围与 AI 分析次数</h2></div>'
      + '<p class="prep-body-text"><strong>旧书正文会发送给当前线路（' + escape(vm.migrationRouteLabel || 'DeepSeek 线路') + '）的模型服务，仅用于整理故事结构；结果只保存在本机。</strong></p>'
      + '<p class="prep-note">分析单独计数，不占用写作计划的生成次数；达到本次上限会暂停，不会自动增加。</p>'
      + (vm.estimate ? '<p class="prep-note" data-migration-estimate>预计使用 AI 约 ' + vm.estimate.estimated + ' 次（片段抽取 ' + vm.estimate.extract + ' · 合并 ' + vm.estimate.merge + ' · 抽象 ' + vm.estimate.abstract + ' · 新书设定 ' + vm.estimate.map + '）；本次 AI 分析次数上限 ' + (analysis?.callLimit ?? vm.estimate.callLimit) + ' 次。' + (analysis ? ' 已用 ' + analysis.usedCalls + '/' + analysis.callLimit + ' 次。' : '') + '</p>' : '')
      + (analysis?.reason ? '<p class="prep-note" role="status">' + escape(analysis.reason) + '</p>' : '')
      + '<div class="prep-footer">'
      + (running ? button('暂停分析', 'migration-pause-analysis', { style: 'primary' }) :
        analysis && analysis.usedCalls >= analysis.callLimit && !vm.profile
          ? button('AI 分析次数已用完', 'migration-analyze', { style: 'primary', disabled: true })
          : button(vm.resumeAnalysis ? '继续分析' : '开始分析', 'migration-analyze', { style: 'primary', disabled: vm.busy || vm.planLocked }))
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

function mappingBlocks(vm, data, confirmed) {
  const analysis = vm.analysis ?? {};
  const mapping = data;
  const version = mapping.version ?? 1;
  const center = mapping;
  const confirmedAt = center.confirmedAt || '';
  const hash = center.profileHash || vm.profile?.hash || '';
  const targets = (center.targets ?? vm.targetPreview?.targets ?? []);
  const chars = mapping.characters ?? [];
  const payoffs = mapping.payoffDesign ?? [];
  const rules = mapping.worldRules ?? [];
  const versionPanel = '<details class="prep-details prep-version-details"><summary>记录详情</summary><div class="prep-version-panel"><dl>'
    + '<dt>设定版本</dt><dd>第 ' + escape(version) + ' 版 · 旧书结构校验码 ' + escape(hash) + '</dd>'
    + (confirmedAt ? '<dt>确认时间（本地）</dt><dd>' + escape(fmtDateTime(confirmedAt)) + '</dd><dt>确认时间（原始记录）</dt><dd>' + escape(confirmedAt) + '</dd>' : '')
    + '<dt>改写方式</dt><dd>' + escape(strategyPlain(mapping.strategy ?? '')) + '</dd>'
    + '<dt>不想保留的旧书内容</dt><dd>' + escape(mapping.forbidden ?? '') + '</dd>'
    + '</dl></div></details>';
  const head = '<section class="prep-card prep-summary-card"><div class="prep-card-head"><h2 class="prep-card-title">新书设定</h2>'
    + (confirmed ? prepPill('已确认 · 第 ' + version + ' 版', 'ok') : prepPill('待确认' + (vm.mappingWarning ? ' · 有提醒' : ''), 'warn'))
    + versionPanel + '</div>'
    + '<div class="prep-facts prep-facts-3">'
    + prepFact('新题材', escape(mapping.newGenre ?? ''))
    + prepFact('计划章数', escape(vm.production?.targetCount ?? 0) + ' 章')
    + prepFact(confirmed ? '确认时间' : '当前版本', confirmed && confirmedAt ? escape(fmtDateTime(confirmedAt)) : '第 ' + escape(version) + ' 版草案')
    + '</div>'
    + '<div class="prep-field-block"><p class="prep-field-label">新书的主线与结局</p>' + prepText(mapping.premise ?? '', 2) + '</div>'
    + '</section>';
  const core = [['主要冲突', mapping.conflict ?? ''], ['如何解决', mapping.solutions ?? ''], ['胜利的代价', mapping.costs ?? ''], ['留下的影响', mapping.consequences ?? '']];
  const grid = '<div class="prep-grid-2">' + core.map(([label, text]) => '<section class="prep-card prep-card-inner prep-field-card"><p class="prep-field-label">' + escape(label) + '</p>' + prepText(text || '（未填）', 3) + '</section>').join('') + '</div>';
  const worldRules = prepAcc({ title: '新书的世界规则', meta: rules.length + ' 条', body: '<ol class="prep-rule-list">' + rules.map((item) => '<li>' + escape(item) + '</li>').join('') + '</ol>' });
  const rows = '<div class="prep-block-list">' + worldRules
    + '<div class="prep-grid-2">'
    + '<button type="button" class="prep-row-btn" data-action="prep-drawer" data-drawer="mapping-characters"><span class="prep-row-btn-main"><strong>角色作用</strong> <span class="prep-acc-meta">' + chars.length + ' 个</span></span><span class="prep-acc-right">查看详情' + PREP_CHEV + '</span></button>'
    + '<button type="button" class="prep-row-btn" data-action="prep-drawer" data-drawer="mapping-payoffs"><span class="prep-row-btn-main"><strong>读者期待与回报</strong> <span class="prep-acc-meta">' + payoffs.length + ' 条</span></span><span class="prep-acc-right">查看详情' + PREP_CHEV + '</span></button>'
    + '</div>'
    + '<button type="button" class="prep-row-btn" data-action="prep-drawer" data-drawer="mapping-targets"><span class="prep-row-btn-main"><strong>每章写作安排</strong> <span class="prep-acc-meta">' + targets.length + ' 章 · 每章对应旧书哪一段</span></span><span class="prep-acc-right">查看详情' + PREP_CHEV + '</span></button>'
    + '</div>';
  return { head, grid, rows, targets };
}

function stepThree(vm) {
  const form = vm.mappingForm ?? {};
  const draft = vm.mappingDraft;
  const confirmed = vm.confirmedMapping;
  const locked = vm.planLocked;
  const parts = [];
  // 已确认：只读摘要 + 抽屉查看完整细节
  if (confirmed?.confirmedAt) {
    const reconstruction = confirmed.reconstruction ?? {};
    const data = {
      ...reconstruction,
      version: confirmed.mappingVersion ?? 1, confirmedAt: confirmed.confirmedAt, profileHash: confirmed.profileHash,
      newGenre: confirmed.newGenre, premise: confirmed.premise, worldDirection: confirmed.worldDirection, protagonist: confirmed.protagonist,
      charactersText: confirmed.characters, forbidden: confirmed.forbidden, strategy: confirmed.strategy,
      targets: confirmed.chapterTargets ?? [],
    };
    const blocks = mappingBlocks(vm, data, true);
    parts.push(blocks.head + blocks.grid + blocks.rows);
    parts.push('<div class="prep-card-foot">' + button('编辑新书设定', 'migration-edit-confirmed', { style: 'primary', disabled: vm.editLocked }) + '<button type="button" class="button toolbar" data-action="prep-drawer" data-drawer="mapping-plan">查看完整新书设定</button><span class="prep-note">' + (vm.editLocked ? 'AI 正在生成或改写，本批结束后即可编辑筹备内容。' : '保存只更新设定，不会自动改写已生成计划或正文。') + '</span></div>');
    return parts.join('');
  }
  // 未确认且有草案：摘要 + 可编辑字段（保留旧交互），确认按钮受核心字段校验约束
  if (draft) {
    const missingCore = [['conflict', '主要冲突'], ['solutions', '如何解决'], ['costs', '胜利的代价'], ['consequences', '留下的影响']].filter(([key]) => !String(draft[key] ?? '').trim()).map(([, label]) => label);
    const data = {
      ...draft, version: vm.mapping?.version ?? 1, confirmedAt: '', profileHash: vm.profile?.hash ?? '',
      newGenre: vm.mappingForm?.newGenre ?? vm.settingsSeed?.newGenre ?? '', premise: vm.mappingForm?.premise ?? vm.settingsSeed?.premise ?? '',
      strategy: vm.mappingForm?.strategy ?? vm.settingsSeed?.strategy ?? '', forbidden: vm.mappingForm?.forbidden ?? vm.settingsSeed?.forbidden ?? '',
    };
    const blocks = mappingBlocks(vm, data, false);
    parts.push(blocks.head);
    if (vm.mappingWarning) parts.push('<p class="mig-warnings" role="status">' + escape(vm.mappingWarning) + '</p>');
    if (missingCore.length) parts.push('<p class="mig-warnings" role="status">缺少核心内容：' + escape(missingCore.join('、')) + '。请展开「编辑新书设定」补齐后再确认。</p>');
    parts.push(blocks.grid);
    parts.push(blocks.rows);
    if (!locked) {
      parts.push('<details class="mig-edit-mapping prep-acc"><summary>编辑新书设定</summary><div class="prep-acc-body">'
        + '<label>新书的世界规则（每行一条）<textarea id="migration-map-world" rows="3">' + escape((draft.worldRules ?? []).join('\n')) + '</textarea></label>'
        + '<label>主要冲突<textarea id="migration-map-conflict" rows="2">' + escape(draft.conflict ?? '') + '</textarea></label>'
        + '<label>如何解决<textarea id="migration-map-solutions" rows="2">' + escape(draft.solutions ?? '') + '</textarea></label>'
        + '<label>胜利的代价<textarea id="migration-map-costs" rows="2">' + escape(draft.costs ?? '') + '</textarea></label>'
        + '<label>留下的影响<textarea id="migration-map-consequences" rows="2">' + escape(draft.consequences ?? '') + '</textarea></label>'
        + '<label>角色作用（每行：旧书角色编号|姓名|想要什么|遇到什么阻碍|成长变化）<textarea id="migration-map-characters" rows="' + Math.max(2, (draft.characters ?? []).length) + '">' + escape((draft.characters ?? []).map((c) => [c.slotId, c.name, c.motivation, c.obstacle, c.arc].join('|')).join('\n')) + '</textarea></label>'
        + '<label>读者期待与回报（每行：编号|铺垫|压抑|回报|升级）<textarea id="migration-map-payoffs" rows="' + Math.max(2, (draft.payoffDesign ?? []).length) + '">' + escape((draft.payoffDesign ?? []).map((c) => [c.chainId, c.setup, c.pressure, c.payoff, c.upgrade].join('|')).join('\n')) + '</textarea></label>'
        + '<label>说明<textarea id="migration-map-notes" rows="2">' + escape(draft.notes ?? '') + '</textarea></label>'
        + '<div class="prep-footer">' + button('保存新书设定修改', 'migration-save-mapping', { style: 'toolbar', disabled: vm.mapBusy }) + '</div></div></details>');
    }
    parts.push('<div class="prep-card-foot">'
      + (!locked ? button('修改新书设定 / 重新生成', 'migration-edit-mapping', { style: 'toolbar', disabled: vm.mapBusy }) : '')
      + (!locked ? button('确认新书设定', 'migration-confirm-mapping', { style: 'primary', disabled: vm.mapBusy || missingCore.length > 0 }) : '')
      + '</div>');
    return parts.join('');
  }
  // 填写/重新生成新书设定表单
  const fieldHtml = (label, id, name, value, rows = 3, hint = '') => '<label>' + escape(label) + (hint ? '<span class="prep-hint">' + escape(hint) + '</span>' : '') + '<textarea id="' + id + '" name="' + name + '" rows="' + rows + '"' + (locked ? ' readonly' : '') + '>' + escape(value ?? '') + '</textarea></label>';
  parts.push('<section class="prep-card mig-block"><div class="prep-card-head"><h2 class="prep-card-title">填写新书设定</h2>' + prepPill('尚未生成', 'neutral') + '</div>'
    + '<p class="prep-note">必须重写主要冲突、如何解决、代价与影响；不逐章换名、不同义改写或模仿文风。</p>'
    + '<div class="mig-form">'
    + '<label>新题材<input id="migration-new-genre" name="newGenre" maxlength="60" value="' + escape(form.newGenre ?? '') + '"' + (locked ? ' readonly' : '') + '></label>'
    + fieldHtml('新书的主线与结局', 'migration-premise', 'premise', form.premise, 4)
    + fieldHtml('世界设定方向（规则、资源与代价）', 'migration-world-direction', 'worldDirection', form.worldDirection, 3)
    + fieldHtml('主角起点', 'migration-protagonist', 'protagonist', form.protagonist, 2)
    + fieldHtml('主要角色方向', 'migration-characters', 'characters', form.characters, 3, '可写性格、目标与关系。')
    + '<label>不想保留的旧书内容（可选）<input id="migration-forbidden" name="forbidden" maxlength="600" value="' + escape(form.forbidden ?? '') + '" placeholder="例如仍想规避的旧书元素，用顿号或逗号分隔"' + (locked ? ' readonly' : '') + '></label>'
    + '<label>改写方式<select id="migration-strategy" name="strategy"' + (locked ? ' disabled' : '') + '><option value="守住节奏与爽点位"' + (form.strategy === '守住节奏与爽点位' ? ' selected' : '') + '>保留旧书的起伏与回报（默认）</option></select></label>'
    + '</div>'
    + (vm.planWindow?.costNote ? '<p class="prep-note mig-cost">' + escape(vm.planWindow.costNote) + '</p>' : '')
    + (vm.targetPreview?.warnings?.length ? '<ul class="mig-warnings" aria-label="落点预览提示">' + vm.targetPreview.warnings.map((w) => '<li>' + escape(w) + '</li>').join('') + '</ul>' : '')
    + (vm.targetPreview?.targets?.length ? '<div class="prep-block-list"><button type="button" class="prep-row-btn" data-action="prep-drawer" data-drawer="mapping-targets"><span class="prep-row-btn-main"><strong>每章写作安排预览</strong> <span class="prep-acc-meta">' + vm.targetPreview.targets.length + ' 章</span></span><span class="prep-acc-right">查看详情' + PREP_CHEV + '</span></button></div>' : '')
    + '<p class="prep-note" data-migration-map-scope>发送范围：已确认的旧书结构与新书设定，不发送旧书原文、中间结果或不想保留的内容；本次调用 1 次（旧书分析次数' + (vm.analysis ? '已用 ' + vm.analysis.usedCalls + ' / ' + vm.analysis.callLimit + ' 次' : '单独计算') + '）。</p>'
    + '<div class="prep-footer">' + (locked ? '' : button('生成新书设定', 'migration-generate-map', { style: 'primary', disabled: vm.mapBusy })) + '</div></section>');
  return parts.join('');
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
      + '<li><span class="prep-tick">✓</span>AI 生成次数上限 <em>' + escape(plan.callLimit ?? 0) + ' 次（旧书分析次数另算）</em></li>'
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
      const checkText = check ? (check.hard ? '本章新旧内容重复检查有严重问题（命中不想保留的旧书内容或与旧书原文重合），改写后重新检查；问题未处理不能通过审阅。' : !check.available ? '旧书不在，旧书原文比对不可用；已检查不想保留的旧书内容。' : check.findings.length ? '本章新旧内容重复检查有提示项：' + check.findings.map((f) => f.message).join(' ') : '本章新旧内容重复检查通过。') : chapter.staleCheck ? '正文已改，上次检查已失效；可点「检查当前章」重新核对。' : '本章尚未做过新旧内容重复检查（生成或重写时自动检查）。';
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
    parts.push('<section class="prep-card mig-block"><p class="prep-empty">先完成前 3 步，才能开始准备。</p><div class="prep-footer">' + button('回到旧书步骤', 'migration-step', { value: String(vm.stage === 'parsed' ? 2 : vm.stage === 'analyzed' ? 3 : 1), style: 'primary' }) + '</div></section>');
  }
  return parts.join('');
}

export function renderMigrationCard(vm) {
  const panels = { 1: stepOne, 2: stepTwo, 3: stepThree, 4: stepFour };
  const state = stageBadge(vm.stage);
  const head = prepHead({
    title: '参考旧书写新书',
    badge: state.badge || migrationStageLabels[vm.stage] || '',
    tone: state.tone,
    actions: vm.step === 4 ? '' : '<button type="button" class="button primary" data-action="prep-group" data-value="prep">查看准备进度</button>',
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
    else if (vm.analysis?.state === 'running') { badge = '分析中'; tone = 'accent'; detail = '正在分析旧书结构'; }
    else { badge = '待分析'; tone = 'warn'; detail = '旧书已导入，等待分析'; }
  } else if (vm.stage === 'cleared') { badge = '待处理'; tone = 'warn'; detail = '旧书副本已删除，可重新导入'; }
  else if (vm.stage === 'none') { badge = ''; detail = ''; }
  return { id: 'migration', label: '参考旧书写新书', badge, tone, detail, note: detail, todo: vm.stage !== 'confirmed', html: renderMigrationCard(vm), prefer: !vm.planLocked && vm.stage !== 'confirmed', sourceCostNote: migrationSourceCostNote(vm.production?.targetCount ?? 0) };
}
