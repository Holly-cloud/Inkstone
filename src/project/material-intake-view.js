// 新建作品第 2 步「已有正文」的导入与 AI 章节切分视图（纯渲染 + 模型校验展示）。
// 入口卡、文件卡/拖放区、任务态、逐章结果卡、切分编辑器与原文切分预览统一走这里的 mi-* 组件，样式在 patterns/material-intake.css。
import { escape } from '../shared/ui/dom.js';
import { FORMAL_IMPORT_HISTORY_BYTES, MAX_MATERIAL_BYTES, SPLIT_CONFIDENCE_HIGH, SPLIT_CONFIDENCE_LOW, SPLIT_NO_TITLE_NOTE, materialChars, utf8Bytes } from './material.js';

export const formatBytes = (n) => (n < 1024 ? n + ' 字节' : (n / 1024).toFixed(1) + ' KiB');
export const formatKiB = (n) => (n < 1024 ? n + ' 字节' : (n / 1024).toFixed(1) + ' KiB');
const previewOf = (text, n = 64) => { const compact = String(text ?? '').replace(/\s+/gu, ' ').trim(); return compact.length <= n ? compact : compact.slice(0, n) + '…'; };
export const confLabel = (c) => (c >= SPLIT_CONFIDENCE_HIGH ? '高' : c >= SPLIT_CONFIDENCE_LOW ? '中' : '低');
const confClass = (c) => (c >= SPLIT_CONFIDENCE_HIGH ? 'ok' : c >= SPLIT_CONFIDENCE_LOW ? 'plain' : 'warn');

const activePlan = (ctx) => (ctx.free ? null : Number(ctx.planTotal) || null);

