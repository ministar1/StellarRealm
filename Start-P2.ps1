param([string]$Project = '.')
$ErrorActionPreference = 'Stop'
$launcher = Join-Path $PSScriptRoot 'apps/p2'
$projectPath = (Resolve-Path -LiteralPath $Project).ProviderPath
$projectArgs = @()
if ($projectPath -notin @($PSScriptRoot, (Resolve-Path -LiteralPath $launcher).ProviderPath)) {
    $projectArgs = @('--project', $projectPath)
}
Push-Location -LiteralPath $launcher
try {
    & node --import ./src/source.ts ./scripts/launch-web.ts @projectArgs
    $status = $LASTEXITCODE
    if ($status -ne 0 -and [Environment]::UserInteractive -and ![Console]::IsInputRedirected) {
        [void](Read-Host 'StellarRealm could not start. Press Enter to close')
    }
} finally {
    Pop-Location
}
exit $status
