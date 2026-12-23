@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

set "SCRIPT_FILE=%~f0"
set "ERROR_LOG=%~dp0ge_fos_next_zip_error.log"
if exist "%ERROR_LOG%" attrib -h -r -s "%ERROR_LOG%" >nul 2>&1

echo Preparing GE-FOS-NEXT source ZIP...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$code = [IO.File]::ReadAllText($env:SCRIPT_FILE); $marker = ':POWERSHELL'; $idx = $code.LastIndexOf($marker); if ($idx -lt 0) { throw 'Embedded PowerShell section not found.' }; $ps = $code.Substring($idx + $marker.Length); & ([scriptblock]::Create($ps))" > "%ERROR_LOG%" 2>&1
set "EXITCODE=%ERRORLEVEL%"

if not "%EXITCODE%"=="0" (
    echo.
    echo ERROR: ZIP creation failed. Details:
    echo ----------------------------------------
    type "%ERROR_LOG%"
    echo ----------------------------------------
    attrib +h "%ERROR_LOG%" >nul 2>&1
    echo.
    pause
    exit /b %EXITCODE%
)

echo.
type "%ERROR_LOG%"
attrib +h "%ERROR_LOG%" >nul 2>&1
echo.
pause
exit /b 0

:POWERSHELL
$ErrorActionPreference = "Stop"

try {
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
} catch {
    throw "Failed to load .NET zip assemblies: $($_.Exception.Message)"
}

$root = (Get-Location).Path
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$zipName = "ge_fos_next_files_$timestamp.zip"
$zipPath = Join-Path $root $zipName
$trackerPath = Join-Path $root ".last_ge_fos_next_files_zip.txt"

function Test-MandatoryExcluded {
    param([string]$RelPath)
    $norm = $RelPath.Replace('\', '/')
    $lower = $norm.ToLowerInvariant()
    $leaf = [IO.Path]::GetFileName($lower)

    # Always exclude build/cache/runtime/git/secret directories
    if ($lower -match '(^|/)(node_modules|\.next|\.git|out|build|coverage|storage|uploads|authorization|legacy_data|__pycache__)(/|$)') { return $true }
    # Exclude root /assets/ (contains private letterhead.pdf & large Cover*.docx), but ALLOW public/assets/ logos
    if ($lower -match '^assets(/|$)') { return $true }
    # Exclude old archives, logs, tracker files, and OS junk
    if ($lower -match '(\.zip|\.rar|\.7z|\.tar\.gz)$') { return $true }
    if ($leaf -match '^\.last_.*_zip\.txt$|^.*_zip_error\.log$|^(thumbs\.db|\.ds_store)$') { return $true }
    # Exclude real env files (keep .env.example)
    if ($leaf -eq '.env') { return $true }
    if ($leaf -like '.env.*' -and $leaf -ne '.env.example') { return $true }
    # Exclude databases, office binary documents, keys, and certs
    if ($leaf -match '\.(db|sqlite|sqlite3|db-journal|sqlite-journal|pem|key|pfx|p12|crt|der|pdf|xlsx|xls|xlsm|csv|docx|doc|tsbuildinfo)$') { return $true }
    # Exclude known sensitive filenames
    if ($leaf -match '^(users\.csv|clients\.csv|credentials.*\.json|serviceaccount.*\.json)$') { return $true }
    return $false
}

function Load-GitIgnorePatterns {
    $giPath = Join-Path $root ".gitignore"
    $patterns = @()
    if (Test-Path -LiteralPath $giPath -PathType Leaf) {
        foreach ($rawLine in [IO.File]::ReadAllLines($giPath)) {
            $line = $rawLine.Trim()
            if (-not $line -or $line.StartsWith('#')) { continue }
            $patterns += $line
        }
    }
    return $patterns
}

function Test-IgnoredByPatterns {
    param([string]$RelPath, [string[]]$Patterns)
    $norm = $RelPath.Replace('\', '/')
    $leaf = [IO.Path]::GetFileName($norm)
    $ignored = $false

    foreach ($p in $Patterns) {
        $isNeg = $p.StartsWith('!')
        $pat = if ($isNeg) { $p.Substring(1) } else { $p }
        if (-not $pat) { continue }

        $anchored = $pat.StartsWith('/')
        $dirOnly = $pat.EndsWith('/')
        $pat = $pat.Trim('/')
        if (-not $pat) { continue }

        $regexBody = [regex]::Escape($pat).Replace('\*\*', '.*').Replace('\*', '[^/]*').Replace('\?', '[^/]')
        if ($anchored) {
            $rx = if ($dirOnly) { "^$regexBody(/|$)" } else { "^$regexBody(/|$)" }
            $matched = $norm -match $rx
        } elseif ($pat.Contains('/')) {
            $rx = "(^|/)$regexBody(/|$)"
            $matched = $norm -match $rx
        } else {
            $rx = "^$regexBody$"
            $matched = ($leaf -match $rx) -or ($norm -match "(^|/)$regexBody/")
        }

        if ($matched) { $ignored = (-not $isNeg) }
    }
    return $ignored
}

# Remove older tracked/matching zips before writing the new one
Get-ChildItem -LiteralPath $root -Filter "ge_fos_next_files_*.zip" -File -ErrorAction SilentlyContinue | ForEach-Object {
    try {
        attrib -h -r -s $_.FullName 2>$null | Out-Null
        Remove-Item -LiteralPath $_.FullName -Force -ErrorAction Stop
    } catch {}
}

$giPatterns = Load-GitIgnorePatterns
$candidates = [System.Collections.Generic.List[string]]::new()
$seen = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)

function Add-Candidate {
    param([string]$Rel)
    $norm = $Rel.Replace('\', '/').TrimStart('/')
    if (-not $norm) { return }
    $full = Join-Path $root $norm.Replace('/', '\')
    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) { return }
    if ($seen.Add($norm)) { $candidates.Add($norm) }
}

$useGit = $false
$git = Get-Command git -ErrorAction SilentlyContinue
if ($git) {
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & $git.Source -C $root -c safe.directory=* rev-parse --is-inside-work-tree 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) { $useGit = $true }
    } catch {
        $useGit = $false
    } finally {
        $ErrorActionPreference = $prevEap
    }
}

