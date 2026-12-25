// 真实 Electron 应用：高级设置宽面板、云端登录、开发者模式、数据管理与危险确认、更新与键盘可访问性。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trialTemp } from '../fixtures/trial-temp.mjs';
import { seedDesktopFixture, openHomeProject } from '../fixtures/desktop-work.mjs';
import { cleanEnv, launchDesktop, stopApp } from './helpers/desktop-session.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = path.join(root, 'tests', 'artifacts', 'advanced-settings-impl');
fs.mkdirSync(shots, { recursive: true });
const currentVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const [major, minor, patch] = currentVersion.split('.').map(Number);
const nextVersion = [major, minor, patch + 1].join('.');
const { dir, cleanup } = trialTemp(root, 'advanced-settings-e2e-');
const profile = path.join(dir, 'profile');
seedDesktopFixture(profile);

const manifestFor = (version) => ({
  channel: 'stable', version,
  url: 'https://cnb.cool/Holly-Cloud/Inkstone/-/releases/download/v' + version + '/Inkstone-Setup-' + version + '-x64.exe',
  size: 123456789, sha256: 'a'.repeat(64),
  publishedAt: '2026-12-16T12:00:00.000Z', notes: '示例更新说明',
});

async function startStub() {
  const state = {
    login: { kind: 'ok', delay: 0 },
    update: { kind: 'manifest', version: currentVersion },
  };
  const sockets = new Set();
  const server = createServer(async (req, res) => {
    req.resume();
    const send = (status, payload) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
    };
    if (req.url === '/update/latest.json') {
      if (state.update.kind === '403') { res.writeHead(403).end(); return; }
      send(200, manifestFor(state.update.version));
      return;
    }
    if (req.url === '/v1/auth/login' && req.method === 'POST') {
      if (state.login.delay) await new Promise((resolve) => setTimeout(resolve, state.login.delay));
      if (state.login.kind === 'fail') { send(401, { error: { code: 'unauthorized', message: 'bad credentials' } }); return; }
      const now = Date.now();
      send(200, {
        accessToken: 'stub-access-token', refreshToken: 'stub-refresh-token',
        accessExpiresAt: new Date(now + 86400000).toISOString(), refreshExpiresAt: new Date(now + 7 * 86400000).toISOString(),
        account: { id: 'acc_advanced', username: state.login.username || 'synthetic-author', app: 'inkstone', status: 'active' },
      });
      return;
    }
    if (req.url === '/v1/models') {
      send(200, { models: [
        { id: 'wr-01', displayName: '纸间写作', vendorModel: 'ink-pro', service: 'deepseek', enabled: true },
        { id: 'wr-02', displayName: '快速校对', vendorModel: 'ink-fast', service: 'deepseek', enabled: true },
      ] });
      return;
    }
    if (req.url === '/v1/auth/logout' && req.method === 'POST') { send(200, {}); return; }
    res.writeHead(404).end();
  });
  server.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    base: 'http://127.0.0.1:' + server.address().port,
    state,
    close: () => new Promise((resolve) => { for (const socket of sockets) socket.destroy(); server.close(() => resolve()); }),
  };
}

