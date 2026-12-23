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
import { openPrepCard, closeWorkbenchDrawer } from '../fixtures/desktop-work.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const artifacts = join(root, 'tests', 'artifacts');
const evidence = join(artifacts, 'migration-evidence');
mkdirSync(evidence, { recursive: true });
const shot = async (page, name, locator) => {
  try { await locator.screenshot({ path: join(evidence, name), animations: 'disabled' }); }
  catch { await pageShot(page, name); }
};
const pageShot = (page, name) => page.screenshot({ path: join(evidence, name), animations: 'disabled' });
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
const sourceTextBatched = Array.from({ length: 3 }, (_, index) => '第' + (index + 1) + '章 批次章节' + (index + 1) + '\n' + ('青岚宗山门外的石阶被雨水打湿，少年林阿九把旧木匣抱在怀里，沿着长廊慢慢往前走。'.repeat(520))).join('\n');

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

// 迁书归档后，迁书档案与设置从顶栏「旧书参考」抽屉进入；写作准备从写作台次级抽屉进入。
async function openMigrationSettings(page) {
  if (await page.locator('.wb-overlay').count()) {
    await page.keyboard.press('Escape');
    await page.locator('.wb-overlay').first().waitFor({ state: 'detached' });
  }
  await page.locator('.archive-btn').click();
  await page.locator('.wb-archive-drawer').waitFor();
  await page.locator('.wb-archive-drawer [data-action="wb-secondary"][data-value="migration"]').click();
  await page.locator('.wb-secondary-drawer #migration-card').waitFor();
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
  await page.getByRole('button', { name: '开始 AI 读书', exact: true }).waitFor();
  const text = await card.innerText();
  assert.match(text, /旧书正文会发送给当前线路/);
  assert.match(text, /不占用写作计划的生成次数/);
  if (expectEstimate) assert.match(await page.locator('[data-migration-estimate]').innerText(), expectEstimate);
  await page.getByRole('button', { name: '开始 AI 读书', exact: true }).click();
  assert.equal(await page.locator('dialog[open]').count(), 0, '开始 AI 读书不再弹确认框');
}

