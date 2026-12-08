# ============================================================================
# A1-diagnose-v1.ps1  --  why GET /playable returned 0 takes
# Windows PowerShell 5.1.  Tier 1 authorized by Evoni, 2026-12-08.
#
# STRICTLY READ ONLY. SELECT statements only, over SSM, against the dev
# database. It does not enable Voice Studio, arm a timer, write a file on the
# box, call any API, or touch the fixture. Three independent guards:
#   1. every statement is a SELECT, asserted by a write-verb scan before send;
#   2. psql runs with default_transaction_read_only=on, so the DATABASE
#      refuses a write even if one were somehow present;
#   3. no payload here restarts, reloads or writes anything.
#
# It reproduces, in SQL, the first six decisions of
# voiceStudioService.evaluate() (src/services/voiceStudioService.js:616) in
# the order that function takes them. The seventh and later decisions depend
# on lc.resolve() over the episode's script contexts and CANNOT be decided
# from these tables; if the first six all pass, that is the answer and it is
# reported as unresolved-by-SQL rather than guessed at.
# ============================================================================
[CmdletBinding()] param(
  [string]$InstanceId = "i-016395bb5f7a51a0b",
  [string]$Region     = "us-east-1"
)
$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'

# --- the existing synthetic fixture, and the Window 5 documented baseline ---
# docs/audit/VoiceStudio_Phase1C_StageB_Window5_Amendment_2026-12-07.md sec 8
$EPISODE_ID     = 'addd05f8-0b80-43a9-a242-d6bcd9522154'
$APPROVAL_ID    = 'cee9ba74-e998-4df9-b3d8-7a017f469660'
$BASE_CANDIDATE = '79d6831a-7814-4a5e-97b6-dc2057a3e871'
$BASE_REVISION  = '597003d9-2eec-4652-ac90-3aac4a350d13'
$BASE_ASSOC     = 'ff1f1e3b-7868-4010-8fd1-719af0b4655e'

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
  Write-Host ("   {0,-4} {1,-44} {2}" -f $tag, $name, $detail) -ForegroundColor $col
}

