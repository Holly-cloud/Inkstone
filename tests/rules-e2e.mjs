// 写作规则端到端：在真实运行的应用里走一遍（双重隔离：工作区内假 profile + 试用标记）
// 打开写作规则（默认收起）→ 手写保存 → 停笔后自动补全可插入、过期候选作废、输入法组合期间不触发、关掉自动建议后不再给
// → 整条润色可对照、采纳与忽略、确认保存后才生效 → 未保存的草稿不进提示
// → 保存并启用的规则进入续写与段落修订请求 → 作品隔离 → 重启持久化。
// 模型边界：界面上的补全与润色用离线假实现；要看「请求里带了什么」时，
// 在主进程里把 model:status / model:generate 换成只记录、不联网的本地桩（不读凭据、不发网络、不碰真实数据目录）。
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import { MARKER_FILE, trialArgs, trialEnv } from '../desktop/trial-paths.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopFixtureId, importDesktopFixture } from './fixtures/desktop-work.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
// 双重隔离：兜底目录与隔离目录都建在工作区里，并带试用标记；启动前保护会把应用数据切到 PROFILE。
const BASE = fs.mkdtempSync(path.join(ROOT, '.trial-rules-e2e-'));
const PROFILE = path.join(BASE, 'profile');
const FALLBACK = path.join(BASE, 'fallback');
const WORK = fs.mkdtempSync(path.join(ROOT, '.trial-rules-e2e-files-'));
const ARTIFACTS = path.join(BASE, 'artifacts');
fs.mkdirSync(ARTIFACTS, { recursive: true });

const SUGGEST_WAIT = 1000;
const results = [];
const consoleErrors = [];
let step = '';
let first;
let page;
function check(name, ok, detail) {
  results.push({ step, name, ok: Boolean(ok), detail: detail == null ? '' : String(detail) });
  console.log((ok ? '  ✓ ' : '  ✗ ') + name + (!ok && detail != null ? ' — ' + detail : ''));
}
async function run(name, fn) {
  step = name;
  console.log('\n[' + name + ']');
  try { await fn(); } catch (error) {
    check('步骤执行完成', false, String(error && error.message ? error.message : error).split('\n')[0]);
    try {
      const slug = name.replace(/[^\u4e00-\u9fffA-Za-z0-9]+/g, '-');
      await page.screenshot({ path: path.join(ARTIFACTS, 'rules-fail-' + slug + '.png') });
    } catch {}
  }
}

const waitFor = (target, selector, timeout = 8000) => target.waitForSelector(selector, { state: 'visible', timeout });
const waitToast = (target, text, timeout = 8000) => target.waitForFunction((t) => document.getElementById('toast').textContent.includes(t), text, { timeout });
const paraTexts = (target) => target.$$eval('.review-text', (els) => els.map((el) => el.textContent));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const cardOf = (target, annotationId) => target.locator('.review-card[data-annotation-id="' + annotationId + '"]');
const shot = (name) => path.join(ARTIFACTS, 'rules-' + name + '.png');
const rulesButton = (target) => target.locator('.paper-tools [data-action="dock"][data-value="rules"]');

