# s041: downloads what the map needs to show the NAMES of places, streets and points of interest in Persian:
#   - glyph files (the letters, drawn by the map) into app\web\public\fonts
#   - the text-shaping plugin (joins and orders Persian letters) as app\web\public\rtl-text.js
# Run once from the project root, then rebuild the web image:
#     .\app\web\tools\fetch-map-text.ps1
#     .\scripts\build.ps1
# If anything cannot be downloaded the map simply stays without text (nothing breaks).
param([string]$Base = 'https://protomaps.github.io/basemaps-assets')
$ErrorActionPreference = 'Continue'

$pub = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..')).Path 'public'
$fontsDir = Join-Path $pub 'fonts'
New-Item -ItemType Directory -Force $fontsDir | Out-Null

# Latin, Arabic script (Persian letters and digits), punctuation and the Arabic presentation forms the shaping plugin uses
$ranges = '0-255', '256-511', '1536-1791', '8192-8447', '64256-64511', '64512-64767', '64768-65023', '65024-65279'
$candidates = 'Noto Sans Arabic Regular', 'Noto Sans Regular'
$chosen = $null

foreach ($font in $candidates) {
  Write-Host "== trying the font '$font'"
  $dir = Join-Path $fontsDir $font
  New-Item -ItemType Directory -Force $dir | Out-Null
  $persian = $true
  foreach ($r in $ranges) {
    $url = "$Base/fonts/" + [uri]::EscapeDataString($font) + "/$r.pbf"
    $out = Join-Path $dir "$r.pbf"
    curl.exe -sS -L --fail -o $out $url 2>$null
    if ($LASTEXITCODE -ne 0) {
      Remove-Item $out -ErrorAction SilentlyContinue
      if ($r -eq '1536-1791') { $persian = $false; break }   # no Persian letters in this font: useless here
    }
  }
  if ($persian) { $chosen = $font; break }
  Write-Host "   no Persian letters in '$font'"
}
if (-not $chosen) { Write-Host 'No usable font was found: the map stays without names.'; exit 1 }

Write-Host '== the text-shaping plugin'
$rtl = Join-Path $pub 'rtl-text.js'
curl.exe -sS -L --fail -o $rtl 'https://unpkg.com/@mapbox/mapbox-gl-rtl-text@0.2.3/mapbox-gl-rtl-text.min.js'
if ($LASTEXITCODE -ne 0) {
  Remove-Item $rtl -ErrorAction SilentlyContinue
  Write-Host 'The plugin could not be downloaded: Persian names would be drawn broken, so the map stays without names.'
  exit 1
}

# the app looks for this file; without it, no text
$json = '{"fontstack":"' + $chosen + '"}'
[System.IO.File]::WriteAllText((Join-Path $fontsDir 'fonts.json'), $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "DONE: font '$chosen'. Now rebuild the web image:  .\scripts\build.ps1"
