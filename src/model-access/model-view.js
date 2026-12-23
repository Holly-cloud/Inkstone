import { escape, button } from '../shared/ui/dom.js';

export function diagnosisBody(value) {
  const { label, model, endpoint, protocol, source, state, last, successAt, available } = value;
  const time = (date) => escape(new Date(date).toLocaleString('zh-CN', { hour12: false }));
  const result = last ? (last.check ? '检查' : '调用') + (last.ok ? '成功' : '失败') : '';
  return `<dl class="line-facts"><dt>线路 / 模型</dt><dd>${escape(label)}</dd><dt>请求端点</dt><dd><code>${escape(endpoint)}</code></dd><dt>协议</dt><dd><code>${escape(protocol)}</code></dd><dt>密钥来源</dt><dd>${escape(source)}</dd><dt>当前状态</dt><dd>${escape(state)}</dd><dt>最近调用</dt><dd>${last ? `${time(last.at)} · ${result} · ${last.durationMs} 毫秒` : '尚无调用记录'}</dd>${last && !last.ok ? `<dt>失败原因</dt><dd>${last.httpStatus ? 'HTTP ' + last.httpStatus + ' · ' : '无 HTTP 响应 · '}${escape(last.reason)}</dd>` : last?.check ? `<dt>命中模型</dt><dd>${last.modelConfirmed ? escape(model) : '服务未确认模型标识（请求：' + escape(model) + '）'}</dd>` : ''}<dt>最近成功</dt><dd>${successAt ? time(successAt) : '尚未成功'}</dd></dl>
  <div class="row-actions"><button type="button" class="button toolbar" data-action="check-model-line" aria-describedby="line-check-note" ${available ? '' : 'disabled'}>检查连通性</button>${button('复制诊断信息', 'copy-model-diagnosis', { style: 'ghost' })}</div>`;
}

const protocolName = { gemini: '原生 Gemini 接口', responses: 'Responses 接口' };

// 线路按服务商分组：每组带自己的网关、组内模型和这一组的密钥，作者一眼能看出哪个模型走哪条线路。
function gatewayCard(gateway, lines, keys, editable) {
  const { mode, selected, saved } = keys[gateway.id] ?? {};
  const custom = !gateway.builtin || selected === 'user';
  const status = !selected ? '正在检查…' : mode === 'invalid' ? '密钥无效' : mode === 'live' ? '已配置' : selected === 'user' ? '未保存' : '未配置';
  const lineAvailable = keys[gateway.id]?.mode === 'live';
  const models = lines.filter((line) => line.gateway === gateway.id)
    .map((line) => {
      const options = line.models?.length ? line.models : [line.model];
      const choice = options.length > 1
        ? `<strong>${escape(line.name)}</strong><select class="line-model-select" data-line-model="${escape(line.lineId)}" aria-label="${escape(gateway.name)} · ${escape(line.name)}用哪个模型">${options.map((model) => `<option value="${escape(model)}"${model === line.model ? ' selected' : ''}>${escape(model)}</option>`).join('')}</select>`
        : `<strong>${escape(line.name)} · ${escape(line.model)}</strong><span>仅此模型</span>`;
      return `<li>${choice}<span>${escape(protocolName[line.protocol] ?? line.protocol)}</span><button type="button" class="button compact toolbar line-check" data-action="check-model-line" data-value="${escape(line.lineId)}" aria-describedby="line-check-note" ${lineAvailable ? '' : 'disabled'}>检查连通性</button></li>`;
    }).join('');
  const source = gateway.builtin ? `<fieldset class="model-key-options" aria-labelledby="model-key-heading-${escape(gateway.id)}" ${editable && selected ? '' : 'disabled'}>
        <label><input type="radio" name="local-key-source-${escape(gateway.id)}" value="builtin" ${selected === 'builtin' ? 'checked' : ''}><span>内置密钥</span></label>
        <label><input type="radio" name="local-key-source-${escape(gateway.id)}" value="user" ${selected === 'user' ? 'checked' : ''}><span>自定义密钥</span></label>
      </fieldset>` : '';
  const field = custom
    ? `<form id="model-key-form-${escape(gateway.id)}" data-key-gateway="${escape(gateway.id)}"><p>${mode === 'invalid' ? '已存密钥无效或来自旧版格式，请替换或清除。' : saved ? '已保存：••••••••。尚未验证服务。' : '密钥保存在本机。'}</p><label for="model-key-input-${escape(gateway.id)}">${saved ? '替换 API 密钥' : 'API 密钥'}</label><div class="model-key-fields"><input id="model-key-input-${escape(gateway.id)}" type="password" required maxlength="1024" autocomplete="new-password" spellcheck="false"><button class="button primary" type="submit">保存密钥</button>${saved ? button('清除密钥', 'clear-model-key', { value: gateway.id, style: 'ghost' }) : ''}</div></form>`
    : '<p>由应用提供，无需输入。</p>';
  return `<div class="gateway-card" data-gateway="${escape(gateway.id)}">
      <div class="gateway-head"><h3 id="model-key-heading-${escape(gateway.id)}">${escape(gateway.name)}</h3><code>${escape(gateway.baseUrl)}</code><span class="model-key-status" role="status" data-mode="${escape(mode || '')}">${status}</span></div>
      <ul class="gateway-models">${models}</ul>${source}${field}
    </div>`;
}

