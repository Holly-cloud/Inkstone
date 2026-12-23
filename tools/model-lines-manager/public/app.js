const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];
const esc = (value) => String(value ?? '').replace(/[&<>"']/gu, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const PROTOCOL_LABELS = { responses: 'Responses 接口', gemini: 'Gemini 原生接口' };
const ICONS = {
  gateway: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/><path d="M8 7.5h.01M8 16.5h.01"/></svg>',
  line: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="2"/><circle cx="18" cy="18" r="2"/><path d="M8 6h5a3 3 0 0 1 3 3v7"/><path d="M4 18h5"/></svg>',
};

let serverState = null;
let draft = null;
let baseline = '';
let activeTab = 'gateways';
let loading = true;
let saving = false;
let uidSeq = 0;
let toastTimer = 0;

const els = {
  main: $('#main'),
  notice: $('#notice'),
  tabs: $('.tabs'),
  syncPill: $('#sync-pill'),
  syncText: $('#sync-text'),
  metaGateways: $('#meta-gateways'),
  metaLines: $('#meta-lines'),
  metaRoles: $('#meta-roles'),
  saveTitle: $('#save-title'),
  saveBtn: $('#save-btn'),
  resetBtn: $('#reset-btn'),
  toast: $('#toast'),
  dialog: $('#confirm-dialog'),
};

const gatewayKey = (gateway) => gateway.originalId ?? gateway.uid;

function createDraft(state) {
  return {
    gateways: state.gateways.map((gateway) => ({
      originalId: gateway.id,
      uid: null,
      id: gateway.id,
      name: gateway.name,
      baseUrl: gateway.baseUrl,
      builtin: gateway.builtin === true,
      keyConfigured: gateway.hasBuiltinKey === true,
      keyInput: '',
      clearKey: false,
    })),
    lines: state.lines.map((line) => ({
      originalId: line.id,
      id: line.id,
      name: line.name,
      model: line.model,
      models: [...(line.models?.length ? line.models : [line.model])],
      protocol: line.protocol,
      gatewayKey: line.gateway,
      baseUrl: line.baseUrl,
      purpose: line.purpose ?? '',
      stream: line.stream === true,
      newModel: '',
      addHint: '',
    })),
    roles: state.roles.map((role) => ({ id: role.id, name: role.name, summary: role.summary, line: role.line })),
  };
}

function snapshotForDirty() {
  if (!draft) return '';
  return JSON.stringify({
    gateways: draft.gateways.map((gateway) => ({
      originalId: gateway.originalId,
      id: gateway.id,
      name: gateway.name,
      baseUrl: gateway.baseUrl,
      builtin: gateway.builtin,
      keyInput: gateway.keyInput,
      clearKey: gateway.clearKey,
    })),
    lines: draft.lines.map((line) => ({
      originalId: line.originalId,
      id: line.id,
      name: line.name,
      model: line.model,
      models: line.models,
      protocol: line.protocol,
      gatewayKey: line.gatewayKey,
      baseUrl: line.baseUrl,
      purpose: line.purpose,
      stream: line.stream,
    })),
  });
}

const isDirty = () => Boolean(draft) && snapshotForDirty() !== baseline;

function keyTargetText(id) {
  const value = id.trim();
  if (!value) return '保存位置：builtin-key.json（填写服务商 ID 后确定键名）';
  return value === 'pa' ? '保存位置：builtin-key.json 的 apiKey（Pa 线路）' : '保存位置：builtin-key.json 的 gatewayKeys.' + value;
}

function keyPlaceholder(gateway) {
  if (gateway.clearKey) return '保存后会清除；点「撤销清除」可改填新密钥';
  if (gateway.keyConfigured) return '留空保留现有密钥；输入新密钥可替换';
  return '粘贴 API 密钥（8–1024 位，不含空格）';
}

function keyStatus(gateway) {
  if (gateway.clearKey) return { tone: 'warn', text: '保存后清除内置密钥' };
  if (gateway.keyInput.trim()) {
    if (!gateway.builtin) return { tone: 'pending', text: '已填写新密钥，保存后写入文件' };
    return { tone: 'pending', text: gateway.keyConfigured ? '已填写新密钥，保存后替换' : '已填写新密钥，保存后配置' };
  }
  if (gateway.keyConfigured) return { tone: 'ok', text: gateway.builtin ? '已配置内置密钥 · ••••••••' : '文件里已有已存密钥 · ••••••••' };
  return { tone: 'empty', text: '尚未配置内置密钥' };
}

function keyActionsMarkup(gateway) {
  if (gateway.clearKey) return '<button type="button" class="btn ghost small" data-action="undo-clear-key">撤销清除</button>';
  if (gateway.keyInput.trim()) return '<button type="button" class="btn ghost small" data-action="cancel-key-input">取消填写</button>';
  if (gateway.keyConfigured) return '<button type="button" class="btn ghost small" data-action="clear-key">清除密钥</button>';
  return '';
}

function syncKeyStatus(card, gateway) {
  const status = keyStatus(gateway);
  const statusEl = $('[data-key-status]', card);
  if (statusEl) {
    statusEl.dataset.tone = status.tone;
    const text = $('[data-role="key-status-text"]', statusEl);
    if (text) text.textContent = status.text;
  }
  const actions = $('[data-role="key-actions"]', card);
  if (actions) actions.innerHTML = keyActionsMarkup(gateway);
}

function syncModelDefaults(card, line) {
  const summary = $('[data-role="line-default-summary"]', card);
  if (summary) summary.textContent = line.model || '尚未设置';
  $$('.model-row', card).forEach((row) => {
    const model = line.models[Number(row.dataset.modelIndex)] ?? '';
    const isDefault = Boolean(model) && model === line.model;
    row.classList.toggle('is-default', isDefault);
    const button = $('.model-default', row);
    if (!button) return;
    button.classList.toggle('is-default', isDefault);
    button.setAttribute('aria-pressed', String(isDefault));
    button.textContent = isDefault ? '默认' : '设为默认';
    button.disabled = !model.trim();
  });
}

function renderGatewayCard(gateway, index) {
  const key = gatewayKey(gateway);
  const refs = draft.lines.filter((line) => line.gatewayKey === key);
  const blocked = refs.length > 0 || draft.gateways.length === 1;
  const footnote = refs.length
    ? '还被 ' + refs.length + ' 条线路使用，不能删除'
    : draft.gateways.length === 1 ? '至少保留一个服务商' : '只改源码配置，不影响已有作品数据';
  const builtinHint = gateway.builtin
    ? '打包前会检查这个服务商的密钥；缺密钥会拦下打包。'
    : '不参与打包密钥检查；已保存的密钥保留在文件中，也可以在这里清除。';
  const status = keyStatus(gateway);
  const showKeyBox = gateway.builtin || gateway.keyConfigured || gateway.clearKey || gateway.keyInput.trim();
  const keyNote = !gateway.builtin
    ? `<p class="key-target key-target-warn">当前未勾选「打包时自带内置密钥」：${gateway.clearKey ? '保存后会清除这份已存密钥。' : '已存密钥保留在 builtin-key.json，不参与打包检查，也可以在这里清除。'}</p>`
    : gateway.clearKey
      ? '<p class="key-target key-target-warn">要清除内置密钥，请同时取消勾选上方「打包时自带内置密钥」；否则保存会被拦下（打包要求内置服务商必须有密钥）。</p>'
      : '';
  const keyBox = showKeyBox ? `
    <div class="key-box">
      <div class="key-head">
        <span class="key-status" data-key-status data-tone="${status.tone}"><span class="status-dot" aria-hidden="true"></span><span data-role="key-status-text">${esc(status.text)}</span></span>
        <span class="key-actions" data-role="key-actions">${keyActionsMarkup(gateway)}</span>
      </div>
      <div class="key-field-row">
        <input class="input mono" type="password" data-field="keyInput" value="${esc(gateway.keyInput)}" maxlength="1024" autocomplete="new-password" spellcheck="false" placeholder="${esc(keyPlaceholder(gateway))}" aria-label="${esc((gateway.name.trim() || gateway.id.trim() || '该服务商') + '的内置密钥')}" ${gateway.clearKey ? 'disabled' : ''}>
      </div>
      <p class="key-target" data-role="key-target">${esc(keyTargetText(gateway.id))}。密钥不会回显在界面或日志里；保存后只显示配置状态。</p>
      ${keyNote}
    </div>` : '';
  return `
    <article class="edit-card ${gateway.originalId === null ? 'is-new' : ''}" data-gw-index="${index}">
      <header class="card-head">
        <div class="card-identity">
          <span class="card-icon">${ICONS.gateway}</span>
          <div class="card-heading">
            <h3 data-role="gw-title">${esc(gateway.name.trim() || '未命名服务商')}</h3>
            <p class="card-sub"><code data-role="gw-id">${esc(gateway.id.trim() || '—')}</code><span class="dot-sep">·</span><span data-role="gw-usage">${refs.length ? '被 ' + refs.length + ' 条线路使用' : '暂无线路使用'}</span></p>
          </div>
        </div>
        <div class="pill-row">
          ${gateway.originalId === null ? '<span class="pill new">新增</span>' : ''}
          <span class="pill ${gateway.builtin ? 'accent' : ''}">${gateway.builtin ? '内置密钥' : '自定义密钥'}</span>
        </div>
      </header>
      <div class="field-grid">
        <label class="field">
          <span class="field-label">显示名称</span>
          <input class="input" data-field="name" value="${esc(gateway.name)}" maxlength="120" autocomplete="off" spellcheck="false" placeholder="例如：Pa 线路">
        </label>
        <label class="field">
          <span class="field-label">标识 ID</span>
          <input class="input mono" data-field="id" value="${esc(gateway.id)}" maxlength="64" autocomplete="off" spellcheck="false" placeholder="例如：pa">
          <span class="field-hint">源码里的键名。修改后会同步线路引用和内置密钥归属。</span>
        </label>
        <label class="field full">
          <span class="field-label">Base URL</span>
          <input class="input mono" data-field="baseUrl" value="${esc(gateway.baseUrl)}" maxlength="500" autocomplete="off" spellcheck="false" placeholder="https://example.com/v1">
          <span class="field-hint">服务商主地址；新建线路时默认带入线路地址。</span>
        </label>
      </div>
      <div class="switch-row">
        <label class="check"><input type="checkbox" data-field="builtin" ${gateway.builtin ? 'checked' : ''}><span>打包时自带内置密钥</span></label>
        <span class="row-hint">${builtinHint}</span>
      </div>
      ${keyBox}
      <footer class="card-foot">
        <span class="foot-note">${footnote}</span>
        <button type="button" class="btn danger-ghost" data-action="delete-gateway" ${blocked ? 'disabled' : ''} title="${refs.length ? '请先把这些线路改到其他服务商或删除' : draft.gateways.length === 1 ? '至少保留一个服务商' : '从草稿中移除这个服务商'}">删除服务商</button>
      </footer>
    </article>`;
}

function renderGatewayPanel() {
  const panel = $('[data-panel="gateways"]');
  if (!draft) return;
  panel.innerHTML = `
    <div class="section">
      <div class="section-head">
        <div class="section-head-copy">
          <p class="section-kicker">服务商</p>
          <h2>服务商与内置密钥</h2>
          <p class="section-desc">服务商是线路的上游地址。勾选「打包时自带内置密钥」的服务商，会在打包前检查 <code>builtin-key.json</code> 里是否有对应密钥。</p>
        </div>
        <button type="button" class="btn secondary" data-action="add-gateway">＋ 新增服务商</button>
      </div>
      <p class="section-note"><strong>内置密钥放哪里：</strong>仓库根目录的 <code>builtin-key.json</code>（不进 git）。id 为 <code>pa</code> 的服务商使用 <code>apiKey</code>，其他服务商使用 <code>gatewayKeys.&lt;id&gt;</code>。界面只显示「已配置 / 未配置」，不会回显已保存的密钥明文。</p>
      ${draft.gateways.length
        ? '<div class="card-grid gateway-grid">' + draft.gateways.map(renderGatewayCard).join('') + '</div>'
        : '<p class="model-empty">还没有服务商，点击右上角「新增服务商」。</p>'}
    </div>`;
}

function renderModelRow(line, model, modelIndex) {
  const isDefault = Boolean(model) && line.model === model;
  return `
    <div class="model-row ${isDefault ? 'is-default' : ''}" data-model-index="${modelIndex}">
      <input class="input mono model-input" data-field="modelValue" data-model-index="${modelIndex}" value="${esc(model)}" maxlength="200" autocomplete="off" spellcheck="false" aria-label="模型 ${modelIndex + 1}" placeholder="模型 ID">
      <button type="button" class="model-default ${isDefault ? 'is-default' : ''}" data-action="set-default-model" data-model-index="${modelIndex}" aria-pressed="${isDefault}" ${model.trim() ? '' : 'disabled'} title="${isDefault ? '当前默认模型' : '设为这条线路的默认模型'}">${isDefault ? '默认' : '设为默认'}</button>
      <span class="move-group">
        <button type="button" class="icon-btn" data-action="move-model-up" data-model-index="${modelIndex}" aria-label="上移模型 ${modelIndex + 1}" title="上移" ${modelIndex === 0 ? 'disabled' : ''}>↑</button>
        <button type="button" class="icon-btn" data-action="move-model-down" data-model-index="${modelIndex}" aria-label="下移模型 ${modelIndex + 1}" title="下移" ${modelIndex === line.models.length - 1 ? 'disabled' : ''}>↓</button>
      </span>
      <button type="button" class="icon-btn danger" data-action="remove-model" data-model-index="${modelIndex}" aria-label="移除模型 ${modelIndex + 1}" title="${line.models.length === 1 ? '至少保留一个模型' : '移除模型'}" ${line.models.length === 1 ? 'disabled' : ''}>×</button>
    </div>`;
}

function renderLineCard(line, index) {
  const gateway = draft.gateways.find((item) => gatewayKey(item) === line.gatewayKey);
  const gatewayOptions = draft.gateways.map((item) => {
    const key = gatewayKey(item);
    const label = item.name.trim() || '未命名服务商';
    const id = item.id.trim();
    return `<option value="${esc(key)}"${key === line.gatewayKey ? ' selected' : ''}>${esc(label)}${id && id !== label ? ' · ' + esc(id) : ''}</option>`;
  }).join('');
  const missingGateway = !gateway && line.gatewayKey ? '<option value="" selected disabled>请选择服务商</option>' : '';
  const protocolOptions = ['responses', 'gemini'].map((value) => `<option value="${value}"${line.protocol === value ? ' selected' : ''}>${PROTOCOL_LABELS[value]}</option>`).join('');
  const roleRefs = line.originalId ? draft.roles.filter((role) => role.line === line.originalId) : [];
  const roleLabel = roleRefs.length > 2
    ? roleRefs.slice(0, 2).map((role) => role.name).join('、') + ' 等 ' + roleRefs.length + ' 个岗位'
    : roleRefs.map((role) => role.name).join('、');
  const footnote = roleRefs.length ? roleLabel + '默认走这条线路，不能删除' : '只改源码配置，不影响已有作品数据';
  const modelCount = line.models.filter((model) => model.trim()).length;
  return `
    <article class="edit-card ${line.originalId === null ? 'is-new' : ''}" data-line-index="${index}">
      <header class="card-head">
        <div class="card-identity">
          <span class="card-icon">${ICONS.line}</span>
          <div class="card-heading">
            <h3 data-role="line-title">${esc(line.name.trim() || '未命名线路')}</h3>
            <p class="card-sub"><code data-role="line-id">${esc(line.id.trim() || '—')}</code><span class="dot-sep">·</span>默认模型：<span data-role="line-default-summary">${esc(line.model || '尚未设置')}</span><span class="dot-sep">·</span><span data-role="line-protocol">${esc(PROTOCOL_LABELS[line.protocol] || line.protocol)}</span></p>
          </div>
        </div>
        <div class="pill-row">
          ${line.originalId === null ? '<span class="pill new">新增</span>' : ''}
          <span class="pill">${esc(gateway ? (gateway.name.trim() || gateway.id.trim() || '服务商') : '未选服务商')}</span>
        </div>
      </header>
      <div class="field-grid">
        <label class="field">
          <span class="field-label">线路名称</span>
          <input class="input" data-field="name" value="${esc(line.name)}" maxlength="120" autocomplete="off" spellcheck="false" placeholder="显示名称，如 DeepSeek / GPT">
        </label>
        <label class="field">
          <span class="field-label">线路 ID</span>
          <input class="input mono" data-field="id" value="${esc(line.id)}" maxlength="64" autocomplete="off" spellcheck="false" placeholder="例如：deepseek">
          <span class="field-hint">源码里的键名，必须唯一。修改后岗位默认引用会同步改成新 ID。</span>
        </label>
        <label class="field">
          <span class="field-label">所属服务商</span>
          <select class="input" data-field="gatewayKey" aria-label="所属服务商">${missingGateway}${gatewayOptions}</select>
        </label>
        <label class="field">
          <span class="field-label">接口协议</span>
          <select class="input" data-field="protocol" aria-label="接口协议">${protocolOptions}</select>
        </label>
        <label class="field full">
          <span class="field-label">线路 Base URL</span>
          <input class="input mono" data-field="baseUrl" value="${esc(line.baseUrl)}" maxlength="500" autocomplete="off" spellcheck="false" placeholder="https://example.com/v1">
          <span class="field-hint">Responses 会接 <code>/responses</code>，Gemini 会接 <code>/v1beta/models/…</code>；一般不要在末尾加 <code>/</code>。</span>
        </label>
      </div>
      <div class="model-block">
        <div class="model-head">
          <div class="model-head-copy">
            <span class="field-label">模型清单与默认模型</span>
            <span class="field-hint">可添加多个模型，用箭头调整顺序。点「设为默认」决定这条线路默认用哪个；默认模型必须在清单里。</span>
          </div>
          <span class="pill">${modelCount} 个模型</span>
        </div>
        ${line.models.length
          ? '<div class="model-list">' + line.models.map((model, modelIndex) => renderModelRow(line, model, modelIndex)).join('') + '</div>'
          : '<p class="model-empty">还没有模型，请在下方添加至少一个模型。</p>'}
        <div class="model-add">
          <input class="input mono" data-field="newModel" value="${esc(line.newModel)}" maxlength="200" autocomplete="off" spellcheck="false" placeholder="输入模型 ID，例如 gpt-6.2-sol" aria-label="为${esc(line.name.trim() || '这条线路')}添加模型">
          <button type="button" class="btn secondary" data-action="add-model">添加模型</button>
        </div>
        ${line.addHint ? `<p class="inline-error" role="alert">${esc(line.addHint)}</p>` : ''}
      </div>
      <div class="switch-row">
        <label class="check"><input type="checkbox" data-field="stream" ${line.stream ? 'checked' : ''}><span>使用流式输出</span></label>
        <span class="row-hint">逐段返回结果，一般用于 Responses 线路；不确定时保持关闭。</span>
      </div>
      <label class="field purpose-field">
        <span class="field-label">用途说明</span>
        <input class="input" data-field="purpose" value="${esc(line.purpose)}" maxlength="240" autocomplete="off" spellcheck="false" placeholder="例如：负责初稿、续写与常规助手（选填）">
      </label>
      <footer class="card-foot">
        <span class="foot-note">${footnote}</span>
        <button type="button" class="btn danger-ghost" data-action="delete-line" ${roleRefs.length ? 'disabled' : ''} title="${roleRefs.length ? '岗位默认使用这条线路，先保留它' : '从草稿中移除这条线路'}">删除线路</button>
      </footer>
    </article>`;
}

function renderLinesPanel() {
  const panel = $('[data-panel="lines"]');
  if (!draft) return;
  panel.innerHTML = `
    <div class="section">
      <div class="section-head">
        <div class="section-head-copy">
          <p class="section-kicker">线路与模型</p>
          <h2>每条线路及其模型清单</h2>
          <p class="section-desc">一条线路对应一个服务商和一组模型。保存后，软件「模型设置」会按线路展示这些模型，新线路也会自动出现在「岗位模型」下拉里。</p>
        </div>
        <button type="button" class="btn secondary" data-action="add-line">＋ 新增线路</button>
      </div>
      <p class="section-note"><strong>默认模型：</strong>每条线路只有一个默认模型，它必须在该线路的模型清单中。岗位未单独选择线路时使用岗位默认线路；新增线路不会自动改岗位默认值，但可以在软件里给岗位选用。</p>
      ${draft.lines.length
        ? '<div class="card-grid line-grid">' + draft.lines.map(renderLineCard).join('') + '</div>'
        : '<p class="model-empty">还没有线路，点击右上角「新增线路」。</p>'}
    </div>`;
}

function renderRolesPanel() {
  const panel = $('[data-panel="roles"]');
  if (!draft) return;
  const cards = draft.roles.map((role) => {
    const line = draft.lines.find((item) => item.originalId === role.line) ?? draft.lines.find((item) => item.id === role.line) ?? null;
    const renamed = Boolean(line && line.originalId && line.originalId !== line.id);
    return `
      <article class="role-card">
        <div class="role-copy">
          <h3>${esc(role.name)}</h3>
          <p>${esc(role.summary)}</p>
        </div>
        <div class="role-target">
          <span class="role-arrow" aria-hidden="true">→</span>
          <div class="role-target-copy">
            <span class="role-label">默认线路</span>
            ${line
              ? `<strong>${esc(line.name.trim() || '未命名线路')}</strong><span class="role-model"><code>${esc(line.id || '未设 ID')}</code> · 默认 ${esc(line.model || '尚未设置')}</span>${renamed ? `<span class="role-sync">保存后岗位引用同步为「${esc(line.id)}」</span>` : ''}`
              : `<strong>线路不存在</strong><span class="role-model">${esc(role.line)}</span>`}
          </div>
        </div>
      </article>`;
  }).join('');
  const chips = draft.lines.map((line) => `<span class="role-chip">${esc(line.name.trim() || '未命名线路')}<code>${esc(line.id || '未设 ID')}</code>${line.model ? ' · ' + esc(line.model) : ''}</span>`).join('');
  panel.innerHTML = `
    <div class="section">
      <div class="section-head">
        <div class="section-head-copy">
          <p class="section-kicker">岗位默认 · 只读预览</p>
          <h2>岗位默认线路</h2>
          <p class="section-desc">这里显示源码 <code>roles.js</code> 中各岗位默认走哪条线路。在软件里临时给岗位换线路会保存在用户数据里，不会改源码；本页只读，保存线路修改后这里会自动更新。</p>
        </div>
      </div>
      <p class="section-note"><strong>新线路如何被岗位选用：</strong>保存后所有线路都会出现在软件「模型设置 → 岗位模型」的下拉中。这里展示的是源码默认值，只有把某条线路设为岗位默认（改 <code>roles.js</code>）才会改变它们；管理器不会擅自替岗位换线路。</p>
      <div class="role-summary-card"><strong>保存后可在软件里选用的线路：</strong>${chips || '<span>暂无线路</span>'}</div>
      <div class="role-grid">${cards || '<p class="loading">没有读取到岗位默认线路。</p>'}</div>
    </div>`;
}

function renderAllPanels() {
  renderGatewayPanel();
  renderLinesPanel();
  renderRolesPanel();
}

function renderPanel(tab) {
  if (tab === 'gateways') renderGatewayPanel();
  else if (tab === 'lines') renderLinesPanel();
  else if (tab === 'roles') renderRolesPanel();
}

function setActiveTab(tab, { render = true } = {}) {
  if (!['gateways', 'lines', 'roles'].includes(tab)) tab = 'gateways';
  activeTab = tab;
  $$('[role="tab"]', els.tabs).forEach((button) => {
    const selected = button.dataset.tab === tab;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
  });
  $$('[data-panel]', els.main).forEach((panel) => { panel.hidden = panel.dataset.panel !== tab; });
  if (render && draft) renderPanel(tab);
}

function updateSummary() {
  const dirty = isDirty();
  const hasDraft = Boolean(draft);
  const gatewayCount = draft?.gateways.length ?? 0;
  const lineCount = draft?.lines.length ?? 0;
  const modelCount = draft?.lines.reduce((count, line) => count + line.models.filter((model) => model.trim()).length, 0) ?? 0;
  els.metaGateways.textContent = hasDraft ? gatewayCount + ' 个服务商' : '读取中…';
  els.metaLines.textContent = hasDraft ? lineCount + ' 条线路 · ' + modelCount + ' 个模型' : '读取中…';
  els.metaRoles.textContent = hasDraft ? draft.roles.length + ' 个岗位 · 只读' : '只读预览';
  let state = 'loading';
  let text = '正在读取源码…';
  if (hasDraft) {
    state = dirty ? 'dirty' : 'clean';
    text = dirty ? '有未保存的更改' : '已与源码同步';
  } else if (!loading) {
    state = 'error';
    text = '源码读取失败';
  }
  els.syncPill.dataset.state = state;
  els.syncText.textContent = text;
  els.saveTitle.textContent = !hasDraft ? (loading ? '正在读取源码…' : '源码读取失败，请重新读取') : dirty ? '有未保存的更改' : (saving ? '正在保存…' : '没有未保存的更改');
  els.resetBtn.textContent = dirty ? '放弃更改' : '重新读取';
  els.resetBtn.disabled = loading || saving;
  els.saveBtn.disabled = !hasDraft || !dirty || saving || loading;
  els.saveBtn.textContent = saving ? '正在保存…' : '保存到源码';
  document.title = (dirty ? '● ' : '') + '模型线路管理器 · 纸间 Inkstone';
}

function showNotice({ tone = 'error', title, messages = [] }) {
  els.notice.hidden = false;
  els.notice.dataset.tone = tone;
  els.notice.replaceChildren();
  const head = document.createElement('div');
  head.className = 'notice-head';
  const heading = document.createElement('p');
  heading.className = 'notice-title';
  heading.textContent = title;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'notice-close';
  close.dataset.action = 'close-notice';
  close.textContent = '关闭';
  close.setAttribute('aria-label', '关闭提示');
  head.append(heading, close);
  els.notice.append(head);
  const unique = [...new Set(messages.filter(Boolean))];
  if (unique.length) {
    const list = document.createElement('ul');
    for (const message of unique) {
      const item = document.createElement('li');
      item.textContent = message;
      list.append(item);
    }
    els.notice.append(list);
  }
}

function hideNotice() {
  els.notice.hidden = true;
  els.notice.replaceChildren();
}

function showToast(message) {
  clearTimeout(toastTimer);
  els.toast.textContent = message;
  els.toast.hidden = false;
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 4800);
}

function clearErrorMarks() {
  $$('.is-invalid', els.main).forEach((element) => element.classList.remove('is-invalid'));
  $$('[aria-invalid="true"]', els.main).forEach((element) => element.removeAttribute('aria-invalid'));
}

function markFieldError(error) {
  const match = /^(gateways|lines)\.(\d+)\.(\w+)/u.exec(error.path ?? '');
  if (!match) return null;
  const [, scope, rawIndex, field] = match;
  const index = Number(rawIndex);
  if (scope === 'gateways') {
    const card = $(`[data-gw-index="${index}"]`, $('[data-panel="gateways"]'));
    if (!card) return null;
    const input = field === 'key' ? $('[data-field="keyInput"]', card) : $(`[data-field="${field}"]`, card);
    if (input) {
      input.classList.add('is-invalid');
      input.setAttribute('aria-invalid', 'true');
      return input;
    }
    const keyBox = $('.key-box', card);
    if (keyBox) { keyBox.classList.add('is-invalid'); return keyBox; }
    return null;
  }
  const card = $(`[data-line-index="${index}"]`, $('[data-panel="lines"]'));
  if (!card) return null;
  if (field === 'models' || field === 'model') {
    const block = $('.model-block', card);
    if (block) { block.classList.add('is-invalid'); return $('.model-input', card) || block; }
    return null;
  }
  const mappedField = field === 'gateway' ? 'gatewayKey' : field;
  const input = $(`[data-field="${mappedField}"]`, card);
  if (input) {
    input.classList.add('is-invalid');
    input.setAttribute('aria-invalid', 'true');
    return input;
  }
  return null;
}

function showSaveErrors(errors, title = '保存被拦下，源码没有改动') {
  const list = (Array.isArray(errors) && errors.length ? errors : [{ path: '', message: '保存没有成功，源码没有改动。' }])
    .map((error) => typeof error === 'string' ? { path: '', message: error } : { path: error?.path ?? '', message: error?.message || '保存没有成功。' });
  const firstWithPath = list.find((error) => /^(gateways|lines)\./u.test(error.path));
  const targetTab = firstWithPath ? (firstWithPath.path.startsWith('gateways') ? 'gateways' : 'lines') : null;
  if (targetTab) setActiveTab(targetTab, { render: true });
  clearErrorMarks();
  let firstTarget = null;
  for (const error of list) {
    const target = markFieldError(error);
    if (!firstTarget && target) firstTarget = target;
  }
  showNotice({ tone: 'error', title, messages: list.map((error) => error.message) });
  if (firstTarget && typeof firstTarget.focus === 'function') firstTarget.focus({ preventScroll: true });
  els.notice.scrollIntoView({ block: 'nearest' });
}

function applyState(state) {
  serverState = state;
  draft = createDraft(state);
  baseline = snapshotForDirty();
  loading = false;
  saving = false;
  renderAllPanels();
  setActiveTab(activeTab, { render: false });
  updateSummary();
  if (state.meta?.keyFileError) {
    showNotice({ tone: 'warn', title: '内置密钥文件需要先修复', messages: [state.meta.keyFileError + ' 修复前保存会被阻止，管理器不会覆盖原文件。'] });
  } else {
    hideNotice();
  }
}

async function loadState({ initial = false } = {}) {
  if (saving) return;
  loading = true;
  updateSummary();
  try {
    const response = await fetch('/api/state', { cache: 'no-store' });
    let data = null;
    try { data = await response.json(); } catch { data = null; }
    if (!response.ok || !data?.ok) {
      const errors = data?.errors?.length ? data.errors : [{ path: '', message: '读取源码配置失败，请确认本地服务仍在运行。' }];
      const failure = new Error(errors[0].message);
      failure.errors = errors;
      throw failure;
    }
    applyState(data.state);
    if (!initial) showToast('已重新读取源码配置');
  } catch (error) {
    loading = false;
    updateSummary();
    if (!draft) {
      $$('[data-panel]', els.main).forEach((panel) => { panel.innerHTML = '<p class="loading">读取源码配置失败。修复后点右下角「重新读取」。</p>'; });
    }
    const messages = error?.errors?.length ? error.errors.map((item) => item.message) : ['连接不到本地管理器服务，请确认启动窗口仍开着。'];
    showNotice({ tone: 'error', title: '读取源码配置失败', messages });
  }
}

function buildPayload() {
  return {
    revision: serverState?.revision,
    gateways: draft.gateways.map((gateway) => ({
      originalId: gateway.originalId,
      id: gateway.id,
      name: gateway.name,
      baseUrl: gateway.baseUrl,
      builtin: gateway.builtin,
    })),
    lines: draft.lines.map((line) => {
      const gateway = draft.gateways.find((item) => gatewayKey(item) === line.gatewayKey);
      return {
        originalId: line.originalId,
        id: line.id,
        name: line.name,
        model: line.model,
        models: [...line.models],
        protocol: line.protocol,
        gateway: gateway?.id ?? '',
        baseUrl: line.baseUrl,
        purpose: line.purpose,
        stream: line.stream,
      };
    }),
    keyChanges: draft.gateways.flatMap((gateway) => {
      if (gateway.clearKey) return [{ gatewayId: gateway.id.trim(), action: 'clear' }];
      if (gateway.keyInput.trim()) return [{ gatewayId: gateway.id.trim(), action: 'set', value: gateway.keyInput.trim() }];
      return [];
    }),
  };
}

async function saveChanges() {
  if (saving || loading || !draft || !isDirty()) return;
  saving = true;
  updateSummary();
  try {
    const response = await fetch('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildPayload()),
    });
    let data = null;
    try { data = await response.json(); } catch { data = null; }
    if (!response.ok || !data?.ok) {
      saving = false;
      updateSummary();
      showSaveErrors(data?.errors, response.status === 409 ? '源码已被外部修改，本次未保存' : '保存被拦下，源码没有改动');
      return;
    }
    const savedFiles = Array.isArray(data.savedFiles) ? data.savedFiles : [];
    serverState = data.state;
    draft = createDraft(data.state);
    baseline = snapshotForDirty();
    saving = false;
    loading = false;
    renderAllPanels();
    setActiveTab(activeTab, { render: false });
    updateSummary();
    hideNotice();
    showToast(savedFiles.length ? '已保存到源码：' + savedFiles.join('、') : '配置没有变化，无需写入。');
  } catch {
    saving = false;
    updateSummary();
    showSaveErrors([{ path: '', message: '连接不到本地管理器服务，请确认启动窗口仍开着；源码没有被改动。' }], '保存失败，源码没有改动');
  }
}

