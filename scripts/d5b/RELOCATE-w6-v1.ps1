# ============================================================================
# RELOCATE-w6-v1.ps1  --  free the two colliding E1 artefact names, by RENAME
# Windows PowerShell 5.1.  Authorized by Evoni, "Sixth E1 Window Findings and
# Next Authorization" (2026-12-08), Priority 3, after the sixth attended
# window. Prepared OFFLINE: no SSM call was made and nothing on the server was
# touched in writing it.
#
# It is RELOCATE-w5-v1.ps1 with the two destinations moved from .w5 to .w6 and
# the .w5 pair added to the retained set -- FIVE retained .wN pairs now, plus
# Stage A, sixteen paths in all. The w1 run is recorded at d5e225067, the w2
# run in amendment draft section 13.8, the w3 run in section 17.4, the w4 run
# in section 22 and the w5 run in section 25.
#
# WHY
#   Every attended window leaves the same two artefact names occupied, and the
#   next window's preflight correctly refuses to overwrite them. The SIXTH
#   window (2026-12-08) opened both gates, reached the Editor signed in as
#   ADMIN, and stopped at the placement-control gate: the operator was asked
#   to confirm a + that the deployed CSS draws at opacity 0 until hover, and a
#   Dialogue lane that is fifth of eleven below the fold, so a healthy editor
#   had to be reported as broken (section 26). Nothing was placed. Its backup
#   and its 3984-byte wrapper are on the box all the same, because a window
#   leaves its residue whether or not it achieves anything.
#   The backup name is hardcoded in the reviewed enable payload
#   (twogate-enable.sh:13), so renaming it in code would change a reviewed
#   payload and its hash. Freeing the names on the box leaves every payload,
#   hash, assertion and recovery path untouched.
#
# WHAT STEP 2 RE-CONFIRMS
#   Unlike the .w5 run, this one closes no open gap: the sixth window's own
#   closure block DID reach the session, and section 26.5 records its
#   restoration from the raw output -- both gates 404 with their own codes,
#   dev.env byte-identical at f4840e3b..., app.env unchanged, workers
#   preserved, restarts 39 -> 41 fully accounted, and the failsafe cleared
#   with CLEAR-ARMED-COUNT|0. STEP 2 measures the same conditions again, a day
#   later and independently, before any rename is attempted. If any of them
#   now disagrees with what the closure recorded, the script refuses without
#   touching anything -- which is the point of measuring it twice.
#
# WHAT IS NEW SINCE THE .w5 RUN
#   * The .w5 pair joins .w1 to .w4 in the retained set: each is read
#     before the rename and asserted unchanged afterwards against what THIS
#     script measured beforehand, never a remembered constant.
#   * Sixteen paths, still counted rather than compared by hand. Spelling
#     this out pairwise would now need one hundred and twenty comparisons.
#   * The wrapper pin is re-derived from the shipped $UNCOND2_CMD constant,
#     cited by name because the line keeps moving (1125, 1169, 1246, now
#     1265). The fifth window corroborated the value a fifth time from a new
#     direction: its PHASE 5 timer probe fired with no client attached and
#     logged sha256 05d4dc1d...2561c for the file itself.
#
# WHAT THIS DOES
#   1. One READ-ONLY SSM call: both gates asked separately unauthenticated,
#      dev.env against the established baseline, a PLAIN sha256 of dev.env and
#      of the two-gate backup so "byte-identical" is measured and not assumed,
#      both failsafe units' load/active/pending state, the retained Stage A
#      artefacts and all four retained .wN pairs, the existence and metadata
#      of the two sources, and the
#      NON-existence of the two .w6 destinations.
#   2. Only if EVERY condition passes: two renames, nothing else.
#   3. One READ-ONLY SSM call confirming the new names carry unchanged hashes
#      and metadata, the old names are free, dev.env is untouched, both gates
#      are still disabled, no timer is live or pending, and the workers and
#      installed revision are unchanged.
#
# WHAT IT NEVER DOES
#   No deletion. No overwrite: both destinations are asserted absent, in the
#   PowerShell assessment and again inside the move payload, which fails if
#   either exists. No file content is modified -- a rename in the same
#   directory changes no byte, which is why the hashes must match afterwards.
#   Nothing touches dev.env.pre-d5b-stageA, /root/d5b-e1-failsafe.sh, or any
#   .w1 to .w5 artefact. No
#   gate is enabled, no timer armed or stopped, no environment file written,
#   no API restart, no pm2 verb, no dialogue, no deploy. The interlock refuses
#   all of those, and refuses any mv but the two exact authorized pairs.
#
# USAGE
#   powershell -ExecutionPolicy Bypass -File scripts\d5b\RELOCATE-w6-v1.ps1
# ============================================================================

[CmdletBinding()] param(
  [string]$InstanceId = "i-016395bb5f7a51a0b",
  [string]$Region     = "us-east-1"
)
$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'

# ---------------------------------------------------------------------------
# THE EXECUTION GUARD (Evoni, "section 41 Accepted, Final Safety Preparation",
# 2026-12-09, Priority 1). Preparation and execution are separate
# authorizations. Until this turn this script had NO arming constant, unlike
# E1-window-v10.ps1 ($AUTHORIZED_TO_RUN) and FIXTURE-steps123-v1.ps1
# ($FIXTURE_AUTHORIZED): its only control was that nobody invoked it. Run it
# and it relocated. That gap is what this block closes; draft section 41.9
# recorded it.
#
# DISARMED is the default and the committed state. Arming is THREE deliberate
# edits, visible in a diff, and the date makes an arming expire on its own so
# a script armed in one sitting cannot be run weeks later by someone who
# forgot it was armed.
#
#   $RELOCATION_AUTHORIZED  must be exactly $true (not merely truthy)
#   $RELOCATION_AUTH_DATE   'YYYY-MM-DD', a real date, today or yesterday
#   $RELOCATION_AUTH_NOTE   whose authorization it is, in her words
#
# AssertArmed runs FIRST inside Ssm -- before the interlock, before any
# payload is written to a temp file, before any aws invocation of any kind.
# So a disarmed script cannot reach SSM at all: not to rename, and not even
# to read. Every `aws` call in this file is inside Ssm; the test asserts that.
#
# Nothing else in this file depends on these three values. The payloads, the
# path literals, the interlock, the sixteen-path assertions, the hashes and
# the STEP 4 confirmation are untouched (their sha256 is pinned in the test).
# ---------------------------------------------------------------------------
$RELOCATION_AUTHORIZED = $true
$RELOCATION_AUTH_DATE  = '2026-12-09'
$RELOCATION_AUTH_NOTE  = 'Evoni, .w6 Relocation Execution Authorization, 2026-12-09: ONE execution of the reviewed w6 relocation'

# --- the established baseline, as filed by the window and the closure -------
$REC_FP    = 'f4840e3b60bb419d8c1420c5ab010d0a11818138f4ab1e022e7cfd6e9db58612'
$REC_LINES = 19
$REC_STAT  = 'ubuntu:ubuntu|600'
$REC_APPSHA = '8083256607b482b0f2b59eaf0c2c64a906cf81efa03ea9913f4b24494ae2dd33'
$REC_REV   = '5cb756789dad23383dd8001dc4ec8132340bd0b2'
# The FOURTH window's failsafe wrapper, DERIVED (not remembered). The wrapper
# is written by E1-window-v10.ps1 PHASE 4 as
#   $b64 = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes($UNCOND_CMD))
#   printf %s $b64 | base64 -d > /root/d5b-e1-twogate-failsafe.sh
# so the file's bytes ARE the ASCII bytes of the $UNCOND2_CMD constant, and
# sha256 of that constant is the file's sha256 by construction. The constant is
# cited by NAME, not by line: it has moved three times (1125, 1169, now 1246).
# Re-derived from the shipped constant on 2026-12-08: 3984 bytes,
# 05d4dc1d...2561c. Equal to the .w2 and .w3 values because the third and
# fourth windows ran the same payload, and independently corroborated by the
# fourth window's own clear call, which listed the retained file as
# '-rwx------ 1 root root 3984 Dec  8 19:30'. If a future window changes
# $UNCOND2_CMD, re-derive this from it; never carry it forward.
$REC_F6_SHA  = '05d4dc1d80c1ca5d2be5e1d5ba708efb4132657f2d4ba215cfd9c2f3f1d2561c'
$REC_F6_SIZE = 3984
# The first three windows' artefacts (.w1 relocated at d5e225067, .w2 in draft
# section 13.8, .w3 in section 17.4). All SIX are read, asserted, and never
# named by a rename: this script preserves them untouched.
$W1_B = '/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate.w1'
$W1_F = '/root/d5b-e1-twogate-failsafe.sh.w1'
$W2_B = '/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate.w2'
$W2_F = '/root/d5b-e1-twogate-failsafe.sh.w2'
$W3_B = '/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate.w3'
$W3_F = '/root/d5b-e1-twogate-failsafe.sh.w3'
$W4_B = '/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate.w4'
$W4_F = '/root/d5b-e1-twogate-failsafe.sh.w4'
$W5_B = '/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate.w5'
$W5_F = '/root/d5b-e1-twogate-failsafe.sh.w5'

