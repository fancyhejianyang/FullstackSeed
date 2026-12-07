@echo off
chcp 65001 >nul
title 图片公网隧道 - 让妙手能读到生成的商品图
setlocal EnableExtensions

set "CF=D:\tools\cloudflared.exe"
set "LOG=%TEMP%\miaoshou-image-tunnel.log"
set "ENVFILE=%~dp0server\.env"
set "APPLY=%~dp0scripts\apply-tunnel-url.ps1"

if not exist "%CF%" (
  echo [错误] 未找到 cloudflared：%CF%
  echo        下载：https://github.com/cloudflare/cloudflared/releases/latest
  pause
  exit /b 1
)
if not exist "%ENVFILE%" (
  echo [错误] 未找到配置文件：%ENVFILE%
  pause
  exit /b 1
)
if not exist "%APPLY%" (
  echo [错误] 未找到脚本：%APPLY%
  pause
  exit /b 1
)

echo.
echo ============================================================
echo  把本机后端 4000 端口的 /uploads 暴露成公网 HTTPS，
echo  并自动写入 server\.env 的 UPLOAD_PUBLIC_BASE_URL。
echo  妙手拉取生成的商品图，靠的就是这个地址。
echo ============================================================
echo.

echo [1/3] 关闭旧隧道 ...
taskkill /IM cloudflared.exe /F >nul 2>&1
del /q "%LOG%" >nul 2>&1

echo [2/3] 开启新隧道（约 5-10 秒）...
start "image-tunnel" /min cmd /c ""%CF%" tunnel --url http://localhost:4000 --no-autoupdate > "%LOG%" 2>&1"

echo [3/3] 等地址并写入配置 ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%APPLY%" -LogPath "%LOG%" -EnvPath "%ENVFILE%" -StorageConfigPath "%~dp0server\storage\storage-config.json"
if errorlevel 1 (
  echo.
  echo [失败] 隧道没有起来，按上面的日志排查网络。
  pause
  exit /b 1
)

echo.
echo  地址已热更新到运行时配置，一般不需要重启后端；
echo  只有后端尚未启动、或以后又被手工改回配置时才需要重启一次。
echo.
echo  然后回页面重新点「AI 生成套图」，新图就是上面的 https 地址，
echo  可以正常上传到妙手图床并写入。
echo.
echo  注意：
echo    1. 隧道窗口（最小化的 image-tunnel）关掉、或电脑重启后地址失效，
echo       重新双击本脚本即可，会自动更新配置；
echo    2. 之前生成的旧图还是 localhost 地址，需要重新生成一次。
echo.
pause