async function launch() {
  const app = await electron.launch({ executablePath: ELECTRON, args: trialArgs({ root: ROOT, profile: PROFILE, fallback: FALLBACK }), cwd: ROOT, env: trialEnv(process.env, FALLBACK), timeout: 90000 });
  const target = await app.firstWindow();
  target.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  target.on('pageerror', (error) => consoleErrors.push(String(error)));
  await target.waitForSelector('.topbar', { timeout: 30000 });
  check('隔离生效：数据库与标记在隔离目录里，兜底目录里没有数据库', fs.existsSync(path.join(PROFILE, 'writing.sqlite')) && fs.existsSync(path.join(PROFILE, MARKER_FILE)) && !fs.existsSync(path.join(FALLBACK, 'writing.sqlite')));
  // 本地桩：让应用认为模型已配置，并把每次模型请求（任务 + 输入）记在主进程里；不联网、不读凭据。
  await app.evaluate(({ ipcMain }) => {
    globalThis.__rulesRequests = [];
    ipcMain.removeHandler('model:status');
    ipcMain.handle('model:status', () => ({ ok: true, value: { mode: 'live', lines: {} } }));
    ipcMain.removeHandler('model:generate');
    ipcMain.handle('model:generate', async (_event, _requestId, task, input) => {
      globalThis.__rulesRequests.push({ task, input });
      if (task === 'rule-complete') return { ok: true, value: '，只写动作。' };
      if (task === 'rule-polish') {
        const replies = {
          '对白不要解释情绪': { kind: 'suggestion', explanation: '把对白里的情绪解释改成可观察的表达。', rule: '对白不解释情绪。' },
          '类似‘雾是从海上来的，但最先消失的是街灯’的语气不要写': { kind: 'suggestion', explanation: '前句交代雾的来处，没有建立街灯消失先后的预期；后句借转折突换焦点。', rule: '转折只用于反转已有铺垫的预期；仅切换叙述焦点时，补足承接或分句顺写。' },
          '保留自然转折：街灯本该撑到天亮，但海雾一上岸，光就灭了。': { kind: 'suggestion', explanation: '前句建立街灯会亮到天亮的预期，后句明确推翻，转折有铺垫。', rule: '保留有铺垫的转折；后句确实推翻前句建立的预期时，可以使用「但」。' },
          '这种调子别写': { kind: 'clarification', question: '你想避开的是叙述突然换焦点，还是语气太冷？' },
        };
        const reply = globalThis.__invalidPolish ? { kind: 'suggestion', explanation: '缺少规则' } : replies[input.text];
        return { ok: true, value: JSON.stringify(reply ?? {}) };
      }
      if (task === 'revise') {
        const para = input?.target?.[0];
        const ann = input?.annotation ?? {};
        const rule = input?.writingRules?.[0] ?? '（没有规则）';
        const change = para ? { paraId: para.id, kind: 'primary', before: para.text, after: para.text + '（本地桩给出的修订）', reason: `批注 ${ann.id}（${ann.type}）说明「${ann.note}」；按写作规则「${rule}」修订` } : null;
        return { ok: true, value: JSON.stringify({ changes: change ? [change] : [], impact: { primary: change ? [change.paraId] : [], collateral: [], summary: change ? `主改 1 段（${change.paraId}）` : '无改动' }, cannotSatisfy: change ? null : '本地桩没有可改的段落', needsWiderScope: false }) };
      }
      return { ok: true, value: '本地桩返回的续写段落。' };
    });
  });
  await target.reload();
  await target.waitForSelector('.topbar', { timeout: 30000 });
  return { app, page: target };
}

const requests = (app) => app.evaluate(() => globalThis.__rulesRequests ?? []);
async function waitRequests(app, count, timeout = 8000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const list = await requests(app);
    if (list.length >= count) return list;
    if (Date.now() > deadline) throw new Error('模型请求没有在预期时间内发出');
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}
async function exportBody() {
  const target = path.join(WORK, 'snapshot-' + results.length + '.json');
  await first.app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, target);
  await page.click('.export-button');
  await waitFor(page, 'dialog[open] [data-action="download"][data-value="json"]');
  await page.click('dialog[open] [data-action="download"][data-value="json"]');
  await waitToast(page, '导出已完成');
  return JSON.parse(fs.readFileSync(target, 'utf8'));
}

first = await launch();
page = first.page;
let original = [];
await importDesktopFixture(first.app, page, WORK);