function askConfirm({ title, body, confirmLabel = '删除', danger = true }) {
  return new Promise((resolve) => {
    $('#confirm-title', els.dialog).textContent = title;
    $('#confirm-body', els.dialog).textContent = body;
    const ok = $('#confirm-ok', els.dialog);
    ok.textContent = confirmLabel;
    ok.className = 'btn ' + (danger ? 'danger' : 'primary');
    const onClose = () => {
      els.dialog.removeEventListener('close', onClose);
      resolve(els.dialog.returnValue === 'confirm');
    };
    els.dialog.addEventListener('close', onClose);
    els.dialog.returnValue = 'cancel';
    els.dialog.showModal();
    ok.focus();
  });
}

function clearFieldInvalid(target) {
  target.classList.remove('is-invalid');
  target.removeAttribute('aria-invalid');
}

function focusSelector(selector) {
  const element = $(selector);
  if (!element) return;
  element.focus();
  element.scrollIntoView({ block: 'nearest' });
}

function handleInput(event) {
  const target = event.target;
  if (!draft || !target.matches('input, textarea')) return;
  if (target.matches('input[type="checkbox"]')) return;
  clearFieldInvalid(target);
  const gwCard = target.closest('.edit-card[data-gw-index]');
  if (gwCard) {
    const gateway = draft.gateways[Number(gwCard.dataset.gwIndex)];
    if (!gateway) return;
    const field = target.dataset.field;
    if (field === 'name') {
      gateway.name = target.value;
      const title = $('[data-role="gw-title"]', gwCard);
      if (title) title.textContent = gateway.name.trim() || '未命名服务商';
    } else if (field === 'id') {
      gateway.id = target.value;
      const code = $('[data-role="gw-id"]', gwCard);
      if (code) code.textContent = gateway.id.trim() || '—';
      const targetNote = $('[data-role="key-target"]', gwCard);
      if (targetNote) targetNote.textContent = keyTargetText(gateway.id) + '。密钥不会回显在界面或日志里；保存后只显示配置状态。';
    } else if (field === 'baseUrl') {
      gateway.baseUrl = target.value;
    } else if (field === 'keyInput') {
      gateway.keyInput = target.value;
      if (gateway.keyInput.trim()) gateway.clearKey = false;
      syncKeyStatus(gwCard, gateway);
    }
    updateSummary();
    return;
  }
  const lineCard = target.closest('.edit-card[data-line-index]');
  if (!lineCard) return;
  const line = draft.lines[Number(lineCard.dataset.lineIndex)];
  if (!line) return;
  const field = target.dataset.field;
  if (field === 'name') {
    line.name = target.value;
    const title = $('[data-role="line-title"]', lineCard);
    if (title) title.textContent = line.name.trim() || '未命名线路';
  } else if (field === 'id') {
    line.id = target.value;
    const code = $('[data-role="line-id"]', lineCard);
    if (code) code.textContent = line.id.trim() || '—';
  } else if (field === 'baseUrl') {
    line.baseUrl = target.value;
  } else if (field === 'purpose') {
    line.purpose = target.value;
  } else if (field === 'newModel') {
    line.newModel = target.value;
    if (line.addHint) {
      line.addHint = '';
      const hint = $('.inline-error', lineCard);
      if (hint) hint.remove();
    }
  } else if (field === 'modelValue') {
    const modelIndex = Number(target.dataset.modelIndex);
    const old = line.models[modelIndex];
    line.models[modelIndex] = target.value;
    if (line.model === old || line.models.length === 1) line.model = target.value;
    syncModelDefaults(lineCard, line);
  }
  updateSummary();
}

