@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

for %%I in ("%~dp0..") do set "AURORA_DIR=%%~fI"
set "VENV=%AURORA_DIR%\.venv-windows"
set "VENV_PYTHON=%VENV%\Scripts\python.exe"

:: ── Python ───────────────────────────────────────────────────────────────────
where python >nul 2>&1 || where python3 >nul 2>&1 || (
    echo [ERROR] Python no encontrado en PATH.
    echo         Instala Python desde https://python.org
    pause & exit /b 1
)
:: VENV_PYTHON ya quedo fijado arriba. Dentro de un bloque if(...)else(...) cmd
:: expande TODOS los %VAR% al parsear el bloque completo, antes de ejecutar la
:: primera linea: un "set" aca adentro no seria visible para el pip de abajo.
if not exist "%VENV%\Scripts\python.exe" (
    echo Creando entorno virtual...
    python -m venv "%VENV%" || python3 -m venv "%VENV%"
    if not exist "%VENV%\Scripts\python.exe" (
        echo [ERROR] No se pudo crear el entorno virtual en "%VENV%".
        pause & exit /b 1
    )
)

:: ── Dependencias ─────────────────────────────────────────────────────────────
set "REQ_STAMP=%VENV%\.requirements.sha256"
set "REQ_HASH="
for /f "skip=1 delims=" %%H in ('certutil -hashfile "%AURORA_DIR%\requirements.txt" SHA256 ^| findstr /v "CertUtil"') do if not defined REQ_HASH set "REQ_HASH=%%H"
set "INSTALLED_HASH="
if exist "%REQ_STAMP%" set /p INSTALLED_HASH=<"%REQ_STAMP%"

if /i not "%REQ_HASH%"=="%INSTALLED_HASH%" (
    echo Instalando o actualizando dependencias...
    "%VENV_PYTHON%" -m pip install --upgrade pip
    "%VENV_PYTHON%" -m pip install -r "%AURORA_DIR%\requirements.txt" || (
        echo [ERROR] Fallo instalando dependencias.
        pause & exit /b 1
    )
    >"%REQ_STAMP%" echo %REQ_HASH%
) else (
    echo Dependencias verificadas; requirements.txt no cambio.
)

:: ── Node.js (opcional — necesario para las tools de Pi) ──────────────────────
where node >nul 2>&1 || where bun >nul 2>&1
if errorlevel 1 (
    echo.
    echo [AVISO] Node.js no encontrado en PATH.
    echo         Las tools de Pi no estaran disponibles.
    echo         Instala Node.js desde https://nodejs.org y reinicia.
    echo.
) else (
    for /f "tokens=*" %%V in ('node --version 2^>nul') do echo [OK] Node.js %%V
)

:: ── Puerto libre ─────────────────────────────────────────────────────────────
:: Sin este chequeo, lanzar start.bat dos veces dejaba un uvicorn huerfano: el
:: segundo no puede bindear 7779, imprime el error entre el ruido del arranque y
:: queda como proceso vivo sin servir nada. Confirmado en vivo: dos python.exe
:: con main:app, el del venv con 0.00s de CPU y sin ser padre de ningun worker,
:: mientras el server real seguia siendo el del arranque anterior -- editabas
:: codigo, reiniciabas "el" server y seguia corriendo el viejo.
for /f "tokens=5" %%P in ('netstat -ano -p TCP ^| findstr /r /c:"LISTENING" ^| findstr /c:"127.0.0.1:7779"') do set "BUSY_PID=%%P"
if defined BUSY_PID (
    echo.
    echo [ERROR] El puerto 7779 ya esta en uso por el proceso PID !BUSY_PID!.
    echo         Aurora ya esta corriendo, o quedo un server anterior colgado.
    echo.
    echo         Para cerrarlo:  taskkill /PID !BUSY_PID! /F
    echo         Para usarlo:    http://localhost:7779/ui
    echo.
    pause & exit /b 1
)

:: ── Iniciar Vesper en background; su lanzador arranca tambien el gateway ────
for %%I in ("%AURORA_DIR%\..\vesper") do set "VESPER_DIR=%%~fI"
set "VESPER_LAUNCH=Solicitado; verificar sus logs"
if exist "%VESPER_DIR%\dev\start.bat" (
    start "vesper launcher" /D "%VESPER_DIR%\dev" /MIN cmd /c "start.bat --no-browser"
    if errorlevel 1 set "VESPER_LAUNCH=Error al abrir el lanzador"
) else (
    set "VESPER_LAUNCH=Lanzador no encontrado"
)

