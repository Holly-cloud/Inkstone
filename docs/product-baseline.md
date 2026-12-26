# 产品基线

> 唯一权威的产品行为口径。每条规则有稳定编号，测试标题/规则元数据（`docs/rules/<ID>.json`）与决定链接都指向这里。  
> 状态：现行条目已按当前实现与用户已确认决定整理；未裁定项单独列在文末，不当作已定规则。

## PROD-WRITING-001 正式档正文生成通过校验即自动应用

**状态：现行** · 决定：[DEC-2026-12-23-auto-apply-no-review](decisions/DEC-2026-12-23-auto-apply-no-review.md)

正式档（迁书、规划写作）正文生成完成后先跑自动校验；通过即写入正本并记为最新正文，写入前旧稿进入版本历史，事实与角色状态随后自动提取。不设待审稿、通过审阅、退回重写、微调待审稿或收口本批。校验不通过时本次生成按失败处理，旧正文保持不变并提示原因。

验证：[tests/formal-auto-apply.test.mjs](../tests/formal-auto-apply.test.mjs)、[tests/e2e/formal-auto-apply-e2e.mjs](../tests/e2e/formal-auto-apply-e2e.mjs)、[src/project/formal-writing.js](../src/project/formal-writing.js)（`applyFormalDraft` / `formalDraftProblem`）

AI 生成正文后的 continuity 自动提取保持原样（只更新事实/交接/角色状态，不更新五组重读记录、不改写作准备）；手动「AI 重读」见 PROD-PREP-006。

## PROD-WRITING-002 正文始终直接可编辑；改稿入口定名「和 AI 改稿 / 结束改稿」

**状态：现行** · 决定：[DEC-2026-12-24-body-always-editable](decisions/DEC-2026-12-24-body-always-editable.md)

正文区必须始终像文本编辑器一样可直接点击、删除、打字；不设只读阅读态，不需要先点「手动微调」。正文区顶部「和 AI 改稿」是用户与 AI 沟通改稿的入口，开启后按钮变为「结束改稿」，不是开启手动编辑；旧「待作者审阅/通过审阅/微调/退回」提示与拦截已清除，旧数据在打开时兼容迁移。改稿模式与阅读态共用同一个可直接编辑的正文纸面，批注划词、段落标记与批注卡片可用，纸外工具行常驻提示语为「用鼠标划取一句或一段文字，写下你想对AI说的话。」。

验证：[tests/workspace-layout.test.mjs](../tests/workspace-layout.test.mjs)、[tests/e2e/body-always-editable-e2e.mjs](../tests/e2e/body-always-editable-e2e.mjs)、[tests/e2e/body-paper-e2e.mjs](../tests/e2e/body-paper-e2e.mjs)、[tests/e2e/body-ai-revise-e2e.mjs](../tests/e2e/body-ai-revise-e2e.mjs)

## PROD-WRITING-003 正文纸面只留正文；未生成空状态与入口在纸外

**状态：现行** · 决定：[DEC-2026-12-25-body-empty-state-outside-paper](decisions/DEC-2026-12-25-body-empty-state-outside-paper.md)

正文纸面内只出现正文文字，不出现章号/标题、工具条、按钮、提示、统计或页脚；章节标题只在顶部出现一次，不重复、不贴边。正式档写作准备未完成或更新中、章节未生成时不渲染只有标题/按钮的怪纸，空状态提示与「前往写作准备」入口放在纸外正文工作区并统一内边距与居中留白；点击「前往写作准备」切到写作准备模式。已生成、导入保护、需重读与改稿模式共用同一套可直接编辑的正文纸面（可编辑口径见 PROD-WRITING-002）。**写作准备完成前也开放正文编辑与补充**：编辑资格与生成资格解耦，有章节即可直接编辑/补充正文；生成仍要求写作准备完成并应用计划。

验证：[tests/manual-prep-edit.test.mjs](../tests/manual-prep-edit.test.mjs)、[tests/workspace-layout.test.mjs](../tests/workspace-layout.test.mjs)、[tests/prep-ui-supplement.test.mjs](../tests/prep-ui-supplement.test.mjs)、[tests/e2e/body-paper-e2e.mjs](../tests/e2e/body-paper-e2e.mjs)、[tests/e2e/body-always-editable-e2e.mjs](../tests/e2e/body-always-editable-e2e.mjs)、[tests/e2e/body-empty-title-e2e.mjs](../tests/e2e/body-empty-title-e2e.mjs)、[tests/e2e/supplement-prep-e2e.mjs](../tests/e2e/supplement-prep-e2e.mjs)、[src/manuscript/manuscript-view.js](../src/manuscript/manuscript-view.js)

## PROD-WRITING-004 补充正文入口与全局手动 AI 重读单按钮；首版长正文续写

**状态：现行** · 决定：[DEC-2026-12-26-author-body-drives-prep](decisions/DEC-2026-12-26-author-body-drives-prep.md)、[DEC-2026-12-26-material-supplement-1mib](decisions/DEC-2026-12-26-material-supplement-1mib.md)

补充正文入口位于写作准备 06 补充参考「作品素材」卡与正文模式纸外「章节操作」（不放正文纸面），支持导入 TXT、弹窗粘贴与正文纸面直接粘贴；映射、重复/冲突、满章追加续篇、原子保存与不标 `imported.locked` 见 PROD-INTAKE-003。保存后不自动重读，只标记正文已变化，由全局「AI 重读」统一扫描。

「AI 重读」是顶栏纸外常驻的全局唯一手动入口（不再每章分别点；各章「需 AI 重读」只作状态提示）：常态显示待重读章数/字数/预计调用次数与「将调用模型，可随时取消；已发出的请求仍可能计费」提示；无改动点击提示没有需要重读的改动且不发请求；点击一次直接开始，按书序逐章串行、长章分块读取当前完整正文，全部块成功才标记完成，失败可重试不标记完成；取消保留已完成章并可提交，说明已发请求可能计费；多章提案暂存后一次提交。首版包含 >64 KiB 至 1 MiB 长正文续写模式：有效正文 ≤64 KiB 保持完整历史路径（预检 ≤184 KiB 否则报错不截断）；>64 KiB 至 1 MiB 计划前按批次预算发送带出处节选或可选临时摘要并明示不是全文与覆盖范围，计划应用后逐章（长章分块）完整重读再放行续写，全文核对发现正文与计划矛盾允许先修计划再放行；sendingScope/提示词同步注明不是全文与覆盖范围。

