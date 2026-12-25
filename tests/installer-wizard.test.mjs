import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_GUID,
  CANCELLED_MESSAGE,
  PHASES,
  buildNsisArgs,
  defaultInstallDir,
  formatBytes,
  formatFreeSpace,
  initialInstallState,
  normalizeInstallDir,
  parseLaunchArgs,
  parseRegQueryValue,
  progressView,
  reduce,
} from '../installer/core.mjs';

test('安装向导：路径规范化沿用 electron-builder 的 Inkstone 子目录约定', () => {
  const append = normalizeInstallDir('D:\\Apps');
  assert.equal(append.ok, true);
  assert.equal(append.value, 'D:\\Apps\\Inkstone');
  assert.equal(normalizeInstallDir('D:\\Apps\\Inkstone').value, 'D:\\Apps\\Inkstone');
  assert.equal(normalizeInstallDir('d:/books/inkstone/').value, 'd:\\books\\inkstone');
  assert.equal(normalizeInstallDir('"C:\\Users\\Holly\\AppData\\Local\\Programs\\Inkstone"').value, 'C:\\Users\\Holly\\AppData\\Local\\Programs\\Inkstone');
  assert.equal(normalizeInstallDir('\\\\nas\\share\\apps').value, '\\\\nas\\share\\apps\\Inkstone');
});

test('安装向导：拒绝非法路径并给出中文原因', () => {
  for (const bad of ['', '   ', 'Programs\\Inkstone', 'C:\\', 'relative\\path', 'C:\\bad<name>', 'C:\\a:b', '\\\\server']) {
    const result = normalizeInstallDir(bad);
    assert.equal(result.ok, false, bad + ' 应被拒绝');
    assert.match(result.error, /请输入|不能|路径/);
  }
});

test('安装向导：默认安装目录来自 LOCALAPPDATA，缺失时明确报错', () => {
  assert.equal(defaultInstallDir({ LOCALAPPDATA: 'C:\\Users\\Holly\\AppData\\Local' }).value, 'C:\\Users\\Holly\\AppData\\Local\\Programs\\Inkstone');
  assert.equal(defaultInstallDir({}).ok, false);
});

test('安装向导：NSIS 静默参数以 /D= 结尾，不传 --force-run 与管理员参数', () => {
  const args = buildNsisArgs('D:\\My Books\\Inkstone');
  assert.deepEqual(args, ['/S', '/D=D:\\My Books\\Inkstone']);
  assert.equal(args.at(-1).startsWith('/D='), true);
  assert.equal(args.includes('--force-run'), false);
  assert.equal(args.some((arg) => /allusers|admin/iu.test(arg)), false);
  assert.throws(() => buildNsisArgs('C:\\bad<dir>'), /路径/);
});

test('安装向导：解析注册表 InstallLocation（含空格与 CRLF）', () => {
  const output = '\r\nHKEY_CURRENT_USER\\Software\\' + APP_GUID + '\r\n    InstallLocation    REG_SZ    C:\\Users\\Holly\\AppData\\Local\\Programs\\Inkstone\r\n\r\n';
  assert.equal(parseRegQueryValue(output, 'InstallLocation'), 'C:\\Users\\Holly\\AppData\\Local\\Programs\\Inkstone');
  assert.equal(parseRegQueryValue('    KeepShortcuts    REG_SZ    true', 'InstallLocation'), '');
  assert.equal(parseRegQueryValue('', 'InstallLocation'), '');
  assert.equal(APP_GUID, '0196917a-5d46-561b-876c-3349bf17f400');
});

test('安装向导：容量格式化与启动参数', () => {
  assert.equal(formatBytes(326 * 1024 * 1024), '326 MB');
  assert.equal(formatBytes(359.2 * 1024 * 1024), '359 MB');
  assert.equal(formatBytes(2.5 * 1024 ** 3), '2.5 GB');
  assert.equal(formatFreeSpace(62.3 * 1024 ** 3), '62.3 GB');
  assert.equal(formatBytes(-1), '');
  assert.deepEqual(parseLaunchArgs(['installer/main.mjs', '--demo']), { demo: true, demoPage: 'welcome', innerSetup: null });
  assert.deepEqual(parseLaunchArgs(['main.mjs', '--demo-page=progress']), { demo: true, demoPage: 'progress', innerSetup: null });
  assert.deepEqual(parseLaunchArgs(['main.mjs', '--inner-setup=D:\\inner.exe']), { demo: false, demoPage: null, innerSetup: 'D:\\inner.exe' });
  assert.equal(parseLaunchArgs(['main.mjs', '--demo-page=bogus']).demoPage, null);
});

