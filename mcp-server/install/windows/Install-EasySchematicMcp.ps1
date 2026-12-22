<#
.SYNOPSIS
  Install or update the EasySchematic MCP server on a Windows PC and register it with Claude.

.DESCRIPTION
  Lets Claude (Claude Desktop and/or Claude Code) read and edit the EasySchematic drawing open in
  this PC's browser. No GitHub account, token or Git needed: only Node.js 20+ (with npm).

  What it does, in order:
    1. Checks Node.js 20+ and npm (and Git for -Source Git); gives the winget command if missing.
    2. Gets the MCP server source:
         The latest release by default, which is the version easyschematic.live runs; -Branch
         installs a branch instead (master for beta.easyschematic.live).
         -Source Zip (default): downloads it as a zip from GitHub (no Git needed) and keeps
           only mcp-server/ and src/mcp/.
         -Source Git: a sparse clone (mcp-server/ and src/mcp/ only).
    3. Builds it (npm ci + npm run build); -Test also runs its unit tests. The previous build is
       kept until the new one is in place.
    4. Creates a pairing token once (token.txt, readable by this Windows user only) and reuses it
       on every update, so the browser stays paired.
    5. Registers the server with Claude Desktop (config backed up first) and/or Claude Code.
    6. Starts the built server on a spare port and asks it for its tool list, to prove it runs.
    7. Copies the pairing token to the clipboard and prints the browser steps.

  Run it again at any time to update. The MCP server should match the editor version you use;
  for a self-hosted editor, install from the same branch/fork it was built from.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\Install-EasySchematicMcp.ps1

.EXAMPLE
  .\Install-EasySchematicMcp.ps1 -Origins 'https://schematics.example.com' -Client ClaudeCode

.EXAMPLE
  .\Install-EasySchematicMcp.ps1 -Uninstall
#>
[CmdletBinding()]
param(
  # Where the server source, build and token live (per Windows user).
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'EasySchematic\Mcp'),
  [ValidateSet('Zip', 'Git')][string]$Source = 'Zip',
  # Repository to install from (a fork works too), and optionally a branch. Without -Branch
  # the latest release is installed: a newer server refuses to pair with an older editor.
  [string]$RepoUrl = 'https://github.com/duremovich/EasySchematic.git',
  [string]$Branch = '',
  # Browser origin(s) allowed to connect, comma separated. localhost / 127.0.0.1 are always
  # allowed; add your own domain for a self-hosted editor.
  [string]$Origins = 'https://easyschematic.live',
  # Local WebSocket port the browser tab connects to (Preferences > AI (Beta) > Server port).
  [ValidateRange(1, 65535)][int]$Port = 8765,
  [ValidateSet('Auto', 'ClaudeDesktop', 'ClaudeCode', 'Both', 'None')][string]$Client = 'Auto',
  # Name of the MCP server entry in Claude's config.
  [string]$ServerName = 'easyschematic',
  # Run the MCP server's own unit tests after building.
  [switch]$Test,
  # Make a new pairing token (the browser then needs the new one pasted in).
  [switch]$NewToken,
  # Stop other EasySchematic MCP servers holding -Port (an old version blocks the new one).
  [switch]$StopOld,
  # Remove the Claude registrations and the install folder.
  [switch]$Uninstall
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

# ---------------------------------------------------------------- helpers
function Write-Step([string]$m) { Write-Host "`n==> $m" -ForegroundColor Cyan }
function Write-Ok([string]$m) { Write-Host "    $m" -ForegroundColor Green }
function Write-Note([string]$m) { Write-Host "    $m" -ForegroundColor Yellow }
function Fail([string]$m) { Write-Host "`nERROR: $m" -ForegroundColor Red; exit 1 }

