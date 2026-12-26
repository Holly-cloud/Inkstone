# DEC-2026-12-26-author-body-drives-prep 作者正文主导五组写作准备更新与全局手动 AI 重读

- 编号：DEC-2026-12-26-author-body-drives-prep
- 日期：2026-12-26
- 状态：已实施
- 范围/例外：正式档与自由写作的写作准备更新；AI 生成正文后的 continuity 自动提取保持原样；写作规则（⑤）不参与（见 DEC-2026-12-26-writing-rules-author-only）。
- 影响规则：PROD-WRITING-004、PROD-PREP-006、PROD-PREP-008；修订 PROD-PREP-005、PROD-WRITING-001/002/003、PROD-LOCK-001
- 实现状态：`src/project/prep-proposals.js`（五组提案 schema/严格校验/字段级来源/冲突矩阵/待确认/批量覆盖/撤销/观察候选/真实模型回包容错与单条校验回退/同批新增排序与同名新增防重复）、`src/project/prep-provenance.js`（字段级来源与手写标记）、`src/project/prep-reread.js`（正文指纹扫描、当前完整正文分块、校验合并、staged 一次提交、清空失效）、`src/project/prep-update-view.js`（顶栏 AI 重读按钮、宽幅更新/冲突面板、批量覆盖 alertdialog、补充材料弹窗）、`src/workspace/ui/patterns/prep-update.css`、`src/workspace/workbench.js`（全局单按钮队列/进度/取消/失败重试、面板/弹窗接入）、`src/model-access/service.mjs`（prep-update 协议/提示词/回包校验/范文脱敏）、`src/desktop/main.mjs`（prep-update 守卫）、`src/project/formal-production.js`（patchOutlines day、patchTimeline 新增事件、partial 判定、手写来源标记、长正文模式提示）、`src/project/formal-writing.js`（activeHandoff 检查交接定义）。
- 需同步项：产品基线 PROD-PREP-006/008、PROD-WRITING-004；设计规范；规则 JSON
- 取代关系：取代「AI 重读只更新事实/交接/角色状态、不触碰写作准备」与「每章分别点安排AI重读」「只读末尾 48000 字或只看差异」的旧口径
- 确认来源：用户 2026-12-26 多轮确认——作者正文主导写作准备变动方向；AI 重读全手动、全局单按钮、一次点击、扫描所有被改动且未重读的非空章节并读取当前完整正文；手写冲突按推荐方案定稿；范文提案默认预览后应用。

## 决定

1. **五组范围**：AI 重读只更新 ① 本章怎么写/每章写作安排、② 作品与世界、③ 人物与关系、④ 伏笔与承接、⑥ 补充参考；⑤ 写作规则完全不生成/修改/启停/删除，重读前后 `book.rules` 完全不变。
2. **全手动全局单按钮**：顶栏纸外常驻一个「AI 重读」按钮（正文与写作准备模式都可见），显示待重读章数/字数/预计调用次数与计费取消提示；点击一次扫描所有正文相对上次五组重读已变化且非空的章节（正文指纹为主，版本用于并发校验，planVersion 不参与改动判定；恢复相同正文跳过；清空使旧证据失效），按书序逐章串行，长章按约 30k 字分块读取当前完整正文（不是 diff、不是末尾片段），每章全部块成功才标记完成，失败可重试不标记完成；多章提案先暂存、队列结束/取消/部分失败后一次提交，planVersion 至多增一次；有运行中任务、暂停正文批次或待确认提案时阻断启动；取消说明已发请求可能计费。
3. **提案与字段级来源**：每条提案带逐字 quote、章节/版本/分块、explicit/inferred、理由；规则/嵌套规则字段直接拒收；跨组新增先分配本地稳定 ID 再解析引用，禁止按同名合并（同名歧义拒绝整批不部分写入）；书级重要字段需确认。
4. **手写冲突与应用矩阵**：空/AI/计划生成字段 + 明确证据自动应用；同章旧正文新版本替换；手写/主动清空/已删除/来源不明进差异预览，逐条应用/保留/编辑合并；不同章节正文矛盾展示双方出处由用户裁定、不按书序覆盖；推断一律先确认；范文提案默认全部预览、不覆盖正文与手写、不写 facts/confirmedHandoff/characterStates/actualId/status。
5. **批量覆盖与撤销**：确认后「以新正文为准」仅针对正文来源明确证据的手写/未知来源冲突，弹出可勾选清单 alertdialog 二次确认；排除推断、范文、跨章矛盾与写作规则；可撤销且撤销保护后续手改；拒绝决定按来源版本记录避免反复提示；有界差异历史与提案存储。
6. **下游影响**：已应用计划 planVersion 仅实际变更时增一次、重建 handoffs、受影响且已有正文的章节标 preparationStale、不自动改已有正文；`activeHandoff` 校验当前交接定义；未应用计划写 pendingPlan 工作副本并标 partial，不把半成品分区当完成；`outlineEdits` 纳入备份白名单；重试保持 restart 不丢手写覆盖。
7. **范文参与**：独立 `book.references[]`；保存时选择 scope；保存并分析/仅保存；分析走同一 prep-update 分块管线；scope 本地强制（超出范围组直接拒收）；来源标「范文 · 篇名」；提案全部预览；与正文/手写冲突保留当前值；不写事实/交接/实际状态/写作规则。
8. **默认口径**：一键重读不设二次确认（按钮旁显示预计次数/计费与取消提示后直接开始）；范文勾选①–④时允许影响故事设定但必须预览确认、不自动应用；写作准备完成前开放正文编辑/补充。

