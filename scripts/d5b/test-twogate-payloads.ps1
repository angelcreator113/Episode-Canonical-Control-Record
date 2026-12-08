# ============================================================================
# test-twogate-payloads.ps1  --  offline tests for the revised two-gate
#                                payloads and their local inspection
#                                (Two-Gate Payload Preparation Approval, 2026-12-08)
# Windows PowerShell 5.1.  Touches no network, no AWS, no database, no box.
#
# WHAT IT TESTS
#   The PAYLOAD-INSPECTION region is EXTRACTED VERBATIM from E1-window-v10.ps1
#   and executed against the REAL payloads extracted from that same file, so
#   these cases exercise the shipped text and the shipped payloads, not copies.
#
#   It decompresses each revised payload here, on the laptop, and asserts the
#   ACTUAL FLAG TRANSFORMATIONS -- the append that sets each flag, the grep -v
#   that clears it, the pm2 restart, the /proc read-back -- not merely that a
#   flag NAME appears somewhere in the text. A body that mentions VOICE_STUDIO
#   in a comment and never sets it must fail here.
#
#   The ORIGINAL one-gate hashes are an immutable comparison baseline: the
#   suite asserts the revised hashes differ from all three, and that each
#   original would be REFUSED as a two-gate payload for the right reason.
#
# WHY THIS SUITE EXISTS
#   v10's first draft asserted on the payload WRAPPER. Every flag name lives
#   inside the gzip blob, so those assertions would have refused a correct
#   payload at startup. That was found by reading the real StageB-v10.ps1
#   rather than a remembered payload shape. These cases pin the corrected
#   behaviour so the mistake cannot come back.
#
# USAGE
#   powershell -ExecutionPolicy Bypass -File scripts\d5b\test-twogate-payloads.ps1
# ============================================================================

$ErrorActionPreference = 'Stop'
Set-StrictMode -Off

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$V10  = Join-Path $here 'E1-window-v10.ps1'
if (-not (Test-Path $V10)) { throw "not found: $V10" }
$TXT = [IO.File]::ReadAllText($V10)

function RegionOf($name) {
  $m = [regex]::Match($TXT, "(?s)# region $name.*?# endregion $name")
  if (-not $m.Success) { throw "the $name region was not found in $V10" }
  return ($m.Value -replace "`r`n", "`n")
}
function ConstOf($name) {
  $m = [regex]::Match($TXT, "(?m)^\`$$name\s*=\s*'(?<v>[^']*)'\s*$")
  if (-not $m.Success) { throw "the constant `$$name was not found in $V10" }
  return $m.Groups['v'].Value
}

Write-Host '== extraction' -ForegroundColor Cyan
# GATE-DECISIONS first: PayloadBody returns a Verdict, so Verdict/Measured
# must be defined for PAYLOAD-INSPECTION to work at all.
$rg = RegionOf 'GATE-DECISIONS'
$rp = RegionOf 'PAYLOAD-INSPECTION'
Write-Host "   GATE-DECISIONS     : $($rg.Length) chars"
Write-Host "   PAYLOAD-INSPECTION : $($rp.Length) chars"
$NEEDED = @('function PayloadBlob','function PayloadExp','function Gunzip64','function Sha256Text',
            'function PayloadBody','function BodySetsFlag','function BodyClearsFlag',
            'function BodyRestoresBoth','function BodyRestartsApi','function BodyReadsProcEnv',
            'function BodyWritesPath','function UncondIsUnconditional','function PayloadVerdict',
            'function ResolveVars','function ExpandLine')
foreach ($n in $NEEDED) {
  if ($rp -notmatch [regex]::Escape($n)) { throw "extraction canary: '$n' is not in the PAYLOAD-INSPECTION region" }
}
Write-Host "   all $($NEEDED.Count) functions present : True"
foreach ($bad in @('Invoke-WebRequest','Invoke-RestMethod','aws ','Read-Host','Ssm ','SsmSafe ','Out-File','Set-Content','Remove-Item')) {
  if ($rp -cmatch [regex]::Escape($bad)) { throw "purity canary: PAYLOAD-INSPECTION contains '$bad'" }
}
Write-Host '   region is pure (no I/O)            : True'

function Die($m) { throw "DIE: $m" }
Invoke-Expression $rg
Invoke-Expression $rp
if (-not (Get-Command PayloadBody -ErrorAction SilentlyContinue)) { throw 'extraction canary: PayloadBody is not defined' }

# --- the real payloads and hashes, read out of the shipped file -------------
Write-Host '== the shipped payloads and constants' -ForegroundColor Cyan
$ENABLE2  = ConstOf 'ENABLE2_CMD'
$RESTORE2 = ConstOf 'RESTORE2_CMD'
$UNCOND2  = ConstOf 'UNCOND2_CMD'
$H_EN = ConstOf 'HASH_ENABLE2'
$H_RS = ConstOf 'HASH_RESTORE2'
$H_UN = ConstOf 'HASH_UNCOND2'
$O_EN = ConstOf 'ORIG_HASH_ENABLE'
$O_RS = ConstOf 'ORIG_HASH_RESTORE'
$O_UN = ConstOf 'ORIG_HASH_UNCOND'
$RB = ConstOf 'RETAINED_BACKUP'
$NB = ConstOf 'BACKUP2_NAME'
$RF = ConstOf 'RETAINED_FAILSAFE'
$NF = ConstOf 'FAILSAFE_PATH'
Write-Host "   ENABLE2_CMD  : $($ENABLE2.Length) chars   hash $H_EN"
Write-Host "   RESTORE2_CMD : $($RESTORE2.Length) chars   hash $H_RS"
Write-Host "   UNCOND2_CMD  : $($UNCOND2.Length) chars   hash $H_UN"
Write-Host "   originals (baseline, never run): $O_EN / $O_RS / $O_UN"
Write-Host "   backups : retained '$RB'  this window '$NB'"
Write-Host "   failsafe: retained '$RF'  this window '$NF'"

# ---------------------------------------------------------------------------
$script:pass = 0
$script:fail = 0
function Case($name, $body) {
  $err = $null; $res = $null
  try { $res = & $body } catch { $err = [string]$_.Exception.Message }
  if ($null -ne $err) { Write-Host "  FAIL $name -- threw: $err" -ForegroundColor Red; $script:fail++; return }
  if ($res -ne $true) { Write-Host "  FAIL $name -- the case body did not return `$true (got '$res'); a case that asserts nothing is a failure" -ForegroundColor Red; $script:fail++; return }
  Write-Host "  pass $name"; $script:pass++
}
function Want($v, $ok, $state) {
  if ($null -eq $v) { throw 'the function returned nothing' }
  if ([bool]$v.Ok -ne [bool]$ok) { throw "Ok=$($v.Ok), expected $ok (state=$($v.State), why=$($v.Why))" }
  if ([string]$v.State -ne [string]$state) { throw "State='$($v.State)', expected '$state'" }
  return $true
}
function Says($v, $t) { if ([string]$v.Why -notlike "*$t*") { throw "the reason does not name '$t': $($v.Why)" }; return $true }

