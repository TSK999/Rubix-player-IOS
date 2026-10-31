#Requires -RunAsAdministrator
param([string]$InstallDirectory = (Join-Path $env:ProgramData 'RubixPlayerWeb'))
$ErrorActionPreference = 'Stop'
if (-not (Test-Path (Join-Path $InstallDirectory 'server/index.mjs'))) { throw 'Install the Rubix web server first with Install-Startup.ps1.' }
function Get-JsonProperty($Object, [string]$Name) {
  if ($null -eq $Object) { return $null }
  $property = $Object.PSObject.Properties[$Name]
  if ($property) { return $property.Value }
  return $null
}
$ts = (Get-Command tailscale.exe -ErrorAction Stop).Source
$version = (& $ts version | Select-Object -First 1).Trim()
if ($version -notmatch '^(\d+)\.(\d+)' -or ([int]$Matches[1] -lt 1) -or ([int]$Matches[1] -eq 1 -and [int]$Matches[2] -lt 52)) { throw 'Tailscale 1.52 or newer is required. Update Tailscale before configuring Serve.' }
Write-Host "Installed Tailscale: $version"
# Windows PowerShell 5.1 wraps native stderr in ErrorRecords. Tailscale sends
# normal help there. Convert it inside a child scope; retain Stop for setup.
$help = (& { $ErrorActionPreference = 'Continue'; & $ts serve --help 2>&1 | ForEach-Object { $_.ToString() } } | Out-String)
if ($help -notmatch '--https' -or $help -notmatch '--bg') { throw 'This Tailscale CLI does not advertise the required Serve options. No configuration was changed.' }
$statusText = (& $ts status --json | Out-String)
if ($LASTEXITCODE -ne 0) { throw 'Cannot read Tailscale status. Sign in and connect first.' }
$status = $statusText | ConvertFrom-Json
if ($status.BackendState -ne 'Running') { throw 'Connect Tailscale before configuring Rubix.' }
$hostname = ([string]$status.Self.DNSName).TrimEnd('.')
if ($hostname -notmatch '^[a-z0-9.-]+\.ts\.net$') { throw 'Tailscale did not report a usable tailnet DNS hostname. No changes made.' }
$serveText = (& $ts serve status --json | Out-String)
if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect existing Serve configuration. No changes made.' }
$serve = $serveText | ConvertFrom-Json
$origin = "https://${hostname}:8443"
$target = 'http://127.0.0.1:3000'
foreach ($entry in $serve.AllowFunnel.PSObject.Properties) {
  if ($entry.Name -like '*:8443' -and $entry.Value -eq $true) { throw 'Port 8443 already has public Funnel access. No changes made. Choose a private port after reviewing the existing configuration.' }
}
$existing = Get-JsonProperty $serve.TCP '8443'
if ($existing) {
  $web = Get-JsonProperty $serve.Web "${hostname}:8443"
  $handler = Get-JsonProperty $web.Handlers '/'
  if (-not $web -or $handler.Proxy -ne $target -or $existing.HTTPS -ne $true) { throw 'Port 8443 is already used by another Serve configuration. No changes made.' }
  Write-Host 'Rubix Serve route already exists; preserving it.'
} else {
  $backupRoot = Join-Path $InstallDirectory 'state'
  New-Item -ItemType Directory -Force $backupRoot | Out-Null
  $serveText | Set-Content (Join-Path $backupRoot ('serve-before-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.json')) -Encoding UTF8
  # Configure this port only. Never call serve reset or funnel.
  & $ts serve --bg --https=8443 $target
  if ($LASTEXITCODE -ne 0) { throw 'Serve was not configured. Complete the Tailscale HTTPS certificate consent shown by its CLI, then retry.' }
}
& $ts serve status
if ($LASTEXITCODE -ne 0) { throw 'Cannot verify Serve status.' }
$after = (& $ts serve status --json | Out-String | ConvertFrom-Json)
foreach ($entry in $after.AllowFunnel.PSObject.Properties) { if ($entry.Name -like '*:8443' -and $entry.Value -eq $true) { throw 'Unexpected public access on 8443. Review Tailscale configuration before using Rubix.' } }
foreach ($entry in $serve.TCP.PSObject.Properties) {
  if ($entry.Name -ne '8443') {
    $unchanged = Get-JsonProperty $after.TCP $entry.Name
    if (($entry.Value | ConvertTo-Json -Depth 20 -Compress) -ne ($unchanged | ConvertTo-Json -Depth 20 -Compress)) { throw 'An unrelated Serve listener changed. Review the saved before/after configuration.' }
  }
}
foreach ($entry in $serve.Web.PSObject.Properties) {
  if ($entry.Name -ne "${hostname}:8443") {
    $unchanged = Get-JsonProperty $after.Web $entry.Name
    if (($entry.Value | ConvertTo-Json -Depth 20 -Compress) -ne ($unchanged | ConvertTo-Json -Depth 20 -Compress)) { throw 'An unrelated Serve web route changed. Review the saved configuration.' }
  }
}
@{ publicOrigin = $origin; navidromeUrl = 'http://127.0.0.1:4533/' } | ConvertTo-Json | Set-Content (Join-Path $InstallDirectory 'web-config.json') -Encoding ASCII
Write-Host "Private iPhone URL: $origin"
& (Join-Path $InstallDirectory 'scripts/windows/Stop-RubixWeb.ps1') -InstallDirectory $InstallDirectory
& (Join-Path $InstallDirectory 'scripts/windows/Start-RubixWeb.ps1') -InstallDirectory $InstallDirectory
$verified = $false
for ($i=0; $i -lt 10; $i++) {
  try {
    $health = Invoke-RestMethod ("$origin/health") -TimeoutSec 5
    if ($health.service -eq 'Rubix Player' -and $health.status -eq 'ok') { $verified = $true; break }
  } catch { Start-Sleep -Seconds 1 }
}
if (-not $verified) { throw 'Private HTTPS health check did not succeed. Check Tailscale HTTPS certificates, Serve status and Rubix logs. No existing routes were reset.' }
Write-Host 'Private HTTPS health check succeeded. Open this exact URL in iPhone Safari with Tailscale connected.'
Write-Host 'Tailscale Serve must show HTTPS on 8443, proxying 127.0.0.1:3000, within your tailnet. Verify certificates by opening the URL in Safari.'
