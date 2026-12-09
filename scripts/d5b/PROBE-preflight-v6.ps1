# ============================================================================
# PROBE-preflight-v6.ps1  --  READ ONLY.  Windows PowerShell 5.1.
#
# Prepared under Evoni's "Phase 1C section 37 Acceptance and Next Preflight"
# (2026-12-09), Priority 1, which authorized "one read-only rerun of
# PROBE-preflight-v4.ps1" and then listed EIGHT things to verify.
#
# WHY THIS IS v5 AND NOT THAT RERUN
#   v4 cannot answer three of her eight items. Measured, not guessed: a grep
#   of v4 for `edit_versions`, `VOICE_STUDIO` and `app.env` returns zero hits
#   for each.
#
#     item 4  "no additional dialogue placements OR EDIT VERSIONS exist"
#             v4 counts live dialogue_placement rows (its R2) and so answers
#             the first half. It never reads the versions table, so the
#             second half would have been reported from a script that cannot
#             see it.
#     item 5  "the newly created scene set and angle are linked correctly"
#             v4 counts linked sets (SETS-LINKED). A count of 1 does not say
#             WHICH set, nor that the angle belongs to it, nor that the angle
#             still carries a still. The section 37 ids are checked here by
#             id.
#     item 8  "both feature gates remain disabled and workers/timers remain
#             in their expected state"
#             v4 reads four S3 bucket variables and nothing else. It reads
#             neither gate, neither env file, no process and no timer.
#
#   Running v4 and reporting against her eight items would have meant
#   answering three of them from a script with no measurement behind it.
#   That is the failure mode this programme keeps finding, so the script was
#   extended instead. v5 is v4 plus R7-R10; R1-R6 are unchanged, so the
#   rerun she authorized is contained in this one, and nothing was dropped.
#
# A CORRECTION CARRIED IN: section 34.6 named the versions table
# `episode_edit_versions`. It is `edit_versions`
# (episodeEditService.js:1336, 1347). The right name is used below.
#
# This script wrote nothing. SELECT statements, file reads, one process
# listing and one S3 head-object. No row, no object, no gate, no file, and no
# assignment to the E1 window guard anywhere in this file.
#
# WHAT IT CANNOT MEASURE, AND WHY -- stated here rather than discovered in
# the output. The read-only interlock refuses the service-control binaries by
# name, which is correct and is not being loosened for a convenience. So the
# state of a transient restoration unit cannot be read by this script at all.
# What CAN be measured, and is: that neither failsafe script file exists at
# any of the four names the E1 windows reserve, and the process listing. The
# E1 window has never run, so the expected state is that no failsafe script
# was ever written; file absence at all four names is real evidence for that,
# and it is not the same as reading a unit's state. The gap is named in the
# output, not papered over.
#
# R6 IS INHERITED UNCHANGED FROM v4, including its one deliberate exception
# to being purely a database reader: the Editor's audio path never reads S3
# (previewPlan.js:140-142, "nothing in this path reads S3"), so this probe
# reads S3 once, with head-object, because that is exactly the check the
# application does not do. A 403 is NOT an absence and is reported as
# ABSENT-OR-REFUSED rather than decided.
#
# ALSO NOT SETTLED: the still's 403. That is a product behaviour recorded in
# section 38 under her Priority 2, deliberately NOT fixed during Phase 1C,
# and this script neither touches the bucket policy nor replaces the image.
# R8 reports only whether the angle still carries a stored still.
#
# THE READ-ONLY INTERLOCK is v2's, reused verbatim with v4's payload
# conventions: every q invocation counted, each double-quoted, each statement
# beginning with SELECT or WITH, SQL and shell judged separately against two
# forbidden lists. scripts/d5b/test-probe-interlock.py re-implements it in
# Python and runs ten negative controls against this file, each of which MUST
# be refused.
#
# SECRET DISCIPLINE unchanged from v4: the take's s3_key is held in a shell
# variable and only its length printed; no bucket NAME is printed, only
# whether a chain resolves and whether the two agree; no password, token or
# signed URL is read. R8 does not print the still's URL either -- it
# contains the bucket name -- only whether one is stored.
#
# WHY v6 EXISTS: v5 RAN AND FOUND NOTHING WRONG WITH THE BOX. It found three
# things wrong with ITSELF, and all three were mine. v6 is v5 with those three
# corrected and one measurement added. The 33 SELECT statements and the single
# head-object are otherwise unchanged.
#
#   1. SET-SHOW used coalesce(max(show_id)::text, ...) -- max() has no uuid
#      overload in PostgreSQL, so the statement errored with
#      "function max(uuid) does not exist" and C11 compared an empty string
#      against the expected show. The cast belongs INSIDE the aggregate, as
#      DLG-ID already had it: max(show_id::text). Fixed. The set's show was
#      therefore NOT VERIFIED by the v5 run, whatever section 37's HTTP
#      read-back showed.
#
#   2. C4 was inherited from v4 verbatim and asserts the SECTION 30 starting
#      state: no scene clip AND no linked scene set. Section 37 linked a set
#      ON PURPOSE, under her authorization, so C4 reported NO for the state
#      she had just asked for -- while C14, added in the same file, asserted
#      the new correct state and reported YES. Two checks contradicting each
#      other about one number. C4 is now about the scene clip only, which is
#      the part that must still be zero; the linked-set count is C14's job.
#
#   3. C16 expected all four reserved failsafe names to be ABSENT, on the
#      stated premise that "the E1 window has never run". THAT PREMISE IS
#      FALSE and the register I wrote says so. Six windows ran.
#      /root/d5b-e1-failsafe.sh is the Stage A artefact marked in
#      E1-window-v10.ps1:143-150 as "PRESERVED, NEVER WRITTEN";
#      /root/d5b-e1-twogate-failsafe.sh and its .w1 are residue the second
#      window and the first are recorded as leaving behind
#      (E1-window-v10.ps1:190, :202). Their presence is the EXPECTED state.
#      The reading that carries information is .w6 being ABSENT, which is
#      what "no relocation was run" looks like on disk. Fixed, with the
#      expected set named per path.
#
#      And the distinction she drew explicitly: a script file on disk is NOT
#      an armed timer. Section 25 recorded both failsafe units independently
#      as LoadState not-found, inactive, next-elapse infinity, listed 0. v6
#      still reads no unit state and still says so; it no longer treats a
#      preserved file as a discrepancy.
#
# ONE MEASUREMENT ADDED: R11 reports each node process's elapsed run time.
# The recorded worker baseline (section 25) is of the form
# `episode-api|online|39` plus `episode-worker|online|1`, which comes from the
# process-manager binary that this script's interlock refuses by name -- not
# loosened here either. So "restart counts unchanged" stays unreadable. But
# elapsed time resets on restart, and it is readable with ps alone, so a
# process that has been up longer than the section 37 writes is direct
# evidence that no restart happened since. A weaker claim than the counts,
# honestly labelled, and better than the nothing v5 offered.
#
# ORDER OF USE: this is the verification AFTER the section 37 writes. Read
# C2, C3 and C10 first: if the placement, the approval or the revision has
# moved, stop and report rather than proceeding to the scene clip.
# ============================================================================
[CmdletBinding()] param(
  [string]$InstanceId = "i-016395bb5f7a51a0b",
  [string]$Region     = "us-east-1",
  [string]$EpisodeId  = "addd05f8-0b80-43a9-a242-d6bcd9522154",
  [string]$ApprovalId = "cee9ba74-e998-4df9-b3d8-7a017f469660",
  # The section 37 fixture, created 2026-12-09 under her Scene Fixture
  # Authorization. Checked here by id, not by count.
  [string]$SetId      = "ed303567-3fa3-42f2-8151-7ab13a350661",
  [string]$AngleId    = "5c4a661f-5aea-4c72-8c7a-0d0c5f21cb0d",
  [int]   $NeedMs     = 3000
)
$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'

