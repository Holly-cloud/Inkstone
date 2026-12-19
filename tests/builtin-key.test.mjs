import test from 'node:test';
import { responsesFixture } from './fixtures/responses-fixture.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { attach, clear, resolve, status } from '../src/model-access/credentials/local-source.mjs';
import { builtinFileName, readBuiltinKey, readBuiltinKeys } from '../src/model-access/credentials/builtin-key.mjs';
import { lineConfig, setRoleLines } from '../src/model-access/routes.js';
import { createRedaction, runModel } from '../src/model-access/service.mjs';
import { createModelTrace } from '../src/desktop/storage/model-trace.mjs';
import { clearPendingData, scheduleClearData } from '../src/desktop/storage/clear-data.mjs';
import { DATA_DIR_NAME } from '../src/desktop/trial/paths.mjs';
import { exportText, mergeBackup, parseBackup } from '../src/project-transfer/backup.js';
import { seed } from '../src/project/example-project.js';
import { trialTemp } from './fixtures/trial-temp.mjs';

const root = import.meta.dirname + '/..';
// 一律用假密钥，真密钥只在被 git 忽略的本地文件里。
const fakeBuiltin = 'sk-fake-builtin-000000000000';
const fakeBlBuiltin = 'sk-fake-builtin-bl-0000000000';
const fakeOwn = 'sk-fake-own-111111111111';

function host({ own = null, builtin = null } = {}) {
  const store = {
    encrypted: own ? Buffer.from('cipher') : null,
    getCredential() { return this.encrypted; },
    removeCredential() { this.encrypted = null; },
  };
  attach({ store, safeStorage: { isEncryptionAvailable: () => true, decryptString: () => own }, builtin });
  return store;
}

test('没有内置也没有自己的密钥：明确不可用', async () => {
  host();
  assert.deepEqual(status(), { mode: 'unavailable' });
  assert.throws(() => resolve('draft'), (error) => error.publicMessage === 'Pa 线路还没有可用的 API 密钥，无法生成。请到「模型设置」→ Pa 线路填写。');
});

test('有内置密钥、自己没填过时直接可用，界面与状态拿不到裸密钥', async () => {
  host({ builtin: { pa: fakeBuiltin } });
  assert.deepEqual(status(), { mode: 'live', credential: 'builtin' });
  const chat = await resolve('draft');
  assert.equal(chat.line, 'deepseek');
  assert.equal(chat.headers.Authorization, 'Bearer ' + fakeBuiltin);
  assert.equal(Object.hasOwn(chat, 'key'), false);
  const ideaDefault = await resolve('dialogue');
  assert.equal(ideaDefault.line, 'deepseek', '构思与台词默认也走 DeepSeek');
  assert.equal(ideaDefault.headers.Authorization, 'Bearer ' + fakeBuiltin);
  setRoleLines({ idea: 'gemini' });
  try {
    const native = await resolve('dialogue');
    assert.equal(native.headers['x-goog-api-key'], fakeBuiltin);
  } finally { setRoleLines({}); }
  assert.equal(chat.redaction.redact('Authorization: Bearer ' + fakeBuiltin), 'Authorization: ［已隐藏］');
  assert.equal(JSON.stringify(status()).includes(fakeBuiltin), false);
});

test('自己填的密钥优先；清空后回落到内置', async () => {
  host({ own: fakeOwn, builtin: { pa: fakeBuiltin } });
  assert.deepEqual(status(), { mode: 'live', credential: 'user' });
  assert.equal((await resolve('draft')).headers.Authorization, 'Bearer ' + fakeOwn);
  await clear();
  assert.deepEqual(status(), { mode: 'live', credential: 'builtin' });
  assert.equal((await resolve('draft')).headers.Authorization, 'Bearer ' + fakeBuiltin);
});