export function computeMaterialSplitModel(state, ctx) {
  const result = state.aiResult;
  const planTotal = activePlan(ctx);
  const base = { result, rows: [], allSegs: [], issues: [], flags: {}, lowConf: [], noHeadingSplit: false, bodyBytes: 0, prefaceText: '', prefaceMode: state.prefaceMode };
  if (!result) return base;
  const allSegs = result.segments ?? [];
  const rows = allSegs.filter((seg) => !seg.removed);
  base.allSegs = allSegs; base.rows = rows;
  base.noHeadingSplit = result.splitSource === 'layout' || result.splitSource === 'semantic';
  base.prefaceText = result.preface ? result.text.slice(result.preface.start, result.preface.end).trim() : '';
  const issues = base.issues;
  if (!rows.length) {
    issues.push({ code: 'no-rows', title: '没有可导入的章节', text: '已排除全部章节。请恢复章节，或清空后重新输入内容。', actions: [{ id: 'restore-rows', label: '恢复全部章节', primary: true }] });
    return base;
  }
  const empties = rows.filter((seg) => !seg.body.trim());
  if (empties.length) {
    issues.push({ code: 'empty', title: empties.length > 1 ? '有 ' + empties.length + ' 章没有正文' : '空章：' + empties[0].title, text: empties.map((seg) => '「' + seg.title + '」只有标题，没有正文').join('；') + '。请调整切分起点，或把没有正文的章节设为不导入。', actions: [{ id: 'remove-empty', label: empties.length > 1 ? '排除 ' + empties.length + ' 个空章' : '排除本章', primary: true }] });
  }
  const byOwner = new Map();
  for (const seg of rows) { if (!byOwner.has(seg.owner)) byOwner.set(seg.owner, []); byOwner.get(seg.owner).push(seg); }
  const dupGroups = [...byOwner.entries()].filter(([, list]) => list.length > 1);
  if (dupGroups.length) {
    issues.push({ code: 'duplicate', title: '章号重复', text: dupGroups.map(([owner, list]) => '第 ' + owner + ' 章有 ' + list.length + ' 项').join('；') + '。每一项只能对应一个章节；可以调整其中一项的归属，或排除重复项。', actions: [{ id: 'fix-order', label: '按原文顺序对应第 1–' + rows.length + ' 章', primary: true, disabled: planTotal !== null && rows.length > planTotal }, { id: 'remove-dup', label: '排除重复项' }] });
  }
  if (planTotal !== null) {
    const over = rows.filter((seg) => seg.owner > planTotal);
    if (over.length) issues.push({ code: 'over', title: '超出计划总章数', text: '第 ' + over[0].owner + ' 章超出第 1 步设定的计划总章数（' + planTotal + ' 章）。请回第 1 步调整总章数，或排除超出项；也可以改用范本参考。', actions: [...(planTotal < 60 ? [{ id: 'plan-60', label: '改为 60 章计划', primary: true }] : []), { id: 'remove-over', label: '排除超出项' }, { id: 'to-reference', label: '改用范本参考' }] });
  }
  const maxOwner = Math.max(...rows.map((seg) => seg.owner));
  const cap = planTotal !== null ? Math.min(maxOwner, planTotal) : maxOwner;
  const have = new Set(rows.map((seg) => seg.owner));
  const missing = [];
  for (let n = 1; n <= cap; n++) if (!have.has(n)) missing.push(n);
  if (missing.length) {
    if (rows.length === 1 && rows[0].titleLine === null && rows[0].owner > 1) {
      issues.push({ code: 'missing', title: '已写章节需从第 1 章起连续', text: '整段内容目前归到第 ' + rows[0].owner + ' 章，但第 1–' + (rows[0].owner - 1) + ' 章还没有内容。正文续写要求已写章节从第 1 章起连续，不能留空。', actions: [{ id: 'owner-1', label: '改为第 1 章', primary: true }] });
    } else {
      const label = missing.length === 1 ? '第 ' + missing[0] + ' 章' : '第 ' + missing[0] + '–' + missing[missing.length - 1] + ' 章';
      issues.push({ code: 'missing', title: '已写章节不连续（缺' + label + '）', text: '正文续写要求已写章节从第 1 章起连续，不能跳号。可调整归属，或按原文顺序重新对应。', actions: [{ id: 'fix-order', label: '按原文顺序对应第 1–' + rows.length + ' 章', primary: true, disabled: planTotal !== null && rows.length > planTotal }] });
    }
  }
  let orderBad = false;
  for (let i = 1; i < rows.length; i++) if (rows[i].owner <= rows[i - 1].owner) { orderBad = true; break; }
  if (orderBad && !dupGroups.length) {
    let badIndex = 1;
    for (let i = 1; i < rows.length; i++) if (rows[i].owner <= rows[i - 1].owner) { badIndex = i; break; }
    issues.push({ code: 'order', title: '章节顺序与原文顺序不一致', text: '第 ' + rows[badIndex].owner + ' 章排在了第 ' + rows[badIndex - 1].owner + ' 章之后。可调整归属，或按原文顺序重新对应。', actions: [{ id: 'fix-order', label: '按原文顺序对应第 1–' + rows.length + ' 章', primary: true, disabled: planTotal !== null && rows.length > planTotal }] });
  }
  if (planTotal !== null && maxOwner === planTotal && !dupGroups.length && !missing.length) {
    issues.push({ code: 'full', title: '已写满计划总章数', text: '已写满计划总章数 ' + planTotal + ' 章，没有剩余章节给后续续写；正文续写至少需要留 1 章。可回第 1 步调大总章数，或减少导入章节。', actions: [...(planTotal < 60 ? [{ id: 'plan-60', label: '改为 60 章计划', primary: true }] : []), { id: 'remove-last', label: '排除最后一章' }] });
  }
  let bodyBytes = 0;
  for (const seg of rows) bodyBytes += utf8Bytes(seg.body) + (seg.owner === 1 && state.prefaceMode === 'merge' ? utf8Bytes(base.prefaceText) : 0);
  base.bodyBytes = bodyBytes;
  // 有效正文超过 64 KiB 不再拦截：改走长正文续写模式（计划前节选/摘要 + 计划后分块完整重读）。
  base.longBody = bodyBytes > FORMAL_IMPORT_HISTORY_BYTES;
  base.lowConf = rows.filter((seg) => seg.confidence < SPLIT_CONFIDENCE_LOW);
  const counts = new Map();
  for (const seg of rows) counts.set(seg.owner, (counts.get(seg.owner) || 0) + 1);
  const missingSet = new Set(missing);
  let prevOwner = null;
  for (const seg of rows) {
    const flags = [];
    if (!seg.body.trim()) flags.push({ k: 'empty', label: '空章' });
    if ((counts.get(seg.owner) || 0) > 1) flags.push({ k: 'dup', label: '重复' });
    if (planTotal !== null && seg.owner > planTotal) flags.push({ k: 'over', label: '超出' });
    if (prevOwner !== null && seg.owner <= prevOwner) flags.push({ k: 'order', label: '顺序' });
    if ([...missingSet].some((n) => n < seg.owner)) flags.push({ k: 'skip', label: '跳号' });
    if (seg.confidence < SPLIT_CONFIDENCE_LOW) flags.push({ k: 'low', label: '低置信度' });
    if (seg.adjusted || seg.titleEdited) flags.push({ k: 'moved', label: '已调整' });
    prevOwner = seg.owner;
    base.flags[seg.id] = flags;
  }
  return base;
}

function statsHtml(state) {
  const text = state.content ?? '';
  const bytes = utf8Bytes(text);
  const tooLong = bytes > MAX_MATERIAL_BYTES;
  const chars = materialChars(text);
  const textLine = !text.trim() ? '' : '已带入 ' + chars + ' 字 · ' + bytes + ' 字节（' + formatKiB(bytes) + '，上限 1 MiB）' + (tooLong ? ' · 超出上限，无法继续' : '');
  return '<div class="mi-stats" data-mi-stats data-state="' + (tooLong ? 'error' : 'ok') + '" aria-live="polite"><span class="mi-stats-text">' + escape(textLine) + '</span>' + (text.trim() ? '<button type="button" class="text-btn mi-danger" data-mi-action="request-clear">清空</button>' : '') + '</div>';
}

