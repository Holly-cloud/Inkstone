import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

// 只改项目源码默认值与仓库根的内置密钥文件，不读写应用运行数据。
export const projectRoot = resolve(import.meta.dirname, '../..');
export const routesRelative = 'src/model-access/routes.js';
export const rolesRelative = 'src/model-access/roles.js';
export const keyRelative = 'builtin-key.json';

const ID_SHAPE = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const KEY_SHAPE = /^[\x21-\x7e]{8,1024}$/u;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/u;
const PROTOCOLS = new Set(['gemini', 'responses']);
const MAX_ITEMS = 200;
const MAX_MODELS = 200;
const RESERVED_IDS = new Set(['__proto__']);

export class ManagerError extends Error {
  constructor(message, { errors, status = 400 } = {}) {
    super(message);
    this.name = 'ManagerError';
    this.errors = errors?.length ? errors : [{ path: '', message }];
    this.status = status;
  }
}

const plain = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const quote = (value) => "'" + String(value)
  .replaceAll('\\', '\\\\')
  .replaceAll("'", "\\'")
  .replaceAll('\r', '\\r')
  .replaceAll('\n', '\\n')
  .replaceAll('\t', '\\t')
  .replaceAll('\u2028', '\\u2028')
  .replaceAll('\u2029', '\\u2029') + "'";

function objectBounds(source, name) {
  const pattern = new RegExp('export\\s+const\\s+' + name + '\\s*=\\s*Object\\.freeze\\(\\s*\\{', 'u');
  const match = pattern.exec(source);
  if (!match) throw new ManagerError('源码中找不到 ' + name + ' 配置，未写入任何文件。', { status: 500 });
  const start = match.index + match[0].lastIndexOf('{');
  let depth = 0;
  let quoteChar = null;
  for (let i = start; i < source.length; i++) {
    const char = source[i];
    const next = source[i + 1];
    if (quoteChar) {
      if (char === '\\') { i++; continue; }
      if (char === quoteChar) quoteChar = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') { quoteChar = char; continue; }
    if (char === '/' && next === '/') {
      const end = source.indexOf('\n', i + 2);
      i = end === -1 ? source.length - 1 : end;
      continue;
    }
    if (char === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length - 1 : end + 1;
      continue;
    }
    if (char === '{') depth++;
    if (char === '}') {
      depth--;
      if (depth === 0) {
        if (!/^\s*\)\s*;?/u.test(source.slice(i + 1, i + 80))) {
          throw new ManagerError('源码中的 ' + name + ' 配置结构无法识别，未写入任何文件。', { status: 500 });
        }
        return { start, end: i + 1 };
      }
    }
  }
  throw new ManagerError('源码中的 ' + name + ' 配置没有闭合，未写入任何文件。', { status: 500 });
}

function literalValue(source, name, bounds) {
  try {
    const value = new Function('"use strict"; return ({' + source.slice(bounds.start + 1, bounds.end - 1) + '});')();
    if (!plain(value)) throw new Error('not object');
    return value;
  } catch {
    throw new ManagerError('源码中的 ' + name + ' 配置无法解析，未写入任何文件。', { status: 500 });
  }
}

export function parseRoutesSource(source) {
  const gatewayBounds = objectBounds(source, 'gateways');
  const lineBounds = objectBounds(source, 'lines');
  const gatewayValue = literalValue(source, 'gateways', gatewayBounds);
  const lineValue = literalValue(source, 'lines', lineBounds);
  const gateways = Object.entries(gatewayValue).map(([id, gateway]) => {
    if (!plain(gateway)) throw new ManagerError('源码中的服务商配置格式无法识别，未写入任何文件。', { status: 500 });
    return {
      id,
      name: typeof gateway.name === 'string' ? gateway.name : '',
      baseUrl: typeof gateway.baseUrl === 'string' ? gateway.baseUrl : '',
      builtin: gateway.builtin === true,
    };
  });
  const lines = Object.entries(lineValue).map(([id, line]) => {
    if (!plain(line)) throw new ManagerError('源码中的线路配置格式无法识别，未写入任何文件。', { status: 500 });
    const models = Array.isArray(line.models) && line.models.length ? line.models.map(String) : [String(line.model ?? '')];
    return {
      id,
      name: typeof line.name === 'string' ? line.name : '',
      model: typeof line.model === 'string' ? line.model : '',
      models,
      protocol: typeof line.protocol === 'string' ? line.protocol : '',
      gateway: typeof line.gateway === 'string' ? line.gateway : '',
      baseUrl: typeof line.baseUrl === 'string' ? line.baseUrl : '',
      purpose: typeof line.purpose === 'string' ? line.purpose : '',
      stream: line.stream === true,
    };
  });
  return { gateways, lines };
}

