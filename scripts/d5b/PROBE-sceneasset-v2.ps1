# ============================================================================
# PROBE-sceneasset-v2.ps1  --  could ONE existing scene asset give the edit a
#                              clock, without inventing anything?
# Windows PowerShell 5.1.  Authorized by Evoni, "Phase 1C Playback Blocker
# Decision" (2026-12-09), Priority 2: a read-only fixture feasibility audit,
# BEFORE proposing a scene-clip insertion.
#
# WHY
#   Draft amendment section 29 established that the approved dialogue
#   placement cannot be heard: beatTimeline derives the edit's duration from
#   edit.sceneClips alone, the synthetic episode has none, so duration is 0,
#   mixPlan's trim drops the placement, and the Play control returns before it
#   starts anything. Section 30 proves offline that ONE scene clip of at least
#   the take's own length clears all three blockers.
#
#   This script answers the half of that proposal which only the database can
#   answer: whether a suitable asset ALREADY EXISTS, in a scope this episode
#   may draw from, with a real media source behind it.
#
# WHAT THE EDITOR WILL ACCEPT, measured from the code at 5cb756789
#   POST /api/v1/episodes/:id/edit/scene-clips  (episodeEditRoutes.js:122,
#   requireAuth + authorize(['ADMIN']) behind the EPISODE_EDIT gate) calls
#   episodeEditService.placeSceneClip, which calls sceneSource. For
#   source_kind 'angle_still' sceneSource requires ALL of:
#     - the angle exists and its deleted_at is null           (404 NOT_FOUND)
#     - its scene set's deleted_at is null                    (404 NOT_FOUND)
#     - a LIVE row in scene_set_episodes links that set to
#       THIS episode                                          (409 ANGLE_NOT_LINKED)
#     - the angle's still_image_url is not null               (409 NO_STILL)
#   and placeSceneClip then requires duration_ms explicitly (for a still there
#   is no source range to derive it from) and refuses source_in_ms or
#   source_out_ms. So the minimum body is exactly:
#     { beat_number, source_kind: 'angle_still', source_id, duration_ms }
#
#   Every one of those four preconditions is a SELECT here. Nothing is placed.
#
# WHAT THIS SCRIPT IS
#   SELECT-only. It sends ONE SSM payload. Every psql statement in that payload
#   is lifted out by the interlock below and must begin with SELECT or WITH;
#   the shell around them is judged separately against an allowlist. It
#   writes nothing, creates nothing, links nothing, uploads nothing and
#   deletes nothing. It does not touch the feature gates, the failsafes, the
#   backups or pm2. It does not place a scene clip: that needs its own yes.
#
# WHAT IT CANNOT DO
#   It cannot tell whether a still image's URL still resolves to an object in
#   S3: nothing in this path reads S3, and neither does the Editor (the same
#   limit section 28 recorded for the dialogue take). A non-null
#   still_image_url is what the ROUTE checks, so it is what is measured here,
#   and it is reported as exactly that and no more.
#
#   If no linked set has a still, that is reported as NONE and the
#   missing-source alternative is printed with its limitations, separately, as
#   Evoni asked -- not blended into the recommendation.
#
# PROHIBITED HERE BY THE SAME AUTHORIZATION
#   No scene-clip insertion, no linking of a set to the episode, no upload, no
#   gate enablement, no window, no .w6 relocation, no Save Draft, no E2, no
#   voice generation, no deployment. AUTHORIZED_TO_RUN in E1-window-v10.ps1
#   stays $false. Phase 1C remains NO-GO.
#
# RUN
#   powershell -ExecutionPolicy Bypass -File scripts\d5b\PROBE-sceneasset-v2.ps1
#
# WHAT CHANGED FROM v1, AND WHY
#   v1 ran clean (Status=Success rc=0) and answered its questions, but it had
#   two defects and one gap, all three found in its own output:
#
#   1. Q6's detail statement died with
#        ERROR: invalid input value for enum enum_scene_angles_generation_status
#      because generation_status is an enum and cannot be coalesced with the
#      string '-'. Fixed with an explicit ::text cast. The STILL-OK count came
#      from a SEPARATE statement that succeeded, so v1's zero was real and not
#      an artefact of the error -- but had the count been non-zero, the rows
#      naming the angles would have been lost.
#
#   2. This episode has NO episode_beat_production rows, so Q10's two
#      coalesce-over-no-rows statements returned nothing, and v1 reported
#      "beat 1 prime_mode UNKNOWN". That was weaker than the evidence allowed:
#      editFrom fills beatDurations and beatModes ONLY from those rows, so no
#      row means no locked length anywhere and modeOf's default of 'required'.
#      Both are now stated as measured facts off BEAT-ROWS=0.
#
#   3. The gap. v1 found SETS-LINKED=0: no scene set is linked to this
#      episode, so STILL-OK, VIDEO-OK and RAW-OK were all 0 and there is no
#      asset the edit route would accept. It counted 5 unlinked sets with
#      stills but did not name them or ask whether any COULD be linked. The
#      link route (PUT /episodes/:id/locations, episodes.js:1687, ADMIN, and
#      NOT behind the EPISODE_EDIT gate) refuses a set belonging to another
#      show (assertUsable) and refuses an accepted episode (409
#      EPISODE_ACCEPTED), and it REPLACES the whole location list. Q9b..Q9e
#      now read all four of those facts.
# ============================================================================

