# ============================================================================
# CLOSE-twogate-timer-v1.ps1  --  close the two-gate E1 window safely
# Windows PowerShell 5.1.  Authorized by Evoni, "E1 Window Result and Recovery
# Decision" (2026-12-08), Priority 1: a narrowly scoped check of that exact
# timer and the already-established restoration baseline, then the existing
# reviewed timer-clear procedure against ONLY d5b-e1-twogate-failsafe.
#
# WHAT THIS DOES
#   1. One READ-ONLY SSM call: both feature gates (unauthenticated, each asked
#      separately), dev.env fingerprint / line count / permissions, the
#      retained artefacts, and the exact state of d5b-e1-twogate-failsafe --
#      including whether it has ALREADY FIRED, read from its journal and its
#      recorded Result, never assumed either way.
#   2. Only if both gates are confirmed disabled AND dev.env is restored AND
#      the timer is still live: the CLEAR procedure, extracted VERBATIM from
#      E1-window-v10.ps1 so it cannot drift from the reviewed text, with
#      __UNIT__ substituted with the two-gate unit and nothing else.
#   3. One READ-ONLY SSM call to confirm the unit is inactive, unlisted and
#      holds no pending activation, monotonic or realtime.
#
# WHAT IT DOES NOT DO
#   It never restarts episode-api: Evoni's instruction is not to restart the
#   API merely to obtain another confirmation, and the interlock refuses any
#   pm2 verb outright. It never enables a gate, never arms a timer, never
#   writes an environment file, never places dialogue, never deploys. It
#   touches ONLY the unit d5b-e1-twogate-failsafe: the interlock refuses any
#   systemctl write naming anything else, and refuses the retained one-gate
#   unit as a target anywhere.
#
# IF THE TIMER HAS ALREADY FIRED
#   Nothing is assumed. The journal and the recorded Result are reported, and
#   the rollback's own RESULT line is extracted if present. An already
#   collected transient unit is a legitimate end state, and the CLEAR text it
#   shares with v10 already distinguishes "collected after running" from
#   "query failed", on a successful LoadState query that reported not-found.
#
# USAGE
#   powershell -ExecutionPolicy Bypass -File scripts\d5b\CLOSE-twogate-timer-v1.ps1
# ============================================================================

[CmdletBinding()] param(
  [string]$InstanceId = "i-016395bb5f7a51a0b",
  [string]$Region     = "us-east-1",
  [string]$WindowScript = "scripts\d5b\E1-window-v10.ps1"
)
$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'

# --- the established restoration baseline, as reported by the window --------
$REC_FP    = 'f4840e3b60bb419d8c1420c5ab010d0a11818138f4ab1e022e7cfd6e9db58612'
$REC_LINES = 19
$REC_STAT  = 'ubuntu:ubuntu|600'

$UNIT_FAILSAFE     = 'd5b-e1-twogate-failsafe'
$FAILSAFE_PATH     = '/root/d5b-e1-twogate-failsafe.sh'
$RETAINED_UNIT     = 'd5b-e1-failsafe'
$RETAINED_FAILSAFE = '/root/d5b-e1-failsafe.sh'
$RETAINED_BACKUP   = 'dev.env.pre-d5b-stageA'
$BACKUP2_NAME      = 'dev.env.pre-d5b-twogate'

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

