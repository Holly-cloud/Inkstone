// 把一条调用记录切成「软件眼里的结构」：发送侧按拼装来源分块，接收侧按解析结果分块。
// 纯函数，不读文件、不联网，界面与单测共用。老记录（没有 systemParts）走兼容分支，不出错。

import { responsesText } from './responses.js';

// 输入字段 -> 产生它的功能
const fieldSources = {
  book: '作品资料', genre: '作品资料', intro: '作品资料', guide: '作品资料', premise: '作品资料', intent: '作品资料', project: '作品资料',
  title: '每章写作安排', goal: '每章写作安排', beat: '每章写作安排', note: '每章写作安排', chapter: '每章写作安排', nextBeat: '每章写作安排', chapterContract: '每章写作安排', required: '每章写作安排', hold: '每章写作安排', actions: '每章写作安排',
  references: '人物与世界观资料', entries: '人物与世界观资料', relations: '人物与世界观资料', settingText: '人物与世界观资料', characterCards: '人物与世界观资料', protagonist: '人物与世界观资料',
  threads: '伏笔',
  writingRules: '写作规则', rules: '写作规则',
  previous: '正文草稿', bodyEnding: '正文草稿', continuation: '正文草稿', target: '正文草稿', context: '正文草稿', finalizedBoundary: '正文草稿', excerpt: '正文草稿', reviewExcerpt: '正文草稿', text: '作者输入',
  annotation: '作者批注',
  referencedExcerpt: '被引用原文',
  history: '审阅提案', reviewProposals: '审阅提案', reviewRevisions: '审阅提案',
  sceneBrief: '场景简报（资料与事实账本）',
  inputs: '计划交接', keys: '计划交接', '计划假设，未确认实现': '计划交接', handoffs: '计划交接',
  request: '作者指令', guidance: '作者指令',
  view: '工作台界面', workspaceProjects: '工作台索引', chapters: '工作台索引', currentChapter: '软件定位标识',
  totalChapters: '工作台索引', hasPendingDraft: '工作台状态',
  projectId: '软件定位标识', chapterId: '软件定位标识', batchId: '软件定位标识', attemptId: '软件定位标识',
  planVersion: '软件定位标识', revision: '软件定位标识', version: '格式版本',
  targets: '形态校验命中', round: '任务参数',
  part: '任务参数', parts: '任务参数', kind: '任务参数', count: '任务参数', start: '任务参数', end: '任务参数', ordinal: '任务参数', limits: '任务参数',
  seed: '试用种子', continuity: '试用连贯性规则', authorMaterial: '作品素材', sourceExcerpt: '作品素材片段',
};

// 字段 -> 作者看得懂的名字
const fieldLabels = {
  book: '书名', genre: '题材', intro: '内容简介', guide: '全书写作指导', premise: '故事主线与结局', intent: '创作意图', project: '作品',
  title: '章节标题', goal: '目标字数', beat: '本章梗概', note: '本章写作简报', chapter: '本章', nextBeat: '下一章梗概',
  chapterContract: '本章契约', required: '必须交付', hold: '暂不揭示', actions: '计划动作',
  references: '本章引用资料', entries: '资料条目', relations: '人物关系', settingText: '引用设定原文', characterCards: '角色状态卡', protagonist: '主角设定',
  threads: '伏笔安排',
  writingRules: '写作规则', rules: '规则清单（编号与启用状态）',
  previous: '上一章', bodyEnding: '本章已写结尾', continuation: '已写分段结尾', target: '待改段落', context: '前后文段落',
  finalizedBoundary: '可改范围（已锁定与草稿段落）', excerpt: '被引用正文片段', reviewExcerpt: '待审正文片段', text: '作者输入',
  annotation: '批注内容',
  referencedExcerpt: '被引用原文',
  history: '历史提案', reviewProposals: '待审提案索引', reviewRevisions: '已采纳修订索引',
  sceneBrief: '场景简报',
  inputs: '计划交接引用', keys: '计划交接键', '计划假设，未确认实现': '计划假设（未确认实现）', handoffs: '计划交接',
  request: '作者指令', guidance: '本轮续写要求',
  view: '当前界面位置', workspaceProjects: '其他作品', chapters: '章节索引', currentChapter: '当前章节 ID',
  totalChapters: '章节总数', hasPendingDraft: '是否已有待审稿',
  projectId: '作品 ID', chapterId: '章节 ID', batchId: '批次 ID', attemptId: '尝试 ID',
  planVersion: '计划版本', revision: '章节版本', version: '格式版本',
  targets: '命中段落与规则', round: '修复轮次',
  part: '本章第几段', parts: '本章分段数', kind: '批次类型', count: '数量', start: '起始序号', end: '结束序号', ordinal: '第几章', limits: '范围上限',
  seed: '试用种子', continuity: '试用连贯性规则', authorMaterial: '作品素材（类型、长度与片段数量）', sourceExcerpt: '作品素材对应片段（仅元信息）',
};