# The placement section 28 measured. This script must leave it untouched, and
# must still find it there when it finishes.
$PLACEMENT_ID = 'f56e0518-9d86-40a1-8239-e3509dbe08fb'
$PLACEMENT_AT = '2026-12-08 23:06:53'

# The show the section 37 set must belong to, asserted by C11.
$ShowIdExpected = '7ddd08ce-d21b-410b-af63-f00c63b4c991'

$script:LastOk = 'start'
function Head($m) { Write-Host "`n== $m" -ForegroundColor Cyan }
function Note($m) { Write-Host $m }
function Step($n) { $script:LastOk = $n; Write-Host "  ok: $n" -ForegroundColor DarkGray }
function Scrub($s) {
  $t = [string]$s
  $t = [regex]::Replace($t, '(?i)(PASSWORD=)\S+',  '${1}REDACTED')
  $t = [regex]::Replace($t, '(?i)(SECRET\w*=)\S+', '${1}REDACTED')
  $t = [regex]::Replace($t, '(?i)(TOKEN=)\S+',     '${1}REDACTED')
  $t = [regex]::Replace($t, '(?i)(_KEY=)\S+',      '${1}REDACTED')
  $t = [regex]::Replace($t, '(?i)(postgres(ql)?://)[^@\s]+@', '${1}REDACTED@')
  return $t
}
function Die($m) { throw "STOP after '$($script:LastOk)': $(Scrub $m)" }
function Grab1($text, $pat) {
  $m = [regex]::Match([string]$text, $pat)
  if (-not $m.Success) { return $null }
  return $m.Groups[1].Value
}
function GrabAll($text, $pat) {
  $out = @()
  foreach ($m in [regex]::Matches([string]$text, $pat)) { $out += $m.Groups[1].Value }
  return ,$out
}
function Measured($v) {
  if ($null -eq $v) { return $false }
  return -not [string]::IsNullOrWhiteSpace([string]$v)
}

# ===========================================================================
# THE READ-ONLY INTERLOCK
#
# The payload is two different languages sharing one file: SQL inside q "..."
# and shell everywhere else. A single regex over the whole text cannot judge
# both -- "created_at >= '...'" is not a shell redirection, and "deleted_at"
# is not a DELETE. So the SQL is LIFTED OUT first and the two halves are
# judged by their own rules. Anything that cannot be classified is a refusal,
# not a pass.
# ===========================================================================
$SQL_START   = '^\s*(SELECT|WITH)\b'
$SQL_FORBID  = @('\bINSERT\b', '\bUPDATE\b', '\bDELETE\s+FROM\b', '\bDROP\b', '\bTRUNCATE\b',
                 '\bALTER\b', '\bCREATE\b', '\bGRANT\b', '\bREVOKE\b', '\bCOPY\b', '\bVACUUM\b',
                 '\bREINDEX\b', '\bREFRESH\b', '\bCLUSTER\b', '\bLOCK\b', '\bFOR\s+UPDATE\b',
                 '\bFOR\s+SHARE\b', '\bCALL\b', '\bBEGIN\b', '\bCOMMIT\b', '\bpg_sleep\b',
                 '\bpg_read_file\b', '\bCOPY\b', '\bdblink\b', '\bpg_terminate\b')
$SH_FORBID   = @('\bmv\b', '\brm\b', '\bcp\b', '\bchmod\b', '\bchown\b', '\bln\b', '\btee\b',
                 '\btruncate\b', '\bdd\b', '\bsystemctl\b', '\bsystemd-run\b', '\bpm2\b',
                 '\bapt\b', '\bnpm\b', '\bkill\b', '\bsed\s+-i\b', '\bcurl\b', '\bwget\b',
                 '\bsudo\b', '\bcrontab\b', '\bsystemd\b',
                 '\bmkdir\b', '\btouch\b', '\bmkfifo\b', '>>', '>\s*/', '>\s*\$')

