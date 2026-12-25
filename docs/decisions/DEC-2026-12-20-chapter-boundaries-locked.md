# DEC-2026-12-20-chapter-boundaries-locked 章节数量/顺序/卷段锁定，改章数走追加续篇

- 编号：DEC-2026-12-20-chapter-boundaries-locked
- 日期：2026-12-20
- 状态：已实施
- 范围/例外：迁书旧书原文与分章索引只作只读来源；调整计划不自动重写历史正文。
- 影响规则：PROD-LOCK-001
- 实现状态：已落地（章节模型与追加续篇流程）
- 需同步项：产品基线、AGENTS 指针
- 取代关系：无
- 确认来源：用户 2026-12-20 修订版规划细节

## 决定

章节数量、顺序与卷/段边界在建项或计划确认后锁定；要改章数走「追加续篇」。章纲与正文共用章节实体，关联用稳定 ID，不用展示顺序标识章节。

## 后果

- 调整计划不自动重写历史正文；迁书旧书原文只读。
- 回归：`tests/formal-append.test.mjs`、`tests/e2e/formal-append-e2e.mjs`、`tests/preparation-edit.test.mjs`。
