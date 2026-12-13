export const placeholderNotice = '占位稿，非模型生成';

export function placeholderBody(text) {
  return typeof text === 'string' && (/她把第\d+号存根抽出来，对着灯把边角看了一遍。/u.test(text)
    || text.includes('石阶上有一道还没干的水痕。她沿着那道水痕走到栈桥尽头')
    || (text.includes('许灯把登记簿摊开，重新核对搁在一旁的纸条。') && text.includes('她把两处记号分别抄下来，又请守门人指出旧门牌曾经挂的位置。')));
}

export function placeholderPlan(plan) {
  return Boolean(plan?.story?.conflict === '许灯必须说服宁舟延后闭港。'
    || plan?.world?.entries?.some(entry => entry?.id === 'lead' && entry.description === '港务抄写员，想保住失联船员的交接记录。')
    || plan?.outlines?.some(row => row?.writingBrief === '跟随许灯在潮门港核查记录，写清阻力、行动和章尾结果。'));
}

export function placeholderHandoff(chapter) {
  return Boolean(chapter.handoffReview && (placeholderBody(chapter.body)
    || chapter.handoffReview.facts?.some(row => row.claim === '许灯用细麻线系好凭证。' || row.claim === '许灯收好登记簿时，船铃响了一下。')));
}

export function blockPlaceholder(detected) {
  return detected && typeof window !== 'undefined' && globalThis.zhijianDesktop?.testTransports !== true;
}
