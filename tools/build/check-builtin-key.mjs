import { join } from 'node:path';
import { builtinFileName, readBuiltinKey } from '../../src/model-access/credentials/builtin-key.mjs';

// 打包前检查：宁可在这里失败，也不要出一个悄悄没有内置密钥的安装包。可传一个目录用于测试。
const root = process.argv[2] ?? join(import.meta.dirname, '../..');
if (!readBuiltinKey({ packaged: false, appPath: root })) {
  console.error('打包前检查失败：仓库根目录缺少可用的 ' + builtinFileName + '（{"apiKey":"sk-…"}，不进 git）。');
  process.exit(1);
}
