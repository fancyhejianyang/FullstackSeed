# publish.ps1 - 一键发布到内网同事
#
# 作用：编译后端与前端 → 重启服务 → 打印本次改动需要通知同事的动作。
# 用法（项目根目录）：
#   powershell -ExecutionPolicy Bypass -File .\publish.ps1
#   .\publish.ps1 -SkipBuild      # 只重启，不重新编译
#   .\publish.ps1 -SkipRestart    # 只编译并输出通知清单，不动正在跑的服务
#   .\publish.ps1 -SkipBuild -NodePath "C:\Program Files\nodejs\node.exe"
#                                 # 开机自启任务用：指定系统级 node，避免依赖用户 PATH
#
# 说明：服务以「生产构建」方式运行（server/dist + vite preview），
# 不再走 npm run dev，避免多人共用时开发服务器编译卡顿。

param(
  [switch]$SkipBuild,
  [switch]$SkipRestart,
  [switch]$WithTunnel,
  [string]$NodePath = 'node'
)

$ErrorActionPreference = 'Stop'
$healthFailed = $false
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$statePath = Join-Path $root '.publish-state.json'
$logDir = Join-Path $root '.tmp\logs'
$envPath = Join-Path $root 'server\.env'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

function Write-Step($msg) { Write-Host ''; Write-Host "== $msg" -ForegroundColor Cyan }
function Write-Ok($msg) { Write-Host "   $msg" -ForegroundColor Green }
function Write-Note($msg) { Write-Host "   $msg" -ForegroundColor Gray }
function Write-Warn2($msg) { Write-Host "   $msg" -ForegroundColor Yellow }
function Write-Bad($msg) { Write-Host "   $msg" -ForegroundColor Red }

# ---------- 1. 变更检测（按上次发布时间的文件写入时间判断） ----------
$areas = [ordered]@{
  server    = 'server'
  web       = 'web'
  extension = 'browser-extension'
  deploy    = 'deploy'
}
$excludePattern = '\\node_modules\\|\\dist\\|\\\.git\\|\\uploads\\|\\logs\\|\\\.tmp\\'

function Get-NewestWriteTime($relDir) {
  $full = Join-Path $root $relDir
  if (-not (Test-Path $full)) { return $null }
  $newest = Get-ChildItem -Path $full -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notmatch $excludePattern } |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
  if ($newest) { return $newest.LastWriteTime }
  return $null
}

$lastPublish = $null
if (Test-Path $statePath) {
  try {
    $state = Get-Content $statePath -Raw | ConvertFrom-Json
    if ($state.lastPublish) { $lastPublish = [datetime]::Parse($state.lastPublish) }
  } catch { $lastPublish = $null }
}

$changed = @{}
foreach ($key in $areas.Keys) {
  $t = Get-NewestWriteTime $areas[$key]
  if ($t -and (-not $lastPublish -or $t -gt $lastPublish)) {
    $changed[$key] = $t
  }
}

Write-Step '本次改动（对比上次发布）'
if ($changed.Count -eq 0) {
  Write-Note '未检测到代码或数据变更（仅重启服务）'
} else {
  foreach ($key in $changed.Keys) {
    Write-Note ("{0,-10} {1}" -f $key, $changed[$key].ToString('MM-dd HH:mm:ss'))
  }
}

# ---------- 2. 编译 ----------
if ($SkipBuild) {
  Write-Step '编译'
  Write-Note '已跳过（-SkipBuild）'
} else {
  Write-Step '编译后端（nest build）'
  Push-Location (Join-Path $root 'server')
  try {
    # npm/vite 会把警告写到 stderr，EAP=Stop 下会被当成终止错误，这里临时放宽
    $ErrorActionPreference = 'Continue'
    & npm run build 2>&1 | Out-Host
    $buildCode = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($buildCode -ne 0) { Write-Bad '后端编译失败，已中止；正在跑的服务未被改动'; exit 1 }
    Write-Ok '后端编译通过'
  } finally { Pop-Location }

  Write-Step '编译前端（vue-tsc + vite build）'
  Push-Location (Join-Path $root 'web')
  try {
    $ErrorActionPreference = 'Continue'
    & npm run build 2>&1 | Out-Host
    $buildCode = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($buildCode -ne 0) { Write-Bad '前端编译失败，已中止；正在跑的服务未被改动'; exit 1 }
    Write-Ok '前端编译通过'
  } finally { Pop-Location }
}

# ---------- 3. 重启服务 ----------
function Get-ListenerPid($port) {
  $conn = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue |
    Select-Object -First 1
  if ($conn) { return $conn.OwningProcess }
  return 0
}

