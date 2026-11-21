@echo off
setlocal EnableExtensions
for %%I in ("%~dp0..") do set "ROOT=%%~fI"
set "WSL_DISTRO=Debian"
set "BACKEND_URL=http://127.0.0.1:7780/health"
set "FRONTEND_URL=http://127.0.0.1:1420/"
set "BACKEND_STATUS=%ROOT%\users\development\logs\backend-exit.status"
set "BACKEND_LOG=%ROOT%\users\development\logs\backend.stdout.log"
set "NO_BROWSER=0"
if /I "%~1"=="--no-browser" set "NO_BROWSER=1"

rem The unified desktop on :7785 may be running while the legacy :7780
rem blue/green proxy is down. Do not block the live-edit UI on legacy Rust.
rem This is a deliberate development fallback, never a backend replacement.
powershell.exe -NoProfile -Command "try { $old=Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 'http://127.0.0.1:7780/health'; if ($old.StatusCode -eq 200) { exit 1 } } catch {}; try { $new=Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://127.0.0.1:7785/health'; if ($new.StatusCode -eq 200) { exit 0 } } catch {}; exit 1" >nul 2>&1
if not errorlevel 1 goto UNIFIED_VITE

rem Windows-native default: never start Debian/WSL as a fallback. This legacy
rem Linux development bridge is retained for a future Linux port and must be
rem explicitly requested with VESPER_ENABLE_LINUX_WSL=1.
if /I "%VESPER_ENABLE_LINUX_WSL%"=="1" goto LINUX_WSL_LEGACY
powershell.exe -NoProfile -Command "try { $ui=Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 '%FRONTEND_URL%'; $api=Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 '%BACKEND_URL%'; if ($ui.StatusCode -eq 200 -and $api.StatusCode -eq 200) { exit 0 } } catch {}; exit 1" >nul 2>&1
if not errorlevel 1 goto WINDOWS_ALREADY_RUNNING
echo ERROR: No native Vesper backend is ready on :7785 or an existing dev UI on :7780/:1420.
echo Start the installed Windows Vesper.exe. The legacy Debian backend is disabled by default.
echo Linux/WSL development is preserved: set VESPER_ENABLE_LINUX_WSL=1 explicitly to use it.
exit /b 1

:LINUX_WSL_LEGACY
rem Linux/WSL-only historical development flow below. Never reached by Windows default.
rem Managed installs must validate the deploy proxy, not merely a legacy /health.
if exist "%ROOT%\tmp\dev-runtime\bluegreen\state.json" goto MANAGED_START
rem Fast path: double-clicking start.bat must OPEN Vesper even when both
rem services were already started by a previous run. Avoid a slow WSL check.
powershell.exe -NoProfile -Command "try { $ui=Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 '%FRONTEND_URL%'; $api=Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 '%BACKEND_URL%'; if ($ui.StatusCode -eq 200 -and $api.StatusCode -eq 200) { exit 0 } } catch {}; exit 1" >nul 2>&1
if not errorlevel 1 goto OPEN_RUNNING

:MANAGED_START
if exist "%ROOT%\tmp\dev-runtime\bluegreen\state.json" (
  where node >nul 2>&1 || (echo ERROR: Node.js is missing. & exit /b 1)
  node "%ROOT%\dev\bluegreen\manage.mjs" proxy-start
  if errorlevel 1 (
    echo ERROR: Blue/green recovery refused. Do not launch an unmanaged Rust backend.
    exit /b 1
  )
)

