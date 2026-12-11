import { escape, button } from '../shared/ui/dom.js';
import { page } from '../shared/ui/pages.js';

// 岗位页：一行一个岗位，模型是这一行的选项；职能说明只在悬停或聚焦「i」时展开，不占版面。
export function modelPage({ roles = [], lines = [], gateway = '', status = '' } = {}) {
  const rows = roles.map((role) => `<div class="role-row">
      <div class="role-about"><strong>${escape(role.name)}</strong><small>${escape(role.summary)}</small></div>
      <select data-role-line="${escape(role.id)}" aria-label="${escape(role.name)}用哪条线路">${lines.map((line) => `<option value="${escape(line.lineId)}"${line.lineId === role.line ? ' selected' : ''}>${escape(line.name)} · ${escape(line.model)}</option>`).join('')}</select>
      <button class="role-info" type="button" aria-label="${escape(role.name)}在实际承担什么">i<span class="role-info-pop" role="tooltip">${escape(role.detail)}</span></button>
    </div>`).join('');
  return page('模型', '按岗位选模型',
    '每个岗位负责一类活，用哪条线路由你定：同一线路可以同时服务多个岗位，换线路也不影响已有作品。',
    button('密钥与云端线路', 'model-settings', { style: 'toolbar' }),
    `<section class="sheet"><h2>岗位</h2><p>${escape(status)}</p><div class="role-list">${rows || '<p>正在读取岗位设置…</p>'}</div>${rows ? '<p>改完即存，下一次这类请求就用新线路。</p>' : ''}</section>
    <section class="sheet"><h2>可用线路</h2><div class="route-settings">${lines.map((line) => `<div><strong>${escape(line.name)} · ${escape(line.model)}</strong></div>`).join('')}</div><p>统一接口：<code>${escape(gateway || '未配置')}</code></p><p>线路本身没变，这里只是决定由哪个岗位来用。</p></section>`);
}
