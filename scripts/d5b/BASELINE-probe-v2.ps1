# ============================================================================
# BASELINE-probe-v2.ps1  --  fresh READ-ONLY development baseline probe
# Windows PowerShell 5.1.  Authorized by Evoni, "E1 Final Readiness Decision"
# (2026-12-08): "I authorize one fresh read-only development baseline probe
# from the Windows laptop using the existing reviewed SSM procedure."
#
# WHAT THIS DOES
#   One SSM AWS-RunShellScript against the development box, using the same
#   read-only reads the reviewed E1 window already performs in its preflight
#   (E1-window-v10.ps1 PHASE 2) and the same payload-scanning interlock as
#   EPISODE-EDIT-probe-v1.ps1. It then reports PASS / FAIL / NOT CONFIRMED
#   for each of the eleven confirmations in the authorization, and diffs the
#   measurement against the recorded 2026-12-08 state.
#
# WHAT IT DOES NOT DO
#   It changes NOTHING. No flag is set or cleared, no environment file is
#   written, no service is restarted or started, no timer is armed or cleared,
#   no dialogue is placed, no deploy, no E2. The only filesystem write in the
#   whole payload is curl's own response buffer at /tmp/d5bprobe.body, which
#   is removed at the end; the interlock below refuses any other write, any
#   other redirection, any HTTP method but GET, and any systemctl subcommand
#   but is-active / is-enabled / list-timers / --version.
#
#   It does not alter E1-window-v10.ps1 or its execution guard.
#
# SECRETS
#   dev.env and app.env hold database credentials. This NEVER prints a file
#   and never prints a process environment. It greps the four flag names by
#   exact prefix and prints only those lines; a flag's value is "on" or "off",
#   not a secret. dev.env's SHA-256 is a hash, not content. Scrub() strips
#   anything credential-shaped from the console as a second line of defence.
#
# USAGE
#   powershell -ExecutionPolicy Bypass -File scripts\d5b\BASELINE-probe-v2.ps1
# ============================================================================

[CmdletBinding()] param(
  [string]$InstanceId = "i-016395bb5f7a51a0b",
  [string]$Region     = "us-east-1"
)
$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'

# --- the recorded 2026-12-08 state this probe is compared against ----------
$REC_FP        = 'f4840e3b60bb419d8c1420c5ab010d0a11818138f4ab1e022e7cfd6e9db58612'
$REC_LINES     = 19
$REC_STAT      = 'ubuntu:ubuntu|600'
$REC_REVISION  = '5cb756789dad23383dd8001dc4ec8132340bd0b2'
$REC_API_PID   = '368662'
$REC_API_RST   = 28
$REC_WRK_RST   = 1

# --- artefact names (identical to E1-window-v10.ps1:130-146) ---------------
$RETAINED_BACKUP   = 'dev.env.pre-d5b-stageA'
$RETAINED_FAILSAFE = '/root/d5b-e1-failsafe.sh'
$RETAINED_UNIT     = 'd5b-e1-failsafe'
$BACKUP2_NAME      = 'dev.env.pre-d5b-twogate'
$FAILSAFE_PATH     = '/root/d5b-e1-twogate-failsafe.sh'
$UNIT_FAILSAFE     = 'd5b-e1-twogate-failsafe'

$script:LastOk = 'start'
function Head($m) { Write-Host "`n== $m" -ForegroundColor Cyan }
function Note($m) { Write-Host $m }
function Step($n) { $script:LastOk = $n; Write-Host "  ok: $n" -ForegroundColor DarkGray }
function Scrub($s) {
  $t = [string]$s
  $t = [regex]::Replace($t, '(?i)(PASSWORD=)\S+',   '${1}REDACTED')
  $t = [regex]::Replace($t, '(?i)(SECRET\w*=)\S+',  '${1}REDACTED')
  $t = [regex]::Replace($t, '(?i)(TOKEN=)\S+',      '${1}REDACTED')
  $t = [regex]::Replace($t, '(?i)(_KEY=)\S+',       '${1}REDACTED')
  $t = [regex]::Replace($t, '(?i)(postgres(ql)?://)[^@\s]+@', '${1}REDACTED@')
  return $t
}
function Die($m) { throw "STOP after '$($script:LastOk)': $(Scrub $m)" }

# Grab1 returns $null when the key was not emitted at all, so "not measured"
# is never silently read as a measured zero.
function Grab1($text, $pat) {
  $m = [regex]::Match([string]$text, $pat)
  if (-not $m.Success) { return $null }
  return $m.Groups[1].Value
}