await run('打开写作规则（默认收起）并手写保存第一条', async () => {
  check('启动后看到章节正文', (await page.locator('#manuscript').inputValue()).includes('雾是从海上来的'));
  check('写作规则面板默认收起', (await page.locator('#tool-dock').count()) === 0);
  check('写作台工具条里有「写作规则」入口', (await rulesButton(page).count()) === 1);
  await rulesButton(page).click();
  await waitFor(page, '#tool-dock[data-dock="rules"]');
  check('面板标题是写作规则', (await page.textContent('#tool-dock .dock-bar h2')).includes('写作规则'));
  const geo = await page.evaluate(() => {
    const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
    const dock = document.querySelector('#tool-dock[data-dock="rules"]');
    const main = document.querySelector('.main-scroll');
    const clip = (a, b) => ({ left: Math.max(a.left, b.left), right: Math.min(a.right, b.right), top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) });
    const paperVisible = clip(clip(rect(document.querySelector('.paper')), rect(document.querySelector('.editor-pane'))), rect(main));
    const hit = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
    return { covered: hit(rect(dock), paperVisible), overflow: main.scrollWidth - main.clientWidth, background: getComputedStyle(dock).backgroundColor };
  });
  check('规则面板不压正文区', geo.covered === false);
  check('正文区没有横向滚动', geo.overflow <= 1);
  check('规则面板不透明', !/rgba\(/.test(geo.background), geo.background);
  check('这部作品还没有规则', (await page.textContent('.rules-dock')).includes('这部作品还没有规则'));
  await page.fill('#rule-draft', '对话里不要写心理活动');
  await page.click('[data-action="rule-save"]');
  await waitFor(page, '.rules-card');
  check('规则保存成卡片并默认启用', (await page.locator('.rules-card').count()) === 1 && (await page.textContent('.rules-card .rules-text')) === '对话里不要写心理活动' && (await page.getAttribute('.rules-card [data-action="rule-toggle"]', 'aria-pressed')) === 'true');
  check('保存后草稿清空', (await page.inputValue('#rule-draft')) === '');
  await page.screenshot({ path: shot('01-open-saved') });
});

await run('自动补全：停笔后给一条候选，可插入；过期候选作废；输入法组合期间不触发；可关闭', async () => {
  await page.selectOption('#rules-provider', 'fake');
  await waitToast(page, '已切换规则模型');
  await page.fill('#rule-draft', '对话里不写心理活动');
  await waitFor(page, '#rules-candidate');
  const candidate = await page.textContent('#rules-candidate-text');
  check('停笔后给出一条补全候选', candidate.length > 0 && !candidate.includes('对话里不写心理活动'), candidate);
  check('候选不抢焦点', await page.evaluate(() => document.activeElement?.id === 'rule-draft'));
  check('候选没有改动草稿', (await page.inputValue('#rule-draft')) === '对话里不写心理活动');
  await page.screenshot({ path: shot('02-candidate') });
  await page.type('#rule-draft', '，只写动作');
  check('草稿一变，旧候选立刻作废', await page.locator('#rules-candidate').isHidden());
  await waitFor(page, '#rules-candidate');
  await page.click('[data-action="rule-insert"]');
  const after = await page.inputValue('#rule-draft');
  check('插入只追加，不覆盖已输入内容', after.startsWith('对话里不写心理活动，只写动作') && after.length > '对话里不写心理活动，只写动作'.length, after);
  check('插入后候选收起、焦点仍在草稿', (await page.locator('#rules-candidate').isHidden()) && (await page.evaluate(() => document.activeElement?.id === 'rule-draft')));
  await page.fill('#rule-draft', '');
  await page.evaluate(() => {
    const area = document.getElementById('rule-draft');
    area.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    area.value = 'ni hao';
    area.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
  });
  await page.waitForTimeout(SUGGEST_WAIT);
  check('输入法组合期间不给候选', await page.locator('#rules-candidate').isHidden());
  await page.evaluate(() => {
    const area = document.getElementById('rule-draft');
    area.value = '你好';
    area.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '你好' }));
  });
  await waitFor(page, '#rules-candidate');
  check('组合结束后才给候选', (await page.textContent('#rules-candidate-text')).length > 0);
  await page.uncheck('#rules-auto');
  await page.fill('#rule-draft', '对白不超过三句');
  await page.waitForTimeout(SUGGEST_WAIT);
  check('关掉自动建议后不再给候选', await page.locator('#rules-candidate').isHidden());
  await page.check('#rules-auto');
  await page.fill('#rule-draft', '');
});

