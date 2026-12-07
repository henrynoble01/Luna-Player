[CmdletBinding()]
param([string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$target = if ($OutputDirectory) { [IO.Path]::GetFullPath($OutputDirectory) } else { Join-Path $repo 'src-tauri/target/shared-runtime/final' }
if ((Test-Path -LiteralPath $target) -and (Get-ChildItem -LiteralPath $target)) { throw 'Use a fresh verification directory.' }
$sevenZip = 'C:/Program Files/7-Zip/7z.exe'
$config = Get-Content -LiteralPath (Join-Path $repo 'src-tauri/tauri.conf.json') -Raw | ConvertFrom-Json
$name = $config.productName
$version = $config.version
$language = $config.bundle.windows.wix.language
$nsis = Join-Path $repo "src-tauri/target/release/bundle/nsis/${name}_${version}_x64-setup.exe"
$msi = Join-Path $repo "src-tauri/target/release/bundle/msi/${name}_${version}_x64_${language}.msi"
$null = New-Item -ItemType Directory -Path $target -Force
& $sevenZip x $nsis "-o$target/nsis" -y -bso0 -bsp0
if ($LASTEXITCODE -ne 0) { throw 'NSIS extraction failed' }
& $sevenZip x $msi "-o$target/msi-raw" -y -bso0 -bsp0
if ($LASTEXITCODE -ne 0) { throw 'MSI extraction failed' }
[xml]$wix = Get-Content (Join-Path $repo 'src-tauri/target/release/wix/x64/main.wxs') -Raw
$msiRoot = Join-Path $target 'msi'
foreach ($file in $wix.SelectNodes('//*[local-name()="File"]')) {
    $parts = [System.Collections.Generic.List[string]]::new()
    $parts.Add([IO.Path]::GetFileName($file.Source))
    $cursor = $file.ParentNode
    while ($cursor -and $cursor.Id -ne 'INSTALLDIR') {
        if ($cursor.LocalName -eq 'Directory' -and $cursor.Name) { $parts.Add($cursor.Name) }
        $cursor = $cursor.ParentNode
    }
    if (-not $cursor) { throw "File outside INSTALLDIR: $($file.Id)" }
    $parts.Reverse()
    $destination = Join-Path $msiRoot ($parts -join '/')
    $null = New-Item -ItemType Directory -Path (Split-Path $destination) -Force
    Copy-Item -LiteralPath (Join-Path "$target/msi-raw" $file.Id) -Destination $destination
}
function Get-NormalizedAppHash([string]$Path) {
    $encoding = [Text.Encoding]::GetEncoding(28591)
    $content = $encoding.GetString([IO.File]::ReadAllBytes($Path))
    # Tauri patches only this installer-type marker while bundling.
    $content = $content -replace '__TAURI_BUNDLE_TYPE_VAR_(MSI|NSS|UNK)', '__TAURI_BUNDLE_TYPE_VAR_UNK'
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($encoding.GetBytes($content))).Replace('-', '') }
    finally { $sha.Dispose() }
}
$sourceResources = Join-Path $repo 'src-tauri/resources'
$lock = Get-Content (Join-Path $sourceResources 'media-tools/ffmpeg.lock.json') -Raw | ConvertFrom-Json
$expectedApp = Get-NormalizedAppHash (Join-Path $repo 'src-tauri/target/release/luna-player.exe')
$checks = @()
foreach ($kind in @('nsis','msi')) {
    $root = Join-Path $target $kind
    $resourceRoot = Join-Path $root 'resources'
    foreach ($file in Get-ChildItem -LiteralPath $sourceResources -Recurse -File) {
        $relative = $file.FullName.Substring($sourceResources.Length + 1)
        $packaged = Join-Path $resourceRoot $relative
        if ((Get-FileHash -LiteralPath $packaged).Hash -ne (Get-FileHash -LiteralPath $file.FullName).Hash) {
            throw "$kind resource mismatch: $relative"
        }
    }
    $payloadFiles = @(Get-ChildItem -LiteralPath $root -Recurse -File)
    foreach ($file in $lock.files | Where-Object { $_.path -match '\.(dll|exe)$' }) {
        $matches = @($payloadFiles | Where-Object Name -eq $file.path)
        if ($matches.Count -ne 1 -or (Get-FileHash -LiteralPath $matches[0].FullName).Hash -ne $file.sha256) {
            throw "$kind has missing, duplicated or changed runtime: $($file.path)"
        }
    }
    if (Test-Path (Join-Path $resourceRoot 'playback/libmpv-2.dll')) { throw 'Old standalone engine shipped' }
    if ($payloadFiles | Where-Object { $_.Name -match '^avdevice-|^validate_media_tools' }) { throw 'Development/capture binary shipped' }
    if ((Get-NormalizedAppHash (Join-Path $root 'luna-player.exe')) -ne $expectedApp) { throw "$kind application mismatch" }
    & (Join-Path $repo 'src-tauri/target/release/examples/validate_media_tools.exe') --resource-dir $root
    if ($LASTEXITCODE -ne 0) { throw "$kind runtime validation failed" }
    $files = @(Get-ChildItem -LiteralPath $resourceRoot -Recurse -File) + @(Get-Item -LiteralPath (Join-Path $root 'luna-player.exe'))
    $checks += @{ installer = $kind; installedBytes = ($files | Measure-Object Length -Sum).Sum; files = $files.Count;
                  resourceHashes = 'PASS'; cleanPath = 'PASS'; uniqueSharedRuntime = 'PASS'; applicationHash = 'PASS' }
}
$installers = foreach ($file in @($nsis, $msi)) {
    $item = Get-Item -LiteralPath $file
    @{ path = $file; bytes = $item.Length; sha256 = (Get-FileHash -LiteralPath $file).Hash;
       signature = [string](Get-AuthenticodeSignature -LiteralPath $file).Status }
}
$result = @{ installers = $installers; payloads = $checks } | ConvertTo-Json -Depth 8
[IO.File]::WriteAllText((Join-Path $target 'verification.json'), $result, [Text.UTF8Encoding]::new($false))
$result
