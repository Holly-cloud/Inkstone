# DEC-2026-12-23-model-lines-manager-source-defaults 模型线路管理器只改源码默认配置

- 编号：DEC-2026-12-23-model-lines-manager-source-defaults
- 日期：2026-12-23
- 状态：已实施
- 范围/例外：模型线路管理器只写 `src/model-access/routes.js` 等源码默认值与仓库根 `builtin-key.json`；不读写应用运行数据（`app-config.json`、`writing.sqlite`）。
- 影响规则：PROD-MODEL-001
- 实现状态：已落地（`tools/model-lines-manager/store.mjs`，入口 `npm run manage:model-lines`）
- 需同步项：产品基线、AGENTS/README 指针
- 取代关系：无
- 确认来源：用户决定模型线路管理器直接修改项目源码默认线路配置和内置密钥，以后打包持续生效，不改软件运行数据

## 决定

线路管理工具直接编辑项目源码里的默认服务商、线路和内置密钥，保存写回源码；打包后持续生效，不修改用户本机运行数据。

## 后果

- 运行中的软件配置仍按正常读取/保存流程走；管理器不触碰运行数据。
- 回归：`tests/model-lines-manager.test.mjs`。
