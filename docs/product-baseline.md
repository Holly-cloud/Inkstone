# 产品基线

> 唯一权威的产品行为口径。每条规则有稳定编号，测试标题/规则元数据（`docs/rules/<ID>.json`）与决定链接都指向这里。  
> 状态：现行条目已按当前实现与用户已确认决定整理；未裁定项单独列在文末，不当作已定规则。

## PROD-WRITING-001 正式档正文生成通过校验即自动应用

**状态：现行** · 决定：[DEC-2026-12-23-auto-apply-no-review](decisions/DEC-2026-12-23-auto-apply-no-review.md)

正式档（迁书、规划写作）正文生成完成后先跑自动校验；通过即写入正本并记为最新正文，写入前旧稿进入版本历史，事实与角色状态随后自动提取。不设待审稿、通过审阅、退回重写、微调待审稿或收口本批。校验不通过时本次生成按失败处理，旧正文保持不变并提示原因。

验证：[tests/formal-auto-apply.test.mjs](../tests/formal-auto-apply.test.mjs)、[tests/e2e/formal-auto-apply-e2e.mjs](../tests/e2e/formal-auto-apply-e2e.mjs)、[src/project/formal-writing.js](../src/project/formal-writing.js)（`applyFormalDraft` / `formalDraftProblem`）

## PROD-WRITING-002 正文始终直接可编辑；改稿入口定名「和 AI 改稿 / 结束改稿」

**状态：现行** · 决定：[DEC-2026-12-24-body-always-editable](decisions/DEC-2026-12-24-body-always-editable.md)

正文区必须始终像文本编辑器一样可直接点击、删除、打字；不设只读阅读态，不需要先点「手动微调」。正文区顶部「和 AI 改稿」是用户与 AI 沟通改稿的入口，开启后按钮变为「结束改稿」，不是开启手动编辑；旧「待作者审阅/通过审阅/微调/退回」提示与拦截已清除，旧数据在打开时兼容迁移。改稿模式与阅读态共用同一个可直接编辑的正文纸面，批注划词、段落标记与批注卡片可用，纸外工具行常驻提示语为「用鼠标划取一句或一段文字，写下你想对AI说的话。」。

验证：[tests/workspace-layout.test.mjs](../tests/workspace-layout.test.mjs)、[tests/e2e/body-always-editable-e2e.mjs](../tests/e2e/body-always-editable-e2e.mjs)、[tests/e2e/body-paper-e2e.mjs](../tests/e2e/body-paper-e2e.mjs)、[tests/e2e/body-ai-revise-e2e.mjs](../tests/e2e/body-ai-revise-e2e.mjs)

## PROD-WRITING-003 正文纸面只留正文；未生成空状态与入口在纸外

**状态：现行** · 决定：[DEC-2026-12-25-body-empty-state-outside-paper](decisions/DEC-2026-12-25-body-empty-state-outside-paper.md)

正文纸面内只出现正文文字，不出现章号/标题、工具条、按钮、提示、统计或页脚；章节标题只在顶部出现一次，不重复、不贴边。正式档写作准备未完成或更新中、章节未生成时不渲染只有标题/按钮的怪纸，空状态提示与「前往写作准备」入口放在纸外正文工作区并统一内边距与居中留白；点击「前往写作准备」切到写作准备模式。已生成、导入保护、需重读与改稿模式共用同一套可直接编辑的正文纸面（可编辑口径见 PROD-WRITING-002）。

验证：[tests/manual-prep-edit.test.mjs](../tests/manual-prep-edit.test.mjs)、[tests/workspace-layout.test.mjs](../tests/workspace-layout.test.mjs)、[tests/e2e/body-paper-e2e.mjs](../tests/e2e/body-paper-e2e.mjs)、[tests/e2e/body-always-editable-e2e.mjs](../tests/e2e/body-always-editable-e2e.mjs)、[tests/e2e/body-empty-title-e2e.mjs](../tests/e2e/body-empty-title-e2e.mjs)、[src/manuscript/manuscript-view.js](../src/manuscript/manuscript-view.js)

## PROD-PREP-001 写作准备 6 组资料与可移动章节目录中轴

