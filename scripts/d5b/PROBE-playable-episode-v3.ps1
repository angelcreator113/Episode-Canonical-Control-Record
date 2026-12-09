# ============================================================================
# PROBE-playable-episode-v3.ps1  --  is there ALREADY an episode whose data
#                                    supports audible playback, with no write?
# Windows PowerShell 5.1.  Continues the read-only fixture feasibility audit
# authorized by Evoni, "Phase 1C Playback Blocker Decision" (2026-12-09).
#
# WHY THIS EXISTS
#   v1 and v2 answered their question and closed the door they were asked
#   about. Draft section 31: no scene set is linked to the synthetic episode,
#   and v2 then measured that all five live sets holding a still image belong
#   to show 9bd0655f, while the episode is on show 7ddd08ce. assertUsable
#   refuses a non-event set from another show, so there is NO reusable asset
#   on any authorized path for THAT episode.
#
#   Every remaining route for that episode CREATES something -- a scene set, an
#   angle, a still image -- or abuses the event role, which is exempt from the
#   show check (episodeLocationsService.js:99) and would rewrite the episode's
#   event Place. Both are larger than the authorization covers.
#
#   So this script asks the cheaper question first, and it is a question no
#   one has asked yet: does some OTHER episode already hold a live scene clip
#   AND a live dialogue placement? If one does, audible playback needs no
#   fixture change at all -- only a window, and the Play control.
#
# WHAT IT READS
#   1. Episodes with at least one live scene clip AND at least one live
#      dialogue placement: the ideal case, where nothing need be written.
#   2. For each, every ingredient needed to reconstruct the edit offline with
#      the shipped modules: the scene clips, the beat production rows, the
#      placements with their anchors, and each named take's trim. The
#      prediction is then made by editTimeline and mixPlan themselves, not by
#      this script's guesswork.
#   3. Episodes with clips but no placement: the fallback, where one placement
#      would be needed -- the same write class already made once (section 28).
#   4. Live scene sets belonging to the SYNTHETIC episode's own show, with and
#      without stills, to size the option of adding a still to a set that is
#      already in scope rather than creating a set.
#
# WHAT THIS SCRIPT IS
#   SELECT-only. ONE SSM payload. Every psql statement is lifted out by the
#   interlock below and must begin with SELECT or WITH; the shell around them
#   is judged separately against an allowlist. It writes nothing, creates
#   nothing, links nothing and deletes nothing. It does not touch the feature
#   gates, the failsafes, the backups or pm2.
#
# WHAT IT CANNOT DO
#   It cannot confirm any URL still resolves to an object in S3: nothing in
#   this path reads S3, and neither does the Editor. It reads what the ROUTES
#   check and reports exactly that.
#
#   It cannot tell whether an episode it finds is synthetic or real production
#   content. It reports the show, the number and the status so Evoni can
#   decide; it never recommends acting on an episode on its own judgement.
#
# PROHIBITED HERE BY THE SAME AUTHORIZATION
#   No placement, no linking, no upload, no gate enablement, no window, no
#   .w6 relocation, no Save Draft, no E2, no voice generation, no deployment.
#   AUTHORIZED_TO_RUN in E1-window-v10.ps1 stays $false. Phase 1C remains
#   NO-GO.
#
# RUN
#   powershell -ExecutionPolicy Bypass -File scripts\d5b\PROBE-playable-episode-v3.ps1
# ============================================================================

[CmdletBinding()] param(
  [string]$InstanceId = "i-016395bb5f7a51a0b",
  [string]$Region     = "us-east-1",
  [string]$EpisodeId  = "addd05f8-0b80-43a9-a242-d6bcd9522154"
)
$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'

# The placement section 28 measured, on the synthetic episode. Untouched here.
$PLACEMENT_ID = 'f56e0518-9d86-40a1-8239-e3509dbe08fb'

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
if ($EpisodeId -notmatch '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') {
  Die "the episode id is not a uuid: $EpisodeId"
}
$who = (aws sts get-caller-identity --query "[Account,Arn]" --output text)
if ($who -is [array]) { $who = ($who -join "`t") }
Note "   caller: $who"
$ping = (aws ssm describe-instance-information --region $Region `
          --filters "Key=InstanceIds,Values=$InstanceId" `
          --query "InstanceInformationList[0].[InstanceId,PingStatus,AgentVersion]" --output text)
