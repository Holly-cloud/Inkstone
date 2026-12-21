import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanEnv, launchDesktop, readProject, stopApp } from './helpers/desktop-session.mjs';
import { migrationCallLimitFor, migrationReadyFor, migrationProject } from '../../src/book-migration/migration-model.mjs';
import { formalPreparationCallsForCount } from '../../src/project/formal-production.js';
import { commitStagedSource, migrationRoot, stageSourceBytes } from '../../src/desktop/storage/migration-sidecar.mjs';
import { openStore } from '../../src/desktop/storage/store.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const artifacts = join(root, 'tests', 'artifacts');
const evidence = join(artifacts, 'migration-evidence');
mkdirSync(evidence, { recursive: true });
const mode = process.env.ZHIJIAN_MIGRATION_E2E_MODE || '';
const timeout = { timeout: 120000 };
const sleep = ms => new Promise(done => setTimeout(done, ms));

const SOURCE_LINES = [
  '第一章 潮汐初起',
  '青岚宗的晨钟响了三遍，林阿九背着旧木匣走进山门，石阶上还留着昨夜的水光。',
].join('\n');
const sourceText3 = [
  '第一章 潮起', ('青岚宗的晨钟响了三遍，林阿九背着旧木匣走进山门，石阶上还留着昨夜的水光。'.repeat(6)),
  '第二章 试剑', ('演武场上风声很紧，少年握紧木剑，面对师兄的追问，他把那页残缺的旧账收进袖中。'.repeat(6)),
  '第三章 收束', ('长老在灯下翻开旧案卷宗，终于说出当年那场比试的真相，众人一时沉默。'.repeat(6)),
].join('\n');
const sourceText23 = Array.from({ length: 23 }, (_, index) => '第' + (index + 1) + '章 原稿章节' + (index + 1) + '\n' + ('青岚宗山门外的石阶被雨水打湿，少年林阿九把旧木匣抱在怀里，沿着长廊慢慢往前走。'.repeat(4))).join('\n');

async function waitProject(profile, predicate, message, ms = 60000) {
  const deadline = Date.now() + ms;
  for (;;) {
    let book = null;
    try { book = readProject(profile); } catch {}
    if (book && predicate(book)) return book;
    if (Date.now() > deadline) throw new Error('等待超时：' + message + ' · ' + JSON.stringify({ phase: book?.production?.phase, analysis: book?.migration?.analysis, batch: book?.production?.writingBatch && { state: book.production.writingBatch.state, failureCode: book.production.writingBatch.failureCode, reason: String(book.production.writingBatch.reason || '').slice(0, 200) }, prep: book?.production?.preparation && { state: book.production.preparation.state, reason: String(book.production.preparation.reason || '').slice(0, 200) }, step: book?.migration?.profile?.confirmedAt ? 'profile ok' : 'profile pending' }));
    await sleep(100);
  }
}

async function createProject(page, { title, choice }) {
  await page.locator('.home [data-action="new-project"]').first().click();
  const dialog = page.locator('dialog[open]');
  await dialog.locator('[name="modeFamily"][value="migration"]').check();
  await dialog.locator('[name="chapterCount"][value="' + choice + '"]').check();
  await dialog.locator('[data-create-next]').click();
  await dialog.locator('.step[data-step="info"]').waitFor();
  await dialog.getByLabel('书名').fill(title);
  await dialog.getByRole('button', { name: '新建作品', exact: true }).click();
  await page.locator('#migration-card').waitFor();
}

async function importFile(page, profile, filePath, { expectChapters } = {}) {
  await page.locator('#migration-source-file').setInputFiles(filePath);
  await page.locator('#migration-card').getByText('章节预览与调整').waitFor();
  if (expectChapters) assert.equal(await page.locator('#migration-card .mig-table tbody tr').count(), expectChapters);
  await page.getByRole('button', { name: '保存章节结果', exact: true }).click();
}

async function confirmDialog(page) {
  const open = page.locator('dialog[open]');
  await open.waitFor();
  await open.locator('button[type="submit"]').click();
}

async function runAnalysisFromUi(page, profile, { expectEstimate } = {}) {
  const card = page.locator('#migration-card');
  await page.getByRole('button', { name: '开始分析', exact: true }).waitFor();
  const text = await card.innerText();
  assert.match(text, /旧书正文会发送给当前线路/);
  assert.match(text, /不占用写作计划的生成次数/);
  if (expectEstimate) assert.match(await page.locator('[data-migration-estimate]').innerText(), expectEstimate);
  await page.getByRole('button', { name: '开始分析', exact: true }).click();
  assert.equal(await page.locator('dialog[open]').count(), 0, '开始分析不再弹确认框');
}

