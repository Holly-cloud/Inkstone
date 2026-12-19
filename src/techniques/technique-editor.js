// 「范本与爽点」独立面板控制器：本机范本保存/预览/删除、逐块提取、技法卡编辑与启停。
import { techniquesOf, setTechniquesEnabled, setCardEnabled, addTechniqueCard, updateTechniqueCard, removeTechniqueCard, MAX_SOURCE_CHARS } from './model.mjs';
import { techniquePanel } from './technique-view.js';
import { ensureTechniqueSources, forgetTechniqueSource } from './source-cache.mjs';

const parseList = (value, max, itemMax) => [...new Set(String(value ?? '').split(/[,，\n]/u).map((item) => item.trim().slice(0, itemMax)).filter(Boolean))].slice(0, max);
const parseRhythm = (value) => String(value ?? '').split(/[,，\s]+/u).map((item) => Number(item.trim())).filter((item) => Number.isFinite(item) && item >= 0 && item <= 100).map((item) => Math.round(item)).slice(0, 8);

const blankCardDraft = () => ({ title: '', type: '', scope: 'scene', tags: '', setup: '', expectation: '', pressure: '', emotion: '', trigger: '', payoff: '', change: '', hook: '', rhythm: '', lengthHint: '', formula: '', avoid: '' });
const cardToDraft = (card) => ({
  title: card.title, type: card.type, scope: card.scope, tags: card.tags.join('，'),
  setup: card.logic.setup, expectation: card.logic.expectation, pressure: card.logic.pressure, emotion: card.logic.emotion.join('，'),
  trigger: card.logic.trigger, payoff: card.logic.payoff, change: card.logic.change, hook: card.logic.hook,
  rhythm: card.logic.rhythm.join('，'), lengthHint: card.logic.lengthHint, formula: card.logic.formula, avoid: card.avoid.join('，'),
});
const draftToPatch = (draft) => ({
  title: String(draft.title ?? '').trim().slice(0, 40), type: String(draft.type ?? '').trim().slice(0, 20),
  scope: ['scene', 'beat', 'chapter-hook'].includes(draft.scope) ? draft.scope : 'scene',
  tags: parseList(draft.tags, 8, 16),
  logic: {
    setup: String(draft.setup ?? '').trim().slice(0, 110), expectation: String(draft.expectation ?? '').trim().slice(0, 110),
    pressure: String(draft.pressure ?? '').trim().slice(0, 110), emotion: parseList(draft.emotion, 8, 12),
    trigger: String(draft.trigger ?? '').trim().slice(0, 110), payoff: String(draft.payoff ?? '').trim().slice(0, 110),
    change: String(draft.change ?? '').trim().slice(0, 110), hook: String(draft.hook ?? '').trim().slice(0, 110),
    rhythm: parseRhythm(draft.rhythm), lengthHint: String(draft.lengthHint ?? '').trim().slice(0, 60),
    formula: String(draft.formula ?? '').trim().slice(0, 150),
  },
  avoid: parseList(draft.avoid, 20, 40),
});

