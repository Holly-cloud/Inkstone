# DEC-2026-12-24-existing-body-progressive-intake 已有正文渐进入口、AI 切分与范本参考边界

- 编号：DEC-2026-12-24-existing-body-progressive-intake
- 日期：2026-12-24
- 状态：已实施
- 范围/例外：仅涉及新建作品「已有正文」与「范本参考」环节。
- 影响规则：PROD-INTAKE-001、PROD-INTAKE-002
- 实现状态：`src/project/material-intake-view.js`、`src/workspace/ui/patterns/material-intake.css` 与 E2E 已落地
- 需同步项：产品基线；旧 `docs/新建作品分步创建.md` 已归档
- 取代关系：取代旧「勾选我有自备内容 / 确认勾选 / 程序固定格式切分」流程
- 确认来源：用户约束（已有正文渐进入口、AI 判断章节切分、范本参考只作写法参考）

## 决定

进入「已有正文」先只显示「导入 TXT 文件 / 直接输入文本」两个入口，选中才展开对应区域。章节标题与切分点交给大模型判断，不靠程序固定格式死切；无明确标题时 AI 先看用户版式特征，合理则按特征切，否则按内容理解切分并提示核对。范本参考只作写法参考，不切分章节、不调用 AI、不进正文，整份直接保存。

## 后果

- 范本参考页不写重复说明、不设确认勾选，只留用法选择、输入框与字数/清空、可选摘要和底部按钮。
- 回归：`tests/e2e/manuscript-intake-e2e.mjs`、`tests/e2e/material-opening-e2e.mjs`、`tests/material.test.mjs`。
