import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assistantDock, artifactText } from '../src/assistant/assistant-view.js';

const book = { id: 'fog', title: '旧作品' };
const session = { messages: [], draft: '' };

test('无模型线路时助手只保留本地资料入口，不展示续写和专属建议', () => {
  const offline = assistantDock(book, session, true, { mode: 'unavailable' }, { onHome: true });
  assert.match(offline, /模型设置里没有可用模型，无法生成/u);
  assert.match(offline, /data-action="model-settings"/u);
  assert.match(offline, /data-action="chapter-context"/u);
  assert.match(offline, /发送指令时会返回《旧作品》/u);
  assert.doesNotMatch(offline, /data-action="preview-continuation"|三号栈桥|演示|示例续写/u);
  const live = assistantDock(book, session, true, { mode: 'live' });
  assert.match(live, /data-action="preview-continuation"/u);
  assert.doesNotMatch(live, /三号栈桥/u);

  const suggestionText = (html) => html.match(/<div class="suggestions">(.*?)<\/div>/su)[1]
    .replace(/<[^>]+>/gu, '').trim();
  assert.equal(suggestionText(offline), '查看章节资料');
  assert.equal(suggestionText(live), '查看章节资料预览本章续写');
});

test('总状态点名缺密钥的线路，不笼统说已配置', () => {
  const status = (missingLines) => assistantDock(book, session, true, { mode: 'live', source: 'local', missingLines }, { onHome: true })
    .match(/<p class="eyebrow model-status">(.*?)<\/p>/u)[1];
  assert.equal(status([{ id: 'gc', name: 'GC 线路', mode: 'unavailable' }]), '已配置 · GC 线路缺密钥');
  assert.equal(status([{ id: 'gc', name: 'GC 线路', mode: 'invalid' }]), '已配置 · GC 线路密钥解不开');
  assert.equal(status([]), '已配置 · 四条任务线路');
});

test('对话只渲染转义后的产物摘要与查看入口', () => {
  const contents = artifactText('<img src=x>完整原文');
  const messages = [{ role: 'system', text: '要使用这份产物吗？', artifact: { title: '<标题>', type: '资料', summary: '10 字', contents } }];
  const view = assistantDock(book, { ...session, messages }, true, { mode: 'live' });
  assert.match(view, /&lt;标题&gt;.*资料 · 10 字.*data-action="view-artifact"/u);
  assert.doesNotMatch(view, /完整原文|<img/u);
  assert.equal(contents, '<p class="proposal-text">&lt;img src=x&gt;完整原文</p>');
});

test('可确认的产物卡提供直接用按钮，仅预览的产物与首页不显示', () => {
  const artifact = (extra) => ({ title: '章纲 · 雾抵达之前', type: '作品变更', summary: '1 项变更', contents: '<p>合成</p>', ...extra });
  const message = (extra) => ({ role: 'system', text: '已准备作品变更。要使用这份产物吗？', artifact: artifact(extra) });
  const view = assistantDock(book, { ...session, messages: [message({ apply: async () => {} })] }, true, { mode: 'live' });
  assert.match(view, /data-action="apply-artifact"[^>]*><span>用<\/span>/u);
  assert.match(view, /data-action="view-artifact"/u);
  assert.doesNotMatch(assistantDock(book, { ...session, messages: [message({})] }, true, { mode: 'live' }), /apply-artifact/u);
  const home = assistantDock(book, { ...session, messages: [message({ apply: async () => {} })] }, true, { mode: 'live' }, { onHome: true });
  assert.doesNotMatch(home, /apply-artifact/u, '首页不提供直接确认');
  assert.match(home, /data-action="view-artifact"/u);
});
