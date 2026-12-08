# ============================================================================
# A1-envelope-v1.ps1  --  Authorization 1: ONE read-only ADMIN GET
# Windows PowerShell 5.1.  Authorized by Evoni, "E1 API Envelope Diagnosis",
# Authorization 1 (2026-12-08).
#
# WHAT THIS DOES
#   Issues exactly ONE authenticated ADMIN request:
#       GET /api/v1/episodes/addd05f8-0b80-43a9-a242-d6bcd9522154/edit
#   and reports, from the response alone, whether the documented envelope and
#   voice-take structure are what E1-window-v9.ps1 is now written to read.
#
# WHAT IT DOES NOT DO
#   No write of any kind: the only HTTP verb it can emit is GET, and the path
#   is pinned to the one authorized above. One request, counted and enforced.
#   It does NOT touch AWS, SSM, psql, pm2 or the box. It does NOT enable Voice
#   Studio, arm a timer, place dialogue or alter the approved take.
#
#   It also does NOT re-probe the Voice Studio gate. Authorization 1 covers one
#   GET, to /edit; calling /voice-studio/:ep/playable to see the 404 would be a
#   second request. Voice Studio stays disabled, and that state was last
#   verified in the E1 restoration evidence (404 + VOICE_STUDIO_OFF both
#   unauthenticated and as ADMIN). GET /edit returns voice takes with the gate
#   off because episodeEditService calls voiceTakesFor in process; the gate is
#   route middleware on the voice-studio router only (voiceStudioRoutes.js:53).
#
# DATA HANDLING
#   The ADMIN token is read with -AsSecureString, held in memory, never
#   printed, logged or written. The signed audio URL is NEVER printed: only
#   whether one is present, and the documented expiry marker. No script text,
#   speaker, words or dialogue content is read out of the payload -- Keys()
#   returns key NAMES only. Nothing is written to disk.
#
# USAGE
#   powershell -ExecutionPolicy Bypass -File scripts\d5b\A1-envelope-v1.ps1
# ============================================================================

