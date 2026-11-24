#requires -Version 7.2

[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Repository = 'abhikhasnain1/speculate'
$MainBranch = 'main'
$ApiVersion = '2026-03-10'
$MainRulesetName = 'Speculate main branch policy'
$VersionTagRulesetName = 'Speculate version tag immutability'

$Description = 'A local-first desktop app for reading a library of books and poems by meaning, reworking poems and making zines.'
$Topics = @(
    'creative-coding'
    'desktop-app'
    'digital-humanities'
    'electron'
    'local-first'
    'ollama'
    'poetry'
    'python'
    'science-fiction'
)

# Required-check contexts are check-run/job display names, not workflow file
# names. Re-run this script after the first main-branch Actions run has exposed
# all the names through the check-runs API.
#
# GitHub keeps a required check pending when its workflow is skipped by path or
# branch filtering. Before final enforcement, ensure every required workflow
# emits its named check for every pull request targeting main.
$RequiredCheckContexts = @(
    'Audit repository contents'
    'Validate machine-readable contracts'
)

function Invoke-GitHubApi {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateSet('GET', 'POST', 'PUT', 'PATCH', 'DELETE')]
        [string] $Method,

        [Parameter(Mandatory)]
        [string] $Endpoint,

        [AllowNull()]
        [object] $Body = $null,

        [switch] $AllowFailure
    )

    $ghArguments = @(
        'api'
        '--method', $Method
        '--header', 'Accept: application/vnd.github+json'
        '--header', "X-GitHub-Api-Version: $ApiVersion"
        $Endpoint
    )

    $temporaryInput = $null
    try {
        if ($null -ne $Body) {
            $temporaryInput = Join-Path `
                ([System.IO.Path]::GetTempPath()) `
                ("speculate-github-api-{0}.json" -f [guid]::NewGuid().ToString('N'))
            $jsonPayload = $Body | ConvertTo-Json -Depth 100 -Compress
            [System.IO.File]::WriteAllText(
                $temporaryInput,
                $jsonPayload,
                [System.Text.UTF8Encoding]::new($false)
            )
            $ghArguments += @('--input', $temporaryInput)
        }

        $outputLines = @(& gh @ghArguments 2>&1)
        $commandExitCode = $LASTEXITCODE
        $outputText = ($outputLines | ForEach-Object { $_.ToString() }) -join [Environment]::NewLine
    }
    finally {
        if ($temporaryInput -and (Test-Path -LiteralPath $temporaryInput)) {
            Remove-Item -LiteralPath $temporaryInput -Force
        }
    }

    if ($commandExitCode -ne 0 -and -not $AllowFailure) {
        throw "gh api $Method $Endpoint failed (exit $commandExitCode): $outputText"
    }

    $parsedJson = $null
    if ($commandExitCode -eq 0 -and -not [string]::IsNullOrWhiteSpace($outputText)) {
        try {
            $parsedJson = $outputText | ConvertFrom-Json -Depth 100
        }
        catch {
            throw "GitHub returned non-JSON output for $Method $Endpoint`: $outputText"
        }
    }

    [pscustomobject]@{
        Success  = ($commandExitCode -eq 0)
        ExitCode = $commandExitCode
        Output   = $outputText
        Json     = $parsedJson
    }
}

function Get-MatchingRuleset {
    [CmdletBinding()]
    param(
        [AllowNull()]
        [object[]] $Rulesets,

        [Parameter(Mandatory)]
        [string] $Name,

        [Parameter(Mandatory)]
        [ValidateSet('branch', 'tag')]
        [string] $Target
    )

    $matches = @($Rulesets | Where-Object { $_.name -eq $Name -and $_.target -eq $Target })
    if ($matches.Count -gt 1) {
        throw "Multiple $Target rulesets named '$Name' exist. Resolve the duplicate rulesets manually before retrying."
    }

    if ($matches.Count -eq 1) {
        return $matches[0]
    }

    return $null
}

