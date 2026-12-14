@echo off
setlocal
cd /d "%~dp0Muse"
for /f "tokens=2,*" %%A in ('reg query "HKLM\Software\AutoHotkey" /v InstallDir 2^>nul') do if exist "%%B\v2\AutoHotkey.exe" (
  start "" "%%B\v2\AutoHotkey.exe" "%cd%\Muse.ahk"
  exit /b
)
start "" "%cd%\Muse.ahk"
