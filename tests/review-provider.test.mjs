import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { seed } from '../src/project/example-project.js';
import { REVISE_TASK } from '../src/review/zhijian-provider.mjs';
import { openReview, runReviewOp, reviewOf } from '../src/review/bridge.mjs';

function workspace() {
  const project = structuredClone(seed.projects[0]);
  return { projects: [project], projectId: project.id, chapterId: project.chapters[0].id };
}

// 用一个假的桌面通道代替真实 IPC：不发任何网络请求，只验证 provider 把输入交给纸间任务表并解析返回。
function stubDesktop(reply) {
  const calls = [];
  globalThis.zhijianDesktop = {
    generate: async (requestId, task, input) => {
      calls.push({ requestId, task, input });
      return { ok: true, value: typeof reply === 'function' ? reply(input) : reply };
    },
    cancel: async () => {}
  };
  return calls;
}

function planFor(input, overrides = {}) {
  const target = input.target[0];
  return JSON.stringify({
    changes: [{ paraId: target.id, kind: 'primary', before: target.text, after: target.text + '她没有回头。', reason: '批注 ' + input.annotation.id + '（文风或 AI 味）说明「太像 AI 写的」；删掉模板化的收尾。' }],
    impact: { primary: [target.id], collateral: [], summary: '主改 1 段' },
    cannotSatisfy: null,
    needsWiderScope: false,
    ...overrides
  });
}

test('默认走纸间线路：任务名是 revise，输入原样交给纸间，提案进暂存区', async () => {
  const db = workspace();
  const calls = stubDesktop((input) => planFor(input));
  try {
    const target = openReview(db, db.chapterId).chapter.paragraphs[1].id;
    const created = await runReviewOp(db, db.chapterId, 'createAnnotation', { type: 'style', startParaId: target, endParaId: target, note: '太像 AI 写的' });
    const body = db.projects[0].chapters[0].body;
    const generated = await runReviewOp(db, db.chapterId, 'generateProposal', { annotationId: created.data.annotationId });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].task, REVISE_TASK);
    assert.equal(calls[0].input.annotation.id, created.data.annotationId);
    assert.equal(calls[0].input.target[0].id, target);
    assert.ok(calls[0].input.sceneBrief, '带场景简报');
    const proposal = reviewOf(db.projects[0]).proposals.find((item) => item.id === generated.data.proposalId);
    assert.equal(proposal.providerId, 'zhijian');
    assert.equal(proposal.changes.length, 1);
    assert.equal(db.projects[0].chapters[0].body, body, '未经接受，正文不变');
  } finally {
    delete globalThis.zhijianDesktop;
  }
});

test('模型返回的不是 JSON：报错，正文与提案都不变', async () => {
  const db = workspace();
  stubDesktop('这不是 JSON');
  try {
    const target = openReview(db, db.chapterId).chapter.paragraphs[1].id;
    const created = await runReviewOp(db, db.chapterId, 'createAnnotation', { type: 'style', startParaId: target, endParaId: target, note: '测试批注' });
    await assert.rejects(() => runReviewOp(db, db.chapterId, 'generateProposal', { annotationId: created.data.annotationId }), /方案格式不正确/);
    assert.equal(reviewOf(db.projects[0]).proposals.length, 0);
  } finally {
    delete globalThis.zhijianDesktop;
  }
});

