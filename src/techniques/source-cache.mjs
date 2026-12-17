// 范本原文只在需要本机比对时临时取入内存；不写入作品快照、界面状态或调用记录。
const cache = new Map();

export function setTechniqueSourceTexts(bookId, texts) {
  const map = new Map();
  if (texts && typeof texts === 'object') for (const [sourceId, text] of Object.entries(texts)) {
    if (typeof sourceId === 'string' && typeof text === 'string') map.set(sourceId, text);
  }
  if (map.size) cache.set(bookId, map); else cache.delete(bookId);
}

export function techniqueSourceText(bookId, sourceId) {
  return cache.get(bookId)?.get(sourceId) ?? null;
}

export function clearTechniqueSourceTexts(bookId) {
  cache.delete(bookId);
}

export function forgetTechniqueSource(bookId, sourceId) {
  cache.get(bookId)?.delete(sourceId);
}

export async function ensureTechniqueSources(book) {
  const desktop = globalThis.zhijianDesktop;
  if (!book?.id || !desktop?.techniqueSourceTexts) return;
  const ids = [...new Set((book.techniques?.cards ?? []).map((card) => card.sourceId).filter(Boolean))];
  if (!ids.length) { clearTechniqueSourceTexts(book.id); return; }
  try {
    const result = await desktop.techniqueSourceTexts(book.id, ids);
    if (result?.ok && result.value && typeof result.value === 'object') setTechniqueSourceTexts(book.id, result.value);
  } catch {}
}
