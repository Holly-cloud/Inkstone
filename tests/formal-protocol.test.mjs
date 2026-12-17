import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formalProtocol } from '../src/model-access/formal-protocol.mjs';
import { hasInternalId, formalDisplayText } from '../src/project/formal-copy.js';
import { formalTransport } from '../src/model-access/formal-stub.mjs';
import { runModel } from '../src/model-access/service.mjs';
import { volumeFunctions, arcTensions, arcEmotions, formalProject, formalBasis, formalTask, formalInput, nextFormalBatch, validateBatch, validateFormalPlan, formalRhythmWarnings, releaseFormalPlan, pendingDetail } from '../src/project/formal-production.js';

const config = { mode: 'live', model: 'stub' };

test('正式筹备实际系统消息包含契约，闭集枚举与现有导出一致', async () => {
  for (const [kind, sets] of [['volumes', [volumeFunctions]], ['segments', [arcTensions, arcEmotions]], ['outlines', []]]) {
    await runModel(config, formalTask, { kind }, undefined, undefined, async (_, request) => {
      const system = JSON.parse(request.body).messages[0].content;
      assert.ok(system.includes(formalProtocol(kind)));
      assert.match(system, /只写名称或标题.*禁止把内部 ID、UUID 或内部版本号/u);
      for (const values of sets) assert.ok(system.includes('闭集，仅可选：' + values.join('、')));
      if (kind === 'outlines') for (const rule of ['id 必须逐字等于对应输入的 chapterId', 'day = start + 批内从 0 起的索引 + 1', 'segmentId 取 allChapters', '谁做了什么 / 作用']) assert.ok(system.includes(rule));
      return Response.json({ choices: [{ message: { content: '{}' } }] });
    });
  }
});

test('叙事段与章纲提示词明确伏笔字段取 threads[].id，不取章节 ID', () => {
  const segments = formalProtocol('segments');
  assert.match(segments, /setupIds\/payoffIds 的每个值都必须取 threads\[\]\.id/u);
  assert.match(segments, /绝不能取 threads\[\]\.setupId \/ threads\[\]\.payoffId/u);
  assert.match(segments, /伏笔字段示例：threads 为 \[\{"id":"foreshadow-seal-truth"/u);
  assert.match(segments, /绝不填 <\.\.\.> 里的章节 UUID/u);
  assert.match(segments, /不要把章节 ID 填进 setupIds\/payoffIds/u);
  const outlines = formalProtocol('outlines');
  assert.match(outlines, /threadIds 取 allowedIds\.threads 里的伏笔线索 ID（即 timeline\.threads\[\]\.id）/u);
});

test('六类单批正反例、诚实留空、上一批五章与重建请求回灌', async () => {
  const book = formalProject({ title:'潮门', genre:'悬疑', premise:'选择的代价' });
  const p = book.production, plan = p.pendingPlan = { basePlanVersion:0, basis:formalBasis(book) };
  const bad = {
    story: result => { result.closed = false; },
    world: result => { result.entries[0].description = '甲'; },
    timeline: result => { result.events[0].day = 0; },
    volumes: result => { result[0].function = '未知'; },
    segments: result => { result[0].arc[0].intensity = 11; },
    outlines: result => { Object.assign(result[0], { id: 'fake', day: -1, segmentId: 'fake', beat: '写', writingBrief: '写', mustDeliver: '推进剧情', hold: '暂不揭晓' }); },
  };
  for (let batch; (batch = nextFormalBatch(book)); ) {
    const { kind, start } = batch;
    const input = formalInput(book, batch);
    assert.equal(input.errors, undefined);
    if (kind === 'outlines') assert.deepEqual(input.previousOutlines, (plan.outlines ?? []).slice(Math.max(0, start - 5), start));
    const { result } = JSON.parse(await runModel(config, formalTask, input, undefined, undefined, formalTransport));
    if (kind === 'world') result.entries[0].character.voice = pendingDetail;
    assert.deepEqual(validateBatch(book, kind, result), [], kind);
    const uuid = book.chapters[0].id;
    const leaked = structuredClone(result);
    const fields = { story: () => leaked.looseEnds[0].text += uuid, world: () => leaked.entries[0].character.arc += uuid,
      timeline: () => leaked.events[0].event += uuid, volumes: () => leaked[0].coreEvent += uuid,
      segments: () => leaked[0].openNow.push(uuid), outlines: () => leaked[0].actions[0].cause += uuid };
    fields[kind]();
    assert.match(validateBatch(book, kind, leaked).join(' '), /含内部 ID，需重写.*只写名称或标题/u);
    const invalid = structuredClone(result);
    bad[kind](invalid);
    const errors = validateBatch(book, kind, invalid);
    assert.ok(errors.length, kind);
    if (kind === 'outlines') for (const key of ['id','day','segmentId','beat','writingBrief','mustDeliver','hold']) assert.ok(errors.some(error => error.includes(key)), key);
    if (kind === 'timeline') {
      p.attempt = { errors };
      await runModel(config, formalTask, formalInput(book, batch), undefined, undefined, async (_, request) => {
        assert.deepEqual(JSON.parse(JSON.parse(request.body).messages[1].content).errors, errors);
        return Response.json({ choices:[{message:{content:'{}'}}] });
      });
      delete p.attempt;
    }
    plan[kind] = kind === 'outlines' ? [...(plan.outlines ?? []), ...result] : result;
  }
  for (const segment of plan.segments) for (const row of segment.arc) Object.assign(row, { tension:arcTensions[0], emotion:arcEmotions[0], intensity:5 });
  const warnings = formalRhythmWarnings(plan);
  for (const expected of [/tension.*100%/, /emotion.*100%/, /intensity/, /雷同/]) assert.ok(warnings.some(warning => expected.test(warning)));
  assert.deepEqual(validateFormalPlan(book), []);
  const opening = plan.story.opening;
  const known = book.chapters[0].id, unknown = '12345678-AAAA-4321-BBBB-1234567890AB';
  plan.story.opening = '从' + known.toUpperCase() + '到' + unknown + '：第 12 号';
  assert.throws(() => releaseFormalPlan(book, JSON.stringify(plan)), /含内部 ID，需重写：story.opening/u);
  assert.equal(formalDisplayText(book)(plan.story.opening), '从' + plan.outlines[0].title + '到未知条目：第 12 号');
  for (const text of ['2026-12-13', '第 12 章，3.14，AB-001', 'A' + unknown, unknown + '0', unknown.slice(0,-1)]) assert.equal(hasInternalId(text), false, text);
  plan.story.opening = opening;
  releaseFormalPlan(book, JSON.stringify(plan));
  assert.equal(p.phase, 'ready');
});
