[CmdletBinding()]
param(
    [string]$ResourceDir,
    [switch]$Release
)

$ErrorActionPreference = "Stop"
$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

if ([string]::IsNullOrWhiteSpace($ResourceDir)) {
    $ResourceDir = Join-Path $repositoryRoot "src-tauri\resources"
}

$resolvedResourceDir = (Resolve-Path $ResourceDir).Path
$cargoArgs = @("run", "--quiet", "--locked")
if ($Release) { $cargoArgs += "--release" }
$cargoArgs += @("--manifest-path", (Join-Path $repositoryRoot "src-tauri\Cargo.toml"), "--example", "validate_media_tools", "--", "--resource-dir", $resolvedResourceDir)
& cargo @cargoArgs
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}
