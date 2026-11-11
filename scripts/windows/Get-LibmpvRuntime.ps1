<#
.SYNOPSIS
    Provisions the approved x64 libmpv runtime and its shared FFmpeg package.

.DESCRIPTION
    Luna Player resolves libmpv-2.dll at runtime through NativeRuntimeLocator
    (src-tauri/src/player/runtime.rs). A release build additionally requires a
    native-runtime.json manifest next to the DLL whose SHA-256 matches the file
    on disk. This script produces both.

    The pinned release lives in resources/playback/libmpv.lock.json and is
    committed. Normal builds reuse that pin, so the download is reproducible
    and auditable. Schema-2 locks delegate to the atomic media-tools package.
    For legacy schema-1 locks, -Update resolves the newest upstream release.

.PARAMETER Update
    Legacy schema-1 only: resolve a newer upstream release. Shared schema-2
    packages must be rebuilt, tested and pinned together instead.

.PARAMETER Frozen
    Fail instead of resolving anything over the network beyond the pinned URL.
    Intended for CI, where an unpinned lockfile is a build error.

.PARAMETER Force
    Re-download and reinstall even when the installed DLL already matches.

.EXAMPLE
    npm run runtime:libmpv

.EXAMPLE
    npm run runtime:libmpv:update
#>
[CmdletBinding()]
param(
    [switch]$Update,
    [switch]$Frozen,
    [switch]$Force
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

# Invoke-WebRequest in Windows PowerShell 5.1 is an order of magnitude slower
# with the progress meter enabled on multi-megabyte downloads.
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$playbackDir = Join-Path $repositoryRoot "src-tauri\resources\playback"
$lockPath = Join-Path $playbackDir "libmpv.lock.json"
$libraryName = "libmpv-2.dll"
$dllPath = Join-Path $playbackDir $libraryName
$manifestPath = Join-Path $playbackDir "native-runtime.json"

function Write-Step { param([string]$Message) Write-Host "==> $Message" -ForegroundColor Cyan }
function Write-Info { param([string]$Message) Write-Host "    $Message" -ForegroundColor DarkGray }

function Get-FileSha256 {
    param([string]$Path)
    return (Get-FileHash -Path $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

# Windows PowerShell 5.1 writes a UTF-8 BOM for `Set-Content -Encoding utf8`,
# and serde_json rejects a leading BOM with "expected value at line 1 column 1".
# native-runtime.json is parsed by RuntimeManifest, so it must be BOM-free.
function Write-Utf8NoBom {
    param([string]$Path, [string]$Content)
    $encoding = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Content, $encoding)
}

# Mirrors validate_x64_pe in runtime.rs so a bad artifact is rejected here
# rather than at first playback.
function Assert-X64Pe {
    param([string]$Path)

    $stream = [System.IO.File]::OpenRead($Path)
    try {
        $header = New-Object byte[] 0x40
        if ($stream.Read($header, 0, 0x40) -ne 0x40) {
            throw "$Path is too small to be a PE image."
        }
        if ($header[0] -ne 0x4D -or $header[1] -ne 0x5A) {
            throw "$Path is not a PE DLL (missing MZ signature)."
        }

        $peOffset = [BitConverter]::ToUInt32($header, 0x3C)
        $null = $stream.Seek($peOffset, [System.IO.SeekOrigin]::Begin)
        $peHeader = New-Object byte[] 6
        if ($stream.Read($peHeader, 0, 6) -ne 6) {
            throw "$Path has a truncated PE header."
        }
        if ($peHeader[0] -ne 0x50 -or $peHeader[1] -ne 0x45 -or $peHeader[2] -ne 0 -or $peHeader[3] -ne 0) {
            throw "$Path has an invalid PE header."
        }

        $machine = [BitConverter]::ToUInt16($peHeader, 4)
        if ($machine -ne 0x8664) {
            throw ("$Path is not x64 (PE machine 0x{0:x4})." -f $machine)
        }
    }
    finally {
        $stream.Dispose()
    }
}

function Expand-SevenZip {
    param([string]$Archive, [string]$Destination)

    $sevenZip = $null
    $onPath = Get-Command 7z.exe -ErrorAction SilentlyContinue
    if ($null -ne $onPath) {
        $sevenZip = $onPath.Source
    }
    else {
        foreach ($candidate in @(
                "$env:ProgramFiles\7-Zip\7z.exe",
                "${env:ProgramFiles(x86)}\7-Zip\7z.exe"
            )) {
            if (Test-Path -LiteralPath $candidate) {
                $sevenZip = $candidate
                break
            }
        }
    }

    if ($null -ne $sevenZip) {
        Write-Info "extracting with $sevenZip"
        & $sevenZip x $Archive "-o$Destination" -y -bso0 -bsp0
        if ($LASTEXITCODE -eq 0) { return }
        Write-Info "7-Zip exited with $LASTEXITCODE; trying bsdtar"
    }

    # Windows 10 1803+ ships bsdtar as tar.exe, and libarchive can read 7z.
    $tar = Get-Command tar.exe -ErrorAction SilentlyContinue
    if ($null -ne $tar) {
        Write-Info "extracting with $($tar.Source)"
        & $tar.Source -xf $Archive -C $Destination
        if ($LASTEXITCODE -eq 0) { return }
    }

    throw @"
Unable to extract $Archive.
Install 7-Zip (https://www.7-zip.org/) or ensure a libarchive-backed tar.exe is
available, then re-run this script.
"@
}

function Resolve-LatestAsset {
    param([object]$Source)

    Write-Step "Resolving latest release from $($Source.repository)"
    $headers = @{
        "User-Agent" = "luna-player-runtime-provisioner"
        "Accept"     = "application/vnd.github+json"
    }
    $release = Invoke-RestMethod -Uri $Source.releasesApi -Headers $headers

    $asset = $release.assets |
        Where-Object { $_.name -match $Source.assetPattern } |
        Sort-Object -Property name -Descending |
        Select-Object -First 1

    if ($null -eq $asset) {
        throw "No asset in release '$($release.tag_name)' matched $($Source.assetPattern)."
    }

    Write-Info "release $($release.tag_name)"
    Write-Info "asset   $($asset.name)"
    return [pscustomobject]@{
        Release = $release.tag_name
        Name    = $asset.name
        Url     = $asset.browser_download_url
    }
}

# ---------------------------------------------------------------------------

if (-not (Test-Path -LiteralPath $lockPath)) {
    throw "Missing $lockPath. It is committed to the repository; restore it before provisioning."
}

$lock = Get-Content -LiteralPath $lockPath -Raw | ConvertFrom-Json
if ($lock.schemaVersion -eq 2) {
    if ($Update) { throw 'The shared runtime must be updated as one package using scripts/media-tools/record-shared-package.mjs.' }
    & (Join-Path $PSScriptRoot 'Get-MediaTools.ps1') -Force:$Force
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    $sharedLibrary = Join-Path $repositoryRoot 'src-tauri\resources\media-tools\libmpv-2.dll'
    if ((Get-FileSha256 $sharedLibrary) -ne $lock.pinned.librarySha256) {
        throw 'The libmpv pin and shared media-tools package disagree.'
    }
    # Preserve the superseded monolithic engine outside installer resources.
    foreach ($name in @('libmpv-2.dll', 'native-runtime.json')) {
        $old = Join-Path $playbackDir $name
        if (Test-Path -LiteralPath $old) {
            $backupDir = [IO.Path]::GetFullPath((Join-Path $repositoryRoot ('src-tauri\target\media-tools-provision\obsolete-playback\' + (Get-FileSha256 $old))))
            if (-not $backupDir.StartsWith($repositoryRoot.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Backup path escaped workspace.' }
            $null = New-Item -ItemType Directory -Path $backupDir -Force
            Move-Item -LiteralPath $old -Destination (Join-Path $backupDir $name) -Force
        }
    }
    Write-Step 'Shared libmpv runtime provisioned beside FFmpeg and FFprobe'
    exit 0
}
$hasPin = ($null -ne $lock.pinned)

if ($Update -and $Frozen) {
    throw "-Update and -Frozen are mutually exclusive."
}
if ($Frozen -and -not $hasPin) {
    throw "libmpv.lock.json has no pin and -Frozen was requested. Run 'npm run runtime:libmpv:update' and commit the result."
}

# Fast idempotent no-op: the pinned DLL is already installed and intact.
if ($hasPin -and -not $Update -and -not $Force -and (Test-Path -LiteralPath $dllPath)) {
    $installed = Get-FileSha256 -Path $dllPath
    if ($installed -eq $lock.pinned.librarySha256) {
        Write-Step "libmpv runtime already provisioned"
        Write-Info "$dllPath"
        Write-Info "sha256 $installed"
        if (-not (Test-Path -LiteralPath $manifestPath)) {
            Write-Info "native-runtime.json missing; regenerating"
        }
        else {
            exit 0
        }
    }
    else {
        Write-Info "installed DLL does not match the pin; reinstalling"
    }
}

if ($Update -or -not $hasPin) {
    $asset = Resolve-LatestAsset -Source $lock.source
    $downloadUrl = $asset.Url
    $assetName = $asset.Name
    $releaseTag = $asset.Release
    $expectedArchiveSha = $null
}
else {
    $downloadUrl = $lock.pinned.url
    $assetName = $lock.pinned.asset
    $releaseTag = $lock.pinned.release
    $expectedArchiveSha = $lock.pinned.archiveSha256
}

$workDir = Join-Path ([System.IO.Path]::GetTempPath()) ("luna-libmpv-" + [Guid]::NewGuid().ToString("N"))
$null = New-Item -ItemType Directory -Path $workDir -Force

try {
    $archivePath = Join-Path $workDir $assetName

    Write-Step "Downloading $assetName"
    Write-Info $downloadUrl
    Invoke-WebRequest -Uri $downloadUrl -OutFile $archivePath -UseBasicParsing

    $archiveSha = Get-FileSha256 -Path $archivePath
    if ($null -ne $expectedArchiveSha) {
        if ($archiveSha -ne $expectedArchiveSha) {
            throw @"
Archive SHA-256 mismatch for $assetName.
  expected $expectedArchiveSha
  actual   $archiveSha
The pinned artifact changed upstream. Do not bypass this; verify the release and
re-pin deliberately with -Update.
"@
        }
        Write-Info "archive sha256 verified"
    }
    else {
        Write-Info "archive sha256 $archiveSha (recording new pin)"
    }

    $extractDir = Join-Path $workDir "extract"
    $null = New-Item -ItemType Directory -Path $extractDir -Force
    Write-Step "Extracting"
    Expand-SevenZip -Archive $archivePath -Destination $extractDir

    $found = Get-ChildItem -Path $extractDir -Filter $libraryName -Recurse -File |
        Select-Object -First 1
    if ($null -eq $found) {
        throw "$libraryName was not present in $assetName."
    }

    Write-Step "Validating"
    Assert-X64Pe -Path $found.FullName
    $librarySha = Get-FileSha256 -Path $found.FullName
    Write-Info "x64 PE verified"
    Write-Info "library sha256 $librarySha"

    Write-Step "Installing"
    $null = New-Item -ItemType Directory -Path $playbackDir -Force
    Copy-Item -LiteralPath $found.FullName -Destination $dllPath -Force
    Write-Info $dllPath

    # native-runtime.json is the exact shape RuntimeManifest deserializes in
    # src-tauri/src/player/runtime.rs.
    $manifest = [ordered]@{
        library      = $libraryName
        architecture = "x86_64"
        sha256       = $librarySha
        approved     = $true
    }
    Write-Utf8NoBom -Path $manifestPath -Content ($manifest | ConvertTo-Json -Depth 5)
    Write-Info $manifestPath

    $licenseDir = Join-Path $playbackDir "licenses"
    $null = New-Item -ItemType Directory -Path $licenseDir -Force
    $notice = @"
libmpv ($libraryName)
=====================

Upstream build : $($lock.source.repository)
Release        : $releaseTag
Asset          : $assetName
Source URL     : $downloadUrl
Archive SHA256 : $archiveSha
Library SHA256 : $librarySha
Retrieved      : $((Get-Date).ToUniversalTime().ToString("o"))

License: GPL-2.0-or-later

This binary is a build of mpv (https://github.com/mpv-player/mpv) and links
GPL-licensed components including FFmpeg. Luna Player redistributes it under
the GPL.

Corresponding source:
  mpv            https://github.com/mpv-player/mpv
  build scripts  https://github.com/$($lock.source.repository)

Written by scripts/windows/Get-LibmpvRuntime.ps1. Do not edit by hand.
"@
    Write-Utf8NoBom -Path (Join-Path $licenseDir "libmpv.NOTICE.txt") -Content $notice

    if ($Update -or -not $hasPin) {
        Write-Step "Updating pin in libmpv.lock.json"
        $lock.pinned = [ordered]@{
            release       = $releaseTag
            asset         = $assetName
            url           = $downloadUrl
            archiveSha256 = $archiveSha
            librarySha256 = $librarySha
            retrievedAt   = (Get-Date).ToUniversalTime().ToString("o")
        }
        Write-Utf8NoBom -Path $lockPath -Content ($lock | ConvertTo-Json -Depth 10)
        Write-Info "commit libmpv.lock.json to make this build reproducible"
    }

    # Dev builds resolve resource_dir differently from packaged builds, so
    # mirror into any existing cargo target dir to keep `tauri dev` working.
    foreach ($profile in @("debug", "release")) {
        $targetDir = Join-Path $repositoryRoot "src-tauri\target\$profile"
        if (Test-Path -LiteralPath $targetDir) {
            $mirror = Join-Path $targetDir "resources\playback"
            $null = New-Item -ItemType Directory -Path $mirror -Force
            Copy-Item -LiteralPath $dllPath -Destination (Join-Path $mirror $libraryName) -Force
            Copy-Item -LiteralPath $manifestPath -Destination (Join-Path $mirror "native-runtime.json") -Force
            Write-Info "mirrored to $mirror"
        }
    }

    Write-Host ""
    Write-Host "libmpv runtime ready." -ForegroundColor Green
}
finally {
    Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue
}
