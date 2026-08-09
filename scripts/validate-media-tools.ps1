[CmdletBinding()]
param(
    [string]$ResourceDir
)

$ErrorActionPreference = "Stop"
$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

if ([string]::IsNullOrWhiteSpace($ResourceDir)) {
    $ResourceDir = Join-Path $repositoryRoot "src-tauri\resources"
}

$resolvedResourceDir = (Resolve-Path $ResourceDir).Path
cargo run --quiet --manifest-path (Join-Path $repositoryRoot "src-tauri\Cargo.toml") --bin validate_media_tools -- --resource-dir $resolvedResourceDir
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}
