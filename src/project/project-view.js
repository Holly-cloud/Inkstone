import { escape, button } from '../shared/ui/dom.js';
import { field, memo, requireText } from '../shared/ui/fields.js';
import { enabledRuleTexts, ruleItems } from '../writing-rules/rules-model.mjs';
import { trialCount, trialDirectory, trialProject } from './trial-production.js';
import { formalProject, formalModes, isFormal } from './formal-production.js';
import { MIGRATION_CHOICE_LIST, isMigrationChoice, migrationProject } from '../book-migration/migration-model.mjs';
import { canBootstrap } from './project-model.js';
import { id, writeBody } from '../chapters/chapter-model.js';
import { MATERIAL_KIND_VALUES, MATERIAL_KINDS, MATERIAL_USAGES, MATERIAL_USAGE_VALUES, MAX_MATERIAL_BYTES, MAX_MATERIAL_SUMMARY_BYTES, formalImportRows, materialAllowsBootstrap, materialBrief, materialFromInput, materialTextIssue, materialUsageLabel, normalizeMaterialText, resolveMaterialUsage, utf8Bytes } from './material.js';
import { bootstrapMaterialContext } from './material-context.js';
import { prepHead, prepPill, prepText } from './prep-ui.js';
import { bookKindTag } from './book-kind.js';

// 选项名的标准是只看名字就知道会得到什么，所以按「会发生什么」而不是实现方式取名。
export const startPreparationLabel = '开始准备';
export const nextPreparationLabel = '准备下一批';

const premiseLabel = '故事主线与结局';
const premiseFieldLabel = '这是个什么故事？';
export const genreOptions = ['都市', '悬疑', '言情', '奇幻', '科幻', '仙侠', '玄幻', '武侠', '历史', '现实'];
export const premiseOptions = [
  '实习记者林岚为了查清洪灾真相，对抗篡改水位记录的市长。她以公开父亲伪造的签名为代价，最终揭开真相，却失去了父亲的信任。',
  '落魄账房先生发现东家账本里多出一笔十年前的旧债，他顺着账目一路追查，才发现自己正是当年那笔债的担保人。',
  '边陲小镇的守夜人每晚都能看见一列不存在的火车进站。为了找回失踪的妹妹，他登上了那列车，终点却是二十年前的家乡。',
];

const railTone = (item) => item.tone || (item.todo ? 'warn' : 'ok');

function railItem(item, currentId) {
  const badge = item.badge || (item.todo ? '待处理' : '已完成');
  const detail = item.detail || item.note || '';
  const active = item.id === currentId;
  return '<button type="button" class="page-rail-item" data-action="prep-group" data-value="' + escape(item.id) + '"' + (active ? ' aria-current="true"' : '') + '>'
    + '<span class="rail-name">' + escape(item.label) + '</span>'
    + '<span class="rail-badge" data-tone="' + escape(railTone(item)) + '">' + escape(badge) + '</span>'
    + '<span class="rail-detail" title="' + escape(detail) + '">' + escape(detail) + '</span>'
    + '</button>';
}

function railGroup(label, items, currentId) {
  if (!items.length) return '';
  return '<div class="rail-group"><p class="rail-group-label">' + escape(label) + '</p>' + items.map((item) => railItem(item, currentId)).join('') + '</div>';
}

