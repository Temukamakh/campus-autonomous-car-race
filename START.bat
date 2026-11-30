@echo off
title Campus Autonomous Car Race - server (keep this window open)
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed on this laptop.
  echo   Install the "LTS" version from https://nodejs.org ^(or from the USB stick^),
  echo   then double-click START.bat again.
  echo.
  pause
  exit /b 1
)

node -e "require('node:sqlite')" >nul 2>nul
if errorlevel 1 (
  echo.
  echo   This Node.js is too old. Version 22.13 or newer is needed.
  echo   Install the current "LTS" version from https://nodejs.org, then try again.
  echo.
  pause
  exit /b 1
)

rem Open Race Control in the browser once the server has started.
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:8080/control"

node server\index.js --port 8080 --data data
echo.
echo   The server has stopped.
pause
