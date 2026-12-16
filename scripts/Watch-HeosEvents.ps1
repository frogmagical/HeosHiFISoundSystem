#requires -Version 5.1
<#
.SYNOPSIS
Observe HEOS notifications. Never modifies amplifier settings.
.DESCRIPTION
Requires the existing Node.js installation; no packages are installed.
Reads device identity from the ignored local configuration. Raw JSONL is private.
#>
[CmdletBinding()]
param(
    [string]$ConfigPath = (Join-Path $PSScriptRoot '../config/heos.local.json'),
    [string[]]$LocalAddress,
    [ValidateRange(5, 86400)][int]$DurationSeconds = 300,
    [ValidateRange(1, 3600)][int]$HeartbeatSeconds = 30,
    [ValidateRange(5, 3600)][int]$PollSeconds = 60,
    [string]$OutputPath = (Join-Path $PSScriptRoot '../logs/heos-events.local.jsonl'),
    [ValidateRange(0, 3600)][int]$RecycleAfterSeconds = 0
)
$ErrorActionPreference = 'Stop'
$null = Get-Command node -ErrorAction Stop
if (-not $LocalAddress) {
    $LocalAddress = @(Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } |
        ForEach-Object { $_.IPv4Address.IPAddress } | Where-Object { $_ -notmatch '^(127\.|169\.254\.)' })
}
if (-not $LocalAddress) { throw 'No usable IPv4 interface; supply -LocalAddress.' }
$arguments = @(
    (Join-Path $PSScriptRoot 'watch-heos-events.cjs'),
    '--config', [System.IO.Path]::GetFullPath($ConfigPath),
    '--local-addresses', ($LocalAddress -join ','),
    '--duration', $DurationSeconds,
    '--heartbeat', $HeartbeatSeconds,
    '--poll', $PollSeconds,
    '--output', [System.IO.Path]::GetFullPath($OutputPath),
    '--recycle-after', $RecycleAfterSeconds
)
& node @arguments
exit $LASTEXITCODE