function handleChange(event) {
  const target = event.target;
  if (!draft) return;
  if (target.matches('input[type="checkbox"]')) {
    clearFieldInvalid(target);
    const gwCard = target.closest('.edit-card[data-gw-index]');
    if (gwCard && target.dataset.field === 'builtin') {
      const index = Number(gwCard.dataset.gwIndex);
      const gateway = draft.gateways[index];
      if (!gateway) return;
      gateway.builtin = target.checked;
      renderGatewayPanel();
      updateSummary();
      const refreshed = $(`[data-gw-index="${index}"] [data-field="builtin"]`);
      if (refreshed) refreshed.focus();
      return;
    }
    const lineCard = target.closest('.edit-card[data-line-index]');
    if (lineCard && target.dataset.field === 'stream') {
      const line = draft.lines[Number(lineCard.dataset.lineIndex)];
      if (line) line.stream = target.checked;
      updateSummary();
    }
    return;
  }
  if (!target.matches('select')) return;
  clearFieldInvalid(target);
  const lineCard = target.closest('.edit-card[data-line-index]');
  if (!lineCard) return;
  const line = draft.lines[Number(lineCard.dataset.lineIndex)];
  if (!line) return;
  const field = target.dataset.field;
  if (field === 'gatewayKey') {
    const oldGateway = draft.gateways.find((gateway) => gatewayKey(gateway) === line.gatewayKey);
    const nextGateway = draft.gateways.find((gateway) => gatewayKey(gateway) === target.value);
    line.gatewayKey = target.value;
    const oldBase = (oldGateway?.baseUrl ?? '').trim().replace(/\/+$/u, '');
    const currentBase = line.baseUrl.trim().replace(/\/+$/u, '');
    if (nextGateway && (!currentBase || currentBase === oldBase)) {
      line.baseUrl = nextGateway.baseUrl;
      const baseInput = $('[data-field="baseUrl"]', lineCard);
      if (baseInput) baseInput.value = line.baseUrl;
    }
    const pill = $('.pill-row .pill:not(.new)', lineCard);
    if (pill && nextGateway) pill.textContent = nextGateway.name.trim() || nextGateway.id.trim() || '服务商';
    updateSummary();
  } else if (field === 'protocol') {
    line.protocol = target.value;
    const label = $('[data-role="line-protocol"]', lineCard);
    if (label) label.textContent = PROTOCOL_LABELS[line.protocol] || line.protocol;
    updateSummary();
  }
}

