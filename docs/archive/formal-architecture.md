> 状态：已归档，仅作历史证据，不作为当前开发约束
> 原始日期：2026-12-13
> 归档日期：2026-12-25
> 当前依据：docs/product-baseline.md（PROD-WRITING-001、PROD-PREP-001/002）
> 替代决定：DEC-2026-12-23-auto-apply-no-review
> 说明：旧「待审→采纳→定稿」审批状态机已废止；仍有效的单写管道、稳定 ID、发送预算与暂停原则已吸收到产品基线与决定文件。 原文保持不变；如需更正，在此追加归档说明，不改写旧事实。

# 正式档架构：先统一能力边界，再改流程和数据真源

审计基线：本地 main 工作区，HEAD 为 0ceaa33720f1a604080cd5b71a8d194f8da9a8d4，含审计开始时已存在的未提交改动。行号指这一时点的工作区，不等同于远端或已发布安装包。以下将**现状**、**静态推导风险**与**目标**分开；本轮不实现、不迁移、不运行产品。

作者视角：建项给出故事主线和结局 → 筹备生成分批候选 → 计划放行 → 生成并审阅整章 → 采纳写入正文 → 定稿 → 可提取并确认实际发生的事实和交接 → 尾章满足条件后追加、审核并发布续篇。**现状与目标一致：已确认连续筹备的发送范围和额度后，整包校验通过即自动放行，不加人工闸门。单批路径保留现有手动放行；续篇仍单独确认发布；采纳不等于定稿。**

## 1. 现状状态机

不是一个状态枚举，而是四条并行状态轴：作品 `phase`（setup / plan / ready / writing）；初次筹备候选和执行（pendingPlan、preparation、内存中的 formalJob）；正文批次和逐章状态；追加候选（append）。一章定稿不推进作品 phase，所有章定稿也没有额外的全书完成状态。章节标题上的「生成中／已定稿／待审／已采纳／写作中／未生成」按此顺序即时推导，「需重核」是可叠加的提示或硬阻塞（src/chapters/chapter-views.js:8–22）。

| 起点 → 终点 | 实际触发与条件 | 失败后在哪里 | 实现形态、源码 |
|---|---|---|---|
| 未建 → setup | 20/60/80 章，先填书名、题材、主线与结局，确认发送和额度；先存作品、分配稳定章 ID，成功后直接发起连续筹备 | 表单留在原处；建项保存失败移除未落盘作品、恢复选择 | 显式 phase；自动起跑是 UI 分支。src/project/project-view.js:25–44；src/project/formal-production.js:13–20；src/workspace/workbench.js:514–541 |
| setup / plan 未完成 → plan / draft | 新建后自动连跑；已有作品可确认单批、连跑或重建。校验当前依据，预算未尽且无活动正式任务；重建从 story 覆换候选但不退额度 | 依据变化停住旧候选，需重建；无下一批或额度耗尽不进入执行；保存预留失败不发送 | 显式 phase + pendingPlan.status；开始／续跑／重建无统一事件。src/workspace/workbench.js:624–661、732–764；src/project/formal-view.js:92–113 |
| plan / draft → 下一批或 review | story 全书一个 → world → timeline → volumes → segments → outlines 每 5 章。旧候选已有 segments 可跳过缺少的 volumes。20 章 9 批 / 理想 9 次模型调用，60 章 19 批 / 理想 19 次，80 章 24 批 / 理想 24 次；segments 每 20 章子请求，逐段保存再合并。末批落盘前设 review | 暂停、额度触顶、迟到、整段合并失败、传输/保存失败分别停在已有检查点；应用回包校验失败带错因重试两次，三次失败停；已预留并落盘的额度不退 | 进度、重试和停止由分支拼出；preparation 可记 paused/blocked/failed，不是阶段。src/project/formal-production.js:28–76；src/workspace/workbench.js:648–725 |
| plan / review → ready / confirmed v1 | 连续模式整包合法即自动发布（许可来自建项/续跑确认）；单批跑完不自动发布，确认「发布并放行」才发布。复核候选指纹、依据、章 ID/覆盖与结构；写入活动计划及各投影，不写正文 | 末批全部生成但整包不合格：仍 plan/review，连续模式记 blocked；发布存盘失败恢复发布前作品 | 发布函数集中，手动/自动入口各自编排，review 标记并非发布函数的独立闸门。src/workspace/workbench.js:687–722、749–777；src/project/formal-production.js:370–409 |
| ready / writing → writing / running | 桌面已放行；确认单章、连续范围、全部未生成或本章全文重写；先保存批次，再按段预留调用。普通生成跳过定稿/已有稿/采纳记录；重写不修改原正文，成功后才替换候选 | 不合格范围不创建有效任务；版本不匹配可在队列处暂停；保存失败回滚至检查点，外层报错并把恢复到的 running 在内存改为 paused | 显式 phase+批次状态；按钮与队列条件分立。src/workspace/workbench.js:853–910、983–1009；src/project/formal-writing-queue.js:4–24、46–112 |
| running → running / paused / done；paused → running；批次 → closed | 每段保存，最后一段拼成整章候选，推进 cursor；最后一章到 done。手动暂停、超额、输入变化、模型汇报、失败等 → paused；限流／超时最多四次补试且受预算限制。当前版本有额度可确认续跑；收口清暂存分段和 attempt，不采纳、不定稿 | 保留已保存段及章节；传输取消/超时可能已计费；不得把停机当完成。备份规范化会把 running 转 paused；不是自动继续 | 状态有字段，无统一转换表；续跑另看版本、指纹、额度。src/project/formal-writing-queue.js:55–145；src/workspace/workbench.js:876–915、983–1009；src/project-transfer/backup.js:208–222 |
| 未生成 / 未定稿 → 待审 → 已采纳 / 写作中 | 整章候选与已保存正文分离；可改候选或整章重写；形态检查按硬项／需说明／提示处理，作者改过的候选不再以形态检查拦采纳。当前章或本批合格稿由作者确认写入，留历史及输入来源。未定稿、无候选的正文可走正式编辑处理；正常按钮还要求已有正文 | 过期、占位、硬冲突、正文不合法或未处理形态闸门：保留待审；保存失败回到原稿/候选；整批不采纳被排除项 | 待审/已采纳均从字段推导；采纳不确认事实。src/workspace/workbench.js:917–945、1718–1728；src/project/formal-writing.js:166–173、231–264；src/manuscript/manuscript-view.js:124–145；src/manuscript/prose-check/index.mjs:26–42 |
| 写作中 / 已采纳 → 已定稿 ↔ 重开 | 非空正文、无候选、无硬冲突才由作者定稿；已完成章可显式重开回写作中，不删除正文/历史，旧证据不再作为有效依据。未定稿无候选且有快照可正式回退为新正文版本 | 条件不满足不定稿/回退；未落盘回滚。重开或回退可产生下游重核，不自动重写其他章 | 定稿只写 chapter.state；重开由 UI 直接赋值。src/workspace/workbench.js:947–955；src/project/formal-writing.js:254–265、376–390；src/story-library/continuity.js:4–12 |
| 已定稿 → 交接待核对 → 确认 | 定稿后另确认调用，按正文当前版本提取，核对后逐条勾选；无原句交接降为 unknown，空选允许；没有计划交接时定稿可直接记空的已确认交接 | 提取失败保留定稿并提示；可留下已保存 attempt；候选过期 / 原句不符不可确认。实际与计划硬交接冲突使下游停在待核对，不擅改正文 | 交接阶段隐含于 revision 和字段是否存在；UI 的 hard gate 不完全等于确认函数。src/workspace/workbench.js:956–979；src/project/formal-writing.js:314–390；src/manuscript/manuscript-view.js:125–143 |
| ready / writing + 无 append → append/draft → append/review | 1–80 章、原尾已定稿无硬冲突且无待审；先追加稳定章 ID 和暂时扩大 targetCount；≥20 章按条件先出卷/段，再按五章出纲。逐批保存；不写新正文，不改旧发布快照 | 额度、取消、校验、网络失败停在未发布草稿；当前界面没有同一追加的续跑按钮；取消重来不退调用。附加保存路径的快照时机见差距 G7 | append.status 明确，运行／失败／停住靠全局 job、提示和残留数据推断。src/project/formal-append.js:12–60、83–107；src/workspace/workbench.js:781–831；src/manuscript/manuscript-view.js:107–121 |
| append/review → 新计划版；或 append 草稿/待审 → 无 append | 作者确认发布，复核原尾 revision、旧版、新章未写、完整合并校验；旧活动版归 previousPlans，新版沿用旧 world/timeline 内容与旧章正文/ID，新增章投影写新版；取消只移除未被写过的追加章 | 基线变了、校验未过、追加章被写过或存盘失败，保持原发布版和未发布追加；取消也会拒绝删除有稿/历史的新章 | 正文轴和追加轴无统一互斥/准入表；旧章 planVersion 不被推进。src/project/formal-append.js:110–180；src/workspace/workbench.js:834–849 |