# Run a native command; throw with its output if it fails.
function Invoke-Native {
  param($File, [string[]]$Arguments, [string]$WorkDir = (Get-Location).Path, [switch]$Quiet)
  # Windows PowerShell 5.1 turns a native command's stderr (git/npm progress) into
  # ErrorRecords; under $ErrorActionPreference = 'Stop' that aborts the script. Relax it here
  # and judge success by the exit code only.
  Push-Location $WorkDir
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $out = & $File @Arguments 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
  } finally { $ErrorActionPreference = $prevEap; Pop-Location }
  if ($code -ne 0) {
    Fail ("'{0} {1}' failed (exit {2}):`n{3}" -f $File, ($Arguments -join ' '), $code, (($out | Select-Object -Last 25) -join "`n"))
  }
  if (-not $Quiet) { $out | Select-Object -Last 3 | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkGray } }
  return $out
}

# Run a native command whose failure is fine (e.g. removing an entry that isn't there).
function Invoke-Quietly([scriptblock]$Block) {
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { & $Block 2>&1 | Out-Null } catch {} finally { $ErrorActionPreference = $prevEap }
  $global:LASTEXITCODE = 0
}

# True when a JSON object has the property. `.PSObject.Properties.Name -contains x` throws under
# StrictMode when the object is empty ({}), e.g. a fresh Claude Desktop config; the indexer doesn't.
function Test-Prop($Object, [string]$Name) {
  return ($null -ne $Object) -and ($null -ne $Object.PSObject.Properties[$Name])
}

# UTF-8 without BOM (Windows PowerShell 5.1's -Encoding UTF8 writes a BOM, which breaks JSON readers).
function Write-Utf8NoBom([string]$Path, [string]$Text) {
  $dir = Split-Path -Parent $Path
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  [System.IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding($false)))
}

# Restrict a file to the current user (token is the bridge's only secret).
function Protect-UserFile([string]$Path) {
  try {
    $acl = New-Object System.Security.AccessControl.FileSecurity
    $acl.SetAccessRuleProtection($true, $false)
    $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($me, 'FullControl', 'Allow')
    $acl.AddAccessRule($rule)
    Set-Acl -Path $Path -AclObject $acl
  } catch { Write-Note "Could not restrict permissions on $Path ($($_.Exception.Message))." }
}

function New-PairingToken {
  $bytes = New-Object byte[] 24
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes); $rng.Dispose()
  return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}

function Get-ClaudeDesktopConfigPaths {
  # Claude Desktop (standard installer) reads %APPDATA%\Claude\claude_desktop_config.json.
  $std = Join-Path $env:APPDATA 'Claude\claude_desktop_config.json'
  if (Test-Path (Split-Path -Parent $std)) { return ,@($std) }
  return ,@()
}

# Add, replace or remove one server entry in Claude Desktop's config, keeping everything else.
function Set-ClaudeDesktopServer {
  param([string]$ConfigPath, [string]$Name, $Entry)  # $Entry = $null removes it
  $cfg = New-Object PSObject
  if (Test-Path $ConfigPath) {
    $raw = [System.IO.File]::ReadAllText($ConfigPath)
    if ($raw.Trim()) {
      try { $cfg = $raw | ConvertFrom-Json } catch { Fail "Claude Desktop config is not valid JSON: $ConfigPath. Fix or move it, then re-run." }
    }
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
    Copy-Item $ConfigPath "$ConfigPath.bak-$stamp"
    Write-Ok "Backed up Claude Desktop config to $ConfigPath.bak-$stamp"
  }
  if (-not ((Test-Prop $cfg 'mcpServers'))) {
    $cfg | Add-Member -NotePropertyName mcpServers -NotePropertyValue (New-Object PSObject)
  }
  $servers = $cfg.mcpServers
  if ((Test-Prop $servers $Name)) { $servers.PSObject.Properties.Remove($Name) }
  if ($null -ne $Entry) { $servers | Add-Member -NotePropertyName $Name -NotePropertyValue $Entry }
  Write-Utf8NoBom $ConfigPath ($cfg | ConvertTo-Json -Depth 32)
}