**状态：现行** · 决定：[DEC-2026-12-23-writing-prep-dual-zone](decisions/DEC-2026-12-23-writing-prep-dual-zone.md)

写作准备页采用「写作准备 + 正文」双区工作台，核心只显示直接参与正文生成的 6 组资料：本章怎么写、作品与世界、人物与关系、伏笔与承接、写作规则、补充参考。章节目录为可移动中轴：正文模式写作准备收成窄摘要、正文最大；写作准备模式中轴右移、准备区展开疏朗编辑、正文退为缩略或隐藏。产品界面统一用「写作准备」「正文」「批阅修改」「旧书参考」等直白说法。

验证：[tests/writing-workbench.test.mjs](../tests/writing-workbench.test.mjs)、[tests/e2e/writing-workbench-e2e.mjs](../tests/e2e/writing-workbench-e2e.mjs)、[src/project/writing-workbench.js](../src/project/writing-workbench.js)

## PROD-PREP-002 筹备内容生成完成即自动应用；仅生成过程中锁定

**状态：现行** · 决定：[DEC-2026-12-23-writing-prep-dual-zone](decisions/DEC-2026-12-23-writing-prep-dual-zone.md)

筹备内容（含章纲、设定等）生成完成并通过校验后即保存并自动应用，作者随时可编辑；只有 AI 正在生成或改写时锁定并提示。AI 暂停的批次期间也允许编辑筹备，保存后旧批次失效，恢复时重新发起。

验证：[tests/preparation-edit.test.mjs](../tests/preparation-edit.test.mjs)、[tests/e2e/preparation-edit-e2e.mjs](../tests/e2e/preparation-edit-e2e.mjs)

## PROD-PREP-003 迁书完成后旧书参考收进归档抽屉

**状态：现行** · 决定：[DEC-2026-12-23-writing-prep-dual-zone](decisions/DEC-2026-12-23-writing-prep-dual-zone.md)

迁书（旧书参考）只在新书建立阶段进入主流程；完成后旧书原文、分章索引、旧书分析与蓝图映射只读保留在右上角「旧书参考 / 已归档」抽屉，不占主布局，主结构回归写作准备与正文。旧书原文与分章索引只作只读来源。

验证：[tests/e2e/writing-workbench-e2e.mjs](../tests/e2e/writing-workbench-e2e.mjs)、[src/project/workbench-view.js](../src/project/workbench-view.js)（`migrationArchiveDrawer`）

## PROD-PREP-004 新建作品首屏进入写作准备；准备区主按钮直接开始生成

**状态：现行** · 决定：[DEC-2026-12-25-new-project-starts-in-prep](decisions/DEC-2026-12-25-new-project-starts-in-prep.md)

新建作品进入写作台时默认处于写作准备展开态，首屏展示六组准备资料与顶部生成主按钮，不把正文编辑区作为首屏主导；打开已有作品/重新打开作品仍按既有正文模式进入，用户可随时在写作准备与正文间切换，准备完成后按既有流程回到正文，不永久锁定在准备区。写作准备展开态顶部固定主按钮条在 1424/760 首屏无需滚动即可见，按状态显示「开始生成写作准备 / 继续生成写作准备 / 重试生成写作准备 / 重新生成写作准备」；点击先自动保存未保存的手写修改，再直接调用既有筹备生成流程，不要求先打开准备进度抽屉；生成中显示进度、禁用主按钮并保留既有暂停/任务取消机制，模型不可用时明确提示去模型设置。

验证：[tests/manual-prep-edit.test.mjs](../tests/manual-prep-edit.test.mjs)、[tests/e2e/body-empty-title-e2e.mjs](../tests/e2e/body-empty-title-e2e.mjs)、[tests/e2e/formal-chain-start-e2e.mjs](../tests/e2e/formal-chain-start-e2e.mjs)、[tests/e2e/home-e2e.mjs](../tests/e2e/home-e2e.mjs)、[src/project/workbench-view.js](../src/project/workbench-view.js)（`prepStartBar`）、[src/workspace/workbench.js](../src/workspace/workbench.js)（`wb-prep-start`）

## PROD-PREP-005 六组写作准备资料均可手动写入与修改

