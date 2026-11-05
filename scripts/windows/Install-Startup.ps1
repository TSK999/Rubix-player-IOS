#Requires -RunAsAdministrator
param([string]$InstallDirectory = (Join-Path $env:ProgramData 'RubixPlayerWeb'))
$ErrorActionPreference = 'Stop'
$source = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$node = (Get-Command node.exe -ErrorAction Stop).Source
$nodeVersion = (& $node --version).TrimStart('v')
if ([version]$nodeVersion -lt [version]'24.0.0') { throw 'Install Node.js 24 LTS first, then reopen PowerShell.' }
if (-not (Test-Path (Join-Path $source 'dist-web/index.html'))) { throw 'Run npm.cmd ci and npm.cmd run web:build, or use the prebuilt package.' }
$taskName = 'Rubix Player Web'
$existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($existing) { throw 'Rubix startup task already exists. Stop it and use Update-Web.ps1 to update application files.' }
if (Test-Path $InstallDirectory) { throw 'Installation directory already exists. Review the existing directory or use Update-Web.ps1 for an installed Rubix task. No files were overwritten.' }
if (Test-Path (Join-Path $InstallDirectory 'state/supervisor.lock')) { throw 'An existing Rubix deployment may be running. Stop it before installing.' }
New-Item -ItemType Directory -Force $InstallDirectory,(Join-Path $InstallDirectory 'runtime'),(Join-Path $InstallDirectory 'state'),(Join-Path $InstallDirectory 'logs') | Out-Null
Copy-Item (Join-Path $source 'server') $InstallDirectory -Recurse -Force
Copy-Item (Join-Path $source 'dist-web') $InstallDirectory -Recurse -Force
Copy-Item (Join-Path $source 'scripts') $InstallDirectory -Recurse -Force
Copy-Item $node (Join-Path $InstallDirectory 'runtime/node.exe') -Force
if (-not (Test-Path (Join-Path $InstallDirectory 'web-config.json'))) { @{ publicOrigin='';navidromeUrl='http://127.0.0.1:4533/' } | ConvertTo-Json | Set-Content (Join-Path $InstallDirectory 'web-config.json') -Encoding ASCII }
# Prevent non-administrator local users from replacing code that runs as a background service.
& icacls.exe $InstallDirectory /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)RX' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Cannot secure the installation directory. Startup task was not created.' }
foreach ($dir in @('state','logs')) {
  & icacls.exe (Join-Path $InstallDirectory $dir) /grant:r '*S-1-5-19:(OI)(CI)M' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Cannot grant service access to its state directory.' }
}
$executable = Join-Path $InstallDirectory 'runtime/node.exe'
$entry = Join-Path $InstallDirectory 'server/supervisor.mjs'
$action = New-ScheduledTaskAction -Execute $executable -Argument ('"' + $entry + '"') -WorkingDirectory $InstallDirectory
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\LOCAL SERVICE' -LogonType ServiceAccount -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Private Rubix web server. Loopback port 3000; no changes to Docker, AdGuard or DNS.' | Out-Null
Remove-Item (Join-Path $InstallDirectory 'state/stop') -Force -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName $taskName
Write-Host "Installed startup task '$taskName'. Runtime: $InstallDirectory"
Write-Host 'Check http://127.0.0.1:3000/health, then run Configure-Tailscale.ps1.'
