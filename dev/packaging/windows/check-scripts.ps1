# Read-only syntax and file-contract checks for the offline Windows installer.
$ErrorActionPreference = 'Stop'
$files = @(
    (Join-Path $PSScriptRoot 'prepare-pi.ps1'),
    (Join-Path $PSScriptRoot 'prepare-crt.ps1'),
    (Join-Path $PSScriptRoot 'prepare-webview2.ps1'),
    (Join-Path $PSScriptRoot 'build-setup.ps1'),
    (Join-Path $PSScriptRoot 'write-payload-manifest.ps1'),
    (Join-Path $PSScriptRoot 'test-uninstall.ps1'),
    (Join-Path $PSScriptRoot 'test-managed-uninstall.ps1'),
    (Join-Path $PSScriptRoot 'scripts\stop-managed.ps1'),
    (Join-Path $PSScriptRoot 'scripts\vesper-unified.ps1'),
    (Join-Path $PSScriptRoot '..\..\tools\windows.ps1')
)
foreach ($file in $files) {
    $tokens = $null
    $errors = $null
    $null = [System.Management.Automation.Language.Parser]::ParseFile(
        [IO.Path]::GetFullPath($file), [ref]$tokens, [ref]$errors)
    if ($errors.Count -gt 0) {
        throw ("Syntax error in " + $file + ": " + ($errors | Out-String))
    }
}
$inno = Get-Content (Join-Path $PSScriptRoot 'vesper.iss') -Raw
foreach ($name in @('Vesper.exe', 'runtime\webview2', 'vesper-unified.ps1', '[UninstallDelete]',
        'PiPrerequisite', 'RequirementsPageTitle', 'NodeCheckOK', 'CheckExternalRequirements',
        'WizardForm.NextButton.Enabled := Ready', 'if not CheckExternalRequirements() then')) {
    if (-not $inno.Contains($name)) { throw "Missing required installer item: $name" }
}
foreach ($name in @('sidecars', 'runtime\pi', 'runtime\python', 'runtime\tunnel', 'tools\openai-tunnel')) {
    if ($inno.Contains("{#Stage}\$name")) { throw "Legacy payload still ships: $name" }
}
Write-Output ('WINDOWS_INSTALLER_SOURCE_OK scripts=' + $files.Count)