### 目标转换（待实现）

保留作品、初次筹备、正文批次、追加和章节各自的状态轴，不新增旧版可操作状态。**只追加不等于替换**：未被替换的原章继续在唯一活动计划中使用，正文与稳定 ID 不因追加重写；被明确替换的旧章及旧候选在替换成功时直接丢弃，不留入口、不落盘留档、不提供回查。替换或续篇发布确认前，逐项列出本次将丢弃的旧章和旧候选；纯追加则标明无丢弃项。不凭章号或旧版本号推定丢弃范围。

| 状态轴与转换 | 触发及成功态 | 失败时的停留 |
|---|---|---|
| 初次筹备：连续执行 → 已放行 | 整包校验通过后自动发布，落盘后进入 ready；review 可作为内部检查点，不是人工必经状态。单批执行保留手动放行。 | 校验不通过则保留候选、未放行；写盘失败回到最近成功保存的状态，不显示已放行。 |
| 追加：待审 → 唯一活动计划 | 在现有发布确认中列清丢弃项并提示不可恢复；同一次成功提交启用新内容、保留未替换内容、删除被替换旧章和旧候选及其留存副本。 | 校验、基线或保存失败：旧活动状态不变；取消只撤掉未发布追加，不提前移除原章或候选。 |
| 正文批次／候选：有效 → 丢弃 | 替换成功后撤掉相关检查点、待审项及续跑/采纳入口，拒绝迟到回包。与新活动计划不再兼容的批次不保留可操作分支；未替换的有效内容不因替换其他章而移除。 | 发布失败不撤掉原入口；迟到回包不得复活已移除目标。 |
| 章节：当前 → 丢弃 | 被替换章不再生成、审阅、采纳、编辑、定稿、重开或回退；执行层与界面同时拒绝。不保留被替换章的历史副本、回查或恢复入口。 | 写盘失败不改变原章权限；不得用旧快照或导入旧备份回填当前作品中的已丢弃内容。 |

## 2. 数据真源与冲突规则

