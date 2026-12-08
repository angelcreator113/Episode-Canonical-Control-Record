# ============================================================================
# test-twogate-decisions.ps1  --  offline tests for the two-gate decisions
#                                 (Two-Gate E1 Preparation Authorization, req 10)
# Windows PowerShell 5.1.  Touches no network, no AWS, no database, no box.
#
# WHAT IT TESTS
#   The GATE-DECISIONS region is EXTRACTED VERBATIM from E1-window-v10.ps1 and
#   executed, so these cases exercise the shipped text, not a copy of it.
#   Every function in that region is pure: it takes measured values and
#   returns a verdict. No I/O, so every branch is reachable offline --
#   including the ones a live window must never reach (partial enablement,
#   failed restoration, a fired timer).
#
#   Requirement 10 names five families; each has its own section below:
#     (a) partial enablement          -- EN*
#     (b) failed restoration          -- RS*
#     (c) timer expiry                -- TX*
#     (d) incorrect flag baselines    -- BL*
#     (e) retained-backup protection  -- BK* and FS*
#   Two more families are tested because the authorization depends on them:
#     route verification before/after/after-restore  -- RT*
#     the single dialogue write                      -- SW*
#   And one rule is tested on its own because it is the one that protects the
#   box: 'unconfirmed' is NEVER folded into 'refused' (requirement 6)  -- UC*
#
# WHY THE CANARIES ARE HERE
#   Twice in this programme a harness of mine passed while testing nothing.
#   So: the extraction is asserted to contain every function it claims to
#   test, and every case body must return $true. A vacuous body or a silent
#   extraction failure is a FAIL here.
#
# USAGE
#   powershell -ExecutionPolicy Bypass -File scripts\d5b\test-twogate-decisions.ps1
# ============================================================================

$ErrorActionPreference = 'Stop'
Set-StrictMode -Off

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$V10  = Join-Path $here 'E1-window-v10.ps1'

function RegionOf($path, $name) {
  if (-not (Test-Path $path)) { throw "not found: $path" }
  $txt = [IO.File]::ReadAllText($path)
  $m = [regex]::Match($txt, "(?s)# region $name.*?# endregion $name")
  if (-not $m.Success) { throw "the $name region was not found in $path" }
  # .gitattributes carries `* text=auto`, so these files are CRLF on Windows.
  return ($m.Value -replace "`r`n", "`n")
}

Write-Host '== extraction' -ForegroundColor Cyan
$rg = RegionOf $V10 'GATE-DECISIONS'
Write-Host "   E1-window-v10.ps1 GATE-DECISIONS : $($rg.Length) chars"

$NEEDED = @('function Verdict','function Measured','function BaselineVerdict','function BackupVerdict',
            'function FailsafeNameVerdict','function RouteVerdict','function EnableVerdict',
            'function RestoreVerdict','function FailsafeFiredVerdict','function SingleWriteVerdict')
foreach ($n in $NEEDED) {
  if ($rg -notmatch [regex]::Escape($n)) { throw "extraction canary: '$n' is not in the extracted region" }
}
Write-Host "   all $($NEEDED.Count) functions present       : True"

# The region must be pure. If a verdict function ever grew an SSM call, a
# web request or a Read-Host, these offline cases would stop meaning anything.
foreach ($bad in @('Invoke-WebRequest','Invoke-RestMethod','aws ','Read-Host','Ssm ','SsmSafe ','Out-File','Set-Content')) {
  if ($rg -cmatch [regex]::Escape($bad)) { throw "purity canary: the GATE-DECISIONS region contains '$bad'" }
}
Write-Host '   region is pure (no I/O)             : True'

Invoke-Expression $rg
if (-not (Get-Command RestoreVerdict -ErrorAction SilentlyContinue)) { throw 'extraction canary: RestoreVerdict is not defined after Invoke-Expression' }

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
# Every assertion goes through Expect, so a case cannot pass by returning
# $true without having compared anything.
function Expect($v, $ok, $state) {
  if ($null -eq $v)            { throw 'the function returned nothing' }
  if ($null -eq $v.PSObject.Properties['Ok']) { throw 'the verdict has no Ok field' }
  if ([bool]$v.Ok -ne [bool]$ok) { throw "Ok=$($v.Ok), expected $ok (state=$($v.State), why=$($v.Why))" }
  if ([string]$v.State -ne [string]$state) { throw "State='$($v.State)', expected '$state' (why=$($v.Why))" }
  if ([string]$v.Why -eq '')   { throw 'the verdict carries no reason' }
  return $true
}
function Says($v, $text) {
  if ([string]$v.Why -notlike "*$text*") { throw "the reason does not name '$text': $($v.Why)" }
  return $true
}

