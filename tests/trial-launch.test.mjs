import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, linkSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { trialTemp } from './fixtures/trial-temp.mjs';
import { inspectTrialPath } from '../src/desktop/trial/files.mjs';
import { LIVE_TRIAL_FLAG, resolveTrialLaunch, trialArgs } from '../src/desktop/trial/paths.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const base = (t) => {
  const { dir, cleanup } = trialTemp(ROOT, 'trial-launch-check-');
  t.after(cleanup);
  return dir;
};
const linkKind = process.platform === 'win32' ? 'junction' : 'dir';

test('真实模式有专用目录，且不能和离线 profile 参数混用', () => {
  const live = resolveTrialLaunch(['--live'], { root: ROOT });
  const offline = resolveTrialLaunch([], { root: ROOT });
  assert.equal(live.profile, join(ROOT, '.trial-live'));
  assert.equal(offline.profile, join(ROOT, '.trial-profile'));
  assert.equal(live.fallback, offline.fallback);
  assert.ok(trialArgs({ root: ROOT, ...live }).includes(LIVE_TRIAL_FLAG));
  assert.ok(!trialArgs({ root: ROOT, ...offline }).includes(LIVE_TRIAL_FLAG));
  for (const argv of [['--live=1'], ['--live', '--live'], ['--live', '--zhijian-trial-profile=' + offline.profile]]) {
    assert.equal(resolveTrialLaunch(argv, { root: ROOT }).error.code, 'live-flag-invalid');
  }
});

test('工作树根或其祖先是联接时拒绝，不穿过联接探测目标', (t) => {
  const folder = base(t);
  const target = join(folder, 'fake-target');
  const alias = join(folder, 'alias');
  mkdirSync(join(target, 'tree'), { recursive: true });
  symlinkSync(target, alias, linkKind);
  for (const root of [alias, join(alias, 'tree')]) {
    assert.deepEqual(inspectTrialPath(root, join(root, 'profile')), { ok: false, code: 'link', detail: alias });
  }
  assert.deepEqual(readdirSync(target), ['tree']);
});

test('实际启动器在拉起 Electron 之前拒绝联接、数据库及旁路硬链接', (t) => {
  const check = (scenario, code) => {
    const folder = base(t);
    const source = join(folder, 'workspace');
    const target = join(folder, 'fake-target');
    mkdirSync(join(source, 'tools'), { recursive: true });
    mkdirSync(join(source, 'src', 'desktop', 'trial'), { recursive: true });
    mkdirSync(target);
    const input = join(target, 'sentinel');
    writeFileSync(input, 'test fixture', 'utf8');
    for (const file of ['tools/trial.mjs', 'tools/trial-launch.mjs', 'src/desktop/trial/files.mjs', 'src/desktop/trial/paths.mjs']) {
      copyFileSync(join(ROOT, file), join(source, file));
    }
    cpSync(join(ROOT, 'src/desktop/platform'), join(source, 'src/desktop/platform'), { recursive: true });
    const profile = join(source, '.trial-profile');
    const fallback = join(source, '.trial-fallback');
    scenario({ profile, fallback, target, input });
    const launched = spawnSync(process.execPath, [join(source, 'tools', 'trial.mjs')], { cwd: source, encoding: 'utf8', timeout: 10000 });
    assert.ifError(launched.error);
    assert.equal(launched.status, 1, launched.stderr);
    assert.ok(launched.stderr.includes('（' + code + '）'), launched.stderr);
    assert.equal(launched.stdout, '');
    assert.deepEqual(readdirSync(target), ['sentinel']);
    assert.equal(readFileSync(input, 'utf8'), 'test fixture');
  };
  check(({ fallback, target }) => symlinkSync(target, fallback, linkKind), 'fallback-link');
  check(({ profile, target }) => symlinkSync(target, profile, linkKind), 'profile-link');
  check(({ fallback, target }) => { mkdirSync(fallback); symlinkSync(target, join(fallback, 'Cache'), linkKind); }, 'profile-contents-unsafe');
  for (const name of ['writing.sqlite', 'writing.sqlite-wal', 'writing.sqlite-shm', 'writing.sqlite-journal', 'trial-marker.json']) {
    check(({ profile, input }) => { mkdirSync(profile); linkSync(input, join(profile, name)); }, 'store-hardlink');
  }
});
