// 单轮多步循环的决策层：给模型回包与已用步数，返回下一步做什么；不执行、不碰界面，可脱离界面单测。
import { dataToolNames, toolMap } from './tools.js';
import { failureText } from '../model-access/failures.js';

// 本段只开只读多步，步数上限 K=4；写在执行并确认后立即结束本轮，不续跑。
export const maxSteps = 4;

// 正式档不走 changes：简介、指导与章纲由「准备」批次生成，这里直接说下一步，不让作者停在兜底句。
export function formalChangesText() {
  return '正式档作品的简介、写作指导与每章写作安排由「准备」批次生成，助手不能直接替你改。下一步：按 AI 控制区里「现在先做」那一条继续。作品没有改动。';
}

export function nextAction(plan, { used = 0, limit = maxSteps, formal = false } = {}) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return { kind: 'invalid', message: '模型返回的方案格式不正确。未应用任何修改。' };
  if (plan.kind === 'message') {
    return typeof plan.text === 'string' && plan.text.trim() ? { kind: 'message', text: plan.text.trim().slice(0, 2500) } : { kind: 'invalid', message: '模型返回了空消息。' };
  }
  if (plan.kind === 'artifact') {
    const { title, type, text } = plan;
    if (Object.keys(plan).every(key => ['kind', 'title', 'type', 'text'].includes(key)) &&
        [title, type, text].every(value => typeof value === 'string' && value.trim()) &&
        title.length <= 80 && type.length <= 24 && text.length <= 24000) {
      return { kind: 'artifact', title: title.trim(), type: type.trim(), text };
    }
    return { kind: 'invalid', message: '产物格式错误或超过长度限制。作品没有改动。' };
  }
  if (plan.kind === 'changes') return formal ? { kind: 'invalid', message: formalChangesText() } : { kind: 'changes' };
  if (plan.kind !== 'tool') return { kind: 'invalid', message: '模型的回包格式无法识别' + (typeof plan.kind === 'string' ? '（类型「' + plan.kind.slice(0, 20) + '」）' : '') + '，这一轮没有执行任何操作。可以再说一次要做什么，或换个说法。作品没有改动。' };
  if (Array.isArray(plan.tools) || Array.isArray(plan.tool) || typeof plan.tool !== 'string') return { kind: 'invalid', message: '一次只能给一个工具，模型给了多个。本轮不做任何修改。' };
  const spec = toolMap.get(plan.tool);
  if (!spec) return { kind: 'invalid', message: '操作不在助手白名单中。' };
  const [level, label] = spec;
  if (level === 'write') return { kind: 'write', tool: plan.tool, label };
  // 取数型 read 之外的都是界面动作：循环里不切界面，退成建议给作者。
  if (!dataToolNames.has(plan.tool)) return { kind: 'suggest', tool: plan.tool, label };
  if (used >= limit) return { kind: 'budget', used, limit, text: budgetText(used, limit) };
  return { kind: 'read', tool: plan.tool, label, step: used + 1 };
}

// 助手失败文案保留校验与传输的具体原因，不只用通用码文案吞掉；任务面板也复用这一句。
export function assistantFailureMessage(error, { aborted = false, targetId = '' } = {}) {
  if (aborted) return failureText('cancelled', 'assistant');
  if (!error?.failureCode && targetId) return error?.message || failureText('operation', 'assistant');
  const detail = [error?.authorDetail, error?.message]
    .flatMap((value) => (typeof value === 'string' && value.trim() ? [value.trim()] : []))
    .filter((value, index, list) => list.indexOf(value) === index)
    .join('；');
  return failureText(error?.failureCode, 'assistant', detail, error?.transportHint);
}

// 用尽不自行续跑：把要不要再来一轮交给作者。
export function budgetText(used, limit) {
  return '本轮已走 ' + used + ' 步（上限 ' + limit + ' 步），助手还想继续取数。还需要 1 步，是否继续？回复「继续」我再接着查，不会自行往下跑。';
}

export function stepText(step, limit, label, summary) {
  return '第 ' + step + '/' + limit + ' 步 · ' + label + '\n' + summary;
}

// 工具结果只带摘要回喂，不带原件；字段固定为 {tool, ok, summary}。
export function toolFeed(tool, ok, summary) {
  return { role: 'user', text: JSON.stringify({ tool, ok, summary }) };
}

export function suggestText(label) {
  return '助手建议：' + label + '。为不打断你正在看的内容，循环里不替你切换界面；需要时自己在界面上点开。';
}

// 上一批正文还在暂停或运行时，正式档不允许另开单章/批量生成；说明下一步而不是静默拦下。
export function pausedWritingText(batch) {
  if (batch?.state === 'running') return '上一批正文生成还在进行中，请等它暂停或结束，再发起新的生成。';
  if (batch?.state === 'paused' && (batch.usedCalls >= batch.callLimit || batch.chapterUsed >= batch.perChapterLimit ||
      (!batch.extraction && (batch.usedCalls + 1 >= batch.callLimit || batch.chapterUsed + 1 >= batch.perChapterLimit)))) return '上一批正文生成已暂停且调用额度已用完。请先到「正文」点「收口本批生成」，再发起新的生成。';
  if (batch?.state === 'paused') return '上一批正文生成已暂停，还有未完成的章节。请先到「正文」点「继续正文生成」接着写，或先收口本批后再发起新的生成。';
  return '';
}
