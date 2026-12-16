import { gateways } from '../routes.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// 软件自带的模型密钥：仓库里只放被 .gitignore 排除的本地文件，打包时另放进安装包的 resources。
// 取舍：进了安装包，拿到安装包的人就能解出来；改成服务端下发或代理转发时应替换这里。
export const builtinFileName = 'builtin-key.json';

const keyShape = /^[\x21-\x7e]{8,1024}$/u;
const validKey = (value) => typeof value === 'string' && keyShape.test(value);

// 开发态在仓库根，打包态在 resources：两处都在数据目录之外，「清除数据」碰不到。
export function builtinKeyPath({ packaged, appPath, resourcesPath }) {
  return packaged ? join(resourcesPath, builtinFileName) : join(appPath, builtinFileName);
}

// 文件里 apiKey 是 Pa 线路（旧文件只有这一项），gatewayKeys 按网关存其他线路的内置密钥。
// 读不到或格式不对就当没有，不伪造占位值；打包态缺文件由打包前检查阻断。
export function readBuiltinKeys(options) {
  try {
    const value = JSON.parse(readFileSync(builtinKeyPath(options), 'utf8'));
    const keys = {};
    if (validKey(value?.apiKey)) keys.pa = value.apiKey;
    if (value?.gatewayKeys && typeof value.gatewayKeys === 'object' && !Array.isArray(value.gatewayKeys)) {
      for (const [gateway, key] of Object.entries(value.gatewayKeys)) if (validKey(key)) keys[gateway] = key;
    }
    return keys;
  } catch { return {}; }
}

export function readBuiltinKey(options, gateway = 'pa') {
  return readBuiltinKeys(options)[gateway] ?? null;
}

// 界面导入的密钥文件与内置文件同一格式：apiKey 是 Pa 线路，gatewayKeys 按网关分线路。
export const maxBuiltinKeyFileBytes = 64 * 1024;
const plainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export function parseBuiltinKeys(text) {
  let value;
  try { value = JSON.parse(text); }
  catch { throw Object.assign(new Error('密钥文件不是有效的 JSON。'), { publicMessage: '密钥文件不是有效的 JSON。' }); }
  if (!plainObject(value)) throw Object.assign(new Error('密钥文件格式不正确。'), { publicMessage: '密钥文件格式不正确，应为 JSON 对象。' });
  if (!Object.hasOwn(value, 'apiKey') && !Object.hasOwn(value, 'gatewayKeys')) {
    throw Object.assign(new Error('密钥文件缺少字段。'), { publicMessage: '密钥文件格式不正确：缺少 apiKey 或 gatewayKeys。' });
  }
  const keys = {};
  const skipped = [];
  if (Object.hasOwn(value, 'apiKey')) {
    if (validKey(value.apiKey)) keys.pa = value.apiKey;
    else skipped.push({ id: 'pa', reason: 'apiKey 格式无效' });
  }
  if (Object.hasOwn(value, 'gatewayKeys')) {
    if (!plainObject(value.gatewayKeys)) skipped.push({ id: 'gatewayKeys', reason: 'gatewayKeys 必须是对象' });
    else for (const [gatewayId, key] of Object.entries(value.gatewayKeys)) {
      if (!Object.hasOwn(gateways, gatewayId)) { skipped.push({ id: gatewayId, reason: '不是已知线路' }); continue; }
      if (validKey(key)) keys[gatewayId] = key;
      else skipped.push({ id: gatewayId, reason: '密钥格式无效' });
    }
  }
  return { keys, skipped };
}
