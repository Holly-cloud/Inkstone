// 试用启动的路径规则：纯函数，不依赖 electron；启动器、应用启动前保护与测试共用同一套判断。
//
// 约定：
//   --zhijian-trial                  打开「受保护的试用启动」。没有它就是正常启动，行为完全不变。
//   --zhijian-trial-profile=<目录>   隔离数据目录：应用自己的数据（数据库、凭据）落在这里。
//   ZHIJIAN_TRIAL_FALLBACK=<目录>    启动器给的兜底目录：Chromium 一启动就在用它，与上面的参数无关。
//
// 隔离目录缺失、为空、被拆成两段或无效时，受保护的试用启动必须失败，不能回退到正式数据目录。
// 两个目录都必须在工作区内；仅有词法范围限制并不能替代链接检查。
// 路径上有没有链接由 desktop/trial-fs.mjs 用文件系统元数据核对，这里只做纯字符串判断。
import { isAbsolute, join, resolve } from 'node:path';

export const TRIAL_FLAG = '--zhijian-trial';
export const LIVE_LAUNCH_FLAG = '--live';
export const LIVE_TRIAL_FLAG = '--zhijian-trial-live';
const LIVE_PROFILE_DIR = '.trial-live';
export const TRIAL_PROFILE_FLAG = '--zhijian-trial-profile';
export const TRIAL_FALLBACK_ENV = 'ZHIJIAN_TRIAL_FALLBACK';
export const PRODUCT_NAME = 'Inkstone';
// 面向作者的显示名：中文名「纸间」为主，Inkstone 是同一个产品的英文名。数据目录仍由 DATA_DIR_NAME 固定。
export const PRODUCT_DISPLAY_NAME = '纸间';
// 数据目录名与显示名分开：以后改显示名不必跟着搬数据，所有目录校验只认这一个常量。
export const DATA_DIR_NAME = 'Inkstone';
export const DEFAULT_PROFILE_DIR = '.trial-profile';
export const FALLBACK_DIR = '.trial-fallback';
export const MARKER_FILE = 'trial-marker.json';

const separator = (platform) => (platform === 'win32' ? '\\' : '/');

function folded(value, platform) {
  const full = resolve(value);
  return platform === 'win32' ? full.toLowerCase() : full;
}

// 正式数据目录：%APPDATA%\<DATA_DIR_NAME>。目录名不由应用名推导，也不读环境变量里的 APPDATA 覆盖。
export function officialDataDir(appData) {
  return typeof appData === 'string' && appData ? join(appData, DATA_DIR_NAME) : null;
}

// 启动器自己算 appData（应用侧以 app.getPath('appData') 为准）。
export function appDataDir({ env = process.env, platform = process.platform, home = null } = {}) {
  const base = home || env.HOME || env.USERPROFILE || '';
  if (platform === 'win32') return env.APPDATA || (base ? join(base, 'AppData', 'Roaming') : null);
  if (platform === 'darwin') return base ? join(base, 'Library', 'Application Support') : null;
  return env.XDG_CONFIG_HOME || (base ? join(base, '.config') : null);
}

export function samePath(left, right, platform = process.platform) {
  if (typeof left !== 'string' || typeof right !== 'string' || !left || !right) return false;
  return folded(left, platform) === folded(right, platform);
}

// child 是否就是 parent，或者在 parent 里面。
export function within(child, parent, platform = process.platform) {
  if (typeof child !== 'string' || typeof parent !== 'string' || !child || !parent) return false;
  const inner = folded(child, platform);
  const outer = folded(parent, platform);
  if (inner === outer) return true;
  const prefix = outer.endsWith(separator(platform)) ? outer : outer + separator(platform);
  return inner.startsWith(prefix);
}

// child 必须真正在 parent 里面：等于 parent 也不算（那不是专用目录）。
export function strictlyInside(child, parent, platform = process.platform) {
  return within(child, parent, platform) && !samePath(child, parent, platform);
}

export function trialFlagHits(argv = []) {
  return argv.filter((arg) => typeof arg === 'string' && (arg === TRIAL_FLAG || arg.startsWith(`${TRIAL_FLAG}=`)));
}

export function trialProfileHits(argv = []) {
  const hits = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (typeof arg !== 'string') continue;
    const next = typeof argv[index + 1] === 'string' ? argv[index + 1] : null;
    if (arg === TRIAL_PROFILE_FLAG) hits.push({ kind: 'bare', value: null, next });
    else if (arg.startsWith(`${TRIAL_PROFILE_FLAG}=`)) hits.push({ kind: 'value', value: arg.slice(TRIAL_PROFILE_FLAG.length + 1), next });
  }
  return hits;
}

const looksLikePath = (value) => typeof value === 'string' && value !== '' && !value.startsWith('-');

