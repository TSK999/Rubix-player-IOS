#Requires -RunAsAdministrator
param([string]$InstallDirectory = (Join-Path $env:ProgramData 'RubixPlayerWeb'))
$ErrorActionPreference = 'Stop'
Remove-Item (Join-Path $InstallDirectory 'state/stop') -Force -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName 'Rubix Player Web'
Write-Host 'Rubix startup requested. Check http://127.0.0.1:3000/health.'
