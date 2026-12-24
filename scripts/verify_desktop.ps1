# One-command verification of the Electron desktop app (desktop/) and its engine.
#
#   powershell -ExecutionPolicy Bypass -File scripts/verify_desktop.ps1 `
#       -PythonExecutable <path-to-python.exe>
#
# Runs, in order: npm ci, the Playwright browser, the Electron binary setup, typecheck, lint, the licence audit, vitest (unit, component and the
# mock contract), the contract suite against a real engine (fake embedder, temp data root), Playwright end-to-end
# (mock mode plus one real-engine journey), the visual tests (when the visual config exists) and the engine pytest
# suite. Prints a summary table; exits non-zero on any failure. Full output of every step is kept under the log
# folder printed at the end. Electron windows are always hidden (SPECULATE_HIDDEN=1).
#
# Screenshots: the e2e specs write to a scratch folder (SPECULATE_SHOTS_DIR or the OS temp dir), never into the tracked
# docs/design/release-polish/shots, unless SPECULATE_UPDATE_SHOTS=1 (npm run shots:update).
#
# -PortOffset shifts every test port (5191, 5192, 8765, ...) so several verifications can run side by side; it sets
# SPECULATE_TEST_PORT_OFFSET (see desktop/scripts/test-env.mjs). Default: the SPECULATE_TEST_PORT_OFFSET already in the
# environment, else 0.
#
# -SkipInstall skips `npm ci` (which deletes node_modules: do not run it while another process uses them).
[CmdletBinding()]
param(
	[string]$PythonExecutable = "python",
	[string]$LogDirectory = "",
	[switch]$SkipInstall,
	[Nullable[int]]$PortOffset = $null
)
$ErrorActionPreference = "Continue"
$repo = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$desktop = Join-Path $repo "desktop"
$engine = Join-Path $repo "engine"
if (-not (Test-Path -LiteralPath $PythonExecutable)) {
	$cmd = Get-Command $PythonExecutable -ErrorAction SilentlyContinue
	if ($null -eq $cmd) { Write-Host "Python executable not found: $PythonExecutable" -ForegroundColor Red; exit 2 }
	$PythonExecutable = $cmd.Source
}
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
if ($LogDirectory -eq "") { $LogDirectory = Join-Path ([IO.Path]::GetTempPath()) ("speculate-desktop-verify-" + (Get-Date -Format "yyyyMMdd-HHmmss")) }
New-Item -ItemType Directory -Force $LogDirectory | Out-Null
$baseTemp = Join-Path $LogDirectory "pytest-tmp"
$results = New-Object System.Collections.ArrayList
$env:SPECULATE_HIDDEN = "1"
if ($null -ne $PortOffset) { $env:SPECULATE_TEST_PORT_OFFSET = "$PortOffset" }
$offset = 0
if ($env:SPECULATE_TEST_PORT_OFFSET) { $offset = [int]$env:SPECULATE_TEST_PORT_OFFSET }
Remove-Item Env:\SPECULATE_UPDATE_SHOTS -ErrorAction SilentlyContinue
$env:SPECULATE_PYTHON = $PythonExecutable
Remove-Item Env:\VITE_DEV_SERVER_URL -ErrorAction SilentlyContinue
Remove-Item Env:\SPECULATE_ENGINE_URL -ErrorAction SilentlyContinue

# Leftover dev servers or Electron from earlier runs of THIS checkout lock files `npm ci` must delete and answer on the
# test ports in place of the servers the tests start. Stop only processes whose executable or command line points into
# this desktop folder or engine folder; anything else on a test port is reported, not touched.
$mine = Get-CimInstance Win32_Process | Where-Object {
	$_.ProcessId -ne $PID -and (
		($_.CommandLine -and ($_.CommandLine.Contains($desktop) -or $_.CommandLine.Contains($engine))) -or
		($_.ExecutablePath -and $_.ExecutablePath.StartsWith($desktop, [StringComparison]::OrdinalIgnoreCase)))
}
foreach ($p in $mine) {
	Write-Host "Stopping leftover process $($p.ProcessId) ($($p.Name)) from this checkout" -ForegroundColor Yellow
	Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
}
foreach ($basePort in 5191, 5192, 8765) {
	$port = $basePort + $offset
	$busy = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue
	if ($busy) { Write-Host "Port $port is in use by process $($busy[0].OwningProcess) outside this checkout; tests that need it will fail." -ForegroundColor Yellow }
}

