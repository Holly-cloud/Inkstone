// 正文与输入框粘贴验收：只读提示、右键菜单、多行/富文本/仅 HTML 清理、选区、撤销与保存同步。
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { trialArgs, trialEnv } from '../../src/desktop/trial/paths.mjs';
import { openHomeProject, seedDesktopFixture } from '../fixtures/desktop-work.mjs';
import { formalProject } from '../../src/project/formal-production.js';
import { readBody } from './helpers/body-view.mjs';

const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const ELECTRON = (await import('electron')).default;
const ARTIFACTS = join(ROOT, 'tests', 'artifacts', 'paste-1424x921');

test('正文与输入框粘贴', { timeout: 180000 }, async () => {
  const { dir, cleanup } = trialTemp(ROOT, 'paste-e2e-');
  const profile = join(dir, 'profile');
  const fallback = join(dir, 'fallback');
  const formal = formalProject({ title: '粘贴验收 · 正式档', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  formal.production.phase = 'ready';
  formal.production.plan = { planVersion: 0, status: 'confirmed', segments: [], outlines: formal.chapters.map((chapter, index) => ({ id: chapter.id, day: index + 1, placeId: 'port', povId: 'lead', mustDeliver: '完成本章预定结果', hold: '暂不揭晓', actions: [] })) };
  formal.chapters[0].body = '正式原有正文。\n\n第二段。';
  formal.chapters[0].state = '写作中';
  formal.chapters[0].version = 2;
  seedDesktopFixture(profile, [formal]);
  const readBook = (title) => {
    const db = new DatabaseSync(join(profile, 'writing.sqlite'), { readOnly: true });
    try {
      const data = JSON.parse(db.prepare('SELECT snapshot FROM workspace WHERE id=1').get().snapshot);
      return data.projects.find((book) => book.title === title);
    } finally { db.close(); }
  };
  const until = async (check, label, timeout = 8000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try { const value = check(); if (value) return value; } catch {}
      await new Promise((done) => setTimeout(done, 50));
    }
    throw new Error('等待超时：' + label);
  };
  let app;
  let consoleErrors = [];
  try {
    app = await electron.launch({ executablePath: ELECTRON, args: [...trialArgs({ root: ROOT, profile, fallback }), '--inkstone-test-transports'], cwd: ROOT, env: trialEnv(process.env, fallback), timeout: 90000 });
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1424, 921));
    page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    page.on('pageerror', (error) => consoleErrors.push(String(error)));
    await page.waitForSelector('.home', { timeout: 30000 });
    await page.waitForFunction(() => innerWidth === 1424 && innerHeight === 921);
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const bound = win.webContents;
      globalThis.__pasteMenus = [];
      globalThis.__pasteListeners = bound.listenerCount('context-menu');
    });
    assert.equal(await app.evaluate(() => globalThis.__pasteListeners), 1, '主进程注册了右键菜单');
    await app.evaluate(({ Menu }) => {
      const original = Menu.buildFromTemplate;
      Menu.buildFromTemplate = function (template) {
        const menu = original.call(Menu, template);
        menu.popup = function () {
          globalThis.__pasteMenus.push(template.map((item) => item.type === 'separator' ? { type: 'separator' } : { label: item.label, role: item.role, enabled: item.enabled }));
        };
        return menu;
      };
    });
    const takeMenus = () => app.evaluate(() => globalThis.__pasteMenus.splice(0));
    const writeClipboard = (text) => app.evaluate(async ({ clipboard }, value) => { await clipboard.writeText(value); }, text);
    const writeRichClipboard = (data) => app.evaluate(async ({ clipboard, ClipboardItem }, parts) => {
      const item = {};
      for (const [type, value] of Object.entries(parts)) item[type] = new Blob([value], { type });
      await clipboard.write([new ClipboardItem(item)]);
    }, data);
    const pressPaste = async () => { await page.keyboard.press('Control+V'); await page.waitForTimeout(150); };
    const area = page.locator('#manuscript');
    const reading = page.locator('.paper-prose');
    const value = () => readBody(page);
    const collect = (root) => {
      const entries = [];
      const walk = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType === 3) entries.push({ node: child, len: child.nodeValue.length, text: true });
          else if (child.nodeType === 1 && child.tagName === 'BR') entries.push({ node: child, len: 1, text: false });
          else if (child.nodeType === 1) walk(child);
        }
      };
      walk(root);
      return entries;
    };
    const selection = () => area.evaluate((root) => {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return null;
      const entries = [];
      const walk = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType === 3) entries.push({ node: child, len: child.nodeValue.length, text: true });
          else if (child.nodeType === 1 && child.tagName === 'BR') entries.push({ node: child, len: 1, text: false });
          else if (child.nodeType === 1) walk(child);
        }
      };
      walk(root);
      const measure = (node, offset) => {
        const probe = document.createRange();
        probe.selectNodeContents(root);
        probe.setEnd(node, offset);
        let count = 0;
        const countNode = (current) => {
          for (const child of current.childNodes ?? []) {
            if (child.nodeType === 3) count += child.nodeValue.length;
            else if (child.nodeType === 1 && child.tagName === 'BR') count += 1;
            else if (child.nodeType === 1) countNode(child);
          }
        };
        countNode(probe.cloneContents());
        return count;
      };
      const range = sel.getRangeAt(0);
      return [measure(range.startContainer, range.startOffset), measure(range.endContainer, range.endOffset)];
    });
    const placeCaret = (start, end = start) => area.evaluate((root, [s, e]) => {
      root.focus();
      const entries = [];
      const walk = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType === 3) entries.push({ node: child, len: child.nodeValue.length, text: true });
          else if (child.nodeType === 1 && child.tagName === 'BR') entries.push({ node: child, len: 1, text: false });
          else if (child.nodeType === 1) walk(child);
        }
      };
      walk(root);
      const locate = (offset) => {
        let passed = 0;
        for (const entry of entries) {
          if (offset <= passed + entry.len) {
            if (entry.text) return [entry.node, Math.max(0, offset - passed)];
            const parent = entry.node.parentNode;
            return [parent, [...parent.childNodes].indexOf(entry.node) + (offset > passed ? 1 : 0)];
          }
          passed += entry.len;
        }
        const last = entries.at(-1);
        if (last) {
          if (last.text) return [last.node, last.node.nodeValue.length];
          const parent = last.node.parentNode;
          return [parent, [...parent.childNodes].indexOf(last.node) + 1];
        }
        return [root, 0];
      };
      const head = locate(s), tail = locate(e);
      const range = document.createRange();
      range.setStart(head[0], head[1]);
      range.setEnd(tail[0], tail[1]);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }, [start, end]);
    const waitSaved = async (body, label) => {
      await until(() => readBook('雾港来信').chapters[0]?.body === body, label);
    };

    await openHomeProject(page, '雾港来信');
    await page.locator('.nav [data-value="workbench"]').click();
    await reading.waitFor();
    const original = await value();
    assert.equal(await page.locator('#manuscript').getAttribute('contenteditable'), 'true', '默认打开正文即可直接编辑');

    // 默认直接可编辑：普通多行粘贴、选区替换、撤销与保存同步，不需要先进入编辑模式。
    await placeCaret(0);
    await writeClipboard('第一笔\r\n第二笔\r\n第三笔');
    await pressPaste();
    const first = '第一笔\n第二笔\n第三笔' + original;
    assert.equal(await value(), first, '普通多行粘贴按纯文本写入');
    assert.deepEqual(await selection(), [11, 11], '粘贴后光标落在新文本之后');
    await waitSaved(first, '首段多行粘贴未落盘');
    assert.match(await page.textContent('[data-saved]'), /已保存到本地/);
    await page.waitForTimeout(200);

    await placeCaret(0, 3);
    await writeClipboard('替换段\r\n续行');
    await pressPaste();
    const replaced = '替换段\n续行' + first.slice(3);
    assert.equal(await value(), replaced, '粘贴替换选区');
    assert.deepEqual(await selection(), [6, 6]);
    await waitSaved(replaced, '选区替换未落盘');
    await page.waitForTimeout(200);

    await placeCaret(0);
    await page.keyboard.press('Control+Z');
    await page.waitForTimeout(200);
    assert.equal(await value(), first, '撤销恢复到替换前');
    await waitSaved(first, '撤销后未同步');
    await page.keyboard.press('Control+Y');
    await page.waitForTimeout(200);
    assert.equal(await value(), replaced, '重做恢复替换结果');
    await waitSaved(replaced, '重做后未同步');

    // 富文本带纯文本：按纯文本写入，不夹带标签；只剩 HTML：抽取正文段落与换行。
    await placeCaret(0);
    await writeRichClipboard({ 'text/plain': '纯文本甲\r\n纯文本乙', 'text/html': '<b>HTML加粗</b><p>HTML段</p>' });
    await pressPaste();
    const rich = '纯文本甲\n纯文本乙' + replaced;
    assert.equal(await value(), rich, '富文本粘贴只写纯文本');
    assert.deepEqual(await selection(), [9, 9]);
    assert.equal((await value()).includes('HTML加粗'), false);
    await waitSaved(rich, '富文本粘贴未落盘');
    await page.waitForTimeout(200);

    await placeCaret(0);
    await writeRichClipboard({ 'text/html': '<meta charset="utf-8"><style>p{color:red}</style><p>第一段 <b>加粗</b></p><p>第二段<br>换行</p><script>alert(1)</script>' });
    await pressPaste();
    const htmlText = '第一段 加粗\n\n第二段\n换行';
    const html = htmlText + rich;
    assert.equal(await value(), html, '仅 HTML 剪贴板回退为清理后的纯文本');
    assert.deepEqual(await selection(), [htmlText.length, htmlText.length]);
    for (const junk of ['<', 'color:red', 'alert(1)', '加粗</']) assert.equal(html.includes(junk), false, junk);
    await waitSaved(html, 'HTML 回退粘贴未落盘');
    await page.waitForTimeout(200);

    await placeCaret(0);
    await writeClipboard('空\u00A0格\u200B\uFEFF止');
    await pressPaste();
    const cleaned = '空 格止' + html;
    assert.equal(await value(), cleaned, '清理不换行空格与不可见字符');
    await waitSaved(cleaned, '清理粘贴未落盘');
    await page.waitForTimeout(200);
    await page.keyboard.press('Control+Z');
    await page.waitForTimeout(200);
    assert.equal(await value(), html, '清理粘贴可撤销');
    await waitSaved(html, '清理粘贴撤销后未同步');

    // 可编辑正文的右键菜单包含完整编辑项，粘贴角色可执行。
    await area.click({ button: 'right', position: { x: 30, y: 30 } });
    const editableMenu = (await takeMenus()).at(-1);
    assert.deepEqual(editableMenu.map((item) => item.role ?? '-'), ['undo', 'redo', '-', 'cut', 'copy', 'paste', '-', 'selectAll']);
    assert.equal(editableMenu.find((item) => item.role === 'paste').enabled, true);
    assert.equal(editableMenu.find((item) => item.role === 'paste').label, '粘贴');
    await placeCaret(0);
    await writeClipboard('菜单粘贴');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.paste());
    await page.waitForTimeout(150);
    const viaMenu = '菜单粘贴' + html;
    assert.equal(await value(), viaMenu, '菜单粘贴角色写入正文');
    await waitSaved(viaMenu, '菜单粘贴未落盘');
    await page.waitForTimeout(200);

    // 重新载入后正文仍一致。
    await page.reload();
    await page.waitForSelector('.home', { timeout: 30000 });
    await openHomeProject(page, '雾港来信');
    await page.locator('.nav [data-value="workbench"]').click();
    await page.locator('.paper-prose').waitFor();
    assert.equal(await value(), viaMenu, '重载后粘贴内容仍在');

    // 助手输入框可以粘贴多行并在重绘前保持焦点。
    await page.locator('.assistant-ball').click();
    await page.waitForSelector('#assistant-input');
    await writeClipboard('助手甲\r\n助手乙');
    await page.locator('#assistant-input').evaluate((el) => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); });
    await pressPaste();
    const assistantValue = await page.locator('#assistant-input').inputValue();
    assert.ok(assistantValue.endsWith('助手甲\n助手乙'), assistantValue);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'assistant-input');
    await page.locator('#tool-dock [data-action="close-dock"]').click();
    await page.waitForSelector('#tool-dock', { state: 'detached' });

    // 单行输入框：粘贴换行按 Chromium 规则折成空格。
    await page.locator('.wb-body-tools [data-action="edit-chapter"]').click();
    await page.waitForSelector('#dialog[open] [name="title"]');
    const title = page.locator('#dialog[open] [name="title"]');
    await title.evaluate((el) => { el.focus(); el.select(); });
    await writeClipboard('粘贴标题\r\n第二行');
    await pressPaste();
    assert.equal(await title.inputValue(), '粘贴标题 第二行', '单行输入框换行折成空格');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#dialog[open]'));

    // 正式档正文同样默认可直接编辑和粘贴，不需要先点编辑按钮。
    await page.locator('.brand').click();
    await page.waitForSelector('.home');
    await openHomeProject(page, '粘贴验收 · 正式档');
    await page.locator('.nav [data-value="workbench"]').click();
    await reading.waitFor();
    assert.equal(await page.locator('#manuscript').getAttribute('contenteditable'), 'true', '正式档正文默认可直接编辑');
    await placeCaret(0);
    await writeClipboard('正式直接粘贴甲\r\n正式直接粘贴乙');
    await pressPaste();
    const formalBody = '正式直接粘贴甲\n正式直接粘贴乙正式原有正文。\n\n第二段。';
    assert.equal(await value(), formalBody, '正式档正文直接粘贴成功');
    await until(() => readBook('粘贴验收 · 正式档').chapters[0].body === formalBody, '正式档正文直接粘贴未保存');
    assert.equal(await value(), formalBody);

    assert.deepEqual(consoleErrors, [], '页面无控制台错误');
  } finally {
    try { await app?.close(); } catch {}
    await new Promise((done) => setTimeout(done, 500));
    cleanup();
  }
});
