# ============================================================================
# INVESTIGATE-rev1-v1.ps1  --  why did edit_revision move 0 -> 1 ?
# Windows PowerShell 5.1.  Authorized by Evoni, "Sixth E1 Window Findings and
# Next Authorization" (2026-12-08), Priority 1: ONE strictly read-only
# investigation of the existing synthetic development episode, using the
# existing database access and tools.
#
# WHAT HAPPENED
#   During the sixth attended window (draft amendment section 26) the Editor's
#   header moved from "Draft / Edit revision 0 / 15 blocking . 0 warnings" to
#   "Saved . 06:06 PM / Edit revision 1 / 15 blocking . 1 warning", and Undo
#   became enabled. The window itself wrote nothing: its final report records
#   "final edit_revision: NOT PERFORMED (nothing was placed)". The change is
#   known only from two browser screenshots.
#
#   It was NOT the authorized dialogue placement. A placement clears the
#   dialogue_unplaced finding, which would have taken blocking from 15 to 14.
#   Blocking held at 15 and a warning appeared that was not there at A3.
#
# WHAT THIS SCRIPT IS
#   SELECT-only. It sends ONE SSM payload. Every psql statement in that payload
#   is extracted by the interlock below and must begin with SELECT or WITH; the
#   shell around them is checked separately against an allowlist. It writes
#   nothing, repairs nothing, resets nothing and deletes nothing. It does not
#   touch the feature gates, the failsafes, the backups or pm2.
#
# WHAT IT CANNOT ANSWER, AND WHY THAT IS SAID UP FRONT
#   The box runs NODE_ENV=production (the window measured "/health: 200 healthy
#   connected production"), and src/app.js mounts its per-request logger ONLY
#   when NODE_ENV is not 'production'. So there is no request log line for the
#   write. src/routes/episodeEditRoutes.js calls no audit logger either, so
#   activity_logs holds no entry for an edit write. Both are queried anyway,
#   because their emptiness is itself evidence and must be measured rather
#   than assumed.
#
#   What the schema DOES carry is the actor and the time, written by the bump
#   itself: episodeEditService.js withWrite() runs
#     UPDATE episode_edit_state SET edit_revision = edit_revision + 1,
#            updated_by = :userId, updated_at = NOW()
#   so episode_edit_state.updated_by names who wrote and updated_at names when.
#   Per-row created_by / set_by name the same for the row that changed.
#
#   If the evidence does not establish the source, this script says UNKNOWN.
#   It never attributes the write to the Editor, to Undo/Redo or to anything
#   else on the strength of what is merely plausible.
#
# PROHIBITED HERE BY THE SAME AUTHORIZATION
#   No gate enablement, no window, no deployment, no fixture change, no
#   cleanup, no repair. AUTHORIZED_TO_RUN in E1-window-v10.ps1 stays $false.
#
# RUN
#   powershell -ExecutionPolicy Bypass -File scripts\d5b\INVESTIGATE-rev1-v1.ps1
# ============================================================================

[CmdletBinding()] param(
  [string]$InstanceId = "i-016395bb5f7a51a0b",
  [string]$Region     = "us-east-1",
  [string]$EpisodeId  = "addd05f8-0b80-43a9-a242-d6bcd9522154"
)
$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'

# The sixth window's own timestamps, from its console output. The gates were
# open from 22:44 UTC and shut again by about 23:10 UTC; the browser header
# read "Saved . 06:06 PM" local, which is 23:06 UTC (the failsafe line fixes
# the offset: "armed 2026-12-08 22:41:53 UTC (17:41:53 local)" => UTC-5).
$WIN_FROM = '2026-12-08 20:00:00+00'   # deliberately wide: covers the fourth,
$WIN_TO   = '2026-12-09 02:00:00+00'   # fifth and sixth windows of that day
$SIXTH_OPEN  = '2026-12-08 22:44:00+00'
$SIXTH_SHUT  = '2026-12-08 23:10:00+00'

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
Note "   episode: $EpisodeId"
Note "   window read: $WIN_FROM .. $WIN_TO (UTC)"
Step 'identity, region and SSM confirmed'

