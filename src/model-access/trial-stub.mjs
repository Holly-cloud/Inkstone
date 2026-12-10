import { setTimeout } from 'node:timers/promises';

export async function trialTransport(_endpoint, { body, signal }) {
  const { ordinal, count, beat } = JSON.parse(JSON.parse(body).messages[1].content);
  // Give the author a chance to observe and cancel a running chapter.
  await setTimeout(150, undefined, { signal });
  const text = [
    '码头的潮水退到第二级石阶，许灯才从登记簿里取出今天那封信。第' + ordinal + '号还没有签收，门牌上的墨迹却与邮戳方向相反。她把两处记号分别抄下来，又请守门人指出旧门牌曾经挂的位置。',
    '走到街尾，许灯把信留在袋里，先翻开收件人的登记页。对方认得笔迹，却说寄信人已经搬离港口。她没有把推测写进册子，只请对方用自己的笔签下姓名，确认眼前这封确实是留给他的。',
    ordinal === count ? '船铃响起时，她将最后一张回条夹回册尾。二十年来第一次，停航前的桌面上没有遗留的信。她把册子交给值守人，指尖仍留着纸边湿冷的触感。' : '回到港口，许灯用一根旧麻线系好回条。今天的凭证已经齐了，明天会发生什么，暂且留给明天。她把登记簿合上，抬头看了一眼还没有响的船铃。',
  ];
  if (!beat || !Number.isInteger(ordinal) || ordinal < 1 || ordinal > count) return new Response(null, { status: 400 });
  return Response.json({ choices: [{ message: { content: text.join('\n\n') }, finish_reason: 'stop' }] });
}