function clearConfirmHtml(state) {
  if (!state.clearConfirm) return '';
  const chars = materialChars(state.content);
  return '<div class="mi-confirm" data-mi-confirm="clear" role="alertdialog" aria-label="确认清空"><p>清空当前 ' + chars + ' 字内容？已生成的 AI 识别结果也会一并清除。</p><div class="mi-confirm-actions"><button type="button" class="button danger" data-mi-action="confirm-clear">清空内容</button><button type="button" class="button secondary" data-mi-action="cancel-clear">取消</button></div></div>';
}

function pendingReplaceHtml(state) {
  const pending = state.pendingReplace;
  if (!pending) return '';
  const chars = materialChars(pending.text);
  const current = materialChars(state.content);
  return '<div class="mi-confirm" data-mi-confirm="replace" role="alertdialog" aria-label="确认替换"><p>用「' + escape(pending.name) + '」（' + chars + ' 字 · ' + escape(pending.encoding) + '）替换当前 ' + current + ' 字内容？替换后需要重新让 AI 识别章节。</p><div class="mi-confirm-actions"><button type="button" class="button danger" data-mi-action="confirm-replace">替换现有内容</button><button type="button" class="button secondary" data-mi-action="cancel-replace">保留现有内容</button></div></div>';
}

function encodingHtml(state) {
  const show = state.encodingWarning || (state.fileError && state.fileError.type === 'encoding');
  if (!show) return '';
  const options = [['auto', '自动识别'], ['utf-8', 'UTF-8'], ['utf-16le', 'UTF-16 LE'], ['utf-16be', 'UTF-16 BE'], ['gb18030', 'GB18030']];
  const select = '<select class="mi-select" data-mi-encoding-select aria-label="编码">' + options.map(([value, label]) => '<option value="' + value + '"' + (state.encodingChoice === value ? ' selected' : '') + '>' + label + '</option>').join('') + '</select>';
  const confirm = state.rereadConfirm
    ? '<div class="mi-confirm" data-mi-confirm="reread" role="alertdialog" aria-label="确认重新读取"><p>重新读取会覆盖当前已修改的内容。</p><div class="mi-confirm-actions"><button type="button" class="button danger" data-mi-action="confirm-reread">覆盖并重新读取</button><button type="button" class="button secondary" data-mi-action="cancel-reread">取消</button></div></div>'
    : '<button type="button" class="button small" data-mi-action="reread">重新读取</button>';
  return '<div class="mi-encoding" data-mi-encoding><p>内容含替换字符或疑似乱码，请检查后再使用。</p><div class="mi-encoding-row"><label>按编码重新读取</label>' + select + confirm + '</div></div>';
}

function textareaHtml(state, ctx) {
  const isRef = ctx.kind === 'manuscript' && ctx.usage === 'reference';
  const label = isRef ? '输入参考内容' : ctx.kind === 'manuscript' ? '输入正文' : '内容';
  const placeholder = isRef ? '在这里输入参考内容。' : ctx.kind === 'manuscript'
    ? (state.source?.kind === 'file' ? '' : '在这里输入已有正文；输入后点「让 AI 识别章节」，由 AI 判断每一章从哪一行开始。')
    : '把小说大纲、已有正文或剧本输入到这里。';
  const sourceTag = state.source?.kind === 'file' && state.source.name
    ? '<span class="mi-tag">来自 ' + escape(state.source.name) + ' · ' + escape(state.source.encoding || '') + '</span>'
    : state.source?.kind === 'input' ? '<span class="mi-tag plain">来自直接输入文本</span>' : '';
  const editedTag = state.edited ? '<span class="mi-tag warn">已修改</span>' : '';
  return '<div class="mi-textarea-wrap"><div class="mi-textarea-head"><label for="create-material-text">' + escape(label) + '</label>' + sourceTag + editedTag + '</div>'
    + '<textarea id="create-material-text" name="materialText" class="mi-textarea" rows="6" placeholder="' + escape(placeholder) + '"' + (state.emptyError ? ' aria-invalid="true"' : '') + '>' + escape(state.content) + '</textarea></div>';
}

