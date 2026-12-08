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
            'function RestoreVerdict','function FailsafeFiredVerdict','function SingleWriteVerdict',
            'function AuthPrecheckVerdict')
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
# AP* -- the early ADMIN credential precheck
# ("E1 Token Precheck and Artifact Preservation", Evoni, 2026-12-08)
#
# No live credential appears anywhere below. Every case is a SYNTHETIC pair of
# (status, code) answers of exactly the shape TryApi returns, including the
# expired-token outcome the second attended window actually measured
# (401 AUTH_INVALID_TOKEN) and the non-ADMIN outcome
# (403 AUTH_GROUP_REQUIRED), which cannot be produced on the box without
# holding a non-ADMIN token.
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '== AP  early ADMIN credential precheck' -ForegroundColor Cyan

Case 'AP1 positive control: ADMIN GET 200 with the plain GET also 200 is confirmed' {
  $v = AuthPrecheckVerdict 200 '(2xx)' 200 '(2xx)'
  [void](Expect $v $true 'confirmed')
  return (Says $v 'returned 200 through requireAuth') }

Case 'AP2 expired or invalid token: 401 AUTH_INVALID_TOKEN is REFUSED and names the code' {
  # This is the pair the second attended window measured on 2026-12-08.
  $v = AuthPrecheckVerdict 401 'AUTH_INVALID_TOKEN' 401 'AUTH_INVALID_TOKEN'
  [void](Expect $v $false 'refused')
  return (Says $v 'AUTH_INVALID_TOKEN') }

Case 'AP3 non-ADMIN: 403 AUTH_GROUP_REQUIRED is REFUSED even though the plain GET returned 200' {
  $v = AuthPrecheckVerdict 200 '(2xx)' 403 'AUTH_GROUP_REQUIRED'
  [void](Expect $v $false 'refused')
  return (Says $v 'no ADMIN group') }

Case 'AP4 service unavailability is NOT a credential refusal: 503 AUTH_SERVICE_UNAVAILABLE is unconfirmed' {
  $v = AuthPrecheckVerdict 503 'AUTH_SERVICE_UNAVAILABLE' 503 'AUTH_SERVICE_UNAVAILABLE'
  [void](Expect $v $false 'unconfirmed')
  return (Says $v 'not a verdict on the credential') }

Case 'AP5 auth misconfiguration: 500 AUTH_CONFIG_MISSING is unconfirmed, not refused' {
  $v = AuthPrecheckVerdict 500 'AUTH_CONFIG_MISSING' 500 'AUTH_CONFIG_MISSING'
  return (Expect $v $false 'unconfirmed') }

Case 'AP6 our own header defects are refusals: AUTH_REQUIRED and AUTH_INVALID_FORMAT' {
  [void](Expect (AuthPrecheckVerdict 401 'AUTH_REQUIRED' 401 'AUTH_REQUIRED') $false 'refused')
  [void](Expect (AuthPrecheckVerdict 401 'AUTH_INVALID_FORMAT' 401 'AUTH_INVALID_FORMAT') $false 'refused')
  return $true }

Case 'AP7 no answer at all from the ADMIN probe is unconfirmed' {
  [void](Expect (AuthPrecheckVerdict 200 '(2xx)' 0 '(no body recovered)') $false 'unconfirmed')
  [void](Expect (AuthPrecheckVerdict 200 '(2xx)' $null $null) $false 'unconfirmed')
  return $true }

Case 'AP8 the ADMIN probe route not being deployed is unconfirmed, never confirmed' {
  $v = AuthPrecheckVerdict 200 '(2xx)' 404 '(body not json)'
  [void](Expect $v $false 'unconfirmed')
  return (Says $v 'not served by the deployed revision') }

Case 'AP9 the /shows handler 503 (models initializing) does not block a good ADMIN 200' {
  # That 503 is emitted AFTER requireAuth passed, so it is a service answer,
  # not an authentication answer.
  $v = AuthPrecheckVerdict 503 '(none in body)' 200 '(2xx)'
  return (Expect $v $true 'confirmed') }