[CmdletBinding()] param(
  [string]$InstanceId = "i-016395bb5f7a51a0b",
  [string]$Region     = "us-east-1",
  [string]$EpisodeId  = "addd05f8-0b80-43a9-a242-d6bcd9522154",
  [string]$ApprovalId = "cee9ba74-e998-4df9-b3d8-7a017f469660",
  [int]   $NeedMs     = 3000
)
$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'

# The placement section 28 measured. This script must leave it untouched, and
# must still find it there when it finishes.
$PLACEMENT_ID = 'f56e0518-9d86-40a1-8239-e3509dbe08fb'
$PLACEMENT_AT = '2026-12-08 23:06:53'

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
# PHASE 1  the one read-only payload
# ===========================================================================
$SQL = @'
set -u
C=/home/ubuntu/.config/episode-dev
if ! test -r "$C/dev.env"; then echo "Q0 UNREADABLE: dev.env is not readable -- nothing was checked"; exit 10; fi
set -a; . "$C/dev.env"; set +a
HH=${DB_HOST:-}; NN=${DB_NAME:-}; UU=${DB_USER:-}; PT=${DB_PORT:-5432}
if test -z "$HH" -o -z "$NN" -o -z "$UU"; then echo "Q0 UNREADABLE: DB_HOST, DB_NAME or DB_USER unset"; exit 10; fi
q() { PGPASSWORD="${DB_PASSWORD:-}" PGCONNECT_TIMEOUT=10 psql -X -Atq -h "$HH" -p "$PT" -U "$UU" -d "$NN" -c "$1" 2>&1; }
PING=$(q "SELECT 1")
if test "x$PING" != "x1"; then echo "Q0 UNREADABLE: psql did not answer -- NOT the same as the rows being absent"; exit 10; fi
EP='__EPISODE__'
AP='__APPROVAL__'
PL='__PLACEMENT__'

echo "Q1 ---- the edit state now: the revision a placement would have to send as If-Match"
echo "STATE-ROWS|$(q "SELECT count(*) FROM episode_edit_state WHERE episode_id='$EP'")"
q "SELECT 'STATE|'||edit_revision::text||'|'||coalesce(updated_by,'(null)')||'|'||to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') FROM episode_edit_state WHERE episode_id='$EP'"

echo "Q2 ---- the placement that must not be disturbed"
echo "DLG-LIVE|$(q "SELECT count(*) FROM timeline_items WHERE episode_id='$EP' AND kind='dialogue_placement' AND deleted_at IS NULL")"
q "SELECT 'DLGROW|'||id::text||'|beat '||coalesce(line_beat::text,'?')||'|line '||coalesce(line_index::text,'?')||'|approval '||coalesce(voice_approval_id::text,'?')||'|'||to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS')||'|'||coalesce(to_char(deleted_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS'),'live') FROM timeline_items WHERE episode_id='$EP' AND kind='dialogue_placement' ORDER BY created_at"
echo "DLG-ANCHOR|$(q "SELECT coalesce(anchor_kind,'?')||'|beat '||coalesce(anchor_beat::text,'-')||'|offset '||coalesce(offset_ms::text,'-') FROM timeline_items WHERE id='$PL'")"

