# ============================================================================
# E1-window-v10.ps1  --  TWO-GATE Episode Editor dialogue placement
# Windows PowerShell 5.1.  Authorized by Evoni, E1 Final Decision 2026-12-08.
# v10 prepared under "Two-Gate E1 Preparation Authorization" (Evoni,
# 2026-12-08).  PREPARATION AND OFFLINE VERIFICATION ONLY.
#
# *** THIS SCRIPT CANNOT RUN AND IS NOT MEANT TO YET. ***
# The two revised Stage B payloads do not exist. $HASH_ENABLE2 and
# $HASH_RESTORE2 are the literal string PENDING, and the script refuses at
# startup while either is PENDING. The payloads cannot be written here:
# StageB-v10.ps1 lives on the laptop, its text has never been read in this
# session, and reconstructing it from memory is forbidden and would be
# unreviewable. scripts/d5b/StageB-extract-v1.ps1 is the authorized
# extraction procedure; once its output is reviewed, the revised payloads are
# authored from the real text, hashed, and those hashes replace PENDING here.
#
# WHY TWO GATES
#   GET /episodes/:ep/edit is behind EPISODE_EDIT (episodeEditRoutes.js:57),
#   a feature gate wholly independent of VOICE_STUDIO. Measured 2026-12-08:
#   absent from dev.env, from app.env and from the running episode-api
#   process, which is exactly consistent with the 404 EPISODE_EDIT_OFF the
#   authorized ADMIN GET received. The Editor "reads only
#   /api/v1/episodes/:id/edit" (EpisodeEditor.jsx:4), so with that gate shut
#   there is no Dialogue tile and the single manual placement is impossible.
#   A1 aside, v9 would have armed its timer, opened Voice Studio, and only
#   then hit the wall at A2 with a gate open.
#
# WHAT CHANGES FROM v9
#   One dev.env change and one episode-api restart set BOTH flags; the two
#   gates are nonetheless confirmed INDEPENDENTLY before, after enablement
#   and after restoration; the retained E1 backup and the retained E1
#   failsafe are preserved untouched and this window uses its own names; the
#   failsafe closes BOTH flags; attempted-versus-confirmed is tracked per
#   gate. The decision logic lives in the GATE-DECISIONS region and is
#   exercised offline by scripts/d5b/test-twogate-decisions.ps1.
#   Phase 1C remains NO-GO.
#
# WHY v9 EXISTS
#   The one attended E1 window stopped at A1 with "expected exactly 1 playable
#   take, got 0", before any write.  Tier 1 (SQL) and Tier 2B (offline
#   evaluate) then proved the fixture sound: the approval is in force, its
#   revision is the latest, its association is current, its context resolves
#   bound, the pins and context hash match, and voiceStudioService.evaluate()
#   returns 'current'.  The defect was in THIS SCRIPT: both routers answer a
#   success as { success, data }, and v8 read the payload off the top level.
#   Three field names also differ between the endpoints and v8 had one wrong.
#   The eight corrections authorized are marked "v9:" where they are made.
#
# WHAT THIS DOES
#   Read-only preflight (P1-P11, F1-F3, S1-S5) -> writes ONE wrapper file on
#   the box -> side-effect-free timer probe -> arms a 60-minute restoration
#   failsafe -> enables VOICE_STUDIO using the REVIEWED Stage B payload ->
#   API reads -> PAUSES for the operator to place ONE dialogue line in the
#   Episode Editor by hand and confirm audible playback -> asserts the
#   revision moved by exactly 1 -> restores unconditionally in finally{}.
#
# WHAT IT NEVER DOES
#   No Save Draft, no POST /versions, no E2, no second write of any kind, no
#   fixture creation, no cleanup, no delete (not even soft), no deploy, no
#   worker start, no IAM or S3 policy change, no application code change.
#
# PAYLOADS ARE NOT DUPLICATED
#   The enable / restore / unconditional-restore payloads are EXTRACTED from
#   the reviewed StageB-v10.ps1 and their embedded SHA-256 constants are
#   checked against the three values audited on 2026-12-08. If any differs,
#   this script stops before touching anything.
#
# SECRETS
#   The ADMIN access token is read with -AsSecureString, held in memory only,
#   and never printed. Scrub() strips signatures, credentials and bearer
#   tokens from everything this script writes to the console. Database
#   credentials are read on the box from dev.env by the reviewed psql idiom
#   and are never transmitted or printed. No AWS secret is read or shown.
# ============================================================================
[CmdletBinding()] param(
  # Path to the reviewed StageB-v10.ps1 (the payload source). Required.
  [Parameter(Mandatory = $true)][string]$StageBScript,
  [string]$ApiBase    = "https://dev.primepisodes.com/api/v1",
  [string]$SiteBase   = "https://dev.primepisodes.com",
  [string]$InstanceId = "i-016395bb5f7a51a0b",
  [string]$Region     = "us-east-1",
  [int]   $FuseMinutes = 60
)
$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# --- the existing synthetic fixture (window 5 amendment, sec 1 and sec 8) ---------
$EPISODE_ID     = 'addd05f8-0b80-43a9-a242-d6bcd9522154'
$APPROVAL_ID    = 'cee9ba74-e998-4df9-b3d8-7a017f469660'
$ASSOCIATION_ID = 'ff1f1e3b-7868-4010-8fd1-719af0b4655e'
$SOURCE_ID      = '2f7450bb-b051-4fd0-95c8-c130b9facf15'
$SOURCE_SHA256  = '72ec9529b2ed67375cf341610a7bf0215b1ddcee0aceeedb7920a2122573ebf9'
$BEAT           = 1
$LINE_INDEX     = 0
$EXPECT_WORDS   = 'Testing media delivery.'

# --- the REVISED two-gate payloads: not yet authored -----------------------
# These are the hashes of the stageA-style scripts the revised payloads write
# on the box. They are PENDING because the payloads do not exist: see the
# header. The script refuses to run while either is PENDING, so there is no
# path by which an unreviewed or invented payload can execute.
$HASH_ENABLE2  = 'PENDING'
$HASH_RESTORE2 = 'PENDING'
# The E1 window's unconditional rollback (144407e5...) clears VOICE_STUDIO
# ONLY. It is therefore NOT used here at all: a fallback that leaves
# EPISODE_EDIT set would report DISABLED-CONFIRMED while a gate stayed open.
# The two-gate window needs its own unconditional rollback, and the failsafe
# wrapper is built from it, so it is PENDING for the same reason as the
# other two.
$HASH_UNCOND2 = 'PENDING'

# --- retained from the E1 window: PRESERVED, NEVER WRITTEN -----------------
# Requirements 2 and 3. The E1 window left both of these on the box and they
# must survive this one untouched. This window writes NEITHER: its backup and
# its failsafe carry their own names, and the preflight refuses if a file at
# either of its own names already exists.
$RETAINED_BACKUP   = 'dev.env.pre-d5b-stageA'
$RETAINED_FAILSAFE = '/root/d5b-e1-failsafe.sh'
$RETAINED_UNIT     = 'd5b-e1-failsafe'

# --- this window's own names ----------------------------------------------
$BACKUP2_NAME  = 'dev.env.pre-d5b-twogate'
$FAILSAFE_PATH = '/root/d5b-e1-twogate-failsafe.sh'
$UNIT_FAILSAFE = 'd5b-e1-twogate-failsafe'
$UNIT_PROBE_ID = 'd5b-e1-probe-id'
$UNIT_PROBE_SH = 'd5b-e1-probe-sha'

# ---------------------------------------------------------------------------
# The refusal that makes "prepared, not runnable" a property of the code.
# While any revised payload hash is PENDING there is no reviewed two-gate
# payload to run, so the script stops here -- before the token prompt, before
# SSM, before anything is read or written. Replacing these with real hashes is
# a deliberate, reviewable act performed after StageB-extract-v1.ps1's output
# has been reviewed and the payloads authored from the real text.
if (($HASH_ENABLE2 -eq 'PENDING') -or ($HASH_RESTORE2 -eq 'PENDING') -or ($HASH_UNCOND2 -eq 'PENDING')) {
  Write-Host ''
  Write-Host 'E1-window-v10.ps1 is PREPARED BUT NOT RUNNABLE.' -ForegroundColor Yellow
  Write-Host 'The revised two-gate Stage B payloads have not been authored yet, so' -ForegroundColor Yellow
  Write-Host 'these hashes are still the literal string PENDING:' -ForegroundColor Yellow
  Write-Host "   HASH_ENABLE2  = $HASH_ENABLE2"
  Write-Host "   HASH_RESTORE2 = $HASH_RESTORE2"
  Write-Host "   HASH_UNCOND2  = $HASH_UNCOND2"
  Write-Host ''
  Write-Host 'Next step (no gate, no timer, no box):' -ForegroundColor Yellow
  Write-Host '   powershell -ExecutionPolicy Bypass -File scripts\d5b\StageB-extract-v1.ps1 -StageBScript <path to StageB-v10.ps1>'
  Write-Host ''
  Write-Host 'Nothing was read, written, enabled or armed. Phase 1C remains NO-GO.' -ForegroundColor Yellow
  exit 2
}

$script:LastOk      = 'nothing yet'
# ATTEMPTED vs CONFIRMED. SSM can accept a command, run it on the box, and
# still fail to return its result: the polling loop can time out, a
# get-command-invocation call can throw, the laptop can lose the network.
# A missing or failed response is NOT evidence that the command had no
# effect. So each side effect has two flags: *Attempted, set BEFORE the call
# that may cause it, and the confirmed flag, set only on a verified success.
# Restoration and cleanup are driven by *Attempted; the report shows both.
# Per gate, because one dev.env change can still land half-applied and one
# SSM response can be lost while the other gate's probe succeeds. FlagOn is
# kept as "BOTH gates confirmed open" so every existing v9 assertion that
# reads it keeps its meaning; the two per-gate flags are what the report and
# the restoration logic use (requirement 6).
$script:FlagOn        = $false   # BOTH gates were CONFIRMED open
$script:FlagVsOn      = $false   # VOICE_STUDIO  CONFIRMED open
$script:FlagEeOn      = $false   # EPISODE_EDIT  CONFIRMED open
$script:FlagAttempted = $false   # the enable command may have taken effect
$script:WroteFile     = $false
$script:TimerArmed    = $false   # the timer was CONFIRMED armed
$script:TimerAttempted = $false  # the arm command may have taken effect
$script:RevBefore   = $null
$script:RevAfter    = $null
$script:ItemId      = $null
$script:Observed    = New-Object System.Collections.ArrayList
$script:AT          = $null

function Head($m) { Write-Host "`n== $m" -ForegroundColor Cyan }
function Note($m) { Write-Host $m }
function Step($n) { $script:LastOk = $n; Write-Host "  ok: $n" -ForegroundColor DarkGray }
function Rec($m)  { [void]$script:Observed.Add($m); Write-Host "  REC: $m" -ForegroundColor DarkCyan }
function Scrub($s) {
  $t = [string]$s
  $t = [regex]::Replace($t, '(X-Amz-Signature=)[0-9a-fA-F]+', '${1}REDACTED')
  $t = [regex]::Replace($t, '(X-Amz-Credential=)[^&\s"]+',   '${1}REDACTED')
  $t = [regex]::Replace($t, '(Bearer\s+)[A-Za-z0-9\._\-]{20,}', '${1}REDACTED')
  $t = [regex]::Replace($t, '(?i)(PGPASSWORD=)\S+',          '${1}REDACTED')
  return $t
}
function Die($m) { throw "STOP after '$($script:LastOk)': $(Scrub $m)" }
function NeedUuid($v, $what) {
  if ($v -isnot [string] -or $v -notmatch '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') { Die "$what is not a uuid" }
  return $v
}
function NeedInt($v, $what) {
  if ($null -eq $v) { Die "$what is missing" }
  $i = 0; if (-not [int]::TryParse([string]$v, [ref]$i)) { Die "$what is not an integer" }
  return $i
}
# @($null) is an array of ONE null in PowerShell, and $null | ForEach-Object
# runs the body once. Either would report "1" for an absent list and make an
# empty result look populated. Arr() is the only way these lists are read.
function Arr($v) { if ($null -eq $v) { return @() } return @($v) }

# region SHAPE-HELPERS
# Extracted verbatim by scripts/d5b/test-envelope-shapes.ps1 and shared, byte
# for byte, with scripts/d5b/A1-envelope-v1.ps1. The test asserts both copies
# are identical, so this block cannot drift between the two scripts.
# ---------------------------------------------------------------------------
# RESPONSE SHAPES, read from the installed source, NOT assumed.
#
#   src/routes/voiceStudioRoutes.js:101  and
#   src/routes/episodeEditRoutes.js:86   both answer a success as
#       { success: true, data: <payload> }
#   and an error as (voiceStudioRoutes.js:74, episodeEditRoutes.js:65)
#       { success: false, error: <text>, code?: <code>, ...extra }   -- no data
#
# v8 read the payload fields off the TOP level ($body.takes), so each one was
# $null. Arr($null) is @(), so "expected exactly 1 playable take, got 0" was
# reported for a response that in fact carried the take. That is the entire E1
# A1 failure; the fixture was never at fault (Tier 1 and Tier 2B).
#
# The three payloads are NOT uniformly shaped, and three field names differ
# between them. Each endpoint is read by its own function below, written
# against the service that builds it:
#
#  GET /voice-studio/:ep/playable      voiceStudioService.playableApprovals
#      data = { script_revision, takes: ARRAY, held: ARRAY }
#      take = { approval_id, beat_number, line_index, candidate_id,
#               revision_id, in_ms, out_ms, gain_db, fade_in_ms, fade_out_ms,
#               normalise, source_id, s3_key, sha256, content_type, audio_url }
#      (1) The source asset is `source_id` here -- the query aliases
#          s.id AS source_id. v8 asserted on `source_asset_id`: a second,
#          independent bug on the line after the envelope bug, which would
#          have failed A1 again even once the envelope was unwrapped.
#      held = { approval_id, beat_number, line_index, state, reason_text }
#      (2) held carries `reason_text` and NO `reason`.
#
#  GET /episodes/:ep/edit              episodeEditService.loadEditIn
#      data = { edit_revision, c1b, rows, edit }
#      (3) `edit_revision` is a SIBLING of `edit`, not a field inside it.
#      edit = { fps, beatModes, beatDurations, segments, pip, visibility,
#               items, audioItems, ..., voiceTakes }
#      edit.voiceTakes is an OBJECT KEYED BY APPROVAL ID (voiceTakesFor
#      builds out[r.id] = {...}), not an array. Arr() on it would report 1 for
#      any number of takes, so it is read as (id, take) pairs. Each value =
#      { playable, state, reason, association_id, beat_number, line_index,
#        in_ms, out_ms, source_duration_ms, gain_db, fade_in_ms, fade_out_ms,
#        normalise, source_asset_id, s3_key, sha256, source_kind,
#        content_type, source_raw_clip_id, source_in_ms, source_out_ms,
#        audio_url }
#      (4) The source asset is `source_asset_id` HERE -- the opposite of
#          /playable -- and these entries carry `reason`, not `reason_text`.
#
#  GET /episodes/:ep/edit/findings     episodeEditService.reviewReadiness
#      data = { ready, edit_revision, script_revision, script_seq,
#               counts: { blocking, warning }, findings: ARRAY }
#
# A MISSING KEY IS NEVER READ AS AN EMPTY LIST. HasKey separates "the server
# said none" from "this script is reading the wrong shape" -- the distinction
# whose absence cost the first E1 window.
#
# Nothing here reads audio_url, s3_key, a token, speaker, words or any script
# text out of a payload. Keys() returns key NAMES only, never values.
# ---------------------------------------------------------------------------

