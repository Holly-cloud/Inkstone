import { responsesFixture, responsesStreamEvents, sseResponse } from './responses-fixture.mjs';

globalThis.diagnosisRequests = [];
globalThis[Symbol.for('inkstone.testTransports')] = {
  async lineCheckTransport(url, request) {
    const body = JSON.parse(request.body);
    globalThis.diagnosisRequests.push({ url, method: request.method, body, headers: request.headers });
    if (globalThis.diagnosisRequests.length === 3) return Response.json({ error: request.headers.Authorization }, { status: 401 });
    if (body.contents) return Response.json({ modelVersion: 'gemini-4-neon', candidates: [{ content: { parts: [{ text: 'OK' }] } }] });
    if (body.stream) return sseResponse(responsesStreamEvents(body.model, 'OK'));
    return Response.json(responsesFixture(body.model, 'OK'));
  },
};
await import('../../src/desktop/main.mjs');
