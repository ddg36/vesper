# Command-mocked tests: never manipulate real processes, tasks or services.
$ErrorActionPreference = 'Stop'
$work = Join-Path $env:TEMP ('vesper-managed-test-' + [guid]::NewGuid().ToString('N'))
$app = Join-Path $work 'app'
$previousData = $env:VESPER_DATA_DIR
$env:VESPER_DATA_DIR = Join-Path $work 'data'
$null = New-Item -ItemType Directory -Path $app,$env:VESPER_DATA_DIR -Force
$global:VesperUninstallFixture = @{}
$global:VesperUninstallFixture.operations = [Collections.Generic.List[string]]::new()
$global:VesperUninstallFixture.tasks = @()
$global:VesperUninstallFixture.services = @()
$global:VesperUninstallFixture.changeTask = $false
$global:VesperUninstallFixture.deleteResult = 0
$checks = 0
function Assert($condition, [string]$message) {
    if (-not $condition) { throw $message }
    $script:checks++
}
function Get-CimInstance {
    param($ClassName, $Filter)
    if ($ClassName -eq 'Win32_Process') { return @() }
    if ($ClassName -eq 'Win32_Service') { return $global:VesperUninstallFixture.services }
    throw "Unexpected CIM read: $ClassName"
}
function Get-ScheduledTask {
    [CmdletBinding()] param($TaskName, $TaskPath)
    if ($TaskName) {
        if ($global:VesperUninstallFixture.changeTask) {
            return [pscustomobject]@{Actions=@([pscustomobject]@{Execute='foreign.exe';Arguments=''})}
        }
        return @($global:VesperUninstallFixture.tasks | Where-Object TaskName -eq $TaskName)
    }
    return $global:VesperUninstallFixture.tasks
}
function Disable-ScheduledTask { param($InputObject) $global:VesperUninstallFixture.operations.Add('disable-task') }
function Enable-ScheduledTask { param($TaskName, $TaskPath) $global:VesperUninstallFixture.operations.Add('restore-task') }
function Set-Service { param($Name, $StartupType) $global:VesperUninstallFixture.operations.Add('service-mode-' + $StartupType) }
function Stop-Service { param($Name) $global:VesperUninstallFixture.operations.Add('stop-service') }
function Get-Service {
    param($Name)
    $service = [pscustomobject]@{}
    $service | Add-Member -MemberType ScriptMethod -Name WaitForStatus -Value { param($state, $timeout) }
    return $service
}
function Unregister-ScheduledTask {
    param($InputObject, $Confirm)
    $global:VesperUninstallFixture.operations.Add('remove-task')
    $global:VesperUninstallFixture.tasks = @($global:VesperUninstallFixture.tasks | Where-Object TaskName -ne $InputObject.TaskName)
}
function Invoke-CimMethod {
    param($InputObject, $MethodName)
    if ($MethodName -ne 'Delete') { throw 'Unexpected CIM mutation' }
    $global:VesperUninstallFixture.operations.Add('remove-service')
    return [pscustomobject]@{ReturnValue=$global:VesperUninstallFixture.deleteResult}
}
function ResetFixture {
    $global:VesperUninstallFixture.operations.Clear()
    $global:VesperUninstallFixture.changeTask = $false
    $global:VesperUninstallFixture.deleteResult = 0
    $global:VesperUninstallFixture.tasks = @([pscustomobject]@{
        TaskName='fixture';TaskPath='\';Settings=[pscustomobject]@{Enabled=$true}
        Actions=@([pscustomobject]@{Execute=(Join-Path $app 'Vesper.exe');Arguments=''})
    })
    $global:VesperUninstallFixture.services = @([pscustomobject]@{
        Name='fixture';PathName=('"' + (Join-Path $app 'service.exe') + '"');StartMode='Manual';State='Stopped'
    })
}
function RunFixture([string]$action = 'Uninstall') {
    & (Join-Path $PSScriptRoot 'scripts\stop-managed.ps1') -InstallDir $app -Action $action -StatePath (Join-Path $work 'state.json')
}
try {
    ResetFixture
    RunFixture
    Assert ($global:VesperUninstallFixture.operations.Contains('remove-task') -and $global:VesperUninstallFixture.operations.Contains('remove-service')) ('Owned startup entries survived uninstall: ' + ($global:VesperUninstallFixture.operations -join ', ') + '; state=' + (Get-Content -LiteralPath (Join-Path $work 'state.json') -Raw))
    Assert (-not $global:VesperUninstallFixture.operations.Contains('restore-task')) 'Uninstall re-enabled autostart'
    Assert ((Get-Content -LiteralPath (Join-Path $work 'state.json') -Raw | ConvertFrom-Json).phase -eq 'uninstalled') 'Uninstall state was not finalized'
    ResetFixture
    $global:VesperUninstallFixture.tasks[0].Actions += [pscustomobject]@{Execute='foreign.exe';Arguments=''}
    $failed = $false
    try { RunFixture } catch { $failed = $_.Exception.Message -like '*shared startup task*' }
    Assert ($failed -and $global:VesperUninstallFixture.operations.Count -eq 0) 'A shared task was modified'
    ResetFixture
    $global:VesperUninstallFixture.changeTask = $true
    $failed = $false
    try { RunFixture } catch { $failed = $_.Exception.Message -like '*changed or shared*' }
    Assert ($failed -and -not $global:VesperUninstallFixture.operations.Contains('remove-task')) 'A changed task was unregistered'
    ResetFixture
    $global:VesperUninstallFixture.deleteResult = 2
    $failed = $false
    try { RunFixture } catch { $failed = $_.Exception.Message -like '*Cannot remove owned service*' }
    Assert $failed 'A failed service deletion was reported as success'
    ResetFixture
    # A historical installer task must be matched by its exact action, not by
    # a broad Vesper* name search. It is obsolete after an uninstall.
    $date = '20261114'
    $oldInstaller = Join-Path $env:USERPROFILE "Downloads\Vesper-Setup-0.6.0-$date-x64.exe"
    $oldLog = Join-Path $env:USERPROFILE "Downloads\vesper-install-$date.log"
    $global:VesperUninstallFixture.tasks = @([pscustomobject]@{
        TaskName="VesperInstall$date";TaskPath='\';Settings=[pscustomobject]@{Enabled=$true}
        Actions=@([pscustomobject]@{Execute=$oldInstaller;Arguments=('/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG="' + $oldLog + '"')})
    })
    $global:VesperUninstallFixture.services = @()
    RunFixture
    Assert ($global:VesperUninstallFixture.operations.Contains('remove-task')) 'Historical Vesper setup task survived uninstall'
    ResetFixture
    $global:VesperUninstallFixture.tasks[0].TaskName = "VesperInstall$date"
    $global:VesperUninstallFixture.tasks[0].Actions[0].Execute = $oldInstaller
    $global:VesperUninstallFixture.tasks[0].Actions[0].Arguments = '/SILENT /OTHER-COMMAND'
    $global:VesperUninstallFixture.services = @()
    RunFixture
    Assert ($global:VesperUninstallFixture.operations.Count -eq 0) 'Changed legacy task was deleted'
    $previousLocalAppData = $env:LOCALAPPDATA
    try {
        # Simulate the default install path left by an old 0.6.x installation.
        # Never write to or remove the developer's actual AppData folder.
        $env:LOCALAPPDATA = Join-Path $work 'legacy-appdata'
        $oldExe = Join-Path $env:LOCALAPPDATA 'Programs\Vesper\Vesper.exe'
        ResetFixture
        $global:VesperUninstallFixture.tasks[0].TaskName = 'VesperLaunch20261114'
        $global:VesperUninstallFixture.tasks[0].Actions[0].Execute = $oldExe
        $global:VesperUninstallFixture.services = @()
        RunFixture
        Assert ($global:VesperUninstallFixture.operations.Contains('remove-task')) 'Historical Vesper launcher task survived uninstall'
        ResetFixture
        $global:VesperUninstallFixture.tasks[0].TaskName = 'VesperLaunch20261114'
        $global:VesperUninstallFixture.tasks[0].Actions[0].Execute = $oldExe
        $global:VesperUninstallFixture.services = @()
        New-Item -Path (Split-Path $oldExe) -ItemType Directory -Force | Out-Null
        Set-Content -LiteralPath $oldExe -Value 'another installed Vesper executable'
        RunFixture
        Assert ($global:VesperUninstallFixture.operations.Count -eq 0) 'A task belonging to another surviving installation was removed'
    } finally {
        $env:LOCALAPPDATA = $previousLocalAppData
    }
    ResetFixture
    RunFixture 'Stop'
    Assert (-not $global:VesperUninstallFixture.operations.Contains('remove-task') -and -not $global:VesperUninstallFixture.operations.Contains('remove-service')) 'Explicit Stop removed startup registrations'
    ResetFixture
    $global:VesperUninstallFixture.tasks[0].Actions[0].Execute = Join-Path $work 'other-installation\Vesper.exe'
    $global:VesperUninstallFixture.services[0].PathName = Join-Path $work 'other-installation\service.exe'
    RunFixture
    Assert ($global:VesperUninstallFixture.operations.Count -eq 0) 'Another installation was modified'
    Write-Output "WINDOWS_MANAGED_UNINSTALL_OK checks=$checks"
} finally {
    $env:VESPER_DATA_DIR = $previousData
    Remove-Variable -Name VesperUninstallFixture -Scope Global
    $full = [IO.Path]::GetFullPath($work)
    $temp = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\'
    if (-not $full.StartsWith($temp, [StringComparison]::OrdinalIgnoreCase) -or
        (Split-Path $full -Leaf) -notlike 'vesper-managed-test-*') { throw 'Unsafe fixture cleanup path' }
    Remove-Item -LiteralPath $full -Recurse -Force
}
