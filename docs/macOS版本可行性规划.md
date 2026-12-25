# Inkstone（纸间）macOS 版本可行性规划（内部/少数人定制使用）

> 文档状态：薄平台适配已落地（Windows 侧测试通过）；**尚未在 macOS 真机上构建、运行或打包验证**（本文保留 Mac 真机最小验证清单）。
> 落地进度（2026-12-25）：§3.1 的代码适配已落地——应用菜单与退出生命周期、启用应用内更新（读取 `update/latest-mac.json`、匹配当前架构 DMG、下载校验后打开 DMG 并提示拖入 Applications）、试用启动器路径、清数据跳过 Singleton 锁均在 `src/desktop/platform/`、`src/desktop/update/` 与主进程按平台实现，并由 `tests/platform.test.mjs` / `tests/platform-lifecycle.test.mjs` / `tests/update-mac.test.mjs` 等覆盖；`package.json` 已配置 `build.mac`（默认 dmg、ad-hoc、不公证）与 `dist:mac`，`tools/release` 支持 `--mac` 上传 DMG 与生成 Mac 清单。**待做**：Mac 真机最小验证（§6.2）与 DMG 真机出包/更新验证。
> **前提（2026-12-25 更新）**：Mac 版**只提供给极少数人内部定制使用，不投放到市场、不公开发布**。因此不需要 Apple Developer Program 账号、不需要 Developer ID 签名与公证、不上 Mac App Store；支持应用内检查更新、下载未签名 DMG 并由用户打开后拖入 Applications 手动替换，不做 electron-updater/Squirrel 静默自动安装与公开分发渠道。
> 审计基线：仓库 `C:\Users\Holly\Documents\Palace\Inkstone`，`main` 工作区（含既有未提交改动；本次仅修订本规划文档）。审计环境：Windows 10.0.26300 x64、Node v26.15.1、Electron 45.6.1、electron-builder 26.18.1。
> 验证边界：本机是 Windows，**没有**在 macOS 真机执行过任何构建、运行或打包命令。下文「已兼容 / 待 Mac 验证」只表示静态审计未发现平台硬编码，**不等于**已在 Mac 上验证通过。

---

## 1. 执行摘要与可行性结论

**结论：技术可行，且因为不需要签名、公证、上架与静默自动更新，成本大幅下降；属于「小规模内部移植」。修订后总工作量约 5–8 人日（推荐路径 A 为 4–7 人日）。**

- **前提决定取舍**：只给极少数人定制使用 → 不走公开发布路线。**不需要**：Apple Developer Program 账号（$99/年）、Developer ID 证书、`notarytool` 公证与装订、Mac App Store（`mas` target / App Sandbox / 审核）、electron-updater / Squirrel.Mac / `latest-mac.yml` 静默自动更新、公开分发渠道、Windows NSIS/「晨读」安装向导的 Mac 化、签名 CI workflow。应用内更新已改用自研 Mac 清单 + DMG 打开流程（`DEC-2026-12-25-mac-in-app-update`）。
- **技术栈非常友好**：纯 Electron 应用，运行时**零 npm 依赖**、**零应用级原生模块**；SQLite 用 Electron 45 内置 Node 24 的 `node:sqlite`（`DatabaseSync`），不涉及 node-gyp / 原生编译；渲染层是原生 HTML/CSS/JS；界面字体栈已优先列出 PingFang SC / Songti SC（`src/workspace/ui/tokens.css:60-61`）。
- **仍需做的代码改动集中在 4 处**：
  1. **macOS 应用菜单与退出生命周期**：主进程从未调用 `Menu.setApplicationMenu`，macOS 会露出 Electron 默认菜单（含 Reload / Toggle Developer Tools）；`Cmd+Q` 触发退出时被「关窗保存」流程拦住，保存后窗口关闭但应用不退出。
  2. **更新入口（已支持）**：原自更新写死 Windows `.exe`；现已改为 Mac 读取独立清单 `update/latest-mac.json`，只匹配 `darwin-<arch>` 的 `Inkstone-<version>-mac-<arch>.dmg`，下载校验后通过 `shell.openPath` 打开 DMG 并提示拖入「应用程序」重新打开；不误下 exe，不做静默自动安装。
  3. **试用启动器**：`trialBinary` 在 macOS 返回错误路径（应为 `Electron.app/Contents/MacOS/Electron`）。
  4. **清数据与测试脚本**：清数据未跳过 macOS `Singleton*` 锁文件；测试脚本里有 PowerShell / taskkill / UI Automation / NSIS 依赖，需要最小平台化或条件跳过。
- **最小前置条件**：一台目标 Mac（Apple Silicon 或含 Intel）+ 能开终端的人。**无需付费账号**。最低系统 **macOS 13 Ventura**（Electron 45 的下限；若目标 Mac 有 macOS 12 需把 Electron 降到 ≤43，不推荐）。
- **两条最省事的路径（详见 §4）**：
  - **路径 A（推荐）**：直接在目标 Mac 上从源码运行开发模式（装 Node 与依赖后 `npm run desktop`）。零打包、零签名、改代码即生效；适合懂技术/需要频繁定制的少数人。**约 4–7 人日**。
  - **路径 B（按需补充）**：在 Mac 上打未签名 / ad-hoc 临时签名包（zip 优先，dmg 可选），首次打开右键「打开」或 `xattr -dr com.apple.quarantine`。适合给不想装 Node/不会开终端的人；每次定制需重新打包分发。**约 5–8 人日**（含与 A 共用的代码适配）。
  - **推荐**：以路径 A 为首选；只有在确实要交给非技术使用者时，再在同一套代码改动之上补路径 B（先 A 后 B）。
- **可完全跳过**：Developer ID 签名/公证、`hardenedRuntime`/entitlements、Mac App Store、electron-updater/Squirrel 静默自动更新、NSIS 与安装向导 Mac 化、签名 CI、universal 包（除非同时要覆盖 Intel）；应用内检查更新与 Mac 发布脚本已支持。

**关键风险摘要**

1. 目前没有任何一次 macOS 真机运行/打包验证，所有「已兼容」都只是静态判断（见 §8）。
2. 未签名/未公证的包在目标 Mac 首次打开会被 Gatekeeper 拦截，需要右键「打开」或去隔离；每次重新打包/DMG 更新后都要重新放行，应用内更新只负责检查、下载校验与打开 DMG，不做静默自动替换。
3. 菜单与 `Cmd+Q` 退出链路的改动必须按平台分支，避免影响 Windows 现有行为。
4. macOS 的字体、标题栏、滚动条、小屏窗口高度、中文输入法需要真机走查。
5. 若未来改变主意要公开发布，需要补 Developer ID 签名、公证与公开发布流程（本规划已保留相关事实来源备查）。

---

## 2. 现状盘点

### 2.1 技术栈与依赖

| 项目 | 现状 | 证据 |
|---|---|---|
| 应用形态 | Electron 桌面应用，ESM（`"type": "module"`），入口 `src/desktop/main.mjs` | `package.json:5-7` |
| 版本 | `inkstone-write` 0.4.0，`private: true` | `package.json:2-4` |
| Electron | **45.6.1**（Chromium 156.0.8078.48 / Node v24.22.0 / V8 15.6） | `package.json:31`、`package-lock.json` |
| 构建工具 | electron-builder **26.18.1**（仅在路径 B 打包时使用） | `package.json:32` |
| 测试驱动 | Node 内置 `node --test`；桌面 E2E 用 `playwright-core ^1.65.2` 的 `_electron` | `package.json:16-25,33` |
| 运行时 npm 依赖 | **无**（`dependencies` 字段不存在） | `package.json:30-34` |
| 原生模块 | **无应用级原生模块**。SQLite 用内置 `node:sqlite` 的 `DatabaseSync`；`node_modules` 里的 `.node` 文件只来自 Electron 安装辅助包 `@electron-internal/extract-zip`（dev 链路，不进 asar） | `src/desktop/storage/store.mjs:2`、依赖检查 |
| 安装脚本 | `postinstall: install-electron`：Electron 45 官方包不再自带安装脚本，由项目自己的 postinstall 调 `install.js` 下载当前平台二进制 | `package.json:12`、README「本地开发」 |
| 主进程 | `src/desktop/main.mjs`（894 行），preload 白名单 IPC | `src/desktop/preload.cjs` |
| 渲染层 | `src/workspace/workbench.js`（4859 行）+ 多页面模块，原生 JS/CSS | 仓库文件 |
| 内置密钥 | `builtin-key.json`（仓库根、被 `.gitignore` 排除），开发态从 `appPath` 读取；打包态经 `extraResources` 放进 resources | `src/model-access/credentials/builtin-key.mjs:15-18`、`package.json:40-45` |
| 凭据存储 | 明文存 SQLite（`credentials` / `gateway_keys` 表）与 `account.bin`（0600），**无 safeStorage / keytar / Keychain 依赖** | `store.mjs`、`cloud-session.mjs`、提交 eaf5f6e |