const inspectDialog = (page) => page.evaluate(() => {
  const dialog = document.querySelector('#dialog[open]');
  if (!dialog) return { missing: true };
  const visible = (el) => {
    if (el.closest('.sr-only')) return false;
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  };
  const label = (el) => (typeof el.className === 'string' && el.className.trim() ? el.className.trim().split(/\s+/).slice(0, 2).join('.') : el.tagName.toLowerCase());
  const small = [], clipped = [];
  for (const el of dialog.querySelectorAll('*')) {
    const own = [...el.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent.trim()).join('');
    if (!own || !visible(el)) continue;
    const style = getComputedStyle(el);
    const size = parseFloat(style.fontSize);
    if (size < 12.9) small.push({ text: own.slice(0, 24), size, el: label(el) });
    const textOverflow = style.textOverflow === 'ellipsis';
    const clipsX = /^(hidden|clip)$/.test(style.overflowX) && !textOverflow && el.scrollWidth > el.clientWidth + 1;
    const clipsY = /^(hidden|clip)$/.test(style.overflowY) && !textOverflow && el.scrollHeight > el.clientHeight + 1 && style.whiteSpace !== 'nowrap';
    if (clipsX || clipsY) clipped.push({ text: own.slice(0, 24), el: label(el), axis: clipsX ? 'x' : 'y', scroll: [el.scrollWidth, el.scrollHeight], client: [el.clientWidth, el.clientHeight] });
  }
  const overflow = [];
  for (const selector of ['#dialog[open]', '.adv-panel', '.adv-body', '.adv-top-grid', '.adv-card', '.adv-foot', '.adv-confirm-panel', '.adv-confirm-body']) {
    for (const el of dialog.querySelectorAll(selector)) {
      if (!visible(el)) continue;
      const style = getComputedStyle(el);
      if (el.scrollWidth > el.clientWidth + 1 && /^(auto|scroll|hidden|clip)$/.test(style.overflowX)) overflow.push({ selector, scroll: el.scrollWidth, client: el.clientWidth });
    }
  }
  const rect = dialog.getBoundingClientRect();
  const body = dialog.querySelector('.adv-body');
  const foot = dialog.querySelector('.adv-foot');
  const confirm = dialog.querySelector('[role="alertdialog"]');
  return {
    rect: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
    docOverflow: document.documentElement.scrollWidth - innerWidth,
    small: small.slice(0, 12), clipped: clipped.slice(0, 12), overflow,
    body: body ? { scrollHeight: body.scrollHeight, clientHeight: body.clientHeight } : null,
    footerBottom: foot ? foot.getBoundingClientRect().bottom : null,
    confirm: confirm ? { w: confirm.getBoundingClientRect().width, h: confirm.getBoundingClientRect().height } : null,
  };
});

async function assertClean(page, label) {
  const result = await inspectDialog(page);
  assert.ok(!result.missing, label + ' 弹窗存在');
  assert.ok(result.docOverflow <= 1, label + ' 文档无横向溢出：' + JSON.stringify(result));
  assert.deepEqual(result.overflow, [], label + ' 面板无横向溢出：' + JSON.stringify(result.overflow));
  assert.deepEqual(result.small, [], label + ' 无小于 13px 的可见文字：' + JSON.stringify(result.small));
  assert.deepEqual(result.clipped, [], label + ' 无文字裁切：' + JSON.stringify(result.clipped));
  return result;
}

const shot = (page, name) => page.screenshot({ path: path.join(shots, name), animations: 'disabled' });
const settings = (page) => page.locator('#dialog[open][data-advanced="1"]');

async function openSettings(page) {
  await page.locator('.top-actions [data-action="model-settings"]').click();
  await settings(page).waitFor();
  await settings(page).locator('.adv-panel').waitFor();
  await page.waitForTimeout(220);
}

async function closeSettings(page) {
  const dialog = settings(page);
  if (await dialog.count()) {
    await dialog.locator('.adv-head [data-action="close-dialog"]').click();
    await page.locator('#dialog[open]').waitFor({ state: 'detached' });
  }
}