验证：[tests/reread-queue.test.mjs](../tests/reread-queue.test.mjs)、[tests/supplement-references.test.mjs](../tests/supplement-references.test.mjs)、[tests/material-chunk.test.mjs](../tests/material-chunk.test.mjs)、[tests/formal-handoff.test.mjs](../tests/formal-handoff.test.mjs)、[tests/e2e/supplement-prep-e2e.mjs](../tests/e2e/supplement-prep-e2e.mjs)、[tests/e2e/formal-auto-apply-e2e.mjs](../tests/e2e/formal-auto-apply-e2e.mjs)、[tests/e2e/task-center-e2e.mjs](../tests/e2e/task-center-e2e.mjs)、[src/project/prep-reread.js](../src/project/prep-reread.js)、[src/project/material-context.js](../src/project/material-context.js)

## PROD-PREP-001 写作准备 6 组资料与可移动章节目录中轴

**状态：现行** · 决定：[DEC-2026-12-23-writing-prep-dual-zone](decisions/DEC-2026-12-23-writing-prep-dual-zone.md)

写作准备页采用「写作准备 + 正文」双区工作台，核心只显示直接参与正文生成的 6 组资料：本章怎么写、作品与世界、人物与关系、伏笔与承接、写作规则、补充参考。章节目录为可移动中轴：正文模式写作准备收成窄摘要、正文最大；写作准备模式中轴右移、准备区展开疏朗编辑、正文退为有上限的缩略卡（620–999 为底部条，<620 单列且目录折为顶部条），详见 PROD-PREP-010。产品界面统一用「写作准备」「正文」「批阅修改」「旧书参考」等直白说法。

验证：[tests/writing-workbench.test.mjs](../tests/writing-workbench.test.mjs)、[tests/e2e/writing-workbench-e2e.mjs](../tests/e2e/writing-workbench-e2e.mjs)、[src/project/writing-workbench.js](../src/project/writing-workbench.js)

## PROD-PREP-002 筹备内容生成完成即自动应用；仅生成过程中锁定

**状态：现行** · 决定：[DEC-2026-12-23-writing-prep-dual-zone](decisions/DEC-2026-12-23-writing-prep-dual-zone.md)

筹备内容（含章纲、设定等）生成完成并通过校验后即保存并自动应用，作者随时可编辑；只有 AI 正在生成或改写时锁定并提示。AI 暂停的批次期间也允许编辑筹备，保存后旧批次失效，恢复时重新发起。

验证：[tests/preparation-edit.test.mjs](../tests/preparation-edit.test.mjs)、[tests/e2e/preparation-edit-e2e.mjs](../tests/e2e/preparation-edit-e2e.mjs)

## PROD-PREP-003 迁书完成后旧书参考收进归档抽屉

**状态：现行** · 决定：[DEC-2026-12-23-writing-prep-dual-zone](decisions/DEC-2026-12-23-writing-prep-dual-zone.md)

迁书（旧书参考）只在新书建立阶段进入主流程；完成后旧书原文、分章索引、旧书分析与蓝图映射只读保留在右上角「旧书参考 / 已归档」抽屉，不占主布局，主结构回归写作准备与正文。旧书原文与分章索引只作只读来源。

验证：[tests/e2e/writing-workbench-e2e.mjs](../tests/e2e/writing-workbench-e2e.mjs)、[src/project/workbench-view.js](../src/project/workbench-view.js)（`migrationArchiveDrawer`）

## PROD-PREP-004 新建作品首屏进入写作准备；准备区主按钮直接开始生成

**状态：现行** · 决定：[DEC-2026-12-25-new-project-starts-in-prep](decisions/DEC-2026-12-25-new-project-starts-in-prep.md)

新建作品进入写作台时默认处于写作准备展开态，首屏展示六组准备资料与顶部生成主按钮，不把正文编辑区作为首屏主导；打开已有作品/重新打开作品仍按既有正文模式进入，用户可随时在写作准备与正文间切换，准备完成后按既有流程回到正文，不永久锁定在准备区。写作准备展开态顶部固定主按钮条在 1424/760 首屏无需滚动即可见，按状态显示「开始生成写作准备 / 继续生成写作准备 / 重试生成写作准备 / 重新生成写作准备」；点击先自动保存未保存的手写修改，再直接调用既有筹备生成流程，不要求先打开准备进度抽屉；生成中显示进度、禁用主按钮并保留既有暂停/任务取消机制，模型不可用时明确提示去模型设置。

验证：[tests/manual-prep-edit.test.mjs](../tests/manual-prep-edit.test.mjs)、[tests/e2e/body-empty-title-e2e.mjs](../tests/e2e/body-empty-title-e2e.mjs)、[tests/e2e/formal-chain-start-e2e.mjs](../tests/e2e/formal-chain-start-e2e.mjs)、[tests/e2e/home-e2e.mjs](../tests/e2e/home-e2e.mjs)、[src/project/workbench-view.js](../src/project/workbench-view.js)（`prepStartBar`）、[src/workspace/workbench.js](../src/workspace/workbench.js)（`wb-prep-start`）

## PROD-PREP-005 六组写作准备资料均可手动写入与修改

**状态：现行** · 决定：[DEC-2026-12-25-prep-manual-edit-all-groups](decisions/DEC-2026-12-25-prep-manual-edit-all-groups.md)

写作准备六组核心资料（本章怎么写/每章写作安排、作品与世界、人物与关系、伏笔与承接、写作规则、补充参考）在空状态与已有内容状态都提供明确的手动新增/编辑/保存入口，不要求先由 AI 生成、理解或从已有正文提取。正式档未生成时可直接手写章节安排、故事主线、世界设定、人物、人物关系与伏笔，保存到本地待应用工作副本；准备视图与资料页读取手写内容，下一次生成读取且 AI 补齐其余内容时不覆盖手写字段，六类齐备并通过校验后照常自动应用。写作规则可直接手写新增、编辑、启用/停用、删除并本地保存，无模型/离线时保存按钮仍可用，沿用本地校验（非空、≤600 字、最多 60 条）；助手理解仅作可选辅助，不是保存必经步骤。补充参考入口直接提供手工技法卡的新建、编辑、启用/停用与删除；只有已保存且启用的规则与总开关开启且可用的手工技法卡进入后续正文生成输入，停用/关闭的不进入。保存状态继续显示「已保存 · 生成时读取」。

