// 试用启动保护的单元测试：纯函数、启动前保护与「打开数据库前复核」的全部分支。
// 不启动 Electron、不碰正式数据目录；用到的目录、联接与硬链接都建在工作区内的临时目录里，
// 「正式数据目录」在测试里是一个工作区内的替身路径，这样一旦保护写错、把目录建了出来，测试能当场发现。
import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { trialTemp } from './fixtures/trial-temp.mjs';
import { applyTrialGuard, trialRequested, verifyTrialStorage } from '../src/desktop/trial/guard.mjs';
import {
  DEFAULT_PROFILE_DIR,
  FALLBACK_DIR,
  MARKER_FILE,
  TRIAL_FALLBACK_ENV,
  TRIAL_FLAG,
  TRIAL_PROFILE_FLAG,
  checkTrialProfile,
  officialDataDir,
  parseTrialProfile,
  resolveTrialLaunch,
  samePath,
  strictlyInside,
  trialArgs,
  trialEnv,
  within,
} from '../src/desktop/trial/paths.mjs';

const REPO = resolve(fileURLToPath(new URL('..', import.meta.url)));
const { dir: CASE, cleanup } = trialTemp(REPO, 'trial-unit-guard-');
const ROOT = join(CASE, 'workspace');
mkdirSync(ROOT);
test.after(cleanup);
const FAKE_APPDATA = join(ROOT, 'appdata');
const OFFICIAL = officialDataDir(FAKE_APPDATA);

function fakeApp({ appData, userData }) {
  const paths = { appData, userData };
  const calls = { getPath: [], setPath: [] };
  return {
    paths,
    calls,
    getPath(name) { calls.getPath.push(name); return paths[name]; },
    setPath(name, value) { calls.setPath.push({ name, value }); paths[name] = value; },
  };
}

// 只记录、不执行的假文件系统：任何一次调用都会被记下来，测试据此断言「失败分支一个文件都没碰」。
function recordingFs() {
  const calls = [];
  const record = (name) => (...args) => {
    calls.push({ name, args });
    return name === 'statSync' ? { isDirectory: () => true } : undefined;
  };
  return { calls, mkdirSync: record('mkdirSync'), statSync: record('statSync'), accessSync: record('accessSync'), writeFileSync: record('writeFileSync') };
}

function guardRun({ argv, env = {}, userData, fs }) {
  const app = fakeApp({ appData: FAKE_APPDATA, userData });
  const lines = [];
  const exits = [];
  const result = applyTrialGuard({
    argv,
    env,
    app,
    root: ROOT,
    platform: 'win32',
    fs,
    stderr: { write: (line) => lines.push(line) },
    exit: (code) => exits.push(code),
    now: () => '2026-01-01T00:00:00.000Z',
  });
  return { app, result, lines, exits };
}

// 纯判定就能拒绝的分支：不读也不写任何文件。
const failCase = (argv, env, userData, code) => {
  const fs = recordingFs();
  const run = guardRun({ argv, env, userData, fs });
  assert.equal(run.result.ok, false, `应失败：${code}`);
  assert.equal(run.result.code, code, run.lines.join(''));
  assert.deepEqual(run.exits, [1]);
  assert.match(run.lines.join(''), new RegExp(`（${code}）`));
  assert.deepEqual(run.app.calls.setPath, [], '失败时不应切换数据目录');
  assert.deepEqual(fs.calls, [], '失败时不应写任何文件');
  assert.equal(existsSync(OFFICIAL), false, '失败时不应创建正式数据目录');
  return run;
};

// 需要真实文件系统才能判定的分支（链接、硬链接）：只断言退出码、报错代号与「没有切换、没有写目标」。
const unsafeCase = (argv, env, userData, code) => {
  const app = fakeApp({ appData: FAKE_APPDATA, userData });
  const lines = [];
  const exits = [];
  const result = applyTrialGuard({
    argv,
    env,
    app,
    root: ROOT,
    platform: 'win32',
    stderr: { write: (line) => lines.push(line) },
    exit: (value) => exits.push(value),
    now: () => '2026-01-01T00:00:00.000Z',
  });
  assert.equal(result.ok, false, `应失败：${code}`);
  assert.equal(result.code, code, lines.join(''));
  assert.deepEqual(exits, [1]);
  assert.deepEqual(app.calls.setPath, [], '失败时不应切换数据目录');
  return { result, lines };
};

