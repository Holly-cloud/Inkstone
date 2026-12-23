import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { noticeBar, buttonGroup } from '../src/shared/ui/dom.js';
import { textField, textAreaField, selectField, formGroup, foldSection, radioCards, syncFieldInput, inlineEditor } from '../src/shared/ui/fields.js';
import { entryCards, readingCard, readingHeader, readingProse, sourceTag } from '../src/shared/ui/cards.js';
import { infoRail, infoRailLayout, syncInfoRails } from '../src/shared/ui/info-rail.js';
import { pixelReader, syncPixelReaders } from '../src/shared/ui/pixel-reader.js';
import { assetFor } from '../src/workspace/assets.mjs';

test('共享字段块：标签关联、必填/可选标记、计数、辅助说明与缺项提示', () => {
  const html = textField({ id: 'demo-genre', name: 'genre', label: '题材', value: '奇幻', maxlength: 60, required: true, counter: true, hint: '一句话概括。', error: '请填写题材。', placeholder: '例如：奇幻' });
  assert.match(html, /^<div class="ui-field">/);
  assert.match(html, /<label class="ui-field-label" for="demo-genre">题材 <span class="ui-field-req">必填<\/span><\/label>/);
  assert.match(html, /<span class="ui-field-counter" id="demo-genre-count" data-counter-for="demo-genre">2\/60<\/span>/);
  assert.match(html, /<input class="ui-input" type="text" id="demo-genre" name="genre" value="奇幻" maxlength="60" placeholder="例如：奇幻" aria-required="true" aria-describedby="demo-genre-hint demo-genre-error demo-genre-count">/);
  assert.match(html, /<p class="ui-field-hint" id="demo-genre-hint">一句话概括。<\/p>/);
  assert.match(html, /<p class="ui-field-error" id="demo-genre-error" hidden>请填写题材。<\/p>/);
  const textarea = textAreaField({ id: 'demo-note', label: '说明', value: 'a<b', rows: 4, maxlength: 1200, optional: true, counter: true, invalid: true, error: '内容过长' });
  assert.match(textarea, /<span class="ui-field-opt">可选<\/span>/);
  assert.match(textarea, /<textarea class="ui-textarea" id="demo-note" rows="4" maxlength="1200" aria-invalid="true" aria-describedby="demo-note-error demo-note-count">a&lt;b<\/textarea>/);
  assert.match(textarea, /<p class="ui-field-error" id="demo-note-error">内容过长<\/p>/);
  const select = selectField({ id: 'demo-select', name: 'mode', label: '方式', items: [['a', '方式 A'], ['b', '方式 B']], value: 'b' });
  assert.match(select, /<select class="ui-select" id="demo-select" name="mode"><option value="a">方式 A<\/option><option value="b" selected>方式 B<\/option><\/select>/);
});

test('共享卡片单选：标题、说明、图标、选中/禁用与属性透传', () => {
  const html = radioCards({
    id: 'mode', name: 'mode', value: 'b', disabled: true, ariaLabel: '填写分工',
    items: [['a', '甲', '说明甲', '✎'], ['b', '乙<', '说明乙'], ['c', '丙']],
    attrs: 'data-demo',
  });
  assert.match(html, /^<div class="ui-card-field" data-demo>/);
  assert.match(html, /<div class="ui-card-radios" role="radiogroup" aria-label="填写分工">/);
  assert.match(html, /<input type="radio" name="mode" value="a" disabled><span class="ui-card-radio-icon" aria-hidden="true">✎<\/span><span class="ui-card-radio-body"><span class="ui-card-radio-title">甲<\/span><span class="ui-card-radio-desc">说明甲<\/span><\/span>/);
  assert.match(html, /<input type="radio" name="mode" value="b" checked disabled><span class="ui-card-radio-body"><span class="ui-card-radio-title">乙&lt;<\/span><span class="ui-card-radio-desc">说明乙<\/span><\/span>/);
  assert.match(html, /<span class="ui-card-radio-title">丙<\/span><\/span><span class="ui-card-radio-mark"/);
  const legend = radioCards({ id: 'g', name: 'g', legend: '选一个', value: 'x', items: [['x', '甲']], hint: '随时可改' });
  assert.match(legend, /<span class="ui-field-label" id="g-label">选一个<\/span>/);
  assert.match(legend, /aria-labelledby="g-label"/);
  assert.match(legend, /<p class="ui-field-hint">随时可改<\/p>/);
});