[CmdletBinding()]
param(
  [string]$ApiBase = 'https://dev.primepisodes.com/api/v1'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Off

# --- the fixture, from the Window 5 amendment (docs/audit/...2026-12-07.md) --
$EPISODE_ID    = 'addd05f8-0b80-43a9-a242-d6bcd9522154'
$APPROVAL_ID   = 'cee9ba74-e998-4df9-b3d8-7a017f469660'
$ASSOCIATION_ID= 'ff1f1e3b-7868-4010-8fd1-719af0b4655e'
$SOURCE_ID     = '2f7450bb-b051-4fd0-95c8-c130b9facf15'
$SOURCE_SHA256 = '72ec9529b2ed67375cf341610a7bf0215b1ddcee0aceeedb7920a2122573ebf9'
$BEAT          = 1
$LINE_INDEX    = 0

$AUTHORIZED_PATH = "/episodes/$EPISODE_ID/edit"

$script:LastOk   = 'start'
$script:Requests = 0
$script:Findings = New-Object System.Collections.ArrayList

function Head($m) { Write-Host "`n== $m" -ForegroundColor Cyan }
function Note($m) { Write-Host $m }
function Step($n) { $script:LastOk = $n; Write-Host "  ok: $n" -ForegroundColor DarkGray }
function Rec($m)  { [void]$script:Findings.Add($m); Write-Host "  REC: $m" -ForegroundColor DarkCyan }
function Scrub($s) {
  $t = [string]$s
  $t = [regex]::Replace($t, '(X-Amz-Signature=)[0-9a-fA-F]+', '${1}REDACTED')
  $t = [regex]::Replace($t, '(X-Amz-Credential=)[^&\s"]+',   '${1}REDACTED')
  $t = [regex]::Replace($t, '(Bearer\s+)[A-Za-z0-9\._\-]{20,}', '${1}REDACTED')
  return $t
}
function Die($m) { throw "STOP after '$($script:LastOk)': $(Scrub $m)" }
function NeedInt($v, $what) {
  if ($null -eq $v) { Die "$what is missing" }
  $i = 0; if (-not [int]::TryParse([string]$v, [ref]$i)) { Die "$what is not an integer" }
  return $i
}

# region SHAPE-HELPERS
# Extracted verbatim by scripts/d5b/test-envelope-shapes.ps1 and shared, byte
# for byte, with scripts/d5b/A1-envelope-v1.ps1. The test asserts both copies
# are identical, so this block cannot drift between the two scripts.
# ---------------------------------------------------------------------------
# RESPONSE SHAPES, read from the installed source, NOT assumed.
#
#   src/routes/voiceStudioRoutes.js:101  and
#   src/routes/episodeEditRoutes.js:86   both answer a success as
#       { success: true, data: <payload> }
#   and an error as (voiceStudioRoutes.js:74, episodeEditRoutes.js:65)
#       { success: false, error: <text>, code?: <code>, ...extra }   -- no data
#
# v8 read the payload fields off the TOP level ($body.takes), so each one was
# $null. Arr($null) is @(), so "expected exactly 1 playable take, got 0" was
# reported for a response that in fact carried the take. That is the entire E1
# A1 failure; the fixture was never at fault (Tier 1 and Tier 2B).
#
# The three payloads are NOT uniformly shaped, and three field names differ
# between them. Each endpoint is read by its own function below, written
# against the service that builds it:
#
#  GET /voice-studio/:ep/playable      voiceStudioService.playableApprovals
#      data = { script_revision, takes: ARRAY, held: ARRAY }
#      take = { approval_id, beat_number, line_index, candidate_id,
#               revision_id, in_ms, out_ms, gain_db, fade_in_ms, fade_out_ms,
#               normalise, source_id, s3_key, sha256, content_type, audio_url }
#      (1) The source asset is `source_id` here -- the query aliases
#          s.id AS source_id. v8 asserted on `source_asset_id`: a second,
#          independent bug on the line after the envelope bug, which would
#          have failed A1 again even once the envelope was unwrapped.
#      held = { approval_id, beat_number, line_index, state, reason_text }
#      (2) held carries `reason_text` and NO `reason`.
#
#  GET /episodes/:ep/edit              episodeEditService.loadEditIn
#      data = { edit_revision, c1b, rows, edit }
#      (3) `edit_revision` is a SIBLING of `edit`, not a field inside it.
#      edit = { fps, beatModes, beatDurations, segments, pip, visibility,
#               items, audioItems, ..., voiceTakes }
#      edit.voiceTakes is an OBJECT KEYED BY APPROVAL ID (voiceTakesFor
#      builds out[r.id] = {...}), not an array. Arr() on it would report 1 for
#      any number of takes, so it is read as (id, take) pairs. Each value =
#      { playable, state, reason, association_id, beat_number, line_index,
#        in_ms, out_ms, source_duration_ms, gain_db, fade_in_ms, fade_out_ms,
#        normalise, source_asset_id, s3_key, sha256, source_kind,
#        content_type, source_raw_clip_id, source_in_ms, source_out_ms,
#        audio_url }
#      (4) The source asset is `source_asset_id` HERE -- the opposite of
#          /playable -- and these entries carry `reason`, not `reason_text`.
#
#  GET /episodes/:ep/edit/findings     episodeEditService.reviewReadiness
#      data = { ready, edit_revision, script_revision, script_seq,
#               counts: { blocking, warning }, findings: ARRAY }
#
# A MISSING KEY IS NEVER READ AS AN EMPTY LIST. HasKey separates "the server
# said none" from "this script is reading the wrong shape" -- the distinction
# whose absence cost the first E1 window.
#
# Nothing here reads audio_url, s3_key, a token, speaker, words or any script
# text out of a payload. Keys() returns key NAMES only, never values.
# ---------------------------------------------------------------------------

function HasKey($o, $name) {
  if ($null -eq $o) { return $false }
  if ($o -is [string] -or $o -is [ValueType] -or $o -is [Array]) { return $false }
  if ($null -eq $o.PSObject) { return $false }
  return [bool]$o.PSObject.Properties[$name]
}
function Keys($o) {
  if ($null -eq $o) { return '(null)' }
  if ($o -is [string]) { return '(scalar:String)' }
  if ($o -is [ValueType]) { return "(scalar:$($o.GetType().Name))" }
  if ($o -is [Array]) { return "(array[$($o.Count)])" }
  if ($null -eq $o.PSObject) { return '(no psobject)' }
  $n = @($o.PSObject.Properties | ForEach-Object { $_.Name })
  if ($n.Count -eq 0) { return '(no keys)' }
  return [string]::Join(',', $n)
}
function Unwrap($resp, $what) {
  # ${what}, not $what: inside a double-quoted string PowerShell reads "${what}:"
  # as a drive-qualified variable (like $env: or $script:) and refuses to parse
  # the file. Caught by the laptop's parse check, 2026-12-08.
  if ($null -eq $resp) { Die "${what}: the response had no body" }
  if (-not (HasKey $resp 'success')) { Die "${what}: no 'success' field -- not the documented envelope (keys: $(Keys $resp))" }
  if (-not [bool]$resp.success)      { Die "${what}: the server answered success=false" }
  if (-not (HasKey $resp 'data'))    { Die "${what}: 'success' present but no 'data' payload (keys: $(Keys $resp))" }
  if ($null -eq $resp.data)          { Die "${what}: the 'data' payload is null" }
  return $resp.data
}

# --- GET /voice-studio/:ep/playable ---------------------------------------
function PlayableTakes($data) {
  if (-not (HasKey $data 'takes')) { Die "GET /playable: no 'takes' key in the data payload (keys: $(Keys $data))" }
  if ($null -eq $data.takes) { return @() }
  return @($data.takes)
}
function PlayableHeld($data) {
  if (-not (HasKey $data 'held')) { Die "GET /playable: no 'held' key in the data payload (keys: $(Keys $data))" }
  if ($null -eq $data.held) { return @() }
  return @($data.held)
}
# state + reason_text only: both are fixed service enums (STATE_REASONS /
# lc.REASONS), never script text.
function HeldLines($data) {
  $out = New-Object System.Collections.ArrayList
  foreach ($h in (PlayableHeld $data)) {
    [void]$out.Add("approval=$([string]$h.approval_id) beat=$([string]$h.beat_number) line=$([string]$h.line_index) state=$([string]$h.state) reason_text=$([string]$h.reason_text)")
  }
  return @($out.ToArray())
}

# --- GET /episodes/:ep/edit ------------------------------------------------
function EditRevisionOf($data) {
  if (-not (HasKey $data 'edit_revision')) { Die "GET /edit: no 'edit_revision' in the data payload (keys: $(Keys $data))" }
  return [string]$data.edit_revision
}
function EditOf($data) {
  if (-not (HasKey $data 'edit')) { Die "GET /edit: no 'edit' in the data payload (keys: $(Keys $data))" }
  if ($null -eq $data.edit)       { Die 'GET /edit: the edit payload is null' }
  return $data.edit
}
function EditItems($data) {
  $e = EditOf $data
  if (-not (HasKey $e 'items')) { Die "GET /edit: no 'items' in data.edit (keys: $(Keys $e))" }
  if ($null -eq $e.items) { return @() }
  return @($e.items)
}
function VoiceTakePairs($data) {
  $e = EditOf $data
  if (-not (HasKey $e 'voiceTakes')) { Die "GET /edit: no 'voiceTakes' in data.edit (keys: $(Keys $e))" }
  $v = $e.voiceTakes
  if ($null -eq $v) { return @() }
  if ($v -is [Array]) { Die 'GET /edit: data.edit.voiceTakes is an array; the documented shape is an object keyed by approval id' }
  if ($null -eq $v.PSObject) { return @() }
  $out = New-Object System.Collections.ArrayList
  # [pscustomobject], NOT a hashtable: when a function returns exactly one
  # hashtable PowerShell unrolls it and $x.Count is the hashtable's KEY count
  # (2), so a single voice take would be reported as "2 entries". Call sites
  # also wrap this in @() -- belt and braces, because the fixture has one take.
  foreach ($p in $v.PSObject.Properties) { [void]$out.Add([pscustomobject]@{ Id = [string]$p.Name; Take = $p.Value }) }
  return @($out.ToArray())
}
function VoiceTakeById($data, $id) {
  foreach ($p in (VoiceTakePairs $data)) { if ($p.Id -eq [string]$id) { return $p.Take } }
  return $null
}
# These entries carry `reason` (the code), not `reason_text`.
function VoiceTakeLines($data) {
  $out = New-Object System.Collections.ArrayList
  foreach ($p in (VoiceTakePairs $data)) {
    $t = $p.Take
    [void]$out.Add("approval=$($p.Id) playable=$([string]$t.playable) state=$([string]$t.state) reason=$([string]$t.reason) beat=$([string]$t.beat_number) line=$([string]$t.line_index)")
  }
  return @($out.ToArray())
}

# --- GET /episodes/:ep/edit/findings --------------------------------------
function FindingsOf($data) {
  if (-not (HasKey $data 'findings')) { Die "GET /edit/findings: no 'findings' in the data payload (keys: $(Keys $data))" }
  if ($null -eq $data.findings) { return @() }
  return @($data.findings)
}
function FindingCodes($data) { return @((FindingsOf $data) | ForEach-Object { [string]$_.code }) }
# endregion SHAPE-HELPERS

# ============================================================================
# the single authorized request
# ============================================================================
Head 'ADMIN access token'
Note '   Paste the ADMIN access token. It is not echoed, not logged, not stored.'
$sec = Read-Host 'ADMIN access token (not echoed)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try { $AT = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
if ([string]::IsNullOrWhiteSpace($AT)) { Die 'no token was entered' }
$H = @{ Authorization = "Bearer $AT"; Accept = 'application/json' }
Step 'token held in memory'

# The interlock: one GET, one path, nothing else. This is what makes "read
# only" a property of the code rather than a promise.
function OneAuthorizedGet($method, $path) {
  if ([string]$method -ne 'get')            { Die "BLOCKED: only GET is permitted; '$method' was attempted" }
  if ([string]$path -ne $AUTHORIZED_PATH)   { Die "BLOCKED: only '$AUTHORIZED_PATH' is authorized; '$path' was attempted" }
  if ($script:Requests -ge 1)               { Die 'BLOCKED: Authorization 1 permits exactly one request and one has been made' }
  $script:Requests++
  $r = Invoke-WebRequest -Method 'get' -Uri "$ApiBase$path" -Headers $H -UseBasicParsing -TimeoutSec 60
  return @{ Status = [int]$r.StatusCode; Body = ($r.Content | ConvertFrom-Json) }
}

Head "GET $AUTHORIZED_PATH"
try { $resp = OneAuthorizedGet 'get' $AUTHORIZED_PATH }
catch {
  $sc = '?'; $code = '?'; $txt = ''
  if ($_.Exception.Response) { try { $sc = [int]$_.Exception.Response.StatusCode } catch {} }
  if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $txt = [string]$_.ErrorDetails.Message }
  if (-not [string]::IsNullOrWhiteSpace($txt)) {
    try { $j = $txt | ConvertFrom-Json; if ($j.code) { $code = [string]$j.code }; if ($j.error) { Note "   server said: $(Scrub $j.error)" } } catch { $code = '(body not json)' }
  }
  Die "GET $AUTHORIZED_PATH -> HTTP $sc code=$code"
}

