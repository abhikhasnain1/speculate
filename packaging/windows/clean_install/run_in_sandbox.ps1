# Clean-machine install test, run INSIDE Windows Sandbox (a fresh Windows with nothing installed).
# 1. installs the previous release, starts it once (so it has user data), quits;
# 2. installs the new release over it (the upgrade), starts it, checks the engine, quits;
# 3. uninstalls, and checks the program is gone and the user's data is kept.
# Results go to C:\speculate-test\results (mapped back to the host): result.json, the logs and screenshots.
param(
  [string]$In = 'C:\speculate-test\in',
  [string]$Out = 'C:\speculate-test\results'
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force $Out | Out-Null
$steps = [System.Collections.Generic.List[object]]::new()
function Step($name, $ok, $detail) {
  $steps.Add([ordered]@{ step = $name; ok = [bool]$ok; detail = "$detail" })
  Write-Progress-Line "$(Get-Date -Format s) $(if ($ok) {'PASS'} else {'FAIL'}) $name $detail"
}
# progress.txt is on a host-mapped folder that a watcher on the host may be reading: retry a write it briefly blocks.
function Write-Progress-Line($line) {
  for ($i = 0; ; $i++) {
    try { $line | Add-Content "$Out\progress.txt" -ErrorAction Stop; return }
    catch { if ($i -ge 20) { throw }; Start-Sleep -Milliseconds 250 }
  }
}
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function Shot($name) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save("$Out\$name.png"); $g.Dispose(); $bmp.Dispose()
}
$install = Join-Path $env:LOCALAPPDATA 'Programs\Speculate'
$logs = Join-Path $env:LOCALAPPDATA 'Speculate\logs'
$data = Join-Path $env:LOCALAPPDATA 'Speculate'

function Install($setup, $label) {
  $p = Start-Process -FilePath $setup -ArgumentList '/S' -PassThru -Wait
  $exe = Join-Path $install 'Speculate.exe'
  Step "$label installs silently" (($p.ExitCode -eq 0) -and (Test-Path $exe)) "exit=$($p.ExitCode) exe=$(Test-Path $exe)"
  $lnk = Get-ChildItem "$env:APPDATA\Microsoft\Windows\Start Menu\Programs" -Recurse -Filter 'Speculate*.lnk' -ErrorAction SilentlyContinue
  Step "$label adds a Start menu entry" ($lnk.Count -gt 0) ($lnk.FullName -join '; ')
}

function Launch($label, $expectBuild) {
  $exe = Join-Path $install 'Speculate.exe'
  $manifest = Get-Content (Join-Path $install 'speculate-build.json') -Raw | ConvertFrom-Json
  Step "$label manifest" ($null -eq $expectBuild -or "$($manifest.release_version)$($manifest.version)$($manifest.build_id)" -match [regex]::Escape($expectBuild)) ($manifest | ConvertTo-Json -Compress)
  Step "$label ships the sample project" ((Get-ChildItem (Join-Path $install 'resources\sample') -Filter *.speculate -ErrorAction SilentlyContinue).Count -gt 0) ''
  $since = Get-Date
  $mainLog = Join-Path $logs 'main.log'
  $before = @(Get-Content $mainLog -ErrorAction SilentlyContinue).Count
  $app = Start-Process -FilePath $exe -PassThru
  $engine = $null; $listening = $null
  for ($i = 0; $i -lt 120 -and -not $listening; $i++) {
    Start-Sleep -Seconds 1
    $engine = Get-Process wisp-engine -ErrorAction SilentlyContinue | Where-Object { $_.StartTime -ge $since } | Select-Object -First 1
    if ($engine) { $listening = Get-NetTCPConnection -OwningProcess $engine.Id -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 }
  }
  Step "$label starts its engine" ($null -ne $listening) "after ${i}s; port=$($listening.LocalPort) address=$($listening.LocalAddress)"
  Step "$label engine listens on loopback only" ($listening -and $listening.LocalAddress -in @('127.0.0.1', '::1')) "$($listening.LocalAddress)"
  Start-Sleep -Seconds 20
  Shot "$label-running"
  Step "$label is still running after 20 s" (-not $app.HasExited -and (Get-Process -Id $engine.Id -ErrorAction SilentlyContinue)) ''
  # quit the way a user does: close the window, then wait for the engine to stop with it
  $null = $app.CloseMainWindow()
  for ($j = 0; $j -lt 30 -and (Get-Process -Id $engine.Id -ErrorAction SilentlyContinue); $j++) { Start-Sleep -Seconds 1 }
  $left = Get-Process Speculate, wisp-engine -ErrorAction SilentlyContinue
  Step "$label quits and stops its engine" ($left.Count -eq 0) "left: $($left.Name -join ', ')"
  $left | Stop-Process -Force -ErrorAction SilentlyContinue
  $log = @(Get-Content $mainLog -ErrorAction SilentlyContinue) | Select-Object -Skip $before
  $errors = @($log | Where-Object { $_ -match ' ERROR ' })
  Step "$label log says it started" (@($log | Where-Object { $_ -match 'engine started' }).Count -gt 0) (($log | Select-Object -First 3) -join ' | ')
  Step "$label log has no errors" ($errors.Count -eq 0) (($errors | Select-Object -First 5) -join ' | ')
}

try {
  $old = Get-ChildItem $In -Filter 'Speculate-Setup-1.0.0.exe' | Select-Object -First 1
  $new = Get-ChildItem $In -Filter 'Speculate-Setup-*.exe' | Where-Object Name -ne 'Speculate-Setup-1.0.0.exe' | Select-Object -First 1
  if ($old) {
    Install $old.FullName 'previous'
    Launch 'previous' $null
  }
  Install $new.FullName 'new'
  Launch 'new' (($new.BaseName -replace '^Speculate-Setup-', ''))
  Step 'user data survives the upgrade' (Test-Path $data) $data
  $uninstaller = Get-ChildItem $install -Filter 'Uninstall*.exe' | Select-Object -First 1
  $u = Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S' -PassThru -Wait
  for ($k = 0; $k -lt 30 -and (Test-Path (Join-Path $install 'Speculate.exe')); $k++) { Start-Sleep -Seconds 1 }
  Step 'uninstalls silently' (-not (Test-Path (Join-Path $install 'Speculate.exe'))) "exit=$($u.ExitCode)"
  $lnk = Get-ChildItem "$env:APPDATA\Microsoft\Windows\Start Menu\Programs" -Recurse -Filter 'Speculate*.lnk' -ErrorAction SilentlyContinue
  Step 'uninstall removes the Start menu entry' ($lnk.Count -eq 0) ($lnk.FullName -join '; ')
  Step 'uninstall keeps the user data' (Test-Path $data) $data
} catch {
  Step 'test script' $false $_.Exception.Message
} finally {
  Copy-Item $logs "$Out\logs" -Recurse -Force -ErrorAction SilentlyContinue
  [ordered]@{ finished = (Get-Date -Format s); passed = ($steps | Where-Object { -not $_.ok }).Count -eq 0; steps = $steps } |
    ConvertTo-Json -Depth 4 | Set-Content "$Out\result.json" -Encoding utf8
  Write-Progress-Line 'DONE'
}
