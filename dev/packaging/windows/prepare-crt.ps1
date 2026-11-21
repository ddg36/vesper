# Stage redistributable release MSVC C++ runtime DLLs as app-local binaries.
# Clean Windows installs must not need a separate VC++ redist installation.
# Never copy debug_nonredist, symbols, or developer-specific binaries.
[CmdletBinding()]
param([string]$OutputDir = '')
$ErrorActionPreference = 'Stop'
if (-not $OutputDir) { $OutputDir = Join-Path $PSScriptRoot 'runtime-native' }
if (Test-Path $OutputDir) { throw "Refusing to overwrite native runtime: $OutputDir" }
$roots = @()
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
if (Test-Path $vswhere) {
    $roots += @(& $vswhere -all -products '*' -property installationPath) | Where-Object { $_ }
}
foreach ($candidate in @(
    'C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools',
    'C:\Program Files\Microsoft Visual Studio\2022\BuildTools'
)) {
    if (Test-Path $candidate) { $roots += $candidate }
}
$folders = foreach ($root in ($roots | Select-Object -Unique)) {
    $redist = Join-Path $root 'VC\Redist\MSVC'
    if (-not (Test-Path $redist)) { continue }
    Get-ChildItem $redist -Directory |
        Where-Object { $_.Name -match '^\d' -or $_.Name -match '^v\d' } |
        ForEach-Object {
            Get-ChildItem (Join-Path $_.FullName 'x64') -Directory -ErrorAction SilentlyContinue |
                Where-Object { $_.Name -match '^Microsoft\.VC\d+\.CRT$' }
        }
}
$source = @($folders | Sort-Object FullName -Descending | Select-Object -First 1)
if (-not $source) { throw 'No MSVC x64 redistributable release DLL directory found' }
$source = $source[0].FullName
if (-not (Test-Path (Join-Path $source 'vcruntime140.dll')) -or
    -not (Test-Path (Join-Path $source 'msvcp140.dll'))) {
    throw "Not a complete release MSVC CRT: $source"
}
New-Item -ItemType Directory $OutputDir -Force | Out-Null
try {
    foreach($dll in (Get-ChildItem $source -Filter '*.dll' -File)) {
        $signature = Get-AuthenticodeSignature $dll.FullName
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Microsoft') {
            throw "CRT DLL signature invalid: $($dll.Name)"
        }
        Copy-Item $dll.FullName $OutputDir
    }
    if ((Get-ChildItem $OutputDir -Filter '*.dll').Count -lt 6) { throw 'Incomplete app-local MSVC CRT' }
    Write-Output ('APP_LOCAL_MSVC_CRT_OK count=' + (Get-ChildItem $OutputDir -Filter '*.dll').Count)
} catch {
    Remove-Item $OutputDir -Recurse -Force -ErrorAction SilentlyContinue
    throw
}
