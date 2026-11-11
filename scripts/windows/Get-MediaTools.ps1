<#
.SYNOPSIS
    Provision the pinned Windows x64 FFmpeg and FFprobe package.

.DESCRIPTION
    Verifies the archive and every installed file against ffmpeg.lock.json.
    Installs the two tools, their shared runtime DLLs and upstream notices.
    Downloads and extracted archives are cached under src-tauri/target.
    Updating the version requires deliberately updating the lock and manifest.
#>
[CmdletBinding()]
param([switch]$Force, [string]$ArchivePath)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$toolsDirectory = Join-Path $repositoryRoot "src-tauri\resources\media-tools"
$lock = Get-Content -LiteralPath (Join-Path $toolsDirectory "ffmpeg.lock.json") -Raw | ConvertFrom-Json
$cacheDirectory = Join-Path $repositoryRoot "src-tauri\target\media-tools-provision"

function Get-Sha256([string]$Path) {
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-ContainedPath([string]$Root, [string]$Relative) {
    $prefix = [System.IO.Path]::GetFullPath($Root).TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
    $path = [System.IO.Path]::GetFullPath((Join-Path $Root $Relative))
    if (-not $path.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Package path escapes its destination: $Relative"
    }
    $path
}

function Assert-X64Pe([string]$Path) {
    $stream = [System.IO.File]::OpenRead($Path)
    $reader = New-Object System.IO.BinaryReader($stream)
    try {
        if ($reader.ReadUInt16() -ne 0x5A4D) { throw "Not a Windows executable: $Path" }
        $stream.Position = 0x3C
        $peOffset = $reader.ReadUInt32()
        $stream.Position = $peOffset
        if ($reader.ReadUInt32() -ne 0x00004550 -or $reader.ReadUInt16() -ne 0x8664) {
            throw "Not a Windows x64 PE executable: $Path"
        }
    }
    finally { $reader.Dispose() }
}

if ($lock.schemaVersion -notin @(1, 2, 3) -or $lock.architecture -ne "x86_64" -or
    $lock.archiveSha256 -notmatch '^[a-f0-9]{64}$') {
    throw "Invalid FFmpeg package lock."
}
if ($lock.schemaVersion -eq 1 -and $lock.url -notmatch '^https://') { throw 'Invalid package URL.' }

function Save-UnlistedBinaries {
    # Preserve obsolete DLLs outside bundled resources rather than distributing
    # stale libraries after changing from the full package to the core package.
    $listed = @($lock.files | ForEach-Object { $_.path })
    foreach ($file in (Get-ChildItem -LiteralPath $toolsDirectory -File)) {
        if ($file.Extension -notin @('.exe', '.dll') -or $file.Name -in $listed) { continue }
        $sourcePath = Get-ContainedPath $toolsDirectory $file.Name
        $backup = Get-ContainedPath $cacheDirectory ("obsolete/" + (Get-Sha256 $sourcePath) + "/" + $file.Name)
        $null = New-Item -ItemType Directory -Path (Split-Path -Parent $backup) -Force
        Move-Item -LiteralPath $sourcePath -Destination $backup -Force
    }
}

foreach ($required in @("ffmpeg.exe", "ffprobe.exe")) {
    if (@($lock.files | Where-Object { $_.path -eq $required }).Count -ne 1) {
        throw "The lock must contain exactly one $required."
    }
}

$ready = -not $Force
foreach ($file in $lock.files) {
    if ($file.sha256 -notmatch '^[a-f0-9]{64}$') { throw "Invalid checksum for $($file.path)." }
    $destination = Get-ContainedPath $toolsDirectory $file.path
    if (-not (Test-Path -LiteralPath $destination -PathType Leaf) -or
        (Get-Sha256 $destination) -ne $file.sha256) { $ready = $false }
}
if ($ready) {
    Save-UnlistedBinaries
    Write-Host "FFmpeg and FFprobe $($lock.version) already provisioned; all checksums verified."
    exit 0
}

$null = New-Item -ItemType Directory -Path $cacheDirectory -Force
$packageArchive = if ($ArchivePath) { (Resolve-Path -LiteralPath $ArchivePath).Path } else { Get-ContainedPath $cacheDirectory $lock.asset }
$buildFromSource = $lock.schemaVersion -ge 2 -and -not $ArchivePath -and
    (-not (Test-Path -LiteralPath $packageArchive) -or (Get-Sha256 $packageArchive) -ne $lock.archiveSha256)
if ($buildFromSource) {
    $shared = $lock.schemaVersion -eq 3
    $recipeName = if ($shared) { 'build-shared-ffmpeg.sh' } else { 'build-core.sh' }
    $lockName = if ($shared) { 'shared-build.lock.json' } else { 'core-build.lock.json' }
    $recipe = Join-Path $repositoryRoot ("scripts\media-tools\" + $recipeName)
    $buildLock = Join-Path $repositoryRoot ("scripts\media-tools\" + $lockName)
    if ((Get-Sha256 $recipe) -ne $lock.buildRecipeSha256 -or
        (Get-Sha256 $buildLock) -ne $lock.buildLockSha256) {
        throw 'Core build recipe does not match the approved package lock.'
    }
    if ($shared -and (Get-Sha256 (Join-Path $repositoryRoot 'scripts\media-tools\build-shared-mpv.sh')) -ne $lock.mpvBuildRecipeSha256) {
        throw 'Shared libmpv build recipe does not match the approved package lock.'
    }
    if ($shared -and $lock.PSObject.Properties['supportBuildRecipeSha256'] -and
        (Get-Sha256 (Join-Path $repositoryRoot 'scripts\media-tools\build-shared-support.sh')) -ne $lock.supportBuildRecipeSha256) {
        throw 'Shared support build recipe does not match the approved package lock.'
    }
    $builder = if ($shared) { 'Build-SharedMediaRuntime.ps1' } else { 'Build-CoreMediaTools.ps1' }
    & (Join-Path $PSScriptRoot $builder)
    if ($LASTEXITCODE -ne 0) { throw 'Core FFmpeg source build failed.' }
    $buildFolder = if ($shared) { 'shared-runtime' } else { 'core-package' }
    $packageDirectory = Join-Path $repositoryRoot ("src-tauri\target\$buildFolder\build\prefix")
} else {
    if (-not $ArchivePath -and $lock.schemaVersion -eq 1 -and
        (-not (Test-Path -LiteralPath $packageArchive) -or (Get-Sha256 $packageArchive) -ne $lock.archiveSha256)) {
        Write-Host "Downloading pinned FFmpeg package $($lock.asset)"
        Invoke-WebRequest -Uri $lock.url -OutFile $packageArchive -UseBasicParsing
    }
    if ((Get-Sha256 $packageArchive) -ne $lock.archiveSha256) {
        throw "FFmpeg archive checksum mismatch. Refusing to install unverified files."
    }

    $extractDirectory = Get-ContainedPath $cacheDirectory ("extract-" + $lock.archiveSha256.Substring(0, 12))
    $null = New-Item -ItemType Directory -Path $extractDirectory -Force
    $sevenZip = Get-Command 7z.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
    if (-not $sevenZip) {
        foreach ($candidate in @("$env:ProgramFiles\7-Zip\7z.exe", "${env:ProgramFiles(x86)}\7-Zip\7z.exe")) {
            if (Test-Path -LiteralPath $candidate) { $sevenZip = $candidate; break }
        }
    }
    if ($sevenZip) {
        & $sevenZip x $packageArchive "-o$extractDirectory" -y -bso0 -bsp0
    } else {
        & tar.exe -xf $packageArchive -C $extractDirectory
    }
    if ($LASTEXITCODE -ne 0) { throw "FFmpeg extraction failed. Install 7-Zip and retry." }

    $packageDirectory = Get-ContainedPath $extractDirectory $lock.directory
}
# Verify the complete payload before replacing any installed files.
foreach ($file in $lock.files) {
    $source = Get-ContainedPath $packageDirectory $file.archivePath
    if ((Get-Sha256 $source) -ne $file.sha256) { throw "Checksum mismatch for $($file.path)." }
    if ([System.IO.Path]::GetExtension($file.path) -in @(".exe", ".dll")) { Assert-X64Pe $source }
}
foreach ($file in $lock.files) {
    $source = Get-ContainedPath $packageDirectory $file.archivePath
    $destination = Get-ContainedPath $toolsDirectory $file.path
    $null = New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force
    Copy-Item -LiteralPath $source -Destination $destination -Force
}
Save-UnlistedBinaries
Write-Host "Pinned FFmpeg and FFprobe $($lock.version) installed and verified."
