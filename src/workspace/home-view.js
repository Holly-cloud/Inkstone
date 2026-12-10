import { countWords } from '../chapters/chapter-model.js';
import { escape, fmt } from '../shared/ui/dom.js';
import { icon } from '../shared/ui/icons.js';

const PAGE = 24;
const stages = ['未开始', '写作中', '待审阅', '已完成'];
const norm = (value) => String(value ?? '').normalize('NFKC').toLowerCase();
const stamp = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : -Infinity;
const day = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short' });
const counts = new WeakMap();

export function mountHome(app, createdInSession) {
  const root = document.createElement('div');
  root.className = 'home';
  root.innerHTML = '<header class="home-topbar"><div class="home-brand brand"><span class="brand-mark">' + icon('brand') + '</span><strong>纸间 <span class="brand-alt">Inkstone</span></strong></div><span class="home-current" aria-current="page">首页</span><div class="home-top-actions"><button type="button" class="button home-continue" data-action="open-project">继续写作 →</button></div></header>' +
    '<main class="home-scroll"><div class="home-content"><header class="home-intro"><div><p class="home-kicker">本机作品库</p><h1 tabindex="-1">我的作品</h1><p class="page-description">所有作品都保存在本机。</p></div><button class="button primary home-new" type="button" data-action="new-project">＋ 新建作品</button></header>' +
    '<section class="home-shelf" aria-label="作品浏览"><div class="home-toolbar"><label class="home-search"><span class="sr-only">搜索作品</span><input type="search" placeholder="搜索书名、题材或章节"></label><select class="home-filter" aria-label="写作状态"><option value="">全部状态</option>' + stages.map((name) => '<option>' + name + '</option>').join('') + '</select><select class="home-sort" aria-label="排序方式"><option value="updatedAt">最近编辑</option><option value="words">字数最多</option><option value="createdAt">创建时间</option></select></div><p class="home-result" role="status"></p><ul class="home-grid" aria-label="作品"></ul><div class="home-empty home-no-match" hidden><h2>没有匹配的作品</h2><p>换个关键词，或恢复全部状态。</p><button type="button" class="button" data-action="home-reset">清除筛选</button></div><button type="button" class="button home-more" data-action="home-more">加载更多</button></section>' +
    '<section class="home-empty home-first" hidden><div class="home-empty-mark brand-mark">' + icon('book') + '</div><h2>先创建一本作品</h2><p><strong></strong> · 章纲和资料可以稍后补。</p><button class="button primary" type="button" data-action="new-project">＋ 新建作品</button></section></div></main>';
  const find = (selector) => root.querySelector(selector);
  const search = find('input'), filter = find('.home-filter'), sort = find('.home-sort');
  const grid = find('.home-grid'), more = find('.home-more'), scroll = find('.home-scroll');
  const continuation = find('.home-continue');
  let books = [], items = [], limit = PAGE, calculation = 0, offset = 0, focus = '';

  function cards(slice) {
    return slice.map(({ book, current, stage, detail, words }) => {
      const time = stamp(book.updatedAt);
      const meta = [book.genre?.trim(), current ? '上次打开' : ''].filter(Boolean).join(' · ');
      return '<li><button class="home-card" type="button" data-action="open-project" data-value="' + escape(book.id) + '"><span class="home-card-top">' + (meta ? '<span class="home-meta">' + escape(meta) + '</span>' : '') + '<span class="home-pill">' + stage + '</span></span><strong class="home-book-name">' + escape(book.title) + '</strong><span class="home-chapter">' + escape(detail) + '</span><span class="home-card-base"><span>' + book.chapters.length + ' 章 · <span data-home-words>' + (words === undefined ? '字数计算中' : fmt(words) + ' 字') + '</span></span><span>' + (time === -Infinity ? '编辑时间未知' : day.format(time)) + '</span></span></button></li>';
    }).join('');
  }

  function paint(append = false) {
    const term = norm(search.value).trim();
    items = books.filter((item) => (!filter.value || item.stage === filter.value) && (!term || item.search.some((text) => text.includes(term))));
    const waiting = sort.value === 'words' && items.some((item) => item.words === undefined);
    const value = sort.value === 'createdAt' ? ({ book }) => createdInSession.get(book) ?? stamp(book.createdAt) : sort.value === 'words' && !waiting ? (item) => item.words : ({ book }) => stamp(book.updatedAt);
    items.sort((a, b) => value(b) - value(a) || a.book.title.localeCompare(b.book.title, 'zh-CN') || a.book.id.localeCompare(b.book.id));
    const result = (items.length === books.length ? items.length : items.length + ' / ' + books.length) + ' 本作品' + (waiting ? ' · 正在计算字数，暂按最近编辑显示' : sort.value === 'createdAt' && items.length && items.every((item) => value(item) === -Infinity) ? ' · 创建时间均未知，按书名显示' : '');
    find('.home-result').textContent = result;
    if (append) grid.insertAdjacentHTML('beforeend', cards(items.slice(grid.children.length, limit)));
    else grid.innerHTML = cards(items.slice(0, limit));
    more.hidden = items.length <= limit;
    find('.home-no-match').hidden = items.length !== 0;
  }

  async function calculate() {
    const job = ++calculation;
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    const visible = items.slice(0, limit);
    const work = new Set([...visible, ...books]);
    let until = performance.now() + 7;
    for (const item of work) {
      if (job !== calculation || !root.isConnected) return;
      if (item.words !== undefined) continue;
      let total = 0;
      for (const chapter of item.book.chapters) {
        let entry = counts.get(chapter);
        if (!entry || entry.body !== chapter.body) {
          entry = { body: chapter.body, words: countWords(chapter.body) };
          counts.set(chapter, entry);
        }
        total += entry.words;
        if (performance.now() >= until) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          if (job !== calculation || !root.isConnected) return;
          until = performance.now() + 7;
        }
      }
      item.words = total;
      const label = grid.querySelector('[data-value="' + CSS.escape(item.book.id) + '"] [data-home-words]');
      if (label) label.textContent = fmt(total) + ' 字';
    }
    if (sort.value === 'words' && !grid.contains(document.activeElement)) paint();
    else if (sort.value === 'words') {
      const key = document.activeElement.dataset.value;
      paint();
      grid.querySelector('[data-value="' + CSS.escape(key) + '"]')?.focus({ preventScroll: true });
    }
  }

  function resetPage() { limit = PAGE; scroll.scrollTop = 0; paint(); void calculate(); }
  search.addEventListener('input', resetPage);
  filter.addEventListener('change', resetPage);
  sort.addEventListener('change', resetPage);
  find('[data-action="home-reset"]').onclick = () => { search.value = ''; filter.value = ''; resetPage(); search.focus(); };
  more.onclick = () => {
    const index = grid.children.length;
    limit += PAGE;
    paint(true);
    grid.children[index]?.firstElementChild.focus();
    void calculate();
  };
  root.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-action="open-project"]');
    if (!trigger) return;
    offset = scroll.scrollTop;
    focus = trigger === continuation ? 'continue' : trigger.dataset.value;
  });
  return { update(workspace, initialized) {
    const detached = !root.isConnected;
    if (detached) app.replaceChildren(root);
    books = workspace.projects.map((book) => {
      const current = book.id === workspace.projectId;
      const recorded = book.lastChapterId ?? (current ? workspace.chapterId : '');
      const selected = book.chapters.find((chapter) => chapter.id === recorded);
      const last = selected ?? book.chapters.findLast((chapter) => /\S/u.test(chapter.body));
      const stage = book.chapters.some((chapter) => chapter.pendingDraft) ? stages[2] : book.chapters.length && book.chapters.every((chapter) => chapter.state === '已完成') ? stages[3] : last && /\S/u.test(last.body) || book.chapters.some((chapter) => /\S/u.test(chapter.body)) ? stages[1] : stages[0];
      return { book, current, stage, detail: last ? (selected ? '继续位置' : '末章正文') + ' · 第 ' + (book.chapters.indexOf(last) + 1) + ' 章 · ' + last.title : '尚未开始正文', search: [book.title, book.genre, ...book.chapters.map((chapter) => chapter.title)].map(norm) };
    });
    const current = books.find((item) => item.current);
    continuation.hidden = !current;
    if (current) continuation.dataset.action = 'open-project'; else delete continuation.dataset.action;
    continuation.dataset.value = current?.book.id ?? '';
    find('.home-shelf').hidden = !books.length;
    find('.home-new').hidden = !books.length;
    find('.home-first').hidden = !!books.length;
    for (const [selector, action, active] of [['.home-new', 'new-project', books.length], ['.home-first button', 'new-project', !books.length], ['.home-no-match button', 'home-reset', books.length], ['.home-more', 'home-more', books.length]]) {
      const control = find(selector);
      if (active) control.dataset.action = action; else delete control.dataset.action;
    }
    find('.home-first strong').textContent = initialized ? '暂无作品' : '首次使用';
    paint();
    if (detached) {
      scroll.scrollTop = offset;
      const target = focus === 'continue' ? continuation : grid.querySelector('[data-value="' + CSS.escape(focus) + '"]');
      if (focus) (target ?? find('h1')).focus({ preventScroll: true });
    }
    if (books.length) void calculate();
  } };
}
