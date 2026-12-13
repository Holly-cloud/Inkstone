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

export function projectPage(book, { formal = '', rulesOpen } = {}) {
  const bootstrap = canBootstrap(book);
  const edit = style => button('编辑作品', 'edit-project', { style });
  const intro = book.intro?.trim();
  const outline = book.chapters.filter(chapter => chapter.beat?.trim()).length;
  const rules = ruleItems(book).length;
  const enabled = enabledRuleTexts(book).length;
  const open = (label, value) => button(label, 'navigate', { value, style: 'toolbar' });
  // 名称—状态是 dt/dd 的键值对，操作放在 dd 里，屏幕阅读器才读得出对应关系。
  const row = (label, text, actions = '') => `<div class="prep-row"><dt>${label}</dt><dd><span class="prep-value">${text}</span>${actions ? '<span class="prep-actions">' + actions + '</span>' : ''}</dd></div>`;
  return `<div class="page preparation-page">
    <header class="prep-header"><div><p>${escape(book.title)} · ${escape(book.genre || '暂无题材')}</p><h1 id="preparation-heading" tabindex="-1">写作准备</h1></div>${button('AI 助手', 'dock', { value: 'assistant', style: 'toolbar' })}</header>
    ${formal ? '' : `<section class="prep-section prep-next" aria-labelledby="prep-next-heading"><h2 id="prep-next-heading">下一步</h2><p>${!intro ? '先在「编辑作品」里填写简介。' : bootstrap ? '用现有作品信息生成起步方案，审阅后再写入。' : !book.chapters.length ? '在「大纲」规划开篇，或到「正文」新建章节。' : '核对下方资料和规则，准备好后进入「正文」。'}</p>${!intro ? edit('primary') : bootstrap ? button('生成起步方案', 'ai-bootstrap', { style: 'primary' }) : button('前往正文', 'navigate', { value: 'write', style: 'primary' })}</section>`}
    <section class="prep-section" aria-labelledby="prep-basics"><div class="prep-heading"><h2 id="prep-basics">作品与规则</h2>${formal || intro ? edit('toolbar') : ''}</div><dl>
      ${row('内容简介', intro ? escape(book.intro) : '暂无', button('AI 润色', 'ai-intro', { style: 'toolbar' }) + (!intro && bootstrap ? button('生成起步方案', 'ai-bootstrap', { style: 'toolbar' }) : ''))}
      ${row(premiseLabel, escape(book.premise || '暂无'))}
      ${row('全书创作指导', escape(book.guide || '暂无'))}
      ${row('写作规则', rules ? '已启用 ' + enabled + ' / ' + rules + ' 条' : '暂无', button('写作规则', 'dock', { value: 'rules', style: 'toolbar rules-button', pressed: rulesOpen }))}
    </dl></section>
    <section class="prep-section" aria-labelledby="prep-library"><h2 id="prep-library">故事资料</h2><dl>
      ${row('故事设定', book.entries.length ? book.entries.length + ' 条设定 · ' + (book.relations?.length ?? 0) + ' 条关系' : '暂无', open('打开资料', 'library'))}
      ${row('伏笔', book.threads.length ? book.threads.length + ' 条伏笔' : '暂无', open('打开伏笔', 'threads'))}
      ${row('剧情大纲', outline ? outline + ' 章已有大纲' : '暂无', open('打开大纲', 'outline'))}
    </dl></section>
    ${formal}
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
