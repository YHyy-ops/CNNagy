@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 18+ not found. Please install Node.js first.
  pause
  exit /b 1
)

echo ========================================================
echo   Antigravity 2.0 zh-CN Localization - Build
echo ========================================================
node "%~dp0scripts\build.mjs" %*
if errorlevel 1 (
  echo.
  echo [FAILED] Build failed. Check the messages above.
  pause
  exit /b 1
)

echo.
echo [OK] Build succeeded: dist_out\app.asar
pause
