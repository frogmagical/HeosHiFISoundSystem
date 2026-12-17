// Now playing on this PC from Windows media sessions (SMTC): title, artist, album, status and artwork.
// Used when the M1 plays a physical input (e.g. optical from this PC), where HEOS has no metadata.
// One hidden PowerShell child polls once a second and prints a JSON line on change; it exits with the plugin.
import { spawn, type ChildProcess } from 'node:child_process';

export type SystemMedia = { title: string; artist: string; album: string; status: string; app: string; image?: string };

const script = (parent: number) => `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
function Await($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); [void]$t.Wait(5000); $t.Result }
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
$ras = [Windows.Storage.Streams.IRandomAccessStream]
$manager = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$last = ''; $track = ''; $image = ''; $tries = 0
while (Get-Process -Id ${parent} -ErrorAction SilentlyContinue) {
  $out = [ordered]@{ title = ''; artist = ''; album = ''; status = ''; app = ''; image = '' }
  try {
    $s = $manager.GetCurrentSession()
    if ($s) {
      $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
      $out.title = [string]$p.Title; $out.artist = [string]$p.Artist; $out.album = [string]$p.AlbumTitle
      $out.status = [string]$s.GetPlaybackInfo().PlaybackStatus; $out.app = [string]$s.SourceAppUserModelId
      $key = "$($out.app)|$($out.title)|$($out.artist)|$($out.album)"
      if ($key -ne $track) { $track = $key; $image = ''; $tries = 0 }
      # Artwork may arrive after the title; retry a few times per track.
      if (-not $image -and $p.Thumbnail -and $tries -lt 3) {
        $tries++
        try {
          $stream = Await ($p.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
          $size = [uint32]$ras.GetProperty('Size').GetValue($stream)
          if ($size -gt 0 -and $size -le 2MB) {
            $reader = [Windows.Storage.Streams.DataReader]::new($ras.GetMethod('GetInputStreamAt').Invoke($stream, @([uint64]0)))
            $null = Await ($reader.LoadAsync($size)) ([uint32]); $bytes = New-Object byte[] $size; $reader.ReadBytes($bytes)
            $image = [Convert]::ToBase64String($bytes)
          }
        } catch { }
      }
      $out.image = $image
    }
  } catch { }
  $json = $out | ConvertTo-Json -Compress
  if ($json -ne $last) { $last = $json; [Console]::Out.WriteLine($json); [Console]::Out.Flush() }
  Start-Sleep -Milliseconds 1000
}`;

// Only JPEG/PNG artwork is passed on, as a data URL.
function artwork(base64: unknown) {
  if (typeof base64 !== 'string') return undefined;
  if (base64.startsWith('/9j/')) return `data:image/jpeg;base64,${base64}`;
  if (base64.startsWith('iVBORw0KGgo')) return `data:image/png;base64,${base64}`;
  return undefined;
}

export class SystemMediaWatcher {
  current: SystemMedia | null = null;
  private child?: ChildProcess;
  private wanted = false;
  private retry?: ReturnType<typeof setTimeout>;
  constructor(private readonly changed: () => void, private readonly failed: (error: unknown) => void) {}
  /** Start or stop polling; stopping clears the current media. */
  watch(on: boolean) {
    this.wanted = on;
    if (on) return this.start();
    clearTimeout(this.retry); this.retry = undefined;
    const child = this.child; this.child = undefined; child?.kill();
    if (this.current) { this.current = null; this.changed(); }
  }
  private start() {
    if (this.child || this.retry || process.platform !== 'win32') return;
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script(process.pid), 'utf16le').toString('base64')], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    let buffer = '';
    child.stdout!.setEncoding('utf8');
    child.stdout!.on('data', (data: string) => {
      buffer += data;
      for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
        const line = buffer.slice(0, i).trim(); buffer = buffer.slice(i + 1);
        if (!line || this.child !== child) continue;
        try {
          const m = JSON.parse(line) as Record<string, unknown>, text = (k: string) => typeof m[k] === 'string' ? m[k] as string : '';
          this.current = text('title') ? { title: text('title'), artist: text('artist'), album: text('album'), status: text('status'), app: text('app'), image: artwork(m.image) } : null;
          this.changed();
        } catch (error) { this.failed(error); }
      }
    });
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', (data: string) => { if (!data.startsWith('#< CLIXML')) this.failed(new Error(data.slice(0, 500))); });
    child.on('error', error => this.failed(error));
    child.on('exit', () => {
      if (this.child !== child) return;
      this.child = undefined;
      if (this.current) { this.current = null; this.changed(); }
      // Unexpected exit: try again later while still wanted.
      if (this.wanted) this.retry = setTimeout(() => { this.retry = undefined; if (this.wanted) this.start(); }, 10000);
    });
  }
}
