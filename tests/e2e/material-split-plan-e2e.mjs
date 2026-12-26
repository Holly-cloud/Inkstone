// 章节识别不受计划章数影响：20 章计划 + 单章正文应识别 1 章且不误报写满；多章/超计划/分块路径回归。
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { cleanEnv, launchDesktop, repoRoot, stopApp } from './helpers/desktop-session.mjs';

const root = repoRoot;
const shotsDir = path.join(root, 'tests', 'artifacts', 'supplement-upload-impl');

async function openMaterialStep(page) {
  await page.locator('.topbar .brand').click().catch(() => {});
  await page.locator('.home').waitFor();
  await page.locator('[data-action="new-project"]').first().click();
  await page.locator('#dialog[open]').waitFor();
  await page.locator('[name="modeFamily"][value="plan"]').check();
  await page.locator('[data-plan-counts] input[value="formal20"]').check();
  await page.locator('[name="materialEnabled"]').check();
  await page.locator('[data-create-next]').click();
  await page.locator('.step[data-step="material"]').waitFor();
  await page.getByRole('radio', { name: '已有正文', exact: true }).check();
  await page.locator('[data-mi-intake="input"]').click();
}
async function closeDialog(page) {
  if (await page.locator('#dialog[open]').count()) await page.locator('#dialog[open]').evaluate((node) => node.close());
}

