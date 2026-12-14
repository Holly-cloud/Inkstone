import { capabilityPolicy, capabilityState } from '../workspace/capability-policy.js';
import { blockPlaceholder, placeholderNotice, placeholderPlan } from './legacy-placeholder.js';
import { escape, button, badge } from '../shared/ui/dom.js';
import { batchLabels, nextFormalBatch, validateFormalPlan, formalRhythmWarnings, sendingScope, formalProgress, formalChainLabel } from './formal-production.js';
import { formalDisplayText, internalIdNotice } from './formal-copy.js';
import { preparationResults } from './formal-results.js';
import { startPreparationLabel, nextPreparationLabel } from './project-view.js';
import { durationText, relativeTime } from '../assistant/task-model.js';

export const isFirstPreparation = p => p.phase === 'setup' && p.planVersion === 0 && p.usedCalls === 0 && !p.pendingPlan && !p.preparation;

const continueLabel = '继续筹备', retryLabel = '重试本批';
const resumeAction = stop => stop?.state === 'failed' ? ['production-run', retryLabel] : ['production-chain', continueLabel];

function preparationCard(book, ui, batch, errors, action, warnings, released) {
  const p = book.production, stop = ui.running || released ? null : p.preparation;
  const task = ui.task?.label === formalChainLabel ? ui.task : null;
  const { done, total, remaining } = formalProgress(book);
  const current = stop?.kind ? stop : batch;
  const position = current ? '第 ' + (stop?.index ?? done + 1) + '/' + total + ' 批 · ' + batchLabels[current.kind] : '';
  const status = released ? '已放行' : ui.running ? task?.phase?.replace(/ · 第 \d+–\d+ 章(?= · )/u, '') ?? '正在处理筹备' : !batch ? '筹备完成，待放行'
    : isFirstPreparation(p) ? '尚未启动筹备' : stop?.state === 'failed' ? '等待重试' : stop?.state === 'paused' ? '等待继续' : stop?.state === 'blocked' ? '筹备未完成' : position + ' · 待筹备';
  const samples = (task?.steps ?? []).filter(step => step.status === 'ok' && step.startedAt)
    .map(step => Date.parse(step.at) - Date.parse(step.startedAt)).filter(ms => Number.isFinite(ms) && ms >= 0);
  // 放行后不会再调用，剩余时间无从谈起；只留调用计数，别和「无剩余」自相矛盾。
  const eta = released || !batch || stop?.state === 'failed' ? '' : !ui.running ? ' · 预计剩余：跑完两批再估算' : samples.length < 2 ? ' · 预计剩余：估算中'
    : ' · 预计剩余：约 ' + durationText(new Date(0).toISOString(), new Date(samples.reduce((a, b) => a + b, 0) / samples.length * remaining).toISOString());
  const spent = Boolean(batch && p.usedCalls >= p.callLimit && !ui.running);
  const restart = action('production-restart', '按当前资料重建候选');
  const primary = released ? button('前往正文', 'navigate', { value: 'write', style: 'primary' })
    : ui.running ? action('production-pause', '暂停准备', 'primary')
      : !batch || spent ? action('production-release', '发布并放行', 'primary')
        : action(...(isFirstPreparation(p) ? ['production-chain', startPreparationLabel] : resumeAction(stop)), 'primary');
  const rebuild = restart && !spent;
  const blockers = ui.running || released ? [] : errors.filter(e => !batch || spent || e.includes('依据已变化') || e.startsWith(internalIdNotice));
  const reason = !ui.running && !released && (spent ? '调用上限已用尽，不能继续筹备。' : stop?.state === 'failed' ? stop.reason : '');
  const next = spent ? '请核对已有候选；当前调用额度无法补齐后续批次。' : rebuild ? '在「筹备方式」里选择「按当前资料重建候选」。'
    : blockers.length ? '补齐下列缺项后再发布。' : '';
  const block = [...new Set([reason, ...blockers].filter(Boolean))];
  const secondary = ui.running || released ? '' : (stop?.state === 'failed' && !spent ? action('production-chain', continueLabel) : action('production-run', nextPreparationLabel)) + restart;
  // 一句结论：当前状态 + 下一步该做什么。
  const tail = released ? '六项资料已发布，正文可以开始写。'
    : ui.running ? '正在逐批生成，跑完自动放行。'
      : spent ? '调用额度已用尽，不能再补后续批次。'
        : stop?.state === 'failed' ? '这一批没有保存，重试就能接着跑。'
          : stop?.state === 'paused' ? '已停在这一批，继续就接着跑。'
            : !batch ? '六项都到了，核对后发布放行。'
              : isFirstPreparation(p) ? '点「' + startPreparationLabel + '」生成六项基础资料，校验通过后自动放行。'
                : position + '，还没开始。';
  return '<p class="prep-summary"><strong class="preparation-state" role="status">' + escape(status) + '</strong>' + escape(tail) + '</p>'
    + '<p class="preparation-progress">调用：' + p.usedCalls + '/' + p.callLimit + eta + (stop?.state === 'failed' ? ' · ' + badge('本批未保存') : '') + '</p>'
    + '<dl class="prep-rows"><div class="prep-row"><dt>计划</dt><dd class="formal-plan-summary">' + (p.plan ? '已发布计划 v' + escape(p.planVersion) : '计划尚未放行') + ' · ' + p.targetCount + ' 章 · ' + p.defaultGoal + ' 字/章</dd></div></dl>'
    + preparationOverview(book, ui, true)
    + (block.length ? '<div class="preparation-blocker"><h3>阻塞项</h3><ul>' + block.map(item => '<li>' + escape(formalDisplayText(book)(item)) + '</li>').join('') + '</ul></div>' : '')
    + (next ? '<p class="prep-hint">' + escape(next) + '</p>' : '')
    + (warnings.length ? '<p class="prep-note">筹备质量提醒 · 不阻断放行</p><ul class="prep-notes" aria-label="筹备质量提醒">' + warnings.map(w => '<li>' + escape(w) + '</li>').join('') + '</ul>' : '')
    + '<p class="prep-note">模型发送范围：' + escape(sendingScope) + '</p>'
    + '<p class="prep-note">连续筹备会逐批调用模型，跑完自动放行。' + (batch ? '「' + nextPreparationLabel + '」只执行当前批。' : '') + (stop ? '此前已完成 ' + done + '/' + total + ' 批。' : '') + '</p>'
    + '<div class="prep-footer">' + secondary + primary + '</div>';
}
export function preparationOverview(book, ui, embedded = false) {
  const p = book.production, stop = ui.running ? null : p.preparation;
  const task = ui.task?.label === formalChainLabel ? ui.task : null;
  const { done, total, remaining } = formalProgress(book);
  const complete = !ui.running && !stop && task?.outcome === 'done' && (!remaining || ['ready', 'writing'].includes(p.phase));
  if (!ui.running && !stop && !complete) return '';
  const state = complete ? 'done' : stop?.state ?? 'running';
  const lastAt = stop?.at || task?.lastAt;
  const failures = new Map();
  for (const step of task?.steps ?? []) {
    if (step.status !== 'fail' || !step.detail || step.detail === stop?.reason) continue;
    const label = step.label.replace(/ · 没有完成$/u, '');
    if (!failures.has(label)) failures.set(label, new Set());
    failures.get(label).add(step.detail);
  }
  const copy = formalDisplayText(book);
  const reason = [...failures].map(([label, reasons]) => '<p><strong>' + escape(label) + '</strong>：' + escape(copy([...reasons].join('；'))) + '</p>').join('');
  const shortcut = stop?.kind && ['paused', 'failed'].includes(stop.state) && p.usedCalls < p.callLimit ? resumeAction(stop) : null;
  const position = stop ? '第 ' + stop.index + '/' + total + ' 批 · ' + (batchLabels[stop.kind] ?? '收尾') + ' · '
    + ({ failed: '批次失败', paused: '已暂停', blocked: '已阻塞' }[state] ?? '已停止')
    : (complete ? '成功完成 ' : '已完成 ') + (complete ? total : done) + '/' + total + ' 批';
  return '<section class="formal-overview" aria-label="正式档筹备进度" data-state="' + escape(state) + '">'
    + '<div class="formal-overview-row"><strong role="status">' + position + '</strong>'
    + (complete ? '<span>总耗时 ' + (durationText(task.startedAt, task.endedAt) || '未记录') + '</span>' : '')
    + (lastAt ? '<span>最近活动：<time datetime="' + escape(lastAt) + '" data-task-clock="' + escape(lastAt) + '">' + escape(relativeTime(lastAt, Date.now())) + '</time></span>' : '')
    + (embedded ? '' : button('查看筹备', 'preparation-details', { style: 'toolbar' }))
    + (!embedded && shortcut ? button(shortcut[1], shortcut[0], { style: 'toolbar' }) : '')
    + '</div>' + (stop || complete ? '' : '<progress aria-label="已完成筹备批次" max="' + total + '" value="' + done + '"></progress>')
    + (reason ? '<div class="formal-overview-failures" aria-label="' + (complete ? '筹备记录' : '失败回看') + '">' + (complete ? '<p class="prep-note">以下是已处理的历史记录，不影响本次放行。</p>' : '') + reason + '</div>' : '') + '</section>';
}