function Ssm($label, $cmdText) {
  Head "SSM: $label"
  # The repo carries `* text=auto`, so this file is checked out CRLF on
  # Windows and the here-string below would hold \r\n. SSM runs the payload
  # with bash, where `set -u\r` is command-not-found. Normalised once, here.
  $cmdText = ([string]$cmdText) -replace "`r", ''
  if ($cmdText.Contains([char]13)) { Die 'refusing to send a payload containing a carriage return' }
  $tmp = Join-Path $env:TEMP ("a1d-" + [guid]::NewGuid().ToString('N') + ".json")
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
    # Native stdout arrives as a STRING ARRAY, one element per line; a [string]
    # cast joins with spaces and destroys every line boundary.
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

# ============================================================================
# The read-only diagnostic. D1-D6 mirror evaluate()'s first six decisions.
# ============================================================================
$SQL = @'
set -u
C=/home/ubuntu/.config/episode-dev
if ! test -r "$C/dev.env"; then echo "D0 UNREADABLE: dev.env"; exit 10; fi
set -a; . "$C/dev.env"; set +a
HH=${DB_HOST:-}; NN=${DB_NAME:-}; UU=${DB_USER:-}; PT=${DB_PORT:-5432}
if test -z "$HH" -o -z "$NN" -o -z "$UU"; then echo "D0 UNREADABLE: DB_HOST/DB_NAME/DB_USER unset"; exit 10; fi
# default_transaction_read_only=on: the SERVER refuses any write in this
# session, so read-only here is enforced by PostgreSQL, not only by review.
q() { PGPASSWORD="${DB_PASSWORD:-}" PGOPTIONS='-c default_transaction_read_only=on' \
      PGCONNECT_TIMEOUT=10 psql -X -Atq -h "$HH" -p "$PT" -U "$UU" -d "$NN" -c "$1" 2>&1; }
PING=$(q 'SELECT 1')
if test "x$PING" != "x1"; then echo "D0 UNREADABLE: psql did not answer -- NOT the same as the rows being absent"; exit 10; fi
echo "D0-READONLY|$(q 'SHOW transaction_read_only')"
AP='__APPROVAL__'
EP='__EPISODE__'
CID="(SELECT candidate_id FROM line_voice_approvals WHERE id='$AP')"

echo "D1-EXISTS|$(q "SELECT count(*) FROM line_voice_approvals WHERE id='$AP'")"
echo "D1-FLAGS|$(q "SELECT coalesce(revoked_at::text,'-')||'~'||coalesce(invalidated_at::text,'-')||'~'||coalesce(invalidated_reason,'-')||'~'||coalesce(superseded_at::text,'-')||'~'||coalesce(deleted_at::text,'-') FROM line_voice_approvals WHERE id='$AP'")"
echo "D1-IDS|$(q "SELECT candidate_id::text||'~'||candidate_revision_id::text||'~'||association_id::text FROM line_voice_approvals WHERE id='$AP'")"
echo "D1-LINE|$(q "SELECT beat_number::text||'~'||line_index::text||'~'||occurrence::text FROM line_voice_approvals WHERE id='$AP'")"
echo "D1-PINS|$(q "SELECT coalesce(pinned_script_revision::text,'-')||'~'||coalesce(pinned_script_seq::text,'-')||'~'||coalesce(approved_context_hash,'-') FROM line_voice_approvals WHERE id='$AP'")"

echo "D2-CAND-DELETED|$(q "SELECT coalesce(deleted_at::text,'-') FROM line_voice_candidates WHERE id=$CID")"

echo "D3-LATEST|$(q "SELECT id::text||'~'||revision_no::text FROM line_voice_candidate_revisions WHERE candidate_id=$CID AND deleted_at IS NULL ORDER BY revision_no DESC LIMIT 1")"
echo "D3-COUNT|$(q "SELECT count(*) FROM line_voice_candidate_revisions WHERE candidate_id=$CID AND deleted_at IS NULL")"
echo "D3-LIST|$(q "SELECT string_agg(id::text||':'||revision_no::text, ' ' ORDER BY revision_no) FROM line_voice_candidate_revisions WHERE candidate_id=$CID AND deleted_at IS NULL")"

echo "D4-CURRENT|$(q "SELECT coalesce((SELECT id::text FROM line_voice_associations WHERE candidate_id=$CID AND superseded_at IS NULL AND deleted_at IS NULL),'(none)')")"
echo "D4-COUNT|$(q "SELECT count(*) FROM line_voice_associations WHERE candidate_id=$CID")"
echo "D4-LIST|$(q "SELECT string_agg(id::text||':sup='||coalesce(superseded_at::text,'-')||':del='||coalesce(deleted_at::text,'-'), ' ' ORDER BY created_at) FROM line_voice_associations WHERE candidate_id=$CID")"

echo "D5-SUMMARY-LISTS|$(q "SELECT count(*) FROM line_voice_approvals WHERE episode_id='$EP' AND superseded_at IS NULL AND deleted_at IS NULL")"
echo "D6-RECONFIRMS|$(q "SELECT count(*) FROM line_voice_reconfirmations WHERE approval_id='$AP' AND deleted_at IS NULL")"
echo DIAG-DONE
'@

foreach ($pair in @(@('EPISODE_ID',$EPISODE_ID), @('APPROVAL_ID',$APPROVAL_ID))) { [void](NeedUuid $pair[1] $pair[0]) }
$SQL = $SQL.Replace('__APPROVAL__', $APPROVAL_ID).Replace('__EPISODE__', $EPISODE_ID)
if ($SQL -match '__APPROVAL__|__EPISODE__') { Die 'the SQL template did not expand' }
# Guard 1: no write verb may appear anywhere in the payload. Word boundaries
# mean deleted_at / created_at / updated_at / revoked_at do not trip it.
if ($SQL -match '(?im)\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|ALTER|CREATE|GRANT|REVOKE|COPY|VACUUM|REINDEX|MERGE|CALL|DO)\b') {
  Die 'the diagnostic payload contains a write verb; refusing to send'
}
Note '   guard: no write verb in the payload; psql will also run read-only'

$r = Ssm 'A1 diagnosis: the approval, its candidate, revision and association (READ ONLY)' $SQL
if ($r.Code -ne 0 -or $r.Out -notmatch 'DIAG-DONE') { Die 'the diagnostic did not complete' }

$ro      = Grab1 $r.Out 'D0-READONLY\|(\S+)'
$exists  = Grab1 $r.Out 'D1-EXISTS\|(\d+)'
$flags   = Grab1 $r.Out 'D1-FLAGS\|([^\r\n]*)'
$ids     = Grab1 $r.Out 'D1-IDS\|([^\r\n]*)'
$line    = Grab1 $r.Out 'D1-LINE\|([^\r\n]*)'
$pins    = Grab1 $r.Out 'D1-PINS\|([^\r\n]*)'
$candDel = Grab1 $r.Out 'D2-CAND-DELETED\|([^\r\n]*)'
$latest  = Grab1 $r.Out 'D3-LATEST\|([^\r\n]*)'
$revCnt  = Grab1 $r.Out 'D3-COUNT\|(\d+)'
$curAsc  = Grab1 $r.Out 'D4-CURRENT\|([^\r\n]*)'
$ascCnt  = Grab1 $r.Out 'D4-COUNT\|(\d+)'
$listed  = Grab1 $r.Out 'D5-SUMMARY-LISTS\|(\d+)'
$recon   = Grab1 $r.Out 'D6-RECONFIRMS\|(\d+)'

if ($ro -ne 'on') { Die "the read-only session guard did not take effect (transaction_read_only=$ro)" }
if ($exists -ne '1') { Die "the approval row was not found exactly once (count=$exists)" }

$f = ([string]$flags).Split('~')
$i = ([string]$ids).Split('~')
if ($f.Count -lt 5 -or $i.Count -lt 3) { Die 'the approval fields could not be parsed' }
$revoked = $f[0]; $invAt = $f[1]; $invWhy = $f[2]; $supAt = $f[3]; $delAt = $f[4]
$apCand  = $i[0]; $apRev = $i[1]; $apAsc = $i[2]
$latestId = ([string]$latest).Split('~')[0]

Head 'OBSERVED'
Note "   approval            : $APPROVAL_ID"
Note "   line (beat~index~occ): $line"
Note "   revoked_at          : $revoked"
Note "   invalidated_at      : $invAt   reason: $invWhy"
Note "   superseded_at       : $supAt"
Note "   deleted_at          : $delAt"
Note "   candidate_id        : $apCand"
Note "   candidate deleted_at: $candDel"
Note "   approved revision   : $apRev"
Note "   latest revision     : $latest   (revisions on this candidate: $revCnt)"
Note "   approved association: $apAsc"
Note "   current association : $curAsc   (associations on this candidate: $ascCnt)"
Note "   approvals summary() would list: $listed"
Note "   reconfirmations     : $recon"
Note "   pins (rev~seq~hash) : $pins"

Head 'PLAYABILITY REQUIREMENTS  (evaluate() order, voiceStudioService.js:616)'
$state = $null
Verdict 'E0 summary() lists the approval at all' ([int]$listed -ge 1) "not superseded and not deleted -> listed=$listed"
Verdict 'E1 not revoked'                 ($revoked -eq '-')  "revoked_at=$revoked"
if ($revoked -ne '-' -and $null -eq $state) { $state = "revoked (reason 'revoked')" }
Verdict 'E2 not invalidated'             ($invAt -eq '-')    "invalidated_at=$invAt reason=$invWhy"
if ($invAt -ne '-' -and $null -eq $state) { $state = "invalid (reason '$invWhy')" }
Verdict 'E3 not superseded'              ($supAt -eq '-')    "superseded_at=$supAt"
if ($supAt -ne '-' -and $null -eq $state) { $state = 'superseded' }
Verdict 'E3b not soft-deleted'           ($delAt -eq '-')    "deleted_at=$delAt"
Verdict 'E4 candidate not deleted'       ($candDel -eq '-')  "candidate deleted_at=$candDel"
if ($candDel -ne '-' -and $null -eq $state) { $state = "invalid (reason 'take_removed')" }
Verdict 'E5 approved revision IS latest' ($apRev -eq $latestId) "approved=$apRev latest=$latestId"
if ($apRev -ne $latestId -and $null -eq $state) { $state = "outdated_take (reason 'take_changed')" }
Verdict 'E6 approved assoc IS current'   ($apAsc -eq $curAsc)   "approved=$apAsc current=$curAsc"
if ($apAsc -ne $curAsc -and $null -eq $state) { $state = "invalid (reason 'take_reassigned')" }

Head 'AGAINST THE WINDOW 5 BASELINE  (amendment sec 8)'
Verdict 'candidate matches baseline'   ($apCand -eq $BASE_CANDIDATE) "$apCand vs $BASE_CANDIDATE"
Verdict 'approved revision = baseline' ($apRev  -eq $BASE_REVISION)  "$apRev vs $BASE_REVISION"
Verdict 'approved assoc = baseline'    ($apAsc  -eq $BASE_ASSOC)     "$apAsc vs $BASE_ASSOC"

Head 'CONCLUSION'
if ($null -ne $state) {
  Write-Host "   CAUSE ESTABLISHED: the approval evaluates to $state" -ForegroundColor Yellow
  Write-Host "   isPlayable requires state 'current', so /playable correctly returned 0." -ForegroundColor Yellow
  Write-Host '   An episode-context diagnostic is NOT required.' -ForegroundColor Yellow
} else {
  Write-Host '   NOT ESTABLISHED BY SQL. evaluate() decisions 1-6 all pass, so the' -ForegroundColor Yellow
  Write-Host '   state is decided by lc.resolve() over the script contexts and is one' -ForegroundColor Yellow
  Write-Host "   of: unbound, ambiguous, or needs_review ('script_saved' or" -ForegroundColor Yellow
  Write-Host "   'neighbours_changed'). These tables cannot distinguish them." -ForegroundColor Yellow
  Write-Host '   An episode-context diagnostic IS required, and needs separate approval.' -ForegroundColor Yellow
}
Write-Host ''
Write-Host '   Nothing was written. No gate, no timer, no API call, no fixture change.' -ForegroundColor Green
Write-Host '   Paste this whole output back for the record.' -ForegroundColor Green
