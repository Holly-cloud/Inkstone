import { roles } from './roles.js';

export const gateway = 'https://cf.api.fan';

export const lines = Object.freeze({
  gpt: { name: 'GPT', model: 'gpt-6.2-sol', protocol: 'responses', baseUrl: `${gateway}/v1`, purpose: '整理大纲、提取小说信息点' },
  gemini: { name: 'Gemini', model: 'gemini-4-neon', protocol: 'gemini', baseUrl: gateway, purpose: '发散构思、撰写台词' },
  deepseek: { name: 'DeepSeek', model: 'deepseek-flash', protocol: 'responses', baseUrl: `${gateway}/v1`, purpose: '初稿、续写、润色、辅助审阅与常规助手' },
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

export function lineFor(task) {
  const role = taskRole.get(task);
  return role ? lineOfRole(role) : undefined;
}

export function roleCatalog() {
  return {
    roles: Object.entries(roles).map(([id, { name, summary, detail }]) => ({ id, name, summary, detail, line: lineOfRole(id) })),
    lines: Object.entries(lines).map(([lineId, { name, model }]) => ({ lineId, name, model })),
    gateway,
  };
}

export function packyModelConfig(line, key) {
  const { model, protocol, baseUrl } = lines[line];
  return { mode: 'live', line, protocol, model, ...(protocol === 'gemini'
    ? { endpoint: `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`, headers: { 'x-goog-api-key': key } }
    : { endpoint: `${baseUrl}/responses`, headers: { Authorization: `Bearer ${key}` } }) };
}