await run('整条润色：解释与规则分开，可采纳或忽略，确认保存后才生效', async () => {
  await page.fill('#rule-draft', '对白里不要写心理活动');
  await waitFor(page, '#rules-candidate');
  await page.click('[data-action="rule-dismiss"]');
  await page.click('[data-action="rule-polish"]');
  await waitFor(page, '.rules-polish');
  const cols = await page.locator('.rules-polish-col').allTextContents();
  check('离线润色分开显示说明与规则', cols.length === 2 && cols[0].includes('模型的理解') && cols[0].includes('不判断反例') && cols[1].includes('可执行规则') && cols[1].includes('对白里不写心理活动'), cols.join(' | '));
  check('润色结果不自行生效', (await page.inputValue('#rule-draft')) === '对白里不要写心理活动' && (await page.locator('.rules-card').count()) === 1);
  await page.screenshot({ path: shot('03-polish') });
  await page.click('[data-action="rule-polish-ignore"]');
  check('忽略后对照收起、草稿不变', (await page.locator('.rules-polish').count()) === 0 && (await page.inputValue('#rule-draft')) === '对白里不要写心理活动');
  await page.click('[data-action="rule-polish"]');
  await waitFor(page, '.rules-polish');
  await page.click('[data-action="rule-polish-adopt"]');
  check('采纳后只写进草稿，仍未保存', (await page.inputValue('#rule-draft')) === '对白里不写心理活动。' && (await page.locator('.rules-card').count()) === 1);
  await page.click('[data-action="rule-save"]');
  await waitFor(page, '.rules-card >> nth=1');
  check('确认保存后才成为规则', (await page.locator('.rules-card').count()) === 2 && (await page.textContent('.rules-card >> nth=1 >> .rules-text')) === '对白里不写心理活动。');
});

await run('未保存的草稿不进提示；保存并启用的规则进入续写请求', async () => {
  await page.click('.rules-card >> nth=1 >> [data-action="rule-toggle"]');
  await waitToast(page, '规则已停用');
  await page.fill('#rule-draft', '这句草稿没有保存，不应出现在任何提示里');
  const body = await page.locator('#manuscript').inputValue();
  await page.click('[data-action="continue"]');
  await waitFor(page, 'dialog[open]');
  check('首次 AI 操作先征求同意', (await page.textContent('dialog[open]')).includes('允许发送创作资料'));
  await page.click('dialog[open] button[type="submit"]');
  const list = await waitRequests(first.app, 1);
  const draft = list.find((item) => item.task === 'draft');
  check('续写请求已发出并被本地桩记录', Boolean(draft));
  check('续写请求带着已保存且启用的规则', same(draft.input.writingRules, ['对话里不要写心理活动']), JSON.stringify(draft.input.writingRules));
  check('未保存的草稿没有进提示', !JSON.stringify(draft.input).includes('这句草稿没有保存'));
  check('已停用的规则没有进提示', !JSON.stringify(draft.input).includes('对白里不写心理活动'));
  await waitFor(page, '.candidate-preview');
  const snapshot = await exportBody();
  check('续写只进暂存区，正文未变', snapshot.chapters[0].body === body);
  check('导出的作品带着规则', Array.isArray(snapshot.rules?.items) && snapshot.rules.items.length === 2 && snapshot.rules.items[0].text === '对话里不要写心理活动');
  await page.screenshot({ path: shot('04-continuation') });
  await page.click('[data-action="return-draft"]');
  await waitFor(page, 'dialog[open]');
  await page.click('dialog[open] button[type="submit"]');
  await waitToast(page, '待审稿已退回');
});

