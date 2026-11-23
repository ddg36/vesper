param([switch]$SkipUi, [switch]$Dev, [switch]$FullOptimize, [switch]$Check)
if (($Dev -and $FullOptimize) -or ($Check -and ($Dev -or $FullOptimize))) {
    throw 'Choose only one of -Check, -Dev or -FullOptimize.'
}
# Builds the portable Windows Vesper: one .exe with the backend, the built UI
# and Pi's extension inside it. Needs Node (the UI) and Rust with the MSVC tools
# (the backend). Output: <vesper>\Vesper-<version>-x64.exe
# Guide: docs/WINDOWS.md.
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)

$Version = (Select-String -Path "$Root\app\crate\Cargo.toml" -Pattern '^version = "(.*)"' |
    Select-Object -First 1).Matches[0].Groups[1].Value
if (-not $Version) { throw "cannot read the version from crate/Cargo.toml" }
# Tauri writes Windows VERSIONINFO. A stale tauri.conf silently produces a
# wrong ProductVersion, even when Cargo and the setup filename were bumped.
$TauriConfig = Get-Content -LiteralPath (Join-Path $Root 'app/crate/tauri.conf.json') -Raw | ConvertFrom-Json
if ($TauriConfig.version -ne $Version) {
    throw "Tauri ProductVersion ($($TauriConfig.version)) must equal Cargo version ($Version)."
}

$Cargo = (Get-Command cargo -ErrorAction SilentlyContinue).Source
if (-not $Cargo) {
    $Cargo = "$env:USERPROFILE\.cargo\bin\cargo.exe"
    if (-not (Test-Path $Cargo)) { throw "cargo not found: install Rust from https://rustup.rs" }
}
$targetDir = if ($env:CARGO_TARGET_DIR) { [IO.Path]::GetFullPath($env:CARGO_TARGET_DIR) } else { Join-Path $Root 'tmp\build\rust' }
$env:CARGO_TARGET_DIR = $targetDir

# Tauri's build step needs the MSVC toolchain (rc.exe, link.exe) on PATH; a
# fresh shell may not have it. vcvars64.bat is the same environment the C++
# tools use. Skipped when there is no Visual Studio (rustc may still find the
# linker on its own).
$Vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (Test-Path $Vswhere) {
    $VsPath = @(& $Vswhere -all -products * -property installationPath) |
        Where-Object { $_ -and (Test-Path (Join-Path $_ 'VC\Auxiliary\Build\vcvars64.bat')) } |
        Select-Object -First 1
    if ($VsPath) {
    $Vcvars = Join-Path $VsPath "VC\Auxiliary\Build\vcvars64.bat"
    if (Test-Path $Vcvars) {
        cmd /c "`"$Vcvars`" >nul && set" | ForEach-Object {
            if ($_ -match '^(.*?)=(.*)$') { Set-Item -Path "env:$($matches[1])" -Value $matches[2] }
        }
    }
    }
}

# Vite production builds are independent of Rust; reuse the existing UI bundle
# when no UI input changed. Never recurse through ui/node_modules junctions.
$BuiltUi = Join-Path $Root 'tmp\build\ui\index.html'
$BuildUi = -not $SkipUi
if ($BuildUi -and (Test-Path $BuiltUi -PathType Leaf)) {
    $builtAt = (Get-Item -LiteralPath $BuiltUi).LastWriteTimeUtc
    $inputs = @('app\ui\src', 'app\ui\components', 'app\ui\blueprints',
        'dev\index.html', 'dev\vite.config.ts', 'dev\package.json', 'dev\package-lock.json')
    $changed = $false
    foreach ($relative in $inputs) {
        $item = Join-Path $Root $relative
        if (-not (Test-Path -LiteralPath $item)) { continue }
        $files = if (Test-Path -LiteralPath $item -PathType Container) {
            Get-ChildItem -LiteralPath $item -Recurse -File -ErrorAction Stop
        } else { @(Get-Item -LiteralPath $item) }
        if ($files | Where-Object { $_.LastWriteTimeUtc -gt $builtAt } | Select-Object -First 1) {
            $changed = $true
            break
        }
    }
    if (-not $changed) { $BuildUi = $false }
}
if ($BuildUi) {
Write-Host "== Vesper ${Version}: the UI =="
Push-Location "$Root\dev"
try {
    if (-not (Test-Path node_modules)) { npm install }
    # The sources in ui/ import their packages by bare name, and Rollup
    # resolves those from a node_modules reachable from ui/. A correct checkout
    # has a `node_modules` symlink at the repo root (tracked in git: it points
    # at dev/node_modules); Windows without symlink support gets a placeholder
    # file instead, so the build would not resolve them. A junction is the same
    # directory link without the privilege, and ui/node_modules is gitignored.
    $UiModules = Join-Path $Root "app\ui\node_modules"
    if (-not (Test-Path (Join-Path $UiModules "preact"))) {
        if (Test-Path $UiModules) { Remove-Item $UiModules -Recurse -Force }
        cmd /c "mklink /J `"$UiModules`" `"$Root\dev\node_modules`"" | Out-Null
    }
    npx vite build --config ./vite.config.ts --outDir "$Root\tmp\build\ui" --emptyOutDir
    if ($LASTEXITCODE -ne 0) { throw "vite build failed" }
} finally { Pop-Location }
} else {
    if (-not (Test-Path "$Root\tmp\build\ui\index.html")) { throw 'Missing built UI; rebuild without -SkipUi' }
    Write-Host 'Using existing validated Vite bundle'
}

