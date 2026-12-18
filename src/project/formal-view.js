import { capabilityPolicy, capabilityState } from '../workspace/capability-policy.js';
import { blockPlaceholder, placeholderNotice, placeholderPlan } from './legacy-placeholder.js';
import { escape, button, badge } from '../shared/ui/dom.js';
import { batchLabels, nextFormalBatch, nextFormalRequest, validateFormalPlan, formalRhythmWarnings, sendingScope, formalProgress, formalChainLabel, formalBatchView, formalPreparationKinds, formalPreparationCallsForCount, formalInput, hasImportedChapters, importedHandoffPending, importedHandoffIssues } from './formal-production.js';
import { materialBrief, resolveMaterialUsage } from './material.js';
import { formalContinuationSummary, formalMaterialBlock, formalWrittenScopeNote } from './material-context.js';
import { formalDisplayText, internalIdNotice } from './formal-copy.js';
import { preparationContent } from './formal-results.js';
import { startPreparationLabel, nextPreparationLabel } from './project-view.js';
import { durationText, relativeTime, elapsedText } from '../assistant/task-model.js';
import { failureAttempts, diagnosticText, errorProbeText } from '../model-access/failures.js';
import { isMigrationProject, isMigrationSourceMode, migrationReadyFor, migrationSourceCostNote, rhythmComparison } from '../book-migration/migration-model.mjs';

export const isFirstPreparation = p => p.phase === 'setup' && p.planVersion === 0 && p.usedCalls === 0 && !p.pendingPlan && !p.preparation;

