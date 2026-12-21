@echo off
rem WasteLess AI - double-click to start (Windows)
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 22.13 or newer is needed: https://nodejs.org & pause & exit /b 1)
if not exist "ai-service\.venv" (
  echo First run: setting up the AI service. This takes a few minutes.
  call npm run setup-ai
)
call npm start
pause
