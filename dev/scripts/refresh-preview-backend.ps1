# Refresh only the owned development backend on :7780; never touch installed Vesper :7785.
param([switch]$SkipBuild, [switch]$EnsureRunning)
$ErrorActionPreference = 'Stop'
$root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$runtime = Join-Path $root 'tmp\dev-runtime\vesper-live'
$statePath = Join-Path $runtime 'state.json'
$backendDir = Join-Path $runtime 'backend'
$compiled = Join-Path $root 'tmp\build\rust\debug\vesper.exe'
$manifest = Join-Path $root 'app\crate\Cargo.toml'
if (-not (Test-Path -LiteralPath $statePath)) { throw 'Development state missing; refusing to replace a service.' }
$state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
if ($state.backend -ne 'http://127.0.0.1:7780') { throw 'Unexpected development URL.' }
$oldExe = [System.IO.Path]::GetFullPath([string]$state.backend_exe)
$prefix = [System.IO.Path]::GetFullPath($backendDir).TrimEnd('\') + '\'
if (-not $oldExe.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) { throw 'Executable is outside the development runtime.' }
$oldPid = [int]$state.backend_pid
$owner = Get-CimInstance Win32_Process -Filter "ProcessId = $oldPid"
$listener = @(Get-NetTCPConnection -State Listen -LocalPort 7780 -ErrorAction SilentlyContinue)
function Start-Preview([string]$file, [string]$stdout, [string]$stderr) {
    Start-Process -FilePath $file -ArgumentList '--headless' -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
}
function Wait-Healthy([int]$processId, [string]$version) {
    for ($attempt = 0; $attempt -lt 40; $attempt++) {
        if (-not (Get-Process -Id $processId -ErrorAction SilentlyContinue)) { return $false }
        try {
            $health = Invoke-RestMethod 'http://127.0.0.1:7780/health' -TimeoutSec 2
            $bound = @(Get-NetTCPConnection -State Listen -LocalPort 7780 -ErrorAction SilentlyContinue)
            if ($health.status -eq 'ok' -and (-not $version -or $health.version -eq $version) -and $bound.Count -eq 1 -and [int]$bound[0].OwningProcess -eq $processId) { return $true }
        } catch { }
        Start-Sleep -Milliseconds 500
    }
    return $false
}
# The launcher reuses a healthy preview or restores its last known executable.
# It never stops a live backend, builds on every launch, or touches :7785.
if ($EnsureRunning) {
    $mutex = New-Object System.Threading.Mutex($false, 'Local\VesperPreviewStart')
    if (-not $mutex.WaitOne(0)) { throw 'A preview launch is already in progress.' }
    try {
        $listener = @(Get-NetTCPConnection -State Listen -LocalPort 7780 -ErrorAction SilentlyContinue)
        $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
        $oldPid = [int]$state.backend_pid
        $oldExe = [System.IO.Path]::GetFullPath([string]$state.backend_exe)
        if ($state.backend -ne 'http://127.0.0.1:7780' -or -not $oldExe.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid development state.' }
        $owner = Get-CimInstance Win32_Process -Filter "ProcessId = $oldPid"
        $owned = $owner -and $owner.ExecutablePath -and ([System.IO.Path]::GetFullPath([string]$owner.ExecutablePath)).Equals($oldExe, [System.StringComparison]::OrdinalIgnoreCase)
        if ($listener.Count -gt 0) {
            if (-not $owned -or $listener.Count -ne 1 -or [int]$listener[0].OwningProcess -ne $oldPid -or -not (Wait-Healthy $oldPid '')) { throw 'Port 7780 is not serving the healthy recorded preview.' }
            Write-Host "PREVIEW_BACKEND_READY pid=$oldPid url=http://127.0.0.1:7780"
            return
        }
        if ($owned) { throw 'Recorded preview is still running without a listener; refusing a duplicate.' }
        if (-not (Test-Path -LiteralPath $oldExe -PathType Leaf) -or -not (Test-Path -LiteralPath $state.data_dir -PathType Container)) { throw 'Recorded preview executable or data is missing.' }
        $env:VESPER_DATA_DIR = [string]$state.data_dir
        $env:VESPER_ADDR = '127.0.0.1:7780'
        $process = Start-Preview $oldExe (Join-Path $runtime 'relaunch.stdout.log') (Join-Path $runtime 'relaunch.stderr.log')
        try {
            if (-not (Wait-Healthy $process.Id '')) { throw 'Recorded preview failed health verification.' }
            $state.backend_pid = $process.Id
            [System.IO.File]::WriteAllText($statePath, ($state | ConvertTo-Json -Depth 12), (New-Object System.Text.UTF8Encoding($false)))
            Write-Host "PREVIEW_BACKEND_READY pid=$($process.Id) url=http://127.0.0.1:7780"
        } catch {
            if (-not $process.HasExited) { Stop-Process -Id $process.Id -ErrorAction SilentlyContinue }
            throw
        }
    } finally {
        $mutex.ReleaseMutex()
        $mutex.Dispose()
    }
    return
}
if (-not $owner -or -not $owner.ExecutablePath -or -not ([System.IO.Path]::GetFullPath([string]$owner.ExecutablePath)).Equals($oldExe, [System.StringComparison]::OrdinalIgnoreCase) -or $listener.Count -ne 1 -or [int]$listener[0].OwningProcess -ne $oldPid) {
    throw 'Port 7780 is not owned by the recorded development process.'
}
$children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $oldPid")
# conhost.exe is a Windows console transport helper, not an app worker.
# Any other child (Pi, Python, SSH, etc.) still blocks a restart.
$systemConhost = Join-Path $env:WINDIR 'System32\conhost.exe'
$workChildren = @($children | Where-Object {
    $_.Name -ine 'conhost.exe' -or
    -not $_.ExecutablePath -or
    -not ([System.IO.Path]::GetFullPath([string]$_.ExecutablePath)).Equals($systemConhost, [System.StringComparison]::OrdinalIgnoreCase)
})
if ($workChildren.Count -gt 0) { throw 'Development backend has worker processes; unsafe restart refused.' }
if (-not (Test-Path -LiteralPath $state.data_dir -PathType Container)) { throw 'Development data dir not found.' }
if (-not $SkipBuild) {
    & cargo build --locked --manifest-path $manifest
    if ($LASTEXITCODE -ne 0) { throw 'Rust build failed.' }
}
if (-not (Test-Path -LiteralPath $compiled -PathType Leaf)) { throw 'Built backend missing.' }
$match = Select-String -Path $manifest -Pattern '^version = "([^"]+)"' | Select-Object -First 1
$expected = $match.Matches[0].Groups[1].Value
$newExe = Join-Path $backendDir ('vesper-preview-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.exe')
Copy-Item -LiteralPath $compiled -Destination $newExe
$env:VESPER_DATA_DIR = [string]$state.data_dir
$env:VESPER_ADDR = '127.0.0.1:7780'
$stoppedOld = $false
$newProcess = $null
try {
    Stop-Process -Id $oldPid -ErrorAction Stop
    $stoppedOld = $true
    for ($attempt = 0; $attempt -lt 40; $attempt++) {
        if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Milliseconds 250
    }
    if (Get-Process -Id $oldPid -ErrorAction SilentlyContinue) { throw 'Old development process did not exit.' }
    $newProcess = Start-Preview $newExe (Join-Path $runtime 'preview.stdout.log') (Join-Path $runtime 'preview.stderr.log')
    if (-not (Wait-Healthy $newProcess.Id $expected)) { throw 'New backend failed health/version verification.' }
    $state.backend_pid = $newProcess.Id
    $state.backend_exe = $newExe
    [System.IO.File]::WriteAllText($statePath, ($state | ConvertTo-Json -Depth 12), (New-Object System.Text.UTF8Encoding($false)))
    # Retain the running image and one previous preview image for recovery, not a growing cache.
    Get-ChildItem -LiteralPath $backendDir -Filter 'vesper-preview-*.exe' -File |
        Sort-Object LastWriteTime -Descending | Select-Object -Skip 2 |
        ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue }
    Write-Host ("PREVIEW_BACKEND_READY pid={0} version={1} url=http://127.0.0.1:7780" -f $newProcess.Id, $expected)
} catch {
    $failure = $_
    if ($newProcess -and (Get-Process -Id $newProcess.Id -ErrorAction SilentlyContinue)) { Stop-Process -Id $newProcess.Id -ErrorAction SilentlyContinue }
    if ($stoppedOld -and -not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) {
        $recovery = Start-Preview $oldExe (Join-Path $runtime 'preview-rollback.stdout.log') (Join-Path $runtime 'preview-rollback.stderr.log')
        $state.backend_pid = $recovery.Id
        [System.IO.File]::WriteAllText($statePath, ($state | ConvertTo-Json -Depth 12), (New-Object System.Text.UTF8Encoding($false)))
        Write-Warning ("Old development backend restored as PID {0}" -f $recovery.Id)
    }
    throw $failure
}