function fileSectionHtml(state, ctx) {
  const hasSource = Boolean(state.source && state.source.kind === 'file');
  const hasContent = Boolean(state.content.trim());
  const busy = state.fileBusy;
  const err = state.fileError;
  let html = '';
  if (hasSource) {
    const tag = busy ? '<span class="mi-tag plain">读取中…</span>' : state.encodingWarning ? '<span class="mi-tag warn">编码异常</span>' : state.edited ? '<span class="mi-tag warn">已修改</span>' : '<span class="mi-tag ok">已读取</span>';
    html += '<div class="mi-file-card" data-mi-file><span class="mi-file-icon">TXT</span><div class="mi-file-main"><span class="mi-file-name">' + escape(state.source.name) + '</span><span class="mi-file-meta">' + formatBytes(state.source.size || 0) + ' · ' + escape(state.source.encoding || '识别中…') + '</span></div>' + tag
      + '<div class="mi-file-actions"><button type="button" class="text-btn" data-mi-action="pick-file">更换文件</button><button type="button" class="text-btn mi-danger" data-mi-action="request-clear">移除</button></div></div>';
  } else if (!busy && !err) {
    html += dropzoneHtml(state, false);
  } else if (busy && !hasSource) {
    html += '<div class="mi-file-card" data-mi-file><span class="mi-file-icon">TXT</span><div class="mi-file-main"><span class="mi-file-name">' + escape(busy.name) + '</span><span class="mi-file-meta">' + formatBytes(busy.size) + ' · 读取中…</span></div><span class="mi-tag plain">读取中…</span></div>';
  }
  if (err) {
    const failed = state.failedFile || { name: err.name, size: err.size };
    if (!hasSource && !hasContent) {
      html += '<div class="mi-file-card is-error"><span class="mi-file-icon">TXT</span><div class="mi-file-main"><span class="mi-file-name">' + escape(failed.name) + '</span><span class="mi-file-meta">' + formatBytes(failed.size || 0) + '</span></div><span class="mi-tag error">未读取</span><div class="mi-file-actions"><button type="button" class="text-btn" data-mi-action="pick-file">重新选择</button></div></div>';
      html += dropzoneHtml(state, true);
    } else html += dropzoneHtml(state, true);
    html += '<div class="mi-alert" role="alert"><span class="mi-alert-icon">!</span><div class="mi-alert-body"><p>' + (hasSource || hasContent ? '无法导入「' + escape(failed.name) + '」：' : '') + escape(err.message) + (hasSource || hasContent ? ' 当前内容未受影响。' : '') + '</p></div></div>';
  }
  if (busy && hasSource) html += '<div class="mi-alert info" role="status"><span class="mi-alert-icon">i</span><div class="mi-alert-body"><p>正在读取「' + escape(busy.name) + '」…当前内容暂未变化。</p></div></div>';
  html += encodingHtml(state);
  if (hasContent && !busy && !(err && !hasSource)) {
    if (!hasSource && !err) html += '<p class="mi-source-note">当前内容来自直接输入文本，会继续保留；选择 TXT 文件时会先确认是否替换。</p>';
    html += '<div class="mi-textarea-wrap"><div class="mi-textarea-head"><label for="create-material-text">' + (hasSource ? '已导入内容（可继续修改）' : '当前内容（可继续修改）') + '</label>' + (state.edited ? '<span class="mi-tag warn">已修改</span>' : '') + '</div>'
      + '<textarea id="create-material-text" name="materialText" class="mi-textarea" rows="6">' + escape(state.content) + '</textarea></div>';
  }
  html += pendingReplaceHtml(state);
  html += clearConfirmHtml(state);
  html += '<input type="file" id="create-file-input" accept=".txt,text/plain" data-mi-file-input hidden>';
  return html;
}

function dropzoneHtml(state, error) {
  return '<label class="mi-dropzone' + (error ? ' has-error' : '') + '" data-mi-dropzone for="create-file-input"><span class="mi-dropzone-icon">TXT</span><span class="mi-dropzone-copy"><strong>选择 TXT 文件</strong><span>或把 .txt 文件拖到这里；自动识别 UTF-8 / UTF-16 / GB18030 编码，上限 1 MiB</span></span></label>';
}

function inputSectionHtml(state, ctx) {
  let html = textareaHtml(state, ctx);
  html += encodingHtml(state);
  html += clearConfirmHtml(state);
  return html;
}

function aiTaskHtml(state, ctx) {
  const lines = (state.content ?? '').replace(/\r\n?/gu, '\n').split('\n').length;
  const chars = materialChars(state.content);
  return '<div class="mi-task" data-mi-ai-running role="status" aria-live="polite"><div class="mi-task-head"><span class="mi-spinner" aria-hidden="true"></span><strong>AI 正在识别章节切分</strong><span class="mi-tag">进行中</span></div>'
    + '<p class="mi-task-sub">原文 ' + lines + ' 行 · ' + chars + ' 字' + (ctx.free ? ' · 自由写作' : ' · 计划 ' + ctx.planTotal + ' 章') + '</p>'
    + '<div class="mi-progress" aria-hidden="true"><span></span></div>'
    + '<ol class="mi-steps"><li>读取原文行号与段落</li><li>判断每一章的标题行与切分起点/终点</li><li>映射到计划章节并给出置信度与依据</li></ol>'
    + '<div class="mi-task-foot"><span class="mi-task-hint">识别完成后先展示结果，不会自动写入作品</span><button type="button" class="button small" data-mi-action="cancel-ai">取消识别</button></div></div>';
}

function aiFailedHtml(state) {
  return '<div class="mi-alert" data-mi-ai-failed role="alert"><span class="mi-alert-icon">!</span><div class="mi-alert-body"><strong>AI 识别失败</strong><p>' + escape(state.aiError || '模型暂时没有返回可用结果，或返回格式不符合要求。') + ' 原文内容已保留，可以重试。</p><div class="mi-alert-actions"><button type="button" class="button small primary" data-mi-action="run-ai">重试</button><button type="button" class="button small" data-mi-action="cancel-ai">取消</button></div></div></div>';
}

