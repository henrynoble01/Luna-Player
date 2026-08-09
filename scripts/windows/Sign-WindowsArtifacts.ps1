[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [Parameter(Mandatory = $true)]
    [string] $ArtifactDirectory,

    [Parameter(Mandatory = $true)]
    [string] $CertificateThumbprint,

    [Parameter(Mandatory = $true)]
    [string] $TimestampUrl,

    [string] $SignToolPath
)

$ErrorActionPreference = "Stop"

function Resolve-SignTool {
    param([string] $RequestedPath)

    if (-not [string]::IsNullOrWhiteSpace($RequestedPath)) {
        return (Resolve-Path -LiteralPath $RequestedPath -ErrorAction Stop).Path
    }

    $command = Get-Command signtool.exe -ErrorAction SilentlyContinue
    if ($command) {
        return $command.Source
    }

    $candidate = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin" `
        -Filter signtool.exe -Recurse -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match "\\x64\\signtool\.exe$" } |
        Sort-Object FullName -Descending |
        Select-Object -First 1
    if ($candidate) {
        return $candidate.FullName
    }

    throw "signtool.exe was not found. Install the Windows SDK or pass -SignToolPath."
}

if ($CertificateThumbprint -notmatch "^[0-9A-Fa-f]{40}$") {
    throw "-CertificateThumbprint must be a 40-character SHA-1 certificate thumbprint."
}
if ($TimestampUrl -notmatch "^https://") {
    throw "-TimestampUrl must use HTTPS and an RFC 3161-compatible timestamp service."
}

$root = (Resolve-Path -LiteralPath $ArtifactDirectory -ErrorAction Stop).Path
$signTool = Resolve-SignTool $SignToolPath
    $artifacts = Get-ChildItem -LiteralPath $root -File -Recurse |
    Where-Object { $_.Extension -in @(".exe", ".msi") }
if (-not $artifacts) {
    throw "No .exe or .msi artifacts were found in $root."
}

if ($WhatIfPreference) {
    $artifacts | ForEach-Object {
        Write-Host "Would sign $($_.FullName) with SHA-256 and timestamp $TimestampUrl"
    }
    exit 0
}

foreach ($artifact in $artifacts) {
    $arguments = @(
        "sign",
        "/fd", "SHA256",
        "/sha1", $CertificateThumbprint,
        "/tr", $TimestampUrl,
        "/td", "SHA256",
        "/v",
        $artifact.FullName
    )
    if ($PSCmdlet.ShouldProcess($artifact.FullName, "Sign with SHA-256 and RFC 3161 timestamp")) {
        & $signTool @arguments
        if ($LASTEXITCODE -ne 0) {
            throw "signtool failed for $($artifact.Name) with exit code $LASTEXITCODE."
        }
    }
}

& (Join-Path $PSScriptRoot "Test-WindowsSignature.ps1") `
    -Path ($artifacts | ForEach-Object FullName)
if ($LASTEXITCODE -ne 0) {
    throw "One or more artifacts did not pass Authenticode verification."
}
