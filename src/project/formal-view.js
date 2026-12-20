import { capabilityPolicy, capabilityState } from '../workspace/capability-policy.js';
import { blockPlaceholder, placeholderNotice, placeholderPlan } from './legacy-placeholder.js';
import { escape, button, badge } from '../shared/ui/dom.js';
import { batchLabels, nextFormalBatch, nextFormalRequest, validateFormalPlan, formalRhythmWarnings, sendingScope, formalProgress, formalChainLabel, formalBatchView, formalPreparationKinds, formalPreparationCallsForCount, formalInput, hasImportedChapters, importedHandoffPending, importedHandoffIssues, formalCanDraft, preparationEditLocked, preparationLockMessage, planUsesOldSettings } from './formal-production.js';
import { materialBrief, resolveMaterialUsage } from './material.js';
import { formalContinuationSummary, formalMaterialBlock, formalWrittenScopeNote } from './material-context.js';
import { formalDisplayText, internalIdNotice } from './formal-copy.js';
import { preparationContent } from './formal-results.js';
import { startPreparationLabel, nextPreparationLabel } from './project-view.js';
import { durationText, relativeTime, elapsedText } from '../assistant/task-model.js';
import { failureAttempts, diagnosticText, errorProbeText } from '../model-access/failures.js';
import { isMigrationProject, isMigrationSourceMode, migrationReadyFor, migrationSourceCostNote, rhythmComparison } from '../book-migration/migration-model.mjs';
import { prepHead, prepPill, prepFact, prepAcc, PREP_CHEV } from './prep-ui.js';
import { RESULT_TABS } from './prep-drawer.js';

export const isFirstPreparation = (p) => p.phase === 'setup' && p.planVersion === 0 && p.usedCalls === 0 && !p.pendingPlan && !p.preparation;

const continueLabel = '继续准备', retryLabel = '重试本批';
const resumeAction = (stop) => stop?.state === 'failed' ? ['production-run', retryLabel] : ['production-chain', continueLabel];
const batchRange = (batch) => batch?.start === undefined ? '' : '第 ' + (batch.start + 1) + '–' + batch.end + ' 章';
const contentTabs = formalPreparationKinds;
const batchStateText = { done: '已完成', running: '生成中', failed: '未完成', paused: '已暂停', blocked: '未能完成', skipped: '已跳过', pending: '未开始' };
const batchMarks = { done: '✓', running: '●', failed: '✕', paused: 'Ⅱ', blocked: '!', skipped: '–', pending: '○' };
const plainStage = (stage) => String(stage ?? '').replace(/正在调用模型/g, 'AI 正在生成').replace(/解析校验中/g, '检查内容').replace(/写入候选/g, '保存结果').replace(/校验中/g, '检查中');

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
  const has = (kind) => kind === 'segments' ? Boolean(pending?.segments || pending?.segmentDraft?.length || plan?.segments)
    : kind === 'outlines' ? Boolean(pending?.outlines?.length || plan?.outlines?.length)
      : Boolean(pending?.[kind] || plan?.[kind]);
  return contentTabs.find(has) ?? 'story';
}

function liveProcessHtml(book, ui, kind) {
  const { done, total } = formalProgress(book);
  const liveBatch = ui.batch ?? nextFormalBatch(book);
  const rawStage = ui.stage || ui.task?.phase?.split(' · ').at(-1) || 'AI 正在生成';
  const stage = plainStage(rawStage);
  const startedAt = ui.batchStartedAt || ui.task?.lastAt || new Date().toISOString();
  const elapsed = Date.now() - Date.parse(startedAt);
  const phase = String(ui.task?.phase ?? '');
  const waiting = phase.includes('自动重试') ? '响应无法读取，正在同线路自动重试（已计入 AI 使用次数）'
    : phase.includes('按校验错误') ? '模型输出未通过检查，正在让模型修正本次输出（已计入 AI 使用次数）' : '';
  const currentStep = /解析|检查/.test(stage) ? 1 : /写入|保存/.test(stage) ? 2 : 0;
  const steps = ['AI 正在生成', '检查内容', '保存结果'].map((label, index) => '<li class="prep-step' + (index < currentStep ? ' is-done' : index === currentStep ? ' is-current' : '') + '">' + label + '</li>').join('<span class="prep-step-arrow" aria-hidden="true">→</span>');
  return '<div class="prep-live prep-live-reader" data-prep-live data-prep-kind="' + escape(kind) + '" data-prep-started="' + escape(startedAt) + '" role="group" aria-label="正在生成的批次">'
    + '<div class="prep-live-head"><strong class="prep-live-batch">第 ' + (done + 1) + '/' + total + ' 批 · ' + escape(batchLabels[kind] ?? kind)
    + (batchRange(liveBatch) ? ' · ' + escape(batchRange(liveBatch)) : '') + '</strong>'
    + '<span class="prep-live-stage">' + escape(stage) + '</span>'
    + '<span class="prep-live-elapsed">本批已用 <time data-prep-elapsed="' + escape(startedAt) + '">' + escape(elapsedText(startedAt)) + '</time></span></div>'
    + (waiting ? '<p class="prep-live-wait">' + escape(waiting) + '</p>' : '')
    + '<ol class="prep-live-steps" aria-label="执行步骤">' + steps + '</ol>'
    + '<span class="prep-live-done">已完成 ' + done + '/' + total + ' 批 · AI 已用 ' + book.production.usedCalls + '/' + book.production.callLimit + ' 次</span>'
    + '<p class="prep-live-hint" data-prep-live-hint' + (elapsed >= 60000 ? '' : ' hidden') + '>通常每批需要 1–3 分钟，模型正在生成这一批，请稍等；也可以先暂停。</p>'
    + '</div>';
}