await run('保存并启用的规则进入段落修订请求', async () => {
  await page.click('[data-action="review-toggle"]');
  await waitFor(page, '.review-paragraphs .review-para');
  original = await paraTexts(page);
  await page.click('.review-para >> nth=1');
  await waitFor(page, '.review-bar');
  await page.click('[data-action="review-annotate"]');
  await waitFor(page, '#review-ann-form');
  await page.selectOption('#review-type', 'style');
  await page.fill('#review-note', '这里的心理活动太直白');
  await page.click('#review-ann-form button[type="submit"]');
  await waitToast(page, '批注已保存');
  const annotationId = (await page.textContent('#toast')).replace('批注已保存：', '').trim();
  await rulesButton(page).click();
  await waitFor(page, '#tool-dock[data-dock="rules"]');
  await page.fill('#rule-draft', '另一句没保存的草稿');
  await page.click('.review-para >> nth=1 >> .review-count');
  await waitFor(page, '#tool-dock[data-dock="review"]');
  await cardOf(page, annotationId).locator('[data-action="review-generate"]').click();
  await waitFor(page, '.review-proposals .review-proposal');
  const list = await waitRequests(first.app, 2);
  const revise = list.find((item) => item.task === 'revise');
  check('修订请求已发出并被本地桩记录', Boolean(revise));
  check('修订请求带着已保存且启用的规则', same(revise.input.writingRules, ['对话里不要写心理活动']), JSON.stringify(revise.input.writingRules));
  check('未保存的草稿没有进修订提示', !JSON.stringify(revise.input).includes('另一句没保存的草稿'));
  check('提案进入待审区，正文未变', same(await paraTexts(page), original));
  await page.screenshot({ path: shot('05-revision') });
  await page.click('[data-action="review-toggle"]');
  await waitFor(page, '#manuscript');
});

await run('作品之间互相隔离', async () => {
  await page.click('[data-action="switcher"]');
  await waitFor(page, 'dialog[open]');
  await page.click('dialog[open] [data-action="new-project"]');
  await waitFor(page, 'dialog[open] input[name="title"]');
  await page.fill('dialog[open] input[name="title"]', '第二部作品');
  await page.click('dialog[open] button[type="submit"]');
  await waitToast(page, '作品已创建');
  await page.click('.nav [data-action="navigate"][data-value="write"]');
  await page.click('[data-action="add-chapter"]');
  await waitFor(page, 'dialog[open] input[name="title"]');
  await page.fill('dialog[open] input[name="title"]', '第一章');
  await page.click('dialog[open] button[type="submit"]');
  await waitToast(page, '章节已创建');
  await rulesButton(page).click();
  await waitFor(page, '#tool-dock[data-dock="rules"]');
  check('新作品里没有首部验收作品的规则', (await page.locator('.rules-card').count()) === 0 && (await page.textContent('.rules-dock')).includes('这部作品还没有规则'));
  await page.fill('#rule-draft', '第二部：每段只推进一个动作');
  await page.click('[data-action="rule-save"]');
  await waitFor(page, '.rules-card');
  check('新作品可以写自己的规则', (await page.textContent('.rules-card .rules-text')) === '第二部：每段只推进一个动作');
  await page.screenshot({ path: shot('06-isolated') });
  await page.click('[data-action="switcher"]');
  await waitFor(page, 'dialog[open]');
  await page.click('dialog[open] [data-action="pick-project"][data-value="' + desktopFixtureId + '"]');
  await waitFor(page, '.chapter-nav');
  await rulesButton(page).click();
  await waitFor(page, '#tool-dock[data-dock="rules"]');
  const texts = await page.locator('.rules-card .rules-text').allTextContents();
  check('切回首部验收作品，规则原样还在、没有串到新作品', same(texts, ['对话里不要写心理活动', '对白里不写心理活动。']), texts.join(' | '));
});

await run('纸间模型线路：补全与整条润色经真实 provider 进入本地 IPC 桩', async () => {
  await page.selectOption('#rules-provider', 'zhijian');
  await page.fill('#rule-draft', '对白不要解释情绪');
  await waitFor(page, '#rules-candidate');
  const completion = (await requests(first.app)).find((entry) => entry.task === 'rule-complete');
  check('补全发送草稿，候选显示桩返回文本', completion?.input?.draft === '对白不要解释情绪' && (await page.textContent('#rules-candidate-text')) === '，只写动作。');
  await page.click('[data-action="rule-polish"]');
  await waitFor(page, '.rules-polish');
  const polish = (await requests(first.app)).find((entry) => entry.task === 'rule-polish');
  check('润色发送整条草稿，建议显示桩返回文本', polish?.input?.text === '对白不要解释情绪' && (await page.textContent('.rules-polish-col:nth-child(2) p')) === '对白不解释情绪。');
});

