import { roleCatalog, setLineModels, setRoleLines } from './routes.js';
import { clearLocalKeys as clearSavedLocalKeys } from './credentials/index.mjs';

// 恢复线路、模型与密钥来源的源码默认值，并清除本机密钥；模型来源、云端地址与云端登录不在这里改动。
export function resetModelSettings({ config, clearKeys = clearSavedLocalKeys } = {}) {
  if (!config || typeof config.get !== 'function' || typeof config.update !== 'function') throw new Error('模型配置文件不可用。');
  config.update({ roleLines: {}, lineModels: {}, localKeySource: 'auto', gatewayKeySources: {} });
  setRoleLines({});
  setLineModels({});
  clearKeys();
  return roleCatalog();
}