# --- 1. HTTP 200 and success=true ------------------------------------------
if ($resp.Status -ne 200) { Die "expected HTTP 200, got $($resp.Status)" }
Note "   HTTP status  : $($resp.Status)"
Note "   envelope keys: $(Keys $resp.Body)"
if (-not (HasKey $resp.Body 'success')) { Die "the response carries no 'success' field (keys: $(Keys $resp.Body))" }
if (-not [bool]$resp.Body.success)      { Die 'the server answered success=false' }
Rec "1. HTTP 200 and success=true: PASS (envelope keys: $(Keys $resp.Body))"
Step 'HTTP 200, success=true'

# --- 2. the expected data envelope -----------------------------------------
$d = Unwrap $resp.Body 'GET /edit'
Note "   data keys    : $(Keys $d)"
$missing = @()
foreach ($k in @('edit_revision','c1b','rows','edit')) { if (-not (HasKey $d $k)) { $missing += $k } }
if ($missing.Count -ne 0) { Die "the data payload is missing: $([string]::Join(', ', $missing)) (keys: $(Keys $d))" }
Rec "2. data envelope: PASS (keys: $(Keys $d))"
Step 'the documented data envelope is present'

# --- 3. edit state and edit revision readable through the envelope ---------
$rev = EditRevisionOf $d
[void](NeedInt $rev 'edit_revision')
$edit = EditOf $d
$items = @(EditItems $d)
Note "   edit_revision          : $rev   (read at data.edit_revision)"
Note "   inside data.edit?      : $(HasKey $edit 'edit_revision')  <- v8 read it here and found nothing"
Note "   data.edit keys         : $(Keys $edit)"
Note "   timeline items         : $($items.Count)"
Note "   data.rows              : $(Keys $d.rows)"
Note "   c1b                    : $(Keys $d.c1b)"
foreach ($i in $items) { Note "     item $($i.id) kind=$($i.kind)" }
$editMissing = @()
foreach ($k in @('fps','items','voiceTakes')) { if (-not (HasKey $edit $k)) { $editMissing += $k } }
if ($editMissing.Count -ne 0) { Die "data.edit is missing: $([string]::Join(', ', $editMissing)) (keys: $(Keys $edit))" }
Rec "3. edit state and revision: PASS edit_revision=$rev (sibling of 'edit', NOT inside it); data.edit keys: $(Keys $edit)"
Rec "3. timeline items: $($items.Count); dialogue placements: $(@($items | Where-Object { $_.kind -eq 'dialogue_placement' }).Count)"
Step 'edit state and edit_revision read through the envelope'

