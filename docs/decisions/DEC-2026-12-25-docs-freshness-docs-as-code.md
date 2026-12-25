# DEC-2026-12-25-docs-freshness-docs-as-code 文档保鲜采用轻量 Docs-as-Code

- 编号：DEC-2026-12-25-docs-freshness-docs-as-code
- 日期：2026-12-25
- 状态：已实施
- 范围/例外：唯一权威入口 + 稳定规则编号 + 每规则 JSON 元数据 + 零依赖检查器（`tools/docs/check.mjs`）；不引入 Spec Kit/Vale/markdownlint/Husky/Storybook 或新依赖。
- 影响规则：文档保鲜机制本身（覆盖全部规则元数据）
- 实现状态：已落地（`tools/docs/check.mjs`、`tests/documentation.test.mjs`、`docs/README.md`、`docs/product-baseline.md`、`docs/design-system.md`、`docs/decisions/`、`docs/rules/`、`package.json` 的 4 个 docs 脚本）
- 需同步项：新决定必须回写仓库（决定文件 + 规则编号 + JSON）；`npm test` 只拦确定性错误，`npm run docs:strict` 管高风险待复核/冲突
- 取代关系：无
- 确认来源：用户 2026-12-25 同意按「文档与规则保鲜方案」方案 B 执行

## 决定

采用方案 B「轻量 Docs-as-Code」：每类事实只有一个权威入口；产品行为有稳定规则编号；规则 ↔ 文件映射与显式复核记录在 `docs/rules/<ID>.json`；检查器零依赖并接入 `npm test`（非严格只拦确定性错误）；用户确认的产品决定须回写仓库，没有仓库落点视为交接未完成。

## 后果

- 过期文档移入 `docs/archive/` 加归档头，不删除；`docs/history/` 仅作历史。
- 冲突项保留 `status: conflict`，由用户裁定后更新决定/规则/实现。
- 验证：`node tools/docs/check.mjs check`、`npm test`；验收时跑 `npm run docs:strict`（未裁定高风险冲突会返回非 0）。