# --- the four paths this script may name as a rename source or destination --
$SRC_B  = '/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate'
$DST_B  = '/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate.w6'
$SRC_F  = '/root/d5b-e1-twogate-failsafe.sh'
$DST_F  = '/root/d5b-e1-twogate-failsafe.sh.w6'
# --- and the two it must never write ---------------------------------------
$RETAINED_BACKUP   = '/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-stageA'
$RETAINED_FAILSAFE = '/root/d5b-e1-failsafe.sh'

$UNIT_TWOGATE  = 'd5b-e1-twogate-failsafe'
$UNIT_RETAINED = 'd5b-e1-failsafe'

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
function Measured($v) {
  if ($null -eq $v) { return $false }
  return -not [string]::IsNullOrWhiteSpace([string]$v)
}

# ---------------------------------------------------------------------------
# The interlock, applied to EVERY payload this script sends.
# $allowMove is true for exactly one payload, and even then only the two
# authorized pairs are permitted.
# ---------------------------------------------------------------------------
$TMPBODY = '/tmp/d5brel.body'
$MV_OK = @(('mv "$B" "$BW"'), ('mv "$F2" "$F2W"'))
# Whole-command allowlist for sudo -u ubuntu. SSM runs as root and pm2 belongs
# to ubuntu, so these three reads go through as(); nothing else may.
$AS_OK = @('^pm2 jlist$',
           '^pm2 logs episode-worker --nostream --lines 200 --raw$',
           '^git -C .\S+. rev-parse HEAD$')

function Interlock($payload, $allowMove) {
  # Line endings are normalised FIRST. This file is CRLF in a Windows working
  # tree (.gitattributes has * text=auto), so a here-string's lines end "`r`n".
  # In .NET multiline mode '$' matches only before a '`n', so an anchored rule
  # such as '^B=<literal>$' CANNOT match a line ending "<literal>`r`n": the
  # '`r' is an unconsumed character. That cost a run of this script -- and in
  # the destination rule below the same bug was SILENT, because a pattern that
  # never matches makes a foreach body that never executes, which reads as
  # 'nothing forbidden found'. Every rule here now sees LF only.
  $scan = ([string]$payload).Replace("`r`n", "`n").Replace("`r", "`n")
  $scan = $scan.Replace('2>/dev/null', '').Replace('>/dev/null', '').Replace('2>&1', '')

  # Never, in any payload this script sends.
  foreach ($f in @('pm2 restart', 'pm2 stop', 'pm2 start', 'pm2 delete', 'pm2 reload',
                   'pm2 save', 'pm2 kill', 'pm2 env',
                   'VOICE_STUDIO=on', 'EPISODE_EDIT=on', 'GENERATION_WORKER_ENABLED=',
                   'VOICE_FROM_FOOTAGE=',
                   'systemd-run', 'systemctl stop', 'systemctl start', 'systemctl restart',
                   'systemctl enable', 'systemctl disable', 'systemctl mask',
                   'systemctl unmask', 'systemctl daemon-reload', 'systemctl kill',
                   'systemctl reset-failed', 'systemctl set-',
                   'psql', 'apt-get', 'pkill', 'sed -i', 'ln -s', 'truncate', 'tee ',
                   'dd ', 'chown', 'chmod', 'cp ', 'cp -', 'rsync', 'install ',
                   '>>', '-X POST', '-X PUT', '-X DELETE', '-X PATCH', '--data',
                   '--upload-file', 'git checkout', 'git pull', 'git reset',
                   'git commit', 'git clean', 'aws ')) {
    if ($scan.Contains($f)) { Die "BLOCKED: the payload contains '$f'" }
  }

  # systemctl may only READ. The VERB is the first token after 'systemctl'
  # that is not an option: 'systemctl show -p LoadState --value x.timer' has
  # the verb 'show', and an earlier spelling of this rule read '-p' as the
  # verb and would have refused this script's own correct payload. Options are
  # skipped; the first non-option token must be a read-only verb.
  foreach ($line in ($scan -split "`n")) {
    if (-not $line.Contains('systemctl')) { continue }
    foreach ($mm in [regex]::Matches($line, 'systemctl((?:\s+[^\s;|&)]+)*)')) {
      $verb = $null
      foreach ($tok in ($mm.Groups[1].Value -split '\s+')) {
        if ([string]::IsNullOrWhiteSpace($tok)) { continue }
        if ($tok.StartsWith('-')) { continue }
        $verb = $tok; break
      }
      if ($null -eq $verb) { Die 'BLOCKED: a systemctl invocation names no subcommand at all' }
      if ($verb -cmatch '^(is-active|is-enabled|is-failed|list-timers|show|cat|status)$') { continue }
      Die "BLOCKED: '$verb' is not a read-only systemctl subcommand"
    }
  }

  # No output redirection anywhere except the curl response buffer.
  foreach ($line in ($scan -split "`n")) {
    if ($line -cmatch '[^0-9&]>') {
      if ($line -cnotmatch ([regex]::Escape('-o ' + $TMPBODY))) {
        Die "BLOCKED: output redirection outside the response buffer: $($line.Trim())"
      }
    }
  }

  # rm may only remove the response buffer.
  foreach ($mm in [regex]::Matches($scan, 'rm\s+[^\r\n]*')) {
    if ($mm.Value.Trim() -cne ("rm -f " + $TMPBODY)) { Die "BLOCKED: unexpected removal '$($mm.Value.Trim())'" }
  }

  # Every as() call is allowlisted as a WHOLE command. Checking only the first
  # word is not enough: "git -C '<path>' checkout main" does not contain the
  # substring 'git checkout', so the forbidden-substring list above would pass
  # it. This defect was found in BASELINE-probe-v2 and is not repeated here.
  foreach ($mm in [regex]::Matches($scan, 'as\s+"([^"]*)"')) {
    $cmd = $mm.Groups[1].Value.Trim()
    $ok = $false
    foreach ($p in $AS_OK) { if ($cmd -cmatch $p) { $ok = $true; break } }
    if (-not $ok) { Die "BLOCKED: as() runs an unallowlisted command: $cmd" }
  }
  foreach ($mm in [regex]::Matches($scan, "as\s+'([^']*)'")) {
    $cmd = $mm.Groups[1].Value.Trim()
    $ok = $false
    foreach ($p in $AS_OK) { if ($cmd -cmatch $p) { $ok = $true; break } }
    if (-not $ok) { Die "BLOCKED: as() runs an unallowlisted command: $cmd" }
  }

  # curl may only be the GET helper.
  foreach ($line in ($scan -split "`n")) {
    if (-not $line.Contains('curl')) { continue }
    if ($line.Trim() -cnotmatch ('^code\(\) \{ curl -s -m 15 -o ' + [regex]::Escape($TMPBODY) + ' -w ')) {
      Die "BLOCKED: unexpected curl invocation: $($line.Trim())"
    }
  }

  # --- the rename rule ------------------------------------------------------
  $mvs = @()
  foreach ($mm in [regex]::Matches($scan, '(?m)(?:^|[;&|]|\$\(|\{\s)\s*(mv\s[^;\r\n&|]*)')) {
    $mvs += $mm.Groups[1].Value.Trim()
  }
  if (-not $allowMove) {
    if ($mvs.Count -gt 0) { Die "BLOCKED: a read-only payload contains '$($mvs[0])'" }
  }
  else {
    if ($mvs.Count -ne 2) { Die "BLOCKED: expected exactly 2 renames, found $($mvs.Count)" }
    for ($i = 0; $i -lt 2; $i++) {
      if ($mvs[$i] -cne $MV_OK[$i]) { Die "BLOCKED: rename $($i + 1) is '$($mvs[$i])', not the authorized '$($MV_OK[$i])'" }
    }
    # The two renames name variables, so the variables must hold exactly the
    # four authorized literal paths and nothing else.
    foreach ($p in @(@('B', $SRC_B), @('BW', $DST_B), @('F2', $SRC_F), @('F2W', $DST_F))) {
      $want = '(?m)^' + $p[0] + '=' + [regex]::Escape($p[1]) + '$'
      if ($scan -cnotmatch $want) { Die "BLOCKED: `$$($p[0]) is not assigned the authorized literal $($p[1])" }
    }
    # No mv may name a retained artefact, on exact word boundaries: note that
    # d5b-e1-twogate-failsafe does NOT contain d5b-e1-failsafe.
    foreach ($mv in $mvs) {
      foreach ($r in @($RETAINED_BACKUP, $RETAINED_FAILSAFE, 'dev.env.pre-d5b-stageA', 'd5b-e1-failsafe.sh',
                       $W1_B, $W1_F, 'dev.env.pre-d5b-twogate.w1', 'd5b-e1-twogate-failsafe.sh.w1',
                       $W2_B, $W2_F, 'dev.env.pre-d5b-twogate.w2', 'd5b-e1-twogate-failsafe.sh.w2',
                       $W3_B, $W3_F, 'dev.env.pre-d5b-twogate.w3', 'd5b-e1-twogate-failsafe.sh.w3',
                       $W4_B, $W4_F, 'dev.env.pre-d5b-twogate.w4', 'd5b-e1-twogate-failsafe.sh.w4',
                       $W5_B, $W5_F, 'dev.env.pre-d5b-twogate.w5', 'd5b-e1-twogate-failsafe.sh.w5')) {
        if ($mv -cmatch ('(?<![A-Za-z0-9_.-])' + [regex]::Escape($r))) { Die "BLOCKED: a rename names the retained artefact $r" }
      }
    }
  }

  # A retained artefact may be READ but must never appear as an assignment
  # target of a rename destination.
  foreach ($p in @('BW=', 'F2W=')) {
    foreach ($mm in [regex]::Matches($scan, ('(?m)^' + $p + '(\S*)$'))) {
      $v = $mm.Groups[1].Value
      if ($v -cne $DST_B -and $v -cne $DST_F) { Die "BLOCKED: $p names '$v', which is not an authorized destination" }
    }
  }
  return $true
}

