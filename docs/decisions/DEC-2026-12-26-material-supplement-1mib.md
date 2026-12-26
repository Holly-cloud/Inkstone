# DEC-2026-12-26-material-supplement-1mib 1 MiB 素材容量、分块 AI 切分与补充正文/范文

- 编号：DEC-2026-12-26-material-supplement-1mib
- 日期：2026-12-26
- 状态：已实施
- 范围/例外：新建作品素材（正文续写/范本参考/大纲/剧本）、后续补充正文与补充范文、AI 章节切分、首版长正文续写；不含新建第 2 步范本参考的直接保存流程（保持 PROD-INTAKE-002 新建口径，后续补充见 PROD-PREP-008）。
- 影响规则：PROD-INTAKE-003、PROD-INTAKE-004、PROD-WRITING-004、PROD-PREP-008；修订 PROD-INTAKE-002、PROD-PREP-005、PROD-WRITING-003、PROD-LOCK-001
- 实现状态：`src/project/material.js`（1 MiB=1,048,576 字节、双校验不截断、>500 段显式拒绝、排除段区间修复、分块切分计划与合并全文校验）、`src/project/material-intake-view.js`（1 MiB 文案、长正文提示、原文预览分页）、`src/project/material-context.js`（>64 KiB 至 1 MiB 长正文续写节选/可选摘要与 coverage；≤64 KiB 完整历史不回归）、`src/project/references.js`、`src/project/supplement.js`、`src/project/prep-update-view.js`（补充材料弹窗与范围选择）、`src/workspace/workbench.js`（1 MiB 入口校验、分块切分进度/取消、防抖统计与预览分页、补充正文/范文弹窗与 06 作品素材入口、准备完成前正文可编辑）、`src/project/workbench-view.js`、`src/manuscript/manuscript-view.js`（章节操作补充正文入口）、`src/workspace/capability-policy.js`（编辑资格与生成资格解耦）、`src/project-transfer/backup.js`（1 MiB 素材与 references 等新字段白名单）。
- 需同步项：产品基线 PROD-INTAKE-003/004、PROD-WRITING-004、PROD-PREP-008，修订 PROD-INTAKE-002 等；设计规范；规则 JSON
- 取代关系：取代旧 256 KiB 素材上限、单块切分遇长文直接报错、正文续写 >64 KiB 即拒绝、新建作品第 2 步范本参考与后续补充范文混用同一口径
- 确认来源：用户 2026-12-26 拍板——1 MiB=1,048,576 字节；首版包含 1 MiB 正文续写（>64 KiB 长正文续写模式）；补充正文/范文入口与保存范围；新建第 2 步范本参考保持直接保存。

## 决定

1. **容量与校验**：素材/补充正文/补充范文单份上限 1 MiB=1,048,576 字节；文件原始字节预检 + 解码规范化后 UTF-8 字节校验，超限显示实际字节并拒绝，不截断；清理全部「256 KiB」硬编码与文案；输入统计防抖，切分原文预览按 200 行分页，撤销只保存边界变更记录不深拷贝全文。
2. **AI 切分**：单块请求 JSON ≤130 KiB；超限按行分块（全局行号、核心/窗口重叠、超长单行分片不制造章节边界、允许空块、前言全局计算）；合并后调用 `validateChapterSplit` 按全文重算；500 段上限显式拒绝不静默 slice；修复排除中间章后正文并入前章的既有缺陷。
3. **首版长正文续写**：有效正文 ≤64 KiB 保持完整历史路径；>64 KiB 至 1 MiB 采用长正文续写模式：计划前按批次预算发送带出处节选或可选临时摘要并明示不是全文与覆盖范围；计划应用后逐章（长章分块）完整重读再放行续写；基础输入超 184 KiB 预检失败。
4. **补充正文**：入口在写作准备 06 作品素材卡与正文模式纸外章节操作（不放纸面）；支持导入 TXT/弹窗粘贴/正文纸面直接粘贴；映射追加已有章末尾、填入空白计划章、自由写作新建章；正式档满章引导追加续篇不隐式增章；重复默认跳过、高相似/同名不同内容先预览、多章一次提交失败整体回滚；不把补章标为 `imported.locked`；作品素材原文不追加正文；保存后不自动重读，由全局 AI 重读扫描。
5. **补充范文**：独立 `book.references[]`，每份 ≤1 MiB、建议最多 20 份/合计 ≤8 MiB；保存弹窗选择影响范围：默认仅 ⑥ 补充参考，可选 ①–④、⑥，⑤ 写作规则置灰不可选且永不写入；主按钮「保存并分析」、次按钮「仅保存」；保存本身不切章、可离线；分析走同一 prep-update 管线且 scope 本地强制。
6. **默认口径（未单独拍板项）**：范文勾选 ①–④ 时允许影响故事设定，但全部提案必须预览逐条确认、不自动应用、来源标范文、优先级低于正文与手写；写作准备完成前开放正文编辑/补充（生成资格不变）；长正文计划后全文核对矛盾允许先修计划再放行。

## 后果

- 旧作品无新字段保持旧指纹与旧行为；旧 256 KiB 素材与新 1 MiB 素材都能打开；>256 KiB 新备份需新版本恢复。
- 回归：`tests/material.test.mjs`、`tests/material-chunk.test.mjs`、`tests/supplement-references.test.mjs`、`tests/prep-ui-supplement.test.mjs`、`tests/e2e/supplement-prep-e2e.mjs`、`tests/e2e/manuscript-intake-e2e.mjs`、`tests/e2e/material-opening-e2e.mjs`。
