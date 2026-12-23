import { failureError } from '../src/model-access/failures.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeChapter } from '../src/chapters/chapter-model.js';
import { formalWritingInput, writingFingerprint, PROSE_REPAIR_ROUNDS } from '../src/project/formal-writing.js';
import { formalProject, formalCallLimits, formalModes, formalPreparationCalls } from '../src/project/formal-production.js';
import { rangeBudget, runFormalWriting } from '../src/project/formal-writing-queue.js';

const extract = async () => ({ handoffs: [], facts: [] });

function fixture(...goals) {
  const chapters = goals.map((goal, i) => ({ ...makeChapter('章节'), id: 'c' + i, goal, planVersion: 1 }));
  const plan = { planVersion: 1, status: 'confirmed', segments: [], outlines: chapters.map((c, i) => ({
    id: c.id, day: i + 1, placeId: 'port', povId: 'lead', mustDeliver: '找到证据', hold: '暂时保密', actions: [],
  })) };
  const book = { id: 'book', title: '潮门', genre: '悬疑', intro: '', guide: '', chapters, entries: [], threads: [], relations: [], production: { phase: 'ready', planVersion: 1, plan } };
  const { chapterIds, callLimit, perChapterLimit } = rangeBudget(book, null, 'all');
  const batch = book.production.writingBatch = {
    id: 'batch', planVersion: 1, chapterIds, callLimit, perChapterLimit, cursor: 0, state: 'running', usedCalls: 0, chapterUsed: 0, parts: [], rewrite: false,
  };
  return { book, batch, chapters };
}

test('预算包含事实提取，跳过有正文与已完成的章；显式重写可覆盖已完成章', () => {
  const { book, chapters } = fixture(2500, 1250, 1251, 1250, 1250, 1250);
  chapters[1].body = '原正文';
  chapters[3].state = '已完成';
  chapters[5].state = '已完成';
  assert.deepEqual(rangeBudget(book, 'c1', 'range', 2), {
    chapterIds: ['c2'], skippedIds: ['c1'], estimated: 3, perChapterLimit: 10, callLimit: 10,
  });
  assert.deepEqual(rangeBudget(book, 'c2', 'all').skippedIds, ['c1', 'c3', 'c5']);
  assert.deepEqual(rangeBudget(book, 'c1', 'single').chapterIds, []);
  assert.deepEqual(rangeBudget(book, 'c1', 'rewrite', 50).chapterIds, ['c1']);
  assert.deepEqual(rangeBudget(book, 'c5', 'rewrite').chapterIds, ['c5']);
});

