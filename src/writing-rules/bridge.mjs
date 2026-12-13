import { blockPlaceholder } from '../project/legacy-placeholder.js';
// 写作规则与纸间工作区之间的适配层：纸间侧唯一认识规则模块的入口。
//
// 职责边界：
//   rules/rules-model.mjs    纯数据（规则容器、增改启停、进入输入的筛选）
//   rules/rules-provider.mjs provider 接口与注册表、离线假实现
//   rules/zhijian-provider.mjs 纸间真实线路（沿用 routes.js / ai-service.mjs / 密钥）
//   app.js                   界面：只调用本文件与 rules-model 暴露的函数
import { registerRulesProvider, getRulesProvider, listRulesProviders } from './rules-provider.mjs';
import { ZhijianRulesProvider } from './zhijian-provider.mjs';
import { rulesOf, enabledRuleTexts } from './rules-model.mjs';

export const rulesUnderstandingProvider = registerRulesProvider('zhijian', new ZhijianRulesProvider());


export function rulesProviders() {
  return listRulesProviders().filter(item => item.id === 'zhijian' || !blockPlaceholder(true));
}

/** 当前作品选中的规则模型接口；未知值使用纸间模型线路。 */
export function rulesProviderFor(project) {
  const id = rulesOf(project).settings.provider;
  return rulesProviders().some(item => item.id === id) ? getRulesProvider(id) : rulesUnderstandingProvider;
}

export function setRulesProvider(project, id) {
  if (!rulesProviders().some((item) => item.id === id)) return false;
  rulesOf(project).settings.provider = id;
  return true;
}

/** 进入模型输入的规则：只有已保存且启用的规则；一条都没有就不带这个字段。 */
export function rulesPromptInput(project) {
  const texts = enabledRuleTexts(project);
  return texts.length ? { writingRules: texts } : {};
}