**状态：现行** · 决定：[DEC-2026-12-25-prep-manual-edit-all-groups](decisions/DEC-2026-12-25-prep-manual-edit-all-groups.md)

写作准备六组核心资料（本章怎么写/每章写作安排、作品与世界、人物与关系、伏笔与承接、写作规则、补充参考）在空状态与已有内容状态都提供明确的手动新增/编辑/保存入口，不要求先由 AI 生成、理解或从已有正文提取。正式档未生成时可直接手写章节安排、故事主线、世界设定、人物、人物关系与伏笔，保存到本地待应用工作副本；准备视图与资料页读取手写内容，下一次生成读取且 AI 补齐其余内容时不覆盖手写字段，六类齐备并通过校验后照常自动应用。写作规则可直接手写新增、编辑、启用/停用、删除并本地保存，无模型/离线时保存按钮仍可用，沿用本地校验（非空、≤600 字、最多 60 条）；助手理解仅作可选辅助，不是保存必经步骤。补充参考入口直接提供手工技法卡的新建、编辑、启用/停用与删除；只有已保存且启用的规则与总开关开启且可用的手工技法卡进入后续正文生成输入，停用/关闭的不进入。保存状态继续显示「已保存 · 生成时读取」。

验证：[tests/manual-prep-edit.test.mjs](../tests/manual-prep-edit.test.mjs)、[tests/preparation-edit.test.mjs](../tests/preparation-edit.test.mjs)、[tests/rules-model.test.mjs](../tests/rules-model.test.mjs)、[tests/rules-provider.test.mjs](../tests/rules-provider.test.mjs)、[tests/e2e/body-empty-title-e2e.mjs](../tests/e2e/body-empty-title-e2e.mjs)、[tests/e2e/rules-e2e.mjs](../tests/e2e/rules-e2e.mjs)、[tests/e2e/trial-e2e.mjs](../tests/e2e/trial-e2e.mjs)、[tests/e2e/writing-workbench-e2e.mjs](../tests/e2e/writing-workbench-e2e.mjs)、[src/project/formal-production.js](../src/project/formal-production.js)（`updatePreparation` / `validateManualPreparationWork`）、[src/project/workbench-view.js](../src/project/workbench-view.js)、[src/writing-rules/rules-editor.js](../src/writing-rules/rules-editor.js)、[src/writing-rules/rules-model.mjs](../src/writing-rules/rules-model.mjs)、[src/techniques/technique-editor.js](../src/techniques/technique-editor.js)

## PROD-LOCK-001 章节数量/顺序/卷段锁定；改章数走追加续篇

**状态：现行** · 决定：[DEC-2026-12-20-chapter-boundaries-locked](decisions/DEC-2026-12-20-chapter-boundaries-locked.md)

章节数量、顺序与卷/段边界在建项或计划确认后锁定；要改章数走「追加续篇」。调整计划不自动重写历史正文；章纲与正文共用章节实体，关联用稳定 ID，不用展示顺序标识章节。

验证：[tests/formal-append.test.mjs](../tests/formal-append.test.mjs)、[tests/e2e/formal-append-e2e.mjs](../tests/e2e/formal-append-e2e.mjs)、[tests/preparation-edit.test.mjs](../tests/preparation-edit.test.mjs)

## PROD-INTAKE-001 已有正文两个入口渐进展开，章节切分交给 AI

**状态：现行** · 决定：[DEC-2026-12-24-existing-body-progressive-intake](decisions/DEC-2026-12-24-existing-body-progressive-intake.md)

新建作品选择已有正文时，先只显示「导入 TXT 文件 / 直接输入文本」两个入口，选中后才展开对应区域。章节标题与切分点交给大模型判断，不靠程序固定格式死切；无明确标题时，AI 先看用户版式特征（分隔线、连续空行、短行等），合理则按特征切，否则按内容理解继续切分并提示核对；切分结果可人工调整。

验证：[tests/e2e/manuscript-intake-e2e.mjs](../tests/e2e/manuscript-intake-e2e.mjs)、[tests/material.test.mjs](../tests/material.test.mjs)、[src/project/material-intake-view.js](../src/project/material-intake-view.js)