### 2.2 打包与分发（Windows 正式发布 + Mac 内部 DMG/更新）

- **package.json `build` 段（`package.json:35-69`）**：
  - 通用：`appId: com.inkstone.write`、`productName: Inkstone`、`artifactName: Inkstone-Setup-${version}-${arch}.${ext}`、`asar: true`、`extraResources: builtin-key.json`、`files: ["src/**/*", "!src/model-access/*-stub.mjs", "!src/project/example-project.js", "package.json"]`（`design/` 不进包）、输出 `dist`。
  - `win`（`:55-59`）：`target: nsis`、`icon: design/icon/inkstone.ico`、`forceCodeSigning: false`。
  - `nsis`（`:60-68`）：`oneClick: false`、`perMachine: false`、`allowToChangeInstallationDirectory: true`、`runAfterFinish: true`、`shortcutName: 纸间Inkstone`、`uninstallDisplayName`、`include: installer.nsh`。
  - `mac` 配置已落地（默认 dmg、ad-hoc、不公证，`artifactName: Inkstone-${version}-mac-${arch}.${ext}`），见 §3.2；仍不配置 `publish`、`linux`，Windows 侧 `artifactName` 保持原样。
- **Windows 构建脚本**：`npm run dist:win`（`package.json:27`）= `check-builtin-key.mjs && install-electron && node tools/build/dist-win.mjs`。`tools/build/dist-win.mjs` 三步：① electron-builder `--win nsis --x64` 产出内层 NSIS；② 组装 `installer/`「晨读」安装向导外壳；③ `--win portable` 打外层单文件，产出 `dist/Inkstone-Setup-<version>-x64.exe`。**这套流程在内部 Mac 版中完全不需要移植。**
- **Windows 专属安装逻辑**：`build/installer.nsh`（快捷方式保留/更名、Shell 通知、卸载）、`installer/core.mjs`（盘符/UNC 路径、`%LOCALAPPDATA%\Programs\Inkstone`、NSIS `/S /D=`、`reg query` 解析）、`installer/main.mjs`（`reg.exe` 查旧安装目录、按盘符取剩余空间、拉起内层 exe）、`installer/renderer/*`。**全部不适用于 macOS，可跳过。**
- **签名**：Windows 安装包未签名（`forceCodeSigning: false`，README 明说）。内部 Mac 版沿用「不签名」思路，不需要证书与公证。
- **更新/发布（自研，不用 electron-updater；2026-12-25 已支持 Mac）**：
  - Windows 继续读取 `https://cnb.cool/Holly-Cloud/Inkstone/-/git/raw/main/update/latest.json`（旧 Windows 客户端与 `Inkstone-Setup-<version>-x64.exe` 字段不变）；
  - Mac 读取独立清单 `https://cnb.cool/Holly-Cloud/Inkstone/-/git/raw/main/update/latest-mac.json`，只匹配 `platform=darwin` 与当前架构的 DMG（`Inkstone-<version>-mac-<arch>.dmg`，首批 arm64）；缺 Mac 资产/旧 Windows 清单优雅显示暂无 Mac 更新或已是最新，不误下 exe；
  - 下载到 `userData/updates`，校验 size + SHA-256；安装前再校验，Windows 用 `shell.openPath(exe)`，Mac 用 `shell.openPath(dmg)` 交给系统挂载并提示拖入「应用程序」覆盖、重新打开（未签名/未公证首次仍需右键「打开」）；不做静默自动安装；
  - 发布工具 `tools/release/make-latest.mjs`、`publish-cnb.mjs` 保留 Windows 默认流程，新增 `--mac --arch arm64` 上传 DMG 并生成/推送 `update/latest-mac.json`（`--dry-run` 不打印令牌）；`update/latest.json` 是冻结的旧 GitHub 清单。
- **图标资源**：`design/icon/inkstone.ico`、`inkstone-icon-1024.png`、`inkstone-icon-512.png`；**没有 `.icns`**（路径 B 可用 electron-builder 从 1024 PNG 自动转，见 §4）。
- **协议 / 单实例 / 托盘**：
  - 无 OS 级深链协议注册；`zhijian://` 只是应用内部自定义 scheme（`main.mjs:44`、`:889-900`），无需 Info.plist URL Types；
  - 无托盘、无 Dock 菜单/角标、无任务栏跳转列表/覆盖图标、无登录项设置；
  - 单实例 `app.requestSingleInstanceLock()`（`main.mjs:836-838`）。

### 2.3 数据目录与存储现状

- **userData**：显式设为 `app.getPath('appData')/Inkstone`（`main.mjs:47-52`），Windows 下为 `%APPDATA%\Inkstone`；macOS 下 `appData` 是 `~/Library/Application Support`，因此数据目录为 **`~/Library/Application Support/Inkstone`**（与 Electron 默认 userData 一致）。`sessionData` 设为同目录。路径 A 与路径 B 共用同一数据目录。
- **数据目录变更检测**：状态文件 `inkstone-data-location.json` 放在 **appData 根**（`src/desktop/storage/data-location.mjs:10-15`；启动检查 `main.mjs:136-166`）。macOS 会落在共享的 `~/Library/Application Support/` 根下，可工作但不是最干净的位置。
- **存储**：`writing.sqlite`（WAL、STRICT 表、`user_version=2`、升级旁路快照 `.pre-v*.json`）；首次建库用 `writing.sqlite.init-*` 暂存 + `linkSync` 硬链接发布（`store.mjs:180-191`），中断恢复靠 `nlink/ino` 判断（`:193-211`）；`hasStoreEvidence` 只在 win32 做大小写折叠（`:168`）。
- **旁路文件**：`book-migration/`（旧书原文、索引、AI 读书缓存，临时文件 + rename）、`assistant/<projectId>.json`（临时文件 + rename）、`developer/settings.json` 与 `model-traces.json`（rename 重试 4 次，为 Windows 文件占用设计，`model-trace.mjs:17-27`）、`app-config.json`、`account.bin`（0600）。
- **无文件监听**（`fs.watch` 等无匹配）、**无外部命令调用**（`src/` 内 `child_process` 无匹配）。
- **试用隔离**：`--zhijian-trial` / `--zhijian-trial-profile=` / `ZHIJIAN_TRIAL_FALLBACK`，路径纯函数 `src/desktop/trial/paths.mjs` 的 `appDataDir` 已包含 darwin 分支（`:41-45`）。

### 2.4 平台耦合点证据清单（按内部使用前提重新分类）

> 分类口径：**确认阻塞** = 路径 A/B 都必须处理，否则 Mac 上功能异常；**需改造** = Mac 上能跑但需小改或真机验证；**仅路径 B 需要** = 只有打未签名包时才涉及；**可完全跳过** = Windows 专属的打包/发布/更新/NSIS 工作；**已兼容 / 待 Mac 验证** = 静态审计未发现平台硬编码，但仍需真机验证。

