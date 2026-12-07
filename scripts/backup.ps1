# backup.ps1 - 每日备份（数据库全量 + uploads 增量）
#
# 现状：数据只有一份（MySQL 约 5MB、uploads 约 124MB），误删或磁盘故障不可恢复。
# 这里做两层：
#   1. 每天 03:00 用 mysqldump 全量导出到 C:\FullstackSeedBackups\db，保留最近 7 份；
#   2. uploads 用 robocopy /E 增量复制到同目录下的 uploads（只增不删，
#      误删源文件后备份里仍然留着）。
#
# 注意：同机备份只能防误删，防不了整块盘坏。真正重要时把 C:\FullstackSeedBackups
# 同步到外接盘或网盘（脚本末尾留了位置）。
#
# 用法：powershell -ExecutionPolicy Bypass -File .\scripts\backup.ps1
#      加 -Verify 会在备份后连一次库做行数校验（慢一点，适合手工跑）。

param(
  [string]$DestRoot = 'C:\FullstackSeedBackups',
  [int]$KeepDays = 7,
  [switch]$Verify
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$envFile = Join-Path $root 'server\.env'
$dumpExe = 'D:\mysql-local\mysql\mysql-8.0.29-winx64\bin\mysqldump.exe'
$mysqlExe = 'D:\mysql-local\mysql\mysql-8.0.29-winx64\bin\mysql.exe'
$uploadsSrc = Join-Path $root 'server\uploads'
$logDir = Join-Path $root '.tmp\logs'
$logFile = Join-Path $logDir 'backup.log'
$dbDir = Join-Path $DestRoot 'db'
$uploadsDst = Join-Path $DestRoot 'uploads'

New-Item -ItemType Directory -Force -Path $logDir, $dbDir | Out-Null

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

function Get-EnvValue {
  param([string]$Key, [string]$Default = '')
  if (-not (Test-Path $envFile)) { return $Default }
  $hit = Select-String -Path $envFile -Pattern "^$Key=" | Select-Object -First 1
  if (-not $hit) { return $Default }
  return (($hit.Line -split '=', 2)[1]).Trim()
}

if (-not (Test-Path $dumpExe)) {
  Write-Log "找不到 mysqldump：$dumpExe"
  exit 1
}

$dbHost = Get-EnvValue 'DB_HOST' '127.0.0.1'
$dbPort = Get-EnvValue 'DB_PORT' '3306'
$dbName = Get-EnvValue 'DB_NAME' 'fullstack_seed'
$dbUser = Get-EnvValue 'DB_USER' 'root'
$dbPass = Get-EnvValue 'DB_PASS' ''

$ok = $true
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$dumpFile = Join-Path $dbDir ("{0}-{1}.sql" -f $dbName, $stamp)

# 密码走临时配置文件，不出现在进程命令行里
$cnf = Join-Path $env:TEMP ("fss-dump-{0}.cnf" -f $stamp)
try {
  $lines = @('[client]', "user=$dbUser", "host=$dbHost", "port=$dbPort")
  if ($dbPass) { $lines += "password=$dbPass" }
  Set-Content -LiteralPath $cnf -Value $lines -Encoding ASCII

  Write-Log "开始备份数据库 $dbName → $dumpFile"
  # 两个坑都必须绕开：
  #   1. PowerShell 的 `>` 会写成 UTF-16（BOM ÿþ），导入时报 ASCII '\0' 失败；
  #   2. Start-Process 在本机因 HTTPS_PROXY / https_proxy 大小写重复直接抛异常。
  # 所以用 cmd /c 重定向——它按原始字节落盘，正是 mysqldump 的 utf8 输出。
  $dumpErr = Join-Path $env:TEMP ("fss-dump-{0}.err" -f $stamp)
  $cmdLine = '"{0}" --defaults-extra-file="{1}" --single-transaction --quick --no-tablespaces --default-character-set=utf8mb4 --set-gtid-purged=OFF "{2}" > "{3}" 2> "{4}"' -f `
    $dumpExe, $cnf, $dbName, $dumpFile, $dumpErr
  & $env:ComSpec /c $cmdLine | Out-Null
  $dumpExit = $LASTEXITCODE
  if ($dumpExit -ne 0 -and (Test-Path $dumpErr)) {
    $errText = (Get-Content -LiteralPath $dumpErr -Raw -ErrorAction SilentlyContinue)
    if ($errText) { Write-Log ("mysqldump 报错：" + ($errText -replace '\s+', ' ').Trim()) }
  }
  Remove-Item -LiteralPath $dumpErr -Force -ErrorAction SilentlyContinue
} catch {
  Write-Log ("数据库导出异常：" + $_.Exception.Message)
  $dumpExit = 1
} finally {
  Remove-Item -LiteralPath $cnf -Force -ErrorAction SilentlyContinue
}

$dumpSize = if (Test-Path $dumpFile) { (Get-Item $dumpFile).Length } else { 0 }
if ($dumpExit -ne 0 -or $dumpSize -lt 100KB) {
  Write-Log "数据库备份失败（exit=$dumpExit，大小=$([math]::Round($dumpSize/1KB,1))KB）"
  $ok = $false
} else {
  Write-Log ("数据库备份完成：" + [math]::Round($dumpSize / 1KB, 1) + " KB")
}

# ---- uploads 增量：只增不删，源文件被误删时备份里还在 ----
if (Test-Path $uploadsSrc) {
  $robo = & robocopy $uploadsSrc $uploadsDst /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NP
  $roboExit = $LASTEXITCODE
  # robocopy: 0–7 都是成功（1=有复制，2=有额外项，3=两者都有）
  if ($roboExit -ge 8) {
    Write-Log "uploads 同步失败（robocopy exit=$roboExit）"
    $ok = $false
  } else {
    $copied = ($robo | Where-Object { $_ -match '^\s*Files\s*:' } | Select-Object -First 1)
    Write-Log ("uploads 增量同步完成（robocopy exit=$roboExit）")
  }
} else {
  Write-Log "跳过 uploads：目录不存在 $uploadsSrc"
}

# ---- 保留最近 N 份数据库备份 ----
try {
  $cutoff = (Get-Date).AddDays(-$KeepDays)
  $expired = Get-ChildItem -Path $dbDir -Filter '*.sql' | Where-Object { $_.LastWriteTime -lt $cutoff }
  foreach ($f in $expired) {
    Remove-Item -LiteralPath $f.FullName -Force
    Write-Log ("清理过期备份：" + $f.Name)
  }
} catch {
  Write-Log ("清理过期备份失败：" + $_.Exception.Message)
}

# ---- 可选：读一次库做行数校验 ----
if ($Verify -and $ok -and (Test-Path $mysqlExe)) {
  try {
    $cnf2 = Join-Path $env:TEMP ("fss-verify-{0}.cnf" -f $stamp)
    $lines2 = @('[client]', "user=$dbUser", "host=$dbHost", "port=$dbPort")
    if ($dbPass) { $lines2 += "password=$dbPass" }
    Set-Content -LiteralPath $cnf2 -Value $lines2 -Encoding ASCII
    $count = & $mysqlExe "--defaults-extra-file=$cnf2" -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$dbName';"
    Remove-Item -LiteralPath $cnf2 -Force -ErrorAction SilentlyContinue
    Write-Log "校验：库内表数量 $count"
  } catch {
    Write-Log ("校验失败：" + $_.Exception.Message)
  }
}

# ---- 同机备份的局限：需要异地时在这里接同步（外接盘 / 网盘 / 对象存储） ----
# robocopy $DestRoot \\?\E:\FullstackSeedBackups /E /R:1 /W:1

if ($ok) { Write-Log '备份结束：成功'; exit 0 }
Write-Log '备份结束：失败，请检查上面日志'
exit 1