# === the hashes =============================================================
Write-Host '== hashes: revised vs the immutable original baseline' -ForegroundColor Cyan
Case 'H1 all three revised hashes are 64 hex, not PENDING' {
  foreach ($h in @($H_EN, $H_RS, $H_UN)) {
    if ($h -eq 'PENDING') { throw 'a hash is still PENDING' }
    if ($h -notmatch '^[0-9a-f]{64}$') { throw "not a sha256: $h" }
  }
  return $true }
Case 'H2 the three original hashes are exactly the filed values' {
  if ($O_EN -ne '612bfbd40f0a57619ed5ba7f78c3030d61e036f6d3f4a484770e6201ae60c50f') { throw "ORIG_HASH_ENABLE changed: $O_EN" }
  if ($O_RS -ne '27be405bb2958ef49ea8347f00fdc9e7039565b666a35d39111f628d5d726ce4') { throw "ORIG_HASH_RESTORE changed: $O_RS" }
  if ($O_UN -ne '144407e5b0710282aae72d2f2a698a96fc75f47375abc33c577c234ba3a7b365') { throw "ORIG_HASH_UNCOND changed: $O_UN" }
  return $true }
Case 'H3 no revised hash equals any original hash' {
  foreach ($r in @($H_EN, $H_RS, $H_UN)) {
    foreach ($o in @($O_EN, $O_RS, $O_UN)) {
      if ($r -eq $o) { throw "revised hash $r equals an original" }
    }
  }
  return $true }
Case 'H4 the three revised hashes differ from each other' {
  if (@($H_EN, $H_RS, $H_UN | Select-Object -Unique).Count -ne 3) { throw 'two revised payloads share a hash' }
  return $true }

# === decompression and verification ========================================
Write-Host '== local decompression and hash verification' -ForegroundColor Cyan
$B_EN = $null; $B_RS = $null; $B_UN = $null
Case 'D1 ENABLE2_CMD decompresses and its body hashes to the reviewed value' {
  $v = PayloadBody $ENABLE2 $H_EN 'ENABLE2_CMD'; [void](Want $v $true 'confirmed')
  $script:B_EN = [string]$v.Why
  if ((Sha256Text $script:B_EN) -ne $H_EN) { throw 'hash mismatch after decompression' }
  return $true }
Case 'D2 RESTORE2_CMD decompresses and its body hashes to the reviewed value' {
  $v = PayloadBody $RESTORE2 $H_RS 'RESTORE2_CMD'; [void](Want $v $true 'confirmed')
  $script:B_RS = [string]$v.Why
  if ((Sha256Text $script:B_RS) -ne $H_RS) { throw 'hash mismatch after decompression' }
  return $true }
Case 'D3 UNCOND2_CMD decompresses and its body hashes to the reviewed value' {
  $v = PayloadBody $UNCOND2 $H_UN 'UNCOND2_CMD'; [void](Want $v $true 'confirmed')
  $script:B_UN = [string]$v.Why
  if ((Sha256Text $script:B_UN) -ne $H_UN) { throw 'hash mismatch after decompression' }
  return $true }
Case 'D4 the wrapper EXP= equals the reviewed constant in all three' {
  foreach ($p in @(@($ENABLE2, $H_EN), @($RESTORE2, $H_RS), @($UNCOND2, $H_UN))) {
    if ((PayloadExp $p[0]) -ne $p[1]) { throw "EXP= is $(PayloadExp $p[0]), constant is $($p[1])" }
  }
  return $true }
Case 'D5 a wrapper checked against the WRONG reviewed hash is refused' {
  $v = PayloadBody $ENABLE2 $H_RS 'ENABLE2_CMD'; [void](Want $v $false 'refused'); Says $v 'reviewed hash' }
Case 'D6 a wrapper with no EXP= is refused' {
  $v = PayloadBody 'set -u; echo hello' $H_EN 'X'; [void](Want $v $false 'refused'); Says $v 'no EXP=' }
Case 'D7 a wrapper with no gzip blob is refused' {
  $v = PayloadBody "set -u; EXP=$H_EN; echo nothing-to-decode" $H_EN 'X'
  [void](Want $v $false 'refused'); Says $v 'exactly one gzip blob' }
Case 'D8 a corrupted blob is refused, not silently treated as empty' {
  # Flip one character inside the blob. Either the gunzip throws or the hash
  # no longer matches; both must be a refusal, never a pass.
  $blob = PayloadBlob $ENABLE2
  $flip = 'A'
  if ($blob[40] -eq 'A') { $flip = 'B' }
  $bad  = $ENABLE2.Replace($blob, $blob.Substring(0, 40) + $flip + $blob.Substring(41))
  $v = PayloadBody $bad $H_EN 'ENABLE2_CMD'
  if ([bool]$v.Ok) { throw 'a corrupted blob was accepted' }
  return $true }
Case 'D9 PayloadBlob picks the gzip blob, not the 64-hex EXP value' {
  # Hex is a subset of the base64 alphabet, so the EXP value itself matches a
  # base64 pattern. Picking the wrong run would make every payload unreadable.
  $blob = PayloadBlob $ENABLE2
  if ($blob -eq $H_EN) { throw 'PayloadBlob returned the EXP value' }
  if ($blob.Length -lt 500) { throw "the blob is only $($blob.Length) chars; that is not the body" }
  return $true }
Case 'D10 the decompressed bodies are ASCII and multi-line' {
  foreach ($p in @(@('enable', $script:B_EN), @('restore', $script:B_RS), @('uncond', $script:B_UN))) {
    $b = [string]$p[1]
    if ($b.Length -lt 1000) { throw "$($p[0]) body is only $($b.Length) chars" }
    if (@($b -split "`n").Count -lt 40) { throw "$($p[0]) body has too few lines" }
    foreach ($ch in $b.ToCharArray()) { if ([int]$ch -gt 126 -and [int]$ch -ne 10 -and [int]$ch -ne 9) { throw "$($p[0]) body is not ASCII" } }
  }
  return $true }

# === the ACTUAL flag transformations =======================================
Write-Host '== the actual flag transformations, not the presence of a name' -ForegroundColor Cyan
Case 'T1 the enable body SETS both flags to on' {
  if (-not (BodySetsFlag $script:B_EN 'VOICE_STUDIO')) { throw 'the enable body does not set VOICE_STUDIO=on' }
  if (-not (BodySetsFlag $script:B_EN 'EPISODE_EDIT')) { throw 'the enable body does not set EPISODE_EDIT=on' }
  return $true }
