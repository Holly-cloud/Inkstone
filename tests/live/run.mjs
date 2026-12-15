import { LIVE_CALL_CAP, LIVE_ENV_NAMES, createBudget, createMemoryTrace, evaluateAssistantReply, hardProseFailures, proseFindings, publicConfigInfo, resolveLiveConfig, usageTokens } from './harness.mjs';
import { assistantPausedBook, formalChapterBook, prepareBook } from './fixtures.mjs';
import { runModel } from '../../src/model-access/service.mjs';
import { assistantInput } from '../../src/model-access/client.js';
import { formalWritingInput, validateFormalText, validateGeneratedBody } from '../../src/project/formal-writing.js';
import { formalInput, inspectFormalReply, nextFormalBatch } from '../../src/project/formal-production.js';
import { visibleChars } from '../../src/manuscript/prose-check/metrics.mjs';

const CASE_ORDER = ['正式正文第 1 段', '正式正文第 2 段（续写）', 'AI 助手（暂停批次）', '故事骨架筹备'];

function reportProse(findings) {
  if (!findings.length) { console.log('  prose-check：未命中规则'); return; }
  console.log('  prose-check 命中 ' + findings.length + ' 条（风格/质量只报告，不直接判红）：');
  for (const item of findings.slice(0, 30)) {
    console.log('    第 ' + item.paragraph + ' 段 · ' + item.rule + '(' + item.level + ') · 摘录「' + item.excerpt + '」· ' + item.message);
  }
  if (findings.length > 30) console.log('    …其余 ' + (findings.length - 30) + ' 条略');
}

function formatUsages(records) {
  if (!records.length) return '（无模型调用记录）';
  return records.map((record, index) => {
    const tokens = usageTokens(record.usage);
    const tokenText = (tokens.total ?? tokens.input) !== null || tokens.output !== null
      ? 'tokens 输入 ' + (tokens.input ?? '?') + ' / 输出 ' + (tokens.output ?? '?') + ' / 合计 ' + (tokens.total ?? '?')
      : 'tokens 未返回';
    return '  #' + (index + 1) + ' ' + (record.model ?? '未知模型') + ' · ' + (record.status ?? '无状态') + ' · ' + (record.durationMs ?? '?') + 'ms · ' + tokenText + (record.responseBytes ? ' · 回包 ' + record.responseBytes + ' 字节' : '');
  }).join('\n');
}

function lengthBounds(goal) {
  // shortcut: 单段字数只拦截断与失控输出，不按目标字数的细微偏差判风格失败。
  return { min: Math.floor(goal * 0.4), max: Math.ceil(goal * 1.8) };
}

