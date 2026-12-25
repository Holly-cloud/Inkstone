import { escape, button } from '../shared/ui/dom.js';
import { icon } from '../shared/ui/icons.js';

export const clearScopes = {
  developer: {
    title: '清除开发者模式数据',
    summary: '删除调试数据与隔离的试用作品，开发者模式恢复为默认开启。手工作品、规则、密钥和线路配置不受影响。',
    lead: '会重启纸间，并在下次启动时清除以下数据。',
    scope: '删除调试数据与隔离的试用作品；开发者模式恢复为默认开启。手工作品、规则、密钥和线路配置不受影响。',
    note: '清除后无法撤销。',
  },
  normal: {
    title: '清除正常模式数据',
    summary: '删除作品、试用作品、章节、批注、规则、设置、密钥、线路配置和常规缓存。保留开发者设置与调用记录，其中可能含正文片段。',
    lead: '会重启纸间，并在下次启动时清除以下数据。',
    scope: '删除作品、试用作品、章节、批注、规则、设置、密钥、线路配置和常规缓存；开发者设置与调用记录会保留。开发版同时删除仓库根目录的 .env。',
    note: '调用记录中可能含正文片段，如需删除请另选「清除开发者模式数据」。清除后无法撤销。',
  },
  all: {
    title: '清除全部数据',
    summary: '删除数据目录内的全部普通与开发者数据：作品、规则、密钥、设置、缓存和调试记录。',
    lead: '会重启纸间，并在下次启动时清除以下数据。',
    scope: '删除纸间数据目录内的全部普通与开发者数据：作品、规则、密钥、设置、缓存和调试记录。开发版同时删除仓库根目录的 .env。',
    note: '清除后无法撤销。',
  },
};

export function updateTone(info = {}) {
  if (!info) return 'neutral';
  if (info.state === 'error' || info.state === 'failed') return 'danger';
  if (info.state === 'available' || info.state === 'fallback') return 'warn';
  if (info.state === 'none') return info.empty || info.noAsset ? 'neutral' : 'ok';
  if (info.state === 'ready') return 'ok';
  return 'neutral';
}

export function warningBar(text) {
  return '<div class="adv-warning" role="status">' + icon('warning') + '<span>' + escape(text) + '</span></div>';
}

function badge(text, tone = 'neutral') {
  return '<span class="adv-badge" data-tone="' + tone + '">' + escape(text) + '</span>';
}

function cloudModelsHtml(models) {
  const rows = models.length
    ? '<ul class="adv-model-list">' + models.map((item) => '<li><strong>' + escape(item.name) + ' · ' + escape(item.model) + '</strong><span>服务端模型 ' + escape(item.id) + (item.service ? ' · ' + escape(item.service) : '') + '</span></li>').join('') + '</ul>'
    : '<p class="adv-hint adv-models-empty">暂无可用的云端模型。</p>';
  return '<details class="adv-models" open><summary><span>云端模型</span>' + badge(String(models.length) + ' 个', 'soft')
    + '<span class="adv-models-chev" aria-hidden="true">' + icon('down') + '</span></summary>' + rows + '</details>';
}

function cloudCard({ source, service, account, models, cloudProblem }) {
  const badgeTone = cloudProblem ? 'warn' : account ? 'success' : 'neutral';
  const badgeText = cloudProblem && !account ? '连接异常' : account ? (cloudProblem ? '连接异常' : '已登录') : '未登录';
  const warning = cloudProblem ? warningBar('云端服务连接异常：' + cloudProblem) : '';
  const modelsBlock = models.length ? cloudModelsHtml(models) : '';
  const body = account
    ? '<div class="adv-cloud-account"><dl class="adv-kv"><div><dt>账号</dt><dd>' + escape(account.username) + '</dd></div>'
      + '<div><dt>服务地址</dt><dd><code>' + escape(service || '未配置') + '</code></dd></div></dl>'
      + cloudModelsHtml(models)
      + '<div class="adv-actions adv-actions-right">' + button('退出云端账号', 'cloud-logout', { style: 'secondary' }) + '</div></div>'
    : '<div class="adv-cloud-form" data-cloud-form>'
      + '<div class="adv-field"><label class="ui-field-label" for="cloud-server">服务地址</label>'
      + '<input class="ui-input adv-input" id="cloud-server" name="cloud-server" type="text" value="' + escape(service || '') + '" maxlength="200" autocomplete="off" spellcheck="false" placeholder="http://127.0.0.1:8080" aria-required="true"></div>'
      + '<div class="adv-field-row">'
      + '<div class="adv-field"><label class="ui-field-label" for="cloud-username">用户名</label><input class="ui-input adv-input" id="cloud-username" name="cloud-username" type="text" maxlength="32" autocomplete="username" spellcheck="false" aria-required="true"></div>'
      + '<div class="adv-field"><label class="ui-field-label" for="cloud-password">密码</label><input class="ui-input adv-input" id="cloud-password" name="cloud-password" type="password" maxlength="200" autocomplete="current-password" aria-required="true"></div>'
      + '</div>'
      + '<p class="adv-hint">登录后使用云端提供的模型，也可继续使用本机密钥。</p>'
      + '<p class="ui-field-error adv-form-error" data-login-error role="alert" hidden></p>'
      + '<div class="adv-actions adv-actions-right">' + button('登录云端', 'cloud-login', { style: 'primary' }) + '</div>'
      + modelsBlock
      + '</div>';
  return '<section class="adv-card" aria-labelledby="adv-cloud-title">'
    + '<div class="adv-card-head"><h2 id="adv-cloud-title">云端账号</h2>' + badge(badgeText, badgeTone) + '</div>'
    + warning + body + '</section>';
}