Case 'T2 the enable body sets both in ONE printf, so one dev.env change' {
  $one = [bool]($script:B_EN -cmatch "printf 'VOICE_STUDIO=on\\nEPISODE_EDIT=on\\n'")
  if (-not $one) { throw 'the two flags are not appended by a single printf' }
  return $true }
Case 'T3 the enable body restarts episode-api exactly once in its success path' {
  $n = @([regex]::Matches($script:B_EN, 'pm2 restart episode-api --update-env')).Count
  # Two occurrences: the one restart of the window, and the one in its own
  # self-restore path (A8), which only runs when a check failed.
  if ($n -ne 2) { throw "expected 2 restart sites (A4 and the A8 self-restore), found $n" }
  return $true }
Case 'T4 the enable body CLEARS both flags in its own failure path' {
  if (-not (BodyRestoresBoth $script:B_EN)) { throw 'the enable body does not clear both flags on failure' }
  return $true }
Case 'T5 both restore bodies CLEAR both flags' {
  foreach ($p in @(@('restore', $script:B_RS), @('uncond', $script:B_UN))) {
    foreach ($f in @('VOICE_STUDIO','EPISODE_EDIT')) {
      if (-not (BodyClearsFlag $p[1] $f)) { throw "the $($p[0]) body does not clear $f" }
    }
  }
  return $true }
Case 'T6 neither restore body SETS either flag' {
  foreach ($p in @(@('restore', $script:B_RS), @('uncond', $script:B_UN))) {
    foreach ($f in @('VOICE_STUDIO','EPISODE_EDIT')) {
      if (BodySetsFlag $p[1] $f) { throw "the $($p[0]) body sets $f" }
    }
  }
  return $true }
Case 'T7 a body that only MENTIONS a flag does not count as setting it' {
  $fake = "#!/usr/bin/env bash`n# this script talks about VOICE_STUDIO=on and EPISODE_EDIT=on`necho hello`n"
  if (BodySetsFlag $fake 'VOICE_STUDIO')   { throw 'a comment counted as setting the flag' }
  if (BodyClearsFlag $fake 'VOICE_STUDIO') { throw 'a comment counted as clearing the flag' }
  return $true }
Case 'T8 a one-gate body is REFUSED for not naming the second flag' {
  $one = "#!/usr/bin/env bash`nprintf 'VOICE_STUDIO=on\n' >> `$E`nas `"pm2 restart episode-api --update-env`"`ntr '\0' '\n' < /proc/`$P/environ`n"
  $v = PayloadVerdict 'ONEGATE' $one 'enable' $RB $NB
  [void](Want $v $false 'refused'); Says $v 'EPISODE_EDIT' }

# === restoration must reach the RUNNING process ============================
Write-Host '== restoration reaches the running process, not only the file' -ForegroundColor Cyan
Case 'P1 all three bodies restart episode-api' {
  foreach ($p in @(@('enable', $script:B_EN), @('restore', $script:B_RS), @('uncond', $script:B_UN))) {
    if (-not (BodyRestartsApi $p[1])) { throw "the $($p[0]) body does not restart episode-api" }
  }
  return $true }
Case 'P2 all three bodies read the flags back out of the running process' {
  foreach ($p in @(@('enable', $script:B_EN), @('restore', $script:B_RS), @('uncond', $script:B_UN))) {
    if (-not (BodyReadsProcEnv $p[1])) { throw "the $($p[0]) body does not read /proc/<pid>/environ" }
  }
  return $true }
Case 'P3 a body that edits the file but never restarts is refused' {
  $noRestart = "#!/usr/bin/env bash`ngrep -v '^VOICE_STUDIO=' `$E`ngrep -v '^EPISODE_EDIT=' `$E`n"
  $v = PayloadVerdict 'NORESTART' $noRestart 'restore' $RB $NB
  [void](Want $v $false 'refused'); Says $v 'running process' }
Case 'P4 a body that restarts but never reads the process back is refused' {
  $noProc = "#!/usr/bin/env bash`ngrep -v '^VOICE_STUDIO=' `$E`ngrep -v '^EPISODE_EDIT=' `$E`nas `"pm2 restart episode-api --update-env`"`n"
  $v = PayloadVerdict 'NOPROC' $noProc 'restore' $RB $NB
  [void](Want $v $false 'refused'); Says $v 'process environment' }
# P5 REPLACED at revision 2. It used to require both restore bodies to assert
# that the process value is EMPTY (-z "$PVS"). src/app.js:9 calls
# require('dotenv').config(), so dev.env is loaded at RUNTIME into process.env
# and a flag set that way NEVER appears in /proc/<pid>/environ. That assertion
# was therefore unfalsifiable: it passed vacuously in every run, and its mirror
# in the enable body (test "$PVS" = on) was unsatisfiable and cost a window.
# The rule is now the opposite one: no /proc value may be an acceptance
# condition anywhere.
Case 'P5 NO body makes a /proc-derived flag value an acceptance condition' {
  foreach ($p in @(@('enable', $script:B_EN), @('restore', $script:B_RS), @('uncond', $script:B_UN))) {
    foreach ($ln in ($p[1] -split "`n")) {
      $l = $ln.Trim()
      if ($l.StartsWith('#')) { continue }
      if ($l -cnotmatch '\$P(VS|EE)\b') { continue }
      # A /proc value may only be PRINTED. Any line that both mentions it and
      # can decide something -- OK=0, a fail/stop call, an if/test guard -- is
      # the regression coming back.
      if ($l -cmatch 'OK=0|fail |stop |\bexit\b') { throw "$($p[0]) body: a /proc value decides an outcome: $l" }
      if ($l -cmatch '^(if\s+)?test\b' -or $l -cmatch '^if\s') { throw "$($p[0]) body: a /proc value is tested: $l" }
    }
  }
  return $true }
Case 'P5n control: P5 catches the exact regression that cost the first window' {
  # The positive control for P5. A rule that cannot fire is worth nothing, so
  # the two real defects are replayed and P5 must reject both.
  $bad1 = "OK=1`ntest `"`$PVS`" = on || OK=0`n"          # the enable-body defect
  $bad2 = "if test -z `"`$PVS`" -a -z `"`$PEE`"; then`n"  # the restore-body mirror
  foreach ($b in @($bad1, $bad2)) {
    $caught = $false
    foreach ($ln in ($b -split "`n")) {
      $l = $ln.Trim()
      if ($l.StartsWith('#')) { continue }
      if ($l -cnotmatch '\$P(VS|EE)\b') { continue }
      if ($l -cmatch 'OK=0|fail |stop |\bexit\b') { $caught = $true }
      if ($l -cmatch '^(if\s+)?test\b' -or $l -cmatch '^if\s') { $caught = $true }
    }
    if (-not $caught) { throw "P5 does not catch: $b" }
  }
  return $true }