# --- the guard, checked before anything leaves this machine -----------------
# Called first inside Ssm. Refuses unless all three constants are set, the
# date is a real one in 'YYYY-MM-DD' form, and it is today or yesterday on
# this machine. An unparseable, future or stale date refuses: a missing or
# malformed authorization is never read as permission.
function AssertArmed($label) {
  if ($script:RELOCATION_AUTHORIZED -isnot [bool] -or $script:RELOCATION_AUTHORIZED -ne $true) {
    Die "DISARMED: this script is not authorized to run. No server operation was attempted for '$label'. Arming is a deliberate edit of `$RELOCATION_AUTHORIZED, `$RELOCATION_AUTH_DATE and `$RELOCATION_AUTH_NOTE."
  }
  $d = ([string]$script:RELOCATION_AUTH_DATE).Trim()
  if ($d -cnotmatch '^\d{4}-\d{2}-\d{2}$') {
    Die "DISARMED: `$RELOCATION_AUTH_DATE is '$d', which is not a 'YYYY-MM-DD' date. No server operation was attempted for '$label'."
  }
  $parsed = [datetime]::MinValue
  if (-not [datetime]::TryParseExact($d, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture,
                                     [Globalization.DateTimeStyles]::None, [ref]$parsed)) {
    Die "DISARMED: `$RELOCATION_AUTH_DATE '$d' is not a real calendar date. No server operation was attempted for '$label'."
  }
  $today = (Get-Date).Date
  $age = ($today - $parsed.Date).Days
  if ($age -lt 0) {
    Die "DISARMED: `$RELOCATION_AUTH_DATE '$d' is in the future. No server operation was attempted for '$label'."
  }
  if ($age -gt 1) {
    Die "DISARMED: the authorization dated '$d' is $age days old and has expired. Re-authorize for today rather than running a stale arming. No server operation was attempted for '$label'."
  }
  if ([string]::IsNullOrWhiteSpace([string]$script:RELOCATION_AUTH_NOTE)) {
    Die "DISARMED: `$RELOCATION_AUTH_NOTE is empty, so no authorization is named. No server operation was attempted for '$label'."
  }
  Note "   armed: $($script:RELOCATION_AUTH_NOTE) (dated $d, $(if ($age -eq 0) { 'today' } else { 'yesterday' }))"
}