async function handleClick(event) {
  const button = event.target.closest('[data-action]');
  if (!button || button.disabled || !draft) return;
  const action = button.dataset.action;
  if (action === 'close-notice') { hideNotice(); return; }
  const gwCard = button.closest('.edit-card[data-gw-index]');
  const lineCard = button.closest('.edit-card[data-line-index]');

  if (action === 'add-gateway') {
    draft.gateways.push({ originalId: null, uid: 'new-gateway-' + (++uidSeq), id: '', name: '', baseUrl: '', builtin: false, keyConfigured: false, keyInput: '', clearKey: false });
    renderGatewayPanel();
    updateSummary();
    focusSelector(`[data-gw-index="${draft.gateways.length - 1}"] [data-field="name"]`);
    return;
  }
  if (action === 'clear-key' || action === 'undo-clear-key' || action === 'cancel-key-input') {
    const index = Number(gwCard?.dataset.gwIndex);
    const gateway = draft.gateways[index];
    if (!gateway) return;
    if (action === 'clear-key') { gateway.clearKey = true; gateway.keyInput = ''; }
    else if (action === 'undo-clear-key') gateway.clearKey = false;
    else { gateway.keyInput = ''; gateway.clearKey = false; }
    renderGatewayPanel();
    updateSummary();
    focusSelector(`[data-gw-index="${index}"] [data-field="keyInput"]`);
    return;
  }

  if (action === 'delete-gateway') {
    const index = Number(gwCard?.dataset.gwIndex);
    const gateway = draft.gateways[index];
    if (!gateway) return;
    const refs = draft.lines.filter((line) => line.gatewayKey === gatewayKey(gateway));
    if (refs.length) {
      showNotice({ tone: 'info', title: '这个服务商还在被线路使用', messages: [`仍有 ${refs.length} 条线路属于它，请先把这些线路改到其他服务商或删除后再试。`] });
      return;
    }
    if (draft.gateways.length === 1) {
      showNotice({ tone: 'info', title: '至少保留一个服务商', messages: ['源码里至少需要保留一个服务商供线路选择。'] });
      return;
    }
    const label = gateway.name.trim() || gateway.id.trim() || '未命名服务商';
    const ok = await askConfirm({ title: '删除这个服务商？', body: `会从当前草稿中移除「${label}」。保存时它的内置密钥引用也会一并清理；只有点击「保存到源码」后才会写入。`, confirmLabel: '移除服务商' });
    if (!ok) return;
    draft.gateways.splice(index, 1);
    renderGatewayPanel();
    updateSummary();
    focusSelector('#panel-gateways [data-action="add-gateway"]');
    return;
  }

  if (action === 'add-line') {
    if (!draft.gateways.length) {
      showNotice({ tone: 'info', title: '先添加一个服务商', messages: ['每条线路都需要归属一个服务商，请先在「服务商与密钥」里新增或保留服务商。'] });
      return;
    }
    const gateway = draft.gateways[0];
    draft.lines.push({ originalId: null, id: '', name: '', model: '', models: [], protocol: 'responses', gatewayKey: gatewayKey(gateway), baseUrl: gateway.baseUrl, purpose: '', stream: false, newModel: '', addHint: '' });
    renderLinesPanel();
    updateSummary();
    focusSelector(`[data-line-index="${draft.lines.length - 1}"] [data-field="name"]`);
    return;
  }

  if (action === 'add-model') {
    const index = Number(lineCard?.dataset.lineIndex);
    const line = draft.lines[index];
    if (!line) return;
    const value = line.newModel.trim();
    if (!value) {
      line.addHint = '请输入要添加的模型 ID。';
      renderLinesPanel();
      updateSummary();
      focusSelector(`[data-line-index="${index}"] [data-field="newModel"]`);
      return;
    }
    if (line.models.some((model) => model.trim() === value)) {
      line.addHint = `模型清单里已有「${value}」。`;
      renderLinesPanel();
      updateSummary();
      focusSelector(`[data-line-index="${index}"] [data-field="newModel"]`);
      return;
    }
    if (line.models.length >= 200) {
      line.addHint = '模型清单最多支持 200 个模型。';
      renderLinesPanel();
      updateSummary();
      return;
    }
    if (!line.model.trim() || !line.models.some((model) => model === line.model || model.trim() === line.model.trim())) line.model = value;
    line.models.push(value);
    line.newModel = '';
    line.addHint = '';
    renderLinesPanel();
    updateSummary();
    focusSelector(`[data-line-index="${index}"] [data-field="newModel"]`);
    return;
  }

  if (action === 'set-default-model') {
    const index = Number(lineCard?.dataset.lineIndex);
    const line = draft.lines[index];
    if (!line) return;
    const modelIndex = Number(button.dataset.modelIndex);
    const model = line.models[modelIndex];
    if (!model?.trim()) return;
    line.model = model;
    syncModelDefaults(lineCard, line);
    updateSummary();
    return;
  }

  if (action === 'move-model-up' || action === 'move-model-down') {
    const index = Number(lineCard?.dataset.lineIndex);
    const line = draft.lines[index];
    if (!line) return;
    const modelIndex = Number(button.dataset.modelIndex);
    const targetIndex = action === 'move-model-up' ? modelIndex - 1 : modelIndex + 1;
    if (targetIndex < 0 || targetIndex >= line.models.length) return;
    [line.models[modelIndex], line.models[targetIndex]] = [line.models[targetIndex], line.models[modelIndex]];
    renderLinesPanel();
    updateSummary();
    focusSelector(`[data-line-index="${index}"] [data-field="modelValue"][data-model-index="${targetIndex}"]`);
    return;
  }

  if (action === 'remove-model') {
    const index = Number(lineCard?.dataset.lineIndex);
    const line = draft.lines[index];
    if (!line || line.models.length <= 1) return;
    const modelIndex = Number(button.dataset.modelIndex);
    line.models.splice(modelIndex, 1);
    if (!line.models.includes(line.model)) line.model = line.models[0] ?? '';
    line.addHint = '';
    renderLinesPanel();
    updateSummary();
    focusSelector(`[data-line-index="${index}"] [data-field="newModel"]`);
    return;
  }

  if (action === 'delete-line') {
    const index = Number(lineCard?.dataset.lineIndex);
    const line = draft.lines[index];
    if (!line) return;
    const roleRefs = line.originalId ? draft.roles.filter((role) => role.line === line.originalId) : [];
    if (roleRefs.length) {
      showNotice({ tone: 'info', title: '这条线路是岗位默认线路', messages: [`${roleRefs.length} 个岗位默认走这条线路，不能删除。可以把它的 ID 改名（岗位引用会同步），或保留它供岗位使用。`] });
      return;
    }
    if (draft.lines.length === 1) {
      showNotice({ tone: 'info', title: '至少保留一条线路', messages: ['源码里至少需要保留一条线路供模型任务使用。'] });
      return;
    }
    const label = line.name.trim() || line.id.trim() || '未命名线路';
    const ok = await askConfirm({ title: '删除这条线路？', body: `会从当前草稿中移除「${label}」和它的模型清单。只有点击「保存到源码」后，源码中才不再存在这条线路。`, confirmLabel: '移除线路' });
    if (!ok) return;
    draft.lines.splice(index, 1);
    renderLinesPanel();
    updateSummary();
    focusSelector('#panel-lines [data-action="add-line"]');
  }
}