function issueHtml(issue) {
  const actions = (issue.actions || []).map((a) => '<button type="button" class="button small' + (a.primary ? ' primary' : '') + '" data-mi-action="issue-' + escape(a.id) + '"' + (a.disabled ? ' disabled' : '') + '>' + escape(a.label) + '</button>').join('');
  return '<div class="mi-alert" role="alert" data-issue="' + escape(issue.code) + '"><span class="mi-alert-icon">!</span><div class="mi-alert-body"><strong>' + escape(issue.title) + '</strong><p>' + escape(issue.text) + '</p>' + (actions ? '<div class="mi-alert-actions">' + actions + '</div>' : '') + '</div></div>';
}

function ownerOptions(current, planTotal, rowCount) {
  const max = planTotal !== null ? Math.max(planTotal, current) : Math.max(20, rowCount + 5, current);
  let html = '';
  for (let n = 1; n <= max; n++) html += '<option value="' + n + '"' + (n === current ? ' selected' : '') + '>第 ' + n + ' 章' + (planTotal !== null && n > planTotal ? '（超出计划）' : '') + '</option>';
  return html;
}

function segmentCardHtml(seg, index, segs, model, state) {
  const result = model.result;
  const noHeading = model.noHeadingSplit;
  const flags = model.flags[seg.id] || [];
  const removed = seg.removed;
  const errorFlag = flags.some((x) => ['empty', 'dup', 'over', 'order'].includes(x.k));
  const warnFlag = flags.some((x) => ['skip', 'low'].includes(x.k));
  const cardState = removed ? 'muted' : errorFlag ? 'error' : warnFlag ? 'warn' : 'ok';
  let tags = '';
  if (removed) tags += '<span class="mi-tag plain">已排除</span>';
  else {
    for (const x of flags) { if (x.k === 'moved') continue; tags += '<span class="mi-tag ' + ((x.k === 'skip' || x.k === 'low') ? 'warn' : 'error') + '">' + escape(x.label) + '</span>'; }
    if (noHeading) tags += '<span class="mi-tag warn">' + (result.splitSource === 'layout' ? '按版式切分' : '按理解切分') + '</span>';
    if (seg.adjusted || seg.titleEdited) tags += '<span class="mi-tag">已调整</span>';
  }
  const pct = Math.round(seg.confidence * 100);
  const confTag = '<span class="mi-tag ' + confClass(seg.confidence) + '">置信度 ' + pct + '% · ' + confLabel(seg.confidence) + '</span>';
  const titleLineText = seg.titleLine
    ? '原文第 ' + seg.titleLine + ' 行「' + escape(seg.titleExcerpt) + '」'
    : noHeading
      ? '未发现明确章标题 · ' + (result.splitSource === 'layout' ? '按原文版式特征切分（' + escape(result.layoutLabel || '版式') + '）' : '按内容与篇幅理解切分')
      : '未发现明确章标题（内容过短，整段作为一章）';
  const splitText = '第 ' + seg.startLine + '–' + seg.endLine + ' 行 · 字符 ' + seg.charStart + '–' + seg.charEnd + ' · ' + seg.chars + ' 字';
  const ownerCell = removed ? '<span class="mi-seg-value">已排除（不导入）</span>'
    : '<select class="mi-select mi-owner-select" data-mi-owner="' + seg.id + '" aria-label="' + escape(seg.title) + ' 归属到第几章">' + ownerOptions(seg.owner, activePlan({ free: false, planTotal: model.planTotal }), model.rows.length) + '</select>';
  let editor = '';
  if (state.editorOpen[seg.id]) {
    const canSplit = seg.endLine > seg.startLine;
    const splitVal = Math.min(seg.endLine, seg.startLine + 1);
    editor = '<div class="mi-seg-editor"><div class="mi-seg-editor-row">'
      + '<label>起点 <input type="number" class="mi-num-input" data-mi-start-input="' + seg.id + '" min="1" max="' + result.totalLines + '" value="' + seg.startLine + '"> 行</label>'
      + '<button type="button" class="button small" data-mi-action="apply-start-input" data-id="' + seg.id + '">应用起点</button>'
      + '<span class="mi-seg-editor-end">终点：第 ' + seg.endLine + ' 行（由下一章起点自动推导）</span></div><div class="mi-seg-editor-row">'
      + '<label>拆分点 <input type="number" class="mi-num-input" data-mi-split-input="' + seg.id + '" min="' + (seg.startLine + 1) + '" max="' + seg.endLine + '" value="' + splitVal + '"' + (canSplit ? '' : ' disabled') + '> 行</label>'
      + '<button type="button" class="button small" data-mi-action="split-seg" data-id="' + seg.id + '"' + (canSplit ? '' : ' disabled') + '>拆分为两章</button>'
      + '<button type="button" class="button small" data-mi-action="merge-prev" data-id="' + seg.id + '"' + (index === 0 ? ' disabled' : '') + '>与上一章合并</button>'
      + '<button type="button" class="button small" data-mi-action="toggle-remove" data-id="' + seg.id + '">' + (seg.removed ? '恢复导入本章' : '不导入本章') + '</button></div>'
      + (state.boundaryError && state.boundaryErrorFor === seg.id ? '<p class="mi-error" role="alert">' + escape(state.boundaryError) + '</p>' : '')
      + '<p class="mi-hint">调整只改切分与归属，不改原文；标题可在上方直接修改。也可以直接在原文切分预览里点选一行设为起点。</p></div>';
  }
  return '<li class="mi-seg-card" data-mi-seg="' + seg.id + '" data-state="' + cardState + '">'
    + '<div class="mi-seg-head"><span class="mi-seg-index">' + String(index + 1).padStart(2, '0') + '</span><div class="mi-seg-title-row"><strong class="mi-seg-title">' + escape(seg.title) + '</strong>' + confTag + tags + '</div>'
    + '<button type="button" class="text-btn" data-mi-action="toggle-editor" data-id="' + seg.id + '" aria-expanded="' + Boolean(state.editorOpen[seg.id]) + '">' + (state.editorOpen[seg.id] ? '收起调整' : '调整切分') + '</button></div>'
    + '<div class="mi-seg-grid">'
    + '<div class="mi-seg-field"><span class="mi-seg-label">AI 判断的标题行</span><span class="mi-seg-value">' + titleLineText + '</span></div>'
    + '<div class="mi-seg-field"><span class="mi-seg-label">切分起点 → 终点</span><span class="mi-seg-value">' + splitText + '</span></div>'
    + '<div class="mi-seg-field"><span class="mi-seg-label">归属计划章节</span>' + ownerCell + '</div></div>'
    + '<div class="mi-seg-title-edit"><label for="mi-title-' + seg.id + '">建议标题</label><input class="mi-input" id="mi-title-' + seg.id + '" data-mi-title="' + seg.id + '" value="' + escape(seg.title) + '"' + (removed ? ' disabled' : '') + '></div>'
    + '<p class="mi-seg-basis"><span>判断依据</span>' + escape(seg.basis) + '</p>'
    + editor + '</li>';
}