Case 'AP10 contradiction: ADMIN 200 while the plain GET is refused is unconfirmed' {
  [void](Expect (AuthPrecheckVerdict 401 'AUTH_INVALID_TOKEN' 200 '(2xx)') $false 'unconfirmed')
  [void](Expect (AuthPrecheckVerdict 503 'AUTH_SERVICE_UNAVAILABLE' 200 '(2xx)') $false 'unconfirmed')
  [void](Expect (AuthPrecheckVerdict 0 '(no body recovered)' 200 '(2xx)') $false 'unconfirmed')
  return $true }

Case 'AP11 a 200 from the requireAuth-only route can NEVER confirm ADMIN on its own' {
  # Evoni, 2026-12-08: "Do not treat any authenticated 200 response as proof
  # of ADMIN membership without supporting source evidence." GET /shows is
  # requireAuth ALONE (src/routes/shows.js:128), so for every answer the
  # ADMIN-protected route can give except 200, a /shows 200 must not rescue it.
  foreach ($a in @(@(401,'AUTH_INVALID_TOKEN'), @(401,'AUTH_REQUIRED'), @(401,'AUTH_INVALID_FORMAT'),
                   @(403,'AUTH_GROUP_REQUIRED'), @(503,'AUTH_SERVICE_UNAVAILABLE'), @(500,'AUTH_CONFIG_MISSING'),
                   @(404,'(body not json)'), @(429,'(none in body)'), @(0,'(no body recovered)'))) {
    $v = AuthPrecheckVerdict 200 '(2xx)' $a[0] $a[1]
    if ([bool]$v.Ok) { throw "a /shows 200 confirmed ADMIN while the ADMIN probe answered $($a[0]) $($a[1]): $($v.Why)" }
    if ([string]$v.State -eq 'confirmed') { throw "state 'confirmed' with the ADMIN probe at $($a[0])" }
  }
  return $true }

Case 'AP12 fail closed: only an ADMIN-probe 200 can ever return Ok' {
  foreach ($as in @(0,200,201,204,301,400,401,403,404,429,500,502,503,504)) {
    foreach ($ac in @('(2xx)','AUTH_INVALID_TOKEN','AUTH_GROUP_REQUIRED','AUTH_SERVICE_UNAVAILABLE','AUTH_CONFIG_MISSING','(none in body)')) {
      foreach ($ss in @(0,200,401,403,503)) {
        $v = AuthPrecheckVerdict $ss '(none in body)' $as $ac
        if ([bool]$v.Ok -and $as -ne 200) { throw "Ok with the ADMIN probe at $as ($ac)" }
        if ([bool]$v.Ok -ne ([string]$v.State -eq 'confirmed')) { throw "Ok and State disagree at admin=$as shows=$ss" }
        if ([string]$v.Why -eq '') { throw "no reason given at admin=$as ($ac) shows=$ss" }
      }
    }
  }
  return $true }

Case 'AP13 a rejection and an unavailability are never folded together' {
  $rej = AuthPrecheckVerdict 200 '(2xx)' 401 'AUTH_INVALID_TOKEN'
  $una = AuthPrecheckVerdict 200 '(2xx)' 503 'AUTH_SERVICE_UNAVAILABLE'
  if ([string]$rej.State -ne 'refused')     { throw "a token rejection read as '$($rej.State)'" }
  if ([string]$una.State -ne 'unconfirmed') { throw "a service failure read as '$($una.State)'" }
  if ([string]$rej.State -eq [string]$una.State) { throw 'rejection and unavailability share a state' }
  return $true }

Case 'AP14 codes are compared case-sensitively: a lookalike code is not read as the known one' {
  $v = AuthPrecheckVerdict 200 '(2xx)' 403 'auth_group_required'
  [void](Expect $v $false 'refused')
  return (Says $v 'with code') }

Case 'AP15 the verdict never carries token material or a URL' {
  foreach ($as in @(0,200,401,403,404,500,503)) {
    $v = AuthPrecheckVerdict 200 '(2xx)' $as 'AUTH_INVALID_TOKEN'
    if ([string]$v.Why -cmatch 'Bearer|eyJ|https?://') { throw "the reason leaks a header, token or URL: $($v.Why)" }
  }
  return $true }