if ($ping -is [array]) { $ping = ($ping -join "`t") }
Note "   ssm: $ping"
if ([string]$ping -notmatch 'Online') { Die "the SSM agent is not Online: $ping" }
Note "   the synthetic episode, for the own-show question only: $EpisodeId"
Note "   its placement $PLACEMENT_ID is not read for change and not touched"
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

echo "R1 ---- how many episodes hold a live scene clip at all, and how many hold a live placement"
echo "ANY-CLIPS|$(q "SELECT count(DISTINCT episode_id) FROM episode_scene_clips WHERE deleted_at IS NULL")"
echo "ANY-PLACE|$(q "SELECT count(DISTINCT episode_id) FROM timeline_items WHERE kind='dialogue_placement' AND deleted_at IS NULL")"

echo "R2 ---- the ideal case: episodes holding BOTH, which would need no write at all"
echo "EP-BOTH|$(q "SELECT count(*) FROM (SELECT c.episode_id FROM episode_scene_clips c WHERE c.deleted_at IS NULL AND EXISTS (SELECT 1 FROM timeline_items i WHERE i.episode_id=c.episode_id AND i.kind='dialogue_placement' AND i.deleted_at IS NULL) GROUP BY c.episode_id) z")"
q "SELECT 'EPB|'||e.id::text||'|show '||coalesce(e.show_id::text,'(null)')||'|ep '||coalesce(e.episode_number::text,'?')||'|'||coalesce(e.evaluation_status,'(null)')||'|clips '||(SELECT count(*) FROM episode_scene_clips c WHERE c.episode_id=e.id AND c.deleted_at IS NULL)::text||'|places '||(SELECT count(*) FROM timeline_items i WHERE i.episode_id=e.id AND i.kind='dialogue_placement' AND i.deleted_at IS NULL)::text||'|clipms '||coalesce((SELECT sum(c.duration_ms) FROM episode_scene_clips c WHERE c.episode_id=e.id AND c.deleted_at IS NULL)::text,'0') FROM episodes e WHERE e.deleted_at IS NULL AND EXISTS (SELECT 1 FROM episode_scene_clips c WHERE c.episode_id=e.id AND c.deleted_at IS NULL) AND EXISTS (SELECT 1 FROM timeline_items i WHERE i.episode_id=e.id AND i.kind='dialogue_placement' AND i.deleted_at IS NULL) ORDER BY e.episode_number"

