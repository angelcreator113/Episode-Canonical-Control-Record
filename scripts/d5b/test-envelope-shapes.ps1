# ============================================================================
# test-envelope-shapes.ps1  --  offline response-shape tests (condition 8)
# Windows PowerShell 5.1.  Touches no network, no AWS, no database, no box.
#
# WHAT IT TESTS
#   The SHAPE-HELPERS region is EXTRACTED VERBATIM from E1-window-v9.ps1 and
#   executed, so these cases exercise the shipped text, not a copy of it. The
#   same region is extracted from A1-envelope-v1.ps1 and asserted identical,
#   so the two scripts cannot drift apart.
#
#   Responses are built by ConvertFrom-Json on literal JSON -- the same object
#   model Invoke-RestMethod produces -- so a case cannot pass by being built
#   out of PowerShell objects that the real API would never produce.
#
# WHY THE CANARIES ARE HERE
#   Twice in this programme a harness of mine passed while testing nothing:
#   once because an awk extraction silently matched nothing on a CRLF
#   checkout, once because a fixture mutation was a no-op. So: extraction is
#   asserted to contain every function it claims to test, every ok-case body
#   must return $true, and every refusal case must name the message it
#   expects. A vacuous body or a silent extraction failure is a FAIL here.
#
# USAGE
#   powershell -ExecutionPolicy Bypass -File scripts\d5b\test-envelope-shapes.ps1
# ============================================================================

$ErrorActionPreference = 'Stop'
Set-StrictMode -Off

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$V9   = Join-Path $here 'E1-window-v9.ps1'
$ENV1 = Join-Path $here 'A1-envelope-v1.ps1'

function RegionOf($path) {
  if (-not (Test-Path $path)) { throw "not found: $path" }
  $txt = [IO.File]::ReadAllText($path)
  $m = [regex]::Match($txt, '(?s)# region SHAPE-HELPERS.*?# endregion SHAPE-HELPERS')
  if (-not $m.Success) { throw "the SHAPE-HELPERS region was not found in $path" }
  # .gitattributes carries `* text=auto`, so these files are CRLF on Windows.
  # Normalise before comparing, so the parity check is about content.
  return ($m.Value -replace "`r`n", "`n")
}

Write-Host '== extraction' -ForegroundColor Cyan
$r9 = RegionOf $V9
$re = RegionOf $ENV1
Write-Host "   E1-window-v9.ps1   : $($r9.Length) chars"
Write-Host "   A1-envelope-v1.ps1 : $($re.Length) chars"
if ($r9 -ne $re) { throw 'DRIFT: the SHAPE-HELPERS region differs between E1-window-v9.ps1 and A1-envelope-v1.ps1' }
Write-Host '   identical in both  : True'

# Canary: a region that extracted but lost its content would define nothing
# and every case below would then fail in a confusing way, or worse, pass.
$NEEDED = @('function HasKey','function Keys','function Unwrap','function PlayableTakes',
            'function PlayableHeld','function HeldLines','function EditRevisionOf','function EditOf',
            'function EditItems','function VoiceTakePairs','function VoiceTakeById','function VoiceTakeLines',
            'function FindingsOf','function FindingCodes')
foreach ($n in $NEEDED) {
  if ($r9 -notmatch [regex]::Escape($n)) { throw "extraction canary: '$n' is not in the extracted region" }
}
Write-Host "   all $($NEEDED.Count) functions present : True"

# Die() lives outside the region (it is the window's own). Stub it so a
# refusal is observable as a thrown message.
function Die($m) { throw "DIE: $m" }
Invoke-Expression $r9
if (-not (Get-Command Unwrap -ErrorAction SilentlyContinue)) { throw 'extraction canary: Unwrap is not defined after Invoke-Expression' }

# ---------------------------------------------------------------------------
$script:pass = 0
$script:fail = 0
function Case($name, $expect, $body) {
  $err = $null; $res = $null
  try { $res = & $body } catch { $err = [string]$_.Exception.Message }
  if ($expect -eq 'ok') {
    if ($null -ne $err) { Write-Host "  FAIL $name -- unexpected refusal: $err" -ForegroundColor Red; $script:fail++; return }
    if ($res -ne $true) { Write-Host "  FAIL $name -- the case body did not return `$true (got '$res'); a case that asserts nothing is a failure" -ForegroundColor Red; $script:fail++; return }
    Write-Host "  pass $name"; $script:pass++
  } else {
    if ($null -eq $err) { Write-Host "  FAIL $name -- expected a refusal naming '$expect'; nothing was thrown" -ForegroundColor Red; $script:fail++; return }
    if ($err -notlike "*$expect*") { Write-Host "  FAIL $name -- expected '$expect', got: $err" -ForegroundColor Red; $script:fail++; return }
    Write-Host "  pass $name (correctly refused)"; $script:pass++
  }
}