# Start the built server on a spare port, do the MCP handshake over stdio and list tools.
function Test-McpServer {
  param([string]$Node, [string]$Entry, [string]$Token)
  $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
  $listener.Start(); $spare = $listener.LocalEndpoint.Port; $listener.Stop()

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $Node
  $psi.Arguments = '"' + $Entry + '"'
  $psi.UseShellExecute = $false
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  $psi.EnvironmentVariables['EASYSCHEMATIC_MCP_TOKEN'] = $Token
  $psi.EnvironmentVariables['EASYSCHEMATIC_MCP_PORT'] = "$spare"
  $psi.EnvironmentVariables['EASYSCHEMATIC_MCP_ORIGINS'] = $Origins
  $p = [System.Diagnostics.Process]::Start($psi)
  $errTask = $p.StandardError.ReadToEndAsync()
  try {
    $send = {
      param($obj)
      $p.StandardInput.WriteLine(($obj | ConvertTo-Json -Depth 10 -Compress))
      $p.StandardInput.Flush()
    }
    $readResponse = {
      param([int]$id)
      $deadline = (Get-Date).AddSeconds(20)
      while ((Get-Date) -lt $deadline) {
        $lineTask = $p.StandardOutput.ReadLineAsync()
        if (-not $lineTask.Wait(20000)) { break }
        $line = $lineTask.Result
        if ($null -eq $line) { break }
        try { $msg = $line | ConvertFrom-Json } catch { continue }
        if (((Test-Prop $msg 'id')) -and $msg.id -eq $id) { return $msg }
      }
      return $null
    }
    & $send @{ jsonrpc = '2.0'; id = 1; method = 'initialize'; params = @{
        protocolVersion = '2024-11-05'; capabilities = @{}; clientInfo = @{ name = 'easyschematic-installer'; version = '1' } } }
    $init = & $readResponse 1
    if ($null -eq $init -or -not ((Test-Prop $init 'result'))) {
      throw "no initialize response. Server log:`n$($errTask.Result)"
    }
    & $send @{ jsonrpc = '2.0'; method = 'notifications/initialized' }
    & $send @{ jsonrpc = '2.0'; id = 2; method = 'tools/list' }
    $list = & $readResponse 2
    if ($null -eq $list -or -not ((Test-Prop $list 'result'))) { throw 'no tools/list response' }
    return @($list.result.tools | ForEach-Object { $_.name })
  } finally {
    try { $p.StandardInput.Close() } catch {}
    if (-not $p.WaitForExit(3000)) { try { $p.Kill() } catch {} }
  }
}

# True when the folder holds a copy of the EasySchematic MCP server, going by its package name.
function Test-OurServerDir([string]$Path) {
  $pkg = Join-Path $Path 'package.json'
  if (-not (Test-Path -LiteralPath $pkg -PathType Leaf)) { return $false }
  try { $json = [System.IO.File]::ReadAllText($pkg) | ConvertFrom-Json } catch { return $false }
  return (Test-Prop $json 'name') -and ($json.name -eq 'easyschematic-mcp-server')
}

# True when a command line runs <EasySchematic mcp-server>\dist\index.js. Any other program
# started from an index.js doesn't count, so -StopOld never touches it.
function Test-OurServerCommand([string]$CommandLine) {
  if (-not $CommandLine) { return $false }
  foreach ($m in [regex]::Matches($CommandLine, '"([^"]*index\.js)"|(\S*index\.js)(?=\s|$)')) {
    $js = if ($m.Groups[1].Success) { $m.Groups[1].Value } else { $m.Groups[2].Value }
    if (-not [System.IO.Path]::IsPathRooted($js)) { continue }
    $dist = Split-Path -Parent $js
    if ((Split-Path -Leaf $dist) -eq 'dist' -and (Test-OurServerDir (Split-Path -Parent $dist))) { return $true }
  }
  return $false
}

# Tag of the repository's latest release.
function Get-LatestReleaseTag([string]$RepoPath) {
  $api = "https://api.github.com/repos$RepoPath/releases/latest"
  try { return (Invoke-RestMethod -Uri $api -UseBasicParsing -Headers @{ 'User-Agent' = 'EasySchematic-MCP-installer' }).tag_name }
  catch { Fail "Could not look up the latest release of $RepoUrl ($($_.Exception.Message)). Try again later, or name a branch, e.g. -Branch master." }
}