test('章节识别只依据正文结构：20 章计划下单章识别 1 章、3 章识别 3 章、超计划按原规则提示', { timeout: 180000 }, async () => {
  const temp = trialTemp(root, 'material-split-plan-');
  let launched;
  try {
    const profile = path.join(temp.dir, 'profile');
    seedDesktopFixture(profile);
    const errors = [];
    launched = await launchDesktop({
      root, profile, mode: 'transport', env: cleanEnv(), timeout: 90000,
      blockFetch: '章节识别回归禁止联网', consoleErrors: errors,
      beforePage: (app) => app.evaluate(() => {
        const transports = globalThis[Symbol.for('inkstone.testTransports')];
        const cnNum = (raw) => {
          const digits = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
          const text = raw.replace(/[０-９]/gu, (d) => String(d.charCodeAt(0) - 0xfee0));
          if (/^\d+$/u.test(text)) return Number(text);
          if (text === '十') return 10;
          if (text.length === 2 && text[0] === '十') return 10 + (digits[text[1]] || 0);
          if (text.length === 2 && text[1] === '十') return (digits[text[0]] || 0) * 10;
          if (text.length === 3 && text[1] === '十') return (digits[text[0]] || 0) * 10 + (digits[text[2]] || 0);
          return digits[text] ?? null;
        };
        const replyFor = (input) => {
          const lines = String(input.text || '').split('\n').map((row) => { const at = row.indexOf('|'); return at >= 0 ? row.slice(at + 1) : row; });
          const nonEmpty = [];
          lines.forEach((line, index) => { if (line.trim()) nonEmpty.push(index + 1); });
          // 模拟旧故障：只要收到计划章数就按它均分凑章
          if (Number(input.targetCount) > 0) {
            const n = Math.min(Number(input.targetCount), nonEmpty.length);
            const starts = Array.from({ length: n }, (_, i) => nonEmpty[Math.floor(i * nonEmpty.length / n)]);
            return { splitSource: 'semantic', layoutFeature: null, segments: starts.map((line, i) => ({ title: '段 ' + (i + 1), titleLine: null, startLine: line, suggestedOwner: i + 1, confidence: 0.5, basis: '按计划章数均分' })), preface: starts[0] > 1 ? { startLine: 1, endLine: starts[0] - 1 } : null, notes: '未发现明确章标题，AI 已按内容与你的排版特征切分，请核对' };
          }
          const headingRe = /^第\s*([0-9０-９]+|[零〇一二两三四五六七八九十百]+)\s*[章回]/u;
          const headings = [];
          lines.forEach((text, index) => { const t = text.trim(); if (t && t.length <= 60 && headingRe.test(t)) headings.push({ line: index + 1, text: t, owner: cnNum(t.match(headingRe)[1]) }); });
          if (headings.length) {
            return { splitSource: 'headings', layoutFeature: null, segments: headings.map((h, i) => ({ title: h.text, titleLine: h.line, startLine: h.line, suggestedOwner: h.owner ?? i + 1, confidence: 0.92, basis: '独立成行，行首为章节编号' })), preface: headings[0].line > 1 ? { startLine: 1, endLine: headings[0].line - 1 } : null, notes: '' };
          }
          const first = nonEmpty.length ? nonEmpty[0] : 1;
          return { splitSource: 'semantic', layoutFeature: null, segments: [{ title: (lines[first - 1] || '').trim().slice(0, 12) || '正文', titleLine: null, startLine: first, suggestedOwner: 1, confidence: 0.5, basis: '连续一章正文，无章节边界' }], preface: first > 1 ? { startLine: 1, endLine: first - 1 } : null, notes: '未发现明确章标题，AI 已按内容与你的排版特征切分，请核对' };
        };
        globalThis.__splitRequests = [];
        transports.materialTransport = async (_endpoint, options) => {
          const body = JSON.parse(options.body);
          const messages = body.messages ?? [];
          const input = JSON.parse(messages.at(-1).content);
          globalThis.__splitRequests.push({ input, promptText: JSON.stringify(messages) });
          return Response.json({ choices: [{ message: { content: JSON.stringify(replyFor(input)) }, finish_reason: 'stop' }] });
        };
      }),
    });
    const { app, page } = launched;
    await page.locator('.home').waitFor();
    await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1424, 921); });
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    page.setDefaultTimeout(20000);

    // ① 20 章计划 + 单章约 3200 字多段正文（无章标题）：识别 1 章，不误报已写满，不阻断下一步
    const singleChapter = Array.from({ length: 20 }, () => '大厅之中忽然出现的黑袍人影，豁然间将所有的目光都吸引了过去，众人在略感愕然之后，旋即望着那脸色骤然阴沉的墨承，当下心中都是为那位黑袍人默哀了一下，对于顾好面子的墨承来说，在这种场合来找茬，无疑是在触犯他的逆鳞。他的声音不高，却让大厅里所有议论声都在同一瞬间停了下去，连窗外的风声都显得格外清楚。').join('\n');
    await openMaterialStep(page);
    await page.fill('#create-material-text', singleChapter);
    await page.locator('[data-mi-action="run-ai"]').click();
    await page.locator('[data-mi-result]').waitFor();
    const requests = await app.evaluate(() => globalThis.__splitRequests ?? []);
    assert.ok(requests.length >= 1, '已向模型发起切分请求');
    const firstReq = requests.at(-1);
    assert.equal('targetCount' in firstReq.input, false, '切分请求不携带计划总章数');
    assert.equal('free' in firstReq.input, false, '切分请求不携带作品档位');
    assert.equal(firstReq.promptText.includes('targetCount'), false, '提示词不再引用计划章数字段');
    assert.match(firstReq.promptText, /不得为了凑章数/u, '提示词明确禁止按计划章数凑章');
    assert.equal(await page.locator('[data-mi-seg]').count(), 1, '单章正文只能识别为 1 章');
    assert.match(await page.locator('.mi-overview').innerText(), /计划写作 · 20 章[\s\S]*识别到 1 章 · 共 \d+ 字[\s\S]*已写第 1 章 · 从第 2 章续写/u);
    assert.equal(await page.locator('.mi-alert[data-issue="full"]').count(), 0, '不得出现已写满计划总章数警告');
    assert.equal(await page.locator('.mi-alert[data-issue]').count(), 0, '单章在 20 章计划下无阻断项');
    assert.match(await page.locator('[data-mi-no-title]').innerText(), /未发现明确章标题，正文按完整一章处理，请核对/u);
    await page.screenshot({ path: path.join(shotsDir, 'material-split-plan-single-1424.png'), animations: 'disabled' });
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="info"]').waitFor();
    await closeDialog(page);

    // ② 20 章计划 + 真正 3 章正文（明确标题）：识别 3 章
    const threeChapters = '第一章 来信\n林岚回到雾港，在旧屋门口发现父亲留下的信。\n\n第二章 旧案\n她沿着码头找到当年的仓库。\n\n第三章 真相\n父亲承认当年改过记录。';
    await openMaterialStep(page);
    await page.fill('#create-material-text', threeChapters);
    await page.locator('[data-mi-action="run-ai"]').click();
    await page.locator('[data-mi-result]').waitFor();
    assert.equal(await page.locator('[data-mi-seg]').count(), 3, '真正 3 章正文按实际识别 3 章');
    assert.match(await page.locator('.mi-overview').innerText(), /计划写作 · 20 章[\s\S]*识别到 3 章/u);
    assert.equal(await page.locator('.mi-alert[data-issue]').count(), 0);
    await closeDialog(page);

    // ③ 计划 20 章 + 实际 21 章：仍按原有规则提示超出计划总章数
    const overChapters = Array.from({ length: 21 }, (_, i) => '第 ' + (i + 1) + ' 章 第' + (i + 1) + '节\n这一段是第 ' + (i + 1) + ' 章的正文内容。').join('\n\n');
    await openMaterialStep(page);
    await page.fill('#create-material-text', overChapters);
    await page.locator('[data-mi-action="run-ai"]').click();
    await page.locator('[data-mi-result]').waitFor();
    assert.equal(await page.locator('[data-mi-seg]').count(), 21);
    assert.match(await page.locator('.mi-alert[data-issue="over"]').innerText(), /超出计划总章数[\s\S]*计划总章数（20 章）/u);
    assert.match(await page.locator('.mi-overview').innerText(), /有 1 项待处理/u);
    await closeDialog(page);

    assert.deepEqual(errors, []);
    await stopApp(app, { force: true });
  } finally {
    await stopApp(launched?.app, { force: true }).catch(() => {});
    temp.cleanup();
  }
});