# --- where the precheck sits in the window (a property of the FILE) --------
Case 'AP16 the precheck runs before the wrapper file, before both timers and before the restoring try{}' {
  $txt = ([IO.File]::ReadAllText($V10)) -replace "`r`n", "`n"
  $call = $txt.IndexOf('$pc = AuthPrecheckVerdict ')
  if ($call -lt 0) { throw 'the precheck is never called in E1-window-v10.ps1' }
  foreach ($m in @('# PHASE 4 -- write the failsafe wrapper',
                   '# PHASE 5 -- side-effect-free timer probe',
                   '# PHASE 6 -- arm the 60-minute failsafe BEFORE the gate is enabled',
                   '# EVERYTHING BELOW RESTORES IN finally{}')) {
    $at = $txt.IndexOf($m)
    if ($at -lt 0)    { throw "marker not found in the window script: $m" }
    if ($call -gt $at) { throw "the precheck is called AFTER '$m'" }
  }
  return $true }

Case 'AP17 the token is read exactly once, and the precheck follows that read' {
  $txt = ([IO.File]::ReadAllText($V10)) -replace "`r`n", "`n"
  # Count the READ itself, not the word: the file's header comment mentions
  # -AsSecureString when it describes how the token is handled.
  $n = ([regex]::Matches($txt, [regex]::Escape("Read-Host 'ADMIN access token (not echoed)' -AsSecureString"))).Count
  if ($n -ne 1) { throw "the token is read $n times; the block must have been MOVED, not copied" }
  $read = $txt.IndexOf("Read-Host 'ADMIN access token (not echoed)' -AsSecureString")
  $call = $txt.IndexOf('$pc = AuthPrecheckVerdict ')
  if ($call -lt $read) { throw 'the precheck is called before the token is read' }
  return $true }

Case 'AP18 a failed precheck stops the window and arms nothing' {
  $txt = ([IO.File]::ReadAllText($V10)) -replace "`r`n", "`n"
  $call = $txt.IndexOf('$pc = AuthPrecheckVerdict ')
  $len = 1600
  if (($call + $len) -gt $txt.Length) { $len = $txt.Length - $call }
  $tail = $txt.Substring($call, $len)
  if ($tail -notmatch 'if \(-not \$pc\.Ok\)') { throw 'the precheck verdict is never acted on' }
  if ($tail -notmatch 'Die "credential precheck') { throw 'a failed precheck does not stop the window' }
  return $true }

# --- OP: the operator step, rewritten under the Voice UI Audit Decision -----
# These are structural: they read the shipped window script. The operator step
# cannot be exercised without a human at a browser, so what IS checkable is
# that the instructions name the two real locations, that the three new
# symptom gates sit BEFORE the placement question, and that the report cannot
# claim a placement it did not measure.

Case 'OP1 the operator step names the new tab and both real take locations' {
  $txt = ([IO.File]::ReadAllText($V10)) -replace "`r`n", "`n"
  $at = $txt.IndexOf('================= OPERATOR STEP ==================')
  if ($at -lt 0) { throw 'the OPERATOR STEP banner is gone' }
  # Bounded by the block's OWN closing banner, never a fixed character count.
  # This case used to read a fixed 4000 characters; Priority 2 lengthened the
  # block to 8258 and pushed 'DIALOGUE lane' (offset 4221) and 'placement
  # control' (5588) outside that window, so the case would have failed on a
  # file that is correct. Same defect as the one that cost OP5 a run (draft
  # section 16.8) and the one that spent the sixth window: a check that cannot
  # see its own subject.
  $stop = $txt.IndexOf('==================================================', $at + 60)
  if ($stop -lt 0) { throw 'the operator step has no closing banner' }
  $blk = $txt.Substring($at, $stop - $at)
  foreach ($m in @('NEW browser tab', 'ASSETS tab', 'ALL', 'Approved take',
                   'AUDIO tab', 'Dialogue: approved takes', 'DIALOGUE lane',
                   'placement control')) {
    if ($blk -cnotmatch [regex]::Escape($m)) { throw "the operator step no longer says: $m" }
  }
  # the old wording named a place that does not exist in the Editor
  if ($blk -cmatch 'Voice tab') { throw 'the operator step points at a Voice tab, which the Editor does not have' }
  return $true }