test('共享分组与即时反馈：分组标题、字数计数与缺项标记随输入更新', () => {
  const group = formGroup({ id: 'g1', title: '核心设定', note: '必填', body: '<div></div>' });
  assert.match(group, /<section class="ui-form-group" aria-labelledby="g1-title">/);
  assert.match(group, /<h3 class="ui-form-group-title" id="g1-title">核心设定<\/h3><span class="ui-form-group-note">必填<\/span>/);
  const counter = { textContent: '2/60' };
  const error = { hidden: false };
  const attrs = { 'aria-invalid': 'true' };
  const input = {
    id: 'demo-genre', value: '奇幻', maxLength: 60,
    getAttribute: (name) => attrs[name] ?? null,
    removeAttribute: (name) => { delete attrs[name]; },
    closest: () => ({ querySelector: (selector) => selector === '[data-counter-for="demo-genre"]' ? counter : selector === '.ui-field-error' ? error : null }),
  };
  assert.equal(syncFieldInput(input), true);
  assert.equal(counter.textContent, '2/60');
  assert.equal(error.hidden, true);
  assert.equal('aria-invalid' in attrs, false);
  input.value = ''; attrs['aria-invalid'] = 'true'; error.hidden = false;
  assert.equal(syncFieldInput(input), true);
  assert.equal(counter.textContent, '0/60');
  assert.equal(error.hidden, false, '空值不移除缺项标记');
  assert.equal(syncFieldInput({ id: 'x', closest: () => null }), false);
});

test('共享提示条与按钮组：语气、角色、附加属性与转义', () => {
  const warn = noticeBar('<ul><li>提示</li></ul>', { tone: 'warn', title: '落点预览提示', attrs: 'data-demo' });
  assert.equal(warn, '<div class="ui-notice" data-tone="warn" role="status" data-demo><strong>落点预览提示</strong><ul><li>提示</li></ul></div>');
  const plain = noticeBar('发送范围', { tone: 'info', role: '' });
  assert.equal(plain, '<div class="ui-notice" data-tone="info">发送范围</div>');
  const group = buttonGroup(['<button>甲</button>', '<button>乙</button>'], { align: 'end', label: '操作' });
  assert.equal(group, '<div class="ui-button-group" data-align="end" role="group" aria-label="操作"><button>甲</button><button>乙</button></div>');
});

