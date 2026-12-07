@echo off
chcp 65001 >nul
title FullstackSeed - 启动并发布到公网

set "MYSQL_BASE=D:\mysql-local\mysql\mysql-8.0.29-winx64"
set "MYSQL_DATA=D:\mysql-local\data"
set "ROOT=D:\FullstackSeed"
set "CF=D:\tools\cloudflared.exe"

echo [1/5] 启动 MySQL ...
sc query MySQLSeed >nul 2>&1
if not errorlevel 1 (
    net start MySQLSeed >nul 2>&1
) else (
    start "" /min "%MYSQL_BASE%\bin\mysqld.exe" --basedir="%MYSQL_BASE%" --datadir="%MYSQL_DATA%" --port=3306 --bind-address=127.0.0.1
)
timeout /t 5 >nul

echo [2/5] 启动后端 :4000 ...
start "seed-server" cmd /c "cd /d %ROOT%\server && npm run start:dev"
timeout /t 3 >nul

echo [3/5] 启动前端 :5173 ...
start "seed-web" cmd /c "cd /d %ROOT%\web && npm run dev"
echo     等待前端就绪 ...
timeout /t 15 >nul

echo [4/5] 等待后端编译完成 ^(约 40 秒^) ...
timeout /t 40 >nul

if not exist "%CF%" (
    echo [错误] 未找到 cloudflared：%CF%
    pause
    exit /b 1
)

echo [5/5] 开启公网隧道 ...
echo.
echo ============================================================
echo  下方窗口里会出现 https://xxxx-xxxx.trycloudflare.com 形式的
echo  公网地址，把它发给别人即可访问。
echo  注意：关闭该窗口 / 关闭电脑，公网地址立即失效；
echo        每次重启隧道地址都会变化。
echo ============================================================
echo.
start "tunnel" cmd /k ""%CF%" tunnel --url http://localhost:5173 --no-autoupdate"

echo 本地后台：http://localhost:5173 ^(账号见管理员^)
pause
