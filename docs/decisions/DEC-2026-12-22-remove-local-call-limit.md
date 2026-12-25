# DEC-2026-12-22-remove-local-call-limit 移除本地 AI 调用次数限制

- 编号：DEC-2026-12-22-remove-local-call-limit
- 日期：2026-12-22
- 状态：已确认 / 已全部实施（正式档已按 DEC-2026-12-25-remove-formal-call-limit 彻底移除，仅保留调用统计）
- 范围/例外：不改真实模型计费规则，只移除软件本地设置次数上限与「次数已用完」拦截；保留实际调用统计/说明。
- 影响规则：PROD-BUDGET-001（现行）
- 实现状态：迁移/AI 读书侧与正式档筹备、正文批次、追加续篇、导入章提取均已移除本地次数上限与拦截；仅保留 `usedCalls` / `callsUsed` 统计。旧数据中的 `callLimit` 打开时忽略并清理。
- 需同步项：无（后续正式档口径见 DEC-2026-12-25-remove-formal-call-limit）
- 取代关系：由 DEC-2026-12-25-remove-formal-call-limit 延续并完成到正式档全部批次
- 确认来源：用户 2026-12-22 决定移除本地 AI 调用次数限制，保留实际调用统计

## 决定

移除软件本地的 AI 调用次数限制（如 AI 读书 10/10 次、AI 生成次数上限、次数已用完拦截）；限制次数没有意义，保留实际调用统计/说明即可，不改真实模型计费规则。

## 后果

- 迁移侧已按决定执行。
- 正式档的 `callLimit` 触顶暂停拦截已全部移除，见 [DEC-2026-12-25-remove-formal-call-limit](DEC-2026-12-25-remove-formal-call-limit.md)；旧数据里的 `callLimit` 忽略并清理，只保留实际调用统计。
