# DEC-2026-12-25-architecture-baseline 技术栈与依赖边界基线

- 编号：DEC-2026-12-25-architecture-baseline
- 日期：2026-12-25（既有约定整理登记）
- 状态：已实施
- 范围/例外：不新增 npm 依赖、前端框架或构建器；桌面不启动 HTTP 服务；本地单工作区 SQLite。
- 影响规则：ARCH-001
- 实现状态：既有实现；由 `tests/build-config.test.mjs`、`tests/store.test.mjs` 保护
- 需同步项：AGENTS、产品基线
- 取代关系：无（整理旧规划与测试约束）
- 确认来源：项目既有约定与测试基线（非新决定）

## 决定

沿用 Electron + 原生 HTML/CSS/JS + `node:sqlite` + 白名单 IPC；依赖只有 electron / electron-builder / playwright-core 三个 devDependencies；本地单工作区 `writing.sqlite`，缺库/损坏/版本不兼容不建空库覆盖。

## 后果

- 任何新增依赖都需先经用户同意并更新构建配置测试；文档工具保持零依赖。
- 回归：`tests/build-config.test.mjs`、`tests/store.test.mjs`。