## PROD-INTAKE-002 范本参考只作写法参考

**状态：现行** · 决定：[DEC-2026-12-24-existing-body-progressive-intake](decisions/DEC-2026-12-24-existing-body-progressive-intake.md)

范本参考只作写法参考：不切分章节、不调用 AI、不进章节正文，整份直接保存；页面只留用法选择、输入框与字数/清空、可选摘要和底部按钮，不弹确认框。

验证：[tests/material.test.mjs](../tests/material.test.mjs)、[tests/e2e/manuscript-intake-e2e.mjs](../tests/e2e/manuscript-intake-e2e.mjs)、[tests/e2e/material-opening-e2e.mjs](../tests/e2e/material-opening-e2e.mjs)

## PROD-COPY-001 文案与交互克制

**状态：现行** · 决定：[DEC-2026-12-23-copy-minimal](decisions/DEC-2026-12-23-copy-minimal.md)

界面文案简洁直白：不写免责条款、自保式重复强调（如反复写「只作参考、不占章节、不导入正文」），不设无必要勾选确认；用户已选的功能不再解释他知道自己在点什么。产品界面不使用「土壤 / 农作物 / 生长 / 修剪」等比喻词，统一用「写作准备」「正文」「批阅修改」「旧书参考」。

验证：[tests/material.test.mjs](../tests/material.test.mjs)、[tests/writing-workbench.test.mjs](../tests/writing-workbench.test.mjs)、[tests/e2e/manuscript-intake-e2e.mjs](../tests/e2e/manuscript-intake-e2e.mjs)

## PROD-HOME-001 首页是作品索引，不预置示例作品；作品类型标签统一

**状态：现行** · 决定：[DEC-2026-12-20-home-and-kind-tags](decisions/DEC-2026-12-20-home-and-kind-tags.md)

正常启动先到「首页 → 我的作品」，不默认打开示例小说，也不把示例当作原有作品；首页是同一窗口内的独立视图，不在三栏网格里加栏，返回时保留搜索、排序与滚动状态。作品类型小标签统一用「迁书」「规划」「自由」（试用保留「试用」），并兼容老作品。

验证：[tests/e2e/home-e2e.mjs](../tests/e2e/home-e2e.mjs)、[tests/book-kind.test.mjs](../tests/book-kind.test.mjs)

## PROD-ASSISTANT-001 全局助手常态入口与权限分层

**状态：现行** · 决定：[DEC-2026-12-21-assistant-entry-permissions](decisions/DEC-2026-12-21-assistant-entry-permissions.md)

全局助手在三栏界面的 AI 控制区提供常态入口（默认显示的悬浮球）；专项模型工具隐藏，仅经助手建议分派。全局助手操作分三层：read 直接执行、write 展示操作与影响范围经作者确认后执行、destructive 不向模型开放仅限人工操作。已实现会话记忆、只读多步与写后停下确认。

验证：[tests/capability-policy.test.mjs](../tests/capability-policy.test.mjs)、[tests/e2e/desktop-smoke.mjs](../tests/e2e/desktop-smoke.mjs)、[tests/e2e/assistant-e2e.mjs](../tests/e2e/assistant-e2e.mjs)

## PROD-MODEL-001 模型设置可全部重置为默认；模型线路默认只改源码

**状态：现行** · 决定：[DEC-2026-12-23-model-settings-reset-default](decisions/DEC-2026-12-23-model-settings-reset-default.md)、[DEC-2026-12-23-model-lines-manager-source-defaults](decisions/DEC-2026-12-23-model-lines-manager-source-defaults.md)

模型设置提供「全部重置为默认设置」，只重置岗位线路、线路模型选择、密钥来源偏好和本机自定义密钥，不动作品数据、云端登录与其他工作台设置。模型线路管理器直接修改项目源码默认线路配置与内置密钥（以后打包持续生效），不读写软件运行数据。

验证：[tests/model-reset.test.mjs](../tests/model-reset.test.mjs)、[tests/model-lines-manager.test.mjs](../tests/model-lines-manager.test.mjs)、[tests/e2e/model-reset-e2e.mjs](../tests/e2e/model-reset-e2e.mjs)