Case 'P6 the enable body accepts only the 404->401 TRANSITION, per gate' {
  # Requirement 2. Both gates sit BEFORE requireAuth, so while a gate is shut
  # the unauthenticated probe is answered BY THE GATE (404 + its own code) and
  # once it is open the same probe reaches requireAuth (401 AUTH_REQUIRED).
  # Only the PAIR proves the middleware let the request through. Asserted as
  # literal text, case-sensitively: no regex, nothing to mis-escape.
  foreach ($t in @(
      @('shut voice-studio', 'test "$VS" = 404 -a "$VC" = VOICE_STUDIO_OFF || OK=0'),
      @('open voice-studio', 'test "$GS" = 401 -a "$GC" = AUTH_REQUIRED || OK=0'),
      @('shut episode-edit', 'test "$ES" = 404 -a "$EC" = EPISODE_EDIT_OFF || OK=0'),
      @('open episode-edit', 'test "$GE" = 401 -a "$GEC" = AUTH_REQUIRED || OK=0'))) {
    if (-not $script:B_EN.Contains($t[1])) { throw "the enable body does not require the $($t[0]) half of the transition: $($t[1])" }
  }
  return $true }
Case 'P7 the enable body asserts the WRITE against the file, exactly once each' {
  foreach ($k in @('VOICE_STUDIO', 'EPISODE_EDIT')) {
    $lit = 'test "$(grep -c ''^' + $k + '=on$'' "$E")" -eq 1 || OK=0'
    if (-not $script:B_EN.Contains($lit)) { throw "the enable body does not assert exactly one $k=on line in dev.env: $lit" }
  }
  return $true }
Case 'P8 negative control: a shut gate cannot satisfy the transition evidence' {
  # With both gates shut every probe answers 404 + the gate own code, so the
  # OPEN half of each pair (401 AUTH_REQUIRED) cannot hold. Replay that state
  # against the enable body own acceptance lines and require a refusal.
  $shut = @{ VS='404'; VC='VOICE_STUDIO_OFF'; GS='404'; GC='VOICE_STUDIO_OFF'
             ES='404'; EC='EPISODE_EDIT_OFF'; GE='404'; GEC='EPISODE_EDIT_OFF' }
  $ok = (($shut.VS -ceq '404') -and ($shut.VC -ceq 'VOICE_STUDIO_OFF') -and
         ($shut.GS -ceq '401') -and ($shut.GC -ceq 'AUTH_REQUIRED') -and
         ($shut.ES -ceq '404') -and ($shut.EC -ceq 'EPISODE_EDIT_OFF') -and
         ($shut.GE -ceq '401') -and ($shut.GEC -ceq 'AUTH_REQUIRED'))
  if ($ok) { throw 'the transition evidence would pass with both gates SHUT' }
  # and the open state must pass, or the evidence can never be satisfied --
  # which is the unsatisfiable-condition defect in its general form.
  $open = @{ VS='404'; VC='VOICE_STUDIO_OFF'; GS='401'; GC='AUTH_REQUIRED'
             ES='404'; EC='EPISODE_EDIT_OFF'; GE='401'; GEC='AUTH_REQUIRED' }
  $ok2 = (($open.VS -ceq '404') -and ($open.VC -ceq 'VOICE_STUDIO_OFF') -and
          ($open.GS -ceq '401') -and ($open.GC -ceq 'AUTH_REQUIRED') -and
          ($open.ES -ceq '404') -and ($open.EC -ceq 'EPISODE_EDIT_OFF') -and
          ($open.GE -ceq '401') -and ($open.GEC -ceq 'AUTH_REQUIRED'))
  if (-not $ok2) { throw 'the transition evidence cannot be satisfied even with both gates open' }
  return $true }
Case 'P9 both restore bodies keep an INDEPENDENT per-gate HTTP check' {
  # Requirement 4. These are the assertions the removed /proc tests were
  # standing in front of; they are now the whole of the restoration evidence.
  foreach ($t in @(
      @('restore voice-studio', $script:B_RS, 'test "$RS" = 404 -a "$RC" = VOICE_STUDIO_OFF || OK=0'),
      @('restore episode-edit', $script:B_RS, 'test "$RE" = 404 -a "$REC" = EPISODE_EDIT_OFF || OK=0'),
      @('rollback voice-studio', $script:B_UN, '"$GS" = 404 -a "$GC" = VOICE_STUDIO_OFF'),
      @('rollback episode-edit', $script:B_UN, '"$GE" = 404 -a "$GEC" = EPISODE_EDIT_OFF'))) {
    if (-not $t[1].Contains($t[2])) { throw "the $($t[0]) HTTP check is gone: $($t[2])" }
  }
  return $true }

# === marker-name agreement between the window and the bodies ===============
# Three stale one-gate marker names survived into the two-gate revision of
# E1-window-v10.ps1 and were found by MATCHING its assertions against the
# bodies, not by reading either. A successful enable would have been declared a
# failure; a successful fail-closed restore would never have been recognised.
Write-Host '== marker names: what the window asserts vs what the bodies print' -ForegroundColor Cyan
Case 'M1 the window asserts the enable body OWN success marker' {
  if (-not $script:B_EN.Contains('TWOGATE-RESULT=BOTH-OPEN-AWAITING-TOKEN-TESTS')) { throw 'the enable body no longer prints that marker' }
  if (-not $TXT.Contains("-notmatch 'TWOGATE-RESULT=BOTH-OPEN-AWAITING-TOKEN-TESTS'")) { throw 'the window does not assert the marker the enable body prints' }
  if ($TXT.Contains("'STAGEA-RESULT=")) { throw 'the window still asserts a one-gate STAGEA-RESULT marker' }
  return $true }
Case 'M2 the window recognises the restore and rollback OWN confirm marker' {
  foreach ($p in @(@('restore', $script:B_RS), @('rollback', $script:B_UN))) {
    if (-not $p[1].Contains('RESTORE2-RESULT=DISABLED-CONFIRMED')) { throw "the $($p[0]) body no longer prints RESTORE2-RESULT=DISABLED-CONFIRMED" }
  }
  if (([regex]::Matches($TXT, "-match 'RESTORE2-RESULT=DISABLED-CONFIRMED'")).Count -lt 2) {
    throw 'the window does not recognise RESTORE2-RESULT on both recovery calls'
  }
  if ($TXT.Contains("-match 'RESTORE-RESULT=")) { throw 'the window still matches the one-gate RESTORE-RESULT marker' }
  return $true }