const continueLabel = '继续筹备', retryLabel = '重试本批';
const resumeAction = stop => stop?.state === 'failed' ? ['production-run', retryLabel] : ['production-chain', continueLabel];
const batchRange = (batch) => batch?.start === undefined ? '' : '第 ' + (batch.start + 1) + '–' + batch.end + ' 章';
const contentTabs = formalPreparationKinds;
function stoppedKind(book, ui) {
  const stop = ui.running ? null : book.production.preparation;
  return stop && ['failed', 'paused', 'blocked'].includes(stop.state) && contentTabs.includes(stop.kind) ? stop.kind : '';
}
function selectedContentKind(book, ui) {
  if (contentTabs.includes(ui.resultTab)) return ui.resultTab;
  if (ui.running) return ui.batch?.kind && contentTabs.includes(ui.batch.kind) ? ui.batch.kind : nextFormalBatch(book)?.kind ?? 'story';
  const stopKind = stoppedKind(book, ui);
  if (stopKind) return stopKind;
  const { pendingPlan: pending, plan } = book.production;
  const has = kind => kind === 'segments' ? Boolean(pending?.segments || pending?.segmentDraft?.length || plan?.segments)
    : kind === 'outlines' ? Boolean(pending?.outlines?.length || plan?.outlines?.length)
      : Boolean(pending?.[kind] || plan?.[kind]);
  return contentTabs.find(has) ?? 'story';
}
function liveProcessHtml(book, ui, kind) {
  const { done, total } = formalProgress(book);
  const liveBatch = ui.batch ?? nextFormalBatch(book);
  const stage = ui.stage || ui.task?.phase?.split(' · ').at(-1) || '正在调用模型';
  const startedAt = ui.batchStartedAt || ui.task?.lastAt || new Date().toISOString();
  const elapsed = Date.now() - Date.parse(startedAt);
  const phase = String(ui.task?.phase ?? '');
  const waiting = phase.includes('自动重试') ? '响应无法读取，正在同线路自动重试（已计入调用）'
    : phase.includes('按校验错误') ? '模型输出未通过校验，正在让模型按校验错误修正本次输出（已计入调用）' : '';
  const currentStep = stage.includes('解析') ? 1 : stage.includes('写入') ? 2 : 0;
  const steps = ['正在调用模型', '解析校验中', '写入候选'].map((label, index) =>
    '<li class="prep-step' + (index < currentStep ? ' is-done' : index === currentStep ? ' is-current' : '') + '">' + label + '</li>').join('<span class="prep-step-arrow" aria-hidden="true">→</span>');
  return '<div class="prep-live prep-live-reader" data-prep-live data-prep-kind="' + escape(kind) + '" data-prep-started="' + escape(startedAt) + '" role="group" aria-label="当前筹备批次">'
    + '<div class="prep-live-head"><strong class="prep-live-batch">第 ' + (done + 1) + '/' + total + ' 批 · ' + escape(batchLabels[kind] ?? kind)
    + (batchRange(liveBatch) ? ' · ' + escape(batchRange(liveBatch)) : '') + '</strong>'
    + '<span class="prep-live-stage">' + escape(stage) + '</span>'
    + '<span class="prep-live-elapsed">本批已用 <time data-prep-elapsed="' + escape(startedAt) + '">' + escape(elapsedText(startedAt)) + '</time></span></div>'
    + (waiting ? '<p class="prep-live-wait">' + escape(waiting) + '</p>' : '')
    + '<ol class="prep-live-steps" aria-label="执行阶段">' + steps + '</ol>'
    + '<span class="prep-live-done">已完成 ' + done + '/' + total + ' 批 · 调用：' + book.production.usedCalls + '/' + book.production.callLimit + '</span>'
    + '<p class="prep-live-hint" data-prep-live-hint' + (elapsed >= 60000 ? '' : ' hidden') + '>通常每批需要 1–3 分钟，模型正在生成这一批，请耐心等待；也可以先到「筹备进度」暂停。</p>'
    + '</div>';
}
function contentReader(book, ui, { display, action, view, released, batch, stop, spent }) {
  const p = book.production;
  const liveKind = ui.running ? (ui.batch?.kind && contentTabs.includes(ui.batch.kind) ? ui.batch.kind : nextFormalBatch(book)?.kind ?? null) : null;
  const liveStartedAt = ui.batchStartedAt || ui.task?.lastAt || new Date().toISOString();
  const selectedKind = selectedContentKind(book, ui);
  const stageByKind = new Map(view.stages.map(stage => [stage.kind, stage]));
  const tabs = contentTabs.map(kind => {
    const stage = stageByKind.get(kind);
    const state = stage?.state ?? 'pending';
    const selected = kind === selectedKind;
    let note = '';
    if (state === 'running') note = '进行中 · 本批已用 <time data-tab-elapsed="' + escape(liveStartedAt) + '">' + escape(elapsedText(liveStartedAt)) + '</time>';
    else if (state === 'done') note = '已完成';
    else if (state === 'skipped') note = '已跳过';
    else if (state === 'pending' && stage?.done) note = '已生成 ' + stage.done + '/' + stage.total + ' 批';
    else note = escape(batchStateText[state] ?? '未开始');
    return '<button type="button" role="tab" class="prep-tab' + (selected ? ' is-current' : '') + '" id="prep-tab-' + kind + '" aria-controls="prep-content-' + kind + '" aria-selected="' + (selected ? 'true' : 'false') + '" data-action="prep-result-tab" data-value="' + kind + '" data-state="' + escape(state) + '">'
      + '<span class="prep-tab-name"><span class="batch-mark" aria-hidden="true">' + (batchMarks[state] ?? '○') + '</span>' + escape(batchLabels[kind] ?? kind) + '</span>'
      + '<span class="prep-tab-note">' + note + '</span></button>';
  }).join('');
  const info = preparationContent(book, display, selectedKind);
  const stage = stageByKind.get(selectedKind);
  const selectedStop = stop && stop.kind && stop.kind === selectedKind ? stop : null;
  const generalStop = stop && !contentTabs.includes(stop.kind) ? stop : null;
  const isLive = ui.running && selectedKind === liveKind;
  const sourceLabel = info.hasContent ? (info.candidate ? '候选 · 待发布' : '已发布计划 v' + p.planVersion + (p.pendingPlan ? ' · 候选未更新' : '')) : '';
  let body = '';
  if (generalStop) {
    const buttons = action('production-restart', '按当前资料重建候选', 'primary');
    body += '<div class="prep-result-stop" role="status"><strong>收尾校验未通过</strong>'
      + '<p>' + escape(formalDisplayText(book)(generalStop.reason || '候选已保存，但整套计划未通过收尾校验。')) + '</p>'
      + '<p>六项候选都还在本地；可按当前资料重建候选后再发布。</p>'
      + (buttons ? '<div class="prep-stop-actions">' + buttons + '</div>' : '') + '</div>';
  }
  if (isLive) body += liveProcessHtml(book, ui, selectedKind);
  if (info.hasContent) {
    body += '<div class="prep-content-head"><strong>' + escape(batchLabels[selectedKind] ?? selectedKind) + '</strong>'
      + (sourceLabel ? badge(sourceLabel, info.candidate ? '' : 'is-accepted') : '')
      + '<span class="prep-content-summary">' + escape(info.summary) + '</span></div>';
    if (info.partial) body += '<p class="prep-partial-note">当前批次还没全部完成，下面是已经保存的叙事段。</p>';
    body += '<div class="prep-content-body">' + info.content + '</div>';
  } else if (!isLive) {
    body += '<p class="empty">' + (selectedStop ? '这一批还没有保存内容。' : '这一批还没开始，完成后会立即出现在这里。') + '</p>';
  }
  if (selectedStop) {
    const buttons = selectedStop.state === 'failed'
      ? action('production-run', retryLabel, 'primary') + action('production-chain', continueLabel, 'toolbar')
      : action('production-chain', continueLabel, 'primary');
    body += '<div class="prep-result-stop" role="status"><strong>' + escape(batchStateText[selectedStop.state] ?? '已停止') + '</strong>'
      + '<p>' + escape(formalDisplayText(book)(selectedStop.reason || '这一批没有完成。')) + '</p>'
      + (buttons ? '<div class="prep-stop-actions">' + buttons + '</div>' : '') + '</div>';
  }
  const primary = released ? button('前往正文', 'navigate', { value: 'write', style: 'primary' })
    : !ui.running && (!batch || spent) ? action('production-release', '发布并放行', 'primary') : '';
  return '<div class="prep-reader" data-selected="' + selectedKind + '">'
    + '<div class="prep-tabs" role="tablist" aria-label="筹备内容类型">' + tabs + '</div>'
    + '<section class="prep-content" id="prep-content-' + selectedKind + '" role="tabpanel" aria-labelledby="prep-tab-' + selectedKind + '" data-kind="' + selectedKind + '" data-state="' + escape(stage?.state ?? 'pending') + '">' + body + '</section>'
    + (primary ? '<div class="prep-footer">' + primary + '</div>' : '')
    + '</div>';
}