const trialArgv = (extra = [], fallback = join(ROOT, 'fallback')) => ['electron.exe', ROOT, `--user-data-dir=${fallback}`, TRIAL_FLAG, ...extra];

test('没有试用标记就是正常启动：不读路径、不碰文件系统、不退出', () => {
  const fs = recordingFs();
  const run = guardRun({ argv: ['electron.exe', ROOT], userData: OFFICIAL, fs });
  assert.equal(run.result, null);
  assert.equal(trialRequested(['electron.exe', ROOT]), false);
  assert.deepEqual(run.app.calls.getPath, []);
  assert.deepEqual(run.app.calls.setPath, []);
  assert.deepEqual(fs.calls, []);
  assert.deepEqual(run.exits, []);
});

test('试用标记必须原样出现且只出现一次', () => {
  assert.equal(trialRequested(['electron.exe', ROOT, TRIAL_FLAG]), true);
  failCase(['electron.exe', ROOT, `${TRIAL_FLAG}=1`], {}, OFFICIAL, 'flag-invalid');
  failCase(['electron.exe', ROOT, TRIAL_FLAG, TRIAL_FLAG], {}, OFFICIAL, 'flag-invalid');
});

test('隔离目录参数：缺参、空值、拆参、重复都判错，正常值原样保留', () => {
  assert.equal(parseTrialProfile(['electron.exe', ROOT]).error.code, 'profile-missing');
  assert.deepEqual(parseTrialProfile([], { fallbackValue: 'C:\\x' }), { value: 'C:\\x', defaulted: true });
  assert.equal(parseTrialProfile([`${TRIAL_PROFILE_FLAG}=`]).error.code, 'profile-empty');
  assert.equal(parseTrialProfile([`${TRIAL_PROFILE_FLAG}=`, 'C:\\x']).error.code, 'profile-split');
  assert.equal(parseTrialProfile([TRIAL_PROFILE_FLAG, 'C:\\x']).error.code, 'profile-split');
  assert.equal(parseTrialProfile([TRIAL_PROFILE_FLAG]).error.code, 'profile-split');
  assert.equal(parseTrialProfile([`${TRIAL_PROFILE_FLAG}=C:\\a`, `${TRIAL_PROFILE_FLAG}=C:\\b`]).error.code, 'profile-duplicate');
  assert.deepEqual(parseTrialProfile([`${TRIAL_PROFILE_FLAG}=C:\\a=b\\p`]), { value: 'C:\\a=b\\p', defaulted: false });
});

test('隔离目录校验：必须是绝对路径，不能碰正式数据目录，也不能等于兜底目录', () => {
  const fallback = join(ROOT, 'fallback');
  assert.equal(checkTrialProfile('relative\\profile', { officialDir: OFFICIAL, fallbackDir: fallback, platform: 'win32' }).error.code, 'profile-invalid');
  assert.equal(checkTrialProfile(' C:\\x ', { officialDir: OFFICIAL, fallbackDir: fallback, platform: 'win32' }).error.code, 'profile-invalid');
  assert.equal(checkTrialProfile('C:\\x\\y\u0007', { officialDir: OFFICIAL, fallbackDir: fallback, platform: 'win32' }).error.code, 'profile-invalid');
  assert.equal(checkTrialProfile(OFFICIAL, { officialDir: OFFICIAL, fallbackDir: fallback, platform: 'win32' }).error.code, 'profile-official');
  assert.equal(checkTrialProfile(join(OFFICIAL, 'sub'), { officialDir: OFFICIAL, fallbackDir: fallback, platform: 'win32' }).error.code, 'profile-official');
  assert.equal(checkTrialProfile(FAKE_APPDATA, { officialDir: OFFICIAL, fallbackDir: fallback, platform: 'win32' }).error.code, 'profile-official');
  assert.equal(checkTrialProfile(fallback, { officialDir: OFFICIAL, fallbackDir: fallback, platform: 'win32' }).error.code, 'profile-fallback');
  const ok = checkTrialProfile(join(ROOT, 'profile'), { officialDir: OFFICIAL, fallbackDir: fallback, platform: 'win32' });
  assert.deepEqual(ok, { profile: join(ROOT, 'profile') });
  // 缩小允许范围：不在工作区内的目录一律拒绝。
  assert.equal(checkTrialProfile(resolve(ROOT, '..', 'outside'), { root: ROOT, platform: 'win32' }).error.code, 'profile-outside-root');
  assert.equal(checkTrialProfile(ROOT, { root: ROOT, platform: 'win32' }).error.code, 'profile-outside-root');
  assert.equal(strictlyInside(join(ROOT, 'a'), ROOT, 'win32'), true);
  assert.equal(strictlyInside(ROOT, ROOT, 'win32'), false);
  // 大小写与分隔符差异不算两个目录。
  assert.equal(samePath('C:\\A\\B', 'c:/a/b', 'win32'), true);
  assert.equal(within('C:\\A\\B\\c', 'c:/a/b', 'win32'), true);
  assert.equal(within('C:\\A\\B2', 'c:/a/b', 'win32'), false);
});

