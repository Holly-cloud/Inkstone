import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gateways, isRoleLine, lineFor, lineLabel, lines, roleCatalog, setLineModels, setRoleLines } from '../src/model-access/routes.js';
import { modelPage } from '../src/model-access/model-view.js';
import { roles } from '../src/model-access/roles.js';
import { createAppConfig } from '../src/desktop/config/app-config.mjs';
import { runModel } from '../src/model-access/service.mjs';
import * as credentials from '../src/model-access/credentials/index.mjs';
import { attach } from '../src/model-access/credentials/local-source.mjs';

// 所有模型任务归属固定岗位；未手动改过时，每个岗位默认都走 deepseek 线路（deepseek-flash）。
const defaultLines = {
  'formal-prepare': 'deepseek', bootstrap: 'deepseek', outline: 'deepseek', extract: 'deepseek', facts: 'deepseek', 'formal-handoff': 'deepseek',
  brainstorm: 'deepseek', dialogue: 'deepseek',
  draft: 'deepseek', 'formal-chapter': 'deepseek', 'formal-prose-repair': 'deepseek', 'trial-chapter': 'deepseek', intro: 'deepseek', review: 'deepseek',
  revise: 'deepseek', assistant: 'deepseek', 'rule-complete': 'deepseek', 'rule-polish': 'deepseek',
  'technique-extract': 'deepseek',
  'migration-extract': 'deepseek', 'migration-merge': 'deepseek', 'migration-abstract': 'deepseek', 'migration-map': 'deepseek', 'migration-review': 'deepseek',
};

test('所有岗位默认线路统一走 deepseek，未知任务仍不路由', () => {
  setRoleLines({});
  assert.deepEqual(Object.fromEntries(Object.keys(defaultLines).map((task) => [task, lineFor(task)])), defaultLines);
  assert.equal(lineFor('nope'), undefined);
  const catalog = roleCatalog();
  assert.deepEqual(catalog.roles.map((role) => [role.id, role.line]), [
    ['plan', 'deepseek'], ['extract', 'deepseek'], ['idea', 'deepseek'], ['draft', 'deepseek'], ['intro', 'deepseek'],
    ['review', 'deepseek'], ['revise', 'deepseek'], ['assistant', 'deepseek'], ['exemplar', 'deepseek'], ['migration', 'deepseek'], ['rules', 'deepseek'],
  ]);
  assert.deepEqual(catalog.lines.map((line) => [line.lineId, line.model, line.gateway]), [
    ['gemini', 'gemini-4-neon', 'pa'], ['deepseek', 'deepseek-flash', 'pa'], ['gc', 'gpt-6.2-sol', 'gc'], ['bl', 'gpt-6.3-astra', 'bl'],
  ]);
  assert.deepEqual(catalog.gateways.map((gateway) => [gateway.id, gateway.baseUrl]), [['pa', 'https://cf.api.fan'], ['gc', 'https://gptcodex.top/v1'], ['bl', 'https://buliangrenai.com']]);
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
  assert.deepEqual([...seen.keys()].sort(), [...Object.keys(defaultLines), 'formal-approval-extract'].sort(), '岗位覆盖的任务清单不变');
});

test('换岗位线路立刻生效，非法岗位或线路被丢弃', () => {
  setRoleLines({ draft: 'gemini' });
  assert.equal(lineFor('draft'), 'gemini');
  assert.equal(lineFor('formal-chapter'), 'gemini', '同一岗位的任务一起换');
  assert.equal(lineFor('assistant'), 'deepseek', '没改的岗位不动');
  assert.deepEqual(setRoleLines({ draft: 'gemini', review: 'nope', bogus: 'gc' }), { draft: 'gemini' });
  assert.equal(isRoleLine('draft', 'gc'), true);
  assert.equal(isRoleLine('draft', 'claude'), false);
  setRoleLines({});
  assert.equal(lineFor('draft'), 'deepseek');
  setRoleLines({ draft: 'bl' });
  assert.equal(lineFor('formal-chapter'), 'bl', '手动选择的岗位线路仍在');
  assert.equal(lineLabel(lineFor('draft')), 'BL 线路 · GPT · gpt-6.3-astra', '手动选 BL 仍用其默认模型 gpt-6.3-astra');
  setRoleLines({});
});