:: ── Preparar Aurora ───────────────────────────────────────────────────────────
set "PYTHONPATH=%AURORA_DIR%\src"
cd /d "%AURORA_DIR%"

:: El banner queda antes de los logs en el historial, no fijo en pantalla.
cls
title Aurora :7779 ^| Vesper :7780/:1420 ^| MCP :8000
echo.
echo  +------------------+------------------------------+-------------------------+
echo  ^| SERVICIO         ^| DIRECCION                    ^| ESTADO                  ^|
echo  +------------------+------------------------------+-------------------------+
echo  ^| Aurora           ^| http://127.0.0.1:7779/ui     ^| Iniciando; ver logs     ^|
echo  ^| Vesper backend   ^| http://127.0.0.1:7780        ^| Verificar /health       ^|
echo  ^| Vesper UI        ^| http://127.0.0.1:1420        ^| Verificar en navegador  ^|
echo  ^| MCP y tunel      ^| http://127.0.0.1:8000        ^| Verificar con status    ^|
echo  +------------------+------------------------------+-------------------------+
echo  Vesper: %VESPER_LAUNCH%
echo.
echo  COMANDOS DE AURORA - ejecutar en otra ventana de CMD
echo  Primero: cd /d "%AURORA_DIR%"
echo  +--------------------+-------------------------------------------------------+
echo  ^| Accion             ^| Comando / indicacion                                  ^|
echo  +--------------------+-------------------------------------------------------+
echo  ^| Detener            ^| Ctrl+C en esta ventana                                ^|
echo  ^| Reiniciar con logs ^| Ctrl+C y volver a ejecutar scripts\start.bat          ^|
echo  ^| Reinicio Python    ^| Ver comando supervisado debajo                        ^|
echo  ^| Ver salud          ^| Abrir http://127.0.0.1:7779/health                    ^|
echo  ^| Chat Pi            ^| /reload recarga Pi; /new nueva sesion; /quit sale     ^|
echo  +--------------------+-------------------------------------------------------+
echo  powershell -ExecutionPolicy Bypass -File user\restart-aurora-supervised.ps1
echo  El reinicio supervisado inicia Aurora oculto; logs en user\restart-aurora-*.log
echo  y user\restart-supervisor.log. /reload no reinicia el backend Python.
echo.
echo  COMANDOS DE VESPER Y MCP - ejecutar en otra ventana de CMD
echo  Primero: cd /d "%VESPER_DIR%"
echo  +--------------------+-------------------------------------------------------+
echo  ^| Iniciar Vesper     ^| dev\start.bat --no-browser                            ^|
echo  ^| Estado blue/green  ^| node dev\bluegreen\manage.mjs status                  ^|
echo  ^| MCP y tunel        ^| Ver comando debajo                                    ^|
echo  ^| Acciones MCP       ^| status, start, stop, restart, logs                    ^|
echo  +--------------------+-------------------------------------------------------+
echo  wsl -d Debian -- bash dev/integration-sources/mcp-gateway/mcp-control.sh ACCION
echo  Sustituir ACCION por una de las opciones, por ejemplo status o restart.
echo  El tunel puede ser ngrok o cloudflared. Logs: dev\integration-sources\mcp-gateway\*.log
echo  Backend Vesper tradicional: Ctrl+C en su ventana "vesper backend".
echo  Para reiniciarlo, ejecutar de nuevo dev\start.bat despues de detenerlo.
echo  Vite y blue/green pueden tener supervisores propios; cerrar el lanzador
echo  minimizado no detiene necesariamente los servicios.
echo.
echo  =============================== AURORA LOGS ===============================
echo.

:: --reload desactivado en Windows: fuerza SelectorEventLoop que no soporta
:: asyncio.create_subprocess_exec — cualquier tool de Pi falla silenciosamente.
"%VENV_PYTHON%" -m uvicorn main:app ^
    --host 127.0.0.1 ^
    --port 7779 ^
    --no-access-log

endlocal