# --- fixtures: literal JSON, parsed the way Invoke-RestMethod parses --------
$AP  = 'cee9ba74-e998-4df9-b3d8-7a017f469660'
$SRC = '2f7450bb-b051-4fd0-95c8-c130b9facf15'
$SHA = '72ec9529b2ed67375cf341610a7bf0215b1ddcee0aceeedb7920a2122573ebf9'

$J_PLAYABLE = @'
{"success":true,"data":{"script_revision":"sr1-2c235705c772e6e4239d7f3fb1b7d1fbbd9ca621","takes":[
 {"approval_id":"cee9ba74-e998-4df9-b3d8-7a017f469660","beat_number":1,"line_index":0,
  "candidate_id":"79d6831a-7814-4a5e-97b6-dc2057a3e871","revision_id":"597003d9-2eec-4652-ac90-3aac4a350d13",
  "in_ms":0,"out_ms":1400,"gain_db":0,"fade_in_ms":0,"fade_out_ms":0,"normalise":false,
  "source_id":"2f7450bb-b051-4fd0-95c8-c130b9facf15","s3_key":"voice/dev/x.webm",
  "sha256":"72ec9529b2ed67375cf341610a7bf0215b1ddcee0aceeedb7920a2122573ebf9","content_type":"audio/webm",
  "audio_url":"https://example.invalid/voice/dev/x.webm?X-Amz-Expires=900&X-Amz-Signature=abc123"}],"held":[]}}
'@
$J_PLAYABLE_EMPTY = '{"success":true,"data":{"script_revision":"sr1-aaa","takes":[],"held":[]}}'
$J_PLAYABLE_HELD  = @'
{"success":true,"data":{"script_revision":"sr1-aaa","takes":[],"held":[
 {"approval_id":"cee9ba74-e998-4df9-b3d8-7a017f469660","beat_number":1,"line_index":0,"state":"needs_review","reason_text":"The script was saved since this take was approved or re-confirmed. Check it still fits."},
 {"approval_id":"11111111-1111-1111-1111-111111111111","beat_number":2,"line_index":3,"state":"moved","reason_text":"The line moved."}]}}
'@
$J_NO_TAKES = '{"success":true,"data":{"script_revision":"sr1-aaa","held":[]}}'
$J_NO_HELD  = '{"success":true,"data":{"script_revision":"sr1-aaa","takes":[]}}'

$J_EDIT = @'
{"success":true,"data":{"edit_revision":7,"c1b":{"ready":true},"rows":[{"beat":1}],"edit":{
 "fps":30,"beatModes":{},"beatDurations":{},"segments":[],"pip":[],"visibility":{},
 "items":[{"id":"aaaaaaaa-0000-0000-0000-000000000001","kind":"scene_clip"},
          {"id":"aaaaaaaa-0000-0000-0000-000000000002","kind":"audio_item"}],
 "audioItems":[],"voiceTakes":{
  "cee9ba74-e998-4df9-b3d8-7a017f469660":{"playable":true,"state":"current","reason":null,
   "association_id":"ff1f1e3b-7868-4010-8fd1-719af0b4655e","beat_number":1,"line_index":0,
   "in_ms":0,"out_ms":1400,"source_duration_ms":1400,"gain_db":0,"fade_in_ms":0,"fade_out_ms":0,
   "normalise":false,"source_asset_id":"2f7450bb-b051-4fd0-95c8-c130b9facf15","s3_key":"voice/dev/x.webm",
   "sha256":"72ec9529b2ed67375cf341610a7bf0215b1ddcee0aceeedb7920a2122573ebf9","source_kind":"uploaded",
   "content_type":"audio/webm","source_raw_clip_id":null,"source_in_ms":0,"source_out_ms":1400,
   "audio_url":"https://example.invalid/voice/dev/x.webm?X-Amz-Expires=900&X-Amz-Signature=abc123"},
  "22222222-2222-2222-2222-222222222222":{"playable":false,"state":"needs_review","reason":"script_saved",
   "association_id":"33333333-3333-3333-3333-333333333333","beat_number":2,"line_index":1,
   "source_asset_id":"44444444-4444-4444-4444-444444444444","sha256":"ff","audio_url":null,
   "audio_unavailable":"BUCKET_NOT_CONFIGURED"}}}}}
