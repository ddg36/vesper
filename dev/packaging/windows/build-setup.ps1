# Build an OFFLINE, per-user Windows setup. Nothing is downloaded at install time.
# Build machine prerequisites: Windows Rust/MSVC, Inno Setup 6, Pi/Node
# and offline WebView2. Release payload verification is a dedicated Rust tool.
# Never copy personal .env, session data or tokens into the setup.
[CmdletBinding()]
param(
    [string]$VesperExe = "",
    [string]$PiRuntime = "",
    [string]$NativeRuntime = "",
    [string]$WebView2Installer = "",
    [string]$InnoCompiler = "",
    [string]$OutputDir = "",
    [Alias('SidecarsSource', 'CompanionsSource')][string]$IntegrationSources = "",
    [switch]$BuildVesper
)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'check-scripts.ps1')
$Root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$Version = [regex]::Match((Get-Content (Join-Path $Root 'app\crate\Cargo.toml') -Raw), '(?m)^version\s*=\s*"([^"]+)"').Groups[1].Value
if (-not $Version) { throw 'Cannot determine Vesper version' }
if (-not $VesperExe) { $VesperExe = Join-Path $Root "tmp\build\windows\Vesper-$Version-x64.exe" }
if (-not $PiRuntime) { $PiRuntime = Join-Path $Root 'dev\packaging\windows\runtime-pi' }
if (-not $NativeRuntime) { $NativeRuntime = Join-Path $Root 'dev\packaging\windows\runtime-native' }
if (-not $WebView2Installer) { $WebView2Installer = Join-Path $Root 'dev\packaging\windows\runtime-webview2-installer.exe' }
if (-not $OutputDir) { $OutputDir = Join-Path $Root 'tmp\releases\windows\current' }
$OutputDir = [IO.Path]::GetFullPath($OutputDir)
if (-not $IntegrationSources) { $IntegrationSources = Join-Path $Root 'dev\integration-sources' }

if ($BuildVesper) {
    & (Join-Path $Root 'dev\tools\windows.ps1')
    if ($LASTEXITCODE -ne 0) { throw 'Windows Vesper build failed' }
}
if (-not (Test-Path $VesperExe -PathType Leaf)) {
    throw "Missing native Windows Vesper.exe: $VesperExe. Build with tools/windows.ps1 on an MSVC-capable Windows build machine."
}
# The build and the installer must report the same version. Copying a newer EXE
# over an older installation without running Setup leaves Windows' registered
# DisplayVersion stale, so only a full version-matched Setup is an update.
$exeVersion = [Diagnostics.FileVersionInfo]::GetVersionInfo([IO.Path]::GetFullPath($VesperExe)).ProductVersion
if ($exeVersion -ne $Version -and $exeVersion -ne "$Version.0") {
    throw "Vesper executable version ($exeVersion) does not match installer version ($Version)."
}
if (-not (Test-Path (Join-Path $NativeRuntime 'vcruntime140.dll') -PathType Leaf) -or
    -not (Test-Path (Join-Path $NativeRuntime 'msvcp140.dll') -PathType Leaf)) {
    throw "Missing signed redistributable app-local C++ runtime: $NativeRuntime. Run prepare-crt.ps1 first."
}
if (-not (Test-Path (Join-Path $PiRuntime 'node.exe') -PathType Leaf) -or
    -not (Test-Path (Join-Path $PiRuntime 'PI-LICENSE.txt') -PathType Leaf) -or
    -not (Test-Path (Join-Path $PiRuntime 'node_modules\@earendil-works\pi-coding-agent\dist\bundle\cli.js') -PathType Leaf)) {
    throw "Missing bundled Pi CLI and Node.js: $PiRuntime. Copy a clean official Pi+Node installation into runtime-pi."
}
if (-not (Test-Path $WebView2Installer -PathType Leaf)) {
    throw "Missing offline Microsoft WebView2 setup: $WebView2Installer. Run prepare-webview2.ps1 first."
}
$webviewSignature = Get-AuthenticodeSignature $WebView2Installer
if ($webviewSignature.Status -ne 'Valid' -or $webviewSignature.SignerCertificate.Subject -notmatch 'Microsoft') {
    throw 'WebView2 installer must be digitally signed by Microsoft'
}
if (-not $InnoCompiler) {
    foreach ($candidate in @(
        '${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe',
        '${env:ProgramFiles}\Inno Setup 6\ISCC.exe',
        '${env:LOCALAPPDATA}\Programs\Inno Setup 6\ISCC.exe'
    )) {
        $expanded = $ExecutionContext.InvokeCommand.ExpandString($candidate)
        if (Test-Path $expanded -PathType Leaf) { $InnoCompiler = $expanded; break }
    }
}
if (-not $InnoCompiler -or -not (Test-Path $InnoCompiler -PathType Leaf)) {
    throw 'Inno Setup 6 ISCC.exe missing on the BUILD machine. End users do not need Inno Setup.'
}