test('先保存尝试再发模型，保存半章后可从缺段继续；完成后自动应用正文、自动提取并继续下一章直到完成', async () => {
  const { book, batch, chapters } = fixture(2500, 1000);
  const controller = new AbortController();
  let durable, calls = 0, extracts = 0;
  const usedAt = [1, 2, 4];
  const save = async () => { durable = structuredClone(book); };
  const generate = async request => {
    const saved = durable.production.writingBatch;
    const chapter = durable.chapters[saved.cursor];
    assert.deepEqual(request, { projectId: book.id, batchId: batch.id, attemptId: saved.attempt.id });
    assert.equal(saved.attempt.fingerprint, writingFingerprint(formalWritingInput(durable, chapter, saved)));
    const index = calls++;
    assert.equal(saved.attempt.used, usedAt[index], '提取调用也计入总额度，生成尝试序号跳过提取占用');
    assert.equal(saved.attempt.revision, chapter.version);
    return { text: ['船铃响了，许灯走到门边。', '水漫过苔阶，他把缆绳拉紧。', '雨滴打在船篷上，舟子抬起头。'][index] };
  };
  const extractStub = async request => {
    extracts += 1;
    const saved = durable.production.writingBatch;
    const chapter = durable.chapters.find(item => item.id === request.chapterId);
    assert.equal(request.projectId, book.id);
    assert.equal(chapter.handoffAttempt.id, request.attemptId);
    assert.equal(saved.cursor, chapter.id === 'c0' ? 0 : 1);
    return { handoffs: [], facts: chapter.id === 'c0' ? [{ kind: '物品', claim: '船铃在门边', quote: '船铃响了，许灯走到门边。' }] : [] };
  };
  await runFormalWriting(book, batch, { signal: controller.signal, save, generate, extract: extractStub, onProgress: progress => {
    if (progress.parts.length) controller.abort();
  } });
  assert.equal(batch.state, 'paused');
  assert.deepEqual(batch.parts, ['船铃响了，许灯走到门边。']);
  assert.equal(Object.hasOwn(chapters[0], 'pendingDraft'), false);
  const first = '船铃响了，许灯走到门边。\n\n水漫过苔阶，他把缆绳拉紧。';
  await runFormalWriting(book, batch, { save, generate, extract: extractStub });
  assert.equal(batch.state, 'done', '无错误时批次自动继续到全部完成');
  assert.equal(batch.cursor, 2);
  assert.equal(chapters[0].body, first);
  assert.equal(chapters[0].state, '已完成');
  assert.equal(chapters[1].body, '雨滴打在船篷上，舟子抬起头。');
  assert.equal(chapters[1].state, '已完成');
  assert.equal(extracts, 2, '每章正文应用后自动提取事实与角色状态');
  assert.equal(book.facts?.length, 1);
  assert.equal(book.facts[0].claim, '船铃在门边');
  assert.equal(book.facts[0].chapterId, 'c0');
  assert.equal(chapters[0].handoffAttempt, undefined);
  assert.ok(Array.isArray(chapters[0].writingInputs));
  assert.ok(Array.isArray(chapters[1].writingInputs));
  await save();
  assert.equal(durable.production.writingBatch.state, 'done');
  assert.equal(durable.chapters[0].body, first);
  assert.ok(durable.chapters.every(c => !Object.hasOwn(c, 'pendingDraft') && c.state === '已完成'));
});

test('限流和超时只重试四次，每次有新尝试并扣额度', async () => {
  const { book, batch, chapters } = fixture(2500);
  const ids = [];
  await runFormalWriting(book, batch, { save: async () => {}, generate: async ({ attemptId }) => {
    ids.push(attemptId);
    throw failureError(ids.length === 1 ? 'rate-limit' : 'local-timeout');
  } });
  assert.equal(ids.length, 5);
  assert.equal(new Set(ids).size, 5);
  assert.equal(batch.usedCalls, 5);
  assert.equal(batch.state, 'paused');
  assert.match(batch.reason, /超时/);
  assert.equal(Object.hasOwn(chapters[0], 'pendingDraft'), false);
});

test('重试达到上限即停不扩额，报告无需重试', async () => {
  const { book, batch, chapters } = fixture(1000);
  let calls = 0;
  const save = async () => {};
  await runFormalWriting(book, batch, { save, generate: async () => { calls += 1; throw failureError('rate-limit'); } });
  assert.equal(calls, 5);
  assert.equal(batch.callLimit, 8);
  assert.equal(batch.usedCalls, 5);
  assert.equal(batch.state, 'paused');
  assert.equal(batch.failureCode, 'rate-limit');
  const next = fixture(1000);
  await runFormalWriting(next.book, next.batch, { save, generate: async () => ({ report: '需要作者裁决' }) });
  assert.equal(next.batch.state, 'paused');
  assert.equal(next.batch.usedCalls, 1);
  assert.equal(next.batch.failureCode, 'author-review');
  assert.match(next.batch.reason, /需要作者裁决/);
  assert.equal(Object.hasOwn(chapters[0], 'pendingDraft'), false);
  assert.equal(Object.hasOwn(next.chapters[0], 'pendingDraft'), false);
});

