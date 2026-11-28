# SmartFlow update: install newest smartflow-s*.zip from Downloads, test, build, run in Docker.
param([string]$Zip)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Step($label, [scriptblock]$cmd) {
  Write-Host "`n== $label" -ForegroundColor Cyan
  & $cmd
  if ($LASTEXITCODE -ne 0) { throw "FAILED: $label (exit $LASTEXITCODE)" }
}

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

$app = Join-Path $root 'app'
if (-not (Test-Path "$app\.env")) { Copy-Item "$app\.env.example" "$app\.env" }

Push-Location "$app\api"
Step 'api: install' {
  npm install fastify pg
  if ($LASTEXITCODE -eq 0) { npm install -D typescript tsx vitest '@types/node' '@types/pg' }
}
Step 'api: test' { npm test }
Step 'api: build' { npm run build }
Pop-Location

Push-Location "$app\web"
Step 'web: install' {
  npm install react react-dom
  if ($LASTEXITCODE -eq 0) {
    npm install -D vite '@vitejs/plugin-react' tailwindcss '@tailwindcss/vite' typescript '@types/react' '@types/react-dom'
  }
}
Step 'web: build' { npm run build }
Pop-Location

Push-Location $app
Step 'docker: up' { docker compose up -d --build }
$ok = $false
for ($i = 0; $i -lt 30; $i++) {
  try {
    $r = Invoke-RestMethod 'http://localhost:8080/api/health' -TimeoutSec 3
    if ($r.status -eq 'ok') { $ok = $true; break }
  } catch { }
  Start-Sleep -Seconds 2
}
Pop-Location

if ($ok) {
  Write-Host "`nPASS: http://localhost:8080 (api + db healthy)" -ForegroundColor Green
} else {
  Write-Host "`nFAIL: health check. Run: docker compose -f app\docker-compose.yml logs --tail 80" -ForegroundColor Red
  exit 1
}
