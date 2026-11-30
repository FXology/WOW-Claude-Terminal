# Installs WOW Claude Terminal for this user: the exe in %LOCALAPPDATA%\Programs\WOW Claude Terminal, plus a Start
# menu and a desktop shortcut. Build first (cd src-tauri; cargo build --release), then:
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1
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

$shell = New-Object -ComObject WScript.Shell
foreach ($folder in [Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop')) {
  $link = $shell.CreateShortcut((Join-Path $folder 'WOW Claude Terminal.lnk'))
  $link.TargetPath = $exe
  $link.WorkingDirectory = $dir
  $link.Description = 'Claude Code chats by project'
  $link.Save()
}
"Installed $exe, with Start menu and desktop shortcuts."
