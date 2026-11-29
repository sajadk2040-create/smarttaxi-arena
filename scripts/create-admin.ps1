# Creates (or resets) a SUPER_ADMIN. The password is typed hidden and never stored in history.
# Avoid double quotes in the password.
$ErrorActionPreference = 'Stop'
$app = Join-Path (Split-Path -Parent $PSScriptRoot) 'app'

$mobile = Read-Host 'Mobile (09...)'
$name = Read-Host 'Full name'
$sec = Read-Host 'Password (min 10 chars)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }

Push-Location $app
docker compose exec -T -e "ADMIN_MOBILE=$mobile" -e "ADMIN_NAME=$name" -e "ADMIN_PASSWORD=$plain" api node dist/cli/create-admin.js
$code = $LASTEXITCODE
Pop-Location
if ($code -ne 0) { throw "create-admin failed (exit $code)" }
