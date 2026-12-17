import { dialogCopy } from '../shared/ui/dialog.js';
import { exportText, legacyStorageKey, maxBackup, mergeBackup, parseBackup } from './backup.js';
import { escape, button } from '../shared/ui/dom.js';
import { field, select } from '../shared/ui/fields.js';

export function createProjectTransfer({ desktop, dialog, project, workspace, activateImportedWorkspace, showDialog, notice, loadChanges }) {
  function exportProject() {
    showDialog('导出作品', `<p class="empty">导出正文，或保留包含设定与版本的完整 JSON 备份。</p><div class="row-actions">${button('导出正文 TXT', 'download', { value: 'txt', style: 'primary' })}${button('导出备份 JSON', 'download', { value: 'json', style: 'toolbar' })}</div>`);
  }

  function importMenu() {
    showDialog('导入作品', '<p>支持纸间导出的单部作品 JSON 和旧工作区 JSON。导入前会预览，不会覆盖已有作品。</p>' +
      `<div class="row-actions">${desktop ? button('选择 JSON 文件', 'import-file', { style: 'primary' }) : '<label>选择 JSON 文件<input id="backup-file" type="file" accept=".json,application/json"></label>'}${desktop ? button('迁移浏览器旧作品', 'migrate', { style: 'toolbar' }) : ''}</div>`);
  }

  function previewBackup(raw, source) {
    const backup = parseBackup(raw);
    const preview = mergeBackup(workspace(), backup);
    const summary = `新增 ${preview.added} 部 · 冲突保留副本 ${preview.copied} 部 · 跳过重复 ${preview.skipped} 部`;
    showDialog(preview.added ? '导入为新作品' : '没有新作品可导入', dialogCopy(`来源：${escape(source)}。`, [summary, '原作品、原文件和浏览器数据不受影响。'], `<ul class="backup-preview">${backup.projects.map((book) => `<li>${escape(book.title)}（${book.chapters.length} 章）</li>`).join('')}</ul>`), preview.added ? async () => {
      const result = mergeBackup(workspace(), backup);
      if (!result.added) return '作品已存在，没有重复导入。';
      const snapshot = JSON.stringify(result.db);
      if (desktop) {
        const saved = await desktop.save(snapshot, undefined, undefined, result.changes);
        if (!saved.ok) throw new Error(saved.error);
      } else {
        try { localStorage.setItem(legacyStorageKey, snapshot); }
        catch { throw new Error('浏览器空间不足，未导入任何作品。'); }
      }
      activateImportedWorkspace(result.db);
      return `已导入 ${result.added} 部作品。`;
    } : null, undefined, '', preview.added ? 'confirm' : 'result');
  }

  async function chooseBackup() {
    try {
      const result = await desktop.importFile();
      if (!result.ok) throw new Error(result.error);
      if (result.value) previewBackup(result.value, '本地 JSON 文件');
    } catch (error) { notice(error.message); }
  }

  function migrationOptions() {
    if (!desktop) { notice('请在桌面版发起浏览器迁移。'); return; }
    showDialog('在浏览器中打开', `${dialogCopy('关闭旧预览服务器后，从原地址读取作品。', ['默认打开系统浏览器；如果不是原浏览器或配置，把打开的地址复制到原浏览器。'])}${select('旧预览主机', 'host', [['127.0.0.1', '127.0.0.1'], ['localhost', 'localhost']], '127.0.0.1')}${field('旧预览端口', 'port', 4173, 'type="number" min="1024" max="65535" required')}`, (values) => {
      const host = values.get('host');
      const port = Number(values.get('port'));
      void startMigration(host, port);
    });
  }

  async function startMigration(host, port) {
    showDialog('等待浏览器确认', dialogCopy('浏览器会自动打开，在那里选择「复制作品到桌面版」。', ['迁移不会删除旧数据；关闭此窗口会停止迁移，等待五分钟也会自动结束。']), null, undefined, '', 'result');
    const modal = dialog.querySelector('form');
    const onClose = () => { if (!dialog.open) void desktop.cancelMigration().catch(() => {}); };
    dialog.addEventListener('close', onClose);
    try {
      const result = await desktop.migrateBrowser(host, port);
      if (!modal.isConnected || !dialog.open) return;
      if (!result.ok) throw new Error(result.error);
      if (result.value) previewBackup(result.value, '浏览器旧工作区');
      else dialog.close();
    } catch (error) {
      if (modal.isConnected && dialog.open) showDialog('未能迁移作品', dialogCopy('这次迁移没有完成。', [], '<p>' + escape(error.message) + '</p>'), null, undefined, '', 'result', button('重试', 'import', { style: 'primary' }));
    } finally { dialog.removeEventListener('close', onClose); }
  }

  async function download(format) {
    const book = project();
    // 完整 JSON 备份带上改动记录；上限 2000 条，再多要走专门的日志导出（段 3 起才需要）。
    const changes = format === 'json' && desktop ? await loadChanges(book.id) : [];
    const plain = format === 'txt';
    const text = exportText(book, format, changes);
    if (desktop) {
      dialog.close();
      try {
        const result = await desktop.exportFile(format, book.title, text);
        if (!result.ok) notice(result.error);
        else if (result.value) notice('导出已完成。');
      } catch { notice('无法导出文件。'); }
      return;
    }
    const url = URL.createObjectURL(new Blob([text], { type: plain ? 'text/plain;charset=utf-8' : 'application/json;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${book.title}.${format}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    dialog.close();
  }

  async function importBrowserFile(element) {
    const file = element.files[0];
    if (!file) return;
    try {
      if (file.size > maxBackup) throw new Error('备份过大，最多支持 32 MB。');
      const raw = await file.text();
      if (element.isConnected && dialog.open) previewBackup(raw, '本地 JSON 文件');
    } catch (error) { notice(error.message); }
  }

  return { exportProject, importMenu, chooseBackup, migrationOptions, download, importBrowserFile };
}