$FP   = 'f4840e3b60bb419d8c1420c5ab010d0a11818138f4ab1e022e7cfd6e9db58612'
$FP2  = '0000000000000000000000000000000000000000000000000000000000000000'
$ST   = 'ubuntu:ubuntu|600'
$LN   = '19'
$RB   = 'dev.env.pre-d5b-stageA'
$NB   = 'dev.env.pre-d5b-twogate'
$RF   = '/root/d5b-e1-failsafe.sh'
$NF   = '/root/d5b-e1-twogate-failsafe.sh'

# === Measured: the primitive every 'unconfirmed' rests on ==================
Write-Host '== Measured (the primitive behind every unconfirmed verdict)' -ForegroundColor Cyan
Case 'M1 $null is not measured'       { if (Measured $null)  { throw 'null read as measured' }; return $true }
Case 'M2 empty string is not measured'{ if (Measured '')     { throw 'empty string read as measured' }; return $true }
Case 'M3 "0" IS measured'             { if (-not (Measured '0')) { throw '"0" read as unmeasured -- a real zero count would be lost' }; return $true }
Case 'M4 0 IS measured'               { if (-not (Measured 0))   { throw '0 read as unmeasured' }; return $true }
Case 'M5 404 IS measured'             { if (-not (Measured 404)) { throw '404 read as unmeasured' }; return $true }

# === (d) incorrect flag baselines ==========================================
Write-Host '== (d) incorrect flag baselines' -ForegroundColor Cyan
Case 'BL1 all four counts zero is the authorized baseline' { Expect (BaselineVerdict '0' '0' '0' '0') $true 'confirmed' }
Case 'BL2 VOICE_STUDIO already in dev.env is refused' {
  $v = BaselineVerdict '1' '0' '0' '0'; [void](Expect $v $false 'refused'); Says $v 'VOICE_STUDIO' }
Case 'BL3 EPISODE_EDIT already in dev.env is refused' {
  $v = BaselineVerdict '0' '1' '0' '0'; [void](Expect $v $false 'refused'); Says $v 'EPISODE_EDIT' }
Case 'BL4 VOICE_STUDIO already in app.env is refused' {
  $v = BaselineVerdict '0' '0' '1' '0'; [void](Expect $v $false 'refused'); Says $v 'app.env' }
Case 'BL5 EPISODE_EDIT already in app.env is refused' {
  $v = BaselineVerdict '0' '0' '0' '1'; [void](Expect $v $false 'refused'); Says $v 'app.env' }
Case 'BL6 a duplicate line (count 2) is refused, not read as "set"' {
  $v = BaselineVerdict '2' '0' '0' '0'; Expect $v $false 'refused' }
Case 'BL7 an unmeasured dev.env count is unconfirmed, never a pass' {
  $v = BaselineVerdict $null '0' '0' '0'; Expect $v $false 'unconfirmed' }
Case 'BL8 an unmeasured app.env count is unconfirmed, never a pass' {
  $v = BaselineVerdict '0' '0' '0' $null; Expect $v $false 'unconfirmed' }

# === (e) retained-backup protection ========================================
Write-Host '== (e) retained-backup protection (requirement 2)' -ForegroundColor Cyan
Case 'BK1 retained present, new absent is the only authorized state' {
  Expect (BackupVerdict 'yes' 'no' $RB $NB) $true 'confirmed' }
Case 'BK2 the retained Stage A backup missing is refused' {
  $v = BackupVerdict 'no' 'no' $RB $NB; [void](Expect $v $false 'refused'); Says $v $RB }
Case 'BK3 an unexplained pre-existing two-gate backup is refused' {
  $v = BackupVerdict 'yes' 'yes' $RB $NB; [void](Expect $v $false 'refused'); Says $v $NB }
Case 'BK4 both wrong is still refused' { Expect (BackupVerdict 'no' 'yes' $RB $NB) $false 'refused' }
Case 'BK5 unmeasured retained presence is unconfirmed, never a pass' {
  Expect (BackupVerdict $null 'no' $RB $NB) $false 'unconfirmed' }