// 只认 --zhijian-trial-profile=<目录> 这一种写法；缺失、为空、被拆成两段、重复都算错误。
// fallbackValue 只给启动器用：启动器没写参数时用工作区内的默认隔离目录，应用侧不传（缺参即失败）。
export function parseTrialProfile(argv = [], { fallbackValue = null } = {}) {
  const hits = trialProfileHits(argv);
  if (hits.length === 0) {
    if (fallbackValue != null) return { value: fallbackValue, defaulted: true };
    return { error: { code: 'profile-missing', message: `缺少隔离数据目录参数，请写成 ${TRIAL_PROFILE_FLAG}=<目录>。` } };
  }
  if (hits.length > 1) {
    return { error: { code: 'profile-duplicate', message: `${TRIAL_PROFILE_FLAG} 出现了 ${hits.length} 次，无法确定该用哪个隔离目录。` } };
  }
  const [hit] = hits;
  if (hit.kind === 'bare' || (hit.value === '' && looksLikePath(hit.next))) {
    return { error: { code: 'profile-split', message: `${TRIAL_PROFILE_FLAG} 被拆成了两段（参数与目录分开传），请改用 ${TRIAL_PROFILE_FLAG}=<目录> 的写法。` } };
  }
  if (hit.value === '') {
    return { error: { code: 'profile-empty', message: `${TRIAL_PROFILE_FLAG} 的目录是空的。` } };
  }
  return { value: hit.value, defaulted: false };
}

const PATH_CODES = {
  profile: { label: '隔离数据目录', empty: 'profile-empty', invalid: 'profile-invalid', outside: 'profile-outside-root', official: 'profile-official', same: 'profile-fallback' },
  fallback: { label: '兜底目录', empty: 'fallback-empty', invalid: 'fallback-invalid', outside: 'fallback-outside-root', official: 'fallback-official', same: 'fallback-same' },
};

/**
 * 纯校验：不碰文件系统。kind 决定报错代号与措辞（隔离目录 / 兜底目录）。
 * 目录必须绝对、位于工作区内（root）、不与正式数据目录重叠、不与另一个试用目录相同。
 */
export function checkTrialPath(value, { kind = 'profile', root = null, officialDir = null, otherDir = null, platform = process.platform } = {}) {
  const codes = PATH_CODES[kind] ?? PATH_CODES.profile;
  const bad = (code, message) => ({ error: { code, message } });
  if (typeof value !== 'string' || value === '') return bad(codes.empty, `${codes.label}是空的。`);
  if (value !== value.trim()) return bad(codes.invalid, `${codes.label}首尾有空白：${JSON.stringify(value)}`);
  if (/[\u0000-\u001f]/.test(value)) return bad(codes.invalid, `${codes.label}里有控制字符。`);
  if (!isAbsolute(value)) return bad(codes.invalid, `${codes.label}必须是绝对路径：${value}`);
  const dir = resolve(value);
  if (officialDir && (within(dir, officialDir, platform) || within(officialDir, dir, platform))) return bad(codes.official, `${codes.label}不能与正式数据目录重叠：${officialDir}`);
  if (root && !strictlyInside(dir, root, platform)) return bad(codes.outside, `${codes.label}必须位于工作区内：${root}`);
  if (otherDir && (within(dir, otherDir, platform) || within(otherDir, dir, platform))) return bad(codes.same, `${codes.label}不能和另一个试用目录重叠：${otherDir}`);
  return { dir };
}

export function checkTrialProfile(value, { root = null, officialDir = null, fallbackDir = null, platform = process.platform } = {}) {
  const checked = checkTrialPath(value, { kind: 'profile', root, officialDir, otherDir: fallbackDir, platform });
  return checked.error ? checked : { profile: checked.dir };
}

// 启动器的计划：隔离目录（默认或显式）与兜底目录（固定在工作区内）。
export function resolveTrialLaunch(argv, { root, officialDir = null, platform = process.platform } = {}) {
  if (typeof root !== 'string' || !root) return { error: { code: 'launcher-root', message: '启动器找不到工作区根目录。' } };
  const base = resolve(root);
  const fallback = resolve(base, FALLBACK_DIR);
  const liveFlags = argv.filter((arg) => arg === LIVE_LAUNCH_FLAG || arg.startsWith(LIVE_LAUNCH_FLAG + '='));
  if (liveFlags.length && (argv.length !== 1 || liveFlags[0] !== LIVE_LAUNCH_FLAG)) {
    return { error: { code: 'live-flag-invalid', message: '--live 必须单独使用，真实模式固定使用 .trial-live。' } };
  }
  const live = liveFlags.length === 1;
  const parsed = parseTrialProfile(argv, { fallbackValue: resolve(base, live ? LIVE_PROFILE_DIR : DEFAULT_PROFILE_DIR) });
  if (parsed.error) return { error: parsed.error };
  const checked = checkTrialProfile(parsed.value, { root: base, officialDir, fallbackDir: fallback, platform });
  if (checked.error) return { error: checked.error };
  const fallbackChecked = checkTrialPath(fallback, { kind: 'fallback', root: base, officialDir, platform });
  if (fallbackChecked.error) return { error: fallbackChecked.error };
  return { profile: checked.profile, fallback: fallbackChecked.dir, defaulted: parsed.defaulted, ...(live ? { live } : {}) };
}

// 启动参数：兜底目录由启动器自己拼，参数与目录在同一个参数里，不会被拆开。
export function trialArgs({ root, profile, fallback, live = false }) {
  return [root, `--user-data-dir=${fallback}`, TRIAL_FLAG, `${TRIAL_PROFILE_FLAG}=${profile}`, ...(live ? [LIVE_TRIAL_FLAG] : [])];
}

export function trialEnv(env, fallback) {
  return { ...env, [TRIAL_FALLBACK_ENV]: fallback };
}