function failureAttemptList(diagnostic) {
  const attempts = failureAttempts(diagnostic);
  if (!attempts.length) return '';
  return '<ul class="failure-attempts" aria-label="模型尝试">' + attempts.map((attempt) =>
    '<li data-attempt="' + attempt.role + '"><strong>' + escape(attempt.roleLabel) + '</strong>'
    + '<span class="failure-attempt-line">' + escape(attempt.line) + '</span>'
    + '<span class="failure-attempt-code">→ ' + escape(attempt.code) + '</span>'
    + (attempt.message ? '<span class="failure-attempt-reason">' + escape(attempt.message) + '</span>' : '') + '</li>').join('') + '</ul>';
}

function importedHandoffPanel(book, action, released) {
  if (!released || !hasImportedChapters(book)) return '';
  const imported = book.chapters.filter((chapter) => chapter.imported?.locked === true);
  const pending = importedHandoffPending(book);
  const issues = importedHandoffIssues(book);
  const record = book.production.importedHandoff;
  const doneCount = imported.filter((chapter) => chapter.confirmedHandoff?.revision === chapter.version).length;
  const total = imported.length;
  const callLimit = record?.callLimit ?? pending.length * 2;
  const perChapterLimit = record?.perChapterLimit ?? 2;
  const usedCalls = record?.usedCalls ?? 0;
  const status = record ? ({ running: '正在提取', paused: '已暂停', failed: '提取未完成', done: '提取完成', closed: '已结束' }[record.state] ?? record.state) : '';
  const progress = pending.length
    ? '已提取 ' + doneCount + '/' + total + ' 章 · 待提取 ' + pending.length + ' 章 · 本次预算最多 ' + callLimit + ' 次（每章最多 ' + perChapterLimit + ' 次' + (record ? '，已用 ' + usedCalls + ' 次' : '') + '）'
    : '已提取 ' + doneCount + '/' + total + ' 章' + (record ? ' · 调用 ' + usedCalls + '/' + callLimit + ' 次' : '');
  const issueText = issues.length
    ? '有 ' + issues.length + ' 项必需交接待作者核对：' + issues.slice(0, 3).map((issue) => issue.category + (issue.status === 'unknown' ? '（证据不足）' : issue.status === 'missing' ? '（缺失）' : '（与计划不同）')).join('、') + (issues.length > 3 ? ' 等' : '')
    : pending.length === 0 && total > 0 ? '已导入前 ' + total + ' 章的事实与交接提取完成，可从第 ' + (total + 1) + ' 章续写。' : '';
  const button = action('production-import-handoff', pending.length ? '提取已导入正文事实' : '已导入正文事实已提取');
  return '<section class="imported-handoff-panel" aria-label="已导入正文事实提取"><p><strong>已导入正文事实与交接</strong>' + (status ? ' · ' + escape(status) : '') + '</p>'
    + '<p class="prep-note" data-imported-handoff-progress>' + escape(progress + (record?.reason ? ' · ' + record.reason : '')) + '</p>'
    + (issueText ? '<p class="prep-note" data-imported-handoff-issues>' + escape(issueText) + '</p>' : '')
    + (button ? '<div class="prep-footer">' + button + '</div>' : '') + '</section>';
}

