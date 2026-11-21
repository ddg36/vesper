$ErrorActionPreference = 'Stop'
$Root = 'C:\Users\Administrator\Downloads\core_instruction\aurora'
$Python = Join-Path $Root '.venv-windows\Scripts\python.exe'
$Src = Join-Path $Root 'src'
$Log = Join-Path $Root 'user\logs\mcp-core-restart.log'
$Out = Join-Path $Root 'user\logs\mcp-core-restart-output.log'
Start-Sleep -Seconds 2
try {
  $listener = Get-NetTCPConnection -LocalPort 7779 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($listener) {
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
    if ($p.CommandLine -notmatch 'uvicorn\s+main:app') {
      throw "Port 7779 is occupied by an unexpected process $($listener.OwningProcess)"
    }
    Stop-Process -Id $listener.OwningProcess -Force
    Start-Sleep -Seconds 1
  }
  $env:PYTHONPATH = $Src
  Start-Process -FilePath $Python -ArgumentList @('-m','uvicorn','main:app','--host','127.0.0.1','--port','7779','--no-access-log') -WorkingDirectory $Src -WindowStyle Hidden -RedirectStandardError $Log -RedirectStandardOutput $Out
} catch {
  ($_ | Out-String) | Out-File -FilePath $Log -Append
}
