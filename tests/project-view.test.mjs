import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editProject, genreOptions, premiseOptions, modeHint } from '../src/project/project-view.js';

test('创建作品：题材候选、建项方式按钮、主线新标题与参考候选、无勾选项', () => {
  let form, submit, created;
  const ui = { allowFormal: true, allowTrial: false, showDialog(_, markup, save) { form = markup; submit = save; }, addProject: (book) => { created = book; return '作品已创建'; } };
  editProject(null, ui);
  assert.match(form, /<span>自由写作<\/span>/u);
  assert.doesNotMatch(form, /自由写作（章节自己加）/u);
  assert.doesNotMatch(form, /<select[^>]*name="mode"/u);
  assert.match(form, /name="mode" value="manual" checked>.*name="mode" value="formal60".*name="mode" value="formal80"/u);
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

test('编辑作品沿用新的主线标题', () => {
  let form;
  editProject({ title: '潮门', premise: '寻找真相' }, { showDialog(_, markup) { form = markup; }, addProject: () => assert.fail() });
  assert.match(form, /这是个什么故事？<textarea name="premise"[^>]*>\s*寻找真相<\/textarea>/u);
});
