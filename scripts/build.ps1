# Project steps (shipped inside every smartflow zip): install, test, build, docker up, health, DB tests.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$app = Join-Path $root 'app'

function Step($label, [scriptblock]$cmd) {
  Write-Host "`n== $label" -ForegroundColor Cyan
  & $cmd
  if ($LASTEXITCODE -ne 0) { throw "FAILED: $label (exit $LASTEXITCODE)" }
}

if (-not (Test-Path "$app\.env")) { Copy-Item "$app\.env.example" "$app\.env" }

Push-Location "$app\api"
Step 'api: install' {
  npm install fastify pg '@fastify/cookie' fastify-plugin zod
  if ($LASTEXITCODE -eq 0) { npm install -D typescript tsx vitest '@types/node' '@types/pg' }
}
Step 'api: test' { npm test }
Step 'api: build' { npm run build }
Pop-Location

Push-Location "$app\web"
Step 'web: install' {
  npm install react react-dom maplibre-gl pmtiles
  if ($LASTEXITCODE -eq 0) {
    npm install -D vite '@vitejs/plugin-react' tailwindcss '@tailwindcss/vite' typescript '@types/react' '@types/react-dom' vitest
  }
}
Step 'web: test' { npm test }
Step 'web: build' { npm run build }
Pop-Location

Push-Location $app
Step 'docker: up' { docker compose up -d --build }
$ok = $false
for ($i = 0; $i -lt 40; $i++) {
  try {
    $r = Invoke-RestMethod 'http://localhost:8080/api/health' -TimeoutSec 3
    if ($r.status -eq 'ok') { $ok = $true; break }
  } catch { }
  Start-Sleep -Seconds 2
}
if (-not $ok) {
  Write-Host "`nFAIL: health check. Run: docker compose -f app\docker-compose.yml logs --tail 80 api" -ForegroundColor Red
  Pop-Location
  exit 1
}
Step 'db: integration tests (inside api container)' { docker compose exec -T api npx vitest run }
Pop-Location

Write-Host "`nPASS: http://localhost:8080 (api + db healthy, migrations and DB tests green)" -ForegroundColor Green