AI 重读产生的五组提案走独立严格校验合并层（见 PROD-PREP-006），不绕过手写校验、不静默覆盖手写字段；写作规则仍只由作者主动编辑（见 PROD-PREP-007）。

验证：[tests/manual-prep-edit.test.mjs](../tests/manual-prep-edit.test.mjs)、[tests/preparation-edit.test.mjs](../tests/preparation-edit.test.mjs)、[tests/prep-ui-supplement.test.mjs](../tests/prep-ui-supplement.test.mjs)、[tests/rules-model.test.mjs](../tests/rules-model.test.mjs)、[tests/rules-provider.test.mjs](../tests/rules-provider.test.mjs)、[tests/e2e/body-empty-title-e2e.mjs](../tests/e2e/body-empty-title-e2e.mjs)、[tests/e2e/rules-e2e.mjs](../tests/e2e/rules-e2e.mjs)、[tests/e2e/trial-e2e.mjs](../tests/e2e/trial-e2e.mjs)、[tests/e2e/writing-workbench-e2e.mjs](../tests/e2e/writing-workbench-e2e.mjs)、[tests/e2e/supplement-prep-e2e.mjs](../tests/e2e/supplement-prep-e2e.mjs)、[src/project/formal-production.js](../src/project/formal-production.js)（`updatePreparation` / `validateManualPreparationWork`）、[src/project/workbench-view.js](../src/project/workbench-view.js)、[src/writing-rules/rules-editor.js](../src/writing-rules/rules-editor.js)、[src/writing-rules/rules-model.mjs](../src/writing-rules/rules-model.mjs)、[src/techniques/technique-editor.js](../src/techniques/technique-editor.js)

## PROD-PREP-006 作者正文主导五组写作准备更新、字段级来源与手写冲突

**状态：现行** · 决定：[DEC-2026-12-26-author-body-drives-prep](decisions/DEC-2026-12-26-author-body-drives-prep.md)

AI 重读覆盖 ① 本章怎么写/每章写作安排、② 作品与世界、③ 人物与关系、④ 伏笔与承接、⑥ 补充参考，不触碰 ⑤ 写作规则。触发为顶栏纸外全局「AI 重读」单按钮：显示待重读章数/字数/预计调用次数与计费取消提示，点击一次扫描所有正文相对上次五组重读已变化且非空的章节（正文指纹为主，版本用于并发校验，planVersion 不参与改动判定；恢复相同正文跳过；清空使旧证据失效），按书序逐章串行、长章按约 30k 字分块读取当前完整正文（不是 diff、不是末尾片段），每章全部块成功才标记完成，失败可重试不标记完成；多章提案先暂存、队列结束/取消/部分失败后一次提交，planVersion 至多增一次；有运行中任务、暂停正文批次或待确认提案时阻断启动；取消说明已发请求可能计费。AI 生成正文后的 continuity 自动提取保持原样（只更新事实/交接/角色状态，不改写作准备、不标记五组重读）。

每条提案带逐字 quote、来源章节/版本/分块、explicit/inferred 与理由；rules 组/嵌套规则字段直接拒收；跨组新增先分配本地稳定 ID 再解析引用，禁止同名合并；字段级来源标记记录 manual/body/reference/ai/unknown。应用矩阵：空/AI/计划字段明确证据自动应用；同章旧正文新版本替换；手写/主动清空/已删除/来源不明进差异预览逐条应用/保留/编辑合并；不同章节正文矛盾展示双方出处由用户裁定、不按书序覆盖；推断一律先确认；范文提案默认预览、不覆盖正文与手写。确认后「以新正文为准」批量覆盖仅针对正文明确证据的手写/未知来源冲突，弹可勾选清单 alertdialog 二次确认，可撤销且撤销保护后续手改；有界差异历史/提案/观察存储；拒绝决定按来源版本记录。已应用计划 planVersion 仅实际变更增一次、重建 handoffs、受影响已有正文章节标 preparationStale、不自动改已有正文；`activeHandoff` 校验当前交接定义；未应用计划写 pendingPlan 工作副本并标 partial，不把半成品分区当完成；`outlineEdits` 入备份白名单。

真实模型回包容错（2026-12-26 真实模型试跑修复）：模型常见写法归一但不放宽内容校验——`op` 同义动词（modify/change/edit/create 等）归一为 set/add；新增条目 `value` 为对象时忽略多余 `field`、人物新增附带 `group:"人物"` 与嵌套 `character` 归一为白名单字段；新增伏笔必须含 `secret`（正文未揭示写「尚未揭示」），缺则单条拒收；同批先应用新增条目再应用引用它们的字段更新；单条自动应用新引入计划校验错误（如依赖同批未确认的新增人物）时只把该条退回待确认并说明原因，不让整批回滚；单条引用无法解析记拒收，同名歧义仍拒绝整批；同批同名新增与跨章异名同指走 PROD-PREP-009 的实体核对（明确同一自动合并加别名，推断/不确定转疑似同一实体确认）；写法观察只进 observations 候选（不重复作为 extras:observation 提案、不误标 chunk-conflict）。

验证：[tests/prep-proposals.test.mjs](../tests/prep-proposals.test.mjs)、[tests/reread-queue.test.mjs](../tests/reread-queue.test.mjs)、[tests/prep-ui-supplement.test.mjs](../tests/prep-ui-supplement.test.mjs)、[tests/formal-handoff.test.mjs](../tests/formal-handoff.test.mjs)、[tests/preparation-edit.test.mjs](../tests/preparation-edit.test.mjs)、[tests/e2e/supplement-prep-e2e.mjs](../tests/e2e/supplement-prep-e2e.mjs)、[src/project/prep-proposals.js](../src/project/prep-proposals.js)、[src/project/prep-provenance.js](../src/project/prep-provenance.js)、[src/project/prep-reread.js](../src/project/prep-reread.js)、[src/project/prep-update-view.js](../src/project/prep-update-view.js)

## PROD-PREP-007 写作规则由作者主动设定，AI 重读不写入规则

**状态：现行** · 决定：[DEC-2026-12-26-writing-rules-author-only](decisions/DEC-2026-12-26-writing-rules-author-only.md)

写作规则是作者主动偏好而非正文可验证事实：AI 重读（含范文分析）不生成、修改、启停或删除 `book.rules`，不提供 rules 组提案，本地拒收 rules 组与嵌套规则/风格指令字段，重读前后 `book.rules` 完全不变。写法观察只进入 ⑥ 补充参考候选（`book.prepObservations[]`）或技法卡草稿（`status:'draft', enabled:false`），带原文 quote 与来源版本，原文变化后失效，不自动升格或覆盖已编辑卡；AI 重读自动应用的技法卡候选同样固定为停用草稿，不写入规则。写作规则编辑器仍是唯一写入入口；「填入写作规则」只打开规则编辑器编辑态预填，不触发自动补全、不直接保存，取消零写入，保存明确提示并启用。