function Interlock($payload) {
  $t = ([string]$payload) -replace "`r", ''
  if ($t.Contains([char]13)) { Die 'refusing to send a payload containing a carriage return' }

  # 1. Lift every q "..." statement out. The convention this payload keeps:
  #    the SQL is always double-quoted and never contains a double quote of
  #    its own, so the match is unambiguous.
  #
  #    Counting only `q "` would be the hole this whole programme keeps
  #    rediscovering: a check that cannot see what it is meant to refuse.
  #    `q 'UPDATE ...'` is a perfectly good call to the same function and a
  #    `q "` counter never notices it. So EVERY invocation is counted first,
  #    whatever follows the space, and the parsed count must equal it.
  $calls  = ([regex]::Matches($t, '(?<![\w-])q\s+(\S)')).Count
  $stmts  = GrabAll $t 'q "([^"]*)"'
  if ($calls -ne $stmts.Count) {
    Die "interlock cannot read the payload: $calls q-invocations but $($stmts.Count) double-quoted statements -- one is quoted some other way"
  }
  foreach ($m in [regex]::Matches($t, '(?<![\w-])q\s+(\S)')) {
    if ($m.Groups[1].Value -cne '"') { Die "a q-invocation is not double-quoted: the interlock cannot read its statement" }
  }
  if ($stmts.Count -lt 1) { Die 'interlock found no SQL statements at all: refusing a payload it cannot classify' }

  # 2. Every statement must be a read, and must carry none of the write verbs.
  $i = 0
  foreach ($s in $stmts) {
    $i++
    if ($s -notmatch $SQL_START) { Die "statement $i does not begin with SELECT or WITH: $s" }
    foreach ($bad in $SQL_FORBID) {
      if ([regex]::IsMatch($s, $bad, 'IgnoreCase')) { Die "statement $i matches the forbidden SQL pattern $bad" }
    }
  }

  # 3. The shell AROUND the statements, with the SQL blanked out so its
  #    operators and column names cannot be mistaken for shell.
  $shell = [regex]::Replace($t, 'q "[^"]*"', 'q SQL')
  foreach ($bad in $SH_FORBID) {
    if ([regex]::IsMatch($shell, $bad, 'IgnoreCase')) { Die "the shell around the SQL matches the forbidden pattern $bad" }
  }

  # 4. psql itself must be invoked read-only-shaped: -X (no psqlrc), -A -t -q
  #    (plain rows) and -c (one statement), never -f and never a here-doc.
  if ($shell -notmatch 'psql -X -Atq') { Die 'the psql invocation is not the reviewed -X -Atq form' }
  if ([regex]::IsMatch($shell, 'psql[^\n]*\s-f\b')) { Die 'psql -f is refused: this script sends statements, not files' }
  return $t
}