test('像素小人加载动画：16 帧内联 SVG、捧书双手、翻页页片、相位对齐与减少动效', () => {
  const html = pixelReader({ size: 48 });
  assert.match(html, /^<span class="pixel-reader" data-size="48" aria-hidden="true">/);
  assert.doesNotMatch(html, / style="/, 'CSP 禁止内联 style 属性，相位改由 CSSOM 设置');
  assert.match(html, /<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">/);
  assert.equal((html.match(/class="pr-frame"/g) ?? []).length, 16);
  assert.equal((html.match(/data-i="/g) ?? []).length, 16);
  assert.match(html, /class="pr-star"/);
  for (const cls of ['pr-ink', 'pr-hair', 'pr-skin', 'pr-cheek', 'pr-eye', 'pr-accent', 'pr-book', 'pr-spine', 'pr-page', 'pr-flip', 'pr-line', 'pr-sparkle']) assert.match(html, new RegExp('class="' + cls + '"'));
  assert.doesNotMatch(html, /NaN|undefined/);
  const frames = html.match(/<g class="pr-frame"[^>]*>[\s\S]*?<\/g>/g) ?? [];
  assert.equal(frames.length, 16);
  for (const frame of frames) {
    for (const cls of ['pr-book', 'pr-spine', 'pr-page', 'pr-skin', 'pr-accent']) assert.match(frame, new RegExp('class="' + cls + '"'), '每帧都有书封、书脊、书页、衣服与手部肤色');
  }
  assert.equal(frames.filter((frame) => /class="pr-flip"/.test(frame)).length, 5, '翻页动作占 5 帧（掀起、越脊、落页）');
  const small = pixelReader({ size: 24, className: 'task-reader' });
  assert.match(small, /class="pixel-reader task-reader" data-size="24"/);
  assert.match(small, /<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">/);
  assert.equal((small.match(/class="pr-frame"/g) ?? []).length, 16);
  const props = {};
  syncPixelReaders({ querySelectorAll: () => [{ style: { setProperty: (name, value) => { props[name] = value; } } }] });
  assert.match(props['--pr-phase'], /^-\d+ms$/);
  assert.match(props['--pr-star-phase'], /^-\d+ms$/);
  syncPixelReaders(null);
  const css = readFileSync(new URL('../src/workspace/ui/patterns/pixel-reader.css', import.meta.url), 'utf8');
  assert.match(css, /shape-rendering: crispEdges/);
  assert.match(css, /image-rendering: pixelated/);
  assert.match(css, /steps\(1, end\)/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.ok(assetFor('/workspace/ui/patterns/pixel-reader.css'), '样式已登记到资源清单');
  assert.ok(assetFor('/shared/ui/pixel-reader.js'), '共享脚本由资源入口按 /shared/ui/ 提供');
});


test('共享问答式字段与选填折叠：编号问题、必填标记、隐藏标签与原生 details', () => {
  const question = textField({ id: 'q-genre', name: 'newGenre', label: '新题材', value: '奇幻', maxlength: 60, required: true, counter: true, question: '这是一个什么样的故事？', number: '01', error: '请填写新题材。' });
  assert.match(question, /^<div class="ui-field ui-question-field">/);
  assert.match(question, /<div class="ui-field-head"><label class="ui-field-label ui-q-label" for="q-genre"><span class="ui-q-no">01<\/span><span class="ui-q-title">这是一个什么样的故事？<\/span><span class="ui-q-name">新题材 <span class="ui-field-req">必填<\/span><\/span><\/label><span class="ui-field-counter" id="q-genre-count" data-counter-for="q-genre">2\/60<\/span><\/div>/);
  assert.match(question, /<input class="ui-input" type="text" id="q-genre" name="newGenre" value="奇幻" maxlength="60" aria-required="true" aria-describedby="q-genre-error q-genre-count">/);
  const hidden = textAreaField({ id: 'card-edit', label: '新书的主线与结局', value: '正文', maxlength: 2400, required: true, counter: true, hideLabel: true, error: '请填写。' });
  assert.match(hidden, /^<div class="ui-field ui-hidden-label-field">/);
  assert.match(hidden, /<label class="ui-field-label sr-only" for="card-edit">新书的主线与结局 <span class="ui-field-req">必填<\/span><\/label>/);
  const fold = foldSection({ title: '核心创意', hint: '选填 · 600 字以内', body: '<div>字段</div>', attrs: 'data-demo' });
  assert.match(fold, /^<details class="ui-opt-fold" data-demo><summary><span class="ui-opt-plus" aria-hidden="true">＋<\/span><span class="ui-opt-title">核心创意<\/span><span class="ui-opt-hint">选填 · 600 字以内<\/span><\/summary><div class="ui-opt-body"><div>字段<\/div><\/div><\/details>$/);
  const open = foldSection({ title: '改写方式', body: 'x', open: true, className: 'ui-opt-wide' });
  assert.match(open, /^<details class="ui-opt-fold ui-opt-wide" open>/);
});

test('共享模式入口卡与阅读检查卡：编号入口、来源标签、正文分段与动作透传', () => {
  const entries = entryCards({
    action: 'pick-mode', ariaLabel: '填写方式', disabled: true, attrs: 'data-demo',
    items: [
      { value: 'self', number: '01', need: '填 5–7 项', icon: '✎', title: '我自己来写', desc: '说明<', go: '开始填写' },
      { value: 'ai', number: '03', need: '不用填写', icon: '✦', title: '全部交给 AI', desc: '直接构思', go: '直接构思' },
    ],
  });
  assert.match(entries, /^<div class="ui-entry-cards" role="group" aria-label="填写方式" data-demo>/);
  assert.equal((entries.match(/class="ui-entry-card"/g) ?? []).length, 2);
  assert.match(entries, /<button type="button" class="ui-entry-card" data-action="pick-mode" data-value="self" disabled><span class="ui-entry-top"><span class="ui-entry-num">01<\/span><span class="ui-entry-need">填 5–7 项<\/span><\/span><span class="ui-entry-icon" aria-hidden="true">✎<\/span><strong class="ui-entry-title">我自己来写<\/strong><span class="ui-entry-desc">说明&lt;<\/span><span class="ui-entry-go"><span>开始填写<\/span><span aria-hidden="true">→<\/span><\/span><\/button>/);
  const header = readingHeader({ kicker: '新书设定 · 检查', title: '逐项检查', subtitle: '说明', aside: '<span>徽标</span>' });
  assert.match(header, /^<header class="ui-reading-head"><div class="ui-reading-head-main"><p class="ui-reading-kicker">新书设定 · 检查<\/p><h2 class="ui-reading-title">逐项检查<\/h2><p class="ui-reading-sub">说明<\/p><\/div><div class="ui-reading-head-aside"><span>徽标<\/span><\/div><\/header>$/);
  assert.equal(sourceTag('AI 补全', 'ai'), '<span class="ui-source-tag" data-tone="ai">AI 补全</span>');
  const card = readingCard({ index: '03', title: '新书的主线与结局', tag: 'AI 补全', tagTone: 'ai', action: '<button>修改</button>', body: '<p>正文</p>', className: 'ui-mapping-card', attrs: 'data-field="premise"' });
  assert.match(card, /^<article class="prep-card ui-reading-card ui-mapping-card" data-field="premise"><div class="ui-reading-card-head"><span class="ui-reading-no">03<\/span><h3 class="ui-reading-card-title">新书的主线与结局<\/h3><span class="ui-source-tag" data-tone="ai">AI 补全<\/span><div class="ui-reading-card-action"><button>修改<\/button><\/div><\/div><div class="ui-reading-card-body"><p>正文<\/p><\/div><\/article>$/);
  assert.match(readingProse('第一段\n\n第二段'), /^<div class="ui-read-prose"><p>第一段<\/p><p>第二段<\/p><\/div>$/);
  const longProse = readingProse('甲'.repeat(160) + '。' + '乙'.repeat(160) + '。');
  assert.ok((longProse.match(/<p>/g) ?? []).length >= 2, '长段落按句自动分段，避免一大块密集文字');
  assert.match(readingProse('短句', { lead: true }), /^<p class="ui-read-lead">短句<\/p>$/);
  assert.match(readingProse('   ', { empty: '尚未填写' }), /^<p class="ui-read-empty">尚未填写<\/p>$/);
  assert.match(readingProse('<危险>'), /&lt;危险&gt;/);
});

test('共享阅读检查卡：常驻修改入口、原地编辑标签与样式（已移除笔形改写模式）', () => {
  assert.ok(assetFor('/workspace/ui/patterns/reading-cards.css'), '阅读卡样式已登记到资源清单');
  assert.match(readFileSync(new URL('../src/workspace/styles.css', import.meta.url), 'utf8'), /@import url\("\.\/ui\/patterns\/reading-cards\.css"\);/);
  const css = readFileSync(new URL('../src/workspace/ui/patterns/reading-cards.css', import.meta.url), 'utf8');
  for (const selector of ['.ui-entry-cards', '.ui-reading-card', '.ui-card-edit-btn', '.ui-editing-tag', '.ui-card-edit-label-row', '.ui-card-edit-foot']) assert.ok(css.includes(selector), '缺少样式：' + selector);
  for (const removed of ['.ui-pen-button', '.ui-rewrite-bar', 'data-migration-rewrite', '.ui-rewrite-tip']) assert.equal(css.includes(removed), false, '不应再保留笔形改写样式：' + removed);
  assert.match(css, /@media \(max-width: 900px\)/);
  assert.match(css, /\.ui-reading-card-head, \.ui-reading-card-body \{[^}]*max-width: 660px/, '阅读内栏限制在约 35–42 字/行');
  assert.match(css, /\.ui-read-prose p \{[^}]*font-size: 16\.5px; line-height: 1\.9/, '正文约 16px、行高约 1.9');
});

test('共享信息侧栏：布局容器、导航语义、目录项当前态、摘要与样式登记', () => {
  const rail = infoRail({
    ariaLabel: '新书设定目录与摘要', heading: '本页目录', toggleLabel: '本页目录', className: 'ui-settings-rail',
    items: [
      { target: 'sec-1', number: '01', title: '新题材', source: { label: '你写的', tone: 'user' }, current: true },
      { target: 'sec-2', number: '02', title: '主线<', source: { label: 'AI 补全', tone: 'ai' }, state: { label: '修改中', tone: 'accent' } },
      { target: 'sec-3', number: '03', title: '未填', state: { label: '未填写', tone: 'warn' } },
    ],
    summary: [{ label: '已填', value: '2/5', tone: 'ok' }, { label: 'AI 补全', value: '1', tone: 'ai' }],
    note: { label: 'AI 正在生成，暂时锁定修改', tone: 'accent' },
  });
  assert.match(rail, /^<aside class="ui-info-rail ui-settings-rail" data-info-rail aria-label="新书设定目录与摘要">/);
  assert.match(rail, /<details class="ui-info-rail-fold" data-info-rail-fold open>/);
  assert.match(rail, /<summary class="ui-info-rail-toggle"><span class="ui-info-rail-toggle-label">本页目录<\/span><span class="ui-info-rail-toggle-current" data-info-rail-current>01 新题材<\/span><\/summary>/);
  assert.match(rail, /<nav class="ui-info-rail-nav" aria-label="本页目录"><ol class="ui-info-rail-list">/);
  assert.match(rail, /<a class="ui-info-rail-item" href="#sec-1" data-info-rail-link="sec-1" aria-current="location"><span class="ui-info-rail-no">01<\/span>/);
  assert.match(rail, /<a class="ui-info-rail-item" href="#sec-2" data-info-rail-link="sec-2"><span class="ui-info-rail-no">02<\/span><span class="ui-info-rail-text"><span class="ui-info-rail-title">主线&lt;<\/span><span class="ui-info-rail-meta"><span class="ui-info-rail-tag" data-kind="source" data-rail-tone="ai">AI 补全<\/span><span class="ui-info-rail-tag" data-kind="state" data-rail-tone="accent">修改中<\/span>/);
  assert.match(rail, /data-kind="state" data-rail-tone="warn">未填写/);
  assert.match(rail, /<dl class="ui-info-rail-facts"><div class="ui-info-rail-fact" data-rail-tone="ok"><dt>已填<\/dt><dd>2\/5<\/dd><\/div>/);
  assert.match(rail, /<p class="ui-info-rail-note" data-rail-tone="accent" role="status">AI 正在生成，暂时锁定修改<\/p>/);
  assert.equal((rail.match(/aria-current="location"/g) ?? []).length, 1, '仅当前节标记 aria-current');
  assert.doesNotMatch(rail, / style="/, 'CSP 禁止内联 style 属性');
  const plain = infoRail({ items: [{ id: 'a', title: '甲' }] });
  assert.match(plain, /aria-label="本页目录与摘要"/);
  assert.match(plain, /href="#a" data-info-rail-link="a"/);
  assert.doesNotMatch(plain, /ui-info-rail-overview/, '无摘要与状态时不渲染概览块');
  const layout = infoRailLayout({ rail: '<aside></aside>', main: '<div>正文</div>', className: 'ui-settings-reading-layout' });
  assert.equal(layout, '<div class="ui-info-rail-layout ui-settings-reading-layout" data-info-rail-layout><aside></aside><div class="ui-info-rail-main"><div>正文</div></div></div>');
  assert.equal(syncInfoRails(null), 0);
  const css = readFileSync(new URL('../src/workspace/ui/patterns/info-rail.css', import.meta.url), 'utf8');
  for (const selector of ['.ui-info-rail-layout', '.ui-info-rail-item[aria-current="location"]', '.ui-info-rail-toggle', '.ui-info-rail-facts']) assert.ok(css.includes(selector), '缺少样式：' + selector);
  assert.match(css, /position: sticky/);
  assert.match(css, /@media \(max-width: 1159px\)/);
  assert.match(css, /:focus-visible/);
  assert.ok(assetFor('/workspace/ui/patterns/info-rail.css'), '侧栏样式已登记到资源清单');
  assert.match(readFileSync(new URL('../src/workspace/styles.css', import.meta.url), 'utf8'), /@import url\("\.\/ui\/patterns\/info-rail\.css"\);/);
});

test('共享信息侧栏：顶部常驻入口、侧栏元信息与底部常驻操作区插槽', () => {
  const rail = infoRail({
    ariaLabel: '页面目录与操作', heading: '本页目录',
    items: [{ target: 'sec-1', number: '01', title: '第一节', current: true }],
    summary: [{ label: '已填', value: '1/1' }],
    lead: '<button data-lead>页面入口</button>',
    meta: '<details><summary>用量与范围</summary><p>说明</p></details>',
    actions: '<button data-primary>下一步：准备与写作</button>',
    actionsLabel: '页面操作',
  });
  assert.match(rail, /<div class="ui-info-rail-top" data-info-rail-top><button data-lead>页面入口<\/button><\/div>/);
  assert.match(rail, /<div class="ui-info-rail-meta" data-info-rail-meta><details><summary>用量与范围<\/summary>/);
  assert.match(rail, /<\/details><div class="ui-info-rail-actions" data-info-rail-actions role="group" aria-label="页面操作"><button data-primary>下一步：准备与写作<\/button><\/div><\/aside>$/);
  const plain = infoRail({ items: [{ id: 'a', title: '甲' }] });
  assert.doesNotMatch(plain, /ui-info-rail-top|ui-info-rail-meta|ui-info-rail-actions/, '未传插槽时不渲染空容器');
  const css = readFileSync(new URL('../src/workspace/ui/patterns/info-rail.css', import.meta.url), 'utf8');
  for (const selector of ['.ui-info-rail-top', '.ui-info-rail-actions', '.ui-info-rail-meta']) assert.ok(css.includes(selector), '缺少样式：' + selector);
  assert.match(css, /\.ui-info-rail-fold \{[^}]*overflow: auto/, '桌面目录区内部滚动，常驻操作区不随内容滚走');
  assert.match(css, /\.ui-info-rail-actions \{[^}]*flex: none/, '操作区固定不收缩');
  assert.match(css, /@media \(max-width: 1159px\)[\s\S]*\.ui-info-rail \{[^}]*position: sticky/, '窄屏侧栏形成常驻操作条');
});

test('共享原地编辑与批注渲染：纯文本转义、阅读排版一致与批注高亮回调', () => {
  const editor = inlineEditor({ id: 'field-a', name: 'fieldA', label: '主线', value: '第一段\n<b>第二段</b>', maxlength: 2400, required: true, className: 'ui-read-prose' });
  assert.match(editor, /^<div class="ui-inline-editor ui-read-prose" id="field-a" data-name="fieldA" contenteditable="true" role="textbox" aria-multiline="true" aria-label="主线" aria-required="true" data-limit="2400" spellcheck="false" data-migration-inline-editor>第一段\n&lt;b&gt;第二段&lt;\/b&gt;<\/div>$/);
  const highlighted = readingProse('第一段含批注文字。\n第二段。', { renderText: (text) => text.replace('批注', '<mark>批注</mark>') });
  assert.match(highlighted, /<div class="ui-read-prose"><p>第一段含<mark>批注<\/mark>文字。<\/p><p>第二段。<\/p><\/div>/);
  const css = readFileSync(new URL('../src/workspace/ui/patterns/reading-cards.css', import.meta.url), 'utf8');
  for (const selector of ['.ui-inline-editor.ui-read-prose', '.ui-annotation-mark', '.ui-card-annotations', '.ui-annotation-composer', '.ui-annotation-bar']) assert.ok(css.includes(selector), '缺少样式：' + selector);
});