验证：[tests/prep-proposals.test.mjs](../tests/prep-proposals.test.mjs)、[tests/rules-model.test.mjs](../tests/rules-model.test.mjs)、[tests/prep-ui-supplement.test.mjs](../tests/prep-ui-supplement.test.mjs)、[tests/e2e/supplement-prep-e2e.mjs](../tests/e2e/supplement-prep-e2e.mjs)、[tests/e2e/rules-e2e.mjs](../tests/e2e/rules-e2e.mjs)、[src/project/prep-proposals.js](../src/project/prep-proposals.js)、[src/writing-rules/rules-editor.js](../src/writing-rules/rules-editor.js)

## PROD-PREP-008 补充范文独立列表、保存选范围与预览应用

**状态：现行** · 决定：[DEC-2026-12-26-author-body-drives-prep](decisions/DEC-2026-12-26-author-body-drives-prep.md)

补充范文保存到独立 `book.references[]`（id/title/rawText/summary/enabled/scope/createdAt/updatedAt），每份 ≤1 MiB；旧 `book.material` 保持原样；备份白名单、指纹与容量同步。保存弹窗内选择影响范围：默认仅 ⑥ 补充参考，可选 ①–④ 与 ⑥，⑤ 写作规则置灰不可选且永不写入；主按钮「保存并分析」、次按钮「仅保存」；保存本身不切章、不调用 AI、可离线。分析走同一 prep-update 分块完整覆盖管线，scope 由本地强制（超出范围组整块拒收）；来源标「范文 · 篇名」并带原文引用；范文提案默认全部预览后应用，与正文/手写冲突保留当前值（正文/手写优先），仅空/AI 字段可勾选应用；范文不写 `book.facts/confirmedHandoff/characterStates/actualId/status` 与写作规则。①–④ 若允许影响故事设定，所有提案必须预览确认、不自动应用。新建作品第 2 步范本参考保持直接保存（见 PROD-INTAKE-002）。

验证：[tests/supplement-references.test.mjs](../tests/supplement-references.test.mjs)、[tests/reread-queue.test.mjs](../tests/reread-queue.test.mjs)、[tests/prep-ui-supplement.test.mjs](../tests/prep-ui-supplement.test.mjs)、[tests/material-context.test.mjs](../tests/material-context.test.mjs)、[tests/e2e/supplement-prep-e2e.mjs](../tests/e2e/supplement-prep-e2e.mjs)、[tests/e2e/material-opening-e2e.mjs](../tests/e2e/material-opening-e2e.mjs)、[src/project/references.js](../src/project/references.js)、[src/project/prep-reread.js](../src/project/prep-reread.js)、[src/project/prep-update-view.js](../src/project/prep-update-view.js)

## PROD-PREP-009 新增条目跨章异名同指去重：候选筛选、模型分辨与疑似同一实体确认

**状态：现行** · 决定：[DEC-2026-12-26-entity-reconcile](decisions/DEC-2026-12-26-entity-reconcile.md)

只在 AI 准备新建地点/人物/组织/设定条目时检查同组已有条目，不扫描正文普通词，不跨类别合并（人物只比人物；世界观条目按标签分地点/组织，具体类别不同不比较）。先做便宜本地候选筛选：名称归一后相同/包含、去掉方位或修饰词后相同、已知别名、描述明显重合（共享至少 4 个二元组且占较短描述 ≥35%）；每个新增条目最多 3 个候选，不命中不调用模型。命中后把候选对（新条目 vs 已有条目或同批另一新条目）双方原文引用/上下文与条目信息交给模型，只判断同一个（same）/不是同一个（different）/不确定（uncertain）并给理由；多对合并为少量批量调用，跨章分块在本轮新条目提案收齐后统一核对，进度与完成提示如实反映追加的核对调用。

同一个：不新建重复条目，给已有条目加别名（`aliases[]`）并补空描述；只有原文直接写明别名/同一（如「当地人也叫它灯塔」「灯塔就是北坡那座」，或同类完全同名）才自动合并，仅凭上下文/描述推断或模型不确定的只进入待确认「疑似同一实体」卡片，由作者选合并到已有条目或保持两条（新建），不静默合并。不是同一个：正常新建，不误合并（如「南湾灯塔」与「北坡灯塔」保持两条）。合并后已有条目的引用（章纲 placeId、关系、事件、伏笔等）指向同一稳定 ID；同批引用被合并条目的临时 ID/名称映射到目标稳定 ID，保持两条时映射到新稳定 ID，不留悬空引用或重复条目。沿用五组提案、逐字 quote/来源、待确认、逐条应用/保留/编辑合并与撤销机制；合并/待确认卡展示两条原文出处与「疑似同一实体」提示；不写入写作规则，不写 facts/confirmedHandoff/characterStates/actualId/status。

验证：[tests/entity-reconcile.test.mjs](../tests/entity-reconcile.test.mjs)、[tests/prep-proposals.test.mjs](../tests/prep-proposals.test.mjs)、[tests/prep-ui-supplement.test.mjs](../tests/prep-ui-supplement.test.mjs)、[tests/e2e/supplement-prep-e2e.mjs](../tests/e2e/supplement-prep-e2e.mjs)、[src/project/entity-reconcile.js](../src/project/entity-reconcile.js)、[src/project/prep-proposals.js](../src/project/prep-proposals.js)、[src/project/prep-update-view.js](../src/project/prep-update-view.js)

## PROD-PREP-010 写作准备展开态弹性三栏、精简缩略区与表单舒适度

**状态：现行** · 决定：[DEC-2026-12-26-prep-expanded-layout](decisions/DEC-2026-12-26-prep-expanded-layout.md)