function HasKey($o, $name) {
  if ($null -eq $o) { return $false }
  if ($o -is [string] -or $o -is [ValueType] -or $o -is [Array]) { return $false }
  if ($null -eq $o.PSObject) { return $false }
  return [bool]$o.PSObject.Properties[$name]
}
function Keys($o) {
  if ($null -eq $o) { return '(null)' }
  if ($o -is [string]) { return '(scalar:String)' }
  if ($o -is [ValueType]) { return "(scalar:$($o.GetType().Name))" }
  if ($o -is [Array]) { return "(array[$($o.Count)])" }
  if ($null -eq $o.PSObject) { return '(no psobject)' }
  $n = @($o.PSObject.Properties | ForEach-Object { $_.Name })
  if ($n.Count -eq 0) { return '(no keys)' }
  return [string]::Join(',', $n)
}
function Unwrap($resp, $what) {
  # ${what}, not $what: inside a double-quoted string PowerShell reads "${what}:"
  # as a drive-qualified variable (like $env: or $script:) and refuses to parse
  # the file. Caught by the laptop's parse check, 2026-12-08.
  if ($null -eq $resp) { Die "${what}: the response had no body" }
  if (-not (HasKey $resp 'success')) { Die "${what}: no 'success' field -- not the documented envelope (keys: $(Keys $resp))" }
  if (-not [bool]$resp.success)      { Die "${what}: the server answered success=false" }
  if (-not (HasKey $resp 'data'))    { Die "${what}: 'success' present but no 'data' payload (keys: $(Keys $resp))" }
  if ($null -eq $resp.data)          { Die "${what}: the 'data' payload is null" }
  return $resp.data
}

# --- GET /voice-studio/:ep/playable ---------------------------------------
function PlayableTakes($data) {
  if (-not (HasKey $data 'takes')) { Die "GET /playable: no 'takes' key in the data payload (keys: $(Keys $data))" }
  if ($null -eq $data.takes) { return @() }
  return @($data.takes)
}
function PlayableHeld($data) {
  if (-not (HasKey $data 'held')) { Die "GET /playable: no 'held' key in the data payload (keys: $(Keys $data))" }
  if ($null -eq $data.held) { return @() }
  return @($data.held)
}
# state + reason_text only: both are fixed service enums (STATE_REASONS /
# lc.REASONS), never script text.
function HeldLines($data) {
  $out = New-Object System.Collections.ArrayList
  foreach ($h in (PlayableHeld $data)) {
    [void]$out.Add("approval=$([string]$h.approval_id) beat=$([string]$h.beat_number) line=$([string]$h.line_index) state=$([string]$h.state) reason_text=$([string]$h.reason_text)")
  }
  return @($out.ToArray())
}

# --- GET /episodes/:ep/edit ------------------------------------------------
function EditRevisionOf($data) {
  if (-not (HasKey $data 'edit_revision')) { Die "GET /edit: no 'edit_revision' in the data payload (keys: $(Keys $data))" }
  return [string]$data.edit_revision
}
function EditOf($data) {
  if (-not (HasKey $data 'edit')) { Die "GET /edit: no 'edit' in the data payload (keys: $(Keys $data))" }
  if ($null -eq $data.edit)       { Die 'GET /edit: the edit payload is null' }
  return $data.edit
}
function EditItems($data) {
  $e = EditOf $data
  if (-not (HasKey $e 'items')) { Die "GET /edit: no 'items' in data.edit (keys: $(Keys $e))" }
  if ($null -eq $e.items) { return @() }
  return @($e.items)
}
function VoiceTakePairs($data) {
  $e = EditOf $data
  if (-not (HasKey $e 'voiceTakes')) { Die "GET /edit: no 'voiceTakes' in data.edit (keys: $(Keys $e))" }
  $v = $e.voiceTakes
  if ($null -eq $v) { return @() }
  if ($v -is [Array]) { Die 'GET /edit: data.edit.voiceTakes is an array; the documented shape is an object keyed by approval id' }
  if ($null -eq $v.PSObject) { return @() }
  $out = New-Object System.Collections.ArrayList
  # [pscustomobject], NOT a hashtable: when a function returns exactly one
  # hashtable PowerShell unrolls it and $x.Count is the hashtable's KEY count
  # (2), so a single voice take would be reported as "2 entries". Call sites
  # also wrap this in @() -- belt and braces, because the fixture has one take.
  foreach ($p in $v.PSObject.Properties) { [void]$out.Add([pscustomobject]@{ Id = [string]$p.Name; Take = $p.Value }) }
  return @($out.ToArray())
}
function VoiceTakeById($data, $id) {
  foreach ($p in (VoiceTakePairs $data)) { if ($p.Id -eq [string]$id) { return $p.Take } }
  return $null
}
# These entries carry `reason` (the code), not `reason_text`.
function VoiceTakeLines($data) {
  $out = New-Object System.Collections.ArrayList
  foreach ($p in (VoiceTakePairs $data)) {
    $t = $p.Take
    [void]$out.Add("approval=$($p.Id) playable=$([string]$t.playable) state=$([string]$t.state) reason=$([string]$t.reason) beat=$([string]$t.beat_number) line=$([string]$t.line_index)")
  }
  return @($out.ToArray())
}

# --- GET /episodes/:ep/edit/findings --------------------------------------
function FindingsOf($data) {
  if (-not (HasKey $data 'findings')) { Die "GET /edit/findings: no 'findings' in the data payload (keys: $(Keys $data))" }
  if ($null -eq $data.findings) { return @() }
  return @($data.findings)
}
function FindingCodes($data) { return @((FindingsOf $data) | ForEach-Object { [string]$_.code }) }
# endregion SHAPE-HELPERS

# region GATE-DECISIONS
# Extracted verbatim by scripts/d5b/test-twogate-decisions.ps1. Pure decision
# functions: measured values in, a verdict out. No I/O, no SSM, no API, no
# clock, no globals. That is what makes partial enablement, failed
# restoration, timer expiry, wrong flag baselines and retained-backup
# protection testable offline, with no box and no window (requirement 10).
#
# Every verdict carries:
#   Ok     $true ONLY when the condition was positively verified
#   State  'confirmed' | 'refused' | 'unconfirmed'
#   Why    one line, safe to print: no secrets, no payload text, no URL
#
# 'unconfirmed' is NEVER folded into 'refused'. An uncertain or missing
# measurement must never read as evidence that a gate was not enabled
# (requirement 6). A missing value therefore yields 'unconfirmed', and the
# caller treats that as "may be enabled": restore, and leave the failsafe
# armed. Only a measurement that was actually taken can refuse.

function Verdict($ok, $state, $why) {
  return [pscustomobject]@{ Ok = [bool]$ok; State = [string]$state; Why = [string]$why }
}
# A count that was never measured is $null or ''. Zero is a measurement.
function Measured($v) { return ($null -ne $v -and [string]$v -ne '') }

# --- flag baselines -------------------------------------------------------
# Both gate flags must be absent from dev.env AND app.env before a window.
# A flag already present means the baseline is not the one this window
# assumes, so "restoring" it afterwards would restore a state that was never
# true. Refuse instead.
function BaselineVerdict($devVs, $devEe, $appVs, $appEe) {
  foreach ($p in @(@('dev.env VOICE_STUDIO', $devVs), @('dev.env EPISODE_EDIT', $devEe),
                   @('app.env VOICE_STUDIO', $appVs), @('app.env EPISODE_EDIT', $appEe))) {
    if (-not (Measured $p[1])) { return Verdict $false 'unconfirmed' "$($p[0]) was not measured" }
    if ([int]$p[1] -ne 0)      { return Verdict $false 'refused' "$($p[0]) is already set ($($p[1]) line(s)): the baseline is not clean" }
  }
  return Verdict $true 'confirmed' 'both gate flags absent from dev.env and app.env'
}

# --- retained-backup protection -------------------------------------------
# The E1 window's backup must still exist and must NOT be the file this
# window writes (requirement 2). The two-gate backup name must not exist yet:
# a pre-existing copy is an unexplained file, so refuse rather than overwrite.
function BackupVerdict($retainedPresent, $newPresent, $retainedName, $newName) {
  if (-not (Measured $retainedPresent)) { return Verdict $false 'unconfirmed' "the presence of $retainedName was not measured" }
  if (-not (Measured $newPresent))      { return Verdict $false 'unconfirmed' "the presence of $newName was not measured" }
  if ([string]$retainedName -eq [string]$newName) { return Verdict $false 'refused' 'the two-gate backup name equals the retained E1 backup name' }
  if ([string]$retainedPresent -ne 'yes') { return Verdict $false 'refused' "$retainedName is missing: the retained E1 backup must be preserved" }
  if ([string]$newPresent -ne 'no')       { return Verdict $false 'refused' "$newName already exists: refusing to overwrite an unexplained file" }
  return Verdict $true 'confirmed' "$retainedName preserved, $newName free"
}

# --- the retained failsafe ------------------------------------------------
# /root/d5b-e1-failsafe.sh is retained from the E1 window and closes only
# VOICE_STUDIO. This window must not touch it and must use its own unit and
# its own file (requirement 3).
function FailsafeNameVerdict($retainedName, $newName, $retainedUnit, $newUnit) {
  if ([string]$retainedName -eq [string]$newName) { return Verdict $false 'refused' 'the two-gate failsafe path equals the retained E1 failsafe path' }
  if ([string]$retainedUnit -eq [string]$newUnit) { return Verdict $false 'refused' 'the two-gate failsafe unit equals the retained E1 failsafe unit' }
  return Verdict $true 'confirmed' "retained failsafe untouched; this window uses $newUnit"
}

# --- the two routes, independently ----------------------------------------
# Verified before enablement, after enablement and after restoration
# (requirement 7). A status of 0, '' or $null means the route did not answer:
# its gate state is unknown, which is 'unconfirmed', never 'closed'.
function RouteVerdict($phase, $vsStatus, $vsCode, $eeStatus, $eeCode) {
  $want = @{ 'before' = 404; 'after-enable' = 200; 'after-restore' = 404 }
  if (-not $want.ContainsKey([string]$phase)) { return Verdict $false 'refused' "unknown phase '$phase'" }
  $w = [int]$want[[string]$phase]
  foreach ($r in @(@('voice-studio/:ep/playable', $vsStatus, $vsCode, 'VOICE_STUDIO_OFF'),
                   @('episodes/:ep/edit',         $eeStatus, $eeCode, 'EPISODE_EDIT_OFF'))) {
    $n = $r[0]
    if (-not (Measured $r[1]) -or [int]$r[1] -eq 0) { return Verdict $false 'unconfirmed' "$n did not answer at '$phase': its gate state is unknown" }
    if ([int]$r[1] -ne $w) { return Verdict $false 'refused' "$n returned $($r[1]) at '$phase', expected $w" }
    if ($w -eq 404 -and [string]$r[2] -ne [string]$r[3]) { return Verdict $false 'refused' "$n returned 404 at '$phase' but code '$($r[2])', expected $($r[3])" }
  }
  return Verdict $true 'confirmed' "both routes as expected at '$phase'"
}

# --- enablement, including the partial case -------------------------------
# One payload sets both flags in one dev.env change and one restart
# (requirement 4), but the two gates are still confirmed INDEPENDENTLY: a
# half-applied write, a restart that picked up one line, or a lost SSM
# response can leave one gate open and the other closed. Anything but
# both-confirmed is an incident, and because the command WAS sent, every
# outcome below still requires restoration.
function EnableVerdict($attempted, $vsStatus, $eeStatus) {
  if ([string]$attempted -ne 'yes') { return Verdict $false 'refused' 'the enable command was not sent' }
  $vsOn = ((Measured $vsStatus) -and [int]$vsStatus -eq 200)
  $eeOn = ((Measured $eeStatus) -and [int]$eeStatus -eq 200)
  if ($vsOn -and $eeOn)      { return Verdict $true  'confirmed'   'both gates confirmed open' }
  if ($vsOn -and -not $eeOn) { return Verdict $false 'refused'     'PARTIAL ENABLEMENT: Voice Studio is open, the Episode Editor is not; restore both' }
  if ($eeOn -and -not $vsOn) { return Verdict $false 'refused'     'PARTIAL ENABLEMENT: the Episode Editor is open, Voice Studio is not; restore both' }
  return Verdict $false 'unconfirmed' 'neither gate confirmed open, but the enable command WAS sent: treat BOTH as possibly enabled and restore'
}

# --- restoration ----------------------------------------------------------
# Both gates closed on their own route and code, both flags gone from
# dev.env, and dev.env byte-identical to the recorded baseline in content,
# owner, mode and line count (requirements 5 and 7).
function RestoreVerdict($attempted, $vsStatus, $vsCode, $eeStatus, $eeCode,
                        $devVs, $devEe, $fpNow, $fpBase, $statNow, $statBase, $linesNow, $linesBase) {
  if ([string]$attempted -ne 'yes') { return Verdict $false 'refused' 'restoration was not attempted' }
  $routes = RouteVerdict 'after-restore' $vsStatus $vsCode $eeStatus $eeCode
  if (-not $routes.Ok) { return Verdict $false $routes.State "routes: $($routes.Why)" }
  foreach ($p in @(@('dev.env VOICE_STUDIO', $devVs), @('dev.env EPISODE_EDIT', $devEe))) {
    if (-not (Measured $p[1])) { return Verdict $false 'unconfirmed' "$($p[0]) was not measured after restoration" }
    if ([int]$p[1] -ne 0)      { return Verdict $false 'refused' "$($p[0]) is still set after restoration" }
  }
  foreach ($p in @(@('fingerprint', $fpNow, $fpBase), @('owner/mode', $statNow, $statBase), @('line count', $linesNow, $linesBase))) {
    if (-not (Measured $p[1])) { return Verdict $false 'unconfirmed' "dev.env $($p[0]) was not measured after restoration" }
    if ([string]$p[1] -ne [string]$p[2]) { return Verdict $false 'refused' "dev.env $($p[0]) changed: $($p[2]) -> $($p[1])" }
  }
  return Verdict $true 'confirmed' 'both gates closed and dev.env byte-identical to the baseline'
}

# --- timer expiry ---------------------------------------------------------
# A failsafe that fires ends the window early. That is not itself a
# restoration failure, but it IS a stop: the window does not continue. What is
# unacceptable is a failsafe that fired and left either flag set, which is
# what the retained single-gate failsafe would do here (requirement 5).
function FailsafeFiredVerdict($fired, $devVs, $devEe) {
  if (-not (Measured $fired))  { return Verdict $false 'unconfirmed' 'whether the failsafe fired was not measured' }
  if ([string]$fired -ne 'yes') { return Verdict $true 'confirmed' 'the failsafe did not fire' }
  foreach ($p in @(@('VOICE_STUDIO', $devVs), @('EPISODE_EDIT', $devEe))) {
    if (-not (Measured $p[1])) { return Verdict $false 'unconfirmed' "the failsafe fired and $($p[0]) was not measured" }
    if ([int]$p[1] -ne 0)      { return Verdict $false 'refused' "the failsafe fired but $($p[0]) is still set: this failsafe does not close both gates" }
  }
  return Verdict $false 'refused' 'the failsafe fired: the window ended early with both gates closed by the timer'
}

