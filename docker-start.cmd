@echo off
chcp 65001 >nul
setlocal

echo [1/3] Checking Docker engine...
docker info >nul 2>&1
if not errorlevel 1 goto engine_ok

echo       Docker engine not running, starting Docker Desktop...
start "" "D:\Docker\Docker Desktop.exe"

set /a tries=0
:wait_engine
set /a tries+=1
if %tries% gtr 40 goto engine_timeout
timeout /t 6 >nul
docker info >nul 2>&1
if errorlevel 1 goto wait_engine

:engine_ok
echo [2/3] Starting containers (mysql + server + web)...
cd /d D:\FullstackSeed\deploy
docker compose up -d
if errorlevel 1 goto failed

echo [3/3] Waiting for services to become ready...
timeout /t 25 >nul
start "" http://localhost
echo.
echo Done. Open http://localhost  (login: root / root123)
echo.
timeout /t 5 >nul
exit /b 0

:engine_timeout
echo ERROR: Docker engine did not become ready in time.
echo        Open Docker Desktop manually, then run this script again.
pause
exit /b 1

:failed
echo ERROR: docker compose up failed. Run "docker compose logs" in D:\FullstackSeed\deploy
pause
exit /b 1
