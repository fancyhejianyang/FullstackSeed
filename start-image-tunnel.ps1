# 图片公网 HTTPS 隧道：把本机后端 (:4000) 的 /uploads 暴露到公网，
# 并把拿到的 https 地址自动写进 server/.env 的 UPLOAD_PUBLIC_BASE_URL。
#
# 用法：在项目根目录右键「使用 PowerShell 运行」，或执行
#   powershell -ExecutionPolicy Bypass -File .\start-image-tunnel.ps1
#
# 关掉窗口或按 Ctrl+C 结束脚本后，隧道仍然在后台跑；
# 要彻底关掉：Get-Process cloudflared | Stop-Process
# 隧道重启后地址会变，重新跑一次本脚本即可自动更新 .env。

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$cloudflared = 'D:\tools\cloudflared.exe'
# 每次运行用独立日志：复用同一个文件名时，旧内容可能与新输出混在一起，
# 导致解析到上一次的域名（.env 写了 A，实际隧道是 B，公网必然 530）。
$log = Join-Path $env:TEMP ('miaoshou-image-tunnel-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
$envFile = Join-Path $root 'server\.env'

if (-not (Test-Path $cloudflared)) {
  Write-Host "[错误] 未找到 cloudflared：$cloudflared" -ForegroundColor Red
  Write-Host "      下载地址：https://github.com/cloudflare/cloudflared/releases/latest" -ForegroundColor DarkGray
  exit 1
}
if (-not (Test-Path $envFile)) {
  Write-Host "[错误] 未找到 $envFile" -ForegroundColor Red
  exit 1
}

# 先关掉上一个隧道，避免多个进程抢同一个用途
Get-Process cloudflared -ErrorAction SilentlyContinue | ForEach-Object {
  Write-Host "关闭旧隧道进程 $($_.Id) ..." -ForegroundColor DarkGray
  Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
}
if (Test-Path $log) { Remove-Item $log -Force -ErrorAction SilentlyContinue }

Write-Host '正在开启公网隧道（首次约 5-10 秒）...' -ForegroundColor Cyan
# 不用 Start-Process：本机环境里同时存在 HTTPS_PROXY / https_proxy，
# Start-Process 转环境变量时会因为大小写重复直接抛异常，所以改用 .NET 起进程。
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $env:ComSpec
$psi.Arguments = "/c `"`"$cloudflared`" tunnel --url http://localhost:4000 --no-autoupdate > `"$log`" 2>&1`""
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
[System.Diagnostics.Process]::Start($psi) | Out-Null

$url = $null
$rateLimited = $false
for ($i = 0; $i -lt 60; $i++) {
  Start-Sleep -Milliseconds 500
  if (-not (Test-Path $log)) { continue }
  # 临时隧道按来源 IP 限频，短时间内反复重建会返回 429，先把这种情况识别出来
  if (Select-String -Path $log -Pattern 'provisioning failed with status 429|status 429' -Quiet -ErrorAction SilentlyContinue) {
    $rateLimited = $true
    break
  }
  # 取最后一条：日志里可能出现多次 "created"，以最新一次为准
  $hit = Select-String -Path $log -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -ErrorAction SilentlyContinue |
    Select-Object -Last 1
  if ($hit) {
    $url = [regex]::Match($hit.Line, 'https://[a-z0-9-]+\.trycloudflare\.com').Value
    break
  }
}

if ($rateLimited) {
  Write-Host '[错误] Cloudflare 拒绝了新隧道（429 限流）：短时间内重建太频繁。' -ForegroundColor Red
  Write-Host '      等 5-10 分钟再运行本脚本；已有的隧道若仍在线，脚本不会重建。' -ForegroundColor Yellow
  Write-Host '      根治办法是用自有域名做命名隧道（cloudflared tunnel create），地址固定且不受限。' -ForegroundColor DarkGray
  exit 1
}

if (-not $url) {
  Write-Host '[错误] 隧道没有返回地址，看看日志：' -ForegroundColor Red
  Write-Host "  $log" -ForegroundColor DarkGray
  if (Test-Path $log) { Get-Content $log -Tail 20 }
  exit 1
}

# 新域名刚创建时边缘节点还没生效，可能短时间 530。这里先等一会儿，但**无论如何都写新地址**：
# 旧地址对应的隧道已经关闭，留着它必然 530；新地址通常几十秒内自愈，只是需要时间。
Write-Host "已获取域名，等待公网生效：$url" -ForegroundColor DarkGray
$curl = Join-Path $env:SystemRoot 'System32\curl.exe'
if (-not (Test-Path $curl)) { $curl = 'curl.exe' }
$reachable = $false
$code = '000'
for ($i = 0; $i -lt 45; $i++) {
  $code = & $curl --noproxy '*' -s -o NUL -m 5 -w '%{http_code}' ($url + '/docs') 2>$null
  if ("$code".Trim() -eq '200') { $reachable = $true; break }
  Start-Sleep -Seconds 2
}
if ($reachable) {
  Write-Host "公网已生效（HTTP $code）" -ForegroundColor Green
} else {
  Write-Host "提醒：公网暂未返回 200（最后 $code），通常是边缘生效延迟，几十秒后会自动恢复。" -ForegroundColor Yellow
  Write-Host "      已按新地址写入 .env；若 2 分钟后仍 530，重跑本脚本。" -ForegroundColor DarkGray
}

# 写回 .env（UTF-8 无 BOM，避免 dotenv 把 BOM 读进第一个键）
$content = [System.IO.File]::ReadAllText($envFile)
if ($content -match '(?m)^UPLOAD_PUBLIC_BASE_URL=.*$') {
  $content = [regex]::Replace($content, '(?m)^UPLOAD_PUBLIC_BASE_URL=.*$', "UPLOAD_PUBLIC_BASE_URL=$url")
} else {
  $content = $content.TrimEnd() + "`r`nUPLOAD_PUBLIC_BASE_URL=$url`r`n"
}
[System.IO.File]::WriteAllText($envFile, $content, (New-Object System.Text.UTF8Encoding($false)))

# 后端自 2026-11 起以 .env 为唯一来源：storage-config.json 里只保留 OSS 等字段，
# 其中的 publicBaseUrl 会被 UPLOAD_PUBLIC_BASE_URL 覆盖，所以这里只改 .env 即可。
Write-Host '（storage-config.json 不再需要同步：公网前缀以 .env 为准）' -ForegroundColor DarkGray

Write-Host ''
Write-Host '============================================================' -ForegroundColor Green
Write-Host " 图片公网地址：$url" -ForegroundColor Green
Write-Host ' 已自动写入 server/.env 的 UPLOAD_PUBLIC_BASE_URL' -ForegroundColor Green
Write-Host '============================================================' -ForegroundColor Green
Write-Host ''
Write-Host '下一步：重启后端，让新地址生效。' -ForegroundColor Yellow
Write-Host '  - 生产/预览模式：关掉 node 进程后重新执行 node dist/main'
Write-Host '  - 开发模式：在 server 窗口按 Ctrl+C，再重新 npm run start:dev'
Write-Host ''
Write-Host '之后新生成的商品图会直接是上面的 https 地址，妙手就能拉取了。' -ForegroundColor Cyan
Write-Host '注意：隧道地址每次重启都会变，重新运行本脚本即可自动更新。' -ForegroundColor DarkGray
Write-Host ''
