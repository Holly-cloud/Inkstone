import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editProject, genreOptions, premiseOptions, modeHint, projectPage, formalCallHint } from '../src/project/project-view.js';
import { formalProject } from '../src/project/formal-production.js';

test('创建作品：题材候选、建项方式按钮、主线新标题与参考候选、无勾选项', () => {
  let form, submit, created;
  const ui = { allowFormal: true, allowTrial: false, showDialog(_, markup, save) { form = markup; submit = save; }, addProject: (book) => { created = book; return '作品已创建'; } };
  editProject(null, ui);
  assert.match(form, /<span>自由写作<\/span>/u);
  assert.doesNotMatch(form, /自由写作（章节自己加）/u);
  assert.doesNotMatch(form, /<select[^>]*name="mode"/u);
  assert.match(form, /name="mode" value="manual" checked>.*name="mode" value="formal20".*name="mode" value="formal60".*name="mode" value="formal80"/u);
  assert.match(form, /<span>计划写作 · 20 章<\/span>/u);
  assert.equal(formalCallHint('formal20', 30), '20 章大约需要 9 次准备，当前上限 30 次。');
  assert.equal(formalCallHint('formal20', 0), '20 章大约需要 9 次准备。');
  assert.match(form, /data-genre-options hidden/u);
  for (const genre of genreOptions) assert.ok(form.includes('data-genre-option="' + genre + '"'), genre);
  assert.match(form, /这是个什么故事？<textarea name="premise"[^>]*aria-describedby="premise-example"><\/textarea>/u);
  assert.match(form, /id="premise-example"><p>两三句话就够/u);
  assert.match(form, /data-premise-option="[^"]*林岚/u);
  assert.doesNotMatch(form, /formalConsent|我确认素材范围/u);
  assert.ok(premiseOptions.length >= 2 && premiseOptions.length <= 3);
  assert.equal(new Set(genreOptions).size, genreOptions.length);
  const values = new URLSearchParams({ title: '潮门', genre: '悬疑', intro: '', guide: '', mode: 'formal60', defaultGoal: '2500', callLimit: '30', premise: ' ' });
  assert.throws(() => submit(values), { message: '请填写这是个什么故事？' });
  values.set('premise', '寻找真相');
  submit(values);
  assert.equal(created.premise, '寻找真相');
  assert.equal(created.production.mode, 'formal60');
  assert.equal(modeHint('manual'), '直接建一本空书，章节随时加，AI 帮你写正文。');
});

test('写作准备左栏按操作顺序命名，正式档放行前不把伏笔与章纲算作缺失', () => {
  const formal = formalProject({ title: '潮门', intro: '简介', premise: '主线', guide: '指导', genre: '悬疑' }, 'formal60');
  formal.entries.push({ id: 'e1', group: '人物', name: '许灯', description: '抄写员' });
  const formalUi = { prep: { note: '没开始', todo: true, html: '<p>进度</p>' }, results: { note: '还没有内容', todo: true, html: '<p>产出</p>' } };
  const rail = projectPage(formal, { formal: formalUi, group: 'library' });
  assert.match(rail, /data-value="basics"[^>]*>.*作品与规则.*data-value="library"[^>]*>.*故事资料.*data-value="prep"[^>]*>.*筹备进度.*data-value="results"[^>]*>.*产出与发布/su);
  assert.match(rail, /1 条设定 · 0 条关系。伏笔与章纲筹备放行后生成。/u);
  assert.match(rail, /<dt>伏笔<\/dt><dd>筹备放行后生成<\/dd>/u);
  assert.match(rail, /<dt>剧情大纲<\/dt><dd>筹备放行后生成<\/dd>/u);
  assert.doesNotMatch(rail, /还缺/u);
  assert.match(rail, /<span class="rail-name"><span class="rail-dot" data-todo="false"><\/span>故事资料<\/span><span class="rail-note">齐了<\/span>/u);
  const emptyFormal = formalProject({ title: '空档', intro: '简介', premise: '主线', guide: '指导', genre: '悬疑' }, 'formal60');
  const emptyRail = projectPage(emptyFormal, { formal: formalUi, group: 'library' });
  assert.match(emptyRail, /还缺故事设定。/u);
  assert.doesNotMatch(emptyRail, /<p class="prep-summary">[^<]*还缺[^<]*(伏笔|章纲)/u);
  const free = { id: 'f1', title: '自由', intro: '简介', premise: '主线', guide: '指导', chapters: [], entries: [], relations: [], threads: [], production: null };
  assert.match(projectPage(free, { formal: null, group: 'library' }), /还缺故事设定、伏笔、章纲。/u);
});

test('编辑作品沿用新的主线标题', () => {
  let form;
  editProject({ title: '潮门', premise: '寻找真相' }, { showDialog(_, markup) { form = markup; }, addProject: () => assert.fail() });
  assert.match(form, /这是个什么故事？<textarea name="premise"[^>]*>\s*寻找真相<\/textarea>/u);
});