function contentReader(book, ui, { display, action, view, released, batch, stop, spent, locked }) {
  const p = book.production;
  const liveKind = ui.running ? (ui.batch?.kind && contentTabs.includes(ui.batch.kind) ? ui.batch.kind : nextFormalBatch(book)?.kind ?? null) : null;
  const liveStartedAt = ui.batchStartedAt || ui.task?.lastAt || new Date().toISOString();
  const selectedKind = selectedContentKind(book, ui);
  const stageByKind = new Map(view.stages.map((stage) => [stage.kind, stage]));
  const tabs = contentTabs.map((kind) => {
    const stage = stageByKind.get(kind);
    const state = stage?.state ?? 'pending';
    const selected = kind === selectedKind;
    let note = '';
    if (state === 'running') note = '生成中 · 本批已用 <time data-tab-elapsed="' + escape(liveStartedAt) + '">' + escape(elapsedText(liveStartedAt)) + '</time>';
    else if (state === 'done') note = '已完成';
    else if (state === 'skipped') note = '已跳过';
    else if (state === 'pending' && stage?.done) note = '已生成 ' + stage.done + '/' + stage.total + ' 批';
    else note = escape(batchStateText[state] ?? '未开始');
    return '<button type="button" role="tab" class="prep-tab' + (selected ? ' is-current' : '') + '" id="prep-tab-' + kind + '" aria-controls="prep-content-' + kind + '" aria-selected="' + (selected ? 'true' : 'false') + '" data-action="prep-result-tab" data-value="' + kind + '" data-state="' + escape(state) + '">'
      + '<span class="prep-tab-name"><span class="batch-mark" aria-hidden="true">' + (batchMarks[state] ?? '○') + '</span>' + escape(batchLabels[kind] ?? kind) + '</span>'
      + '<span class="prep-tab-note">' + note + '</span></button>';
  }).join('');
  const info = preparationContent(book, display, selectedKind, { locked });
  const stage = stageByKind.get(selectedKind);
  const selectedStop = stop && stop.kind && stop.kind === selectedKind ? stop : null;
  const generalStop = stop && !contentTabs.includes(stop.kind) ? stop : null;
  const isLive = ui.running && selectedKind === liveKind;
  const sourceLabel = info.hasContent ? (info.candidate ? '当前工作内容' : '写作计划 第 ' + p.planVersion + ' 版' + (p.pendingPlan ? ' · 新内容尚未完成' : '')) : '';
  let body = '';
  if (generalStop) {
    const buttons = action('production-restart', '用当前资料重新生成', 'primary');
    body += '<div class="prep-result-stop" role="status"><strong>最终检查未通过</strong>'
      + '<p>' + escape(formalDisplayText(book)(generalStop.reason || '候选已保存，但整套写作计划未通过最终检查。')) + '</p>'
      + '<p>六类工作内容都还在本地；可以修改后继续，或用当前资料重新生成。</p>'
      + (buttons ? '<div class="prep-stop-actions">' + buttons + '</div>' : '') + '</div>';
  }
  if (isLive) body += liveProcessHtml(book, ui, selectedKind);
  if (info.hasContent) {
    body += '<div class="prep-content-head"><strong>' + escape(batchLabels[selectedKind] ?? selectedKind) + '</strong>'
      + (sourceLabel ? badge(sourceLabel, info.candidate ? '' : 'is-accepted') : '')
      + '<span class="prep-content-summary">' + escape(info.summary) + '</span></div>';
    if (info.partial) body += '<p class="prep-partial-note">当前批次还没全部完成，下面是已经保存的内容。</p>';
    body += '<div class="prep-content-body">' + info.content + '</div>';
  } else if (!isLive) {
    body += '<p class="prep-empty">' + (selectedStop ? '这一批还没有保存内容。' : '这一批还没开始，完成后会立即出现在这里。') + '</p>';
  }
  if (selectedStop) {
    const buttons = selectedStop.state === 'failed'
      ? action('production-run', retryLabel, 'primary') + action('production-chain', continueLabel, 'toolbar')
      : action('production-chain', continueLabel, 'primary');
    body += '<div class="prep-result-stop" role="status"><strong>' + escape(batchStateText[selectedStop.state] ?? '已停止') + '</strong>'
      + '<p>' + escape(formalDisplayText(book)(selectedStop.reason || '这一批没有完成。')) + '</p>'
      + (buttons ? '<div class="prep-stop-actions">' + buttons + '</div>' : '') + '</div>';
  }
  const primary = '';
  return '<div class="prep-reader" data-selected="' + selectedKind + '">'
    + '<div class="prep-tabs" role="tablist" aria-label="内容类型">' + tabs + '</div>'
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
    ? '已提取 ' + doneCount + '/' + total + ' 章 · 待提取 ' + pending.length + ' 章 · 本次最多 ' + callLimit + ' 次（每章最多 ' + perChapterLimit + ' 次' + (record ? '，已用 ' + usedCalls + ' 次' : '') + '）'
    : '已提取 ' + doneCount + '/' + total + ' 章' + (record ? ' · 已用 ' + usedCalls + '/' + callLimit + ' 次' : '');
  const issueText = issues.length
    ? '有 ' + issues.length + ' 项必需交接待作者核对：' + issues.slice(0, 3).map((issue) => issue.category + (issue.status === 'unknown' ? '（证据不足）' : issue.status === 'missing' ? '（缺失）' : '（与计划不同）')).join('、') + (issues.length > 3 ? ' 等' : '')
    : pending.length === 0 && total > 0 ? '已导入前 ' + total + ' 章的事实与交接提取完成，可从第 ' + (total + 1) + ' 章续写。' : '';
  const buttonHtml = action('production-import-handoff', pending.length ? '提取已导入正文事实' : '已导入正文事实已提取');
  return '<section class="imported-handoff-panel prep-card" aria-label="已导入正文事实提取"><p class="prep-card-title-line"><strong>已导入正文事实与交接</strong>' + (status ? ' · ' + escape(status) : '') + '</p>'
    + '<p class="prep-note" data-imported-handoff-progress>' + escape(progress + (record?.reason ? ' · ' + record.reason : '')) + '</p>'
    + (issueText ? '<p class="prep-note" data-imported-handoff-issues>' + escape(issueText) + '</p>' : '')
    + (buttonHtml ? '<div class="prep-footer">' + buttonHtml + '</div>' : '') + '</section>';
}

