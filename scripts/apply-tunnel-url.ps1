param(
  [Parameter(Mandatory = $true)][string]$LogPath,
  [Parameter(Mandatory = $true)][string]$EnvPath,
  [string]$StorageConfigPath = '',
  [int]$TimeoutSeconds = 60
)

# 从 cloudflared 日志里取出 trycloudflare 公网地址，写回 server/.env 的
# UPLOAD_PUBLIC_BASE_URL。这样前端/后端生成图片时，返回的就是妙手能拉取的 https 地址。
$ErrorActionPreference = 'Stop'

function Get-TunnelUrl {
  param([string]$Path)
  if (-not (Test-Path $Path)) { return $null }
  $hit = Select-String -Path $Path -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -ErrorAction SilentlyContinue |
    Select-Object -First 1
  if (-not $hit) { return $null }
  return [regex]::Match($hit.Line, 'https://[a-z0-9-]+\.trycloudflare\.com').Value
}

$url = $null
$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
while ((Get-Date) -lt $deadline) {
  $url = Get-TunnelUrl -Path $LogPath
  if ($url) { break }
  Start-Sleep -Milliseconds 1500
}

if (-not $url) {
  Write-Host "[错误] ${TimeoutSeconds} 秒内没拿到隧道地址，看看日志：" -ForegroundColor Red
  Write-Host "       $LogPath" -ForegroundColor DarkGray
  if (Test-Path $LogPath) { Get-Content $LogPath -Tail 15 }
  exit 1
}

if (-not (Test-Path $EnvPath)) {
  Write-Host "[错误] 未找到配置文件：$EnvPath" -ForegroundColor Red
  exit 1
}

# 无 BOM 写入：dotenv 会把 BOM 读进第一个键名
$content = [System.IO.File]::ReadAllText($EnvPath)
$line = "UPLOAD_PUBLIC_BASE_URL=$url"
if ($content -match '(?m)^UPLOAD_PUBLIC_BASE_URL=') {
  $content = [regex]::Replace($content, '(?m)^UPLOAD_PUBLIC_BASE_URL=.*$', $line)
} else {
  $content = $content.TrimEnd() + "`r`n$line`r`n"
}
[System.IO.File]::WriteAllText($EnvPath, $content, (New-Object System.Text.UTF8Encoding($false)))

# 热更新：StorageConfigService.getConfig() 每次都读这个文件，所以改完立即生效，
# 不必重启后端（quick tunnel 每次换地址时这一点很关键）。
if (-not $StorageConfigPath) {
  $StorageConfigPath = Join-Path (Split-Path -Parent $PSScriptRoot) 'server\storage\storage-config.json'
}
try {
  $storageDir = Split-Path -Parent $StorageConfigPath
  if (-not (Test-Path $storageDir)) { New-Item -ItemType Directory -Force -Path $storageDir | Out-Null }
  $saved = $null
  if (Test-Path $StorageConfigPath) {
    $raw = [System.IO.File]::ReadAllText($StorageConfigPath)
    if ($raw.Trim()) { $saved = $raw | ConvertFrom-Json }
  }
  if (-not $saved) {
    # 没有配置时只写 publicBaseUrl；getConfig() 会用内置默认值补齐 enabled/provider
    $saved = New-Object PSObject
  }
  $provider = if ($saved.PSObject.Properties.Name -contains 'provider') { [string]$saved.provider } else { 'local' }
  if ($provider -ne 'local') {
    Write-Host "[提示] 当前存储 provider=$provider，publicBaseUrl 未覆盖（OSS 场景请用对象存储域名）。" -ForegroundColor Yellow
  } else {
    if ($saved.PSObject.Properties.Name -contains 'publicBaseUrl') {
      $saved.publicBaseUrl = $url
    } else {
      $saved | Add-Member -NotePropertyName publicBaseUrl -NotePropertyValue $url
    }
    $json = $saved | ConvertTo-Json -Depth 10
    [System.IO.File]::WriteAllText($StorageConfigPath, $json, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host " 运行时配置已热更新：$StorageConfigPath（无需重启后端）" -ForegroundColor DarkGray
  }
} catch {
  Write-Host "[警告] 运行时配置热更新失败，.env 已写好，下次重启后端仍会生效：$($_.Exception.Message)" -ForegroundColor Yellow
}

Write-Host ''
Write-Host '============================================================' -ForegroundColor Green
Write-Host " 图片公网地址：$url" -ForegroundColor Green
Write-Host " 已写入：$EnvPath" -ForegroundColor Green
Write-Host '============================================================' -ForegroundColor Green
exit 0
