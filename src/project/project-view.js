import { escape, button } from '../shared/ui/dom.js';
import { field, memo, requireText, select } from '../shared/ui/fields.js';
import { enabledRuleTexts, ruleItems } from '../writing-rules/rules-model.mjs';
import { trialCount, trialDirectory, trialProject } from './trial-production.js';
import { formalProject, formalModes, formalCallLimits, formalPreparationCalls } from './formal-production.js';
import { canBootstrap } from './project-model.js';
import { id } from '../chapters/chapter-model.js';

// 选项名的标准是只看名字就知道会得到什么，所以按「会发生什么」而不是实现方式取名。
export const startPreparationLabel = '启动筹备';
export const nextPreparationLabel = '准备下一批';
export const modeHint = (mode) => Object.hasOwn(formalModes, mode) ? `创建后打开「写作准备」。「${startPreparationLabel}」连续执行，「${nextPreparationLabel}」只执行一批；连续筹备全部通过校验后自动放行。` : mode === 'manual' ? '直接建一本空书，章节随时加，AI 帮你写正文。' : '';
// 调用上限旁的参照数字来自 formal-production 的真实批次序列。
export const formalCallHint = (mode, limit) => `${formalModes[mode]} 章大约需要 ${formalPreparationCalls(mode)} 次准备` + (Number.isInteger(limit) && limit > 0 ? `，当前上限 ${limit} 次。` : '。');

const premiseLabel = '故事主线与结局';

export function projectPage(book, { formal = null, rulesOpen, group = 'basics' } = {}) {
  const bootstrap = canBootstrap(book);
  const intro = book.intro?.trim(), premise = book.premise?.trim(), guide = book.guide?.trim();
  const outline = book.chapters.filter(chapter => chapter.beat?.trim()).length;
  const entries = book.entries.length, relations = book.relations?.length ?? 0, threads = book.threads.length;
  const rules = ruleItems(book).length, enabled = enabledRuleTexts(book).length;
  const clip = (text, max = 56) => {
    const chars = [...text.replace(/\s+/gu, ' ')];
    return escape(chars.length > max ? chars.slice(0, max).join('') + '…' : chars.join(''));
  };
  const row = (label, text) => `<div class="prep-row"><dt>${label}</dt><dd>${text}</dd></div>`;
  const entry = (label, value) => button(label, 'navigate', { value, style: 'toolbar' });
  const card = (label, summary, rows, actions) => `<article class="prep-card" aria-label="${label}"><p class="prep-summary">${summary}</p>`
    + (rows ? '<dl class="prep-rows">' + rows + '</dl>' : '')
    + (actions ? '<div class="prep-footer">' + actions + '</div>' : '') + '</article>';

  const basicsMissing = [...(!intro ? ['简介'] : []), ...(!premise ? ['主线与结局'] : []), ...(!guide ? ['创作指导'] : [])];
  const libraryMissing = [...(!entries ? ['故事设定'] : []), ...(!threads ? ['伏笔'] : []), ...(!outline ? ['章纲'] : [])];
  // 索引只给一眼能读完的现状：缺哪一项、缺几项；细节留给卡片。
  const missingNote = (labels, done) => !labels.length ? done : '还缺 ' + labels[0] + (labels.length > 1 ? ' 等 ' + labels.length + ' 项' : '');
  const hasPlan = Boolean(formal);

  const basicsCard = card('作品与规则',
    !intro ? '先在「编辑作品」里填写简介，后面的资料才有依据。'
      : basicsMissing.length ? basicsMissing.join('、') + '还没填。'
        : bootstrap ? '作品信息齐了，可以让 AI 起一份起步方案，审阅后再写入。'
          : '简介、主线与结局、创作指导都填了。',
    [intro ? row('内容简介', clip(intro)) : '',
      premise ? row(premiseLabel, clip(premise)) : '',
      guide ? row('全书创作指导', clip(guide)) : '',
      row('写作规则', rules ? '已启用 ' + enabled + ' / ' + rules + ' 条' : '没有启用的规则')].join(''),
    [
      intro ? button('AI 润色', 'ai-intro', { style: 'toolbar' }) : '',
      button('写作规则', 'dock', { value: 'rules', style: 'toolbar rules-button', pressed: rulesOpen }),
      intro ? button('编辑作品', 'edit-project', { style: 'toolbar' }) : button('编辑作品', 'edit-project', { style: 'primary' }),
      intro && bootstrap ? button('生成起步方案', 'ai-bootstrap', { style: 'primary' }) : '',
      intro && !bootstrap && !hasPlan ? button('前往正文', 'navigate', { value: 'write', style: 'primary' }) : '',
    ].join(''));

  const libraryCard = card('故事资料',
    libraryMissing.length ? '还缺' + libraryMissing.join('、') + '。'
      : entries + ' 条设定 · ' + threads + ' 条伏笔 · ' + outline + ' 章章纲。',
    [entries ? row('故事设定', entries + ' 条设定 · ' + relations + ' 条关系') : '',
      threads ? row('伏笔', threads + ' 条') : '',
      outline ? row('剧情大纲', outline + ' 章已有章纲') : ''].join(''),
    [entry('打开资料', 'library'), entry('打开伏笔', 'threads'), entry('打开大纲', 'outline')].join(''));

  const groups = [
    { id: 'basics', label: '作品与规则', note: missingNote(basicsMissing, '已填齐'), todo: basicsMissing.length > 0, html: basicsCard },
    { id: 'library', label: '故事资料', note: missingNote(libraryMissing, '已齐'), todo: libraryMissing.length > 0, html: libraryCard },
    ...(hasPlan ? [
      { id: 'prep', label: '筹备', ...formal.prep },
      { id: 'results', label: '筹备产出', ...formal.results },
    ] : []),
  ];
  // 没选过就按作品类型给个起点：正式档先看筹备，自由档先看作品与规则。
  const shown = groups.find(item => item.id === group) ?? groups.find(item => item.id === (hasPlan ? 'prep' : 'basics')) ?? groups[0];
  return `<div class="page preparation-page">
    <header class="prep-header"><div><h1 id="preparation-heading" tabindex="-1">写作准备</h1><p>${escape(book.title)} · ${escape(book.genre || '暂无题材')}</p></div>${button('AI 助手', 'dock', { value: 'assistant', style: 'toolbar' })}</header>
    <div class="prep-body">
      <nav class="prep-index" aria-label="写作准备分组">${groups.map(item => `<button type="button" class="prep-index-item" data-action="prep-group" data-value="${item.id}"${item.id === shown.id ? ' aria-current="true"' : ''}><span class="prep-dot" data-todo="${item.todo}"></span><span class="prep-index-name">${item.label}</span><span class="prep-index-note">${escape(item.note)}</span></button>`).join('')}</nav>
      <div class="prep-detail">${shown.html}</div>
    </div>
  </div>`;
}

