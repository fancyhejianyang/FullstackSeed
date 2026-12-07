param(
  [string]$Hostname = '',
  [string]$TunnelName = 'temu-img'
)

# 命名隧道的配置向导：一个固定域名长期指向本机后端，图片地址不再随隧道重启变化。
#
# 前置条件：
#   1. 有一个域名，且 NS 已托管到 Cloudflare（免费套餐即可，不需要备案）；
#   2. 本机 cloudflared 可用（默认 D:\tools\cloudflared.exe）。
#
# 用法（在项目根目录）：
#   powershell -ExecutionPolicy Bypass -File .\scripts\setup-named-tunnel.ps1 -Hostname img.你的域名.com
#
# 做完之后把 UPLOAD_PUBLIC_BASE_URL 固定成 https://img.你的域名.com，
# 再跑 scripts\install-tunnel-autostart.ps1 让隧道开机自启。

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$cf = 'D:\tools\cloudflared.exe'
$cfHome = Join-Path $env:USERPROFILE '.cloudflared'
$configPath = Join-Path $root 'cloudflared\config.yml'
$envFile = Join-Path $root 'server\.env'

if (-not (Test-Path $cf)) {
  Write-Host "[错误] 未找到 cloudflared：$cf" -ForegroundColor Red
  Write-Host '      下载：https://github.com/cloudflare/cloudflared/releases/latest' -ForegroundColor DarkGray
  exit 1
}
if (-not (Test-Path $envFile)) {
  Write-Host "[错误] 未找到配置文件：$envFile" -ForegroundColor Red
  exit 1
}

if (-not $Hostname) {
  Write-Host '请输入要绑定的域名，例如 img.example.com（该域名需已托管在 Cloudflare）' -ForegroundColor Cyan
  $Hostname = (Read-Host '域名').Trim().ToLower()
}
if ($Hostname -notmatch '^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$') {
  Write-Host "[错误] 域名格式不对：$Hostname" -ForegroundColor Red
  exit 1
}

Write-Host ''
Write-Host "隧道名：$TunnelName" -ForegroundColor Gray
Write-Host "域名：  $Hostname" -ForegroundColor Gray

# 1) 登录 Cloudflare（只需一次，会打开浏览器让你选域名并授权）
$cert = Join-Path $cfHome 'cert.pem'
if (-not (Test-Path $cert)) {
  Write-Host ''
  Write-Host '[1/5] 需要登录 Cloudflare：即将打开浏览器，请选择域名并点授权 ...' -ForegroundColor Cyan
  & $cf tunnel login
  if (-not (Test-Path $cert)) {
    Write-Host '[错误] 登录没有完成（没有生成 cert.pem），重新运行本脚本再试。' -ForegroundColor Red
    exit 1
  }
} else {
  Write-Host '[1/5] 已登录 Cloudflare（存在 cert.pem），跳过' -ForegroundColor DarkGray
}

# 2) 建隧道（同名就复用，重复跑脚本不会建出一堆隧道）
Write-Host '[2/5] 准备隧道 ...' -ForegroundColor Cyan
$tunnelId = ''
try {
  $raw = & $cf tunnel list --output json 2>$null | Out-String
  $list = $raw | ConvertFrom-Json
  $hit = @($list) | Where-Object { $_.name -eq $TunnelName } | Select-Object -First 1
  if ($hit) { $tunnelId = [string]$hit.id }
} catch {
  # 没有隧道或输出不是 JSON，都按后面 create 处理
}

if ($tunnelId) {
  Write-Host "       复用已存在的隧道：$TunnelName ($tunnelId)" -ForegroundColor DarkGray
} else {
  $out = & $cf tunnel create $TunnelName 2>&1 | Out-String
  $tunnelId = [regex]::Match($out, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}').Value
  if (-not $tunnelId) {
    Write-Host "[错误] 创建隧道失败，输出如下：" -ForegroundColor Red
    Write-Host $out
    exit 1
  }
  Write-Host "       已创建隧道：$TunnelName ($tunnelId)" -ForegroundColor DarkGray
}

