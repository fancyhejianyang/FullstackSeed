# daily-start.ps1 - 每天开工 / 机器重启后的一步到位
#
# 背景：临时隧道每次启动都会换域名，而妙手写入依赖公网图片地址；
# 新域名只有重启后端才会被读进 process.env。所以「起隧道 + 重启服务」必须成对执行。
#
# 现在的分工：
#   - 隧道与 node 进程都由计划任务 FullstackSeed-Services 以 SYSTEM 账户启动，注销不中断；
#   - 本脚本只做「必要时编译 + 触发任务 + 校验」，不自己起任何常驻进程。
#
# 用法（管理员身份）：
#   .\daily-start.ps1          # 起隧道 + 重启服务 + 校验
#   .\daily-start.ps1 -Build   # 额外先编译前后端（改过代码时用）

param(
  [switch]$Build
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$envPath = Join-Path $root 'server\.env'
$taskName = 'FullstackSeed-Services'
$ok = $true

function Write-Step($msg) { Write-Host ''; Write-Host "== $msg" -ForegroundColor Cyan }
function Write-Ok($msg) { Write-Host "   $msg" -ForegroundColor Green }
function Write-Note($msg) { Write-Host "   $msg" -ForegroundColor Gray }
function Write-Warn2($msg) { Write-Host "   $msg" -ForegroundColor Yellow }
function Write-Bad($msg) { Write-Host "   $msg" -ForegroundColor Red }

function Invoke-Curl($url, $timeoutSec) {
  $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
  if (-not (Test-Path $curl)) { $curl = 'curl.exe' }
  $out = & $curl --noproxy '*' -s -o NUL -m $timeoutSec -w '%{http_code} %{size_download}' $url 2>$null
  if (-not $out) { return @{ Code = '000'; Size = 0 } }
  $parts = ($out -split ' ')
  return @{ Code = $parts[0]; Size = [int]$parts[1] }
}

# ---------- 1. 可选编译 ----------
if ($Build) {
  Write-Step '编译前后端'
  foreach ($dir in @('server', 'web')) {
    Push-Location (Join-Path $root $dir)
    try {
      $ErrorActionPreference = 'Continue'
      & npm run build 2>&1 | Out-Host
      $code = $LASTEXITCODE
      $ErrorActionPreference = 'Stop'
    } finally { Pop-Location }
    if ($code -ne 0) { Write-Bad "$dir 编译失败，已中止"; exit 1 }
    Write-Ok "$dir 编译通过"
  }
}

# ---------- 2. 触发 SYSTEM 任务：隧道 + 服务 ----------
Write-Step '启动隧道与服务（计划任务，SYSTEM 账户）'
Start-ScheduledTask -TaskName $taskName
$deadline = (Get-Date).AddSeconds(300)
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Seconds 3
  if ((Get-ScheduledTask -TaskName $taskName).State -ne 'Running') { break }
}
if ((Get-ScheduledTask -TaskName $taskName).State -eq 'Running') {
  Write-Warn2 '任务 300 秒内未结束，继续按当前状态校验'
}
$info = Get-ScheduledTaskInfo -TaskName $taskName
Write-Note ("任务结果码：{0}" -f $info.LastTaskResult)

# ---------- 3. 读回公网前缀 ----------
$publicBase = ''
if (Test-Path $envPath) {
  $hit = Select-String -Path $envPath -Pattern '^UPLOAD_PUBLIC_BASE_URL=' | Select-Object -First 1
  if ($hit) { $publicBase = ($hit.Line -split '=', 2)[1].Trim() }
}

# ---------- 4. 校验 ----------
Write-Step '校验'

