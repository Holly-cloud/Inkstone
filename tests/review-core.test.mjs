import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Engine, createEmptyState, normalizeState } from '../src/review/core/engine.mjs';
import { splitParagraphs, splitSentences, detectTitle } from '../src/review/core/text.mjs';
import { diffText } from '../src/review/core/diff.mjs';
import { validateProposalOutput, reasonCitesConstraint } from '../src/review/core/proposal.mjs';
import { buildRevisionInput } from '../src/review/core/revision-input.mjs';
import { PROVIDERS, getProvider, listProviders } from '../src/review/core/provider.mjs';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const sample01 = fs.readFileSync(path.join(here, 'fixtures', '第01章-雾港来信.txt'), 'utf8');
const sample00 = fs.readFileSync(path.join(here, 'fixtures', '第00章-潮汐表.txt'), 'utf8');

function makeEngine() {
  const engine = new Engine(createEmptyState());
  engine.importChapter({ title: '第一章 潮汐表', text: sample00, stripFirstLine: true, source: 'file' });
  engine.importChapter({ title: '第二章 雾港来信', text: sample01, stripFirstLine: true, source: 'file' });
  return engine;
}

function chapterOf(engine) {
  return engine.state.chapters.find((c) => c.id === engine.state.currentChapterId);
}

function texts(engine) {
  return chapterOf(engine).paragraphs.map((p) => p.text);
}

function annotationOf(engine, id) {
  return engine.state.annotations.find((a) => a.id === id);
}

function proposalOf(engine, id) {
  return engine.state.proposals.find((p) => p.id === id);
}

test('切段：空行优先，没有空行时按行切', () => {
  assert.equal(splitParagraphs('甲。\n\n乙。\n\n丙。').length, 3);
  assert.equal(splitParagraphs('甲。\n乙。\n丙。').length, 3);
  assert.equal(splitParagraphs('   \n  ').length, 0);
  assert.equal(detectTitle('第二章 雾港来信\n正文'), '第二章 雾港来信');
  assert.equal(detectTitle('正文开头\n第二行'), null);
});

test('句子切分保留偏移', () => {
  const sents = splitSentences('甲。乙！丙？');
  assert.deepEqual(sents.map((s) => s.text), ['甲。', '乙！', '丙？']);
  assert.equal(sents[1].start, 2);
});

test('导入：段落有稳定 id，重复导入不影响已有章节', () => {
  const engine = makeEngine();
  const first = chapterOf(engine);
  const idsBefore = first.paragraphs.map((p) => p.id);
  engine.importChapter({ title: '第三章', text: '新的一章。\n\n第二段。' });
  assert.deepEqual(first.paragraphs.map((p) => p.id), idsBefore);
  assert.equal(chapterOf(engine).paragraphs.length, 2);
  const allIds = engine.state.chapters.flatMap((c) => c.paragraphs.map((p) => p.id));
  assert.equal(new Set(allIds).size, allIds.length);
  assert.equal(allIds.length, 13);
});

