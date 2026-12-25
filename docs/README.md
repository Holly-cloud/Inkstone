# docs/ 索引（现行权威入口）

这里只放现行规范入口；历史与过期内容在 `docs/history/` 与 `docs/archive/`。

| 想看什么 | 唯一权威位置 | 说明 |
|---|---|---|
| 协作底线、入口、验证命令 | `AGENTS.md`、`../AGENTS-common.md`（仓库外上级目录） | 不写高频变化的产品细则 |
| 产品现在应怎样工作 | [docs/product-baseline.md](product-baseline.md) | 每条规则有稳定编号（如 `PROD-WRITING-001`），链接到决定与验证测试 |
| 视觉/交互规范 | [docs/design-system.md](design-system.md) | 数值只在 `src/workspace/ui/tokens.css` 与共享组件里维护，这里只引令牌名与组件名 |
| 关键技术决定与理由 | [docs/decisions/](decisions/) | 一决定一文件（`DEC-YYYY-MM-DD-*.md`）；被替代的保留并指向新决定 |
| 按天开发记录（非权威） | [docs/journal/](journal/README.md) | 每天一个 `YYYY-MM-DD.md`；只记结果与指针，不替代决定、规则或基线 |
| 规则 ↔ 代码/测试映射与复核 | [docs/rules/](rules/) | 只放机器字段（`<RULE-ID>.json`），不复制规则正文 |
| 发版操作 | [docs/发布更新说明.md](发布更新说明.md) | 具体版本号以 `package.json` 为准 |
| 文笔质控当前口径 | [docs/文笔质控对接方案.md](文笔质控对接方案.md) | 三档规则、单次自动返工与当前实现 |
| macOS 内部定制 | [docs/macOS版本可行性规划.md](macOS版本可行性规划.md) | 薄平台适配与应用内更新（未签名 DMG）已落地；Mac 真机验证待做 |
| 历史验收/旧方案 | `docs/history/`、`docs/archive/` | 顶部有归档/历史说明，不作为现行开发约束 |
| 用户安装/使用 | [README.md](../README.md) | 面向用户，不抄实现细节 |

## 编辑规则

1. **每类事实只有一个权威位置**：产品行为写进 `product-baseline.md` 并分配稳定编号；视觉规范写进 `design-system.md`；技术决定写进 `decisions/`。其他地方只链接，不复制正文或大段数值。
2. **数值以代码为唯一来源**：设计令牌与共享样式只在 `src/workspace/ui/tokens.css`、`src/workspace/ui/patterns/`、`src/shared/ui/` 维护；文档只引令牌名/组件名。
3. **用户确认的产品决定必须回写仓库**：更新或新增 `docs/decisions/DEC-*.md`，在 `product-baseline.md` 更新/新增规则编号，并同步 `docs/rules/<ID>.json`。没有仓库落点视为交接未完成。
4. **冲突不擅自裁定**：规则与实现/测试互相矛盾时保留 `status: conflict`，在规则与基线中写明现状、建议与待裁定入口，等用户裁定后再改代码或定规则。
5. **归档不删除**：过期规划/预览移入 `docs/archive/`，文件顶部加归档头（状态、原日期、归档日期、现行依据、替代决定）；原文保持不变。

## 维护命令

- `npm run docs:check`：确定性错误 + 待复核/冲突提示（`npm test` 中的 `tests/documentation.test.mjs` 只拦确定性错误）
- `npm run docs:impact -- --file src/project/formal-writing.js`：查某文件关联的规则与测试
- `npm run docs:review -- --id RULE-ID --note "依据"`：显式复核并写入文件指纹
- `npm run docs:strict`：验收/发版前严格模式（高风险规则待复核或未裁定冲突会返回非 0）