#### A. 确认阻塞（路径 A/B 都必须处理）

| # | 位置（文件:行） | 现状与影响 |
|---|---|---|
| A1 | `src/desktop/main.mjs` 全文无 `Menu.setApplicationMenu`（仅 `:826` 右键菜单 `Menu.buildFromTemplate(...).popup`） | Windows 下用 `autoHideMenuBar: true`（`:797`）隐藏默认菜单；macOS 菜单栏始终可见，会露出 Electron 默认菜单（含 Reload / Force Reload / Toggle Developer Tools，`Cmd+R` 会重载渲染进程），且缺少中文应用菜单/窗口菜单。macOS 上标准编辑快捷键通常依赖菜单里的 Edit roles。**必须自建菜单**。 |
| A2 | `src/desktop/main.mjs:803-821`（`close` 拦截 → `workspace:prepare-close` → 保存后 `current.close()`）、`:907`（`window-all-closed` 在 darwin 不退出）、`:905`（`activate` 重建窗口） | macOS `Cmd+Q` / 菜单 Quit 会触发 `app.quit()` → 窗口 `close` 被 `preventDefault` → 退出被取消；保存完成后 `current.close()` 只关窗，因 darwin 不退出而停在 Dock，退出意图丢失。**必须区分「关窗」与「退出」**，并按平台分支避免影响 Windows。 |
| A3 | `tools/trial-launch.mjs:8-9` | `trialBinary` 非 win32 返回 `node_modules/electron/dist/electron`；macOS 实际是 `dist/Electron.app/Contents/MacOS/Electron`。影响 `npm run trial`、`tests/e2e/trial-e2e.mjs:24` 及依赖它的 E2E。（普通 `npm run desktop` 走 electron 包导出路径，不受影响。） |
| A4 | `tests/e2e/data-dir-change-e2e.mjs:16,41` + `tests/e2e/data-dir-dialog.ps1`；`tests/e2e/trial-e2e.mjs:56,220`；`tests/e2e/formal-production-e2e.mjs:168`；`tests/e2e/migration-evidence.mjs:17`；`tests/nsis-shortcut.test.mjs:12,21-22,99,124` | 测试依赖 PowerShell、`taskkill`、Windows UI Automation（`.ps1`）、`Expand-Archive`、NSIS 缓存。macOS 上这些用例必然失败。**最小处理**：只在 Mac 上实际要跑的用例替换为跨平台 helper；其余平台条件 skip（见 §6.1）。 |

#### B. 需改造（Mac 上能跑，但需小改或真机验证）

| # | 位置（文件:行） | 现状与影响 |
|---|---|---|
| B1（已落地） | `src/desktop/update/manifest.mjs`、`config.mjs`、`main.mjs`、`update/manager.mjs`、`workbench.js`、`tools/release/*` | 已支持 Mac 应用内更新：独立清单 `update/latest-mac.json` 按 `darwin-<arch>` 选 DMG，下载校验后 `shell.openPath(dmg)` 打开并提示拖入「应用程序」；缺 Mac 资产优雅显示暂无 Mac 更新；Windows 旧清单与行为不变。Mac 真机需验证出包、真实下载与挂载。 |
| B2 | `src/desktop/storage/clear-data.mjs:88`（及 `:85` 大小写折叠） | 只跳过 win32 的 `lockfile`。macOS 在 `requestSingleInstanceLock()` 后会于 userData 生成 `SingletonLock` / `SingletonSocket` / `SingletonCookie`，scope=`all` 时会被当作未知条目删除。应在 darwin 同样跳过 `Singleton*`。 |
| B3 | `src/desktop/main.mjs:797` | 默认窗口 `1440×960`，未按 `screen.getPrimaryDisplay().workAreaSize` 收敛；13 英寸 MacBook 逻辑高度 800/900，减去菜单栏与 Dock 后可能放不下。建议启动时按工作区收敛或下调默认高度。 |
| B4 | `src/desktop/trial/paths.mjs:30-33`、`data-location.mjs:23` | `samePath` / `sameName` 只对 win32 做大小写折叠；macOS 默认 APFS 大小写不敏感但保留大小写，理论上可能把仅大小写不同的路径判为不同。需真机验证，必要时 darwin 也折叠或改用 `realpath`。 |
| B5 | `src/desktop/trial/files.mjs:25-36` | 用 `realpathSync.native(next)` 与 `samePath(next)` 比对，macOS 上 `/var`、`/tmp` 是符号链接（真实路径 `/private/var`、`/private/tmp`）；若工作区或临时目录在此类路径下会被判为 link。建议把仓库放在 `~/Documents` 等真实路径下。另 `:36` 直接读 `process.platform` 而非入参 `platform`。 |
| B6 | `src/desktop/storage/data-location.mjs:10-15` | 状态文件写到 appData 根（macOS：`~/Library/Application Support/inkstone-data-location.json`，与其他应用共享目录）。建议迁到 appData 下独立子目录并兼容读取旧位置（非必须）。 |
| B7 | `src/desktop/storage/store.mjs:180-211`、`migration-sidecar.mjs:24-29`、`app-config.mjs:45-48`、`assistant-session.mjs:23-24` | 硬链接发布（APFS 支持，预期可用）、`nlink/ino` 中断恢复、临时文件 + rename 覆盖、0600 权限。POSIX 下 rename 覆盖更稳，但 `.init-*` 中断恢复、WAL、`nlink===2n` 判断需在 macOS 真机验证。 |
| B8 | `src/workspace/ui/tokens.css:60-61` 及各 CSS | 字体栈已列 PingFang SC / Songti SC，但字重、行高、换行、等宽字体回退与 Windows 不同；E2E 有依赖布局度量的断言（如 `tests/e2e/desktop-smoke.mjs:257-259`）。需真机走查排版。 |
| B9 | `page-shell.css:46`、`manuscript.css:6,25`、`styles.css:101,233-234,708` 等 | 滚动条用 `scrollbar-width: thin` 与个别 `::-webkit-scrollbar`；macOS 默认覆盖式滚动条，样式可能不生效或外观不同，需走查。 |
| B10 | README、AGENTS.md | 其中「Windows 桌面写作工作台 / Windows x64 / 未签名安装包」表述需补一句 Mac 内部使用说明（可选，不影响功能）。 |

#### C. 仅路径 B（打未签名 / ad-hoc 包）需要

| # | 位置 | 改造点 |
|---|---|---|
| C1 | `package.json` | 新增 `mac` 配置：`target: ["zip"]`（或加 `dmg`）、`artifactName` 覆盖（如 `Inkstone-${version}-mac-${arch}.${ext}`）、`category`、`icon`；**不配置** `notarize`、`entitlements`、`entitlementsInherit`。新增 `dist:mac` 脚本（`check-builtin-key.mjs && install-electron && electron-builder --mac`）。 |
| C2 | `design/icon/`、`package.json` | 配置 `mac.icon` 指向 `design/icon/inkstone-icon-1024.png`（electron-builder 26 可自动转 icns），或预生成 `.icns`。 |
| C3 | 构建命令 | 签名策略：`mac.identity: null`（跳过签名）或 `identity: "-"`（ad-hoc 临时签名）；**同时设 `hardenedRuntime: false`**（不公证时不需要 Hardened Runtime / entitlements；官方文档也提示未签名 + Hardened Runtime 可能启动失败）。无需 `CSC_*` / `APPLE_*` 环境变量。详见 §4.3。 |

#### D. 可完全跳过（Windows 专属，内部 Mac 版不做）

