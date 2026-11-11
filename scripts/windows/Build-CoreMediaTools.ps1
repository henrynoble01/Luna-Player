<#
.SYNOPSIS
    Rebuild the core FFmpeg tools from the pinned source and compiler image.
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
$buildLock = Get-Content -LiteralPath (Join-Path $recipeDirectory 'core-build.lock.json') -Raw | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace($OutputDirectory)) {
    $OutputDirectory = Join-Path $repositoryRoot 'src-tauri\target\core-package\build'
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
    if ($dependency.file -notmatch '^[a-z0-9-]+\.tar\.gz$') { throw 'Invalid source archive name.' }
    $dependencyArchive = Join-Path $OutputDirectory $dependency.file
    if (-not (Test-Path -LiteralPath $dependencyArchive) -or
        (Get-FileHash -LiteralPath $dependencyArchive).Hash.ToLowerInvariant() -ne $dependency.sha256) {
        Invoke-WebRequest -Uri $dependency.url -OutFile $dependencyArchive -UseBasicParsing
    }
    if ((Get-FileHash -LiteralPath $dependencyArchive).Hash.ToLowerInvariant() -ne $dependency.sha256) {
        throw "Source checksum mismatch: $($dependency.name)."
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
& docker run --rm --mount "type=bind,source=$OutputDirectory,target=/out" `
    --mount "type=bind,source=$recipeDirectory,target=/recipe,readonly" `
    $buildLock.image bash /recipe/build-core.sh
if ($LASTEXITCODE -ne 0) { throw "Core FFmpeg build failed; see $OutputDirectory\build.log." }
Write-Host "Core tools built under $OutputDirectory\prefix\bin."
