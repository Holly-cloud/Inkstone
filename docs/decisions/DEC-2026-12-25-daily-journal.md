# DEC-2026-12-25-daily-journal 按天开发记录（docs/journal/）

- 编号：DEC-2026-12-25-daily-journal
- 日期：2026-12-25
- 状态：已实施
- 范围/例外：仅过程记录与任务收尾流程；不改变任何产品行为，不替代 `docs/decisions/`、`docs/product-baseline.md`、`docs/design-system.md`、`docs/rules/` 与 `docs/history/`。
- 影响规则：无产品行为变化（不新增 `docs/rules/*.json`；改 `AGENTS.md` 触发的关联规则仅做一次性复核，规则行为不变）
- 实现状态：`docs/journal/README.md`、`docs/journal/2026-12-25.md`、`docs/README.md`、`AGENTS.md`、`tools/journal/add.mjs`、`tests/journal-add.test.mjs`
- 需同步项：`docs/README.md` 入口行、`AGENTS.md`「文档同步」一节任务收尾记录要求、`docs/journal/README.md` 规则
- 取代关系：无
- 确认来源：用户 2026-12-25 问答——按天记录目录用 `docs/journal/`；立刻加零依赖小脚本；完整接入

## 决定

1. 新建 `docs/journal/`：每个本机系统本地日历日一个文件 `docs/journal/YYYY-MM-DD.md`（`docs/journal/README.md` 写规则），不建年/月子目录；从 2026-12-25 18:20（本地时间，外部试用者截图反馈到达）起记录，此前今日内容不补记；起点只写在 README 与首日文件，不硬编码进脚本。
2. 日期与时间按写入时本机系统本地时间（本地 getter，不用 UTC；本机实测 `Asia/Shanghai` / `UTC+08:00` 不写死）；跨午夜记收尾当天；补记必须写实际日期时间并标 `[补记]`。
3. 立刻新增零依赖脚本 `tools/journal/add.mjs`：必填 `--type/--title/--result`，可选 `--ref/--verify/--todo/--date/--at/--backfill/--root`；默认取本机本地日期时间并打印实际时区；`--backfill` 必须同时提供 `--date` 与 `--at` 并自动标 `[补记]`；拒绝未来时间；单次整块追加，不读 git/会话/`.env`。
4. 完整接入任务收尾流程：`AGENTS.md`「文档同步」加一条最小规则——每个开发任务收尾在 `docs/journal/YYYY-MM-DD.md` 追加一条结果记录；`docs/README.md` 加 journal 入口行并注明非权威。
5. journal 是过程记录，不是权威正文；只写结果与指针（DEC/规则/文件/提交，不复制正文），验证三态为通过/失败/未运行；不登记进 `docs/rules/*.json`，每日追加不触发规则复核或 `docs:strict`；`docs/README.md` 入口受现有链接检查覆盖。
6. 暂不做：月/年子目录、CHANGELOG 化、数据库/JSON 存储、自动从 git/会话/日志汇总、可视化页面、文件锁、密钥扫描、journal 规则指纹与每日链接检查。

## 后果

- 每天可直接按日期查看开发结果与验证状态；决定、规则、基线仍只在各自唯一权威位置。
- 改动 `AGENTS.md` 使引用它的规则进入待复核，已逐条 `docs:review` 复核（行为不变），`docs:strict` 全绿。
- 验证：`node tools/journal/add.mjs --help` 与临时目录实跑；`tests/journal-add.test.mjs`；`npm test`；`npm run docs:check`；`npm run docs:strict`。
