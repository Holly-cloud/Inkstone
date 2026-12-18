import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeSourceBytes } from '../src/book-migration/source-parse.mjs';
import { sourceChunks, chunkPlan, chunkPromptInput, validateTechniqueExtraction, MAX_EXTRACT_ITEMS, MAX_QUOTE_CHARS } from '../src/techniques/extract.mjs';

const paragraph = '青岚宗山门外的石阶被雨水打湿，林阿九把旧木匣抱在怀里。众人嘲笑他拿不出凭据，直到他当众打开木匣，露出长老亲笔签押的契书。';

test('TXT 解码复用迁书能力：UTF-8（含 BOM）、UTF-16 LE/BE、GB18030 与 Markdown 纯文本', () => {
  const sample = '第一章 潮起\n青岚宗的钟声响了。';
  assert.equal(decodeSourceBytes(new TextEncoder().encode(sample)).text, sample);
  const utf8Bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(sample)]);
  assert.equal(decodeSourceBytes(utf8Bom).encoding, 'utf-8');
  assert.equal(decodeSourceBytes(utf8Bom).text, sample);
  const utf16le = new Uint8Array([0xff, 0xfe, ...Buffer.from(sample, 'utf16le')]);
  assert.equal(decodeSourceBytes(utf16le).text, sample);
  const be = Buffer.alloc(sample.length * 2);
  for (let i = 0; i < sample.length; i++) be.writeUInt16BE(sample.charCodeAt(i), i * 2);
  assert.equal(decodeSourceBytes(new Uint8Array([0xfe, 0xff, ...be])).text, sample);
  // “中文测试”的 GB18030 字节
  assert.equal(decodeSourceBytes(new Uint8Array([0xd6, 0xd0, 0xce, 0xc4, 0xb2, 0xe2, 0xca, 0xd4])).text, '中文测试');
  assert.throws(() => decodeSourceBytes(new Uint8Array(8 * 1024 * 1024 + 1)), /8 MiB/u);
  const markdown = '# 第一章 潮起\n\n' + paragraph + '\n\n## 小节\n' + paragraph;
  const chunks = sourceChunks(markdown);
  assert.equal(chunks.length, 1, 'Markdown 按纯文本整份读入，不套迁书章节切分');
  assert.match(chunks[0].text, /^# 第一章 潮起/u);
  assert.match(chunks[0].text, /## 小节/u);
});

test('分块约 6,000–8,000 字并带 200–300 字重叠，块信息可生成发送确认', () => {
  const paragraphs = Array.from({ length: 120 }, (_, i) => ('第' + i + '段' + '潮水漫过旧码头石阶少年攥紧船票等待钟声第三次响起'.repeat(4)).slice(0, 118));
  const chunks = sourceChunks(paragraphs.join('\n'));
  assert.ok(chunks.length >= 2, '长文本分成多块');
  chunks.forEach((chunk, index) => {
    assert.ok(chunk.chars <= 8000, '块字数不超过约 8000：' + chunk.chars);
    if (index < chunks.length - 1) assert.ok(chunk.chars >= 6000, '非末块约 6000–8000：' + chunk.chars);
    assert.ok(chunk.paragraphs.length > 0);
  });
  const second = chunks[1];
  assert.ok(chunks[0].paragraphs.includes(second.paragraphs[0]), '相邻块按整段回退保留重叠铺垫');
  const overlap = chunks[0].text.endsWith(second.paragraphs.join('\n').slice(0, 40)) || chunks[0].text.includes('\n' + second.paragraphs[0]);
  assert.equal(overlap, true);
  const plan = chunkPlan(paragraphs.join('\n'));
  assert.equal(plan.length, chunks.length);
  assert.equal(plan[0].chars, chunks[0].chars);
  const input = chunkPromptInput(chunks[0], chunks.length);
  assert.equal(input.paragraphs[0].paragraph, 1);
  assert.equal(Array.isArray(input.paragraphs), true);
  assert.equal(JSON.stringify(input).includes('repairErrors'), false);
  assert.deepEqual(chunkPromptInput(chunks[0], chunks.length, ['修正证据']).repairErrors, ['修正证据']);
});

function item(patch = {}) {
  return { title: '公开验伪反打', scope: 'scene', type: '认知反转', tags: ['逆袭'],
    logic: { setup: '众人以为主角偷了东西', expectation: '读者等主角拿出证据', pressure: '对手当众加码', emotion: ['受压', '释放'], trigger: '出现可核验凭据', payoff: '主角让对手亲手验证', change: '关系反转', hook: '更大对手出现', rhythm: [25, 25, 30, 20], lengthHint: '800–1500 字', formula: '建立偏见→反向举证→改变关系' },
    avoid: ['青岚宗', '林阿九'], evidence: [{ paragraph: 1, quote: '林阿九把旧木匣抱在怀里' }], ...patch };
}
const chunk = sourceChunks(paragraph)[0];

