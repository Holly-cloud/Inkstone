// 数据目录换了就停下来问作者，不静默进入空书。
//
// 状态文件必须放在数据目录之外（appData 根下）：放进数据目录，它就会跟着目录一起搬走，
// 新旧两次永远"相同"，检测不到任何变化。文件里只记目录名与时间，不记作品内容。
// 读写失败、权限不足、内容损坏都只是这一层失效：返回结果、由启动方记日志，绝不让启动失败。
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR_NAME } from '../trial/paths.mjs';
import { platformFor } from '../platform/index.mjs';

export const LOCATION_FILE = 'inkstone-data-location.json';
const DATABASE_FILE = 'writing.sqlite';

// 状态文件：appData 根下固定位置，与数据目录平级。
export function locationFile(appData) {
  return join(appData, LOCATION_FILE);
}

// 目录名只接受单个路径段：拼接进 join 之前先挡掉分隔符与相对段，避免状态文件把检查引到 appData 外面。
export function validDirName(name) {
  return typeof name === 'string' && name !== '' && name === name.trim() && !/[\\/:*?"<>|]/.test(name) && name !== '.' && name !== '..';
}

const sameName = (left, right, platform) => platformFor(platform).paths.nameKey(left) === platformFor(platform).paths.nameKey(right);

// 返回 { state: 'ok' | 'missing' | 'corrupt' | 'unreadable', dir?, at?, error? }
export function readLocation(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    return error?.code === 'ENOENT' ? { state: 'missing' } : { state: 'unreadable', error };
  }
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || !validDirName(data.dir)) return { state: 'corrupt', error: new Error('内容无法识别') };
    return { state: 'ok', dir: data.dir, at: typeof data.at === 'string' ? data.at : null };
  } catch (error) {
    return { state: 'corrupt', error };
  }
}

export function writeLocation(file, dir, at) {
  try {
    writeFileSync(file, JSON.stringify({ dir, at }) + '\n', { mode: 0o600, flush: true });
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

function hasDatabase(dir) {
  try {
    return lstatSync(join(dir, DATABASE_FILE)).isFile();
  } catch {
    return false;
  }
}

/**
 * 比较这次与上次使用的数据目录名。只做判断，不写文件、不碰旧目录内容、不搬家。
 * 返回 { changed, first, previous, previousDir, current, currentDir, hasData, read }
 *   first  首次启动，或状态文件损坏/读不到：只记录，不打扰
 *   hasData 旧目录里仍有主库文件：启动方要弹出阻塞提示
 */
export function checkDataLocation({ appData, current = DATA_DIR_NAME, platform = process.platform } = {}) {
  const file = locationFile(appData);
  const currentDir = join(appData, current);
  const previous = readLocation(file);
  if (previous.state === 'ok' && sameName(previous.dir, current, platform)) {
    return { changed: false, first: false, file, previous: previous.dir, previousDir: null, current, currentDir, hasData: false, read: 'ok' };
  }
  if (previous.state !== 'ok') {
    return { changed: false, first: true, file, previous: null, previousDir: null, current, currentDir, hasData: false, read: previous.state };
  }
  const previousDir = join(appData, previous.dir);
  return { changed: true, first: false, file, previous: previous.dir, previousDir, current, currentDir, hasData: hasDatabase(previousDir), read: 'ok' };
}