test('批注必填规则：说明是唯一必填项，类型与严重度是可选标签', () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[1].id;
  const other = engine.state.chapters[0];

  assert.throws(() => engine.createAnnotation({ startParaId: p, endParaId: p }), /写一句说明再保存/);
  assert.throws(() => engine.createAnnotation({ type: 'emotion', startParaId: p, endParaId: p, note: '   ' }), /写一句说明再保存/);
  assert.throws(() => engine.createAnnotation({ type: '没有这个类型', startParaId: p, endParaId: p, note: '说明' }), /问题类型无效/);
  assert.throws(() => engine.createAnnotation({ startParaId: p, endParaId: p, note: '说明', severity: '灾难' }), /严重度无效/);

  // 只写一句说明就能存：类型、严重度、角色、引用、设定都是空的。
  const plain = annotationOf(engine, engine.createAnnotation({ startParaId: p, endParaId: p, note: '这里读起来别扭' }).annotationId);
  assert.equal(plain.type, null);
  assert.equal(plain.severity, null);
  assert.equal(plain.note, '这里读起来别扭');
  assert.equal(plain.characterId, null);
  assert.equal(plain.reference, null);
  assert.equal(plain.settingRef, null);

  // 补充项填了才校验：引用必须同时给章节和段落，且不能引用本章。
  assert.throws(
    () => engine.createAnnotation({ startParaId: p, endParaId: p, note: '说明', reference: { chapterId: chapter.id, paraId: p } }),
    /必须引用其他章节/
  );
  assert.throws(
    () => engine.createAnnotation({ startParaId: p, endParaId: p, note: '说明', reference: { chapterId: other.id } }),
    /引用要同时选章节和段落/
  );
  assert.ok(engine.createAnnotation({ type: 'character', startParaId: p, endParaId: p, note: '性格没稳住' }).annotationId);
  assert.ok(
    engine.createAnnotation({
      type: 'continuity',
      startParaId: p,
      endParaId: p,
      note: '和前一章对不上',
      reference: { chapterId: other.id, paraId: other.paragraphs[2].id }
    }).annotationId
  );
  const fact = annotationOf(
    engine,
    engine.createAnnotation({ type: 'fact', startParaId: p, endParaId: p, note: '和设定冲突', settingRef: { text: '设定：雨季一场要下足七天。' } }).annotationId
  );
  assert.equal(fact.settingRef.text, '设定：雨季一场要下足七天。');
});
test('焦点选区只是提示：必须落在锚定段落内，不参与锚点', () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p1 = chapter.paragraphs[0].id;
  const p2 = chapter.paragraphs[1].id;
  assert.throws(
    () => engine.createAnnotation({ note: '测试批注', type: 'emotion', startParaId: p1, endParaId: p1, focus: { text: '她的心里非常难过' } }),
    /焦点选区必须落在锚定段落内/
  );
  const created = engine.createAnnotation({ note: '测试批注',
    type: 'emotion',
    startParaId: p2,
    endParaId: p2,
    focus: { text: '她的心里非常难过' }
  });
  const ann = annotationOf(engine, created.annotationId);
  assert.deepEqual(Object.keys(ann.fingerprints), [p2]);
  assert.equal(ann.focus.paraId, p2);
});

test('生成提案：正文一字不变，产出只进暂存区', async () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[1].id;
  const before = texts(engine);
  const created = engine.createAnnotation({ type: 'emotion', startParaId: p, endParaId: p, note: '情绪太直白' });
  const generated = await engine.generateProposal({ annotationId: created.annotationId });
  assert.equal(generated.blocked, false);
  assert.deepEqual(texts(engine), before);

  const prop = proposalOf(engine, generated.proposalId);
  assert.equal(prop.changes.length, 1);
  assert.equal(prop.changes[0].kind, 'primary');
  assert.notEqual(prop.changes[0].after, prop.changes[0].before);
  assert.match(prop.changes[0].reason, /批注 ann-1（情绪不对）/);
  assert.match(prop.changes[0].reason, /情绪太直白/);
  assert.deepEqual(prop.impact.primary, [p]);
  assert.equal(prop.impact.collateral.length, 0);
  assert.equal(annotationOf(engine, created.annotationId).status, 'proposed');
});

test('接受即写入，修订记录字段齐全，可撤销', async () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[1].id;
  const before = texts(engine);
  const created = engine.createAnnotation({ note: '测试批注', type: 'emotion', startParaId: p, endParaId: p });
  const generated = await engine.generateProposal({ annotationId: created.annotationId });
  const prop = proposalOf(engine, generated.proposalId);
  const chg = prop.changes[0];

  const accepted = engine.acceptChange({ proposalId: prop.id, changeId: chg.id });
  const after = texts(engine);
  assert.notDeepEqual(after, before);
  assert.equal(after[1], chg.after);

  const rev = engine.state.revisions.find((r) => r.id === accepted.revisionId);
  assert.equal(rev.kind, 'accept');
  assert.equal(rev.annotationId, created.annotationId);
  assert.equal(rev.proposalId, prop.id);
  assert.equal(rev.before, chg.before);
  assert.equal(rev.after, chg.after);
  assert.equal(rev.decision, 'accepted');
  assert.ok(rev.reason.length > 0);
  assert.ok(rev.at);
  assert.equal(annotationOf(engine, created.annotationId).status, 'accepted');

  engine.undoRevision({ revisionId: rev.id });
  assert.deepEqual(texts(engine), before);
  assert.equal(prop.changes[0].decision, 'pending');
  assert.equal(rev.undone, true);
  assert.equal(annotationOf(engine, created.annotationId).status, 'proposed');
  assert.ok(engine.state.revisions.some((r) => r.kind === 'undo-accept' && r.undoOf === rev.id));
});