Case 'BK6 unmeasured new-file presence is unconfirmed, never a pass' {
  Expect (BackupVerdict 'yes' $null $RB $NB) $false 'unconfirmed' }
Case 'BK7 the two names must differ: a same-name window would overwrite Stage A' {
  $v = BackupVerdict 'yes' 'no' $RB $RB; Expect $v $false 'refused' }

Write-Host '== (e) retained-failsafe protection (requirement 3)' -ForegroundColor Cyan
Case 'FS1 distinct file and unit names are accepted' {
  Expect (FailsafeNameVerdict $RF $NF 'd5b-e1-failsafe' 'd5b-e1-twogate-failsafe') $true 'confirmed' }
Case 'FS2 reusing the E1 failsafe path is refused' {
  $v = FailsafeNameVerdict $RF $RF 'd5b-e1-failsafe' 'd5b-e1-twogate-failsafe'; Expect $v $false 'refused' }
Case 'FS3 reusing the E1 systemd unit name is refused' {
  $v = FailsafeNameVerdict $RF $NF 'd5b-e1-failsafe' 'd5b-e1-failsafe'; Expect $v $false 'refused' }

# === routes, independently, at each of the three phases ====================
Write-Host '== route verification, independently, at each phase (requirement 7)' -ForegroundColor Cyan
Case 'RT1 before: both 404 with their own codes' {
  Expect (RouteVerdict 'before' 404 'VOICE_STUDIO_OFF' 404 'EPISODE_EDIT_OFF') $true 'confirmed' }
Case 'RT2 before: Voice Studio already open is refused' {
  $v = RouteVerdict 'before' 200 $null 404 'EPISODE_EDIT_OFF'; Expect $v $false 'refused' }
Case 'RT3 before: Episode Editor already open is refused' {
  $v = RouteVerdict 'before' 404 'VOICE_STUDIO_OFF' 200 $null; Expect $v $false 'refused' }
Case 'RT4 before: the right status with the WRONG code is refused' {
  $v = RouteVerdict 'before' 404 'EPISODE_EDIT_OFF' 404 'EPISODE_EDIT_OFF'; Expect $v $false 'refused' }
Case 'RT5 before: a 404 with no code at all is refused (a 404 alone is not the gate)' {
  $v = RouteVerdict 'before' 404 $null 404 'EPISODE_EDIT_OFF'; [void](Expect $v $false 'refused'); Says $v 'expected VOICE_STUDIO_OFF' }
Case 'RT6 after-enable: both 200' {
  Expect (RouteVerdict 'after-enable' 200 $null 200 $null) $true 'confirmed' }
Case 'RT7 after-enable: one still 404 is PARTIAL, and refused' {
  $v = RouteVerdict 'after-enable' 200 $null 404 'EPISODE_EDIT_OFF'; Expect $v $false 'refused' }
Case 'RT8 after-restore: both 404 with their own codes' {
  Expect (RouteVerdict 'after-restore' 404 'VOICE_STUDIO_OFF' 404 'EPISODE_EDIT_OFF') $true 'confirmed' }
Case 'RT9 after-restore: either route still 200 is refused' {
  $v = RouteVerdict 'after-restore' 404 'VOICE_STUDIO_OFF' 200 $null; Expect $v $false 'refused' }
Case 'RT10 a 500 is a MEASURED disagreement, so refused -- and never read as closed' {
  # Corrected 2026-12-08 after the suite's first real run. I had expected
  # 'unconfirmed'. A 500 means the route ANSWERED, with something inconsistent
  # with a closed gate; 'unconfirmed' is for a measurement that was never
  # taken. UC3 below asserts that same property, so the original expectation
  # contradicted the suite's own principle. Both verdicts block the window;
  # the classification is what the window reports. The code was right.
  $v = RouteVerdict 'after-restore' 500 $null 404 'EPISODE_EDIT_OFF'
  [void](Expect $v $false 'refused')
  if ([bool]$v.Ok) { throw 'a 500 read as a closed gate' }
  Says $v '500' }
