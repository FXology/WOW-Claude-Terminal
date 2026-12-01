# Builds the app for the UI tests and the README recordings: its own identifier and name ("UI test"), so it keeps its
# own settings and never hands off to an installed copy that's running. Output: src-tauri\target-uitest\release.
#   powershell -ExecutionPolicy Bypass -File scripts\build-test.ps1
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..\src-tauri')
try {
  $env:TAURI_CONFIG = '{"identifier":"com.fxology.wow-claude-terminal.uitest","productName":"WOW Claude Terminal (UI test)"}'
  $env:CARGO_TARGET_DIR = (Join-Path (Get-Location) 'target-uitest')
  cargo build --release
  if ($LASTEXITCODE) { throw 'cargo build failed' }
} finally {
  Remove-Item env:TAURI_CONFIG, env:CARGO_TARGET_DIR -ErrorAction SilentlyContinue
  Pop-Location
}