# ---------------------------------------------------------------------------
# The read-only payload.
# ---------------------------------------------------------------------------
$PAYLOAD = @'
set -u
U=ubuntu; H=/home/$U; C=$H/.config/episode-dev; A=$H/episode-metadata
E=$C/dev.env; AE=$C/app.env
PROBE=00000000-0000-4000-8000-000000000000
FLAGS="EPISODE_EDIT VOICE_STUDIO VOICE_FROM_FOOTAGE GENERATION_WORKER_ENABLED"
# pm2 belongs to ubuntu. SSM runs as root and root's pm2 daemon knows nothing
# of these processes. Same idiom the reviewed window uses. Reading only.
as() { sudo -u "$U" -H bash -lc "$1"; }
code() { curl -s -m 15 -o /tmp/d5bprobe.body -w '%{http_code}' "$1"; }
errcode() { python3 -c 'import json
try: print(json.load(open("/tmp/d5bprobe.body")).get("code") or "-")
except Exception: print("-")'; }

echo "== item 1  both gate flags in dev.env and app.env"
for f in "$E" "$AE"; do
  n=$(basename "$f")
  if ! test -r "$f"; then echo "GATE|$n|UNREADABLE|-"; continue; fi
  for k in $FLAGS; do
    CNT=$(grep -c "^$k=" "$f")
    # V is read to be CLASSIFIED and is never printed.
    V=$(grep "^$k=" "$f" | head -1 | cut -d= -f2- | tr -d ' ')
    if test "$CNT" = 0; then CL=absent
    elif test "x$V" = xon; then CL=on
    elif test "x$V" = xoff; then CL=off
    else CL=unexpected; fi
    echo "GATE|$n|$k|count=$CNT|class=$CL"
  done
done

echo "== item 2  running API behaviour (both gates asked separately, no token)"
echo "HEALTH|$(code http://127.0.0.1:3002/health)"
GS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); GC=$(errcode)
echo "GATE-VS-HTTP|$GS|$GC"
ES=$(code "http://127.0.0.1:3002/api/v1/episodes/$PROBE/edit"); EC=$(errcode)
echo "GATE-EE-HTTP|$ES|$EC"
echo "AUTH-GUARD|$(code http://127.0.0.1:3002/api/v1/shows)"
if test "$GS" = 404 -a "$GC" = VOICE_STUDIO_OFF; then echo "GATE-VS=DISABLED-CONFIRMED"; else echo "GATE-VS=NOT-DISABLED-INVESTIGATE"; fi
if test "$ES" = 404 -a "$EC" = EPISODE_EDIT_OFF; then echo "GATE-EE=DISABLED-CONFIRMED"; else echo "GATE-EE=NOT-DISABLED-INVESTIGATE"; fi

echo "== item 3  dev.env fingerprint, line count, permissions"
echo "DEVENV-FP|$(grep -v '^VOICE_STUDIO=' "$E" | grep -v '^EPISODE_EDIT=' | sha256sum | cut -d' ' -f1)"
echo "DEVENV-LINES|$(wc -l < "$E")"
echo "DEVENV-STAT|$(stat -c '%U:%G|%a' "$E")"

echo "== item 4  application revision in use"
echo "REVISION|$(as "git -C '$A' rev-parse HEAD")"
echo "ENVLINK|$(readlink -f "$A/.env")"

echo "== items 5, 6  pm2 inventory, episode-api / episode-worker / voice worker"
as 'pm2 jlist' | python3 -c 'import json,sys
try:
  for a in json.load(sys.stdin):
    print("PM2INV|%s|%s|%s|%s" % (a["name"], a["pm2_env"]["status"], a["pm2_env"]["restart_time"], a.get("pid") or 0))
