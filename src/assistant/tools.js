import { validRuleText, MAX_RULES } from '../writing-rules/rules-model.mjs';

import { isFormal, nextFormalBatch, formalCanDraft } from '../project/formal-production.js';
import { protectedSecrets } from '../foreshadowing/thread-context.js';
import { techniquesOf } from '../techniques/model.mjs';

const formal = (id, { book }) => isFormal(book) && id === book.id;
const released = ({ book }) => isFormal(book) && ['ready', 'writing'].includes(book.production.phase);
const productionBook = (id, ctx) => released(ctx) && formal(id, ctx);
const productionChapter = (id, ctx) => released(ctx) && current(id, ctx);
const oneOf = (...values) => (value) => values.includes(value);
const text = (max) => (value) => typeof value === 'string' && value.length <= max;
const member = (items, id) => typeof id === 'string' && items?.some((item) => item.id === id);
const current = (id, { chapter }) => typeof id === 'string' && chapter?.id === id;
const rule = (id, { book }) => member(book.rules?.items, id);
const revision = (id, { chapter }) => member(chapter?.history, id);
const proposal = (id, { book, chapter }) => typeof id === 'string' && book.review?.proposals?.some((item) => item.id === id && item.chapterId === chapter?.id && !item.invalidated);

// [level, label, value name, value validator, required data validators]
const definitions = {
  navigate: ['read', '打开页面', '页面', oneOf('write', 'project', 'outline', 'library', 'threads')],
  write: ['read', '打开章节', '章节 ID', (id, { book }) => member(book.chapters, id)],
  'pick-project': ['read', '切换作品', '作品 ID', (id, { db }) => member(db.projects, id)],
  ledger: ['read', '打开事实账本'],
  directory: ['read', '打开章节目录'],
  'search-chapters': ['read', '搜索章节', '搜索文本', text(100)],
  group: ['read', '浏览故事资料', '资料类别', oneOf('人物', '世界观', '组织', '关系')],
  'chapter-context': ['read', '打开章节资料与伏笔', '当前章节 ID', current],
  'get-chapter': ['read', '读取章节资料（标题、每章写作安排、状态、正文开头）', '章节 ID', (id, { book }) => member(book.chapters, id)],
  'get-thread': ['read', '读取伏笔线索（埋设、回收、现状）', '伏笔 ID', (id, { book }) => member(book.threads, id)],
  'get-entry': ['read', '读取人物卡与设定', '人物卡 ID', (id, { book }) => member(book.entries, id)],
  'search-text': ['read', '在当前作品正文中检索一段文字', '', null, { query: (value) => text(100)(value) && !!value.trim() }],
  'list-techniques': ['read', '列出吸引读者的写法（仅标题、类型与启停）'],
  history: ['read', '查看章节版本历史', '当前章节 ID', current],
  'rules-open': ['read', '打开写作规则'],
  switcher: ['read', '打开作品选择器'],
  'production-status': ['read', '查看正式档准备与正文进度', '当前作品 ID', formal],
  'production-check': ['read', '查看正式档缺项、阻塞与重核', '当前作品 ID', formal],
  'production-prepare': ['write', '生成下一批准备资料候选', '当前作品 ID', (id, ctx) => formal(id,ctx) && nextFormalBatch(ctx.book)?.kind !== 'outlines' && !!nextFormalBatch(ctx.book)],
  'production-outline': ['write', '生成下一批每章写作安排', '当前作品 ID', (id, ctx) => formal(id,ctx) && nextFormalBatch(ctx.book)?.kind === 'outlines'],
  'production-release': ['write', '定稿并使用写作计划', '当前作品 ID', formal],
  'production-single': ['write', '生成本章全文候选', '当前章节 ID', productionChapter],
  'production-range': ['write', '从本章起连续生成 1–80 章的全文候选', '起始章节 ID（当前章）', productionChapter, { count: n => Number.isInteger(n) && n >= 1 && n <= 80 }],
  'production-all': ['write', '生成全部未生成章的全文候选', '当前作品 ID', productionBook],
  'production-write-pause': ['write', '暂停正文生成', '当前作品 ID', productionBook],
  'production-resume': ['write', '从正文检查点继续生成', '当前作品 ID', productionBook],
  'production-adopt': ['write', '采纳本章候选（不定稿）', '当前章节 ID', productionChapter],
  'production-adopt-all': ['write', '采纳本批全部可采纳候选（不定稿）', '当前作品 ID', productionBook],
  'production-handoff': ['write', '提取本章交接候选', '当前章节 ID', productionChapter],
  'production-confirm-handoff': ['write', '确认已提取的交接及事实', '当前章节 ID', productionChapter],
  'production-finalize': ['write', '定稿本章', '当前章节 ID', productionChapter],
  'production-reopen': ['write', '重开已定稿章节', '当前章节 ID', productionChapter],
  'production-rewrite': ['write', '重写本章并保存全文候选', '当前章节 ID', productionChapter],
  'production-rollback': ['write', '将本章回退到采纳前的快照', '当前章节 ID', productionChapter],
  'production-close': ['write', '收口本批正文审阅', '当前作品 ID', productionBook],
  'production-append': ['write', '追加章节并生成续篇每章写作安排', '当前作品 ID', formal, { count: n => Number.isInteger(n) && n >= 1 && n <= 80 }],
  'production-append-release': ['write', '发布追加后的新计划版', '当前作品 ID', formal],
  'production-append-cancel': ['write', '取消尚未发布的追加计划', '当前作品 ID', formal],
  continue: ['write', '准备本章初稿或续写供预览，作者确认使用后写入正文', '当前章节 ID', (id, ctx) => current(id,ctx) && formalCanDraft(ctx.book) && !isFormal(ctx.book)],
  'review-ai': ['write', '生成并保存辅助审阅建议', '当前章节 ID', current],
  'approve-chapter': ['write', '采纳待审稿并标记章节已完成', '有待审稿的当前章节 ID', (id, ctx) => current(id, ctx) && !!ctx.chapter.pendingDraft],
  'save-manuscript': ['write', '准备替换当前章节的完整正文，作者确认使用后写入', '当前章节 ID', (id, ctx) => current(id, ctx) && !ctx.chapter.pendingDraft, { body: (v) => text(24000)(v) && !!v.trim() }],
  restore: ['write', '恢复历史正文', '当前章节的历史版本 ID', revision],
  snapshot: ['write', '保存章节版本快照', '当前章节 ID', current],
  'reorder-up': ['write', '将章节上移一位', '章节 ID', (id, { book }) => book.chapters.findIndex((item) => item.id === id) > 0],
  'reorder-down': ['write', '将章节下移一位', '章节 ID', (id, { book }) => member(book.chapters.slice(0, -1), id)],
  'review-accept': ['write', '接受单条段落修订并写入正文', '', null, {
    proposal, change: (id, ctx, fields) => member(ctx.book.review?.proposals?.find((item) => item.id === fields.proposal)?.changes.filter((item) => item.decision === 'pending'), id),
  }],
  'review-undo': ['write', '撤销单条段落修订', '当前章节修订 ID', (id, { book, chapter }) => typeof id === 'string' && book.review?.revisions?.some((item) => item.id === id && item.chapterId === chapter?.id && !item.undone)],
  'rule-new': ['write', '拟定并在作者确认后新建、启用写作规则', '', null, { text: (v, { book }) => validRuleText(v) && (book.rules?.items?.length ?? 0) < MAX_RULES }],
  'rule-save': ['write', '拟定并在作者确认后更新写作规则', '规则 ID', rule, { text: validRuleText }],
  'rule-toggle': ['write', '启用或停用写作规则', '规则 ID', rule],
  'clear-data': ['destructive'], 'delete-project': ['destructive'], 'clear-model-key': ['destructive'],
  import: ['destructive'], 'import-file': ['destructive'], migrate: ['destructive'],
};