test('拒绝不动正文，理由进入下一次修订的输入；拒绝可撤销', async () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[1].id;
  const before = texts(engine);
  const created = engine.createAnnotation({ note: '测试批注', type: 'emotion', startParaId: p, endParaId: p });
  const generated = await engine.generateProposal({ annotationId: created.annotationId });
  const prop = proposalOf(engine, generated.proposalId);
  const rejected = engine.rejectChange({ proposalId: prop.id, changeId: prop.changes[0].id, reason: '动作太夸张了' });

  assert.deepEqual(texts(engine), before);
  const ann = annotationOf(engine, created.annotationId);
  assert.equal(ann.status, 'rejected');

  const input = buildRevisionInput(engine.state, ann);
  assert.equal(input.history.length, 1);
  assert.equal(input.history[0].changes[0].rejectReason, '动作太夸张了');

  const second = await engine.generateProposal({ annotationId: ann.id });
  const prop2 = proposalOf(engine, second.proposalId);
  assert.equal(prop2.input.history[0].changes[0].rejectReason, '动作太夸张了');
  assert.deepEqual(texts(engine), before);

  engine.undoRevision({ revisionId: rejected.revisionId });
  assert.equal(prop.changes[0].decision, 'pending');
  assert.equal(ann.status, 'proposed');
});

test('连带修改：transition 带 1 段连带，单独接受，单独拒绝', async () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[4].id;
  const next = chapter.paragraphs[5].id;
  const before = texts(engine);
  const created = engine.createAnnotation({ type: 'transition', startParaId: p, endParaId: p, note: '从码头到杂货铺跳得太快' });
  const generated = await engine.generateProposal({ annotationId: created.annotationId });
  const prop = proposalOf(engine, generated.proposalId);

  assert.equal(prop.changes.length, 2);
  assert.deepEqual(prop.impact.primary, [p]);
  assert.deepEqual(prop.impact.collateral, [next]);

  const primary = prop.changes.find((c) => c.kind === 'primary');
  const collateral = prop.changes.find((c) => c.kind === 'collateral');
  engine.acceptChange({ proposalId: prop.id, changeId: primary.id });

  const mid = texts(engine);
  assert.notEqual(mid[4], before[4]);
  assert.equal(mid[5], before[5], '连带段落在接受前不变');
  assert.equal(collateral.decision, 'pending');

  engine.rejectChange({ proposalId: prop.id, changeId: collateral.id, reason: '下一段不需要衔接词' });
  assert.equal(texts(engine)[5], before[5]);
  assert.equal(annotationOf(engine, created.annotationId).status, 'accepted');
});

test('全部接受必须二次确认', async () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[4].id;
  const before = texts(engine);
  const created = engine.createAnnotation({ note: '测试批注', type: 'transition', startParaId: p, endParaId: p });
  const generated = await engine.generateProposal({ annotationId: created.annotationId });
  assert.throws(() => engine.acceptAll({ proposalId: generated.proposalId }), /二次确认/);
  assert.throws(() => engine.acceptAll({ proposalId: generated.proposalId, confirmed: false }), /二次确认/);
  assert.deepEqual(texts(engine), before);

  const res = engine.acceptAll({ proposalId: generated.proposalId, confirmed: true });
  assert.equal(res.accepted.length, 2);
  assert.notDeepEqual(texts(engine), before);
});

test('连带上限：超出前后各 1 段的输出不落成改动，只给说明', () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[3].id;
  const created = engine.createAnnotation({ type: 'transition', startParaId: p, endParaId: p, note: '测试' });
  const ann = annotationOf(engine, created.annotationId);
  const input = buildRevisionInput(engine.state, ann);

  const far = chapter.paragraphs[6];
  const reasonA = '批注 ' + ann.id + '（场景切换太突然）说明「测试」；改写本段。';
  const reasonB = '批注 ' + ann.id + '（场景切换太突然）说明「测试」；改写远处。';
  const output = {
    changes: [
      { paraId: p, before: chapter.paragraphs[3].text, after: '改过的段落。', reason: reasonA },
      { paraId: far.id, before: far.text, after: '远处的改动。', reason: reasonB }
    ],
    impact: { primary: [p], collateral: [far.id], summary: '' }
  };
  const check = validateProposalOutput(output, input, chapter);
  assert.equal(check.ok, true);
  assert.equal(check.normalized.changes.length, 0);
  assert.equal(check.normalized.needsWiderScope, true);
  assert.match(check.normalized.cannotSatisfy, /超出连带上限/);
});

