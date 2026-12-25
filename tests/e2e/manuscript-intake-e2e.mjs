// 新建作品第 2 步「已有正文」导入与 AI 章节切分验收：隔离 profile + 主进程桩模型，不读 .env、真实密钥或默认数据目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { ensureWorkbench, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { fingerprint } from '../../src/review/core/ids.mjs';
import { cleanEnv, launchDesktop, readSnapshot, stopApp, until } from './helpers/desktop-session.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shotsDir = path.join(root, 'tests', 'artifacts', 'manuscript-intake-impl');
fs.mkdirSync(shotsDir, { recursive: true });

const manuscript = ['旧稿序言', '', '第一章 来信', '林岚回到雾港，在旧屋门口发现父亲留下的信。', '', '第二章 旧案', '她沿着码头找到当年的仓库。', '', '第三章 真相', '父亲承认当年改过记录。'].join('\n');

async function launchIntake(profile) {
  const errors = [];
  const launched = await launchDesktop({
    root, profile, mode: 'transport', env: cleanEnv(), timeout: 90000,
    blockFetch: '已有正文导入验收禁止联网', consoleErrors: errors,
    beforePage: (app) => app.evaluate(({ ipcMain }) => {
      const cnNum = (raw) => {
        const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
        const text = raw.replace(/[０-９]/gu, (d) => String(d.charCodeAt(0) - 0xfee0));
        if (/^\d+$/u.test(text)) return Number(text);
        if (text === '十') return 10;
        if (text.length === 2 && text[0] === '十') return 10 + (digits[text[1]] || 0);
        if (text.length === 2 && text[1] === '十') return (digits[text[0]] || 0) * 10;
        if (text.length === 3 && text[1] === '十') return (digits[text[0]] || 0) * 10 + (digits[text[2]] || 0);
        return digits[text] ?? null;
      };
      const buildSplit = (input) => {
        const lines = String(input.text || '').split('\n').map((row) => { const at = row.indexOf('|'); return at >= 0 ? row.slice(at + 1) : row; });
        const instruction = String(input.instruction || '');
        const headingRe = /^第\s*([0-9０-９]+|[零〇一二两三四五六七八九十百]+)\s*[章回]/u;
        const specialRe = /^(?:Chapter\s+\d+|序章|楔子|引子|尾声|后记|番外)/iu;
        const found = [];
        lines.forEach((line, index) => {
          const text = line.trim();
          if (!text || text.length > 60 || /[。！？!?；;]$/u.test(text)) return;
          const match = text.match(headingRe);
          if (match) found.push({ line: index + 1, text, owner: cnNum(match[1]) });
          else if (specialRe.test(text)) found.push({ line: index + 1, text, owner: null });
        });
        const notes = '未发现明确章标题，AI 已按内容与你的排版特征切分，请核对';
        if (found.length) {
          const segments = found.map((item, index) => ({
            title: instruction.includes('改标题') && index === 0 ? '按说明改名' : item.text,
            titleLine: item.line, startLine: item.line,
            suggestedOwner: item.owner ?? index + 1,
            confidence: instruction.includes('低置信') && index === 0 ? 0.4 : 0.92,
            basis: '独立成行，行首为章节编号，前后有分段',
          }));
          return { splitSource: 'headings', layoutFeature: null, segments, preface: segments[0].startLine > 1 ? { startLine: 1, endLine: segments[0].startLine - 1 } : null, notes: '' };
        }
        const blockChars = (start, end) => lines.slice(start - 1, end).join('').replace(/\s+/gu, '').length;
        const isSeparator = (text) => /^(?:[-—–*=~*_#·●◆◇※]\s*){3,}$/u.test(text) || /^[—–]{2,}$/u.test(text);
        const layoutFrom = (blocks, kind) => {
          if (blocks.length < 2) return null;
          const sizes = blocks.map((b) => blockChars(b.startLine, b.endLine));
          const min = Math.min(...sizes), max = Math.max(...sizes);
          if (min < 20 || max > min * 5) return null;
          return {
            splitSource: 'layout', layoutFeature: kind,
            segments: blocks.map((b, index) => ({ title: (lines[b.startLine - 1] || '').trim().slice(0, 12) || ('第 ' + (index + 1) + ' 章'), titleLine: null, startLine: b.startLine, suggestedOwner: index + 1, confidence: 0.55, basis: '未发现明确章标题；按原文分隔线切分，篇幅相近' })),
            preface: null, notes,
          };
        };
        const sepBlocks = [];
        let start = null;
        lines.forEach((line, index) => {
          const text = line.trim(), no = index + 1;
          if (text && isSeparator(text)) { if (start !== null) { sepBlocks.push({ startLine: start, endLine: no - 1 }); start = null; } return; }
          if (text && start === null) start = no;
        });
        if (start !== null) sepBlocks.push({ startLine: start, endLine: lines.length });
        const layout = layoutFrom(sepBlocks, 'separator');
        if (layout) return layout;
        const gapBlocks = [];
        let gapStart = null, blankRun = 0;
        lines.forEach((line, index) => {
          const text = line.trim(), no = index + 1;
          if (!text) { blankRun++; return; }
          if (gapStart === null) { gapStart = no; blankRun = 0; return; }
          if (blankRun >= 2) { gapBlocks.push({ startLine: gapStart, endLine: no - 1 - blankRun }); gapStart = no; }
          blankRun = 0;
        });
        if (gapStart !== null) gapBlocks.push({ startLine: gapStart, endLine: lines.length });
        const gapLayout = layoutFrom(gapBlocks, 'blank-gap');
        if (gapLayout) return gapLayout;
        const nonEmpty = [];
        lines.forEach((line, index) => { if (line.trim()) nonEmpty.push(index + 1); });
        if (nonEmpty.length <= 1) return { splitSource: 'semantic', layoutFeature: null, segments: [{ title: (lines[nonEmpty[0] - 1] || '').trim().slice(0, 12) || '第 1 章', titleLine: null, startLine: nonEmpty[0] || 1, suggestedOwner: 1, confidence: 0.4, basis: '内容仅 1 行，整段作为一章' }], preface: null, notes };
        const mid = Math.ceil(nonEmpty.length / 2);
        const starts = [nonEmpty[0], nonEmpty[mid]];
        return { splitSource: 'semantic', layoutFeature: null, segments: starts.map((line, index) => ({ title: (lines[line - 1] || '').trim().slice(0, 12), titleLine: null, startLine: line, suggestedOwner: index + 1, confidence: 0.5, basis: '未发现明确章标题；按内容转折与篇幅理解切分' })), preface: null, notes };
      };
      ipcMain.removeHandler('model:status');
      ipcMain.handle('model:status', () => ({ ok: true, value: { mode: 'live' } }));
      ipcMain.removeHandler('model:generate');
      ipcMain.handle('model:generate', async (_event, _id, task, input) => {
        globalThis.__calls = globalThis.__calls ?? [];
        globalThis.__calls.push({ task, input });
        if (task === 'material-chapter-split') {
          const delay = globalThis.__splitDelay ?? 350;
          if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
          const text = String(input?.text || '');
          if (globalThis.__splitMode === 'error') return { ok: false, error: '桩模型暂时不可用。', failureCode: 'network' };
          if (globalThis.__splitRaw !== undefined) return { ok: true, value: globalThis.__splitRaw };
          if (text.includes('FAIL_SPLIT')) return { ok: true, value: '不是 JSON 的回包' };
          if (String(input?.instruction || '').includes('坏格式')) return { ok: true, value: '{"splitSource":"headings"' };
          return { ok: true, value: JSON.stringify(buildSplit(input)) };
        }
        if (task === 'draft') return { ok: true, value: '新的续写段落。' };
        if (task === 'bootstrap') return { ok: true, value: JSON.stringify({ premise: '林岚查清旧案。', chapters: [{ title: '来信', beat: '收到旧信。', goal: 2500 }], entries: [] }) };
        return { ok: false, error: '桩模型未支持任务：' + task, failureCode: 'operation' };
      });
    }),
  });
  const { app, page } = launched;
  await page.locator('.home').waitFor();
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(1424, 921); });
  await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
  page.setDefaultTimeout(15000);
  return { app, page, errors };
}

