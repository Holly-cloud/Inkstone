import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { advancedSettingsHtml, clearConfirmHtml, clearScopes, updateTone } from '../src/workspace/advanced-settings-view.js';

const base = {
  modelConnection: { mode: 'live' },
  gateways: [
    { name: 'Pa 线路', baseUrl: 'https://cf.api.fan' },
    { name: 'BL 线路', baseUrl: 'https://buliangrenai.com' },
  ],
  models: [],
  service: 'http://127.0.0.1:8080',
  source: 'local',
  account: null,
  cloudProblem: '',
  developerMode: true,
  canClearData: true,
  currentVersion: '0.3.15',
  versionLine: '已连接更新服务 · 云端版本 v0.3.15 · 当前 v0.3.15 · 已是最新',
  updateState: { state: 'none', connected: true, currentVersion: '0.3.15' },
};

test('高级设置宽面板：双栏、真实线路、未登录表单与固定版本底栏', () => {
  const html = advancedSettingsHtml(base);
  assert.match(html, /class="adv-root" data-advanced-root><div class="adv-panel">/u);
  assert.match(html, /<h1 id="dialog-title">高级设置<\/h1>/u);
  assert.match(html, /模型 · 账号 · 本机数据/u);
  assert.match(html, /data-action="close-dialog"[^>]*title="关闭"[^>]*aria-label="关闭"/u);
  assert.match(html, /class="adv-top-grid"/u);
  for (const text of ['Pa 线路', 'https://cf.api.fan', 'BL 线路', 'https://buliangrenai.com', '本机密钥', '在模型设置中管理密钥和岗位模型。']) {
    assert.ok(html.includes(text), '模型线路卡片包含：' + text);
  }
  assert.equal((html.match(/data-action="open-model-page"/gu) || []).length, 1);
  assert.match(html, /<label class="ui-field-label" for="cloud-server">服务地址<\/label>/u);
  assert.match(html, /id="cloud-server" name="cloud-server"[^>]*value="http:\/\/127\.0\.0\.1:8080"/u);
  assert.match(html, /<label class="ui-field-label" for="cloud-username">用户名<\/label>/u);
  assert.match(html, /<label class="ui-field-label" for="cloud-password">密码<\/label>/u);
  assert.match(html, /name="cloud-password" type="password"/u);
  assert.match(html, /data-login-error role="alert" hidden/u);
  assert.match(html, /data-action="cloud-login"[^>]*><span>登录云端<\/span>/u);
  assert.equal((html.match(/name="cloud-server"[^>]*value="http:\/\/127\.0\.0\.1:8080"/gu) || []).length, 1, '未登录态只在地址输入框显示一次服务地址');
  assert.doesNotMatch(html, /云端服务：|云端服务地址/u, '不重复展示服务地址');
  assert.match(html, /纸间<\/span><span class="adv-version-num">v0\.3\.15<\/span>/u);
  assert.match(html, /data-update-cloud>已连接更新服务 · 云端版本 v0\.3\.15 · 当前 v0\.3\.15 · 已是最新<\/span>/u);
  assert.match(html, /data-update-dot data-tone="ok"/u);
  assert.equal((html.match(/data-action="update-check"/gu) || []).length, 1);
  assert.doesNotMatch(html, /预览控制|演示：|demo-dock/u);
});

test('模型不可用与云端连接异常都有明确提示', () => {
  const html = advancedSettingsHtml({
    ...base,
    modelConnection: { mode: 'unavailable' },
    cloudProblem: '连不上云端服务。',
  });
  assert.match(html, /模型设置里没有可用模型，无法生成。/u);
  assert.match(html, /云端服务连接异常：连不上云端服务。/u);
  assert.match(html, /data-tone="warn">连接异常<\/span>/u);
});

