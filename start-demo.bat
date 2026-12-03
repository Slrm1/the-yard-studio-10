@echo off
REM Bison Guide demo: starts the robot backend and the Yard Studio frontend,
REM then opens the robot control page. Close the two windows to stop.
cd /d "%~dp0"

where python >nul 2>nul || (echo Python not found on PATH. & pause & exit /b 1)
where npm >nul 2>nul || (echo Node.js / npm not found on PATH. & pause & exit /b 1)

if not exist node_modules (
  echo Installing frontend packages ^(first run only^)...
  call npm install --no-package-lock --no-audit --no-fund
)

start "Bison Guide robot backend" /D "%~dp0robot-backend" cmd /k python -m uvicorn app:app --host 127.0.0.1 --port 8000
start "Yard Studio frontend" /D "%~dp0." cmd /k npm run dev

echo Waiting for the servers to start...
timeout /t 10 /nobreak >nul
start "" "http://localhost:8080/robots"