# Processes listening on the bridge port, with their command lines.
function Get-PortHolders([int]$P) {
  $conns = @(Get-NetTCPConnection -LocalPort $P -State Listen -ErrorAction SilentlyContinue)
  foreach ($c in $conns) {
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $($c.OwningProcess)" -ErrorAction SilentlyContinue
    if ($proc) { [pscustomobject]@{ Id = $proc.ProcessId; Name = $proc.Name; CommandLine = $proc.CommandLine } }
  }
}

$repoDir = Join-Path $InstallDir 'source'
$mcpDir = Join-Path $repoDir 'mcp-server'
$entry = Join-Path $mcpDir 'dist\index.js'
$tokenFile = Join-Path $InstallDir 'token.txt'
$claudeCli = Get-Command claude -ErrorAction SilentlyContinue
$desktopCfgs = Get-ClaudeDesktopConfigPaths

# ---------------------------------------------------------------- uninstall
if ($Uninstall) {
  Write-Step 'Removing EasySchematic MCP registrations'
  foreach ($desktopCfg in @($desktopCfgs | Where-Object { Test-Path $_ })) {
    Set-ClaudeDesktopServer -ConfigPath $desktopCfg -Name $ServerName -Entry $null
    Write-Ok "Removed '$ServerName' from Claude Desktop (restart Claude Desktop)."
  }
  if ($claudeCli) {
    Invoke-Quietly { & $claudeCli mcp remove $ServerName --scope user }
    Write-Ok "Removed '$ServerName' from Claude Code (user scope)."
  }
  # Delete only what this script put there: -InstallDir could be a folder with other things in it.
  $removed = $false
  foreach ($dir in @($repoDir, "$repoDir.old")) {
    if (Test-OurServerDir (Join-Path $dir 'mcp-server')) { Remove-Item -Recurse -Force -LiteralPath $dir; $removed = $true }
  }
  if ($removed -and (Test-Path -LiteralPath $tokenFile)) { Remove-Item -Force -LiteralPath $tokenFile }
  if (-not $removed) { Write-Note "No EasySchematic MCP server found in $InstallDir; no files were deleted." }
  elseif (@(Get-ChildItem -Force -LiteralPath $InstallDir).Count -eq 0) { Remove-Item -Force -LiteralPath $InstallDir; Write-Ok "Deleted $InstallDir" }
  else { Write-Ok "Deleted the server from $InstallDir (other files there were left alone)." }
  Write-Host "`nDone. Turn off 'Let Claude read & edit this schematic' in EasySchematic > Preferences > AI (Beta)."
  exit 0
}
# ---------------------------------------------------------------- 1. prerequisites
Write-Step 'Checking prerequisites'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Fail "Node.js is not installed. Install it with:  winget install --id OpenJS.NodeJS.LTS -e   then open a new PowerShell window and re-run." }
$nodeVer = (& $node.Source --version).Trim().TrimStart('v')
if ([int]($nodeVer.Split('.')[0]) -lt 20) { Fail "Node.js $nodeVer is too old; 20 or newer is needed. Run:  winget upgrade --id OpenJS.NodeJS.LTS -e" }
$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npm) { $npm = Get-Command npm -ErrorAction SilentlyContinue }
if (-not $npm) { Fail 'npm was not found next to Node.js. Reinstall Node.js LTS.' }
Write-Ok "Node.js $nodeVer ($($node.Source))"
if ($Source -eq 'Git') {
  $git = Get-Command git -ErrorAction SilentlyContinue
  if (-not $git) { Fail "Git is not installed. Install it with:  winget install --id Git.Git -e   (or use the default -Source Zip)." }
  Write-Ok "Git $((& $git.Source --version) -replace 'git version ','')"
}

