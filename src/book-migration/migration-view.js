import { escape, button, badge, fmt } from '../shared/ui/dom.js';
import { migrationModeLabel, migrationStageLabels, migrationSourceCostNote } from './migration-model.mjs';

const STEP_LABELS = ['导入与切章', '原书分析', '新设定确认', '筹备与正文'];
const stateText = { idle: '未开始', running: '分析中', paused: '已暂停', failed: '分析未完成', done: '蓝图已生成待确认', confirmed: '蓝图已确认' };

function stepper(vm) {
  return '<ol class="mig-steps" aria-label="迁书步骤">' + STEP_LABELS.map((label, index) => {
    const number = index + 1;
    const state = number < vm.step ? 'done' : number === vm.step ? 'current' : 'pending';
    return '<li class="mig-step" data-state="' + state + '"><button type="button" class="button toolbar mig-step-button" data-action="migration-step" data-value="' + number + '"' + (number === vm.step ? ' aria-current="step"' : '') + '><span class="mig-step-no">' + number + '</span>' + escape(label) + '</button></li>';
  }).join('') + '</ol>';
}

function formatBytes(bytes) {
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(2) + ' MiB' : bytes >= 1024 ? Math.round(bytes / 1024) + ' KB' : bytes + ' 字节';
}

function chapterRows(vm, { editable = false } = {}) {
  const rows = vm.working ?? vm.chapters ?? [];
  if (!rows.length) return '<p class="empty">还没有切章结果。</p>';
  return '<div class="mig-table-wrap"><table class="mig-table" aria-label="章节表"><thead><tr><th>#</th><th>标题</th><th>字数</th><th>标记</th>' + (editable ? '<th>操作</th>' : '') + '</tr></thead><tbody>' + rows.map((row, index) => {
    const flags = Array.isArray(row.flags) ? row.flags : [];
    if (row.ignored) flags.push('不参与分析');
    if (row.kind === 'preface') flags.push('卷首');
    return '<tr data-chapter-index="' + index + '" data-ignored="' + Boolean(row.ignored) + '"><td>' + (index + 1) + '</td><td>' +
      (editable ? '<input type="text" aria-label="第 ' + (index + 1) + ' 章标题" maxlength="80" data-migration-title="' + index + '" value="' + escape(row.title) + '">' : escape(row.title)) + '</td><td>' + fmt(row.words ?? 0) + '</td><td>' +
      (flags.length ? flags.map(flag => badge(flag)).join(' ') : '—') + '</td>' +
      (editable ? '<td class="mig-row-actions">' +
        '<label class="mig-inline"><input type="checkbox" data-migration-preview-ignore="' + index + '"' + (row.ignored ? ' checked' : '') + '> 不参与分析</label>' +
        button('与上一章合并', 'migration-preview-merge', { value: String(index), style: 'toolbar', disabled: index === 0 || vm.planLocked }) +
        button('拆分', 'migration-preview-split-open', { value: String(index), style: 'toolbar', disabled: vm.planLocked }) +
        (vm.splitAt === index ? '<span class="mig-split"><input type="number" min="1" max="' + Math.max(1, (row.end - row.start) - 1) + '" aria-label="拆分位置（本章第几个字后）" data-migration-split-input="' + index + '" value="' + Math.floor(Math.max(1, row.end - row.start) / 2) + '"><button type="button" class="button toolbar" data-action="migration-preview-split-apply" data-value="' + index + '">在此拆分</button></span>' : '') +
        '</td>' : '') + '</tr>';
  }).join('') + '</tbody></table></div>' + '<p class="prep-note">切章只记录索引区间与标题，不改动原书文本；字数按去空白字符统计。合并/拆分/改标题/忽略不会修改你的原文件。</p>';
}