test('启动器计划：默认落在工作区内，工作区外的目录被拒，参数与目录在同一个参数里', () => {
  const plan = resolveTrialLaunch([], { root: ROOT, officialDir: OFFICIAL, platform: 'win32' });
  assert.deepEqual(plan, { profile: join(ROOT, DEFAULT_PROFILE_DIR), fallback: join(ROOT, FALLBACK_DIR), defaulted: true });
  const explicit = resolveTrialLaunch([`${TRIAL_PROFILE_FLAG}=${join(ROOT, '.trial-explicit')}`], { root: ROOT, officialDir: OFFICIAL, platform: 'win32' });
  assert.equal(explicit.profile, join(ROOT, '.trial-explicit'));
  assert.equal(explicit.defaulted, false);
  assert.equal(resolveTrialLaunch([`${TRIAL_PROFILE_FLAG}=C:\\somewhere\\p`], { root: ROOT, officialDir: OFFICIAL, platform: 'win32' }).error.code, 'profile-outside-root');
  assert.equal(resolveTrialLaunch([`${TRIAL_PROFILE_FLAG}=`], { root: ROOT, officialDir: OFFICIAL, platform: 'win32' }).error.code, 'profile-empty');
  assert.equal(resolveTrialLaunch([`${TRIAL_PROFILE_FLAG}=${OFFICIAL}`], { root: ROOT, officialDir: OFFICIAL, platform: 'win32' }).error.code, 'profile-official');

  const args = trialArgs({ root: ROOT, profile: 'C:\\a b\\profile', fallback: 'C:\\a b\\fallback' });
  assert.equal(args.length, 4);
  assert.deepEqual(args.slice(1), ['--user-data-dir=C:\\a b\\fallback', TRIAL_FLAG, '--zhijian-trial-profile=C:\\a b\\profile']);
  assert.equal(args.filter((arg) => arg.startsWith('--user-data-dir=')).length, 1);
  assert.equal(args.filter((arg) => arg.startsWith(`${TRIAL_PROFILE_FLAG}=`)).length, 1);
  assert.deepEqual(trialEnv({ A: '1' }, 'C:\\f'), { A: '1', [TRIAL_FALLBACK_ENV]: 'C:\\f' });
});

test('兜底缺失、非法、与正式数据目录重叠、不在工作区内：先于一切初始化失败', () => {
  const fallback = join(ROOT, 'fallback');
  const profile = join(ROOT, 'profile');
  failCase(trialArgv([`${TRIAL_PROFILE_FLAG}=${profile}`], fallback), {}, fallback, 'fallback-missing');
  failCase(trialArgv([`${TRIAL_PROFILE_FLAG}=${profile}`], fallback), { [TRIAL_FALLBACK_ENV]: 'relative' }, fallback, 'fallback-invalid');
  failCase(trialArgv([`${TRIAL_PROFILE_FLAG}=${profile}`], fallback), { [TRIAL_FALLBACK_ENV]: OFFICIAL }, fallback, 'fallback-official');
  failCase(trialArgv([`${TRIAL_PROFILE_FLAG}=${profile}`], fallback), { [TRIAL_FALLBACK_ENV]: FAKE_APPDATA }, fallback, 'fallback-official');
  const outside = resolve(ROOT, '..', 'outside-fallback');
  failCase(trialArgv([`${TRIAL_PROFILE_FLAG}=${profile}`], fallback), { [TRIAL_FALLBACK_ENV]: outside }, fallback, 'fallback-outside-root');
  assert.equal(existsSync(outside), false, '不会创建工作区外的目录');
});