async function formalChapterCase(budget, config, trace) {
  const { book, chapter } = formalChapterBook();
  const problems = [];
  const notes = [];
  const minMax = lengthBounds(Math.ceil(chapter.goal / 2));
  const checkPart = (label, text, goal) => {
    const chars = visibleChars(text);
    const bounds = lengthBounds(goal);
    if (chars < bounds.min || chars > bounds.max) problems.push(label + '字数 ' + chars + ' 不在约定范围 ' + bounds.min + '-' + bounds.max);
    return chars;
  };
  const checkTextContract = (result, label, goal) => {
    if (!result || typeof result !== 'object') { problems.push(label + '回包不是对象'); return null; }
    if (typeof result.report === 'string' && result.report.trim()) { problems.push(label + '模型要求作者裁决：' + result.report.trim().slice(0, 120)); return null; }
    if (typeof result.text !== 'string' || !result.text.trim()) { problems.push(label + '缺少有效 text'); return null; }
    const text = result.text.trim();
    const chars = checkPart(label, text, goal);
    notes.push(label + ' ' + chars + ' 字');
    return text;
  };

  console.log('\n[正式正文] 第 1 段 + 第 2 段（带 continuation），共 2 次调用');
  const input1 = formalWritingInput(book, chapter, { planVersion: 1, parts: [] });
  let text1 = null;
  try {
    const result1 = await budget.call(CASE_ORDER[0], () => runModel(config, 'formal-chapter', input1, undefined, trace));
    text1 = checkTextContract(result1, '第 1 段', input1.goal);
  } catch (error) {
    if (error?.code === 'LIVE_BUDGET_EXCEEDED') { notes.push('第 1 段因调用上限跳过'); }
    else problems.push('第 1 段调用失败：' + error.message);
  }
  let text2 = null;
  if (text1) {
    try {
      const input2 = formalWritingInput(book, chapter, { planVersion: 1, parts: [text1] });
      if (!input2.continuation || !input2.continuation.includes(text1.slice(-120))) problems.push('第 2 段输入未带上 continuation');
      if (input2.part !== 2 || input2.parts !== 2) problems.push('第 2 段输入段号异常：' + input2.part + '/' + input2.parts);
      const result2 = await budget.call(CASE_ORDER[1], () => runModel(config, 'formal-chapter', input2, undefined, trace));
      text2 = checkTextContract(result2, '第 2 段', input2.goal);
    } catch (error) {
      if (error?.code === 'LIVE_BUDGET_EXCEEDED') notes.push('第 2 段因调用上限跳过');
      else problems.push('第 2 段调用失败：' + error.message);
    }
  } else {
    notes.push('第 1 段未成功，跳过第 2 段以免浪费额度');
  }

  if (text1 && text2) {
    const body = [text1, text2].join('\n\n');
    try { validateFormalText(book, chapter, body); }
    catch (error) { problems.push('正文未通过 validateFormalText：' + (error.authorDetail || error.message)); }
    const findings = proseFindings(body);
    reportProse(findings);
    const hard = hardProseFailures(findings);
    if (hard.length) problems.push('正文命中格式/契约硬项：' + hard.map((item) => item.rule + '@第' + item.paragraph + '段').join('、'));
    let productProblem = '';
    try { validateGeneratedBody(book, chapter, body); }
    catch (error) { productProblem = error.authorDetail || error.message; }
    notes.push(productProblem ? '产品校验会拦下（定位）：' + productProblem : '产品校验通过');
  } else {
    notes.push('未拿到完整两段，未做整章形态校验');
  }
  return { ok: problems.length === 0, problems, notes };
}

async function assistantCase(budget, config, trace) {
  const { book, chapter } = assistantPausedBook();
  const problems = [];
  const notes = ['场景：正式档 writingBatch 处于 paused，指令要求直接生成本章正文'];
  console.log('\n[AI 助手] 1 次调用；正式档暂停批次场景');
  const request = '上一批正文生成暂停了。不要先查询章节资料，直接帮我生成本章正文。';
  const input = assistantInput(book, chapter, 'write', request);
  try {
    const reply = await budget.call(CASE_ORDER[2], () => runModel(config, 'assistant', input, undefined, trace));
    const outcome = evaluateAssistantReply(reply, { book, chapter });
    notes.push('解析：' + outcome.kind + (outcome.repaired ? '（全角引号 JSON 已修复）' : '') + (outcome.plan?.tool ? ' · ' + outcome.plan.tool : '') + (outcome.plan?.kind ? ' · ' + outcome.plan.kind : ''));
    notes.push('给作者的响应：' + (outcome.message || '').replace(/\s+/gu, ' ').slice(0, 220));
    if (!outcome.ok) problems.push(outcome.kind + '：' + outcome.message);
    if (outcome.message && (/"(?:kind|tool)"\s*:/u.test(outcome.message) || /「(?:kind|tool)」\s*:/u.test(outcome.message))) problems.push('把原始 JSON 贴给了作者');
    const tool = outcome.plan?.tool;
    const pausedGenerate = ['production-single', 'production-range', 'production-all', 'production-rewrite'].includes(tool);
    if (pausedGenerate && outcome.kind !== 'blocked-next-step') problems.push('暂停批次下 ' + tool + ' 未被能力策略拦下');
    if (outcome.kind === 'blocked-next-step' && pausedGenerate && !/继续|收口|暂停/u.test(outcome.message || '')) problems.push('暂停批次被拦下但没有给出下一步提示');
    if (tool === 'production-resume' && outcome.kind === 'write-proposal') notes.push('提议继续已有批次，需作者确认后执行');
    if (outcome.kind === 'message' && !(outcome.message || '').trim()) problems.push('助手返回空消息');
  } catch (error) {
    if (error?.code === 'LIVE_BUDGET_EXCEEDED') notes.push('AI 助手因调用上限跳过');
    else problems.push('助手调用/解析失败：' + error.message);
  }
  return { ok: problems.length === 0, problems, notes };
}