function stepOne(vm) {
  const parts = [];
  if (vm.planLocked) parts.push('<p class="prep-note">计划已发布，迁书资料只读。</p>');
  if (vm.preview) {
    const p = vm.preview;
    parts.push('<div class="mig-block"><h3>切章预览</h3><dl class="prep-rows">' +
      '<div class="prep-row"><dt>文件</dt><dd>' + escape(p.fileName) + '</dd></div>' +
      '<div class="prep-row"><dt>编码 / 大小</dt><dd>' + escape(p.encoding) + ' · ' + formatBytes(p.bytes) + ' · SHA-256 ' + escape(String(p.sha256).slice(0, 16)) + '…</dd></div>' +
      '<div class="prep-row"><dt>规模</dt><dd>' + p.totalChapters + ' 个切章（参与分析 ' + p.chapterCount + ' 章）· 约 ' + fmt(p.charCount ?? 0) + ' 字</dd></div></dl>' +
      '<p class="prep-note">原书会长期保存在本机该作品的迁书资料区，可随时参考与再次提取；不会写入作品快照、备份或导出，也不会修改或删除你的原文件；保存后可在 ① 显式清除原书与迁书分析资料。</p>' +
      (p.warnings?.length ? '<ul class="mig-warnings" aria-label="切章提示">' + p.warnings.map(item => '<li>' + escape(item.message) + '</li>').join('') + '</ul>' : '') +
      chapterRows(vm, { editable: true }) +
      '<div class="prep-footer">' +
      (vm.commitMode === 'index' ? button('保存切章修改', 'migration-commit-index', { style: 'primary', disabled: vm.busy }) : button('保存切章结果', 'migration-commit-source', { style: 'primary', disabled: vm.busy })) +
      button('取消', 'migration-preview-cancel', { style: 'toolbar' }) + '</div></div>');
    return parts.join('');
  }
  const source = vm.source;
  if (source?.sha256) {
    parts.push('<div class="mig-block"><h3>已导入原书</h3><dl class="prep-rows">' +
      '<div class="prep-row"><dt>文件名</dt><dd>' + escape(source.fileName || '原书') + '</dd></div>' +
      '<div class="prep-row"><dt>编码 / 大小</dt><dd>' + escape(String(source.encoding || '')) + ' · ' + formatBytes(source.bytes ?? 0) + '</dd></div>' +
      '<div class="prep-row"><dt>校对后章节</dt><dd>' + (source.chapterCount ?? 0) + ' 章参与分析（共 ' + (source.indexCount ?? source.chapterCount ?? 0) + ' 个切章）· 约 ' + fmt(source.charCount ?? 0) + ' 字 · SHA-256 ' + escape(String(source.sha256).slice(0, 16)) + '…</dd></div>' +
      '<div class="prep-row"><dt>常驻副本</dt><dd>' + (source.copyState === 'cleared' ? '已清除（不可参考、再次提取或核对重合）' : vm.copyMissing ? '本机副本缺失或损坏，请重新导入同一原书（按 SHA-256 关联）' : '已留存本机迁书资料区，可随时参考与再次提取（不进快照、备份或导出）') + '</dd></div></dl>');
    if (source.copyState === 'cleared' || vm.copyMissing) {
      parts.push('<p class="prep-note">原书不在，重合检查不可用；旧蓝图、新设定与新作正文不受影响。请重新导入同一原书以恢复参考、再次提取与重合检查。</p>');
      parts.push(vm.desktop
        ? '<div class="prep-footer">' + button('重新导入同一原书', 'migration-choose-source', { style: 'primary', disabled: vm.busy }) + '</div>'
        : '<p class="prep-note">浏览器预览无法重新导入原书并保存侧车副本；请在桌面版按同一 SHA-256 重新导入。</p>');
    } else {
      parts.push('<div class="prep-footer">' +
        button('查看原书参考', 'migration-reference', { style: 'toolbar' }) +
        (!vm.planLocked && !vm.profileLocked ? button('编辑切章', 'migration-edit-index', { style: 'toolbar' }) : '') +
        button('清除原书与迁书分析资料', 'migration-clear-source', { style: 'toolbar' }) + '</div>');
    }
    if (vm.reference?.open) {
      parts.push('<div class="mig-block mig-reference"><h3>原书参考（仅本机查看，不进入新作资料）</h3>' +
        (vm.reference.chapter ? '<h4>' + escape(vm.reference.chapter.title) + '</h4><textarea class="manuscript" rows="14" readonly aria-label="原文章节正文">' + escape(vm.reference.chapter.text) + '</textarea>' : '<p class="empty">选择章节查看原书内容。</p>') +
        '<div class="mig-chapter-list">' + (vm.reference.chapters ?? []).map(row => button((row.index + 1) + ' · ' + row.title + (row.ignored ? '（不参与分析）' : ''), 'migration-reference-chapter', { value: String(row.index), style: 'toolbar' })).join('') + '</div>' +
        button('收起参考', 'migration-reference-close', { style: 'ghost' }) + '</div>');
    }
    parts.push('</div>');
    if (vm.editIndex) parts.push('<div class="mig-block"><h3>校正切章</h3>' + chapterRows(vm, { editable: true }) + '<div class="prep-footer">' + button('保存切章修改', 'migration-commit-index', { style: 'primary', disabled: vm.busy }) + button('取消', 'migration-preview-cancel', { style: 'toolbar' }) + '</div></div>');
    return parts.join('');
  }
  parts.push('<div class="mig-block"><h3>导入外部作品 TXT</h3>' +
    '<p>首期支持 TXT（UTF-8 / UTF-16 / GB18030），Markdown 会当纯文本接受；不做 DOCX、EPUB、PDF 或 OCR。单份文本上限 8 MiB。</p>' +
    '<p class="prep-note">原书会长期保存在本机该作品的迁书资料区，可随时参考与再次提取；不会写入作品备份或导出，也不会修改或删除你的原文件。需要移除时可在导入后用「清除原书与迁书分析资料」显式清除。</p>' +
    '<ul class="mig-warnings"><li>作品由你自行提供，来源与使用请自行把控；纸间只抽取题材无关的叙事结构，不逐章换名、不做同义改写或文风复刻。</li>' +
    '<li>无结局或明显未收束的原书会给出提示，但允许试做。</li></ul>' +
    (vm.desktop
      ? '<div class="prep-footer">' + button('选择 TXT 文件', 'migration-choose-source', { style: 'primary', disabled: vm.busy }) + '<span class="prep-hint">通过系统文件选择器读取；原稿不会回传到界面快照。</span></div>'
      : '<p class="prep-note">浏览器预览不能保存迁书原书、侧车副本或分析进度；请在桌面版应用里导入 TXT。</p>') + '</div>');
  return parts.join('');
}

