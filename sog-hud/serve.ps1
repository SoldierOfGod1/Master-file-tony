# serve.ps1 -- serve the SOG console locally.
#
# ES modules and fetch() are both blocked over file://, so this needs a
# real HTTP origin. Python's threaded http.server is used when available
# (it ships with the Python already on this machine); otherwise it falls
# back to a .NET HttpListener so the console runs with no dependencies
# at all.
#
#   .\serve.ps1              -> http://127.0.0.1:5180
#   .\serve.ps1 -Port 6000   -> pick another port
#   .\serve.ps1 -NoBrowser   -> don't open a browser

[CmdletBinding()]
param(
    [int]$Port = 5180,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$url = "http://127.0.0.1:$Port/"

# ---- Free the port if a previous run is still holding it ----
$prior = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($prior) {
    foreach ($conn in $prior) {
        Write-Host "stopping pid=$($conn.OwningProcess) on :$Port" -ForegroundColor Yellow
        try { Stop-Process -Id $conn.OwningProcess -Force -ErrorAction Stop } catch {}
    }
    Start-Sleep -Milliseconds 400
}

Write-Host ""
Write-Host "  SOLDIER OF GOD -- console" -ForegroundColor Cyan
Write-Host "  root : $root"
Write-Host "  url  : $url" -ForegroundColor Cyan
Write-Host "  data : data\metrics.json  (edit it live, no reload needed)"
Write-Host ""
Write-Host "  V switch design   M mic   S system audio   F file   Space speak   I idle"
Write-Host ""

if (-not $NoBrowser) {
    Start-Job -ScriptBlock {
        param($u)
        Start-Sleep -Seconds 1
        Start-Process $u
    } -ArgumentList $url | Out-Null
}

$python = Get-Command python -ErrorAction SilentlyContinue
if ($python) {
    Write-Host "serving with serve.py (no-store, live-editable) -- Ctrl+C to stop" -ForegroundColor Green
    & $python.Source (Join-Path $root "serve.py") $Port
    exit $LASTEXITCODE
}

# ---- Fallback: .NET HttpListener ----
Write-Host "python not found -- serving with HttpListener (Ctrl+C to stop)" -ForegroundColor Green

$mime = @{
    ".html" = "text/html; charset=utf-8"
    ".css"  = "text/css; charset=utf-8"
    ".js"   = "text/javascript; charset=utf-8"
    ".json" = "application/json; charset=utf-8"
    ".svg"  = "image/svg+xml"
    ".ico"  = "image/x-icon"
    ".png"  = "image/png"
    ".woff2" = "font/woff2"
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($url)
try {
    $listener.Start()
} catch {
    Write-Host "could not bind $url -- try another port with -Port" -ForegroundColor Red
    exit 1
}

try {
    while ($listener.IsListening) {
        $ctx = $listener.GetContext()
        $rel = [System.Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath).TrimStart("/")
        if ([string]::IsNullOrWhiteSpace($rel)) { $rel = "index.html" }

        $full = Join-Path $root $rel
        # Keep every read inside the served root.
        $resolved = $null
        try { $resolved = (Resolve-Path -LiteralPath $full -ErrorAction Stop).Path } catch {}

        if ($resolved -and $resolved.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $resolved -PathType Leaf)) {
            $ext = [System.IO.Path]::GetExtension($resolved).ToLowerInvariant()
            $ctx.Response.ContentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { "application/octet-stream" }
            $ctx.Response.Headers.Add("Cache-Control", "no-store")
            $bytes = [System.IO.File]::ReadAllBytes($resolved)
            $ctx.Response.ContentLength64 = $bytes.Length
            $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
        } else {
            $ctx.Response.StatusCode = 404
            $bytes = [System.Text.Encoding]::UTF8.GetBytes("404 $rel")
            $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
        }
        $ctx.Response.OutputStream.Close()
    }
} finally {
    $listener.Stop()
    $listener.Close()
}
