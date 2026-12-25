import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contextDock } from '../src/manuscript/chapter-context-view.js';
import { writingWorkflow } from '../src/manuscript/manuscript-view.js';
import { seed } from '../src/project/example-project.js';
import { formalProject } from '../src/project/formal-production.js';

test('正文说明只收在正式写作台的问号里，资料浮层默认没有正文操作说明', () => {
  const formal = formalProject({ title: '正式档测试' });
  const free = seed.projects[0];
  const options = { state: { chapterFeedback: new Map() } };
  const hint = /生成完成后会先做基础校验，通过就自动把结果写为最新正文/u;
  const html = writingWorkflow(formal, formal.chapters[0], options);
  assert.match(html.match(/<details class="console-help">.*?<\/details>/u)[0], hint);
  assert.match(html, /0 \/ 2,500/u);
  assert.match(html, /尾章完成后可用/u);
  assert.doesNotMatch(html, /待审稿|通过审阅|收口本批/u);
  assert.equal((html.match(/class="button console-main/gu) ?? []).length, 1);
  assert.match(html, /class="console-actions console-range" role="group" aria-label="批量生成"/u);
  assert.ok(html.indexOf('console-primary') < html.indexOf('console-actions'), '主操作在次级按钮组之前');
  assert.doesNotMatch(html, /console-links|console-text/u);
  assert.doesNotMatch(writingWorkflow(free, free.chapters[0], options), hint);
  assert.ok(contextDock(formal, formal.chapters[0]).includes('id="formal-context-action-hint" role="status"></p>'));
  const freeDock = contextDock(free, free.chapters[0]);
  assert.doesNotMatch(freeDock, /formal-context-action-hint|右侧「正式正文」/u);
  assert.match(freeDock, /编辑写作安排/u);
});