function profileTables(profile, dropped = [], editable = true) {
  const drop = new Set(dropped);
  const keepBox = key => editable ? '<input type="checkbox" aria-label="保留 ' + escape(key) + '" data-migration-drop="' + escape(key) + '"' + (!drop.has(key) ? ' checked' : '') + '>' : '';
  const segments = profile.structure?.segments ?? [];
  const rhythm = profile.rhythm?.chapters ?? [];
  const chains = profile.payoffChains ?? [];
  const roles = profile.roleSlots ?? [];
  const gaps = profile.knowledge?.gaps ?? [];
  const bound = items => items.length ? items : [];
  const table = (title, head, rows, empty) => '<h4>' + title + '</h4>' + (rows ? '<div class="mig-table-wrap"><table class="mig-table"><thead><tr>' + head + (editable ? '<th>保留</th>' : '') + '</tr></thead><tbody>' + rows + '</tbody></table></div>' : '<p class="empty">' + empty + '</p>');
  const segRows = bound(segments).map(seg => '<tr><td>' + escape(seg.id) + '</td><td>' + seg.sourceRange.join('–') + '</td><td>' + escape(seg.role || '') + '</td><td>' + escape(seg.function || '') + '</td><td>' + escape(seg.turn || '') + '</td>' + (editable ? '<td>' + keepBox('seg:' + seg.id) + '</td>' : '') + '</tr>').join('');
  const rhythmShown = rhythm.slice(0, 24);
  const rhythmRows = rhythmShown.map(row => '<tr><td>' + row.index + '</td><td>' + row.intensity + '</td><td>' + escape(row.tension || '') + '</td><td>' + escape(row.emotion || '') + '</td><td>' + escape(row.hookIn || '') + '</td><td>' + escape(row.hookOut || '') + '</td>' + (editable ? '<td>' + keepBox(row.id) + '</td>' : '') + '</tr>').join('');
  const chainRows = bound(chains).map(c => '<tr><td>' + escape(c.id) + '</td><td>' + escape(c.type || '') + '</td><td>' + escape(c.setup || '') + '</td><td>' + escape(c.pressure || '') + '</td><td>' + escape(c.payoff || '') + '</td><td>' + escape(c.upgrade || '') + '</td><td>' + escape(c.expectation || '') + '</td>' + (editable ? '<td>' + keepBox('payoff:' + c.id) + '</td>' : '') + '</tr>').join('');
  const roleRows = bound(roles).map(r => '<tr><td>' + escape(r.id) + '</td><td>' + escape(r.function || '') + '</td><td>' + escape(r.motivation || '') + '</td><td>' + escape(r.obstacle || '') + '</td><td>' + escape(r.arc || '') + '</td><td>' + escape([r.voice?.sentenceLength, r.voice?.directness, r.voice?.emotionality].filter(Boolean).join(' / ')) + '</td>' + (editable ? '<td>' + keepBox('role:' + r.id) + '</td>' : '') + '</tr>').join('');
  const gapRows = bound(gaps).map(g => '<tr><td>' + escape(g.id) + '</td><td>' + escape(g.whoKnowsSlot || '') + '</td><td>' + escape(g.readerAdvantage || '') + '</td><td>' + escape(g.revealAt || '') + '</td><td>' + escape(g.holdUntil || '') + '</td>' + (editable ? '<td>' + keepBox('gap:' + g.id) + '</td>' : '') + '</tr>').join('');
  return '<div class="mig-profile">' +
    table('叙事段与结构功能', '<th>ID</th><th>原书范围</th><th>功能位</th><th>功能</th><th>转折</th>', segRows, '没有结构条目。') +
    table('节奏表（原书章节强度/情绪/钩子）' + (rhythm.length > rhythmShown.length ? ' · 显示前 ' + rhythmShown.length + ' / 共 ' + rhythm.length + ' 行' : ''), '<th>原书章</th><th>强度</th><th>张力</th><th>情绪</th><th>章首钩子</th><th>章尾钩子</th>', rhythmRows, '没有节奏行。') +
    table('爽点链', '<th>ID</th><th>类型</th><th>铺垫</th><th>压抑</th><th>兑现</th><th>升级</th><th>期待</th>', chainRows, '没有爽点链。') +
    table('角色功能位与声线', '<th>ID</th><th>功能位</th><th>动机</th><th>障碍</th><th>变化弧</th><th>声线（句长/直接度/情绪外露）</th>', roleRows, '没有角色功能位。') +
    table('信息差与揭晓窗口', '<th>ID</th><th>知情方</th><th>读者优势</th><th>揭晓点</th><th>暂扣至</th>', gapRows, '没有信息差条目。') +
    '</div>';
}