test('迁书 20 章：导入切章预览→失败续跑分析→蓝图确认→映射→筹备自动应用→正文防泄漏→清除与重新导入→重启恢复', timeout, async () => {
  const base = mkdtempSync(join(tmpdir(), 'inkstone-migration-e2e-'));
  const profile = join(base, 'profile'); mkdirSync(profile);
  const original = join(base, '我的原书.txt'); writeFileSync(original, sourceText3, 'utf8');
  const other = join(base, '另一本.txt'); writeFileSync(other, '第一章 别的\n' + '别的正文内容'.repeat(60), 'utf8');
  const env = cleanEnv({ ZHIJIAN_MIGRATION_STUB: 'fail-once' });
  const { app, page, errors } = await launchDesktop({ root, profile, mode: 'transport', env, blockFetch: true });
  let relaunched = null;
  try {
    page.setDefaultTimeout(20000);
    await page.locator('.home').waitFor();
    assert.equal(await page.evaluate(async () => (await window.zhijianDesktop.setDeveloperMode(true)).ok), true);
    await createProject(page, { title: '迁书二十章试作', choice: 'migration20' });
    // 侧栏标题不折行，与作品类型标签居中对齐；标题区不再重复眉题
    const railHead = await page.evaluate(() => {
      const title = document.querySelector('.prep-rail .rail-title').getBoundingClientRect();
      const tag = document.querySelector('.prep-rail .kind-tag').getBoundingClientRect();
      const rail = document.querySelector('.prep-rail');
      return { titleH: Math.round(title.height), delta: Math.round(Math.abs((title.top + title.height / 2) - (tag.top + tag.height / 2))), overflow: rail.scrollWidth - rail.clientWidth };
    });
    assert.ok(railHead.titleH <= 26, '「写作准备」标题不折行：' + JSON.stringify(railHead));
    assert.ok(railHead.delta <= 2, '「写作准备」与类型标签居中对齐：' + JSON.stringify(railHead));
    assert.ok(railHead.overflow <= 1, '侧栏头部不横向溢出：' + JSON.stringify(railHead));
    assert.equal(await page.locator('#migration-card .prep-eyebrow').count(), 0, '标题区不重复显示眉题');
    // 导入卡片常驻只留格式/大小与本地不改原文件，其余收进默认折叠的更多说明
    assert.match(await page.locator('#migration-card .mig-block').innerText(), /支持 TXT，单份不超过 8 MiB/u);
    assert.equal(await page.locator('#migration-card .mig-help').getAttribute('open'), null, '更多说明默认折叠');
    let book = readProject(profile);
    assert.equal(book.migration.version, 1);
    assert.equal(book.production.mode, 'formal20');
    assert.equal(book.production.targetCount, 20);
    assert.equal(book.production.plan, null);
    assert.equal(JSON.stringify(book).includes('青岚宗'), false);

    // 切章预览：拆分、合并、改标题后保存
    await page.locator('#migration-source-file').setInputFiles(original);
    const card = page.locator('#migration-card');
    await card.getByText('章节预览与调整').waitFor();
    assert.equal(await card.locator('.mig-table tbody tr').count(), 3);
    assert.match(await card.innerText(), /仅保存在本机/);
    assert.doesNotMatch(await card.innerText(), /旧书会保存在这台电脑的旧书资料里/);
    assert.doesNotMatch(await card.innerText(), /校验值 [0-9a-f]{16}/);
    const chips = await card.locator('.mig-chips .mig-chip').allInnerTexts();
    assert.equal(chips[0], 'TXT');
    assert.ok(chips.includes('utf-8') && chips.some(text => /章$/u.test(text)) && chips.some(text => /字$/u.test(text)), '文件属性以短 chip 展示：' + JSON.stringify(chips));
    assert.equal(await card.locator('#mig-checksum-pop').isVisible(), false, '完整校验值默认不露出');
    assert.equal(await card.locator('.mig-checksum-btn').getAttribute('aria-label'), '查看完整校验值');
    await card.locator('.mig-checksum-btn').click();
    await card.locator('#mig-checksum-pop').waitFor({ state: 'visible' });
    assert.match(await card.locator('#mig-checksum-pop').innerText(), /SHA-256 校验值\s+[0-9a-f]{64}/u);
    await page.keyboard.press('Escape');
    await card.locator('#mig-checksum-pop').waitFor({ state: 'hidden' });
    await card.locator('.mig-checksum-btn').click();
    await card.locator('#mig-checksum-pop').waitFor({ state: 'visible' });
    await card.locator('.mig-file-name').click();
    await card.locator('#mig-checksum-pop').waitFor({ state: 'hidden' });
    await card.locator('.mig-checksum-btn').click();
    await card.locator('#mig-checksum-pop').waitFor({ state: 'visible' });
    await card.locator('.mig-checksum-btn').click();
    await card.locator('#mig-checksum-pop').waitFor({ state: 'hidden' });
    const previewFit = await page.evaluate(() => {
      const main = document.querySelector('.main-scroll').getBoundingClientRect();
      const preview = document.querySelector('#migration-card .mig-preview');
      const heading = preview.querySelector('.prep-card-title').getBoundingClientRect();
      const footer = preview.querySelector('.mig-preview-foot');
      const save = footer.querySelector('.button.primary').getBoundingClientRect();
      const wrap = preview.querySelector('.mig-table-wrap');
      const heights = [...preview.querySelectorAll('.mig-title-input')].map(input => Math.round(input.getBoundingClientRect().height));
      return { mainTop: Math.round(main.top), cardTop: Math.round(preview.getBoundingClientRect().top), headingTop: Math.round(heading.top), saveTop: Math.round(save.top), saveBottom: Math.round(save.bottom), vh: innerHeight, sticky: getComputedStyle(footer).position, wrapOverflow: wrap.scrollWidth - wrap.clientWidth, heights };
    });
    assert.ok(previewFit.cardTop >= previewFit.mainTop && previewFit.headingTop >= previewFit.mainTop, '预览卡片与标题不被顶部裁切：' + JSON.stringify(previewFit));
    assert.equal(previewFit.sticky, 'sticky', '保存栏吸在卡片底部');
    assert.ok(previewFit.saveTop >= previewFit.mainTop && previewFit.saveBottom <= previewFit.vh, '保存章节结果首屏可见：' + JSON.stringify(previewFit));
    assert.equal(previewFit.wrapOverflow, 0, '章节表在宽窗口不横向溢出');
    assert.ok(previewFit.heights.length === 3 && previewFit.heights.every(height => height === 32), '标题输入框等高：' + JSON.stringify(previewFit.heights));
    await page.locator('[data-migration-preview-ignore="1"]').check();
    assert.equal(await card.locator('.mig-table tbody tr[data-chapter-index="1"]').getAttribute('data-ignored'), 'true');
    await page.locator('[data-migration-preview-ignore="1"]').uncheck();
    assert.equal(await card.locator('.mig-table tbody tr[data-chapter-index="1"]').getAttribute('data-ignored'), 'false');
    await card.getByRole('button', { name: '拆分' }).first().click();
    await card.locator('[data-migration-split-input="0"]').fill('80');
    await card.getByRole('button', { name: '在此拆分' }).click();
    assert.equal(await card.locator('.mig-table tbody tr').count(), 4);
    await card.getByRole('button', { name: '与上一章合并' }).nth(1).click();
    assert.equal(await card.locator('.mig-table tbody tr').count(), 3);
    await card.locator('[data-migration-title="0"]').fill('第一章 改过的潮起');
    await page.getByRole('button', { name: '保存章节结果', exact: true }).click();
    book = await waitProject(profile, b => b.migration.source?.copyState === 'stored' && b.migration.analysis === null, '保存切章结果');
    assert.equal(book.migration.source.chapterCount, 3);
    assert.equal(book.migration.source.sha256.length, 64);
    assert.equal(existsSync(original), true, '外部原文件未被修改或删除');
    const sidecar = join(profile, 'book-migration', book.id, book.migration.source.sourceId);
    assert.equal(existsSync(join(sidecar, 'source.txt')), true);
    assert.equal(existsSync(join(sidecar, 'chapters.json')), true);
    assert.equal(existsSync(join(sidecar, 'source-ref.json')), true);
    const savedIndex = JSON.parse(readFileSync(join(sidecar, 'chapters.json'), 'utf8'));
    assert.equal(savedIndex.chapters[0].title, '第一章 改过的潮起');
    assert.equal(JSON.stringify(book).includes('青岚宗的晨钟响了三遍'), false, '快照不含原文');
    // 参考阅读
    await page.locator('[data-action="migration-step"][data-value="1"]').click();
    await card.getByRole('button', { name: '查看旧书原文' }).click();
    await card.locator('.mig-chapter-list .button').first().click();
    await card.locator('.mig-reference textarea').waitFor();
    assert.match(await card.locator('.mig-reference textarea').inputValue(), /青岚宗的晨钟响了三遍/);
    await card.getByRole('button', { name: '收起原文' }).click();
    await page.locator('[data-action="migration-step"][data-value="2"]').click();

    // 分析：首次失败 → 继续分析成功
    await runAnalysisFromUi(page, profile, { expectEstimate: /预计使用 AI 约 4 次/ });
    await waitProject(profile, b => b.migration.analysis?.state === 'failed' && b.migration.analysis.usedCalls === 1, '第一次分析失败');
    await page.getByRole('button', { name: '继续分析', exact: true }).waitFor();
    await page.getByRole('button', { name: '继续分析', exact: true }).click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '继续分析不再弹确认框');
    book = await waitProject(profile, b => b.migration.profile && !b.migration.profile.confirmedAt && b.migration.analysis?.state === 'done', '蓝图候选生成', 60000);
    assert.equal(book.migration.analysis.usedCalls, 4, '一次失败重试 + 抽取 + 合并 + 抽象');
    assert.equal(book.production.usedCalls, 0, '迁书分析不占正式档 callLimit');
    assert.equal(book.production.callLimit, 30);
    assert.equal(book.migration.analysis.callLimit, 8);
    assert.deepEqual(book.migration.analysis.progress.extract, { done: 1, total: 1 });
    assert.ok(book.migration.analysis.progress.merge.total >= 1);
    assert.equal(book.migration.analysis.progress.merge.done, book.migration.analysis.progress.merge.total, '合并进度完成后应等于总数');
    assert.deepEqual(book.migration.analysis.progress.abstract, { done: 1, total: 1 });
    assert.ok(book.migration.profile.payoffChains.length >= 1 && book.migration.profile.roleSlots.length >= 2);
    assert.equal(JSON.stringify(book).includes('青岚宗的晨钟'), false, '快照没有原句');
    assert.equal(JSON.stringify(book).includes('林阿九'), false, '快照没有原书专名');
    // 调用记录去内容化
    const traces = await page.evaluate(async () => (await window.zhijianDesktop.modelTraces()).value);
    const migrationTraces = traces.filter(row => String(row.task || '').startsWith('migration-'));
    assert.ok(migrationTraces.length >= 3, '应有迁书任务调用记录');
    assert.ok(migrationTraces.every(row => row.redacted === true));
    const traceDump = JSON.stringify(traces);
    assert.equal(traceDump.includes('青岚宗'), false, 'trace 中查不到原句或专名');
    assert.equal(traceDump.includes('林阿九'), false);
    assert.equal(traceDump.includes('演武场'), false);
    // 蓝图：剔除一个角色功能位、写补充说明
    await page.locator('#migration-card').getByText('旧书结构（待确认）').waitFor();
    await page.locator('[data-migration-drop="role:role-2"]').uncheck();
    await page.locator('#migration-profile-note').fill('保留主角功能位，剔除次要对手位');
    await page.getByRole('button', { name: '确认旧书结构', exact: true }).click();
    book = await waitProject(profile, b => Boolean(b.migration.profile?.confirmedAt), '蓝图确认');
    assert.equal(book.migration.profile.roleSlots.length, 1);
    assert.ok(book.migration.profile.droppedIds.includes('role:role-2'));
    assert.equal(book.migration.profile.note, '保留主角功能位，剔除次要对手位');
    // 新设定与映射
    await page.locator('#migration-card').getByRole('heading', { name: '填写新书设定', exact: true }).waitFor();
    assert.match(await page.locator('#migration-card').innerText(), /目标 20 章多于旧书 3 章/);
    await page.locator('#migration-new-genre').fill('奇幻');
    await page.locator('#migration-premise').fill('记忆会流失的修复师，在公开校验仪式上复原被篡改的契约，揭开旧案。');
    await page.locator('#migration-world-direction').fill('契约力量必须支付可追溯的记忆代价');
    await page.locator('#migration-protagonist').fill('修复行会的年轻抄录员沈砚');
    await page.locator('#migration-characters').fill('主角务实克制；对手守序强硬');
    assert.match(await page.locator('#migration-card').innerText(), /不发送旧书原文、中间结果或不想保留的内容/);
    await page.getByRole('button', { name: '生成新书设定', exact: true }).click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '生成新书设定不再弹确认框');
    book = await waitProject(profile, b => Boolean(b.migration.mapping?.draft), '重构方案生成', 60000);
    await page.locator('#migration-card').getByRole('heading', { name: '新书设定', exact: true }).waitFor();
    assert.equal(book.migration.analysis.usedCalls, 5);
    assert.equal(book.production.usedCalls, 0);
    // 作者可手改重构方案字段，不额外调用模型
    await page.locator('.mig-edit-mapping summary').click();
    await page.locator('#migration-map-conflict').fill('作者改写：修复行会与新总署争夺被篡改的契约记录');
    await page.getByRole('button', { name: '保存新书设定修改', exact: true }).click();
    book = await waitProject(profile, b => b.migration.mapping?.draft?.conflict === '作者改写：修复行会与新总署争夺被篡改的契约记录', '保存重构方案修改');
    assert.equal(book.migration.analysis.usedCalls, 5, '手改重构方案不额外调用模型');
    await page.getByRole('button', { name: '确认新书设定', exact: true }).click();
    book = await waitProject(profile, b => Boolean(b.migration.confirmedMapping?.confirmedAt), '确认映射');
    assert.equal(book.migration.confirmedMapping.chapterTargets.length, 20);
    assert.equal(book.migration.confirmedMapping.newGenre, '奇幻');
    assert.equal(book.migration.confirmedMapping.reconstruction.conflict, '作者改写：修复行会与新总署争夺被篡改的契约记录');
    assert.equal(migrationReadyFor(book), true);
    assert.equal(existsSync(join(sidecar, 'forbidden.json')), true);
    const forbidden = JSON.parse(readFileSync(join(sidecar, 'forbidden.json'), 'utf8')).terms;
    assert.ok(forbidden.includes('林阿九') && forbidden.includes('青岚宗'), '禁用词表只落侧车');
    assert.equal(JSON.stringify(book).includes('林阿九'), false, '禁用词表不进快照');

    // 筹备（迁书20）
    await page.locator('#formal-preparation-card').waitFor();
    assert.match(await page.locator('#formal-preparation-card').innerText(), /已按旧书结构设置/);
    await page.locator('#formal-preparation-card').getByRole('button', { name: '开始准备', exact: true }).click();
    book = await waitProject(profile, b => Boolean(b.production.plan) && b.production.phase === 'ready', '迁书20筹备自动应用', 90000);
    assert.equal(book.production.usedCalls, formalPreparationCallsForCount(20));
    assert.equal(book.migration.analysis.usedCalls, 5, '正式筹备不占迁书分析预算，也不被其占用');
    assert.equal(book.production.plan.outlines.length, 20);
    assert.equal(book.production.plan.segments.length, 1);
    assert.ok(JSON.stringify(book.migration.confirmedMapping.chapterTargets.slice(0, 1)).includes('"chapterId":"' + book.chapters[0].id + '"'));

    // 正文生成（迁书落点 + 检查）
    await page.locator('.nav [data-value="write"]').click();
    await page.locator('.chapter-nav .chapter-tab').first().waitFor();
    await page.locator('.chapter-nav .chapter-tab').first().click();
    await page.locator('[data-action="production-single"]').click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '生成本章不再弹确认框');
    book = await waitProject(profile, b => b.production.writingBatch?.state === 'paused' && Boolean(b.chapters[0].pendingDraft?.body), '第一章候选进入待审稿', 90000);
    assert.equal(book.chapters[0].body, '');
    await page.getByRole('complementary', { name: '写作控制台' }).getByRole('button', { name: '通过审阅' }).click();
    book = await waitProject(profile, b => Boolean(b.chapters[0].body?.trim()) && b.chapters[0].migrationCheck?.revision === b.chapters[0].version, '第一章正文写入与迁书检查', 90000);
    const firstCheck = book.chapters[0].migrationCheck;
    assert.equal(firstCheck.hard, false);
    assert.equal(firstCheck.available, true);
    assert.equal(JSON.stringify(book).includes('林阿九'), false);
    // 手动迁书评审：默认关闭、手动发起、单独计数、不改稿
    await page.locator('.nav [data-value="project"]').click();
    await page.locator('.page-rail-item[data-value="migration"]').click();
    await page.locator('[data-action="migration-step"][data-value="4"]').click();
    await page.getByRole('button', { name: '点评当前章', exact: true }).click();
    book = await waitProject(profile, b => Boolean(b.chapters[0].migrationReview?.text), '手动迁书评审');
    assert.equal(book.migration.analysis.reviewCalls, 1);
    assert.equal(book.migration.analysis.usedCalls, 5);
    assert.equal(book.production.usedCalls, 9);
    assert.match(book.chapters[0].migrationReview.text, /建议|压力|兑现/);
    await page.locator('.nav [data-value="write"]').click();
    await page.locator('.chapter-nav .chapter-tab').first().waitFor();
    // 第二次生成：命中禁用专名，硬拦不写正文
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'migration-forbidden'; });
    await page.locator('.chapter-nav .chapter-tab').nth(1).click();
    await page.locator('[data-action="production-single"]').click();
    book = await waitProject(profile, b => b.production.writingBatch?.state === 'paused' && b.production.writingBatch?.failureCode === 'semantic', '禁用专名硬拦', 90000);
    assert.equal(book.chapters[1].body, '');
    assert.match(book.production.writingBatch.reason, /新旧内容重复检查未通过/);
    assert.equal(JSON.stringify(book).includes('林阿九'), false, '失败原因与快照均不含原书专名');
    await app.evaluate(() => { delete process.env.ZHIJIAN_FORMAL_STUB; });
    await page.locator('[data-action="production-close"]').click();
    await page.locator('#dialog [data-action="production-writing-confirm"]').click();
    book = await waitProject(profile, b => b.production.writingBatch?.state === 'closed', '收口失败批次');

    // 显式清除原书：侧车删除 source/analysis，保留禁用词表，外部原文件不动，快照与新作不受影响
    await page.locator('.nav [data-value="project"]').click();
    await page.locator('.page-rail-item[data-value="migration"]').click();
    await page.locator('[data-action="migration-step"][data-value="1"]').click();
    const cardAgain = page.locator('#migration-card');
    await cardAgain.getByRole('button', { name: '删除旧书副本和分析结果' }).click();
    await page.locator('dialog[open]').waitFor();
    const clearText = await page.locator('dialog[open]').innerText();
    assert.match(clearText, /原文件不会被修改或删除/);
    assert.match(clearText, /旧书原文比对不可用/);
    assert.match(clearText, /重新导入同一本旧书/);
    await confirmDialog(page);
    book = await waitProject(profile, b => b.migration.source?.copyState === 'cleared', '显式清除原书');
    assert.equal(existsSync(join(sidecar, 'source.txt')), false);
    assert.equal(existsSync(join(sidecar, 'chapters.json')), false);
    assert.equal(existsSync(join(sidecar, 'analysis')), false);
    assert.equal(existsSync(join(sidecar, 'forbidden.json')), true);
    assert.equal(existsSync(original), true);
    assert.ok(book.migration.profile?.confirmedAt && book.migration.confirmedMapping?.confirmedAt);
    assert.equal(book.migration.analysis.usedCalls, 5);
    // 原书不在：生成仍能继续，重合检查标不可用，禁用词检查保留
    await page.locator('.nav [data-value="write"]').click();
    await page.locator('.chapter-nav .chapter-tab').nth(1).click();
    await page.locator('[data-action="production-single"]').click();
    await waitProject(profile, b => b.production.writingBatch?.state === 'paused' && Boolean(b.chapters[1].pendingDraft?.body), '原书不在时候选进入待审稿', 90000);
    await page.getByRole('complementary', { name: '写作控制台' }).getByRole('button', { name: '通过审阅' }).click();
    book = await waitProject(profile, b => Boolean(b.chapters[1].body?.trim()) && b.chapters[1].migrationCheck?.revision === b.chapters[1].version, '原书不在时写入正文并标不可用', 90000);
    assert.equal(book.chapters[1].migrationCheck.available, false);
    assert.match(book.chapters[1].migrationCheck.unavailableNote, /旧书原文比对不可用/);
    assert.equal(book.chapters[1].migrationCheck.hard, false);
    // 手改后旧检查失效 + 迁移页手动重新检查
    await page.locator('.nav [data-value="project"]').click();
    await page.locator('.page-rail-item[data-value="migration"]').click();
    await page.locator('[data-action="migration-step"][data-value="4"]').click();
    await page.getByRole('button', { name: '检查当前章', exact: true }).click();
    book = await waitProject(profile, b => Boolean(b.chapters[1].migrationCheck?.revision === b.chapters[1].version), '手动检查当前章');
    assert.equal(book.chapters[1].migrationCheck.available, false);
    assert.match(await page.locator('#migration-card').innerText(), /已按旧书结构设置|旧书原文比对不可用/);

    // 重新导入：计划已应用后仍可点界面按钮重导；错的 SHA-256 被拒；同一原书按哈希恢复
    await page.locator('[data-action="migration-step"][data-value="1"]').click();
    const reimportButton = page.locator('#migration-card').getByRole('button', { name: '重新导入同一本旧书', exact: true });
    await reimportButton.waitFor();
    const patchChooser = filePath => app.evaluate(({ dialog }, filePath) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] }); }, filePath);
    await patchChooser(other);
    await reimportButton.click();
    await page.locator('#migration-card').getByText('章节预览与调整').waitFor();
    await page.getByRole('button', { name: '保存章节结果', exact: true }).click();
    await page.locator('#toast').filter({ hasText: /SHA-256|未能保存|SHA/ }).waitFor();
    assert.equal(readProject(profile).migration.source.copyState, 'cleared');
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await patchChooser(original);
    await page.locator('#migration-card').getByRole('button', { name: '重新导入同一本旧书', exact: true }).click();
    await page.locator('#migration-card').getByText('章节预览与调整').waitFor();
    await page.getByRole('button', { name: '保存章节结果', exact: true }).click();
    book = await waitProject(profile, b => b.migration.source?.copyState === 'stored', '点按钮重新导入同一原书');
    assert.equal(existsSync(join(sidecar, 'source.txt')), true);
    assert.equal(readProject(profile).production.plan.outlines.length, 20, '重新导入不影响新作计划');
    assert.equal(JSON.stringify(book).includes('青岚宗的晨钟'), false);
    assert.deepEqual(errors, []);
    const bookId = book.id;
    await stopApp(app);
    // 重启恢复
    relaunched = await launchDesktop({ root, profile, mode: 'transport', env: cleanEnv({ ZHIJIAN_MIGRATION_STUB: '' }), blockFetch: true });
    relaunched.page.setDefaultTimeout(20000);
    await relaunched.page.locator('.home').waitFor();
    await relaunched.page.locator('.home button.home-card[data-value="' + bookId + '"]').click();
    await relaunched.page.locator('.page-rail').waitFor();
    await relaunched.page.locator('.page-rail-item[data-value="migration"]').click();
    await relaunched.page.locator('#migration-card').waitFor();
    assert.match(await relaunched.page.locator('#migration-card').innerText(), /已按旧书结构设置|旧书结构/);
    assert.equal(readProject(profile).migration.source.copyState, 'stored');
    assert.equal(existsSync(join(profile, 'book-migration', bookId, readProject(profile).migration.source.sourceId, 'source.txt')), true);
  } finally {
    await stopApp(app).catch(() => {});
    if (relaunched) await stopApp(relaunched.app).catch(() => {});
    rmSync(base, { recursive: true, force: true });
  }
});