| 对象 | 现状：怎么来、谁赢 | 目标：放在哪里、如何冲突 |
|---|---|---|
| world（人物、世界观、组织、关系） | 新建 entries/relations 空。world 是 story 后的模型候选；后续批次读 pendingPlan.world；初次发布整份替换 book.entries/relations。资料页读上述投影，正文场景简报也从中选引用；续篇读 plan.world。不存在作者数据自动覆盖。src/project/formal-production.js:16–20、78–98、388–403；src/story-library/library-view.js:8–14；src/story-library/continuity.js:37–60；src/project/formal-append.js:62–75 | 活动计划的 world 仍是设定真源；资料页只读。只修文案与按钮可达性，不增加手填输入、不改变投影、候选依据或发布合并。 |
| timeline | 初次 timeline 批基于 story/world，给卷、段、纲；发布保存在 plan.timeline，后续计划沿用。附着事实是发生证据，不会回写计划时序。src/project/formal-production.js:81–97、225–226、247–274、388–403；src/project/formal-append.js:147–168 | 计划上的时间与正文实际发生时间各有来源；冲突标明影响章，由作者处理，不把「实际」静默写回历史计划。 |
| 伏笔 | 来自 timeline.threads；发布复制到 book.threads 并重置 actualId 为空、status 为待埋设。实际回收字段是另一个概念：通用伏笔编辑器可写，但正式档拦截；正式交接/事实可记证据，不会自动推进伏笔状态，账本关联事实还受实际回收章门槛。追加按 status 查开放伏笔，并拒绝把已回收伏笔重新用作未揭晓秘密。src/project/formal-production.js:398–403；src/foreshadowing/thread-view.js:15–32；src/workspace/workbench.js:2305–2310；src/project/formal-writing.js:336–373；src/story-library/continuity.js:61–73；src/project/formal-append.js:11–12、128–142 | 计划条目与「实际埋设／回收」证据分开；后者仅经作者确认、附正文版本与引文。到期不等于已回收；未到期或视角不可见的秘密不进正文输入。 |
| 章纲 | 同一个稳定章 ID 对应候选、发布纲和章节投影；发布同步 title/beat/brief/planMeta 等。正文输入读活动 plan.outlines 的对应条目（目前取章序索引）并与 chapter.planVersion 核对；原续篇发布只给新增章更新版本。src/project/formal-production.js:370–403；src/project/formal-writing.js:117–139；src/project/formal-append.js:152–168 | 唯一活动计划持有章纲，按稳定 ID 关联当前章；未替换的章保留，已替换的章纲及候选直接丢弃，不保留供操作或回查的旧版。 |
| 正文、事实与交接 | chapter.body + version 是已写入手稿；pendingDraft/parts 不是。采纳或正式编辑改手稿、定稿后版本与逐字引文支撑事实；交接来源优先用仍适用的确认值，否则仅在允许时用标注的计划假设；硬冲突不选赢家而停，软冲突跳过/提示；角色回溯、转述和事实分辨呈现。上一章仅在满足定稿等条件时取尾片段，另遵守伏笔/可见性和启用规则。src/project/formal-writing.js:55–104、117–164、175–251、314–390；src/story-library/continuity.js:4–24、61–76 | 已定稿正文的适用版本和作者确认的证据决定「已发生」，发布纲决定「要写什么」。事实不能绕过知情范围或伏笔门槛；二者冲突时要求作者裁决，不自动重写未被替换的正文；失去有效来源的事实和交接不继续作为写作证据；被替换内容不留档。 |

**作者资料页手填，当前究竟进不进筹备？不进。** 正式档资料页仍画了新建/编辑按钮，但分发处拦下来；若备份等途径已有手填的 entries、relations 或 threads，它们进入 formalBasis，即改动可能使候选过期，**不是模型输入、没有合并优先级**。初次发布候选会覆盖这些投影；已发布的快照不因资料页或「全书创作指导」改变。正式筹备实际读书名、题材、premise 等与前序候选；intro/guide 不是正式筹备输入，正式正文输入也剔除了通用上下文的 premise/intro/guide。续篇用其明确填写的续篇目的（空时回退到 premise），但当前保存的尾章摘要、开放伏笔决策、事实 ID 并未作为独立基线字段发出。事实账本手填是**定稿事实确认**，可能进入之后的正文输入，不是手填 world，也不会进入初次筹备。证据：src/workspace/workbench.js:2305–2323；src/project/project-view.js:28–37；src/project/formal-production.js:78–98、388–403；src/project/formal-writing.js:138–161；src/project/formal-append.js:17–28、62–75；src/story-library/library-view.js:58–71。

| 方案 | 作者手填与候选谁赢 | 代价 | 对已发布作品 |
|---|---|---|---|
| A. 资料页保持只读（已选） | 资料页只读；筹备候选只能来自明确的筹备输入，只有有效候选经放行成为快照。无独立手填改写层 | 结构化人物／关系不能直接录入；筹备意图仍写在主线与结局。实施只动资料页文案与按钮可达性 | 旧快照/正文不动；只修按钮和说明，不把旧投影提升为真源 |
| B. 手填覆盖候选（不采用） | 作者明确字段（含显式删除）优先于模型同字段，模型只能补空缺；覆盖后验证关系、时间线和下游章纲，矛盾不得发布 | 需稳定 ID、删除语义、逐字段合并和批次失效传播；覆盖错误可能让批次全重做 | 只覆盖未发布候选；已发布内容必须在新计划版经确认变更，不回写原快照或旧正文 |
| C. 手填作为输入参与下一批，标来源（不采用） | 另存「作者设定输入」及来源/版本，发送前预览。作者标为必守的项高于模型草拟，普通建议需核对，不自动写入；有冲突时标出作者/候选/已发布三方差异，请作者选择修改候选或修订输入。若 world 已生成，重算 world 及受影响后续批；不能只把它塞给下一批章纲 | 需要输入快照、稳定 ID、来源标识、失效规则和最小差异预览；比 A 多一个作者输入层，比 B 少隐式合并规则 | 已发布快照与旧正文保持；当前已发布阶段仍只读，续篇只传经确认的可用基线。如将来开放旧版设定修订，必须独立确认新版本，不借追加悄悄覆盖 |

