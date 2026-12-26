$ErrorActionPreference = "Stop"
$server = (Resolve-Path "$PSScriptRoot/../server").Path
$pg = "C:/Program Files/PostgreSQL/19/bin"
$localDir = "$env:LOCALAPPDATA/Truehrs-dev"
& "$pg/pg_ctl.exe" -D "$localDir/data" status
if ($LASTEXITCODE -ne 0) {
  & "$pg/pg_ctl.exe" -D "$localDir/data" -l "$localDir/pg.log" start
  if ($LASTEXITCODE -ne 0) {throw 'Database startup failed'}
}
if (!(Get-NetTCPConnection -LocalPort 4000 -State Listen -ErrorAction SilentlyContinue)) {
  Start-Process node -WorkingDirectory $server -WindowStyle Hidden -RedirectStandardOutput "$localDir/api.log" -RedirectStandardError "$localDir/api-error.log" -ArgumentList '-e "require(''./dist/app.js'').createApp().listen(4000,''127.0.0.1'')"'
}
if (!(Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue)) {
  Start-Process node -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -ArgumentList 'node_modules/vite/bin/vite.js --port 5173 --strictPort'
}
for ($attempt = 1; $attempt -le 12; $attempt++) {
  try {
    $health = Invoke-RestMethod http://localhost:5173/api/health -TimeoutSec 3
    if ($health.status -eq 'ok') { break }
  } catch {
    if ($attempt -eq 12) { throw }
  }
  Start-Sleep -Seconds 1
}
if ($health.status -ne 'ok') { throw 'Truehrs API failed the startup health check' }
Write-Output 'Open http://localhost:5173/'
