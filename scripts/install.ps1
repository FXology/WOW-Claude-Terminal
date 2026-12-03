# Installs WOW Claude Terminal for this user: the exe in %LOCALAPPDATA%\Programs\WOW Claude Terminal, plus a Start
# menu and a desktop shortcut. Build first (cd src-tauri; cargo build --release), then:
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1
# -Sounds <folder> also copies game sounds (.wav, named like the Claude usage widget's) into the app's sounds folder;
# none ship with the app (they're Blizzard's), e.g. -Sounds D:\path\to\ClaudeUsageWidget\sounds
param([string]$Sounds)
$ErrorActionPreference = 'Stop'
$built = Join-Path $PSScriptRoot '..\src-tauri\target\release\wow-claude-terminal.exe'
if (-not (Test-Path $built)) { throw 'Build it first: cd src-tauri; cargo build --release' }

$dir = Join-Path $env:LOCALAPPDATA 'Programs\WOW Claude Terminal'
$exe = Join-Path $dir 'wow-claude-terminal.exe'
New-Item -ItemType Directory -Force $dir | Out-Null
# A running copy keeps its file locked but can be renamed: it runs on, and the next start is the new version.
Remove-Item "$exe.old" -Force -ErrorAction SilentlyContinue
if (Test-Path $exe) { Move-Item $exe "$exe.old" -Force }
Copy-Item $built $exe
if ($Sounds) {
  if (-not (Test-Path $Sounds)) { throw "No such folder: $Sounds" }
  $to = Join-Path $dir 'sounds'
  New-Item -ItemType Directory -Force $to | Out-Null
  Copy-Item (Join-Path $Sounds '*.wav') $to -Force
  "Copied $(@(Get-ChildItem $to -Filter *.wav).Count) sounds into $to."
}

$shell = New-Object -ComObject WScript.Shell
foreach ($folder in [Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop')) {
  $link = $shell.CreateShortcut((Join-Path $folder 'WOW Claude Terminal.lnk'))
  $link.TargetPath = $exe
  $link.WorkingDirectory = $dir
  $link.Description = 'Claude Code chats by project'
  $link.Save()
}
# Toasts: Windows shows an app's notifications only under a name it knows. The installed exe sends them as the app's
# identifier (tauri.conf.json), so that gets a name and an icon here.
Copy-Item (Join-Path $PSScriptRoot '..\src-tauri\icons\icon.ico') (Join-Path $dir 'icon.ico') -Force
$aumid = 'HKCU:\Software\Classes\AppUserModelId\com.fxology.wow-claude-terminal'
New-Item -Force $aumid | Out-Null
Set-ItemProperty $aumid DisplayName 'WOW Claude Terminal'
Set-ItemProperty $aumid IconUri (Join-Path $dir 'icon.ico')
"Installed $exe, with Start menu and desktop shortcuts."
