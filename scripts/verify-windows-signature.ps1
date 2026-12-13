param([Parameter(Mandatory=$true)][string]$Installer, [Parameter(Mandatory=$true)][string]$Executable)
$ErrorActionPreference = 'Stop'
$expectedSigner = $env:WIN_SIGNER_THUMBPRINT
if ($expectedSigner -notmatch '^[a-fA-F0-9]{40}$') { throw 'Expected Windows signer is not configured.' }
foreach ($candidate in @($Installer, $Executable)) {
  $resolvedCandidate = (Resolve-Path -LiteralPath $candidate).Path
  $signature = Get-AuthenticodeSignature -LiteralPath $resolvedCandidate
  if ($signature.Status -ne 'Valid' -or $null -eq $signature.SignerCertificate -or $signature.SignerCertificate.Thumbprint -ne $expectedSigner -or $null -eq $signature.TimeStamperCertificate) {
    throw 'Release asset must have a valid, timestamped signature from the expected signer.'
  }
}