const shot = (page, name) => page.screenshot({ path: path.join(shotsDir, name), animations: 'disabled' });
const closeDialogIfAny = async (page) => { if (await page.locator('#dialog[open]').count()) await page.locator('#dialog[open]').evaluate((node) => node.close()); };

test('已有正文渐进式入口、TXT 导入/编码/错误态、直接输入与切换保留', { timeout: 240000 }, async () => {
  const temp = trialTemp(root, 'intake-entry-');
  let launched;
  try {
    const profile = path.join(temp.dir, 'profile');
    seedDesktopFixture(profile);
    launched = await launchIntake(profile);
    const { app, page, errors } = launched;
    const openCreate = async (mode = '自由写作') => {
      await page.locator('.topbar .brand').click().catch(() => {});
      await page.locator('.home').waitFor();
      await page.locator('[data-action="new-project"]').first().click();
      await page.locator('#dialog[open]').waitFor();
      if (mode === '自由写作') await page.locator('[name="modeFamily"][value="free"]').check();
      await page.locator('[name="materialEnabled"]').check();
      await page.locator('[data-create-next]').click();
      await page.locator('.step[data-step="material"]').waitFor();
    };
    await openCreate();
    await page.getByRole('radio', { name: '已有正文', exact: true }).check();
    assert.equal(await page.locator('[data-material-usage]').isVisible(), true);
    assert.equal(await page.locator('[name="materialUsage"][value="continuation"]').isChecked(), true);
    assert.match(await page.locator('[data-usage-desc="continuation"]').innerText(), /^作为作品正文，按需添加章节接着写$/u);
    assert.match(await page.locator('[data-usage-desc="reference"]').innerText(), /^只作写法参考，不写入正文$/u);
    assert.equal(await page.locator('.step[data-step="material"] input[type="checkbox"]').count(), 0, '已有内容步没有确认勾选框');

    // 1) 初始只显示两个入口，不展开操作区
    assert.equal(await page.locator('[data-mi-intake]').count(), 2);
    assert.equal(await page.locator('#create-material-text').count(), 0);
    assert.equal(await page.locator('[data-mi-dropzone]').count(), 0);
    await shot(page, '01-entry-initial.png');
    await page.locator('[data-create-next]').click();
    assert.match(await page.locator('[data-mi-error]').innerText(), /请先选择「导入 TXT 文件」或「直接输入文本」。/u);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset?.miIntake), 'file');

    // 2) 选直接输入文本才展开输入框；字数统计与清空
    await page.locator('[data-mi-intake="input"]').click();
    assert.equal(await page.locator('#create-material-text').isVisible(), true);
    assert.equal(await page.locator('[data-mi-dropzone]').count(), 0);
    assert.match(await page.locator('#create-material-text').getAttribute('placeholder'), /输入后点「让 AI 识别章节」/u);
    await page.fill('#create-material-text', manuscript);
    await page.waitForTimeout(80);
    assert.match(await page.locator('[data-mi-stats]').innerText(), /已带入 \d+ 字 · \d+ 字节.*上限 256 KiB/u);
    assert.equal(await page.locator('[data-mi-action="request-clear"]').isVisible(), true);
    await shot(page, '02-input-idle.png');
    // 清空前确认
    await page.locator('[data-mi-action="request-clear"]').first().click();
    assert.match(await page.locator('[data-mi-confirm="clear"]').innerText(), /清空当前 \d+ 字内容？已生成的 AI 识别结果也会一并清除。/u);
    await page.locator('[data-mi-action="cancel-clear"]').click();
    assert.equal(await page.locator('#create-material-text').inputValue(), manuscript);
    await page.locator('[data-mi-action="request-clear"]').first().click();
    await page.locator('[data-mi-action="confirm-clear"]').click();
    assert.equal(await page.locator('#create-material-text').inputValue(), '');

    // 3) 换一种方式保留内容
    await page.fill('#create-material-text', manuscript);
    await page.locator('[data-mi-action="change-intake"]').click();
    assert.equal(await page.locator('[data-mi-intake]').count(), 2);
    assert.match(await page.locator('.step[data-step="material"]').innerText(), /当前已有 \d+ 字内容/u);
    await page.locator('[data-mi-intake="file"]').click();
    assert.match(await page.locator('.mi-source-note').innerText(), /当前内容来自直接输入文本，会继续保留；选择 TXT 文件时会先确认是否替换。/u);
    assert.equal(await page.locator('#create-material-text').inputValue(), manuscript);
    await page.locator('[data-mi-action="change-intake"]').click();
    await page.locator('[data-mi-intake="input"]').click();
    assert.equal(await page.locator('#create-material-text').inputValue(), manuscript, '换方式不丢原稿');

    // 4) TXT 文件：选择、错误态、读取后继续编辑、替换确认、编码重读
    await page.locator('[data-mi-action="change-intake"]').click();
    await page.locator('[data-mi-intake="file"]').click();
    assert.equal(await page.locator('[data-mi-dropzone]').isVisible(), true, '可直接选择或拖入 TXT 文件');
    assert.equal(await page.locator('#create-material-text').inputValue(), manuscript, '换方式保留原稿');
    await page.locator('[data-mi-action="request-clear"]').first().click();
    await page.locator('[data-mi-action="confirm-clear"]').click();
    assert.equal(await page.locator('[data-mi-dropzone]').isVisible(), true);
    // 非 TXT
    await page.locator('#create-file-input').setInputFiles({ name: '旧稿.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('abc') });
    await page.locator('.mi-file-card').filter({ hasText: '旧稿.docx' }).waitFor();
    assert.match(await page.locator('.mi-alert').first().innerText(), /只支持 \.txt 纯文本文件/u);
    assert.match(await page.locator('.mi-file-card').innerText(), /未读取/u);
    // 超 256 KiB
    await page.locator('#create-file-input').setInputFiles({ name: '旧稿_全书.txt', mimeType: 'text/plain', buffer: Buffer.alloc(262145, 0x61) });
    await page.locator('.mi-alert').filter({ hasText: '文件超过 256 KiB 上限' }).waitFor();
    // 无 BOM UTF-16LE：自动识别失败，编码下拉重读恢复
    await page.locator('#create-file-input').setInputFiles({ name: '无BOM.txt', mimeType: 'text/plain', buffer: Buffer.from('第一章 来信\n林岚回到雾港。', 'utf16le') });
    await page.locator('[data-mi-encoding]').waitFor();
    await page.locator('[data-mi-encoding-select]').selectOption('utf-16le');
    await page.locator('[data-mi-action="reread"]').click();
    await page.locator('[data-mi-file]').filter({ hasText: '无BOM.txt' }).waitFor();
    assert.equal(await page.locator('#create-material-text').inputValue(), '第一章 来信\n林岚回到雾港。');
    assert.match(await page.locator('[data-mi-file]').innerText(), /UTF-16 LE/u);
    // 读取成功后再选不同内容文件：先确认替换；取消保留原稿
    const fileA = '第一章 来信\n林岚回到雾港。';
    await page.locator('#create-file-input').setInputFiles({ name: '旧稿.txt', mimeType: 'text/plain', buffer: Buffer.from(manuscript, 'utf8') });
    await page.locator('[data-mi-confirm="replace"]').waitFor();
    assert.match(await page.locator('[data-mi-confirm="replace"]').innerText(), /用「旧稿\.txt」.*替换当前 \d+ 字内容？替换后需要重新让 AI 识别章节。/u);
    await page.locator('[data-mi-action="cancel-replace"]').click();
    assert.equal(await page.locator('#create-material-text').inputValue(), fileA);
    await page.locator('#create-file-input').setInputFiles({ name: '旧稿.txt', mimeType: 'text/plain', buffer: Buffer.from(manuscript, 'utf8') });
    await page.locator('[data-mi-confirm="replace"]').waitFor();
    await page.locator('[data-mi-action="confirm-replace"]').click();
    await page.locator('[data-mi-file]').filter({ hasText: '旧稿.txt' }).waitFor();
    assert.equal(await page.locator('#create-material-text').inputValue(), manuscript);
    assert.match(await page.locator('[data-mi-file]').innerText(), /UTF-8/u);
    await shot(page, '03-file-idle.png');
    // 导入后可继续修改：标记已修改
    await page.fill('#create-material-text', manuscript + '\n补一句。');
    await page.waitForTimeout(80);
    assert.match(await page.locator('[data-mi-file]').innerText(), /已修改/u);
    // 编码异常提示与覆盖确认：含少量替换字符的内容
    const garbledText = '正常正文。'.repeat(80) + '\uFFFD结尾。';
    await page.locator('#create-file-input').setInputFiles({ name: '乱码.txt', mimeType: 'text/plain', buffer: Buffer.from(garbledText, 'utf8') });
    await page.locator('[data-mi-confirm="replace"]').waitFor();
    await page.locator('[data-mi-action="confirm-replace"]').click();
    await page.locator('[data-mi-encoding]').waitFor();
    assert.match(await page.locator('[data-mi-encoding]').innerText(), /内容含替换字符或疑似乱码，请检查后再使用。/u);
    await page.fill('#create-material-text', '手动改过。');
    await page.locator('[data-mi-action="reread"]').click();
    assert.match(await page.locator('[data-mi-confirm="reread"]').innerText(), /重新读取会覆盖当前已修改的内容。/u);
    await page.locator('[data-mi-action="cancel-reread"]').click();
    assert.equal(await page.locator('#create-material-text').inputValue(), '手动改过。');
    await page.locator('[data-mi-action="reread"]').click();
    await page.locator('[data-mi-action="confirm-reread"]').click();
    assert.equal(await page.locator('#create-material-text').inputValue(), garbledText);
    // 错误文件不影响当前内容
    await page.locator('#create-file-input').setInputFiles({ name: '坏文件.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
    await page.locator('.mi-alert').filter({ hasText: '当前内容未受影响' }).waitFor();
    assert.equal(await page.locator('#create-material-text').inputValue(), garbledText);
    // 拖放 .txt 文件
    const dropped = manuscript;
    await page.evaluate((text) => {
      const zone = document.querySelector('[data-mi-dropzone]');
      const dt = new DataTransfer();
      dt.items.add(new File([text], '拖入.txt', { type: 'text/plain' }));
      zone.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      zone.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    }, dropped);
    await page.locator('[data-mi-confirm="replace"]').waitFor();
    await page.locator('[data-mi-action="confirm-replace"]').click();
    await page.locator('[data-mi-file]').filter({ hasText: '拖入.txt' }).waitFor();
    assert.equal(await page.locator('#create-material-text').inputValue(), manuscript);
    assert.doesNotMatch(await page.locator('.step[data-step="material"]').innerText(), /粘贴|审阅|定稿|土壤|农作物|生长|修剪|我已核对|我知道/u);
    assert.deepEqual(errors, []);
    await closeDialogIfAny(page);
    await stopApp(app, { force: true });
  } finally {
    await stopApp(launched?.app, { force: true }).catch(() => {});
    temp.cleanup();
  }
});

async function openMaterialStep(page, { mode = 'free', usage = 'continuation' } = {}) {
  await page.locator('.topbar .brand').click().catch(() => {});
  await page.locator('.home').waitFor();
  await page.locator('[data-action="new-project"]').first().click();
  await page.locator('#dialog[open]').waitFor();
  if (mode === 'free') await page.locator('[name="modeFamily"][value="free"]').check();
  else if (mode === 'plan20') { await page.locator('[name="modeFamily"][value="plan"]').check(); await page.locator('[data-plan-counts] input[value="formal20"]').check(); }
  await page.locator('[name="materialEnabled"]').check();
  await page.locator('[data-create-next]').click();
  await page.locator('.step[data-step="material"]').waitFor();
  await page.getByRole('radio', { name: '已有正文', exact: true }).check();
  if (usage === 'reference') await page.getByRole('radio', { name: '范本参考', exact: true }).check();
  await page.locator('[data-mi-intake="input"]').click();
}
async function fillAndRunAi(page, text) {
  await page.fill('#create-material-text', text);
  await page.locator('[data-mi-action="run-ai"]').click();
}

test('AI 章节切分：任务态/取消/结果/调整/拆分合并/排除/重判确认与恢复上一版/失败重试', { timeout: 240000 }, async () => {
  const temp = trialTemp(root, 'intake-ai-');
  let launched;
  try {
    const profile = path.join(temp.dir, 'profile');
    seedDesktopFixture(profile);
    launched = await launchIntake(profile);
    const { app, page, errors } = launched;
    await openMaterialStep(page, { mode: 'plan20' });
    await page.fill('#create-material-text', manuscript);
    await page.locator('[data-mi-action="run-ai"]').click();
    await page.locator('[data-mi-ai-running]').waitFor();
    assert.match(await page.locator('[data-mi-ai-running]').innerText(), /AI 正在识别章节切分[\s\S]*原文 10 行[\s\S]*计划 20 章[\s\S]*取消识别/u);
    await shot(page, '04-ai-running.png');
    // 识别中不能进入下一步
    await page.locator('[data-create-next]').click();
    assert.match(await page.locator('[data-mi-error]').innerText(), /AI 正在识别章节，请稍候。/u);
    // 取消识别回到待识别
    await page.locator('[data-mi-action="cancel-ai"]').click();
    await page.locator('[data-mi-action="run-ai"]').waitFor();
    assert.equal(await page.locator('[data-mi-result]').count(), 0);
    // 重新发起并等待结果
    await page.locator('[data-mi-action="run-ai"]').click();
    await page.locator('[data-mi-result]').waitFor();
    assert.match(await page.locator('.mi-overview').innerText(), /计划总章数[\s\S]*计划写作 · 20 章[\s\S]*AI 识别结果[\s\S]*识别到 3 章 · 共 \d+ 字[\s\S]*章节归属[\s\S]*已写第 1–3 章 · 从第 4 章续写/u);
    assert.equal(await page.locator('[data-mi-seg]').count(), 3);
    const firstCard = await page.locator('[data-mi-seg="seg-1"]').innerText();
    assert.match(firstCard, /原文第 3 行「第一章 来信」/u);
    assert.match(firstCard, /第 3–5 行 · 字符 \d+–\d+ · \d+ 字/u);
    assert.match(firstCard, /置信度 92% · 高/u);
    assert.match(firstCard, /独立成行，行首为章节编号/u);
    assert.equal(await page.locator('[data-mi-owner="seg-1"]').inputValue(), '1');
    assert.match(await page.locator('[data-mi-preface-row]').innerText(), /前言（原文第 1–2 行 · \d+ 字）[\s\S]*旧稿序言/u);
    assert.equal(await page.locator('[data-mi-raw] .mi-raw-line').count(), 10);
    assert.match(await page.locator('[data-mi-raw] .mi-raw-line').nth(0).innerText(), /前言 · 不导入/u);
    assert.match(await page.locator('[data-mi-raw] .mi-raw-line').nth(2).innerText(), /第 1 章 · 标题行/u);
    assert.equal(await page.locator('[data-mi-no-title]').count(), 0);
    assert.equal(await page.locator('.step[data-step="material"] input[type="checkbox"]').count(), 0);
    await shot(page, '05-ai-result.png');

    // 换一种方式：原稿与 AI 识别结果都保留，选回直接输入仍看到原结果
    await page.locator('[data-mi-action="change-intake"]').click();
    assert.match(await page.locator('.step[data-step="material"]').innerText(), /当前已有 \d+ 字内容（含 AI 识别结果）/u);
    await page.locator('[data-mi-intake="input"]').click();
    await page.locator('[data-mi-result]').waitFor();
    assert.equal(await page.locator('[data-mi-seg]').count(), 3);

    // 改标题
    await page.locator('[data-mi-title="seg-1"]').fill('雨夜来信');
    await page.locator('[data-mi-title="seg-1"]').press('Tab');
    await page.locator('[data-mi-seg="seg-1"]').filter({ hasText: '已调整' }).waitFor();
    assert.match(await page.locator('[data-mi-seg="seg-1"]').innerText(), /雨夜来信/u);

    // 调整切分起点：非法边界报错，合法生效并可撤销
    await page.locator('[data-mi-action="toggle-editor"][data-id="seg-2"]').click();
    await page.locator('[data-mi-start-input="seg-2"]').fill('3');
    await page.locator('[data-mi-action="apply-start-input"][data-id="seg-2"]').click();
    assert.match(await page.locator('[data-mi-seg="seg-2"] .mi-error').innerText(), /起点必须晚于上一章的起点（第 3 行）。/u);
    await page.locator('[data-mi-start-input="seg-2"]').fill('7');
    await page.locator('[data-mi-action="apply-start-input"][data-id="seg-2"]').click();
    assert.match(await page.locator('[data-mi-seg="seg-2"]').innerText(), /第 7–8 行/u);
    await page.locator('[data-mi-action="undo"]').click();
    assert.match(await page.locator('[data-mi-seg="seg-2"]').innerText(), /第 6–8 行/u);

    // 拆分 / 合并
    await page.locator('[data-mi-action="toggle-editor"][data-id="seg-1"]').click();
    await page.locator('[data-mi-split-input="seg-1"]').fill('4');
    await page.locator('[data-mi-action="split-seg"][data-id="seg-1"]').click();
    assert.equal(await page.locator('[data-mi-seg]').count(), 4);
    assert.equal(await page.locator('.mi-alert[data-issue="duplicate"]').count(), 1);
    await page.locator('[data-mi-action="undo"]').click();
    assert.equal(await page.locator('[data-mi-seg]').count(), 3);
    if (!(await page.locator('[data-mi-action="merge-prev"][data-id="seg-2"]').count())) await page.locator('[data-mi-action="toggle-editor"][data-id="seg-2"]').click();
    await page.locator('[data-mi-action="merge-prev"][data-id="seg-2"]').click();
    assert.equal(await page.locator('[data-mi-seg]').count(), 2);
    await page.locator('[data-mi-action="undo"]').click();
    assert.equal(await page.locator('[data-mi-seg]').count(), 3);

    // 排除章节：不吞并正文，按原文顺序对应恢复连续
    if (!(await page.locator('[data-mi-action="toggle-remove"][data-id="seg-2"]').count())) await page.locator('[data-mi-action="toggle-editor"][data-id="seg-2"]').click();
    await page.locator('[data-mi-action="toggle-remove"][data-id="seg-2"]').click();
    assert.match(await page.locator('[data-mi-seg="seg-2"]').innerText(), /已排除/u);
    assert.match(await page.locator('.mi-alert[data-issue="missing"]').innerText(), /已写章节不连续（缺第 2 章）/u);
    assert.match(await page.locator('[data-mi-raw] .mi-raw-line').nth(5).innerText(), /第 2 章 · 已排除/u);
    await page.locator('[data-mi-action="issue-fix-order"]').click();
    assert.equal(await page.locator('.mi-alert[data-issue]').count(), 0);
    assert.equal(await page.locator('[data-mi-owner="seg-3"]').inputValue(), '2');
    await page.locator('[data-mi-action="undo"]').click();
    await page.locator('[data-mi-action="undo"]').click();

    // 前言并入第 1 章开头
    await page.locator('[data-mi-preface]').selectOption('merge');
    assert.match(await page.locator('[data-mi-raw] .mi-raw-line').nth(0).innerText(), /前言 · 并入第 1 章开头/u);

    // 重新判断：有手动调整时先确认；完成后保留上一版可恢复
    await page.fill('[data-mi-rejudge-input]', '请改标题');
    await page.locator('[data-mi-action="rejudge"]').click();
    assert.match(await page.locator('[data-mi-confirm="rejudge"]').innerText(), /重新判断会覆盖你当前的手动调整（上一版会在完成后保留，可恢复）。/u);
    await page.locator('[data-mi-action="confirm-rejudge"]').click();
    await page.locator('[data-mi-result]').waitFor();
    await page.locator('[data-mi-rejudge-note]').waitFor();
    assert.match(await page.locator('[data-mi-rejudge-note]').innerText(), /已按说明重新判断：「请改标题」/u);
    assert.match(await page.locator('[data-mi-seg="seg-1"]').innerText(), /按说明改名/u);
    await page.locator('[data-mi-action="restore-prev"]').click();
    await page.locator('[data-mi-rejudge-note]').waitFor({ state: 'detached' });
    assert.match(await page.locator('[data-mi-seg="seg-1"]').innerText(), /雨夜来信/u);

    // 重新判断失败：保留上一版
    await page.fill('[data-mi-rejudge-input]', '坏格式');
    await page.locator('[data-mi-action="rejudge"]').click();
    if (await page.locator('[data-mi-confirm="rejudge"]').count()) await page.locator('[data-mi-action="confirm-rejudge"]').click();
    await page.locator('[data-mi-rejudge-note]').waitFor();
    assert.match(await page.locator('[data-mi-rejudge-note]').innerText(), /重新判断失败.*已保留上一版识别结果/u);
    assert.equal(await page.locator('[data-mi-seg]').count(), 3);
    assert.equal(await page.locator('[data-mi-ai-failed]').count(), 0);

    // 初始识别失败：失败态可重试/取消；取消回到待识别，下一步待识别自动发起
    await page.locator('[data-mi-action="change-intake"]').click();
    await page.locator('[data-mi-intake="input"]').click();
    await page.locator('#create-material-text').fill('FAIL_SPLIT\n一段正文。');
    await page.locator('[data-mi-action="run-ai"]').click();
    await page.locator('[data-mi-ai-failed]').waitFor();
    assert.match(await page.locator('[data-mi-ai-failed]').innerText(), /AI 识别失败[\s\S]*原文内容已保留，可以重试。[\s\S]*重试[\s\S]*取消/u);
    await shot(page, '06-ai-failed.png');
    await page.locator('[data-mi-ai-failed] [data-mi-action="cancel-ai"]').click();
    await page.locator('[data-mi-action="run-ai"]').waitFor();
    // 内容修改后重新识别；待识别状态下点下一步自动发起识别
    await page.fill('#create-material-text', manuscript);
    await page.locator('[data-create-next]').click();
    await page.locator('[data-mi-ai-running]').waitFor();
    await page.locator('[data-mi-result]').waitFor();
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="info"]').waitFor();
    assert.match(await page.locator('[data-mode-summary]').innerText(), /计划写作 · 20 章 · 带入已有内容/u);
    assert.deepEqual(errors, []);
    await closeDialogIfAny(page);
    await stopApp(app, { force: true });
  } finally {
    await stopApp(launched?.app, { force: true }).catch(() => {});
    temp.cleanup();
  }
});

test('无明确章标题：按版式特征切分 / 按理解切分 / 单行整段一章，均有顶部提示与低置信度', { timeout: 240000 }, async () => {
  const temp = trialTemp(root, 'intake-notitle-');
  let launched;
  try {
    const profile = path.join(temp.dir, 'profile');
    seedDesktopFixture(profile);
    launched = await launchIntake(profile);
    const { app, page, errors } = launched;
    await openMaterialStep(page, { mode: 'free' });
    const layoutText = ['林岚回到雾港，在旧屋门口发现父亲留下的信，信封已经发黄。', '——', '她沿着码头找到当年的仓库，里面堆着旧账本和潮汐记录。', '***', '父亲承认当年改过记录，父女在雨夜把旧案重新翻开。'].join('\n');
    await fillAndRunAi(page, layoutText);
    await page.locator('[data-mi-result]').waitFor();
    assert.match(await page.locator('[data-mi-no-title]').innerText(), /未发现明确章标题，AI 已按内容与你的排版特征切分，请核对/u);
    assert.equal(await page.locator('[data-mi-low-conf]').count(), 0, '无标题场景不重复显示低置信度提示条');
    assert.equal(await page.locator('[data-mi-seg]').count(), 3);
    for (const i of [1, 2, 3]) {
      const card = await page.locator('[data-mi-seg="seg-' + i + '"]').innerText();
      assert.match(card, /按版式切分/u);
      assert.match(card, /低置信度/u);
      assert.match(card, /未发现明确章标题 · 按原文版式特征切分（分隔线）/u);
    }
    await shot(page, '07-no-title-layout.png');
    // 按理解切分（无版式特征）
    await page.locator('[data-mi-action="change-intake"]').click();
    await page.locator('[data-mi-intake="input"]').click();
    const prose = ['林岚回到雾港时天色已暗，她在旧屋门口站了很久，终于推门走进屋里。', '她沿着码头一路找到当年的仓库，在潮湿的墙角翻出一摞发黄的账本和潮汐记录。'].join('\n\n');
    await page.fill('#create-material-text', prose);
    await page.locator('[data-mi-action="run-ai"]').click();
    await page.locator('[data-mi-result]').waitFor();
    assert.match(await page.locator('[data-mi-no-title]').innerText(), /未发现明确章标题，AI 已按内容与你的排版特征切分，请核对/u);
    assert.equal(await page.locator('[data-mi-seg]').count(), 2);
    assert.match(await page.locator('[data-mi-seg="seg-1"]').innerText(), /按理解切分/u);
    assert.match(await page.locator('[data-mi-seg="seg-1"]').innerText(), /未发现明确章标题 · 按内容与篇幅理解切分/u);
    await shot(page, '08-no-title-semantic.png');
    // 单行内容：整段作为一章并提示
    await page.locator('[data-mi-action="change-intake"]').click();
    await page.locator('[data-mi-intake="input"]').click();
    await page.fill('#create-material-text', '只有一行内容，没有章节标题也没有分隔。');
    await page.locator('[data-mi-action="run-ai"]').click();
    await page.locator('[data-mi-result]').waitFor();
    assert.equal(await page.locator('[data-mi-seg]').count(), 1);
    assert.match(await page.locator('[data-mi-no-title]').innerText(), /未发现明确章标题，内容只有 1 行，整段作为一章，请核对。/u);
    assert.deepEqual(errors, []);
    await closeDialogIfAny(page);
    await stopApp(app, { force: true });
  } finally {
    await stopApp(launched?.app, { force: true }).catch(() => {});
    temp.cleanup();
  }
});

test('范本参考：极简页面直接保存，不发起 AI 识别、不创建任务、不写章节', { timeout: 240000 }, async () => {
  const temp = trialTemp(root, 'intake-ref-');
  let launched;
  try {
    const profile = path.join(temp.dir, 'profile');
    seedDesktopFixture(profile);
    launched = await launchIntake(profile);
    const { app, page, errors } = launched;
    await openMaterialStep(page, { mode: 'free', usage: 'reference' });
    await page.fill('#create-material-text', manuscript);
    await page.locator('[data-summary-toggle]').click();
    await page.fill('[name="materialSummary"]', '参考写法：短句推进');
    const stepText = await page.locator('.step[data-step="material"]').innerText();
    assert.match(stepText, /已有正文的用法[\s\S]*正文续写[\s\S]*范本参考/u);
    assert.match(stepText, /当前：导入 TXT 文件|当前：直接输入文本/u);
    assert.match(stepText, /添加摘要|收起摘要/u);
    assert.doesNotMatch(stepText, /让 AI 识别章节|AI 正在识别|AI 识别失败|逐章识别结果|原文切分预览|归属计划章节|置信度|我已核对|我知道|不占章节|不导入正文|不需要识别|只作参考/u);
    assert.equal(await page.locator('[data-mi-ai]').count(), 0);
    assert.equal(await page.locator('[data-mi-owner]').count(), 0);
    assert.equal(await page.locator('.step[data-step="material"] input[type="checkbox"]').count(), 0);
    assert.equal(await page.locator('.step[data-step="material"] .mi-alert').count(), 0, '范本参考无说明卡/底部提示框');
    assert.equal(await page.locator('.step[data-step="material"] .mi-overview').count(), 0, '范本参考无摘要表');
    await shot(page, '09-reference.png');
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="info"]').waitFor();
    await page.fill('[name="title"]', '范本参考书');
    await page.locator('#dialog button[type="submit"]').click();
    await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
    const saved = readSnapshot(profile).projects.find((book) => book.title === '范本参考书');
    assert.equal(saved.material.kind, 'manuscript');
    assert.equal(saved.material.usage, 'reference');
    assert.equal(saved.material.summary, '参考写法：短句推进');
    assert.equal(saved.chapters.length, 0, '范本参考不写章节');
    const calls = await app.evaluate(() => globalThis.__calls ?? []);
    assert.equal(calls.some((call) => call.task === 'material-chapter-split'), false, '范本参考不调用模型');

    // 正文续写切到范本参考：清空 AI 草稿；切回正文续写需要重新识别
    await openMaterialStep(page, { mode: 'free' });
    await fillAndRunAi(page, manuscript);
    await page.locator('[data-mi-result]').waitFor();
    await page.getByRole('radio', { name: '范本参考', exact: true }).check();
    assert.equal(await page.locator('[data-mi-ai]').count(), 0);
    await page.getByRole('radio', { name: '正文续写', exact: true }).check();
    await page.locator('[data-mi-action="run-ai"]').waitFor();
    assert.equal(await page.locator('[data-mi-result]').count(), 0);
    assert.deepEqual(errors, []);
    await closeDialogIfAny(page);
    await stopApp(app, { force: true });
  } finally {
    await stopApp(launched?.app, { force: true }).catch(() => {});
    temp.cleanup();
  }
});

