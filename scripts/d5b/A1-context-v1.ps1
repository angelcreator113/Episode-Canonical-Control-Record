# ============================================================================
# A1-context-v1.ps1  --  Tier 2B: why the approval is not 'current'
# Windows PowerShell 5.1.  Tier 2B authorized by Evoni, 2026-12-08.
#
# WHAT THIS IS
#   The remaining decisions of voiceStudioService.evaluate() (:627-:635) are
#   lc.resolve() over the current script's line contexts, then pinsMatch().
#   Tier 1 settled decisions 1-6 from SQL. This settles the rest by running
#   the INSTALLED scriptRevision / lineContexts / resolve against values read
#   read-only from the database.
#
# HOW IT STAYS INSIDE TIER 2B
#   * psql runs with default_transaction_read_only=on and the script asserts
#     SHOW transaction_read_only = on before trusting a result.
#   * A write-verb scan refuses the payload before it is sent.
#   * Node opens NO database connection. It reads one JSON document from an
#     environment variable and requires two pure utility modules. It does not
#     require voiceStudioService, models, sequelize or assetBucket, so no
#     server, worker or Voice Studio service starts.
#   * No file is written on the box. The script content travels only inside
#     an environment variable of the node process, which dies with it. See
#     TEMPORARY DATA below.
#   * No gate, no timer, no API call, no fixture change.
#
# TEMPORARY DATA HANDLING
#   The episode script has to reach the pure functions somehow. The options
#   were a temp file on the box or an in-memory transfer; this uses the
#   latter. psql emits ONE line of JSON (json_build_object, so newlines in
#   the script are escaped), bash captures it into A1DATA, exports it, and
#   node parses process.env.A1DATA. Nothing is written to disk, nothing is
#   echoed, and the variable's scope is the SSM command's own shell. A size
#   guard refuses to pass more than 400 KB through the environment rather
#   than risk a silent truncation.
#
# WHAT IS PRINTED
#   Only structural results: sequence numbers, revision and context HASHES,
#   resolution status and reason code, line indexes, counts. The script text,
#   the words of any line, speaker names, delivery notes and the
#   approved_context payload are never printed and never leave the box.
# ============================================================================
[CmdletBinding()] param(
  [string]$InstanceId = "i-016395bb5f7a51a0b",
  [string]$Region     = "us-east-1"
)
$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'

$EPISODE_ID  = 'addd05f8-0b80-43a9-a242-d6bcd9522154'
$APPROVAL_ID = 'cee9ba74-e998-4df9-b3d8-7a017f469660'
# Recorded by Tier 1 (2026-12-08), asserted again here so a changed fixture stops the run.
$PINNED_REV  = 'sr1-2c235705c772e6e4239d7f3fb1b7d1fbbd9ca621'
$PINNED_SEQ  = '2'
$APPROVED_CTX_HASH = 'a1b55b63411ab1ce7d81126a53759eba2e8ea80c2790834fa4f2fe37581c169c'

function Head($t) { Write-Host ''; Write-Host "== $t" -ForegroundColor Cyan }
function Note($t) { Write-Host $t -ForegroundColor DarkGray }
function Die($m)  { throw "STOP: $m" }
function Grab1($text, $pattern) {
  $m = [regex]::Match([string]$text, $pattern)
  if ($m.Success) { return $m.Groups[1].Value }
  return $null
}
function NeedUuid($v, $what) {
  if ($v -isnot [string] -or $v -notmatch '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') { Die "$what is not a uuid" }
  return $v
}
function Verdict($name, $ok, $detail) {
  $tag = 'FAIL'; $col = 'Red'
  if ($ok) { $tag = 'PASS'; $col = 'Green' }
  Write-Host ("   {0,-4} {1,-40} {2}" -f $tag, $name, $detail) -ForegroundColor $col
}
function Ssm($label, $cmdText) {
  Head "SSM: $label"
  $cmdText = ([string]$cmdText) -replace "`r", ''
  if ($cmdText.Contains([char]13)) { Die 'refusing to send a payload containing a carriage return' }
  $tmp = Join-Path $env:TEMP ("a1c-" + [guid]::NewGuid().ToString('N') + ".json")
  try {
    @{ commands = @($cmdText) } | ConvertTo-Json -Compress | Set-Content -Path $tmp -Encoding ascii
    $id = [string](aws ssm send-command --region $Region --instance-ids $InstanceId `
            --document-name AWS-RunShellScript --parameters "file://$tmp" `
            --query "Command.CommandId" --output text)
    if ([string]::IsNullOrWhiteSpace($id) -or $id -eq 'None') { Die 'send-command returned nothing' }
    Note "   CommandId: $id"
    $status = 'Pending'; $n = 0
    while (($status -eq 'Pending' -or $status -eq 'InProgress') -and $n -lt 40) {
      Start-Sleep -Seconds 6; $n++
      $status = (aws ssm get-command-invocation --region $Region --command-id $id --instance-id $InstanceId --query "Status" --output text)
    }
    $rc  = (aws ssm get-command-invocation --region $Region --command-id $id --instance-id $InstanceId --query "ResponseCode" --output text)
    $out = (aws ssm get-command-invocation --region $Region --command-id $id --instance-id $InstanceId --query "StandardOutputContent" --output text)
    $err = (aws ssm get-command-invocation --region $Region --command-id $id --instance-id $InstanceId --query "StandardErrorContent" --output text)
    if ($out -is [array]) { $outTxt = ($out -join "`n") } else { $outTxt = [string]$out }
    if ($err -is [array]) { $errTxt = ($err -join "`n") } else { $errTxt = [string]$err }
    Note "   Status=$status ResponseCode=$rc"
    if ($outTxt) { Write-Host $outTxt }
    if ($errTxt -and $errTxt -ne 'None' -and $errTxt.Trim()) { Write-Host "   stderr: $errTxt" -ForegroundColor Yellow }
    $code = -1; [void][int]::TryParse([string]$rc, [ref]$code)
    return @{ Status = $status; Code = $code; Out = $outTxt; Err = $errTxt }
  }
  finally { Remove-Item $tmp -ErrorAction SilentlyContinue }
}

