# Sada - in-app update helper.
# Runs after the app closed. Swaps resources\app for the verified new payload, reopens the
# program, and writes a small result file the app shows on its next start.
# Only files inside the install folder are touched, and a failed swap is rolled back.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$SourceDir,
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [Parameter(Mandatory = $true)][string]$ResultPath,
  [string]$Version = '',
  [string]$LogPath = '',
  [int]$WaitPid = 0
)
$ErrorActionPreference = 'Continue'

function Say([string]$m) {
  if ([string]::IsNullOrWhiteSpace($LogPath)) { return }
  try { Add-Content -LiteralPath $LogPath -Value ('[{0}] update: {1}' -f (Get-Date -Format 'HH:mm:ss'), $m) -Encoding UTF8 -ErrorAction SilentlyContinue } catch { }
}
function Write-Result([bool]$ok, [int]$code, [string]$message) {
  try {
    $o = [ordered]@{ ok = $ok; code = $code; message = $message; version = $Version; at = (Get-Date).ToString('o') }
    ($o | ConvertTo-Json -Compress) | Set-Content -LiteralPath $ResultPath -Encoding UTF8 -Force
  } catch { }
}

$resources = Join-Path $InstallDir 'resources'
$appDir = Join-Path $resources 'app'
$newDir = Join-Path $resources 'app.new'
# a payload may also carry a nested app.zip for the old installer path; keep it out of the live app folder
try { $stray = Join-Path $newDir 'app.zip'; if (Test-Path -LiteralPath $stray) { Remove-Item -LiteralPath $stray -Force } } catch { }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$oldDir = Join-Path $resources ('app.old-' + $stamp)
$zip = Join-Path $SourceDir 'app.zip'
$exe = Join-Path $InstallDir 'Sada.exe'
if (-not (Test-Path -LiteralPath $exe)) { $exe = Join-Path $InstallDir 'electron.exe' }

function Start-App {
  if (-not (Test-Path -LiteralPath $exe)) { Say 'cannot reopen: the exe is missing'; return }
  try { Start-Process -FilePath $exe -ArgumentList ('"' + $appDir + '"') -WorkingDirectory $InstallDir | Out-Null; Say 'reopened the program' }
  catch { Say ('reopen failed: ' + $_.Exception.Message) }
}
function Fail([int]$code, [string]$message) {
  Say ('FAILED ' + $code + ': ' + $message)
  try { if (Test-Path -LiteralPath $newDir) { Remove-Item -LiteralPath $newDir -Recurse -Force -ErrorAction SilentlyContinue } } catch { }
  Write-Result $false $code $message
  Start-App
  exit $code
}

Say ('starting, target version ' + $Version + ', pid ' + $WaitPid)
Say ('  install dir: ' + $InstallDir)
Say ('  app folder : ' + $appDir)
Say ('  new folder : ' + $newDir)
Say ('  exe        : ' + $exe)
Say ('  payload    : ' + $zip)
$before = ''
try { $before = (Get-Content -LiteralPath (Join-Path $appDir 'package.json') -Raw | ConvertFrom-Json).version } catch { }
Say ('  version before: ' + $(if ([string]::IsNullOrWhiteSpace($before)) { '(unreadable)' } else { $before }))
if (-not (Test-Path -LiteralPath $zip)) { Fail 2 'app.zip is missing in the update folder' }
if (-not (Test-Path -LiteralPath $resources)) { Fail 4 ('resources folder not found in ' + $InstallDir) }

# 1 - wait for the app to close. The app calls app.exit() right after it hands over, so this
# is normally under a second; the long cap is only a safety net.
if ($WaitPid -gt 0) {
  for ($i = 0; $i -lt 240; $i++) {
    $p = Get-Process -Id $WaitPid -ErrorAction SilentlyContinue
    if (-not $p) { break }
    Start-Sleep -Milliseconds 250
  }
  if (Get-Process -Id $WaitPid -ErrorAction SilentlyContinue) { Say 'the app did not exit in 60s, continuing' }
}
Start-Sleep -Milliseconds 400