Case 'OP2 the five symptom gates come BEFORE the placement question' {
  $txt = ([IO.File]::ReadAllText($V10)) -replace "`r`n", "`n"
  # Single-quoted throughout: a PowerShell array literal binds + across the
  # commas, so @("$" + "a", "$" + "b") adds "$" to an ARRAY and stringifies it
  # into one element. Caught on the laptop, 2026-12-08.
  $placed = $txt.IndexOf('$placed = AskYN')
  if ($placed -lt 0) { throw 'the placement question is gone' }
  if ($txt -cnotmatch "placed = AskYN 'Was the line placed in the Dialogue lane") {
    throw 'the placement question no longer asks about the Dialogue lane'
  }
  foreach ($g in @('$loaded = AskYN', '$seen = AskYN', '$dlane = AskYN', '$ctrl = AskYN', '$cname = AskYN')) {
    $at = $txt.IndexOf($g)
    if ($at -lt 0)       { throw "operator gate missing: $g" }
    if ($at -gt $placed) { throw "operator gate '$g' is asked AFTER the placement question" }
  }
  return $true }

Case 'OP3 each symptom gate records the symptom, scrubs it, and stops' {
  $txt = ([IO.File]::ReadAllText($V10)) -replace "`r`n", "`n"
  foreach ($g in @('$loaded', '$seen', '$dlane', '$ctrl', '$cname')) {
    $at = $txt.IndexOf($g + ' = AskYN')
    if ($at -lt 0) { throw "operator gate missing: $g" }
    $len = 700
    if (($at + $len) -gt $txt.Length) { $len = $txt.Length - $at }
    $blk = $txt.Substring($at, $len)
    if ($blk -cnotmatch ([regex]::Escape($g) + " -cne 'y'")) { throw "$g is not compared case-sensitively against 'y'" }
    if ($blk -cnotmatch 'Rec "operator:')       { throw "$g does not record the symptom" }
    if ($blk -cnotmatch 'Symptom: \$\(Scrub ')  { throw "$g records a symptom that is not scrubbed" }
    if ($blk -cnotmatch 'Die ')                 { throw "$g does not stop the window" }
  }
  return $true }

Case 'OP4 the placement report lines are gated on measured placement evidence' {
  $txt = ([IO.File]::ReadAllText($V10)) -replace "`r`n", "`n"
  if ($txt -cnotmatch '\$placementProven = \(\(Measured \$script:ItemId\) -and \(Measured \$script:RevAfter\)\)') {
    throw 'the report no longer derives placementProven from the two measured values'
  }
  $at = $txt.IndexOf('$placementProven = ')
  if ($at -lt 0) { throw 'placementProven is not assigned at all' }
  $len = 1400
  if (($at + $len) -gt $txt.Length) { $len = $txt.Length - $at }
  $blk = $txt.Substring($at, $len)
  if ($blk -cnotmatch 'if \(\$placementProven\) \{') { throw 'the four lines are not inside if ($placementProven)' }
  # the policy sentence must exist only on the proven branch
  $yes = ([regex]::Matches($txt, [regex]::Escape('placement retained     : yes'))).Count
  if ($yes -ne 1) { throw "'placement retained : yes' appears $yes times; it must appear once, on the proven branch" }
  $nots = ([regex]::Matches($blk, 'NOT PERFORMED')).Count
  if ($nots -lt 4) { throw "only $nots NOT PERFORMED lines on the unproven branch; all four must print it" }
  return $true }