// 次级入口内容：上游筹备、完整资料、准备进度、生成结果与迁书档案；由写作台右侧抽屉承载，不再单独占顶层页面。
export function prepSecondary(book, { formal = null, migration = null, rulesOpen, techniquesOpen = false, group = 'basics', locked = false } = {}) {
  const bootstrap = canBootstrap(book);
  const formalBook = isFormal(book);
  const material = book.material ? materialBrief(book.material, { formal: formalBook }) : null;
  const materialBootstrap = Boolean(material && materialAllowsBootstrap(book));
  const canStartBootstrap = bootstrap && (Boolean(book.intro?.trim()) || materialBootstrap);
  const importedCount = book.chapters.filter((chapter) => chapter.imported?.locked === true).length;
  const intro = book.intro?.trim(), premise = book.premise?.trim(), guide = book.guide?.trim();
  const outline = book.chapters.filter((chapter) => chapter.beat?.trim()).length;
  const entries = book.entries.length, relations = book.relations?.length ?? 0, threads = book.threads.length;
  const rules = ruleItems(book).length, enabled = enabledRuleTexts(book).length;
  const techniqueCards = book.techniques?.cards?.length ?? 0;
  const techniquesOn = book.techniques?.enabled === true;
  const entry = (label, value) => button(label, 'navigate', { value, style: 'toolbar' });

  const basicsMissing = [...(!intro && !canStartBootstrap ? ['内容简介'] : []), ...(!premise ? ['故事主线与结局'] : []), ...(!guide ? ['全书写作指导'] : [])];
  // 左栏只留一行：缺项用对照表认可的短称呼，完整字段名留在页内。
  const railShort = { '内容简介': '内容简介', '故事主线与结局': '主线', '全书写作指导': '写作指导' };
  // 正式档准备完成前伏笔与每章写作安排由准备阶段生成，不算作者手填缺口。
  const prepPending = isFormal(book) && !['ready', 'writing'].includes(book.production.phase);
  const libraryMissing = [...(!entries ? ['故事设定'] : []), ...(!prepPending && !threads ? ['伏笔'] : []), ...(!prepPending && !outline ? ['每章写作安排'] : [])];
  const missingNote = (labels, done) => !labels.length ? done : '差 ' + labels.length + ' 项';
  const hasPlan = Boolean(formal);
  const hasGenerated = Boolean(hasPlan || formalBook || book.chapters?.some((chapter) => chapter.state === '已完成' || chapter.body?.trim()));

  // ---------- 作品信息 ----------
  const basicsLede = basicsMissing.length
    ? '作品信息还没填；可在「编辑作品」里补齐' + (hasGenerated ? '，不影响已经生成的内容。' : '。')
    : bootstrap ? (intro ? '作品信息齐了，可以让 AI 起一份起步方案，审阅后再写入。' : '已提供作品素材，可以让 AI 起一份起步方案，审阅后再写入。')
      : '内容简介、故事主线与结局、全书写作指导都填了。';
  const infoRow = (label, value, actions = '', key = '') => '<li class="prep-info-row"' + (key ? ' data-info="' + key + '"' : '') + '><div class="prep-info-copy"><strong>' + escape(label) + '</strong>'
    + (value ? prepText(value, 2) : '<span class="prep-missing">未填写</span>') + '</div>' + (actions ? '<div class="prep-info-actions">' + actions + '</div>' : '') + '</li>';
  const basicsActions = [
    button('编辑作品', 'edit-project', { style: intro || canStartBootstrap ? 'toolbar' : 'primary', disabled: locked }),
    canStartBootstrap ? button('生成起步方案', 'ai-bootstrap', { style: 'primary' }) : '',
    intro && !bootstrap && !hasPlan ? button('前往正文', 'navigate', { value: 'write', style: 'primary' }) : '',
  ].join('');
  const materialBlock = material ? '<section class="prep-card" aria-label="作品素材"><div class="prep-card-head"><h2 class="prep-card-title">作品素材</h2>' + prepPill('已保存', 'ok') + '</div>'
    + '<div class="prep-info-list">'
    + '<div class="prep-info-row"><div class="prep-info-copy"><strong>作品素材</strong><p class="prep-body-text">' + escape(material.kindLabel + (material.usage ? ' · ' + material.usageLabel : '') + ' · ' + material.chars + ' 字 · ' + material.sectionCount + ' ' + material.unit + ' · ' + material.bytes + ' 字节' + (importedCount ? ' · 已导入前 ' + importedCount + ' 章' : '') + (material.summaryChars ? ' · 摘要 ' + material.summaryChars + ' 字' : '')) + '</p></div>'
    + '<div class="prep-info-actions">'
    + (material ? button('查看原文', 'view-material', { style: 'toolbar' }) : '')
    + (material && material.kind === 'manuscript' && !formalBook && material.usage === 'continuation' && !book.chapters.length ? button('导入已有正文', 'import-material', { style: 'toolbar' }) : '')
    + '</div></div>'
    + (material && bootstrap && materialBootstrap ? '<div class="prep-info-row"><div class="prep-info-copy"><strong>素材发送</strong><p class="prep-body-text">' + escape(bootstrapMaterialContext(book)?.note ?? '生成起步方案时发送摘要与相关片段，不是全文') + '</p></div></div>' : '')
    + '</div></section>' : '';
  const basicsHtml = '<div class="prep-view prep-stack">'
    + prepHead({ eyebrow: '写作准备 · 作品资料', title: '作品信息', badge: missingNote(basicsMissing, '已齐全'), tone: basicsMissing.length ? 'warn' : 'ok', lede: basicsLede, actions: basicsActions })
    + (locked ? '<p class="prep-note" data-prep-lock-hint role="status">AI 正在生成或改写，本批结束后即可编辑筹备内容。</p>' : '')
    + '<section class="prep-card" aria-label="基础信息"><div class="prep-card-head"><h2 class="prep-card-title">基础信息</h2><span class="prep-head-note">' + (3 - basicsMissing.length) + ' / 3 已填写</span></div>'
    + '<ul class="prep-info-list">'
    + (intro ? infoRow('内容简介', intro, button('AI 润色', 'ai-intro', { style: 'toolbar' }), 'intro') : infoRow('内容简介', '', button('去填写', 'edit-project', { style: 'toolbar' }), 'intro'))
    + (premise ? infoRow('故事主线与结局', premise, '', 'premise') : infoRow('故事主线与结局', '', button('去填写', 'edit-project', { style: 'toolbar' }), 'premise'))
    + (guide ? infoRow('全书写作指导', guide, '', 'guide') : infoRow('全书写作指导', '', button('去填写', 'edit-project', { style: 'toolbar' }), 'guide'))
    + '</ul></section>'
    + materialBlock
    + '<section class="prep-card" aria-label="写作规则与技巧"><div class="prep-card-head"><h2 class="prep-card-title">写作规则与技巧</h2></div><div class="prep-tool-list">'
    + '<div class="prep-tool-row"><div><strong>写作规则</strong><p class="prep-note">' + (rules ? '已启用 ' + enabled + ' / ' + rules + ' 条' : '还没有设置规则') + '</p></div>'
    + button('查看', 'dock', { value: 'rules', style: 'toolbar rules-button', pressed: rulesOpen, disabled: locked }) + '</div>'
    + '<div class="prep-tool-row"><div><strong>吸引读者的写法</strong><p class="prep-note">' + (techniquesOn ? '已开启 · ' + techniqueCards + ' 条' : '未开启 · ' + techniqueCards + ' 条') + '</p></div>'
    + button('查看', 'techniques-open', { style: 'toolbar techniques-button', pressed: techniquesOpen, disabled: locked }) + '</div>'
    + '</div>' + (locked ? '<p class="prep-note" data-prep-lock-hint role="status">AI 正在生成或改写，本批结束后即可编辑筹备内容。</p>' : '') + '</section></div>';

  // ---------- 故事资料 ----------
  const generatedLibraryNote = '准备完成后生成';
  const librarySummary = libraryMissing.length ? '还缺' + libraryMissing.join('、') + '。'
    : prepPending ? entries + ' 条设定 · ' + relations + ' 条人物关系。伏笔与每章写作安排在' + generatedLibraryNote + '。'
      : entries + ' 条设定 · ' + threads + ' 条伏笔 · ' + outline + ' 章已安排。';
  const resourceCard = (num, title, sub, label, value) => '<article class="prep-card prep-resource"><p class="prep-resource-num">' + num + '</p><h2 class="prep-resource-title">' + escape(title) + '</h2><p class="prep-resource-sub">' + escape(sub) + '</p>' + entry(label, value) + '</article>';
  const libraryHtml = '<div class="prep-view prep-stack">'
    + prepHead({ eyebrow: '写作准备 · 作品资料', title: '故事资料', badge: missingNote(libraryMissing, '已齐全'), tone: libraryMissing.length ? 'warn' : 'ok', lede: librarySummary })
    + '<div class="prep-grid-3 prep-resource-grid">'
    + resourceCard(entries, '故事设定', entries ? '另含 ' + relations + ' 条人物关系' : '还没有设定', '查看设定', 'library')
    + resourceCard(threads, '伏笔', threads ? '埋设与回收记录' : (prepPending ? generatedLibraryNote : '还没有伏笔'), '查看伏笔', 'threads')
    + resourceCard(outline, '每章写作安排', outline ? '每章已有安排' : (prepPending ? generatedLibraryNote : '还没有写作安排'), '查看写作安排', 'outline')
    + '</div>'
    + '<p class="prep-note prep-page-note">这里只显示数量和入口；完整内容可以打开对应页面查看，不一次铺开。</p></div>';

  // ---------- 导航分组 ----------
  const groups = [
    ...(migration ? [{ id: 'migration', label: '参考旧书写新书', ...migration.group }] : []),
    { id: 'basics', label: '作品信息', badge: missingNote(basicsMissing, '已齐全'), tone: basicsMissing.length ? 'warn' : 'ok', detail: basicsMissing.length ? '缺' + basicsMissing.map((label) => railShort[label] ?? label).join('、') : '基础信息与写作规则', todo: basicsMissing.length > 0, html: basicsHtml },
    { id: 'library', label: '故事资料', badge: missingNote(libraryMissing, '已齐全'), tone: libraryMissing.length ? 'warn' : 'ok', detail: libraryMissing.length ? '还缺' + libraryMissing.join('、') : (prepPending ? entries + ' 条设定 · ' + relations + ' 条人物关系' : entries + ' 条设定 · ' + threads + ' 条伏笔 · ' + outline + ' 章已安排'), todo: libraryMissing.length > 0, html: libraryHtml },
    ...(hasPlan ? [
      { id: 'prep', label: '准备进度', ...formal.prep },
      { id: 'results', label: '生成结果', ...formal.results },
    ] : []),
  ];
  const preferred = migration?.group?.prefer || migration?.prefer ? 'migration' : hasPlan ? 'prep' : 'basics';
  const shown = groups.find((item) => item.id === group) ?? groups.find((item) => item.id === preferred) ?? groups[0];
  const ready = groups.filter((item) => !item.todo).length;
  const railGroups = [
    railGroup('参考旧书', groups.filter((item) => item.id === 'migration'), shown.id),
    railGroup('作品资料', groups.filter((item) => ['basics', 'library'].includes(item.id)), shown.id),
    railGroup('生成与结果', groups.filter((item) => ['prep', 'results'].includes(item.id)), shown.id),
  ].join('');
  const rail = '<nav class="page-rail prep-rail" aria-label="写作准备分组">'
    + '<div class="rail-head"><span class="rail-heading"><span class="rail-title">写作准备</span>' + bookKindTag(book) + '</span><span class="rail-progress">' + ready + ' / ' + groups.length + ' 已完成</span></div>'
    + railGroups
    + '<p class="rail-foot">所有内容只保存在这台电脑上。点左侧项目切换，右侧一次只显示一项。</p></nav>';
  // 左栏是骨架：切组只换右侧的卡，主区顶部基线不动。
  return '<div class="page-shell prep-shell">' + rail
    + '<div class="page-main" tabindex="-1"><div class="page-body prep-main">' + shown.html + '</div></div></div>';
}