function preparationCard(book, ui, batch, errors, action, warnings, released) {
  const p = book.production, stop = ui.running || released ? null : p.preparation;
  const locked = Boolean(ui.editLocked || ui.running || preparationEditLocked(book));
  const task = ui.task?.label === formalChainLabel ? ui.task : null;
  const { done, total, remaining } = formalProgress(book);
  const current = stop?.kind ? stop : batch;
  const liveBatch = ui.running ? (ui.batch ?? batch) : null;
  const liveStage = ui.running ? plainStage(ui.stage || task?.phase?.split(' · ').at(-1) || 'AI 正在生成') : '';
  const liveStartedAt = ui.batchStartedAt || task?.lastAt || new Date().toISOString();
  const liveElapsed = Date.now() - Date.parse(liveStartedAt);
  const position = current ? '第 ' + (stop?.index ?? done + 1) + '/' + total + ' 批 · ' + (batchLabels[current.kind] ?? '') : '';
  const live = ui.running && liveBatch
    ? '<div class="prep-live" data-prep-live data-prep-started="' + escape(liveStartedAt) + '" role="group" aria-label="正在生成的批次">'
      + '<div class="prep-live-head"><strong class="prep-live-batch">第 ' + (done + 1) + '/' + total + ' 批 · ' + escape(batchLabels[liveBatch.kind] ?? '') + (batchRange(liveBatch) ? ' · ' + escape(batchRange(liveBatch)) : '') + '</strong>'
      + (liveStage ? '<span class="prep-live-stage">' + escape(liveStage) + '</span>' : '')
      + '<span class="prep-live-elapsed">本批已用 <time data-prep-elapsed="' + escape(liveStartedAt) + '">' + escape(elapsedText(liveStartedAt)) + '</time></span></div>'
      + '<span class="prep-live-done">已完成 ' + done + '/' + total + ' 批</span>'
      + '<p class="prep-live-hint" data-prep-live-hint' + (liveElapsed >= 60000 ? '' : ' hidden') + '>通常每批需要 1–3 分钟，模型正在生成这一批，请稍等；也可以先暂停。</p>'
      + '</div>'
    : '';
  const runningStatus = '生成中 · 第 ' + (done + 1) + '/' + total + ' 批' + (liveBatch ? ' · ' + (batchLabels[liveBatch.kind] ?? '') : '') + (liveStage ? ' · ' + liveStage : '');
  const status = released ? '准备完成' : ui.running ? runningStatus : !batch ? (p.pendingPlan || p.plan ? '已保存工作内容' : '尚未开始')
    : isFirstPreparation(p) ? '尚未开始' : stop?.state === 'failed' ? '等待重试' : stop?.state === 'paused' ? '已暂停' : stop?.state === 'blocked' ? '未能完成' : position + ' · 等待生成';
  const samples = (task?.steps ?? []).filter((step) => step.status === 'ok' && step.startedAt)
    .map((step) => Date.parse(step.at) - Date.parse(step.startedAt)).filter((ms) => Number.isFinite(ms) && ms >= 0);
  const eta = released || !batch || stop?.state === 'failed' ? '' : !ui.running ? ' · 预计剩余：跑完两批再估算' : samples.length < 2 ? ' · 预计剩余：估算中'
    : ' · 预计剩余：约 ' + durationText(new Date(0).toISOString(), new Date(samples.reduce((a, b) => a + b, 0) / samples.length * remaining).toISOString());
  const spent = Boolean(batch && p.usedCalls >= p.callLimit && !ui.running);
  const restart = action('production-restart', '用当前资料重新生成');
  const primary = ui.running ? action('production-pause', '暂停生成', 'primary')
    : released || !batch || spent ? ''
      : action(...(isFirstPreparation(p) ? ['production-chain', startPreparationLabel] : resumeAction(stop)), 'primary');
  const rebuild = restart && !spent;
  const blockers = ui.running || released ? [] : errors.filter((e) => !batch || spent || e.includes('依据已变化') || e.startsWith(internalIdNotice));
  const reason = !ui.running && !released && (spent ? 'AI 生成次数已用完，不能继续生成。' : stop?.state === 'failed' ? stop.reason : '');
  const next = spent ? '请先核对已生成的内容；当前次数用完，无法补齐后续批次。' : rebuild ? '在「生成选项」里选择「用当前资料重新生成」。'
    : blockers.length ? '补齐下面的内容后再继续。' : '';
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
      let blockInput = null;
      try { blockInput = batch ? formalInput(book, batch).authorMaterial : formalMaterialBlock(book, { kind: 'story' }); }
      catch { blockInput = formalMaterialBlock(book, { kind: 'story' }); }
      coverageNote = blockInput?.note ?? '按批次字段说明发送';
    }
    const scopeLabel = batch ? '下一批' : (isFirstPreparation(book.production) ? '首批' : '素材发送范围');
    return '<p class="prep-note" data-material-coverage>作品素材：' + escape(brief.kindLabel + (brief.usage ? ' · ' + brief.usageLabel : '') + ' · ' + brief.chars + ' 字 · ' + brief.bytes + ' 字节' + (brief.sectionCount ? ' · ' + brief.sectionCount + ' ' + brief.unit : '') + (importedCount ? ' · 已导入前 ' + importedCount + ' 章' : '') + (brief.summaryChars ? ' · 摘要 ' + brief.summaryChars + ' 字' : '')) + '。' + escape(scopeLabel + '发送范围：' + coverageNote) + '</p>'
      + '<p class="prep-note" data-material-check>' + (continuation
        ? '含已导入正文：前 ' + importedCount + ' 章为作者原稿并受保护，不会由 AI 重写；应用写作计划后需提取其事实与交接，且无必需交接待核对，才可从后续章节续写。'
        : '含作者自备作品素材：模型分批只收到摘要与节选，未做全书 AI 忠实度校验；应用前请对照原文人工核对内容。') + '</p>';
  })();
  const routeLabel = ui.routes?.prepare || '';
  const routeHint = routeLabel && (batch || ui.running)
    ? '<p class="prep-route" data-prep-route="prepare">本批模型：<strong>' + escape(routeLabel) + '</strong>（大纲规划岗位，可在「模型设置」按岗位切换）</p>'
    : '';
  const secondary = ui.running ? '' : released ? restart : (stop?.state === 'failed' && !spent ? action('production-chain', continueLabel) : action('production-run', nextPreparationLabel)) + restart;
  const imported = hasImportedChapters(book);
  const manualRelease = imported || Boolean(book.material && resolveMaterialUsage(book.material, true) === 'continuation');
  const importedPending = imported ? importedHandoffPending(book).length : 0;
  const tail = released
    ? (imported && importedPending ? '写作计划已生成并应用；请先提取已导入正文的事实与交接，再从后续章节续写。' : '准备完成，可以开始写正文。')
    : ui.running ? '正在逐批生成，每批完成即保存；全部齐备并通过校验后自动应用。'
      : spent ? 'AI 生成次数已用完，不能再补后续批次。'
        : stop?.state === 'failed' ? '这一批没有保存，重试就能接着跑。'
          : stop?.state === 'paused' ? '已停在这一批，继续就接着跑。'
            : stop?.state === 'blocked' ? '整套内容未通过最终检查，可以修改或重新生成。'
              : !batch ? '六类内容已齐备，但还没有通过校验；请先处理下面的提示。'
                : isFirstPreparation(p) ? '点「' + startPreparationLabel + '」生成六类基础内容，检查通过后自动应用，可开始写正文。'
                  : position + '，还没有开始。';
  const migrationLine = isMigrationProject(book)
    ? (migrationReadyFor(book)
      ? '<p class="prep-note" data-migration-applied>已按旧书结构设置 · 新书设定 第 ' + escape(String(book.migration.confirmedMapping.mappingVersion ?? 1)) + ' 版 · 共 ' + p.targetCount + ' 章；生成时只参考整理后的旧书结构要点，不带旧书原文或不想保留的旧书内容。</p>' + (planUsesOldSettings(book) ? '<p class="prep-note" data-migration-settings-stale role="status">新书设定已更新；当前写作计划与已生成内容仍基于旧设定，未自动改写；重新生成筹备后会使用新设定。</p>' : '')
      : '<p class="prep-note" data-migration-pending>还没有确认新书设定：请先在「写作准备 → 参考旧书写新书」完成 ② 分析旧书和 ③ 新书设定，再开始准备。</p>')
    : '';
  const planFacts = '<div class="prep-facts prep-facts-3">'
    + prepFact('写作计划', '<span class="formal-plan-summary">' + (p.plan ? '写作计划 第 ' + escape(p.planVersion) + ' 版' : '尚未应用') + '</span> · ' + escape(p.targetCount) + ' 章 · ' + escape(p.defaultGoal) + ' 字/章')
    + prepFact('生成进度', escape(done) + ' / ' + escape(total) + ' 批已完成')
    + (isMigrationProject(book) ? prepFact('参考旧书', '结构 第 ' + escape(book.migration.profile?.version ?? 1) + ' 版 · 设定 第 ' + escape(book.migration.confirmedMapping?.mappingVersion ?? 1) + ' 版') : prepFact('内容项', '六类内容'))
    + '</div>';
  const pct = total ? Math.min(100, Math.round((ui.running ? done : Math.min(done, total)) / total * 100)) : 0;
  return '<div class="prep-stack">'
    + '<section class="prep-card prep-status-card" aria-label="完成情况">'
    + '<div class="prep-card-head"><h2 class="prep-card-title">完成情况</h2><span class="prep-pill preparation-state prep-status-state" role="status" data-tone="' + (released ? 'ok' : ui.running ? 'accent' : 'warn') + '">' + escape(status) + '</span></div>'
    + '<p class="prep-lede prep-tail">' + escape(tail) + '</p>'
    + migrationLine
    + (isMigrationSourceMode(book) && !released ? '<p class="prep-note mig-cost">' + escape(migrationSourceCostNote(p.targetCount)) + ' 共 ' + formalPreparationCallsForCount(p.targetCount) + ' 批，AI 生成次数上限 ' + p.callLimit + ' 次。</p>' : '')
    + '<div class="prep-progress-meta"><strong>' + escape(done) + ' / ' + escape(total) + ' 批已完成</strong><span class="preparation-progress">' + 'AI 已用 ' + p.usedCalls + ' / ' + p.callLimit + ' 次' + eta + (stop?.state === 'failed' ? ' · ' + badge('本批未保存') : '') + '</span></div>'
    + '<progress class="prep-progress-bar" aria-hidden="true" max="100" value="' + pct + '"></progress>'
    + routeHint
    + live
    + diagnosticPanel
    + planFacts
    + (locked ? '<p class="prep-note" data-prep-lock-hint role="status">' + escape(preparationLockMessage) + '</p>' : '')
    + (block.length ? '<div class="preparation-blocker prep-blocker"><h3>还不能继续</h3><ul>' + block.map((item) => '<li>' + escape(formalDisplayText(book)(item)) + '</li>').join('') + '</ul></div>' : '')
    + (next ? '<p class="prep-hint">' + escape(next) + '</p>' : '')
    + '<div class="prep-footer">' + secondary + primary + '</div>'
    + '</section>'
    + (warnings.length ? prepAcc({ title: '生成提醒', meta: warnings.length + ' 条提示 · 不影响继续', body: '<ul class="prep-notes-list">' + warnings.map((w) => '<li>' + escape(w) + '</li>').join('') + '</ul>', cls: 'prep-reminders' }) : '')
    + '<details class="prep-acc prep-scope" data-prep-scope><summary><span class="prep-acc-title">AI 将使用哪些内容</span><span class="prep-acc-meta">内容范围与说明</span><span class="prep-acc-right">' + PREP_CHEV + '</span></summary><div class="prep-acc-body"><p class="prep-note">' + escape(sendingScope(book, 'prepare', batch)) + '</p>' + materialLine + '<p class="prep-note">每批依次生成，全部齐备并通过校验后自动应用写作计划。' + (batch ? '「' + escape(nextPreparationLabel) + '」只生成当前批。' : '') + (stop ? '此前已完成 ' + done + '/' + total + ' 批。' : '') + '</p></div></details>'
    + preparationOverview(book, ui, true)
    + importedHandoffPanel(book, action, released)
    + '</div>';
}