echo "R3 ---- every ingredient of those episodes' edits, so the shipped modules can judge them offline"
q "SELECT 'CLIPROW|'||c.episode_id::text||'|beat '||c.beat_number::text||'|pos '||c.position::text||'|'||c.source_kind||'|dur '||c.duration_ms::text||'|in '||coalesce(c.source_in_ms::text,'-')||'|out '||coalesce(c.source_out_ms::text,'-')||'|srcdur '||coalesce(c.source_duration_ms::text,'-') FROM episode_scene_clips c WHERE c.deleted_at IS NULL AND EXISTS (SELECT 1 FROM timeline_items i WHERE i.episode_id=c.episode_id AND i.kind='dialogue_placement' AND i.deleted_at IS NULL) ORDER BY c.episode_id, c.beat_number, c.position"
q "SELECT 'BEATROW|'||b.episode_id::text||'|beat '||b.beat_number::text||'|'||coalesce(b.prime_mode,'(null)')||'|held '||coalesce(b.duration_ms::text,'none') FROM episode_beat_production b WHERE b.episode_id IN (SELECT DISTINCT c.episode_id FROM episode_scene_clips c WHERE c.deleted_at IS NULL AND EXISTS (SELECT 1 FROM timeline_items i WHERE i.episode_id=c.episode_id AND i.kind='dialogue_placement' AND i.deleted_at IS NULL)) ORDER BY b.episode_id, b.beat_number"
q "SELECT 'PLACEROW|'||i.episode_id::text||'|'||i.id::text||'|beat '||coalesce(i.line_beat::text,'?')||'|line '||coalesce(i.line_index::text,'?')||'|appr '||coalesce(i.voice_approval_id::text,'?')||'|'||coalesce(i.anchor_kind,'?')||'|abeat '||coalesce(i.anchor_beat::text,'-')||'|off '||coalesce(i.offset_ms::text,'0') FROM timeline_items i WHERE i.kind='dialogue_placement' AND i.deleted_at IS NULL AND EXISTS (SELECT 1 FROM episode_scene_clips c WHERE c.episode_id=i.episode_id AND c.deleted_at IS NULL) ORDER BY i.episode_id, i.line_beat, i.line_index"
q "SELECT 'TAKEROW|'||i.episode_id::text||'|'||a.id::text||'|in '||coalesce(r.in_ms::text,'?')||'|out '||coalesce(r.out_ms::text,'?')||'|srcdur '||coalesce(s.duration_ms::text,'null')||'|abeat '||coalesce(a.beat_number::text,'?')||'|aline '||coalesce(a.line_index::text,'?')||'|assoc '||coalesce(a.association_id::text,'?')||'|superseded '||(a.superseded_at IS NOT NULL)::text||'|haskey '||(s.s3_key IS NOT NULL)::text FROM timeline_items i JOIN line_voice_approvals a ON a.id=i.voice_approval_id JOIN line_voice_candidate_revisions r ON r.id=a.candidate_revision_id JOIN line_voice_candidates c2 ON c2.id=a.candidate_id JOIN voice_source_assets s ON s.id=c2.source_asset_id WHERE i.kind='dialogue_placement' AND i.deleted_at IS NULL AND EXISTS (SELECT 1 FROM episode_scene_clips c WHERE c.episode_id=i.episode_id AND c.deleted_at IS NULL) ORDER BY i.episode_id"

echo "R4 ---- the fallback: episodes with clips but no live placement"
echo "EP-CLIPS-ONLY|$(q "SELECT count(DISTINCT c.episode_id) FROM episode_scene_clips c WHERE c.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM timeline_items i WHERE i.episode_id=c.episode_id AND i.kind='dialogue_placement' AND i.deleted_at IS NULL)")"
q "SELECT 'EPC|'||e.id::text||'|show '||coalesce(e.show_id::text,'(null)')||'|ep '||coalesce(e.episode_number::text,'?')||'|'||coalesce(e.evaluation_status,'(null)')||'|clips '||(SELECT count(*) FROM episode_scene_clips c WHERE c.episode_id=e.id AND c.deleted_at IS NULL)::text||'|clipms '||coalesce((SELECT sum(c.duration_ms) FROM episode_scene_clips c WHERE c.episode_id=e.id AND c.deleted_at IS NULL)::text,'0')||'|approvals '||(SELECT count(*) FROM line_voice_approvals a WHERE a.episode_id=e.id AND a.superseded_at IS NULL)::text FROM episodes e WHERE e.deleted_at IS NULL AND EXISTS (SELECT 1 FROM episode_scene_clips c WHERE c.episode_id=e.id AND c.deleted_at IS NULL) AND NOT EXISTS (SELECT 1 FROM timeline_items i WHERE i.episode_id=e.id AND i.kind='dialogue_placement' AND i.deleted_at IS NULL) ORDER BY e.episode_number"

echo "R5 ---- the synthetic episode's OWN show: sets already in scope, with and without stills"
echo "OWN-SHOW|$(q "SELECT coalesce(show_id::text,'(null)') FROM episodes WHERE id='$EP'")"
echo "OWN-SETS|$(q "SELECT count(*) FROM scene_sets s WHERE s.deleted_at IS NULL AND s.show_id = (SELECT e.show_id FROM episodes e WHERE e.id='$EP')")"
q "SELECT 'OWNSET|'||s.id::text||'|'||s.name||'|type '||coalesce(s.scene_type::text,'-')||'|angles '||(SELECT count(*) FROM scene_angles a WHERE a.scene_set_id=s.id AND a.deleted_at IS NULL)::text||'|stills '||(SELECT count(*) FROM scene_angles a WHERE a.scene_set_id=s.id AND a.deleted_at IS NULL AND a.still_image_url IS NOT NULL)::text||'|linked '||(EXISTS (SELECT 1 FROM scene_set_episodes l WHERE l.scene_set_id=s.id AND l.episode_id='$EP' AND l.deleted_at IS NULL))::text FROM scene_sets s WHERE s.deleted_at IS NULL AND s.show_id = (SELECT e.show_id FROM episodes e WHERE e.id='$EP') ORDER BY s.name"