Case 'OP1b the operator step reflects the real interface: hover, focus, scroll, and the control''s own name' {
  $txt = ([IO.File]::ReadAllText($V10)) -replace "`r`n", "`n"
  $op = $txt.IndexOf('================= OPERATOR STEP ==================')
  if ($op -lt 0) { throw 'the operator banner is gone' }
  $end = $txt.IndexOf('==================================================', $op + 60)
  if ($end -lt 0) { throw 'the operator step has no closing banner' }
  $blk = $txt.Substring($op, $end - $op)
  # Evoni, 2026-12-08, Priority 2. The sixth window asked the operator to
  # confirm a + that the deployed CSS draws at opacity 0 until hover, and a
  # lane that is fifth of eleven below the fold, so a healthy editor had to
  # be reported as broken. These are the instructions that replace them.
  foreach ($m in @(
      'SCROLL THE LANE COLUMN',          # the lane is reachable, not missing
      'DIALOGUE is the FIFTH',
      'does NOT mean the lane is missing',
      'HOVER THE TILE',                  # the control is reachable, not absent
      'opacity 0',
      'ABSENT + AT REST IS THE NORMAL APPEARANCE OF A',
      'keyboard focus',
      'CONFIRM THE CONTROL, by its name and not by its look',
      'Place at the playhead',           # the tooltip, which is the short form
      'at the playhead',                 # the accessible name
      'aria-label',
      'IS NOT A PERMISSION WARNING',     # the caption the sixth window misread
      'Read only: editing needs an admin account',
      'WHILE IT IS HOVERED OR FOCUSED',  # the screenshot that proves something
      'at rest proves nothing',
      'NO token, password, signed URL',
      'IF THE CONTROL CANNOT BE REACHED by hover OR by keyboard',
      'work around nothing',
      'did you HOVER the tile',
      'did you TAB to it',
      'present but DISABLED',
      'is it ADMIN',
      'restoration run',
      'Do NOT change any application code now')) {
    if ($blk -cnotmatch [regex]::Escape($m)) { throw "the operator step no longer says: $m" }
  }
  # the lane order is stated as the Editor actually draws it (editorModel.js
  # LANES, rendered unconditionally by EditorTimeline.jsx)
  foreach ($m in @('Scene', 'Lala & guests', 'Prime PIP', 'Prime VO', 'Dialogue')) {
    if ($blk -cnotmatch [regex]::Escape($m)) { throw "the lane order no longer names: $m" }
  }
  # the hover and scroll instructions come BEFORE the placement instruction,
  # and before the stop-and-report paragraph, or they are read too late
  $hover = $blk.IndexOf('HOVER THE TILE')
  $scroll = $blk.IndexOf('SCROLL THE LANE COLUMN')
  $place = $blk.IndexOf('Place it ONCE on the DIALOGUE lane')
  $stop  = $blk.IndexOf('IF THE CONTROL CANNOT BE REACHED')
  if ($place -lt 0) { throw 'the placement instruction is gone' }
  if ($scroll -gt $hover) { throw 'the operator is told to hover before being told to scroll to the lane' }
  if ($hover -gt $place)  { throw 'the operator is told to hover AFTER being told to place' }
  if ($stop -lt $place)   { throw 'the stop-and-report paragraph comes before the placement instruction' }
  # and the whole block is still print-only: no prompt, no gate, no outward call
  foreach ($bad in @('Read-Host', 'AskYN', 'TryApi', 'Ssm ', 'Api ')) {
    if ($blk -cmatch [regex]::Escape($bad)) { throw "the operator step does more than print: $bad" }
  }
  return $true }