test('遵循原书规模（23 章尾段）：成本提示、目标章数随原稿、筹备链与整包自动应用', timeout, async () => {
  const base = mkdtempSync(join(tmpdir(), 'inkstone-migration-scale-e2e-'));
  const profile = join(base, 'profile'); mkdirSync(profile);
  const original = join(base, '长原书.txt'); writeFileSync(original, sourceText23, 'utf8');
  const { app, page, errors } = await launchDesktop({ root, profile, mode: 'transport', env: cleanEnv({ ZHIJIAN_MIGRATION_STUB: '' }), blockFetch: true });
  try {
    page.setDefaultTimeout(20000);
    await page.locator('.home').waitFor();
    await page.locator('.home [data-action="new-project"]').first().click();
    const dialog = page.locator('dialog[open]');
    await dialog.locator('[name="modeFamily"][value="migration"]').check();
    await dialog.locator('[name="chapterCount"][value="migrationSource"]').check();
    assert.match(await dialog.locator('[data-migration-cost-hint]').innerText(), /更高/);
    assert.match(await dialog.locator('[data-migration-cost-hint]').innerText(), /遵循旧书规模/);
    await dialog.locator('[data-create-next]').click();
    await dialog.locator('.step[data-step="info"]').waitFor();
    await dialog.getByLabel('书名').fill('遵循原书规模试作');
    await dialog.getByRole('button', { name: '新建作品', exact: true }).click();
    await page.locator('#migration-card').waitFor();
    let book = readProject(profile);
    assert.equal(book.production.mode, 'migrationSource');
    assert.equal(book.production.targetCount, 0);
    assert.equal(book.chapters.length, 0);
    await importFile(page, profile, original, { expectChapters: 23 });
    book = await waitProject(profile, b => b.migration.source?.copyState === 'stored', '保存原书');
    assert.equal(book.production.targetCount, 23);
    assert.equal(book.chapters.length, 23);
    const limit = migrationCallLimitFor('migrationSource', 23);
    assert.equal(book.production.callLimit, limit);
    assert.ok(limit > 30, '遵循原书规模上限应高于 20 章档');
    await page.getByText('发送范围与 AI 分析次数').waitFor();
    assert.match(await page.locator('#migration-card').innerText(), /预计使用 AI 约/);
    await runAnalysisFromUi(page);
    book = await waitProject(profile, b => b.migration.profile && !b.migration.profile.confirmedAt && b.migration.analysis?.state === 'done', '蓝图候选', 60000);
    assert.equal(book.migration.analysis.usedCalls, 3);
    await page.getByRole('button', { name: '确认旧书结构', exact: true }).click();
    await waitProject(profile, b => Boolean(b.migration.profile?.confirmedAt), '确认蓝图');
    await page.locator('#migration-new-genre').fill('奇幻');
    await page.locator('#migration-premise').fill('修复行会的抄录员用公开校验复原被篡改的契约，揭开旧案。');
    await page.getByRole('button', { name: '生成新书设定', exact: true }).click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '生成新书设定不再弹确认框');
    book = await waitProject(profile, b => Boolean(b.migration.mapping?.draft), '重构方案', 60000);
    await page.locator('#migration-card').getByRole('heading', { name: '新书设定', exact: true }).waitFor();
    assert.match(await page.locator('#migration-card').innerText(), /遵循原书规模|明确增加|更高|章/);
    await page.getByRole('button', { name: '确认新书设定', exact: true }).click();
    book = await waitProject(profile, b => Boolean(b.migration.confirmedMapping?.confirmedAt), '确认映射');
    assert.equal(book.migration.confirmedMapping.chapterTargets.length, 23);
    assert.equal(book.production.usedCalls, 0);
    await page.locator('#formal-preparation-card').waitFor();
    const prepText = await page.locator('#formal-preparation-card').innerText();
    assert.match(prepText, /已按旧书结构设置/);
    assert.match(prepText, /明显增加|更高/);
    await page.locator('#formal-preparation-card').getByRole('button', { name: '开始准备', exact: true }).click();
    book = await waitProject(profile, b => Boolean(b.production.plan) && b.production.phase === 'ready', '遵循原书规模筹备自动应用', 90000);
    assert.equal(book.production.plan.segments.length, 2);
    assert.equal(book.production.plan.segments[0].firstChapterId, book.chapters[0].id);
    assert.equal(book.production.plan.segments[0].lastChapterId, book.chapters[19].id);
    assert.equal(book.production.plan.segments[1].firstChapterId, book.chapters[20].id);
    assert.equal(book.production.plan.segments[1].lastChapterId, book.chapters[22].id);
    assert.equal(book.production.plan.outlines.length, 23);
    assert.equal(book.production.usedCalls, formalPreparationCallsForCount(23));
    assert.equal(book.migration.analysis.usedCalls, 4, '分析预算未因正式筹备增加');
    assert.deepEqual(errors, []);
  } finally {
    await stopApp(app).catch(() => {});
    rmSync(base, { recursive: true, force: true });
  }
});


