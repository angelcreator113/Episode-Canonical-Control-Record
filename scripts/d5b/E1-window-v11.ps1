# ============================================================================
# E1-window-v11.ps1  --  TWO-GATE Episode Editor SCENE CLIP + audible playback
# Windows PowerShell 5.1.  Authorized by Evoni, E1 Final Decision 2026-12-08.
# v10 prepared under "Two-Gate E1 Preparation Authorization" (Evoni,
# 2026-12-08) and reviewed under her v10 Review Decision of the same date.
#
# *** EXECUTION IS AUTHORIZED FOR ONE ATTENDED WINDOW. ***
# Evoni, "Authorize the attended two-gate E1 test" (2026-12-08), following her
# GO-CONDITIONAL assessment and the pre-execution baseline probe recorded in
# the draft amendment section 7: 10 PASS, 0 FAIL, 0 NOT CONFIRMED, measured
# baseline identical to the 2026-12-08 record.
#
# What this one window covers: enable VOICE_STUDIO and EPISODE_EDIT together
# with ONE dev.env write and ONE episode-api restart; ONE manual dialogue
# placement in the Editor; then restore BOTH gates and confirm by HTTP.
# What it does NOT cover: POST /versions ("Save Draft"), a second placement,
# E2, voice generation, any deploy, and any second run. Set
# $AUTHORIZED_TO_RUN back to $false when the window has closed; another window
# needs another authorization.
#
# ATTENDED means attended: stay with it, and stop on the first result that is
# not explained. Three recovery paths exist (normal restore, unconditional
# fallback, the unattended failsafe timer) -- use one rather than improvise.
#
# THE PAYLOADS ARE NOW REAL, AND WERE NOT INVENTED.
# The three revised bodies were authored on 2026-12-08 from the verified
# historical StageB-v10.ps1 -- blob c9d22529d882c0d0fdb2233055a4bb85c122ade1
# at cb0c49cb0, whose LF hash 51a5673a... and CRLF hash f622d71f... match the
# fifth-window amendment exactly. Each original payload was decompressed, its
# filed sha256 confirmed, and the revision made against that text. The
# original hashes are retained below as an immutable comparison baseline.
#
# WHY TWO GATES
#   GET /episodes/:ep/edit is behind EPISODE_EDIT (episodeEditRoutes.js:57),
#   a feature gate wholly independent of VOICE_STUDIO. Measured 2026-12-08:
#   absent from dev.env, from app.env and from the running episode-api
#   process, which is exactly consistent with the 404 EPISODE_EDIT_OFF the
#   authorized ADMIN GET received. The Editor "reads only
#   /api/v1/episodes/:id/edit" (EpisodeEditor.jsx:4), so with that gate shut
#   there is no Dialogue tile and the single manual placement is impossible.
#   A1 aside, v9 would have armed its timer, opened Voice Studio, and only
#   then hit the wall at A2 with a gate open.
#
# WHAT CHANGES FROM v9
#   One dev.env change and one episode-api restart set BOTH flags; the two
#   gates are nonetheless confirmed INDEPENDENTLY before, after enablement
#   and after restoration; the retained E1 backup and the retained E1
#   failsafe are preserved untouched and this window uses its own names; the
#   failsafe closes BOTH flags; attempted-versus-confirmed is tracked per
#   gate. The decision logic lives in the GATE-DECISIONS region and is
#   exercised offline by scripts/d5b/test-twogate-decisions.ps1.
#   Phase 1C remains NO-GO.
#
# WHY v9 EXISTS
#   The one attended E1 window stopped at A1 with "expected exactly 1 playable
#   take, got 0", before any write.  Tier 1 (SQL) and Tier 2B (offline
#   evaluate) then proved the fixture sound: the approval is in force, its
#   revision is the latest, its association is current, its context resolves
#   bound, the pins and context hash match, and voiceStudioService.evaluate()
#   returns 'current'.  The defect was in THIS SCRIPT: both routers answer a
#   success as { success, data }, and v8 read the payload off the top level.
#   Three field names also differ between the endpoints and v8 had one wrong.
#   The eight corrections authorized are marked "v9:" where they are made.
#
# WHAT THIS DOES
#   Read-only preflight (P1-P11, F1-F3, S1-S5) -> EARLY CREDENTIAL PRECHECK
#   (the ADMIN token is proved accepted and ADMIN-bearing against two existing
#   GET routes, before anything is written) -> writes ONE wrapper file on
#   the box -> side-effect-free timer probe -> arms a 60-minute restoration
#   failsafe -> enables VOICE_STUDIO using the REVIEWED Stage B payload ->
#   API reads -> PAUSES for the operator to place ONE dialogue line in the
#   Episode Editor by hand and confirm audible playback -> asserts the
#   revision moved by exactly 1 -> restores unconditionally in finally{}.
#
# WHAT IT NEVER DOES
#   No Save Draft, no POST /versions, no E2, no second write of any kind, no
#   fixture creation, no cleanup, no delete (not even soft), no deploy, no
#   worker start, no IAM or S3 policy change, no application code change.
#
# PAYLOADS ARE NOT DUPLICATED
#   The enable / restore / unconditional-restore payloads are EXTRACTED from
#   the reviewed StageB-v10.ps1 and their embedded SHA-256 constants are
#   checked against the three values audited on 2026-12-08. If any differs,
#   this script stops before touching anything.
#
# SECRETS
#   The ADMIN access token is read with -AsSecureString, held in memory only,
#   and never printed. The early precheck sends it to two existing GET routes
#   in the same in-memory header and prints only their status and error code,
#   never the token, its length aside, and never persists it anywhere. Scrub() strips signatures, credentials and bearer
#   tokens from everything this script writes to the console. Database
#   credentials are read on the box from dev.env by the reviewed psql idiom
#   and are never transmitted or printed. No AWS secret is read or shown.
# ============================================================================
[CmdletBinding()] param(
  # Path to the reviewed StageB-v10.ps1. OPTIONAL: when given, PHASE 1b
  # re-verifies the three ORIGINAL one-gate payloads against the baseline
  # hashes. The three revised payloads live in this file and need no source.
  [string]$StageBScript = '',
  [string]$ApiBase    = "https://dev.primepisodes.com/api/v1",
  [string]$SiteBase   = "https://dev.primepisodes.com",
  [string]$InstanceId = "i-016395bb5f7a51a0b",
  [string]$Region     = "us-east-1",
  [int]   $FuseMinutes = 60
)
$ErrorActionPreference = 'Stop'
$ProgressPreference    = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# --- the existing synthetic fixture (window 5 amendment, sec 1 and sec 8) ---------
$EPISODE_ID     = 'addd05f8-0b80-43a9-a242-d6bcd9522154'
$APPROVAL_ID    = 'cee9ba74-e998-4df9-b3d8-7a017f469660'
$ASSOCIATION_ID = 'ff1f1e3b-7868-4010-8fd1-719af0b4655e'
$SOURCE_ID      = '2f7450bb-b051-4fd0-95c8-c130b9facf15'
$SOURCE_SHA256  = '72ec9529b2ed67375cf341610a7bf0215b1ddcee0aceeedb7920a2122573ebf9'
$BEAT           = 1
$LINE_INDEX     = 0
$EXPECT_WORDS   = 'Testing media delivery.'

# --- v11: the section 37 scene fixture, and the one write this window makes --
# Created by FIXTURE-steps123-v1.ps1 and verified BY ID in draft sections 37,
# 39 and 40 (SET-SHOW, LINK-TO-EP 1, LINK-OTHER 0, ANG-IN-SET 1, ANG-STATUS
# complete, ANG-HAS-STILL 1). The POST sends the ANGLE, not the set:
# sceneSource looks the angle up and checks its set's link to this episode.
$SET_ID         = 'ed303567-3fa3-42f2-8151-7ab13a350661'
$ANGLE_ID       = '5c4a661f-5aea-4c72-8c7a-0d0c5f21cb0d'
$PLACEMENT_ID   = 'f56e0518-9d86-40a1-8239-e3509dbe08fb'
$CLIP_MS        = 3000
$CLIP_KIND      = 'angle_still'
$EXPECT_ANCHOR  = 'beat_start'
$EXPECT_OFFSET  = 0
# The clip's length, and therefore the timeline's. The approved take is 3000 ms
# exactly (TAKE-LEN|3000; in 0, out 3000, source 3000) and the placement
# resolves to t=0, so a 3000 ms clip on beat 1 covers it end to end. mixPlan
# trims every event to [0, duration]: a shorter clip would cut the line off,
# and a timeline of 0 removes it altogether -- which is why there is no sound
# today, and the whole reason for this window (draft section 41.7).

# --- the REVISED two-gate payloads ----------------------------------------
# The sha256 of each two-gate body the revised payloads decompress and run on
# the box. Authored 2026-12-08 from the verified historical StageB-v10.ps1
# (blob c9d22529d882c0d0fdb2233055a4bb85c122ade1 at cb0c49cb0), whose own LF
# and CRLF hashes match the fifth-window amendment exactly. Not reconstructed
# from memory: each original body was decompressed, its known hash confirmed,
# and the revision made against that text.
$HASH_ENABLE2  = '093bbd27e431c62bace77b6a680b38b83c7dc999a68393a3e34b342fc94e5054'
$HASH_RESTORE2 = '53e8760c9e402ecaf4af12011ae01a84ee90eeb25a66a69f770a69d433726ac4'
# The E1 window's unconditional rollback (144407e5...) clears VOICE_STUDIO
# ONLY, so it is NOT used here at all: a fallback that leaves EPISODE_EDIT set
# would report DISABLED-CONFIRMED while a gate stayed open. This window has
# its own unconditional rollback, which clears BOTH and asserts nothing about
# the pre-state, so it also covers a PARTIAL enablement.
$HASH_UNCOND2  = '7b0f5742888f1d1b22b691d6ff523a57892551a9de6d8658a801a7189bbc0e17'

# The ORIGINAL one-gate payload hashes, from that same reviewed source. An
# IMMUTABLE COMPARISON BASELINE: this window does not run them, does not edit
# them, and PHASE 1 asserts that all three revised hashes differ from all
# three of these -- so a revised payload can never silently be an original.
$ORIG_HASH_ENABLE  = '612bfbd40f0a57619ed5ba7f78c3030d61e036f6d3f4a484770e6201ae60c50f'
$ORIG_HASH_RESTORE = '27be405bb2958ef49ea8347f00fdc9e7039565b666a35d39111f628d5d726ce4'
$ORIG_HASH_UNCOND  = '144407e5b0710282aae72d2f2a698a96fc75f47375abc33c577c234ba3a7b365'

# --- retained from the E1 window: PRESERVED, NEVER WRITTEN -----------------
# Requirements 2 and 3. The E1 window left both of these on the box and they
# must survive this one untouched. This window writes NEITHER: its backup and
# its failsafe carry their own names, and the preflight refuses if a file at
# either of its own names already exists.
$RETAINED_BACKUP   = 'dev.env.pre-d5b-stageA'
$RETAINED_FAILSAFE = '/root/d5b-e1-failsafe.sh'
$RETAINED_UNIT     = 'd5b-e1-failsafe'

# --- this window's own names ----------------------------------------------
$BACKUP2_NAME  = 'dev.env.pre-d5b-twogate'
$FAILSAFE_PATH = '/root/d5b-e1-twogate-failsafe.sh'

# The ADMIN-protected GET used by the early credential precheck. Chosen
# because it is read-only in the strongest sense available: src/routes/admin.js
# :53 is `requireAuth, authorize(['ADMIN'])` with a SYNCHRONOUS handler that
# reads only this process's in-memory rate-limit refusals list -- no database,
# no fixture, no write, and no rate limiter of its own. It is present at the
# deployed pin 5cb756789dad23383dd8001dc4ec8132340bd0b2.
$ADMIN_PROBE_PATH = '/admin/rate-limit-refusals'
$UNIT_FAILSAFE = 'd5b-e1-twogate-failsafe'
$UNIT_PROBE_ID = 'd5b-e1-probe-id'
$UNIT_PROBE_SH = 'd5b-e1-probe-sha'

# ---------------------------------------------------------------------------
# The refusal that makes "prepared, not runnable" a property of the code.
# Execution is a SEPARATE authorization from preparation. Nothing else in this
# file depends on this constant's value; flipping it is one deliberate edit,
# visible in a diff.
#
# DISARMED 2026-12-08 after the resumed second window closed. Per Evoni's
# "Resume Second Attended E1 Window": disarm in a separate tracked commit
# after closure. That authorization is now SPENT -- it covered one attended
# run and explicitly was "not authorization for a third window".
#
# The window closed cleanly. BOTH gates opened and the corrected enablement
# evidence worked exactly as designed (TWOGATE-RESULT=BOTH-OPEN-AWAITING-
# TOKEN-TESTS, SCRIPT-RC=0). It then stopped because the pasted ADMIN access
# token was REJECTED: both routes answered 401 AUTH_INVALID_TOKEN, which per
# src/middleware/auth.js:635-648 means the Bearer header was well formed and
# the verifier rejected the token as invalid or expired. Nothing about the
# gates, the box or the procedure misbehaved. Restoration ran in full and
# every assertion passed, including restart accounting at +2 against an
# accounted 2..2, and the failsafe was cleared automatically.
#
# A retry needs a FRESH ADMIN token and nothing else in this file. Note that
# this window left dev.env.pre-d5b-twogate and /root/d5b-e1-twogate-failsafe.sh
# behind again, so the artefact collision WILL recur on any next attempt.
#
# The authorization the resumed window ran under, for the record:
#
# Evoni, "Resume Second Attended E1 Window" (2026-12-08): she accepts the
# relocation evidence recorded at d5e225067 and authorizes RESUMING the
# previously approved second window. Not a third window, and not expanded
# functionality.
#
# The collision that stopped the first attempt is resolved. The first window's
# residue is preserved under dev.env.pre-d5b-twogate.w1 and
# /root/d5b-e1-twogate-failsafe.sh.w1; both of this window's own names are
# free; both gates are disabled; dev.env is at the baseline (19 lines,
# ubuntu:ubuntu|600, f4840e3b...); app.env is unchanged; no timer is live or
# pending; both retained Stage A artefacts are untouched; episode-api restarts
# stayed at 31 across the relocation. Draft amendment section 11 holds the
# measurements and the three SSM command ids.
#
# The authorization below is the SAME one, resumed, not a new one. It returns
# to $false in a separate tracked commit after closure.
#
# AUTHORIZED (SPENT -- the resumed window ran and closed; see section 12).
# Evoni, "Prime Studios -- SECOND ATTENDED E1 WINDOW AUTHORIZATION"
# (2026-12-08), against the reviewed revision 96ed98954. ONE additional
# attended development-only window, limited to testing the existing Episode
# Editor's ability to place and play the previously approved synthetic voice
# take: enable VOICE_STUDIO and EPISODE_EDIT together, 60-minute failsafe and
# 10-minute early-stop margin preserved, voice generation disabled,
# episode-worker untouched, approved take cee9ba74-e998-4df9-b3d8-7a017f469660
# only, episode addd05f8-0b80-43a9-a242-d6bcd9522154 beat 1 line index 0,
# exactly ONE manual POST /dialogue on the DIALOGUE lane, audible playback of
# "Testing media delivery." confirmed by the operator independently, then both
# gates restored and verified. EXPLICITLY PROHIBITED: Save Draft / POST
# /versions, a second placement, soft-delete or fixture replacement, E2, voice
# generation, application-code changes, deployment, and any further window
# without separate authorization. Return this constant to $false in a separate
# tracked commit after closure.
#
# The /proc regression that cost the first window is fixed at 9a21e0511:
# enablement evidence is the HTTP transition through the feature-gate
# middleware, and no /proc value is an acceptance condition anywhere.
#
# The authorization the FIRST window ran under, for the record:
# AUTHORIZED (SPENT). Evoni, "Authorize the attended two-gate E1 test" (2026-12-08),
# following her GO-CONDITIONAL assessment of the same date and the
# pre-execution baseline probe recorded in the draft amendment section 7
# (10 PASS, 0 FAIL, 0 NOT CONFIRMED; SSM 764b294d-4001-4b94-bfab-7f759962e06e).
# This authorization covers ONE attended window: enable both gates, one
# dev.env write, one episode-api restart, ONE manual dialogue placement, then
# restore both gates. It does NOT cover POST /versions, a second placement, E2,
# voice generation, a deploy, or any second run. Re-authorization is required
# for another window: set this back to $false once the window has closed.
#
# ===========================================================================
# The authorization this file is armed under RIGHT NOW:
#
# AUTHORIZED. Evoni, "Prime Studios -- E1 Attended Test Authorization"
# (2026-12-08), against the reviewed revision 0bb01986e, which she accepts:
# the measured .w2 relocation (draft amendment section 13.8, SSM
# 61566495-9c0d-4183-a9aa-4c6f9879d0f5 / e2e88237-36b5-40e2-bb96-5e29821d6147
# / 9d7e728f-96b4-4717-b34e-781f113823e6) and the corrected early ADMIN
# credential precheck (section 13.1 to 13.5).
#
# ONE further attended development-only E1 attempt, to test PLACEMENT and
# AUDIBLE PLAYBACK of the existing approved synthetic take. Scope:
#   * one attended development window; VOICE_STUDIO and EPISODE_EDIT enabled
#     temporarily; the existing 60-minute failsafe and 10-minute margin;
#   * the MANDATORY early precheck first -- before any timer arming, gate
#     enablement, environment write or restart -- requiring that the token is
#     accepted by the existing verifier AND that the existing ADMIN-protected
#     GET confirms ADMIN. Any refused, unavailable, contradictory or
#     unconfirmed result stops the attempt WITHOUT side effects;
#   * approved take cee9ba74-e998-4df9-b3d8-7a017f469660 only, episode
#     addd05f8-0b80-43a9-a242-d6bcd9522154, beat 1, line index 0;
#   * exactly ONE manual POST /dialogue, DIALOGUE lane only;
#   * audible playback of "Testing media delivery." confirmed by the operator;
#   * then both gates restored, with independent HTTP confirmation, dev.env
#     integrity, unchanged app.env, workers preserved, explained API restart
#     accounting and failsafe timer clearance.
# EXPLICITLY PROHIBITED: Save Draft / POST /versions, a second placement,
# fixture replacement, E2, voice generation, application-code changes,
# deployment, and any further E1 attempt -- "No further E1 attempt is
# authorized by this instruction."
# Report ACTUAL Editor behaviour and playback outcome; success is NOT to be
# inferred from gate opening or authentication alone.
# Return this constant to $false in a separate tracked commit immediately
# after closure. Phase 1C remains NO-GO.
# ===========================================================================
# SPENT, the third window: Evoni, "E1 Attended Test Authorization",
# 2026-12-08. It ran and closed the same day -- the early precheck confirmed
# the credential before anything was written, both gates opened, A1-A3 passed,
# the operator answered 'n' at the placement step, so nothing was placed and
# playback was NOT tested, and restoration ran in full (restarts +2 against an
# accounted 2..2, failsafe cleared itself). Draft section 14 holds its
# measurements and its ten SSM command ids. That authorization is spent.
# ---------------------------------------------------------------------------
# ARMED for the FOURTH window. AUTHORIZED: Evoni, "Fourth Attended E1 Window
# Authorization", 2026-12-08. ONE additional attended, development-only window
# using this corrected script, to validate the existing Episode Editor's
# dialogue placement and audible playback. Before execution: this guard change
# and its note committed alone; the Windows SHA-256 verified on the laptop;
# PARSE: OK, 93/93 decision tests, 80/80 payload tests; a fresh ADMIN token;
# and the existing early ADMIN precheck completed BEFORE any environment
# change -- stop if any prerequisite fails. During: every existing safety
# control preserved (60-minute failsafe, 10-minute margin, worker
# restrictions, independent restoration checks); after both gates are
# confirmed enabled, the Editor in a NEW browser tab, Assets > All, the tile
# "Beat 1 . line 1" / "Approved take", or else Audio > "Dialogue: approved
# takes"; the DIALOGUE lane and the placement control confirmed visible; the
# take placed EXACTLY ONCE; "Testing media delivery." confirmed audible. The
# three symptom gates stand: if anything is missing, record the specific
# observation and stop without placing anything. No Save Draft. Then both
# gates restored with independent HTTP confirmation, dev.env integrity,
# unchanged app.env, workers preserved, explained API restart accounting and
# failsafe timer clearance. PROHIBITED: a second placement, fixture changes,
# E2, voice generation, Save Draft / POST /versions, application-code changes,
# deployment, merge, and any additional window. All historical artefacts
# preserved. Return this constant to $false in a separate tracked commit
# immediately after closure. Phase 1C remains NO-GO until successful
# placement, audible playback and restoration are independently verified.
# SPENT, the fourth window: it ran and closed on 2026-12-08. The early
# precheck CONFIRMED the credential before anything was written (both probe
# GETs 200), the wrapper was written and proven by a timer firing with no
# client attached, the failsafe armed at 19:33:38 UTC for 20:33:38 UTC, both
# gates opened on one dev.env change and one episode-api restart (35 -> 36),
# A1 found one playable take signed for 900s with zero held, A2 recorded
# edit_revision 0 with zero placements and the take playable=True
# state=current, and A3 found dialogue_unplaced for beat 1 line 0. The
# operator then answered 'n' at the FIRST symptom gate: the Editor did not
# load, symptom "sign-in page, redirected away from /editor". NOTHING was
# placed and playback was NOT tested. Draft section 19 holds the
# measurements. That authorization is spent; no further window is authorized
# by it.
#
# AUTHORIZED, armed: Evoni, "Fifth Attended E1 Window Authorization",
# 2026-12-08. ONE additional attended development-only window with the
# existing corrected script. The operator has confirmed they can sign into
# dev.primepisodes.com as ADMIN and stay signed in across two normal tabs, and
# the .w4 relocation is run and verified (draft section 22), so both artefact
# names are free. Prerequisites: this note, the executable SHA-256, PARSE: OK,
# 94/94 decisions, 80/80 payloads, a fresh ADMIN token, the early ADMIN
# precheck and every existing safety control; stop if any fails. After both
# gates open: a NEW tab in that SAME profile, straight to the Editor, Assets
# -> All, "Beat 1 line 1" / "Approved take", the DIALOGUE lane and placement
# control visible, placed EXACTLY ONCE, then the timeline played and "Testing
# media delivery." confirmed audible. The symptom gates record any failure
# precisely; no improvising and no repeated placement. Then both gates
# restored, with their disabled codes confirmed INCLUDING as ADMIN, dev.env at
# the baseline, app.env unchanged, workers preserved, restarts explained and no
# failsafe left armed. PROHIBITED: Save Draft / POST /versions, a second
# placement, fixture replacement or deletion, E2, voice generation,
# application-code changes, deployment, merge, and any further window without
# separate authorization. All historical artefacts preserved; the amendment
# stays in drafts. Return this constant to $false in a separate tracked commit
# after closure. Phase 1C remains NO-GO pending measured placement, playback
# and restoration.
# SPENT, the fifth window: it ran on 2026-12-08 and closed WITHOUT placing
# anything. Everything up to the operator step passed -- the precheck
# CONFIRMED ADMIN before any write, the wrapper was written and proven by a
# timer firing with no client attached, the failsafe armed 20:48:09 UTC for
# 21:48:09, both gates opened on one dev.env change and one episode-api
# restart (37 -> 38), A1 found the approved take playable and signed for 900s
# with zero held, A2 recorded edit_revision 0 with zero placements and the
# take playable=True state=current, and A3 found dialogue_unplaced for beat 1
# line 0. The BROWSER ALSO REACHED THE EDITOR this time: the prerequisites
# block did its job and the fourth window's sign-in defect did not recur.
# The window then died at the FIRST symptom gate on an OPERATOR TYPO -- 'yy'
# was typed instead of 'y', and the gate compared -ne 'y', so a double
# keystroke was read as "the Editor did not load". It had loaded. Nothing was
# placed and playback was not tested. Draft section 23 holds the measurements
# and the gate defect. That authorization is spent; no further window is
# authorized by it.
#
# Evoni, "Sixth Attended E1 Window Authorization", 2026-12-08. ONE additional
# attended development-only window, to validate the existing Editor's dialogue
# placement and audible playback. The fifth-window findings and the .w5
# relocation evidence are accepted at f1a2524e8, so both artefact names are
# free, the fifth window's restoration is confirmed and its restart accounting
# closed at 39. Prerequisites: the executable hash, PARSE: OK, 97/97 decisions
# (96 authorized, plus OP1b for the screenshot and absent-control checklist
# this same authorization requires), 80/80 payloads, the operator signed in as
# ADMIN in their normal profile, and a fresh ADMIN token for the early
# precheck; stop if any fails. Payloads, hashes, fixtures, safety gates and
# recovery paths are untouched. After both gates open: a NEW tab in that same
# profile, the Editor, the approved take, the DIALOGUE lane, the placement
# control, and a SCREENSHOT of all three carrying no token, password, signed
# URL or unrelated private data, BEFORE anything is placed. If the control is
# absent: place nothing, work around nothing, record the six observations,
# answer n, let the restoration run, and implement no frontend fix during the
# window. If every control is present: place ONCE on the DIALOGUE lane, verify
# the placement, play the timeline and confirm "Testing media delivery." is
# audible. No Save Draft. Then restore, verifying the baseline, the workers,
# the restart accounting and failsafe clearance, and disarm in its own commit.
# All historical artefacts preserved; the measured result goes in the draft.
# No additional attempt is authorized. Phase 1C remains NO-GO pending
# successful placement, audible playback and restoration.
# SPENT: the sixth window ran 2026-12-08, reached A3, and stopped at the
# placement-control gate. Nothing was placed; both gates were restored and
# verified. The gate asked the operator to confirm a + button that the
# deployed CSS draws at opacity 0 until hover, and a Dialogue lane that is
# fifth of eleven below the fold, so it could not distinguish a working
# editor from a broken one. See the draft amendment, section 26. Disarmed;
# a further window needs a new authorization from Evoni and a gate that
# asks for the control's accessible name, not its appearance.
#
# v11 (Evoni, "Seventh E1 Playback Window Authorization", 2026-12-09): ONE
# attended, development-only seventh window, to insert exactly one 3000 ms
# scene clip on beat 1 and hear "Testing media delivery." through the existing
# Episode Editor. Her step 2 asks for the arming to carry A DATED
# AUTHORIZATION NOTE, so the guard is three constants rather than one, on the
# pattern RELOCATE-w6-v1.ps1 now uses: the flag must be exactly $true, the
# date must be a real YYYY-MM-DD that is today or yesterday on this machine,
# and the note must name the authorization. An arming therefore expires on its
# own, so a file armed in one sitting cannot be run days later by someone who
# has forgotten it is armed.
#
# WHAT THIS WINDOW DOES, and why it is different from the six before it. The
# six earlier windows all tried to CREATE the dialogue placement, and the
# sixth one succeeded. The placement exists; it has existed since
# 2026-12-08 23:06:53. It is still silent, and the reason is now measured
# rather than guessed: mixPlan trims every event to [0, timeline.duration]
# (src/utils/editTimeline.js:351-363), the edit has no scene clip, so
# timeline.duration is 0, so the dialogue event is trimmed to nothing and
# mix.dialogue comes back EMPTY. The play control is a no-op at duration 0 as
# well (usePreviewPlayback.js:150). ONE 3000 ms scene clip on beat 1 gives the
# timeline a length, and the sound exists.
#
# So this window's ONE write is a scene clip, not a placement, and the
# placement's job is to survive untouched. In order:
#
#   S4   the SQL preflight: the placement is there, is the approved one, sits
#        at beat_start / beat 1 / offset 0, and the episode carries NO live
#        scene clip (v10 asserted the opposite of both).
#   A1   the approved take is playable and signed.
#   A2   the same assertions through /edit, plus zero live scene clips.
#   A3   the two findings this window must clear are PRESENT:
#        dialogue_beyond_edit for the placement (edit_ms 0) and scene_missing
#        for beat 1.
#   A4   edit_revision read again immediately before the write, then EXACTLY
#        ONE POST /episodes/:ep/edit/scene-clips, with edit_revision in the
#        JSON BODY (there is no If-Match header in this codebase) and no
#        source range (an angle_still is refused with one). The write budget
#        is spent before the request is sent, so an ambiguous answer cannot
#        be retried: the script reads /edit and reports instead.
#   A6   the clip read back from the server, and the placement re-asserted
#        field by field against the same literals A2 used.
#   A5   the two findings GONE, and no scene_source_missing.
#   A8   GET /edit/mix: duration_ms 3000 and exactly one dialogue event
#        spanning 0 to 3000 ms. This is the server saying there is sound.
#   A7   the approval still current.
#   OP   a NEW tab in the same ADMIN profile, play, and say whether the words
#        were audible -- with the transport question asked FIRST, so "no
#        playhead" and "no sound" are never conflated. A blank frame is a
#        PASS (draft section 38.2: the still's unsigned URL returns 403).
#
# PROHIBITED by this authorization: a second scene clip, any additional
# dialogue placement or media upload, AI or voice generation, Save Draft /
# POST /versions, E2, deployment or application-code changes, database repair,
# fixture cleanup or deletion of anything, S3 policy changes, and any further
# window. Both gates are restored whatever the playback outcome, and this
# constant returns to $false in a separate tracked commit immediately after
# closure. Phase 1C remains NO-GO until audible playback and restoration are
# both verified.
# SPENT. The seventh window ran on 2026-12-09 and PASSED: one scene clip
# 8fd5401b-a118-4a5c-a4c1-05bb8e7e1012 on beat 1, edit_revision 1 -> 2, the
# approved placement unchanged, "Testing media delivery." audible in the
# Episode Editor on the first play, and both gates restored and verified.
# Draft amendment section 48.11 holds the measurements. That authorization is
# spent; no further window is authorized by it, and re-running this file would
# attempt a SECOND scene clip, which nothing authorizes.
$AUTHORIZED_TO_RUN = $false
$AUTH_DATE         = ''
$AUTH_NOTE         = ''

