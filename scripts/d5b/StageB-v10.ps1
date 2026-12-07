# ============================================================================
# Prime Studios -- D5b Stage B, one execution window.  Windows PowerShell 5.1.
#
# Enable Voice Studio on the DEV box -> synthetic fixture -> upload -> associate
# -> approve -> verify signed playback and the editor/render-manifest contracts
# -> soft-delete cleanup -> RESTORE the disabled flag, always.
#
# TOKEN: entered once, non-echoing, held only in memory and only in an
# HttpClient / Invoke-RestMethod header object.  Never on a command line, never
# written to disk, never sent through SSM, never printed.
#
# FAIL-CLOSED: every request's status and every field taken from a response are
# validated before use.  The first failure throws and the API sequence stops.
# Non-idempotent steps are never retried automatically.
#
# RESTORATION: runs in finally{}, whether the test passed, failed or threw.
# restore2.sh first; if that does not confirm, the unconditional
# stageA-restore.sh.  The final state is verified and reported, and the script
# does NOT claim the flag is disabled unless verification says so.
#
# KNOWN LIMITATION -- forced termination.  Restoration is a finally{} block, so
# it runs on success, on a handled failure and on an unhandled throw.  It does
# NOT run if the process is killed outright: Ctrl+C at a Read-Host prompt,
# closing the console window, Stop-Process, or the machine losing power can all
# bypass finally{}.  If that happens the flag stays on until a restore is run by
# hand, so run the unconditional restore -- stageA-restore.sh, whose hash is
# recorded with $UNCOND_CMD below -- and read its RESTORE-RESULT.  dev.env is also regenerated from app.env by the
# next deploy, which reverts the flag, but that is a side effect, not a plan.
# The 90-minute check-in exists for exactly this case.
#
# v9 CHANGES, and nothing else (diff against v8 is these three items):
#   1. B9  approve  now sends expected_approval_id = $null.  v8 omitted it and
#      the window stopped at 400 EXPECTED_APPROVAL_REQUIRED.  The field is
#      mandatory; an explicit null is accepted and is the correct value here.
#   2. B11 resolve  now sends it too.  readExpected is shared by approve and
#      resolveApproval, and runs before the NOT_MOVED check, so without the
#      field B11 would have failed on 400 instead of reaching its control.
#   3. $beat -> $beatObj, $line -> $lineObj, $src -> $srcOut.  PowerShell
#      variable names are CASE-INSENSITIVE, so $line and $LINE were ONE
#      variable: "$LINE = NeedInt ($line.line_index)" overwrote the line
#      object with its own index before the diagnostic printed it.  That is
#      why three earlier windows reported "line as returned: 0" and an empty
#      speaker.  $BEAT and $LINE were computed before the overwrite, so no
#      request was ever sent a wrong value -- the bug blinded the diagnostic,
#      it did not corrupt the test.  Renaming removes the hazard class.
#
# v10 CHANGES, and nothing else (diff against v9 is this one block):
#   4. Phase 3's tampered-signature negative control, on Evoni's instruction
#      of 2026-12-07.  It had three defects, all of which could have recorded
#      a result the run had not actually established:
#        a. The tamper substituted a FIXED '0'.  A SigV4 signature is hex, so
#           whenever its first character was already '0' -- 1 time in 16 --
#           the "tampered" url was byte-identical to the valid one, and a
#           correct 200 would have been recorded as a failed control.  The
#           replacement is now always a different character.
#        b. Nothing asserted that the two urls actually differ.  They are now
#           compared, and an identical url stops the run.
#        c. A non-403 was only noted, and the run continued.  Only an actual
#           403 now satisfies the control; anything else stops the API
#           sequence and enters the same restoration path as any other stop.
#      Also: a 2xx is now captured explicitly.  Invoke-WebRequest does not
#      throw on success, so an ACCEPTED tampered signature -- the most serious
#      result this control can produce -- previously fell into the same
#      bucket as a transport error.  And the request no longer writes a file:
#      the body is read in memory, so a 200 cannot leave the audio on disk.
#      Neither the url nor the substituted character is ever printed; one hex
#      digit of a signature is still part of a credential.
# No other line changed.  Phase 0, 1, 2, 5 and 6, every API call and all
# restoration logic are byte-identical to v9, whose Windows PowerShell 5.1
# parse Evoni verified at errors : 0.  Restoration is unchanged from v8,
# which restored cleanly in four consecutive windows.
#
# Changes no application code.  Adds no endpoint, table, service, worker,
# auth mechanism or deployment system.  Adds no character record.  Touches no
# Cognito, IAM, bucket policy or production.  No ElevenLabs.  No generation
# worker.  No S3 delete, no hard delete.
# ============================================================================
[CmdletBinding()] param(
  [string]$WavPath = "",
  [string]$ApiBase = "https://dev.primepisodes.com/api/v1",
  [string]$InstanceId = "i-016395bb5f7a51a0b",
  [string]$Tag = "D5B-20261207-STAGEB"
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.Net.Http | Out-Null

$script:LastOk   = 'nothing yet'
$script:Made     = @{}          # what exists, for an accurate residue report
$script:FlagOn   = $false
$script:SkipApi  = $false
function Step($n) { $script:LastOk = $n; Write-Host "  ok: $n" -ForegroundColor DarkGray }
function Note($m) { Write-Host $m }
function Head($m) { Write-Host "`n== $m" -ForegroundColor Cyan }
function Scrub($s) {
  # Nothing this script prints may carry a signature or a bearer token, including
  # text that arrived inside an exception message. Redacting the signature and
  # the credential is what removes the credential from a signed link.
  $t = [string]$s
  $t = [regex]::Replace($t, '(X-Amz-Signature=)[0-9a-fA-F]+', '${1}REDACTED')
  $t = [regex]::Replace($t, '(X-Amz-Credential=)[^&\s"]+', '${1}REDACTED')
  $t = [regex]::Replace($t, '(Bearer\s+)[A-Za-z0-9\._\-]{20,}', '${1}REDACTED')
  return $t
}
function Die($m)  { throw "STOP after '$($script:LastOk)': $(Scrub $m)" }

# --- validation helpers: nothing is used before it is checked ---------------
function NeedUuid($v, $what) {
  if ($v -isnot [string] -or $v -notmatch '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') { Die "$what is not a uuid" }
  return $v
}
function NeedStr($v, $what) {
  if ($v -isnot [string] -or [string]::IsNullOrWhiteSpace($v)) { Die "$what is missing or empty" }
  return $v
}
function NeedInt($v, $what) {
  if ($null -eq $v) { Die "$what is missing" }
  $i = 0; if (-not [int]::TryParse([string]$v, [ref]$i)) { Die "$what is not an integer" }
  return $i
}

# --- one HTTP helper for JSON; throws with the server's code on any non-2xx -
function Api($method, $path, $bodyObj) {
  $uri = "$ApiBase$path"
  $req = @{ Method = $method; Uri = $uri; Headers = $script:H; UseBasicParsing = $true; TimeoutSec = 60 }
  if ($null -ne $bodyObj) { $req.ContentType = 'application/json'; $req.Body = ($bodyObj | ConvertTo-Json -Depth 8 -Compress) }
  try { return Invoke-RestMethod @req }
  catch {
    $sc = '?'; $code = '?'; $msg = ''; $txt = ''
    if ($_.Exception.Response) { try { $sc = [int]$_.Exception.Response.StatusCode } catch {} }
    # On Windows PowerShell 5.1 Invoke-RestMethod has already read and closed
    # the response stream, so GetResponseStream() yields nothing. The body is
    # in $_.ErrorDetails.Message. The stream is kept only as a fallback.
    if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $txt = [string]$_.ErrorDetails.Message }
    if ([string]::IsNullOrWhiteSpace($txt) -and $_.Exception.Response) {
      try {
        $rs = $_.Exception.Response.GetResponseStream()
        $sr = New-Object IO.StreamReader($rs)
        $txt = $sr.ReadToEnd(); $sr.Close()
      } catch {}
    }
    if (-not [string]::IsNullOrWhiteSpace($txt)) {
      try {
        $j = $txt | ConvertFrom-Json
        if ($j.code)  { $code = [string]$j.code } else { $code = '(none in body)' }
        if ($j.error) { $msg  = [string]$j.error }
        if ($j.current_revision) { $msg = "$msg  current_revision=$($j.current_revision)" }
      } catch { $code = '(body not json)' }
    } else { $code = '(no body recovered)' }
    if ($msg) { Note "   server said: $(Scrub $msg)" }
    Die "$method $path -> HTTP $sc code=$code"
  }
}

