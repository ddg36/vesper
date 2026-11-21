# Publish a complete Vesper Unified installer to a static HTTPS update feed.
# Publish the resulting directory to any HTTPS host (or attach both files to a GitHub Release).
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Installer,
    [Parameter(Mandatory = $true)][string]$Version,
    [ValidateSet('stable', 'beta')][string]$Channel = 'stable',
    [string]$OutputDir = (Join-Path $PSScriptRoot '..\..\..\tmp\releases\update-feed')
)
$ErrorActionPreference = 'Stop'
if ($Version -notmatch '^v?\d+\.\d+\.\d+(-[A-Za-z0-9.-]+)?$') {
    throw 'Version must be semantic (e.g. 0.6.1 or 0.7.0-beta.1).'
}
$source = (Resolve-Path -LiteralPath $Installer).ProviderPath
$name = [IO.Path]::GetFileName($source)
if ($name -notmatch '^Vesper-Setup-[A-Za-z0-9._-]+-x64\.exe$') {
    throw 'Expected a complete Vesper-Setup-<version>-x64.exe installer.'
}
if ($name -ne "Vesper-Setup-$Version-x64.exe") {
    throw 'Installer filename and version must match.'
}
$targetDir = Join-Path $OutputDir $Channel
[IO.Directory]::CreateDirectory($targetDir) | Out-Null
$target = Join-Path $targetDir $name
if (Test-Path -LiteralPath $target) {
    throw 'This version is already published. Releases are immutable.'
}
$partial = "$target.part"
if (Test-Path -LiteralPath $partial) {
    throw 'An unfinished publish exists. Inspect it before continuing.'
}
try {
    Copy-Item -LiteralPath $source -Destination $partial
    $hash = (Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash.ToLowerInvariant()
    $length = (Get-Item -LiteralPath $partial).Length
    Move-Item -LiteralPath $partial -Destination $target
    $manifest = [ordered]@{
        schema = 1
        product = 'vesper-unified'
        version = $Version
        channel = $Channel
        packages = @([ordered]@{
            os = 'windows'
            arch = 'x86_64'
            file = $name
            sha256 = $hash
            size = $length
        })
    }
    $data = $manifest | ConvertTo-Json -Depth 6
    $tempManifest = Join-Path $targetDir 'manifest.json.part'
    $finalManifest = Join-Path $targetDir 'manifest.json'
    [IO.File]::WriteAllText($tempManifest, $data, (New-Object System.Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $tempManifest -Destination $finalManifest -Force
    Write-Output "Feed: $finalManifest"
    Write-Output "Installer: $target"
    Write-Output "SHA256: $hash"
} catch {
    if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial -Force }
    throw
}
