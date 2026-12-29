param([switch]$Quiet, [switch]$Resume)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
Set-Location -LiteralPath $projectRoot
New-Item -ItemType Directory -Path (Join-Path $projectRoot '.local') -Force | Out-Null
$pauseFile = Join-Path $projectRoot '.local/autostart-paused'
if (-not $Resume -and (Test-Path -LiteralPath $pauseFile)) { exit 0 }
$nodeCommand = Get-Command node.exe -ErrorAction Stop
$controlKeyPath = Join-Path $projectRoot '.local/control-key'
$envFile = Join-Path $projectRoot '.env.local'
$controlPort = 8788
if (Test-Path -LiteralPath $envFile) {
  $envText = [System.IO.File]::ReadAllText($envFile)
  if ($envText -match '(?m)^LOCAL_CONTROL_PORT="?(\d+)') { $controlPort = [int]$Matches[1] }
}
if (Test-Path -LiteralPath $controlKeyPath) {
  try {
    $controlKey = [System.IO.File]::ReadAllText($controlKeyPath)
    $running = Invoke-RestMethod -Uri "http://127.0.0.1:$controlPort/status" -Headers @{Authorization="Bearer $controlKey"} -TimeoutSec 2
    if ($Resume -and (Test-Path -LiteralPath $pauseFile)) { Remove-Item -LiteralPath $pauseFile }
    Write-Host "Mraz1VPN is already running: $($running.state)"
    if ($running.webUrl) { Write-Host $running.webUrl }
    exit 0
  } catch { }
}
try {
  foreach ($folder in @('.','server','web')) {
    Push-Location -LiteralPath (Join-Path $projectRoot $folder)
    try {
      if (-not (Test-Path -LiteralPath 'node_modules')) {
        if (Test-Path -LiteralPath 'package-lock.json') { & npm.cmd ci --no-audit --no-fund }
        else { & npm.cmd install --no-audit --no-fund }
        if ($LASTEXITCODE -ne 0) { throw "Dependency installation failed in $folder" }
      }
    } finally { Pop-Location }
  }
  & $nodeCommand.Source scripts/build-legal.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Legal document generation failed' }
  Push-Location -LiteralPath (Join-Path $projectRoot 'server')
  try { & npm.cmd run build; if ($LASTEXITCODE -ne 0) { throw 'Server build failed' } } finally { Pop-Location }
  Push-Location -LiteralPath (Join-Path $projectRoot 'web')
  try {
    & npm.cmd run lint:tokens
    if ($LASTEXITCODE -ne 0) { throw 'Mini App validation failed' }
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'Mini App build failed' }
  } finally { Pop-Location }
  $tunnelExe = Join-Path $projectRoot '.local/bin/cloudflared.exe'
  if (-not (Test-Path -LiteralPath $tunnelExe)) {
    New-Item -ItemType Directory -Path (Split-Path $tunnelExe -Parent) -Force | Out-Null
    Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile $tunnelExe
    $signature = Get-AuthenticodeSignature -LiteralPath $tunnelExe
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Cloudflare, Inc\.') {
      throw 'cloudflared signature verification failed'
    }
  }
  & $nodeCommand.Source --input-type=module -e "import { ensureLocalConfig } from './scripts/local-config.mjs'; ensureLocalConfig(process.cwd());"
  if ($LASTEXITCODE -ne 0) { throw 'Local configuration failed' }
  $envText = [System.IO.File]::ReadAllText($envFile)
  if ($envText -notmatch '(?m)^BOT_TOKEN="?\d+:[A-Za-z0-9_-]+') {
    $tokenScript = Join-Path $PSScriptRoot 'set-bot-token.ps1'
    Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"' + $tokenScript + '"')) -WindowStyle Hidden
  }
  $runtimeScript = Join-Path $PSScriptRoot 'local.mjs'
  Start-Process -FilePath $nodeCommand.Source -ArgumentList ('"' + $runtimeScript + '"') -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $projectRoot '.local/launcher-output.log') -RedirectStandardError (Join-Path $projectRoot '.local/launcher-error.log') | Out-Null
  if ($Resume -and (Test-Path -LiteralPath $pauseFile)) { Remove-Item -LiteralPath $pauseFile }
  Write-Host 'Mraz1VPN is starting in the background. Status: .local/status.json'
} catch {
  $_.Exception.Message | Add-Content -LiteralPath (Join-Path $projectRoot '.local/startup-error.log')
  Write-Error $_.Exception.Message
  exit 1
}
