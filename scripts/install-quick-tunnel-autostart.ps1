param([switch]$Uninstall)

# 临时公网隧道的开机自启（当前用户登录时启动）。
# 每次登录自动起 cloudflared quick tunnel，拿到新地址后热更新运行时配置，
# 所以图片地址会跟着最新隧道走，不需要买域名、也不需要手动改 .env。
#
# 安装：powershell -ExecutionPolicy Bypass -File .\scripts\install-quick-tunnel-autostart.ps1
# 卸载：同上，加 -Uninstall

$ErrorActionPreference = 'Stop'
$taskName = 'TemuQuickTunnel'
$watchdog = Join-Path $PSScriptRoot 'tunnel-watchdog.ps1'

if ($Uninstall) {
  $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  if (-not $task) {
    Write-Host "没有找到计划任务 $taskName，无需卸载。" -ForegroundColor DarkGray
    exit 0
  }
  Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
  Write-Host "已删除计划任务 $taskName。" -ForegroundColor Green
  taskkill /IM cloudflared.exe /F >$null 2>&1
  Write-Host '隧道进程已一并关闭。' -ForegroundColor DarkGray
  exit 0
}

if (-not (Test-Path $watchdog)) {
  Write-Host "[错误] 未找到 $watchdog" -ForegroundColor Red
  exit 1
}

# 常驻看门狗而不是一次性 runner：cloudflared 消失时能自动重连
$psExe = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$action = New-ScheduledTaskAction -Execute $psExe `
  -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$watchdog`"" `
  -WorkingDirectory (Split-Path -Parent $watchdog)
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
# 兜底：看门狗进程可能被会话回收/异常退出，任务状态变 Ready 后不会再自启。
# 每 10 分钟重复触发一次，配合 MultipleInstances=IgnoreNew：活着就忽略，死了就自动拉起。
$repeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
  -RepetitionInterval (New-TimeSpan -Minutes 10)
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew `
  -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $taskName `
  -Action $action -Trigger @($trigger, $repeat) -Settings $settings `
  -Description 'Temu 商品图临时公网隧道（看门狗常驻，掉线自动重连并热更新地址）' -Force | Out-Null

Write-Host "已创建计划任务：$taskName" -ForegroundColor Green
Write-Host '  触发：当前用户登录时启动；状态长期为「正在运行」是正常的' -ForegroundColor DarkGray
Write-Host '  看门狗：每 20 秒检查一次，cloudflared 消失就自动重连' -ForegroundColor DarkGray
Write-Host '现在启动一次 ...' -ForegroundColor Cyan
$storage = Join-Path (Split-Path -Parent $PSScriptRoot) 'server\storage\storage-config.json'

# 先记下当前配置里的旧地址，并杀掉可能残留的旧隧道进程。
# 否则看门狗看到 cloudflared 还在就不重连，这里又会读到旧地址误报「已启动」
# ——上一次装完报的地址其实早已失效（返回 530）。
$oldUrl = ''
if (Test-Path $storage) {
  try { $oldUrl = [string]((Get-Content $storage -Raw -Encoding UTF8 | ConvertFrom-Json).publicBaseUrl) } catch {}
}
# 没有进程时 taskkill 会往 stderr 写「找不到进程」，在 Stop 模式下会中断脚本，
# 临时降到 Continue 再恢复，确保看门狗任务一定能启动。
$oldPref = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
taskkill /IM cloudflared.exe /F >$null 2>&1
$ErrorActionPreference = $oldPref

Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName $taskName

# 等配置脚本把「新」地址写进去（最多 45 秒）：必须与旧地址不同才算这次真的重连成功
$deadline = (Get-Date).AddSeconds(45)
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Seconds 2
  $proc = @(Get-Process cloudflared -ErrorAction SilentlyContinue)
  $url = ''
  if (Test-Path $storage) {
    try { $url = [string]((Get-Content $storage -Raw -Encoding UTF8 | ConvertFrom-Json).publicBaseUrl) } catch {}
  }
  if ($proc.Count -gt 0 -and $url -match '^https://.+\.trycloudflare\.com$' -and $url -ne $oldUrl) {
    Write-Host "隧道已启动：$url" -ForegroundColor Green
    Write-Host '运行时配置已热更新，后端无需重启。' -ForegroundColor Green
    exit 0
  }
}

Write-Host '[提示] 隧道或配置还没就绪：若地址仍是上次的旧值，等看门狗自动重连（20 秒一次）后配置会刷新。' -ForegroundColor Yellow
Write-Host "  Get-ScheduledTask -TaskName $taskName | Select TaskName,State"
Write-Host '  Get-Process cloudflared'
Write-Host "  Get-Content $storage"
exit 1
