import test from 'node:test';
import assert from 'node:assert/strict';
import { traceView, traceSend, traceReceive, traceFieldSource } from '../src/model-access/trace-structure.mjs';

const envelope = (content) => JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 3 } });

test('发送侧按系统分块与输入字段切块，并标出产生它的功能', () => {
  const row = {
    task: 'draft', line: 'gc',
    systemParts: [{ label: '任务契约', text: '写本章' }, { label: '连贯性约束', text: '不要补全未知' }],
    user: JSON.stringify({ title: '第三章', beat: '她登船', references: [{ name: '许灯' }], writingRules: ['只写动作'], sceneBrief: { facts: [] }, bodyEnding: '她回头。', 未登记字段: 1 }),
  };
  const send = traceSend(row);
  assert.deepEqual(send.blocks.map((block) => block.title), ['任务契约', '连贯性约束', '章节标题', '本章梗概', '本章引用资料', '写作规则', '场景简报', '本章已写结尾', '未登记字段']);
  assert.equal(send.blocks[0].source, '模型设置（固定说明）');
  assert.equal(send.blocks[2].source, '每章写作安排');
  assert.equal(send.blocks[4].source, '人物与世界观资料');
  assert.equal(send.blocks[5].source, '写作规则');
  assert.equal(send.blocks[6].source, '场景简报（资料与事实账本）');
  assert.equal(send.blocks[7].source, '正文草稿');
  assert.equal(send.blocks[8].source, '未登记来源');
  assert.equal(send.blocks[7].text, '她回头。');
  assert.equal(send.blocks[8].note, '未登记字段');
  assert.match(send.hint, /9 块/);
  assert.equal(traceFieldSource('threads'), '伏笔');
  assert.equal(traceFieldSource('inputs'), '计划交接');
  assert.equal(traceFieldSource('annotation'), '作者批注');
  assert.equal(traceFieldSource('authorMaterial'), '作品素材');
  assert.equal(traceFieldSource('sourceExcerpt'), '作品素材片段');
  const renamed = traceSend({ task: 'formal-chapter', systemParts: [{ label: '任务契约', text: '写本章' }], user: JSON.stringify({ guide: '限定视角' }) });
  assert.deepEqual(renamed.blocks.map((block) => [block.title, block.source]), [['任务契约', '模型设置（固定说明）'], ['全书写作指导', '作品资料']]);
});

test('老记录没有分块也不报错：整段系统说明、整段输入、空回包', () => {
  const send = traceSend({ task: 'intro', system: '旧系统说明', user: '{"text":"旧输入"}' });
  assert.deepEqual(send.blocks.map((block) => [block.title, block.source]), [
    ['系统说明（这条记录没分块）', '模型设置（固定说明）'],
    ['作者输入', '作者输入'],
  ]);
  const broken = traceSend({ task: 'intro', system: 'x', user: '{"text":"被截' });
  assert.deepEqual(broken.blocks.map((block) => block.title), ['系统说明（这条记录没分块）', '输入内容（整段）']);
  const receive = traceReceive({ task: 'intro', status: 'sent', errorCode: null, response: '' });
  assert.equal(receive.blocks.length, 1);
  assert.equal(receive.blocks[0].destination, '等待中');
  assert.equal(traceView({ task: 'intro', system: '', user: '' }).legacy, true);
  assert.equal(traceView({ task: 'intro', systemParts: [{ label: '任务契约', text: '' }], user: '{}' }).legacy, false);
});

test('接收侧把线路信封和解析后的正文、汇报分开，标出去向', () => {
  const receive = traceReceive({ task: 'formal-chapter', status: 'ok', errorCode: null, response: envelope(JSON.stringify({ text: '本章正文', report: '人物冲突需作者裁决' })) });
  assert.deepEqual(receive.blocks.map((block) => block.title), ['正文', '需立即汇报', '线路回包信封']);
  assert.match(receive.blocks[2].destination, /只取其中的正文/);
  assert.match(receive.blocks[0].destination, /自动应用为最新正文/);
  assert.equal(receive.blocks[0].text, '本章正文');
  assert.match(receive.blocks[1].destination, /直接给作者看/);
});

test('交接与事实候选、助手提议、修订候选各自标出去向', () => {
  const handoff = traceReceive({ task: 'formal-handoff', status: 'ok', errorCode: null, response: envelope(JSON.stringify({ handoffs: [{ key: 'a', status: 'same' }], facts: [{ kind: '人设', claim: '她怕水' }] })) });
  assert.deepEqual(handoff.blocks.map((block) => [block.title, block.destination.split('，')[0]]), [
    ['交接候选', '按正文原句核验'],
    ['事实候选', '按正文原句核验后更新事实账本'],
    ['线路回包信封', '软件只取其中的正文'],
  ]);
  const assistant = traceReceive({ task: 'assistant', status: 'ok', errorCode: null, response: envelope(JSON.stringify({ kind: 'tool', tool: 'outline', fields: {} })) });
  assert.deepEqual(assistant.blocks.map((block) => block.title), ['回复类型', '工具提议', '工具参数', '线路回包信封']);
  assert.match(assistant.blocks[1].destination, /read 直接执行/);
  assert.match(assistant.blocks[2].destination, /白名单/);
  const revise = traceReceive({ task: 'revise', status: 'ok', errorCode: null, response: envelope(JSON.stringify({ changes: [], impact: { primary: [] }, cannotSatisfy: '缺少原文', needsWiderScope: true })) });
  assert.deepEqual(revise.blocks.map((block) => block.title), ['修订候选', '影响范围', '无法满足的原因', '需要更大范围', '线路回包信封']);
  assert.match(revise.blocks[1].destination, /不改正文/);
});

test('正文修复回包按段落改写标出去向', () => {
  const repair = traceReceive({ task: 'formal-prose-repair', status: 'ok', errorCode: null, response: envelope(JSON.stringify({ paragraphs: [{ paragraph: 2, text: '改写后的段落' }] })) });
  assert.deepEqual(repair.blocks.map((block) => block.title), ['段落改写', '线路回包信封']);
  assert.match(repair.blocks[0].destination, /只替换命中段落/);
  const send = traceSend({ task: 'formal-prose-repair', systemParts: [{ label: '任务契约', text: '修复' }], user: JSON.stringify({ targets: [{ paragraph: 2, text: '原文' }], round: 1 }) });
  assert.deepEqual(send.blocks.map((block) => block.title), ['任务契约', '文笔质控命中段落与规则', '修复轮次']);
});

test('纯文本任务保留换行并给出单一去向；损坏或失败的回包标为丢弃', () => {
  const draft = traceReceive({ task: 'draft', status: 'ok', errorCode: null, response: envelope('第一段\n第二段') });
  assert.deepEqual(draft.blocks.map((block) => block.title), ['正文候选', '线路回包信封']);
  assert.equal(draft.blocks[0].text, '第一段\n第二段');
  assert.match(draft.blocks[0].destination, /写入正文/);
  const failed = traceReceive({ task: 'draft', status: 'error', errorCode: 502, response: 'upstream exploded' });
  assert.equal(failed.blocks.length, 1);
  assert.match(failed.blocks[0].destination, /丢弃/);
  const emptyEnvelope = traceReceive({ task: 'draft', status: 'ok', errorCode: null, response: JSON.stringify({ candidates: [] }) });
  assert.deepEqual(emptyEnvelope.blocks.map((block) => block.title), ['信封里没有可用正文', '线路回包信封']);
});