echo == Vesper development launcher (Debian WSL2 + Windows Vite) ==
where node >nul 2>&1 || (echo ERROR: Node.js is missing on Windows. & exit /b 1)
where npm >nul 2>&1 || (echo ERROR: npm is missing on Windows. & exit /b 1)
where wsl.exe >nul 2>&1 || (echo ERROR: WSL2 is not available. & exit /b 1)
rem Ejecutar la validacion desde el MISMO script usado para arrancar Rust.
rem bash -lc puede no cargar ~/.cargo/bin en el PATH segun como inicia WSL.
rem WSL recibe comillas literales en -d/--cd desde cmd.exe en este host.
rem Usar el cwd de cmd y el nombre de distro sin comillas evita ambos fallos.
pushd "%ROOT%\dev" || exit /b 1
wsl.exe -d %WSL_DISTRO% -- bash ./start-backend-bridge.sh --check
set "BACKEND_CHECK_ERROR=%ERRORLEVEL%"
popd
if not "%BACKEND_CHECK_ERROR%"=="0" (
  echo ERROR: Debian WSL2 no pudo preparar el backend Rust.
  echo Comprueba dev\start-backend-bridge.sh y la instalacion de Cargo.
  exit /b 1
)

pushd "%ROOT%\dev" || exit /b 1
if not exist "node_modules\vite\package.json" (
  call npm install || (popd & exit /b 1)
)
if not exist "%ROOT%\ui\node_modules\preact" (
  if exist "%ROOT%\ui\node_modules" (
    echo ERROR: ui\node_modules exists but Preact is missing. Resolve dependencies manually.
    popd
    exit /b 1
  )
  mklink /J "%ROOT%\ui\node_modules" "%ROOT%\dev\node_modules" >nul || (echo ERROR: Cannot link UI dependencies. & popd & exit /b 1)
)
popd

powershell.exe -NoProfile -Command "try { $r=Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 '%BACKEND_URL%'; if ($r.StatusCode -eq 200) { exit 0 } } catch {}; exit 1" >nul 2>&1
if errorlevel 1 if exist "%ROOT%\tmp\dev-runtime\bluegreen\state.json" (
  echo Restoring managed Vesper release and proxy instead of cargo run...
  node "%ROOT%\dev\bluegreen\manage.mjs" proxy-start
  if errorlevel 1 (
    echo ERROR: Managed Vesper recovery failed. Not starting a conflicting cargo backend.
    exit /b 1
  )
)
powershell.exe -NoProfile -Command "try { $r=Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 '%BACKEND_URL%'; if ($r.StatusCode -eq 200) { exit 0 } } catch {}; exit 1" >nul 2>&1
if errorlevel 1 (
  if exist "%ROOT%\tmp\dev-runtime\bluegreen\state.json" (
    echo ERROR: Blue/green proxy is unhealthy. Refusing legacy cargo run.
    exit /b 1
  )
  echo Starting Rust backend in Debian WSL2 using cargo run...
  if not exist "%ROOT%\users\development\logs" mkdir "%ROOT%\users\development\logs"
  if exist "%BACKEND_STATUS%" del /q "%BACKEND_STATUS%"
  rem No depender del cwd ni del PATH de una consola login/no-login.
  rem La ventana permanece abierta si cargo falla y el log conserva el error.
  start "vesper backend - Debian WSL2" /D "%ROOT%\dev" cmd /k wsl.exe -d %WSL_DISTRO% -- bash ./start-backend-bridge.sh
  if errorlevel 1 (echo ERROR: Could not open the WSL2 backend window. & exit /b 1)
) else (
  echo Backend already responding on port 7780.
)

echo Waiting for backend health check (up to 10 minutes for a cold Rust build)...
powershell.exe -NoProfile -Command "$url='%BACKEND_URL%'; $status='%BACKEND_STATUS%'; for($i=0;$i -lt 300;$i++){try{$r=Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 $url;if($r.StatusCode -eq 200){exit 0}}catch{};if(Test-Path -LiteralPath $status){Write-Host 'ERROR: Rust backend exited before becoming healthy:';Get-Content -LiteralPath $status;exit 2};Start-Sleep -Seconds 2};exit 1"
if errorlevel 1 (
  echo ERROR: Backend did not become healthy on port 7780.
  echo Check the backend window and this log:
  echo   "%BACKEND_LOG%"
  echo The frontend was NOT started because API requests would fail.
  exit /b 1
)

echo Starting MCP gateway + ngrok tunnel (Debian WSL2)...
wsl.exe -d %WSL_DISTRO% -- bash /mnt/c/Users/Administrator/Downloads/core_instruction/vesper/dev/integration-sources/mcp-gateway/mcp-control.sh start
if errorlevel 1 (
  echo WARNING: MCP gateway/ngrok could not start. Vesper will continue without it.
)

