// 共享信息侧栏：信息量大、分节多的内容/阅读页用 sticky 目录与概览摘要约束版面。
// 样式在 workspace/ui/patterns/info-rail.css；本文件不绑定业务数据，滚动高亮与键盘操作由 syncInfoRails 接管。
import { escape } from './dom.js';

const DESKTOP_QUERY = '(min-width: 1160px)';
const railTimers = new WeakMap();
const boundScrollers = new WeakSet();
const trackedScrollers = new Set();
const railFrames = new WeakMap();
let resizeBound = false;

function railTag(label, tone, kind) {
  if (!label) return '';
  return '<span class="ui-info-rail-tag" data-kind="' + kind + '"' + (tone ? ' data-rail-tone="' + escape(tone) + '"' : '') + '>' + escape(label) + '</span>';
}

export function infoRail({ id = '', ariaLabel = '本页目录与摘要', heading = '本页目录', toggleLabel = '本页目录', items = [], summary = [], note = null, lead = '', meta = '', actions = '', actionsLabel = '本页操作', className = '', attrs = '' } = {}) {
  const list = items.map((item) => {
    const target = item.target ?? item.id ?? '';
    if (!target) return '';
    const meta = railTag(item.source?.label, item.source?.tone ?? 'user', 'source')
      + railTag(item.state?.label, item.state?.tone ?? 'neutral', 'state');
    return '<li class="ui-info-rail-entry"><a class="ui-info-rail-item" href="#' + escape(target) + '" data-info-rail-link="' + escape(target) + '"'
      + (item.current ? ' aria-current="location"' : '') + '>'
      + '<span class="ui-info-rail-no">' + escape(item.number ?? '') + '</span>'
      + '<span class="ui-info-rail-text"><span class="ui-info-rail-title">' + escape(item.title ?? '') + '</span>'
      + (meta ? '<span class="ui-info-rail-meta">' + meta + '</span>' : '')
      + '</span></a></li>';
  }).filter(Boolean).join('');
  const facts = summary.map((fact) => '<div class="ui-info-rail-fact"' + (fact.tone ? ' data-rail-tone="' + escape(fact.tone) + '"' : '') + '><dt>' + escape(fact.label ?? '') + '</dt><dd>' + escape(fact.value ?? '') + '</dd></div>').join('');
  const overview = facts || note?.label
    ? '<div class="ui-info-rail-overview">' + (facts ? '<dl class="ui-info-rail-facts">' + facts + '</dl>' : '')
      + (note?.label ? '<p class="ui-info-rail-note" data-rail-tone="' + escape(note.tone ?? 'neutral') + '" role="status">' + escape(note.label) + '</p>' : '')
      + '</div>'
    : '';
  const first = items.find((item) => item.target ?? item.id) ?? null;
  const current = items.find((item) => item.current) ?? first;
  const currentText = current ? [current.number, current.title].filter(Boolean).join(' ') : '';
  return '<aside class="ui-info-rail' + (className ? ' ' + className : '') + '"' + (id ? ' id="' + escape(id) + '"' : '') + ' data-info-rail aria-label="' + escape(ariaLabel) + '"' + (attrs ? ' ' + attrs : '') + '>'
    + (lead ? '<div class="ui-info-rail-top" data-info-rail-top>' + lead + '</div>' : '')
    + '<details class="ui-info-rail-fold" data-info-rail-fold open>'
    + '<summary class="ui-info-rail-toggle"><span class="ui-info-rail-toggle-label">' + escape(toggleLabel) + '</span><span class="ui-info-rail-toggle-current" data-info-rail-current>' + escape(currentText) + '</span></summary>'
    + '<div class="ui-info-rail-panel">'
    + '<p class="ui-info-rail-heading" aria-hidden="true">' + escape(heading) + '</p>'
    + '<nav class="ui-info-rail-nav" aria-label="' + escape(heading) + '"><ol class="ui-info-rail-list">' + list + '</ol></nav>'
    + overview
    + (meta ? '<div class="ui-info-rail-meta" data-info-rail-meta>' + meta + '</div>' : '')
    + '</div></details>'
    + (actions ? '<div class="ui-info-rail-actions" data-info-rail-actions role="group" aria-label="' + escape(actionsLabel) + '">' + actions + '</div>' : '')
    + '</aside>';
}

export function infoRailLayout({ rail = '', main = '', className = '', attrs = '' } = {}) {
  return '<div class="ui-info-rail-layout' + (className ? ' ' + className : '') + '" data-info-rail-layout' + (attrs ? ' ' + attrs : '') + '>' + rail + '<div class="ui-info-rail-main">' + main + '</div></div>';
}

function desktopViewport() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(DESKTOP_QUERY).matches : true;
}

function railLinks(rail) {
  return [...rail.querySelectorAll('[data-info-rail-link]')];
}

function railScroller(rail) {
  return rail.closest('.main-scroll');
}

function railTarget(rail, id) {
  const target = document.getElementById(id);
  if (!target) return null;
  const layout = rail.closest('[data-info-rail-layout]');
  return layout && !layout.contains(target) ? null : target;
}

function setRailActive(rail, activeId) {
  let current = null;
  for (const link of railLinks(rail)) {
    if (link.dataset.infoRailLink === activeId) { link.setAttribute('aria-current', 'location'); current = link; }
    else link.removeAttribute('aria-current');
  }
  const label = rail.querySelector('[data-info-rail-current]');
  if (label && current) {
    const number = current.querySelector('.ui-info-rail-no')?.textContent ?? '';
    const title = current.querySelector('.ui-info-rail-title')?.textContent ?? '';
    label.textContent = [number, title].filter(Boolean).join(' ');
  }
  return current;
}

