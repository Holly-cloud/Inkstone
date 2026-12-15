export function responsesFixture(model, ...chunks) {
  return { object: 'response', model, status: 'completed', usage: { input_tokens: 20, output_tokens: 12, total_tokens: 32 }, output: [
    { type: 'reasoning', content: [{ type: 'reasoning_text', text: '忽略推理' }] },
    ...chunks.map((text) => ({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }, { type: 'output_text', text: '' }] })),
  ] };
}

export function chapterCall(id, call_id = 'call_1') {
  return { type: 'function_call', id: 'fc_' + call_id, name: 'get-chapter', arguments: JSON.stringify({ id }), call_id, status: 'completed' };
}

export function sseResponse(events, init = {}) {
  const body = events.map(({ event, data, line }) => line ?? `${event ? 'event: ' + event + '\n' : ''}data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`).join('');
  return new Response(body, { status: init.status ?? 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8', ...(init.headers ?? {}) } });
}

export function responsesStreamEvents(model, text, { chunks = [text], usage = { input_tokens: 20, output_tokens: 12, total_tokens: 32 } } = {}) {
  const item = { type: 'message', id: 'msg_test', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] };
  return [
    { event: 'response.created', data: { type: 'response.created', response: { id: 'resp_test', object: 'response', status: 'in_progress', model, output: [] } } },
    { event: 'response.output_item.added', data: { type: 'response.output_item.added', output_index: 0, item: { ...item, content: [{ type: 'output_text', text: '', annotations: [] }] } } },
    ...chunks.map((delta) => ({ event: 'response.output_text.delta', data: { type: 'response.output_text.delta', item_id: 'msg_test', output_index: 0, content_index: 0, delta } })),
    { event: 'response.output_text.done', data: { type: 'response.output_text.done', item_id: 'msg_test', output_index: 0, content_index: 0, text } },
    { event: 'response.output_item.done', data: { type: 'response.output_item.done', output_index: 0, item } },
    { event: 'response.completed', data: { type: 'response.completed', response: { ...responsesFixture(model, text), id: 'resp_test', model, usage } } },
  ];
}

export function responsesSse(model, text, options = {}) {
  return sseResponse(responsesStreamEvents(model, text, options), options.init ?? {});
}