function Set-RepositoryRuleset {
    [CmdletBinding()]
    param(
        [AllowNull()]
        [object] $ExistingRuleset,

        [Parameter(Mandatory)]
        [System.Collections.IDictionary] $Definition
    )

    if ($null -eq $ExistingRuleset) {
        $result = Invoke-GitHubApi `
            -Method POST `
            -Endpoint "repos/$Repository/rulesets" `
            -Body $Definition `
            -AllowFailure
        $verb = 'create'
    }
    else {
        $result = Invoke-GitHubApi `
            -Method PUT `
            -Endpoint "repos/$Repository/rulesets/$($ExistingRuleset.id)" `
            -Body $Definition `
            -AllowFailure
        $verb = 'update'
    }

    if (-not $result.Success) {
        Write-Warning "Could not $verb ruleset '$($Definition.name)'. The repository plan, token permissions, or ruleset schema may not support it. GitHub said: $($result.Output)"
        return $false
    }

    Write-Host "Ruleset '$($Definition.name)' is configured."
    return $true
}

if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
    throw 'GitHub CLI (gh) is required and was not found on PATH.'
}

$authOutput = @(& gh auth status 2>&1)
if ($LASTEXITCODE -ne 0) {
    throw "GitHub CLI is not authenticated: $($authOutput -join [Environment]::NewLine)"
}

$repositoryResult = Invoke-GitHubApi -Method GET -Endpoint "repos/$Repository"
if (-not $repositoryResult.Json.permissions.admin) {
    throw "The authenticated account does not have repository administration permission for $Repository."
}

Write-Host "Configuring repository settings for $Repository..."
$repositorySettings = [ordered]@{
    description                 = $Description
    has_issues                  = $true
    has_wiki                    = $false
    allow_merge_commit          = $false
    allow_rebase_merge          = $false
    allow_squash_merge          = $true
    squash_merge_commit_title   = 'PR_TITLE'
    squash_merge_commit_message = 'PR_BODY'
    delete_branch_on_merge      = $true
}
[void](Invoke-GitHubApi -Method PATCH -Endpoint "repos/$Repository" -Body $repositorySettings)
[void](Invoke-GitHubApi -Method PUT -Endpoint "repos/$Repository/topics" -Body @{ names = $Topics })

