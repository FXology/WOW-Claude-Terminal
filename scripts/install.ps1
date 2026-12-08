# Installs Fantasy Terminal for Claude Code for this user: the exe in %LOCALAPPDATA%\Programs\Fantasy Terminal, plus a Start
# menu and a desktop shortcut. Build first (cd src-tauri; cargo build --release), then:
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1
# -Sounds <folder> also copies game sounds (.wav, named like Fantasy Widget's) into the app's sounds folder;
# none ship with the app (they're Blizzard's), e.g. -Sounds D:\path\to\ClaudeUsageWidget\sounds
# -Cursor fetches the orc gauntlet cursor (Blizzard's too) the widget uses, from warcraftcn/ui at a fixed commit, checked.
# -Dir <folder> installs there instead, as a portable copy: no shortcuts, no notification name (the tests use it).
# -Exe <file> installs another build (the tests install the UI-test build, which keeps its own settings).
param([string]$Sounds, [string]$Dir, [string]$Exe, [switch]$Cursor)
$ErrorActionPreference = 'Stop'
# From a release zip the exe and its icon sit beside this script (install.cmd runs it); from the repo, the build's.
$beside = Join-Path $PSScriptRoot 'fantasy-terminal.exe'
$built = if ($Exe) { $Exe } elseif (Test-Path $beside) { $beside } else { Join-Path $PSScriptRoot '..\src-tauri\target\release\fantasy-terminal.exe' }
$icon = if (Test-Path (Join-Path $PSScriptRoot 'icon.ico')) { Join-Path $PSScriptRoot 'icon.ico' } else { Join-Path $PSScriptRoot '..\src-tauri\icons\icon.ico' }
if (-not (Test-Path $built)) { throw 'Build it first: cd src-tauri; cargo build --release' }

$portable = [bool]$Dir
$dir = if ($Dir) { $Dir } else { Join-Path $env:LOCALAPPDATA 'Programs\Fantasy Terminal' }
$exe = Join-Path $dir 'fantasy-terminal.exe'
New-Item -ItemType Directory -Force $dir | Out-Null
# A running copy keeps its file locked but can be renamed: it runs on, and the next start is the new version.
# Old copies still running (installed over twice before a restart) stay locked: this one gets a name of its own.
Get-ChildItem "$exe.old*" -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
if (Test-Path $exe) {
  $old = if (Test-Path "$exe.old") { "$exe.old.$(Get-Date -Format yyyyMMddHHmmss)" } else { "$exe.old" }
  Move-Item $exe $old -Force
}
Copy-Item $built $exe
if ($Sounds) {
  if (-not (Test-Path $Sounds)) { throw "No such folder: $Sounds" }
  $to = Join-Path $dir 'sounds'
  New-Item -ItemType Directory -Force $to | Out-Null
  Copy-Item (Join-Path $Sounds '*.wav') $to -Force
  "Copied $(@(Get-ChildItem $to -Filter *.wav).Count) sounds into $to."
}
if ($Cursor) {
  $to = Join-Path $dir 'sounds'
  New-Item -ItemType Directory -Force $to | Out-Null
  $cur = Join-Path $to 'orc.cur'
  $url = 'https://raw.githubusercontent.com/TheOrcDev/warcraftcn-ui/c4cff745817de3d135ef56716338e6b3fa5fc7c4/components/ui/warcraftcn/assets/cursors/orc.cur'
  Invoke-WebRequest -UseBasicParsing $url -OutFile "$cur.part"
  if ((Get-FileHash "$cur.part" -Algorithm SHA256).Hash -ne 'D2974B616A208F4D8DE9EDEE08DA0229C74E48D0D184032EB160585F36071956') {
    Remove-Item "$cur.part"; throw 'The cursor download is not the expected file; nothing installed.'
  }
  Move-Item "$cur.part" $cur -Force
  "Installed the orc cursor: $cur"
}

if ($portable) { "Installed $exe (portable: no shortcuts)."; return }

$shell = New-Object -ComObject WScript.Shell
# Before its rename it was WOW Claude Terminal: its shortcuts go, its game sounds and cursor move here, and its folder
# goes (a copy still running keeps its exe until the next install).
$was = Join-Path $env:LOCALAPPDATA 'Programs\WOW Claude Terminal'
if (Test-Path $was) {
  if ((Test-Path "$was\sounds") -and -not (Test-Path "$dir\sounds")) { Copy-Item "$was\sounds" $dir -Recurse }
  Remove-Item $was -Recurse -Force -ErrorAction SilentlyContinue
}
foreach ($folder in [Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop')) {
  Remove-Item (Join-Path $folder 'WOW Claude Terminal.lnk') -ErrorAction SilentlyContinue
  $link = $shell.CreateShortcut((Join-Path $folder 'Fantasy Terminal for Claude Code.lnk'))
  $link.TargetPath = $exe
  $link.WorkingDirectory = $dir
  $link.Description = 'Claude Code chats by project'
  $link.Save()
}
# Toasts: Windows shows an app's notifications only under a name it knows. The installed exe sends them as the app's
# identifier (tauri.conf.json), so that gets a name and an icon here.
Copy-Item $icon (Join-Path $dir 'icon.ico') -Force
$aumid = 'HKCU:\Software\Classes\AppUserModelId\com.fxology.wow-claude-terminal'
New-Item -Force $aumid | Out-Null
Set-ItemProperty $aumid DisplayName 'Fantasy Terminal'
Set-ItemProperty $aumid IconUri (Join-Path $dir 'icon.ico')
"Installed $exe, with Start menu and desktop shortcuts."
