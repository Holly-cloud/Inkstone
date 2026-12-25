import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { macFileName, manifestForFile, manifestForMacFile } from './make-latest.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const repo = 'Holly-Cloud/Inkstone';
const apiBase = 'https://api.cnb.cool';
const gitUrl = 'https://cnb.cool/' + repo + '.git';
const defaultEnvFile = path.join(root, '.env.cnb.local');

// 令牌只从本机环境变量或未跟踪的 .env.cnb.local 读取；不写入仓库、日志或 Git 配置。
export function resolveToken(env = process.env, envFile = defaultEnvFile) {
  const fromEnv = String(env?.CNB_TOKEN ?? '').trim();
  if (fromEnv) return fromEnv;
  if (!existsSync(envFile)) return '';
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/u)) {
    const match = /^\s*(?:export\s+)?CNB_TOKEN\s*=\s*(.*)$/u.exec(line);
    if (!match) continue;
    let value = match[1].trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1);
    }
    if (value) return value;
  }
  return '';
}

function parseOptions(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (item === '--notes') options.notes = argv[++index] ?? '';
    else if (item === '--notes-file') options.notesFile = argv[++index];
    else if (item === '--published-at') options.publishedAt = argv[++index];
    else if (item === '--file') options.file = argv[++index];
    else if (item === '--version') options.version = argv[++index];
    else if (item === '--repo-dir') options.repoDir = argv[++index];
    else if (item === '--mac') options.mac = true;
    else if (item === '--arch') options.arch = argv[++index];
    else if (item === '--dry-run') options.dryRun = true;
    else throw new Error('不认识的参数：' + item);
  }
  return options;
}

function apiError(result) {
  const message = result.data?.errmsg || result.data?.message || result.text || '';
  return String(message).replace(/\s+/gu, ' ').slice(0, 200);
}

async function apiJson(token, method, pathname, body) {
  const headers = { Authorization: 'Bearer ' + token, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(apiBase + pathname, {
    method, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch {}
  return { ok: response.ok, status: response.status, data, text };
}

function gitEnv(token) {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.extraHeader',
    GIT_CONFIG_VALUE_0: 'Authorization: Basic ' + Buffer.from('cnb:' + token).toString('base64'),
  };
}

function runGit(args, { cwd, token, allowFail = false } = {}) {
  const result = spawnSync('git', args, { cwd, env: gitEnv(token), encoding: 'utf8', windowsHide: true });
  if (result.status !== 0 && !allowFail) {
    const detail = String(result.stderr || result.stdout || result.error?.message || '').trim().slice(0, 500);
    throw new Error('git ' + args[0] + ' 失败：' + detail);
  }
  return result;
}

async function ensureRelease(token, tag, version, notes) {
  const pathname = '/' + repo + '/-/releases';
  let result = await apiJson(token, 'GET', pathname + '/tags/' + encodeURIComponent(tag));
  if (result.status === 404) {
    result = await apiJson(token, 'POST', pathname, {
      tag_name: tag, target_commitish: 'main', name: tag,
      body: notes, draft: false, prerelease: false, make_latest: 'true',
    });
    if (!result.ok && result.status !== 201) {
      throw new Error('创建 CNB Release 失败（HTTP ' + result.status + '）：' + apiError(result)
        + '。若仓库还没有 main 分支，请先在 CNB 仓库提交初始 commit（README 或 update/latest.json）后重试。');
    }
  }
  if (!result.ok) throw new Error('查询 CNB Release 失败（HTTP ' + result.status + '）：' + apiError(result));
  const id = result.data?.id;
  if (!id) throw new Error('CNB 返回的 Release 缺少 id。');
  return String(id);
}

async function uploadAsset(token, releaseId, file, manifest) {
  const basePath = '/' + repo + '/-/releases/' + encodeURIComponent(releaseId);
  const upload = await apiJson(token, 'POST', basePath + '/asset-upload-url', {
    asset_name: manifest.url.slice(manifest.url.lastIndexOf('/') + 1),
    size: manifest.size, overwrite: true, ttl: 0,
  });
  if (!upload.ok || !upload.data?.upload_url || !upload.data?.verify_url) {
    throw new Error('获取 CNB 附件上传地址失败（HTTP ' + upload.status + '）：' + apiError(upload));
  }
  const body = Readable.toWeb(createReadStream(file));
  const put = await fetch(upload.data.upload_url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(manifest.size) },
    body, duplex: 'half', signal: AbortSignal.timeout(30 * 60 * 1000),
  });
  if (!put.ok) throw new Error('上传安装包到 CNB 失败（HTTP ' + put.status + '）。');
  const verifyUrl = /^https?:\/\//iu.test(upload.data.verify_url)
    ? upload.data.verify_url
    : apiBase + (upload.data.verify_url.startsWith('/') ? '' : '/') + upload.data.verify_url;
  const verify = await fetch(verifyUrl, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' },
    signal: AbortSignal.timeout(60000),
  });
  if (!verify.ok) throw new Error('确认 CNB 附件上传失败（HTTP ' + verify.status + '）。');
}