export function parseRolesSource(source) {
  const bounds = objectBounds(source, 'roles');
  const value = literalValue(source, 'roles', bounds);
  return Object.entries(value).map(([id, role]) => ({
    id,
    name: typeof role?.name === 'string' ? role.name : id,
    summary: typeof role?.summary === 'string' ? role.summary : '',
    line: typeof role?.line === 'string' ? role.line : '',
  }));
}

const gatewayLine = (gateway) => '  ' + gateway.id + ': { name: ' + quote(gateway.name)
  + ', baseUrl: ' + quote(gateway.baseUrl) + (gateway.builtin ? ', builtin: true' : '') + ' },';

const lineLine = (line) => {
  const parts = [
    'name: ' + quote(line.name),
    'model: ' + quote(line.model),
    ...(line.models.length > 1 ? ['models: [' + line.models.map(quote).join(', ') + ']'] : []),
    'protocol: ' + quote(line.protocol),
    'gateway: ' + quote(line.gateway),
    'baseUrl: ' + quote(line.baseUrl),
    'purpose: ' + quote(line.purpose ?? ''),
    ...(line.stream ? ['stream: true'] : []),
  ];
  return '  ' + line.id + ': { ' + parts.join(', ') + ' },';
};

export function serializeRoutes(source, gateways, lines) {
  const gatewayBounds = objectBounds(source, 'gateways');
  const lineBounds = objectBounds(source, 'lines');
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const edits = [
    { ...gatewayBounds, text: '{' + eol + gateways.map(gatewayLine).join(eol) + eol + '}' },
    { ...lineBounds, text: '{' + eol + lines.map(lineLine).join(eol) + eol + '}' },
  ].sort((a, b) => b.start - a.start);
  let next = source;
  for (const edit of edits) next = next.slice(0, edit.start) + edit.text + next.slice(edit.end);
  return next;
}

function revisionOf(source, rolesSource, keyRaw) {
  return createHash('sha256').update(source).update('\0').update(rolesSource).update('\0').update(keyRaw ?? '\0missing').digest('hex');
}

function readKeyFile(root) {
  const path = join(root, keyRelative);
  if (!existsSync(path)) return { path, exists: false, raw: '', object: {}, error: null };
  try {
    const raw = readFileSync(path, 'utf8');
    const object = JSON.parse(raw);
    if (!plain(object)) throw new Error('not object');
    if (object.apiKey !== undefined && typeof object.apiKey !== 'string') throw new Error('apiKey');
    if (object.gatewayKeys !== undefined && !plain(object.gatewayKeys)) throw new Error('gatewayKeys');
    return { path, exists: true, raw, object, error: null };
  } catch {
    return {
      path,
      exists: true,
      raw: '',
      object: null,
      error: '内置密钥文件 builtin-key.json 格式无法识别（应为 JSON 对象，apiKey 为字符串，gatewayKeys 为对象）。',
    };
  }
}

function keyEntries(object) {
  const entries = new Map();
  if (!plain(object)) return entries;
  if (plain(object.gatewayKeys)) for (const [id, value] of Object.entries(object.gatewayKeys)) entries.set(id, value);
  if (object.apiKey !== undefined) entries.set('pa', object.apiKey);
  return entries;
}

function keyObjectFrom(original, entries) {
  const next = {};
  if (plain(original)) for (const [name, value] of Object.entries(original)) {
    if (name !== 'apiKey' && name !== 'gatewayKeys') next[name] = value;
  }
  if (entries.has('pa')) next.apiKey = entries.get('pa');
  const gatewayEntries = [...entries.entries()].filter(([id]) => id !== 'pa');
  if (gatewayEntries.length) next.gatewayKeys = Object.fromEntries(gatewayEntries);
  return next;
}

