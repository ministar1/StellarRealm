$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath (Join-Path $PSScriptRoot 'apps/p2')
try {
    & node --import ./src/source.ts ./scripts/launch-web.ts
    $status = $LASTEXITCODE
    if ($status -ne 0 -and [Environment]::UserInteractive -and ![Console]::IsInputRedirected) {
        [void](Read-Host 'StellarRealm could not start. Press Enter to close')
    }
} finally {
    Pop-Location
}
exit $status
