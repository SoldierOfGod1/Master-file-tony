# scripts\make-launcher-icon.ps1 -- generate the Soldier of God
# launcher icon and the Windows shortcut that uses it.
#
# Outputs (idempotent -- safe to re-run):
#   assets\sog.ico        multi-resolution ICO (16, 32, 48, 64, 128, 256)
#   Start SOG.lnk         shortcut to "Start SOG.cmd" with the icon attached
#
# .cmd files cannot carry their own icon on Windows; .lnk shortcuts can.
# Pin the .lnk to the taskbar / desktop and the operator gets a single
# branded button to bring up the local stack.

param([switch]$Force)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)

$assetsDir = Join-Path $root "assets"
$icoPath   = Join-Path $assetsDir "sog.ico"
$cmdPath   = Join-Path $root "Start SOG.cmd"
$lnkPath   = Join-Path $root "Start SOG.lnk"

if (-not (Test-Path $assetsDir)) { New-Item -ItemType Directory -Path $assetsDir | Out-Null }

Add-Type -AssemblyName System.Drawing

# Render a single bitmap of the given pixel size. The design:
#   - radial dark-navy disc with a subtle highlight up-left
#   - thick gold outer ring
#   - centered bold "SoG" letters in cream
#   - tagline "SOLDIER OF GOD" arc-style at the bottom (only at >= 96px;
#     below that the tagline becomes pixel mush)
#   - at <= 24px we drop "SoG" too and render a single bold "S" so the
#     glyph remains legible in the taskbar.
function Render-Icon {
    param([int]$Size)

    $bmp = New-Object System.Drawing.Bitmap $Size, $Size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode      = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode  = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.TextRenderingHint  = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

    $g.Clear([System.Drawing.Color]::Transparent)

    # ---- Outer disc with radial gradient ----
    $pad = [Math]::Max(1, [int]([Math]::Round($Size * 0.03)))
    $discRect = New-Object System.Drawing.Rectangle $pad, $pad, ($Size - 2*$pad), ($Size - 2*$pad)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddEllipse($discRect)
    $brush = New-Object System.Drawing.Drawing2D.PathGradientBrush $path
    $brush.CenterPoint = [System.Drawing.PointF]::new(($Size * 0.42), ($Size * 0.38))
    $brush.CenterColor = [System.Drawing.Color]::FromArgb(255, 38, 56, 92)
    $brush.SurroundColors = @([System.Drawing.Color]::FromArgb(255, 6, 10, 22))
    $g.FillEllipse($brush, $discRect)
    $brush.Dispose()
    $path.Dispose()

    # ---- Gold ring (the "armour") ----
    $ringW = [Math]::Max(2, [int]([Math]::Round($Size * 0.045)))
    $ringPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 215, 180, 100)), $ringW
    $offset  = $pad + [int]([Math]::Round($ringW / 2))
    $g.DrawEllipse($ringPen, $offset, $offset, $Size - 2*$offset, $Size - 2*$offset)
    $ringPen.Dispose()

    # ---- Subtle inner stroke for depth ----
    if ($Size -ge 48) {
        $innerW = [Math]::Max(1, [int]([Math]::Round($Size * 0.012)))
        $innerPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(180, 50, 78, 120)), $innerW
        $iOff = $offset + $ringW + 2
        $g.DrawEllipse($innerPen, $iOff, $iOff, $Size - 2*$iOff, $Size - 2*$iOff)
        $innerPen.Dispose()
    }

    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment     = [System.Drawing.StringAlignment]::Center
    $sf.LineAlignment = [System.Drawing.StringAlignment]::Center

    $fontFamily = [System.Drawing.FontFamily]::GenericSansSerif
    $cream = [System.Drawing.Color]::FromArgb(255, 240, 230, 200)
    $gold  = [System.Drawing.Color]::FromArgb(230, 215, 180, 100)
    # PS5.1 New-Object's positional arg parser stringifies enum
    # literals before binding -- pre-resolve to typed locals so the
    # Font ctor gets actual FontStyle / GraphicsUnit values.
    $boldStyle = [System.Drawing.FontStyle]::Bold
    $pxUnit    = [System.Drawing.GraphicsUnit]::Pixel

    if ($Size -le 24) {
        # Single "S" -- legible at taskbar sizes
        $fontSize = [int]([Math]::Round($Size * 0.62))
        $font = New-Object System.Drawing.Font -ArgumentList $fontFamily, $fontSize, $boldStyle, $pxUnit
        $tb = New-Object System.Drawing.SolidBrush -ArgumentList $cream
        $g.DrawString("S", $font, $tb, (New-Object System.Drawing.RectangleF -ArgumentList 0, 0, $Size, $Size), $sf)
        $tb.Dispose(); $font.Dispose()
    } else {
        # "SoG" centered, with the tagline only when there is room.
        $hasTag = ($Size -ge 96)
        $titleSize = [int]([Math]::Round($Size * 0.40))
        $titleFont = New-Object System.Drawing.Font -ArgumentList $fontFamily, $titleSize, $boldStyle, $pxUnit
        $tb = New-Object System.Drawing.SolidBrush -ArgumentList $cream
        $titleY = if ($hasTag) { [single]($Size * 0.04) } else { [single]0 }
        $titleRect = New-Object System.Drawing.RectangleF -ArgumentList ([single]0), $titleY, ([single]$Size), ([single]($Size * 0.85))
        $g.DrawString("SoG", $titleFont, $tb, $titleRect, $sf)
        $tb.Dispose(); $titleFont.Dispose()

        if ($hasTag) {
            $tagSize = [Math]::Max(8, [int]([Math]::Round($Size * 0.085)))
            $tagFont = New-Object System.Drawing.Font -ArgumentList $fontFamily, $tagSize, $boldStyle, $pxUnit
            $tg = New-Object System.Drawing.SolidBrush -ArgumentList $gold
            $tagRect = New-Object System.Drawing.RectangleF -ArgumentList ([single]0), ([single]($Size * 0.78)), ([single]$Size), ([single]($Size * 0.13))
            $g.DrawString("SOLDIER OF GOD", $tagFont, $tg, $tagRect, $sf)
            $tg.Dispose(); $tagFont.Dispose()
        }
    }

    $sf.Dispose()
    $g.Dispose()
    return $bmp
}