function handleKeydown(event) {
  if (event.key === 'Enter' && !event.isComposing && event.target.matches('[data-field="newModel"]')) {
    event.preventDefault();
    const card = event.target.closest('.edit-card[data-line-index]');
    $('[data-action="add-model"]', card)?.click();
  }
}

els.tabs.addEventListener('click', (event) => {
  const button = event.target.closest('[data-tab]');
  if (!button) return;
  setActiveTab(button.dataset.tab);
});
els.tabs.addEventListener('keydown', (event) => {
  if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
  const tabs = $$('[role="tab"]', els.tabs);
  const index = tabs.indexOf(document.activeElement);
  if (index < 0) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  setActiveTab(tabs[next].dataset.tab);
  tabs[next].focus();
});
els.main.addEventListener('input', handleInput);
els.main.addEventListener('change', handleChange);
els.main.addEventListener('click', (event) => { void handleClick(event); });
els.main.addEventListener('keydown', handleKeydown);
els.saveBtn.addEventListener('click', () => { void saveChanges(); });
els.resetBtn.addEventListener('click', async () => {
  if (loading || saving) return;
  if (isDirty()) {
    const ok = await askConfirm({ title: '放弃未保存的更改？', body: '当前改动还没有写入源码，重新读取会丢弃它们。', confirmLabel: '放弃并重新读取' });
    if (!ok) return;
  }
  await loadState({ initial: false });
});
els.dialog.addEventListener('click', (event) => { if (event.target === els.dialog) els.dialog.close('cancel'); });
document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    if (isDirty() && !saving && !loading) void saveChanges();
  }
});
window.addEventListener('beforeunload', (event) => {
  if (!isDirty()) return;
  event.preventDefault();
  event.returnValue = '';
});

updateSummary();
void loadState({ initial: true });