echo "Q3 ---- the approved take's own length: how long the interval has to be"
echo "TAKE-ROWS|$(q "SELECT count(*) FROM line_voice_approvals a JOIN line_voice_candidate_revisions r ON r.id=a.candidate_revision_id JOIN line_voice_candidates c ON c.id=a.candidate_id JOIN voice_source_assets s ON s.id=c.source_asset_id WHERE a.id='$AP'")"
q "SELECT 'TAKE|in '||coalesce(r.in_ms::text,'?')||'|out '||coalesce(r.out_ms::text,'?')||'|source '||coalesce(s.duration_ms::text,'null')||'|beat '||coalesce(a.beat_number::text,'?')||'|line '||coalesce(a.line_index::text,'?')||'|superseded '||coalesce(to_char(a.superseded_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS'),'no') FROM line_voice_approvals a JOIN line_voice_candidate_revisions r ON r.id=a.candidate_revision_id JOIN line_voice_candidates c ON c.id=a.candidate_id JOIN voice_source_assets s ON s.id=c.source_asset_id WHERE a.id='$AP'"
echo "TAKE-LEN|$(q "SELECT (least(r.out_ms, coalesce(s.duration_ms, r.out_ms)) - r.in_ms)::text FROM line_voice_approvals a JOIN line_voice_candidate_revisions r ON r.id=a.candidate_revision_id JOIN line_voice_candidates c ON c.id=a.candidate_id JOIN voice_source_assets s ON s.id=c.source_asset_id WHERE a.id='$AP'")"

echo "Q4 ---- scene clips this episode already has (section 29 expects none)"
echo "CLIPS-LIVE|$(q "SELECT count(*) FROM episode_scene_clips WHERE episode_id='$EP' AND deleted_at IS NULL")"
echo "CLIPS-EVER|$(q "SELECT count(*) FROM episode_scene_clips WHERE episode_id='$EP'")"
q "SELECT 'CLIP|'||id::text||'|beat '||beat_number::text||'|pos '||position::text||'|'||source_kind||'|'||coalesce(duration_ms::text,'?')||'|'||coalesce(to_char(deleted_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS'),'live') FROM episode_scene_clips WHERE episode_id='$EP' ORDER BY beat_number, position"

echo "Q5 ---- scene sets LINKED to this episode: the only scope the route accepts"
echo "SETS-LINKED|$(q "SELECT count(*) FROM scene_set_episodes l JOIN scene_sets s ON s.id=l.scene_set_id WHERE l.episode_id='$EP' AND l.deleted_at IS NULL AND s.deleted_at IS NULL")"
q "SELECT 'SET|'||s.id::text||'|'||s.name||'|angles '||(SELECT count(*) FROM scene_angles a WHERE a.scene_set_id=s.id AND a.deleted_at IS NULL)::text||'|stills '||(SELECT count(*) FROM scene_angles a WHERE a.scene_set_id=s.id AND a.deleted_at IS NULL AND a.still_image_url IS NOT NULL)::text||'|videos '||(SELECT count(*) FROM scene_angles a WHERE a.scene_set_id=s.id AND a.deleted_at IS NULL AND a.video_clip_url IS NOT NULL)::text FROM scene_set_episodes l JOIN scene_sets s ON s.id=l.scene_set_id WHERE l.episode_id='$EP' AND l.deleted_at IS NULL AND s.deleted_at IS NULL ORDER BY s.name"

echo "Q6 ---- the angle_still candidates: every precondition sceneSource checks"
echo "STILL-OK|$(q "SELECT count(*) FROM scene_angles a JOIN scene_sets s ON s.id=a.scene_set_id JOIN scene_set_episodes l ON l.scene_set_id=s.id WHERE l.episode_id='$EP' AND l.deleted_at IS NULL AND s.deleted_at IS NULL AND a.deleted_at IS NULL AND a.still_image_url IS NOT NULL")"
q "SELECT 'STILL|'||a.id::text||'|'||s.name||'|'||coalesce(a.angle_label,a.angle_name)||'|still yes|video '||(a.video_clip_url IS NOT NULL)::text||'|status '||coalesce(a.generation_status::text,'-') FROM scene_angles a JOIN scene_sets s ON s.id=a.scene_set_id JOIN scene_set_episodes l ON l.scene_set_id=s.id WHERE l.episode_id='$EP' AND l.deleted_at IS NULL AND s.deleted_at IS NULL AND a.deleted_at IS NULL AND a.still_image_url IS NOT NULL ORDER BY s.name, a.angle_name"

echo "Q7 ---- angle_video candidates, reported only (they need ffprobe on the box: PRE-1 is still open)"
echo "VIDEO-OK|$(q "SELECT count(*) FROM scene_angles a JOIN scene_sets s ON s.id=a.scene_set_id JOIN scene_set_episodes l ON l.scene_set_id=s.id WHERE l.episode_id='$EP' AND l.deleted_at IS NULL AND s.deleted_at IS NULL AND a.deleted_at IS NULL AND a.video_clip_url IS NOT NULL")"

