// 纸间真实线路的修订 provider。
// 职责：把审阅引擎组装好的输入交给纸间现有的模型调用（任务 revise），再把返回的 JSON 解析成提案。
// 线路、提示词、密钥、超时与取消都由纸间既有代码负责（routes.js / ai-service.mjs / desktop/main.mjs），这里不碰。
import { generate, parsePlan } from '../model-access/client.js';

export const REVISE_TASK = 'revise';

export class ZhijianRevisionProvider {
  constructor() {
    this.id = 'zhijian';
    this.name = 'Inkstone 模型线路';
    this.available = true;
    this.note = '走 Inkstone 现有的任务路由与加密密钥（桌面版）或环境变量（浏览器调试入口）。';
  }

  async generateRevision(input) {
    const text = await generate(REVISE_TASK, input);
    return parsePlan(text);
  }
}