**实施结论：只采用 A。** 资料页不提供新建、编辑、删除入口，保留查看；说明筹备读什么、已发布设定为何只读。仅改界面文案与按钮可达性；不改作品存档、模型输入、候选失效、发布优先级或旧数据。事实账本的定稿证据确认不在此次资料页改动范围。

## 3. 现行能力矩阵与建议提示

按操作目标取列：S 新建后未开始或初次筹备未齐（含停止）；V 初次候选齐、未放行；R 已放行、当前章未生成；D 正文候选待审；M 正文已写入、未定稿（含已采纳/重开）；F 已定稿；A 未发布追加的新章或追加包。A 不改变尚未被替换的原章权限。X 是目标新增的判定，仅指替换成功后已丢弃的对象，不等同于所有旧章；其他列保留源码现状。**运行中另有全局限制**：普通点击除准备详情、状态/检查、暂停和关闭对话框外一概被拦，切换中/关闭中直接不执行；正文批次暂停时不能新开一批或重写，但仍可能采纳/编辑已保存稿、收口；批次暂停不是全书只读。src/workspace/workbench.js:853–915、2300–2328。

✓ 允许；△ 有条件允许（末列说明）；× 禁止或无现行入口；△! 表示条件分散、UI 和执行不一致，不能当作安全保证。末列引号是建议文案；不要求第一阶段更改现有文案或可达行为。

