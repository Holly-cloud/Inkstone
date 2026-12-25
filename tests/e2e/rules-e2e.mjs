// 写作规则端到端：在真实运行的应用里走一遍（双重隔离：工作区内假 profile + 试用标记）
// 打开写作规则（默认收起）→ 手写保存 → 停笔后自动补全可插入、过期候选作废、输入法组合期间不触发、关掉自动建议后不再给
// → 整条润色可对照、采纳与忽略、确认保存后才生效 → 未保存的草稿不进提示
// → 保存并启用的规则进入续写与段落修订请求 → 作品隔离 → 重启持久化。
// 模型边界：界面上的补全与润色用离线假实现；要看「请求里带了什么」时，
// 在主进程里把 model:status / model:generate 换成只记录、不联网的本地桩（不读凭据、不发网络、不碰真实数据目录）。
import { readBody, waitBody, bodyMatches, bodyIncludes, bodyEndsWith } from './helpers/body-view.mjs';
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { MARKER_FILE, trialArgs, trialEnv } from '../../src/desktop/trial/paths.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopFixtureId, importDesktopFixture, openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ELECTRON = (await import('electron')).default;
// 双重隔离：兜底目录与隔离目录都建在工作区里，并带试用标记；启动前保护会把应用数据切到 PROFILE。
const { dir: BASE, cleanup } = trialTemp(ROOT, 'trial-rules-e2e-');
const WORK = path.join(BASE, 'files');
fs.mkdirSync(WORK);
const PROFILE = path.join(BASE, 'profile');
const FALLBACK = path.join(BASE, 'fallback');
const artifactsRoot = path.join(ROOT, 'tests', 'artifacts');
fs.mkdirSync(artifactsRoot, { recursive: true });
const ARTIFACTS = fs.mkdtempSync(path.join(artifactsRoot, 'rules-e2e-'));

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
const rulesButton = (target) => target.locator('[data-action="rules-open"]');