test('隔离参数被忽略（实际数据目录不是兜底目录）：拒绝启动，不回退', () => {
  const fallback = join(ROOT, 'fallback');
  const profile = join(ROOT, 'profile');
  const run = failCase(trialArgv([`${TRIAL_PROFILE_FLAG}=${profile}`], fallback), { [TRIAL_FALLBACK_ENV]: fallback }, OFFICIAL, 'fallback-ineffective');
  assert.match(run.lines.join(''), /当前数据目录是/);
});

test('隔离目录缺失、为空、被拆成两段、重复、无效、不在工作区内：先于一切初始化失败', () => {
  const fallback = join(ROOT, 'fallback');
  const env = { [TRIAL_FALLBACK_ENV]: fallback };
  failCase(trialArgv([], fallback), env, fallback, 'profile-missing');
  failCase(trialArgv([`${TRIAL_PROFILE_FLAG}=`], fallback), env, fallback, 'profile-empty');
  failCase(trialArgv([TRIAL_PROFILE_FLAG, join(ROOT, 'profile')], fallback), env, fallback, 'profile-split');
  failCase(trialArgv([`${TRIAL_PROFILE_FLAG}=`, join(ROOT, 'profile')], fallback), env, fallback, 'profile-split');
  failCase(trialArgv([`${TRIAL_PROFILE_FLAG}=${join(ROOT, 'a')}`, `${TRIAL_PROFILE_FLAG}=${join(ROOT, 'b')}`], fallback), env, fallback, 'profile-duplicate');
  failCase(trialArgv([`${TRIAL_PROFILE_FLAG}=relative\\profile`], fallback), env, fallback, 'profile-invalid');
  failCase(trialArgv([`${TRIAL_PROFILE_FLAG}=${OFFICIAL}`], fallback), env, fallback, 'profile-official');
  failCase(trialArgv([`${TRIAL_PROFILE_FLAG}=${join(OFFICIAL, 'sub')}`], fallback), env, fallback, 'profile-official');
  failCase(trialArgv([`${TRIAL_PROFILE_FLAG}=${fallback}`], fallback), env, fallback, 'profile-fallback');
  const outside = resolve(ROOT, '..', 'outside-profile');
  failCase(trialArgv([`${TRIAL_PROFILE_FLAG}=${outside}`], fallback), env, fallback, 'profile-outside-root');
  assert.equal(existsSync(outside), false, '不会创建工作区外的目录');
});

test('隔离目录建不出来或写不进去：失败，不回退', () => {
  const fallback = join(ROOT, 'fallback');
  const env = { [TRIAL_FALLBACK_ENV]: fallback };
  const blocker = join(ROOT, 'blocker');
  writeFileSync(blocker, 'x', 'utf8');
  // 父级是个文件：mkdir 必然失败。
  const under = guardRun({ argv: trialArgv([`${TRIAL_PROFILE_FLAG}=${join(blocker, 'sub')}`], fallback), env, userData: fallback, fs: {
    mkdirSync: () => { throw Object.assign(new Error('ENOTDIR'), { code: 'ENOTDIR' }); },
    statSync: () => { throw new Error('不应到这里'); },
    accessSync: () => { throw new Error('不应到这里'); },
    writeFileSync: () => { throw new Error('不应到这里'); },
  } });
  assert.equal(under.result.code, 'profile-unusable');
  assert.deepEqual(under.exits, [1]);
  assert.deepEqual(under.app.calls.setPath, []);
  // 目录建好了但不可写。
  const readonly = guardRun({ argv: trialArgv([`${TRIAL_PROFILE_FLAG}=${join(ROOT, 'profile-ro')}`], fallback), env, userData: fallback, fs: {
    mkdirSync: () => undefined,
    statSync: () => ({ isDirectory: () => true }),
    accessSync: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); },
    writeFileSync: () => { throw new Error('不应到这里'); },
  } });
  assert.equal(readonly.result.code, 'profile-unusable');
  // 不是文件夹。
  const notDir = guardRun({ argv: trialArgv([`${TRIAL_PROFILE_FLAG}=${join(ROOT, 'profile-file')}`], fallback), env, userData: fallback, fs: {
    mkdirSync: () => undefined,
    statSync: () => ({ isDirectory: () => false }),
    accessSync: () => { throw new Error('不应到这里'); },
    writeFileSync: () => { throw new Error('不应到这里'); },
  } });
  assert.equal(notDir.result.code, 'profile-unusable');
});

