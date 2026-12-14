@echo off
setlocal
rem Double-click launcher: remove unmodified managed skill copies installed
rem from this repo across your user skill directories (interactive menu).
rem Foreign entries and locally modified copies are never touched.
rem Args pass through (--target/--dry-run).
where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: node was not found on PATH. Install Node.js first.
  if "%~1"=="" pause
  endlocal & exit /b 1
)
node "%~dp0scripts\uninstall-skills.mjs" %*
set status=%errorlevel%
if not "%status%"=="0" (
  echo.
  echo Uninstall FAILED - see errors above.
)
if "%~1"=="" pause
endlocal & exit /b %status%
