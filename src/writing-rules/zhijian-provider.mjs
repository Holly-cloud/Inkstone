// 纸间真实线路的规则 provider。
// 补全返回文本；润色解析为解释与规则，或一句追问。
// 线路、提示词、密钥、超时与取消都由纸间既有代码负责（routes.js / ai-service.mjs / desktop/main.mjs），这里不碰。
import { generate, parsePlan } from '../model-access/client.js';
import { MAX_RULE_TEXT, ruleTextTooLong, validRuleText } from './rules-model.mjs';

export const RULE_COMPLETE_TASK = 'rule-complete';
export const RULE_POLISH_TASK = 'rule-polish';

const clean = (text) => (typeof text === 'string' ? text.trim() : '');

export class ZhijianRulesProvider {
  constructor() {
    this.id = 'zhijian';
    this.name = 'Inkstone 模型线路';
    this.available = true;
    this.note = '走 Inkstone 现有的任务路由与加密密钥（桌面版）或环境变量（浏览器调试入口）；请求失败不影响手写。';
  }

  async complete(input) {
    return { text: clean(await generate(RULE_COMPLETE_TASK, input)) };
  }

  async polish(input) {
    const result = parsePlan(await generate(RULE_POLISH_TASK, input));
    if (result.kind === 'suggestion') {
      const explanation = clean(result.explanation);
      if (ruleTextTooLong(result.rule)) throw new Error('助手建议超过 ' + MAX_RULE_TEXT + ' 字上限，请重新发送。');
      const rule = clean(result.rule).replace(/\r\n?/gu, '\n');
      if (explanation && explanation.length <= MAX_RULE_TEXT && validRuleText(rule) && !Object.hasOwn(result, 'question')) {
        return { kind: 'suggestion', explanation, rule };
      }
    } else if (result.kind === 'clarification') {
      const question = clean(result.question);
      if (question.length <= 200 && /^[^？?。！!\r\n]+[？?]$/u.test(question) && !Object.hasOwn(result, 'rule') && !Object.hasOwn(result, 'explanation')) {
        return { kind: 'clarification', question };
      }
    }
    throw new Error('模型未返回完整的规则建议或单句追问。');
  }
}
