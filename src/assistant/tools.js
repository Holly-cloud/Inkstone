const definitions = [
  ['ledger', '', '打开创作事实账本，事实由作者对照定稿确认'],
  ['navigate', 'view', '切换页面：write、project、outline、chapters、library、threads'],
  ['write', 'chapter', '打开指定章节'], ['directory', '', '打开章节目录'], ['focus', '', '切换专注模式'],
  ['chapter-context', '', '打开当前章引用和伏笔'], ['history', '', '查看当前章版本历史'],
  ['switcher', '', '打开作品选择器'], ['pick-project', 'project', '切换到指定作品'],
  ['new-project', '', '新建作品，可预填 title、genre、intro、guide'],
  ['edit-project', '', '编辑当前作品，可预填 title、genre、intro、guide、premise'],
  ['add-chapter', '', '新建章节，可预填 title、beat、goal、refs（资料 ID 列表）'],
  ['edit-chapter', 'chapter', '编辑章节，可预填 title、beat、goal、refs（资料 ID 列表）、povId（人物 ID）'],
  ['filter', 'filter', '筛选章节状态：全部、已规划、写作中、待审阅、已完成'],
  ['search-chapters', 'query', '按章名或章号搜索'], ['group', 'group', '查看故事资料类别'],
  ['new-entry', 'group', '新建人物/世界观/组织/关系。可预填 name、label、description；关系用 from、to、label、description'],
  ['edit-entry', 'entry', '编辑资料或关系，可预填 name、label、description、from、to'],
  ['new-thread', '', '新建伏笔，可预填 title、clue、secret、setupId、payoffId、actualId、status'],
  ['edit-thread', 'thread', '编辑伏笔，同新建字段'], ['reorder-up', 'chapter', '将章节上移一位，需确认'], ['reorder-down', 'chapter', '将章节下移一位，需确认'],
  ['ai-intro', '', 'AI 润色作品简介'], ['ai-bootstrap', '', '为空白作品生成起步方案'],
  ['continue', '', 'AI 起稿或续写，送交人工审阅'], ['review-ai', '', 'AI 辅助审阅，不作通过决定'],
  ['specialist', 'task', '专项模型任务：outline、extract、brainstorm、dialogue'],
  ['manual-edit', '', '打开人工修改正文入口，不代填正文'], ['tweak-draft', '', '打开人工微调待审稿入口，不代填正文'],
  ['return-draft', '', '打开退回重写确认，可预填 brief；由作者确认'],
  ['approve-chapter', '', '定位人工通过按钮，不能通过'],
  ['snapshot', '', '建议保存当前作品章快照，需确认'], ['restore', 'revision', '恢复章节历史，需确认'],
  ['export', '', '打开本机导出界面，由作者选保存位置'], ['import', '', '打开本机导入界面，由作者选 JSON 文件'],
  ['migrate', '', '打开旧浏览器迁移界面，由作者确认来源'], ['model-settings', '', '打开模型线路设置，不能读取或代填密钥'],
  ['cancel-ai', '', '提示作者在运行卡片取消请求'], ['apply', '', '定位采纳提案按钮，不能代为采纳'], ['discard', '', '定位舍弃提案按钮，由作者操作'],
];

export const toolMap = new Map(definitions.map(([name, target, label]) => [name, { target, label }]));
export const toolGuide = definitions.map(([name, type, label]) => `${name}${type ? `（id 为 ${type}）` : ''}：${label}`).join('\n');

const fieldsByTool = {
  'new-project': ['title', 'genre', 'intro', 'guide'], 'edit-project': ['title', 'genre', 'intro', 'guide', 'premise'],
  'add-chapter': ['title', 'beat', 'goal', 'refs', 'povId'], 'edit-chapter': ['title', 'beat', 'goal', 'refs', 'povId'],
  'new-entry': ['name', 'label', 'description', 'from', 'to'], 'edit-entry': ['name', 'label', 'description', 'from', 'to'],
  'new-thread': ['title', 'clue', 'secret', 'setupId', 'payoffId', 'actualId', 'status'],
  'edit-thread': ['title', 'clue', 'secret', 'setupId', 'payoffId', 'actualId', 'status'], 'return-draft': ['brief'],
};

export function validateTool(plan, { db, book, chapter }) {
  const spec = toolMap.get(plan.tool);
  if (!spec || typeof plan.tool !== 'string') return null;
  const target = plan.id;
  const includes = (items, value) => items.some((item) => item.id === value);
  const allowed = {
    chapter: () => includes(book.chapters, target), project: () => includes(db.projects, target),
    entry: () => includes(book.entries, target) || includes(book.relations, target), thread: () => includes(book.threads, target),
    revision: () => !!chapter && includes(chapter.history, target),
    view: () => ['write', 'project', 'outline', 'chapters', 'library', 'threads'].includes(target),
    filter: () => ['全部', '已规划', '写作中', '待审阅', '已完成'].includes(target),
    group: () => ['人物', '世界观', '组织', '关系'].includes(target),
    task: () => ['outline', 'extract', 'brainstorm', 'dialogue'].includes(target),
    query: () => typeof target === 'string' && target.length <= 100,
  };
  if (spec.target && !allowed[spec.target]()) return null;
  const fields = {};
  if (plan.fields !== undefined) {
    if (!plan.fields || typeof plan.fields !== 'object' || Array.isArray(plan.fields)) return null;
    for (const [key, value] of Object.entries(plan.fields)) {
      if (!(fieldsByTool[plan.tool] ?? []).includes(key)) return null;
      if (key === 'refs') {
        if (!Array.isArray(value) || value.length > 300 || value.some((ref) => !includes(book.entries, ref))) return null;
      } else if (key === 'goal') {
        if (!Number.isSafeInteger(value) || value < 1 || value > 1000000) return null;
      } else if (typeof value !== 'string' || value.length > ({ title: plan.tool.endsWith('project') ? 80 : 100, name: 80, label: 60, genre: 60, brief: 1600 }[key] ?? 8000)) return null;
      if (['setupId', 'payoffId', 'actualId'].includes(key) && value && !includes(book.chapters, value)) return null;
      if (['from', 'to'].includes(key) && !book.entries.some((item) => item.id === value && item.group !== '世界观')) return null;
      if (key === 'povId' && value && !book.entries.some((item) => item.id === value && item.group === '人物')) return null;
      if (key === 'status' && !['待埋设', '已埋设', '已回收'].includes(value)) return null;
      fields[key] = value;
    }
  }
  return { tool: plan.tool, id: target, fields };
}

export function localTool(text) {
  const flat = text.trim().replace(/[。！!]$/u, '');
  if (/^(?:帮助|你能做什么|操作清单|助手帮助)[？?]?$/u.test(flat)) return { help: true };
  if (/^(?:导入|打开)\s*(?:JSON|书稿备份|导入界面)$/iu.test(flat)) return { tool: 'import' };
  if (/^(?:迁移|导入)\s*(?:旧作品|浏览器旧作品|浏览器作品)$/u.test(flat)) return { tool: 'migrate' };
  if (/^(?:打开|查看)\s*(?:模型设置|模型线路)$/u.test(flat)) return { tool: 'model-settings' };
  return null;
}