Head 'PHASE 0  identity, region, SSM'
$who = (aws sts get-caller-identity --query "[Account,Arn]" --output text)
Note "   caller: $who"
if ("$who" -notmatch '637423256673') { Die 'unexpected AWS account' }
$ping = (aws ssm describe-instance-information --region $Region `
          --filters "Key=InstanceIds,Values=$InstanceId" `
          --query "InstanceInformationList[0].[InstanceId,PingStatus]" --output text)
Note "   ssm: $ping"
if ("$ping" -notmatch 'Online') { Die 'the instance is not Online in SSM' }

$PAYLOAD = @'
set -u
C=/home/ubuntu/.config/episode-dev
if ! test -r "$C/dev.env"; then echo "T0 UNREADABLE: dev.env"; exit 10; fi
set -a; . "$C/dev.env"; set +a
HH=${DB_HOST:-}; NN=${DB_NAME:-}; UU=${DB_USER:-}; PT=${DB_PORT:-5432}
if test -z "$HH" -o -z "$NN" -o -z "$UU"; then echo "T0 UNREADABLE: DB_HOST/DB_NAME/DB_USER unset"; exit 10; fi
q() { PGPASSWORD="${DB_PASSWORD:-}" PGOPTIONS='-c default_transaction_read_only=on' \
      PGCONNECT_TIMEOUT=10 psql -X -Atq -h "$HH" -p "$PT" -U "$UU" -d "$NN" -c "$1" 2>&1; }
PING=$(q 'SELECT 1')
if test "x$PING" != "x1"; then echo "T0 UNREADABLE: psql did not answer"; exit 10; fi
echo "T0-READONLY|$(q 'SHOW transaction_read_only')"
echo "T0-NODE|$(node -v 2>&1)"

# The app directory is taken from pm2, not hard-coded, so a wrong guess
# cannot send the wrong modules' answer back.
APPDIR=$(sudo -u ubuntu -H bash -lc 'pm2 jlist' 2>/dev/null | python3 -c 'import json,sys
d=json.load(sys.stdin)
print(next((a["pm2_env"].get("pm_cwd") or a["pm2_env"].get("cwd") or "" for a in d if a["name"]=="episode-api"), ""))')
echo "T0-APPDIR|$APPDIR"
if test -z "$APPDIR"; then echo "T0 NO APPDIR from pm2"; exit 11; fi
for f in src/utils/scriptRevision.js src/utils/voiceLineContext.js; do
  if ! test -r "$APPDIR/$f"; then echo "T0 MISSING|$f"; exit 11; fi
  echo "T0-MOD|$f|$(sha256sum "$APPDIR/$f" | cut -d' ' -f1)"
done

# ONE line of JSON. json_build_object escapes the newlines in the script, so
# the whole document survives a shell variable intact. It is never echoed.
A1DATA=$(q "SELECT json_build_object('seq', e.script_seq::text, 'script', coalesce(e.script_content,''), 'keys', e.script_line_keys, 'ctx', a.approved_context, 'ahash', a.approved_context_hash, 'prev', a.pinned_script_revision, 'pseq', a.pinned_script_seq::text) FROM episodes e JOIN line_voice_approvals a ON a.id = '__APPROVAL__' WHERE e.id = '__EPISODE__' AND e.deleted_at IS NULL")
LEN=${#A1DATA}
echo "T0-PAYLOAD-BYTES|$LEN"
if test "$LEN" -lt 20; then echo "T0 NO ROW: the episode or approval was not found"; exit 12; fi
case "$A1DATA" in '{'*) : ;; *) echo "T0 NOT JSON: psql returned an error instead of a row"; exit 12;; esac
if test "$LEN" -gt 400000; then echo "T0 PAYLOAD TOO LARGE: refusing to pass it through the environment"; exit 13; fi
export A1DATA
cd "$APPDIR"
node - <<'JS'
// Pure computation. No database connection is opened here: the only input is
// process.env.A1DATA. Only these two utility modules are required, so no
// model, no sequelize, no voiceStudioService and no assetBucket is loaded.
const base = process.cwd();
const { scriptRevision } = require(base + '/src/utils/scriptRevision');
const lc = require(base + '/src/utils/voiceLineContext');
const d = JSON.parse(process.env.A1DATA);
const script = typeof d.script === 'string' ? d.script : '';
const keys = d.keys === undefined ? null : d.keys;