test('路径上有目录联接（本身或父路径）：拒绝，不沿链接访问目标', () => {
  const target = join(ROOT, 'link-target');
  const selfLink = join(ROOT, 'link-self');
  const parentLink = join(ROOT, 'link-parent');
  mkdirSync(target, { recursive: true });
  if (!existsSync(selfLink)) symlinkSync(target, selfLink, 'junction');
  if (!existsSync(parentLink)) symlinkSync(target, parentLink, 'junction');
  const fallback = join(ROOT, 'fallback');
  const env = { [TRIAL_FALLBACK_ENV]: fallback };

  const self = unsafeCase(trialArgv([`${TRIAL_PROFILE_FLAG}=${selfLink}`], fallback), env, fallback, 'profile-link');
  assert.match(self.lines.join(''), /链接|联接/);
  unsafeCase(trialArgv([`${TRIAL_PROFILE_FLAG}=${join(parentLink, 'sub')}`], fallback), env, fallback, 'profile-link');
  const viaFallback = unsafeCase(trialArgv([`${TRIAL_PROFILE_FLAG}=${join(ROOT, 'profile')}`], fallback), { [TRIAL_FALLBACK_ENV]: selfLink }, selfLink, 'fallback-link');
  assert.match(viaFallback.lines.join(''), /兜底目录/);

  assert.deepEqual(readdirSync(target), [], '联接目标里什么都没被写');
  assert.equal(existsSync(join(target, MARKER_FILE)), false);
  assert.equal(existsSync(join(target, 'writing.sqlite')), false);
});

test('隔离目录里的数据库是硬链接或不是普通文件：拒绝，不打开它', () => {
  const fallback = join(ROOT, 'fallback');
  const env = { [TRIAL_FALLBACK_ENV]: fallback };

  const hardProfile = join(ROOT, 'store-hardlink-profile');
  mkdirSync(hardProfile, { recursive: true });
  const fake = join(ROOT, 'fake-db');
  writeFileSync(fake, 'fake', 'utf8');
  const db = join(hardProfile, 'writing.sqlite');
  if (!existsSync(db)) linkSync(fake, db);
  unsafeCase(trialArgv([`${TRIAL_PROFILE_FLAG}=${hardProfile}`], fallback), env, fallback, 'store-hardlink');
  assert.equal(existsSync(join(hardProfile, 'writing.sqlite-wal')), false, '没有打开过数据库');
  assert.equal(existsSync(join(hardProfile, 'writing.sqlite-shm')), false);
  assert.equal(existsSync(join(hardProfile, MARKER_FILE)), false);

  const dirProfile = join(ROOT, 'store-dir-profile');
  mkdirSync(join(dirProfile, 'writing.sqlite'), { recursive: true });
  unsafeCase(trialArgv([`${TRIAL_PROFILE_FLAG}=${dirProfile}`], fallback), env, fallback, 'store-not-file');
});

