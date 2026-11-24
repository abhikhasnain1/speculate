[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$sliceRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$engineRoot = Join-Path $sliceRoot "engine"

Push-Location $engineRoot
try {
    python -m wisp_slice
    if ($LASTEXITCODE -ne 0) {
        throw "The Wisp rapid-slice engine exited with code $LASTEXITCODE."
    }
}
finally {
    Pop-Location
}