function stageSummary(stage) {
  const current = stage.batches.find((batch) => ['running', 'failed', 'paused', 'blocked'].includes(batch.state));
  const where = current ? batchRange(current) : '';
  if (stage.state === 'running') return '生成中' + (where ? ' · ' + where : '');
  if (['failed', 'paused', 'blocked'].includes(stage.state)) return batchStateText[stage.state] + (where ? ' · ' + where : '');
  if (stage.state === 'skipped') return '已跳过 · 已有内容被替换';
  if (stage.state === 'done') return stage.batches.length > 1 ? '已完成 · ' + stage.done + '/' + stage.total + ' 批' : '已完成';
  if (stage.done) return '已完成 ' + stage.done + '/' + stage.total + ' 批';
  return '未开始';
}
function stageDuration(task, kind) {
  const ms = (task?.steps ?? []).filter((step) => step.status === 'ok' && step.startedAt && String(step.label).includes(batchLabels[kind]))
    .map((step) => Date.parse(step.at) - Date.parse(step.startedAt)).filter((value) => Number.isFinite(value) && value >= 0);
  return ms.length ? durationText(new Date(0).toISOString(), new Date(ms.reduce((sum, value) => sum + value, 0)).toISOString()) : '';
}
function failureAction(book, stop, batch) {
  if (batch?.state !== 'failed' || !stop || stop.state !== 'failed' || book.production.usedCalls >= book.production.callLimit) return '';
  return button('重试本批', resumeAction(stop)[0], { style: 'toolbar' });
}
function defaultStage(stages) {
  const active = stages.find((stage) => ['failed', 'paused', 'blocked', 'running'].includes(stage.state));
  return active ?? stages[stages.length - 1];
}
function overviewStages(book, view, task, stop) {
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
  return view.stages.map((stage) => {
    const duration = stageDuration(task, stage.kind), active = stage.kind === selected.kind;
    return '<details class="prep-acc batch-group" name="prep-stages" data-kind="' + escape(stage.kind) + '"' + (active ? ' open' : '') + '>'
      + '<summary class="batch-stage" data-kind="' + escape(stage.kind) + '" data-value="' + escape(stage.kind) + '" data-state="' + escape(stage.state) + '">'
      + '<span class="batch-mark" aria-hidden="true">' + (batchMarks[stage.state] ?? '○') + '</span>'
      + '<span class="batch-stage-copy"><strong class="batch-name">' + escape(stage.label) + '</strong><span class="batch-state">' + escape(stageSummary(stage)) + '</span></span>'
      + (duration ? '<span class="batch-time">耗时 ' + escape(duration) + '</span>' : '')
      + '<span class="prep-acc-right">' + PREP_CHEV + '</span></summary>'
      + '<div class="prep-acc-body batch-panel" id="batch-panel-' + escape(stage.kind) + '" data-kind="' + escape(stage.kind) + '" data-state="' + escape(stage.state) + '" aria-label="' + escape(stage.label) + '批次明细">'
      + '<div class="batch-panel-head"><span class="batch-mark" aria-hidden="true">' + (batchMarks[stage.state] ?? '○') + '</span>'
      + '<strong class="batch-panel-title">' + escape(stage.label) + '</strong><span class="batch-state">' + escape(stageSummary(stage)) + '</span>'
      + (duration ? '<span class="batch-time">耗时 ' + escape(duration) + '</span>' : '') + '</div>'
      + '<ol class="batch-list">' + stage.batches.map(item).join('') + '</ol></div>'
      + '</details>';
  }).join('');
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
  const steps = task?.steps ?? [], completed = new Set(steps.filter((step) => step.status === 'ok').map((step) => step.label.replace(/ · 没有完成$/u, '')));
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
  const position = stop ? '第 ' + stop.index + '/' + total + ' 批 · ' + (batchLabels[stop.kind] ?? '最终检查') + ' · '
    + ({ failed: '本批未完成', paused: '已暂停', blocked: '有阻塞' }[stop.state] ?? '已停止')
    : (complete ? total + ' / ' + total + ' 批全部完成' : '已完成 ' + done + ' / ' + total + ' 批');
  const stopReason = stop && !view.batches.some((batch) => batch.reason) && stop.reason ? '<p class="batch-stop-reason">' + escape(copy(stop.reason)) + '</p>' : '';
  const shortcut = stop?.kind && ['paused', 'failed'].includes(stop.state) && p.usedCalls < p.callLimit ? resumeAction(stop) : null;
  const duration = complete && task ? '总耗时 ' + (durationText(task.startedAt, task.endedAt) || '未记录') : '';
  const stageLead = [position, duration, lastAt ? '最近活动：<time datetime="' + escape(lastAt) + '" data-task-clock="' + escape(lastAt) + '">' + escape(relativeTime(lastAt, Date.now())) + '</time>' : ''].filter(Boolean).join(' · ');
  return '<section class="formal-overview prep-stages" aria-label="生成阶段" data-state="' + escape(state) + '">'
    + '<div class="prep-card-head"><h2 class="prep-card-title">生成阶段</h2><span class="head-note formal-overview-row">' + stageLead + '</span>'
    + (embedded ? '' : button('查看准备进度', 'preparation-details', { style: 'toolbar' }))
    + (!embedded && shortcut ? button(shortcut[1], shortcut[0], { style: 'toolbar' }) : '')
    + '</div>'
    + (stop || complete ? '' : '<progress class="prep-progress-bar" aria-hidden="true" max="100" value="' + Math.round(done / Math.max(1, total) * 100) + '"></progress>')
    + '<div class="prep-stages-list" aria-label="生成阶段">' + overviewStages(book, view, task, stop) + '</div>'
    + stopReason
    + (reason ? '<div class="formal-overview-failures" aria-label="' + (complete ? '生成记录' : '失败回看') + '">' + (complete ? '<p class="prep-note">以下是已经处理过的历史记录，不影响本次结果。</p>' : '') + reason + '</div>' : '') + '</section>';
}

