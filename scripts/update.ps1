# SmartFlow update: take the newest smartflow-s*.zip from Downloads, copy it in, then run scripts\build.ps1
param([string]$Zip)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not $Zip) {
  $Zip = (Get-ChildItem "$env:USERPROFILE\Downloads\smartflow-s*.zip" -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}
if (-not $Zip) { throw 'No smartflow-s*.zip found in Downloads' }
Write-Host "zip: $Zip"

$tmp = Join-Path $env:TEMP ('smartflow_' + [guid]::NewGuid().ToString('N'))
Expand-Archive -Path $Zip -DestinationPath $tmp -Force
robocopy $tmp $root /E /XF update.ps1 /NFL /NDL /NJH /NJS | Out-Null
if ($LASTEXITCODE -ge 8) { throw 'Copy from zip failed' }
$global:LASTEXITCODE = 0
Remove-Item $tmp -Recurse -Force

& "$PSScriptRoot\build.ps1"
exit $LASTEXITCODE