test('形态拦截按本次生成失败处理，在暂停原因里写清具体段落与规则且保留旧正文', async () => {
  const { book, batch, chapters } = fixture(1000);
  chapters[0].body = '原有正文';
  chapters[0].state = '已完成';
  batch.rewrite = true;
  const before = structuredClone(chapters[0]);
  await runFormalWriting(book, batch, { save: async () => {}, generate: async () => ({ text: '他不是来道歉的，是来收账的。' }) });
  assert.equal(batch.state, 'paused');
  assert.equal(batch.failureCode, 'semantic');
  assert.match(batch.reason, /正文第 1 段/);
  assert.match(batch.reason, /不是来道歉的，是来收账的/);
  assert.match(batch.reason, /不是A，是B/);
  assert.match(batch.reason, /此前已保存的章节和检查点仍在/);
  assert.deepEqual(chapters[0], before, '校验不通过不改旧正文');
  assert.equal(Object.hasOwn(chapters[0], 'pendingDraft'), false);
});

test('命中形态校验后只定向改写命中段落，整章复验通过后自动应用并自动提取', async () => {
  const { book, batch, chapters } = fixture(1000);
  const body = '第一段保持原样。\n\n他不是来道歉的，是来收账的。\n\n第三段也保持原样。';
  let durable, repaired = 0, extracted = 0;
  const save = async () => { durable = structuredClone(book); };
  await runFormalWriting(book, batch, {
    save,
    generate: async () => ({ text: body }),
    repair: async request => {
      repaired += 1;
      const saved = durable.production.writingBatch;
      assert.deepEqual(request, { projectId: book.id, batchId: batch.id, attemptId: saved.repair.id });
      assert.equal(saved.repair.round, 1);
      assert.equal(saved.repair.body, body);
      return { paragraphs: [{ paragraph: 1, text: '第一段不应被改。' }, { paragraph: 2, text: '他收起账本，转身往外走。' }] };
    },
    extract: async () => { extracted += 1; return { handoffs: [], facts: [] }; },
  });
  assert.equal(batch.state, 'done');
  assert.equal(repaired, 1);
  assert.equal(extracted, 1);
  assert.equal(batch.usedCalls, 3, '一次生成加一轮修复再加自动提取');
  assert.equal(chapters[0].body, '第一段保持原样。\n\n他收起账本，转身往外走。\n\n第三段也保持原样。');
  assert.equal(chapters[0].state, '已完成');
  assert.equal(Object.hasOwn(chapters[0], 'pendingDraft'), false);
  assert.equal(batch.repair, undefined);
});

test('修复四轮仍不通过就暂停，并完整列出全部未处理项', async () => {
  const { book, batch, chapters } = fixture(1000);
  const body = '第一段。\n\n他不是来道歉的，是来收账的。\n\n他压低声音，声音不大却让屋里静下来。';
  let repaired = 0, extracted = 0;
  await runFormalWriting(book, batch, {
    save: async () => {},
    generate: async () => ({ text: body }),
    repair: async () => {
      repaired += 1;
      return { paragraphs: [{ paragraph: 2, text: '他不是来道歉的，是来收账的。' }, { paragraph: 3, text: '他压低声音，声音不大却让屋里静下来。' }] };
    },
    extract: async () => { extracted += 1; return { handoffs: [], facts: [] }; },
  });
  assert.equal(repaired, 4);
  assert.equal(extracted, 0);
  assert.equal(batch.state, 'paused');
  assert.equal(batch.failureCode, 'semantic');
  assert.equal(batch.usedCalls, 5);
  assert.equal(batch.repair, undefined);
  assert.equal(chapters[0].body, '');
  assert.match(batch.reason, /正文第 2 段/);
  assert.match(batch.reason, /正文第 3 段/);
  assert.match(batch.reason, /不是来道歉的，是来收账的/);
  assert.match(batch.reason, /声音不大却/);
  assert.match(batch.reason, /不是A，是B/);
  assert.match(batch.reason, /音量反差腔/);
  assert.doesNotMatch(batch.reason, /另有 1 条未处理/);
});

