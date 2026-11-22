# Installation-scoped shutdown transaction shared by Setup and uninstall.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$InstallDir,
    [ValidateSet('Inventory','Prepare','Clean','Restore','Stop','Uninstall')][string]$Action = 'Stop',
    [string]$StatePath,
    [string]$PayloadManifest,
    [string]$RetiredManifest,
    [string]$ExpectedVersion,
    [switch]$RemoveUserData
)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class VesperInstallPath {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern uint GetLongPathName(string path, StringBuilder result, uint size);
    public static string Canonical(string path) {
        var full = System.IO.Path.GetFullPath(path);
        var result = new StringBuilder(32768);
        var length = GetLongPathName(full, result, (uint)result.Capacity);
        return length > 0 && length < result.Capacity ? result.ToString() : full;
    }
    public static string[] Retire(string root, string[] paths, string[] hashes, string[] current) {
        if (paths.Length != hashes.Length) throw new ArgumentException("Invalid retired file manifest");
        var live = new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var entry in current) live.Add(entry.Replace('/', '\\'));
        var targets = new System.Collections.Generic.List<string>();
        var parents = new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var checkedDirs = new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var failures = new System.Collections.Generic.List<string>();
        int removed = 0, preserved = 0;
        for (int i = 0; i < paths.Length; i++) {
            var relative = paths[i].Replace('/', '\\');
            if (System.IO.Path.IsPathRooted(relative) || relative.Contains(":") ||
                Array.IndexOf(relative.Split('\\'), "..") >= 0 ||
                Array.IndexOf(relative.Split('\\'), ".") >= 0 || Array.IndexOf(relative.Split('\\'), "") >= 0 ||
                !(relative.StartsWith("sidecars\\", StringComparison.OrdinalIgnoreCase) ||
                  relative.StartsWith("runtime\\python\\", StringComparison.OrdinalIgnoreCase) ||
                  relative.StartsWith("runtime\\tunnel\\", StringComparison.OrdinalIgnoreCase) ||
                  relative.StartsWith("runtime\\pi\\", StringComparison.OrdinalIgnoreCase) ||
                  relative.StartsWith("tools\\openai-tunnel\\", StringComparison.OrdinalIgnoreCase) ||
                  relative.Equals("tools\\launch-aurora.ps1", StringComparison.OrdinalIgnoreCase) ||
                  relative.Equals("tools\\start-vesper-unified.bat", StringComparison.OrdinalIgnoreCase) ||
                  relative.StartsWith("browser-extension\\", StringComparison.OrdinalIgnoreCase)) ||
                !System.Text.RegularExpressions.Regex.IsMatch(hashes[i], "^[a-fA-F0-9]{64}$"))
                throw new ArgumentException("Invalid retired file manifest path or hash");
            if (System.Text.RegularExpressions.Regex.IsMatch(System.IO.Path.GetFileName(relative),
                @"^(?i:con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$"))
                throw new ArgumentException("Invalid retired device name");
            var full = Canonical(System.IO.Path.Combine(root, relative));
            if (!full.StartsWith(root + "\\", StringComparison.OrdinalIgnoreCase) || live.Contains(relative))
                throw new ArgumentException("Retired path escapes installation or overlaps current payload");
            targets.Add(full);
        }
        for (int i = 0; i < targets.Count; i++) {
            var path = targets[i];
            try {
                System.IO.FileAttributes attributes;
                try { attributes = System.IO.File.GetAttributes(path); }
                catch (System.IO.FileNotFoundException) { continue; }
                catch (System.IO.DirectoryNotFoundException) { continue; }
                if ((attributes & (System.IO.FileAttributes.ReparsePoint | System.IO.FileAttributes.Directory)) != 0)
                    throw new System.IO.IOException("Linked or non-file retired path");
                for (var dir = System.IO.Path.GetDirectoryName(path); ; dir = System.IO.Path.GetDirectoryName(dir)) {
                    if (!checkedDirs.Contains(dir)) {
                        if ((System.IO.File.GetAttributes(dir) & System.IO.FileAttributes.ReparsePoint) != 0)
                            throw new System.IO.IOException("Linked retired directory");
                        checkedDirs.Add(dir);
                    }
                    if (String.Equals(dir, root, StringComparison.OrdinalIgnoreCase)) break;
                }
                string actual;
                using (var file = System.IO.File.OpenRead(path))
                using (var sha = System.Security.Cryptography.SHA256.Create())
                    actual = BitConverter.ToString(sha.ComputeHash(file)).Replace("-", "");
                if (!String.Equals(actual, hashes[i], StringComparison.OrdinalIgnoreCase)) { preserved++; continue; }
                System.IO.File.Delete(path);
                removed++;
                for (var dir = System.IO.Path.GetDirectoryName(path);
                     !String.Equals(dir, root, StringComparison.OrdinalIgnoreCase);
                     dir = System.IO.Path.GetDirectoryName(dir)) parents.Add(dir);
            } catch (Exception ex) { failures.Add(path + ": " + ex.Message); }
        }
        var directories = new System.Collections.Generic.List<string>(parents);
        directories.Sort((a, b) => b.Length.CompareTo(a.Length));
        foreach (var dir in directories) {
            // Non-recursive: user files and directories outside the root survive.
            try { System.IO.Directory.Delete(dir, false); } catch (System.IO.IOException) {} catch (UnauthorizedAccessException) {}
        }
        failures.Insert(0, "Retired cleanup: removed=" + removed + ", modified_preserved=" + preserved + ", failures=" + failures.Count);
        return failures.ToArray();
    }
    public static string[] LockedPayload(string root, string[] paths) {
        var locked = new System.Collections.Generic.List<string>();
        var candidates = new System.Collections.Generic.List<string>();
        foreach (var relative in paths) {
            if (String.IsNullOrWhiteSpace(relative) || System.IO.Path.IsPathRooted(relative) ||
                relative.Contains(":") || Array.IndexOf(relative.Split('\\', '/'), "..") >= 0)
                throw new ArgumentException("Invalid setup payload manifest path");
            var path = Canonical(System.IO.Path.Combine(root, relative));
            if (!path.StartsWith(root + "\\", StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException("Payload manifest path escapes installation");
            var name = System.IO.Path.GetFileName(path);
            if (System.Text.RegularExpressions.Regex.IsMatch(name,
                @"^(?i:con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$|^unins\d+\.") ||
                name == ".vesper-maintenance.json") continue;
            candidates.Add(path);
        }
        foreach (var path in candidates) {
            try {
                using (System.IO.File.Open(path, System.IO.FileMode.Open,
                    System.IO.FileAccess.ReadWrite, System.IO.FileShare.None)) {}
            } catch (System.IO.FileNotFoundException) {
            } catch (System.IO.DirectoryNotFoundException) {
            } catch (Exception) { locked.Add(path); }
        }
        return locked.ToArray();
    }
}
'@
if (-not [IO.Path]::IsPathRooted($InstallDir)) { throw 'Expected an absolute installation directory' }
$Root = [VesperInstallPath]::Canonical($InstallDir).TrimEnd('\')
if ($Root -eq [IO.Path]::GetPathRoot($Root).TrimEnd('\')) { throw 'Cannot manage a drive root' }
$Exe = Join-Path $Root 'Vesper.exe'
$Marker = Join-Path $Root '.vesper-maintenance.json'
$Data = if ($env:VESPER_DATA_DIR) { $env:VESPER_DATA_DIR } else { Join-Path $env:LOCALAPPDATA 'vesper' }
function ResolveAppHttpBase($DataDir) {
    if ($env:VESPER_ADDR) { return 'http://' + $env:VESPER_ADDR }
    $value = '7785'
    $isV6 = $false
    $file = Join-Path $DataDir 'app.addr'
    if (Test-Path -LiteralPath $file -PathType Leaf) {
        $requested = (Get-Content -LiteralPath $file -Raw).Trim()
        $isV6 = $requested -match '^\[::1\]:(\d+)$'
        if ($isV6 -or $requested -match '^127\.0\.0\.1:(\d+)$') { $requested = $Matches[1] }
        $parsed = 0
        if ([int]::TryParse($requested, [ref]$parsed) -and $parsed -gt 1024 -and $parsed -le 65535) {
            $value = [string]$parsed
        }
    }
    $hostPart = if ($isV6) { '[::1]' } else { '127.0.0.1' }
    return 'http://' + $hostPart + ':' + $value
}

if (-not $StatePath) {
    $sha = [Security.Cryptography.SHA256]::Create()
    $key = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($Root.ToLowerInvariant()))).Replace('-','').Substring(0,16)
    $StatePath = Join-Path $Data "maintenance\update-$key.json"
}
$LogPath = $StatePath + '.log'
function SamePath($a, $b) {
    try { return [string]::Equals([VesperInstallPath]::Canonical($a), [VesperInstallPath]::Canonical($b), 'OrdinalIgnoreCase') } catch { return $false }
}
function Inside($path) {
    return $path -and ([VesperInstallPath]::Canonical($path)).StartsWith($Root + '\', [StringComparison]::OrdinalIgnoreCase)
}
function Log($message) {
    New-Item -ItemType Directory -Force -Path (Split-Path $StatePath) | Out-Null
    Add-Content -LiteralPath $LogPath -Value ((Get-Date -Format o) + ' ' + $message)
}
function Save($state) {
    $state | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath ($StatePath + '.tmp') -Encoding UTF8
    Move-Item -LiteralPath ($StatePath + '.tmp') -Destination $StatePath -Force
}
function ControllerPath($command) {
    if ($command -match '(?i)-File\s+"([^"]+\\vesper-unified\.ps1)"') { return $matches[1] }
    if ($command -match '(?i)-File\s+(\S+\\vesper-unified\.ps1)') { return $matches[1] }
    return $null
}
function OwnController($command) {
    $script = ControllerPath $command
    if (-not $script) { return $false }
    if ($command -match '(?i)-InstallDir\s+"([^"]+)"') { return (SamePath $matches[1] $Root) }
    if ($command -match '(?i)-InstallDir\s+(\S+)') { return (SamePath $matches[1] $Root) }
    # Historical source-tree controllers manage only the default installation.
    if (-not (SamePath $Root (Join-Path $env:LOCALAPPDATA 'Programs\Vesper'))) { return $false }
    if (SamePath $script (Join-Path $Root 'tools\vesper-unified.ps1')) { return $true }
    if (Test-Path -LiteralPath $script) {
        $source = Get-Content -LiteralPath $script -Raw
        return $source.Contains("'Programs\Vesper'") -and $source.Contains('Vesper Unified controller:')
    }
    return $false
}
function KnownLegacyVesperTask($task) {
    # Historical 0.6.x test installers created scheduled tasks outside the
    # installed app. Remove them only when the entire action is recognizable.
    # A task belonging to another surviving Vesper installation is not ours.
    if ($Action -ne 'Uninstall' -or $task.TaskPath -ne '\') { return $false }
    $actions = @($task.Actions)
    if ($actions.Count -ne 1) { return $false }
    $entry = $actions[0]
    if ($task.TaskName -match '^VesperLaunch[0-9]{8}$') {
        $oldExe = Join-Path $env:LOCALAPPDATA 'Programs\Vesper\Vesper.exe'
        return (-not $entry.Arguments) -and (SamePath $entry.Execute $oldExe) -and
            ((SamePath $oldExe $Exe) -or -not (Test-Path -LiteralPath $oldExe -PathType Leaf))
    }
    if ($task.TaskName -match '^VesperInstall([0-9]{8})$') {
        $date = $matches[1]
        $oldInstaller = Join-Path $env:USERPROFILE "Downloads\Vesper-Setup-0.6.0-$date-x64.exe"
        $oldLog = Join-Path $env:USERPROFILE "Downloads\vesper-install-$date.log"
        $expected = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG="' + $oldLog + '"'
        return (SamePath $entry.Execute $oldInstaller) -and
            ([string]::Equals(([string]$entry.Arguments).Trim(), $expected,
                [StringComparison]::OrdinalIgnoreCase))
    }
    return $false
}
function Inventory {
    $all = @(Get-CimInstance Win32_Process)
    if ($Action -eq 'Uninstall' -and $RemoveUserData) {
        # Tauri WebView2 can outlive the parent executable. It is a shared
        # Microsoft runtime: never kill other applications' WebView processes.
        $foreign = @($all | Where-Object {
            $_.Name -eq 'Vesper.exe' -and $_.ExecutablePath -and
            -not (SamePath $_.ExecutablePath $Exe)
        })
        if ($foreign.Count) { throw 'Another Vesper instance is running; cannot remove the shared WebView2 profile' }
    }
    # The installer may itself be a descendant of Vesper's update API. Protect
    # its ancestor chain up to (but excluding) the application being updated.
    $protected = @{}; $ancestorId = $PID
    while ($ancestorId -and -not $protected.ContainsKey([int]$ancestorId)) {
        $ancestor = $all | Where-Object ProcessId -eq $ancestorId | Select-Object -First 1
        if (-not $ancestor -or (SamePath $ancestor.ExecutablePath $Exe)) { break }
        $protected[[int]$ancestorId] = $true
        $ancestorId = $ancestor.ParentProcessId
    }
    $owned = @{}
    $profileArg = '--user-data-dir="' + (Join-Path $env:LOCALAPPDATA 'com.vesper.app\EBWebView') + '"'
    foreach ($p in $all) {
        if ($protected.ContainsKey([int]$p.ProcessId)) { continue }
        if ($Action -eq 'Uninstall' -and $RemoveUserData -and
            $p.Name -eq 'msedgewebview2.exe' -and $p.CommandLine -and
            $p.CommandLine.IndexOf($profileArg, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
            $p.CommandLine -match '(?i)--webview-exe-name=Vesper\.exe(?:\s|$)') {
            $owned[[int]$p.ProcessId] = $p
        }
        elseif ((Inside $p.ExecutablePath) -and $p.Name -notmatch '^(unins|Vesper-Setup)') { $owned[[int]$p.ProcessId] = $p }
        elseif ($p.Name -in @('powershell.exe','pwsh.exe') -and (OwnController $p.CommandLine)) { $owned[[int]$p.ProcessId] = $p }
    }
    # Snapshot descendants before parents exit; creation times guard PID reuse.
    do {
        $added = $false
        foreach ($p in $all) {
            if ($protected.ContainsKey([int]$p.ProcessId) -or $owned.ContainsKey([int]$p.ProcessId)) { continue }
            $parent = $owned[[int]$p.ParentProcessId]
            if ($parent -and $p.CreationDate -ge $parent.CreationDate -and $p.Name -notmatch '^(unins|Vesper-Setup)') {
                $owned[[int]$p.ProcessId] = $p; $added = $true
            }
        }
    } while ($added)
    return @($owned.Values)
}
function StopIdentity($item) {
    $current = Get-CimInstance Win32_Process -Filter "ProcessId=$($item.ProcessId)"
    if (-not $current) { return }
    if ($current.CreationDate -ne $item.CreationDate -or -not (SamePath $current.ExecutablePath $item.ExecutablePath)) {
        Log "Skipping exited or reused process identity: $($item.ProcessId)"
        return
    }
    $process = Get-Process -Id $item.ProcessId -ErrorAction SilentlyContinue
    if (-not $process) { return }
    try {
        if ($process.MainWindowHandle -ne 0) { $null = $process.CloseMainWindow() }
        if (-not $process.WaitForExit(2000)) {
            Log "Forcing verified process after close timeout: PID=$($item.ProcessId) image=$($item.ExecutablePath)"
            $process.Kill()
            if (-not $process.WaitForExit(10000)) { throw "Process did not exit: $($item.ProcessId)" }
        }
    } finally { $process.Dispose() }
}
function StartDetached([string]$command) {
    # WMI creates the process outside Setup's wait/pipe tree. Explicit environment
    # preserves isolated data/ports without placing credentials on a command line.
    $startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{
        ShowWindow=[uint16]0; CreateFlags=[uint32]0x08000400
        EnvironmentVariables=[string[]]@(Get-ChildItem Env: | ForEach-Object { $_.Name + '=' + $_.Value })
    }
    $result = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
        CommandLine=$command; CurrentDirectory=$Root; ProcessStartupInformation=$startup
    }
    if ($result.ReturnValue -ne 0) { throw "Detached restart failed: $($result.ReturnValue)" }
    Log "Restarted owned component PID=$($result.ProcessId)"
}
function ReadInstanceProof($headers) {
    $instance = [Guid]::Empty
    try {
        $values = if ($headers -is [Collections.IDictionary]) {
            @($headers['x-vesper-mcp-instance'])
        } else {
            @($headers.GetValues('x-vesper-mcp-instance'))
        }
        $values = @($values)
        if ($values.Count -eq 1 -and [Guid]::TryParseExact($values[0], 'D', [ref]$instance) -and $instance -ne [Guid]::Empty) {
            return $instance
        }
    } catch {}
    return $null
}
function TestMcpChallenge([string]$url, [Guid]$instance) {
    $body = '{"jsonrpc":"2.0","id":1,"method":"ping"}'
    $headers = @{ Authorization='Bearer vesper-forwarding-probe'; 'ngrok-skip-browser-warning'='1' }
    for ($attempt = 0; $attempt -lt 15; $attempt++) {
        try {
            $null = Invoke-WebRequest -Uri $url -UseBasicParsing -Method Post -Body $body -Headers $headers `
                -ContentType 'application/json' -TimeoutSec 2 -MaximumRedirection 0
        } catch {
            $response = $_.Exception.Response
            if ($response -and [int]$response.StatusCode -eq 401 -and (ReadInstanceProof $response.Headers) -eq $instance) {
                return $true
            }
        }
        Start-Sleep -Seconds 1
    }
    return $false
}
function Restore($state) {
    if (-not (SamePath $state.root $Root)) { throw 'Recovery state belongs to another installation' }
    $failures = @()
    foreach ($task in $state.tasks) {
        try { if ($task.enabled) { Enable-ScheduledTask -TaskPath $task.path -TaskName $task.name | Out-Null } }
        catch { $failures += "task $($task.name): $($_.Exception.Message)" }
    }
    foreach ($service in $state.services) {
        try { Set-Service -Name $service.name -StartupType (@{Auto='Automatic';Manual='Manual';Disabled='Disabled'}[$service.mode]) }
        catch { $failures += "service $($service.name): $($_.Exception.Message)" }
    }
    if ($failures.Count) { throw ($failures -join '; ') }
    if (Test-Path -LiteralPath $Marker) { Remove-Item -LiteralPath $Marker -Force }
    foreach ($service in $state.services) { if ($service.running) { Start-Service -Name $service.name } }
    if ($state.wasRunning -and (Test-Path -LiteralPath $Exe)) {
        if (-not @(Get-CimInstance Win32_Process -Filter "Name='Vesper.exe'" | Where-Object { SamePath $_.ExecutablePath $Exe }).Count) {
            $command = "`"$Exe`""
            if (-not $state.wasDesktop) { $command += ' --headless' }
            StartDetached $command
        }
    }
    if ($state.supervisor) {
        $controller = Join-Path $Root 'tools\vesper-unified.ps1'
        StartDetached "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$controller`" -Action Supervise -InstallDir `"$Root`""
    }
    if ($ExpectedVersion -and $state.wasRunning) {
        $base = ResolveAppHttpBase $Data
        $instance = $null
        for ($i = 0; $i -lt 60; $i++) {
            try {
                $health = Invoke-WebRequest -Uri "$base/health" -UseBasicParsing -TimeoutSec 2 -MaximumRedirection 0
                $body = $health.Content | ConvertFrom-Json
                if ($body.version -eq $ExpectedVersion -and $body.status -eq 'ok') {
                    $instance = ReadInstanceProof $health.Headers
                    if ($instance) { break }
                }
            } catch {}
            Start-Sleep -Seconds 1
        }
        if (-not $instance) { throw "Updated backend did not report version $ExpectedVersion at $base/health" }
        Log "Updated backend verified: version=$ExpectedVersion"
        $configFile = Join-Path $Data 'mcp-host.json'
        if (Test-Path -LiteralPath $configFile) {
            $config = Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json
            $port = $config.local_port
            if ($config.enabled -and $port -is [ValueType] -and $port -ge 1024 -and $port -le 65535) {
                if (-not (TestMcpChallenge "http://127.0.0.1:$port/mcp" $instance)) {
                    throw 'Native MCP did not return its authentication challenge after the update'
                }
                Log "Native MCP listener verified on its configured local port $port"
            }
            $ngrokFile = Join-Path $Data 'ngrok.json'
            if ($config.enabled -and (Test-Path -LiteralPath $ngrokFile)) {
                $ngrok = Get-Content -LiteralPath $ngrokFile -Raw | ConvertFrom-Json
                if ($ngrok.native_mcp_enabled -eq $true) {
                    $domain = $null
                    if (-not [Uri]::TryCreate([string]$ngrok.public_url, [UriKind]::Absolute, [ref]$domain) -or
                        $domain.Scheme -ne 'https' -or $domain.HostNameType -ne [UriHostNameType]::Dns -or
                        $domain.Host -notlike '*.*' -or
                        -not $domain.IsDefaultPort -or $domain.UserInfo -or $domain.Query -or $domain.Fragment -or
                        $domain.AbsolutePath.TrimEnd('/') -notin @('', '/mcp')) {
                        throw 'The configured native ngrok domain is invalid'
                    }
                    $publicMcp = $domain.GetLeftPart([UriPartial]::Authority) + '/mcp'
                    if (-not (TestMcpChallenge $publicMcp $instance)) {
                        throw 'The configured ngrok endpoint did not forward to this Vesper after the update'
                    }
                    Log 'Public ngrok route verified on the restored native MCP instance'
                }
            }
        }
    }
    $state.phase = 'restored'; Save $state; Log 'Startup state restored'
}
if ($Action -eq 'Inventory') {
    Inventory | Select-Object ProcessId,ParentProcessId,ExecutablePath,CreationDate | ConvertTo-Json
    exit 0
}
$digest = [Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($Root.ToLowerInvariant()))
$guard = New-Object Threading.Mutex($false, ('Local\VesperInstall-' + [BitConverter]::ToString($digest).Replace('-','')))
try { $acquired = $guard.WaitOne(0) } catch [Threading.AbandonedMutexException] { $acquired = $true }
if (-not $acquired) { throw 'Another maintenance operation owns this installation' }
try {
New-Item -ItemType Directory -Force -Path (Split-Path $StatePath) | Out-Null
if ($Action -eq 'Clean') {
    $state = Get-Content -LiteralPath $StatePath -Raw | ConvertFrom-Json
    if ($state.phase -ne 'prepared' -or -not (SamePath $state.root $Root)) { throw 'Cleanup requires a prepared installation transaction' }
    if (-not $RetiredManifest -or -not $PayloadManifest) { throw 'Cleanup requires both release manifests' }
    $retired = Get-Content -LiteralPath $RetiredManifest -Raw | ConvertFrom-Json
    $current = Get-Content -LiteralPath $PayloadManifest -Raw | ConvertFrom-Json
    $result = [VesperInstallPath]::Retire($Root, [string[]]$retired.files.path, [string[]]$retired.files.sha256, [string[]]$current)
    foreach ($message in $result) { Log $message }
    if ($result.Length -gt 1) { throw 'Some retired package files could not be removed; see maintenance log' }
    exit 0
}
if ($Action -eq 'Restore') {
    if (Test-Path -LiteralPath $StatePath) {
        $state = Get-Content -LiteralPath $StatePath -Raw | ConvertFrom-Json
        if ($state.phase -ne 'restored') { Restore $state }
    }
    exit 0
}
if (Test-Path -LiteralPath $Marker) { throw "Pending maintenance; use -Action Restore -StatePath `"$StatePath`". Log: $LogPath" }
$processes = @(Inventory)
$tasks = @(Get-ScheduledTask | Where-Object {
    (KnownLegacyVesperTask $_) -or
    @($_.Actions | Where-Object { (OwnController $_.Arguments) -or (SamePath $_.Execute $Exe) }).Count
})
$services = @(Get-CimInstance Win32_Service | Where-Object {
    $image = if ($_.PathName -match '^"([^"]+)"') { $matches[1] } else { ($_.PathName -split '\s+')[0] }
    Inside $image
})
if ($Action -eq 'Uninstall') {
    foreach ($task in $tasks) {
        if (-not (KnownLegacyVesperTask $task) -and
            @($task.Actions | Where-Object { -not ((OwnController $_.Arguments) -or (SamePath $_.Execute $Exe)) }).Count) {
            throw "Cannot uninstall a shared startup task: $($task.TaskName)"
        }
    }
}
$backends = @($processes | Where-Object { SamePath $_.ExecutablePath $Exe })
$state = [pscustomobject]@{
    root=$Root; phase='prepared'; wasRunning=($backends.Count -gt 0)
    wasDesktop=(@($backends | Where-Object { $_.CommandLine -and $_.CommandLine -notmatch '(?i)(?:^|\s)--headless(?:\s|$)' }).Count -gt 0)
    supervisor=(@($processes | Where-Object { OwnController $_.CommandLine }).Count -gt 0)
    tasks=@($tasks | ForEach-Object { @{name=$_.TaskName;path=$_.TaskPath;enabled=[bool]$_.Settings.Enabled} })
    services=@($services | ForEach-Object { @{name=$_.Name;mode=$_.StartMode;running=($_.State -eq 'Running')} })
}
Save $state
try {
    if (Test-Path -LiteralPath $Root) { Copy-Item -LiteralPath $StatePath -Destination $Marker }
    Log "Preparing installation; owned processes=$($processes.Count), tasks=$($tasks.Count), services=$($services.Count)"
    foreach ($task in $tasks) { Disable-ScheduledTask -InputObject $task | Out-Null }
    foreach ($service in $services) {
        Set-Service -Name $service.Name -StartupType Disabled
        Stop-Service -Name $service.Name
        (Get-Service -Name $service.Name).WaitForStatus('Stopped', [TimeSpan]::FromSeconds(15))
    }
    foreach ($p in @($processes | Sort-Object @{e={if (OwnController $_.CommandLine) {0} elseif (SamePath $_.ExecutablePath $Exe) {1} else {2}}})) { StopIdentity $p }
    foreach ($p in @(Inventory)) { StopIdentity $p }
    if (@(Inventory).Count) { throw 'Owned processes are still running' }
    $locked = @()
    if ($Action -eq 'Prepare' -and (Test-Path -LiteralPath $Root)) {
        $scan = [Diagnostics.Stopwatch]::StartNew()
        $paths = if ($PayloadManifest) {
            $entries = Get-Content -LiteralPath $PayloadManifest -Raw | ConvertFrom-Json
            foreach ($entry in $entries) { if ($entry -isnot [string]) { throw 'Invalid setup payload manifest path' } }
            $entries
        } else { Get-ChildItem -LiteralPath $Root -Recurse -File | ForEach-Object { $_.FullName.Substring($Root.Length + 1) } }
        # Keep filesystem work in one compiled loop instead of invoking several
        # PowerShell providers for every packaged file.
        $locked = @([VesperInstallPath]::LockedPayload($Root, [string[]]$paths))
        foreach ($path in $locked) { Log "Locked payload: $path" }
        Log "Payload lock scan: files=$($paths.Count), elapsed_ms=$($scan.ElapsedMilliseconds)"
    }
    if ($locked.Count) { throw "Payload files unavailable: $($locked.Count). See $LogPath" }
    Log 'Owned processes exited and existing payload files are unlocked'
    if ($Action -in @('Stop','Uninstall')) {
        if (Test-Path -LiteralPath $Marker) { Remove-Item -LiteralPath $Marker -Force }
        $state.phase = 'stopped'; Save $state
    }
} catch {
    Log $_.Exception.Message
    if ($state.phase -eq 'prepared') {
        try { Restore $state } catch { Log ("Recovery error: " + $_.Exception.Message) }
    }
    throw
}
if ($Action -eq 'Uninstall') {
    # Revalidate ownership immediately before removing persistent startup entries.
    # Never unregister a multi-action task that also launches unrelated software.
    foreach ($task in $tasks) {
        $current = Get-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -ErrorAction SilentlyContinue
        if (-not $current) { continue }
        $foreign = @($current.Actions | Where-Object { -not ((OwnController $_.Arguments) -or (SamePath $_.Execute $Exe)) })
        if (($foreign.Count -and -not (KnownLegacyVesperTask $current)) -or -not @($current.Actions).Count) {
            throw "Preserved a changed or shared startup task: $($task.TaskName)"
        }
        Unregister-ScheduledTask -InputObject $current -Confirm:$false
    }
    foreach ($service in $services) {
        $current = Get-CimInstance Win32_Service | Where-Object Name -eq $service.Name
        if (-not $current) { continue }
        $image = if ($current.PathName -match '^"([^"]+)"') { $matches[1] } else { ($current.PathName -split '\s+')[0] }
        if (-not (Inside $image)) { throw "Preserved a changed service: $($service.Name)" }
        $result = Invoke-CimMethod -InputObject $current -MethodName Delete
        if ($result.ReturnValue -ne 0) { throw "Cannot remove owned service $($service.Name): $($result.ReturnValue)" }
    }
    $state.phase = 'uninstalled'; Save $state
    Log 'Owned startup entries removed; program files can now be uninstalled'
}
} finally {
    $guard.ReleaseMutex()
    $guard.Dispose()
}
