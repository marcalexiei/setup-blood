# Unpacks Blood's Windows archive and restores the file times Blood trusts its std-store by.
param([string] $Archive, [string] $Destination)
$ErrorActionPreference = 'Stop'

# Refuses an entry outside $Destination and creates no links.
[IO.Compression.ZipFile]::ExtractToDirectory($Archive, $Destination)

$times = Join-Path $Destination '.blood-proof-mtimes'
if (Test-Path -LiteralPath $times) {
  $zip = [IO.Compression.ZipFile]::OpenRead($Archive)
  try {
    $proofs = @($zip.Entries.FullName -match '^share/blood/std-store/k2-std/[0-9a-f]+/proofs/.*[^/]$')
  } finally {
    $zip.Dispose()
  }
  # One 64-bit UTC tick count per proof, in archive order.
  $ticks = [IO.File]::ReadAllBytes($times)
  if ($ticks.Length -ne 8 * $proofs.Count) { throw "$times does not list one time per proof." }
  for ($i = 0; $i -lt $proofs.Count; $i++) {
    $time = [DateTime]::new([BitConverter]::ToInt64($ticks, 8 * $i), [DateTimeKind]::Utc)
    [IO.File]::SetLastWriteTimeUtc((Join-Path $Destination $proofs[$i]), $time)
  }
}