Case 'RT11 an unmeasured status is unconfirmed at every phase' {
  [void](Expect (RouteVerdict 'before'        $null $null 404 'EPISODE_EDIT_OFF') $false 'unconfirmed')
  [void](Expect (RouteVerdict 'after-enable'  200   $null $null $null)            $false 'unconfirmed')
  Expect (RouteVerdict 'after-restore' 404 'VOICE_STUDIO_OFF' $null $null) $false 'unconfirmed' }
Case 'RT12 status 0 means the route did not answer: unconfirmed, never closed' {
  Expect (RouteVerdict 'after-restore' 0 $null 404 'EPISODE_EDIT_OFF') $false 'unconfirmed' }
Case 'RT13 an unknown phase is refused, not silently accepted' {
  $v = RouteVerdict 'whenever' 404 'VOICE_STUDIO_OFF' 404 'EPISODE_EDIT_OFF'; Expect $v $false 'refused' }

# === (a) partial enablement ================================================
Write-Host '== (a) partial enablement (requirements 4 and 5)' -ForegroundColor Cyan
Case 'EN1 both gates open after one change and one restart' {
  Expect (EnableVerdict 'yes' 200 200) $true 'confirmed' }
Case 'EN2 Voice Studio open, Editor closed: PARTIAL, restore both' {
  $v = EnableVerdict 'yes' 200 404; [void](Expect $v $false 'refused'); Says $v 'PARTIAL' }
Case 'EN3 Editor open, Voice Studio closed: PARTIAL, restore both' {
  $v = EnableVerdict 'yes' 404 200; [void](Expect $v $false 'refused'); Says $v 'PARTIAL' }
Case 'EN4 neither open but the command WAS sent: unconfirmed, restore both' {
  $v = EnableVerdict 'yes' 404 404; [void](Expect $v $false 'unconfirmed'); Says $v 'possibly enabled' }
Case 'EN5 neither measured and the command WAS sent: unconfirmed, restore both' {
  $v = EnableVerdict 'yes' $null $null; [void](Expect $v $false 'unconfirmed'); Says $v 'possibly enabled' }
Case 'EN6 one measured 200 and one unmeasured is PARTIAL, not confirmed' {
  $v = EnableVerdict 'yes' 200 $null; Expect $v $false 'refused' }
Case 'EN7 the command was never sent: refused, and nothing to restore' {
  $v = EnableVerdict 'no' $null $null; [void](Expect $v $false 'refused'); Says $v 'not sent' }

# === (b) failed restoration ================================================
Write-Host '== (b) failed restoration (requirements 5 and 7)' -ForegroundColor Cyan
$R_OK = { param($o) RestoreVerdict 'yes' 404 'VOICE_STUDIO_OFF' 404 'EPISODE_EDIT_OFF' '0' '0' $FP $FP $ST $ST $LN $LN }
Case 'RS1 both gates closed and dev.env byte-identical' { Expect (& $R_OK) $true 'confirmed' }
Case 'RS2 Voice Studio route still open is refused' {
  $v = RestoreVerdict 'yes' 200 $null 404 'EPISODE_EDIT_OFF' '0' '0' $FP $FP $ST $ST $LN $LN
  [void](Expect $v $false 'refused'); Says $v 'routes' }
Case 'RS3 Editor route still open is refused' {
  $v = RestoreVerdict 'yes' 404 'VOICE_STUDIO_OFF' 200 $null '0' '0' $FP $FP $ST $ST $LN $LN
  Expect $v $false 'refused' }
Case 'RS4 VOICE_STUDIO still in dev.env is refused even with 404s' {
  $v = RestoreVerdict 'yes' 404 'VOICE_STUDIO_OFF' 404 'EPISODE_EDIT_OFF' '1' '0' $FP $FP $ST $ST $LN $LN
  [void](Expect $v $false 'refused'); Says $v 'VOICE_STUDIO' }
Case 'RS5 EPISODE_EDIT still in dev.env is refused even with 404s' {
  $v = RestoreVerdict 'yes' 404 'VOICE_STUDIO_OFF' 404 'EPISODE_EDIT_OFF' '0' '1' $FP $FP $ST $ST $LN $LN
  [void](Expect $v $false 'refused'); Says $v 'EPISODE_EDIT' }
Case 'RS6 a changed fingerprint is refused: some other line moved' {
  $v = RestoreVerdict 'yes' 404 'VOICE_STUDIO_OFF' 404 'EPISODE_EDIT_OFF' '0' '0' $FP2 $FP $ST $ST $LN $LN
  [void](Expect $v $false 'refused'); Says $v 'fingerprint' }