function Stop-PortService($port) {
  $procId = Get-ListenerPid $port
  if (-not $procId) { return }
  $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
  if (-not $proc) { return }
  $parentId = $null
  try {
    $parentId = (Get-CimInstance Win32_Process -Filter "ProcessId = $procId").ParentProcessId
  } catch { $parentId = $null }
  Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
  # npm/cmd 包裹层会重新拉起子进程，父进程是它们时一并结束
  if ($parentId) {
    $parent = Get-Process -Id $parentId -ErrorAction SilentlyContinue
    if ($parent -and ($parent.ProcessName -in @('node', 'cmd', 'powershell', 'pwsh'))) {
      $parentCmd = ''
      try { $parentCmd = (Get-CimInstance Win32_Process -Filter "ProcessId = $parentId").CommandLine } catch { }
      if ($parentCmd -match 'npm|vite|nest|start-dev|publish') {
        Stop-Process -Id $parentId -Force -ErrorAction SilentlyContinue
      }
    }
  }
  Write-Note ("已停止 {0} 端口上的进程 {1}" -f $port, $procId)
}

function Wait-Health($port, $path, $seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    try {
      $resp = Invoke-WebRequest -Uri ("http://127.0.0.1:{0}{1}" -f $port, $path) -UseBasicParsing -TimeoutSec 3
      if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 500) { return $true }
    } catch { }
    Start-Sleep -Milliseconds 800
  }
  return $false
}

# ---------- 3. 可选：先起公网隧道，再重启后端 ----------
# 顺序很重要：临时隧道每次启动都会换域名，后端只在进程启动时读 .env，
# 必须先更新 .env 再重启，否则后端仍拿着旧域名，妙手抓图会失败。
if ($WithTunnel) {
  Write-Step '启动图片公网隧道'
  $tunnelScript = Join-Path $root 'start-image-tunnel.ps1'
  # 复用判据：隧道进程在 + .env 里的地址当前返回 200。满足就直接用，避免每次重启都换域名。
  $existingUrl = ''
  if (Test-Path $envPath) {
    $hit = Select-String -Path $envPath -Pattern '^UPLOAD_PUBLIC_BASE_URL=' | Select-Object -First 1
    if ($hit) { $existingUrl = ($hit.Line -split '=', 2)[1].Trim() }
  }
  $reuse = $false
  if ($existingUrl -and (Get-Process cloudflared -ErrorAction SilentlyContinue)) {
    $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
    if (-not (Test-Path $curl)) { $curl = 'curl.exe' }
    $code = & $curl --noproxy '*' -s -o NUL -m 8 -w '%{http_code}' ($existingUrl + '/docs') 2>$null
    if ("$code".Trim() -eq '200') {
      $reuse = $true
      Write-Note ("复用在线隧道：{0}" -f $existingUrl)
    }
  }
  if (-not $reuse) {
    if (Test-Path $tunnelScript) {
      & powershell -NoProfile -ExecutionPolicy Bypass -File $tunnelScript
      if ($LASTEXITCODE -ne 0) {
        Write-Warn2 '隧道启动失败：后端将继续使用 .env 里的旧地址，妙手写入图片可能失败'
      }
    } else {
      Write-Warn2 '未找到 start-image-tunnel.ps1，跳过隧道'
    }
  }
}

if ($SkipRestart) {
  Write-Step '重启服务'
  Write-Note '已跳过（-SkipRestart）'
} else {
  Write-Step '重启服务'
  Stop-PortService 4000
  Stop-PortService 5173
  Start-Sleep -Milliseconds 600

  # 开机自启场景下 MySQL 可能还没起：先等 3306，避免后端连库失败后直接退出
  $dbDeadline = (Get-Date).AddSeconds(60)
  $dbReady = (Get-NetTCPConnection -State Listen -LocalPort 3306 -ErrorAction SilentlyContinue) -ne $null
  while (-not $dbReady -and (Get-Date) -lt $dbDeadline) {
    Start-Sleep -Milliseconds 1500
    $dbReady = (Get-NetTCPConnection -State Listen -LocalPort 3306 -ErrorAction SilentlyContinue) -ne $null
  }
  if ($dbReady) { Write-Note 'MySQL 3306 已就绪' } else { Write-Warn2 'MySQL 3306 未就绪，后端可能启动失败；计划任务会自动重试' }

  $serverArgs = @{
    FilePath               = $NodePath
    ArgumentList           = 'dist/main.js'
    WorkingDirectory       = (Join-Path $root 'server')
    RedirectStandardOutput = (Join-Path $logDir 'server.out.log')
    RedirectStandardError  = (Join-Path $logDir 'server.err.log')
    WindowStyle            = 'Hidden'
  }
  $serverProc = Start-Process @serverArgs -PassThru
  Write-Note ("后端已启动，PID {0}" -f $serverProc.Id)

  $webArgs = @{
    FilePath               = $NodePath
    ArgumentList           = @('node_modules/vite/bin/vite.js', 'preview', '--host', '0.0.0.0', '--port', '5173')
    WorkingDirectory       = (Join-Path $root 'web')
    RedirectStandardOutput = (Join-Path $logDir 'web.out.log')
    RedirectStandardError  = (Join-Path $logDir 'web.err.log')
    WindowStyle            = 'Hidden'
  }
  $webProc = Start-Process @webArgs -PassThru
  Write-Note ("前端已启动，PID {0}" -f $webProc.Id)

  Write-Note '等待服务就绪（后端迁移 + 启动约 20-40 秒）...'
  $apiOk = Wait-Health 4000 '/docs' 90
  $webOk = Wait-Health 5173 '/' 60
  if ($apiOk) { Write-Ok '后端 /docs 可访问' } else { Write-Bad '后端未就绪，看日志 .tmp\logs\server.err.log' }
  if ($webOk) { Write-Ok '前端首页可访问' } else { Write-Bad '前端未就绪，看日志 .tmp\logs\web.err.log' }
  # 健康检查失败时返回非零：开机自启任务据此判定失败并自动重试
  if (-not ($apiOk -and $webOk)) { $script:healthFailed = $true }
}

