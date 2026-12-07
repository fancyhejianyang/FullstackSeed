@echo off
chcp 65001 >nul
setlocal
echo Stopping containers...
cd /d D:\FullstackSeed\deploy
docker compose down
echo.
echo Containers stopped. Data is kept in Docker volumes (mysql_data, seed_uploads, ...).
timeout /t 3 >nul