if ($Client -eq 'Auto') {
  $hasDesktop = $desktopCfgs.Count -gt 0
  $hasCode = [bool]$claudeCli
  if ($hasDesktop -and $hasCode) { $Client = 'Both' }
  elseif ($hasDesktop) { $Client = 'ClaudeDesktop' }
  elseif ($hasCode) { $Client = 'ClaudeCode' }
  else { $Client = 'None'; Write-Note 'Neither Claude Desktop nor Claude Code was found; the server will be built but not registered.' }
}
Write-Ok "Register with: $Client"
New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
foreach ($dir in @($repoDir, "$repoDir.old")) {
  if ((Test-Path -LiteralPath $dir) -and -not (Test-OurServerDir (Join-Path $dir 'mcp-server'))) {
    Fail "$dir already exists and isn't an EasySchematic MCP server. Move it away, or pick another -InstallDir."
  }
}

# ---------------------------------------------------------------- 2. get the source
# Windows PowerShell 5.1 may default to TLS 1.0, which GitHub refuses.
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
$u = [Uri]($RepoUrl -replace '\.git$', '')
$isRelease = -not $Branch
if ($isRelease) {
  if ($u.Host -ne 'github.com') { Fail "Can't look up releases of $RepoUrl; name a branch with -Branch." }
  $Branch = Get-LatestReleaseTag $u.AbsolutePath
}
if ($Source -eq 'Zip') {
  if ($u.Host -ne 'github.com') { Fail "-Source Zip only knows GitHub archive URLs; use -Source Git for $RepoUrl." }
  $zipUrl = 'https://codeload.github.com{0}/zip/refs/{1}/{2}' -f $u.AbsolutePath, $(if ($isRelease) { 'tags' } else { 'heads' }), $Branch
  Write-Step "Downloading $Branch from $RepoUrl"
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('es-mcp-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    $zipPath = Join-Path $tmp 'source.zip'
    $prevProgress = $ProgressPreference; $ProgressPreference = 'SilentlyContinue'  # 5.1's progress bar slows downloads a lot
    try { Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing }
    catch { Fail "Could not download $zipUrl : $($_.Exception.Message)" }
    finally { $ProgressPreference = $prevProgress }
    Expand-Archive -Path $zipPath -DestinationPath (Join-Path $tmp 'x') -Force
    $root = @(Get-ChildItem (Join-Path $tmp 'x') -Directory)[0].FullName
    if (-not (Test-Path (Join-Path $root 'mcp-server\package.json'))) { Fail "The download has no mcp-server/ folder; is $Branch the right version?" }
    # Keep only what the MCP server build needs: mcp-server/ and the shared protocol in src/mcp/.
    $new = Join-Path $tmp 'source'
    New-Item -ItemType Directory -Path (Join-Path $new 'src') -Force | Out-Null
    Move-Item (Join-Path $root 'mcp-server') (Join-Path $new 'mcp-server')
    Move-Item (Join-Path $root 'src\mcp') (Join-Path $new 'src\mcp')
    # Swap in the new source; keep the previous build until the new one is in place.
    $old = "$repoDir.old"
    if (Test-Path $old) { Remove-Item -Recurse -Force $old }
    if (Test-Path $repoDir) { Move-Item $repoDir $old }
    try { Move-Item $new $repoDir }
    catch { if (Test-Path $old) { Move-Item $old $repoDir }; Fail "Could not install to $repoDir (is Claude still running it?): $($_.Exception.Message)" }
  } finally { Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue }
  $commit = "$Branch (downloaded $(Get-Date -Format 'yyyy-MM-dd HH:mm'))"
  try {
    $api = 'https://api.github.com/repos{0}/commits/{1}' -f $u.AbsolutePath, $Branch
    $c = Invoke-RestMethod -Uri $api -UseBasicParsing -Headers @{ 'User-Agent' = 'EasySchematic-MCP-installer' }
    $commit = "$Branch @ $($c.sha.Substring(0, 7))"
  } catch {}  # informational only (unauthenticated API calls are rate-limited)
  Write-Ok "Got $commit"
} else {
  Write-Step "Getting $Branch from $RepoUrl"
  if (-not (Test-Path (Join-Path $repoDir '.git'))) {
    if (Test-Path $repoDir) { Remove-Item -Recurse -Force $repoDir }  # a previous -Source Zip install
    # Sparse, blob-less clone: only the MCP server and the shared protocol file.
    Invoke-Native $git.Source @('clone', '--filter=blob:none', '--sparse', '--branch', $Branch, $RepoUrl, $repoDir) -WorkDir $InstallDir | Out-Null
    Invoke-Native $git.Source @('sparse-checkout', 'set', 'mcp-server', 'src/mcp') -WorkDir $repoDir | Out-Null
  } else {
    $dirty = Invoke-Native $git.Source @('status', '--porcelain', '--untracked-files=no') -WorkDir $repoDir -Quiet
    if ($dirty) { Fail "Local changes in $repoDir would be overwritten:`n$dirty`nMove them away or delete the folder, then re-run." }
    if ($isRelease) {
      Invoke-Native $git.Source @('fetch', '--force', 'origin', "refs/tags/${Branch}:refs/tags/$Branch") -WorkDir $repoDir | Out-Null
      Invoke-Native $git.Source @('checkout', '--detach', "refs/tags/$Branch") -WorkDir $repoDir -Quiet | Out-Null
    } else {
      Invoke-Native $git.Source @('fetch', '--prune', 'origin', $Branch) -WorkDir $repoDir | Out-Null
      Invoke-Native $git.Source @('checkout', '-B', $Branch, "origin/$Branch") -WorkDir $repoDir -Quiet | Out-Null
    }
  }
  $commit = ((Invoke-Native $git.Source @('log', '-1', '--format=%h %s') -WorkDir $repoDir -Quiet) -join '').Trim()
  Write-Ok "At $commit"
}