# --- the single dialogue write -------------------------------------------
# Requirement 8: a future approved window allows exactly one manual
# placement. Judged on the measured revision delta and placement count, not
# on intent.
function SingleWriteVerdict($placements, $revBefore, $revAfter) {
  foreach ($p in @(@('placement count', $placements), @('edit_revision before', $revBefore), @('edit_revision after', $revAfter))) {
    if (-not (Measured $p[1])) { return Verdict $false 'unconfirmed' "$($p[0]) was not measured" }
  }
  if ([int]$placements -ne 1) { return Verdict $false 'refused' "expected exactly 1 dialogue placement, found $placements" }
  $d = [int]$revAfter - [int]$revBefore
  if ($d -ne 1) { return Verdict $false 'refused' "edit_revision moved by $d, expected exactly 1: an unauthorized additional write" }
  return Verdict $true 'confirmed' 'exactly one placement and one revision'
}
# endregion GATE-DECISIONS

# This window is authorized for exactly ONE write, and that write is the
# operator's click in the Editor -- never this script's. Both HTTP helpers
# therefore refuse any method but GET. The interlock is what makes "no
# uncontrolled additional API writes" a property of the code and not a promise.
function OnlyGet($method) {
  if ([string]$method -ne 'get') { Die "BLOCKED: this script may only issue GET; '$method' was attempted" }
}

# pm2 inventory, parsed from PM2INV|name|status|restarts.
function ParsePm2($text) {
  $h = @{}
  foreach ($line in ($text -split "`n")) {
    $m = [regex]::Match($line, 'PM2INV\|([^|\s]+)\|([^|\s]+)\|(\d+)')
    if ($m.Success) { $h[$m.Groups[1].Value] = @{ Status = $m.Groups[2].Value; Restarts = [int]$m.Groups[3].Value } }
  }
  # Belt and braces: if the transport ever flattens the output again, the
  # per-line pass finds nothing. Sweep the whole text with the same
  # whitespace-free pattern so a flattened payload still parses.
  if ($h.Count -eq 0) {
    foreach ($m in [regex]::Matches($text, 'PM2INV\|([^|\s]+)\|([^|\s]+)\|(\d+)')) {
      $h[$m.Groups[1].Value] = @{ Status = $m.Groups[2].Value; Restarts = [int]$m.Groups[3].Value }
    }
  }
  return $h
}
function Grab1($text, $pattern) {
  $m = [regex]::Match($text, $pattern)
  if ($m.Success) { return $m.Groups[1].Value }
  return $null
}

# --- HTTP (token in an in-memory header; never printed) ---------------------
function Api($method, $path) {
  OnlyGet $method
  $req = @{ Method = $method; Uri = "$ApiBase$path"; Headers = $script:H; UseBasicParsing = $true; TimeoutSec = 60 }
  try { return Invoke-RestMethod @req }
  catch {
    $sc = '?'; $code = '?'; $msg = ''; $txt = ''
    if ($_.Exception.Response) { try { $sc = [int]$_.Exception.Response.StatusCode } catch {} }
    if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $txt = [string]$_.ErrorDetails.Message }
    if (-not [string]::IsNullOrWhiteSpace($txt)) {
      try {
        $j = $txt | ConvertFrom-Json
        if ($j.code) { $code = [string]$j.code } else { $code = '(none in body)' }
        if ($j.error) { $msg = [string]$j.error }
      } catch { $code = '(body not json)' }
    } else { $code = '(no body recovered)' }
    if ($msg) { Note "   server said: $(Scrub $msg)" }
    Die "$method $path -> HTTP $sc code=$code"
  }
}
function TryApi($method, $path) {
  OnlyGet $method
  $req = @{ Method = $method; Uri = "$ApiBase$path"; Headers = $script:H; UseBasicParsing = $true; TimeoutSec = 60 }
  try { $r = Invoke-RestMethod @req; return @{ Status = 200; Code = '(2xx)'; Body = $r } }
  catch {
    $sc = 0; $code = '(no body recovered)'; $txt = ''
    if ($_.Exception.Response) { try { $sc = [int]$_.Exception.Response.StatusCode } catch {} }
    if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $txt = [string]$_.ErrorDetails.Message }
    if (-not [string]::IsNullOrWhiteSpace($txt)) {
      try { $j = $txt | ConvertFrom-Json; if ($j.code) { $code = [string]$j.code } else { $code = '(none in body)' } }
      catch { $code = '(body not json)' }
    }
    return @{ Status = $sc; Code = $code; Body = $null }
  }
}

# --- SSM: aws CLI only, explicit region, carries no token ------------------
function Ssm($label, $cmdText) {
  Head "SSM: $label"
  # .gitattributes carries `* text=auto`, so on Windows this very file is
  # checked out with CRLF and every here-string in it then holds \r\n. SSM
  # AWS-RunShellScript writes the payload to a file and runs it with bash,
  # where a trailing \r makes `set -u` into `set -u\r` and `fi` into `fi\r`:
  # "command not found", then a syntax error, in the middle of a window. The
  # payloads extracted from StageB-v10.ps1 are single-line and unaffected, but
  # everything goes through this one door, so it is normalised here once.
  $cmdText = ([string]$cmdText) -replace "`r", ''
  if ($cmdText.Contains([char]13)) { Die 'refusing to send a payload containing a carriage return' }
  $tmp = Join-Path $env:TEMP ("e1-" + [guid]::NewGuid().ToString('N') + ".json")
  try {
    @{ commands = @($cmdText) } | ConvertTo-Json -Compress | Set-Content -Path $tmp -Encoding ascii
    $id = [string](aws ssm send-command --region $Region --instance-ids $InstanceId `
            --document-name AWS-RunShellScript --parameters "file://$tmp" `
            --query "Command.CommandId" --output text)
    if ([string]::IsNullOrWhiteSpace($id) -or $id -eq 'None') { return @{ Status = 'SendFailed'; Code = -1; Out = ''; Err = 'send-command returned nothing' } }
    Note "   CommandId: $id"
    $status = 'Pending'; $n = 0
    while (($status -eq 'Pending' -or $status -eq 'InProgress') -and $n -lt 60) {
      Start-Sleep -Seconds 6; $n++
      $status = (aws ssm get-command-invocation --region $Region --command-id $id --instance-id $InstanceId --query "Status" --output text)
    }
    $rc  = (aws ssm get-command-invocation --region $Region --command-id $id --instance-id $InstanceId --query "ResponseCode" --output text)
    $out = (aws ssm get-command-invocation --region $Region --command-id $id --instance-id $InstanceId --query "StandardOutputContent" --output text)
    $err = (aws ssm get-command-invocation --region $Region --command-id $id --instance-id $InstanceId --query "StandardErrorContent" --output text)
    # PowerShell captures a native command's stdout as a STRING ARRAY, one
    # element per line. [string]$out would join those with SPACES and destroy
    # every line boundary, which makes any (?m)^...$ anchored match impossible.
    # Join on newlines so the output keeps the shape the box printed.
    if ($out -is [array]) { $outTxt = ($out -join "`n") } else { $outTxt = [string]$out }
    if ($err -is [array]) { $errTxt = ($err -join "`n") } else { $errTxt = [string]$err }
    Note "   Status=$status ResponseCode=$rc"
    if ($outTxt) { Write-Host (Scrub $outTxt) }
    if ($errTxt -and $errTxt -ne 'None' -and $errTxt.Trim()) { Write-Host "   stderr: $(Scrub $errTxt)" -ForegroundColor Yellow }
    $code = -1; [void][int]::TryParse([string]$rc, [ref]$code)
    return @{ Status = $status; Code = $code; Out = $outTxt; Err = $errTxt }
  }
  finally { Remove-Item $tmp -ErrorAction SilentlyContinue }
}

# Ssm that cannot throw. $ErrorActionPreference is 'Stop', so a transient aws
# failure inside Ssm raises a terminating error. On the main path that is what
# we want -- it unwinds into finally{} and restoration runs. INSIDE finally{}
# it is the opposite: a throw there would abort restoration at that line, skip
# the fallback rollback, and print no assertions, no report and no incident
# message. Same mistake as assuming a lost response means no effect: assuming
# a call either succeeds or returns. Every call in the restoration path goes
# through this instead, so a failure becomes a failed RESULT that the
# assertions then read as "not confirmed" -- which leaves the failsafe armed
# and declares an unresolved incident, the correct fail-closed outcome.
function SsmSafe($label, $cmdText) {
  try { return Ssm $label $cmdText }
  catch {
    Write-Host "   *** the SSM call '$label' FAILED: $(Scrub $_.Exception.Message)" -ForegroundColor Red
    Write-Host '   *** treating it as unconfirmed, not as harmless.' -ForegroundColor Red
    return @{ Status = 'Threw'; Code = -1; Out = ''; Err = [string]$_.Exception.Message }
  }
}

# ============================================================================
# PHASE 0 -- identity, region, SSM reachability  (preflight 1, 3, 4)
# ============================================================================
Head 'PHASE 0  identity, region, SSM reachability'
$selfRaw = Get-Content -LiteralPath $PSCommandPath -Raw
if ($selfRaw.Contains([char]13)) { $eol = 'CRLF (normalised to LF for every SSM payload)' } else { $eol = 'LF' }
Note "   this script's line endings: $eol"
Rec  "script line endings: $eol"
$who = (aws sts get-caller-identity --region $Region --query "[Account,Arn]" --output text)
if ([string]::IsNullOrWhiteSpace($who)) { Die 'aws sts get-caller-identity returned nothing' }
Note "   caller: $who"
Rec   "caller: $who"
Rec   "region: $Region"
$ping = (aws ssm describe-instance-information --region $Region --filters "Key=InstanceIds,Values=$InstanceId" --query "InstanceInformationList[].[InstanceId,PingStatus,AgentVersion]" --output text)
Note "   ssm: $ping"
if ($ping -notmatch 'Online') { Die "SSM does not report the instance Online: $ping" }
Rec   "ssm: $ping"
Step 'identity, region and SSM confirmed'

# ============================================================================
# PHASE 1 -- extract and verify the reviewed payloads  (preflight 5)
# ============================================================================
Head 'PHASE 1  payloads extracted from the reviewed StageB-v10.ps1'
if (-not (Test-Path -LiteralPath $StageBScript)) { Die "StageB script not found: $StageBScript" }
$sb = Get-Content -LiteralPath $StageBScript -Raw
function GrabCmd($name, $text) {
  $m = [regex]::Match($text, "(?m)^\`$$name\s*=\s*'(?<v>.*)'\s*$")
  if (-not $m.Success) { Die "could not extract `$$name from $StageBScript" }
  $v = $m.Groups['v'].Value
  # A PowerShell single-quoted literal escapes an inner quote by doubling it.
  # None of the three reviewed payloads contains one, and if that ever changes
  # a naive extraction would write a doubled quote into the wrapper file and
  # produce a broken restore script. Refuse rather than guess.
  if ($v.Contains("'")) { Die "`$$name contains a quote; extraction is not safe. STOP." }
  return $v
}
# The REVISED two-gate payloads, by their own names. They are additions to the
# reviewed StageB script, not edits of the one-gate payloads: ENABLE_CMD,
# RESTORE_CMD and UNCOND_CMD keep their text and their audited hashes, so the
# E1 window's artefacts stay reviewable and reproducible (requirement 1).
$ENABLE_CMD  = GrabCmd 'ENABLE2_CMD'  $sb
$RESTORE_CMD = GrabCmd 'RESTORE2_CMD' $sb
$UNCOND_CMD  = GrabCmd 'UNCOND2_CMD'  $sb
if ($ENABLE_CMD  -notmatch [regex]::Escape("EXP=$HASH_ENABLE2"))  { Die 'ENABLE2_CMD does not carry the reviewed sha256' }
if ($RESTORE_CMD -notmatch [regex]::Escape("EXP=$HASH_RESTORE2")) { Die 'RESTORE2_CMD does not carry the reviewed sha256' }
if ($UNCOND_CMD  -notmatch [regex]::Escape("EXP=$HASH_UNCOND2"))  { Die 'UNCOND2_CMD does not carry the reviewed sha256' }
# A two-gate payload that does not name both flags is the wrong payload,
# whatever its hash says. Checked before anything is sent.
foreach ($pair in @(@('ENABLE2_CMD', $ENABLE_CMD), @('RESTORE2_CMD', $RESTORE_CMD), @('UNCOND2_CMD', $UNCOND_CMD))) {
  if ($pair[1] -notmatch 'VOICE_STUDIO') { Die "$($pair[0]) does not mention VOICE_STUDIO" }
  if ($pair[1] -notmatch 'EPISODE_EDIT') { Die "$($pair[0]) does not mention EPISODE_EDIT: it cannot be a two-gate payload" }
}
# The retained E1 backup name must not appear in the enable payload: this
# window writes its own backup and must not overwrite the retained one
# (requirement 2).
if ($ENABLE_CMD -match [regex]::Escape($RETAINED_BACKUP)) { Die "ENABLE2_CMD names ${RETAINED_BACKUP}: it would overwrite the retained E1 backup" }
if ($ENABLE_CMD -notmatch [regex]::Escape($BACKUP2_NAME)) { Die "ENABLE2_CMD does not name $BACKUP2_NAME" }
Note "   enable2  payload sha256 $HASH_ENABLE2  OK"
Note "   restore2 payload sha256 $HASH_RESTORE2  OK"
Note "   uncond2  payload sha256 $HASH_UNCOND2  OK"
Note "   each names both flags; the enable writes $BACKUP2_NAME, not $RETAINED_BACKUP"
Rec  'revised two-gate payload hashes verified; both flags named in all three'
Step 'revised payloads verified'