Case 'RS7 changed owner/mode is refused' {
  $v = RestoreVerdict 'yes' 404 'VOICE_STUDIO_OFF' 404 'EPISODE_EDIT_OFF' '0' '0' $FP $FP 'root:root|644' $ST $LN $LN
  [void](Expect $v $false 'refused'); Says $v 'owner/mode' }
Case 'RS8 a changed line count is refused' {
  $v = RestoreVerdict 'yes' 404 'VOICE_STUDIO_OFF' 404 'EPISODE_EDIT_OFF' '0' '0' $FP $FP $ST $ST '20' $LN
  [void](Expect $v $false 'refused'); Says $v 'line count' }
Case 'RS9 restoration not attempted is refused' {
  $v = RestoreVerdict 'no' $null $null $null $null $null $null $null $FP $null $ST $null $LN
  [void](Expect $v $false 'refused'); Says $v 'not attempted' }
Case 'RS10 an unmeasured flag count after restoration is unconfirmed' {
  $v = RestoreVerdict 'yes' 404 'VOICE_STUDIO_OFF' 404 'EPISODE_EDIT_OFF' '0' $null $FP $FP $ST $ST $LN $LN
  Expect $v $false 'unconfirmed' }
Case 'RS11 an unmeasured fingerprint after restoration is unconfirmed' {
  $v = RestoreVerdict 'yes' 404 'VOICE_STUDIO_OFF' 404 'EPISODE_EDIT_OFF' '0' '0' $null $FP $ST $ST $LN $LN
  Expect $v $false 'unconfirmed' }
Case 'RS12 an unmeasured route after restoration is unconfirmed, never a pass' {
  $v = RestoreVerdict 'yes' $null $null 404 'EPISODE_EDIT_OFF' '0' '0' $FP $FP $ST $ST $LN $LN
  Expect $v $false 'unconfirmed' }

# === (c) timer expiry ======================================================
Write-Host '== (c) timer expiry (requirement 5)' -ForegroundColor Cyan
Case 'TX1 the failsafe did not fire' { Expect (FailsafeFiredVerdict 'no' '0' '0') $true 'confirmed' }
Case 'TX2 it fired and closed both gates: the window ended early, not a pass' {
  $v = FailsafeFiredVerdict 'yes' '0' '0'; [void](Expect $v $false 'refused'); Says $v 'ended early' }
Case 'TX3 it fired and left VOICE_STUDIO set: this failsafe does not close both gates' {
  $v = FailsafeFiredVerdict 'yes' '1' '0'; [void](Expect $v $false 'refused'); Says $v 'VOICE_STUDIO' }
Case 'TX4 it fired and left EPISODE_EDIT set -- exactly what the retained single-gate failsafe would do' {
  $v = FailsafeFiredVerdict 'yes' '0' '1'; [void](Expect $v $false 'refused'); Says $v 'EPISODE_EDIT' }
Case 'TX5 whether it fired was not measured: unconfirmed' {
  Expect (FailsafeFiredVerdict $null $null $null) $false 'unconfirmed' }
Case 'TX6 it fired and the flags were not measured: unconfirmed, never "closed"' {
  Expect (FailsafeFiredVerdict 'yes' $null $null) $false 'unconfirmed' }

# === the single dialogue write =============================================
Write-Host '== the single dialogue write (requirement 8)' -ForegroundColor Cyan
Case 'SW1 one placement and one revision' { Expect (SingleWriteVerdict 1 '7' '8') $true 'confirmed' }
Case 'SW2 two placements is refused' {
  $v = SingleWriteVerdict 2 '7' '8'; [void](Expect $v $false 'refused'); Says $v 'exactly 1 dialogue placement' }
Case 'SW3 no placement is refused' { Expect (SingleWriteVerdict 0 '7' '7') $false 'refused' }
Case 'SW4 one placement but revision +2 is refused' {
  $v = SingleWriteVerdict 1 '7' '9'; [void](Expect $v $false 'refused'); Says $v 'edit_revision moved by 2' }
Case 'SW5 one placement and no revision change is refused' {
  Expect (SingleWriteVerdict 1 '7' '7') $false 'refused' }
