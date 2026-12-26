# DEC-2026-12-26-prep-expanded-layout 写作准备展开态弹性三栏、精简缩略区与表单舒适度

- 编号：DEC-2026-12-26-prep-expanded-layout
- 日期：2026-12-26
- 状态：已实施
- 范围/例外：只改写作准备展开态布局、样式、相关文案、窄屏目录折叠与受影响测试；不改字段、六组结构、数据口径、保存/校验逻辑，不改正文模式列宽（192/200/1fr）。
- 影响规则：PROD-PREP-010；关联 PROD-PREP-001、PROD-PREP-004、PROD-PREP-005、UI-FONT-001、PROD-COPY-001
- 实现状态：`src/workspace/ui/pages/workbench.css`（新增 `--wb-thumb-w`，展开态 `.wb-stage` 为 `minmax(0,1fr) var(--wb-axis-w) var(--wb-thumb-w)`；四档断点；`.wb-thumb-card` 卡片/底部条同一节点重排；表单舒适度与 `field-sizing`；暖色清理与真实令牌映射）、`src/project/workbench-view.js`（新缩略卡/底部条、移除 `.wb-back`/摘要/空状态句/底部说明/保存栏副说明、头部与组内文案去重、目录折叠按钮）、`src/workspace/workbench.js`（`wb-axis-fold` 切换 `is-expanded` 与 `aria-expanded`）
- 需同步项：产品基线 PROD-PREP-001 表述与新增 PROD-PREP-010；设计规范「写作准备展开态」；规则 JSON 与逐条复核；`tests/e2e/writing-workbench-e2e.mjs`、`tests/e2e/formal-chain-start-e2e.mjs`、`tests/e2e/body-paper-e2e.mjs`、`tests/writing-workbench.test.mjs`
- 取代关系：细化 PROD-PREP-001 中「正文退为缩略或隐藏」的展开态布局；不取代双区工作台与六组结构
- 确认来源：用户 2026-12-26 确认按 `tests/artifacts/prep-expanded-layout-design/` 方案 A 实施

## 决定

1. **三栏宽度（写作准备展开态 `data-wb-mode="prep"`）**：写作准备改为弹性主区，正文缩略为有上限窄栏。≥1280 为写作准备 1fr（1424 → 984，视口 − 440）/ 目录 184 / 缩略 208；1000–1279 为 808 / 172 / 180（1200 实测，视口 − 392）；620–999 为两栏（760 → 584 / 152）+ 52px 高底部条横跨两栏；<620 为真正单列，目录折叠为顶部 44px 可展开条。正文模式列宽与窄屏递减保持现状（192/200/1fr）。
2. **右侧缩略区重做**：只保留「正文」眉题 + 淡紫 chip「写作准备中」、章号 + 章名、已保存字数/目标字数、状态 chip（复用 `wb.status`）、4px 进度条（只表达已保存字数/目标字数，`goal <= 0` 隐藏，用原生 `<progress>` 避免内联样式受 CSP 拦截，提供 `role="progressbar"`、`aria-valuenow` 与 `aria-label`）与整行 38px 紫色主按钮「回到正文」。移除 3 行摘要/「这一章还没有正文。」空状态句、底部「正在查看写作准备 · 点『回到正文』继续编辑。」与准备头部重复的「‹ 回到正文」。620–999 同一节点重排为 52px 底部条；<620 允许两行并优先隐藏模式 chip。DOM 顺序为写作准备 → 目录 → 缩略/底部条，保留 `inert`/`aria-hidden` 与书签 44px、`aria-current="location"`。
3. **表单舒适度**：长字段保持单列全宽（1424 可用宽约 842；含边框/滚动条实测内容宽 828），本章剧情 `min-height:136px`，其他长字段 `min-height:92px`，16px 字号、行高 1.7、内边距 11px 13px；`@supports (field-sizing: content)` 渐进增高并 `max-height:340px; overflow:auto`，保留 `resize: vertical`；短字段仍两列。保存栏固定在写作准备面板底部，只留一行「已保存 · 生成时读取」+「保存修改」；头部说明精简为「只列直接参与正文生成的资料。」；组内 meta 精简为「故事日 · 目标字数」。
4. **令牌与可访问性**：展开态颜色全部映射到 `tokens.css` 真实值（画布 `#eeecec`、深墨 `#262a3b`、muted `#565e70`、紫主色 `#50428b/#412f7e`、淡紫 `#eadffb`、白/半透明卡、语义色），清理 `workbench.css` 旧暖色/米棕硬编码；搜索框占位文字改 `--muted`（≥4.5:1）；保留 `:focus-visible` 焦点环与输入框聚焦光晕；可见文字 ≥13px；1424/1200/760/360 无横向溢出；保留 `prefers-reduced-motion`。
5. **验证**：`tests/writing-workbench.test.mjs` 布局契约、`tests/e2e/writing-workbench-e2e.mjs`（1424/1200/760/360 几何、缩略区内容、底部条、目录折叠、旧暖色/字数/进度条断言）、`tests/e2e/formal-chain-start-e2e.mjs`、`tests/e2e/body-paper-e2e.mjs`；截图在 `tests/artifacts/prep-expanded-layout-impl/`。
