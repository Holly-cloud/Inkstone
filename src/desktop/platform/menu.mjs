// macOS 应用菜单：标准应用/编辑/视图/窗口菜单；不暴露 Electron 默认的 Reload / DevTools。
export function macApplicationMenuTemplate({ appName = '纸间' } = {}) {
  return [
    {
      label: appName,
      submenu: [
        { role: 'about', label: `关于 ${appName}` },
        { type: 'separator' },
        { role: 'services', label: '服务' },
        { type: 'separator' },
        { role: 'hide', label: `隐藏 ${appName}` },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: `退出 ${appName}` },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    { label: '视图', submenu: [{ role: 'togglefullscreen', label: '切换全屏' }] },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        { type: 'separator' },
        { role: 'front', label: '前置全部窗口' },
      ],
    },
  ];
}

export function applyApplicationMenu({ platform, Menu, appName = '纸间' }) {
  if (!platform.menu.visible || typeof platform.menu.template !== 'function') return false;
  Menu.setApplicationMenu(Menu.buildFromTemplate(platform.menu.template({ appName })));
  return true;
}