## SEC-CREDENTIAL-001 模型密钥明文本地存储、不进导出与日志

**状态：现行** · 决定：[DEC-2026-12-21-credential-plaintext](decisions/DEC-2026-12-21-credential-plaintext.md)

本机模型密钥以明文存入本地 SQLite 的独立凭据表，不做系统加密，也不宣称加密；旧库的 `encrypted` 列在打开时改名保留原值。密钥不进入作品导出、备份、升级快照、日志和面向用户的提示，也不回显。

验证：[tests/store.test.mjs](../tests/store.test.mjs)、[tests/credentials.test.mjs](../tests/credentials.test.mjs)、[src/desktop/storage/store.mjs](../src/desktop/storage/store.mjs)

## PROD-UPDATE-001 跨平台应用内更新：Mac 与 Windows 清单、下载校验与安装入口

**状态：现行** · 决定：[DEC-2026-12-25-mac-in-app-update](decisions/DEC-2026-12-25-mac-in-app-update.md)

Windows 与 macOS 内部定制版都提供应用内更新检查、下载校验与打开安装包；未知/posix 平台保持不支持并给出明确提示。Windows 继续读取 `update/latest.json`（字段与旧 Windows 客户端行为不变，资产 `Inkstone-Setup-<version>-x64.exe`）；Mac 读取独立清单 `update/latest-mac.json`，只匹配 `platform=darwin` 与当前架构的 DMG（`Inkstone-<version>-mac-<arch>.dmg`，首批 arm64），不误用 Windows exe；云端仅有 Windows 资产、旧 Windows 清单或缺少当前 Mac 架构资产时优雅显示「暂无 Mac 更新」或已是最新，不当作连接失败。抓取与下载沿用 HTTPS 白名单 `cnb.cool` / 重定向 `asset.cnb.cool`，拒绝白名单外主机、URL 凭据、query/hash，按清单 size 与 SHA-256 边下边算、安装前再校验、失败清理临时文件且不携带令牌。启动静默直连检查一次，只提示不自动下载/安装；手动检查在高级设置底栏「检查更新」，复用现有更新面板与备用连接/重试状态机。Mac 下载到 `userData/updates`，就绪后「打开 DMG」经 `shell.openPath` 打开系统挂载，提示把 Inkstone 拖入「应用程序」覆盖当前版本后重新打开，并如实说明未签名/未公证首次打开需右键「打开」；不做静默自动安装。发布工具支持 `--mac` 上传 DMG 并生成/推送 `update/latest-mac.json`，Windows 默认流程不变。

验证：[tests/update.test.mjs](../tests/update.test.mjs)、[tests/update-cnb.test.mjs](../tests/update-cnb.test.mjs)、[tests/update-mac.test.mjs](../tests/update-mac.test.mjs)、[tests/release-manifest.test.mjs](../tests/release-manifest.test.mjs)、[tests/e2e/update-e2e.mjs](../tests/e2e/update-e2e.mjs)、[src/desktop/update/manifest.mjs](../src/desktop/update/manifest.mjs)、[src/desktop/update/manager.mjs](../src/desktop/update/manager.mjs)

## PLAT-001 Windows 正式发布 + macOS 内部定制薄适配

**状态：现行** · 决定：[DEC-2026-12-25-mac-in-app-update](decisions/DEC-2026-12-25-mac-in-app-update.md)、[DEC-2026-12-22-dual-platform-thin-adaptation](decisions/DEC-2026-12-22-dual-platform-thin-adaptation.md)

采用单一代码库 + 薄平台适配层（`src/desktop/platform/`）：Windows 正式发布（`0.4.x`、x64、未签名安装包），macOS 只提供给极少数人内部定制使用（源码运行或未签名/ad-hoc DMG，不公证、不上架；应用内检查更新并下载未签名 DMG，由用户拖入 Applications 手动替换，不做静默自动安装）。平台能力差异集中在能力接口，不复制两套代码。

验证：[tests/platform.test.mjs](../tests/platform.test.mjs)、[tests/build-config.test.mjs](../tests/build-config.test.mjs)、[tests/update-mac.test.mjs](../tests/update-mac.test.mjs)、[docs/macOS版本可行性规划.md](macOS版本可行性规划.md)