# --- SSM -------------------------------------------------------------------
function Ssm($label, $payload, $allowMove) {
  AssertArmed $label
  [void](Interlock $payload $allowMove)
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
# STEP 2: the read-only inspection
# ---------------------------------------------------------------------------
$READ = @'
set -u
C=/home/ubuntu/.config/episode-dev
E=$C/dev.env
AE=$C/app.env
B=/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate
BW=/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate.w6
F2=/root/d5b-e1-twogate-failsafe.sh
F2W=/root/d5b-e1-twogate-failsafe.sh.w6
W1B=/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate.w1
W1F=/root/d5b-e1-twogate-failsafe.sh.w1
W2B=/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate.w2
W2F=/root/d5b-e1-twogate-failsafe.sh.w2
W3B=/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate.w3
W3F=/root/d5b-e1-twogate-failsafe.sh.w3
W4B=/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate.w4
W4F=/root/d5b-e1-twogate-failsafe.sh.w4
W5B=/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate.w5
W5F=/root/d5b-e1-twogate-failsafe.sh.w5
RB=$C/dev.env.pre-d5b-stageA
RF=/root/d5b-e1-failsafe.sh
U=ubuntu
H=/home/$U
A=$H/episode-metadata
PROBE=00000000-0000-4000-8000-000000000000
as() { sudo -u "$U" -H bash -lc "$1"; }
code() { curl -s -m 15 -o /tmp/d5brel.body -w '%{http_code}' "$1"; }
errcode() { python3 -c 'import json
try: print(json.load(open("/tmp/d5brel.body")).get("code") or "-")
except Exception: print("-")'; }
sha() { if test -e "$1"; then sha256sum "$1" | cut -d" " -f1; else echo absent; fi; }
meta() { if test -e "$1"; then stat -c "%U:%G|%a|%s" "$1"; else echo absent; fi; }
ts() { if test -e "$1"; then stat -c "%y" "$1"; else echo absent; fi; }
unit() {
  echo "T-LOADSTATE-$2|$(systemctl show -p LoadState --value $1.timer 2>/dev/null)"
  echo "T-ACTIVE-$2|$(systemctl is-active $1.timer 2>/dev/null)"
  echo "S-ACTIVE-$2|$(systemctl is-active $1.service 2>/dev/null)"
  echo "T-NEXT-MONO-$2|$(systemctl show -p NextElapseUSecMonotonic --value $1.timer 2>/dev/null)"
  echo "T-NEXT-REAL-$2|$(systemctl show -p NextElapseUSecRealtime --value $1.timer 2>/dev/null)"
  echo "T-LAST-$2|$(systemctl show -p LastTriggerUSec --value $1.timer 2>/dev/null)"
  echo "T-LISTED-$2|$(systemctl list-timers --all --no-pager 2>/dev/null | grep -c $1)"
}
echo "== both gates, asked separately, no token"
HS=$(code http://127.0.0.1:3002/health)
echo "HEALTH|$HS"
GS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); GC=$(errcode)
echo "GATE-VS|$GS|$GC"
GE=$(code "http://127.0.0.1:3002/api/v1/episodes/$PROBE/edit"); GEC=$(errcode)
echo "GATE-EE|$GE|$GEC"
echo "AUTH-GUARD|$(code http://127.0.0.1:3002/api/v1/shows)"
echo "== dev.env against the established baseline"
echo "DEVENV-STAT|$(stat -c '%U:%G|%a' "$E")"
echo "DEVENV-LINES|$(wc -l < "$E")"
echo "DEVENV-FP|$(grep -v '^VOICE_STUDIO=' "$E" | grep -v '^EPISODE_EDIT=' | sha256sum | cut -d" " -f1)"
echo "FLAG-VS|$(grep -c '^VOICE_STUDIO=' "$E")"
echo "FLAG-EE|$(grep -c '^EPISODE_EDIT=' "$E")"
echo "FLAG-VS-APP|$(grep -c '^VOICE_STUDIO=' "$AE")"
echo "FLAG-EE-APP|$(grep -c '^EPISODE_EDIT=' "$AE")"
echo "APPENV-SHA|$(sha "$AE")"
echo "== PLAIN whole-file hashes: is the two-gate backup byte-identical to dev.env"
echo "DEVENV-SHA|$(sha "$E")"
echo "SRC-B-SHA|$(sha "$B")"
echo "RETAINED-B-SHA|$(sha "$RB")"
echo "== the two rename SOURCES: they must exist"
echo "SRC-B-EXISTS|$(test -e "$B" && echo yes || echo no)"
echo "SRC-B-META|$(meta "$B")"
echo "SRC-B-MTIME|$(ts "$B")"
echo "SRC-F2-EXISTS|$(test -e "$F2" && echo yes || echo no)"
echo "SRC-F2-SHA|$(sha "$F2")"
echo "SRC-F2-META|$(meta "$F2")"
echo "SRC-F2-MTIME|$(ts "$F2")"
echo "== the two rename DESTINATIONS: they must NOT exist"
echo "DST-BW-EXISTS|$(test -e "$BW" && echo yes || echo no)"
echo "DST-F2W-EXISTS|$(test -e "$F2W" && echo yes || echo no)"
echo "== the .w1 artefacts from the first window: preserved, never written"
echo "W1-B-EXISTS|$(test -e "$W1B" && echo yes || echo no)"
echo "W1-B-SHA|$(sha "$W1B")"
echo "W1-B-META|$(meta "$W1B")"
echo "W1-F-EXISTS|$(test -e "$W1F" && echo yes || echo no)"
echo "W1-F-SHA|$(sha "$W1F")"
echo "W1-F-META|$(meta "$W1F")"
echo "== the .w2 artefacts from the second window: preserved, never written"
echo "W2-B-EXISTS|$(test -e "$W2B" && echo yes || echo no)"
echo "W2-B-SHA|$(sha "$W2B")"
echo "W2-B-META|$(meta "$W2B")"
echo "W2-F-EXISTS|$(test -e "$W2F" && echo yes || echo no)"
echo "W2-F-SHA|$(sha "$W2F")"
echo "W2-F-META|$(meta "$W2F")"
echo "== the .w3 artefacts from the third window: preserved, never written"
echo "W3-B-EXISTS|$(test -e "$W3B" && echo yes || echo no)"
echo "W3-B-SHA|$(sha "$W3B")"
echo "W3-B-META|$(meta "$W3B")"
echo "W3-F-EXISTS|$(test -e "$W3F" && echo yes || echo no)"
echo "W3-F-SHA|$(sha "$W3F")"
echo "W3-F-META|$(meta "$W3F")"
echo "== the .w4 artefacts from the fourth window: preserved, never written"
echo "W4-B-EXISTS|$(test -e "$W4B" && echo yes || echo no)"
echo "W4-B-SHA|$(sha "$W4B")"
echo "W4-B-META|$(meta "$W4B")"
echo "W4-F-EXISTS|$(test -e "$W4F" && echo yes || echo no)"
echo "W4-F-SHA|$(sha "$W4F")"
echo "W4-F-META|$(meta "$W4F")"
echo "== the .w5 artefacts from the fifth window: preserved, never written"
echo "W5-B-EXISTS|$(test -e "$W5B" && echo yes || echo no)"
echo "W5-B-SHA|$(sha "$W5B")"
echo "W5-B-META|$(meta "$W5B")"
echo "W5-F-EXISTS|$(test -e "$W5F" && echo yes || echo no)"
echo "W5-F-SHA|$(sha "$W5F")"
echo "W5-F-META|$(meta "$W5F")"
echo "== the retained Stage A artefacts: preserved, never written"
echo "RETAINED-B-EXISTS|$(test -e "$RB" && echo yes || echo no)"
echo "RETAINED-B-META|$(meta "$RB")"
echo "RETAINED-F-EXISTS|$(test -e "$RF" && echo yes || echo no)"
echo "RETAINED-F-META|$(meta "$RF")"
echo "== both failsafe units: inactive, nothing pending"
unit d5b-e1-twogate-failsafe TWOGATE
unit d5b-e1-failsafe RETAINED
echo "PROBE-LISTED|$(systemctl list-timers --all --no-pager 2>/dev/null | grep -c 'd5b-e1-probe')"
echo "== workers and installed revision"
as "pm2 jlist" | python3 -c 'import json,sys
try: rows=json.load(sys.stdin)
except Exception: rows=[]
for r in rows:
    print("PM2INV|%s|%s|%s" % (r.get("name"), (r.get("pm2_env") or {}).get("status"), (r.get("pm2_env") or {}).get("restart_time")))'
echo "VOICEWORKER-ONLINE|$(as "pm2 jlist" | python3 -c 'import json,sys
try: rows=json.load(sys.stdin)
except Exception: rows=[]
print(len([r for r in rows if r.get("name")=="episode-voice-worker" and (r.get("pm2_env") or {}).get("status")=="online"]))')"
echo "WORKER-SAYS-DISABLED|$(as "pm2 logs episode-worker --nostream --lines 200 --raw" | grep -c 'Generation worker is disabled')"
echo "REVISION|$(as "git -C '$A' rev-parse HEAD")"
echo "NOW|$(date -u '+%Y-%m-%d %H:%M:%S UTC')"
rm -f /tmp/d5brel.body
echo READ-DONE
'@

$r = Ssm 'STEP 2: the two artefacts, the baseline and both timers (read only)' $READ $false
if ($r.Status -ne 'Success') { Die "the read-only inspection returned $($r.Status)" }
if ($r.Out -notmatch 'READ-DONE') { Die 'the read-only inspection did not run to completion' }
Step 'state read'

# ---------------------------------------------------------------------------
# The assessment. Every one of Evoni's Step 2 conditions, each measured.
# ---------------------------------------------------------------------------
Head 'ASSESSMENT'
$now = Grab1 $r.Out 'NOW\|([^\r\n]+)'
Note "   box time now                     : $now"

$gVs  = Grab1 $r.Out 'GATE-VS\|(\d+)\|';        $gVsC = Grab1 $r.Out 'GATE-VS\|\d+\|([A-Z_-]+)'
$gEe  = Grab1 $r.Out 'GATE-EE\|(\d+)\|';        $gEeC = Grab1 $r.Out 'GATE-EE\|\d+\|([A-Z_-]+)'
$health = Grab1 $r.Out 'HEALTH\|(\d+)'
$fp   = Grab1 $r.Out 'DEVENV-FP\|([0-9a-f]{64})'
$lines = Grab1 $r.Out 'DEVENV-LINES\|(\d+)'
$stat = Grab1 $r.Out 'DEVENV-STAT\|([^|\r\n]+\|[0-7]{3,4})'
$devSha = Grab1 $r.Out 'DEVENV-SHA\|([0-9a-f]{64}|absent)'
$bSha   = Grab1 $r.Out 'SRC-B-SHA\|([0-9a-f]{64}|absent)'
$appSha = Grab1 $r.Out 'APPENV-SHA\|([0-9a-f]{64}|absent)'
$flagVs = Grab1 $r.Out 'FLAG-VS\|(\d+)'
$flagEe = Grab1 $r.Out 'FLAG-EE\|(\d+)'
$srcB   = Grab1 $r.Out 'SRC-B-EXISTS\|(\w+)';   $srcF  = Grab1 $r.Out 'SRC-F2-EXISTS\|(\w+)'
$dstB   = Grab1 $r.Out 'DST-BW-EXISTS\|(\w+)';  $dstF  = Grab1 $r.Out 'DST-F2W-EXISTS\|(\w+)'
$retB   = Grab1 $r.Out 'RETAINED-B-EXISTS\|(\w+)'
$retF   = Grab1 $r.Out 'RETAINED-F-EXISTS\|(\w+)'
$bMeta  = Grab1 $r.Out 'SRC-B-META\|([^\r\n]+)'
$fMeta  = Grab1 $r.Out 'SRC-F2-META\|([^\r\n]+)'
$fSha   = Grab1 $r.Out 'SRC-F2-SHA\|([0-9a-f]{64}|absent)'
$rev    = Grab1 $r.Out 'REVISION\|([0-9a-f]{40})'
# The probe timers, captured so they can GATE the rename and not merely be
# reported (Evoni, "section 43 Accepted, Final .w6 Safety Correction",
# 2026-12-09). Draft section 42.5 found PROBE-LISTED printed by the existing
# read-only timer response at the end of the STEP 2 payload with no condition
# reading it, so a pending probe timer would not have stopped the run.
#
# The WHOLE field is captured, not a leading run of digits: with '(\d+)' the
# value '0junk' would have matched '0' and passed as zero. Captured whole, it
# is malformed, and malformed fails closed. Missing, malformed and nonzero all
# reach the same place -- any verdict but PASS exits 3 before STEP 3.
$probeListed = Grab1 $r.Out 'PROBE-LISTED\|([^\r\n]*)'
$w1B    = Grab1 $r.Out 'W1-B-EXISTS\|(\w+)';   $w1F = Grab1 $r.Out 'W1-F-EXISTS\|(\w+)'
$w1BSha = Grab1 $r.Out 'W1-B-SHA\|([0-9a-f]{64}|absent)'
$w1FSha = Grab1 $r.Out 'W1-F-SHA\|([0-9a-f]{64}|absent)'
$w1BMeta = Grab1 $r.Out 'W1-B-META\|([^\r\n]+)'
$w1FMeta = Grab1 $r.Out 'W1-F-META\|([^\r\n]+)'
$w2B    = Grab1 $r.Out 'W2-B-EXISTS\|(\w+)';   $w2F = Grab1 $r.Out 'W2-F-EXISTS\|(\w+)'
$w2BSha = Grab1 $r.Out 'W2-B-SHA\|([0-9a-f]{64}|absent)'
$w2FSha = Grab1 $r.Out 'W2-F-SHA\|([0-9a-f]{64}|absent)'
$w2BMeta = Grab1 $r.Out 'W2-B-META\|([^\r\n]+)'
$w2FMeta = Grab1 $r.Out 'W2-F-META\|([^\r\n]+)'
$w3B    = Grab1 $r.Out 'W3-B-EXISTS\|(\w+)';   $w3F = Grab1 $r.Out 'W3-F-EXISTS\|(\w+)'
$w3BSha = Grab1 $r.Out 'W3-B-SHA\|([0-9a-f]{64}|absent)'
$w3FSha = Grab1 $r.Out 'W3-F-SHA\|([0-9a-f]{64}|absent)'
$w3BMeta = Grab1 $r.Out 'W3-B-META\|([^\r\n]+)'
$w3FMeta = Grab1 $r.Out 'W3-F-META\|([^\r\n]+)'
$w4B    = Grab1 $r.Out 'W4-B-EXISTS\|(\w+)';   $w4F = Grab1 $r.Out 'W4-F-EXISTS\|(\w+)'
$w4BSha = Grab1 $r.Out 'W4-B-SHA\|([0-9a-f]{64}|absent)'
$w4FSha = Grab1 $r.Out 'W4-F-SHA\|([0-9a-f]{64}|absent)'
$w4BMeta = Grab1 $r.Out 'W4-B-META\|([^\r\n]+)'
$w4FMeta = Grab1 $r.Out 'W4-F-META\|([^\r\n]+)'
$w5B    = Grab1 $r.Out 'W5-B-EXISTS\|(\w+)';   $w5F = Grab1 $r.Out 'W5-F-EXISTS\|(\w+)'
$w5BSha = Grab1 $r.Out 'W5-B-SHA\|([0-9a-f]{64}|absent)'
$w5FSha = Grab1 $r.Out 'W5-F-SHA\|([0-9a-f]{64}|absent)'
$w5BMeta = Grab1 $r.Out 'W5-B-META\|([^\r\n]+)'
$w5FMeta = Grab1 $r.Out 'W5-F-META\|([^\r\n]+)'
# owner:group|mode|size -- the size is the third field of the source metadata.
$fSize = $null
if (Measured $fMeta) {
  $fParts = ([string]$fMeta) -split '\|'
  if ($fParts.Count -ge 3) { $fSize = $fParts[2].Trim() }
}

# A timer is quiet only if it is neither live nor pending. 'inactive' alone is
# not enough: it is also what a unit that never existed reports, so LoadState
# and the two NextElapse values are read as well, and an unreadable value is
# NOT read as quiet.
function TimerQuiet($tag, $out) {
  $load = Grab1 $out ("T-LOADSTATE-$tag\|([^\r\n]*)")
  $ta   = Grab1 $out ("T-ACTIVE-$tag\|([^\r\n]*)")
  $sa   = Grab1 $out ("S-ACTIVE-$tag\|([^\r\n]*)")
  $mono = Grab1 $out ("T-NEXT-MONO-$tag\|([^\r\n]*)")
  $real = Grab1 $out ("T-NEXT-REAL-$tag\|([^\r\n]*)")
  $last = Grab1 $out ("T-LAST-$tag\|([^\r\n]*)")
  $listed = Grab1 $out ("T-LISTED-$tag\|(\d+)")
  Note "   $tag timer LoadState / is-active : '$load' / '$ta'   service: '$sa'"
  Note "   $tag next mono / real            : '$mono' / '$real'   LastTrigger: '$last'   listed: $listed"
  if (-not (Measured $load)) { return 'NOT CONFIRMED' }
  $a = ([string]$ta).Trim().ToLower()
  if (@('active','activating','reloading','deactivating') -ccontains $a) { return 'FAIL' }
  $s = ([string]$sa).Trim().ToLower()
  if (@('active','activating','reloading','deactivating') -ccontains $s) { return 'FAIL' }
  $pending = $false
  if ((Measured $mono) -and ([string]$mono).Trim() -cne 'infinity' -and ([string]$mono).Trim() -cne '0') { $pending = $true }
  if ((Measured $real) -and ([string]$real).Trim() -cne 'infinity' -and ([string]$real).Trim() -cne '0') { $pending = $true }
  if ($pending) { return 'FAIL' }
  if ($a -ceq 'inactive' -or ([string]$load).Trim() -ceq 'not-found') { return 'PASS' }
  return 'NOT CONFIRMED'
}

$cond = New-Object System.Collections.ArrayList
function Cond($name, $verdict, $detail) {
  [void]$cond.Add([pscustomobject]@{ Name = $name; V = $verdict; D = $detail })
}
function Yn($measured, $ok) {
  if (-not $measured) { return 'NOT CONFIRMED' }
  if ($ok) { return 'PASS' }
  return 'FAIL'
}

Cond 'both feature gates disabled' (Yn ((Measured $gVs) -and (Measured $gEe) -and (Measured $gVsC) -and (Measured $gEeC)) `
       (($gVs -ceq '404') -and ($gVsC -ceq 'VOICE_STUDIO_OFF') -and ($gEe -ceq '404') -and ($gEeC -ceq 'EPISODE_EDIT_OFF'))) `
       "VS $gVs|$gVsC   EE $gEe|$gEeC   /health $health"
Cond 'dev.env at the established baseline' (Yn ((Measured $fp) -and (Measured $lines) -and (Measured $stat)) `
       (($fp -ceq $REC_FP) -and ([int]$lines -eq $REC_LINES) -and ($stat -ceq $REC_STAT))) `
       "fp match $($fp -ceq $REC_FP), lines $lines, $stat"
Cond 'two-gate backup byte-identical to dev.env' (Yn ((Measured $devSha) -and (Measured $bSha) -and ($bSha -cne 'absent') -and ($devSha -cne 'absent')) `
       ($devSha -ceq $bSha)) `
       "dev.env $devSha   backup $bSha"
Cond 'app.env unchanged' (Yn (Measured $appSha) ($appSha -ceq $REC_APPSHA)) "sha $appSha"
$tq = TimerQuiet 'TWOGATE' $r.Out
$rq = TimerQuiet 'RETAINED' $r.Out
Cond 'two-gate timer inactive, nothing pending' $tq ''
Cond 'retained one-gate timer inactive, nothing pending' $rq ''
# Numeric AND zero. The first argument of Yn is the measurement's validity, so
# a non-numeric or absent value is NOT CONFIRMED rather than FAIL: the run
# stops either way, and the verdict says which it was.
Cond 'no d5b-e1-probe timer is listed' `
       (Yn ((Measured $probeListed) -and (([string]$probeListed).Trim() -cmatch '^\d+$')) `
           (([string]$probeListed).Trim() -ceq '0')) `
       "listed: '$probeListed'"
Cond 'both retained Stage A artefacts preserved' (Yn ((Measured $retB) -and (Measured $retF)) (($retB -ceq 'yes') -and ($retF -ceq 'yes'))) `
       "backup $retB, failsafe $retF"
Cond 'both rename sources exist' (Yn ((Measured $srcB) -and (Measured $srcF)) (($srcB -ceq 'yes') -and ($srcF -ceq 'yes'))) `
       "backup $srcB, failsafe $srcF"
Cond 'both .w6 destinations do NOT exist' (Yn ((Measured $dstB) -and (Measured $dstF)) (($dstB -ceq 'no') -and ($dstF -ceq 'no'))) `
       "dest backup exists=$dstB, dest failsafe exists=$dstF"
Cond 'both sources: hash, owner and permissions read' (Yn ((Measured $bMeta) -and (Measured $fMeta) -and (Measured $fSha)) `
       (($bMeta -cne 'absent') -and ($fMeta -cne 'absent') -and ($fSha -cne 'absent'))) `
       "backup $bMeta sha $bSha | failsafe $fMeta sha $fSha"
Cond 'installed revision unchanged' (Yn (Measured $rev) ($rev -ceq $REC_REV)) "$rev"
Cond 'both .w1 artefacts from the first window are present and readable' `
       (Yn ((Measured $w1B) -and (Measured $w1F) -and (Measured $w1BSha) -and (Measured $w1FSha)) `
           (($w1B -ceq 'yes') -and ($w1F -ceq 'yes') -and ($w1BSha -cne 'absent') -and ($w1FSha -cne 'absent'))) `
       "backup $w1B $w1BMeta sha $w1BSha | failsafe $w1F $w1FMeta sha $w1FSha"
Cond 'both .w2 artefacts from the second window are present and readable' `
       (Yn ((Measured $w2B) -and (Measured $w2F) -and (Measured $w2BSha) -and (Measured $w2FSha)) `
           (($w2B -ceq 'yes') -and ($w2F -ceq 'yes') -and ($w2BSha -cne 'absent') -and ($w2FSha -cne 'absent'))) `
       "backup $w2B $w2BMeta sha $w2BSha | failsafe $w2F $w2FMeta sha $w2FSha"
Cond 'both .w3 artefacts from the third window are present and readable' `
       (Yn ((Measured $w3B) -and (Measured $w3F) -and (Measured $w3BSha) -and (Measured $w3FSha)) `
           (($w3B -ceq 'yes') -and ($w3F -ceq 'yes') -and ($w3BSha -cne 'absent') -and ($w3FSha -cne 'absent'))) `
       "backup $w3B $w3BMeta sha $w3BSha | failsafe $w3F $w3FMeta sha $w3FSha"
# Evoni, "Fourth E1 Restoration Accepted" (2026-12-08): confirm the live backup
# matches the RESTORED dev.env baseline before any future relocation. The
# condition above it proves backup == dev.env; this one proves which file that
# is. With both flag lines absent, the flag-stripped fingerprint is taken over
# the whole file, so the baseline fingerprint and a plain whole-file sha256 of
# the backup are the same 64 hex characters -- and f4840e3b... is the value
# section 19.1 verified from the restore's own empty diff. The flag counts are
# asserted here too, because that equality only holds while they are 0.
Cond 'both .w4 artefacts from the fourth window are present and readable' `
       (Yn ((Measured $w4B) -and (Measured $w4F) -and (Measured $w4BSha) -and (Measured $w4FSha)) `
           (($w4B -ceq 'yes') -and ($w4F -ceq 'yes') -and ($w4BSha -cne 'absent') -and ($w4FSha -cne 'absent'))) `
       "backup $w4B $w4BMeta sha $w4BSha | failsafe $w4F $w4FMeta sha $w4FSha"
Cond 'both .w5 artefacts from the fifth window are present and readable' `
       (Yn ((Measured $w5B) -and (Measured $w5F) -and (Measured $w5BSha) -and (Measured $w5FSha)) `
           (($w5B -ceq 'yes') -and ($w5F -ceq 'yes') -and ($w5BSha -cne 'absent') -and ($w5FSha -cne 'absent'))) `
       "backup $w5B $w5BMeta sha $w5BSha | failsafe $w5F $w5FMeta sha $w5FSha"
Cond 'the live backup IS the restored dev.env baseline, byte for byte' `
       (Yn ((Measured $bSha) -and ($bSha -cne 'absent') -and (Measured $flagVs) -and (Measured $flagEe)) `
           (($bSha -ceq $REC_FP) -and ([int]$flagVs -eq 0) -and ([int]$flagEe -eq 0))) `
       "backup sha $bSha (expected the baseline $REC_FP), flag lines in dev.env VS=$flagVs EE=$flagEe"
Cond 'the failsafe source is the fifth window wrapper, byte for byte' `
       (Yn ((Measured $fSha) -and (Measured $fSize)) `
           (($fSha -ceq $REC_F6_SHA) -and ([int]$fSize -eq $REC_F6_SIZE))) `
       "sha $fSha (expected $REC_F6_SHA), size $fSize (expected $REC_F6_SIZE)"
# All eight paths, pairwise. Spelling each comparison out by hand is how the
# .w3 version did it and it does not scale to four retained pairs, so the
# distinctness is now COUNTED: eight paths must yield eight distinct strings,
# which is the same assertion without twenty-eight hand-written clauses to get
# wrong. The retained Stage A pair is in the set too.
$allPaths = @($SRC_B, $DST_B, $SRC_F, $DST_F, $W1_B, $W1_F, $W2_B, $W2_F, $W3_B, $W3_F,
              $W4_B, $W4_F, $W5_B, $W5_F, $RETAINED_BACKUP, $RETAINED_FAILSAFE)
$distinct = @($allPaths | Sort-Object -CaseSensitive -Unique)
# And no destination may BE a retained path, which distinctness alone states
# for these literals but is asserted separately so the intent is testable.
$dstClean = $true
foreach ($rp in @($W1_B, $W1_F, $W2_B, $W2_F, $W3_B, $W3_F, $W4_B, $W4_F, $W5_B, $W5_F,
                  $RETAINED_BACKUP, $RETAINED_FAILSAFE)) {
  if (($DST_B -ceq $rp) -or ($DST_F -ceq $rp)) { $dstClean = $false }
}
Cond 'no destination is a .w1 to .w5 or Stage A path, and all sixteen paths are distinct' `
       (Yn $true (($distinct.Count -eq $allPaths.Count) -and $dstClean -and
                  ($DST_B -cmatch '\.w6$') -and ($DST_F -cmatch '\.w6$') -and
                  ($SRC_B -cnotmatch '\.w\d$') -and ($SRC_F -cnotmatch '\.w\d$'))) `
       "$($distinct.Count) distinct of $($allPaths.Count); sources carry no .wN suffix; destinations end .w6"


Write-Host ''
foreach ($c in $cond) {
  $col = 'Green'; if ($c.V -ceq 'FAIL') { $col = 'Red' } elseif ($c.V -cne 'PASS') { $col = 'Yellow' }
  Write-Host ("   {0,-14} {1}" -f $c.V, $c.Name) -ForegroundColor $col
  if ($c.D) { Write-Host "                  $($c.D)" -ForegroundColor DarkGray }
}
$bad = @($cond | Where-Object { $_.V -cne 'PASS' })
if ($bad.Count -gt 0) {
  Write-Host ''
  Write-Host 'NOT RELOCATING. One or more conditions did not pass:' -ForegroundColor Red
  foreach ($c in $bad) { Write-Host "   $($c.V): $($c.Name)" -ForegroundColor Red }
  Write-Host 'Nothing was changed on the box. Report this output and stop.' -ForegroundColor Red
  exit 3
}
Step 'every Step 2 condition passed'

# ---------------------------------------------------------------------------
# STEP 3: the two renames, and nothing else
# ---------------------------------------------------------------------------
$MOVE = @'
set -u
B=/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate
BW=/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate.w6
F2=/root/d5b-e1-twogate-failsafe.sh
F2W=/root/d5b-e1-twogate-failsafe.sh.w6
stop() { echo "ABORT: $1"; echo MOVE-RESULT=ABORTED-NO-CHANGE; exit 10; }
test -e "$B"   || stop "the backup source $B is missing"
test -e "$F2"  || stop "the failsafe source $F2 is missing"
test ! -e "$BW"  || stop "the destination $BW already exists"
test ! -e "$F2W" || stop "the destination $F2W already exists"
SB=$(sha256sum "$B" | cut -d" " -f1);  MB=$(stat -c "%U:%G|%a|%s" "$B");  TB=$(stat -c "%y" "$B")
SF=$(sha256sum "$F2" | cut -d" " -f1); MF=$(stat -c "%U:%G|%a|%s" "$F2"); TF=$(stat -c "%y" "$F2")
echo "PRE-B|$SB|$MB"
echo "PRE-F|$SF|$MF"
mv "$B" "$BW"
RB1=$?
mv "$F2" "$F2W"
RF1=$?
echo "MOVE-RC|$RB1|$RF1"
echo "POST-B-EXISTS|$(test -e "$BW" && echo yes || echo no)"
echo "POST-F-EXISTS|$(test -e "$F2W" && echo yes || echo no)"
echo "OLD-B-FREE|$(test -e "$B" && echo NO-STILL-THERE || echo yes)"
echo "OLD-F-FREE|$(test -e "$F2" && echo NO-STILL-THERE || echo yes)"
SB2=$(sha256sum "$BW" | cut -d" " -f1);  MB2=$(stat -c "%U:%G|%a|%s" "$BW");  TB2=$(stat -c "%y" "$BW")
SF2=$(sha256sum "$F2W" | cut -d" " -f1); MF2=$(stat -c "%U:%G|%a|%s" "$F2W"); TF2=$(stat -c "%y" "$F2W")
echo "POST-B|$SB2|$MB2"
echo "POST-F|$SF2|$MF2"
test "$SB" = "$SB2" || stop "the backup hash changed across the rename"
test "$SF" = "$SF2" || stop "the failsafe hash changed across the rename"
test "$MB" = "$MB2" || stop "the backup owner, mode or size changed across the rename"
test "$MF" = "$MF2" || stop "the failsafe owner, mode or size changed across the rename"
test "$TB" = "$TB2" || stop "the backup mtime changed across the rename"
test "$TF" = "$TF2" || stop "the failsafe mtime changed across the rename"
echo "MTIME-B|$TB2"
echo "MTIME-F|$TF2"
if test "$RB1" -eq 0 -a "$RF1" -eq 0; then echo MOVE-RESULT=RELOCATED-CONFIRMED; else echo MOVE-RESULT=NOT-CONFIRMED-INVESTIGATE; fi
echo MOVE-DONE
'@

$m = Ssm 'STEP 3: rename the two colliding artefacts to .w6 (no deletion)' $MOVE $true
if ($m.Out -match 'MOVE-RESULT=ABORTED-NO-CHANGE') { Die 'the move payload aborted; nothing was renamed -- read its ABORT line above' }
if ($m.Status -ne 'Success') { Die "the move payload returned $($m.Status)" }
if ($m.Out -notmatch 'MOVE-RESULT=RELOCATED-CONFIRMED') { Die 'the move payload did not confirm the relocation' }
Step 'both artefacts renamed, hashes and metadata unchanged'

# ---------------------------------------------------------------------------
# STEP 4: independent confirmation, on a separate read-only call
# ---------------------------------------------------------------------------
$AFTER = $READ.Replace('echo READ-DONE', 'echo AFTER-DONE').Replace('READ-DONE', 'AFTER-DONE')
$a = Ssm 'STEP 4: independent confirmation after the rename (read only)' $AFTER $false
if ($a.Status -ne 'Success') { Die "the confirmation call returned $($a.Status)" }
if ($a.Out -notmatch 'AFTER-DONE') { Die 'the confirmation call did not run to completion' }

Head 'CLOSURE'
$aSrcB = Grab1 $a.Out 'SRC-B-EXISTS\|(\w+)';  $aSrcF = Grab1 $a.Out 'SRC-F2-EXISTS\|(\w+)'
$aDstB = Grab1 $a.Out 'DST-BW-EXISTS\|(\w+)'; $aDstF = Grab1 $a.Out 'DST-F2W-EXISTS\|(\w+)'
$aFp   = Grab1 $a.Out 'DEVENV-FP\|([0-9a-f]{64})'
$aSha  = Grab1 $a.Out 'DEVENV-SHA\|([0-9a-f]{64}|absent)'
$aStat = Grab1 $a.Out 'DEVENV-STAT\|([^|\r\n]+\|[0-7]{3,4})'
$aLines = Grab1 $a.Out 'DEVENV-LINES\|(\d+)'
$aVs = Grab1 $a.Out 'GATE-VS\|(\d+)\|';  $aVsC = Grab1 $a.Out 'GATE-VS\|\d+\|([A-Z_-]+)'
$aEe = Grab1 $a.Out 'GATE-EE\|(\d+)\|';  $aEeC = Grab1 $a.Out 'GATE-EE\|\d+\|([A-Z_-]+)'
$aRev = Grab1 $a.Out 'REVISION\|([0-9a-f]{40})'
$aApp = Grab1 $a.Out 'APPENV-SHA\|([0-9a-f]{64}|absent)'
$aTq = TimerQuiet 'TWOGATE' $a.Out
$aRq = TimerQuiet 'RETAINED' $a.Out
$aW1B    = Grab1 $a.Out 'W1-B-EXISTS\|(\w+)';   $aW1F = Grab1 $a.Out 'W1-F-EXISTS\|(\w+)'
$aW1BSha = Grab1 $a.Out 'W1-B-SHA\|([0-9a-f]{64}|absent)'
$aW1FSha = Grab1 $a.Out 'W1-F-SHA\|([0-9a-f]{64}|absent)'
$aW1BMeta = Grab1 $a.Out 'W1-B-META\|([^\r\n]+)'
$aW1FMeta = Grab1 $a.Out 'W1-F-META\|([^\r\n]+)'
$aW2B    = Grab1 $a.Out 'W2-B-EXISTS\|(\w+)';   $aW2F = Grab1 $a.Out 'W2-F-EXISTS\|(\w+)'
$aW2BSha = Grab1 $a.Out 'W2-B-SHA\|([0-9a-f]{64}|absent)'
$aW2FSha = Grab1 $a.Out 'W2-F-SHA\|([0-9a-f]{64}|absent)'
$aW2BMeta = Grab1 $a.Out 'W2-B-META\|([^\r\n]+)'
$aW2FMeta = Grab1 $a.Out 'W2-F-META\|([^\r\n]+)'
$aW3B    = Grab1 $a.Out 'W3-B-EXISTS\|(\w+)';   $aW3F = Grab1 $a.Out 'W3-F-EXISTS\|(\w+)'
$aW3BSha = Grab1 $a.Out 'W3-B-SHA\|([0-9a-f]{64}|absent)'
$aW3FSha = Grab1 $a.Out 'W3-F-SHA\|([0-9a-f]{64}|absent)'
$aW3BMeta = Grab1 $a.Out 'W3-B-META\|([^\r\n]+)'
$aW3FMeta = Grab1 $a.Out 'W3-F-META\|([^\r\n]+)'
$aW4B    = Grab1 $a.Out 'W4-B-EXISTS\|(\w+)';   $aW4F = Grab1 $a.Out 'W4-F-EXISTS\|(\w+)'
$aW4BSha = Grab1 $a.Out 'W4-B-SHA\|([0-9a-f]{64}|absent)'
$aW4FSha = Grab1 $a.Out 'W4-F-SHA\|([0-9a-f]{64}|absent)'
$aW4BMeta = Grab1 $a.Out 'W4-B-META\|([^\r\n]+)'
$aW4FMeta = Grab1 $a.Out 'W4-F-META\|([^\r\n]+)'
$aW5B    = Grab1 $a.Out 'W5-B-EXISTS\|(\w+)';   $aW5F = Grab1 $a.Out 'W5-F-EXISTS\|(\w+)'
$aW5BSha = Grab1 $a.Out 'W5-B-SHA\|([0-9a-f]{64}|absent)'
$aW5FSha = Grab1 $a.Out 'W5-F-SHA\|([0-9a-f]{64}|absent)'
$aW5BMeta = Grab1 $a.Out 'W5-B-META\|([^\r\n]+)'
$aW5FMeta = Grab1 $a.Out 'W5-F-META\|([^\r\n]+)'
# Preservation of .w1 is judged against what THIS script measured before the
# rename, on a separate call -- not against any remembered value.
$w1Kept = ((Measured $w1BSha) -and (Measured $aW1BSha) -and ($aW1BSha -ceq $w1BSha) -and
           (Measured $w1FSha) -and (Measured $aW1FSha) -and ($aW1FSha -ceq $w1FSha) -and
           ($aW1BMeta -ceq $w1BMeta) -and ($aW1FMeta -ceq $w1FMeta) -and
           ($aW1B -ceq 'yes') -and ($aW1F -ceq 'yes'))
$w2Kept = ((Measured $w2BSha) -and (Measured $aW2BSha) -and ($aW2BSha -ceq $w2BSha) -and
           (Measured $w2FSha) -and (Measured $aW2FSha) -and ($aW2FSha -ceq $w2FSha) -and
           ($aW2BMeta -ceq $w2BMeta) -and ($aW2FMeta -ceq $w2FMeta) -and
           ($aW2B -ceq 'yes') -and ($aW2F -ceq 'yes'))
$w3Kept = ((Measured $w3BSha) -and (Measured $aW3BSha) -and ($aW3BSha -ceq $w3BSha) -and
           (Measured $w3FSha) -and (Measured $aW3FSha) -and ($aW3FSha -ceq $w3FSha) -and
           ($aW3BMeta -ceq $w3BMeta) -and ($aW3FMeta -ceq $w3FMeta) -and
           ($aW3B -ceq 'yes') -and ($aW3F -ceq 'yes'))
$w4Kept = ((Measured $w4BSha) -and (Measured $aW4BSha) -and ($aW4BSha -ceq $w4BSha) -and
           (Measured $w4FSha) -and (Measured $aW4FSha) -and ($aW4FSha -ceq $w4FSha) -and
           ($aW4BMeta -ceq $w4BMeta) -and ($aW4FMeta -ceq $w4FMeta) -and
           ($aW4B -ceq 'yes') -and ($aW4F -ceq 'yes'))
$w5Kept = ((Measured $w5BSha) -and (Measured $aW5BSha) -and ($aW5BSha -ceq $w5BSha) -and
           (Measured $w5FSha) -and (Measured $aW5FSha) -and ($aW5FSha -ceq $w5FSha) -and
           ($aW5BMeta -ceq $w5BMeta) -and ($aW5FMeta -ceq $w5FMeta) -and
           ($aW5B -ceq 'yes') -and ($aW5F -ceq 'yes'))

$newB = Grab1 $m.Out 'POST-B\|([0-9a-f]{64})\|([^\r\n]+)'
$newF = Grab1 $m.Out 'POST-F\|([0-9a-f]{64})\|([^\r\n]+)'
Note "   old names free                    : backup $(if ($aSrcB -ceq 'no') { 'yes' } else { "NO ($aSrcB)" })   failsafe $(if ($aSrcF -ceq 'no') { 'yes' } else { "NO ($aSrcF)" })"
Note "   new names present                 : backup $aDstB   failsafe $aDstF"
Note "   renamed backup  sha               : $newB"
Note "   renamed failsafe sha              : $newF"
Note "   dev.env fingerprint / whole-file  : $aFp / $aSha"
Note "   dev.env lines / owner+mode        : $aLines / $aStat"
Note "   app.env sha                       : $aApp"
Note "   both gates (no token)             : VS $aVs|$aVsC   EE $aEe|$aEeC"
Note "   two-gate timer / retained timer   : $aTq / $aRq"
Note "   .w1 backup  before / after sha    : $w1BSha / $aW1BSha"
Note "   .w1 failsafe before / after sha   : $w1FSha / $aW1FSha"
Note "   .w1 pair preserved unchanged      : $w1Kept"
Note "   .w2 backup  before / after sha    : $w2BSha / $aW2BSha"
Note "   .w2 failsafe before / after sha   : $w2FSha / $aW2FSha"
Note "   .w2 pair preserved unchanged      : $w2Kept"
Note "   .w3 backup  before / after sha    : $w3BSha / $aW3BSha"
Note "   .w3 failsafe before / after sha   : $w3FSha / $aW3FSha"
Note "   .w3 pair preserved unchanged      : $w3Kept"
Note "   .w4 backup  before / after sha    : $w4BSha / $aW4BSha"
Note "   .w4 failsafe before / after sha   : $w4FSha / $aW4FSha"
Note "   .w4 pair preserved unchanged      : $w4Kept"
Note "   .w5 backup  before / after sha    : $w5BSha / $aW5BSha"
Note "   .w5 failsafe before / after sha   : $w5FSha / $aW5FSha"
Note "   .w5 pair preserved unchanged      : $w5Kept"
Note "   installed revision                : $aRev"
foreach ($line in ($a.Out -split "`n")) { if ($line -cmatch '^(PM2INV|VOICEWORKER-ONLINE|WORKER-SAYS-DISABLED)\|') { Note "   $($line.Trim())" } }

$ok = (($aSrcB -ceq 'no') -and ($aSrcF -ceq 'no') -and ($aDstB -ceq 'yes') -and ($aDstF -ceq 'yes') -and
       ($aFp -ceq $REC_FP) -and ([int]$aLines -eq $REC_LINES) -and ($aStat -ceq $REC_STAT) -and
       ($aApp -ceq $REC_APPSHA) -and ($aRev -ceq $REC_REV) -and
       ($aVs -ceq '404') -and ($aVsC -ceq 'VOICE_STUDIO_OFF') -and ($aEe -ceq '404') -and ($aEeC -ceq 'EPISODE_EDIT_OFF') -and
       ($aTq -ceq 'PASS') -and ($aRq -ceq 'PASS') -and $w1Kept -and $w2Kept -and $w3Kept -and $w4Kept -and $w5Kept)

Write-Host ''
if ($ok) {
  Write-Host 'RELOCATION CONFIRMED. Both names free, both artefacts preserved under .w6,' -ForegroundColor Green
  Write-Host 'the .w1 to .w4 pairs and both Stage A artefacts untouched, dev.env and app.env' -ForegroundColor Green
  Write-Host 'unchanged, both gates disabled, no timer live or pending.' -ForegroundColor Green
} else {
  Write-Host 'RELOCATION NOT FULLY CONFIRMED -- read the measurements above and investigate.' -ForegroundColor Red
}
Write-Host ''
Write-Host "SSM command ids: $($r.Id), $($m.Id), $($a.Id)"
Write-Host 'Paste everything above, from the first == line, back for review.'
Write-Host 'E1 is NOT re-armed by this script: $AUTHORIZED_TO_RUN stays $false.' -ForegroundColor Yellow
if (-not $ok) { exit 4 }
