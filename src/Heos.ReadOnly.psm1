# Windows PowerShell 5.1 / .NET only. No mutating HEOS command is exposed.
Set-StrictMode -Version Latest

function Find-HeosDevice {
    [CmdletBinding()]
    param(
        [ValidateRange(1, 30)][int]$TimeoutSeconds = 4,
        [string[]]$LocalAddress
    )
    if (-not $LocalAddress) {
        $LocalAddress = @(Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } |
            ForEach-Object { $_.IPv4Address.IPAddress } |
            Where-Object { $_ -notmatch '^(127\.|169\.254\.)' })
    }
    if (-not $LocalAddress) { throw 'No IPv4 interface with a default gateway. Specify -LocalAddress.' }
    $found = @{}
    foreach ($address in $LocalAddress) {
        $udp = [System.Net.Sockets.UdpClient]::new([System.Net.IPEndPoint]::new([System.Net.IPAddress]::Parse($address), 0))
        try {
            $udp.Client.ReceiveTimeout = 250
            $udp.Ttl = 2
            $request = "M-SEARCH * HTTP/1.1`r`nHOST: 239.255.255.250:1900`r`nMAN: `"ssdp:discover`"`r`nMX: 2`r`nST: urn:schemas-denon-com:device:ACT-Denon:1`r`n`r`n"
            $bytes = [System.Text.Encoding]::ASCII.GetBytes($request)
            $endpoint = [System.Net.IPEndPoint]::new([System.Net.IPAddress]::Parse('239.255.255.250'), 1900)
            # Two bounded attempts; no subnet scan and no persistent listener.
            $null = $udp.Send($bytes, $bytes.Length, $endpoint)
            $null = $udp.Send($bytes, $bytes.Length, $endpoint)
            $timer = [System.Diagnostics.Stopwatch]::StartNew()
            while ($timer.Elapsed.TotalSeconds -lt $TimeoutSeconds) {
                $remote = [System.Net.IPEndPoint]::new([System.Net.IPAddress]::Any, 0)
                try { $reply = [System.Text.Encoding]::UTF8.GetString($udp.Receive([ref]$remote)) }
                catch [System.Net.Sockets.SocketException] {
                    if ($_.Exception.SocketErrorCode -eq [System.Net.Sockets.SocketError]::TimedOut) { continue }
                    throw
                }
                $headers = @{}
                foreach ($line in ($reply -split "`r?`n")) {
                    if ($line -match '^([^:]+):\s*(.*)$') { $headers[$matches[1].ToUpperInvariant()] = $matches[2] }
                }
                if ($headers['ST'] -ne 'urn:schemas-denon-com:device:ACT-Denon:1') { continue }
                $key = '{0}|{1}' -f $remote.Address, $headers['USN']
                $found[$key] = [pscustomobject]@{
                    Address = $remote.Address.ToString(); LocalAddress = $address
                    Usn = $headers['USN']; Location = $headers['LOCATION']; Server = $headers['SERVER']
                }
            }
        }
        finally { $udp.Dispose() }
    }
    @($found.Values | Sort-Object Address, Usn)
}

function Invoke-HeosReadSession {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$DeviceAddress,
        [ValidateRange(1, 65535)][int]$Port = 1255,
        [ValidateRange(100, 30000)][int]$TimeoutMilliseconds = 4000,
        [string]$ExpectedModel = 'Marantz MODEL M1',
        [string]$PlayerId,
        [string]$ExpectedSerial
    )
    $client = [System.Net.Sockets.TcpClient]::new()
    $records = [System.Collections.Generic.List[object]]::new()
    $reader = $null
    $writer = $null
    try {
        $connect = $client.ConnectAsync($DeviceAddress, $Port)
        if (-not $connect.Wait($TimeoutMilliseconds)) { throw 'TCP connection timed out.' }
        $null = $connect.GetAwaiter().GetResult()
        $stream = $client.GetStream()
        $reader = [System.IO.StreamReader]::new($stream, [System.Text.Encoding]::UTF8, $false, 4096, $true)
        $writer = [System.IO.StreamWriter]::new($stream, [System.Text.UTF8Encoding]::new($false), 4096, $true)
        $writer.NewLine = "`r`n"
        $writer.AutoFlush = $true
        function Read-Command([string]$Command) {
            # Exact allowlist, including numeric pid; never accept arbitrary CLI input.
            if ($Command -notmatch '^(player/get_players|browse/get_music_sources|player/(get_player_info|get_volume|get_mute|get_play_state|get_now_playing_media)\?pid=-?\d+)$') {
                throw 'Command rejected by read-only allowlist.'
            }
            $writer.WriteLine('heos://' + $Command)
            $timer = [System.Diagnostics.Stopwatch]::StartNew()
            while ($timer.ElapsedMilliseconds -lt $TimeoutMilliseconds) {
                $remaining = [Math]::Max(1, $TimeoutMilliseconds - [int]$timer.ElapsedMilliseconds)
                $lineTask = $reader.ReadLineAsync()
                if (-not $lineTask.Wait($remaining)) { throw "Response timeout: $Command" }
                $line = $lineTask.GetAwaiter().GetResult()
                if ($null -eq $line) { throw 'Remote closed the connection.' }
                if ($line.Length -gt 1048576) { throw 'Response exceeded size limit.' }
                if ([string]::IsNullOrWhiteSpace($line)) { continue }
                $response = $line | ConvertFrom-Json -ErrorAction Stop
                if ($response.heos.command -ne ($Command -split '\?')[0]) { continue }
                # A HEOS asynchronous command may first return command under process.
                if ($response.heos.message -match 'command under process') { continue }
                $records.Add([pscustomobject]@{Command=$Command; Response=$response})
                return $response
            }
            throw "Response timeout: $Command"
        }
        $players = Read-Command 'player/get_players'
        if ($players.heos.result -ne 'success') { throw 'get_players failed.' }
        $selected = @($players.payload | Where-Object {
            $_.model -eq $ExpectedModel -and
            ((-not $PlayerId) -or ([string]$_.pid -eq $PlayerId)) -and
            ((-not $ExpectedSerial) -or ([string]$_.serial -eq $ExpectedSerial))
        })
        if ($selected.Count -ne 1) { throw 'Expected exactly one matching player; use model, player ID and serial to disambiguate.' }
        $selectedId = [string]$selected[0].pid
        if ($selectedId -notmatch '^-?\d+$') { throw 'Invalid player ID returned by device.' }
        foreach ($name in @('get_player_info','get_volume','get_mute','get_play_state','get_now_playing_media')) {
            $null = Read-Command "player/${name}?pid=$selectedId"
        }
        $null = Read-Command 'browse/get_music_sources'
        [pscustomobject]@{
            Address=$DeviceAddress; TcpConnected=$true; Player=$selected[0]
            Successful=(@($records | Where-Object { $_.Response.heos.result -ne 'success' }).Count -eq 0)
            Commands=$records.ToArray(); Error=$null
        }
    }
    catch {
        [pscustomobject]@{
            Address=$DeviceAddress; TcpConnected=$client.Connected; Player=$null
            Successful=$false; Commands=$records.ToArray(); Error=$_.Exception.Message
        }
    }
    finally {
        if ($writer) { $writer.Dispose() }
        if ($reader) { $reader.Dispose() }
        $client.Dispose()
    }
}

Export-ModuleMember -Function Find-HeosDevice, Invoke-HeosReadSession
