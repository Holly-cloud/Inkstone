# DEC-2026-12-23-writing-prep-dual-zone 写作准备页双区工作台：6 组资料与可移动中轴

- 编号：DEC-2026-12-23-writing-prep-dual-zone
- 日期：2026-12-23
- 状态：已实施
- 范围/例外：写作准备与正文同屏；「土壤/农作物」等讨论比喻不得写进产品界面或用户可见文案，统一用「写作准备」「正文」「批阅修改」「旧书参考」。
- 影响规则：PROD-PREP-001、PROD-PREP-002、PROD-PREP-003
- 实现状态：`src/project/writing-workbench.js`、`src/workspace/ui/pages/workbench.css`、`src/project/workbench-view.js`（旧书参考归档抽屉）已落地
- 需同步项：产品基线、设计规范、AGENTS
- 取代关系：取代早期单列/四步写作准备布局与「土壤×作物」预览命名
- 确认来源：用户 2026-12-23 选定方案 A「双区工作台」；此前已确认筹备生成完自动应用、6 组资料与可移动中轴

## 决定

核心界面只显示直接参与正文生成的 6 组写作资料（本章怎么写、作品与世界、人物与关系、伏笔与承接、写作规则、补充参考）并允许随时编辑；章节目录为可移动中轴，正文模式准备区收成窄摘要、正文最大，写作准备模式中轴右移、准备区展开疏朗编辑；迁书完成后旧书参考收进归档抽屉，不占主布局。

## 后果

- 筹备内容生成完成即自动应用；只有 AI 正在生成/改写时锁定，暂停批次期间仍可编辑（保存后旧批次失效）。
- 回归：`tests/writing-workbench.test.mjs`、`tests/preparation-edit.test.mjs`、`tests/e2e/writing-workbench-e2e.mjs`。