echo "Q8 ---- raw_clip candidates: Lala's or a guest's takes on this episode with a measured length"
echo "RAW-OK|$(q "SELECT count(*) FROM episode_raw_clips WHERE episode_id='$EP' AND deleted_at IS NULL AND performer IN ('lala','guest') AND duration_seconds > 0")"
q "SELECT 'RAW|'||id::text||'|'||performer||'|'||coalesce(label,original_filename,'(unnamed)')||'|'||coalesce(round(duration_seconds*1000)::text,'?')||' ms' FROM episode_raw_clips WHERE episode_id='$EP' AND deleted_at IS NULL AND performer IN ('lala','guest') AND duration_seconds > 0 ORDER BY created_at"

echo "Q9 ---- sets NOT linked to this episode that do have stills (linking is a write: reported only)"
echo "SETS-UNLINKED-WITH-STILLS|$(q "SELECT count(DISTINCT s.id) FROM scene_sets s JOIN scene_angles a ON a.scene_set_id=s.id WHERE s.deleted_at IS NULL AND a.deleted_at IS NULL AND a.still_image_url IS NOT NULL AND NOT EXISTS (SELECT 1 FROM scene_set_episodes l WHERE l.scene_set_id=s.id AND l.episode_id='$EP' AND l.deleted_at IS NULL)")"

echo "Q9b --- this episode's show and whether its locations may be saved at all"
q "SELECT 'EPISODE|'||coalesce(show_id::text,'(null)')||'|'||coalesce(evaluation_status,'(null)')||'|'||coalesce(episode_number::text,'?') FROM episodes WHERE id='$EP' AND deleted_at IS NULL"

echo "Q9c --- every unlinked set with a still, and whether assertUsable would accept it"
q "SELECT 'CAND|'||s.id::text||'|'||s.name||'|show '||coalesce(s.show_id::text,'(null: any show)')||'|type '||coalesce(s.scene_type::text,'-')||'|stills '||(SELECT count(*) FROM scene_angles a2 WHERE a2.scene_set_id=s.id AND a2.deleted_at IS NULL AND a2.still_image_url IS NOT NULL)::text||'|usable '||(s.show_id IS NULL OR s.show_id = (SELECT e.show_id FROM episodes e WHERE e.id='$EP'))::text FROM scene_sets s WHERE s.deleted_at IS NULL AND EXISTS (SELECT 1 FROM scene_angles a3 WHERE a3.scene_set_id=s.id AND a3.deleted_at IS NULL AND a3.still_image_url IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM scene_set_episodes l WHERE l.scene_set_id=s.id AND l.episode_id='$EP' AND l.deleted_at IS NULL) ORDER BY s.name"

echo "Q9d --- the still-bearing angles inside those sets, so one can be named"
q "SELECT 'CANDANGLE|'||s.id::text||'|'||s.name||'|'||a.id::text||'|'||coalesce(a.angle_label,a.angle_name)||'|status '||coalesce(a.generation_status::text,'-') FROM scene_angles a JOIN scene_sets s ON s.id=a.scene_set_id WHERE s.deleted_at IS NULL AND a.deleted_at IS NULL AND a.still_image_url IS NOT NULL AND (s.show_id IS NULL OR s.show_id = (SELECT e.show_id FROM episodes e WHERE e.id='$EP')) AND NOT EXISTS (SELECT 1 FROM scene_set_episodes l WHERE l.scene_set_id=s.id AND l.episode_id='$EP' AND l.deleted_at IS NULL) ORDER BY s.name, a.angle_name"

echo "Q9e --- every live location this episode has now, so a locations save would lose nothing"
echo "LOC-LIVE|$(q "SELECT count(*) FROM scene_set_episodes WHERE episode_id='$EP' AND deleted_at IS NULL")"
q "SELECT 'LOC|'||l.id::text||'|'||coalesce(l.role,'?')||'|'||coalesce(l.role_name,'-')||'|'||coalesce(s.name,'(set gone)') FROM scene_set_episodes l LEFT JOIN scene_sets s ON s.id=l.scene_set_id WHERE l.episode_id='$EP' AND l.deleted_at IS NULL ORDER BY l.sort_order"