test('超出范围的改动不落成提案，只给说明', async () => {
  const db = workspace();
  stubDesktop((input) => {
    const target = input.target[0];
    const far = input.context.after[1];
    return JSON.stringify({
      changes: [
        { paraId: target.id, kind: 'primary', before: target.text, after: target.text + '改。', reason: '批注 ' + input.annotation.id + '（文风或 AI 味）说明「测试」；改写本段。' },
        { paraId: far.id, kind: 'collateral', before: far.text, after: far.text + '改。', reason: '批注 ' + input.annotation.id + '（文风或 AI 味）说明「测试」；改写远处。' }
      ],
      impact: { primary: [target.id], collateral: [far.id], summary: '' },
      cannotSatisfy: null,
      needsWiderScope: false
    });
  });
  try {
    const target = openReview(db, db.chapterId).chapter.paragraphs[1].id;
    const created = await runReviewOp(db, db.chapterId, 'createAnnotation', { type: 'style', startParaId: target, endParaId: target, note: '测试' });
    const generated = await runReviewOp(db, db.chapterId, 'generateProposal', { annotationId: created.data.annotationId });
    const proposal = reviewOf(db.projects[0]).proposals.find((item) => item.id === generated.data.proposalId);
    assert.equal(proposal.changes.length, 0);
    assert.equal(proposal.needsWiderScope, true);
    assert.match(proposal.cannotSatisfy, /超出连带上限/);
  } finally {
    delete globalThis.zhijianDesktop;
  }
});

test('空话理由被拦下', async () => {
  const db = workspace();
  stubDesktop((input) => {
    const target = input.target[0];
    return JSON.stringify({
      changes: [{ paraId: target.id, kind: 'primary', before: target.text, after: target.text + '改。', reason: '更自然。' }],
      impact: { primary: [target.id], collateral: [], summary: '' },
      cannotSatisfy: null,
      needsWiderScope: false
    });
  });
  try {
    const target = openReview(db, db.chapterId).chapter.paragraphs[1].id;
    const created = await runReviewOp(db, db.chapterId, 'createAnnotation', { type: 'style', startParaId: target, endParaId: target, note: '测试批注' });
    await assert.rejects(() => runReviewOp(db, db.chapterId, 'generateProposal', { annotationId: created.data.annotationId }), /没有指向具体约束/);
    assert.equal(reviewOf(db.projects[0]).proposals.length, 0);
  } finally {
    delete globalThis.zhijianDesktop;
  }
});

test('模拟网关：真实 provider 经纸间模型调用拿到提案并进入暂存区', async () => {
  const { runModel } = await import('../src/model-access/service.mjs');
  const seen = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      const payload = JSON.parse(body);
      seen.push(payload);
      const input = JSON.parse(payload.messages[1].content);
      const target = input.target[0];
      const plan = {
        changes: [{ paraId: target.id, kind: 'primary', before: target.text, after: target.text + '她没有回头。', reason: '批注 ' + input.annotation.id + '（文风或 AI 味）说明「太像 AI 写的」；删掉模板化的收尾。' }],
        impact: { primary: [target.id], collateral: [], summary: '主改 1 段' },
        cannotSatisfy: null,
        needsWiderScope: false
      };
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) }, finish_reason: 'stop' }] }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const config = { mode: 'live', model: 'mock-model', endpoint: 'http://127.0.0.1:' + server.address().port + '/v1/chat/completions', key: 'test-key' };
  globalThis.zhijianDesktop = {
    generate: async (requestId, task, input) => ({ ok: true, value: await runModel(config, task, input) }),
    cancel: async () => {}
  };
  try {
    const db = workspace();
    const target = openReview(db, db.chapterId).chapter.paragraphs[1].id;
    const created = await runReviewOp(db, db.chapterId, 'createAnnotation', { type: 'style', startParaId: target, endParaId: target, note: '太像 AI 写的' });
    const body = db.projects[0].chapters[0].body;
    const generated = await runReviewOp(db, db.chapterId, 'generateProposal', { annotationId: created.data.annotationId });
    assert.equal(seen.length, 1);
    assert.match(seen[0].messages[0].content, /修订助手/);
    const proposal = reviewOf(db.projects[0]).proposals.find((item) => item.id === generated.data.proposalId);
    assert.equal(proposal.providerId, 'zhijian');
    assert.equal(proposal.changes.length, 1);
    assert.equal(proposal.changes[0].after, proposal.changes[0].before + '她没有回头。');
    assert.equal(db.projects[0].chapters[0].body, body, '未经接受，正文不变');
  } finally {
    delete globalThis.zhijianDesktop;
    server.close();
  }
});