# ---------- 4. 通知清单 ----------
Write-Step '需要通知同事的动作'
$notified = $false

if ($changed.Contains('web')) {
  $notified = $true
  Write-Warn2 '[前端] 已改：每位同事按 Ctrl+Shift+R 强制刷新，否则会继续用缓存的旧页面'
}
if ($changed.Contains('server')) {
  $notified = $true
  Write-Note '[后端] 已改：同事无需操作（服务已重启，刷新页面即可）'
}
if ($changed.Contains('extension')) {
  $notified = $true
  Write-Warn2 '[采集插件] 已改：需要把新的 zip 发给每位同事，对方重新下载、解压替换、在扩展页点「重新加载」'
  Write-Note '           插件无 update_url，不会自动更新；建议同时把 manifest.json 的 version 加一'
}
if ($changed.Contains('deploy')) {
  $notified = $true
  Write-Warn2 '[部署配置] 已改：若已部署到服务器，需要重新构建镜像并 docker compose up -d --build'
}
if (-not $notified) {
  Write-Note '无需通知同事'
}

# 插件 zip 是否落后于源码
$extDir = Join-Path $root 'browser-extension\1688-collector'
$zip = Get-ChildItem -Path (Join-Path $root 'web\public\downloads') -Filter '*.zip' -ErrorAction SilentlyContinue |
  Select-Object -First 1
if ($zip) {
  $extNewest = Get-ChildItem -Path $extDir -Recurse -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($extNewest -and $extNewest.LastWriteTime -gt $zip.LastWriteTime) {
    Write-Warn2 ('插件源码比发布的 zip 新，需要重新打包：{0}' -f $zip.FullName)
  }
} else {
  Write-Warn2 'web\public\downloads 下没找到插件 zip，同事无法从页面下载插件'
}

# 公网图片地址（写妙手依赖）
if (Test-Path $envPath) {
  $line = Select-String -Path $envPath -Pattern '^UPLOAD_PUBLIC_BASE_URL=' | Select-Object -First 1
  if ($line) {
    $publicUrl = ($line.Line -split '=', 2)[1].Trim()
    if ($publicUrl -match 'trycloudflare\.com') {
      Write-Warn2 '公网图片地址是临时隧道域名：隧道一重启地址就变，写妙手会抓不到图'
      Write-Note '           开工前先跑 start-image-tunnel.ps1，再执行本脚本重启后端'
    } elseif ($publicUrl) {
      Write-Note ('公网图片地址：{0}' -f $publicUrl)
    } else {
      Write-Warn2 'UPLOAD_PUBLIC_BASE_URL 为空：生成图无法写入妙手'
    }
  }
}

# ---------- 5. 访问地址与状态 ----------
Write-Step '同事访问地址'
$lanIp = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -notmatch '^127\.' -and $_.IPAddress -notmatch '^169\.254\.' -and $_.PrefixOrigin -ne 'WellKnown' } |
  # 优先实体网卡；同一网卡上优先手工固定的地址（DHCP 可能变，固定地址不会）
  Sort-Object -Property @{ Expression = { if ($_.InterfaceAlias -match '以太网|Ethernet|WLAN|Wi-Fi') { 0 } else { 1 } } },
                        @{ Expression = { if ($_.PrefixOrigin -eq 'Manual') { 0 } else { 1 } } } |
  Select-Object -First 1).IPAddress
if ($lanIp) {
  Write-Ok ('http://{0}:5173' -f $lanIp)
  Write-Note ('插件接口地址填：http://{0}:4000' -f $lanIp)
} else {
  Write-Warn2 '未识别到内网 IP，请手动确认'
}

$stateJson = @{
  lastPublish = (Get-Date).ToString('o')
  lanIp       = $lanIp
  changed     = @($changed.Keys)
} | ConvertTo-Json
# 不带 BOM：某些 JSON 解析器会把 BOM 当成非法首字符
[System.IO.File]::WriteAllText($statePath, $stateJson, (New-Object System.Text.UTF8Encoding($false)))

Write-Host ''
Write-Host '完成。日志目录：.tmp\logs' -ForegroundColor Green
if ($healthFailed) { exit 1 }
exit 0
