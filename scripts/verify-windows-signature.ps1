#requires -Version 5.1
param(
  [Parameter(Mandatory = $true)][string]$Path,
  [Parameter(Mandatory = $true)][string]$ExpectedPublisher
)

$ErrorActionPreference = 'Stop'
$signature = Get-AuthenticodeSignature -LiteralPath $Path
if ($signature.Status -ne 'Valid' -or $signature.SignatureType -ne 'Authenticode' -or !$signature.SignerCertificate) {
  throw "A valid embedded Authenticode signature is required. Windows status: $($signature.Status)."
}
if (!$signature.TimeStamperCertificate) {
  throw 'A trusted timestamp is required for the release executable.'
}
$publisher = $signature.SignerCertificate.GetNameInfo(
  [System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName,
  $false
)
if ($publisher -cne $ExpectedPublisher) {
  throw "Unexpected Windows publisher '$publisher'. Expected '$ExpectedPublisher'."
}

(Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant()
