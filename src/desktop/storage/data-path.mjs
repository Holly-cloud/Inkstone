import { join } from 'node:path';
import { hasStoreEvidence, storeFileExists } from './store.mjs';
import { officialDataDir, samePath } from '../trial/paths.mjs';

export function desktopDatabasePath(directory, appData, initialAppName) {
  const path = join(directory, 'writing.sqlite');
  if (storeFileExists(path)) return path;
  const candidates = [officialDataDir(appData), join(appData, 'ink-desk-prototype'), join(appData, initialAppName)];
  if (candidates.some((candidate) => samePath(candidate, directory))) {
    const other = candidates.find((candidate) => !samePath(candidate, directory) && hasStoreEvidence(candidate));
    if (other) {
      const publicMessage = '当前目录没有主数据库，但在另一个应用名目录发现纸间数据：' + other + '。为避免打开空工作区，没有自动切换或迁移。';
      throw Object.assign(new Error(publicMessage), { publicMessage });
    }
  }
  return path;
}
