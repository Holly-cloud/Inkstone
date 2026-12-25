(function () {
  'use strict';
  const api = window.inkstoneInstaller;
  let state = null;
  let busy = false;
  let overlayResolve = null;
  let dialogTrigger = null;
  let lastPage = null;
  let lastFailure = null;
  let footerSig = '';

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => Array.from(document.querySelectorAll(selector));
  const pages = $$('.page');
  const pathInput = $('#path-input');
  const pathError = $('#path-error');
  const overlay = $('#overlay');
  const dialogTitle = $('#dialog-title');
  const dialogText = $('#dialog-text');
  const dialogSafe = $('#dialog-safe');
  const dialogDestructive = $('#dialog-destructive');
  const footMeta = $('#foot-meta');
  const footActions = $('#foot-actions');

  const STEPS = [
    { id: 'welcome', label: '开始安装' },
    { id: 'location', label: '安装位置' },
    { id: 'installing', label: '安装中' },
    { id: 'finish', label: '完成' },
  ];
  const PHASE_STATUS = { prepare: '正在准备安装…', write: '正在写入应用文件…', finish: '正在创建快捷方式…' };
  const CANCELLED_FALLBACK = '已写入的文件可能不完整，可重新安装。';

  function stepIndex(page) {
    const index = STEPS.findIndex((step) => step.id === page);
    return index < 0 ? 0 : index;
  }

  function footerConfig() {
    if (!state) return { meta: '', actions: [] };
    const size = state.sizeText || '326 MB';
    const version = state.version || '0.4.1';
    if (state.page === 'welcome') {
      return {
        meta: '版本 ' + version + ' · 约需 ' + size + ' 空间',
        actions: [
          { label: '取消', kind: 'ghost', action: 'cancel' },
          { label: '下一步', kind: 'primary', action: 'next', id: 'welcome-next' },
        ],
      };
    }
    if (state.page === 'location') {
      return {
        meta: '需要 ' + size + ' · 可用 ' + (state.freeText || '—'),
        actions: [
          { label: '上一步', kind: 'ghost', action: 'back' },
          { label: '取消', kind: 'ghost', action: 'cancel' },
          { label: '安装', kind: 'primary', action: 'start', id: 'install-btn' },
        ],
      };
    }
    if (state.page === 'installing') {
      const installDir = state.installDir || '';
      const meta = '安装位置：' + installDir;
      if (state.failure) {
        const cancelled = Boolean(state.failure.cancelled);
        return {
          meta,
          metaTitle: installDir,
          actions: [
            { label: '返回安装位置', kind: 'ghost', action: 'back-to-location' },
            { label: cancelled ? '重新安装' : '重试', kind: 'primary', action: 'retry' },
          ],
        };
      }
      return {
        meta,
        metaTitle: installDir,
        actions: [
          { label: '取消', kind: 'ghost', action: 'cancel-install', id: 'cancel-install-btn' },
        ],
      };
    }
    const installDir = state.installDir || '';
    return {
      meta: '安装位置：' + installDir,
      metaTitle: installDir,
      actions: [
        { label: '完成', kind: 'primary', action: 'finish', id: 'finish-btn' },
      ],
    };
  }

  function renderFooter() {
    const config = footerConfig();
    const sig = JSON.stringify(config);
    if (sig !== footerSig) {
      footerSig = sig;
      footMeta.textContent = config.meta;
      if (config.metaTitle) footMeta.title = config.metaTitle;
      else footMeta.removeAttribute('title');
      footActions.textContent = '';
      for (const item of config.actions) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-' + item.kind;
        button.dataset.action = item.action;
        if (item.id) button.id = item.id;
        button.textContent = item.label;
        footActions.appendChild(button);
      }
    }
    const finishButton = $('#finish-btn');
    if (finishButton && state && state.page === 'finish') finishButton.disabled = busy;
  }

  function render(next) {
    state = next;
    if (!state) return;
    for (const page of pages) page.hidden = page.dataset.page !== state.page;

    const index = stepIndex(state.page);
    const indicator = $('#step-indicator');
    indicator.setAttribute('aria-label', '第 ' + (index + 1) + ' 步，共 ' + STEPS.length + ' 步：' + STEPS[index].label);
    $('#step-count').textContent = (index + 1) + ' / ' + STEPS.length;
    $$('.steps i').forEach((dot, dotIndex) => {
      dot.className = dotIndex < index ? 'done' : dotIndex === index ? 'current' : '';
    });

    if (state.page === 'welcome') {
      // 标题与两行说明为静态内容，底栏显示真实版本与容量。
    }

    if (state.page === 'location') {
      if (document.activeElement !== pathInput) pathInput.value = state.installDir || '';
      if (state.pathError) {
        pathError.textContent = state.pathError;
        pathError.hidden = false;
        pathInput.setAttribute('aria-invalid', 'true');
      } else {
        pathError.textContent = '';
        pathError.hidden = true;
        pathInput.removeAttribute('aria-invalid');
      }
    }

    if (state.page === 'installing') {
      const failed = Boolean(state.failure);
      const progress = $('#install-progress');
      const title = $('#install-title');
      const errorBox = $('#install-error');
      const errorText = $('#install-error-text');
      if (failed) {
        const cancelled = Boolean(state.failure.cancelled);
        title.textContent = cancelled ? '已取消安装' : '安装未完成';
        progress.hidden = true;
        errorBox.hidden = false;
        errorBox.className = 'notice' + (cancelled ? ' warn' : '');
        errorText.textContent = state.failure.message || (cancelled ? CANCELLED_FALLBACK : '安装未能完成，请重试。');
      } else {
        title.textContent = '正在安装';
        progress.hidden = false;
        errorBox.hidden = true;
        errorBox.className = 'notice';
        const phases = Array.isArray(state.phases) && state.phases.length ? state.phases : [{ id: 'prepare' }];
        const phaseIndex = Math.max(0, Math.min(Number.isFinite(state.phaseIndex) ? state.phaseIndex : 0, phases.length - 1));
        const current = phases[phaseIndex];
        const status = PHASE_STATUS[current && current.id] || '正在安装…';
        $('#phase-label').textContent = status;
        $('#phase-count').textContent = (phaseIndex + 1) + ' / ' + phases.length;
        $('#progress-track').setAttribute('aria-valuetext', status.replace('…', ''));
      }
    }

    if (state.page === 'finish') {
      $('#run-toggle').checked = Boolean(state.runOpen);
    }

    renderFooter();

    const pageChanged = lastPage !== null && lastPage !== state.page;
    const newFailure = state.page === 'installing' && Boolean(state.failure) && !lastFailure;
    if (overlay.hidden) {
      if (pageChanged) {
        const heading = $('.page[data-page="' + state.page + '"] h1');
        if (heading) heading.focus({ preventScroll: true });
      } else if (newFailure) {
        $('#install-title').focus({ preventScroll: true });
      }
    }
    lastPage = state.page;
    lastFailure = state.failure || null;
  }

  function dispatch(action) {
    return api.action(action);
  }

  function openDialog(kind, trigger) {
    if (!overlay.hidden) return Promise.resolve(false);
    dialogTrigger = trigger || document.activeElement;
    if (kind === 'cancel') {
      dialogTitle.textContent = '确定取消安装？';
      dialogText.textContent = '取消后已写入的文件可能不完整，需要重新安装。';
      dialogDestructive.textContent = '取消安装';
    } else {
      dialogTitle.textContent = '安装还在进行，确定退出？';
      dialogText.textContent = '退出会中止安装，已写入的文件可能不完整，需重新运行安装程序。';
      dialogDestructive.textContent = '中止并退出';
    }
    dialogSafe.textContent = '继续安装';
    overlay.hidden = false;
    dialogSafe.focus();
    return new Promise((resolve) => {
      overlayResolve = resolve;
    });
  }

  function closeOverlay(confirmed) {
    if (overlay.hidden) return;
    overlay.hidden = true;
    const resolve = overlayResolve;
    overlayResolve = null;
    const trigger = dialogTrigger;
    dialogTrigger = null;
    if (!confirmed) {
      if (trigger && trigger.isConnected) trigger.focus();
      else $('#close-btn')?.focus();
    }
    if (resolve) resolve(confirmed);
  }

  async function requestClose(trigger) {
    if (state && state.page === 'installing' && !state.failure) {
      const confirmed = await openDialog('close', trigger);
      if (!confirmed) return;
      await dispatch({ type: 'CANCEL_INSTALL' });
      await api.close();
      return;
    }
    await api.close();
  }

  async function requestCancelInstall(trigger) {
    const confirmed = await openDialog('cancel', trigger);
    if (!confirmed) return;
    await dispatch({ type: 'CANCEL_INSTALL' });
  }

  async function browseFolder() {
    const result = await api.chooseFolder(pathInput.value);
    if (result && !result.canceled && result.path) await dispatch({ type: 'SET_PATH', path: result.path });
  }

  async function startInstall() {
    if (!state || state.page !== 'location') return;
    const next = await dispatch({ type: 'START', path: pathInput.value });
    if (next && next.pathError) pathInput.focus();
  }

  async function finish() {
    if (busy || !state || state.page !== 'finish') return;
    busy = true;
    const finishButton = $('#finish-btn');
    if (finishButton) finishButton.disabled = true;
    const errorBox = $('#finish-error');
    errorBox.hidden = true;
    errorBox.textContent = '';
    try {
      if (state.runOpen) {
        const result = await api.launchApp(state.installDir);
        if (!result?.ok) {
          errorBox.textContent = result?.message || '无法打开纸间，可以稍后从桌面或开始菜单启动。';
          errorBox.hidden = false;
          busy = false;
          const button = $('#finish-btn');
          if (button) button.disabled = false;
          return;
        }
      }
      await api.close();
    } catch (error) {
      errorBox.textContent = '无法打开纸间，可以稍后从桌面或开始菜单启动。';
      errorBox.hidden = false;
      busy = false;
      const button = $('#finish-btn');
      if (button) button.disabled = false;
    }
  }

  dialogSafe.addEventListener('click', () => closeOverlay(false));
  dialogDestructive.addEventListener('click', () => closeOverlay(true));

  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const closeButton = target.closest('.js-close');
    if (closeButton) { requestClose(closeButton); return; }
    const button = target.closest('[data-action]');
    if (!button || button.disabled) return;
    const action = button.dataset.action;
    if (action === 'next') dispatch({ type: 'NEXT' });
    else if (action === 'back') dispatch({ type: 'BACK' });
    else if (action === 'cancel') requestClose(button);
    else if (action === 'browse') browseFolder();
    else if (action === 'start') startInstall();
    else if (action === 'cancel-install') requestCancelInstall(button);
    else if (action === 'back-to-location') dispatch({ type: 'BACK_TO_LOCATION' });
    else if (action === 'retry') dispatch({ type: 'RETRY' });
    else if (action === 'finish') finish();
  });

  pathInput.addEventListener('change', () => dispatch({ type: 'SET_PATH', path: pathInput.value }));
  pathInput.addEventListener('input', () => {
    if (!pathError.hidden) {
      pathError.hidden = true;
      pathError.textContent = '';
      pathInput.removeAttribute('aria-invalid');
    }
  });
  pathInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      startInstall();
    }
  });
  $('#run-toggle').addEventListener('change', (event) => dispatch({ type: 'SET_RUN_OPEN', value: event.target.checked }));

  document.addEventListener('keydown', (event) => {
    if (!overlay.hidden) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeOverlay(false);
        return;
      }
      if (event.key === 'Tab') {
        const focusables = [dialogDestructive, dialogSafe];
        const current = focusables.indexOf(document.activeElement);
        event.preventDefault();
        const nextIndex = event.shiftKey
          ? (current <= 0 ? focusables.length - 1 : current - 1)
          : (current >= focusables.length - 1 ? 0 : current + 1);
        focusables[nextIndex].focus();
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      requestClose();
      return;
    }
    if (event.key === 'Enter') {
      const tag = document.activeElement?.tagName;
      if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'LABEL') return;
      const primary = footActions.querySelector('.btn-primary');
      if (primary && !primary.disabled) primary.click();
    }
  });

  api.onState(render);
  api.onCloseRequest(() => requestClose());
  api.init().then((payload) => { if (payload?.state) render(payload.state); });
})();
