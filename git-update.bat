@echo off
powershell.exe -NoProfile -File "%~dp0git-update.ps1" %*
exit /b %errorlevel%
