import { makeChapter } from '../../src/chapters/chapter-model.js';
import { formalProject } from '../../src/project/formal-production.js';

// 合成小样：单章、两个人物/设定条目；不读写任何用户作品或数据目录。
function releasedBook() {
  const chapter = {
    ...makeChapter('雾港的旧账'), id: 'c0', goal: 1300, planVersion: 1, povId: 'lead',
    beat: '许灯在船行旧账里发现少了一页，去问守夜的老人。',
    writingBrief: '开场写雾港清晨，许灯核对账页，发现缺页后没有声张。',
  };
  const entries = [
    { id: 'lead', group: '人物', name: '许灯', label: '记账人', description: '在潮门港替船行记账的年轻人，做事仔细，不爱多话。' },
    { id: 'port', group: '世界观', name: '潮门港', label: '', description: '终年起雾的河口港。' },
  ];
  const plan = {
    planVersion: 1, status: 'confirmed', segments: [],
    outlines: [{ id: 'c0', day: 1, placeId: 'port', povId: 'lead', mustDeliver: '发现账本缺了一页', hold: '缺页是谁撕的暂且不提', actions: [] }],
  };
  const book = {
    id: 'live-book', title: '雾港旧账', genre: '悬疑',
    premise: '记账人许灯在旧账里发现缺页，沿线索查下去。', intro: '',
    guide: '叙事克制，多用动作和对白推进，少用比喻。',
    chapters: [chapter], entries, threads: [], relations: [], facts: [], rules: { items: [] },
    production: { mode: 'formal60', targetCount: 60, defaultGoal: 2500, phase: 'ready', planVersion: 1, plan, writingBatch: null },
  };
  return { book, chapter };
}

export function formalChapterBook() {
  return releasedBook();
}

export function assistantPausedBook() {
  const { book, chapter } = releasedBook();
  book.production.phase = 'writing';
  book.production.writingBatch = {
    id: 'batch-live', planVersion: 1, chapterIds: [chapter.id], cursor: 0, state: 'paused',
    parts: [], usedCalls: 1, callLimit: 10, chapterUsed: 1, perChapterLimit: 10,
  };
  return { book, chapter };
}

export function prepareBook() {
  return formalProject({
    title: '雾港旧账', genre: '悬疑',
    premise: '记账人许灯在船行旧账里发现少了一页，循着线索查清旧事。',
    defaultGoal: 2500,
  }, 'formal60');
}
