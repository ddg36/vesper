# Match Inno's destination paths, including app-local CRT copies. No user data.
param([Parameter(Mandatory=$true)][string]$Stage)
$ErrorActionPreference = 'Stop'
$root = (Get-Item -LiteralPath $Stage).FullName.TrimEnd('\')
$paths = New-Object 'Collections.Generic.List[string]'
$paths.Add('runtime\install-files.json')
foreach ($file in Get-ChildItem -LiteralPath $root -Recurse -File) {
    $relative = $file.FullName.Substring($root.Length + 1)
    if ($relative -eq 'runtime\webview2-installer.exe') { continue }
    if ($relative -like 'runtime\native\*') {
        if ($file.Extension -ne '.dll') { continue }
        $paths.Add($file.Name)
        $paths.Add('runtime\pi\' + $file.Name)
    } else { $paths.Add($relative) }
}
@($paths | Sort-Object -Unique) | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $root 'runtime\install-files.json') -Encoding UTF8