$credFile = Join-Path $cfHome "$tunnelId.json"
if (-not (Test-Path $credFile)) {
  Write-Host "[错误] 凭据文件不存在：$credFile" -ForegroundColor Red
  Write-Host '       重新运行 cloudflared tunnel create 或删除该隧道后重建。' -ForegroundColor DarkGray
  exit 1
}

# 3) 写 config.yml
Write-Host '[3/5] 生成 config.yml ...' -ForegroundColor Cyan
$credYaml = $credFile -replace '\\', '/'
$yaml = @"
# 由 scripts/setup-named-tunnel.ps1 生成，改动后重启隧道生效
tunnel: $tunnelId
credentials-file: $credYaml
no-autoupdate: true

ingress:
  # 图片目录：妙手拉取生成图走这里
  - hostname: $Hostname
    service: http://localhost:4000
  - service: http_status:404
"@
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $configPath) | Out-Null
[System.IO.File]::WriteAllText($configPath, $yaml, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "       $configPath" -ForegroundColor DarkGray

# 4) 绑定 DNS（已存在记录时会失败，属正常，用现有记录即可）
Write-Host '[4/5] 绑定域名 ...' -ForegroundColor Cyan
$dns = & $cf tunnel route dns $TunnelName $Hostname 2>&1 | Out-String
if ($dns -match 'already exists|already configured') {
  Write-Host "       域名已存在 CNAME 记录，跳过（沿用现有）" -ForegroundColor DarkGray
} elseif ($LASTEXITCODE -ne 0 -and $dns -notmatch 'Added CNAME') {
  Write-Host "       绑定可能未成功，输出：" -ForegroundColor Yellow
  Write-Host $dns
  Write-Host '       可稍后在 Cloudflare 后台手动加一条 CNAME 指向本隧道。' -ForegroundColor DarkGray
} else {
  Write-Host "       已添加 CNAME：$Hostname → $TunnelName.cfargotunnel.com" -ForegroundColor DarkGray
}

# 5) 写回 .env（固定域名，以后不用再改）
Write-Host '[5/5] 写回 server/.env ...' -ForegroundColor Cyan
$content = [System.IO.File]::ReadAllText($envFile)
$line = "UPLOAD_PUBLIC_BASE_URL=https://$Hostname"
if ($content -match '(?m)^UPLOAD_PUBLIC_BASE_URL=') {
  $content = [regex]::Replace($content, '(?m)^UPLOAD_PUBLIC_BASE_URL=.*$', $line)
} else {
  $content = $content.TrimEnd() + "`r`n$line`r`n"
}
[System.IO.File]::WriteAllText($envFile, $content, (New-Object System.Text.UTF8Encoding($false)))

Write-Host ''
Write-Host '============================================================' -ForegroundColor Green
Write-Host " 固定图片地址：https://$Hostname" -ForegroundColor Green
Write-Host ' 已写入 server/.env 的 UPLOAD_PUBLIC_BASE_URL' -ForegroundColor Green
Write-Host '============================================================' -ForegroundColor Green
Write-Host ''
Write-Host '下一步：' -ForegroundColor Yellow
Write-Host '  1) 前台试跑（先别关，另开窗口测试）：'
Write-Host "     `"$cf`" --config `"$configPath`" tunnel run $TunnelName"
Write-Host ''
Write-Host '  2) 另开一个窗口验证图片能打开（换成任意一张已生成的图）：'
Write-Host "     curl.exe -I https://$Hostname/uploads/ai-materials/..."
Write-Host ''
Write-Host '  3) 重启后端让新地址生效：'
Write-Host '     node dist/main 模式：关掉 node 进程后重新执行'
Write-Host ''
Write-Host '  4) 确认没问题后，安装开机自启（登录后自动跑隧道）：'
Write-Host "     powershell -ExecutionPolicy Bypass -File `"$root\scripts\install-tunnel-autostart.ps1`" -ConfigPath `"$configPath`" -TunnelName $TunnelName"
Write-Host ''