export function modelPage({ roles = [], lines = [], gateways = [], keys = {}, editable = false, accountActive = false, group = '' } = {}) {
  // 每一行直接写清线路名与模型，不必展开下拉才知道走哪条线路。
  const options = (current) => lines.map((line) => `<option value="${escape(line.lineId)}"${line.lineId === current ? ' selected' : ''}>${escape(line.label)}</option>`).join('');
  const rows = roles.map((role) => `<div class="role-row">
      <div class="role-about"><strong>${escape(role.name)}</strong></div>
      <select data-role-line="${escape(role.id)}" aria-label="${escape(role.name)}用哪条线路">${options(role.line)}</select>
      <button class="role-info" type="button" aria-label="${escape(role.name)}在实际承担什么">i<span class="role-info-pop" role="tooltip">${escape(role.detail)}</span></button>
    </div>`).join('');
  const diagnosis = editable && lines.length ? `<section class="line-diagnosis" aria-label="线路诊断">
      <div class="line-diagnosis-head"><h3>线路诊断</h3><label for="diagnosis-line">查看线路</label><select id="diagnosis-line">${options('')}</select></div>
      <p id="line-check-note">会真实请求服务商，消耗一次额度。不发送作品内容。</p>
      <div class="line-diagnosis-body" aria-live="polite"></div>
    </section>` : '';
  // 和写作准备同一套骨架：左栏选一组，右侧只显示这一组。
  const groups = [
    { id: 'keys', label: '线路与密钥', note: gateways.length + ' 条线路', html: `<section class="sheet model-key-sheet">
      <div class="model-section-head"><h2>线路与密钥</h2><div class="model-key-head-side"><p>各线路的密钥分开保存，互不覆盖。</p>${editable ? button('导入密钥文件', 'import-model-keys', { style: 'toolbar' }) : ''}</div></div>
      <div class="gateway-list">${gateways.map((gateway) => gatewayCard(gateway, lines, keys, editable)).join('') || '<p>正在读取线路设置…</p>'}</div>${diagnosis}
      ${accountActive ? '<p>账号线路正在使用，本机密钥仅在回退时使用。</p>' : ''}
    </section>` },
    { id: 'roles', label: '岗位模型', note: roles.length + ' 个岗位', html: `<section class="sheet model-role-sheet"><div class="model-section-head"><h2>岗位模型</h2><p>改完即存，下次调用生效。</p></div><div class="role-list">${rows || '<p>正在读取岗位设置…</p>'}</div></section>` },
  ];
  const shown = groups.find((item) => item.id === group) ?? groups[0];
  return `<div class="page-shell model-page">
    <nav class="page-rail" aria-label="模型设置分组">${groups.map((item) => `<button type="button" class="page-rail-item" data-action="model-group" data-value="${item.id}"${item.id === shown.id ? ' aria-current="true"' : ''}><span class="rail-name">${item.label}</span><span class="rail-note">${escape(item.note)}</span></button>`).join('')}<div class="model-rail-reset">${button('全部重置为默认设置', 'reset-model-settings', { style: 'subtle model-reset-button' })}</div></nav>
    <div class="page-main">
      <div class="page-body">${shown.html}</div>
    </div>
  </div>`;
}