function stepTwo(vm) {
  const parts = [];
  const source = vm.source;
  if (!source?.sha256) return '<div class="mig-block"><p class="empty">先在 ① 导入并保存原书 TXT。</p>' + button('去导入与切章', 'migration-step', { value: '1', style: 'toolbar' }) + '</div>';
  if (source.copyState === 'cleared' || vm.copyMissing) return '<div class="mig-block"><p class="empty">原书不在或副本已清除，无法分析；请先在 ① 重新导入同一原书（按 SHA-256 关联）。</p>' + button('去导入与切章', 'migration-step', { value: '1', style: 'toolbar' }) + '</div>';
  const analysis = vm.analysis ?? null, profile = vm.profile;
  const running = analysis?.state === 'running';
  if (profile && !profile.confirmedAt) {
    parts.push('<div class="mig-block"><h3>蓝图候选（确认前可剔除条目并补充说明）</h3>' +
      '<p class="prep-note">蓝图只保留功能、节奏、爽点、角色功能位与信息差；模型标注的情绪/强度是估计值。系统只保证关键结构可追踪、偏差有提示、遗漏可定位，不承诺精彩程度不降或百分百原创。</p>' +
      (vm.analysis?.reason ? '<p class="prep-note" role="status">' + escape(vm.analysis.reason) + '</p>' : '') +
      profileTables(profile, profile.droppedIds ?? [], !vm.planLocked) +
      '<label>补充说明（可选）<textarea id="migration-profile-note" rows="3" maxlength="2000">' + escape(profile.note ?? '') + '</textarea></label>' +
      '<div class="prep-footer">' + (vm.planLocked ? '' : button('确认蓝图', 'migration-confirm-profile', { style: 'primary', disabled: vm.busy })) + '</div></div>');
    return parts.join('');
  }
  if (!profile?.confirmedAt) {
    parts.push('<div class="mig-block"><h3>发送范围与预算</h3>' +
      '<p><strong>原稿正文将发送给当前线路（' + escape(vm.migrationRouteLabel || 'DeepSeek 线路') + '）的模型服务，仅用于本次结构化分析；结果存本机。</strong>可取消外发，只保留本地切章。</p>' +
      '<ul class="mig-warnings"><li>迁书分析岗位默认 DeepSeek；可在「模型线路 → 按岗位选模型」把「迁书分析」切到其它线路（如 BL），已保存的手动选择不覆盖。</li>' +
      '<li>原书原文、逐批中间体与指纹索引只留在本机迁书资料区，不进入作品快照、备份、导出、故事资料或助手；调用记录与错误诊断对迁书任务只留元信息。</li>' +
      '<li>迁移分析使用单独预算与上限，不占正式档 callLimit；触顶暂停，不自动扩额。每批字数与上限数值为当前估算，后续可按小样校准。</li></ul>' +
      (vm.estimate ? '<p class="prep-note" data-migration-estimate>预计调用约 ' + vm.estimate.estimated + ' 次（片段抽取 ' + vm.estimate.extract + ' · 合并 ' + vm.estimate.merge + ' · 抽象 ' + vm.estimate.abstract + ' · 新设定映射 ' + vm.estimate.map + '）；本次确认预算上限 ' + (analysis?.callLimit ?? vm.estimate.callLimit) + ' 次。' + (analysis ? ' 已用 ' + analysis.usedCalls + '/' + analysis.callLimit + ' 次。' : '') + '</p>' : '') +
      (analysis?.reason ? '<p class="prep-note" role="status">' + escape(analysis.reason) + '</p>' : '') +
      '<div class="prep-footer">' +
      (running ? button('暂停分析', 'migration-pause-analysis', { style: 'primary' }) :
        analysis && analysis.usedCalls >= analysis.callLimit && !vm.profile
          ? button('迁书分析预算已用尽', 'migration-analyze', { style: 'primary', disabled: true })
          : button(vm.resumeAnalysis ? '继续分析' : '开始分析', 'migration-analyze', { style: 'primary', disabled: vm.busy || vm.planLocked })) +
      '</div></div>');
    return parts.join('');
  }
  // 已确认蓝图
  parts.push('<div class="mig-block"><h3>蓝图已确认</h3>' +
    '<dl class="prep-rows"><div class="prep-row"><dt>蓝图版本</dt><dd>v' + (profile.version ?? 1) + ' · 指纹 ' + escape(String(profile.hash).slice(0, 16)) + '…</dd></div>' +
    '<div class="prep-row"><dt>确认时间</dt><dd>' + escape(profile.confirmedAt || '') + '</dd></div>' +
    '<div class="prep-row"><dt>分析预算</dt><dd>' + (vm.analysis ? vm.analysis.usedCalls + ' / ' + vm.analysis.callLimit + ' 次（单独预算，不占正式档 callLimit）' : '未记录') + '</dd></div></dl>' +
    (profile.note ? '<p class="prep-note">补充说明：' + escape(profile.note) + '</p>' : '') +
    profileTables(profile, [], false) + '</div>');
  return parts.join('');
}

