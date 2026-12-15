import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import test from 'node:test';
import { assetFor } from '../src/workspace/assets.mjs';
import { seed } from '../src/project/example-project.js';
import { outlinePage, directoryRows } from '../src/chapters/chapter-views.js';
import { libraryPage } from '../src/story-library/library-view.js';
import { threadsPage } from '../src/foreshadowing/thread-view.js';
import { projectPage } from '../src/project/project-view.js';
import { contextDock } from '../src/manuscript/chapter-context-view.js';
import { editor } from '../src/manuscript/manuscript-view.js';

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
  for (const path of ['/workspace/workbench.js', '/workspace/styles.css', '/workspace/ui/pages/manuscript.css', '/manuscript/manuscript-view.js', '/project-transfer/transfer-ui.js', '/writing-rules/rules-view.js', '/writing-rules/rules-editor.js']) assert.ok(visited.has(path), path);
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
  assert.match(projectPage(book), /编辑作品/);
  assert.doesNotMatch(projectPage(book), /data-action="dock" data-value="assistant"/);
  assert.match(outlineHtml, /新建章节/);
  assert.match(directoryRows(book, current, '001'), /aria-current="page"/);
  assert.match(peopleHtml, /新建人物/);
  assert.match(ledgerHtml, /从定稿添加事实/);
  assert.match(threadsHtml, /新建伏笔/);
  assert.match(contextDock(book, current), /场景简报/);
  for (const html of [projectPage(book), outlineHtml, peopleHtml, ledgerHtml, threadsHtml]) {
    assert.doesNotMatch(html, /class="page-head"|class="page-title"|id="preparation-heading"|class="page-description"/);
  }
  const manuscript = editor(book, current, { directoryQuery: '', state, proposals: [] });
  assert.match(projectPage(book), /写作规则/);
  assert.doesNotMatch(manuscript, /写作规则|作品信息/);
  assert.match(manuscript, /data-action="review-toggle"/);
  assert.match(manuscript, /data-value="assistant" aria-expanded="false" aria-controls="assistant-region"/);
  assert.ok(manuscript.includes('title="AI 助手仍处于实验阶段，行为可能变化"'));
  assert.ok(manuscript.includes('<span>AI 助手</span><span class="badge ">实验性</span></button>'));
  assert.doesNotMatch(manuscript, /specialist-tools|tool-launcher/);
});

test('空作品有且只有一个主操作，且读取不改作品', () => {
  const book = { title: '<新作>', chapters: [], entries: [], relations: [], threads: [] };
  const html = projectPage(book);
  assert.match(html, /先在「编辑作品」里填写简介/u);
  assert.doesNotMatch(html, /class="page-head"|class="page-title"|id="preparation-heading"/);
  assert.doesNotMatch(html, /&lt;新作&gt;|暂无题材/);
  assert.equal((html.match(/class="button primary/g) ?? []).length, 1);
  assert.equal(book.rules, undefined);
});
