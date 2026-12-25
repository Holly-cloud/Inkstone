# DEC-2026-12-21-credential-plaintext 模型密钥明文存储、不加密

- 编号：DEC-2026-12-21-credential-plaintext
- 日期：2026-12-21
- 状态：已实施
- 范围/例外：仅指本机 SQLite 内的模型密钥存储；不进作品导出、备份、升级快照、日志与面向用户的提示，不回显。
- 影响规则：SEC-CREDENTIAL-001
- 实现状态：已落地（`src/desktop/storage/store.mjs`；旧库 `encrypted` 列打开时改名保留原值）
- 需同步项：README 安装与凭据说明；归档文档中的旧加密口径
- 取代关系：取代早期「本地落盘加密/DPAPI」口径（历史文档见 `docs/archive/发布更新与云服务规划.md`、`docs/archive/数据归置与卸载审计.md`）
- 确认来源：用户 2026-12-21 明确决定软件里的模型密钥不要加密、正常存储即可

## 决定

去掉密钥加密机制，本机密钥按明文存储；仍保留「不进导出/备份/日志/界面回显」的边界。

## 后果

- 不再宣称或实现系统级加密；换机器或删除数据前需用户自行保管密钥。
- README 与实际界面不能出现「系统加密存储」表述。
- 回归：`tests/store.test.mjs`、`tests/credentials.test.mjs`。