写作准备展开态（`data-wb-mode="prep"`）中，写作准备为弹性主区、正文缩略为有上限窄栏：≥1280 为写作准备 1fr（1424 → 984，视口 − 440）/ 目录 184 / 缩略 208；1000–1279 为 808 / 172 / 180（1200 实测，视口 − 392）；620–999 为两栏（760 → 584 / 152）+ 52px 底部条横跨两栏；<620 为真正单列、目录折叠为顶部 44px 可展开条。正文模式列宽（192/200/1fr）不变。右侧缩略区只保留「写作准备中」chip、当前章号+章名、已保存字数/目标字数、状态 chip、只表达已保存字数占比的进度条（`goal <= 0` 隐藏，原生 `<progress>` 无内联样式）与整行 38px 紫色主按钮「回到正文」；移除摘要、空状态句、底部长说明与准备头部重复的返回入口；620–999 同一节点重排为底部条，<620 允许两行并优先隐藏模式 chip；保留 `inert`/`aria-hidden`、书签 44px 与 `aria-current="location"`。写作准备表单长字段单列全宽（1424 可用宽约 842，实测内容宽约 828），本章剧情 `min-height:136px`、其他长字段 92px、16px/1.7/11px 13px，`@supports (field-sizing: content)` 渐进增高至 `max-height:340px` 并保留 `resize: vertical`；保存栏固定底部只留「已保存 · 生成时读取」+「保存修改」，头部说明「只列直接参与正文生成的资料。」，组内 meta 只留「故事日 · 目标字数」。展开态颜色全部映射 `tokens.css` 真实令牌并清理旧暖色；占位文字用 `--muted`；保留焦点环/聚焦光晕、可见文字 ≥13px、无横向溢出与 `prefers-reduced-motion`；不改字段、六组结构、数据口径与保存/校验逻辑。

验证：[tests/writing-workbench.test.mjs](../tests/writing-workbench.test.mjs)、[tests/e2e/writing-workbench-e2e.mjs](../tests/e2e/writing-workbench-e2e.mjs)、[tests/e2e/formal-chain-start-e2e.mjs](../tests/e2e/formal-chain-start-e2e.mjs)、[tests/e2e/body-paper-e2e.mjs](../tests/e2e/body-paper-e2e.mjs)、[src/workspace/ui/pages/workbench.css](../src/workspace/ui/pages/workbench.css)、[src/project/workbench-view.js](../src/project/workbench-view.js)、[src/workspace/workbench.js](../src/workspace/workbench.js)

## PROD-LOCK-001 章节数量/顺序/卷段锁定；改章数走追加续篇

**状态：现行** · 决定：[DEC-2026-12-20-chapter-boundaries-locked](decisions/DEC-2026-12-20-chapter-boundaries-locked.md)、[DEC-2026-12-26-material-supplement-1mib](decisions/DEC-2026-12-26-material-supplement-1mib.md)

章节数量、顺序与卷/段边界在建项或计划确认后锁定；要改章数走「追加续篇」。调整计划不自动重写历史正文；章纲与正文共用章节实体，关联用稳定 ID，不用展示顺序标识章节。补充正文同样不隐式增删章节：正式档只允许追加已有章末尾或填入空白计划章，写满时引导「追加续篇」。

验证：[tests/formal-append.test.mjs](../tests/formal-append.test.mjs)、[tests/supplement-references.test.mjs](../tests/supplement-references.test.mjs)、[tests/e2e/formal-append-e2e.mjs](../tests/e2e/formal-append-e2e.mjs)、[tests/e2e/supplement-prep-e2e.mjs](../tests/e2e/supplement-prep-e2e.mjs)、[tests/preparation-edit.test.mjs](../tests/preparation-edit.test.mjs)

## PROD-INTAKE-001 已有正文两个入口渐进展开，章节切分交给 AI

**状态：现行** · 决定：[DEC-2026-12-24-existing-body-progressive-intake](decisions/DEC-2026-12-24-existing-body-progressive-intake.md)、[DEC-2026-12-26-chapter-split-structure-only](decisions/DEC-2026-12-26-chapter-split-structure-only.md)

新建作品选择已有正文时，先只显示「导入 TXT 文件 / 直接输入文本」两个入口，选中后才展开对应区域。章节标题与切分点交给大模型判断，不靠程序固定格式死切；**AI 只依据原文自身结构（明确章标题、分隔线/连续空行等版式特征、可确认的章节级内容转折）切分，不把计划总章数传给模型，也不按计划章数均分、凑数或强行拆章**；无明确标题时先看用户版式特征，合理则按特征切，否则仅在确有多个完整章节级部分时按内容切分并提示核对，普通连续一章必须整段作为 1 章；切分结果可人工调整。切分结果与计划章数不一致时如实显示（如识别到 1 章 / 计划 20 章，可从第 2 章续写），不产生误导性的「已写满计划总章数」警告；真正超出/写满计划章数仍按原规则提示。

验证：[tests/e2e/manuscript-intake-e2e.mjs](../tests/e2e/manuscript-intake-e2e.mjs)、[tests/e2e/material-split-plan-e2e.mjs](../tests/e2e/material-split-plan-e2e.mjs)、[tests/material.test.mjs](../tests/material.test.mjs)、[src/project/material-intake-view.js](../src/project/material-intake-view.js)

## PROD-INTAKE-002 范本参考只作写法参考（新建第 2 步）

**状态：现行** · 决定：[DEC-2026-12-24-existing-body-progressive-intake](decisions/DEC-2026-12-24-existing-body-progressive-intake.md)、[DEC-2026-12-26-material-supplement-1mib](decisions/DEC-2026-12-26-material-supplement-1mib.md)

新建作品第 2 步「范本参考」保持直接保存口径：不切分章节、不调用 AI、不进章节正文，整份直接保存；页面只留用法选择、输入框与字数/清空、可选摘要和底部按钮，不弹确认框。作品内后续补充范文走独立 `book.references[]`，由作者在保存时选择影响范围并按需分析（见 PROD-PREP-008）；新建第 2 步范本参考仍不自动分析。

验证：[tests/material.test.mjs](../tests/material.test.mjs)、[tests/supplement-references.test.mjs](../tests/supplement-references.test.mjs)、[tests/e2e/manuscript-intake-e2e.mjs](../tests/e2e/manuscript-intake-e2e.mjs)、[tests/e2e/material-opening-e2e.mjs](../tests/e2e/material-opening-e2e.mjs)、[tests/e2e/supplement-prep-e2e.mjs](../tests/e2e/supplement-prep-e2e.mjs)

## PROD-INTAKE-003 素材与补充正文/范文 1 MiB 容量、双校验与不截断

**状态：现行** · 决定：[DEC-2026-12-26-material-supplement-1mib](decisions/DEC-2026-12-26-material-supplement-1mib.md)