echo "R6 ---- sets with NO show at all, which assertUsable accepts for any show"
echo "NULL-SHOW-SETS|$(q "SELECT count(*) FROM scene_sets WHERE deleted_at IS NULL AND show_id IS NULL")"
q "SELECT 'NULLSET|'||s.id::text||'|'||s.name||'|stills '||(SELECT count(*) FROM scene_angles a WHERE a.scene_set_id=s.id AND a.deleted_at IS NULL AND a.still_image_url IS NOT NULL)::text FROM scene_sets s WHERE s.deleted_at IS NULL AND s.show_id IS NULL ORDER BY s.name"

echo "R7 ---- the synthetic episode's placement, confirmed untouched by this read"
q "SELECT 'MINE|'||id::text||'|'||coalesce(to_char(deleted_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS'),'live')||'|'||to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') FROM timeline_items WHERE id='__PLACEMENT__'"

echo "PROBE3-DONE"
'@

$payload = $SQL.Replace('__EPISODE__', $EpisodeId).Replace('__PLACEMENT__', $PLACEMENT_ID)
foreach ($ph in @('__EPISODE__','__PLACEMENT__')) {
  if ($payload.Contains($ph)) { Die "the placeholder $ph was not substituted: refusing to send the payload" }
}
$r = Ssm 'look for an episode whose data already supports playback' $payload
if ($r.Status -ne 'Success' -or $r.Code -ne 0) { Die "the read did not complete: Status=$($r.Status) rc=$($r.Code)" }
if ($r.Out -notmatch '(?m)^PROBE3-DONE$') { Die 'the payload did not reach its end marker: the answers below would be partial' }
if ($r.Out -match '(?m)^Q0 UNREADABLE') { Die 'the database could not be read; this is NOT the same as the rows being absent' }
Step 'the read completed'
$O = [string]$r.Out

# ===========================================================================
# PHASE 2  the answers
# ===========================================================================
Head 'ANSWERS'

$anyClips = Grab1 $O '(?m)^ANY-CLIPS\|(\d+)\s*$'
$anyPlace = Grab1 $O '(?m)^ANY-PLACE\|(\d+)\s*$'
$epBoth   = Grab1 $O '(?m)^EP-BOTH\|(\d+)\s*$'
$epcOnly  = Grab1 $O '(?m)^EP-CLIPS-ONLY\|(\d+)\s*$'
$ownShow  = Grab1 $O '(?m)^OWN-SHOW\|(\S+)\s*$'
$ownSets  = Grab1 $O '(?m)^OWN-SETS\|(\d+)\s*$'
$nullSets = Grab1 $O '(?m)^NULL-SHOW-SETS\|(\d+)\s*$'
$both     = GrabAll $O '(?m)^EPB\|(.+)$'
$clipRows = GrabAll $O '(?m)^CLIPROW\|(.+)$'
$beatRows = GrabAll $O '(?m)^BEATROW\|(.+)$'
$placeRow = GrabAll $O '(?m)^PLACEROW\|(.+)$'
$takeRows = GrabAll $O '(?m)^TAKEROW\|(.+)$'
$clipOnly = GrabAll $O '(?m)^EPC\|(.+)$'
$ownRows  = GrabAll $O '(?m)^OWNSET\|(.+)$'
$nullRows = GrabAll $O '(?m)^NULLSET\|(.+)$'
$mine     = Grab1 $O '(?m)^MINE\|(.+)$'

# --- the synthetic episode's placement, first -----------------------------
if (-not (Measured $mine)) {
  Cond 'the section 28 placement was read and is still there' 'UNKNOWN' 'its row was not returned'
} elseif ($mine -match '\|live\|') {
  Cond 'the section 28 placement is still live' 'YES' $mine
} else {
  Cond 'the section 28 placement is still live' 'UNKNOWN' $mine
}

