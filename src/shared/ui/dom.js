// 渲染层共用的最小 DOM 工具：转义、按钮、徽标、格式化。
import { icon } from './icons.js';

export const settingsButton = () => button('设置', 'model-settings', { graphic: 'settings', style: 'icon-button settings-button', title: '设置' });

export const escape = (value) => String(value ?? '').replace(/[&<>"']/gu, (mark) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[mark]);
export const fmt = (number) => number.toLocaleString('zh-CN');
export const pad = (number) => String(number).padStart(2, '0');
export const badge = (text, type = '') => `<span class="badge ${type}">${escape(text)}</span>`;

/**
 * 统一的按钮标记。data 用来带多个参数（例如提案 id + 改动 id），会写成 data-xxx 属性。
 */
/**
 * 共享提示条：data-tone 区分 info / warn / danger / success；content 由调用方拼好（纯文本请先 escape）。
 */
export function noticeBar(content, { tone = 'info', title = '', role = 'status', attrs = '' } = {}) {
  return `<div class="ui-notice" data-tone="${escape(tone)}"${role ? ` role="${escape(role)}"` : ''}${attrs ? ' ' + attrs : ''}>${title ? `<strong>${escape(title)}</strong>` : ''}${content}</div>`;
}

/** 共享按钮组：统一主次操作间距、换行与右对齐；窄屏由样式改为可伸展。 */
export function buttonGroup(buttons, { align = 'end', label = '', attrs = '' } = {}) {
  return `<div class="ui-button-group" data-align="${escape(align)}"${label ? ` role="group" aria-label="${escape(label)}"` : ''}${attrs ? ' ' + attrs : ''}>${buttons.join('')}</div>`;
}

export function button(label, action, { graphic = '', style = '', value, title, pressed, disabled = false, type = 'button', data = null } = {}) {
  const attrs = data ? Object.entries(data).map(([key, item]) => ` data-${key.replace(/[A-Z]/gu, char => '-' + char.toLowerCase())}="${escape(item)}"`).join('') : '';
  return `<button class="button ${style}" type="${type}"${action ? ` data-action="${action}"` : ''}${value === undefined ? '' : ` data-value="${escape(value)}"`}${attrs}${title ? ` title="${escape(title)}" aria-label="${escape(title)}"` : ''}${pressed === undefined ? '' : ` aria-pressed="${pressed}"`}${disabled ? ' disabled' : ''}>${graphic ? icon(graphic) : ''}${label ? `<span>${escape(label)}</span>` : ''}</button>`;
}