'@
$J_EDIT_EMPTY_TAKES = '{"success":true,"data":{"edit_revision":0,"c1b":{},"rows":[],"edit":{"fps":30,"items":[],"voiceTakes":{}}}}'
$J_EDIT_NO_ITEMS    = '{"success":true,"data":{"edit_revision":1,"c1b":{},"rows":[],"edit":{"fps":30,"voiceTakes":{}}}}'
$J_EDIT_NO_TAKES    = '{"success":true,"data":{"edit_revision":1,"c1b":{},"rows":[],"edit":{"fps":30,"items":[]}}}'
$J_EDIT_NO_REV      = '{"success":true,"data":{"c1b":{},"rows":[],"edit":{"fps":30,"items":[],"voiceTakes":{}}}}'
$J_EDIT_TAKES_ARRAY = '{"success":true,"data":{"edit_revision":1,"c1b":{},"rows":[],"edit":{"fps":30,"items":[],"voiceTakes":[]}}}'
# v8's own mistaken model of /edit: edit_revision nested inside `edit`.
$J_EDIT_V8_MODEL    = '{"success":true,"data":{"edit":{"edit_revision":7,"fps":30,"items":[],"voiceTakes":{}}}}'

$J_FINDINGS = @'
{"success":true,"data":{"ready":false,"edit_revision":7,"script_revision":"sr1-aaa","script_seq":"2",
 "counts":{"blocking":1,"warning":2},"findings":[
 {"code":"dialogue_unplaced","severity":"blocking","beat":1,"line_index":0},
 {"code":"beat_untimed","severity":"warning","beat":2,"line_index":null},
 {"code":"no_scene_clip","severity":"warning","beat":3,"line_index":null}]}}
'@
$J_FINDINGS_EMPTY = '{"success":true,"data":{"ready":true,"edit_revision":7,"script_revision":"sr1-aaa","script_seq":"2","counts":{"blocking":0,"warning":0},"findings":[]}}'
$J_FINDINGS_NONE  = '{"success":true,"data":{"ready":true,"edit_revision":7,"counts":{"blocking":0,"warning":0}}}'

# error envelopes, as voiceStudioRoutes.sendError / episodeEditRoutes.sendError build them
$J_ERR_GATE  = '{"success":false,"error":"Voice Studio is not switched on","code":"VOICE_STUDIO_OFF"}'
$J_ERR_PLAIN = '{"success":false,"error":"Something went wrong. Nothing was changed."}'
$J_NO_DATA   = '{"success":true}'
$J_NULL_DATA = '{"success":true,"data":null}'
$J_BARE      = '{"script_revision":"sr1-aaa","takes":[],"held":[]}'

Write-Host "`n== envelope" -ForegroundColor Cyan
Case 'E1 Unwrap accepts the documented success envelope' 'ok' {
  $d = Unwrap ($J_PLAYABLE | ConvertFrom-Json) 'GET /playable'
  return ((HasKey $d 'takes') -and (HasKey $d 'held') -and ([string]$d.script_revision -ne ''))
}
Case 'E2 Unwrap refuses the gate-off error envelope' 'success=false' {
  [void](Unwrap ($J_ERR_GATE | ConvertFrom-Json) 'GET /playable'); return $true
}
Case 'E3 Unwrap refuses a generic error envelope' 'success=false' {
  [void](Unwrap ($J_ERR_PLAIN | ConvertFrom-Json) 'GET /edit'); return $true
}
Case 'E4 Unwrap refuses success with no data' "no 'data' payload" {
  [void](Unwrap ($J_NO_DATA | ConvertFrom-Json) 'GET /edit'); return $true
}
Case 'E5 Unwrap refuses a null data payload' "'data' payload is null" {
  [void](Unwrap ($J_NULL_DATA | ConvertFrom-Json) 'GET /edit'); return $true
}
Case 'E6 Unwrap refuses a bare un-enveloped payload' 'not the documented envelope' {
  [void](Unwrap ($J_BARE | ConvertFrom-Json) 'GET /playable'); return $true
}
Case 'E7 Unwrap refuses a null response' 'no body' {
  [void](Unwrap $null 'GET /edit'); return $true
}
Case 'E8 the error envelope carries no data key at all' 'ok' {
  $e = $J_ERR_GATE | ConvertFrom-Json
  return ((HasKey $e 'code') -and (-not (HasKey $e 'data')) -and ([string]$e.code -eq 'VOICE_STUDIO_OFF'))
}

