# parse-check.ps1 -- does a PowerShell file PARSE, under the engine that runs
# this script? Nothing is executed from the file under test: Tokenize() reads
# it as text and returns the parse errors it found.
#
# WHY THIS EXISTS AS A FILE. The same check written inline, as
#   powershell -NoProfile -Command "$e=$null; ... [ref]$e ..."
# does not work when it is typed at a PowerShell prompt: the OUTER PowerShell
# expands $e, $null and $_ inside the double-quoted argument before the inner
# one is started, so the inner engine receives "[ref])" and " | ForEach-Object"
# and fails with "An empty pipe element is not allowed". It looks like a parse
# failure of the file under test. It is not: the file was never read. Nothing
# is executed and nothing is written either way, but the answer is worthless.
# Passing a FILE with -File has no quoting to get wrong.
#
# Usage, pinning Windows PowerShell 5.1 whatever the calling shell is:
#   powershell -NoProfile -File .\scripts\d5b\parse-check.ps1 .\scripts\d5b\E1-window-v11.ps1
#
# Exit code 0 on PARSE: OK, 1 on any parse error, 2 if the path is unusable.
param([Parameter(Mandatory = $true)][string] $Path)

$ErrorActionPreference = 'Stop'

Write-Host "engine : $($PSVersionTable.PSVersion.ToString())"
Write-Host "file   : $Path"

if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
  Write-Host "PARSE: NOT RUN -- no such file" -ForegroundColor Red
  exit 2
}

$text = Get-Content -LiteralPath $Path -Raw
Write-Host "sha256 : $((Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash)"

$errors = $null
$null = [System.Management.Automation.PSParser]::Tokenize($text, [ref] $errors)
$errors = @($errors)

if ($errors.Count -eq 0) {
  Write-Host 'PARSE: OK' -ForegroundColor Green
  exit 0
}

Write-Host "PARSE: FAILED -- $($errors.Count) error(s)" -ForegroundColor Red
foreach ($e in $errors) {
  Write-Host "   line $($e.Token.StartLine) col $($e.Token.StartColumn): $($e.Message)" -ForegroundColor Red
}
exit 1