# ---------------------------------------------------------------- 3. build
Write-Step 'Building the MCP server'
try {
  Invoke-Native $npm.Source @('ci', '--no-audit', '--no-fund') -WorkDir $mcpDir | Out-Null
  Invoke-Native $npm.Source @('run', 'build') -WorkDir $mcpDir | Out-Null
} finally {
  # Fail exits the script; before it does, restore the previous working install.
  if (-not (Test-Path $entry) -and (Test-Path "$repoDir.old")) {
    Remove-Item -Recurse -Force $repoDir -ErrorAction SilentlyContinue
    Move-Item "$repoDir.old" $repoDir
    Write-Note 'Build failed; the previous install was restored.'
  }
}
if (-not (Test-Path $entry)) { Fail "Build finished but $entry is missing." }
Write-Ok "Built $entry"
if (Test-Path "$repoDir.old") { Remove-Item -Recurse -Force "$repoDir.old" -ErrorAction SilentlyContinue }
if ($Test) {
  Write-Step 'Running the MCP server tests'
  $out = Invoke-Native $npm.Source @('test') -WorkDir $mcpDir -Quiet
  $out | Where-Object { $_ -match '^\S*\s*(pass|fail) \d+' } | ForEach-Object { Write-Ok $_ }
}

# ---------------------------------------------------------------- 4. pairing token
Write-Step 'Pairing token'
$token = $null
if ((Test-Path $tokenFile) -and -not $NewToken) {
  $token = ([System.IO.File]::ReadAllText($tokenFile)).Trim()
  if ($token.Length -lt 16) { $token = $null }
}
$tokenIsNew = $false
if (-not $token) {
  $token = New-PairingToken
  Write-Utf8NoBom $tokenFile $token
  Protect-UserFile $tokenFile
  $tokenIsNew = $true
  Write-Ok "New token saved to $tokenFile (readable by $env:USERNAME only)."
} else {
  Write-Ok "Reusing the existing token from $tokenFile."
}

