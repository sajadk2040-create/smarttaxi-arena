# Builds the self-hosted basemap: app\tiles\shiraz.pmtiles
# Mode A (extract from a Protomaps daily build):
#   .\scripts\get-tiles.ps1 -Source https://build.protomaps.com/YYYYMMDD.pmtiles
#   (pick a recent date from maps.protomaps.com/builds; needs pmtiles.exe next to this repo or on PATH)
# Mode B (you already have a .pmtiles file, e.g. from BBBike):
#   .\scripts\get-tiles.ps1 -File C:\path\to\file.pmtiles
param(
  [Parameter(ParameterSetName = 'extract', Mandatory)][string]$Source,
  [Parameter(ParameterSetName = 'file', Mandatory)][string]$File,
  [Parameter(ParameterSetName = 'extract')][string]$Bbox = '52.30,29.40,52.80,29.85',
  [Parameter(ParameterSetName = 'extract')][int]$MaxZoom = 15,
  [Parameter(ParameterSetName = 'extract')][string]$Cli
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$outDir = Join-Path $root 'app\tiles'
$out = Join-Path $outDir 'shiraz.pmtiles'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

if ($PSCmdlet.ParameterSetName -eq 'file') {
  if (-not (Test-Path $File)) { throw "File not found: $File" }
  Copy-Item $File $out -Force
} else {
  if (-not $Cli) {
    $local = Join-Path $root 'pmtiles.exe'
    if (Test-Path $local) { $Cli = $local }
    elseif (Get-Command pmtiles -ErrorAction SilentlyContinue) { $Cli = 'pmtiles' }
    else { throw 'pmtiles.exe not found. Download it from the go-pmtiles GitHub releases and put it in the repo root.' }
  }
  & $Cli extract $Source $out "--bbox=$Bbox" "--maxzoom=$MaxZoom"
  if ($LASTEXITCODE -ne 0) { throw "pmtiles extract failed (exit $LASTEXITCODE)" }
}

$bytes = [System.IO.File]::ReadAllBytes($out)[0..6]
if (([System.Text.Encoding]::ASCII.GetString($bytes)) -ne 'PMTiles') { throw 'Output is not a PMTiles file' }
'{0}  ({1:N1} MB)' -f $out, ((Get-Item $out).Length / 1MB)
'Done. No restart needed; reload the map page.'
