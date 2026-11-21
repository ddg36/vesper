# Assemble a private, relocatable Python 3.12 runtime for Vesper companions.
# Build-time only; the end user's PC never needs an existing Python installation.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$OutputDir,
    [string]$PythonHome = "",
    [string]$PackagesDir = ""
)
$ErrorActionPreference = 'Stop'
if (-not $PythonHome) {
    $PythonHome = (& python -c 'import sys; print(sys.base_prefix)').Trim()
}
if (-not $PackagesDir) {
    $PackagesDir = Join-Path $PSScriptRoot '..\..\..\..\aurora\.venv-windows\Lib\site-packages'
}
if (-not (Test-Path (Join-Path $PythonHome 'python312.dll'))) {
    throw "Expected a complete Python 3.12 Windows installation in $PythonHome"
}
if (-not (Test-Path (Join-Path $PackagesDir 'uvicorn'))) {
    throw "Python environment lacks Aurora dependencies: $PackagesDir"
}
# The Aurora development venv intentionally has no external MCP SDK: its own
# src/mcp/ is an internal implementation. Install the gateway SDK into the
# private staged runtime only, never into the live Aurora venv.
$OutputDir = [IO.Path]::GetFullPath($OutputDir)
if (Test-Path $OutputDir) {
    throw "Refusing to replace an existing Python runtime: $OutputDir"
}
New-Item -ItemType Directory -Path $OutputDir | Out-Null
try {
    if (-not (Test-Path (Join-Path $PythonHome 'LICENSE.txt') -PathType Leaf)) { throw 'Missing CPython license' }
    Copy-Item (Join-Path $PythonHome 'LICENSE.txt') (Join-Path $OutputDir 'PYTHON-LICENSE.txt')
    foreach ($file in @('python.exe', 'python3.dll', 'python312.dll')) {
        Copy-Item -LiteralPath (Join-Path $PythonHome $file) -Destination $OutputDir
    }
    Get-ChildItem $PythonHome -Filter 'vcruntime*.dll' -File |
        Copy-Item -Destination $OutputDir
    Copy-Item -LiteralPath (Join-Path $PythonHome 'DLLs') -Destination (Join-Path $OutputDir 'DLLs') -Recurse
    Copy-Item -LiteralPath (Join-Path $PythonHome 'Lib') -Destination (Join-Path $OutputDir 'Lib') -Recurse
    $site = Join-Path $OutputDir 'Lib\site-packages'
    if (Test-Path $site) {
        Remove-Item $site -Recurse -Force
    }
    Copy-Item -LiteralPath $PackagesDir -Destination $site -Recurse
    # Keep both Auroras internal MCP package and the external SDK. The gateway
    # imports the SDK from site-packages; Aurora imports its own src/mcp/.
    & (Join-Path $PythonHome 'python.exe') -m pip install --disable-pip-version-check --no-compile --target $site --upgrade 'mcp==2.3.0'
    if ($LASTEXITCODE -ne 0) { throw 'Could not install the external MCP SDK in the staged runtime' }
    # ._pth isolates Python from the registry, global Python, user packages and
    # PYTHONPATH so it is relocatable and genuinely self-contained on Windows.
    @('python312.zip', '.', 'DLLs', 'Lib', 'Lib\site-packages', 'import site') |
        Set-Content -LiteralPath (Join-Path $OutputDir 'python312._pth') -Encoding Ascii
    # Ignore cached bytecode and absolute project paths in development .pth files.
    Get-ChildItem $site -Filter '*.pth' -File | ForEach-Object {
        if ((Get-Content $_.FullName -Raw) -match '(?i)([A-Z]:\\|/mnt/|/home/|^import )') {
            throw "Non-portable .pth in Python package set: $($_.Name). Build a clean environment instead."
        }
    }
    $exe = Join-Path $OutputDir 'python.exe'
    & $exe -I -c 'import litestar, uvicorn, httpx, mcp, starlette, anyio; from mcp.server.streamable_http_manager import StreamableHTTPSessionManager; print(True)'
    if ($LASTEXITCODE -ne 0) { throw 'Isolated Python dependency validation failed' }
    Write-Output "Portable Python runtime ready: $OutputDir"
} catch {
    # Only remove the new output directory; never touch the source installation.
    Remove-Item -LiteralPath $OutputDir -Recurse -Force -ErrorAction SilentlyContinue
    throw
}