echo "Q10 --- beat 1's production row: its locked length, and whether Prime is required there"
q "SELECT 'BEAT|'||beat_number::text||'|'||coalesce(prime_mode,'(null)')||'|locked '||coalesce(duration_ms::text,'none')||'|by '||coalesce(set_by,'(null)') FROM episode_beat_production WHERE episode_id='$EP' ORDER BY beat_number"
echo "BEAT-ROWS|$(q "SELECT count(*) FROM episode_beat_production WHERE episode_id='$EP'")"
echo "BEAT1-LOCK|$(q "SELECT coalesce(duration_ms::text,'none') FROM episode_beat_production WHERE episode_id='$EP' AND beat_number=1")"
echo "BEAT1-MODE|$(q "SELECT coalesce(prime_mode,'(null)') FROM episode_beat_production WHERE episode_id='$EP' AND beat_number=1")"

echo "Q11 --- the live schema of episode_scene_clips: which fields the row itself demands"
q "SELECT 'COL|'||column_name||'|'||data_type||'|null '||is_nullable||'|default '||coalesce(column_default,'-') FROM information_schema.columns WHERE table_name='episode_scene_clips' ORDER BY ordinal_position"

echo "Q12 --- the one-placement rule, still in force"
q "SELECT 'IDX|'||indexname FROM pg_indexes WHERE tablename='timeline_items' ORDER BY indexname"

echo "PROBE-DONE"
'@

$payload = $SQL.Replace('__EPISODE__', $EpisodeId).Replace('__APPROVAL__', $ApprovalId).Replace('__PLACEMENT__', $PLACEMENT_ID)
foreach ($ph in @('__EPISODE__','__APPROVAL__','__PLACEMENT__')) {
  if ($payload.Contains($ph)) { Die "the placeholder $ph was not substituted: refusing to send the payload" }
}
$r = Ssm 'read the scene assets, the beat row, the schema and the placement' $payload
if ($r.Status -ne 'Success' -or $r.Code -ne 0) { Die "the read did not complete: Status=$($r.Status) rc=$($r.Code)" }
if ($r.Out -notmatch '(?m)^PROBE-DONE$') { Die 'the payload did not reach its end marker: the answers below would be partial' }
if ($r.Out -match '(?m)^Q0 UNREADABLE') { Die 'the database could not be read; this is NOT the same as the rows being absent' }
Step 'the read completed'
$O = [string]$r.Out

# ===========================================================================
# PHASE 2  the answers, each measured or declared UNKNOWN
# ===========================================================================
Head 'ANSWERS'

$stateRows = Grab1 $O '(?m)^STATE-ROWS\|(\d+)\s*$'
$rev       = Grab1 $O '(?m)^STATE\|(\d+)\|'
$dlgLive   = Grab1 $O '(?m)^DLG-LIVE\|(\d+)\s*$'
$clipsLive = Grab1 $O '(?m)^CLIPS-LIVE\|(\d+)\s*$'
$clipsEver = Grab1 $O '(?m)^CLIPS-EVER\|(\d+)\s*$'
$setsLink  = Grab1 $O '(?m)^SETS-LINKED\|(\d+)\s*$'
$stillOk   = Grab1 $O '(?m)^STILL-OK\|(\d+)\s*$'
$videoOk   = Grab1 $O '(?m)^VIDEO-OK\|(\d+)\s*$'
$rawOk     = Grab1 $O '(?m)^RAW-OK\|(\d+)\s*$'
$unlinked  = Grab1 $O '(?m)^SETS-UNLINKED-WITH-STILLS\|(\d+)\s*$'
$beatRows  = Grab1 $O '(?m)^BEAT-ROWS\|(\d+)\s*$'
$beat1Lock = Grab1 $O '(?m)^BEAT1-LOCK\|(\S*)\s*$'
$beat1Mode = Grab1 $O '(?m)^BEAT1-MODE\|(\S*)\s*$'
$takeLine  = Grab1 $O '(?m)^TAKE\|(.+)$'
$takeRows  = Grab1 $O '(?m)^TAKE-ROWS\|(\d+)\s*$'
$takeLen   = Grab1 $O '(?m)^TAKE-LEN\|(\d+)\s*$'
$stills    = GrabAll $O '(?m)^STILL\|(.+)$'
$epRow     = Grab1   $O '(?m)^EPISODE\|(.+)$'
$locLive   = Grab1   $O '(?m)^LOC-LIVE\|(\d+)\s*$'
$cands     = GrabAll $O '(?m)^CAND\|(.+)$'
$candAng   = GrabAll $O '(?m)^CANDANGLE\|(.+)$'
$locs      = GrabAll $O '(?m)^LOC\|(.+)$'
$usable    = @($cands | Where-Object { $_ -match '\|usable t$' })