except Exception as e: print("PM2INV|UNREADABLE|-|-|-")'
VW=$(as 'pm2 jlist' | python3 -c 'import json,sys
try: print(sum(1 for a in json.load(sys.stdin) if a["name"]=="episode-voice-worker" and a["pm2_env"]["status"]=="online"))
except Exception: print("?")')
echo "VOICEWORKER-ONLINE|$VW"
VWP=$(as 'pm2 jlist' | python3 -c 'import json,sys
try: print(sum(1 for a in json.load(sys.stdin) if a["name"]=="episode-voice-worker"))
except Exception: print("?")')
echo "VOICEWORKER-PRESENT|$VWP"

echo "== item 7  voice generation disabled"
PID=$(as 'pm2 jlist' | python3 -c 'import json,sys
try:
  for a in json.load(sys.stdin):
    if a.get("name")=="episode-api": print(a.get("pid") or 0)
except Exception: pass' | head -1)
echo "API-PID|${PID:-none}"
if test -n "${PID:-}" && test "${PID:-0}" != "0" && test -r "/proc/${PID:-0}/environ"; then
  for k in $FLAGS; do
    CNT=$(tr '\0' '\n' < /proc/$PID/environ | grep -c "^$k=")
    # classified, never printed
    V=$(tr '\0' '\n' < /proc/$PID/environ | grep "^$k=" | head -1 | cut -d= -f2- | tr -d ' ')
    if test "$CNT" = 0; then CL=absent
    elif test "x$V" = xon; then CL=on
    elif test "x$V" = xoff; then CL=off
    else CL=unexpected; fi
    echo "PROC|$k|count=$CNT|class=$CL"
  done
  echo "PROC|TOTALVARS|count=$(tr '\0' '\n' < /proc/$PID/environ | grep -c '=')"
else
  echo "PROC|NOT-INSPECTABLE|-"
fi
WD=$(as "pm2 logs episode-worker --nostream --lines 200 --raw 2>/dev/null" | grep -c 'Generation worker is disabled')
echo "WORKER-SAYS-DISABLED|$WD"

echo "== items 8, 9  retained Stage A backup, retained one-gate failsafe and its timer"
echo "BACKUP-RETAINED|$(test -e "$C/__RETAINED_BACKUP__" && echo yes || echo no)"
echo "FAILSAFE-RETAINED|$(test -e __RETAINED_FAILSAFE__ && echo yes || echo no)"
echo "TIMER-RETAINED-ACTIVE|$(systemctl is-active '__RETAINED_UNIT__.timer' 2>/dev/null || true)"
echo "TIMER-RETAINED-LISTED|$(systemctl list-timers --all --no-pager 2>/dev/null | grep -c '__RETAINED_UNIT__\.timer')"
echo "SERVICE-RETAINED-ACTIVE|$(systemctl is-active '__RETAINED_UNIT__.service' 2>/dev/null || true)"
echo "UNITFILE-RETAINED|$(test -e /etc/systemd/system/__RETAINED_UNIT__.timer -o -e /run/systemd/transient/__RETAINED_UNIT__.timer && echo yes || echo no)"

echo "== item 10  the two-gate artefacts must NOT already exist"
echo "BACKUP-NEW|$(test -e "$C/__BACKUP2__" && echo yes || echo no)"
echo "FAILSAFE-NEW|$(test -e __FAILSAFE2__ && echo yes || echo no)"
echo "TIMER-NEW-ACTIVE|$(systemctl is-active '__FAILSAFE_UNIT__.timer' 2>/dev/null || true)"
echo "TIMER-NEW-LISTED|$(systemctl list-timers --all --no-pager 2>/dev/null | grep -c '__FAILSAFE_UNIT__\.timer')"
echo "UNITFILE-NEW|$(test -e /etc/systemd/system/__FAILSAFE_UNIT__.timer -o -e /run/systemd/transient/__FAILSAFE_UNIT__.timer && echo yes || echo no)"
echo "TIMER-PROBE-LISTED|$(systemctl list-timers --all --no-pager 2>/dev/null | grep -c 'd5b-e1-probe')"

rm -f /tmp/d5bprobe.body
echo PROBE-DONE
'@

# --- name substitution, with a hard stop on anything left unexpanded -------
Head 'payload preparation'
$PAYLOAD = $PAYLOAD.Replace('__RETAINED_BACKUP__', $RETAINED_BACKUP)
$PAYLOAD = $PAYLOAD.Replace('__RETAINED_FAILSAFE__', $RETAINED_FAILSAFE)
$PAYLOAD = $PAYLOAD.Replace('__RETAINED_UNIT__', $RETAINED_UNIT)
$PAYLOAD = $PAYLOAD.Replace('__BACKUP2__', $BACKUP2_NAME)
$PAYLOAD = $PAYLOAD.Replace('__FAILSAFE2__', $FAILSAFE_PATH)
$PAYLOAD = $PAYLOAD.Replace('__FAILSAFE_UNIT__', $UNIT_FAILSAFE)
if ($PAYLOAD -cmatch '__[A-Z0-9_]+__') {
  Die "the payload still carries an unexpanded placeholder: $([regex]::Match($PAYLOAD,'__[A-Z0-9_]+__').Value)"
}
Step 'artefact names expanded'

# ---------------------------------------------------------------------------
# The read-only interlock. "Read only" is a property of the code, not a claim.
# ---------------------------------------------------------------------------
Head 'read-only interlock'
$TMPBODY = '/tmp/d5bprobe.body'
$scan = $PAYLOAD.Replace('2>/dev/null', '').Replace('2>&1', '')

# Multi-word write forms, refused by substring. The single-word write verbs
# that used to sit in this list (cp, mv, tee, chmod and the rest) were
# written space-padded, so a line BEGINNING "cp -p ..." walked straight past
# them. They are refused by command position below instead, which does not
# depend on what surrounds the word. The prose word "installed" in an echo
# label also used to trip the substring 'install' here and so made a positive
# control pass for the wrong reason; command position has no such collision.
$forbidden = @('sed -i', 'pm2 restart', 'pm2 stop', 'pm2 start', 'pm2 delete', 'pm2 env',
               'pm2 reload', 'pm2 save', 'pm2 kill', 'systemd-run', 'psql', 'apt-get',
               'pkill', 'ln -s', '>>', 'systemctl start', 'systemctl stop',
               'systemctl restart', 'systemctl enable', 'systemctl disable',
               'systemctl daemon-reload', 'systemctl reset-failed', 'systemctl kill',
               'systemctl set-', 'systemctl mask', 'systemctl unmask',
               '-X POST', '-X PUT', '-X DELETE', '-X PATCH', '--data',
               '--upload-file', 'git checkout', 'git pull', 'git reset', 'git fetch',
               'git commit', 'git clean', 'aws ')
foreach ($f in $forbidden) {
  if ($scan.Contains($f)) { Die "BLOCKED: the payload contains '$f'; this probe must be read only" }
}

# Command position. An ALLOWLIST: any command token not named here refuses the
# payload, so a write verb cannot pass by being spelled differently. Python
# bodies are collapsed first so their keywords are not read as commands.
$CMD_OK = @('-', 'NOT-INSPECTABLE', 'PID', 'TOTALVARS', 'UNREADABLE', 'as', 'basename',
            'code', 'continue', 'curl', 'cut', 'do', 'done', 'echo', 'elif', 'else', 'errcode',
            'fi', 'for', 'grep', 'head', 'if', 'python3', 'readlink', 'rm', 'set',
            'sha256sum', 'stat', 'sudo', 'systemctl', 'test', 'then', 'tr', 'true', 'wc')
$sqz = [regex]::Replace($scan, "(?s)python3 -c '.*?'", 'python3 -c PYBODY')
foreach ($line in ($sqz -split "`n")) {
  foreach ($mm in [regex]::Matches($line, '(?:^|[;|&]|\$\(|`|\{\s)\s*([A-Za-z0-9_./-]+)(\s*=)?')) {
    if ($mm.Groups[2].Success) { continue }
    if ($CMD_OK -cnotcontains $mm.Groups[1].Value) {
      Die "BLOCKED: '$($mm.Groups[1].Value)' is not an allowed read-only command"
    }
  }
}
# as() hands a string to the ubuntu shell, so its own first word is a command
# too and the rule above cannot see it inside the quotes.
$AS_OK = @('^pm2 jlist$',
           '^pm2 logs episode-worker --nostream --lines 200 --raw$',
           '^git -C .\S+. rev-parse HEAD$')
$SQ = [string][char]39
$DQ = [string][char]34
$asPats = @(("as\s+" + $SQ + "([^" + $SQ + "]*)" + $SQ),
            ("as\s+" + $DQ + "([^" + $DQ + "]*)" + $DQ))
$asFound = @()
foreach ($ap in $asPats) {
  foreach ($mm in [regex]::Matches($sqz, $ap)) { $asFound += ([string]$mm.Groups[1].Value).Trim() }
}
if ($asFound.Count -eq 0) { Die 'BLOCKED: the as() inspection found no commands; it is not reading the payload' }
foreach ($whole in $asFound) {
  $okAs = $false
  foreach ($pat in $AS_OK) { if ($whole -cmatch $pat) { $okAs = $true } }
  if (-not $okAs) { Die "BLOCKED: as() runs '$whole', which is not an allowed read-only command" }
}

# Every removal must be exactly the curl response buffer, nothing else.
foreach ($mm in [regex]::Matches($scan, 'rm\s+[^\r\n]*')) {
  if ($mm.Value.Trim() -cne ("rm -f " + $TMPBODY)) { Die "BLOCKED: unexpected removal '$($mm.Value.Trim())'" }
}
# Every redirection must target the curl response buffer. 2>/dev/null and 2>&1
# were stripped above, so anything left is a real write.
foreach ($line in ($scan -split "`n")) {
  if ($line -cmatch '[^0-9&]>') {
    if ($line -cnotmatch ([regex]::Escape('-o ' + $TMPBODY))) {
      Die "BLOCKED: output redirection outside the response buffer: $($line.Trim())"
    }
  }
}
# Every systemctl use must be one of the four read-only subcommands.
foreach ($line in ($scan -split "`n")) {
  if ($line.Contains('systemctl')) {
    foreach ($mm in [regex]::Matches($line, 'systemctl\s+(\S+)')) {
      if ($mm.Groups[1].Value -cnotmatch '^(is-active|is-enabled|list-timers|--version)$') {
        Die "BLOCKED: systemctl subcommand '$($mm.Groups[1].Value)' is not read only"
      }
    }
  }
}
# No flag line may be printed. The payload reports counts and a classification
# only; an echo that interpolates a grep of a flag line, or the old `line=`
# key, is refused. Correction 1, Evoni 2026-12-08.
foreach ($line in ($scan -split "`n")) {
  if ($line -cmatch '^\s*echo\s' -or $line -cmatch 'echo\s+"') {
    if ($line -cmatch 'line=') { Die "BLOCKED: an echo carries a 'line=' key: $($line.Trim())" }
    foreach ($sub in [regex]::Matches($line, '\$\(([^()]*)\)')) {
      $body = $sub.Groups[1].Value
      if ($body -cmatch 'grep\s' -and $body -cnotmatch 'sha256sum|wc\s+-|grep\s+-c') {
        Die "BLOCKED: an echo interpolates a grep whose output is not reduced to a hash or a count: $($line.Trim())"
      }
    }
    if ($line -cmatch 'echo[^\r\n]*\$V\b') { Die "BLOCKED: an echo carries a raw flag value: $($line.Trim())" }
  }
}

# The one curl invocation must be exactly the GET-only helper, character for
# character. A prefix match would have let an appended -d or -T through.
$CURL_OK = 'code() { curl -s -m 15 -o ' + $TMPBODY + ' -w ''%{http_code}'' "$1"; }'
$curlSeen = 0
foreach ($line in ($scan -split "`n")) {
  if ($line.Contains('curl')) {
    $curlSeen = $curlSeen + 1
    if ($line.Trim() -cne $CURL_OK) { Die "BLOCKED: unexpected curl invocation: $($line.Trim())" }
  }
}
if ($curlSeen -ne 1) { Die "BLOCKED: expected exactly one curl invocation, found $curlSeen" }
Note "   payload is $($PAYLOAD.Length) bytes"
Note '   commands are allowlisted by position; the only write is curl''s response buffer'
Note '   systemctl limited to is-active / is-enabled / list-timers; curl limited to GET'
Note '   no flag value is ever printed: counts and an on/off/unexpected class only'
Step 'payload scanned and accepted as read only'

# --- SSM -------------------------------------------------------------------
Head "SSM to $InstanceId ($Region)"
$tmp = [IO.Path]::GetTempFileName()
$pf  = $null
try {
  # CRLF: this file is checked out with CRLF (.gitattributes `* text=auto`) and
  # a trailing \r would turn `set -u` into `set -u\r` under bash on the box.
  [IO.File]::WriteAllText($tmp, ($PAYLOAD -replace "`r`n", "`n"), (New-Object Text.UTF8Encoding($false)))
  $json = @{ commands = @(([IO.File]::ReadAllText($tmp)) -split "`n") } | ConvertTo-Json -Depth 4 -Compress
  $pf = [IO.Path]::GetTempFileName()
  [IO.File]::WriteAllText($pf, $json, (New-Object Text.UTF8Encoding($false)))
  $cmdId = & aws ssm send-command --instance-ids $InstanceId --document-name 'AWS-RunShellScript' `
             --parameters "file://$pf" --region $Region --query 'Command.CommandId' --output text
  if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($cmdId)) { Die 'send-command did not return a command id' }
  Note "   command id: $cmdId"
  $status = ''
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 5
    $status = & aws ssm get-command-invocation --command-id $cmdId --instance-id $InstanceId --region $Region --query 'Status' --output text 2>$null
    if ($status -in @('Success','Failed','Cancelled','TimedOut')) { break }
  }
  Note "   status: $status"
  $out = & aws ssm get-command-invocation --command-id $cmdId --instance-id $InstanceId --region $Region --query 'StandardOutputContent' --output text 2>$null
  $err = & aws ssm get-command-invocation --command-id $cmdId --instance-id $InstanceId --region $Region --query 'StandardErrorContent' --output text 2>$null
  $text = (($out -join "`n") -replace "`r", '')
  if ($status -ne 'Success') { Note "   stderr: $(Scrub ($err -join ' '))" }
  if ($text -notmatch 'PROBE-DONE') { Die "the probe did not complete (status $status)" }
  Step 'probe completed on the box'

  Head 'OBSERVED STATE (raw, as measured)'
  foreach ($line in ($text -split "`n")) {
    $l = $line.Trim()
    if ($l.Length -gt 0) { Note "  $(Scrub $l)" }
  }

  # -------------------------------------------------------------------------
  # Verdicts. Unmeasured is NEVER folded into FAIL: it reads NOT CONFIRMED.
  # -------------------------------------------------------------------------
  $script:Rows = @()
  function Row($n, $what, $verdict, $measured) {
    $script:Rows += [pscustomobject]@{ N = $n; What = $what; Verdict = $verdict; Measured = $measured }
  }
  # Correction 2, Evoni 2026-12-08. A timer counts as not armed only on a
  # measurement that says so: 'inactive', or an ambiguous state together with
  # positive evidence that no unit file exists. 'active', 'activating',
  # 'reloading' and 'deactivating' are all armed or changing state and FAIL.
  # 'failed', 'unknown' and an empty answer are ambiguous: they read
  # NOT CONFIRMED unless the unit is positively absent. Inactivity is never
  # inferred from an ambiguous result.
  function TimerVerdict($act, $unitfile) {
    if ($null -eq $act) { return 'NOT CONFIRMED' }
    $a = ([string]$act).Trim().ToLower()
    if (@('active','activating','reloading','deactivating') -ccontains $a) { return 'FAIL' }
    if ($a -ceq 'inactive') { return 'PASS' }
    if (@('failed','unknown','') -ccontains $a) {
      if ($unitfile -ceq 'no') { return 'PASS' }
      return 'NOT CONFIRMED'
    }
    return 'NOT CONFIRMED'
  }
  function Judge($measured, $expected) {
    if ($null -eq $measured) { return 'NOT CONFIRMED' }
    if ([string]$measured -ceq [string]$expected) { return 'PASS' }
    return 'FAIL'
  }

  # item 1 -- both gate flags absent from dev.env and app.env
  $g = @{}
  foreach ($f in @('dev.env','app.env')) {
    foreach ($k in @('EPISODE_EDIT','VOICE_STUDIO','VOICE_FROM_FOOTAGE','GENERATION_WORKER_ENABLED')) {
      $g["$f/$k"] = Grab1 $text ("GATE\|" + [regex]::Escape($f) + "\|" + $k + "\|count=(\d+)")
    }
  }
  $cls = @{}
  foreach ($f in @('dev.env','app.env')) {
    foreach ($k in @('EPISODE_EDIT','VOICE_STUDIO','VOICE_FROM_FOOTAGE','GENERATION_WORKER_ENABLED')) {
      $cls["$f/$k"] = Grab1 $text ("GATE\|" + [regex]::Escape($f) + "\|" + $k + "\|count=\d+\|class=(\w+)")
    }
  }
  $gateKeys = @('dev.env/EPISODE_EDIT','dev.env/VOICE_STUDIO','app.env/EPISODE_EDIT','app.env/VOICE_STUDIO')
  $gateUnmeasured = @($gateKeys | Where-Object { $null -eq $g[$_] -or $null -eq $cls[$_] }).Count
  $gateNonZero    = @($gateKeys | Where-Object { $null -ne $g[$_] -and [int]$g[$_] -ne 0 }).Count
  $gateNotAbsent  = @($gateKeys | Where-Object { $null -ne $cls[$_] -and $cls[$_] -cne 'absent' }).Count
  if ($gateUnmeasured -gt 0) { $v1 = 'NOT CONFIRMED' }
  elseif ($gateNonZero -gt 0 -or $gateNotAbsent -gt 0) { $v1 = 'FAIL' }
  else { $v1 = 'PASS' }
  Row 1 'both gates absent from dev.env and app.env' $v1 (($gateKeys | ForEach-Object { "$_=$($g[$_])/$($cls[$_])" }) -join ' ')

  # item 2 -- running API consistent with both gates disabled
  $vsOk = ($text -cmatch 'GATE-VS=DISABLED-CONFIRMED')
  $eeOk = ($text -cmatch 'GATE-EE=DISABLED-CONFIRMED')
  $vsRaw = Grab1 $text 'GATE-VS-HTTP\|(\d+\|\S*)'
  $eeRaw = Grab1 $text 'GATE-EE-HTTP\|(\d+\|\S*)'
  if ($null -eq $vsRaw -or $null -eq $eeRaw) { $v2 = 'NOT CONFIRMED' } elseif ($vsOk -and $eeOk) { $v2 = 'PASS' } else { $v2 = 'FAIL' }
  Row 2 'running API behaviour: both gates disabled' $v2 "voice-studio=$vsRaw episodes/edit=$eeRaw"

  # item 3 -- dev.env fingerprint, lines, permissions
  $fp = Grab1 $text 'DEVENV-FP\|([0-9a-f]{64})'
  $ln = Grab1 $text 'DEVENV-LINES\|(\d+)'
  $st = Grab1 $text 'DEVENV-STAT\|(\S+)'
  $v3a = Judge $fp $REC_FP
  $v3b = Judge $ln ([string]$REC_LINES)
  $v3c = Judge $st $REC_STAT
  if ($v3a -eq 'PASS' -and $v3b -eq 'PASS' -and $v3c -eq 'PASS') { $v3 = 'PASS' }
  elseif ($v3a -eq 'NOT CONFIRMED' -or $v3b -eq 'NOT CONFIRMED' -or $v3c -eq 'NOT CONFIRMED') { $v3 = 'NOT CONFIRMED' }
  else { $v3 = 'FAIL' }
  Row 3 'dev.env fingerprint, line count, permissions' $v3 "fp=$($v3a) lines=$ln($v3b) stat=$st($v3c)"

  # item 4 -- installed revision unchanged
  $rev = Grab1 $text 'REVISION\|([0-9a-f]{40})'
  Row 4 'installed application revision unchanged' (Judge $rev $REC_REVISION) "HEAD=$rev"

  # items 5 -- episode-api and episode-worker
  $inv = @{}
  foreach ($mm in [regex]::Matches($text, 'PM2INV\|(\S+?)\|(\S+?)\|(\S+?)\|(\S+)')) {
    $inv[$mm.Groups[1].Value] = [pscustomobject]@{ Status = $mm.Groups[2].Value; Restarts = $mm.Groups[3].Value; Pid = $mm.Groups[4].Value }
  }
  $api = $inv['episode-api']; $wrk = $inv['episode-worker']
  if ($null -eq $api -or $null -eq $wrk) { $v5 = 'NOT CONFIRMED' }
  elseif ($api.Status -ceq 'online' -and $wrk.Status -ceq 'online') { $v5 = 'PASS' } else { $v5 = 'FAIL' }
  $apiTxt = 'episode-api=NOT MEASURED'
  if ($null -ne $api) { $apiTxt = "episode-api=$($api.Status) restarts=$($api.Restarts) pid=$($api.Pid)" }
  $wrkTxt = 'episode-worker=NOT MEASURED'
  if ($null -ne $wrk) { $wrkTxt = "episode-worker=$($wrk.Status) restarts=$($wrk.Restarts)" }
  Row 5 'episode-api and episode-worker status' $v5 "$apiTxt; $wrkTxt"

  # item 6 -- voice worker absent or offline
  $vwOnline  = Grab1 $text 'VOICEWORKER-ONLINE\|(\S+)'
  $vwPresent = Grab1 $text 'VOICEWORKER-PRESENT\|(\S+)'
  if ($null -eq $vwOnline -or $vwOnline -ceq '?') { $v6 = 'NOT CONFIRMED' }
  elseif ([int]$vwOnline -eq 0) { $v6 = 'PASS' } else { $v6 = 'FAIL' }
  Row 6 'episode-voice-worker absent or offline' $v6 "entries=$vwPresent online=$vwOnline"

  # item 7 -- voice generation disabled
  $pGen = Grab1 $text 'PROC\|GENERATION_WORKER_ENABLED\|count=(\d+)'
  $dGen = $g['dev.env/GENERATION_WORKER_ENABLED']
  $aGen = $g['app.env/GENERATION_WORKER_ENABLED']
  $wsd  = Grab1 $text 'WORKER-SAYS-DISABLED\|(\d+)'
  if ($null -eq $pGen -or $null -eq $dGen -or $null -eq $aGen) { $v7 = 'NOT CONFIRMED' }
  elseif ([int]$pGen -eq 0 -and [int]$dGen -eq 0 -and [int]$aGen -eq 0) { $v7 = 'PASS' } else { $v7 = 'FAIL' }
  $pGenCls = Grab1 $text 'PROC\|GENERATION_WORKER_ENABLED\|count=\d+\|class=(\w+)'
  if ($v7 -eq 'PASS' -and $pGenCls -cne 'absent') { $v7 = 'FAIL' }
  if ($v7 -eq 'PASS' -and $null -eq $pGenCls) { $v7 = 'NOT CONFIRMED' }
  Row 7 'voice generation disabled' $v7 "dev=$dGen app=$aGen proc=$pGen/$pGenCls worker-log-says-disabled=$wsd"

  # item 8 -- Stage A backup and one-gate failsafe file retained
  $bkRet = Grab1 $text 'BACKUP-RETAINED\|(\w+)'
  $fsRet = Grab1 $text 'FAILSAFE-RETAINED\|(\w+)'
  if ($null -eq $bkRet -or $null -eq $fsRet) { $v8 = 'NOT CONFIRMED' }
  elseif ($bkRet -ceq 'yes' -and $fsRet -ceq 'yes') { $v8 = 'PASS' } else { $v8 = 'FAIL' }
  Row 8 'Stage A backup and one-gate failsafe file retained' $v8 "$RETAINED_BACKUP=$bkRet $RETAINED_FAILSAFE=$fsRet"

  # item 9 -- the original one-gate TIMER must not be armed.
  # Evoni's correction, 2026-12-08: the first E1 window reported its timer
  # cleared, so "armed" is the wrong expectation. list-timers --all lists dead
  # units too, so the count is a diagnostic; is-active is the measurement.
  $tRetAct  = Grab1 $text 'TIMER-RETAINED-ACTIVE\|(\S*)'
  $tRetLst  = Grab1 $text 'TIMER-RETAINED-LISTED\|(\d+)'
  $tRetFile = Grab1 $text 'UNITFILE-RETAINED\|(\w+)'
  $v9 = TimerVerdict $tRetAct $tRetFile
  $tRetShow = $tRetAct
  if ([string]::IsNullOrEmpty($tRetShow)) { $tRetShow = '(empty answer)' }
  Row 9 'original one-gate timer inactive or absent' $v9 "is-active=$tRetShow unit-file=$tRetFile listed=$tRetLst"

  # item 10 -- none of the two-gate artefacts may already exist
  $bkNew    = Grab1 $text 'BACKUP-NEW\|(\w+)'
  $fsNew    = Grab1 $text 'FAILSAFE-NEW\|(\w+)'
  $tNewA    = Grab1 $text 'TIMER-NEW-ACTIVE\|(\S*)'
  $tNewL    = Grab1 $text 'TIMER-NEW-LISTED\|(\d+)'
  $tNewFile = Grab1 $text 'UNITFILE-NEW\|(\w+)'
  # The artefact check is kept separate from the timer-state check: a
  # pre-existing backup or failsafe file is a refusal on its own terms,
  # whatever the timer is doing.
  if ($null -eq $bkNew -or $null -eq $fsNew -or $null -eq $tNewL -or $null -eq $tNewFile) { $artNew = 'NOT CONFIRMED' }
  elseif ($bkNew -ceq 'no' -and $fsNew -ceq 'no' -and [int]$tNewL -eq 0 -and $tNewFile -ceq 'no') { $artNew = 'PASS' }
  else { $artNew = 'FAIL' }
  $tNewVerdict = TimerVerdict $tNewA $tNewFile
  if ($artNew -eq 'FAIL' -or $tNewVerdict -eq 'FAIL') { $v10 = 'FAIL' }
  elseif ($artNew -eq 'NOT CONFIRMED' -or $tNewVerdict -eq 'NOT CONFIRMED') { $v10 = 'NOT CONFIRMED' }
  else { $v10 = 'PASS' }
  $tNewShow = $tNewA
  if ([string]::IsNullOrEmpty($tNewShow)) { $tNewShow = '(empty answer)' }
  Row 10 'two-gate backup, failsafe and timer not already present' $v10 "$BACKUP2_NAME=$bkNew $FAILSAFE_PATH=$fsNew unit-file=$tNewFile listed=$tNewL is-active=$tNewShow (artefacts: $artNew; timer: $tNewVerdict)"

  Head 'CONFIRMATIONS'
  foreach ($r in $script:Rows) {
    $c = 'Green'
    if ($r.Verdict -eq 'FAIL') { $c = 'Red' }
    if ($r.Verdict -eq 'NOT CONFIRMED') { $c = 'Yellow' }
    Write-Host ("  {0,2}. {1,-13} {2}" -f $r.N, $r.Verdict, $r.What) -ForegroundColor $c
    Write-Host ("      measured: {0}" -f (Scrub $r.Measured)) -ForegroundColor DarkGray
  }

  Head 'DIFFERENCE FROM THE RECORDED 2026-12-08 STATE'
  $diffs = @()
  if ($null -ne $fp  -and $fp  -cne $REC_FP)                 { $diffs += "dev.env fingerprint changed: recorded $REC_FP, measured $fp" }
  if ($null -ne $ln  -and [int]$ln -ne $REC_LINES)           { $diffs += "dev.env line count changed: recorded $REC_LINES, measured $ln" }
  if ($null -ne $st  -and $st  -cne $REC_STAT)               { $diffs += "dev.env owner/mode changed: recorded $REC_STAT, measured $st" }
  if ($null -ne $rev -and $rev -cne $REC_REVISION)           { $diffs += "installed revision moved: recorded $REC_REVISION, measured $rev -- restore2.sh is PINNED to the recorded value and would abort" }
  if ($null -ne $api -and $api.Pid -cne $REC_API_PID)        { $diffs += "episode-api pid changed: recorded $REC_API_PID, measured $($api.Pid) (a restart since the probe; not in itself a problem)" }
  if ($null -ne $api -and [int]$api.Restarts -ne $REC_API_RST) { $diffs += "episode-api restart count: recorded $REC_API_RST, measured $($api.Restarts)" }
  if ($null -ne $wrk -and [int]$wrk.Restarts -ne $REC_WRK_RST) { $diffs += "episode-worker restart count: recorded $REC_WRK_RST, measured $($wrk.Restarts)" }
  if ($diffs.Count -eq 0) {
    Note '   no difference from the recorded state in any measured field.'
  } else {
    foreach ($d in $diffs) { Write-Host "   * $(Scrub $d)" -ForegroundColor Yellow }
  }

  Head 'SCOPE'
  Note '   This probe changed nothing. No gate enabled, no timer armed, no file'
  Note '   written, no service restarted, no dialogue placed, no deploy, no E2.'
  Note '   Phase 1C remains NO-GO.'
  Write-Host "`nPaste everything above, from the first == line, back for review." -ForegroundColor Green
}
finally {
  if (Test-Path $tmp) { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
  if ($pf -and (Test-Path $pf)) { Remove-Item $pf -Force -ErrorAction SilentlyContinue }
}
