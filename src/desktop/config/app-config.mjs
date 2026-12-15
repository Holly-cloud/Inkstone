import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// 非机密的本地设置：模型来源开关、云端服务地址与岗位选用的线路。密钥与登录令牌不进这个文件。
export const defaultCloudBaseUrl = 'http://127.0.0.1:8080';

const validBaseUrl = (value) => {
  try {
    const url = new URL(String(value).trim());
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
};

export function createAppConfig(directory) {
  const file = join(directory, 'app-config.json');
  const data = { modelSource: 'local', cloudBaseUrl: defaultCloudBaseUrl, roleLines: {}, lineModels: {}, localKeySource: 'auto' };
  const plainObject = (value) => value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {};
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    if (saved?.modelSource === 'cloud') data.modelSource = 'cloud';
    if (validBaseUrl(saved?.cloudBaseUrl)) data.cloudBaseUrl = String(saved.cloudBaseUrl).trim().replace(/\/+$/u, '');
    data.roleLines = plainObject(saved?.roleLines);
    data.lineModels = plainObject(saved?.lineModels);
    if (['builtin', 'user'].includes(saved?.localKeySource)) data.localKeySource = saved.localKeySource;
  } catch {}
  return {
    file,
    get: () => ({ ...data, roleLines: { ...data.roleLines }, lineModels: { ...data.lineModels } }),
    update(patch) {
      const next = { ...data };
      if (patch?.modelSource === 'cloud' || patch?.modelSource === 'local') next.modelSource = patch.modelSource;
      if (patch?.cloudBaseUrl !== undefined) {
        if (!validBaseUrl(patch.cloudBaseUrl)) throw Object.assign(new Error('云端服务地址无效。'), { publicMessage: '请填写形如 https://example.com 的云端服务地址。' });
        next.cloudBaseUrl = String(patch.cloudBaseUrl).trim().replace(/\/+$/u, '');
      }
      if (['auto', 'builtin', 'user'].includes(patch?.localKeySource)) next.localKeySource = patch.localKeySource;
      if (patch?.roleLines !== undefined) next.roleLines = plainObject(patch.roleLines);
      if (patch?.lineModels !== undefined) next.lineModels = plainObject(patch.lineModels);
      // 岗位线路与线路模型由调用方校验后再写；这里只保证文件里存的是普通对象。
      if (next.localKeySource === data.localKeySource && next.modelSource === data.modelSource && next.cloudBaseUrl === data.cloudBaseUrl && JSON.stringify(next.roleLines) === JSON.stringify(data.roleLines) && JSON.stringify(next.lineModels) === JSON.stringify(data.lineModels)) return { ...data, roleLines: { ...data.roleLines }, lineModels: { ...data.lineModels } };
      mkdirSync(directory, { recursive: true });
      const temp = file + '.tmp';
      try {
        writeFileSync(temp, JSON.stringify(next, null, 2), { mode: 0o600 });
        renameSync(temp, file);
      } catch (error) {
        try { rmSync(temp, { force: true }); } catch {}
        throw Object.assign(new Error('设置未能保存：' + (error.code || error.message)), { publicMessage: '设置未能保存到本机，请检查数据目录是否可写。' });
      }
      Object.assign(data, next);
      return { ...data, roleLines: { ...data.roleLines }, lineModels: { ...data.lineModels } };
    },
  };
}