export const toolMap = new Map(Object.entries(definitions).filter(([, [level]]) => level !== 'destructive'));
export const toolGuide = Array.from(toolMap, ([name, [level, label, target, , fields]]) =>
  [name, level, label, target && '必需 id：' + target, fields && '必需 fields：' + Object.keys(fields).join('、')].filter(Boolean).join(' · ')).join('\n');

export const toolGuideFor = (formal) => (formal ? toolGuide : toolGuide.split('\n').filter((line) => !line.startsWith('production-')).join('\n'));

export function validateTool(plan, context) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan) || typeof plan.tool !== 'string') throw new Error('工具调用缺少有效工具名。');
  const spec = Object.hasOwn(definitions, plan.tool) && definitions[plan.tool];
  if (!spec) throw new Error('操作不在助手白名单中。');
  if (plan.tool.startsWith('production-') && !isFormal(context?.book)) throw new Error('普通（自由档）作品不能调用正式档操作：' + plan.tool + '。');
  const [level, label, target, check, schema] = spec;
  if (level === 'destructive') throw new Error('破坏性操作只能由作者在界面执行。');
  if (Object.keys(plan).some((key) => !['kind', 'tool', 'id', 'fields'].includes(key)) || plan.kind !== 'tool') throw new Error('工具调用包含未声明参数或无效类型。');
  if (target ? !check(plan.id, context) : Object.hasOwn(plan, 'id')) throw new Error(target ? '无效或缺少参数：' + target + '。' : '此操作不接受 id 参数。');
  if (schema) {
    const fields = plan.fields;
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new Error('缺少字段对象 fields。');
    if (Object.keys(fields).some((key) => !Object.hasOwn(schema, key))) throw new Error('fields 包含未声明参数。');
    for (const [key, valid] of Object.entries(schema)) {
      if (!Object.hasOwn(fields, key) || !valid(fields[key], context, fields)) throw new Error('无效或缺少字段：' + key + '。');
    }
  } else if (Object.hasOwn(plan, 'fields')) throw new Error('此操作不接受 fields 参数。');
  return { level, label };
}

