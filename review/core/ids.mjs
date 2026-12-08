import { normalizeNewlines } from './text.mjs';

function mix(text, seed, prime) {
  let hash = seed >>> 0;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, prime) >>> 0;
  }
  return hash >>> 0;
}

/**
 * 段落内容指纹：只对文本内容做哈希，段落 id 变化不影响它。
 * 引擎跑在渲染进程里（纸间的状态都在渲染层），没有 node:crypto，所以用纯 JS 的同步哈希：
 * 两路不同基数与乘数的 32 位 FNV-1a 拼成 64 位。这里只需要「文本变了指纹就变」，不需要密码学强度。
 */
export function fingerprint(text) {
  const source = normalizeNewlines(text);
  const high = mix(source, 0x811c9dc5, 0x01000193);
  const low = mix(source, 0x9747b28c, 0x85ebca6b);
  return high.toString(16).padStart(8, '0') + low.toString(16).padStart(8, '0');
}

/** 单调自增 id，计数器存在状态里，永不复用。 */
export function nextId(state, kind, prefix) {
  if (!state.counters) state.counters = {};
  state.counters[kind] = (state.counters[kind] ?? 0) + 1;
  return `${prefix}-${state.counters[kind]}`;
}

export function paraLabel(paraId) {
  return `¶${paraId}`;
}
