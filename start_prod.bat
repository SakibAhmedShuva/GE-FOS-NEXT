@echo off
setlocal EnableExtensions

cd /d "%~dp0"
set "THIS_BAT=%~f0"
set "START_ARGS=%*"

powershell -NoProfile -ExecutionPolicy Bypass -Command "$raw=Get-Content -Raw -LiteralPath $env:THIS_BAT; $parts=[regex]::Split($raw,'(?m)^:POWERSHELL\r?$',2); if($parts.Count -lt 2){throw 'BAT is missing :POWERSHELL block'}; & ([scriptblock]::Create($parts[1]))"

set "ERR=%ERRORLEVEL%"
echo.
if not "%ERR%"=="0" (
    echo [ERROR] AMOGE Production Server exited with code %ERR%.
    pause
)
exit /b %ERR%

:POWERSHELL
$ErrorActionPreference = "Stop"

$appDir = Split-Path -Parent $env:THIS_BAT
Set-Location -LiteralPath $appDir
$port = 3000
$bindHost = "0.0.0.0"
$forceRebuild = ($env:START_ARGS -match '(?i)(^|\s)--rebuild(\s|$)')
$host.UI.RawUI.WindowTitle = "AMOGE Commercial Ops - PROD (0.0.0.0:$port)"

Write-Host ""
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  AMOGE Commercial Ops - PRODUCTION Server" -ForegroundColor Cyan
Write-Host "  Bind Address : http://${bindHost}:$port" -ForegroundColor White
Write-Host "  Tip          : Pass --rebuild to force a fresh next build" -ForegroundColor DarkGray
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""

function Test-TcpPort([string]$TargetHost, [int]$TargetPort, [int]$TimeoutMs = 600) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $ar = $client.BeginConnect($TargetHost, $TargetPort, $null, $null)
        if ($ar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)) {
            $client.EndConnect($ar)
            return $true
        }
        return $false
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Load-DotEnv([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return }
    foreach ($line in [IO.File]::ReadAllLines($Path)) {
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
            $k = $Matches[1]
            $v = $Matches[2].Trim()
            if (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'"))) { $v = $v.Substring(1, $v.Length - 2) }
            if (-not [Environment]::GetEnvironmentVariable($k, 'Process')) {
                [Environment]::SetEnvironmentVariable($k, $v, 'Process')
            }
        }
    }
}

function Get-LanIp {
    try {
        $ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
            Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.InterfaceAlias -notmatch 'Loopback|vEthernet|WSL|Docker' } |
            Select-Object -First 1 -ExpandProperty IPAddress
        if ($ip) { return $ip }
    } catch {}
    try {
        $line = ipconfig | Select-String -Pattern 'IPv4 Address.*:\s*(\d+\.\d+\.\d+\.\d+)' | Select-Object -First 1
        if ($line) { return $line.Matches[0].Groups[1].Value }
    } catch {}
    return $null
}

# 1. Node.js & npm check
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$npmCmd = Get-Command npm -ErrorAction SilentlyContinue
if (-not $nodeCmd -or -not $npmCmd) {
    Write-Host "[ERROR] Node.js / npm not found in PATH. Install Node.js 20+ from https://nodejs.org/" -ForegroundColor Red
    exit 1
}

# 2. Ensure .env exists (only create on fresh setup)
$envFile = Join-Path $appDir ".env"
$envExample = Join-Path $appDir ".env.example"
if (-not (Test-Path -LiteralPath $envFile -PathType Leaf)) {
    if (-not (Test-Path -LiteralPath $envExample -PathType Leaf)) {
        Write-Host "[ERROR] Missing both .env and .env.example." -ForegroundColor Red
        exit 1
    }
    $content = [IO.File]::ReadAllText($envExample)
    $bytes = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $secret = -join ($bytes | ForEach-Object { $_.ToString("x2") })
    $content = $content -replace 'SESSION_SECRET=.*', "SESSION_SECRET=$secret"
    [IO.File]::WriteAllText($envFile, $content, [Text.Encoding]::UTF8)
    Write-Host "[SETUP] Created .env from .env.example with a fresh random SESSION_SECRET." -ForegroundColor Yellow
}
Load-DotEnv $envFile

# 3. Ensure dependencies exist (skip npm install when already installed)
$nextBin = Join-Path $appDir "node_modules\next\dist\bin\next"
if (-not (Test-Path -LiteralPath $nextBin -PathType Leaf)) {
    Write-Host "[SETUP] Installing npm dependencies (first run)..." -ForegroundColor Yellow
    & $npmCmd.Source install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] npm install failed." -ForegroundColor Red
        exit 1
    }
}