test('「清除数据」只清数据目录与 .env，内置密钥仍在且仍可用', async (t) => {
  const { dir, cleanup } = trialTemp(root, 'builtin-clear-');
  t.after(cleanup);
  const profile = join(dir, DATA_DIR_NAME);
  const appPath = join(dir, 'app');
  mkdirSync(profile);
  mkdirSync(appPath);
  writeFileSync(join(appPath, builtinFileName), JSON.stringify({ apiKey: fakeBuiltin, gatewayKeys: { bl: fakeBlBuiltin } }));
  writeFileSync(join(appPath, '.env'), 'MODEL_KEY=dev-only');
  writeFileSync(join(profile, 'writing.sqlite'), 'fixture');
  const app = { getPath: () => profile, getAppPath: () => appPath, isPackaged: false };
  assert.equal(readBuiltinKey({ packaged: false, appPath }), fakeBuiltin);
  assert.deepEqual(readBuiltinKeys({ packaged: false, appPath }), { pa: fakeBuiltin, bl: fakeBlBuiltin });
  scheduleClearData(app, 'all');
  assert.equal(clearPendingData(app), 'all');
  assert.equal(existsSync(join(profile, 'writing.sqlite')), false, '数据目录照旧被清空');
  assert.equal(existsSync(join(appPath, '.env')), false, '开发态 .env 照旧被清空');
  assert.equal(existsSync(join(appPath, builtinFileName)), true, '内置密钥不在清除范围内');
  // 清完重开软件：自己的密钥已随数据目录删除，内置密钥仍在，仍能调用。
  host({ builtin: readBuiltinKeys({ packaged: false, appPath }) });
  assert.equal(status().credential, 'builtin');
  assert.equal((await resolve('draft')).headers.Authorization, 'Bearer ' + fakeBuiltin);
});

test('打包态从 resources 取钥，清除数据也不碰它', async (t) => {
  const { dir, cleanup } = trialTemp(root, 'builtin-packaged-');
  t.after(cleanup);
  const appPath = join(dir, 'app');
  const resources = join(appPath, 'resources');
  const profile = join(dir, DATA_DIR_NAME);
  mkdirSync(resources, { recursive: true });
  mkdirSync(profile);
  writeFileSync(join(resources, builtinFileName), JSON.stringify({ apiKey: fakeBuiltin, gatewayKeys: { bl: fakeBlBuiltin } }));
  writeFileSync(join(profile, 'writing.sqlite'), 'fixture');
  assert.equal(readBuiltinKey({ packaged: true, resourcesPath: resources }), fakeBuiltin);
  assert.equal(readBuiltinKey({ packaged: true, resourcesPath: resources }, 'bl'), fakeBlBuiltin);
  const app = { getPath: () => profile, getAppPath: () => appPath, isPackaged: true };
  scheduleClearData(app, 'all');
  assert.equal(clearPendingData(app), 'all');
  assert.equal(existsSync(join(profile, 'writing.sqlite')), false, '打包态数据目录照清');
  assert.equal(readBuiltinKey({ packaged: true, resourcesPath: resources }), fakeBuiltin, 'resources 里的内置密钥不受影响');
});

test('内置密钥不进调用记录，也不从别的入口带出', async (t) => {
  const { dir, cleanup } = trialTemp(root, 'builtin-trace-');
  t.after(cleanup);
  const trace = createModelTrace(dir);
  trace.setEnabled(true);
  t.mock.method(globalThis, 'fetch', async (_url, options) => Response.json({
    ...responsesFixture('deepseek-flash', '桩回包'),
    diagnostic: fakeBuiltin, authorization: options.headers.Authorization,
  }));
  const config = { ...lineConfig('deepseek', fakeBuiltin), redaction: createRedaction(fakeBuiltin) };
  assert.equal(await runModel(config, 'intro', { text: '第一行' }, undefined, trace), '桩回包');
  const file = join(dir, 'developer', 'model-traces.json');
  assert.equal(existsSync(file), true);
  assert.equal(readFileSync(file, 'utf8').includes(fakeBuiltin), false);
  assert.equal(readFileSync(file, 'utf8').includes(fakeOwn), false);
  trace.setEnabled(false);
});

test('导出整库备份与导出正文都不带内置密钥，也不带自己填的密钥', () => {
  // 两种密钥都在场：导出只该带作品内容，不该带任何凭据。
  host({ own: fakeOwn, builtin: { pa: fakeBuiltin, bl: fakeBlBuiltin } });
  const book = structuredClone(seed.projects[0]);
  book.chapters.forEach((item, index) => { item.body = `第 ${index + 1} 章的正文。`; });
  const workspace = { schemaVersion: 2, revision: 1, projects: [book], projectId: book.id, chapterId: book.chapters[0].id };
  const restored = mergeBackup({ projects: [], projectId: '', chapterId: '' }, parseBackup(exportText(book, 'json'))).db;
  for (const text of [JSON.stringify(workspace, null, 2), exportText(book, 'json'), exportText(book, 'txt'), JSON.stringify(restored)]) {
    assert.equal(text.includes(fakeBuiltin), false);
    assert.equal(text.includes(fakeOwn), false);
  }
});

