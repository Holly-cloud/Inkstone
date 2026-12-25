// 改稿模式切换光效的落位与播放：只做一次性测量与 class 切换，动画全部由 CSS transform/opacity 完成。
export const REVIEW_HINT_TEXT = '用鼠标划取一句或一段文字，写下你想对AI说的话。';
export const REVIEW_WAVE_ENTER_MS = 1140;
export const REVIEW_WAVE_EXIT_MS = 500;

let waveTimer = 0;

function reviewReducedMotion() {
  return Boolean(typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

export function cancelReviewWave(layer = typeof document === 'undefined' ? null : document.getElementById('wb-review-wave')) {
  clearTimeout(waveTimer);
  waveTimer = 0;
  if (!layer) return;
  layer.getAnimations?.({ subtree: true }).forEach((animation) => animation.cancel());
  layer.classList.remove('is-enter', 'is-exit');
}

export function playReviewWave(layer, button, kind) {
  cancelReviewWave(layer);
  if (!layer || !button || reviewReducedMotion()) return false;
  const layerRect = layer.getBoundingClientRect();
  const buttonRect = button.getBoundingClientRect();
  if (!layerRect.width || !layerRect.height) return false;
  layer.style.setProperty('--ox', Math.round(buttonRect.left + buttonRect.width / 2 - layerRect.left) + 'px');
  layer.style.setProperty('--oy', Math.round(buttonRect.top + buttonRect.height / 2 - layerRect.top) + 'px');
  layer.style.setProperty('--travel', Math.round(Math.hypot(layerRect.width, layerRect.height) / 2 + 190) + 'px');
  const entering = kind === 'enter';
  layer.classList.add(entering ? 'is-enter' : 'is-exit');
  waveTimer = window.setTimeout(() => {
    layer.classList.remove('is-enter', 'is-exit');
    waveTimer = 0;
  }, (entering ? REVIEW_WAVE_ENTER_MS : REVIEW_WAVE_EXIT_MS) + 40);
  return true;
}
