import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// 软件自带的模型密钥：仓库里只放被 .gitignore 排除的本地文件，打包时另放进安装包的 resources。
// 取舍：进了安装包，拿到安装包的人就能解出来；改成服务端下发或代理转发时应替换这里。
export const builtinFileName = 'builtin-key.json';

const keyShape = /^[\x21-\x7e]{8,1024}$/u;

// 开发态在仓库根，打包态在 resources：两处都在数据目录之外，「清除数据」碰不到。
export function builtinKeyPath({ packaged, appPath, resourcesPath }) {
  return packaged ? join(resourcesPath, builtinFileName) : join(appPath, builtinFileName);
}

// 读不到或格式不对就当没有，不伪造占位值；打包态缺文件由打包前检查阻断。
export function readBuiltinKey(options) {
  try {
    const value = JSON.parse(readFileSync(builtinKeyPath(options), 'utf8'));
    return typeof value?.apiKey === 'string' && keyShape.test(value.apiKey) ? value.apiKey : null;
  } catch { return null; }
}