# ============================================================================
# PHASE 2 -- read-only box state  (P1-P4, P10 baseline, F1-F3, systemd)
# ============================================================================
$READS = @'
set -u
U=ubuntu; H=/home/$U; C=$H/.config/episode-dev; A=$H/episode-metadata
E=$C/dev.env; AE=$C/app.env
PROBE=00000000-0000-4000-8000-000000000000
as() { sudo -u "$U" -H bash -lc "$1"; }
code() { curl -s -m 15 -o /tmp/e1.body -w '%{http_code}' "$1"; }
errcode() { python3 -c 'import json
try: print(json.load(open("/tmp/e1.body")).get("code") or "-")
except Exception: print("-")'; }

echo "== P1 service health"
echo "   /health: $(code http://127.0.0.1:3002/health) $(python3 -c 'import json;d=json.load(open("/tmp/e1.body"));print(d.get("status"),d.get("database"))' 2>/dev/null)"
echo "   bound: $(ss -ltn | awk '$4 ~ /:3002$/{print $4}' | sort -u | tr '\n' ' ')"

echo "== P3 pm2 process inventory (RECORDED to be preserved, not to be changed)"
as 'pm2 jlist' | python3 -c 'import json,sys
for a in json.load(sys.stdin): print("PM2INV|%s|%s|%s" % (a["name"], a["pm2_env"]["status"], a["pm2_env"]["restart_time"]))'
VW=$(as 'pm2 jlist' | python3 -c 'import json,sys
print(sum(1 for a in json.load(sys.stdin) if a["name"]=="episode-voice-worker" and a["pm2_env"]["status"]=="online"))')
echo "VOICEWORKER-ONLINE|$VW"
WD=$(as "pm2 logs episode-worker --nostream --lines 200 --raw 2>/dev/null" | grep -c 'Generation worker is disabled')
echo "WORKER-SAYS-DISABLED|$WD"

echo "== P2 environment baseline (BOTH gate flags)"
echo "   dev.env VOICE_STUDIO lines: $(grep -c '^VOICE_STUDIO=' "$E")"
echo "   dev.env VOICE_FROM_FOOTAGE lines: $(grep -c '^VOICE_FROM_FOOTAGE=' "$E")"
echo "   dev.env GENERATION_WORKER_ENABLED lines: $(grep -c '^GENERATION_WORKER_ENABLED=' "$E")"
echo "BASE-DEV-VS|$(grep -c '^VOICE_STUDIO=' "$E")"
echo "BASE-DEV-EE|$(grep -c '^EPISODE_EDIT=' "$E")"
echo "DEVENV-STAT|$(stat -c '%U:%G|%a' "$E")"
echo "DEVENV-LINES|$(wc -l < "$E")"
# The fingerprint excludes BOTH gate lines, so it is stable while either is
# set. Measured 2026-12-08: with neither present this is the same value as the
# E1 baseline that excluded VOICE_STUDIO alone, f4840e3b..., so restoration
# still compares against the filed figure.
echo "DEVENV-FP|$(grep -v '^VOICE_STUDIO=' "$E" | grep -v '^EPISODE_EDIT=' | sha256sum | cut -d' ' -f1)"

echo "== F3 app.env: neither gate flag may be set there (it survives deploys)"
echo "   app.env VOICE_STUDIO lines: $(grep -c '^VOICE_STUDIO=' "$AE")"
echo "BASE-APP-VS|$(grep -c '^VOICE_STUDIO=' "$AE")"
echo "BASE-APP-EE|$(grep -c '^EPISODE_EDIT=' "$AE")"

echo "== retained artefacts of the E1 window: PRESERVED, never written"
echo "BACKUP-RETAINED|$(test -e "$C/__RETAINED_BACKUP__" && echo yes || echo no)"
echo "BACKUP-NEW|$(test -e "$C/__BACKUP2__" && echo yes || echo no)"
echo "FAILSAFE-RETAINED|$(test -e __RETAINED_FAILSAFE__ && echo yes || echo no)"
echo "FAILSAFE-NEW|$(test -e __FAILSAFE2__ && echo yes || echo no)"

echo "== F2 .env symlink target"
echo "   readlink: $(readlink -f "$A/.env")"

echo "== F1 pm2 boot service"
echo "   pm2-ubuntu.service: $(systemctl is-enabled pm2-ubuntu.service 2>&1 | head -1)"
echo "   pm2-root.service:   $(systemctl is-enabled pm2-root.service 2>&1 | head -1)"

echo "== systemd availability (for the failsafe)"
echo "   pid1: $(ps -p 1 -o comm= 2>/dev/null)"
echo "   systemctl: $(systemctl --version 2>/dev/null | head -1)"
echo "   systemd-run: $(command -v systemd-run || echo MISSING)"

echo "== 0.2 installed revision"
echo "   HEAD: $(as "git -C '$A' rev-parse HEAD")"

echo "== P4 gate before (no token; the gate precedes auth)"
GS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); GC=$(errcode)
echo "   /studio no token: $GS $GC"
echo "BEFORE-VS|$GS|$GC"
# Requirement 7, before enablement: the Episode Editor route is asked
# SEPARATELY. Both gates sit in front of requireAuth (voiceStudioRoutes.js:53,
# episodeEditRoutes.js:57), so an unauthenticated probe is a sound test of the
# gate and needs no token.
ES=$(code "http://127.0.0.1:3002/api/v1/episodes/$PROBE/edit"); EC=$(errcode)
echo "   /edit no token:   $ES $EC"
echo "BEFORE-EE|$ES|$EC"
echo "   401 guard: $(code http://127.0.0.1:3002/api/v1/shows)"
if test "$GS" = 404 -a "$GC" = VOICE_STUDIO_OFF; then echo GATE=DISABLED-CONFIRMED; else echo GATE=NOT-DISABLED-INVESTIGATE; fi
if test "$ES" = 404 -a "$EC" = EPISODE_EDIT_OFF; then echo GATE-EE=DISABLED-CONFIRMED; else echo GATE-EE=NOT-DISABLED-INVESTIGATE; fi
rm -f /tmp/e1.body
echo READS-DONE
'@
$READS = $READS.Replace('__RETAINED_BACKUP__', $RETAINED_BACKUP).Replace('__BACKUP2__', $BACKUP2_NAME).Replace('__RETAINED_FAILSAFE__', $RETAINED_FAILSAFE).Replace('__FAILSAFE2__', $FAILSAFE_PATH)
if ($READS -match '__RETAINED_BACKUP__|__BACKUP2__|__RETAINED_FAILSAFE__|__FAILSAFE2__') { Die 'the preflight payload did not expand its artefact names' }
$r = Ssm 'P1-P4, F1-F3, systemd, installed revision (read only)' $READS
if ($r.Code -ne 0 -or $r.Out -notmatch 'READS-DONE') { Die 'the read-only preflight did not complete' }
if ($r.Out -notmatch 'GATE=DISABLED-CONFIRMED')      { Die 'P4: Voice Studio is not confirmed disabled before the window' }
if ($r.Out -notmatch 'GATE-EE=DISABLED-CONFIRMED')   { Die 'P4: the Episode Editor gate is not confirmed disabled before the window' }

# --- requirement 7, before enablement: both routes, by verdict -----------
$bv = RouteVerdict 'before' (Grab1 $r.Out 'BEFORE-VS\|(\d+)\|') (Grab1 $r.Out 'BEFORE-VS\|\d+\|([A-Z_-]+)') (Grab1 $r.Out 'BEFORE-EE\|(\d+)\|') (Grab1 $r.Out 'BEFORE-EE\|\d+\|([A-Z_-]+)')
Note "   both routes before enablement : $($bv.State) -- $($bv.Why)"
if (-not $bv.Ok) { Die "preflight routes: $($bv.Why)" }
Rec "preflight routes: $($bv.Why)"

# --- requirement 2: the flag baseline is clean ---------------------------
$blv = BaselineVerdict (Grab1 $r.Out 'BASE-DEV-VS\|(\d+)') (Grab1 $r.Out 'BASE-DEV-EE\|(\d+)') (Grab1 $r.Out 'BASE-APP-VS\|(\d+)') (Grab1 $r.Out 'BASE-APP-EE\|(\d+)')
Note "   flag baseline                 : $($blv.State) -- $($blv.Why)"
if (-not $blv.Ok) { Die "baseline: $($blv.Why)" }
Rec "flag baseline: $($blv.Why)"

# --- requirements 2 and 3: the retained artefacts -----------------------
$bkv = BackupVerdict (Grab1 $r.Out 'BACKUP-RETAINED\|(\w+)') (Grab1 $r.Out 'BACKUP-NEW\|(\w+)') $RETAINED_BACKUP $BACKUP2_NAME
Note "   retained E1 backup            : $($bkv.State) -- $($bkv.Why)"
if (-not $bkv.Ok) { Die "backup protection: $($bkv.Why)" }
Rec "backup protection: $($bkv.Why)"
$fnv = FailsafeNameVerdict $RETAINED_FAILSAFE $FAILSAFE_PATH $RETAINED_UNIT $UNIT_FAILSAFE
if (-not $fnv.Ok) { Die "failsafe naming: $($fnv.Why)" }
$fsNew = Grab1 $r.Out 'FAILSAFE-NEW\|(\w+)'
if ($fsNew -ne 'no') { Die "$FAILSAFE_PATH already exists; refusing to overwrite an unexplained file" }
$fsOld = Grab1 $r.Out 'FAILSAFE-RETAINED\|(\w+)'
if ($fsOld -ne 'yes') { Die "$RETAINED_FAILSAFE is missing; the retained E1 failsafe must be preserved" }
Note "   retained E1 failsafe          : $($fnv.State) -- $($fnv.Why)"
Rec "failsafe naming: $($fnv.Why); retained file present, this window's path free"
if ($r.Out -notmatch 'dev\.env VOICE_STUDIO lines: 0'){ Die 'P2: dev.env already carries a VOICE_STUDIO line' }
if ($r.Out -notmatch 'app\.env VOICE_STUDIO lines: 0'){ Die 'F3: app.env carries VOICE_STUDIO; it would survive deploys' }
if ($r.Out -notmatch 'systemd-run: /')                { Die 'systemd-run is missing: the failsafe cannot be armed, so E1 does not proceed' }
if ($r.Out -notmatch 'readlink: /home/ubuntu/\.config/episode-dev/dev\.env') { Die 'F2: .env does not resolve to dev.env; this plan assumes it does. STOP and revise.' }
if ($r.Out -notmatch 'HEAD: 5cb756789dad23383dd8001dc4ec8132340bd0b2') { Die 'installed revision moved; restore2.sh is pinned to 5cb75678 and would abort' }
if ($r.Out -notmatch 'GENERATION_WORKER_ENABLED lines: 0') { Die 'P2: dev.env sets GENERATION_WORKER_ENABLED; worker isolation is not at baseline' }
if ($r.Out -notmatch 'VOICE_FROM_FOOTAGE lines: 0')        { Die 'P2: dev.env sets VOICE_FROM_FOOTAGE; footage jobs would arm with the gate on' }

# --- the process inventory is RECORDED so it can be PRESERVED --------------
# episode-worker is the general-purpose worker. Window 5 found it online and
# healthy and it must stay exactly as it is: this script never stops, starts,
# restarts or asserts the absence of it. What must stay absent or offline is
# episode-voice-worker, and what must stay off are the two flags.
$script:PmBefore = ParsePm2 $r.Out
if ($script:PmBefore.Count -lt 1)                  { Die 'P3: the pm2 inventory could not be read' }
if (-not $script:PmBefore.ContainsKey('episode-api')) { Die 'P3: episode-api is not in the inventory' }
if ($script:PmBefore['episode-api'].Status -ne 'online') { Die "P3: episode-api is $($script:PmBefore['episode-api'].Status), expected online" }
$vwOnline = Grab1 $r.Out 'VOICEWORKER-ONLINE\|(\d+)'
if ($null -eq $vwOnline) { Die 'P3: the voice-worker check did not report' }
if ([int]$vwOnline -ne 0) { Die 'P3: episode-voice-worker is online; voice generation must remain disabled' }
$wd = Grab1 $r.Out 'WORKER-SAYS-DISABLED\|(\d+)'
if ($null -eq $wd -or [int]$wd -lt 1) { Die 'P3: the worker log does not say "Generation worker is disabled"' }

$script:DevEnvStat  = Grab1 $r.Out 'DEVENV-STAT\|([^|\s]+\|[0-7]{3,4})'
$script:DevEnvLines = Grab1 $r.Out 'DEVENV-LINES\|(\d+)'
$script:DevEnvFp    = Grab1 $r.Out 'DEVENV-FP\|([0-9a-f]{64})'
if (-not $script:DevEnvStat -or -not $script:DevEnvLines -or -not $script:DevEnvFp) { Die 'P2: the dev.env fingerprint could not be read' }

Note ''
Note '   recorded process inventory (to be preserved):'
foreach ($k in ($script:PmBefore.Keys | Sort-Object)) {
  Note "     $k  status=$($script:PmBefore[$k].Status)  restarts=$($script:PmBefore[$k].Restarts)"
}
Note "   dev.env  owner/mode=$($script:DevEnvStat)  lines=$($script:DevEnvLines)"
Note "   dev.env  fingerprint (both gate lines excluded) = $($script:DevEnvFp)"
Rec "P3 inventory recorded: $([string]::Join(', ', ($script:PmBefore.Keys | Sort-Object | ForEach-Object { "$_=$($script:PmBefore[$_].Status)/$($script:PmBefore[$_].Restarts)" })))"
Rec "P3 episode-voice-worker online=0; episode-worker log says disabled ($wd hits)"
Rec "P2 dev.env owner/mode=$($script:DevEnvStat) lines=$($script:DevEnvLines) fp=$($script:DevEnvFp)"
Rec 'P1-P4, F1-F3 passed; gate disabled, voice worker absent/offline, both flags off, HEAD pinned, .env symlink confirmed'
Step 'read-only box state confirmed and inventory recorded'

# ============================================================================
# PHASE 3 -- read-only SQL (S1-S5), reusing the reviewed fixtures.sh idiom
# ============================================================================
$SQL = @'
set -u
C=/home/ubuntu/.config/episode-dev
if ! test -r "$C/dev.env"; then echo "S0 UNREADABLE: dev.env -- cannot check the rows"; exit 10; fi
set -a; . "$C/dev.env"; set +a
HH=${DB_HOST:-}; NN=${DB_NAME:-}; UU=${DB_USER:-}; PT=${DB_PORT:-5432}
if test -z "$HH" -o -z "$NN" -o -z "$UU"; then echo "S0 UNREADABLE: DB_HOST/DB_NAME/DB_USER unset"; exit 10; fi
q() { PGPASSWORD="${DB_PASSWORD:-}" PGCONNECT_TIMEOUT=10 psql -X -Atq -h "$HH" -p "$PT" -U "$UU" -d "$NN" -c "$1" 2>&1; }
PING=$(q 'SELECT 1')
if test "x$PING" != "x1"; then echo "S0 UNREADABLE: psql did not answer -- NOT the same as the rows being absent"; exit 10; fi
EP='__EPISODE__'

# v9 (condition 5): structurally IN FORCE is NOT the same as currently
# playable. v8 asked only `superseded_at IS NULL`, which an invalidated or
# revoked approval also satisfies. IN FORCE here is the predicate the unique
# index uses (20261027200000-create-voice-studio-tables.js:185). The three
# conditions SQL can also decide -- candidate not deleted, approved revision
# is the latest, approval's association is the current one -- are checked too,
# mirroring voiceStudioService.latestRevision / currentAssociation (both key
# on candidate_id). What SQL CANNOT decide is stated as such below.
AP='__APPROVAL__'
echo "S1 approvals for beat 1 line 0, not superseded only (what v8 asked): $(q "SELECT count(*) FROM line_voice_approvals WHERE episode_id='$EP' AND beat_number=1 AND line_index=0 AND superseded_at IS NULL")"
echo "S1 approvals IN FORCE for beat 1 line 0:"
q "SELECT id FROM line_voice_approvals WHERE episode_id='$EP' AND beat_number=1 AND line_index=0 AND superseded_at IS NULL AND invalidated_at IS NULL AND revoked_at IS NULL AND deleted_at IS NULL" | sed 's/^/   /'
echo "S1 count: $(q "SELECT count(*) FROM line_voice_approvals WHERE episode_id='$EP' AND beat_number=1 AND line_index=0 AND superseded_at IS NULL AND invalidated_at IS NULL AND revoked_at IS NULL AND deleted_at IS NULL")"
echo "S1 target approval timestamps: $(q "SELECT 'superseded='||coalesce(superseded_at::text,'no')||' invalidated='||coalesce(invalidated_at::text,'no')||' revoked='||coalesce(revoked_at::text,'no')||' deleted='||coalesce(deleted_at::text,'no') FROM line_voice_approvals WHERE id='$AP'")"
echo "S1 approved candidate deleted: $(q "SELECT coalesce(c.deleted_at::text,'no') FROM line_voice_candidates c JOIN line_voice_approvals a ON a.candidate_id=c.id WHERE a.id='$AP'")"
echo "S1 approved revision is the latest: $(q "SELECT CASE WHEN a.candidate_revision_id=(SELECT r.id FROM line_voice_candidate_revisions r WHERE r.candidate_id=a.candidate_id AND r.deleted_at IS NULL ORDER BY r.revision_no DESC LIMIT 1) THEN 'yes' ELSE 'no' END FROM line_voice_approvals a WHERE a.id='$AP'")"
echo "S1 approval association is the current one: $(q "SELECT CASE WHEN a.association_id=(SELECT s.id FROM line_voice_associations s WHERE s.candidate_id=a.candidate_id AND s.superseded_at IS NULL AND s.deleted_at IS NULL LIMIT 1) THEN 'yes' ELSE 'no' END FROM line_voice_approvals a WHERE a.id='$AP'")"
echo "S1 pinned vs episode script_seq: $(q "SELECT a.pinned_script_seq::text||' vs '||e.script_seq::text FROM line_voice_approvals a JOIN episodes e ON e.id=a.episode_id WHERE a.id='$AP'")"
echo "S1 reconfirmations: $(q "SELECT count(*) FROM line_voice_reconfirmations WHERE approval_id='$AP'")"
echo "S1 NOTE: IN FORCE above is structural. Whether the approval is PLAYABLE"
echo "S1 NOTE: also needs the script revision, the line-context resolution and"
echo "S1 NOTE: the reconfirmation pins, which only voiceStudioService.evaluate()"
echo "S1 NOTE: decides. SQL cannot answer it. It is asserted at A1, against GET"
echo "S1 NOTE: /playable, once the gate is open -- not inferred from these rows."

echo "S2 associations on this episode: $(q "SELECT count(*) FROM line_voice_associations WHERE episode_id='$EP'")"
echo "S2 target association present: $(q "SELECT count(*) FROM line_voice_associations WHERE id='__ASSOC__'")"

echo "S3 source asset:"
q "SELECT id||' '||coalesce(sha256,'(null)')||' '||coalesce(duration_ms::text,'(null)') FROM voice_source_assets WHERE id='__SOURCE__'" | sed 's/^/   /'

echo "S4 existing dialogue placements for beat 1 line 0: $(q "SELECT count(*) FROM timeline_items WHERE episode_id='$EP' AND kind='dialogue_placement' AND line_beat=1 AND line_index=0 AND deleted_at IS NULL")"
echo "S4 all live dialogue placements on this episode: $(q "SELECT count(*) FROM timeline_items WHERE episode_id='$EP' AND kind='dialogue_placement' AND deleted_at IS NULL")"

echo "S5 edit_revision: $(q "SELECT coalesce(max(edit_revision)::text,'(no row)') FROM episode_edit_state WHERE episode_id='$EP'")"

echo "RESIDUE candidates: $(q "SELECT count(*) FROM line_voice_candidates WHERE episode_id='$EP'")"
echo "RESIDUE revisions:  $(q "SELECT count(*) FROM line_voice_candidate_revisions r JOIN line_voice_candidates c ON c.id=r.candidate_id WHERE c.episode_id='$EP'")"
echo "RESIDUE versions:   $(q "SELECT count(*) FROM edit_versions WHERE episode_id='$EP' AND deleted_at IS NULL")"
echo SQL-DONE
'@
# The quotes live in the SQL template (EP='__EPISODE__'), not in the value
# substituted here. v5 put them in the value instead, which also produced
# valid SQL -- bash consumes the quotes on the assignment and the queries
# re-add them -- but it split the quoting across two files and two languages,
# so either half looks wrong in isolation and an edit to either breaks it.
# One source of quoting; the value substituted is a bare, validated uuid.
foreach ($pair in @(@('EPISODE_ID',$EPISODE_ID), @('ASSOCIATION_ID',$ASSOCIATION_ID), @('SOURCE_ID',$SOURCE_ID), @('APPROVAL_ID',$APPROVAL_ID))) {
  # NeedUuid enforces ^hex{8}-hex{4}-hex{4}-hex{4}-hex{12}$, so a value that
  # passes cannot contain a quote, a backslash, a dollar or a backtick. A
  # separate metacharacter check would be redundant -- and the obvious way to
  # write one puts a \" inside a PowerShell double-quoted string, where the
  # backslash is NOT an escape and the string ends early.
  [void](NeedUuid $pair[1] $pair[0])
}
$SQL = $SQL.Replace('__EPISODE__', $EPISODE_ID).Replace('__ASSOC__', $ASSOCIATION_ID).Replace('__SOURCE__', $SOURCE_ID).Replace('__APPROVAL__', $APPROVAL_ID)
if ($SQL -match "''|__EPISODE__|__ASSOC__|__SOURCE__|__APPROVAL__") { Die 'the SQL template did not expand to exactly one pair of quotes' }
Note "   SQL expanded: EP='$EPISODE_ID' (one quote pair, validated uuid)" 
$r = Ssm 'S1-S5 fixture state (read only)' $SQL
if ($r.Code -ne 0 -or $r.Out -notmatch 'SQL-DONE') { Die 'the SQL preflight did not complete' }
if ($r.Out -notmatch 'S1 count: 1')                { Die 'S1: expected exactly one IN FORCE approval for beat 1 line 0' }
if ($r.Out -notmatch [regex]::Escape($APPROVAL_ID)){ Die "S1: approval $APPROVAL_ID is not the one in force" }
# v9 (condition 5): assert each structural condition the box measured, rather
# than reading "not superseded" as "playable".
if ($r.Out -notmatch 'S1 target approval timestamps: superseded=no invalidated=no revoked=no deleted=no') { Die 'S1: the approval is superseded, invalidated, revoked or soft-deleted' }
if ($r.Out -notmatch 'S1 approved candidate deleted: no')        { Die 'S1: the approved candidate is soft-deleted' }
if ($r.Out -notmatch 'S1 approved revision is the latest: yes')  { Die 'S1: the approved revision is not the latest revision (outdated_take)' }
if ($r.Out -notmatch 'S1 approval association is the current one: yes') { Die 'S1: the approval names an association that is no longer current (take_reassigned)' }
if ($r.Out -notmatch [regex]::Escape($SOURCE_SHA256)) { Die 'S3: the source asset sha256 does not match the window 5 record' }
if ($r.Out -notmatch 'S4 existing dialogue placements for beat 1 line 0: 0') { Die 'S4: a dialogue placement already exists for that line; POST /dialogue would return LINE_ALREADY_PLACED' }
Rec 'S1-S5 passed; one approval IN FORCE, candidate live, revision latest, association current, source sha256 matches, no existing placement'
Rec 'S1 note: in force is structural; playability is asserted at A1 against GET /playable'
foreach ($ln in @('S1 pinned vs episode script_seq', 'S1 reconfirmations')) {
  $v = Grab1 $r.Out "$([regex]::Escape($ln)): (.+)"
  if ($null -ne $v) { Rec "$ln : $($v.Trim())" }
}
Step 'fixture state confirmed'

# ============================================================================
# EVERYTHING BELOW RESTORES IN finally{}
# The try opens HERE, before the first write of any kind, so that a failure
# between writing the wrapper, arming the timer and the window itself still
# reaches restoration and still reports. The finally block handles the case
# where the gate was never enabled: it runs no payload, but it still VERIFIES
# the gate, and it still refuses to clear the timer unless all four
# assertions pass.
# ============================================================================
try {
# ============================================================================
# PHASE 4 -- write the failsafe wrapper (ONE file) + parse check
# ============================================================================
Head "PHASE 4  write $FAILSAFE_PATH (the only file this window creates)"
$b64 = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes($UNCOND_CMD))
$WRITE = "set -u`n" +
  "printf %s $b64 | base64 -d > $FAILSAFE_PATH`n" +
  "chown root:root $FAILSAFE_PATH; chmod 700 $FAILSAFE_PATH`n" +
  "echo `"   wrapper: `$(stat -c '%U:%G %a' $FAILSAFE_PATH)`"`n" +
  "echo `"WRAPPER-SHA|`$(sha256sum $FAILSAFE_PATH | cut -d' ' -f1)`"`n" +
  "echo `"   carries audited payload hash: `$(grep -c $HASH_UNCOND2 $FAILSAFE_PATH)`"`n" +
  "echo `"   running as: `$(whoami)`"`n" +
  "bash -n $FAILSAFE_PATH && echo PARSE-OK`n" +
  "echo WRITE-DONE`n"
$r = Ssm 'write the failsafe wrapper, verify permissions and parse' $WRITE
if ($r.Code -ne 0 -or $r.Out -notmatch 'WRITE-DONE') { Die 'the failsafe wrapper was not written' }
if ($r.Out -notmatch 'PARSE-OK')                     { Die 'the failsafe wrapper does not parse; do NOT arm it' }
if ($r.Out -notmatch 'root:root 700')                { Die 'the failsafe wrapper has unexpected ownership or mode' }
if ($r.Out -notmatch 'carries audited payload hash: 1') { Die 'the wrapper does not carry the audited payload hash' }
# The wrapper file's OWN hash is not the payload hash: its content is the
# UNCOND2_CMD text, and $HASH_UNCOND2 is the hash of the stageA-restore.sh that
# text decodes and verifies at fire time (carried as its EXP= constant, which
# the grep above confirms is present). Capture what the box measured, so the
# probe can assert against the real value instead of the wrong one.
$script:WrapperSha = Grab1 $r.Out 'WRAPPER-SHA\|([0-9a-f]{64})'
if ($null -eq $script:WrapperSha) { Die 'the wrapper sha256 was not reported' }
$script:WroteFile = $true
Rec "wrapper written: $FAILSAFE_PATH root:root 700, parses, own sha256 $($script:WrapperSha), carries payload hash $HASH_UNCOND2"
Step 'failsafe wrapper in place'

# ============================================================================
# PHASE 5 -- side-effect-free timer probe  (preflight 6, 7)
# ============================================================================
Head 'PHASE 5  timer probe (touches nothing; proves systemd fires with no client)'
$PROBE_ARM = "set -u`n" +
  "systemd-run --unit=$UNIT_PROBE_ID --on-active=90sec --collect /usr/bin/whoami`n" +
  "systemd-run --unit=$UNIT_PROBE_SH --on-active=90sec --collect /usr/bin/sha256sum $FAILSAFE_PATH`n" +
  "systemctl list-timers --all $UNIT_PROBE_ID.timer $UNIT_PROBE_SH.timer --no-pager`n" +
  "echo PROBE-ARMED`n"
$r = Ssm 'arm two transient probe units at +90s' $PROBE_ARM
if ($r.Code -ne 0 -or $r.Out -notmatch 'PROBE-ARMED') { Die 'the probe units could not be armed' }
Note '   waiting 120s with NO session attached to the box ...'
Start-Sleep -Seconds 120
$PROBE_READ = "set -u`n" +
  "echo PROBE-ID-BEGIN`n" +
  "journalctl -u $UNIT_PROBE_ID --no-pager -n 20 | tail -5`n" +
  "echo PROBE-ID-END`n" +
  "echo PROBE-SHA-BEGIN`n" +
  "journalctl -u $UNIT_PROBE_SH --no-pager -n 20 | tail -5`n" +
  "echo PROBE-SHA-END`n" +
  "echo PROBE-READ-DONE`n"
$r = Ssm 'read the probe journal (a fresh connection; nothing was attached when they fired)' $PROBE_READ
if ($r.Code -ne 0 -or $r.Out -notmatch 'PROBE-READ-DONE') { Die 'the probe journal could not be read' }
# The two journals are read between markers and asserted SEPARATELY. A single
# match for 'root' over the combined output would also be satisfied by the
# string /root/d5b-e1-failsafe.sh in the sha256sum unit's own output, so it
# could pass without whoami ever having run. Scope each assertion to the unit
# that is supposed to prove it.
$idSection  = Grab1 $r.Out '(?s)PROBE-ID-BEGIN(.*?)PROBE-ID-END'
$shaSection = Grab1 $r.Out '(?s)PROBE-SHA-BEGIN(.*?)PROBE-SHA-END'
if ($null -eq $idSection -or $null -eq $shaSection) { Die 'probe: the journal sections could not be separated' }
if ($idSection -notmatch '\broot\b')      { Die 'probe: the identity unit did not report running as root' }
if ($shaSection -notmatch $script:WrapperSha) { Die "probe: the hash unit reported a wrapper hash other than $($script:WrapperSha)" }
Rec "timer probe fired with no client attached; ran as root; wrapper sha256 $($script:WrapperSha) confirmed by the timer itself"
Step 'systemd timer mechanism verified'

# ============================================================================
# PHASE 6 -- arm the 60-minute failsafe BEFORE the gate is enabled
# ============================================================================
Head "PHASE 6  arm the ${FuseMinutes}-minute restoration failsafe"
$ARM = "set -u`n" +
  "systemd-run --unit=$UNIT_FAILSAFE --on-active=${FuseMinutes}min --collect /bin/bash $FAILSAFE_PATH`n" +
  "systemctl list-timers --all $UNIT_FAILSAFE.timer --no-pager`n" +
  "echo `"FAILSAFE-ACTIVE|`$(systemctl is-active $UNIT_FAILSAFE.timer)`"`n" +
  "echo `"FAILSAFE-UNITS|`$(systemctl list-timers --no-pager | grep -c $UNIT_FAILSAFE || true)`"`n" +
  "echo `"PROBE-UNITS|`$(systemctl list-timers --no-pager | grep -c d5b-e1-probe || true)`"`n" +
  "echo ARMED`n"
$script:TimerAttempted = $true   # set BEFORE the call: a lost response may still have armed it
$r = Ssm "arm $UNIT_FAILSAFE at +${FuseMinutes}min" $ARM
if ($r.Code -ne 0 -or $r.Out -notmatch 'ARMED')        { Die 'the failsafe could not be armed' }
if ($r.Out -notmatch "$UNIT_FAILSAFE\.timer")          { Die 'the failsafe timer is not listed' }
if ($r.Out -notmatch 'FAILSAFE-ACTIVE\|active')        { Die 'the failsafe timer is not active' }
$fsUnits = Grab1 $r.Out 'FAILSAFE-UNITS\|(\d+)'
if ($null -eq $fsUnits -or [int]$fsUnits -lt 1)        { Die 'the failsafe timer is not in the timer list' }
# The probe units (d5b-e1-probe-id / d5b-e1-probe-sha) are DISTINCT units from
# the failsafe (d5b-e1-failsafe), they are armed and collected BEFORE the
# failsafe is armed, and nothing in this script ever stops a unit by glob --
# the only stop is the literal `d5b-e1-failsafe.timer` at the very end, after
# every assertion has passed. Assert that separation rather than assume it.
# This now reads a count the box computed over ALL timers. The previous form
# matched the ARM output, which lists only the failsafe unit by name, so it
# could never have detected a lingering probe: a vacuous check.
$probeUnits = Grab1 $r.Out 'PROBE-UNITS\|(\d+)'
if ($null -eq $probeUnits)            { Die 'the probe-unit count was not reported' }
if ([int]$probeUnits -ne 0)           { Die "a probe unit is still armed ($probeUnits); it must not coexist with the failsafe" }
Rec "probe units remaining at arming: 0; failsafe units listed: $fsUnits" 
$script:TimerArmed = $true
# v9 (condition 6): v8 took a LOCAL Get-Date and formatted it with 'u', which
# appends "Z" without converting to UTC, so the armed line read six hours off
# the box's own NEXT (it logged 06:30:28Z against the timer's 12:30:17 UTC).
# UTC and local are now computed separately and each labelled as what it is.
$armedLocal = Get-Date
$armedUtc   = $armedLocal.ToUniversalTime()
$expiryLocal = $armedLocal.AddMinutes($FuseMinutes)
$expiry      = $expiryLocal            # local; every 'local' print below uses it
$expiryUtc   = $armedUtc.AddMinutes($FuseMinutes)
Rec "failsafe armed $($armedUtc.ToString('yyyy-MM-dd HH:mm:ss')) UTC ($($armedLocal.ToString('yyyy-MM-dd HH:mm:ss')) local); expires $($expiryUtc.ToString('yyyy-MM-dd HH:mm:ss')) UTC ($($expiryLocal.ToString('yyyy-MM-dd HH:mm:ss')) local)"
Write-Host "`n  *** FAILSAFE ARMED. It expires at $($expiryLocal.ToString('HH:mm:ss')) local ($($expiryUtc.ToString('HH:mm:ss')) UTC)." -ForegroundColor Yellow
Write-Host "  *** If it fires mid-window the gate closes and E1 STOPS. Do not race it." -ForegroundColor Yellow
Step 'failsafe armed'

# ============================================================================
# ADMIN token (in memory only, never printed)
# ============================================================================
Head 'ADMIN access token'
Note '   Paste the ADMIN access token. It is not echoed, not logged, not stored.'
$sec = Read-Host 'ADMIN access token (not echoed)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try { $script:AT = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
if ([string]::IsNullOrWhiteSpace($script:AT) -or $script:AT.Length -lt 200) { Die 'that does not look like an access token' }
$script:H = @{ Authorization = "Bearer $($script:AT)" }
Note "   token held in memory only; length $($script:AT.Length)"
Step 'token in memory'

# ============================================================================
# THE WINDOW -- everything below restores in finally{}
# ============================================================================
  # --- PHASE 7: enable the gate with the reviewed payload -------------------
  $script:FlagAttempted = $true  # set BEFORE the call: a lost response may still have enabled it
  # ONE dev.env change, ONE episode-api restart, BOTH flags (requirement 4).
  $r = Ssm 'enable VOICE_STUDIO and EPISODE_EDIT (one change, one restart)' $ENABLE_CMD
  if ($r.Code -ne 0)                                        { Die "the enable payload returned $($r.Code)" }
  if ($r.Out -notmatch 'STAGEA-RESULT=OPEN-AWAITING-TOKEN-TESTS') { Die 'the enable payload did not report the gates open' }
  if ($r.Out -notmatch 'worker log says disabled: [1-9]')   { Die 'the generation worker is not reported disabled' }
  Rec 'enable payload applied: one dev.env change, one episode-api restart'
  Step 'enable payload applied'

  # --- both gates confirmed INDEPENDENTLY, on their own routes ------------
  # Requirement 7, after enablement. One payload wrote both lines, but a
  # half-applied write or a restart that picked up one line would leave one
  # gate open and the other closed, and the payload's own marker cannot tell
  # us which. Each route is asked separately and EnableVerdict decides.
  $g   = TryApi 'get' "/voice-studio/$EPISODE_ID/playable"
  $gEe = TryApi 'get' "/episodes/$EPISODE_ID/edit"
  $script:FlagVsOn = ($g.Status   -eq 200)
  $script:FlagEeOn = ($gEe.Status -eq 200)
  $ev = EnableVerdict 'yes' $g.Status $gEe.Status
  Note "   voice-studio/:ep/playable : HTTP $($g.Status) code=$($g.Code)"
  Note "   episodes/:ep/edit         : HTTP $($gEe.Status) code=$($gEe.Code)"
  Note "   verdict                   : $($ev.State) -- $($ev.Why)"
  Rec "enablement: VOICE_STUDIO open=$($script:FlagVsOn); EPISODE_EDIT open=$($script:FlagEeOn); $($ev.State): $($ev.Why)"
  # FlagOn means BOTH, so every v9 assertion that reads it keeps its meaning.
  $script:FlagOn = [bool]$ev.Ok
  if (-not $ev.Ok) { Die "the two gates are not both confirmed open -- $($ev.Why)" }
  Rec 'P10 positive control: both routes 200 as ADMIN'
  Step 'both gates open to an authenticated ADMIN'

  # --- A1: the take is present and signed ---------------------------------
  Head 'A1  GET /voice-studio/:ep/playable'
  # v9 (condition 1): v8 read $g.Body.takes. Every success is { success, data },
  # so that was always $null, Arr($null) is @(), and A1 reported 0 takes for a
  # response that carried the take. This is the whole E1 A1 failure.
  $pl = Unwrap $g.Body 'GET /playable'
  $takes = @(PlayableTakes $pl)
  $held  = @(PlayableHeld $pl)
  # v9 (condition 4): diagnostics BEFORE the assertion. The first window
  # printed only "got 0"; the response keys and the service's own held reasons
  # were never shown, so the script's own misread looked like a fixture fault.
  Note "   envelope keys        : $(Keys $g.Body)"
  Note "   data keys            : $(Keys $pl)"
  Note "   script_revision      : $([string]$pl.script_revision)"
  Note "   playable takes       : $($takes.Count)"
  Note "   held (not playable)  : $($held.Count)"
  foreach ($l in (HeldLines $pl)) { Note "     held: $l" }
  Rec "A1 diagnostics: data keys=$(Keys $pl); takes=$($takes.Count); held=$($held.Count)"
  foreach ($l in (HeldLines $pl)) { Rec "A1 held: $l" }
  if ($takes.Count -ne 1) { Die "A1: expected exactly 1 playable take, got $($takes.Count) (held=$($held.Count); any held state and reason is printed above)" }
  $t = $takes[0]
  Note "   take keys            : $(Keys $t)"
  [void](NeedUuid $t.approval_id 'approval_id')
  if ([string]$t.approval_id -ne $APPROVAL_ID) { Die "A1: playable approval is $($t.approval_id), expected $APPROVAL_ID" }
  # v9 (condition 2): /playable names the source asset `source_id` (the query
  # aliases s.id AS source_id). v8 read `source_asset_id`, which is what /edit
  # calls it -- a second, independent bug that would have failed A1 again even
  # with the envelope fixed. The endpoints are not uniform; each is read to its
  # own verified shape.
  if (-not (HasKey $t 'source_id')) { Die "A1: the take carries no 'source_id' (keys: $(Keys $t))" }
  if ([string]$t.source_id -ne $SOURCE_ID)  { Die "A1: source_id is $($t.source_id), expected $SOURCE_ID" }
  if ([string]$t.sha256 -ne $SOURCE_SHA256) { Die 'A1: take sha256 does not match the window 5 record' }
  if ([string]::IsNullOrWhiteSpace([string]$t.audio_url)) { Die 'A1: the take carries no audio_url' }
  if ([string]$t.audio_url -notmatch 'X-Amz-Expires=900')  { Die 'A1: audio_url does not carry the documented 900s lifetime' }
  Note "   approval_id   : $($t.approval_id)"
  Note "   source/sha256 : $($t.source_id) / $($t.sha256)"
  Note "   beat/line     : $($t.beat_number) / $($t.line_index)"
  Note "   audio_url     : (signed, X-Amz-Expires=900, present, NOT printed)"
  Rec "A1 PASS approval=$($t.approval_id) source_id=$($t.source_id) sha256 matches, signed 900s, held=$($held.Count)"
  Step 'A1 the approved take is present and signed'

  # --- A2: initial revision and timeline inventory -------------------------
  Head 'A2  GET /episodes/:ep/edit  (initial revision + inventory)'
  # v9 (conditions 1,2): unwrap, and read edit_revision where it actually is.
  # loadEditIn returns it as a SIBLING of `edit`, not a field inside it. v8
  # tried $ed.edit.edit_revision and fell back to $ed.edit_revision, but both
  # read the un-unwrapped body, so both were empty and NeedInt would have
  # stopped the window at A2 even had A1 passed.
  $ed = Unwrap (Api 'get' "/episodes/$EPISODE_ID/edit") 'GET /edit'
  Note "   data keys             : $(Keys $ed)"
  $script:RevBefore = EditRevisionOf $ed
  [void](NeedInt $script:RevBefore 'initial edit_revision')
  $items = @(EditItems $ed)
  $dialogueNow = @($items | Where-Object { $_.kind -eq 'dialogue_placement' })
  # data.edit.voiceTakes is an OBJECT KEYED BY APPROVAL ID, not an array.
  $vtPairs = @(VoiceTakePairs $ed)
  Note "   initial edit_revision : $($script:RevBefore)"
  Note "   timeline items        : $($items.Count)"
  Note "   dialogue placements   : $($dialogueNow.Count)"
  Note "   voiceTakes entries    : $($vtPairs.Count)"
  foreach ($l in (VoiceTakeLines $ed)) { Note "     voiceTake: $l" }
  foreach ($i in $items) { Note "     item $($i.id) kind=$($i.kind)" }
  if ($dialogueNow.Count -ne 0) { Die "A2: $($dialogueNow.Count) dialogue placement(s) already present" }
  # The Editor builds its Dialogue tile from this structure, so the operator
  # step depends on it, not on /playable. Assert it on its own terms -- and
  # note this endpoint calls the source asset `source_asset_id`.
  $vt = VoiceTakeById $ed $APPROVAL_ID
  if ($null -eq $vt) { Die "A2: the approved take is absent from data.edit.voiceTakes ($($vtPairs.Count) entries)" }
  Note "   voiceTake keys        : $(Keys $vt)"
  if (-not [bool]$vt.playable) { Die "A2: /edit reports the approved take as not playable: state=$([string]$vt.state) reason=$([string]$vt.reason)" }
  if (-not (HasKey $vt 'source_asset_id')) { Die "A2: the voiceTake carries no 'source_asset_id' (keys: $(Keys $vt))" }
  if ([string]$vt.source_asset_id -ne $SOURCE_ID)  { Die "A2: voiceTakes source_asset_id is $([string]$vt.source_asset_id), expected $SOURCE_ID" }
  if ([string]$vt.sha256 -ne $SOURCE_SHA256)       { Die 'A2: voiceTakes sha256 does not match the window 5 record' }
  Rec "A2 initial edit_revision=$($script:RevBefore); timeline items=$($items.Count); dialogue placements=0; voiceTakes=$($vtPairs.Count)"
  Rec "A2 the approved take in /edit: playable=$([string]$vt.playable) state=$([string]$vt.state); source_asset_id and sha256 match the window 5 record"
  Step 'A2 initial state recorded'

  # --- A3: findings before placement ---------------------------------------
  Head 'A3  GET /episodes/:ep/edit/findings  (before placement)'
  # v9 (condition 1): unwrap. v8 read $fi.findings off the envelope, so $fList
  # was empty and A3's "the expected dialogue_unplaced finding is absent" would
  # have fired on a correct response.
  $fi = Unwrap (Api 'get' "/episodes/$EPISODE_ID/edit/findings") 'GET /edit/findings'
  Note "   data keys       : $(Keys $fi)"
  Note "   ready           : $([string]$fi.ready)"
  Note "   script_revision : $([string]$fi.script_revision)   script_seq: $([string]$fi.script_seq)"
  Note "   counts          : blocking=$([string]$fi.counts.blocking) warning=$([string]$fi.counts.warning)"
  $fList = @(FindingsOf $fi)
  $codes = @(FindingCodes $fi)
  Rec "A3 findings envelope: ready=$([string]$fi.ready) blocking=$([string]$fi.counts.blocking) warning=$([string]$fi.counts.warning) findings=$($fList.Count)"
  foreach ($f in $fList) { Note "   finding: $($f.code) severity=$($f.severity) beat=$($f.beat) line_index=$($f.line_index)" }
  $unplaced = @($fList | Where-Object { $_.code -eq 'dialogue_unplaced' -and [int]$_.beat -eq $BEAT -and [int]$_.line_index -eq $LINE_INDEX })
  if ($unplaced.Count -lt 1)            { Die 'A3: the expected dialogue_unplaced finding is absent' }
  if ($codes -contains 'dialogue_take_not_current') { Die 'A3: unexpected dialogue_take_not_current finding' }
  Rec "A3 PASS dialogue_unplaced present for beat $BEAT line $LINE_INDEX; no dialogue_take_not_current"
  Rec  "A3 all findings before placement: $([string]::Join(', ', $codes))"
  Note '   (other findings on this synthetic episode are expected and are NOT asserted on)'
  Step 'A3 expected findings confirmed'

  # ======================================================================
  # OPERATOR STEP -- the single POST /dialogue, by hand, in the Editor
  # ======================================================================
  Write-Host ''
  Write-Host '================= OPERATOR STEP ==================' -ForegroundColor Green
  Write-Host "  1. Open:  $SiteBase/episodes/$EPISODE_ID/editor" -ForegroundColor Green
  Write-Host '     (sign in as ADMIN in that browser if prompted)'
  Write-Host '  2. In the left panel find the Dialogue tile:'
  Write-Host "        `"Beat $BEAT . line $($LINE_INDEX + 1)`"  -  meta `"Approved take`""
  Write-Host '  3. Place it ONCE on the DIALOGUE lane: drag it there, or select'
  Write-Host '     the beat and use the + button on that tile. This is the'
  Write-Host '     single authorized POST /dialogue.'
  Write-Host '  4. Confirm it appears in the Dialogue lane (not Scene, not PIP).'
  Write-Host '  5. Play the timeline across the placement and LISTEN.'
  Write-Host "        expected speech: `"$EXPECT_WORDS`""
  Write-Host ''
  Write-Host '  DO NOT press "Save Draft" - that is POST /versions and is NOT' -ForegroundColor Yellow
  Write-Host '  authorized. Do not place anything else, move or delete anything.' -ForegroundColor Yellow
  Write-Host "  Failsafe expires at $($expiry.ToString('HH:mm:ss')) local. Stop by" -ForegroundColor Yellow
  Write-Host "  $($expiry.AddMinutes(-10).ToString('HH:mm:ss')) rather than race it." -ForegroundColor Yellow
  Write-Host '==================================================' -ForegroundColor Green
  Write-Host ''
  $placed = Read-Host 'Was the line placed in the Dialogue lane? (y/n)'
  if ($placed -ne 'y') { Die "operator answered '$placed' to the placement step; nothing further is attempted" }
  $lane = Read-Host 'Did it land in the DIALOGUE lane specifically? (y/n)'
  if ($lane -ne 'y')   { Die "operator answered '$lane' to the dialogue-lane question" }
  $heard = Read-Host "Was `"$EXPECT_WORDS`" audible at the placement? (y/n)"
  if ($heard -ne 'y')  { Die "operator answered '$heard' to the audible-playback question" }
  Rec 'operator: placed in the Dialogue lane = y; audible at the placement = y'
  Step 'operator confirmed placement and audible playback'

  # --- A5/A6: assert the one write and its effects --------------------------
  Head 'A6  GET /episodes/:ep/edit  (after placement)'
  # v9 (conditions 1,2): same unwrap and same edit_revision location as A2.
  $ed2 = Unwrap (Api 'get' "/episodes/$EPISODE_ID/edit") 'GET /edit (after placement)'
  $script:RevAfter = EditRevisionOf $ed2
  [void](NeedInt $script:RevAfter 'final edit_revision')
  $items2 = @(EditItems $ed2)
  $dia = @($items2 | Where-Object { $_.kind -eq 'dialogue_placement' })
  $swEarly = SingleWriteVerdict $dia.Count $script:RevBefore $script:RevAfter
  if ($dia.Count -ne 1) { Die "A6: $($swEarly.Why)" }
  $script:ItemId = [string]$dia[0].id
  [void](NeedUuid $script:ItemId 'placement item_id')
  if ([string]$dia[0].voice_approval_id -ne $APPROVAL_ID)      { Die 'A6: the placement names another approval' }
  if ([string]$dia[0].voice_association_id -ne $ASSOCIATION_ID){ Die 'A6: the placement names another association' }
  if ([int]$dia[0].line_beat -ne $BEAT -or [int]$dia[0].line_index -ne $LINE_INDEX) { Die 'A6: the placement is on another line' }
  $delta = ([int]$script:RevAfter) - ([int]$script:RevBefore)
  Note "   item_id              : $($script:ItemId)"
  Note "   anchor               : $($dia[0].anchor_kind) beat=$($dia[0].anchor_beat) offset_ms=$($dia[0].offset_ms)"
  Note "   edit_revision before : $($script:RevBefore)"
  Note "   edit_revision after  : $($script:RevAfter)   delta=$delta"
  Note "   timeline items       : $($items2.Count) (was $($items.Count))"
  # Requirement 8, as a verdict from the offline-tested function rather than
  # an inline comparison: exactly one placement and exactly one revision.
  $sw = SingleWriteVerdict $dia.Count $script:RevBefore $script:RevAfter
  Note "   single-write verdict : $($sw.State) -- $($sw.Why)"
  if (-not $sw.Ok) { Die "A6: $($sw.Why)" }
  Rec "A6 PASS item_id=$($script:ItemId) revision $($script:RevBefore) -> $($script:RevAfter) delta=1 ($($sw.State))"
  Step 'A6 exactly one write, revision +1'

  # --- A5: findings after placement ----------------------------------------
  Head 'A5  GET /episodes/:ep/edit/findings  (after placement)'
  $fi2 = Unwrap (Api 'get' "/episodes/$EPISODE_ID/edit/findings") 'GET /edit/findings (after placement)'
  $fList2 = @(FindingsOf $fi2)
  $codes2 = @(FindingCodes $fi2)
  Rec "A5 findings envelope: ready=$([string]$fi2.ready) blocking=$([string]$fi2.counts.blocking) warning=$([string]$fi2.counts.warning) findings=$($fList2.Count)"
  foreach ($f in $fList2) { Note "   finding: $($f.code) severity=$($f.severity) beat=$($f.beat) line_index=$($f.line_index)" }
  $still = @($fList2 | Where-Object { $_.code -eq 'dialogue_unplaced' -and [int]$_.beat -eq $BEAT -and [int]$_.line_index -eq $LINE_INDEX })
  if ($still.Count -ne 0) { Die 'A5: dialogue_unplaced is still present after placement' }
  if ($codes2 -contains 'dialogue_take_not_current') { Die 'A5: dialogue_take_not_current appeared after placement' }
  Rec "A5 PASS dialogue_unplaced cleared; no dialogue_take_not_current"
  Rec "A5 all findings after placement: $([string]::Join(', ', $codes2))"
  Step 'A5 the expected finding cleared'

  # --- A7: nothing consumed the approval ------------------------------------
  Head 'A7  GET /voice-studio/:ep/playable  (after placement)'
  $g2 = TryApi 'get' "/voice-studio/$EPISODE_ID/playable"
  if ($g2.Status -ne 200) { Die "A7: /playable returned $($g2.Status) code=$($g2.Code)" }
  $pl2 = Unwrap $g2.Body 'GET /playable (after placement)'
  $takes2 = @(PlayableTakes $pl2)
  $held2  = @(PlayableHeld $pl2)
  Note "   playable takes: $($takes2.Count)   held: $($held2.Count)"
  foreach ($l in (HeldLines $pl2)) { Note "     held: $l" }
  foreach ($l in (HeldLines $pl2)) { Rec "A7 held: $l" }
  if ($takes2.Count -ne 1) { Die "A7: expected the approval still playable, got $($takes2.Count) (held=$($held2.Count); states printed above)" }
  Rec 'A7 PASS the approval is still current and playable after placement'
  Step 'A7 approval unchanged'

  Write-Host "`n  E1 OBSERVATIONS COMPLETE." -ForegroundColor Green
}
finally {
  # ==========================================================================
  # RESTORATION -- runs on EVERY exit: pass, stop condition, abort, throw
  # ==========================================================================
  Write-Host ''
  Write-Host '################ RESTORATION (unconditional) ################' -ForegroundColor Magenta
  $disabled = $false; $healthy = $false

  # Driven by FlagAttempted, not FlagOn: if the enable command was sent and
  # its response was lost, the gate may be open while FlagOn is false. The
  # two-step chain already covers the uncertain case -- restore2.sh asserts a
  # pre-state and fails closed if it does not hold, and stageA-restore.sh is
  # unconditional and idempotent, confirming DISABLED whether or not the gate
  # was ever actually on.
  if ($script:FlagAttempted) {
    if (-not $script:FlagOn) {
      Write-Host '   the enable command was SENT but both gates were not confirmed open.' -ForegroundColor Yellow
      Write-Host "   confirmed: VOICE_STUDIO=$($script:FlagVsOn) EPISODE_EDIT=$($script:FlagEeOn)" -ForegroundColor Yellow
      Write-Host '   EITHER may be open, including one this run never confirmed.' -ForegroundColor Yellow
      Write-Host '   rolling BOTH back anyway -- a lost response is not proof of no effect.' -ForegroundColor Yellow
    }
    $r1 = SsmSafe 'restore2.sh (fail-closed, pre-state asserted)' $RESTORE_CMD
    if ($r1.Code -eq 0 -and $r1.Out -match 'RESTORE-RESULT=DISABLED-CONFIRMED') { $disabled = $true }
    if (-not $disabled) {
      Write-Host '   restore2.sh did not confirm; falling back to the unconditional rollback' -ForegroundColor Yellow
      $r2 = SsmSafe 'stageA-restore.sh (unconditional fallback)' $UNCOND_CMD
      if ($r2.Code -eq 0 -and $r2.Out -match 'RESTORE-RESULT=DISABLED-CONFIRMED') { $disabled = $true }
    }
  }
  else {
    Write-Host '   the enable command was never sent in this run: nothing to roll back.' -ForegroundColor DarkGray
    Write-Host '   the gate state is still VERIFIED below rather than assumed.' -ForegroundColor DarkGray
  }

  # Independent verification, whether or not a payload ran.
  $VERIFY = @'
set -u
U=ubuntu
PROBE=00000000-0000-4000-8000-000000000000
as() { sudo -u "$U" -H bash -lc "$1"; }
code() { curl -s -m 15 -o /tmp/e1v.body -w '%{http_code}' "$1"; }
errcode() { python3 -c 'import json
try: print(json.load(open("/tmp/e1v.body")).get("code") or "-")
except Exception: print("-")'; }
E=/home/ubuntu/.config/episode-dev/dev.env
AE=/home/ubuntu/.config/episode-dev/app.env
echo "   dev.env VOICE_STUDIO lines: $(grep -c '^VOICE_STUDIO=' "$E")"
echo "   dev.env EPISODE_EDIT lines: $(grep -c '^EPISODE_EDIT=' "$E")"
echo "   dev.env VOICE_FROM_FOOTAGE lines: $(grep -c '^VOICE_FROM_FOOTAGE=' "$E")"
echo "   dev.env GENERATION_WORKER_ENABLED lines: $(grep -c '^GENERATION_WORKER_ENABLED=' "$E")"
echo "AFTER-DEV-VS|$(grep -c '^VOICE_STUDIO=' "$E")"
echo "AFTER-DEV-EE|$(grep -c '^EPISODE_EDIT=' "$E")"
echo "AFTER-APP-VS|$(grep -c '^VOICE_STUDIO=' "$AE")"
echo "AFTER-APP-EE|$(grep -c '^EPISODE_EDIT=' "$AE")"
echo "DEVENV-STAT|$(stat -c '%U:%G|%a' "$E")"
echo "DEVENV-LINES|$(wc -l < "$E")"
echo "DEVENV-FP|$(grep -v '^VOICE_STUDIO=' "$E" | grep -v '^EPISODE_EDIT=' | sha256sum | cut -d' ' -f1)"
# Requirements 2 and 3 after the window: the retained artefacts are still here.
echo "AFTER-BACKUP-RETAINED|$(test -e /home/ubuntu/.config/episode-dev/__RETAINED_BACKUP__ && echo yes || echo no)"
echo "AFTER-FAILSAFE-RETAINED|$(test -e __RETAINED_FAILSAFE__ && echo yes || echo no)"
echo "   /health: $(code http://127.0.0.1:3002/health) $(python3 -c 'import json;d=json.load(open("/tmp/e1v.body"));print(d.get("status"),d.get("database"))' 2>/dev/null)"
as 'pm2 jlist' | python3 -c 'import json,sys
for a in json.load(sys.stdin): print("PM2INV|%s|%s|%s" % (a["name"], a["pm2_env"]["status"], a["pm2_env"]["restart_time"]))'
VW=$(as 'pm2 jlist' | python3 -c 'import json,sys
print(sum(1 for a in json.load(sys.stdin) if a["name"]=="episode-voice-worker" and a["pm2_env"]["status"]=="online"))')
echo "VOICEWORKER-ONLINE|$VW"
WD=$(as "pm2 logs episode-worker --nostream --lines 200 --raw 2>/dev/null" | grep -c 'Generation worker is disabled')
echo "WORKER-SAYS-DISABLED|$WD"
GS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); GC=$(errcode)
echo "   /studio no token: $GS $GC"
echo "AFTER-VS|$GS|$GC"
ES=$(code "http://127.0.0.1:3002/api/v1/episodes/$PROBE/edit"); EC=$(errcode)
echo "   /edit no token:   $ES $EC"
echo "AFTER-EE|$ES|$EC"
if test "$GS" = 404 -a "$GC" = VOICE_STUDIO_OFF; then echo VERIFY-GATE=DISABLED-CONFIRMED; else echo VERIFY-GATE=NOT-CONFIRMED-INVESTIGATE; fi
if test "$ES" = 404 -a "$EC" = EPISODE_EDIT_OFF; then echo VERIFY-GATE-EE=DISABLED-CONFIRMED; else echo VERIFY-GATE-EE=NOT-CONFIRMED-INVESTIGATE; fi
echo "   failsafe timer still armed: $(systemctl list-timers --no-pager | grep -c d5b-e1-failsafe)"
echo "   probe units still armed:    $(systemctl list-timers --no-pager | grep -c d5b-e1-probe)"
rm -f /tmp/e1v.body
echo VERIFY-DONE
'@
  $VERIFY = $VERIFY.Replace('__RETAINED_BACKUP__', $RETAINED_BACKUP).Replace('__RETAINED_FAILSAFE__', $RETAINED_FAILSAFE)
  if ($VERIFY -match '__RETAINED_BACKUP__|__RETAINED_FAILSAFE__') { Write-Host '   the verification payload did not expand its artefact names' -ForegroundColor Red }
  $v = SsmSafe 'verify: BOTH gates disabled, inventory preserved, flags off, API healthy' $VERIFY

  # The verification script's own completion marker. v6 emitted it and never
  # read it. A run that died partway already fails each assertion below, so
  # this does not change the verdict -- but it distinguishes "verified, and
  # something is wrong" from "the verification did not finish", which are
  # different operational conditions.
  $verifyRan = ($v.Out -match 'VERIFY-DONE')
  if (-not $verifyRan) {
    Write-Host '   *** the verification script did not run to completion.' -ForegroundColor Red
    Write-Host '   *** every assertion below is therefore UNCONFIRMED, not false.' -ForegroundColor Red
  }

  # --- A1 the gate, unauthenticated: 404 AND the code -----------------------
  $gateUnauth = ($verifyRan -and ($v.Out -match 'VERIFY-GATE=DISABLED-CONFIRMED'))

  # --- A2 the gate, authenticated ADMIN, on the route E1 used: 404 AND code -
  # Required whenever the gate was actually enabled. When it never was, there
  # is no token and no enablement to undo, so it is not applicable.
  # Requirement 7, after restoration: BOTH routes as an authenticated ADMIN,
  # each judged on its own status AND its own code.
  $gateAdminTxt = 'NOT APPLICABLE (the enable command was never sent)'
  $gateAdminOk  = (-not $script:FlagAttempted)
  $adminVs = $null; $adminVsCode = $null; $adminEe = $null; $adminEeCode = $null
  if ($script:H) {
    $g3  = TryApi 'get' "/voice-studio/$EPISODE_ID/playable"
    $g3e = TryApi 'get' "/episodes/$EPISODE_ID/edit"
    $adminVs = $g3.Status;  $adminVsCode = $g3.Code
    $adminEe = $g3e.Status; $adminEeCode = $g3e.Code
    $av = RouteVerdict 'after-restore' $adminVs $adminVsCode $adminEe $adminEeCode
    $gateAdminTxt = "VS HTTP $($g3.Status) code=$($g3.Code); EE HTTP $($g3e.Status) code=$($g3e.Code) -- $($av.State)"
    $gateAdminOk  = [bool]$av.Ok
  }
  elseif ($script:FlagAttempted) { $gateAdminTxt = 'NOT CHECKED but the enable command WAS sent -- treat as unverified'; $gateAdminOk = $false }

  # --- A3 the two flags are off, and dev.env is otherwise byte-identical ----
  $flagsOff = (($v.Out -match 'dev\.env VOICE_STUDIO lines: 0') -and
               ($v.Out -match 'dev\.env EPISODE_EDIT lines: 0') -and
               ($v.Out -match 'VOICE_FROM_FOOTAGE lines: 0') -and
               ($v.Out -match 'GENERATION_WORKER_ENABLED lines: 0'))
  # The whole restoration, as one verdict over the measured values.
  $rv = RestoreVerdict ($(if ($script:FlagAttempted) { 'yes' } else { 'no' })) `
          (Grab1 $v.Out 'AFTER-VS\|(\d+)\|') (Grab1 $v.Out 'AFTER-VS\|\d+\|([A-Z_-]+)') `
          (Grab1 $v.Out 'AFTER-EE\|(\d+)\|') (Grab1 $v.Out 'AFTER-EE\|\d+\|([A-Z_-]+)') `
          (Grab1 $v.Out 'AFTER-DEV-VS\|(\d+)') (Grab1 $v.Out 'AFTER-DEV-EE\|(\d+)') `
          (Grab1 $v.Out 'DEVENV-FP\|([0-9a-f]{64})') $script:DevEnvFp `
          (Grab1 $v.Out 'DEVENV-STAT\|([^|\s]+\|[0-7]{3,4})') $script:DevEnvStat `
          (Grab1 $v.Out 'DEVENV-LINES\|(\d+)') $script:DevEnvLines
  $retainedKept = ((Grab1 $v.Out 'AFTER-BACKUP-RETAINED\|(\w+)') -eq 'yes') -and
                  ((Grab1 $v.Out 'AFTER-FAILSAFE-RETAINED\|(\w+)') -eq 'yes')
  $statAfter  = Grab1 $v.Out 'DEVENV-STAT\|([^|\s]+\|[0-7]{3,4})'
  $linesAfter = Grab1 $v.Out 'DEVENV-LINES\|(\d+)'
  $fpAfter    = Grab1 $v.Out 'DEVENV-FP\|([0-9a-f]{64})'
  $devEnvIntact = (($statAfter -eq $script:DevEnvStat) -and ($linesAfter -eq $script:DevEnvLines) -and ($fpAfter -eq $script:DevEnvFp))

  # --- A4 episode-api healthy ----------------------------------------------
  $healthy = ($v.Out -match '/health: 200')

  # --- A5 the process inventory is PRESERVED, not emptied -------------------
  # episode-worker is the general-purpose worker: window 5 found it online and
  # it must still be online, with its restart count UNCHANGED, because nothing
  # here may stop, start or restart it. Only episode-api may have restarted,
  # and at most twice (stageA.sh once, the restore once).
  $pmAfter = ParsePm2 $v.Out
  $invNotes = New-Object System.Collections.ArrayList
  $invPreserved = $true
  if ($pmAfter.Count -lt 1) { $invPreserved = $false; [void]$invNotes.Add('the inventory could not be read') }
  foreach ($k in ($script:PmBefore.Keys | Sort-Object)) {
    if (-not $pmAfter.ContainsKey($k)) { $invPreserved = $false; [void]$invNotes.Add("$k DISAPPEARED"); continue }
    $b = $script:PmBefore[$k]; $a = $pmAfter[$k]
    if ($a.Status -ne $b.Status) { $invPreserved = $false; [void]$invNotes.Add("$k status $($b.Status) -> $($a.Status)") }
    if ($k -eq 'episode-api') {
      $d = $a.Restarts - $b.Restarts
      if ($d -lt 0 -or $d -gt 2) { $invPreserved = $false; [void]$invNotes.Add("episode-api restarts moved by $d (expected 0..2)") }
      else { [void]$invNotes.Add("episode-api restarts +$d (expected, from stageA and the restore)") }
    }
    elseif ($a.Restarts -ne $b.Restarts) {
      $invPreserved = $false
      [void]$invNotes.Add("$k restarts $($b.Restarts) -> $($a.Restarts): this window must not restart it")
    }
  }
  foreach ($k in ($pmAfter.Keys | Sort-Object)) {
    if (-not $script:PmBefore.ContainsKey($k)) { $invPreserved = $false; [void]$invNotes.Add("$k APPEARED: this window starts no process") }
  }

  # --- A6 the voice-generation worker is still absent or offline ------------
  $vwAfter = Grab1 $v.Out 'VOICEWORKER-ONLINE\|(\d+)'
  $voiceWorkerOff = ($null -ne $vwAfter -and [int]$vwAfter -eq 0)
  $wdAfter = Grab1 $v.Out 'WORKER-SAYS-DISABLED\|(\d+)'
  $genDisabled = ($null -ne $wdAfter -and [int]$wdAfter -ge 1)

  # Both unauthenticated routes must confirm, not just Voice Studio's.
  $gateUnauthEe = ($verifyRan -and ($v.Out -match 'VERIFY-GATE-EE=DISABLED-CONFIRMED'))
  $disabled = ($gateUnauth -and $gateUnauthEe -and $gateAdminOk)

  Write-Host ''
  Write-Host '   --- restoration assertions ---'
  Write-Host "   restoration verdict                                   : $($rv.State) -- $($rv.Why)"
  Write-Host "   retained E1 backup and failsafe still present          : $retainedKept"
  Write-Host "   gate disabled, unauth /studio = 404 + VOICE_STUDIO_OFF : $gateUnauth"
  Write-Host "   Episode Editor gate disabled, unauth /edit             : $gateUnauthEe"
  Write-Host "   both gates disabled as ADMIN                           : $gateAdminTxt  -> $gateAdminOk"
  Write-Host "   VOICE_STUDIO / VOICE_FROM_FOOTAGE / GENERATION_WORKER off: $flagsOff"
  Write-Host "   dev.env unchanged apart from the flag line             : $devEnvIntact"
  Write-Host "     owner/mode  $($script:DevEnvStat) -> $statAfter"
  Write-Host "     line count  $($script:DevEnvLines) -> $linesAfter"
  Write-Host "     fingerprint $($script:DevEnvFp)"
  Write-Host "              -> $fpAfter"
  Write-Host "   episode-api healthy                                   : $healthy"
  Write-Host "   process inventory preserved                           : $invPreserved"
  foreach ($n in $invNotes) { Write-Host "     $n" }
  Write-Host "   episode-voice-worker absent or offline                 : $voiceWorkerOff"
  Write-Host "   episode-worker still reports generation disabled       : $genDisabled"
  # Same shape as CLEAR-DONE on a smaller scale: v6 printed this line only
  # when the measurement said 0 and printed NOTHING otherwise, so a probe
  # left armed showed up as silence. Report the measured value either way.
  $probeLeft = Grab1 $v.Out 'probe units still armed:\s*(\d+)'
  if ($null -eq $probeLeft) { Write-Host '   probe units collected, failsafe unaffected             : NOT MEASURED' -ForegroundColor Yellow }
  elseif ([int]$probeLeft -eq 0) { Write-Host '   probe units collected, failsafe unaffected             : True' }
  else { Write-Host "   probe units collected, failsafe unaffected             : False -- $probeLeft still armed" -ForegroundColor Red }

  # --- clear the timer ONLY if every assertion above is confirmed ----------
  # Driven by TimerAttempted for the same reason: an arm command whose
  # response was lost leaves a timer on the box that v5 would never have
  # mentioned, and would have reported no residual timer while one was live.
  if ($script:TimerAttempted) {
    if (-not $script:TimerArmed) {
      Write-Host '   the arm command was SENT but not confirmed: a timer may be live.' -ForegroundColor Yellow
    }
    if ($disabled -and $flagsOff -and $devEnvIntact -and $healthy -and $invPreserved -and $voiceWorkerOff -and $genDisabled -and $rv.Ok -and $retainedKept) {
      # v6 piped systemctl into head, so `|| true` applied to HEAD, not to
      # systemctl: the stop's own exit status was never observable. It then
      # printed CLEAR-DONE unconditionally, and the caller read that marker
      # as proof the failsafe was cleared. It proved only that the script
      # reached its last line. The stop is now run unpiped so $? is its own,
      # and CLEAR-DONE is emitted only after the exact unit is measured to be
      # inactive, unlisted and holding no future activation. Only
      # d5b-e1-failsafe.timer and .service are named; nothing else is touched.
      $CLEAR = @'
set -u
U=__UNIT__
SOUT=$(systemctl stop "$U.timer" 2>&1); SRC=$?
echo "CLEAR-STOP-RC|$SRC"
printf '%s\n' "$SOUT" | head -2 | sed 's/^/   stop: /'
# Each query's own exit status is captured and evaluated. v7 ran these with
# `|| true`, so a query that FAILED produced an empty string with status 0,
# and an empty string was then read as "nothing pending". A failed query and
# a verified absence of pending activation are different facts. grep -c also
# hid a failed list-timers: no input prints 0, which read as "not armed", so
# systemctl's status is captured before grep sees the output.
LS=$(systemctl show "$U.timer" -p LoadState --value 2>/dev/null); LSRC=$?
TA=$(systemctl is-active "$U.timer" 2>/dev/null); TARC=$?
SA=$(systemctl is-active "$U.service" 2>/dev/null); SARC=$?
NM=$(systemctl show "$U.timer" -p NextElapseUSecMonotonic --value 2>/dev/null); NMRC=$?
NR=$(systemctl show "$U.timer" -p NextElapseUSecRealtime --value 2>/dev/null); NRRC=$?
TL=$(systemctl list-timers --no-pager 2>/dev/null); TLRC=$?
AC=$(printf '%s\n' "$TL" | grep -c "$U" || true)
echo "CLEAR-LOADSTATE|$LS|rc=$LSRC"
echo "CLEAR-TIMER-ACTIVE|$TA|rc=$TARC"
echo "CLEAR-SERVICE-ACTIVE|$SA|rc=$SARC"
echo "CLEAR-NEXT-MONO|$NM|rc=$NMRC"
echo "CLEAR-NEXT-REAL|$NR|rc=$NRRC"
echo "CLEAR-ARMED-COUNT|$AC|rc=$TLRC"
OK=1
# A stop that returns nonzero because the transient unit has already been
# collected is not a failure: --collect removes it once it has run, and
# then LoadState is not-found and there is nothing left to fire. Any other
# nonzero status is a failure.
# The already-collected transient unit stays permitted, but only on a
# SUCCESSFUL LoadState query that actually reported not-found.
if test "$LSRC" != 0; then OK=0; echo "CLEAR-WHY|the LoadState query failed (rc $LSRC): the unit state is unknown"; fi
case "$LS" in
  loaded|not-found|masked|error|bad-setting|stub) : ;;
  *) OK=0; echo "CLEAR-WHY|LoadState is unreadable ('$LS', rc $LSRC): ambiguous";;
esac
if test "$SRC" != 0; then
  if test "$LSRC" = 0 -a "$LS" = not-found; then :
  else OK=0; echo "CLEAR-WHY|stop returned $SRC and the unit was not verified absent (LoadState '$LS', rc $LSRC)"; fi
fi
# is-active returns nonzero when a unit is simply inactive, which is normal
# here, so it is judged on the state it NAMES. An empty or unrecognised
# answer means the query did not work and the state is unknown.
case "$TA" in
  active|activating|reloading|deactivating) OK=0; echo "CLEAR-WHY|the timer is $TA";;
  inactive|failed|unknown) : ;;
  *) OK=0; echo "CLEAR-WHY|the timer state is unreadable ('$TA', rc $TARC): ambiguous";;
