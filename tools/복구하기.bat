@echo off
rem kone-toolkit restore launcher: runs restore.ps1 next to this file
chcp 65001 >nul
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0restore.ps1" %*
echo.
pause