function materialFromValues(values) {
  const mode = values.get('mode');
  if (mode === trialDirectory) throw new Error('作品素材不适用于开发试用档，请改用计划写作或关闭「使用已有内容」。');
  const kind = values.get('materialKind') || 'outline';
  const rawText = normalizeMaterialText(values.get('materialText') ?? '');
  if (!rawText) throw new Error('请粘贴要使用的内容，或关闭「使用已有内容」。');
  const bytes = utf8Bytes(rawText);
  if (bytes > MAX_MATERIAL_BYTES) throw new Error('内容超过 256 KiB 上限（当前 ' + bytes + ' 字节），请删减后再创建。');
  const issue = materialTextIssue(rawText);
  if (issue.blocking) throw new Error(issue.blocking);
  if (issue.warning && values.get('materialWarningAck') !== '1') throw new Error('内容含替换字符或疑似乱码，请检查并勾选确认后再创建。');
  const summary = String(values.get('materialSummary') ?? '').trim();
  const summaryBytes = utf8Bytes(summary);
  if (summaryBytes > MAX_MATERIAL_SUMMARY_BYTES) throw new Error('摘要超过 6 KiB 上限（当前 ' + summaryBytes + ' 字节），请删减后再创建。');
  if (!MATERIAL_KIND_VALUES.includes(kind)) throw new Error('请选择已有内容类型。');
  const usage = kind === 'manuscript' ? (values.get('materialUsage') || 'continuation') : undefined;
  if (kind === 'manuscript' && !MATERIAL_USAGE_VALUES.includes(usage)) throw new Error('请选择已有正文的用法（范本参考或正文续写）。');
  if (kind === 'manuscript' && (usage === 'continuation' || Object.hasOwn(formalModes, mode))) {
    if (values.get('materialUsageAck') !== '1') {
      throw new Error(usage === 'continuation'
        ? '请先勾选确认：我知道，已有正文会作为作品的一部分，后续章节从正文之后接着续写。'
        : '请先勾选确认：我知道，已有正文只作参考，不算已写章节，系统仍从第一章开始规划和生成。');
    }
  }
  const material = materialFromInput({ rawText, kind, summary, ...(usage ? { usage } : {}), createdAt: new Date().toISOString() });
  if (kind === 'manuscript' && usage === 'continuation' && Object.hasOwn(formalModes, mode)) formalImportRows(material, formalModes[mode]);
  return material;
}

