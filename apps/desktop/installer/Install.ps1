$ErrorActionPreference = "Stop"
$appName = [string]([char]0x5FC3) + [char]0x623F
$target = Join-Path $env:LOCALAPPDATA "Programs\XinFang"
$source = Join-Path $PSScriptRoot "app"
$exe = Join-Path $target ($appName + ".exe")

Get-Process -Name $appName -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $target | Out-Null
robocopy $source $target /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null

$shell = New-Object -ComObject WScript.Shell
$desktop = [Environment]::GetFolderPath("Desktop")
$desktopShortcut = $shell.CreateShortcut((Join-Path $desktop ($appName + ".lnk")))
$desktopShortcut.TargetPath = $exe
$desktopShortcut.WorkingDirectory = $target
$desktopShortcut.IconLocation = $exe + ",0"
$desktopShortcut.Save()

$startMenu = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\$appName"
New-Item -ItemType Directory -Force -Path $startMenu | Out-Null
$menuShortcut = $shell.CreateShortcut((Join-Path $startMenu ($appName + ".lnk")))
$menuShortcut.TargetPath = $exe
$menuShortcut.WorkingDirectory = $target
$menuShortcut.IconLocation = $exe + ",0"
$menuShortcut.Save()

Start-Process -FilePath $exe
Write-Host "XinFang installed to $target"