const cnNumText = (n) => {
  const digits = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  if (n <= 10) return n === 10 ? '十' : digits[n];
  if (n < 20) return '十' + digits[n % 10];
  if (n === 20) return '二十';
  if (n < 30) return '二十' + digits[n % 10];
  return String(n);
};
const chaptersText = (count, body = '林岚继续追查旧案，沿着码头走向仓库。') => Array.from({ length: count }, (_, i) => '第' + cnNumText(i + 1) + '章 标题' + (i + 1) + '\n' + body + (i + 1)).join('\n\n');

test('章号异常阻断与一键处理：重复/跳号/乱序/超出/写满/空章/全部排除/超过 64 KiB', { timeout: 300000 }, async () => {
  const temp = trialTemp(root, 'intake-issues-');
  let launched;
  try {
    const profile = path.join(temp.dir, 'profile');
    seedDesktopFixture(profile);
    launched = await launchIntake(profile);
    const { app, page, errors } = launched;
    const runNew = async (text) => {
      await page.locator('[data-mi-action="change-intake"]').click();
      await page.locator('[data-mi-intake="input"]').click();
      await page.fill('#create-material-text', text);
      await page.locator('[data-mi-action="run-ai"]').click();
      await page.locator('[data-mi-result]').waitFor();
    };
    await openMaterialStep(page, { mode: 'plan20' });
    // 重复章号
    await fillAndRunAi(page, '第一章 重复\n内容一。\n\n第一章 重复\n内容二。');
    await page.locator('[data-mi-result]').waitFor();
    assert.match(await page.locator('.mi-alert[data-issue="duplicate"]').innerText(), /章号重复[\s\S]*第 1 章有 2 项/u);
    await shot(page, '10-duplicate.png');
    await page.locator('[data-mi-action="issue-fix-order"]').click();
    assert.equal(await page.locator('.mi-alert[data-issue]').count(), 0);
    assert.equal(await page.locator('[data-mi-owner="seg-2"]').inputValue(), '2');
    // 跳号
    await runNew('第一章 起\n内容一。\n\n第三章 转\n内容二。');
    assert.match(await page.locator('.mi-alert[data-issue="missing"]').innerText(), /已写章节不连续（缺第 2 章）/u);
    await shot(page, '11-skip.png');
    await page.locator('[data-mi-action="issue-fix-order"]').click();
    assert.equal(await page.locator('.mi-alert[data-issue]').count(), 0);
    // 顺序错乱
    await runNew('第二章 后\n内容一。\n\n第一章 先\n内容二。');
    assert.match(await page.locator('.mi-alert[data-issue="order"]').innerText(), /章节顺序与原文顺序不一致/u);
    await shot(page, '12-order.png');
    await page.locator('[data-mi-action="issue-fix-order"]').click();
    assert.equal(await page.locator('.mi-alert[data-issue]').count(), 0);
    // 超出计划总章数 → 改为 60 章计划
    await runNew(chaptersText(21));
    assert.match(await page.locator('.mi-alert[data-issue="over"]').innerText(), /超出计划总章数[\s\S]*计划总章数（20 章）/u);
    await shot(page, '13-out-of-range.png');
    await page.locator('[data-mi-action="issue-plan-60"]').click();
    assert.equal(await page.locator('.mi-alert[data-issue]').count(), 0);
    assert.match(await page.locator('.mi-overview').innerText(), /计划写作 · 60 章/u);
    assert.equal(await page.locator('[data-mode-summary]').isVisible(), false);
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="info"]').waitFor();
    assert.match(await page.locator('[data-mode-summary]').innerText(), /计划写作 · 60 章 · 带入已有内容/u);
    await page.locator('[data-create-back]').click();
    await page.locator('.step[data-step="material"]').waitFor();

    // 写满计划总章数（新弹窗 20 章计划）
    await closeDialogIfAny(page);
    await openMaterialStep(page, { mode: 'plan20' });
    await fillAndRunAi(page, chaptersText(20));
    await page.locator('[data-mi-result]').waitFor();
    assert.match(await page.locator('.mi-alert[data-issue="full"]').innerText(), /已写满计划总章数/u);
    await shot(page, '14-full.png');
    await page.locator('[data-mi-action="issue-remove-last"]').click();
    assert.equal(await page.locator('.mi-alert[data-issue]').count(), 0);
    assert.match(await page.locator('.mi-overview').innerText(), /已写第 1–19 章 · 从第 20 章续写/u);
    // 空章与排除
    await closeDialogIfAny(page);
    await openMaterialStep(page, { mode: 'free' });
    await fillAndRunAi(page, '第一章 空章\n\n第二章 有内容\n内容。');
    await page.locator('[data-mi-result]').waitFor();
    assert.match(await page.locator('.mi-alert[data-issue="empty"]').innerText(), /空章：第一章 空章[\s\S]*只有标题，没有正文/u);
    await shot(page, '15-preface-empty.png');
    await page.locator('[data-mi-action="issue-remove-empty"]').click();
    assert.match(await page.locator('.mi-alert[data-issue="missing"]').innerText(), /已写章节不连续/u);
    assert.match(await page.locator('[data-mi-raw] .mi-raw-line').nth(0).innerText(), /第 1 章 · 已排除/u);
    await page.locator('[data-mi-action="issue-fix-order"]').click();
    assert.equal(await page.locator('.mi-alert[data-issue]').count(), 0);
    assert.equal(await page.locator('[data-mi-owner="seg-2"]').inputValue(), '1');
    // 全部排除 → 恢复全部章节（恢复后按原文顺序对应消除重复）
    if (!(await page.locator('[data-mi-action="toggle-remove"][data-id="seg-2"]').count())) await page.locator('[data-mi-action="toggle-editor"][data-id="seg-2"]').click();
    await page.locator('[data-mi-action="toggle-remove"][data-id="seg-2"]').click();
    assert.match(await page.locator('.mi-alert[data-issue="no-rows"]').innerText(), /没有可导入的章节/u);
    await page.locator('[data-mi-action="issue-restore-rows"]').click();
    assert.equal(await page.locator('[data-mi-action="issue-remove-empty"]').count(), 1);
    await page.locator('[data-mi-action="issue-remove-empty"]').click();
    assert.equal(await page.locator('.mi-alert[data-issue]').count(), 0);
    // 超过 64 KiB → 改用范本参考
    const huge = '第一章 大章一\n' + 'a'.repeat(30000) + '\n\n第二章 大章二\n' + 'b'.repeat(40000);
    await page.locator('[data-mi-action="change-intake"]').click();
    await page.locator('[data-mi-intake="input"]').click();
    await page.fill('#create-material-text', huge);
    await page.locator('[data-mi-action="run-ai"]').click();
    await page.locator('[data-mi-result]').waitFor();
    assert.match(await page.locator('.mi-alert[data-issue="too-big"]').innerText(), /超过正文续写导入上限 64 KiB/u);
    await shot(page, '16-too-big.png');
    await page.locator('[data-mi-action="issue-to-reference"]').click();
    assert.equal(await page.locator('[name="materialUsage"][value="reference"]').isChecked(), true);
    assert.equal(await page.locator('[data-mi-ai]').count(), 0);
    await page.getByRole('radio', { name: '正文续写', exact: true }).check();
    await page.locator('[data-mi-action="run-ai"]').waitFor();
    assert.equal(await page.locator('[data-mi-result]').count(), 0, '改用范本参考后再切回正文续写需重新识别');
    assert.deepEqual(errors, []);
    await closeDialogIfAny(page);
    await stopApp(app, { force: true });
  } finally {
    await stopApp(launched?.app, { force: true }).catch(() => {});
    temp.cleanup();
  }
});