test('理由必须指向具体约束，空话不算', () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[1].id;
  const created = engine.createAnnotation({ type: 'emotion', startParaId: p, endParaId: p, note: '情绪太直白' });
  const input = buildRevisionInput(engine.state, annotationOf(engine, created.annotationId));

  assert.equal(reasonCitesConstraint('更自然。', input), false);
  assert.equal(reasonCitesConstraint('读起来更顺。', input), false);
  assert.equal(reasonCitesConstraint('这里更好', input), false);
  const good = '批注 ' + created.annotationId + '（情绪不对）说明「情绪太直白」；把情绪词换成动作。';
  assert.equal(reasonCitesConstraint(good, input), true);
});

test('原文改动后指纹不匹配的批注进入 stale，提案失效，不会错位套用', async () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[1].id;
  const created = engine.createAnnotation({ note: '测试批注', type: 'emotion', startParaId: p, endParaId: p });
  const generated = await engine.generateProposal({ annotationId: created.annotationId });
  const prop = proposalOf(engine, generated.proposalId);
  const before = texts(engine);
  const edited = before[1] + '她把信纸捏得更紧。';

  engine.editParagraph({ paraId: p, text: edited });

  const ann = annotationOf(engine, created.annotationId);
  assert.equal(ann.status, 'stale');
  assert.match(ann.staleReason, /指纹不匹配/);
  assert.equal(prop.invalidated, true);
  assert.throws(() => engine.acceptChange({ proposalId: prop.id, changeId: prop.changes[0].id }), /提案已失效/);
  await assert.rejects(() => engine.generateProposal({ annotationId: ann.id }), /重新定位/);
  assert.equal(texts(engine)[1], edited);

  engine.relocateAnnotation({ annotationId: ann.id, startParaId: p, endParaId: p });
  assert.equal(ann.status, 'open');
  assert.equal(ann.staleReason, null);
});

test('接受一条提案会让同一段落上的其他批注失效', async () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[1].id;
  const a1 = engine.createAnnotation({ note: '测试批注', type: 'emotion', startParaId: p, endParaId: p }).annotationId;
  const a2 = engine.createAnnotation({ note: '测试批注', type: 'style', startParaId: p, endParaId: p }).annotationId;
  const g1 = await engine.generateProposal({ annotationId: a1 });
  const g2 = await engine.generateProposal({ annotationId: a2 });
  const prop1 = proposalOf(engine, g1.proposalId);
  const prop2 = proposalOf(engine, g2.proposalId);

  engine.acceptChange({ proposalId: prop1.id, changeId: prop1.changes[0].id });

  assert.equal(annotationOf(engine, a2).status, 'stale');
  assert.equal(prop2.invalidated, true);
  assert.throws(() => engine.acceptChange({ proposalId: prop2.id, changeId: prop2.changes[0].id }), /提案已失效/);
});

test('撤销接受后，原先因此失效的批注恢复可处理', async () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[1].id;
  const before = texts(engine);
  const a1 = engine.createAnnotation({ note: '测试批注', type: 'emotion', startParaId: p, endParaId: p }).annotationId;
  const a2 = engine.createAnnotation({ note: '测试批注', type: 'style', startParaId: p, endParaId: p }).annotationId;
  const g1 = await engine.generateProposal({ annotationId: a1 });
  const g2 = await engine.generateProposal({ annotationId: a2 });
  const prop1 = proposalOf(engine, g1.proposalId);
  const prop2 = proposalOf(engine, g2.proposalId);
  const accepted = engine.acceptChange({ proposalId: prop1.id, changeId: prop1.changes[0].id });
  assert.equal(annotationOf(engine, a2).status, 'stale');

  engine.undoRevision({ revisionId: accepted.revisionId });
  assert.deepEqual(texts(engine), before);
  assert.equal(annotationOf(engine, a2).status, 'proposed');
  assert.equal(prop2.invalidated, false);
});