# --- the placement, first: nothing below matters if it moved ---------------
$dlgRows = GrabAll $O '(?m)^DLGROW\|(.+)$'
$mine = @($dlgRows | Where-Object { $_ -like "$PLACEMENT_ID*" })
if ($mine.Count -ne 1) {
  Cond 'the section 28 placement is the one row for its id' 'UNKNOWN' "expected 1 row for $PLACEMENT_ID, read $($mine.Count)"
} elseif ($mine[0] -notmatch [regex]::Escape($PLACEMENT_AT)) {
  Cond 'the section 28 placement is unchanged' 'UNKNOWN' "its created_at is not $PLACEMENT_AT -- read: $($mine[0])"
} elseif ($mine[0] -notmatch '\|live\s*$') {
  Cond 'the section 28 placement is still live' 'UNKNOWN' "it is soft-deleted: $($mine[0])"
} else {
  Cond 'the section 28 placement is live and unchanged' 'YES' $mine[0]
}
if (Measured $dlgLive) {
  if ([int]$dlgLive -eq 1) { Cond 'exactly one live dialogue placement' 'YES' '1' }
  else { Cond 'exactly one live dialogue placement' 'UNKNOWN' "read $dlgLive" }
} else { Cond 'exactly one live dialogue placement' 'UNKNOWN' 'not measured' }

# --- 1. is there a reusable existing scene asset? -------------------------
Head '1. a suitable existing scene asset'
if (-not (Measured $setsLink)) {
  Cond 'scene sets linked to this episode' 'UNKNOWN' 'not measured'
} elseif ([int]$setsLink -eq 0) {
  Cond 'scene sets linked to this episode' 'NONE' '0 -- the route would answer 409 ANGLE_NOT_LINKED for every angle'
} else {
  Cond 'scene sets linked to this episode' 'FOUND' "$setsLink"
}
if (-not (Measured $stillOk)) {
  Cond 'angle_still candidates passing every precondition' 'UNKNOWN' 'not measured'
} elseif ([int]$stillOk -eq 0) {
  Cond 'angle_still candidates passing every precondition' 'NONE' '0'
} else {
  Cond 'angle_still candidates passing every precondition' 'FOUND' "$stillOk"
  foreach ($s in $stills) { Note "        $s" }
}
if (Measured $videoOk) { Cond 'angle_video candidates (NOT recommended: need ffprobe)' 'READ' "$videoOk" }
if (Measured $rawOk)   { Cond 'raw_clip candidates (Lala or guest, measured length)'   'READ' "$rawOk" }

# --- 2. scope and media source --------------------------------------------
Head '2. scope and media source'
Note '   The scope the route enforces is scene_set_episodes: a LIVE link row from'
Note '   the angle''s set to THIS episode. Q6 counts only angles that satisfy it,'
Note '   so a non-zero STILL-OK above IS the scope check, already applied.'
Note '   The media source checked is still_image_url being non-null, which is'
Note '   exactly what sceneSource checks. NOTHING here reads S3: a non-null URL'
Note '   is not proof the object exists. That limit is the same one section 28'
Note '   recorded for the dialogue take, and this script does not narrow it.'
if ((Measured $unlinked) -and [int]$unlinked -gt 0) {
  Note ''
  Note "   $unlinked scene set(s) with stills are NOT linked to this episode."
  Note '   Linking one is a write to scene_set_episodes and is NOT authorized'
  Note '   here. It is recorded only so the option is visible.'
}