# ===========================================================================
# PHASE 1  the one read-only payload
# ===========================================================================
$SQL = @'
set -u
C=/home/ubuntu/.config/episode-dev
if ! test -r "$C/dev.env"; then echo "Q0 UNREADABLE: dev.env is not readable -- the rows were NOT checked"; exit 10; fi
set -a; . "$C/dev.env"; set +a
HH=${DB_HOST:-}; NN=${DB_NAME:-}; UU=${DB_USER:-}; PT=${DB_PORT:-5432}
if test -z "$HH" -o -z "$NN" -o -z "$UU"; then echo "Q0 UNREADABLE: DB_HOST, DB_NAME or DB_USER unset"; exit 10; fi
q() { PGPASSWORD="${DB_PASSWORD:-}" PGCONNECT_TIMEOUT=10 psql -X -Atq -h "$HH" -p "$PT" -U "$UU" -d "$NN" -c "$1" 2>&1; }
PING=$(q "SELECT 1")
if test "x$PING" != "x1"; then echo "Q0 UNREADABLE: psql did not answer -- NOT the same as the rows being absent"; exit 10; fi
EP='__EPISODE__'
WF='__WINFROM__'
WT='__WINTO__'
TABLES="episode_edit_state episode_beat_production episode_scene_clips episode_prime_segments episode_pip_settings episode_pip_visibility timeline_items timeline_audio_items edit_versions"

echo "Q1 ---- the persisted edit_revision, and who last wrote it"
echo "STATE-ROWS|$(q "SELECT count(*) FROM episode_edit_state WHERE episode_id='$EP'")"
q "SELECT 'STATE|'||edit_revision::text||'|'||coalesce(updated_by,'(null)')||'|'||to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS')||'|'||to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') FROM episode_edit_state WHERE episode_id='$EP'"

echo "Q2 ---- every edit table for this episode: live, soft-deleted, touched in the read window"
for T in $TABLES; do
  L=$(q "SELECT count(*) FROM $T WHERE episode_id='$EP' AND deleted_at IS NULL")
  D=$(q "SELECT count(*) FROM $T WHERE episode_id='$EP' AND deleted_at IS NOT NULL")
  W=$(q "SELECT count(*) FROM $T WHERE episode_id='$EP' AND (created_at >= '$WF' OR updated_at >= '$WF' OR deleted_at >= '$WF')")
  echo "TBL|$T|$L|$D|$W"
done

echo "Q2b --- the rows themselves, for anything touched in the read window"
for T in $TABLES; do
  q "SELECT 'ROW|$T|'||x.id::text||'|c '||to_char(x.created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS')||'|u '||to_char(x.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS')||'|d '||coalesce(to_char(x.deleted_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS'),'-')||'|by '||coalesce(to_jsonb(x)->>'created_by', to_jsonb(x)->>'updated_by', to_jsonb(x)->>'set_by', '(no actor column)') FROM $T x WHERE x.episode_id='$EP' AND (x.created_at >= '$WF' OR x.updated_at >= '$WF' OR x.deleted_at >= '$WF') ORDER BY x.created_at"
done

echo "Q2c --- the episode row itself"
q "SELECT 'EPROW|'||to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS')||'|'||to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') FROM episodes WHERE id='$EP'"

echo "Q3 ---- dialogue placements: live, ever, and every row"
echo "DLG-LIVE|$(q "SELECT count(*) FROM timeline_items WHERE episode_id='$EP' AND kind='dialogue_placement' AND deleted_at IS NULL")"
echo "DLG-EVER|$(q "SELECT count(*) FROM timeline_items WHERE episode_id='$EP' AND kind='dialogue_placement'")"
q "SELECT 'DLGROW|'||id::text||'|'||coalesce(created_by,'(null)')||'|'||to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS')||'|'||coalesce(to_char(deleted_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS'),'live')||'|beat '||coalesce(line_beat::text,'?')||' line '||coalesce(line_index::text,'?')||'|approval '||coalesce(voice_approval_id::text,'?') FROM timeline_items WHERE episode_id='$EP' AND kind='dialogue_placement' ORDER BY created_at"

echo "Q3b --- every timeline_item by kind and origin"
echo "TI-EVER|$(q "SELECT count(*) FROM timeline_items WHERE episode_id='$EP'")"
q "SELECT 'KIND|'||kind||'|'||origin||'|ever '||count(*)::text||'|live '||(count(*) FILTER (WHERE deleted_at IS NULL))::text FROM timeline_items WHERE episode_id='$EP' GROUP BY kind, origin ORDER BY kind, origin"

echo "Q4 ---- Save Draft snapshots (POST /versions), which must be none"
echo "VERSIONS|$(q "SELECT count(*) FROM edit_versions WHERE episode_id='$EP'")"
q "SELECT 'VER|'||id::text||'|'||name||'|at rev '||edit_revision::text||'|'||coalesce(created_by,'(null)')||'|'||to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') FROM edit_versions WHERE episode_id='$EP' ORDER BY created_at"

