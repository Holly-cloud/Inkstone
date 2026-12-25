# AGENTS.md

> **开始任何工作前，必须先阅读并遵守 [`../AGENTS-common.md`](../AGENTS-common.md)。** 这是无条件要求。若该文件不存在或读不到（例如本仓库被单独克隆、换到新机器），必须先明确告知用户缺失，不得默默只按本文件继续。两边规则冲突时，本文件只能加严，不能放松 `../AGENTS-common.md` 的通用底线。

Inkstone（中文名「纸间」）是本地优先的桌面长篇小说写作工作台，两个名字指同一个产品。Windows 正式发布，macOS 仅内部定制；单一代码库 + 薄平台适配。本文件只写纸间专属硬约束与入口指针；跨项目通用规则见 `../AGENTS-common.md`。

## 现行规范（唯一权威入口）

- 文档索引：[`docs/README.md`](docs/README.md)；产品行为口径：[`docs/product-baseline.md`](docs/product-baseline.md)（每条规则有稳定编号，如 `PROD-WRITING-001`，链接到决定与测试）；视觉/交互规范：[`docs/design-system.md`](docs/design-system.md)；技术决定与理由：[`docs/decisions/`](docs/decisions/)；规则元数据：`docs/rules/<ID>.json`。
- 设计数值以 `src/workspace/ui/tokens.css` 与共享组件为唯一来源；`docs/` 只写规则与指针，不复制大段数值。
- `docs/history/` 与 `docs/archive/` 仅作历史证据，不作为现行开发约束；`tests/artifacts/` 是被忽略的验证/预览产物，同样不作现行依据。
- 发现任务要求、现行规范、实现或测试互相冲突时，先报告冲突并暂停受影响部分；不要擅自把实现当作新决定，也不要自行把旧规则标成作废。产品行为冲突必须由用户裁定后写入 `docs/decisions/` 与产品基线。

## 产品硬约束（现行）

- **正文生成即自动应用**：正式档（迁书、规划写作）正文生成通过自动校验后直接写入正本并记为最新正文，旧稿进版本历史，事实与角色状态自动提取；不设待审稿、通过审阅、退回重写、微调待审稿、收口本批。校验不通过按失败处理并保留旧正文（`PROD-WRITING-001`）。
- **正文始终可直接编辑**：正文区必须像文本编辑器一样随时可点击、删除、打字，不设只读阅读态或「手动微调」。正文区顶部「和 AI 改稿」是 AI 改稿入口，开启后为「结束改稿」，不是开启手动编辑（`PROD-WRITING-002`）。
- **写作准备**：生成完成并通过校验即保存并自动应用，作者随时可编辑；仅 AI 正在生成或改写时锁定并提示，AI 暂停批次期间允许编辑（保存后旧批次失效）。核心显示直接参与正文生成的 6 组资料，章节目录为可移动中轴；迁书完成后旧书参考收进归档抽屉（`PROD-PREP-001/002/003`）。
- **章节边界锁定**：章节数量、顺序与卷/段边界在计划确认后锁定，改章数走「追加续篇」；迁书旧书原文与分章索引只读；章纲与正文共用章节实体，关联用稳定 ID（`PROD-LOCK-001`）。
- **文案克制**：界面文案简洁直白，不写免责/自保式重复强调，不设无必要勾选；产品界面不用「土壤/农作物/生长/修剪」等比喻词（`PROD-COPY-001`）。
- **视觉与入口**：保留克制的视觉与可搜索的竖向章节目录，不改成横栏；全局助手在 AI 控制区提供常态入口（默认可见），专项模型工具隐藏、仅经助手建议分派；助手操作分 read/write（确认后执行）/destructive（不向模型开放）三层（`PROD-ASSISTANT-001`）。
- **密钥与模型**：本机模型密钥明文存入本地 SQLite，不加密也不宣称加密；不进作品导出、备份、升级快照或日志（`SEC-CREDENTIAL-001`）。模型设置可「全部重置为默认设置」，只动模型配置与本机密钥；模型线路管理器只改源码默认配置与内置密钥，不读写运行数据（`PROD-MODEL-001`）。
- **平台与发布**：沿用 `0.4.x`、Windows x64、本地数据和未签名安装包的发布约定；macOS 仅内部定制（未签名/ad-hoc、不公证、不上架；应用内检查更新、下载未签名 DMG 并由用户拖入 Applications 手动替换，不做静默自动安装）；沿用授权网关和任务到模型的映射，不自行改线（`PLAT-001`、`PROD-UPDATE-001`）。