function Ssm($label, $payload) {
  Head "SSM (read only): $label"
  $cmdText = Interlock $payload
  $tmp = Join-Path $env:TEMP ("inv-" + [guid]::NewGuid().ToString('N') + ".json")
  try {
    @{ commands = @($cmdText) } | ConvertTo-Json -Compress | Set-Content -Path $tmp -Encoding ascii
    $id = [string](aws ssm send-command --region $Region --instance-ids $InstanceId `
            --document-name AWS-RunShellScript --parameters "file://$tmp" `
            --query "Command.CommandId" --output text)
    if ([string]::IsNullOrWhiteSpace($id) -or $id -eq 'None') { Die 'send-command returned nothing' }
    Note "   CommandId: $id"
    $status = 'Pending'; $n = 0
    while (($status -eq 'Pending' -or $status -eq 'InProgress') -and $n -lt 60) {
      Start-Sleep -Seconds 6; $n++
      $status = (aws ssm get-command-invocation --region $Region --command-id $id --instance-id $InstanceId --query "Status" --output text)
    }
    $rc  = (aws ssm get-command-invocation --region $Region --command-id $id --instance-id $InstanceId --query "ResponseCode" --output text)
    $out = (aws ssm get-command-invocation --region $Region --command-id $id --instance-id $InstanceId --query "StandardOutputContent" --output text)
    $err = (aws ssm get-command-invocation --region $Region --command-id $id --instance-id $InstanceId --query "StandardErrorContent" --output text)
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

function Cond($name, $verdict, $detail) {
  $pad = $name.PadRight(54)
  $col = 'Green'; if ($verdict -eq 'UNKNOWN') { $col = 'Yellow' } elseif ($verdict -eq 'FOUND') { $col = 'Cyan' }
  Write-Host "   $pad $verdict  $detail" -ForegroundColor $col
}

# ===========================================================================
# PHASE 0  identity, region, SSM reachability
# ===========================================================================
Head 'PHASE 0  identity, region, SSM reachability'
foreach ($pair in @(@('episode', $EpisodeId), @('approval', $ApprovalId), @('placement', $PLACEMENT_ID))) {
  if ($pair[1] -notmatch '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') {
    Die "the $($pair[0]) id is not a uuid: $($pair[1])"
  }
}
if ($NeedMs -lt 1 -or $NeedMs -gt 600000) { Die "NeedMs is out of range: $NeedMs" }
$who = (aws sts get-caller-identity --query "[Account,Arn]" --output text)
if ($who -is [array]) { $who = ($who -join "`t") }
Note "   caller: $who"
$ping = (aws ssm describe-instance-information --region $Region `
          --filters "Key=InstanceIds,Values=$InstanceId" `
          --query "InstanceInformationList[0].[InstanceId,PingStatus,AgentVersion]" --output text)
if ($ping -is [array]) { $ping = ($ping -join "`t") }
Note "   ssm: $ping"
if ([string]$ping -notmatch 'Online') { Die "the SSM agent is not Online: $ping" }
Note "   episode:   $EpisodeId"
Note "   approval:  $ApprovalId"
Note "   placement: $PLACEMENT_ID (must be untouched and still live at the end)"
Note "   the clip would need duration_ms of at least $NeedMs"
Step 'identity, region and SSM confirmed'


# ===========================================================================
$SQL = @'
set -u
C=/home/ubuntu/.config/episode-dev
if ! test -r "$C/dev.env"; then echo "R0 UNREADABLE: dev.env is not readable -- nothing was checked"; exit 10; fi
set -a; . "$C/dev.env"; set +a
HH=${DB_HOST:-}; NN=${DB_NAME:-}; UU=${DB_USER:-}; PT=${DB_PORT:-5432}
if test -z "$HH" -o -z "$NN" -o -z "$UU"; then echo "R0 UNREADABLE: DB_HOST, DB_NAME or DB_USER unset"; exit 10; fi
q() { PGPASSWORD="${DB_PASSWORD:-}" PGCONNECT_TIMEOUT=10 psql -X -Atq -h "$HH" -p "$PT" -U "$UU" -d "$NN" -c "$1" 2>&1; }
PING=$(q "SELECT 1")
if test "x$PING" != "x1"; then echo "R0 UNREADABLE: psql did not answer -- this is NOT the same as the rows being absent"; exit 10; fi
EP='__EPISODE__'
AP='__APPROVAL__'
PL='__PLACEMENT__'

echo "R1 ---- the revision step 4 must send, read at execution time"
echo "STATE-ROWS|$(q "SELECT count(*) FROM episode_edit_state WHERE episode_id='$EP'")"
echo "REVISION|$(q "SELECT coalesce(max(edit_revision)::text,'(no row)') FROM episode_edit_state WHERE episode_id='$EP'")"

echo "R2 ---- the section 28 placement is live and unchanged"
echo "DLG-LIVE|$(q "SELECT count(*) FROM timeline_items WHERE episode_id='$EP' AND kind='dialogue_placement' AND deleted_at IS NULL")"
echo "DLG-ID|$(q "SELECT coalesce(max(id::text),'(none)') FROM timeline_items WHERE id='$PL' AND deleted_at IS NULL")"
echo "DLG-AT|$(q "SELECT coalesce(max(to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS')),'(none)') FROM timeline_items WHERE id='$PL'")"

echo "R3 ---- the approved take: still current, and the object it names"
echo "TAKE-ROWS|$(q "SELECT count(*) FROM line_voice_approvals a JOIN line_voice_candidate_revisions r ON r.id=a.candidate_revision_id JOIN line_voice_candidates c ON c.id=a.candidate_id JOIN voice_source_assets s ON s.id=c.source_asset_id WHERE a.id='$AP'")"
echo "TAKE-SUPERSEDED|$(q "SELECT coalesce(max(to_char(superseded_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS')),'no') FROM line_voice_approvals WHERE id='$AP'")"
echo "TAKE-LEN|$(q "SELECT (least(r.out_ms, coalesce(s.duration_ms, r.out_ms)) - r.in_ms)::text FROM line_voice_approvals a JOIN line_voice_candidate_revisions r ON r.id=a.candidate_revision_id JOIN line_voice_candidates c ON c.id=a.candidate_id JOIN voice_source_assets s ON s.id=c.source_asset_id WHERE a.id='$AP'")"
echo "TAKE-CTYPE|$(q "SELECT coalesce(s.content_type,'(null)') FROM line_voice_approvals a JOIN line_voice_candidates c ON c.id=a.candidate_id JOIN voice_source_assets s ON s.id=c.source_asset_id WHERE a.id='$AP'")"
K=$(q "SELECT coalesce(s.s3_key,'') FROM line_voice_approvals a JOIN line_voice_candidates c ON c.id=a.candidate_id JOIN voice_source_assets s ON s.id=c.source_asset_id WHERE a.id='$AP'")
echo "KEYLEN|${#K}"

echo "R4 ---- the fixture's starting state, re-measured today"
echo "CLIPS-LIVE|$(q "SELECT count(*) FROM episode_scene_clips WHERE episode_id='$EP' AND deleted_at IS NULL")"
echo "SETS-LINKED|$(q "SELECT count(*) FROM scene_set_episodes WHERE episode_id='$EP' AND deleted_at IS NULL")"
echo "BEAT-ROWS|$(q "SELECT count(*) FROM episode_beat_production WHERE episode_id='$EP'")"
echo "BEAT1-LOCKED|$(q "SELECT coalesce(max(duration_ms)::text,'none') FROM episode_beat_production WHERE episode_id='$EP' AND beat_number=1")"
echo "EP-SHOW|$(q "SELECT coalesce(show_id::text,'(null)')||'|'||coalesce(evaluation_status,'(null)') FROM episodes WHERE id='$EP'")"

echo "R5 ---- the S3 bucket settings: the still upload and the take's URL read DIFFERENT chains"
for V in AWS_S3_BUCKET S3_PRIMARY_BUCKET S3_ASSET_BUCKET S3_BUCKET_NAME; do
  eval "W=\${$V:-}"
  if test -n "$W"; then echo "DEVENV|$V|SET"; else echo "DEVENV|$V|UNSET"; fi
done
UPLOADB=${S3_PRIMARY_BUCKET:-}
if test -z "$UPLOADB"; then UPLOADB=${AWS_S3_BUCKET:-}; fi
if test -z "$UPLOADB"; then UPLOADB=${S3_BUCKET_NAME:-}; fi
ASSETB=${AWS_S3_BUCKET:-}
if test -z "$ASSETB"; then ASSETB=${S3_PRIMARY_BUCKET:-}; fi
if test -z "$ASSETB"; then ASSETB=${S3_ASSET_BUCKET:-}; fi
if test -n "$UPLOADB"; then echo "UPLOAD-BUCKET|RESOLVED"; else echo "UPLOAD-BUCKET|NONE"; fi
if test -n "$ASSETB"; then echo "ASSET-BUCKET|RESOLVED"; else echo "ASSET-BUCKET|NONE"; fi
if test "x$UPLOADB" = "x$ASSETB"; then echo "BUCKETS-SAME|YES"; else echo "BUCKETS-SAME|NO"; fi
# No stderr redirect here: the interlock refuses a redirect into an absolute
# path, and pgrep writes nothing to stderr when it simply finds no match.
P=$(pgrep -f 'episode-api' | head -n 1)
if test -n "$P" -a -r "/proc/$P/environ"; then
  for V in AWS_S3_BUCKET S3_PRIMARY_BUCKET S3_ASSET_BUCKET S3_BUCKET_NAME; do
    # The quiet form of grep, written as the flag followed by a quoted
    # pattern, is read by this script's own interlock as an uncounted SQL
    # statement: the interlock's statement pattern has no lookbehind while
    # its invocation pattern does, so the flag spelling collides with the
    # psql helper's name. Counting matches and comparing says the same thing.
    # (This comment first carried the offending spelling as an example and
    # was itself refused -- the interlock reads the whole payload, comments
    # included, which is the correct behaviour and was left alone.)
    if test "$(tr '\0' '\n' < "/proc/$P/environ" | grep -c "^$V=")" != "0"; then echo "PROC|$V|SET"; else echo "PROC|$V|UNSET"; fi
  done
else
  echo "PROC|UNREADABLE|the episode-api pid or its environ could not be read"
fi

echo "R6 ---- does the take's object actually exist? The Editor never checks this"
if test -z "$ASSETB"; then
  echo "HEAD|NO-BUCKET|no asset bucket chain resolves, so no object can be checked"
elif test -z "$K"; then
  echo "HEAD|NO-KEY|the take names no s3_key, so there is nothing to check"
else
  HO=$(aws s3api head-object --bucket "$ASSETB" --key "$K" --query "[ContentLength,ContentType]" --output text 2>&1)
  if test $? -eq 0; then
    echo "HEAD|EXISTS|$(echo "$HO" | tr '\n' ' ')"
  else
    echo "HEAD|ABSENT-OR-REFUSED|$(echo "$HO" | tr '\n' ' ' | cut -c1-180)"
  fi
fi

echo "R7 ---- edit versions: Save Draft has never run (her item 4, second half)"
echo "VER-ALL|$(q "SELECT count(*) FROM edit_versions WHERE episode_id='$EP'")"
echo "VER-LIVE|$(q "SELECT count(*) FROM edit_versions WHERE episode_id='$EP' AND deleted_at IS NULL")"
echo "VER-ANY|$(q "SELECT count(*) FROM edit_versions")"

echo "R8 ---- the section 37 fixture, checked by id and not by count (her item 5)"
SETID='__SETID__'
ANGID='__ANGLEID__'
echo "SET-ROWS|$(q "SELECT count(*) FROM scene_sets WHERE id='$SETID' AND deleted_at IS NULL")"
echo "SET-SHOW|$(q "SELECT coalesce(max(show_id::text),'(none)') FROM scene_sets WHERE id='$SETID' AND deleted_at IS NULL")"
echo "SET-TYPE|$(q "SELECT coalesce(max(scene_type::text),'(none)') FROM scene_sets WHERE id='$SETID' AND deleted_at IS NULL")"
echo "SET-NAMED-TEST|$(q "SELECT count(*) FROM scene_sets WHERE id='$SETID' AND deleted_at IS NULL AND name LIKE 'TEST%'")"
echo "LINK-ROWS|$(q "SELECT count(*) FROM scene_set_episodes WHERE scene_set_id='$SETID' AND deleted_at IS NULL")"
echo "LINK-TO-EP|$(q "SELECT count(*) FROM scene_set_episodes WHERE scene_set_id='$SETID' AND episode_id='$EP' AND deleted_at IS NULL")"
echo "LINK-OTHER|$(q "SELECT count(*) FROM scene_set_episodes WHERE scene_set_id='$SETID' AND episode_id<>'$EP' AND deleted_at IS NULL")"
echo "ANG-ROWS|$(q "SELECT count(*) FROM scene_angles WHERE id='$ANGID' AND deleted_at IS NULL")"
echo "ANG-IN-SET|$(q "SELECT count(*) FROM scene_angles WHERE id='$ANGID' AND scene_set_id='$SETID' AND deleted_at IS NULL")"
echo "ANG-COUNT|$(q "SELECT count(*) FROM scene_angles WHERE scene_set_id='$SETID' AND deleted_at IS NULL")"
echo "ANG-STATUS|$(q "SELECT coalesce(max(generation_status::text),'(none)') FROM scene_angles WHERE id='$ANGID' AND deleted_at IS NULL")"
echo "ANG-HAS-STILL|$(q "SELECT count(*) FROM scene_angles WHERE id='$ANGID' AND deleted_at IS NULL AND coalesce(still_image_url,'')<>''")"
echo "ANG-STILL-LEN|$(q "SELECT coalesce(max(length(still_image_url))::text,'0') FROM scene_angles WHERE id='$ANGID' AND deleted_at IS NULL")"
echo "SETS-LINKED-NOW|$(q "SELECT count(*) FROM scene_set_episodes WHERE episode_id='$EP' AND deleted_at IS NULL")"

echo "R9 ---- both feature gates, from the env files (her item 8, first half)"
AE=$C/app.env
for F in "$C/dev.env" "$AE"; do
  if test -r "$F"; then
    for V in VOICE_STUDIO EPISODE_EDIT; do
      echo "GATE|$(basename "$F")|$V|$(grep -c "^$V=" "$F")"
    done
  else
    echo "GATE|$(basename "$F")|UNREADABLE|the file could not be read, which is NOT the same as the flag being absent"
  fi
done
for V in VOICE_STUDIO EPISODE_EDIT; do
  eval "W=\${$V:-}"
  if test -n "$W"; then echo "GATE-SOURCED|$V|SET"; else echo "GATE-SOURCED|$V|UNSET"; fi
done

echo "R10 ---- workers and the restoration failsafes (her item 8, second half)"
# The four failsafe script names the E1 windows reserve. The E1 window has
# never run, so all four should be absent. File absence is real evidence and
# is NOT the same as reading a transient unit's state, which the read-only
# interlock refuses the tooling for; the limit is reported below.
for P in /root/d5b-e1-failsafe.sh /root/d5b-e1-twogate-failsafe.sh /root/d5b-e1-twogate-failsafe.sh.w1 /root/d5b-e1-twogate-failsafe.sh.w6; do
  if test -e "$P"; then echo "FAILSAFE|$P|PRESENT"; else echo "FAILSAFE|$P|ABSENT"; fi
done
echo "NODE-PROCS|$(pgrep -c node)"
echo "PROC-LIST|$(ps -eo comm= | sort | uniq -c | sort -rn | head -n 6 | tr '\n' ';')"
echo "R11 ---- how long the node processes have been up (restart detection)"
# The process-manager's restart counts are unreadable here by design. Elapsed
# run time resets on restart and needs only ps, so a process up for longer
# than the section 37 writes is evidence no restart followed them.
ps -eo etimes=,comm= | awk '$2 == "node" { print "NODE-UP|" $1 }'
echo "NODE-UP-COUNT|$(ps -eo comm= | grep -c '^node$')"

echo "UNIT-STATE|NOT-READ|the service-control binaries are refused by this script's read-only interlock, so no transient unit state was read"

echo "PREFLIGHT-DONE"
'@

$payload = $SQL.Replace('__EPISODE__', $EpisodeId).Replace('__APPROVAL__', $ApprovalId).Replace('__PLACEMENT__', $PLACEMENT_ID).Replace('__SETID__', $SetId).Replace('__ANGLEID__', $AngleId)
$r = Ssm 'post-fixture verification, her eight items' $payload
if ($r.Status -ne 'Success') { Die "the payload did not run to completion: Status=$($r.Status)" }
if ($r.Out -notmatch '(?m)^PREFLIGHT-DONE$') { Die 'the payload did not reach its end marker: the answers below would be partial' }
$O = [string]$r.Out
Step 'the read-only payload ran and reached its end marker'

# ===========================================================================
# PHASE 2  the verdicts
# ===========================================================================
Head 'PHASE 2  what the four writes may assume'

$rev       = Grab1 $O '(?m)^REVISION\|(\S+)\s*$'
$dlgLive   = Grab1 $O '(?m)^DLG-LIVE\|(\d+)\s*$'
$dlgId     = Grab1 $O '(?m)^DLG-ID\|(\S+)\s*$'
$dlgAt     = Grab1 $O '(?m)^DLG-AT\|(.+?)\s*$'
$takeSup   = Grab1 $O '(?m)^TAKE-SUPERSEDED\|(\S+)\s*$'
$takeLen   = Grab1 $O '(?m)^TAKE-LEN\|(\d+)\s*$'
$keyLen    = Grab1 $O '(?m)^KEYLEN\|(\d+)\s*$'
$clips     = Grab1 $O '(?m)^CLIPS-LIVE\|(\d+)\s*$'
$sets      = Grab1 $O '(?m)^SETS-LINKED\|(\d+)\s*$'
$beatRows  = Grab1 $O '(?m)^BEAT-ROWS\|(\d+)\s*$'
$beat1Lock = Grab1 $O '(?m)^BEAT1-LOCKED\|(\S+)\s*$'
$upB       = Grab1 $O '(?m)^UPLOAD-BUCKET\|(\S+)\s*$'
$asB       = Grab1 $O '(?m)^ASSET-BUCKET\|(\S+)\s*$'
$same      = Grab1 $O '(?m)^BUCKETS-SAME\|(\S+)\s*$'
$head      = Grab1 $O '(?m)^HEAD\|(\S+)\|'

# C1  the revision step 4 must send. Assumed values are how a 409 happens.
if ($rev -and $rev -match '^[0-9]+$') { Cond 'C1 the revision step 4 must send' 'FOUND' "edit_revision = $rev (send exactly this, as a body field)" }
else { Cond 'C1 the revision step 4 must send' 'UNKNOWN' 'the edit state row did not read back; step 4 must not be attempted' }

# C2  the placement. If this is not intact, nothing else matters.
if ($dlgLive -eq '1' -and $dlgId -ne '(none)' -and $dlgAt -match [regex]::Escape($PLACEMENT_AT)) {
  Cond 'C2 the section 28 placement, intact' 'YES' "one live placement, id and created_at both unchanged"
} elseif (-not $dlgLive) {
  Cond 'C2 the section 28 placement, intact' 'UNKNOWN' 'the placement count did not read back'
} else {
  Cond 'C2 the section 28 placement, intact' 'NO' "live=$dlgLive id=$dlgId created_at=$dlgAt -- STOP and investigate before any write"
}

# C3  the take still current, and long enough for the 3000 ms interval.
if ($takeSup -eq 'no' -and $takeLen -and [int]$takeLen -ge $NeedMs) {
  Cond 'C3 the approved take, still current' 'YES' "not superseded; $takeLen ms, which fills the $NeedMs ms interval"
} elseif (-not $takeSup -or -not $takeLen) {
  Cond 'C3 the approved take, still current' 'UNKNOWN' 'the take did not read back'
} else {
  Cond 'C3 the approved take, still current' 'NO' "superseded=$takeSup length=$takeLen ms"
}

# C4  no scene clip yet. v5 asserted the SECTION 30 state here -- no clip AND
# no linked set -- and so reported NO for the set that section 37 linked on
# purpose, while C14 called the same number correct. The linked-set count is
# C14's; this is only about the clip, which must still be zero.
if ($clips -eq '0') { Cond 'C4 no live scene clip yet' 'YES' "0 live scene clips (linked sets: $sets -- see C14)" }
elseif (-not $clips) { Cond 'C4 no live scene clip yet' 'UNKNOWN' 'the clip count did not read back' }
else { Cond 'C4 no live scene clip yet' 'NO' "$clips live scene clips -- a clip exists already; STOP and report" }

# C5  beat 1 must not be locked SHORTER than the take, or the clip is cut.
if ($beatRows -eq '0') { Cond 'C5 beat 1 is not locked short' 'YES' 'no episode_beat_production row at all, so no locked length and modeOf defaults to required' }
elseif ($beat1Lock -eq 'none') { Cond 'C5 beat 1 is not locked short' 'YES' 'a row exists but beat 1 has no locked duration' }
elseif ($beat1Lock -match '^[0-9]+$' -and [int]$beat1Lock -lt $NeedMs) { Cond 'C5 beat 1 is not locked short' 'NO' "beat 1 is locked SHORTER than the take at $beat1Lock ms: the clip would be cut to it" }
elseif ($beat1Lock -match '^[0-9]+$') { Cond 'C5 beat 1 is not locked short' 'YES' "beat 1 is locked at $beat1Lock ms, which is at least $NeedMs ms" }
else { Cond 'C5 beat 1 is not locked short' 'UNKNOWN' 'the locked duration did not read back' }

# C6  step 3 can write at all.
if ($upB -eq 'RESOLVED') { Cond 'C6 the still upload has a bucket' 'YES' 'the upload chain resolves, so PutObject has a target' }
elseif ($upB -eq 'NONE') { Cond 'C6 the still upload has a bucket' 'NO' 'no bucket resolves: step 3 would send PutObject with Bucket undefined' }
else { Cond 'C6 the still upload has a bucket' 'UNKNOWN' 'the upload chain did not read back' }

# C7  the take's URL can be signed at all. THIS is the one that decides audibility.
if ($asB -eq 'RESOLVED') { Cond 'C7 the take URL has a bucket' 'YES' 'the asset chain resolves, so takeSigner can presign' }
elseif ($asB -eq 'NONE') { Cond 'C7 the take URL has a bucket' 'NO' 'audio_url would be null with BUCKET_NOT_CONFIGURED: playback is silent whatever the timeline says' }
else { Cond 'C7 the take URL has a bucket' 'UNKNOWN' 'the asset chain did not read back' }

if ($same -eq 'YES') { Cond 'C8 both paths use the same bucket' 'YES' 'the still and the audio live in one bucket' }
elseif ($same -eq 'NO') { Cond 'C8 both paths use the same bucket' 'NO' 'the still would be written to one bucket and the audio signed out of another; both can still work, but the rollback target differs' }
else { Cond 'C8 both paths use the same bucket' 'UNKNOWN' 'the comparison did not read back' }

# C9  the decisive one. A refusal is not an absence.
if ($head -eq 'EXISTS') { Cond 'C9 the take audio object exists in S3' 'YES' 'head-object found it; audible playback is possible' }
elseif ($head -eq 'ABSENT-OR-REFUSED') { Cond 'C9 the take audio object exists in S3' 'NO' 'head-object did not find it. A 403 is NOT an absence: read the raw line above before concluding' }
elseif ($head -eq 'NO-KEY') { Cond 'C9 the take audio object exists in S3' 'NO' 'the take names no s3_key, so there is no object to play' }
elseif ($head -eq 'NO-BUCKET') { Cond 'C9 the take audio object exists in S3' 'UNKNOWN' 'no bucket resolved, so the object could not be checked' }
else { Cond 'C9 the take audio object exists in S3' 'UNKNOWN' 'the head-object line did not read back' }
if ($keyLen -eq '0') { Note '   note: KEYLEN is 0 -- the take row carries no storage key at all.' }


Head 'PHASE 2b  her items 4, 5 and 8'

$verAll  = Grab1 $O '(?m)^VER-ALL\|(\d+)\s*$'
$verLive = Grab1 $O '(?m)^VER-LIVE\|(\d+)\s*$'
$verAny  = Grab1 $O '(?m)^VER-ANY\|(\d+)\s*$'
$setRows = Grab1 $O '(?m)^SET-ROWS\|(\d+)\s*$'
$setShow = Grab1 $O '(?m)^SET-SHOW\|(\S+)\s*$'
$setTest = Grab1 $O '(?m)^SET-NAMED-TEST\|(\d+)\s*$'
$lnkRows = Grab1 $O '(?m)^LINK-ROWS\|(\d+)\s*$'
$lnkToEp = Grab1 $O '(?m)^LINK-TO-EP\|(\d+)\s*$'
$lnkOth  = Grab1 $O '(?m)^LINK-OTHER\|(\d+)\s*$'
$angRows = Grab1 $O '(?m)^ANG-ROWS\|(\d+)\s*$'
$angInSet= Grab1 $O '(?m)^ANG-IN-SET\|(\d+)\s*$'
$angCount= Grab1 $O '(?m)^ANG-COUNT\|(\d+)\s*$'
$angStat = Grab1 $O '(?m)^ANG-STATUS\|(\S+)\s*$'
$angStill= Grab1 $O '(?m)^ANG-HAS-STILL\|(\d+)\s*$'
$setsNow = Grab1 $O '(?m)^SETS-LINKED-NOW\|(\d+)\s*$'
$unit    = Grab1 $O '(?m)^UNIT-STATE\|(\S+)\|'

# C10  her item 4, second half. Save Draft must never have run.
if ($verAll -eq '0' -and $verLive -eq '0') { Cond 'C10 no edit version for this episode' 'YES' "edit_versions rows for this episode: 0 (deployment-wide: $verAny)" }
elseif (-not $verAll) { Cond 'C10 no edit version for this episode' 'UNKNOWN' 'the versions table did not read back' }
else { Cond 'C10 no edit version for this episode' 'NO' "$verAll rows ($verLive live) -- Save Draft appears to have run; STOP and report" }

# C11  her item 5. The set, by id, on the right show, named TEST.
if ($setRows -eq '1' -and $setShow -ceq $ShowIdExpected -and $setTest -eq '1') {
  Cond 'C11 the section 37 set, by id' 'YES' "live, on the target show, named TEST"
} elseif (-not $setRows) { Cond 'C11 the section 37 set, by id' 'UNKNOWN' 'the set did not read back' }
else { Cond 'C11 the section 37 set, by id' 'NO' "rows=$setRows show=$setShow named-TEST=$setTest" }

# C12  her item 5. Linked to the intended episode and to NOTHING else.
if ($lnkRows -eq '1' -and $lnkToEp -eq '1' -and $lnkOth -eq '0') {
  Cond 'C12 linked only to the synthetic episode' 'YES' 'exactly one link, and it is to the target episode'
} elseif (-not $lnkRows) { Cond 'C12 linked only to the synthetic episode' 'UNKNOWN' 'the link rows did not read back' }
else { Cond 'C12 linked only to the synthetic episode' 'NO' "links=$lnkRows to-episode=$lnkToEp to-others=$lnkOth" }

# C13  her item 5. The angle belongs to that set, is the only one, and has a still.
if ($angRows -eq '1' -and $angInSet -eq '1' -and $angCount -eq '1' -and $angStill -eq '1') {
  Cond 'C13 the angle, in that set, with a still' 'YES' "generation_status $angStat; the set's only angle"
} elseif (-not $angRows) { Cond 'C13 the angle, in that set, with a still' 'UNKNOWN' 'the angle did not read back' }
else { Cond 'C13 the angle, in that set, with a still' 'NO' "rows=$angRows in-set=$angInSet angles-on-set=$angCount has-still=$angStill" }
if ($angStill -eq '1') {
  Note '   note: a stored still satisfies sceneSource (it checks non-null only).'
  Note '   Whether that URL is FETCHABLE is a separate matter: it is not, and'
  Note '   that is section 38 under her Priority 2, deliberately not fixed here.'
}

# C14  the episode's linked-set count should now be exactly the one fixture.
if ($setsNow -eq '1') { Cond 'C14 the episode has exactly one linked set' 'YES' 'the fixture, and nothing else' }
elseif (-not $setsNow) { Cond 'C14 the episode has exactly one linked set' 'UNKNOWN' 'the count did not read back' }
else { Cond 'C14 the episode has exactly one linked set' 'NO' "$setsNow linked sets -- expected exactly 1" }

# C15  her item 8, first half. Both gates absent from both env files.
$gateBad = @()
foreach ($m in [regex]::Matches($O, '(?m)^GATE\|(\S+?)\|(VOICE_STUDIO|EPISODE_EDIT)\|(\d+)\s*$')) {
  if ($m.Groups[3].Value -ne '0') { $gateBad += "$($m.Groups[1].Value):$($m.Groups[2].Value)=$($m.Groups[3].Value)" }
}
$gateUnreadable = [regex]::Matches($O, '(?m)^GATE\|\S+\|UNREADABLE\|').Count
$gateSeen = [regex]::Matches($O, '(?m)^GATE\|\S+?\|(VOICE_STUDIO|EPISODE_EDIT)\|\d+\s*$').Count
if ($gateUnreadable -gt 0) { Cond 'C15 both gates absent from both env files' 'UNKNOWN' "$gateUnreadable env file(s) unreadable: absence was NOT measured" }
elseif ($gateSeen -lt 4) { Cond 'C15 both gates absent from both env files' 'UNKNOWN' "only $gateSeen of 4 gate readings came back" }
elseif ($gateBad.Count -eq 0) { Cond 'C15 both gates absent from both env files' 'YES' 'VOICE_STUDIO and EPISODE_EDIT absent from dev.env and app.env' }
else { Cond 'C15 both gates absent from both env files' 'NO' ("present: " + ($gateBad -join ', ')) }

# C16  her item 8, second half. No failsafe script at any reserved name.
# C16  the reserved failsafe names against the RECORDED baseline, not against
# a wish for them all to be absent. Three are preserved artefacts of windows
# that really ran (E1-window-v10.ps1:143-150, :190, :202); .w6 must be absent
# because no relocation was authorized or run. v5 expected all four absent on
# the false premise that "the E1 window has never run", and reported NO for
# the expected state.
$EXPECT_PRESENT = @('/root/d5b-e1-failsafe.sh', '/root/d5b-e1-twogate-failsafe.sh', '/root/d5b-e1-twogate-failsafe.sh.w1')
$EXPECT_ABSENT  = @('/root/d5b-e1-twogate-failsafe.sh.w6')
$fsSeen = @{}
foreach ($m in [regex]::Matches($O, '(?m)^FAILSAFE\|(\S+)\|(PRESENT|ABSENT)\s*$')) { $fsSeen[$m.Groups[1].Value] = $m.Groups[2].Value }
$fsWrong = @()
foreach ($p in $EXPECT_PRESENT) { if ($fsSeen[$p] -ne 'PRESENT') { $fsWrong += "$p should be PRESENT, read '$($fsSeen[$p])'" } }
foreach ($p in $EXPECT_ABSENT)  { if ($fsSeen[$p] -ne 'ABSENT')  { $fsWrong += "$p should be ABSENT, read '$($fsSeen[$p])'" } }
if ($fsSeen.Count -lt 4) { Cond 'C16 failsafe artefacts match the record' 'UNKNOWN' "only $($fsSeen.Count) of 4 names were read back" }
elseif ($fsWrong.Count -eq 0) { Cond 'C16 failsafe artefacts match the record' 'YES' 'the three preserved artefacts present, .w6 absent -- no relocation ran' }
else { Cond 'C16 failsafe artefacts match the record' 'NO' ($fsWrong -join '; ') }

# R11, the restart evidence the process-manager counts would have given.
$nodeUps = @([regex]::Matches($O, '(?m)^NODE-UP\|(\d+)\s*$') | ForEach-Object { [int]$_.Groups[1].Value })
$nodeN   = Grab1 $O '(?m)^NODE-UP-COUNT\|(\d+)\s*$'
if ($nodeUps.Count -eq 0) { Cond 'C17 no restart since the fixture writes' 'UNKNOWN' 'no node process elapsed time read back' }
else {
  $minUp = ($nodeUps | Measure-Object -Minimum).Minimum
  $hrs = [math]::Round($minUp / 3600.0, 1)
  if ($minUp -gt 7200) { Cond 'C17 no restart since the fixture writes' 'YES' "$nodeN node processes, the youngest up $hrs hours -- longer ago than the section 37 writes" }
  else { Cond 'C17 no restart since the fixture writes' 'UNKNOWN' "the youngest node process is only $hrs hours old: a restart since the writes cannot be ruled out from elapsed time alone" }
}
Note '   LIMIT: the recorded worker baseline (section 25) is of the form'
Note '   episode-api|online|39 plus episode-worker|online|1, which comes from'
Note '   the process-manager binary this interlock refuses. Restart COUNTS are'
Note '   therefore NOT VERIFIED by this script, in any version. C17 is elapsed'
Note '   time, which is weaker and is not the same claim.'
if ($unit -eq 'NOT-READ') {
  Note '   LIMIT, stated rather than glossed: no transient unit state was read.'
  Note '   The read-only interlock refuses the service-control binaries by name'
  Note '   and that was not loosened for convenience. File absence at all four'
  Note '   reserved names would be evidence about what was written; it is'
  Note '   NOT a reading of a unit. If she wants that reading it needs a'
  Note '   separately reviewed command, not this script.'
}
Head 'WHAT THIS DOES NOT SETTLE'
Note '   * /proc environ records the EXEC-TIME environment only. A variable set'
Note '     by pm2 after exec, or by a later dev.env edit without a restart,'
Note '     appears in dev.env and not in PROC. Read both lines together.'
Note '   * head-object proves the object is there now. It does not prove the'
Note '     browser can fetch the signed URL, nor that the audio decodes.'
Note '   * the still is served as a plain public S3 URL, not a presigned one.'
Note '     If the bucket blocks public reads the picture will not render. That'
Note '     does NOT affect audibility: sceneSource only checks the URL is'
Note '     non-null and beatTimeline reads duration_ms off the clip row.'
Note '   * This script wrote nothing. No row, no object, no gate, no file.'