test('迁书 20 章：导入切章预览→失败续跑分析→蓝图确认→映射→筹备自动应用→正文防泄漏→清除与重新导入→重启恢复', timeout, async () => {
  const base = mkdtempSync(join(tmpdir(), 'inkstone-migration-e2e-'));
  const profile = join(base, 'profile'); mkdirSync(profile);
  const original = join(base, '我的原书.txt'); writeFileSync(original, sourceText3, 'utf8');
  const other = join(base, '另一本.txt'); writeFileSync(other, '第一章 别的\n' + '别的正文内容'.repeat(60), 'utf8');
  const env = cleanEnv({ ZHIJIAN_MIGRATION_STUB: 'fail-once,settings-invalid-once,settings-slow' });
  const { app, page, errors } = await launchDesktop({ root, profile, mode: 'transport', env, blockFetch: true });
  let relaunched = null;
  try {
    page.setDefaultTimeout(20000);
    await page.locator('.home').waitFor();
    assert.equal(await page.evaluate(async () => (await window.zhijianDesktop.setDeveloperMode(true)).ok), true);
    await createProject(page, { title: '迁书二十章试作', choice: 'migration20' });
    // 迁书进行中临时入口：阶段标题区不横向溢出，内容区宽度受控
    const stageHead = await page.evaluate(() => {
      const head = document.querySelector('.wb-migration-head');
      const stage = document.querySelector('.wb-migration-stage');
      return { headOverflow: head.scrollWidth - head.clientWidth, stageOverflow: stage.scrollWidth - stage.clientWidth, stageW: Math.round(stage.getBoundingClientRect().width) };
    });
    assert.ok(stageHead.headOverflow <= 1 && stageHead.stageOverflow <= 1, '迁书阶段头部与内容不横向溢出：' + JSON.stringify(stageHead));
    assert.ok(stageHead.stageW > 320, '迁书阶段宽度可用：' + JSON.stringify(stageHead));
    assert.equal(await page.locator('#migration-card .prep-eyebrow').count(), 0, '标题区不重复显示眉题');
    // 四步轻量流程条：无外框卡片，真实阶段状态，未解锁禁用；页头入口降为次级按钮
    const initialSteps = await page.evaluate(() => {
      const ol = document.querySelector('.prep-stepper');
      const steps = [...ol.querySelectorAll('.mig-step')];
      const buttons = steps.map((li) => li.querySelector('.mig-step-button'));
      const cs = getComputedStyle(ol);
      return {
        labels: buttons.map((b) => b.textContent.trim().replace(/^[✓\d]+/u, '')),
        states: steps.map((li) => li.dataset.state),
        disabled: buttons.map((b) => b.getAttribute('aria-disabled')),
        currents: buttons.map((b) => b.getAttribute('aria-current')),
        classes: buttons.map((b) => b.className),
        bg: cs.backgroundColor, border: cs.borderTopWidth, display: cs.display, height: Math.round(ol.getBoundingClientRect().height),
        headBtn: document.querySelector('.prep-head-actions .button')?.className ?? '',
      };
    });
    assert.deepEqual(initialSteps.labels, ['导入旧书', 'AI 读书', '新书设定', '准备与写作']);
    assert.deepEqual(initialSteps.states, ['current', 'pending', 'pending', 'pending']);
    assert.deepEqual(initialSteps.disabled, [null, 'true', 'true', 'true']);
    assert.deepEqual(initialSteps.currents, ['step', null, null, null]);
    assert.ok(initialSteps.classes.every((name) => /\bmig-step-button\b/.test(name) && !/\bprep-step\b/.test(name)), '步骤按钮不再复用执行阶段胶囊类名');
    assert.equal(initialSteps.bg, 'rgba(0, 0, 0, 0)', '流程条去掉旧外框底色');
    assert.equal(initialSteps.border, '0px', '流程条去掉旧外框边线');
    assert.equal(initialSteps.display, 'flex');
    assert.ok(initialSteps.height <= 40, '流程条高度为轻量横行：' + initialSteps.height);
    assert.match(initialSteps.headBtn, /\btoolbar\b/);
    assert.doesNotMatch(initialSteps.headBtn, /\bprimary\b/, '页头查看准备进度不再抢主按钮');
    await page.evaluate(() => document.querySelector('[data-action="migration-step"][data-value="2"]').click());
    assert.equal(await page.locator('#migration-card .mig-panel').getAttribute('data-step'), '1', '未解锁步骤点击不跳转');
    await page.locator('#toast').filter({ hasText: '先完成第 1 步「导入旧书」后可进入' }).waitFor();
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
    // 保存章节后：第 1 步真实完成 ✓，当前第 2 步，第 3/4 步仍未解锁
    const parsedSteps = await page.evaluate(() => [...document.querySelectorAll('.prep-stepper .mig-step')].map((li) => ({ state: li.dataset.state, text: li.querySelector('.mig-step-button').textContent.trim(), disabled: li.querySelector('.mig-step-button').getAttribute('aria-disabled') })));
    assert.deepEqual(parsedSteps.map((s) => s.state), ['done', 'current', 'pending', 'pending']);
    assert.equal(parsedSteps[0].text, '✓导入旧书');
    assert.equal(parsedSteps[1].text, '2AI 读书');
    assert.deepEqual(parsedSteps.map((s) => s.disabled), [null, null, 'true', 'true']);
    // 参考阅读
    await page.locator('[data-action="migration-step"][data-value="1"]').click();
    await card.getByRole('button', { name: '查看旧书原文' }).click();
    await card.locator('.mig-chapter-list .button').first().click();
    await card.locator('.mig-reference textarea').waitFor();
    assert.match(await card.locator('.mig-reference textarea').inputValue(), /青岚宗的晨钟响了三遍/);
    await card.getByRole('button', { name: '收起原文' }).click();
    await page.locator('[data-action="migration-step"][data-value="2"]').click();

    // 分析：首次失败 → 继续读书成功
    await runAnalysisFromUi(page, profile, { expectEstimate: /预计使用 AI 约 4 次/ });
    await waitProject(profile, b => b.migration.analysis?.state === 'failed' && b.migration.analysis.usedCalls === 1, '第一次分析失败');
    await page.waitForFunction(() => document.querySelector('.task-trigger .task-pip') !== null);
    await page.locator('.task-trigger').click();
    const failedAnalysisItem = page.locator('.task-panel .task-view[data-task-state="failed"]').filter({ hasText: 'AI 读书' });
    await failedAnalysisItem.waitFor();
    assert.match(await failedAnalysisItem.innerText(), /AI 读书/);
    assert.match(await failedAnalysisItem.innerText(), /未完成/);
    assert.match(await failedAnalysisItem.innerText(), /继续读书/);
    await page.locator('.task-panel [data-action="close-task-panel"]').click();
    await page.locator('.task-panel').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: '继续读书', exact: true }).waitFor();
    await page.getByRole('button', { name: '继续读书', exact: true }).click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '继续读书不再弹确认框');
    book = await waitProject(profile, b => b.migration.profile && !b.migration.profile.confirmedAt && b.migration.analysis?.state === 'done', '蓝图候选生成', 60000);
    assert.equal(book.migration.analysis.usedCalls, 4, '一次失败重试 + 抽取 + 合并 + 抽象');
    assert.equal(book.production.usedCalls, 0, '迁书分析不占正式档 callLimit');
    assert.equal(book.production.callLimit, 30);
    assert.equal('callLimit' in book.migration.analysis, false, '迁书分析不再保存本地次数上限');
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
    // 旧书结构待确认：分区页签切换，保留剔除勾选与补充说明，主操作在窄窗口也始终可达
    const pendingCard = page.locator('#migration-card');
    await pendingCard.getByText('旧书结构（待确认）').waitFor();
    assert.equal(await pendingCard.locator('#migration-profile-tabs [role="tab"]').count(), 5, '旧书结构分为五个页签');
    assert.equal(await pendingCard.locator('[role="tab"][aria-selected="true"] .prep-tab-name').innerText(), '按剧情分段', '默认查看按剧情分段');
    assert.equal(await pendingCard.locator('#migration-profile-panel-segments').isVisible(), true);
    assert.equal(await pendingCard.locator('#migration-profile-panel-rhythm').isVisible(), false, '非当前分区隐藏');
    const layoutCheck = async (label) => {
      const info = await page.evaluate(() => {
        const scroller = document.querySelector('.main-scroll');
        const foot = document.querySelector('.mig-profile-foot');
        const button = foot?.querySelector('button');
        const rect = button?.getBoundingClientRect();
        const tabs = [...document.querySelectorAll('#migration-profile-tabs [role="tab"]')].map((tab) => tab.getBoundingClientRect());
        const orb = document.querySelector('.assistant-ball, .assistant-floating')?.getBoundingClientRect();
        const orbOverlap = Boolean(orb && rect && !(rect.right <= orb.left || rect.left >= orb.right || rect.bottom <= orb.top || rect.top >= orb.bottom));
        return {
          scrollOverflow: (scroller?.scrollWidth ?? 0) - (scroller?.clientWidth ?? 0),
          docOverflow: document.documentElement.scrollWidth - window.innerWidth,
          tabOverflow: Math.max(0, ...tabs.map((r) => Math.round(r.right - window.innerWidth))),
          buttonTop: rect ? Math.round(rect.top) : -1,
          buttonBottom: rect ? Math.round(rect.bottom) : -1,
          orbOverlap,
          viewportHeight: window.innerHeight
        };
      });
      assert.ok(info.scrollOverflow <= 1 && info.docOverflow <= 1 && info.tabOverflow <= 1, label + ' 无横向溢出：' + JSON.stringify(info));
      assert.ok(info.buttonTop >= 0 && info.buttonBottom <= info.viewportHeight + 1 && !info.orbOverlap, label + ' 确认按钮在视口内且不被遮挡：' + JSON.stringify(info));
    };
    await layoutCheck('1424 宽屏');
    await pageShot(page, 'profile-tabs-segments-1424x921.png');
    await pendingCard.locator('#migration-profile-note').fill('保留主角功能位，剔除次要对手位');
    await pendingCard.getByRole('tab', { name: /每章起伏与悬念/ }).click();
    assert.equal(await pendingCard.locator('[role="tab"][aria-selected="true"] .prep-tab-name').innerText(), '每章起伏与悬念');
    assert.equal(await pendingCard.locator('#migration-profile-panel-rhythm').isVisible(), true);
    assert.equal(await pendingCard.locator('#migration-profile-panel-segments').isVisible(), false);
    assert.equal(await pendingCard.locator('#migration-profile-note').inputValue(), '保留主角功能位，剔除次要对手位', '切换分区保留补充说明');
    await pageShot(page, 'profile-tabs-rhythm-1424x921.png');
    await pendingCard.locator('#migration-profile-tab-rhythm').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await pendingCard.locator('[role="tab"][aria-selected="true"] .prep-tab-name').innerText(), '读者期待与回报', '方向键切换分区');
    await pageShot(page, 'profile-tabs-chains-1424x921.png');
    await pendingCard.getByRole('tab', { name: /角色作用与说话风格/ }).click();
    await page.locator('[data-migration-drop="role:role-2"]').uncheck();
    assert.match(await pendingCard.locator('.mig-profile-status').innerText(), /已剔除 1 条/);
    await pendingCard.getByRole('tab', { name: /按剧情分段/ }).click();
    await pendingCard.getByRole('tab', { name: /角色作用与说话风格/ }).click();
    assert.equal(await page.locator('[data-migration-drop="role:role-2"]').isChecked(), false, '切换分区保留剔除勾选');
    for (const [width, height, name] of [[960, 860, 'profile-tabs-roles-960x860.png'], [760, 860, 'profile-tabs-roles-760x860.png']]) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(w, h); win.center(); }, [width, height]);
      await page.waitForTimeout(300);
      await layoutCheck(width + ' 窄窗口');
      await pageShot(page, name);
    }
    await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1424, 921); win.center(); });
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: '确认旧书结构', exact: true }).click();
    book = await waitProject(profile, b => Boolean(b.migration.profile?.confirmedAt), '蓝图确认');
    assert.equal(book.migration.profile.roleSlots.length, 1);
    assert.ok(book.migration.profile.droppedIds.includes('role:role-2'));
    assert.equal(book.migration.profile.note, '保留主角功能位，剔除次要对手位');
    // 新设定与映射：三模式选择起始页 → 各自专属页 → 逐项检查卡
    await page.locator('[data-migration-settings-view="choose"]').waitFor();
    const settingsCard = page.locator('#migration-card');
    assert.equal(await page.locator('[data-migration-settings-view="choose"] input, [data-migration-settings-view="choose"] textarea, [data-migration-settings-view="choose"] select').count(), 0, '模式选择起始页不放任何输入框');
    await settingsCard.getByRole('heading', { name: '选一种写法，按这条路走', exact: true }).waitFor();
    const modeText = await settingsCard.locator('[data-migration-settings-mode-block]').innerText();
    assert.match(modeText, /需填 5–7 项[\s\S]*我自己来写[\s\S]*开始填写/);
    assert.match(modeText, /只需 1–2 个输入框[\s\S]*和 AI 一起写[\s\S]*写两句/);
    assert.match(modeText, /无需填写[\s\S]*全部交给 AI[\s\S]*直接构思/);
    await pageShot(page, 'new-settings-choose-1424x921.png');
    {
      await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(760, 860); win.center(); });
      await page.waitForTimeout(300);
      const overflow = await page.evaluate(() => {
        const scroller = document.querySelector('.main-scroll');
        const card = document.querySelector('#migration-card');
        const rect = card?.getBoundingClientRect();
        return { scroll: (scroller?.scrollWidth ?? 0) - (scroller?.clientWidth ?? 0), doc: document.documentElement.scrollWidth - window.innerWidth, cardRight: rect ? Math.round(rect.right - innerWidth) : 0 };
      });
      assert.ok(overflow.scroll <= 1 && overflow.doc <= 1 && overflow.cardRight <= 1, '模式选择 760 无横向溢出：' + JSON.stringify(overflow));
      await pageShot(page, 'new-settings-choose-760x860.png');
      await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1424, 921); win.center(); });
      await page.waitForTimeout(300);
    }

    // 我自己来写：问答式编号字段与选填折叠
    await page.locator('[data-action="migration-settings-mode"][data-value="self"]').click();
    const selfView = page.locator('[data-migration-settings-view="form"][data-migration-settings-mode="self"]');
    await selfView.waitFor();
    assert.equal(await page.locator('#migration-new-genre').getAttribute('class'), 'ui-input');
    assert.equal(await page.locator('#migration-premise').getAttribute('class'), 'ui-textarea');
    assert.equal(await page.locator('#migration-new-genre').getAttribute('aria-required'), 'true');
    assert.equal(await page.locator('#migration-premise').getAttribute('aria-required'), 'true');
    assert.equal(await settingsCard.locator('.ui-field-req').count(), 2, '仅新题材与主线标记必填');
    assert.match(await settingsCard.innerText(), /这是一个什么样的故事？[\s\S]*新题材[\s\S]*故事从哪儿开始，最后走向哪里？[\s\S]*新书的主线与结局[\s\S]*这个世界靠什么运转？[\s\S]*主角是谁，从哪里出发？[\s\S]*还会遇到哪些重要的人？/);
    assert.equal(await page.locator('#migration-new-genre').getAttribute('maxlength'), '60');
    assert.equal(await page.locator('#migration-premise').getAttribute('maxlength'), '2400');
    assert.equal(await page.locator('#migration-world-direction').getAttribute('maxlength'), '1200');
    assert.equal(await page.locator('#migration-protagonist').getAttribute('maxlength'), '1200');
    assert.equal(await page.locator('#migration-characters').getAttribute('maxlength'), '1600');
    assert.equal(await page.locator('#migration-forbidden').getAttribute('maxlength'), '600');
    assert.equal(await page.locator('#migration-idea').isVisible(), false, '选填项默认折叠');
    assert.equal(await page.locator('#migration-strategy').getAttribute('class'), 'ui-select');
    assert.match(await page.locator('#migration-new-genre-count').innerText(), /^0\/60$/);
    const ideaText = '失忆修复师在公开校验上复原被篡改的契约，一边查旧案，一边保住师妹的记忆。';
    const ideaFold = selfView.locator('details.ui-opt-fold').filter({ hasText: '核心创意' });
    await ideaFold.locator('summary').click();
    await page.locator('#migration-idea').waitFor({ state: 'visible' });
    const forbiddenFold = selfView.locator('details.ui-opt-fold').filter({ hasText: '不想保留的旧书内容' });
    await forbiddenFold.locator('summary').click();
    await page.locator('#migration-forbidden').waitFor({ state: 'visible' });
    await page.locator('#migration-idea').fill(ideaText);
    assert.match(await page.locator('#migration-idea-count').innerText(), new RegExp('^' + ideaText.length + '/600$'));
    await page.locator('#migration-protagonist').fill('修复行会的年轻抄录员沈砚');
    await page.locator('#migration-forbidden').fill('青岚宗');
    await pageShot(page, 'new-settings-self-1424x921.png');
    // 760 窄屏自己写页无横向溢出
    {
      await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(760, 860); win.center(); });
      await page.waitForTimeout(300);
      const overflow = await page.evaluate(() => {
        const scroller = document.querySelector('.main-scroll');
        const card = document.querySelector('#migration-card');
        const rect = card?.getBoundingClientRect();
        const inputs = [...document.querySelectorAll('#migration-card .ui-input, #migration-card .ui-textarea, #migration-card .ui-select')].map((node) => node.getBoundingClientRect());
        return { scroll: (scroller?.scrollWidth ?? 0) - (scroller?.clientWidth ?? 0), doc: document.documentElement.scrollWidth - window.innerWidth, cardRight: rect ? Math.round(rect.right - innerWidth) : 0, controlRight: Math.max(0, ...inputs.map((r) => Math.round(r.right - innerWidth))) };
      });
      assert.ok(overflow.scroll <= 1 && overflow.doc <= 1 && overflow.cardRight <= 1 && overflow.controlRight <= 1, '自己写页 760 无横向溢出：' + JSON.stringify(overflow));
      await pageShot(page, 'new-settings-self-760x860.png');
      await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1424, 921); win.center(); });
      await page.waitForTimeout(300);
    }
    // 必填缺项：点下一步仍留在自己写页并聚焦新题材/主线，不调用模型、不丢已填内容
    await page.getByRole('button', { name: '下一步：生成并检查新书设定', exact: true }).click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '缺项不弹确认框');
    assert.equal(await selfView.isVisible(), true, '缺项留在自己写页');
    assert.equal(await page.locator('#migration-new-genre').getAttribute('aria-invalid'), 'true');
    assert.equal(await page.locator('#migration-premise').getAttribute('aria-invalid'), 'true');
    assert.equal(await page.locator('#migration-new-genre-error').isVisible(), true);
    assert.equal(await page.locator('#migration-premise-error').isVisible(), true);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'migration-new-genre', '缺项定位并聚焦新题材');
    assert.equal(await page.locator('#migration-idea').inputValue(), ideaText, '缺项提示不丢核心创意');
    assert.equal(await page.locator('#migration-protagonist').inputValue(), '修复行会的年轻抄录员沈砚', '缺项提示不丢已填内容');
    assert.equal(await page.locator('#migration-forbidden').inputValue(), '青岚宗', '缺项提示不丢规避约束');
    book = readProject(profile);
    assert.equal(book.migration.analysis.usedCalls, 4, '缺项拦截不调用模型');
    await page.locator('#migration-new-genre').fill('奇幻');
    assert.equal(await page.locator('#migration-new-genre').getAttribute('aria-invalid'), null, '补齐后即时清除缺项标记');
    assert.equal(await page.locator('#migration-new-genre-error').isVisible(), false);
    assert.match(await page.locator('#migration-new-genre-count').innerText(), /^2\/60$/);
    // 再点：只缺主线，聚焦主线
    await page.getByRole('button', { name: '下一步：生成并检查新书设定', exact: true }).click();
    assert.equal(await selfView.isVisible(), true);
    assert.equal(await page.locator('#migration-premise').getAttribute('aria-invalid'), 'true');
    assert.equal(await page.locator('#migration-premise-error').isVisible(), true);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'migration-premise', '缺项定位并聚焦主线');
    await page.locator('#migration-premise').fill('记忆会流失的修复师，在公开校验仪式上复原被篡改的契约，揭开旧案。');
    assert.match(await page.locator('#migration-premise-count').innerText(), /^\d+\/2400$/);
    await pageShot(page, 'new-settings-self-filled-1424x921.png');
    // 填写阶段可更换填写方式：草稿不丢；一起写保留两个主要输入框；全部交给 AI 无需手写
    await page.getByRole('button', { name: '更换填写方式', exact: true }).click();
    await page.locator('[data-migration-settings-view="choose"]').waitFor();
    await page.locator('[data-migration-settings-view="choose"]').waitFor();
    await page.locator('[data-action="migration-settings-mode"][data-value="hybrid"]').click();
    const hybridView = page.locator('[data-migration-settings-view="form"][data-migration-settings-mode="hybrid"]');
    await hybridView.waitFor();
    assert.equal(await page.locator('#migration-new-genre').inputValue(), '奇幻');
    assert.equal(await page.locator('#migration-idea').inputValue(), ideaText);
    assert.equal(await page.locator('#migration-premise').count(), 0, '一起写页不铺开详细字段');
    assert.equal(await page.locator('#migration-forbidden').inputValue(), '青岚宗');
    assert.equal(await page.getByRole('button', { name: '下一步：生成并检查新书设定', exact: true }).isVisible(), true);
    assert.match(await hybridView.locator('[data-migration-hybrid-flow]').innerText(), /写下想法[\s\S]*AI 生成设定与结构[\s\S]*在一张检查页看一遍、原地改/);
    assert.match(await hybridView.locator('[data-migration-ai-targets]').innerText(), /AI 将生成[\s\S]*世界设定方向[\s\S]*主要角色方向/);
    assert.match(await hybridView.innerText(), /本次调用 2 次（生成设定 1 次 \+ 生成新书设定 1 次）/);
    assert.match(await hybridView.innerText(), /AI 读书已用 \d+ 次（另计）/);
    assert.doesNotMatch(await hybridView.innerText(), /12 \/ 30/);
    await pageShot(page, 'new-settings-hybrid-1424x921.png');
    await page.getByRole('button', { name: '更换填写方式', exact: true }).click();
    await page.locator('[data-migration-settings-view="choose"]').waitFor();
    await page.locator('[data-action="migration-settings-mode"][data-value="ai"]').click();
    const allAiView = page.locator('[data-migration-settings-view="form"][data-migration-settings-mode="ai"]');
    await allAiView.waitFor();
    assert.equal(await allAiView.locator('[aria-required="true"]').count(), 0, '全部交给 AI 没有必填输入框');
    assert.match(await allAiView.innerText(), /今天不用动笔/);
    for (const label of ['新题材', '主线与结局', '世界设定方向', '主角起点', '主要角色方向']) assert.match(await allAiView.locator('.ui-taskline').innerText(), new RegExp(label));
    assert.equal(await page.locator('#migration-forbidden').inputValue(), '青岚宗');
    assert.equal(await page.getByRole('button', { name: '开始生成新书设定', exact: true }).isVisible(), true);
    await pageShot(page, 'new-settings-all-ai-1424x921.png');
    await page.getByRole('button', { name: '更换填写方式', exact: true }).click();
    await page.locator('[data-migration-settings-view="choose"]').waitFor();
    await page.locator('[data-action="migration-settings-mode"][data-value="self"]').click();
    await selfView.waitFor();
    assert.equal(await page.locator('#migration-new-genre').inputValue(), '奇幻', '来回切换后已填新题材仍在');
    assert.equal(await page.locator('#migration-premise').inputValue(), '记忆会流失的修复师，在公开校验仪式上复原被篡改的契约，揭开旧案。');
    assert.equal(await page.locator('#migration-idea').inputValue(), ideaText, '已填核心创意仍在');
    assert.equal(await page.locator('#migration-protagonist').inputValue(), '修复行会的年轻抄录员沈砚');

    // 自己写点一次主按钮：只调用 1 次 migration-map，完成后直接进入唯一检查页
    await page.getByRole('button', { name: '下一步：生成并检查新书设定', exact: true }).click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '生成新书设定不弹二次确认');
    const readView = page.locator('[data-migration-settings-view="read"]');
    await readView.waitFor({ timeout: 30000 });
    book = await waitProject(profile, b => b.migration.analysis?.usedCalls === 5 && Boolean(b.migration.mapping?.draft), '自己写生成新书设定');
    assert.equal(await readView.getAttribute('data-migration-settings-state'), 'draft');
    assert.equal(book.migration.analysis.usedCalls, 5, '自己写只新增 1 次结构生成调用');
    assert.equal(book.production.usedCalls, 0, '新书设定不占写作计划次数');
    assert.equal(book.migration.mapping.draft.solutions, '主角用公开校验仪式逐条复原记录，并让对手亲手确认结果。');
    assert.equal(book.migration.settingsSeed.newGenre, '奇幻');
    assert.match(book.migration.settingsSeed.premise, /记忆会流失的修复师/);
    assert.equal(book.migration.settingsSeed.worldDirection, '', '自己写未填字段不被 map 私自改写');
    assert.equal(await readView.getByRole('heading', { name: '检查新书设定', exact: true }).isVisible(), true);
    assert.equal(await readView.locator('.ui-check-card').count(), 4, '唯一检查页四张固定阅读卡');
    assert.deepEqual(await readView.locator('.ui-check-card .ui-reading-card-title').allInnerTexts(), ['题材与创意', '主线与结局', '世界设定', '主角与其他人物']);
    const checkCard = (key) => readView.locator('[data-settings-card="' + key + '"]');
    assert.match(await checkCard('genre').innerText(), /奇幻/);
    assert.match(await checkCard('genre').innerText(), /失忆修复师在公开校验上复原/);
    assert.match(await checkCard('premise').innerText(), /记忆会流失的修复师/);
    assert.match(await checkCard('premise').innerText(), /新世界里主角所在的修复行会/);
    assert.match(await checkCard('premise').innerText(), /主角用公开校验仪式逐条复原记录/);
    assert.match(await checkCard('world').innerText(), /力量来自可验证的契约/);
    assert.match(await checkCard('cast').innerText(), /修复行会的年轻抄录员沈砚/);
    // 旧草案审查/重构对照/缺项警告/笔形改写/返回修改/多余入口都不在检查页
    const checkText = await readView.innerText();
    for (const forbidden of ['重构对照', '新旧对比', '角色作用对照', '读者期待与回报', '每章写作安排预览', '结构校验码', '记录详情', '待确认', '待补齐', '缺少核心内容', '补齐', '返回修改', '查看准备进度', '改写设定', '随时可改', '改写模式', '改写中', '新书设定草案', '生成草案']) {
      assert.equal(checkText.includes(forbidden), false, '检查页不出现旧内容：' + forbidden);
    }
    for (const selector of ['[data-action="migration-settings-back-to-form"]', '[data-action="migration-settings-back"]', '[data-action="migration-edit-mapping"]', '[data-action="migration-generate-map"]', '[data-migration-rewrite-toggle]', '.ui-pen-button', '[data-rewrite-tip]', '.ui-info-rail-overview', '.ui-info-rail-facts', '[data-info-rail-meta]', '[data-info-rail-top]']) {
      assert.equal(await readView.locator(selector).count(), 0, '检查页不出现旧入口：' + selector);
    }
    assert.equal(await readView.locator('.ui-reading-foot').count(), 0, '页面底部不重复最终操作区');
    assert.equal(await readView.locator('input, textarea, select').count(), 0, '阅读态不显示输入框');

    // 右侧只留 01-04 目录与唯一主操作「下一步：准备与写作」
    const infoRail = readView.locator('[data-info-rail]');
    assert.equal(await infoRail.isVisible(), true, '检查页显示常驻信息侧栏');
    assert.equal(await infoRail.getAttribute('aria-label'), '新书设定目录与操作');
    assert.equal(await infoRail.locator('nav[aria-label="本页目录"]').count(), 1, '侧栏目录使用 nav 语义');
    assert.equal(await infoRail.locator('.ui-info-rail-item').count(), 4, '侧栏只列 01-04 目录');
    const railTexts = (await infoRail.locator('.ui-info-rail-item').allInnerTexts()).map((text) => text.replace(/\s+/gu, ' ').trim());
    assert.deepEqual(railTexts, ['01 题材与创意', '02 主线与结局', '03 世界设定', '04 主角与其他人物']);
    assert.equal(await infoRail.locator('[aria-current="location"]').count(), 1, '当前分节高亮唯一');
    const nextBtn = infoRail.locator('[data-info-rail-actions] [data-action="migration-confirm-mapping"]');
    assert.equal(await nextBtn.count(), 1, '唯一主操作常驻侧栏');
    assert.equal((await nextBtn.innerText()).trim(), '下一步：准备与写作');
    assert.equal(await nextBtn.isDisabled(), false, '缺辅助字段也不禁用主操作');
    assert.equal(await readView.locator('[data-action="migration-confirm-mapping"]').count(), 1, '页面不重复主操作');
    const buttonLabels = (await readView.locator('button').allInnerTexts()).map((text) => text.trim()).sort();
    assert.deepEqual(buttonLabels, ['下一步：准备与写作', '修改', '修改', '修改', '修改'].sort(), '检查页只有四张卡的修改与唯一主操作');
    const idleEdits = await readView.locator('.ui-check-card .ui-card-edit-btn').evaluateAll((nodes) => nodes.map((node) => {
      const cs = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return { text: node.innerText.trim(), width: Math.round(rect.width), height: Math.round(rect.height), bg: cs.backgroundColor, border: parseFloat(cs.borderTopWidth), visible: cs.visibility !== 'hidden' && cs.display !== 'none' && rect.width > 0 && rect.height > 0 };
    }));
    assert.equal(idleEdits.length, 4, '每张卡初始就带修改按钮');
    for (const item of idleEdits) {
      assert.equal(item.visible, true, '初始修改按钮可见：' + JSON.stringify(item));
      assert.ok(item.width > 30 && item.height >= 28, '初始修改按钮有可点尺寸：' + JSON.stringify(item));
      assert.equal(item.text, '修改');
      assert.ok(item.border >= 1 && item.bg !== 'rgba(0, 0, 0, 0)', '空闲态修改按钮有边框与底色：' + JSON.stringify(item));
    }
    const railLayout = await page.evaluate(() => {
      const rail = document.querySelector('[data-migration-settings-view="read"] [data-info-rail]');
      const main = document.querySelector('[data-migration-settings-view="read"] .ui-info-rail-main');
      const actions = rail.querySelector('[data-info-rail-actions]');
      const primary = actions.querySelector('[data-action="migration-confirm-mapping"]');
      const card = document.querySelector('#migration-card .ui-check-card');
      const viewport = document.querySelector('.main-scroll').getBoundingClientRect();
      const rr = rail.getBoundingClientRect(), mr = main.getBoundingClientRect(), ar = actions.getBoundingClientRect(), pr = primary.getBoundingClientRect(), cr = card.getBoundingClientRect();
      const inView = (rect) => rect.top >= viewport.top && rect.left >= 0 && rect.bottom <= viewport.bottom && rect.right <= innerWidth;
      return { position: getComputedStyle(rail).position, railRight: Math.round(rr.right), mainRight: Math.round(mr.right), actionsInRail: rail.contains(actions), primaryInView: inView(pr), actionsInView: inView(ar), overlapCard: !(rr.left >= cr.right - 1 || rr.right <= cr.left + 1), railWidth: Math.round(rr.width) };
    });
    assert.equal(railLayout.position, 'sticky', '桌面侧栏吸附');
    assert.ok(railLayout.railRight <= 1424 && railLayout.railRight > railLayout.mainRight, '侧栏在主内容区右侧且不溢出：' + JSON.stringify(railLayout));
    assert.equal(railLayout.actionsInRail, true, '最终操作区在常驻侧栏内');
    assert.equal(railLayout.primaryInView, true, '未滚动时唯一主按钮就在视口内：' + JSON.stringify(railLayout));
    assert.equal(railLayout.actionsInView, true, '常驻操作区初始在视口内');
    assert.equal(railLayout.overlapCard, false, '侧栏不遮挡正文卡片');
    await pageShot(page, 'new-settings-reading-1424x921.png');
    // 滚动到正文中部与底部：主按钮与常驻目录仍固定在视口内可点
    for (const [ratio, label] of [[0.5, 'mid'], [1, 'bottom']]) {
      await page.evaluate((r) => { const s = document.querySelector('.main-scroll'); s.scrollTop = Math.round((s.scrollHeight - s.clientHeight) * r); }, ratio);
      await page.waitForTimeout(200);
      const sticky = await page.evaluate(() => {
        const viewport = document.querySelector('.main-scroll').getBoundingClientRect();
        const inView = (el) => { const rect = el.getBoundingClientRect(); return rect.top >= viewport.top && rect.left >= 0 && rect.bottom <= viewport.bottom && rect.right <= innerWidth; };
        const rail = document.querySelector('[data-migration-settings-view="read"] [data-info-rail]');
        const primary = rail.querySelector('[data-action="migration-confirm-mapping"]');
        const card = document.querySelector('#migration-card .ui-check-card');
        const rr = rail.getBoundingClientRect(), cr = card.getBoundingClientRect();
        return { scrollTop: document.querySelector('.main-scroll').scrollTop, primaryInView: inView(primary), railInView: inView(rail), overlapCard: !(rr.left >= cr.right - 1 || rr.right <= cr.left + 1) };
      });
      assert.ok(sticky.scrollTop > 0, '页面已滚动到' + label);
      assert.equal(sticky.primaryInView, true, '滚动后主按钮仍可见：' + label + ' ' + JSON.stringify(sticky));
      assert.equal(sticky.railInView, true, '滚动后侧栏仍在视口内：' + label);
      assert.equal(sticky.overlapCard, false, '常驻侧栏不遮挡正文');
      await pageShot(page, 'new-settings-reading-scrolled-' + label + '-1424x921.png');
    }
    await page.evaluate(() => { const s = document.querySelector('.main-scroll'); if (s) s.scrollTop = 0; });
    await page.waitForTimeout(150);
    // 760 窄屏检查页无横向溢出，目录折叠为吸顶条、主按钮常驻
    {
      await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(760, 860); win.center(); });
      await page.waitForTimeout(300);
      const overflow = await page.evaluate(() => {
        const scroller = document.querySelector('.main-scroll');
        const card = document.querySelector('#migration-card');
        const rect = card?.getBoundingClientRect();
        const cards = [...document.querySelectorAll('#migration-card .ui-reading-card')].map((node) => node.getBoundingClientRect());
        return { scroll: (scroller?.scrollWidth ?? 0) - (scroller?.clientWidth ?? 0), doc: document.documentElement.scrollWidth - window.innerWidth, cardRight: rect ? Math.round(rect.right - innerWidth) : 0, readingRight: Math.max(0, ...cards.map((r) => Math.round(r.right - innerWidth))) };
      });
      assert.ok(overflow.scroll <= 1 && overflow.doc <= 1 && overflow.cardRight <= 1 && overflow.readingRight <= 1, '检查页 760 无横向溢出：' + JSON.stringify(overflow));
      const narrowSteps = await page.evaluate(() => {
        const ol = document.querySelector('.prep-stepper');
        const steps = [...ol.querySelectorAll('.mig-step')].map((li) => { const r = li.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right) }; });
        const rect = ol.getBoundingClientRect();
        return { display: getComputedStyle(ol).display, height: Math.round(rect.height), steps, overflow: ol.scrollWidth - ol.clientWidth };
      });
      assert.equal(narrowSteps.display, 'flex', '760 宽步骤条保持轻量横行');
      assert.ok(narrowSteps.height <= 40, '760 宽步骤条不挤压正文：' + JSON.stringify(narrowSteps));
      assert.ok(narrowSteps.steps.every((s) => s.top === narrowSteps.steps[0].top), '760 宽四步同一行：' + JSON.stringify(narrowSteps));
      assert.ok(narrowSteps.overflow <= 1 && narrowSteps.steps.every((s) => s.left >= 0 && s.right <= 760), '760 宽步骤条无横向溢出：' + JSON.stringify(narrowSteps));
      const narrowRail = await page.evaluate(() => {
        const rail = document.querySelector('[data-migration-settings-view="read"] [data-info-rail]');
        const fold = rail.querySelector('[data-info-rail-fold]');
        const card = document.querySelector('#migration-card .ui-reading-card');
        const rr = rail.getBoundingClientRect(), cr = card.getBoundingClientRect();
        return { position: getComputedStyle(rail).position, open: fold.open, toggleH: Math.round(fold.querySelector('summary').getBoundingClientRect().height), railBottom: Math.round(rr.bottom), cardTop: Math.round(cr.top), railLeft: Math.round(rr.left), railRight: Math.round(rr.right) };
      });
      assert.equal(narrowRail.position, 'sticky', '窄屏侧栏折叠后吸顶常驻');
      assert.equal(narrowRail.open, false, '窄屏侧栏默认折叠');
      assert.ok(narrowRail.toggleH > 0 && narrowRail.railBottom <= narrowRail.cardTop, '折叠目录在正文上方且不遮挡：' + JSON.stringify(narrowRail));
      await pageShot(page, 'new-settings-reading-760x860.png');
      await page.evaluate(() => { const s = document.querySelector('.main-scroll'); s.scrollTop = Math.round((s.scrollHeight - s.clientHeight) * 0.6); });
      await page.waitForTimeout(200);
      const narrowSticky = await page.evaluate(() => {
        const scrollerRect = document.querySelector('.main-scroll').getBoundingClientRect();
        const inView = (el) => { const rect = el.getBoundingClientRect(); return rect.top >= scrollerRect.top && rect.left >= 0 && rect.bottom <= scrollerRect.bottom && rect.right <= innerWidth; };
        const rail = document.querySelector('[data-migration-settings-view="read"] [data-info-rail]');
        const primary = rail.querySelector('[data-action="migration-confirm-mapping"]');
        const scroller = document.querySelector('.main-scroll');
        return { scrollTop: scroller.scrollTop, primaryInView: inView(primary), railWidth: Math.round(rail.getBoundingClientRect().width), overflow: scroller.scrollWidth - scroller.clientWidth };
      });
      assert.ok(narrowSticky.scrollTop > 0, '760 页面已滚动');
      assert.equal(narrowSticky.primaryInView, true, '760 滚动后唯一主按钮仍可见：' + JSON.stringify(narrowSticky));
      assert.ok(narrowSticky.overflow <= 1, '760 常驻操作条无横向溢出');
      await pageShot(page, 'new-settings-reading-760-scrolled.png');
      await page.evaluate(() => { const s = document.querySelector('.main-scroll'); if (s) s.scrollTop = 0; });
      await page.waitForTimeout(150);
      await readView.locator('[data-info-rail-fold] > summary').click();
      const expandedRail = await page.evaluate(() => {
        const rail = document.querySelector('[data-migration-settings-view="read"] [data-info-rail]');
        const fold = rail.querySelector('[data-info-rail-fold]');
        const items = [...rail.querySelectorAll('.ui-info-rail-item')].map((node) => node.getBoundingClientRect());
        const scroller = document.querySelector('.main-scroll');
        return { open: fold.open, visible: items.filter((r) => r.width > 0 && r.height > 0).length, overflow: scroller.scrollWidth - scroller.clientWidth, doc: document.documentElement.scrollWidth - innerWidth };
      });
      assert.equal(expandedRail.open, true, '窄屏可展开目录');
      assert.equal(expandedRail.visible, 4, '展开后显示全部目录项');
      assert.ok(expandedRail.overflow <= 1 && expandedRail.doc <= 1, '展开目录无横向溢出：' + JSON.stringify(expandedRail));
      await pageShot(page, 'new-settings-reading-760-expanded.png');
      await readView.locator('[data-info-rail-link="migration-card-premise"]').click();
      await page.waitForTimeout(600);
      assert.equal(await readView.locator('[data-info-rail-fold]').getAttribute('open'), null, '窄屏点击目录项后自动收起');
      assert.equal(await readView.locator('[data-info-rail-link="migration-card-premise"]').getAttribute('aria-current'), 'location');
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'migration-card-premise', '窄屏点击目录项聚焦对应分节');
      await page.evaluate(() => { const scroller = document.querySelector('.main-scroll'); if (scroller) scroller.scrollTop = 0; });
      await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1424, 921); win.center(); });
      await page.waitForTimeout(300);
    }

    // 桌面目录交互：点击定位并聚焦、滚动高亮、方向键与 Enter
    await infoRail.locator('[data-info-rail-link="migration-card-premise"]').click();
    await page.waitForTimeout(700);
    await page.waitForFunction(() => document.querySelector('[data-migration-settings-view="read"] [data-info-rail-link="migration-card-premise"]')?.getAttribute('aria-current') === 'location', null, { timeout: 5000 });
    assert.equal(await infoRail.locator('[data-info-rail-link="migration-card-premise"]').getAttribute('aria-current'), 'location', '点击目录项高亮对应分节');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'migration-card-premise', '点击目录项聚焦对应分节');
    assert.match(await infoRail.locator('[data-info-rail-current]').textContent(), /02 主线与结局/);
    const clickedView = await page.evaluate(() => {
      const scroller = document.querySelector('.main-scroll').getBoundingClientRect();
      const card = document.querySelector('#migration-card-premise').getBoundingClientRect();
      return { top: Math.round(card.top - scroller.top), visible: card.top >= scroller.top && card.bottom <= scroller.bottom };
    });
    assert.ok(clickedView.visible, '点击目录项滚动到对应分节：' + JSON.stringify(clickedView));
    // 滚动到页底时高亮随当前位置更新（短页最后分节为 04）
    await page.evaluate(() => { const scroller = document.querySelector('.main-scroll'); scroller.scrollTop = scroller.scrollHeight; });
    await page.waitForTimeout(400);
    assert.equal(await infoRail.locator('[data-info-rail-link="migration-card-cast"]').getAttribute('aria-current'), 'location', '滚动时高亮当前分节');
    assert.equal(await infoRail.locator('[aria-current="location"]').count(), 1);
    assert.match(await infoRail.locator('[data-info-rail-current]').textContent(), /04 主角与其他人物/);
    await infoRail.locator('[data-info-rail-link="migration-card-genre"]').focus();
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-info-rail-link')), 'migration-card-premise', '方向键在目录项间移动焦点');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(700);
    await page.waitForFunction(() => document.querySelector('[data-migration-settings-view="read"] [data-info-rail-link="migration-card-premise"]')?.getAttribute('aria-current') === 'location', null, { timeout: 5000 });
    assert.match(await infoRail.locator('[data-info-rail-link="migration-card-premise"]').getAttribute('aria-current'), /^location$/, '键盘 Enter 定位目录项');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'migration-card-premise');
    await page.evaluate(() => { const scroller = document.querySelector('.main-scroll'); if (scroller) scroller.scrollTop = 0; });
    await page.waitForTimeout(150);

    // 原地编辑：只让该卡进入编辑态，沿用阅读排版，不重绘其他卡、不丢滚动位置
    await page.evaluate(() => {
      const s = document.querySelector('.main-scroll');
      const target = document.querySelector('#migration-card [data-settings-card="premise"]');
      s.scrollTop += target.getBoundingClientRect().top - s.getBoundingClientRect().top - 24;
    });
    await page.waitForTimeout(200);
    const readingMetricsBefore = await page.evaluate(() => {
      const card = document.querySelector('#migration-card [data-settings-card="premise"]');
      const body = card.querySelector('.ui-reading-card-body');
      const prose = card.querySelector('.ui-read-prose p');
      const style = getComputedStyle(prose);
      const cardRect = card.getBoundingClientRect(), bodyRect = body.getBoundingClientRect();
      return { fontSize: parseFloat(style.fontSize), lineHeight: parseFloat(style.lineHeight), letterSpacing: style.letterSpacing, bodyWidth: Math.round(bodyRect.width), bodyLeft: Math.round(bodyRect.left - cardRect.left) };
    });
    const editStart = await page.evaluate(() => {
      window.__checkNodes = [...document.querySelectorAll('#migration-card .ui-check-card')];
      return document.querySelector('.main-scroll').scrollTop;
    });
    await checkCard('premise').locator('.ui-card-edit-btn').click();
    const premiseBox = page.locator('#migration-premise');
    await premiseBox.waitFor();
    assert.equal(await premiseBox.getAttribute('contenteditable'), 'true');
    assert.equal(await premiseBox.getAttribute('role'), 'textbox');
    assert.equal(await checkCard('premise').locator('textarea, input').count(), 0, '原地编辑不换成 textarea');
    assert.equal(await readView.locator('[data-migration-card-editing="true"]').count(), 1, '只让当前卡进入编辑态');
    assert.equal(await checkCard('premise').getAttribute('data-migration-card-editing'), 'true');
    assert.match(await checkCard('premise').innerText(), /取消[\s\S]*保存修改/);
    const editState = await page.evaluate(() => {
      const s = document.querySelector('.main-scroll');
      const cards = [...document.querySelectorAll('#migration-card .ui-check-card')];
      return { scrollTop: s.scrollTop, same: cards.map((node, index) => node === window.__checkNodes[index]), active: document.activeElement?.id, editingCard: document.querySelector('[data-migration-card-editing="true"]')?.dataset.settingsCard };
    });
    assert.equal(editState.same[0] && !editState.same[1] && editState.same[2] && editState.same[3], true, '进入编辑只替换当前卡，其余卡不重绘');
    assert.equal(editState.editingCard, 'premise');
    assert.equal(editState.active, 'migration-premise', '进入原地编辑并聚焦编辑区');
    assert.ok(Math.abs(editState.scrollTop - editStart) <= 1, '进入原地编辑不丢滚动位置：' + JSON.stringify({ editStart, now: editState.scrollTop }));
    const editingMetrics = await page.evaluate(() => {
      const card = document.querySelector('#migration-card [data-settings-card="premise"]');
      const body = card.querySelector('.ui-reading-card-body');
      const editor = card.querySelector('#migration-premise');
      const style = getComputedStyle(editor);
      const cardRect = card.getBoundingClientRect(), bodyRect = body.getBoundingClientRect(), editorRect = editor.getBoundingClientRect();
      return { tag: editor.tagName, editable: editor.getAttribute('contenteditable'), fontSize: parseFloat(style.fontSize), lineHeight: parseFloat(style.lineHeight), letterSpacing: style.letterSpacing, bodyWidth: Math.round(bodyRect.width), bodyLeft: Math.round(bodyRect.left - cardRect.left), editorWidth: Math.round(editorRect.width) };
    });
    assert.equal(editingMetrics.tag, 'DIV');
    assert.equal(editingMetrics.editable, 'true');
    assert.ok(Math.abs(editingMetrics.fontSize - readingMetricsBefore.fontSize) < 0.6, '原地编辑字号与阅读态一致：' + JSON.stringify([readingMetricsBefore, editingMetrics]));
    assert.ok(Math.abs(editingMetrics.lineHeight - readingMetricsBefore.lineHeight) < 1, '原地编辑行高与阅读态一致');
    assert.equal(editingMetrics.letterSpacing, readingMetricsBefore.letterSpacing, '原地编辑字距与阅读态一致');
    assert.ok(Math.abs(editingMetrics.bodyWidth - readingMetricsBefore.bodyWidth) <= 2 && Math.abs(editingMetrics.bodyLeft - readingMetricsBefore.bodyLeft) <= 2, '原地编辑内栏与阅读态一致');
    assert.ok(Math.abs(editingMetrics.editorWidth - readingMetricsBefore.bodyWidth) <= 4, '原地编辑器占满阅读内栏');
    await pageShot(page, 'new-settings-inline-edit-1424x921.png');
    // 原地输入/删除文字并保存：只更新本卡且不丢其他字段与隐藏数据，保持滚动位置
    await premiseBox.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('（作者修订）');
    assert.match(await page.locator('#migration-premise-count').innerText(), /^\d+\/2400$/);
    await page.locator('#migration-card').getByRole('button', { name: '保存修改', exact: true }).click();
    await page.locator('#migration-premise').waitFor({ state: 'detached' });
    book = await waitProject(profile, b => String(b.migration.settingsSeed?.premise || '').includes('（作者修订）'), '检查卡原地编辑保存');
    assert.equal(book.migration.mapping.draft.conflict, '新世界里主角所在的修复行会，必须揭露总署篡改契约记录以掩盖旧案。', '未在卡片里改动的冲突保留');
    assert.equal(book.migration.mapping.draft.solutions, '主角用公开校验仪式逐条复原记录，并让对手亲手确认结果。');
    assert.equal(book.migration.mapping.draft.costs, '每复原一条记录，主角就失去一段与之绑定的个人记忆。');
    assert.equal(book.migration.mapping.draft.consequences, '旧案翻案后行会独立，但总署更高层开始追查主角。');
    assert.equal(book.migration.mapping.draft.worldRules[0], '力量来自可验证的契约，每次动用都要支付可追溯的代价');
    assert.equal(book.migration.mapping.draft.characters.length, 2, '隐藏角色数据不被保存覆盖为空');
    assert.equal(book.migration.mapping.draft.payoffDesign.length, 2, '隐藏爽点数据不被保存覆盖为空');
    assert.equal(book.migration.mapping.draft.notes, '参考原书节奏与爽点链功能，重设冲突成因与代价。');
    assert.equal(book.migration.settingsSeed.newGenre, '奇幻');
    assert.equal(book.migration.settingsSeed.protagonist, '修复行会的年轻抄录员沈砚');
    assert.equal(book.migration.mapping.settings.premise, book.migration.settingsSeed.premise);
    assert.match(await checkCard('premise').innerText(), /作者修订/);
    assert.equal(await readView.locator('[data-migration-card-editing="true"]').count(), 0);
    const afterSave = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('#migration-card .ui-check-card')];
      return { same: cards.map((node, index) => node === window.__checkNodes[index]), scrollTop: document.querySelector('.main-scroll').scrollTop };
    });
    assert.equal(afterSave.same[0] && !afterSave.same[1] && afterSave.same[2] && afterSave.same[3], true, '保存只替换当前卡，其余卡节点不动');
    assert.ok(Math.abs(afterSave.scrollTop - editStart) <= 1, '保存原地更新不丢滚动位置：' + JSON.stringify({ editStart, now: afterSave.scrollTop }));
    // 清空可选的冲突/解决/代价/影响字段：仍可保存、只更新本卡且不丢隐藏数据，主按钮仍可用
    await checkCard('premise').locator('.ui-card-edit-btn').click();
    await page.locator('#migration-premise').waitFor();
    await page.locator('#migration-map-solutions').fill('');
    await page.locator('#migration-map-costs').fill('');
    await page.locator('#migration-map-consequences').fill('');
    await page.locator('#migration-card').getByRole('button', { name: '保存修改', exact: true }).click();
    await page.locator('#migration-premise').waitFor({ state: 'detached' });
    book = await waitProject(profile, b => b.migration.mapping?.draft?.solutions === '' && b.migration.mapping?.draft?.costs === '' && b.migration.mapping?.draft?.consequences === '', '清空可选重建字段保存');
    assert.equal(book.migration.mapping.draft.conflict, '新世界里主角所在的修复行会，必须揭露总署篡改契约记录以掩盖旧案。', '未改的冲突保留');
    assert.equal(book.migration.mapping.draft.characters.length, 2, '清空可选字段不丢隐藏角色数据');
    assert.equal(book.migration.mapping.draft.payoffDesign.length, 2, '清空可选字段不丢隐藏爽点数据');
    assert.equal(book.migration.mapping.draft.worldRules[0], '力量来自可验证的契约，每次动用都要支付可追溯的代价');
    assert.equal(book.migration.settingsSeed.newGenre, '奇幻');
    assert.match(book.migration.settingsSeed.premise, /作者修订/);
    assert.match(await checkCard('premise').innerText(), /作者修订/);
    assert.equal(await infoRail.locator('[data-info-rail-actions] [data-action="migration-confirm-mapping"]').isDisabled(), false, '缺可选字段不阻塞主按钮');
    // 超长校验：留在原地并提示，取消不丢原文
    await checkCard('premise').locator('.ui-card-edit-btn').click();
    const overBox = page.locator('#migration-premise');
    await overBox.waitFor();
    await overBox.fill('长'.repeat(2401));
    await page.locator('#migration-card').getByRole('button', { name: '保存修改', exact: true }).click();
    assert.equal(await page.locator('#migration-premise').count(), 1, '超长时留在原地编辑');
    assert.equal(await overBox.getAttribute('aria-invalid'), 'true');
    assert.match(await page.locator('.toast').innerText(), /超过 2400 字上限/);
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.locator('#migration-premise').waitFor({ state: 'detached' });
    assert.match(await checkCard('premise').innerText(), /作者修订/, '校验失败取消后原文不丢');

    // 批注：划选文字出现浮条→输入保存→高亮并持久化，重绘后仍在
    const selectQuote = (quote) => page.evaluate((text) => {
      const body = document.querySelector('#migration-card [data-settings-card="premise"] .ui-reading-card-body .ui-read-prose p');
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const index = node.textContent.indexOf(text);
        if (index >= 0) {
          const range = document.createRange();
          range.setStart(node, index);
          range.setEnd(node, index + text.length);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
          return true;
        }
      }
      return false;
    }, quote);
    assert.equal(await selectQuote('记忆会流失的修复师'), true);
    const annBar = page.locator('#migration-annotation-bar button');
    await annBar.waitFor();
    assert.equal(await annBar.innerText(), '添加批注');
    await pageShot(page, 'new-settings-annotation-select-1424x921.png');
    await annBar.click();
    const annInput = page.locator('#migration-annotation-input');
    await annInput.waitFor();
    await annInput.fill('这段可以更具体，写清失去哪段记忆。');
    await page.getByRole('button', { name: '保存批注', exact: true }).click();
    await checkCard('premise').locator('.ui-annotation-item').waitFor();
    book = await waitProject(profile, b => b.migration.annotations?.length === 1 && /更具体/.test(b.migration.annotations[0].note), '批注持久化');
    assert.equal(book.migration.annotations[0].field, 'premise');
    assert.equal(book.migration.annotations[0].quote, '记忆会流失的修复师');
    assert.match(await checkCard('premise').locator('.ui-annotation-mark').innerText(), /记忆会流失的修复师/);
    assert.match(await checkCard('premise').locator('.ui-annotation-item').innerText(), /这段可以更具体/);
    await pageShot(page, 'new-settings-annotated-1424x921.png');
    await infoRail.locator('[data-info-rail-link="migration-card-premise"]').click();
    await page.waitForTimeout(500);
    assert.equal(await checkCard('premise').locator('.ui-annotation-mark').count(), 1, '目录跳转后批注高亮仍在');

    // 唯一主按钮：不弹确认框，保存当前内容并确认（建立章目标、版本号）进入第 4 步
    await infoRail.locator('[data-info-rail-actions] [data-action="migration-confirm-mapping"]').click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '下一步不弹第二道确认');
    book = await waitProject(profile, b => Boolean(b.migration.confirmedMapping?.confirmedAt), '确认新书设定');
    assert.equal(book.migration.confirmedMapping.mappingVersion, 1);
    assert.equal(book.migration.confirmedMapping.chapterTargets.length, 20);
    assert.equal(book.migration.confirmedMapping.newGenre, '奇幻');
    assert.match(book.migration.confirmedMapping.premise, /作者修订/);
    assert.equal(book.migration.confirmedMapping.reconstruction.conflict, '新世界里主角所在的修复行会，必须揭露总署篡改契约记录以掩盖旧案。');
    assert.equal(book.migration.confirmedMapping.reconstruction.solutions, '');
    assert.equal(book.migration.confirmedMapping.reconstruction.costs, '');
    assert.equal(book.migration.confirmedMapping.reconstruction.consequences, '');
    assert.equal(book.migration.confirmedMapping.reconstruction.characters.length, 2, '确认保留隐藏角色数据');
    assert.equal(book.migration.confirmedMapping.reconstruction.worldRules[0], '力量来自可验证的契约，每次动用都要支付可追溯的代价');
    assert.equal(book.migration.confirmedMapping.worldDirection, '');
    assert.equal(book.migration.confirmedMapping.characters, '');
    assert.equal(book.migration.analysis.usedCalls, 5, '确认不额外调用 AI');
    assert.equal(book.production.usedCalls, 0);
    assert.equal(migrationReadyFor(book), true);
    assert.ok(book.migration.annotations?.length === 1, '确认保留批注');
    assert.equal(existsSync(join(sidecar, 'forbidden.json')), true);
    const forbidden = JSON.parse(readFileSync(join(sidecar, 'forbidden.json'), 'utf8')).terms;
    assert.ok(forbidden.includes('青岚宗'), '禁用词表只落侧车');
    assert.equal(JSON.stringify(book).includes('林阿九'), false, '禁用词表不进快照');
    await openPrepCard(page);

    // 筹备（迁书20）
    assert.match(await page.locator('#formal-preparation-card').innerText(), /已按旧书结构设置/);
    await page.locator('#formal-preparation-card').getByRole('button', { name: '开始准备', exact: true }).click();
    book = await waitProject(profile, b => Boolean(b.production.plan) && b.production.phase === 'ready', '迁书20筹备自动应用', 90000);
    assert.equal(book.production.usedCalls, formalPreparationCallsForCount(20));
    assert.equal(book.migration.analysis.usedCalls, 5, '正式筹备不占迁书分析预算，也不被其占用');
    assert.equal(book.production.plan.outlines.length, 20);
    assert.equal(book.production.plan.segments.length, 1);
    assert.ok(JSON.stringify(book.migration.confirmedMapping.chapterTargets.slice(0, 1)).includes('"chapterId":"' + book.chapters[0].id + '"'));

    // 正文生成（迁书落点 + 检查）
    await closeWorkbenchDrawer(page);
    await page.locator('.nav [data-value="workbench"]').click();
    await page.locator('.chapter-nav .chapter-tab').first().waitFor();
    await page.locator('.chapter-nav .chapter-tab').first().click();
    await page.click('[data-action="wb-console-toggle"]');
    await page.locator('.ai-control').waitFor();
    await page.locator('[data-action="production-single"]').click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '生成本章不再弹确认框');
    book = await waitProject(profile, b => b.production.writingBatch?.state === 'done' && Boolean(b.chapters[0].body?.trim()) && b.chapters[0].state === '已完成' && b.chapters[0].migrationCheck?.revision === b.chapters[0].version && !Object.hasOwn(b.chapters[0], 'pendingDraft'), '第一章自动应用并完成迁书检查', 90000);
    const firstCheck = book.chapters[0].migrationCheck;
    assert.equal(firstCheck.hard, false);
    assert.equal(firstCheck.available, true);
    assert.equal(JSON.stringify(book).includes('林阿九'), false);
    // 手动迁书评审：默认关闭、手动发起、单独计数、不改稿
    await page.locator('.nav [data-value="workbench"]').click();
    await openMigrationSettings(page);
    // 已确认新书设定：回看同一张检查页，原地修改仍可用（走版本机制，不自动改写已应用计划与正文）
    await page.locator('[data-action="migration-step"][data-value="3"]').click();
    const confirmedView = page.locator('[data-migration-settings-view="read"][data-migration-settings-state="confirmed"]');
    await confirmedView.waitFor();
    const confirmedSteps = await page.evaluate(() => [...document.querySelectorAll('.prep-stepper .mig-step')].map((li) => ({ state: li.dataset.state, text: li.querySelector('.mig-step-button').textContent.trim(), current: li.querySelector('.mig-step-button').getAttribute('aria-current'), disabled: li.querySelector('.mig-step-button').getAttribute('aria-disabled') })));
    assert.deepEqual(confirmedSteps.map((s) => s.state), ['done', 'done', 'current', 'pending']);
    assert.ok(confirmedSteps.slice(0, 2).every((s) => s.text.startsWith('✓')), '已确认后已完成步骤显示 ✓：' + JSON.stringify(confirmedSteps));
    assert.equal(confirmedSteps[2].text, '✓新书设定', '已确认后回看第 3 步保留完成 ✓');
    assert.equal(confirmedSteps[2].current, 'step');
    assert.equal(confirmedSteps[3].disabled, null, '已确认后第 4 步解锁');
    assert.equal(await confirmedView.locator('.ui-check-card').count(), 4);
    assert.match(await confirmedView.innerText(), /可随时回看和原地修改/);
    assert.match(await confirmedView.innerText(), /作者修订/);
    assert.equal(await confirmedView.locator('.ui-card-edit-btn').count(), 4, '已确认后四张卡仍可修改');
    assert.equal(await confirmedView.locator('[data-migration-rewrite-toggle], .ui-pen-button, [data-info-rail-top], .ui-info-rail-overview, .ui-info-rail-facts').count(), 0, '已确认页无笔形与旧摘要');
    const confirmedNext = confirmedView.locator('[data-info-rail-actions] [data-action="migration-confirm-mapping"]');
    assert.equal(await confirmedNext.isVisible(), true, '已确认页有唯一主操作');
    assert.equal(await confirmedNext.isDisabled(), false);
    assert.equal((await confirmedNext.innerText()).trim(), '下一步：准备与写作');
    await pageShot(page, 'new-settings-confirmed-1424x921.png');
    const planBeforeConfirmedEdit = JSON.stringify(book.production.plan);
    await confirmedView.locator('[data-action="migration-card-edit"][data-value="premise"]').click();
    const confirmedPremise = page.locator('#migration-premise');
    await confirmedPremise.waitFor();
    await confirmedPremise.fill('已确认后回看修改的主线与结局。');
    await page.locator('#migration-card').getByRole('button', { name: '保存修改', exact: true }).click();
    await confirmedPremise.waitFor({ state: 'detached' });
    book = await waitProject(profile, b => b.migration.confirmedMapping?.premise === '已确认后回看修改的主线与结局。' && b.migration.confirmedMapping?.mappingVersion >= 2, '已确认后原地修改');
    assert.equal(book.migration.settingsSeed.premise, book.migration.confirmedMapping.premise, '已确认修改同步权威来源');
    assert.equal(book.migration.confirmedMapping.newGenre, '奇幻', '其他设定保留');
    assert.equal(JSON.stringify(book.production.plan), planBeforeConfirmedEdit, '已确认修改不自动改写已应用计划');
    assert.equal(book.chapters[0].body.includes('已确认后回看'), false, '已确认修改不改正文');
    assert.equal(book.migration.analysis.usedCalls, 5, '已确认修改不调用 AI');
    assert.match(await confirmedView.locator('[data-settings-card="premise"]').innerText(), /已确认后回看修改的主线与结局/);
    await confirmedNext.click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '已确认页下一步不弹确认框');
    await page.getByRole('button', { name: '点评当前章', exact: true }).waitFor();
    await page.getByRole('button', { name: '点评当前章', exact: true }).click();
    book = await waitProject(profile, b => Boolean(b.chapters[0].migrationReview?.text), '手动迁书评审');
    assert.equal(book.migration.analysis.reviewCalls, 1);
    assert.equal(book.migration.analysis.usedCalls, 5);
    assert.equal(book.production.usedCalls, 9);
    assert.match(book.chapters[0].migrationReview.text, /建议|压力|兑现/);
    await closeWorkbenchDrawer(page);
    await page.locator('.nav [data-value="workbench"]').click();
    await page.locator('.chapter-nav .chapter-tab').first().waitFor();
    // 第二次生成：命中禁用专名，硬拦不写正文
    await app.evaluate(() => { process.env.ZHIJIAN_FORMAL_STUB = 'migration-forbidden'; });
    await page.locator('.chapter-nav .chapter-tab').nth(1).click();
    await page.click('[data-action="wb-console-toggle"]');
    await page.locator('.ai-control').waitFor();
    await page.locator('[data-action="production-single"]').click();
    book = await waitProject(profile, b => b.production.writingBatch?.state === 'paused' && b.production.writingBatch?.failureCode === 'semantic', '禁用专名硬拦', 90000);
    assert.equal(book.chapters[1].body, '');
    assert.match(book.production.writingBatch.reason, /新旧内容重复检查未通过/);
    assert.equal(JSON.stringify(book).includes('林阿九'), false, '失败原因与快照均不含原书专名');
    await app.evaluate(() => { delete process.env.ZHIJIAN_FORMAL_STUB; });

    // 显式清除原书：侧车删除 source/analysis，保留禁用词表，外部原文件不动，快照与新作不受影响
    await page.locator('.nav [data-value="workbench"]').click();
    await openMigrationSettings(page);
    await page.locator('[data-action="migration-step"][data-value="1"]').click();
    const cardAgain = page.locator('#migration-card');
    await cardAgain.getByRole('button', { name: '删除旧书副本和 AI 读书结果' }).click();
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
    await closeWorkbenchDrawer(page);
    await page.locator('.nav [data-value="workbench"]').click();
    await page.locator('.chapter-nav .chapter-tab').nth(1).click();
    await page.locator('[data-action="production-resume"]').first().click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '继续生成不再弹确认框');
    book = await waitProject(profile, b => b.production.writingBatch?.state === 'done' && Boolean(b.chapters[1].body?.trim()) && b.chapters[1].state === '已完成' && b.chapters[1].migrationCheck?.revision === b.chapters[1].version && !Object.hasOwn(b.chapters[1], 'pendingDraft'), '原书不在时自动应用并标不可用', 90000);
    assert.equal(book.chapters[1].migrationCheck.available, false);
    assert.match(book.chapters[1].migrationCheck.unavailableNote, /旧书原文比对不可用/);
    assert.equal(book.chapters[1].migrationCheck.hard, false);
    // 手改后旧检查失效 + 迁移页手动重新检查
    await page.locator('.nav [data-value="workbench"]').click();
    await openMigrationSettings(page);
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
    await relaunched.page.locator('.wb').waitFor();
    await openMigrationSettings(relaunched.page);
    assert.match(await relaunched.page.locator('#migration-card').innerText(), /已按旧书结构设置|旧书结构/);
    assert.equal(readProject(profile).migration.source.copyState, 'stored');
    assert.equal(existsSync(join(profile, 'book-migration', bookId, readProject(profile).migration.source.sourceId, 'source.txt')), true);
  } finally {
    await stopApp(app).catch(() => {});
    if (relaunched) await stopApp(relaunched.app).catch(() => {});
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});