Case 'OP1c NEGATIVE CONTROLS: OP1b must FAIL on an operator step that loses hover, focus, the lane or the correction' {
  # The defect this whole case exists to prevent is a check that cannot fail.
  # OP1b is re-run here against mutated copies of the real block; each mutation
  # removes exactly one of the instructions Evoni required on 2026-12-08, and
  # each must be caught. A mutation that does not apply is itself a failure,
  # so a renamed instruction cannot silently empty this case.
  $txt = ([IO.File]::ReadAllText($V10)) -replace "`r`n", "`n"
  $op = $txt.IndexOf('================= OPERATOR STEP ==================')
  $end = $txt.IndexOf('==================================================', $op + 60)
  if ($op -lt 0 -or $end -lt 0) { throw 'the operator step could not be bounded' }
  $blk = $txt.Substring($op, $end - $op)

  # the same predicate OP1b applies, as a function of a block
  $required = @('SCROLL THE LANE COLUMN', 'DIALOGUE is the FIFTH', 'HOVER THE TILE', 'opacity 0',
                'keyboard focus', 'at the playhead', 'aria-label', 'IS NOT A PERMISSION WARNING',
                'Read only: editing needs an admin account', 'WHILE IT IS HOVERED OR FOCUSED',
                'IF THE CONTROL CANNOT BE REACHED by hover OR by keyboard', 'did you TAB to it')
  $judge = {
    param($b)
    foreach ($m in $required) { if ($b -cnotmatch [regex]::Escape($m)) { return "missing: $m" } }
    if ($b.IndexOf('SCROLL THE LANE COLUMN') -gt $b.IndexOf('HOVER THE TILE')) { return 'scroll after hover' }
    if ($b.IndexOf('HOVER THE TILE') -gt $b.IndexOf('Place it ONCE on the DIALOGUE lane')) { return 'hover after place' }
    return $null
  }
  # positive control first: the real block must PASS the predicate, or every
  # mutation below would be caught by something unrelated
  $ok = & $judge $blk
  if ($null -ne $ok) { throw "the predicate rejects the REAL operator step: $ok" }

  $muts = @(
    @('the hover instruction removed',            'HOVER THE TILE',                    'LOOK AT THE TILE'),
    @('the keyboard route removed',               'keyboard focus',                    'nothing in particular'),
    @('the did-you-Tab question removed',         'did you TAB to it',                 'did you look again'),
    @('the lane scroll instruction removed',      'SCROLL THE LANE COLUMN',            'FIND THE LANE'),
    @('the lane position removed',                'DIALOGUE is the FIFTH',             'DIALOGUE is somewhere'),
    @('the opacity fact removed',                 'opacity 0',                         'some styling'),
    @('the accessible name removed',              'aria-label',                        'some attribute'),
    @('the control name removed',                 'at the playhead',                   'somewhere'),
    @('the View only correction removed',         'IS NOT A PERMISSION WARNING',       'IS A PERMISSION WARNING'),
    @('the real read-only notice removed',        'Read only: editing needs an admin account', 'some other notice'),
    @('the hovered-screenshot requirement removed','WHILE IT IS HOVERED OR FOCUSED',   'AT ANY TIME'),
    @('the cannot-be-reached protocol removed',   'IF THE CONTROL CANNOT BE REACHED by hover OR by keyboard', 'IF SOMETHING IS WRONG')
  )
  foreach ($m in $muts) {
    $name = $m[0]; $from = $m[1]; $to = $m[2]
    if ($blk -cnotmatch [regex]::Escape($from)) { throw "mutation '$name' does not apply: '$from' is not in the block" }
    $bad = $blk.Replace($from, $to)
    if ($bad -ceq $blk) { throw "mutation '$name' changed nothing" }
    $why = & $judge $bad
    if ($null -eq $why) { throw "mutation '$name' was NOT caught: the check cannot see its own subject" }
  }
  return $true }