export const RAW_PREVIEW_PAGE_LINES = 200;
function rawPreviewHtml(result, model, state) {
  const segs = result.segments;
  const lines = result.lines;
  const firstStart = segs.length ? segs[0].startLine : result.totalLines + 1;
  const pageSize = RAW_PREVIEW_PAGE_LINES;
  const pages = Math.max(1, Math.ceil(result.totalLines / pageSize));
  const page = Math.max(0, Math.min(pages - 1, Number.isInteger(state.rawPage) ? state.rawPage : 0));
  const startLine = page * pageSize + 1;
  const endLine = Math.min(result.totalLines, startLine + pageSize - 1);
  const rows = [];
  for (let n = startLine; n <= endLine; n++) {
    const text = lines[n - 1] || '';
    let tag = '未归属';
    let cls = '';
    if (n < firstStart) { tag = state.prefaceMode === 'merge' ? '前言 · 并入第 1 章开头' : '前言 · 不导入'; cls = ' is-preface'; }
    let seg = null; let segIndex = -1;
    for (let i = 0; i < segs.length; i++) if (n >= segs[i].startLine && n <= segs[i].endLine) { seg = segs[i]; segIndex = i; break; }
    if (seg) {
      if (seg.removed) { tag = '第 ' + (segIndex + 1) + ' 章 · 已排除'; cls = ' is-removed'; }
      else if (seg.titleLine !== null && n === seg.titleLine) { tag = '第 ' + (segIndex + 1) + ' 章 · 标题行'; cls = ' is-title'; }
      else { tag = '第 ' + (segIndex + 1) + ' 章 · 正文'; }
    }
    if (state.selectedLine === n) cls += ' is-selected';
    const shown = text.trim() ? text : '（空行）';
    rows.push('<li><button type="button" class="mi-raw-line' + cls + '" data-mi-action="select-line" data-line="' + n + '" aria-pressed="' + (state.selectedLine === n) + '"><span class="mi-raw-no">' + n + '</span><span class="mi-raw-tag">' + escape(tag) + '</span><span class="mi-raw-text' + (text.trim() ? '' : ' is-empty') + '">' + escape(shown) + '</span></button></li>');
  }
  const activeSegs = segs.filter((seg) => !seg.removed);
  const targetId = state.lineTarget && activeSegs.some((seg) => seg.id === state.lineTarget) ? state.lineTarget : (activeSegs[0] ? activeSegs[0].id : null);
  const targetOpts = activeSegs.map((seg) => '<option value="' + seg.id + '"' + (seg.id === targetId ? ' selected' : '') + '>第 ' + (segs.indexOf(seg) + 1) + ' 章（' + escape(seg.title) + '）</option>').join('');
  const selected = state.selectedLine ? '已选第 ' + state.selectedLine + ' 行「' + escape(previewOf(lines[state.selectedLine - 1] || '', 28)) + '」' : '点选任意一行可设为某章起点';
  const toolbar = '<div class="mi-raw-toolbar" data-mi-raw-toolbar>' + (state.selectedLine ? '<strong>' + selected + '</strong> → 设为 <select class="mi-select" data-mi-line-target aria-label="目标章节">' + targetOpts + '</select> 起点 <button type="button" class="button small" data-mi-action="apply-selected-start"' + (activeSegs.length ? '' : ' disabled') + '>应用为起点</button>' : '<span>' + selected + '</span>') + '</div>';
  const pager = pages > 1
    ? '<div class="mi-raw-pager" data-mi-raw-pager><button type="button" class="button small" data-mi-action="raw-page" data-id="' + Math.max(0, page - 1) + '"' + (page === 0 ? ' disabled' : '') + '>上一页</button><span>第 ' + (page + 1) + '/' + pages + ' 页 · 第 ' + startLine + '–' + endLine + ' 行（共 ' + result.totalLines + ' 行）</span><button type="button" class="button small" data-mi-action="raw-page" data-id="' + Math.min(pages - 1, page + 1) + '"' + (page >= pages - 1 ? ' disabled' : '') + '>下一页</button></div>'
    : '';
  return '<div class="mi-raw" data-mi-raw><div class="mi-raw-head"><h4>原文切分预览</h4></div>' + toolbar + pager + '<ol class="mi-raw-lines">' + rows.join('') + '</ol>' + pager + '</div>';
}

