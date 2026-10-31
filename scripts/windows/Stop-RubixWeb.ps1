#Requires -RunAsAdministrator
param([string]$InstallDirectory = (Join-Path $env:ProgramData 'RubixPlayerWeb'))
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force (Join-Path $InstallDirectory 'state') | Out-Null
Set-Content (Join-Path $InstallDirectory 'state/stop') 'stop' -Encoding ASCII
# Supervisor sends a private parent/child IPC shutdown, letting streams drain.
for ($i=0; $i -lt 12; $i++) {
  if (-not (Test-Path (Join-Path $InstallDirectory 'state/supervisor.lock'))) { break }
  Start-Sleep -Seconds 1
}
Stop-ScheduledTask -TaskName 'Rubix Player Web'
Write-Host 'Rubix web server stopped. Docker, AdGuard and Tailscale remain unchanged.'