function Get-PngBytes {
    param([System.Drawing.Bitmap]$Bitmap)
    $ms = New-Object System.IO.MemoryStream
    try {
        $Bitmap.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        return $ms.ToArray()
    } finally { $ms.Dispose() }
}

# Build a multi-resolution Vista ICO with PNG-encoded entries. The
# format: ICONDIR (6 bytes) + N * ICONDIRENTRY (16 bytes each) +
# concatenated image data. Width/height bytes use 0 to mean 256.
$sizes = @(16, 24, 32, 48, 64, 128, 256)
$blobs = @{}
foreach ($s in $sizes) {
    $bmp = Render-Icon -Size $s
    $blobs[$s] = (Get-PngBytes -Bitmap $bmp)
    $bmp.Dispose()
}

$ms = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter $ms
try {
    # ICONDIR
    $bw.Write([uint16]0)              # reserved
    $bw.Write([uint16]1)               # type = 1 (ICO)
    $bw.Write([uint16]$sizes.Count)    # number of images

    # Compute each image's offset (after the directory).
    $headerSize = 6 + (16 * $sizes.Count)
    $running = $headerSize
    foreach ($s in $sizes) {
        $w = if ($s -ge 256) { 0 } else { [byte]$s }
        $h = $w
        $bw.Write([byte]$w)            # width
        $bw.Write([byte]$h)            # height
        $bw.Write([byte]0)              # palette colors
        $bw.Write([byte]0)              # reserved
        $bw.Write([uint16]1)            # planes
        $bw.Write([uint16]32)           # bits per pixel
        $bw.Write([uint32]$blobs[$s].Length)  # bytes in image data
        $bw.Write([uint32]$running)            # offset
        $running += $blobs[$s].Length
    }
    # Write image data directly to the underlying stream. Going via
    # BinaryWriter.Write([byte[]]) picked the wrong overload under
    # PS5.1's loose argument coercion (resolved to Write(byte) and
    # only emitted 1 byte per blob -- file came out as 125 B with a
    # valid directory but no image bytes). MemoryStream.Write(byte[],
    # int, int) is unambiguous.
    foreach ($s in $sizes) {
        $blob = [byte[]]$blobs[$s]
        $ms.Write($blob, 0, $blob.Length)
    }
    $bw.Flush()
    $ms.Flush()
    [System.IO.File]::WriteAllBytes($icoPath, $ms.ToArray())
} finally {
    $bw.Dispose()
    $ms.Dispose()
}

Write-Host "wrote $icoPath  ($([int]((Get-Item $icoPath).Length / 1024)) KB, $($sizes.Count) sizes)" -ForegroundColor Green

# ---- Create the .lnk shortcut ----
if (-not (Test-Path $cmdPath)) {
    Write-Host "WARNING: '$cmdPath' not found -- creating shortcut anyway, fix later." -ForegroundColor Yellow
}

$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut($lnkPath)
$lnk.TargetPath       = $cmdPath
$lnk.WorkingDirectory = $root
$lnk.IconLocation     = "$icoPath, 0"
$lnk.Description      = "Soldier of God -- launch local backend + frontend"
$lnk.WindowStyle      = 1  # normal
$lnk.Save()
[System.Runtime.InteropServices.Marshal]::ReleaseComObject($ws) | Out-Null

Write-Host "wrote $lnkPath" -ForegroundColor Green
Write-Host ""
Write-Host "Right-click 'Start SOG.lnk' -> Pin to taskbar (or copy it to your Desktop)." -ForegroundColor Cyan
