# ============================================================================
# StageB-extract-v1.ps1  --  read the laptop's StageB-v10.ps1 and report its
#                            payloads, so the two-gate payloads are authored
#                            from the reviewed source and not from memory.
# Windows PowerShell 5.1.  READ-ONLY.
#
# WHY THIS EXISTS
#   StageB-v10.ps1 is not in the repository; it exists only on the Windows
#   laptop. Its three payloads are the audited text that E1-window-v10.ps1
#   must carry, and E1-window-v10.ps1 refuses to run while their hashes read
#   PENDING. Reconstructing that text from memory is exactly the failure mode
#   that produced the E1 A1 envelope defect, so this script reports the real
#   text and its hashes instead.
#
# WHAT IT DOES
#   Reads one file. Extracts each `$NAME = '...'` single-line single-quoted
#   payload with the same regex E1-window-v10.ps1's GrabCmd uses, so a payload
#   this reports is a payload that script can also extract. For each one it
#   prints length, line count, SHA-256 of the exact text, and the EXP=<sha256>
#   value embedded in it.
#
# WHAT IT NEVER DOES
#   No writes, no AWS, no SSM, no network, no database, no box. It does not
#   touch dev.env, app.env, the retained backup or the retained failsafe --
#   it never leaves the laptop.
#
#   SECRET SAFETY: before printing any payload text it scans every line for
#   secret-shaped tokens. If one is found it prints the line numbers and the
#   pattern that matched, prints NO text, and exits 3. Payload text is
#   printed only when the scan is clean, and -MetadataOnly suppresses text
#   entirely.
#
# USAGE
#   powershell -ExecutionPolicy Bypass -File scripts\d5b\StageB-extract-v1.ps1 `
#       -StageBScript C:\path\to\StageB-v10.ps1
#   ... add -MetadataOnly for hashes and lengths with no text at all.
# ============================================================================