# Type-checking avoids binary linking. Use during iteration before any build.
if ($Check) {
    Write-Host "== Vesper ${Version}: incremental Rust check (no EXE) =="
    & $Cargo check --features desktop --manifest-path "$Root\app\crate\Cargo.toml"
    if ($LASTEXITCODE -ne 0) { throw 'cargo check failed' }
    Write-Host 'Rust check passed'
    return
}

# Rust normally caches dependencies. Fast builds additionally reuse changed
# release objects with incremental compilation. Fat LTO is opt-in for archives.
# This switches the Cargo profile fingerprint once, then subsequent builds are
# incremental; it must never silently recompile a user's unrelated services.
if ($Dev) {
    Write-Host "== Vesper ${Version}: backend + window (incremental dev) =="
    & $Cargo build --features desktop --manifest-path "$Root\app\crate\Cargo.toml"
    $profileDir = 'debug'
    $out = "$Root\tmp\build\windows\Vesper-$Version-dev-x64.exe"
} else {
    $env:CARGO_PROFILE_RELEASE_STRIP = "symbols"
    if ($FullOptimize) {
        $env:CARGO_PROFILE_RELEASE_LTO = "fat"
        $env:CARGO_PROFILE_RELEASE_CODEGEN_UNITS = "1"
        $env:CARGO_PROFILE_RELEASE_INCREMENTAL = "false"
        Write-Host "== Vesper ${Version}: backend + window (full LTO release) =="
    } else {
        $env:CARGO_PROFILE_RELEASE_LTO = "off"
        $env:CARGO_PROFILE_RELEASE_CODEGEN_UNITS = "16"
        $env:CARGO_PROFILE_RELEASE_INCREMENTAL = "true"
        $env:CARGO_PROFILE_RELEASE_OPT_LEVEL = "2"
        Write-Host "== Vesper ${Version}: backend + window (incremental release) =="
    }
    & $Cargo build --release --features desktop --manifest-path "$Root\app\crate\Cargo.toml"
    $profileDir = 'release'
    $out = "$Root\tmp\build\windows\Vesper-$Version-x64.exe"
}
if ($LASTEXITCODE -ne 0) { throw "cargo build failed" }

$exe = Join-Path $targetDir "$profileDir\vesper.exe"
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null
Copy-Item $exe $out -Force
$mb = [math]::Round((Get-Item $out).Length / 1MB, 1)
Write-Host ""
Write-Host "Built: $out ($mb MB)"
