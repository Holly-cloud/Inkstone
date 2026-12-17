// 岗位：作者在软件里真正要做的一类活。一个岗位可以对应多条模型任务；任务归哪个岗位是固定的，
// 岗位用哪条线路由作者选，所以这里只写默认线路和界面要用的说法。
export const roles = Object.freeze({
  plan: {
    name: '大纲规划',
    summary: '把作品走向整理成一章一纲的计划',
    detail: '拿到书名、题材、创作意图和前几批候选，产出故事骨架、人物与世界观、时间线、叙事段和逐章章纲。结构不对会在发布前被校验拦下：引用越界、时间线冲突、伏笔回收早于埋设都不许放行。',
    line: 'deepseek',
    tasks: ['formal-prepare', 'bootstrap', 'outline'],
  },
  extract: {
    name: '资料提取',
    summary: '从正文里挑出可核对的人物状态与线索',
    detail: '读已定稿的正文片段，挑出人物状态、知情范围、时间地点和伏笔线索，每条附上逐字原文，交你在事实账本里核对。找不到原文证据的候选会标成「未核对」；确认错了，后文就会把错的说法当成已经发生的事实。',
    line: 'deepseek',
    tasks: ['extract', 'facts', 'formal-handoff'],
  },
  idea: {
    name: '构思与台词',
    summary: '给几个走向，或写一段能接下去的对白',
    detail: '按本章现在的位置给三个不同走向的构思，或写一段能直接接在手稿后面的台词，都先放进待审区让你挑。它不改章纲，也不写未到回收时点的伏笔真相；写偏了你舍弃就行，正文不动。',
    line: 'deepseek',
    tasks: ['brainstorm', 'dialogue'],
  },
  draft: {
    name: '初稿与续写',
    summary: '按章纲和写作规则写出正文段落',
    detail: '按本章任务、章纲、人物状态和已启用的写作规则，写 400 到 900 字正文；已有正文时只往后接，不重写你写过的句子，正式档按简报一段段生成。稿件只进本章待审区，你不点采纳就不会改正文。',
    line: 'deepseek',
    tasks: ['draft', 'formal-chapter', 'formal-prose-repair', 'trial-chapter'],
  },
  intro: {
    name: '简介润色',
    summary: '把内容简介改得更顺',
    detail: '拿你写好的内容简介改一版更顺的文字，保留原有人物和情节，不添你没给的谜底。结果只是一条待审变更，你确认后才替换简介。',
    line: 'deepseek',
    tasks: ['intro'],
  },
  review: {
    name: '辅助审阅',
    summary: '指出待审稿里可能的问题，只给建议',
    detail: '对照章纲、人物设定和伏笔安排读待审稿或手稿，给出最多四条能落到原文位置的观察和可考虑的调整。它只提建议，不作通过决定，也不改稿；没提到的地方仍要你自己把关。',
    line: 'deepseek',
    tasks: ['review', 'migration-review'],
  },
  revise: {
    name: '批注修订',
    summary: '按批注只改被点到的段落',
    detail: '按你在批注里写明的意见改被点到的段落，必要时最多带前后各一段，给出逐字可核对的新版本和改动理由。要求超出范围时它会停手请你重新框选，不会偷偷改整章。',
    line: 'deepseek',
    tasks: ['revise'],
  },
  assistant: {
    name: '工作台助手',
    summary: '回答问题，或提议下一步操作',
    detail: '读懂你的指令，结合当前作品资料回答，或提议在软件里导航、预填内容、改简介与章纲。查看类操作直接执行；会改数据的操作先给你看影响范围，你确认后才执行，它不能替你定稿。',
    line: 'deepseek',
    tasks: ['assistant'],
  },
  migration: {
    name: '迁书分析',
    summary: '抽取外部作品的叙事资产，辅助确认新设定与重构映射',
    detail: '分段读取你提供的原书 TXT，逐批留下章节笔记，合并为叙事段、节奏、爽点链、角色功能位与信息差，再抽象成不含原书专名和原句的蓝图，并辅助生成新题材的重构方案。迁书分析使用单独预算与上限，不占正式档调用额度；原文与中间体只存本机迁书资料区，调用记录不记录提示、原文与回包内容。',
    line: 'deepseek',
    tasks: ['migration-extract', 'migration-merge', 'migration-abstract', 'migration-map'],
  },
  rules: {
    name: '写作规则',
    summary: '补全草稿，或把一句反例整理成规则',
    detail: '补全你正在写的规则草稿，或把你给的一句反例定位成可执行的规则；两种解释会导出不同规则时，它先反问你要区分什么。规则存不存、启不启用由你决定。',
    line: 'deepseek',
    tasks: ['rule-complete', 'rule-polish'],
  },
});
