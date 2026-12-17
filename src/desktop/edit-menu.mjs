// Electron 不会自带右键菜单；正文、对话框与助手输入框都靠这里提供剪切/复制/粘贴与撤销。
const textControls = new Set(['text-area', 'input-text', 'input-search', 'input-password', 'input-email', 'input-number', 'input-telephone', 'input-url', 'input-other']);

export function editContextMenuTemplate(params = {}) {
  const flags = params.editFlags ?? {};
  if (params.isEditable) {
    return [
      { label: '撤销', role: 'undo', enabled: Boolean(flags.canUndo) },
      { label: '重做', role: 'redo', enabled: Boolean(flags.canRedo) },
      { type: 'separator' },
      { label: '剪切', role: 'cut', enabled: Boolean(flags.canCut) },
      { label: '复制', role: 'copy', enabled: Boolean(flags.canCopy) },
      { label: '粘贴', role: 'paste', enabled: Boolean(flags.canPaste) },
      { type: 'separator' },
      { label: '全选', role: 'selectAll', enabled: Boolean(flags.canSelectAll) },
    ];
  }
  const textControl = textControls.has(params.formControlType);
  const hasSelection = Boolean(params.selectionText);
  if (!textControl && !hasSelection) return [];
  const items = [];
  if (hasSelection || flags.canCopy) items.push({ label: '复制', role: 'copy', enabled: Boolean(flags.canCopy) });
  if (textControl) items.push({ label: '全选', role: 'selectAll', enabled: Boolean(flags.canSelectAll) });
  return items;
}