## ARCH-001 技术栈与依赖边界

**状态：现行** · 决定：[DEC-2026-12-25-architecture-baseline](decisions/DEC-2026-12-25-architecture-baseline.md)

Electron + 原生 HTML/CSS/JS + `node:sqlite` + 白名单 IPC；桌面不启动 HTTP 服务；不新增 npm 依赖、前端框架或构建器（当前仅 electron / electron-builder / playwright-core 三个 devDependencies）。本地单工作区 `writing.sqlite`，缺库/损坏/版本不兼容不建空库覆盖。

验证：[tests/build-config.test.mjs](../tests/build-config.test.mjs)、[tests/store.test.mjs](../tests/store.test.mjs)

## UI-READER-001 像素小人阅读动画采用 16 帧

**状态：现行** · 决定：[DEC-2026-12-25-pixel-reader-16-frames](decisions/DEC-2026-12-25-pixel-reader-16-frames.md)

像素小人阅读动画以已实现并验收的 16 帧为最终版本（150ms/帧，主区 48px、任务面板 24px），不再改形象或帧数。源码、样式与测试保持现状，只固定口径与决定记录。

验证：[tests/shared-ui.test.mjs](../tests/shared-ui.test.mjs)、[tests/e2e/migration-e2e.mjs](../tests/e2e/migration-e2e.mjs)、[src/shared/ui/pixel-reader.js](../src/shared/ui/pixel-reader.js)、[src/workspace/ui/patterns/pixel-reader.css](../src/workspace/ui/patterns/pixel-reader.css)

## UI-FONT-001 面向用户可见文字不低于 13px

**状态：现行** · 决定：[DEC-2026-12-25-min-font-13px](decisions/DEC-2026-12-25-min-font-13px.md)

面向用户可见文字统一不低于 13px，默认零例外。公共字号令牌（`--font-micro` / `--font-small`）、共享控件样式、旧兼容样式与安装器均按 ≥13px 落实；不新增小于 13px 的可见文字。校验见单元测试与代表页面 760/1424 的 E2E 计算样式断言。

验证：[tests/font-floor.test.mjs](../tests/font-floor.test.mjs)、[tests/shared-ui.test.mjs](../tests/shared-ui.test.mjs)、[tests/e2e/writing-workbench-e2e.mjs](../tests/e2e/writing-workbench-e2e.mjs)、[src/workspace/ui/tokens.css](../src/workspace/ui/tokens.css)

## PROD-BUDGET-001 本地 AI 调用次数上限彻底移除，只保留调用统计

**状态：现行** · 决定：[DEC-2026-12-25-remove-formal-call-limit](decisions/DEC-2026-12-25-remove-formal-call-limit.md)、[DEC-2026-12-22-remove-local-call-limit](decisions/DEC-2026-12-22-remove-local-call-limit.md)

软件本地的 AI 调用次数上限已彻底移除（迁移/AI 读书与正式档筹备、追加续篇、正文批次、已导入章提取等全部批次一致）：不再设置 `callLimit`，不再因本地调用次数暂停、拦截或阻止继续生成，界面不显示「全作上限 N 次」「触顶暂停」「调用额度已用完」等文案；旧作品与旧备份里的 `callLimit` 字段忽略并清理，不阻塞继续生成。保留真实调用次数统计与展示（如 `usedCalls` / `callsUsed` 与进度统计）；不改模型服务商的真实计费与限额。迁移/AI 读书侧此前已移除，保持现状。

验证：[tests/formal-writing-queue.test.mjs](../tests/formal-writing-queue.test.mjs)、[tests/capability-policy.test.mjs](../tests/capability-policy.test.mjs)、[tests/e2e/formal-chain-pause-limit-e2e.mjs](../tests/e2e/formal-chain-pause-limit-e2e.mjs)、[tests/e2e/formal-production-e2e.mjs](../tests/e2e/formal-production-e2e.mjs)、[src/project/formal-writing-queue.js](../src/project/formal-writing-queue.js)、[src/workspace/capability-policy.js](../src/workspace/capability-policy.js)