test('提取校验：≤5 条、证据逐字命中对应段落且 ≤80 字，伪造引文拒收', () => {
  const valid = validateTechniqueExtraction({ items: [item()] }, chunk);
  assert.deepEqual(valid.errors, []);
  assert.equal(valid.items.length, 1);
  assert.deepEqual(valid.items[0].evidence, [{ paragraph: 1, quote: '林阿九把旧木匣抱在怀里', position: 0 }]);
  const forged = validateTechniqueExtraction({ items: [item({ evidence: [{ paragraph: 1, quote: '原文里没有这句' }] })] }, chunk);
  assert.equal(forged.items.length, 0);
  assert.ok(forged.errors.length > 0, '全部伪造时触发一次结构修正');
  const partial = validateTechniqueExtraction({ items: [item(), item({ title: '另一张', evidence: [{ paragraph: 1, quote: '伪造短引' }] })] }, chunk);
  assert.equal(partial.items.length, 1);
  assert.equal(partial.errors.length, 0);
  assert.equal(partial.rejected, 1, '伪造证据的单条拒绝入库，其余条目保留');
  const overlong = validateTechniqueExtraction({ items: [item({ evidence: [{ paragraph: 1, quote: '证'.repeat(MAX_QUOTE_CHARS + 1) }] })] }, chunk);
  assert.equal(overlong.items.length, 0);
  const wrongParagraph = validateTechniqueExtraction({ items: [item({ evidence: [{ paragraph: 2, quote: '林阿九把旧木匣抱在怀里' }] })] }, chunk);
  assert.equal(wrongParagraph.items.length, 0);
  const tooMany = validateTechniqueExtraction({ items: Array.from({ length: MAX_EXTRACT_ITEMS + 1 }, () => item()) }, chunk);
  assert.equal(tooMany.items.length, 0);
  assert.match(tooMany.errors[0], /超过 5 条/u);
  assert.deepEqual(validateTechniqueExtraction({ items: [] }, chunk).items, [], '没有可归纳的爽点允许空列表');
  assert.ok(validateTechniqueExtraction({ nope: [] }, chunk).errors.length > 0);
  assert.ok(validateTechniqueExtraction([], chunk).errors.length > 0);
});

test('提取校验：缺失必填逻辑字段、公式含禁用词或证据中带引号专名时拒绝条目', () => {
  const missingFormula = item({ logic: { ...item().logic, formula: '' } });
  assert.equal(validateTechniqueExtraction({ items: [missingFormula] }, chunk).items.length, 0);
  const badFormula = item({ logic: { ...item().logic, formula: '建立偏见→像林阿九一样反击' } });
  assert.equal(validateTechniqueExtraction({ items: [badFormula] }, chunk).items.length, 0, '公式不得含禁用照搬词');
  const quotedParagraph = chunk.paragraphs[0] + ' 他大喊「青岚秘卷」。';
  const quotedChunk = { ...chunk, paragraphs: [quotedParagraph], text: quotedParagraph };
  const quotedFormula = validateTechniqueExtraction({ items: [item({ evidence: [{ paragraph: 1, quote: '他大喊「青岚秘卷」' }], logic: { ...item().logic, formula: '套用青岚秘卷反打' } })] }, quotedChunk);
  assert.equal(quotedFormula.items.length, 0, '公式不得含证据中带引号专名');
});

test('无效编码、空字符与高比例替换字符明确报错，不进入可保存预览', () => {
  assert.throws(() => decodeSourceBytes(new Uint8Array(64).fill(0xff)), /无法识别文本编码|疑似乱码|空字符/u);
  assert.throws(() => decodeSourceBytes(new Uint8Array([0x41, 0x00, 0x42, 0x43])), /空字符/u, 'NUL 字节不是可保存纯文本');
  const badUtf16 = new Uint8Array([0xff, 0xfe, ...Buffer.from('正常', 'utf16le'), 0x00, 0xd8]);
  assert.throws(() => decodeSourceBytes(badUtf16), /无法识别文本编码/u, '损坏的 UTF-16 代理对拒绝');
  const replacement = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('\ufffd'.repeat(10), 'utf8')]);
  assert.throws(() => decodeSourceBytes(new Uint8Array(replacement)), /疑似乱码/u, '大量替换字符按乱码拒绝');
});
