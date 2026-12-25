# 设计规范（视觉与交互）

> 唯一权威的视觉/交互规范入口。**数值唯一来源**是 `src/workspace/ui/tokens.css` 与共享组件样式；本文件只引令牌名、组件名与行为规则，不复制大段数值。

## 视觉与交互原则

- 克制、清晰、纸面感：全站浅色彩纸背景由 `src/workspace/ui/reset.css` 提供；不堆叠装饰与无意义动效。
- 信息结构规整：写作台使用三栏常驻网格（写作准备 / 章节目录中轴 / 正文），模式切换只改列宽；布局变换来源与列宽令牌在 `src/workspace/ui/pages/workbench.css`。
- 章节目录保持克制的竖向可搜索目录，不改横栏。
- 文案遵循「极简、直白、不重复解释」（见产品基线 `PROD-COPY-001`）。
- 键盘可达：交互元素有可见 `:focus-visible`（`src/workspace/ui/primitives/focus.css`），目录项为可聚焦链接并支持方向键，尊重 `prefers-reduced-motion`。

## 令牌引用规则

- 间距只用 `tokens.css` 的六档令牌（`--space-1` … `--space-6`）；公共控件不得再新增同义字面量。
- 字号/圆角/颜色/阴影/宽度优先引用主令牌（`--font-*`、`--radius-*`、`--color-*`、`--shadow-*`、`--content-width-*`）；`tokens.css` 中保留的旧别名仅作兼容，不用于新界面。
- 页面专属尺度（如写作台列宽）放在对应页面 CSS 的局部自定义属性里，不往公共令牌里塞一次性数值。
- 颜色语义用令牌表达（运行、成功、警告、危险及其 soft/ink 变体）；新页面不臆造第二套色名。

## 共享组件与复用约定

新界面先查共享区，缺少的补进共享区再使用；不要临时拼裸 `<input>` / `<textarea>` / `<select>` 或一次性控件样式。新增样式或脚本文件必须同步登记到 `src/workspace/assets.mjs`。

| 位置 | 提供什么 |
|---|---|
| `src/shared/ui/fields.js` | 表单块：`textField` / `textAreaField` / `selectField` / `formGroup` / `foldSection` / `radioCards` / `inlineEditor`（旧的 `field/memo/select` 仅兼容，新界面不用） |
| `src/shared/ui/dom.js` | 按钮、按钮组、提示条等（`button` / `buttonGroup` / `noticeBar`） |
| `src/shared/ui/cards.js` | 三模式入口卡、逐项阅读检查卡、笔形改写条等阅读卡组件（当前新书设定只采用方案 B「逐项检查卡」） |
| `src/shared/ui/info-rail.js` + `src/workspace/ui/patterns/info-rail.css` | 长页面/多分区阅读页的共享信息侧栏：sticky 本页目录、概览摘要与 `lead/meta/actions` 常驻操作槽 |
| `src/shared/ui/dialog.js`、`pages.js`、`icons.js` | 对话框、页面骨架与图标 |
| `src/shared/ui/pixel-reader.js` + `patterns/pixel-reader.css` | 共享像素小人加载动画 |
| `src/workspace/ui/primitives/` | `button.css`、`surface.css`、`focus.css` 基础原语 |
| `src/workspace/ui/patterns/` | `form-controls.css`、`feedback.css`、`reading-cards.css`、`info-rail.css`、`prep-page.css`、`material-intake.css`、`page-shell.css`、`page-rail.css`、`card-section.css`、`empty-state.css`、`pixel-reader.css`、`review-mode.css`、`settings-panel.css` |

样式分层：新界面只用 `src/workspace/ui/` 层（`tokens/reset/primitives/patterns/pages`）；旧 `src/workspace/styles.css` 为未迁移页面兼容，不再向其中新增共享规则。

### 共享信息侧栏（info-rail）

信息量大、分节较多的长页面或阅读页优先采用共享信息侧栏布局，不要每页自造目录或导航：

- 桌面端在主内容区旁提供 sticky 本页目录（序号、来源/状态标签、当前节高亮）与概览摘要；语义用 `nav` + `aria-label` + `aria-current="location"`，目录项为可聚焦链接并支持方向键。
- 点击目录项滚动并聚焦对应分节，滚动时高亮当前节；页面重绘后由 `syncInfoRails` 恢复高亮与折叠状态，不抢焦点、不打断改写或按节编辑流程。
- 窄屏（≤1159px，含 760）折叠为顶部可展开目录，不挤压正文、不遮挡顶部操作与底部按钮。
- 操作槽：`lead`（侧栏顶部常驻入口，如改写笔形按钮）、`meta`（可折叠紧凑元信息）、`actions`（底部固定主操作区）。长页面/阅读页的最终操作区常驻在侧栏操作区或窄屏常驻操作条，关键入口不依赖滑到页面最底部；主按钮不折叠，窄屏折叠目录时仍保持可见可点；页面底部不再重复整套操作区。
- 新页面直接复用该布局与操作槽，并在渲染后调用 `syncInfoRails`。