function modelLinesCard({ gateways, source, account, cloudProblem, modelConnection }) {
  const cloudSource = source === 'cloud' || Boolean(account);
  const sourceBadge = badge(cloudSource ? '云端线路' : '本机密钥', cloudSource ? (cloudProblem ? 'warn' : 'soft') : 'neutral');
  const unavailable = modelConnection?.mode !== 'live' ? warningBar('模型设置里没有可用模型，无法生成。') : '';
  const lines = gateways.length
    ? '<div class="adv-line-list">' + gateways.map((item) => '<div class="adv-line-row"><span class="adv-line-name">' + escape(item.name) + '</span><code class="adv-line-url">' + escape(item.baseUrl) + '</code></div>').join('') + '</div>'
    : '<p class="adv-hint">尚未配置模型线路。</p>';
  return '<section class="adv-card" aria-labelledby="adv-lines-title">'
    + '<div class="adv-card-head"><h2 id="adv-lines-title">模型线路</h2>' + sourceBadge + '</div>'
    + lines + unavailable + '<p class="adv-hint">在模型设置中管理密钥和岗位模型。</p>'
    + '<div class="adv-actions adv-actions-left">' + button('打开模型设置', 'open-model-page', { style: 'secondary' }) + '</div></section>';
}

function developerSection(developerMode) {
  const switchLabel = developerMode ? '已开启' : '已关闭';
  const extras = developerMode
    ? '<div class="adv-dev-extras"><div class="adv-warning-slot" data-trace-warning-slot></div><div class="adv-actions adv-actions-left">'
      + button('查看模型调用记录', 'model-traces', { style: 'secondary' })
      + button('运行环境', 'developer-runtime', { style: 'secondary' })
      + '</div></div>'
    : '';
  return '<section class="adv-dev-section" aria-labelledby="adv-dev-title"><div class="adv-section-row">'
    + '<div class="adv-section-copy"><h2 id="adv-dev-title">开发者模式</h2><p class="adv-hint" id="adv-dev-desc">在本机保存创作上下文和模型回复。关闭后保留已有记录。</p></div>'
    + '<label class="adv-switch-wrap"><span class="adv-switch-state">' + switchLabel + '</span>'
    + '<span class="adv-switch"><input id="developer-mode" type="checkbox" role="switch" aria-labelledby="adv-dev-title" aria-describedby="adv-dev-desc"' + (developerMode ? ' checked' : '') + '>'
    + '<span class="adv-switch-track" aria-hidden="true"><span class="adv-switch-thumb"></span></span></span></label>'
    + '</div>' + extras + '</section>';
}

