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
    if ($env:OS -eq 'Windows_NT') {
        # Older desktop links still target this script. Hand off to the windowless launcher and return.
        $hostPath = Join-Path ([Environment]::SystemDirectory) 'wscript.exe'
        $scriptPath = Join-Path $launcher 'scripts/launch-hidden.js'
        $nodePath = (Get-Command node -CommandType Application).Source
        & $hostPath //nologo $scriptPath $nodePath --import ./src/source.ts ./scripts/launch-web.ts @projectArgs
        return
    }
    & node --import ./src/source.ts ./scripts/launch-web.ts @projectArgs
    $status = $LASTEXITCODE
    if ($status -ne 0 -and [Environment]::UserInteractive -and ![Console]::IsInputRedirected) {
        [void](Read-Host 'StellarRealm could not start. Press Enter to close')
    }
} finally {
    Pop-Location
}
exit $status