## 后果

- 写作准备变化由作者正文驱动，手写内容不被静默覆盖；作者可撤销批量覆盖。
- 面板与弹窗使用真实令牌（冷灰画布、白/半透明卡、深墨、紫色主色、克制语义色）、共享组件与 ≥13px；1424 双列、760 单列堆叠，无横向溢出；焦点循环/Esc 逐层关闭/减少动态效果。
- 回归：`tests/prep-proposals.test.mjs`、`tests/reread-queue.test.mjs`、`tests/prep-ui-supplement.test.mjs`、`tests/formal-handoff.test.mjs`、`tests/formal-production.test.mjs`、`tests/e2e/supplement-prep-e2e.mjs`。

## 补充（2026-12-26 真实模型质量试跑修复）

真实内置线路（DeepSeek `deepseek-flash`）隔离试跑暴露并修复以下明确缺陷（证据见 `tests/artifacts/ai-reread-trial/REPORT.md`）：

1. **整批回滚**：明确提案自动应用引用同批推断待确认的新增人物时触发计划校验失败并整批回滚（0 条落库、面板不打开）→ 改为逐条自动应用前校验（只拦截新引入的计划错误），失败只退回该条待确认并说明原因；源计划已有错误不背锅。
2. **op 同义动词**：模型输出 `op:"modify"` 被静默丢弃（第 2 章 14 条全丢）→ 归一 modify/change/edit/revise/replace/append/patch→set、create/insert/new→add，提示词明确 op 取值。
3. **新增条目解析**：模型在 `op:add` 上附带 `field`、嵌套 `character`、人物附带 `group:"人物"` 时整条被丢弃→ 对象 value 按完整条目解析并归一上述写法；新增伏笔缺 `secret` 单条拒收并说明原因（提示词要求写「尚未揭示」）。
4. **同批引用与顺序**：新增事件追加到末尾触发章序/日序校验失败→按章序插入；outline 引用同批新增条目的临时 ID 因先于新增执行被误判越界→先应用新增条目（entry→thread/relation/event→technique）再应用字段更新；set 的 `targetId` 为临时 ID 时映射到稳定 ID。
5. **单条引用无法解析**：模型写错人物引用 ID 会中止整批→ 单条记拒收，同名歧义仍按原口径拒绝整批。
6. **同批同名新增**：跨章重复新增同名地点/组织会创建重复条目→ 只自动创建首条，后续转待确认并提示；引用重复条目的字段指向首条实体。
7. **观察提案**：extras:observation 在分块合并被误标 chunk-conflict→ 观察只进 observations 候选，不参与字段冲突合并；提示词要求写法观察只放 observations、reason 必填。

试跑结论：修复后真实模型 run9（32 条提案、0 拒收、20 自动应用、12 待确认、12 条写法观察；rules 前后一致；手写冲突二次确认覆盖后可撤销）达到可用标准；跨章语义重复（如「北坡灯塔」与「灯塔」）与跨章同字段重写产生的待确认仍交由作者裁定。

## 补充（2026-12-26 跨章异名同指）

同批同名新增与跨章异名同指的去重/别名合并已由 DEC-2026-12-26-entity-reconcile（PROD-PREP-009）规定：仅在准备新增条目且本地命中同组候选时调用模型分辨，明确同一自动合并加别名，推断/不确定进「疑似同一实体」确认卡；其余五组提案、手写冲突、批量覆盖撤销与写作规则口径不变。
