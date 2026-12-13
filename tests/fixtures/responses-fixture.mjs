export function responsesFixture(model, ...chunks) {
  return { object: 'response', model, status: 'completed', usage: { input_tokens: 20, output_tokens: 12, total_tokens: 32 }, output: [
    { type: 'reasoning', content: [{ type: 'reasoning_text', text: '忽略推理' }] },
    ...chunks.map((text) => ({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }, { type: 'output_text', text: '' }] })),
  ] };
}

export function chapterCall(id, call_id = 'call_1') {
  return { type: 'function_call', id: 'fc_' + call_id, name: 'get-chapter', arguments: JSON.stringify({ id }), call_id, status: 'completed' };
}