test('分析暂停与续跑：挂在模型调用时可暂停，继续后完成蓝图候选', timeout, async () => {
  const base = mkdtempSync(join(tmpdir(), 'inkstone-migration-pause-e2e-'));
  const profile = join(base, 'profile'); mkdirSync(profile);
  const original = join(base, '原书.txt'); writeFileSync(original, sourceText3, 'utf8');
  const { app, page, errors } = await launchDesktop({ root, profile, mode: 'transport', env: cleanEnv({ ZHIJIAN_MIGRATION_STUB: 'hang-once' }), blockFetch: true });
  try {
    page.setDefaultTimeout(20000);
    await page.locator('.home').waitFor();
    await createProject(page, { title: '暂停续跑试作', choice: 'migration20' });
    await importFile(page, profile, original, { expectChapters: 3 });
    await waitProject(profile, b => b.migration.source?.copyState === 'stored', '保存原书');
    await page.getByRole('button', { name: '开始分析', exact: true }).waitFor();
    await page.getByRole('button', { name: '开始分析', exact: true }).click();
    await page.getByRole('button', { name: '暂停分析', exact: true }).waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: '暂停分析', exact: true }).click();
    let book = await waitProject(profile, b => b.migration.analysis?.state === 'paused', '暂停分析');
    assert.equal(book.migration.analysis.usedCalls, 1);
    assert.equal(book.production.usedCalls, 0);
    await page.getByRole('button', { name: '继续分析', exact: true }).waitFor({ timeout: 15000 });
    await app.evaluate(() => { process.env.ZHIJIAN_MIGRATION_STUB = ''; });
    await page.getByRole('button', { name: '继续分析', exact: true }).click();
    book = await waitProject(profile, b => Boolean(b.migration.profile && !b.migration.profile.confirmedAt) && b.migration.analysis?.state === 'done', '续跑完成蓝图', 60000);
    assert.equal(book.migration.analysis.usedCalls, 4, '中止一次 + 抽取 + 合并 + 抽象');
    assert.equal(book.production.usedCalls, 0);
    assert.deepEqual(errors, []);
  } finally {
    await stopApp(app).catch(() => {});
    rmSync(base, { recursive: true, force: true });
  }
});

