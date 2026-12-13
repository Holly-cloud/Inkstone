// 调用方负责转义插入的动态内容，与其他 UI HTML 片段一致。
export function dialogCopy(lead, points = [], details = '') {
  return '<div class="dialog-summary"><p>' + lead + '</p>'
    + (points.length ? '<ul>' + points.map(point => '<li>' + point + '</li>').join('') + '</ul>' : '') + '</div>'
    + (details ? '<details class="dialog-details"><summary>详情</summary>' + details + '</details>' : '');
}