function preparationCard(book, ui, batch, errors, action, warnings, released) {
  const p = book.production, stop = ui.running || released ? null : p.preparation;
  const task = ui.task?.label === formalChainLabel ? ui.task : null;
  const { done, total, remaining } = formalProgress(book);
  const current = stop?.kind ? stop : batch;
  const liveBatch = ui.running ? (ui.batch ?? batch) : null;
  const liveStage = ui.running ? (ui.stage || task?.phase?.split(' · ').at(-1) || '正在调用模型') : '';
  const liveStartedAt = ui.batchStartedAt || task?.lastAt || new Date().toISOString();
  const liveElapsed = Date.now() - Date.parse(liveStartedAt);
  const live = ui.running && liveBatch
    ? '<div class="prep-live" data-prep-live data-prep-started="' + escape(liveStartedAt) + '" role="group" aria-label="当前筹备批次">'
      + '<div class="prep-live-head"><strong class="prep-live-batch">第 ' + (done + 1) + '/' + total + ' 批 · ' + escape(batchLabels[liveBatch.kind] ?? '收尾')
      + (batchRange(liveBatch) ? ' · ' + escape(batchRange(liveBatch)) : '') + '</strong>'
      + (liveStage ? '<span class="prep-live-stage">' + escape(liveStage) + '</span>' : '')
      + '<span class="prep-live-elapsed">本批已用 <time data-prep-elapsed="' + escape(liveStartedAt) + '">' + escape(elapsedText(liveStartedAt)) + '</time></span></div>'
      + '<span class="prep-live-done">已完成 ' + done + '/' + total + ' 批</span>'
      + '<p class="prep-live-hint" data-prep-live-hint' + (liveElapsed >= 60000 ? '' : ' hidden') + '>通常每批需要 1–3 分钟，模型正在生成这一批，请耐心等待；也可以先暂停准备。</p>'
      + '</div>'
    : '';
  const runningStatus = '第 ' + (done + 1) + '/' + total + ' 批' + (liveBatch ? ' · ' + (batchLabels[liveBatch.kind] ?? '收尾') : '') + (liveStage ? ' · ' + liveStage : '');
  const position = current ? '第 ' + (stop?.index ?? done + 1) + '/' + total + ' 批 · ' + batchLabels[current.kind] : '';
  const status = released ? '已放行' : ui.running ? runningStatus : !batch ? '筹备完成，待放行'
    : isFirstPreparation(p) ? '尚未启动筹备' : stop?.state === 'failed' ? '等待重试' : stop?.state === 'paused' ? '等待继续' : stop?.state === 'blocked' ? '筹备未完成' : position + ' · 待筹备';
  const samples = (task?.steps ?? []).filter(step => step.status === 'ok' && step.startedAt)
    .map(step => Date.parse(step.at) - Date.parse(step.startedAt)).filter(ms => Number.isFinite(ms) && ms >= 0);
  // 放行后不会再调用，剩余时间无从谈起；只留调用计数，别和「无剩余」自相矛盾。
  const eta = released || !batch || stop?.state === 'failed' ? '' : !ui.running ? ' · 预计剩余：跑完两批再估算' : samples.length < 2 ? ' · 预计剩余：估算中'
    : ' · 预计剩余：约 ' + durationText(new Date(0).toISOString(), new Date(samples.reduce((a, b) => a + b, 0) / samples.length * remaining).toISOString());
  const spent = Boolean(batch && p.usedCalls >= p.callLimit && !ui.running);
  const restart = action('production-restart', '按当前资料重建候选');
  const primary = ui.running ? action('production-pause', '暂停准备', 'primary')
    : released || !batch || spent ? ''
      : action(...(isFirstPreparation(p) ? ['production-chain', startPreparationLabel] : resumeAction(stop)), 'primary');
  const rebuild = restart && !spent;
  const blockers = ui.running || released ? [] : errors.filter(e => !batch || spent || e.includes('依据已变化') || e.startsWith(internalIdNotice));
  const reason = !ui.running && !released && (spent ? '调用上限已用尽，不能继续筹备。' : stop?.state === 'failed' ? stop.reason : '');
  const next = spent ? '请核对已有候选；当前调用额度无法补齐后续批次。' : rebuild ? '在「筹备方式」里选择「按当前资料重建候选」。'
    : blockers.length ? '补齐下列缺项后再发布。' : '';
  const block = [...new Set([reason, ...blockers].filter(Boolean))];
  const errorCode = stop ? (stop.diagnostic?.code || stop.transportHint || stop.failureCode || '') : '';
  const probe = stop ? errorProbeText(stop) : '';
  const diagnosticPanel = stop && errorCode && ['failed', 'blocked'].includes(stop.state)
    ? '<div class="failure-meta"><span class="failure-code">错误码：' + escape(errorCode) + '</span>' +
      button('复制诊断', 'copy-failure-diagnostic', { value: 'preparation', style: 'ghost' }) + '</div>' +
      (stop.diagnostic?.fallbackNotice ? '<p class="failure-fallback" aria-label="降级提示">' + escape(stop.diagnostic.fallbackNotice) + '</p>' : '') +
      failureAttemptList(stop.diagnostic) +
      (probe ? '<details class="failure-probe" data-error-probe><summary>真实错误探针</summary><pre>' + escape(probe) + '</pre></details>' : '') +
      (stop.diagnostic ? '<details class="failure-diagnostic"><summary>查看诊断详情</summary><pre>' + escape(diagnosticText(stop.diagnostic)) + '</pre></details>' : '')
    : '';
  const materialLine = (() => {
    if (!book.material) return '';
    const brief = materialBrief(book.material, { formal: true });
    const importedCount = book.chapters.filter((chapter) => chapter.imported?.locked === true).length;
    const continuation = resolveMaterialUsage(book.material, true) === 'continuation';
    let coverageNote;
    if (continuation) coverageNote = formalWrittenScopeNote(book);
    else {
      let block = null;
      try { block = batch ? formalInput(book, batch).authorMaterial : formalMaterialBlock(book, { kind: 'story' }); }
      catch { block = formalMaterialBlock(book, { kind: 'story' }); }
      coverageNote = block?.note ?? '按批次字段说明发送';
    }
    const scopeLabel = batch ? '下一批' : (isFirstPreparation(book.production) ? '首批' : '素材发送范围');
    return '<p class="prep-note" data-material-coverage>开书素材：' + escape(brief.kindLabel + (brief.usage ? ' · ' + brief.usageLabel : '') + ' · ' + brief.chars + ' 字 · ' + brief.bytes + ' 字节' + (brief.sectionCount ? ' · ' + brief.sectionCount + ' ' + brief.unit : '') + (importedCount ? ' · 已导入前 ' + importedCount + ' 章' : '') + (brief.summaryChars ? ' · 摘要 ' + brief.summaryChars + ' 字' : '')) + '。' + escape(scopeLabel + '发送范围：' + coverageNote) + '</p>'
      + '<p class="prep-note" data-material-check>' + (continuation
        ? '含已导入正文：前 ' + importedCount + ' 章为作者原稿并受保护，不会由 AI 重写；发布后需提取其事实与交接，且无必需交接待核对，才可从后续章节续写。'
        : '含作者自备开书素材：模型分批只收到摘要与节选，未做全书 AI 忠实度校验；发布前请对照原文人工核对候选。') + '</p>';
  })();
  const routeLabel = ui.routes?.prepare || '';
  const routeHint = routeLabel && (batch || ui.running)
    ? '<p class="prep-route" data-prep-route="prepare">本批模型线路：<strong>' + escape(routeLabel) + '</strong>（大纲规划岗位，可在「模型线路」按岗位切换）</p>'
    : '';
  const secondary = ui.running || released ? '' : (stop?.state === 'failed' && !spent ? action('production-chain', continueLabel) : action('production-run', nextPreparationLabel)) + restart;
  // 一句结论：当前状态 + 下一步该做什么。
  const imported = hasImportedChapters(book);
  const manualRelease = imported || Boolean(book.material && resolveMaterialUsage(book.material, true) === 'continuation');
  const importedPending = imported ? importedHandoffPending(book).length : 0;
  const tail = released
    ? (imported && importedPending ? '计划已发布；请先提取已导入正文的事实与交接，再从后续章节续写。' : '六项资料已发布，正文可以开始写。')
    : ui.running ? (manualRelease ? '正在逐批生成，完成后停在待发布，由你核对后手动发布。' : '正在逐批生成，跑完自动放行。')
      : spent ? '调用额度已用尽，不能再补后续批次。'
        : stop?.state === 'failed' ? '这一批没有保存，重试就能接着跑。'
          : stop?.state === 'paused' ? '已停在这一批，继续就接着跑。'
            : stop?.state === 'blocked' ? '整套候选未通过收尾校验，可按当前资料重建候选。'
              : !batch ? (manualRelease ? '六项都到了，到「产出与发布」核对后手动发布。' : '六项都到了，到「产出与发布」核对后发布放行。')
              : isFirstPreparation(p) ? '点「' + startPreparationLabel + '」生成六项基础资料，' + (manualRelease ? '校验通过后停在待发布，由你核对后手动发布。' : '校验通过后自动放行。')
                : position + '，还没开始。';
  const migrationLine = isMigrationProject(book)
    ? (migrationReadyFor(book)
      ? '<p class="prep-note" data-migration-applied>已套用迁书蓝图 · 映射 v' + escape(String(book.migration.confirmedMapping.mappingVersion ?? 1)) + ' · 目标 ' + p.targetCount + ' 章；生成输入只带蓝图约束切片，不带原书原文或禁用词表。</p>'
      : '<p class="prep-note" data-migration-pending>尚未确认迁书新设定与重构映射：请先在「写作准备 → 迁书」完成 ② 蓝图确认与 ③ 新设定确认，再开始筹备。</p>')
    : '';
  return '<p class="prep-summary"><strong class="preparation-state" role="status">' + escape(status) + '</strong>' + escape(tail) + '</p>'
    + migrationLine
    + (isMigrationSourceMode(book) && !released ? '<p class="prep-note mig-cost">' + escape(migrationSourceCostNote(p.targetCount)) + ' 共 ' + formalPreparationCallsForCount(p.targetCount) + ' 批筹备，调用上限 ' + p.callLimit + ' 次。</p>' : '')
    + '<p class="preparation-progress">调用：' + p.usedCalls + '/' + p.callLimit + eta + (stop?.state === 'failed' ? ' · ' + badge('本批未保存') : '') + '</p>'
    + routeHint
    + live
    + diagnosticPanel
    + '<dl class="prep-rows"><div class="prep-row"><dt>计划</dt><dd class="formal-plan-summary">' + (p.plan ? '已发布计划 v' + escape(p.planVersion) : '计划尚未放行') + ' · ' + p.targetCount + ' 章 · ' + p.defaultGoal + ' 字/章</dd></div></dl>'
    + preparationOverview(book, ui, true)
    + (block.length ? '<div class="preparation-blocker"><h3>阻塞项</h3><ul>' + block.map(item => '<li>' + escape(formalDisplayText(book)(item)) + '</li>').join('') + '</ul></div>' : '')
    + (next ? '<p class="prep-hint">' + escape(next) + '</p>' : '')
    + (warnings.length ? '<p class="prep-note">筹备质量提醒 · 不阻断放行</p><ul class="prep-notes" aria-label="筹备质量提醒">' + warnings.map(w => '<li>' + escape(w) + '</li>').join('') + '</ul>' : '')
    + '<p class="prep-note">模型发送范围：' + escape(sendingScope(book, 'prepare', batch)) + '</p>'
    + materialLine
    + importedHandoffPanel(book, action, released)
    + '<p class="prep-note">连续筹备会逐批调用模型，跑完自动放行。' + (batch ? '「' + nextPreparationLabel + '」只执行当前批。' : '') + (stop ? '此前已完成 ' + done + '/' + total + ' 批。' : '') + '</p>'
    + '<div class="prep-footer">' + secondary + primary + '</div>';
}
const batchStateText = { done: '已完成', running: '进行中', failed: '失败', paused: '已暂停', blocked: '已阻塞', skipped: '已跳过', pending: '未开始' };
const batchMarks = { done: '✓', running: '●', failed: '✕', paused: 'Ⅱ', blocked: '!', skipped: '–', pending: '○' };
const stageSummary = (stage) => {
  const current = stage.batches.find(batch => ['running', 'failed', 'paused', 'blocked'].includes(batch.state));
  const where = current ? batchRange(current) : '';
  if (stage.state === 'running') return '进行中' + (where ? ' · ' + where : '');
  if (['failed', 'paused', 'blocked'].includes(stage.state)) return batchStateText[stage.state] + (where ? ' · ' + where : '');
  if (stage.state === 'skipped') return '已跳过 · 旧候选已出段';
  if (stage.state === 'done') return stage.batches.length > 1 ? '已完成 · ' + stage.done + '/' + stage.total + ' 批' : '已完成';
  if (stage.done) return '已完成 ' + stage.done + '/' + stage.total + ' 批';
  return '未开始';
};
function stageDuration(task, kind) {
  const ms = (task?.steps ?? []).filter(step => step.status === 'ok' && step.startedAt && String(step.label).includes(batchLabels[kind]))
    .map(step => Date.parse(step.at) - Date.parse(step.startedAt)).filter(value => Number.isFinite(value) && value >= 0);
  return ms.length ? durationText(new Date(0).toISOString(), new Date(ms.reduce((sum, value) => sum + value, 0)).toISOString()) : '';
}
function failureAction(book, stop, batch) {
  if (batch?.state !== 'failed' || !stop || stop.state !== 'failed' || book.production.usedCalls >= book.production.callLimit) return '';
  return button('重试本批', resumeAction(stop)[0], { style: 'toolbar' });
}
function defaultStage(stages) {
  const active = stages.find(stage => ['failed', 'paused', 'blocked', 'running'].includes(stage.state));
  return active ?? stages[stages.length - 1];
}
function overviewBatchBoard(book, view, task, stop) {
  const copy = formalDisplayText(book);
  const selected = defaultStage(view.stages);
  const reasonOf = (batch) => batch.reason ? '<span class="batch-reason">' + escape(copy(batch.reason)) + '</span>' : '';
  const item = (batch) => {
    const detail = Boolean(batch.reason) || batch.state === 'failed';
    return '<li class="batch-item' + (batch.state === 'running' ? ' is-current' : '') + (detail ? ' has-detail' : '') + '" data-kind="' + escape(batch.kind) + '" data-state="' + escape(batch.state) + '"'
      + (batch.start === undefined ? '' : ' data-start="' + batch.start + '" data-end="' + batch.end + '"') + '>'
      + '<span class="batch-mark" aria-hidden="true">' + (batchMarks[batch.state] ?? '○') + '</span>'
      + '<span class="batch-range">' + escape(batchRange(batch) || '全书') + '</span>'
      + '<span class="batch-state">' + escape(batchStateText[batch.state] ?? batch.state) + '</span>'
      + reasonOf(batch) + failureAction(book, stop, batch) + '</li>';
  };
  const stages = view.stages.map(stage => {
    const duration = stageDuration(task, stage.kind), active = stage.kind === selected.kind;
    return '<label class="batch-stage" data-kind="' + escape(stage.kind) + '" data-value="' + escape(stage.kind) + '" data-state="' + escape(stage.state) + '">'
      + '<input class="batch-radio" type="radio" name="prep-stage" value="' + escape(stage.kind) + '"' + (active ? ' checked' : '') + '>'
      + '<span class="batch-mark" aria-hidden="true">' + (batchMarks[stage.state] ?? '○') + '</span>'
      + '<span class="batch-stage-copy"><strong class="batch-name">' + escape(stage.label) + '</strong><span class="batch-state">' + escape(stageSummary(stage)) + '</span></span>'
      + (duration ? '<span class="batch-time">耗时 ' + escape(duration) + '</span>' : '') + '</label>';
  }).join('');
  const panels = view.stages.map(stage => {
    const duration = stageDuration(task, stage.kind);
    return '<section class="batch-panel" id="batch-panel-' + escape(stage.kind) + '" data-kind="' + escape(stage.kind) + '" data-state="' + escape(stage.state) + '" aria-label="' + escape(stage.label) + '批次明细">'
      + '<div class="batch-panel-head"><span class="batch-mark" aria-hidden="true">' + (batchMarks[stage.state] ?? '○') + '</span>'
      + '<strong class="batch-panel-title">' + escape(stage.label) + '</strong><span class="batch-state">' + escape(stageSummary(stage)) + '</span>'
      + (duration ? '<span class="batch-time">耗时 ' + escape(duration) + '</span>' : '') + '</div>'
      + '<ol class="batch-list">' + stage.batches.map(item).join('') + '</ol></section>';
  }).join('');
  return '<div class="batch-board" data-selected="' + escape(selected.kind) + '">'
    + '<div class="batch-stages" role="group" aria-label="筹备阶段">' + stages + '</div>'
    + '<div class="batch-panels">' + panels + '</div></div>';
}
export function preparationOverview(book, ui, embedded = false) {
  const p = book.production, stop = ui.running ? null : p.preparation;
  const task = ui.task?.label === formalChainLabel ? ui.task : null;
  const view = formalBatchView(book, { running: Boolean(ui.running), batch: ui.batch });
  const { done, total } = view.progress;
  const complete = !ui.running && !stop && view.state === 'done';
  if (!ui.running && !stop && !complete) return '';
  const state = ui.running ? 'running' : stop ? stop.state : complete ? 'done' : view.state;
  const lastAt = stop?.at || task?.lastAt;
  // 已重试成功的批次不再挂旧失败；当前停下批次的原因已由批次卡与阻塞项展示。
  const steps = task?.steps ?? [], completed = new Set(steps.filter(step => step.status === 'ok').map(step => step.label.replace(/ · 没有完成$/u, '')));
  const stopPrefix = stop?.kind ? '第 ' + stop.index + '/' + total + ' 批' : '';
  const failures = new Map();
  for (const step of steps) {
    if (complete || step.status !== 'fail' || !step.detail || step.detail === stop?.reason) continue;
    const label = step.label.replace(/ · 没有完成$/u, '');
    if (completed.has(label) || (stopPrefix && label.startsWith(stopPrefix))) continue;
    if (!failures.has(label)) failures.set(label, new Set());
    failures.get(label).add(step.detail);
  }
  const copy = formalDisplayText(book);
  const reason = [...failures].map(([label, reasons]) => '<p><strong>' + escape(label) + '</strong>：' + escape(copy([...reasons].join('；'))) + '</p>').join('');
  const shortcut = stop?.kind && ['paused', 'failed'].includes(stop.state) && p.usedCalls < p.callLimit ? resumeAction(stop) : null;
  const position = stop ? '第 ' + stop.index + '/' + total + ' 批 · ' + (batchLabels[stop.kind] ?? '收尾') + ' · '
    + ({ failed: '批次失败', paused: '已暂停', blocked: '已阻塞' }[stop.state] ?? '已停止')
    : (complete ? '成功完成 ' : '已完成 ') + (complete ? total : done) + '/' + total + ' 批';
  const stopReason = stop && !view.batches.some(batch => batch.reason) && stop.reason ? '<p class="batch-stop-reason">' + escape(copy(stop.reason)) + '</p>' : '';
  return '<section class="formal-overview" aria-label="正式档筹备进度" data-state="' + escape(state) + '">'
    + '<div class="formal-overview-row"><strong role="status">' + position + '</strong>'
    + (complete && task ? '<span>总耗时 ' + (durationText(task.startedAt, task.endedAt) || '未记录') + '</span>' : '')
    + (lastAt ? '<span>最近活动：<time datetime="' + escape(lastAt) + '" data-task-clock="' + escape(lastAt) + '">' + escape(relativeTime(lastAt, Date.now())) + '</time></span>' : '')
    + (embedded ? '' : button('查看筹备', 'preparation-details', { style: 'toolbar' }))
    + (!embedded && shortcut ? button(shortcut[1], shortcut[0], { style: 'toolbar' }) : '')
    + '</div>' + (stop || complete ? '' : '<progress aria-label="已完成筹备批次" max="' + total + '" value="' + done + '"></progress>')
    + '<div class="formal-batches" aria-label="筹备批次链">' + overviewBatchBoard(book, view, task, stop) + stopReason + '</div>'
    + (reason ? '<div class="formal-overview-failures" aria-label="' + (complete ? '筹备记录' : '失败回看') + '">' + (complete ? '<p class="prep-note">以下是已处理的历史记录，不影响本次放行。</p>' : '') + reason + '</div>' : '') + '</section>';
}