# --- a request whose refusal is the expected result. Returns the status and
# --- the server's code instead of stopping the run. Used only where the
# --- installed code documents a refusal; never to retry or to paper over one.
function TryApi($method, $path, $bodyObj) {
  $uri = "$ApiBase$path"
  $req = @{ Method = $method; Uri = $uri; Headers = $script:H; UseBasicParsing = $true; TimeoutSec = 60 }
  if ($null -ne $bodyObj) { $req.ContentType = 'application/json'; $req.Body = ($bodyObj | ConvertTo-Json -Depth 8 -Compress) }
  try {
    $r = Invoke-RestMethod @req
    return @{ Status = 200; Code = '(2xx)'; Body = $r }
  }
  catch {
    $sc = 0; $code = '(no body recovered)'; $txt = ''
    if ($_.Exception.Response) { try { $sc = [int]$_.Exception.Response.StatusCode } catch {} }
    if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $txt = [string]$_.ErrorDetails.Message }
    if (-not [string]::IsNullOrWhiteSpace($txt)) {
      try { $j = $txt | ConvertFrom-Json; if ($j.code) { $code = [string]$j.code } else { $code = '(none in body)' } }
      catch { $code = '(body not json)' }
    }
    return @{ Status = $sc; Code = $code; Body = $null }
  }
}

# --- SSM: aws CLI only; carries no token ------------------------------------
function Ssm($label, $cmdText) {
  Head "SSM: $label"
  $tmp = Join-Path $env:TEMP ("ssm-" + [guid]::NewGuid().ToString('N') + ".json")
  $id = ''
  try {
    @{ commands = @($cmdText) } | ConvertTo-Json -Compress | Set-Content -Path $tmp -Encoding ascii
    $id = [string](aws ssm send-command --instance-ids $InstanceId --document-name AWS-RunShellScript --parameters "file://$tmp" --query "Command.CommandId" --output text)
    if ([string]::IsNullOrWhiteSpace($id)) { return @{ Status='SEND-FAILED'; Code=-1; Out=''; Id='' } }
    Note "   CommandId: $id"
    $status = 'Pending'; $tries = 0
    while (($status -eq 'Pending' -or $status -eq 'InProgress') -and $tries -lt 40) {
      Start-Sleep -Seconds 6; $tries++
      $status = (aws ssm get-command-invocation --command-id $id --instance-id $InstanceId --query "Status" --output text)
    }
    $rc  = (aws ssm get-command-invocation --command-id $id --instance-id $InstanceId --query "ResponseCode" --output text)
    $out = (aws ssm get-command-invocation --command-id $id --instance-id $InstanceId --query "StandardOutputContent" --output text)
    $err = (aws ssm get-command-invocation --command-id $id --instance-id $InstanceId --query "StandardErrorContent" --output text)
    Note $out
    if ($err -and $err -ne 'None' -and $err.Trim()) { Note "   stderr: $err" }
    # ResponseCode is the string None while an invocation is still running, and
    # empty if the aws call itself produced nothing. Casting either to [int]
    # throws, so it is parsed instead: an unreadable code is -1, never 0.
    $code = -1; $n = 0
    if ([int]::TryParse([string]$rc, [ref]$n)) { $code = $n }
    if ([string]::IsNullOrWhiteSpace([string]$status)) { $status = 'NO-STATUS' }
    if ($code -lt 0) { Note "   ResponseCode unreadable ('$rc'): treated as NOT successful" }
    return @{ Status=[string]$status; Code=$code; Out=[string]$out; Id=$id }
  }
  catch {
    # Ssm never throws. A missing aws CLI, a credential error, a broken poll or
    # any unexpected response becomes a failed result, so the caller -- above
    # all the restoration block in finally{} -- keeps running and can fall
    # through to the next attempt instead of dying inside finally.
    Write-Host "   SSM CALL FAILED: $(Scrub $_)" -ForegroundColor Red
    return @{ Status='SSM-ERROR'; Code=-1; Out=''; Id=[string]$id }
  }
  finally { Remove-Item $tmp -ErrorAction SilentlyContinue }
}

