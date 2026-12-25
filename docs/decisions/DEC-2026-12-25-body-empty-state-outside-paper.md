# DEC-2026-12-25-body-empty-state-outside-paper 正文未生成空状态移至纸外，纸面只留正文

- 编号：DEC-2026-12-25-body-empty-state-outside-paper
- 日期：2026-12-25
- 状态：已实施
- 范围/例外：正文区未生成/写作准备未完成时的空状态与纸面纯净；正常已生成正文、导入保护、需重读、改稿模式沿用既有纸面。
- 影响规则：PROD-WRITING-003
- 实现状态：`src/manuscript/manuscript-view.js`（锁定空状态改为纸外工作区空状态卡片，移除旧 `<h1>正文</h1><h2>章节标题</h2>` 模板与纸内按钮，入口改为切到写作准备模式）、`src/workspace/ui/pages/workbench.css`（空状态居中与留白）、`src/workspace/ui/pages/manuscript.css`（移除被更高优先级覆盖的旧 `.prep-locked` 内边距与旧 `.locked-manuscript` 分栏规则）
- 需同步项：产品基线 PROD-WRITING-003、设计规范、`docs/rules/PROD-WRITING-003.json`
- 取代关系：无（修复回既定「纸面只留正文」口径并澄清未生成空状态）
- 确认来源：用户 2026-12-25 截图反馈——「正文编辑区有标题而且错位」「正文编辑区以正文编辑为主导，不要把按钮、标题往那里放」「优先检查出现错位的原因」。

## 根因

正式档写作准备未完成/更新中时 `bodyLocked` 走旧版 `lockedManuscript` 模板：它没有 `.paper-workspace` / `.paper` 结构，直接在白色面板里渲染 `<h1>正文</h1>`、`<h2>章节标题</h2>`、提示与按钮；同时 `.prep-locked { padding: 24px }` 被正文面板样式 `.wb .wb-body-editor .editor-pane { padding: 0 }`（更高优先级）覆盖，导致标题贴边；`h1/h2` 没有作用域样式，按浏览器默认大字号显示。顶部正文头已显示「正文」与章节标题，因此纸面区域重复出现大标题并可错位。

## 决定

1. 未生成且写作准备未完成/更新中时，不渲染只有标题/按钮的纸面；空状态提示与「前往写作准备」入口放在纸外正文工作区，使用统一内边距与居中留白。
2. 正文纸面内只出现正文文字，不出现章号/标题、工具条、按钮、提示、统计或页脚；章节标题只在顶部出现一次，不重复、不贴边。
3. 空状态「前往写作准备」入口切到写作准备模式（准备区顶部主按钮可直接开始生成），不打开旧进度抽屉。
4. 已生成、导入保护、需重读、改稿模式共用同一套可编辑纸面，不受此次修复影响。

## 后果

- 未生成章节的正文区不再是带大标题与按钮的怪纸，空状态清晰、居中且可直达写作准备。
- 回归：`tests/manual-prep-edit.test.mjs`、`tests/workspace-layout.test.mjs`、`tests/e2e/body-paper-e2e.mjs`、`tests/e2e/body-always-editable-e2e.mjs`、`tests/e2e/body-empty-title-e2e.mjs`。