# ---------------------------------------------------------------------------
# The interlock, applied to EVERY payload this script sends.
# ---------------------------------------------------------------------------
$TMPBODY = '/tmp/d5bclose.body'
function Interlock($payload, $allowSystemctlWrite) {
  $scan = ([string]$payload).Replace('2>/dev/null', '').Replace('>/dev/null', '').Replace('2>&1', '')

  # Never, whatever else is allowed.
  foreach ($f in @('pm2 restart', 'pm2 stop', 'pm2 start', 'pm2 delete', 'pm2 reload',
                   'pm2 save', 'pm2 kill', 'pm2 env', 'VOICE_STUDIO=on', 'EPISODE_EDIT=on',
                   'systemd-run', 'psql', 'apt-get', 'pkill', 'sed -i', 'ln -s', '>>',
                   '-X POST', '-X PUT', '-X DELETE', '-X PATCH', '--data', '--upload-file',
                   'git checkout', 'git pull', 'git reset', 'git commit', 'aws ',
                   'systemctl enable', 'systemctl disable', 'systemctl mask',
                   'systemctl unmask', 'systemctl daemon-reload', 'systemctl kill',
                   'systemctl set-', 'systemctl start', 'systemctl restart')) {
    if ($scan.Contains($f)) { Die "BLOCKED: the payload contains '$f'" }
  }

  # Every systemctl use, and its target.
  foreach ($line in ($scan -split "`n")) {
    if (-not $line.Contains('systemctl')) { continue }
    foreach ($mm in [regex]::Matches($line, 'systemctl\s+(?:show\s+)?(\S+)')) {
      $sub = $mm.Groups[1].Value
      if ($sub -cmatch '^(is-active|is-enabled|is-failed|list-timers|show|cat|status|--version)$') { continue }
      if ($sub -cmatch '^(stop|reset-failed)$') {
        if (-not $allowSystemctlWrite) { Die "BLOCKED: '$sub' is not permitted in a read-only payload" }
        continue
      }
      # Anything else at subcommand position is a target or an unknown verb.
      if ($sub -cmatch '^[a-z-]+$' -and $sub -cnotmatch '^\$') { Die "BLOCKED: unrecognised systemctl subcommand '$sub'" }
    }
    # A write must name this window's unit and nothing else.
    foreach ($mm in [regex]::Matches($line, 'systemctl\s+(?:stop|reset-failed)\s+([^;)|>&\r\n]*)')) {
      foreach ($tok in ($mm.Groups[1].Value -split '\s+')) {
        $t = $tok.Trim('"').Trim("'")
        if ([string]::IsNullOrWhiteSpace($t)) { continue }
        if ($t -cmatch '^(>|2>|\||&&|\|\|)') { break }
        if ($t -ceq '$U.timer' -or $t -ceq '$U.service') { continue }
        if ($t -cmatch ('^' + [regex]::Escape($UNIT_FAILSAFE) + '\.(timer|service)$')) { continue }
        Die "BLOCKED: a systemctl write names '$t', which is not this window's unit"
      }
    }
  }

  # The retained one-gate unit may be READ but never written. The two names do
  # not contain one another -- d5b-e1-twogate-failsafe is d5b-e1- plus
  # twogate-failsafe -- so this is checked on exact word boundaries.
  foreach ($mm in [regex]::Matches($scan, 'systemctl\s+(?:stop|reset-failed)\s+([^;)|>&\r\n]*)')) {
    if ($mm.Groups[1].Value -cmatch ('\b' + [regex]::Escape($RETAINED_UNIT) + '\.')) {
      Die 'BLOCKED: the retained one-gate unit appears as a systemctl write target'
    }
  }

  # No environment file may be written, and no flag value printed.
  foreach ($line in ($scan -split "`n")) {
    if ($line -cmatch '[^0-9&]>') {
      if ($line -cnotmatch ([regex]::Escape('-o ' + $TMPBODY))) {
        Die "BLOCKED: output redirection outside the response buffer: $($line.Trim())"
      }
    }
  }
  foreach ($mm in [regex]::Matches($scan, 'rm\s+[^\r\n]*')) {
    if ($mm.Value.Trim() -cne ("rm -f " + $TMPBODY)) { Die "BLOCKED: unexpected removal '$($mm.Value.Trim())'" }
  }
  foreach ($line in ($scan -split "`n")) {
    if (-not $line.Contains('curl')) { continue }
    if ($line.Trim() -cnotmatch ('^code\(\) \{ curl -s -m 15 -o ' + [regex]::Escape($TMPBODY) + ' -w ')) {
      Die "BLOCKED: unexpected curl invocation: $($line.Trim())"
    }
  }
  return $true
}

