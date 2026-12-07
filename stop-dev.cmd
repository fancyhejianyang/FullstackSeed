@echo off
chcp 65001 >nul
title FullstackSeed - 停止开发环境

echo 关闭前端 / 后端窗口 ...
taskkill /FI "WINDOWTITLE eq seed-server*" /T /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq seed-web*" /T /F >nul 2>&1

echo 停止 MySQL ...
taskkill /IM mysqld.exe /F >nul 2>&1

echo 已全部停止。
timeout /t 2 >nul