export function formalView(book, ui) {
  const p = book.production, candidate = p.pendingPlan, plan = p.plan;
  const released = ['ready', 'writing'].includes(p.phase);
  const batch = released ? null : nextFormalBatch(book), errors = released ? [] : validateFormalPlan(book);
  const state = capabilityState(book, null, { activeTask: ui.running, hasBatch: Boolean(batch), budgetSpent: p.usedCalls >= p.callLimit, errors,
    showRestart: candidate && errors.some(e => e.includes('依据已变化') || e.startsWith(internalIdNotice)) });
  const action = (name, label, style = 'toolbar') => {
    const decision = capabilityPolicy(name, state, 'formal');
    return decision.visible ? button(label, name, { style, disabled: !decision.clickable }) : '';
  };
  const display = formalDisplayText(book);
  const warnings = formalRhythmWarnings(candidate ?? plan);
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
  return {
    prep: { note: prepNote, todo: !released, html: '<article class="prep-card" id="formal-preparation-card" aria-label="筹备" tabindex="-1">'
      + preparationCard(book, ui, batch, errors, action, warnings, released) + '</article>' },
    results: { note: resultsNote, todo: !plan && !candidate, html: '<article class="prep-card" aria-label="筹备产出">'
      + (blockPlaceholder(placeholderPlan(candidate) || placeholderPlan(plan)) ? '<p role="status">' + placeholderNotice + ' · 本作品含旧筹备桩内容</p>' : '')
      + preparationResults(book, display) + '</article>' },
  };
}