function resultHtml(state, ctx, model) {
  const result = model.result;
  const active = model.rows;
  const planText = ctx.free ? '自由写作 · 不设固定章数' : '计划写作 · ' + ctx.planTotal + ' 章';
  let ownerText;
  if (model.issues.length) ownerText = '有 ' + model.issues.length + ' 项待处理';
  else {
    const k = active.length;
    ownerText = '已写第 ' + (k === 1 ? '1' : '1–' + k) + ' 章 · 从第 ' + (k + 1) + ' 章续写';
  }
  let html = '<div class="mi-result" data-mi-result>';
  html += '<div class="mi-overview"><div class="mi-overview-cell"><span class="mi-overview-label">计划总章数</span><strong class="mi-overview-value">' + escape(planText) + '</strong></div>'
    + '<div class="mi-overview-cell"><span class="mi-overview-label">AI 识别结果</span><strong class="mi-overview-value">识别到 ' + result.segments.length + ' 章 · 共 ' + result.totalChars + ' 字</strong></div>'
    + '<div class="mi-overview-cell"><span class="mi-overview-label">章节归属</span><strong class="mi-overview-value ' + (model.issues.length ? 'danger' : 'ok') + '">' + escape(ownerText) + '</strong></div></div>';
  if (model.longBody) html += '<div class="mi-alert info" data-mi-long-body role="status"><span class="mi-alert-icon">i</span><div class="mi-alert-body"><p>已写正文超过 64 KiB，将采用长正文续写模式：计划前按批次发送带出处的节选（不是全文），计划应用后逐章/分块完整重读再续写。</p></div></div>';
  if (model.noHeadingSplit) {
    const single = result.segments.length === 1 && result.splitSource === 'semantic';
    const note = single ? (result.totalLines <= 1 ? '未发现明确章标题，内容只有 1 行，整段作为一章，请核对。' : '未发现明确章标题，正文按完整一章处理，请核对。') : SPLIT_NO_TITLE_NOTE;
    html += '<div class="mi-alert info" data-mi-no-title role="status"><span class="mi-alert-icon">i</span><div class="mi-alert-body"><p>' + escape(note) + '</p></div></div>';
  }
  for (const issue of model.issues) html += issueHtml(issue);
  if (model.lowConf.length && !model.noHeadingSplit) html += '<div class="mi-alert warn" data-mi-low-conf role="status"><span class="mi-alert-icon">!</span><div class="mi-alert-body"><p>有 ' + model.lowConf.length + ' 章置信度较低，请核对标题与切分；可调整切分、改标题，或让 AI 重新判断。</p></div></div>';
  if (state.rejudgeNote) html += '<div class="mi-alert info" data-mi-rejudge-note role="status"><span class="mi-alert-icon">i</span><div class="mi-alert-body"><p>' + escape(state.rejudgeNote) + '</p>' + (state.previousResult ? '<div class="mi-alert-actions"><button type="button" class="button small" data-mi-action="restore-prev">恢复上一版识别结果</button></div>' : '') + '</div></div>';
  else if (state.previousResult) html += '<div class="mi-alert info" role="status"><span class="mi-alert-icon">i</span><div class="mi-alert-body"><p>已保留上一版识别结果。</p><div class="mi-alert-actions"><button type="button" class="button small" data-mi-action="restore-prev">恢复上一版识别结果</button></div></div></div>';
  html += '<div class="mi-result-head"><h4>逐章识别结果</h4><span class="mi-result-sub">' + active.length + ' 项导入 · ' + (result.segments.length - active.length) + ' 项已排除</span>'
    + '<button type="button" class="text-btn" data-mi-action="undo"' + (state.history.length ? '' : ' disabled') + '>撤销上一步</button></div>';
  html += '<ol class="mi-seg-list">' + result.segments.map((seg, index) => segmentCardHtml(seg, index, result.segments, { ...model, planTotal: activePlan(ctx) }, state)).join('') + '</ol>';
  if (result.preface) {
    html += '<div class="mi-preface" data-mi-preface-row><strong>前言（原文第 ' + result.preface.startLine + '–' + result.preface.endLine + ' 行 · ' + result.preface.chars + ' 字）</strong><span>' + escape(result.preface.head) + '</span>'
      + '<select class="mi-select" data-mi-preface aria-label="前言处理"><option value="exclude"' + (state.prefaceMode === 'exclude' ? ' selected' : '') + '>不导入</option><option value="merge"' + (state.prefaceMode === 'merge' ? ' selected' : '') + '>并入第 1 章开头</option></select></div>';
  }
  html += rawPreviewHtml(result, model, state);
  html += '<div class="mi-rejudge"><label for="mi-rejudge-input">让 AI 重新判断</label><div class="mi-rejudge-row"><input id="mi-rejudge-input" class="mi-input" data-mi-rejudge-input placeholder="可写一句说明，如「第 1 行不是标题，请把前两行作为前言」" value="' + escape(state.rejudgeText) + '"><button type="button" class="button" data-mi-action="rejudge">让 AI 重新判断</button></div>';
  if (state.rejudgeConfirm) html += '<div class="mi-confirm" data-mi-confirm="rejudge" role="alertdialog" aria-label="确认重新判断"><p>重新判断会覆盖你当前的手动调整（上一版会在完成后保留，可恢复）。</p><div class="mi-confirm-actions"><button type="button" class="button primary" data-mi-action="confirm-rejudge">覆盖并重新判断</button><button type="button" class="button secondary" data-mi-action="cancel-rejudge">取消</button></div></div>';
  html += '</div></div>';
  return html;
}