Case 'OP5 the browser prerequisites are stated before anything is measured, and the redirect destination is captured' {
  $txt = ([IO.File]::ReadAllText($V10)) -replace "`r`n", "`n"
  $pre = $txt.IndexOf('============== BROWSER PREREQUISITES ==============')
  if ($pre -lt 0) { throw 'the BROWSER PREREQUISITES block is gone' }
  # it must come before PHASE 0, i.e. before any SSM call or measurement
  $p0 = $txt.IndexOf("Head 'PHASE 0  identity, region, SSM reachability'")
  if ($p0 -lt 0)     { throw 'PHASE 0 header not found' }
  if ($pre -gt $p0)  { throw 'the prerequisites are printed AFTER PHASE 0 begins' }
  # Bounded by its OWN closing banner, not a character count: a fixed window
  # overran into ordinary code and made the purity assertions below fire on
  # that code instead of the block (caught offline, 2026-12-08).
  $end = $txt.IndexOf('===================================================', $pre)
  if ($end -lt 0) { throw 'the prerequisites block has no closing banner' }
  $blk = $txt.Substring($pre, $end - $pre)
  foreach ($m in @('ONE normal browser profile', 'NOT incognito', '/login', 'ADMIN account',
                   'STUDIO HOME', 'Leave that session open', 'SAME profile', 'record WHERE it sent you')) {
    if ($blk -cnotmatch [regex]::Escape($m)) { throw "the prerequisites no longer say: $m" }
  }
  # it must NOT add a prompt, a gate or an outward call of its own
  foreach ($bad in @('Read-Host', 'TryApi', 'Ssm ', 'Die ', 'Step ')) {
    if ($blk -cmatch [regex]::Escape($bad)) { throw "the prerequisites block does more than print: $bad" }
  }
  # the operator step repeats the profile rule, and the first gate asks for the destination
  $op = $txt.IndexOf('================= OPERATOR STEP ==================')
  $olen = 4200
  if (($op + $olen) -gt $txt.Length) { $olen = $txt.Length - $op }
  $oblk = $txt.Substring($op, $olen)
  foreach ($m in @('SAME normal profile', 'NOT incognito', 'SIGN-IN PAGE', 'address bar')) {
    if ($oblk -cnotmatch [regex]::Escape($m)) { throw "the operator step no longer says: $m" }
  }
  if ($txt -cnotmatch "Read-Host 'Where did it send you \(the address bar\) and what did the page show") {
    throw 'the first symptom gate no longer asks where the redirect went'
  }
  return $true }

Case 'OP6 every y/n gate is read through AskYN, and no gate reads one raw' {
  $txt = ([IO.File]::ReadAllText($V10)) -replace "`r`n", "`n"
  if ($txt -cnotmatch '(?m)^function AskYN\(\$prompt, \$MaxTries\) \{') { throw 'AskYN is gone' }
  # all eight gates go through it (five symptom gates since Priority 2 split
  # the lane from the control and added the control's own name, plus the three
  # after the placement)
  foreach ($g in @('$loaded', '$seen', '$dlane', '$ctrl', '$cname', '$placed', '$lane', '$heard')) {
    if ($txt -cnotmatch ([regex]::Escape($g) + ' = AskYN ')) { throw "$g is not read through AskYN" }
    if ($txt -cmatch ([regex]::Escape($g) + ' = Read-Host')) { throw "$g still reads a raw Read-Host" }
  }
  # NO y/n question anywhere is asked with a bare Read-Host. The five symptom
  # prompts and the token prompt are free text, not y/n, and stay Read-Host.
  foreach ($line in ($txt -split "`n")) {
    if ($line -cnotmatch 'Read-Host') { continue }
    if ($line -cmatch '\(y/n\)') { throw "a y/n question is asked with a raw Read-Host: $($line.Trim())" }
  }
  # and the only Read-Host inside AskYN is the one it wraps
  $at = $txt.IndexOf('function AskYN(')
  $end = $txt.IndexOf("`n}", $at)
  if ($end -lt 0) { throw 'AskYN has no closing brace at column 0' }
  $fn = $txt.Substring($at, $end - $at)
  if (([regex]::Matches($fn, 'Read-Host')).Count -ne 1) { throw 'AskYN does not read exactly once per attempt' }
  if ($fn -cnotmatch 'Die ') { throw 'AskYN does not fail closed after its attempts' }
  return $true }