Write-Host "`n== GET /voice-studio/:ep/playable" -ForegroundColor Cyan
Case 'P1 the take is found through the envelope' 'ok' {
  $d = Unwrap ($J_PLAYABLE | ConvertFrom-Json) 'GET /playable'
  $t = @(PlayableTakes $d)[0]
  return (@(PlayableTakes $d).Count -eq 1 -and [string]$t.approval_id -eq $AP -and [string]$t.sha256 -eq $SHA)
}
Case 'P2 REGRESSION: the v8 top-level read finds nothing' 'ok' {
  # v8 did `$takes = Arr $pl.takes` with $pl = $g.Body. On the real envelope
  # that property does not exist, so it was $null, Arr($null) is @(), and A1
  # reported "expected exactly 1 playable take, got 0". This case pins the
  # cause of the failed E1 window.
  $body = $J_PLAYABLE | ConvertFrom-Json
  $v8 = $body.takes
  $v9 = @(PlayableTakes (Unwrap $body 'GET /playable'))
  return (($null -eq $v8) -and ($v9.Count -eq 1))
}
Case 'P3 /playable names the source asset source_id, not source_asset_id' 'ok' {
  # The other half of the A1 defect: v8 asserted on source_asset_id here.
  $t = @(PlayableTakes (Unwrap ($J_PLAYABLE | ConvertFrom-Json) 'GET /playable'))[0]
  return ((HasKey $t 'source_id') -and (-not (HasKey $t 'source_asset_id')) -and ([string]$t.source_id -eq $SRC))
}
Case 'P4 an empty response reads as zero, not as an error' 'ok' {
  $d = Unwrap ($J_PLAYABLE_EMPTY | ConvertFrom-Json) 'GET /playable'
  return (@(PlayableTakes $d).Count -eq 0 -and @(PlayableHeld $d).Count -eq 0)
}
Case 'P5 a missing takes key is refused, not read as empty' "no 'takes' key" {
  [void](PlayableTakes (Unwrap ($J_NO_TAKES | ConvertFrom-Json) 'GET /playable')); return $true
}
Case 'P6 a missing held key is refused, not read as empty' "no 'held' key" {
  [void](PlayableHeld (Unwrap ($J_NO_HELD | ConvertFrom-Json) 'GET /playable')); return $true
}
Case 'P7 held entries are counted and their state and reason reported' 'ok' {
  $d = Unwrap ($J_PLAYABLE_HELD | ConvertFrom-Json) 'GET /playable'
  $lines = @(HeldLines $d)
  return (@(PlayableHeld $d).Count -eq 2 -and $lines.Count -eq 2 -and
          $lines[0] -like '*state=needs_review*' -and $lines[0] -like '*reason_text=The script was saved*' -and
          $lines[1] -like '*state=moved*')
}
Case 'P8 held diagnostics leak no URL, key or signature' 'ok' {
  $all = [string]::Join(' ', @(HeldLines (Unwrap ($J_PLAYABLE_HELD | ConvertFrom-Json) 'GET /playable')))
  return (($all -notmatch 'http') -and ($all -notmatch 'X-Amz') -and ($all -notmatch 's3_key'))
}

