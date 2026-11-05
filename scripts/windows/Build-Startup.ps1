$ErrorActionPreference = 'Stop'
$source = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
function Invoke-Checked([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed with exit code $LASTEXITCODE. Build stopped." }
}
Get-Command npm.cmd -ErrorAction Stop | Out-Null
Get-Command cargo.exe -ErrorAction Stop | Out-Null
Push-Location $source
try {
    Invoke-Checked 'npm.cmd' @('ci')
    Invoke-Checked 'npm.cmd' @('run', 'check')
    Invoke-Checked 'npx.cmd' @('prettier', '--check', 'src', 'tests', 'e2e', '*.ts', '*.json')
    Invoke-Checked 'cargo.exe' @('test', '-p', 'rubix-core', '--locked', '--lib')
    Invoke-Checked 'cargo.exe' @('check', '-p', 'rubix-player', '--locked')
    Invoke-Checked 'npx.cmd' @('playwright', 'install', 'chromium')
    Invoke-Checked 'npx.cmd' @('playwright', 'test', 'e2e/player.spec.ts', '--grep', 'FLAC and MP3 decode')
    Invoke-Checked 'npx.cmd' @('playwright', 'test', 'e2e/startup.spec.ts')
    Invoke-Checked 'npx.cmd' @('playwright', 'test', 'e2e/library-sync.spec.ts', 'e2e/library.spec.ts')
    Invoke-Checked 'npm.cmd' @('run', 'test:e2e')
    Invoke-Checked 'npm.cmd' @('run', 'desktop:build', '--', '--ci')
    $executable = Get-Item '.\target\release\rubix-player.exe' -ErrorAction Stop
    $nsis = @(Get-ChildItem '.\target\release\bundle\nsis\*.exe' -ErrorAction Stop)
    $msi = @(Get-ChildItem '.\target\release\bundle\msi\*.msi' -ErrorAction Stop)
    if ($executable.Length -le 0 -or $nsis.Count -eq 0 -or $msi.Count -eq 0) { throw 'Missing executable or installers.' }
    @($executable) + @($nsis) + @($msi) | ForEach-Object {
        if ($_.Length -le 0) { throw 'Empty build output.' }
        [PSCustomObject]@{ path = $_.FullName; bytes = $_.Length; sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash }
    } | ConvertTo-Json | Set-Content -Encoding UTF8 '.\target\release\build-outputs.json'
    Write-Host 'Built the updated Windows application and NSIS/MSI installers:'
    Get-Item '.\target\release\rubix-player.exe'
    Get-ChildItem '.\target\release\bundle\nsis\*.exe', '.\target\release\bundle\msi\*.msi'
    Write-Host 'Launch the new executable and complete docs/STARTUP.md packaged-window checks.'
}
finally { Pop-Location }