1 MiB = 1,048,576 字节，适用于新建作品导入 TXT/直接输入（正文续写、范本参考、大纲、剧本）与后续补充正文/范文。文件选择先按原始字节预检，解码并规范化后按 UTF-8 字节再次校验；超限显示实际字节并拒绝、不截断、不静默丢字。补充范文独立 `book.references[]`：每份 ≤1 MiB、建议最多 20 份、合计 ≤8 MiB，每份带保存时选择的影响范围 `scope`（默认仅 ⑥ 补充参考，可选 ①–④、⑥，永不包含 ⑤ 写作规则）；旧 `book.material` 保持原样。补充正文单次提交 ≤1 MiB，支持导入 TXT、弹窗粘贴与正文纸面直接粘贴；映射追加已有章末尾、填入空白计划章、自由写作新建章；正式档章数已满引导「追加续篇」，不隐式增章；重复默认跳过、高相似/同名不同内容先预览、多章一次提交失败整体回滚；不把补章标为 `imported.locked`，作品素材原文不追加正文。清理全部「256 KiB」文案与硬编码；输入统计防抖、原文预览分页（200 行/页）、撤销只保存边界记录不深拷贝全文；备份白名单同步 1 MiB 素材与 references 等新字段。

验证：[tests/material.test.mjs](../tests/material.test.mjs)、[tests/material-chunk.test.mjs](../tests/material-chunk.test.mjs)、[tests/supplement-references.test.mjs](../tests/supplement-references.test.mjs)、[tests/prep-ui-supplement.test.mjs](../tests/prep-ui-supplement.test.mjs)、[tests/e2e/manuscript-intake-e2e.mjs](../tests/e2e/manuscript-intake-e2e.mjs)、[tests/e2e/material-opening-e2e.mjs](../tests/e2e/material-opening-e2e.mjs)、[tests/e2e/supplement-prep-e2e.mjs](../tests/e2e/supplement-prep-e2e.mjs)、[src/project/material.js](../src/project/material.js)、[src/project/references.js](../src/project/references.js)、[src/project/supplement.js](../src/project/supplement.js)

## PROD-INTAKE-004 大文本分块 AI 切分与合并全文校验

**状态：现行** · 决定：[DEC-2026-12-26-material-supplement-1mib](decisions/DEC-2026-12-26-material-supplement-1mib.md)

单次切分请求 JSON ≤130 KiB；整份输入超限时按行分块：精确计算 JSON 字节、全局行号、核心范围与重叠上下文、超长单行按字符分片传输且不制造章节边界、允许空块（跨块长章不强行造章）、前言全局计算；模型只为核心范围返回新起点，headings 时标题行必须等于起点；**单块与分块请求都不携带计划总章数/作品档位，分块按原文结构与核心范围判断、不按计划章数补章或凑章**；合并后调用全文 `validateChapterSplit` 重算偏移、前言与正文并支持混合来源（无标题连续一章允许单章，不强制拆成多章）；超过 500 段显式拒绝（不静默 slice）；修复排除中间段时其正文并入前章的区间缺陷；分块进度与取消在任务中呈现。

验证：[tests/material.test.mjs](../tests/material.test.mjs)、[tests/material-chunk.test.mjs](../tests/material-chunk.test.mjs)、[tests/e2e/manuscript-intake-e2e.mjs](../tests/e2e/manuscript-intake-e2e.mjs)、[tests/e2e/material-chunk-e2e.mjs](../tests/e2e/material-chunk-e2e.mjs)、[tests/e2e/material-split-plan-e2e.mjs](../tests/e2e/material-split-plan-e2e.mjs)、[src/project/material.js](../src/project/material.js)、[src/model-access/service.mjs](../src/model-access/service.mjs)

## PROD-COPY-001 文案与交互克制

**状态：现行** · 决定：[DEC-2026-12-23-copy-minimal](decisions/DEC-2026-12-23-copy-minimal.md)

界面文案简洁直白：不写免责条款、自保式重复强调（如反复写「只作参考、不占章节、不导入正文」），不设无必要勾选确认；用户已选的功能不再解释他知道自己在点什么。产品界面不使用「土壤 / 农作物 / 生长 / 修剪」等比喻词，统一用「写作准备」「正文」「批阅修改」「旧书参考」。

验证：[tests/material.test.mjs](../tests/material.test.mjs)、[tests/writing-workbench.test.mjs](../tests/writing-workbench.test.mjs)、[tests/e2e/manuscript-intake-e2e.mjs](../tests/e2e/manuscript-intake-e2e.mjs)

## PROD-HOME-001 首页是作品索引，不预置示例作品；作品类型标签统一

**状态：现行** · 决定：[DEC-2026-12-20-home-and-kind-tags](decisions/DEC-2026-12-20-home-and-kind-tags.md)

正常启动先到「首页 → 我的作品」，不默认打开示例小说，也不把示例当作原有作品；首页是同一窗口内的独立视图，不在三栏网格里加栏，返回时保留搜索、排序与滚动状态。作品类型小标签统一用「迁书」「规划」「自由」（试用保留「试用」），并兼容老作品。

验证：[tests/e2e/home-e2e.mjs](../tests/e2e/home-e2e.mjs)、[tests/book-kind.test.mjs](../tests/book-kind.test.mjs)

## PROD-ASSISTANT-001 全局助手常态入口与权限分层

**状态：现行** · 决定：[DEC-2026-12-21-assistant-entry-permissions](decisions/DEC-2026-12-21-assistant-entry-permissions.md)

全局助手在三栏界面的 AI 控制区提供常态入口（默认显示的悬浮球）；专项模型工具隐藏，仅经助手建议分派。全局助手操作分三层：read 直接执行、write 展示操作与影响范围经作者确认后执行、destructive 不向模型开放仅限人工操作。已实现会话记忆、只读多步与写后停下确认。

验证：[tests/capability-policy.test.mjs](../tests/capability-policy.test.mjs)、[tests/e2e/desktop-smoke.mjs](../tests/e2e/desktop-smoke.mjs)、[tests/e2e/assistant-e2e.mjs](../tests/e2e/assistant-e2e.mjs)

## PROD-MODEL-001 模型设置可全部重置为默认；模型线路默认只改源码

**状态：现行** · 决定：[DEC-2026-12-23-model-settings-reset-default](decisions/DEC-2026-12-23-model-settings-reset-default.md)、[DEC-2026-12-23-model-lines-manager-source-defaults](decisions/DEC-2026-12-23-model-lines-manager-source-defaults.md)