function aiSectionHtml(state, ctx) {
  if (ctx.kind !== 'manuscript' || ctx.usage !== 'continuation') return '';
  const tooLong = utf8Bytes(state.content) > MAX_MATERIAL_BYTES;
  if (!state.content.trim() || state.fileBusy || tooLong) return '';
  if (state.aiState === 'running') return '<div data-mi-ai>' + aiTaskHtml(state, ctx) + '</div>';
  if (state.aiState === 'failed') return '<div data-mi-ai>' + aiFailedHtml(state) + '</div>';
  if (state.aiState === 'done' && state.aiResult) return '<div data-mi-ai>' + resultHtml(state, ctx, computeMaterialSplitModel(state, ctx)) + '</div>';
  const note = state.contentChangedAfterAi ? '<p class="mi-hint mi-cta-note">内容已变化，需要重新让 AI 识别章节。</p>' : '';
  return '<div data-mi-ai><div class="mi-cta"><div class="mi-cta-copy"><strong>让 AI 判断章节标题与切分点</strong><p>识别后可逐项调整。</p>' + note + '</div><div class="mi-cta-actions"><button type="button" class="button primary" data-mi-action="run-ai">让 AI 识别章节</button></div></div></div>';
}

export function materialIntakeHtml(state, ctx) {
  let html = '';
  if (ctx.kind !== 'manuscript') {
    html += textareaHtml(state, ctx);
    html += statsHtml(state);
    html += clearConfirmHtml(state);
    return html + (state.error ? '<p class="mi-error" role="alert" data-mi-error>' + escape(state.error) + '</p>' : '');
  }
  if (state.intake === 'choose') {
    html += '<div class="mi-choose"><button type="button" class="mi-intake-card" data-mi-intake="file"><span class="mi-intake-icon">TXT</span><span class="mi-intake-copy"><strong>导入 TXT 文件</strong><span>从电脑选择 .txt 文件，自动识别 UTF-8 / UTF-16 / GBK 编码</span></span><span class="mi-intake-arrow" aria-hidden="true">→</span></button>'
      + '<button type="button" class="mi-intake-card" data-mi-intake="input"><span class="mi-intake-icon">文</span><span class="mi-intake-copy"><strong>直接输入文本</strong><span>在输入框里输入正文，再让 AI 判断章节标题与切分点</span></span><span class="mi-intake-arrow" aria-hidden="true">→</span></button></div>';
    if (state.content.trim()) {
      html += '<div class="mi-alert info" role="status"><span class="mi-alert-icon">i</span><div class="mi-alert-body"><p>当前已有 ' + materialChars(state.content) + ' 字内容' + (state.aiResult ? '（含 AI 识别结果）' : '') + '。换方式不会丢：选择任一方式继续即可保留；清空内容前会再次确认。</p><div class="mi-alert-actions"><button type="button" class="text-btn mi-danger" data-mi-action="request-clear">清空当前内容</button></div></div></div>';
      html += clearConfirmHtml(state);
    }
  } else {
    const current = state.intake === 'file' ? '导入 TXT 文件' : '直接输入文本';
    html += '<div class="mi-provide-head"><span class="mi-provide-current" data-mi-current>当前：<strong>' + current + '</strong></span><button type="button" class="text-btn" data-mi-action="change-intake">换一种方式</button></div>';
    html += state.intake === 'file' ? fileSectionHtml(state, ctx) : inputSectionHtml(state, ctx);
    if (!(state.intake === 'file' && state.fileBusy && !state.content.trim())) html += statsHtml(state);
    html += aiSectionHtml(state, ctx);
  }
  if (state.error) html += '<p class="mi-error" role="alert" data-mi-error>' + escape(state.error) + '</p>';
  return html;
}

export function materialStatsHtml(state) { return statsHtml(state); }