# --- the three SSM payloads; each decodes, hash-verifies, then runs (fail-closed) ---
# stageA.sh         sha256 612bfbd40f0a57619ed5ba7f78c3030d61e036f6d3f4a484770e6201ae60c50f
# restore2.sh       sha256 27be405bb2958ef49ea8347f00fdc9e7039565b666a35d39111f628d5d726ce4
# stageA-restore.sh sha256 144407e5b0710282aae72d2f2a698a96fc75f47375abc33c577c234ba3a7b365
$ENABLE_CMD  = 'set -u; EXP=612bfbd40f0a57619ed5ba7f78c3030d61e036f6d3f4a484770e6201ae60c50f; rm -f /tmp/stageA.sh /tmp/d5b.body /tmp/d5b.env; printf %s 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 | base64 -d | gunzip > /tmp/stageA.sh; DEC=$?; if test $DEC -ne 0; then echo DECODE-FAILED rc=$DEC; rm -f /tmp/stageA.sh; exit 90; fi; set -- $(sha256sum /tmp/stageA.sh); GOT=$1; echo expected: $EXP; echo actual: $GOT; if test x$GOT != x$EXP; then echo VERIFY-FAILED -- script NOT executed; rm -f /tmp/stageA.sh; exit 91; fi; echo VERIFY-OK -- executing; bash /tmp/stageA.sh; RC=$?; rm -f /tmp/stageA.sh /tmp/d5b.body /tmp/d5b.env; echo SCRIPT-RC=$RC; if test $RC -ne 0; then echo INCOMPLETE-OR-ABORTED -- read STAGEA-RESULT or RESTORE-RESULT above; fi; exit $RC'
$RESTORE_CMD = 'set -u; EXP=27be405bb2958ef49ea8347f00fdc9e7039565b666a35d39111f628d5d726ce4; rm -f /tmp/restore2.sh /tmp/d5b.body /tmp/d5b.env; printf %s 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 | base64 -d | gunzip > /tmp/restore2.sh; DEC=$?; if test $DEC -ne 0; then echo DECODE-FAILED rc=$DEC; rm -f /tmp/restore2.sh; exit 90; fi; set -- $(sha256sum /tmp/restore2.sh); GOT=$1; echo expected: $EXP; echo actual: $GOT; if test x$GOT != x$EXP; then echo VERIFY-FAILED -- script NOT executed; rm -f /tmp/restore2.sh; exit 91; fi; echo VERIFY-OK -- executing; bash /tmp/restore2.sh; RC=$?; rm -f /tmp/restore2.sh /tmp/d5b.body /tmp/d5b.env; echo SCRIPT-RC=$RC; if test $RC -ne 0; then echo INCOMPLETE-OR-ABORTED -- read RESTORE-RESULT above; fi; exit $RC'
$UNCOND_CMD  = 'set -u; EXP=144407e5b0710282aae72d2f2a698a96fc75f47375abc33c577c234ba3a7b365; rm -f /tmp/stageA-restore.sh /tmp/d5b.body /tmp/d5b.env; printf %s H4sICHnbFmsCA3N0YWdlQS1yZXN0b3JlLnNoALVVYW/aSBD97l8xtyUxlmIMCdFVUCIBcRLUXDhB0tOp10bGXsM2ZtfyriEoyf32m12bxDRp++mIAvbs7NuZtzNv3v3m5TLzZox7lK9gFsiF9Q5Oj2cwVcGcQh8m48vLQX/4EVwX0lzBp/Fo6N9Or29OR2P0D+9ACQhmknIFAY8go1IFmUIUmjIpIuoGKYPx1eXfDehPh6MRCJ5sGjCK6DIVCrd1QAYxhSBWNIMA4jxJIMv5wdaCUCkismDXzPFUkSkalVY82+BgOGgAtWYhbeDev0R2J2G9oGqB20QGXCjAZxN8ngK9Z1LJAmDrpZcTximsAwl0pY+LIho1LEkVuLmAlKU0Dlhi3fTyWc5V3oWLnrcQS+rVbrow7NUuvEYoeMzm3paHiK4sv1cbevjQQLa7MKi8NdIMXY5nrtTE960/J+OB32uWH9d8tfXX++3r9mMFsu7AA8g8EhgckNoNAffCXCa4SYiGFunCkxViFMYzzLMEXAnuElrH4Arw1DL18PDGTEQbcNdg7z0slEpv9ZYn+xmBZtkzSLpRC8GPwA3BZniVmYJvUvADuZGWyjYdSDPGVV3bGokIorpIKa+TnaOI4zTmVNWJRiWOvh3iEsei9yFNFfjmhwm+BdOLtg7EouFCAOn1YNKCGY1FRomlsPTAjTFan8DjI8ZYePUH48l1B2o+MAlLJiXjc13OSJeuhXlOpeyaO+f0XkFE00RssJDnlNMsQFRgCtPHQlHQahoeDC7AbjfoipF4Tn2e0dTw8rW63rNNZA552V7ePYg1nuQtkQS9HStAme17N529c9gLXm8saxdrRpoOqtVfkh8Q2N8vUt9g7EiEeeYCASq8HWKGS7Gipr43rzOBOBPL5wjrjEOaBCHtgg7TdIuJGrD6RR4uaITw2C2kSH71Onm75ttw8lJrGhYDDTHZHdtJ4YlL2VJnVF0kP6MeU1z/r/SzGKo0m5rhFsAzoOEtFEgJrGR5SRpyHWIjwocCR4d5sGMcoBH5fRElUgWNWBzTjPIQWZ8HjMsd+arv8KC1VVc5vU9piNrodDSURoAP9R/eTBFB0TawoEEE7jE+SdRWW3pfPdAfz7ZiVi2go63Wv1L6ohDS5eGbHq6bpxG2lavvE060AHpci/7hyX7LkgnFKN9rBFsjfEtQnm2M5md6g/2PkwMpfFEbNDekihh3nsUDk0DEDkGt/0x4sKTki3lE462O5ctnou8+l9pOytAl+d6nXLhVTCM4dpWTNmAzsXhjEkdRiirV5iGziVroetByB1pgO57XOvy90cS/Vueo2TwsnRx0+kHC3aj3K03tFglHhbaWOTkH5TtyH+BsQL11bOT8mf8dfcEajkwz4JRIFEf+g/UdNmYb/gXPRFrzHswxUGs/6fuROkAcP4+gMrD/4djwYCPm+bRXJkzezhhrwlu1vJXAgY3TL4+Y8Gpm/HnFG3G6cI4jtV6OH6fCaeGBLYVz/47ioKidT/F/WMml3WyhxgdZ9AvmyzjkQqxlpdkJIhLoIUwb3EC/DvVrtYVux2dnhRgUXTvxp9fjie/i783lde90NO0PLv1Tdzi+OhtN/vBPcZgkkr7pfDW+fvFzR1efcHl03r/2u4Dt950i6vu2/gPi0eL0xAkAAA== | base64 -d | gunzip > /tmp/stageA-restore.sh; DEC=$?; if test $DEC -ne 0; then echo DECODE-FAILED rc=$DEC; rm -f /tmp/stageA-restore.sh; exit 90; fi; set -- $(sha256sum /tmp/stageA-restore.sh); GOT=$1; echo expected: $EXP; echo actual: $GOT; if test x$GOT != x$EXP; then echo VERIFY-FAILED -- script NOT executed; rm -f /tmp/stageA-restore.sh; exit 91; fi; echo VERIFY-OK -- executing; bash /tmp/stageA-restore.sh; RC=$?; rm -f /tmp/stageA-restore.sh /tmp/d5b.body /tmp/d5b.env; echo SCRIPT-RC=$RC; if test $RC -ne 0; then echo INCOMPLETE-OR-ABORTED -- read STAGEA-RESULT or RESTORE-RESULT above; fi; exit $RC'

