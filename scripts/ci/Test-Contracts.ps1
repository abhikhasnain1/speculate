[CmdletBinding()]
param(
    [Parameter()]
    [string] $Root = "."
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$resolvedRoot = (Resolve-Path -LiteralPath $Root).Path
$errors = [System.Collections.Generic.List[string]]::new()

function Add-ContractError {
    param([string] $Message)
    $script:errors.Add($Message)
    Write-Host "::error::$Message"
}

foreach ($requiredDocument in @("README.md", "docs/domain-spec.md")) {
    $documentPath = Join-Path $resolvedRoot $requiredDocument
    if (-not (Test-Path -LiteralPath $documentPath -PathType Leaf)) {
        Add-ContractError "Project document is missing: $requiredDocument"
    }
}

$contractDirectory = Join-Path $resolvedRoot "contracts"
$jsonFiles = [System.Collections.Generic.List[System.IO.FileInfo]]::new()

if (Test-Path -LiteralPath $contractDirectory -PathType Container) {
    foreach ($file in Get-ChildItem -LiteralPath $contractDirectory -Recurse -File -Filter "*.json") {
        $jsonFiles.Add($file)
    }
}
else {
    Write-Host "::notice::contracts/ has not been introduced yet. The current prototype has no Python engine or machine-readable protocol to validate."
}

$packagingDirectory = Join-Path $resolvedRoot "packaging"
if (Test-Path -LiteralPath $packagingDirectory -PathType Container) {
    foreach ($file in Get-ChildItem -LiteralPath $packagingDirectory -Recurse -File -Filter "*.json") {
        $jsonFiles.Add($file)
    }
}

foreach ($file in $jsonFiles) {
    $relativePath = [System.IO.Path]::GetRelativePath($resolvedRoot, $file.FullName).Replace("\", "/")
    try {
        $document = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json -AsHashtable -Depth 100
    }
    catch {
        Add-ContractError "Invalid JSON contract '$relativePath': $($_.Exception.Message)"
        continue
    }

    if ($document -isnot [System.Collections.IDictionary]) {
        Add-ContractError "Machine-readable contract must have a JSON object at its root: $relativePath"
        continue
    }

    if ($relativePath -eq "contracts/openapi.json") {
        if (-not $document.ContainsKey("openapi") -or [string] $document["openapi"] -notmatch "^3\.") {
            Add-ContractError "contracts/openapi.json must declare an OpenAPI 3.x version."
        }
        foreach ($requiredKey in @("info", "paths")) {
            if (-not $document.ContainsKey($requiredKey)) {
                Add-ContractError "contracts/openapi.json is missing required top-level key '$requiredKey'."
            }
        }
    }

    if ($relativePath -match "(^|/)(event-schemas/.*|[^/]+\.schema)\.json$") {
        if (-not $document.ContainsKey('$schema')) {
            Write-Host "::warning file=$relativePath::JSON Schema does not declare a `$schema dialect."
        }
    }
}

if ($jsonFiles.Count -eq 0) {
    Write-Host "::notice::No machine-readable JSON contracts exist yet; canonical document presence is the only applicable gate."
}

if ($errors.Count -gt 0) {
    Write-Host "Contract validation failed with $($errors.Count) error(s)."
    exit 1
}

Write-Host "Contract validation passed for $($jsonFiles.Count) JSON file(s)."