export function createTechniqueEditor({ dialog, project, saveBook, refreshPage, notice, roleLineLabel, isBusy }) {
  const desktop = globalThis.zhijianDesktop;
  const state = { open: false, book: null, tab: 'sources', sources: [], evidence: {}, form: {}, pasteText: '', preview: null,
    viewingSource: null, confirm: null, progress: null, extractPlan: null, extractRunning: false, extractCancel: false, currentRequest: null,
    editingCard: null, cardDraft: null, error: '', busy: false };

  const busyNow = () => Boolean(isBusy?.()) || state.extractRunning;
  const setError = (message) => { state.error = message || ''; if (message) notice(message); };

  async function refresh(book) {
    if (!desktop?.techniqueListSources) return;
    try {
      const sources = await desktop.techniqueListSources(book.id);
      if (sources?.ok) state.sources = Array.isArray(sources.value) ? sources.value : [];
      else if (sources && !sources.ok) state.error = sources.error || '';
      const cardIds = techniquesOf(book).cards.map((card) => card.id);
      const evidence = cardIds.length ? await desktop.techniqueEvidence(book.id, cardIds) : { ok: true, value: {} };
      state.evidence = evidence?.ok && evidence.value ? evidence.value : {};
    } catch { /* 下次打开再读 */ }
  }

  async function persist(book) {
    try { await saveBook(book); return true; }
    catch (error) { setError(error?.message || '保存失败，请重试。'); render(); return false; }
  }

  function close({ silent = false } = {}) {
    if (state.extractRunning) {
      if (!silent) notice('提取进行中，请先点「取消提取」或等它完成，再关闭面板。');
      else { state.extractCancel = true; if (state.currentRequest) void desktop?.cancel?.(state.currentRequest); }
      if (!silent) return;
    }
    state.open = false;
    state.confirm = null;
    state.viewingSource = null;
    state.editingCard = null;
    try { if (dialog.open) dialog.close(); } catch {}
    if (!silent) refreshPage?.();
  }

  function render() {
    if (!state.open) return;
    const book = project();
    if (!book) { close({ silent: true }); return; }
    state.book = book;
    state.busy = busyNow();
    dialog.innerHTML = techniquePanel(book, { tab: state.tab, sources: state.sources, evidence: state.evidence, form: state.form,
      pasteText: state.pasteText, preview: state.preview, viewingSource: state.viewingSource, confirm: state.confirm, progress: state.progress,
      extractPlan: state.extractPlan, editingCard: state.editingCard, cardDraft: state.cardDraft, error: state.error, busy: state.busy,
      roleLabel: roleLineLabel?.('exemplar') || '' });
    dialog.setAttribute('data-panel', 'techniques');
    dialog.setAttribute('aria-labelledby', 'techniques-title');
  }

  async function refreshBoth(book) {
    await refresh(book);
    await ensureTechniqueSources(book);
  }

  async function runExtraction(book, sourceId, pending) {
    if (busyNow()) { setError('有生成任务正在运行，暂不能提取范本。'); render(); return; }
    if (!pending.length) { notice('没有待提取的分块。'); return; }
    state.confirm = null;
    state.extractRunning = true;
    state.extractCancel = false;
    state.error = '';
    state.progress = { sourceId, total: pending.length, done: 0, added: 0, rejected: 0, rejectedReasons: [], status: 'running', current: pending[0] };
    render();
    let failed = false;
    for (const chunkIndex of pending) {
      if (state.extractCancel) break;
      state.progress = { ...state.progress, current: chunkIndex, status: 'running' };
      render();
      const requestId = crypto.randomUUID();
      state.currentRequest = requestId;
      let result;
      try { result = await desktop.generate(requestId, 'technique-extract', { projectId: book.id, sourceId, chunkIndex }); }
      catch (error) { result = { ok: false, error: error?.message || '提取请求失败' }; }
      state.currentRequest = null;
      if (state.extractCancel) break;
      if (!result?.ok) {
        failed = true;
        state.progress = { ...state.progress, status: 'failed', failedChunk: chunkIndex, error: result?.error || '提取失败' };
        break;
      }
      const items = Array.isArray(result.value?.items) ? result.value.items : [];
      let added = 0;
      for (const card of items) {
        try {
          if (!book.techniques?.cards?.some((item) => item.id === card.id)) { addTechniqueCard(book, card); added += 1; }
        } catch { /* 单张卡不合格时跳过，保留其它结果 */ }
      }
      const rejectedNow = Number.isSafeInteger(result.value?.rejected) ? result.value.rejected : 0;
      const reasons = Array.isArray(result.value?.rejectedReasons) ? result.value.rejectedReasons : [];
      state.progress = { ...state.progress, done: state.progress.done + 1, added: state.progress.added + added, rejected: (state.progress.rejected ?? 0) + rejectedNow, rejectedReasons: [...new Set([...(state.progress.rejectedReasons ?? []), ...reasons])].slice(0, 5) };
      if (added) {
        try { await saveBook(book); }
        catch (error) { failed = true; state.progress = { ...state.progress, status: 'failed', failedChunk: chunkIndex, error: error?.message || '保存失败' }; break; }
      }
      await refreshBoth(book);
      render();
    }
    state.extractRunning = false;
    state.currentRequest = null;
    if (!failed) state.progress.status = state.extractCancel ? 'cancelled' : 'done';
    await refreshBoth(book);
    render();
    if (state.progress.status === 'done') notice('范本提取完成：草稿卡已保存，请在「技法卡」核对证据、编辑并标为可用。');
    else if (state.progress.status === 'failed') notice('第 ' + (state.progress.failedChunk + 1) + ' 块提取失败：' + state.progress.error + '；已完成块保留。');
    else notice('已取消提取；已完成块与草稿卡保留。');
  }

  async function handle(action, value) {
    const book = project();
    if (!book) return;
    state.book = book;
    switch (action) {
      case 'techniques-close': close(); return;
      case 'techniques-tab':
        state.tab = value === 'cards' ? 'cards' : 'sources';
        state.confirm = null; state.error = '';
        render(); return;
      case 'technique-confirm-cancel':
        state.confirm = null; render(); return;
      case 'technique-source-clear':
        state.pasteText = ''; state.preview = null; state.form = {}; state.error = ''; render(); return;
      case 'technique-choose-file': {
        if (busyNow()) { setError('任务运行中，稍后再选择范本文件。'); return; }
        setError('');
        const result = await desktop?.techniqueChooseSourceFile?.();
        if (result?.ok && result.value) { state.preview = result.value; state.pasteText = ''; render(); }
        else if (result && !result.ok) { setError(result.error || '读取范本文件失败。'); render(); }
        return;
      }
      case 'technique-source-save': {
        if (busyNow()) { setError('任务运行中，稍后再保存范本。'); return; }
        const name = String(state.form.name ?? '').trim();
        const text = state.preview?.text ?? state.pasteText ?? '';
        if (!name) { setError('请填写范本名称。'); render(); return; }
        if (!text.trim()) { setError('请粘贴范本片段或选择 TXT 文件。'); render(); return; }
        const chars = [...text.replace(/\s/gu, '')].length;
        if (chars > MAX_SOURCE_CHARS) { setError('范本超过 ' + MAX_SOURCE_CHARS + ' 字上限，请分片段录入。'); render(); return; }
        setError('');
        const result = await desktop.techniqueSaveSource({ projectId: book.id, name, genre: state.form.genre ?? '', note: state.form.note ?? '', text });
        if (!result?.ok) { setError(result?.error || '保存范本失败。'); render(); return; }
        state.preview = null; state.pasteText = ''; state.form = {};
        await refreshBoth(book);
        notice('范本已保存到本机范本区。');
        render(); return;
      }
      case 'technique-source-view': {
        const result = await desktop.techniqueReadSource(book.id, value);
        if (!result?.ok) { setError(result?.error || '读取范本失败。'); render(); return; }
        state.viewingSource = { id: result.value.id, name: result.value.name, text: result.value.text };
        render(); return;
      }
      case 'technique-source-view-close':
        state.viewingSource = null; render(); return;
      case 'technique-source-delete-ask':
        state.confirm = { type: 'source-delete', id: value }; render(); return;
      case 'technique-source-delete-confirm': {
        if (busyNow()) { setError('任务运行中，稍后再删除范本。'); return; }
        const id = state.confirm?.id;
        const result = await desktop.techniqueDeleteSource(book.id, id);
        if (!result?.ok) { setError(result?.error || '删除范本失败。'); render(); return; }
        forgetTechniqueSource(book.id, id);
        if (state.viewingSource?.id === id) state.viewingSource = null;
        if (state.extractPlan?.sourceId === id) state.extractPlan = null;
        state.confirm = null;
        await refreshBoth(book);
        notice('范本已删除；由它提取的技法卡保留，但失去原文证据与照搬比对。');
        render(); return;
      }
      case 'technique-extract': {
        if (busyNow()) { setError('有生成任务正在运行，暂不能提取范本。'); render(); return; }
        const source = state.sources.find((item) => item.id === value);
        if (!source) { setError('范本不存在，可能已删除。'); render(); return; }
        const plan = await desktop.techniqueChunkPlan(book.id, value);
        if (!plan?.ok) { setError(plan?.error || '读取范本分块失败。'); render(); return; }
        const chunks = plan.value.chunks ?? [], extracted = plan.value.extracted ?? [];
        const pending = chunks.filter((chunk) => !extracted.includes(chunk.index)).map((chunk) => chunk.index);
        if (!chunks.length) { setError('范本没有可提取的文本。'); render(); return; }
        if (!pending.length) { notice('这份范本的各个分块都已提取过；可在「技法卡」核对或继续编辑。'); return; }
        state.extractPlan = { sourceId: source.id, name: source.name, chars: source.chars, chunks, extracted, pending };
        state.confirm = { type: 'extract', sourceId: source.id };
        state.error = '';
        render(); return;
      }
      case 'technique-extract-confirm': {
        if (!state.extractPlan) return;
        await runExtraction(book, state.extractPlan.sourceId, state.extractPlan.pending);
        return;
      }
      case 'technique-extract-retry':
        await handle('technique-extract', value || state.progress?.sourceId);
        return;
      case 'technique-extract-cancel':
        state.extractCancel = true;
        if (state.currentRequest) { try { await desktop.cancel(state.currentRequest); } catch {} }
        render(); return;
      case 'techniques-toggle-enabled': {
        if (busyNow()) { setError('任务运行中，稍后再改总开关。'); return; }
        setTechniquesEnabled(book, !techniquesOf(book).enabled);
        if (await persist(book)) render();
        return;
      }
      case 'technique-card-new':
        if (busyNow()) { setError('任务运行中，稍后再新建技法卡。'); return; }
        state.editingCard = { id: 'new' }; state.cardDraft = blankCardDraft(); state.confirm = null; state.error = ''; render(); return;
      case 'technique-card-edit': {
        if (busyNow()) { setError('任务运行中，稍后再编辑技法卡。'); return; }
        const card = techniquesOf(book).cards.find((item) => item.id === value);
        if (!card) return;
        state.editingCard = { id: card.id }; state.cardDraft = cardToDraft(card); state.confirm = null; state.error = ''; render(); return;
      }
      case 'technique-card-edit-cancel':
        state.editingCard = null; state.cardDraft = null; state.error = ''; render(); return;
      case 'technique-card-save': {
        if (busyNow()) { setError('任务运行中，稍后再保存技法卡。'); return; }
        const patch = draftToPatch(state.cardDraft ?? {});
        if (!patch.title || !patch.type) { setError('技法卡需要名称和类型。'); render(); return; }
        try {
          if (state.editingCard?.id === 'new') addTechniqueCard(book, { ...patch, provenance: 'manual', status: 'ready', enabled: true });
          else updateTechniqueCard(book, state.editingCard.id, patch);
        } catch (error) { setError(error?.message || '保存技法卡失败。'); render(); return; }
        if (await persist(book)) {
          state.editingCard = null; state.cardDraft = null; state.error = '';
          render();
        }
        return;
      }
      case 'technique-card-ready': {
        if (busyNow()) { setError('任务运行中，稍后再标为可用。'); return; }
        try { updateTechniqueCard(book, value, { status: 'ready' }); } catch (error) { setError(error.message); render(); return; }
        if (await persist(book)) render();
        return;
      }
      case 'technique-card-toggle': {
        if (busyNow()) { setError('任务运行中，稍后再改单卡启停。'); return; }
        const card = techniquesOf(book).cards.find((item) => item.id === value);
        if (!card) return;
        setCardEnabled(book, value, !card.enabled);
        if (await persist(book)) render();
        return;
      }
      case 'technique-card-copy': {
        if (busyNow()) { setError('任务运行中，稍后再复制技法卡。'); return; }
        const card = techniquesOf(book).cards.find((item) => item.id === value);
        if (!card) return;
        try {
          addTechniqueCard(book, { title: (card.title + '（副本）').slice(0, 40), type: card.type, scope: card.scope, tags: [...card.tags], logic: { ...card.logic, emotion: [...card.logic.emotion], rhythm: [...card.logic.rhythm] }, avoid: [...card.avoid], status: 'draft', enabled: true, provenance: 'manual' });
        } catch (error) { setError(error.message); render(); return; }
        if (await persist(book)) { state.error = ''; render(); }
        return;
      }
      case 'technique-card-delete-ask':
        state.confirm = { type: 'card-delete', id: value }; render(); return;
      case 'technique-card-delete-confirm': {
        if (busyNow()) { setError('任务运行中，稍后再删除技法卡。'); return; }
        const id = state.confirm?.id;
        if (!id) return;
        removeTechniqueCard(book, id);
        try { await desktop.techniqueDeleteCardEvidence(book.id, id); } catch {}
        state.confirm = null;
        if (state.editingCard?.id === id) { state.editingCard = null; state.cardDraft = null; }
        if (await persist(book)) { await refreshBoth(book); render(); }
        return;
      }
      default: return;
    }
  }

  dialog?.addEventListener('click', (event) => {
    const target = event.target.closest?.('[data-action]');
    if (!target || !dialog.contains(target)) return;
    const action = target.dataset.action || '';
    if (!action.startsWith('technique')) return;
    event.preventDefault();
    if (target.disabled) return;
    void handle(action, target.dataset.value ?? '');
  });
  const syncField = (event) => {
    const name = event.target?.name;
    if (!name) return;
    const value = event.target.value;
    if (name === 'technique-paste') state.pasteText = value;
    else if (name.startsWith('technique-source-')) state.form[name.replace(/^technique-source-/, '')] = value;
    else if (name.startsWith('card-')) { state.cardDraft ??= blankCardDraft(); state.cardDraft[name.replace(/^card-/, '')] = value; }
  };
  dialog?.addEventListener('input', syncField);
  dialog?.addEventListener('change', syncField);
  dialog?.addEventListener('cancel', (event) => { event.preventDefault(); close(); });

  async function show() {
    const book = project();
    if (!book) return;
    if (!desktop?.techniqueListSources) { notice('「吸引读者的写法」需要在桌面应用中打开。'); return; }
    if (state.open) return;
    state.open = true; state.book = book; state.error = ''; state.confirm = null; state.progress = null;
    state.extractPlan = null; state.viewingSource = null; state.editingCard = null; state.cardDraft = null;
    render();
    if (!dialog.open) dialog.showModal();
    await refresh(book);
    render();
    dialog.querySelector('[data-action="techniques-close"]')?.focus({ preventScroll: true });
  }

  return { get open() { return state.open; }, show, render, reset() {
    state.extractCancel = true;
    if (state.currentRequest) { try { void desktop?.cancel?.(state.currentRequest); } catch {} }
    state.currentRequest = null; state.extractRunning = false;
    close({ silent: true });
    state.sources = []; state.evidence = {}; state.confirm = null; state.progress = null; state.extractPlan = null;
    state.preview = null; state.pasteText = ''; state.form = {}; state.error = ''; state.editingCard = null; state.cardDraft = null;
  } };
}
