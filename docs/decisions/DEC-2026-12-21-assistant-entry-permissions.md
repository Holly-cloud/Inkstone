# DEC-2026-12-21-assistant-entry-permissions 全局助手常态入口与权限分层

- 编号：DEC-2026-12-21-assistant-entry-permissions
- 日期：2026-12-21（现行规则整理登记）
- 状态：已实施
- 范围/例外：全局助手在三栏界面 AI 控制区提供常态入口；专项模型工具隐藏，仅经助手建议分派。
- 影响规则：PROD-ASSISTANT-001
- 实现状态：悬浮球常态入口、会话记忆、只读多步与写后停下确认已落地（`src/assistant/agent-loop.js`、`src/workspace/capability-policy.js`）
- 需同步项：README（去掉「保持隐藏」）；产品基线
- 取代关系：取代旧「全局助手保持隐藏」口径
- 确认来源：现行 AGENTS 规则与测试（`tests/e2e/desktop-smoke.mjs` 默认显示悬浮球）

## 决定

全局助手默认可见并提供常态入口；操作分 read（直接执行）、write（展示操作与影响范围经作者确认后执行）、destructive（不向模型开放，仅限人工操作）三层。

## 后果

- README 与文档不再声称助手隐藏。
- 回归：`tests/capability-policy.test.mjs`、`tests/assistant-loop.test.mjs`、`tests/e2e/desktop-smoke.mjs`、`tests/e2e/assistant-e2e.mjs`。