$scanMode = "Filesystem (.gitignore fallback)"
if ($useGit) {
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $gitFiles = & $git.Source -C $root -c safe.directory=* ls-files --cached --others --exclude-standard 2>$null
        if ($LASTEXITCODE -eq 0 -and $gitFiles) {
            $scanMode = "Git (.gitignore + working tree)"
            foreach ($gf in $gitFiles) {
                if ($gf) { Add-Candidate $gf }
            }
        } else {
            $useGit = $false
        }
    } catch {
        $useGit = $false
    } finally {
        $ErrorActionPreference = $prevEap
    }
}

if (-not $useGit) {
    $stack = [System.Collections.Generic.Stack[string]]::new()
    $stack.Push($root)
    while ($stack.Count -gt 0) {
        $dir = $stack.Pop()
        foreach ($entry in [IO.Directory]::EnumerateFileSystemEntries($dir)) {
            $rel = $entry.Substring($root.Length).TrimStart('\', '/').Replace('\', '/')
            if ([IO.Directory]::Exists($entry)) {
                $dName = [IO.Path]::GetFileName($entry).ToLowerInvariant()
                if ($dName -in @('node_modules', '.next', '.git', 'out', 'build', 'coverage', 'storage', 'uploads', 'authorization', 'legacy_data', '__pycache__')) { continue }
                if ($rel.ToLowerInvariant() -eq 'assets') { continue }
                $stack.Push($entry)
            } else {
                if (-not (Test-IgnoredByPatterns -RelPath $rel -Patterns $giPatterns)) {
                    Add-Candidate $rel
                }
            }
        }
    }
}

$excluded = [System.Collections.Generic.List[string]]::new()
$included = [System.Collections.Generic.List[string]]::new()

foreach ($rel in ($candidates | Sort-Object)) {
    if (Test-MandatoryExcluded -RelPath $rel) {
        $excluded.Add($rel)
    } else {
        $included.Add($rel)
    }
}

if ($included.Count -eq 0) {
    throw "No eligible files found to package."
}

$zip = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($rel in $included) {
        $full = Join-Path $root $rel.Replace('/', '\')
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $zip,
            $full,
            $rel,
            [System.IO.Compression.CompressionLevel]::Optimal
        ) | Out-Null
    }
} finally {
    $zip.Dispose()
}

if (Test-Path -LiteralPath $trackerPath) {
    attrib -h -r -s $trackerPath 2>$null | Out-Null
}
[IO.File]::WriteAllText($trackerPath, "$zipPath`r`n", [System.Text.Encoding]::UTF8)
attrib +h $trackerPath 2>$null | Out-Null

$zipInfo = Get-Item -LiteralPath $zipPath
$kb = [math]::Round($zipInfo.Length / 1KB, 2)
$countApp = @($included | Where-Object { $_ -like 'src/app/*' }).Count
$countComponents = @($included | Where-Object { $_ -like 'src/components/*' }).Count
$countLib = @($included | Where-Object { $_ -like 'src/lib/*' }).Count
$countDb = @($included | Where-Object { $_ -like 'src/db/*' }).Count
$countPublic = @($included | Where-Object { $_ -like 'public/*' }).Count
$countScripts = @($included | Where-Object { $_ -like 'scripts/*' }).Count

Write-Output "Project root: $root"
Write-Output "Output zip: $zipPath"
Write-Output "Scan mode: $scanMode"
Write-Output "Ignore policy: .gitignore + mandatory secret/db/storage/office/cache exclusions"
Write-Output "Security/cache-excluded files: $($excluded.Count)"
foreach ($ex in ($excluded | Select-Object -First 25)) {
    Write-Output "EXCLUDED: $ex"
}
if ($excluded.Count -gt 25) {
    Write-Output "EXCLUDED: ... ($($excluded.Count - 25) more)"
}
Write-Output ""
Write-Output "Included files: $($included.Count)"
Write-Output "Included src/app files: $countApp"
Write-Output "Included src/components files: $countComponents"
Write-Output "Included src/lib files: $countLib"
Write-Output "Included src/db files: $countDb"
Write-Output "Included public files: $countPublic"
Write-Output "Included scripts files: $countScripts"
Write-Output "Zip size: $($zipInfo.Length) bytes ($kb KB)"
Write-Output "Done."
Write-Output "Tracked latest ZIP in: .last_ge_fos_next_files_zip.txt"