async function launch(title) {
  const app = await electron.launch({ executablePath: ELECTRON, args: [...trialArgs({ root: ROOT, profile: PROFILE, fallback: FALLBACK }), '--inkstone-test-transports'], cwd: ROOT, env: trialEnv(process.env, FALLBACK), timeout: 90000 });
  const target = await app.firstWindow();
  target.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  target.on('pageerror', (error) => consoleErrors.push(String(error)));
  await target.waitForSelector('.home', { timeout: 30000 });
  check('隔离生效：数据库与标记在隔离目录里，兜底目录里没有数据库', fs.existsSync(path.join(PROFILE, 'writing.sqlite')) && fs.existsSync(path.join(PROFILE, MARKER_FILE)) && !fs.existsSync(path.join(FALLBACK, 'writing.sqlite')));
  // 本地桩：让应用认为模型已配置，并把每次模型请求（任务 + 输入）记在主进程里；不联网、不读凭据。
  await app.evaluate(({ ipcMain }) => {
    globalThis.__rulesRequests = [];
    globalThis.__polishDelay = 0;
    ipcMain.removeHandler('model:status');
    ipcMain.handle('model:status', () => ({ ok: true, value: { mode: 'live', lines: {} } }));
    ipcMain.removeHandler('model:generate');
    ipcMain.handle('model:generate', async (_event, _requestId, task, input) => {
      globalThis.__rulesRequests.push({ task, input });
      if (task === 'rule-complete') return { ok: true, value: input.draft.length === 599 ? '然后只描写一个动作' : '，只写动作。' };
      if (task === 'rule-polish') {
        if (globalThis.__polishDelay) await new Promise((resolve) => setTimeout(resolve, globalThis.__polishDelay));
        const replies = {
          '对白不要解释情绪': { kind: 'suggestion', explanation: '把对白里的情绪解释改成可观察的表达。', rule: '对白不解释情绪。' },
          '类似‘雾是从海上来的，但最先消失的是街灯’的语气不要写': { kind: 'suggestion', explanation: '前句交代雾的来处，没有建立街灯消失先后的预期；后句借转折突换焦点。', rule: '转折只用于反转已有铺垫的预期；仅切换叙述焦点时，补足承接或分句顺写。' },
          '保留自然转折：街灯本该撑到天亮，但海雾一上岸，光就灭了。': { kind: 'suggestion', explanation: '前句建立街灯会亮到天亮的预期，后句明确推翻，转折有铺垫。', rule: '保留有铺垫的转折；后句确实推翻前句建立的预期时，可以使用「但」。' },
          '这种调子别写': { kind: 'clarification', question: '你想避开的是叙述突然换焦点，还是语气太冷？' },
        };
        if (input.text === '请选择合法建议') return { ok: true, value: JSON.stringify({ kind: 'suggestion', explanation: '合法上限。', rule: '字'.repeat(598) + '建议' }) };
        if (globalThis.__allowExactRule && input.text.length === 600) return { ok: true, value: JSON.stringify({ kind: 'suggestion', explanation: '可以保留本版。', rule: '简洁建议。' }) };
        const reply = globalThis.__invalidPolish ? { kind: 'suggestion', explanation: '缺少规则' } : replies[input.text] ?? { kind: 'suggestion', explanation: '保留作者明确写出的约束。', rule: input.text + '。' };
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
  await openHomeProject(target, title);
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
  await waitFor(page, '#dialog[open] [data-action="download"][data-value="json"]');
  await page.click('#dialog[open] [data-action="download"][data-value="json"]');
  await waitToast(page, '导出已完成');
  return JSON.parse(fs.readFileSync(target, 'utf8'));
}

seedDesktopFixture(PROFILE);
first = await launch('雾港来信');
page = first.page;
let original = [];
await importDesktopFixture(first.app, page, WORK);

const action = (name) => page.locator('[data-action="' + name + '"]');
const box = () => page.locator('#rule-draft');
const rules = () => page.locator('#rules-dialog');
const cards = () => rules().locator('.rules-card');
const savedTexts = () => cards().locator('.rules-text').allTextContents();
const hard = '类似‘雾是从海上来的，但最先消失的是街灯’的语气不要写';
const natural = '保留自然转折：街灯本该撑到天亮，但海雾一上岸，光就灭了。';
const originalRule = '对白不解释情绪，并通过动作、停顿和没有说出口的那半句话让读者感到变化。'.repeat(5);
const asideRule = '每一小段只推进一个动作';
const exactRule = '字'.repeat(599) + '尾';
const exactSuggestion = '字'.repeat(598) + '建议';
const openRulesGroup = async () => {
  if ((await page.locator('.wb').getAttribute('data-wb-mode')) !== 'prep') {
    await page.locator('[data-action="wb-prep-open"]').click();
    await page.waitForFunction(() => document.querySelector('.wb')?.dataset.wbMode === 'prep');
  }
  if (!(await page.locator('.wb-group[data-wb-group="rules"]').evaluate((node) => node.classList.contains('is-open')))) await page.locator('.wb-group-head[data-value="rules"]').click();
};
const reopen = async () => {
  await openRulesGroup();
  await rulesButton(page).click();
  await rules().waitFor();
};
const close = async () => { await action('rules-close').click(); await rules().waitFor({ state: 'hidden' }); };
const begin = async (text) => { await action('rule-new').click(); await box().fill(text); };
const options = () => page.locator('.rules-options summary');
const saveButton = () => action('rule-save');
const sent = async () => (await requests(first.app)).filter((entry) => entry.task === 'rule-polish');
const send = async (text) => {
  await box().fill(text);
  await action('rule-polish').click();
  await waitFor(page, '.rules-polish');
  check('既有纸间线路收到这版草稿', same((await sent()).at(-1)?.input, { text }));
};
const bypassClick = () => page.evaluate(() => document.querySelector('[data-action="rule-save"]').dispatchEvent(new MouseEvent('click', { bubbles: true })));
const dimensions = () => page.evaluate(() => ['.wb-prep', '.wb-body-stage', '.main-scroll'].map((selector) => {
  const element = document.querySelector(selector);
  const rect = element.getBoundingClientRect();
  return [rect.x, rect.y, rect.width, rect.height, element.scrollTop];
}));

await run('规则册布局与新建保存门槛', async () => {
  await first.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await page.waitForFunction(() => window.innerWidth === 1440);
  check('导入后先显示写作准备', await page.locator('.wb-prep').isVisible());
  check('规则册默认关闭', await rules().isHidden());
  await openRulesGroup();
  const before = await dimensions();
  await reopen();
  check('宽屏打开不挤压正文、目录或滚动位置', same(before, await dimensions()));
  check('先浏览，未打开编辑器', await box().count() === 0);
  check('规则册明显宽于旧窄栏', (await rules().boundingBox()).width > 800);
  await page.keyboard.press('Escape');
  await rules().waitFor({ state: 'hidden' });
  check('Escape 关闭并复原焦点与布局', same(before, await dimensions()) && await rulesButton(page).evaluate((el) => el === document.activeElement));
  await reopen();
  await begin(originalRule);
  check('新草稿不经过 AI 理解也能直接保存', await saveButton().isEnabled());
  await saveButton().click();
  check('直接保存原文，回到浏览模式并完整呈现', same(await savedTexts(), [originalRule]) && await box().count() === 0);
  await begin(asideRule);
  await options().click();
  await page.uncheck('#rules-auto');
  await send(asideRule);
  check('AI 理解仍是可选辅助，不自动保存', await box().inputValue() === asideRule && (await saveButton().innerText()) === '保留原文并保存');
  await action('rule-polish-adopt').click();
  check('同一响应建议采用后只进草稿，仍须保存', await box().inputValue() === asideRule + '。' && await saveButton().isEnabled());
  await saveButton().click();
  check('两条规则完整可浏览', same(await savedTexts(), [originalRule, asideRule + '。']));
  await begin('待删除规则');
  await saveButton().click();
  await cards().last().locator('[data-action="rule-edit"]').click();
  await box().fill('待删除规则·改');
  check('编辑规则可直接手写保存', await saveButton().isEnabled());
  await saveButton().click();
  check('手改内容已保存', same(await savedTexts(), [originalRule, asideRule + '。', '待删除规则·改']));
  await cards().last().locator('[data-action="rule-delete-ask"]').click();
  await action('rule-delete-cancel').click();
  check('取消删除保留规则', same(await savedTexts(), [originalRule, asideRule + '。', '待删除规则·改']));
  await cards().last().locator('[data-action="rule-delete-ask"]').click();
  await action('rule-delete-confirm').click();
  check('确认删除后规则移除并回到两条', same(await savedTexts(), [originalRule, asideRule + '。']));
  const saved = await cards().locator('.rules-text').first().evaluate((el) => ({ scroll: el.scrollHeight, height: el.clientHeight, whiteSpace: getComputedStyle(el).whiteSpace, overflow: getComputedStyle(el).overflow }));
  check('长规则换行，无折叠和裁切', saved.scroll === saved.height && saved.whiteSpace === 'pre-wrap' && saved.overflow === 'visible');
  await page.screenshot({ path: shot('01-browse') });
  await close();
});

await run('编辑：等待、歧义、失败、改回同文与采用后变更', async () => {
  await reopen();
  await cards().first().locator('[data-action="rule-edit"]').click();
  check('已有规则能手动编辑；未修改也不会被重新写入', await box().inputValue() === originalRule && await saveButton().isDisabled());
  await box().fill(hard);
  check('修改已有规则无需 AI 理解即可保存', await saveButton().isEnabled() && await box().inputValue() === hard);
  await first.app.evaluate(() => { globalThis.__polishDelay = 800; });
  await action('rule-polish').click();
  check('等待助手响应时保存暂不可用', await saveButton().isDisabled());
  await box().fill(hard + '（补充）');
  await box().fill(hard);
  await page.waitForFunction(() => document.getElementById('rules-hint').textContent.includes('草稿已变化'));
  check('改回同文也不采用晚到的旧响应，手写仍可保存', await saveButton().isEnabled() && await page.locator('.rules-polish').count() === 0);
  await first.app.evaluate(() => { globalThis.__polishDelay = 0; });
  await send(hard);
  check('反例解释与建议分开显示', (await page.locator('.rules-polish-col').first().innerText()).includes('突换焦点') && (await page.locator('.rules-polish-col').last().innerText()).includes('分句顺写'));
  await page.screenshot({ path: shot('02-understood') });
  await action('rule-polish-adopt').click();
  const adopted = await box().inputValue();
  check('采用该次响应的建议后草稿更新并可保存', adopted.includes('分句顺写') && await saveButton().isEnabled());
  await box().fill(adopted + '再改一处');
  await box().fill(adopted);
  check('采纳后手改再改回不会沿用旧建议，手写仍可保存', await saveButton().isEnabled() && await page.locator('.rules-polish').count() === 0);
  await send(natural);
  check('自然转折没有被禁用', (await page.locator('.rules-polish').innerText()).includes('可以使用「但」'));
  await send('这种调子别写');
  check('助手追问时只有问题，无采用，手写仍可保存', (await page.locator('.rules-polish').innerText()).includes('想确认一点') && await action('rule-polish-adopt').count() === 0 && await saveButton().isEnabled());
  await page.screenshot({ path: shot('03-clarification') });
  await send('编辑后的明确规则');
  await first.app.evaluate(() => { globalThis.__invalidPolish = true; });
  await action('rule-polish').click();
  await page.waitForFunction(() => document.getElementById('rules-hint').textContent.includes('助手未能理解'));
  check('畸形响应不覆盖草稿，手写仍可直接保存', await saveButton().isEnabled() && await box().inputValue() === '编辑后的明确规则');
  await first.app.evaluate(() => { globalThis.__invalidPolish = false; });
  await send('编辑后的明确规则');
  await saveButton().click();
  check('显式保存才更新原有规则，没有多建一条', same(await savedTexts(), ['编辑后的明确规则', asideRule + '。']));
  await cards().last().locator('[data-action="rule-toggle"]').click();
  check('停用无需重新理解', (await cards().last().locator('[data-action="rule-toggle"]').getAttribute('aria-pressed')) === 'false');
  await close();
});

await run('长度边界：补全 599 + 9、超长编辑与建议、原文与建议等长落盘', async () => {
  await reopen();
  await begin('字'.repeat(599));
  await options().click();
  await page.selectOption('#rules-provider', 'zhijian');
  await page.check('#rules-auto');
  await box().fill('甲'.repeat(599));
  await page.waitForFunction(() => document.querySelector('#rules-hint').textContent.includes('补全会超过 600 字'));
  const completed = (await requests(first.app)).filter((item) => item.task === 'rule-complete').at(-1);
  check('599 + 9 的补全被拦截，原稿未被截断或追加', completed?.input.draft.length === 599 && (await box().inputValue()) === '甲'.repeat(599) && await page.locator('#rules-candidate').isHidden());
  await page.uncheck('#rules-auto');
  await action('rule-cancel').click();
  await cards().first().locator('[data-action="rule-edit"]').click();
  const count = (await sent()).length;
  await box().fill('字'.repeat(608));
  await page.evaluate(() => document.querySelector('[data-action="rule-polish"]').dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await bypassClick();
  check('608 字编辑完整留在草稿，有明确提示且未发送、超出上限不可保存', (await box().inputValue()).length === 608 && (await page.locator('#rules-hint').innerText()).includes('超过 600 字') && await action('rule-polish').isDisabled() && await saveButton().isDisabled() && (await sent()).length === count);
  await box().fill(exactRule);
  await action('rule-polish').click();
  await page.waitForFunction(() => document.querySelector('#rules-hint').textContent.includes('助手建议超过 600 字'));
  check('601 字建议被拒，合法原稿仍可直接手写保存', await box().inputValue() === exactRule && await saveButton().isEnabled() && await action('rule-polish-adopt').count() === 0);
  await first.app.evaluate(() => { globalThis.__allowExactRule = true; });
  await send(exactRule);
  await saveButton().click();
  check('保留原文：恰好 600 字与 IPC 发送内容逐字相同', (await savedTexts())[0] === (await sent()).at(-1).input.text);
  await cards().last().locator('[data-action="rule-edit"]').click();
  await send('请选择合法建议');
  await action('rule-polish-adopt').click();
  await saveButton().click();
  check('采用建议：恰好 600 字全部保存且仍停用', (await savedTexts())[1] === exactSuggestion && await cards().last().locator('[data-action="rule-toggle"]').getAttribute('aria-pressed') === 'false');
  await close();
});

await run('窄窗口、已保存规则接线与重启持久化', async () => {
  await first.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1040, 720));
  await page.waitForFunction(() => window.innerWidth === 1040 && window.innerHeight === 720);
  await page.waitForTimeout(420);
  const before = await dimensions();
  await reopen();
  const opened = await dimensions();
  check('窄窗口打开不改变正文与目录布局', same(before, opened), JSON.stringify({ before, opened }));
  check('窄窗口规则册完整处于窗口内，无横向滚动', await rules().evaluate((el) => { const rect = el.getBoundingClientRect(); const scroll = el.querySelector('.rules-scroll'); return rect.left >= 0 && rect.right <= innerWidth && scroll.scrollWidth === scroll.clientWidth; }));
  await close();
  check('窄窗口关闭不改变正文与目录布局', same(before, await dimensions()));
  await page.locator('.nav [data-value="workbench"]').click();
  const body = await readBody(page);
  await action('wb-console-toggle').click();
  await page.locator('.ai-control').waitFor();
  await action('continue').click();
  await bodyMatches(page, body + '\n\n本地桩返回的续写段落。');
  const draft = (await requests(first.app)).find((entry) => entry.task === 'draft');
  check('续写只收到已保存且启用的规则', same(draft?.input?.writingRules, [exactRule]));
  check('续写自动写入正文且无待审稿入口', (await page.locator('.candidate-preview, [data-action="approve-chapter"], [data-action="tweak-draft"], [data-action="return-draft"]').count()) === 0);
  const snapshot = await exportBody();
  check('自动应用的续写进正文；作品导出含已保存规则', snapshot.chapters[0].body === body + '\n\n本地桩返回的续写段落。' && snapshot.chapters[0].state === '已完成' && same(snapshot.rules.items.map(({ text, enabled }) => [text, enabled]), [[exactRule, true], [exactSuggestion, false]]));
  await first.app.close();
  first = await launch('桌面验收 · 潮汐档案');
  page = first.page;
  await reopen();
  check('重启后文本与启停状态仍在', same(await savedTexts(), [exactRule, exactSuggestion]) && await cards().last().locator('[data-action="rule-toggle"]').getAttribute('aria-pressed') === 'false');
});

try {
  await first?.app.close();
} finally {
  cleanup();
}

step = '控制台';
check('运行期间没有控制台报错', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

const failed = results.filter((item) => !item.ok);
fs.writeFileSync(path.join(ARTIFACTS, 'rules-e2e-report.json'), JSON.stringify({ finishedAt: new Date().toISOString(), total: results.length, passed: results.length - failed.length, failed: failed.length, consoleErrors, results }, null, 2), 'utf8');
console.log('Evidence: ' + ARTIFACTS);
console.log('\n==== ' + (results.length - failed.length) + '/' + results.length + ' 通过，失败 ' + failed.length + ' ====');
process.exit(failed.length ? 1 : 0);