test('锁定边界：已锁定段落不给出改动', async () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[0].id;
  engine.setParagraphFinalized({ paraId: p, finalized: true });
  const created = engine.createAnnotation({ note: '测试批注', type: 'style', startParaId: p, endParaId: p });
  const generated = await engine.generateProposal({ annotationId: created.annotationId });
  assert.equal(generated.blocked, true);
  const prop = proposalOf(engine, generated.proposalId);
  assert.equal(prop.changes.length, 0);
  assert.match(prop.cannotSatisfy, /已锁定/);
  assert.equal(annotationOf(engine, created.annotationId).status, 'open');
});

test('章节锁定打快照，锁定后不能再改；回滚恢复正文', async () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const pPending = chapter.paragraphs[7].id;
  const pAccepted = chapter.paragraphs[0].id;

  // 一条已被接受的修订（之后用来验证锁定后不能撤销）
  const done = engine.createAnnotation({ note: '测试批注', type: 'logic', startParaId: pAccepted, endParaId: pAccepted });
  const doneProposal = proposalOf(engine, (await engine.generateProposal({ annotationId: done.annotationId })).proposalId);
  const accepted = engine.acceptChange({ proposalId: doneProposal.id, changeId: doneProposal.changes[0].id });

  // 一条还挂着的提案（锁定时应失效）
  const pending = engine.createAnnotation({ note: '测试批注', type: 'style', startParaId: pPending, endParaId: pPending });
  const pendingProposal = proposalOf(engine, (await engine.generateProposal({ annotationId: pending.annotationId })).proposalId);

  const beforeFinalize = texts(engine);
  const snapshot = engine.createSnapshot({ label: '第一次锁定' });
  assert.ok(chapter.finalizedAt);
  assert.ok(chapter.paragraphs.every((x) => x.finalized));
  assert.equal(pendingProposal.invalidated, true);
  assert.equal(pendingProposal.invalidatedBy, 'finalized');
  assert.throws(() => engine.editParagraph({ paraId: pPending, text: '改一句。' }), /已锁定/);
  assert.throws(() => engine.acceptChange({ proposalId: pendingProposal.id, changeId: pendingProposal.changes[0].id }), /已锁定/);
  assert.throws(() => engine.undoRevision({ revisionId: accepted.revisionId }), /已锁定/);
  assert.deepEqual(texts(engine), beforeFinalize);

  engine.rollbackSnapshot({ snapshotId: snapshot.snapshotId });
  assert.equal(chapter.finalizedAt, null);
  assert.deepEqual(texts(engine), beforeFinalize);
  assert.ok(engine.state.revisions.some((r) => r.kind === 'rollback' && r.snapshotId === snapshot.snapshotId));
});

test('锁定时挂着的提案失效；回滚后恢复可处理', async () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[7].id;
  const before = texts(engine);
  const created = engine.createAnnotation({ note: '测试批注', type: 'style', startParaId: p, endParaId: p });
  const generated = await engine.generateProposal({ annotationId: created.annotationId });
  const prop = proposalOf(engine, generated.proposalId);

  const snapshot = engine.createSnapshot({ label: '回滚测试' });
  assert.equal(prop.invalidated, true);
  assert.equal(prop.invalidatedBy, 'finalized');
  assert.equal(annotationOf(engine, created.annotationId).status, 'open');

  engine.rollbackSnapshot({ snapshotId: snapshot.snapshotId });
  assert.equal(prop.invalidated, false);
  assert.equal(annotationOf(engine, created.annotationId).status, 'proposed');
  assert.deepEqual(texts(engine), before);

  engine.acceptChange({ proposalId: prop.id, changeId: prop.changes[0].id });
  assert.notEqual(texts(engine)[7], before[7]);
});