Case 'M3 every terminal marker a body prints is spelled the same way in the window' {
  # The general rule behind M1 and M2: a marker the window never mentions is
  # fine, but a marker it mentions with a DIFFERENT name is a silent mismatch.
  $prefixes = @('TWOGATE-RESULT', 'RESTORE2-RESULT')
  foreach ($p in @($script:B_EN, $script:B_RS, $script:B_UN)) {
    foreach ($m in [regex]::Matches($p, '(?m)(TWOGATE-RESULT|RESTORE2-RESULT)=([A-Z0-9-]+)')) {
      $full = $m.Value
      $pre  = $m.Groups[1].Value
      if ($TXT -cnotmatch [regex]::Escape($pre)) { continue }  # the window ignores this family entirely
      if ($TXT -cmatch [regex]::Escape($full)) { continue }     # asserted, spelled correctly
      foreach ($q in $prefixes) {
        if ($q -ceq $pre) { continue }
        if ($TXT -cmatch ($q + '=' + $m.Groups[2].Value)) { throw "the window asserts $q=$($m.Groups[2].Value) but the bodies print $full" }
      }
    }
  }
  return $true }
Case 'M4 the restart accounting covers the known recovery chain and nothing more' {
  # Requirement 5. The window counts what it actually did instead of carrying a
  # fixed tolerance: Max rises for every call that COULD have restarted the
  # API, Min only for one whose own output proves it got past the restart.
  foreach ($n in @('ApiRestartsMin', 'ApiRestartsMax', 'RestartWhy')) {
    if ($TXT -cnotmatch ('\$script:' + $n)) { throw "the restart accounting does not track $n" }
  }
  if ($TXT -cmatch '\$d -lt 0 -or \$d -gt 2') { throw 'the fixed 0..2 restart tolerance is still in place' }
  if ($TXT -cnotmatch '\$d -lt \$lo -or \$d -gt \$hi') { throw 'the restart verdict is not bounded by the accounted range' }
  if ($TXT -cnotmatch 'UNEXPLAINED') { throw 'an out-of-range restart is no longer reported as unexplained' }
  return $true }
Case 'M5 /proc carries no weight in the window own restoration verdict' {
  # Requirement 3 on the PowerShell side.
  if ($TXT -cnotmatch '\$disabled = \(\$httpVsRestored -and \$httpEeRestored -and \$gateAdminOk\)') {
    throw 'the restoration verdict is no longer computed from the HTTP checks alone'
  }
  if ($TXT -cmatch '\$disabled = .*procCorroborates') { throw '/proc is back in the restoration verdict' }
  if ($TXT -cnotmatch 'informational only: /proc') { throw '/proc is not labelled informational in the report' }
  return $true }

# === retained artefacts ====================================================
Write-Host '== the retained Stage A backup and one-gate failsafe' -ForegroundColor Cyan
Case 'R1 no body WRITES the retained Stage A backup' {
  foreach ($p in @(@('enable', $script:B_EN), @('restore', $script:B_RS), @('uncond', $script:B_UN))) {
    if (BodyWritesPath $p[1] $RB) { throw "the $($p[0]) body writes $RB" }
  }
  return $true }
Case 'R2 no body writes or removes the retained one-gate failsafe' {
  foreach ($p in @(@('enable', $script:B_EN), @('restore', $script:B_RS), @('uncond', $script:B_UN))) {
    if (BodyWritesPath $p[1] $RF) { throw "the $($p[0]) body writes $RF" }
    if ($p[1] -cmatch ('rm\s+-f[^\n]*' + [regex]::Escape($RF))) { throw "the $($p[0]) body removes $RF" }
  }
  return $true }
Case 'R3 the enable body DOES write this window own backup name' {
  # The positive control for BodyWritesPath. A "does not write" assertion that
  # can never fire is worth nothing, so the one write that SHOULD exist is
  # asserted too. This is the case that exposed the literal-path defect.
  if (-not (BodyWritesPath $script:B_EN $NB)) { throw "the enable body does not write $NB" }
  return $true }
Case 'R4 the enable body refuses a pre-existing two-gate backup' {
  if ($script:B_EN -cnotmatch 'test ! -e "\$B"') { throw 'the enable body does not refuse a pre-existing backup' }
  return $true }
Case 'R5 the enable body requires the retained Stage A backup to be PRESENT' {
  if ($script:B_EN -cnotmatch 'test -f "\$RB"') { throw 'the enable body does not require the retained backup to exist' }
  return $true }
Case 'R6 a body that cp -p onto the retained backup is refused' {
  # Must satisfy every earlier check, or this case measures check ORDER
  # instead of backup protection. Corrected after the first real run.
  $bad = @(
    '#!/usr/bin/env bash',
    'C=/home/ubuntu/.config/episode-dev',
    'E=$C/devcfg',
    "X=`$C/$RB",
    "printf 'VOICE_STUDIO=on\nEPISODE_EDIT=on\n' >> `$E",
    'cp -p "$E" "$X"',
    "grep -v '^VOICE_STUDIO=' `$E",
    "grep -v '^EPISODE_EDIT=' `$E",
    'as "pm2 restart episode-api --update-env"',
    "tr '\0' '\n' < /proc/`$P/environ",
    "echo $NB"
  ) -join "`n"
  $v = PayloadVerdict 'BADBACKUP' $bad 'enable' $RB $NB
  [void](Want $v $false 'refused'); Says $v $RB }
Case 'R8 NEGATIVE CONTROL: a write to the retained backup THROUGH A VARIABLE is caught' {
  # This is the case the first version of BodyWritesPath failed. Without
  # variable resolution it returns $false here, and R1 and R2 -- the two
  # assertions that protect the retained artefacts -- pass vacuously.
  $viaVar = @(
    '#!/usr/bin/env bash',
    'C=/home/ubuntu/.config/episode-dev',
    'E=$C/devcfg',
    "X=`$C/$RB",
    'cp -p "$E" "$X"'
  ) -join "`n"
  if (-not (BodyWritesPath $viaVar $RB)) { throw 'a cp -p onto the retained backup through a variable was not detected' }
  return $true }
Case 'R9 variable resolution does not invent writes: a read through a variable is not a write' {
  $readOnly = @(
    '#!/usr/bin/env bash',
    'C=/home/ubuntu/.config/episode-dev',
    "X=`$C/$RB",
    'test -f "$X" || echo missing',
    'diff "$X" /tmp/other',
    'rm -f /tmp/scratch'
  ) -join "`n"
  if (BodyWritesPath $readOnly $RB) { throw 'a read through a variable counted as a write' }
  return $true }
