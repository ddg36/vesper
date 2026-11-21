# Build a relocatable, credential-free Pi + Node.js runtime.
[CmdletBinding()]
param(
    [string]$SourceDir = (Join-Path $env:LOCALAPPDATA 'pi-node\current'),
    [string]$OutputDir = ''
)
$ErrorActionPreference = 'Stop'
if (-not $OutputDir) { $OutputDir = Join-Path $PSScriptRoot 'runtime-pi' }
$SourceDir = [IO.Path]::GetFullPath($SourceDir)
$OutputDir = [IO.Path]::GetFullPath($OutputDir)
$entry = 'node_modules\@earendil-works\pi-coding-agent\dist\bundle\cli.js'
if (-not (Test-Path (Join-Path $SourceDir 'node.exe') -PathType Leaf) -or
    -not (Test-Path (Join-Path $SourceDir $entry) -PathType Leaf)) {
    throw "Pi and Node distribution not found: $SourceDir"
}
if (Test-Path $OutputDir) { throw "Refusing to overwrite existing Pi runtime: $OutputDir" }
New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
try {
    Copy-Item (Join-Path $SourceDir 'node.exe') $OutputDir
    if (-not (Test-Path (Join-Path $SourceDir 'LICENSE') -PathType Leaf)) { throw 'Missing Node.js redistributable license' }
    Copy-Item (Join-Path $SourceDir 'LICENSE') (Join-Path $OutputDir 'NODE-LICENSE.txt')
    $piLicense = Join-Path $PSScriptRoot 'pi-license.txt'
    if (-not (Test-Path $piLicense -PathType Leaf) -or
        -not ((Get-Content $piLicense -Raw) -match 'MIT License')) {
        throw 'Missing reviewed upstream Pi MIT license notice'
    }
    Copy-Item $piLicense (Join-Path $OutputDir 'PI-LICENSE.txt')
    Copy-Item (Join-Path $SourceDir 'node_modules') (Join-Path $OutputDir 'node_modules') -Recurse
    # npm can leave hidden staging backups of an older Pi package. They are
    # not runtime imports, can exceed MAX_PATH in Setup, and must not ship.
    $vendorDir = Join-Path $OutputDir 'node_modules\@earendil-works'
    if (Test-Path $vendorDir) {
        Get-ChildItem -LiteralPath $vendorDir -Directory -Force -Filter '.pi-coding-agent-*' |
            ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force }
    }
    $forbidden = @(Get-ChildItem $OutputDir -File -Recurse -Force |
        Where-Object { $_.Name -in @('.env','auth.json','credentials.json','ngrok.yml','ngrok.yaml','service-token.txt','.npmrc') })
    # Exclude package-manager credentials/configuration even if upstream
    # distribution contains development-only .npmrc files.
    foreach ($privateFile in $forbidden) { Remove-Item -LiteralPath $privateFile.FullName -Force }
    if (Get-ChildItem $OutputDir -File -Recurse -Force |
        Where-Object { $_.Name -in @('.env','auth.json','credentials.json','ngrok.yml','ngrok.yaml','service-token.txt','.npmrc') } |
        Select-Object -First 1) { throw 'Failed to remove private runtime configuration' }
    $node = Join-Path $OutputDir 'node.exe'
    $cli = Join-Path $OutputDir $entry
    & $node $cli --version
    if ($LASTEXITCODE -ne 0) { throw "Bundled Pi CLI did not execute" }
    Write-Output 'PI_NODE_RUNTIME_OK'
} catch {
    Remove-Item $OutputDir -Recurse -Force -ErrorAction SilentlyContinue
    throw
}