Write-Host "`n== GET /episodes/:ep/edit" -ForegroundColor Cyan
Case 'D1 edit_revision is read at the data level' 'ok' {
  $d = Unwrap ($J_EDIT | ConvertFrom-Json) 'GET /edit'
  return ((EditRevisionOf $d) -eq '7')
}
Case 'D2 edit_revision is NOT inside data.edit' 'ok' {
  # v8 read $ed.edit.edit_revision first. Even unwrapped, that is the wrong
  # place: loadEditIn returns edit_revision as a sibling of `edit`.
  $d = Unwrap ($J_EDIT | ConvertFrom-Json) 'GET /edit'
  return (-not (HasKey (EditOf $d) 'edit_revision'))
}
Case 'D3 a missing edit_revision is refused' "no 'edit_revision'" {
  [void](EditRevisionOf (Unwrap ($J_EDIT_NO_REV | ConvertFrom-Json) 'GET /edit')); return $true
}
Case 'D4 v8 model: nesting edit_revision inside edit is not accepted at the data level' "no 'edit_revision'" {
  [void](EditRevisionOf (Unwrap ($J_EDIT_V8_MODEL | ConvertFrom-Json) 'GET /edit')); return $true
}
Case 'D5 timeline items are read from data.edit.items' 'ok' {
  $d = Unwrap ($J_EDIT | ConvertFrom-Json) 'GET /edit'
  return (@(EditItems $d).Count -eq 2)
}
Case 'D6 a missing items key is refused, not read as empty' "no 'items' in data.edit" {
  [void](EditItems (Unwrap ($J_EDIT_NO_ITEMS | ConvertFrom-Json) 'GET /edit')); return $true
}
Case 'D7 voiceTakes is keyed by approval id and counted per entry' 'ok' {
  # @() around an object is ONE element in PowerShell, so a naive Arr() would
  # report 1 here however many takes there are. Pairs must report 2.
  $d = Unwrap ($J_EDIT | ConvertFrom-Json) 'GET /edit'
  $naive = @((EditOf $d).voiceTakes).Count
  return ((@(VoiceTakePairs $d).Count -eq 2) -and ($naive -eq 1))
}
Case 'D8 an empty voiceTakes object reads as zero' 'ok' {
  return (@(VoiceTakePairs (Unwrap ($J_EDIT_EMPTY_TAKES | ConvertFrom-Json) 'GET /edit')).Count -eq 0)
}
Case 'D9 a missing voiceTakes key is refused' "no 'voiceTakes' in data.edit" {
  [void](VoiceTakePairs (Unwrap ($J_EDIT_NO_TAKES | ConvertFrom-Json) 'GET /edit')); return $true
}
Case 'D10 voiceTakes arriving as an array is refused' 'is an array' {
  [void](VoiceTakePairs (Unwrap ($J_EDIT_TAKES_ARRAY | ConvertFrom-Json) 'GET /edit')); return $true
}
Case 'D11 the fixture take is found by approval id' 'ok' {
  $d = Unwrap ($J_EDIT | ConvertFrom-Json) 'GET /edit'
  $vt = VoiceTakeById $d $AP
  return (($null -ne $vt) -and [bool]$vt.playable -and ([string]$vt.state -eq 'current') -and ([string]$vt.sha256 -eq $SHA))
}
Case 'D12 an unknown approval id returns null, it does not throw' 'ok' {
  $d = Unwrap ($J_EDIT | ConvertFrom-Json) 'GET /edit'
  return ($null -eq (VoiceTakeById $d '99999999-9999-9999-9999-999999999999'))
}
Case 'D13 /edit names the source asset source_asset_id, not source_id' 'ok' {
  $vt = VoiceTakeById (Unwrap ($J_EDIT | ConvertFrom-Json) 'GET /edit') $AP
  return ((HasKey $vt 'source_asset_id') -and (-not (HasKey $vt 'source_id')) -and ([string]$vt.source_asset_id -eq $SRC))
}
Case 'D14 voiceTake lines report state and reason and leak no URL' 'ok' {
  $lines = @(VoiceTakeLines (Unwrap ($J_EDIT | ConvertFrom-Json) 'GET /edit'))
  $all = [string]::Join(' ', $lines)
  return (($lines.Count -eq 2) -and ($all -like '*state=current*') -and ($all -like '*reason=script_saved*') -and
          ($all -notmatch 'http') -and ($all -notmatch 'X-Amz'))
}
Case 'D15 a null audio_url with its reason code is readable' 'ok' {
  $vt = VoiceTakeById (Unwrap ($J_EDIT | ConvertFrom-Json) 'GET /edit') '22222222-2222-2222-2222-222222222222'
  return ([string]::IsNullOrWhiteSpace([string]$vt.audio_url) -and ([string]$vt.audio_unavailable -eq 'BUCKET_NOT_CONFIGURED'))
}

