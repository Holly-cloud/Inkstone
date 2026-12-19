import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { _electron as electron } from 'playwright-core';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, openPage, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { formalBasis, formalProject } from '../../src/project/formal-production.js';
import { formalWritingInput, writingFingerprint } from '../../src/project/formal-writing.js';
import { lineConfig, lineFor } from '../../src/model-access/routes.js';

const root = resolve(fileURLToPath(new URL('../../',import.meta.url)));
// 横向标签与真实批次一一对应：每个标签直接显示候选内容或空态。
const results = [
  ['story', /7\/7 项/u, '核心主题', /承担|代价/u],
  ['world', /条设定.*条关系/u, '人物', /许灯.*宁舟/su],
  ['timeline', /件事.*条伏笔/u, '按故事发生顺序', /发现半枚印章.*完成返港交接/su],
  ['volumes', /\d+ 卷/u, '潮门开局', /开篇.*推进证据链|全书收束/su],
  ['segments', /卷.*段/u, '疑案开局', /第 1–20 章/su],
  ['outlines', /章已有安排/u, '第 1 章', /核验第 1 份港务记录/su],
];
async function checkResults(page, badge, empty = false) {
  await page.locator('.page-rail-item[data-value="results"]').click();
  for (const [kind, summary, detail, body] of results) {
    await page.locator('.prep-tab[data-value="' + kind + '"]').click();
    const panel = page.locator('#formal-results-card .prep-content');
    await panel.waitFor();
    if (empty) {
      await page.locator('.prep-tab[data-value="' + kind + '"]').getByText('未开始').waitFor();
      await panel.getByText('这一批还没开始，完成后会立即出现在这里。').waitFor();
    } else {
      await panel.locator('.badge').filter({ hasText: badge }).waitFor();
      assert.match(await panel.innerText(), summary);
      await panel.getByText(detail).first().waitFor();
      assert.match(await panel.innerText(), body);
    }
  }
  // 看完产出回到筹备组，后面的筹备操作都在那张卡上。
  await page.locator('.page-rail-item[data-value="prep"]').click();
}
for (const count of [20,60,80]) test('桌面正式档 '+count+' 章准备到放行', {timeout:60000}, async()=>{
  const {dir,cleanup}=trialTemp(root,'formal-e2e-');
  const profile=join(dir,'Inkstone');
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_TRIAL_.*|WRITING_AI_.*)$/iu.test(k)));
  let app;
  const launch=async()=>{
    app=await electron.launch({executablePath:(await import('electron')).default,args: [join(root, "tests/fixtures/transport-entry.mjs"), '--inkstone-test-transports', '--user-data-dir='+profile],env,cwd:root});
    assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile);
    await app.evaluate(()=>{globalThis.fetch=()=>{throw new Error('专项验收禁止联网');};});
    const page = await app.firstWindow();
    page.setDefaultTimeout(5000);
    return page;
  };
  try {
    // 首次启动由 formal-chain-start-e2e 覆盖：这里先验新建对话框，
    // 再用隔离库里同款作品验证逐批按钮与手动放行的退路。
    const title = '潮门 ' + count + (count === 60 ? ' · 文案回归' : '');
    const seed = formalProject({title,genre:'悬疑',premise:'选择的代价',defaultGoal:2600},'formal'+count);
    const known = seed.chapters[0].id, unknown = '12345678-aaaa-4321-bbbb-1234567890ab';
    if (count === 60) {
      const story = { proposition:'选择有代价', conflict:'海潮即将淹没通道', stakes:'错过机会就失去返航窗口', opening:'从 ' + known + ' 到 ' + unknown + '：第 12 号记账册失踪。', turningPoint:'值班员改变了主意', climax:'打开闸门接回船员', ending:'失联船安然返港', closed:true, looseEnds:[] };
      Object.assign(seed.production, { phase:'plan', pendingPlan:{ story, basis:formalBasis(seed), basePlanVersion:0 } });
    }
    const boundary = count === 80 ? formalProject({title:'80 章预算边界', genre:'悬疑', premise:'选择的代价'}, 'formal80') : null;
    if (boundary) boundary.production.usedCalls = 83;
    seedDesktopFixture(profile, boundary ? [seed, boundary] : [seed]);
    // 60 章场景验证校验回灌，固定岗位与基础岗位同线路以保留原有同线修订流程。
    if (count === 60) writeFileSync(join(profile, 'app-config.json'), JSON.stringify({ roleLines: { plan: 'deepseek' } }), 'utf8');
    let page=await launch();
    // preload.load resets the renderer's CAS baseline; observe the isolated database independently.
    const load = () => {
      const db = new DatabaseSync(join(profile,'writing.sqlite'),{readOnly:true});
      try {
        const data = JSON.parse(db.prepare('SELECT snapshot FROM workspace WHERE id=1').get().snapshot);
        return data.projects.find(book => book.id === data.projectId);
      } finally { db.close(); }
    };
    await page.click('.home [data-action="new-project"]');
    await page.getByRole('radio', { name: '计划写作 · ' + count + ' 章' }).check();
    await page.waitForFunction(() => { const node = document.getElementById('dialog'); return node && !node.classList.contains('is-resizing') && node.dataset.creationLayout === 'wide'; });
    assert.equal(await page.locator('[data-mode-hint], [data-call-hint], details, summary, [name="defaultGoal"], [name="callLimit"], [name="intro"]').count(), 0);
    assert.ok(await page.locator('.create-ext').isVisible());
    assert.ok(await page.getByRole('textbox', { name: '全书写作指导' }).isVisible());
    const creationBox = await page.locator('#dialog').evaluate(node => { const r = node.getBoundingClientRect(); return { w: Math.round(r.width), cx: (r.left + r.right) / 2, inner: innerWidth }; });
    assert.equal(creationBox.w, 840);
    assert.ok(Math.abs(creationBox.cx - creationBox.inner / 2) <= 1, JSON.stringify(creationBox));
    await page.fill('[name="title"]','潮门 '+count);
    await page.fill('[name="genre"]','悬疑');
    await page.fill('[name="premise"]','选择的代价');
    assert.equal(await page.locator('[name="formalConsent"]').count(),0);
    await page.getByRole('button',{name:'取消',exact:true}).click();
    if (boundary) {
      await openHomeProject(page, boundary.title);
      await page.click('[data-action="production-run"]');
      await page.locator('#dialog').getByRole('button', {name:'准备下一批', exact:true}).click();
      await page.locator('.preparation-progress').filter({ hasText: 'AI 已用 84 / 84 次' }).waitFor();
      await page.locator('[data-action="production-pause"]').waitFor({state:'hidden'});
      assert.equal(load().production.usedCalls, 84);
      assert.ok(load().production.pendingPlan.story);
      assert.equal(await page.locator('[data-action="production-run"]').count(), 0);
      await page.locator('.preparation-blocker').filter({ hasText: 'AI 生成次数已用完' }).waitFor();
      await page.locator('[data-action="home"]').first().click();
    }
    await openHomeProject(page, title);
    await page.locator('.page-rail[aria-label="写作准备分组"]').waitFor();
    assert.equal(load().production.phase, count === 60 ? 'plan' : 'setup');
    if (count === 80) {
      const before = load();
      await checkResults(page, '暂无结果', true);
      assert.deepEqual(load(), before);
      for (const [view, copy] of [
        ['threads', /准备完成并定稿后，如有伏笔安排/u],
        ['outline', /每章写作安排将在准备完成并定稿后显示/u],
      ]) {
        await openPage(page, view);
        const content = page.locator('.page');
        await content.getByText(copy).first().waitFor();
        assert.equal(await content.locator('[data-action="edit-entry"], [data-action="edit-thread"], [data-action="add-chapter"], [data-action="edit-chapter"], [data-action^="reorder-"]').count(), 0);
        await content.getByRole('button', { name: '编辑作品', exact: true }).press('Enter');
        assert.equal(await page.locator('#dialog [name="premise"]').inputValue(), before.premise);
        await page.keyboard.press('Escape');
      }
      await page.locator('.nav [data-value="write"]').press('Enter');
      await page.getByText('写作计划定稿后才能生成正文。').waitFor();
      assert.equal(await page.locator('#formal-preparation-card').count(), 0);
      await page.locator('.nav [data-value=project]').click();
      await page.locator('.page-rail-item[data-value="prep"]').click();
      assert.deepEqual(load(), before);
    }
    if (count === 60) {
      await page.locator('.page-rail-item[data-value="results"]').click();
      await page.locator('.prep-tab[data-value="story"]').click();
      const storyPanel = page.locator('#formal-results-card .prep-content');
      assert.match(await storyPanel.innerText(), /开局[\s\S]*从 第 1 章 到 未知条目：第 12 号记账册失踪。/u);
      await page.locator('.page-rail-item[data-value="prep"]').click();
      await page.locator('.preparation-blocker').filter({ hasText: '含内部 ID，需重写' }).waitFor();
      const shown = await page.locator('.page-shell').innerText();
      assert.ok(!shown.includes(known) && !shown.includes(unknown));
      assert.ok(load().production.pendingPlan.story.opening.includes(known));
      assert.equal(await page.locator('[data-action="production-release"]').count(), 0);
      await page.screenshot({path:join(root,'tests','artifacts','formal-copy-uuid.png')});
    }
    assert.equal(await page.locator('[data-action="continue"]').count(),0);
    assert.equal(await page.locator('[data-action="production-release"]').count(),0);
    await page.click('[data-action="model-settings"]');
    await page.check('#developer-mode');
    await page.locator('[data-action="model-traces"]').waitFor();
    await page.click('#dialog .dialog-head [data-action="close-dialog"]');
    const n=5+count/5;
    const offset = count === 60 ? 1 : 0;
    for(let i=0;i<n;i++){
      const run = i === 0 && offset ? page.locator('[data-action="production-restart"]') : page.getByRole('button', { name: '准备下一批', exact: true });
      await run.click();
      const dialog=page.locator('#dialog');
      assert.match(await dialog.innerText(), /本次最多.*全作/su);
      assert.doesNotMatch(await dialog.innerText(), /作品编号|发送范围/u);
      assert.match(await dialog.locator('.dialog-details').textContent(), /作品编号：.*阶段：.*批次：.*发送范围：/su);
      if(i===0){
        await dialog.getByRole('button',{name:'取消',exact:true}).click();
        assert.equal((await load()).production.usedCalls,0);
        await run.click();
      }
      await dialog.getByRole('button',{name:i === 0 && offset ? '用当前资料重新生成' : '准备下一批',exact:true}).click({timeout:4000});
      const calls = i + 1 + offset + (i >= 4 ? count / 20 - 1 : 0);
      const progress = page.locator('.preparation-progress').filter({hasText: new RegExp('^AI 已用 ' + calls + ' \\/ ')});
      await progress.waitFor();
      await page.locator('[data-action="production-pause"]').waitFor({state:'hidden'});
      await page.locator('[data-saved]',{hasText:'已保存到本地'}).waitFor();
      assert.equal(load().production.attempt,undefined);
      if(i===5){
        const exit=once(app.process(),'exit');
        const killed = spawnSync('taskkill', ['/PID', String(app.process().pid), '/T', '/F'], { encoding: 'utf8' });
        assert.equal(killed.status, 0, killed.stderr);
        await exit;
        page=await launch();
        await openHomeProject(page, title);
        await page.locator('.page-rail[aria-label="写作准备分组"]').waitFor();
        await page.locator('.page-rail-item[data-value="results"]').click();
        await page.locator('.prep-tab[data-value="outlines"]').click();
        await page.locator('#formal-results-card .prep-content').getByText(/5\/\d+ 章已有安排/u).waitFor();
        await page.locator('.page-rail-item[data-value="prep"]').click();
      }
      const book=await load();
      assert.equal(book.production.usedCalls,calls);
      if (i === 0 && offset) assert.equal(book.production.pendingPlan.story.opening, '从「第 1 章」开始查账，第 12 次记录出错。');
      assert.equal(book.production.phase,'plan');
      assert.equal(book.entries.length,0);
      assert.ok(book.chapters.every(c=>!c.beat&&!c.body));
    }
    const pendingPath = join(dir, 'pending.json');
    const readyPath = join(dir, 'ready.json');
    const stalePath = join(dir, 'stale.json');
    const exportBook = async filePath => {
      await app.evaluate(({dialog}, path) => { dialog.showSaveDialog = async () => ({canceled:false,filePath:path}); }, filePath);
      await page.click('.export-button');
      const done = page.locator('#toast', {hasText:'导出已完成'}).waitFor();
      await page.click('[data-action="download"][data-value="json"]');
      await done;
      return JSON.parse(readFileSync(filePath, 'utf8'));
    };
    const importBook = async filePath => {
      await app.evaluate(({dialog}, path) => { dialog.showOpenDialog = async () => ({canceled:false,filePaths:[path]}); }, filePath);
      await page.click('[data-action="switcher"]');
      await page.click('dialog[open] [data-action="import"]');
      await page.click('dialog[open] [data-action="import-file"]');
      await page.getByText(/冲突保留副本 1 部/u).waitFor();
      await page.getByRole('button', {name:'导入为新作品', exact:true}).click();
      await page.locator('dialog[open]').waitFor({state:'hidden'});
      return load();
    };
    const pending = await exportBook(pendingPath);
    assert.deepEqual(pending.production.pendingPlan, load().production.pendingPlan);
    const beforeReading = load().production;
    await checkResults(page, '候选 · 待定稿');
    assert.deepEqual(load().production, beforeReading, '读取候选不写库、不增加调用');
    if (count === 60) {
      await page.locator('.page-rail-item[data-value="results"]').click();
      await page.locator('.prep-tab[data-value="story"]').click();
      mkdirSync(join(root, '.tmp', 'preparation-evidence'), { recursive: true });
      await page.screenshot({ path: join(root, '.tmp', 'preparation-evidence', 'page-shell.png'), fullPage: true });
      await page.locator('.page-rail-item[data-value="prep"]').click();
      const card = page.locator('#formal-preparation-card');
      assert.match(await card.innerText(), /AI 将使用哪些内容/u, '发送范围收在折叠块里');
      assert.equal(await card.locator('.preparation-state').innerText(), '已生成，等待定稿');
      assert.equal(await card.locator('.preparation-progress').innerText(), 'AI 已用 20 / 90 次');
      assert.equal(await card.locator('.preparation-blocker').count(), 0);
      assert.equal(await card.locator('.button.primary').count(), 0, '定稿主按钮只在生成结果页');
      await page.locator('.page-rail-item[data-value="results"]').click();
      const resultCard = page.locator('#formal-results-card');
      assert.equal(await resultCard.locator('.prep-footer .button.primary').count(), 1);
      assert.equal(await resultCard.locator('.prep-footer .button.primary').innerText(), '定稿并使用');
      mkdirSync(join(root, '.tmp', 'formal-chain-evidence'), { recursive: true });
      await page.screenshot({ path: join(root, '.tmp', 'formal-chain-evidence', '05-ready-to-release.png') });
    }
    await page.locator('.page-rail-item[data-value="results"]').click();
    await page.click('[data-action="production-release"]');
    await page.locator('#dialog').getByRole('button',{name:'定稿并使用',exact:true}).click();
    await page.getByRole('button', { name: '去写正文', exact: true }).click();
    const writing = page.locator('.writing-control');
    await writing.getByText(new RegExp('全书 0/' + count + ' 章')).waitFor();
    assert.doesNotMatch(await writing.innerText(), /计划 v1|放行/u, '正文页不夹筹备信息');
    assert.equal(await writing.locator('[data-action="production-all"]').isEnabled(),true);
    await page.locator('[data-action="production-pause"]').waitFor({state:'hidden'});
    await page.locator('[data-saved]',{hasText:'已保存到本地'}).waitFor();
    const book=await load();
    assert.equal(book.production.phase,'ready');
    assert.equal(book.production.planVersion,1);
    assert.equal(book.production.pendingPlan,null);
    assert.equal(book.production.plan.segments.length,count/20);
    assert.ok(book.chapters.every(c=>c.goal===2600&&c.writingBrief&&!c.body));
    await page.locator('.nav [data-value="project"]').click();
    await checkResults(page, '写作计划 第 1 版');
    assert.deepEqual(load().production, book.production, '读取已发布计划不写库、不增加调用');
    const ready = await exportBook(readyPath);
    assert.deepEqual(ready.production.plan, book.production.plan);
    const fresh = await importBook(pendingPath);
    assert.notEqual(fresh.id, pending.id);
    assert.equal(fresh.production.planVersion, 0);
    assert.deepEqual({ ...fresh.production.pendingPlan, basis: pending.production.pendingPlan.basis }, pending.production.pendingPlan);
    await page.locator('.page-rail-item[data-value="results"]').click();
    assert.equal(await page.locator('[data-action="production-release"]').isEnabled(), true);

    writeFileSync(stalePath, JSON.stringify({ ...pending, premise: pending.premise + '（作者修改）' }), 'utf8');
    const stale = await importBook(stalePath);
    assert.deepEqual(stale.production.pendingPlan, pending.production.pendingPlan);
    assert.equal(stale.production.planVersion, 0);
    await page.locator('.preparation-blocker').filter({ hasText: '候选依据已变化，旧候选不可发布。' }).waitFor();
    await page.locator('.page-rail-item[data-value="results"]').click();
    assert.equal(await page.locator('[data-action="production-release"]').isDisabled(), true);
    assert.ok(stale.chapters.every(chapter => !chapter.body && !chapter.beat));

    // A different title forces the ready backup down the conflict-copy path instead of duplicate detection.
    writeFileSync(readyPath, JSON.stringify({ ...ready, title: ready.title + '（备份副本）' }), 'utf8');
    const restored = await importBook(readyPath);
    assert.deepEqual(restored.production, ready.production);
    const planFields = ({ beat, writingBrief, segmentId, planVersion, planMeta }) => ({ beat, writingBrief, segmentId, planVersion, planMeta });
    assert.deepEqual(restored.chapters.map(planFields), ready.chapters.map(planFields));
    const traces=await page.evaluate(async()=>(await window.zhijianDesktop.modelTraces()).value);
    const prepareTraces = traces.filter(t=>t.task==='formal-prepare');
    assert.ok(prepareTraces.length > 0 && prepareTraces.every(t=>t.line==='deepseek'&&t.model==='formal-stub'), '所有筹备批次默认走 DeepSeek');
  } catch (error) { console.error(error.message); throw error; }
  finally {
    try {
      if (app?.process().exitCode === null) {
        const exit = once(app.process(), 'exit');
        await app.evaluate(({app})=>{setTimeout(()=>app.exit(0),0);});
        await exit;
      }
    } finally { cleanup(); }
  }
});

