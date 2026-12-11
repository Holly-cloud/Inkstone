export const gateway = 'https://cf.api.fan';

export const lines = Object.freeze({
  gpt: { name: 'GPT', model: 'gpt-6.2-sol', purpose: '整理大纲、提取小说信息点' },
  gemini: { name: 'Gemini', model: 'gemini-4-neon', purpose: '发散构思、撰写台词' },
  deepseek: { name: 'DeepSeek', model: 'deepseek-flash', purpose: '初稿、续写、润色、辅助审阅与常规助手' },
});

const taskRouting = new Map([
  ['formal-prepare', 'gpt'], ['bootstrap', 'gpt'], ['outline', 'gpt'], ['extract', 'gpt'], ['facts', 'gpt'], ['formal-handoff', 'gpt'],
  ['brainstorm', 'gemini'], ['dialogue', 'gemini'],
  ['draft', 'deepseek'], ['formal-chapter', 'deepseek'], ['trial-chapter', 'deepseek'], ['intro', 'deepseek'], ['review', 'deepseek'], ['revise', 'deepseek'], ['assistant', 'deepseek'],
  ['rule-complete', 'deepseek'], ['rule-polish', 'deepseek'],
]);

export const lineFor = (task) => taskRouting.get(task);

export function packyModelConfig(line, key) {
  const model = lines[line].model;
  if (line === 'gemini') return { mode: 'live', line, protocol: 'gemini', model, endpoint: `${gateway}/v1beta/models/${encodeURIComponent(model)}:generateContent`, headers: { 'x-goog-api-key': key } };
  return { mode: 'live', line, protocol: 'chat-completions', model, endpoint: `${gateway}/v1/chat/completions`, headers: { Authorization: `Bearer ${key}` } };
}
