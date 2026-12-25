> 状态：已归档，仅作历史证据，不作为当前开发约束
> 原始日期：2026-12-12
> 归档日期：2026-12-25
> 当前依据：docs/发布更新说明.md（更新源为 CNB）
> 替代决定：无
> 说明：外部环境体检报告，涉及旧目录与旧推送准备，与当前仓库无关。 原文保持不变；如需更正，在此追加归档说明，不改写旧事实。

# GitHub 推送准备（体检报告）

> 体检时间：2026-12-12。范围：纸间 `C:\Users\Holly\Documents\Writing`、织星 `C:\Users\Holly\Documents\Starmix`、云服务端 `C:\Users\Holly\Documents\Cloud`。
> 本轮只读：未 push、未建远端、未打标签、未改历史、未安装任何工具、未提交。本文档是唯一新增文件。

## 一、工具链现状

| 项 | 现状 | 影响 |
| --- | --- | --- |
| git | 2.56.0.windows.2 | 够用 |
| gh CLI | **未安装**（`Get-Command gh` 无结果） | 建仓、改仓库设置、开 PR 只能在网页做；推送本身不受影响 |
| 凭据助手 | 系统级 `credential.helper = manager`（Git Credential Manager） | https 推送时会弹窗/浏览器登录，不必手输密码 |
| 全局身份 | **未设置** `user.name` / `user.email` | 只影响全局；各仓库用本地身份 |
| 纸间本地身份 | Holly `<379305497@qq.com>` | 与 qq 邮箱绑定的 GitHub 账号可正确归属 |
| 织星本地身份 | Holly `<holly@starmix.local>` | **占位邮箱**，GitHub 不会归属到任何账号，头像显示成无主提交 |
| 云服务端身份 | **无**（仓库里没有本地 user.name/email，全局也没有） | 首次 `commit` 会直接报 `Please tell me who you are` |
| 全局 `init.defaultBranch` | 未设置 | 新建仓库默认 `master`，与另两个仓库的 `main` 不一致 |

没有 gh 也能全部做完：https 用 GCM 登录，或配 SSH key 后 `git@github.com:` 推送；只是「建仓库、改可见性、开 PR」三步要作者在网页点。

> 说明：安装 gh 不在本轮范围，也不会自动装；需要的话由作者决定。

## 二、各仓库远端与体积现状

| | 纸间 Writing | 织星 Starmix | 云服务端 Cloud |
| --- | --- | --- | --- |
| remote | **无** | origin → `https://github.com/Holly-cloud/Starmix.git` | **无** |
| 默认/当前分支 | main | main | **master**（git init 默认，尚无提交） |
| HEAD | `7f55c08`（2026-12-12 02:20） | `20a5ddd`（2026-12-05 22:18） | 无（0 提交） |
| 提交总数 | 31 | 189 | 0 |
| tag | 无 | 13 个（`v0.1.1` … `v0.1.3.10`） | 无 |
| 工作区 | **脏**：2 改 + 2 新 | **脏**：18 改 + 3 新 | 全部 11 条未跟踪 |
| `.git` 体积 | 3.3 MiB（未打包，860 个松散对象） | **55.7 MiB**（3 个包，52.26 MiB） | 27 KiB |
| 被跟踪文件 | 187 个 / 2.55 MB | 2427 个 / 50.68 MB | 0 |
| 与远端差距 | 不适用（无远端） | 本地领先 `origin/main` **46 个提交**；落后 0 | 不适用 |

两点需要作者知道：

- 织星最后一次 fetch 是 2026-11-29，`origin/main` 是本地缓存。领先 46 个提交是相对这个缓存算的，**没有联网核对线上分支当前指向**；如果这期间网页上改过仓库，真实差距可能不同。
- 织星 55.7 MiB 的 `.git` 属正常历史（2400+ 文件的多次提交），没有超过 GitHub 仓库建议体积，不需要处理。

### 被跟踪文件中最大的几个

纸间（最大 372 KB）：

| 体积 | 文件 |
| --- | --- |
| 372,526 | design/icon/inkstone.ico |
| 128,041 | package-lock.json |
| 125,161 | src/workspace/workbench.js |
| 81,546 | design/icon/sketches/refine-02.png |
| 79,623 | design/icon/sketches/sheet-01.png |

织星（最大 991 KB）：

| 体积 | 文件 |
| --- | --- |
| 991,017 | scripts/fixtures/mock-clip.mp4 |
| 894,763 | vendor/ai-canvas/src/assets/images/bg/NeaBackgroundLanding.jpg |
| 642,185 | vendor/ai-canvas/src/assets/images/bg/6_saturn.png |
| 543,073 | vendor/ai-canvas/src/assets/images/bg/1_mercury.png |
| 472,623 | docs/architecture/architecture-redraw.png |

云服务端：无被跟踪文件。但磁盘上有 `releases/inkstone/stable/Inkstone-Setup-0.3.4-x64.exe` = **122,166,831 B（约 116.5 MiB）**，超过 GitHub 单文件 100 MB 硬限。它现在未被跟踪，`.gitignore` 也没挡它——`git add .` 会被 GitHub 直接拒绝。

