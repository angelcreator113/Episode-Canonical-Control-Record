# ============================================================================
# ps-parse-check.ps1  --  report REAL parse errors for the d5b PowerShell files.
# Windows PowerShell 5.1.  Reads files; runs nothing in them.
#
# WHY THIS EXISTS
#   The one-liner previously used for this was
#     powershell -NoProfile -Command "[void][...]::ParseFile((Resolve-Path x), [ref]$null, [ref]$null); 'PARSE: OK'"
#   Run from a PowerShell prompt, the CALLING shell expands $null inside those
#   double quotes before the child sees it, so ParseFile is handed the wrong
#   arguments, throws, and the next statement prints "PARSE: OK" regardless.
#   It reported OK for a file with five parse errors (2026-12-08). A script
#   file takes no quoting from the caller and cannot fail that way: errors are
#   collected, printed with line numbers, and the exit code is their count.
#
# USAGE
#   powershell -ExecutionPolicy Bypass -File scripts\d5b\ps-parse-check.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\d5b\ps-parse-check.ps1 -Path scripts\d5b\E1-window-v9.ps1
#
#   NOT named parse-check.ps1: Evoni already has an untracked script of her own
#   at scripts/d5b/parse-check.ps1 (it takes -Path, hashes the file and scans
#   for PS6+ parameters). Committing that name would have made git refuse her
#   pull, and running it without -Path reports PARSE: FAILED for an empty path.
# ============================================================================

[CmdletBinding()]
param([string[]]$Path)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Off

if (-not $Path -or @($Path).Count -eq 0) {
  $here = Split-Path -Parent $MyInvocation.MyCommand.Path
  $Path = @(
    (Join-Path $here 'E1-window-v9.ps1'),
    (Join-Path $here 'A1-envelope-v1.ps1'),
    (Join-Path $here 'test-envelope-shapes.ps1'),
    (Join-Path $here 'ps-parse-check.ps1')
  )
}

$bad = 0
foreach ($p in @($Path)) {
  if (-not (Test-Path -LiteralPath $p)) { Write-Host "MISSING        $p" -ForegroundColor Red; $bad++; continue }
  $full = (Resolve-Path -LiteralPath $p).Path
  $errs = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile($full, [ref]$null, [ref]$errs)
  $n = @($errs).Count
  if ($null -ne $errs -and $n -gt 0) {
    $bad += $n
    Write-Host "PARSE: FAILED  $p  ($n error(s))" -ForegroundColor Red
    foreach ($e in @($errs)) { Write-Host "   line $($e.Extent.StartLineNumber) char $($e.Extent.StartColumnNumber): $($e.Message)" }
  } else {
    Write-Host "PARSE: OK      $p" -ForegroundColor Green
  }
}

Write-Host ''
if ($bad -eq 0) { Write-Host 'PARSE: OK (every file above parsed with zero errors)' -ForegroundColor Green }
else            { Write-Host "PARSE: FAILED ($bad error(s) in total)" -ForegroundColor Red }
exit $bad
