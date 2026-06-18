# ILP Form Filler - Setup Script
# Run this once before loading the extension in Chrome

Write-Host "Setting up ILP Form Filler extension..." -ForegroundColor Cyan

# Create lib folder
New-Item -ItemType Directory -Force -Path "lib" | Out-Null

# Download pdf.js (minified build from Mozilla CDN)
Write-Host "Downloading pdf.js..." -ForegroundColor Yellow
$pdfJsVersion = "4.4.168"
$baseUrl = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/$pdfJsVersion"

try {
    Invoke-WebRequest -Uri "$baseUrl/pdf.min.js" -OutFile "lib\pdf.min.js" -UseBasicParsing
    Invoke-WebRequest -Uri "$baseUrl/pdf.worker.min.js" -OutFile "lib\pdf.worker.min.js" -UseBasicParsing
    Write-Host "pdf.js downloaded successfully." -ForegroundColor Green
} catch {
    Write-Host "Failed to download pdf.js: $_" -ForegroundColor Red
    Write-Host "Trying fallback version..." -ForegroundColor Yellow
    $pdfJsVersion = "3.11.174"
    $baseUrl = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/$pdfJsVersion"
    Invoke-WebRequest -Uri "$baseUrl/pdf.min.js" -OutFile "lib\pdf.min.js" -UseBasicParsing
    Invoke-WebRequest -Uri "$baseUrl/pdf.worker.min.js" -OutFile "lib\pdf.worker.min.js" -UseBasicParsing
    Write-Host "pdf.js downloaded (fallback)." -ForegroundColor Green
}

# Generate icons using .NET System.Drawing
Write-Host "Generating icons..." -ForegroundColor Yellow
New-Item -ItemType Directory -Force -Path "icons" | Out-Null

Add-Type -AssemblyName System.Drawing

function New-Icon {
    param([int]$Size, [string]$Path)
    $bmp = New-Object System.Drawing.Bitmap($Size, $Size)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias

    # Background gradient (purple)
    $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        [System.Drawing.Point]::new(0, 0),
        [System.Drawing.Point]::new($Size, $Size),
        [System.Drawing.Color]::FromArgb(79, 70, 229),
        [System.Drawing.Color]::FromArgb(124, 58, 237)
    )
    $g.FillRectangle($brush, 0, 0, $Size, $Size)

    # Draw ID card icon
    $margin = [int]($Size * 0.15)
    $cardW = $Size - ($margin * 2)
    $cardH = [int]($cardW * 0.65)
    $cardY = [int](($Size - $cardH) / 2)
    $whiteBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $g.FillRectangle($whiteBrush, $margin, $cardY, $cardW, $cardH)

    # Lines on card
    $lineBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(200, 79, 70, 229))
    $lineH = [int]($Size * 0.06)
    $lineY = $cardY + [int]($cardH * 0.35)
    $lineX = $margin + [int]($cardW * 0.12)
    $lineW = [int]($cardW * 0.7)
    $g.FillRectangle($lineBrush, $lineX, $lineY, $lineW, $lineH)
    $g.FillRectangle($lineBrush, $lineX, $lineY + [int]($lineH * 2.2), [int]($lineW * 0.6), $lineH)

    $g.Dispose()
    $bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Host "  Created $Path" -ForegroundColor Gray
}

New-Icon -Size 16  -Path "icons\icon16.png"
New-Icon -Size 48  -Path "icons\icon48.png"
New-Icon -Size 128 -Path "icons\icon128.png"

Write-Host ""
Write-Host "Setup complete!" -ForegroundColor Green
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Cyan
Write-Host "  1. Open Chrome -> chrome://extensions" -ForegroundColor White
Write-Host "  2. Enable 'Developer mode' (top right toggle)" -ForegroundColor White
Write-Host "  3. Click 'Load unpacked' -> select THIS folder: $(Get-Location)" -ForegroundColor White
Write-Host "  4. Get your FREE Gemini API key from: https://aistudio.google.com/app/apikey" -ForegroundColor White
Write-Host "  5. Click the extension icon -> paste API key -> Save" -ForegroundColor White
Write-Host ""
Write-Host "You're ready to fill ILP forms with your Aadhaar!" -ForegroundColor Green