await run('结构化润色：硬拐、自然转折、歧义与畸形响应（本地桩）', async () => {
  await page.uncheck('#rules-auto');
  const box = page.locator('#rule-draft');
  const result = page.locator('.rules-polish');
  const adopt = page.locator('[data-action="rule-polish-adopt"]');
  const polish = page.locator('[data-action="rule-polish"]');
  const ask = async (text) => {
    await box.fill(text);
    await polish.click();
    await result.waitFor();
    const sent = (await requests(first.app)).filter((item) => item.task === 'rule-polish').at(-1);
    check('润色将草稿原样交给纸间线路', same(sent?.input, { text }));
  };
  const before = await page.locator('.rules-card .rules-text').allTextContents();
  const hard = '类似‘雾是从海上来的，但最先消失的是街灯’的语气不要写';
  await ask(hard);
  const columns = result.locator('.rules-polish-col p');
  check('硬拐：原因和可执行规则分别显示，原草稿不变', (await columns.nth(0).textContent()).includes('突换焦点') && (await columns.nth(1).textContent()).includes('补足承接或分句顺写') && await box.inputValue() === hard);
  const rule = await columns.nth(1).textContent();
  await adopt.click();
  check('采纳仅复制规则，不复制解释或保存', await box.inputValue() === rule && same(await page.locator('.rules-card .rules-text').allTextContents(), before));
  const snapshot = await exportBody();
  check('采纳后的作品导出仍只有已保存规则', same(snapshot.rules.items.map(({ text }) => text), before));

  await ask('保留自然转折：街灯本该撑到天亮，但海雾一上岸，光就灭了。');
  check('正例：展示保留有铺垫的转折，不变成禁词规则', (await columns.nth(0).textContent()).includes('明确推翻') && (await columns.nth(1).textContent()).includes('可以使用「但」'));
  await box.fill('这种调子别写');
  check('编辑草稿立即使旧建议失效', await result.isHidden() && await adopt.count() === 0);
  await ask('这种调子别写');
  check('歧义：只展示一句具体追问，无采纳，草稿和已保存规则不变', await columns.count() === 1 && (await result.innerText()).includes('想确认一点') && await columns.textContent() === '你想避开的是叙述突然换焦点，还是语气太冷？' && await adopt.count() === 0 && await box.inputValue() === '这种调子别写' && same(await page.locator('.rules-card .rules-text').allTextContents(), before));

  await ask(hard);
  await first.app.evaluate(() => { globalThis.__invalidPolish = true; });
  await polish.click();
  await page.waitForFunction(() => document.getElementById('rules-hint').textContent.includes('润色失败'));
  check('重试收到畸形响应时，不留旧建议、不改草稿或已保存规则', await result.isHidden() && await adopt.count() === 0 && await box.inputValue() === hard && same(await page.locator('.rules-card .rules-text').allTextContents(), before));
});

await run('重启后规则与启停状态仍在', async () => {
  await first.app.close();
  await new Promise((resolve) => setTimeout(resolve, 1500));
  first = await launch();
  page = first.page;
  await rulesButton(page).click();
  await waitFor(page, '#tool-dock[data-dock="rules"]');
  const texts = await page.locator('.rules-card .rules-text').allTextContents();
  const states = await page.locator('.rules-card [data-action="rule-toggle"]').evaluateAll((els) => els.map((el) => el.getAttribute('aria-pressed')));
  check('重启后规则仍在', same(texts, ['对话里不要写心理活动', '对白里不写心理活动。']), texts.join(' | '));
  check('重启后启停状态仍在', same(states, ['true', 'false']), states.join(' | '));
  await page.screenshot({ path: shot('07-restart') });
  await first.app.close();
});

step = '控制台';
check('运行期间没有控制台报错', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

const failed = results.filter((item) => !item.ok);
fs.writeFileSync(path.join(ARTIFACTS, 'rules-e2e-report.json'), JSON.stringify({ finishedAt: new Date().toISOString(), total: results.length, passed: results.length - failed.length, failed: failed.length, consoleErrors, results }, null, 2), 'utf8');
console.log('\n==== ' + (results.length - failed.length) + '/' + results.length + ' 通过，失败 ' + failed.length + ' ====');
process.exit(failed.length ? 1 : 0);
