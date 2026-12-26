# DEC-2026-12-26-writing-rules-author-only 写作规则由作者主动设定，AI 重读不写入

- 编号：DEC-2026-12-26-writing-rules-author-only
- 日期：2026-12-26
- 状态：已实施
- 范围/例外：AI 重读（含范文分析）与写作规则的边界；作者手动编辑规则与既有助手显式确认写入保持不变。
- 影响规则：PROD-PREP-007；关联 PROD-PREP-006、PROD-PREP-008、PROD-PREP-005
- 实现状态：`src/project/prep-proposals.js`（拒收 rules 组/嵌套规则字段；写法观察候选只存 `book.prepObservations[]`，AI 重读自动应用的技法卡候选同样固定 `draft + enabled:false`；真实模型回包把观察重复放进 extras:observation 时也只落观察候选，不参与字段冲突合并）、`src/writing-rules/rules-editor.js`（`rule-prefill` 只打开编辑态预填、不自动补全、不直接保存，取消零写入，保存提示启用）、`src/project/prep-update-view.js`（观察候选卡「存为技法卡草稿 / 填入写作规则… / 忽略」）、`src/model-access/service.mjs`（prep-update 提示词禁止输出写作规则）。
- 需同步项：产品基线 PROD-PREP-007；规则 JSON
- 取代关系：取代把写作规则纳入 AI 重读六组自动更新的早期设计
- 确认来源：用户 2026-12-26 约束——写作规则是作者主动偏好而非正文可验证事实，不纳入 AI 重读自动提取/更新范围；AI 最多在作者主动要求时给带原文依据的写法观察候选，不自动写成规则。

## 决定

1. AI 重读（作者正文与范文来源）不生成、修改、启停或删除 `book.rules`，不提供 `rules` 组提案；本地校验遇到 `group:'rules'`、嵌套 rules/风格指令字段直接拒收；重读前后 `JSON.stringify(book.rules)` 必须完全一致。
2. 写法/手法只进入 ⑥ 补充参考的写法观察候选或技法卡草稿（`status:'draft', enabled:false`），带原文 quote、来源版本与理由；原文变化后观察失效；不自动升格、不覆盖已编辑卡、不自动进入生成输入。
3. 写作规则编辑器仍是 `book.rules` 唯一写入入口；「填入写作规则」只打开规则编辑器编辑态预填，不触发自动补全、不直接保存；取消零写入，保存时明确提示并启用该规则。

## 后果

- 单章正文样本不会把偶然写法固化成全书规则；作者保留对写作规则的完全控制。
- 回归：`tests/prep-proposals.test.mjs`、`tests/rules-model.test.mjs`、`tests/prep-ui-supplement.test.mjs`、`tests/e2e/supplement-prep-e2e.mjs`、`tests/e2e/rules-e2e.mjs`。
