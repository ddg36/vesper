# Vesper Unified controller: starts and supervises the native Windows backend.
[CmdletBinding()]
param(
    [ValidateSet('Start','Stop','Restart','Status','Supervise','InstallAutostart','UninstallAutostart')]
    [string]$Action = 'Status',
    [switch]$WithOriginalAurora,
    [int]$ReadyTimeoutSec = 60,
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\Vesper')
)
$ErrorActionPreference = 'Stop'
$Install = [IO.Path]::GetFullPath($InstallDir)
$Exe = Join-Path $Install 'Vesper.exe'
$TaskName = 'Vesper Unified'
$Maintenance = Join-Path $Install '.vesper-maintenance.json'
$Base = if ($env:VESPER_ADDR) { "http://$env:VESPER_ADDR" } else { 'http://127.0.0.1:7785' }
$Arguments = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Action Supervise -InstallDir `"$Install`""

function OwnBackend {
    @(Get-CimInstance Win32_Process -Filter "Name='Vesper.exe'" | Where-Object {
        $_.ExecutablePath -and [string]::Equals([IO.Path]::GetFullPath($_.ExecutablePath), $Exe, 'OrdinalIgnoreCase')
    })
}
function BackendHealthy {
    if (-not @(OwnBackend).Count) { return $false }
    try {
        $health = Invoke-RestMethod -Uri "$Base/health" -TimeoutSec 2
        return ($null -ne $health.version)
    } catch { return $false }
}
function LaunchSupervisor {
    if (Test-Path -LiteralPath $Maintenance) { throw 'Installation maintenance in progress' }
    if (-not (Test-Path -LiteralPath $Exe -PathType Leaf)) { throw "Vesper is missing at $Exe" }
    $creation = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
        CommandLine = "powershell.exe $Arguments"
        CurrentDirectory = $Install
    }
    if ($creation.ReturnValue -ne 0) { throw "Cannot start Vesper supervisor ($($creation.ReturnValue))" }
    $deadline = [DateTime]::UtcNow.AddSeconds($ReadyTimeoutSec)
    do {
        if (BackendHealthy) { return }
        Start-Sleep -Seconds 1
    } while ([DateTime]::UtcNow -lt $deadline)
    throw 'Native Vesper did not respond before the startup deadline'
}
function StopManaged {
    $stopper = Join-Path $Install 'tools\stop-managed.ps1'
    if (-not (Test-Path -LiteralPath $stopper -PathType Leaf)) { throw 'Vesper maintenance helper is missing' }
    & $stopper -InstallDir $Install -Action Stop
    if (-not $?) { throw 'Vesper did not stop cleanly' }
}
function Supervise {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $digest = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($Install.ToLowerInvariant())) }
    finally { $sha.Dispose() }
    $created = $false
    $lock = [Threading.Mutex]::new($true, ('Local\VesperUnifiedSupervisor-' + [BitConverter]::ToString($digest).Replace('-','')), [ref]$created)
    if (-not $created) { $lock.Dispose(); return }
    try {
        while (-not (Test-Path -LiteralPath $Maintenance)) {
            if (-not @(OwnBackend).Count) {
                Start-Process -FilePath $Exe -ArgumentList '--headless' -WindowStyle Hidden
            }
            Start-Sleep -Seconds 15
        }
    } finally {
        $lock.ReleaseMutex()
        $lock.Dispose()
    }
}
function OwnTask {
    $task = Get-ScheduledTask -TaskName $TaskName -TaskPath '\' -ErrorAction SilentlyContinue
    if ($task -and (@($task.Actions).Count -ne 1 -or
        $task.Actions[0].Execute -notmatch '(?i)(^|\\)powershell\.exe$' -or
        $task.Actions[0].Arguments -notmatch '(?i)-Action\s+Supervise\b' -or
        $task.Actions[0].Arguments -notmatch [regex]::Escape($Install))) {
        throw "Startup task '$TaskName' belongs to a different command or installation"
    }
    return $task
}

switch ($Action) {
    'Start' { LaunchSupervisor }
    'Stop' { StopManaged }
    'Restart' { StopManaged; LaunchSupervisor }
    'Status' {
        $healthy = BackendHealthy
        [pscustomobject]@{ address = $Base; running = $healthy }
        if (-not $healthy) { exit 1 }
    }
    'Supervise' { Supervise }
    'InstallAutostart' {
        $null = OwnTask
        $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
        $taskAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $Arguments
        $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
        $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
        $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable
        Register-ScheduledTask -TaskName $TaskName -Action $taskAction -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
    }
    'UninstallAutostart' {
        $task = OwnTask
        if ($task) { Unregister-ScheduledTask -InputObject $task -Confirm:$false }
    }
}
