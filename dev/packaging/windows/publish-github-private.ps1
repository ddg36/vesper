# Publish a complete Vesper Unified build to ONE private GitHub repository.
# Use 'gh auth login' once on the development laptop, or set GITHUB_TOKEN
# in the current process. No tokens are written into release artifacts.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$Repository,
    [Parameter(Mandatory=$true)][string]$Installer,
    [Parameter(Mandatory=$true)][string]$Version,
    [string]$BrowserExtension = ""
)
$ErrorActionPreference = 'Stop'
if ($Repository -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$' -or
    $Repository.Contains('..') -or $Repository.StartsWith('.') -or
    $Version -notmatch '^\d+\.\d+\.\d+(-[A-Za-z0-9.-]+)?$') {
    throw 'Invalid private repository or release version.'
}
# Do not publish a stale or partial snapshot while parallel agents are editing.
# Integrate and verify the completed work from every agent, then freeze/build.
$sourceRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).ProviderPath
$gitCommand = Get-Command git -ErrorAction SilentlyContinue
if (-not $gitCommand) { throw 'Git is required to verify the release source revision.' }
$branch = @(& $gitCommand.Source -C $sourceRoot branch --show-current 2>$null)
if ($LASTEXITCODE -ne 0 -or $branch.Count -ne 1 -or $branch[0] -ne 'main') {
    throw 'Stable releases must be built from the reviewed main branch.'
}
$pending = @(& $gitCommand.Source -C $sourceRoot status --porcelain=v1 --untracked-files=normal 2>$null)
if ($LASTEXITCODE -ne 0) { throw 'Unable to verify release source cleanliness.' }
if ($pending.Count -gt 0) {
    throw 'Uncommitted or untracked work remains. Review and integrate completed agent changes before creating a stable release; leave active work untouched.'
}
$head = @(& $gitCommand.Source -C $sourceRoot rev-parse HEAD 2>$null)
$tracking = @(& $gitCommand.Source -C $sourceRoot rev-parse refs/remotes/origin/main 2>$null)
if ($head.Count -ne 1 -or $tracking.Count -ne 1 -or $head[0] -ne $tracking[0]) {
    throw 'Release source differs from origin/main. Push and verify the reviewed commit first.'
}
$token = $env:GITHUB_TOKEN
if (-not $token) {
    $git = Get-Command git -ErrorAction SilentlyContinue
    if ($git) {
        # Reuse the existing noninteractive Git Credential Manager login.
        # Never print or persist the credential in release metadata or logs.
        $oldPrompt = $env:GIT_TERMINAL_PROMPT
        $oldInteractive = $env:GCM_INTERACTIVE
        try {
            $env:GIT_TERMINAL_PROMPT = '0'
            $env:GCM_INTERACTIVE = 'never'
            $credential = @(('protocol=https' + "`n" + 'host=github.com' + "`n`n") | & $git.Source credential fill 2>$null)
            if ($LASTEXITCODE -eq 0 -and $credential -contains 'protocol=https' -and $credential -contains 'host=github.com') {
                $secret = @($credential | Where-Object { $_ -clike 'password=*' } | Select-Object -First 1)
                if ($secret.Count -eq 1) { $token = $secret[0].Substring(9) }
            }
        } finally {
            $env:GIT_TERMINAL_PROMPT = $oldPrompt
            $env:GCM_INTERACTIVE = $oldInteractive
        }
    }
}
if (-not $token) {
    $cli = Get-Command gh -ErrorAction SilentlyContinue
    if ($cli) { $token = (& $cli.Source auth token 2>$null | Select-Object -First 1) }
}
if (-not $token -or $token -cnotmatch '^[!-~]{20,2048}$') {
    throw 'GitHub authorization required: sign in with Git Credential Manager or gh, or provide GITHUB_TOKEN.'
}
$headers = @{
    Authorization = "Bearer $token"
    Accept = 'application/vnd.github+json'
    'X-GitHub-Api-Version' = '2022-11-28'
    'User-Agent' = 'Vesper-Private-Updates/1.0'
}
$base = "https://api.github.com/repos/$Repository"
$info = Invoke-RestMethod -Method Get -Uri $base -Headers $headers
if ($info.private -ne $true) { throw 'Refusing to publish Vesper builds into a public repository.' }
# The remote-tracking ref can be stale; check the actual GitHub main SHA.
$remoteMain = Invoke-RestMethod -Method Get -Uri "$base/git/ref/heads/main" -Headers $headers
if ($remoteMain.object.sha -ne $head[0]) {
    throw 'GitHub main has changed since this source was reviewed. Synchronize, retest and rebuild before publishing.'
}
$target = (Resolve-Path -LiteralPath $Installer).ProviderPath
if ([IO.Path]::GetFileName($target) -ne "Vesper-Setup-$Version-x64.exe") {
    throw 'Installer must be a complete Vesper-Setup-<version>-x64.exe matching the version.'
}
if ($BrowserExtension) {
    $BrowserExtension = (Resolve-Path -LiteralPath $BrowserExtension).ProviderPath
    if ([IO.Path]::GetFileName($BrowserExtension) -notmatch '^Aurora-Hub-\d+(?:\.\d+){1,3}\.zip$') {
        throw 'The browser extension must be a versioned Aurora-Hub ZIP.'
    }
}
$temporary = Join-Path $env:TEMP ("vesper-gh-release-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $temporary | Out-Null
try {
    & (Join-Path $PSScriptRoot 'publish-update.ps1') -Installer $target -Version $Version -Channel stable -OutputDir $temporary | Out-Null
    if (-not (Test-Path (Join-Path $temporary 'stable\manifest.json'))) {
        throw 'Local update manifest was not generated.'
    }
    # A parallel agent could change files while the manifest is generated.
    $stillHead = @(& $gitCommand.Source -C $sourceRoot rev-parse HEAD 2>$null)
    $stillDirty = @(& $gitCommand.Source -C $sourceRoot status --porcelain=v1 --untracked-files=normal 2>$null)
    if ($stillHead.Count -ne 1 -or $stillHead[0] -ne $head[0] -or $stillDirty.Count -ne 0) {
        throw 'Release source changed during packaging. Integrate, retest and rebuild before publishing.'
    }
    $tag = "v$Version"
    try {
        $existing = Invoke-RestMethod -Method Get -Uri "$base/releases/tags/$tag" -Headers $headers
        if ($existing) { throw "Release $tag already exists. Use a new version instead of overwriting a published release." }
    } catch {
        $responseCode = [int]$_.Exception.Response.StatusCode
        if ($responseCode -ne 404) { throw }
    }
    $payload = @{
        tag_name = $tag
        name = "Vesper $Version"
        body = "Vesper Unified (including native Aurora and MCP) for Windows x64. Aurora Hub is provided as a separate browser-extension ZIP and must be installed or reloaded in the browser independently."
        draft = $true
        prerelease = $false
    } | ConvertTo-Json
    $release = Invoke-RestMethod -Method Post -Uri "$base/releases" -Headers $headers -Body $payload -ContentType 'application/json'
    if (-not $release.id -or -not $release.upload_url) { throw 'GitHub did not return a release upload endpoint.' }
    $uploadEndpoint = ($release.upload_url -replace '\{.*$', '')
    if (-not $uploadEndpoint.StartsWith("https://uploads.github.com/repos/$Repository/releases/")) {
        throw 'Unexpected GitHub upload address.'
    }
    $assets = @($target, (Join-Path $temporary 'stable\manifest.json'))
    if ($BrowserExtension) { $assets += $BrowserExtension }
    foreach ($asset in $assets) {
        $name = [Uri]::EscapeDataString([IO.Path]::GetFileName($asset))
        $url = "$uploadEndpoint" + "?name=$name"
        $uploaded = Invoke-RestMethod -Method Post -Uri $url -Headers $headers -InFile $asset -ContentType 'application/octet-stream'
        if ($uploaded.state -ne 'uploaded' -or $uploaded.name -ne [IO.Path]::GetFileName($asset) -or
            [long]$uploaded.size -ne (Get-Item -LiteralPath $asset).Length) {
            throw 'GitHub returned inconsistent release asset metadata.'
        }
        if ($uploaded.digest) {
            $localHash = (Get-FileHash -LiteralPath $asset -Algorithm SHA256).Hash.ToLowerInvariant()
            if ($uploaded.digest -ne "sha256:$localHash") { throw 'GitHub asset hash mismatch.' }
        }
    }
    $published = Invoke-RestMethod -Method Patch -Uri "$base/releases/$($release.id)" -Headers $headers -Body '{"draft":false}' -ContentType 'application/json'
    if ($published.draft -or $published.prerelease) { throw 'GitHub release was not published as stable.' }
    Write-Output "PRIVATE_RELEASE_PUBLISHED=$Repository/$tag"
} finally {
    $token = $null
    Remove-Item -LiteralPath $temporary -Recurse -Force -ErrorAction SilentlyContinue
}
