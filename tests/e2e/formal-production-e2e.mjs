import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { _electron as electron } from 'playwright-core';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { formalProject } from '../../src/project/formal-production.js';

const root = resolve(fileURLToPath(new URL('../../',import.meta.url)));
for (const count of [60,80]) test('桌面正式档 '+count+' 章准备到放行', {timeout:60000}, async()=>{
  const {dir,cleanup}=trialTemp(root,'formal-e2e-');
  const profile=join(dir,'Inkstone');
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_TRIAL_.*|WRITING_AI_.*)$/iu.test(k)));
  let app;
  const launch=async()=>{
    app=await electron.launch({executablePath:(await import('electron')).default,args:[root,'--user-data-dir='+profile],env,cwd:root});
    assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile);
    await app.evaluate(()=>{globalThis.fetch=()=>{throw new Error('专项验收禁止联网');};});
    const page = await app.firstWindow();
    page.setDefaultTimeout(5000);
    return page;
  };
  try {
    // 新建后的正式档现在会自己开始连续筹备（见 formal-chain-e2e）：这里先验新建对话框，
    // 再用隔离库里同款作品验证逐批按钮与手动放行的退路。
    seedDesktopFixture(profile, [formalProject({title:'潮门 '+count,genre:'悬疑',premise:'选择的代价',defaultGoal:2600},'formal'+count)]);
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
    await page.selectOption('[name="mode"]','formal'+count);
    await page.fill('[name="title"]','潮门 '+count);
    await page.fill('[name="genre"]','悬疑');
    await page.fill('[name="premise"]','选择的代价');
    // 切到计划写作不再自动展开「更多设置」，参数要作者自己展开。
    assert.equal(await page.locator('[data-call-hint]').isVisible(),false);
    assert.equal(await page.locator('details.dialog-more').evaluate(node=>node.open),false);
    assert.equal(await page.locator('[name="formalConsent"]').isVisible(),true);
    await page.click('details.dialog-more > summary');
    assert.equal(await page.inputValue('[name="defaultGoal"]'),'2500');
    await page.fill('[name="defaultGoal"]','2600');
    await page.check('[name="formalConsent"]');
    await page.getByRole('button',{name:'取消',exact:true}).click();
    await openHomeProject(page, '潮门 '+count);
    await page.getByRole('heading',{name:'正式档准备度'}).waitFor();
    assert.equal((await load()).production.phase,'setup');
    assert.equal(await page.locator('[data-action="continue"]').count(),0);
    assert.equal(await page.locator('[data-action="production-release"]').isDisabled(),true);
    await page.click('[data-action="model-settings"]');
    await page.check('#developer-mode');
    await page.locator('[data-action="model-traces"]').waitFor();
    await page.click('#dialog .dialog-head [data-action="close-dialog"]');
    const n=5+count/5;
    for(let i=0;i<n;i++){
      await page.locator('[data-action="production-run"]').click();
      const dialog=page.locator('#dialog');
      assert.match(await dialog.innerText(),/作品：.*阶段：.*批次：.*影响范围：.*发送范围：.*调用上限：/su);
      if(i===0){
        await dialog.getByRole('button',{name:'取消',exact:true}).click();
        assert.equal((await load()).production.usedCalls,0);
        await page.locator('[data-action="production-run"]').click();
      }
      await dialog.getByRole('button',{name:'确认执行',exact:true}).click({timeout:4000});
      const progress = page.locator('.workflow-card p').filter({hasText: new RegExp('^调用：'+(i+1)+'/')});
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
        await openHomeProject(page, '潮门 '+count);
        await page.getByRole('heading',{name:'正式档准备度'}).waitFor();
        assert.match(await page.locator('[role="status"]').first().innerText(),/已准备 5/u);
      }
      const book=await load();
      assert.equal(book.production.usedCalls,i+1);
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
    await page.getByText('第 1 段章纲',{exact:true}).click();
    assert.match(await page.locator('details[open]').filter({hasText:'第 1 段章纲'}).first().innerText(),/新增/u);
    await page.click('[data-action="production-release"]');
    await page.getByRole('button',{name:'确认放行',exact:true}).click();
    const writing = page.getByRole('region',{name:'正文生产进度',exact:true});
    await writing.getByRole('heading',{name:'正式正文 · 计划版本 1',exact:true}).waitFor();
    assert.equal(await writing.locator('[data-action="production-all"]').isEnabled(),true);
    await page.locator('[data-action="production-pause"]').waitFor({state:'hidden'});
    await page.locator('[data-saved]',{hasText:'已保存到本地'}).waitFor();
    const book=await load();
    assert.equal(book.production.phase,'ready');
    assert.equal(book.production.planVersion,1);
    assert.equal(book.production.pendingPlan,null);
    assert.equal(book.production.plan.segments.length,count/20);
    assert.ok(book.chapters.every(c=>c.goal===2600&&c.writingBrief&&!c.body));
    const ready = await exportBook(readyPath);
    assert.deepEqual(ready.production.plan, book.production.plan);
    const fresh = await importBook(pendingPath);
    assert.notEqual(fresh.id, pending.id);
    assert.equal(fresh.production.planVersion, 0);
    assert.deepEqual({ ...fresh.production.pendingPlan, basis: pending.production.pendingPlan.basis }, pending.production.pendingPlan);
    assert.equal(await page.locator('[data-action="production-release"]').isEnabled(), true);

    writeFileSync(stalePath, JSON.stringify({ ...pending, premise: pending.premise + '（作者修改）' }), 'utf8');
    const stale = await importBook(stalePath);
    assert.deepEqual(stale.production.pendingPlan, pending.production.pendingPlan);
    assert.equal(stale.production.planVersion, 0);
    await page.getByText('候选依据已变化，旧候选不可发布。', {exact:true}).waitFor();
    assert.equal(await page.locator('[data-action="production-release"]').isDisabled(), true);
    assert.ok(stale.chapters.every(chapter => !chapter.body && !chapter.beat));

    // A different title forces the ready backup down the conflict-copy path instead of duplicate detection.
    writeFileSync(readyPath, JSON.stringify({ ...ready, title: ready.title + '（备份副本）' }), 'utf8');
    const restored = await importBook(readyPath);
    assert.deepEqual(restored.production, ready.production);
    const planFields = ({ beat, writingBrief, segmentId, planVersion, planMeta }) => ({ beat, writingBrief, segmentId, planVersion, planMeta });
    assert.deepEqual(restored.chapters.map(planFields), ready.chapters.map(planFields));
    const traces=await page.evaluate(async()=>(await window.zhijianDesktop.modelTraces()).value);
    assert.ok(traces.some(t=>t.task==='formal-prepare'&&t.line==='gpt'&&t.model==='formal-stub'));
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
