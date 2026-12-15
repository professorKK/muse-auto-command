@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "AHK="
for %%K in (HKCU HKLM) do (
  for /f "tokens=2,*" %%A in ('reg query "%%K\Software\AutoHotkey" /v InstallDir 2^>nul') do if not defined AHK if exist "%%B\v2\AutoHotkey.exe" set "AHK=%%B\v2\AutoHotkey.exe"
)
if /i "%~1"=="--check" goto check
if defined AHK (
  start "" "%AHK%" "%~dp0src\Main.ahk"
) else (
  start "" "%~dp0src\Main.ahk"
)
exit /b

:check
if not defined AHK (
  echo AutoHotkey v2 not found. Run tests\Check.ahk with AutoHotkey v2.
  exit /b 1
)
chcp 65001 >nul
"%AHK%" /ErrorStdOut=UTF-8 /validate "%~dp0src\Main.ahk" || exit /b 1
"%AHK%" /ErrorStdOut=UTF-8 "%~dp0tests\Check.ahk"
exit /b %errorlevel%
