# start-sog.ps1 -- Soldier of God one-click launcher
#
# Brings up the full local SOG stack:
#   1. Backend  (Go HTTP API on :8080)       via backend/run.ps1
#   2. Frontend (Vite dev server on :5173)   in a visible window
#   3. Browser  -- pops to the frontend once Vite is listening
#
# Each service runs in its own PowerShell window so the operator can
# watch logs and Ctrl+C to stop them individually. The .cmd shim
# ("Start SOG.cmd") wraps this with -ExecutionPolicy Bypass so the
# launcher works on a fresh machine without any prior PS setup.

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

Write-Host ""
Write-Host "===================================================" -ForegroundColor Cyan
Write-Host "  Soldier of God -- local stack launcher" -ForegroundColor Cyan
Write-Host "===================================================" -ForegroundColor Cyan
Write-Host "  root: $root"
Write-Host ""

# ---- 1. Pre-flight: check Go + Node are on PATH ----
$missing = @()
if (-not (Get-Command go  -ErrorAction SilentlyContinue)) { $missing += "go (https://go.dev/dl/)" }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { $missing += "node + npm (https://nodejs.org/)" }
if ($missing.Count -gt 0) {
    Write-Host "missing tools -- install these first:" -ForegroundColor Red
    $missing | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
    Read-Host "press Enter to exit"
    exit 1
}

# ---- 2. Frontend deps (npm install) the first time only ----
$feDir = Join-Path $root "frontend-react"
if (-not (Test-Path (Join-Path $feDir "node_modules"))) {
    Write-Host "first run: installing frontend dependencies (this takes ~1 min) ..." -ForegroundColor Yellow
    Push-Location $feDir
    try { & npm install } finally { Pop-Location }
    if ($LASTEXITCODE -ne 0) {
        Write-Host "npm install failed -- fix the errors above and re-run." -ForegroundColor Red
        Read-Host "press Enter to exit"
        exit 1
    }
}

# ---- 3. Backend -- call the existing launcher in this same window.
# backend/run.ps1 already builds to %TEMP%, kills any prior :8080
# listener, and starts the server detached. We just inherit the result.
Write-Host "[1/3] starting backend (Go) ..." -ForegroundColor Cyan
$backendScript = Join-Path $root "backend\run.ps1"
if (-not (Test-Path $backendScript)) {
    Write-Host "missing $backendScript" -ForegroundColor Red
    Read-Host "press Enter to exit"
    exit 1
}
& $backendScript
if ($LASTEXITCODE -ne 0) {
    Write-Host "backend launcher returned $LASTEXITCODE" -ForegroundColor Red
    Read-Host "press Enter to exit"
    exit 1
}

# ---- 4. Frontend -- kill any prior Vite on :5173 (mirrors how
# backend/run.ps1 handles :8080) so re-clicking the launcher always
# yields a single, predictable Vite instance instead of Vite silently
# picking 5174, 5175 ... behind the operator's back. ----
$prior = Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue
if ($prior) {
    foreach ($conn in $prior) {
        Write-Host "stopping pid=$($conn.OwningProcess) on :5173" -ForegroundColor Yellow
        Stop-Process -Id $conn.OwningProcess -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 500
}

# Open a NEW window running 'npm run dev' so the operator can watch
# Vite output and Ctrl+C to stop it without also killing the backend.
# -NoExit keeps the window open after Vite exits.
Write-Host "[2/3] starting frontend (Vite) in a new window ..." -ForegroundColor Cyan
$feCmd = "Set-Location -LiteralPath '$feDir'; Write-Host 'frontend dev server (Ctrl+C to stop)' -ForegroundColor Cyan; npm run dev"
Start-Process -FilePath "powershell.exe" `
    -ArgumentList "-NoExit","-NoProfile","-ExecutionPolicy","Bypass","-Command",$feCmd `
    -WorkingDirectory $feDir | Out-Null

# ---- 5. Wait for Vite then pop the browser ----
Write-Host "[3/3] waiting for Vite on http://localhost:5173 ..." -ForegroundColor Cyan
$frontendURL = "http://localhost:5173"
$deadline = (Get-Date).AddSeconds(60)
$ready = $false
while ((Get-Date) -lt $deadline) {
    try {
        $r = Invoke-WebRequest -Uri $frontendURL -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
        if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500) { $ready = $true; break }
    } catch { Start-Sleep -Milliseconds 800 }
}

# Backend health check (non-fatal -- the launcher already started it).
try {
    $bh = Invoke-RestMethod -Uri "http://127.0.0.1:8080/health" -TimeoutSec 3
    Write-Host ("backend: healthy (uptime {0}s)" -f $bh.data.uptime_seconds) -ForegroundColor Green
} catch {
    Write-Host "backend: health check failed -- see backend/server.log" -ForegroundColor Yellow
}

if ($ready) {
    Write-Host "frontend: ready -- opening browser" -ForegroundColor Green
    Start-Process $frontendURL
} else {
    Write-Host "frontend: did not respond within 60s -- open $frontendURL manually" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "all set -- leave this window and the Vite window open." -ForegroundColor Green
Write-Host "  backend  : http://127.0.0.1:8080  (logs: backend\server.log)"
Write-Host "  frontend : $frontendURL"
Write-Host ""
Write-Host "Tip: pin 'Start SOG.cmd' to your taskbar for one-click launching."
Write-Host ""
Read-Host "press Enter to close this launcher window (services keep running)"
