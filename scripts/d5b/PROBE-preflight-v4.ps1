# ============================================================================
# PROBE-preflight-v4.ps1  --  READ ONLY.  Windows PowerShell 5.1.
#
# Prepared under Evoni's "Phase 1C Minimal Scene Fixture Decision"
# (2026-12-09), which approved the four-write fixture design and explicitly
# did NOT authorize executing it: "Prepare the exact sequence for review."
# This script is the pre-flight for that sequence. It is SELECT-only plus one
# S3 head-object, and it is the answer to her instruction "Do not infer that
# a route is safe merely because source inspection shows it exists."
#
# This script wrote nothing. It creates nothing, links nothing, uploads
# nothing and deletes nothing. It does not touch the window guard: no
# assignment to the E1 guard appears anywhere in this file.
#
# WHY IT EXISTS -- two prerequisites the four-write plan depends on and that
# NOTHING in this programme has yet measured. Either one, if absent, makes all
# four writes succeed and the playback still silent:
#
#   1. AN S3 BUCKET MUST BE SET ON THE SERVER, AND THE TWO PATHS READ
#      DIFFERENT CHAINS.
#        the still upload (sceneSetRoutes.js:104) reads
#             S3_PRIMARY_BUCKET || AWS_S3_BUCKET || S3_BUCKET_NAME
#        the take's signed URL (assetBucket.js:14) reads
#             AWS_S3_BUCKET || S3_PRIMARY_BUCKET || S3_ASSET_BUCKET
#      Different precedence. If both of the first two names are set to
#      DIFFERENT buckets, the still is written to one bucket and the audio is
#      signed out of the other, and each step can look fine on its own. If
#      none is set, PutObject is sent with Bucket undefined and the take's URL
#      comes back null with audio_unavailable BUCKET_NOT_CONFIGURED
#      (episodeEditService.js takeSigner), which previewPlan renders as
#      "Audio playback is unavailable: the server's media bucket is not
#      configured." So R5 measures BOTH chains, from dev.env and from the
#      running process, and says whether they resolve to the same bucket.
#
#   2. THE TAKE'S AUDIO OBJECT MUST ACTUALLY EXIST.
#      rawClipMedia.signedUrl (line 82) presigns a GetObject and returns the
#      URL. It does not read the object. The comment in previewPlan.js:140-142
#      says so in as many words: "Neither sentence claims the stored object
#      was checked -- nothing in this path reads S3." So a take row with an
#      s3_key produces a perfectly well-formed signed URL for an object that
#      may not be there, the <audio> element 404s, and the result is silence
#      with no error anywhere in the Editor. The Editor never checks this.
#      R6 is that check: one head-object against the resolved asset bucket.
#      This probe reads S3 once, deliberately, because that is exactly the
#      check the application does not do. A 403 is NOT an absence: the box's
#      instance role may simply not be allowed to HEAD the object, and the
#      script reports ABSENT-OR-REFUSED rather than choosing between them.
#
# WHAT IT NEVER PRINTS
#   The take's s3_key is storage detail and is held in a shell variable only.
#   Its length is reported as KEYLEN and the key itself is never echoed. No
#   bucket NAME is printed either -- only whether a chain resolves, and
#   whether the two chains agree. No password, token or signed URL is read.
#
# THE READ-ONLY INTERLOCK (identical to PROBE-sceneasset-v2.ps1, whose
# helper region this file reuses verbatim): every q invocation is counted,
# each must be double-quoted, each statement must begin with SELECT or WITH,
# and the SQL and the surrounding shell are judged separately against two
# forbidden lists. scripts/d5b/test-probe-interlock.py re-implements the same
# interlock in Python and runs ten negative controls against this file, each
# of which MUST be refused.
#
# ORDER OF USE: run this FIRST, read R5 and R6, and only then decide whether
# the four writes are worth attempting. If R6 says the take's object is
# absent, the four writes should NOT be run: they would spend an S3 object
# and a window to prove something already known to be impossible.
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

echo "PREFLIGHT-DONE"
'@

$payload = $SQL.Replace('__EPISODE__', $EpisodeId).Replace('__APPROVAL__', $ApprovalId).Replace('__PLACEMENT__', $PLACEMENT_ID)
$r = Ssm 'pre-flight for the four-write fixture' $payload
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

# C4  the starting state the offline suite assumed (section 30).
if ($clips -eq '0' -and $sets -eq '0') { Cond 'C4 starting state matches section 30' 'YES' 'no live scene clip, no linked scene set' }
elseif (-not $clips -or -not $sets) { Cond 'C4 starting state matches section 30' 'UNKNOWN' 'the counts did not read back' }
else { Cond 'C4 starting state matches section 30' 'NO' "clips=$clips sets=$sets -- something changed since section 31" }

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