function dataSection({ canClearData, developerMode, dataOpen }) {
  if (!canClearData) return '';
  const scopes = ['developer', 'normal', 'all'].filter((scope) => scope !== 'developer' || developerMode);
  return '<section class="adv-data-section" aria-labelledby="adv-data-title">'
    + '<button class="adv-data-head" type="button" data-action="toggle-data-manage" aria-expanded="' + (dataOpen ? 'true' : 'false') + '" aria-controls="adv-data-body">'
    + '<span class="adv-data-title-wrap"><span class="adv-danger-icon" aria-hidden="true">' + icon('trash') + '</span>'
    + '<span class="adv-data-title-copy"><strong id="adv-data-title">数据管理</strong><span class="adv-hint">清除本机数据</span></span></span>'
    + '<span class="adv-data-toggle-label"><span data-data-toggle-label>' + (dataOpen ? '收起选项' : '管理清除选项') + '</span>' + icon('down') + '</span></button>'
    + '<div class="adv-data-body" id="adv-data-body"' + (dataOpen ? '' : ' hidden') + '><div class="adv-danger-panel">'
    + scopes.map((scope) => '<div class="adv-danger-row" data-scope="' + scope + '"><div><h3>' + escape(clearScopes[scope].title) + '</h3><p>' + escape(clearScopes[scope].summary) + '</p></div>'
      + button('清除…', 'clear-data', { value: scope, style: 'danger-outline', title: clearScopes[scope].title }) + '</div>').join('')
    + '</div></div></section>';
}

export function advancedSettingsHtml({
  modelConnection = {}, gateways = [], models = [], service = '', source = 'local', account = null,
  cloudProblem = '', developerMode = false, canClearData = false, currentVersion = '', versionLine = '',
  updateState = null, dataOpen = false,
} = {}) {
  const updateSupported = updateState?.state !== 'unsupported';
  const version = currentVersion || updateState?.currentVersion || '';
  const modelCard = modelLinesCard({ gateways, source, account, cloudProblem, modelConnection });
  const cloud = cloudCard({ source, service, account, models, cloudProblem });
  const footer = '<footer class="adv-foot"><div class="adv-version-block"><span class="adv-version-brand">纸间</span>'
    + '<span class="adv-version-num"' + (version ? '' : ' hidden') + '>v' + escape(version) + '</span>'
    + '<span class="adv-foot-divider" aria-hidden="true"></span>'
    + '<span class="adv-update-status"><span class="adv-dot" data-update-dot data-tone="' + updateTone(updateState) + '" aria-hidden="true"></span>'
    + '<span class="adv-update-text" data-update-cloud' + (versionLine ? '' : ' hidden') + '>' + escape(versionLine) + '</span></span></div>'
    + (updateSupported ? button('检查更新', 'update-check', { style: 'secondary' }) : '') + '</footer>';
  return '<div class="adv-root" data-advanced-root><div class="adv-panel">'
    + '<header class="adv-head dialog-head"><div class="adv-title-wrap"><h1 id="dialog-title">高级设置</h1><span class="adv-subtitle">模型 · 账号 · 本机数据</span></div>'
    + button('', 'close-dialog', { graphic: 'close', title: '关闭', style: 'icon-button adv-close' }) + '</header>'
    + '<div class="adv-body"><div class="adv-top-grid">' + modelCard + cloud + '</div>'
    + developerSection(developerMode) + dataSection({ canClearData, developerMode, dataOpen }) + '</div>'
    + footer + '</div><div class="adv-confirm-layer" data-clear-confirm hidden></div></div>';
}

export function clearConfirmHtml(scope) {
  const copy = Object.hasOwn(clearScopes, scope) ? clearScopes[scope] : null;
  if (!copy) return '';
  return '<section class="adv-confirm-panel" role="alertdialog" aria-modal="true" aria-labelledby="adv-clear-title" aria-describedby="adv-clear-lead adv-clear-scope adv-clear-note">'
    + '<header class="adv-confirm-head"><h2 id="adv-clear-title">' + escape(copy.title) + '</h2>'
    + button('', 'close-clear-confirm', { graphic: 'close', title: '关闭', style: 'icon-button adv-close' }) + '</header>'
    + '<div class="adv-confirm-body"><p id="adv-clear-lead">' + escape(copy.lead) + '</p>'
    + '<p class="adv-confirm-scope" id="adv-clear-scope">' + escape(copy.scope) + '</p>'
    + '<p class="adv-confirm-note" id="adv-clear-note">' + escape(copy.note) + '</p>'
    + '<div class="adv-field"><label class="ui-field-label" for="clear-confirm-input">输入「清除」以确认</label>'
    + '<input class="ui-input adv-input" id="clear-confirm-input" name="clear-confirmation" type="text" maxlength="2" autocomplete="off" spellcheck="false" placeholder="清除" aria-describedby="adv-clear-note adv-clear-error"></div>'
    + '<p class="ui-field-error adv-form-error" id="adv-clear-error" data-clear-error role="alert" hidden></p></div>'
    + '<footer class="adv-confirm-foot">' + button('取消', 'close-clear-confirm', { style: 'ghost' }) + button('清除并重启', 'clear-data-submit', { style: 'danger', disabled: true }) + '</footer></section>';
}