export function formalView(book, ui) {
  const p = book.production, candidate = p.pendingPlan, plan = p.plan;
  const settled = Boolean(plan) && !candidate;
  const released = settled && ['ready', 'writing'].includes(p.phase);
  const batch = settled ? null : nextFormalRequest(book), errors = settled ? [] : validateFormalPlan(book);
  const locked = Boolean(ui.editLocked || ui.running || preparationEditLocked(book));
  const wrapBlocked = !ui.running && p.preparation?.state === 'blocked' && !p.preparation.kind;
  const state = capabilityState(book, null, { activeTask: ui.running, otherTaskRunning: Boolean(ui.otherTaskRunning), desktop: Boolean(ui.desktop), hasBatch: Boolean(batch), budgetSpent: p.usedCalls >= p.callLimit, errors, showRestart: Boolean(candidate) && (errors.some((e) => e.includes('依据已变化') || e.startsWith(internalIdNotice)) || wrapBlocked), editLocked: locked });
  const action = (name, label, style = 'toolbar') => {
    const decision = capabilityPolicy(name, state, 'formal');
    return decision.visible ? button(label, name, { style, disabled: !decision.clickable }) : '';
  };
  const display = formalDisplayText(book);
  const warnings = [...formalRhythmWarnings(candidate ?? plan), ...(isMigrationProject(book) ? rhythmComparison(book, candidate ?? plan) : [])];
  const { done, total } = formalProgress(book);
  const stop = ui.running ? null : p.preparation;
  const spent = Boolean(batch && p.usedCalls >= p.callLimit && !ui.running);
  const batchView = formalBatchView(book, { running: Boolean(ui.running), batch: ui.batch });
  const prepNote = released ? '准备完成'
    : ui.running ? '正在生成 · 已跑 ' + done + '/' + total + ' 批'
      : stop?.state === 'failed' ? '第 ' + stop.index + ' 批失败'
        : stop?.state === 'paused' ? '停在 ' + (stop.index ?? done) + '/' + total + ' 批'
          : stop?.state === 'blocked' ? '校验未通过'
            : !batch ? (candidate || plan ? '已保存工作内容' : '尚未开始') : isFirstPreparation(p) ? '尚未开始' : '已跑 ' + done + '/' + total + ' 批';
  // 导航状态：用通俗徽标 + 单行详情。
  let prepBadge = '尚未开始', prepTone = 'neutral', prepDetail = '还没有开始生成';
  if (released) { prepBadge = '准备完成'; prepTone = 'ok'; prepDetail = done + ' / ' + total + ' 批完成 · AI 已用 ' + p.usedCalls + '/' + p.callLimit + ' 次'; }
  else if (ui.running) { prepBadge = '正在生成'; prepTone = 'accent'; prepDetail = '第 ' + (done + 1) + ' / ' + total + ' 批 · ' + (batchLabels[ui.batch?.kind ?? batch?.kind] ?? ''); }
  else if (stop?.state === 'paused') { prepBadge = '已暂停'; prepTone = 'warn'; prepDetail = '停在第 ' + (stop.index ?? done) + ' / ' + total + ' 批'; }
  else if (stop?.state === 'failed') { prepBadge = '等待重试'; prepTone = 'warn'; prepDetail = '第 ' + stop.index + ' 批未完成'; }
  else if (stop?.state === 'blocked') { prepBadge = '校验未通过'; prepTone = 'warn'; prepDetail = '最终检查未通过'; }
  else if (spent) { prepBadge = '次数已用完'; prepTone = 'warn'; prepDetail = 'AI 生成次数已用完'; }
  else if (!batch) { prepBadge = candidate || plan ? '已保存工作内容' : '尚未开始'; prepTone = 'warn'; prepDetail = '内容已保存，等待继续'; }
  else if (isFirstPreparation(p)) { prepBadge = '尚未开始'; prepTone = 'neutral'; prepDetail = '还没有开始生成'; }
  else if (batch) { prepBadge = '等待生成'; prepTone = 'warn'; prepDetail = '第 ' + (done + 1) + ' / ' + total + ' 批 · ' + (batchLabels[batch.kind] ?? ''); }
  const resultsBadge = released ? '已生成并应用' : candidate ? (ui.running ? '正在生成' : '已保存工作内容') : plan ? '已生成并应用' : '未生成';
  const resultsTone = released || (!candidate && plan) ? 'ok' : candidate ? (ui.running ? 'accent' : 'warn') : 'neutral';
  const resultsDetail = released ? '写作计划 第 ' + p.planVersion + ' 版 · 六类内容已应用' : candidate ? '工作内容已保存，齐备并通过校验后自动应用' : plan ? '写作计划 第 ' + p.planVersion + ' 版 · 六类内容' : '等待生成六类内容';
  const resultsLede = released ? '六类内容都已生成并应用，写作计划可以使用，也可以随时编辑。'
    : candidate ? (ui.running ? '正在逐批生成；每批完成即保存，六类齐备并通过校验后自动应用。' : '工作内容已保存；六类齐备并通过校验后自动应用。')
      : plan ? '六类内容已生成并应用，可以随时打开查看或编辑。' : '还没有生成内容；先在「准备进度」开始准备。';
  const resultsHeadActions = released ? button('去写正文', 'navigate', { value: 'write', style: 'primary' }) : '';
  const placeholder = blockPlaceholder(placeholderPlan(candidate) || placeholderPlan(plan));
  const prepHtml = '<div class="prep-view prep-stack">'
    + prepHead({ eyebrow: '写作准备 · 生成与结果', title: '准备进度', badge: prepBadge, tone: prepTone, lede: '' })
    + preparationCard(book, ui, batch, errors, action, warnings, released)
    + '</div>';
  const resultsHtml = '<div class="prep-view prep-stack">'
    + prepHead({ eyebrow: '写作准备 · 生成与结果', title: '生成结果', badge: resultsBadge + (plan && released ? ' · 第 ' + p.planVersion + ' 版' : ''), tone: resultsTone, lede: resultsLede, actions: resultsHeadActions })
    + (placeholder ? '<p class="prep-note" role="status">' + placeholderNotice + ' · 本作品含旧准备桩内容</p>' : '')
    + (locked ? '<p class="prep-note" data-prep-lock-hint role="status">' + escape(preparationLockMessage) + '</p>' : '')
    + '<div class="prep-tabs-card prep-card">' + contentReader(book, ui, { display, action, view: batchView, released, batch, stop, spent, locked }) + '</div>'
    + '</div>';
  return {
    prep: { note: prepDetail, badge: prepBadge, tone: prepTone, detail: prepDetail, todo: !released, html: '<article class="prep-card prep-view prep-preparation" id="formal-preparation-card" aria-label="准备进度" tabindex="-1">' + prepHtml + '</article>' },
    results: { note: resultsDetail, badge: resultsBadge, tone: resultsTone, detail: resultsDetail, todo: !plan && !candidate, html: '<article class="prep-card prep-card-reader prep-view prep-results" id="formal-results-card" aria-label="生成结果">' + resultsHtml + '</article>' },
  };
}
