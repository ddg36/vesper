# Secure MCP Tunnel for Vesper (OpenAI tunnel-client v0.0.20)
# Does not touch Ngrok or Aurora development. Setup prompts locally for a
# restricted runtime key, encrypts it with Windows CurrentUser DPAPI.
[CmdletBinding()]
param(
  [ValidateSet('Setup','Start','Stop','Status')][string]$Action='Status',
  [string]$TunnelId=''
)
$ErrorActionPreference='Stop'
if ($Action -in @('Setup','Start')) {
  # A supervisor can inherit another PowerShell version's module search path.
  # Load DPAPI commands from this host's own module, never from that search path.
  Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
}
$Root=Split-Path -Parent $PSCommandPath
$Client=Join-Path $Root 'v0.0.20\tunnel-client.exe'
if (-not (Test-Path -LiteralPath $Client)) {
  $Client=[IO.Path]::GetFullPath((Join-Path $Root '..\..\runtime-openai-tunnel\v0.0.20\tunnel-client.exe'))
}
$Data=if ($env:VESPER_DATA_DIR) { $env:VESPER_DATA_DIR } else { Join-Path $env:LOCALAPPDATA 'vesper' }
$Profiles=Join-Path $Data 'openai-tunnel\profiles'
$Profile=Join-Path $Profiles 'vesper-unified.yaml'
$Secrets=Join-Path $Data 'secrets'
$KeyFile=Join-Path $Secrets 'openai-tunnel.dpapi'
$McpFile=Join-Path $Secrets 'mcp-gateway-token.txt'
$PidFile=Join-Path $Data 'openai-tunnel.pid'
$HealthFile=Join-Path $Data 'openai-tunnel-health-url.txt'
# Preserve a connection configured by an older installation, locally only.
# Setup never ships this profile or copies it from the build machine.
$LegacyProfile=Join-Path $Root 'profiles\vesper-unified.yaml'
if (-not(Test-Path -LiteralPath $Profile) -and (Test-Path -LiteralPath $LegacyProfile)) {
  New-Item -ItemType Directory -Path $Profiles -Force | Out-Null
  Copy-Item -LiteralPath $LegacyProfile -Destination $Profile
}
if (Test-Path -LiteralPath $Profile) {
  $profileText=Get-Content -LiteralPath $Profile -Raw
  $match=[regex]::Match($profileText, '(?m)^\s*tunnel_id:\s*"?(tunnel_[a-z0-9]+)"?\s*$')
  if (-not $match.Success) { throw 'Invalid local OpenAI tunnel profile.' }
  if ($TunnelId -and $TunnelId -ne $match.Groups[1].Value) { throw 'A different tunnel is already configured.' }
  $TunnelId=$match.Groups[1].Value
}
function OwnedProcess {
  if (-not $TunnelId) { return $null }
  if (-not(Test-Path $PidFile)) { return $null }
  $pidText=(Get-Content $PidFile -Raw).Trim()
  if ($pidText -notmatch '^\d+$') { return $null }
  $info=Get-CimInstance Win32_Process -Filter ("ProcessId="+$pidText)
  if (-not $info -or -not $info.ExecutablePath) { return $null }
  if (-not [string]::Equals([IO.Path]::GetFullPath($Client),[IO.Path]::GetFullPath($info.ExecutablePath),[StringComparison]::OrdinalIgnoreCase)) { return $null }
  if (-not $info.CommandLine.Contains($TunnelId) -and -not $info.CommandLine.Contains('vesper-unified')) { return $null }
  return $info
}
switch($Action){
 'Setup' {
   if (-not(Test-Path -LiteralPath $Profile)) {
     if ($TunnelId -notmatch '^tunnel_[a-z0-9]{16,}$') { throw 'Provide your own tunnel identifier with -TunnelId.' }
   }
   New-Item -ItemType Directory -Force -Path $Secrets|Out-Null
   if(Test-Path $KeyFile){throw 'Runtime key already configured. Do not overwrite without explicit rotation.'}
   Write-Host 'Paste your new Tunnels Read+Use API key. Input stays hidden.'
   $secure=Read-Host -AsSecureString 'OpenAI tunnel runtime key'
   if(-not $secure -or $secure.Length -lt 30){throw 'Missing or short key'}
   [IO.File]::WriteAllText($KeyFile,(ConvertFrom-SecureString -SecureString $secure))
   if (-not(Test-Path -LiteralPath $Profile)) {
     New-Item -ItemType Directory -Path $Profiles -Force | Out-Null
     $config=@"
config_version: 1
control_plane:
  base_url: "https://api.openai.com"
  tunnel_id: "$TunnelId"
  api_key: "env:CONTROL_PLANE_API_KEY"
health:
  listen_addr: "127.0.0.1:0"
admin_ui:
  open_browser: false
log:
  level: info
  format: json
mcp:
  server_urls:
    - channel: main
      url: "http://127.0.0.1:7785/mcp"
"@
     [IO.File]::WriteAllText($Profile,$config)
   }
   Write-Host 'DPAPI_RUNTIME_KEY_SAVED'
   break
 }
 'Status' {
   $p=OwnedProcess
   if(-not $p){Write-Host 'VESPER_TUNNEL=STOPPED';break}
   if(Test-Path $HealthFile){
     $url=(Get-Content $HealthFile -Raw).Trim()
     if($url -match '^http://127\.0\.0\.1:\d+$'){
       try{$null=Invoke-WebRequest -Uri ($url+'/readyz') -UseBasicParsing -TimeoutSec 3;Write-Host 'VESPER_TUNNEL=READY';break}catch{}
     }
   }
   Write-Host 'VESPER_TUNNEL=RUNNING_NOT_READY'
   break
 }
 'Stop' {
   $p=OwnedProcess
   if($p){Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop}
   if(Test-Path $PidFile){Remove-Item $PidFile -Force}
   Write-Host 'VESPER_TUNNEL=STOPPED'
   break
 }
 'Start' {
   if(OwnedProcess){Write-Host 'VESPER_TUNNEL=ALREADY_RUNNING';break}
   if(-not(Test-Path -LiteralPath $Profile)){throw 'OpenAI tunnel not configured. Use -Action Setup -TunnelId <your-tunnel-id> first.'}
   if(-not(Test-Path $KeyFile)){throw 'Runtime key not configured. Use -Action Setup first.'}
   if(-not(Test-Path $McpFile)){throw 'Vesper MCP bearer not found. Launch Vesper first.'}
   if(-not(Test-Path $Client)){throw 'tunnel-client.exe not installed.'}
   $localToken=(Get-Content $McpFile -Raw).Trim()
   if($localToken.Length -lt 32){throw 'Invalid local Vesper MCP bearer.'}
   $secure=ConvertTo-SecureString (Get-Content $KeyFile -Raw)
   $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
   try{
     $key=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
     if(-not $key.StartsWith('sk-')){throw 'Invalid runtime key format'}
     $env:CONTROL_PLANE_API_KEY=$key
     $env:VESPER_TUNNEL_MCP_AUTH='Bearer '+$localToken
     $args=@('run','--profile','vesper-unified','--profile-dir',('"'+$Profiles+'"'), '--mcp.extra-headers=Authorization:env:VESPER_TUNNEL_MCP_AUTH','--mcp.discovery-extra-headers=Authorization:env:VESPER_TUNNEL_MCP_AUTH','--health.listen-addr','127.0.0.1:0','--health.url-file',('"'+$HealthFile+'"'))
     if(Test-Path $HealthFile){Remove-Item $HealthFile -Force}
     $p=Start-Process -FilePath $Client -ArgumentList $args -WorkingDirectory $Root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $Data 'openai-tunnel.log') -RedirectStandardError (Join-Path $Data 'openai-tunnel.err.log')
     [IO.File]::WriteAllText($PidFile,[string]$p.Id)
   }finally{
     [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
     $key=$null;$localToken=$null
     Remove-Item Env:CONTROL_PLANE_API_KEY -ErrorAction SilentlyContinue
     Remove-Item Env:VESPER_TUNNEL_MCP_AUTH -ErrorAction SilentlyContinue
   }
   Start-Sleep -Seconds 2
   if(-not(OwnedProcess)){throw 'Tunnel client exited. Review local tunnel logs.'}
   Write-Host 'VESPER_TUNNEL=STARTED'
   Write-Host ('TUNNEL_ID='+$TunnelId)
   break
 }
}
