# 筹备后台继续与产出横向阅读区

## 改了什么

- 筹备运行中可切到同作品内的正文、模型线路、故事资料、大纲、伏笔与左栏各分组；离开筹备页不中断批次，阶段推进时只在「筹备进度」组整页刷新，其他分组与页面只局部更新任务入口/任务面板、计时与「产出与发布」阅读区（替换内容卡并保持选中标签、焦点与主滚动位置）。批次结束不再强制跳回筹备页；回首页、切换作品与运行中改作品/资料/伏笔/章纲仍要求先暂停。
- 左栏保留顺序与 data-value，把「筹备」改名「筹备进度」、「筹备产出」改名「产出与发布」；正式档未放行时「故事资料」只把可手填的故事设定算缺失，伏笔与章纲显示「筹备放行后生成」且不标红点。
- 「发布并放行 / 前往正文」主按钮移入「产出与发布」卡底部，单一入口；「筹备进度」卡只保留启动、暂停、继续、重试、重建等过程控制。
- 「产出与发布」用 6 个横向标签替代原纵向折叠清单，顺序与真实批次一致：故事骨架、人物关系与世界规则、时间线与伏笔、分卷、叙事段、章纲与短简报。已完成批次保存后立即可只读阅读；进行中标签展示阶段步骤、本批计时、调用数与叙事段/章纲的已保存部分；失败/暂停显示原因并复用重试/继续；收尾整套校验阻塞（stop.kind 为空）时给出明确提示与「按当前资料重建候选」入口；候选与已发布计划用来源徽标区分，发布后统一读取正式计划。

## 代码位置

- 页面与状态：`src/workspace/workbench.js`（局部刷新、不强制跳页、内容标签选中态）、`src/workspace/capability-policy.js`（放行 navigate / prep-group / prep-result-tab）。
- 筹备视图：`src/project/formal-view.js`（横向标签、运行过程、失败/暂停动作、发布按钮归位）、`src/project/formal-results.js`（按批次 kind 只读渲染六类内容与候选/已发布来源）、`src/project/formal-production.js`（批次视图接受当前请求批次）、`src/project/project-view.js`（左栏命名与正式档缺失口径）、`src/workspace/styles.css`（横向标签与阅读区样式）。

## 验证

- 单测：`npm test`（478 项通过），新增/更新 `tests/formal-preparation-reader.test.mjs`、`tests/project-view.test.mjs`、`tests/capability-policy.test.mjs`。
- 桌面 E2E（桩，隔离目录，串行）：
  - `formal-chain-e2e.mjs`：新增「筹备运行中可切页阅读与后台继续」并更新放行、失败标签断言。
  - `formal-production-e2e.mjs`、`task-center-e2e.mjs`、`dialogs-e2e.mjs`、`formal-writing-e2e.mjs`、`formal-repair-e2e.mjs`、`formal-append-e2e.mjs` 随发布入口与结果读取位置更新。
- 截图：`.tmp/prep-reader-evidence/` 下保留 1424×921 改前（HEAD 临时副本）与改后真机截图；改后覆盖产出页待放行、运行中 AI 过程与部分叙事段、运行中阅读已完成故事骨架、失败暂停态、已发布态与改名后的左栏。