test('云端已登录：账号、服务地址、可折叠模型列表与退出入口；空列表有状态', () => {
  const models = [
    { id: 'wr-01', name: '纸间写作', model: 'ink-pro', service: 'deepseek' },
    { id: 'wr-02', name: '快速校对', model: 'ink-fast', service: 'deepseek' },
  ];
  const html = advancedSettingsHtml({ ...base, source: 'cloud', account: { id: 'a1', username: 'synthetic-author' }, models, service: 'https://cloud.example.test' });
  assert.match(html, /已登录<\/span>/u);
  assert.match(html, /云端线路<\/span>/u);
  assert.match(html, /<dt>账号<\/dt><dd>synthetic-author<\/dd>/u);
  assert.match(html, /<dt>服务地址<\/dt><dd><code>https:\/\/cloud\.example\.test<\/code><\/dd>/u);
  assert.equal((html.match(/https:\/\/cloud\.example\.test/gu) || []).length, 1, '已登录态不重复展示服务地址');
  assert.match(html, /<details class="adv-models" open><summary><span>云端模型<\/span>/u);
  assert.match(html, /2 个<\/span>/u);
  assert.ok(html.includes('纸间写作 · ink-pro'));
  assert.ok(html.includes('服务端模型 wr-01 · deepseek'));
  assert.match(html, /data-action="cloud-logout"[^>]*><span>退出云端账号<\/span>/u);
  assert.doesNotMatch(html, /data-cloud-form|name="cloud-username"/u);

  const empty = advancedSettingsHtml({ ...base, source: 'cloud', account: { id: 'a1', username: 'synthetic-author' }, models: [], service: 'https://cloud.example.test' });
  assert.match(empty, /0 个<\/span>/u);
  assert.match(empty, /暂无可用的云端模型。/u);
});

test('开发者模式联动开关与工具入口；关闭时隐藏开发者清理项', () => {
  const on = advancedSettingsHtml(base);
  assert.match(on, /<span class="adv-switch-state">已开启<\/span>/u);
  assert.match(on, /id="developer-mode" type="checkbox" role="switch"[^>]* checked>/u);
  assert.match(on, /在本机保存创作上下文和模型回复。关闭后保留已有记录。/u);
  assert.match(on, /data-action="model-traces"[^>]*><span>查看模型调用记录<\/span>/u);
  assert.match(on, /data-action="developer-runtime"[^>]*><span>运行环境<\/span>/u);
  assert.match(on, /data-scope="developer"/u);
  const off = advancedSettingsHtml({ ...base, developerMode: false });
  assert.match(off, /<span class="adv-switch-state">已关闭<\/span>/u);
  assert.doesNotMatch(off, /role="switch"[^>]* checked>/u);
  assert.doesNotMatch(off, /data-action="model-traces"|data-action="developer-runtime"/u);
  assert.doesNotMatch(off, /data-scope="developer"/u);
  assert.match(off, /data-scope="normal"/u);
  assert.match(off, /data-scope="all"/u);
});

test('数据管理默认折叠，按权限与开发者模式显示清理项，文案已改名', () => {
  const collapsed = advancedSettingsHtml(base);
  assert.match(collapsed, /data-action="toggle-data-manage" aria-expanded="false" aria-controls="adv-data-body"/u);
  assert.match(collapsed, /data-data-toggle-label>管理清除选项<\/span>/u);
  assert.match(collapsed, /id="adv-data-body" hidden/u);
  for (const scope of ['developer', 'normal', 'all']) assert.match(collapsed, new RegExp('data-scope="' + scope + '"', 'u'));
  assert.match(collapsed, /<h3>清除全部数据<\/h3>/u);
  assert.match(collapsed, /data-action="clear-data"[^>]*data-value="all"[^>]*title="清除全部数据"[^>]*aria-label="清除全部数据"/u);
  assert.ok(collapsed.includes('清除本机数据'));

  const open = advancedSettingsHtml({ ...base, dataOpen: true });
  assert.match(open, /data-action="toggle-data-manage" aria-expanded="true"/u);
  assert.match(open, /data-data-toggle-label>收起选项<\/span>/u);
  assert.doesNotMatch(open, /id="adv-data-body" hidden/u);

  const denied = advancedSettingsHtml({ ...base, canClearData: false });
  assert.doesNotMatch(denied, /data-action="toggle-data-manage"|数据管理|data-action="clear-data"/u);
});

