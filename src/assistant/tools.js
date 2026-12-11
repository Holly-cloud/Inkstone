import { validRuleText, MAX_RULES } from '../writing-rules/rules-model.mjs';

import { isFormal, nextFormalBatch, formalCanDraft } from '../project/formal-production.js';
import { formalChapterFilters } from '../chapters/chapter-views.js';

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
  navigate: ['read', '打开页面', '页面', oneOf('write', 'project', 'outline', 'chapters', 'library', 'threads')],
  write: ['read', '打开章节', '章节 ID', (id, { book }) => member(book.chapters, id)],
  'pick-project': ['read', '切换作品', '作品 ID', (id, { db }) => member(db.projects, id)],
  ledger: ['read', '打开事实账本'],
  directory: ['read', '打开章节目录'],
  'search-chapters': ['read', '搜索章节', '搜索文本', text(100)],
  filter: ['read', '按状态筛选章节', '筛选状态', (value, { book }) => value === '全部' || (isFormal(book) ? formalChapterFilters : ['已规划', '写作中', '待审阅', '已完成']).includes(value)],
  group: ['read', '浏览故事资料', '资料类别', oneOf('人物', '世界观', '组织', '关系')],
  'chapter-context': ['read', '打开章节资料与伏笔', '当前章节 ID', current],
  history: ['read', '查看章节版本历史', '当前章节 ID', current],
  'rules-open': ['read', '打开写作规则'],
  switcher: ['read', '打开作品选择器'],
  focus: ['read', '切换专注模式'],
  'production-status': ['read', '查看正式档准备与正文进度', '当前作品 ID', formal],
  'production-check': ['read', '查看正式档缺项、阻塞与重核', '当前作品 ID', formal],
  'production-prepare': ['write', '生成下一批准备资料候选', '当前作品 ID', (id, ctx) => formal(id,ctx) && nextFormalBatch(ctx.book)?.kind !== 'outlines' && !!nextFormalBatch(ctx.book)],
  'production-outline': ['write', '生成下一批章纲和短简报候选', '当前作品 ID', (id, ctx) => formal(id,ctx) && nextFormalBatch(ctx.book)?.kind === 'outlines'],
  'production-release': ['write', '发布并放行正式准备包', '当前作品 ID', formal],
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
  'production-append': ['write', '追加章节并生成续篇章纲候选', '当前作品 ID', formal, { count: n => Number.isInteger(n) && n >= 1 && n <= 80 }],
  'production-append-release': ['write', '发布追加后的新计划版', '当前作品 ID', formal],
  'production-append-cancel': ['write', '取消尚未发布的追加计划', '当前作品 ID', formal],
  continue: ['write', '生成并保存待审稿，不改正文', '当前章节 ID', (id, ctx) => current(id,ctx) && formalCanDraft(ctx.book) && !isFormal(ctx.book)],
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