$actionsPermissions = [ordered]@{
    default_workflow_permissions    = 'read'
    can_approve_pull_request_reviews = $false
}
[void](Invoke-GitHubApi `
    -Method PUT `
    -Endpoint "repos/$Repository/actions/permissions/workflow" `
    -Body $actionsPermissions)

# These fields are plan/visibility dependent. Failure must not prevent the
# deterministic repository and ruleset settings from being applied.
$securitySettings = [ordered]@{
    security_and_analysis = [ordered]@{
        secret_scanning = @{ status = 'enabled' }
        secret_scanning_push_protection = @{ status = 'enabled' }
    }
}
$securityResult = Invoke-GitHubApi `
    -Method PATCH `
    -Endpoint "repos/$Repository" `
    -Body $securitySettings `
    -AllowFailure
if ($securityResult.Success) {
    Write-Host 'Secret scanning and push protection are enabled.'
}
else {
    Write-Warning "Secret scanning or push protection could not be enabled on the current plan/visibility. Continuing without failure. GitHub said: $($securityResult.Output)"
}

# Do not attempt rulesets for an empty repository. Running this script again
# after the initial main push is the intended, idempotent completion path.
$escapedMainBranch = [uri]::EscapeDataString($MainBranch)
$mainBranchResult = Invoke-GitHubApi `
    -Method GET `
    -Endpoint "repos/$Repository/branches/$escapedMainBranch" `
    -AllowFailure
if (-not $mainBranchResult.Success) {
    Write-Warning "Branch '$MainBranch' does not exist yet. Repository settings were applied, but branch and tag rulesets were skipped. Push the initial branch and run this script again."
    return
}

# Only select main as the default after GitHub confirms that it exists.
[void](Invoke-GitHubApi `
    -Method PATCH `
    -Endpoint "repos/$Repository" `
    -Body @{ default_branch = $MainBranch })

$rulesetsResult = Invoke-GitHubApi `
    -Method GET `
    -Endpoint "repos/$Repository/rulesets?includes_parents=false&per_page=100" `
    -AllowFailure
if (-not $rulesetsResult.Success) {
    Write-Warning "Repository rulesets are unavailable or the token lacks Administration write permission. Branch/tag rules were skipped. GitHub said: $($rulesetsResult.Output)"
    return
}

$existingRulesets = @($rulesetsResult.Json)
$existingMainRuleset = Get-MatchingRuleset `
    -Rulesets $existingRulesets `
    -Name $MainRulesetName `
    -Target branch
$existingTagRuleset = Get-MatchingRuleset `
    -Rulesets $existingRulesets `
    -Name $VersionTagRulesetName `
    -Target tag

$branchRules = @(
    @{ type = 'deletion' }
    @{ type = 'non_fast_forward' }
    @{ type = 'required_linear_history' }
    [ordered]@{
        type = 'pull_request'
        parameters = [ordered]@{
            allowed_merge_methods              = @('squash')
            dismiss_stale_reviews_on_push      = $false
            require_code_owner_review          = $false
            require_last_push_approval         = $false
            required_approving_review_count    = 0
            required_review_thread_resolution  = $true
        }
    }
)

$checkRunsResult = Invoke-GitHubApi `
    -Method GET `
    -Endpoint "repos/$Repository/commits/$escapedMainBranch/check-runs?per_page=100" `
    -AllowFailure
$observedCheckNames = @()
if ($checkRunsResult.Success -and $null -ne $checkRunsResult.Json) {
    $observedCheckNames = @($checkRunsResult.Json.check_runs | ForEach-Object { $_.name } | Sort-Object -Unique)
}
$missingCheckContexts = @($RequiredCheckContexts | Where-Object { $_ -notin $observedCheckNames })
$allChecksObserved = ($missingCheckContexts.Count -eq 0)

if ($allChecksObserved) {
    $requiredChecks = @($RequiredCheckContexts | ForEach-Object { @{ context = $_ } })
    $branchRules += [ordered]@{
        type = 'required_status_checks'
        parameters = [ordered]@{
            required_status_checks               = $requiredChecks
            strict_required_status_checks_policy = $true
        }
    }
}
else {
    Write-Warning "The following required check-run names have not all appeared on the current main commit: $($missingCheckContexts -join ', ')."
    if ($null -ne $existingMainRuleset) {
        Write-Warning "The existing main ruleset will not be updated, preventing an incomplete observation from removing or weakening an existing required-check rule. Re-run after all workflows have run on main."
    }
    else {
        Write-Warning 'Creating the initial main ruleset without required status checks. Re-run after all checks are visible to add the required-check rule.'
    }
}

$mainRulesetDefinition = [ordered]@{
    name          = $MainRulesetName
    target        = 'branch'
    enforcement   = 'active'
    bypass_actors = @()
    conditions    = [ordered]@{
        ref_name = [ordered]@{
            include = @("refs/heads/$MainBranch")
            exclude = @()
        }
    }
    rules         = $branchRules
}

if ($allChecksObserved -or $null -eq $existingMainRuleset) {
    [void](Set-RepositoryRuleset `
        -ExistingRuleset $existingMainRuleset `
        -Definition $mainRulesetDefinition)
}

# Matching version tags are immutable after creation: no actor can update or
# delete them because this ruleset deliberately has no bypass actors.
$tagRulesetDefinition = [ordered]@{
    name          = $VersionTagRulesetName
    target        = 'tag'
    enforcement   = 'active'
    bypass_actors = @()
    conditions    = [ordered]@{
        ref_name = [ordered]@{
            include = @('refs/tags/v*')
            exclude = @()
        }
    }
    rules         = @(
        @{ type = 'deletion' }
        [ordered]@{
            type = 'update'
            parameters = @{
                update_allows_fetch_and_merge = $false
            }
        }
    )
}
[void](Set-RepositoryRuleset `
    -ExistingRuleset $existingTagRuleset `
    -Definition $tagRulesetDefinition)

Write-Host 'Repository configuration pass complete.'