function updateRailActive(rail) {
  if (rail.dataset.infoRailJump) return;
  const links = railLinks(rail);
  if (!links.length) return;
  let activeId = links[0].dataset.infoRailLink;
  const scroller = railScroller(rail);
  if (scroller) {
    const bounds = scroller.getBoundingClientRect();
    const threshold = bounds.top + 96;
    for (const link of links) {
      const target = railTarget(rail, link.dataset.infoRailLink);
      if (target && target.getBoundingClientRect().top <= threshold) activeId = link.dataset.infoRailLink;
    }
    if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) activeId = links[links.length - 1].dataset.infoRailLink;
  } else if (typeof window !== 'undefined') {
    for (const link of links) {
      const target = railTarget(rail, link.dataset.infoRailLink);
      if (target && target.getBoundingClientRect().top <= 96) activeId = link.dataset.infoRailLink;
    }
  }
  setRailActive(rail, activeId);
}

function updateScroller(scroller) {
  if (!scroller?.isConnected) return;
  for (const rail of scroller.querySelectorAll('[data-info-rail]')) updateRailActive(rail);
}

function bindScroller(scroller) {
  if (!scroller || boundScrollers.has(scroller)) return;
  boundScrollers.add(scroller);
  trackedScrollers.add(scroller);
  const schedule = () => {
    if (railFrames.has(scroller)) return;
    const run = () => { railFrames.delete(scroller); updateScroller(scroller); };
    if (typeof requestAnimationFrame === 'function') railFrames.set(scroller, requestAnimationFrame(run));
    else run();
  };
  scroller.addEventListener('scroll', schedule, { passive: true });
  scroller.addEventListener('scrollend', () => {
    const pinned = [];
    for (const rail of scroller.querySelectorAll('[data-info-rail]')) {
      const pin = rail.dataset.infoRailJump;
      delete rail.dataset.infoRailJump;
      if (pin) pinned.push([rail, pin]);
    }
    updateScroller(scroller);
    // 点击目录后的落点即使已在页底，也保留刚点击的分节高亮。
    for (const [rail, pin] of pinned) setRailActive(rail, pin);
  });
}

function bindResize() {
  if (resizeBound || typeof window === 'undefined') return;
  resizeBound = true;
  window.addEventListener('resize', () => {
    const desktop = desktopViewport();
    for (const scroller of [...trackedScrollers]) {
      if (!scroller.isConnected) { trackedScrollers.delete(scroller); continue; }
      for (const rail of scroller.querySelectorAll('[data-info-rail]')) {
        const fold = rail.querySelector('[data-info-rail-fold]');
        const mode = desktop ? 'wide' : 'narrow';
        if (fold && fold.dataset.railViewport !== mode) { fold.dataset.railViewport = mode; fold.open = desktop; }
        updateRailActive(rail);
      }
    }
  });
}

function bindRail(rail) {
  if (rail.dataset.infoRailBound === '1') return;
  rail.dataset.infoRailBound = '1';
  rail.addEventListener('click', (event) => {
    const link = event.target.closest?.('[data-info-rail-link]');
    if (!link || !rail.contains(link)) return;
    event.preventDefault();
    const id = link.dataset.infoRailLink;
    const target = railTarget(rail, id);
    if (!target) return;
    if (!target.hasAttribute('tabindex') && !/^(A|BUTTON|INPUT|SELECT|TEXTAREA)$/u.test(target.tagName)) target.setAttribute('tabindex', '-1');
    setRailActive(rail, id);
    const fold = rail.querySelector('[data-info-rail-fold]');
    // 窄屏先收起目录再量目标位置，避免折叠改变布局后滚动落点偏移。
    if (fold && fold.open && !desktopViewport()) fold.open = false;
    const scroller = railScroller(rail);
    const reduce = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior = reduce ? 'auto' : 'smooth';
    rail.dataset.infoRailJump = id;
    const clearJump = () => {
      if (rail.dataset.infoRailJump !== id) return;
      delete rail.dataset.infoRailJump;
      // 短页面滚到底时也保留用户刚点击的分节，不被「触底取最后一项」覆盖。
      setRailActive(rail, id);
    };
    if (scroller) {
      const top = Math.max(0, scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16);
      if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ top, behavior });
      else scroller.scrollTop = top;
    } else if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'start', behavior });
    target.focus?.({ preventScroll: true });
    const previous = railTimers.get(rail);
    if (previous) clearTimeout(previous);
    railTimers.set(rail, setTimeout(clearJump, reduce ? 0 : 700));
  });
  rail.addEventListener('keydown', (event) => {
    const link = event.target.closest?.('[data-info-rail-link]');
    if (!link || !rail.contains(link)) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const links = railLinks(rail);
    const index = links.indexOf(link);
    if (index < 0) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? links.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length;
    links[next].focus();
  });
}

export function syncInfoRails(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof document === 'undefined' || typeof root.querySelectorAll !== 'function') return 0;
  const rails = [...(root.querySelectorAll('[data-info-rail]') ?? [])];
  const desktop = desktopViewport();
  for (const rail of rails) {
    const fold = rail.querySelector('[data-info-rail-fold]');
    if (fold) { fold.dataset.railViewport = desktop ? 'wide' : 'narrow'; fold.open = desktop; }
    bindRail(rail);
    const scroller = railScroller(rail);
    if (scroller) bindScroller(scroller);
    const pin = rail.dataset.infoRailPin;
    if (pin) { delete rail.dataset.infoRailPin; setRailActive(rail, pin); }
    else updateRailActive(rail);
  }
  bindResize();
  return rails.length;
}
