# Exercise the real Inno lifecycle with a disposable synthetic payload.
# This development-only fixture never launches Vesper or touches live user data.
[CmdletBinding()]
param([string]$InnoCompiler = "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe")
$ErrorActionPreference = 'Stop'
$work = Join-Path $env:TEMP ('vesper-uninstall-' + [guid]::NewGuid().ToString('N').Substring(0,8))
$app = Join-Path $work 'app'
$data = Join-Path $work 'data\vesper'
$webview = Join-Path $work 'webview\com.vesper.app'
$roaming = Join-Path $work 'roaming\vesper'
$legacyTemp = Join-Path $work 'legacy-temp'
$outside = Join-Path $work 'outside'
$stage = Join-Path $work 'stage'
$id = [guid]::NewGuid().ToString().ToUpperInvariant()
$testKey = 'VesperLifecycle-' + $id
$regBase = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\'
$reg = $regBase + '{' + $id + '}_is1'
$staleReg = $regBase + $testKey
$uninstaller = Join-Path $app 'unins000.exe'
$checks = 0
$originalPiBin = $env:VESPER_PI_BIN
$originalNodeBin = $env:VESPER_NODE_BIN
$originalFixtureBlockNode = $env:VESPER_FIXTURE_BLOCK_NODE
$originalFixtureBlockPi = $env:VESPER_FIXTURE_BLOCK_PI
$originalFixtureOldNode = $env:VESPER_FIXTURE_OLD_NODE
function Assert($condition, [string]$message) {
    if (-not $condition) { throw $message }
    $script:checks++
}
function WriteFixture([string]$relative, [string]$text = 'synthetic fixture') {
    $path = Join-Path $stage $relative
    $null = New-Item -ItemType Directory -Path (Split-Path $path) -Force
    [IO.File]::WriteAllText($path, $text)
}
function RunHidden([string]$file, [string]$arguments) {
    # Inno uninstallation launches a second phase from Temp. -Wait includes
    # descendants; waiting only for the original EXE races that second phase.
    $process = Start-Process -FilePath $file -ArgumentList $arguments -PassThru -Wait -WindowStyle Hidden
    try {
        if (-not $process.WaitForExit(60000)) { $process.Kill(); throw 'Fixture process timed out' }
        return $process.ExitCode
    } finally { $process.Dispose() }
}
function InstallFixture([string]$language = 'en') {
    $code = RunHidden (Join-Path $work 'Vesper-Setup-0.0.0-x64.exe') "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LANG=$language /TASKS=`"`" /LOG=`"$work\install.log`""
    if ($code -ne 0) {
        $tail = Get-Content -LiteralPath (Join-Path $work 'install.log') -Tail 24 -ErrorAction SilentlyContinue
        throw ("Fixture setup failed: $code`n" + ($tail -join "`n"))
    }
}
function UninstallFixture([string]$extra = '') {
    return RunHidden $uninstaller "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG=`"$work\uninstall.log`" $extra"
}
New-Item -ItemType Directory -Path $stage,$data,$outside,$legacyTemp -Force | Out-Null
try {
    # Deterministic, disposable prerequisites, never relying on an installed
    # user's Pi or shipping the old bundled Node in the production installer.
    $testBin = Join-Path $work 'test-prerequisites'
    New-Item -ItemType Directory -Path $testBin -Force | Out-Null
    $nodeSource = Join-Path $PSScriptRoot 'runtime-pi\node.exe'
    if (-not (Test-Path -LiteralPath $nodeSource -PathType Leaf)) {
        $nodeSource = (Get-Command node.exe -ErrorAction Stop).Source
    }
    $testNode = Join-Path $testBin 'node.exe'
    Copy-Item -LiteralPath $nodeSource -Destination $testNode
    $testPi = Join-Path $testBin 'pi.cmd'
    [IO.File]::WriteAllText($testPi, "@echo off`r`necho 1.5.2`r`nexit /b 0`r`n", [Text.Encoding]::ASCII)
    $env:VESPER_NODE_BIN = $testNode
    $env:VESPER_PI_BIN = $testPi
    foreach ($file in @('Vesper.exe','runtime\native\fixture.dll',
        'runtime\webview2-installer.exe','runtime\install-manifest.json',
        'runtime\install-files.json','runtime\retired-files.json',
        'tools\vesper-unified.ps1')) { WriteFixture $file }
    # Isolate the lifecycle from live process/task management. The real shutdown
    # helper has separate command-mocked tests; no runtime is required here.
    WriteFixture 'tools\stop-managed.ps1' @'
param($InstallDir, $Action, $StatePath, $PayloadManifest, $RetiredManifest, $ExpectedVersion, [switch]$RemoveUserData)
if ($Action -eq 'Uninstall' -and (Test-Path -LiteralPath (Join-Path $InstallDir 'block-uninstall'))) { exit 17 }
exit 0
'@
    $source = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'vesper.iss') -Raw
    $source = $source.Replace('B3F48EF6-1AB8-48E1-8C38-EAB668EBB4C9', $id).
        Replace('VesperInstallerIsolatedTest_is1', $testKey).
        Replace('C:\vs-lean-test', (Join-Path $work 'abandoned')).
        Replace('SetupMutex=Local\VesperUnifiedSetup', ('SetupMutex=Local\VesperLifecycle-' + $id)).
        Replace('DefaultDirName={localappdata}\Programs\Vesper', ('DefaultDirName=' + $app)).
        Replace('DefaultGroupName=Vesper', ('DefaultGroupName=Vesper lifecycle ' + $id)).
        Replace('{localappdata}\com.vesper.app', $webview).
        Replace('{userappdata}\vesper', $roaming).
        Replace('{localappdata}\vesper', $data)
    # Capture the actual Ready page text without adding test hooks to production.
    $capture = @"
<event('CurPageChanged')>
procedure CaptureFixtureReadyPage(PageID: Integer);
begin
  if PageID = wpReady then
    SaveStringToFile('$work\ready.txt', Utf8Encode(WizardForm.ReadyMemo.Text), False);
end;

"@
    # The legacy temp-log sweep must be isolated from the machine's real TEMP.
    $needle = "TempRoot := GetEnv('TEMP');"
    if (-not $source.Contains($needle)) { throw 'Cannot isolate legacy temp cleanup for fixture' }
    $source = $source.Replace($needle, ("TempRoot := '" + $legacyTemp.Replace("'", "''") + "';"))
    # Test-only fault injection at the final prerequisite gate. This is
    # substituted only in the disposable fixture, never the release script.
    foreach ($pair in @(
        @('Minor := VersionMS and $FFFF;', "Minor := VersionMS and `$FFFF; if GetEnv('VESPER_FIXTURE_OLD_NODE') = '1' then begin Major := 20; Minor := 9; end;"),
        @('NodeReady := FindExternalNode();', "NodeReady := (GetEnv('VESPER_FIXTURE_BLOCK_NODE') <> '1') and FindExternalNode();"),
        @('PiReady := FindExternalPi();', "PiReady := (GetEnv('VESPER_FIXTURE_BLOCK_PI') <> '1') and FindExternalPi();")
    )) {
        if (-not $source.Contains($pair[0])) { throw ('Cannot inject fixture prerequisite failure: ' + $pair[0]) }
        $source = $source.Replace($pair[0], $pair[1])
    }
    $source = $source.Replace('[CustomMessages]', ($capture + '[CustomMessages]'))
    # No WebView2 or application executable may run from a synthetic payload.
    $source = [regex]::Replace($source, '(?ms)^\[Run\].*?(?=^\[UninstallDelete\])', '')
    $iss = Join-Path $work 'fixture.iss'
    [IO.File]::WriteAllText($iss, $source, [Text.UTF8Encoding]::new($true))
    $compile = & $InnoCompiler "/DStage=$stage" '/DAppVersion=0.0.0' "/DOutputDir=$work" $iss 2>&1
    $compile | Set-Content -LiteralPath (Join-Path $work 'compile.log')
    if ($LASTEXITCODE -ne 0) { throw ($compile | Out-String) }
    New-Item -Path $staleReg -Force | Out-Null
    New-ItemProperty -LiteralPath $staleReg -Name InstallLocation -Value "$work\abandoned\app\" | Out-Null
    New-ItemProperty -LiteralPath $staleReg -Name UninstallString -Value "`"$work\abandoned\app\unins000.exe`"" | Out-Null
    $env:VESPER_FIXTURE_BLOCK_NODE = '1'
    $code = RunHidden (Join-Path $work 'Vesper-Setup-0.0.0-x64.exe') "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LANG=en /TASKS=`"`" /LOG=`"$work\blocked-node.log`""
    Assert ($code -ne 0) 'Silent setup proceeded with missing Node.js'
    Assert ((Get-Content -LiteralPath (Join-Path $work 'blocked-node.log') -Raw) -match 'External prerequisites: node=0, pi=0') 'Missing Node.js was rejected by an unrelated Setup error'
    Assert (-not (Test-Path -LiteralPath $reg)) 'Missing Node.js created a Windows uninstall registration'
    Assert (-not (Test-Path -LiteralPath (Join-Path $app 'Vesper.exe'))) 'Missing Node.js still copied application files'
    $env:VESPER_FIXTURE_BLOCK_NODE = '0'
    $env:VESPER_FIXTURE_OLD_NODE = '1'
    $code = RunHidden (Join-Path $work 'Vesper-Setup-0.0.0-x64.exe') "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LANG=en /TASKS=`"`" /LOG=`"$work\blocked-old-node.log`""
    Assert ($code -ne 0) 'Silent setup accepted obsolete Node.js 20.9'
    Assert ((Get-Content -LiteralPath (Join-Path $work 'blocked-old-node.log') -Raw) -match 'External prerequisites: node=0, pi=0') 'Old Node.js was rejected by an unrelated Setup error'
    Assert (-not (Test-Path -LiteralPath $reg)) 'Old Node.js created a Windows uninstall registration'
    Assert (-not (Test-Path -LiteralPath (Join-Path $app 'Vesper.exe'))) 'Obsolete Node.js still copied application files'
    $env:VESPER_FIXTURE_OLD_NODE = '0'
    $env:VESPER_FIXTURE_BLOCK_PI = '1'
    $code = RunHidden (Join-Path $work 'Vesper-Setup-0.0.0-x64.exe') "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LANG=en /TASKS=`"`" /LOG=`"$work\blocked-pi.log`""
    Assert ($code -ne 0) 'Silent setup proceeded with missing Pi'
    Assert ((Get-Content -LiteralPath (Join-Path $work 'blocked-pi.log') -Raw) -match 'External prerequisites: node=1, pi=0') 'Missing Pi was rejected by an unrelated Setup error'
    Assert (-not (Test-Path -LiteralPath $reg)) 'Missing Pi created a Windows uninstall registration'
    Assert (-not (Test-Path -LiteralPath (Join-Path $app 'Vesper.exe'))) 'Missing Pi still copied application files'
    $env:VESPER_FIXTURE_BLOCK_PI = '0'
    InstallFixture
    $memo = Get-Content -LiteralPath (Join-Path $work 'ready.txt') -Raw -Encoding UTF8
    $registered = Get-ItemProperty -LiteralPath $reg
    Assert ($registered.DisplayVersion -eq '0.0.0') 'Windows DisplayVersion does not match the installed Setup version'
    $expectedData = if ($env:VESPER_DATA_DIR) { $env:VESPER_DATA_DIR } else { $data }
    Assert ($memo.Contains($app) -and $memo.Contains($expectedData)) 'Ready page omitted the actual program/data destinations'
    Assert ($memo.Contains('Included components') -and $memo.Contains('Aurora') -and $memo.Contains('Microsoft WebView2')) 'Ready page omitted installed components'
    Assert ($memo.Contains('Required separately') -and $memo.Contains('Pi coding agent') -and $memo.Contains('Node.js 20.10+')) 'Ready page omitted external prerequisites'
    Assert ($memo.Contains('Aurora Hub is available separately')) 'Ready page must identify Aurora Hub as a separate download'
    Assert ($memo.Contains('Install Vesper in the selected folder')) 'A fresh installation was described as an update'
    Assert (Test-Path -LiteralPath $uninstaller) 'Uninstaller missing from the actual application folder'
    Assert (Test-Path -LiteralPath (Join-Path $app 'unins000.dat')) 'Uninstall log missing'
    $entry = Get-ItemProperty -LiteralPath $reg
    Assert ($entry.UninstallString -eq "`"$uninstaller`"") 'Windows registered a different uninstaller path'
    Assert (-not (Test-Path -LiteralPath $staleReg)) 'Precisely matched stale registration survived'
    Set-Content -LiteralPath (Join-Path $data 'keep.txt') -Value 'user data'
    New-Item -Path (Join-Path $webview 'EBWebView\Default\Cache'),$roaming -ItemType Directory -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $webview 'EBWebView\Default\Cache\keep.txt') -Value 'WebView session data'
    Set-Content -LiteralPath (Join-Path $roaming 'keep.txt') -Value 'Roaming user data'
    Set-Content -LiteralPath (Join-Path $outside 'keep.txt') -Value 'external data'
    $recognized = Join-Path $legacyTemp 'vesper-upgrade-074'
    $unrelated = Join-Path $legacyTemp 'vesper-upgrade-not-vesper'
    New-Item -ItemType Directory -Path $recognized,$unrelated -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $recognized 'setup.log') -Value 'owned historic log'
    Set-Content -LiteralPath (Join-Path $recognized 'result.json') -Value '{}'
    Set-Content -LiteralPath (Join-Path $unrelated 'keep.txt') -Value 'unrelated temp content'
    # Same-version installation must repair a missing uninstaller in place.
    Remove-Item -LiteralPath $uninstaller -Force
    InstallFixture
    $memo = Get-Content -LiteralPath (Join-Path $work 'ready.txt') -Raw -Encoding UTF8
    Assert ($memo.Contains('Update or repair Vesper')) 'Repair was described as a fresh installation'
    Assert (Test-Path -LiteralPath $uninstaller) 'Reinstall did not repair the uninstaller'
    $code = UninstallFixture
    Assert ($code -eq 0) "Normal uninstall failed: $code"
    Assert (Test-Path -LiteralPath (Join-Path $data 'keep.txt')) 'Normal uninstall deleted user data'
    Assert (Test-Path -LiteralPath (Join-Path $webview 'EBWebView\Default\Cache\keep.txt')) 'Normal uninstall deleted the WebView2 profile'
    Assert (Test-Path -LiteralPath (Join-Path $roaming 'keep.txt')) 'Normal uninstall deleted roaming user data'
    Assert (Test-Path -LiteralPath (Join-Path $recognized 'setup.log')) 'Keep-data uninstall removed historic update logs'
    Assert (-not (Test-Path -LiteralPath $reg)) 'Uninstall left its registration behind'
    InstallFixture
    Set-Content -LiteralPath (Join-Path $app 'block-uninstall') -Value 'force shutdown failure'
    $code = UninstallFixture '/REMOVEDATA'
    Assert ($code -ne 0) 'Shutdown failure was reported as a successful uninstall'
    Assert ((Test-Path -LiteralPath (Join-Path $app 'Vesper.exe')) -and (Test-Path -LiteralPath $reg)) 'Shutdown failure removed program files or registration'
    Remove-Item -LiteralPath (Join-Path $app 'block-uninstall') -Force
    Move-Item -LiteralPath $data -Destination ($data + '-saved')
    New-Item -ItemType Junction -Path $data -Target $outside | Out-Null
    $code = UninstallFixture '/REMOVEDATA'
    Assert ($code -ne 0) 'A linked data root was accepted for full cleanup'
    Assert (Test-Path -LiteralPath (Join-Path $app 'Vesper.exe')) 'Unsafe cleanup removed program files'
    [IO.Directory]::Delete($data)
    Move-Item -LiteralPath ($data + '-saved') -Destination $data
    Move-Item -LiteralPath $webview -Destination ($webview + '-saved')
    New-Item -ItemType Junction -Path $webview -Target $outside | Out-Null
    $code = UninstallFixture '/REMOVEDATA'
    Assert ($code -ne 0) 'A linked WebView2 profile was accepted for full cleanup'
    Assert (Test-Path -LiteralPath (Join-Path $app 'Vesper.exe')) 'Unsafe WebView2 cleanup removed program files'
    [IO.Directory]::Delete($webview)
    Move-Item -LiteralPath ($webview + '-saved') -Destination $webview
    Set-Content -LiteralPath (Join-Path $app 'runtime\generated-cache.txt') -Value 'runtime cache'
    Set-Content -LiteralPath (Join-Path $app 'Vesper.exe.pre-mcp-access.bak') -Value 'old runtime'
    Set-Content -LiteralPath (Join-Path $app 'unrelated-user-file.txt') -Value 'preserve unknown root file'
    New-Item -ItemType Junction -Path (Join-Path $app 'runtime\external-link') -Target $outside | Out-Null
    $code = UninstallFixture '/REMOVEDATA'
    Assert ($code -eq 0) "Full cleanup failed: $code"
    Assert (-not (Test-Path -LiteralPath $data)) 'Full cleanup left user data behind'
    Assert (-not (Test-Path -LiteralPath $webview)) 'Full cleanup left the WebView2 profile and cookies'
    Assert (-not (Test-Path -LiteralPath $roaming)) 'Full cleanup left roaming user data'
    Assert (-not (Test-Path -LiteralPath $recognized)) 'Full cleanup left recognized historic update logs'
    Assert (Test-Path -LiteralPath (Join-Path $unrelated 'keep.txt')) 'Full cleanup removed an unrelated temp directory'
    Assert (-not (Test-Path -LiteralPath (Join-Path $app 'runtime'))) 'Full cleanup left generated runtime files'
    Assert (-not (Test-Path -LiteralPath (Join-Path $app 'Vesper.exe.pre-mcp-access.bak'))) 'Full cleanup left the obsolete executable backup'
    Assert (-not (Test-Path -LiteralPath $reg)) 'Full cleanup left its uninstall registration'
    Assert (Test-Path -LiteralPath (Join-Path $outside 'keep.txt')) 'Cleanup followed a directory junction'
    Assert (Test-Path -LiteralPath (Join-Path $app 'unrelated-user-file.txt')) 'Cleanup wildcarded the application root'
    Move-Item -LiteralPath (Join-Path $app 'unrelated-user-file.txt') -Destination (Join-Path $outside 'preserved-root-file.txt')
    InstallFixture 'es'
    $memo = Get-Content -LiteralPath (Join-Path $work 'ready.txt') -Raw -Encoding UTF8
    Assert ($memo.Contains('Componentes incluidos') -and $memo.Contains('Datos del usuario')) 'Spanish summary was not localized'
    New-Item -ItemType Directory -Path $data,$webview,$roaming -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $data 'keep.txt') -Value 'user data'
    Set-Content -LiteralPath (Join-Path $webview 'keep.txt') -Value 'WebView profile'
    Set-Content -LiteralPath (Join-Path $roaming 'keep.txt') -Value 'Roaming data'
    $code = UninstallFixture '/REMOVEDATA'
    Assert ($code -eq 0) "Clean installation uninstall failed: $code"
    Assert (-not (Test-Path -LiteralPath $app)) 'An installation with no foreign files left its program folder behind'
    Assert (-not (Test-Path -LiteralPath $webview)) 'Fresh full cleanup left the WebView2 profile'
    Assert (-not (Test-Path -LiteralPath $roaming)) 'Fresh full cleanup left roaming data'
    Write-Output "WINDOWS_UNINSTALL_LIFECYCLE_OK checks=$checks"
} finally {
    $env:VESPER_PI_BIN = $originalPiBin
    $env:VESPER_NODE_BIN = $originalNodeBin
    $env:VESPER_FIXTURE_BLOCK_NODE = $originalFixtureBlockNode
    $env:VESPER_FIXTURE_BLOCK_PI = $originalFixtureBlockPi
    $env:VESPER_FIXTURE_OLD_NODE = $originalFixtureOldNode
    # Never leave a fixture uninstall entry referencing a removed directory.
    if (Test-Path -LiteralPath $uninstaller) {
        $block = Join-Path $app 'block-uninstall'
        if (Test-Path -LiteralPath $block) { Remove-Item -LiteralPath $block -Force }
        $null = UninstallFixture
    }
    foreach ($key in @($reg, $staleReg)) {
        if (Test-Path -LiteralPath $key) { Remove-Item -LiteralPath $key -Recurse -Force }
    }
    # Verify the exact disposable root and unlink fixture junctions without
    # traversing their targets before removing the temporary files.
    $full = [IO.Path]::GetFullPath($work)
    $temp = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\'
    if (-not $full.StartsWith($temp, [StringComparison]::OrdinalIgnoreCase) -or
        (Split-Path $full -Leaf) -notlike 'vesper-uninstall-*') { throw 'Unsafe fixture cleanup path' }
    $links = @(Get-ChildItem -LiteralPath $full -Recurse -Attributes ReparsePoint -Force)
    foreach ($link in $links) { [IO.Directory]::Delete($link.FullName) }
    for ($attempt = 0; ; $attempt++) {
        try { Remove-Item -LiteralPath $full -Recurse -Force; break }
        catch { if ($attempt -ge 9) { throw }; Start-Sleep -Milliseconds 200 }
    }
}