export function getState(root = projectRoot) {
  const routesPath = join(root, routesRelative);
  const rolesPath = join(root, rolesRelative);
  if (!existsSync(routesPath)) throw new ManagerError('找不到源码文件 ' + routesRelative + '，请确认管理器放在 Inkstone 仓库内。', { status: 500 });
  if (!existsSync(rolesPath)) throw new ManagerError('找不到源码文件 ' + rolesRelative + '，请确认管理器放在 Inkstone 仓库内。', { status: 500 });
  const source = readFileSync(routesPath, 'utf8');
  const rolesSource = readFileSync(rolesPath, 'utf8');
  const current = parseRoutesSource(source);
  const roles = parseRolesSource(rolesSource);
  const keyStore = readKeyFile(root);
  const entries = keyEntries(keyStore.object);
  const hasValidKey = (id) => {
    const value = entries.get(id);
    return typeof value === 'string' && KEY_SHAPE.test(value);
  };
  return {
    gateways: current.gateways.map((gateway) => ({ ...gateway, hasBuiltinKey: hasValidKey(gateway.id) })),
    lines: current.lines,
    roles: roles.map(({ id, name, summary, line }) => ({ id, name, summary, line })),
    revision: revisionOf(source, rolesSource, keyStore.raw),
    meta: {
      routesFile: routesRelative,
      rolesFile: rolesRelative,
      keyFile: keyRelative,
      keyFileExists: keyStore.exists,
      keyFileError: keyStore.error,
    },
  };
}

function textField(raw, label, path, errors, { required = true, max = 200 } = {}) {
  let value = raw;
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') {
    errors.push({ path, message: label + '必须是文字。' });
    return '';
  }
  value = value.trim();
  if (!value && required) {
    errors.push({ path, message: label + '不能为空。' });
    return '';
  }
  if (value.length > max) {
    errors.push({ path, message: label + '不能超过 ' + max + ' 个字符。' });
    return '';
  }
  if (CONTROL_CHARS.test(value)) {
    errors.push({ path, message: label + '不能包含换行或控制字符。' });
    return '';
  }
  return value;
}

function idField(raw, label, path, errors) {
  const value = textField(raw, label, path, errors, { max: 64 });
  if (!value) return '';
  if (!ID_SHAPE.test(value)) {
    errors.push({ path, message: label + '只能包含英文字母、数字和下划线，且不能以数字开头。' });
    return '';
  }
  if (RESERVED_IDS.has(value)) {
    errors.push({ path, message: label + '不能使用保留名称「' + value + '」。' });
    return '';
  }
  return value;
}

function urlField(raw, label, path, errors) {
  let value = textField(raw, label, path, errors, { max: 500 });
  if (!value) return '';
  value = value.replace(/\/+$/u, '');
  try {
    const parsed = new URL(value);
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) throw new Error('protocol');
  } catch {
    errors.push({ path, message: label + '必须是 http:// 或 https:// 开头的有效地址。' });
    return '';
  }
  return value;
}

function normalizedLine(line) {
  return {
    id: line.id,
    name: line.name,
    model: line.model,
    models: line.models,
    protocol: line.protocol,
    gateway: line.gateway,
    baseUrl: line.baseUrl,
    purpose: line.purpose,
    stream: line.stream,
  };
}

function sameRoutes(parsed, gateways, lines) {
  const normalizeGateway = (gateway) => ({ id: gateway.id, name: gateway.name, baseUrl: gateway.baseUrl, builtin: gateway.builtin });
  return JSON.stringify(parsed.gateways.map(normalizeGateway)) === JSON.stringify(gateways.map(normalizeGateway))
    && JSON.stringify(parsed.lines.map(normalizedLine)) === JSON.stringify(lines.map(normalizedLine));
}

function writeAtomic(target, content) {
  const temp = join(dirname(target), '.' + basename(target) + '.model-lines-' + process.pid + '-' + randomBytes(4).toString('hex') + '.tmp');
  try {
    writeFileSync(temp, content, { encoding: 'utf8', flag: 'wx' });
    renameSync(temp, target);
  } finally {
    if (existsSync(temp)) {
      try { rmSync(temp, { force: true }); } catch {}
    }
  }
}

