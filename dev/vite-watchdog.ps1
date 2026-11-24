param()
$ErrorActionPreference = 'Stop'
$env:VESPER_API = 'http://127.0.0.1:7780'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$logDir = Join-Path $root '..\users\development\logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir 'vite-watchdog.log'
$mutex = New-Object System.Threading.Mutex($false, 'Local\VesperViteWatchdog')
if (-not $mutex.WaitOne(0)) { exit 0 }
function Record([string]$message) {
  Add-Content -Path $log -Value ("{0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $message)
}
function IsReady {
  try {
    $r = Invoke-WebRequest -Uri 'http://127.0.0.1:1420/' -UseBasicParsing -TimeoutSec 3
    return $r.StatusCode -eq 200
  } catch { return $false }
}
function PortTaken {
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $result = $client.BeginConnect('127.0.0.1', 1420, $null, $null)
    $connected = $result.AsyncWaitHandle.WaitOne(500)
    $client.Close()
    return $connected
  } catch { return $false }
}
$child = $null
try {
  Record 'Watchdog started.'
  while ($true) {
    if ($child -and $child.HasExited) {
      Record ("Vite exited with code {0}." -f $child.ExitCode)
      $child.Dispose()
      $child = $null
    }
    if (-not (IsReady)) {
      if ($child -and -not $child.HasExited) {
        Record 'Vite is running but HTTP is unhealthy; restarting owned process.'
        Stop-Process -Id $child.Id -Force -ErrorAction SilentlyContinue
        $child.WaitForExit(5000) | Out-Null
        $child.Dispose()
        $child = $null
      }
      if (-not (PortTaken)) {
        $stdout = Join-Path $logDir 'vite.stdout.log'
        $stderr = Join-Path $logDir 'vite.stderr.log'
        try {
          $child = Start-Process -FilePath 'node.exe' -WorkingDirectory $root -ArgumentList @('.\node_modules\vite\bin\vite.js', '--config', '.\vite.config.ts', '--host', '127.0.0.1', '--port', '1420') -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden
          Record ("Started Vite PID {0}." -f $child.Id)
        } catch { Record ("Start failed: {0}" -f $_.Exception.Message) }
      } else {
        Record 'Port 1420 is occupied but HTTP is unhealthy; not killing an unowned process.'
      }
    }
    Start-Sleep -Seconds 5
  }
} finally {
  if ($child -and -not $child.HasExited) {
    Stop-Process -Id $child.Id -Force -ErrorAction SilentlyContinue
  }
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}