// 取数型只读工具的摘要：只返回模型能读的一段文字，不含未揭晓的秘密，每条限 800 字。
export const dataToolNames = new Set(['get-chapter', 'get-thread', 'get-entry', 'search-text', 'list-techniques']);
export const responsesTools = Array.from(dataToolNames, (name) => {
  const key = name === 'search-text' ? 'query' : name === 'list-techniques' ? '' : 'id';
  return { type: 'function', name, description: definitions[name][1], parameters: {
    type: 'object', properties: key ? { [key]: { type: 'string', description: definitions[name][2] || '非空检索词，最多 100 字' } } : {},
    required: key ? [key] : [], additionalProperties: false,
  } };
});

export function nativeReadPlan({ name, arguments: raw }, context) {
  if (!dataToolNames.has(name)) throw new Error('原生工具只允许白名单中的取数操作。');
  let args;
  try { args = JSON.parse(raw); } catch { throw new Error('工具参数不是有效 JSON。'); }
  const key = name === 'search-text' ? 'query' : name === 'list-techniques' ? '' : 'id';
  if (!args || typeof args !== 'object' || Array.isArray(args) || (key ? Object.keys(args).some(field => field !== key) : Object.keys(args).length)) throw new Error('工具调用包含未声明参数或无效类型。');
  const plan = { kind: 'tool', tool: name, ...(key === 'id' ? { id: args.id } : key === 'query' ? { fields: args } : {}) };
  validateTool(plan, context);
  return plan;
}

const stepChars = 800;
const hitLimit = 5;

export function clipStep(text) {
  const value = String(text ?? '').trim();
  return value.length <= stepChars ? value : value.slice(0, stepChars) + '…（已截断，原文共 ' + value.length + ' 字）';
}