// episodeService.episodeState(): revision = scriptRevision(script, script_line_keys ?? null)
const rev = scriptRevision(script, keys === null ? null : keys);
const contexts = lc.lineContexts(script);
const assoc = d.ctx;
const r = lc.resolve(assoc, contexts);
const now = r.ctx ? r.ctx.context_hash : null;

// voiceStudioService.pinsMatch(pin, state): pinned revision AND pinned seq.
const pinsMatch = d.prev === rev && d.pseq === d.seq;

// evaluate() :627-:635, with reconfirmations = 0 (Tier 1, D6).
let state = null; let reason = null;
if (r.status === 'unbound') { state = 'unbound'; reason = r.reason; }
else if (r.status !== 'bound') { state = r.status; reason = r.reason; }
else if (pinsMatch && now === d.ahash) { state = 'current'; reason = null; }
else { state = 'needs_review'; reason = r.reason === 'neighbours_changed' ? 'neighbours_changed' : 'script_saved'; }

const beat = contexts.beats.get(assoc.beat_number) || null;
const inBeat = beat ? beat.lines.filter((c) => c.row_hash === assoc.row_hash).length : -1;
const anywhere = contexts.all.filter((c) => c.row_hash === assoc.row_hash).length;
const dash = (v) => (v === null || v === undefined ? '-' : v);
const P = (k, v) => console.log('T2-' + k + '|' + dash(v));
// Structural only. No script text, words, speaker, note or context payload.
P('SEQ-NOW', d.seq); P('SEQ-PINNED', d.pseq); P('SEQ-MATCH', d.seq === d.pseq);
P('REV-NOW', rev);   P('REV-PINNED', d.prev); P('REV-MATCH', rev === d.prev);
P('PINS-MATCH', pinsMatch);
P('RESOLVE-STATUS', r.status); P('RESOLVE-REASON', r.reason);
P('RESOLVE-LINE', r.line_index); P('RESOLVE-CANDS', r.candidates.length);
P('RESOLVE-HINTBEAT', r.hint_beat);
P('CTXHASH-NOW', now); P('CTXHASH-APPROVED', d.ahash);
P('CTXHASH-MATCH', now !== null && now === d.ahash);
P('SCRIPT-BEATS', contexts.beats.size); P('SCRIPT-LINES', contexts.all.length);
P('ASSOC-BEAT', assoc.beat_number); P('ASSOC-INDEX', assoc.line_index);
P('BEAT-PRESENT', beat !== null); P('BEAT-LINES', beat ? beat.lines.length : -1);
P('BEAT-DUPLICATED', beat ? beat.count > 1 : false);
P('ROWHASH-IN-BEAT', inBeat); P('ROWHASH-ANYWHERE', anywhere);
P('STATE', state); P('REASON', reason);
P('REASON-TEXT', reason && lc.REASONS[reason] ? lc.REASONS[reason] : '-');
JS
echo TIER2B-DONE
'@

foreach ($pair in @(@('EPISODE_ID',$EPISODE_ID), @('APPROVAL_ID',$APPROVAL_ID))) { [void](NeedUuid $pair[1] $pair[0]) }
$PAYLOAD = $PAYLOAD.Replace('__APPROVAL__', $APPROVAL_ID).Replace('__EPISODE__', $EPISODE_ID)
if ($PAYLOAD -match '__APPROVAL__|__EPISODE__') { Die 'the payload did not expand' }
if ($PAYLOAD -match '(?im)\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|ALTER|CREATE|GRANT|REVOKE|VACUUM|REINDEX)\b') {
  Die 'the payload contains a write verb; refusing to send'
}
Note '   guard: no write verb in the payload; psql runs read-only; node opens no connection'

