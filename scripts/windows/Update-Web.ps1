#Requires -RunAsAdministrator
param([string]$InstallDirectory = (Join-Path $env:ProgramData 'RubixPlayerWeb'))
$ErrorActionPreference = 'Stop'
$source = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if ($source.TrimEnd('\') -eq $InstallDirectory.TrimEnd('\')) { throw 'Run Update-Web.ps1 from the new extracted source package, not the installed copy.' }
if (-not (Test-Path (Join-Path $InstallDirectory 'web-config.json')) -or -not (Test-Path (Join-Path $InstallDirectory 'server/supervisor.mjs'))) { throw 'Destination is not an installed Rubix web server.' }
$task = Get-ScheduledTask -TaskName 'Rubix Player Web' -ErrorAction Stop
$taskExecutable = [IO.Path]::GetFullPath($task.Actions[0].Execute)
$expectedExecutable = [IO.Path]::GetFullPath((Join-Path $InstallDirectory 'runtime\node.exe'))
if ($taskExecutable -ne $expectedExecutable) { throw 'Installation directory does not match the Rubix scheduled task. No files changed.' }
if (-not (Test-Path (Join-Path $source 'dist-web/index.html'))) { throw 'Build the mobile application before updating.' }
& (Join-Path $PSScriptRoot 'Stop-RubixWeb.ps1') -InstallDirectory $InstallDirectory
foreach ($dir in @('server','dist-web','scripts')) {
  $destination = Join-Path $InstallDirectory $dir
  if (Test-Path $destination) { Remove-Item $destination -Recurse -Force }
  Copy-Item (Join-Path $source $dir) $InstallDirectory -Recurse
}
& (Join-Path $PSScriptRoot 'Start-RubixWeb.ps1') -InstallDirectory $InstallDirectory
Write-Host 'Web application updated. Sessions restart; browser preferences and downloads stay on each device.'