test('创建后衔接：正式档与自由写作按确认映射写入并锁定第 1–K 章，从第 K+1 章续写，无二次导入弹窗', { timeout: 300000 }, async () => {
  const temp = trialTemp(root, 'intake-create-');
  let launched;
  try {
    const profile = path.join(temp.dir, 'profile');
    seedDesktopFixture(profile);
    launched = await launchIntake(profile);
    const { app, page, errors } = launched;
    const bookOf = (title) => readSnapshot(profile).projects.find((book) => book.title === title);

    // 正式档计划 20 章
    await openMaterialStep(page, { mode: 'plan20' });
    await fillAndRunAi(page, manuscript);
    await page.locator('[data-mi-result]').waitFor();
    await page.locator('[data-mi-preface]').selectOption('merge');
    await page.locator('[data-mi-title="seg-2"]').fill('旧案（确认）');
    await page.locator('[data-mi-title="seg-2"]').press('Tab');
    await page.locator('[data-mi-seg="seg-2"]').filter({ hasText: '旧案（确认）' }).waitFor();
    await shot(page, '17-adjusted-result.png');
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="info"]').waitFor();
    await page.fill('[name="title"]', '正式续写书');
    await page.fill('[name="genre"]', '悬疑');
    await page.fill('[name="premise"]', '查清旧案。');
    await page.locator('#dialog button[type="submit"]').click();
    await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
    let book = await until('正式作品写入', (row) => row && row.chapters.length === 20, { read: () => bookOf('正式续写书') });
    assert.deepEqual(book.chapters.slice(0, 3).map((chapter) => chapter.title), ['第一章 来信', '旧案（确认）', '第三章 真相']);
    assert.deepEqual(book.chapters.slice(0, 3).map((chapter) => chapter.body), [
      '旧稿序言\n\n林岚回到雾港，在旧屋门口发现父亲留下的信。',
      '她沿着码头找到当年的仓库。',
      '父亲承认当年改过记录。',
    ]);
    for (const chapter of book.chapters.slice(0, 3)) {
      assert.equal(chapter.state, '已完成');
      assert.equal(chapter.imported?.locked, true);
      assert.equal(chapter.imported.sourceId, 'material:' + book.material.sections.find((section) => section.chapterId === chapter.id)?.id);
      assert.equal(chapter.imported.initialFingerprint, fingerprint(chapter.body));
    }
    assert.deepEqual(book.material.sections.map((section) => section.chapterId), book.chapters.slice(0, 3).map((chapter) => chapter.id));
    assert.equal(book.material.preface.mode, 'merge');
    assert.equal(book.chapters[3].body, '');
    assert.equal(book.chapters[3].imported, undefined);
    assert.equal(readSnapshot(profile).chapterId, book.chapters[3].id, '创建后定位到第 K+1 章');
    await page.locator('.topbar').waitFor();
    await page.locator('.nav [data-value="workbench"]').click().catch(() => {});
    await page.locator('#chapter-heading').waitFor();
    assert.match(await page.locator('#chapter-heading').innerText(), /第 4 章/u);
    await shot(page, '18-formal-handoff.png');
    await page.locator('.chapter-tab[data-value="' + book.chapters[0].id + '"]').click();
    await page.locator('#chapter-heading').filter({ hasText: '第一章 来信' }).waitFor();
    assert.equal(await page.locator('.wb-body-title-row .imported-badge').isVisible(), true, '已导入章节在写作台标题行标注作者导入 · 受保护');

    // 自由写作
    await openMaterialStep(page, { mode: 'free' });
    await fillAndRunAi(page, manuscript);
    await page.locator('[data-mi-result]').waitFor();
    await page.locator('[data-create-next]').click();
    await page.locator('.step[data-step="info"]').waitFor();
    await page.fill('[name="title"]', '自由续写书');
    await page.fill('[name="genre"]', '悬疑');
    await page.locator('#dialog button[type="submit"]').click();
    await page.waitForFunction(() => !document.querySelector('#dialog[open]'));
    assert.equal(await page.locator('#dialog[open]').count(), 0, '自由写作创建后不再弹二次导入弹窗');
    const free = await until('自由作品写入', (row) => row && row.chapters.length === 4, { read: () => bookOf('自由续写书') });
    assert.deepEqual(free.chapters.slice(0, 3).map((chapter) => chapter.imported?.locked), [true, true, true]);
    assert.ok(free.chapters.slice(0, 3).every((chapter) => chapter.state === '已完成' && chapter.body.length > 0));
    assert.equal(free.chapters[3].title, '第 4 章');
    assert.equal(free.chapters[3].body, '');
    assert.equal(free.chapters[3].imported, undefined);
    assert.deepEqual(free.material.sections.map((section) => section.chapterId), free.chapters.slice(0, 3).map((chapter) => chapter.id));
    assert.equal(readSnapshot(profile).chapterId, free.chapters[3].id, '自由写作从第 K+1 章继续写');
    await page.locator('.topbar').waitFor();
    await page.locator('#chapter-heading').filter({ hasText: '第 4 章' }).waitFor();
    await shot(page, '19-free-handoff.png');
    await page.locator('.chapter-tab[data-value="' + free.chapters[0].id + '"]').click();
    await page.locator('#chapter-heading').filter({ hasText: '第一章 来信' }).waitFor();
    await page.locator('.paper').waitFor();
    assert.equal(await page.locator('.wb-body-title-row .imported-badge').isVisible(), true, '自由写作导入章节同样锁定');
    assert.match(await page.locator('.paper').innerText(), /林岚回到雾港，在旧屋门口发现父亲留下的信。/u, '纸面正文来自确认映射');
    await shot(page, '20-free-locked-chapter.png');
    assert.deepEqual(errors, []);
    await stopApp(app, { force: true });
  } finally {
    await stopApp(launched?.app, { force: true }).catch(() => {});
    temp.cleanup();
  }
});