Head '2b. if nothing is linked: which set COULD be, and by which route'
if (Measured $epRow) { Note "   this episode: show|status|number = $epRow" }
if ($epRow -match '\|accepted\|') {
  Cond 'this episode may have its locations saved' 'NO' 'evaluation_status is accepted: PUT /locations answers 409 EPISODE_ACCEPTED'
} elseif (Measured $epRow) {
  Cond 'this episode may have its locations saved' 'YES' 'evaluation_status is not accepted'
} else {
  Cond 'this episode may have its locations saved' 'UNKNOWN' 'the episode row was not read'
}
if (Measured $locLive) {
  if ([int]$locLive -eq 0) {
    Cond 'a locations save would lose nothing' 'YES' '0 live locations: the save replaces an empty list'
  } else {
    Cond 'a locations save would REPLACE these locations' 'NO' "$locLive live location(s) -- saveEpisodeLocations soft-deletes every link not resent, so all $locLive must be resent"
    foreach ($l in $locs) { Note "        $l" }
  }
} else {
  Cond 'a locations save would lose nothing' 'UNKNOWN' 'not measured'
}
if ($usable.Count -gt 0) {
  Cond 'unlinked sets assertUsable would accept' 'FOUND' "$($usable.Count) of $($cands.Count) candidate set(s)"
  foreach ($c in $usable) { Note "        $c" }
  if ($candAng.Count -gt 0) {
    Note '   their still-bearing angles:'
    foreach ($a in $candAng) { Note "        $a" }
  }
} elseif ($cands.Count -gt 0) {
  Cond 'unlinked sets assertUsable would accept' 'NONE' "$($cands.Count) set(s) have stills but all belong to another show"
  foreach ($c in $cands) { Note "        $c" }
} else {
  Cond 'unlinked sets assertUsable would accept' 'NONE' 'no live set anywhere has a still image'
}

# --- 3. the minimum fields ------------------------------------------------
Head '3. the minimum scene-clip fields the current Editor requires'
Note '   Route: POST /api/v1/episodes/:id/edit/scene-clips'
Note '          requireAuth + authorize([ADMIN]), behind the EPISODE_EDIT gate'
Note '          (episodeEditRoutes.js:122 and :57), If-Match the edit revision.'
Note '   Body:  beat_number    1..14          (beatOf)'
Note '          source_kind    angle_still'
Note '          source_id      the scene_angles id chosen above'
Note "          duration_ms    at least the take's length (required for a still:"
Note '                                         there is no source range to derive it'
Note '                                         from). Q3 above measured it.'
Note '   Refused for a still: source_in_ms, source_out_ms (400 BAD_RANGE).'
Note '   Optional: position or index; omitted, the clip goes last in the beat.'
Note '   Q11 above printed the live column list: the schema''s own account of'
Note '   which fields the row demands.'

# --- 4. would the placement survive? --------------------------------------
Head '4. would one clip preserve the placement, and how long must it be?'
if (Measured $takeLine) { Note "   the approved take: $takeLine" }
# The length is MEASURED, not assumed. $NeedMs is only the fallback for a
# report where the take could not be read, and is labelled as such.
$need = $NeedMs
$needSrc = "the -NeedMs default ($NeedMs ms): THE TAKE WAS NOT READ"
if ((Measured $takeRows) -and [int]$takeRows -eq 1 -and (Measured $takeLen) -and [int]$takeLen -gt 0) {
  $need = [int]$takeLen
  $needSrc = "measured from the approval: $takeLen ms"
  Cond 'the length the clip must cover' 'READ' $needSrc
} else {
  Cond 'the length the clip must cover' 'UNKNOWN' $needSrc
}
Note '   Proved offline against the shipped modules (section 30: 36 tests, 12'
Note '   mutations all caught): with one clip of at least the take''s length the'
Note '   placement survives mixPlan''s trim whole, Play starts, the playhead'
Note '   crosses the interval, and the approved URL reaches an audio element.'
Note '   Below the take''s length the placement is TRUNCATED, not dropped, and'
Note '   dialogue_beyond_edit keeps blocking.'
if ((Measured $beatRows) -and [int]$beatRows -eq 0) {
  # No row at all is not an unmeasured fact: lockedLength reads
  # edit.beatDurations, which editFrom fills ONLY from beat_production rows,
  # so with none there is no locked length anywhere and the clip lasts its
  # own duration_ms. v1 reported this as UNKNOWN, which was weaker than the
  # evidence allowed.
  Cond 'beat 1 has no locked length (no beat_production row at all)' 'YES' "a clip of $need ms would last $need ms"
} elseif (-not (Measured $beat1Lock)) {
  Cond 'beat 1 has no locked length that would cut the clip' 'UNKNOWN' 'not measured'
} elseif ($beat1Lock -eq 'none') {
  Cond 'beat 1 has no locked length' 'YES' "a clip of $need ms would last $need ms"
} elseif ([int]$beat1Lock -ge $need) {
  Cond 'beat 1 is locked, but long enough' 'YES' "locked $beat1Lock ms, need $need ms"
} else {
  Cond 'beat 1 is locked SHORTER than the take' 'NO' "locked $beat1Lock ms, need $need ms -- a clip of any length would be cut to $beat1Lock ms and the placement would stay truncated"
}

