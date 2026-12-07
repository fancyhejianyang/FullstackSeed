@echo off
chcp 65001 >nul
title FullstackSeed - 启动本地开发环境

set "MYSQL_BASE=D:\mysql-local\mysql\mysql-8.0.29-winx64"
set "MYSQL_DATA=D:\mysql-local\data"
set "ROOT=D:\FullstackSeed"

echo [1/3] 启动 MySQL ...
sc query MySQLSeed >nul 2>&1
if not errorlevel 1 (
    net start MySQLSeed >nul 2>&1
    echo     通过 Windows 服务 MySQLSeed 启动
) else (
    start "" /min "%MYSQL_BASE%\bin\mysqld.exe" --basedir="%MYSQL_BASE%" --datadir="%MYSQL_DATA%" --port=3306 --bind-address=127.0.0.1
    echo     未注册服务，直接启动 mysqld
)
timeout /t 5 >nul

echo [2/3] 启动后端 :4000 ...
start "seed-server" cmd /c "cd /d %ROOT%\server && npm run start:dev"
timeout /t 3 >nul

echo [3/3] 启动前端 :5173 ...
start "seed-web" cmd /c "cd /d %ROOT%\web && npm run dev"

echo.
echo 后端 API   : http://localhost:4000/api
echo Swagger    : http://localhost:4000/docs
echo 管理后台   : http://localhost:5173   ^(账号见管理员^)
echo.
echo 首次启动后端约需 30-60 秒完成编译，稍等再打开页面。
pause
