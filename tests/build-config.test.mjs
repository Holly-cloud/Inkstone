import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = join(import.meta.dirname, '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const build = pkg.build;

test('Windows 构建配置保持原样：共享字段、NSIS 与 dist:win 流程未变', () => {
  assert.equal(build.appId, 'com.inkstone.write');
  assert.equal(build.productName, 'Inkstone');
  assert.equal(build.artifactName, 'Inkstone-Setup-${version}-${arch}.${ext}');
  assert.equal(build.asar, true);
  assert.deepEqual(build.extraResources, [{ from: 'builtin-key.json', to: 'builtin-key.json' }]);
  assert.deepEqual(build.files, [
    'src/**/*',
    '!src/model-access/*-stub.mjs',
    '!src/project/example-project.js',
    'package.json',
  ]);
  assert.equal(build.directories.output, 'dist');
  assert.deepEqual(build.win, {
    target: 'nsis',
    icon: 'design/icon/inkstone.ico',
    forceCodeSigning: false,
  });
  assert.deepEqual(build.nsis, {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    runAfterFinish: true,
    shortcutName: '纸间Inkstone',
    uninstallDisplayName: '纸间Inkstone ${version}',
    include: 'installer.nsh',
  });
  assert.equal(pkg.scripts['dist:win'], 'node tools/build/check-builtin-key.mjs && install-electron && node tools/build/dist-win.mjs');
  for (const file of ['build/installer.nsh', 'design/icon/inkstone.ico', 'tools/build/dist-win.mjs', 'tools/build/check-builtin-key.mjs']) {
    assert.equal(existsSync(join(root, file)), true, file + ' 应存在');
  }
  const distWin = readFileSync(join(root, 'tools/build/dist-win.mjs'), 'utf8');
  assert.ok(distWin.includes("'--win', 'nsis', '--x64'"), '仍先产出内层 NSIS 安装包');
  assert.ok(distWin.includes("'--win', 'portable', '--x64'"), '仍用 portable 打外层安装向导');
  assert.ok(distWin.includes('Inkstone-Setup-'), 'Windows 产物命名不变');
});

test('Mac 内部版配置：未签名/ad-hoc、默认仅 dmg、无公证/entitlements/publish、最低 macOS 13', () => {
  assert.ok(build.mac && typeof build.mac === 'object', '缺少 build.mac');
  const mac = build.mac;
  const targets = Array.isArray(mac.target) ? mac.target : [mac.target];
  assert.deepEqual(targets, ['dmg'], 'Mac 默认 target 仅 dmg');
  assert.equal(targets.includes('zip'), false, '默认不产出 zip');
  assert.equal(targets.includes('mas'), false);
  assert.equal(targets.includes('pkg'), false);
  assert.equal(mac.artifactName, 'Inkstone-${version}-mac-${arch}.${ext}');
  assert.notEqual(mac.artifactName, build.artifactName, 'Mac 产物命名与 Windows 区分');
  assert.match(mac.artifactName, /^Inkstone-.*-mac-.*\./u);
  assert.equal(typeof mac.category, 'string');
  assert.ok(mac.category.length > 0);
  assert.equal(mac.icon, 'design/icon/inkstone-icon-1024.png');
  assert.equal(mac.minimumSystemVersion, '13.0');
  assert.equal(Object.hasOwn(mac, 'identity'), true);
  assert.ok(mac.identity === null || mac.identity === '-', 'identity 应为 null 或 "-"（ad-hoc）');
  assert.equal(mac.hardenedRuntime, false);
  for (const forbidden of ['notarize', 'entitlements', 'entitlementsInherit', 'mas', 'publish']) {
    assert.equal(Object.hasOwn(mac, forbidden), false, 'Mac 配置不应包含 ' + forbidden);
  }
  assert.equal(Object.hasOwn(build, 'publish'), false);
  assert.equal(Object.hasOwn(build, 'mas'), false);
  assert.deepEqual(build.extraResources, [{ from: 'builtin-key.json', to: 'builtin-key.json' }]);

  const icon = readFileSync(join(root, mac.icon));
  assert.deepEqual([...icon.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], '图标应为 PNG');
  assert.equal(icon.readUInt32BE(16), 1024, '图标宽度应为 1024');
  assert.equal(icon.readUInt32BE(20), 1024, '图标高度应为 1024');

  assert.equal(pkg.scripts['dist:mac'], 'node tools/build/check-builtin-key.mjs && install-electron && electron-builder --mac');
});

test('macOS arm64 CI 工作流：tag/手动触发、密钥只来自 Secret、只上传 artifact 不建 Release', () => {
  const workflowPath = join(root, '.github/workflows/macos-dmg.yml');
  assert.equal(existsSync(workflowPath), true, '缺少 macOS 构建工作流');
  const workflow = readFileSync(workflowPath, 'utf8');
  assert.match(workflow, /tags:\s*\r?\n\s*- 'v\*'/u, 'tag v* 触发');
  assert.ok(workflow.includes('workflow_dispatch:'), '支持手动触发');
  assert.match(workflow, /runs-on: macos-15-intel\r?\n/u, '使用可用的 macOS Intel runner 交叉构建 arm64 DMG（arm64 runner 容量受限、macos-14 已停用）');
  assert.ok(workflow.includes('secrets.BUILTIN_KEY_JSON'), '密钥来自仓库 Secret BUILTIN_KEY_JSON');
  assert.ok(workflow.includes('npm ci'), '按 lockfile 安装');
  assert.ok(workflow.includes('npm run dist:mac -- --arm64 --publish never'), '只构建 arm64 DMG，并显式禁止 CI 隐式发布（否则 electron-builder 会因缺少 GH_TOKEN 失败）');
  assert.ok(workflow.includes('actions/upload-artifact@v4'), '上传 DMG 为 artifact');
  assert.ok(workflow.includes('dist/Inkstone-*-mac-arm64.dmg'), 'artifact 匹配 DMG 文件名');
  assert.ok(workflow.includes('if [ -z "$BUILTIN_KEY_JSON" ]'), 'Secret 缺失时明确失败');
  assert.equal(workflow.includes('gh release'), false, '不创建 GitHub Release');
  assert.equal(workflow.includes('softprops/action-gh-release'), false, '不创建 GitHub Release');
  assert.equal(workflow.includes('sk-'), false, '工作流不包含任何密钥值');
});

test('更新/发布工具保持 Windows 旧客户端兼容、支持 Mac DMG，且未新增依赖', () => {
  const makeLatest = readFileSync(join(root, 'tools/release/make-latest.mjs'), 'utf8');
  assert.ok(makeLatest.includes("'Inkstone-Setup-' + version + '-x64.exe'"), '发布清单仍匹配 Windows exe 文件名');
  assert.ok(makeLatest.includes("'-mac-' + arch + '.dmg'"), 'Mac 清单匹配按架构命名的 DMG');
  assert.ok(makeLatest.includes("latest-mac.json"), 'Mac 清单写入独立的 update/latest-mac.json');
  const publish = readFileSync(join(root, 'tools/release/publish-cnb.mjs'), 'utf8');
  assert.ok(publish.includes("'--mac'"), '发布脚本支持 --mac');
  assert.ok(publish.includes("update/latest.json"), 'Windows 发布流程保持兼容');
  const latest = JSON.parse(readFileSync(join(root, 'update/latest.json'), 'utf8'));
  assert.match(latest.url, /Inkstone-Setup-[\d.]+-x64\.exe$/u, '旧更新清单仍指向 Windows 安装包');
  assert.equal(Object.hasOwn(pkg, 'dependencies'), false);
  assert.deepEqual(Object.keys(pkg.devDependencies).sort(), ['electron', 'electron-builder', 'playwright-core']);
});
