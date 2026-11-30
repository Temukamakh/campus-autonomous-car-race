@echo off
title Campus Autonomous Car Race - reset the PIN
cd /d "%~dp0"
echo.
echo   This sets the operator PIN back to 1234 and signs out every device.
echo   Close the black server window (START.bat) first.
echo.
choice /m "  Reset the PIN now"
if errorlevel 2 exit /b 0
node server\index.js --data data --reset-pin
pause