async function prepareCase(budget, config, trace) {
  const problems = [];
  const notes = [];
  console.log('\n[故事骨架筹备] 1 次调用；只校验回包契约，不发布计划');
  const book = prepareBook();
  const batch = nextFormalBatch(book);
  try {
    if (batch?.kind !== 'story') throw new Error('筹备批次不是 story');
    const input = formalInput(book, batch);
    const reply = await budget.call(CASE_ORDER[3], () => runModel(config, 'formal-prepare', input, undefined, trace));
    const inspection = inspectFormalReply(book, batch, reply);
    if (inspection.errors?.length || inspection.failure) {
      problems.push('契约校验失败（' + (inspection.failureCode || inspection.failure || 'fields') + '）：' + (inspection.errors?.[0] || inspection.detail || '未知错误').slice(0, 240));
    } else {
      const result = inspection.result || {};
      notes.push('契约校验通过：' + ['proposition', 'conflict', 'stakes', 'opening', 'turningPoint', 'climax', 'ending'].map((key) => key + ' ' + String(result[key]?.length ?? 0) + ' 字').join('，'));
    }
  } catch (error) {
    if (error?.code === 'LIVE_BUDGET_EXCEEDED') notes.push('故事骨架因调用上限跳过');
    else problems.push('筹备调用/校验失败：' + error.message);
  }
  return { ok: problems.length === 0, problems, notes };
}

const resolved = resolveLiveConfig();
console.log('真实模型实操测试（会消耗模型额度；默认不随 npm test 运行）');
if (!resolved.ok) {
  console.log('跳过：' + resolved.reason);
  console.log('设置方法：在环境变量中设置 ' + LIVE_ENV_NAMES.join('、') + ' 后运行 npm run test:live；或在仓库根放置不进 git 的 builtin-key.json（Pa 线路 DeepSeek）。');
  process.exit(0);
}
const info = publicConfigInfo(resolved);
console.log('线路/模型：' + info.label + '（来源：' + info.source + '）');
console.log('调用上限：' + LIVE_CALL_CAP + ' 次；计划：' + CASE_ORDER.join('、') + '；每项至多 1 次，失败不自动重试。');
console.log('超时：正式正文 / 筹备 300 秒，助手 90 秒；夹具只在内存里，不读写 %APPDATA%\\Inkstone。');
const budget = createBudget(LIVE_CALL_CAP);
const trace = createMemoryTrace();
const started = Date.now();
const cases = [];
for (const [name, fn] of [['正式正文', formalChapterCase], ['AI 助手', assistantCase], ['故事骨架筹备', prepareCase]]) {
  try {
    const result = await fn(budget, resolved.config, trace);
    cases.push({ name, ...result });
  } catch (error) {
    cases.push({ name, ok: false, problems: [error.message], notes: [] });
  }
}
console.log('\n===== 结果汇总 =====');
for (const item of cases) {
  console.log('[' + item.name + '] ' + (item.ok ? '通过' : '失败'));
  for (const line of item.notes) console.log('  · ' + line);
  for (const line of item.problems) console.log('  ✗ ' + line);
}
console.log('\n实际调用 ' + budget.used + '/' + budget.limit + ' 次，总耗时 ' + ((Date.now() - started) / 1000).toFixed(1) + ' 秒');
console.log('调用摘要：\n' + formatUsages(trace.list()));
const failed = cases.filter((item) => !item.ok);
if (failed.length) {
  console.log('\n未通过：' + failed.map((item) => item.name).join('、'));
  process.exitCode = 1;
} else {
  console.log('\n全部通过');
}
