import { countWords } from '../chapters/chapter-model.js';
import { escape, fmt } from '../shared/ui/dom.js';
import { icon } from '../shared/ui/icons.js';

const PAGE = 24;
const stages = ['未开始', '写作中', '待审阅', '已完成'];
const stamp = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : -Infinity;
const day = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short' });
const counts = new WeakMap();

export function mountHome(app, { onDelete = null } = {}) {
  const root = document.createElement('div');
  root.className = 'home';
  root.innerHTML = '<header class="home-topbar"><div class="home-brand brand"><span class="brand-mark">' + icon('brand') + '</span><strong>纸间 <span class="brand-alt">Inkstone</span></strong></div><span class="home-current" aria-current="page">首页</span><div class="home-top-actions"><span class="update-slot" data-update-slot></span><button type="button" class="button home-continue" data-action="open-project">继续写作 →</button></div></header>' +
    '<main class="home-scroll"><div class="home-content"><header class="home-intro"><button class="button primary home-new" type="button" data-action="new-project">＋ 新建作品</button></header>' +
    '<section class="home-shelf" aria-label="作品浏览"><ul class="home-grid" aria-label="作品"></ul><button type="button" class="button home-more" data-action="home-more">加载更多</button></section>' +
    '<section class="home-empty home-first" hidden><div class="home-empty-mark brand-mark">' + icon('book') + '</div><h2>先创建一本作品</h2><p><strong></strong> · 章纲和资料可以稍后补。</p><button class="button primary" type="button" data-action="new-project">＋ 新建作品</button></section></div></main>';
  const find = (selector) => root.querySelector(selector);
  const grid = find('.home-grid'), more = find('.home-more'), scroll = find('.home-scroll');
  const continuation = find('.home-continue');
  let books = [], limit = PAGE, calculation = 0, offset = 0, focus = '', selected = '', focusIndex = null;

  const cardAt = (index) => grid.children[index]?.querySelector('.home-card') ?? null;
  const columns = () => getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
  // 选中态不靠 :focus-visible：鼠标点过或方向键移过来都要看得见。
  function mark(card) {
    selected = card?.dataset.value ?? '';
    for (const node of grid.querySelectorAll('.home-card')) node.dataset.selected = String(node === card);
  }

  function cards(slice) {
    return slice.map(({ book, current, stage, detail, words }) => {
      const time = stamp(book.updatedAt);
      const meta = [book.genre?.trim(), current ? '上次打开' : ''].filter(Boolean).join(' · ');
      return '<li><button class="home-card" type="button" data-action="open-project" data-value="' + escape(book.id) + '"><span class="home-card-top">' + (meta ? '<span class="home-meta">' + escape(meta) + '</span>' : '') + '<span class="home-pill">' + stage + '</span></span><strong class="home-book-name">' + escape(book.title) + '</strong><span class="home-chapter">' + escape(detail) + '</span><span class="home-card-base"><span>' + book.chapters.length + ' 章 · <span data-home-words>' + (words === undefined ? '字数计算中' : fmt(words) + ' 字') + '</span></span><span>' + (time === -Infinity ? '编辑时间未知' : day.format(time)) + '</span></span></button>'
        + (onDelete ? '<button class="button subtle home-delete" type="button" data-home-delete="' + escape(book.id) + '" aria-label="删除作品：' + escape(book.title) + '">删除作品</button>' : '') + '</li>';
    }).join('');
  }

  function paint(append = false) {
    if (append) grid.insertAdjacentHTML('beforeend', cards(books.slice(grid.children.length, limit)));
    else grid.innerHTML = cards(books.slice(0, limit));
    more.hidden = books.length <= limit;
    mark(selected ? grid.querySelector('[data-value="' + CSS.escape(selected) + '"]') : null);
    if (focusIndex !== null) {
      const index = focusIndex;
      focusIndex = null;
      // 等确认弹窗关掉再落焦点：原生弹窗关闭时会把焦点还给已经删掉的那张卡。
      requestAnimationFrame(() => {
        if (!root.isConnected) return;
        const target = cardAt(index) ?? cardAt(grid.children.length - 1);
        if (target) { target.focus({ preventScroll: true }); mark(target); }
        else find('.home-first button')?.focus({ preventScroll: true });
      });
    }
  }

  async function calculate() {
    const job = ++calculation;
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    const work = new Set([...books.slice(0, limit), ...books]);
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
  }

  more.onclick = () => {
    const index = grid.children.length;
    limit += PAGE;
    paint(true);
    grid.children[index]?.firstElementChild.focus();
    void calculate();
  };
  root.addEventListener('focusin', (event) => {
    const card = event.target.closest?.('.home-card');
    if (card && grid.contains(card)) mark(card);
  });
  // Delete 只接在卡片的焦点上；输入框、弹窗和非卡片按钮都走它们自己的按键。
  grid.addEventListener('keydown', (event) => {
    const card = event.target.closest?.('.home-card');
    if (!card || !grid.contains(card) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'Delete') {
      if (!onDelete) return;
      event.preventDefault();
      void onDelete(card.dataset.value);
      return;
    }
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowDown' ? columns() : event.key === 'ArrowUp' ? -columns() : 0;
    if (!step) return;
    const index = [...grid.children].indexOf(card.closest('li'));
    const next = cardAt(Math.max(0, Math.min(grid.children.length - 1, index + step)));
    if (next) { event.preventDefault(); next.focus({ preventScroll: true }); }
  });
  root.addEventListener('click', (event) => {
    const deletion = event.target.closest('[data-home-delete]');
    if (deletion) { void onDelete(deletion.dataset.homeDelete); return; }
    const trigger = event.target.closest('[data-action="open-project"]');
    if (!trigger) return;
    offset = scroll.scrollTop;
    focus = trigger === continuation ? 'continue' : trigger.dataset.value;
  });
  return {
    // 删除成功后把选中停回原位置；保存失败时调用返回值取消这个位置。
    remove(id) {
      const index = [...grid.children].findIndex((li) => li.querySelector('.home-card')?.dataset.value === id);
      if (index < 0) return () => {};
      focusIndex = index;
      return () => { focusIndex = null; };
    },
    // 更新提示只有这一处：首页顶栏与状态栏共用同一段标记。
    setUpdate(html) { find('[data-update-slot]').innerHTML = html; },
    update(workspace, initialized) {
    const detached = !root.isConnected;
    if (detached) app.replaceChildren(root);
    books = workspace.projects.map((book) => {
      const current = book.id === workspace.projectId;
      const recorded = book.lastChapterId ?? (current ? workspace.chapterId : '');
      const selected = book.chapters.find((chapter) => chapter.id === recorded);
      const last = selected ?? book.chapters.findLast((chapter) => /\S/u.test(chapter.body));
      const stage = book.chapters.some((chapter) => chapter.pendingDraft) ? stages[2] : book.chapters.length && book.chapters.every((chapter) => chapter.state === '已完成') ? stages[3] : last && /\S/u.test(last.body) || book.chapters.some((chapter) => /\S/u.test(chapter.body)) ? stages[1] : stages[0];
      return { book, current, stage, detail: last ? (selected ? '继续位置' : '末章正文') + ' · 第 ' + (book.chapters.indexOf(last) + 1) + ' 章 · ' + last.title : '尚未开始正文' };
    });
    books.sort((a, b) => stamp(b.book.updatedAt) - stamp(a.book.updatedAt) || a.book.title.localeCompare(b.book.title, 'zh-CN') || a.book.id.localeCompare(b.book.id));
    const current = books.find((item) => item.current);
    continuation.hidden = !current;
    if (current) continuation.dataset.action = 'open-project'; else delete continuation.dataset.action;
    continuation.dataset.value = current?.book.id ?? '';
    find('.home-shelf').hidden = !books.length;
    find('.home-new').hidden = !books.length;
    find('.home-first').hidden = !!books.length;
    for (const [selector, action, active] of [['.home-new', 'new-project', books.length], ['.home-first button', 'new-project', !books.length], ['.home-more', 'home-more', books.length]]) {
      const control = find(selector);
      if (active) control.dataset.action = action; else delete control.dataset.action;
    }
    find('.home-first strong').textContent = initialized ? '暂无作品' : '首次使用';
    paint();
    if (detached) {
      scroll.scrollTop = offset;
      const target = focus === 'continue' ? continuation : grid.querySelector('[data-value="' + CSS.escape(focus) + '"]');
      if (focus) (target ?? find('.home-new')).focus({ preventScroll: true });
      if (target?.classList.contains('home-card')) mark(target);
    }
    if (books.length) void calculate();
  } };
}