## 三、推送前清单

### 必须做

**1. 云服务端 `.gitignore` 补 `releases/`（否则首次提交就被 GitHub 拒）**

- 做什么：在 `Cloud/.gitignore` 里加 `releases/`（或至少 `releases/**/*.exe`）。
- 为什么：`releases/` 里有 116.5 MiB 的安装包，超过 100 MB 硬限；同一个目录还随时间堆积历史安装包。安装包更适合放 GitHub Releases（附件不走 git 历史，单附件上限远高于 100 MB）或对象存储。
- 需要作者操作：**需要点头**。按本轮硬约束我没改文件，只列出来。

**2. 云服务端设置提交身份，否则第一次 commit 直接失败**

- 做什么：`git -C Cloud config user.name "…"` 和 `user.email "…"`，邮箱用 GitHub 账号绑定的那个。
- 为什么：仓库和全局都没有身份，`git commit` 会报错退出。
- 需要作者操作：**需要**。用哪个邮箱算账号决定，我不替你选。

**3. 织星把占位邮箱换成真实账号邮箱**

- 做什么：`git -C Starmix config user.email <GitHub 账号邮箱>`，之后新提交才归属到账号。
- 为什么：现在提交作者是 `holly@starmix.local`，GitHub 认不出这是谁，贡献图和头像都是空。已经产生的 189 个提交不必改写（改写历史属硬约束之外，也不推荐）。
- 需要作者操作：**需要**（邮箱需要作者提供）。

**4. 云服务端默认分支 `master` 改成 `main`**

- 做什么：首次提交前 `git -C Cloud branch -m main`（此时还没有提交，改起来零成本）。
- 为什么：另两个仓库都是 `main`，三仓统一后网页默认分支、CI 配置、文档里的命令都不用分叉。
- 需要作者操作：不用，是本地一条命令；但改分支名算动仓库结构，等你点头再动。

**5. 决定未提交改动怎么处理（三个仓库都要）**

- 纸间：`src/workspace/workbench.js`、`src/workspace/assets.mjs` 已改；`src/assistant/guide.js`、`tests/assistant-guide.test.mjs` 新增。
- 织星：18 个已改文件（涉及 asset、creation-canvas、platform、preload、qa、样式、`vendor/ai-canvas` 的 PINNED.md 与 ImageNode.tsx）+ 3 个新增（`docs/plans/cloud-integration.md`、`src/features/creation-canvas/renderer/ui/asset-image-switcher.tsx`、`src/platform/core/asset-image-events.ts`）。
- 云服务端：11 条全部未跟踪，等于首次提交就要把整个仓库塞进去。
- 为什么：推送会把这些一起带上线（如果先 commit）。是先提交再推、还是先 stash 只推已有历史，需要作者定；我看不出这些改动是否已经到了可提交的完成度。
- 需要作者操作：**需要**。

**6. 建两个远端仓库（纸间、云服务端）**

- 做什么：GitHub 网页新建空仓库（不要勾 README/gitignore/LICENSE，避免首推冲突），然后 `git remote add origin …` 并推送。
- 为什么：目前只有织星有 origin，另两个推不出去。
- 需要作者操作：**需要**（网页建仓要登录账号，我不能代登录，也不会自己建仓）。

**7. 织星推送那 46 个本地提交（以及 13 个 tag 是否一起推）**

- 做什么：确认 `origin/main` 线上状态后 `git push`；tag 用 `git push --tags` 单独决定。
- 为什么：46 个提交只在本地，别人看不到；tag 关系到历史版本能不能被检索。
- 需要作者操作：**需要**（push 属外发动作）。

**8. 首次推送的身份验证**

- 做什么：https 走 Git Credential Manager 浏览器授权；或生成 SSH key 加到 GitHub 账号。
- 为什么：本机没有 gh，没有已保存的 GitHub 令牌；凭据第一次必须作者本人过一遍。
- 需要作者操作：**需要**（登录、二次验证只有你能做）。

### 建议做

**9. `.gitignore` 的防御性补漏（三仓）**

- 纸间现有规则已覆盖 `.env`/`.env.*`（保留 `.env.example`）、`node_modules/`、`dist/`、`tests/artifacts/`、`/.tmp/`、`/.preview/`、`/.workbuddy/`、三个 trial 配置目录。缺的是：根级 `*.sqlite`、`*.sqlite-shm`、`*.sqlite-wal`、`*.sqlite.initialized`——现在没漏，是因为真库在 `%APPDATA%\Inkstone`，`.tmp/` 和 `tests/artifacts/` 又整目录忽略了；将来有人在仓库根跑一次应用就会漏。
- 织星现有规则覆盖 `data/*.db`(+shm/wal)、`data/media/`、`data/qa-*.png`、`node_modules/`、`dist/`、`dist-electron/`、`out/`、`release*/`、`.tmp/`、`resources/canvas/`、`userData/`、`.workbuddy/`、`.trae/`。缺 `.env*`：目录里目前没有 `.env`，但代码读厂商 key，将来漏一个就是事故。
- 云服务端现有只有 `data/`、`*.db`、`*.db-wal`、`*.db-shm`、`master.key`、`*.key`、`node_modules/`。缺 `releases/`、`.env`、`*.log`。
- 需要作者操作：逐条点头；我不擅自改。