function createErrorLine(key) {
  return '<p class="field-error" id="create-err-' + key + '" data-error-for="' + key + '" hidden></p>';
}

export function editProject(book, { showDialog, addProject, allowTrial, allowFormal }) {
  allowTrial &&= globalThis.zhijianDesktop?.testTransports === true;
  const genreField = '<div class="genre-field"><label>题材<input name="genre" value="' + escape(book?.genre ?? '') + '" maxlength="60"></label><div class="genre-options" data-genre-options hidden>' + genreOptions.map((item) => '<button type="button" class="genre-option" data-genre-option="' + escape(item) + '">' + escape(item) + '</button>').join('') + '</div></div>';
  if (book) {
    const materialReadonly = book.material?.kind === 'manuscript'
      ? '<p class="material-note" data-material-readonly>作品素材：已有正文 · 用法：' + escape(materialUsageLabel(resolveMaterialUsage(book.material, isFormal(book)))) + '（新建作品时确定，只能查看）</p>'
      : '';
    const basics = field('书名', 'title', book.title ?? '', 'required maxlength="80"') + genreField;
    const contents = basics + materialReadonly + memo('内容简介', 'intro', book.intro) + memo(premiseFieldLabel, 'premise', book.premise) + memo('全书写作指导', 'guide', book.guide);
    showDialog('编辑作品', contents, (values) => {
      const title = requireText(values, 'title', '书名');
      const genre = values.get('genre').trim();
      const details = { title, genre, intro: values.get('intro').trim(), guide: values.get('guide').trim() };
      if (values.has('premise')) details.premise = values.get('premise').trim();
      Object.assign(book, details);
      return '作品信息已更新';
    }, undefined, '', 'form');
    return;
  }

  const defaultMode = allowFormal ? 'formal60' : 'manual';
  const migrationModes = allowFormal ? MIGRATION_CHOICE_LIST : [];
  const defaultFamily = allowFormal ? 'plan' : 'free';
  const modeCard = (family, title, desc, checked, extra = '') => '<label class="mode-card' + extra + '"><input type="radio" name="modeFamily" value="' + family + '"' + (checked ? ' checked' : '') + ' aria-labelledby="create-mode-' + family + '-title" aria-describedby="create-mode-' + family + '-desc"><span><strong id="create-mode-' + family + '-title">' + title + '</strong><span class="mode-desc" id="create-mode-' + family + '-desc">' + escape(desc) + '</span></span></label>';
  const modeCards = (allowFormal ? modeCard('plan', '计划写作<span class="mode-tag">默认</span>', '先生成写作计划和每章安排，再开始写正文。', defaultFamily === 'plan') : '')
    + modeCard('free', '自由写作', '不用先做全书计划，自己添加章节，随时开始写。', defaultFamily === 'free')
    + (allowFormal && migrationModes.length ? modeCard('migration', '参考旧书写新书', '从旧书 TXT 整理出故事结构，再按你确认的新书设定写一本新书；不是逐章换名或简单改写。', defaultFamily === 'migration') : '')
    + (allowTrial ? modeCard('trial', '开发试用档 · 20 章', '仅用于开发试用；不保存为正式作品数据，也不使用已有内容。', defaultFamily === 'trial', ' is-trial') : '');
  const pill = (value, label, checked) => '<label class="pill-radio"><input type="radio" name="chapterCount" value="' + escape(value) + '"' + (checked ? ' checked' : '') + '><span>' + escape(label) + '</span></label>';
  const planCounts = allowFormal
    ? '<div class="pill-radios" data-plan-counts role="radiogroup" aria-labelledby="create-spec-label"' + (defaultFamily === 'plan' ? '' : ' hidden') + '>' + [['formal20', '20 章'], ['formal60', '60 章'], ['formal80', '80 章']].map(([value, label]) => pill(value, label, defaultMode === value)).join('') + '</div>'
    : '';
  const migrationCounts = allowFormal && migrationModes.length
    ? '<div class="pill-radios" data-migration-counts role="radiogroup" aria-labelledby="create-spec-label"' + (defaultFamily === 'migration' ? '' : ' hidden') + '>' + migrationModes.map((item) => pill(item.value, item.value === 'migrationSource' ? '遵循旧书规模' : item.value.replace('migration', '') + ' 章', defaultMode === item.value)).join('') + '</div>'
    : '';
  const specLabel = defaultFamily === 'free' ? '章节安排' : defaultFamily === 'trial' ? '章节数量' : '计划总章数';
  const specStaticText = defaultFamily === 'free' ? '不设固定章数，按需添加章节' : defaultFamily === 'trial' ? '固定 20 章' : '';
  const allowMaterialInitial = defaultFamily === 'plan' || defaultFamily === 'free';
  const materialOpt = '<div class="material-opt" data-material-opt' + (allowMaterialInitial ? '' : ' hidden') + '><label class="check-row" for="create-material-enabled"><input type="checkbox" id="create-material-enabled" name="materialEnabled" value="1" aria-describedby="create-material-desc"><span class="check-copy"><strong id="create-material-title">使用已有内容<span class="opt-tag">可选</span></strong><span class="check-desc" id="create-material-desc">勾选后，下一步可粘贴已有大纲、正文或剧本。</span></span></label></div>';
  const auxNote = '<div class="aux-note" data-aux-note' + (defaultFamily === 'migration' ? '' : ' hidden') + '><p>创建作品后，再导入旧书 TXT。</p><p data-migration-cost-hint' + (defaultFamily === 'migration' && defaultMode === 'migrationSource' ? '' : ' hidden') + '>遵循旧书规模：章数随原稿，调用次数、耗时与费用更高（解析旧书后给出估算）。</p></div>';

  const modeSection = '<section class="step" data-step="mode" aria-labelledby="create-step-mode-title">'
    + '<input type="hidden" name="mode" value="' + escape(defaultMode) + '">'
    + '<div class="step-head"><h3 id="create-step-mode-title" tabindex="-1">选择写作方式</h3><p>先定下这本书从哪开始；创建作品前，可以随时返回这一步修改。</p></div>'
    + '<fieldset class="mode-cards" data-mode-cards><legend class="sr-only">写作方式</legend>' + modeCards + '</fieldset>'
    + '<div class="spec-slot" data-spec-slot><span class="spec-label" id="create-spec-label" data-spec-label>' + specLabel + '</span><div class="spec-content">' + planCounts + migrationCounts + '<span class="spec-static" data-spec-static' + (specStaticText ? '' : ' hidden') + '>' + specStaticText + '</span></div></div>'
    + '<div class="aux-slot" data-aux-slot>' + materialOpt + auxNote + '</div>'
    + '</section>';

  const kindRadios = MATERIAL_KIND_VALUES.map((value) => '<label class="chip-option"><input type="radio" name="materialKind" value="' + escape(value) + '"' + (value === 'outline' ? ' checked' : '') + '><span>' + escape(MATERIAL_KINDS[value]) + '</span></label>').join('');
  const usageOption = (value, titleId, descId, checked, desc) => '<label class="usage-option"><input type="radio" name="materialUsage" value="' + value + '"' + (checked ? ' checked' : '') + ' aria-labelledby="' + titleId + '" aria-describedby="' + descId + '"><span><strong id="' + titleId + '">' + escape(MATERIAL_USAGES[value]) + '</strong><span class="usage-desc" id="' + descId + '" data-usage-desc="' + value + '">' + escape(desc) + '</span></span></label>';
  const materialSection = '<section class="step" data-step="material" aria-labelledby="create-step-material-title" hidden>'
    + '<div class="step-head"><div class="step-head-row"><h3 id="create-step-material-title" tabindex="-1">填写已有内容</h3><button type="button" class="text-btn" data-material-drop>不使用已有内容</button></div><p>粘贴后会识别类型和章节，你再确认怎么用。</p></div>'
    + '<div class="field inline-field"><span class="field-label" id="create-kind-label">已有内容类型</span><div class="chip-radios" role="radiogroup" aria-labelledby="create-kind-label">' + kindRadios + '</div></div>'
    + '<p class="small-hint" data-material-kind-hint>粘贴内容后自动识别类型作为建议，可修改；单作品只保留一份素材。</p>'
    + '<fieldset class="usage-box" data-material-usage hidden><legend>已有正文的用法</legend>'
    + usageOption('continuation', 'create-usage-cont-title', 'create-usage-cont-desc', true, '分章导入作品，接着往下写；已写章节计入计划总章数。')
    + usageOption('reference', 'create-usage-ref-title', 'create-usage-ref-desc', false, '只作参考，不算已写章节；仍从第一章开始规划。')
    + '</fieldset>'
    + '<div class="field" data-field="materialText"><label for="create-material-text">粘贴内容</label><textarea id="create-material-text" name="materialText" rows="4" placeholder="粘贴小说大纲、已有正文或剧本；只保存在这台电脑，作为一份只读素材。" aria-describedby="create-material-stats create-err-materialText"></textarea>'
    + '<div class="material-stats" id="create-material-stats" data-material-stats aria-live="polite">尚未粘贴内容。</div><div class="material-issues" data-material-issues aria-live="polite"></div>' + createErrorLine('materialText') + '</div>'
    + '<section class="recognized" data-material-preview hidden aria-labelledby="create-recognized-title"><div class="recognized-head"><span class="rec-title" id="create-recognized-title">识别结果</span><strong data-recognized-summary></strong><button type="button" class="text-btn" data-details-toggle aria-controls="create-section-details" aria-expanded="false" hidden></button></div>'
    + '<p class="recognized-note" data-recognized-note></p><div data-recognized-anomalies></div><div data-section-details id="create-section-details" hidden></div></section>'
    + '<div class="summary-toggle-row" data-summary-toggle-row hidden><button type="button" class="text-btn" data-summary-toggle aria-controls="create-summary-field" aria-expanded="false">添加摘要（可选）</button></div>'
    + '<div class="field" id="create-summary-field" data-summary-field hidden><label for="create-material-summary">摘要<span class="opt-tag">可选</span><span class="label-note">不超过 6 KiB</span></label><textarea id="create-material-summary" name="materialSummary" rows="2" placeholder="可留空；内容较长时，AI 会按批次参考摘要和相关片段。" aria-describedby="create-err-materialSummary"></textarea>' + createErrorLine('materialSummary') + '</div>'
    + '<div class="confirm-box" data-confirm-box hidden>'
    + '<label class="check-row plain" data-material-usage-row><input type="checkbox" id="create-material-usage-ack" name="materialUsageAck" value="1" aria-describedby="create-err-usageAck"><span data-material-ack-text>我知道，已有正文会作为作品的一部分，后续章节从正文之后接着续写。</span></label>' + createErrorLine('usageAck')
    + '<label class="check-row plain" data-material-warning-row hidden><input type="checkbox" id="create-material-warning-ack" name="materialWarningAck" value="1" aria-describedby="create-err-warningAck"><span>内容含替换字符或疑似乱码，我已检查，仍按当前内容保存。</span></label>' + createErrorLine('warningAck')
    + '</div>'
    + '<div class="next-strip" data-material-note aria-live="polite" hidden></div>'
    + '</section>';

  const premisePresets = premiseOptions.map((item) => '<button type="button" class="premise-preset example-card" data-premise-option="' + escape(item) + '"><span class="sr-only">推荐预设：</span><span class="preset-text">' + escape(item) + '</span><span class="preset-state example-state">已填入</span></button>').join('');
  const planFields = allowFormal
    ? '<div class="field plan-only" data-plan-only data-field="premise">'
      + '<div class="field-head"><label for="create-premise">这是个什么故事？<span class="req">必填</span></label><button type="button" class="text-btn" data-examples-toggle aria-expanded="false" aria-controls="create-examples">查看 3 个示例，可直接填入</button></div>'
      + '<textarea id="create-premise" name="premise" rows="3" placeholder="用两三句话写清：主人公想做什么、遇到什么阻碍、故事最后会怎样。" aria-describedby="create-premise-preset-hint create-err-premise"></textarea>'
      + '<div class="examples" id="create-examples" data-examples-panel hidden><p class="example-hint" id="create-premise-preset-hint">点一句填入，可修改；若已手写主线，会替换为所选示例。</p><div class="example-list" role="group" aria-label="推荐示例">' + premisePresets + '</div></div>'
      + createErrorLine('premise') + '</div>'
      + '<div class="field plan-only" data-plan-only data-field="guide"><label for="create-guide">全书写作指导<span class="opt-tag">可选</span></label><textarea id="create-guide" name="guide" rows="2" placeholder="比如叙述视角、语言风格、节奏，或不想写的内容。"></textarea></div>'
    : '';
  const genreButtons = genreOptions.map((item, index) => '<button type="button" class="genre-option" role="option" id="create-genre-opt-' + index + '" data-genre-option="' + escape(item) + '" aria-selected="false">' + escape(item) + '</button>').join('');
  const initialSummary = defaultFamily === 'plan' ? '计划写作 · 60 章' : defaultFamily === 'migration' ? '参考旧书写新书 · 60 章' : defaultFamily === 'trial' ? '开发试用档 · 20 章' : '自由写作';
  const infoSection = '<section class="step" data-step="info" aria-labelledby="create-step-info-title" hidden>'
    + '<div class="step-head"><h3 id="create-step-info-title" tabindex="-1">填写作品信息</h3></div>'
    + '<div class="choice-summary"><span>已选写作方式</span><strong data-mode-summary>' + escape(initialSummary) + '</strong><button type="button" class="text-btn" data-change-mode>更改</button></div>'
    + '<div class="field" data-field="title"><label for="create-title">书名<span class="req">必填</span></label><input type="text" id="create-title" name="title" maxlength="80" autocomplete="off" aria-describedby="create-err-title">' + createErrorLine('title') + '</div>'
    + '<div class="field" data-field="genre"><label for="create-genre">题材<span class="req" data-genre-req>' + (allowFormal ? '必填' : '可选') + '</span></label><div class="genre-wrap"><input type="text" id="create-genre" name="genre" maxlength="60" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="create-genre-options" aria-describedby="create-err-genre"><div class="genre-options" id="create-genre-options" data-genre-options role="listbox" aria-label="题材建议" hidden>' + genreButtons + '</div></div>' + createErrorLine('genre') + '</div>'
    + planFields
    + '<p class="next-strip" data-next-strip></p>'
    + '</section>';

  const contents = modeSection + materialSection + infoSection + '<p class="sr-only" data-form-alert role="alert" aria-live="assertive"></p>';
  const creationHead = '<div class="step-counter" data-step-counter aria-live="polite">第 1 步，共 2 步</div>';
  const creationActions = button('取消', 'close-dialog', { style: 'ghost' })
    + '<div class="create-foot-actions"><button type="button" class="button secondary" data-create-back hidden><span>上一步</span></button><button type="submit" class="button primary" data-create-next><span>下一步</span></button></div>';
  const fixedErrorSlot = '<span hidden></span>';
  showDialog('新建作品', contents,
    (values) => {
      const title = requireText(values, 'title', '书名');
      const mode = values.get('mode');
      const familyPlan = allowFormal && Object.hasOwn(formalModes, mode) && !isMigrationChoice(mode);
      let material = null;
      if (values.get('materialEnabled') === '1') {
        if (mode === trialDirectory) throw new Error('作品素材不适用于开发试用档，请改用计划写作或关闭「使用已有内容」。');
        if (familyPlan || mode === 'manual') material = materialFromValues(values);
      }
      if (allowFormal && isMigrationChoice(mode)) {
        return addProject(migrationProject({ title, genre: values.get('genre')?.trim() ?? '', intro: '', guide: '' }, mode));
      }
      if (familyPlan) {
        const genre = requireText(values, 'genre', '题材');
        const premise = String(values.get('premise') ?? '').trim();
        if (!premise) throw new Error('请用两三句话介绍故事主线和结局。');
        const guide = values.get('guide')?.trim() ?? '';
        const created = formalProject({ title, genre, intro: '', guide, premise }, mode);
        if (material) created.material = material;
        if (material?.kind === 'manuscript' && resolveMaterialUsage(material, true) === 'continuation') {
          const rows = formalImportRows(material, created.production.targetCount);
          for (const [index, row] of rows.entries()) {
            const chapter = created.chapters[index];
            chapter.title = row.title;
            writeBody(chapter, row.body);
            chapter.state = '已完成';
            chapter.imported = { sourceId: row.sourceId, locked: true, initialFingerprint: row.initialFingerprint };
          }
        }
        return addProject(created);
      }
      const details = { title, genre: values.get('genre').trim(), intro: '', guide: '' };
      const newBook = allowTrial && mode === trialDirectory ? trialProject(details) : { ...details, id: id(), chapters: [], entries: [], relations: [], threads: [], ...(material && { material }) };
      return addProject(newBook);
    }, undefined, fixedErrorSlot, 'form', '', { headExtra: creationHead, actions: creationActions });
}
