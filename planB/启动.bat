@echo off
chcp 65001 >nul
for %%f in ("%~dp0*.ahk") do start "" "%%f"
if errorlevel 1 pause