Case 'SW6 an unmeasured revision is unconfirmed, never a pass' {
  Expect (SingleWriteVerdict 1 '7' $null) $false 'unconfirmed' }
Case 'SW7 revision 0 -> 1 is a legitimate first write, not an unmeasured one' {
  Expect (SingleWriteVerdict 1 '0' '1') $true 'confirmed' }

# === requirement 6: unconfirmed is never folded into refused ================
Write-Host '== requirement 6: an uncertain measurement never reads as "the gate was not enabled"' -ForegroundColor Cyan
Case 'UC1 every unmeasured input yields state "unconfirmed", not "refused"' {
  $un = @(
    (BaselineVerdict $null '0' '0' '0'),
    (BackupVerdict $null 'no' $RB $NB),
    (RouteVerdict 'before' $null $null 404 'EPISODE_EDIT_OFF'),
    (EnableVerdict 'yes' $null $null),
    (RestoreVerdict 'yes' 404 'VOICE_STUDIO_OFF' 404 'EPISODE_EDIT_OFF' '0' $null $FP $FP $ST $ST $LN $LN),
    (FailsafeFiredVerdict 'yes' $null $null),
    (SingleWriteVerdict 1 '7' $null)
  )
  foreach ($v in $un) {
    if ([string]$v.State -ne 'unconfirmed') { throw "an unmeasured input produced state '$($v.State)': $($v.Why)" }
    if ([bool]$v.Ok) { throw "an unmeasured input produced Ok=True: $($v.Why)" }
  }
  if ($un.Count -ne 7) { throw "expected 7 verdicts, built $($un.Count)" }
  return $true }
Case 'UC2 no unconfirmed verdict is ever Ok, and no verdict is Ok without state "confirmed"' {
  $all = @(
    (BaselineVerdict '0' '0' '0' '0'), (BaselineVerdict '1' '0' '0' '0'), (BaselineVerdict $null '0' '0' '0'),
    (BackupVerdict 'yes' 'no' $RB $NB), (BackupVerdict 'yes' 'yes' $RB $NB),
    (EnableVerdict 'yes' 200 200), (EnableVerdict 'yes' 200 404), (EnableVerdict 'yes' $null $null),
    (FailsafeFiredVerdict 'no' '0' '0'), (FailsafeFiredVerdict 'yes' '0' '0'),
    (SingleWriteVerdict 1 '7' '8'), (SingleWriteVerdict 2 '7' '8')
  )
  foreach ($v in $all) {
    if ([bool]$v.Ok -and [string]$v.State -ne 'confirmed') { throw "Ok=True with state '$($v.State)': $($v.Why)" }
    if ([string]$v.State -notin @('confirmed','refused','unconfirmed')) { throw "unknown state '$($v.State)'" }
  }
  if ($all.Count -ne 12) { throw "expected 12 verdicts, built $($all.Count)" }
  return $true }
Case 'UC3 "refused" is reserved for a measured failure: no case here refuses on an unmeasured input alone' {
  # The inverse of UC1, stated as a property: for each function, swapping one
  # measured value for $null must change the state away from 'refused'.
  $pairs = @(
    @{ ok = (BaselineVerdict '1' '0' '0' '0');            un = (BaselineVerdict $null '0' '0' '0') },
    @{ ok = (BackupVerdict 'no' 'no' $RB $NB);            un = (BackupVerdict $null 'no' $RB $NB) },
    @{ ok = (FailsafeFiredVerdict 'yes' '1' '0');         un = (FailsafeFiredVerdict 'yes' $null '0') },
    @{ ok = (SingleWriteVerdict 2 '7' '8');               un = (SingleWriteVerdict 2 '7' $null) }
  )
  foreach ($p in $pairs) {
    if ([string]$p.ok.State -ne 'refused')     { throw "the measured case was not 'refused': $($p.ok.State) / $($p.ok.Why)" }
    if ([string]$p.un.State -ne 'unconfirmed') { throw "the unmeasured case read as '$($p.un.State)': $($p.un.Why)" }
  }
  return $true }

# ---------------------------------------------------------------------------
Write-Host ''
Write-Host "passed $($script:pass), failed $($script:fail)" -ForegroundColor $(if ($script:fail -eq 0) { 'Green' } else { 'Red' })
if ($script:fail -ne 0) { exit 1 }