Case 'R10 rm -f of a temp file on a line that also names a backup is not a removal of the backup' {
  # The real restore bodies have exactly this shape: one line names the
  # backup, redirects into a temp file, and removes that temp file. An
  # unanchored rm rule would read it as deleting the backup.
  $line = @(
    '#!/usr/bin/env bash',
    'C=/home/ubuntu/.config/episode-dev',
    "B=`$C/$NB",
    'as "grep -v x $B > /tmp/d5b.scratch && rm -f /tmp/d5b.scratch"'
  ) -join "`n"
  if (BodyWritesPath $line $NB) { throw 'rm -f of a temp file read as removing the backup' }
  return $true }
Case 'R7 BodyWritesPath does not fire on a mere presence check' {
  $mention = "#!/usr/bin/env bash`necho `"retained present: `$(test -f `"/x/$RB`" && echo yes)`"`n"
  if (BodyWritesPath $mention $RB) { throw 'a presence check counted as a write' }
  return $true }

# === partial enablement and the unattended rollback ========================
Write-Host '== partial enablement and the unattended rollback' -ForegroundColor Cyan
Case 'U1 the unconditional rollback enforces no flag-count precondition' {
  if (-not (UncondIsUnconditional $script:B_UN)) { throw 'the rollback would refuse a partial enablement' }
  return $true }
Case 'U2 the NORMAL restore DOES enforce one, so a partial state falls through to the rollback' {
  if ($script:B_RS -cnotmatch 'expected exactly 1') { throw 'the normal restore does not check the flag count' }
  if (UncondIsUnconditional $script:B_RS) { throw 'the normal restore reads as unconditional; it is not the fallback' }
  return $true }
Case 'U3 a rollback body carrying a count precondition is refused as unconditional' {
  $bad = $script:B_UN + "`ntest `"`$N`" -eq 1 || stop `"expected exactly 1 line`"`n"
  if (UncondIsUnconditional $bad) { throw 'a precondition-bearing body read as unconditional' }
  return $true }
Case 'U4 the rollback clears EVERY matching line, not just the first' {
  # grep -v removes all matches; a sed -i on line 1 would not. Pin the form.
  foreach ($f in @('VOICE_STUDIO','EPISODE_EDIT')) {
    if ($script:B_UN -cnotmatch ("grep -v '\^" + $f + "='")) { throw "the rollback does not grep -v $f" }
  }
  return $true }
Case 'U5 the rollback verifies BOTH gate codes before reporting DISABLED-CONFIRMED' {
  if ($script:B_UN -cnotmatch 'VOICE_STUDIO_OFF') { throw 'the rollback does not check VOICE_STUDIO_OFF' }
  if ($script:B_UN -cnotmatch 'EPISODE_EDIT_OFF') { throw 'the rollback does not check EPISODE_EDIT_OFF' }
  return $true }
Case 'U6 every body reports a RESULT line a caller can parse' {
  if ($script:B_EN -cnotmatch 'TWOGATE-RESULT=')   { throw 'the enable body reports no TWOGATE-RESULT' }
  if ($script:B_RS -cnotmatch 'RESTORE2-RESULT=')  { throw 'the normal restore reports no RESTORE2-RESULT' }
  if ($script:B_UN -cnotmatch 'RESTORE2-RESULT=')  { throw 'the rollback reports no RESTORE2-RESULT' }
  return $true }

# === worker and voice generation ===========================================
Write-Host '== episode-worker preserved, voice generation disabled' -ForegroundColor Cyan
Case 'W1 no body touches episode-worker or episode-voice-worker' {
  foreach ($p in @(@('enable', $script:B_EN), @('restore', $script:B_RS), @('uncond', $script:B_UN))) {
    foreach ($verb in @('pm2 restart episode-worker','pm2 stop','pm2 delete','pm2 start')) {
      if ($p[1] -cmatch [regex]::Escape($verb)) { throw "the $($p[0]) body runs '$verb'" }
    }
  }
  return $true }
Case 'W2 every body reports whether episode-worker and episode-voice-worker are present' {
  foreach ($p in @(@('enable', $script:B_EN), @('restore', $script:B_RS), @('uncond', $script:B_UN))) {
    if ($p[1] -cnotmatch 'episode-worker') { throw "the $($p[0]) body does not report episode-worker" }
    if ($p[1] -cnotmatch 'episode-voice-worker') { throw "the $($p[0]) body does not report episode-voice-worker" }
  }
  return $true }
Case 'W3 no body sets GENERATION_WORKER_ENABLED or VOICE_FROM_FOOTAGE' {
  foreach ($p in @(@('enable', $script:B_EN), @('restore', $script:B_RS), @('uncond', $script:B_UN))) {
    foreach ($f in @('GENERATION_WORKER_ENABLED','VOICE_FROM_FOOTAGE')) {
      if (BodySetsFlag $p[1] $f) { throw "the $($p[0]) body sets $f" }
    }
  }
  return $true }
Case 'W4 the enable body FAILS CLOSED if either is present in dev.env' {
  if ($script:B_EN -cnotmatch "grep -c '\^GENERATION_WORKER_ENABLED='") { throw 'the enable body does not count GENERATION_WORKER_ENABLED' }
  if ($script:B_EN -cnotmatch "grep -c '\^VOICE_FROM_FOOTAGE='") { throw 'the enable body does not count VOICE_FROM_FOOTAGE' }
  return $true }

# === secrets ================================================================
Write-Host '== no credential, signed URL or whole environment file in any output' -ForegroundColor Cyan
Case 'S1 no body prints a whole environment file' {
  foreach ($p in @(@('enable', $script:B_EN), @('restore', $script:B_RS), @('uncond', $script:B_UN))) {
    foreach ($bad in @('cat "$E"','cat $E','cat "$AE"','cat $AE')) {
      # `cat /tmp/d5b.env > "$E"` is a write, not a print; only a bare cat of
      # the env file to stdout would leak it.
      foreach ($line in ($p[1] -split "`n")) {
        if ($line -cmatch [regex]::Escape($bad) -and $line -cnotmatch '>') { throw "the $($p[0]) body prints an environment file: $line" }
      }
    }
  }
  return $true }
Case 'S2 no body contains a secret-shaped token' {
  foreach ($p in @(@('enable', $script:B_EN), @('restore', $script:B_RS), @('uncond', $script:B_UN))) {
    $probe = [string]$p[1] -replace '\b[0-9a-f]{64}\b', '<sha256>'
    foreach ($pat in @('A[KS]IA[0-9A-Z]{12,}', '(?i)secret[_-]?access[_-]?key', 'sk-[A-Za-z0-9_-]{16,}',
                       '(?i)(postgres|mysql|mongodb)://[^\s]*:[^\s]*@', '-----BEGIN [A-Z ]*PRIVATE KEY-----',
                       '(?i)\b[A-Z0-9_]*(PASSWORD|SECRET|TOKEN|APIKEY|API_KEY)[A-Z0-9_]*\s*=\s*\S')) {
      if ($probe -match $pat) { throw "the $($p[0]) body matches a secret pattern: $pat" }
    }
  }
  return $true }