const verifyScript = `
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const mod = await import(process.env.MODEL_LINES_VERIFY_URL);
const expected = JSON.parse(readFileSync(0, 'utf8'));
const normalize = (id, line) => ({
  id, name: line.name, model: line.model,
  models: line.models?.length ? line.models : [line.model],
  protocol: line.protocol, gateway: line.gateway, baseUrl: line.baseUrl,
  purpose: line.purpose ?? '', stream: Boolean(line.stream),
});
for (const gateway of expected.gateways) {
  const actual = mod.gateways[gateway.id];
  assert.ok(actual, '缺少服务商 ' + gateway.id);
  assert.deepEqual({ id: gateway.id, name: actual.name, baseUrl: actual.baseUrl, builtin: Boolean(actual.builtin) }, gateway);
}
assert.equal(Object.keys(mod.gateways).length, expected.gateways.length);
for (const line of expected.lines) {
  const actual = mod.lines[line.id];
  assert.ok(actual, '缺少线路 ' + line.id);
  assert.deepEqual(normalize(line.id, actual), line);
  const config = mod.lineConfig(line.id, 'validation-key');
  assert.equal(config.model, line.model);
  assert.ok(config.endpoint.startsWith(line.baseUrl));
}
assert.equal(Object.keys(mod.lines).length, expected.lines.length);
const catalog = mod.roleCatalog();
assert.equal(catalog.lines.length, expected.lines.length);
for (const role of catalog.roles) assert.ok(Object.hasOwn(mod.lines, role.line), '岗位线路不存在：' + role.id);
for (const task of ['draft', 'outline', 'assistant']) assert.ok(Object.hasOwn(mod.lines, mod.lineFor(task)), '任务无法路由：' + task);
`;

