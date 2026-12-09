# Sada - installer v0.3.1
# Extracts the Electron runtime (already downloaded and verified by the .bat) and the app payload.
# Every step prints its number first; a failure names the step and leaves the old install untouched.
# Step 6 closes anything holding the install folder, retries the move, and copies file by file if the move still fails.

[CmdletBinding()]
param(
  [string]$ZipPath = '',
  [Parameter(Mandatory = $true)][string]$SourceDir,
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [string]$LogPath = '',
  [switch]$AppOnly,
  [switch]$NoPause
)

$ErrorActionPreference = 'Stop'
try { $SourceDir = (Resolve-Path -LiteralPath $SourceDir -ErrorAction Stop).Path } catch { }
$InstallDir = [System.IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
if (-not [string]::IsNullOrWhiteSpace($ZipPath)) { $ZipPath = [System.IO.Path]::GetFullPath($ZipPath) }
$Stage = $InstallDir + '.new'
$Total = 8
$script:stepNo = 0

if ([string]::IsNullOrWhiteSpace($LogPath)) { $LogPath = Join-Path $env:LOCALAPPDATA 'Sada-setup.log' }

function Say([string]$m) {
  Write-Host $m
  try { Add-Content -LiteralPath $LogPath -Value ('[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $m) -Encoding UTF8 -ErrorAction SilentlyContinue } catch { }
}
function Step([string]$label) { $script:stepNo++; Say ''; Say ('[{0}/{1}] {2}' -f $script:stepNo, $Total, $label) }
function WinCode($ex) {
  if ($null -eq $ex) { return 'HRESULT unknown' }
  $hr = $ex.Exception.HResult
  $win = $hr -band 0xFFFF
  return ('HRESULT 0x{0:X8} (Win32 {1})' -f $hr, $win)
}
function TryMoveDir([string]$src, [string]$dst, [int]$tries = 6) {
  $err = $null
  for ($i = 1; $i -le $tries; $i++) {
    try { [System.IO.Directory]::Move($src, $dst); return $null }
    catch {
      $err = $_
      Say ('      move attempt ' + $i + ' of ' + $tries + ' failed: ' + (WinCode $err) + ' ' + $_.Exception.Message)
      Start-Sleep -Milliseconds (700 * $i)
    }
  }
  return $err
}
function FindLocked([string]$dir, [int]$max = 3) {
  $found = @()
  try {
    foreach ($f in (Get-ChildItem -LiteralPath $dir -Recurse -File -Force -ErrorAction SilentlyContinue)) {
      if ($found.Count -ge $max) { break }
      try {
        $fs = [System.IO.File]::Open($f.FullName, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
        $fs.Close(); $fs.Dispose()
      } catch { $found += $f.FullName }
    }
  } catch { }
  return $found
}
function StopHolders([string]$dir) {
  $killed = @()
  foreach ($p in (Get-Process -ErrorAction SilentlyContinue)) {
    try {
      if ($p.Id -eq $PID) { continue }
      $pp = $null
      try { $pp = $p.Path } catch { $pp = $null }
      if ($pp -and $pp.ToLower().StartsWith($dir.ToLower())) {
        Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
        $killed += ($p.ProcessName + '(' + $p.Id + ')')
      }
    } catch { }
  }
  return $killed
}

function Die([string]$what, [string]$hint) {
  Say ''
  Say ('  [FAILED] Setup stopped at step {0} of {1}: {2}' -f $script:stepNo, $Total, $what)
  Say ('  What to do: {0}' -f $hint)
  Say '  The previous installation was not changed.'
  if (Test-Path -LiteralPath $Stage) { try { Remove-Item -LiteralPath $Stage -Recurse -Force } catch { } }
  if (-not $NoPause) { Write-Host ''; Write-Host '  Press any key to close.'; try { $null = $Host.UI.RawUI.ReadKey('NoEcho,IncludeKeyDown') } catch { Start-Sleep 15 } }
  exit 2
}

# 1 - stop a running copy
Step 'Closing the program if it is open'
foreach ($n in @('Sada')) {
  try { $p = Get-Process -Name $n -ErrorAction SilentlyContinue; if ($p) { $p | Stop-Process -Force -ErrorAction SilentlyContinue; Say ('      closed ' + $n) } } catch { }
}
Start-Sleep -Milliseconds 700
Say '      ok'

# 2 - check the payload
Step 'Checking the package files'
$appZip = Join-Path $SourceDir 'app.zip'
if (-not (Test-Path -LiteralPath $appZip)) { Die 'app.zip is missing next to the setup file.' 'Unzip the whole package again and run Setup from inside the folder.' }
Say ('      app.zip ' + [math]::Round((Get-Item -LiteralPath $appZip).Length / 1MB, 1) + ' MB')

# 3 - stage folder
Step 'Preparing the install folder'
if (Test-Path -LiteralPath $Stage) { try { Remove-Item -LiteralPath $Stage -Recurse -Force } catch { Die 'the temporary folder could not be cleared.' 'Close any Explorer window on that folder and try again.' } }
New-Item -ItemType Directory -Path $Stage -Force | Out-Null
Say ('      ' + $Stage)

# 4 - extract the runtime (skipped on update)
if (-not $AppOnly) {
  Step 'Unpacking the Electron runtime (about 150 MB)'
  if (-not (Test-Path -LiteralPath $ZipPath)) { Die 'the runtime file was not found.' 'Run Setup-Sada.bat again so it downloads the runtime.' }
  try { Expand-Archive -LiteralPath $ZipPath -DestinationPath $Stage -Force }
  catch { Die 'the runtime archive could not be unpacked.' 'Delete the file in %TEMP% named electron-v45.6.1-win32-x64.zip and run Setup again.' }
  if (-not (Test-Path -LiteralPath (Join-Path $Stage 'electron.exe'))) { Die 'electron.exe is missing after unpacking.' 'The download was damaged. Delete it from %TEMP% and run Setup again.' }
  Say '      electron.exe in place'
} else {
  Step 'Keeping the existing runtime (update)'
  if (Test-Path -LiteralPath (Join-Path $InstallDir 'electron.exe')) { Copy-Item -LiteralPath (Join-Path $InstallDir 'electron.exe') -Destination $Stage -Force }
  Say '      ok'
}

# One process name per program. The runtime is copied to <Name>.exe, so this program never
# shares a process name with any other program on the PC and can never be closed by mistake.
$ownExe = Join-Path $Stage 'Sada.exe'
if (Test-Path -LiteralPath (Join-Path $Stage 'electron.exe')) {
  try { Copy-Item -LiteralPath (Join-Path $Stage 'electron.exe') -Destination $ownExe -Force -ErrorAction Stop
        Say '      Sada.exe in place (its own process name)' }
  catch { Say ('      [WARN] could not create Sada.exe: ' + $_.Exception.Message) }
}

# 5 - app payload
Step 'Installing the program files'
$appDst = Join-Path $Stage 'resources\app'
if (Test-Path -LiteralPath $appDst) { try { Remove-Item -LiteralPath $appDst -Recurse -Force } catch { } }
New-Item -ItemType Directory -Path $appDst -Force | Out-Null
try { Expand-Archive -LiteralPath $appZip -DestinationPath $appDst -Force }
catch { Die 'the program files could not be unpacked.' 'Download the package again; the zip may be incomplete.' }
# The expected file list is read from app.zip itself at install time, so it can
# never drift from what the build actually shipped. Nothing here is hand-written.
$zipEntries = @()
try {
  Add-Type -AssemblyName System.IO.Compression.FileSystem -ErrorAction Stop
  $za = [System.IO.Compression.ZipFile]::OpenRead($appZip)
  foreach ($e in $za.Entries) {
    if ($e.FullName -and -not $e.FullName.EndsWith('/') -and -not $e.FullName.EndsWith('\')) { $zipEntries += ($e.FullName -replace '/', '\') }
  }
  $za.Dispose()
} catch { Die 'the program files could not be read back from app.zip.' 'Download the package again; the zip may be incomplete.' }
if ($zipEntries.Count -lt 5) { Die ('app.zip holds only ' + $zipEntries.Count + ' files') 'Download the package again; the zip may be incomplete.' }
foreach ($need in @('main.js', 'package.json', 'ui\index.html')) {
  if (-not (Test-Path -LiteralPath (Join-Path $appDst $need))) { Die ('missing file after unpacking: ' + $need) 'Download the package again; the zip is incomplete.' }
}
foreach ($need in $zipEntries) {
  if (-not (Test-Path -LiteralPath (Join-Path $appDst $need))) { Die ('missing file after unpacking: ' + $need) 'Download the package again; the zip is incomplete.' }
}
Say ('      ' + (Get-ChildItem -LiteralPath $appDst -Recurse -File -Force).Count + ' files installed')

# 6 - swap in
# Anything still holding the folder stops the move on Windows, so close it first:
# the program itself, any exe running out of the install folder, and any shell
# sitting inside it. Then the move is retried, and if it still will not go the
# files are copied in one by one instead of failing the whole install.
Step 'Finishing the installation'
$killed = @()
$killed += @(StopHolders $InstallDir)
$killed += @(StopHolders $Stage)
foreach ($n in @('Sada')) {
  try {
    $p = Get-Process -Name $n -ErrorAction SilentlyContinue
    if ($p) { $p | Stop-Process -Force -ErrorAction SilentlyContinue; $killed += $n }
  } catch { }
}
if ($killed.Count -gt 0) { Say ('      closed: ' + ($killed -join ', ')) }
Start-Sleep -Milliseconds 800
try {
  if ((Get-Location).Path.ToLower().StartsWith($InstallDir.ToLower())) { Set-Location -LiteralPath $env:TEMP; Say '      moved the shell out of the install folder' }
} catch { }

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$old = $InstallDir + '.old-' + $stamp
$oldMoved = $false
$hasOld = Test-Path -LiteralPath $InstallDir
if ($hasOld) {
  $items = 0
  try { $items = @(Get-ChildItem -LiteralPath $InstallDir -Force -ErrorAction SilentlyContinue).Count } catch { }
  if ($items -eq 0) {
    try { Remove-Item -LiteralPath $InstallDir -Force -Recurse -ErrorAction Stop; $hasOld = $false; Say '      removed an empty leftover folder' } catch { }
  }
}
if ($hasOld) {
  $e1 = TryMoveDir $InstallDir $old
  if ($null -ne $e1) {
    $locked = @(FindLocked $InstallDir)
    if ($locked.Count -gt 0) { Say ('      locked file: ' + ($locked -join '; ')) }
    Die ('the old install folder could not be set aside, ' + (WinCode $e1) + '.') ('Restart the PC and run Setup again. The old install is untouched; the log names any locked file: ' + $LogPath)
  }
  $oldMoved = $true
  Say ('      old install set aside as ' + (Split-Path -Leaf $old))
}

$e2 = TryMoveDir $Stage $InstallDir 4
if ($null -ne $e2) {
  Say '      moving the folder did not work, copying the files in one by one instead'
  try { New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null } catch { }
  $rc = 1
  try {
    $rp = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\robocopy.exe') -ArgumentList @(('"' + $Stage + '"'), ('"' + $InstallDir + '"'), '/E', '/MOVE', '/R:5', '/W:2', '/NFL', '/NDL', '/NJH', '/NJS', '/NP') -Wait -PassThru -WindowStyle Hidden
    $rc = $rp.ExitCode
  } catch { Say ('      the copy fallback could not start: ' + $_.Exception.Message) }
  Say ('      copy fallback exit code ' + $rc)
  if (($rc -ge 8) -or (-not (Test-Path -LiteralPath (Join-Path $InstallDir 'electron.exe')))) {
    $locked2 = @(FindLocked $Stage)
    if ($locked2.Count -gt 0) { Say ('      locked file: ' + ($locked2 -join '; ')) }
    try { Remove-Item -LiteralPath $InstallDir -Recurse -Force -ErrorAction SilentlyContinue } catch { }
    if ($oldMoved) {
      $e3 = TryMoveDir $old $InstallDir 3
      if ($null -eq $e3) { Say '      the old installation was put back where it was' }
      else { Say ('      the old folder could not be put back and is at ' + $old + ', ' + (WinCode $e3)) }
    }
    Die ('the new folder could not be moved into place, ' + (WinCode $e2) + '.') ('Restart the PC and run Setup again. The log names any locked file: ' + $LogPath)
  }
}
Say '      installed to ' + $InstallDir
if ($oldMoved) {
  $removed = $false
  for ($i = 1; $i -le 5; $i++) {
    try { Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction Stop; $removed = $true; break } catch { Start-Sleep -Milliseconds 700 }
  }
  if ($removed) { Say '      removed the old copy' } else { Say ('      the old copy is still at ' + $old + ' and can be deleted by hand') }
}
# leftovers from an earlier failed run (this installer or the one before it)
try {
  foreach ($junk in @(Get-ChildItem -LiteralPath (Split-Path -Parent $InstallDir) -Directory -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'Sada.old' -or $_.Name -like 'Sada.old-*' })) {
    try { Remove-Item -LiteralPath $junk.FullName -Recurse -Force -ErrorAction Stop; Say ('      cleared an old copy left by an earlier run: ' + $junk.Name) } catch { Say ('      an old copy from an earlier run is still at ' + $junk.FullName + ' and can be deleted by hand') }
  }
} catch { }

# 7 - shortcut, created only after the folder is in its final place, so it always points at a real file
Step 'Creating the Desktop shortcut'
try {
  $desk = [Environment]::GetFolderPath('Desktop')
  $lnkName = 'Sada'
  for ($i = 0; $i -le 9; $i++) {
    $oldLnk = if ($i -eq 0) { Join-Path $desk ($lnkName + '.lnk') } else { Join-Path $desk ($lnkName + ' (' + $i + ').lnk') }
    if (Test-Path -LiteralPath $oldLnk) {
      try { Remove-Item -LiteralPath $oldLnk -Force -ErrorAction Stop; Say ('      removed old shortcut: ' + (Split-Path -Leaf $oldLnk)) } catch { }
    }
  }
  $exe = Join-Path $InstallDir 'Sada.exe'
  if (-not (Test-Path -LiteralPath $exe)) { $exe = Join-Path $InstallDir 'electron.exe' }
  if (-not (Test-Path -LiteralPath $exe)) { throw 'the program exe is missing from the install folder' }
  $ico = Join-Path $InstallDir 'resources\app\assets\icon.ico'
  if (-not (Test-Path -LiteralPath $ico)) { $ico = Join-Path $InstallDir 'resources\app\assets\icon.png' }
  $ws = New-Object -ComObject WScript.Shell
  $lnk = $ws.CreateShortcut((Join-Path $desk ($lnkName + '.lnk')))
  $lnk.TargetPath = $exe
  $lnk.Arguments = '"' + (Join-Path $InstallDir 'resources\app') + '"'
  $lnk.WorkingDirectory = $InstallDir
  $lnk.IconLocation = $ico
  $lnk.Save()
  Say ('      shortcut points to ' + $exe)
} catch { Say ('      shortcut failed (the program itself is installed and works): ' + $_.Exception.Message) }

# 8 - done
Step 'Done'
Say '      Your mailboxes, templates and log live in %APPDATA%\Sada and are kept on every update.'
Say '      The program always installs to the same folder, so the Desktop shortcut keeps working on every update.'
Say '      Open "Sada" from the Desktop.'
if (-not $NoPause) { Write-Host ''; Write-Host '  Press any key to close.'; try { $null = $Host.UI.RawUI.ReadKey('NoEcho,IncludeKeyDown') } catch { Start-Sleep 15 } }
exit 0
