import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assistantDock } from '../src/assistant/assistant-view.js';

const book = { id: 'fog', title: '旧作品' };
const session = { messages: [], draft: '' };

test('无模型线路时助手只保留本地资料入口，不展示续写和专属建议', () => {
  const offline = assistantDock(book, session, true, { mode: 'unavailable' }, { onHome: true });
  assert.match(offline, /没有可用模型线路，无法生成/u);
  assert.match(offline, /data-action="model-settings"/u);
  assert.match(offline, /data-action="chapter-context"/u);
  assert.match(offline, /发送指令时会返回《旧作品》/u);
  assert.doesNotMatch(offline, /data-action="continue"|三号栈桥|演示|示例续写/u);
  const live = assistantDock(book, session, true, { mode: 'live' });
  assert.match(live, /data-action="continue"/u);
  assert.doesNotMatch(live, /三号栈桥/u);

  const suggestionText = (html) => html.match(/<div class="suggestions">(.*?)<\/div>/su)[1]
    .replace(/<[^>]+>/gu, '').trim();
  assert.equal(suggestionText(offline), '查看章节资料');
  assert.equal(suggestionText(live), '查看章节资料预览本章续写');
});