# The arming fault, if any: computed here so the one stop condition below
# covers it, and so a malformed arming is never read as permission.
$script:ArmingFault = $null
if ($AUTHORIZED_TO_RUN -isnot [bool] -or $AUTHORIZED_TO_RUN -ne $true) {
  $script:ArmingFault = '$AUTHORIZED_TO_RUN is not exactly $true'
}
else {
  $script:AuthD = ([string]$AUTH_DATE).Trim()
  $script:AuthParsed = [datetime]::MinValue
  if ($script:AuthD -cnotmatch '^\d{4}-\d{2}-\d{2}$') {
    $script:ArmingFault = "`$AUTH_DATE is '$($script:AuthD)', which is not a 'YYYY-MM-DD' date"
  }
  elseif (-not [datetime]::TryParseExact($script:AuthD, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture,
                                         [Globalization.DateTimeStyles]::None, [ref]$script:AuthParsed)) {
    $script:ArmingFault = "`$AUTH_DATE '$($script:AuthD)' is not a real calendar date"
  }
  else {
    $script:AuthAge = ((Get-Date).Date - $script:AuthParsed.Date).Days
    if ($script:AuthAge -lt 0) { $script:ArmingFault = "`$AUTH_DATE '$($script:AuthD)' is in the future" }
    elseif ($script:AuthAge -gt 1) { $script:ArmingFault = "the authorization dated '$($script:AuthD)' is $($script:AuthAge) days old and has expired; re-authorize for the day of execution" }
    elseif ([string]::IsNullOrWhiteSpace([string]$AUTH_NOTE)) { $script:ArmingFault = '$AUTH_NOTE is empty, so no authorization is named' }
  }
}

# Belt and braces: a leftover PENDING hash is also a hard stop, so a partially
# updated copy of this file cannot run either.
$script:PendingHashes = @(@('HASH_ENABLE2', $HASH_ENABLE2), @('HASH_RESTORE2', $HASH_RESTORE2), @('HASH_UNCOND2', $HASH_UNCOND2)) |
  Where-Object { [string]$_[1] -eq 'PENDING' }

if ($null -ne $script:ArmingFault -or (@($script:PendingHashes).Count -gt 0)) {
  Write-Host ''
  Write-Host 'E1-window-v11.ps1 is PREPARED BUT NOT RUNNABLE.' -ForegroundColor Yellow
  if (@($script:PendingHashes).Count -gt 0) {
    Write-Host 'A revised payload hash is still the literal string PENDING:' -ForegroundColor Red
    foreach ($h in @($script:PendingHashes)) { Write-Host "   $($h[0])" -ForegroundColor Red }
  } else {
    Write-Host 'The three revised two-gate payloads are authored and their hashes are' -ForegroundColor Yellow
    Write-Host 'in place, verified against the reviewed StageB-v10.ps1:' -ForegroundColor Yellow
    Write-Host "   HASH_ENABLE2  = $HASH_ENABLE2"
    Write-Host "   HASH_RESTORE2 = $HASH_RESTORE2"
    Write-Host "   HASH_UNCOND2  = $HASH_UNCOND2"
    Write-Host ''
    Write-Host 'What is missing is AUTHORIZATION TO EXECUTE, which is separate from the' -ForegroundColor Yellow
    Write-Host 'preparation approval this file was written under. No SSM call, box write,' -ForegroundColor Yellow
    Write-Host 'gate change or timer arming is permitted. The arming fault is:' -ForegroundColor Yellow
    Write-Host "   $($script:ArmingFault)" -ForegroundColor Red
  }
  Write-Host ''
  Write-Host 'Offline verification, which needs no box and changes nothing:' -ForegroundColor Yellow
  Write-Host '   powershell -ExecutionPolicy Bypass -File scripts\d5b\test-twogate-decisions.ps1'
  Write-Host '   powershell -ExecutionPolicy Bypass -File scripts\d5b\test-twogate-payloads.ps1'
  Write-Host '   python -I scripts\d5b\test-sceneclip-window.py'
  Write-Host ''
  Write-Host 'Nothing was read, written, enabled or armed. Phase 1C remains NO-GO.' -ForegroundColor Yellow
  exit 2
}

$script:LastOk      = 'nothing yet'
# ATTEMPTED vs CONFIRMED. SSM can accept a command, run it on the box, and
# still fail to return its result: the polling loop can time out, a
# get-command-invocation call can throw, the laptop can lose the network.
# A missing or failed response is NOT evidence that the command had no
# effect. So each side effect has two flags: *Attempted, set BEFORE the call
# that may cause it, and the confirmed flag, set only on a verified success.
# Restoration and cleanup are driven by *Attempted; the report shows both.
# Per gate, because one dev.env change can still land half-applied and one
# SSM response can be lost while the other gate's probe succeeds. FlagOn is
# kept as "BOTH gates confirmed open" so every existing v9 assertion that
# reads it keeps its meaning; the two per-gate flags are what the report and
# the restoration logic use (requirement 6).
$script:FlagOn        = $false   # BOTH gates were CONFIRMED open
$script:FlagVsOn      = $false   # VOICE_STUDIO  CONFIRMED open
$script:FlagEeOn      = $false   # EPISODE_EDIT  CONFIRMED open
$script:FlagAttempted = $false   # the enable command may have taken effect
# Requirement 5: episode-api restart accounting. Each payload that writes
# dev.env restarts episode-api, and the enable payload restarts it a SECOND
# time when it self-restores. A fixed tolerance either misses an unexplained
# restart or flags the known recovery chain, so the window counts what it
# actually did: Max rises for every call that COULD have restarted (a lost
# response is not proof of no effect) and Min only for one whose own output
# proves it got past the restart. A delta outside [Min..Max] is unexplained.
$script:ApiRestartsMin = 0
$script:ApiRestartsMax = 0
$script:RestartWhy     = New-Object System.Collections.ArrayList
$script:WroteFile     = $false
$script:TimerArmed    = $false   # the timer was CONFIRMED armed
$script:TimerAttempted = $false  # the arm command may have taken effect
$script:RevBefore   = $null
$script:RevAfter    = $null
$script:ItemId      = $null
$script:ClipId      = $null
$script:ClipPosted  = $false
$script:AudibleConfirmed = $false
$script:Observed    = New-Object System.Collections.ArrayList
$script:AT          = $null

function Head($m) { Write-Host "`n== $m" -ForegroundColor Cyan }
function Note($m) { Write-Host $m }
function Step($n) { $script:LastOk = $n; Write-Host "  ok: $n" -ForegroundColor DarkGray }
function Rec($m)  { [void]$script:Observed.Add($m); Write-Host "  REC: $m" -ForegroundColor DarkCyan }
function Scrub($s) {
  $t = [string]$s
  $t = [regex]::Replace($t, '(X-Amz-Signature=)[0-9a-fA-F]+', '${1}REDACTED')
  $t = [regex]::Replace($t, '(X-Amz-Credential=)[^&\s"]+',   '${1}REDACTED')
  $t = [regex]::Replace($t, '(Bearer\s+)[A-Za-z0-9\._\-]{20,}', '${1}REDACTED')
  $t = [regex]::Replace($t, '(?i)(PGPASSWORD=)\S+',          '${1}REDACTED')
  return $t
}
function Die($m) { throw "STOP after '$($script:LastOk)': $(Scrub $m)" }

