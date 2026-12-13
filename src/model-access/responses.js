export function responsesText(response) {
  if (response?.status !== 'completed' || !Array.isArray(response.output)) return null;
  return response.output.flatMap(item => item?.type === 'message' && item.role === 'assistant' && Array.isArray(item.content) ? item.content : [])
    .filter(part => part?.type === 'output_text' && typeof part.text === 'string').map(part => part.text).join('');
}

const validCallId = (id) => typeof id === 'string' && id.trim() === id && id.length > 0;
const validCall = (call) => call?.type === 'function_call' && validCallId(call.call_id) && typeof call.name === 'string' && !!call.name && typeof call.arguments === 'string';

// shortcut: 最多两组完整配对；只有提高助手取数预算时才扩展。
export function responsesCallIds(items, limit) {
  if (!Array.isArray(items) || items.length % 2 || items.length > limit * 2) throw new Error('工具调用与结果未正确配对。');
  const ids = new Set();
  for (let i = 0; i < items.length; i += 2) {
    const [call, output] = [items[i], items[i + 1]];
    if (!validCall(call) || ids.has(call.call_id) || output?.type !== 'function_call_output' || output.call_id !== call.call_id || typeof output.output !== 'string') throw new Error('工具调用与结果的 call_id 未正确配对。');
    ids.add(call.call_id);
  }
  return ids;
}

export function responsesCall(response, priorIds) {
  if (response?.status !== 'completed' || !Array.isArray(response.output)) return null;
  const calls = response.output.filter(item => item?.type === 'function_call');
  if (calls.length > 1) throw new Error('一次只能给一个工具，模型给了多个。');
  if (response.output.some(item => item?.type === 'function_call_output')) throw new Error('模型返回了未配对的工具结果。');
  if (!calls.length) return null;
  const { type, name, call_id, arguments: args } = calls[0];
  if (!validCall(calls[0]) || priorIds.has(call_id)) throw new Error('模型工具调用格式无效，或 call_id 缺失、重复。');
  return { type, name, call_id, arguments: args };
}