test('1424/1100/960/760 布局核对与截图：无横向溢出、无 <13px 可见文字、无禁用词', { timeout: 300000 }, async () => {
  const temp = trialTemp(root, 'intake-layout-');
  let launched;
  try {
    const profile = path.join(temp.dir, 'profile');
    seedDesktopFixture(profile);
    launched = await launchIntake(profile);
    const { app, page, errors } = launched;
    const checkLayout = async (label) => {
      const result = await page.evaluate(() => {
        const dialog = document.getElementById('dialog');
        const visible = (el) => { const rect = el.getBoundingClientRect(); const style = getComputedStyle(el); return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'; };
        const small = [];
        for (const el of dialog.querySelectorAll('*')) {
          if (!visible(el)) continue;
          const hasText = [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
          if (!hasText) continue;
          const size = parseFloat(getComputedStyle(el).fontSize);
          if (size < 13) small.push({ tag: el.tagName, cls: String(el.className).slice(0, 40), size, text: el.textContent.trim().slice(0, 20) });
        }
        const outside = [];
        for (const el of dialog.querySelectorAll('*')) {
          if (!visible(el)) continue;
          const rect = el.getBoundingClientRect();
          if (rect.right > innerWidth + 1 || rect.left < -1) outside.push({ tag: el.tagName, cls: String(el.className).slice(0, 40), right: Math.round(rect.right), left: Math.round(rect.left) });
        }
        const body = dialog.querySelector('.dialog-body');
        return { small, outside: outside.slice(0, 8), bodyOverflow: body.scrollWidth > body.clientWidth + 1, docOverflow: document.documentElement.scrollWidth > innerWidth + 1, width: innerWidth, dialogWidth: Math.round(dialog.getBoundingClientRect().width) };
      });
      assert.deepEqual(result.small, [], label + ' 存在小于 13px 的可见文字');
      assert.deepEqual(result.outside, [], label + ' 元素溢出视口');
      assert.equal(result.bodyOverflow, false, label + ' 弹窗横向溢出');
      assert.equal(result.docOverflow, false, label + ' 页面横向溢出');
    };
    for (const width of [1424, 1100, 960, 760]) {
      await app.evaluate(({ BrowserWindow }, w) => { const win = BrowserWindow.getAllWindows()[0]; win.setContentSize(w, 921); }, width);
      await page.waitForFunction((w) => innerWidth === w, width);
      await openMaterialStep(page, { mode: 'free' });
      // 初始入口（只两个入口）
      await page.locator('[data-mi-action="change-intake"]').click();
      await page.locator('[data-mi-intake]').first().waitFor();
      await checkLayout(width + ' 入口');
      await shot(page, width + '-entry.png');
      await page.locator('[data-mi-intake="input"]').click();
      await page.fill('#create-material-text', manuscript);
      await checkLayout(width + ' 直接输入');
      await shot(page, width + '-input.png');
      // 导入 TXT 文件视图
      await page.locator('[data-mi-action="change-intake"]').click();
      await page.locator('[data-mi-intake="file"]').click();
      await checkLayout(width + ' 导入 TXT');
      await shot(page, width + '-file.png');
      await page.locator('[data-mi-action="change-intake"]').click();
      await page.locator('[data-mi-intake="input"]').click();
      await page.locator('[data-mi-action="run-ai"]').click();
      await page.locator('[data-mi-result]').waitFor();
      await checkLayout(width + ' AI 结果');
      const stepText = await page.locator('.step[data-step="material"]').innerText();
      assert.doesNotMatch(stepText, /土壤|农作物|生长|修剪|待审稿|待审阅|通过审阅|退回重写|微调待审稿|收口本批|审阅|定稿|粘贴|我已核对|我知道/u);
      assert.equal(await page.locator('.step[data-step="material"] input[type="checkbox"]').count(), 0);
      await shot(page, width + '-ai-result.png');
      // 无标题切分提示
      await page.locator('[data-mi-action="change-intake"]').click();
      await page.locator('[data-mi-intake="input"]').click();
      await page.fill('#create-material-text', ['林岚回到雾港，在旧屋门口发现父亲留下的信，信封已经发黄。', '——', '她沿着码头找到当年的仓库，里面堆着旧账本和潮汐记录。', '***', '父亲承认当年改过记录，父女在雨夜把旧案重新翻开。'].join('\n'));
      await page.locator('[data-mi-action="run-ai"]').click();
      await page.locator('[data-mi-no-title]').waitFor();
      await checkLayout(width + ' 无标题提示');
      await shot(page, width + '-no-title.png');
      // 范本参考极简页
      await page.getByRole('radio', { name: '范本参考', exact: true }).check();
      await checkLayout(width + ' 范本参考');
      assert.equal(await page.locator('[data-mi-ai]').count(), 0);
      await shot(page, width + '-reference.png');
      await closeDialogIfAny(page);
    }
    assert.deepEqual(errors, []);
    await stopApp(app, { force: true });
  } finally {
    await stopApp(launched?.app, { force: true }).catch(() => {});
    temp.cleanup();
  }
});
