# DEC-2026-12-25-prose-check-one-rework 文笔质控扫出问题自动返工一次，返工后无论结果都应用

- 编号：DEC-2026-12-25-prose-check-one-rework
- 日期：2026-12-25
- 状态：已实施
- 范围/例外：正式档与自由写作等所有 AI 章节正文生成路径；文笔质控 hard/ack 触发最多一次自动返工。`density` 只提示/统计不触发返工；空正文、格式损坏、占位、原创性硬重合、迁书检查与保存失败等基础有效性校验保留；模型服务商真实调用失败沿用现有失败机制。不改旧方案归档原文。
- 影响规则：PROD-PROSE-001
- 实现状态：`formal-writing-queue.js`（正式档批次）与 `workbench.js`（自由写作）在基础校验通过后运行 `checkChapter`；存在 hard/ack 且未返工时调用一次 `formal-prose-repair`（`proseRepairInput` / `applyProseRepair`），返工后无论是否仍有 hard/ack 都应用为最新正文并保留旧稿；`density` 不触发返工；无 hard/ack 不调用返工。`chapter.proseCheck` 记录结果与 `reworked` 标记，界面以「文笔质控提示」展示，不设确认/审阅门槛。
- 需同步项：产品基线 PROD-PROSE-001、`docs/文笔质控对接方案.md`、`docs/rules/PROD-PROSE-001.json`、单测与 E2E
- 取代关系：取代 PROD-PROSE-001 待裁定冲突与 2026-12-12「全部只提示、不阻断」旧方案（历史原文保留在 `docs/archive/文笔质控对接方案.md`）
- 确认来源：用户原话「我选这个 扫出问题后允许打回返工，但只允许打回一次，返工后无论结果都要应用」

## 决定

AI 写完一章后运行文笔质控：扫出 `hard`（必须改）或 `ack`（需说明）时，自动把问题作为反馈交给模型定向返工一次；返工结果无论是否仍有 hard/ack 问题都直接应用为最新正文（旧稿进入版本历史，可查看旧稿），不再因文笔质控阻断自动应用，也不循环返工。`density`（可以不改）只作密度提示与统计，不触发返工；没有 hard/ack 时不调用返工。

## 失败处理

- 返工请求本身返回空或结构损坏（`incomplete` / `syntax` / `structure` 或无法得到可用段落）：保留有效首稿继续应用，不循环重试。
- 返工结果若破坏基础有效性校验（空、占位、泄密、迁书硬项、原创性硬项）：保留有效首稿应用。
- 真实模型调用失败（限流、鉴权、线路拒绝、超时/取消等）：沿用现有暂停/失败机制，旧正文保持不变，不自动循环。
- 保存失败保护保留。

## 后果

- 文笔质控结果记录在章节 `proseCheck`（含 `revision` / `findings` / `reworked`），界面以「文笔质控提示 N 条 · 正文已应用，可参考修改（已自动返工 1 次）」展示，不阻断应用、不需要确认或审阅。
- 正式档与自由写作共用同一套 `proseRepairInput` / `applyProseRepair` 定向返工机制；自由写作返工只针对本次新生成文本，不重扫旧正文。
- 回归：`tests/prose-check.test.mjs`、`tests/formal-writing-queue.test.mjs`、`tests/e2e/formal-repair-e2e.mjs`、`tests/e2e/free-writing-e2e.mjs`。