test('段落组锚点：起止段落都记指纹，组内任一段被改整条失效', async () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const a = chapter.paragraphs[3].id;
  const b = chapter.paragraphs[4].id;
  const created = engine.createAnnotation({ note: '测试批注', type: 'pace', startParaId: a, endParaId: b });
  const ann = annotationOf(engine, created.annotationId);
  assert.equal(ann.startParaId, a);
  assert.equal(ann.endParaId, b);
  assert.deepEqual(Object.keys(ann.fingerprints).sort(), [a, b].sort());

  engine.editParagraph({ paraId: b, text: chapter.paragraphs[4].text + '灯又亮了一盏。' });
  assert.equal(ann.status, 'stale');
  assert.match(ann.staleReason, new RegExp(b));

  engine.relocateAnnotation({ annotationId: ann.id, startParaId: a, endParaId: b });
  assert.equal(ann.status, 'open');
  assert.deepEqual(Object.keys(ann.fingerprints).sort(), [a, b].sort());

  const generated = await engine.generateProposal({ annotationId: ann.id });
  const prop = proposalOf(engine, generated.proposalId);
  assert.equal(prop.changes.length, 1);
  assert.equal(prop.changes[0].paraId, a, '组内只改第一段，其余段落不动');
  assert.deepEqual(prop.impact.primary, [a]);
});

test('修订输入：带上下文、被引用原文、锁定边界与留位字段', () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const other = engine.state.chapters[0];
  const created = engine.createAnnotation({ note: '测试批注',
    type: 'continuity',
    startParaId: chapter.paragraphs[1].id,
    endParaId: chapter.paragraphs[1].id,
    reference: { chapterId: other.id, paraId: other.paragraphs[2].id }
  });
  const input = buildRevisionInput(engine.state, annotationOf(engine, created.annotationId));

  assert.equal(input.target.length, 1);
  assert.equal(input.context.before.length, 1);
  assert.equal(input.context.after.length, 2);
  assert.equal(input.referencedExcerpt.text, other.paragraphs[2].text);
  assert.equal(input.chapterContract, null);
  assert.deepEqual(input.characterCards, []);
  assert.equal(input.finalizedBoundary.draftParaIds.length, chapter.paragraphs.length);
  assert.equal(input.history.length, 0);
});

test('continuity 提案引用被引用章节原文', async () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const other = engine.state.chapters[0];
  const created = engine.createAnnotation({ note: '测试批注',
    type: 'continuity',
    startParaId: chapter.paragraphs[1].id,
    endParaId: chapter.paragraphs[1].id,
    reference: { chapterId: other.id, paraId: other.paragraphs[2].id }
  });
  const generated = await engine.generateProposal({ annotationId: created.annotationId });
  const prop = proposalOf(engine, generated.proposalId);
  assert.equal(prop.changes.length, 1);
  assert.match(prop.changes[0].reason, /第一章 潮汐表/);
  assert.match(prop.changes[0].reason, /那个雨夜被人借走/);
});

test('provider：首版只有假实现可用，真模型只有占位且不读配置', async () => {
  const list = listProviders();
  assert.equal(list.filter((x) => x.available).length, 1);
  assert.equal(list.find((x) => x.available).id, 'fake');
  const notWired = getProvider('openai-compatible');
  assert.equal(notWired.available, false);
  await assert.rejects(() => notWired.generateRevision({}), /首版未接真模型/);

  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[1].id;
  const created = engine.createAnnotation({ note: '测试批注', type: 'emotion', startParaId: p, endParaId: p });
  engine.setProvider({ providerId: 'openai-compatible' });
  const before = texts(engine);
  await assert.rejects(() => engine.generateProposal({ annotationId: created.annotationId }), /首版未接真模型/);
  assert.deepEqual(texts(engine), before);
  assert.equal(engine.state.proposals.length, 0);
  assert.equal(Object.keys(PROVIDERS).length, 2);
});

test('diff：片段能拼回原文和修订后文本', () => {
  const before = '她的心里非常难过，仿佛有什么东西在胸口慢慢塌下去。';
  const after = '她的喉咙像被什么堵住，仿佛有什么东西在胸口慢慢塌下去。';
  const ops = diffText(before, after);
  assert.equal(ops.filter((o) => o.type !== 'insert').map((o) => o.text).join(''), before);
  assert.equal(ops.filter((o) => o.type !== 'delete').map((o) => o.text).join(''), after);
  assert.ok(ops.some((o) => o.type === 'delete'));
  assert.ok(ops.some((o) => o.type === 'insert'));
});

