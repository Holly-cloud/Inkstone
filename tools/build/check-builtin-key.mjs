import { join } from 'node:path';
import { builtinFileName, readBuiltinKeys } from '../../src/model-access/credentials/builtin-key.mjs';
import { gateways } from '../../src/model-access/routes.js';

// 打包前检查：宁可在这里失败，也不要出一个悄悄没有内置密钥的安装包。可传一个目录用于测试。
const root = process.argv[2] ?? join(import.meta.dirname, '../..');
const keys = readBuiltinKeys({ packaged: false, appPath: root });
const missing = Object.entries(gateways).filter(([id, gateway]) => gateway.builtin && !keys[id]).map(([id]) => id);
if (missing.length) {
  console.error('打包前检查失败：仓库根目录的 ' + builtinFileName + ' 缺少线路内置密钥（' + missing.join('、') + '，{"apiKey":"sk-…","gatewayKeys":{"bl":"sk-…"}}，不进 git）。');
  process.exit(1);
}
