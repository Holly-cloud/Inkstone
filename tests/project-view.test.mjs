import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editProject, genreOptions, premiseOptions, projectPage } from '../src/project/project-view.js';
import { formalProject } from '../src/project/formal-production.js';

test('开书：布局结构、预设、文案裁剪与默认值', () => {
  let form, submit, created, footArg;
  const ui = { allowFormal: true, allowTrial: false, showDialog(_, markup, save, __, foot) { form = markup; submit = save; footArg = foot; }, addProject: (book) => { created = book; return '作品已创建'; } };
  editProject(null, ui);
  assert.equal(footArg, '<span hidden></span>', '创建分支才使用固定页脚错误占位');
  assert.match(form, /<span>自由写作<\/span>/u);
  assert.doesNotMatch(form, /自由写作（章节自己加）/u);
  assert.doesNotMatch(form, /<select[^>]*name="mode"/u);
  // 默认回到正式规格默认档（60 章），自由写作改为特殊规格分区且不默认选中
  assert.match(form, /<div class="mode-list">.*name="mode" value="formal20">.*name="mode" value="formal60" checked>.*name="mode" value="formal80">.*<\/div>/su);
  assert.match(form, /<div class="mode-special"><span class="mode-special-title">特殊规格<\/span><label class="mode-option mode-option-special"><input type="radio" name="mode" value="manual"><span>自由写作<\/span><\/label><span class="mode-special-hint">不走准备批次，章节自己加<\/span><\/div>/u);
  assert.doesNotMatch(form, /value="manual" checked/u);
  assert.match(form, /<span>计划写作 · 20 章<\/span>/u);
  assert.match(form, /data-genre-options hidden/u);
  for (const genre of genreOptions) assert.ok(form.includes('data-genre-option="' + genre + '"'), genre);
  assert.equal(new Set(genreOptions).size, genreOptions.length);
  assert.ok(premiseOptions.length >= 2 && premiseOptions.length <= 3);

  // 创建窗口：居中双栏结构，右栏直接显示全书创作指导；旧更多设置、内简介、目标字数与长说明全部移除
  assert.match(form, /class="create-grid"><div class="create-main">/u);
  assert.match(form, /<aside class="create-ext"[^>]*data-formal hidden><h3 class="ext-title" id="ext-title">扩展项<\/h3><label class="ext-field">全书写作指导<textarea name="guide" rows="6"><\/textarea><\/label><\/aside>/u);
  assert.match(form, /这是个什么故事？<textarea name="premise"[^>]*aria-describedby="premise-preset-hint"><\/textarea>/u);
  assert.match(form, /id="premise-preset-title">推荐预设<\/span><span class="preset-hint" id="premise-preset-hint">点一句填入，可修改<\/span>/u);
  assert.match(form, /<button type="button" class="premise-preset" data-premise-option="[^"]*林岚[^"]*"><span class="sr-only">推荐预设：<\/span><span class="preset-text">/u);
  assert.equal((form.match(/class="premise-preset"/gu) ?? []).length, premiseOptions.length);
  assert.doesNotMatch(form, /<details|<summary|更多设置|内容简介|默认目标字数|调用上限|data-mode-hint|data-call-hint|data-goal|premise-example|两三句话就够|直接建一本空书|自动放行|不会发正文|目标字数和调用上限/u);
  assert.doesNotMatch(form, /formalConsent|我确认素材范围/u);

  // 自由写作：只写书名/题材/模式，隐藏的章节与指导草稿不提交
  let values = new URLSearchParams({ title: '自由书', genre: '都市', mode: 'manual', intro: '不该写入', guide: '不该写入', premise: '不该写入' });
  assert.equal(submit(values), '作品已创建');
  assert.equal(created.title, '自由书');
  assert.equal(created.genre, '都市');
  assert.equal(created.intro, '');
  assert.equal(created.guide, '');
  assert.equal(Object.hasOwn(created, 'premise'), false);
  assert.equal(created.production, undefined);

  // 计划写作：无视旧目标字数/调用上限输入，使用 formalProject 默认值；只采集摆放出来的指导
  for (const [mode, limit] of [['formal20', 30], ['formal60', 90], ['formal80', 84]]) {
    values = new URLSearchParams({ title: '潮门', genre: '悬疑', mode, intro: '不该写入', guide: ' 第三人称限知 ', premise: ' 寻找真相 ', defaultGoal: '2600', callLimit: '3' });
    assert.equal(submit(values), '作品已创建');
    assert.equal(created.title, '潮门');
    assert.equal(created.genre, '悬疑');
    assert.equal(created.premise, '寻找真相');
    assert.equal(created.intro, '');
    assert.equal(created.guide, '第三人称限知');
    assert.equal(created.production.mode, mode);
    assert.equal(created.production.defaultGoal, 2500);
    assert.equal(created.production.callLimit, limit);
    assert.equal(created.chapters[0].goal, 2500);
  }

  // 校验规则保持：书名必填；计划写作题材与主线必填
  assert.throws(() => submit(new URLSearchParams({ title: ' ', genre: '', mode: 'manual' })), { message: '请填写书名。' });
  assert.throws(() => submit(new URLSearchParams({ title: '书', genre: ' ', mode: 'formal60', premise: '主线' })), { message: '请填写题材。' });
  assert.throws(() => submit(new URLSearchParams({ title: '书', genre: '悬疑', mode: 'formal60', premise: ' ' })), { message: '请填写这是个什么故事？' });
});

