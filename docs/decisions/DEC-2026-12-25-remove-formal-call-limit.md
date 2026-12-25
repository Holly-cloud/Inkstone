# DEC-2026-12-25-remove-formal-call-limit 正式档本地调用次数上限彻底移除，只保留调用统计

- 编号：DEC-2026-12-25-remove-formal-call-limit
- 日期：2026-12-25
- 状态：已实施
- 范围/例外：延续 DEC-2026-12-22-remove-local-call-limit 到正式档全部批次（筹备、追加续篇、正文批次、已导入章提取等）；不改模型服务商的真实计费与限额。迁移/AI 读书侧此前已移除，保持现状。
- 影响规则：PROD-BUDGET-001
- 实现状态：正式档不再创建 `callLimit`（`formalProject` / `migrationProject`）；`rangeBudget` 与新批次不再设置上限；`runFormalWriting` 移除 `usedCalls >= callLimit`、`chapterUsed >= perChapterLimit` 阻塞与「额度用完」文案；工作台、主进程校验、权限策略、任务视图只保留调用次数统计；`migrateLegacyWritingBatch` 与备份归一化忽略并清理旧 `callLimit`，旧数据不阻塞。基础校验与真实调用失败处理保留。
- 需同步项：产品基线 PROD-BUDGET-001、`docs/rules/PROD-BUDGET-001.json`、原 DEC-2026-12-22 状态与引用、相关单测与 E2E
- 取代关系：延续并完成 DEC-2026-12-22-remove-local-call-limit；取代 PROD-BUDGET-001 待裁定冲突
- 确认来源：用户 2026-12-25 选择「彻底拆掉，只保留调用次数统计」

## 决定

彻底移除正式档（筹备、追加续篇、正文批次、已导入章提取等）仍在使用的本地调用次数上限与触顶暂停/额度拦截：不再设置 `callLimit`，不因本地调用次数暂停或阻止继续生成，界面不显示「全作上限 N 次」「触顶暂停」「调用额度已用完」等。保留实际调用次数统计与进度展示（`usedCalls` / `callsUsed`），不改模型服务商的真实计费与限额。

## 后果

- 新正式档、迁书计划与新批次不写 `callLimit`；旧作品和旧备份中的 `callLimit` 字段忽略并清理，不阻塞继续生成。
- 历史暂停在旧「调用上限」上的批次在打开时清理旧额度文案与阻塞，可直接继续。
- 回归：`tests/formal-writing-queue.test.mjs`、`tests/capability-policy.test.mjs`、`tests/e2e/formal-chain-pause-limit-e2e.mjs`、`tests/e2e/formal-production-e2e.mjs`。
