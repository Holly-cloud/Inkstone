import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { trialTemp } from './fixtures/trial-temp.mjs';
import { DATA_DIR_NAME } from '../src/desktop/trial/paths.mjs';
import { LOCATION_FILE, checkDataLocation, locationFile, writeLocation } from '../src/desktop/storage/data-location.mjs';

// 隔离 appData：旧目录与旧状态文件都造在临时目录里，不碰真实 %APPDATA%。
function fixture(t, { previous = null, database = false } = {}) {
  const { dir, cleanup } = trialTemp(import.meta.dirname + '/..', 'data-location-');
  t.after(cleanup);
  const appData = join(dir, 'appData');
  mkdirSync(appData);
  if (previous) {
    mkdirSync(join(appData, previous));
    if (database) writeFileSync(join(appData, previous, 'writing.sqlite'), 'fixture');
    writeFileSync(locationFile(appData), JSON.stringify({ dir: previous, at: '2026-01-01T00:00:00.000Z' }) + '\n');
  }
  return { appData, oldDir: previous ? join(appData, previous) : null };
}

test('首次启动只记录目录名与时间，不打扰', (t) => {
  const { appData } = fixture(t);
  const location = checkDataLocation({ appData });
  assert.equal(location.changed, false);
  assert.equal(location.first, true);
  assert.equal(location.read, 'missing');
  assert.equal(location.current, DATA_DIR_NAME);
  assert.equal(writeLocation(location.file, location.current, '2026-12-10T12:00:00.000Z').ok, true);
  assert.deepEqual(JSON.parse(readFileSync(locationFile(appData), 'utf8')), { dir: DATA_DIR_NAME, at: '2026-12-10T12:00:00.000Z' });
  // 状态文件必须在数据目录之外，否则它跟着目录走，永远看不出变化。
  assert.equal(existsSync(join(appData, DATA_DIR_NAME, LOCATION_FILE)), false);
});

test('目录名相同时不打扰，也不改记录', (t) => {
  const { appData, oldDir } = fixture(t, { previous: DATA_DIR_NAME, database: true });
  const before = readFileSync(locationFile(appData), 'utf8');
  const location = checkDataLocation({ appData });
  assert.equal(location.changed, false);
  assert.equal(location.first, false);
  assert.equal(location.hasData, false);
  assert.equal(location.previous, DATA_DIR_NAME);
  assert.equal(readFileSync(locationFile(appData), 'utf8'), before);
  assert.equal(existsSync(join(oldDir, 'writing.sqlite')), true);
});

test('目录改名且旧目录仍有主库：要求启动前停下来，旧数据原样不动', (t) => {
  const { appData, oldDir } = fixture(t, { previous: '纸间', database: true });
  const location = checkDataLocation({ appData });
  assert.equal(location.changed, true);
  assert.equal(location.first, false);
  assert.equal(location.hasData, true);
  assert.equal(location.previous, '纸间');
  assert.equal(location.previousDir, oldDir);
  assert.equal(location.currentDir, join(appData, DATA_DIR_NAME));
  // 只做判断：不建新目录、不搬、不删。
  assert.equal(existsSync(location.currentDir), false);
  assert.equal(readFileSync(join(oldDir, 'writing.sqlite'), 'utf8'), 'fixture');
});

test('目录改名但旧目录已空或不存在：只记日志', (t) => {
  const empty = fixture(t, { previous: '纸间' });
  assert.equal(checkDataLocation({ appData: empty.appData }).hasData, false);
  assert.equal(checkDataLocation({ appData: empty.appData }).changed, true);
  const { dir, cleanup } = trialTemp(import.meta.dirname + '/..', 'data-location-gone-');
  t.after(cleanup);
  const gone = join(dir, 'appData');
  mkdirSync(gone);
  writeFileSync(locationFile(gone), JSON.stringify({ dir: '纸间' }) + '\n');
  const location = checkDataLocation({ appData: gone });
  assert.equal(location.changed, true);
  assert.equal(location.hasData, false);
  assert.equal(existsSync(location.previousDir), false);
});

test('记录损坏、含路径段、读不到或写不进都只当记录失效，不阻断', (t) => {
  const broken = fixture(t);
  writeFileSync(locationFile(broken.appData), '{ 不是 JSON');
  assert.equal(checkDataLocation({ appData: broken.appData }).read, 'corrupt');
  assert.equal(checkDataLocation({ appData: broken.appData }).first, true);
  assert.equal(writeLocation(locationFile(broken.appData), DATA_DIR_NAME, '2026-12-10T12:00:00.000Z').ok, true);
  assert.equal(checkDataLocation({ appData: broken.appData }).read, 'ok');

  const escape = fixture(t);
  writeFileSync(locationFile(escape.appData), JSON.stringify({ dir: '..' }) + '\n');
  assert.equal(checkDataLocation({ appData: escape.appData }).read, 'corrupt');

  const blocked = fixture(t);
  mkdirSync(locationFile(blocked.appData));
  const location = checkDataLocation({ appData: blocked.appData });
  assert.equal(location.read, 'unreadable');
  assert.equal(location.first, true);
  assert.equal(location.changed, false);
  const written = writeLocation(location.file, location.current, '2026-12-10T12:00:00.000Z');
  assert.equal(written.ok, false);
  assert.ok(written.error?.code);
});