test('开书：无正式档时只给基础字段，不渲染主线与右栏', () => {
  let form, submit, created, footArg;
  const ui = { allowFormal: false, allowTrial: false, showDialog(_, markup, save, __, foot) { form = markup; submit = save; footArg = foot; }, addProject: (book) => { created = book; return '作品已创建'; } };
  editProject(null, ui);
  assert.equal(footArg, '<span hidden></span>');
  assert.doesNotMatch(form, /create-ext|name="premise"|name="guide"|name="mode"/u);
  submit(new URLSearchParams({ title: '空书', genre: '', mode: 'manual', guide: '不该写入' }));
  assert.equal(created.title, '空书');
  assert.equal(created.intro, '');
  assert.equal(created.guide, '');
});

test('写作准备左栏按分组与状态命名，正式档定稿前不把伏笔与每章写作安排算作缺失', () => {
  const formal = formalProject({ title: '潮门', intro: '简介', premise: '主线', guide: '指导', genre: '悬疑' }, 'formal60');
  formal.entries.push({ id: 'e1', group: '人物', name: '许灯', description: '抄写员' });
  const formalUi = { prep: { note: '没开始', todo: true, html: '<p>进度</p>' }, results: { note: '还没有内容', todo: true, html: '<p>产出</p>' } };
  const rail = projectPage(formal, { formal: formalUi, group: 'library' });
  assert.match(rail, /rail-group-label">作品资料<\/p>.*data-value="basics".*作品信息.*data-value="library".*故事资料.*rail-group-label">生成与结果<\/p>.*data-value="prep".*准备进度.*data-value="results".*生成结果/su);
  assert.match(rail, /1 条设定 · 0 条人物关系。伏笔与每章写作安排在准备完成后生成。/u);
  assert.match(rail, /prep-resource-title">伏笔<\/h2><p class="prep-resource-sub">准备完成后生成/u);
  assert.match(rail, /prep-resource-title">每章写作安排<\/h2><p class="prep-resource-sub">准备完成后生成/u);
  assert.doesNotMatch(rail, /还缺/u);
  assert.match(rail, /data-value="library"[^>]*aria-current="true">.*故事资料.*rail-badge" data-tone="ok">已齐全.*rail-detail" title="1 条设定 · 0 条人物关系">1 条设定 · 0 条人物关系/us);
  const emptyFormal = formalProject({ title: '空档', intro: '简介', premise: '主线', guide: '指导', genre: '悬疑' }, 'formal60');
  const emptyRail = projectPage(emptyFormal, { formal: formalUi, group: 'library' });
  assert.match(emptyRail, /还缺故事设定。/u);
  assert.doesNotMatch(emptyRail, /还缺[^<]*(伏笔|每章写作安排)/u);
  const free = { id: 'f1', title: '自由', intro: '简介', premise: '主线', guide: '指导', chapters: [], entries: [], relations: [], threads: [], production: null };
  assert.match(projectPage(free, { formal: null, group: 'library' }), /还缺故事设定、伏笔、每章写作安排/u);
});

test('编辑作品保持旧布局与简介/主线/指导编辑', () => {
  let form, submit, footArg = 'unset';
  const book = { title: '潮门', genre: '悬疑', intro: '旧简介', premise: '寻找真相', guide: '旧指导' };
  editProject(book, { showDialog(_, markup, save, __, foot) { form = markup; submit = save; footArg = foot; }, addProject: () => assert.fail() });
  assert.equal(footArg, '', '编辑分支不渲染固定页脚，错误留在正文区');
  assert.match(form, /内容简介<textarea name="intro" rows="3">\s*旧简介<\/textarea>/u);
  assert.match(form, /这是个什么故事？<textarea name="premise"[^>]*>\s*寻找真相<\/textarea>/u);
  assert.match(form, /全书写作指导<textarea name="guide" rows="3">\s*旧指导<\/textarea>/u);
  assert.doesNotMatch(form, /create-grid|create-ext|推荐预设|data-formal/u);
  assert.equal(submit(new URLSearchParams({ title: '潮门 2', genre: '历史', intro: '新简介', guide: '新指导', premise: '新主线' })), '作品信息已更新');
  assert.deepEqual({ title: book.title, genre: book.genre, intro: book.intro, guide: book.guide, premise: book.premise }, { title: '潮门 2', genre: '历史', intro: '新简介', guide: '新指导', premise: '新主线' });
  // 自由作品建项时不收集主线；编辑作品必须能补填，否则「作品与规则」会永远标缺主线与结局。
  const legacy = { title: '旧作', genre: '', intro: '旧简介', guide: '旧指导' };
  let legacyForm, legacySubmit;
  editProject(legacy, { showDialog(_, markup, save) { legacyForm = markup; legacySubmit = save; }, addProject: () => assert.fail() });
  assert.match(legacyForm, /内容简介<textarea name="intro"/u);
  assert.match(legacyForm, /这是个什么故事？<textarea name="premise"[^>]*>\s*<\/textarea>/u);
  legacySubmit(new URLSearchParams({ title: '旧作', genre: '', intro: '旧简介', guide: '旧指导', premise: ' 补上的主线 ' }));
  assert.equal(legacy.premise, '补上的主线');
});
