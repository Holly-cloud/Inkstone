import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contextDock } from '../src/manuscript/chapter-context-view.js';
import { productionBatchControls, writingWorkflow } from '../src/manuscript/manuscript-view.js';
import { seed } from '../src/project/example-project.js';
import { formalProject } from '../src/project/formal-production.js';

test('正文入口提示只出现在正式档写作卡，资料浮层默认没有正文操作说明', () => {
  const formal = formalProject({ title: '正式档测试' });
  const free = seed.projects[0];
  const options = { state: { chapterFeedback: new Map() } };
  const hint = /这是正式档：请用下面的「采纳本章」「定稿本章」或「重写本章」按钮。/u;
  assert.match(writingWorkflow(formal, formal.chapters[0], options), hint);
  assert.doesNotMatch(productionBatchControls(formal, formal.chapters[0]), hint);
  assert.doesNotMatch(writingWorkflow(free, free.chapters[0], options), hint);
  assert.ok(contextDock(formal, formal.chapters[0]).includes('id="formal-context-action-hint" role="status"></p>'));
  const freeDock = contextDock(free, free.chapters[0]);
  assert.doesNotMatch(freeDock, /formal-context-action-hint|右侧「正式正文」/u);
  assert.match(freeDock, /编辑章纲/u);
});