# 4. Ensure Playwright Chromium exists (skip if already installed)
$pwDir = Join-Path $env:LOCALAPPDATA "ms-playwright"
$hasChromium = (Test-Path -LiteralPath $pwDir) -and (Get-ChildItem -LiteralPath $pwDir -Directory -Filter "chromium*" -ErrorAction SilentlyContinue | Measure-Object).Count -gt 0
if (-not $hasChromium) {
    Write-Host "[SETUP] Installing Playwright Chromium for PDF export (one-time)..." -ForegroundColor Yellow
    $prevEap = $ErrorActionPreference; $ErrorActionPreference = "Continue"
    & npx playwright install chromium
    $ErrorActionPreference = $prevEap
}

# 5. Parse DB host/port from DATABASE_URL (default localhost:5432)
$dbUrl = [Environment]::GetEnvironmentVariable('DATABASE_URL', 'Process')
$dbHost = "127.0.0.1"
$dbPort = 5432
if ($dbUrl -match '://[^@]+@([^:/?#]+)(?::(\d+))?') {
    $parsedHost = $Matches[1]
    if ($parsedHost -ne 'localhost') { $dbHost = $parsedHost }
    if ($Matches[2]) { $dbPort = [int]$Matches[2] }
}

# Start Postgres via Docker ONLY if not already listening
if (-not (Test-TcpPort -TargetHost $dbHost -TargetPort $dbPort)) {
    $dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
    if (-not $dockerCmd) {
        Write-Host "[ERROR] PostgreSQL is not reachable at ${dbHost}:$dbPort and Docker is not installed." -ForegroundColor Red
        exit 1
    }

    $prevEap = $ErrorActionPreference; $ErrorActionPreference = "Continue"
    & $dockerCmd.Source info 2>$null | Out-Null
    $dockerReady = ($LASTEXITCODE -eq 0)
    $ErrorActionPreference = $prevEap

    if (-not $dockerReady) {
        $ddExe = "C:\Program Files\Docker\Docker\Docker Desktop.exe"
        if (Test-Path -LiteralPath $ddExe -PathType Leaf) {
            Write-Host "[SETUP] Starting Docker Desktop..." -ForegroundColor Yellow
            Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = "`"$ddExe`"" } | Out-Null
            $deadline = (Get-Date).AddSeconds(90)
            while ((Get-Date) -lt $deadline) {
                Start-Sleep -Seconds 3
                $prevEap = $ErrorActionPreference; $ErrorActionPreference = "Continue"
                & $dockerCmd.Source info 2>$null | Out-Null
                $ok = ($LASTEXITCODE -eq 0)
                $ErrorActionPreference = $prevEap
                if ($ok) { $dockerReady = $true; break }
            }
        }
        if (-not $dockerReady) {
            Write-Host "[ERROR] Docker Desktop is not running. Start Docker Desktop and re-run." -ForegroundColor Red
            exit 1
        }
    }

    Write-Host "[SETUP] Starting PostgreSQL 16 (pgvector) container..." -ForegroundColor Yellow
    & $dockerCmd.Source compose up -d postgres
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] Failed to start postgres container." -ForegroundColor Red
        exit 1
    }

    $pgReady = $false
    $pgDeadline = (Get-Date).AddSeconds(60)
    while ((Get-Date) -lt $pgDeadline) {
        if (Test-TcpPort -TargetHost $dbHost -TargetPort $dbPort) {
            $prevEap = $ErrorActionPreference; $ErrorActionPreference = "Continue"
            & $dockerCmd.Source compose exec -T postgres pg_isready -U amoge -d amoge_ops 2>$null | Out-Null
            $ok = ($LASTEXITCODE -eq 0)
            $ErrorActionPreference = $prevEap
            if ($ok) { $pgReady = $true; break }
        }
        Start-Sleep -Seconds 2
    }
    if (-not $pgReady) {
        Write-Host "[ERROR] PostgreSQL did not become ready in time." -ForegroundColor Red
        exit 1
    }
}

# 6. Check if DB schema & seed already exist — skip db:push & db:seed if ready!
$dbCheckScript = "const {Client}=require('pg');(async()=>{const c=new Client({connectionString:process.env.DATABASE_URL});await c.connect();const r=await c.query(`"SELECT to_regclass('public.users') AS tbl, CASE WHEN to_regclass('public.users') IS NULL THEN 0 ELSE (SELECT count(*)::int FROM users) END AS cnt`");await c.end();console.log(r.rows[0].tbl?'OK':'NO_TBL',r.rows[0].cnt)})().catch(()=>process.exit(2));"
$prevEap = $ErrorActionPreference; $ErrorActionPreference = "Continue"
$dbState = (& $nodeCmd.Source -e $dbCheckScript 2>$null)
$dbCheckExit = $LASTEXITCODE
$ErrorActionPreference = $prevEap

