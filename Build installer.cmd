@echo off
setlocal
cd /d "%~dp0"
copy /b /y "installer.part0"+"installer.part1" "LifeLIGHT-Remote-Setup-0.1.0-x64.exe" >nul
if errorlevel 1 (
  echo Could not reconstruct the installer. Extract the entire ZIP first.
  pause
  exit /b 1
)
echo Installer ready. Run LifeLIGHT-Remote-Setup-0.1.0-x64.exe in this folder.
pause