test('状态可序列化后重建，视图一致', async () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[1].id;
  const created = engine.createAnnotation({ note: '测试批注', type: 'emotion', startParaId: p, endParaId: p });
  await engine.generateProposal({ annotationId: created.annotationId });
  const restored = new Engine(normalizeState(JSON.parse(JSON.stringify(engine.state))));
  assert.deepEqual(restored.getViewState(), engine.getViewState());
});

test('人工删句与改字都进修订记录，并让锚定批注失效', () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[3].id;
  const created = engine.createAnnotation({ note: '测试批注', type: 'pace', startParaId: p, endParaId: p });
  const before = texts(engine);
  engine.deleteSentence({ paraId: p, sentenceIndex: 0 });
  assert.notEqual(texts(engine)[3], before[3]);
  assert.equal(annotationOf(engine, created.annotationId).status, 'stale');
  const hand = engine.state.revisions.filter((r) => r.kind === 'hand-edit');
  assert.equal(hand.length, 1);
  assert.equal(hand[0].reason, '人工删句');
  assert.throws(() => engine.undoRevision({ revisionId: hand[0].id }), /只有接受或拒绝的记录可以撤销/);
});

test('事后改字段：类型与严重度可设置也可清空，锚点与状态不动', () => {
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const p = chapter.paragraphs[1].id;
  const created = engine.createAnnotation({ startParaId: p, endParaId: p, note: '先随手写一句' });
  const ann = annotationOf(engine, created.annotationId);
  const fingerprints = JSON.stringify(ann.fingerprints);

  engine.updateAnnotation({ annotationId: ann.id, note: '改过说明', type: 'style', severity: 'blocker' });
  assert.equal(ann.type, 'style');
  assert.equal(ann.severity, 'blocker');
  assert.equal(ann.note, '改过说明');
  assert.equal(ann.status, 'open');
  assert.equal(JSON.stringify(ann.fingerprints), fingerprints);

  engine.updateAnnotation({ annotationId: ann.id, note: '改过说明', type: '', severity: '' });
  assert.equal(ann.type, null);
  assert.equal(ann.severity, null);

  assert.throws(() => engine.updateAnnotation({ annotationId: ann.id, note: '' }), /写一句说明再保存/);
  assert.throws(() => engine.updateAnnotation({ annotationId: ann.id, note: '说明', type: '瞎写' }), /问题类型无效/);
});

test('老批注不做迁移：类型、严重度、角色、引用、设定照常读出来', () => {
  // 旧库里的批注：类型与严重度必有值，说明可能为空。
  const engine = makeEngine();
  const chapter = chapterOf(engine);
  const other = engine.state.chapters[0];
  const legacy = {
    id: 'ann-legacy',
    chapterId: chapter.id,
    startParaId: chapter.paragraphs[1].id,
    endParaId: chapter.paragraphs[1].id,
    fingerprints: { [chapter.paragraphs[1].id]: 'legacy' },
    focus: null,
    type: 'character',
    severity: 'major',
    author: 'human',
    note: '',
    characterId: 'lin',
    reference: { chapterId: other.id, paraId: other.paragraphs[2].id },
    settingRef: { text: '旧设定原文' },
    status: 'open',
    staleReason: null,
    stalePrevStatus: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  };
  engine.state.annotations.push(legacy);

  const view = engine.getViewState().annotations.find((a) => a.id === legacy.id);
  assert.equal(view.type, 'character');
  assert.equal(view.severity, 'major');
  assert.equal(view.characterId, 'lin');
  assert.equal(view.referenceView.chapterTitle, other.title);
  assert.equal(view.settingRef.text, '旧设定原文');

  engine.updateAnnotation({
    annotationId: legacy.id,
    note: '补一句说明',
    type: 'character',
    severity: 'minor',
    characterId: 'lin',
    reference: { chapterId: other.id, paraId: other.paragraphs[2].id },
    settingRef: { text: '旧设定原文' }
  });
  const edited = engine.getViewState().annotations.find((a) => a.id === legacy.id);
  assert.equal(edited.note, '补一句说明');
  assert.equal(edited.severity, 'minor');
  assert.equal(edited.referenceView.paraId, other.paragraphs[2].id);
});