# --- 5. side effects ------------------------------------------------------
Head '5. what else the insertion would touch'
Note '   Measured from the code: placeSceneClip runs inside withEdit, whose only'
Note '   other write advances episode_edit_state.edit_revision by exactly one and'
Note '   stamps updated_by and updated_at on that one row. Nothing else in the'
Note '   edit moves.'
Note ''
Note '   Script revisions:  episode_scene_clips and sceneClips appear in NO'
Note '                      service but episodeEditService.js. A scene clip is'
Note '                      not script content, and no script revision moves.'
Note '   Take eligibility:  voice approvals are pinned to the script revision,'
Note '                      the script seq and the line context hash. None of'
Note '                      the three reads the edit, so a scene clip cannot'
Note '                      change a take''s state.'
Note '   Approval validity: unchanged, for the same reason.'
Note '   Findings:          dialogue_beyond_edit clears, and one scene_missing'
Note '                      clears -- but giving beat 1 a length CREATES'
Note '                      prime_footage_missing unless beat 1 is gameplay_only.'
if ((Measured $beatRows) -and [int]$beatRows -eq 0) {
  # modeOf's default, with no row to say otherwise, is 'required'.
  Cond 'beat 1 prime_mode (no row: modeOf defaults)' 'FOUND' 'required -- so 15/1 becomes 14 blocking / 0 warnings'
} elseif (Measured $beat1Mode) {
  if ($beat1Mode -eq 'gameplay_only') {
    Cond 'beat 1 prime_mode' 'FOUND' 'gameplay_only -- no new blocking finding: 15/1 becomes 13 blocking / 0 warnings'
  } else {
    Cond 'beat 1 prime_mode' 'FOUND' "$beat1Mode -- Prime is required there, so 15/1 becomes 14 blocking / 0 warnings"
  }
} else {
  Cond 'beat 1 prime_mode' 'UNKNOWN' 'not measured'
}
Note '   Findings do not gate playback: usePreviewPlayback receives only'
Note '   duration, playhead, setPlayhead, soundsAt, masterVolume and onFailed.'
Note '   They do gate Save Draft and the render, neither of which is authorized.'

# --- 6. the route, and the state a placement would need -------------------
Head '6. the exact authorized route, and the revision it would send'
Note "   POST /api/v1/episodes/$EpisodeId/edit/scene-clips"
if ((Measured $stateRows) -and [int]$stateRows -eq 1 -and (Measured $rev)) {
  Cond 'the edit revision a placement would send as If-Match' 'READ' "$rev (it would become $([int]$rev + 1))"
} else {
  Cond 'the edit revision a placement would send as If-Match' 'UNKNOWN' "STATE-ROWS=$stateRows"
}
if ((Measured $clipsLive) -and (Measured $clipsEver)) {
  if ([int]$clipsLive -eq 0) {
    Cond 'the episode has no live scene clip (section 29 premise)' 'YES' "live $clipsLive, ever $clipsEver"
  } else {
    Cond 'the episode has no live scene clip' 'NO' "live $clipsLive -- section 29's premise no longer holds: STOP and re-read"
  }
} else {
  Cond 'the episode has no live scene clip' 'UNKNOWN' 'not measured'
}

# --- 7. the missing-source alternative, kept separate ---------------------
Head '7. the missing-source alternative, and why it is NOT recommended'
Note '   A clip whose source_id named nothing would still give the edit a clock:'
Note '   beatTimeline reads duration_ms from the clip row and never resolves the'
Note '   source, and framePlan yields a null url with the name "Missing angle"'
Note '   rather than throwing. The dialogue would be heard over a blank picture.'
Note ''
Note '   But the authorized route REFUSES it. sceneSource answers 404 NOT_FOUND'
Note '   for an unknown angle, 409 ANGLE_NOT_LINKED for one outside this'
Note '   episode''s sets, and 409 NO_STILL for one with no still image. There is'
Note '   no request body that places a sourceless clip through the Editor.'
Note ''
Note '   So the option exists ONLY as a direct INSERT into episode_scene_clips,'
Note '   which would bypass the route, the ADMIN check, the edit lock and the'
Note '   revision bump, and would leave a row no UI created. That is a write to'
Note '   production outside every authorized path in this programme.'
Note '   Recorded as asked, with its limitations. NOT recommended, and NOT'
Note '   authorized by anything in this session.'

Head 'END'
Note 'This script wrote nothing. No clip was placed, no set was linked, no file'
Note 'was uploaded, no gate was touched. AUTHORIZED_TO_RUN stays false and'
Note 'Phase 1C remains NO-GO.'
Step 'probe complete'
