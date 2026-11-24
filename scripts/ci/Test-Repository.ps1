[CmdletBinding()]
param(
    [Parameter()]
    [string] $Root = "."
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$resolvedRoot = (Resolve-Path -LiteralPath $Root).Path
$errors = [System.Collections.Generic.List[string]]::new()
$warnings = [System.Collections.Generic.List[string]]::new()
$usingGitIndex = $false

function Add-AuditError {
    param([string] $Message)
    $script:errors.Add($Message)
    Write-Host "::error::$Message"
}

function Add-AuditWarning {
    param([string] $Message)
    $script:warnings.Add($Message)
    Write-Host "::warning::$Message"
}

function Convert-ToRepositoryPath {
    param([System.IO.FileInfo] $File)
    return [System.IO.Path]::GetRelativePath($resolvedRoot, $File.FullName).Replace("\", "/")
}

function Get-RepositoryFiles {
    $gitDirectory = Join-Path $resolvedRoot ".git"
    $git = Get-Command git -ErrorAction SilentlyContinue

    if ((Test-Path -LiteralPath $gitDirectory) -and $null -ne $git) {
        $script:usingGitIndex = $true
        $trackedPaths = @(& git -C $resolvedRoot ls-files)
        if ($LASTEXITCODE -ne 0) {
            throw "git ls-files failed while determining the repository audit scope."
        }

        return @(
            $trackedPaths |
                ForEach-Object { Join-Path $resolvedRoot $_ } |
                Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
                ForEach-Object { Get-Item -LiteralPath $_ -Force }
        )
    }

    Write-Host "::notice::No Git metadata was found. Auditing the working tree while excluding generated .git and .godot directories."
    return @(
        Get-ChildItem -LiteralPath $resolvedRoot -Recurse -File -Force |
            Where-Object {
                $_.FullName -notmatch "[\\/]\.git[\\/]" -and
                $_.FullName -notmatch "[\\/]\.godot[\\/]"
            }
    )
}

function Remove-YamlScalarQuotes {
    param([string] $Value)

    $trimmed = $Value.Trim()
    if ($trimmed.Length -ge 2) {
        if (($trimmed.StartsWith('"') -and $trimmed.EndsWith('"')) -or
            ($trimmed.StartsWith("'") -and $trimmed.EndsWith("'"))) {
            return $trimmed.Substring(1, $trimmed.Length - 2)
        }
    }
    return $trimmed
}

$repositoryFiles = @(Get-RepositoryFiles)
$filesByPath = [System.Collections.Generic.Dictionary[string, System.IO.FileInfo]]::new(
    [System.StringComparer]::Ordinal
)
foreach ($file in $repositoryFiles) {
    $repositoryPath = Convert-ToRepositoryPath $file
    $filesByPath[$repositoryPath] = $file
}

# Windows development is case-insensitive while CI and packaging may run on a
# case-sensitive filesystem. Two tracked paths that differ only by case are a
# portability and packaging hazard even when GitHub accepts them.
$caseFoldedPaths = @{}
if ($usingGitIndex) {
    foreach ($path in $filesByPath.Keys) {
        $foldedPath = $path.ToLowerInvariant()
        if ($caseFoldedPaths.ContainsKey($foldedPath) -and $caseFoldedPaths[$foldedPath] -cne $path) {
            Add-AuditError "Tracked paths collide when compared case-insensitively: '$($caseFoldedPaths[$foldedPath])' and '$path'"
        }
        else {
            $caseFoldedPaths[$foldedPath] = $path
        }
    }
}

Write-Host "Auditing $($repositoryFiles.Count) repository files."

# Runtime state, copyrighted source corpora, embeddings, vector indexes, local
# models, and canonical databases belong in Wisp's managed data root, not Git.
$forbiddenRootDirectories = @(
    ".godot", ".wisp", ".devdata", ".venv", "venv", "runtime", "user-data", "user_data",
    "logs", "backups", "exports", "source-books", "corpus-data", "vector-store",
    "ollama-models", "model-cache", "dist", "build"
)
$forbiddenDataExtensions = [System.Collections.Generic.HashSet[string]]::new(
    [string[]] @(
        ".db", ".db-shm", ".db-wal", ".sqlite", ".sqlite3", ".npy", ".npz",
        ".faiss", ".hnsw", ".ann", ".gguf", ".ggml", ".safetensors", ".onnx",
        ".pt", ".pth"
    ),
    [System.StringComparer]::OrdinalIgnoreCase
)
$bookExtensions = [System.Collections.Generic.HashSet[string]]::new(
    [string[]] @(".epub", ".mobi", ".azw", ".azw3"),
    [System.StringComparer]::OrdinalIgnoreCase
)

foreach ($file in $repositoryFiles) {
    $path = Convert-ToRepositoryPath $file
    $pathSegments = $path.Split("/")
    $topLevelDirectory = if ($pathSegments.Count -gt 1) { $pathSegments[0] } else { "" }
    $isApprovedTextFixture = $path -match "^(tests|engine/tests)/fixtures/(synthetic|public-domain)/"

    if ($forbiddenRootDirectories -icontains $topLevelDirectory) {
        Add-AuditError "Forbidden runtime or generated-data directory is tracked: $path"
    }
    elseif ($path -match "(^|/)(\.godot|\.venv|venv|node_modules|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache)(/|$)") {
        Add-AuditError "Generated tool cache is tracked: $path"
    }
    elseif ($path -match "(^|/)(source-books|corpus-data|vector-store|ollama-models|model-cache)(/|$)") {
        Add-AuditError "Managed corpus, vector, or local-model data is tracked: $path"
    }
    if ($forbiddenDataExtensions.Contains($file.Extension)) {
        Add-AuditError "Database, vector, embedding, or local-model artifact is tracked: $path"
    }
    if ($bookExtensions.Contains($file.Extension) -and -not $isApprovedTextFixture) {
        Add-AuditError "A source-book file is tracked outside a synthetic or verified public-domain fixture directory: $path"
    }
    if ($file.Extension -in @(".log", ".pid", ".sock") -and -not $isApprovedTextFixture) {
        Add-AuditError "Runtime state is tracked: $path"
    }
}

# The audit checkout deliberately leaves LFS objects as pointer files. This
# proves that a WAV has not accidentally entered normal Git history. Local
# working trees may contain the smudged binary and are therefore not rejected.
if ($env:GITHUB_ACTIONS -eq "true") {
    foreach ($file in $repositoryFiles | Where-Object { $_.Extension -ieq ".wav" }) {
        $path = Convert-ToRepositoryPath $file
        if ($file.Length -gt 512) {
            Add-AuditError "Tracked WAV is a normal-Git blob instead of a Git LFS pointer: $path"
            continue
        }

        $pointer = Get-Content -LiteralPath $file.FullName -Raw
        if ($pointer -notmatch "(?ms)^version https://git-lfs\.github\.com/spec/v1\r?\noid sha256:[0-9a-f]{64}\r?\nsize [1-9][0-9]*\r?\n?$") {
            Add-AuditError "Tracked WAV does not contain a valid Git LFS v1 pointer: $path"
        }
    }
}

# GitHub rejects blobs at 100 MiB and warns well before that. Wisp uses a lower
# hard gate so binary growth is reviewed while history is still easy to repair.
$warningSize = 10MB
$maximumNormalGitSize = 50MB
foreach ($file in $repositoryFiles) {
    $path = Convert-ToRepositoryPath $file
    if ($file.Length -gt $maximumNormalGitSize) {
        Add-AuditError "Normal-Git blob exceeds 50 MiB ($([math]::Round($file.Length / 1MB, 2)) MiB): $path. Exclude it or explicitly manage an approved source asset with Git LFS."
    }
    elseif ($file.Length -gt $warningSize) {
        Add-AuditWarning "Large repository file should receive an explicit Git LFS and licensing decision ($([math]::Round($file.Length / 1MB, 2)) MiB): $path"
    }
}

# Scan only likely text files and only for high-confidence credential formats.
# This is a guardrail, not a substitute for a dedicated secret-scanning service.
$textExtensions = [System.Collections.Generic.HashSet[string]]::new(
    [string[]] @(
        "", ".cfg", ".css", ".env", ".gd", ".gitattributes", ".gitignore", ".godot",
        ".html", ".ini", ".js", ".json", ".md", ".ps1", ".sh", ".toml", ".tres",
        ".ts", ".tscn", ".txt", ".xml", ".yaml", ".yml"
    ),
    [System.StringComparer]::OrdinalIgnoreCase
)
$secretPatterns = @(
    @{ Name = "private key"; Pattern = "-----BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----" },
    @{ Name = "GitHub token"; Pattern = "(?<![A-Za-z0-9_])(gh[pousr]_[A-Za-z0-9_]{30,}|github_pat_[A-Za-z0-9_]{40,})(?![A-Za-z0-9_])" },
    @{ Name = "AWS access key ID"; Pattern = "(?<![A-Z0-9])AKIA[A-Z0-9]{16}(?![A-Z0-9])" },
    @{ Name = "Slack token"; Pattern = "(?<![A-Za-z0-9-])xox[baprs]-[A-Za-z0-9-]{20,}(?![A-Za-z0-9-])" },
    @{ Name = "OpenAI-style secret key"; Pattern = "(?<![A-Za-z0-9-])sk-(proj-)?[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])" }
)

foreach ($file in $repositoryFiles) {
    $path = Convert-ToRepositoryPath $file
    $leafName = $file.Name
    $isEnvironmentTemplate = $leafName -match "^\.env\.(example|sample|template)$"

    if (-not $isEnvironmentTemplate -and $leafName -match "^\.env($|\.)") {
        Add-AuditError "Environment file is tracked instead of a non-secret example: $path"
    }
    if ($path -match "(^|/)(id_rsa|id_dsa|id_ecdsa|id_ed25519|credentials\.json|service-account[^/]*\.json)$") {
        Add-AuditError "Credential-like file is tracked: $path"
    }

    if (-not $textExtensions.Contains($file.Extension) -or $file.Length -gt 2MB) {
        continue
    }

    try {
        $content = Get-Content -LiteralPath $file.FullName -Raw -ErrorAction Stop
    }
    catch {
        Add-AuditWarning "Could not inspect text-like file for credential patterns: $path"
        continue
    }

    foreach ($secretPattern in $secretPatterns) {
        if ($content -match $secretPattern.Pattern) {
            Add-AuditError "Possible $($secretPattern.Name) found in tracked file: $path"
        }
    }
}

# ASSET_LICENSES.yml is deliberately validated with a small, strict subset of
# YAML. This keeps the audit dependency-free and makes the human-maintained
# manifest easy to review. Nested optional metadata is allowed and ignored.
$manifestPath = Join-Path $resolvedRoot "ASSET_LICENSES.yml"
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
    Add-AuditError "ASSET_LICENSES.yml is required at the repository root."
}
else {
    $manifestLines = @(Get-Content -LiteralPath $manifestPath)
    if (-not ($manifestLines -match "^version:\s*1\s*(#.*)?$")) {
        Add-AuditError "ASSET_LICENSES.yml must declare top-level version: 1."
    }
    if (-not ($manifestLines -match "^assets:\s*(#.*)?$")) {
        Add-AuditError "ASSET_LICENSES.yml must contain a top-level assets sequence."
    }

    $manifestEntries = [System.Collections.Generic.List[object]]::new()
    $currentEntry = $null
    for ($lineIndex = 0; $lineIndex -lt $manifestLines.Count; $lineIndex++) {
        $line = $manifestLines[$lineIndex]
        if ($line -match "^\s{2}-\s+path:\s*(.+?)\s*$") {
            if ($null -ne $currentEntry) {
                $manifestEntries.Add($currentEntry)
            }
            $currentEntry = [pscustomobject] @{
                Line = $lineIndex + 1
                Path = Remove-YamlScalarQuotes $Matches[1]
                Fields = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
                Values = @{}
            }
            [void] $currentEntry.Fields.Add("path")
            $currentEntry.Values["path"] = $currentEntry.Path
            continue
        }

        if ($null -ne $currentEntry -and $line -match "^\s{4}([A-Za-z_][A-Za-z0-9_-]*):(?:\s*(.*?))?\s*$") {
            $fieldName = $Matches[1]
            $fieldValue = Remove-YamlScalarQuotes $Matches[2]
            [void] $currentEntry.Fields.Add($fieldName)
            $currentEntry.Values[$fieldName] = $fieldValue
        }
    }
    if ($null -ne $currentEntry) {
        $manifestEntries.Add($currentEntry)
    }

    if ($manifestEntries.Count -eq 0) {
        Add-AuditError "ASSET_LICENSES.yml must contain at least one asset entry."
    }

    $requiredManifestFields = @("path", "status", "source", "author", "license", "usage")
    $allowedStatuses = @("verified", "review-required", "replace", "remove", "generated", "original")
    $manifestPaths = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
    $manifestExactCoverage = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
    $manifestPatternCoverage = [System.Collections.Generic.List[System.Management.Automation.WildcardPattern]]::new()
    $repositoryPaths = @($filesByPath.Keys)

    foreach ($entry in $manifestEntries) {
        foreach ($field in $requiredManifestFields) {
            if (-not $entry.Fields.Contains($field)) {
                Add-AuditError "ASSET_LICENSES.yml line $($entry.Line), asset '$($entry.Path)' is missing required field '$field'."
            }
        }

        $pathKind = if ($entry.Values.ContainsKey("path_kind")) {
            [string] $entry.Values["path_kind"]
        }
        else {
            "file"
        }
        $status = if ($entry.Values.ContainsKey("status")) {
            [string] $entry.Values["status"]
        }
        else {
            ""
        }
        $publicRelease = if ($entry.Values.ContainsKey("public_release")) {
            [string] $entry.Values["public_release"]
        }
        else {
            ""
        }
        $isDocumentationOnly =
            $status -eq "remove" -or
            $publicRelease -match "(?i)blocked|must not enter|do not distribute|not for public release"

        if (-not $manifestPaths.Add($entry.Path)) {
            Add-AuditError "ASSET_LICENSES.yml contains a duplicate asset path: $($entry.Path)"
        }

        if ($pathKind -notin @("file", "glob", "grouped-glob", "descriptive-group")) {
            Add-AuditError "ASSET_LICENSES.yml asset '$($entry.Path)' has unsupported path_kind '$pathKind'."
        }
        elseif ($pathKind -eq "descriptive-group") {
            if ([string]::IsNullOrWhiteSpace($entry.Path)) {
                Add-AuditError "ASSET_LICENSES.yml line $($entry.Line) has an empty descriptive group."
            }
            elseif (-not $isDocumentationOnly) {
                Add-AuditError "ASSET_LICENSES.yml descriptive group must explicitly block public release or use status: remove: $($entry.Path)"
            }
            else {
                Write-Host "::notice file=ASSET_LICENSES.yml,line=$($entry.Line)::Descriptive asset group is human-audited and cannot be exhaustively path-checked by CI: $($entry.Path)"
            }
        }
        elseif ([string]::IsNullOrWhiteSpace($entry.Path) -or
            [System.IO.Path]::IsPathRooted($entry.Path) -or
            $entry.Path.Contains("\") -or
            $entry.Path -match "(^|/)\.\.(/|$)" -or
            $entry.Path -match "^[*?\[]") {
            Add-AuditError "ASSET_LICENSES.yml line $($entry.Line) must use a safe repository-relative POSIX path or scoped glob: '$($entry.Path)'."
        }
        elseif ($pathKind -eq "file") {
            [void] $manifestExactCoverage.Add($entry.Path)
            if ($entry.Path -match "[*?\[\]{}]") {
                Add-AuditError "ASSET_LICENSES.yml path '$($entry.Path)' contains wildcard syntax but does not declare path_kind: glob or grouped-glob."
            }
            elseif (-not $filesByPath.ContainsKey($entry.Path)) {
                if ($isDocumentationOnly) {
                    Write-Host "::notice file=ASSET_LICENSES.yml,line=$($entry.Line)::Documentation-only asset entry refers to an intentionally untracked local file: $($entry.Path)"
                }
                else {
                    Add-AuditError "ASSET_LICENSES.yml references a file that is not tracked: $($entry.Path)"
                }
            }
        }
        else {
            $expandedPatterns = [System.Collections.Generic.List[string]]::new()
            if ($pathKind -eq "grouped-glob") {
                if ($entry.Path -notmatch "^(.*?)\{([^{}]+)\}(.*)$") {
                    Add-AuditError "ASSET_LICENSES.yml grouped-glob must contain one brace-delimited option list: $($entry.Path)"
                }
                else {
                    $prefix = $Matches[1]
                    $suffix = $Matches[3]
                    foreach ($option in $Matches[2].Split(",")) {
                        $expandedPatterns.Add("$prefix$($option.Trim())$suffix")
                    }
                }
            }
            else {
                $expandedPatterns.Add($entry.Path)
            }

            foreach ($expandedPattern in $expandedPatterns) {
                try {
                    $wildcard = [System.Management.Automation.WildcardPattern]::new(
                        $expandedPattern,
                        [System.Management.Automation.WildcardOptions]::IgnoreCase
                    )
                    $manifestPatternCoverage.Add($wildcard)
                    $matchedPath = $repositoryPaths | Where-Object { $wildcard.IsMatch($_) } | Select-Object -First 1
                    if ($null -eq $matchedPath) {
                        if ($isDocumentationOnly) {
                            Write-Host "::notice file=ASSET_LICENSES.yml,line=$($entry.Line)::Documentation-only asset pattern currently matches no tracked file: $expandedPattern"
                        }
                        else {
                            Add-AuditError "ASSET_LICENSES.yml pattern does not match a tracked file: $expandedPattern"
                        }
                    }
                }
                catch {
                    Add-AuditError "ASSET_LICENSES.yml contains an invalid wildcard pattern '$expandedPattern': $($_.Exception.Message)"
                }
            }
        }

        if ($entry.Values.ContainsKey("status")) {
            if ($status -notin $allowedStatuses) {
                Add-AuditError "ASSET_LICENSES.yml asset '$($entry.Path)' has unsupported status '$status'."
            }
        }
    }

    # Only Git's index can distinguish tracked assets from ignored local
    # reference material. CI and initialized clones enforce full coverage;
    # pre-initialization working-tree audits validate manifest shape only.
    if ($usingGitIndex) {
        $assetExtensions = [System.Collections.Generic.HashSet[string]]::new(
            [string[]] @(
                ".flac", ".gif", ".jpeg", ".jpg", ".m4a", ".mp3", ".ogg", ".otf", ".pdf",
                ".png", ".svg", ".ttf", ".txt", ".wav", ".webp", ".woff", ".woff2"
            ),
            [System.StringComparer]::OrdinalIgnoreCase
        )
        foreach ($file in $repositoryFiles) {
            if (-not $assetExtensions.Contains($file.Extension)) {
                continue
            }

            $path = Convert-ToRepositoryPath $file
            $covered = $manifestExactCoverage.Contains($path)
            if (-not $covered) {
                foreach ($wildcard in $manifestPatternCoverage) {
                    if ($wildcard.IsMatch($path)) {
                        $covered = $true
                        break
                    }
                }
            }

            if (-not $covered) {
                Add-AuditError "Tracked binary or content-bearing asset is not covered by an exact or matching ASSET_LICENSES.yml entry: $path"
            }
        }
    }
    else {
        Write-Host "::notice::Tracked-asset coverage is deferred until Git metadata is present; manifest shape and resolvable entries were validated."
    }

}

if ($errors.Count -gt 0) {
    Write-Host "Repository audit failed with $($errors.Count) error(s) and $($warnings.Count) warning(s)."
    exit 1
}

Write-Host "Repository audit passed with $($warnings.Count) warning(s)."
