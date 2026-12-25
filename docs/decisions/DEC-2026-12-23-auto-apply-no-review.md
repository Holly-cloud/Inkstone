# DEC-2026-12-23-auto-apply-no-review 正式档正文生成即自动应用，取消待审稿审批

- 编号：DEC-2026-12-23-auto-apply-no-review
- 日期：2026-12-23
- 状态：已实施
- 范围/例外：正式档（迁书、规划写作）正文生成；校验不通过按失败处理并保留旧正文；旧稿可在「查看旧稿」/版本历史查看。
- 影响规则：PROD-WRITING-001
- 实现状态：已落地（`src/project/formal-writing.js` 的 `applyFormalDraft` / `formalDraftProblem`；旧 `pendingDraft` 打开时兼容迁移）
- 需同步项：AGENTS.md、README、产品基线；旧审批流程文档已归档到 `docs/archive/`
- 取代关系：取 2026-12-20「正式档正文生成后先入待审稿、通过审阅才写正本」决定
- 确认来源：用户 2026-12-23 明确决定生成完直接应用为最新版本，不要待审阅

## 决定

取消正文生成后的待审稿与人工通过审阅/退回重写/微调待审稿/收口本批等审批环节；用户点生成后，结果通过校验即自动应用为最新正文，旧稿进版本历史，事实与角色状态自动提取；相关界面、状态、死代码、样式和过期测试清理干净。

## 后果

- 界面不设「定稿本章 / 重开本章 / 待作者审阅」等概念；正文始终可直接编辑（见 `DEC-2026-12-24-body-always-editable`）。
- AI 辅助审阅仍只给建议，不改稿、不决定是否应用。
- 回归：`tests/formal-auto-apply.test.mjs`、`tests/e2e/formal-auto-apply-e2e.mjs`。
