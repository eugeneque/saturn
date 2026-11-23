'use strict';
// «Сейчас играет»: системные медиа-сессии Windows (SMTC) — Spotify, Яндекс Музыка, Apple Music, вкладки браузеров.
// В отличие от macOS не нужен обходной мост: WinRT доступен из Windows PowerShell. Скрипт живёт отдельным процессом,
// стримит состояние JSON-строками, команды (пауза, следующий трек) принимает в stdin — как MusicHub.swift.
const { spawn } = require('node:child_process');

const MUSIC_APPS = ['spotify', 'yandex', 'яндекс', 'applemusic', 'apple music', 'itunes', 'vk', 'deezer', 'tidal', 'amazon music', 'youtubemusic', 'ytmusic', 'foobar', 'aimp', 'musicbee', 'winamp'];
const BROWSERS = ['chrome', 'msedge', 'firefox', 'brave', 'vivaldi', 'opera', 'browser', 'arc', 'yandexbrowser'];
const VIDEO_APPS = ['vlc', 'mpv', 'potplayer', 'mpc-hc', 'video.ui', 'zunevideo', 'kodi', 'netflix'];

/**
 * music — играет музыкальный сервис (Artifact надевает наушники); video — ролик в браузере или плеере (Artifact смотрит с попкорном).
 * Вкладка YouTube Music/Яндекс Музыки в браузере остаётся музыкой — по названию источника или заголовку.
 */
function classifySource(sourceApp = '', title = '', artist = '') {
  const s = sourceApp.toLowerCase();
  const hay = `${title} ${artist}`.toLowerCase();
  if (MUSIC_APPS.some((a) => s.includes(a))) return 'music';
  if (VIDEO_APPS.some((a) => s.includes(a))) return 'video';
  if (BROWSERS.some((b) => s.includes(b))) {
    if (/music\.yandex|youtube music|музыка|spotify|vk музыка/.test(hay)) return 'music';
    return 'video';
  }
  return 'music';
}

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + "`" + String.raw`1' })[0]
function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); [void]$task.Wait(-1); $task.Result }
[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$stdin = [Console]::In
$read = $stdin.ReadLineAsync()
$lastKey = ''; $cover = ''; $coverKey = ''; $last = ''
while ($true) {
  $s = $mgr.GetCurrentSession()
  if ($read.IsCompleted) {
    $cmd = $read.Result
    if ($null -eq $cmd) { break }
    if ($s) {
      switch ($cmd.Trim()) {
        'toggle' { [void]$s.TryTogglePlayPauseAsync() }
        'play' { [void]$s.TryPlayAsync() }
        'pause' { [void]$s.TryPauseAsync() }
        'next' { [void]$s.TrySkipNextAsync() }
        'previous' { [void]$s.TrySkipPreviousAsync() }
      }
    }
    $read = $stdin.ReadLineAsync()
  }
  $out = $null
  if ($s) {
    try {
      $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
      $info = $s.GetPlaybackInfo(); $tl = $s.GetTimelineProperties()
      $key = $s.SourceAppUserModelId + '|' + $p.Title + '|' + $p.Artist
      if ($key -ne $coverKey) {
        $coverKey = $key; $cover = ''
        if ($p.Thumbnail) {
          try {
            $st = Await ($p.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
            $rd = [Windows.Storage.Streams.DataReader]::new($st.GetInputStreamAt(0))
            [void](Await ($rd.LoadAsync([uint32]$st.Size)) ([uint32]))
            $bytes = New-Object byte[] $st.Size; $rd.ReadBytes($bytes)
            $cover = 'data:' + $st.ContentType + ';base64,' + [Convert]::ToBase64String($bytes)
          } catch { $cover = '' }
        }
      }
      $out = [ordered]@{ playing = ($info.PlaybackStatus.ToString() -eq 'Playing'); app = $s.SourceAppUserModelId; title = $p.Title; artist = $p.Artist;
        album = $p.AlbumTitle; position = [math]::Round($tl.Position.TotalSeconds); duration = [math]::Round($tl.EndTime.TotalSeconds); cover = $cover }
    } catch { $out = $null }
  }
  $line = if ($out) { $out | ConvertTo-Json -Compress } else { 'null' }
  if ($line -ne $last) { $last = $line; [Console]::Out.WriteLine($line); [Console]::Out.Flush() }
  Start-Sleep -Milliseconds 700
}
`;

class MediaWatcher {
  constructor(onState) { this.onState = onState; this.proc = null; this.buf = ''; this.stopped = false; this.retry = 0; }

  start() {
    if (process.platform !== 'win32') return;
    this.stopped = false;
    const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
    this.proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (d) => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
        if (!line) continue;
        this.retry = 0;
        try { this.#emit(JSON.parse(line)); } catch { /* обрыв строки */ }
      }
    });
    this.proc.on('exit', () => {
      this.proc = null;
      if (this.stopped) return;
      this.onState(null);
      setTimeout(() => this.start(), Math.min(60000, 2000 * 2 ** this.retry++));
    });
    this.proc.stdin.on('error', () => { /* процесс уже завершён */ });
  }

  #emit(raw) {
    if (!raw || !raw.title) return this.onState(null);
    this.onState({ ...raw, kind: classifySource(raw.app, raw.title, raw.artist), source: sourceName(raw.app) });
  }

  command(name) {
    if (['toggle', 'play', 'pause', 'next', 'previous'].includes(name)) this.proc?.stdin.write(name + '\n');
  }

  stop() { this.stopped = true; try { this.proc?.stdin.end(); this.proc?.kill(); } catch { /* уже нет */ } }
}

function sourceName(app = '') {
  const s = app.toLowerCase();
  if (s.includes('spotify')) return 'Spotify';
  if (s.includes('yandex') || s.includes('яндекс')) return s.includes('browser') ? 'Яндекс Браузер' : 'Яндекс Музыка';
  if (s.includes('applemusic') || s.includes('itunes')) return 'Apple Music';
  if (s.includes('chrome')) return 'Chrome';
  if (s.includes('msedge')) return 'Edge';
  if (s.includes('firefox')) return 'Firefox';
  if (s.includes('vlc')) return 'VLC';
  return app.replace(/\.exe$/i, '').split(/[!.]/).pop() || 'Плеер';
}

module.exports = { MediaWatcher, classifySource, sourceName, SCRIPT };