# 2 - unpack the payload next to the live app folder (never over it)
try { if (Test-Path -LiteralPath $newDir) { Remove-Item -LiteralPath $newDir -Recurse -Force -ErrorAction Stop } } catch { Fail 5 'the previous temporary folder could not be cleared' }
try { Expand-Archive -LiteralPath $zip -DestinationPath $newDir -Force -ErrorAction Stop } catch { Fail 6 ('the payload could not be unpacked: ' + $_.Exception.Message) }
foreach ($need in @('main.js', 'package.json', 'ui\index.html')) {
  if (-not (Test-Path -LiteralPath (Join-Path $newDir $need))) { Fail 7 ('the payload is incomplete: ' + $need + ' is missing') }
}
$inner = ''
try { $inner = (Get-Content -LiteralPath (Join-Path $newDir 'package.json') -Raw | ConvertFrom-Json).version } catch { }
if ([string]::IsNullOrWhiteSpace($inner)) { Fail 8 'the payload has no readable version' }
if (-not [string]::IsNullOrWhiteSpace($Version) -and $inner -ne $Version) { Fail 9 ('the payload says ' + $inner + ' but the manifest says ' + $Version) }
Say ('payload unpacked, version ' + $inner)

# 3 - swap the app folder. Rename first (instant, reversible), never copy over the live one.
$moved = $false
if (Test-Path -LiteralPath $appDir) {
  for ($i = 0; $i -lt 40; $i++) {
    try { Rename-Item -LiteralPath $appDir -NewName (Split-Path -Leaf $oldDir) -ErrorAction Stop; $moved = $true; break }
    catch {
      if ($i -eq 8) { Say ('still locked, closing leftover processes: ' + $_.Exception.Message) ; foreach ($n in @('Sada')) { try { Get-Process -Name $n -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue } catch { } } }
      Start-Sleep -Milliseconds 250
    }
  }
  if (-not $moved) { Fail 10 'the old app folder is locked; close Sada and try again from the program' }
  Say 'old app folder set aside'
}

$placed = $false
for ($i = 0; $i -lt 40; $i++) {
  try { Rename-Item -LiteralPath $newDir -NewName 'app' -ErrorAction Stop; $placed = $true; break }
  catch { Start-Sleep -Milliseconds 250 }
}
if (-not $placed) {
  if ($moved) { try { Rename-Item -LiteralPath $oldDir -NewName 'app' -ErrorAction Stop; Say 'rolled the old app folder back' } catch { Say ('ROLLBACK FAILED: ' + $_.Exception.Message) } }
  Fail 11 'the new app folder could not be put in place'
}
Say 'new app folder in place'

# 4 - the previous copy is kept until the new one is verified below

# 5 - never trust the renames: read the version back from the folder that is now live.
$after = ''
for ($i = 0; $i -lt 20; $i++) {
  try { $after = (Get-Content -LiteralPath (Join-Path $appDir 'package.json') -Raw | ConvertFrom-Json).version } catch { $after = '' }
  if (-not [string]::IsNullOrWhiteSpace($after)) { break }
  Start-Sleep -Milliseconds 150
}
Say ('  version after : ' + $(if ([string]::IsNullOrWhiteSpace($after)) { '(unreadable)' } else { $after }))
if ([string]::IsNullOrWhiteSpace($after)) {
  Fail 12 ('the app folder has no readable package.json after the swap (' + $appDir + ')')
}
if (-not [string]::IsNullOrWhiteSpace($Version) -and $after -ne $Version) {
  Say ('MISMATCH: the live folder says ' + $after + ' but the update was ' + $Version)
  if ($moved) {
    try {
      $bad = Join-Path $resources ('app.bad-' + $stamp)
      Rename-Item -LiteralPath $appDir -NewName (Split-Path -Leaf $bad) -ErrorAction Stop
      Rename-Item -LiteralPath $oldDir -NewName 'app' -ErrorAction Stop
      Say 'rolled the old app folder back after the mismatch'
    } catch { Say ('ROLLBACK AFTER MISMATCH FAILED: ' + $_.Exception.Message) }
  }
  Fail 13 ('the live app folder still says ' + $after + ' after the swap; target was ' + $Version + ' (' + $appDir + ')')
}
if ($moved) { try { Remove-Item -LiteralPath $oldDir -Recurse -Force -ErrorAction SilentlyContinue } catch { } }

Write-Result $true 0 ''
Say 'done, verified, reopening'
Start-App
exit 0
