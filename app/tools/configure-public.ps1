# s046: tell the API the public address of the site (so the text message to the recipient of a delivery holds a working link)
# and, if you have one, the Kavenegar SMS account. Run from the project root:
#   .\app\tools\configure-public.ps1 -BaseUrl https://taxi.example.ir
#   .\app\tools\configure-public.ps1 -BaseUrl https://taxi.example.ir -KavenegarKey YOUR_KEY -KavenegarSender 10008663
# Without a key no text message is sent; the sender then shares the link himself and the delivery code is on the recipient's page.
param(
  [Parameter(Mandatory = $true)][string]$BaseUrl,
  [string]$KavenegarKey = '',
  [string]$KavenegarSender = ''
)
$ErrorActionPreference = 'Stop'

$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$app  = Join-Path $root 'app'
$envFile = Join-Path $app '.env'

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

if ($BaseUrl -notmatch '^https?://') { throw 'BaseUrl must start with http:// or https://' }
Set-EnvLine $envFile 'PUBLIC_BASE_URL' ($BaseUrl.TrimEnd('/'))
if ($KavenegarKey -ne '') {
  Set-EnvLine $envFile 'SMS_PROVIDER' 'kavenegar'
  Set-EnvLine $envFile 'KAVENEGAR_API_KEY' $KavenegarKey
  Set-EnvLine $envFile 'KAVENEGAR_SENDER' $KavenegarSender
}

# the override file must be among the compose files of this project
$line = Get-Content $envFile | Where-Object { $_ -match '^COMPOSE_FILE=' } | Select-Object -First 1
if (-not $line) {
  Set-EnvLine $envFile 'COMPOSE_FILE' 'docker-compose.yml;docker-compose.public.yml'
} elseif ($line -notmatch 'docker-compose\.public\.yml') {
  Set-EnvLine $envFile 'COMPOSE_FILE' ($line.Substring('COMPOSE_FILE='.Length) + ';docker-compose.public.yml')
}

Push-Location $app
try {
  docker compose up -d api
  if ($LASTEXITCODE -ne 0) { throw 'docker compose up failed' }
  $v = docker compose exec -T api printenv PUBLIC_BASE_URL
  Write-Host "DONE: the API knows the site address: $v"
  if ($KavenegarKey -eq '') { Write-Host 'No SMS account given: no text message will be sent (the link and the code stay in the app).' }
} finally {
  Pop-Location
}
