<#
.SYNOPSIS
    Packaging build: provision libmpv, FFmpeg and FFprobe, then bundle.

.DESCRIPTION
    Runs Get-LibmpvRuntime.ps1 in -Frozen mode so an unpinned lockfile or a
    changed upstream artifact fails the build instead of silently shipping an
    installer whose playback degrades to WebView2.

    LUNA_REQUIRE_LIBMPV=1 promotes the build.rs runtime check from a warning to
    a hard error, which covers the case where resources/playback was emptied
    between provisioning and bundling.
#>
[CmdletBinding()]
param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$TauriArgs
)

$ErrorActionPreference = "Stop"
$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path

& (Join-Path $PSScriptRoot "Get-LibmpvRuntime.ps1") -Frozen
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}

& (Join-Path $PSScriptRoot "Get-MediaTools.ps1")
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}

$env:LUNA_REQUIRE_LIBMPV = "1"
try {
    Push-Location $repositoryRoot
    try {
        if ($null -eq $TauriArgs -or $TauriArgs.Count -eq 0) {
            npx tauri build
        }
        else {
            npx tauri build @TauriArgs
        }
        if ($LASTEXITCODE -ne 0) {
            exit $LASTEXITCODE
        }
    }
    finally {
        Pop-Location
    }
}
finally {
    Remove-Item Env:\LUNA_REQUIRE_LIBMPV -ErrorAction SilentlyContinue
}