test('分析运行中重载页面：快照残留 running 在恢复时复位为 paused，可直接续跑完成', timeout, async () => {
  const base = mkdtempSync(join(tmpdir(), 'inkstone-migration-reload-e2e-'));
  const profile = join(base, 'profile'); mkdirSync(profile);
  const original = join(base, '原书.txt'); writeFileSync(original, sourceText3, 'utf8');
  const { app, page, errors } = await launchDesktop({ root, profile, mode: 'transport', env: cleanEnv({ ZHIJIAN_MIGRATION_STUB: 'hang-once' }), blockFetch: true });
  try {
    page.setDefaultTimeout(20000);
    await page.locator('.home').waitFor();
    await createProject(page, { title: '运行中重载试作', choice: 'migration20' });
    const bookId = readProject(profile).id;
    await importFile(page, profile, original, { expectChapters: 3 });
    await waitProject(profile, b => b.migration.source?.copyState === 'stored', '保存原书');
    await page.getByRole('button', { name: '开始分析', exact: true }).click();
    await page.getByRole('button', { name: '暂停分析', exact: true }).waitFor({ timeout: 20000 });
    const hanging = await waitProject(profile, b => b.migration.analysis?.state === 'running' && b.migration.analysis?.usedCalls === 1, '运行中的分析已落盘');
    assert.equal(hanging.production.usedCalls, 0);
    // 页面重载等同渲染层重启：没有对应 job 的 running 必须在启动恢复时复位。
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.home').waitFor();
    await page.locator('.home button.home-card[data-value="' + bookId + '"]').click();
    await page.locator('.page-rail').waitFor();
    await page.locator('.page-rail-item[data-value="migration"]').click();
    await page.locator('#migration-card').waitFor();
    await page.getByRole('button', { name: '继续分析', exact: true }).waitFor({ timeout: 15000 });
    assert.equal(await page.getByRole('button', { name: '暂停分析', exact: true }).count(), 0, '重载后不应卡在运行中的暂停按钮');
    let book = await waitProject(profile, b => b.migration.analysis?.state === 'paused' && /中断/.test(b.migration.analysis?.reason ?? ''), '恢复为 paused 并落盘');
    assert.equal(book.migration.analysis.usedCalls, 1);
    await app.evaluate(() => { process.env.ZHIJIAN_MIGRATION_STUB = ''; });
    await page.getByRole('button', { name: '继续分析', exact: true }).click();
    book = await waitProject(profile, b => Boolean(b.migration.profile && !b.migration.profile.confirmedAt) && b.migration.analysis?.state === 'done', '重载后继续分析完成蓝图', 60000);
    assert.equal(book.migration.analysis.usedCalls, 4, '中断一次 + 抽取 + 合并 + 抽象');
    assert.equal(book.production.usedCalls, 0);
    assert.deepEqual(errors, []);
  } finally {
    await stopApp(app).catch(() => {});
    rmSync(base, { recursive: true, force: true });
  }
});