# ============================ PHASE 0 : before anything is changed =========
Head "Phase 0 -- local checks (no change to the box)"

if (-not $WavPath) {
  foreach ($c in @("$env:TEMP\$Tag.wav", "C:\tmp\$Tag.wav", "$PWD\$Tag.wav", "C:\$Tag.wav")) {
    if (Test-Path -LiteralPath $c) { $WavPath = $c; break }
  }
}
if (-not $WavPath -or -not (Test-Path -LiteralPath $WavPath)) {
  Write-Host "The WAV was not found. Re-run with -WavPath '<full path>'." -ForegroundColor Yellow
  Write-Host "Regenerate it with:" -ForegroundColor Yellow
  Write-Host "  ffmpeg -nostdin -y -f lavfi -i `"sine=frequency=440:duration=3`" -ar 44100 -ac 1 -c:a pcm_s16le `"$env:TEMP\$Tag.wav`""
  exit 2
}
$WavPath = (Resolve-Path -LiteralPath $WavPath).Path
$WavLen  = (Get-Item -LiteralPath $WavPath).Length
$WavSha  = (Get-FileHash -LiteralPath $WavPath -Algorithm SHA256).Hash.ToLower()
Note "   wav:    $WavPath"
Note "   bytes:  $WavLen"
Note "   sha256: $WavSha"
if ($WavLen -lt 10000 -or $WavLen -gt 52428800) { Write-Host "refusing: implausible wav size" -ForegroundColor Red; exit 2 }
Step 'wav validated'

$sec  = Read-Host "ADMIN access token (not echoed)" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try   { $AT = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) }
finally {
  # The managed string above is a copy, so the unmanaged buffer is zeroed and
  # freed here rather than left to leak for the life of the process.
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  $bstr = [IntPtr]::Zero
  $sec.Dispose(); Remove-Variable sec -ErrorAction SilentlyContinue
}
if ([string]::IsNullOrWhiteSpace($AT) -or $AT.Length -lt 200) { Write-Host "refusing: that does not look like an access token" -ForegroundColor Red; exit 2 }
$script:H = @{ Authorization = "Bearer $AT" }
Note "   token held in memory only; length $($AT.Length)"
Step 'token in memory'

# Fixture pre-check. /shows is not behind the Voice Studio gate, so this runs
# before the flag goes on. A retry must not create a second show or episode.
$shows = Api GET '/shows' $null
$list  = @(); if ($shows.data) { $list = @($shows.data) } elseif ($shows -is [array]) { $list = @($shows) }
$prior = $list | Where-Object { $_.name -eq $Tag }
if ($prior) {
  $SHOW = NeedUuid @($prior)[0].id 'pre-existing show id'
  Note "   REUSING existing show $SHOW"
  $script:Made['shows'] = 'pre-existing (reused)'
} else { $SHOW = $null }
Step 'fixture pre-check'

# ============================ PHASE 1 : enable ============================
$r = Ssm 'enable VOICE_STUDIO (stageA.sh)' $ENABLE_CMD
if ($r.Code -ne 0 -or $r.Out -notmatch 'STAGEA-RESULT=OPEN-AWAITING-TOKEN-TESTS') {
  Write-Host "`nENABLE DID NOT CONFIRM -- nothing was created. Flag state is whatever the output above says." -ForegroundColor Red
  Write-Host "If it shows ABORTED-NO-CHANGE the box is untouched and no restore is needed." -ForegroundColor Yellow
  if ($r.Out -notmatch 'ABORTED-NO-CHANGE') { $script:FlagOn = $true; $script:SkipApi = $true }
  if (-not $script:FlagOn) { Remove-Variable AT -ErrorAction SilentlyContinue; exit 3 }
  Note '   the flag may be on: skipping the API phase and going straight to restoration'
} else { $script:FlagOn = $true; Step 'VOICE_STUDIO=on, gate answering 401' }

