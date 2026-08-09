[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string[]] $Path,

    [string] $ExpectedSubject
)

$ErrorActionPreference = "Stop"

$results = foreach ($candidate in $Path) {
    $resolved = (Resolve-Path -LiteralPath $candidate -ErrorAction Stop).Path
    $signature = Get-AuthenticodeSignature -FilePath $resolved
    $subject = if ($signature.SignerCertificate) {
        $signature.SignerCertificate.Subject
    } else {
        $null
    }
    $subjectMatches = [string]::IsNullOrWhiteSpace($ExpectedSubject) -or
        ($subject -like "*$ExpectedSubject*")
    $timestamped = $null -ne $signature.TimeStamperCertificate

    [pscustomobject]@{
        Path = $resolved
        Status = [string]$signature.Status
        SignerSubject = $subject
        SubjectMatches = $subjectMatches
        Timestamped = $timestamped
        TimestampSubject = if ($signature.TimeStamperCertificate) {
            $signature.TimeStamperCertificate.Subject
        } else {
            $null
        }
        Thumbprint = if ($signature.SignerCertificate) {
            $signature.SignerCertificate.Thumbprint
        } else {
            $null
        }
    }
}

$results | ConvertTo-Json -Depth 4

if ($results.Count -eq 0 -or @($results | Where-Object {
        $_.Status -ne "Valid" -or -not $_.SubjectMatches -or -not $_.Timestamped
    }).Count -gt 0) {
    exit 1
}