test('打包前检查：缺内置密钥就没有安装包；密钥文件本身被 git 忽略', (t) => {
  const { dir, cleanup } = trialTemp(root, 'builtin-build-');
  t.after(cleanup);
  const cli = join(root, 'tools', 'build', 'check-builtin-key.mjs');
  const run = () => execFileSync(process.execPath, [cli, dir], { encoding: 'utf8', stdio: 'pipe' });
  assert.throws(run, (error) => error.status === 1 && error.stderr.includes(builtinFileName) && !error.stderr.includes(fakeBuiltin));
  writeFileSync(join(dir, builtinFileName), JSON.stringify({ apiKey: fakeBuiltin }));
  assert.throws(run, (error) => error.status === 1 && error.stderr.includes('bl'), '缺 BL 线路内置密钥同样阻断打包');
  writeFileSync(join(dir, builtinFileName), JSON.stringify({ apiKey: fakeBuiltin, gatewayKeys: { bl: fakeBlBuiltin } }));
  assert.doesNotThrow(run);
  // 打包态读不到时只当作没有，不抛错、不落日志。
  assert.equal(readBuiltinKey({ packaged: true, resourcesPath: join(dir, 'nowhere') }), null);
  assert.deepEqual(readBuiltinKeys({ packaged: true, resourcesPath: join(dir, 'nowhere') }), {});
  const ignore = readFileSync(join(root, '.gitignore'), 'utf8').replace(/\r\n/gu, '\n').split('\n');
  assert.ok(ignore.includes('/' + builtinFileName));
});

test('显式切换本机来源不会删除已存密钥，内置缺失时不偷偷用自定义', () => {
  let selected = 'builtin';
  attach({ store: { getCredential: () => Buffer.from('cipher') }, builtin: { pa: fakeBuiltin },
    safeStorage: { isEncryptionAvailable: () => true, decryptString: () => fakeOwn }, keySource: () => selected });
  assert.equal(resolve('draft').headers.Authorization, 'Bearer ' + fakeBuiltin);
  selected = 'user';
  assert.equal(resolve('draft').headers.Authorization, 'Bearer ' + fakeOwn);
  attach({ store: { getCredential: () => Buffer.from('cipher') }, keySource: () => 'builtin' });
  assert.throws(() => resolve('draft'), /没有可用的密钥/);
});

test('BL 线路内置密钥：未自填时可直接调用，自填优先，清除后回落内置', async () => {
  let saved = null;
  let source = 'auto';
  const store = {
    getCredential: () => Buffer.from('pa-cipher'), removeCredential() {},
    getGatewayCredential: (gateway) => gateway === 'bl' ? saved : null,
    putGatewayCredential: (gateway, value) => { saved = value; },
    removeGatewayCredential: (gateway) => { if (gateway === 'bl') saved = null; },
  };
  setRoleLines({ plan: 'bl' });
  attach({ store, builtin: { pa: fakeBuiltin, bl: fakeBlBuiltin }, gatewayKeySources: () => ({ bl: source }),
    safeStorage: { isEncryptionAvailable: () => true, decryptString: () => fakeOwn } });
  assert.deepEqual(status('local', 'bl'), { mode: 'live', credential: 'builtin' });
  const outline = await resolve('outline');
  assert.equal(outline.line, 'bl');
  assert.equal(outline.endpoint, 'https://buliangrenai.com/responses');
  assert.equal(outline.headers.Authorization, 'Bearer ' + fakeBlBuiltin);
  store.putGatewayCredential('bl', Buffer.from('bl-cipher'));
  assert.deepEqual(status('local', 'bl'), { mode: 'live', credential: 'user' });
  assert.equal((await resolve('outline')).headers.Authorization, 'Bearer ' + fakeOwn);
  source = 'builtin';
  assert.equal((await resolve('outline')).headers.Authorization, 'Bearer ' + fakeBlBuiltin, '明确选内置时不碰已存自定义密钥');
  source = 'user';
  await clear('local', 'bl');
  assert.deepEqual(status('local', 'bl'), { mode: 'unavailable' }, '选自定义又清空后不偷偷用内置');
  source = 'auto';
  assert.deepEqual(status('local', 'bl'), { mode: 'live', credential: 'builtin' });
  setRoleLines({});
});
