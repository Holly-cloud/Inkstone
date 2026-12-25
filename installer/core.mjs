// 安装向导的纯逻辑：不依赖 Electron，便于单元测试与复盘。
export const PAGES = ['welcome', 'location', 'installing', 'finish'];
export const PHASES = [
  { id: 'prepare', label: '准备安装' },
  { id: 'write', label: '写入应用文件' },
  { id: 'finish', label: '创建快捷方式' },
];
export const APP_ID = 'com.inkstone.write';
// 与 electron-builder 的 UUID.v5(appId, ELECTRON_BUILDER_NS_UUID) 一致；变更 appId 会破坏升级。
export const APP_GUID = '0196917a-5d46-561b-876c-3349bf17f400';
export const INSTALL_DIR_NAME = 'Inkstone';
export const CANCELLED_MESSAGE = '已写入的文件可能不完整，可重新安装。';
const INVALID_SEGMENT = /[<>:"|?*\u0000-\u001f]/u;

export function normalizeInstallDir(raw) {
  const original = typeof raw === 'string' ? raw : '';
  let value = original.trim();
  while (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1).trim();
  if (!value) return { ok: false, error: '请输入安装文件夹。' };
  value = value.replace(/\//gu, '\\');
  const unc = value.startsWith('\\\\');
  let body = unc ? value.slice(2) : value;
  body = body.replace(/\\+/gu, '\\').replace(/\\+$/u, '');
  if (!body) return { ok: false, error: '请输入完整的安装路径。' };
  const parts = body.split('\\');
  if (unc) {
    if (parts.length < 2 || !parts[0] || !parts[1]) return { ok: false, error: '请输入完整的网络路径，例如 \\\\服务器\\共享\\Inkstone。' };
  } else {
    if (!/^[A-Za-z]:$/u.test(parts[0])) return { ok: false, error: '请输入完整的绝对路径，例如 C:\\Users\\你的名字\\AppData\\Local\\Programs\\Inkstone。' };
  }
  const rest = unc ? parts.slice(2) : parts.slice(1);
  for (const part of rest) {
    if (!part || part === '.' || part === '..' || INVALID_SEGMENT.test(part)) return { ok: false, error: '路径中包含不能使用的字符或目录名。' };
  }
  if (rest.length === 0 && !unc) return { ok: false, error: '不能直接安装到磁盘根目录，请选择一个文件夹。' };
  let normalized = unc ? '\\\\' + parts.join('\\') : parts[0] + '\\' + rest.join('\\');
  const last = normalized.split('\\').at(-1).toLowerCase();
  if (last !== INSTALL_DIR_NAME.toLowerCase()) normalized += '\\' + INSTALL_DIR_NAME;
  return { ok: true, value: normalized };
}

export function defaultInstallDir(env = process.env) {
  const base = String(env?.LOCALAPPDATA ?? env?.APPDATA ?? '').trim();
  if (!base) return { ok: false, error: '无法确定当前用户的应用数据目录，请手动填写安装位置。' };
  return normalizeInstallDir(base + '\\Programs\\' + INSTALL_DIR_NAME);
}

// NSIS 的 /D= 必须是最后一个参数；静默安装由外层负责在完成后打开应用，不传 --force-run。
export function buildNsisArgs(installDir) {
  const normalized = normalizeInstallDir(installDir);
  if (!normalized.ok) throw new Error(normalized.error);
  return ['/S', '/D=' + normalized.value];
}

export function parseRegQueryValue(output, name) {
  const text = String(output ?? '').replace(/\r\n/gu, '\n');
  const pattern = new RegExp('^\\s*' + name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&') + '\\s+REG_(?:SZ|EXPAND_SZ)\\s+(.+?)\\s*$', 'imu');
  const match = pattern.exec(text);
  return match ? match[1].trim() : '';
}

export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(1) + ' GB';
  if (n >= 1024 ** 2) return Math.round(n / 1024 ** 2) + ' MB';
  return Math.max(1, Math.round(n / 1024)) + ' KB';
}

export function formatFreeSpace(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(1) + ' GB';
  return formatBytes(n);
}

export function parseLaunchArgs(argv) {
  const list = Array.isArray(argv) ? argv : [];
  const demo = list.includes('--demo');
  const pageArg = list.find((item) => typeof item === 'string' && item.startsWith('--demo-page='));
  const demoPage = pageArg ? pageArg.slice('--demo-page='.length) : (demo ? 'welcome' : null);
  const setupArg = list.find((item) => typeof item === 'string' && item.startsWith('--inner-setup='));
  return {
    demo: demo || Boolean(demoPage),
    demoPage: PAGES.includes(demoPage) || demoPage === 'progress' ? demoPage : (demo ? 'welcome' : null),
    innerSetup: setupArg ? setupArg.slice('--inner-setup='.length) : null,
  };
}

export function phaseStates(activeIndex, failed = false) {
  return PHASES.map((phase, index) => ({
    ...phase,
    status: failed && index === activeIndex ? 'error' : index < activeIndex ? 'done' : index === activeIndex ? 'active' : 'pending',
  }));
}

export function initialInstallState({ installDir = '', demo = false, demoPage = null, sizeText = '', freeText = '', version = '' } = {}) {
  const base = {
    page: 'welcome',
    installDir,
    pathError: '',
    phases: phaseStates(-1),
    phaseIndex: -1,
    failure: null,
    runOpen: true,
    attempt: 0,
    demo,
    sizeText,
    freeText,
    version,
  };
  if (demoPage === 'location') return { ...base, page: 'location' };
  if (demoPage === 'installing' || demoPage === 'progress') return { ...base, page: 'installing', phases: phaseStates(1), phaseIndex: 1 };
  if (demoPage === 'finish') return { ...base, page: 'finish', phases: phaseStates(PHASES.length) };
  return base;
}

export function reduce(state, action) {
  switch (action?.type) {
    case 'NEXT':
      return state.page === 'welcome' ? { ...state, page: 'location', pathError: '' } : state;
    case 'BACK':
      return state.page === 'location' ? { ...state, page: 'welcome', pathError: '' } : state;
    case 'SET_PATH':
      return state.page === 'location' ? { ...state, installDir: String(action.path ?? ''), pathError: '' } : state;
    case 'START': {
      if (state.page !== 'location') return state;
      const normalized = normalizeInstallDir(action.path ?? state.installDir);
      if (!normalized.ok) return { ...state, installDir: String(action.path ?? state.installDir), pathError: normalized.error };
      return {
        ...state,
        page: 'installing',
        installDir: normalized.value,
        pathError: '',
        phases: phaseStates(0),
        phaseIndex: 0,
        failure: null,
        attempt: state.attempt + 1,
      };
    }
    case 'PHASE': {
      if (state.page !== 'installing' || state.failure) return state;
      const index = PHASES.findIndex((phase) => phase.id === action.phase);
      if (index <= state.phaseIndex || index >= PHASES.length) return state;
      return { ...state, phaseIndex: index, phases: phaseStates(index) };
    }
    case 'COMPLETE':
      if (state.page !== 'installing' || state.failure || action.verified !== true) return state;
      return { ...state, page: 'finish', phases: phaseStates(PHASES.length), phaseIndex: PHASES.length, failure: null, runOpen: true };
    case 'FAIL':
      if (state.page !== 'installing') return state;
      return {
        ...state,
        failure: { message: String(action.message || '安装未能完成，请重试。'), cancelled: Boolean(action.cancelled) },
        phases: phaseStates(state.phaseIndex, true),
      };
    case 'RETRY':
      if (state.page !== 'installing' || !state.failure) return state;
      return { ...state, failure: null, phases: phaseStates(0), phaseIndex: 0, attempt: state.attempt + 1 };
    case 'BACK_TO_LOCATION':
      if (state.page !== 'installing' || !state.failure) return state;
      return { ...state, page: 'location', failure: null, phases: phaseStates(-1), phaseIndex: -1, pathError: '' };
    case 'SET_RUN_OPEN':
      return state.page === 'finish' ? { ...state, runOpen: Boolean(action.value) } : state;
    default:
      return state;
  }
}

// 安装内核是现有 NSIS 静默包，拿不到逐文件进度；只展示真实阶段，不编造百分比。
export function progressView(state) {
  return {
    phases: state.phases,
    indeterminate: true,
    percent: null,
    label: PHASES[Math.max(0, state.phaseIndex)]?.label ?? '',
  };
}
