# DEC-2026-12-24-body-always-editable 正文始终直接可编辑，改稿入口定名「和 AI 改稿 / 结束改稿」

- 编号：DEC-2026-12-24-body-always-editable
- 日期：2026-12-24
- 状态：已实施（含「和 AI 改稿」入口与过渡动效）
- 范围/例外：正文区必须始终可直接输入/删除/修改；「和 AI 改稿」只作为与 AI 沟通改稿的入口，不是开启手动编辑的开关。
- 影响规则：PROD-WRITING-002
- 实现状态：`src/project/workbench-view.js`、`src/manuscript/manuscript-view.js`、`src/review/review-view.js`、`src/workspace/ui/patterns/review-mode.css`、`src/manuscript/review-wave.js` 与 E2E 已按新口径落地（含「和 AI 改稿」按钮层级、纸外常驻提示、入场/退场反光与改稿模式共用可编辑纸面）
- 需同步项：AGENTS、README、设计规范；清除旧「待作者审阅/通过审阅/微调/退回」提示与拦截并兼容旧数据
- 取代关系：取代旧「正文阅读态只读、需点手动微调才出现 textarea」及「我要修改」按钮命名
- 确认来源：用户约束（正文区必须像 Word 一样随时可直接编辑；按钮定名「和 AI 改稿/结束改稿」）

## 决定

正文编辑区始终可直接点击、删除、打字，不需要先进入「手动微调」或点任何开关；已完成/有候选/需重读等状态都不能把正文变成只读或拦住继续生成。正文区顶部「和 AI 改稿」开启批注改稿模式后变为「结束改稿」，结束回到直接编辑。

## 后果

- 旧「待作者审阅/通过审阅/微调/退回」提示与拦截清除，旧数据兼容迁移。
- 纸面只留正文文字；改稿模式的常驻提示语与动效以代码为准。
- 回归：`tests/e2e/body-always-editable-e2e.mjs`、`tests/e2e/body-paper-e2e.mjs`、`tests/e2e/body-ai-revise-e2e.mjs`、`tests/workspace-layout.test.mjs`。