**10. 加 `.gitattributes`（纸间、云服务端）**

- 为什么：只有织星有（`* text=auto eol=lf` + 二进制白名单）。另两个仓库是 Windows 本地开发，不加的话换人 clone 容易出现整文件 CRLF diff。
- 需要作者操作：点头即可，改动很小。

**11. 三仓都没有 LICENSE**

- 为什么：没有许可证等于「保留所有权利」，别人不能合法使用、修改、分发。如果要公开仓库，这条必须先定；如果全部 private，可以先不管。
- 需要作者操作：**需要**（选哪个许可证是作者决定，也可以选择不公开）。

**12. 仓库可见性：云服务端建议 private**

- 为什么：`config.json` 里有厂商网关地址（`cfgateway` → 一个第三方 API 域名）、服务清单与模型映射，`deploy/` 里有 nginx、systemd、备份与清理脚本。这些不是密钥，但把「后台怎么搭、走哪个上游」白送出去不合适。
- 需要作者操作：**需要**（建仓时勾选）。

**13. 纸间文档里 4 处本机绝对路径（可选清理）**

- 命中位置（只列位置，不含内容）：`docs/history/trial-rules-verification.md:1`、`docs/文笔质控对接方案.md:1`、`docs/正文前的准备清单.md:1`、`docs/起稿流水线对照.md:1`。
- 为什么：只是历史记录里的 `C:\Users\Holly\…` 路径，不含密钥、不含账号，公开也无实质风险；在意「仓库里不出现本机路径」就顺手换成相对路径。
- 需要作者操作：可选。

**14. 织星同样的 9 处绝对路径**

- 命中位置：`design/icon/_archive/v1/_build/scan-installers.cjs:1`、`design/novel-split-reference/studio-structure.md:1`、`design/wuxi-src/MANIFEST.json:1`、`design/wuxi-src/README.md:1`、`docs/decisions/adr.md`（3 处）、`docs/plans/borrowed-ideas.md:1`、`docs/plans/react-flow-implementation.md:1`、`docs/plans/theme-modes.md`（5 处）、`docs/plans/ui-redesign.md:1`。
- 为什么：同上；其中 `scan-installers.cjs` 是脚本里的硬编码路径，换机就跑不了，但不影响推送。
- 需要作者操作：可选。

**15. 推送前对历史做一遍密钥扫描（本轮未执行）**

- 为什么：本轮只核对了「当前被跟踪的文件」。历史提交里如果曾经提交过 `.env` 或密钥，即使后来删了，push 之后也随历史一起公开。三仓都没有「历史里曾有敏感文件」的已知记录，但没扫过就不算确认。
- 需要作者操作：不用，但需要另开一轮（或有 gh 时用 `gitleaks`/GitHub secret scanning）；我没有安装任何工具。

## 附：合规核对明细

| 检查项 | 纸间 | 织星 | 云服务端 |
| --- | --- | --- | --- |
| 真实 `.env` | 未跟踪，只有 `.env.example`（已跟踪，无值） | 未跟踪，磁盘上也没有 | 未跟踪，只有 `deploy/api.env.example` |
| 密钥类文件名 | 0 个 | 0 个 | `data/master.key` 被忽略，未跟踪 |
| 令牌内容命中 | 0 处 | 1 处，是 `modelCapabilityValidation.ts:22` 里**检测**密钥格式的正则本身，不是真密钥 | 无被跟踪文件；`config.json` 的 `adminTokenSha256` 为空串 |
| 真实作品库 | `writing.sqlite` 只在 `.tmp/` 与 `tests/artifacts/`（均整目录忽略、未跟踪）；落地库在 `%APPDATA%\Inkstone` | `data/*.db` 被忽略 | `data/app.db*` 被忽略 |
| `.tmp` | 忽略 | 忽略 | 无此目录 |
| `dist` 产物 | `dist/` 744 MB，忽略未跟踪 | `dist/`、`dist-electron/`、`out/`、`release*/` 忽略 | 不适用；但 `releases/` 未忽略（见必须做 1） |
| `node_modules` | 忽略 | 忽略（含 `vendor/ai-canvas/node_modules`） | 忽略 |
| 超过 100 MB | 无 | 无 | **有：`releases/inkstone/stable/Inkstone-Setup-0.3.4-x64.exe` 116.5 MiB（未跟踪）** |
| 超过建议 50 MB | 无 | 无 | 同上 |

最大被跟踪文件：纸间 372,526 B，织星 991,017 B，云服务端无——都不需要 LFS。