test('修复调用计入额度，预留提取位或修复失败都保留真实原因并说明额度', async () => {
  const { book, batch, chapters } = fixture(1000);
  batch.callLimit = 2;
  let repairCalls = 0;
  await runFormalWriting(book, batch, {
    save: async () => {},
    generate: async () => ({ text: '他不是来道歉的，是来收账的。' }),
    repair: async () => { repairCalls += 1; return { paragraphs: [] }; },
  });
  assert.equal(repairCalls, 0);
  assert.equal(batch.usedCalls, 1);
  assert.equal(batch.state, 'paused');
  assert.equal(batch.failureCode, 'semantic');
  assert.match(batch.reason, /正文第 1 段/);
  assert.match(batch.reason, /本批调用额度已用完，请重新发起生成/);
  assert.equal(chapters[0].body, '');
  const failed = fixture(1000);
  await runFormalWriting(failed.book, failed.batch, {
    save: async () => {},
    generate: async () => ({ text: '他不是来道歉的，是来收账的。' }),
    repair: async () => { throw failureError('rate-limit'); },
    extract: async () => assert.fail('修复失败后不应继续提取'),
  });
  assert.equal(failed.batch.state, 'paused');
  assert.equal(failed.batch.failureCode, 'rate-limit');
  assert.equal(failed.batch.usedCalls, 2);
  assert.equal(failed.batch.repair, undefined);
  assert.equal(failed.chapters[0].body, '');
});

test('解析失败保留定位详情；无法再跑时提示重新发起生成', async () => {
  const { book, batch, chapters } = fixture(2500);
  batch.parts = ['上一段正文'];
  batch.usedCalls = 8;
  batch.chapterUsed = 8;
  await runFormalWriting(book, batch, { save: async () => {}, generate: async () => {
    throw Object.assign(failureError('syntax'), { authorDetail: '回包 JSON 语法错误：内容不是完整 JSON（第 1 个字符附近）' });
  } });
  assert.equal(batch.state, 'paused');
  assert.equal(batch.failureCode, 'syntax');
  assert.equal(batch.usedCalls, 9);
  assert.match(batch.reason, /回包 JSON 语法错误：内容不是完整 JSON（第 1 个字符附近）/u);
  assert.match(batch.reason, /此前已保存的章节和检查点仍在/u);
  assert.match(batch.reason, /本批调用额度已用完，请重新发起生成/u);
  assert.equal(chapters[0].body, '');
  const remaining = fixture(1000);
  remaining.batch.usedCalls = remaining.batch.callLimit;
  await runFormalWriting(remaining.book, remaining.batch, { save: async () => {}, generate: async () => assert.fail('额度用完不应再调用') });
  assert.equal(remaining.batch.failureCode, 'budget');
  assert.match(remaining.batch.reason, /重新发起新一批生成/u);
});

test('生成完成后自动提取事实与角色状态并写入资料；提取失败时正文仍保持已应用的最新版并保留重试入口', async () => {
  const { book, batch, chapters } = fixture(1000);
  let extracted = 0;
  await runFormalWriting(book, batch, { save: async () => {}, generate: async () => ({ text: '许灯把登记簿放回柜中。' }), extract: async () => { extracted += 1; return { handoffs: [], facts: [] }; } });
  assert.equal(extracted, 1);
  assert.equal(batch.state, 'done');
  assert.equal(chapters[0].body, '许灯把登记簿放回柜中。');
  assert.equal(chapters[0].state, '已完成');
  assert.equal(chapters[0].confirmedHandoff.revision, chapters[0].version);
  assert.equal(Object.hasOwn(chapters[0], 'pendingDraft'), false);

  const failed = fixture(1000);
  failed.chapters[0].body = '旧正文';
  failed.chapters[0].state = '已完成';
  failed.chapters[0].version = 1;
  failed.batch.rewrite = true;
  const error = Object.assign(failureError('rate-limit'), { authorDetail: '提取时上游 429' });
  await runFormalWriting(failed.book, failed.batch, {
    save: async () => {},
    generate: async () => ({ text: '许灯在港口找到了一份登记簿。' }),
    extract: async () => { throw error; },
  });
  assert.equal(failed.batch.state, 'done', '最后一章提取失败也保持正文已应用并结束本批');
  assert.match(failed.batch.reason, /正文已自动写入，但提取事实与角色状态未完成/);
  assert.equal(failed.chapters[0].body, '许灯在港口找到了一份登记簿。');
  assert.equal(failed.chapters[0].state, '已完成');
  assert.equal(failed.chapters[0].history[0].body, '旧正文');
  assert.equal(failed.chapters[0].handoffAttempt, undefined);
  assert.equal(failed.chapters[0].confirmedHandoff, undefined, '未确认交接，控制台保留重新提取入口');
  assert.equal(Object.hasOwn(failed.chapters[0], 'pendingDraft'), false);
});