# 公网前缀以 .env 为唯一来源。这里读进程内的值（/api/public-config 反映后端启动时读到的
# 环境变量），和 .env 不一致就说明「改了环境变量但服务没重启」。
$curl = Join-Path $env:SystemRoot 'System32\curl.exe'
if (-not (Test-Path $curl)) { $curl = 'curl.exe' }
$raw = & $curl --noproxy '*' -s -m 8 'http://127.0.0.1:4000/api/public-config' 2>$null
if ($raw) {
  try {
    $cfg = $raw | ConvertFrom-Json
    if ($cfg.data) { $cfg = $cfg.data }
    $effective = ([string]$cfg.uploadPublicBaseUrl).TrimEnd('/')
    if ($publicBase -and $effective -and $effective -ne $publicBase.TrimEnd('/')) {
      Write-Bad ("进程内地址与 .env 不一致：进程={0}，env={1}" -f $effective, $publicBase)
      Write-Note '说明改了 .env 但服务没重启，重跑本脚本即可'
      $ok = $false
    } elseif ($effective) {
      Write-Ok '公网图片前缀与 .env 一致'
    } else {
      Write-Warn2 '未配置 UPLOAD_PUBLIC_BASE_URL，妙手抓图会失败'
    }
  } catch {
    Write-Warn2 '读取 /api/public-config 失败，跳过地址一致性检查'
  }
}

$api = Invoke-Curl 'http://127.0.0.1:4000/docs' 8
if ($api.Code -eq '200') { Write-Ok '后端 4000 正常' } else { Write-Bad ("后端 4000 异常：{0}" -f $api.Code); $ok = $false }

$web = Invoke-Curl 'http://127.0.0.1:5173/' 8
if ($web.Code -eq '200') { Write-Ok '前端 5173 正常' } else { Write-Bad ("前端 5173 异常：{0}" -f $web.Code); $ok = $false }

$tunnelProc = Get-Process -Name 'cloudflared' -ErrorAction SilentlyContinue
if ($tunnelProc) { Write-Ok ("隧道进程在线（PID {0}）" -f ($tunnelProc.Id -join ',')) } else { Write-Bad '隧道进程不在，妙手抓不到图'; $ok = $false }

if ($publicBase) {
  $probe = Invoke-Curl ($publicBase + '/docs') 20
  if ($probe.Code -eq '200') {
    Write-Ok ('公网地址可达：{0}' -f $publicBase)
  } else {
    Write-Bad ('公网地址不可达（{0}）：{1}' -f $probe.Code, $publicBase)
    $ok = $false
  }
  # 用真实图片再验一次：妙手要能从这里抓到图
  $img = Get-ChildItem -Path (Join-Path $root 'server\uploads') -Recurse -File -Include '*.png', '*.jpg', '*.jpeg' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($img) {
    $rel = $img.FullName.Substring((Join-Path $root 'server').Length).Replace('\', '/')
    $probeImg = Invoke-Curl ($publicBase + $rel) 25
    if ($probeImg.Code -eq '200' -and $probeImg.Size -gt 0) {
      Write-Ok ('图片公网可读（示例 {0} KB）' -f [math]::Round($probeImg.Size / 1KB))
    } else {
      Write-Bad ('图片公网读取失败：{0}（{1}）' -f $probeImg.Code, $rel)
      $ok = $false
    }
  }
} else {
  Write-Warn2 'server\.env 里没有 UPLOAD_PUBLIC_BASE_URL，生成图无法写入妙手'
  $ok = $false
}

# ---------- 5. 汇总 ----------
$lanIp = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -notmatch '^127\.' -and $_.IPAddress -notmatch '^169\.254\.' -and $_.PrefixOrigin -ne 'WellKnown' } |
  Sort-Object -Property @{ Expression = { if ($_.InterfaceAlias -match '以太网|Ethernet|WLAN|Wi-Fi') { 0 } else { 1 } } },
                        @{ Expression = { if ($_.PrefixOrigin -eq 'Manual') { 0 } else { 1 } } } |
  Select-Object -First 1).IPAddress

Write-Step '交给同事的地址'
if ($lanIp) {
  Write-Ok ('后台：http://{0}:5173' -f $lanIp)
  Write-Note ('插件接口：http://{0}:4000' -f $lanIp)
}
if ($publicBase) { Write-Note ('公网图片前缀：{0}' -f $publicBase) }

Write-Host ''
if ($ok) { Write-Host '全部就绪。' -ForegroundColor Green; exit 0 }
Write-Host '有项目未通过，见上面的红字。' -ForegroundColor Red
exit 1