Case 'S3 no body prints a presigned URL' {
  foreach ($p in @(@('enable', $script:B_EN), @('restore', $script:B_RS), @('uncond', $script:B_UN))) {
    if ($p[1] -cmatch 'X-Amz-Signature') { throw "the $($p[0]) body handles a signed URL" }
  }
  return $true }
Case 'S4 the enable body reports the bucket NAME only if at all, never credentials' {
  # The original Stage A enable echoed AWS_S3_BUCKET. The revised body drops
  # that line: a bucket name is not a secret, but it is also not needed here.
  if ($script:B_EN -cmatch 'AWS_S3_BUCKET') { throw 'the enable body still reads AWS_S3_BUCKET' }
  return $true }

# === the originals, as a comparison baseline ===============================
Write-Host '== the ORIGINAL one-gate bodies, as an immutable baseline' -ForegroundColor Cyan
Case 'O1 the shipped file does not carry the original payloads at all' {
  foreach ($n in @('ENABLE_CMD','RESTORE_CMD','UNCOND_CMD')) {
    if ($TXT -cmatch ("(?m)^\`$" + $n + "\s*=\s*'")) { throw "E1-window-v10.ps1 defines `$$n; the originals must not be redefined here" }
  }
  return $true }
Case 'O2 the file extracts the revised names, never the original ones' {
  if ($TXT -cnotmatch "GrabCmd 'ENABLE2_CMD'")  { throw 'the file does not extract ENABLE2_CMD' }
  if ($TXT -cnotmatch "GrabCmd 'RESTORE2_CMD'") { throw 'the file does not extract RESTORE2_CMD' }
  if ($TXT -cnotmatch "GrabCmd 'UNCOND2_CMD'")  { throw 'the file does not extract UNCOND2_CMD' }
  if ($TXT -cmatch "GrabCmd 'ENABLE_CMD'")      { throw 'the file extracts the ORIGINAL ENABLE_CMD' }
  if ($TXT -cmatch "GrabCmd 'RESTORE_CMD'")     { throw 'the file extracts the ORIGINAL RESTORE_CMD' }
  if ($TXT -cmatch "GrabCmd 'UNCOND_CMD'")      { throw 'the file extracts the ORIGINAL UNCOND_CMD' }
  return $true }

# === the timer inventory and the authority of the HTTP gate checks =========
# Added 2026-12-08 after independent review found the restoration diagnostic
# grepping the ONE-GATE unit name. These are textual checks on the shipped
# file, in the style of A1/A2/O1/O2 above -- the payload is a here-string, so
# its text is what there is to check offline.
Write-Host '== the restoration timer inventory names the exact two-gate unit' -ForegroundColor Cyan
Case 'V1 no grep anywhere targets the retained one-gate failsafe unit' {
  # 'd5b-e1-twogate-failsafe' does NOT contain 'd5b-e1-failsafe', so a grep
  # for the one-gate name counts 0 for this window's timer -- and would match
  # the RETAINED timer instead. This is the defect under review.
  foreach ($line in ($TXT -split "`n")) {
    $tl = $line.Trim()
    # Comment lines cannot execute, in PowerShell or in a bash here-string,
    # and the explanation of this very defect names the one-gate unit.
    if ($tl.StartsWith('#')) { continue }
    if ($tl -cnotmatch 'grep') { continue }
    if ($tl -cmatch 'd5b-e1-failsafe') { throw "a grep targets the one-gate unit: $tl" }
  }
  return $true }
Case 'V2 the verification payload greps the two-gate unit through a placeholder' {
  if ($TXT -cnotmatch "grep -c '__FAILSAFE_UNIT__\\.timer'") { throw 'the two-gate timer is not counted by its exact unit name' }
  if ($TXT -cnotmatch "grep -c '__RETAINED_UNIT__\\.timer'") { throw 'the retained timer is not counted separately' }
  return $true }
Case 'V3 both unit placeholders are substituted before the payload is sent' {
  if ($TXT -cnotmatch "Replace\('__FAILSAFE_UNIT__', \`$UNIT_FAILSAFE\)") { throw '__FAILSAFE_UNIT__ is never substituted' }
  if ($TXT -cnotmatch "Replace\('__RETAINED_UNIT__', \`$RETAINED_UNIT\)") { throw '__RETAINED_UNIT__ is never substituted' }
  return $true }
Case 'V4 an unexpanded placeholder is a hard stop, not a warning' {
  # A surviving placeholder would make the grep match a literal
  # '__FAILSAFE_UNIT__.timer' and count 0 -- the same class of defect.
  $i = $TXT.IndexOf("__RETAINED_BACKUP__|__RETAINED_FAILSAFE__|__FAILSAFE_UNIT__|__RETAINED_UNIT__")
  if ($i -lt 0) { throw 'the placeholder guard does not cover all four names' }
  $tail = $TXT.Substring($i, 300)
  if ($tail -cnotmatch 'Die ') { throw 'the placeholder guard does not Die' }
  return $true }
Case 'V5 the two-gate timer count, its is-active and the retained count are all emitted' {
  foreach ($k in @('VERIFY-TIMER-TWOGATE\|', 'VERIFY-TIMER-TWOGATE-ACTIVE\|', 'VERIFY-TIMER-RETAINED\|', 'VERIFY-TIMER-PROBE\|')) {
    if ($TXT -cnotmatch $k) { throw "the payload does not emit $k" }
  }
  return $true }
Case 'V6 the final report prints the two-gate count, its is-active and the retained count' {
  $i = $TXT.IndexOf('E1 FINAL REPORT')
  if ($i -lt 0) { throw 'the final report block was not found' }
  $rep = $TXT.Substring($i)
  if ($rep -cnotmatch 'two-gate timer \$UNIT_FAILSAFE\.timer at verification') { throw 'the report does not print the two-gate timer count' }
  if ($rep -cnotmatch 'is-active: \$fsActive') { throw 'the report does not print the two-gate timer is-active' }
  if ($rep -cnotmatch 'retained one-gate timer \$RETAINED_UNIT\.timer listed') { throw 'the report does not print the retained timer count' }
  if ($rep -cnotmatch 'probe units listed at verification') { throw 'the report does not print the probe count' }
  return $true }