export function formalView(book, ui) {
  const p = book.production, candidate = p.pendingPlan, plan = p.plan;
  const released = ['ready', 'writing'].includes(p.phase);
  const batch = released ? null : nextFormalRequest(book), errors = released ? [] : validateFormalPlan(book);
  const wrapBlocked = !ui.running && p.preparation?.state === 'blocked' && !p.preparation.kind;
  const state = capabilityState(book, null, { activeTask: ui.running, otherTaskRunning: Boolean(ui.otherTaskRunning), hasBatch: Boolean(batch), budgetSpent: p.usedCalls >= p.callLimit, errors,
    showRestart: candidate && (errors.some(e => e.includes('依据已变化') || e.startsWith(internalIdNotice)) || wrapBlocked) });
  const action = (name, label, style = 'toolbar') => {
    const decision = capabilityPolicy(name, state, 'formal');
    return decision.visible ? button(label, name, { style, disabled: !decision.clickable }) : '';
  };
  const display = formalDisplayText(book);
  const warnings = [...formalRhythmWarnings(candidate ?? plan), ...(isMigrationProject(book) ? rhythmComparison(book, candidate ?? plan) : [])];
  const { done, total } = formalProgress(book);
  const stop = ui.running ? null : p.preparation;
  // 索引报进度，卡片报状态与下一步，两处不重复同一句话。
  // 和另外两组同一套语汇：进行到哪、卡在哪、放行了没有。
  const prepNote = released ? '已放行'
    : ui.running ? '已跑 ' + done + '/' + total + ' 批'
      : stop?.state === 'failed' ? '第 ' + stop.index + ' 批失败'
        : stop?.state === 'paused' ? '停在 ' + (stop.index ?? done) + '/' + total + ' 批'
          : stop?.state === 'blocked' ? '停在第 ' + stop.index + ' 批'
            : !batch ? '等放行' : isFirstPreparation(p) ? '没开始' : '已跑 ' + done + '/' + total + ' 批';
  const resultsNote = plan ? '已发布' : candidate ? '候选待放行' : '还没有内容';
  const spent = Boolean(batch && p.usedCalls >= p.callLimit && !ui.running);
  const batchView = formalBatchView(book, { running: Boolean(ui.running), batch: ui.batch });
  return {
    prep: { note: prepNote, todo: !released, html: '<article class="prep-card" id="formal-preparation-card" aria-label="筹备进度" tabindex="-1">'
      + preparationCard(book, ui, batch, errors, action, warnings, released) + '</article>' },
    results: { note: resultsNote, todo: !plan && !candidate, html: '<article class="prep-card prep-card-reader" id="formal-results-card" aria-label="产出与发布">'
      + (blockPlaceholder(placeholderPlan(candidate) || placeholderPlan(plan)) ? '<p role="status">' + placeholderNotice + ' · 本作品含旧筹备桩内容</p>' : '')
      + contentReader(book, ui, { display, action, view: batchView, released, batch, stop, spent }) + '</article>' },
  };
}
