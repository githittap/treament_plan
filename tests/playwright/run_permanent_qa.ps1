[CmdletBinding()]
param(
    [string]$PytestArgs = "-q"
)

$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Resolve-Path (Join-Path $scriptDir "..\..")
$testTarget = Join-Path $scriptDir "test_traffic_visual_qa.py"

if (-not (Test-Path $testTarget)) {
    Write-Error "Permanent QA suite not found: $testTarget"
    exit 2
}

$pythonExe = Get-Command python -ErrorAction SilentlyContinue
if (-not $pythonExe) {
    Write-Error "python executable not found in PATH"
    exit 2
}

Push-Location $repoRoot
try {
    $argsList = @("-m", "pytest")
    if ($PytestArgs) {
        $argsList += ($PytestArgs -split "\s+" | Where-Object { $_ -ne "" })
    }
    $argsList += "tests/playwright/test_traffic_visual_qa.py"

    & $pythonExe.Source @argsList
    $exitCode = $LASTEXITCODE
}
finally {
    Pop-Location
}

exit $exitCode