const stub = await startStub();
const { app, page } = await launchDesktop({
  root, profile, mode: 'app', timeout: 60000,
  env: cleanEnv({ INKSTONE_UPDATE_BASE_URL: stub.base }),
});
page.setDefaultTimeout(15000);
const report = {};
try {
  await page.locator('.home').waitFor({ timeout: 30000 });
  await page.setViewportSize({ width: 1424, height: 900 });
  await openHomeProject(page, '雾港来信');
  await page.locator('.topbar').waitFor();
  await page.waitForTimeout(250);

  // 1424 默认态：尺寸、双栏、真实线路与固定底栏
  await openSettings(page);
  const dialog = settings(page);
  await dialog.locator('[data-update-cloud]').waitFor();
  await page.waitForFunction(() => document.querySelector('#dialog[open] [data-update-cloud]')?.textContent.includes('已是最新'));
  report['1424-default'] = await assertClean(page, '1424 默认');
  assert.ok(Math.abs(report['1424-default'].rect.w - 1000) <= 1, '面板宽 1000：' + JSON.stringify(report['1424-default'].rect));
  assert.ok(Math.abs(report['1424-default'].rect.h - 800) <= 1, '面板高 800：' + JSON.stringify(report['1424-default'].rect));
  assert.ok(report['1424-default'].rect.x >= 0 && report['1424-default'].rect.x + report['1424-default'].rect.w <= 1424);
  assert.ok(report['1424-default'].rect.y >= 0 && report['1424-default'].rect.y + report['1424-default'].rect.h <= 900);
  assert.ok(report['1424-default'].body.scrollHeight <= report['1424-default'].body.clientHeight + 1, '默认态首屏无需滚动');
  const lineRows = dialog.locator('.adv-line-row');
  assert.ok(await lineRows.count() >= 2, '展示真实线路数据');
  const linesText = await dialog.locator('.adv-card').first().innerText();
  assert.match(linesText, /Pa 线路/u);
  assert.match(linesText, /BL 线路/u);
  assert.match(linesText, /https:\/\/cf\.api\.fan/u);
  assert.match(linesText, /https:\/\/buliangrenai\.com/u);
  assert.match(linesText, /本机密钥|云端线路/u);
  assert.equal(await dialog.locator('[data-action="open-model-page"]').count(), 1);
  const modelStatus = await page.evaluate(() => window.zhijianDesktop.modelStatus());
  assert.equal(await dialog.locator('.adv-warning', { hasText: '模型设置里没有可用模型' }).count(), modelStatus.value.mode === 'live' ? 0 : 1);
  assert.match(await dialog.locator('.adv-foot').innerText(), new RegExp('v' + currentVersion.replace(/\./gu, '\\.'), 'u'));
  assert.match(await dialog.locator('[data-update-cloud]').innerText(), /已是最新/u);
  assert.equal(await dialog.locator('[data-action="toggle-data-manage"]').getAttribute('aria-expanded'), 'false', '数据管理默认折叠');
  assert.equal(await dialog.locator('#adv-data-body').isHidden(), true);
  assert.equal(await dialog.locator('#developer-mode').isChecked(), true);
  assert.match(await dialog.locator('.adv-switch-state').innerText(), /已开启/u);
  assert.match(await dialog.locator('.adv-data-section').count() ? 'has-data' : 'no-data', /has-data/u);
  await shot(page, '1424-default.png');

  // 键盘焦点循环与可见焦点
  assert.equal(await dialog.evaluate((node) => node.querySelector('.adv-close') === document.activeElement), true, '打开后焦点落在关闭按钮');
  await page.keyboard.press('Shift+Tab');
  const wrappedLast = await dialog.evaluate((node) => {
    const focusables = [...node.querySelectorAll('.adv-panel button:not([disabled]), .adv-panel input:not([disabled]), .adv-panel summary')].filter((el) => !el.closest('[hidden]') && el.getClientRects().length);
    return { isLast: document.activeElement === focusables[focusables.length - 1], focusVisible: document.activeElement.matches(':focus-visible'), outline: getComputedStyle(document.activeElement).outlineStyle, width: getComputedStyle(document.activeElement).outlineWidth };
  });
  assert.equal(wrappedLast.isLast, true, 'Shift+Tab 从首项回绕到末项');
  assert.equal(wrappedLast.focusVisible, true, '键盘焦点可见');
  assert.equal(wrappedLast.outline, 'solid');
  assert.notEqual(wrappedLast.width, '0px');
  await page.keyboard.press('Tab');
  assert.equal(await dialog.evaluate((node) => node.querySelector('.adv-close') === document.activeElement), true, 'Tab 从末项回绕到首项');

  // 检查更新：已是最新
  await dialog.locator('[data-action="update-check"]').click();
  const latestPanel = page.locator('#dialog[open][data-update="1"]');
  await latestPanel.waitFor();
  await latestPanel.getByRole('heading', { name: '已是最新版本', exact: true }).waitFor();
  assert.equal(await page.locator('#dialog[data-advanced]').count(), 0, '更新面板不残留宽面板标记');
  await latestPanel.locator('.dialog-actions [data-action="close-dialog"]').click();
  await page.locator('#dialog[open]').waitFor({ state: 'detached' });

  // 云端账号：未登录校验、失败、连接异常、登录中、成功与模型列表、退出
  await openSettings(page);
  await dialog.locator('.adv-card').nth(1).waitFor();
  const cloud = dialog.locator('.adv-card').nth(1);
  assert.match(await cloud.innerText(), /未登录/u);
  await cloud.locator('[data-action="cloud-login"]').click();
  const loginError = cloud.locator('[data-login-error]');
  await loginError.waitFor();
  assert.equal(await loginError.innerText(), '请填写用户名和密码。');
  assert.equal(await cloud.locator('[name="cloud-username"]').getAttribute('aria-invalid'), 'true');
  assert.equal(await cloud.evaluate((node) => node.querySelector('[name="cloud-username"]') === document.activeElement), true);

  await cloud.locator('[name="cloud-server"]').fill(stub.base);
  await cloud.locator('[name="cloud-username"]').fill('synthetic-author');
  await cloud.locator('[name="cloud-password"]').fill('wrong-password');
  stub.state.login = { kind: 'fail', delay: 0 };
  await cloud.locator('[data-action="cloud-login"]').click();
  await page.waitForFunction(() => document.querySelector('[data-login-error]')?.textContent.includes('用户名或密码不正确'));
  assert.equal(await cloud.locator('[data-login-error]').isVisible(), true);
  assert.equal(await cloud.locator('[name="cloud-server"]').inputValue(), stub.base, '失败保留服务地址');
  assert.equal(await cloud.locator('[name="cloud-username"]').inputValue(), 'synthetic-author', '失败保留用户名');
  assert.equal(await cloud.locator('[data-action="cloud-login"]').isEnabled(), true);
  assert.equal(await cloud.locator('[data-action="cloud-login"]').innerText(), '登录云端');

  await cloud.locator('[name="cloud-server"]').fill('http://127.0.0.1:1');
  await cloud.locator('[name="cloud-password"]').fill('secret-pass');
  await cloud.locator('[data-action="cloud-login"]').click();
  await page.waitForFunction(() => /连不上云端服务/u.test(document.querySelector('[data-login-error]')?.textContent || ''));
  assert.equal(await cloud.locator('[data-login-error]').isVisible(), true, '连接异常显示实际原因');
  assert.equal(await cloud.locator('[name="cloud-username"]').inputValue(), 'synthetic-author');

  await cloud.locator('[name="cloud-server"]').fill(stub.base);
  stub.state.login = { kind: 'ok', delay: 500, username: 'synthetic-author' };
  await cloud.locator('[data-action="cloud-login"]').click();
  await page.waitForFunction(() => {
    const button = document.querySelector('[data-action="cloud-login"]');
    return button && button.disabled && button.textContent.includes('正在登录');
  });
  assert.equal(await cloud.locator('[name="cloud-username"]').isDisabled(), true, '登录中禁用表单');
  await dialog.locator('[data-action="cloud-logout"]').waitFor();
  const accountText = await cloud.innerText();
  assert.match(accountText, /已登录/u);
  assert.match(accountText, /synthetic-author/u);
  assert.ok(accountText.includes(stub.base));
  assert.equal((accountText.match(new RegExp(stub.base.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'gu')) || []).length, 1, '已登录态不重复展示服务地址');
  const modelsDetails = cloud.locator('.adv-models');
  assert.equal(await modelsDetails.getAttribute('open') !== null, true);
  assert.match(await modelsDetails.locator('summary').innerText(), /云端模型\s*2 个/u);
  assert.ok((await modelsDetails.innerText()).includes('纸间写作 · ink-pro'));
  assert.ok((await modelsDetails.innerText()).includes('服务端模型 wr-01 · deepseek'));
  await modelsDetails.locator('summary').click();
  assert.equal(await modelsDetails.getAttribute('open'), null, '云端模型列表可折叠');
  await modelsDetails.locator('summary').click();
  assert.equal(await modelsDetails.getAttribute('open') !== null, true);
  report['1424-loggedin'] = await assertClean(page, '1424 已登录');
  await shot(page, '1424-loggedin.png');

  await cloud.locator('[data-action="cloud-logout"]').click();
  await cloud.locator('[data-cloud-form]').waitFor();
  assert.equal(await cloud.locator('[name="cloud-username"]').inputValue(), '');
  assert.equal(await cloud.locator('[name="cloud-server"]').inputValue(), stub.base, '退出后保留服务地址');
  assert.equal(await cloud.locator('.adv-kv').count(), 0);

  // Enter 提交登录，再退出回到表单
  stub.state.login = { kind: 'ok', delay: 0, username: 'synthetic-author' };
  await cloud.locator('[name="cloud-username"]').fill('synthetic-author');
  await cloud.locator('[name="cloud-password"]').fill('secret-pass');
  await cloud.locator('[name="cloud-password"]').press('Enter');
  await cloud.locator('[data-action="cloud-logout"]').waitFor();
  assert.match(await cloud.innerText(), /synthetic-author/u);
  await cloud.locator('[data-action="cloud-logout"]').click();
  await cloud.locator('[data-cloud-form]').waitFor();
  assert.equal(await cloud.locator('[name="cloud-username"]').inputValue(), '');

  // 数据管理：默认折叠、展开、三类清理与危险确认
  assert.equal(await dialog.locator('#adv-data-body').isHidden(), true);
  await dialog.locator('[data-action="toggle-data-manage"]').click();
  assert.equal(await dialog.locator('[data-action="toggle-data-manage"]').getAttribute('aria-expanded'), 'true');
  assert.equal(await dialog.locator('#adv-data-body').isVisible(), true);
  assert.equal(await dialog.locator('.adv-danger-row').count(), 3, '开发者模式开启时显示三类清理');
  const dataText = await dialog.locator('.adv-danger-panel').innerText();
  for (const text of ['清除开发者模式数据', '清除正常模式数据', '清除全部数据']) assert.ok(dataText.includes(text), '清理项包含：' + text);
  for (const name of ['清除开发者模式数据', '清除正常模式数据', '清除全部数据']) {
    assert.equal(await dialog.getByRole('button', { name, exact: true }).count(), 1, '清理按钮可访问名称：' + name);
  }
  report['1424-data-expanded'] = await assertClean(page, '1424 数据管理展开');
  await shot(page, '1424-data-expanded.png');

  // 危险确认：输入启用/禁用、取消、关闭按钮、Esc 先关确认层
  await dialog.getByRole('button', { name: '清除正常模式数据', exact: true }).click();
  const confirm = dialog.locator('[role="alertdialog"]');
  await confirm.waitFor();
  assert.equal(await confirm.getAttribute('aria-modal'), 'true');
  assert.equal(await confirm.getAttribute('aria-labelledby'), 'adv-clear-title');
  assert.match(await confirm.getAttribute('aria-describedby'), /adv-clear-lead.*adv-clear-scope.*adv-clear-note/u);
  assert.equal(await confirm.locator('#adv-clear-title').innerText(), '清除正常模式数据');
  assert.equal(await dialog.locator('.adv-panel').getAttribute('aria-hidden'), 'true', '确认层打开时背景面板隐藏于辅助技术');
  assert.equal(await dialog.locator('.adv-panel').evaluate((node) => node.inert === true), true);
  const confirmText = await confirm.innerText();
  assert.match(confirmText, /会重启纸间，并在下次启动时清除以下数据/u);
  assert.match(confirmText, /开发者设置与调用记录会保留/u);
  assert.match(confirmText, /正文片段/u);
  assert.match(confirmText, /\.env/u);
  assert.match(confirmText, /清除后无法撤销/u);
  const clearInput = confirm.locator('#clear-confirm-input');
  const clearSubmit = confirm.locator('[data-action="clear-data-submit"]');
  assert.equal(await clearInput.evaluate((node) => node === document.activeElement), true, '确认层焦点落在输入框');
  assert.equal(await clearSubmit.isDisabled(), true);
  await clearInput.fill('不删');
  assert.equal(await clearSubmit.isDisabled(), true);
  await clearInput.fill('清除');
  assert.equal(await clearSubmit.isEnabled(), true);
  report['1424-danger-confirm'] = await assertClean(page, '1424 危险确认');
  await shot(page, '1424-danger-confirm.png');
  await page.keyboard.press('Escape');
  await confirm.waitFor({ state: 'detached' });
  assert.equal(await dialog.locator('.adv-panel').getAttribute('aria-hidden'), null, '关闭确认层恢复背景面板');
  assert.equal(await dialog.locator('.adv-panel').evaluate((node) => node.inert === false), true);
  assert.equal(await dialog.evaluate((node) => node.querySelector('[data-action="clear-data"][data-value="normal"]') === document.activeElement), true, '关闭确认层焦点回到触发的清除按钮');
  assert.equal(await dialog.isVisible(), true, 'Esc 先关确认层，不关闭高级设置');

  await dialog.getByRole('button', { name: '清除全部数据', exact: true }).click();
  await confirm.waitFor();
  assert.equal(await confirm.locator('#adv-clear-title').innerText(), '清除全部数据');
  assert.match(await confirm.innerText(), /\.env/u);
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  await confirm.waitFor({ state: 'detached' });
  assert.equal(await dialog.isVisible(), true);
  await dialog.getByRole('button', { name: '清除全部数据', exact: true }).click();
  await confirm.waitFor();
  await confirm.locator('.adv-confirm-head [data-action="close-clear-confirm"]').click();
  await confirm.waitFor({ state: 'detached' });
  assert.equal(await dialog.isVisible(), true);

  // 开发者模式联动：数据管理保持展开，关闭后隐藏工具入口与开发者清理项
  await dialog.locator('#developer-mode').uncheck();
  await page.waitForFunction(() => document.querySelector('.adv-switch-state')?.textContent === '已关闭');
  await page.waitForFunction(() => !document.querySelector('[data-action="model-traces"]'));
  assert.equal(await dialog.locator('.adv-danger-row').count(), 2, '关闭开发者模式后隐藏开发者清理项');
  assert.equal(await dialog.locator('[data-scope="developer"]').count(), 0);
  assert.equal(await dialog.locator('#adv-data-body').isVisible(), true, '切换开发者模式保留数据管理展开状态');
  await dialog.locator('#developer-mode').check();
  await page.waitForFunction(() => document.querySelector('.adv-switch-state')?.textContent === '已开启');
  await dialog.locator('[data-action="model-traces"]').waitFor();
  assert.equal(await dialog.locator('.adv-danger-row').count(), 3);
  await dialog.locator('[data-action="developer-runtime"]').click();
  const runtimeDialog = page.locator('#dialog[open]');
  await runtimeDialog.getByRole('heading', { name: '运行环境', exact: true }).waitFor();
  assert.match(await runtimeDialog.innerText(), /数据目录/u);
  assert.match(await runtimeDialog.innerText(), /Electron/u);
  await runtimeDialog.locator('.dialog-head [data-action="close-dialog"]').click();
  await page.locator('#dialog[open]').waitFor({ state: 'detached' });

  await openSettings(page);
  await dialog.locator('[data-action="model-traces"]').click();
  const traceDialog = page.locator('#dialog[open]');
  await traceDialog.getByRole('heading', { name: '模型调用记录', exact: true }).waitFor();
  await traceDialog.locator('.trace-list').waitFor();
  await traceDialog.locator('.dialog-head [data-action="close-dialog"]').click();
  await page.locator('#dialog[open]').waitFor({ state: 'detached' });

  // 打开模型设置入口
  await openSettings(page);
  await dialog.locator('[data-action="open-model-page"]').click();
  await page.locator('.model-page').waitFor();
  assert.equal(await page.locator('.nav [data-value="models"]').getAttribute('aria-current'), 'page');
  await page.locator('.nav [data-value="workbench"]').click();
  await page.locator('.wb').waitFor();
  await page.waitForTimeout(200);

  // 760 窄屏：728×800 单列、用户名密码并排、无溢出裁切
  await page.setViewportSize({ width: 760, height: 900 });
  await page.waitForTimeout(150);
  await openSettings(page);
  report['760-default'] = await assertClean(page, '760 默认');
  assert.ok(Math.abs(report['760-default'].rect.w - 728) <= 1, '760 宽面板宽 728：' + JSON.stringify(report['760-default'].rect));
  assert.ok(Math.abs(report['760-default'].rect.h - 800) <= 1, '760 宽面板高 800：' + JSON.stringify(report['760-default'].rect));
  assert.equal(await dialog.locator('.adv-top-grid').evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length), 1, '760 下双栏改单列');
  const cardRects = await dialog.locator('.adv-card').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect()).map((rect) => ({ x: rect.x, y: rect.y, w: rect.width })));
  assert.ok(cardRects[1].y > cardRects[0].y + 10, '760 下两卡片上下排列');
  const userBox = await dialog.locator('[name="cloud-username"]').boundingBox();
  const passBox = await dialog.locator('[name="cloud-password"]').boundingBox();
  assert.ok(userBox && passBox && Math.abs(userBox.y - passBox.y) <= 2 && userBox.x < passBox.x, '760 下用户名密码保持并排');
  assert.ok(report['760-default'].footerBottom <= report['760-default'].rect.y + report['760-default'].rect.h + 1, '底栏固定在面板内');
  assert.equal(await dialog.locator('.adv-body').evaluate((node) => getComputedStyle(node).overflowY), 'auto');
  await shot(page, '760-default.png');
  await dialog.locator('[data-action="toggle-data-manage"]').click();
  report['760-data-expanded'] = await assertClean(page, '760 数据管理展开');
  await dialog.getByRole('button', { name: '清除正常模式数据', exact: true }).click();
  const confirm760 = dialog.locator('[role="alertdialog"]');
  await confirm760.waitFor();
  await page.waitForTimeout(220);
  report['760-confirm'] = await assertClean(page, '760 危险确认');
  assert.ok(report['760-confirm'].confirm.w <= 728);
  await shot(page, '760-confirm.png');
  await page.keyboard.press('Escape');
  await confirm760.waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await page.locator('#dialog[open]').waitFor({ state: 'detached' });

  // 检查更新：发现新版本与连接失败重试
  await page.setViewportSize({ width: 1424, height: 900 });
  await page.waitForTimeout(120);
  stub.state.update = { kind: 'manifest', version: nextVersion };
  await openSettings(page);
  await dialog.locator('[data-action="update-check"]').click();
  const availablePanel = page.locator('#dialog[open][data-update="1"]');
  await availablePanel.waitFor();
  await availablePanel.locator('.update-headline').filter({ hasText: nextVersion }).waitFor();
  assert.equal(await availablePanel.locator('[data-action="update-download"]').count(), 1);
  await availablePanel.getByRole('button', { name: '稍后', exact: true }).click();
  await page.locator('.statusbar [data-update-slot] [data-action="update-panel"]').waitFor();
  await openSettings(page);
  const availableSummary = await dialog.locator('[data-update-cloud]').innerText();
  assert.match(availableSummary, new RegExp('云端版本 v' + nextVersion.replace(/\./gu, '\\.'), 'u'));
  assert.match(availableSummary, /有新版本/u);
  assert.equal(await dialog.locator('[data-update-dot]').getAttribute('data-tone'), 'warn');

  stub.state.update = { kind: '403' };
  await dialog.locator('[data-action="update-check"]').click();
  const errorPanel = page.locator('#dialog[open][data-update="1"]');
  await errorPanel.waitFor();
  await errorPanel.getByText('未能连接更新服务', { exact: false }).first().waitFor();
  await errorPanel.getByText('暂时限制访问', { exact: false }).first().waitFor();
  assert.equal(await errorPanel.locator('[data-action="update-check"]').count(), 1, '失败面板提供重试');
  await errorPanel.locator('.dialog-actions [data-action="close-dialog"]').click();
  await page.locator('#dialog[open]').waitFor({ state: 'detached' });
  await openSettings(page);
  const failedSummary = await dialog.locator('[data-update-cloud]').innerText();
  assert.match(failedSummary, /未能连接更新服务/u);
  assert.match(failedSummary, /暂时限制访问/u);
  assert.equal(await dialog.locator('[data-update-dot]').getAttribute('data-tone'), 'danger');
  await closeSettings(page);

  // 减弱动效：不播放入场动画
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSettings(page);
  assert.equal(await settings(page).evaluate((node) => getComputedStyle(node).animationName), 'none', 'reduced-motion 关闭面板入场动画');
  await dialog.locator('[data-action="toggle-data-manage"]').click();
  await dialog.getByRole('button', { name: '清除全部数据', exact: true }).click();
  const reducedConfirm = dialog.locator('.adv-confirm-panel');
  await reducedConfirm.waitFor();
  assert.equal(await reducedConfirm.evaluate((node) => getComputedStyle(node).animationName), 'none', 'reduced-motion 关闭确认框入场动画');
  await page.keyboard.press('Escape');
  await dialog.locator('[role="alertdialog"]').waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await page.locator('#dialog[open]').waitFor({ state: 'detached' });
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  report.checks = {
    cloud: ['empty-validation', 'login-failure', 'connection-error', 'busy-state', 'login-success', 'models-collapsible', 'logout'],
    developer: ['toggle-on', 'toggle-off', 'runtime-entry', 'traces-entry'],
    data: ['default-collapsed', 'expanded-three-scopes', 'developer-conditional', 'danger-dialog', 'input-enable', 'cancel', 'close', 'esc-layer'],
    update: ['latest', 'available', 'error-retry', 'footer-summary-sync'],
    keyboard: ['focus-loop', 'focus-visible', 'esc-layer', 'reduced-motion'],
  };
  fs.writeFileSync(path.join(shots, 'report.json'), JSON.stringify(report, null, 2));
  console.log('✓ 高级设置 E2E 通过，截图输出到 ' + shots);
} finally {
  await stopApp(app).catch(() => {});
  await stub.close();
  cleanup();
}
