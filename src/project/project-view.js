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

export function projectPage(book, { formal = null, migration = null, rulesOpen, techniquesOpen = false, group = 'basics' } = {}) {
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
  // 正式档定稿前伏笔与每章写作安排由准备阶段生成，不算作者手填缺口。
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
    button('编辑作品', 'edit-project', { style: intro || canStartBootstrap ? 'toolbar' : 'primary' }),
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
    + '<section class="prep-card" aria-label="基础信息"><div class="prep-card-head"><h2 class="prep-card-title">基础信息</h2><span class="prep-head-note">' + (3 - basicsMissing.length) + ' / 3 已填写</span></div>'
    + '<ul class="prep-info-list">'
    + (intro ? infoRow('内容简介', intro, button('AI 润色', 'ai-intro', { style: 'toolbar' }), 'intro') : infoRow('内容简介', '', button('去填写', 'edit-project', { style: 'toolbar' }), 'intro'))
    + (premise ? infoRow('故事主线与结局', premise, '', 'premise') : infoRow('故事主线与结局', '', button('去填写', 'edit-project', { style: 'toolbar' }), 'premise'))
    + (guide ? infoRow('全书写作指导', guide, '', 'guide') : infoRow('全书写作指导', '', button('去填写', 'edit-project', { style: 'toolbar' }), 'guide'))
    + '</ul></section>'
    + materialBlock
    + '<section class="prep-card" aria-label="写作规则与技巧"><div class="prep-card-head"><h2 class="prep-card-title">写作规则与技巧</h2></div><div class="prep-tool-list">'
    + '<div class="prep-tool-row"><div><strong>写作规则</strong><p class="prep-note">' + (rules ? '已启用 ' + enabled + ' / ' + rules + ' 条' : '还没有设置规则') + '</p></div>'
    + button('查看', 'dock', { value: 'rules', style: 'toolbar rules-button', pressed: rulesOpen }) + '</div>'
    + '<div class="prep-tool-row"><div><strong>吸引读者的写法</strong><p class="prep-note">' + (techniquesOn ? '已开启 · ' + techniqueCards + ' 条' : '未开启 · ' + techniqueCards + ' 条') + '</p></div>'
    + button('查看', 'techniques-open', { style: 'toolbar techniques-button', pressed: techniquesOpen }) + '</div>'
    + '</div></section></div>';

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
    + '<div class="rail-head"><span class="rail-title">写作准备</span><span class="rail-progress">' + ready + ' / ' + groups.length + ' 已完成</span></div>'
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

export function editProject(book, { showDialog, addProject, allowTrial, allowFormal }) {
  allowTrial &&= globalThis.zhijianDesktop?.testTransports === true;
  const formal = !book && allowFormal;
  const genreField = '<div class="genre-field"><label>题材<input name="genre" value="' + escape(book?.genre ?? '') + '" maxlength="60"></label><div class="genre-options" data-genre-options hidden>' + genreOptions.map((item) => '<button type="button" class="genre-option" data-genre-option="' + escape(item) + '">' + escape(item) + '</button>').join('') + '</div></div>';
  const defaultMode = allowFormal ? 'formal60' : 'manual';
  const regularModes = [
    ...(allowFormal ? [['formal20', '计划写作 · 20 章'], ['formal60', '计划写作 · 60 章'], ['formal80', '计划写作 · 80 章']] : []),
    ...(allowTrial ? [[trialDirectory, '开发试用档 · ' + trialCount + ' 章']] : []),
  ];
  const migrationModes = allowFormal ? MIGRATION_CHOICE_LIST : [];
  const migrationOption = ([value, label]) => '<label class="mode-option-migration"><input type="radio" name="mode" value="' + escape(value) + '"' + (value === defaultMode ? ' checked' : '') + '><span>' + escape(label) + '</span></label>';
  const modeOption = ([value, label], extraClass = '') => '<label class="mode-option' + extraClass + '"><input type="radio" name="mode" value="' + escape(value) + '"' + (value === defaultMode ? ' checked' : '') + '><span>' + escape(label) + '</span></label>';
  const migrationField = migrationModes.length
    ? '<div class="mode-migration" data-migration-modes><span class="mode-special-title">参考旧书写新书</span><div class="mode-list">' + migrationModes.map((item) => migrationOption([item.value, item.label])).join('') + '</div><div class="mig-create-hints" data-migration-hints hidden><span class="mode-special-hint">从旧书 TXT 中整理出故事结构，再按你确认的新题材和新书设定写一本新书；不是逐章换名或简单改写。</span><span class="mode-special-hint mode-migration-cost" data-migration-cost-hint>「遵循旧书规模」章数随原稿；调用次数、耗时与费用更高（解析原稿后给出估算）。</span></div></div>'
    : '';
  const modeField = !book && (allowFormal || allowTrial)
    ? '<fieldset class="mode-options"><legend>建项方式</legend><div class="mode-list">' + regularModes.map((item) => modeOption(item)).join('') + '</div><div class="mode-special"><span class="mode-special-title">特殊规格</span>' + modeOption(['manual', '自由写作'], ' mode-option-special') + '<span class="mode-special-hint">不走准备批次，章节自己加</span></div>' + migrationField + '</fieldset>'
    : '';
  const premisePresets = premiseOptions.map((item) => '<button type="button" class="premise-preset" data-premise-option="' + escape(item) + '"><span class="sr-only">推荐预设：</span><span class="preset-text">' + escape(item) + '</span><span class="preset-state">已填入</span></button>').join('');
  const premiseBlock = formal ? '<div class="premise-block" data-formal hidden><label>' + premiseFieldLabel + '<textarea name="premise" rows="3" aria-describedby="premise-preset-hint"></textarea></label><section class="premise-presets" aria-labelledby="premise-preset-title"><div class="preset-head"><span class="preset-badge" id="premise-preset-title">推荐预设</span><span class="preset-hint" id="premise-preset-hint">点一句填入，可修改</span></div><div class="preset-list" role="group" aria-labelledby="premise-preset-title" aria-describedby="premise-preset-hint">' + premisePresets + '</div></section></div>' : '';
  const guideBlock = formal ? '<aside class="create-ext" aria-labelledby="ext-title" data-formal hidden><h3 class="ext-title" id="ext-title">扩展项</h3><label class="ext-field">全书写作指导<textarea name="guide" rows="6"></textarea></label></aside>' : '';
  const materialField = book ? '' : '<div class="material-entry">'
    + '<label class="material-switch"><input type="checkbox" name="materialEnabled" value="1"><span>使用已有内容</span></label>'
    + '<div class="material-panel" data-material-panel hidden>'
    + '<fieldset class="material-kinds"><legend>已有内容类型</legend><div class="material-kind-list">' + MATERIAL_KIND_VALUES.map((value) => '<label class="material-kind"><input type="radio" name="materialKind" value="' + escape(value) + '"' + (value === 'outline' ? ' checked' : '') + '><span>' + escape(MATERIAL_KINDS[value]) + '</span></label>').join('') + '</div></fieldset>'
    + '<fieldset class="material-usage" data-material-usage hidden><legend>已有正文用法</legend><div class="material-usage-list">' + MATERIAL_USAGE_VALUES.map((value) => '<label class="material-usage-option"><input type="radio" name="materialUsage" value="' + escape(value) + '"' + (value === 'continuation' ? ' checked' : '') + '><span>' + escape(MATERIAL_USAGES[value]) + '</span></label>').join('') + '</div></fieldset>'
    + '<p class="material-kind-hint" data-material-kind-hint>粘贴内容后自动识别类型作为建议，可修改；单作品只保留一份素材。</p>'
    + '<label class="material-text-field">粘贴内容<textarea name="materialText" rows="5" placeholder="粘贴小说大纲、已有正文或剧本；只在本机保存一份只读素材。"></textarea></label>'
    + '<p class="material-stats" data-material-stats aria-live="polite">尚未粘贴内容。</p>'
    + '<div class="material-issues" data-material-issues></div>'
    + '<div class="material-preview" data-material-preview></div>'
    + '<label class="material-summary-field">可选摘要（不超过 6 KiB）<textarea name="materialSummary" rows="2" placeholder="可留空；长素材按批次发送作者摘要与相关片段"></textarea></label>'
    + '<label class="material-check" data-material-usage-row hidden><input type="checkbox" name="materialUsageAck" value="1"><span data-material-ack-text>我知道，已有正文会作为作品的一部分，后续章节从正文之后接着续写。</span></label>'
    + '<label class="material-check" data-material-warning-row hidden><input type="checkbox" name="materialWarningAck" value="1"><span>内容含替换字符或疑似乱码，我已检查，仍按当前内容保存。</span></label>'
    + '<p class="material-note" data-material-note></p>'
    + '</div>'
    + '</div>';
  const basics = field('书名', 'title', book?.title ?? '', 'required maxlength="80"') + genreField + modeField + materialField;
  const materialReadonly = book?.material?.kind === 'manuscript'
    ? '<p class="material-note" data-material-readonly>作品素材：已有正文 · 用法：' + escape(materialUsageLabel(resolveMaterialUsage(book.material, isFormal(book)))) + '（新建作品时确定，只能查看）</p>'
    : '';
  const contents = book
    ? basics + materialReadonly + memo('内容简介', 'intro', book.intro) + memo(premiseFieldLabel, 'premise', book.premise) + memo('全书写作指导', 'guide', book.guide)
    : '<div class="create-grid"><div class="create-main">' + basics + premiseBlock + '</div>' + guideBlock + '</div>';
  // 错误提示固定在操作栏上方的 .dialog-foot；这个隐藏占位只用于让 showDialog 渲染该页脚。
  const fixedErrorSlot = '<span hidden></span>';
  showDialog(book ? '编辑作品' : '新建作品', contents,
    (values) => {
      const title = requireText(values, 'title', '书名');
      const genre = values.get('genre').trim();
      if (book) {
        const details = { title, genre, intro: values.get('intro').trim(), guide: values.get('guide').trim() };
        if (values.has('premise')) details.premise = values.get('premise').trim();
        Object.assign(book, details);
        return '作品信息已更新';
      }
      const mode = values.get('mode');
      const material = values.get('materialEnabled') === '1' ? materialFromValues(values) : null;
      if (allowFormal && isMigrationChoice(mode)) {
        return addProject(migrationProject({ title, genre: values.get('genre')?.trim() ?? '', intro: '', guide: '' }, mode));
      }
      if (allowFormal && Object.hasOwn(formalModes, mode)) {
        const guide = values.get('guide')?.trim() ?? '';
        const created = formalProject({
          title, genre: requireText(values, 'genre', '题材'), intro: '', guide, premise: requireText(values, 'premise', premiseFieldLabel),
        }, mode);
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
    }, undefined, book ? '' : fixedErrorSlot);
}