esac
case "$SA" in
  active|activating|reloading|deactivating) OK=0; echo "CLEAR-WHY|the service is $SA";;
  inactive|failed|unknown) : ;;
  *) OK=0; echo "CLEAR-WHY|the service state is unreadable ('$SA', rc $SARC): ambiguous";;
esac
if test "$TLRC" != 0; then OK=0; echo "CLEAR-WHY|the armed-timer listing failed (rc $TLRC): cannot tell whether it is armed"; fi
if test "$AC" != 0; then OK=0; echo "CLEAR-WHY|the unit is still listed among armed timers ($AC)"; fi
if test "$NMRC" != 0; then OK=0; echo "CLEAR-WHY|the monotonic next-elapse query failed (rc $NMRC): ambiguous"; fi
case "$NM" in
  0|n/a|infinity) : ;;
  '') if test "$LS" != not-found; then OK=0; echo "CLEAR-WHY|the monotonic next-elapse is empty while the unit is loaded ('$LS'): ambiguous"; fi ;;
  *) OK=0; echo "CLEAR-WHY|a monotonic activation is still pending ($NM)";;
esac
if test "$NRRC" != 0; then OK=0; echo "CLEAR-WHY|the realtime next-elapse query failed (rc $NRRC): ambiguous"; fi
case "$NR" in
  0|n/a|infinity) : ;;
  '') if test "$LS" != not-found; then OK=0; echo "CLEAR-WHY|the realtime next-elapse is empty while the unit is loaded ('$LS'): ambiguous"; fi ;;
  *) OK=0; echo "CLEAR-WHY|a realtime activation is still pending ($NR)";;
