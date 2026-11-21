# Historical Linux/WSL preview builder, retained for future Linux development.
# It never runs cargo and never touches the live :7780 backend.
# The native Windows desktop build is tools/windows.ps1 instead.
# A snapshot of the most recently compiled Linux Rust backend is copied to
# a separate runtime path, so future development builds cannot replace it.
$ErrorActionPreference = 'Stop'
if ($env:VESPER_ENABLE_LINUX_WSL -ne '1') {
    throw 'Legacy Linux/WSL preview is disabled. Use tools/windows.ps1 for native Windows; set VESPER_ENABLE_LINUX_WSL=1 to opt into the old preview.'
}
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$version = (Select-String -Path (Join-Path $root 'app\crate\Cargo.toml') -Pattern '^version = "(.*)"' |
    Select-Object -First 1).Matches[0].Groups[1].Value
$runtime = Join-Path $root 'tmp\dev-runtime\windows-preview'
$ui = Join-Path $runtime 'ui'
$targetDir = if ($env:CARGO_TARGET_DIR) { [IO.Path]::GetFullPath($env:CARGO_TARGET_DIR) } else { Join-Path $root 'tmp\build\rust' }
$bin = Join-Path $targetDir 'debug\vesper'
$dest = Join-Path $runtime 'vesper'
$sourcePi = Join-Path $root 'app\pi-extension'
$piCopy = Join-Path $runtime 'pi-extension'
$project = Join-Path $root 'dev\windows-launcher\VesperDev.csproj'
$publish = Join-Path $root 'tmp\dev-builds\windows-launcher\publish-preview'
$out = Join-Path $root "Vesper-Preview-$version-NoEdge-x64.exe"

if (-not (Test-Path $bin)) {
    throw 'No compiled WSL Rust executable exists. Build it independently before packaging.'
}
# Replacing a running backend's binary or its served files is unsafe.
$previewRunning = $false
try {
    $preview = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://127.0.0.1:7781/health'
    $previewRunning = ($preview.StatusCode -eq 200)
} catch { }
if ($previewRunning) { throw 'Preview is running on :7781. Stop only that preview before rebuilding.' }

New-Item -ItemType Directory -Force -Path $runtime | Out-Null
Write-Host '== Snapshot UI to isolated runtime (tmp/build/ui untouched) =='
Push-Location (Join-Path $root 'dev')
try {
    & node.exe '.\node_modules\vite\bin\vite.js' build --config .\vite.config.ts --outDir $ui --emptyOutDir
    if ($LASTEXITCODE -ne 0) { throw 'Preview Vite build failed' }
} finally { Pop-Location }
Write-Host '== Snapshot compiled WSL Rust backend (never cargo run) =='
Copy-Item $bin $dest -Force
if (Test-Path $piCopy) { Remove-Item $piCopy -Force -Recurse }
Copy-Item $sourcePi $piCopy -Recurse -Force
Push-Location $root
try {
    & wsl.exe -d Debian -- bash -c 'chmod +x ./tmp/dev-runtime/windows-preview/vesper'
    if ($LASTEXITCODE -ne 0) { throw 'WSL cannot make snapshot executable' }
} finally { Pop-Location }

Write-Host '== Build NoEdge Windows launcher =='
& dotnet.exe publish $project -c Release -r win-x64 --self-contained false -p:PublishSingleFile=true -o $publish --nologo -v quiet
if ($LASTEXITCODE -ne 0) { throw 'Preview launcher build failed' }
Copy-Item (Join-Path $publish 'VesperDev.exe') $out -Force
Write-Host "Built $out"
Write-Host 'Development remains :7780 + :1420. Preview: :7781 with its own DB, Pi home and browser profile.'
