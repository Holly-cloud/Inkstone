// 量测整库快照式保存的延迟：长篇夹具（80 章 × 40 段）+ 审阅数据。
// 用法：npm run measure:save    结果只打印，不写任何项目文件；SQLite 写在系统临时目录。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore } from '../../src/desktop/storage/store.mjs';
import { openReview } from '../../src/review/bridge.mjs';
import { fingerprint } from '../../src/review/core/ids.mjs';

const CHAPTERS = 80;
const PARAGRAPHS = 40;
const RUNS = 20;
const SENTENCE = '雾是从海上来的，但最先消失的是街灯。林岚站在轮渡的甲板上，看着岸边那排昏黄的光一盏一盏退进灰白里。';

function makeChapter(index) {
  const paragraphs = Array.from({ length: PARAGRAPHS }, (_, position) => ({
    id: 'p-' + index + '-' + position,
    text: '第' + (index + 1) + '章第' + (position + 1) + '段：' + SENTENCE,
    finalized: false
  }));
  const body = paragraphs.map((para) => para.text).join('\n\n');
  return {
    id: 'c-' + index,
    title: '第 ' + (index + 1) + ' 章',
    state: index < 60 ? '已完成' : '写作中',
    goal: 3000,
    beat: '章纲：林岚回到雾港。',
    body,
    version: 1,
    referenceIds: ['lin'],
    history: [],
    writingBrief: '',
    paragraphs,
    paragraphsBodyHash: fingerprint(body)
  };
}

function makeReview(chapters) {
  const annotations = [];
  const proposals = [];
  const revisions = [];
  for (let index = 0; index < 400; index++) {
    const chapter = chapters[index % chapters.length];
    const para = chapter.paragraphs[index % PARAGRAPHS];
    const annotationId = 'ann-' + (index + 1);
    annotations.push({
      id: annotationId, chapterId: chapter.id, startParaId: para.id, endParaId: para.id,
      fingerprints: { [para.id]: fingerprint(para.text) }, focus: null, type: 'style', severity: 'major', author: 'human',
      note: '这一段收尾太像 AI 写的', characterId: null, reference: null, settingRef: null, status: 'open', staleReason: null, stalePrevStatus: null,
      createdAt: '2026-12-08T00:00:00.000Z', updatedAt: '2026-12-08T00:00:00.000Z'
    });
  }
  for (let index = 0; index < 100; index++) {
    const annotation = annotations[index];
    const chapter = chapters.find((item) => item.id === annotation.chapterId);
    const para = chapter.paragraphs.find((item) => item.id === annotation.startParaId);
    const proposalId = 'prop-' + (index + 1);
    proposals.push({
      id: proposalId, annotationId: annotation.id, chapterId: chapter.id, createdAt: '2026-12-08T00:00:00.000Z', providerId: 'zhijian',
      input: {
        version: 1,
        annotation: { id: annotation.id, type: 'style', severity: 'major', note: annotation.note, focus: null, characterId: null, reference: null, settingRef: null },
        chapter: { id: chapter.id, title: chapter.title, finalizedAt: null },
        target: [{ id: para.id, text: para.text }],
        context: { before: chapter.paragraphs.slice(0, 2), after: chapter.paragraphs.slice(3, 5) },
        referencedExcerpt: null, settingText: null,
        chapterContract: { state: chapter.state, goal: chapter.goal, beat: chapter.beat, writingBrief: '', pov: null },
        characterCards: [], sceneBrief: { characters: [], relations: [], facts: [] },
        finalizedBoundary: { finalizedParaIds: [], draftParaIds: chapter.paragraphs.map((item) => item.id) },
        limits: { maxCollateralBefore: 1, maxCollateralAfter: 1, contextSize: 2 },
        history: []
      },
      changes: [{ id: 'chg-' + (index + 1), paraId: para.id, kind: 'primary', before: para.text, after: para.text + '她没有回头。', reason: '批注 ' + annotation.id + '（文风或 AI 味）说明「这一段收尾太像 AI 写的」；删掉模板化的收尾。', decision: 'pending', decidedAt: null, rejectReason: null }],
      impact: { primary: [para.id], collateral: [], summary: '主改 1 段' },
      cannotSatisfy: null, needsWiderScope: false, invalidated: false, invalidatedBy: null, invalidatedReason: null
    });
    revisions.push({
      id: 'rev-' + (index + 1), at: '2026-12-08T00:00:00.000Z', kind: 'accept', decision: 'accepted', chapterId: chapter.id,
      annotationId: annotation.id, proposalId, changeId: 'chg-' + (index + 1), paraId: para.id, before: para.text, after: para.text + '她没有回头。',
      reason: '批注 ' + annotation.id + '（文风或 AI 味）说明「这一段收尾太像 AI 写的」；删掉模板化的收尾。', providerId: 'zhijian', snapshotId: null, undoOf: null, undone: false, undoneAt: null
    });
  }
  return { version: 1, counters: { para: 4000, ann: 400, prop: 100, rev: 100, snap: 0, chg: 100 }, annotations, proposals, revisions, snapshots: [], settings: { provider: 'zhijian' } };
}

const chapters = Array.from({ length: CHAPTERS }, (_, index) => makeChapter(index));
const project = {
  id: 'long', title: '长篇夹具', genre: '悬疑', intro: '简介', guide: '指导',
  chapters, entries: [{ id: 'lin', group: '人物', name: '林岚', label: '', description: '制图师' }], relations: [], threads: [],
  facts: [], review: makeReview(chapters)
};
const db = { projects: [project], projectId: project.id, chapterId: chapters[0].id };

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhijian-measure-'));
const store = openStore(path.join(dir, 'measure.sqlite'));
let revision = 0;

const stringify = [];
const put = [];
let size = 0;
for (let run = 0; run < RUNS; run++) {
  const t0 = performance.now();
  const snapshot = JSON.stringify(db);
  const t1 = performance.now();
  revision = store.putSnapshot(snapshot, revision);
  const t2 = performance.now();
  size = Buffer.byteLength(snapshot);
  stringify.push(t1 - t0);
  put.push(t2 - t1);
}
store.close();

const openFirst = performance.now();
openReview(db, chapters[0].id);
const openFirstMs = performance.now() - openFirst;
const openLast = performance.now();
openReview(db, chapters[CHAPTERS - 1].id);
const openLastMs = performance.now() - openLast;

const chars = chapters.reduce((sum, chapter) => sum + chapter.body.length, 0);
console.log('夹具：' + CHAPTERS + ' 章 × ' + PARAGRAPHS + ' 段，正文 ' + chars.toLocaleString('zh-CN') + ' 字；批注 ' + project.review.annotations.length + '、提案 ' + project.review.proposals.length + '、修订记录 ' + project.review.revisions.length);
console.log('快照大小：' + (size / 1024 / 1024).toFixed(2) + ' MB');
console.log('JSON.stringify（渲染进程）：中位 ' + median(stringify).toFixed(1) + ' ms，最大 ' + Math.max(...stringify).toFixed(1) + ' ms');
console.log('putSnapshot（主进程：解析 + 校验 + 写 SQLite）：中位 ' + median(put).toFixed(1) + ' ms，最大 ' + Math.max(...put).toFixed(1) + ' ms');
console.log('合计保存延迟（不含 IPC 传输）：中位 ' + (median(stringify) + median(put)).toFixed(1) + ' ms');
console.log('进入审阅（派生校验 + 生成视图）：第 1 章 ' + openFirstMs.toFixed(1) + ' ms，第 ' + CHAPTERS + ' 章 ' + openLastMs.toFixed(1) + ' ms');