# The release CLI is only used on the build machine; it is never installed.
$ReleaseToolManifest = Join-Path $PSScriptRoot 'release-tool\Cargo.toml'
$ReleaseToolTarget = Join-Path $Root 'tmp\build\rust'
& cargo build --locked --manifest-path $ReleaseToolManifest --target-dir $ReleaseToolTarget
if ($LASTEXITCODE -ne 0) { throw 'Rust release payload tool compilation failed' }
$ReleaseTool = Join-Path $ReleaseToolTarget 'debug\vesper-release-payload.exe'
if (-not (Test-Path $ReleaseTool -PathType Leaf)) {
    throw 'Compiled Rust release payload tool missing'
}
& (Join-Path $PiRuntime 'node.exe') (Join-Path $PiRuntime 'node_modules\@earendil-works\pi-coding-agent\dist\bundle\cli.js') --version
if ($LASTEXITCODE -ne 0) { throw 'Bundled Pi + Node smoke test failed' }

# Keep the staging path short: deeply nested Node modules otherwise exceed
# Windows MAX_PATH during Copy-Item or Inno source enumeration.
$work = Join-Path $env:TEMP ('vs-bld-' + [guid]::NewGuid().ToString('N').Substring(0,8))
$stage = Join-Path $work 'stage'
New-Item -ItemType Directory -Path $stage -Force | Out-Null
try {
    Copy-Item $VesperExe (Join-Path $stage 'Vesper.exe')
    New-Item -ItemType Directory -Path (Join-Path $stage 'runtime\native'), (Join-Path $stage 'tools') -Force | Out-Null
    & $ReleaseTool build-browser $IntegrationSources $work
    if ($LASTEXITCODE -ne 0) { throw 'Standalone Aurora Hub staging failed' }
    & $ReleaseTool copy $PiRuntime (Join-Path $stage 'runtime\pi') 'runtime/pi'
    if ($LASTEXITCODE -ne 0) { throw 'Pi release staging failed' }
    Copy-Item -Path (Join-Path $NativeRuntime '*') -Destination (Join-Path $stage 'runtime\native')
    Copy-Item $WebView2Installer (Join-Path $stage 'runtime\webview2-installer.exe')
    Copy-Item (Join-Path $PSScriptRoot 'scripts\stop-managed.ps1') (Join-Path $stage 'tools\stop-managed.ps1')
    Copy-Item (Join-Path $PSScriptRoot 'scripts\vesper-unified.ps1') (Join-Path $stage 'tools\vesper-unified.ps1')

    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'retired-files.json') -Destination (Join-Path $stage 'runtime\retired-files.json')
    & $ReleaseTool prune $stage
    if ($LASTEXITCODE -ne 0) { throw 'Release payload filtering failed' }
    & $ReleaseTool audit $stage
    if ($LASTEXITCODE -ne 0) { throw 'Release payload contains development files' }
    & (Join-Path $stage 'runtime\pi\node.exe') (Join-Path $stage 'runtime\pi\node_modules\@earendil-works\pi-coding-agent\dist\bundle\cli.js') --version
    if ($LASTEXITCODE -ne 0) { throw 'Filtered Pi runtime failed validation' }
    $files = @(Get-ChildItem -LiteralPath $stage -Recurse -File)
    foreach ($file in $files) {
        $name = $file.Name.ToLowerInvariant()
        if (($name.StartsWith('.env') -and $name -ne '.env.example') -or
            $name -in @('service-token.txt','auth.json','credentials.json','ngrok.yml','ngrok.yaml') -or
            $name -match '\.(db|sqlite|sqlite3|log)$') {
            throw "Private or generated file must not ship: $($file.FullName)"
        }
    }
    $manifest = [ordered]@{
        version = $Version
        architecture = 'windows-x64'
        dependencies = @('vesper-rust', 'mcp-rust', 'pi-cli', 'nodejs', 'msvc-crt-app-local', 'webview2-evergreen-offline-installer')
        files = $files.Count
        generated_at = (Get-Date).ToUniversalTime().ToString('o')
        note = 'No keys, sessions, tokens, user database or NGROK_AUTHTOKEN are included.'
    }
    $manifest | ConvertTo-Json -Depth 6 | Set-Content (Join-Path $stage 'runtime\install-manifest.json') -Encoding UTF8
    & (Join-Path $PSScriptRoot 'write-payload-manifest.ps1') -Stage $stage
    & $ReleaseTool audit $stage
    if ($LASTEXITCODE -ne 0) { throw 'Final installer payload validation failed' }

    New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
    $defines = @("/DStage=$stage", "/DAppVersion=$Version", "/DOutputDir=$OutputDir")
    & $InnoCompiler @defines (Join-Path $PSScriptRoot 'vesper.iss')
    if ($LASTEXITCODE -ne 0) { throw "Inno Setup exited with code $LASTEXITCODE" }
    $installer = Join-Path $OutputDir "Vesper-Setup-$Version-x64.exe"
    if (-not (Test-Path $installer -PathType Leaf)) { throw "Installer missing after compilation: $installer" }
    # Keep the reviewable inventory beside the EXE, never in application data.
    $stageRoot = (Get-Item -LiteralPath $stage).FullName.TrimEnd('\')
    $payloadReport = [ordered]@{
        version = $Version
        installer = [IO.Path]::GetFileName($installer)
        installer_sha256 = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant()
        staged_files = @(Get-ChildItem -LiteralPath $stage -Recurse -File | ForEach-Object {
            [ordered]@{ path = $_.FullName.Substring($stageRoot.Length + 1).Replace('\', '/'); bytes = $_.Length }
        } | Sort-Object { $_.path })
        installed_files = @(Get-Content -LiteralPath (Join-Path $stage 'runtime\install-files.json') -Raw | ConvertFrom-Json)
    }
    $report = [IO.Path]::ChangeExtension($installer, '.payload.json')
    $payloadReport | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $report -Encoding UTF8
    $browserArchive = Get-ChildItem -LiteralPath $work -Filter 'Aurora-Hub-*.zip' -File
    Copy-Item -LiteralPath $browserArchive.FullName -Destination $OutputDir
    Write-Output "INSTALLER_BUILT=$installer"
    Write-Output "BROWSER_EXTENSION=$(Join-Path $OutputDir $browserArchive.Name)"
    Write-Output "PAYLOAD_INVENTORY=$report"
} finally {
    # Only our newly created per-PID staging tree.
    $resolvedWork = [IO.Path]::GetFullPath($work)
    $tempRoot = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\'
    if (-not $resolvedWork.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -or
        (Split-Path $resolvedWork -Leaf) -notlike 'vs-bld-*') { throw 'Unsafe staging cleanup path' }
    if (Test-Path -LiteralPath $resolvedWork) { Remove-Item -LiteralPath $resolvedWork -Recurse -Force }
}