echo "Q5 ---- the audit trail, if this deployment keeps one for edit writes"
q "SELECT 'COLS|activity_logs|'||coalesce(string_agg(column_name,',' ORDER BY ordinal_position),'(no such table)') FROM information_schema.columns WHERE table_name='activity_logs'"
echo "ACT-WIN|$(q "SELECT count(*) FROM activity_logs WHERE created_at >= '$WF' AND created_at <= '$WT'")"
q "SELECT 'ACT|'||id::text||'|'||to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS')||'|'||coalesce(action,'?')||'|'||coalesce(resource_type,'?')||'|'||coalesce(resource_id,'?')||'|'||coalesce(user_id::text,'?') FROM activity_logs WHERE created_at >= '$WF' AND created_at <= '$WT' ORDER BY created_at"

echo "INV-DONE"
'@

$payload = $SQL.Replace('__EPISODE__', $EpisodeId).Replace('__WINFROM__', $WIN_FROM).Replace('__WINTO__', $WIN_TO)
if ($payload.Contains('__EPISODE__') -or $payload.Contains('__WINFROM__') -or $payload.Contains('__WINTO__')) {
  Die 'a placeholder was not substituted: refusing to send the payload'
}
$r = Ssm 'read the edit rows, the placements, the versions and the audit trail' $payload
if ($r.Status -ne 'Success' -or $r.Code -ne 0) { Die "the read did not complete: Status=$($r.Status) rc=$($r.Code)" }
if ($r.Out -notmatch '(?m)^INV-DONE$') { Die 'the payload did not reach its end marker: the answers below would be partial' }
if ($r.Out -match '(?m)^Q0 UNREADABLE') { Die 'the database could not be read; this is NOT the same as the rows being absent' }
Step 'the read completed'

# ===========================================================================
# PHASE 2  the five answers, each measured or declared UNKNOWN
# ===========================================================================
Head 'ANSWERS'

# --- 1. is the persisted edit_revision actually 1? -------------------------
$stateRows = Grab1 $r.Out '(?m)^STATE-ROWS\|(\d+)$'
$rev   = Grab1 $r.Out '(?m)^STATE\|(\d+)\|'
$by    = Grab1 $r.Out '(?m)^STATE\|\d+\|([^|]*)\|'
$upAt  = Grab1 $r.Out '(?m)^STATE\|\d+\|[^|]*\|([^|]*)\|'
$crAt  = Grab1 $r.Out '(?m)^STATE\|\d+\|[^|]*\|[^|]*\|(.*)$'
if (-not (Measured $stateRows)) {
  Cond '1. persisted edit_revision' 'UNKNOWN' 'the state row count was not measured'
} elseif ($stateRows -eq '0') {
  Cond '1. persisted edit_revision' 'FOUND' 'there is NO episode_edit_state row: the browser read revision 0 from a row that does not exist'
} elseif (Measured $rev) {
  $v = 'FOUND'; if ($rev -eq '1') { $v = 'CONFIRMED' }
  Cond '1. persisted edit_revision' $v "edit_revision = $rev  (last written by '$by' at $upAt UTC; row created $crAt UTC)"
} else {
  Cond '1. persisted edit_revision' 'UNKNOWN' 'the state row exists but did not parse'
}

# --- 2. which records changed? --------------------------------------------
$tbl = @{}
foreach ($m in [regex]::Matches($r.Out, '(?m)^TBL\|(\S+)\|(\d+)\|(\d+)\|(\d+)$')) {
  $tbl[$m.Groups[1].Value] = @{ Live = [int]$m.Groups[2].Value; Del = [int]$m.Groups[3].Value; Win = [int]$m.Groups[4].Value }
}
if ($tbl.Count -lt 9) {
  Cond '2. records changed' 'UNKNOWN' "only $($tbl.Count) of the 9 edit tables reported"
} else {
  $touched = @($tbl.Keys | Where-Object { $tbl[$_].Win -gt 0 } | Sort-Object)
  if ($touched.Count -eq 0) {
    Cond '2. records changed' 'FOUND' 'NO row in any of the 9 edit tables was created, updated or soft-deleted in the read window'
  } else {
    Cond '2. records changed' 'FOUND' ("touched in the window: " + [string]::Join(', ', ($touched | ForEach-Object { "$_ ($($tbl[$_].Win))" })))
  }
  Note ''
  Note '   every edit table, for this episode:'
  foreach ($k in ($tbl.Keys | Sort-Object)) {
    Note ("     {0,-26} live {1,-4} soft-deleted {2,-4} touched-in-window {3}" -f $k, $tbl[$k].Live, $tbl[$k].Del, $tbl[$k].Win)
  }
  $rows = GrabAll $r.Out '(?m)^(ROW\|.*)$'
  if ($rows.Count -gt 0) { Note ''; Note '   the rows themselves:'; foreach ($x in $rows) { Note "     $x" } }
}