test('多章批次中提取失败会保留已应用正文、推进游标并暂停批次，重试不会重新生成该章', async () => {
  const { book, batch, chapters } = fixture(1000, 1000);
  let extracts = 0;
  await runFormalWriting(book, batch, {
    save: async () => {},
    generate: async () => ({ text: '许灯把登记簿放回柜中。' }),
    extract: async () => { extracts += 1; if (extracts === 1) throw failureError('rate-limit', '提取暂时失败'); return { handoffs: [], facts: [] }; },
  });
  assert.equal(batch.state, 'paused');
  assert.equal(batch.cursor, 1, '第一章正文已应用并完成，游标推进到第二章');
  assert.equal(chapters[0].body, '许灯把登记簿放回柜中。');
  assert.equal(chapters[0].state, '已完成');
  assert.equal(Object.hasOwn(chapters[0], 'pendingDraft'), false);
  assert.equal(chapters[1].body, '');
  assert.match(batch.reason, /正文已自动写入，但提取事实与角色状态未完成/);
  let generated = 0;
  await runFormalWriting(book, batch, {
    save: async () => {},
    generate: async () => { generated += 1; return { text: '雨滴打在船篷上，舟子抬起头。' }; },
    extract: async () => ({ handoffs: [], facts: [] }),
  });
  assert.equal(generated, 1, '只继续生成第二章');
  assert.equal(chapters[1].body, '雨滴打在船篷上，舟子抬起头。');
  assert.equal(batch.state, 'done');
});

test('迟到回包不能覆盖变化的章节，也不能改动新批次', async () => {
  const { book, batch, chapters } = fixture(1000);
  const save = async () => {};
  await runFormalWriting(book, batch, { save, generate: async () => {
    chapters[0].body = '作者的新正文';
    chapters[0].version += 1;
    return { text: '过期正文' };
  } });
  assert.equal(chapters[0].body, '作者的新正文');
  assert.equal(Object.hasOwn(chapters[0], 'pendingDraft'), false);
  assert.equal(batch.state, 'paused');
  const next = fixture(1000);
  const replacement = { ...next.batch, id: 'new-batch' };
  await runFormalWriting(next.book, next.batch, { save, generate: async () => {
    next.book.production.writingBatch = replacement;
    return { text: '过期正文' };
  } });
  assert.equal(Object.hasOwn(next.chapters[0], 'pendingDraft'), false);
  assert.equal(replacement.usedCalls, 0);
});

test('重写已完成章节自动替换正本并保留旧稿，随后自动提取', async () => {
  const { book, batch, chapters: [chapter] } = fixture(1000);
  batch.rewrite = true;
  chapter.body = '现有正文';
  chapter.state = '已完成';
  chapter.version = 1;
  let extracted = 0;
  await runFormalWriting(book, batch, { save: async () => {}, generate: async () => ({ text: '许灯在港口找到了一份登记簿。' }), extract: async () => { extracted += 1; return { handoffs: [], facts: [] }; } });
  assert.equal(batch.state, 'done');
  assert.equal(batch.cursor, 1);
  assert.equal(chapter.body, '许灯在港口找到了一份登记簿。');
  assert.equal(chapter.state, '已完成');
  assert.equal(chapter.history[0].body, '现有正文');
  assert.equal(chapter.history[0].label, 'AI 重写前');
  assert.equal(chapter.previousBody, '现有正文');
  assert.equal(extracted, 1);
  assert.equal(Object.hasOwn(chapter, 'pendingDraft'), false);
});