esac
if test "$OK" = 1; then
  systemctl reset-failed "$U.timer" "$U.service" >/dev/null 2>&1 || true
  echo "   retained file: $(ls -l __PATH__ 2>&1 | head -1)"
  echo CLEAR-DONE
else
  echo CLEAR-NOT-CONFIRMED
fi
'@
      $CLEAR = $CLEAR.Replace('__UNIT__', $UNIT_FAILSAFE).Replace('__PATH__', $FAILSAFE_PATH)
      $c = SsmSafe 'clear the failsafe (every restoration assertion passed)' $CLEAR

      # The caller does not take CLEAR-DONE on trust either: it re-reads the
      # measured values the box reported and requires them to agree.
      $cStopRc = Grab1 $c.Out 'CLEAR-STOP-RC\|(-?\d+)'
      $cLoad   = Grab1 $c.Out 'CLEAR-LOADSTATE\|([^|\r\n]*)\|rc='
      $cTimer  = Grab1 $c.Out 'CLEAR-TIMER-ACTIVE\|([^|\r\n]*)\|rc='
      $cSvc    = Grab1 $c.Out 'CLEAR-SERVICE-ACTIVE\|([^|\r\n]*)\|rc='
      $cArmed  = Grab1 $c.Out 'CLEAR-ARMED-COUNT\|(\d+)\|rc='
      $cArmedRc = Grab1 $c.Out 'CLEAR-ARMED-COUNT\|\d+\|rc=(\d+)'
      $cLoadRc  = Grab1 $c.Out 'CLEAR-LOADSTATE\|[^|\r\n]*\|rc=(\d+)'
      # Only a state the query actually NAMED counts as not-live. An empty or
      # unrecognised answer is not evidence of an inactive unit.
      $deadStates = '^(inactive|failed|unknown)$'
      $cleared = (($c.Out -match 'CLEAR-DONE') -and
                  ($c.Out -notmatch 'CLEAR-NOT-CONFIRMED') -and
                  ($null -ne $cArmed) -and ([int]$cArmed -eq 0) -and
                  ($cArmedRc -eq '0') -and ($cLoadRc -eq '0') -and
                  ($null -ne $cTimer) -and ($cTimer -match $deadStates) -and
                  ($null -ne $cSvc)   -and ($cSvc   -match $deadStates) -and
                  (($cStopRc -eq '0') -or ($cLoad -eq 'not-found')))
      Write-Host "   clear: stop rc=$cStopRc loadstate=$cLoad (rc $cLoadRc) timer=$cTimer service=$cSvc armed=$cArmed (rc $cArmedRc)"
      foreach ($w in ([regex]::Matches([string]$c.Out, 'CLEAR-WHY\|([^\r\n]+)'))) {
        Write-Host "     $($w.Groups[1].Value)" -ForegroundColor Red
      }
      if ($cleared) { Write-Host '   failsafe cleared and verified inactive with no pending activation.' -ForegroundColor Green }
      else {
        Write-Host ''
        Write-Host '   *** THE FAILSAFE CLEAR IS NOT CONFIRMED.' -ForegroundColor Red
        Write-Host '   *** The timer may still be armed and may fire later.' -ForegroundColor Red
        Write-Host "   *** Check by hand:  systemctl list-timers --no-pager | grep $UNIT_FAILSAFE" -ForegroundColor Red
        Write-Host "   ***                 systemctl is-active $UNIT_FAILSAFE.timer" -ForegroundColor Red
        Write-Host '   *** Treat this as an UNRESOLVED OPERATIONAL CONDITION.' -ForegroundColor Red
        Write-Host '   *** (The gate itself was verified disabled above; this is the timer.)' -ForegroundColor Red
      }
    }
    else {
      Write-Host ''
      Write-Host '   *** THE FAILSAFE IS LEFT ARMED ON PURPOSE.' -ForegroundColor Red
      Write-Host '   *** One or more restoration assertions did not pass.' -ForegroundColor Red
      Write-Host '   *** Treat the disabled gate as UNVERIFIED and this as an' -ForegroundColor Red
      Write-Host '   *** UNRESOLVED INCIDENT until confirmed by hand.' -ForegroundColor Red
    }
  }

  # --- final record --------------------------------------------------------
  Write-Host ''
  Write-Host '################ E1 FINAL REPORT ################' -ForegroundColor Magenta
  Write-Host "   last step reached      : $($script:LastOk)"
  $fsLeft = Grab1 $v.Out 'failsafe timer still armed: (\d+)'
  if ($null -eq $fsLeft) { $fsLeft = '(not measured)' }
  Write-Host "   enable command sent    : $($script:FlagAttempted)"
  Write-Host "   BOTH gates CONFIRMED   : $($script:FlagOn)"
  Write-Host "   VOICE_STUDIO CONFIRMED : $($script:FlagVsOn)"
  Write-Host "   EPISODE_EDIT CONFIRMED : $($script:FlagEeOn)"
  Write-Host "   arm command sent       : $($script:TimerAttempted)"
  Write-Host "   timer arm CONFIRMED    : $($script:TimerArmed)"
  Write-Host "   failsafe timers seen at verification: $fsLeft"
  Write-Host "   initial edit_revision  : $($script:RevBefore)"
  Write-Host "   final edit_revision    : $($script:RevAfter)"
  Write-Host "   placement item_id      : $($script:ItemId)"
  Write-Host "   placement retained     : yes (authorized; for a future E2)"
  Write-Host "   soft-delete route      : DELETE $ApiBase/episodes/$EPISODE_ID/edit/dialogue/$($script:ItemId)"
  Write-Host "   this window's failsafe : $FAILSAFE_PATH (root:root 700, not deleted)"
  Write-Host "   retained E1 failsafe   : $RETAINED_FAILSAFE (untouched)"
  Write-Host "   retained E1 backup     : $RETAINED_BACKUP (untouched)"
  Write-Host "   this window's backup   : $BACKUP2_NAME"
  Write-Host "   fixture residue        : unchanged; no cleanup performed"
  Write-Host "   POST /versions         : NOT PERFORMED (unauthorized)"
  Write-Host "   E2                     : NOT PERFORMED (unauthorized)"
  Write-Host ''
  Write-Host '   observations:'
  foreach ($o in $script:Observed) { Write-Host "     - $o" }
  Write-Host ''
  Write-Host '   Paste this whole console output back for the record.' -ForegroundColor Green
  $script:AT = $null; $script:H = $null
}