Case 'OP7 AskYN behaviour: only yes is yes, only no is no, anything else re-asks' {
  # BEHAVIOURAL, not textual: the real function is extracted from the shipped
  # file and run, with Read-Host and Die shadowed by local functions. A
  # function definition takes precedence over a cmdlet in PowerShell command
  # resolution, so the real AskYN body reads the queue below.
  $txt = ([IO.File]::ReadAllText($V10)) -replace "`r`n", "`n"
  $at = $txt.IndexOf('function AskYN(')
  if ($at -lt 0) { throw 'AskYN is gone' }
  $end = $txt.IndexOf("`n}", $at)
  if ($end -lt 0) { throw 'AskYN has no closing brace at column 0' }
  $src = $txt.Substring($at, ($end - $at) + 2)
  $script:Q = New-Object System.Collections.Queue
  $script:Asked = 0
  function Read-Host { param([Parameter(Position=0)]$Prompt, [switch]$AsSecureString)
    $script:Asked++
    if ($script:Q.Count -eq 0) { throw 'AskYN asked for more input than the case supplied' }
    return $script:Q.Dequeue() }
  function Die($m) { throw "DIED: $m" }
  function Write-Host { param([Parameter(ValueFromRemainingArguments=$true)]$a) }
  Invoke-Expression $src

  # 1. the answers that MUST mean yes, including the whitespace and case that
  #    a tired operator produces at 16:40 local
  foreach ($yes in @('y', 'Y', 'yes', 'YES', 'Yes', ' y', 'y ', '  yes  ')) {
    $script:Q = New-Object System.Collections.Queue; $script:Q.Enqueue($yes)
    $got = AskYN 'q' 3
    if ($got -cne 'y') { throw "'$yes' was not read as yes (got '$got')" }
  }
  # 2. the answers that MUST mean no -- and ONLY these
  foreach ($no in @('n', 'N', 'no', 'NO', ' n ')) {
    $script:Q = New-Object System.Collections.Queue; $script:Q.Enqueue($no)
    $got = AskYN 'q' 3
    if ($got -cne 'n') { throw "'$no' was not read as no (got '$got')" }
  }
  # 3. THE FIFTH WINDOW'S DEFECT: 'yy' is not an answer. It must NOT be read
  #    as no, and it must NOT be read as yes. It must re-ask.
  $script:Q = New-Object System.Collections.Queue
  $script:Q.Enqueue('yy'); $script:Q.Enqueue('y')
  $script:Asked = 0
  $got = AskYN 'q' 3
  if ($got -cne 'y')     { throw "after 'yy' then 'y' the answer was '$got', not yes" }
  if ($script:Asked -ne 2) { throw "'yy' did not re-ask: the prompt ran $($script:Asked) time(s)" }
  # 4. the other unreadable answers re-ask too, and an empty line is one
  foreach ($junk in @('', ' ', 'yy', 'nn', 'yep', 'ok', 'Y!', '1')) {
    $script:Q = New-Object System.Collections.Queue
    $script:Q.Enqueue($junk); $script:Q.Enqueue('n')
    $script:Asked = 0
    $got = AskYN 'q' 3
    if ($got -cne 'n')       { throw "'$junk' then 'n' gave '$got'" }
    if ($script:Asked -ne 2) { throw "'$junk' was accepted as an answer instead of re-asking" }
  }
  # 5. it fails CLOSED, and the failure is distinguishable from a reported 'n'
  $script:Q = New-Object System.Collections.Queue
  'yy','yy','yy' | ForEach-Object { $script:Q.Enqueue($_) }
  $threw = $false; $msg = ''
  try { [void](AskYN 'q' 3) } catch { $threw = $true; $msg = [string]$_ }
  if (-not $threw) { throw 'three unreadable answers did not stop the window' }
  if ($msg -cnotmatch 'NOT a reported failure') { throw "the give-up message does not distinguish itself from a reported failure: $msg" }
  if ($msg -cnotmatch 'NOTHING was placed')     { throw 'the give-up message does not say nothing was placed' }
  # 6. it can never invent a yes: with no yes in the queue it must not return one
  $script:Q = New-Object System.Collections.Queue
  'maybe','sure','ok' | ForEach-Object { $script:Q.Enqueue($_) }
  $leaked = $false
  try { if ((AskYN 'q' 3) -ceq 'y') { $leaked = $true } } catch { }
  if ($leaked) { throw 'AskYN returned yes without the operator typing yes' }
  return $true }

# ---------------------------------------------------------------------------
Write-Host ''
Write-Host "passed $($script:pass), failed $($script:fail)" -ForegroundColor $(if ($script:fail -eq 0) { 'Green' } else { 'Red' })
if ($script:fail -ne 0) { exit 1 }
