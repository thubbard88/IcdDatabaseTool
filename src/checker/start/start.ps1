# Starts icd-checker only when its file is the one with this SHA-256:  start.ps1 <sha256> --host <host> --database <name> ...
# The sum is the one that the release policy of the project names. Take it from there, and not from the file.
$ErrorActionPreference = 'Stop'
$file = Join-Path $PSScriptRoot 'icd-checker.js'
$want = [string]$args[0]
if ($want -notmatch '^[0-9a-fA-F]{64}$') {
  [Console]::Error.WriteLine('Give the SHA-256 of the checker first, as the release policy names it. Nothing was started.')
  exit 2
}
$have = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
if ($have -ne $want) {
  [Console]::Error.WriteLine("$file has the SHA-256 $($have.ToLower()), and not $want. Nothing was started.")
  exit 30
}
$rest = @($args | Select-Object -Skip 1)
$node = if ($env:NODE) { $env:NODE } else { 'node' }
& $node $file @rest
exit $LASTEXITCODE