function stepThree(vm) {
  const profile = vm.profile;
  if (!profile?.confirmedAt) return '<div class="mig-block"><p class="empty">先确认原书蓝图，再填写新设定。</p>' + button('去原书分析', 'migration-step', { value: '2', style: 'toolbar' }) + '</div>';
  const form = vm.mappingForm ?? {};
  const draft = vm.mappingDraft;
  const confirmed = vm.confirmedMapping;
  const locked = vm.planLocked;
  const missingCore = draft ? [['conflict', '冲突成因'], ['solutions', '解决手段'], ['costs', '胜利代价'], ['consequences', '后续影响']].filter(([key]) => !String(draft[key] ?? '').trim()).map(([, label]) => label) : [];
  const fieldHtml = (label, id, name, value, rows = 3, hint = '') => '<label>' + escape(label) + (hint ? '<span class="prep-hint">' + escape(hint) + '</span>' : '') + '<textarea id="' + id + '" name="' + name + '" rows="' + rows + '"' + (locked ? ' readonly' : '') + '>' + escape(value ?? '') + '</textarea></label>';
  const parts = [];
  if (!draft) {
    parts.push('<div class="mig-block"><h3>新设定（第 ③ 步）</h3>' +
      '<p class="prep-note">新设定必须重设冲突成因、解决手段、胜利代价与后续影响，同时参考原书的爽点、节奏与冲突组织逻辑；不逐章换名、不做同义改写或文风复刻。蓝图列出的原书专名不会进入提示词。</p>' +
      '<div class="mig-form">' +
      '<label>新题材<input id="migration-new-genre" name="newGenre" maxlength="60" value="' + escape(form.newGenre ?? '') + '"' + (locked ? ' readonly' : '') + '></label>' +
      fieldHtml('新主线与结局', 'migration-premise', 'premise', form.premise, 4) +
      fieldHtml('世界规则 / 资源与代价方向', 'migration-world-direction', 'worldDirection', form.worldDirection, 3) +
      fieldHtml('主角起点', 'migration-protagonist', 'protagonist', form.protagonist, 2) +
      fieldHtml('关键角色方向', 'migration-characters', 'characters', form.characters, 3, '可写对新角色性格、动机与关系的方向要求；对应蓝图的角色功能位。') +
      '<label>禁用元素（可选）<input id="migration-forbidden" name="forbidden" maxlength="600" value="' + escape(form.forbidden ?? '') + '" placeholder="例如仍想规避的原书元素，用顿号或逗号分隔"' + (locked ? ' readonly' : '') + '></label>' +
      '<label>映射强度<select id="migration-strategy" name="strategy"' + (locked ? ' disabled' : '') + '><option value="守住节奏与爽点位"' + (form.strategy === '守住节奏与爽点位' ? ' selected' : '') + '>守住节奏与爽点位（默认）</option></select></label>' +
      '</div>' +
      (vm.planWindow?.costNote ? '<p class="prep-note mig-cost">' + escape(vm.planWindow.costNote) + '</p>' : '') +
      (vm.targetPreview?.warnings?.length ? '<ul class="mig-warnings" aria-label="落点预览提示">' + vm.targetPreview.warnings.map(w => '<li>' + escape(w) + '</li>').join('') + '</ul>' : '') +
      (vm.targetPreview?.targets?.length ? '<details class="mig-targets"><summary>目标章落点预览（' + vm.targetPreview.targets.length + ' 章）</summary><div class="mig-table-wrap"><table class="mig-table"><thead><tr><th>目标章</th><th>原书范围</th><th>功能</th><th>强度</th><th>情绪</th><th>钩子/兑现</th></tr></thead><tbody>' + vm.targetPreview.targets.slice(0, 120).map(t => '<tr><td>' + t.chapterIndex + '</td><td>' + t.sourceRange.join('–') + '</td><td>' + escape(t.function || '') + '</td><td>' + t.intensity + '</td><td>' + escape(t.emotion || '') + '</td><td>' + escape([t.hookOut, ...(t.payoffTypes ?? [])].filter(Boolean).join(' / ')) + '</td></tr>').join('') + '</tbody></table></div>' + (vm.targetPreview.targets.length > 120 ? '<p class="prep-note">仅显示前 120 章落点。</p>' : '') + '</details>' : '') +
      '<div class="prep-footer">' + (locked ? '' : button('生成重构方案', 'migration-generate-map', { style: 'primary', disabled: vm.mapBusy })) + '</div></div>');
  } else {
    parts.push('<div class="mig-block"><h3>重构方案草案</h3>' +
      (vm.mappingWarning ? '<p class="mig-warnings" role="status">' + escape(vm.mappingWarning) + '</p>' : '') +
      (missingCore.length ? '<p class="mig-warnings" role="status">缺少核心叙事字段：' + escape(missingCore.join('、')) + '。请展开「编辑重构方案字段」补齐后再确认新设定与映射。</p>' : '') +
      '<dl class="prep-rows"><div class="prep-row"><dt>新世界规则</dt><dd>' + escape((draft.worldRules ?? []).join('；') || '（未填）') + '</dd></div>' +
      '<div class="prep-row"><dt>冲突成因</dt><dd>' + escape(draft.conflict || '（未填）') + '</dd></div>' +
      '<div class="prep-row"><dt>解决手段</dt><dd>' + escape(draft.solutions || '（未填）') + '</dd></div>' +
      '<div class="prep-row"><dt>胜利代价</dt><dd>' + escape(draft.costs || '（未填）') + '</dd></div>' +
      '<div class="prep-row"><dt>后续影响</dt><dd>' + escape(draft.consequences || '（未填）') + '</dd></div>' +
      '<div class="prep-row"><dt>角色功能位</dt><dd>' + ((draft.characters ?? []).map(c => escape((c.slotId ? c.slotId + ' → ' : '') + (c.name || '未命名') + '：' + (c.motivation || '') + ' / ' + (c.arc || ''))).join('；') || '（未填）') + '</dd></div>' +
      '<div class="prep-row"><dt>爽点设计</dt><dd>' + ((draft.payoffDesign ?? []).map(c => escape(c.chainId + '：' + (c.setup || '') + ' → ' + (c.payoff || '') + ' / ' + (c.upgrade || ''))).join('；') || '（未填）') + '</dd></div></dl>' +
      (draft.notes ? '<p class="prep-note">' + escape(draft.notes) + '</p>' : '') +
      (!locked ? '<details class="mig-edit-mapping"><summary>编辑重构方案字段</summary>' +
        '<label>新世界规则（每行一条）<textarea id="migration-map-world" rows="3">' + escape((draft.worldRules ?? []).join('\n')) + '</textarea></label>' +
        '<label>冲突成因<textarea id="migration-map-conflict" rows="2">' + escape(draft.conflict ?? '') + '</textarea></label>' +
        '<label>解决手段<textarea id="migration-map-solutions" rows="2">' + escape(draft.solutions ?? '') + '</textarea></label>' +
        '<label>胜利代价<textarea id="migration-map-costs" rows="2">' + escape(draft.costs ?? '') + '</textarea></label>' +
        '<label>后续影响<textarea id="migration-map-consequences" rows="2">' + escape(draft.consequences ?? '') + '</textarea></label>' +
        '<label>角色功能位（每行：功能位ID|姓名|动机|障碍|变化弧）<textarea id="migration-map-characters" rows="' + Math.max(2, (draft.characters ?? []).length) + '">' + escape((draft.characters ?? []).map(c => [c.slotId, c.name, c.motivation, c.obstacle, c.arc].join('|')).join('\n')) + '</textarea></label>' +
        '<label>爽点设计（每行：爽点链ID|铺垫|压力|兑现|升级）<textarea id="migration-map-payoffs" rows="' + Math.max(2, (draft.payoffDesign ?? []).length) + '">' + escape((draft.payoffDesign ?? []).map(c => [c.chainId, c.setup, c.pressure, c.payoff, c.upgrade].join('|')).join('\n')) + '</textarea></label>' +
        '<label>说明<textarea id="migration-map-notes" rows="2">' + escape(draft.notes ?? '') + '</textarea></label>' +
        '<div class="prep-footer">' + button('保存重构方案修改', 'migration-save-mapping', { style: 'toolbar', disabled: vm.mapBusy }) + '</div></details>' : '') +
      (vm.planWindow?.costNote ? '<p class="prep-note mig-cost">' + escape(vm.planWindow.costNote) + '</p>' : '') +
      (vm.targetPreview?.warnings?.length ? '<ul class="mig-warnings" aria-label="落点预览提示">' + vm.targetPreview.warnings.map(w => '<li>' + escape(w) + '</li>').join('') + '</ul>' : '') +
      (vm.targetPreview?.targets?.length ? '<details class="mig-targets"><summary>目标章落点预览（' + vm.targetPreview.targets.length + ' 章）</summary><div class="mig-table-wrap"><table class="mig-table"><thead><tr><th>目标章</th><th>原书范围</th><th>功能</th><th>强度</th><th>情绪</th><th>钩子/兑现</th></tr></thead><tbody>' + vm.targetPreview.targets.slice(0, 120).map(t => '<tr><td>' + t.chapterIndex + '</td><td>' + t.sourceRange.join('–') + '</td><td>' + escape(t.function || '') + '</td><td>' + t.intensity + '</td><td>' + escape(t.emotion || '') + '</td><td>' + escape([t.hookOut, ...(t.payoffTypes ?? [])].filter(Boolean).join(' / ')) + '</td></tr>').join('') + '</tbody></table></div></details>' : '') +
      '<div class="prep-footer">' +
      (!locked ? button('修改新设定 / 重新生成', 'migration-edit-mapping', { style: 'toolbar', disabled: vm.mapBusy }) : '') +
      (!locked ? button('确认新设定与映射', 'migration-confirm-mapping', { style: 'primary', disabled: vm.mapBusy || missingCore.length > 0 }) : '') + '</div></div>');
  }
  if (confirmed) {
    parts.push('<div class="mig-block"><h3>已确认的新设定与映射</h3><dl class="prep-rows">' +
      '<div class="prep-row"><dt>版本</dt><dd>v' + confirmed.mappingVersion + ' · 蓝图指纹 ' + escape(String(confirmed.profileHash || '').slice(0, 16)) + '…</dd></div>' +
      '<div class="prep-row"><dt>新题材 / 主线</dt><dd>' + escape((confirmed.newGenre || '') + ' · ' + (confirmed.premise || '')) + '</dd></div>' +
      '<div class="prep-row"><dt>确认时间</dt><dd>' + escape(confirmed.confirmedAt || '') + '</dd></div></dl>' +
      '<div class="prep-footer">' + button('前往筹备进度', 'prep-group', { value: 'prep', style: 'primary' }) + '</div></div>');
  }
  return parts.join('');
}