if exist "%ROOT%\tmp\dev-runtime\bluegreen\state.json" (
  start "vesper bluegreen watchdog - Windows" /MIN /D "%ROOT%\dev" powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\dev\bluegreen\watchdog.ps1"
)
rem A dedicated watchdog owns Vite, checks HTTP health and restores it on crashes.
rem A named mutex prevents duplicate watchdogs, including on repeated launches.
start "vesper vite watchdog - Windows" /MIN /D "%ROOT%\dev" powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\dev\vite-watchdog.ps1"
echo Waiting for Vite frontend on port 1420...
powershell.exe -NoProfile -Command "$url='%FRONTEND_URL%'; for($i=0;$i -lt 30;$i++){try{$r=Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 $url;if($r.StatusCode -eq 200){exit 0}}catch{};Start-Sleep -Seconds 2};exit 1"
if errorlevel 1 (
  echo ERROR: Frontend is not responding. Check the "vesper vite - Windows" window.
  exit /b 1
)
echo.
echo Backend healthy: %BACKEND_URL%
echo UI ready: %FRONTEND_URL%
echo Close the backend and Vite windows to stop Vesper.
call :OpenVesper
exit /b %ERRORLEVEL%

:UNIFIED_VITE
rem The unified Rust service is already healthy: start only the live Vite UI.
set "VESPER_API=http://127.0.0.1:7785"
echo Vesper unified on :7785; starting Vite :1420 with HMR.
start "vesper vite watchdog - Windows" /MIN /D "%ROOT%\dev" powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\dev\vite-watchdog.ps1"
powershell.exe -NoProfile -Command "$url='%FRONTEND_URL%'; for($i=0;$i -lt 30;$i++){try{$r=Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 $url;if($r.StatusCode -eq 200){exit 0}}catch{};Start-Sleep -Seconds 2};exit 1"
if errorlevel 1 (
  echo ERROR: Vite :1420 did not respond; inspect users\development\logs\vite-watchdog.log.
  exit /b 1
)
echo Vesper development frontend ready: %FRONTEND_URL%
call :OpenVesper
exit /b %ERRORLEVEL%

:WINDOWS_ALREADY_RUNNING
rem Reuse a healthy existing dev server without starting the legacy WSL MCP.
call :OpenVesper
exit /b %ERRORLEVEL%

:OPEN_RUNNING
rem Linux/WSL-only historical route, opted in via VESPER_ENABLE_LINUX_WSL.
echo Starting MCP gateway + ngrok tunnel (Debian WSL2)...
wsl.exe -d %WSL_DISTRO% -- bash /mnt/c/Users/Administrator/Downloads/core_instruction/vesper/dev/integration-sources/mcp-gateway/mcp-control.sh start
if errorlevel 1 (
  echo WARNING: MCP gateway/ngrok could not start. Vesper will continue without it.
)

if exist "%ROOT%\tmp\dev-runtime\bluegreen\state.json" (
  start "vesper bluegreen watchdog - Windows" /MIN /D "%ROOT%\dev" powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\dev\bluegreen\watchdog.ps1"
)
echo Vesper is already running. Opening the application...
call :OpenVesper
exit /b %ERRORLEVEL%

:OpenVesper
if "%NO_BROWSER%"=="1" (
  echo Vesper is ready at %FRONTEND_URL% - browser opening disabled for test.
  exit /b 0
)
echo Opening Vesper in the default browser: %FRONTEND_URL%
start "" "%FRONTEND_URL%"
if errorlevel 1 (
  echo Default-browser launch failed. Trying Windows Start-Process...
  powershell.exe -NoProfile -Command "Start-Process -FilePath '%FRONTEND_URL%'"
  if errorlevel 1 (
    echo ERROR: Could not open the browser. Open this address manually:
    echo   %FRONTEND_URL%
    exit /b 1
  )
)
exit /b 0
