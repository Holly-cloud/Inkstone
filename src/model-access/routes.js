import { roles } from './roles.js';

// 线路按服务商分组：Pa 线路是原来那套 cf.api.fan，GC 与 BL 线路是另外两家网关。分组只影响界面与密钥归属，不影响任务怎么发；builtin 表示安装包自带密钥。
export const gateways = Object.freeze({
  pa: { name: 'Pa 线路', baseUrl: 'https://cf.api.fan', builtin: true },
  gc: { name: 'GC 线路', baseUrl: 'https://gptcodex.top/v1' },
  bl: { name: 'BL 线路', baseUrl: 'https://buliangrenai.com', builtin: true },
});

// name 是模型名（与 model id 对应），线路名取 gateways[gateway].name；界面统一写成「线路名 · 模型名 · 模型 id」，同一个东西不取两个名字。
export const lines = Object.freeze({
  gemini: { name: 'Gemini', model: 'gemini-4-neon', protocol: 'gemini', gateway: 'pa', baseUrl: 'https://cf.api.fan', purpose: '发散构思、撰写台词' },
  deepseek: { name: 'DeepSeek', model: 'deepseek-flash', protocol: 'responses', gateway: 'pa', baseUrl: 'https://cf.api.fan/v1', purpose: '初稿、续写、润色、辅助审阅与常规助手' },
  gc: { name: 'GPT', model: 'gpt-6.2-sol', protocol: 'responses', gateway: 'gc', baseUrl: 'https://gptcodex.top/v1', purpose: '备用 GPT 线路' },
  bl: { name: 'GPT', model: 'gpt-6.3-astra', models: ['gpt-6.2-sol', 'gpt-6.3-astra'], protocol: 'responses', gateway: 'bl', baseUrl: 'https://buliangrenai.com', purpose: '整理大纲、提取小说信息点', stream: true },
});

const lineModels = (line) => lines[line].models ?? [lines[line].model];

// 任务归哪个岗位是固定的，岗位用哪条线路由作者在「按岗位选模型」里选；未手动选择时所有岗位默认走 deepseek 线路。
const taskRole = new Map(Object.entries(roles).flatMap(([role, { tasks }]) => tasks.map((task) => [task, role])));
let roleLines = {};
let pickedLineModels = {};

export const isRoleLine = (role, line) => Object.hasOwn(roles, role) && Object.hasOwn(lines, line);
export const isLineModel = (line, model) => Object.hasOwn(lines, line) && lineModels(line).includes(model);

// 线路选用的模型只接受该线路提供的选项；文件里改坏的键值丢掉，回退到默认模型。
export function setLineModels(next) {
  const picked = {};
  if (next && typeof next === 'object' && !Array.isArray(next)) for (const [line, model] of Object.entries(next)) if (isLineModel(line, model)) picked[line] = model;
  pickedLineModels = picked;
  return picked;
}

// 只接受已知岗位与已知线路；文件里改坏的键值在这里被丢掉，不会影响别的岗位。
export function setRoleLines(next) {
  const picked = {};
  if (next && typeof next === 'object') for (const [role, line] of Object.entries(next)) if (isRoleLine(role, line)) picked[role] = line;
  roleLines = picked;
  return picked;
}

const lineOfRole = (role) => roleLines[role] ?? roles[role].line;

const currentModel = (line) => pickedLineModels[line] ?? lines[line].model;

// 基础岗位沿用默认承担初稿/常规任务的那一档，不随岗位线路覆盖而变，仅用于临时合规重试。
export const baseRole = 'draft';
export const baseLine = roles[baseRole].line;
export const lineModel = (line) => currentModel(line);

export const lineLabel = (line) => `${gateways[lines[line].gateway].name} · ${lines[line].name} · ${currentModel(line)}`;

export function lineFor(task) {
  const role = taskRole.get(task);
  return role ? lineOfRole(role) : undefined;
}

export function roleCatalog() {
  return {
    roles: Object.entries(roles).map(([id, { name, summary, detail }]) => ({ id, name, summary, detail, line: lineOfRole(id) })),
    lines: Object.entries(lines).map(([lineId, { name, protocol, gateway }]) => ({ lineId, name, model: currentModel(lineId), models: lineModels(lineId), protocol, gateway, label: lineLabel(lineId) })),
    gateways: Object.entries(gateways).map(([id, { name, baseUrl, builtin }]) => ({ id, name, baseUrl, builtin: Boolean(builtin) })),
  };
}

export function lineConfig(line, key) {
  const { protocol, baseUrl, stream } = lines[line];
  const model = currentModel(line);
  return { mode: 'live', line, protocol, model, ...(stream && { stream: true }), ...(protocol === 'gemini'
    ? { endpoint: `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`, headers: { 'x-goog-api-key': key } }
    : { endpoint: `${baseUrl}/responses`, headers: { Authorization: `Bearer ${key}` } }) };
}
