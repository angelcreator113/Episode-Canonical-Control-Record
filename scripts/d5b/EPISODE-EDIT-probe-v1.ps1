# ============================================================================
# EPISODE-EDIT-probe-v1.ps1  --  read-only state of the EPISODE_EDIT gate
# Windows PowerShell 5.1.  Authorized by Evoni, "E1 Episode Editor Gate
# Discovery", authorized read-only verification item 1 (2026-12-08).
#
# WHAT THIS DOES
#   One SSM AWS-RunShellScript against the development box. It reports, for
#   the EPISODE_EDIT feature gate and the three flags E1 already tracks:
#     1. the value or absence in dev.env
#     2. the value or absence in app.env
#     3. the value or absence in the RUNNING episode-api process environment
#   plus dev.env's line count, owner/mode and fingerprint, so the state can
#   be compared with the filed E1 baseline.
#
# WHAT IT DOES NOT DO
#   It changes NOTHING. No flag is set or cleared, no file is written, no
#   service is restarted, no timer is armed, no API request is made. Before
#   the payload is sent it is scanned for write verbs and redirections and
#   refused if any is present, so "read only" is a property of the code.
#
# SECRETS
#   dev.env and app.env hold database credentials. This NEVER prints a file,
#   and never prints the process environment. It greps the four flag names by
#   exact prefix and prints only those lines. A flag's value is "on" or "off",
#   not a secret. dev.env's SHA-256 is a hash, not content. Scrub() strips
#   anything credential-shaped from the console as a second line of defence.
#
# USAGE
#   powershell -ExecutionPolicy Bypass -File scripts\d5b\EPISODE-EDIT-probe-v1.ps1
# ============================================================================

[CmdletBinding()] param(
  [string]$InstanceId = "i-016395bb5f7a51a0b",
  [string]$Region     = "us-east-1"
)
$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'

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
  return $t
}
function Die($m) { throw "STOP after '$($script:LastOk)': $(Scrub $m)" }

# --- the read-only payload -------------------------------------------------
# Only: test, grep, cut, wc, stat, sha256sum, basename, tr, head, pm2 jlist,
# python3 (parsing pm2's json on stdout). No redirection but 2>/dev/null.
$PAYLOAD = @'
set -u
U=ubuntu
C=/home/$U/.config/episode-dev
E=$C/dev.env; AE=$C/app.env
FLAGS="EPISODE_EDIT VOICE_STUDIO VOICE_FROM_FOOTAGE GENERATION_WORKER_ENABLED"
# pm2 belongs to ubuntu. SSM runs this as root, and root's pm2 daemon knows
# nothing of these processes: run as root it reports an empty list, the pid
# comes back "none" and the running-process question cannot be answered. Same
# idiom E1 uses (E1-window-v9.ps1:474). Reading only; starts nothing.
as() { sudo -u "$U" -H bash -lc "$1"; }

for f in "$E" "$AE"; do
  n=$(basename "$f")
  if ! test -r "$f"; then echo "GATE|$n|UNREADABLE|-"; continue; fi
  for k in $FLAGS; do
    echo "GATE|$n|$k|count=$(grep -c "^$k=" "$f")|line=$(grep "^$k=" "$f" | head -1)"
  done
  echo "META|$n|lines=$(wc -l < "$f")|stat=$(stat -c '%U:%G|%a' "$f")"
done
echo "FP|dev.env excl VOICE_STUDIO|$(grep -v '^VOICE_STUDIO=' "$E" | sha256sum | cut -d' ' -f1)"
echo "FP|dev.env excl BOTH gates|$(grep -v '^VOICE_STUDIO=' "$E" | grep -v '^EPISODE_EDIT=' | sha256sum | cut -d' ' -f1)"
echo "BACKUP|dev.env.pre-d5b-stageA present|$(test -e "$C/dev.env.pre-d5b-stageA" && echo yes || echo no)"

