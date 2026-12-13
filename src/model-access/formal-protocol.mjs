import { volumeFunctions, arcTensions, arcEmotions, outlineMinimums, pendingDetail } from '../project/formal-production.js';

export const authorCopyRule = '硬约束：所有面向作者的文本字段引用章节、事件、人物或线索时只写名称或标题；事件没有标题时用可读的事件名称。禁止把内部 ID、UUID 或内部版本号写进这些文案。只有契约明确指定的结构化定位字段才使用原 ID。';

const closed = values => '闭集，仅可选：' + values.join('、');
const segmentExample = { result: [{ id: 'segment-2', title: '证据断线', firstChapterId: '<chapters[0]>', lastChapterId: '<chapters[19]>', volumeId: '<volume.id>',
  goal: '找到被调换的登记册', turn: '证人改口，许灯转去查存根', entryState: '<previousExitState>', exitState: '许灯拿到原始签章',
  setupIds: ['<本段埋设的伏笔 ID>'], payoffIds: ['<本段回收的伏笔 ID>'],
  beats: { quarter: '<chapters[4]>', midpoint: '<chapters[9]>', threeQuarter: '<chapters[14]>', climax: '<chapters[19]>' },
  readerExpectation: '看到许灯如何证明登记册被调换', openNow: ['原始签章仍在'], holdNow: ['谁换了登记册'],
  arc: [{ chapterId: '<chapters[4]>', tension: '推进', emotion: '紧', intensity: 4 }, { chapterId: '<chapters[19]>', tension: '爆发', emotion: '燃', intensity: 9 }] }] };
const contracts = {
  story: 'result = {proposition, conflict, stakes, opening, turningPoint, climax, ending, closed, looseEnds:[{intent,text}]}。按顺序写主题命题、双方冲突、失败代价、引爆事件、改变策略的转折、决定性行动和主线结果；closed 必须是 true。looseEnds 可为空；intent 闭集只有 carry，text 写清具体留给续篇的问题。',
  world: 'result = {entries:[{id,group,name,description,character?}], relations:[{id,from,to,label,description?}]}。entries 至少一名人物和一条世界规则，id 不重复，group 闭集：人物、世界观。description 写具体目标和约束，或规则的触发及后果；可选 character:{anchor,voice,arc} 写行为锚点、说话方式和变化。relations 可为空，from/to 必须是两个不同的人物 ID，label 写清关系。最小示例：{"result":{"entries":[{"id":"person-1","group":"人物","name":"阿青","description":"要找回失窃的登记册"},{"id":"rule-1","group":"世界观","name":"闭城","description":"钟响三次后城门关闭"}],"relations":[]}}',
  timeline: 'result = {events:[{chapterId,day,event,subjectIds}],threads:[{id,title,setupId,payoffId,clue,secret,closureIntent}]}。两张表非空；events 按章序排列，day 为正安全整数（等于该章在 allChapters 中的 1 基序号），subjectIds 至少一个已有人物 ID。伏笔用唯一 id，clue 写读者可见线索，secret 写真相；closureIntent 闭集：close（回收章不早于埋设章）、carry（payoffId 必须是空串）。',
  volumes: 'result = [{id,title,firstChapterId,lastChapterId,wordRange:{min,max},function,coreEvent,entryState,exitState,payoff}]。按章顺序连续覆盖，无重叠和空档；新建时以 20 章段边界切卷。wordRange 为正安全整数且 min <= max；function ' + closed(volumeFunctions) + '。coreEvent 写决定性事件，payoff 写读者兑现项；后一卷 entryState 逐字沿用前一卷 exitState。',
  segments: 'result = [{id,title,firstChapterId,lastChapterId,volumeId,goal,turn,entryState,exitState,setupIds,payoffIds,beats:{quarter,midpoint,threeQuarter,climax},readerExpectation,openNow,holdNow,arc:[{chapterId,tension,emotion,intensity}]}]。新建每段 20 章，连续覆盖；有卷时使用已有 volumeId 且不越卷，最后一段的 climax 指向卷末章。beats 都要在本段；entryState 逐字承接上一段 exitState。setupIds/payoffIds 准确列出段内埋设/回收的伏笔 ID；goal/turn 写目标和转折，readerExpectation 写读者期待，openNow/holdNow 列本段揭示和暂扣的信息。arc 非空，chapterId 在本段；tension ' + closed(arcTensions) + '；emotion ' + closed(arcEmotions) + '；intensity 是 1–10 的整数，按剧情安排起伏。输入含 volumeFinal 时只返回一个段：firstChapterId/lastChapterId 取 chapters 首尾，volumeId 取 volume.id（无卷可省），volumeFinal 为 true 时 climax 取末章。伏笔按 threads 里出现的 setupId/payoffId 分别填表，无则 []。有 previousExitState 时逐字复制。骨架示例（尖括号项用真实输入值替换，不能照抄）：' + JSON.stringify(segmentExample),
  outlines: 'result = [{id,title,beat,writingBrief,day,povId,placeId,referenceIds,segmentId,threadIds,actions:[{actorId,action,cause}],mustDeliver,hold}]。按 chapters 原序一章一条；id 必须逐字等于对应输入的 chapterId（即 chapters 中的章节 ID）。day = start + 批内从 0 起的索引 + 1，且与该章时间线一致；新建 segmentId 取 allChapters 中覆盖该章的段的 id（第 1–20 章第 1 段，第 21–40 章第 2 段，依此类推），没有覆盖段才用空串。povId/actorId 引用人物，placeId 引用世界规则/地点资料，referenceIds 和 threadIds 必须是数组，即使只有一个 ID 或没有（[]）；逐字复制 allowedIds 中的资料/伏笔 ID。对照 previousOutlines 承接上一批章尾。beat 按「谁做了什么 / 作用」写清行动、因果和变化；actions 至少一条，cause 写具体原因；writingBrief 是写作指令，不复述章纲。mustDeliver 写本章要兑现的具体人、物或事件；hold 写暂不揭晓的具体对象（如无对象，明确写“无须保留的信息”）。文本最少字母或数字数：' + Object.entries(outlineMinimums).map(([key,n]) => key + ' ≥ ' + n).join('、') + '。',
};

export function formalProtocol(kind, isAppend = false) {
  if (!Object.hasOwn(contracts, kind)) return '未知筹备批次，不生成候选。';
  return '只输出 {"result": ...} JSON，不加 Markdown。章节的结构化引用字段必须逐字使用输入 ID，不用章号代替；文案里的章节名从 chapterNames 查找。errors 如有，逐条修正后重发完整的当前批次。' + authorCopyRule + contracts[kind] + '可选的角色 anchor/voice/arc 或关系 description 无依据时可用 ' + pendingDetail + '；结构、核心行动及必填事实不可用占位符。' + (isAppend ? '本次是续篇：只覆盖 chapters 中的追加章，沿用旧卷段；不足 20 章的尾段按追加规则，无覆盖时 segmentId 为空。' : '');
}