test('安装向导：页面状态机 欢迎→位置→安装→完成，非法跳转保持原状态', () => {
  let state = initialInstallState({ installDir: 'C:\\Users\\Holly\\AppData\\Local\\Programs\\Inkstone', sizeText: '359 MB', freeText: '62.3 GB', version: '0.3.7' });
  assert.equal(state.page, 'welcome');
  assert.equal(reduce(state, { type: 'START', path: state.installDir }).page, 'welcome');
  state = reduce(state, { type: 'NEXT' });
  assert.equal(state.page, 'location');
  state = reduce(state, { type: 'BACK' });
  assert.equal(state.page, 'welcome');
  state = reduce(reduce(state, { type: 'NEXT' }), { type: 'START', path: 'D:\\Books' });
  assert.equal(state.page, 'installing');
  assert.equal(state.installDir, 'D:\\Books\\Inkstone');
  assert.deepEqual(state.phases.map((phase) => phase.status), ['active', 'pending', 'pending']);
  assert.equal(state.attempt, 1);
  state = reduce(state, { type: 'PHASE', phase: 'write' });
  assert.deepEqual(state.phases.map((phase) => phase.status), ['done', 'active', 'pending']);
  state = reduce(state, { type: 'PHASE', phase: 'prepare' });
  assert.equal(state.phaseIndex, 1, '阶段不能倒退');
  state = reduce(state, { type: 'COMPLETE', verified: false });
  assert.equal(state.page, 'installing', '未通过可执行文件核验不能进入完成页');
  state = reduce(state, { type: 'COMPLETE', verified: true });
  assert.equal(state.page, 'finish');
  assert.deepEqual(state.phases.map((phase) => phase.status), ['done', 'done', 'done']);
  assert.equal(reduce(state, { type: 'BACK' }).page, 'finish');
  assert.equal(reduce(state, { type: 'SET_RUN_OPEN', value: false }).runOpen, false);
});

test('安装向导：路径不合法时留在位置页并显示错误', () => {
  let state = initialInstallState({ installDir: 'C:\\Users\\Holly\\AppData\\Local\\Programs\\Inkstone' });
  state = reduce(state, { type: 'NEXT' });
  state = reduce(state, { type: 'START', path: 'C:\\bad<dir>' });
  assert.equal(state.page, 'location');
  assert.match(state.pathError, /路径/);
  state = reduce(state, { type: 'SET_PATH', path: 'D:\\Ok' });
  assert.equal(state.pathError, '');
  assert.equal(reduce(state, { type: 'BACK' }).page, 'welcome');
});

test('安装向导：失败可重试或返回位置，取消显示为中止态', () => {
  let state = reduce(initialInstallState({ installDir: 'C:\\Users\\Holly\\AppData\\Local\\Programs\\Inkstone' }), { type: 'NEXT' });
  state = reduce(state, { type: 'START', path: 'C:\\Users\\Holly\\AppData\\Local\\Programs\\Inkstone' });
  state = reduce(state, { type: 'PHASE', phase: 'write' });
  const failed = reduce(state, { type: 'FAIL', cancelled: true, message: CANCELLED_MESSAGE });
  assert.equal(failed.page, 'installing');
  assert.equal(failed.failure.cancelled, true);
  assert.equal(CANCELLED_MESSAGE, '已写入的文件可能不完整，可重新安装。');
  assert.deepEqual(failed.phases.map((phase) => phase.status), ['done', 'error', 'pending']);
  assert.equal(reduce(failed, { type: 'COMPLETE', verified: true }).page, 'installing');
  const retried = reduce(failed, { type: 'RETRY' });
  assert.equal(retried.failure, null);
  assert.equal(retried.attempt, state.attempt + 1);
  assert.deepEqual(retried.phases.map((phase) => phase.status), ['active', 'pending', 'pending']);
  const back = reduce(failed, { type: 'BACK_TO_LOCATION' });
  assert.equal(back.page, 'location');
  assert.equal(back.failure, null);
});

test('安装向导：进度只展示真实阶段，不伪造百分比', () => {
  let state = reduce(initialInstallState({ installDir: 'C:\\Users\\Holly\\AppData\\Local\\Programs\\Inkstone' }), { type: 'NEXT' });
  state = reduce(state, { type: 'START', path: state.installDir });
  state = reduce(state, { type: 'PHASE', phase: 'write' });
  const view = progressView(state);
  assert.equal(view.percent, null);
  assert.equal(view.indeterminate, true);
  assert.equal(view.label, '写入应用文件');
  assert.equal(view.phases.length, PHASES.length);
});

test('安装向导：演示页初始状态只切换页面不触发真实安装', () => {
  assert.equal(initialInstallState({ installDir: 'C:\\x', demo: true, demoPage: 'location' }).page, 'location');
  const progress = initialInstallState({ installDir: 'C:\\x', demo: true, demoPage: 'progress' });
  assert.equal(progress.page, 'installing');
  assert.equal(progress.phaseIndex, 1);
  assert.deepEqual(progress.phases.map((phase) => phase.status), ['done', 'active', 'pending']);
  const finish = initialInstallState({ installDir: 'C:\\x', demo: true, demoPage: 'finish' });
  assert.equal(finish.page, 'finish');
  assert.deepEqual(finish.phases.map((phase) => phase.status), ['done', 'done', 'done']);
});
