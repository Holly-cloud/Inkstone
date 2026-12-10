import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { seed } from '../src/project/example-project.js';
import { addRule } from '../src/writing-rules/rules-model.mjs';

const entry = new URL('../src/workspace/workbench.js', import.meta.url);
const source = readFileSync(entry, 'utf8').replace(/from '([.]{1,2}\/[^']+)'/g, (_, specifier) => 'from ' + JSON.stringify(new URL(specifier, entry).href));

test('同 ID 跨作品编辑、晚到补全/润色及旧请求清理不会污染当前会话', async () => {
  const state = structuredClone(seed);
  const first = state.projects[0];
  const second = structuredClone(first);
  second.id = 'other';
  state.projects.push(second);
  assert.equal(addRule(first, 'A 原规则').id, 'rule-1');
  assert.equal(addRule(second, 'B 原规则').id, 'rule-1');
  const pending = [];
  let snapshot;
  let saves = 0;
  const node = { addEventListener() {}, close() {}, querySelector() { return null; } };
  globalThis.document = { getElementById: (id) => ['app', 'dialog', 'toast'].includes(id) ? node : null, querySelector: (selector) => selector === '.main-scroll' ? { dataset: {} } : null, addEventListener() {} };
  globalThis.window = { addEventListener() {} };
  globalThis.zhijianDesktop = {
    onPrepareClose() {},
    load: async () => ({ ok: true, value: JSON.stringify(state) }),
    save: async (value) => { saves++; snapshot = JSON.parse(value); return { ok: true }; },
    modelStatus: async () => ({ ok: true, value: { mode: 'demo' } }),
    generate: (_id, task, input) => new Promise((resolve) => pending.push({ task, input, resolve }))
  };
  try {
    const editorUrl = new URL('../src/writing-rules/rules-editor.js', import.meta.url);
    const editor = readFileSync(editorUrl, 'utf8')
      .replace(/from '([^']+)'/g, (_, path) => 'from ' + JSON.stringify(new URL(path, editorUrl).href))
      .replace('return { get open()', 'return { complete: requestRuleCompletion, polish: requestRulePolish, state: () => rulesUi, get open()');
    const editorModule = 'data:text/javascript;base64,' + Buffer.from('const setTimeout = () => 1; const clearTimeout = () => {};\n' + editor).toString('base64');
    const extra = `export { actions };
      export const complete = rulesEditor.complete, polish = rulesEditor.polish;
      export const editorState = () => rulesEditor.state();
      export function showRulesForTest() { rulesEditor.show(); modelConsent = true; }`;
    const runtime = 'const setTimeout = () => 1; const clearTimeout = () => {};\n';
    const app = await import('data:text/javascript;base64,' + Buffer.from(runtime + source.replace(editorUrl.href, editorModule).replace("let view = 'home';", "let view = 'write';") + '\n' + extra).toString('base64'));
    const edit = (text) => { app.showRulesForTest(); app.actions['rule-cancel'](); app.actions['rule-edit']('rule-1'); app.editorState().draft = text; };
    edit('相同草稿');
    const oldCompletion = app.complete();
    assert.equal(pending[0].task, 'rule-complete');
    await app.actions['pick-project']('other');
    app.showRulesForTest();
    assert.equal(app.editorState().draft, '');
    assert.equal(app.editorState().editingId, null);
    app.actions['rule-save']();
    assert.equal(snapshot.projects[1].rules.items[0].text, 'B 原规则');
    edit('相同草稿');
    const newPolish = app.polish();
    assert.equal(pending[1].task, 'rule-polish');
    pending[0].resolve({ ok: true, value: 'A 的旧补全' });
    await oldCompletion;
    assert.equal(app.editorState().candidate, null);
    assert.equal(app.editorState().pending, 'polish');
    pending[1].resolve({ ok: true, value: JSON.stringify({ kind: 'suggestion', explanation: '只供参考', rule: 'B 的新润色' }) });
    await newPolish;
    const previousSaves = saves;
    app.actions['rule-polish-adopt']();
    assert.equal(app.editorState().draft, 'B 的新润色');
    assert.equal(saves, previousSaves);
    assert.equal(snapshot.projects[1].rules.items[0].text, 'B 原规则');
    app.actions['rule-save']();
    assert.deepEqual(snapshot.projects.map((book) => book.rules.items.map(({id, text}) => [id,text])), [[['rule-1','A 原规则']], [['rule-1','B 的新润色']]]);

    edit('相同草稿');
    const oldPolish = app.polish();
    await app.actions['pick-project'](first.id);
    edit('相同草稿');
    await app.actions['pick-project']('other');
    edit('相同草稿');
    pending[2].resolve({ ok: true, value: JSON.stringify({ kind: 'suggestion', explanation: '旧解释', rule: '切回 B 后才到的旧润色' }) });
    await oldPolish;
    assert.equal(app.editorState().polish, null);
    app.actions['rule-polish-adopt']();
    assert.equal(app.editorState().draft, '相同草稿');
    assert.equal(snapshot.projects[1].rules.items[0].text, 'B 的新润色');
  } finally {
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.zhijianDesktop;
  }
});
