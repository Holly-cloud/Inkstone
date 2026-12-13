import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editProject } from '../src/project/project-view.js';

test('计划写作的主线标签、提示和必填报错一致', () => {
  let form, submit;
  const ui = { allowFormal: true, showDialog(_, markup, save) { form = markup; submit = save; }, addProject: () => assert.fail('空主线不能创建作品') };
  editProject(null, ui);
  assert.match(form, /故事主线与结局<textarea name="premise"[^>]*aria-describedby="premise-example"><\/textarea>/u);
  assert.match(form, /id="premise-example">两三句话就够.*例如：实习记者林岚/u);
  const values = new URLSearchParams({ title: '潮门', genre: '悬疑', intro: '', guide: '', mode: 'formal60', defaultGoal: '2500', callLimit: '30', formalConsent: 'on', premise: ' ' });
  assert.throws(() => submit(values), { message: '请填写故事主线与结局。' });
  editProject({ title: '潮门', premise: '寻找真相' }, ui);
  assert.match(form, /故事主线与结局<textarea name="premise"[^>]*>\s*寻找真相<\/textarea>/u);
});
