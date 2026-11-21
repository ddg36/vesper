# Bundle cloudflared as the self-contained, redistributable Windows tunnel.
# Apache-2.0 license is copied alongside its executable. Production MCP
# requires a named tunnel, not a temporary Quick Tunnel (no SSE support).
[CmdletBinding()]
param(
    [string]$OutputDir = ''
)
$ErrorActionPreference = 'Stop'
if (-not $OutputDir) { $OutputDir = Join-Path $PSScriptRoot 'runtime-tunnel' }
if (Test-Path $OutputDir) { throw "Refusing to overwrite tunnel runtime: $OutputDir" }
New-Item -ItemType Directory $OutputDir -Force | Out-Null
$exe = Join-Path $OutputDir 'cloudflared.exe'
$license = Join-Path $OutputDir 'CLOUDFLARED-LICENSE.txt'
try {
    Invoke-WebRequest 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile $exe -UseBasicParsing -TimeoutSec 180
    Invoke-WebRequest 'https://raw.githubusercontent.com/cloudflare/cloudflared/master/LICENSE' -OutFile $license -UseBasicParsing -TimeoutSec 30
    if ((Get-Item $exe).Length -lt 5MB) { throw 'cloudflared download unexpectedly small' }
    if (-not ((Get-Content $license -TotalCount 10) -join ' ' -match 'Apache License')) {
        throw 'Missing verified license text'
    }
    & $exe --version
    if ($LASTEXITCODE -ne 0) { throw 'Bundled cloudflared executable did not run' }
    Write-Output 'TUNNEL_RUNTIME_READY'
} catch {
    Remove-Item $OutputDir -Force -Recurse -ErrorAction SilentlyContinue
    throw
}