function verifyRoutesImport(routesPath, expected) {
  try {
    execFileSync(process.execPath, ['--input-type=module', '--eval', verifyScript], {
      input: JSON.stringify(expected),
      env: { ...process.env, MODEL_LINES_VERIFY_URL: pathToFileURL(routesPath).href },
      encoding: 'utf8',
      timeout: 15000,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch {
    throw new ManagerError('写入后的 routes.js 未能通过导入验证，已恢复原文件。', { status: 500 });
  }
}

export function saveState(root = projectRoot, payload = {}) {
  const routesPath = join(root, routesRelative);
  const rolesPath = join(root, rolesRelative);
  if (!plain(payload)) throw new ManagerError('保存内容格式不正确，未写入任何文件。', { status: 400 });
  if (!existsSync(routesPath) || !existsSync(rolesPath)) throw new ManagerError('找不到源码中的模型线路配置文件，未写入任何文件。', { status: 500 });
  const source = readFileSync(routesPath, 'utf8');
  const rolesSource = readFileSync(rolesPath, 'utf8');
  const current = parseRoutesSource(source);
  const keyStore = readKeyFile(root);
  const currentRevision = revisionOf(source, rolesSource, keyStore.raw);
  if (payload.revision !== currentRevision) {
    throw new ManagerError('源码配置已被其他程序修改，已停止保存。请重新读取后再试。', { status: 409 });
  }
  if (keyStore.error) throw new ManagerError(keyStore.error + ' 未写入任何文件。', { status: 400 });
  if (!Array.isArray(payload.gateways) || !Array.isArray(payload.lines)) {
    throw new ManagerError('保存内容缺少服务商或线路清单，未写入任何文件。', { status: 400 });
  }
  if (payload.gateways.length > MAX_ITEMS || payload.lines.length > MAX_ITEMS) {
    throw new ManagerError('服务商或线路数量超出管理器可处理的上限（' + MAX_ITEMS + '）。', { status: 400 });
  }
  if (payload.keyChanges !== undefined && !Array.isArray(payload.keyChanges)) {
    throw new ManagerError('密钥变更清单格式不正确，未写入任何文件。', { status: 400 });
  }

  const errors = [];
  const currentGatewayIds = new Set(current.gateways.map((gateway) => gateway.id));
  const currentLineIds = new Set(current.lines.map((line) => line.id));
  const seenGatewayOrigins = new Set();
  const seenLineOrigins = new Set();

  const gateways = [];
  payload.gateways.forEach((raw, index) => {
    const at = 'gateways.' + index;
    if (!plain(raw)) { errors.push({ path: at, message: '第 ' + (index + 1) + ' 个服务商格式不正确。' }); return; }
    let originalId = null;
    if (raw.originalId !== undefined && raw.originalId !== null) {
      if (typeof raw.originalId !== 'string') errors.push({ path: at + '.originalId', message: '第 ' + (index + 1) + ' 个服务商的源码来源标记格式不正确。' });
      else {
        originalId = raw.originalId;
        if (!currentGatewayIds.has(originalId)) errors.push({ path: at + '.originalId', message: '源码中的服务商已被外部修改，请重新读取后再试。' });
        else if (seenGatewayOrigins.has(originalId)) errors.push({ path: at + '.originalId', message: '同一个服务商被重复提交。' });
        seenGatewayOrigins.add(originalId);
      }
    }
    if (raw.builtin !== undefined && typeof raw.builtin !== 'boolean') errors.push({ path: at + '.builtin', message: '内置密钥开关格式不正确。' });
    gateways.push({
      index,
      originalId,
      id: idField(raw.id, '服务商 ID', at + '.id', errors),
      name: textField(raw.name, '服务商名称', at + '.name', errors, { max: 120 }),
      baseUrl: urlField(raw.baseUrl, '服务商 Base URL', at + '.baseUrl', errors),
      builtin: raw.builtin === true,
    });
  });
  const gatewayById = new Map();
  for (const gateway of gateways) {
    if (!gateway.id) continue;
    if (gatewayById.has(gateway.id)) {
      errors.push({ path: 'gateways.' + gateway.index + '.id', message: '服务商 ID「' + gateway.id + '」重复了，请改成唯一的值。' });
    } else gatewayById.set(gateway.id, gateway);
  }
  if (payload.gateways.length === 0) errors.push({ path: 'gateways', message: '至少保留一个服务商。' });

  const lines = [];
  payload.lines.forEach((raw, index) => {
    const at = 'lines.' + index;
    if (!plain(raw)) { errors.push({ path: at, message: '第 ' + (index + 1) + ' 条线路格式不正确。' }); return; }
    let originalId = null;
    if (raw.originalId !== undefined && raw.originalId !== null) {
      if (typeof raw.originalId !== 'string') errors.push({ path: at + '.originalId', message: '第 ' + (index + 1) + ' 条线路的源码来源标记格式不正确。' });
      else {
        originalId = raw.originalId;
        if (!currentLineIds.has(originalId)) errors.push({ path: at + '.originalId', message: '源码中的线路已被外部修改，请重新读取后再试。' });
        else if (seenLineOrigins.has(originalId)) errors.push({ path: at + '.originalId', message: '同一条线路被重复提交。' });
        seenLineOrigins.add(originalId);
      }
    }
    const id = idField(raw.id, '线路 ID', at + '.id', errors);
    const name = textField(raw.name, '线路名称', at + '.name', errors, { max: 120 });
    const gateway = typeof raw.gateway === 'string' ? raw.gateway.trim() : '';
    if (!gateway) errors.push({ path: at + '.gateway', message: '所属服务商不能为空。' });
    else if (!gatewayById.has(gateway)) errors.push({ path: at + '.gateway', message: '所属服务商「' + gateway + '」不存在，请重新选择。' });
    if (!PROTOCOLS.has(raw.protocol)) errors.push({ path: at + '.protocol', message: '协议只能是 gemini 或 responses。' });
    if (raw.stream !== undefined && typeof raw.stream !== 'boolean') errors.push({ path: at + '.stream', message: '流式输出开关格式不正确。' });
    const models = [];
    const seenModels = new Set();
    if (!Array.isArray(raw.models)) {
      errors.push({ path: at + '.models', message: '模型清单格式不正确。' });
    } else {
      if (raw.models.length === 0) errors.push({ path: at + '.models', message: '模型清单至少需要一个模型。' });
      if (raw.models.length > MAX_MODELS) errors.push({ path: at + '.models', message: '模型清单最多支持 ' + MAX_MODELS + ' 个模型。' });
      raw.models.forEach((item, modelIndex) => {
        const model = textField(item, '第 ' + (modelIndex + 1) + ' 个模型', at + '.models', errors, { max: 200 });
        if (!model) return;
        if (seenModels.has(model)) errors.push({ path: at + '.models', message: '模型清单里的「' + model + '」重复了。' });
        else { seenModels.add(model); models.push(model); }
      });
    }
    const model = textField(raw.model, '默认模型', at + '.model', errors, { max: 200 });
    if (model && models.length && !seenModels.has(model)) {
      errors.push({ path: at + '.model', message: '默认模型「' + model + '」不在该线路的模型清单里。' });
    }
    lines.push({
      index,
      originalId,
      id,
      name,
      model,
      models,
      protocol: raw.protocol,
      gateway,
      baseUrl: urlField(raw.baseUrl, '线路 Base URL', at + '.baseUrl', errors),
      purpose: textField(raw.purpose, '线路用途', at + '.purpose', errors, { required: false, max: 240 }),
      stream: raw.stream === true,
    });
  });
  for (const oldGateway of current.gateways) {
    if (seenGatewayOrigins.has(oldGateway.id) || gatewayById.has(oldGateway.id)) continue;
    const used = lines.filter((line) => line.gateway === oldGateway.id);
    if (used.length) errors.push({ path: 'gateways', message: '服务商「' + (oldGateway.name || oldGateway.id) + '」还被 ' + used.length + ' 条线路使用，不能删除；请先改走或移除这些线路。' });
  }
  const lineById = new Map();
  for (const line of lines) {
    if (!line.id) continue;
    if (lineById.has(line.id)) errors.push({ path: 'lines.' + line.index + '.id', message: '线路 ID「' + line.id + '」重复了，请改成唯一的值。' });
    else lineById.set(line.id, line);
  }
  if (payload.lines.length === 0) errors.push({ path: 'lines', message: '至少保留一条线路。' });

  const lineRename = new Map();
  for (const line of lines) if (line.originalId && line.id && line.originalId !== line.id) lineRename.set(line.originalId, line.id);
  let nextRolesSource = rolesSource;
  if (lineRename.size) {
    nextRolesSource = rolesSource.replace(/^([ \t]*line:[ \t]*)(['"])([^'"]+)\2/gmu,
      (all, prefix, mark, value) => lineRename.has(value) ? prefix + mark + lineRename.get(value) + mark : all);
  }
  let finalRoles = [];
  try { finalRoles = parseRolesSource(nextRolesSource); }
  catch (error) { errors.push({ path: 'lines', message: error.message }); }
  for (const role of finalRoles) {
    if (!lineById.has(role.line)) errors.push({ path: 'lines', message: '岗位「' + role.name + '」默认走线路「' + role.line + '」，这条线路不能删除。' });
  }

  const currentEntries = keyEntries(keyStore.object);
  const finalGatewayByOriginal = new Map();
  for (const gateway of gateways) if (gateway.originalId && gateway.id) finalGatewayByOriginal.set(gateway.originalId, gateway);
  const keyMap = new Map();
  for (const [id, value] of currentEntries) if (!currentGatewayIds.has(id)) keyMap.set(id, value);
  for (const [id, value] of currentEntries) {
    if (!currentGatewayIds.has(id)) continue;
    const target = finalGatewayByOriginal.get(id);
    if (target) keyMap.set(target.id, value);
  }
  for (const [changeIndex, change] of (payload.keyChanges ?? []).entries()) {
    if (!plain(change)) { errors.push({ path: 'keyChanges', message: '第 ' + (changeIndex + 1) + ' 项密钥变更格式不正确。' }); continue; }
    const gatewayId = typeof change.gatewayId === 'string' ? change.gatewayId.trim() : '';
    const target = gatewayById.get(gatewayId);
    const keyPath = target ? 'gateways.' + target.index + '.key' : 'keyChanges';
    if (!target) { errors.push({ path: keyPath, message: '要修改密钥的服务商不存在，请重新读取后再试。' }); continue; }
    if (change.action === 'clear') { keyMap.delete(gatewayId); continue; }
    if (change.action !== 'set') { errors.push({ path: keyPath, message: '服务商「' + (target.name || gatewayId) + '」的密钥操作无法识别。' }); continue; }
    const value = typeof change.value === 'string' ? change.value.trim() : '';
    if (!KEY_SHAPE.test(value)) {
      errors.push({ path: keyPath, message: '服务商「' + (target.name || gatewayId) + '」的内置密钥格式无效：应为 8–1024 位、不含空格的可见字符。' });
      continue;
    }
    keyMap.set(gatewayId, value);
  }
  for (const gateway of gatewayById.values()) {
    if (!gateway.builtin) continue;
    const value = keyMap.get(gateway.id);
    if (typeof value !== 'string' || !KEY_SHAPE.test(value)) {
      errors.push({ path: 'gateways.' + gateway.index + '.key', message: '服务商「' + (gateway.name || gateway.id) + '」勾选了内置密钥，必须配置有效密钥（8–1024 位、不含空格），或取消勾选。' });
    }
  }
  if (errors.length) throw new ManagerError('配置校验未通过，未写入任何文件。', { errors, status: 400 });

  const nextGateways = gateways.map(({ id, name, baseUrl, builtin }) => ({ id, name, baseUrl, builtin }));
  const nextLines = lines.map(({ id, name, model, models, protocol, gateway, baseUrl, purpose, stream }) => ({ id, name, model, models, protocol, gateway, baseUrl, purpose, stream }));
  let nextRoutesSource;
  try {
    nextRoutesSource = serializeRoutes(source, nextGateways, nextLines);
    const reparsed = parseRoutesSource(nextRoutesSource);
    if (!sameRoutes(reparsed, nextGateways, nextLines)) throw new Error('round-trip mismatch');
  } catch (error) {
    throw new ManagerError('生成 routes.js 内容校验不一致，未写入任何文件。', { status: 500, errors: [{ path: '', message: error.message || '生成内容校验失败。' }] });
  }
  const nextKeyObject = keyObjectFrom(keyStore.object, keyMap);
  const keysChanged = JSON.stringify(keyStore.object ?? {}) !== JSON.stringify(nextKeyObject);
  const keyEol = keyStore.exists && keyStore.raw.includes('\r\n') ? '\r\n' : '\n';
  const nextKeyContent = (JSON.stringify(nextKeyObject, null, 2) + '\n').replaceAll('\n', keyEol);
  const routesChanged = nextRoutesSource !== source;
  const rolesChanged = nextRolesSource !== rolesSource;

  if (!routesChanged && !rolesChanged && !keysChanged) {
    return { state: getState(root), savedFiles: [] };
  }

  const changes = [];
  if (routesChanged) changes.push({ path: routesPath, existed: true, old: source, content: nextRoutesSource });
  if (rolesChanged) changes.push({ path: rolesPath, existed: true, old: rolesSource, content: nextRolesSource });
  if (keysChanged) changes.push({ path: keyStore.path, existed: keyStore.exists, old: keyStore.raw, content: nextKeyContent });

  const expected = { gateways: nextGateways, lines: nextLines };
  const committed = [];
  let failure = null;
  try {
    for (const change of changes) {
      writeAtomic(change.path, change.content);
      committed.push(change);
    }
    if (routesChanged) verifyRoutesImport(routesPath, expected);
  } catch (error) {
    failure = error;
    let rollbackFailed = false;
    for (const change of [...committed].reverse()) {
      try {
        if (change.existed) writeAtomic(change.path, change.old);
        else rmSync(change.path, { force: true });
      } catch { rollbackFailed = true; }
    }
    if (rollbackFailed) throw new ManagerError('保存失败，且恢复原文件时出错；请检查工作区中的源码文件。', { status: 500 });
    if (failure instanceof ManagerError) throw failure;
    throw new ManagerError('写入后导入验证失败，已恢复原配置，未保留半写文件。', { status: 500 });
  }

  return {
    state: getState(root),
    savedFiles: changes.map((change) => relative(root, change.path).split(sep).join('/')),
  };
}