test('正常桌面正式正文解析凭据且不回退桩，拒绝试用生产', { timeout: 45000 }, async () => {
  const { dir, cleanup } = trialTemp(root, 'normal-no-stub-');
  const profile = join(dir, 'Inkstone');
  const book = formalProject({ title: '普通入口合成稿', genre: '悬疑', premise: '选择的代价', defaultGoal: 1250 }, 'formal60');
  const [chapter] = book.chapters;
  Object.assign(chapter, { planVersion: 1, writingBrief: '找到证据', beat: '找到证据' });
  const plan = { planVersion: 1, status: 'confirmed', segments: [], outlines: [{ id: chapter.id, mustDeliver: chapter.beat, hold: '等待核对', actions: [] }] };
  const batch = { id: 'normal-batch', planVersion: 1, chapterIds: [chapter.id], callLimit: 2, perChapterLimit: 2, cursor: 0, state: 'running', usedCalls: 1, chapterUsed: 1, parts: [] };
  Object.assign(book.production, { phase: 'ready', planVersion: 1, plan, writingBatch: batch });
  batch.attempt = { id: 'first', used: 1, revision: chapter.version, fingerprint: writingFingerprint(formalWritingInput(book, chapter, batch)) };
  seedDesktopFixture(profile, [book]);
  let app;
  try {
    app = await electron.launch({ executablePath: (await import('electron')).default,
      args: [root, '--user-data-dir=' + profile], cwd: root, env: { ...process.env, ZHIJIAN_FORMAL_STUB: 'slow' }, timeout: 15000 });
    await app.evaluate(({ app }, expected) => {
      if (app.getPath('userData') !== expected) throw Error('没有使用隔离目录');
      globalThis.testCalls = [];
      globalThis.fetch = async (url, options) => {
        const { headers, body } = options;
        globalThis.testCalls.push({ url, headers, body });
        return Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify({ text: '合成回包，未访问网络。' }) }] }] });
      };
    }, profile);
    const page = await app.firstWindow();
    await page.waitForSelector('.home');
    const request = { projectId: book.id, batchId: batch.id, attemptId: batch.attempt.id };
    const result = await page.evaluate(async input => {
      const d = window.zhijianDesktop;
      return { testTransports: d.testTransports, status: (await d.modelStatus()).value.mode,
        formal: await d.generate(crypto.randomUUID(), 'formal-chapter', input),
        draft: await d.generate(crypto.randomUUID(), 'draft', {}),
        trial: await d.generate(crypto.randomUUID(), 'trial-chapter', {}),
        trialData: await d.load('trial20') };
    }, request);
    const unavailable = { ok: false, failureCode: 'no-route', transportHint: undefined, error: 'Pa 线路还没有可用的 API 密钥，无法生成。请到「模型设置」→ Pa 线路填写。' };
    assert.deepEqual(result, { testTransports: false, status: 'unavailable', formal: unavailable, draft: unavailable,
      trial: { ok: false, error: '此入口不支持试用生产。', failureCode: 'operation', transportHint: undefined }, trialData: { ok: true, value: null } });
    assert.deepEqual(await app.evaluate(() => globalThis.testCalls), []);
    const key = 'synthetic-e2e-key';
    const response = await page.evaluate(async ({ request, key }) => {
      const d = window.zhijianDesktop;
      const credentials = await d.configure('save', key, 'pa');
      if (!credentials.ok) throw Error(credentials.error);
      const workspace = await d.load();
      const snapshot = JSON.parse(workspace.value);
      const batch = snapshot.projects.find(p => p.id === request.projectId).production.writingBatch;
      batch.attempt.id = 'second';
      const saved = await d.save(JSON.stringify(snapshot));
      if (!saved.ok) throw Error(saved.error);
      return d.generate(crypto.randomUUID(), 'formal-chapter', { ...request, attemptId: 'second' });
    }, { request, key });
    assert.deepEqual(response, { ok: true, value: { text: '合成回包，未访问网络。' } });
    const config = lineConfig(lineFor('formal-chapter'), key);
    const calls = await app.evaluate(() => globalThis.testCalls);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, config.endpoint);
    assert.deepEqual(calls[0].headers, { 'Content-Type': 'application/json', ...config.headers });
    const payload = JSON.parse(calls[0].body);
    assert.equal(payload.model, config.model);
    assert.deepEqual(JSON.parse(payload.input.at(-1).content), formalWritingInput(book, chapter, batch));
    const db = new DatabaseSync(join(profile, 'writing.sqlite'), { readOnly: true });
    try {
      const savedBook = JSON.parse(db.prepare('SELECT snapshot FROM workspace WHERE id=1').get().snapshot).projects.find(p => p.id === book.id);
      assert.ok(savedBook.chapters.every(c => !c.body && !c.pendingDraft));
    } finally { db.close(); }
  } finally { try { await app?.close(); } finally { cleanup(); } }
});
