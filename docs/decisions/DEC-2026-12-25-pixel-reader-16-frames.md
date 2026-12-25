# DEC-2026-12-25-pixel-reader-16-frames 像素小人阅读动画定案为 16 帧

- 编号：DEC-2026-12-25-pixel-reader-16-frames
- 日期：2026-12-25
- 状态：已实施
- 范围/例外：共享像素小人加载动画固定为 16 帧（150ms/帧，主区 48px / 任务面板 24px）；不改形象、帧数或尺寸。
- 影响规则：UI-READER-001
- 实现状态：`src/shared/ui/pixel-reader.js`、`src/workspace/ui/patterns/pixel-reader.css` 与 `tests/shared-ui.test.mjs`、`tests/e2e/migration-e2e.mjs` 已锁定 16 帧，本次只固定文档口径，不改动画源码与测试。
- 需同步项：产品基线、设计规范、规则元数据
- 取代关系：取代 2026-12-21「12 帧形象」的旧口径
- 确认来源：用户 2026-12-25 将两项待裁定冲突授权 Bunny 自行决定（UI-READER-001 取 16 帧为最终）

## 决定

像素小人阅读动画以当前已实现并验收的 16 帧版本作为最终版本：150ms/帧，主区 48px、任务面板 24px，不再继续改形象。

## 后果

- 源码、样式与测试保持 16 帧现状，不因旧决定回退为 12 帧。
- 产品基线与设计规范按 16 帧现行口径维护；回归见 `tests/shared-ui.test.mjs`、`tests/e2e/migration-e2e.mjs`。
