<#
.SYNOPSIS
Preview or remove Luna distribution build intermediates while retaining releases.
.DESCRIPTION
Uses a fixed allowlist under src-tauri/target. Keeps source, resources, installers,
the approved native-runtime ZIP, and an audit copy of small build reports/scripts.
Use -Execute to delete. Add -IncludeCargoCache only after all builds have finished.
Docker cleanup is documented separately in scripts/media-tools/CLEANUP.md.
#>
[CmdletBinding()]
param([switch]$Execute, [switch]$IncludeCargoCache)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$targetRoot = Join-Path $repo 'src-tauri/target'
$lock = Get-Content -LiteralPath (Join-Path $repo 'src-tauri/resources/media-tools/ffmpeg.lock.json') -Raw | ConvertFrom-Json
$archive = Join-Path $targetRoot ('media-tools-provision/' + $lock.asset)

function Get-Hash([string]$Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }
function Assert-Target([string]$Path) {
    $full = [IO.Path]::GetFullPath($Path)
    $prefix = [IO.Path]::GetFullPath($targetRoot).TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar
    if (-not $full.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw "Outside target directory: $full" }
    $resolved = (Resolve-Path -LiteralPath $full).Path
    if (-not $resolved.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw "Resolved path escapes target: $resolved" }
    $ancestor = $full
    while ($ancestor.StartsWith($repo, [StringComparison]::OrdinalIgnoreCase)) {
        if ((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Reparse-point ancestor: $ancestor" }
        if ($ancestor -eq $repo) { break }
        $ancestor = Split-Path -Parent $ancestor
    }
    $items = @(Get-Item -LiteralPath $full -Force)
    if ($items[0].PSIsContainer) { $items += @(Get-ChildItem -LiteralPath $full -Recurse -Force) }
    if ($items | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }) { throw "Reparse point in cleanup target: $full" }
    return $full
}

# A failed process query must stop deletion rather than assume the machine is idle.
if ($Execute) {
    $processes = @(Get-CimInstance Win32_Process -Filter "Name='cargo.exe' OR Name='rustc.exe' OR Name='makensis.exe' OR Name='light.exe' OR Name='candle.exe' OR Name='luna-player.exe' OR Name='node.exe'" | Where-Object {
        $_.Name -ne 'node.exe' -or $_.CommandLine -match 'tauri[\\/].*cli|tauri\.js|tauri (build|bundle)'
    })
    if ($processes.Count) {
        throw ('Build/application processes still active: ' + (($processes | ForEach-Object { "$($_.Name) ($($_.ProcessId))" }) -join ', '))
    }
    if (-not (Test-Path -LiteralPath $archive) -or (Get-Hash $archive) -ne $lock.archiveSha256) {
        throw 'Keep a checksum-verified copy of the approved native-runtime ZIP before cleanup.'
    }
    foreach ($file in $lock.files) {
        $installed = Join-Path $repo ('src-tauri/resources/media-tools/' + $file.path)
        if ((Get-Hash $installed) -ne $file.sha256) { throw "Packaged runtime verification failed: $($file.path)" }
    }
}

$relative = @('core-package','shared-runtime','shared-lto','compression-audit')
$provision = Join-Path $targetRoot 'media-tools-provision'
if (Test-Path -LiteralPath $provision) {
    $relative += @(Get-ChildItem -LiteralPath $provision -Force | Where-Object Name -ne $lock.asset | ForEach-Object { 'media-tools-provision/' + $_.Name })
}
if ($IncludeCargoCache) {
    $relative += @('debug','release/deps','release/build','release/.fingerprint','release/incremental','release/nsis','release/wix','.tauri','tmp','.rustc_info.json')
}
$plan = @(foreach ($name in $relative) {
    $path = Join-Path $targetRoot $name
    if (-not (Test-Path -LiteralPath $path)) { continue }
    $path = Assert-Target $path
    $item = Get-Item -LiteralPath $path -Force
    $files = @(if ($item.PSIsContainer) { Get-ChildItem -LiteralPath $path -Recurse -File -Force } else { $item })
    [long]$sum = 0
    foreach ($file in $files) { $sum += $file.Length }
    [pscustomobject]@{ Path=$path; Files=$files.Count; Bytes=[long]$sum }
})
if (-not $Execute) {
    $plan | Select-Object Path,Files,@{n='GB';e={[math]::Round($_.Bytes/1e9,3)}} | Format-Table -AutoSize
    Write-Output 'Preview only. Run with -Execute after reviewing the paths.'
    return
}

$auditRoot = Join-Path $repo ('artifacts/distribution-cleanup/' + [DateTime]::UtcNow.ToString('yyyy-MM-ddTHHmmssZ'))
$null = New-Item -ItemType Directory -Path $auditRoot -Force
$report = [ordered]@{ StartedAtUtc=[DateTime]::UtcNow.ToString('o'); Targets=$plan; Removed=@(); Evidence=@();
    ApprovedArchive=@{Path=$archive;Sha256=$lock.archiveSha256}; PreservedInstallers=@(); SourceAndResources='Preserved'; Status='In progress' }
if (Test-Path -LiteralPath (Join-Path $targetRoot 'release/bundle')) {
    foreach ($file in Get-ChildItem -LiteralPath (Join-Path $targetRoot 'release/bundle') -Recurse -File) {
        $report.PreservedInstallers += @{Path=$file.FullName;Bytes=$file.Length;Sha256=(Get-Hash $file.FullName)}
    }
}
function Save-Report { $report | ConvertTo-Json -Depth 9 | Set-Content -LiteralPath (Join-Path $auditRoot 'cleanup.json') -Encoding utf8 }
Save-Report
foreach ($entry in $plan) {
    $item = Get-Item -LiteralPath $entry.Path -Force
    $files = @(if ($item.PSIsContainer) { Get-ChildItem -LiteralPath $entry.Path -Recurse -File -Force } else { $item })
    # Preserve experiment evidence and one-off reproduction helpers, not Cargo internals.
    if ($entry.Path -match '[\\/](core-package|shared-runtime|shared-lto|compression-audit)([\\/]|$)') {
        foreach ($file in $files | Where-Object { $_.Length -le 2MB -and $_.Extension -in @('.json','.log','.png','.py','.mjs','.ps1','.sh','.txt','.md','.def','.toml','.nsi') }) {
            $relativePath = $file.FullName.Substring($targetRoot.Length + 1)
            $saved = Join-Path $auditRoot ('evidence/' + $relativePath)
            $null = New-Item -ItemType Directory -Path (Split-Path -Parent $saved) -Force
            Copy-Item -LiteralPath $file.FullName -Destination $saved
            $hash = Get-Hash $file.FullName
            if ((Get-Hash $saved) -ne $hash) { throw "Evidence copy failed: $relativePath" }
            $report.Evidence += @{Original=$file.FullName;Saved=$saved;Sha256=$hash}
        }
    }
    Save-Report
    $checked = Assert-Target $entry.Path
    Remove-Item -LiteralPath $checked -Recurse -Force
    if (Test-Path -LiteralPath $checked) { throw "Cleanup target remains: $checked" }
    $report.Removed += $entry
    Save-Report
}
foreach ($file in $report.PreservedInstallers) {
    if ((Get-Hash $file.Path) -ne $file.Sha256) { throw "Installer changed during cleanup: $($file.Path)" }
}
if ((Get-Hash $archive) -ne $lock.archiveSha256) { throw 'Approved archive changed during cleanup.' }
foreach ($file in $lock.files) {
    if ((Get-Hash (Join-Path $repo ('src-tauri/resources/media-tools/' + $file.path))) -ne $file.sha256) { throw "Runtime changed during cleanup: $($file.path)" }
}
$report.Status = 'Complete'
$report.CompletedAtUtc = [DateTime]::UtcNow.ToString('o')
[long]$removedBytes = 0
foreach ($entry in $report.Removed) { $removedBytes += $entry.Bytes }
$report.RemovedBytes = $removedBytes
Save-Report
Write-Output "Removed $([math]::Round($report.RemovedBytes/1e9,3)) GB of generated files. Report: $auditRoot/cleanup.json"
