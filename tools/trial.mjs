// 试用入口：默认把数据放进工作区里的假 profile，不碰正式数据目录。
//
// 用法（在工作区根目录）：
//   node tools/trial.mjs                                   数据放在 <工作区>\.trial-profile
//   node tools/trial.mjs --zhijian-trial-profile=<目录>     数据放在指定目录（绝对路径，必须在工作区内）
//
// 启动器自己先校验，不合格就不启动：参数写法、是否落在工作区内、路径上有没有链接或目录联接、
// 隔离目录里已有的数据库与旁路文件是不是链接或硬链接。启动后应用会在初始化之前再核对一次（desktop/trial.mjs）。
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launchTrial, trialBinary } from './trial-launch.mjs';
import { inspectProfileContents, inspectStoreFiles, inspectTrialPath } from '../src/desktop/trial/files.mjs';
import { appDataDir, officialDataDir, resolveTrialLaunch, samePath, TRIAL_PROFILE_FLAG } from '../src/desktop/trial/paths.mjs';
import { currentPlatform } from '../src/desktop/platform/index.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const platform = currentPlatform().id;
const binary = trialBinary(root, platform);
const plan = resolveTrialLaunch(process.argv.slice(2), { root, officialDir: officialDataDir(appDataDir({ platform }), platform), platform });

function refuse(code, message) {
  console.error(`纸间试用入口已拒绝启动（${code}）：${message}`);
  console.error(`请改用 ${TRIAL_PROFILE_FLAG}=<工作区内的绝对路径>，或直接运行 node tools/trial.mjs 使用默认隔离目录。`);
  process.exit(1);
}

if (plan.error) refuse(plan.error.code, plan.error.message);

// 拉起 Electron 之前：兜底目录与隔离目录都必须是工作区内的真实目录，路径上不能有链接。
const fallbackChain = inspectTrialPath(root, plan.fallback, { platform });
if (!fallbackChain.ok) {
  const code = fallbackChain.code === 'link' ? 'fallback-link' : fallbackChain.code === 'outside-root' ? 'fallback-outside-root' : fallbackChain.code === 'root-unusable' ? 'root-unusable' : 'fallback-unreadable';
  refuse(code, `兜底目录不安全（${fallbackChain.detail}）：它的真实目标可能不在工作区内。`);
}
const profileChain = inspectTrialPath(root, plan.profile, { platform });
if (!profileChain.ok) {
  const code = profileChain.code === 'link' ? 'profile-link' : profileChain.code === 'outside-root' ? 'profile-outside-root' : profileChain.code === 'root-unusable' ? 'root-unusable' : 'profile-unreadable';
  refuse(code, `隔离数据目录不安全（${profileChain.detail}）：它的真实目标可能不在工作区内。`);
}
const store = inspectStoreFiles(plan.profile);
if (!store.ok) {
  const [problem] = store.problems;
  const code = problem.reason === 'link' ? 'store-link' : problem.reason === 'hardlink' ? 'store-hardlink' : problem.reason === 'not-file' ? 'store-not-file' : 'store-unreadable';
  refuse(code, `隔离目录里的 ${problem.file} 不是可以直接打开的普通文件（${problem.detail}），拒绝沿链接访问其他文件。`);
}

for (const [dir, chain] of [[plan.fallback, fallbackChain], [plan.profile, profileChain]]) {
  if (samePath(chain.existing, dir)) {
    const contents = inspectProfileContents(dir);
    if (!contents.ok) refuse('profile-contents-unsafe', `试用目录包含无法安全使用的项目：${contents.detail}`);
  }
}

if (!existsSync(binary)) {
  console.error(`纸间试用：找不到 Electron 可执行文件 ${binary}，请先在工作区里安装依赖。`);
  process.exit(1);
}

console.log(plan.live ? '纸间：真实模型模式（使用软件内的模型线路设置）' : '纸间：离线试用模式');
console.log(`纸间试用：数据目录 ${plan.profile}${plan.defaulted ? '（默认）' : ''}`);
console.log(`纸间试用：兜底目录 ${plan.fallback}（Chromium 启动即用）`);

const child = launchTrial({ binary, root, profile: plan.profile, fallback: plan.fallback, live: plan.live });
console.log(`纸间试用：已启动（pid=${child.pid ?? '未知'}），关掉应用窗口即退出。`);
child.on('error', (error) => {
  console.error(`纸间试用：无法启动 Electron：${error.message}`);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  process.exit(code == null ? (signal ? 1 : 0) : code);
});