test('分析预算触顶：触顶暂停且不自动扩额，不占正式档 callLimit', timeout, async () => {
  const base = mkdtempSync(join(tmpdir(), 'inkstone-migration-budget-e2e-'));
  const profile = join(base, 'profile'); mkdirSync(profile);
  const book = migrationProject({ title: '预算触顶试作', genre: '' }, 'migration20');
  const sourceId = crypto.randomUUID();
  const staged = stageSourceBytes(migrationRoot(profile), new TextEncoder().encode(sourceText3), { fileName: '原书.txt' });
  const committed = commitStagedSource(migrationRoot(profile), { projectId: book.id, sourceId, token: staged.token, chapters: staged.chapters });
  book.migration.source = { ...committed.source, sourceId };
  book.migration.analysis = { callLimit: 1, usedCalls: 0, reviewCalls: 0, state: 'paused', reason: '', progress: {} };
  const db = openStore(join(profile, 'writing.sqlite'));
  try { db.putSnapshot(JSON.stringify({ projects: [book], projectId: book.id, chapterId: book.chapters[0].id }), 0); } finally { db.close(); }
  const { app, page, errors } = await launchDesktop({ root, profile, mode: 'transport', env: cleanEnv({ ZHIJIAN_MIGRATION_STUB: '' }), blockFetch: true });
  try {
    page.setDefaultTimeout(20000);
    await page.locator('.home').waitFor();
    await page.locator('.home button.home-card[data-value="' + book.id + '"]').click();
    await page.locator('#migration-card').waitFor();
    await page.getByRole('button', { name: '继续分析', exact: true }).click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '继续分析不再弹确认框');
    const after = await waitProject(profile, b => b.migration.analysis?.state === 'paused' && b.migration.analysis?.usedCalls === 1 && /AI 分析次数已用完/.test(b.migration.analysis?.reason ?? ''), '预算触顶暂停', 60000);
    assert.match(after.migration.analysis.reason, /AI 分析次数已用完/);
    assert.match(after.migration.analysis.reason, /不会自动增加/);
    assert.equal(after.migration.analysis.callLimit, 1);
    assert.equal(after.production.usedCalls, 0);
    const button = page.getByRole('button', { name: 'AI 分析次数已用完', exact: true });
    await button.waitFor();
    assert.equal(await button.isDisabled(), true);
    assert.deepEqual(errors, []);
  } finally {
    await stopApp(app).catch(() => {});
    rmSync(base, { recursive: true, force: true });
  }
});



