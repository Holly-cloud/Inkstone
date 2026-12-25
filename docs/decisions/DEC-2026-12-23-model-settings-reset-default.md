# DEC-2026-12-23-model-settings-reset-default 模型设置提供全部重置为默认设置

- 编号：DEC-2026-12-23-model-settings-reset-default
- 日期：2026-12-23
- 状态：已实施
- 范围/例外：只重置岗位线路、线路模型选择、密钥来源偏好和本机自定义密钥；不动作品数据、云端登录、其他工作台设置。
- 影响规则：PROD-MODEL-001
- 实现状态：已落地（`src/model-access/reset.mjs`、`src/model-access/model-view.js`）
- 需同步项：产品基线、README
- 取代关系：无
- 确认来源：用户决定模型设置提供「全部重置为默认设置」，范围限定为模型配置与本机密钥

## 决定

模型设置提供「全部重置为默认设置」入口，把线路、模型与密钥来源恢复源码默认并清空本机自定义密钥，不影响作品与其他设置。

## 后果

- 重置不清云端登录，也不改作品库。
- 回归：`tests/model-reset.test.mjs`、`tests/e2e/model-reset-e2e.mjs`。