$ok = $false
try {
  if ($script:SkipApi) { Die 'enable did not confirm; no fixture was attempted' }
  if (-not $script:FlagOn) { Die 'flag not on' }

  # ========================== PHASE 2 : the API chain =====================
  Head "Phase 2 -- fixture through the existing routes"

  if (-not $SHOW) {
    $res  = Api POST '/shows' @{ name = $Tag }
    $SHOW = NeedUuid ($res.data.id) 'show id'
    $script:Made['shows'] = $SHOW
    Step "B2 show $SHOW"
  }

  # A retry must not create a second episode under the reused show. The list
  # route filters by show and excludes soft-deleted rows (listEpisodes).
  $EP = $null
  $eps = Api GET "/episodes?show_id=$SHOW&limit=100" $null
  $priorEp = @($eps.data) | Where-Object { $_.title -eq "$Tag ep" } | Select-Object -First 1
  if ($priorEp) {
    $EP = NeedUuid ($priorEp.id) 'pre-existing episode id'
    $script:Made['episodes'] = 'pre-existing (reused)'
    Note "   REUSING existing episode $EP"
    Step "B3 episode $EP (reused)"
  } else {
    $res = Api POST '/episodes' @{ title = "$Tag ep"; show_id = $SHOW }
    $EP  = NeedUuid ($res.data.id) 'episode id'
    $script:Made['episodes'] = $EP
    Step "B3 episode $EP"
  }

  # The initial-write contract (A1c R1, Evoni 2026-10-27, quoted at
  # episodeController.js:397): the episode's current script revision is sent
  # with the first script written to it, exactly as with any later save.
  # saveEpisodeScript runs with requireRevision:true, so a PUT without it is
  # refused 409 SCRIPT_REVISION_REQUIRED. GET /episodes/:id carries the
  # revision at the top level of the response, beside data.
  $cur  = Api GET "/episodes/$EP" $null
  $REV0 = NeedStr ($cur.script_revision) 'current script_revision'
  Note "   current script_revision $REV0"

  # The speaker label must parse as a speaker. SPEAKER_LINE in
  # utils/scriptSpeaker.js:32 allows one or two capitalised words of LETTERS
  # only -- \p{Lu}[\p{L}'.-]* -- so D5BTESTER failed on its digit: the line
  # fell through to narration with speaker_key null, and the studio read then
  # found no spoken line. Verified against the real parser: D5BTESTER gives
  # speaker_key null, DEVTESTER gives "devtester" with prime false, and the
  # studio sets spoken = Boolean(speaker_key) && !prime
  # (voiceStudioService.js:1182). DEVTESTER is in neither NOT_SPEAKERS nor
  # NARRATION_WORDS, and is not one of Prime's names.
  $ScriptText = "## BEAT: 1`r`n`r`n**DEVTESTER:** `"Testing media delivery.`"`r`n"
  $null = Api PUT "/episodes/$EP" @{ script_content = $ScriptText; script_revision = $REV0 }
  Step 'B4 script saved'

  $st  = Api GET "/voice-studio/$EP/studio" $null
  $d   = $st.data; if (-not $d) { Die 'studio payload has no data' }
  $REV = NeedStr ($d.script_revision) 'script_revision'
  $beatObj = @($d.beats) | Where-Object { $_.usable -eq $true } | Select-Object -First 1
  if (-not $beatObj) {
    Note '   beats the studio returned:'
    foreach ($b in @($d.beats)) { Note "    beat $($b.beat_number) duplicate=$($b.duplicate) usable=$($b.usable) lines=$(@($b.lines).Count)" }
    Die 'no usable beat in the saved script'
  }
  $lineObj = @($beatObj.lines) | Where-Object { $_.spoken -eq $true } | Select-Object -First 1
  if (-not $lineObj) {
    # Say what the parser actually made of the script, so this is diagnosable
    # from one run instead of guessed at.
    Note "   beat $($beatObj.beat_number) parsed these lines:"
    foreach ($l in @($beatObj.lines)) {
      Note "    idx $($l.line_index) spoken=$($l.spoken) prime=$($l.prime) speaker_key=$(if ($null -eq $l.speaker_key) { 'NULL' } else { "'$($l.speaker_key)'" }) words=$(Scrub $l.words)"
    }
    Note '   a line is spoken when speaker_key is set and it is not Prime; speaker_key is'
    Note '   null when the label did not parse as a speaker (letters only, one or two words).'
    Die 'no spoken non-Prime line in the usable beat'
  }
  $BEAT = NeedInt ($lineObj.beat_number) 'beat_number'
  $LINE = NeedInt ($lineObj.line_index) 'line_index'
  Note "   revision $REV   beat $BEAT   line $LINE"
  # The v5 run printed an empty speaker_written although the parser produces
  # DEVTESTER for this text. It is display-only and never sent in a request,
  # but print the line as the server returned it so the next run settles it
  # instead of leaving it inferred.
  Note "   line as returned: $(Scrub (($lineObj | ConvertTo-Json -Compress -Depth 4)))"
  Step 'B5 studio read'

  # ---- B6 multipart upload, binary-safe, token in an in-memory header ----
  $hc = New-Object System.Net.Http.HttpClient
  try {
    $hc.Timeout = [TimeSpan]::FromMinutes(5)
    $hc.DefaultRequestHeaders.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $AT)
    $mp = New-Object System.Net.Http.MultipartFormDataContent
    $kind = New-Object System.Net.Http.StringContent('uploaded')
    $mp.Add($kind, 'kind')
    $fs = [IO.File]::OpenRead($WavPath)
    $fc = New-Object System.Net.Http.StreamContent($fs)
    $fc.Headers.ContentType = New-Object System.Net.Http.Headers.MediaTypeHeaderValue('audio/wav')
    $mp.Add($fc, 'audio', "$Tag.wav")
    $resp = $hc.PostAsync("$ApiBase/voice-studio/$EP/sources", $mp).GetAwaiter().GetResult()
    $txt  = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    $fs.Close()
    $sc = [int]$resp.StatusCode
    if ($sc -lt 200 -or $sc -gt 299) {
      $c = '-'; try { $c = ($txt | ConvertFrom-Json).code } catch {}
      Die "B6 upload -> HTTP $sc code=$c"
    }
    $up  = $txt | ConvertFrom-Json
    $SRC = NeedUuid ($up.data.source.id) 'source id'
    $KEY = NeedStr  ($up.data.source.s3_key) 's3_key'
    $script:Made['voice_source_assets'] = $SRC
    $script:Made['s3_object'] = $KEY
    Note "   existed: $($up.data.existed)"
    Note "   key:     $KEY"
    if ($KEY -ne "episodes/$EP/voice/sources/$WavSha.wav") { Die "the stored key does not match the local sha256 -- expected episodes/$EP/voice/sources/$WavSha.wav" }
    Step "B6 upload, key matches local sha256"
  } finally {
    if ($resp) { $resp.Dispose() }
    if ($mp)   { $mp.Dispose() }   # disposes the StringContent, the StreamContent and its FileStream
    $hc.Dispose()
  }

  # Every Voice Studio body field is snake_case: the route reads
  # req.body?.source_asset_id and passes it to the service's sourceAssetId
  # (voiceStudioRoutes.js:143-145 at the installed revision). v5 sent the
  # service's own camelCase argument names, so source_asset_id arrived
  # undefined and createCandidate refused 404 NOT_FOUND "Source not found"
  # (voiceStudioService.js:464) -- the source existed; the field did not.
  $res   = Api POST "/voice-studio/$EP/candidates" @{ source_asset_id = $SRC; label = $Tag }
  $CAND  = NeedUuid ($res.data.candidate.id) 'candidate id'
  $REVID = NeedUuid ($res.data.revision.id)  'candidate revision id'
  $script:Made['line_voice_candidates'] = $CAND
  $script:Made['line_voice_candidate_revisions'] = $REVID
  Step "B7 candidate $CAND"

  # voiceStudioRoutes.js:152-154: script_revision, beat_number, line_index.
  $res   = Api POST "/voice-studio/$EP/candidates/$CAND/associate" @{ script_revision = $REV; beat_number = $BEAT; line_index = $LINE }
  $ASSOC = NeedUuid ($res.data.association.id) 'association id'
  $script:Made['line_voice_associations'] = $ASSOC
  Step "B8 association $ASSOC (registry_character_id expected NULL)"

  # voiceStudioRoutes.js:166-168: candidate_revision_id, script_revision.
  # approve returns { approval_id, superseded } -- NOT { approval: { id } }
  # (voiceStudioService.js, approve: "return { approval_id: row.id, superseded: replaced }").
  #
  # expected_approval_id is MANDATORY, not optional. approve calls
  #   const expected = readExpected(expectedApprovalId);
  # and readExpected refuses an ABSENT field outright:
  #   if (value === undefined) fail(400, 'EXPECTED_APPROVAL_REQUIRED', ...)
  # An explicit null IS accepted and means "the page saw no approval in force
  # at this line". That is true here: this line has never been approved. The
  # service then checks it -- checkExpected(atLine, expected) with atLine null
  # and expected null -- so the optimistic-concurrency guard is satisfied
  # rather than bypassed. ConvertTo-Json renders $null as JSON null, which is
  # what distinguishes it from omitting the field.
  $res  = Api POST "/voice-studio/$EP/candidates/$CAND/approve" @{ candidate_revision_id = $REVID; script_revision = $REV; expected_approval_id = $null }
  $APPR = NeedUuid ($res.data.approval_id) 'approval id'
  Note "   superseded a previous approval: $($res.data.superseded)"
  $script:Made['line_voice_approvals'] = $APPR
  Step "B9 approval $APPR"

  # B10. The approval's state, from the application rather than assumed.
  $sm = Api GET "/voice-studio/$EP/summary" $null
  $me = @($sm.data.approvals) | Where-Object { $_.approval_id -eq $APPR } | Select-Object -First 1
  if (-not $me) { Die 'the new approval is not in /summary' }
  Note "   state=$($me.state)  playable=$($me.playable)  resolution.status=$($me.resolution.status)  speaker=$(Scrub $me.speaker)"
  Note "   counts: $(Scrub (($sm.data.counts | ConvertTo-Json -Compress)))"
  if ($me.state -ne 'current') { Die "approval state is '$($me.state)', expected 'current' (isPlayable is state -eq current)" }
  if ($me.playable -ne $true) { Die 'the approval is not playable' }
  if ($me.resolution.status -ne 'bound') { Die "resolution.status is '$($me.resolution.status)', expected 'bound'" }
  Step 'B10 approval is current, playable and bound'

  # B11. Resolution, exercised as the installed code defines it. resolveApproval
  # refuses unless the state is moved or ambiguous:
  #   if (e.state !== 'moved' && e.state !== 'ambiguous') fail(409, 'NOT_MOVED', ...)
  # A freshly approved, bound take is 'current', so the SUCCESS path of
  # resolution cannot be reached by this fixture: it needs a line that moved or
  # became ambiguous after approval. What is verified here is that the refusal
  # is the documented one. A 2xx would be a real finding and stops the run.
  # resolveApproval shares readExpected with approve (voiceStudioService.js
  # calls it at both sites), so expected_approval_id is mandatory here too --
  # and it is read BEFORE the transaction, hence before the NOT_MOVED check.
  # Omitting it would return 400 EXPECTED_APPROVAL_REQUIRED and the Die below
  # would fire on the wrong failure, never reaching the control being tested.
  # null is the correct value: resolveApproval compares it against the OTHER
  # approval in force at the target line --
  #   const other = atTarget && atTarget.id !== a.id ? atTarget : null;
  # -- which excludes this approval itself, and there is no other. (That
  # comparison is after the NOT_MOVED refusal, so it is not reached here.)
  $rr = TryApi POST "/voice-studio/$EP/approvals/$APPR/resolve" @{ script_revision = $REV; line_index = $LINE; expected_approval_id = $null }
  Note "   resolve on a bound approval -> HTTP $($rr.Status) code=$($rr.Code)  (409 NOT_MOVED expected)"
  # Fail-closed: ONLY an actual 409 with code NOT_MOVED satisfies this negative
  # control. Anything else -- a 2xx (resolve succeeded on a bound approval, a
  # real finding), another status, another code, or a body that could not be
  # read -- stops the API sequence and goes to restoration. A refusal is never
  # called verified when its expected status and code were not observed.
  if ($rr.Status -ne 409 -or $rr.Code -ne 'NOT_MOVED') {
    $what = if ($rr.Status -ge 200 -and $rr.Status -lt 300) { 'resolve SUCCEEDED on a bound approval' } else { 'resolve was refused, but not as documented' }
    Die "$what -- HTTP $($rr.Status) code=$($rr.Code); only 409 NOT_MOVED satisfies this negative control"
  }
  Step 'B11 resolution refused 409 NOT_MOVED as documented (its success path needs a moved or ambiguous line: NOT TESTED)'

  # ========================== PHASE 3+4 : contracts =======================
  Head "Phase 3 -- response contracts (existing behaviour, asserted as-is)"

  $tk = Api GET "/voice-studio/$EP/takes" $null
  $t0 = @($tk.data) | Select-Object -First 1
  if (-not $t0) { Die '/takes returned no take' }
  if ($t0.PSObject.Properties.Name -contains 's3_key') { Die '/takes exposed s3_key; listTakes is expected to strip it' }
  $tkUrl = NeedStr ($t0.audio_url) '/takes audio_url'
  Step '/takes: signed url present, s3_key absent'

  $pl = Api GET "/voice-studio/$EP/playable" $null
  $p0 = @($pl.data.takes) | Select-Object -First 1
  if (-not $p0) { Die '/playable returned no take (the approval is not playable)' }
  if ($p0.PSObject.Properties.Name -notcontains 's3_key') { Die '/playable is MISSING s3_key; the editor and render manifest need it' }
  if ($p0.s3_key -ne $KEY) { Die "/playable s3_key '$($p0.s3_key)' does not match the uploaded key" }
  $plUrl = NeedStr ($p0.audio_url) '/playable audio_url'
  # The select aliases s.id AS source_id, so the field is source_id.
  Note "   /playable script_revision: $($pl.data.script_revision)   source_id: $($p0.source_id)   sha256: $($p0.sha256)"
  if ($p0.source_id -ne $SRC) { Die "/playable source_id '$($p0.source_id)' is not the source that was uploaded" }
  if ($p0.sha256 -and $p0.sha256 -ne $WavSha) { Die "/playable sha256 does not match the local wav" }
  Note "   held (not playable): $(@($pl.data.held).Count)"
  Step '/playable: signed url present AND s3_key preserved'

  foreach ($pair in @(@('/takes',$tkUrl), @('/playable',$plUrl))) {
    $q = ([uri]$pair[1]).Query
    $exp = ($q -split '&' | Where-Object { $_ -match 'X-Amz-Expires=' }) -replace '^\?',''
    Note "   $($pair[0]) url params: $exp ; algorithm present: $([bool]($q -match 'X-Amz-Algorithm=AWS4-HMAC-SHA256')) ; signed: $([bool]($q -match 'X-Amz-Signature='))"
    if ($q -notmatch 'X-Amz-Expires=900') { Die "$($pair[0]) signed url does not carry X-Amz-Expires=900" }
    if ($pair[1] -eq $KEY -or $pair[1] -notmatch 'X-Amz-Signature=') { Die "$($pair[0]) did not return a signed url" }
  }
  Step 'both signed urls carry X-Amz-Expires=900 (identical signatures are NOT a failure)'

  $got = Join-Path $env:TEMP "$Tag-got.wav"
  Remove-Item $got -ErrorAction SilentlyContinue
  # No auth header: the url is pre-signed. Wrapped so a failure reports a status
  # code only -- an exception message can otherwise contain the whole url.
  try { Invoke-WebRequest -Uri $plUrl -OutFile $got -UseBasicParsing -TimeoutSec 120 }
  catch {
    $gs = '?'; if ($_.Exception.Response) { try { $gs = [int]$_.Exception.Response.StatusCode } catch {} }
    Die "signed retrieval failed -> HTTP $gs"
  }
  $gLen = (Get-Item $got).Length
  $gSha = (Get-FileHash $got -Algorithm SHA256).Hash.ToLower()
  Note "   retrieved bytes: $gLen (expected $WavLen)"
  Note "   retrieved sha256: $gSha"
  if ($gLen -ne $WavLen) { Die "retrieved $gLen bytes, expected $WavLen" }
  if ($gSha -ne $WavSha) { Die 'retrieved bytes are not the uploaded bytes' }
  Step 'signed retrieval returned the intended bytes, sha256 identical'

  # ---- Negative control: one character of the signature changed ----------
  # The replacement must DIFFER from the character it replaces. A fixed '0'
  # (what this did before) leaves the url byte-identical whenever the first
  # signature character is already '0' -- 1 in 16, since a SigV4 signature is
  # hex -- and a correct 200 would then be recorded as a failed control.
  if ($plUrl -match 'X-Amz-Signature=([0-9a-fA-F])') { $sigCh = $Matches[1] }
  else { Die 'no hex signature digit in the signed url; the negative control cannot be built' }
  $repl = if ($sigCh -eq '0') { '1' } else { '0' }
  $bad  = $plUrl -replace '(X-Amz-Signature=).', ('${1}' + $repl)
  # Fail closed if the tamper changed nothing. The urls are COMPARED, never
  # printed, and the character itself is not printed either: one hex digit of
  # a signature is still part of a credential.
  if ($bad -eq $plUrl) { Die 'the tampered url is identical to the valid signed url; this control would prove nothing' }
  Note "   tamper: one signature character replaced with a different value; urls differ: $($bad -ne $plUrl)"
  # No -OutFile and no temp file: the response is read in memory, so a 200
  # cannot quietly leave the audio on disk. A 2xx is captured explicitly --
  # Invoke-WebRequest does not throw on success, so without this a tampered
  # url that was ACCEPTED would land in the same bucket as a transport error.
  $negStatus = 0
  try {
    $negResp = Invoke-WebRequest -Uri $bad -UseBasicParsing -TimeoutSec 60
    $negStatus = [int]$negResp.StatusCode
  }
  catch { if ($_.Exception.Response) { try { $negStatus = [int]$_.Exception.Response.StatusCode } catch {} } }
  Note "   tampered signature -> HTTP $negStatus (403 required)"
  # Only an actual 403 satisfies this control. Anything else stops the API
  # sequence and enters the existing restoration path in finally{}.
  if ($negStatus -ne 403) {
    $what = if ($negStatus -ge 200 -and $negStatus -lt 300) { 'A TAMPERED SIGNATURE WAS ACCEPTED -- this is a real finding' }
            elseif ($negStatus -eq 0) { 'the request did not complete, so no refusal was observed' }
            else { 'the refusal was not the documented one' }
    Die "$what -- HTTP $negStatus; only 403 satisfies this negative control"
  }
  Step 'negative control: the tampered url differed from the valid one and was refused 403'

  Head "Phase 4 -- editor / render manifest (manual, 2 minutes)"
  Note "   Open: https://dev.primepisodes.com/episodes/$EP  -> Episode Editor"
  Note "   Confirm: the take appears playable; NO 'dialogue_take_not_current' finding;"
  Note "            the dialogue sound plays; the render manifest's dialogue source"
  Note "            reference still carries s3_key / sha256 / content_type / duration_ms."
  Note "   (editTimeline.js:395 consumes s3_key; renderManifestService.js:86 emits it.)"
  Note "   Answer y to continue to cleanup, or n to stop the test here."
  Note "   EITHER answer still runs restoration; this prompt is not a way around it."
  Note "   Do not close the window or interrupt the script: that can bypass the"
  Note "   restore block, and the flag would stay on until a restore is run by hand."
  $ans = Read-Host "   editor and render manifest look right? (y/n)"
  if ($ans -notmatch '^(y|Y)') { Die 'operator reported the editor check as not satisfied' }
  Step 'editor checked by operator'

  # ========================== PHASE 5 : cleanup ===========================
  Head "Phase 5 -- cleanup through existing soft-delete routes (no hard delete, no S3 delete)"
  $null = Api DELETE "/voice-studio/$EP/candidates/$CAND" $null ; Step 'candidate soft-deleted'
  $null = Api DELETE "/episodes/$EP" $null                      ; Step 'episode soft-deleted'
  $null = Api DELETE "/shows/$SHOW" $null                       ; Step 'show soft-deleted'
  $ok = $true
}
catch { Write-Host "`nAPI SEQUENCE STOPPED: $(Scrub $_)" -ForegroundColor Red }
finally {
  # ========================== PHASE 6 : restoration, always ===============
  Remove-Variable AT -ErrorAction SilentlyContinue
  $script:H = $null

  Head "Phase 6 -- restoration (attempted whether the test passed or failed)"
  $disabled = $false; $r1 = $null; $r2 = $null
  if ($script:FlagOn) {
    # A restore counts only when the SSM invocation itself SUCCEEDED, exited 0,
    # AND its output confirms the gate is closed. A send failure, a poll that
    # timed out, a non-zero exit or empty output is NOT a restoration.
    $r1 = Ssm 'restore2.sh (pre-state asserted)' $RESTORE_CMD
    Note "   restore2: Status=$($r1.Status) ResponseCode=$($r1.Code)"
    if ($r1.Status -eq 'Success' -and $r1.Code -eq 0 -and $r1.Out -match 'RESTORE-RESULT=DISABLED-CONFIRMED') { $disabled = $true }
    if (-not $disabled) {
      Write-Host "   restore2 did not confirm; invoking the unconditional restore" -ForegroundColor Yellow
      $r2 = Ssm 'stageA-restore.sh (unconditional, idempotent)' $UNCOND_CMD
      Note "   unconditional: Status=$($r2.Status) ResponseCode=$($r2.Code)"
      if ($r2.Status -eq 'Success' -and $r2.Code -eq 0 -and $r2.Out -match 'RESTORE-RESULT=DISABLED-CONFIRMED') { $disabled = $true }
    }
  } else { Note '   flag was never turned on; nothing to restore' }

  Head 'FINAL REPORT'
  Note "  API sequence:        $(if($ok){'COMPLETED'}else{'STOPPED'})"
  Note "  last successful step: $($script:LastOk)"
  if ($script:FlagOn) {
    if ($disabled) {
      Write-Host "  VOICE_STUDIO:        DISABLED - confirmed by 404 VOICE_STUDIO_OFF" -ForegroundColor Green
    } else {
      Write-Host "  VOICE_STUDIO:        *** LEFT ENABLED - NOT CONFIRMED DISABLED ***" -ForegroundColor Red
      Write-Host "  Both restore attempts failed to confirm." -ForegroundColor Red
      Write-Host "    restore2:      Status=$(if($r1){$r1.Status}) Code=$(if($r1){$r1.Code}) CommandId=$(if($r1){$r1.Id})" -ForegroundColor Red
      Write-Host "    unconditional: Status=$(if($r2){$r2.Status}) Code=$(if($r2){$r2.Code}) CommandId=$(if($r2){$r2.Id})" -ForegroundColor Red
      Write-Host "  ACTION REQUIRED: re-run the unconditional restore until it confirms." -ForegroundColor Red
      Write-Host "  Read their output above. The flag also self-reverts on the next deploy," -ForegroundColor Yellow
      Write-Host "  because dev.env is regenerated from app.env." -ForegroundColor Yellow
    }
    $srcOut = if ($disabled -and $r2) { $r2.Out } elseif ($disabled) { $r1.Out } elseif ($r2) { $r2.Out } else { $r1.Out }
    $hl = @($srcOut -split "`n" | Where-Object { $_ -match '/health|episode-worker|episode-voice-worker|app.env|bound|studio no token' })
    Note '  from the restore output:'
    foreach ($l in $hl) { Note "   $l" }
  }
  Note '  residue created by this run (soft deletes leave rows; nothing deletes the S3 object):'
  if ($script:Made.Count -eq 0) { Note '   none' }
  foreach ($k in $script:Made.Keys) { Note "   $k = $($script:Made[$k])" }
  Note '  No S3 delete, no hard delete, no IAM/bucket/Cognito/production change, no ElevenLabs call,'
  Note '  no generation-worker activation, no application code change. Phase 1C remains NO-GO.'
}