$r = Ssm 'Tier 2B: script context resolution (READ ONLY, pure functions)' $PAYLOAD
if ($r.Code -ne 0 -or $r.Out -notmatch 'TIER2B-DONE') { Die 'the Tier 2B diagnostic did not complete' }

$ro = Grab1 $r.Out 'T0-READONLY\|(\S+)'
if ($ro -ne 'on') { Die "the read-only session guard did not take effect (transaction_read_only=$ro)" }

$seqNow  = Grab1 $r.Out 'T2-SEQ-NOW\|([^\r\n]*)'
$seqPin  = Grab1 $r.Out 'T2-SEQ-PINNED\|([^\r\n]*)'
$revNow  = Grab1 $r.Out 'T2-REV-NOW\|([^\r\n]*)'
$revPin  = Grab1 $r.Out 'T2-REV-PINNED\|([^\r\n]*)'
$pins    = Grab1 $r.Out 'T2-PINS-MATCH\|(\S+)'
$rstat   = Grab1 $r.Out 'T2-RESOLVE-STATUS\|([^\r\n]*)'
$rreason = Grab1 $r.Out 'T2-RESOLVE-REASON\|([^\r\n]*)'
$hashNow = Grab1 $r.Out 'T2-CTXHASH-NOW\|([^\r\n]*)'
$hashApp = Grab1 $r.Out 'T2-CTXHASH-APPROVED\|([^\r\n]*)'
$hashOk  = Grab1 $r.Out 'T2-CTXHASH-MATCH\|(\S+)'
$state   = Grab1 $r.Out 'T2-STATE\|([^\r\n]*)'
$reason  = Grab1 $r.Out 'T2-REASON\|([^\r\n]*)'
$rtext   = Grab1 $r.Out 'T2-REASON-TEXT\|([^\r\n]*)'
if ($null -eq $state) { Die 'the computation did not report a state' }

# The fixture must still be the one Tier 1 measured, or this answer is about something else.
if ($revPin -ne $PINNED_REV)        { Die "the pinned revision changed since Tier 1 ($revPin)" }
if ($seqPin -ne $PINNED_SEQ)        { Die "the pinned sequence changed since Tier 1 ($seqPin)" }
if ($hashApp -ne $APPROVED_CTX_HASH){ Die 'the approved context hash changed since Tier 1' }

Head 'REQUIRED FINDINGS'
Write-Host "   script_seq now vs pinned        : $seqNow vs $seqPin"
Verdict 'script_seq matches the pin'   ($seqNow -eq $seqPin) "$seqNow = $seqPin ?"
Write-Host "   computed revision               : $revNow"
Write-Host "   approved pinned revision        : $revPin"
Verdict 'computed revision = pinned'   ($revNow -eq $revPin) ''
Verdict 'pinsMatch (revision AND seq)' ($pins -eq 'True' -or $pins -eq 'true') "reported $pins"
Write-Host "   lc.resolve status               : $rstat   reason: $rreason"
Verdict 'the line resolves to its line' ($rstat -eq 'bound') "status=$rstat"
Write-Host "   context hash now                : $hashNow"
Write-Host "   context hash approved           : $hashApp"
Verdict 'context hash matches'          ($hashOk -eq 'True' -or $hashOk -eq 'true') "reported $hashOk"

Head 'RESULT'
Write-Host "   evaluate() would return state   : $state" -ForegroundColor Yellow
Write-Host "   reason code                     : $reason" -ForegroundColor Yellow
if ($rtext -ne '-') { Write-Host "   reason text                     : $rtext" -ForegroundColor Yellow }
if ($state -eq 'current') {
  Write-Host '   NOT EXPLAINED: this computes current, which contradicts the' -ForegroundColor Red
  Write-Host '   observed /playable result. Do not act on this; report it.'   -ForegroundColor Red
} else {
  Write-Host "   isPlayable requires 'current', so /playable correctly returned 0 takes." -ForegroundColor Yellow
}
Write-Host ''
Write-Host '   No script text, line words, speaker, note or context payload was printed.' -ForegroundColor Green
Write-Host '   Nothing was written: no file on the box, no gate, no timer, no fixture change.' -ForegroundColor Green
Write-Host '   Paste this whole output back for the record.' -ForegroundColor Green