function stepFour(vm) {
  const confirmed = vm.confirmedMapping, p = vm.planWindow;
  const parts = ['<div class="mig-block"><h3>筹备与正文</h3>'];
  if (vm.profile?.confirmedAt && confirmed?.confirmedAt) {
    parts.push('<p class="prep-summary"><strong>已套用迁书蓝图</strong>：蓝图 v' + (vm.profile.version ?? 1) + '（' + escape(String(vm.profile.hash || '').slice(0, 12)) + '…）· 映射 v' + confirmed.mappingVersion + ' · 目标 ' + vm.production.targetCount + ' 章 · ' + escape(migrationModeLabel(vm.production.mode)) + '</p>' +
      (p?.costNote ? '<p class="prep-note mig-cost">' + escape(p.costNote) + '</p>' : '') +
      '<ul class="mig-warnings"><li>后续完全沿用现有正式档的筹备、整包校验、放行、逐章生成与审阅；生成输入只带抽象蓝图与已确认的新设定，不带原文、逐批中间体或禁用词表。</li>' +
      '<li>放行后迁书蓝图与确认映射只读；要改须走重建候选、重新筹备与发布新计划版，不改历史正文。</li></ul>');
    if (vm.checksSummary) parts.push('<p class="prep-note">正文防泄漏检查：已记录 ' + vm.checksSummary.checked + ' 章检查结果（硬项 ' + vm.checksSummary.hard + ' · 重合检查不可用 ' + vm.checksSummary.unavailable + ' 章）。' + (vm.checksSummary.unavailable ? '原书不在时重合检查不可用，仅保留禁用词检查。' : '') + '</p>');
    if (vm.rhythmNotes?.length) parts.push('<div class="prep-note"><strong>迁书节奏与正文对照（只给提示，不评分）</strong><ul class="prep-notes">' + vm.rhythmNotes.map(note => '<li>' + escape(note) + '</li>').join('') + '</ul></div>');
    parts.push('<div class="prep-footer">' + button('前往筹备进度', 'prep-group', { value: 'prep', style: 'primary' }) + (vm.draftable ? button('前往正文', 'navigate', { value: 'write', style: 'toolbar' }) : '') + '</div>');
    if (vm.currentChapter) {
      const check = vm.currentChapter.check;
      const checkText = check ? (check.hard ? '本章迁书检查有硬项（禁用词或原书重合），改写后重新检查；硬项未处理不能定稿。' : !check.available ? '原书不在，重合检查不可用；已做禁用词检查。' : check.findings.length ? '本章迁书检查有提示项：' + check.findings.map(f => f.message).join(' ') : '本章迁书检查通过。') : vm.currentChapter.staleCheck ? '正文已改，上次迁书检查已失效；可点「检查当前章」重新核对。' : '本章尚未做过迁书检查（生成/重写时自动检查）。';
      parts.push('<div class="mig-block" data-migration-chapter-check><h3>本章迁书检查</h3><p class="prep-note">' + escape(checkText) + '</p><div class="prep-footer">' + button('检查当前章', 'migration-check-chapter', { style: 'toolbar', disabled: !vm.currentChapter.hasBody }) + '</div></div>');
    }
    if (vm.currentChapter) {
      parts.push('<div class="mig-block"><h3>迁书评审（手动）</h3><p class="prep-note">默认关闭、不自动调用；由你手动发起，额外调用单独计数（不影响正式档 callLimit）。只给建议，不通过也不拒绝，不改稿。</p>' +
        (vm.currentChapter.review ? '<div class="mig-review"><p class="prep-note">上次评审（v' + escape(String(vm.currentChapter.review.revision ?? '')) + ' · ' + escape(vm.currentChapter.review.at || '') + '）：</p><pre class="mig-review-text">' + escape(vm.currentChapter.review.text || '') + '</pre></div>' : '') +
        '<div class="prep-footer">' + button('评审当前章（额外调用 1 次）', 'migration-review', { style: 'toolbar', disabled: vm.reviewBusy || !vm.canReview }) +
        '<span class="prep-hint">已用迁书评审 ' + (vm.analysis?.reviewCalls ?? 0) + ' 次；' + (vm.canReview ? '' : '需先在正文生成当前章') + '</span></div></div>');
    }
  } else {
    parts.push('<p class="prep-note">完成 ① 导入原书、② 原书蓝图确认与 ③ 新设定确认后，才能启动正式筹备。</p><div class="prep-footer">' + button('回到迁书步骤', 'migration-step', { value: String(vm.stage === 'parsed' ? 2 : vm.stage === 'analyzed' ? 3 : 1), style: 'primary' }) + '</div>');
  }
  parts.push('</div>');
  return parts.join('');
}