$needsInit = ($dbCheckExit -ne 0) -or (-not $dbState) -or ($dbState -notmatch '^OK\s+[1-9]')
if ($needsInit) {
    $dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
    if ($dockerCmd) {
        $prevEap = $ErrorActionPreference; $ErrorActionPreference = "Continue"
        & $dockerCmd.Source compose exec -T postgres psql -U amoge -d amoge_ops -c "CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS pgcrypto;" 2>$null | Out-Null
        $ErrorActionPreference = $prevEap
    }
    Write-Host "[SETUP] Fresh database detected. Pushing Drizzle schema..." -ForegroundColor Yellow
    & npx drizzle-kit push --force
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] Schema push failed." -ForegroundColor Red
        exit 1
    }
    Write-Host "[SETUP] Seeding default AMOGE profile, signatories, T&C, catalog, and admin..." -ForegroundColor Yellow
    & $npmCmd.Source run db:seed
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] Seed failed." -ForegroundColor Red
        exit 1
    }
}

# 7. Production build ONLY if .next\BUILD_ID is missing or --rebuild passed
$env:NODE_ENV = "production"
$env:PORT = "$port"
$env:HOSTNAME = $bindHost
$buildIdFile = Join-Path $appDir ".next\BUILD_ID"
if ($forceRebuild -or -not (Test-Path -LiteralPath $buildIdFile -PathType Leaf)) {
    Write-Host "[BUILD] Building Next.js production bundle..." -ForegroundColor Yellow
    & $nodeCmd.Source $nextBin build
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] Production build failed." -ForegroundColor Red
        exit 1
    }
}

# 8. Free port 3000 if occupied by a stale process
$listening = netstat -ano | Select-String -Pattern ":$port\s+.*LISTENING\s+(\d+)\s*$"
foreach ($m in $listening) {
    $pidToKill = [int]$m.Matches[0].Groups[1].Value
    if ($pidToKill -gt 0) {
        Write-Host "Freeing port $port (stopping stale PID $pidToKill)..." -ForegroundColor DarkGray
        Stop-Process -Id $pidToKill -Force -ErrorAction SilentlyContinue
        Start-Sleep -Milliseconds 500
    }
}

# 9. Start Next.js production server bound to 0.0.0.0:3000
$lanIp = Get-LanIp
$nextProc = $null
try {
    Write-Host ""
    Write-Host "Starting Next.js PRODUCTION server on ${bindHost}:$port ..." -ForegroundColor Cyan
    $nextProc = Start-Process -FilePath $nodeCmd.Source `
        -ArgumentList @("`"$nextBin`"", "start", "-H", $bindHost, "-p", "$port") `
        -WorkingDirectory $appDir -NoNewWindow -PassThru

    $ready = $false
    $readyDeadline = (Get-Date).AddSeconds(45)
    while (-not $ready -and -not $nextProc.HasExited -and (Get-Date) -lt $readyDeadline) {
        try {
            $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$port/login" -Method Get -TimeoutSec 5 -UseBasicParsing -ErrorAction Stop
            if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 500) {
                $ready = $true
                break
            }
        } catch {
            Start-Sleep -Milliseconds 500
        }
    }

    if ($nextProc.HasExited) {
        Write-Host "[ERROR] Next.js production server exited unexpectedly (code $($nextProc.ExitCode))." -ForegroundColor Red
        exit 1
    }

    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Green
    Write-Host "  READY - AMOGE Commercial Ops (PRODUCTION MODE)" -ForegroundColor Green
    Write-Host "============================================================" -ForegroundColor Green
    Write-Host "  Local URL   : http://localhost:$port" -ForegroundColor Cyan
    if ($lanIp) {
        Write-Host "  Network URL : http://${lanIp}:$port" -ForegroundColor Cyan
    }
    Write-Host "  Bound To    : ${bindHost}:$port" -ForegroundColor DarkGray
    Write-Host "  Press [Ctrl+C] to stop the server." -ForegroundColor Yellow
    Write-Host "============================================================" -ForegroundColor DarkGray
    Write-Host ""

    if ($ready) {
        Start-Process "http://localhost:$port"
    }

    $nextProc.WaitForExit()
} finally {
    if ($nextProc -and -not $nextProc.HasExited) {
        Stop-Process -Id $nextProc.Id -Force -ErrorAction SilentlyContinue
    }
}