| 用户操作 | S | V | R | D | M | F | A | X 被替换后（目标） | 条件、禁止时建议说法；现行依据 |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|---| | ---
| 浏览资料、伏笔、章纲／准备结果 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | 不在目录或待审列表出现，不可回查 | 未放行时「候选在准备度中，未写入资料页」；资料、大纲仍可查看当前投影；伏笔页查看安排，不拿「查看计划」冒充可编辑。src/project/formal-view.js:92–113；src/story-library/library-view.js:8–14；src/foreshadowing/thread-view.js:7–12；src/chapters/chapter-views.js:24–35；src/manuscript/chapter-context-view.js:30–33 |
| 资料新建／修改（四类） | × | × | × | × | × | × | × | 不适用（非被替换对象） | 筹备「手填条目不会纳入筹备，请在编辑作品补主线与结局」；发布后「这里只读，修改意图不会改已发布设定」。新建和编辑共用 edit-entry。src/story-library/library-view.js:8–14、29–55；src/workspace/workbench.js:1758、2305–2309 |
| 资料删除、伏笔删除 | × | × | × | × | × | × | × | 不适用（非被替换对象） | 不画删除入口；「条目与计划引用绑定，不能单独删除」。现状通用编辑器也无删除动作，非正式档独有删除闸。src/story-library/library-view.js:29–56；src/foreshadowing/thread-view.js:15–33 |
| 伏笔新建／修改（包括实际回收字段） | × | × | × | × | × | × | × | 不适用（非被替换对象） | 筹备「将关键伏笔写入主线与结局」；已发布「计划只读，正文事实去事实账本按原文确认（不会自动标记回收）」。src/foreshadowing/thread-view.js:7–31；src/workspace/workbench.js:1755、2310–2323 |
| 手填、改核、提取事实；确认提取候选 | × | × | △ | △ | △ | △ | △ | 不作为当前事实操作的来源或候选 | 目标是来源章而非当前章，需已有已定稿来源并匹配 revision/引文/视角；A 可用旧章来源，新章不能作来源。独立账本提取不等同正式交接提取。无事实删除入口。「先定稿来源章，再按原文核对」。src/story-library/library-view.js:15–27、58–72；src/story-library/continuity.js:4–24；src/workspace/workbench.js:1423–1436、1759–1770 |
| 改已确认角色状态／转述 | × | × | × | △ | △ | △ | × | 不可编辑 | 当前条目存在且同 revision、连续引文≤400 字；编辑器未额外查定稿状态，重开尚未改版仍可能编辑，但不等于有效起稿依据。「正文已改版，请重新提取并确认」。src/manuscript/chapter-context-view.js:18–29、36–70；src/project/formal-writing.js:55–104；src/workspace/workbench.js:1756–1757 |
| 改章纲/章名/章节设置 | × | × | × | × | × | × | × | 不可改章纲 | 「筹备由模型生成；已放行章纲不能单独修改」。章节、大纲仍画铅笔，章节资料 dock 显示行内拦截反馈。src/chapters/chapter-views.js:31–34、52–69；src/manuscript/chapter-context-view.js:30–33；src/workspace/workbench.js:1754、2311、2321–2323 |
| 直接插章／删章／调序 | × | × | × | × | × | × | × | 不提供操作 | 「章序关系到章纲、伏笔和交接；正式档不能手动调序或插章，续篇使用追加」。没有通用删章入口；取消追加并非删除发布章。src/chapters/chapter-views.js:31–34、52–69；src/workspace/workbench.js:1658–1669、1753、2312–2313；src/project/formal-append.js:173–180 |
| 编辑作品简介、书名、题材、主线、指导 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | 不适用（非被替换对象） | 不锁发布快照，只改作品字段；候选依据相关字段变化后不可使用旧候选；指导不进入正式筹备。「已保存作品信息；现有计划未变」。src/project/project-view.js:25–37、49–50；src/project/formal-production.js:78–98、375；src/workspace/workbench.js:1771、2302–2304 |
| 单批、连续筹备／暂停／重建 | △ | △ | × | × | × | × | × | 不适用（非被替换对象） | 有下一批、未触顶才跑；运行中可暂停；V 通常只有发布，依据过期/文案含 ID 时可走重建且仍需预算。已放行无重新筹备 UI。「已到上限」或「依据变化，请重建」；非正常入口里仅排除 phase=ready，不等于把 writing 也拒绝。src/project/formal-view.js:92–113；src/workspace/workbench.js:624–651、732–767、1871–1877 |
| 初次计划发布／放行 | × | △ | × | × | × | × | × | 不适用（非被替换对象） | 末批落盘且整包校验通过；单批走确认，连续自行发布。失败说明是依据、缺项还是具体冲突。src/project/formal-production.js:370–409；src/workspace/workbench.js:687–722、749–777 |
| 自由写作的续写、手动微调、通过、应用提议／专项写入 | × | × | × | × | × | × | × | 不适用（非被替换对象） | 「先放行正式计划」或「使用正式正文生成、编辑、重写、采纳或定稿」。这不禁止正式助手查资料；普通助手写入确认另有正式档限制。src/manuscript/manuscript-view.js:21–37；src/workspace/workbench.js:1372–1377、1438–1455、1505–1541、1612–1619、2305–2319 |
| 正式生成单章、范围、全部／全文重写 | × | × | △ | △ | △ | △ | △! | 不生成、不重写，批量范围排除 | 桌面有效发布；R 可起稿，D/M 可重写，F 目标先重开；任一列的范围仍可含其他合格章。普通生成按已有稿/采纳/定稿跳过；暂停批须续跑或收口。A 新章可能进入范围预览但被 planVersion 闸门拒绝。「先发布追加计划／先重开本章」。src/manuscript/manuscript-view.js:88–104、139–143；src/workspace/workbench.js:853–910；src/project/formal-writing-queue.js:4–24、62–96；src/desktop/main.mjs:311–324 |
| 正文暂停、续跑、收口 | × | × | △ | △ | △ | △ | △! | 不保留失效批次的暂停、续跑或收口入口 | 批次级：正在跑才暂停，暂停且版本一致有预算才续跑；非 running 且非 closed 可收口；追加发布可令旧批暂停后不可续跑。现状不会同步收口；目标按 X 移除失效批次入口。src/workspace/workbench.js:876–915；src/manuscript/manuscript-view.js:88–102；src/project/formal-writing-queue.js:55–96 |
| 全文候选审阅／编辑／形态保留理由 | × | × | × | △ | × | × | × | 退出活动待审，不可审阅、编辑或保留理由 | 读全文和原稿；仅 contextVersion=4 未定稿候选可正式编辑。检查项按级别处理。「这个候选已变化，请重新打开」。src/manuscript/manuscript-view.js:28–38、75–86、124–145；src/workspace/workbench.js:934–945、1718–1728 |
| 单章／整批采纳 | × | × | × | △ | × | × | × | 单章和整批均不采纳 | 单章必有正式候选；整批从当前批挑合格项（即便当前所选章不是 D）；检查版本/硬冲突/占位/形态和正文。「先处理硬冲突、形态硬项或过期稿」。src/workspace/workbench.js:917–928；src/manuscript/manuscript-view.js:95–102、139–143；src/project/formal-writing.js:231–251 |
| 正式编辑已写正文／定稿／重开 | × | × | × | × | △ | △ | × | 不可编辑、定稿或重开 | M 可编辑，非空、无候选、无硬冲突可定稿；F 先重开再写。R/A 无编辑按钮，但 body handler 只排除已定稿/已有候选，没查目标章是否已放行，不能视为拒写保证。「先生成并采纳／先处理待审候选或硬冲突」。src/manuscript/manuscript-view.js:136–143；src/workspace/workbench.js:853–855、932–955；src/project/formal-writing.js:376–390 |
| 历史对照／正式回退／改动记录撤回 | × | × | △ | △ | △ | △ | △ | 不保留旧内容供对照、回退、撤回或恢复 | 放行后可查历史；通用 restore 禁用；正式回退要求未定稿、无候选、有快照；独立「撤回最近 AI 改动」按当前正文哈希和记录判断，不同于快照回退，判据没拒绝待审候选。定稿「请先重开」；后续有改动「不会覆盖，未撤回」。src/manuscript/manuscript-view.js:29、58–73、143；src/workspace/workbench.js:947–953、1905–1925、2315；src/manuscript/change-log.js:36–52 |
| 自由写作段落批注／AI 辅助审阅／接受或撤销段落修订 | × | × | × | × | × | × | × | 不提供段落修订 | 正常 UI 隐藏，切换/单条接受/撤销等列在分发禁表；整批接受等通用处理器不全在同一禁表，不能把隐藏当统一权限。「在正式正文核对全文候选及检查结果」。src/manuscript/manuscript-view.js:21–37、150–151；src/workspace/workbench.js:2174–2181、2213–2254、2305–2316 |
| 正式交接提取、确认（含事实/状态/转述） | × | × | × | × | × | △ | × | 不可提取或确认，失效候选不进入账本 | F 无硬冲突、当前版本无现成候选/确认才提取；确认需当前候选、检查原文，正常 UI 也禁硬冲突和占位。「先定稿／重提取／处理硬冲突」。src/manuscript/manuscript-view.js:124–143；src/workspace/workbench.js:956–979；src/project/formal-writing.js:314–373；src/desktop/main.mjs:340–350 |
| 开始追加／发布追加／取消追加 | × | × | △ | △ | △ | △ | △ | 先展示丢弃清单并确认；成功才丢弃，失败或取消不丢弃 | 资格以原尾章而非当前选中的章为准；开追加要尾章定稿、无硬冲突和候选；发布验证基线/新章完整性，取消要求新章未被写过；无续跑入口。「尾章先定稿」「追加未齐，不能发布」。src/manuscript/manuscript-view.js:107–121；src/workspace/workbench.js:781–849；src/project/formal-append.js:14–46、110–180 |
| 导出 TXT / JSON | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | 丢弃内容不进入后续 TXT 或 JSON 导出 | 从已打开工作台头部；运行时受总闸。TXT 是当前 body（含未定稿或空章，不含候选），不叫「仅定稿」；JSON 是作品备份，可含候选/生产状态/桌面改动历史。「导出不会采纳候选，备份可能含未发布内容」。src/workspace/workbench.js:272–277、1890、2300–2305；src/project-transfer/transfer-ui.js:6–12、68–88；src/project-transfer/backup.js:469–473 |
| 删除整部作品 | △ | △ | △ | △ | △ | △ | △ | 替换不等于删除整部作品 | 仅正常库首页卡片手动触发，空闲、确认不可撤销；保存失败恢复卡片及指针。活动任务「请等任务完成再删除」；确认前提示先导出，清除手稿、资料与助手会话。src/workspace/workbench.js:564–615；src/desktop/main.mjs:183–196 |