export function renderMigrationCard(vm) {
  const panels = { 1: stepOne, 2: stepTwo, 3: stepThree, 4: stepFour };
  const html = '<article class="prep-card mig-card" id="migration-card" aria-label="迁书" tabindex="-1">' +
    '<p class="prep-summary"><strong class="preparation-state" role="status">迁书 · ' + escape(migrationStageLabels[vm.stage] ?? '') + '</strong>' + (vm.stageNote ? ' · ' + escape(vm.stageNote) : '') + '</p>' +
    stepper(vm) +
    '<input id="migration-source-file" type="file" accept=".txt,.md,text/plain" data-migration-file aria-label="选择 TXT 文件" hidden>' +
    '<div class="mig-panel" data-step="' + vm.step + '">' + (panels[vm.step] ?? stepOne)(vm) + '</div></article>';
  return html;
}

export function migrationRailGroup(vm) {
  const notes = { import: '待导入 TXT', parsed: '原书已解析', analyzed: '③ 新设定确认', confirmed: '已套用蓝图', cleared: '原书已清除', none: '' };
  const note = vm.stage === 'parsed' ? (vm.profile?.confirmedAt ? '已确认蓝图' : vm.analysis?.state === 'running' ? '分析中' : '② 原书分析') : notes[vm.stage] ?? '';
  return { id: 'migration', label: '迁书', note, todo: vm.stage !== 'confirmed', html: renderMigrationCard(vm), prefer: !vm.planLocked && vm.stage !== 'confirmed', sourceCostNote: migrationSourceCostNote(vm.production?.targetCount ?? 0) };
}
