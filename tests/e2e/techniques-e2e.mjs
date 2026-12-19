// 范本与爽点 E2E：面板粘贴/TXT 导入预览与删除确认、发送确认与提取重试、草稿卡启用/总开关/单卡启停、
// 按章选卡、自由档整章重写候选与替换确认、版本历史、助手只读列出技法卡与隔离断言（桩模型，不联网/不读真实密钥）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { cleanEnv, launchDesktop, readProject, stopApp, until } from './helpers/desktop-session.mjs';
import { makeChapter } from '../../src/chapters/chapter-model.js';
import { formalProject } from '../../src/project/formal-production.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { dir, cleanup } = trialTemp(root, 'techniques-e2e-');
const profile = path.join(dir, 'profile');
const probeFile = path.join(dir, 'draft-request.json');
const txtFile = path.join(dir, '导入范本.txt');
const marker = '范本原文唯一标记E2E';
const sourceText = '第一章 旧港来信\n雨夜旧港的钟楼响了三声，林岚把父亲留下的旧信放进铁盒，信纸边缘还留着潮气。' + marker;
const originalBody = '雾是从海上来的，但最先消失的是街灯。林岚站在旧邮局门口，手里捏着那封没有寄件地址的信。';
const rewriteText = '整章重写后的新正文：林岚把旧信放回抽屉，推门走进雨里。';
const book = { id: 'tech-e2e-book', title: '范本验收书', genre: '悬疑', intro: '旧港的旧信与潮汐档案。', premise: '林岚查清旧案，与父亲和解。', guide: '克制推进。',
  entries: [{ id: 'lin', group: '人物', name: '林岚', label: '主角', description: '回到旧港查旧案。' }], relations: [], threads: [],
  rules: { version: 1, counters: {}, items: [], settings: { autoSuggest: false, provider: 'zhijian' } } };
const chapter = makeChapter('第一章 旧港来信');
chapter.beat = '林岚收到父亲留下的旧信。'; chapter.goal = 1200; chapter.state = '写作中'; chapter.version = 2; chapter.body = originalBody;
book.chapters = [chapter];
book.lastChapterId = chapter.id;
fs.writeFileSync(txtFile, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('导入范本\n雨停以后她回到码头。', 'utf16le')]));
const formalBook = formalProject({ title: '范本正式档验收', genre: '悬疑', intro: '旧港查案。', guide: '克制推进。', premise: '林岚查清旧案。' }, 'formal20');
const formalChapter = formalBook.chapters[0];
formalChapter.title = '潮门首章'; formalChapter.beat = '林岚收到旧信。'; formalChapter.planVersion = 1;
Object.assign(formalBook.production, { phase: 'writing', planVersion: 1, plan: { planVersion: 1, status: 'confirmed', outlines: [{ id: formalChapter.id, day: 1, placeId: '', povId: '', mustDeliver: '', hold: '', actions: [] }], segments: [], handoffs: [] }, pendingPlan: null, usedCalls: 0 });
formalBook.techniques = { version: 1, enabled: true, cards: [{ id: 'tech-formal-1', revision: 1, title: '公开验伪反打', type: '认知反转', scope: 'scene', tags: [], status: 'ready', enabled: true, provenance: 'manual', createdAt: '2026-12-18T00:00:00.000Z', updatedAt: '2026-12-18T00:00:00.000Z', logic: { setup: '众人误解主角', expectation: '读者等主角证明', pressure: '对手加码', trigger: '凭据', payoff: '当众验证', change: '关系反转', hook: '更大对手', emotion: ['受压'], rhythm: [30, 40, 30], lengthHint: '800–1500 字', formula: '偏见→举证→反转' }, avoid: ['示例禁词'] }], chapterOverrides: {} };