test('跨重启续跑时拒绝已变化的章节输入', async () => {
  const { book, batch } = fixture(2500);
  const controller = new AbortController();
  const save = async () => {};
  await runFormalWriting(book, batch, { signal: controller.signal, save, generate: async () => ({ text: '旧开头' }),
    onProgress: progress => { if (progress.parts.length) controller.abort(); } });
  const restored = structuredClone(book);
  const checkpoint = restored.production.writingBatch;
  restored.production.plan.outlines[0].mustDeliver = '新章尾';
  await runFormalWriting(restored, checkpoint, { save, generate: async () => assert.fail('不应继续调用') });
  assert.deepEqual(checkpoint.parts, ['旧开头']);
  assert.match(checkpoint.reason, /变化/);
  assert.equal(checkpoint.usedCalls, 1);
});

test('保存失败直接抛出，不能再次修改已回退的旧对象', async () => {
  for (const failAt of [1, 2]) {
    const { book, batch } = fixture(1000);
    const error = new Error('没有 ACK');
    let saves = 0, calls = 0, durable = structuredClone(book), rolledBack;
    await assert.rejects(runFormalWriting(book, batch, { save: async () => {
      if (++saves === failAt) {
        rolledBack = structuredClone(book);
        book.production = durable.production;
        book.chapters = durable.chapters;
        throw error;
      }
      durable = structuredClone(book);
    }, generate: async () => { calls++; return { text: '新稿' }; } }), error);
    assert.equal(calls, failAt - 1);
    assert.equal(saves, failAt);
    assert.equal(Object.hasOwn(book.chapters[0], 'pendingDraft'), false);
    assert.deepEqual(batch, rolledBack.production.writingBatch);
  }
});

test('保存检查点失败：不发模型、不写正文', async () => {
  const { book, batch, chapters } = fixture(1000);
  let calls = 0;
  await assert.rejects(runFormalWriting(book, batch, {
    save: async () => { throw failureError('save'); },
    generate: async () => { calls++; },
  }), { failureCode: 'save' });
  assert.equal(calls, 0);
  assert.equal(chapters[0].body, '');
});

test('正式档额度：20/60/80 章上限 30/90/84，批次派生上限与改写轮次同步翻倍', () => {
  assert.deepEqual(formalCallLimits, { formal20: 30, formal60: 90, formal80: 84 });
  assert.equal(formalCallLimits.formal20, formalCallLimits.formal60 / formalModes.formal60 * formalModes.formal20, '20 章沿用 60 章每章 1.5 次口径');
  assert.equal(formalPreparationCalls('formal20'), 9);
  assert.ok(formalCallLimits.formal20 >= formalPreparationCalls('formal20') * 3, '覆盖每批最多 3 次调用');
  const twenty = formalProject({ title: '二十章' }, 'formal20');
  assert.equal(twenty.chapters.length, 20);
  assert.equal(twenty.production.callLimit, 30);
  assert.equal(formalProject({ title: '六十章' }, 'formal60').production.callLimit, 90);
  assert.equal(formalProject({ title: '八十章' }, 'formal80').production.callLimit, 84);
  assert.deepEqual(rangeBudget(twenty, null, 'all'), {
    chapterIds: twenty.chapters.map(chapter => chapter.id), skippedIds: [], estimated: 60, perChapterLimit: 10, callLimit: 200,
  });
  assert.equal(PROSE_REPAIR_ROUNDS, 4);
  const { book } = fixture(2500, 1000);
  assert.deepEqual(rangeBudget(book, null, 'all'), {
    chapterIds: ['c0', 'c1'], skippedIds: [], estimated: 5, perChapterLimit: 10, callLimit: 18,
  });
});

test('起草校验修复通过后自动应用正文并自动提取，不再进入待审稿', async () => {
  const { book, batch, chapters: [chapter] } = fixture(1000);
  batch.callLimit = 4;
  batch.perChapterLimit = 4;
  const body = '第一段保持原样。\n\n他不是来道歉的，是来收账的。\n\n第三段也保持原样。';
  const fixed = '第一段保持原样。\n\n他收起账本，转身往外走。\n\n第三段也保持原样。';
  let generated = 0, repaired = 0, extracted = 0;
  await runFormalWriting(book, batch, {
    save: async () => {},
    generate: async () => { generated += 1; return { text: body }; },
    repair: async () => { repaired += 1; return { paragraphs: [{ paragraph: 2, text: '他收起账本，转身往外走。' }] }; },
    extract: async () => { extracted += 1; return { handoffs: [], facts: [] }; },
  });
  assert.equal(generated, 1);
  assert.equal(repaired, 1);
  assert.equal(extracted, 1);
  assert.equal(batch.usedCalls, 3);
  assert.equal(batch.state, 'done');
  assert.equal(chapter.body, fixed);
  assert.equal(chapter.state, '已完成');
  assert.equal(Object.hasOwn(chapter, 'pendingDraft'), false);
});