Case 'V7 the caller reads the counts from the keyed lines, not a prose label' {
  if ($TXT -cnotmatch "Grab1 \`$v\.Out 'VERIFY-TIMER-TWOGATE\\\|") { throw 'the two-gate count is not grabbed from its keyed line' }
  if ($TXT -cnotmatch "Grab1 \`$v\.Out 'VERIFY-TIMER-PROBE\\\|") { throw 'the probe count is not grabbed from its keyed line' }
  if ($TXT -cmatch "Grab1 \`$v\.Out 'failsafe timer still armed") { throw 'the old prose-label grab is still present' }
  return $true }
Case 'V8 the CLEAR procedure keeps its own separate verification' {
  if ($TXT -cnotmatch 'CLEAR-TIMER-ACTIVE\|') { throw 'CLEAR no longer reports its own timer state' }
  if ($TXT -cnotmatch 'CLEAR-DONE') { throw 'CLEAR no longer emits its completion marker' }
  if ($TXT -cnotmatch "Replace\('__UNIT__', \`$UNIT_FAILSAFE\)") { throw 'CLEAR does not substitute this window unit' }
  return $true }

Write-Host '== the HTTP gate checks are the authoritative post-restoration evidence' -ForegroundColor Cyan
Case 'V9 both route confirmations are required for the restored verdict' {
  if ($TXT -cnotmatch '\$disabled = \(\$httpVsRestored -and \$httpEeRestored -and \$gateAdminOk\)') { throw 'the restored verdict does not require both routes and the ADMIN read' }
  return $true }
Case 'V10 the /proc read is corroborating and is NOT part of the restored verdict' {
  # The running API is judged by what it serves. A /proc read shows the
  # environment a process was STARTED with, which is a different claim.
  $i = $TXT.IndexOf('$disabled = ($httpVsRestored -and $httpEeRestored -and $gateAdminOk)')
  if ($i -lt 0) { throw 'the restored verdict was not found' }
  $line = $TXT.Substring($i, 80)
  foreach ($bad in @('procCorroborates', 'procVs', 'procEe')) {
    if ($line -cmatch $bad) { throw "the restored verdict depends on $bad" }
  }
  if ($TXT -cnotmatch '\$procCorroborates =') { throw 'the corroborating /proc read is missing entirely' }
  return $true }
Case 'V11 a clean /proc with an unconfirmed route is reported as NOT restored' {
  if ($TXT -cnotmatch 'The routes govern: NOT restored') { throw 'the precedence is not stated where it matters' }
  return $true }
Case 'V12 RestoreVerdict judges the routes BEFORE anything else' {
  # Pin the ordering: a route failure must short-circuit, so no later check
  # can turn an unconfirmed route into a pass.
  $i = $TXT.IndexOf('function RestoreVerdict')
  $body = $TXT.Substring($i, 1400)
  $iRoutes = $body.IndexOf("RouteVerdict 'after-restore'")
  $iFlags  = $body.IndexOf('dev.env VOICE_STUDIO')
  if ($iRoutes -lt 0 -or $iFlags -lt 0) { throw 'RestoreVerdict no longer checks both routes and flags' }
  if ($iRoutes -gt $iFlags) { throw 'the flag check precedes the route check' }
  return $true }

# === the arming gate =======================================================
# These two cases used to hardcode $false, which made them assert "execution is
# not authorized" as an invariant. Once Evoni authorized the attended window
# that invariant is deliberately untrue, and a test that fails on an authorized
# file reports a decision as a defect. They now assert the properties that hold
# at EITHER setting: the constant is exactly one of the two literals, nothing
# reaches outward before it, and a $true setting carries a recorded
# authorization. The arming state itself is printed, not judged.
Write-Host '== the arming gate' -ForegroundColor Cyan
$script:ArmMatch = [regex]::Match($TXT, '(?m)^\$AUTHORIZED_TO_RUN\s*=\s*\$(false|true)\s*$')
Write-Host "   AUTHORIZED_TO_RUN  : `$$(if ($script:ArmMatch.Success) { $script:ArmMatch.Groups[1].Value } else { '(NOT FOUND)' })"
Case 'A1 $AUTHORIZED_TO_RUN is exactly one of the two literals, once' {
  if (-not $script:ArmMatch.Success) { throw 'AUTHORIZED_TO_RUN is not a plain $false or $true assignment' }
  $n = ([regex]::Matches($TXT, '(?m)^\$AUTHORIZED_TO_RUN\s*=')).Count
  if ($n -ne 1) { throw "the constant is assigned $n times; it must be assigned exactly once" }
  return $true }
Case 'A2 nothing reaches outward before the arming gate, at either setting' {
  $i = $script:ArmMatch.Index
  if ($i -lt 1) { throw 'the arming constant was not located' }
  $head = $TXT.Substring(0, $i)
  foreach ($bad in @('Invoke-WebRequest','Invoke-RestMethod','Read-Host','aws ssm','SsmSafe ')) {
    if ($head -cmatch [regex]::Escape($bad)) { throw "'$bad' appears before the arming gate" }
  }
  return $true }
Case 'A3 the refusal block still exists and still exits 2' {
  if ($TXT -cnotmatch 'if \(\(-not \$AUTHORIZED_TO_RUN\)') { throw 'the refusal block is gone: an unauthorized copy could run' }
  if ($TXT -cnotmatch 'PREPARED BUT NOT RUNNABLE') { throw 'the refusal message is gone' }
  if ($TXT -cnotmatch '(?m)^\s*exit 2\s*$') { throw 'the refusal no longer exits 2' }
  return $true }
Case 'A4 a PENDING payload hash is still a hard stop, independent of arming' {
  if ($TXT -cnotmatch "PendingHashes") { throw 'the PENDING-hash guard is gone' }
  if ($TXT -cnotmatch 'if \(\(-not \$AUTHORIZED_TO_RUN\) -or \(@\(\$script:PendingHashes\)\.Count -gt 0\)\)') {
    throw 'the PENDING-hash test is no longer part of the execution gate itself'
  }
  return $true }
Case 'A5 if armed, the authorization is recorded next to the constant' {
  if ($script:ArmMatch.Groups[1].Value -cne 'true') { return $true }
  $i = $script:ArmMatch.Index
  $from = 0
  if ($i -gt 1600) { $from = $i - 1600 }
  $near = $TXT.Substring($from, $i - $from)
  if ($near -cnotmatch 'AUTHORIZED') { throw 'armed with no AUTHORIZED note above the constant' }
  if ($near -cnotmatch 'Evoni') { throw 'armed with no named authorization above the constant' }
  if ($near -cnotmatch '20\d\d-\d\d-\d\d') { throw 'armed with no dated authorization above the constant' }
  return $true }

# ---------------------------------------------------------------------------
Write-Host ''
Write-Host "passed $($script:pass), failed $($script:fail)" -ForegroundColor $(if ($script:fail -eq 0) { 'Green' } else { 'Red' })
if ($script:fail -ne 0) { exit 1 }
