# Download the Microsoft Evergreen Standalone WebView2 x64 runtime to bundle
# offline in Setup.exe. This is a build-time step, not an end-user download.
[CmdletBinding()]
param(
    [string]$OutputFile = ''
)
$ErrorActionPreference = 'Stop'
if (-not $OutputFile) { $OutputFile = Join-Path $PSScriptRoot 'runtime-webview2-installer.exe' }
if (Test-Path $OutputFile) {
    throw "Refusing to overwrite an existing WebView2 package: $OutputFile"
}
$parent = Split-Path $OutputFile -Parent
New-Item -ItemType Directory -Path $parent -Force | Out-Null
try {
    Invoke-WebRequest 'https://go.microsoft.com/fwlink/?linkid=2124701' -OutFile $OutputFile -UseBasicParsing -TimeoutSec 180
    $file = Get-Item $OutputFile
    if ($file.Length -lt 10MB) { throw "Downloaded WebView2 installer looks incomplete: $($file.Length)" }
    $signature = Get-AuthenticodeSignature $OutputFile
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Microsoft') {
        throw "WebView2 installer signature invalid: $($signature.Status)"
    }
    Write-Output "WEBVIEW2_OFFLINE_READY bytes=$($file.Length)"
} catch {
    Remove-Item $OutputFile -ErrorAction SilentlyContinue
    throw
}