模型设置提供「全部重置为默认设置」，只重置岗位线路、线路模型选择、密钥来源偏好和本机自定义密钥，不动作品数据、云端登录与其他工作台设置。模型线路管理器直接修改项目源码默认线路配置与内置密钥（以后打包持续生效），不读写软件运行数据。

验证：[tests/model-reset.test.mjs](../tests/model-reset.test.mjs)、[tests/model-lines-manager.test.mjs](../tests/model-lines-manager.test.mjs)、[tests/e2e/model-reset-e2e.mjs](../tests/e2e/model-reset-e2e.mjs)

## SEC-CREDENTIAL-001 模型密钥明文本地存储、不进导出与日志

**状态：现行** · 决定：[DEC-2026-12-21-credential-plaintext](decisions/DEC-2026-12-21-credential-plaintext.md)

本机模型密钥以明文存入本地 SQLite 的独立凭据表，不做系统加密，也不宣称加密；旧库的 `encrypted` 列在打开时改名保留原值。密钥不进入作品导出、备份、升级快照、日志和面向用户的提示，也不回显。

验证：[tests/store.test.mjs](../tests/store.test.mjs)、[tests/credentials.test.mjs](../tests/credentials.test.mjs)、[src/desktop/storage/store.mjs](../src/desktop/storage/store.mjs)

## PROD-UPDATE-001 跨平台应用内更新：Mac 与 Windows 清单、下载校验与安装入口

**状态：现行** · 决定：[DEC-2026-12-25-mac-in-app-update](decisions/DEC-2026-12-25-mac-in-app-update.md)

Windows 与 macOS 内部定制版都提供应用内更新检查、下载校验与打开安装包；未知/posix 平台保持不支持并给出明确提示。Windows 继续读取 `update/latest.json`（字段与旧 Windows 客户端行为不变，资产 `Inkstone-Setup-<version>-x64.exe`）；Mac 读取独立清单 `update/latest-mac.json`，只匹配 `platform=darwin` 与当前架构的 DMG（`Inkstone-<version>-mac-<arch>.dmg`，首批 arm64），不误用 Windows exe；云端仅有 Windows 资产、旧 Windows 清单或缺少当前 Mac 架构资产时优雅显示「暂无 Mac 更新」或已是最新，不当作连接失败。抓取与下载沿用 HTTPS 白名单 `cnb.cool` / 重定向 `asset.cnb.cool`，拒绝白名单外主机、URL 凭据、query/hash，按清单 size 与 SHA-256 边下边算、安装前再校验、失败清理临时文件且不携带令牌。启动静默直连检查一次，只提示不自动下载/安装；手动检查在高级设置底栏「检查更新」，复用现有更新面板与备用连接/重试状态机。Mac 下载到 `userData/updates`，就绪后「打开 DMG」经 `shell.openPath` 打开系统挂载，提示把 Inkstone 拖入「应用程序」覆盖当前版本后重新打开，并如实说明未签名/未公证首次打开需右键「打开」；不做静默自动安装。发布工具支持 `--mac` 上传 DMG 并生成/推送 `update/latest-mac.json`，Windows 默认流程不变。

验证：[tests/update.test.mjs](../tests/update.test.mjs)、[tests/update-cnb.test.mjs](../tests/update-cnb.test.mjs)、[tests/update-mac.test.mjs](../tests/update-mac.test.mjs)、[tests/release-manifest.test.mjs](../tests/release-manifest.test.mjs)、[tests/e2e/update-e2e.mjs](../tests/e2e/update-e2e.mjs)、[src/desktop/update/manifest.mjs](../src/desktop/update/manifest.mjs)、[src/desktop/update/manager.mjs](../src/desktop/update/manager.mjs)

## PLAT-001 Windows 正式发布 + macOS 内部定制薄适配

**状态：现行** · 决定：[DEC-2026-12-25-mac-in-app-update](decisions/DEC-2026-12-25-mac-in-app-update.md)、[DEC-2026-12-22-dual-platform-thin-adaptation](decisions/DEC-2026-12-22-dual-platform-thin-adaptation.md)

采用单一代码库 + 薄平台适配层（`src/desktop/platform/`）：Windows 正式发布（`0.4.x`、x64、未签名安装包），macOS 只提供给极少数人内部定制使用（源码运行或未签名/ad-hoc DMG，不公证、不上架；应用内检查更新并下载未签名 DMG，由用户拖入 Applications 手动替换，不做静默自动安装）。平台能力差异集中在能力接口，不复制两套代码。

验证：[tests/platform.test.mjs](../tests/platform.test.mjs)、[tests/build-config.test.mjs](../tests/build-config.test.mjs)、[tests/update-mac.test.mjs](../tests/update-mac.test.mjs)、[docs/macOS版本可行性规划.md](macOS版本可行性规划.md)

## ARCH-001 技术栈与依赖边界

**状态：现行** · 决定：[DEC-2026-12-25-architecture-baseline](decisions/DEC-2026-12-25-architecture-baseline.md)

Electron + 原生 HTML/CSS/JS + `node:sqlite` + 白名单 IPC；桌面不启动 HTTP 服务；不新增 npm 依赖、前端框架或构建器（当前仅 electron / electron-builder / playwright-core 三个 devDependencies）。本地单工作区 `writing.sqlite`，缺库/损坏/版本不兼容不建空库覆盖。

验证：[tests/build-config.test.mjs](../tests/build-config.test.mjs)、[tests/store.test.mjs](../tests/store.test.mjs)

## UI-READER-001 像素小人阅读动画采用 16 帧

**状态：现行** · 决定：[DEC-2026-12-25-pixel-reader-16-frames](decisions/DEC-2026-12-25-pixel-reader-16-frames.md)

像素小人阅读动画以已实现并验收的 16 帧为最终版本（150ms/帧，主区 48px、任务面板 24px），不再改形象或帧数。源码、样式与测试保持现状，只固定口径与决定记录。

验证：[tests/shared-ui.test.mjs](../tests/shared-ui.test.mjs)、[tests/e2e/migration-e2e.mjs](../tests/e2e/migration-e2e.mjs)、[src/shared/ui/pixel-reader.js](../src/shared/ui/pixel-reader.js)、[src/workspace/ui/patterns/pixel-reader.css](../src/workspace/ui/patterns/pixel-reader.css)

## UI-FONT-001 面向用户可见文字不低于 13px

**状态：现行** · 决定：[DEC-2026-12-25-min-font-13px](decisions/DEC-2026-12-25-min-font-13px.md)

