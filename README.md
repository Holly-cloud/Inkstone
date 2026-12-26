# 纸间 · Inkstone 写作工作台

Inkstone（中文名「纸间」）是一款本地优先的桌面长篇小说写作工作台（Windows 正式发布，另有 macOS 内部定制版），两个名字指同一个产品，中文名是「纸间」。启动后默认进入首页「我的作品」，不预置示例作品。写作由 AI 起稿、作者审阅修改：正式档正文生成通过校验后直接应用为最新正文，正文随时可以直接编辑，旧稿可在「查看旧稿」或版本历史中查看；AI 辅助审阅只提供建议，不改稿。文档索引见 [docs/README.md](docs/README.md)。

## 安装与配置

运行 `dist/Inkstone-Setup-0.4.2-x64.exe`，无需另外安装 Node.js。当前安装包未签名。安装后 Pa 与 BL 线路已带内置密钥，可直接使用；GC 线路点击窗口右上角星形「模型线路」按钮填入自己的 API 密钥（自己的密钥优先于内置密钥），哪类活用哪条线路请在顶部「模型」页按岗位选。未配置时仍可离线写作和使用本地功能。自己填写的密钥以明文存入本地 SQLite 的独立凭据表（不做系统加密），不进项目导出、备份、日志，也不会回显。

桌面版分三条线路：Pa 线路（`https://cf.api.fan`，Gemini 与 DeepSeek）、GC 线路（`https://gptcodex.top/v1`，GPT）和 BL 线路（`https://buliangrenai.com`，GPT）。每条线路各存各的密钥，互不覆盖。主进程先按任务认岗位，再看这个岗位选了哪条线路：默认所有岗位都走 Pa 线路的 DeepSeek（`deepseek-flash`），涵盖大纲规划、资料提取、构思与台词、初稿续写、简介润色、辅助审阅、批注修订、工作台助手与写作规则。顶部「模型」页按线路分组列出模型，仍可逐个岗位换到其他线路或手动切换 BL 线路的模型，同一线路可服务多个岗位；选择记在本机 `app-config.json`，已保存的手动选择不被默认覆盖。Gemini 使用原生 `generateContent`，GPT 和 DeepSeek 使用 Responses（`POST .../responses`）。辅助审阅不会改稿，AI 台词先进入人工待审区。

