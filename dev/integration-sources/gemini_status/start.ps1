# Idempotent Gemini MCP status launcher.
param([switch]$InstallTask)
$ErrorActionPreference='Stop'
$TaskName='Vesper Gemini Bridge'
$Path=$PSCommandPath
$Python=Join-Path $env:LOCALAPPDATA 'Programs\Vesper\runtime\python\python.exe'
$Server=Join-Path (Split-Path -Parent (Split-Path -Parent $Path)) 'gemini_full\server.py'
$Logs=Join-Path $env:LOCALAPPDATA 'vesper\logs'
New-Item -ItemType Directory -Force -Path $Logs | Out-Null
function Record([string]$m) {
    Add-Content -Path (Join-Path $Logs 'gemini-bridge-start.log') -Value ("{0} {1}" -f (Get-Date -Format s),$m)
}
function Health([string]$url) {
    try {
        $r=Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3
        return $r.StatusCode -eq 200
    } catch { return $false }
}
if ($InstallTask) {
    $user=[Security.Principal.WindowsIdentity]::GetCurrent().Name
    $arguments='-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $Path + '"'
    $action=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments
    $trigger=New-ScheduledTaskTrigger -AtLogOn -User $user
    $principal=New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    $settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -StartWhenAvailable
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
    Write-Output ('SCHEDULED_TASK_CREATED ' + $TaskName)
    exit 0
}
if (-not (Test-Path $Python) -or -not (Test-Path $Server)) { Record 'Missing bridge files';exit 1 }
if (-not (Health 'http://127.0.0.1:18003/health')) {
    $args='"' + $Server + '"'
    Start-Process -FilePath $Python -ArgumentList $args -WorkingDirectory (Split-Path $Server) -WindowStyle Hidden -RedirectStandardOutput (Join-Path $Logs 'gemini-full.out.log') -RedirectStandardError (Join-Path $Logs 'gemini-full.err.log') | Out-Null
    for ($i=0;$i -lt 20;$i++) {
        if (Health 'http://127.0.0.1:18003/health') {break}
        Start-Sleep -Milliseconds 500
    }
}
if (-not (Health 'http://127.0.0.1:18003/health')) { Record 'Bridge health check failed';exit 1 }
Record 'Gemini bridge ready'
& (Join-Path $env:SystemRoot 'System32\wsl.exe') -d Debian -- bash /home/deml-lap/workspace/app-base/mcp-control.sh start 2>&1 |
    ForEach-Object { Record ([string]$_) }
Record 'Gemini tunnel start attempted'
