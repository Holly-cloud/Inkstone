# 桌面快捷方式接管：更新安装保留原快捷方式（桌面图标位置不变），缺失或目标失效时创建/重建，
# 安装目录变化时更新目标，旧名称快捷方式迁移到当前名称，卸载时删除。关闭 electron-builder 默认的创建与删除。
!define DO_NOT_CREATE_DESKTOP_SHORTCUT

!ifndef BUILD_UNINSTALLER
  Var customOldInstallLocation
!endif

!macro customInit
  # 目录页已在 .onInit 之前生成；在这里去掉编译标记，让手动更新也启用 keep-shortcuts，
  # 旧卸载器收到 --keep-shortcuts 后不再删除桌面快捷方式。
  !ifdef allowToChangeInstallationDirectory
    !undef allowToChangeInstallationDirectory
  !endif
  ReadRegStr $customOldInstallLocation SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
!macroend

!macro customInstall
  # 旧名称快捷方式迁移：新名称已存在时清理旧名，否则改名；避免桌面出现两个入口。
  ${if} $oldDesktopLink != $newDesktopLink
  ${andIf} ${FileExists} "$oldDesktopLink"
    ${if} ${FileExists} "$newDesktopLink"
      WinShell::UninstShortcut "$oldDesktopLink"
      Delete "$oldDesktopLink"
    ${else}
      Rename "$oldDesktopLink" "$newDesktopLink"
      WinShell::UninstShortcut "$oldDesktopLink"
      ${if} ${FileExists} "$newDesktopLink"
        WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
      ${else}
        Delete "$oldDesktopLink"
      ${endIf}
    ${endIf}
  ${endIf}

  # 位置未知、安装目录变化或快捷方式缺失时重建；同目录且目标有效时保留原文件与桌面位置。
  ${ifNot} ${FileExists} "$newDesktopLink"
  ${orIf} $customOldInstallLocation == ""
  ${orIf} $customOldInstallLocation != $INSTDIR
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
  ${endIf}

  # 即使保留原快捷方式也刷新外壳图标缓存，避免更新替换 Inkstone.exe 后桌面图标停在空白或旧图标。
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
  ${andIfNot} ${isKeepShortcuts}
    WinShell::UninstShortcut "$oldDesktopLink"
    Delete "$oldDesktopLink"
  ${endIf}
!macroend
