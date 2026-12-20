import { isFormal, nextFormalBatch, batchLabels, validateFormalPlan, formalCanDraft } from '../project/formal-production.js';
import { trialDirectory } from '../project/trial-production.js';

// 向导语料是模板，不调模型：一句「做什么」、一句「为什么现在做」，只读作品状态。
const why = {
  story: '人物、关系和世界设定都由它长出来，后面分卷、按剧情分段和每章写作安排都要用它。',
  world: '分卷、按剧情分段和每章写作安排都要引用这些人物与规则，缺了它们只能靠猜。',
  timeline: '事件与伏笔决定每章「谁知道什么」，每章写作安排要按它排先后。',
  volumes: '卷先定下每段的起止与高潮位置，分段和每章写作安排才落得下去。',
  segments: '每段定下每 20 章一块的走向与情绪，每章写作安排才有依据。',
  outlines: '一章一份安排，正文就按它写；缺一章壳子，后面就少一环。',
};

const number = (book, chapter) => book.chapters.indexOf(chapter) + 1;
const unwritten = (book) => book.chapters.every((chapter) => !chapter.body.trim());

function reviewStep(book) {
  const chapter = book.chapters.find((item) => item.pendingDraft);
  if (!chapter) return null;
  return { key: 'review:' + chapter.id,
    text: '现在审第 ' + number(book, chapter) + ' 章的待审稿：核对后通过审阅或退回重写。\n为什么现在审：每章通过审阅后才会成为下一章的事实依据；攒着不审，后面的章就没有可靠的前提。' };
}

function formalStep(book) {
  const p = book.production;
  if (!formalCanDraft(book)) {
    const batch = nextFormalBatch(book);
    if (batch && p.usedCalls >= p.callLimit) return { key: 'plan:limit',
      text: '准备的 AI 使用次数已经用完（' + p.usedCalls + '/' + p.callLimit + '），还能接着做的批次已经点不动了。\n为什么先说这个：这是计划好的次数上限，用完就停；已经保存的候选不会丢。' };
    if (batch) {
      const label = batch.kind === 'outlines'
        ? '「' + batchLabels.outlines + '」第 ' + (batch.start + 1) + '–' + batch.end + ' 章'
        : '「' + batchLabels[batch.kind] + '」';
      return { key: 'batch:' + batch.kind + ':' + (batch.start ?? ''), text: '现在先做：准备' + label + '。\n为什么先做它：' + why[batch.kind] };
    }
    const errors = validateFormalPlan(book);
    if (errors.length) return { key: 'plan:fix',
      text: '筹备内容还不能应用：「写作准备」列了 ' + errors.length + ' 处缺项。\n先按提示补齐或用当前资料重新生成；六类齐备并通过校验后会自动应用。' };
    return { key: 'plan:apply', text: '准备内容已保存；请到「写作准备」查看并继续，六类齐备并通过校验后会自动应用，正文才能按章生成。' };
  }
  const rechecks = book.chapters.filter((chapter) => chapter.recheck?.some((item) => item.hard));
  if (rechecks.length) {
    const chapter = rechecks[0], row = chapter.recheck.find((item) => item.hard);
    return { key: 'recheck:' + chapter.id,
      text: '先处理需重核的第 ' + number(book, chapter) + ' 章（阻塞）：' + row.reason + '\n为什么先说它：后面的章会引用这一章，带着冲突往下写会把问题传下去。' };
  }
  const review = reviewStep(book);
  if (review) return review;
  if (book.chapters.every((chapter) => chapter.state === '已完成')) return { key: 'done',
    text: '主干已经走完：全书章节都已通过审阅。\n接下来只剩续篇（追加章节并生成续篇每章写作安排）或收尾整理。' };
  const next = book.chapters.find((chapter) => chapter.state !== '已完成'), n = number(book, next);
  return { key: 'write:' + next.id,
    text: '可以开写第 ' + n + ' 章：每章写作安排都在这一章里。\n为什么现在写：' + (n === 1 ? '写作计划刚应用，依据最齐' : '前 ' + (n - 1) + ' 章已通过审阅，事实依据齐了') + '；生成后先进入待审稿，通过审阅由你决定。' };
}

function manualStep(book) {
  const review = reviewStep(book);
  if (review) return review;
  if (!book.chapters.length) return { key: 'manual:chapter',
    text: '先建第一章：点顶部「正文」，新建第一章并写清这一章要发生什么。\n为什么先建壳子：正文按每章写作安排写，先有壳子才好往里填，后面补资料也不乱。' };
  if (unwritten(book) && !book.entries?.length) return { key: 'manual:prepare',
    text: '先把基本内容补齐：在「写作准备」的「故事资料」里写清主要人物、关系和世界设定。\n为什么先做它：人物和规则是每章的依据；基本内容立住了，正文随时可以基于它重写。' };
  return null;
}

// 只读作品与模型状态，返回当前该走的一步；判断不了（模型检查中、试用档自动跑）就不说话。
export function guideStep(book, model, { desktop = false } = {}) {
  if (!book || model?.mode === 'loading') return null;
  if (book.production?.mode === trialDirectory) return null;
  if (desktop && model?.mode !== 'live') return { key: 'model',
    text: '先确认模型设置可用：点右上角的模型按钮，填入本机密钥或登录云端。\n为什么先做它：准备批次和每章正文都要用 AI；模型没通，后面的准备落不了地。' };
  return isFormal(book) ? formalStep(book) : manualStep(book);
}

// 主干的同一步只念一次：session 记的是上次说过的步，不是作品数据。
export function announceGuide(session, step) {
  if (!step || session.guide === step.key) return '';
  session.guide = step.key;
  return step.text;
}