test('遵循原书规模（23 章尾段）：成本提示、目标章数随原稿、筹备链与整包自动应用', timeout, async () => {
  const base = mkdtempSync(join(tmpdir(), 'inkstone-migration-scale-e2e-'));
  const profile = join(base, 'profile'); mkdirSync(profile);
  const original = join(base, '长原书.txt'); writeFileSync(original, sourceText23, 'utf8');
  const { app, page, errors } = await launchDesktop({ root, profile, mode: 'transport', env: cleanEnv({ ZHIJIAN_MIGRATION_STUB: 'settings-slow,map-slow' }), blockFetch: true });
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
    await page.getByText('发送范围与 AI 调用统计').waitFor();
    assert.match(await page.locator('#migration-card').innerText(), /按实际调用次数统计，不限次数/);
    assert.doesNotMatch(await page.locator('#migration-card').innerText(), /次数上限|已用完/);
    assert.match(await page.locator('#migration-card').innerText(), /预计使用 AI 约/);
    await runAnalysisFromUi(page);
    book = await waitProject(profile, b => b.migration.profile && !b.migration.profile.confirmedAt && b.migration.analysis?.state === 'done', '蓝图候选', 60000);
    assert.equal(book.migration.analysis.usedCalls, 3);
    await page.getByRole('button', { name: '确认旧书结构', exact: true }).click();
    await waitProject(profile, b => Boolean(b.migration.profile?.confirmedAt), '确认蓝图');
    await page.locator('[data-migration-settings-view="choose"]').waitFor();
    await page.locator('[data-action="migration-settings-mode"][data-value="hybrid"]').click();
    const hybridView = page.locator('[data-migration-settings-view="form"][data-migration-settings-mode="hybrid"]');
    await hybridView.waitFor();
    await page.locator('#migration-new-genre').fill('奇幻');
    await page.locator('#migration-idea').fill('人类科技触碰永生，高维文明入侵地球，末世中人类求生。');
    const hybridUsedBefore = readProject(profile).migration.analysis.usedCalls;
    await page.getByRole('button', { name: '下一步：生成并检查新书设定', exact: true }).click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '一起写点一次直接生成，不弹确认框');
    // 第一次调用：按作者输入生成其余设定，真实进度留在当前页
    await page.locator('[data-migration-ai-fill-live]').waitFor({ timeout: 10000 });
    assert.match(await page.locator('[data-migration-ai-fill-live]').innerText(), /AI 正在按你的输入生成 4 项设定…/);
    assert.match(await page.locator('[data-migration-ai-fill-live]').innerText(), /先读你的新题材与核心创意，再展开其余设定/);
    assert.equal(await page.locator('[data-action="migration-start-generation"]').isDisabled(), true, '生成中锁定主按钮');
    assert.equal(await hybridView.locator('[data-action="migration-settings-back"]').isDisabled(), true, '生成中锁定更换方式');
    assert.equal(await page.locator('.task-trigger .task-count').innerText(), '1', '设定生成中任务计数为 1');
    // 设定完成后自动进入第二次调用 migration-map：先看到真实结构与进度，再开任务面板观察登记结果
    await page.locator('[data-migration-map-live]').waitFor({ timeout: 15000 });
    assert.match(await page.locator('[data-migration-map-live]').innerText(), /AI 正在生成新书设定…/);
    assert.equal(await page.locator('[data-migration-ai-fill-live]').count(), 0, '设定完成后进入结构生成进度');
    assert.equal(await page.locator('[data-action="migration-start-generation"]').isDisabled(), true, '结构生成中锁定主按钮');
    await page.locator('.task-trigger').click();
    await page.locator('.task-panel').waitFor();
    await page.waitForFunction(() => {
      const views = [...document.querySelectorAll('.task-panel .task-view')];
      const settings = views.find((view) => view.querySelector('.task-head strong')?.textContent === 'AI 生成新书设定');
      const map = views.find((view) => view.querySelector('.task-head strong')?.textContent === '生成新书设定');
      return settings?.dataset.taskState === 'done' && ['running', 'done'].includes(map?.dataset.taskState);
    }, null, { timeout: 15000 });
    const midTasks = await page.evaluate(() => [...document.querySelectorAll('.task-panel .task-view')].map((view) => ({ state: view.dataset.taskState, action: view.querySelector('.task-head strong')?.textContent?.trim(), text: view.innerText })));
    const midGen = midTasks.filter((task) => ['AI 生成新书设定', '生成新书设定'].includes(task.action));
    assert.equal(midGen.length, 2, '两次真实调用分别登记任务，不写成一次：' + JSON.stringify(midTasks));
    assert.equal(midGen.filter((task) => task.action === 'AI 生成新书设定').length, 1);
    assert.equal(midGen.filter((task) => task.action === '生成新书设定').length, 1);
    assert.ok(midGen.some((task) => task.state === 'done' && task.action === 'AI 生成新书设定' && /遵循原书规模试作/.test(task.text) && /已生成或补全 4 项设定/.test(task.text)), '设定任务已完成并保留记录：' + JSON.stringify(midTasks));
    assert.ok(midGen.some((task) => task.action === '生成新书设定' && /遵循原书规模试作/.test(task.text) && /(正在生成新书设定|新书设定已生成)/.test(task.text)), '结构任务已登记并带真实状态：' + JSON.stringify(midTasks));
    assert.equal(await page.locator('.task-panel [data-action="task-pause"], .task-panel [data-action="task-cancel"]').count(), 0, '生成任务不显示假暂停按钮');
    await shot(page, 'settings-task-hybrid-running.png', page.locator('.task-panel'));
    // 进入唯一检查页：四张固定卡，等待两条任务都完成
    const hybridRead = page.locator('[data-migration-settings-view="read"]');
    await hybridRead.waitFor({ timeout: 30000 });
    await page.waitForFunction(() => {
      const views = [...document.querySelectorAll('.task-panel .task-view')];
      const settings = views.find((view) => view.querySelector('.task-head strong')?.textContent === 'AI 生成新书设定');
      const map = views.find((view) => view.querySelector('.task-head strong')?.textContent === '生成新书设定');
      return settings?.dataset.taskState === 'done' && map?.dataset.taskState === 'done';
    }, null, { timeout: 15000 });
    const doneTasks = await page.evaluate(() => [...document.querySelectorAll('.task-panel .task-view')].map((view) => ({ state: view.dataset.taskState, action: view.querySelector('.task-head strong')?.textContent?.trim(), text: view.innerText })));
    const doneGen = doneTasks.filter((task) => ['AI 生成新书设定', '生成新书设定'].includes(task.action));
    assert.equal(doneGen.length, 2, '完成后仍保留两条生成任务记录：' + JSON.stringify(doneTasks));
    assert.ok(doneGen.some((task) => task.action === 'AI 生成新书设定' && task.state === 'done'));
    assert.ok(doneGen.some((task) => task.action === '生成新书设定' && task.state === 'done' && /新书设定已生成/.test(task.text)));
    await shot(page, 'settings-task-hybrid-done.png', page.locator('.task-panel'));
    await page.locator('.task-panel [data-action="close-task-panel"]').click();
    await page.locator('.task-panel').waitFor({ state: 'detached' });
    book = await waitProject(profile, b => b.migration.analysis?.usedCalls === hybridUsedBefore + 2 && Boolean(b.migration.mapping?.draft), '一起写自动串联生成设定与结构');
    assert.equal(book.migration.settingsSeed.newGenre, '奇幻', '用户新题材保留');
    assert.equal(book.migration.settingsSeed.idea, '人类科技触碰永生，高维文明入侵地球，末世中人类求生。', '用户核心创意保留');
    for (const key of ['premise', 'worldDirection', 'protagonist', 'characters']) assert.match(book.migration.settingsSeed[key], /依据：奇幻｜人类科技触碰永生/, key + ' 按本次输入生成');
    assert.deepEqual(book.migration.settingsSources, { newGenre: 'user', idea: 'user', premise: 'ai', worldDirection: 'ai', protagonist: 'ai', characters: 'ai' });
    assert.equal(book.migration.analysis.usedCalls, hybridUsedBefore + 2, '设定 1 次 + 结构 1 次，如实计数');
    assert.equal(book.migration.mapping.draft.conflict, '新世界里主角所在的修复行会，必须揭露总署篡改契约记录以掩盖旧案。');
    assert.equal(book.migration.mapping.draft.characters.length, 2);
    assert.equal(book.migration.mapping.draft.payoffDesign.length, 2);
    assert.equal(await hybridRead.getAttribute('data-migration-settings-state'), 'draft');
    assert.equal(await hybridRead.locator('.ui-check-card').count(), 4, '直接进入同一张四卡检查页');
    for (const title of ['题材与创意', '主线与结局', '世界设定', '主角与其他人物']) assert.equal(await hybridRead.locator('.ui-check-card .ui-reading-card-title').filter({ hasText: title }).count(), 1);
    assert.equal(await hybridRead.locator('.ui-card-edit-btn').count(), 4, '每张卡初始都有可见修改按钮');
    assert.equal(await hybridRead.locator('[data-action="migration-confirm-mapping"]').count(), 1, '右侧只有唯一主操作');
    assert.equal(await hybridRead.locator('[data-action="migration-confirm-mapping"]').isDisabled(), false);
    assert.doesNotMatch(await hybridRead.innerText(), /生成草案|新书设定草案|确认新书设定|重构对照|改写设定/);
    assert.equal(await hybridRead.locator('[data-settings-card="genre"]').locator('.ui-card-edit-btn').isVisible(), true);
    // 阅读排版：正文约 16px、行高约 1.9、内栏居中且长文自动分段
    const readingMetrics = await page.evaluate(() => {
      const card = document.querySelector('#migration-card [data-settings-card="premise"]');
      const body = card?.querySelector('.ui-reading-card-body');
      const prose = card?.querySelector('.ui-read-prose p');
      const style = prose ? getComputedStyle(prose) : null;
      const cardRect = card?.getBoundingClientRect(), bodyRect = body?.getBoundingClientRect();
      return {
        fontSize: style ? parseFloat(style.fontSize) : 0, lineHeight: style ? parseFloat(style.lineHeight) : 0,
        bodyWidth: bodyRect ? Math.round(bodyRect.width) : 0,
        bodyLeft: cardRect && bodyRect ? Math.round(bodyRect.left - cardRect.left) : 0,
        bodyRight: cardRect && bodyRect ? Math.round(cardRect.right - bodyRect.right) : 0,
        paragraphs: card ? card.querySelectorAll('.ui-read-prose p').length : 0,
      };
    });
    assert.ok(readingMetrics.fontSize >= 15.5 && readingMetrics.fontSize <= 17.5, '正文字号约 16px：' + JSON.stringify(readingMetrics));
    assert.ok(readingMetrics.lineHeight / readingMetrics.fontSize >= 1.85, '行高约 1.9：' + JSON.stringify(readingMetrics));
    assert.ok(readingMetrics.bodyWidth <= 680 && readingMetrics.bodyWidth >= 520, '内栏约 35–42 字/行：' + JSON.stringify(readingMetrics));
    assert.ok(Math.abs(readingMetrics.bodyLeft - readingMetrics.bodyRight) <= 3, '卡片内容区居中：' + JSON.stringify(readingMetrics));
    assert.ok(readingMetrics.paragraphs >= 2, '长文按句自动分段：' + JSON.stringify(readingMetrics));
    await page.evaluate(() => { const scroller = document.querySelector('.main-scroll'); if (scroller) scroller.scrollTop = 0; });
    await pageShot(page, 'new-settings-hybrid-reading-1424x921.png');
    // 760 窄屏检查页可读且无横向溢出
    await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(760, 860); win.center(); });
    await page.waitForTimeout(300);
    const narrowMetrics = await page.evaluate(() => {
      const scroller = document.querySelector('.main-scroll');
      const card = document.querySelector('#migration-card');
      const rect = card?.getBoundingClientRect();
      const cards = [...document.querySelectorAll('#migration-card .ui-reading-card')].map((node) => node.getBoundingClientRect());
      const prose = document.querySelector('#migration-card [data-settings-card="premise"] .ui-read-prose p');
      const style = prose ? getComputedStyle(prose) : null;
      return {
        scroll: (scroller?.scrollWidth ?? 0) - (scroller?.clientWidth ?? 0), doc: document.documentElement.scrollWidth - window.innerWidth,
        cardRight: rect ? Math.round(rect.right - innerWidth) : 0, readingRight: Math.max(0, ...cards.map((r) => Math.round(r.right - innerWidth))),
        fontSize: style ? parseFloat(style.fontSize) : 0, lineHeight: style ? parseFloat(style.lineHeight) : 0,
      };
    });
    assert.ok(narrowMetrics.scroll <= 1 && narrowMetrics.doc <= 1 && narrowMetrics.cardRight <= 1 && narrowMetrics.readingRight <= 1, '一起写检查页 760 无横向溢出：' + JSON.stringify(narrowMetrics));
    assert.ok(narrowMetrics.fontSize >= 15.5 && narrowMetrics.lineHeight / narrowMetrics.fontSize >= 1.85, '760 窄屏仍保持约 16px 与 1.9 行高：' + JSON.stringify(narrowMetrics));
    assert.equal(await page.evaluate(() => document.querySelector('[data-migration-settings-view="read"] [data-info-rail-fold]')?.open), false, '760 检查页侧栏默认折叠');
    await page.evaluate(() => { const scroller = document.querySelector('.main-scroll'); if (scroller) scroller.scrollTop = 0; });
    await pageShot(page, 'new-settings-hybrid-reading-760x860.png');
    await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1424, 921); win.center(); });
    await page.waitForTimeout(300);

    // 原地编辑：保存只更新该卡且不丢隐藏数据；修改后重开页面内容一致
    await hybridRead.locator('[data-action="migration-card-edit"][data-value="premise"]').click();
    const premiseEditor = page.locator('#migration-premise');
    await premiseEditor.waitFor();
    await premiseEditor.fill('一起写后作者修订的主线与结局：人类在末世中守住最后的记忆。');
    await page.locator('#migration-map-costs').fill('');
    await page.locator('#migration-card').getByRole('button', { name: '保存修改', exact: true }).click();
    await premiseEditor.waitFor({ state: 'detached' });
    book = await waitProject(profile, b => b.migration.settingsSeed?.premise === '一起写后作者修订的主线与结局：人类在末世中守住最后的记忆。' && b.migration.mapping?.settings?.premise === '一起写后作者修订的主线与结局：人类在末世中守住最后的记忆。', '一起写检查卡原地修改');
    assert.equal(book.migration.settingsSeed.newGenre, '奇幻');
    assert.equal(book.migration.analysis.usedCalls, hybridUsedBefore + 2, '原地修改不额外调用 AI');
    assert.equal(book.migration.mapping.draft.conflict, '新世界里主角所在的修复行会，必须揭露总署篡改契约记录以掩盖旧案。', '未改的重建字段保留');
    assert.equal(book.migration.mapping.draft.costs, '');
    assert.equal(book.migration.mapping.draft.characters.length, 2, '隐藏角色数据保留');
    assert.equal(book.migration.mapping.draft.payoffDesign.length, 2, '隐藏爽点数据保留');
    assert.equal(book.migration.mapping.draft.worldRules.length, 1);
    const bookId = book.id;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.home').waitFor();
    await page.locator('.home button.home-card[data-value="' + bookId + '"]').click();
    await page.locator('#migration-card').waitFor();
    await page.locator('[data-action="migration-step"][data-value="2"]').waitFor();
    const reopenedCheck = page.locator('[data-migration-settings-view="read"]');
    await reopenedCheck.waitFor({ timeout: 20000 });
    assert.match(await reopenedCheck.locator('[data-settings-card="premise"]').innerText(), /一起写后作者修订的主线与结局/);
    assert.match(await reopenedCheck.locator('[data-settings-card="genre"]').innerText(), /奇幻/);
    assert.match(await reopenedCheck.locator('[data-settings-card="world"]').innerText(), /依据：奇幻/);
    assert.equal(await reopenedCheck.locator('.ui-check-card').count(), 4);
    assert.equal(await reopenedCheck.locator('.ui-card-edit-btn').count(), 4);
    assert.equal(await reopenedCheck.locator('[data-action="migration-confirm-mapping"]').count(), 1);
    assert.equal(await reopenedCheck.locator('[data-action="migration-confirm-mapping"]').isDisabled(), false);
    // 下一步：保存当前内容并确认（建立 23 章目标），零二次确认
    await reopenedCheck.locator('[data-info-rail-actions] [data-action="migration-confirm-mapping"]').click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '下一步不弹第二道确认');
    book = await waitProject(profile, b => Boolean(b.migration.confirmedMapping?.confirmedAt), '确认映射');
    assert.equal(book.migration.confirmedMapping.mappingVersion, 1);
    assert.equal(book.migration.confirmedMapping.chapterTargets.length, 23);
    assert.equal(book.migration.confirmedMapping.newGenre, '奇幻');
    assert.equal(book.migration.confirmedMapping.premise, '一起写后作者修订的主线与结局：人类在末世中守住最后的记忆。');
    assert.equal(book.migration.confirmedMapping.reconstruction.conflict, '新世界里主角所在的修复行会，必须揭露总署篡改契约记录以掩盖旧案。');
    assert.equal(book.migration.confirmedMapping.reconstruction.solutions, '主角用公开校验仪式逐条复原记录，并让对手亲手确认结果。');
    assert.equal(book.migration.confirmedMapping.reconstruction.costs, '');
    assert.equal(book.migration.confirmedMapping.reconstruction.consequences, '旧案翻案后行会独立，但总署更高层开始追查主角。');
    assert.equal(book.migration.confirmedMapping.reconstruction.characters.length, 2);
    assert.equal(book.migration.analysis.usedCalls, hybridUsedBefore + 2, '确认不额外调用 AI');
    assert.equal(book.production.usedCalls, 0);
    assert.equal(migrationReadyFor(book), true);
    await openPrepCard(page);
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
    assert.equal(book.migration.analysis.usedCalls, hybridUsedBefore + 2, '分析预算未因正式筹备增加（含设定与结构各 1 次真实调用）');
    assert.deepEqual(errors, []);
  } finally {
    await stopApp(app).catch(() => {});
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});


