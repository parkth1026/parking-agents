@echo off
setlocal
if not exist "C:\Program Files\PowerShell\7\pwsh.exe" (
  echo Trusted PowerShell 7 was not found. Nothing was started.
  pause
  exit /b 1
)
"C:\Program Files\PowerShell\7\pwsh.exe" -NoLogo -NoProfile -File "%~dp0Start-ChatGPT-Dots-Repaired.ps1" -Launch
set "DOTS_EXIT=%ERRORLEVEL%"
if "%DOTS_EXIT%"=="2" echo Application launch requested; Dots recovery still requires validation.
if not "%DOTS_EXIT%"=="0" pause
exit /b %DOTS_EXIT%