function Invoke-Step {
	param([string]$Name, [scriptblock]$Run, [scriptblock]$Count)
	Write-Host ""
	Write-Host "=== $Name ===" -ForegroundColor Cyan
	$log = Join-Path $LogDirectory (($Name -replace "[^A-Za-z0-9]+", "_") + ".log")
	$watch = [Diagnostics.Stopwatch]::StartNew()
	$global:LASTEXITCODE = 0
	$lines = New-Object System.Collections.ArrayList
	& $Run 2>&1 | ForEach-Object {
		$text = "$_"
		[void]$lines.Add($text)
		if ($text -match "passed|failed|FAIL|error|Error|ERR!|Test Files|Tests ") { Write-Host $text }
	}
	$code = $LASTEXITCODE
	$lines | Set-Content -Encoding UTF8 -LiteralPath $log
	$watch.Stop()
	$n = & $Count ($lines -join "`n")
	[void]$results.Add([pscustomobject]@{ Step = $Name; Result = $(if ($code -eq 0) { "PASS" } else { "FAIL" }); Passed = $n; Seconds = [math]::Round($watch.Elapsed.TotalSeconds, 1); Log = $log })
}

function Count-Vitest([string]$text) {
	$m = [regex]::Match($text, "(?m)Tests\s+(?:\d+ failed \| )?(\d+) passed")
	if ($m.Success) { return "$($m.Groups[1].Value) tests" } else { return "-" }
}
function Count-Playwright([string]$text) {
	$m = [regex]::Match($text, "(?m)^\s*(\d+) passed")
	if ($m.Success) { return "$($m.Groups[1].Value) tests" } else { return "-" }
}
function Count-None([string]$text) { return "-" }

Push-Location $desktop
try {
	if ($SkipInstall) {
		Write-Host "npm ci skipped (-SkipInstall)" -ForegroundColor Yellow
	} else {
		Invoke-Step "npm ci" { & $npm ci } { param($t) Count-None $t }
	}
	# The browser the Playwright suite drives; a no-op when the pinned version is already installed.
	Invoke-Step "Playwright browser" { & npx.cmd playwright install chromium } { param($t) Count-None $t }
	if (-not (Test-Path -LiteralPath (Join-Path $desktop "node_modules\electron\dist\electron.exe"))) {
		Invoke-Step "Electron binary" { & $npm run setup:electron } { param($t) Count-None $t }
	}
	Invoke-Step "Typecheck" { & $npm run typecheck } { param($t) Count-None $t }
	Invoke-Step "Lint" { & $npm run lint } { param($t) Count-None $t }
	Invoke-Step "Licence audit" { & $npm run licenses } { param($t) Count-None $t }
	Invoke-Step "Vitest (unit, component, mock contract)" { & $npm test } { param($t) Count-Vitest $t }
	Invoke-Step "Contract: real engine + mock shapes" { & $npm run contract:real } { param($t) Count-Vitest $t }
	Invoke-Step "Playwright e2e (mock + real engine)" { & $npm run e2e } { param($t) Count-Playwright $t }
	if (Test-Path -LiteralPath (Join-Path $desktop "playwright.visual.config.ts")) {
		Invoke-Step "Visual tests" { & npx.cmd playwright test --config playwright.visual.config.ts } { param($t) Count-Playwright $t }
	} else {
		Write-Host ""
		Write-Host "=== Visual tests: skipped (no playwright.visual.config.ts in desktop/) ===" -ForegroundColor Yellow
	}
} finally {
	Pop-Location
}

Invoke-Step "Engine pytest" {
	Push-Location $engine
	try { & $PythonExecutable -m pytest -p no:cacheprovider --basetemp $baseTemp } finally { Pop-Location }
} { param($t)
	$m = [regex]::Match($t, "(\d+) passed")
	if ($m.Success) { return "$($m.Groups[1].Value) tests" } else { return "-" }
}

Write-Host ""
Write-Host "================ Summary ================" -ForegroundColor Cyan
$results | Format-Table Step, Result, Passed, Seconds -AutoSize | Out-String | Write-Host
Write-Host "Logs: $LogDirectory"
$failed = @($results | Where-Object { $_.Result -ne "PASS" })
if ($failed.Count -gt 0) {
	Write-Host "FAILED: $(($failed | ForEach-Object { $_.Step }) -join ', ')" -ForegroundColor Red
	exit 1
}
Write-Host "All desktop verification steps passed." -ForegroundColor Green
exit 0