# AskYN -- read a yes/no answer from the operator.
#
# The fifth window (2026-12-08) died at its first symptom gate because the
# operator typed 'yy'. Every gate compared -ne 'y', so a double keystroke was
# indistinguishable from "the Editor did not load" -- and it was NOT: the
# Editor had loaded, the tile was on screen. An attended window was spent on a
# keystroke, and worse, the amendment would have recorded a browser symptom
# that never happened.
#
# The defect is that ONE comparison carried TWO different meanings: "the
# operator reports a failure" and "the operator's answer was not understood".
# Those must never be the same branch. Here:
#   * 'y', 'Y', 'yes', 'YES', with any surrounding whitespace -> 'y'
#   * 'n', 'N', 'no',  'NO',  with any surrounding whitespace -> 'n'
#   * ANYTHING ELSE, including empty, re-asks. It is not an answer.
# After $MaxTries unrecognised answers it throws a DISTINCT error naming the
# attempts, so the transcript can never be read as a reported failure. It
# fails closed -- it cannot return 'y' without the operator typing yes -- and
# it is the only way these gates are read.
function AskYN($prompt, $MaxTries) {
  if ($null -eq $MaxTries -or [int]$MaxTries -lt 1) { $MaxTries = 3 }
  for ($i = 1; $i -le [int]$MaxTries; $i++) {
    $raw = Read-Host $prompt
    $a = ([string]$raw).Trim().ToLowerInvariant()
    if ($a -ceq 'y' -or $a -ceq 'yes') { return 'y' }
    if ($a -ceq 'n' -or $a -ceq 'no')  { return 'n' }
    Write-Host "   '$raw' is not an answer. Type y or n (yes or no). Attempt $i of $MaxTries." -ForegroundColor Yellow
  }
  Die "the operator gave no recognisable y/n answer in $MaxTries attempts; this is NOT a reported failure and NOTHING was placed"
}
function NeedUuid($v, $what) {
  if ($v -isnot [string] -or $v -notmatch '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') { Die "$what is not a uuid" }
  return $v
}
function NeedInt($v, $what) {
  if ($null -eq $v) { Die "$what is missing" }
  $i = 0; if (-not [int]::TryParse([string]$v, [ref]$i)) { Die "$what is not an integer" }
  return $i
}
# @($null) is an array of ONE null in PowerShell, and $null | ForEach-Object
# runs the body once. Either would report "1" for an absent list and make an
# empty result look populated. Arr() is the only way these lists are read.
function Arr($v) { if ($null -eq $v) { return @() } return @($v) }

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
# data.edit.sceneClips: loadEditIn returns `sceneClips: live.scene_clips`
# (episodeEditService.js:441), and `scene_clips` is selected with
# `deleted_at IS NULL` (:254-255), so every row here is LIVE. Read on its own
# terms, as `items` is: absent is a fault, null is empty.
function EditSceneClips($data) {
  $e = EditOf $data
  if (-not (HasKey $e 'sceneClips')) { Die "GET /edit: no 'sceneClips' in data.edit (keys: $(Keys $e))" }
  if ($null -eq $e.sceneClips) { return @() }
  return @($e.sceneClips)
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

# region GATE-DECISIONS
# Extracted verbatim by scripts/d5b/test-twogate-decisions.ps1. Pure decision
# functions: measured values in, a verdict out. No I/O, no SSM, no API, no
# clock, no globals. That is what makes partial enablement, failed
# restoration, timer expiry, wrong flag baselines and retained-backup
# protection testable offline, with no box and no window (requirement 10).
#
# Every verdict carries:
#   Ok     $true ONLY when the condition was positively verified
#   State  'confirmed' | 'refused' | 'unconfirmed'
#   Why    one line, safe to print: no secrets, no payload text, no URL
#
# 'unconfirmed' is NEVER folded into 'refused'. An uncertain or missing
# measurement must never read as evidence that a gate was not enabled
# (requirement 6). A missing value therefore yields 'unconfirmed', and the
# caller treats that as "may be enabled": restore, and leave the failsafe
# armed. Only a measurement that was actually taken can refuse.

function Verdict($ok, $state, $why) {
  return [pscustomobject]@{ Ok = [bool]$ok; State = [string]$state; Why = [string]$why }
}
# A count that was never measured is $null or ''. Zero is a measurement.
function Measured($v) { return ($null -ne $v -and [string]$v -ne '') }

# --- flag baselines -------------------------------------------------------
# Both gate flags must be absent from dev.env AND app.env before a window.
# A flag already present means the baseline is not the one this window
# assumes, so "restoring" it afterwards would restore a state that was never
# true. Refuse instead.
function BaselineVerdict($devVs, $devEe, $appVs, $appEe) {
  foreach ($p in @(@('dev.env VOICE_STUDIO', $devVs), @('dev.env EPISODE_EDIT', $devEe),
                   @('app.env VOICE_STUDIO', $appVs), @('app.env EPISODE_EDIT', $appEe))) {
    if (-not (Measured $p[1])) { return Verdict $false 'unconfirmed' "$($p[0]) was not measured" }
    if ([int]$p[1] -ne 0)      { return Verdict $false 'refused' "$($p[0]) is already set ($($p[1]) line(s)): the baseline is not clean" }
  }
  return Verdict $true 'confirmed' 'both gate flags absent from dev.env and app.env'
}

# --- retained-backup protection -------------------------------------------
# The E1 window's backup must still exist and must NOT be the file this
# window writes (requirement 2). The two-gate backup name must not exist yet:
# a pre-existing copy is an unexplained file, so refuse rather than overwrite.
function BackupVerdict($retainedPresent, $newPresent, $retainedName, $newName) {
  if (-not (Measured $retainedPresent)) { return Verdict $false 'unconfirmed' "the presence of $retainedName was not measured" }
  if (-not (Measured $newPresent))      { return Verdict $false 'unconfirmed' "the presence of $newName was not measured" }
  if ([string]$retainedName -eq [string]$newName) { return Verdict $false 'refused' 'the two-gate backup name equals the retained E1 backup name' }
  if ([string]$retainedPresent -ne 'yes') { return Verdict $false 'refused' "$retainedName is missing: the retained E1 backup must be preserved" }
  if ([string]$newPresent -ne 'no')       { return Verdict $false 'refused' "$newName already exists: refusing to overwrite an unexplained file" }
  return Verdict $true 'confirmed' "$retainedName preserved, $newName free"
}

# --- the retained failsafe ------------------------------------------------
# /root/d5b-e1-failsafe.sh is retained from the E1 window and closes only
# VOICE_STUDIO. This window must not touch it and must use its own unit and
# its own file (requirement 3).
function FailsafeNameVerdict($retainedName, $newName, $retainedUnit, $newUnit) {
  if ([string]$retainedName -eq [string]$newName) { return Verdict $false 'refused' 'the two-gate failsafe path equals the retained E1 failsafe path' }
  if ([string]$retainedUnit -eq [string]$newUnit) { return Verdict $false 'refused' 'the two-gate failsafe unit equals the retained E1 failsafe unit' }
  return Verdict $true 'confirmed' "retained failsafe untouched; this window uses $newUnit"
}

# --- the two routes, independently ----------------------------------------
# Verified before enablement, after enablement and after restoration
# (requirement 7). A status of 0, '' or $null means the route did not answer:
# its gate state is unknown, which is 'unconfirmed', never 'closed'.
function RouteVerdict($phase, $vsStatus, $vsCode, $eeStatus, $eeCode) {
  $want = @{ 'before' = 404; 'after-enable' = 200; 'after-restore' = 404 }
  if (-not $want.ContainsKey([string]$phase)) { return Verdict $false 'refused' "unknown phase '$phase'" }
  $w = [int]$want[[string]$phase]
  foreach ($r in @(@('voice-studio/:ep/playable', $vsStatus, $vsCode, 'VOICE_STUDIO_OFF'),
                   @('episodes/:ep/edit',         $eeStatus, $eeCode, 'EPISODE_EDIT_OFF'))) {
    $n = $r[0]
    if (-not (Measured $r[1]) -or [int]$r[1] -eq 0) { return Verdict $false 'unconfirmed' "$n did not answer at '$phase': its gate state is unknown" }
    if ([int]$r[1] -ne $w) { return Verdict $false 'refused' "$n returned $($r[1]) at '$phase', expected $w" }
    if ($w -eq 404 -and [string]$r[2] -ne [string]$r[3]) { return Verdict $false 'refused' "$n returned 404 at '$phase' but code '$($r[2])', expected $($r[3])" }
  }
  return Verdict $true 'confirmed' "both routes as expected at '$phase'"
}

# --- enablement, including the partial case -------------------------------
# One payload sets both flags in one dev.env change and one restart
# (requirement 4), but the two gates are still confirmed INDEPENDENTLY: a
# half-applied write, a restart that picked up one line, or a lost SSM
# response can leave one gate open and the other closed. Anything but
# both-confirmed is an incident, and because the command WAS sent, every
# outcome below still requires restoration.
function EnableVerdict($attempted, $vsStatus, $eeStatus) {
  if ([string]$attempted -ne 'yes') { return Verdict $false 'refused' 'the enable command was not sent' }
  $vsOn = ((Measured $vsStatus) -and [int]$vsStatus -eq 200)
  $eeOn = ((Measured $eeStatus) -and [int]$eeStatus -eq 200)
  if ($vsOn -and $eeOn)      { return Verdict $true  'confirmed'   'both gates confirmed open' }
  if ($vsOn -and -not $eeOn) { return Verdict $false 'refused'     'PARTIAL ENABLEMENT: Voice Studio is open, the Episode Editor is not; restore both' }
  if ($eeOn -and -not $vsOn) { return Verdict $false 'refused'     'PARTIAL ENABLEMENT: the Episode Editor is open, Voice Studio is not; restore both' }
  return Verdict $false 'unconfirmed' 'neither gate confirmed open, but the enable command WAS sent: treat BOTH as possibly enabled and restore'
}

# --- restoration ----------------------------------------------------------
# Both gates closed on their own route and code, both flags gone from
# dev.env, and dev.env byte-identical to the recorded baseline in content,
# owner, mode and line count (requirements 5 and 7).
function RestoreVerdict($attempted, $vsStatus, $vsCode, $eeStatus, $eeCode,
                        $devVs, $devEe, $fpNow, $fpBase, $statNow, $statBase, $linesNow, $linesBase) {
  if ([string]$attempted -ne 'yes') { return Verdict $false 'refused' 'restoration was not attempted' }
  $routes = RouteVerdict 'after-restore' $vsStatus $vsCode $eeStatus $eeCode
  if (-not $routes.Ok) { return Verdict $false $routes.State "routes: $($routes.Why)" }
  foreach ($p in @(@('dev.env VOICE_STUDIO', $devVs), @('dev.env EPISODE_EDIT', $devEe))) {
    if (-not (Measured $p[1])) { return Verdict $false 'unconfirmed' "$($p[0]) was not measured after restoration" }
    if ([int]$p[1] -ne 0)      { return Verdict $false 'refused' "$($p[0]) is still set after restoration" }
  }
  foreach ($p in @(@('fingerprint', $fpNow, $fpBase), @('owner/mode', $statNow, $statBase), @('line count', $linesNow, $linesBase))) {
    if (-not (Measured $p[1])) { return Verdict $false 'unconfirmed' "dev.env $($p[0]) was not measured after restoration" }
    if ([string]$p[1] -ne [string]$p[2]) { return Verdict $false 'refused' "dev.env $($p[0]) changed: $($p[2]) -> $($p[1])" }
  }
  return Verdict $true 'confirmed' 'both gates closed and dev.env byte-identical to the baseline'
}

# --- timer expiry ---------------------------------------------------------
# A failsafe that fires ends the window early. That is not itself a
# restoration failure, but it IS a stop: the window does not continue. What is
# unacceptable is a failsafe that fired and left either flag set, which is
# what the retained single-gate failsafe would do here (requirement 5).
function FailsafeFiredVerdict($fired, $devVs, $devEe) {
  if (-not (Measured $fired))  { return Verdict $false 'unconfirmed' 'whether the failsafe fired was not measured' }
  if ([string]$fired -ne 'yes') { return Verdict $true 'confirmed' 'the failsafe did not fire' }
  foreach ($p in @(@('VOICE_STUDIO', $devVs), @('EPISODE_EDIT', $devEe))) {
    if (-not (Measured $p[1])) { return Verdict $false 'unconfirmed' "the failsafe fired and $($p[0]) was not measured" }
    if ([int]$p[1] -ne 0)      { return Verdict $false 'refused' "the failsafe fired but $($p[0]) is still set: this failsafe does not close both gates" }
  }
  return Verdict $false 'refused' 'the failsafe fired: the window ended early with both gates closed by the timer'
}

# --- the single scene-clip write ------------------------------------------
# v11: this window's ONE authorized write is a scene clip, and the dialogue
# placement must come through it UNCHANGED. The verdict is judged on four
# measured numbers, not on intent: the live scene-clip count, the live
# dialogue-placement count, and the revision either side of the write.
#
# Why the dialogue count is in here at all: her restriction is "No additional
# dialogue placement". If some other write added one, the revision delta
# would also be wrong -- but only if that write went through the same edit
# state, and a two-write batch advances the revision ONCE (withEdit's `batch`
# branch, episodeEditService.js:214-217). Counting the placements closes that
# door independently of the delta.
function SceneClipVerdict($clips, $placements, $revBefore, $revAfter) {
  foreach ($p in @(@('scene clip count', $clips), @('dialogue placement count', $placements),
                   @('edit_revision before', $revBefore), @('edit_revision after', $revAfter))) {
    if (-not (Measured $p[1])) { return Verdict $false 'unconfirmed' "$($p[0]) was not measured" }
  }
  if ([int]$clips -ne 1)      { return Verdict $false 'refused' "expected exactly 1 live scene clip, found $clips" }
  if ([int]$placements -ne 1) { return Verdict $false 'refused' "expected exactly 1 dialogue placement, found $placements" }
  $d = [int]$revAfter - [int]$revBefore
  if ($d -ne 1) { return Verdict $false 'refused' "edit_revision moved by $d, expected exactly 1: an unauthorized additional write" }
  return Verdict $true 'confirmed' 'exactly one scene clip, the one placement intact, and one revision'
}
# --- early ADMIN credential precheck --------------------------------------
# Added under "E1 Token Precheck and Artifact Preservation" (Evoni,
# 2026-12-08), Priority 1. It turns the two measured probe answers into one
# verdict. It reuses the application's OWN authentication and authorization;
# it is not a second authentication system, it holds no key material and it
# decides nothing the server did not already decide.
#
# WHAT EACH PROBE PROVES, read from source at the deployed pin:
#
#   GET /api/v1/shows  --  src/routes/shows.js:128 is
#     `router.get('/', requireAuth, ...)`: requireAuth ALONE, with NO
#     authorize([...]). A 200 therefore proves the verifier accepted the
#     token and proves NOTHING WHATEVER about group membership. It is used
#     here only to corroborate acceptance and to detect an impossible
#     pairing. It is never, on its own, allowed to confirm ADMIN
#     (Evoni, 2026-12-08: "Do not treat any authenticated 200 response as
#     proof of ADMIN membership without supporting source evidence").
#     Its handler can also answer 503 {error:'Show model not loaded'} while
#     the models initialize -- emitted AFTER requireAuth has passed, so that
#     503 is a service answer, not an authentication answer.
#
#   GET /api/v1/admin/rate-limit-refusals  --  src/routes/admin.js:53 is
#     `requireAuth, authorize(['ADMIN'])`, mounted at src/app.js:742.
#     authorize() (src/middleware/auth.js:509-531) tests req.user.groups,
#     which requireAuth fills from the VERIFIED token claims
#     (src/middleware/auth.js:601-607, `groups: decoded['cognito:groups']`),
#     and refuses a non-member with 403 AUTH_GROUP_REQUIRED. Its handler is
#     synchronous and reads only this process's in-memory refusals list: no
#     database, no write, no fixture, no rate limiter on that route. A 200
#     is therefore the authoritative confirmation that the token is accepted
#     AND carries ADMIN -- the same mechanism the window's later ADMIN
#     requests rely on, which is why it is the right precheck for them.
#
#   requireAuth is strict: "requireAuth is strict -- no degradeOnInfraFailure
#     option" (src/middleware/auth.js:621). degradeOnInfraFailure exists only
#     on optionalAuth. There is no path on which an UNVERIFIED request reaches
#     either handler, so a 200 cannot have come from a degraded verifier.
#
# AUTHENTICATION REJECTION vs SERVICE UNAVAILABILITY. Both stop the window,
# but they are never conflated: a rejection is a verdict on the credential
# and refuses; an unavailable or unexpected service answer is NOT a verdict
# on the credential and reads 'unconfirmed'.
#   401 AUTH_INVALID_TOKEN        verifier rejected the token    -> refused
#   403 AUTH_GROUP_REQUIRED       verified, but not in ADMIN      -> refused
#   401 AUTH_REQUIRED / _FORMAT   our header never arrived / bad  -> refused
#   503 AUTH_SERVICE_UNAVAILABLE  Cognito/JWKS unreachable        -> unconfirmed
#   500 AUTH_CONFIG_MISSING       auth misconfigured on the box   -> unconfirmed
#   404                           probe route not deployed        -> unconfirmed
#   0 / anything else             no credential verdict was given -> unconfirmed
# Only 'confirmed' lets the window continue; both other states fail closed.
function AuthPrecheckVerdict($showsStatus, $showsCode, $adminStatus, $adminCode) {
  if (-not (Measured $adminStatus) -or [int]$adminStatus -eq 0) {
    return Verdict $false 'unconfirmed' 'the ADMIN-protected probe did not answer: ADMIN authorization is unconfirmed'
  }
  $as = [int]$adminStatus
  $ac = [string]$adminCode
  if ($as -eq 401) {
    if ($ac -ceq 'AUTH_INVALID_TOKEN')   { return Verdict $false 'refused' 'the verifier rejected the token as invalid or expired (401 AUTH_INVALID_TOKEN)' }
    if ($ac -ceq 'AUTH_REQUIRED')        { return Verdict $false 'refused' 'the ADMIN probe answered 401 AUTH_REQUIRED: no Authorization header reached the route' }
    if ($ac -ceq 'AUTH_INVALID_FORMAT')  { return Verdict $false 'refused' 'the ADMIN probe answered 401 AUTH_INVALID_FORMAT: the Bearer header is malformed' }
    return Verdict $false 'refused' "the ADMIN probe was refused 401 with code '$ac'"
  }
  if ($as -eq 403) {
    if ($ac -ceq 'AUTH_GROUP_REQUIRED')  { return Verdict $false 'refused' 'the token is accepted but its verified claims carry no ADMIN group (403 AUTH_GROUP_REQUIRED)' }
    return Verdict $false 'refused' "the ADMIN probe was forbidden 403 with code '$ac'"
  }
  if ($as -eq 503) {
    if ($ac -ceq 'AUTH_SERVICE_UNAVAILABLE') { return Verdict $false 'unconfirmed' 'the authentication service is unavailable (503 AUTH_SERVICE_UNAVAILABLE): that is not a verdict on the credential' }
    return Verdict $false 'unconfirmed' "the ADMIN probe answered 503 with code '$ac': the service is unavailable, the credential was not judged"
  }
  if ($as -eq 500) {
    if ($ac -ceq 'AUTH_CONFIG_MISSING')  { return Verdict $false 'unconfirmed' 'authentication is misconfigured on the box (500 AUTH_CONFIG_MISSING): that is not a verdict on the credential' }
    return Verdict $false 'unconfirmed' "the ADMIN probe answered 500 with code '$ac': ADMIN authorization is unconfirmed"
  }
  if ($as -eq 404) {
    return Verdict $false 'unconfirmed' 'the ADMIN-protected probe route is not served by the deployed revision: ADMIN authorization cannot be confirmed through it'
  }
  if ($as -ne 200) {
    return Verdict $false 'unconfirmed' "the ADMIN probe answered $as with code '$ac': ADMIN authorization is unconfirmed"
  }
  # The ADMIN probe answered 200. Corroborate with the requireAuth-only probe.
  # An impossible pairing -- ADMIN 200 while plain authentication is refused,
  # or while the verifier reports ITSELF unavailable -- means one of the two
  # answers is not describing this credential. Refuse to proceed on it.
  if (-not (Measured $showsStatus) -or [int]$showsStatus -eq 0) {
    return Verdict $false 'unconfirmed' 'the ADMIN probe returned 200 but the authentication probe did not answer: acceptance is uncorroborated'
  }
  $ss = [int]$showsStatus
  $sc = [string]$showsCode
  if ($ss -eq 401 -or $ss -eq 403) {
    return Verdict $false 'unconfirmed' "contradiction: the ADMIN probe returned 200 while GET /shows returned $ss ($sc)"
  }
  if ($ss -eq 503 -and $sc -ceq 'AUTH_SERVICE_UNAVAILABLE') {
    return Verdict $false 'unconfirmed' 'contradiction: the ADMIN probe returned 200 while the verifier reported itself unavailable'
  }
  # Any other answer from /shows came from a route the token had ALREADY
  # passed requireAuth on (e.g. the handler's own 503 'Show model not
  # loaded'), so it does not weaken the ADMIN confirmation.
  return Verdict $true 'confirmed' "ADMIN confirmed: the ADMIN-protected GET returned 200 through requireAuth + authorize(['ADMIN']); GET /shows answered $ss"
}
# endregion GATE-DECISIONS

# region PAYLOAD-INSPECTION
# --------------------------------------------------------------------------
# The payloads are NOT plain text. Each one is
#     set -u; EXP=<sha256>; printf %s <gzip-base64> | base64 -d | gunzip > /tmp/x.sh;
#     sha256sum; test "$GOT" = "$EXP" || exit 91; bash /tmp/x.sh
# so every flag name, backup path and pm2 command lives inside the COMPRESSED
# blob and appears nowhere in the wrapper text.
#
# v10's first draft asserted on the wrapper text and would therefore have
# refused a perfectly good payload at startup -- found 2026-12-08 by reading
# the reviewed StageB-v10.ps1 instead of trusting a remembered payload shape.
# These functions decompress the blob HERE, on the laptop, before any SSM call,
# hash it, and let the assertions run against the body that will actually run.
# That is strictly stronger than the box's own EXP check, which happens after
# the payload has already been sent.
#
# Pure: no I/O, no network, no box. Offline-testable, and tested.
# --------------------------------------------------------------------------

# The gzip blob is the one long base64 run that is NOT the 64-hex EXP value.
# Hex is a subset of the base64 alphabet, so the EXP value itself matches a
# base64 pattern -- excluding it by value is what keeps this unambiguous.
function PayloadBlob($wrapper) {
  if ($null -eq $wrapper) { return $null }
  $m = [regex]::Match([string]$wrapper, 'EXP=([0-9a-f]{64})')
  if (-not $m.Success) { return $null }
  $exp = $m.Groups[1].Value
  $runs = New-Object System.Collections.ArrayList
  foreach ($r in [regex]::Matches([string]$wrapper, '[A-Za-z0-9+/]{48,}={0,2}')) {
    if ($r.Value -ne $exp) { [void]$runs.Add($r.Value) }
  }
  if ($runs.Count -ne 1) { return $null }
  return [string]$runs[0]
}

function PayloadExp($wrapper) {
  if ($null -eq $wrapper) { return $null }
  $m = [regex]::Match([string]$wrapper, 'EXP=([0-9a-f]{64})')
  if (-not $m.Success) { return $null }
  return $m.Groups[1].Value
}

# base64 -> gunzip, in Windows PowerShell 5.1 with no external tool.
function Gunzip64($b64) {
  if ([string]::IsNullOrEmpty([string]$b64)) { return $null }
  $bytes = [Convert]::FromBase64String([string]$b64)
  $inMs  = New-Object System.IO.MemoryStream
  $inMs.Write($bytes, 0, $bytes.Length)
  [void]$inMs.Seek(0, 'Begin')
  $gz    = New-Object System.IO.Compression.GZipStream($inMs, [System.IO.Compression.CompressionMode]::Decompress)
  $outMs = New-Object System.IO.MemoryStream
  $buf   = New-Object byte[] 8192
  while (($n = $gz.Read($buf, 0, $buf.Length)) -gt 0) { $outMs.Write($buf, 0, $n) }
  $gz.Dispose(); $inMs.Dispose()
  $text = [Text.Encoding]::ASCII.GetString($outMs.ToArray())
  $outMs.Dispose()
  return $text
}

function Sha256Text($text) {
  if ($null -eq $text) { return $null }
  $h = [Security.Cryptography.SHA256]::Create()
  $b = $h.ComputeHash([Text.Encoding]::ASCII.GetBytes([string]$text))
  $h.Dispose()
  return ([BitConverter]::ToString($b).Replace('-','').ToLower())
}

# Decompress, then verify the body against BOTH the wrapper's own EXP= and the
# hash this script was reviewed with. Either mismatch is a refusal.
function PayloadBody($wrapper, $reviewedSha, $name) {
  $exp = PayloadExp $wrapper
  if ($null -eq $exp) { return Verdict $false 'refused' "${name}: the wrapper carries no EXP=<sha256>" }
  if ([string]$exp -ne [string]$reviewedSha) { return Verdict $false 'refused' "${name}: the wrapper's EXP= is $exp, the reviewed hash is $reviewedSha" }
  $blob = PayloadBlob $wrapper
  if ($null -eq $blob) { return Verdict $false 'refused' "${name}: the wrapper does not carry exactly one gzip blob" }
  $body = $null
  try { $body = Gunzip64 $blob } catch { return Verdict $false 'refused' "${name}: the blob did not decompress ($($_.Exception.Message))" }
  if ([string]::IsNullOrEmpty([string]$body)) { return Verdict $false 'refused' "${name}: the blob decompressed to nothing" }
  $got = Sha256Text $body
  if ([string]$got -ne [string]$exp) { return Verdict $false 'refused' "${name}: the body hashes to $got, the wrapper expects $exp" }
  return Verdict $true 'confirmed' $body
}

# The flag TRANSFORMATION, not the presence of a name. A body that merely
# mentions VOICE_STUDIO in a comment is not a body that sets it.
function BodySetsFlag($body, $flag) {
  if ($null -eq $body) { return $false }
  return [bool]([string]$body -cmatch ("printf\s+'[^']*" + [regex]::Escape($flag) + "=on"))
}
function BodyClearsFlag($body, $flag) {
  if ($null -eq $body) { return $false }
  return [bool]([string]$body -cmatch ("grep\s+-v\s+'\^" + [regex]::Escape($flag) + "="))
}

# Requirement: both gates restored in EVERY recovery path. The enable body has
# its own self-restore path (A8) and must clear both there too.
function BodyRestoresBoth($body) {
  return ((BodyClearsFlag $body 'VOICE_STUDIO') -and (BodyClearsFlag $body 'EPISODE_EDIT'))
}
# Requirement: restoration must reach the RUNNING process, not just the file.
function BodyRestartsApi($body) {
  if ($null -eq $body) { return $false }
  return [bool]([string]$body -cmatch 'pm2 restart episode-api --update-env')
}
# Requirement: the running process environment is read back, so "the API
# picked it up" is measured rather than assumed.
function BodyReadsProcEnv($body) {
  if ($null -eq $body) { return $false }
  return [bool]([string]$body -cmatch '/proc/\$P/environ')
}
# Requirement: the retained Stage A backup is never written by this window.
#
# CORRECTED 2026-12-08 after the suite's first real run. The first version
# matched LITERAL paths only, but these bodies write through variables
# (`cp -p \'$E\' \'$B\'`), so it missed the write it was meant to find -- and,
# worse, the protection assertions passed vacuously: a body that DID write the
# retained backup through a variable would also have passed. Shell assignments
# are now resolved first, so a write through $B is seen as a write to the path
# $B holds. Case R8 in test-twogate-payloads.ps1 is the negative control.
#
# Deliberately simple and line-based: these bodies assign every path at the
# top, in order, one per `;`-separated segment. A body that computed a path
# some other way would not resolve here -- which is why the assertions are
# "does NOT write", so a failure to resolve cannot create a false clearance:
# an unresolved write simply is not matched, and the body is then checked by
# the reviewer reading scripts/d5b/payloads/.
function ResolveVars($body) {
  $map = @{}
  if ($null -eq $body) { return $map }
  foreach ($line in ([string]$body -split "`n")) {
    foreach ($seg in ($line -split ';')) {
      $m = [regex]::Match($seg, '^\s*([A-Za-z_][A-Za-z_0-9]*)=([^\s;#]+)\s*$')
      if (-not $m.Success) { continue }
      $name = $m.Groups[1].Value
      $val  = $m.Groups[2].Value
      # Longest name first, so $C is not substituted inside $CONFIG.
      foreach ($k in @($map.Keys | Sort-Object -Property Length -Descending)) {
        $val = $val.Replace('${' + $k + '}', [string]$map[$k]).Replace('$' + $k, [string]$map[$k])
      }
      $map[$name] = $val
    }
  }
  return $map
}

function ExpandLine($line, $map) {
  $out = [string]$line
  foreach ($k in @($map.Keys | Sort-Object -Property Length -Descending)) {
    $out = $out.Replace('${' + $k + '}', [string]$map[$k]).Replace('$' + $k, [string]$map[$k])
  }
  return $out
}

# A WRITE, not a mention. The path given is a basename, while the expanded
# line carries the full path, so each pattern allows the directory prefix
# between the verb and the name -- and each is anchored to the verb, so
# `rm -f /tmp/d5b.env` on a line that also names a backup is not a removal
# of that backup.
function BodyWritesPath($body, $path) {
  if ($null -eq $body) { return $false }
  $esc = [regex]::Escape([string]$path)
  $map = ResolveVars $body
  foreach ($line in ([string]$body -split "`n")) {
    $x = ExpandLine $line $map
    if ($x -cnotmatch $esc) { continue }
    if ($x -cmatch ('cp\s+-p\s+\S+\s+\S*' + $esc)) { return $true }
    if ($x -cmatch ('>\s*\S*' + $esc))                 { return $true }
    if ($x -cmatch ('rm\s+-f\s+\S*' + $esc))          { return $true }
  }
  return $false
}

# The rollback the timer runs must enforce no precondition on the flag count:
# a partial enablement leaves one flag, and a body that demands exactly one of
# each would abort instead of rolling back.
function UncondIsUnconditional($body) {
  if ($null -eq $body) { return $false }
  if ([string]$body -cmatch 'test\s+"\$N"\s+-eq\s+1') { return $false }
  if ([string]$body -cmatch 'stop\s+"expected exactly 1') { return $false }
  return ((BodyClearsFlag $body 'VOICE_STUDIO') -and (BodyClearsFlag $body 'EPISODE_EDIT'))
}

# One verdict over one payload, so the window's refusal reason is the
# function's reason and the offline tests judge the same text.
function PayloadVerdict($name, $body, $kind, $retainedBackup, $newBackup) {
  if ($null -eq $body) { return Verdict $false 'refused' "${name}: no body" }
  if (-not (BodyRestartsApi $body))  { return Verdict $false 'refused' "${name}: does not restart episode-api, so the running process would keep the old flags" }
  if (-not (BodyReadsProcEnv $body)) { return Verdict $false 'refused' "${name}: does not read the running process environment back" }
  if ($kind -eq 'enable') {
    foreach ($f in @('VOICE_STUDIO','EPISODE_EDIT')) {
      if (-not (BodySetsFlag $body $f)) { return Verdict $false 'refused' "${name}: does not set $f=on" }
    }
    if (-not (BodyRestoresBoth $body)) { return Verdict $false 'refused' "${name}: its own failure path does not clear BOTH flags" }
    if (BodyWritesPath $body $retainedBackup) { return Verdict $false 'refused' "${name}: writes $retainedBackup, the retained E1 backup" }
    if ($body -cnotmatch [regex]::Escape([string]$newBackup)) { return Verdict $false 'refused' "${name}: never names $newBackup" }
    return Verdict $true 'confirmed' 'sets both flags, clears both on failure, writes only this window backup'
  }
  foreach ($f in @('VOICE_STUDIO','EPISODE_EDIT')) {
    if (-not (BodyClearsFlag $body $f)) { return Verdict $false 'refused' "${name}: does not clear $f" }
  }
  if (BodyWritesPath $body $retainedBackup) { return Verdict $false 'refused' "${name}: writes $retainedBackup, the retained E1 backup" }
  return Verdict $true 'confirmed' 'clears both flags and restarts the API'
}
# endregion PAYLOAD-INSPECTION

# This window is authorized for exactly ONE write, and that write is the
# operator's click in the Editor -- never this script's. Both HTTP helpers
# therefore refuse any method but GET. The interlock is what makes "no
# uncontrolled additional API writes" a property of the code and not a promise.
function OnlyGet($method) {
  if ([string]$method -ne 'get') { Die "BLOCKED: this script may only issue GET; '$method' was attempted" }
}

# --- the write interlock (v11) --------------------------------------------
# This window is authorized for exactly ONE write, and v11 is the first E1
# window where that write is the SCRIPT'S, not an operator click. So the
# interlock that used to be "GET only" becomes "GET only, plus exactly one
# POST to one literal path". Every clause is a property of the code:
#
#   * ONE PATH. $WRITE_PATH is built from $EPISODE_ID, so no other episode
#     and no other route can be reached, and the comparison is -cne (case
#     sensitive, no wildcards, no regex) against the whole string.
#   * ONE METHOD. POST only. PATCH, PUT and DELETE are refused here as they
#     are in OnlyGet, so no "update" or "soft delete" path exists at all --
#     which is what "No cleanup or deletion" means in code.
#   * ONE SHOT. $script:WritesUsed is incremented BEFORE the request is sent,
#     so an ambiguous answer (timeout, reset, 5xx) has already spent the
#     budget. A second call -- a retry loop, a `finally`, a copy-paste -- dies
#     instead of writing. Her Priority 2 from the sixth window stands: "Do
#     not issue the scene-clip POST more than once ... Never blindly retry."
#   * NO FORBIDDEN PAYLOAD. The serialized body is searched for the words
#     that name every action this authorization excludes. A body that
#     mentions them cannot be sent even if some later edit builds one.
$script:WRITE_PATH   = "/episodes/$EPISODE_ID/edit/scene-clips"
$script:WRITES_ALLOWED = 1
$script:WritesUsed   = 0
# Matched case-insensitively against the JSON body. 'dialogue' is here because
# no write in this window may name the placement; 'version' because Save Draft
# is POST /versions; the rest name generation, upload, deletion and approval.
$script:FORBIDDEN_WORDS = @('dialogue', 'version', 'generate', 'voice', 'delete', 'remove',
                            'upload', 'publish', 'approve', 'take', 'batch', 'restore')

function WriteCheck($method, $path, $json) {
  if ([string]$method -cne 'POST')            { Die "BLOCKED: the one authorized write is POST; '$method' was attempted" }
  if ([string]$path -cne $script:WRITE_PATH)  { Die "BLOCKED: the one authorized write path is $($script:WRITE_PATH); '$path' was attempted" }
  if ($script:WritesUsed -ge $script:WRITES_ALLOWED) {
    Die "BLOCKED: the single authorized write has already been issued (used=$($script:WritesUsed), allowed=$($script:WRITES_ALLOWED)). This window does not retry. Read server state and report."
  }
  foreach ($w in $script:FORBIDDEN_WORDS) {
    if ([string]$json -imatch [regex]::Escape($w)) { Die "BLOCKED: the request body names '$w', which this authorization excludes" }
  }
  $script:WritesUsed = $script:WritesUsed + 1
}

# The one write. Returns a result rather than throwing, because an AMBIGUOUS
# answer is not a failure to be raised from inside a helper: it is a state to
# be read from the server. Status 0 means no HTTP status was recovered at all
# (timeout, reset, TLS), which is exactly the ambiguous case.
function ApiPostOnce($path, $bodyObj) {
  $json = ($bodyObj | ConvertTo-Json -Depth 4 -Compress)
  WriteCheck 'POST' $path $json
  $req = @{ Method = 'POST'; Uri = "$ApiBase$path"; Headers = $script:H; UseBasicParsing = $true;
            TimeoutSec = 60; ContentType = 'application/json'; Body = $json }
  try {
    $r = Invoke-RestMethod @req
    return @{ Status = 200; Code = '(2xx)'; Body = $r; Ambiguous = $false }
  }
  catch {
    $sc = 0; $code = '(no body recovered)'; $txt = ''
    if ($_.Exception.Response) { try { $sc = [int]$_.Exception.Response.StatusCode } catch {} }
    if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $txt = [string]$_.ErrorDetails.Message }
    if (-not [string]::IsNullOrWhiteSpace($txt)) {
      try { $j = $txt | ConvertFrom-Json; if ($j.code) { $code = [string]$j.code } else { $code = '(none in body)' } }
      catch { $code = '(body not json)' }
    }
    # A recovered 4xx with a code is a DEFINITE refusal: the server decided
    # and wrote nothing (every failure path in placeSceneClip is inside the
    # transaction). No status, or a 5xx, is ambiguous: the write may have
    # landed.
    $amb = ($sc -eq 0) -or ($sc -ge 500)
    return @{ Status = $sc; Code = $code; Body = $null; Ambiguous = $amb }
  }
}

# pm2 inventory, parsed from PM2INV|name|status|restarts.
function ParsePm2($text) {
  $h = @{}
  foreach ($line in ($text -split "`n")) {
    $m = [regex]::Match($line, 'PM2INV\|([^|\s]+)\|([^|\s]+)\|(\d+)')
    if ($m.Success) { $h[$m.Groups[1].Value] = @{ Status = $m.Groups[2].Value; Restarts = [int]$m.Groups[3].Value } }
  }
  # Belt and braces: if the transport ever flattens the output again, the
  # per-line pass finds nothing. Sweep the whole text with the same
  # whitespace-free pattern so a flattened payload still parses.
  if ($h.Count -eq 0) {
    foreach ($m in [regex]::Matches($text, 'PM2INV\|([^|\s]+)\|([^|\s]+)\|(\d+)')) {
      $h[$m.Groups[1].Value] = @{ Status = $m.Groups[2].Value; Restarts = [int]$m.Groups[3].Value }
    }
  }
  return $h
}
function Grab1($text, $pattern) {
  $m = [regex]::Match($text, $pattern)
  if ($m.Success) { return $m.Groups[1].Value }
  return $null
}

