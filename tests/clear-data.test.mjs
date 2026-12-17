import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { trialTemp } from './fixtures/trial-temp.mjs';
import { clearPendingData, scheduleClearData } from '../src/desktop/storage/clear-data.mjs';
import { DATA_DIR_NAME } from '../src/desktop/trial/paths.mjs';

function fixture(t) {
  const { dir, cleanup } = trialTemp(import.meta.dirname + '/..', 'clear-data-unit-');
  t.after(cleanup);
  const profile = join(dir, DATA_DIR_NAME);
  const appPath = join(dir, 'app');
  mkdirSync(profile);
  mkdirSync(appPath);
  return { profile, appPath, app: { getPath: () => profile, getAppPath: () => appPath, isPackaged: false } };
}

test('清除失败报告已删与未删路径，保留原范围，重启可重试', (t) => {
  const { app, appPath, profile } = fixture(t);
  const database = join(profile, 'writing.sqlite');
  const blocked = join(appPath, '.env');
  const diagnostics = join(profile, 'developer');
  const marker = join(profile, '.clear-data-pending.normal');
  writeFileSync(database, 'fixture');
  mkdirSync(blocked);
  mkdirSync(diagnostics);
  scheduleClearData(app, 'normal');
  assert.throws(() => clearPendingData(app), (error) => {
    const [removed, failed] = error.message.split('以下路径未清除或未能完成：');
    return removed.includes(database) && failed.includes(blocked);
  });
  assert.equal(existsSync(marker), true);
  assert.equal(existsSync(database), false);
  assert.throws(() => scheduleClearData(app, 'all'), /已有待完成/);
  assert.throws(() => clearPendingData(app), /未清除/);
  rmdirSync(blocked);
  writeFileSync(blocked, 'fixture');
  assert.equal(clearPendingData(app), 'normal');
  assert.equal(existsSync(blocked), false);
  assert.equal(existsSync(diagnostics), true);
  assert.equal(clearPendingData(app), null);
});

test('正常范围清除带上助手会话目录', (t) => {
  const { app, profile } = fixture(t);
  const assistant = join(profile, 'assistant');
  mkdirSync(assistant);
  writeFileSync(join(assistant, 'fog.json'), '{"messages":[]}');
  scheduleClearData(app, 'normal');
  assert.equal(clearPendingData(app), 'normal');
  assert.equal(existsSync(assistant), false);
});

test('正常范围清除带上迁书资料目录，不动外部原文件', (t) => {
  const { app, profile } = fixture(t);
  const sidecar = join(profile, 'book-migration', 'project-1', 'source-1');
  mkdirSync(sidecar, { recursive: true });
  writeFileSync(join(sidecar, 'source.txt'), '原书正文');
  writeFileSync(join(sidecar, 'forbidden.json'), '{"terms":[]}');
  const trial = join(profile, 'trial20');
  mkdirSync(trial, { recursive: true });
  scheduleClearData(app, 'normal');
  assert.equal(clearPendingData(app), 'normal');
  assert.equal(existsSync(join(profile, 'book-migration')), false);
  assert.equal(existsSync(trial), false);
});

test('数据目录名只认 DATA_DIR_NAME，旧应用名目录不是清除目标', (t) => {
  const { dir, cleanup } = trialTemp(import.meta.dirname + '/..', 'clear-data-legacy-');
  t.after(cleanup);
  const legacy = join(dir, '纸间');
  mkdirSync(legacy);
  const app = { getPath: () => legacy, getAppPath: () => join(dir, 'app'), isPackaged: false };
  assert.throws(() => scheduleClearData(app, 'all'), /不是独立的纸间数据目录/);
  assert.equal(clearPendingData(app), null);
  assert.equal(existsSync(legacy), true);
});

test('开发者清除只移除联接本身，不跟随目录外文件', (t) => {
  const { app, appPath, profile } = fixture(t);
  const external = join(appPath, 'keep.txt');
  writeFileSync(external, 'fixture');
  const link = join(profile, 'developer');
  symlinkSync(appPath, link, 'junction');
  scheduleClearData(app, 'developer');
  assert.equal(clearPendingData(app), 'developer');
  assert.equal(existsSync(external), true);
  assert.equal(existsSync(link), false);
});