PID=$(as 'pm2 jlist' 2>/dev/null | python3 -c 'import json,sys
try:
  for a in json.load(sys.stdin):
    if a.get("name")=="episode-api": print(a.get("pid") or 0)
except Exception: pass' 2>/dev/null | head -1)
echo "PROC|episode-api pid|${PID:-none}"
if test -n "${PID:-}" && test "${PID:-0}" != "0" && test -r "/proc/${PID:-0}/environ"; then
  for k in $FLAGS; do
    echo "PROC|$k|count=$(tr '\0' '\n' < /proc/$PID/environ | grep -c "^$k=")|line=$(tr '\0' '\n' < /proc/$PID/environ | grep "^$k=" | head -1)"
  done
  echo "PROC|total vars|$(tr '\0' '\n' < /proc/$PID/environ | grep -c '=')"
else
  echo "PROC|NOT INSPECTABLE|the pid was not reported or /proc is unreadable"
fi
as 'pm2 jlist' 2>/dev/null | python3 -c 'import json,sys
try:
  for a in json.load(sys.stdin): print("PM2INV|%s|%s|%s" % (a["name"], a["pm2_env"]["status"], a["pm2_env"]["restart_time"]))
except Exception: pass'
echo PROBE-DONE
'@

# --- the read-only interlock ----------------------------------------------
Head 'read-only interlock'
$scan = $PAYLOAD.Replace('2>/dev/null', '').Replace('2>&1', '')
$forbidden = @('sed -i', ' tee ', ' rm ', ' mv ', ' cp ', 'chmod', 'chown', 'truncate',
               'pm2 restart', 'pm2 stop', 'pm2 start', 'pm2 delete', 'pm2 env',
               'systemctl', 'systemd-run', 'psql', 'apt-get', 'npm ', 'install',
               'kill', 'dd ', 'cat ', '>>')
foreach ($f in $forbidden) {
  if ($scan.Contains($f)) { Die "BLOCKED: the payload contains '$f'; this probe must be read only" }
}
if ($scan -match '[^0-9&]>') { Die 'BLOCKED: the payload contains an output redirection' }
Note "   payload is $($PAYLOAD.Length) bytes; no write verb, no redirection but 2>/dev/null"
Note '   it never prints a file or the process environment: only the four flag lines'
Step 'payload scanned and accepted as read only'

# --- SSM ------------------------------------------------------------------
Head "SSM to $InstanceId ($Region)"
$tmp = [IO.Path]::GetTempFileName()
try {
  # CRLF: this file is checked out with CRLF (.gitattributes `* text=auto`),
  # and a trailing \r turns `set -u` into `set -u\r` under bash on the box.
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

  Head 'OBSERVED STATE'
  foreach ($line in ($text -split "`n")) {
    $l = $line.Trim()
    if ($l -match '^(GATE|META|FP|BACKUP|PROC|PM2INV)\|') { Note "  $(Scrub $l)" }
  }

  Head 'READING'
  $devCount = $null
  $m = [regex]::Match($text, 'GATE\|dev\.env\|EPISODE_EDIT\|count=(\d+)')
  if ($m.Success) { $devCount = [int]$m.Groups[1].Value }
  $appCount = $null
  $m2 = [regex]::Match($text, 'GATE\|app\.env\|EPISODE_EDIT\|count=(\d+)')
  if ($m2.Success) { $appCount = [int]$m2.Groups[1].Value }
  $procCount = $null
  $m3 = [regex]::Match($text, 'PROC\|EPISODE_EDIT\|count=(\d+)')
  if ($m3.Success) { $procCount = [int]$m3.Groups[1].Value }

  Note "   dev.env EPISODE_EDIT lines      : $(if ($null -eq $devCount) { 'NOT MEASURED' } else { $devCount })"
  Note "   app.env EPISODE_EDIT lines      : $(if ($null -eq $appCount) { 'NOT MEASURED' } else { $appCount })"
  Note "   running process EPISODE_EDIT    : $(if ($null -eq $procCount) { 'NOT INSPECTABLE' } else { $procCount })"
  if ($devCount -eq 0 -and $appCount -eq 0 -and $procCount -eq 0) {
    Note '   => CONSISTENT with 404 EPISODE_EDIT_OFF: the gate reads process.env.EPISODE_EDIT'
    Note '      (src/routes/episodeEditRoutes.js:57) and nothing sets it anywhere.'
  } elseif ($procCount -gt 0) {
    Note '   => INCONSISTENT: the running process carries EPISODE_EDIT. Report this; do not act on it.'
  } else {
    Note '   => see the counts above; a file may set it while the running process does not (a restart would apply it).'
  }
  Write-Host "`nPaste everything above, from the first == line, back for review." -ForegroundColor Green
}
finally {
  if (Test-Path $tmp) { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
  if ($pf -and (Test-Path $pf)) { Remove-Item $pf -Force -ErrorAction SilentlyContinue }
}
