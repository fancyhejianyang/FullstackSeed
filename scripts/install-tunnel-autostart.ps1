param(
  [string]$ConfigPath = '',
  [string]$TunnelName = 'temu-img',
  [switch]$Uninstall
)

# 让命名隧道开机（登录后）自动运行。
#
# 用「计划任务 + 当前用户登录时启动」而不是 Windows 服务：
#   - 不需要管理员权限；
#   - 读取的是当前用户 .cloudflared 下的凭据，不存在 SYSTEM 找不到配置文件的坑；
#   - 后端本来也是登录后才跑的，两者生命周期一致。
#
# 安装：
#   powershell -ExecutionPolicy Bypass -File .\scripts\install-tunnel-autostart.ps1 -ConfigPath .\cloudflared\config.yml
# 卸载：
#   powershell -ExecutionPolicy Bypass -File .\scripts\install-tunnel-autostart.ps1 -Uninstall

$ErrorActionPreference = 'Stop'
$taskName = 'TemuImageTunnel'
$cf = 'D:\tools\cloudflared.exe'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)

if ($Uninstall) {
  $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  if (-not $task) {
    Write-Host "没有找到计划任务 $taskName，无需卸载。" -ForegroundColor DarkGray
    exit 0
  }
  Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
  Write-Host "已删除计划任务 $taskName。" -ForegroundColor Green
  Write-Host '正在运行的 cloudflared 进程不会自动退出，需要时手动结束：Get-Process cloudflared | Stop-Process' -ForegroundColor DarkGray
  exit 0
}

if (-not (Test-Path $cf)) {
  Write-Host "[错误] 未找到 cloudflared：$cf" -ForegroundColor Red
  exit 1
}
if (-not $ConfigPath) { $ConfigPath = Join-Path $root 'cloudflared\config.yml' }
if (-not (Test-Path $ConfigPath)) {
  Write-Host "[错误] 未找到配置文件：$ConfigPath" -ForegroundColor Red
  Write-Host '       先运行 scripts\setup-named-tunnel.ps1 生成配置。' -ForegroundColor DarkGray
  exit 1
}
$ConfigPath = (Resolve-Path $ConfigPath).Path

$action = New-ScheduledTaskAction -Execute $cf `
  -Argument "--config `"$ConfigPath`" tunnel run $TunnelName" `
  -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $taskName `
  -Action $action -Trigger $trigger -Settings $settings `
  -Description 'Temu 商品图公网隧道（cloudflared 命名隧道）' -Force | Out-Null

Write-Host "已创建计划任务：$taskName" -ForegroundColor Green
Write-Host "  命令：`"$cf`" --config `"$ConfigPath`" tunnel run $TunnelName" -ForegroundColor DarkGray
Write-Host '  触发：当前用户登录时自动启动，断线 1 分钟后重试（最多 3 次）' -ForegroundColor DarkGray

Write-Host '现在启动一次 ...' -ForegroundColor Cyan
Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName $taskName
Start-Sleep -Seconds 3

$state = (Get-ScheduledTask -TaskName $taskName).State
$proc = @(Get-Process cloudflared -ErrorAction SilentlyContinue)
Write-Host "  任务状态：$state；cloudflared 进程数：$($proc.Count)" -ForegroundColor Gray

if ($proc.Count -eq 0) {
  Write-Host '[提示] 没看到 cloudflared 进程，可能是配置有误。手动跑一次看报错：' -ForegroundColor Yellow
  Write-Host "  `"$cf`" --config `"$ConfigPath`" tunnel run $TunnelName" -ForegroundColor DarkGray
  exit 1
}
Write-Host '隧道已启动，图片地址固定生效。' -ForegroundColor Green

# 想改成 Windows 服务（需管理员，且要确保服务账号能读到凭据文件）：
#   cloudflared --config "<config.yml>" service install
#   cloudflared service uninstall
