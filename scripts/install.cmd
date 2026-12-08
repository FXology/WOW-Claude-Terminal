@echo off
rem Double-click to install (the release zip ships it beside the exe): runs install.ps1 without changing PowerShell's policy.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
pause
