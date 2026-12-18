import { readFileSync, writeFileSync } from 'node:fs';
import * as formal from '../../src/model-access/formal-stub.mjs';
import { failTransport, transportFailureCases } from './transport-failures.mjs';
import { trialTransport } from '../../src/model-access/trial-stub.mjs';
import { migrationTransport as migrationStubTransport } from './migration-stub.mjs';

let invalidThenBadUsed = false;
let handoffFailedOnce = false;
let complianceFallbackUsed = false;
let complianceMixedMode = '', complianceMixedCalls = 0;
let techniqueCalls = 0, assistantCalls = 0;
globalThis[Symbol.for('inkstone.testTransports')] = { ...formal, migrationTransport: migrationStubTransport,
async techniqueTransport(_endpoint, options) {
  const input = JSON.parse(JSON.parse(options.body).messages.at(-1).content);
  techniqueCalls += 1;
  const item = (quote) => ({ title: '公开验伪反打', scope: 'scene', type: '认知反转', tags: ['逆袭'],
    logic: { setup: '众人以为主角偷了东西', expectation: '读者等主角拿出证据', pressure: '对手当众加码', emotion: ['受压', '释放'], trigger: '出现可核验凭据', payoff: '主角让对手亲手验证', change: '关系反转', hook: '更大对手出现', rhythm: [25, 25, 30, 20], lengthHint: '800–1500 字', formula: '建立偏见→反向举证→改变关系' },
    avoid: ['示例禁词'], evidence: [{ paragraph: 1, quote }] });
  const text = input.paragraphs?.[0]?.text || '';
  if (process.env.ZHIJIAN_TECHNIQUE_STUB === 'repair-once' && techniqueCalls === 1) {
    return Response.json({ choices: [{ message: { content: JSON.stringify({ items: [item('伪造的原文短引没有出现')] }) }, finish_reason: 'stop' }] });
  }
  const quote = text.slice(0, Math.min(16, text.length));
  const items = quote ? [item(quote)] : [];
  if (process.env.ZHIJIAN_TECHNIQUE_STUB === 'repair-once') items.push(item('伪造的原文短引没有出现'));
  return Response.json({ choices: [{ message: { content: JSON.stringify({ items }) }, finish_reason: 'stop' }] });
},
async draftTransport(_endpoint, options) {
  const body = JSON.parse(options.body);
  const input = JSON.parse(body.messages.at(-1).content);
  if (process.env.ZHIJIAN_DRAFT_PROBE) { try { writeFileSync(process.env.ZHIJIAN_DRAFT_PROBE, JSON.stringify(input)); } catch {} }
  const text = input.rewrite === true ? '整章重写后的新正文：林岚把旧信放回抽屉，推门走进雨里。' : '她沿着栈桥走到尽头，把信折好放进口袋。';
  return Response.json({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
},
async assistantTransport(_endpoint, options) {
  const body = JSON.parse(options.body);
  let input = null;
  try { input = JSON.parse(body.messages.at(-1).content); } catch {}
  const mode = process.env.ZHIJIAN_ASSISTANT_STUB || '';
  if (mode === 'list-techniques' && input?.request?.includes('写入重合')) {
    return Response.json({ choices: [{ message: { content: JSON.stringify({ kind: 'tool', tool: 'save-manuscript', id: input.currentChapter, fields: { body: '开头。雨夜旧港的钟楼响了三声，林岚把父亲留下的旧信放进铁盒，信纸边缘还留着潮气。' } }) }, finish_reason: 'stop' }] });
  }
  if (mode === 'list-techniques' && input?.request?.includes('列出本作品')) {
    assistantCalls += 1;
    const text = assistantCalls === 1 ? JSON.stringify({ kind: 'tool', tool: 'list-techniques' }) : JSON.stringify({ kind: 'message', text: '本作品技法卡：公开验伪反打（认知反转，已启用）。' });
    return Response.json({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
  }
  return Response.json({ choices: [{ message: { content: JSON.stringify({ kind: 'message', text: '好的。' }) }, finish_reason: 'stop' }] });
},
async formalTransport(endpoint, options) {
  const mode = process.env.ZHIJIAN_FORMAL_STUB;
  // 主岗位回不合规文本（syntax），基础岗位回合法 JSON 但字段不全（structure）；slow 版本拖慢基础岗位以便看到降级进行中的提示。
  if (mode === 'compliance-fallback-mixed' || mode === 'compliance-fallback-mixed-slow') {
    if (complianceMixedMode !== mode) { complianceMixedMode = mode; complianceMixedCalls = 0; }
    complianceMixedCalls += 1;
    if (complianceMixedCalls === 1) {
      return Response.json({ choices: [{ message: { content: '好的，先说明一下这次叙事段的思路，稍后再给正式结果。' }, finish_reason: 'stop' }] });
    }
    if (mode === 'compliance-fallback-mixed-slow') await new Promise((resolve) => setTimeout(resolve, 1800));
    return Response.json({ choices: [{ message: { content: JSON.stringify({ result: [{ id: 'segment-missing', title: '缺字段' }] }) }, finish_reason: 'stop' }] });
  }
  if (mode === 'compliance-fallback-once' && !complianceFallbackUsed) {
    complianceFallbackUsed = true;
    return Response.json({ choices: [{ message: { content: '好的，先说明一下这次故事骨架的思路，稍后再给正式结果。' }, finish_reason: 'stop' }] });
  }
  if (mode === 'invalid-response' || mode === 'invalid-response-once') {
    if (mode === 'invalid-response-once') process.env.ZHIJIAN_FORMAL_STUB = '';
    return new Response('<html><body>Bad Gateway</body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
  }
  if (mode === 'invalid-then-bad' && !invalidThenBadUsed) {
    invalidThenBadUsed = true;
    return new Response('<html><body>Bad Gateway</body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
  }
  const response = await formal.formalTransport(endpoint, options);
  const input = JSON.parse(JSON.parse(options.body).messages[1].content);
  if (mode === 'invalid-then-bad' && input.kind === 'timeline' && response.ok) {
    const payload = await response.json(), message = payload.choices[0].message;
    const { result } = JSON.parse(message.content);
    result.events[0].day = 0;
    message.content = JSON.stringify({ result });
    return Response.json(payload);
  }
  if (input.title === '离线 world 回包' && input.kind === 'world' && response.ok) {
    const mode = process.env.ZHIJIAN_FORMAL_STUB;
    const sample = mode === 'world-valid' ? 'valid' : !input.errors ? 'bad-1'
      : /第 909 个字符附近.*完整重发当前批次.*不要只补片段/u.test(input.errors[0]) ? mode === 'world-twice' ? 'bad-2' : 'valid' : null;
    const payload = await response.json();
    payload.choices[0].message.content = sample ? readFileSync(new URL('formal-world-' + sample + '.txt', import.meta.url), 'utf8') : '{}';
    return Response.json(payload);
  }
  if (input.title === '潮门 · 伏笔回灌' && input.kind === 'timeline' && response.ok) {
    const payload = await response.json(), message = payload.choices[0].message;
    const { result } = JSON.parse(message.content);
    const foreign = '12345678-aaaa-4321-bbbb-1234567890ab';
    const thread = { ...result.threads[0], id: 'archive', title: '旧台图上的后院库房' };
    for (let i = 2; i <= 5; i++) result.threads.push({ ...thread, id: 'archive-' + i });
    if (input.errors?.some(error => /第 6 条伏笔「旧台图上的后院库房」.*回收章节不在本书章序内.*payoffId/u.test(error))) thread.setupId = foreign;
    else thread.payoffId = foreign;
    result.threads.push(thread);
    message.content = JSON.stringify({ result });
    return Response.json(payload);
  }
  if (input.title !== '潮门 60 · 文案回归' || input.kind !== 'story' || !response.ok) return response;
  const payload = await response.json();
  const message = payload.choices[0].message;
  const { result } = JSON.parse(message.content);
  if (!input.errors?.some(error => error.includes('含内部 ID，需重写：story.opening'))) result.opening = '从 ' + input.chapters[0] + ' 开始查账。';
  else result.opening = '从「' + input.chapterNames[input.chapters[0]] + '」开始查账，第 12 次记录出错。';
  message.content = JSON.stringify({ result });
  return Response.json(payload);
}, async formalWritingTransport(endpoint, options) {
  const scenario = transportFailureCases.find(([mode]) => process.env.ZHIJIAN_FORMAL_STUB === 'transport-' + mode);
  return scenario ? failTransport(scenario[0], scenario[3], scenario[4]) : formal.formalWritingTransport(endpoint, options);
}, async formalHandoffTransport(endpoint, options) {
  if (process.env.ZHIJIAN_FORMAL_STUB === 'prose-repair-handoff-fail-once' && !handoffFailedOnce) {
    handoffFailedOnce = true;
    return new Response('<html><body>Bad Gateway</body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
  }
  return formal.formalHandoffTransport(endpoint, options);
}, async revisionTransport(_endpoint, options) {
  const input = JSON.parse(JSON.parse(options.body).messages.at(-1).content);
  const suffix = input.history.some(row => row.changes.some(change => change.rejectReason === '保留原意')) ? '［已采纳拒绝反馈］' : '［段落修订］';
  const changes = input.target.map(para => ({ paraId: para.id, before: para.text, after: para.text + suffix, reason: `依照批注 ${input.annotation.id} 的具体要求修订这段正文。` }));
  return Response.json({ choices: [{ message: { content: JSON.stringify({ changes }) } }] });
}, trialTransport, formalModel: 'formal-stub', trialModel: 'trial20-stub' };
await import('../../src/desktop/main.mjs');