## PROD-PROSE-001 文笔质控扫出 hard/ack 自动返工一次，返工后无论结果都应用

**状态：现行** · 决定：[DEC-2026-12-25-prose-check-one-rework](decisions/DEC-2026-12-25-prose-check-one-rework.md)

AI 写完一章（正式档与自由写作等所有 AI 章节正文生成路径一致）后运行文笔质控：扫出 `hard`（必须改）或 `ack`（需说明）时，自动把问题作为反馈交给模型定向返工一次；返工结果无论是否仍有 hard/ack 问题都直接应用为最新正文，旧稿进入版本历史，不再因文笔质控阻断自动应用，也不循环返工。`density`（可以不改）只作密度提示与统计，不触发返工；未扫出 hard/ack 时不调用返工。返工请求本身返回空或结构损坏时保留有效首稿应用、不循环重试；真实模型调用失败沿用现有失败机制；空正文、格式损坏、占位、原创性硬重合、迁书硬项与保存失败等基础有效性校验保留。质控结果记录在章节约 `proseCheck`，界面以「文笔质控提示」展示，不设确认或审阅门槛。

验证：[tests/prose-check.test.mjs](../tests/prose-check.test.mjs)、[tests/formal-writing-queue.test.mjs](../tests/formal-writing-queue.test.mjs)、[tests/e2e/formal-repair-e2e.mjs](../tests/e2e/formal-repair-e2e.mjs)、[tests/e2e/free-writing-e2e.mjs](../tests/e2e/free-writing-e2e.mjs)、[src/manuscript/prose-check/index.mjs](../src/manuscript/prose-check/index.mjs)、[src/project/formal-writing.js](../src/project/formal-writing.js)

## UI-SETTINGS-001 高级设置宽面板与危险操作确认

**状态：现行** · 决定：[DEC-2026-12-25-advanced-settings-redesign](decisions/DEC-2026-12-25-advanced-settings-redesign.md)

桌面「高级设置」采用宽幅纸面面板：默认 1000×800（视口不足时自适应，760 宽为 728×800 单列），固定标题栏与版本更新底栏，上方双栏展示模型线路与云端账号，中部为即时滑动开关的开发者模式，下部为默认折叠的数据管理。模型线路、云端账号（未登录表单、登录中禁用、错误提示、已登录账号/服务地址/可折叠云端模型列表/退出）、开发者模式（真实写入开关、调用记录、运行环境、写入失败提示）和版本检查更新（所有既有状态与重试/备用连接分支）保留真实实现与入口，底栏同步更新摘要；Windows 与 macOS 均显示「检查更新」，不支持应用内更新的平台显示提示并隐藏入口。数据管理仅在允许清除时显示，展开后按条件提供「清除开发者模式数据 / 清除正常模式数据 / 清除全部数据」；每次清理进入独立危险确认层（`alertdialog`，含删除与保留范围、开发版 `.env` 说明、输入「清除」后才启用「清除并重启」），底层仍走既有主进程确认与重启清除流程。确认层为模态层：Tab 焦点在活动层内循环、可见焦点，Esc 先关闭确认层并恢复焦点再关闭高级设置，`prefers-reduced-motion` 不播放入场动画；可见文字不低于 13px，文案简洁直白并按确认方案改名。

验证：[tests/advanced-settings-view.test.mjs](../tests/advanced-settings-view.test.mjs)、[tests/e2e/advanced-settings-e2e.mjs](../tests/e2e/advanced-settings-e2e.mjs)、[tests/e2e/update-e2e.mjs](../tests/e2e/update-e2e.mjs)、[tests/e2e/desktop-data-e2e.mjs](../tests/e2e/desktop-data-e2e.mjs)、[src/workspace/advanced-settings-view.js](../src/workspace/advanced-settings-view.js)、[src/workspace/ui/patterns/settings-panel.css](../src/workspace/ui/patterns/settings-panel.css)

---

## 待裁定（冲突，不当作已定规则）

以下条目在实现/测试与用户决定记录之间存在矛盾时，保留 `status: conflict`，不擅自改产品行为；请用户裁定后更新对应决定、本文件与 `docs/rules/` 元数据。

当前没有待裁定条目。
