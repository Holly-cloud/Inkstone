# DEC-2026-12-22-dual-platform-thin-adaptation Windows 正式发布 + macOS 内部定制薄适配

- 编号：DEC-2026-12-22-dual-platform-thin-adaptation
- 日期：2026-12-22
- 状态：已实施（代码层）/ Mac 真机验证待做
- 范围/例外：Mac 版只给极少数人内部定制使用，不投放市场；不需要 Apple Developer 账号/公证、不上架、不做公开正式发布通道。**2026-12-25 修订：应用内更新已由 [DEC-2026-12-25-mac-in-app-update](DEC-2026-12-25-mac-in-app-update.md) 改为支持（检查更新、下载未签名 DMG 与打开 DMG 手动替换），本文件中「不做应用内更新」不再适用。**
- 影响规则：PLAT-001
- 实现状态：`src/desktop/platform/`（index/darwin/win32 能力接口）、`package.json` 的 `build.mac`、`dist:mac` 与平台测试已落地；macOS 真机构建、运行与打包未验证
- 需同步项：AGENTS.md 双平台口径；`docs/macOS版本可行性规划.md` 状态；README
- 取代关系：无（取代早期单 Windows 平台口径）
- 确认来源：用户 2026-12-22 决定同时制作 Windows 与 Mac 版，单一代码库 + 薄平台适配，并确定 Mac 仅内部定制

## 决定

Windows 正式发布（`0.3.x` x64、本地数据、未签名安装包）；macOS 作为内部定制版，默认只需未签名/ad-hoc 的 DMG（源码运行优先），不做公证与自动更新。双平台采用单一代码库 + 薄平台适配边界，不复制两套代码。

## 后果

- 平台差异集中在 `src/desktop/platform/*` 能力接口与构建配置，页面与业务代码不按平台分叉写两份。
- Mac 真机验证清单保留在 `docs/macOS版本可行性规划.md`，不能把静态审计当作已验证。
- 回归：`tests/platform.test.mjs`、`tests/build-config.test.mjs`。