const consoleErrors = [];
let app;
try {
  seedDesktopFixture(profile, [book, formalBook]);
  const launched = await launchDesktop({ root, profile, mode: 'transport',
    env: cleanEnv({ ZHIJIAN_TECHNIQUE_STUB: 'repair-once', ZHIJIAN_DRAFT_PROBE: probeFile, ZHIJIAN_ASSISTANT_STUB: 'list-techniques' }),
    blockFetch: '范本爽点 E2E 禁止联网', consoleErrors });
  app = launched.app;
  const page = launched.page;
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1424, 921); });
  await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
  page.setDefaultTimeout(20000);
  await page.locator('.home-card', { hasText: book.title }).click();
  await page.waitForSelector('.topbar');
  if (await page.locator('.assistant-floating').count()) {
    await page.getByRole('button', { name: '关闭面板' }).click();
    await page.waitForFunction(() => !document.querySelector('.assistant-floating'));
  }

  // 作品页入口与摘要
  assert.equal(await page.locator('[data-action="techniques-open"]').count(), 1, '作品与规则卡片提供范本与爽点入口');
  assert.match(await page.locator('.prep-card[aria-label="写作规则与技巧"]').innerText(), /吸引读者的写法\s*未开启 · 0 条/u);
  await page.locator('[data-action="techniques-open"]').click();
  await page.locator('#techniques-dialog[open]').waitFor();
  assert.match(await page.locator('#techniques-dialog').innerText(), /外部范本原文与原文短引只保存在本机范本区，不进作品快照、导出或备份/u);
  assert.doesNotMatch(await page.locator('#techniques-dialog').innerText(), /授权确认|版权声明|法务提示/u, '不设权利声明或法务提示');

  // 粘贴保存范本
  await page.locator('#techniques-dialog textarea[name="technique-paste"]').fill(sourceText);
  await page.locator('#techniques-dialog input[name="technique-source-name"]').fill('范本甲');
  await page.locator('#techniques-dialog input[name="technique-source-genre"]').fill('悬疑');
  await page.locator('#techniques-dialog [data-action="technique-source-save"]').click();
  const sourceA = page.locator('.technique-source-card', { hasText: '范本甲' });
  await sourceA.waitFor();
  assert.match(await sourceA.innerText(), /已提取 0 块/u);

  // 选择 TXT（UTF-16LE BOM）并预览
  await app.evaluate(({ dialog }, filePath) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] }); }, txtFile);
  await page.locator('#techniques-dialog [data-action="technique-choose-file"]').click();
  await page.locator('#techniques-dialog .technique-source-view').waitFor();
  const previewText = await page.locator('#techniques-dialog').innerText();
  assert.match(previewText, /导入范本\s+雨停以后她回到码头/u);
  assert.match(previewText, /utf-16le/u);
  await page.locator('#techniques-dialog input[name="technique-source-name"]').fill('导入范本乙');
  await page.locator('#techniques-dialog [data-action="technique-source-save"]').click();
  const sourceB = page.locator('.technique-source-card', { hasText: '导入范本乙' });
  await sourceB.waitFor();

  // 删除范本二次确认文案与删除
  await sourceB.locator('[data-action="technique-source-delete-ask"]').click();
  const deleteConfirm = page.locator('#techniques-dialog [aria-label="确认删除范本"]');
  await deleteConfirm.waitFor();
  const deleteCopy = await deleteConfirm.innerText();
  assert.match(deleteCopy, /原文和原文短引会被删除/u);
  assert.match(deleteCopy, /技法卡会保留，但失去原文证据与照搬比对，只保留禁用清单/u);
  await deleteConfirm.locator('[data-action="technique-source-delete-confirm"]').click();
  await page.waitForFunction(() => ![...document.querySelectorAll('.technique-source-card')].some((el) => el.textContent.includes('导入范本乙')));
  assert.equal(await page.locator('.technique-source-card').count(), 1);

  // 发送确认框与提取（主进程首次证据校验失败自动修正一次）
  await sourceA.locator('[data-action="technique-extract"]').click();
  const extractConfirm = page.locator('#techniques-dialog [aria-label="确认提取吸引读者的写法"]');
  await extractConfirm.waitFor();
  const confirmText = await extractConfirm.innerText();
  assert.match(confirmText, /范本：《范本甲》 · \d+ 字 · 共 1 个分块/u);
  assert.match(confirmText, /每块 1 次提取 \+ 至多 1 次结构修正，预计最多 2 次调用/u);
  assert.match(confirmText, /模型岗位：范本拆解/u);
  assert.match(confirmText, /仅所选范本原文片段与段落序号；不含本作品资料、正文、事实或伏笔/u);
  await extractConfirm.locator('[data-action="technique-extract-confirm"]').click();
  await page.locator('.technique-progress').filter({ hasText: '提取完成' }).waitFor();
  assert.match(await page.locator('.technique-progress').innerText(), /新增 1 张草稿卡/u);
  assert.match(await page.locator('.technique-progress').innerText(), /拒收 1 条未通过校验的条目/u, '部分条目不合法只拒收该条并提示被拒条数');
  await page.waitForFunction(() => [...document.querySelectorAll('.technique-source-card')].some((el) => el.textContent.includes('已提取 1 块')));

  // 技法卡：草稿 → 可用、证据短引、总开关、单卡启停
  await page.locator('.techniques-tabs [data-value="cards"]').click();
  const card = page.locator('.technique-card', { hasText: '公开验伪反打' });
  await card.waitFor();
  const cardText = await card.innerText();
  assert.match(cardText, /草稿/u);
  assert.match(cardText, /「第一章 旧港来信」 · 段落 1/u, '展示本机证据短引');
  await card.locator('[data-action="technique-card-ready"]').click();
  await page.waitForFunction(() => document.querySelector('.technique-card')?.textContent.includes('可用'));
  const toggleAll = page.locator('#techniques-dialog [data-action="techniques-toggle-enabled"]');
  assert.match(await toggleAll.innerText(), /总开关：已关闭/u);
  await toggleAll.click();
  await page.waitForFunction(() => document.querySelector('[data-action="techniques-toggle-enabled"]')?.textContent.includes('总开关：已开启'));
  await page.locator('.technique-card [data-action="technique-card-toggle"]').click();
  await page.waitForFunction(() => document.querySelector('.technique-card [data-action="technique-card-toggle"]')?.textContent.includes('单卡已停用'));
  await page.locator('.technique-card [data-action="technique-card-toggle"]').click();
  await page.waitForFunction(() => document.querySelector('.technique-card [data-action="technique-card-toggle"]')?.textContent.includes('单卡启用中'));
  await until('作品保存技法卡与开关', (saved) => saved.techniques?.enabled === true && saved.techniques.cards[0]?.status === 'ready' && saved.techniques.cards[0]?.enabled === true && saved.techniques.cards[0]?.revision >= 1, { read: () => readProject(profile) });
  const savedBook = readProject(profile);
  assert.equal(savedBook.techniques.cards[0].title, '公开验伪反打');
  assert.equal(JSON.stringify(savedBook.techniques).includes('第一章 旧港来信'), false, '证据短引不在作品快照');
  assert.equal(JSON.stringify(savedBook).includes(marker), false, '范本原文不在作品快照');
  const db = new DatabaseSync(path.join(profile, 'writing.sqlite'), { readOnly: true });
  try {
    assert.match(db.prepare('SELECT text FROM reference_sources WHERE book_id=?').get(book.id).text, new RegExp(marker, 'u'));
    assert.equal(db.prepare('SELECT count(*) AS n FROM card_evidence WHERE book_id=?').get(book.id).n, 1);
    assert.equal(db.prepare('SELECT quote FROM card_evidence WHERE book_id=?').get(book.id).quote, '第一章 旧港来信');
  } finally { db.close(); }

  await page.locator('#techniques-dialog [data-action="techniques-close"]').click();
  await page.waitForFunction(() => !document.querySelector('#techniques-dialog[open]'));
  assert.match(await page.locator('.prep-card[aria-label="写作规则与技巧"]').innerText(), /吸引读者的写法\s*已开启 · 1 条/u);

  // 正文：按章选卡与整章重写入口
  await page.locator('.nav [data-value="write"]').click();
  await page.locator('.workflow-card').waitFor();
  if (await page.locator('.assistant-floating').count()) {
    await page.getByRole('button', { name: '关闭面板' }).click();
    await page.waitForFunction(() => !document.querySelector('.assistant-floating'));
  }
  assert.match(await page.locator('.workflow-card').innerText(), /将带入 1 条吸引读者的写法（不含范本原文与短引）/u);
  assert.equal(await page.locator('[data-action="rewrite-chapter"]').count(), 1, '已有正文且无待审稿时提供整章重写');
  await page.locator('.context-button').click();
  await page.locator('.techniques-dock').waitFor();
  assert.match(await page.locator('.techniques-dock').innerText(), /本章将带入 1 张（不含范本原文与短引）：公开验伪反打〔认知反转〕/u);
  await page.locator('.techniques-dock [data-action="technique-chapter-disable"]').click();
  await page.waitForFunction(() => document.querySelector('.techniques-dock')?.textContent.includes('本章已设为不用吸引读者的写法'));
  await until('按章禁用保存', (saved) => saved.techniques.chapterOverrides?.[saved.chapters[0].id]?.disabled === true, { read: () => readProject(profile) });
  await page.locator('.techniques-dock [data-action="technique-chapter-inherit"]').click();
  await page.waitForFunction(() => document.querySelector('.techniques-dock')?.textContent.includes('本章将带入 1 张'));
  await page.locator('.techniques-dock .technique-dock-pick summary').click();
  await page.locator('.techniques-dock [data-action="technique-chapter-card"]').click();
  await until('按章指定卡片保存', (saved) => saved.techniques.chapterOverrides?.[saved.chapters[0].id]?.cardIds?.length === 1, { read: () => readProject(profile) });
  await page.locator('.techniques-dock [data-action="technique-chapter-inherit"]').click();
  await page.waitForFunction(() => !document.querySelector('.techniques-dock .technique-dock-pick [aria-pressed="true"]'));
  await page.locator('.context-button').click();
  await page.waitForFunction(() => !document.querySelector('#tool-dock'));

  // 整章重写：模型只收到抽象投影；候选为整章替换、待审文案与微调
  await page.locator('[data-action="rewrite-chapter"]').click();
  await page.locator('.candidate-preview').waitFor();
  await until('整章重写候选进待审区', (saved) => saved.chapters[0].pendingDraft?.rewrite === true && saved.chapters[0].pendingDraft?.body === rewriteText, { read: () => readProject(profile) });
  const candidateText = await page.locator('.candidate-preview').innerText();
  assert.match(candidateText, /整章重写稿/u);
  assert.match(candidateText, /本章技法 · 公开验伪反打〔认知反转〕/u);
  assert.match(await page.locator('.workflow-card').innerText(), /整章重写稿尚未写入正文。通过时会替换现有正文，旧正文保存在版本历史/u);
  const probe = JSON.parse(fs.readFileSync(probeFile, 'utf8'));
  assert.equal(probe.rewrite, true);
  assert.equal(probe.techniques[0].title, '公开验伪反打');
  assert.ok(probe.techniques[0].logic.formula);
  const probeJson = JSON.stringify(probe);
  for (const banned of [marker, '示例禁词', 'sourceId', 'avoid', '范本甲', '旧港的钟楼']) assert.equal(probeJson.includes(banned), false, '草稿请求不应含 ' + banned);

  await page.locator('[data-action="tweak-draft"]').click();
  await page.getByRole('heading', { name: '微调整章重写稿' }).waitFor();
  assert.match(await page.locator('#dialog').innerText(), /编辑重写后的整章候选/u);
  await page.locator('#dialog textarea[name="candidate"]').fill(rewriteText + '（作者微调）');
  await page.locator('#dialog button[type="submit"]').click();
  await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
  await until('微调保存并重验', (saved) => saved.chapters[0].pendingDraft?.edited === true && saved.chapters[0].pendingDraft?.body.endsWith('（作者微调）'), { read: () => readProject(profile) });
  assert.match(await page.locator('.candidate-preview').innerText(), /人工微调后的整章重写稿/u);

  // 通过审阅前替换确认与版本历史
  await page.locator('[data-action="approve-chapter"]').click();
  await page.getByRole('heading', { name: '通过整章重写' }).waitFor();
  assert.match(await page.locator('#dialog').innerText(), /将以重写稿替换本章现有正文，旧正文保存在版本历史，可回退/u);
  await page.locator('#dialog button[type="submit"]').click();
  await page.waitForFunction(() => !document.querySelector('#dialog[open]') && !document.querySelector('.candidate-preview'));
  await until('重写稿替换正文并留历史并记录已用技法', (saved) => saved.chapters[0].state === '已完成' && saved.chapters[0].body === rewriteText + '（作者微调）' && saved.chapters[0].history?.[0]?.body === originalBody && saved.chapters[0].techniquesUsed?.[0]?.title === '公开验伪反打', { read: () => readProject(profile) });
  await page.locator('.context-button').click();
  await page.locator('.techniques-dock').waitFor();
  assert.match(await page.locator('.techniques-dock').innerText(), /本章技法 · 公开验伪反打〔认知反转〕/u);
  assert.match(await page.locator('.techniques-dock').innerText(), /本章吸引读者的写法/u);
  await page.locator('.context-button').click();
  await page.waitForFunction(() => !document.querySelector('#tool-dock'));

  // 助手只读列出技法卡（只含标题/类型/启停，不含逻辑、原文、证据或禁用词）
  await page.locator('.assistant-ball').click();
  await page.locator('.assistant-floating').waitFor();
  await page.locator('#assistant-input').fill('列出本作品的爽点技法卡');
  await page.locator('#composer button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('.messages')?.textContent.includes('公开验伪反打'), null, { timeout: 20000 });
  const assistantText = await page.locator('.messages').innerText();
  assert.match(assistantText, /公开验伪反打（认知反转，已启用）/u);
  for (const banned of [marker, '示例禁词', '建立偏见', '第一章 旧港来信']) assert.equal(assistantText.includes(banned), false, '助手回答不应含 ' + banned);
  // 助手直接保存正文也要过硬性原创性闸：模型给出的改写含范本长句，阻断且正本不动
  await page.locator('#assistant-input').fill('把正文写入重合片段');
  await page.locator('#composer button[type="submit"]').click();
  await page.waitForFunction(() => Boolean(document.querySelector('.messages [data-action="apply-artifact"]')), null, { timeout: 20000 });
  await page.locator('.messages [data-action="apply-artifact"]').last().click();
  await page.waitForFunction(() => document.querySelector('.messages')?.textContent.includes('硬性原创性冲突'), null, { timeout: 20000 });
  assert.equal(readProject(profile).chapters[0].body, rewriteText + '（作者微调）', '助手硬重合写入被阻断，正本不动');

  // 正式档生成确认：单章带入技法卡且注明不含范本原文与短引
  await page.locator('.topbar .brand').click();
  await page.waitForSelector('.home');
  await page.locator('.home-card', { hasText: formalBook.title }).click();
  await page.waitForSelector('.topbar');
  await page.locator('.nav [data-value="write"]').click();
  await page.locator('.writing-console').waitFor();
  if (await page.locator('.assistant-floating').count()) {
    await page.getByRole('button', { name: '关闭面板' }).click();
    await page.waitForFunction(() => !document.querySelector('.assistant-floating'));
  }
  await page.locator('[data-action="production-single"]').first().click();
  await page.locator('#dialog[open]').waitFor();
  const formalConfirm = await page.locator('#dialog').innerText();
  assert.match(formalConfirm, /吸引读者的写法：第 1 章 · 潮门首章 带入 1 条 公开验伪反打〔认知反转〕/u);
  assert.match(formalConfirm, /不含范本原文、短引与不想保留的内容/u);
  await page.locator('#dialog [data-action="close-dialog"]').last().click();
  await page.waitForFunction(() => !document.querySelector('#dialog[open]'));

  // 隔离：trace 文件若已落盘也不含范本原文标记
  const traceFile = path.join(profile, 'developer', 'model-traces.json');
  if (fs.existsSync(traceFile)) assert.equal(fs.readFileSync(traceFile, 'utf8').includes(marker), false, '调用记录不记范本原文');

  assert.deepEqual(consoleErrors, [], '运行期间不应有控制台报错');
  console.log('✓ 范本与爽点 E2E 通过');
} catch (error) {
  console.error('✗ 范本与爽点 E2E 失败：' + (error?.stack ?? error));
  process.exitCode = 1;
} finally {
  await stopApp(app, { force: true }).catch(() => {});
  cleanup();
}
