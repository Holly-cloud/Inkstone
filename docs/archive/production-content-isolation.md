> 状态：已归档，仅作历史证据，不作为当前开发约束
> 原始日期：2026-12-13
> 归档日期：2026-12-25
> 当前依据：tests/e2e/home-e2e.mjs、tests/build-config.test.mjs、docs/product-baseline.md（PROD-HOME-001）
> 替代决定：DEC-2026-12-20-home-and-kind-tags
> 说明：普通入口无示例、安装包排除桩等隔离规则仍由测试执行；原文行号已漂移，仅作历史证据。 原文保持不变；如需更正，在此追加归档说明，不改写旧事实。

# 普通入口内容隔离清单

范围：Windows 桌面和浏览器预览；行号为整改前的入口或本次未改文件的定位。不会改写或清理已有作品。

| 来源 | 原触发与用户可见位置 | 改后隔离 | 验证 |
|---|---|---|---|
| 正式筹备、续篇章纲、正文、交接桩 | src/desktop/main.mjs:258–310 通过检查点后固定进本地桩；src/model-access/service.mjs:47–48 拒绝真传输；formal-stub.mjs:4–92 生成存根句、港务计划和交接数据。可见于准备度、章纲、正文待审、交接和模型记录。 | 保留检查点，默认按岗位解析凭据，不回退。仅测试启动器 tests/fixtures/transport-entry.mjs 注入，并要求开发版、隔离 profile 与 --inkstone-test-transports；ZHIJIAN_FORMAL_STUB 只影响已加载桩的行为；安装包排除桩。 | 正常桌面负例、显式注入的 formal-production/formal-chain-*/formal-writing/formal-append 回归；无配置预览 HTTP 测试。 |
| 试用生产与种子 | main.mjs:139、159–172、243–255；workbench.js:64–67、524、995–1004、1888；trial-production.js、trial-stub.mjs:3 起。普通桌面以前读取试用库，选试用档自动产候选。 | 普通宿主返回空试用读取，拒绝试用写入和生成；新建隐藏试用档。显式隔离测试可开启。 | 正常桌面负例、tests/e2e/trial-e2e.mjs。 |
| 受保护的试用启动、fallback | src/desktop/trial/paths.mjs:13–18、155–160 与 guard.mjs；tools/trial.mjs。--zhijian-trial 才启用；--zhijian-trial-live 可用真实线路，ZHIJIAN_TRIAL_FALLBACK 单独不启用。运行环境对话框显示离线或在线试用。 | 仍需显式启动及隔离目录；离线状态不再触发 demo；并非试用生产的开启条件。 | trial 单测、smoke、test:trial。 |
| 无配置 demo、示例续写和静默回退 | local-source.mjs:29、tools/preview/model-http.mjs:5；workbench.js:413、1124–1153、1487、1607–1611、1629–1635。助手拼答、续写或审阅会呈现为聊天、待审稿或检查清单。draft-workflow.js:8–19 在 fog/arrive 提供固定段落，其他章拼接伏笔。 | 宿主、预览和客户端不再提供 demo；无线路请求失败，无正文回包。已保存的 demo 审阅加来源标签。已删除旧生成分支；无线路时助手隐藏续写、桌面提供「模型线路」入口。云端到已配置本机或内置密钥的回退是真实线路，不是桩。 | 单测、正常启动负例、审阅/规则端到端。 |
| 段落定点修订与写作规则假实现 | src/review/core/provider.mjs:33–69、engine.mjs:26、42、473；src/writing-rules/rules-provider.mjs:19–63、bridge.mjs:15–26。下拉选择、旧设置或未知 provider 可产生待审修订或规则补全。 | 工作台适配层正常入口只解析纸间线路；隐藏假实现选项；存量 fake 修订按 providerId 标记，拒绝采纳。测试可显式开启。 | test:e2e、test:e2e:rules、全量单测。 |
| 示例作品、seed 和夹具 | src/project/example-project.js:1 的雾港作品；原 src/workspace/assets.mjs:20 对运行时提供静态路径，但正常加载 workbench.js:171–188 不导入 seed。tests/fixtures/desktop-work.mjs:3、8–12、21–35 显式写隔离库或模拟导入，用户若主动导入旧样书，仍视为已有数据。 | 移除示例静态路由及安装包素材；不替换空库或过滤用户手工导入作品。`example-project.js` 仅作为现有单测与端到端测试的合成作品夹具保留，普通运行入口不引用，用户界面不会展示。 | 首页首次启动、smoke、静态资源白名单单测。 |
| 条件示例建议 | src/assistant/assistant-view.js:55–56；打开助手且会话为空，fog 作品显示“三号栈桥”建议；无线路仍会宣称可体验示例。 | 已删除作品专属建议与宣传；「查看章节资料」直接打开真实资料，不调用模型。 | 无线路助手界面断言。 |
| 已落库正文、章纲和交接 | 起稿、放行、交接后原数据没有统一来源字段；历史正文、候选、已发布计划、续篇准备都可能带桩文本。 | legacy-placeholder.js 只读识别固定签名；正文与准备度标注，命中候选不允许直接采纳、发布或确认；不迁库、不删除。没有稳定签名的旧结果（尤其已人工改写、只拼接作者伏笔、无事实的交接）不能可靠证明来源。 | 单测 + 工作流 UI/闸门检查；本轮未打开真实作品库。 |

## 验收边界

- 普通桌面正式正文以合成作品和隔离库验证：无密钥明确拒绝、不产候选；保存合成密钥后，拦截于 `fetch`，核对岗位、模型、授权头和正式正文输入，不访问网关。
- 旧审阅检查清单仅按历史标题识别，显示「占位稿，非模型生成」；不显示旧标题，不改数据库。

不构建安装包、不发真实模型请求、不碰默认库、不提交、不推送。