# --- HTTP (token in an in-memory header; never printed) ---------------------
function Api($method, $path) {
  OnlyGet $method
  $req = @{ Method = $method; Uri = "$ApiBase$path"; Headers = $script:H; UseBasicParsing = $true; TimeoutSec = 60 }
  try { return Invoke-RestMethod @req }
  catch {
    $sc = '?'; $code = '?'; $msg = ''; $txt = ''
    if ($_.Exception.Response) { try { $sc = [int]$_.Exception.Response.StatusCode } catch {} }
    if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $txt = [string]$_.ErrorDetails.Message }
    if (-not [string]::IsNullOrWhiteSpace($txt)) {
      try {
        $j = $txt | ConvertFrom-Json
        if ($j.code) { $code = [string]$j.code } else { $code = '(none in body)' }
        if ($j.error) { $msg = [string]$j.error }
      } catch { $code = '(body not json)' }
    } else { $code = '(no body recovered)' }
    if ($msg) { Note "   server said: $(Scrub $msg)" }
    Die "$method $path -> HTTP $sc code=$code"
  }
}
function TryApi($method, $path) {
  OnlyGet $method
  $req = @{ Method = $method; Uri = "$ApiBase$path"; Headers = $script:H; UseBasicParsing = $true; TimeoutSec = 60 }
  try { $r = Invoke-RestMethod @req; return @{ Status = 200; Code = '(2xx)'; Body = $r } }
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

# --- SSM: aws CLI only, explicit region, carries no token ------------------
function Ssm($label, $cmdText) {
  Head "SSM: $label"
  # .gitattributes carries `* text=auto`, so on Windows this very file is
  # checked out with CRLF and every here-string in it then holds \r\n. SSM
  # AWS-RunShellScript writes the payload to a file and runs it with bash,
  # where a trailing \r makes `set -u` into `set -u\r` and `fi` into `fi\r`:
  # "command not found", then a syntax error, in the middle of a window. The
  # payloads extracted from StageB-v10.ps1 are single-line and unaffected, but
  # everything goes through this one door, so it is normalised here once.
  $cmdText = ([string]$cmdText) -replace "`r", ''
  if ($cmdText.Contains([char]13)) { Die 'refusing to send a payload containing a carriage return' }
  $tmp = Join-Path $env:TEMP ("e1-" + [guid]::NewGuid().ToString('N') + ".json")
  try {
    @{ commands = @($cmdText) } | ConvertTo-Json -Compress | Set-Content -Path $tmp -Encoding ascii
    $id = [string](aws ssm send-command --region $Region --instance-ids $InstanceId `
            --document-name AWS-RunShellScript --parameters "file://$tmp" `
            --query "Command.CommandId" --output text)
    if ([string]::IsNullOrWhiteSpace($id) -or $id -eq 'None') { return @{ Status = 'SendFailed'; Code = -1; Out = ''; Err = 'send-command returned nothing' } }
    Note "   CommandId: $id"
    $status = 'Pending'; $n = 0
    while (($status -eq 'Pending' -or $status -eq 'InProgress') -and $n -lt 60) {
      Start-Sleep -Seconds 6; $n++
      $status = (aws ssm get-command-invocation --region $Region --command-id $id --instance-id $InstanceId --query "Status" --output text)
    }
    $rc  = (aws ssm get-command-invocation --region $Region --command-id $id --instance-id $InstanceId --query "ResponseCode" --output text)
    $out = (aws ssm get-command-invocation --region $Region --command-id $id --instance-id $InstanceId --query "StandardOutputContent" --output text)
    $err = (aws ssm get-command-invocation --region $Region --command-id $id --instance-id $InstanceId --query "StandardErrorContent" --output text)
    # PowerShell captures a native command's stdout as a STRING ARRAY, one
    # element per line. [string]$out would join those with SPACES and destroy
    # every line boundary, which makes any (?m)^...$ anchored match impossible.
    # Join on newlines so the output keeps the shape the box printed.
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

# Ssm that cannot throw. $ErrorActionPreference is 'Stop', so a transient aws
# failure inside Ssm raises a terminating error. On the main path that is what
# we want -- it unwinds into finally{} and restoration runs. INSIDE finally{}
# it is the opposite: a throw there would abort restoration at that line, skip
# the fallback rollback, and print no assertions, no report and no incident
# message. Same mistake as assuming a lost response means no effect: assuming
# a call either succeeds or returns. Every call in the restoration path goes
# through this instead, so a failure becomes a failed RESULT that the
# assertions then read as "not confirmed" -- which leaves the failsafe armed
# and declares an unresolved incident, the correct fail-closed outcome.
function SsmSafe($label, $cmdText) {
  try { return Ssm $label $cmdText }
  catch {
    Write-Host "   *** the SSM call '$label' FAILED: $(Scrub $_.Exception.Message)" -ForegroundColor Red
    Write-Host '   *** treating it as unconfirmed, not as harmless.' -ForegroundColor Red
    return @{ Status = 'Threw'; Code = -1; Out = ''; Err = [string]$_.Exception.Message }
  }
}

# ============================================================================
# BROWSER PREREQUISITES -- printed before anything is measured
# ============================================================================
# Added under Evoni, "Browser Authentication Audit Decision", 2026-12-08,
# after the fourth window stopped with "sign-in page, redirected away from
# /editor". Instructions only: nothing here prompts, gates, writes or
# measures, and no safety control or recovery path changes with it.
#
# WHY IT IS SAID HERE, FIRST. The ADMIN token this script asks for later is
# NOT the browser's session. The token lives in this PowerShell process and is
# sent by this script's own calls; the browser has its own session in
# localStorage (authToken / refreshToken / user), written by POST
# /api/v1/auth/login in that browser. The precheck can confirm the token and
# ADMIN and still leave the browser signed out -- draft section 20.1. A
# signed-out browser bounces away from /editor whether the gates are open or
# shut, because /episodes/:id/editor is not a route for a signed-out visitor
# (App.jsx signed-out tree; preAuthPaths.js), and nothing in the app records
# where the visitor was going, so a sign-in does NOT return you to the Editor
# (section 20.3). Sign in BEFORE the window, and the problem does not arise.
Write-Host ''
Write-Host '============== BROWSER PREREQUISITES ==============' -ForegroundColor Cyan
Write-Host '  Do these BEFORE this window goes any further. A valid token in' -ForegroundColor Cyan
Write-Host '  this console is NOT proof that the browser is signed in.' -ForegroundColor Cyan
Write-Host ''
Write-Host '  1. Use ONE normal browser profile. NOT incognito, NOT a private' -ForegroundColor Cyan
Write-Host '     window, NOT a second browser: each has its own empty session' -ForegroundColor Cyan
Write-Host '     storage, and a tab opened there is signed out.' -ForegroundColor Cyan
Write-Host "  2. Sign in now at  $SiteBase/login  as the ADMIN account." -ForegroundColor Cyan
Write-Host '  3. Confirm the authenticated STUDIO HOME loads -- the signed-in' -ForegroundColor Cyan
Write-Host '     app with its sidebar, not the public landing page.' -ForegroundColor Cyan
Write-Host '  4. Leave that session open and available for the whole window.' -ForegroundColor Cyan
Write-Host '  5. Later, AFTER both gates open, this script will tell you to open' -ForegroundColor Cyan
Write-Host '     a NEW tab in that SAME profile and go straight to the Editor' -ForegroundColor Cyan
Write-Host '     URL. The new tab is for the gate cache, not for the session:' -ForegroundColor Cyan
Write-Host '     it inherits the sign-in from the profile.' -ForegroundColor Cyan
Write-Host '  6. If you are redirected at any point, record WHERE it sent you' -ForegroundColor Cyan
Write-Host '     (the URL in the address bar) and what the page said, BEFORE' -ForegroundColor Cyan
Write-Host '     going on. That destination is the evidence.' -ForegroundColor Cyan
Write-Host '===================================================' -ForegroundColor Cyan
Write-Host ''

# ============================================================================
# PHASE 0 -- identity, region, SSM reachability  (preflight 1, 3, 4)
# ============================================================================
Head 'PHASE 0  identity, region, SSM reachability'
$selfRaw = Get-Content -LiteralPath $PSCommandPath -Raw
if ($selfRaw.Contains([char]13)) { $eol = 'CRLF (normalised to LF for every SSM payload)' } else { $eol = 'LF' }
Note "   this script's line endings: $eol"
Rec  "script line endings: $eol"
$who = (aws sts get-caller-identity --region $Region --query "[Account,Arn]" --output text)
if ([string]::IsNullOrWhiteSpace($who)) { Die 'aws sts get-caller-identity returned nothing' }
Note "   caller: $who"
Rec   "caller: $who"
Rec   "region: $Region"
$ping = (aws ssm describe-instance-information --region $Region --filters "Key=InstanceIds,Values=$InstanceId" --query "InstanceInformationList[].[InstanceId,PingStatus,AgentVersion]" --output text)
Note "   ssm: $ping"
if ($ping -notmatch 'Online') { Die "SSM does not report the instance Online: $ping" }
Rec   "ssm: $ping"
Step 'identity, region and SSM confirmed'

# ============================================================================
# PHASE 1 -- extract and verify the reviewed payloads  (preflight 5)
# ============================================================================
Head 'PHASE 1  payloads extracted from the reviewed StageB-v10.ps1'
# The three REVISED payloads live in THIS file, as the constants below. They
# are not in StageB-v10.ps1 and must never be: that file is the reviewed
# one-gate artifact of the fifth window and this window does not edit it.
# GrabCmd still reads them through the same regex, with the same refusal on an
# inner quote, so the safety property of the v9 extraction is preserved -- the
# source is simply this file instead of another one.
if ([string]::IsNullOrEmpty($PSCommandPath)) { Die 'this script must be run with -File so that $PSCommandPath is set' }
$sb = Get-Content -LiteralPath $PSCommandPath -Raw
$SB_SOURCE = $PSCommandPath

# --- the three revised two-gate payloads ----------------------------------
# Each is: set -u; EXP=<sha256>; printf <gzip-base64> | base64 -d | gunzip
# into a temp file; verify sha256 == EXP; bash it. The wrapper shape is copied
# unchanged from the reviewed one-gate payloads. The BODIES are revised; PHASE
# 1 decompresses each one here and judges what it actually does.
$ENABLE2_CMD = 'set -u; EXP=093bbd27e431c62bace77b6a680b38b83c7dc999a68393a3e34b342fc94e5054; rm -f /tmp/twogate-enable.sh /tmp/d5b.body /tmp/d5b.env; printf %s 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 | base64 -d | gunzip > /tmp/twogate-enable.sh; DEC=$?; if test $DEC -ne 0; then echo DECODE-FAILED rc=$DEC; rm -f /tmp/twogate-enable.sh; exit 90; fi; set -- $(sha256sum /tmp/twogate-enable.sh); GOT=$1; echo expected: $EXP; echo actual: $GOT; if test x$GOT != x$EXP; then echo VERIFY-FAILED -- script NOT executed; rm -f /tmp/twogate-enable.sh; exit 91; fi; echo VERIFY-OK -- executing; bash /tmp/twogate-enable.sh; RC=$?; rm -f /tmp/twogate-enable.sh /tmp/d5b.body /tmp/d5b.env; echo SCRIPT-RC=$RC; if test $RC -ne 0; then echo INCOMPLETE-OR-ABORTED -- read TWOGATE-RESULT or RESTORE2-RESULT above; fi; exit $RC'
$RESTORE2_CMD = 'set -u; EXP=53e8760c9e402ecaf4af12011ae01a84ee90eeb25a66a69f770a69d433726ac4; rm -f /tmp/twogate-restore.sh /tmp/d5b.body /tmp/d5b.env; printf %s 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 | base64 -d | gunzip > /tmp/twogate-restore.sh; DEC=$?; if test $DEC -ne 0; then echo DECODE-FAILED rc=$DEC; rm -f /tmp/twogate-restore.sh; exit 90; fi; set -- $(sha256sum /tmp/twogate-restore.sh); GOT=$1; echo expected: $EXP; echo actual: $GOT; if test x$GOT != x$EXP; then echo VERIFY-FAILED -- script NOT executed; rm -f /tmp/twogate-restore.sh; exit 91; fi; echo VERIFY-OK -- executing; bash /tmp/twogate-restore.sh; RC=$?; rm -f /tmp/twogate-restore.sh /tmp/d5b.body /tmp/d5b.env; echo SCRIPT-RC=$RC; if test $RC -ne 0; then echo INCOMPLETE-OR-ABORTED -- read TWOGATE-RESULT or RESTORE2-RESULT above; fi; exit $RC'
$UNCOND2_CMD = 'set -u; EXP=7b0f5742888f1d1b22b691d6ff523a57892551a9de6d8658a801a7189bbc0e17; rm -f /tmp/twogate-rollback.sh /tmp/d5b.body /tmp/d5b.env; printf %s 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 | base64 -d | gunzip > /tmp/twogate-rollback.sh; DEC=$?; if test $DEC -ne 0; then echo DECODE-FAILED rc=$DEC; rm -f /tmp/twogate-rollback.sh; exit 90; fi; set -- $(sha256sum /tmp/twogate-rollback.sh); GOT=$1; echo expected: $EXP; echo actual: $GOT; if test x$GOT != x$EXP; then echo VERIFY-FAILED -- script NOT executed; rm -f /tmp/twogate-rollback.sh; exit 91; fi; echo VERIFY-OK -- executing; bash /tmp/twogate-rollback.sh; RC=$?; rm -f /tmp/twogate-rollback.sh /tmp/d5b.body /tmp/d5b.env; echo SCRIPT-RC=$RC; if test $RC -ne 0; then echo INCOMPLETE-OR-ABORTED -- read TWOGATE-RESULT or RESTORE2-RESULT above; fi; exit $RC'
# --- end of the revised payloads ------------------------------------------
function GrabCmd($name, $text) {
  $m = [regex]::Match($text, "(?m)^\`$$name\s*=\s*'(?<v>.*)'\s*$")
  if (-not $m.Success) { Die "could not extract `$$name from $SB_SOURCE" }
  $v = $m.Groups['v'].Value
  # A PowerShell single-quoted literal escapes an inner quote by doubling it.
  # None of the three reviewed payloads contains one, and if that ever changes
  # a naive extraction would write a doubled quote into the wrapper file and
  # produce a broken restore script. Refuse rather than guess.
  if ($v.Contains("'")) { Die "`$$name contains a quote; extraction is not safe. STOP." }
  return $v
}
# The REVISED two-gate payloads, by their own names. They are additions to the
# reviewed StageB script, not edits of the one-gate payloads: ENABLE_CMD,
# RESTORE_CMD and UNCOND_CMD keep their text and their audited hashes, so the
# E1 window's artefacts stay reviewable and reproducible (requirement 1).
$ENABLE_CMD  = GrabCmd 'ENABLE2_CMD'  $sb
$RESTORE_CMD = GrabCmd 'RESTORE2_CMD' $sb
$UNCOND_CMD  = GrabCmd 'UNCOND2_CMD'  $sb
# A revised payload that hashes to an ORIGINAL one-gate hash IS a one-gate
# payload, whatever it is called.
foreach ($h in @(@('HASH_ENABLE2', $HASH_ENABLE2), @('HASH_RESTORE2', $HASH_RESTORE2), @('HASH_UNCOND2', $HASH_UNCOND2))) {
  foreach ($o in @(@('ENABLE', $ORIG_HASH_ENABLE), @('RESTORE', $ORIG_HASH_RESTORE), @('UNCOND', $ORIG_HASH_UNCOND))) {
    if ([string]$h[1] -eq [string]$o[1]) { Die "$($h[0]) equals the ORIGINAL one-gate $($o[0]) hash: that is a one-gate payload" }
  }
}
# CORRECTED 2026-12-08. The first draft asserted on the WRAPPER text. Every
# flag name, backup path and pm2 command lives inside the gzip blob, so those
# assertions would have refused a correct payload at startup. Each body is now
# DECOMPRESSED HERE, hashed against both the wrapper's EXP= and the reviewed
# constant, and judged on what it actually does -- before any SSM call, and
# independently of the box's own EXP check, which runs only after the payload
# has already been sent.
$script:Bodies = @{}
foreach ($t in @(@('ENABLE2_CMD', $ENABLE_CMD, $HASH_ENABLE2, 'enable'),
                 @('RESTORE2_CMD', $RESTORE_CMD, $HASH_RESTORE2, 'restore'),
                 @('UNCOND2_CMD', $UNCOND_CMD, $HASH_UNCOND2, 'restore'))) {
  $pb = PayloadBody $t[1] $t[2] $t[0]
  if (-not $pb.Ok) { Die $pb.Why }
  $body = [string]$pb.Why
  $script:Bodies[[string]$t[0]] = $body
  $pv = PayloadVerdict $t[0] $body $t[3] $RETAINED_BACKUP $BACKUP2_NAME
  if (-not $pv.Ok) { Die $pv.Why }
  $nl = @($body -split "`n").Count
  Note "   $($t[0]) : $($body.Length) chars, $nl lines, sha256 $($t[2]) VERIFIED"
  Note "       $($pv.Why)"
}
# The retained one-gate failsafe is never written by any body (requirement 4).
foreach ($k in @('ENABLE2_CMD','RESTORE2_CMD','UNCOND2_CMD')) {
  if (BodyWritesPath $script:Bodies[$k] $RETAINED_FAILSAFE) { Die "$k writes ${RETAINED_FAILSAFE}: it would overwrite the retained one-gate failsafe" }
  if (BodyWritesPath $script:Bodies[$k] $RETAINED_BACKUP)   { Die "$k writes ${RETAINED_BACKUP}: it would overwrite the retained E1 backup" }
}
# The positive control for the same function: the enable body MUST write this
# window's own backup. A "does not write" assertion that can never fire is
# worth nothing, so the one write that should exist is asserted too.
if (-not (BodyWritesPath $script:Bodies['ENABLE2_CMD'] $BACKUP2_NAME)) { Die "ENABLE2_CMD does not write ${BACKUP2_NAME}: it would run with no backup of dev.env" }
# The unconditional rollback must assert NOTHING about the pre-state: it is the
# body the timer runs unattended, and it must work after a PARTIAL enablement
# where only one flag landed.
if (-not (UncondIsUnconditional $script:Bodies['UNCOND2_CMD'])) { Die 'UNCOND2_CMD enforces a flag-count precondition; it would refuse to roll back a partial enablement' }
Note "   original one-gate hashes (baseline, never run): $ORIG_HASH_ENABLE"
Note "                                                   $ORIG_HASH_RESTORE"
Note "                                                   $ORIG_HASH_UNCOND"
Note "   all three revised hashes differ from all three originals"
Note "   none writes $RETAINED_BACKUP or $RETAINED_FAILSAFE; the enable writes $BACKUP2_NAME"
Rec  "revised payloads decompressed and verified: enable=$HASH_ENABLE2 restore=$HASH_RESTORE2 uncond=$HASH_UNCOND2"
Rec  "originals preserved as an immutable baseline: $ORIG_HASH_ENABLE / $ORIG_HASH_RESTORE / $ORIG_HASH_UNCOND"
Step 'revised payloads decompressed, hashed and behaviourally verified'

# --- optional: verify the ORIGINAL one-gate payloads are still intact ------
# -StageBScript is no longer needed to RUN this window. If it is supplied, the
# reviewed one-gate artifact is read READ-ONLY and its three payloads are
# decompressed and hashed against the recorded originals. That turns the
# immutable comparison baseline from a comment into a check. A mismatch means
# the reviewed artifact changed, and is a hard stop.
if ([string]$StageBScript -ne '') {
  Head 'PHASE 1b  verify the ORIGINAL one-gate payloads against the baseline (read only)'
  if (-not (Test-Path -LiteralPath $StageBScript)) { Die "StageB script not found: $StageBScript" }
  $sbOrig = Get-Content -LiteralPath $StageBScript -Raw
  foreach ($o in @(@('ENABLE_CMD', $ORIG_HASH_ENABLE), @('RESTORE_CMD', $ORIG_HASH_RESTORE), @('UNCOND_CMD', $ORIG_HASH_UNCOND))) {
    $w = GrabCmd $o[0] $sbOrig
    $pbo = PayloadBody $w $o[1] "original $($o[0])"
    if (-not $pbo.Ok) { Die "the ORIGINAL $($o[0]) no longer matches the baseline: $($pbo.Why)" }
    Note "   original $($o[0]) : sha256 $($o[1]) UNCHANGED"
  }
  Rec 'the three ORIGINAL one-gate payloads in the reviewed StageB artifact are unchanged'
  Step 'original payload baseline verified'
} else {
  Note '   -StageBScript was not supplied: the original one-gate payloads are not re-verified'
  Note '   (their recorded hashes are still asserted different from the revised ones above)'
}

# ============================================================================
# PHASE 2 -- read-only box state  (P1-P4, P10 baseline, F1-F3, systemd)
# ============================================================================
$READS = @'
set -u
U=ubuntu; H=/home/$U; C=$H/.config/episode-dev; A=$H/episode-metadata
E=$C/dev.env; AE=$C/app.env
PROBE=00000000-0000-4000-8000-000000000000
as() { sudo -u "$U" -H bash -lc "$1"; }
code() { curl -s -m 15 -o /tmp/e1.body -w '%{http_code}' "$1"; }
errcode() { python3 -c 'import json
try: print(json.load(open("/tmp/e1.body")).get("code") or "-")
except Exception: print("-")'; }

echo "== P1 service health"
echo "   /health: $(code http://127.0.0.1:3002/health) $(python3 -c 'import json;d=json.load(open("/tmp/e1.body"));print(d.get("status"),d.get("database"))' 2>/dev/null)"
echo "   bound: $(ss -ltn | awk '$4 ~ /:3002$/{print $4}' | sort -u | tr '\n' ' ')"

echo "== P3 pm2 process inventory (RECORDED to be preserved, not to be changed)"
as 'pm2 jlist' | python3 -c 'import json,sys
for a in json.load(sys.stdin): print("PM2INV|%s|%s|%s" % (a["name"], a["pm2_env"]["status"], a["pm2_env"]["restart_time"]))'
VW=$(as 'pm2 jlist' | python3 -c 'import json,sys
print(sum(1 for a in json.load(sys.stdin) if a["name"]=="episode-voice-worker" and a["pm2_env"]["status"]=="online"))')
echo "VOICEWORKER-ONLINE|$VW"
WD=$(as "pm2 logs episode-worker --nostream --lines 200 --raw 2>/dev/null" | grep -c 'Generation worker is disabled')
echo "WORKER-SAYS-DISABLED|$WD"

echo "== P2 environment baseline (BOTH gate flags)"
echo "   dev.env VOICE_STUDIO lines: $(grep -c '^VOICE_STUDIO=' "$E")"
echo "   dev.env VOICE_FROM_FOOTAGE lines: $(grep -c '^VOICE_FROM_FOOTAGE=' "$E")"
echo "   dev.env GENERATION_WORKER_ENABLED lines: $(grep -c '^GENERATION_WORKER_ENABLED=' "$E")"
echo "BASE-DEV-VS|$(grep -c '^VOICE_STUDIO=' "$E")"
echo "BASE-DEV-EE|$(grep -c '^EPISODE_EDIT=' "$E")"
echo "DEVENV-STAT|$(stat -c '%U:%G|%a' "$E")"
echo "DEVENV-LINES|$(wc -l < "$E")"
# The fingerprint excludes BOTH gate lines, so it is stable while either is
# set. Measured 2026-12-08: with neither present this is the same value as the
# E1 baseline that excluded VOICE_STUDIO alone, f4840e3b..., so restoration
# still compares against the filed figure.
echo "DEVENV-FP|$(grep -v '^VOICE_STUDIO=' "$E" | grep -v '^EPISODE_EDIT=' | sha256sum | cut -d' ' -f1)"

echo "== F3 app.env: neither gate flag may be set there (it survives deploys)"
echo "   app.env VOICE_STUDIO lines: $(grep -c '^VOICE_STUDIO=' "$AE")"
echo "BASE-APP-VS|$(grep -c '^VOICE_STUDIO=' "$AE")"
echo "BASE-APP-EE|$(grep -c '^EPISODE_EDIT=' "$AE")"

echo "== retained artefacts of the E1 window: PRESERVED, never written"
echo "BACKUP-RETAINED|$(test -e "$C/__RETAINED_BACKUP__" && echo yes || echo no)"
echo "BACKUP-NEW|$(test -e "$C/__BACKUP2__" && echo yes || echo no)"
echo "FAILSAFE-RETAINED|$(test -e __RETAINED_FAILSAFE__ && echo yes || echo no)"
echo "FAILSAFE-NEW|$(test -e __FAILSAFE2__ && echo yes || echo no)"

echo "== F2 .env symlink target"
echo "   readlink: $(readlink -f "$A/.env")"

echo "== F1 pm2 boot service"
echo "   pm2-ubuntu.service: $(systemctl is-enabled pm2-ubuntu.service 2>&1 | head -1)"
echo "   pm2-root.service:   $(systemctl is-enabled pm2-root.service 2>&1 | head -1)"

echo "== systemd availability (for the failsafe)"
echo "   pid1: $(ps -p 1 -o comm= 2>/dev/null)"
echo "   systemctl: $(systemctl --version 2>/dev/null | head -1)"
echo "   systemd-run: $(command -v systemd-run || echo MISSING)"

echo "== 0.2 installed revision"
echo "   HEAD: $(as "git -C '$A' rev-parse HEAD")"

echo "== P4 gate before (no token; the gate precedes auth)"
GS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); GC=$(errcode)
echo "   /studio no token: $GS $GC"
echo "BEFORE-VS|$GS|$GC"
# Requirement 7, before enablement: the Episode Editor route is asked
# SEPARATELY. Both gates sit in front of requireAuth (voiceStudioRoutes.js:53,
# episodeEditRoutes.js:57), so an unauthenticated probe is a sound test of the
# gate and needs no token.
ES=$(code "http://127.0.0.1:3002/api/v1/episodes/$PROBE/edit"); EC=$(errcode)
echo "   /edit no token:   $ES $EC"
echo "BEFORE-EE|$ES|$EC"
echo "   401 guard: $(code http://127.0.0.1:3002/api/v1/shows)"
if test "$GS" = 404 -a "$GC" = VOICE_STUDIO_OFF; then echo GATE=DISABLED-CONFIRMED; else echo GATE=NOT-DISABLED-INVESTIGATE; fi
if test "$ES" = 404 -a "$EC" = EPISODE_EDIT_OFF; then echo GATE-EE=DISABLED-CONFIRMED; else echo GATE-EE=NOT-DISABLED-INVESTIGATE; fi
rm -f /tmp/e1.body
echo READS-DONE
'@
$READS = $READS.Replace('__RETAINED_BACKUP__', $RETAINED_BACKUP).Replace('__BACKUP2__', $BACKUP2_NAME).Replace('__RETAINED_FAILSAFE__', $RETAINED_FAILSAFE).Replace('__FAILSAFE2__', $FAILSAFE_PATH)
if ($READS -match '__RETAINED_BACKUP__|__BACKUP2__|__RETAINED_FAILSAFE__|__FAILSAFE2__') { Die 'the preflight payload did not expand its artefact names' }
$r = Ssm 'P1-P4, F1-F3, systemd, installed revision (read only)' $READS
if ($r.Code -ne 0 -or $r.Out -notmatch 'READS-DONE') { Die 'the read-only preflight did not complete' }
if ($r.Out -notmatch 'GATE=DISABLED-CONFIRMED')      { Die 'P4: Voice Studio is not confirmed disabled before the window' }
if ($r.Out -notmatch 'GATE-EE=DISABLED-CONFIRMED')   { Die 'P4: the Episode Editor gate is not confirmed disabled before the window' }

# --- requirement 7, before enablement: both routes, by verdict -----------
$bv = RouteVerdict 'before' (Grab1 $r.Out 'BEFORE-VS\|(\d+)\|') (Grab1 $r.Out 'BEFORE-VS\|\d+\|([A-Z_-]+)') (Grab1 $r.Out 'BEFORE-EE\|(\d+)\|') (Grab1 $r.Out 'BEFORE-EE\|\d+\|([A-Z_-]+)')
Note "   both routes before enablement : $($bv.State) -- $($bv.Why)"
if (-not $bv.Ok) { Die "preflight routes: $($bv.Why)" }
Rec "preflight routes: $($bv.Why)"

# --- requirement 2: the flag baseline is clean ---------------------------
$blv = BaselineVerdict (Grab1 $r.Out 'BASE-DEV-VS\|(\d+)') (Grab1 $r.Out 'BASE-DEV-EE\|(\d+)') (Grab1 $r.Out 'BASE-APP-VS\|(\d+)') (Grab1 $r.Out 'BASE-APP-EE\|(\d+)')
Note "   flag baseline                 : $($blv.State) -- $($blv.Why)"
if (-not $blv.Ok) { Die "baseline: $($blv.Why)" }
Rec "flag baseline: $($blv.Why)"

# --- requirements 2 and 3: the retained artefacts -----------------------
$bkv = BackupVerdict (Grab1 $r.Out 'BACKUP-RETAINED\|(\w+)') (Grab1 $r.Out 'BACKUP-NEW\|(\w+)') $RETAINED_BACKUP $BACKUP2_NAME
Note "   retained E1 backup            : $($bkv.State) -- $($bkv.Why)"
if (-not $bkv.Ok) { Die "backup protection: $($bkv.Why)" }
Rec "backup protection: $($bkv.Why)"
$fnv = FailsafeNameVerdict $RETAINED_FAILSAFE $FAILSAFE_PATH $RETAINED_UNIT $UNIT_FAILSAFE
if (-not $fnv.Ok) { Die "failsafe naming: $($fnv.Why)" }
$fsNew = Grab1 $r.Out 'FAILSAFE-NEW\|(\w+)'
if ($fsNew -ne 'no') { Die "$FAILSAFE_PATH already exists; refusing to overwrite an unexplained file" }
$fsOld = Grab1 $r.Out 'FAILSAFE-RETAINED\|(\w+)'
if ($fsOld -ne 'yes') { Die "$RETAINED_FAILSAFE is missing; the retained E1 failsafe must be preserved" }
Note "   retained E1 failsafe          : $($fnv.State) -- $($fnv.Why)"
Rec "failsafe naming: $($fnv.Why); retained file present, this window's path free"
if ($r.Out -notmatch 'dev\.env VOICE_STUDIO lines: 0'){ Die 'P2: dev.env already carries a VOICE_STUDIO line' }
if ($r.Out -notmatch 'app\.env VOICE_STUDIO lines: 0'){ Die 'F3: app.env carries VOICE_STUDIO; it would survive deploys' }
if ($r.Out -notmatch 'systemd-run: /')                { Die 'systemd-run is missing: the failsafe cannot be armed, so E1 does not proceed' }
if ($r.Out -notmatch 'readlink: /home/ubuntu/\.config/episode-dev/dev\.env') { Die 'F2: .env does not resolve to dev.env; this plan assumes it does. STOP and revise.' }
if ($r.Out -notmatch 'HEAD: 5cb756789dad23383dd8001dc4ec8132340bd0b2') { Die 'installed revision moved; restore2.sh is pinned to 5cb75678 and would abort' }
if ($r.Out -notmatch 'GENERATION_WORKER_ENABLED lines: 0') { Die 'P2: dev.env sets GENERATION_WORKER_ENABLED; worker isolation is not at baseline' }
if ($r.Out -notmatch 'VOICE_FROM_FOOTAGE lines: 0')        { Die 'P2: dev.env sets VOICE_FROM_FOOTAGE; footage jobs would arm with the gate on' }

# --- the process inventory is RECORDED so it can be PRESERVED --------------
# episode-worker is the general-purpose worker. Window 5 found it online and
# healthy and it must stay exactly as it is: this script never stops, starts,
# restarts or asserts the absence of it. What must stay absent or offline is
# episode-voice-worker, and what must stay off are the two flags.
$script:PmBefore = ParsePm2 $r.Out
if ($script:PmBefore.Count -lt 1)                  { Die 'P3: the pm2 inventory could not be read' }
if (-not $script:PmBefore.ContainsKey('episode-api')) { Die 'P3: episode-api is not in the inventory' }
if ($script:PmBefore['episode-api'].Status -ne 'online') { Die "P3: episode-api is $($script:PmBefore['episode-api'].Status), expected online" }
$vwOnline = Grab1 $r.Out 'VOICEWORKER-ONLINE\|(\d+)'
if ($null -eq $vwOnline) { Die 'P3: the voice-worker check did not report' }
if ([int]$vwOnline -ne 0) { Die 'P3: episode-voice-worker is online; voice generation must remain disabled' }
$wd = Grab1 $r.Out 'WORKER-SAYS-DISABLED\|(\d+)'
if ($null -eq $wd -or [int]$wd -lt 1) { Die 'P3: the worker log does not say "Generation worker is disabled"' }

$script:DevEnvStat  = Grab1 $r.Out 'DEVENV-STAT\|([^|\s]+\|[0-7]{3,4})'
$script:DevEnvLines = Grab1 $r.Out 'DEVENV-LINES\|(\d+)'
$script:DevEnvFp    = Grab1 $r.Out 'DEVENV-FP\|([0-9a-f]{64})'
if (-not $script:DevEnvStat -or -not $script:DevEnvLines -or -not $script:DevEnvFp) { Die 'P2: the dev.env fingerprint could not be read' }

Note ''
Note '   recorded process inventory (to be preserved):'
foreach ($k in ($script:PmBefore.Keys | Sort-Object)) {
  Note "     $k  status=$($script:PmBefore[$k].Status)  restarts=$($script:PmBefore[$k].Restarts)"
}
Note "   dev.env  owner/mode=$($script:DevEnvStat)  lines=$($script:DevEnvLines)"
Note "   dev.env  fingerprint (both gate lines excluded) = $($script:DevEnvFp)"
Rec "P3 inventory recorded: $([string]::Join(', ', ($script:PmBefore.Keys | Sort-Object | ForEach-Object { "$_=$($script:PmBefore[$_].Status)/$($script:PmBefore[$_].Restarts)" })))"
Rec "P3 episode-voice-worker online=0; episode-worker log says disabled ($wd hits)"
Rec "P2 dev.env owner/mode=$($script:DevEnvStat) lines=$($script:DevEnvLines) fp=$($script:DevEnvFp)"
Rec 'P1-P4, F1-F3 passed; gate disabled, voice worker absent/offline, both flags off, HEAD pinned, .env symlink confirmed'
Step 'read-only box state confirmed and inventory recorded'

# ============================================================================
# PHASE 3 -- read-only SQL (S1-S5), reusing the reviewed fixtures.sh idiom
# ============================================================================
$SQL = @'
set -u
C=/home/ubuntu/.config/episode-dev
if ! test -r "$C/dev.env"; then echo "S0 UNREADABLE: dev.env -- cannot check the rows"; exit 10; fi
set -a; . "$C/dev.env"; set +a
HH=${DB_HOST:-}; NN=${DB_NAME:-}; UU=${DB_USER:-}; PT=${DB_PORT:-5432}
if test -z "$HH" -o -z "$NN" -o -z "$UU"; then echo "S0 UNREADABLE: DB_HOST/DB_NAME/DB_USER unset"; exit 10; fi
q() { PGPASSWORD="${DB_PASSWORD:-}" PGCONNECT_TIMEOUT=10 psql -X -Atq -h "$HH" -p "$PT" -U "$UU" -d "$NN" -c "$1" 2>&1; }
PING=$(q 'SELECT 1')
if test "x$PING" != "x1"; then echo "S0 UNREADABLE: psql did not answer -- NOT the same as the rows being absent"; exit 10; fi
EP='__EPISODE__'

# v9 (condition 5): structurally IN FORCE is NOT the same as currently
# playable. v8 asked only `superseded_at IS NULL`, which an invalidated or
# revoked approval also satisfies. IN FORCE here is the predicate the unique
# index uses (20261027200000-create-voice-studio-tables.js:185). The three
# conditions SQL can also decide -- candidate not deleted, approved revision
# is the latest, approval's association is the current one -- are checked too,
# mirroring voiceStudioService.latestRevision / currentAssociation (both key
# on candidate_id). What SQL CANNOT decide is stated as such below.
AP='__APPROVAL__'
echo "S1 approvals for beat 1 line 0, not superseded only (what v8 asked): $(q "SELECT count(*) FROM line_voice_approvals WHERE episode_id='$EP' AND beat_number=1 AND line_index=0 AND superseded_at IS NULL")"
echo "S1 approvals IN FORCE for beat 1 line 0:"
q "SELECT id FROM line_voice_approvals WHERE episode_id='$EP' AND beat_number=1 AND line_index=0 AND superseded_at IS NULL AND invalidated_at IS NULL AND revoked_at IS NULL AND deleted_at IS NULL" | sed 's/^/   /'
echo "S1 count: $(q "SELECT count(*) FROM line_voice_approvals WHERE episode_id='$EP' AND beat_number=1 AND line_index=0 AND superseded_at IS NULL AND invalidated_at IS NULL AND revoked_at IS NULL AND deleted_at IS NULL")"
echo "S1 target approval timestamps: $(q "SELECT 'superseded='||coalesce(superseded_at::text,'no')||' invalidated='||coalesce(invalidated_at::text,'no')||' revoked='||coalesce(revoked_at::text,'no')||' deleted='||coalesce(deleted_at::text,'no') FROM line_voice_approvals WHERE id='$AP'")"
echo "S1 approved candidate deleted: $(q "SELECT coalesce(c.deleted_at::text,'no') FROM line_voice_candidates c JOIN line_voice_approvals a ON a.candidate_id=c.id WHERE a.id='$AP'")"
echo "S1 approved revision is the latest: $(q "SELECT CASE WHEN a.candidate_revision_id=(SELECT r.id FROM line_voice_candidate_revisions r WHERE r.candidate_id=a.candidate_id AND r.deleted_at IS NULL ORDER BY r.revision_no DESC LIMIT 1) THEN 'yes' ELSE 'no' END FROM line_voice_approvals a WHERE a.id='$AP'")"
echo "S1 approval association is the current one: $(q "SELECT CASE WHEN a.association_id=(SELECT s.id FROM line_voice_associations s WHERE s.candidate_id=a.candidate_id AND s.superseded_at IS NULL AND s.deleted_at IS NULL LIMIT 1) THEN 'yes' ELSE 'no' END FROM line_voice_approvals a WHERE a.id='$AP'")"
echo "S1 pinned vs episode script_seq: $(q "SELECT a.pinned_script_seq::text||' vs '||e.script_seq::text FROM line_voice_approvals a JOIN episodes e ON e.id=a.episode_id WHERE a.id='$AP'")"
echo "S1 reconfirmations: $(q "SELECT count(*) FROM line_voice_reconfirmations WHERE approval_id='$AP'")"
echo "S1 NOTE: IN FORCE above is structural. Whether the approval is PLAYABLE"
echo "S1 NOTE: also needs the script revision, the line-context resolution and"
echo "S1 NOTE: the reconfirmation pins, which only voiceStudioService.evaluate()"
echo "S1 NOTE: decides. SQL cannot answer it. It is asserted at A1, against GET"
echo "S1 NOTE: /playable, once the gate is open -- not inferred from these rows."

echo "S2 associations on this episode: $(q "SELECT count(*) FROM line_voice_associations WHERE episode_id='$EP'")"
echo "S2 target association present: $(q "SELECT count(*) FROM line_voice_associations WHERE id='__ASSOC__'")"

echo "S3 source asset:"
q "SELECT id||' '||coalesce(sha256,'(null)')||' '||coalesce(duration_ms::text,'(null)') FROM voice_source_assets WHERE id='__SOURCE__'" | sed 's/^/   /'

echo "S4 existing dialogue placements for beat 1 line 0: $(q "SELECT count(*) FROM timeline_items WHERE episode_id='$EP' AND kind='dialogue_placement' AND line_beat=1 AND line_index=0 AND deleted_at IS NULL")"
echo "S4 all live dialogue placements on this episode: $(q "SELECT count(*) FROM timeline_items WHERE episode_id='$EP' AND kind='dialogue_placement' AND deleted_at IS NULL")"
echo "S4 the live placement id: $(q "SELECT coalesce(string_agg(id::text,','),'(none)') FROM timeline_items WHERE episode_id='$EP' AND kind='dialogue_placement' AND deleted_at IS NULL")"
echo "S4 the live placement anchor: $(q "SELECT coalesce(string_agg(anchor_kind||'|'||coalesce(anchor_beat::text,'null')||'|'||coalesce(offset_ms::text,'null'),','),'(none)') FROM timeline_items WHERE episode_id='$EP' AND kind='dialogue_placement' AND deleted_at IS NULL")"
echo "S4 live scene clips on this episode: $(q "SELECT count(*) FROM episode_scene_clips WHERE episode_id='$EP' AND deleted_at IS NULL")"
echo "S4 live scene clips on beat 1: $(q "SELECT count(*) FROM episode_scene_clips WHERE episode_id='$EP' AND beat_number=1 AND deleted_at IS NULL")"

echo "S5 edit_revision: $(q "SELECT coalesce(max(edit_revision)::text,'(no row)') FROM episode_edit_state WHERE episode_id='$EP'")"

echo "RESIDUE candidates: $(q "SELECT count(*) FROM line_voice_candidates WHERE episode_id='$EP'")"
echo "RESIDUE revisions:  $(q "SELECT count(*) FROM line_voice_candidate_revisions r JOIN line_voice_candidates c ON c.id=r.candidate_id WHERE c.episode_id='$EP'")"
echo "RESIDUE versions:   $(q "SELECT count(*) FROM edit_versions WHERE episode_id='$EP' AND deleted_at IS NULL")"
echo SQL-DONE
'@
# The quotes live in the SQL template (EP='__EPISODE__'), not in the value
# substituted here. v5 put them in the value instead, which also produced
# valid SQL -- bash consumes the quotes on the assignment and the queries
# re-add them -- but it split the quoting across two files and two languages,
# so either half looks wrong in isolation and an edit to either breaks it.
# One source of quoting; the value substituted is a bare, validated uuid.
foreach ($pair in @(@('EPISODE_ID',$EPISODE_ID), @('ASSOCIATION_ID',$ASSOCIATION_ID), @('SOURCE_ID',$SOURCE_ID), @('APPROVAL_ID',$APPROVAL_ID))) {
  # NeedUuid enforces ^hex{8}-hex{4}-hex{4}-hex{4}-hex{12}$, so a value that
  # passes cannot contain a quote, a backslash, a dollar or a backtick. A
  # separate metacharacter check would be redundant -- and the obvious way to
  # write one puts a \" inside a PowerShell double-quoted string, where the
  # backslash is NOT an escape and the string ends early.
  [void](NeedUuid $pair[1] $pair[0])
}
$SQL = $SQL.Replace('__EPISODE__', $EPISODE_ID).Replace('__ASSOC__', $ASSOCIATION_ID).Replace('__SOURCE__', $SOURCE_ID).Replace('__APPROVAL__', $APPROVAL_ID)
if ($SQL -match "''|__EPISODE__|__ASSOC__|__SOURCE__|__APPROVAL__") { Die 'the SQL template did not expand to exactly one pair of quotes' }
Note "   SQL expanded: EP='$EPISODE_ID' (one quote pair, validated uuid)" 
$r = Ssm 'S1-S5 fixture state (read only)' $SQL
if ($r.Code -ne 0 -or $r.Out -notmatch 'SQL-DONE') { Die 'the SQL preflight did not complete' }
if ($r.Out -notmatch 'S1 count: 1')                { Die 'S1: expected exactly one IN FORCE approval for beat 1 line 0' }
if ($r.Out -notmatch [regex]::Escape($APPROVAL_ID)){ Die "S1: approval $APPROVAL_ID is not the one in force" }
# v9 (condition 5): assert each structural condition the box measured, rather
# than reading "not superseded" as "playable".
if ($r.Out -notmatch 'S1 target approval timestamps: superseded=no invalidated=no revoked=no deleted=no') { Die 'S1: the approval is superseded, invalidated, revoked or soft-deleted' }
if ($r.Out -notmatch 'S1 approved candidate deleted: no')        { Die 'S1: the approved candidate is soft-deleted' }
if ($r.Out -notmatch 'S1 approved revision is the latest: yes')  { Die 'S1: the approved revision is not the latest revision (outdated_take)' }
if ($r.Out -notmatch 'S1 approval association is the current one: yes') { Die 'S1: the approval names an association that is no longer current (take_reassigned)' }
if ($r.Out -notmatch [regex]::Escape($SOURCE_SHA256)) { Die 'S3: the source asset sha256 does not match the window 5 record' }
# v11 INVERSION. In v10 this line asserted ZERO placements, because that
# window's job was to create one. The sixth window created it, and this
# window's first restriction is that it survives untouched -- so the same
# measurement is now asserted the other way, and the anchor and identity are
# asserted too. If the placement has gone, nothing this window does can
# produce audible speech, and it stops here rather than at the browser.
if ($r.Out -notmatch 'S4 existing dialogue placements for beat 1 line 0: 1') { Die 'S4: the approved dialogue placement for beat 1 line 0 is not there (expected exactly 1); this window cannot produce audible speech without it' }
if ($r.Out -notmatch 'S4 all live dialogue placements on this episode: 1')   { Die 'S4: this episode does not carry exactly one live dialogue placement' }
if ($r.Out -notmatch ('S4 the live placement id: ' + [regex]::Escape($PLACEMENT_ID))) { Die "S4: the live placement is not $PLACEMENT_ID" }
if ($r.Out -notmatch ('S4 the live placement anchor: ' + [regex]::Escape("$EXPECT_ANCHOR|$BEAT|$EXPECT_OFFSET"))) { Die "S4: the placement anchor is not $EXPECT_ANCHOR beat $BEAT offset $EXPECT_OFFSET" }
# And the other half of the one write: no scene clip may exist yet, anywhere
# on the episode. A live clip on beat 1 would make the POST a SECOND clip,
# which this authorization does not cover; a live clip on another beat would
# mean the timeline is not the one this window was reviewed against.
if ($r.Out -notmatch 'S4 live scene clips on this episode: 0') { Die 'S4: a live scene clip already exists on this episode; this window is authorized to insert exactly one, into an episode that has none' }
if ($r.Out -notmatch 'S4 live scene clips on beat 1: 0')       { Die 'S4: a live scene clip already exists on beat 1' }
Rec 'S1-S5 passed; one approval IN FORCE, candidate live, revision latest, association current, source sha256 matches, no existing placement'
Rec 'S1 note: in force is structural; playability is asserted at A1 against GET /playable'
foreach ($ln in @('S1 pinned vs episode script_seq', 'S1 reconfirmations')) {
  $v = Grab1 $r.Out "$([regex]::Escape($ln)): (.+)"
  if ($null -ne $v) { Rec "$ln : $($v.Trim())" }
}
Step 'fixture state confirmed'

# ============================================================================
# ADMIN token + EARLY CREDENTIAL PRECHECK
# "E1 Token Precheck and Artifact Preservation" (Evoni, 2026-12-08), Priority 1
#
# This block used to sit AFTER the failsafe was armed and both gates enabled.
# That is how the second attended window (2026-12-08) spent one arming, one
# dev.env write and two episode-api restarts before discovering that the
# token had expired: both routes answered 401 AUTH_INVALID_TOKEN with the
# gates already open. It now runs HERE, which is:
#   * before PHASE 6 (the failsafe arming),
#   * before PHASE 5 (the probe timer) -- so before ANY timer arming,
#   * before PHASE 4 (the wrapper file) -- so before ANY write to the box,
#   * before the try{} that opens the restoring region, and therefore before
#     any environment change of any kind.
# Nothing has been written at this point, so a refused credential costs
# nothing and needs no restoration: the Die below leaves the box exactly as
# PHASE 0-3 measured it.
#
# It does NOT replace the authenticated checks later in the window. A1-A6,
# the placement checks and the ADMIN-side restoration confirmation are
# unchanged and still run against the same in-memory header.
# ============================================================================
Head 'ADMIN access token'
Note '   Paste the ADMIN access token. It is not echoed, not logged, not stored.'
$sec = Read-Host 'ADMIN access token (not echoed)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try { $script:AT = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
if ([string]::IsNullOrWhiteSpace($script:AT) -or $script:AT.Length -lt 200) { Die 'that does not look like an access token' }
$script:H = @{ Authorization = "Bearer $($script:AT)" }
Note "   token held in memory only; length $($script:AT.Length)"
Step 'token in memory'

Head 'PRECHECK  the token is accepted AND carries ADMIN (before anything is written)'
Note '   Two existing GET routes, reusing the application''s own verifier and'
Note '   authorize([''ADMIN'']). No write, no fixture, no database row touched.'
# OnlyGet (the method interlock) applies to both calls, as it does everywhere.
$pcShows = TryApi 'get' '/shows'
$pcAdmin = TryApi 'get' $ADMIN_PROBE_PATH
Note "   GET /shows                      -> $($pcShows.Status) $($pcShows.Code)"
Note "       requireAuth ONLY: acceptance by the verifier, NOT ADMIN membership"
Note "   GET $ADMIN_PROBE_PATH -> $($pcAdmin.Status) $($pcAdmin.Code)"
Note "       requireAuth + authorize(['ADMIN']): the authorization decision"
$pc = AuthPrecheckVerdict $pcShows.Status $pcShows.Code $pcAdmin.Status $pcAdmin.Code
Rec "token precheck: $($pc.State) -- $($pc.Why)"
if (-not $pc.Ok) {
  Write-Host ''
  Write-Host "  CREDENTIAL PRECHECK $(([string]$pc.State).ToUpper()): $($pc.Why)" -ForegroundColor Red
  Write-Host '  Nothing was written to the box: no wrapper file, no timer, no dev.env change,' -ForegroundColor Yellow
  Write-Host '  no API restart. Both gates are still closed and the fixture is untouched.' -ForegroundColor Yellow
  if (([string]$pc.State) -eq 'refused') {
    Write-Host '  This is a verdict on the CREDENTIAL. Obtain a current ADMIN access token.' -ForegroundColor Yellow
  }
  else {
    Write-Host '  This is NOT a verdict on the credential: the service did not judge it.' -ForegroundColor Yellow
    Write-Host '  Report the two measured answers; do not retry blind and do not improvise.' -ForegroundColor Yellow
  }
  Die "credential precheck $($pc.State): $($pc.Why)"
}
Step 'ADMIN credential confirmed before any write'

# ============================================================================
# EVERYTHING BELOW RESTORES IN finally{}
# The try opens HERE, before the first write of any kind, so that a failure
# between writing the wrapper, arming the timer and the window itself still
# reaches restoration and still reports. The finally block handles the case
# where the gate was never enabled: it runs no payload, but it still VERIFIES
# the gate, and it still refuses to clear the timer unless all four
# assertions pass.
# ============================================================================
try {
# ============================================================================
# PHASE 4 -- write the failsafe wrapper (ONE file) + parse check
# ============================================================================
Head "PHASE 4  write $FAILSAFE_PATH (the only file this window creates)"
$b64 = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes($UNCOND_CMD))
$WRITE = "set -u`n" +
  "printf %s $b64 | base64 -d > $FAILSAFE_PATH`n" +
  "chown root:root $FAILSAFE_PATH; chmod 700 $FAILSAFE_PATH`n" +
  "echo `"   wrapper: `$(stat -c '%U:%G %a' $FAILSAFE_PATH)`"`n" +
  "echo `"WRAPPER-SHA|`$(sha256sum $FAILSAFE_PATH | cut -d' ' -f1)`"`n" +
  "echo `"   carries audited payload hash: `$(grep -c $HASH_UNCOND2 $FAILSAFE_PATH)`"`n" +
  "echo `"   running as: `$(whoami)`"`n" +
  "bash -n $FAILSAFE_PATH && echo PARSE-OK`n" +
  "echo WRITE-DONE`n"
$r = Ssm 'write the failsafe wrapper, verify permissions and parse' $WRITE
if ($r.Code -ne 0 -or $r.Out -notmatch 'WRITE-DONE') { Die 'the failsafe wrapper was not written' }
if ($r.Out -notmatch 'PARSE-OK')                     { Die 'the failsafe wrapper does not parse; do NOT arm it' }
if ($r.Out -notmatch 'root:root 700')                { Die 'the failsafe wrapper has unexpected ownership or mode' }
if ($r.Out -notmatch 'carries audited payload hash: 1') { Die 'the wrapper does not carry the audited payload hash' }
# The wrapper file's OWN hash is not the payload hash: its content is the
# UNCOND2_CMD text, and $HASH_UNCOND2 is the hash of the stageA-restore.sh that
# text decodes and verifies at fire time (carried as its EXP= constant, which
# the grep above confirms is present). Capture what the box measured, so the
# probe can assert against the real value instead of the wrong one.
$script:WrapperSha = Grab1 $r.Out 'WRAPPER-SHA\|([0-9a-f]{64})'
if ($null -eq $script:WrapperSha) { Die 'the wrapper sha256 was not reported' }
$script:WroteFile = $true
Rec "wrapper written: $FAILSAFE_PATH root:root 700, parses, own sha256 $($script:WrapperSha), carries payload hash $HASH_UNCOND2"
Step 'failsafe wrapper in place'

# ============================================================================
# PHASE 5 -- side-effect-free timer probe  (preflight 6, 7)
# ============================================================================
Head 'PHASE 5  timer probe (touches nothing; proves systemd fires with no client)'
$PROBE_ARM = "set -u`n" +
  "systemd-run --unit=$UNIT_PROBE_ID --on-active=90sec --collect /usr/bin/whoami`n" +
  "systemd-run --unit=$UNIT_PROBE_SH --on-active=90sec --collect /usr/bin/sha256sum $FAILSAFE_PATH`n" +
  "systemctl list-timers --all $UNIT_PROBE_ID.timer $UNIT_PROBE_SH.timer --no-pager`n" +
  "echo PROBE-ARMED`n"
$r = Ssm 'arm two transient probe units at +90s' $PROBE_ARM
if ($r.Code -ne 0 -or $r.Out -notmatch 'PROBE-ARMED') { Die 'the probe units could not be armed' }
Note '   waiting 120s with NO session attached to the box ...'
Start-Sleep -Seconds 120
$PROBE_READ = "set -u`n" +
  "echo PROBE-ID-BEGIN`n" +
  "journalctl -u $UNIT_PROBE_ID --no-pager -n 20 | tail -5`n" +
  "echo PROBE-ID-END`n" +
  "echo PROBE-SHA-BEGIN`n" +
  "journalctl -u $UNIT_PROBE_SH --no-pager -n 20 | tail -5`n" +
  "echo PROBE-SHA-END`n" +
  "echo PROBE-READ-DONE`n"
$r = Ssm 'read the probe journal (a fresh connection; nothing was attached when they fired)' $PROBE_READ
if ($r.Code -ne 0 -or $r.Out -notmatch 'PROBE-READ-DONE') { Die 'the probe journal could not be read' }
# The two journals are read between markers and asserted SEPARATELY. A single
# match for 'root' over the combined output would also be satisfied by the
# string /root/d5b-e1-failsafe.sh in the sha256sum unit's own output, so it
# could pass without whoami ever having run. Scope each assertion to the unit
# that is supposed to prove it.
$idSection  = Grab1 $r.Out '(?s)PROBE-ID-BEGIN(.*?)PROBE-ID-END'
$shaSection = Grab1 $r.Out '(?s)PROBE-SHA-BEGIN(.*?)PROBE-SHA-END'
if ($null -eq $idSection -or $null -eq $shaSection) { Die 'probe: the journal sections could not be separated' }
if ($idSection -notmatch '\broot\b')      { Die 'probe: the identity unit did not report running as root' }
if ($shaSection -notmatch $script:WrapperSha) { Die "probe: the hash unit reported a wrapper hash other than $($script:WrapperSha)" }
Rec "timer probe fired with no client attached; ran as root; wrapper sha256 $($script:WrapperSha) confirmed by the timer itself"
Step 'systemd timer mechanism verified'

# ============================================================================
# PHASE 6 -- arm the 60-minute failsafe BEFORE the gate is enabled
# ============================================================================
Head "PHASE 6  arm the ${FuseMinutes}-minute restoration failsafe"
$ARM = "set -u`n" +
  "systemd-run --unit=$UNIT_FAILSAFE --on-active=${FuseMinutes}min --collect /bin/bash $FAILSAFE_PATH`n" +
  "systemctl list-timers --all $UNIT_FAILSAFE.timer --no-pager`n" +
  "echo `"FAILSAFE-ACTIVE|`$(systemctl is-active $UNIT_FAILSAFE.timer)`"`n" +
  "echo `"FAILSAFE-UNITS|`$(systemctl list-timers --no-pager | grep -c $UNIT_FAILSAFE || true)`"`n" +
  "echo `"PROBE-UNITS|`$(systemctl list-timers --no-pager | grep -c d5b-e1-probe || true)`"`n" +
  "echo ARMED`n"
$script:TimerAttempted = $true   # set BEFORE the call: a lost response may still have armed it
$r = Ssm "arm $UNIT_FAILSAFE at +${FuseMinutes}min" $ARM
if ($r.Code -ne 0 -or $r.Out -notmatch 'ARMED')        { Die 'the failsafe could not be armed' }
if ($r.Out -notmatch "$UNIT_FAILSAFE\.timer")          { Die 'the failsafe timer is not listed' }
if ($r.Out -notmatch 'FAILSAFE-ACTIVE\|active')        { Die 'the failsafe timer is not active' }
$fsUnits = Grab1 $r.Out 'FAILSAFE-UNITS\|(\d+)'
if ($null -eq $fsUnits -or [int]$fsUnits -lt 1)        { Die 'the failsafe timer is not in the timer list' }
# The probe units (d5b-e1-probe-id / d5b-e1-probe-sha) are DISTINCT units from
# the failsafe (d5b-e1-failsafe), they are armed and collected BEFORE the
# failsafe is armed, and nothing in this script ever stops a unit by glob --
# the only stop is the literal `d5b-e1-failsafe.timer` at the very end, after
# every assertion has passed. Assert that separation rather than assume it.
# This now reads a count the box computed over ALL timers. The previous form
# matched the ARM output, which lists only the failsafe unit by name, so it
# could never have detected a lingering probe: a vacuous check.
$probeUnits = Grab1 $r.Out 'PROBE-UNITS\|(\d+)'
if ($null -eq $probeUnits)            { Die 'the probe-unit count was not reported' }
if ([int]$probeUnits -ne 0)           { Die "a probe unit is still armed ($probeUnits); it must not coexist with the failsafe" }
Rec "probe units remaining at arming: 0; failsafe units listed: $fsUnits" 
$script:TimerArmed = $true
# v9 (condition 6): v8 took a LOCAL Get-Date and formatted it with 'u', which
# appends "Z" without converting to UTC, so the armed line read six hours off
# the box's own NEXT (it logged 06:30:28Z against the timer's 12:30:17 UTC).
# UTC and local are now computed separately and each labelled as what it is.
$armedLocal = Get-Date
$armedUtc   = $armedLocal.ToUniversalTime()
$expiryLocal = $armedLocal.AddMinutes($FuseMinutes)
$expiry      = $expiryLocal            # local; every 'local' print below uses it
$expiryUtc   = $armedUtc.AddMinutes($FuseMinutes)
Rec "failsafe armed $($armedUtc.ToString('yyyy-MM-dd HH:mm:ss')) UTC ($($armedLocal.ToString('yyyy-MM-dd HH:mm:ss')) local); expires $($expiryUtc.ToString('yyyy-MM-dd HH:mm:ss')) UTC ($($expiryLocal.ToString('yyyy-MM-dd HH:mm:ss')) local)"
Write-Host "`n  *** FAILSAFE ARMED. It expires at $($expiryLocal.ToString('HH:mm:ss')) local ($($expiryUtc.ToString('HH:mm:ss')) UTC)." -ForegroundColor Yellow
Write-Host "  *** If it fires mid-window the gate closes and E1 STOPS. Do not race it." -ForegroundColor Yellow
Step 'failsafe armed'

# ============================================================================
# THE WINDOW -- everything below restores in finally{}
# ============================================================================
  # --- PHASE 7: enable the gate with the reviewed payload -------------------
  $script:FlagAttempted = $true  # set BEFORE the call: a lost response may still have enabled it
  # ONE dev.env change, ONE episode-api restart, BOTH flags (requirement 4).
  $script:ApiRestartsMax++   # before the call: a lost response may still have restarted it
  [void]$script:RestartWhy.Add('enable payload: writes dev.env and restarts episode-api (<=1)')
  $r = Ssm 'enable VOICE_STUDIO and EPISODE_EDIT (one change, one restart)' $ENABLE_CMD
  # Its own output decides the floor. Either terminal marker is printed only
  # after the restart; ABORTED-NO-CHANGE is printed only before it.
  if ($r.Out -match 'TWOGATE-RESULT=(BOTH-OPEN-AWAITING-TOKEN-TESTS|FAILED-RESTORED)') {
    $script:ApiRestartsMin++
    $script:RestartWhy[$script:RestartWhy.Count - 1] = 'enable payload: restarted episode-api (confirmed, 1)'
  }
  elseif ($r.Out -match 'TWOGATE-RESULT=ABORTED-NO-CHANGE') {
    $script:ApiRestartsMax--
    $script:RestartWhy[$script:RestartWhy.Count - 1] = 'enable payload: aborted before any change (0)'
  }
  if ($r.Out -match 'TWOGATE-RESULT=FAILED-RESTORED') {
    $script:ApiRestartsMin++; $script:ApiRestartsMax++
    [void]$script:RestartWhy.Add('enable payload self-restore: second episode-api restart (confirmed, 1)')
  }
  if ($r.Code -ne 0)                                        { Die "the enable payload returned $($r.Code)" }
  if ($r.Out -notmatch 'TWOGATE-RESULT=BOTH-OPEN-AWAITING-TOKEN-TESTS') { Die 'the enable payload did not report the gates open' }
  if ($r.Out -notmatch 'worker log says disabled: [1-9]')   { Die 'the generation worker is not reported disabled' }
  Rec 'enable payload applied: one dev.env change, one episode-api restart'
  Step 'enable payload applied'

  # --- both gates confirmed INDEPENDENTLY, on their own routes ------------
  # Requirement 7, after enablement. One payload wrote both lines, but a
  # half-applied write or a restart that picked up one line would leave one
  # gate open and the other closed, and the payload's own marker cannot tell
  # us which. Each route is asked separately and EnableVerdict decides.
  $g   = TryApi 'get' "/voice-studio/$EPISODE_ID/playable"
  $gEe = TryApi 'get' "/episodes/$EPISODE_ID/edit"
  $script:FlagVsOn = ($g.Status   -eq 200)
  $script:FlagEeOn = ($gEe.Status -eq 200)
  $ev = EnableVerdict 'yes' $g.Status $gEe.Status
  Note "   voice-studio/:ep/playable : HTTP $($g.Status) code=$($g.Code)"
  Note "   episodes/:ep/edit         : HTTP $($gEe.Status) code=$($gEe.Code)"
  Note "   verdict                   : $($ev.State) -- $($ev.Why)"
  Rec "enablement: VOICE_STUDIO open=$($script:FlagVsOn); EPISODE_EDIT open=$($script:FlagEeOn); $($ev.State): $($ev.Why)"
  # FlagOn means BOTH, so every v9 assertion that reads it keeps its meaning.
  $script:FlagOn = [bool]$ev.Ok
  if (-not $ev.Ok) { Die "the two gates are not both confirmed open -- $($ev.Why)" }
  Rec 'P10 positive control: both routes 200 as ADMIN'
  Step 'both gates open to an authenticated ADMIN'

  # --- A1: the take is present and signed ---------------------------------
  Head 'A1  GET /voice-studio/:ep/playable'
  # v9 (condition 1): v8 read $g.Body.takes. Every success is { success, data },
  # so that was always $null, Arr($null) is @(), and A1 reported 0 takes for a
  # response that carried the take. This is the whole E1 A1 failure.
  $pl = Unwrap $g.Body 'GET /playable'
  $takes = @(PlayableTakes $pl)
  $held  = @(PlayableHeld $pl)
  # v9 (condition 4): diagnostics BEFORE the assertion. The first window
  # printed only "got 0"; the response keys and the service's own held reasons
  # were never shown, so the script's own misread looked like a fixture fault.
  Note "   envelope keys        : $(Keys $g.Body)"
  Note "   data keys            : $(Keys $pl)"
  Note "   script_revision      : $([string]$pl.script_revision)"
  Note "   playable takes       : $($takes.Count)"
  Note "   held (not playable)  : $($held.Count)"
  foreach ($l in (HeldLines $pl)) { Note "     held: $l" }
  Rec "A1 diagnostics: data keys=$(Keys $pl); takes=$($takes.Count); held=$($held.Count)"
  foreach ($l in (HeldLines $pl)) { Rec "A1 held: $l" }
  if ($takes.Count -ne 1) { Die "A1: expected exactly 1 playable take, got $($takes.Count) (held=$($held.Count); any held state and reason is printed above)" }
  $t = $takes[0]
  Note "   take keys            : $(Keys $t)"
  [void](NeedUuid $t.approval_id 'approval_id')
  if ([string]$t.approval_id -ne $APPROVAL_ID) { Die "A1: playable approval is $($t.approval_id), expected $APPROVAL_ID" }
  # v9 (condition 2): /playable names the source asset `source_id` (the query
  # aliases s.id AS source_id). v8 read `source_asset_id`, which is what /edit
  # calls it -- a second, independent bug that would have failed A1 again even
  # with the envelope fixed. The endpoints are not uniform; each is read to its
  # own verified shape.
  if (-not (HasKey $t 'source_id')) { Die "A1: the take carries no 'source_id' (keys: $(Keys $t))" }
  if ([string]$t.source_id -ne $SOURCE_ID)  { Die "A1: source_id is $($t.source_id), expected $SOURCE_ID" }
  if ([string]$t.sha256 -ne $SOURCE_SHA256) { Die 'A1: take sha256 does not match the window 5 record' }
  if ([string]::IsNullOrWhiteSpace([string]$t.audio_url)) { Die 'A1: the take carries no audio_url' }
  if ([string]$t.audio_url -notmatch 'X-Amz-Expires=900')  { Die 'A1: audio_url does not carry the documented 900s lifetime' }
  Note "   approval_id   : $($t.approval_id)"
  Note "   source/sha256 : $($t.source_id) / $($t.sha256)"
  Note "   beat/line     : $($t.beat_number) / $($t.line_index)"
  Note "   audio_url     : (signed, X-Amz-Expires=900, present, NOT printed)"
  Rec "A1 PASS approval=$($t.approval_id) source_id=$($t.source_id) sha256 matches, signed 900s, held=$($held.Count)"
  Step 'A1 the approved take is present and signed'

  # --- A2: initial revision and timeline inventory -------------------------
  Head 'A2  GET /episodes/:ep/edit  (initial revision + inventory)'
  # v9 (conditions 1,2): unwrap, and read edit_revision where it actually is.
  # loadEditIn returns it as a SIBLING of `edit`, not a field inside it. v8
  # tried $ed.edit.edit_revision and fell back to $ed.edit_revision, but both
  # read the un-unwrapped body, so both were empty and NeedInt would have
  # stopped the window at A2 even had A1 passed.
  $ed = Unwrap (Api 'get' "/episodes/$EPISODE_ID/edit") 'GET /edit'
  Note "   data keys             : $(Keys $ed)"
  $script:RevBefore = EditRevisionOf $ed
  [void](NeedInt $script:RevBefore 'initial edit_revision')
  $items = @(EditItems $ed)
  $dialogueNow = @($items | Where-Object { $_.kind -eq 'dialogue_placement' })
  $clipsNow = @(EditSceneClips $ed)
  # data.edit.voiceTakes is an OBJECT KEYED BY APPROVAL ID, not an array.
  $vtPairs = @(VoiceTakePairs $ed)
  Note "   initial edit_revision : $($script:RevBefore)"
  Note "   timeline items        : $($items.Count)"
  Note "   dialogue placements   : $($dialogueNow.Count)"
  Note "   live scene clips      : $($clipsNow.Count)"
  Note "   voiceTakes entries    : $($vtPairs.Count)"
  foreach ($l in (VoiceTakeLines $ed)) { Note "     voiceTake: $l" }
  foreach ($i in $items) { Note "     item $($i.id) kind=$($i.kind)" }
  foreach ($c in $clipsNow) { Note "     scene clip $($c.id) beat=$($c.beat_number) pos=$($c.position) kind=$($c.source_kind) dur=$($c.duration_ms)" }
  # v11 INVERSION, the same reversal as S4 but through the application rather
  # than the database: the placement must be there, be the approved one, and
  # sit where it was approved to sit; and the episode must carry no live
  # scene clip, because this window inserts the first one.
  if ($dialogueNow.Count -ne 1) { Die "A2: expected exactly 1 dialogue placement, /edit reports $($dialogueNow.Count)" }
  $dia0 = $dialogueNow[0]
  Note "   placement keys        : $(Keys $dia0)"
  if ([string]$dia0.id -ne $PLACEMENT_ID)                       { Die "A2: the live placement is $([string]$dia0.id), expected $PLACEMENT_ID" }
  if ([string]$dia0.voice_approval_id -ne $APPROVAL_ID)         { Die 'A2: the placement names another approval' }
  if ([string]$dia0.voice_association_id -ne $ASSOCIATION_ID)   { Die 'A2: the placement names another association' }
  if ([int]$dia0.line_beat -ne $BEAT -or [int]$dia0.line_index -ne $LINE_INDEX) { Die 'A2: the placement is on another line' }
  if ([string]$dia0.anchor_kind -cne $EXPECT_ANCHOR)            { Die "A2: the placement anchor_kind is '$([string]$dia0.anchor_kind)', expected '$EXPECT_ANCHOR'" }
  if ([int]$dia0.anchor_beat -ne $BEAT)                         { Die "A2: the placement anchor_beat is $([string]$dia0.anchor_beat), expected $BEAT" }
  if ([int]$dia0.offset_ms -ne $EXPECT_OFFSET)                  { Die "A2: the placement offset_ms is $([string]$dia0.offset_ms), expected $EXPECT_OFFSET" }
  if ($clipsNow.Count -ne 0) { Die "A2: $($clipsNow.Count) live scene clip(s) already present; this window inserts the first one" }
  Note "   placement             : $([string]$dia0.id) anchor=$([string]$dia0.anchor_kind) beat=$([string]$dia0.anchor_beat) offset_ms=$([string]$dia0.offset_ms)\"
  # The Editor builds its Dialogue tile from this structure, so the operator
  # step depends on it, not on /playable. Assert it on its own terms -- and
  # note this endpoint calls the source asset `source_asset_id`.
  $vt = VoiceTakeById $ed $APPROVAL_ID
  if ($null -eq $vt) { Die "A2: the approved take is absent from data.edit.voiceTakes ($($vtPairs.Count) entries)" }
  Note "   voiceTake keys        : $(Keys $vt)"
  if (-not [bool]$vt.playable) { Die "A2: /edit reports the approved take as not playable: state=$([string]$vt.state) reason=$([string]$vt.reason)" }
  if (-not (HasKey $vt 'source_asset_id')) { Die "A2: the voiceTake carries no 'source_asset_id' (keys: $(Keys $vt))" }
  if ([string]$vt.source_asset_id -ne $SOURCE_ID)  { Die "A2: voiceTakes source_asset_id is $([string]$vt.source_asset_id), expected $SOURCE_ID" }
  if ([string]$vt.sha256 -ne $SOURCE_SHA256)       { Die 'A2: voiceTakes sha256 does not match the window 5 record' }
  Rec "A2 initial edit_revision=$($script:RevBefore); timeline items=$($items.Count); dialogue placements=1 (id=$([string]$dia0.id), anchor=$([string]$dia0.anchor_kind) beat=$([string]$dia0.anchor_beat) offset_ms=$([string]$dia0.offset_ms)); live scene clips=0; voiceTakes=$($vtPairs.Count)"
  Rec "A2 the approved take in /edit: playable=$([string]$vt.playable) state=$([string]$vt.state); source_asset_id and sha256 match the window 5 record"
  Step 'A2 the approved placement is intact and no scene clip exists'

  # --- A3: findings before placement ---------------------------------------
  Head 'A3  GET /episodes/:ep/edit/findings  (before placement)'
  # v9 (condition 1): unwrap. v8 read $fi.findings off the envelope, so $fList
  # was empty and A3's expected-finding assertion would have fired on a
  # correct response.
  #
  # v11: the expected findings are NOT v10's. v10 expected dialogue_unplaced,
  # because its line was not placed yet. The sixth window placed it, so the
  # two findings that stand BEFORE this window's write are:
  #
  #   dialogue_beyond_edit  blocking, for the placement, because the edit has
  #                         no scene clip and therefore no length: d.end
  #                         3000ms > timeline.duration 0 (editTimeline.js:550).
  #   scene_missing         blocking, once per beat with no clips, so once for
  #                         beat 1 among the fourteen (:488).
  #
  # Both are asserted PRESENT here and asserted GONE at A5. That pair is the
  # before/after evidence that the clip did what it is for; a window where
  # either was already absent would be measuring something else.
  $fi = Unwrap (Api 'get' "/episodes/$EPISODE_ID/edit/findings") 'GET /edit/findings'
  Note "   data keys       : $(Keys $fi)"
  Note "   ready           : $([string]$fi.ready)"
  Note "   script_revision : $([string]$fi.script_revision)   script_seq: $([string]$fi.script_seq)"
  Note "   counts          : blocking=$([string]$fi.counts.blocking) warning=$([string]$fi.counts.warning)"
  $fList = @(FindingsOf $fi)
  $codes = @(FindingCodes $fi)
  Rec "A3 findings envelope: ready=$([string]$fi.ready) blocking=$([string]$fi.counts.blocking) warning=$([string]$fi.counts.warning) findings=$($fList.Count)"
  foreach ($f in $fList) { Note "   finding: $($f.code) severity=$($f.severity) beat=$($f.beat) line_index=$($f.line_index)" }
  # dialogue_beyond_edit names the placement in `ref`, not in an id field.
  $beyond = @($fList | Where-Object { $_.code -eq 'dialogue_beyond_edit' -and [string]$_.ref -eq $PLACEMENT_ID })
  if ($beyond.Count -lt 1) { Die "A3: the expected dialogue_beyond_edit finding for $PLACEMENT_ID is absent; the edit already has a length, so this window is not measuring the state it was reviewed against" }
  if ([int]$beyond[0].edit_ms -ne 0) { Die "A3: dialogue_beyond_edit reports edit_ms=$([string]$beyond[0].edit_ms), expected 0 (an edit with no scene clips)" }
  Note "   dialogue_beyond_edit : from_ms=$([string]$beyond[0].from_ms) to_ms=$([string]$beyond[0].to_ms) edit_ms=$([string]$beyond[0].edit_ms)"
  # If the dialogue event were LONGER than the clip we are about to insert,
  # the finding would survive the write and A5 would stop the window after
  # it. Measured here, before the write, where stopping costs nothing.
  if ([int]$beyond[0].to_ms -gt $CLIP_MS) { Die "A3: the dialogue runs to $([string]$beyond[0].to_ms)ms, past the $CLIP_MS ms clip this window is authorized to insert; dialogue_beyond_edit would still block afterwards" }
  $missing = @($fList | Where-Object { $_.code -eq 'scene_missing' -and [int]$_.beat -eq $BEAT })
  if ($missing.Count -lt 1) { Die "A3: the expected scene_missing finding for beat $BEAT is absent" }
  if ($codes -contains 'dialogue_take_not_current') { Die 'A3: unexpected dialogue_take_not_current finding' }
  if ($codes -contains 'dialogue_unplaced')         { Die 'A3: dialogue_unplaced is present; the approved placement has gone' }
  Rec "A3 PASS dialogue_beyond_edit present for $PLACEMENT_ID (from_ms=$([string]$beyond[0].from_ms) to_ms=$([string]$beyond[0].to_ms) edit_ms=0); scene_missing present for beat $BEAT; no dialogue_take_not_current; no dialogue_unplaced"
  Rec  "A3 all findings before the write: $([string]::Join(', ', $codes))"
  Note '   (other findings on this synthetic episode are expected and are NOT asserted on)'
  Step 'A3 the two findings this window must clear are present'

  # ======================================================================
  # A4 -- THE ONE AUTHORIZED WRITE: POST /edit/scene-clips
  # ======================================================================
  # v11, under Evoni, "Seventh E1 Playback Window Authorization" (2026-12-09),
  # her during-the-window step 4. This REPLACES v10's operator step, where the
  # one write was a click in the Editor. Here the script issues it, so every
  # clause of "exactly one" is checked by WriteCheck before the request leaves
  # the machine, and the browser's only job is to listen.
  #
  # THE PAYLOAD, read from source at the deployed pin:
  #
  #   beat_number    1              beatOf() wants a whole number >= 1.
  #   source_kind    angle_still    sceneSource() resolves it against
  #                                 episode_scene_angles; the fixture angle
  #                                 5c4a661f is linked and has media.
  #   source_id      the angle id   NOT the asset id: this route names the
  #                                 ANGLE as the source of an angle_still.
  #   duration_ms    3000           MUST be explicit. sceneRange() for
  #                                 angle_still returns {null,null}, so
  #                                 `body.duration_ms ?? undefined` is the
  #                                 only length the row can get, and int()
  #                                 with min 1 refuses a missing one
  #                                 (episodeEditService.js:756-757).
  #   edit_revision  the measured   In the BODY. base(req) reads
  #                  value           req.body.edit_revision
  #                                 (episodeEditRoutes.js:95); revisionOf()
  #                                 takes a decimal string (:183-188).
  #
  # WHAT IS DELIBERATELY ABSENT:
  #
  #   source_in_ms / source_out_ms   sceneRange() refuses either of them for
  #                                  an angle_still with 400 BAD_RANGE
  #                                  (:733-735). Sending them fails the call.
  #   position / index               omitted, so position becomes
  #                                  COALESCE(max(position)+1, 0) = 0 on a
  #                                  beat with no clips (:762-765).
  #   If-Match                       there is NO If-Match header anywhere in
  #                                  this codebase. Her instruction names
  #                                  this explicitly; the draft's section
  #                                  34.5 table at line 4117 is superseded.
  Head 'A4  POST /episodes/:ep/edit/scene-clips  (the one authorized write)'
  # Her step 2: read edit_revision IMMEDIATELY before the write. A2's read is
  # minutes old by now -- the gates were enabled and three endpoints were read
  # since -- and a stale revision is a 409, not a wrong write. So it is read
  # again here, and THIS value is the one sent.
  $edPre = Unwrap (Api 'get' "/episodes/$EPISODE_ID/edit") 'GET /edit (immediately before the write)'
  $revNow = EditRevisionOf $edPre
  [void](NeedInt $revNow 'edit_revision immediately before the write')
  # Her step 3, once more against the freshest read: no live scene clip, and
  # the placement still there. Between A2 and here nothing of ours wrote, so a
  # change means something else did, and the window stops rather than writes.
  $clipsPre = @(EditSceneClips $edPre)
  $diaPre   = @(@(EditItems $edPre) | Where-Object { $_.kind -eq 'dialogue_placement' })
  Note "   edit_revision now    : $revNow (A2 read $($script:RevBefore))"
  Note "   live scene clips     : $($clipsPre.Count)"
  Note "   dialogue placements  : $($diaPre.Count)"
  if ($clipsPre.Count -ne 0) { Die "A4: $($clipsPre.Count) live scene clip(s) exist; this window does not insert a second one" }
  if ($diaPre.Count -ne 1)   { Die "A4: expected the one approved placement, /edit reports $($diaPre.Count)" }
  if ([string]$diaPre[0].id -ne $PLACEMENT_ID) { Die "A4: the live placement is $([string]$diaPre[0].id), expected $PLACEMENT_ID" }
  if ([string]$revNow -ne [string]$script:RevBefore) {
    # Not fatal in itself -- an unrelated write may have happened -- but it is
    # recorded, because the revision accounting at A6 is read against THIS
    # value, not A2's.
    Rec "A4 NOTE: edit_revision moved from $($script:RevBefore) to $revNow between A2 and the write; the delta is accounted against $revNow"
  }
  $script:RevBefore = $revNow
  Rec "A4 edit_revision immediately before the write: $revNow; live scene clips 0; the approved placement $PLACEMENT_ID present"

  $body = @{
    beat_number   = [int]$BEAT
    source_kind   = $CLIP_KIND
    source_id     = $ANGLE_ID
    duration_ms   = [int]$CLIP_MS
    edit_revision = [string]$revNow
  }
  Note "   payload              : beat_number=$BEAT source_kind=$CLIP_KIND source_id=$ANGLE_ID duration_ms=$CLIP_MS edit_revision=$revNow"
  Note '   payload              : source_in_ms / source_out_ms / position / index ABSENT by design; no If-Match header'
  Note "   write budget         : used=$($script:WritesUsed) allowed=$($script:WRITES_ALLOWED) (this is the only one)"
  $script:ClipPosted = $true
  $post = ApiPostOnce $script:WRITE_PATH $body
  Note "   HTTP                 : $($post.Status) code=$($post.Code) ambiguous=$($post.Ambiguous)"

  if ($post.Status -ne 200) {
    # Her step 4: "If the POST fails or times out, read server state before
    # any further action. Do not retry the POST automatically." That is what
    # happens here, and the read is a GET, so the interlock permits it while
    # the write budget is already spent and cannot be spent again.
    Rec "A4 the write did not return 2xx: HTTP $($post.Status) code=$($post.Code); ambiguous=$($post.Ambiguous). NO retry is attempted."
    $edAmb = $null
    try { $edAmb = Unwrap (Api 'get' "/episodes/$EPISODE_ID/edit") 'GET /edit (after an unsuccessful write)' } catch { Rec "A4 the state read after the write ALSO failed: $(Scrub $_.Exception.Message)" }
    if ($null -ne $edAmb) {
      $clipsAmb = @(EditSceneClips $edAmb)
      $diaAmb   = @(@(EditItems $edAmb) | Where-Object { $_.kind -eq 'dialogue_placement' })
      $revAmb   = EditRevisionOf $edAmb
      Note "   state after the write: edit_revision=$revAmb scene clips=$($clipsAmb.Count) dialogue placements=$($diaAmb.Count)"
      foreach ($c in $clipsAmb) { Note "     scene clip $($c.id) beat=$($c.beat_number) pos=$($c.position) kind=$($c.source_kind) dur=$($c.duration_ms)" }
      Rec "A4 measured state after the unsuccessful write: edit_revision=$revAmb (was $revNow); live scene clips=$($clipsAmb.Count); dialogue placements=$($diaAmb.Count)"
      if ($clipsAmb.Count -gt 0) { Rec 'A4 the clip DID land despite the response: the write is NOT lost, and must not be issued again' }
      else                       { Rec 'A4 no clip landed: the write was refused, nothing changed' }
    }
    Die "A4: the one authorized write returned HTTP $($post.Status) code=$($post.Code); server state is recorded above and no retry was attempted"
  }

  $pw = Unwrap $post.Body 'POST /edit/scene-clips'
  Note "   data keys            : $(Keys $pw)"
  if (-not (HasKey $pw 'scene_clip_id')) { Die "A4: the response carries no 'scene_clip_id' (keys: $(Keys $pw))" }
  $script:ClipId = [string]$pw.scene_clip_id
  [void](NeedUuid $script:ClipId 'scene_clip_id')
  # withEdit returns the NEW revision alongside fn's result (:228).
  if (-not (HasKey $pw 'edit_revision')) { Die "A4: the response carries no 'edit_revision' (keys: $(Keys $pw))" }
  $script:RevAfter = [string]$pw.edit_revision
  [void](NeedInt $script:RevAfter 'edit_revision returned by the write')
  Note "   scene_clip_id        : $($script:ClipId)"
  Note "   source_duration_ms   : $([string]$pw.source_duration_ms) (null is expected for an angle_still)"
  Note "   edit_revision after  : $($script:RevAfter)"
  Rec "A4 PASS one write issued: scene_clip_id=$($script:ClipId); edit_revision $revNow -> $($script:RevAfter); writes used=$($script:WritesUsed) of $($script:WRITES_ALLOWED)"
  Step 'A4 exactly one scene clip written'

  # --- A6: read back the clip, and the placement UNCHANGED -----------------
  # Her step 5: "Read back the persisted clip and confirm the existing
  # dialogue placement is unchanged." The POST's own response is not accepted
  # as proof of persistence -- it is read again from /edit, which selects the
  # live rows with `deleted_at IS NULL`.
  Head 'A6  GET /episodes/:ep/edit  (after the write)'
  $ed2 = Unwrap (Api 'get' "/episodes/$EPISODE_ID/edit") 'GET /edit (after the write)'
  $revRead = EditRevisionOf $ed2
  [void](NeedInt $revRead 'final edit_revision')
  # The write told us the new revision; the read must agree. A disagreement
  # means something else wrote in between, which the verdict below would also
  # catch -- but naming it here says WHICH of the two numbers moved.
  if ([string]$revRead -ne [string]$script:RevAfter) {
    Rec "A6 NOTE: the write returned edit_revision $($script:RevAfter), the read reports $revRead; another write landed in between"
    $script:RevAfter = $revRead
  }
  $items2 = @(EditItems $ed2)
  $dia    = @($items2 | Where-Object { $_.kind -eq 'dialogue_placement' })
  $clips2 = @(EditSceneClips $ed2)
  $delta  = ([int]$script:RevAfter) - ([int]$script:RevBefore)
  Note "   edit_revision before : $($script:RevBefore)"
  Note "   edit_revision after  : $($script:RevAfter)   delta=$delta"
  Note "   timeline items       : $($items2.Count) (was $($items.Count))"
  Note "   dialogue placements  : $($dia.Count)"
  Note "   live scene clips     : $($clips2.Count)"
  foreach ($c in $clips2) { Note "     scene clip $($c.id) beat=$($c.beat_number) pos=$($c.position) kind=$($c.source_kind) src=$($c.source_id) dur=$($c.duration_ms) in=$([string]$c.source_in_ms) out=$([string]$c.source_out_ms)" }
  # The verdict first, on all four measured numbers, before any field read.
  $sw = SceneClipVerdict $clips2.Count $dia.Count $script:RevBefore $script:RevAfter
  Note "   single-write verdict : $($sw.State) -- $($sw.Why)"
  if (-not $sw.Ok) { Die "A6: $($sw.Why)" }
  # The clip, on its own terms.
  $clip = $clips2[0]
  Note "   clip keys            : $(Keys $clip)"
  if ([string]$clip.id -ne $script:ClipId)        { Die "A6: the live clip is $([string]$clip.id), but the write returned $($script:ClipId)" }
  if ([int]$clip.beat_number -ne $BEAT)           { Die "A6: the clip is on beat $([string]$clip.beat_number), expected $BEAT" }
  if ([string]$clip.source_kind -cne $CLIP_KIND)  { Die "A6: the clip source_kind is '$([string]$clip.source_kind)', expected '$CLIP_KIND'" }
  if ([string]$clip.source_id -ne $ANGLE_ID)      { Die "A6: the clip source_id is $([string]$clip.source_id), expected the fixture angle $ANGLE_ID" }
  if ([int]$clip.duration_ms -ne $CLIP_MS)        { Die "A6: the clip duration_ms is $([string]$clip.duration_ms), expected $CLIP_MS" }
  if ([int]$clip.position -ne 0)                  { Die "A6: the clip position is $([string]$clip.position), expected 0 on a beat that had none" }
  if ($null -ne $clip.source_in_ms -or $null -ne $clip.source_out_ms) { Die "A6: the clip carries a source range (in=$([string]$clip.source_in_ms) out=$([string]$clip.source_out_ms)); an angle_still must have neither" }
  # The placement, UNCHANGED: the same five fields A2 asserted, re-asserted
  # against the same literals rather than against A2's values, so a drift in
  # either read cannot cancel out.
  $script:ItemId = [string]$dia[0].id
  [void](NeedUuid $script:ItemId 'placement item_id')
  if ($script:ItemId -ne $PLACEMENT_ID)                        { Die "A6: the live placement is $($script:ItemId), expected $PLACEMENT_ID" }
  if ([string]$dia[0].voice_approval_id -ne $APPROVAL_ID)      { Die 'A6: the placement names another approval' }
  if ([string]$dia[0].voice_association_id -ne $ASSOCIATION_ID){ Die 'A6: the placement names another association' }
  if ([int]$dia[0].line_beat -ne $BEAT -or [int]$dia[0].line_index -ne $LINE_INDEX) { Die 'A6: the placement is on another line' }
  if ([string]$dia[0].anchor_kind -cne $EXPECT_ANCHOR)         { Die "A6: the placement anchor_kind is now '$([string]$dia[0].anchor_kind)', expected '$EXPECT_ANCHOR'" }
  if ([int]$dia[0].anchor_beat -ne $BEAT)                      { Die "A6: the placement anchor_beat is now $([string]$dia[0].anchor_beat), expected $BEAT" }
  if ([int]$dia[0].offset_ms -ne $EXPECT_OFFSET)               { Die "A6: the placement offset_ms is now $([string]$dia[0].offset_ms), expected $EXPECT_OFFSET" }
  Note "   placement            : $($script:ItemId) anchor=$($dia[0].anchor_kind) beat=$($dia[0].anchor_beat) offset_ms=$($dia[0].offset_ms) (unchanged)"
  Rec "A6 PASS scene_clip_id=$($script:ClipId) beat=$BEAT position=0 kind=$CLIP_KIND source_id=$ANGLE_ID duration_ms=$CLIP_MS, no source range"
  Rec "A6 PASS the placement $($script:ItemId) is unchanged: approval=$APPROVAL_ID association=$ASSOCIATION_ID beat=$BEAT line=$LINE_INDEX anchor=$EXPECT_ANCHOR offset_ms=$EXPECT_OFFSET"
  Rec "A6 PASS revision $($script:RevBefore) -> $($script:RevAfter) delta=1 ($($sw.State))"
  Step 'A6 one clip persisted, the placement unchanged, revision +1'

  # --- A5: findings after the write ----------------------------------------
  # The two findings A3 measured must now be GONE, and nothing new may name
  # the clip. This is the decisive server-side evidence that the clip gave the
  # dialogue somewhere to run: `dialogue_beyond_edit` fires on
  # `d.end > timeline.duration` (editTimeline.js:550-551), and with the clip
  # the duration is 3000ms, exactly the end of the dialogue event.
  Head 'A5  GET /episodes/:ep/edit/findings  (after the write)'
  $fi2 = Unwrap (Api 'get' "/episodes/$EPISODE_ID/edit/findings") 'GET /edit/findings (after the write)'
  $fList2 = @(FindingsOf $fi2)
  $codes2 = @(FindingCodes $fi2)
  Rec "A5 findings envelope: ready=$([string]$fi2.ready) blocking=$([string]$fi2.counts.blocking) warning=$([string]$fi2.counts.warning) findings=$($fList2.Count)"
  foreach ($f in $fList2) { Note "   finding: $($f.code) severity=$($f.severity) beat=$($f.beat) line_index=$($f.line_index) ref=$($f.ref)" }
  $beyond2 = @($fList2 | Where-Object { $_.code -eq 'dialogue_beyond_edit' -and [string]$_.ref -eq $PLACEMENT_ID })
  if ($beyond2.Count -ne 0) { Die "A5: dialogue_beyond_edit is STILL blocking for $PLACEMENT_ID (edit_ms=$([string]$beyond2[0].edit_ms) to_ms=$([string]$beyond2[0].to_ms)); the dialogue is still trimmed away and nothing will be heard" }
  $missing2 = @($fList2 | Where-Object { $_.code -eq 'scene_missing' -and [int]$_.beat -eq $BEAT })
  if ($missing2.Count -ne 0) { Die "A5: scene_missing is still raised for beat $BEAT; the clip is not in that beat's timeline" }
  # Nothing may have appeared against the clip or the take.
  $srcMissing = @($fList2 | Where-Object { $_.code -eq 'scene_source_missing' })
  if ($srcMissing.Count -ne 0) { Die "A5: scene_source_missing appeared ($($srcMissing.Count)); the angle behind the clip does not resolve to usable media" }
  if ($codes2 -contains 'dialogue_take_not_current') { Die 'A5: dialogue_take_not_current appeared after the write' }
  if ($codes2 -contains 'dialogue_unplaced')         { Die 'A5: dialogue_unplaced appeared after the write; the placement has gone' }
  $outside2 = @($fList2 | Where-Object { $_.code -eq 'dialogue_outside_beat' -and [string]$_.ref -eq $PLACEMENT_ID })
  Rec "A5 PASS dialogue_beyond_edit cleared for $PLACEMENT_ID; scene_missing cleared for beat $BEAT; no scene_source_missing, no dialogue_take_not_current, no dialogue_unplaced"
  Rec "A5 dialogue_outside_beat for $PLACEMENT_ID : $($outside2.Count) (a warning either way; 0 is expected, because the clip makes beat $BEAT exactly $CLIP_MS ms long)"
  Rec "A5 all findings after the write: $([string]::Join(', ', $codes2))"
  Note "   (the remaining scene_missing findings, one per clip-less beat, are expected on this synthetic episode and are NOT asserted on)"
  Step 'A5 the two blocking findings cleared'

  # --- A8: the server's own mix plan ---------------------------------------
  # Her steps 6 and 7: a 3000ms timeline, a dialogue event covering the
  # expected interval, and the /mix response carrying the dialogue audio
  # event. This is the last server-side gate before the browser, and it is
  # the one that answers "is there anything to hear at all".
  #
  # WHY IT IS DECISIVE. mixPlan cuts every event to [0, timeline.duration]
  # (editTimeline.js:351-363). With duration 0 the dialogue event was trimmed
  # to nothing and mix.dialogue was EMPTY -- which is why the Editor has been
  # silent, and why the play control itself did nothing
  # (usePreviewPlayback.js:150 returns early unless duration > 0). A dialogue
  # event here, spanning 0 to 3000, is the server saying the sound exists.
  Head 'A8  GET /episodes/:ep/edit/mix  (the playback mix)'
  $mx = Unwrap (Api 'get' "/episodes/$EPISODE_ID/edit/mix") 'GET /edit/mix'
  Note "   data keys            : $(Keys $mx)"
  if (-not (HasKey $mx 'mix')) { Die "A8: no 'mix' in the data payload (keys: $(Keys $mx))" }
  $mix = $mx.mix
  if ($null -eq $mix) { Die 'A8: the mix payload is null' }
  Note "   mix keys             : $(Keys $mix)"
  if (-not (HasKey $mix 'duration_ms')) { Die "A8: the mix carries no 'duration_ms' (keys: $(Keys $mix))" }
  if (-not (HasKey $mix 'dialogue'))    { Die "A8: the mix carries no 'dialogue' (keys: $(Keys $mix))" }
  $mixDur = [string]$mix.duration_ms
  [void](NeedInt $mixDur 'mix duration_ms')
  $mdia = @(); if ($null -ne $mix.dialogue) { $mdia = @($mix.dialogue) }
  $mcom = @(); if ($null -ne $mix.commentary) { $mcom = @($mix.commentary) }
  $maud = @(); if ($null -ne $mix.audio) { $maud = @($mix.audio) }
  Note "   duration_ms          : $mixDur"
  Note "   dialogue events      : $($mdia.Count)   commentary: $($mcom.Count)   audio: $($maud.Count)"
  foreach ($e in $mdia) { Note "     dialogue $([string]$e.item_id) $([string]$e.timeline_start_ms)-$([string]$e.timeline_end_ms)ms source $([string]$e.source_start_ms)-$([string]$e.source_end_ms)ms approval=$([string]$e.approval_id)" }
  if ([int]$mixDur -ne $CLIP_MS) { Die "A8: the mix duration_ms is $mixDur, expected $CLIP_MS (the one clip's length)" }
  if ($mdia.Count -ne 1) { Die "A8: expected exactly 1 dialogue event in the mix, found $($mdia.Count). An empty list means the dialogue is still being trimmed away and NOTHING will be heard." }
  $de = $mdia[0]
  Note "   dialogue event keys  : $(Keys $de)"
  if ([string]$de.item_id -ne $PLACEMENT_ID)              { Die "A8: the dialogue event names item $([string]$de.item_id), expected $PLACEMENT_ID" }
  if ([string]$de.approval_id -ne $APPROVAL_ID)           { Die 'A8: the dialogue event names another approval' }
  if ([int]$de.timeline_start_ms -ne 0)                   { Die "A8: the dialogue event starts at $([string]$de.timeline_start_ms)ms, expected 0" }
  if ([int]$de.timeline_end_ms -ne $CLIP_MS)              { Die "A8: the dialogue event ends at $([string]$de.timeline_end_ms)ms, expected $CLIP_MS" }
  if ([string]::IsNullOrWhiteSpace([string]$de.s3_key) -and [string]::IsNullOrWhiteSpace([string]$de.source_asset_id)) {
    Die 'A8: the dialogue event names neither an s3_key nor a source_asset_id, so the browser has no file to fetch'
  }
  if ((Measured $de.source_asset_id) -and [string]$de.source_asset_id -ne $SOURCE_ID) { Die "A8: the dialogue event names source asset $([string]$de.source_asset_id), expected $SOURCE_ID" }
  Rec "A8 PASS mix duration_ms=$mixDur; exactly 1 dialogue event: item=$PLACEMENT_ID approval=$APPROVAL_ID timeline $([string]$de.timeline_start_ms)-$([string]$de.timeline_end_ms)ms source $([string]$de.source_start_ms)-$([string]$de.source_end_ms)ms"
  Rec "A8 mix inventory: dialogue=$($mdia.Count) commentary=$($mcom.Count) audio=$($maud.Count) (commentary and audio are expected to be 0 on this fixture)"
  Step 'A8 the server mix carries the dialogue across 0 to 3000ms'

  # --- A7: nothing consumed the approval ------------------------------------
  Head 'A7  GET /voice-studio/:ep/playable  (after placement)'
  $g2 = TryApi 'get' "/voice-studio/$EPISODE_ID/playable"
  if ($g2.Status -ne 200) { Die "A7: /playable returned $($g2.Status) code=$($g2.Code)" }
  $pl2 = Unwrap $g2.Body 'GET /playable (after placement)'
  $takes2 = @(PlayableTakes $pl2)
  $held2  = @(PlayableHeld $pl2)
  Note "   playable takes: $($takes2.Count)   held: $($held2.Count)"
  foreach ($l in (HeldLines $pl2)) { Note "     held: $l" }
  foreach ($l in (HeldLines $pl2)) { Rec "A7 held: $l" }
  if ($takes2.Count -ne 1) { Die "A7: expected the approval still playable, got $($takes2.Count) (held=$($held2.Count); states printed above)" }
  Rec 'A7 PASS the approval is still current and playable after placement'
  Step 'A7 approval unchanged'

  # ======================================================================
  # OPERATOR STEP -- audible playback in the Episode Editor
  # ======================================================================
  # v11, her "Browser playback" section. The write is done and verified on the
  # server; the only thing a person can do that a request cannot is LISTEN.
  # So this step asks exactly one question that matters and two that tell the
  # failures apart, and it asks them in her words.
  #
  # WHY A NEW TAB, still. voiceStudioApi.js caches the gate answer in a
  # module-level promise, "asked once per page load"; a definite 'off' is
  # cached for the LIFE OF THE BROWSER TAB (only a failed check clears it).
  # The Editor's own reads fire once on mount. A tab that had the app open
  # before this window enabled the gates keeps answering "off" however much
  # the operator navigates. A NEW tab, opened now, is the fix, and it costs
  # nothing.
  Write-Host ''
  Write-Host '================= OPERATOR STEP ==================' -ForegroundColor Green
  Write-Host '  The scene clip is written and the server mix carries the' -ForegroundColor Green
  Write-Host '  dialogue. Everything below is listening, not editing.' -ForegroundColor Green
  Write-Host ''
  Write-Host '  1. Open a NEW browser tab in the SAME normal profile you signed' -ForegroundColor Green
  Write-Host '     in to at the start (see BROWSER PREREQUISITES above) -- do' -ForegroundColor Green
  Write-Host '     NOT reuse a tab that had this app open before the gates were' -ForegroundColor Green
  Write-Host '     enabled a moment ago: that tab has the old "off" answer' -ForegroundColor Green
  Write-Host '     cached. NOT incognito, NOT another browser: those are signed' -ForegroundColor Green
  Write-Host '     out, and a sign-in there will NOT return you to the Editor.' -ForegroundColor Green
  Write-Host "     Go straight to:  $SiteBase/episodes/$EPISODE_ID/editor" -ForegroundColor Green
  Write-Host '  2. Confirm the EDITOR ITSELF loads: the timeline and the left'
  Write-Host '     media panel are on screen. If instead you see "The episode'
  Write-Host '     edit is switched off", or "Episode not found", or an error'
  Write-Host '     card, or you land on a SIGN-IN PAGE or the public landing'
  Write-Host '     page, STOP -- that is the symptom, and the clip is already'
  Write-Host '     written and verified on the server either way.'
  Write-Host '     Note the URL in the address bar before answering: where it'
  Write-Host '     sent you is the evidence, not just that it moved.'
  Write-Host '  3. Beat 1 now holds one 3000ms scene clip, so the timeline has'
  Write-Host '     a length for the first time. THE PICTURE MAY BE BLANK.'
  Write-Host '     The scene still is served from an unsigned URL that returns'
  Write-Host '     403 (recorded as draft section 38.2). A blank or black frame'
  Write-Host '     with audible speech is a PASS. Do not read it as an audio'
  Write-Host '     fault, and do not replace or re-upload the image.'
  Write-Host '  4. Put the playhead at the START of the timeline and press'
  Write-Host '     play. The clip is three seconds long, so listen for three'
  Write-Host "     seconds. The words are:  `"$EXPECT_WORDS`""
  Write-Host '  5. If you hear nothing AND the browser console shows a 403 or'
  Write-Host '     an expired-signature error on the AUDIO file, the signed URL'
  Write-Host '     (15 minutes) has run out. Reload the Editor tab to get a'
  Write-Host '     fresh one and play again. That is the only permitted'
  Write-Host '     remedy: do NOT generate, replace or re-upload any media,'
  Write-Host '     and do NOT press Save Draft at any point.'
  Write-Host '=================================================' -ForegroundColor Green
  Write-Host ''
  Rec "operator step presented: $SiteBase/episodes/$EPISODE_ID/editor (new tab, same ADMIN profile); blank frame documented as draft section 38.2; reload permitted for an expired signed URL; Save Draft forbidden"

  $loaded = AskYN 'Did the EDITOR load (timeline and left media panel on screen)? (y/n)' 3
  if ($loaded -cne 'y') {
    $where = Read-Host 'What was on screen, and what URL is in the address bar? (one line)'
    Rec "operator: the Editor did not load. Symptom: $(Scrub $where)"
    Die "the Editor did not load for the operator; symptom recorded: $(Scrub $where)"
  }
  Rec 'operator: the Editor loaded in a new tab'

  # Her three distinguished outcomes, asked in the order that tells them
  # apart. The TRANSPORT question comes first, because "no sound" and "no
  # playhead" are different faults with different causes, and asking about
  # sound first would conflate them.
  $moved = AskYN 'When you pressed play, did the PLAYHEAD advance along the timeline? (y/n)' 3
  if ($moved -cne 'y') {
    $sym = Read-Host 'What did the play control do, and what did the playhead do? (one line)'
    Rec "operator: FAIL, transport. The playhead did not advance. Symptom: $(Scrub $sym)"
    Rec 'operator: this is the TRANSPORT symptom, not the audio symptom: the timeline did not run at all'
    Die "FAIL (transport): the playhead did not advance; symptom recorded: $(Scrub $sym). The scene clip IS written and the server mix IS correct; this is a player fault."
  }
  Rec 'operator: the playhead advanced: the transport runs'

  $heard = AskYN "Was `"$EXPECT_WORDS`" AUDIBLE during those three seconds? (y/n)" 3
  if ($heard -cne 'y') {
    # One reload is permitted and is not a retry of the write: it fetches a
    # fresh signed URL through the Editor's own onFailed/reloadAll path. The
    # answer is asked again ONCE, and only once.
    Write-Host '   No sound. Reload the Editor tab once (that re-signs the audio URL) and play again.' -ForegroundColor Yellow
    $again = AskYN 'After ONE reload and one more play, was it audible? (y/n)' 3
    if ($again -cne 'y') {
      $sym = Read-Host 'What does the browser console show for the audio request, and what did you hear? (one line)'
      Rec "operator: FAIL, audio. The playhead advanced but nothing was audible, before and after one reload. Symptom: $(Scrub $sym)"
      Rec 'operator: this is the AUDIO symptom, not the transport symptom: the timeline ran and no sound came out'
      Die "FAIL (audio): the playhead advanced but `"$EXPECT_WORDS`" was not audible after one reload; symptom recorded: $(Scrub $sym). The scene clip IS written and the server mix IS correct."
    }
    Rec 'operator: audible after ONE permitted reload for a fresh signed URL (no media generated or replaced)'
  }
  else {
    Rec 'operator: audible on the first play, no reload needed'
  }
  $blank = AskYN 'For the record only: was the picture blank or black? (y/n)' 3
  Rec "operator: picture blank or black = $blank (documented as draft section 38.2; it does not affect the audio verdict either way)"
  $script:AudibleConfirmed = $true
  Rec "operator: PASS -- `"$EXPECT_WORDS`" was audible in the Episode Editor with the 3000ms scene clip in place"
  Step 'operator confirmed audible playback'

  Write-Host "`n  E1 OBSERVATIONS COMPLETE." -ForegroundColor Green
}
finally {
  # ==========================================================================
  # RESTORATION -- runs on EVERY exit: pass, stop condition, abort, throw
  # ==========================================================================
  Write-Host ''
  Write-Host '################ RESTORATION (unconditional) ################' -ForegroundColor Magenta
  $disabled = $false; $healthy = $false

  # Driven by FlagAttempted, not FlagOn: if the enable command was sent and
  # its response was lost, the gate may be open while FlagOn is false. The
  # two-step chain already covers the uncertain case -- restore2.sh asserts a
  # pre-state and fails closed if it does not hold, and stageA-restore.sh is
  # unconditional and idempotent, confirming DISABLED whether or not the gate
  # was ever actually on.
  if ($script:FlagAttempted) {
    if (-not $script:FlagOn) {
      Write-Host '   the enable command was SENT but both gates were not confirmed open.' -ForegroundColor Yellow
      Write-Host "   confirmed: VOICE_STUDIO=$($script:FlagVsOn) EPISODE_EDIT=$($script:FlagEeOn)" -ForegroundColor Yellow
      Write-Host '   EITHER may be open, including one this run never confirmed.' -ForegroundColor Yellow
      Write-Host '   rolling BOTH back anyway -- a lost response is not proof of no effect.' -ForegroundColor Yellow
    }
    $script:ApiRestartsMax++
    [void]$script:RestartWhy.Add('restore2.sh: writes dev.env and restarts episode-api (<=1)')
    $r1 = SsmSafe 'restore2.sh (fail-closed, pre-state asserted)' $RESTORE_CMD
    if ($r1.Out -match 'RESTORE2-RESULT=(DISABLED-CONFIRMED|NOT-CONFIRMED-INVESTIGATE)') {
      $script:ApiRestartsMin++
      $script:RestartWhy[$script:RestartWhy.Count - 1] = 'restore2.sh: restarted episode-api (confirmed, 1)'
    }
    elseif ($r1.Out -match 'RESTORE2-RESULT=ABORTED-NO-CHANGE') {
      $script:ApiRestartsMax--
      $script:RestartWhy[$script:RestartWhy.Count - 1] = 'restore2.sh: fail-closed abort before any change (0)'
    }
    if ($r1.Code -eq 0 -and $r1.Out -match 'RESTORE2-RESULT=DISABLED-CONFIRMED') { $disabled = $true }
    if (-not $disabled) {
      Write-Host '   restore2.sh did not confirm; falling back to the unconditional rollback' -ForegroundColor Yellow
      $script:ApiRestartsMax++
      [void]$script:RestartWhy.Add('stageA-restore.sh: writes dev.env and restarts episode-api (<=1)')
      $r2 = SsmSafe 'stageA-restore.sh (unconditional fallback)' $UNCOND_CMD
      if ($r2.Out -match 'RESTORE2-RESULT=(DISABLED-CONFIRMED|NOT-CONFIRMED-INVESTIGATE)') {
        $script:ApiRestartsMin++
        $script:RestartWhy[$script:RestartWhy.Count - 1] = 'stageA-restore.sh: restarted episode-api (confirmed, 1)'
      }
      elseif ($r2.Out -match 'RESTORE2-RESULT=ABORTED-NO-CHANGE') {
        $script:ApiRestartsMax--
        $script:RestartWhy[$script:RestartWhy.Count - 1] = 'stageA-restore.sh: aborted before any change (0)'
      }
      if ($r2.Code -eq 0 -and $r2.Out -match 'RESTORE2-RESULT=DISABLED-CONFIRMED') { $disabled = $true }
    }
  }
  else {
    Write-Host '   the enable command was never sent in this run: nothing to roll back.' -ForegroundColor DarkGray
    Write-Host '   the gate state is still VERIFIED below rather than assumed.' -ForegroundColor DarkGray
  }

  # Independent verification, whether or not a payload ran.
  $VERIFY = @'
set -u
U=ubuntu
PROBE=00000000-0000-4000-8000-000000000000
as() { sudo -u "$U" -H bash -lc "$1"; }
code() { curl -s -m 15 -o /tmp/e1v.body -w '%{http_code}' "$1"; }
errcode() { python3 -c 'import json
try: print(json.load(open("/tmp/e1v.body")).get("code") or "-")
except Exception: print("-")'; }
E=/home/ubuntu/.config/episode-dev/dev.env
AE=/home/ubuntu/.config/episode-dev/app.env
echo "   dev.env VOICE_STUDIO lines: $(grep -c '^VOICE_STUDIO=' "$E")"
echo "   dev.env EPISODE_EDIT lines: $(grep -c '^EPISODE_EDIT=' "$E")"
echo "   dev.env VOICE_FROM_FOOTAGE lines: $(grep -c '^VOICE_FROM_FOOTAGE=' "$E")"
echo "   dev.env GENERATION_WORKER_ENABLED lines: $(grep -c '^GENERATION_WORKER_ENABLED=' "$E")"
echo "AFTER-DEV-VS|$(grep -c '^VOICE_STUDIO=' "$E")"
echo "AFTER-DEV-EE|$(grep -c '^EPISODE_EDIT=' "$E")"
echo "AFTER-APP-VS|$(grep -c '^VOICE_STUDIO=' "$AE")"
echo "AFTER-APP-EE|$(grep -c '^EPISODE_EDIT=' "$AE")"
echo "DEVENV-STAT|$(stat -c '%U:%G|%a' "$E")"
echo "DEVENV-LINES|$(wc -l < "$E")"
echo "DEVENV-FP|$(grep -v '^VOICE_STUDIO=' "$E" | grep -v '^EPISODE_EDIT=' | sha256sum | cut -d' ' -f1)"
# Requirements 2 and 3 after the window: the retained artefacts are still here.
echo "AFTER-BACKUP-RETAINED|$(test -e /home/ubuntu/.config/episode-dev/__RETAINED_BACKUP__ && echo yes || echo no)"
echo "AFTER-FAILSAFE-RETAINED|$(test -e __RETAINED_FAILSAFE__ && echo yes || echo no)"
echo "   /health: $(code http://127.0.0.1:3002/health) $(python3 -c 'import json;d=json.load(open("/tmp/e1v.body"));print(d.get("status"),d.get("database"))' 2>/dev/null)"
as 'pm2 jlist' | python3 -c 'import json,sys
for a in json.load(sys.stdin): print("PM2INV|%s|%s|%s" % (a["name"], a["pm2_env"]["status"], a["pm2_env"]["restart_time"]))'
VW=$(as 'pm2 jlist' | python3 -c 'import json,sys
print(sum(1 for a in json.load(sys.stdin) if a["name"]=="episode-voice-worker" and a["pm2_env"]["status"]=="online"))')
echo "VOICEWORKER-ONLINE|$VW"
WD=$(as "pm2 logs episode-worker --nostream --lines 200 --raw 2>/dev/null" | grep -c 'Generation worker is disabled')
echo "WORKER-SAYS-DISABLED|$WD"
GS=$(code "http://127.0.0.1:3002/api/v1/voice-studio/$PROBE/studio"); GC=$(errcode)
echo "   /studio no token: $GS $GC"
echo "AFTER-VS|$GS|$GC"
ES=$(code "http://127.0.0.1:3002/api/v1/episodes/$PROBE/edit"); EC=$(errcode)
echo "   /edit no token:   $ES $EC"
echo "AFTER-EE|$ES|$EC"
if test "$GS" = 404 -a "$GC" = VOICE_STUDIO_OFF; then echo VERIFY-GATE=DISABLED-CONFIRMED; else echo VERIFY-GATE=NOT-CONFIRMED-INVESTIGATE; fi
if test "$ES" = 404 -a "$EC" = EPISODE_EDIT_OFF; then echo VERIFY-GATE-EE=DISABLED-CONFIRMED; else echo VERIFY-GATE-EE=NOT-CONFIRMED-INVESTIGATE; fi
# Exact unit names, one count each. 'd5b-e1-twogate-failsafe' does not
# contain 'd5b-e1-failsafe', so a grep for the one-gate name counts 0 for this
# window's timer. Corrected 2026-12-08 on independent review.
TWO=$(systemctl list-timers --all --no-pager 2>/dev/null | grep -c '__FAILSAFE_UNIT__\.timer')
RET=$(systemctl list-timers --all --no-pager 2>/dev/null | grep -c '__RETAINED_UNIT__\.timer')
PRB=$(systemctl list-timers --all --no-pager 2>/dev/null | grep -c 'd5b-e1-probe')
TWOA=$(systemctl is-active '__FAILSAFE_UNIT__.timer' 2>/dev/null || true)
echo "   two-gate failsafe timer (__FAILSAFE_UNIT__.timer) still listed: $TWO   is-active: $TWOA"
echo "   retained one-gate timer (__RETAINED_UNIT__.timer) listed:       $RET"
echo "   probe units still armed:                                        $PRB"
echo "VERIFY-TIMER-TWOGATE|$TWO"
echo "VERIFY-TIMER-TWOGATE-ACTIVE|$TWOA"
echo "VERIFY-TIMER-RETAINED|$RET"
echo "VERIFY-TIMER-PROBE|$PRB"
rm -f /tmp/e1v.body
echo VERIFY-DONE
'@
  $VERIFY = $VERIFY.Replace('__RETAINED_BACKUP__', $RETAINED_BACKUP).Replace('__RETAINED_FAILSAFE__', $RETAINED_FAILSAFE).Replace('__FAILSAFE_UNIT__', $UNIT_FAILSAFE).Replace('__RETAINED_UNIT__', $RETAINED_UNIT)
  # A placeholder that survives substitution would make the timer grep match a
  # literal '__FAILSAFE_UNIT__.timer' and silently count 0 -- the same class of
  # defect as the hardcoded one-gate name. This is a hard stop, not a warning.
  if ($VERIFY -match '__RETAINED_BACKUP__|__RETAINED_FAILSAFE__|__FAILSAFE_UNIT__|__RETAINED_UNIT__') {
    Die 'the verification payload did not expand its artefact or unit names; its timer and backup checks would be meaningless'
  }
  $v = SsmSafe 'verify: BOTH gates disabled, inventory preserved, flags off, API healthy' $VERIFY

  # The verification script's own completion marker. v6 emitted it and never
  # read it. A run that died partway already fails each assertion below, so
  # this does not change the verdict -- but it distinguishes "verified, and
  # something is wrong" from "the verification did not finish", which are
  # different operational conditions.
  $verifyRan = ($v.Out -match 'VERIFY-DONE')
  if (-not $verifyRan) {
    Write-Host '   *** the verification script did not run to completion.' -ForegroundColor Red
    Write-Host '   *** every assertion below is therefore UNCONFIRMED, not false.' -ForegroundColor Red
  }

  # --- A1 the gate, unauthenticated: 404 AND the code -----------------------
  $gateUnauth = ($verifyRan -and ($v.Out -match 'VERIFY-GATE=DISABLED-CONFIRMED'))

  # --- A2 the gate, authenticated ADMIN, on the route E1 used: 404 AND code -
  # Required whenever the gate was actually enabled. When it never was, there
  # is no token and no enablement to undo, so it is not applicable.
  # Requirement 7, after restoration: BOTH routes as an authenticated ADMIN,
  # each judged on its own status AND its own code.
  $gateAdminTxt = 'NOT APPLICABLE (the enable command was never sent)'
  $gateAdminOk  = (-not $script:FlagAttempted)
  $adminVs = $null; $adminVsCode = $null; $adminEe = $null; $adminEeCode = $null
  if ($script:H) {
    $g3  = TryApi 'get' "/voice-studio/$EPISODE_ID/playable"
    $g3e = TryApi 'get' "/episodes/$EPISODE_ID/edit"
    $adminVs = $g3.Status;  $adminVsCode = $g3.Code
    $adminEe = $g3e.Status; $adminEeCode = $g3e.Code
    $av = RouteVerdict 'after-restore' $adminVs $adminVsCode $adminEe $adminEeCode
    $gateAdminTxt = "VS HTTP $($g3.Status) code=$($g3.Code); EE HTTP $($g3e.Status) code=$($g3e.Code) -- $($av.State)"
    $gateAdminOk  = [bool]$av.Ok
  }
  elseif ($script:FlagAttempted) { $gateAdminTxt = 'NOT CHECKED but the enable command WAS sent -- treat as unverified'; $gateAdminOk = $false }

  # --- A2b the AUTHORITATIVE evidence: both routes, as served -------------
  # The running API is judged by what it SERVES, not by what its environment
  # block contains. The unauthenticated 404 + gate code on each route is the
  # authoritative evidence that the restored setting is in force; the ADMIN
  # read of each route is the second, independent confirmation; the
  # /proc/<pid>/environ read inside the payload CORROBORATES and never
  # substitutes. A /proc read showing the flag gone while a route still
  # answered 200 would mean the process had not reloaded -- so the routes are
  # what the verdict turns on.
  # One source per fact: $gateUnauth above already measures the Voice Studio
  # route. Matching the same marker twice is how two variables drift apart.
  $httpVsRestored = $gateUnauth
  $httpEeRestored = ($verifyRan -and ($v.Out -match 'VERIFY-GATE-EE=DISABLED-CONFIRMED'))
  $procVs = Grab1 $v.Out 'PROC-VS\|([^|\r\n]*)'
  $procEe = Grab1 $v.Out 'PROC-EE\|([^|\r\n]*)'
  # Requirement 3: /proc is INFORMATIONAL in every recovery path. src/app.js:9
  # calls require('dotenv').config(), so a flag set in dev.env is loaded into
  # process.env at runtime and NEVER appears in /proc/<pid>/environ, which
  # records only the exec-time environment. $procCorroborates is therefore
  # structurally always $true for a dotenv-loaded flag: it can corroborate but
  # it can never fail, and it carries NO weight in $restored or any verdict.
  # The authoritative restoration evidence is the per-gate HTTP checks.
  $procCorroborates = ([string]::IsNullOrEmpty([string]$procVs) -and [string]::IsNullOrEmpty([string]$procEe))

  # --- A3 the two flags are off, and dev.env is otherwise byte-identical ----
  $flagsOff = (($v.Out -match 'dev\.env VOICE_STUDIO lines: 0') -and
               ($v.Out -match 'dev\.env EPISODE_EDIT lines: 0') -and
               ($v.Out -match 'VOICE_FROM_FOOTAGE lines: 0') -and
               ($v.Out -match 'GENERATION_WORKER_ENABLED lines: 0'))
  # The whole restoration, as one verdict over the measured values.
  $rv = RestoreVerdict ($(if ($script:FlagAttempted) { 'yes' } else { 'no' })) `
          (Grab1 $v.Out 'AFTER-VS\|(\d+)\|') (Grab1 $v.Out 'AFTER-VS\|\d+\|([A-Z_-]+)') `
          (Grab1 $v.Out 'AFTER-EE\|(\d+)\|') (Grab1 $v.Out 'AFTER-EE\|\d+\|([A-Z_-]+)') `
          (Grab1 $v.Out 'AFTER-DEV-VS\|(\d+)') (Grab1 $v.Out 'AFTER-DEV-EE\|(\d+)') `
          (Grab1 $v.Out 'DEVENV-FP\|([0-9a-f]{64})') $script:DevEnvFp `
          (Grab1 $v.Out 'DEVENV-STAT\|([^|\s]+\|[0-7]{3,4})') $script:DevEnvStat `
          (Grab1 $v.Out 'DEVENV-LINES\|(\d+)') $script:DevEnvLines
  $retainedKept = ((Grab1 $v.Out 'AFTER-BACKUP-RETAINED\|(\w+)') -eq 'yes') -and
                  ((Grab1 $v.Out 'AFTER-FAILSAFE-RETAINED\|(\w+)') -eq 'yes')
  $statAfter  = Grab1 $v.Out 'DEVENV-STAT\|([^|\s]+\|[0-7]{3,4})'
  $linesAfter = Grab1 $v.Out 'DEVENV-LINES\|(\d+)'
  $fpAfter    = Grab1 $v.Out 'DEVENV-FP\|([0-9a-f]{64})'
  $devEnvIntact = (($statAfter -eq $script:DevEnvStat) -and ($linesAfter -eq $script:DevEnvLines) -and ($fpAfter -eq $script:DevEnvFp))

  # --- A4 episode-api healthy ----------------------------------------------
  $healthy = ($v.Out -match '/health: 200')

  # --- A5 the process inventory is PRESERVED, not emptied -------------------
  # episode-worker is the general-purpose worker: window 5 found it online and
  # it must still be online, with its restart count UNCHANGED, because nothing
  # here may stop, start or restart it. Only episode-api may have restarted,
  # and at most twice (stageA.sh once, the restore once).
  $pmAfter = ParsePm2 $v.Out
  $invNotes = New-Object System.Collections.ArrayList
  $invPreserved = $true
  if ($pmAfter.Count -lt 1) { $invPreserved = $false; [void]$invNotes.Add('the inventory could not be read') }
  foreach ($k in ($script:PmBefore.Keys | Sort-Object)) {
    if (-not $pmAfter.ContainsKey($k)) { $invPreserved = $false; [void]$invNotes.Add("$k DISAPPEARED"); continue }
    $b = $script:PmBefore[$k]; $a = $pmAfter[$k]
    if ($a.Status -ne $b.Status) { $invPreserved = $false; [void]$invNotes.Add("$k status $($b.Status) -> $($a.Status)") }
    if ($k -eq 'episode-api') {
      $d = $a.Restarts - $b.Restarts
      $lo = $script:ApiRestartsMin; $hi = $script:ApiRestartsMax
      if ($lo -lt 0) { $lo = 0 }
      if ($hi -lt $lo) { $hi = $lo }
      if ($d -lt $lo -or $d -gt $hi) {
        $invPreserved = $false
        [void]$invNotes.Add("episode-api restarts moved by $d, UNEXPLAINED (this window accounts for $lo..$hi)")
      }
      else { [void]$invNotes.Add("episode-api restarts +$d, accounted for (window accounts for $lo..$hi)") }
      foreach ($w in $script:RestartWhy) { [void]$invNotes.Add("  restart account: $w") }
      if ($script:RestartWhy.Count -eq 0) { [void]$invNotes.Add('  restart account: this window sent nothing that restarts episode-api') }
    }
    elseif ($a.Restarts -ne $b.Restarts) {
      $invPreserved = $false
      [void]$invNotes.Add("$k restarts $($b.Restarts) -> $($a.Restarts): this window must not restart it")
    }
  }
  foreach ($k in ($pmAfter.Keys | Sort-Object)) {
    if (-not $script:PmBefore.ContainsKey($k)) { $invPreserved = $false; [void]$invNotes.Add("$k APPEARED: this window starts no process") }
  }

  # --- A6 the voice-generation worker is still absent or offline ------------
  $vwAfter = Grab1 $v.Out 'VOICEWORKER-ONLINE\|(\d+)'
  $voiceWorkerOff = ($null -ne $vwAfter -and [int]$vwAfter -eq 0)
  $wdAfter = Grab1 $v.Out 'WORKER-SAYS-DISABLED\|(\d+)'
  $genDisabled = ($null -ne $wdAfter -and [int]$wdAfter -ge 1)

  # Both unauthenticated routes must confirm, not just Voice Studio's, and
  # both are REQUIRED -- a /proc read cannot stand in for either.
  $gateUnauthEe = $httpEeRestored
  $disabled = ($httpVsRestored -and $httpEeRestored -and $gateAdminOk)

  Write-Host ''
  Write-Host '   --- restoration assertions ---'
  Write-Host "   restoration verdict                                   : $($rv.State) -- $($rv.Why)"
  Write-Host "   retained E1 backup and failsafe still present          : $retainedKept"
  Write-Host "   gate disabled, unauth /studio = 404 + VOICE_STUDIO_OFF : $gateUnauth"
  Write-Host "   Episode Editor gate disabled, unauth /edit             : $gateUnauthEe"
  Write-Host "   AUTHORITATIVE: both routes as served (unauth + ADMIN)  : $($gateUnauth -and $gateUnauthEe -and $gateAdminOk)"
  Write-Host "   informational only: /proc env empty for both flags     : $procCorroborates  (VS='$procVs' EE='$procEe')"
  Write-Host "     (dotenv loads dev.env at runtime, so /proc cannot show either flag: this line cannot fail)" -ForegroundColor DarkGray
  if (($gateUnauth -and $gateUnauthEe) -and -not $procCorroborates) {
    Write-Host '   NOTE: the routes refuse but a /proc value is non-empty -- investigate, the routes govern' -ForegroundColor Yellow
  }
  if ($procCorroborates -and -not ($gateUnauth -and $gateUnauthEe)) {
    Write-Host '   *** /proc looks clean but a ROUTE did not confirm. The routes govern: NOT restored.' -ForegroundColor Red
  }
  Write-Host "   both gates disabled as ADMIN                           : $gateAdminTxt  -> $gateAdminOk"
  Write-Host "   VOICE_STUDIO / VOICE_FROM_FOOTAGE / GENERATION_WORKER off: $flagsOff"
  Write-Host "   dev.env unchanged apart from the flag line             : $devEnvIntact"
  Write-Host "     owner/mode  $($script:DevEnvStat) -> $statAfter"
  Write-Host "     line count  $($script:DevEnvLines) -> $linesAfter"
  Write-Host "     fingerprint $($script:DevEnvFp)"
  Write-Host "              -> $fpAfter"
  Write-Host "   episode-api healthy                                   : $healthy"
  Write-Host "   process inventory preserved                           : $invPreserved"
  foreach ($n in $invNotes) { Write-Host "     $n" }
  Write-Host "   episode-voice-worker absent or offline                 : $voiceWorkerOff"
  Write-Host "   episode-worker still reports generation disabled       : $genDisabled"
  # Same shape as CLEAR-DONE on a smaller scale: v6 printed this line only
  # when the measurement said 0 and printed NOTHING otherwise, so a probe
  # left armed showed up as silence. Report the measured value either way.
  $probeLeft = Grab1 $v.Out 'VERIFY-TIMER-PROBE\|(\d+)'
  if ($null -eq $probeLeft) { Write-Host '   probe units collected, failsafe unaffected             : NOT MEASURED' -ForegroundColor Yellow }
  elseif ([int]$probeLeft -eq 0) { Write-Host '   probe units collected, failsafe unaffected             : True' }
  else { Write-Host "   probe units collected, failsafe unaffected             : False -- $probeLeft still armed" -ForegroundColor Red }

  # --- clear the timer ONLY if every assertion above is confirmed ----------
  # Driven by TimerAttempted for the same reason: an arm command whose
  # response was lost leaves a timer on the box that v5 would never have
  # mentioned, and would have reported no residual timer while one was live.
  if ($script:TimerAttempted) {
    if (-not $script:TimerArmed) {
      Write-Host '   the arm command was SENT but not confirmed: a timer may be live.' -ForegroundColor Yellow
    }
    if ($disabled -and $flagsOff -and $devEnvIntact -and $healthy -and $invPreserved -and $voiceWorkerOff -and $genDisabled -and $rv.Ok -and $retainedKept) {
      # v6 piped systemctl into head, so `|| true` applied to HEAD, not to
      # systemctl: the stop's own exit status was never observable. It then
      # printed CLEAR-DONE unconditionally, and the caller read that marker
      # as proof the failsafe was cleared. It proved only that the script
      # reached its last line. The stop is now run unpiped so $? is its own,
      # and CLEAR-DONE is emitted only after the exact unit is measured to be
      # inactive, unlisted and holding no future activation. Only THIS
      # window's unit is named -- __UNIT__ is substituted with $UNIT_FAILSAFE
      # below, so the retained one-gate unit is never referenced here. The
      # comment used to name d5b-e1-failsafe, which was wrong for a two-gate
      # window; corrected 2026-12-08 on independent review.
      $CLEAR = @'
set -u
U=__UNIT__
SOUT=$(systemctl stop "$U.timer" 2>&1); SRC=$?
echo "CLEAR-STOP-RC|$SRC"
printf '%s\n' "$SOUT" | head -2 | sed 's/^/   stop: /'
# Each query's own exit status is captured and evaluated. v7 ran these with
# `|| true`, so a query that FAILED produced an empty string with status 0,
# and an empty string was then read as "nothing pending". A failed query and
# a verified absence of pending activation are different facts. grep -c also
# hid a failed list-timers: no input prints 0, which read as "not armed", so
# systemctl's status is captured before grep sees the output.
LS=$(systemctl show "$U.timer" -p LoadState --value 2>/dev/null); LSRC=$?
TA=$(systemctl is-active "$U.timer" 2>/dev/null); TARC=$?
SA=$(systemctl is-active "$U.service" 2>/dev/null); SARC=$?
NM=$(systemctl show "$U.timer" -p NextElapseUSecMonotonic --value 2>/dev/null); NMRC=$?
NR=$(systemctl show "$U.timer" -p NextElapseUSecRealtime --value 2>/dev/null); NRRC=$?
TL=$(systemctl list-timers --no-pager 2>/dev/null); TLRC=$?
AC=$(printf '%s\n' "$TL" | grep -c "$U" || true)
echo "CLEAR-LOADSTATE|$LS|rc=$LSRC"
echo "CLEAR-TIMER-ACTIVE|$TA|rc=$TARC"
echo "CLEAR-SERVICE-ACTIVE|$SA|rc=$SARC"
echo "CLEAR-NEXT-MONO|$NM|rc=$NMRC"
echo "CLEAR-NEXT-REAL|$NR|rc=$NRRC"
echo "CLEAR-ARMED-COUNT|$AC|rc=$TLRC"
OK=1
# A stop that returns nonzero because the transient unit has already been
# collected is not a failure: --collect removes it once it has run, and
# then LoadState is not-found and there is nothing left to fire. Any other
# nonzero status is a failure.
# The already-collected transient unit stays permitted, but only on a
# SUCCESSFUL LoadState query that actually reported not-found.
if test "$LSRC" != 0; then OK=0; echo "CLEAR-WHY|the LoadState query failed (rc $LSRC): the unit state is unknown"; fi
case "$LS" in
  loaded|not-found|masked|error|bad-setting|stub) : ;;
  *) OK=0; echo "CLEAR-WHY|LoadState is unreadable ('$LS', rc $LSRC): ambiguous";;
esac
if test "$SRC" != 0; then
  if test "$LSRC" = 0 -a "$LS" = not-found; then :
  else OK=0; echo "CLEAR-WHY|stop returned $SRC and the unit was not verified absent (LoadState '$LS', rc $LSRC)"; fi
fi
# is-active returns nonzero when a unit is simply inactive, which is normal
# here, so it is judged on the state it NAMES. An empty or unrecognised
# answer means the query did not work and the state is unknown.
case "$TA" in
  active|activating|reloading|deactivating) OK=0; echo "CLEAR-WHY|the timer is $TA";;
  inactive|failed|unknown) : ;;
  *) OK=0; echo "CLEAR-WHY|the timer state is unreadable ('$TA', rc $TARC): ambiguous";;
esac
case "$SA" in
  active|activating|reloading|deactivating) OK=0; echo "CLEAR-WHY|the service is $SA";;
  inactive|failed|unknown) : ;;
  *) OK=0; echo "CLEAR-WHY|the service state is unreadable ('$SA', rc $SARC): ambiguous";;
esac
if test "$TLRC" != 0; then OK=0; echo "CLEAR-WHY|the armed-timer listing failed (rc $TLRC): cannot tell whether it is armed"; fi
if test "$AC" != 0; then OK=0; echo "CLEAR-WHY|the unit is still listed among armed timers ($AC)"; fi
if test "$NMRC" != 0; then OK=0; echo "CLEAR-WHY|the monotonic next-elapse query failed (rc $NMRC): ambiguous"; fi
case "$NM" in
  0|n/a|infinity) : ;;
  '') if test "$LS" != not-found; then OK=0; echo "CLEAR-WHY|the monotonic next-elapse is empty while the unit is loaded ('$LS'): ambiguous"; fi ;;
  *) OK=0; echo "CLEAR-WHY|a monotonic activation is still pending ($NM)";;
