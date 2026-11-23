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
echo   Antigravity 2.0 zh-CN Localization - Install
echo ========================================================
node "%~dp0scripts\install.mjs" --relaunch %*
if errorlevel 1 (
  echo.
  echo [FAILED] Installation stopped. See messages above.
  pause
  exit /b 1
)

echo.
echo [OK] Antigravity is launching...
timeout /t 3 >nul
