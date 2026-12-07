# Daily startup: preserve healthy services, start only missing ones, show their logs.
[CmdletBinding()]
param([switch]$NoBrowser, [switch]$NoWatch)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$runtime = Join-Path $root 'tmp\live-web'
$controller = Join-Path $PSScriptRoot 'live-web.ps1'
$taskName = 'Vesper Live Web Development'
function Get-PortOwner([int]$port) {
    $owners = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
    if ($owners.Count -gt 1) { throw "Multiple owners for port $port; refusing to replace them." }
    if ($owners.Count -eq 1) { return Get-CimInstance Win32_Process -Filter "ProcessId=$($owners[0])" }
}
function Test-Backend {
    $p = Get-PortOwner 7785
    if (-not $p) { return $false }
    $known = @()
    foreach ($file in @('state.json','hotpatch-live.json')) {
        $path = Join-Path $runtime $file
        if (Test-Path -LiteralPath $path) { $known += (Get-Content -LiteralPath $path -Raw | ConvertFrom-Json) }
    }
    $expected = @($known | Where-Object { $_.exe -and [string]::Equals([IO.Path]::GetFullPath($_.exe),$p.ExecutablePath,'OrdinalIgnoreCase') })
    if (-not $expected.Count) { throw "Unexpected backend owner on 7785 (PID $($p.ProcessId)); not stopping it." }
    try {
        $h = Invoke-RestMethod 'http://127.0.0.1:7785/health' -TimeoutSec 3
        if ($h.status -eq 'ok' -and @($expected | Where-Object { $_.version -eq $h.version -and (-not $_.schema -or $_.schema -eq $h.db_schema) }).Count) {
            return $true
        }
    } catch {}
    return $false
}
function Test-Vite {
    $p = Get-PortOwner 1420
    if (-not $p) { return $false }
    $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)"
    if ($p.Name -ine 'node.exe' -or $p.CommandLine.Replace([char]92,[char]47) -notmatch 'vite/bin/vite[.]js' -or $p.CommandLine -notmatch '--strictPort' -or -not $parent -or $parent.CommandLine -notmatch [regex]::Escape((Join-Path $PSScriptRoot 'live-vite.ps1'))) {
        throw "Unexpected Vite owner on 1420 (PID $($p.ProcessId)); not stopping it."
    }
    try {
        $r = Invoke-WebRequest 'http://127.0.0.1:1420/@vite/client' -UseBasicParsing -TimeoutSec 3
        return ($r.StatusCode -eq 200 -and $r.Content -match 'vite')
    } catch { return $false }
}
function Start-BackendController {
    $task = Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue
    if ($task) {
        if (@($task.Actions).Count -ne 1 -or $task.Actions[0].Arguments -notmatch [regex]::Escape($controller)) { throw 'Unexpected controller task owner' }
        if ($task.State -eq 'Running') { Write-Host '[backend] Existing controller is running; waiting for it.'; return }
    }
    $arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "'+$controller+'" -Action Start -NoBrowser'
    $action = New-ScheduledTaskAction -Execute (Join-Path $PSHOME 'powershell.exe') -Argument $arguments -WorkingDirectory $root
    $principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $taskName -TaskPath '\' -Action $action -Principal $principal -Settings $settings -Force | Out-Null
    Start-ScheduledTask -TaskName $taskName -TaskPath '\'
    Write-Host '[backend] Starting verified backend via independent controller.'
}
function Show-Logs {
    Write-Host 'Monitoring logs; Ctrl+C closes only this monitor, not Vesper.'
    $positions = @{}
    $names = @('status.log','backend.stdout.log','backend.stderr.log','vite.stdout.log','vite.stderr.log','watch.stdout.log','watch.stderr.log')
    foreach ($name in $names) {
        $path = Join-Path $runtime $name
        if (Test-Path -LiteralPath $path) {
            $positions[$name] = (Get-Item -LiteralPath $path).Length
            if ($name -eq 'status.log') { Get-Content -LiteralPath $path -Tail 5 | ForEach-Object { Write-Host "[$name] $_" } }
        } else { $positions[$name] = 0 }
    }
    while ($true) {
        foreach ($name in $names) {
            $path = Join-Path $runtime $name
            if (-not (Test-Path -LiteralPath $path)) { continue }
            try {
                $stream = [IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete)
                try {
                    if ($stream.Length -lt $positions[$name]) { $positions[$name] = 0 }
                    $null = $stream.Seek($positions[$name],[IO.SeekOrigin]::Begin)
                    $reader = [IO.StreamReader]::new($stream)
                    try {
                        while (-not $reader.EndOfStream) { Write-Host "[$name] $($reader.ReadLine())" }
                        $positions[$name] = $stream.Position
                    } finally { $reader.Dispose() }
                } finally { $stream.Dispose() }
            } catch { Write-Verbose "Log unavailable: $name" }
        }
        Start-Sleep -Seconds 2
    }
}
Write-Host '== Vesper live development | backend 7785 + Vite 1420 =='
# Serialize decisions, but do not hold this mutex while following logs.
$mutex = [Threading.Mutex]::new($false,'Local\VesperLiveStartupConsole')
$locked = $false
try {
    try { $locked = $mutex.WaitOne(15000) } catch [System.Threading.AbandonedMutexException] { $locked = $true }
    if (-not $locked) { throw 'Another launcher is checking services; retry shortly.' }
    $backend = Test-Backend
    $vite = Test-Vite
    if ($vite) { Write-Host '[vite] 1420 healthy; reusing.' }
    elseif (Get-PortOwner 1420) { Write-Host '[vite] Existing owner not healthy yet; waiting without restarting.' }
    else { Write-Host '[vite] Starting missing service.'; & (Join-Path $PSScriptRoot 'start-live-vite.ps1') }
    # The backend controller also ensures Vite. Wait for its owner first to
    # avoid concurrent registration of the same Vite scheduled task.
    $viteDeadline = (Get-Date).AddSeconds(30)
    while (-not $vite) {
        if ((Get-Date) -ge $viteDeadline) { throw 'Vite did not become healthy; existing processes preserved.' }
        Start-Sleep -Seconds 2
        $vite = Test-Vite
    }
    if ($backend) { Write-Host '[backend] 7785 healthy; reusing.' }
    elseif (Get-PortOwner 7785) { Write-Host '[backend] Existing owner not healthy yet; waiting without restarting.' }
    else { Start-BackendController }
    $deadline = (Get-Date).AddSeconds(100)
    while (-not ($backend -and $vite)) {
        if ((Get-Date) -ge $deadline) { throw "Startup incomplete (backend=$backend vite=$vite). Check $runtime; existing processes were preserved." }
        Start-Sleep -Seconds 2
        $backend = Test-Backend
        $vite = Test-Vite
    }
    & (Join-Path $PSScriptRoot 'start-live-watch.ps1')
    Write-Host '[ready] Both services healthy. No automatic hotpatch promotion or rebuild.'
    if (-not $NoBrowser) { Start-Process 'http://127.0.0.1:1420/' }
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
if (-not $NoWatch) { Show-Logs }
