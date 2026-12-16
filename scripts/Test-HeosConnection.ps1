#requires -Version 5.1
<#
.SYNOPSIS
Discover HEOS devices and issue only seven read-only HEOS queries.
.DESCRIPTION
Raw results include private device/network/media information. Default output is
logs/ (ignored by Git). No firewall, registry or amplifier settings are changed.
Config template is a future controller contract; this script uses parameters.
#>
[CmdletBinding()]
param(
    [string]$DeviceAddress,
    [string[]]$LocalAddress,
    [string]$ExpectedModel = 'Marantz MODEL M1',
    [string]$PlayerId,
    [string]$ExpectedSerial,
    [ValidateRange(1, 30)][int]$DiscoverySeconds = 4,
    [ValidateRange(100, 30000)][int]$TimeoutMilliseconds = 4000,
    [string]$OutputPath = (Join-Path $PSScriptRoot '../logs/heos-assessment.local.json')
)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot '../src/Heos.ReadOnly.psm1') -Force
$devices = @()
$sessions = @()
$discoveryError = $null
try { $devices = @(Find-HeosDevice -TimeoutSeconds $DiscoverySeconds -LocalAddress $LocalAddress) }
catch { $discoveryError = $_.Exception.Message }
$targets = @($devices | Select-Object -ExpandProperty Address -Unique)
if ($DeviceAddress) { $targets = @($DeviceAddress) }
foreach ($target in $targets) {
    $sessions += Invoke-HeosReadSession -DeviceAddress $target -ExpectedModel $ExpectedModel -PlayerId $PlayerId -ExpectedSerial $ExpectedSerial -TimeoutMilliseconds $TimeoutMilliseconds
}
$report = [pscustomobject]@{
    Timestamp=(Get-Date).ToUniversalTime().ToString('o')
    DiscoveryError=$discoveryError; Devices=$devices; Sessions=$sessions
}
$fullPath = [System.IO.Path]::GetFullPath($OutputPath)
$null = New-Item -ItemType Directory -Force -Path (Split-Path $fullPath)
$report | ConvertTo-Json -Depth 30 | Set-Content -LiteralPath $fullPath -Encoding UTF8
Write-Host ('Discovered: {0}; queried: {1}; successful: {2}' -f $devices.Count, $sessions.Count, @($sessions | Where-Object Successful).Count)
Write-Host "Private report: $fullPath"
if (@($sessions | Where-Object Successful).Count -eq 0) { exit 1 }
