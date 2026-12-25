import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(import.meta.dirname, '../..');
const stableVersion = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/u;
const digest = /^[a-f\d]{64}$/u;
const macArchPattern = /^[a-z0-9][a-z0-9_-]{0,15}$/u;

export function macFileName({ version, arch = 'arm64' } = {}) {
  if (typeof version !== 'string' || !stableVersion.test(version)) throw new Error('版本号必须是 x.y.z 正式版本。');
  if (typeof arch !== 'string' || !macArchPattern.test(arch)) throw new Error('Mac 架构必须是 arm64 或 x64 等小写标识。');
  return 'Inkstone-' + version + '-mac-' + arch + '.dmg';
}

export function buildLatestManifest({
  version, size, sha256, notes = '', publishedAt = new Date().toISOString(),
  repo = 'Holly-Cloud/Inkstone', channel = 'stable',
} = {}) {
  if (channel !== 'stable') throw new Error('只生成 stable 正式版清单。');
  if (typeof version !== 'string' || !stableVersion.test(version)) throw new Error('版本号必须是 x.y.z 正式版本。');
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('安装包大小必须是正整数。');
  const hash = String(sha256 ?? '').toLowerCase();
  if (!digest.test(hash)) throw new Error('SHA-256 必须是 64 位十六进制。');
  if (typeof notes !== 'string') throw new Error('更新说明必须是文本。');
  if (typeof publishedAt !== 'string' || Number.isNaN(Date.parse(publishedAt))) throw new Error('发布时间必须是有效的日期字符串。');
  const fileName = 'Inkstone-Setup-' + version + '-x64.exe';
  return {
    channel,
    version,
    url: 'https://cnb.cool/' + repo + '/-/releases/download/v' + version + '/' + fileName,
    size,
    sha256: hash,
    publishedAt,
    notes: notes.trim(),
  };
}

// Mac 专用清单 update/latest-mac.json：只写 Mac DMG 与架构，Windows 清单保持原样互不影响。
export function buildMacManifest({
  version, arch = 'arm64', size, sha256, notes = '', publishedAt = new Date().toISOString(),
  repo = 'Holly-Cloud/Inkstone', channel = 'stable',
} = {}) {
  if (channel !== 'stable') throw new Error('只生成 stable 正式版清单。');
  const fileName = macFileName({ version, arch });
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('安装包大小必须是正整数。');
  const hash = String(sha256 ?? '').toLowerCase();
  if (!digest.test(hash)) throw new Error('SHA-256 必须是 64 位十六进制。');
  if (typeof notes !== 'string') throw new Error('更新说明必须是文本。');
  if (typeof publishedAt !== 'string' || Number.isNaN(Date.parse(publishedAt))) throw new Error('发布时间必须是有效的日期字符串。');
  return {
    channel,
    version,
    platform: 'darwin',
    arch,
    url: 'https://cnb.cool/' + repo + '/-/releases/download/v' + version + '/' + fileName,
    size,
    sha256: hash,
    publishedAt,
    notes: notes.trim(),
  };
}

export async function manifestForMacFile({ file, version, arch = 'arm64', notes = '', publishedAt }) {
  const expectedName = macFileName({ version, arch });
  if (path.basename(file) !== expectedName) throw new Error('Mac 安装包文件名必须是 ' + expectedName + '，实际是：' + path.basename(file));
  const stat = statSync(file);
  if (!stat.isFile() || stat.size <= 0) throw new Error('安装包不存在或不是文件：' + file);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return buildMacManifest({ version, arch, size: stat.size, sha256: hash.digest('hex'), notes, publishedAt });
}

export async function manifestForFile({ file, version, notes = '', publishedAt }) {
  if (typeof version !== 'string' || !stableVersion.test(version)) throw new Error('版本号必须是 x.y.z 正式版本。');
  const expectedName = 'Inkstone-Setup-' + version + '-x64.exe';
  if (path.basename(file) !== expectedName) throw new Error('安装包文件名必须是 ' + expectedName + '，实际是：' + path.basename(file));
  const stat = await statSync(file);
  if (!stat.isFile() || stat.size <= 0) throw new Error('安装包不存在或不是文件：' + file);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return buildLatestManifest({ version, size: stat.size, sha256: hash.digest('hex'), notes, publishedAt });
}

function parseOptions(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (item === '--notes') options.notes = argv[++index] ?? '';
    else if (item === '--notes-file') options.notesFile = argv[++index];
    else if (item === '--published-at') options.publishedAt = argv[++index];
    else if (item === '--out') options.out = argv[++index];
    else if (item === '--file') options.file = argv[++index];
    else if (item === '--mac') options.mac = true;
    else if (item === '--arch') options.arch = argv[++index];
    else throw new Error('不认识的参数：' + item);
  }
  return options;
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const version = pkg.version;
  const mac = options.mac === true;
  const arch = options.arch ?? 'arm64';
  if (!mac && options.arch) throw new Error('--arch 只用于 --mac 清单。');
  const defaultName = mac ? macFileName({ version, arch }) : 'Inkstone-Setup-' + version + '-x64.exe';
  const file = options.file ? path.resolve(options.file) : path.join(root, 'dist', defaultName);
  if (!existsSync(file)) throw new Error('没有找到安装包：' + file + '。先运行 ' + (mac ? 'npm run dist:mac' : 'npm run dist:win') + '。');
  const notes = options.notesFile ? await readFile(path.resolve(options.notesFile), 'utf8') : (options.notes ?? '');
  const publishedAt = options.publishedAt ?? new Date().toISOString();
  const manifest = mac
    ? await manifestForMacFile({ file, version, arch, notes, publishedAt })
    : await manifestForFile({ file, version, notes, publishedAt });
  // update/latest.json 是源码仓库冻结的旧 GitHub 清单；新清单默认写到不进 git 的暂存目录。
  const out = path.resolve(options.out ?? path.join(root, '.tmp', 'cnb-release', 'update', mac ? 'latest-mac.json' : 'latest.json'));
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log('已生成' + (mac ? ' Mac ' : '') + '更新清单：' + out);
  console.log('  版本：' + manifest.version);
  if (mac) console.log('  平台：darwin-' + manifest.arch);
  console.log('  资产：' + manifest.url);
  console.log('  大小：' + manifest.size + ' 字节');
  console.log('  SHA-256：' + manifest.sha256);
  console.log('接下来：用 tools/release/publish-cnb.mjs' + (mac ? ' --mac --arch ' + arch : '') + ' 把安装包上传为 CNB Release 附件并更新 CNB 仓库 ' + (mac ? 'update/latest-mac.json' : 'update/latest.json') + '。本脚本只生成清单，不上传、不提交、不推送。');
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const currentPath = path.resolve(fileURLToPath(import.meta.url));
if (invokedPath && invokedPath.toLowerCase() === currentPath.toLowerCase()) {
  main().catch((error) => { console.error(error?.message || String(error)); process.exitCode = 1; });
}
