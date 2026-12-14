; 心房安装包 —— 自带桌面快捷方式，无需联网。
; 使用经典 NSIS 页面，不依赖 MUI2 插件，避免系统 Temp 异常时报
; “Error writing temporary file. Make sure your temp folder is valid.”
Unicode true

!ifndef APP_VERSION
  !define APP_VERSION "1.3.7"
!endif
!ifndef SOURCE_DIR
  !define SOURCE_DIR "..\release\win-unpacked"
!endif
!ifndef OUTPUT_FILE
  !define OUTPUT_FILE "..\release\心房-${APP_VERSION}-setup.exe"
!endif
!ifndef ICON_FILE
  !define ICON_FILE "..\assets\branding\app-icon.ico"
!endif

Name "心房"
Caption "心房 ${APP_VERSION} 安装程序"
BrandingText "心房 · 给彼此一个心房"
OutFile "${OUTPUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\XinFang"
InstallDirRegKey HKCU "Software\XinFang" "InstallDir"
RequestExecutionLevel user
SetCompressor zlib
SetCompress auto
Icon "${ICON_FILE}"
UninstallIcon "${ICON_FILE}"

VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductName" "心房"
VIAddVersionKey /LANG=2052 "ProductVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=2052 "FileDescription" "心房安装程序"
VIAddVersionKey /LANG=2052 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=2052 "LegalCopyright" "Copyright © 2026 LzStryk"

DirText "请选择心房的安装位置，然后点击“安装”。" "选择安装目录"
UninstallText "将从下面的目录卸载心房："

Page directory
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

Function .onInstSuccess
  IfSilent done
  MessageBox MB_YESNO|MB_ICONQUESTION "心房安装完成。是否立即启动？" IDNO done
  Exec '"$INSTDIR\心房.exe"'
  done:
FunctionEnd

Section "心房" SecMain
  SetOutPath "$INSTDIR"
  File /r "${SOURCE_DIR}\*"

  CreateShortCut "$DESKTOP\心房.lnk" "$INSTDIR\心房.exe" "" "$INSTDIR\心房.exe" 0 SW_SHOWNORMAL
  CreateDirectory "$SMPROGRAMS\心房"
  CreateShortCut "$SMPROGRAMS\心房\心房.lnk" "$INSTDIR\心房.exe" "" "$INSTDIR\心房.exe" 0 SW_SHOWNORMAL
  CreateShortCut "$SMPROGRAMS\心房\卸载心房.lnk" "$INSTDIR\Uninstall.exe"

  WriteUninstaller "$INSTDIR\Uninstall.exe"

  WriteRegStr HKCU "Software\XinFang" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\XinFang" "DisplayName" "心房"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\XinFang" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\XinFang" "DisplayIcon" "$INSTDIR\心房.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\XinFang" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\XinFang" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\XinFang" "Publisher" "LzStryk"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\XinFang" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\XinFang" "NoRepair" 1
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\心房.lnk"
  Delete "$SMPROGRAMS\心房\心房.lnk"
  Delete "$SMPROGRAMS\心房\卸载心房.lnk"
  RMDir "$SMPROGRAMS\心房"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\XinFang"
  DeleteRegKey HKCU "Software\XinFang"
  ; 用户数据在 %APPDATA%\同频，卸载时保留。
  Delete "$INSTDIR\Uninstall.exe"
  RMDir /r "$INSTDIR"
SectionEnd
