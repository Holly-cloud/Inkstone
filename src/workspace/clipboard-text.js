// 粘贴到纯文本输入区：统一换行，去掉不可见字符，把不换行空格还原。
// 单行输入沿用 Chromium 的规则，把换行折成空格。
const invisible = /[\u200B\uFEFF]/gu;
const nbsp = /\u00A0/gu;

export function nativePlainText(text, singleLine = false) {
  const value = String(text ?? '').replace(/\r\n?/gu, '\n');
  return singleLine ? value.replace(/\n/gu, ' ') : value;
}

export function normalizePastedText(text, singleLine = false) {
  return nativePlainText(text, singleLine).replace(invisible, '').replace(nbsp, ' ');
}

const blocks = new Set(['ADDRESS','ARTICLE','ASIDE','BLOCKQUOTE','DD','DIV','DL','DT','FIGCAPTION','FIGURE','FOOTER','FORM','H1','H2','H3','H4','H5','H6','HEADER','HR','LI','MAIN','NAV','OL','P','PRE','SECTION','TABLE','TBODY','TD','TH','THEAD','TR','UL']);
const skipped = new Set(['HEAD','NOSCRIPT','SCRIPT','STYLE','TEMPLATE','TITLE']);

// 剪贴板只有 HTML 时（某些富文本来源不附带纯文本），只取文字与段落换行，丢掉脚本样式和所有标签。
export function htmlToPlainText(html) {
  // 先去掉脚本、样式与注释：它们没有正文，内联样式还会在 CSP 下触发控制台告警。
  const cleaned = String(html ?? '').replace(/<!--[\s\S]*?-->/gu, '').replace(/<(script|style|noscript|template|title)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, '');
  const doc = new DOMParser().parseFromString(cleaned, 'text/html');
  let out = '';
  const breakBlock = () => {
    if (!out) return;
    if (out.endsWith('\n\n')) return;
    out += out.endsWith('\n') ? '\n' : '\n\n';
  };
  const boundary = (node) => !node || (node.nodeType === 1 && (blocks.has(node.nodeName) || node.nodeName === 'BR'));
  const visit = (node) => {
    if (node.nodeType === 3) {
      const value = node.nodeValue ?? '';
      if (!value.trim() && (boundary(node.previousSibling) || boundary(node.nextSibling) || node.parentElement?.nodeName === 'BODY')) return;
      out += value.replace(/[ \t\r\n]+/gu, ' ');
      return;
    }
    if (node.nodeType !== 1 || skipped.has(node.nodeName)) return;
    if (node.nodeName === 'BR') { out += '\n'; return; }
    if (node.nodeName === 'PRE') { breakBlock(); out += node.textContent ?? ''; breakBlock(); return; }
    const block = blocks.has(node.nodeName);
    if (block) breakBlock();
    for (const child of node.childNodes) visit(child);
    if (block) breakBlock();
  };
  for (const child of doc.body.childNodes) visit(child);
  return out.replace(/[ \t]+\n/gu, '\n').replace(/\n[ \t]+/gu, '\n').replace(/[ \t]{2,}/gu, ' ').replace(/\n{3,}/gu, '\n\n').trim();
}