Head '1. the ideal case: an episode needing no write at all'
if (Measured $anyClips) { Note "   episodes with any live scene clip:       $anyClips" }
if (Measured $anyPlace) { Note "   episodes with any live dialogue placement: $anyPlace" }
if (-not (Measured $epBoth)) {
  Cond 'episodes holding BOTH a clip and a placement' 'UNKNOWN' 'not measured'
} elseif ([int]$epBoth -eq 0) {
  Cond 'episodes holding BOTH a clip and a placement' 'NONE' '0 -- no episode can be played without a write'
} else {
  Cond 'episodes holding BOTH a clip and a placement' 'FOUND' "$epBoth"
  foreach ($e in $both) { Note "        $e" }
  Note ''
  Note '   Their edits in full, for an offline reconstruction with the shipped'
  Note '   modules (the prediction is editTimeline and mixPlan''s, not this'
  Note '   script''s):'
  foreach ($x in $clipRows) { Note "        clip  $x" }
  foreach ($x in $beatRows) { Note "        beat  $x" }
  foreach ($x in $placeRow) { Note "        place $x" }
  foreach ($x in $takeRows) { Note "        take  $x" }
  Note ''
  Note '   NOT a recommendation. An episode found here may be real production'
  Note '   content rather than a fixture. The show, the number and the status'
  Note '   are printed so Evoni can decide; nothing is proposed on its own.'
}

Head '2. the fallback: an episode with a clock but no placement'
if (-not (Measured $epcOnly)) {
  Cond 'episodes with clips but no live placement' 'UNKNOWN' 'not measured'
} elseif ([int]$epcOnly -eq 0) {
  Cond 'episodes with clips but no live placement' 'NONE' '0'
} else {
  Cond 'episodes with clips but no live placement' 'FOUND' "$epcOnly"
  foreach ($e in $clipOnly) { Note "        $e" }
  Note '   On one of these, audible playback would need ONE placement -- the'
  Note '   same write class already made once on the synthetic episode'
  Note '   (section 28), and nothing else. The approvals column says whether'
  Note '   such an episode has a take to place at all.'
}

Head '3. the synthetic episode''s own show: what is already in scope'
if (Measured $ownShow) { Note "   its show: $ownShow" }
if (-not (Measured $ownSets)) {
  Cond 'live scene sets on that show' 'UNKNOWN' 'not measured'
} elseif ([int]$ownSets -eq 0) {
  Cond 'live scene sets on that show' 'NONE' '0 -- a set would have to be created, not merely given a still'
} else {
  Cond 'live scene sets on that show' 'FOUND' "$ownSets"
  foreach ($s in $ownRows) { Note "        $s" }
  Note '   A set here with angles but no still needs a still, not a new set.'
  Note '   A set here with a still needs only the link. Both are writes and'
  Note '   neither is authorized by this audit.'
}
if ((Measured $nullSets) -and [int]$nullSets -gt 0) {
  Cond 'live sets with NO show, which assertUsable accepts anywhere' 'FOUND' "$nullSets"
  foreach ($s in $nullRows) { Note "        $s" }
} elseif (Measured $nullSets) {
  Cond 'live sets with NO show, which assertUsable accepts anywhere' 'NONE' '0'
}

Head '4. the event-role hole, recorded and NOT recommended'
Note '   assertUsable skips the show check when the role is event:'
Note '     if (l.role !== ''event'' && set.show_id && set.show_id !== showId)'
Note '   (episodeLocationsService.js:99). So a set from another show CAN be'
Note '   linked to this episode as its event location, and that is the only'
Note '   way the five sets v2 found could be reached.'
Note ''
Note '   It is not recommended and not proposed. Submitting an event location'
Note '   makes saveEpisodeLocations take the Place finalizer path: it locks the'
Note '   event row and every episode linked to it, and rewrites the episode''s'
Note '   event Place. That is production meaning, not a test fixture -- the'
Note '   episode would be recorded as happening somewhere it does not happen.'
Note '   A playback test must not be bought with a false production fact.'

Head 'END'
Note 'This script wrote nothing. No clip was placed, no set was linked, no file'
Note 'was uploaded, no gate was touched. AUTHORIZED_TO_RUN stays false and'
Note 'Phase 1C remains NO-GO.'
Step 'probe complete'