async function publishManifest(token, repoDir, manifest, manifestRel = 'update/latest.json') {
  if (!existsSync(path.join(repoDir, '.git'))) {
    await mkdir(path.dirname(repoDir), { recursive: true });
    const clone = spawnSync('git', ['clone', gitUrl, repoDir], { env: gitEnv(token), encoding: 'utf8', windowsHide: true });
    if (clone.status !== 0) {
      const detail = String(clone.stderr || clone.stdout || clone.error?.message || '').trim().slice(0, 500);
      throw new Error('克隆 CNB 仓库失败：' + detail);
    }
  }
  runGit(['fetch', 'origin'], { cwd: repoDir, token });
  const remoteMain = runGit(['rev-parse', '--verify', '--quiet', 'origin/main'], { cwd: repoDir, token, allowFail: true });
  if (remoteMain.status === 0) runGit(['checkout', '-B', 'main', 'origin/main'], { cwd: repoDir, token });
  else {
    const head = runGit(['checkout', '-B', 'main'], { cwd: repoDir, token, allowFail: true });
    if (head.status !== 0) runGit(['symbolic-ref', 'HEAD', 'refs/heads/main'], { cwd: repoDir, token });
  }
  const manifestFile = path.join(repoDir, ...manifestRel.split('/'));
  await mkdir(path.dirname(manifestFile), { recursive: true });
  await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  runGit(['add', manifestRel], { cwd: repoDir, token });
  const staged = runGit(['diff', '--cached', '--quiet'], { cwd: repoDir, token, allowFail: true });
  if (staged.status !== 0) {
    runGit(['-c', 'user.name=Holly-cloud', '-c', 'user.email=379305497@qq.com', 'commit', '-m', 'chore(release): 发布 ' + manifest.version + (manifestRel === 'update/latest-mac.json' ? ' Mac ' : ' ') + '更新清单'], { cwd: repoDir, token });
  }
  runGit(['push', 'origin', 'main'], { cwd: repoDir, token });
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const version = String(options.version ?? pkg.version);
  const mac = options.mac === true;
  const arch = options.arch ?? 'arm64';
  if (!mac && options.arch) throw new Error('--arch 只用于 --mac 发布。');
  const defaultName = mac ? macFileName({ version, arch }) : 'Inkstone-Setup-' + version + '-x64.exe';
  const file = options.file ? path.resolve(options.file) : path.join(root, 'dist', defaultName);
  if (!existsSync(file)) throw new Error('没有找到安装包：' + file + '。先运行 ' + (mac ? 'npm run dist:mac' : 'npm run dist:win') + '。');
  const notes = options.notesFile ? await readFile(path.resolve(options.notesFile), 'utf8') : (options.notes ?? '');
  const publishedAt = options.publishedAt ?? new Date().toISOString();
  const manifest = mac
    ? await manifestForMacFile({ file, version, arch, notes, publishedAt })
    : await manifestForFile({ file, version, notes, publishedAt });
  const manifestRel = mac ? 'update/latest-mac.json' : 'update/latest.json';
  console.log('版本：' + manifest.version);
  console.log('平台：' + (mac ? 'darwin-' + manifest.arch : 'win32-x64'));
  console.log('安装包：' + file);
  console.log('大小：' + manifest.size + ' 字节');
  console.log('SHA-256：' + manifest.sha256);
  console.log('清单地址：' + manifest.url);
  console.log('清单文件：' + manifestRel + '（上传与推送会写入 CNB 仓库）');
  if (options.dryRun) {
    console.log('试运行：只生成并核对清单字段，未上传、未提交、未推送。');
    return;
  }
  const token = resolveToken();
  if (!token) throw new Error('缺少 CNB 令牌：设置环境变量 CNB_TOKEN，或在仓库根写入不进 git 的 .env.cnb.local（CNB_TOKEN=...）。');
  const tag = 'v' + version;
  const releaseId = await ensureRelease(token, tag, version, manifest.notes);
  await uploadAsset(token, releaseId, file, manifest);
  const repoDir = path.resolve(options.repoDir ?? path.join(root, '.tmp', 'cnb-release', 'repo'));
  await publishManifest(token, repoDir, manifest, manifestRel);
  console.log('已上传为 CNB Release 附件（' + tag + '），并提交推送 ' + manifestRel + '（版本 ' + manifest.version + '）。');
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
const currentPath = path.resolve(fileURLToPath(import.meta.url));
if (invokedPath && invokedPath.toLowerCase() === currentPath.toLowerCase()) {
  main().catch((error) => { console.error(error?.message || String(error)); process.exitCode = 1; });
}