esac
if test "$NRRC" != 0; then OK=0; echo "CLEAR-WHY|the realtime next-elapse query failed (rc $NRRC): ambiguous"; fi
case "$NR" in
  0|n/a|infinity) : ;;
  '') if test "$LS" != not-found; then OK=0; echo "CLEAR-WHY|the realtime next-elapse is empty while the unit is loaded ('$LS'): ambiguous"; fi ;;
  *) OK=0; echo "CLEAR-WHY|a realtime activation is still pending ($NR)";;
esac
if test "$OK" = 1; then
  systemctl reset-failed "$U.timer" "$U.service" >/dev/null 2>&1 || true
  echo "   retained file: $(ls -l __PATH__ 2>&1 | head -1)"
  echo CLEAR-DONE
else
  echo CLEAR-NOT-CONFIRMED
fi
'@
      $CLEAR = $CLEAR.Replace('__UNIT__', $UNIT_FAILSAFE).Replace('__PATH__', $FAILSAFE_PATH)
      $c = SsmSafe 'clear the failsafe (every restoration assertion passed)' $CLEAR

      # The caller does not take CLEAR-DONE on trust either: it re-reads the
      # measured values the box reported and requires them to agree.
      $cStopRc = Grab1 $c.Out 'CLEAR-STOP-RC\|(-?\d+)'
      $cLoad   = Grab1 $c.Out 'CLEAR-LOADSTATE\|([^|\r\n]*)\|rc='
      $cTimer  = Grab1 $c.Out 'CLEAR-TIMER-ACTIVE\|([^|\r\n]*)\|rc='
      $cSvc    = Grab1 $c.Out 'CLEAR-SERVICE-ACTIVE\|([^|\r\n]*)\|rc='
      $cArmed  = Grab1 $c.Out 'CLEAR-ARMED-COUNT\|(\d+)\|rc='
      $cArmedRc = Grab1 $c.Out 'CLEAR-ARMED-COUNT\|\d+\|rc=(\d+)'
      $cLoadRc  = Grab1 $c.Out 'CLEAR-LOADSTATE\|[^|\r\n]*\|rc=(\d+)'
      # Only a state the query actually NAMED counts as not-live. An empty or
      # unrecognised answer is not evidence of an inactive unit.
      $deadStates = '^(inactive|failed|unknown)$'
      $cleared = (($c.Out -match 'CLEAR-DONE') -and
                  ($c.Out -notmatch 'CLEAR-NOT-CONFIRMED') -and
                  ($null -ne $cArmed) -and ([int]$cArmed -eq 0) -and
                  ($cArmedRc -eq '0') -and ($cLoadRc -eq '0') -and
                  ($null -ne $cTimer) -and ($cTimer -match $deadStates) -and
                  ($null -ne $cSvc)   -and ($cSvc   -match $deadStates) -and
                  (($cStopRc -eq '0') -or ($cLoad -eq 'not-found')))
      Write-Host "   clear: stop rc=$cStopRc loadstate=$cLoad (rc $cLoadRc) timer=$cTimer service=$cSvc armed=$cArmed (rc $cArmedRc)"
      foreach ($w in ([regex]::Matches([string]$c.Out, 'CLEAR-WHY\|([^\r\n]+)'))) {
        Write-Host "     $($w.Groups[1].Value)" -ForegroundColor Red
      }
      if ($cleared) { Write-Host '   failsafe cleared and verified inactive with no pending activation.' -ForegroundColor Green }
      else {
        Write-Host ''
        Write-Host '   *** THE FAILSAFE CLEAR IS NOT CONFIRMED.' -ForegroundColor Red
        Write-Host '   *** The timer may still be armed and may fire later.' -ForegroundColor Red
        Write-Host "   *** Check by hand:  systemctl list-timers --no-pager | grep $UNIT_FAILSAFE" -ForegroundColor Red
        Write-Host "   ***                 systemctl is-active $UNIT_FAILSAFE.timer" -ForegroundColor Red
        Write-Host '   *** Treat this as an UNRESOLVED OPERATIONAL CONDITION.' -ForegroundColor Red
        Write-Host '   *** (The gate itself was verified disabled above; this is the timer.)' -ForegroundColor Red
      }
    }
    else {
      Write-Host ''
      Write-Host '   *** THE FAILSAFE IS LEFT ARMED ON PURPOSE.' -ForegroundColor Red
      Write-Host '   *** One or more restoration assertions did not pass.' -ForegroundColor Red
      Write-Host '   *** Treat the disabled gate as UNVERIFIED and this as an' -ForegroundColor Red
      Write-Host '   *** UNRESOLVED INCIDENT until confirmed by hand.' -ForegroundColor Red
    }
  }

  # --- final record --------------------------------------------------------
  Write-Host ''
  Write-Host '################ E1 FINAL REPORT ################' -ForegroundColor Magenta
  Write-Host "   last step reached      : $($script:LastOk)"
  # Measured against the exact two-gate unit, not a substring of it.
  $fsLeft   = Grab1 $v.Out 'VERIFY-TIMER-TWOGATE\|(\d+)'
  $fsActive = Grab1 $v.Out 'VERIFY-TIMER-TWOGATE-ACTIVE\|([^|\r\n]*)'
  $fsRet    = Grab1 $v.Out 'VERIFY-TIMER-RETAINED\|(\d+)'
  if ($null -eq $fsLeft)   { $fsLeft   = '(not measured)' }
  if ($null -eq $fsRet)    { $fsRet    = '(not measured)' }
  if ([string]::IsNullOrEmpty([string]$fsActive)) { $fsActive = '(not measured)' }
  Write-Host "   enable command sent    : $($script:FlagAttempted)"
  Write-Host "   BOTH gates CONFIRMED   : $($script:FlagOn)"
  Write-Host "   VOICE_STUDIO CONFIRMED : $($script:FlagVsOn)"
  Write-Host "   EPISODE_EDIT CONFIRMED : $($script:FlagEeOn)"
  Write-Host "   arm command sent       : $($script:TimerAttempted)"
  Write-Host "   timer arm CONFIRMED    : $($script:TimerArmed)"
  Write-Host "   two-gate timer $UNIT_FAILSAFE.timer at verification : $fsLeft (is-active: $fsActive)"
  Write-Host "   retained one-gate timer $RETAINED_UNIT.timer listed      : $fsRet"
  Write-Host "   probe units listed at verification                       : $(if ($null -eq $probeLeft) { '(not measured)' } else { $probeLeft })"
  Write-Host "   initial edit_revision  : $($script:RevBefore)"
  # These four lines are printed ONLY on actual successful placement evidence
  # (Evoni, "Voice UI Audit Decision", 2026-12-08). They used to print
  # unconditionally: "placement retained : yes" is a standing statement of
  # POLICY -- that a placement, once made, is not cleaned up -- and in a window
  # that placed nothing it read as a record of a placement that never happened,
  # beside an empty item_id and a soft-delete URL ending in nothing (draft
  # amendment 14.7). The evidence is what A6 measured and validated and
  # nothing weaker: a uuid scene_clip_id (NeedUuid) and an integer final
  # revision (NeedInt), neither of which is set unless exactly one clip was
  # found beside exactly one unchanged placement.
  #
  # v11: NO soft-delete route is printed, for the clip or the placement. Her
  # restrictions are "No database repair, fixture cleanup or deletion" and
  # "Preserve every fixture artifact, the approved dialogue placement and the
  # new scene clip". A DELETE URL in a summary is an invitation, and the
  # window has nothing to undo: both artefacts are the deliverable.
  $clipProven = ((Measured $script:ClipId) -and (Measured $script:RevAfter))
  if ($clipProven) {
    Write-Host "   final edit_revision    : $($script:RevAfter) (was $($script:RevBefore), delta 1)"
    Write-Host "   scene_clip_id          : $($script:ClipId)"
    Write-Host "   the clip               : beat $BEAT, position 0, $CLIP_KIND of angle $ANGLE_ID, $CLIP_MS ms"
    Write-Host "   scene clip retained    : yes (authorized; it is what makes the timeline playable)"
    Write-Host "   placement item_id      : $($script:ItemId) (UNCHANGED: approval, association, line, anchor and offset all re-asserted at A6)"
    Write-Host "   placement retained     : yes (authorized; for a future E2)"
    Write-Host "   deletion               : NOT PERFORMED and NOT OFFERED (no cleanup is authorized; both artefacts are preserved)"
  }
  elseif ($script:ClipPosted) {
    Write-Host "   final edit_revision    : AMBIGUOUS -- the one write was ISSUED and not verified" -ForegroundColor Red
    Write-Host "   scene_clip_id          : NOT CONFIRMED (read the state above before any further action)" -ForegroundColor Red
    Write-Host "   scene clip retained    : UNKNOWN -- do NOT issue the write again; read /edit first" -ForegroundColor Red
    if (Measured $script:ItemId) { $ambItem = $script:ItemId } else { $ambItem = 'NOT RE-READ' }
    Write-Host "   placement item_id      : $ambItem"
    Write-Host "   placement retained     : yes (nothing in this window removes it)"
    Write-Host "   deletion               : NOT PERFORMED"
  }
  else {
    Write-Host "   final edit_revision    : NOT PERFORMED (no write was issued)"
    Write-Host "   scene_clip_id          : NOT PERFORMED (no write was issued)"
    Write-Host "   scene clip retained    : NOT PERFORMED (no clip was created)"
    if (Measured $script:ItemId) { $preItem = "$($script:ItemId) (pre-existing, untouched)" } else { $preItem = 'NOT RE-READ (the window stopped before A6)' }
    Write-Host "   placement item_id      : $preItem"
    Write-Host "   placement retained     : yes (nothing in this window removes it)"
    Write-Host "   deletion               : NOT PERFORMED"
  }
  if ($script:AudibleConfirmed) { $audibleLine = "CONFIRMED by the operator: `"$EXPECT_WORDS`"" }
  else { $audibleLine = 'NOT CONFIRMED (see the operator symptom above, if the window reached that step)' }
  Write-Host "   audible playback       : $audibleLine"
  Write-Host "   writes issued          : $($script:WritesUsed) of $($script:WRITES_ALLOWED) authorized"
  Write-Host "   POST /dialogue         : NOT PERFORMED (no additional dialogue placement is authorized)\"
  Write-Host "   this window's failsafe : $FAILSAFE_PATH (root:root 700, not deleted)"
  Write-Host "   retained E1 failsafe   : $RETAINED_FAILSAFE (untouched)"
  Write-Host "   retained E1 backup     : $RETAINED_BACKUP (untouched)"
  Write-Host "   this window's backup   : $BACKUP2_NAME"
  Write-Host "   fixture residue        : unchanged; no cleanup performed"
  Write-Host "   POST /versions         : NOT PERFORMED (unauthorized)"
  Write-Host "   E2                     : NOT PERFORMED (unauthorized)"
  Write-Host ''
  Write-Host '   observations:'
  foreach ($o in $script:Observed) { Write-Host "     - $o" }
  Write-Host ''
  Write-Host '   Paste this whole console output back for the record.' -ForegroundColor Green
  $script:AT = $null; $script:H = $null
}