# --- 4. the approved take in the expected voice-take structure -------------
$pairs = @(VoiceTakePairs $d)
Note "   voiceTakes entries     : $($pairs.Count)  (object keyed by approval id, not an array)"
foreach ($l in (VoiceTakeLines $d)) { Note "     voiceTake: $l" }
$vt = VoiceTakeById $d $APPROVAL_ID
if ($null -eq $vt) {
  # "if returned" -- absence is reported, not treated as a failure.
  Rec "4. approved take in data.edit.voiceTakes: NOT RETURNED ($($pairs.Count) entries present)"
  Rec '5. approval id and source sha256: NOT TESTED (no take returned)'
  Rec '6. signed audio URL: NOT TESTED (no take returned)'
  Step 'no voice take returned for the fixture approval'
} else {
  Note "   voiceTake keys         : $(Keys $vt)"
  $vtMissing = @()
  foreach ($k in @('playable','state','reason','association_id','beat_number','line_index','source_asset_id','sha256','audio_url')) {
    if (-not (HasKey $vt $k)) { $vtMissing += $k }
  }
  if ($vtMissing.Count -ne 0) { Die "the voice take is missing: $([string]::Join(', ', $vtMissing)) (keys: $(Keys $vt))" }
  Note "   playable / state       : $([string]$vt.playable) / $([string]$vt.state)  reason=$([string]$vt.reason)"
  Note "   beat / line_index      : $([string]$vt.beat_number) / $([string]$vt.line_index)"
  Rec "4. approved take in data.edit.voiceTakes: PASS keyed by approval id; keys: $(Keys $vt)"
  Rec "4. playable=$([string]$vt.playable) state=$([string]$vt.state) reason=$([string]$vt.reason) beat=$([string]$vt.beat_number) line=$([string]$vt.line_index)"

  # --- 5. approval id and source sha256 match the fixture ------------------
  $idOk  = @($pairs | Where-Object { $_.Id -eq $APPROVAL_ID }).Count -eq 1
  $shaOk = ([string]$vt.sha256 -eq $SOURCE_SHA256)
  $srcOk = ([string]$vt.source_asset_id -eq $SOURCE_ID)
  $assOk = ([string]$vt.association_id -eq $ASSOCIATION_ID)
  $beatOk= ([int]$vt.beat_number -eq $BEAT -and [int]$vt.line_index -eq $LINE_INDEX)
  Note "   approval id match      : $idOk"
  Note "   source_asset_id match  : $srcOk"
  Note "   sha256 match           : $shaOk"
  Note "   association_id match   : $assOk"
  Note "   beat/line match        : $beatOk"
  if (-not $idOk)  { Die 'the approval id key does not match the fixture approval' }
  if (-not $shaOk) { Die 'the take sha256 does not match the Window 5 record' }
  if (-not $srcOk) { Die 'the take source_asset_id does not match the Window 5 record' }
  Rec "5. identifiers: PASS approval_id=$APPROVAL_ID source_asset_id matches, sha256 matches, association_id match=$assOk, beat/line match=$beatOk"

  # --- 6. the signed audio URL is present (never printed) -----------------
  $u = [string]$vt.audio_url
  if ([string]::IsNullOrWhiteSpace($u)) {
    $why = [string]$vt.audio_unavailable
    if ([string]::IsNullOrWhiteSpace($why)) { $why = '(no audio_unavailable code given)' }
    Note "   audio_url              : NULL  reason code: $why"
    Rec "6. signed audio URL: NOT PRESENT (audio_url null, audio_unavailable=$why)"
  } else {
    $exp900 = ($u -match 'X-Amz-Expires=900')
    $signed = ($u -match 'X-Amz-Signature=')
    Note '   audio_url              : present (signed, NOT printed)'
    Note "   X-Amz-Expires=900      : $exp900"
    Note "   carries a signature    : $signed"
    Rec "6. signed audio URL: PASS present, signed=$signed, X-Amz-Expires=900=$exp900 (URL not printed, not persisted)"
  }
  Step 'the approved take, its identifiers and its audio URL were read'
}

# ============================================================================
# report
# ============================================================================
Write-Host "`n================= AUTHORIZATION 1 RESULT =================" -ForegroundColor Green
Write-Host "  requests issued : $($script:Requests)  (authorized: exactly 1, GET only)"
Write-Host "  endpoint        : GET $AUTHORIZED_PATH"
Write-Host '  writes          : none possible -- GET-only interlock, single pinned path'
Write-Host '  gate            : not re-probed (that would be a second request); Voice Studio untouched'
Write-Host ''
foreach ($f in $script:Findings) { Write-Host "  $f" }
Write-Host '==========================================================' -ForegroundColor Green
Write-Host ''
Write-Host 'Paste everything above, from the first == line, back for review.'