# --- 3. does any DIALOGUE placement exist? ---------------------------------
$dlgLive = Grab1 $r.Out '(?m)^DLG-LIVE\|(\d+)$'
$dlgEver = Grab1 $r.Out '(?m)^DLG-EVER\|(\d+)$'
if (-not (Measured $dlgLive) -or -not (Measured $dlgEver)) {
  Cond '3. dialogue placement exists' 'UNKNOWN' 'the placement counts were not measured'
} elseif ($dlgEver -eq '0') {
  Cond '3. dialogue placement exists' 'CONFIRMED' 'none, ever: no dialogue_placement row has ever existed on this episode'
} else {
  Cond '3. dialogue placement exists' 'FOUND' "live $dlgLive, ever $dlgEver -- see the DLGROW lines above"
}
$kinds = GrabAll $r.Out '(?m)^(KIND\|.*)$'
if ($kinds.Count -gt 0) { Note ''; Note '   timeline_items by kind:'; foreach ($x in $kinds) { Note "     $x" } }

# --- 4. server write, local state, undo/redo, or another workflow? ---------
$versions = Grab1 $r.Out '(?m)^VERSIONS\|(\d+)$'
$anyWin = 0
foreach ($k in $tbl.Keys) { $anyWin += $tbl[$k].Win }
$stateInWin = $false
if ($tbl.ContainsKey('episode_edit_state')) { $stateInWin = ($tbl['episode_edit_state'].Win -gt 0) }
if (-not (Measured $rev) -or $tbl.Count -lt 9) {
  Cond '4. what produced the change' 'UNKNOWN' 'the state row or the table inventory was not fully measured'
} elseif ($rev -eq '0' -or $stateRows -eq '0') {
  Cond '4. what produced the change' 'FOUND' 'the server holds revision 0: nothing was committed, so the browser header was LOCAL state only'
} elseif ($rev -ne '0' -and $anyWin -eq 0) {
  Cond '4. what produced the change' 'UNKNOWN' "the revision is $rev but no row reports a timestamp in the read window: the two disagree"
} else {
  $what = 'a committed server write'
  if ($versions -ne '0') { $what = "$what, AND $versions Save Draft snapshot(s) exist" }
  Cond '4. what produced the change' 'FOUND' "$what -- the rows above name which table and when"
}
Note ''
Note '   Undo/Redo cannot be distinguished from a first write by these rows alone:'
Note '   both go through withWrite() and both bump the revision. What separates'
Note '   them is whether a row was soft-deleted (an undo of a create) rather than'
Note '   created; the soft-deleted counts above are that evidence.'

# --- 5. a specific actor, request or timestamp? ----------------------------
$actWin = Grab1 $r.Out '(?m)^ACT-WIN\|(\d+)$'
$cols   = Grab1 $r.Out '(?m)^COLS\|activity_logs\|(.*)$'
if (Measured $by -and $by -ne '(null)' -and (Measured $upAt)) {
  Cond '5. actor and timestamp' 'FOUND' "episode_edit_state.updated_by = '$by' at $upAt UTC"
} elseif (Measured $upAt) {
  Cond '5. actor and timestamp' 'UNKNOWN' "a timestamp ($upAt UTC) but no actor: updated_by is null"
} else {
  Cond '5. actor and timestamp' 'UNKNOWN' 'neither actor nor timestamp was measured'
}
Note ''
if (Measured $cols) { Note "   activity_logs columns: $cols" }
if (Measured $actWin) {
  Note "   activity_logs entries anywhere in the read window: $actWin"
  if ($actWin -eq '0') {
    Note '   This is EXPECTED, not a gap in the read: episodeEditRoutes.js calls no'
    Note '   audit logger, so an edit write leaves no activity_logs entry on any'
    Note '   deployment. Its emptiness rules nothing in and nothing out.'
  }
} else {
  Note '   activity_logs could not be counted (the table or its columns differ here).'
}
Note ''
Note '   There is no HTTP request log to corroborate this with: src/app.js mounts'
Note '   its per-request logger only when NODE_ENV is not production, and this box'
Note '   runs production (the window measured it at A5). So no request line, no IP'
Note '   and no user agent exists for the write. That is a property of the'
Note '   deployment, not a failure of this read.'

Head 'WHAT THIS DOES AND DOES NOT ESTABLISH'
Note '   Measured above: the persisted revision, every row in the nine edit tables'
Note '   with its timestamps and its actor column, every dialogue placement that'
Note '   has ever existed, every Save Draft snapshot, and the audit trail.'
Note ''
Note '   NOT measured, and not to be inferred: which HTTP request carried the'
Note '   write, which browser interaction caused it, and whether it was an Undo.'
Note '   If the rows above do not settle it, the source is UNKNOWN and is to be'
Note '   reported as UNKNOWN.'
Note ''
Note '   Nothing was written, repaired, reset or deleted by this script.'
Note ''
Note '   Paste this whole console output back for the record.'