const oneLine = (value) => String(value ?? '').replace(/\s+/gu, ' ').trim();
const atChapter = (book, id) => {
  const index = book.chapters.findIndex((item) => item.id === id);
  return index < 0 ? '未规划' : '第 ' + (index + 1) + ' 章《' + book.chapters[index].title + '》';
};
const hide = (value, secrets) => secrets.reduce((result, secret) => result.replaceAll(secret, '［未揭晓］'), value);

export function readData(plan, { book }) {
  const label = definitions[plan.tool][1];
  const secretsOf = (item) => protectedSecrets(book, item);
  if (plan.tool === 'list-techniques') {
    const tech = techniquesOf(book);
    const lines = tech.cards.map((card) => '· 《' + card.title + '》 · ' + card.type + ' · ' + (tech.enabled && card.enabled && card.status === 'ready' ? '已启用' : '未启用'));
    return { label, text: clipStep((lines.length ? '本作品吸引读者的写法（仅标题、类型与启停）：\n' + lines.join('\n') : '本作品还没有吸引读者的写法。') + '\n总开关：' + (tech.enabled ? '已开启' : '已关闭')) };
  }
  if (plan.tool === 'get-chapter') {
    const item = book.chapters.find((one) => one.id === plan.id);
    const opening = hide((item.body ?? '').trim().split(/\n+/u)[0] ?? '', secretsOf(item)).slice(0, 200);
    return { label, text: clipStep([
      '【' + atChapter(book, item.id) + '】',
      '状态：' + (item.state ?? '未标注') + ' · 目标 ' + (item.goal ?? 0) + ' 字',
      '每章写作安排：' + (oneLine(item.beat) || '（无）'),
      '正文开头：' + (opening || '（尚无正文）'),
    ].join('\n')) };
  }
  if (plan.tool === 'get-thread') {
    const item = book.threads.find((one) => one.id === plan.id);
    return { label, text: clipStep([
      '【伏笔《' + item.title + '》】',
      '现状：' + (item.status ?? '未标注'),
      '埋设：' + atChapter(book, item.setupId),
      '回收：' + atChapter(book, item.payoffId) + (item.actualId ? '（实际回收：' + atChapter(book, item.actualId) + '）' : ''),
      '线索：' + (oneLine(item.clue) || '（无）'),
    ].join('\n')) };
  }
  if (plan.tool === 'get-entry') {
    const item = book.entries.find((one) => one.id === plan.id);
    return { label, text: clipStep([
      '【' + (item.group ?? '资料') + ' · ' + item.name + (item.label ? ' · ' + item.label : '') + '】',
      oneLine(item.description) || '（无描述）',
    ].join('\n')) };
  }
  const query = typeof plan.fields?.query === 'string' ? plan.fields.query.trim() : '';
  if (!query) return { label, text: '检索词为空。' };
  const hits = [];
  for (const [index, item] of book.chapters.entries()) {
    const body = item.body ?? '';
    const secrets = secretsOf(item);
    let from = 0;
    while (hits.length < hitLimit) {
      const at = body.indexOf(query, from);
      if (at < 0) break;
      const before = oneLine(hide(body.slice(Math.max(0, at - 40), at), secrets));
      const after = oneLine(hide(body.slice(at + query.length, at + query.length + 40), secrets));
      hits.push('第 ' + (index + 1) + ' 章《' + item.title + '》：…' + before + '【' + query + '】' + after + '…');
      from = at + query.length;
    }
  }
  return { label, text: clipStep(hits.length ? '命中 ' + hits.length + ' 处：\n' + hits.join('\n') : '未在正文中找到「' + query + '」。') };
}

export function localTool(text) {
  const flat = text.trim().replace(/[。！!]$/u, '');
  if (/^(?:帮助|你能做什么|操作清单|助手帮助)[？?]?$/u.test(flat)) return { help: true };
  return null;
}