## 宽幅设置面板与危险确认（settings-panel）

高级设置等宽幅设置弹窗复用 `src/workspace/ui/patterns/settings-panel.css` 与 `src/workspace/advanced-settings-view.js`，不再使用 470px 窄弹窗或临时拼装表单样式：

- **宽面板**：1000×800 暖白纸面面板（视口不足按边距自适应，760 宽为 728×800 单列），固定标题栏与底部版本栏，仅中间内容区纵向滚动；上方双栏承载模型线路与云端账号，下方依次为开发者模式与默认折叠的数据管理。760 宽下用户名/密码保持并排，更窄（≤620px）自动单列；长地址与模型标识允许断行。
- **主次与危险层级**：主按钮深墨色实底、次按钮白底描边、危险操作与确认仅用危险红色；分区用细线与卡片，不再套卡片。可见文字一律 ≥13px。
- **危险确认层**：独立 `alertdialog`（`aria-modal="true"`、标题与说明关联）覆盖在设置面板之上，背景面板 `inert` 且 `aria-hidden`；保留删除/保留范围与确认词输入，精确输入「清除」后才启用「清除并重启」。Esc 先关闭确认层并恢复触发按钮焦点，再关闭高级设置；Tab 在活动层内循环，控件使用真实 label 与可见 `:focus-visible`；`prefers-reduced-motion` 下关闭入场动画与过渡。
- **真实能力接线**：宽面板只负责展示与交互，模型线路、云端登录/退出、开发者模式开关与调用记录/运行环境、三类数据清除与重启、版本检查更新全部接回既有动作与 IPC；底栏摘要沿用 `updateVersionLine` 并同步状态点，不新增第二套状态机。Windows 与 macOS 都显示「检查更新」；更新面板在 Mac 上按平台把就绪按钮与提示写为「打开 DMG」及拖入「应用程序」/首次右键「打开」，文案集中在 `src/workspace/update-notes.mjs` 的 `updatePlatformCopy`，Windows 文案保持原样。
- **验收**：`tests/advanced-settings-view.test.mjs`、`tests/e2e/advanced-settings-e2e.mjs`；实机截图与尺寸/字号/溢出检测记录在 `tests/artifacts/advanced-settings-impl/`。

## 字号下限（现行）

- 面向用户可见文字一律不低于 **13px**，默认零例外（规则见产品基线 `UI-FONT-001`，决定 `DEC-2026-12-25-min-font-13px`）。
- 公共字号令牌 `--font-micro` 与 `--font-small` 均为 13px；共享控件样式（`form-controls.css`、`reading-cards.css`、`info-rail.css` 等）与旧 `styles.css` 统一按 ≥13px 维护，不新增小于 13px 的可见文字。
- 安装器 `installer/renderer/installer.css` 同样不低于 13px。
- 回归：`tests/font-floor.test.mjs` 解析令牌与样式声明；代表页面 760 / 1424 的可见文字、溢出与裁切由 E2E 断言（`tests/e2e/font-floor-e2e.mjs`、`tests/e2e/writing-workbench-e2e.mjs`、`tests/e2e/body-paper-e2e.mjs` 等）。

## 正文纸面与舒适宽纸

- **纸面纯净**：正文纸面内只留正文文字；章号/标题、工具条、按钮、提示条、统计与页脚都在纸外（见 `tests/workspace-layout.test.mjs`、`tests/e2e/body-paper-e2e.mjs`、产品基线 `PROD-WRITING-003`）。
- **未生成空状态在纸外**：写作准备未完成/更新中或章节未生成时不渲染只有标题/按钮的纸面；空状态提示与「前往写作准备」主入口放在纸外正文工作区，统一居中留白，点击切到写作准备模式；章节标题只在顶部出现一次（见 `src/manuscript/manuscript-view.js`、`src/workspace/ui/pages/workbench.css`、`tests/e2e/body-empty-title-e2e.mjs`）。
- **纸面始终可直接编辑**：不设只读阅读态；纸面像文本编辑器一样可随时点击、删除、打字（见产品基线 `PROD-WRITING-002`）。
- **舒适宽纸**：纸宽与正文阅读宽度使用 `tokens.css` 的 `--content-width-paper` / `--content-width-reading` 及正文区页面样式（`src/workspace/ui/pages/manuscript.css`）；舒适宽纸/大字号疏朗版面由正文编辑任务按最终规格落地，具体数值以 `tokens.css` 与 `manuscript.css` 当前值为准，本文不复制数值。