// 各任务回包里，软件认得的字段 -> [结构名, 接下来去哪儿]
const receiveFields = {
  'formal-chapter': { text: ['正文', '通过检查后进入待审稿候选，由作者通过审阅'], report: ['需立即汇报', '直接给作者看，本章不写入'] },
  'formal-prose-repair': { paragraphs: ['段落改写', '只替换命中段落后复验整章'] },
  'formal-handoff': { handoffs: ['交接候选', '按正文原句核验，成功后写入'], facts: ['事实候选', '按正文原句核验后更新事实账本'], characters: ['角色状态候选', '按正文原句核验后更新角色状态'], mentions: ['他人转述候选', '按正文原句核验后更新转述线索'] },
  'formal-approval-extract': { handoffs: ['交接候选', '按候选正文原句核验，通过审阅时原子写入'], facts: ['事实候选', '按候选正文原句核验后随通过审阅入账'], characters: ['角色状态候选', '按候选正文原句核验后随通过审阅更新'], mentions: ['他人转述候选', '按候选正文原句核验后随通过审阅更新'] },
  'formal-prepare': { result: ['计划候选', '保存为工作内容，六类齐备并通过校验后自动应用'] },
  assistant: {
    message: ['助手回复', '直接显示给作者'],
    changes: ['修改提议', '写入前必须经作者确认'],
    tool: ['工具提议', 'read 直接执行，write 需作者确认'],
    fields: ['工具参数', '交给工具前必须过本地白名单校验'],
    kind: ['回复类型', '软件据此决定按消息、修改还是工具处理'],
  },
  revise: {
    changes: ['修订候选', '进入审阅提案，逐条等作者采纳'],
    impact: ['影响范围', '只作审阅信息，不改正文'],
    cannotSatisfy: ['无法满足的原因', '直接给作者看，不产生改动'],
    needsWiderScope: ['需要更大范围', '提示作者重新框选，不产生改动'],
  },
  facts: { facts: ['事实候选', '进入事实账本，作者确认后才算事实'] },
  extract: { facts: ['信息点候选', '只给作者看，不写入资料'] },
  'rule-polish': {
    kind: ['解析类型', '软件据此判断这条回包是建议、追问还是别的；不直接写回'],
    explanation: ['解释', '显示给作者，不进规则'],
    rule: ['规则草稿', '作者采用后才保存为写作规则'],
    question: ['给作者的追问', '显示给作者，等作者补充'],
  },
};

// 纯文本回包 -> [结构名, 接下来去哪儿]
const textDestinations = {
  'formal-chapter': ['正文', '通过检查后进入待审稿候选，由作者通过审阅'],
  'formal-prose-repair': ['段落改写', '只替换命中段落后复验整章'],
  draft: ['正文候选', '进入本章待审区，未写入正文'],
  review: ['审阅建议', '只给作者看，不通过也不退回'],
  outline: ['每章写作安排候选', '写入前由作者确认'],
  brainstorm: ['构思建议', '只给作者看，供作者挑选'],
  dialogue: ['台词正文', '给作者看，不自动写入正文'],
  intro: ['简介候选', '作为简介修改项，等作者确认'],
  extract: ['信息点（纯文本）', '只给作者看，不写入资料'],
  'rule-complete': ['规则补全', '填回作者正在写的规则草稿'],
  'rule-polish': ['规则建议', '作者采用后才保存'],
  'trial-chapter': ['试用章节正文', '进入试用章待审区'],
  assistant: ['助手回复', '直接给作者看'],
  'formal-prepare': ['计划候选', '保存为工作内容，六类齐备并通过校验后自动应用'],
  'formal-handoff': ['交接结果', '核验后更新本章资料'],
  'formal-approval-extract': ['交接结果', '通过审阅时与正本同一事务写入'],
};

const unknownSource = '未登记来源';
const envelopeNote = '线路信封：软件从这里取出正文，其余字段只用于记录';

export const traceStatusText = (row = {}) => ({
  sent: '只写到发送时刻', ok: '成功', error: '调用失败', cancelled: '作者取消', timeout: '等待超时',
})[row.status] ?? String(row.status ?? '');

export function traceFieldSource(field) {
  return fieldSources[field] ?? unknownSource;
}

function asText(value) {
  if (typeof value === 'string') return value;
  if (value === undefined) return '（空）';
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { return undefined; }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// 线路回包可能直接是正文，也可能是模型线路的信封；信封里再取模型文本。
function envelopeBody(envelope) {
  if (envelope.object === 'response' || Array.isArray(envelope.output)) return responsesText(envelope);
  const content = envelope?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  const parts = envelope?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) return parts.filter((part) => part?.thought !== true && typeof part?.text === 'string').map((part) => part.text).join('');
  return null;
}