## 文档同步（任务完成的一部分）

- 行为、配置、交互或设计规则发生改变时，**同一任务内**更新唯一权威位置（`docs/product-baseline.md` / `docs/design-system.md` / `docs/decisions/`）与对应测试；新规则分配稳定编号并补 `docs/rules/<ID>.json`，不要在其他文档另写一份正文。
- **用户确认的产品决定必须回写仓库**：新增/更新 `docs/decisions/DEC-YYYY-MM-DD-*.md`（编号、日期、状态、范围/例外、影响规则、实现状态、需同步项、取代关系），并在产品基线落下稳定规则编号；没有仓库落点视为交接未完成。
- **按天记录**：每个开发任务收尾时，在 `docs/journal/YYYY-MM-DD.md` 追加一条结果记录；日期与时间按本机系统本地时间，记录只写结果和链接，不替代决定、规则或基线。格式见 [`docs/journal/README.md`](docs/journal/README.md)。
- 开工前可运行 `npm run docs:impact -- --file <准备修改的文件>` 查相关规则；收尾必须运行 `npm run docs:check`；改动触及已登记规则的源码/测试后，逐条判断：仍成立（`npm run docs:review -- --id <ID> --note "理由"`）、需更新规范再复核、或存在分歧（`--status conflict` 并报告，不要机械刷新指纹）。验收/发版前跑 `npm run docs:strict`。
- 任务交付说明固定加两行：
  - `规则影响：<规则编号，或「无产品行为变化」>`
  - `规范处理：<已更新/已复核/待裁定>`

## 入口与边界

- 正常开发与人工验收：`npm run desktop`，不要用试用工作区替代人工正常验收。`src/desktop/main.mjs` 启动应用，`src/desktop/preload.cjs` 暴露白名单接口，`src/workspace/index.html` 与 `workbench.js` 组装界面。
- 源码按使用场景组织在 `src/`：正文与章节资料看 `src/manuscript/`；大纲、章节和目录看 `src/chapters/`；作品、资料、伏笔、段落审阅、写作规则与作品迁移找对应功能目录；平台适配在 `src/desktop/platform/`；公共 UI 在 `src/shared/ui/`；模型线路与传输在 `src/model-access/`。
- 界面复用：新界面先查共享区（`src/shared/ui/` 的 fields/dom/cards/info-rail/dialog 等，样式在 `src/workspace/ui/` 的 primitives/patterns），缺少的补进共享区再使用；不要临时拼裸 `input`/`textarea`/`select` 或一次性控件样式；新增样式或脚本文件同步登记到 `src/workspace/assets.mjs`。长页面/多分区阅读页优先复用共享信息侧栏 `info-rail`（目录、常驻操作槽、窄屏折叠）并在渲染后调用 `syncInfoRails`，细节见 `docs/design-system.md`。
- `tools/` 是浏览器调试、试用和诊断入口；`tests/` 是回归与夹具；`docs/history/` 存放历史验收记录。移动文件时一起检查渲染资源、桌面打包、测试及文档。

## 项目数据与操作底线

- 默认 `writing.sqlite` 库、旁路文件与升级快照只按单独授权处置；不要因缺库、损坏或版本不兼容创建空库覆盖。旧浏览器作品须预览并明确确认后导入，不删除原数据。
- 「清除数据」仅限清除桌面 userData 与仓库根 `.env`，不得触碰源码或构建产物；经输入确认词确认后写入待清除标记，重启时在打开工作台和数据库之前执行。
- 下载安装工具和依赖只走官方标准渠道（GitHub / PyPI / 官方安装脚本）；代理已开时不要因网络失败改用镜像或绕道来源；标准渠道仍失败就停下报告，由用户决定。
- 默认不新建 Git 分支、不建 `.worktrees/` 工作树，改动直接在 main 主目录进行；提交、合入、推送须经用户授权。

## 验证

- 常用命令见 `package.json` 的 scripts 与 README 的本地开发段：`npm test` 跑单元回归；`npm run smoke`、`npm run test:e2e`、`npm run test:e2e:rules` 验证桌面操作；`npm run test:e2e:data` 核对正常入口数据兼容（可传打包程序路径）；`npm run dist:win` / `npm run dist:mac` 构建安装包。按改动选择验证，记录未跑项。
- `npm test` 只用桩和合成夹具，不调用真实模型、不产生费用；`npm run test:live` 会计费，默认不运行。
