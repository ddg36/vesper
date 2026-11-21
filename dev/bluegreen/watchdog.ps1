param()
# Legacy Linux/WSL-only watchdog, retained for future Linux deployments.
# It must not restart Debian on the native Windows runtime by default.
# Only manages releases recorded by tmp/dev-runtime/bluegreen/state.json.
$ErrorActionPreference = 'Stop'
if ($env:VESPER_ENABLE_LINUX_WSL -ne '1') { exit 0 }
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$runtime = Join-Path $root 'tmp\dev-runtime\bluegreen'
$state = Join-Path $runtime 'state.json'
$log = Join-Path $runtime 'watchdog.log'
$mutex = New-Object System.Threading.Mutex($false, 'Local\VesperBlueGreenWatchdog')
if (-not $mutex.WaitOne(0)) { exit 0 }
function Record([string]$message) {
  Add-Content -Path $log -Value ("{0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $message)
}
function Healthy {
  try {
    $r = Invoke-RestMethod -Uri 'http://127.0.0.1:7780/__vesper/deploy/status' -TimeoutSec 4
    if (-not $r.active -or -not (Test-Path $state)) { return $false }
    $expected = Get-Content -Raw $state | ConvertFrom-Json
    if ($r.active -ne $expected.active) { return $false }
    $health = Invoke-RestMethod -Uri 'http://127.0.0.1:7780/health' -TimeoutSec 4
    return $health.status -eq 'ok'
  } catch { return $false }
}
try {
  Record 'Blue/green watchdog started.'
  $lastAttempt = [datetime]::MinValue
  while (Test-Path $state) {
    if (-not (Healthy)) {
      # Do not spawn repeated recovery jobs or compete with deployments.
      if (((Get-Date) - $lastAttempt).TotalSeconds -ge 30 -and -not (Test-Path (Join-Path $runtime 'deployment.lock'))) {
        $lastAttempt = Get-Date
        Record 'Managed service unhealthy; attempting owned-process recovery.'
        try {
          $output = & node.exe (Join-Path $PSScriptRoot 'manage.mjs') proxy-start 2>&1 | Out-String
          Record ($output.Trim())
          if ($LASTEXITCODE -ne 0) { Record "Recovery exit code: $LASTEXITCODE" }
        } catch { Record ("Recovery exception: {0}" -f $_.Exception.Message) }
      }
    }
    Start-Sleep -Seconds 5
  }
  Record 'Deployment state removed; watchdog ending.'
} finally {
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}