Pa 线路的 [Codex 接入说明](https://docs.packyapi.ai/docs/cli/3-codex.html) 给出的 Responses 基址是 `https://cf.api.fan/v1`，`deepseek-flash` 走这个地址；GC 线路的 `gpt-6.2-sol` 走 `https://gptcodex.top/v1`；BL 线路默认 `gpt-6.3-astra`（可切换 `gpt-6.2-sol`）走站点公开配置给出的 `https://buliangrenai.com`，请求 `POST /responses`（站点网关同样注册了 `/v1/responses`）。[公开模型目录](https://www.packyapi.ai/api/pricing) 把 `openai-response` 映射为 `POST /v1/responses`。具体可用模型仍受令牌分组限制。请求与回包字段沿用 [OpenAI Responses 规范](https://developers.openai.com/api/docs/guides/migrate-to-responses/)。

桌面工作区与版本历史保存到 Electron 用户数据目录内的 `writing.sqlite`。点击右上角书名 →「导入作品」，可选择 Inkstone 作品 JSON 或旧工作区 JSON（上限 32 MB）。导入保留设定、正文、快照与资料；相同作品跳过，标识冲突保留为副本，不覆盖现有数据。

迁移浏览器旧作品不需要先导出：关闭旧预览服务，在同一菜单选择「迁移浏览器旧作品」，填原主机和端口（通常 `127.0.0.1:4173`）。桌面版会打开一次性本机页面，请在原来的浏览器及用户配置中点击「复制作品到桌面版」，然后回到桌面版核对和确认。迁移不向模型发送数据，也不会删除浏览器原稿。如果端口不能释放，仍可从旧预览导出 JSON 再导入。

## 更新检查与发布

桌面版从公开更新仓库 `Holly-Cloud/Inkstone`（CNB）读取更新清单：Windows 读取 `update/latest.json`（`https://cnb.cool/Holly-Cloud/Inkstone/-/git/raw/main/update/latest.json`），macOS 内部版读取 `update/latest-mac.json`（只匹配 Mac 当前架构的 DMG），安装包放该仓库 Release 附件、不进 Git。启动后静默直连检查一次，有更新只在界面提示，不自动下载或安装；下载、SHA-256 校验和打开安装包都由作者点击触发，Mac 上打开的是 DMG 并提示拖入「应用程序」覆盖后重新打开。手动检查在「高级设置 → 检查更新」；直连超时或失败时按系统 DNS / 公共 DoH 与最多 4 个地址逐一重试（每个约 4 秒、总预算约 20 秒），全程保持 HTTPS 证书校验与重定向白名单，不使用第三方镜像。生成清单与上传 Release 的步骤见 [docs/发布更新说明.md](docs/发布更新说明.md)。

## 本地开发

源码按使用场景组织在 `src/`：写作台先看 `workspace/` 和 `manuscript/`，大纲与章节看 `chapters/`，故事资料与事实账本看 `story-library/`，伏笔看 `foreshadowing/`。

完整脚本列表以 `package.json` 的 `scripts` 为准；文档索引、规则同步与维护命令见 [docs/README.md](docs/README.md)。建议使用 Node.js 24 LTS 的 Windows x64 环境。先 `npm ci` 安装依赖：装完时项目自己的 `postinstall` 会调 Electron 自带的 `install.js`，把 Electron 二进制放进 `node_modules/electron/dist` 并写好 `path.txt`。Electron 45 起官方包不再自带安装脚本，npm 11 的 `allowScripts` 只审查依赖包、不覆盖根项目，所以这一步由本项目的 `postinstall` 承担（二进制已就位时直接跳过，不重复下载）。依赖装好后 `npm run desktop` 从当前源码正常启动 Inkstone，也是开发时的人工验收入口；`npm run dist:win` 构建安装包。

`npm run dist:win` 分两步构建：先把原有 NSIS 安装内核（含 `build/installer.nsh` 的桌面快捷方式保留与更名迁移逻辑、`builtin-key.json` 的 `extraResources`）产出到 `.tmp/installer-inner/`，再把内核与「晨读」Electron 安装向导外壳打成 `dist/Inkstone-Setup-<version>-x64.exe`（portable 单文件，约比旧包大 90 MB，冷启动需先解包外壳）。外层向导只负责四页界面与路径选择，实际安装通过静默参数 `/S /D=...` 交给原内核完成；升级时保留已有作品、设置与桌面快捷方式位置，并把旧名 `Inkstone.lnk` 迁移为「纸间Inkstone」，避免桌面出现两个入口；全新安装与更新都会刷新外壳图标缓存。外层向导与内层内核均未签名，SmartScreen 可能提示未知发布者。开发预览向导：`npm run preview:installer`（等价于 `electron installer --demo`），加 `--demo-page=welcome|location|progress|finish` 可直接打开指定页；演示模式只切换界面，不执行安装。

若启动报找不到 Electron 二进制（例如安装时加过 `--ignore-scripts`，或沿用了加 `postinstall` 之前的旧 `node_modules`），补跑一次 `npm run postinstall` 即可，不必手工执行 `install.js`。

PowerShell 侧注意执行策略：默认策略可能挡住 `npm.ps1`，报「无法加载文件……因为在此系统上禁止运行脚本」。此时用 `npm.cmd ci`、`npm.cmd run desktop` 这类 `npm.cmd` 写法，或先确认 `Get-ExecutionPolicy` 的取值再决定是否放宽。

Electron 渲染层通过白名单 IPC 访问主进程，桌面不启动 HTTP 服务。保留 `npm start` 作为浏览器单模型调试预览，入口为 `http://127.0.0.1:4173`。

### macOS 内部定制版（未签名 / ad-hoc）

Mac 版只提供给极少数人内部定制使用，不公开发布、不签名公证、不上架；应用内检查更新并下载未签名的 DMG，由用户拖入「应用程序」手动替换（不做静默自动安装）；最低要求 macOS 13（Electron 45 下限）。源码运行（推荐）：在目标 Mac 上安装 Node.js 24 LTS 或 26.x，把仓库放在 `~/Documents` 等真实路径，执行 `npm ci`（`postinstall` 会下载 darwin 版 Electron 二进制；仓库根需自备 `builtin-key.json`），然后 `npm run desktop`。数据目录为 `~/Library/Application Support/Inkstone`，与 Windows 用法一致。

需要交给不想装 Node 的使用者时，在 Mac 上打包（Windows 无法交叉构建 Mac 包）：`npm run dist:mac -- --arm64` 或 `npm run dist:mac -- --x64` 产出 `dist/Inkstone-<version>-mac-<arch>.dmg`。双击挂载后把 `Inkstone.app` 拖入「应用程序」，首次启动右键（或按住 Control 点击）→「打开」，或执行 `xattr -dr com.apple.quarantine /Applications/Inkstone.app`；每次重新打包都要重新放行。DMG 本身未签名、未公证（仅 ad-hoc 临时签名），只供内部使用。配置在 `package.json` 的 `build.mac`：默认 `target` 仅 `dmg`、ad-hoc 临时签名（`identity: "-"`）、`hardenedRuntime: false`、不配置公证/entitlements/发布，图标用 `design/icon/inkstone-icon-1024.png`。如临时需要 zip，可追加目标名，如 `npm run dist:mac -- zip --arm64`；zip 仅作备用，不作为默认交付。Mac 内部版支持应用内检查更新：下载 DMG 校验通过后点「打开 DMG」，把 Inkstone 拖入「应用程序」覆盖当前版本再重新打开，首次打开未签名包仍需右键「打开」或去隔离，不做静默自动安装。Windows 继续使用 `update/latest.json`，Mac 使用 `update/latest-mac.json`，发布工具通过 `--mac --arch arm64` 上传 DMG 并生成 Mac 清单。

### Windows 桌面真实使用

开发时在要验收的源码目录运行 `npm run desktop`；安装后从桌面或开始菜单打开「纸间Inkstone」。验收源码改动请使用对应源码或重新构建，旧安装包不会包含新改动。两者均使用现有 Electron `userData`，不因 Git 分支、当前目录或安装位置另建库；Windows 默认是 `%APPDATA%\Inkstone`。不要同时运行新旧版本，也不要在应用运行时替换数据库。

- **作品与设置：** `writing.sqlite` 保存全部作品、正文、旧稿版本、批注、规则及其设置和上次选中的作品／章节。窗口中的临时状态和模型发送同意不在作品备份里。
- **凭据：** 右上角「模型线路」保存的 API 密钥以明文存入同一个 SQLite 的独立凭据表（不做系统加密）；不进作品导出、备份、升级快照或日志。换机器或删除数据前请自行保管。保存密钥不发模型请求。
- **路径保护：** 若当前目录没有主库，但同目录留有初始化标记、数据库旁路文件或升级快照，应用会显示目录并停止，不新建空库、不替你选数据。若整个目录及其痕迹都被移走，应用无法辨认旧库；此时请先定位旧数据，别把示例当作原有作品。
- **首次建库中断：** Inkstone 先在数据目录内的 `writing.sqlite.init-*` 暂存文件中完成初始化，再以不覆盖同名文件的方式发布为 `writing.sqlite`。正常入口可直接重启：发布前留下的暂存文件不会被当作主库；发布后中断则继续使用已经完成初始化的主库。已存在的零字节或损坏主库（包括旧实现曾留下的零字节文件）不会自动重建；请关闭 Inkstone 并保留原文件，按下方步骤核对恢复来源。发布要求数据目录所在文件系统支持硬链接（例如 NTFS）；不支持时会停止，不采用覆盖式回退。
- **升级与恢复：** 已有无版本号的数据库先校验并在同目录独占写入 `writing.sqlite.pre-v1-*.json`，再在 SQLite 事务中标记 schema v1；不替换作品表或凭据表。写快照或提交失败均不进入工作台；旧库可在解决占用、空间或权限后重试。遇到缺库、损坏或更高版本，不要删除标记、旁路文件或用空库覆盖旧库。关掉应用并保留整套文件；可用匹配版本打开完好的数据库，或把可用的作品快照通过「导入作品」恢复到另一个正常工作区，先预览再确认。导入仍受 32 MB 和格式限制；超限快照请保留用于恢复，不要作为日常全库备份。没有作品的旧库快照记录为 `null`，不可导入。
- **旧试用资料：** `.trial-live`、离线试用及浏览器预览不是正常验收的数据源。打开正常入口不读取或迁移它们；不需要试用作品就保持原状。确需保留某部，另行确认后使用作品 JSON 导出／导入，不整库覆盖，不迁移密钥。

在手稿工具栏打开「写作规则」可浏览本作品的规则；选择「新建规则」或「编辑」才进入草稿。点「发送给助手理解」会走 Inkstone 既有 DeepSeek 线路，首次发送前须确认。助手给出可用结果后，可保留原文或采用建议，再明确保存；追问、失败或更改草稿后不能直接保存。停笔补全不是保存许可。真实调用会使用模型额度。

自动化用构造数据：`node --test tests/store.test.mjs` 验证首次建库的中断点、发布冲突、路径保护、升级及回滚。`npm run test:e2e:data` 通过正常开发入口验证首次建库重试、旧库升级及重启持久化；在 `--` 后加上未安装打包程序的绝对路径作为参数，可对打包入口运行同一组验证。测试只把 `userData` 指向新建的夹具目录。它不是人工验收入口，也不验证真实网关或模型效果。

## 体验流程

1. 从左侧竖向目录搜索章名或章号；在小屏上点击「章节目录」展开。也可以从手稿工具条打开「章节资料」查看本章大纲、引用条目及伏笔进度。
2. 填写本次写作要求并点击生成（如正式档的「AI 生成」或自由写作的初稿/续写）。正式档正文生成通过自动校验后直接写入正本并记为最新正文，旧稿进版本历史（可在正文工具条「查看旧稿」或版本历史查看）；校验不通过时本次生成按失败处理并提示原因，原正文保持不变。
3. 正文始终像文本编辑器一样可直接点击、删除、打字；不需要先进入「手动微调」。顶部「和 AI 改稿」用于划选文字写修改意见、与 AI 沟通改稿，开启后按钮变为「结束改稿」；「AI 辅助审阅」只提供建议，不会改稿。
4. 从「伏笔」编辑计划回收章节；更新计划不会改写已有正文。全局助手在 AI 控制区提供常态入口（默认可见的悬浮球），操作分 read/write/destructive 三层，写操作先展示影响范围经作者确认；专项模型工具隐藏，仅经助手建议分派。

### 长篇一致性

- 在「资料 → 人物」填写长期人设、台词声线和触发变化的条件；在「章节设置」选择本章视角和引用的资料。
- 在「资料 → 事实账本」选已完成的来源章，手动入库或请 DeepSeek 从章首最多 12,000 个字符提取候选。候选只供当次核对，不自动入库。每条确认事实保留引文、来源版本、关联资料、可见范围和可选伏笔；默认仅作者可见。改稿、恢复旧版或重新进入写作中之后，旧版本事实标为待复核，不会送入模型。
- 在写作台打开「章节资料 → 场景简报」，查看本次初稿、续写和台词可用的角色、关系以及历史事实。指定视角的事实只进入知情角色的视角；与伏笔关联的账本事实须满足计划回收时点，且实际回收章已在目标章之前完成。简报不保证语义层面完全无剧透，仍须人工审稿。
- 旧备份仍可导入；新版 JSON 备份包含事实、人设和视角。模拟接口可验证传输边界，不计作真实模型效果。

### 浏览器调试模型

未配置时保留本地演示，手动写作和示例功能不需联网。需要真实生成时，将 `.env.example` 复制为 `.env`，填写所选服务的 `WRITING_AI_BASE_URL`、`WRITING_AI_MODEL` 和 `WRITING_AI_API_KEY` 后重启 `npm start`。在预设线路的网关上选择 `gemini-4-neon` 会使用 Gemini 原生接口，选择 `gpt-6.2-sol`、`gpt-6.3-astra` 或 `deepseek-flash` 会使用 Responses；其他配置须兼容 `POST /chat/completions`，地址可填服务的 API 根路径（通常以 `/v1` 结尾）或完整接口路径。仅本机模型服务允许 HTTP；无需认证的本机模型可留空密钥。

在作品页点击「AI 润色」或「生成起步方案」，或在写作台发起 AI 生成、辅助审阅。首次调用会确认发送：只有显式执行 AI 操作时，工作台才把所需的作品资料和手稿片段发给该服务；密钥留在本地服务器，不进入网页或项目导出。模型的写作结果按各自流程保存或应用：正式档正文与筹备内容通过校验后自动应用，作品简介润色、起步方案等先给出候选供核对后写入。回收前不主动向续写模型提供伏笔真相，并拦截原文命中；这不能保证模型不会自行猜中，请在采纳前检查。

保存、迁移、选择本机文件、录入密钥与候选写入都由作者触发；正式档正文与筹备内容通过校验后自动应用。新书起步方案只在没有现有剧情或资料的空白作品可用，以免覆盖既有内容。

请定期使用右上角的导出功能保存 TXT 或 JSON；暂不支持跨设备同步。

## 真实模型实操测试（默认不运行，会计费）

普通 `npm test` 只用桩和合成夹具，不调用真实模型、不产生费用。真实线路的实操测试单独放在 `tests/live/`，入口是：

```powershell
npm run test:live
```

每次运行调用预算上限 8 次（当前计划最多 4 项：正式正文第 1 段、带 `continuation` 的第 2 段、AI 助手 1 次、故事骨架筹备 1 次，每项至多 1 次），失败不自动重试；开始前先打印线路/模型与上限。正式正文与筹备单次超时 300 秒，助手 90 秒。夹具只存在内存里，不读写 `%APPDATA%\Inkstone` 的作品库或本机凭据，也不把密钥写进输出。

覆盖三条真实链路：

- **正式正文**：用合成单章走正式档 `formal-chapter`，第 2 段按产品输入组装带上 `continuation`；硬断言 JSON 结构、字数范围、`validateFormalText` 以及对占位符/写作术语/截断等格式契约；命中其他 `prose-check` 规则（如 `not-is-comparison`）时逐条报告段号、摘录、规则名和产品定位，不把风格规则当作确定失败。
- **AI 助手**：用正式档 `writingBatch` 暂停的场景真实请求一次，走 `parsePlan`（含全角引号容错）与 `nextAction`/能力策略；若模型提议在暂停批次下重新生成，必须给出「继续正文生成/收口本批」的下一步提示而不是静默不动。
- **故事骨架筹备**：对 `formal-prepare` 的 `story` 小批次做回包契约校验（`inspectFormalReply`），不发布计划、不落盘。

密钥优先取环境变量 `WRITING_AI_BASE_URL`、`WRITING_AI_MODEL`、`WRITING_AI_API_KEY`（与浏览器预览相同，支持预设线路或兼容 `/chat/completions` 的服务）；未设置时只读回退到仓库根不进 git 的 `builtin-key.json`（Pa 线路 DeepSeek）。两者都没有时打印跳过原因并以 0 退出，不会伪造通过。不读取桌面端保存的本机密钥。

建议在发布前、改提示词/校验规则/助手回包解析后、切换模型线路或协议后运行。返回非零表示格式或契约失败；风格规则命中只在输出中报告。`npm test` 里的 `tests/live-harness.test.mjs` 离线覆盖调用上限、密钥不外露、全角引号修复、暂停批次提示和夹具组装，零费用。
