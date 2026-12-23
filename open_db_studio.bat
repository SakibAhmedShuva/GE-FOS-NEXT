@echo off
setlocal EnableExtensions

cd /d "%~dp0"
set "THIS_BAT=%~f0"

powershell -NoProfile -ExecutionPolicy Bypass -Command "$raw=Get-Content -Raw -LiteralPath $env:THIS_BAT; $parts=[regex]::Split($raw,'(?m)^:POWERSHELL\r?$',2); if($parts.Count -lt 2){throw 'BAT is missing :POWERSHELL block'}; & ([scriptblock]::Create($parts[1]))"

set "ERR=%ERRORLEVEL%"
echo.
if not "%ERR%"=="0" (
    echo [ERROR] AMOGE DB Studio exited with code %ERR%.
    pause
)
exit /b %ERR%

:POWERSHELL
$ErrorActionPreference = "Stop"

$appDir = Split-Path -Parent $env:THIS_BAT
Set-Location -LiteralPath $appDir
$studioPort = 4983
$studioUrl = "https://local.drizzle.studio"
$host.UI.RawUI.WindowTitle = "AMOGE DB Studio (Drizzle Studio)"

Write-Host ""
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  AMOGE Commercial Ops - Database Studio (Drizzle Studio)" -ForegroundColor Cyan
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
            if (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'"))) {
                $v = $v.Substring(1, $v.Length - 2)
            }
            if (-not [Environment]::GetEnvironmentVariable($k, 'Process')) {
                [Environment]::SetEnvironmentVariable($k, $v, 'Process')
            }
        }
    }
}

# 1. Load .env so DATABASE_URL is available to drizzle-kit
$envFile = Join-Path $appDir ".env"
Load-DotEnv $envFile

# 2. Verify drizzle-kit is installed
$drizzleCmd = Join-Path $appDir "node_modules\.bin\drizzle-kit.cmd"
if (-not (Test-Path -LiteralPath $drizzleCmd -PathType Leaf)) {
    Write-Host "[ERROR] drizzle-kit not found in node_modules. Run start_dev.bat or npm install first." -ForegroundColor Red
    exit 1
}

# 3. Parse DB host/port from DATABASE_URL (default 127.0.0.1:5432)
$dbUrl = [Environment]::GetEnvironmentVariable('DATABASE_URL', 'Process')
$dbHost = "127.0.0.1"
$dbPort = 5432
if ($dbUrl -match '://[^@]+@([^:/?#]+)(?::(\d+))?') {
    $parsedHost = $Matches[1]
    if ($parsedHost -ne 'localhost') { $dbHost = $parsedHost }
    if ($Matches[2]) { $dbPort = [int]$Matches[2] }
}

# 4. Start Postgres via Docker ONLY if not already listening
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

    Write-Host "[SETUP] Starting PostgreSQL 16 container..." -ForegroundColor Yellow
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

# 5. Free port 4983 if occupied by a stale Drizzle Studio instance
$listening = netstat -ano | Select-String -Pattern ":$studioPort\s+.*LISTENING\s+(\d+)\s*$"
foreach ($m in $listening) {
    $pidToKill = [int]$m.Matches[0].Groups[1].Value
    if ($pidToKill -gt 0) {
        Write-Host "Freeing port $studioPort (stopping stale PID $pidToKill)..." -ForegroundColor DarkGray
        Stop-Process -Id $pidToKill -Force -ErrorAction SilentlyContinue
        Start-Sleep -Milliseconds 400
    }
}

# 6. Start Drizzle Studio and open in default browser once listening
$studioProc = $null
try {
    Write-Host "Starting Drizzle Studio on port $studioPort ..." -ForegroundColor Cyan
    $studioProc = Start-Process -FilePath "cmd.exe" `
        -ArgumentList @("/c", "`"$drizzleCmd`"", "studio", "--port", "$studioPort") `
        -WorkingDirectory $appDir -NoNewWindow -PassThru

    $ready = $false
    $deadline = (Get-Date).AddSeconds(30)
    while (-not $ready -and -not $studioProc.HasExited -and (Get-Date) -lt $deadline) {
        if (Test-TcpPort -TargetHost "127.0.0.1" -TargetPort $studioPort -TimeoutMs 400) {
            $ready = $true
            break
        }
        Start-Sleep -Milliseconds 400
    }

    if ($studioProc.HasExited) {
        Write-Host "[ERROR] Drizzle Studio exited unexpectedly (code $($studioProc.ExitCode))." -ForegroundColor Red
        exit 1
    }

    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Green
    Write-Host "  READY - AMOGE Database Studio" -ForegroundColor Green
    Write-Host "  URL : $studioUrl" -ForegroundColor Cyan
    Write-Host "  Press [Ctrl+C] to stop Drizzle Studio." -ForegroundColor Yellow
    Write-Host "============================================================" -ForegroundColor DarkGray
    Write-Host ""

    if ($ready) {
        Start-Process $studioUrl
    }

    $studioProc.WaitForExit()
} finally {
    if ($studioProc -and -not $studioProc.HasExited) {
        Stop-Process -Id $studioProc.Id -Force -ErrorAction SilentlyContinue
    }
}