test('岗位选择写进现有配置文件，重启后仍生效', () => {
  const directory = mkdtempSync(join(tmpdir(), 'inkstone-roles-'));
  try {
    const config = createAppConfig(directory);
    assert.deepEqual(config.get().roleLines, {}, '没选过就用默认');
    config.update({ roleLines: { draft: 'gemini', review: 'gc' }, localKeySource: 'builtin' });
    const reopened = createAppConfig(directory);
    assert.deepEqual(reopened.get().roleLines, { draft: 'gemini', review: 'gc' });
    assert.equal(reopened.get().localKeySource, 'builtin');
    setRoleLines(reopened.get().roleLines);
    assert.equal(lineFor('formal-chapter'), 'gemini');
    assert.equal(lineFor('extract'), 'deepseek');
    // 文件被改坏时只丢坏键，不拖累其余岗位，也不让未知线路混进来。
    writeFileSync(join(directory, 'app-config.json'), JSON.stringify({ roleLines: { draft: 'claude', idea: 'gc', nope: 'gc' } }), 'utf8');
    setRoleLines(createAppConfig(directory).get().roleLines);
    assert.equal(isRoleLine('draft', 'claude'), false);
    assert.equal(lineFor('draft'), 'deepseek');
    assert.equal(lineFor('brainstorm'), 'gc');
  } finally {
    setRoleLines({});
    rmSync(directory, { recursive: true, force: true });
  }
});

test('线路模型选择写进现有配置文件，重启后仍生效，旧配置与坏值安全回退', () => {
  const directory = mkdtempSync(join(tmpdir(), 'inkstone-line-models-'));
  try {
    const config = createAppConfig(directory);
    assert.deepEqual(config.get().lineModels, {}, '没选过就用默认模型');
    config.update({ lineModels: { bl: 'gpt-6.2-sol', gc: 'bad-model' }, roleLines: { draft: 'bl' } });
    const reopened = createAppConfig(directory);
    assert.deepEqual(reopened.get().lineModels, { bl: 'gpt-6.2-sol', gc: 'bad-model' });
    assert.equal(reopened.get().roleLines.draft, 'bl');
    assert.deepEqual(setLineModels(reopened.get().lineModels), { bl: 'gpt-6.2-sol' });
    assert.equal(lineLabel('bl'), 'BL 线路 · GPT · gpt-6.2-sol', '已手动选择的模型不被新默认覆盖');
    assert.equal(lineLabel('gc'), 'GC 线路 · GPT · gpt-6.2-sol', 'GC 默认模型不受坏值影响');
    // 旧配置没有 lineModels 字段时直接回退默认，不报错。
    writeFileSync(join(directory, 'app-config.json'), JSON.stringify({ roleLines: {} }), 'utf8');
    const old = createAppConfig(directory);
    assert.deepEqual(old.get().lineModels, {});
    setLineModels(old.get().lineModels);
    assert.equal(lineLabel('bl'), 'BL 线路 · GPT · gpt-6.3-astra');
    // 文件里出现未知线路或未知模型时只丢坏值。
    writeFileSync(join(directory, 'app-config.json'), JSON.stringify({ lineModels: { bl: 'gpt-6.2-sol', nope: 'x', gc: 'gpt-6.3-astra' } }), 'utf8');
    setLineModels(createAppConfig(directory).get().lineModels);
    assert.equal(lineLabel('bl'), 'BL 线路 · GPT · gpt-6.2-sol');
    assert.equal(lineLabel('gc'), 'GC 线路 · GPT · gpt-6.2-sol');
  } finally {
    setLineModels({});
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
    assert.equal(seen[0].endpoint, gateways.pa.baseUrl + '/v1beta/models/' + encodeURIComponent('gemini-4-neon') + ':generateContent');
    assert.equal(seen[0].headers['x-goog-api-key'], 'synthetic-key');
    assert.equal(seen[0].body.systemInstruction.parts[0].text.includes('中文小说写作助手'), true, '走的仍是续写的任务说明');
    // 换回来以后同一条任务回到默认线路。
    setRoleLines({});
    const back = await credentials.resolve('draft');
    assert.equal(back.line, 'deepseek');
    assert.equal(back.endpoint, gateways.pa.baseUrl + '/v1/responses');
    assert.equal(back.headers.Authorization, 'Bearer synthetic-key');
  } finally {
    setRoleLines({});
  }
});