export function editProject(book, { showDialog, addProject, allowTrial, allowFormal }) {
  allowTrial &&= globalThis.zhijianDesktop?.testTransports === true;
  const formal = !book && allowFormal;
  const basics = `${field('书名', 'title', book?.title, 'required maxlength="80"')}${field('题材', 'genre', book?.genre, 'maxlength="60"')}${!book && (allowFormal || allowTrial) ? select('建项方式', 'mode', [['manual', '自由写作（章节自己加）'], ...(allowFormal ? [['formal60','计划写作 · 60 章'], ['formal80','计划写作 · 80 章']] : []), ...(allowTrial ? [[trialDirectory, '开发试用档 · ' + trialCount + ' 章']] : [])], 'manual') : ''}${!book && (allowFormal || allowTrial) ? `<p class="dialog-hint" data-mode-hint>${escape(modeHint('manual'))}</p>` : ''}${formal ? `<div data-formal hidden><label>${premiseLabel}<textarea name="premise" rows="3" aria-describedby="premise-example"></textarea></label><p class="premise-example" id="premise-example">两三句话就够：写清主角和谁对抗、要付出什么代价、最后走到哪。<br>例如：实习记者林岚为了查清洪灾真相，对抗篡改水位记录的市长。她以公开父亲伪造的签名为代价，最终揭开真相，却失去了父亲的信任。</p></div>` : ''}`;
  const settings = book ? `${memo('内容简介', 'intro', book.intro)}${book.premise ? memo(premiseLabel, 'premise', book.premise) : ''}${memo('全书创作指导', 'guide', book.guide)}`
    : `<details class="dialog-more"><summary>更多设置</summary><div class="dialog-more-body">${formal ? `<div data-formal hidden>${field('默认目标字数', 'defaultGoal', '2500', 'type="number" min="1" max="20000"')}${field('调用上限', 'callLimit', formalCallLimits.formal60, 'type="number" min="1" max="' + formalCallLimits.formal60 + '"')}<p class="dialog-hint" data-call-hint></p></div>` : ''}${memo('内容简介', 'intro', '')}${memo('全书创作指导', 'guide', '')}</div></details>`;
  // 建项方式的确认是创建的前置条件，放在按钮上方常驻，不随「更多设置」开合消失。
  const consent = formal ? `<label class="consent" data-formal hidden><input type="checkbox" name="formalConsent"> 我确认素材范围与调用上限（每批校验失败最多重试 1 次）</label><p class="dialog-hint" data-formal hidden>点击「${startPreparationLabel}」或「${nextPreparationLabel}」后会把书名、题材、${premiseLabel}、目标字数和要准备的章号发给模型，不会发正文、其他作品或你的密钥。</p>` : '';
  showDialog(book ? '编辑作品' : '创建作品', basics + settings,
    (values) => {
      const details = { title: requireText(values, 'title', '书名'), genre: values.get('genre').trim(), intro: values.get('intro').trim(), guide: values.get('guide').trim() };
      if (book && values.has('premise')) details.premise = values.get('premise').trim();
      if (book) Object.assign(book, details);
      else {
        const mode = values.get('mode');
        if (allowFormal && Object.hasOwn(formalModes, mode)) {
          const defaultGoal = Number(values.get('defaultGoal')), callLimit = Number(values.get('callLimit'));
          if (!values.has('formalConsent')) throw new Error('请确认素材范围与调用上限。');
          if (!Number.isInteger(defaultGoal) || defaultGoal < 1 || defaultGoal > 20000 || !Number.isInteger(callLimit) || callLimit < 1 || callLimit > formalCallLimits[mode]) throw new Error('请检查目标字数和调用上限（本档最多 ' + formalCallLimits[mode] + ' 次）。');
          return addProject(formalProject({ ...details, genre: requireText(values, 'genre', '题材'), premise: requireText(values, 'premise', premiseLabel), defaultGoal, callLimit }, mode));
        }
        const newBook = allowTrial && values.get('mode') === trialDirectory ? trialProject(details) : { ...details, id: id(), chapters: [], entries: [], relations: [], threads: [] };
        return addProject(newBook);
      }
      return '作品信息已更新';
    }, undefined, consent);
}
