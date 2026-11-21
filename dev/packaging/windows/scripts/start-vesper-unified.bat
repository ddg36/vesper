@echo off
rem Vesper Unified launcher. Usage:
rem   start-vesper-unified.bat [start|stop|restart|status|autostart-on|autostart-off] [--with-original]
rem Default action: start. Closing this window does not stop the service (the
rem supervisor runs hidden). The original Aurora/WSL gateway is only managed
rem when --with-original is given.
setlocal
set "ACTION=%~1"
if "%ACTION%"=="" set "ACTION=start"
set "EXTRA="
if /I "%~2"=="--with-original" set "EXTRA=-WithOriginalAurora"
set "PS=powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0vesper-unified.ps1""
if /I "%ACTION%"=="start"         %PS% -Action Start %EXTRA%
if /I "%ACTION%"=="stop"          %PS% -Action Stop
if /I "%ACTION%"=="restart"       %PS% -Action Restart %EXTRA%
if /I "%ACTION%"=="status"        %PS% -Action Status
if /I "%ACTION%"=="autostart-on"  %PS% -Action InstallAutostart %EXTRA%
if /I "%ACTION%"=="autostart-off" %PS% -Action UninstallAutostart
exit /b %ERRORLEVEL%