## 写作准备首屏与手动编辑

- **新建作品首屏**：新建作品进入写作台默认处于写作准备展开态；准备区顶部固定主按钮条（`.wb-prep-start`，1424/760 首屏无需滚动可见），按状态显示「开始生成写作准备 / 继续生成写作准备 / 重试生成写作准备 / 重新生成写作准备」，生成中显示进度并禁用主按钮、提供暂停快捷按钮（见产品基线 `PROD-PREP-004`、`src/project/workbench-view.js`、`src/workspace/ui/pages/workbench.css`）。
- **六组资料手动入口**：六组卡片在空状态与已有内容状态都提供直接手动新增/编辑入口（本章写作安排内联表单与完整编辑弹窗、新增世界设定/人物/人物关系/伏笔、故事主线编辑、写作规则编辑器直接手写新增/编辑/启停/删除保存、补充参考入口直接打开手工技法卡新建/编辑/启停/删除），均不依赖 AI 生成、理解或模型可用；沿用共享表单块与按钮样式，不新增一套控件。保存状态沿用「已保存 · 生成时读取」（见产品基线 `PROD-PREP-005`、`tests/e2e/body-empty-title-e2e.mjs`、`tests/e2e/rules-e2e.mjs`、`tests/e2e/trial-e2e.mjs`）。
- **已有作品与切换**：打开已有作品仍默认正文模式，顶栏「写作准备 / 回到正文」随时可切换；准备完成后按既有流程回到正文。

## 正文区「和 AI 改稿」入口与改稿模式

- **操作层级**：正文已有内容时，右上操作区的主入口为「和 AI 改稿」——44px 高、紫色渐变底 + 白字、笔/星光图标（`penSpark`）的主按钮，悬停有上移与阴影反馈；「继续正文生成 / 下一章」降为 tonal 次级按钮（`.wb-continue`），「章节操作」保持 ghost 轻量按钮，不抢主入口。样式以 `src/workspace/ui/patterns/review-mode.css` 为准，按钮结构见 `src/project/workbench-view.js`。
- **状态切换**：开启改稿模式后主按钮变为深渐变「结束改稿」+ 状态圆点（`aria-pressed="true"`），宽度固定，切换不引起布局偏移。
- **纸外常驻提示语**：进入改稿后，纸外工具行右侧常驻提示语，文案精确为「用鼠标划取一句或一段文字，写下你想对AI说的话。」（`src/manuscript/review-wave.js` 的 `REVIEW_HINT_TEXT`，`role="status"`、`aria-live="polite"`）；常态隐藏，不放在纸面内。
- **过渡动效**：进入改稿时从主按钮方向播放反光，约 1140ms 收尾；结束改稿退场约 480ms（CSS 动画时长；JS 计时仅留缓冲）。覆盖层只覆盖可见正文视口、`pointer-events: none`、`aria-hidden="true"`，只驱动 `transform` / `opacity`，不改变纸面与正文位置尺寸；`prefers-reduced-motion: reduce` 时隐藏扫光并禁用过渡（`src/workspace/ui/patterns/review-mode.css`、`src/manuscript/review-wave.js`）。
- **改稿模式共用可编辑正文**：改稿模式与阅读态共用同一个可直接编辑的 `contenteditable` 正文纸面，批注划词小窗、段落标记/计数与批注卡片在改稿模式下可用，不弹旧提示条、不阻断输入/删除与自动保存（`src/manuscript/manuscript-view.js`、`src/review/review-view.js`）。
- **验收**：`tests/e2e/body-ai-revise-e2e.mjs`；实机检查记录见 `tests/artifacts/body-ai-revise-impl/report.json`。

## 按钮层级与反馈

- 每个操作区只保留一个视觉主按钮；次级操作使用 toolbar / tonal / ghost 层级（正文已存在时「继续正文生成 / 下一章」不与「和 AI 改稿」争主层级）；图标按钮必须有 `title` 或 `aria-label`。
- 状态反馈优先复用 `noticeBar` / 提示条与既有反馈组件，不临时拼一次性提示样式。
- 加载与任务态用共享组件（如像素小人、任务面板），不要每页另写一份。
- 动效只做一次性、可中断、可由 `prefers-reduced-motion` 关闭的过渡（参考 `review-wave.js` 的做法）。

## 像素小人

共享像素小人加载动画位于 `src/shared/ui/pixel-reader.js` 与 `patterns/pixel-reader.css`；现行口径为 16 帧、150ms/帧，主区 48px / 任务面板 24px，作为最终版本不再改形象（见产品基线 `UI-READER-001`、决定 `DEC-2026-12-25-pixel-reader-16-frames`）。
