# s033/s039: build the OSRM routing data (once) and switch the API's ROUTER_URL on.
# Run from the project root:  .\app\osrm\prepare.ps1
#   default  : crops the Iran map to Fars province (small and fast); if cropping fails it uses the whole of Iran
#   -Full    : use the whole of Iran, no cropping
#   -Force   : build the routing data again
#   -Bbox    : the crop box "west,south,east,north" (default covers Fars province)
# Needs: Docker Desktop running, free disk space, and internet on the first run.
param([switch]$Force, [switch]$Full, [string]$Bbox = '50.5,26.9,55.7,31.9')
$ErrorActionPreference = 'Stop'

$root  = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$app   = Join-Path $root 'app'
$data  = Join-Path $root 'osrm-data'
$image = 'ghcr.io/project-osrm/osrm-backend:v5.27.1'
$pbf   = 'iran-latest.osm.pbf'
$name  = if ($Full) { 'iran-latest' } else { 'fars' }
New-Item -ItemType Directory -Force $data | Out-Null

function Invoke-Osrm([string[]]$osrmArgs) {
  docker run --rm -t -v "${data}:/data" $image @osrmArgs
  if ($LASTEXITCODE -ne 0) { throw "OSRM step failed: $($osrmArgs -join ' ')" }
}

function Set-EnvLine([string]$file, [string]$key, [string]$value) {
  $lines = @()
  if (Test-Path $file) { $lines = @([System.IO.File]::ReadAllLines($file)) }
  $found = $false
  $out = @()
  foreach ($l in $lines) {
    if ($l -match "^$key=") { $out += "$key=$value"; $found = $true } else { $out += $l }
  }
  if (-not $found) { $out += "$key=$value" }
  [System.IO.File]::WriteAllLines($file, [string[]]$out)
}

# the data of the whole country is built with the sentinel the first version of this script used
function Ready-Path([string]$n) { if ($n -eq 'iran-latest') { Join-Path $data '.ready' } else { Join-Path $data ".ready-$n" } }

if ($Force) {
  $r = Ready-Path $name
  if (Test-Path $r) { Remove-Item $r }
}

if (-not (Test-Path (Ready-Path $name))) {
  $srcPbf = Join-Path $data $pbf
  $needSource = ($name -eq 'iran-latest') -or (-not (Test-Path (Join-Path $data "$name.osm.pbf")))
  if ($needSource -and -not (Test-Path $srcPbf)) {
    Write-Host '== 1/5 download the Iran map (about 1 GB, can be resumed by running the script again)'
    $part = Join-Path $data "$pbf.part"
    curl.exe -L -C - --fail -o $part "https://download.geofabrik.de/asia/$pbf"
    if ($LASTEXITCODE -ne 0) { throw 'download failed: run the script again to resume' }
    Move-Item $part $srcPbf
  } else {
    Write-Host '== 1/5 map source ready'
  }

  if ($name -ne 'iran-latest' -and -not (Test-Path (Join-Path $data "$name.osm.pbf"))) {
    Write-Host "== 2/5 crop the map to $Bbox (a few minutes)"
    docker run --rm -t -v "${data}:/data" alpine:3.20 sh -c "apk add --no-cache osmium-tool >/dev/null && osmium extract --bbox $Bbox --strategy complete_ways --overwrite -o /data/$name.osm.pbf /data/$pbf"
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path (Join-Path $data "$name.osm.pbf"))) {
      Write-Host 'WARNING: cropping failed; using the whole of Iran instead (slower, more memory).'
      $name = 'iran-latest'
    }
  } else {
    Write-Host '== 2/5 no cropping needed'
  }

  if (-not (Test-Path (Ready-Path $name))) {
    Write-Host "== 3/5 osrm-extract of $name (the slow step)"
    Invoke-Osrm @('osrm-extract', '-p', '/opt/car.lua', "/data/$name.osm.pbf")
    Write-Host '== 4/5 osrm-partition + osrm-customize'
    Invoke-Osrm @('osrm-partition', "/data/$name.osrm")
    Invoke-Osrm @('osrm-customize', "/data/$name.osrm")
    Set-Content -Path (Ready-Path $name) -Value (Get-Date -Format s)
  }
} else {
  Write-Host "== routing data '$name' already built (use -Force to rebuild)"
}
Write-Host '== 5/5 switch it on'
$gi = Join-Path $root '.gitignore'
if ((Test-Path $gi) -and -not (Select-String -Path $gi -Pattern 'osrm-data' -Quiet)) { Add-Content -Path $gi -Value "`nosrm-data/" }

$envFile = Join-Path $app '.env'
Set-EnvLine $envFile 'OSRM_DATA' $name
if (-not (Test-Path $envFile) -or -not (Select-String -Path $envFile -Pattern '^COMPOSE_FILE=' -Quiet)) {
  Set-EnvLine $envFile 'COMPOSE_FILE' 'docker-compose.yml;docker-compose.osrm.yml'
} elseif (-not (Select-String -Path $envFile -Pattern '^COMPOSE_FILE=.*docker-compose\.osrm\.yml' -Quiet)) {
  Write-Host 'NOTE: app\.env already sets COMPOSE_FILE; make sure it lists docker-compose.osrm.yml'
}

Push-Location $app
try {
  docker compose up -d osrm api
  if ($LASTEXITCODE -ne 0) { throw 'docker compose up failed' }

  Write-Host 'waiting for the router...'
  $ok = $false
  for ($i = 0; $i -lt 40 -and -not $ok; $i++) {
    Start-Sleep -Seconds 3
    try {
      $r = Invoke-RestMethod 'http://127.0.0.1:5050/route/v1/driving/52.5230,29.6366;52.5898,29.5392?overview=false'
      $ok = ($r.code -eq 'Ok')
      if ($ok) { Write-Host ("router ({0}) answers: Eram Garden to the airport = {1} m" -f $name, [math]::Round($r.routes[0].distance)) }
    } catch { }
  }
  if (-not $ok) { throw 'the router did not answer; see: docker compose logs osrm' }

  Write-Host 'checking from inside the API container...'
  $js = "fetch(process.env.ROUTER_URL+'/route/v1/driving/52.5230,29.6366;52.5898,29.5392?overview=false').then(r=>r.json()).then(j=>console.log('api sees router:',j.code,Math.round(j.routes[0].distance)+' m')).catch(e=>{console.log('FAIL',e.message);process.exit(1)})"
  docker compose exec -T api node -e $js
  if ($LASTEXITCODE -ne 0) { throw 'the API container cannot reach the router' }
} finally {
  Pop-Location
}
Write-Host "DONE: trips are priced from the real street route (data: $name). The old data can be deleted from osrm-data if you want the disk space."