test('旧版密钥条目无效：请求发出前失败，界面显示具体原因且不留下调用记录', timeout, async () => {
  const base = mkdtempSync(join(tmpdir(), 'inkstone-migration-keyfail-e2e-'));
  const profile = join(base, 'profile'); mkdirSync(profile);
  const book = migrationProject({ title: '密钥失败试作', genre: '' }, 'migration20');
  const sourceId = crypto.randomUUID();
  const staged = stageSourceBytes(migrationRoot(profile), new TextEncoder().encode(sourceText3), { fileName: '原书.txt' });
  const committed = commitStagedSource(migrationRoot(profile), { projectId: book.id, sourceId, token: staged.token, chapters: staged.chapters });
  book.migration.source = { ...committed.source, sourceId };
  const db = openStore(join(profile, 'writing.sqlite'));
  try {
    db.putSnapshot(JSON.stringify({ projects: [book], projectId: book.id, chapterId: book.chapters[0].id }), 0);
    // 旧版加密块（含控制字节，不是合法明文密钥），模拟本机自定义 Pa 密钥来自旧版本。
    db.putCredential(Buffer.concat([Buffer.from('v10', 'latin1'), Buffer.alloc(79, 7)]));
  } finally { db.close(); }
  writeFileSync(join(profile, 'app-config.json'), JSON.stringify({ modelSource: 'local', localKeySource: 'user', roleLines: {}, lineModels: {} }), 'utf8');
  const { app, page, errors } = await launchDesktop({ root, profile, mode: 'app', blockFetch: '密钥失败用例禁止联网' });
  try {
    page.setDefaultTimeout(20000);
    await page.locator('.home').waitFor();
    await page.locator('.home button.home-card[data-value="' + book.id + '"]').click();
    await page.locator('#migration-card').waitFor();
    await page.getByRole('button', { name: '开始分析', exact: true }).click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '开始分析不再弹确认框');
    const failed = await waitProject(profile, b => b.migration.analysis?.state === 'failed', '旧版密钥条目无效时分析失败', 30000);
    assert.equal(failed.migration.analysis.usedCalls, 1);
    assert.match(failed.migration.analysis.reason, /Pa 线路保存的密钥无效或来自旧版格式/);
    assert.match(failed.migration.analysis.reason, /清除后重新输入/);
    assert.doesNotMatch(failed.migration.analysis.reason, /这一步没有完成/);
    assert.equal(failed.production.usedCalls, 0);
    assert.match(await page.locator('#migration-card').innerText(), /Pa 线路保存的密钥无效或来自旧版格式/);
    assert.equal(existsSync(join(profile, 'developer', 'model-traces.json')), false, '请求发出前失败不写调用记录');
    assert.deepEqual(errors, []);
  } finally {
    await stopApp(app).catch(() => {});
    rmSync(base, { recursive: true, force: true });
  }
});