test('全部交给 AI：无需手写按旧书结构直接构思并进入逐项阅读检查', timeout, async () => {
  const base = mkdtempSync(join(tmpdir(), 'inkstone-migration-all-ai-e2e-'));
  const profile = join(base, 'profile'); mkdirSync(profile);
  const original = join(base, '原书.txt'); writeFileSync(original, sourceText3, 'utf8');
  const { app, page, errors } = await launchDesktop({ root, profile, mode: 'transport', env: cleanEnv({ ZHIJIAN_MIGRATION_STUB: '' }), blockFetch: true });
  try {
    page.setDefaultTimeout(20000);
    await page.locator('.home').waitFor();
    await createProject(page, { title: '全部交给 AI 试作', choice: 'migration20' });
    await importFile(page, profile, original, { expectChapters: 3 });
    await runAnalysisFromUi(page);
    await waitProject(profile, b => b.migration.profile && !b.migration.profile.confirmedAt && b.migration.analysis?.state === 'done', '蓝图候选', 60000);
    await page.getByRole('button', { name: '确认旧书结构', exact: true }).click();
    await waitProject(profile, b => Boolean(b.migration.profile?.confirmedAt), '确认蓝图');
    await page.locator('[data-migration-settings-view="choose"]').waitFor();
    await page.locator('[data-action="migration-settings-mode"][data-value="ai"]').click();
    const allAiView = page.locator('[data-migration-settings-view="form"][data-migration-settings-mode="ai"]');
    await allAiView.waitFor();
    assert.equal(await allAiView.locator('[aria-required="true"]').count(), 0, '全部交给 AI 没有必填输入框');
    assert.match(await allAiView.innerText(), /今天不用动笔/);
    assert.equal(await page.getByRole('button', { name: '开始生成新书设定', exact: true }).isVisible(), true);
    const usedBefore = readProject(profile).migration.analysis.usedCalls;
    await app.evaluate(() => { process.env.ZHIJIAN_MIGRATION_STUB = 'settings-slow,map-slow'; });
    await page.getByRole('button', { name: '开始生成新书设定', exact: true }).click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '全部交给 AI 点一次直接生成，不弹确认框');
    // 第一次调用：整套设定构思，真实进度留在当前页
    await page.locator('[data-migration-ai-fill-live]').waitFor({ timeout: 10000 });
    assert.match(await page.locator('[data-migration-ai-fill-live]').innerText(), /AI 正在构思整套设定…/);
    assert.equal(await page.locator('[data-action="migration-start-generation"]').isDisabled(), true, '设定生成中锁定主按钮');
    assert.equal(await page.locator('.task-trigger .task-count').innerText(), '1', '设定生成中任务计数为 1');
    // 第二次调用：自动串联 migration-map，真实结构进度出现后再开任务面板
    await page.locator('[data-migration-map-live]').waitFor({ timeout: 15000 });
    assert.match(await page.locator('[data-migration-map-live]').innerText(), /AI 正在生成新书设定…/);
    assert.equal(await page.locator('[data-migration-ai-fill-live]').count(), 0, '构思完成后进入结构生成进度');
    assert.equal(await page.locator('[data-action="migration-start-generation"]').isDisabled(), true, '结构生成中锁定主按钮');
    await page.locator('.task-trigger').click();
    await page.locator('.task-panel').waitFor();
    await page.waitForFunction(() => {
      const views = [...document.querySelectorAll('.task-panel .task-view')];
      const settings = views.find((view) => view.querySelector('.task-head strong')?.textContent === 'AI 构思新书设定');
      const map = views.find((view) => view.querySelector('.task-head strong')?.textContent === '生成新书设定');
      return settings?.dataset.taskState === 'done' && ['running', 'done'].includes(map?.dataset.taskState);
    }, null, { timeout: 15000 });
    const midRows = await page.evaluate(() => [...document.querySelectorAll('.task-panel .task-view')].map((view) => ({ state: view.dataset.taskState, action: view.querySelector('.task-head strong')?.textContent?.trim(), text: view.innerText })));
    const midGen = midRows.filter((task) => ['AI 构思新书设定', '生成新书设定'].includes(task.action));
    assert.equal(midGen.length, 2, '全部交给 AI 的两次真实调用分别登记任务：' + JSON.stringify(midRows));
    assert.ok(midGen.some((task) => task.state === 'done' && task.action === 'AI 构思新书设定' && /全部交给 AI 试作/.test(task.text) && /正在构思 5 项设定|已生成或补全 5 项设定/.test(task.text)), '设定任务完成并保留记录：' + JSON.stringify(midRows));
    assert.ok(midGen.some((task) => task.action === '生成新书设定' && /全部交给 AI 试作/.test(task.text) && /(正在生成新书设定|新书设定已生成)/.test(task.text)), '结构任务已登记并带真实状态：' + JSON.stringify(midRows));
    assert.equal(await page.locator('.task-panel [data-action="task-pause"], .task-panel [data-action="task-cancel"]').count(), 0, '生成任务不显示假暂停按钮');
    await shot(page, 'settings-task-all-ai-running.png', page.locator('.task-panel'));
    const readView = page.locator('[data-migration-settings-view="read"]');
    await readView.waitFor({ timeout: 30000 });
    await page.waitForFunction(() => {
      const views = [...document.querySelectorAll('.task-panel .task-view')];
      const settings = views.find((view) => view.querySelector('.task-head strong')?.textContent === 'AI 构思新书设定');
      const map = views.find((view) => view.querySelector('.task-head strong')?.textContent === '生成新书设定');
      return settings?.dataset.taskState === 'done' && map?.dataset.taskState === 'done';
    }, null, { timeout: 15000 });
    const taskRows = await page.evaluate(() => [...document.querySelectorAll('.task-panel .task-view')].map((view) => ({ state: view.dataset.taskState, action: view.querySelector('.task-head strong')?.textContent?.trim(), text: view.innerText })));
    const doneGen = taskRows.filter((task) => ['AI 构思新书设定', '生成新书设定'].includes(task.action));
    assert.equal(doneGen.length, 2, '全部交给 AI 的两次真实调用分别登记任务：' + JSON.stringify(taskRows));
    assert.ok(doneGen.some((task) => task.state === 'done' && task.action === 'AI 构思新书设定' && /已生成或补全 5 项设定/.test(task.text)));
    assert.ok(doneGen.some((task) => task.state === 'done' && task.action === '生成新书设定' && /新书设定已生成/.test(task.text)));
    await shot(page, 'settings-task-all-ai-done.png', page.locator('.task-panel'));
    await page.locator('.task-panel [data-action="close-task-panel"]').click();
    await page.locator('.task-panel').waitFor({ state: 'detached' });
    let book = await waitProject(profile, b => b.migration.analysis?.usedCalls === usedBefore + 2 && Boolean(b.migration.mapping?.draft), '全部交给 AI 生成设定与结构');
    assert.equal(book.migration.analysis.usedCalls, usedBefore + 2, '设定 1 次 + 结构 1 次，如实计数');
    assert.equal(book.production.usedCalls, 0, '不占写作计划次数');
    assert.equal(book.migration.settingsSeed.newGenre, '契约奇幻悬疑');
    assert.match(book.migration.settingsSeed.premise, /记忆会流失的修复师沈砚/);
    assert.match(book.migration.settingsSeed.worldDirection, /契约城的力量来自/);
    assert.match(book.migration.settingsSeed.protagonist, /开局是修复行会的年轻抄录员沈砚/);
    assert.match(book.migration.settingsSeed.characters, /沈砚（主角功能位）/);
    assert.deepEqual(book.migration.settingsSources, { newGenre: 'ai', premise: 'ai', worldDirection: 'ai', protagonist: 'ai', characters: 'ai' });
    assert.equal(book.migration.mapping.draft.solutions, '主角用公开校验仪式逐条复原记录，并让对手亲手确认结果。');
    assert.equal(await readView.getAttribute('data-migration-settings-state'), 'draft');
    assert.equal(await readView.locator('.ui-check-card').count(), 4, '直接进入四张固定卡检查页');
    for (const key of ['genre', 'premise', 'world', 'cast']) assert.equal(await readView.locator('[data-settings-card="' + key + '"] .ui-card-edit-btn').isVisible(), true, key + ' 卡初始就有可见修改按钮');
    assert.equal(await readView.locator('input, textarea, select').count(), 0, '阅读检查页不显示输入框');
    const rail = readView.locator('[data-info-rail]');
    assert.equal(await rail.locator('.ui-info-rail-item').count(), 4, '右侧只留 01-04 目录');
    assert.equal(await rail.locator('[data-info-rail-actions] button').count(), 1, '唯一主操作');
    assert.equal((await rail.locator('[data-info-rail-actions] button').innerText()).trim(), '下一步：准备与写作');
    assert.equal(await readView.locator('[data-info-rail-top], [data-migration-rewrite-toggle], .ui-pen-button, .ui-info-rail-overview').count(), 0);
    const aiText = await readView.innerText();
    for (const removed of ['新书设定草案', '重构对照', '返回修改', '查看准备进度', '改写设定', '随时可改', '缺少核心内容']) assert.equal(aiText.includes(removed), false, '全部交给 AI 检查页不出现：' + removed);
    await pageShot(page, 'new-settings-all-ai-reading-1424x921.png');
    // 零修改直接下一步：确认章目标（20 章）并进入第 4 步
    await rail.locator('[data-info-rail-actions] [data-action="migration-confirm-mapping"]').click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '零修改下一步不弹确认框');
    book = await waitProject(profile, b => Boolean(b.migration.confirmedMapping?.confirmedAt), '全部交给 AI 确认新书设定');
    assert.equal(book.migration.confirmedMapping.chapterTargets.length, 20);
    assert.equal(book.migration.confirmedMapping.mappingVersion, 1);
    assert.equal(book.migration.confirmedMapping.newGenre, '契约奇幻悬疑');
    assert.equal(book.migration.analysis.usedCalls, usedBefore + 2, '确认不额外调用 AI');
    assert.equal(book.production.usedCalls, 0);
    assert.equal(migrationReadyFor(book), true);
    await openPrepCard(page);
    assert.match(await page.locator('#formal-preparation-card').innerText(), /已按旧书结构设置/);
    assert.deepEqual(errors, []);


  } finally {
    await stopApp(app).catch(() => {});
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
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
    await page.getByRole('button', { name: '开始 AI 读书', exact: true }).waitFor();
    await page.getByRole('button', { name: '开始 AI 读书', exact: true }).click();
    await page.getByRole('button', { name: '暂停读书', exact: true }).waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: '暂停读书', exact: true }).click();
    let book = await waitProject(profile, b => b.migration.analysis?.state === 'paused', '暂停读书');
    assert.equal(book.migration.analysis.usedCalls, 1);
    assert.equal(book.production.usedCalls, 0);
    await page.getByRole('button', { name: '继续读书', exact: true }).waitFor({ timeout: 15000 });
    await app.evaluate(() => { process.env.ZHIJIAN_MIGRATION_STUB = ''; });
    await page.getByRole('button', { name: '继续读书', exact: true }).click();
    book = await waitProject(profile, b => Boolean(b.migration.profile && !b.migration.profile.confirmedAt) && b.migration.analysis?.state === 'done', '续跑完成蓝图', 60000);
    assert.equal(book.migration.analysis.usedCalls, 4, '中止一次 + 抽取 + 合并 + 抽象');
    assert.equal(book.production.usedCalls, 0);
    assert.deepEqual(errors, []);
  } finally {
    await stopApp(app).catch(() => {});
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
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
    await page.getByRole('button', { name: '开始 AI 读书', exact: true }).click();
    await page.getByRole('button', { name: '暂停读书', exact: true }).waitFor({ timeout: 20000 });
    const hanging = await waitProject(profile, b => b.migration.analysis?.state === 'running' && b.migration.analysis?.usedCalls === 1, '运行中的分析已落盘');
    assert.equal(hanging.production.usedCalls, 0);
    // 页面重载等同渲染层重启：没有对应 job 的 running 必须在启动恢复时复位。
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.home').waitFor();
    await page.locator('.home button.home-card[data-value="' + bookId + '"]').click();
    await page.locator('#migration-card').waitFor();
    // 重载后任务视图从持久状态派生暂停的旧书分析任务，可直接继续。
    await page.locator('.task-trigger').click();
    const derivedAnalysis = page.locator('.task-panel .task-view[data-task-state="paused"]').filter({ hasText: 'AI 读书' });
    await derivedAnalysis.waitFor();
    const derivedText = await derivedAnalysis.innerText();
    assert.match(derivedText, /继续读书/);
    assert.match(derivedText, /抽取第 1\/1 批/);
    assert.match(derivedText, /调用 1 次/);
    await page.locator('.task-panel [data-action="close-task-panel"]').click();
    await page.locator('.task-panel').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: '继续读书', exact: true }).waitFor({ timeout: 15000 });
    assert.equal(await page.getByRole('button', { name: '暂停读书', exact: true }).count(), 0, '重载后不应卡在运行中的暂停按钮');
    let book = await waitProject(profile, b => b.migration.analysis?.state === 'paused' && /中断/.test(b.migration.analysis?.reason ?? ''), '恢复为 paused 并落盘');
    assert.equal(book.migration.analysis.usedCalls, 1);
    await app.evaluate(() => { process.env.ZHIJIAN_MIGRATION_STUB = ''; });
    await page.getByRole('button', { name: '继续读书', exact: true }).click();
    book = await waitProject(profile, b => Boolean(b.migration.profile && !b.migration.profile.confirmedAt) && b.migration.analysis?.state === 'done', '重载后继续读书完成蓝图', 60000);
    assert.equal(book.migration.analysis.usedCalls, 4, '中断一次 + 抽取 + 合并 + 抽象');
    assert.equal(book.production.usedCalls, 0);
    assert.deepEqual(errors, []);
  } finally {
    await stopApp(app).catch(() => {});
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('旧分析次数上限不再生效：超过旧上限仍可继续读完并生成蓝图', timeout, async () => {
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
    await page.getByRole('button', { name: '继续读书', exact: true }).click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '继续读书不再弹确认框');
    const after = await waitProject(profile, b => Boolean(b.migration.profile && !b.migration.profile.confirmedAt) && b.migration.analysis?.state === 'done', '超过旧上限仍继续读完', 60000);
    assert.equal(after.migration.analysis.state, 'done');
    assert.equal('callLimit' in after.migration.analysis, false, '旧数据 callLimit 不再迁移');
    assert.ok(after.migration.analysis.usedCalls >= 3, '实际调用次数照常累计：' + after.migration.analysis.usedCalls);
    assert.doesNotMatch(after.migration.analysis.reason ?? '', /次数已用完|上限/);
    assert.equal(after.production.usedCalls, 0);
    assert.equal(await page.getByRole('button', { name: 'AI 读书次数已用完', exact: true }).count(), 0, '不再出现已用完禁用按钮');
    await page.getByRole('button', { name: '确认旧书结构', exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await stopApp(app).catch(() => {});
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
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
    await page.getByRole('button', { name: '开始 AI 读书', exact: true }).click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '开始 AI 读书不再弹确认框');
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
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('分析进行中反馈与任务视图：点击即显示阶段进度、任务中心可暂停与继续、完成后同步', timeout, async () => {
  const base = mkdtempSync(join(tmpdir(), 'inkstone-migration-task-e2e-'));
  const profile = join(base, 'profile'); mkdirSync(profile);
  const original = join(base, '分章原书.txt'); writeFileSync(original, sourceTextBatched, 'utf8');
  const { app, page, errors } = await launchDesktop({ root, profile, mode: 'transport', env: cleanEnv({ ZHIJIAN_MIGRATION_STUB: 'slow,hang-second' }), blockFetch: true });
  try {
    page.setDefaultTimeout(20000);
    await page.locator('.home').waitFor();
    await createProject(page, { title: '分析任务视图试作', choice: 'migration20' });
    await importFile(page, profile, original, { expectChapters: 3 });
    await waitProject(profile, b => b.migration.source?.copyState === 'stored', '保存原书');
    const card = page.locator('#migration-card');
    await page.getByRole('button', { name: '开始 AI 读书', exact: true }).click();
    assert.equal(await page.locator('dialog[open]').count(), 0, '开始 AI 读书不再弹确认框');
    // 点击后立刻出现进行中面板：阶段、进度条、已用次数与暂停按钮，且不能再次触发。
    const live = card.locator('[data-migration-live]');
    await live.waitFor();
    await page.getByRole('button', { name: '暂停读书', exact: true }).waitFor();
    assert.equal(await card.getByRole('button', { name: '开始 AI 读书', exact: true }).count(), 0, '进行中不再显示开始 AI 读书');
    const liveText = await live.innerText();
    assert.match(liveText, /AI 读书/);
    assert.match(await live.locator('.prep-live-stage').innerText(), /抽取第 \d\/3 批/);
    assert.match(liveText, /AI 已用 1 次/);
    assert.match(liveText, /已运行/);
    assert.ok(Number(await live.locator('progress').getAttribute('value')) >= 0, '应有可见进度条');
    // 进度随批次推进，卡片同步更新阶段与进度条。
    await page.waitForFunction(() => /抽取第 [23]\/3 批/.test(document.querySelector('#migration-card [data-migration-live] .prep-live-stage')?.textContent ?? ''), null, { timeout: 15000 });
    assert.match(await page.locator('#migration-card [data-migration-live]').innerText(), /抽取第 [23]\/3 批/);
    assert.ok(Number(await page.locator('#migration-card [data-migration-live] progress').getAttribute('value')) > 0, '进度条随批次推进');
    await shot(page, 'analysis-running.png', card);
    // 任务视图立刻出现进行中的旧书分析任务。
    await page.waitForFunction(() => document.querySelector('.task-trigger .task-count')?.textContent === '1');
    await page.locator('.task-trigger').click();
    await page.locator('.task-panel').waitFor();
    const runningItem = page.locator('.task-panel .task-view[data-task-state="running"]');
    await runningItem.waitFor();
    const runningText = await runningItem.innerText();
    assert.match(runningText, /AI 读书/);
    assert.match(runningText, /分析任务视图试作/);
    assert.match(runningText, /进行中/);
    assert.match(runningText, /抽取第 \d\/3 批/);
    assert.match(runningText, /进度 \d+%/);
    assert.match(runningText, /调用 \d+ 次/);
    await runningItem.locator('[data-action="task-pause"]').waitFor();
    await shot(page, 'analysis-task-view.png', page.locator('.task-panel'));
    // 从任务视图暂停：卡片与任务视图同步为暂停。
    await page.locator('.task-panel .task-view[data-task-state="running"] [data-action="task-pause"]').click();
    let book = await waitProject(profile, b => b.migration.analysis?.state === 'paused', '任务视图暂停读书', 20000);
    assert.match(book.migration.analysis.reason ?? '', /已暂停/);
    await card.getByRole('button', { name: '继续读书', exact: true }).waitFor();
    assert.match(await card.innerText(), /已保存进度：抽取 \d\/3 批/);
    const pausedItem = page.locator('.task-panel .task-view[data-task-state="paused"]').filter({ hasText: 'AI 读书' });
    await pausedItem.waitFor();
    const pausedText = await pausedItem.innerText();
    assert.match(pausedText, /已暂停/);
    assert.match(pausedText, /抽取第 \d\/3 批/);
    assert.match(pausedText, /继续读书/);
    // 从任务视图继续：重新进入进行中，随后经过合并与抽象完成。
    await pausedItem.locator('[data-action="task-resume-migration"]').click();
    await page.locator('.task-panel .task-view[data-task-state="running"]').waitFor();
    await card.locator('[data-migration-live]').waitFor();
    await page.waitForFunction(() => /合并|抽象/.test(document.querySelector('#migration-card [data-migration-live] .prep-live-stage')?.textContent ?? ''), null, { timeout: 20000 });
    book = await waitProject(profile, b => Boolean(b.migration.profile && !b.migration.profile.confirmedAt) && b.migration.analysis?.state === 'done', '继续读书完成', 60000);
    assert.equal(book.migration.analysis.usedCalls, 6, '3 批抽取 + 合并 + 抽象，另计暂停中止的一次');
    assert.equal(book.production.usedCalls, 0, '旧书分析不占写作计划次数');
    // 完成后卡片进入待确认，任务视图同步为已完成。
    await card.getByText('旧书结构（待确认）').waitFor();
    const doneItem = page.locator('.task-panel .task-view[data-task-state="done"]').filter({ hasText: 'AI 读书' }).first();
    await doneItem.waitFor();
    const doneText = await doneItem.innerText();
    assert.match(doneText, /已完成/);
    assert.match(doneText, /AI 读书完成/);
    assert.match(doneText, /进度 100%/);
    assert.match(doneText, /调用 6 次/);
    assert.match(doneText, /旧书结构已生成/);
    await shot(page, 'analysis-task-done.png', page.locator('.task-panel'));
    assert.deepEqual(errors, []);
  } finally {
    await stopApp(app).catch(() => {});
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('AI 读书进行中的像素小人：帧随时间切换、减少动效静态帧、1424/760 布局不破版', timeout, async () => {
  const base = mkdtempSync(join(tmpdir(), 'inkstone-migration-reader-e2e-'));
  const profile = join(base, 'profile'); mkdirSync(profile);
  const original = join(base, '原书.txt'); writeFileSync(original, sourceText3, 'utf8');
  const { app, page, errors } = await launchDesktop({ root, profile, mode: 'transport', env: cleanEnv({ ZHIJIAN_MIGRATION_STUB: 'hang-once' }), blockFetch: true });
  try {
    page.setDefaultTimeout(20000);
    await page.locator('.home').waitFor();
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setMinimumSize(460, 480); w.setContentSize(1424, 921); });
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    await createProject(page, { title: '像素小人试作', choice: 'migration20' });
    await importFile(page, profile, original, { expectChapters: 3 });
    await waitProject(profile, b => b.migration.source?.copyState === 'stored', '保存原书');
    await page.getByRole('button', { name: '开始 AI 读书', exact: true }).click();
    const card = page.locator('#migration-card');
    const live = card.locator('[data-migration-live]');
    await live.waitFor();
    await page.getByRole('button', { name: '暂停读书', exact: true }).waitFor({ timeout: 20000 });
    await waitProject(profile, b => b.migration.analysis?.state === 'running', '进入运行中');
    assert.equal(await live.getAttribute('aria-label'), 'AI 正在读书');
    assert.match(await live.innerText(), /AI 正在读书/);
    assert.match(await card.innerText(), /AI 读书/);
    const reader = live.locator('.prep-live-reader .pixel-reader');
    await reader.waitFor();
    assert.equal(await reader.locator('.pr-frame').count(), 16, '像素小人应有 16 帧');
    assert.ok(await reader.locator('.pr-book').count() > 0, '书有独立封面配色');
    assert.ok(await reader.locator('.pr-page').count() > 0, '书有独立书页配色');
    assert.ok(await reader.locator('.pr-flip').count() > 0, '翻页帧有亮白掀起的页片');
    assert.ok(await reader.locator('.pr-spine').count() > 0, '书脊把左右页分开');
    assert.equal(await reader.locator('svg').getAttribute('viewBox'), '0 0 24 24', '主区像素小人使用 24×24 像素格');
    assert.equal(await reader.getAttribute('aria-hidden'), 'true', '装饰动画不进入读屏');
    assert.equal(await reader.evaluate((el) => getComputedStyle(el.querySelector('svg')).imageRendering), 'pixelated');
    const visibleFrames = () => page.evaluate(() => {
      const root = document.querySelector('#migration-card .prep-live-reader .pixel-reader');
      return [...root.querySelectorAll('.pr-frame')].filter((frame) => Number(getComputedStyle(frame).opacity) > 0.5).map((frame) => Number(frame.dataset.i));
    });
    const frameA = await visibleFrames();
    await sleep(230);
    const frameB = await visibleFrames();
    assert.equal(frameA.length, 1, '同一时刻只显示一帧：' + JSON.stringify(frameA));
    assert.equal(frameB.length, 1, '同一时刻只显示一帧：' + JSON.stringify(frameB));
    assert.notEqual(frameA[0], frameB[0], '像素小人动画应在播放：' + JSON.stringify([frameA, frameB]));
    const measure = () => page.evaluate(() => {
      const card = document.querySelector('#migration-card');
      const live = card.querySelector('[data-migration-live]');
      const reader = card.querySelector('.prep-live-reader').getBoundingClientRect();
      const head = card.querySelector('.prep-live-head').getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      return { docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, mainOverflow: document.querySelector('.main-scroll').scrollWidth - document.querySelector('.main-scroll').clientWidth, cardOverflow: card.scrollWidth - card.clientWidth, liveOverflow: live.scrollWidth - live.clientWidth, overlap: reader.right > head.left + 0.5, inCard: reader.left >= cardRect.left && head.right <= cardRect.right + 1, readerSize: [Math.round(reader.width), Math.round(reader.height)] };
    });
    const wide = await measure();
    assert.ok(wide.cardOverflow <= 1 && wide.liveOverflow <= 1 && wide.mainOverflow <= 1 && wide.docOverflow <= 1, '1424 宽不横向溢出：' + JSON.stringify(wide));
    assert.equal(wide.overlap, false, '像素小人不遮挡标题文字：' + JSON.stringify(wide));
    assert.equal(wide.inCard, true, '像素小人与标题在卡片内：' + JSON.stringify(wide));
    assert.deepEqual(wide.readerSize, [58, 58], '主区像素小人外框 58px（48px 画面 + 4px 内边距 + 1px 边框）');
    await shot(page, 'ai-reading-1424-frame-a.png', card);
    await sleep(220);
    await shot(page, 'ai-reading-1424-frame-b.png', card);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(760, 900));
    await page.waitForFunction(() => innerWidth === 760);
    await page.waitForTimeout(150);
    const narrow = await measure();
    assert.ok(narrow.cardOverflow <= 1 && narrow.liveOverflow <= 1 && narrow.mainOverflow <= 1 && narrow.docOverflow <= 1, '760 宽不横向溢出：' + JSON.stringify(narrow));
    assert.equal(narrow.overlap, false, '760 宽像素小人不遮挡文字：' + JSON.stringify(narrow));
    assert.equal(narrow.inCard, true, '760 宽像素小人与标题在卡片内：' + JSON.stringify(narrow));
    await shot(page, 'ai-reading-760.png', card);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1424, 921));
    await page.waitForFunction(() => innerWidth === 1424);
    await page.locator('.task-trigger').click();
    const runningItem = page.locator('.task-panel .task-view[data-task-state="running"]');
    await runningItem.waitFor();
    const taskReader = runningItem.locator('.task-reader .pixel-reader');
    await taskReader.waitFor();
    assert.equal(await taskReader.evaluate((el) => Math.round(el.getBoundingClientRect().width)), 24, '任务条目像素小人为 24px');
    assert.equal(await taskReader.locator('svg').getAttribute('viewBox'), '0 0 24 24', '任务条目像素小人使用 24×24 像素格');
    assert.equal(await runningItem.locator('.task-dot').count(), 0, '运行中的 AI 读书任务用像素小人替换状态点');
    await shot(page, 'ai-reading-task-panel.png', page.locator('.task-panel'));
    await page.locator('.task-panel [data-action="close-task-panel"]').click();
    await page.locator('.task-panel').waitFor({ state: 'detached' });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#migration-card .prep-live-reader .pr-frame[data-i="0"]')).opacity === '1');
    assert.deepEqual(await visibleFrames(), [0], '减少动效时固定显示第 0 帧');
    assert.equal(await page.locator('#migration-card .prep-live-reader .pr-star').evaluate((el) => getComputedStyle(el).animationName), 'none');
    await shot(page, 'ai-reading-reduced-motion.png', card);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.getByRole('button', { name: '暂停读书', exact: true }).click();
    const paused = await waitProject(profile, b => b.migration.analysis?.state === 'paused', '暂停 AI 读书', 20000);
    assert.match(paused.migration.analysis.reason ?? '', /已暂停/);
    assert.equal(await page.locator('#migration-card .pixel-reader').count(), 0, '暂停后进度区不再显示像素小人');
    assert.deepEqual(errors, []);
  } finally {
    await stopApp(app).catch(() => {});
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
