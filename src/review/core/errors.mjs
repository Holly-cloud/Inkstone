// 工作台核心错误：code 供界面分支判断，message 直接面向用户。
export class WorkbenchError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'WorkbenchError';
    this.code = code;
  }
}
