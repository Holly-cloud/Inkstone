import { responsesFixture, chapterCall } from './responses-fixture.mjs';

const chapters = ['arrive', 'map', 'arrive', 'map', 'arrive'];
const requests = [];
globalThis.assistantResponses = { requests, release: null };
globalThis.fetch = async () => { throw new Error('真实网络请求不允许用于此回归'); };
globalThis[Symbol.for('inkstone.testTransports')] = {
  async lineCheckTransport(url, request) {
    const body = JSON.parse(request.body);
    const author = body.input.findLast(item => item.role === 'user');
    const { request: prompt } = JSON.parse(author.content);
    const used = body.input.filter(item => item.type === 'function_call_output').length;
    const call = chapterCall(chapters[used], 'call_' + (used + 1));
    requests.push({ url, method: request.method, body });
    if (prompt === '限流' || prompt === '超时') return Response.json({}, { status: prompt === '限流' ? 429 : 504 });
    if (prompt === '取消' || (prompt.includes('整理线索') && used)) {
      await new Promise(resolve => { globalThis.assistantResponses.release = resolve; });
    }
    if (prompt === '非法后修正' && used === 0) call.arguments = '{"id":"other-project"}';
    if (prompt === '全角回包' && used === 0) return Response.json(responsesFixture(body.model, '{「kind」:「message」,「text」:「进展正常，伏笔仍是「待埋设」。」}'));
    if (prompt === '坏格式' && used === 0) return Response.json(responsesFixture(body.model, '{「kind」:「message」,'));
    if ((prompt === '单次收尾' && used === 1) || (['两次收尾', '非法后修正'].includes(prompt) && used === 2)) {
      return Response.json(responsesFixture(body.model, prompt + '：已完成。'));
    }
    return Response.json({ ...responsesFixture(body.model), output: [call] });
  },
};
await import('../../src/desktop/main.mjs');
