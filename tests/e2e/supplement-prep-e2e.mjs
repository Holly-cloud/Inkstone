import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { formalProject, formalBasis, applyPreparation } from '../../src/project/formal-production.js';
import { addRule } from '../../src/writing-rules/rules-model.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const { dir, cleanup } = trialTemp(root, 'supplement-prep-e2e-');
const profile = join(dir, 'Inkstone');
const shots = join(root, 'tests', 'artifacts', 'supplement-upload-impl');
mkdirSync(shots, { recursive: true });
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ZHIJIAN_TRIAL_.*|ZHIJIAN_FORMAL_STUB|WRITING_AI_.*)$/iu.test(key)));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let app;
function load(title = null) {
  const db = new DatabaseSync(join(profile, 'writing.sqlite'), { readOnly: true });
  try {
    const snapshot = JSON.parse(db.prepare('SELECT snapshot FROM workspace WHERE id=1').get().snapshot);
    if (title) return snapshot.projects.find((book) => book.title === title);
    return snapshot.projects.find((book) => book.id === snapshot.projectId);
  } finally { db.close(); }
}
async function until(what, done, timeout = 45000, title = null) {
  const deadline = Date.now() + timeout;
  for (;;) {
    let book = null;
    try { book = load(title); } catch {}
    if (book && done(book)) return book;
    if (Date.now() > deadline) throw new Error('等待超时：' + what + ' · ' + JSON.stringify({ pending: book?.prepProposals?.filter((p) => p.status === 'pending').length, rr: [book?.chapters?.[0]?.prepReread, book?.chapters?.[1]?.prepReread], title: book?.title }));
    await sleep(80);
  }
}
function buildBook() {
  const book = formalProject({ title: '补充与重读验收', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  const ids = book.chapters.map((chapter) => chapter.id);
  const outline = (cid, i) => ({ id: cid, title: '第 ' + (i + 1) + ' 章', beat: '许灯在码头核对交接簿，发现缺页。', writingBrief: '克制悬疑，先铺线索。', mustDeliver: '发现缺页', hold: '暂不揭示真相', day: i + 1, povId: 'lead', placeId: 'port', threadIds: [], referenceIds: [], actions: [{ actorId: 'lead', action: '核对交接簿', cause: '想保住记录' }], segmentId: 'seg1' });
  book.production.pendingPlan = {
    id: 'cand', status: 'draft', basePlanVersion: 0, basis: formalBasis(book),
    story: { proposition: '许灯必须决定是否承担越权代价', conflict: '说服宁舟延后闭港', stakes: '错过潮窗没有返港机会', opening: '发现半枚印章', turningPoint: '值班长拒绝例外签章', climax: '两人合开潮门', ending: '失联船返港', closed: true, looseEnds: [{ intent: 'carry', text: '航标员下一站未定' }] },
    world: {
      entries: [
        { id: 'lead', group: '人物', name: '许灯', label: '', description: '港务抄写员，想保住交接记录', character: { anchor: '谨慎', voice: '克制', arc: '学会越权' } },
        { id: 'port', group: '世界观', name: '潮门港', label: '', description: '开闸须双人签章，越权即停职' },
        { id: 'ning', group: '人物', name: '宁舟', label: '', description: '值班长，坚持规程', character: { anchor: '守规', voice: '简短', arc: '学会变通' } },
      ],
      relations: [{ id: 'duty', from: 'lead', to: 'ning', label: '值守', description: '互相监督' }],
    },
    timeline: {
      events: [{ chapterId: ids[0], day: 1, event: '许灯发现半枚印章', subjectIds: ['lead'] }],
      threads: [{ id: 'stamp', title: '缺失的第二枚印章', clue: '印痕只剩半边', secret: '航标员保留了另一半', closureIntent: 'close', setupId: ids[0], payoffId: ids[1] }],
    },
    volumes: [{ id: 'v1', title: '全卷', function: '开篇', coreEvent: '潮门闭港风波', entryState: '交接记录完好', exitState: '潮门开启', payoff: '真相揭开', wordRange: { min: 1, max: 100 }, firstChapterId: ids[0], lastChapterId: ids[19] }],
    segments: [{ id: 'seg1', title: '第一段', goal: '核对旧印', turn: '发现缺页', entryState: '交接记录完好', exitState: '真相揭开', readerExpectation: '想知道缺页去向', openNow: [], holdNow: [], arc: [{ chapterId: ids[0], tension: '推进', emotion: '紧', intensity: 5 }], beats: { quarter: ids[4], midpoint: ids[9], threeQuarter: ids[14], climax: ids[19] }, firstChapterId: ids[0], lastChapterId: ids[19], setupIds: ['stamp'], payoffIds: ['stamp'], volumeId: 'v1' }],
    outlines: ids.map((cid, i) => outline(cid, i)),
  };
  applyPreparation(book, { validated: true });
  book.chapters[0].body = '许灯把缺页藏进衣袋。\n\n他转身走进雨里。';
  book.chapters[0].version += 1; book.chapters[0].state = '已完成';
  book.chapters[1].body = '宁舟在码头等许灯，船铃响了一下。';
  book.chapters[1].version += 1; book.chapters[1].state = '已完成';
  addRule(book, '只写动作和停顿');
  book.prepProvenance = { 'people:entry:lead:character.voice': { origin: 'manual', updatedAt: new Date().toISOString() } };
  return book;
}
const action = (name, value) => page.locator('[data-action="' + name + '"]' + (value !== undefined ? '[data-value="' + value + '"]' : ''));
let page;
const errors = [];
const consoleLines = [];
try {
  const book = buildBook();
  const unprepared = formalProject({ title: '准备前编辑验收', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  seedDesktopFixture(profile, [book, unprepared]);
  app = await electron.launch({ executablePath: electronPath, args: [join(root, 'tests/fixtures/transport-entry.mjs'), '--inkstone-test-transports', '--user-data-dir=' + profile], env, cwd: root });
  await app.evaluate(() => { globalThis.fetch = () => { throw new Error('验收禁止联网'); }; });
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  await page.setViewportSize({ width: 1424, height: 921 });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (['error', 'warning'].includes(message.type())) consoleLines.push(message.type() + ': ' + message.text()); });
  await openHomeProject(page, '补充与重读验收');
  await page.waitForSelector('.wb');

  // 1) 顶栏纸外统一「AI 重读」按钮：显示待重读章数/字数/预计次数与计费提示
  const reread = page.locator('.topbar [data-action="prep-reread"]');
  await reread.waitFor();
  const rereadText = await reread.innerText();
  assert.match(rereadText, /AI 重读 · 2 章待重读（约 \d+ 字 · 预计 2 次模型调用）/u, '顶栏按钮显示待重读章数/字数/预计调用次数：' + rereadText);
  assert.match(await page.locator('.topbar .prep-reread-hint').innerText(), /将调用模型，可随时取消；已发出的请求仍可能计费/u);
  const rulesBefore = JSON.stringify(load('补充与重读验收').rules);

  // 2) 点击一次：逐章重读当前完整正文 → 统一提交 → 打开宽面板
  await reread.click();
  const overlay = page.locator('.prep-upd-overlay');
  await overlay.waitFor({ timeout: 40000 });
  await page.locator('.prep-upd-dialog h2').filter({ hasText: '写作准备更新' }).waitFor();
  const panelText = await page.locator('.prep-upd-dialog').innerText();
  for (const label of ['① 本章怎么写', '② 作品与世界', '③ 人物与关系', '④ 伏笔与承接', '⑥ 补充参考']) assert.ok(panelText.includes(label), '面板含组筛选：' + label);
  assert.equal(panelText.includes('⑤ 写作规则'), false, '面板无写作规则组');
  assert.match(panelText, /推断 · 需确认/u);
  assert.match(panelText, /手写/u);
  assert.match(panelText, /以新正文为准（覆盖 \d+ 项手写）/u);
  assert.match(panelText, /写法观察/u);
  // 数据库：两章都标记 prepReread；planVersion 只增一次；rules 完全不变；已自动应用大纲 beat
  const afterReread = await until('重读提交落库', (b) => b.chapters[0].prepReread && b.chapters[1].prepReread && (b.prepProposals ?? []).filter((p) => p.status === 'pending').length >= 4, 45000, '补充与重读验收');
  assert.equal(afterReread.production.planVersion, 2, '两章一次提交 planVersion 只增一次');
  assert.equal(JSON.stringify(afterReread.rules), rulesBefore, 'book.rules 重读前后完全不变');
  assert.match(afterReread.production.plan.outlines[0].beat, /^重读更新：/u);
  assert.ok(afterReread.prepHistory?.length >= 1);
  assert.ok(afterReread.prepObservations?.filter((o) => o.status === 'candidate').length >= 2, '两章各产生写法观察候选');

  // 3) 截图与视觉核对（1424 / 760）
  await page.screenshot({ path: join(shots, 'prep-update-panel-1424.png') });
  const metrics = async () => page.evaluate(() => {
    const dialog = document.querySelector('.prep-upd-dialog');
    const scroll = dialog.querySelector('.prep-upd-scroll');
    const visible = [...dialog.querySelectorAll('*')].filter((el) => el.getClientRects().length && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()));
    const small = visible.map((el) => ({ text: el.textContent.trim().slice(0, 24), size: parseFloat(getComputedStyle(el).fontSize) })).filter((row) => row.size < 13);
    const badColors = [];
    const banned = ['rgb(244, 239, 228)', 'rgb(255, 253, 248)', 'rgb(122, 87, 41)', 'rgb(43, 36, 27)', 'rgb(245, 240, 232)'];
    for (const el of [dialog, ...dialog.querySelectorAll('*')].filter((node) => node.getClientRects().length)) {
      const style = getComputedStyle(el);
      for (const key of ['backgroundColor', 'color']) if (banned.includes(style[key])) badColors.push({ key, value: style[key] });
    }
    return { dialogOverflow: dialog.scrollWidth - dialog.clientWidth, scrollOverflow: scroll.scrollWidth - scroll.clientWidth, docOverflow: document.documentElement.scrollWidth - window.innerWidth, small, badColors };
  });
  const m1424 = await metrics();
  assert.ok(m1424.dialogOverflow <= 1, '1424 面板无横向溢出：' + JSON.stringify(m1424));
  assert.equal(m1424.small.length, 0, '1424 可见文字均 ≥13px：' + JSON.stringify(m1424.small.slice(0, 3)));
  assert.equal(m1424.badColors.length, 0, '未使用旧米棕/暖纸配色：' + JSON.stringify(m1424.badColors.slice(0, 3)));
  await page.setViewportSize({ width: 760, height: 900 });
  await sleep(200);
  await page.screenshot({ path: join(shots, 'prep-update-panel-760.png') });
  const m760 = await metrics();
  assert.ok(m760.dialogOverflow <= 1 && m760.scrollOverflow <= 1, '760 面板无横向溢出：' + JSON.stringify(m760));
  assert.equal(m760.small.length, 0, '760 可见文字均 ≥13px');
  await page.setViewportSize({ width: 1424, height: 921 });
  await sleep(150);

  // 4) 批量「以新正文为准」二次确认 alertdialog（可取消），随后编辑合并 + 撤销保护手写
  await page.locator('[data-prep-act="override-open"]').click();
  const alertDialog = page.locator('.prep-upd-alert[role="alertdialog"]');
  await alertDialog.waitFor();
  assert.match(await alertDialog.innerText(), /以新正文为准/u);
  assert.match(await alertDialog.innerText(), /覆盖后可撤销，后续再手改的字段不会回退/u);
  assert.ok(await alertDialog.locator('[data-prep-alert-id]').count() >= 2, '冲突清单可勾选');
  await page.screenshot({ path: join(shots, 'prep-update-alert-1424.png') });
  await alertDialog.locator('[data-prep-act="alert-cancel"]').click();
  await alertDialog.waitFor({ state: 'detached' });

  const conflictCard = page.locator('.prep-upd-card.is-conflict').first();
  await conflictCard.waitFor();
  await conflictCard.locator('[data-prep-act="merge-open"]').click();
  await conflictCard.locator('[data-prep-merge-input]').fill('合并后的声线');
  await conflictCard.locator('[data-prep-act="merge-save"]').click();
  await until('编辑合并保存为手写', (b) => b.entries.find((e) => e.id === 'lead')?.character?.voice === '合并后的声线', 45000, '补充与重读验收');
  const merged = load('补充与重读验收');
  assert.equal(merged.prepProvenance['people:entry:lead:character.voice'].origin, 'manual', '编辑合并保存为手写');
  await page.locator('[data-prep-act="undo"]').click();
  await until('撤销恢复原手写值', (b) => b.entries.find((e) => e.id === 'lead')?.character?.voice === '克制', 45000, '补充与重读验收');
  // 处理剩余待确认（保留），使队列结束、待确认清零后再继续后续分析
  for (let guard = 0; guard < 10; guard++) {
    const keep = page.locator('.prep-upd-card [data-prep-act="keep"]');
    if (!(await keep.count())) break;
    await keep.first().click();
    await sleep(220);
  }
  await until('待确认清零', (b) => (b.prepProposals ?? []).filter((p) => p.status === 'pending').length === 0, 45000, '补充与重读验收');
  // ⑥ 写法观察候选：存为停用技法卡草稿；填入写作规则只打开编辑态预填，取消零写入
  const rulesBeforePrefill = JSON.stringify(load('补充与重读验收').rules);
  await page.locator('[data-prep-act="obs-draft"]').first().click();
  const withDraft = await until('观察存为技法卡草稿', (b) => (b.techniques?.cards ?? []).some((card) => card.status === 'draft' && card.enabled === false), 45000, '补充与重读验收');
  assert.ok(withDraft.techniques.cards.some((card) => card.origin?.type === 'observation' && card.origin?.id && card.origin?.quote), '技法卡草稿带类型化观察出处与原文引文');
  await page.locator('[data-prep-act="obs-rules"]').first().click();
  await overlay.waitFor({ state: 'detached' });
  await page.locator('#rules-dialog[open]').waitFor();
  assert.match(await page.locator('#rule-draft').inputValue(), /用短句推进紧张感/u, '规则编辑器编辑态预填观察文本');
  await page.locator('#rules-dialog [data-action="rule-cancel"]').click();
  await page.locator('#rules-dialog [data-action="rules-close"]').click();
  await page.locator('#rules-dialog').waitFor({ state: 'hidden' });
  assert.equal(JSON.stringify(load('补充与重读验收').rules), rulesBeforePrefill, '取消预填零写入，写作规则完全不变');

  // 5) 补充正文：06 作品素材入口 → 弹窗粘贴 → 映射填入空白计划章 → 保存；重复默认跳过
  await page.locator('[data-action="wb-mode-toggle"]').click();
  await page.waitForFunction(() => document.querySelector('.wb')?.dataset.wbMode === 'prep');
  const extrasGroup = page.locator('.wb-group[data-wb-group="extras"]');
  if ((await extrasGroup.locator('.wb-group-head').getAttribute('aria-expanded')) !== 'true') await extrasGroup.locator('.wb-group-head').click();
  await extrasGroup.locator('[data-action="prep-supplement"][data-value="body"]').click();
  const supDialog = page.locator('.prep-sup-dialog');
  await supDialog.waitFor();
  await page.screenshot({ path: join(shots, 'supplement-dialog-1424.png') });
  await supDialog.locator('[data-sup-body]').fill('第 3 章 补充章\n这是补充的正文内容。');
  await sleep(350);
  const section = supDialog.locator('.prep-sup-section').first();
  await section.waitFor();
  assert.equal(await section.locator('[data-sup-mode]').inputValue(), 'fill', '空白计划章默认填入');
  await supDialog.locator('[data-sup-act="save-body"]').click();
  await supDialog.waitFor({ state: 'detached' });
  const afterFill = await until('补充正文填入空白计划章', (b) => b.chapters[2]?.body === '这是补充的正文内容。', 45000, '补充与重读验收');
  assert.equal(afterFill.chapters[2].version, 1);
  assert.equal(afterFill.chapters[2].state, '已完成');
  assert.equal(afterFill.chapters[2].supplement?.mode, 'fill');
  assert.equal(afterFill.chapters[2].imported, undefined, '不把补章标为 imported.locked');
  // 重复内容默认跳过
  await extrasGroup.locator('[data-action="prep-supplement"][data-value="body"]').click();
  await supDialog.waitFor();
  await supDialog.locator('[data-sup-body]').fill('第 3 章 补充章\n这是补充的正文内容。');
  await sleep(350);
  assert.match(await supDialog.locator('.prep-sup-section').first().innerText(), /完全重复 · 默认跳过/u);
  assert.equal(await supDialog.locator('[data-sup-mode]').first().inputValue(), 'skip');
  await supDialog.locator('[data-sup-act="save-body"]').click();
  await supDialog.waitFor({ state: 'detached' });
  await sleep(300);
  assert.equal(load('补充与重读验收').chapters[2].version, 1, '重复默认跳过不重复写入');

  // 6) 补充范文：范围默认仅⑥、⑤置灰不可选；保存并分析 → 范文提案预览、不覆盖手写、不写事实/交接/实际状态
  const factsBefore = JSON.stringify(load('补充与重读验收').facts ?? []);
  const handoffBefore = JSON.stringify(load('补充与重读验收').chapters[0].confirmedHandoff ?? null);
  await extrasGroup.locator('[data-action="prep-supplement"][data-value="reference"]').click();
  await supDialog.waitFor();
  assert.equal(await supDialog.locator('[data-ref-scope="extras"]').isChecked(), true, '默认勾选⑥补充参考');
  assert.equal(await supDialog.locator('[data-ref-scope="outline"]').isChecked(), false);
  assert.equal(await supDialog.locator('.prep-sup-check.is-disabled input').isDisabled(), true, '⑤写作规则置灰不可选');
  assert.equal(await supDialog.locator('[data-ref-scope="rules"]').count(), 0);
  await supDialog.locator('[data-ref-title]').fill('范文甲');
  await supDialog.locator('[data-ref-text]').fill('范文写法：用短句推进节奏。\n许灯把缺页藏进衣袋。');
  await supDialog.locator('[data-ref-scope="people"]').check();
  await page.screenshot({ path: join(shots, 'reference-scope-dialog-1424.png') });
  await supDialog.locator('[data-sup-act="save-reference-analyze"]').click();
  await supDialog.waitFor({ state: 'detached' });
  await overlay.waitFor({ timeout: 30000 });
  const refPanelText = await page.locator('.prep-upd-dialog').innerText();
  assert.match(refPanelText, /范文 · 范文甲/u);
  assert.match(refPanelText, /范文提案/u);
  assert.match(refPanelText, /已保留当前值/u, '范文与手写冲突时保留当前值');
  const blockedCard = page.locator('.prep-upd-card.is-conflict').filter({ hasText: '范文提案' }).first();
  await blockedCard.waitFor();
  assert.equal(await blockedCard.locator('[data-prep-act="apply"]').count(), 0, '范文冲突项不提供覆盖手写的应用按钮');
  const afterRef = await until('范文保存与分析落库', (b) => (b.references ?? []).length === 1 && (b.prepProposals ?? []).some((p) => p.source?.type === 'reference'), 45000, '补充与重读验收');
  assert.deepEqual(afterRef.references[0].scope, ['extras', 'people']);
  assert.equal(afterRef.references[0].title, '范文甲');
  assert.equal(JSON.stringify(afterRef.facts ?? []), factsBefore, '范文不写事实账本');
  assert.equal(JSON.stringify(afterRef.chapters[0].confirmedHandoff ?? null), handoffBefore, '范文不写确认交接');
  assert.deepEqual(afterRef.rules, JSON.parse(rulesBefore), '范文不写写作规则');
  assert.ok(afterRef.prepObservations.some((o) => o.status === 'candidate' && o.text.includes('范文')));
  await page.screenshot({ path: join(shots, 'reference-proposals-panel-1424.png') });
  await page.locator('.prep-upd-close').click();
  await overlay.waitFor({ state: 'detached' });

  // 7) 写作准备完成前开放正文编辑（编辑资格与生成资格解耦）
  await page.locator('[data-action="home"]').click();
  await page.waitForSelector('.home');
  await openHomeProject(page, '准备前编辑验收');
  await page.waitForSelector('#manuscript[contenteditable="true"]');
  const editor = page.locator('#manuscript');
  await editor.click();
  await page.keyboard.type('准备完成前直接写下的正文。');
  await until('准备前正文可编辑保存', (b) => String(b.chapters[0].body ?? '').includes('准备完成前直接写下的正文'), 45000, '准备前编辑验收');
  const unpreparedBook = load('准备前编辑验收');
  assert.equal(unpreparedBook.production.plan, null, '未应用计划仍可编辑正文');
  assert.equal(await page.locator('[data-action="prep-reread"]').count(), 1, '未完成准备的正文同样进入全局 AI 重读扫描');

  assert.deepEqual(errors, [], '页面无异常');
  console.log('E2E 通过：全局 AI 重读、宽面板、批量覆盖/撤销、补充正文/范文、准备前编辑；截图位于 ' + shots);
} catch (error) {
  console.error('E2E 失败：', error?.stack || error);
  console.error('页面错误：', JSON.stringify(errors));
  console.error('控制台：', JSON.stringify(consoleLines.slice(-10)));
  try { console.error('提示：', await page.locator('#toast').innerText()); } catch {}
  try { console.error('任务面板：', await page.locator('.task-panel').innerText().catch(() => '')); } catch {}
  try { if (page) await page.screenshot({ path: join(shots, 'failure.png') }); } catch {}
  process.exitCode = 1;
} finally {
  try { if (app) await app.close(); } catch {}
  try { cleanup(); } catch {}
}