Case 'D16 a voiceTakes object with exactly ONE entry counts as 1, not 2' 'ok' {
  # The fixture episode has exactly one approved take. An earlier draft
  # returned hashtables from VoiceTakePairs; a single returned hashtable has
  # .Count = 2 (its key count), so one take would have been reported as two
  # and the identifier check in A1-envelope-v1.ps1 would have failed falsely.
  $one = '{"success":true,"data":{"edit_revision":7,"c1b":{},"rows":[],"edit":{"fps":30,"items":[],"voiceTakes":{"cee9ba74-e998-4df9-b3d8-7a017f469660":{"playable":true,"state":"current","reason":null,"source_asset_id":"2f7450bb-b051-4fd0-95c8-c130b9facf15","sha256":"ff","audio_url":null}}}}}'
  $d = Unwrap ($one | ConvertFrom-Json) 'GET /edit'
  $p = @(VoiceTakePairs $d)
  return (($p.Count -eq 1) -and ([string]$p[0].Id -eq $AP) -and ($null -ne (VoiceTakeById $d $AP)))
}

Write-Host "`n== GET /episodes/:ep/edit/findings" -ForegroundColor Cyan
Case 'F1 findings and counts are read through the envelope' 'ok' {
  $d = Unwrap ($J_FINDINGS | ConvertFrom-Json) 'GET /edit/findings'
  return ((@(FindingsOf $d).Count -eq 3) -and ([int]$d.counts.blocking -eq 1) -and ([int]$d.counts.warning -eq 2) -and (-not [bool]$d.ready))
}
Case 'F2 REGRESSION: the v8 top-level read finds no findings' 'ok' {
  $body = $J_FINDINGS | ConvertFrom-Json
  return (($null -eq $body.findings) -and (@(FindingsOf (Unwrap $body 'GET /edit/findings')).Count -eq 3))
}
Case 'F3 the expected codes are present' 'ok' {
  $codes = @(FindingCodes (Unwrap ($J_FINDINGS | ConvertFrom-Json) 'GET /edit/findings'))
  return (($codes -contains 'dialogue_unplaced') -and ($codes.Count -eq 3))
}
Case 'F4 an empty findings list reads as zero and ready=true' 'ok' {
  $d = Unwrap ($J_FINDINGS_EMPTY | ConvertFrom-Json) 'GET /edit/findings'
  return ((@(FindingsOf $d).Count -eq 0) -and (@(FindingCodes $d).Count -eq 0) -and [bool]$d.ready)
}
Case 'F5 a missing findings key is refused, not read as empty' "no 'findings'" {
  [void](FindingsOf (Unwrap ($J_FINDINGS_NONE | ConvertFrom-Json) 'GET /edit/findings')); return $true
}

Write-Host "`n== key reporting" -ForegroundColor Cyan
Case 'K1 Keys returns names, never values' 'ok' {
  $k = Keys (Unwrap ($J_EDIT | ConvertFrom-Json) 'GET /edit')
  return (($k -like '*edit_revision*') -and ($k -like '*edit*') -and ($k -notmatch 'http') -and ($k -notmatch 'X-Amz') -and ($k -notmatch '7'))
}
Case 'K2 Keys describes scalars, arrays and null without throwing' 'ok' {
  return ((Keys $null) -eq '(null)' -and (Keys 'x') -eq '(scalar:String)' -and (Keys @(1,2,3)) -eq '(array[3])')
}
Case 'K3 HasKey is false for null, scalars and arrays' 'ok' {
  return ((-not (HasKey $null 'a')) -and (-not (HasKey 'x' 'a')) -and (-not (HasKey @(1,2) 'a')) -and (-not (HasKey 3 'a')))
}
Case 'K4 HasKey separates a present-but-null key from an absent one' 'ok' {
  $o = '{"a":null}' | ConvertFrom-Json
  return ((HasKey $o 'a') -and (-not (HasKey $o 'b')) -and ($null -eq $o.a))
}

Write-Host ''
if ($script:fail -eq 0) { Write-Host "passed $($script:pass), failed 0" -ForegroundColor Green }
else { Write-Host "passed $($script:pass), failed $($script:fail)" -ForegroundColor Red }
exit $script:fail
