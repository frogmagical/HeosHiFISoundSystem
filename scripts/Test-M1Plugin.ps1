#requires -Version 5.1
<#
.SYNOPSIS
Run offline regression checks, build and validate a local M1 plugin package.
.DESCRIPTION
Requires previously installed project dependencies. Never installs software,
links a plugin into Stream Deck, changes amplifier state, or pushes Git commits.
Tests use loopback mock servers only. Writes a report under ignored dist/.
#>
[CmdletBinding()]
param([string]$NodePath = 'node')
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$repoRoot = Split-Path -Parent $PSScriptRoot
$pluginRoot = Join-Path $repoRoot 'streamdeck/m1'
$nodeExecutable = (Get-Command $NodePath -ErrorAction Stop).Source
$npmExecutable = (Get-Command npm.cmd -ErrorAction Stop).Source
if (-not (Test-Path (Join-Path $pluginRoot 'node_modules/@elgato/streamdeck/package.json'))) {
    throw 'Project dependencies are missing. Install only within the approved scope before running this check.'
}
$reportPath = Join-Path $pluginRoot 'dist/verification.json'
$null = New-Item -ItemType Directory -Force -Path (Split-Path $reportPath)
[System.IO.File]::WriteAllText($reportPath, '{"Status":"running"}', [System.Text.UTF8Encoding]::new($false))
Push-Location $repoRoot
try {
    & $nodeExecutable --test tests/heos-events.test.cjs tests/heos-readonly.test.cjs
    if ($LASTEXITCODE -ne 0) { throw 'HEOS regression tests failed.' }
    Push-Location $pluginRoot
    try {
        # npm scripts are already pinned in this repository; no npx downloads.
        & $npmExecutable test
        if ($LASTEXITCODE -ne 0) { throw 'Plugin build or tests failed.' }
        # Repeat plugin runtime tests with a different existing Node binary if requested.
        if ($NodePath -ne 'node') {
            & $nodeExecutable --test tests/core.test.mjs tests/sdk.test.mjs tests/device-settings.test.mjs
            if ($LASTEXITCODE -ne 0) { throw 'Selected runtime tests failed.' }
        }
        & $npmExecutable run validate
        if ($LASTEXITCODE -ne 0) { throw 'Official manifest validation failed.' }
        & $npmExecutable run pack
        if ($LASTEXITCODE -ne 0) { throw 'Official packaging failed.' }
    }
    finally { Pop-Location }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $packagePath = Join-Path $pluginRoot 'dist/com.frogmagical.heosm1.streamDeckPlugin'
    $prefix = 'com.frogmagical.heosm1.sdPlugin/'
    $expected = @('manifest.json','package.json','THIRD_PARTY_NOTICES.txt','bin/plugin.js',
        'imgs/icon.png','imgs/icon@2x.png','layouts/volume.json','layouts/control.json','layouts/nowplaying.json','ui/index.html','ui/inspector.js')
    $sourceManifest = Get-Content (Join-Path $pluginRoot 'plugin/manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($icon in @($sourceManifest.Actions.Icon | Sort-Object -Unique)) {
        $expected += ($icon + '.png'), ($icon + '@2x.png')
    }
    $archive = [System.IO.Compression.ZipFile]::OpenRead($packagePath)
    try {
        $names = @($archive.Entries | ForEach-Object { $_.FullName.Replace('\', '/') })
        if ($names.Count -ne $expected.Count) { throw 'Unexpected package entry count.' }
        foreach ($file in $expected) {
            if (@($names | Where-Object { $_ -ceq ($prefix + $file) }).Count -ne 1) {
                throw "Missing or duplicate package file: $file"
            }
        }
        $manifestEntry = $archive.GetEntry($prefix + 'manifest.json')
        $reader = [System.IO.StreamReader]::new($manifestEntry.Open())
        try { $manifest = $reader.ReadToEnd() | ConvertFrom-Json }
        finally { $reader.Dispose() }
        $sourcePackage = Get-Content (Join-Path $pluginRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($manifest.Version -ne ($sourcePackage.version + '.0')) { throw 'Package version mismatch.' }
    }
    finally { $archive.Dispose() }
    $report = [pscustomobject]@{
        Status='passed'
        TimestampUtc=(Get-Date).ToUniversalTime().ToString('o')
        Version=$manifest.Version
        Package='com.frogmagical.heosm1.streamDeckPlugin'
        Sha256=(Get-FileHash -LiteralPath $packagePath -Algorithm SHA256).Hash
        PackageFiles=$expected.Count
        Checks=@('HEOS regressions','plugin types/build/tests','official validation','official packaging','package allowlist','version consistency')
    }
    [System.IO.File]::WriteAllText($reportPath, ($report | ConvertTo-Json -Depth 4), [System.Text.UTF8Encoding]::new($false))
    Write-Host "Offline verification passed. Report: $reportPath"
}
catch {
    [System.IO.File]::WriteAllText($reportPath, '{"Status":"failed"}', [System.Text.UTF8Encoding]::new($false))
    throw
}
finally { Pop-Location }
