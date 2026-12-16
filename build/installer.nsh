# 桌面快捷方式接管：更新安装保留原快捷方式（桌面图标位置不变），缺失时才创建，
# 安装目录变化时更新目标，卸载时删除。关闭 electron-builder 默认的创建与删除。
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
  ${if} ${FileExists} "$newDesktopLink"
    ${if} $customOldInstallLocation != ""
    ${andIf} $customOldInstallLocation != $INSTDIR
      CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      ClearErrors
      WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
      System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
    ${endIf}
  ${else}
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  ${endIf}
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
  ${andIfNot} ${isKeepShortcuts}
    WinShell::UninstShortcut "$oldDesktopLink"
    Delete "$oldDesktopLink"
  ${endIf}
!macroend
