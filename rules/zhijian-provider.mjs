// 纸间真实线路的规则 provider。
// 职责：把草稿补全与整条润色交给纸间现有的模型调用（任务 rule-complete / rule-polish），再把返回文本整理成 { text }。
// 线路、提示词、密钥、超时与取消都由纸间既有代码负责（routes.js / ai-service.mjs / desktop/main.mjs），这里不碰。
import { generate } from '../ai-client.js';

export const RULE_COMPLETE_TASK = 'rule-complete';
export const RULE_POLISH_TASK = 'rule-polish';

const clean = (text) => (typeof text === 'string' ? text.trim() : '');

export class ZhijianRulesProvider {
  constructor() {
    this.id = 'zhijian';
    this.name = '纸间模型线路';
    this.available = true;
    this.note = '走纸间现有的任务路由与加密密钥（桌面版）或环境变量（浏览器调试入口）；请求失败不影响手写。';
  }

  async complete(input) {
    return { text: clean(await generate(RULE_COMPLETE_TASK, input)) };
  }

  async polish(input) {
    return { text: clean(await generate(RULE_POLISH_TASK, input)) };
  }
}
