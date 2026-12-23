import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppConfig } from '../src/desktop/config/app-config.mjs';
import { openCloudSession } from '../src/desktop/storage/cloud-session.mjs';
import { openStore } from '../src/desktop/storage/store.mjs';
import * as credentials from '../src/model-access/credentials/index.mjs';
import { modelPage } from '../src/model-access/model-view.js';
import { resetModelSettings } from '../src/model-access/reset.mjs';
import { roleCatalog, setLineModels, setRoleLines } from '../src/model-access/routes.js';

const fakePa = 'synthetic-reset-pa-00000001';
const fakeBl = 'synthetic-reset-bl-00000002';
const fakeStale = 'synthetic-reset-stale-00000003';
const cloudAccount = { baseUrl: 'https://cloud.example.test', account: { id: 'acc_reset', username: 'synthetic-author', status: 'active' } };

function seed(directory) {
  const store = openStore(join(directory, 'writing.sqlite'));
  store.putSnapshot(JSON.stringify({ projects: [{ id: 'reset-book', title: '重置测试作品', chapters: [] }], projectId: 'reset-book' }), 0);
  store.putCredential(Buffer.from(fakePa, 'utf8'));
  store.putGatewayCredential('bl', Buffer.from(fakeBl, 'utf8'));
  store.putGatewayCredential('stale', Buffer.from(fakeStale, 'utf8'));
  store.recordLineDiagnosis('draft', { ok: true, at: '2026-12-23T00:00:00.000Z' });
  const accountFile = join(directory, 'account.bin');
  writeFileSync(accountFile, JSON.stringify(cloudAccount), 'utf8');
  const config = createAppConfig(directory);
  config.update({
    modelSource: 'cloud', cloudBaseUrl: 'https://cloud.example.test',
    roleLines: { draft: 'bl' }, lineModels: { bl: 'gpt-6.3-astra' },
    localKeySource: 'user', gatewayKeySources: { bl: 'builtin', stale: 'user' },
  });
  setRoleLines(config.get().roleLines);
  setLineModels(config.get().lineModels);
  credentials.attach({
    config,
    local: { store, builtin: { pa: 'synthetic-builtin-pa', bl: 'synthetic-builtin-bl' }, keySource: () => config.get().localKeySource, gatewayKeySources: () => config.get().gatewayKeySources },
    cloud: { secrets: openCloudSession({ file: accountFile }) },
  });
  return { store, config, accountFile };
}

test('重置模型线路：清空岗位线路、线路模型、密钥偏好与本机全部密钥，保留云端登录与其他数据', () => {
  const directory = mkdtempSync(join(tmpdir(), 'inkstone-reset-'));
  const { store, config, accountFile } = seed(directory);
  try {
    const beforeSnapshot = store.getSnapshot();
    const beforeAccount = readFileSync(accountFile, 'utf8');
    assert.equal(roleCatalog().roles.find((role) => role.id === 'draft')?.line, 'bl');
    assert.equal(credentials.status().source, 'cloud');

    resetModelSettings({ config });

    const saved = config.get();
    assert.deepEqual(saved.roleLines, {});
    assert.deepEqual(saved.lineModels, {});
    assert.equal(saved.localKeySource, 'auto');
    assert.deepEqual(saved.gatewayKeySources, {});
    assert.equal(saved.modelSource, 'cloud', '不重置模型来源');
    assert.equal(saved.cloudBaseUrl, 'https://cloud.example.test', '不重置云端服务地址');
    assert.equal(store.getCredential(), null, 'Pa 旧凭据已删除');
    assert.equal(store.getGatewayCredential('bl'), null, 'BL 网关密钥已删除');
    assert.equal(store.getGatewayCredential('stale'), null, '所有网关密钥都删除');
    assert.deepEqual(roleCatalog().roles.map((role) => [role.id, role.line]).filter(([id]) => id === 'draft'), [['draft', 'deepseek']]);
    assert.deepEqual(roleCatalog().lines.map((line) => [line.lineId, line.model]), [['gemini', 'gemini-4-neon'], ['deepseek', 'deepseek-flash'], ['bl', 'gpt-6.3-astra']]);
    assert.equal(store.getSnapshot(), beforeSnapshot, '作品快照不变');
    assert.deepEqual(store.lineDiagnosis('draft').last, { ok: true, at: '2026-12-23T00:00:00.000Z' }, '线路诊断记录不变');
    assert.equal(readFileSync(accountFile, 'utf8'), beforeAccount, '云端登录会话文件不变');
    assert.equal(credentials.status().source, 'cloud', '仍使用云端来源');
    assert.equal(credentials.status().account?.username, 'synthetic-author');

    const stored = createAppConfig(directory).get();
    assert.deepEqual([stored.roleLines, stored.lineModels, stored.localKeySource, stored.gatewayKeySources], [{}, {}, 'auto', {}], '重置结果已落盘，重启仍生效');
  } finally {
    setRoleLines({});
    setLineModels({});
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('重置失败不删除本机密钥，也不改动岗位线路', () => {
  const directory = mkdtempSync(join(tmpdir(), 'inkstone-reset-fail-'));
  const { store, config } = seed(directory);
  try {
    const broken = {
      get: () => config.get(),
      update: () => { throw Object.assign(new Error('设置未能保存到本机。'), { publicMessage: '设置未能保存到本机，请检查数据目录是否可写。' }); },
    };
    assert.throws(() => resetModelSettings({ config: broken }), /设置未能保存到本机/);
    assert.match(Buffer.from(store.getCredential()).toString('utf8'), /synthetic-reset-pa/);
    assert.match(Buffer.from(store.getGatewayCredential('bl')).toString('utf8'), /synthetic-reset-bl/);
    assert.deepEqual(roleCatalog().roles.find((role) => role.id === 'draft')?.line, 'bl');
    assert.equal(config.get().localKeySource, 'user');
  } finally {
    setRoleLines({});
    setLineModels({});
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('模型设置页在左栏提供全部重置入口', () => {
  const html = modelPage({ ...roleCatalog(), keys: {}, editable: true });
  assert.ok(html.includes('class="model-rail-reset"'));
  assert.ok(html.includes('data-action="reset-model-settings"'));
  assert.ok(html.includes('<span>全部重置为默认设置</span>'));
  assert.match(html, /aria-label="模型设置分组"/);
});