- Apple Developer Program 账号、Developer ID Application 证书、`notarytool` 公证与 stapler、`spctl` 公证校验；
- Mac App Store：`mas` target、App Sandbox / entitlements、审核与隐私材料；
- electron-updater / Squirrel.Mac / `latest-mac.yml` 静默自动更新（应用内检查更新与 Mac 清单/发布脚本已在 2026-12-25 落地，见 §2.2）；
- 公开分发渠道与发布页（内部更新使用 CNB Release 与 `update/latest-mac.json`，已支持）；
- NSIS / `build/installer.nsh` / `installer/*`「晨读」安装向导的 Mac 化；
- 签名/公证 CI workflow、universal 包（除非目标里同时有 Intel Mac）；
- Windows 的 `dist:win`、`npm run preview:installer`、`nsis-shortcut` / `installer-wizard` 测试（保持现状即可）。

#### E. 已兼容 / 待 Mac 验证

| # | 位置（文件:行） | 现状与说明 |
|---|---|---|
| E1 | `src/desktop/main.mjs:44,889-900` | 自定义 scheme `zhijian://workspace/` 通过 `protocol.registerSchemesAsPrivileged` + `protocol.handle` 提供资源；跨平台，不依赖 OS 深链注册。需验证 macOS 下加载与 CSP 行为。 |
| E2 | `src/desktop/main.mjs:836-838,905,907` | 单实例锁、`second-instance`、`activate` 重建窗口、`window-all-closed` 已有 darwin 分支；Finder 再次打开通常触发 `activate`。需验证聚焦/重建窗口。 |
| E3 | `src/desktop/main.mjs:797-802`、`src/workspace/` | 未使用 frameless / 自绘标题栏 / `-webkit-app-region`（src 内无匹配），使用系统原生标题栏；macOS 为交通灯 + 独立标题栏，不与顶部 UI 重叠。需真机看标题栏高度与内容安全区。 |
| E4 | `src/desktop/edit-menu.mjs`、`main.mjs:824-826` | 右键菜单用 Electron role（undo/redo/cut/copy/paste/selectAll），跨平台可用；中文标签。macOS 下无 Services/拼写子菜单，属可选增强。 |
| E5 | `main.mjs:187,441,446`；`workbench.js:3930` | 主进程 `clipboard.writeText` 跨平台；渲染层 `navigator.clipboard.writeText` 只在无桌面桥的浏览器回退分支。 |
| E6 | `main.mjs:233,260,273,362,501` | `dialog.showOpenDialog` / `showSaveDialog` 与 filters 跨平台；macOS 下 `title` 不显示（仅外观差异）。 |
| E7 | `main.mjs:259` | 导出文件名过滤 Windows 非法字符，在 macOS 上无害（略保守）。 |
| E8 | `main.mjs:249`（`shell.openExternal`） | 浏览器迁移打开默认浏览器，跨平台。 |
| E9 | `src/workspace/ui/tokens.css:60-61` | 字体栈已把 PingFang SC / Songti SC 放首位（macOS 自带）。 |
| E10 | `trial/files.mjs:23-34`、`migration-sidecar.mjs:66`、`data-location.mjs:20` | 路径全部用 `node:path`；`src` 内无 `C:\`、`%APPDATA%` 硬编码；Windows 非法字符校验均显式限定 `win32` 或只作用于目录名。 |
| E11 | `src/` 全局 grep | 无 `fs.watch`、无 `child_process`、无 `Tray`、无 `Notification`、无 `globalShortcut`、无登录项/任务栏覆盖图标代码。 |
| E12 | `main.mjs:886-887` | 权限处理器默认全部拒绝；应用不需要摄像头/麦克风/定位等 TCC 权限，预期不会弹系统隐私授权。 |
| E13 | `store.mjs:2` | `node:sqlite` 为 Electron 45 内置 Node 24.22 的模块，与平台无关；WAL/STRICT 行为需在 macOS 实测。 |
| E14 | `store.mjs`、`cloud-session.mjs` | 凭据明文存 SQLite / 0600 JSON，无 Keychain / safeStorage 依赖，不会出现钥匙串访问弹窗。 |
| E15 | `main.mjs:889-900`、`builtin-key.mjs:15-18` | 路径 A 开发态从仓库根读 `builtin-key.json`（需本机已有该文件，被 `.gitignore` 排除，不随仓库分发）；路径 B 打包态从 `process.resourcesPath` 读 → `Inkstone.app/Contents/Resources/builtin-key.json`，与 `extraResources` 落点一致。 |
| E16 | `main.mjs:800`、`preload.cjs` | `contextIsolation: true, sandbox: true, nodeIntegration: false`；preload 只用 `electron` / `process.argv`，兼容 Electron 45 沙箱 preload 收紧（移除 Buffer/events/timers/url shim）。 |
| E17 | `main.mjs:46,797` | `app.setAppUserModelId` 为 Windows 专用（macOS 无害 no-op）；`autoHideMenuBar` 为 Windows/Linux 专用（macOS 无害 no-op，但需自建菜单，见 A1）。 |
| E18 | `main.mjs:173-178`、`clear-data.mjs` | 清数据除 B2 外均为通用 fs 操作；`app.relaunch() + app.exit(0)` 在 macOS 可用，需验证重启后清除生效。 |
| E19 | `src/desktop/trial/paths.mjs:41-45` | `appDataDir` 已含 darwin 分支（`~/Library/Application Support`）。 |

### 2.5 测试与 QA 现状

- **`npm test`**（`package.json:16`）跑 `tests/*.test.mjs`（700+ 项单元/集成，全部用桩与合成夹具，不调真实模型）。与平台相关的文件：
  - `tests/nsis-shortcut.test.mjs`：Windows 缓存里的 `makensis.exe` / `WinShell.dll` / 注册表 / PowerShell；非 win32 时第二条用例 `skip`，第一条仍断言 `package.json` 的 `build.nsis` 配置。**内部 Mac 版不需要改，Mac 上整体 skip 即可。**
  - `tests/installer-wizard.test.mjs`：纯函数但只覆盖 Windows 路径/NSIS 参数/注册表解析（`:24-52`）。**Mac 上可整体 skip。**
  - `tests/trial-guard.test.mjs`：显式传 `platform: 'win32'`（`:67,100` 等 38 处），在 Mac 上仍测的是 win32 语义；可补充少量 darwin 断言（`appDataDir`、`samePath`）。
  - `tests/trial-launch.test.mjs`：junction/dir 已按平台分支（`:17`），但 `:60` 调 `tools/trial.mjs`，受 A3 影响。
  - `tests/store.test.mjs`、`tests/data-location.test.mjs`：硬链接/中断 fixture 与平台参数化，预期跨平台，需 Mac 实测。
- **桌面 E2E 脚本**（`package.json:17-25`）：`test:e2e`（review）、`test:e2e:rules`、`test:e2e:data`、`test:e2e:paste`、`test:e2e:home`、`test:e2e:update`、`smoke`；另有未挂脚本的 `tests/e2e/*.mjs`（trial、formal-*、migration-*、assistant、change-log、task-center、model-* 等）。共享 helper `tests/e2e/helpers/desktop-session.mjs:134-136` 已做非 win32 分支（force 停止用 `SIGKILL`）；其余多为 Playwright `_electron`，跨平台。
- **Windows 依赖清单**（证据见 A4）：PowerShell、`taskkill`、`data-dir-dialog.ps1`（UI Automation）、`Expand-Archive`、NSIS 缓存。`tests/e2e/desktop-data-e2e.mjs` 支持传入打包程序路径，路径 B 下传 `Inkstone.app/Contents/MacOS/Inkstone`。
- **CI**：仓库没有 `.github/workflows`；内部少数人使用**不需要**新建 macOS CI 或签名发布流水线。
- **macOS 专属测试**：内部使用不做公证/签名校验、DMG 安装测试、Gatekeeper 自动化；只做 §6.2 的最小冒烟。

---

## 3. Mac 版改造清单（内部使用版）

> 2026-12-25 状态：§3.1 的代码适配与 §3.2 的 mac 构建配置已在 Windows 侧落地并有测试覆盖；下表原文保留为改造依据，标「已落地」的项仍需 Mac 真机验证，未标项以待做/可选为准。

### 3.1 必须（路径 A 就需要）——代码适配已落地，待 Mac 真机验证

| 域 | 改造点 | 关键位置 | 验收标准 |
|---|---|---|---|
| 应用菜单与生命周期 | 新增 macOS Application Menu（App / Edit / View / Window / Help；Edit 含 undo/redo/cut/copy/paste/selectAll roles；生产环境不提供 Reload/DevTools，或仅开发态保留）；退出意图：`before-quit` 标记 + 保存完成后真正 `app.quit()`；`activate` 聚焦已有窗口。**按平台分支，Windows 行为不变。** | `src/desktop/main.mjs`（新增菜单模块、`:803-821`、`:836-908`） | `Cmd+Q` 弹出保存流程，保存后应用真正退出；点红点仅关窗、应用留 Dock，点 Dock 重建窗口；菜单栏无 Reload/DevTools 泄露；`Cmd+C/V/X/Z/A` 正常；Windows 现有测试通过 |
| 更新入口（已支持） | macOS 创建 updateManager，读取 `update/latest-mac.json`、只选当前架构 DMG，下载校验后打开 DMG 并提示拖入 Applications；高级设置底栏显示「检查更新」并复用既有更新面板/状态机；未知平台仍显示不支持 | `src/desktop/platform/darwin.mjs`、`main.mjs`、`update/*`、`workbench.js`、`update-notes.mjs` | Mac 显示「检查更新」与「打开 DMG」，不误下 exe；Mac 真机下载/挂载待验证；Windows 更新回归通过 |
| 试用启动器 | `trialBinary` 按平台返回正确二进制：darwin 为 `node_modules/electron/dist/Electron.app/Contents/MacOS/Electron` | `tools/trial-launch.mjs:8-9` | Mac 上 `npm run trial` 可启动；`trial-e2e` 能跑 |
| 清数据 | darwin 跳过 `SingletonLock` / `SingletonSocket` / `SingletonCookie`（与 win32 的 `lockfile` 同等处理） | `src/desktop/storage/clear-data.mjs:85-90` | Mac 上「清除数据」后重启，数据清空且不破坏运行中单实例文件 |
| 窗口尺寸 | 启动时按 `screen.getPrimaryDisplay().workAreaSize` 收敛（或默认 1280×820） | `main.mjs:797` | 13 英寸 MacBook 上窗口完整可见、按钮不被 Dock/菜单栏遮挡 |
| 测试最小平台化 | 只处理 Mac 上实际要跑的用例：`trial-e2e` / `formal-production-e2e` 的 `taskkill` 改为跨平台 kill；`migration-evidence` 的 `Expand-Archive` 换 Node/跨平台解压；`data-dir-change-e2e` 的 PowerShell UI Automation 在 Mac 上 skip（改手工验证）；`nsis-shortcut` / `installer-wizard` 在 Mac 上 skip | `tests/e2e/helpers/desktop-session.mjs`、`trial-e2e.mjs`、`formal-production-e2e.mjs`、`migration-evidence.mjs`、`data-dir-change-e2e.mjs`、`tests/nsis-shortcut.test.mjs`、`tests/installer-wizard.test.mjs` | Windows 上 `npm test` 与现有 E2E 不回退；Mac 上关键单测 + 冒烟可跑 |

### 3.2 仅路径 B（未签名 / ad-hoc 包）需要——配置已落地，真机出包待验证

| 域 | 改造点 | 验收标准 |
|---|---|---|
| mac 构建配置 | `package.json` 增 `mac`：`target: ["zip"]`（或加 `"dmg"`）、`artifactName: "Inkstone-${version}-mac-${arch}.${ext}"`、`category`、`icon`；`identity: null` 或 `identity: "-"`；`hardenedRuntime: false`；不写 `notarize` / `entitlements`。新增 `dist:mac` 脚本（`check-builtin-key.mjs && install-electron && electron-builder --mac`） | Mac 上 `npm run dist:mac` 产出 `.zip`（或 `.dmg`）与 `.app` |
| 图标 | `mac.icon` 指向 `design/icon/inkstone-icon-1024.png`（electron-builder 自动转 icns）或预生成 `.icns` | Dock/Finder 图标正常、圆角正确 |
| 产物验证 | 解压/挂载后把 `Inkstone.app` 拖进 Applications，右键「打开」或去隔离后启动；验证数据目录与内置密钥可读 | 目标 Mac 首次启动成功，功能与路径 A 一致 |

### 3.3 可完全跳过

- Developer ID 证书、`notarytool` 公证、stapler、`spctl` 公证校验、Apple Developer Program 账号；
- `hardenedRuntime` / entitlements 文件（不公证时不需要）；
- Mac App Store / `mas` / App Sandbox；
- electron-updater / Squirrel.Mac / `latest-mac.yml` 静默自动更新（应用内检查更新、打开 DMG 与 Mac 清单/发布脚本已支持）；
- NSIS / `installer.nsh` / `installer/*`「晨读」安装向导的 Mac 化；
- 签名 CI、公证 CI、universal 包（除非目标同时有 Intel 与 Apple Silicon 且只想要一个包）。

### 3.4 可选（不做也不影响内部使用）

- 数据目录状态文件迁到 appData 下独立子目录（`data-location.mjs:10-15`）；
- 开发态 Dock 图标 `app.dock.setIcon`（仅非打包，路径 A 下让 Dock 显示纸间图标而不是 Electron 图标）；
- 深链协议 / 文件关联 / 系统通知 / Dock 角标；
- 若以后想公开分发，再补 §4.6 保留的签名、公证与公开分发流程（应用内检查更新已支持）。

---

## 4. 两条最省事的可行路径与比较

> 共同前提：内部/少数人定制使用，不公证、不签名（或仅 ad-hoc）、不上架、无静默自动安装（应用内可检查更新、下载未签名 DMG 并打开后手动替换）。最低系统 macOS 13 Ventura（Electron 45 下限）。

### 4.1 路径 A：在目标 Mac 上从源码运行（推荐）

**做法**

1. 目标 Mac 安装 Node.js 24 LTS（或 26.x，与 Windows 开发环境一致即可）；
2. 把仓库放到 `~/Documents` 等**无符号链接**的真实路径（避免 `/var`、`/tmp` 触发试用路径检查）；
3. `npm ci`（`postinstall` 会自动下载 darwin 版 Electron 二进制；仓库根的 `builtin-key.json` 若需要内置密钥要单独放进去，它不进 git）；
4. `npm run desktop` 即启动（`electron .`，走 `src/desktop/main.mjs`）；日常定制直接改源码重启即可。

**优点**

- 零打包、零签名、零 Gatekeeper 处理（终端直接启动 Electron 二进制，不走 Finder 的隔离属性）；
- 改代码立即生效，最适合「少数人、频繁定制」；
- 数据目录仍是 `~/Library/Application Support/Inkstone`，与 Windows 用法一致；
- 不需要 Apple 账号、不需要 electron-builder 的 mac 配置。

**限制 / 注意**

- 使用者要会开终端、装 Node、`npm ci`；不适合完全不懂技术的人；
- 开发态 Dock 显示 Electron 图标（可选加 `app.dock.setIcon` 改善）；
- 每次改动要让使用者拉代码/同步文件（若使用者就是开发者则无成本）；
- 若仓库是从浏览器下载的 zip 解压而来，文件可能带 quarantine 属性，首次运行若被拦，可对仓库目录执行 `xattr -dr com.apple.quarantine <仓库路径>`（仅限信任来源）。

**工作量**：代码适配 3–5 人日 + Mac 真机最小验证 0.5–1 人日 + 交接/说明 0.5 人日 ≈ **4–7 人日**。

### 4.2 路径 B：在 Mac 上打未签名 / ad-hoc 临时签名包

**做法**

1. 在 Mac 上完成 §3.1 的代码改动后 `npm ci`；
2. 在 `package.json` 加 `mac` 配置（`target: ["zip"]`，需要安装盘体验再加 `"dmg"`；`artifactName` 如 `Inkstone-${version}-mac-${arch}.${ext}`；`icon` 指向 `design/icon/inkstone-icon-1024.png`）；
3. 签名策略二选一：
   - `mac.identity: null`：完全跳过签名；
   - `mac.identity: "-"`：ad-hoc 临时签名（不需要证书/账号）。
   两者都设 `hardenedRuntime: false`，**不配置** `entitlements` / `entitlementsInherit` / `notarize`；
4. `electron-builder --mac --zip`（或 `--dmg`；架构默认当前机器，可显式 `--arm64` / `--x64`）产出 `.zip`（或 `.dmg`）与 `.app`；
5. 把产物发给使用者：解压/挂载 → 把 `Inkstone.app` 拖进「应用程序」→ **首次启动右键（或按住 Control 点击）→「打开」→ 再确认「打开」**；或在终端执行 `xattr -dr com.apple.quarantine /Applications/Inkstone.app`。macOS 15 及以上若被拦，到「系统设置 → 隐私与安全性」底部点「仍要打开」。

**Apple Silicon 上的实际注意点**

- Apple Silicon 的 macOS 要求可执行代码至少有 ad-hoc 签名。Electron 预编译二进制自带 ad-hoc 签名，因此 `identity: null` 往往也能跑；但如果你改动了 bundle 内文件或遇到启动即退（如 `code signature invalid`、`killed: 9`），改用 `identity: "-"` 重新打包，或对生成的 app 执行 `codesign --force --deep --sign - Inkstone.app`。
- 不公证时**不需要** Hardened Runtime 与 entitlements；官方文档也建议跳过签名时同时关闭 `hardenedRuntime`，否则未签名 + Hardened Runtime 可能无法启动。
- ad-hoc 签名只表示「这个包没有损坏」，不代表任何身份；Gatekeeper 仍会在首次打开时要求手动放行，而且**每次重新打包后都要重新放行**。
- Intel Mac 用 `identity: null` 或 ad-hoc 都可以；若目标里同时有 Intel 与 Apple Silicon，分别按对应架构打包（默认当前机器架构），或只给 Intel 机器发 x64 包。

**优点**

- 使用者拿到的是 `.app`，不用装 Node/开终端，双击（首次右键打开）即可用；
- 不需要 Apple 账号、证书、公证、entitlements；一次配置后 `npm run dist:mac` 可重复出包。

**限制**

- Gatekeeper 首次拦截：必须右键「打开」或去隔离，且每次重新打包都要重新操作；
- 不做静默自动替换：每次更新仍需下载新 DMG、重新放行并拖入 Applications 覆盖运行；
- 包内要带 `builtin-key.json`（不进 git），分发时注意只发给信任的少数人（内含内置密钥，拿到包的人可解出）；
- 不做公证/签名校验，无法证明来源；不要投放到公开渠道。

**工作量**：代码适配 3–5 人日 + 打包配置与图标 0.5–1 人日 + Mac 真机打包/首次打开验证 0.5 人日 + 交接 0.5 人日 ≈ **5–8 人日**。

### 4.3 路径对比与推荐

| 维度 | 路径 A：源码运行 | 路径 B：未签名 / ad-hoc 包 |
|---|---|---|
| 适用对象 | 懂技术、需要频繁定制的少数人（含开发者本人） | 不想装 Node / 不开终端的使用者 |
| 前置 | Mac + Node + 终端 | Mac + 能操作终端的打包者；使用者只需会右键打开 |
| 首次使用 | `npm ci` → `npm run desktop` | 解压/挂载 → 拖入 Applications → 右键打开（或去隔离） |
| 改动后更新 | 同步代码/拉取即可 | 重新打包、重新分发、重新放行 |
| Gatekeeper | 终端启动，不涉及 Finder 隔离属性 | 首次右键打开或 `xattr` 去隔离 |
| 签名/公证/账号 | 无 | 无（ad-hoc 可选） |
| 包体 | 无 | zip 约 100–200 MB 级（Electron 应用） |
| 估算 | **4–7 人日** | **5–8 人日**（含与 A 共用的代码适配） |

**推荐**：**先做路径 A**（先拿到可用的 Mac 内部版，代码改动一次到位）；当确实有非技术使用者要接手时，再在同一套代码改动之上加路径 B（只多出打包配置、图标与一次真机打包验证）。不要一开始就做签名、公证、DMG 美化或 App Store；应用内检查更新已按 DEC-2026-12-25 落地为打开未签名 DMG 后手动替换。

### 4.4 不照搬对外分发方案（明确不做）

| 对外分发才需要 | 本前提下 |
|---|---|
| Apple Developer Program（$99/年）、Developer ID Application 证书 | **不需要** |
| `hardenedRuntime: true` + entitlements（allow-jit 等） | **不需要**（不公证时关闭即可） |
| `notarytool` 公证、stapler 装订、`spctl` 公证校验 | **不需要** |
| DMG 背景图/Applications 快捷方式/签名校验 | **不需要**（内部 DMG 保持默认外观） |
| 静默自动更新（electron-updater / Squirrel.Mac / `latest-mac.yml`） | **不做**；应用内检查更新、下载校验与打开 DMG 已支持（用户手动拖入 Applications） |
| Mac App Store（`mas`、App Sandbox、审核） | **不做** |
| universal 包、公开分发页 | **不需要**（内部更新用 CNB Release 与 Mac 清单；除非同时覆盖 Intel 且想单包） |
| macOS 签名 CI / 公证 CI | **不需要** |

### 4.5 外部事实核查表（保留来源；标注在本前提下是否适用）

> 2026-12-22 实际检索/打开；版本、价格与政策可能变化。原规划中的签名/公证/上架事实保留作备查，**本前提不执行**。

| 事项 | 核查结论 | 本前提是否适用 | 来源 |
|---|---|---|---|
| Electron 45 版本栈 | Chromium 156.0.8078.48、Node v24.22.0、V8 15.6 | 适用 | <https://www.electronjs.org/blog/electron-45-0> |
| Electron 45 最低 macOS | **macOS 13 Ventura+**（Electron 44 起移除 macOS 12 支持，「macOS 13 (Ventura) or later will be required to run Electron v44.0.0 and higher」） | 适用 | <https://www.electronjs.org/docs/latest/breaking-changes>、<https://releases.electronjs.org/release/v44.0.0> |
| Electron 45 沙箱 preload 变更 | 移除 `Buffer` / `setImmediate` / `events` / `timers` / `url` shim；本项目 preload 只用 `electron` 与 `process.argv`，不受影响 | 适用 | <https://www.electronjs.org/blog/electron-45-0>、<https://www.electronjs.org/docs/latest/breaking-changes> |
| electron-builder macOS 目标与架构 | 默认 target 为 `dmg` + `zip`；支持 dmg/zip/pkg/mas 等；架构 x64/arm64/universal；`appId` 即 `CFBundleIdentifier`；`hardenedRuntime` 默认 true；`identity: null` 跳过签名、`identity: "-"` ad-hoc（仅能在构建机运行） | 仅路径 B 参考 | <https://www.electron.build/v26/docs/mac> |
| electron-builder 图标 | macOS 接受 `.svg`/`.png`/`.icns`/`.icon`，最低 512、建议 1024，可自动转 icns | 仅路径 B | <https://www.electron.build/v26/docs/features/icons-and-images> |
| electron-builder 对未签名与 Hardened Runtime 的提示 | 跳过签名时应同时 `hardenedRuntime: false`，否则未签名 + Hardened Runtime 可能无法启动 | 路径 B 参考 | <https://www.electron.build/v26/docs/mac> |
| 代码签名要求 | 站外公开分发需 `Developer ID Application` 证书 + 公证（macOS 10.15+），Gatekeeper 只认 Apple 签发证书 | **不适用**（不公开发布） | <https://www.electron.build/v26/docs/features/code-signing/> |
| 公证配置与 entitlements | `mac.notarize: true` + `hardenedRuntime: true` + entitlements；Apple ID/API Key/钥匙串认证；`allow-jit`、`allow-unsigned-executable-memory` | **不适用** | <https://www.electron.build/v26/docs/notarization/> |
| Apple 公证工具 | `altool` 自 2023-11-01 起不再用于公证，改用 `notarytool` | **不适用** | <https://developer.apple.com/documentation/technotes/tn3147-migrating-to-the-latest-notarization-tool> |
| Apple 公证说明与常见问题 | 公证不是 App Review；需 Developer ID 证书、签名后不能再改 bundle | **不适用** | <https://developer.apple.com/documentation/Security/notarizing-macos-software-before-distribution>、<https://developer.apple.com/documentation/Security/resolving-common-notarization-issues> |
| Apple Developer Program | 需注册并加入；electron-builder 文档标明 $99/年 | **不需要** | <https://developer.apple.com/programs/enroll>、<https://www.electron.build/v26/docs/notarization/> |
| 自动更新（electron-updater） | macOS 自动更新必须签名；`zip` target 是 Squirrel.Mac 必需（否则 `latest-mac.yml` 无法生成） | **不做** | <https://www.electron.build/v26/docs/features/auto-update/> |
| Mac App Store（Electron） | 需 Apple Distribution 证书、App Sandbox（资源访问受限）、提审 | **不做** | <https://www.electronjs.org/docs/latest/tutorial/mac-app-store-submission-guide> |
| 跨平台构建限制 | electron-builder 多平台文档提示不要指望在单一平台构建所有平台；macOS 工具链（`codesign`/`notarytool`）只在 macOS 可用 | 仅路径 B 在 Mac 上打包 | <https://www.electron.build/v26/docs/features/multi-platform-build/> |
| GitHub Actions macOS runner | `macos-13` 进入弃用；Intel 用 `macos-15-intel`（至 2027-08）；arm64 有 macos-14/15/26 | 可选（内部使用不强制 CI） | <https://github.com/actions/runner-images/issues/13045> |

---

## 5. 最小路线图（内部使用版）

> 工作量为估算，假设 1 名熟悉本仓库的工程师执行，且可随时使用目标 Mac。**不做签名公证、上架与正式发布。**

### 步骤 1：代码适配（已完成，Windows 侧测试通过）——约 3–5 人日

- **目标**：Mac 上功能可用，Windows 行为不变。
- **任务**：§3.1 全部：应用菜单与 `Cmd+Q` 退出链路（按平台分支）、macOS 应用内更新（2026-12-25 改为启用：独立 Mac 清单、DMG 校验与打开）、`trialBinary` 修正、清数据跳过 `Singleton*`、窗口尺寸收敛、测试最小平台化；顺手补少量 darwin 单元测试（`appDataDir`、`samePath`、clear-data 跳过逻辑）。
- **验收**：Windows 上 `npm test` 与现有 E2E 通过；新增/修改的 darwin 分支单测通过；Mac 上菜单栏无 Reload/DevTools，`Cmd+Q` 保存后真正退出，红点关闭后留 Dock 且可点 Dock 重建窗口。
- **依赖**：无（可在 Windows 上先写完代码，再到 Mac 验证）。

### 步骤 2：Mac 真机最小验证（必须，待做）——约 0.5–1.5 人日

- **目标**：在目标 Mac 上确认路径 A 可用，记录真机问题。
- **任务**：装 Node → `npm ci` → `npm run desktop`；按 §6.2 最小冒烟清单走一遍；运行 Mac 上要跑的关键单测/冒烟；记录字体、滚动条、标题栏、输入法、窗口尺寸问题并修（如超出 0.5 人日，计入步骤 1 的 3–5 人日缓冲）。
- **验收**：§6.2 清单全部通过；无阻塞性缺陷；数据目录为 `~/Library/Application Support/Inkstone`。
- **依赖**：步骤 1；一台目标 Mac（arm64 或含 Intel）。

### 步骤 3：可选——未签名 / ad-hoc 包（构建配置已落地，真机出包与首次打开待验证）——约 0.5–1 人日

- **目标**：产出可双击（首次右键打开）的 `Inkstone.app`（zip 或 dmg）。
- **任务**：§3.2：`mac` 配置（zip 优先，dmg 可选）、图标、`identity: null` 或 `"-"`、`hardenedRuntime: false`、`dist:mac` 脚本；在 Mac 上出包并在一台干净 Mac 上验证右键打开 / 去隔离后可用；写一页分发说明（首次打开方法、每次重打包需重新放行、不要外传）。
- **验收**：目标 Mac 上首次右键打开成功；数据读写正常；重启后数据仍在。
- **依赖**：步骤 1–2 完成；Mac 上可运行 electron-builder。

### 工作量汇总

| 范围 | 估算 |
|---|---|
| 路径 A（步骤 1 + 2） | **约 4–7 人日** |
| 路径 A + B（步骤 1 + 2 + 3） | **约 5–8 人日** |
| 对比原规划（含签名/公证/上架/自动更新） | 15–24 人日 → 修订后 5–8 人日，主要省去 Apple 账号等待、签名公证联调、更新平台化、发布通道与签名 CI |

---

## 6. 测试与最小验证计划

### 6.1 测试处理

| 测试 | Windows 依赖 | 内部 Mac 版处理 |
|---|---|---|
| `npm test` 单元/集成（700+） | 少量：`nsis-shortcut`、`installer-wizard`、`trial-guard` 的 win32 断言、`trial-launch` 的 `trialBinary` | `nsis-shortcut` / `installer-wizard` 在非 win32 整体 skip；补少量 darwin 断言；其余直接跑 |
| `trial-e2e` / `formal-production-e2e` / `migration-evidence` | `taskkill` / PowerShell `Expand-Archive` / 进程计数 | 改为跨平台 helper（`process.kill`、Node 解压）；只保证要跑的关键链路 |
| `data-dir-change-e2e` | PowerShell + UIAutomation（`data-dir-dialog.ps1`） | Mac 上 skip，改为手工验证一次「数据目录变更提示」（非必须） |
| `update-e2e` / `update-cnb` / `update-mac` | `update-e2e` 使用 Windows 清单夹具；`update-cnb` 为抓取/清单语义；`update-mac` 覆盖 Mac 清单、架构匹配、缺资产与打开 DMG 调用桩 | Windows 上全部可跑；Mac 真机再用实际 `latest-mac.json` 验证下载与挂载 DMG；E2E 在 Mac 上可 skip 或改夹具 |
| `smoke` / `home-e2e` / `review-e2e` 等 | 跨平台（Playwright `_electron`） | 抽跑 smoke + 1–2 条关键链路即可，不要求全量 |
| `desktop-data-e2e` | 可传打包程序路径 | 路径 B 下传 `Inkstone.app/Contents/MacOS/Inkstone` 跑一次 |

### 6.2 Mac 最小冒烟清单（手工或脚本）

1. `npm ci` 成功，`npm run desktop` 启动，窗口完整可见（不被 Dock/菜单栏遮挡）；
2. 新建作品 / 写入正文 / 保存 / 重启后内容仍在；`~/Library/Application Support/Inkstone/writing.sqlite` 存在；
3. 导入/导出 JSON 或 TXT（文件对话框正常）；
4. 菜单栏：中文应用菜单存在，无 Reload / Toggle Developer Tools；`Cmd+C/V/X/Z/A` 在输入框生效；
5. 右键菜单：剪切/复制/粘贴/全选正常；
6. `Cmd+Q`：弹出保存流程，保存后应用真正退出；点红点只关窗、应用留 Dock，点 Dock 图标重建窗口；
7. 更新入口：高级设置底栏显示「检查更新」，能查询 `update/latest-mac.json`；云端缺 Mac 资产/只有 Windows 清单时显示「暂无 Mac 更新」或已是最新；有 arm64 DMG 时可下载校验、显示「打开 DMG」并实际挂载，提示拖入 Applications/重新打开与首次右键打开；不出现下载/打开 exe；
8. 设置/模型线路页可打开，保存设置后重启仍在（不调用真实模型）；
9. 清除数据（可选，用隔离数据目录试）：重启后数据清空；
10. `npm run trial` 可启动（如使用试用入口）；
11. 中文输入法组合输入、字体/滚动条/标题栏无明显错位；
12. 路径 B 额外验证：解压/挂载 → 拖入 Applications → 右键打开成功；重新打包后再次右键打开成功。

### 6.3 CI

- 内部少数人使用**不需要** macOS CI、签名/公证流水线或发布 workflow。
- 可选：如果希望改代码后自动回归，可加一个最小的 GitHub Actions `macos-15`（arm64）任务跑 `npm ci` + `npm test` + 无签名 `electron-builder --mac --zip`；不是必须项。
- Windows 侧现有本地验证保持不变。

---

## 7. 需要用户拍板的问题（修订）

| # | 问题 | 选项 | 推荐 | 影响 |
|---|---|---|---|---|
| 1 | 目标 Mac 的 CPU 架构 | ① 只有 Apple Silicon（arm64）② 还有 Intel Mac（需要 x64） | 先确认实际使用者机器；**只有 arm64 就只做 arm64** | 决定路径 B 出几个包、是否要 `--x64` 验证；路径 A 不受影响（每台机器自行 `npm ci`） |
| 2 | 目标 Mac 的系统版本 | ① 都在 macOS 13 Ventura 及以上 ② 有人还在 macOS 12 | **macOS 13+**（跟随 Electron 45）；若真有 macOS 12 再评估是否降 Electron（不推荐） | 决定 Electron 版本与是否要额外兼容工作 |
| 3 | 由谁在 Mac 上构建/运行 | ① 使用者自己会开终端装 Node（路径 A）② 你/开发者在 Mac 上打包后发过去（路径 B）③ 两者都要 | **先 A，后按需补 B** | 决定是否做 §3.2 打包配置与图标 |
| 4 | 可接受的使用方式 | ① 源码运行（需要 Node/终端）② 未签名 `.app` 首次右键打开/去隔离 ③ 都可接受 | 若使用者懂技术选 ①；否则选 ② | 决定路径与交接文档内容 |
| 5 | 定制频率与同步方式 | ① 改一次发一次包/同步一次代码 ② 使用者自己拉代码重启 ③ 很少改动 | 按实际频率；不需要做静默自动安装（应用内检查更新与 DMG 已支持） | 影响是否需要简化「更新提示」或分发脚本 |

---

## 8. 风险与验证边界

### 8.1 Windows 上无法验证的内容（必须在目标 Mac 上验证）

- `npm ci` 后 Electron darwin 二进制与 `postinstall` 行为；
- `node:sqlite` 在 Electron 45 macOS 的可用性，WAL / 硬链接发布 / `.init-*` 中断恢复；
- `npm run desktop` 启动、`zhijian://` 协议、preload 沙箱、权限处理器；
- 菜单栏（自定义菜单、无 Reload/DevTools）、`Cmd+Q` 保存后退出、红点关窗留 Dock、`activate` 重建、`Cmd` 快捷键、右键菜单、中文输入法；
- 字体/排版/滚动条/标题栏/最小窗口/多显示器；
- 清数据 + `app.relaunch()`；
- 试用启动器（`npm run trial`）；
- 路径 B 的 `npm run dist:mac` 出包、ad-hoc/未签名在 Apple Silicon 上启动、首次右键打开或去隔离；
- arm64 与 x64 各自真机（若都有）；
- macOS 13 / 14 / 15 / 26 各版本基本可用性。

### 8.2 风险表（内部使用版）

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| 未签名/未公证包被 Gatekeeper 拦截 | 高（路径 B） | 低（可手动放行） | 分发说明写明右键「打开」或 `xattr` 去隔离；或直接用路径 A |
| Apple Silicon 上 `identity: null` 启动异常 | 低-中 | 低 | 改用 `identity: "-"`（ad-hoc）重新打包，或 `codesign --force --deep --sign -` |
| 每次定制都要重新打包/重新放行 | 中（路径 B） | 低 | 优先路径 A；把 `dist:mac` 脚本化；必要时加一条简单分发说明 |
| 菜单/Cmd+Q 改造回归 Windows | 中 | 中 | 菜单与退出逻辑按平台分支；Windows 上跑 `npm test` 与关闭保存相关 E2E |
| Mac 误用错误平台资产或旧 Windows 清单 | 低 | 中 | Mac 独立清单只匹配 `darwin-<arch>` DMG，缺资产显示暂无；Windows exe 字段不作为 Mac 候选；单测与 Mac 冒烟第 7 条验证 |
| 字体/排版差异导致布局溢出或对齐断言失败 | 高 | 低 | 真机走查；布局断言只做最小集或参数化 |
| macOS 符号链接（/var、/tmp）与大小写影响路径保护 | 低-中 | 中 | 仓库放 `~/Documents` 等真实路径；必要时 realpath 归一化 |
| 内置密钥随未签名包流出 | 低-中 | 中 | 只发给信任的少数人；不公开发布；包内说明 |
| 未来改变主意要公开发布 | 低 | 中 | 本规划 §4.5 已保留签名/公证事实来源；届时再补 Developer ID、公证与公开分发流程（应用内更新与 Mac 清单已支持） |
| 未来 Electron 46+ 再抬 macOS 下限 | 低 | 低 | 锁定 Electron 版本；升级时复核 |

### 8.3 本次审计的验证边界

- 未在 macOS 上执行任何构建、安装、运行、打包、签名或公证命令；所有「已兼容」均为静态代码判断。
- 未修改正式应用源码或测试；未 commit、未 push；未覆盖工作区已有未提交改动；本次仅修订本规划文档。
- 未运行 `npm test` / E2E（本次为只读文档修订）。
- 外部资料截至 2026-12-22 检索/打开；版本、价格与政策可能变化。

---

## 9. 参考来源链接

- Electron 45 发布说明：<https://www.electronjs.org/blog/electron-45-0>
- Electron Breaking Changes（macOS 12 移除、沙箱 preload 变更）：<https://www.electronjs.org/docs/latest/breaking-changes>
- Electron v44.0.0 发布页：<https://releases.electronjs.org/release/v44.0.0>
- electron-builder macOS 配置与目标：<https://www.electron.build/v26/docs/mac>
- electron-builder 图标与图片：<https://www.electron.build/v26/docs/features/icons-and-images>
- electron-builder 代码签名（本前提不适用，备查）：<https://www.electron.build/v26/docs/features/code-signing/>
- electron-builder macOS 公证（本前提不适用，备查）：<https://www.electron.build/v26/docs/notarization/>
- electron-builder 静默自动更新（本前提不做，备查；应用内更新为自研清单 + 打开 DMG）：<https://www.electron.build/v26/docs/features/auto-update/>
- electron-builder 多平台构建：<https://www.electron.build/v26/docs/features/multi-platform-build/>
- Electron Mac App Store 提交指南（本前提不做，备查）：<https://www.electronjs.org/docs/latest/tutorial/mac-app-store-submission-guide>
- Apple：Notarizing macOS software before distribution（备查）：<https://developer.apple.com/documentation/Security/notarizing-macos-software-before-distribution>
- Apple：Resolving common notarization issues（备查）：<https://developer.apple.com/documentation/Security/resolving-common-notarization-issues>
- Apple TN3147：Migrating to the latest notarization tool（备查）：<https://developer.apple.com/documentation/technotes/tn3147-migrating-to-the-latest-notarization-tool>
- Apple Developer Program 注册（本前提不需要）：<https://developer.apple.com/programs/enroll>
- GitHub Actions runner images（可选 CI 参考）：<https://github.com/actions/runner-images/issues/13045>