**目标呈现**：动作、拒绝原因与下一步同源。第一阶段保留显示和执行差异，不偷偷改写入规则；后续对资料页只修按钮和文案。被替换对象按 X 丢弃，不提供回查，旧链接或旧请求不能复活目标。

## 4. 生成管线与错误契约

**已有正确的隔离，但还不够稳。** 桌面执行侧从已落盘快照重建输入，核验预留次数、attempt、版本/指纹和批次位置；渲染侧拒绝迟到结果。这些闸门保留。要分开的是三条轴：

| 独立维度 | 当前实现 | 目标 |
|---|---|---|
| 任务：做什么 | formal-prepare 含 initial/append 各批次；formal-chapter 为分段正文或需裁决的 report；formal-handoff 给待作者核对列表。任务→岗位固定，岗位→线路可配置；所有岗位默认走 DeepSeek，仍可按岗位切换线路，确认窗与模型记录显示实际线路。src/model-access/roles.js:3–30；src/model-access/routes.js:5–30；src/model-access/service.mjs:9–11、80–87；src/workspace/workbench.js:898、958 | 按任务和子型声明唯一接收契约；从实际路由生成提示，不改现行岗位映射。 |
| 协议：如何发和读信封 | Responses、Gemini 和默认 chat-completions 分支编解码；正式任务不是 Responses 助手原生工具；完成/截断检查因协议而异。src/model-access/routes.js:40–45；src/model-access/service.mjs:52–61、89–96、115–160；src/model-access/responses.js:1–10 | 协议 adapter 返回统一文本、完成状态、用量；HTTP 成功不等于候选通过。用同一组任务用例覆盖可选协议。 |
| 执行环境：实际走哪里 | 无注入时解析凭据并默认用 fetch。正式测试运输只接受非打包、非试用、带测试开关和非默认 userData 的注入；试用有自己的分支。注入选 transport 并用测试配置（通常走默认协议），不证明 Responses/Gemini 均已覆盖。src/desktop/main.mjs:37–50、307–375；src/model-access/service.mjs:48–54；tests/fixtures/transport-entry.mjs:1 | 注入不算协议，不是正式失败的回退；打包及默认库保持隔离。诊断注明 live/test、线路、协议和任务种类。缺线路报错，不写占位候选。 |

| 校验层 | 现状 | 目标分类与界面呈现 |
|---|---|---|
| 1. 传输和协议信封 | 校验大小、HTTP、外层 JSON、文本可用性；正式任务统一 300 秒，普通交互 90 秒，已不是全局 90 秒。IPC 到界面多退化为字符串，正文队列依赖文字猜限流/超时。src/model-access/service.mjs:35–71、108–160、181–195；src/desktop/main.mjs:363–375；src/model-access/client.js:52–69；src/project/formal-writing-queue.js:27、120–128 | NO_ROUTE/AUTH 指向线路设置；RATE_LIMIT 提示等待/核对额度；TIMEOUT_LOCAL / TIMEOUT_UPSTREAM 明示来源、已等多久与可否继续；CANCELLED 说明保留进度与可能计费，不显示成故障；NETWORK / UPSTREAM_ENVELOPE / INCOMPLETE 分别指向网络、信封异常、文本不完整。 |
| 2. 应用语法 | 初次筹备已经区分非法 JSON，尽量定位字符，trace 有 replyCheck；追加 parsePlan 吞 SyntaxError，正文与交接另有裸 JSON.parse。src/project/formal-production.js:183–200；src/desktop/main.mjs:326–335；src/model-access/client.js:75–82；src/model-access/service.mjs:161–180；src/model-access/trace-structure.mjs:154–169 | REPLY_SYNTAX：「第 X 批回包不是合法 JSON（如可用给位置）；未写入该批」。任务契约明确是否接受整段 fenced JSON，禁止用「缺字段」冒充语法错误。 |
| 3. 结构 | 初筹先规范化再测类型、非空和数量；正文接受 text 或 report，交接主要查 handoffs/facts 数组；追加部分问题留到发布才暴露。src/project/formal-production.js:122–145、196–234；src/project/formal-append.js:83–125；src/model-access/service.mjs:161–171 | REPLY_SCHEMA 给字段路径与预期；text/report 明确互斥；仅允许契约声明的默认值，每批落盘前先过结构门槛。 |
| 4. 语义 | 检查引用、章 ID、时序、伏笔、正文、证据；部分语义与字段错混报，节奏提示不阻断。src/project/formal-production.js:208–340、343–377；src/project/formal-copy.js:3–28；src/project/formal-writing.js:171–229、231–237、314–390 | REPLY_SEMANTIC / CANON_CONFLICT 给读得懂的实体名、规则和影响章；区分可重试、作者裁决与非阻断提醒。report 是 AUTHOR_DECISION_REQUIRED，不算运输故障；硬冲突不选赢家。 |

