import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import executablePath from 'electron';
import { _electron as electron } from 'playwright-core';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { formalProject, formalBasis, nextFormalBatch, formalInput, formalTask, releaseFormalPlan } from '../../src/project/formal-production.js';
import { formalTransport } from '../../src/model-access/formal-stub.mjs';
import { runModel } from '../../src/model-access/service.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'assistant-paused-e2e-');
const profile = path.join(dir, 'profile');
let app;
try {
  const paused = formalProject({ title: '合成正式档暂停', genre: '悬疑', premise: '合成前提：选择的代价', intro: '', guide: '' }, 'formal60');
  const p = paused.production;
  p.pendingPlan = { id: 'candidate', status: 'draft', basePlanVersion: 0, basis: formalBasis(paused) };
  let batch;
  while ((batch = nextFormalBatch(paused))) {
    const { result } = JSON.parse(await runModel({ mode: 'live', model: 'stub' }, formalTask, formalInput(paused, batch), undefined, undefined, formalTransport));
    p.pendingPlan[batch.kind] = batch.kind === 'outlines' ? [...(p.pendingPlan.outlines ?? []), ...result] : result;
  }
  releaseFormalPlan(paused, JSON.stringify(p.pendingPlan));
  p.writingBatch = { id: 'paused-batch', planVersion: p.planVersion, chapterIds: [paused.chapters[0].id], cursor: 0, state: 'paused', usedCalls: 1, callLimit: 10, chapterUsed: 1, perChapterLimit: 10, parts: [], rewrite: false };
  seedDesktopFixture(profile, [paused]);
  app = await electron.launch({ executablePath, cwd: root, args: [root, '--user-data-dir=' + profile] });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openHomeProject(page, '合成正式档暂停');
  await page.locator('.nav [data-value=write]').click();
  await page.waitForSelector('.ai-button');
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('model:status');
    ipcMain.handle('model:status', () => ({ ok: true, value: { mode: 'live' } }));
    ipcMain.removeHandler('model:generate');
    ipcMain.handle('model:generate', (_event, _requestId, task, input) => {
      if (task !== 'assistant') throw new Error('Unexpected model task');
      return { ok: true, value: JSON.stringify({ kind: 'tool', tool: 'production-single', id: input.currentChapter }) };
    });
  });
  await page.reload();
  await openHomeProject(page, '合成正式档暂停');
  await page.locator('.nav [data-value=write]').click();
  if (!(await page.locator('#assistant-input').isVisible())) await page.click('.ai-button');
  await page.locator('#assistant-input').waitFor();
  const before = await page.evaluate(async () => (await window.zhijianDesktop.load()).value);
  await page.fill('#assistant-input', '开第一章');
  await page.locator('#composer [type=submit]').click();
  const replies = page.locator('.messages .message.system');
  await replies.filter({ hasText: '上一批正文生成已暂停' }).waitFor({ timeout: 8000 });
  const text = await replies.last().innerText();
  assert.match(text, /上一批正文生成已暂停/);
  assert.match(text, /继续正文生成/);
  assert.equal(text.includes('已核对助手操作'), false);
  assert.equal(await page.locator('#dialog[open]').count(), 0, '被拦下时不弹确认框');
  await page.waitForSelector('#assistant-task[data-task-state="done"]');
  assert.equal(await page.evaluate(async () => (await window.zhijianDesktop.load()).value), before, '被拦下不改作品');
  assert.deepEqual(errors, []);
  console.log('✓ 正式档：暂停批次下助手提议单章生成时给出下一步，不静默停在已核对');
} finally {
  try { await app?.close(); } finally { cleanup(); }
}
