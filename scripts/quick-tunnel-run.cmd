@echo off
chcp 65001 >nul
setlocal EnableExtensions

REM 供「计划任务 / 登录时」调用：起一个临时公网隧道并热更新图片地址。
REM 这里的 cloudflared 用 start 单开一个最小化窗口，脚本结束后隧道继续存活。

set "CF=D:\tools\cloudflared.exe"
set "LOG=%TEMP%\miaoshou-image-tunnel.log"
set "ROOT=%~dp0.."
set "ENVFILE=%ROOT%\server\.env"
set "STORAGE=%ROOT%\server\storage\storage-config.json"
set "APPLY=%~dp0apply-tunnel-url.ps1"

if not exist "%CF%" exit /b 1
if not exist "%ENVFILE%" exit /b 1
if not exist "%APPLY%" exit /b 1

taskkill /IM cloudflared.exe /F >nul 2>&1
del /q "%LOG%" >nul 2>&1

start "image-tunnel" /min cmd /c ""%CF%" tunnel --url http://localhost:4000 --no-autoupdate > "%LOG%" 2>&1"

powershell -NoProfile -ExecutionPolicy Bypass -File "%APPLY%" -LogPath "%LOG%" -EnvPath "%ENVFILE%" -StorageConfigPath "%STORAGE%" -TimeoutSeconds 60
exit /b %ERRORLEVEL%
