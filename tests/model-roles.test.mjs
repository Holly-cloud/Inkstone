import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gateway, isRoleLine, lineFor, lines, roleCatalog, setRoleLines } from '../src/model-access/routes.js';
import { modelPage } from '../src/model-access/model-view.js';
import { roles } from '../src/model-access/roles.js';
import { createAppConfig } from '../src/desktop/config/app-config.mjs';
import { runModel } from '../src/model-access/service.mjs';
import * as credentials from '../src/model-access/credentials/index.mjs';
import { attach } from '../src/model-access/credentials/local-source.mjs';

// 改造前 routes.js 里写死的任务到线路映射：默认岗位线路必须逐条复现它。
const before = {
  'formal-prepare': 'gpt', bootstrap: 'gpt', outline: 'gpt', extract: 'gpt', facts: 'gpt', 'formal-handoff': 'gpt',
  brainstorm: 'gemini', dialogue: 'gemini',
  draft: 'deepseek', 'formal-chapter': 'deepseek', 'trial-chapter': 'deepseek', intro: 'deepseek', review: 'deepseek',
  revise: 'deepseek', assistant: 'deepseek', 'rule-complete': 'deepseek', 'rule-polish': 'deepseek',
};

test('岗位默认线路逐条复现改造前的任务映射，未知任务仍不路由', () => {
  setRoleLines({});
  assert.deepEqual(Object.fromEntries(Object.keys(before).map((task) => [task, lineFor(task)])), before);
  assert.equal(lineFor('nope'), undefined);
  const catalog = roleCatalog();
  assert.deepEqual(catalog.roles.map((role) => [role.id, role.line]), [
    ['plan', 'gpt'], ['extract', 'gpt'], ['idea', 'gemini'], ['draft', 'deepseek'], ['intro', 'deepseek'],
    ['review', 'deepseek'], ['revise', 'deepseek'], ['assistant', 'deepseek'], ['rules', 'deepseek'],
  ]);
  assert.deepEqual(catalog.lines.map((line) => [line.lineId, line.model]), [
    ['gpt', 'gpt-6.2-sol'], ['gemini', 'gemini-4-neon'], ['deepseek', 'deepseek-flash'],
  ]);
  assert.equal(catalog.gateway, gateway);
});

test('每个模型任务只归一个岗位，岗位说明写全了给作者看的四个字段', () => {
  const seen = new Map();
  for (const [roleId, role] of Object.entries(roles)) {
    assert.ok(role.tasks.length, roleId + ' 没有任务');
    for (const task of role.tasks) {
      assert.equal(seen.has(task), false, task + ' 被两个岗位同时占用');
      seen.set(task, roleId);
    }
    for (const key of ['name', 'summary', 'detail']) assert.ok(role[key]?.trim(), roleId + ' 缺 ' + key);
    assert.ok(Object.hasOwn(lines, role.line), roleId + ' 的默认线路不存在');
  }
  assert.deepEqual([...seen.keys()].sort(), Object.keys(before).sort(), '岗位覆盖的任务与改造前完全一致');
});

test('换岗位线路立刻生效，非法岗位或线路被丢弃', () => {
  setRoleLines({ draft: 'gemini' });
  assert.equal(lineFor('draft'), 'gemini');
  assert.equal(lineFor('formal-chapter'), 'gemini', '同一岗位的任务一起换');
  assert.equal(lineFor('assistant'), 'deepseek', '没改的岗位不动');
  assert.deepEqual(setRoleLines({ draft: 'gemini', review: 'nope', bogus: 'gpt' }), { draft: 'gemini' });
  assert.equal(isRoleLine('draft', 'gpt'), true);
  assert.equal(isRoleLine('draft', 'claude'), false);
  setRoleLines({});
  assert.equal(lineFor('draft'), 'deepseek');
});

test('岗位选择写进现有配置文件，重启后仍生效', () => {
  const directory = mkdtempSync(join(tmpdir(), 'inkstone-roles-'));
  try {
    const config = createAppConfig(directory);
    assert.deepEqual(config.get().roleLines, {}, '没选过就用默认');
    config.update({ roleLines: { draft: 'gemini', review: 'gpt' }, localKeySource: 'builtin' });
    const reopened = createAppConfig(directory);
    assert.deepEqual(reopened.get().roleLines, { draft: 'gemini', review: 'gpt' });
    assert.equal(reopened.get().localKeySource, 'builtin');
    setRoleLines(reopened.get().roleLines);
    assert.equal(lineFor('formal-chapter'), 'gemini');
    assert.equal(lineFor('extract'), 'gpt');
    // 文件被改坏时只丢坏键，不拖累其余岗位，也不让未知线路混进来。
    writeFileSync(join(directory, 'app-config.json'), JSON.stringify({ roleLines: { draft: 'claude', idea: 'gpt', nope: 'gpt' } }), 'utf8');
    setRoleLines(createAppConfig(directory).get().roleLines);
    assert.equal(isRoleLine('draft', 'claude'), false);
    assert.equal(lineFor('draft'), 'deepseek');
    assert.equal(lineFor('brainstorm'), 'gpt');
  } finally {
    setRoleLines({});
    rmSync(directory, { recursive: true, force: true });
  }
});

test('改岗位后，下一次请求真的发到新线路（本地桩记录实际端点与密钥头）', async () => {
  let cipher = Buffer.from('cipher');
  attach({
    store: { getCredential: () => cipher, removeCredential: () => { cipher = null; } },
    safeStorage: { isEncryptionAvailable: () => true, decryptString: () => 'synthetic-key' },
  });
  const seen = [];
  const transport = async (endpoint, request) => {
    seen.push({ endpoint, headers: request.headers, body: JSON.parse(request.body) });
    return Response.json({ candidates: [{ content: { parts: [{ text: '应约而来的雨。' }] }, finishReason: 'STOP' }] });
  };
  try {
    setRoleLines({ draft: 'gemini' });
    const config = await credentials.resolve('draft');
    assert.equal(config.line, 'gemini');
    assert.equal(await runModel(config, 'draft', { bodyEnding: '海面起了雾' }, null, null, transport), '应约而来的雨。');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].endpoint, gateway + '/v1beta/models/' + encodeURIComponent('gemini-4-neon') + ':generateContent');
    assert.equal(seen[0].headers['x-goog-api-key'], 'synthetic-key');
    assert.equal(seen[0].body.systemInstruction.parts[0].text.includes('中文小说写作助手'), true, '走的仍是续写的任务说明');
    // 换回来以后同一条任务回到默认线路。
    setRoleLines({});
    const back = await credentials.resolve('draft');
    assert.equal(back.line, 'deepseek');
    assert.equal(back.endpoint, gateway + '/v1/responses');
    assert.equal(back.headers.Authorization, 'Bearer synthetic-key');
  } finally {
    setRoleLines({});
  }
});

test('模型线路页只有两个本机来源，自定义表单按需展开且不回填', () => {
  const builtin = modelPage({ key: { mode: 'live', selected: 'builtin' }, editable: true });
  assert.equal((builtin.match(/type="radio"/g) ?? []).length, 2);
  assert.match(builtin, /内置密钥/);
  assert.match(builtin, /自定义密钥/);
  assert.doesNotMatch(builtin, /model-key-form|云端|可用线路/);
  const custom = modelPage({ key: { mode: 'live', selected: 'user', saved: true }, editable: true });
  assert.match(custom, /value="user" checked/);
  assert.match(custom, /••••••••/);
  assert.doesNotMatch(custom.match(/<input id="model-key-input"[^>]+>/)[0], /value=/);
});