test('额度将尽时为自动提取预留，最后额度用于自动提取而不是人工审批', async () => {
  const { book, batch, chapters: [chapter] } = fixture(1000);
  batch.callLimit = 3;
  batch.perChapterLimit = 3;
  const body = '第一段。\n\n他不是来道歉的，是来收账的。\n\n他压低声音，声音不大却让屋里静下来。';
  let repairs = 0, extracts = 0;
  await runFormalWriting(book, batch, {
    save: async () => {},
    generate: async () => ({ text: body }),
    repair: async () => { repairs += 1; return { paragraphs: [{ paragraph: 2, text: '他收起账本，转身往外走。' }] }; },
    extract: async () => { extracts += 1; return { handoffs: [], facts: [] }; },
  });
  assert.equal(repairs, 1);
  assert.equal(extracts, 0);
  assert.equal(batch.usedCalls, 2);
  assert.equal(batch.state, 'paused');
  assert.equal(batch.failureCode, 'semantic');
  assert.match(batch.reason, /正文第 3 段/);
  assert.match(batch.reason, /本批调用额度已用完，请重新发起生成/);
  assert.equal(chapter.body, '');

  const roomy = fixture(1000);
  roomy.batch.callLimit = 2;
  roomy.batch.perChapterLimit = 2;
  let cleaned = 0;
  await runFormalWriting(roomy.book, roomy.batch, {
    save: async () => {},
    generate: async () => ({ text: '许灯把登记簿放回柜中。' }),
    extract: async () => { cleaned += 1; return { handoffs: [], facts: [] }; },
  });
  assert.equal(cleaned, 1);
  assert.equal(roomy.batch.state, 'done');
  assert.equal(roomy.batch.usedCalls, 2);
  assert.equal(roomy.chapters[0].body, '许灯把登记簿放回柜中。');
  assert.equal(Object.hasOwn(roomy.chapters[0], 'pendingDraft'), false);
});

test('批次完成后重复启动不会重新起草，原暂停原因保持不变', async () => {
  const { book, batch, chapters: [chapter] } = fixture(1000);
  let calls = 0;
  await runFormalWriting(book, batch, { save: async () => {}, generate: async () => { calls += 1; return { text: '许灯把登记簿放回柜中。' }; }, extract });
  assert.equal(calls, 1);
  assert.equal(batch.state, 'done');
  assert.equal(chapter.body, '许灯把登记簿放回柜中。');
  await runFormalWriting(book, batch, { save: async () => {}, generate: async () => assert.fail('已完成批次不应重新起草') });
  assert.equal(batch.state, 'done');
  assert.equal(calls, 1);

  const limited = fixture(1000);
  limited.batch.callLimit = 2;
  limited.batch.perChapterLimit = 2;
  const error = Object.assign(failureError('rate-limit'), { authorDetail: '上游 429', diagnostic: { code: 'rate-limit', httpStatus: 429 } });
  await runFormalWriting(limited.book, limited.batch, {
    save: async () => {},
    generate: async () => { throw error; },
  });
  assert.equal(limited.batch.failureCode, 'rate-limit');
  assert.match(limited.batch.reason, /模型服务限流或额度不足/);
  assert.match(limited.batch.reason, /上游 429/);
  assert.match(limited.batch.reason, /本批调用额度已用完，请重新发起生成/);
  assert.deepEqual(limited.batch.diagnostic, error.diagnostic);
  assert.equal(limited.batch.usedCalls, 1);
});
