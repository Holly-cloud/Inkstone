import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProjectTransfer } from '../src/project-transfer/transfer-ui.js';

test('浏览器预览导出正文与备份都能触发下载（没有桌面桥）', async () => {
  const book = { title: '自由样书', chapters: [{ title: '第一章', body: '正文内容' }] };
  const originalDocument = globalThis.document;
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const originalSetTimeout = globalThis.setTimeout;
  const links = [];
  let blob = null;
  globalThis.document = { createElement: () => { const link = { download: '', click() { links.push(link); } }; return link; } };
  URL.createObjectURL = (value) => { blob = value; return 'blob:export'; };
  URL.revokeObjectURL = () => {};
  globalThis.setTimeout = (fn) => { fn(); return 0; };
  try {
    let closed = 0;
    const transfer = createProjectTransfer({
      desktop: null, dialog: { close() { closed += 1; } }, project: () => book, workspace: () => null,
      activateImportedWorkspace() {}, showDialog() {}, notice() {}, loadChanges: async () => [],
    });
    await transfer.download('txt');
    assert.equal(blob.type, 'text/plain;charset=utf-8');
    assert.equal(links.at(-1).download, '自由样书.txt');
    await transfer.download('json');
    assert.equal(blob.type, 'application/json;charset=utf-8');
    assert.equal(links.at(-1).download, '自由样书.json');
    assert.equal(closed, 2);
  } finally {
    globalThis.document = originalDocument;
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    globalThis.setTimeout = originalSetTimeout;
  }
});