# ---------------------------------------------------------------- 5. register with Claude
$envVars = [ordered]@{
  EASYSCHEMATIC_MCP_TOKEN   = $token
  EASYSCHEMATIC_MCP_ORIGINS = $Origins
  EASYSCHEMATIC_MCP_PORT    = "$Port"
}
if ($Client -in @('ClaudeDesktop', 'Both')) {
  Write-Step 'Registering with Claude Desktop'
  if ($desktopCfgs.Count -eq 0) { $desktopCfgs = @(Join-Path $env:APPDATA 'Claude\claude_desktop_config.json') }
  $desktopEntry = [pscustomobject]@{
    command = $node.Source
    args    = @($entry)
    env     = [pscustomobject]$envVars
  }
  foreach ($desktopCfg in $desktopCfgs) {
    Set-ClaudeDesktopServer -ConfigPath $desktopCfg -Name $ServerName -Entry $desktopEntry
    Write-Ok "Added '$ServerName' to $desktopCfg"
  }
  Write-Note 'Fully quit Claude Desktop (tray icon > Quit) and reopen it to load the server.'
}
if ($Client -in @('ClaudeCode', 'Both')) {
  Write-Step 'Registering with Claude Code'
  if (-not $claudeCli) { Fail "The 'claude' command was not found. Install Claude Code or use -Client ClaudeDesktop." }
  Invoke-Quietly { & $claudeCli mcp remove $ServerName --scope user }  # fine if absent
  # Name first: --env takes several values and would swallow a name placed after it.
  $addArgs = @('mcp', 'add', $ServerName, '--scope', 'user')
  foreach ($k in $envVars.Keys) { $addArgs += @('--env', "$k=$($envVars[$k])") }
  $addArgs += @('--', $node.Source, $entry)
  Invoke-Native $claudeCli $addArgs -Quiet | Out-Null
  Write-Ok "Added '$ServerName' to Claude Code (user scope, all projects)."
  Write-Note 'Restart any open Claude Code sessions to load the server.'
}

# ---------------------------------------------------------------- 6. smoke test
Write-Step 'Checking the server starts and lists its tools'
try {
  $tools = Test-McpServer -Node $node.Source -Entry $entry -Token $token
  Write-Ok ("OK: {0} tools ({1}, ...)" -f $tools.Count, (($tools | Select-Object -First 5) -join ', '))
  foreach ($must in @('get_schematic')) {
    if ($tools -notcontains $must) { Write-Note "Tool '$must' is missing; is $Branch up to date?" }
  }
} catch {
  Fail "The MCP server did not answer: $($_.Exception.Message)"
}

# An older server still holding the port refuses to hand over ("from a different version").
$holders = @(Get-PortHolders $Port)
$stale = @($holders | Where-Object { (Test-OurServerCommand $_.CommandLine) -and $_.CommandLine -notlike "*$entry*" })
$others = @($holders | Where-Object { -not (Test-OurServerCommand $_.CommandLine) })
if ($stale.Count -gt 0) {
  if ($StopOld) {
    $stale | ForEach-Object { Stop-Process -Id $_.Id -Force; Write-Ok "Stopped old MCP server (PID $($_.Id))" }
  } else {
    Write-Note "Port $Port is held by another EasySchematic MCP server (PID $(($stale | ForEach-Object Id) -join ', ')):"
    $stale | ForEach-Object { Write-Note "  $($_.CommandLine)" }
    Write-Note 'Close the Claude app that started it, or re-run with -StopOld.'
  }
}
if ($others.Count -gt 0) {
  Write-Note "Port $Port is used by another program ($(($others | ForEach-Object Name) -join ', ')). Re-run with -Port <free port> and set the same port in EasySchematic."
}

# ---------------------------------------------------------------- 7. browser steps
$copied = $false
try { Set-Clipboard -Value $token; $copied = $true } catch {}
Write-Host ''
Write-Host 'EasySchematic MCP server is installed.' -ForegroundColor Green
Write-Host "  Version : $commit"
Write-Host "  Server  : $entry"
Write-Host "  Port    : $Port"
Write-Host ''
Write-Host 'Pair the browser (once per browser, or after -NewToken):'
Write-Host "  1. Restart Claude so it starts the server."
Write-Host "  2. Open EasySchematic ($(($Origins -split ',')[0].Trim()) or your own) > Preferences > AI (Beta)."
if ($copied) { Write-Host '  3. Paste the pairing token (already on your clipboard) into "Pairing token".' }
else { Write-Host "  3. Paste the pairing token from $tokenFile into ""Pairing token""." }
Write-Host "  4. Server port $Port, tick ""Let Claude read & edit this schematic"". Status should say Connected."
if (-not $tokenIsNew) { Write-Host '  (Token unchanged: an already paired browser keeps working.)' -ForegroundColor DarkGray }