test('正常试用：核对兜底、切换数据目录、留下标记，不初始化任何数据', () => {
  const base = join(ROOT, 'happy');
  const fallback = join(base, 'fallback');
  const profile = join(base, 'profile');
  const run = guardRun({ argv: trialArgv([`${TRIAL_PROFILE_FLAG}=${profile}`], fallback), env: { [TRIAL_FALLBACK_ENV]: fallback }, userData: fallback });
  assert.equal(run.result.ok, true, run.lines.join(''));
  assert.equal(run.result.profile, profile);
  assert.equal(run.result.fallback, fallback);
  assert.deepEqual(run.exits, []);
  assert.deepEqual(run.app.calls.setPath, [{ name: 'userData', value: profile }]);
  assert.equal(samePath(run.app.paths.userData, profile, 'win32'), true);
  const marker = JSON.parse(readFileSync(join(profile, MARKER_FILE), 'utf8'));
  assert.equal(marker.trial, true);
  assert.equal(marker.profile, profile);
  assert.equal(marker.fallback, fallback);
  assert.equal(marker.userDataBefore, fallback);
  assert.equal(marker.userDataAfter, profile);
  assert.equal(marker.officialDir, OFFICIAL);
  assert.deepEqual(readdirSync(profile), [MARKER_FILE], '保护本身不应初始化数据库或配置');
  assert.equal(existsSync(OFFICIAL), false);
});

test('切换失败（setPath 没生效或抛错）：失败，不回退', () => {
  const fallback = join(ROOT, 'fallback');
  const profile = join(ROOT, 'profile-switch');
  const env = { [TRIAL_FALLBACK_ENV]: fallback };
  const app = fakeApp({ appData: FAKE_APPDATA, userData: fallback });
  app.setPath = () => { throw new Error('拒绝'); };
  const thrown = applyTrialGuard({ argv: trialArgv([`${TRIAL_PROFILE_FLAG}=${profile}`], fallback), env, app, root: ROOT, platform: 'win32', stderr: { write: () => {} }, exit: () => {} });
  assert.equal(thrown.code, 'profile-unusable');
  const stubborn = fakeApp({ appData: FAKE_APPDATA, userData: fallback });
  stubborn.setPath = () => {};
  const stuck = applyTrialGuard({ argv: trialArgv([`${TRIAL_PROFILE_FLAG}=${profile}`], fallback), env, app: stubborn, platform: 'win32', stderr: { write: () => {} }, exit: () => {} });
  assert.equal(stuck.code, 'profile-ineffective');
});

test('打开数据库之前的复核：数据目录没变、路径无链接、数据库文件干净才放行', () => {
  const base = join(ROOT, 'verify');
  const profile = join(base, 'profile');
  const fallback = join(base, 'fallback');
  mkdirSync(profile, { recursive: true });
  const quiet = { write: () => {} };
  assert.equal(verifyTrialStorage(null, { root: ROOT, app: fakeApp({ appData: FAKE_APPDATA, userData: profile }), stderr: quiet }).ok, true, '没有试用标记时什么都不做');
  assert.equal(verifyTrialStorage({ profile, fallback }, { root: ROOT, app: fakeApp({ appData: FAKE_APPDATA, userData: profile }), stderr: quiet }).ok, true);
  assert.equal(verifyTrialStorage({ profile, fallback }, { root: ROOT, app: fakeApp({ appData: FAKE_APPDATA, userData: fallback }), stderr: quiet }).code, 'profile-ineffective');

  const target = join(ROOT, 'verify-link-target');
  const linked = join(ROOT, 'verify-link');
  mkdirSync(target, { recursive: true });
  if (!existsSync(linked)) symlinkSync(target, linked, 'junction');
  assert.equal(verifyTrialStorage({ profile: linked, fallback }, { root: ROOT, app: fakeApp({ appData: FAKE_APPDATA, userData: linked }), stderr: quiet }).code, 'profile-link');

  const hardProfile = join(ROOT, 'verify-hard');
  mkdirSync(hardProfile, { recursive: true });
  const fake = join(ROOT, 'verify-fake-db');
  writeFileSync(fake, 'fake', 'utf8');
  const db = join(hardProfile, 'writing.sqlite');
  if (!existsSync(db)) linkSync(fake, db);
  assert.equal(verifyTrialStorage({ profile: hardProfile, fallback }, { root: ROOT, app: fakeApp({ appData: FAKE_APPDATA, userData: hardProfile }), stderr: quiet }).code, 'store-hardlink');
  assert.equal(existsSync(join(hardProfile, 'writing.sqlite-wal')), false, '复核失败时没有打开数据库');
});
