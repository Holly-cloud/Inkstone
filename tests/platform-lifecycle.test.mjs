import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { platformFor } from '../src/desktop/platform/index.mjs';
import { applyApplicationMenu } from '../src/desktop/platform/menu.mjs';
import { createAppLifecycle, createCloseController } from '../src/desktop/platform/lifecycle.mjs';

const HOME = 'zhijian://workspace/';

function fakeApp() {
  const app = new EventEmitter();
  app.quitCalls = 0;
  app.quit = () => { app.quitCalls += 1; app.emit('before-quit'); };
  return app;
}

function fakeWindow({ url = HOME, crashed = false } = {}) {
  const window = new EventEmitter();
  window.sent = [];
  window.closed = false;
  window.webContents = {
    getURL: () => url,
    isCrashed: () => crashed,
    send: (channel) => { window.sent.push(channel); },
  };
  window.close = () => { window.closed = true; window.emit('closed'); };
  return window;
}

function closeEvent() {
  return { prevented: false, preventDefault() { this.prevented = true; } };
}

function controllerFor({ app, platform, window, confirmUnsaved = () => true }) {
  const lifecycle = createAppLifecycle({ app, platform });
  const controller = createCloseController({
    app, window, home: HOME,
    sendPrepareClose: () => window.webContents.send('workspace:prepare-close'),
    confirmUnsaved,
    isQuitting: () => lifecycle.quitting,
    cancelQuit: () => lifecycle.cancelQuit(),
  });
  return { lifecycle, controller };
}

test('macOS 菜单模板：含应用/编辑/视图/窗口菜单与标准角色，不暴露 Reload / DevTools', () => {
  const template = platformFor('darwin').menu.template({ appName: '纸间' });
  const roles = [];
  const walk = (items) => items.forEach((item) => { if (item.role) roles.push(item.role); if (item.submenu) walk(item.submenu); });
  walk(template);
  for (const role of ['about', 'services', 'hide', 'quit', 'undo', 'redo', 'cut', 'copy', 'paste', 'selectAll', 'minimize', 'zoom', 'front']) {
    assert.ok(roles.includes(role), '缺少角色 ' + role);
  }
  for (const role of ['reload', 'forceReload', 'toggleDevTools', 'toggleDevtools']) {
    assert.equal(roles.includes(role), false, '不应暴露 ' + role);
  }
  assert.equal(template[0].label, '纸间');
  assert.ok(template[0].submenu.some((item) => item.role === 'quit' && item.label === '退出 纸间'));
  assert.ok(template.some((menu) => menu.label === '编辑'));
  assert.ok(template.some((menu) => menu.label === '视图'));
  assert.ok(template.some((menu) => menu.label === '窗口'));
});

test('应用菜单安装：Windows 不设可见菜单，macOS 设置标准应用菜单', () => {
  let built = null;
  let installed = null;
  const Menu = {
    buildFromTemplate: (template) => { built = template; return { template }; },
    setApplicationMenu: (menu) => { installed = menu; },
  };
  assert.equal(applyApplicationMenu({ platform: platformFor('win32'), Menu, appName: '纸间' }), false);
  assert.equal(built, null);
  assert.equal(installed, null);
  assert.equal(applyApplicationMenu({ platform: platformFor('darwin'), Menu, appName: '纸间' }), true);
  assert.ok(Array.isArray(built));
  assert.equal(installed.template, built);
  assert.equal(built[0].submenu.some((item) => item.role === 'quit'), true);
});

test('退出与关窗生命周期：Windows 关完窗口退出，macOS 关完窗口留在 Dock', () => {
  const winApp = fakeApp();
  createAppLifecycle({ app: winApp, platform: platformFor('win32') });
  winApp.emit('window-all-closed');
  assert.equal(winApp.quitCalls, 1);

  const macApp = fakeApp();
  const macLife = createAppLifecycle({ app: macApp, platform: platformFor('darwin') });
  macApp.emit('window-all-closed');
  assert.equal(macApp.quitCalls, 0);
  assert.equal(macLife.quitting, false);
  macApp.emit('before-quit');
  assert.equal(macLife.quitting, true);
  macLife.cancelQuit();
  assert.equal(macLife.quitting, false);
});

test('macOS Cmd+Q：先拦截关窗走保存流程，保存后真正退出应用', () => {
  const app = fakeApp();
  const window = fakeWindow();
  const { lifecycle, controller } = controllerFor({ app, platform: platformFor('darwin'), window });
  app.quit();
  assert.equal(app.quitCalls, 1);
  const event = closeEvent();
  window.emit('close', event);
  assert.equal(event.prevented, true);
  assert.deepEqual(window.sent, ['workspace:prepare-close']);
  assert.equal(window.closed, false);
  controller.ready(true);
  assert.equal(window.closed, true);
  assert.equal(lifecycle.quitting, true);
  assert.equal(app.quitCalls, 2, '保存后应再次 app.quit() 真正退出');
});

test('macOS 红点关窗：保存后只关窗留在 Dock，不退出应用', () => {
  const app = fakeApp();
  const window = fakeWindow();
  const { lifecycle, controller } = controllerFor({ app, platform: platformFor('darwin'), window });
  const event = closeEvent();
  window.emit('close', event);
  assert.equal(event.prevented, true);
  assert.deepEqual(window.sent, ['workspace:prepare-close']);
  controller.ready(true);
  assert.equal(window.closed, true);
  assert.equal(app.quitCalls, 0);
  assert.equal(lifecycle.quitting, false);
});

test('保存失败且选择留在工作台：不关窗并取消退出意图，之后红点关窗不退出', () => {
  const app = fakeApp();
  const window = fakeWindow();
  let confirms = 0;
  const { lifecycle, controller } = controllerFor({
    app, platform: platformFor('darwin'), window,
    confirmUnsaved: () => { confirms += 1; return false; },
  });
  app.quit();
  const event = closeEvent();
  window.emit('close', event);
  assert.equal(event.prevented, true);
  controller.ready(false);
  assert.equal(confirms, 1);
  assert.equal(window.closed, false);
  assert.equal(lifecycle.quitting, false);
  assert.equal(app.quitCalls, 1);

  const second = closeEvent();
  window.emit('close', second);
  assert.equal(second.prevented, true);
  controller.ready(true);
  assert.equal(window.closed, true);
  assert.equal(app.quitCalls, 1, '取消后的关窗不再触发退出');
});

test('Windows 关窗保存行为不变：关闭窗口后由 window-all-closed 退出', () => {
  const app = fakeApp();
  const window = fakeWindow();
  const { controller } = controllerFor({ app, platform: platformFor('win32'), window });
  const event = closeEvent();
  window.emit('close', event);
  assert.equal(event.prevented, true);
  assert.deepEqual(window.sent, ['workspace:prepare-close']);
  controller.ready(true);
  assert.equal(window.closed, true);
  assert.equal(app.quitCalls, 0);
  app.emit('window-all-closed');
  assert.equal(app.quitCalls, 1);
});

test('未加载工作台或渲染进程崩溃时关窗不被拦截', () => {
  for (const options of [{ url: 'about:blank' }, { crashed: true }]) {
    const app = fakeApp();
    const window = fakeWindow(options);
    const { controller } = controllerFor({ app, platform: platformFor('darwin'), window });
    const event = closeEvent();
    window.emit('close', event);
    assert.equal(event.prevented, false);
    assert.deepEqual(window.sent, []);
    controller.ready(true);
  }
});
