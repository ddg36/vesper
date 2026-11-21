# Starts Aurora on Windows without affecting an already listening instance.
# Vesper's Rust integration service calls this from native Windows or Debian WSL.
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
if (Test-Path -LiteralPath (Join-Path $Root '.vesper-maintenance.json')) { exit 0 }
$Staged = Join-Path $Root 'sidecars\aurora'
$Legacy = Join-Path (Split-Path -Parent $Root) 'aurora'
if (-not (Test-Path -LiteralPath $Staged)) {
    $repository = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..\..'))
    $Root = $repository
    $Staged = Join-Path $repository 'dev\integration-sources\aurora'
    $Legacy = Join-Path (Split-Path -Parent $repository) 'aurora'
}
$Python = $env:VESPER_AURORA_PYTHON
$AuroraRoot = $Staged
$Port = if (Test-Path (Join-Path $Root 'runtime\python\python.exe')) { 17779 } else { 7779 }
if ($env:VESPER_AURORA_PORT -match '^[0-9]{1,5}$') {
    $Port = [int]$env:VESPER_AURORA_PORT
    if ($Port -lt 1024 -or $Port -gt 65535) { throw 'invalid VESPER_AURORA_PORT' }
}

if ([string]::IsNullOrWhiteSpace($Python)) {
    foreach ($Candidate in @(
        (Join-Path $Root 'runtime\python\python.exe'),
        (Join-Path $Staged '.venv-windows\Scripts\python.exe'),
        (Join-Path $Staged '.venv\Scripts\python.exe'),
        (Join-Path $Legacy '.venv-windows\Scripts\python.exe')
    )) {
        if (Test-Path -LiteralPath $Candidate -PathType Leaf) {
            $Python = $Candidate
            break
        }
    }
}
if (-not $Python -or -not (Test-Path -LiteralPath $Python -PathType Leaf)) {
    [Console]::Error.WriteLine('integrations.aurora_python_missing')
    exit 2
}
if (-not (Test-Path -LiteralPath (Join-Path $Staged 'src\main.py') -PathType Leaf)) {
    [Console]::Error.WriteLine('integrations.aurora_sources_missing')
    exit 3
}

# Existing developer installation owns its current data and browser-extension
# identity; do not silently move those sessions to a fresh directory.
if (($Python -like "$Legacy\*") -and (Test-Path (Join-Path $Legacy 'src\main.py'))) {
    $AuroraRoot = $Legacy
}

try {
    $response = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "http://127.0.0.1:$Port/health"
    if ($response.StatusCode -eq 200) {
        Write-Output 'Aurora already running'
        exit 0
    }
} catch {}

if ($Python -eq (Join-Path $Root 'runtime\python\python.exe')) {
    $bundledNode = Join-Path $Root 'runtime\pi\node.exe'
    if (Test-Path -LiteralPath $bundledNode -PathType Leaf) {
        $env:VESPER_NODE_BIN = $bundledNode
        $env:PATH = (Split-Path -Parent $bundledNode) + ';' + $env:PATH
    }
    # Each installed machine owns private state in its Windows profile.
    $dataRoot = if ($env:VESPER_DATA_DIR) { $env:VESPER_DATA_DIR } else { Join-Path $env:LOCALAPPDATA 'vesper' }
    $data = Join-Path $dataRoot 'aurora'
    $env:AURORA_USER_DIR = Join-Path $data 'user'
    $env:AURORA_STATE_DIR = Join-Path $data 'state'
}
$args = "-I -B -m uvicorn main:app --app-dir src --host 127.0.0.1 --port $Port --no-access-log"
$process = Start-Process -FilePath $Python -WorkingDirectory $AuroraRoot -ArgumentList $args -WindowStyle Hidden -PassThru
if (-not $process -or $process.HasExited) {
    [Console]::Error.WriteLine('integrations.aurora_launch_failed')
    exit 4
}
Write-Output ('Started Aurora PID ' + $process.Id)
