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

    Local installer builds increment the patch version after validation.
    CI passes -UseCommittedVersion to build the version in tauri.conf.json.
#>
[CmdletBinding()]
param(
    [switch]$UseCommittedVersion,

    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$TauriArgs
)

$ErrorActionPreference = "Stop"
# PowerShell 7 callers can pass their module paths through npm to Windows
# PowerShell. Load the utility module for the Windows PowerShell process.
Import-Module (Join-Path $PSHOME "Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1")
$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$tauriDirectory = Join-Path $repositoryRoot "src-tauri"
$configPath = Join-Path $tauriDirectory "tauri.conf.json"
$stateDirectory = Join-Path $tauriDirectory "target"

function Get-MsiVersion([string]$Path) {
    $installer = $database = $view = $record = $null
    try {
        $installer = New-Object -ComObject WindowsInstaller.Installer
        $database = $installer.GetType().InvokeMember("OpenDatabase", "InvokeMethod", $null, $installer, @($Path, 0))
        $query = 'SELECT `Value` FROM `Property` WHERE `Property` = ''ProductVersion'''
        $view = $database.GetType().InvokeMember("OpenView", "InvokeMethod", $null, $database, $query)
        $null = $view.GetType().InvokeMember("Execute", "InvokeMethod", $null, $view, $null)
        $record = $view.GetType().InvokeMember("Fetch", "InvokeMethod", $null, $view, $null)
        return $record.GetType().InvokeMember("StringData", "GetProperty", $null, $record, 1)
    }
    finally {
        foreach ($object in @($record, $view, $database, $installer)) {
            if ($null -ne $object) {
                $null = [Runtime.InteropServices.Marshal]::FinalReleaseComObject($object)
            }
        }
    }
}

if ($TauriArgs -match '^(--(?:config|target|debug|bundles|no-bundle)(?:=|$)|-[cbdt])') {
    throw "This script builds both x64 release installers from Luna's configuration. Use npm run tauri build for a custom bundle or target."
}

$null = New-Item -ItemType Directory -Path $stateDirectory -Force
$buildLock = [IO.File]::Open((Join-Path $stateDirectory "windows-release.lock"), 'OpenOrCreate', 'ReadWrite', 'None')
$versionConfigPath = $pendingConfigPath = $null
$previousRuntimeRequirement = $env:LUNA_REQUIRE_LIBMPV
try {
    $originalConfig = [IO.File]::ReadAllText($configPath)
    $config = ConvertFrom-Json -InputObject $originalConfig
    $currentVersion = [string]$config.version
    if ($currentVersion -notmatch '^(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,4})$') {
        throw "Expected a numeric major.minor.patch version in tauri.conf.json."
    }
    $major = [int]$Matches[1]
    $minor = [int]$Matches[2]
    $patch = [int]$Matches[3]
    if ($major -gt 255 -or $minor -gt 255 -or $patch -gt 65535) {
        throw "The version exceeds the Windows Installer limits."
    }
    $version = $currentVersion
    $buildArgs = @("tauri", "build")
    $cargoArgs = @()
    if ($UseCommittedVersion -and $env:CI -eq "true") {
        $buildArgs += "--ci"
        $cargoArgs = @("--", "--locked")
    }
    if (-not $UseCommittedVersion) {
        if ($patch -eq 65535) {
            throw "The patch version is at the Windows Installer limit. Advance the minor or major version first."
        }
        $version = "$major.$minor.$($patch + 1)"
        $versionProperty = [regex]::new('(?m)^([ \t]*"version"\s*:\s*")' + [regex]::Escape($currentVersion) + '(")')
        if ($versionProperty.Matches($originalConfig).Count -ne 1) {
            throw "Could not identify a single app version field in tauri.conf.json."
        }
        $updatedConfig = $versionProperty.Replace($originalConfig, ('${1}' + $version + '${2}'), 1)
        $versionConfigPath = Join-Path $stateDirectory ("windows-version-" + [guid]::NewGuid() + ".json")
        [IO.File]::WriteAllText($versionConfigPath, (@{ version = $version } | ConvertTo-Json -Compress))
        $buildArgs += @("--config", $versionConfigPath)
    }
    if ($TauriArgs) { $buildArgs += $TauriArgs }
    $buildArgs += $cargoArgs

    Write-Host "Building Luna Player $version"
    & (Join-Path $PSScriptRoot "Get-LibmpvRuntime.ps1") -Frozen
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    & (Join-Path $PSScriptRoot "Get-MediaTools.ps1")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    $env:LUNA_REQUIRE_LIBMPV = "1"
    $buildStarted = [DateTime]::UtcNow
    Push-Location $repositoryRoot
    try {
        $metadata = & cargo metadata --no-deps --format-version 1 --manifest-path (Join-Path $tauriDirectory "Cargo.toml")
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        $targetDirectory = ($metadata | ConvertFrom-Json).target_directory
        & npx @buildArgs
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
    finally {
        Pop-Location
    }

    $name = $config.productName
    $language = $config.bundle.windows.wix.language
    $bundleDirectory = Join-Path $targetDirectory "release\bundle"
    $nsis = Get-Item -LiteralPath (Join-Path $bundleDirectory "nsis\${name}_${version}_x64-setup.exe")
    $msi = Get-Item -LiteralPath (Join-Path $bundleDirectory "msi\${name}_${version}_x64_${language}.msi")
    if ($nsis.LastWriteTimeUtc -lt $buildStarted -or $msi.LastWriteTimeUtc -lt $buildStarted) {
        throw "Expected both installers to be produced by the current build."
    }
    $app = Get-Item -LiteralPath (Join-Path $targetDirectory "release\luna-player.exe")
    if ($app.VersionInfo.ProductVersion -ne $version -or $nsis.VersionInfo.ProductVersion -ne $version -or
        (Get-MsiVersion $msi.FullName) -ne $version) {
        throw "The app executable and both installers must report version $version."
    }

    if (-not $UseCommittedVersion) {
        if ([IO.File]::ReadAllText($configPath) -cne $originalConfig) {
            throw "tauri.conf.json changed during the build. The version was not saved."
        }
        $pendingConfigPath = "$configPath.$([guid]::NewGuid()).tmp"
        [IO.File]::WriteAllText($pendingConfigPath, $updatedConfig)
        [IO.File]::Replace($pendingConfigPath, $configPath, [NullString]::Value)
    }
    Write-Host "Verified Luna Player $version installers in $bundleDirectory"
}
finally {
    $env:LUNA_REQUIRE_LIBMPV = $previousRuntimeRequirement
    foreach ($temporaryPath in @($versionConfigPath, $pendingConfigPath)) {
        if ($temporaryPath) { Remove-Item -LiteralPath $temporaryPath -ErrorAction SilentlyContinue }
    }
    $buildLock.Dispose()
}
