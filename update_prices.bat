@echo off
setlocal EnableExtensions

cd /d "%~dp0"
set "THIS_BAT=%~f0"

powershell -NoProfile -ExecutionPolicy Bypass -Command "$raw=Get-Content -Raw -LiteralPath $env:THIS_BAT; $parts=[regex]::Split($raw,'(?m)^:POWERSHELL\r?$',2); if($parts.Count -lt 2){throw 'BAT is missing :POWERSHELL block'}; & ([scriptblock]::Create($parts[1]))"

set "ERR=%ERRORLEVEL%"
echo.
if not "%ERR%"=="0" (
    echo [ERROR] AMOGE Price Updater exited with code %ERR%.
)
pause
exit /b %ERR%

:POWERSHELL
$ErrorActionPreference = "Stop"

$appDir = Split-Path -Parent $env:THIS_BAT
Set-Location -LiteralPath $appDir
$excelFile = Join-Path $appDir "price-lists\AMOGE_Master_Price_List.xlsx"
$host.UI.RawUI.WindowTitle = "AMOGE Master Price List -> DB Sync"

function Test-TcpPort([string]$TargetHost, [int]$TargetPort, [int]$TimeoutMs = 600) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $ar = $client.BeginConnect($TargetHost, $TargetPort, $null, $null)
        if ($ar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)) {
            $client.EndConnect($ar)
            return $true
        }
        return $false
    } catch { return $false } finally { $client.Close() }
}

function Load-DotEnv([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return }
    foreach ($line in [IO.File]::ReadAllLines($Path)) {
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
            $k = $Matches[1]; $v = $Matches[2].Trim()
            if (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'"))) {
                $v = $v.Substring(1, $v.Length - 2)
            }
            if (-not [Environment]::GetEnvironmentVariable($k, 'Process')) {
                [Environment]::SetEnvironmentVariable($k, $v, 'Process')
            }
        }
    }
}

Load-DotEnv (Join-Path $appDir ".env")

if (-not (Test-Path -LiteralPath $excelFile -PathType Leaf)) {
    Write-Host "[ERROR] Master Excel not found: $excelFile" -ForegroundColor Red
    exit 1
}

# Ensure PostgreSQL is running (auto-start Docker Postgres if needed)
$dbUrl = [Environment]::GetEnvironmentVariable('DATABASE_URL', 'Process')
$dbHost = "127.0.0.1"; $dbPort = 5432
if ($dbUrl -match '://[^@]+@([^:/?#]+)(?::(\d+))?') {
    if ($Matches[1] -ne 'localhost') { $dbHost = $Matches[1] }
    if ($Matches[2]) { $dbPort = [int]$Matches[2] }
}

if (-not (Test-TcpPort -TargetHost $dbHost -TargetPort $dbPort)) {
    $dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
    if ($dockerCmd) {
        Write-Host "[SETUP] Starting PostgreSQL container via Docker..." -ForegroundColor Yellow
        & $dockerCmd.Source compose up -d postgres | Out-Null
        $deadline = (Get-Date).AddSeconds(30)
        while ((Get-Date) -lt $deadline -and -not (Test-TcpPort -TargetHost $dbHost -TargetPort $dbPort)) {
            Start-Sleep -Seconds 2
        }
    }
    if (-not (Test-TcpPort -TargetHost $dbHost -TargetPort $dbPort)) {
        Write-Host "[ERROR] PostgreSQL is not reachable at ${dbHost}:$dbPort." -ForegroundColor Red
        exit 1
    }
}

while ($true) {
    Clear-Host
    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host "  AMOGE Commercial Ops - Master Price List Database Sync" -ForegroundColor Cyan
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host "  Excel: $excelFile" -ForegroundColor DarkGray
    Write-Host ""
    Write-Host "  [1] Update New Items Only" -ForegroundColor Green
    Write-Host "      Adds new SKUs from Excel; keeps existing DB prices intact." -ForegroundColor DarkGray
    Write-Host ""
    Write-Host "  [2] Full Override (Sync ALL Prices)" -ForegroundColor Yellow
    Write-Host "      Updates ALL prices & red-tags from Excel; deactivates removed SKUs." -ForegroundColor DarkGray
    Write-Host ""
    Write-Host "  [3] Open Master Price List Excel" -ForegroundColor White
    Write-Host "  [0] Exit" -ForegroundColor DarkGray
    Write-Host ""
    $choice = Read-Host "Select option [0-3]"

    switch ($choice.Trim()) {
        '1' {
            Write-Host ""
            & npx.cmd tsx scripts/sync-prices.ts --mode=new
            Write-Host ""
            Read-Host "Press Enter to return to menu"
        }
        '2' {
            Write-Host ""
            Write-Host "WARNING: This will overwrite ALL existing catalog prices in PostgreSQL" -ForegroundColor Yellow
            Write-Host "with values from AMOGE_Master_Price_List.xlsx and deactivate removed SKUs." -ForegroundColor Yellow
            $confirm = Read-Host "Type YES to confirm Full Override"
            if ($confirm -ceq 'YES') {
                Write-Host ""
                & npx.cmd tsx scripts/sync-prices.ts --mode=override
            } else {
                Write-Host "Cancelled." -ForegroundColor DarkGray
            }
            Write-Host ""
            Read-Host "Press Enter to return to menu"
        }
        '3' {
            Start-Process -FilePath $excelFile
        }
        '0' {
            exit 0
        }
        default {
            Write-Host "Invalid option." -ForegroundColor Red
            Start-Sleep -Seconds 1
        }
    }
}
