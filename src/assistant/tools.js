import { validRuleText, MAX_RULES } from '../writing-rules/rules-model.mjs';

const oneOf = (...values) => (value) => values.includes(value);
const text = (max) => (value) => typeof value === 'string' && value.length <= max;
const member = (items, id) => typeof id === 'string' && items?.some((item) => item.id === id);
const current = (id, { chapter }) => typeof id === 'string' && chapter?.id === id;
const rule = (id, { book }) => member(book.rules?.items, id);
const revision = (id, { chapter }) => member(chapter?.history, id);
const proposal = (id, { book, chapter }) => typeof id === 'string' && book.review?.proposals?.some((item) => item.id === id && item.chapterId === chapter?.id && !item.invalidated);

// [level, label, value name, value validator, required data validators]
const definitions = {
  navigate: ['read', '打开页面', '页面', oneOf('write', 'project', 'outline', 'chapters', 'library', 'threads')],
  write: ['read', '打开章节', '章节 ID', (id, { book }) => member(book.chapters, id)],
  'pick-project': ['read', '切换作品', '作品 ID', (id, { db }) => member(db.projects, id)],
  ledger: ['read', '打开事实账本'],
  directory: ['read', '打开章节目录'],
  'search-chapters': ['read', '搜索章节', '搜索文本', text(100)],
  filter: ['read', '按状态筛选章节', '筛选状态', oneOf('全部', '已规划', '写作中', '待审阅', '已完成')],
  group: ['read', '浏览故事资料', '资料类别', oneOf('人物', '世界观', '组织', '关系')],
  'chapter-context': ['read', '打开章节资料与伏笔', '当前章节 ID', current],
  history: ['read', '查看章节版本历史', '当前章节 ID', current],
  'rules-open': ['read', '打开写作规则'],
  switcher: ['read', '打开作品选择器'],
  focus: ['read', '切换专注模式'],
  continue: ['write', '生成并保存待审稿，不改正文', '当前章节 ID', current],
  'review-ai': ['write', '生成并保存辅助审阅建议', '当前章节 ID', current],
  'approve-chapter': ['write', '采纳待审稿并标记章节已完成', '有待审稿的当前章节 ID', (id, ctx) => current(id, ctx) && !!ctx.chapter.pendingDraft],
  'save-manuscript': ['write', '替换当前章节正文', '当前章节 ID', (id, ctx) => current(id, ctx) && !ctx.chapter.pendingDraft, { body: (v) => text(24000)(v) && !!v.trim() }],
  restore: ['write', '恢复历史正文', '当前章节的历史版本 ID', revision],
  snapshot: ['write', '保存章节版本快照', '当前章节 ID', current],
  'reorder-up': ['write', '将章节上移一位', '章节 ID', (id, { book }) => book.chapters.findIndex((item) => item.id === id) > 0],
  'reorder-down': ['write', '将章节下移一位', '章节 ID', (id, { book }) => member(book.chapters.slice(0, -1), id)],
  'review-accept': ['write', '接受单条段落修订并写入正文', '', null, {
    proposal, change: (id, ctx, fields) => member(ctx.book.review?.proposals?.find((item) => item.id === fields.proposal)?.changes.filter((item) => item.decision === 'pending'), id),
  }],
  'review-undo': ['write', '撤销单条段落修订', '当前章节修订 ID', (id, { book, chapter }) => typeof id === 'string' && book.review?.revisions?.some((item) => item.id === id && item.chapterId === chapter?.id && !item.undone)],
  'rule-new': ['write', '新建并启用写作规则', '', null, { text: (v, { book }) => validRuleText(v) && (book.rules?.items?.length ?? 0) < MAX_RULES }],
  'rule-save': ['write', '更新写作规则', '规则 ID', rule, { text: validRuleText }],
  'rule-toggle': ['write', '启用或停用写作规则', '规则 ID', rule],
  'clear-data': ['destructive'], 'delete-project': ['destructive'], 'clear-model-key': ['destructive'],
  import: ['destructive'], 'import-file': ['destructive'], migrate: ['destructive'],
};

export const toolMap = new Map(Object.entries(definitions).filter(([, [level]]) => level !== 'destructive'));
export const toolGuide = Array.from(toolMap, ([name, [level, label, target, , fields]]) =>
  [name, level, label, target && '必需 id：' + target, fields && '必需 fields：' + Object.keys(fields).join('、')].filter(Boolean).join(' · ')).join('\n');

export function validateTool(plan, context) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan) || typeof plan.tool !== 'string') throw new Error('工具调用缺少有效工具名。');
  const spec = Object.hasOwn(definitions, plan.tool) && definitions[plan.tool];
  if (!spec) throw new Error('操作不在助手白名单中。');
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

export function localTool(text) {
  const flat = text.trim().replace(/[。！!]$/u, '');
  if (/^(?:帮助|你能做什么|操作清单|助手帮助)[？?]?$/u.test(flat)) return { help: true };
  return null;
}
