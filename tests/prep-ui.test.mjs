import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProject } from '../src/project/formal-production.js';
import { prepDrawerContent } from '../src/project/prep-drawer.js';
import { migrationRailGroup } from '../src/book-migration/migration-view.js';

function planBook() {
  const book = formalProject({ title: '抽屉测试', genre: '悬疑', premise: '选择的代价' }, 'formal20');
  book.production.pendingPlan = {
    id: 'c', status: 'draft', basePlanVersion: 0,
    story: { proposition: '许灯必须决定是否承担越权代价', conflict: '说服宁舟延后闭港', stakes: '错过潮窗', opening: '发现半枚印章', turningPoint: '拒绝签章', climax: '合开潮门', ending: '失联船返港', closed: true, looseEnds: [{ intent: 'carry', text: '航标员去向未定' }] },
    world: { entries: [{ id: 'lead', group: '人物', name: '许灯', description: '港务抄写员' }, { id: 'port', group: '世界观', name: '潮门港', description: '开闸须双人签章' }], relations: [{ id: 'duty', from: 'lead', to: 'port', label: '值守', description: '前期互相监督' }] },
    timeline: { events: [{ chapterId: book.chapters[0].id, day: 2, event: '核对旧印', subjectIds: ['lead'] }], threads: [{ id: 'stamp', title: '缺失的第二枚印章', setupId: book.chapters[0].id, payoffId: book.chapters[0].id, clue: '印痕只剩半边', secret: '航标员保留了另一半', closureIntent: 'close' }] },
    outlines: book.chapters.map((chapter, index) => ({ id: chapter.id, day: index + 1, title: chapter.title, beat: '第 ' + (index + 1) + ' 章剧情', writingBrief: '写作提示', mustDeliver: '本章重点', hold: '暂不揭示', povId: 'lead', placeId: 'port', actions: [] })),
  };
  return book;
}

test('准备详情抽屉：故事字段、条目、关系、事件、伏笔与每章安排可读且只在抽屉展开', () => {
  const book = planBook();
  const story = prepDrawerContent(book, { type: 'story-field', field: 'proposition' });
  assert.equal(story.eyebrow, '生成结果 · 故事主线');
  assert.equal(story.title, '核心主题');
  assert.match(story.html, /许灯必须决定是否承担越权代价/u);
  const entry = prepDrawerContent(book, { type: 'world-entry', entryId: 'lead' });
  assert.equal(entry.eyebrow, '生成结果 · 人物与世界设定 · 人物');
  assert.equal(entry.title, '许灯');
  assert.match(entry.html, /港务抄写员/u);
  const relations = prepDrawerContent(book, { type: 'world-relations' });
  assert.match(relations.title, /人物关系 · 1 条/u);
  assert.match(relations.html, /前期互相监督/u);
  const event = prepDrawerContent(book, { type: 'timeline-event', eventIndex: 0 });
  assert.match(event.title, /第 2 天 · 第 1 章/u);
  assert.match(event.html, /核对旧印/u);
  const threads = prepDrawerContent(book, { type: 'timeline-threads' });
  assert.match(threads.html, /缺失的第二枚印章/u);
  assert.match(threads.html, /航标员保留了另一半/u);
  const outline = prepDrawerContent(book, { type: 'outline', outlineId: book.chapters[0].id });
  assert.match(outline.eyebrow, /每章写作安排 · 写作计划 第 0 版（已可使用）/u);
  assert.match(outline.title, /第 1 章/u);
  assert.match(outline.html, /本章重点.*暂不揭示/su);
});

test('参考旧书详情抽屉：旧书结构分区、段落和完整新书设定按新术语呈现', () => {
  const book = formalProject({ title: '旧书抽屉' }, 'formal20');
  const vm = {
    profile: {
      structure: { segments: [{ id: 'seg-1', sourceRange: [1, 10], role: '开端', function: '主角被低估', turn: '公开验证' }] },
      rhythm: { chapters: [] }, payoffChains: [], roleSlots: [], knowledge: { gaps: [] },
    },
    chapters: [{ index: 0, title: '第一章', words: 100 }],
  };
  const blueprint = prepDrawerContent(book, { type: 'blueprint', section: 'segments' }, { migrationVm: vm });
  assert.equal(blueprint.title, '旧书结构 · 按剧情分段');
  assert.match(blueprint.eyebrow, /参考旧书写新书 · 分析旧书 · 已确认内容（只能查看）/u);
  assert.match(blueprint.html, /主角被低估/u);
  const seg = prepDrawerContent(book, { type: 'seg', index: 0 }, { migrationVm: vm });
  assert.match(seg.title, /seg-1 · 开端/u);
  const chapters = prepDrawerContent(book, { type: 'chapters' }, { migrationVm: vm });
  assert.match(chapters.title, /章节清单 · 1 章/u);
  book.migration = {
    confirmedMapping: {
      mappingVersion: 2, confirmedAt: '2026-12-19T00:00:00.000Z', profileHash: 'abc123',
      newGenre: '奇幻', premise: '记忆修复师复原契约', worldDirection: '以记忆为代价', protagonist: '抄录员', characters: '务实克制', forbidden: '旧势力', strategy: '守住节奏与爽点位',
      reconstruction: { worldRules: ['力量要付记忆'], conflict: '总署篡改记录', solutions: '公开校验', costs: '失去记忆', consequences: '总署追查', characters: [{ slotId: 'role-1', name: '沈砚', motivation: '查旧案', obstacle: '失忆', arc: '主动对抗' }], payoffDesign: [{ chainId: 'p1', setup: '质疑', pressure: '验印', payoff: '复原', upgrade: '禁档' }], notes: '' },
      chapterTargets: [{ chapterIndex: 1, sourceRange: [1, 2], role: '开端', function: '主角登场', tension: '推进', emotion: '紧', hookIn: '悬念', hookOut: '反转', payoffTypes: ['验证'], intensity: 7 }],
    },
    mapping: { version: 2 },
  };
  const plan = prepDrawerContent(book, { type: 'mapping-plan' });
  assert.equal(plan.title, '完整新书设定 · 第 2 版');
  assert.match(plan.html, /主要冲突.*总署篡改记录/su);
  const payoffs = prepDrawerContent(book, { type: 'mapping-payoffs' });
  assert.equal(payoffs.title, '读者期待与回报 · 1 条');
  const targets = prepDrawerContent(book, { type: 'mapping-targets' });
  assert.equal(targets.title, '每章写作安排 · 1 章');
  assert.match(targets.html, /旧书第 1–2 章/u);
  const rail = migrationRailGroup({ stage: 'analyzed', planLocked: false, production: { targetCount: 20 } });
  assert.equal(rail.label, '参考旧书写新书');
  assert.equal(rail.badge, '待设定');
  assert.equal(rail.detail, '旧书结构已确认，等待新书设定');
});
