(function () {
  'use strict';
  const api = window.inkstoneInstaller;
  let state = null;
  let overlayResolve = null;
  let busy = false;

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => Array.from(document.querySelectorAll(selector));
  const views = $$('.view');
  const pathInput = $('#path-input');
  const overlay = $('#overlay');

  const PHASE_STATUS = { prepare: '准备安装…', write: '正在写入应用文件…', finish: '正在创建快捷方式…' };

  function activeView() {
    return $('.view[data-view="' + state.page + '"]');
  }

  function showOverlay({ title, text, secondary, primary, onPrimary }) {
    $('#dialog-title').textContent = title;
    $('#dialog-text').textContent = text;
    const secondaryBtn = $('#dialog-secondary');
    const primaryBtn = $('#dialog-primary');
    secondaryBtn.textContent = secondary;
    primaryBtn.textContent = primary;
    return new Promise((resolve) => {
      overlayResolve = resolve;
      secondaryBtn.onclick = () => closeOverlay(false);
      primaryBtn.onclick = () => { closeOverlay(true); if (onPrimary) onPrimary(); };
      overlay.hidden = false;
      primaryBtn.focus();
    });
  }

  function closeOverlay(result) {
    overlay.hidden = true;
    const resolve = overlayResolve;
    overlayResolve = null;
    if (resolve) resolve(result);
  }

  function renderPhaseList(phases) {
    const list = $('#phase-list');
    list.textContent = '';
    phases.forEach((phase, index) => {
      const row = document.createElement('div');
      row.className = 'pstep ' + (phase.status === 'done' ? 'done' : phase.status === 'active' ? 'now' : phase.status === 'error' ? 'error' : '');
      const marker = document.createElement('span');
      marker.className = 'pi';
      if (phase.status === 'done') marker.textContent = '✓';
      else if (phase.status === 'active') {
        const spinner = document.createElement('span');
        spinner.className = 'spin';
        marker.appendChild(spinner);
      } else if (phase.status === 'error') marker.textContent = '!';
      else marker.textContent = String(index + 1);
      row.appendChild(marker);
      row.appendChild(document.createTextNode(phase.label));
      list.appendChild(row);
    });
  }

  function render(next) {
    state = next;
    if (!state) return;
    for (const view of views) view.classList.toggle('active', view.dataset.view === state.page);

    if (state.page === 'welcome') {
      const size = $('#welcome-size');
      size.textContent = state.sizeText ? '约需 ' + state.sizeText + ' 空间' : '约需 326 MB 空间';
    }

    if (state.page === 'location') {
      if (document.activeElement !== pathInput) pathInput.value = state.installDir || '';
      $('#loc-size').textContent = state.sizeText || '326 MB';
      $('#loc-free').textContent = state.freeText || '—';
      const error = $('#path-error');
      if (state.pathError) {
        error.textContent = state.pathError;
        error.hidden = false;
        pathInput.setAttribute('aria-invalid', 'true');
      } else {
        error.hidden = true;
        pathInput.removeAttribute('aria-invalid');
      }
    }

    if (state.page === 'installing') {
      const failed = Boolean(state.failure);
      $('#installing-body').hidden = failed;
      $('#progress-actions').hidden = failed;
      $('#failbox').hidden = !failed;
      $('#fail-actions').hidden = !failed;
      if (failed) {
        $('#fail-kicker').textContent = state.failure.cancelled ? '安装已中止' : '安装未完成';
        $('#fail-title').textContent = state.failure.cancelled ? '已取消安装' : '安装没有完成';
        $('#fail-message').textContent = state.failure.message;
        $('[data-action="retry"]').textContent = state.failure.cancelled ? '重新安装' : '重试';
      } else {
        const index = Math.max(0, Math.min(state.phaseIndex, state.phases.length - 1));
        const count = $('#phase-count');
        count.textContent = String(index + 1);
        const small = document.createElement('small');
        small.textContent = '/ ' + state.phases.length;
        count.appendChild(small);
        renderPhaseList(state.phases);
        const current = state.phases[index];
        $('#phase-status').textContent = PHASE_STATUS[current?.id] || '正在安装…';
        $('#progress-size').textContent = state.sizeText || '';
      }
    }

    if (state.page === 'finish') {
      $('#run-toggle').checked = Boolean(state.runOpen);
      $('#finish-location').textContent = '安装位置：' + (state.installDir || '');
      $('#finish-btn').disabled = busy;
    }
  }

  function dispatch(action) {
    return api.action(action);
  }

  async function requestClose() {
    if (state?.page === 'installing' && !state.failure) {
      const confirmed = await showOverlay({
        title: '安装还在进行，确定退出？',
        text: '退出会中止安装，已写入的文件可能不完整，请稍后重新运行安装程序完成安装。',
        secondary: '继续安装',
        primary: '中止并退出',
      });
      if (!confirmed) return;
      await dispatch({ type: 'CANCEL_INSTALL' });
      await api.close();
      return;
    }
    await api.close();
  }

  async function requestCancelInstall() {
    const confirmed = await showOverlay({
      title: '确定取消安装？',
      text: '取消后已写入的文件可能不完整，稍后需要重新运行安装程序完成安装。',
      secondary: '继续安装',
      primary: '取消安装',
    });
    if (!confirmed) return;
    await dispatch({ type: 'CANCEL_INSTALL' });
  }

  async function browseFolder() {
    const result = await api.chooseFolder(pathInput.value);
    if (result && !result.canceled && result.path) await dispatch({ type: 'SET_PATH', path: result.path });
  }

  async function startInstall() {
    if (state.page !== 'location') return;
    await dispatch({ type: 'START', path: pathInput.value });
  }

  async function finish() {
    if (busy || state.page !== 'finish') return;
    busy = true;
    $('#finish-btn').disabled = true;
    const errorBox = $('#finish-error');
    errorBox.hidden = true;
    try {
      if (state.runOpen) {
        const result = await api.launchApp(state.installDir);
        if (!result?.ok) {
          errorBox.textContent = result?.message || '无法打开纸间，可以稍后从桌面或开始菜单启动。';
          errorBox.hidden = false;
          busy = false;
          $('#finish-btn').disabled = false;
          return;
        }
      }
      await api.close();
    } catch (error) {
      errorBox.textContent = '无法打开纸间，可以稍后从桌面或开始菜单启动。';
      errorBox.hidden = false;
      busy = false;
      $('#finish-btn').disabled = false;
    }
  }

  document.addEventListener('click', (event) => {
    const closeBtn = event.target.closest('.js-close');
    if (closeBtn) { requestClose(); return; }
    const button = event.target.closest('[data-action]');
    if (!button || button.disabled) return;
    const action = button.dataset.action;
    if (action === 'next') dispatch({ type: 'NEXT' });
    else if (action === 'back') dispatch({ type: 'BACK' });
    else if (action === 'cancel') requestClose();
    else if (action === 'browse') browseFolder();
    else if (action === 'start') startInstall();
    else if (action === 'cancel-install') requestCancelInstall();
    else if (action === 'back-to-location') dispatch({ type: 'BACK_TO_LOCATION' });
    else if (action === 'retry') dispatch({ type: 'RETRY' });
    else if (action === 'finish') finish();
  });

  pathInput.addEventListener('change', () => dispatch({ type: 'SET_PATH', path: pathInput.value }));
  pathInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); startInstall(); }
  });
  $('#run-toggle').addEventListener('change', (event) => dispatch({ type: 'SET_RUN_OPEN', value: event.target.checked }));

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!overlay.hidden) closeOverlay(false);
      else requestClose();
      return;
    }
    if (event.key === 'Enter' && overlay.hidden) {
      const tag = document.activeElement?.tagName;
      if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'LABEL') return;
      const primary = activeView()?.querySelector('[data-action="next"], [data-action="start"], [data-action="retry"], [data-action="finish"]');
      if (primary && !primary.disabled) primary.click();
    }
  });

  api.onState(render);
  api.onCloseRequest(requestClose);
  api.init().then((payload) => { if (payload?.state) render(payload.state); });
})();