面向用户可见文字统一不低于 13px，默认零例外。公共字号令牌（`--font-micro` / `--font-small`）、共享控件样式、旧兼容样式与安装器均按 ≥13px 落实；不新增小于 13px 的可见文字。校验见单元测试与代表页面 760/1424 的 E2E 计算样式断言。

验证：[tests/font-floor.test.mjs](../tests/font-floor.test.mjs)、[tests/shared-ui.test.mjs](../tests/shared-ui.test.mjs)、[tests/e2e/writing-workbench-e2e.mjs](../tests/e2e/writing-workbench-e2e.mjs)、[src/workspace/ui/tokens.css](../src/workspace/ui/tokens.css)

## PROD-BUDGET-001 本地 AI 调用次数上限彻底移除，只保留调用统计

**状态：现行** · 决定：[DEC-2026-12-25-remove-formal-call-limit](decisions/DEC-2026-12-25-remove-formal-call-limit.md)、[DEC-2026-12-22-remove-local-call-limit](decisions/DEC-2026-12-22-remove-local-call-limit.md)

软件本地的 AI 调用次数上限已彻底移除（迁移/AI 读书与正式档筹备、追加续篇、正文批次、已导入章提取等全部批次一致）：不再设置 `callLimit`，不再因本地调用次数暂停、拦截或阻止继续生成，界面不显示「全作上限 N 次」「触顶暂停」「调用额度已用完」等文案；旧作品与旧备份里的 `callLimit` 字段忽略并清理，不阻塞继续生成。保留真实调用次数统计与展示（如 `usedCalls` / `callsUsed` 与进度统计）；不改模型服务商的真实计费与限额。迁移/AI 读书侧此前已移除，保持现状。

验证：[tests/formal-writing-queue.test.mjs](../tests/formal-writing-queue.test.mjs)、[tests/capability-policy.test.mjs](../tests/capability-policy.test.mjs)、[tests/e2e/formal-chain-pause-limit-e2e.mjs](../tests/e2e/formal-chain-pause-limit-e2e.mjs)、[tests/e2e/formal-production-e2e.mjs](../tests/e2e/formal-production-e2e.mjs)、[src/project/formal-writing-queue.js](../src/project/formal-writing-queue.js)、[src/workspace/capability-policy.js](../src/workspace/capability-policy.js)

## PROD-PROSE-001 文笔质控扫出 hard/ack 自动返工一次，返工后无论结果都应用

**状态：现行** · 决定：[DEC-2026-12-25-prose-check-one-rework](decisions/DEC-2026-12-25-prose-check-one-rework.md)

AI 写完一章（正式档与自由写作等所有 AI 章节正文生成路径一致）后运行文笔质控：扫出 `hard`（必须改）或 `ack`（需说明）时，自动把问题作为反馈交给模型定向返工一次；返工结果无论是否仍有 hard/ack 问题都直接应用为最新正文，旧稿进入版本历史，不再因文笔质控阻断自动应用，也不循环返工。`density`（可以不改）只作密度提示与统计，不触发返工；未扫出 hard/ack 时不调用返工。返工请求本身返回空或结构损坏时保留有效首稿应用、不循环重试；真实模型调用失败沿用现有失败机制；空正文、格式损坏、占位、原创性硬重合、迁书硬项与保存失败等基础有效性校验保留。质控结果记录在章节约 `proseCheck`，界面以「文笔质控提示」展示，不设确认或审阅门槛。

验证：[tests/prose-check.test.mjs](../tests/prose-check.test.mjs)、[tests/formal-writing-queue.test.mjs](../tests/formal-writing-queue.test.mjs)、[tests/e2e/formal-repair-e2e.mjs](../tests/e2e/formal-repair-e2e.mjs)、[tests/e2e/free-writing-e2e.mjs](../tests/e2e/free-writing-e2e.mjs)、[src/manuscript/prose-check/index.mjs](../src/manuscript/prose-check/index.mjs)、[src/project/formal-writing.js](../src/project/formal-writing.js)

## UI-SETTINGS-001 高级设置宽面板与危险操作确认

**状态：现行** · 决定：[DEC-2026-12-25-advanced-settings-redesign](decisions/DEC-2026-12-25-advanced-settings-redesign.md)

桌面「高级设置」采用宽幅纸面面板：默认 1000×800（视口不足时自适应，760 宽为 728×800 单列），固定标题栏与版本更新底栏，上方双栏展示模型线路与云端账号，中部为即时滑动开关的开发者模式，下部为默认折叠的数据管理。模型线路、云端账号（未登录表单、登录中禁用、错误提示、已登录账号/服务地址/可折叠云端模型列表/退出）、开发者模式（真实写入开关、调用记录、运行环境、写入失败提示）和版本检查更新（所有既有状态与重试/备用连接分支）保留真实实现与入口，底栏同步更新摘要；Windows 与 macOS 均显示「检查更新」，不支持应用内更新的平台显示提示并隐藏入口。数据管理仅在允许清除时显示，展开后按条件提供「清除开发者模式数据 / 清除正常模式数据 / 清除全部数据」；每次清理进入独立危险确认层（`alertdialog`，含删除与保留范围、开发版 `.env` 说明、输入「清除」后才启用「清除并重启」），底层仍走既有主进程确认与重启清除流程。确认层为模态层：Tab 焦点在活动层内循环、可见焦点，Esc 先关闭确认层并恢复焦点再关闭高级设置，`prefers-reduced-motion` 不播放入场动画；可见文字不低于 13px，文案简洁直白并按确认方案改名。

验证：[tests/advanced-settings-view.test.mjs](../tests/advanced-settings-view.test.mjs)、[tests/e2e/advanced-settings-e2e.mjs](../tests/e2e/advanced-settings-e2e.mjs)、[tests/e2e/update-e2e.mjs](../tests/e2e/update-e2e.mjs)、[tests/e2e/desktop-data-e2e.mjs](../tests/e2e/desktop-data-e2e.mjs)、[src/workspace/advanced-settings-view.js](../src/workspace/advanced-settings-view.js)、[src/workspace/ui/patterns/settings-panel.css](../src/workspace/ui/patterns/settings-panel.css)

---

## 待裁定（冲突，不当作已定规则）

以下条目在实现/测试与用户决定记录之间存在矛盾时，保留 `status: conflict`，不擅自改产品行为；请用户裁定后更新对应决定、本文件与 `docs/rules/` 元数据。

当前没有待裁定条目。