param(
  [Parameter(Mandatory = $true)][string]$StageBScript,
  [switch]$MetadataOnly
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Off

function Die($m) { Write-Host "STOP: $m" -ForegroundColor Red; exit 2 }
function Head($t) { Write-Host ''; Write-Host "== $t" -ForegroundColor Cyan }

# --- the file --------------------------------------------------------------
Head 'source'
if (-not (Test-Path -LiteralPath $StageBScript)) { Die "not found: $StageBScript" }
$fi = Get-Item -LiteralPath $StageBScript
if ($fi.PSIsContainer) { Die "$StageBScript is a directory" }
$txt = [IO.File]::ReadAllText($fi.FullName)
$fileSha = (Get-FileHash -LiteralPath $fi.FullName -Algorithm SHA256).Hash.ToLower()
Write-Host "   path        : $($fi.FullName)"
Write-Host "   bytes       : $($fi.Length)"
Write-Host "   modified    : $($fi.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss'))"
Write-Host "   sha256      : $fileSha"
Write-Host "   on-disk EOL : $(if ($txt -match "`r`n") { 'CRLF' } else { 'LF' })"

# --- the payloads ----------------------------------------------------------
# The same shape GrabCmd requires: one line, single-quoted, no inner quote.
# A payload that does not match this is one E1-window-v10.ps1 cannot extract,
# so reporting it here would be misleading.
$WANT = @('ENABLE_CMD','RESTORE_CMD','UNCOND_CMD','ENABLE2_CMD','RESTORE2_CMD','UNCOND2_CMD')

function GrabLike($name) {
  $m = [regex]::Match($txt, "(?m)^\`$$name\s*=\s*'(?<v>.*)'\s*$")
  if (-not $m.Success) { return $null }
  $v = $m.Groups['v'].Value
  if ($v -match "'") { return $null }
  return $v
}

# --- secret scan -----------------------------------------------------------
# Deliberately broad. A false positive costs one more look at the laptop; a
# false negative puts a secret in this transcript.
$SECRET = @(
  @{ n = 'AWS access key id';    p = 'A[KS]IA[0-9A-Z]{12,}' },
  @{ n = 'AWS secret-shaped';    p = '(?i)(secret[_-]?access[_-]?key|aws_secret)' },
  @{ n = 'bearer/api key';       p = '(?i)(sk-[A-Za-z0-9_-]{16,}|bearer\s+[A-Za-z0-9._-]{16,})' },
  @{ n = 'database URL';         p = '(?i)(postgres(ql)?|mysql|mongodb)://[^\s]*:[^\s]*@' },
  @{ n = 'assigned secret';      p = '(?i)\b[A-Z0-9_]*(PASSWORD|PASSWD|SECRET|TOKEN|PRIVATE_KEY|APIKEY|API_KEY)[A-Z0-9_]*\s*=\s*\S' },
  @{ n = 'PEM block';            p = '-----BEGIN [A-Z ]*PRIVATE KEY-----' },
  @{ n = 'long opaque token';    p = '[A-Za-z0-9+/]{48,}={0,2}' }
)
# EXP=<sha256> and the base64 the failsafe wrapper is built from are expected
# and are not secrets, so they are exempted from the long-opaque-token rule
# by name before the scan runs.
function ScanLine($line) {
  $probe = $line -replace 'EXP=[0-9a-f]{64}', 'EXP=<sha256>'
  $probe = $probe -replace '\b[0-9a-f]{64}\b', '<sha256>'
  $hits = @()
  foreach ($s in $SECRET) {
    if ($probe -match $s.p) { $hits += $s.n }
  }
  return $hits
}

$found = @()
foreach ($name in $WANT) {
  $v = GrabLike $name
  if ($null -eq $v) { continue }
  $found += [pscustomobject]@{ Name = $name; Text = $v }
}

Head 'payloads present'
foreach ($name in $WANT) {
  $have = @($found | Where-Object { $_.Name -eq $name })
  Write-Host ("   {0,-14} {1}" -f $name, $(if ($have.Count -eq 1) { 'present' } else { 'absent' }))
}
if ($found.Count -eq 0) { Die 'no extractable payload was found; check that this is the reviewed StageB-v10.ps1' }

# --- report ---------------------------------------------------------------
$dirty = 0
foreach ($f in $found) {
  Head "payload $($f.Name)"
  $raw = $f.Text
  # The payload is one PowerShell line; its bash body uses literal \n or `n
  # sequences. Report both the single-line length and the logical line count.
  $sha = [BitConverter]::ToString(
           [Security.Cryptography.SHA256]::Create().ComputeHash(
             [Text.Encoding]::ASCII.GetBytes($raw))).Replace('-','').ToLower()
  $expMatches = @([regex]::Matches($raw, 'EXP=([0-9a-f]{64})') | ForEach-Object { $_.Groups[1].Value })
  $logical = @($raw -split '\\n|`n')
  Write-Host "   chars           : $($raw.Length)"
  Write-Host "   logical lines   : $($logical.Count)"
  Write-Host "   sha256 of text  : $sha"
  Write-Host "   EXP= values     : $(if ($expMatches.Count -eq 0) { '(none)' } else { [string]::Join(', ', $expMatches) })"
  Write-Host "   names VOICE_STUDIO : $([bool]($raw -cmatch 'VOICE_STUDIO'))"
  Write-Host "   names EPISODE_EDIT : $([bool]($raw -cmatch 'EPISODE_EDIT'))"
  Write-Host "   names dev.env.pre-d5b-stageA : $([bool]($raw -match 'dev\.env\.pre-d5b-stageA'))"

  $lineHits = @()
  for ($i = 0; $i -lt $logical.Count; $i++) {
    $h = ScanLine $logical[$i]
    if ($h.Count -gt 0) { $lineHits += "line $($i + 1): $([string]::Join(', ', $h))" }
  }
  if ($lineHits.Count -gt 0) {
    $dirty++
    Write-Host '   SECRET SCAN     : NOT CLEAN -- no text is printed for this payload' -ForegroundColor Red
    foreach ($h in $lineHits) { Write-Host "     $h" -ForegroundColor Red }
    continue
  }
  Write-Host '   SECRET SCAN     : clean'
  if ($MetadataOnly) { Write-Host '   text            : suppressed (-MetadataOnly)'; continue }
  Write-Host '   text, one logical line per line:'
  for ($i = 0; $i -lt $logical.Count; $i++) {
    Write-Host ("     {0,3}| {1}" -f ($i + 1), $logical[$i])
  }
}

Head 'result'
Write-Host "   payloads reported : $($found.Count)"
Write-Host "   payloads withheld : $dirty"
if ($dirty -gt 0) {
  Write-Host '   A payload tripped the secret scan. Nothing was printed for it.' -ForegroundColor Yellow
  Write-Host '   Report the pattern names above, not the text.' -ForegroundColor Yellow
  exit 3
}
Write-Host '   nothing was written, no network or AWS call was made, the box was not touched.'
exit 0
