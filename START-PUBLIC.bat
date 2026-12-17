@echo off
title Campus Autonomous Car Race - PUBLIC LIVE SERVER (keep this window open)
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed on this laptop.
  echo   Install the "LTS" version from https://nodejs.org,
  echo   then double-click START-PUBLIC.bat again.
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

node scripts\start-public.mjs --port 8080 --public-port 8081 --data data
echo.
echo   The server has stopped.
pause