export function traceSend(row = {}) {
  const blocks = [];
  const parts = Array.isArray(row.systemParts) ? row.systemParts : [];
  if (parts.length) {
    for (const part of parts) {
      blocks.push({ title: String(part?.label ?? '系统说明'), source: '模型设置（固定说明）', destination: null, text: String(part?.text ?? ''), note: '' });
    }
  } else {
    blocks.push({ title: '系统说明（这条记录没分块）', source: '模型设置（固定说明）', destination: null, text: String(row.system ?? ''), note: '老记录：整段显示' });
  }
  const input = parseJson(String(row.user ?? ''));
  if (isPlainObject(input)) {
    for (const [key, value] of Object.entries(input)) {
      blocks.push({ title: fieldLabels[key] ?? key, source: traceFieldSource(key), destination: null, text: asText(value), note: key });
    }
  } else {
    blocks.push({ title: '输入内容（整段）', source: '工作台输入', destination: null, text: String(row.user ?? ''), note: '无法按字段拆分' });
  }
  return { title: '即将发送', hint: '软件这次共拼了 ' + blocks.length + ' 块；每块的标签就是产生它的功能', blocks };
}

export function traceReceive(row = {}) {
  const response = typeof row.response === 'string' ? row.response : '';
  const failed = row.errorCode !== null && row.errorCode !== undefined;
  const status = traceStatusText(row);
  const destinationFor = (key) => receiveFields[row.task]?.[key] ?? null;
  if (!response && failed && row.transportStage) {
    const hint = { 'not-sent': '请求未发出', 'no-response': '已交给网络层，未收到 HTTP 响应',
      'http-error': '模型服务返回 HTTP 错误', 'invalid-response': '收到响应，但无法使用' }[row.transportStage];
    if (hint) return { title: '刚刚收到', hint, blocks: [] };
  }
  if (!response) {
    return {
      title: '刚刚收到',
      hint: '这是一次「已发送」，还没有回包',
      blocks: [{ title: '没有回包', source: null, destination: failed ? '丢弃：本次调用失败或取消' : '等待中', text: '记录停在发送时刻（' + status + '）。', note: '' }],
    };
  }
  if (row.replyCheck?.failure && typeof row.replyCheck.detail === 'string') return {
    title: '刚刚收到', hint: '批次校验未通过',
    blocks: [{ title: '批次未采用', source: null, destination: '丢弃：未保存到候选', text: row.replyCheck.detail, note: '' },
      { title: '线路原始回包', source: null, destination: null, text: response, note: '', raw: true }],
  };
  const blocks = [];
  let envelopeBlock = null;
  const parsed = parseJson(response);
  const envelope = isPlainObject(parsed) && (parsed.choices || parsed.candidates || parsed.object === 'response' || Array.isArray(parsed.output)) ? parsed : null;
  let body = typeof parsed === 'string' ? parsed : null;
  if (envelope) {
    envelopeBlock = { title: '线路回包信封', source: null, destination: '软件只取其中的正文，其余字段只用于记录', text: asText(envelope), note: envelopeNote, raw: true };
    body = envelopeBody(envelope);
    if (body === null) blocks.push({ title: '信封里没有可用正文', source: null, destination: '丢弃：本次调用按失败处理', text: status, note: '' });
  }
  if (body !== null) {
    const structured = parseJson(body);
    if (isPlainObject(structured)) {
      const keys = Object.keys(structured);
      const known = keys.filter((key) => destinationFor(key));
      const unknown = keys.filter((key) => !destinationFor(key));
      for (const key of [...known, ...unknown]) {
        const [title, destination] = destinationFor(key) ?? [fieldLabels[key] ?? key, '未登记的返回字段：只记录，软件不会因此改动稿件'];
        blocks.push({ title, source: null, destination, text: asText(structured[key]), note: key });
      }
    } else if (Array.isArray(structured)) {
      blocks.push({ title: '返回列表', source: null, destination: '按任务约定逐项处理，未确认前不写入', text: asText(structured), note: '' });
    } else {
      const [title, destination] = textDestinations[row.task] ?? ['模型原文', '未识别结构：只记录，软件不会因此改动稿件'];
      blocks.push({ title, source: null, destination, text: typeof structured === 'string' ? structured : body, note: '' });
    }
  } else if (!envelope) {
    blocks.push({ title: '未能解析的回包原文', source: null, destination: failed ? '丢弃：本次调用失败或取消' : '未采用：格式无法识别时软件会报错并忽略', text: response, note: '' });
  }
  // 原始信封放到最后：作者先看软件解析出的结构，需要核对原文时再展开。
  if (envelopeBlock) blocks.push(envelopeBlock);
  return { title: '刚刚收到', hint: '软件把回包拆成了 ' + blocks.length + ' 块；每块标出接下来去哪儿', blocks };
}

export function traceView(row = {}) {
  return { legacy: !Array.isArray(row.systemParts), send: traceSend(row), receive: traceReceive(row) };
}
