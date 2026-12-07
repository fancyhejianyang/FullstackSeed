# tunnel-guard.ps1 - 公网图片隧道巡检（10 分钟一次，由计划任务 FullstackSeed-TunnelGuard 调起）
#
# 背景：quick tunnel 会被 Cloudflare 撤销（日志里表现为 Unauthorized: Tunnel not found），
# 此时 cloudflared 进程还在、域名却已解析不到，妙手抓图全部失败。旧看门狗（TemuQuickTunnel）
# 用固定日志读域名，会把 .env 反复改回旧值，已停用；这里用同一套新机制重做：
#
#   - 只读 server/.env 里的当前地址，探测它是否 200；
#   - 只在「确认坏了」时才重建隧道（start-image-tunnel.ps1，写时间戳日志、只改 .env）；
#   - 重建后重启后端，让新地址进进程（publish.ps1 -SkipBuild，不再触发隧道步骤）；
#   - 不碰 storage-config.json（公网前缀已收敛为 .env 单一来源）；
#   - 单实例互斥，手动跑 daily-start 时不会和它抢隧道。
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File .\scripts\tunnel-guard.ps1
#   powershell -ExecutionPolicy Bypass -File .\scripts\tunnel-guard.ps1 -DryRun   # 只探测不处理

param(
  [string]$NodePath = 'C:\Program Files\nodejs\node.exe',
  [int]$TimeoutSeconds = 12,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$envFile = Join-Path $root 'server\.env'
$tunnelScript = Join-Path $root 'start-image-tunnel.ps1'
$publishScript = Join-Path $root 'publish.ps1'
$logDir = Join-Path $root '.tmp\logs'
$logFile = Join-Path $logDir 'tunnel-guard.log'

New-Item -ItemType Directory -Force -Path $logDir | Out-Null

function Write-Log {
  param([string]$Message)
  $stamp = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
  try {
    if ((Test-Path $logFile) -and ((Get-Item $logFile).Length -gt 256KB)) {
      $tail = Get-Content -LiteralPath $logFile -Tail 200
      Set-Content -LiteralPath $logFile -Value $tail -Encoding UTF8
    }
    Add-Content -LiteralPath $logFile -Value "[$stamp] $Message" -Encoding UTF8
  } catch { }
}

$curl = Join-Path $env:SystemRoot 'System32\curl.exe'
if (-not (Test-Path $curl)) { $curl = 'curl.exe' }

function Get-HttpCode {
  param([string]$Url)
  if (-not $Url) { return '000' }
  $out = & $curl --noproxy '*' -s -o NUL -m $TimeoutSeconds -w '%{http_code}' $Url 2>$null
  if (-not $out) { return '000' }
  return "$out".Trim()
}

function Get-EnvUrl {
  if (-not (Test-Path $envFile)) { return '' }
  $hit = Select-String -Path $envFile -Pattern '^UPLOAD_PUBLIC_BASE_URL=' | Select-Object -First 1
  if (-not $hit) { return '' }
  return (($hit.Line -split '=', 2)[1]).Trim().TrimEnd('/')
}

# ---- 单实例互斥：避免与手动 daily-start / 上一轮巡检重叠 ----
$mutex = New-Object System.Threading.Mutex($false, 'Global\FullstackSeedTunnelGuard')
if (-not $mutex.WaitOne(0)) {
  Write-Log '已有巡检在运行，本次跳过'
  exit 0
}

try {
  $url = Get-EnvUrl
  if (-not $url) {
    Write-Log '未配置 UPLOAD_PUBLIC_BASE_URL，跳过'
    exit 0
  }

  # 先确认本机出网正常，避免「自己断网」被误判成隧道故障而白白重建
  $online = Get-HttpCode 'https://www.cloudflare.com/cdn-cgi/trace'
  if ($online -ne '200') {
    Write-Log "本机外网不可达（$online），本轮跳过：$url"
    exit 0
  }

  $code = Get-HttpCode ($url + '/docs')
  $process = Get-Process cloudflared -ErrorAction SilentlyContinue

  if ($code -eq '200' -and $process) {
    Write-Log "公网正常（$code）$url"
    exit 0
  }

  $reason = if (-not $process) { '隧道进程不存在' } else { "公网返回 $code" }
  Write-Log "隧道异常：$reason，当前地址 $url"
  if ($DryRun) {
    Write-Log '（DryRun）将重建隧道并重启后端，本次未执行'
    exit 0
  }

  # ---- 重建隧道：脚本自己会关掉旧进程、取新域名、写 .env ----
  Write-Log '开始重建隧道…'
  & powershell -NoProfile -ExecutionPolicy Bypass -File $tunnelScript *>&1 |
    ForEach-Object { Write-Log ("  tunnel> " + $_) }
  if ($LASTEXITCODE -ne 0) {
    Write-Log "隧道重建失败（exit $LASTEXITCODE），本轮结束，10 分钟后再试"
    exit 0
  }

  $newUrl = Get-EnvUrl
  Write-Log "新地址：$newUrl"

  # ---- 重启后端，让新地址进 process.env ----
  # 不带 -WithTunnel：隧道已经建好，避免 publish 那边再建一条，换出第三个域名
  Write-Log '重启服务以加载新地址…'
  & powershell -NoProfile -ExecutionPolicy Bypass -File $publishScript -SkipBuild -NodePath $NodePath *>&1 |
    ForEach-Object { Write-Log ("  publish> " + $_) }

  # ---- 复核 ----
  $verified = '000'
  for ($i = 0; $i -lt 6; $i++) {
    $verified = Get-HttpCode ($newUrl + '/docs')
    if ($verified -eq '200') { break }
    Start-Sleep -Seconds 5
  }
  if ($verified -eq '200') {
    Write-Log "处理完成，公网已恢复：$newUrl"
  } else {
    Write-Log "已重建但公网仍为 $verified，10 分钟后再试：$newUrl"
  }
} catch {
  Write-Log ("巡检异常：" + $_.Exception.Message)
} finally {
  try { $mutex.ReleaseMutex() } catch { }
}
exit 0
