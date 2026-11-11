<#
.SYNOPSIS
    Rebuild FFmpeg, FFprobe and libmpv as one pinned shared Windows runtime.
.DESCRIPTION
    Docker is a development/build dependency only. Installed players use the
    compiled Windows binaries and never require Docker or network downloads.
    The source, builder digest and checked-in build recipe define the package.
#>
[CmdletBinding()]
param([string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$recipeDirectory = Join-Path $repositoryRoot 'scripts\media-tools'
$buildLock = Get-Content -LiteralPath (Join-Path $recipeDirectory 'shared-build.lock.json') -Raw | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace($OutputDirectory)) {
    $OutputDirectory = Join-Path $repositoryRoot 'src-tauri\target\shared-runtime\build'
}
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
$null = New-Item -ItemType Directory -Path $OutputDirectory -Force
$source = Join-Path $OutputDirectory 'ffmpeg-source.tar.gz'
if (-not (Test-Path -LiteralPath $source) -or
    (Get-FileHash -LiteralPath $source).Hash.ToLowerInvariant() -ne $buildLock.sourceSha256) {
    Invoke-WebRequest -Uri $buildLock.sourceUrl -OutFile $source -UseBasicParsing
}
if ((Get-FileHash -LiteralPath $source).Hash.ToLowerInvariant() -ne $buildLock.sourceSha256) {
    throw 'FFmpeg source checksum mismatch.'
}
foreach ($dependency in $buildLock.additionalSources) {
    if ($dependency.file -notmatch '^[a-z0-9-]+\.tar\.(gz|xz)$') { throw 'Invalid source archive name.' }
    $dependencyArchive = Join-Path $OutputDirectory $dependency.file
    if (-not (Test-Path -LiteralPath $dependencyArchive) -or
        (Get-FileHash -LiteralPath $dependencyArchive).Hash.ToLowerInvariant() -ne $dependency.sha256) {
        Invoke-WebRequest -Uri $dependency.url -OutFile $dependencyArchive -UseBasicParsing
    }
    if ((Get-FileHash -LiteralPath $dependencyArchive).Hash.ToLowerInvariant() -ne $dependency.sha256) {
        throw "Source checksum mismatch: $($dependency.name)."
    }
}
foreach ($file in $buildLock.additionalFiles) {
    $destination = [IO.Path]::GetFullPath((Join-Path $OutputDirectory $file.file))
    if (-not $destination.StartsWith($OutputDirectory.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Pinned input path escapes the build directory.'
    }
    $null = New-Item -ItemType Directory -Path (Split-Path $destination) -Force
    if (-not (Test-Path -LiteralPath $destination) -or
        (Get-FileHash -LiteralPath $destination).Hash.ToLowerInvariant() -ne $file.sha256) {
        Invoke-WebRequest -Uri $file.url -OutFile $destination -UseBasicParsing -TimeoutSec 120
    }
    if ((Get-FileHash -LiteralPath $destination).Hash.ToLowerInvariant() -ne $file.sha256) {
        throw "Pinned input checksum mismatch: $($file.file)."
    }
}
& docker info --format '{{.ServerVersion}}'
if ($LASTEXITCODE -ne 0) { throw 'Start Docker to rebuild the core tools, or provision an already-built package with -ArchivePath.' }
$previousPreference = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
    & docker image inspect $buildLock.image --format '{{.Id}}' 2>$null
    $imageMissing = $LASTEXITCODE -ne 0
} finally { $ErrorActionPreference = $previousPreference }
if ($imageMissing) {
    & docker pull $buildLock.image
    if ($LASTEXITCODE -ne 0) { throw 'Unable to download pinned FFmpeg builder.' }
}
$completionFile = Join-Path $OutputDirectory 'ffmpeg-complete'
if (Test-Path -LiteralPath $completionFile) { Remove-Item -LiteralPath $completionFile }
& docker run --rm --mount "type=bind,source=$OutputDirectory,target=/out" `
    --mount "type=bind,source=$recipeDirectory,target=/recipe,readonly" `
    $buildLock.image bash /recipe/build-shared-ffmpeg.sh
if ($LASTEXITCODE -ne 0) { throw "Shared FFmpeg build failed; see $OutputDirectory\ffmpeg-build.log." }
New-Item -ItemType File -Path (Join-Path $OutputDirectory 'ffmpeg-complete') -Force > $null
& docker run --rm --mount "type=bind,source=$OutputDirectory,target=/out" --mount "type=bind,source=$recipeDirectory,target=/recipe,readonly" $buildLock.image bash /recipe/build-shared-mpv.sh
if ($LASTEXITCODE -ne 0) { throw "Shared libmpv build failed; see $OutputDirectory\mpv-build.log." }
Write-Host "Shared playback runtime built under $OutputDirectory\prefix\bin."
