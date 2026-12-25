# DEC-2026-12-25-mac-in-app-update macOS 应用内更新（检查、下载 DMG 与打开安装包）

- 编号：DEC-2026-12-25-mac-in-app-update
- 日期：2026-12-25
- 状态：已实施（Windows 侧单测/E2E 通过；Mac 真机构建、下载与打开 DMG 待验证）
- 范围/例外：macOS 内部定制版的应用内更新（平台能力、清单/资产、下载校验、打开 DMG、更新面板文案与发布工具）；仍不签名/不公证、不上架、不做 electron-updater/Squirrel 静默自动安装，也不改 Windows 既有更新清单、安全边界与发布流程。
- 影响规则：PROD-UPDATE-001、PLAT-001、UI-SETTINGS-001
- 实现状态：`src/desktop/platform/darwin.mjs` 启用更新能力；`src/desktop/platform/update.mjs` 在状态中带平台；`src/desktop/update/config.mjs` 为 Mac 选择 `update/latest-mac.json`；`src/desktop/update/manifest.mjs` 按平台/架构选资产并拒绝错误平台资产；`src/desktop/update/manager.mjs` 接收平台/架构、缺 Mac 资产返回暂无态；`src/desktop/main.mjs` 在 macOS 创建更新管理器并传入平台/架构；`src/workspace/update-notes.mjs` 与 `workbench.js` 复用现有面板并按平台显示「打开 DMG」与拖入 Applications 提示；`tools/release/make-latest.mjs`、`publish-cnb.mjs` 支持 Mac DMG 上传与 Mac 清单。新增 `tests/update-mac.test.mjs`、扩展 `tests/release-manifest.test.mjs`、`tests/platform.test.mjs`、`tests/build-config.test.mjs`。
- 需同步项：产品基线 PROD-UPDATE-001 / PLAT-001 / UI-SETTINGS-001、设计规范宽幅设置面板说明、`docs/rules/PROD-UPDATE-001.json`、`docs/发布更新说明.md`、`docs/macOS版本可行性规划.md`、README、AGENTS.md
- 取代关系：取代 `DEC-2026-12-22-dual-platform-thin-adaptation` 中「macOS 不做应用内更新」的取舍；双平台单一代码库 + 薄平台适配、不签名/不公证/不上架与未签名 DMG 分发继续有效
- 确认来源：用户 2026-12-25 明确推翻此前「Mac 不做应用内更新」：「mac版本需要更新功能，必须做。」首批使用者为 Apple Silicon M2（macOS 13.7.8），仍以未签名/未公证 DMG 分发

## 决定

1. **Mac 启用应用内更新**：`darwin` 平台能力返回 `update.supported = true`，未知/posix 平台保持不支持；主进程在 macOS 正常创建更新管理器并接入现有静默检查、手动检查、状态与错误处理；高级设置底栏在 Mac 显示「检查更新」，复用现有更新面板与状态机（检查中、备用连接、已是最新、发现更新、下载中、就绪、失败重试），不另造第二套 UI。
2. **跨平台清单与资产方案（向后兼容）**：Windows 继续使用 `update/latest.json`，字段与旧 Windows 客户端行为完全不变。Mac 使用独立清单 `update/latest-mac.json`：
   ```json
   {
     "channel": "stable",
     "version": "X.Y.Z",
     "platform": "darwin",
     "arch": "arm64",
     "url": "https://cnb.cool/Holly-Cloud/Inkstone/-/releases/download/vX.Y.Z/Inkstone-X.Y.Z-mac-arm64.dmg",
     "size": 123456789,
     "sha256": "<64 位小写十六进制>",
     "publishedAt": "2026-12-25T08:00:00.000Z",
     "notes": "更新说明纯文本"
   }
   ```
   解析器同时支持共用清单中的 `assets["darwin-<arch>"]`，但 Mac 客户端只认 `platform=darwin` 与当前架构的 DMG，绝不回退读取顶层 Windows exe 字段；旧 Windows 清单或缺少 Mac 资产的清单在 Mac 上显示「暂无 Mac 更新」而不是下载 exe 或报连接失败。DMG 文件名固定为 `Inkstone-<version>-mac-<arch>.dmg`（首批 `arm64`）。
3. **安全边界沿用**：仅 HTTPS 白名单主机（`cnb.cool` 与下载重定向 `asset.cnb.cool`）、拒绝白名单外主机/URL 凭据/query/hash、按清单 `size` 与 SHA-256 边下边算、安装前再次校验、失败清理临时文件、不携带任何令牌；Mac 与 Windows 共用同一抓取器、备用连接与校验实现。
4. **Mac 下载与安装体验**：DMG 下载到 `userData/updates`，校验通过后进入就绪态；点击「打开 DMG」调用 `shell.openPath` 由系统挂载，面板与提示明确要求把 Inkstone 拖入「应用程序」覆盖当前版本后重新打开，并保留未签名/未公证首次打开需右键（或按住 Control 点击）选「打开」的真实说明；不做静默自动替换。打开前先等待现有保存完成，不改变退出/保存流程。
5. **发布工具**：`tools/release/make-latest.mjs --mac [--arch arm64]` 生成 Mac 清单（默认写 `.tmp/cnb-release/update/latest-mac.json`）；`tools/release/publish-cnb.mjs --mac [--arch arm64]` 把 DMG 上传为 CNB Release 附件并只提交推送 `update/latest-mac.json`；默认不带 `--mac` 的 Windows 流程保持不变；`--dry-run` 不读取/打印令牌、不上传不提交。

## 限制与未验证项

- Mac 上仍不签名/不公证，首次打开 DMG 中的应用仍需右键打开或去隔离；每次新 DMG 都要重新放行。
- 不做静默自动安装：打开 DMG 后由用户手动拖入 Applications 并重新打开应用。
- 当前 Windows 环境无法验证：macOS 真机 `npm run dist:mac` 出包、Gatekeeper 首次打开、真实 HTTPS 下载与挂载 DMG、拖入 Applications 覆盖运行中应用、更新面板在 Mac 上的真实渲染与焦点。需按 `docs/macOS版本可行性规划.md` 的真机清单验证。