test('模型线路页按线路分组，各带网关与组内模型，密钥表单按线路展开且不回填', () => {
  const catalog = roleCatalog();
  const builtin = modelPage({ ...catalog, keys: { pa: { mode: 'live', selected: 'builtin' }, gc: { mode: 'unavailable', selected: 'auto' }, bl: { mode: 'live', selected: 'builtin' } }, editable: true });
  assert.equal((builtin.match(/type="radio"/g) ?? []).length, 4, 'Pa 与 BL 线路有内置/自定义来源开关');
  assert.match(builtin, /内置密钥/);
  assert.match(builtin, /自定义密钥/);
  assert.doesNotMatch(builtin, /model-key-form-pa|云端|可用线路/, '选内置密钥时 Pa 线路不展开输入框');
  // 每条线路各带自己的网关，组内只列这条线路的模型。
  assert.match(builtin, /Pa 线路<\/h3><code>https:\/\/cf\.api\.fan<\/code>/);
  assert.match(builtin, /GC 线路<\/h3><code>https:\/\/gptcodex\.top\/v1<\/code>/);
  assert.match(builtin, /BL 线路<\/h3><code>https:\/\/buliangrenai\.com<\/code>/);
  const [pa, gc, bl] = [...builtin.matchAll(/<ul class="gateway-models">([\s\S]*?)<\/ul>/gu)].map((match) => match[1]);
  assert.match(pa, /Gemini · gemini-4-neon[\s\S]*DeepSeek · deepseek-flash/);
  assert.doesNotMatch(pa, /gpt-6\.2-sol|gpt-6\.3-astra/);
  assert.match(gc, /GPT · gpt-6\.2-sol/);
  assert.doesNotMatch(gc, /gemini-4-neon|deepseek-flash/);
  assert.match(bl, /data-line-model="bl"/);
  assert.match(bl, /<option value="gpt-6\.2-sol">gpt-6\.2-sol<\/option>/);
  assert.match(bl, /<option value="gpt-6\.3-astra" selected>gpt-6\.3-astra<\/option>/);
  assert.doesNotMatch(bl, /gemini-4-neon|deepseek-flash/);
  assert.match(pa, /仅此模型/g, '单模型线路明确显示，不提供切换下拉');
  assert.equal((pa.match(/line-model-select/g) ?? []).length, 0);
  assert.match(gc, /仅此模型/);
  assert.equal((gc.match(/line-model-select/g) ?? []).length, 0);
  // 岗位行直接写清线路名与模型，不展开下拉也知道走哪条线路；线路名只出现一次，不再套一层分组。
  assert.doesNotMatch(builtin, /<optgroup/);
  // 左栏选组，右侧一次只显示一组：密钥页只有线路，岗位页只有岗位行。
  assert.match(builtin, /data-value="keys" aria-current="true"/);
  assert.doesNotMatch(builtin, /data-role-line/);
  const roleHtml = modelPage({ ...catalog, keys: { pa: { mode: 'live', selected: 'builtin' }, gc: { mode: 'unavailable', selected: 'auto' }, bl: { mode: 'live', selected: 'builtin' } }, editable: true, group: 'roles' });
  assert.match(roleHtml, /data-value="roles" aria-current="true"/);
  assert.doesNotMatch(roleHtml, /gateway-card/);
  assert.match(roleHtml, /<option value="deepseek" selected>Pa 线路 · DeepSeek · deepseek-flash<\/option>/);
  assert.equal((roleHtml.match(/<option value="deepseek" selected>/g) ?? []).length, 11, '十一个岗位默认都选 DeepSeek（含范本拆解）');
  assert.match(roleHtml, /<option value="gemini">Pa 线路 · Gemini · gemini-4-neon<\/option>/);
  assert.match(roleHtml, /<option value="gc">GC 线路 · GPT · gpt-6\.2-sol<\/option>/);
  assert.match(roleHtml, /<option value="bl">BL 线路 · GPT · gpt-6\.3-astra<\/option>/);
  try {
    setLineModels({ bl: 'gpt-6.2-sol' });
    const switched = modelPage({ ...roleCatalog(), keys: { pa: { mode: 'live', selected: 'builtin' } }, editable: true });
    const switchedBl = [...switched.matchAll(/<ul class="gateway-models">([\s\S]*?)<\/ul>/gu)].map((match) => match[1])[2];
    assert.match(switchedBl, /<option value="gpt-6\.2-sol" selected>/);
    const switchedRoles = modelPage({ ...roleCatalog(), keys: {}, editable: true, group: 'roles' });
    assert.match(switchedRoles, /<option value="bl">BL 线路 · GPT · gpt-6\.2-sol<\/option>/);
    const switchedDiagnosis = modelPage({ ...roleCatalog(), keys: {}, editable: true });
    assert.match(switchedDiagnosis, /<option value="bl">BL 线路 · GPT · gpt-6\.2-sol<\/option>/);
  } finally { setLineModels({}); }

  const custom = modelPage({ ...catalog, keys: { pa: { mode: 'live', selected: 'user', saved: true }, gc: { mode: 'unavailable', selected: 'auto' }, bl: { mode: 'live', selected: 'user', saved: true } }, editable: true });
  assert.match(custom, /value="user" checked/);
  assert.match(custom, /••••••••/);
  assert.doesNotMatch(custom.match(/<input id="model-key-input-pa"[^>]+>/)[0], /value=/);
  assert.match(custom, /<input id="model-key-input-gc"[^>]+>/, 'GC 线路没有内置密钥，始终给出输入框');
  assert.match(custom, /<input id="model-key-input-bl"[^>]+>/, 'BL 线路选自定义密钥时给出输入框');
  const blBuiltin = modelPage({ ...catalog, keys: { pa: { mode: 'live', selected: 'builtin' }, gc: { mode: 'unavailable', selected: 'auto' }, bl: { mode: 'live', selected: 'builtin' } }, editable: true });
  assert.doesNotMatch(blBuiltin, /model-key-form-bl/, 'BL 线路选内置密钥时不展开输入框');
});
