[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$engineRoot = Join-Path $repoRoot "engine"

Push-Location $engineRoot
try {
    python -m wisp_slice
    if ($LASTEXITCODE -ne 0) {
        throw "The Speculate engine exited with code $LASTEXITCODE."
    }
}
finally {
    Pop-Location
}
