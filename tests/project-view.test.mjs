import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editProject, genreOptions, premiseOptions, prepSecondary } from '../src/project/project-view.js';
import { formalProject } from '../src/project/formal-production.js';

test('新建作品：方案 A 分步结构、写法卡片、固定规格/辅助行与校验', () => {
  let form, submit, created, footArg, opts;
  const ui = { allowFormal: true, allowTrial: false, showDialog(_, markup, save, __, foot, ___, ____, options) { form = markup; submit = save; footArg = foot; opts = options; }, addProject: (book) => { created = book; return '作品已创建'; } };
  editProject(null, ui);
  assert.equal(footArg, '<span hidden></span>', '创建分支使用固定页脚错误占位');
  assert.match(form, /<input type="hidden" name="mode" value="formal60">/u);
  assert.doesNotMatch(form, /<select[^>]*name="mode"/u);
  assert.match(opts.headExtra, /<div class="step-counter" data-step-counter aria-live="polite">第 1 步，共 2 步<\/div>/u);
  assert.match(opts.actions, /data-action="close-dialog"[\s\S]*data-create-back hidden[\s\S]*data-create-next/u);

  // 三种写法卡片（计划写作默认、自由写作、参考旧书写新书），每卡带短说明
  assert.match(form, /<section class="step" data-step="mode"[\s\S]*<h3[^>]*>选择写作方式<\/h3>/u);
  assert.match(form, /<label class="mode-card"><input type="radio" name="modeFamily" value="plan" checked[^>]*><span><strong[^>]*>计划写作<span class="mode-tag">默认<\/span><\/strong><span class="mode-desc"[^>]*>先生成写作计划和每章安排，再开始写正文。<\/span><\/span><\/label>/u);
  assert.match(form, /name="modeFamily" value="free"[^>]*>.*?<strong[^>]*>自由写作<\/strong><span class="mode-desc"[^>]*>不用先做全书计划，自己添加章节，随时开始写。<\/span>/su);
  assert.match(form, /name="modeFamily" value="migration"[^>]*>.*?<strong[^>]*>参考旧书写新书<\/strong><span class="mode-desc"[^>]*>从旧书 TXT 整理出故事结构/u);
  assert.equal((form.match(/name="modeFamily"/gu) ?? []).length, 3);
  assert.doesNotMatch(form, /建项方式|特殊规格|准备批次|create-grid|create-ext|扩展项|mode-options|mode-migration"|data-formal/u);

  // 固定规格行：计划总章数 20/60/80 + 参考旧书 4 档（含遵循旧书规模）；辅助行：我有自备内容
  assert.match(form, /<div class="spec-slot" data-spec-slot><span class="spec-label"[^>]*>计划总章数<\/span>.*?data-plan-counts[^>]*>.*?value="formal20".*?value="formal60" checked>.*?value="formal80".*?<\/div><div class="pill-radios" data-migration-counts[^>]*hidden>.*?value="migrationSource"><span>遵循旧书规模<\/span>/su);
  assert.match(form, /data-aux-slot>[\s\S]*name="materialEnabled"[^>]*value="1"/u);
  assert.match(form, /我有自备内容<span class="opt-tag">可选<\/span>[\s\S]*我有现成的大纲、正文或剧本，下一步可以直接带进来。/u);
  assert.match(form, /<h3 id="create-step-material-title"[^>]*>带入已有内容<\/h3><button[^>]*data-material-drop>不带入已有内容<\/button><\/div><\/div>/u);
  assert.match(form, /data-material-intake-root><\/div>/u);
  assert.match(form, /name="materialSplit"/u);
  assert.doesNotMatch(form, /materialUsageAck|materialWarningAck|带入后会识别类型和章节|粘贴/u);
  assert.doesNotMatch(form, /使用已有内容|填写已有内容|勾选后，下一步可粘贴/u);
  assert.match(form, /data-aux-note hidden><p>创建作品后，再导入旧书 TXT。<\/p><p data-migration-cost-hint hidden>遵循旧书规模：章数随原稿，调用次数、耗时与费用更高/u);

  // 三个步骤分区：初始只显示第 1 步；已有内容与作品信息为 hidden
  assert.match(form, /<section class="step" data-step="material"[^>]*hidden>/u);
  assert.match(form, /<section class="step" data-step="info"[^>]*hidden>/u);
  assert.match(form, /name="materialKind" value="outline" checked/u);
  assert.match(form, /<fieldset class="usage-box" data-material-usage hidden><legend>已有正文的用法<\/legend>/u);
  assert.match(form, /name="materialUsage" value="continuation" checked/u);
  assert.match(form, /data-usage-desc="continuation"[^>]*>作为作品正文，从下一章接着写<\/span>/u);
  assert.match(form, /name="materialUsage" value="reference"/u);
  assert.match(form, /data-usage-desc="reference"[^>]*>只作写法参考，不写入正文<\/span>/u);
  assert.doesNotMatch(form, /data-material-panel/u);
  assert.doesNotMatch(form, /<details|<summary/u);
  for (const genre of genreOptions) assert.ok(form.includes('data-genre-option="' + genre + '"'), genre);
  assert.equal(new Set(genreOptions).size, genreOptions.length);
  assert.ok(premiseOptions.length >= 2 && premiseOptions.length <= 3);

  // 作品信息步：必填/可选标记、示例折叠、主线新提示、写作指导可选
  assert.match(form, /<div class="field" data-field="title"><label for="create-title">书名<span class="req">必填<\/span><\/label>/u);
  assert.match(form, /<div class="field" data-field="genre"><label for="create-genre">题材<span class="req" data-genre-req>必填<\/span><\/label>/u);
  assert.match(form, /<div class="field plan-only" data-plan-only data-field="premise">.*?<textarea id="create-premise" name="premise" rows="3" placeholder="用两三句话写清：主人公想做什么、遇到什么阻碍、故事最后会怎样。"/su);
  assert.match(form, /data-examples-toggle[^>]*aria-expanded="false"[^>]*>查看 3 个示例，可直接填入<\/button>/u);
  assert.match(form, /<div class="examples" id="create-examples" data-examples-panel hidden><p class="example-hint"[^>]*>点一句填入，可修改；若已手写主线，会替换为所选示例。<\/p>/u);
  assert.match(form, /<button type="button" class="premise-preset example-card" data-premise-option="[^"]*林岚[^"]*"><span class="sr-only">推荐预设：<\/span><span class="preset-text">/u);
  assert.equal((form.match(/class="premise-preset example-card"/gu) ?? []).length, premiseOptions.length);
  assert.match(form, /<div class="field plan-only" data-plan-only data-field="guide"><label for="create-guide">全书写作指导<span class="opt-tag">可选<\/span><\/label><textarea id="create-guide" name="guide" rows="2"/u);
  assert.match(form, /<p class="next-strip" data-next-strip><\/p>/u);
  assert.doesNotMatch(form, /更多设置|内容简介|默认目标字数|调用上限|formalConsent|我确认素材范围/u);

  // 自由写作：只写书名/题材/模式，隐藏的章节与指导草稿不提交
  let values = new URLSearchParams({ title: '自由书', genre: '都市', mode: 'manual', intro: '不该写入', guide: '不该写入', premise: '不该写入' });
  assert.equal(submit(values), '作品已创建');
  assert.equal(created.title, '自由书');
  assert.equal(created.genre, '都市');
  assert.equal(created.intro, '');
  assert.equal(created.guide, '');
  assert.equal(Object.hasOwn(created, 'premise'), false);
  assert.equal(created.production, undefined);

  // 计划写作：使用 formalProject 默认值；只采集作品信息步字段
  for (const mode of ['formal20', 'formal60', 'formal80']) {
    values = new URLSearchParams({ title: '潮门', genre: '悬疑', mode, intro: '不该写入', guide: ' 第三人称限知 ', premise: ' 寻找真相 ', defaultGoal: '2600', callLimit: '3' });
    assert.equal(submit(values), '作品已创建');
    assert.equal(created.title, '潮门');
    assert.equal(created.genre, '悬疑');
    assert.equal(created.premise, '寻找真相');
    assert.equal(created.intro, '');
    assert.equal(created.guide, '第三人称限知');
    assert.equal(created.production.mode, mode);
    assert.equal(created.production.defaultGoal, 2500);
    assert.equal(Object.hasOwn(created.production, 'callLimit'), false, '新计划不再设置本地调用上限');
    assert.equal(created.chapters[0].goal, 2500);
  }

  // 参考旧书：即使旧表单残留 materialEnabled 也忽略素材，不静默丢弃也不报错
  values = new URLSearchParams({ title: '迁书', genre: '悬疑', mode: 'migration60', materialEnabled: '1', materialText: '旧稿', materialKind: 'outline' });
  assert.equal(submit(values), '作品已创建');
  assert.equal(created.production.mode, 'formal60');
  assert.equal(Object.hasOwn(created, 'material'), false);

  // 校验规则：书名必填；计划写作题材与主线必填，主线用完整句子提示
  assert.throws(() => submit(new URLSearchParams({ title: ' ', genre: '', mode: 'manual' })), { message: '请填写书名。' });
  assert.throws(() => submit(new URLSearchParams({ title: '书', genre: ' ', mode: 'formal60', premise: '主线' })), { message: '请填写题材。' });
  assert.throws(() => submit(new URLSearchParams({ title: '书', genre: '悬疑', mode: 'formal60', premise: ' ' })), { message: '请用两三句话介绍故事主线和结局。' });
});

test('新建作品：无正式档时只有自由写作卡片，不渲染主线、指导与参考旧书', () => {
  let form, submit, created, footArg;
  const ui = { allowFormal: false, allowTrial: false, showDialog(_, markup, save, __, foot) { form = markup; submit = save; footArg = foot; }, addProject: (book) => { created = book; return '作品已创建'; } };
  editProject(null, ui);
  assert.equal(footArg, '<span hidden></span>');
  assert.doesNotMatch(form, /create-ext|name="premise"|name="guide"|name="modeFamily" value="(?:plan|migration|trial)"|mode-options/u);
  assert.match(form, /<input type="hidden" name="mode" value="manual">/u);
  assert.match(form, /name="modeFamily" value="free" checked/u);
  assert.match(form, /data-spec-label>章节安排<\/span>.*?data-spec-static>不设固定章数，按需添加章节<\/span>/su);
  submit(new URLSearchParams({ title: '空书', genre: '', mode: 'manual', guide: '不该写入' }));
  assert.equal(created.title, '空书');
  assert.equal(created.intro, '');
  assert.equal(created.guide, '');
});

test('写作准备左栏按分组与状态命名，正式档准备完成前不把伏笔与每章写作安排算作缺失', () => {
  const formal = formalProject({ title: '潮门', intro: '简介', premise: '主线', guide: '指导', genre: '悬疑' }, 'formal60');
  formal.entries.push({ id: 'e1', group: '人物', name: '许灯', description: '抄写员' });
  const formalUi = { prep: { note: '没开始', todo: true, html: '<p>进度</p>' }, results: { note: '还没有内容', todo: true, html: '<p>产出</p>' } };
  const rail = prepSecondary(formal, { formal: formalUi, group: 'library' });
  assert.match(rail, /rail-group-label">作品资料<\/p>.*data-value="basics".*作品信息.*data-value="library".*故事资料.*rail-group-label">生成与结果<\/p>.*data-value="prep".*准备进度.*data-value="results".*生成结果/su);
  assert.match(rail, /1 条设定 · 0 条人物关系。伏笔与每章写作安排在准备完成后生成。/u);
  assert.match(rail, /prep-resource-title">伏笔<\/h2><p class="prep-resource-sub">准备完成后生成/u);
  assert.match(rail, /prep-resource-title">每章写作安排<\/h2><p class="prep-resource-sub">准备完成后生成/u);
  assert.doesNotMatch(rail, /还缺/u);
  assert.match(rail, /data-value="library"[^>]*aria-current="true">.*故事资料.*rail-badge" data-tone="ok">已齐全.*rail-detail" title="1 条设定 · 0 条人物关系">1 条设定 · 0 条人物关系/us);
  const emptyFormal = formalProject({ title: '空档', intro: '简介', premise: '主线', guide: '指导', genre: '悬疑' }, 'formal60');
  const emptyRail = prepSecondary(emptyFormal, { formal: formalUi, group: 'library' });
  assert.match(emptyRail, /还缺故事设定。/u);
  assert.doesNotMatch(emptyRail, /还缺[^<]*(伏笔|每章写作安排)/u);
  const free = { id: 'f1', title: '自由', intro: '简介', premise: '主线', guide: '指导', chapters: [], entries: [], relations: [], threads: [], production: null };
  assert.match(prepSecondary(free, { formal: null, group: 'library' }), /还缺故事设定、伏笔、每章写作安排/u);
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
