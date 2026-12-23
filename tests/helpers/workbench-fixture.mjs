import { makeChapter } from '../../src/chapters/chapter-model.js';
import { buildPlannedHandoffs } from '../../src/project/formal-writing.js';

export function formationTestBook({ formal = true, migration = false } = {}) {
  const chapters = ['c0', 'c1', 'c2'].map((id, i) => ({
    ...makeChapter('记录 ' + (i + 1)), id, goal: 2000, planVersion: 1,
    beat: '第' + (i + 1) + '章剧情：追查旧档案', writingBrief: '写得克制，保持限知视角',
    povId: 'lead', referenceIds: ['port'],
    planMeta: { relativeTime: i + 2, placeId: 'port', threadIds: ['t1'], mustDeliver: '找到旧记录', hold: '暂不揭示真相', actions: [{ actorId: 'lead', action: '翻看账本', cause: '寻找线索' }] },
  }));
  chapters[0].body = '线索就在账本里。她翻到最后一页。';
  chapters[0].state = '已完成';
  chapters[0].version = 1;
  const initialEntries = [
    { id: 'lead', group: '人物', name: '林晚', label: '主角', description: '夜班抄写员，习惯把问题拆成小事问。', character: { anchor: '先观察再开口', voice: '短句少比喻', arc: '从回避到主动追问' } },
    { id: 'zhou', group: '人物', name: '老周', label: '关键配角', description: '开杂货铺的旧邻居。', character: { anchor: '嘴上嫌麻烦', voice: '语速慢', arc: '旁观到站队' } },
    { id: 'port', group: '世界观', name: '雾港', label: '地点', description: '终年多雾的旧港。' },
  ];
  const initialRelations = [{ id: 'rel1', from: 'zhou', to: 'lead', label: '照看', description: '旧邻居照看林晚' }];
  const plan = {
    planVersion: 1, status: 'confirmed', kind: 'initial',
    outlines: chapters.map((c, i) => ({ id: c.id, title: c.title, beat: c.beat, writingBrief: c.writingBrief, povId: 'lead', placeId: 'port', day: i + 2,
      mustDeliver: '找到旧记录', hold: '暂不揭示真相', actions: [{ actorId: 'lead', action: '翻看账本', cause: '寻找线索' }], referenceIds: ['port'], threadIds: ['t1'], segmentId: 'seg1' })),
    story: { proposition: '真相与代价', conflict: '林晚必须查清旧案', stakes: '失去信任', opening: '收到旧信', turningPoint: '发现伪造', climax: '当面对质', ending: '公开真相', looseEnds: [] },
    world: { entries: initialEntries, relations: initialRelations },
    timeline: { events: [{ chapterId: 'c0', day: 2, event: '林晚翻看账本', subjectIds: ['lead'] }], threads: [{ id: 't1', title: '旧账本的缺页', clue: '缺页边缘有盐粒', secret: '父亲藏起了那一页', setupId: 'c0', payoffId: 'c1', closureIntent: 'close' }] },
    volumes: [{ id: 'v1', title: '第一卷', function: '开篇', firstChapterId: 'c0', lastChapterId: 'c2', coreEvent: '旧案浮出', entryState: '平静', exitState: '起疑', payoff: '线索出现', wordRange: { min: 1000, max: 9000 } }],
    segments: [{ id: 'seg1', title: '第一段', firstChapterId: 'c0', lastChapterId: 'c2', goal: '立住悬念', turn: '线索断裂', entryState: '起因', exitState: '悬念', readerExpectation: '想知道真相', openNow: [], holdNow: [], arc: [{ chapterId: 'c1', tension: '爆发', emotion: '紧', intensity: 6 }] }],
  };
  const book = {
    id: 'wb-book', title: '雾港来信', genre: '悬疑', intro: '旧信引出的旧案', guide: '保持限知视角', premise: '林晚查清父亲失踪真相', updatedAt: new Date().toISOString(),
    chapters, entries: structuredClone(initialEntries), relations: structuredClone(initialRelations), threads: structuredClone(plan.timeline.threads),
    facts: [{ id: 'f1', chapterId: 'c0', revision: 1, kind: '物品', claim: '账本缺了一页', quote: '线索就在账本里', scope: '不限视角', knownBy: [], subjectIds: [], threadId: '' }],
    rules: { items: [{ id: 'r1', text: '规则一', enabled: true }, { id: 'r2', text: '停用规则', enabled: false }] },
    techniques: { enabled: true, cards: [{ id: 'k1', title: '悬疑场景', type: '场景', status: 'ready', enabled: true, logic: { emotion: ['紧'], rhythm: ['收紧'] } }] },
  };
  if (formal) {
    book.production = { mode: 'formal20', targetCount: 3, defaultGoal: 2000, phase: 'writing', planVersion: 1, sessionState: 'idle', callLimit: 30, usedCalls: 9, pendingPlan: null, plan };
    plan.handoffs = buildPlannedHandoffs(book, plan);
  }
  let migrationInfo = null;
  if (migration) {
    const confirmedAt = '2026-12-18T00:00:00.000Z';
    book.migration = {
      version: 1, source: { sourceId: 'src-1', fileName: '归潮.txt', sha256: 'abc', chapterCount: 3, charCount: 1200, copyState: 'kept' },
      profile: { version: 2, hash: 'prof-hash', confirmedAt, structure: { segments: [{ id: 's1', role: '开篇', function: '建立旧案', turn: '线索', sourceRange: [1, 3] }] }, rhythm: { chapters: [] }, payoffChains: [], roleSlots: [], knowledge: { gaps: [] } },
      analysis: { state: 'done', usedCalls: 4 },
      confirmedMapping: { confirmedAt, profileHash: 'prof-hash', mappingVersion: 1, newGenre: '悬疑', premise: '新书主线', strategy: '保留旧书的起伏与回报',
        chapterTargets: [{ chapterId: 'c0', chapterIndex: 1, sourceRange: [1, 3], function: '推进', role: '开篇', tension: '爆发', emotion: '紧', intensity: 6, hookOut: '旧账本的缺页', payoffTypes: ['悬念'], compressed: false }] },
    };
    migrationInfo = { migration: book.migration, migrationLive: true };
  }
  return { book, ...(migrationInfo ?? {}), plan };
}
