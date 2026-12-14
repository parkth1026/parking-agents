@echo off
setlocal
rem Double-click launcher: copy this repo's managed skills into your user skill
rem directories (interactive menu). Paths resolve from this file's location
rem (%~dp0), so it works from any cwd and on any machine. Args pass through
rem (--agents/--target/--set/--only/--skills/--uninstall/--dry-run/--list/--ui).
where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: node was not found on PATH. Install Node.js first.
  if "%~1"=="" pause
  endlocal & exit /b 1
)
node "%~dp0scripts\install-skills.mjs" %*
set status=%errorlevel%
if not "%status%"=="0" (
  echo.
  echo Install FAILED - see errors above.
)
if "%~1"=="" pause
endlocal & exit /b %status%