**统一约定**：一层失败不进入下一层，不写入未通过的批次；BUDGET / STALE / SAVE_FAILED 是运行失败，不伪装成输出格式错。保留可判定码、层级、任务/批次/章、短详情、可选字段路径、可重试性、最后成功保存的检查点；内部 ID 只进诊断。界面统一说「发生了什么 → 保留了什么 → 下一步」；用户取消优先于超时。传输指标和领域采纳分开。重试按失败码、取消、额度、指纹和总时限判定，先量测再定各任务/子型的等待预算。开发 trace 仍明确开启且脱敏。参考 [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html)：借鉴机器类型与人工详情分离，不把 IPC 改成 HTTP。

## 5. 分阶段改造和验证门槛

第一阶段只新增一个纯 policy 模块，界面按它渲染，**行为不变**。同一动作提供「展示/可点击」及「执行是否允许＋原因」；暂时保留现有显示和执行的差别。policy 不联网、不写作品、不存盘；已有执行者处理确认和落盘。借鉴 [Stately 的 guarded transitions](https://stately.ai/docs/xstate/v5/guards) 的纯条件与有副作用转换分离，不新增状态机依赖。

| 阶段 | 目标与范围 | 验证／退出标准 | 风险、对旧作品与数据的影响 |
|---|---|---|---|
| 1. 提取 policy，零行为变更 | 收拢 workbench dispatch/confirm 及正式/正文/章节/资料/伏笔视图能力判定；保留主进程的信任校验及现有可达性和文案优先顺序；保留并标记显示/执行差异，不顺手修行为 | 按动作、阶段、目标章、任务锁、版本、硬冲突做矩阵回归；同入口的可见/可点、拒绝原因和落盘结果相同；用隔离数据跑现有正式筹备、正文、追加 E2E | 无 schema 或写盘语义变化；比对旧发布快照和正文，风险是把仅隐藏误改为允许或调整拒绝优先级 |
| 2. 明确状态与提交检查点 | 保留连续筹备校验通过后自动放行。触发替换或发布续篇前，在对应操作确认中逐项列出将丢弃的旧章、旧候选（标题及所属章；纯追加写无），明确不可恢复，作者看过并确认才提交；清单变化须重新确认。这是不可逆操作的必要确认，不增加产品阶段或放行闸门。一次成功提交更新活动计划并丢弃对应旧内容、清除失效批次入口；未替换章的正文和 ID 不变。 | 隔离夹具分别验证纯追加、部分替换、校验失败、保存失败、取消、重启和迟到回包；逐项核对预览清单与实际丢弃范围；提交后不留旧数据副本或回查入口，失败或取消不提前丢弃；未替换章仍可用且正文和 ID 不变。 | 丢弃不可逆；不得保留旧快照供回滚、对比或迁移。提交失败保留原数据，这不是提交成功后的版本回滚。 |
| 3. 统一任务校验和错误 | 协议解码与任务校验分开；初筹、追加、正文、交接共用失败契约至 IPC/UI/trace。已移除的目标或批次拒绝迟到响应，不重试、不回写、不以旧版契约恢复为可操作对象；保留现行线路映射，量测后再调超时。 | Responses/Gemini/测试运输覆盖语法、结构、语义、504/本机超时/取消/429；加替换后旧回包、旧尝试及重启导入用例，断言不会重建待审稿或续跑入口。 | 严格校验只约束新回包；当前有效稿和未替换内容不被批量清理。不读取被丢弃的旧内容来校验、生成或恢复；后续存档及导出不包含被丢弃内容。 |
| 4. 资料页只读呈现 | 只修资料页文案与按钮可达性：保留查看，去掉不能执行的新建、编辑、删除入口，说明主线与结局才是作者可填写的筹备素材入口。不做 B/C，不改事实账本。 | 对照筹备前后窗口、键盘与空态，确认无误导入口；用既有夹具核对保存结果和模型输入未变。 | 不改数据结构、筹备和发布逻辑，不迁移或清理旧数据。 |

## 6. 已定产品口径（无待拍板事项）

1. **资料页保持只读**：采用 A，只修文案和按钮可达性；不采用 B/C，不增加手填资料输入或合并规则。
2. **连续筹备保留自动放行**：整包校验通过并成功落盘后直接放行，不加人工闸门；不改变单批手动放行与续篇确认发布。
3. **被替换的对应旧内容直接丢弃**：成功替换后，不留可操作入口、不落盘留档、不提供回查。未被替换的原章及有效候选不受影响。未来执行替换或发布续篇前，先让作者核对本次丢弃的旧章与旧候选清单，再确认提交；这不是新增放行闸门。

**不再成立的设计假设**：不能依赖被替换版本的快照（包括含被替换内容的 previousPlans）做发布后回滚、历史对比或迁移回填。发布前可用当时仍存在的内容生成预览；提交失败时保留原状态；普通正文修订历史只对未被丢弃的内容适用。此规则不追溯删除作者先前独立导出的备份，也不授权本轮清理任何数据。

## 7. 现状 vs 目标：定位清单

| 差距 | 现状证据或静态推导 | 目标与验收 |
|---|---|---|
| G1 能力判断分叉 | 通用资料、伏笔、章纲页面画编辑/新建/调序按钮，最终分发按正式档拦截；章节资料还把「查看计划」接到编辑。src/story-library/library-view.js:8–14；src/foreshadowing/thread-view.js:7–12；src/chapters/chapter-views.js:31–34；src/manuscript/chapter-context-view.js:30–33；src/workspace/workbench.js:2300–2328 | policy 提供同源原因和渲染元数据；先做等价抽取，再使只读入口名实相符。 |
| G2 放行判据和确认点不一 | formalView 看 phase，formalCanDraft 看 phase+版本，IPC 还查 confirmed 与保存的目标；单批人工、连续自动。作品选择甚至只给 ready 特判，把 writing 默认送回作品页。src/project/formal-view.js:92–113；src/project/formal-production.js:388–409；src/desktop/main.mjs:311–324；src/workspace/workbench.js:687–712、749–775、1056 | 统一有效放行判据，不增人工闸门；分别验证连续通过后自动放行、失败后停留，以及现有单批手动放行。 |
| G3 作者资料存在却不发送 | entries/relations/threads 进 basis，不进 formalInput；发布整份替换，guide 也不送。src/project/formal-production.js:78–98、388–403；src/project/project-view.js:28–37；src/project/formal-writing.js:138–161 | 仅修资料页按钮可达性和说明，明确不发送手填资料；不改输入、候选依据、发布优先级或存档。 |
| G4 正式写入边界不全 | 正式 body handler 没核对目标已放行版本；通用 review-accept-all-confirm 和独立 revert-change 不在正式 dispatch 禁表；展示隐藏不是执行授权。src/workspace/workbench.js:853–855、932–955、1917–1925、2243–2254、2305–2319；src/manuscript/change-log.js:36–51 | 给每个写入口及实际提交核对状态；第一阶段先锁定现状，后续用拒绝写入测试保护未放行章和定稿章。 |
| G5 形态、交接与重核判断不齐 | UI 采纳仅查部分阻塞，真正执行另查候选版本与形态；交接确认 UI 禁 hard，确认函数没同样硬冲突判据；账本/资料确认也不是同一 write 流程。src/manuscript/manuscript-view.js:124–143；src/project/formal-writing.js:231–237、336–373；src/story-library/library-view.js:58–71 | 列出同源阻塞原因，保留作者正文/事实确认义务；核对变更后派生重核及时刷新，不自动改旧正文。 |
| G6 续篇发布造成章版本分裂 | 新计划和新增章升版，旧章不升版；正文输入/队列要求当前活动版，旧稿采纳也按活动版判。未发布新增章可能先进范围再被暂停；已暂停旧批可见但不能续跑。src/project/formal-append.js:147–169；src/project/formal-writing.js:117–121、231–237；src/project/formal-writing-queue.js:4–24、62–96；src/workspace/workbench.js:885–900 | 预览剔除未发布目标，发布确认逐项列出将丢弃的旧章与旧候选；提交成功才丢弃其内容，不保留 previousPlans 等可回查副本。旧链接或迟到回包不得恢复操作；纯追加不丢弃原章。 |
| G7 追加不是可恢复检查点流程 | beginAppend 增章后才调用包装 save，且传空操作；预留和批次也先改对象再抓快照。存盘失败回滚可能只能恢复到改后内存态；失败后只显示提示，没有同候选续跑，取消也不退额度。src/workspace/workbench.js:781–831；src/project/formal-append.js:31–46、173–180；src/manuscript/manuscript-view.js:107–121 | 存前抓旧状态，失败保留最近一次真实落盘；追加有可辨认的暂停/失败与恢复指针。用阶段性 save 失败和重启验证，无孤立新章。 |
| G8 续篇基线记录不等于输入 | 保存尾章章尾摘要、事实 ID、开放伏笔与承接决策；appendInput 不发这些明细；发布校验尾章版本/状态但未比较全部基线证据，且实际回收无正式登记路径。src/project/formal-append.js:12–28、62–75、110–142；src/foreshadowing/thread-view.js:15–31；src/workspace/workbench.js:2305–2310 | 只在作者知悉并确认后发送经视角/伏笔过滤的基线，记录版本和来源；回收不由计划时点自动推定。 |
| G9 校验诊断仍不统一 | 初次筹备已拆 syntax 与 fields；追加/正文/交接各走一条，结构语义混合；trace 只给初筹接领域检查。src/project/formal-production.js:183–234；src/workspace/workbench.js:807–823；src/model-access/service.mjs:161–180；src/desktop/main.mjs:326–335 | 一套分层契约与归类，坏 JSON 不报缺字段；所有任务都能诊断「已收到，但本批未采用」。 |
| G10 超时和试用身份仍可误读 | 当前 90/300 两档，服务有 timeoutSource，队列仍靠文案；测试用 live 形状的配置替换 transport，固定线路文案也不反映可配置岗位。src/model-access/service.mjs:35–71、181–195；src/project/formal-writing-queue.js:27；src/desktop/main.mjs:43–50、352–374；src/model-access/routes.js:18–29；src/workspace/workbench.js:898、958 | 明示 live/test、任务与线路；申请内/上游超时分类贯通；先测量，再细化 deadline，绝不从真实回包失败退到桩。 |
| G11 恢复/兼容契约未集中 | 备份可把 running 规范化为 paused，旧计划只做结构校验，候选依据另行重映射；字段缺失与来源过期需要不同处理。src/project-transfer/backup.js:117–125、208–238；src/project/formal-production.js:381–385 | 用旧格式夹具验证兼容；重启、读取存档或导入旧备份不能把被丢弃的内容回填至当前作品；不做旧快照回滚、对比或迁移，也不自动重发请求。 |

验证范围：本轮只做源码追踪和文档核对，不运行桌面/E2E、模型或数据迁移。表中的入口差异和保存边缘风险均为静态观察，后续按第 5 节验证，不能当作已经复现的运行结果。
