import { roles } from './roles.js';

// 线路按服务商分组：Pa 线路是原来那套 cf.api.fan，GC 与 BL 线路是另外两家网关。分组只影响界面与密钥归属，不影响任务怎么发。
export const gateways = Object.freeze({
  pa: { name: 'Pa 线路', baseUrl: 'https://cf.api.fan', builtin: true },
  gc: { name: 'GC 线路', baseUrl: 'https://gptcodex.top/v1' },
  bl: { name: 'BL 线路', baseUrl: 'https://buliangrenai.com' },
});

// name 是模型名（与 model id 对应），线路名取 gateways[gateway].name；界面统一写成「线路名 · 模型名 · 模型 id」，同一个东西不取两个名字。
export const lines = Object.freeze({
  gemini: { name: 'Gemini', model: 'gemini-4-neon', protocol: 'gemini', gateway: 'pa', baseUrl: 'https://cf.api.fan', purpose: '发散构思、撰写台词' },
  deepseek: { name: 'DeepSeek', model: 'deepseek-flash', protocol: 'responses', gateway: 'pa', baseUrl: 'https://cf.api.fan/v1', purpose: '初稿、续写、润色、辅助审阅与常规助手' },
  gc: { name: 'GPT', model: 'gpt-6.2-sol', protocol: 'responses', gateway: 'gc', baseUrl: 'https://gptcodex.top/v1', purpose: '整理大纲、提取小说信息点' },
  bl: { name: 'GPT', model: 'gpt-6.3-astra', protocol: 'responses', gateway: 'bl', baseUrl: 'https://buliangrenai.com', purpose: '备用 GPT 线路', stream: true },
});

// 任务归哪个岗位是固定的，岗位用哪条线路由作者在「按岗位选模型」里选；默认沿用改造前的分工。
const taskRole = new Map(Object.entries(roles).flatMap(([role, { tasks }]) => tasks.map((task) => [task, role])));
let roleLines = {};

export const isRoleLine = (role, line) => Object.hasOwn(roles, role) && Object.hasOwn(lines, line);

// 只接受已知岗位与已知线路；文件里改坏的键值在这里被丢掉，不会影响别的岗位。
export function setRoleLines(next) {
  const picked = {};
  if (next && typeof next === 'object') for (const [role, line] of Object.entries(next)) if (isRoleLine(role, line)) picked[role] = line;
  roleLines = picked;
  return picked;
}

const lineOfRole = (role) => roleLines[role] ?? roles[role].line;

export const lineLabel = (line) => `${gateways[lines[line].gateway].name} · ${lines[line].name} · ${lines[line].model}`;

export function lineFor(task) {
  const role = taskRole.get(task);
  return role ? lineOfRole(role) : undefined;
}

export function roleCatalog() {
  return {
    roles: Object.entries(roles).map(([id, { name, summary, detail }]) => ({ id, name, summary, detail, line: lineOfRole(id) })),
    lines: Object.entries(lines).map(([lineId, { name, model, protocol, gateway }]) => ({ lineId, name, model, protocol, gateway, label: lineLabel(lineId) })),
    gateways: Object.entries(gateways).map(([id, { name, baseUrl, builtin }]) => ({ id, name, baseUrl, builtin: Boolean(builtin) })),
  };
}

export function lineConfig(line, key) {
  const { model, protocol, baseUrl, stream } = lines[line];
  return { mode: 'live', line, protocol, model, ...(stream && { stream: true }), ...(protocol === 'gemini'
    ? { endpoint: `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`, headers: { 'x-goog-api-key': key } }
    : { endpoint: `${baseUrl}/responses`, headers: { Authorization: `Bearer ${key}` } }) };
}