# --- SSM -------------------------------------------------------------------
function Ssm($label, $payload) {
  Head "SSM: $label"
  $tmp = [IO.Path]::GetTempFileName(); $pf = $null
  try {
    [IO.File]::WriteAllText($tmp, ($payload -replace "`r`n", "`n"), (New-Object Text.UTF8Encoding($false)))
    $json = @{ commands = @(([IO.File]::ReadAllText($tmp)) -split "`n") } | ConvertTo-Json -Depth 4 -Compress
    $pf = [IO.Path]::GetTempFileName()
    [IO.File]::WriteAllText($pf, $json, (New-Object Text.UTF8Encoding($false)))
    $cmdId = & aws ssm send-command --instance-ids $InstanceId --document-name 'AWS-RunShellScript' `
               --parameters "file://$pf" --region $Region --query 'Command.CommandId' --output text
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($cmdId)) { Die 'send-command did not return a command id' }
    Note "   CommandId: $cmdId"
    $status = ''
    for ($i = 0; $i -lt 60; $i++) {
      Start-Sleep -Seconds 5
      $status = & aws ssm get-command-invocation --command-id $cmdId --instance-id $InstanceId --region $Region --query 'Status' --output text 2>$null
      if ($status -in @('Success','Failed','Cancelled','TimedOut')) { break }
    }
    $out = & aws ssm get-command-invocation --command-id $cmdId --instance-id $InstanceId --region $Region --query 'StandardOutputContent' --output text 2>$null
    $err = & aws ssm get-command-invocation --command-id $cmdId --instance-id $InstanceId --region $Region --query 'StandardErrorContent' --output text 2>$null
    $text = (($out -join "`n") -replace "`r", '')
    Note "   Status=$status"
    foreach ($line in ($text -split "`n")) { if ($line.Trim().Length -gt 0) { Note "  $(Scrub $line.Trim())" } }
    if ($status -ne 'Success') { Note "   stderr: $(Scrub ($err -join ' '))" }
    return [pscustomobject]@{ Id = $cmdId; Status = $status; Out = $text }
  }
  finally {
    if (Test-Path $tmp) { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
    if ($pf -and (Test-Path $pf)) { Remove-Item $pf -Force -ErrorAction SilentlyContinue }
  }
}

# ---------------------------------------------------------------------------
# The reviewed CLEAR procedure, extracted VERBATIM from the window script.
# ---------------------------------------------------------------------------
Head 'extract the reviewed CLEAR procedure'
if (-not (Test-Path -LiteralPath $WindowScript)) { Die "cannot find $WindowScript" }
$WS = Get-Content -LiteralPath $WindowScript -Raw
$m = [regex]::Match($WS, "(?s)\`$CLEAR = @'\r?\n(.*?)\r?\n'@")
if (-not $m.Success) { Die 'the CLEAR here-string was not found in the window script' }
$CLEAR = $m.Groups[1].Value
Note "   extracted $($CLEAR.Length) chars verbatim from $WindowScript"
foreach ($k in @('CLEAR-STOP-RC','CLEAR-LOADSTATE','CLEAR-TIMER-ACTIVE','CLEAR-SERVICE-ACTIVE',
                 'CLEAR-NEXT-MONO','CLEAR-NEXT-REAL','CLEAR-ARMED-COUNT','CLEAR-DONE','CLEAR-NOT-CONFIRMED')) {
  if (-not $CLEAR.Contains($k)) { Die "the extracted CLEAR text is missing ${k}: it is not the reviewed procedure" }
}
if ($CLEAR -cnotmatch '__UNIT__') { Die 'the extracted CLEAR text has no __UNIT__ placeholder' }
$CLEAR = $CLEAR.Replace('__UNIT__', $UNIT_FAILSAFE).Replace('__PATH__', $FAILSAFE_PATH)
if ($CLEAR -cmatch '__[A-Z]+__') { Die 'a placeholder survived substitution in the CLEAR text' }
if ($CLEAR -cmatch ('\b' + [regex]::Escape($RETAINED_UNIT) + '\.')) {
  Die 'the substituted CLEAR text names the retained one-gate unit'
}
Note "   substituted: it names $UNIT_FAILSAFE only; the retained unit $RETAINED_UNIT does not appear"
Interlock $CLEAR $true | Out-Null
Step 'CLEAR procedure extracted, substituted and interlocked'

# ---------------------------------------------------------------------------
# PHASE A -- read only: the baseline, and the exact state of this one timer.
# ---------------------------------------------------------------------------
$READ = @'
set -u
U=__UNIT__
RU=__RETAINED_UNIT__
H=/home/ubuntu; C=$H/.config/episode-dev
E=$C/dev.env; AE=$C/app.env
PROBE=00000000-0000-4000-8000-000000000000
code() { curl -s -m 15 -o /tmp/d5bclose.body -w '%{http_code}' "$1"; }
errcode() { python3 -c 'import json
try: print(json.load(open("/tmp/d5bclose.body")).get("code") or "-")
except Exception: print("-")'; }

echo "== both gates, asked separately, no token"
echo "HEALTH|$(code http://127.0.0.1:3002/health)"
GS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); GC=$(errcode)
echo "GATE-VS|$GS|$GC"
ES=$(code "http://127.0.0.1:3002/api/v1/episodes/$PROBE/edit"); EC=$(errcode)
echo "GATE-EE|$ES|$EC"
echo "AUTH-GUARD|$(code http://127.0.0.1:3002/api/v1/shows)"

echo "== dev.env against the established restoration baseline"
echo "DEVENV-FP|$(grep -v '^VOICE_STUDIO=' "$E" | grep -v '^EPISODE_EDIT=' | sha256sum | cut -d' ' -f1)"
echo "DEVENV-LINES|$(wc -l < "$E")"
echo "DEVENV-STAT|$(stat -c '%U:%G|%a' "$E")"
echo "FLAG-VS|$(grep -c '^VOICE_STUDIO=' "$E")"
echo "FLAG-EE|$(grep -c '^EPISODE_EDIT=' "$E")"
echo "FLAG-VS-APP|$(grep -c '^VOICE_STUDIO=' "$AE")"
echo "FLAG-EE-APP|$(grep -c '^EPISODE_EDIT=' "$AE")"

echo "== artefacts"
echo "BACKUP-RETAINED|$(test -e "$C/__RETAINED_BACKUP__" && echo yes || echo no)"
echo "BACKUP-TWOGATE|$(test -e "$C/__BACKUP2__" && echo yes || echo no)"
echo "FAILSAFE-RETAINED|$(test -e __RETAINED_FAILSAFE__ && echo yes || echo no)"
echo "FAILSAFE-TWOGATE|$(test -e __PATH__ && echo yes || echo no)"

echo "== this window's timer, named exactly, and whether it has ALREADY FIRED"
echo "T-LOADSTATE|$(systemctl show "$U.timer" -p LoadState --value 2>/dev/null)"
echo "T-ACTIVE|$(systemctl is-active "$U.timer" 2>/dev/null || true)"
echo "S-ACTIVE|$(systemctl is-active "$U.service" 2>/dev/null || true)"
echo "T-NEXT-MONO|$(systemctl show "$U.timer" -p NextElapseUSecMonotonic --value 2>/dev/null)"
echo "T-NEXT-REAL|$(systemctl show "$U.timer" -p NextElapseUSecRealtime --value 2>/dev/null)"
echo "T-LAST-TRIGGER|$(systemctl show "$U.timer" -p LastTriggerUSec --value 2>/dev/null)"
echo "S-RESULT|$(systemctl show "$U.service" -p Result --value 2>/dev/null)"
echo "S-EXECSTATUS|$(systemctl show "$U.service" -p ExecMainStatus --value 2>/dev/null)"
echo "S-NEXECS|$(systemctl show "$U.service" -p NRestarts --value 2>/dev/null)"
echo "S-INACTIVE-ENTER|$(systemctl show "$U.service" -p InactiveEnterTimestamp --value 2>/dev/null)"
TL=$(systemctl list-timers --all --no-pager 2>/dev/null); TLRC=$?
echo "T-LISTED|$(printf '%s\n' "$TL" | grep -c "$U\.timer")|rc=$TLRC"
echo "RETAINED-LISTED|$(printf '%s\n' "$TL" | grep -c "$RU\.timer")"
echo "RETAINED-T-ACTIVE|$(systemctl is-active "$RU.timer" 2>/dev/null || true)"
echo "== journal of this window's failsafe service (empty means it never ran)"
journalctl -u "$U.service" --no-pager -n 60 2>/dev/null | sed 's/^/JRNL|/'
echo "NOW|$(date -u '+%Y-%m-%d %H:%M:%S UTC')"
rm -f /tmp/d5bclose.body
echo READ-DONE
'@
$READ = $READ.Replace('__UNIT__', $UNIT_FAILSAFE).Replace('__RETAINED_UNIT__', $RETAINED_UNIT)
$READ = $READ.Replace('__PATH__', $FAILSAFE_PATH).Replace('__RETAINED_FAILSAFE__', $RETAINED_FAILSAFE)
$READ = $READ.Replace('__RETAINED_BACKUP__', $RETAINED_BACKUP).Replace('__BACKUP2__', $BACKUP2_NAME)
if ($READ -cmatch '__[A-Z0-9_]+__') { Die 'the read payload did not expand its names' }
Head 'read-only interlock'
Interlock $READ $false | Out-Null
Note '   no pm2 verb, no flag write, no systemctl write, curl limited to the GET helper'
Step 'read payload accepted as read only'

$a = Ssm 'the gates, the baseline and this one timer (read only)' $READ
if ($a.Out -notmatch 'READ-DONE') { Die "the read did not complete (status $($a.Status))" }
Step 'state read'

# --- judge ------------------------------------------------------------------
Head 'ASSESSMENT'
$vs   = Grab1 $a.Out 'GATE-VS\|(\d+)\|'
$vsc  = Grab1 $a.Out 'GATE-VS\|\d+\|(\S+)'
$ee   = Grab1 $a.Out 'GATE-EE\|(\d+)\|'
$eec  = Grab1 $a.Out 'GATE-EE\|\d+\|(\S+)'
$fp   = Grab1 $a.Out 'DEVENV-FP\|([0-9a-f]{64})'
$ln   = Grab1 $a.Out 'DEVENV-LINES\|(\d+)'
$st   = Grab1 $a.Out 'DEVENV-STAT\|(\S+)'
$fvs  = Grab1 $a.Out 'FLAG-VS\|(\d+)'
$fee  = Grab1 $a.Out 'FLAG-EE\|(\d+)'
$bkR  = Grab1 $a.Out 'BACKUP-RETAINED\|(\w+)'
$fsR  = Grab1 $a.Out 'FAILSAFE-RETAINED\|(\w+)'
$tLoad = Grab1 $a.Out 'T-LOADSTATE\|([^\r\n]*)'
$tAct  = Grab1 $a.Out 'T-ACTIVE\|([^\r\n]*)'
$sAct  = Grab1 $a.Out 'S-ACTIVE\|([^\r\n]*)'
$tMono = Grab1 $a.Out 'T-NEXT-MONO\|([^\r\n]*)'
$tReal = Grab1 $a.Out 'T-NEXT-REAL\|([^\r\n]*)'
$tLast = Grab1 $a.Out 'T-LAST-TRIGGER\|([^\r\n]*)'
$sRes  = Grab1 $a.Out 'S-RESULT\|([^\r\n]*)'
$tList = Grab1 $a.Out 'T-LISTED\|(\d+)\|rc='
$tListRc = Grab1 $a.Out 'T-LISTED\|\d+\|rc=(\d+)'
$now   = Grab1 $a.Out 'NOW\|([^\r\n]+)'

$gatesDisabled = (($vs -ceq '404') -and ($vsc -ceq 'VOICE_STUDIO_OFF') -and
                  ($ee -ceq '404') -and ($eec -ceq 'EPISODE_EDIT_OFF'))
$devRestored   = (($fp -ceq $REC_FP) -and ($ln -ceq [string]$REC_LINES) -and ($st -ceq $REC_STAT) -and
                  ($fvs -ceq '0') -and ($fee -ceq '0'))
$retainedKept  = (($bkR -ceq 'yes') -and ($fsR -ceq 'yes'))

Note "   box time now                     : $now"
Note "   voice-studio gate (no token)     : $vs $vsc"
Note "   episodes/:ep/edit gate (no token): $ee $eec"
Note "   both gates confirmed disabled    : $gatesDisabled"
Note "   dev.env restored to the baseline : $devRestored (fp match $($fp -ceq $REC_FP), lines $ln, $st)"
Note "   retained backup and failsafe kept: $retainedKept"
Note "   timer LoadState / is-active      : '$tLoad' / '$tAct'"
Note "   service is-active / Result       : '$sAct' / '$sRes'"
Note "   next activation mono / real      : '$tMono' / '$tReal'"
Note "   LastTriggerUSec                  : '$tLast'"
Note "   listed among timers              : $tList (rc $tListRc)"

$jrnl = @([regex]::Matches($a.Out, 'JRNL\|([^\r\n]*)') | ForEach-Object { $_.Groups[1].Value })
$firedEvidence = @($jrnl | Where-Object { $_ -cmatch 'Started|RESTORE2-RESULT|DISABLED-CONFIRMED' })
$hasFired = (($tLast -cne '' -and $tLast -cne '0' -and $tLast -cne 'n/a') -or $firedEvidence.Count -gt 0)
Note "   journal lines for this unit      : $($jrnl.Count)"
if ($hasFired) {
  Write-Host '   *** THIS TIMER HAS ALREADY FIRED. Its result is reported, not assumed.' -ForegroundColor Yellow
  foreach ($l in $firedEvidence) { Note "     $(Scrub $l)" }
  $rr = Grab1 $a.Out 'RESTORE2-RESULT=(\S+)'
  if ($null -ne $rr) { Note "     the rollback's own RESULT line: RESTORE2-RESULT=$rr" }
  else { Note '     no RESTORE2-RESULT line is present in the retained journal window' }
} else {
  Note '   no evidence in the journal or LastTriggerUSec that it has fired'
}

$timerLive = (@('active','activating','reloading','deactivating') -ccontains ([string]$tAct).Trim().ToLower())
$timerPending = (($tMono -cnotmatch '^(0|n/a|infinity|)$') -or ($tReal -cnotmatch '^(0|n/a|infinity|)$'))
$timerGone = (($tLoad -ceq 'not-found') -and ($tList -ceq '0'))
Note "   timer live / pending / collected : $timerLive / $timerPending / $timerGone"

# ---------------------------------------------------------------------------
# The decision. The CLEAR runs only on the conditions Evoni set.
# ---------------------------------------------------------------------------
if (-not $gatesDisabled) {
  Write-Host "`n*** STOP. A gate did not confirm disabled. The timer is LEFT AS IT IS." -ForegroundColor Red
  Write-Host '*** A live failsafe is protective while a gate may be open. Paste this and stop.' -ForegroundColor Red
  exit 3
}
if (-not $devRestored) {
  Write-Host "`n*** STOP. dev.env does not match the established baseline. Timer LEFT AS IT IS." -ForegroundColor Red
  exit 3
}
if (-not $retainedKept) {
  Write-Host "`n*** STOP. A retained artefact is missing. Timer LEFT AS IT IS." -ForegroundColor Red
  exit 3
}
Step 'restoration baseline confirmed: both gates disabled, dev.env restored, retained artefacts present'

if ($timerGone -and -not $timerLive -and -not $timerPending) {
  Head 'NOTHING TO CLEAR'
  Note '   the transient unit has already been collected: LoadState not-found and it is'
  Note '   not listed among timers. There is nothing left to fire and nothing to stop.'
  Write-Host "`nWINDOW CLOSED. Paste everything above for the record." -ForegroundColor Green
  exit 0
}

Head 'CLEAR: the reviewed procedure, against this unit only'
$c = Ssm "clear $UNIT_FAILSAFE (baseline confirmed; this unit only)" $CLEAR
$cStopRc  = Grab1 $c.Out 'CLEAR-STOP-RC\|(-?\d+)'
$cLoad    = Grab1 $c.Out 'CLEAR-LOADSTATE\|([^|\r\n]*)\|rc='
$cLoadRc  = Grab1 $c.Out 'CLEAR-LOADSTATE\|[^|\r\n]*\|rc=(\d+)'
$cTimer   = Grab1 $c.Out 'CLEAR-TIMER-ACTIVE\|([^|\r\n]*)\|rc='
$cSvc     = Grab1 $c.Out 'CLEAR-SERVICE-ACTIVE\|([^|\r\n]*)\|rc='
$cArmed   = Grab1 $c.Out 'CLEAR-ARMED-COUNT\|(\d+)\|rc='
$cArmedRc = Grab1 $c.Out 'CLEAR-ARMED-COUNT\|\d+\|rc=(\d+)'
$deadStates = '^(inactive|failed|unknown)$'
$cleared = (($c.Out -match 'CLEAR-DONE') -and
            ($c.Out -notmatch 'CLEAR-NOT-CONFIRMED') -and
            ($null -ne $cArmed) -and ([int]$cArmed -eq 0) -and
            ($cArmedRc -ceq '0') -and ($cLoadRc -ceq '0') -and
            ($cTimer -cmatch $deadStates) -and ($cSvc -cmatch $deadStates))
Note "   stop rc=$cStopRc  LoadState='$cLoad'(rc $cLoadRc)  timer='$cTimer'  service='$cSvc'  armed=$cArmed(rc $cArmedRc)"
Note "   CLEAR confirmed by re-reading the box's own measurements: $cleared"
foreach ($w in [regex]::Matches($c.Out, 'CLEAR-WHY\|([^\r\n]*)')) { Write-Host "   why not: $($w.Groups[1].Value)" -ForegroundColor Yellow }

# ---------------------------------------------------------------------------
# PHASE C -- an independent read, after the clear. No restart, no gate change.
# ---------------------------------------------------------------------------
$AFTER = @'
set -u
U=__UNIT__
RU=__RETAINED_UNIT__
PROBE=00000000-0000-4000-8000-000000000000
code() { curl -s -m 15 -o /tmp/d5bclose.body -w '%{http_code}' "$1"; }
errcode() { python3 -c 'import json
try: print(json.load(open("/tmp/d5bclose.body")).get("code") or "-")
except Exception: print("-")'; }
echo "AFTER-T-LOADSTATE|$(systemctl show "$U.timer" -p LoadState --value 2>/dev/null)"
echo "AFTER-T-ACTIVE|$(systemctl is-active "$U.timer" 2>/dev/null || true)"
echo "AFTER-S-ACTIVE|$(systemctl is-active "$U.service" 2>/dev/null || true)"
echo "AFTER-T-NEXT-MONO|$(systemctl show "$U.timer" -p NextElapseUSecMonotonic --value 2>/dev/null)"
echo "AFTER-T-NEXT-REAL|$(systemctl show "$U.timer" -p NextElapseUSecRealtime --value 2>/dev/null)"
TL=$(systemctl list-timers --all --no-pager 2>/dev/null); TLRC=$?
echo "AFTER-T-LISTED|$(printf '%s\n' "$TL" | grep -c "$U\.timer")|rc=$TLRC"
echo "AFTER-RETAINED-LISTED|$(printf '%s\n' "$TL" | grep -c "$RU\.timer")"
echo "AFTER-RETAINED-ACTIVE|$(systemctl is-active "$RU.timer" 2>/dev/null || true)"
echo "AFTER-RETAINED-FILE|$(test -e __RETAINED_FAILSAFE__ && echo yes || echo no)"
echo "AFTER-TWOGATE-FILE|$(test -e __PATH__ && echo yes || echo no)"
GS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); GC=$(errcode)
echo "AFTER-GATE-VS|$GS|$GC"
ES=$(code "http://127.0.0.1:3002/api/v1/episodes/$PROBE/edit"); EC=$(errcode)
echo "AFTER-GATE-EE|$ES|$EC"
echo "AFTER-HEALTH|$(code http://127.0.0.1:3002/health)"
rm -f /tmp/d5bclose.body
echo AFTER-DONE
'@
$AFTER = $AFTER.Replace('__UNIT__', $UNIT_FAILSAFE).Replace('__RETAINED_UNIT__', $RETAINED_UNIT)
$AFTER = $AFTER.Replace('__PATH__', $FAILSAFE_PATH).Replace('__RETAINED_FAILSAFE__', $RETAINED_FAILSAFE)
if ($AFTER -cmatch '__[A-Z0-9_]+__') { Die 'the after payload did not expand its names' }
Interlock $AFTER $false | Out-Null
$b = Ssm 'independent confirmation after the clear (read only)' $AFTER
if ($b.Out -notmatch 'AFTER-DONE') { Die 'the confirmation read did not complete' }

$bLoad = Grab1 $b.Out 'AFTER-T-LOADSTATE\|([^\r\n]*)'
$bAct  = Grab1 $b.Out 'AFTER-T-ACTIVE\|([^\r\n]*)'
$bSvc  = Grab1 $b.Out 'AFTER-S-ACTIVE\|([^\r\n]*)'
$bMono = Grab1 $b.Out 'AFTER-T-NEXT-MONO\|([^\r\n]*)'
$bReal = Grab1 $b.Out 'AFTER-T-NEXT-REAL\|([^\r\n]*)'
$bList = Grab1 $b.Out 'AFTER-T-LISTED\|(\d+)\|rc='
$bListRc = Grab1 $b.Out 'AFTER-T-LISTED\|\d+\|rc=(\d+)'
$bVs   = Grab1 $b.Out 'AFTER-GATE-VS\|(\d+\|\S+)'
$bEe   = Grab1 $b.Out 'AFTER-GATE-EE\|(\d+\|\S+)'
$bRetF = Grab1 $b.Out 'AFTER-RETAINED-FILE\|(\w+)'
$bRetA = Grab1 $b.Out 'AFTER-RETAINED-ACTIVE\|([^\r\n]*)'

$notLive    = ($bAct -cmatch $deadStates) -or ($bLoad -ceq 'not-found')
$noPending  = (($bMono -cmatch '^(0|n/a|infinity)$') -or ($bMono -ceq '' -and $bLoad -ceq 'not-found')) -and
              (($bReal -cmatch '^(0|n/a|infinity)$') -or ($bReal -ceq '' -and $bLoad -ceq 'not-found'))
$notListed  = ($bList -ceq '0') -and ($bListRc -ceq '0')
$closed     = $cleared -and $notLive -and $noPending -and $notListed

Head 'CLOSURE'
Note "   timer LoadState / is-active      : '$bLoad' / '$bAct'"
Note "   service is-active                : '$bSvc'"
Note "   pending activation mono / real   : '$bMono' / '$bReal'"
Note "   listed among timers              : $bList (rc $bListRc)"
Note "   not live / no pending / unlisted : $notLive / $noPending / $notListed"
Note "   both gates still disabled        : VS $bVs   EE $bEe"
Note "   retained one-gate failsafe file  : $bRetF   its timer is-active: '$bRetA'"
Note "   this window's failsafe script    : $(Grab1 $b.Out 'AFTER-TWOGATE-FILE\|(\w+)') (retained on purpose, not deleted)"
Note "   episode-api was NOT restarted by this script"
if ($closed) {
  Write-Host "`nWINDOW CLOSED. Timer inactive, nothing pending, both gates disabled." -ForegroundColor Green
} else {
  Write-Host "`n*** NOT CLOSED. Treat the timer as possibly live and report this." -ForegroundColor Red
}
Write-Host "`nSSM command ids: $($a.Id), $($c.Id), $($b.Id)"
Write-Host 'Paste everything above, from the first == line, back for review.' -ForegroundColor Green
if (-not $closed) { exit 4 }
