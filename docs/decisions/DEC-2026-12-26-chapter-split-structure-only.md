# DEC-2026-12-26-chapter-split-structure-only 章节识别只依据正文结构，不把计划总章数传给模型或凑章

- 编号：DEC-2026-12-26-chapter-split-structure-only
- 日期：2026-12-26
- 状态：已实施
- 范围/例外：新建作品第 2 步「已有正文（正文续写）」的 AI 章节切分（含 >130 KiB 分块路径）、切分结果展示与导入校验；计划章数仍用于「正文续写需在计划内留至少 1 章可续写 / 超出计划总章数」的既有导入校验（PROD-PREP-006 等），不用于识别切分。
- 影响规则：PROD-INTAKE-001（修订）、PROD-INTAKE-004（修订）；关联 PROD-WRITING-004
- 实现状态：`src/project/material.js`（`chapterSplitInput` 与 `chapterSplitChunkPlan` 的输入移除 `targetCount/free`；`validateChapterSplit` 允许无明确章标题时整段作为单章，不再强制 `segments≥2`）、`src/model-access/service.mjs`（`material-chapter-split` 提示词与分块系统说明删除计划章数字段，明确章节数量仅由原文结构决定、禁止按章数均分/凑数）、`src/workspace/workbench.js`（发起切分只传 `instruction`）、`src/project/material-intake-view.js`（单章无标题提示为「正文按完整一章处理，请核对」；真实单章按 1 章展示，不出现「已写满计划总章数」误导警告）。
- 需同步项：docs/product-baseline.md PROD-INTAKE-001/004。
- 取代关系：无（修正 1 MiB 实施中残留的计划章数入模与强制拆章校验缺陷）。

## 根因

1. 切分请求输入直接携带了 `targetCount` 与 `free`（`chapterSplitInput` / `chapterSplitChunkPlan`），提示词还写明「targetCount/free 是第 1 步计划信息」，模型会把计划总章数当作目标去均分/凑章。
2. `material-chapter-split` 规则 5 强制「没有明确章标题时不能只输出整段一章」，并要求无标题时按版式或内容切分成多章；`validateChapterSplit` 也拒绝 `splitSource!=='headings' && nonEmpty>1 && segments<2`，导致单章正文被强行拆成 20 章（每章一两百字）。
3. 20 章计划 + 被切成 20 章正好触发「已写满计划总章数」校验，阻断下一步。

## 决定

1. 章节识别只依据原文自身结构：明确章标题、分隔线/连续空行等版式特征、可确认的章节级内容转折；**不传计划总章数、不按计划章数均分或凑章**。全文为一章连续正文时必须保留为 1 章（无标题单章允许整段一章）。
2. 切分结果如实展示：识别到 1 章 / 计划 20 章，可从第 2 章续写；不出现「已写满计划总章数」这类由误切产生的误导警告。真正写满（实际导入章数 = 计划章数且无剩余）或超出计划章数时，仍按既有规则提示由作者调整计划/排除章节/改用范本参考。
3. 分块切分（>130 KiB）同样移除计划章数入模；跨块只按核心范围与全文重算校验，不按计划章数补章。

## 后果

- 20 章计划 + 单章 ~3000 字正文 → 识别 1 章，不出现写满警告；20 章计划 + 真正 3 章正文 → 识别 3 章；21 章正文 → 仍提示超出计划总章数。
- 回归：`tests/material.test.mjs`（切分请求不含 targetCount/free、无标题单章可校验、单章不提示写满、超计划仍提示）、`tests/material-chunk.test.mjs`（单块与分块输入均不携带计划章数）、`tests/e2e/material-split-plan-e2e.mjs`（用旧故障桩验证 20 章计划下单章→1 章、3 章→3 章、21 章→超出提示）、`tests/e2e/manuscript-intake-e2e.mjs`、`tests/e2e/material-opening-e2e.mjs`。