test('危险确认框保留删除/保留范围、确认词与禁用提交，使用 alertdialog 语义', () => {
  for (const scope of ['developer', 'normal', 'all']) {
    const html = clearConfirmHtml(scope);
    const copy = clearScopes[scope];
    assert.match(html, /role="alertdialog" aria-modal="true" aria-labelledby="adv-clear-title" aria-describedby="adv-clear-lead adv-clear-scope adv-clear-note"/u);
    assert.ok(html.includes('>' + copy.title + '</h2>'));
    assert.ok(html.includes('id="adv-clear-lead">' + copy.lead + '</p>'));
    assert.ok(html.includes('id="adv-clear-scope">' + copy.scope + '</p>'));
    assert.ok(html.includes('id="adv-clear-note">' + copy.note + '</p>'));
    assert.match(html, /<label class="ui-field-label" for="clear-confirm-input">输入「清除」以确认<\/label>/u);
    assert.match(html, /id="clear-confirm-input" name="clear-confirmation" type="text" maxlength="2"[^>]*placeholder="清除"/u);
    assert.match(html, /data-action="close-clear-confirm"[^>]*title="关闭"[^>]*aria-label="关闭"/u);
    assert.match(html, /data-action="close-clear-confirm"[^>]*><span>取消<\/span>/u);
    assert.match(html, /data-action="clear-data-submit" disabled><span>清除并重启<\/span>/u);
    assert.ok(html.includes('清除后无法撤销。'));
  }
  assert.equal(clearScopes.all.title, '清除全部数据');
  assert.match(clearConfirmHtml('normal'), /开发者设置与调用记录会保留/u);
  assert.match(clearConfirmHtml('normal'), /正文片段/u);
  assert.match(clearConfirmHtml('normal'), /\.env/u);
  assert.match(clearConfirmHtml('developer'), /开发者模式恢复为默认开启/u);
  assert.match(clearConfirmHtml('developer'), /手工作品、规则、密钥和线路配置不受影响/u);
  assert.match(clearConfirmHtml('all'), /\.env/u);
  assert.equal(clearConfirmHtml('unknown'), '');
});

test('更新摘要状态点覆盖现有全部分支；内部版隐藏检查更新入口', () => {
  assert.equal(updateTone({ state: 'error' }), 'danger');
  assert.equal(updateTone({ state: 'failed' }), 'danger');
  assert.equal(updateTone({ state: 'available' }), 'warn');
  assert.equal(updateTone({ state: 'fallback' }), 'warn');
  assert.equal(updateTone({ state: 'none', connected: true }), 'ok');
  assert.equal(updateTone({ state: 'none', empty: true }), 'neutral');
  assert.equal(updateTone({ state: 'ready' }), 'ok');
  assert.equal(updateTone({ state: 'checking' }), 'neutral');
  assert.equal(updateTone({ state: 'downloading' }), 'neutral');
  assert.equal(updateTone({ state: 'unsupported' }), 'neutral');
  assert.equal(updateTone(null), 'neutral');

  const unsupported = advancedSettingsHtml({
    ...base,
    updateState: { state: 'unsupported', currentVersion: '0.3.15' },
    versionLine: '内部版不提供应用内更新，请到下载页获取新版本。',
  });
  assert.match(unsupported, /内部版不提供应用内更新/u);
  assert.doesNotMatch(unsupported, /data-action="update-check"/u);
});

test('宽面板样式：1000×800、窄屏单列与 620 以下字段单列、减弱动效', () => {
  const css = readFileSync(new URL('../src/workspace/ui/patterns/settings-panel.css', import.meta.url), 'utf8');
  assert.match(css, /width: min\(1000px, calc\(100vw - 32px\)\)/u);
  assert.match(css, /height: min\(800px, calc\(100dvh - 40px\)\)/u);
  assert.match(css, /@media \(max-width: 900px\)[\s\S]*\.adv-top-grid \{[^}]*grid-template-columns: minmax\(0, 1fr\)/u);
  assert.match(css, /@media \(max-width: 620px\)[\s\S]*\.adv-field-row \{ grid-template-columns: minmax\(0, 1fr\)/u);
  assert.match(css, /prefers-reduced-motion: reduce[\s\S]*animation: none/u);
  const styles = readFileSync(new URL('../src/workspace/styles.css', import.meta.url), 'utf8');
  assert.match(styles, /@import url\("\.\/ui\/patterns\/settings-panel\.css"\);/u);
  assert.doesNotMatch(styles, /\.update-settings-row|\.update-settings-copy/u);
});
