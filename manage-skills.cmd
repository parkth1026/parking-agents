@echo off
setlocal
rem Double-click launcher: start the local Parking Skills web manager
rem (auto-installs and builds apps/skill-manager on first run, binds 127.0.0.1).
rem Args pass through (--port <n> / --no-open / --rebuild).
where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: node was not found on PATH. Install Node.js first.
  if "%~1"=="" pause
  endlocal & exit /b 1
)
node "%~dp0scripts\skill-manager.mjs" %*
set status=%errorlevel%
if not "%status%"=="0" (
  echo.
  echo Skill Manager exited with an error - see output above.
  if "%~1"=="" pause
)
endlocal & exit /b %status%
