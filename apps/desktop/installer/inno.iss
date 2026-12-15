; 心房安装包 —— Inno Setup 6
; 直接解压到安装目录，不依赖 NSIS 的临时插件目录，避免
; “Error writing temporary file. Make sure your temp folder is valid.”

#ifndef APP_VERSION
  #define APP_VERSION "1.4.0"
#endif
#ifndef SOURCE_DIR
  #define SOURCE_DIR "..\release\win-unpacked"
#endif
#ifndef ICON_FILE
  #define ICON_FILE "..\assets\branding\app-icon.ico"
#endif

[Setup]
AppId={{A7E5F3C2-9D4B-4F6A-8C1E-2B7D5A9C3E41}
AppName=心房
AppVersion={#APP_VERSION}
AppVerName=心房 {#APP_VERSION}
AppPublisher=LzStryk
DefaultDirName={localappdata}\Programs\XinFang
DefaultGroupName=心房
AllowNoIcons=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\release
OutputBaseFilename=XinFang-{#APP_VERSION}-setup
SetupIconFile={#ICON_FILE}
UninstallDisplayIcon={app}\心房.exe
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes
CloseApplicationsFilter=心房.exe
RestartApplications=no
UsePreviousAppDir=yes
DirExistsWarning=auto
SetupLogging=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "附加任务："; Flags: checkedonce

[Files]
Source: "{#SOURCE_DIR}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\心房"; Filename: "{app}\心房.exe"
Name: "{group}\卸载心房"; Filename: "{uninstallexe}"
Name: "{autodesktop}\心房"; Filename: "{app}\心房.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\心房.exe"; Description: "启动心房"; Flags: nowait postinstall skipifsilent

[Messages]
WelcomeLabel1=欢迎使用心房安装程序
WelcomeLabel2=这将在你的电脑上安装 [name/ver]。%n%n建议先退出正在运行的心房，然后继续。
SelectDirLabel3=安装程序将把 [name] 安装到以下文件夹。
SelectDirBrowseLabel=点击“下一步”继续；如需更换位置，点击“浏览”。
SelectTasksLabel2=选择安装时要执行的附加任务，然后点击“下一步”。
ReadyLabel1=安装程序已准备好开始安装 [name]。
ReadyLabel2a=点击“安装”开始；如需检查或修改设置，点击“上一步”。
InstallingLabel=正在安装 [name]，请稍候……
FinishedHeadingLabel=心房安装完成
FinishedLabel=心房已成功安装。可以通过桌面快捷方式或开始菜单启动。
ClickNext=点击“下一步”继续，或点击“取消”退出。
ButtonBack=< 上一步(&B)
ButtonNext=下一步(&N) >
ButtonInstall=安装(&I)
ButtonCancel=取消
ExitSetupTitle=退出安装
ExitSetupMessage=安装尚未完成。现在退出将不会安装心房。%n%n确定要退出吗？
