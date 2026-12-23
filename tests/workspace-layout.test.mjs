import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import test from 'node:test';
import { assetFor } from '../src/workspace/assets.mjs';
import { seed } from '../src/project/example-project.js';
import { outlinePage, directoryRows, chapterDirectory } from '../src/chapters/chapter-views.js';
import { libraryPage } from '../src/story-library/library-view.js';
import { threadsPage } from '../src/foreshadowing/thread-view.js';
import { prepSecondary } from '../src/project/project-view.js';
import { contextDock } from '../src/manuscript/chapter-context-view.js';
import { editor } from '../src/manuscript/manuscript-view.js';
import { formalProject } from '../src/project/formal-production.js';
import { handoffDefinition } from '../src/project/formal-writing.js';

const root = new URL('../', import.meta.url);

test('桌面入口和静态资源表覆盖工作台完整导入链，不对外提供宿主与开发工具', () => {
  const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  assert.equal(manifest.scripts.desktop, 'electron .');
  assert.ok(existsSync(new URL(manifest.main, root)));
  assert.ok(manifest.build.files.includes('src/**/*'));
  const visited = new Set();
  const inspect = (pathname) => {
    if (visited.has(pathname)) return;
    visited.add(pathname);
    const asset = assetFor(pathname);
    assert.ok(asset, pathname);
    assert.ok(asset[0].href.startsWith(new URL('src/', root).href), pathname);
    const source = readFileSync(asset[0], 'utf8');
    if (asset[1] === 'text/html') {
      for (const [, path] of source.matchAll(/(?:src|href)="([^"]+)"/g)) { if (path.startsWith('/')) inspect(path); }
    } else if (asset[1] === 'text/css') {
      for (const [, specifier] of source.matchAll(/@import\s+(?:url\(\s*)?[\"']?([^\"')\s]+)[\"']?\s*\)?/g)) {
        inspect(new URL(specifier, 'https://workspace.test' + pathname).pathname);
      }
    } else if (asset[1] === 'text/javascript') {
      for (const [, specifier] of source.matchAll(/^(?:import|export)\b[^;]*?\bfrom\s+['"]([^'"]+)['"]/gm)) {
        assert.ok(specifier.startsWith('.'), specifier);
        inspect(new URL(specifier, 'https://workspace.test' + pathname).pathname);
      }
    }
  };
  inspect('/');
  for (const path of ['/workspace/workbench.js', '/workspace/styles.css', '/workspace/ui/pages/manuscript.css', '/workspace/ui/pages/workbench.css', '/project/writing-workbench.js', '/project/workbench-view.js', '/manuscript/manuscript-view.js', '/project-transfer/transfer-ui.js', '/writing-rules/rules-view.js', '/writing-rules/rules-editor.js']) assert.ok(visited.has(path), path);
  for (const path of ['/app.js', '/desktop/main.mjs', '/model-access/service.mjs', '/project-transfer/migrate.mjs', '/tools/preview/server.mjs', '/tools/preview/model-http.mjs', '/package.json']) assert.equal(assetFor(path), null, path);
});

test('用示例作品渲染功能页面，原操作入口保留且既有隐藏入口不显示', () => {
  const book = structuredClone(seed.projects[0]);
  const current = book.chapters[0];
  const state = { chapterFeedback: new Map() };
  const outlineHtml = outlinePage(book);
  const peopleHtml = libraryPage(book, '人物', '', current.id, state);
  const ledgerHtml = libraryPage(book, '事实账本', '', current.id, state);
  const threadsHtml = threadsPage(book);
  assert.match(prepSecondary(book), /编辑作品/);
  assert.doesNotMatch(prepSecondary(book), /data-action="dock" data-value="assistant"/);
  assert.match(outlineHtml, /新建章节/);
  assert.match(directoryRows(book, current, '001'), /aria-current="page"/);
  assert.match(peopleHtml, /新建人物/);
  assert.match(ledgerHtml, /从已完成章节添加事实/);
  assert.match(threadsHtml, /新建伏笔/);
  assert.match(contextDock(book, current), /场景简报/);
  for (const html of [prepSecondary(book), outlineHtml, peopleHtml, ledgerHtml, threadsHtml]) {
    assert.doesNotMatch(html, /class="page-head"|class="page-title"|id="preparation-heading"|class="page-description"/);
  }
  const manuscript = editor(book, current, { directoryQuery: '', state, proposals: [] });
  assert.match(prepSecondary(book), /写作规则/);
  assert.doesNotMatch(manuscript, /写作规则|作品信息/);
  assert.match(manuscript, /data-action="review-toggle"/);
  assert.ok(manuscript.includes('title="对正文提出修改意见或批注" aria-label="对正文提出修改意见或批注"'));
  assert.ok(manuscript.includes('<span>我要修改</span>'));
  assert.doesNotMatch(manuscript, /data-value="assistant"|ai-button|assistant-region|AI 助手|实验性/);
  assert.doesNotMatch(manuscript, /data-action="focus"|专注模式|focus-mode/);
  assert.doesNotMatch(manuscript, /specialist-tools|tool-launcher/);
  assert.doesNotMatch(chapterDirectory(book, current, ''), /<h2>章节目录<\/h2>/);
  assert.match(chapterDirectory(book, current, ''), /共 \d+ 章/);
});

test('章节目录只在事实与角色状态未重新提取的正式档章节标出需重新提取', () => {
  const book = formalProject({ title: '重新提取验收' });
  Object.assign(book.production, { phase: 'writing', planVersion: 1, plan: { planVersion: 1 } });
  const [stale, current, empty] = book.chapters;
  Object.assign(stale, { title: '一锅汤', state: '写作中', body: '正文', version: 2, confirmedHandoff: { revision: 1, definition: handoffDefinition(book, stale) } });
  Object.assign(current, { title: '已提取', state: '写作中', body: '正文', version: 2, confirmedHandoff: { revision: 2, definition: handoffDefinition(book, current) } });
  Object.assign(empty, { title: '未生成', state: '未生成', body: '' });
  const flag = /chapter-row-flag[^>]*title="事实与角色状态未更新，需重新提取事实与角色状态"[^>]*> · 需重新提取/;
  const rows = directoryRows(book, stale, '').split('</button>');
  assert.match(rows[0], /aria-current="page"/);
  assert.match(rows[0], /data-state="写作中"[^>]*>写作中<span class="chapter-row-flag"/);
  assert.match(rows[0], flag);
  assert.doesNotMatch(rows[1], /chapter-row-flag/);
  assert.match(rows[1], /写作中/);
  assert.doesNotMatch(rows[2], /chapter-row-flag/);
  assert.match(rows[2], /未生成/);
  const switched = directoryRows(book, current, '').split('</button>');
  assert.doesNotMatch(switched[0], /aria-current/);
  assert.match(switched[0], flag);
  assert.match(switched[1], /aria-current="page"/);
  assert.doesNotMatch(switched[1], /chapter-row-flag/);
  const state = { chapterFeedback: new Map() };
  const options = { directoryQuery: '', state, proposals: [] };
  const banner = /class="review-notice" role="status">事实与角色状态未更新；过期结果不会用于后续起稿/u;
  assert.match(editor(book, stale, options), banner);
  assert.doesNotMatch(editor(book, current, options), banner);
  assert.doesNotMatch(editor(book, empty, options), banner);
  stale.confirmedHandoff = { revision: 2, definition: handoffDefinition(book, stale) };
  assert.doesNotMatch(directoryRows(book, stale, ''), /chapter-row-flag/);
  assert.doesNotMatch(editor(book, stale, options), banner);
  const free = structuredClone(seed.projects[0]);
  Object.assign(free.chapters[0], { version: 3, confirmedHandoff: { revision: 1 } });
  assert.doesNotMatch(directoryRows(free, free.chapters[0], ''), /chapter-row-flag/);
});

test('空作品有且只有一个主操作，且读取不改作品', () => {
  const book = { title: '<新作>', chapters: [], entries: [], relations: [], threads: [] };
  const html = prepSecondary(book);
  assert.match(html, /作品信息还没填；可在「编辑作品」里补齐/u);
  assert.doesNotMatch(html, /class="page-head"|class="page-title"|id="preparation-heading"/);
  assert.doesNotMatch(html, /&lt;新作&gt;|暂无题材/);
  assert.equal((html.match(/class="button primary/g) ?? []).length, 1);
  assert.equal(book.rules, undefined);
});
