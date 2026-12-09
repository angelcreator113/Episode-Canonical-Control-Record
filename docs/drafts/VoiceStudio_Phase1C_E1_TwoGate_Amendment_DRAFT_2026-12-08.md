| **PRIME STUDIOS** **VOICE STUDIO — PHASE 1C, E1 EPISODE EDITOR WINDOW AND THE TWO-GATE FINDING (DRAFT AMENDMENT — NOT FILED)** *The first E1 window armed its failsafe, enabled `VOICE_STUDIO`, and stopped at its first API read because the script misread the response envelope. Restoration completed and was confirmed disabled, for the sixth time. The envelope defect is diagnosed, corrected and verified offline. A second, independent feature gate — `EPISODE_EDIT` — was then discovered in the Episode Editor's own router and verified absent from the development configuration by a read-only probe: the Editor cannot be reached with `VOICE_STUDIO` alone, so E1 as authorized could never have completed. A two-gate procedure is prepared and verified offline; it is **NOT EXECUTED**. Editor timeline playback remains **NOT TESTED**. Phase 1C remains NO-GO.* |
| --- |

> **THIS IS A DRAFT.** It is **not filed**, **not merged**, and **not part of the register**. It lives at `docs/drafts/`, outside `docs/audit/`, deliberately: nothing under `docs/audit/` is edited, bannered or superseded by this file, and no identifier is minted. It is prepared for Evoni's review under the Two-Gate E1 Preparation Authorization of 2026-12-08, which states: *"Prepare the amendment for review only. Do not file, merge or alter the existing immutable audit records."*

**Document version**

v0.1 DRAFT. If accepted it would be filed as an **additive amendment** under a new name, amending nothing in place. The consolidated record `docs/audit/VoiceStudio_Phase1C_ReadinessVerification_Record_2026-12-07.md` and the fifth-window amendment `docs/audit/VoiceStudio_Phase1C_StageB_Window5_Amendment_2026-12-07.md` would **not** be edited and would carry **no banner**. **Mints nothing.** The FD, XK and PE tails are untouched and are deliberately not re-derived here, because a draft must not reserve an identifier.

**Basis:** `origin/main` at `9277efcac167214309a1be05b3486272a8781ecc`. Working branch `claude/exciting-sagan-r17gjr` at `ffcf89d79d39d80766e0530fc26acfffcabb2282`.

**Installed development application revision:** `5cb756789dad23383dd8001dc4ec8132340bd0b2` — unchanged from the fifth-window amendment, and confirmed unchanged by the E1 window's preflight and by the read-only `EPISODE_EDIT` probe of 2026-12-08. Every `file:line` below is read at that revision.

**Author:** Claude, with Evoni (JustAWomanInHerPrime), Prime Studios.

**Status:** draft, documentation-only. It records what was observed. It is **not** an authorization to enable a gate, arm a timer, retry E1, run E2, deploy, or run cleanup, and it does not lift Phase 1C's NO-GO.

**Standings used:** MEASURED (a pasted console observation from Evoni's session); SOURCE (read from the installed revision, not exercised); **NOT TESTED** (not exercised at all); **NOT EXECUTED** (prepared and withheld by authorization).

**Production:** untouched throughout. Every action recorded here was against the development instance `i-016395bb5f7a51a0b`.

---

# §1. The E1 window: what ran, and where it stopped (MEASURED)

| Step | Outcome |
| --- | --- |
| Preflight, installed revision, inventory | **PASS** |
| Failsafe written, `bash -n` parsed, timer armed | **PASS** |
| `VOICE_STUDIO=on`, one `dev.env` change, one `episode-api` restart | **PASS**, gate confirmed open |
| **A1** `GET /voice-studio/:ep/playable` | **FAIL** — `expected exactly 1 playable take, got 0` |
| Restoration, both normal path and verification | **PASS**, gate confirmed disabled |
| `dev.env` content, owner, mode, line count after restoration | **PASS**, byte-identical to the recorded baseline |

The window stopped at A1 and placed no dialogue. **No write of any kind reached the database.** The approval, candidate, association and source created in the fifth window were untouched, and were re-verified in force afterwards.

# §2. The A1 defect: the response envelope (MEASURED, then SOURCE)

A1's failure was **not** a fixture defect. Two independent checks established that before any correction was attempted:

- **Tier 1, SQL against the development database:** exactly one approval in force for beat 1 line 0, its candidate live, its revision the latest, its association current, its source SHA-256 matching the fixture.
- **Tier 2B, the service's own selection logic run offline** against that measured row set: the approval evaluates as playable.

The fixture was sound. The defect was in the test script's reading of the response.

Both routers wrap every successful payload:

- `src/routes/voiceStudioRoutes.js:101-107` — `res.json({ success: true, data: await fn(req) })`
- `src/routes/episodeEditRoutes.js:86` — the same wrapper

`E1-window-v8.ps1` read `$response.takes`. The takes are at `$response.data.takes`. In PowerShell `$null` coerced through the script's array helper becomes an empty array, so a correct, populated response was reported as **"got 0"** — a false negative that reads exactly like a missing approval.

Correcting that exposed three further divergences that an assumption of uniformity would have hidden. They are recorded because each one would have produced its own false result:

| Endpoint | Where the data is | Field names that differ |
| --- | --- | --- |
| `GET /voice-studio/:ep/playable` | `data = { script_revision, takes[], held[] }` | take carries **`source_id`**; a held entry carries **`reason_text`** |
| `GET /episodes/:ep/edit` | `data = { edit_revision, c1b, rows, edit }` | **`edit_revision` is a sibling of `edit`, not inside it**; `edit.voiceTakes` is an **object keyed by approval id**, each entry carrying **`source_asset_id`** and **`reason`** |
| `GET /episodes/:ep/edit/findings` | `data = { ready, edit_revision, script_revision, script_seq, counts{}, findings[] }` | — |

The error envelope carries **no `data`** at all (`voiceStudioRoutes.js` `sendError`, `episodeEditRoutes.js:65`): `{ success: false, error, code? }`.

**Correction and its standing.** `scripts/d5b/E1-window-v9.ps1` and `scripts/d5b/A1-envelope-v1.ps1` share a single byte-identical response-shape region, exercised by `scripts/d5b/test-envelope-shapes.ps1`: **41 cases passed, 0 failed**, on Evoni's Windows PowerShell 5.1, over fixtures built by `ConvertFrom-Json` on literal JSON. That is **offline verification of response handling**. It is **not** live verification: `GET /episodes/:ep/edit` and `GET /episodes/:ep/edit/findings` have **never been read successfully by any version of this script**, for the reason §3 gives.

# §3. The second gate: `EPISODE_EDIT` (SOURCE, then MEASURED)

The single authorized confirmation GET of 2026-12-08 returned, measured:

```
STOP after 'token held in memory': GET /episodes/addd05f8-0b80-43a9-a242-d6bcd9522154/edit -> HTTP 404 code=EPISODE_EDIT_OFF
server said: The episode edit is not switched on
```

Every item that GET was authorized to confirm is therefore **FAIL or NOT TESTED**. One request was issued and not retried. Nothing was modified. Token validity is **NOT CONFIRMED**, because the gate is registered *before* authentication and a 404 says nothing about the token.

Read at the installed revision:

- `src/routes/episodeEditRoutes.js:57` — `const enabled = () => String(process.env.EPISODE_EDIT || '').toLowerCase() === 'on';`, then a `router.use` that answers `404 { code: 'EPISODE_EDIT_OFF' }` when it is not `on`.
- `src/app.js:1113` — the router is mounted **unconditionally**; the gate is inside it.
- All **28** routes on that router are ADMIN-only. The flag appears in **no other backend file**, and in neither `.env.example` nor `.env.production.template`.
- Enabling it **starts no work**: no worker, no migration, no scheduler, no startup side effect. It exposes the existing ADMIN-only routes and nothing else.
- `frontend/src/pages/EpisodeEditor.jsx:4` — the Editor "reads only `/api/v1/episodes/:id/edit`". The one POST in range (`beatDurationPlan`) short-circuits to a read-only load on `dry_run` before any write, and fires from a beat-duration action, not on mount.
- Exactly **three** route gates exist in the application: `VOICE_STUDIO`, `EPISODE_EDIT`, `VOICE_FROM_FOOTAGE`.

**The read-only probe (MEASURED, 2026-12-08).** `scripts/d5b/EPISODE-EDIT-probe-v1.ps1`, run from the laptop under its own GET/read-only interlock, SSM command `ffcc8463-13f1-466d-bf0e-24a1c60454e5`, status Success:

| Observation | Measured |
| --- | --- |
| `EPISODE_EDIT` in `dev.env` | **absent** (count 0) |
| `EPISODE_EDIT` in `app.env` | **absent** (count 0) |
| `EPISODE_EDIT` in the running `episode-api` environment (pid 368662, 18 vars) | **absent** (count 0) |
| `VOICE_STUDIO`, `VOICE_FROM_FOOTAGE`, `GENERATION_WORKER_ENABLED` | **absent** in all three places |
| `dev.env` | 19 lines, `ubuntu:ubuntu`, mode `600` |
| `dev.env` fingerprint, excluding gate lines | `f4840e3b60bb419d8c1420c5ab010d0a11818138f4ab1e022e7cfd6e9db58612` — identical whether `VOICE_STUDIO` alone or both gate lines are excluded |
| `dev.env.pre-d5b-stageA` (the retained E1 backup) | **present** |
| `episode-api` / `episode-worker` | online, 28 / 1 restarts; `episode-voice-worker` absent from pm2 |

**Classification: CONSISTENT** with `404 EPISODE_EDIT_OFF`. The box is byte-for-byte at its E1 post-restoration state.

# §4. Why a two-gate procedure is necessary

E1 as authorized cannot complete. `VOICE_STUDIO` opens Voice Studio's routes only; A2, A3, A5, A6 and the Editor UI itself are all behind `EPISODE_EDIT`. Had v9 run as written against the measured configuration, it would have armed the failsafe, opened Voice Studio, **passed A1**, and then failed at A2 with a feature gate open on the box — the worst of the available outcomes, and one the authorization never accounted for because the second gate was not known.

A two-gate window is therefore not an extension of scope but the minimum correction that makes the authorized observation reachable. Three properties follow from the measurements above and are built into the prepared procedure:

1. **One change, one restart.** Both flags are set by a single `dev.env` write and a single `episode-api` restart (authorization requirement 4), because the measured fingerprint is identical whether one or both gate lines are excluded — so no new baseline value is needed.
2. **Both gates confirmed independently, at three phases.** A single payload can still half-apply, and a restart can still pick up one line. Before enablement, after enablement and after restoration, each route is judged on its own status **and** its own code (requirement 7).
3. **The retained artefacts are protected, not reused.** `dev.env.pre-d5b-stageA` is measured present, so overwriting it is a real risk and not a hypothetical one: the prepared window writes `dev.env.pre-d5b-twogate` and refuses to start if that name already exists. The retained `/root/d5b-e1-failsafe.sh` closes **only** `VOICE_STUDIO`; a two-gate window therefore requires its own failsafe file, its own systemd unit, and its own unconditional-rollback payload (requirements 2, 3 and 5).

# §5. What is prepared, and what is withheld (NOT EXECUTED)

| Artifact | State | Offline result (MEASURED on Evoni's PowerShell 5.1) |
| --- | --- | --- |
| `scripts/d5b/E1-window-v10.ps1` | prepared; **refuses to run** with `exit 2` because `$AUTHORIZED_TO_RUN` is `$false`, before the token prompt and before any SSM call | `PARSE: OK` |
| `scripts/d5b/test-twogate-decisions.ps1` | 71 cases over the decision region, extracted verbatim from v10 | **71 passed, 0 failed** |
| `scripts/d5b/test-twogate-payloads.ps1` | 67 cases over the payload-inspection region, the real shipped payloads, and the timer and route-authority regressions | **67 passed, 0 failed** |
| `scripts/d5b/payloads/` | all six bodies in plain text, so the revision is reviewable rather than base64 | — |
| The three two-gate payloads | **AUTHORED** from the verified source, not from memory | hashes verified by local decompression |

**The payloads were authored from the real source.** `StageB-v10.ps1` is in
this repository's history — blob `c9d22529d882c0d0fdb2233055a4bb85c122ade1` at
`cb0c49cb0` — and its LF hash `51a5673a…` and CRLF hash `f622d71f…` match the
fifth-window amendment exactly. Each original payload was decompressed and its
filed sha256 confirmed before anything was revised. The earlier statement in
this programme that the file was unreadable from a cloud session was wrong.

| Payload | original (immutable baseline, never run) | revised |
| --- | --- | --- |
| enable | `612bfbd40f0a57619ed5ba7f78c3030d61e036f6d3f4a484770e6201ae60c50f` | `d3039bd3302f32b84dd1203f7fe4dc8fd96dc84002313e60ef32e652c74e2642` |
| normal restore | `27be405bb2958ef49ea8347f00fdc9e7039565b666a35d39111f628d5d726ce4` | `5576211b94918be8a2aa09bd709f01f8784e5d9b58ad0ad81d76219c8fdffa4f` |
| unconditional rollback | `144407e5b0710282aae72d2f2a698a96fc75f47375abc33c577c234ba3a7b365` | `5f818c70933b1a1ede3b97a452d7567a06a1b00e7cb225eceb503ce7cff8d37e` |

Exact behavioural differences: `docs/drafts/D5b_TwoGate_Payload_Differences_DRAFT_2026-12-08.md`.

**Two defects were found by running, not by reading**, and both are recorded
because each would have produced a wrong result:

1. **The payloads are `gzip | base64`, not plain text.** No flag name, backup
   path or pm2 command appears in the payload wrapper. v10's first PHASE 1
   asserted on the wrapper, so it would have refused a correct payload at
   startup. PHASE 1 now decompresses each body on the laptop, hashes it
   against both the wrapper's `EXP=` and the reviewed constant, and judges
   what the body does — before any SSM call, and independently of the box's
   own `EXP` check, which runs only after the payload has been sent.
2. **`BodyWritesPath` was blind to variables.** It matched literal paths, but
   the bodies write through variables (`cp -p '$E' '$B'`), so the two
   assertions protecting the retained Stage A backup and the retained
   one-gate failsafe were passing **vacuously**: a body that did write them
   through a variable would also have passed. Shell assignments are now
   resolved first, a positive control asserts the one write that *should*
   exist, and case R8 is the negative control that the first version failed.
3. **The restoration timer inventory grepped the ONE-GATE unit name**, found by
   Evoni's independent review of `5ee25b57a`. The verification payload ran
   `grep -c d5b-e1-failsafe`, hardcoded inside the here-string so no
   substitution reached it. `d5b-e1-twogate-failsafe` does **not** contain
   `d5b-e1-failsafe`, so the count read **0 while this window's timer was
   still armed**, and the same grep would have matched the retained one-gate
   timer instead. The final report printed that 0 as "failsafe timers seen at
   verification". Corrected to three counts against their exact units — this
   window's timer with its `is-active` state, the retained one-gate timer
   counted separately, and the probe units — all emitted on keyed lines and
   all printed in the final report. An unexpanded placeholder is now a hard
   stop, because `__FAILSAFE_UNIT__.timer` would silently count 0 in the same
   way. The `CLEAR` procedure's own separate verification is unchanged.
   Pinned by cases V1-V8, with V1 verified against an injected positive
   control so the rule is known to catch a real occurrence.

**The authoritative post-restoration evidence is the two HTTP gate checks**,
made explicit on the same review. The restored verdict requires both
unauthenticated route confirmations *and* the ADMIN read of both routes; the
`/proc/<pid>/environ` read corroborates and can never substitute, since it
shows the environment a process was *started* with rather than what the API
now serves. A clean `/proc` with an unconfirmed route reports **NOT
restored**. `RestoreVerdict` judges the routes first and short-circuits.
Pinned by cases V9-V12.

All three defects above share one property, and it is the reason this
programme's standing rests on runs rather than readings: **each would have
produced a wrong PASS, not a visible failure.** The envelope misread reported a
sound fixture as "got 0"; the variable-blind path check let two
backup-protection assertions pass vacuously; the one-gate timer grep would have
reported no armed timer while this window's timer was live. None was found by
reading the code. Each was found by running, hashing or counting it.

**Nothing was enabled. No timer was armed. No fixture was created or modified. No dialogue was placed. No deployment, migration or cleanup ran. No application code, database row or production configuration was changed.**

# §6. What remains NOT TESTED

- **Editor timeline playback of an approved voice take.** Never exercised, in any window. The fifth window declined Phase 4; the E1 window stopped at A1; the Editor itself has never been reachable, because `EPISODE_EDIT` has never been enabled.
- `GET /episodes/:ep/edit` and `GET /episodes/:ep/edit/findings` — **NOT TESTED live**. Their response handling is verified offline only.
- The successful `/resolve` path, the render manifest, and `POST /versions` (E2) — unchanged from the fifth-window amendment.
- Whether the ADMIN token used on 2026-12-08 is valid — **NOT CONFIRMED**, for the reason in §3.
- Every two-gate result in sections 1 to 5 is **OFFLINE**. No part of the two-gate procedure has touched the box: no `dev.env` write, no gate change, no timer, no restart. One read-only SSM call has since been made, by a separate probe script, and is recorded in section 7; it wrote nothing. `$AUTHORIZED_TO_RUN` is `$false` and execution requires a separate authorization from Evoni.

Phase 1C remains **NO-GO**.

# §7. Pre-execution baseline probe (MEASURED, 2026-12-08)

Authorized by Evoni, "E1 Final Readiness Decision" (2026-12-08): one fresh
read-only development baseline probe, run from the Windows laptop. Recorded
here on her approval of 2026-12-08; this draft still mints nothing.

## §7.1 What ran

| | |
|---|---|
| script | `scripts/d5b/BASELINE-probe-v2.ps1` at commit `efbab65ca` |
| SHA-256 (LF, as committed) | `117864b1e0bdfed0ffab581d30739b3307ae64ef3ea093cf9567bd1059479dbd` |
| SHA-256 (CRLF, as executed) | `440100c96637d86df0c41e5cba31ac39112be6c98e823f1d89357855158aff82` |
| hash verified on the laptop | `Get-FileHash -Algorithm SHA256` returned `440100C9...158AFF82`, matching the reviewed revision |
| Windows PowerShell 5.1 parse | `PARSE: OK` |
| SSM command id | `764b294d-4001-4b94-bfab-7f759962e06e` |
| instance / region | `i-016395bb5f7a51a0b` / `us-east-1` |
| SSM status | `Success`; payload 5634 bytes; terminated `PROBE-DONE` |
| writes | none. One read-only SSM call. No flag set or cleared, no file written, no service restarted, no timer armed, no HTTP method but GET |

The probe reports counts and a classification (`absent` / `on` / `off` /
`unexpected`) and never prints a flag's assignment line, an environment file or
a process environment, per Evoni's correction of 2026-12-08. No credential,
signed URL or environment content appears in its output or in this record.

## §7.2 The ten measured verdicts

| # | confirmation | verdict | measured |
|---|---|---|---|
| 1 | both gates absent from `dev.env` and `app.env` | **PASS** | all four `count=0 class=absent` |
| 2 | running API behaviour consistent with both gates disabled | **PASS** | `404 VOICE_STUDIO_OFF`, `404 EPISODE_EDIT_OFF` |
| 3 | `dev.env` fingerprint, line count, permissions | **PASS** | `f4840e3b...9db58612`, 19 lines, `ubuntu:ubuntu|600` |
| 4 | application revision unchanged | **PASS** | `5cb756789dad23383dd8001dc4ec8132340bd0b2` |
| 5 | `episode-api` and `episode-worker` status | **PASS** | both `online`; api 28 restarts pid 368662, worker 1 restart pid 358293 |
| 6 | `episode-voice-worker` absent or offline | **PASS** | 0 entries, 0 online |
| 7 | voice generation disabled | **PASS** | dev 0, app 0, process `0/absent`; worker log reports generation disabled |
| 8 | Stage A backup and one-gate failsafe file retained | **PASS** | both present |
| 9 | original one-gate timer inactive or absent | **PASS** | `is-active=inactive`, unit file absent, listed 0 |
| 10 | two-gate backup, failsafe and timer not already present | **PASS** | artefacts PASS; timer PASS |

**10 PASS, 0 FAIL, 0 NOT CONFIRMED.** Accepted by Evoni, 2026-12-08.

## §7.3 Keyed observations, as measured

```
GATE|dev.env|EPISODE_EDIT|count=0|class=absent
GATE|dev.env|VOICE_STUDIO|count=0|class=absent
GATE|dev.env|VOICE_FROM_FOOTAGE|count=0|class=absent
GATE|dev.env|GENERATION_WORKER_ENABLED|count=0|class=absent
GATE|app.env|EPISODE_EDIT|count=0|class=absent
GATE|app.env|VOICE_STUDIO|count=0|class=absent
GATE|app.env|VOICE_FROM_FOOTAGE|count=0|class=absent
GATE|app.env|GENERATION_WORKER_ENABLED|count=0|class=absent
HEALTH|200
GATE-VS-HTTP|404|VOICE_STUDIO_OFF
GATE-EE-HTTP|404|EPISODE_EDIT_OFF
AUTH-GUARD|401
GATE-VS=DISABLED-CONFIRMED
GATE-EE=DISABLED-CONFIRMED
DEVENV-FP|f4840e3b60bb419d8c1420c5ab010d0a11818138f4ab1e022e7cfd6e9db58612
DEVENV-LINES|19
DEVENV-STAT|ubuntu:ubuntu|600
REVISION|5cb756789dad23383dd8001dc4ec8132340bd0b2
ENVLINK|/home/ubuntu/.config/episode-dev/dev.env
PM2INV|episode-api|online|28|368662
PM2INV|episode-worker|online|1|358293
VOICEWORKER-ONLINE|0
VOICEWORKER-PRESENT|0
API-PID|368662
PROC|EPISODE_EDIT|count=0|class=absent
PROC|VOICE_STUDIO|count=0|class=absent
PROC|VOICE_FROM_FOOTAGE|count=0|class=absent
PROC|GENERATION_WORKER_ENABLED|count=0|class=absent
PROC|TOTALVARS|count=18
WORKER-SAYS-DISABLED|1
BACKUP-RETAINED|yes
FAILSAFE-RETAINED|yes
TIMER-RETAINED-ACTIVE|inactive
TIMER-RETAINED-LISTED|0
SERVICE-RETAINED-ACTIVE|inactive
UNITFILE-RETAINED|no
BACKUP-NEW|no
FAILSAFE-NEW|no
TIMER-NEW-ACTIVE|inactive
TIMER-NEW-LISTED|0
UNITFILE-NEW|no
TIMER-PROBE-LISTED|0
PROBE-DONE
```

No value is redacted above because no value was printed: every field is a
count, a classification token, an HTTP status, an error code, a hash, a pid, a
process status or a yes/no existence answer. `DEVENV-FP` is a SHA-256 of
`dev.env` with both gate lines excluded, which is a hash and not content.
`ENVLINK` is the symlink target path (`readlink -f`), not the file.

Four observations beyond the earlier record:

1. **`AUTH-GUARD|401`.** A protected route answers 401 while both gate routes
   answer 404. Both gates sit in front of `requireAuth`
   (`voiceStudioRoutes.js:53-57`, `episodeEditRoutes.js:57`), so this
   distinguishes a gate-driven 404 from an auth or routing artefact. It is
   independent corroboration of verdict 2, not a restatement of it.
2. **`is-active` alone cannot distinguish absent from idle on this systemd.**
   `TIMER-NEW-ACTIVE|inactive` was returned for a unit that has never existed.
   The unit-file measurement is what resolves it. Without the correction of
   2026-12-08 the two readings would have been indistinguishable, and
   inactivity would have been inferred from an ambiguous answer.
3. **`episode-api` pid 368662 and 28 restarts are unchanged** from the earlier
   record, so the API has not restarted since. The running process therefore
   still carries the environment that was measured then — `TOTALVARS|count=18`,
   as recorded.
4. **`episode-worker` pid 358293** is new information rather than a change; the
   earlier record captured its status and restart count but not its pid.

## §7.4 The three confirmations Evoni required

- **The measured baseline matches the earlier 2026-12-08 record.** The probe's
  own comparison reported *no difference from the recorded state in any
  measured field*: fingerprint `f4840e3b...`, 19 lines, `ubuntu:ubuntu|600`,
  revision `5cb75678`, `episode-api` pid 368662 / 28 restarts, `episode-worker`
  1 restart, all four flags absent in `dev.env`, `app.env` and the running
  process, `episode-voice-worker` absent.
- **The original failsafe file remains present while its timer is not armed.**
  `/root/d5b-e1-failsafe.sh` is present (`FAILSAFE-RETAINED|yes`). Its timer
  `d5b-e1-failsafe.timer` reports `is-active=inactive`, is listed 0 times, and
  **its unit file does not exist** under either `/etc/systemd/system` or
  `/run/systemd/transient`. The timer is not merely idle; it is gone. This is
  the state the first E1 window reported when it cleared its own timer, and it
  is why the readiness checklist's earlier expectation of a listed count of 1
  was corrected: that expectation would have failed against a correctly clean
  box. `d5b-e1-failsafe.service` also reports `inactive`.
- **No two-gate artefact already exists.** `dev.env.pre-d5b-twogate` absent,
  `/root/d5b-e1-twogate-failsafe.sh` absent, `d5b-e1-twogate-failsafe.timer`
  unit file absent and listed 0 times, probe units listed 0 times. The
  artefact check and the timer-state check are reported separately, so a stale
  backup or failsafe file would refuse on its own terms whatever a timer
  reported.

## §7.5 Assessment

The two-gate E1 procedure is assessed **GO-CONDITIONAL** for a separately
authorized attended test (Evoni, 2026-12-08). The conditions carried from the
execution-readiness checklist are: a tracked commit that flips
`$AUTHORIZED_TO_RUN` and corrects the stale `-StageBScript` "Required" comment,
so the executed revision is identifiable by hash; `FuseMinutes = 60` and the
ten-minute stop-early margin kept; stopping on the first unexplained result and
using one of the three recovery paths rather than improvising; and no
`POST /versions`, no second placement, no E2.

The risks that cannot be resolved offline are unchanged and are listed in §6
and in the checklist: the Editor's Dialogue-tile behaviour has never been
observed, `GET /episodes/:ep/edit` has never returned 200 to anything, the live
HTTP-over-`/proc` evidence chain and the failsafe firing path have never run in
two-gate form, and a restart can fail.

`$AUTHORIZED_TO_RUN` remains `$false`. No gate was enabled, no timer armed, no
dialogue placed, no E2 performed, nothing deployed. This document stays in
`docs/drafts/`: it is not filed, not merged, and mints no audit record.

Phase 1C remains **NO-GO**.

# §8. The attended two-gate window: what happened (MEASURED, 2026-12-08)

Authorized by Evoni in session (*"Prime Studios — Authorize the attended two-gate
E1 test"*). Executed from the Windows laptop at
`C:\Users\12483\Projects\Episode-Canonical-Control-Record-1`, revision
`9475b30c1`, `scripts/d5b/E1-window-v10.ps1` with `$AUTHORIZED_TO_RUN = $true`
(`Get-FileHash` → `811375AEBCB9ACC334B7EB3CAD9EA10668EFE618CF394B901621812C3C9429A46`
as reported, CRLF on disk), after `ps-parse-check.ps1` → `PARSE: OK` and both
offline suites green (`test-twogate-decisions.ps1` 71/71,
`test-twogate-payloads.ps1` 70/70).

## §8.1 The window

| | |
| --- | --- |
| failsafe armed | **2026-12-08 14:51:50 UTC** (09:51:50 local) |
| failsafe expiry | **2026-12-08 15:51:50 UTC** (10:51:50 local) |
| window closed by hand | **2026-12-08 15:08:47 UTC** (box clock, §9) |
| instance | `i-016395bb5f7a51a0b`, SSM `Online 3.3.4793.0`, `us-east-1` |
| caller | `arn:aws:iam::637423256673:user/evoni-admin` |
| installed revision | `5cb756789dad23383dd8001dc4ec8132340bd0b2`, unchanged throughout |
| last step reached | `token in memory`; the window stopped in PHASE 7 |

## §8.2 The SSM calls — **ten**, not five

Evoni's recovery instruction asked for five command IDs. The window issued
**ten**. They are all recorded here rather than fitted to the number in the
instruction.

| # | role | CommandId | status |
| --- | --- | --- | --- |
| 1 | P1–P4, F1–F3, systemd, installed revision (read only) | `021151c6-501d-43d0-b592-7716465baa3e` | Success, rc 0 |
| 2 | S1–S5 fixture state (read only) | `cd086336-99d8-45bb-a5fa-030fee7dc8a4` | Success, rc 0 |
| 3 | write `/root/d5b-e1-twogate-failsafe.sh`, verify permissions and parse | `97191aa5-3adc-45e1-975f-f67b77901080` | Success, rc 0 |
| 4 | arm two transient probe units at +90s | `b35c681b-9c66-47e9-b3dc-71dcdb7af3c2` | Success, rc 0 |
| 5 | read the probe journal on a fresh connection | `caae21b4-9642-409f-a0b1-1b761c66cf9a` | Success, rc 0 |
| 6 | arm `d5b-e1-twogate-failsafe` at +60 min | `7c006cf6-cf68-4ba7-b895-de7b510f3617` | Success, rc 0 |
| 7 | **enable** `VOICE_STUDIO` and `EPISODE_EDIT` (one write, one restart) | `1586af8f-3805-4bd6-a8b7-46e6c8bccc8c` | **Failed, rc 11** |
| 8 | `restore2.sh` (fail-closed, pre-state asserted) | `0dfd086c-69aa-43fd-862f-974d0cc42bfa` | **Failed, rc 10 (ABORTED)** |
| 9 | `stageA-restore.sh` (unconditional fallback) | `0ecd515f-1e9c-4986-a60c-4cefd9535f49` | Success, rc 0 |
| 10 | verify: both gates disabled, inventory, flags, health | `3d155cf9-c22a-4300-bf98-a219b2aea617` | Success, rc 0 |

Three further IDs belong to the closure of §9.

## §8.3 **The gates opened.** Both of them, for the first time in the programme

This is the one genuinely new measurement of the window. From the enable
payload's own output (call 7), raw:

```
== A1 pre-state (read only)
   voice-studio gate before: 404 VOICE_STUDIO_OFF
   episode-edit gate before: 404 EPISODE_EDIT_OFF
   episode-api pid before: 368662
== A3 append BOTH flags in ONE write (mode and owner untouched)
   dev.env VOICE_STUDIO: 1 line(s), value 'on'
   dev.env EPISODE_EDIT: 1 line(s), value 'on'
   dev.env lines: 21 now, 19 in the backup (expect +2)
== A4 restart episode-api ONLY
   pm2: episode-api online restarts 29
   episode-api pid after: 370601 (was 368662)
== A6 BOTH gates after, with no token, and the RUNNING process environment
   /voice-studio/:ep/studio no token: 401 AUTH_REQUIRED
   /episodes/:ep/edit no token:       401 AUTH_REQUIRED
   running process VOICE_STUDIO='' EPISODE_EDIT=''
```

Both gates sit **before** `requireAuth` (`voiceStudioRoutes.js:53-57`,
`episodeEditRoutes.js:57`). While a gate is shut, an unauthenticated probe is
answered **by the gate**: `404` plus that gate's own code. The same probe
answering **`401 AUTH_REQUIRED`** means it passed the gate and reached
`requireAuth`. `404 VOICE_STUDIO_OFF → 401 AUTH_REQUIRED` and
`404 EPISODE_EDIT_OFF → 401 AUTH_REQUIRED`, on one restart, is the transition —
and `/episodes/:ep/edit` had never been through it before. §3's reading of the
second gate is now measured, not inferred.

## §8.4 Enablement **validation** failed — the `/proc` regression

The enable payload applied cleanly and then failed its own acceptance block,
on exactly two assertions:

```
test "$PVS" = on || OK=0
test "$PEE" = on || OK=0
```

`src/app.js:9` is `require('dotenv').config()`. dev.env is read at **runtime**
into `process.env` in memory, so a flag set that way can **never** appear in
`/proc/<pid>/environ`, which records only the exec-time environment. The
payload's own output shows it: `running process VOICE_STUDIO='' EPISODE_EDIT=''`,
`PROC-VS|`, `PROC-EE|` — empty while both routes answered `401`.

Those two tests were **unsatisfiable**. The window was guaranteed to fail its
own enablement check however well the gates opened, and it did. Nothing about
the box, the gates, the write, the restart or the restoration misbehaved; the
defect was in the acceptance condition, authored for this revision. The three
`orig-1gate-*.sh` bodies contain **no** `/proc` assertion, so it was introduced
in the two-gate revision, not inherited.

The same defect had a quieter mirror: `test -z "$PVS"` in the restore body is
**unfalsifiable**, so the assertion "restoration reached the running process"
had been passing **vacuously** in every run of the programme so far. Evoni's
correction — that the per-gate HTTP checks are the authoritative restoration
evidence — is what kept the restoration verdict meaningful.

## §8.5 **Both gates were restored.** The recovery chain, in order

1. **The enable payload restored itself** (A8), from `dev.env.pre-d5b-twogate`:
   `VOICE_STUDIO lines: 0  EPISODE_EDIT lines: 0`, `diff` against the backup
   empty, `voice-studio gate restored: 404 VOICE_STUDIO_OFF`,
   `episode-edit gate restored: 404 EPISODE_EDIT_OFF`, `/health: 200`,
   `TWOGATE-RESULT=FAILED-RESTORED`, `SCRIPT-RC=11`.
2. **`restore2.sh` aborted, fail-closed and correctly** (call 8): by then the
   flags were already gone, so its pre-state assertion did not hold —
   `ABORT: expected exactly 1 VOICE_STUDIO line in dev.env, found 0 -- not a clean two-gate state; use the unconditional rollback`,
   `RESTORE2-RESULT=ABORTED-NO-CHANGE`, `SCRIPT-RC=10`. It changed nothing.
   This is the designed behaviour, not a failure of the step.
3. **The unconditional fallback ran** (call 9) and confirmed:
   `RESTORE2-RESULT=DISABLED-CONFIRMED`, `SCRIPT-RC=0`,
   `retained Stage A backup still present and never written: yes`.
4. **Independent verification** (call 10): `AFTER-DEV-VS|0`, `AFTER-DEV-EE|0`,
   `AFTER-APP-VS|0`, `AFTER-APP-EE|0`, `DEVENV-STAT|ubuntu:ubuntu|600`,
   `DEVENV-LINES|19`,
   `DEVENV-FP|f4840e3b60bb419d8c1420c5ab010d0a11818138f4ab1e022e7cfd6e9db58612`,
   `AFTER-VS|404|VOICE_STUDIO_OFF`, `AFTER-EE|404|EPISODE_EDIT_OFF`,
   `VERIFY-GATE=DISABLED-CONFIRMED`, `VERIFY-GATE-EE=DISABLED-CONFIRMED`,
   `/health: 200 healthy connected`, `VOICEWORKER-ONLINE|0`,
   `WORKER-SAYS-DISABLED|1`, `AFTER-BACKUP-RETAINED|yes`,
   `AFTER-FAILSAFE-RETAINED|yes`. The restoration verdict read
   `confirmed -- both gates closed and dev.env byte-identical to the baseline`,
   and both routes were also 404 with their own codes **as ADMIN**.

dev.env is byte-identical to the pre-window baseline: 19 lines,
`ubuntu:ubuntu|600`, fingerprint `f4840e3b…`. `app.env` was never touched
(`8083256607b482b0f2b59eaf0c2c64a906cf81efa03ea9913f4b24494ae2dd33` before and
after).

## §8.6 The one failed restoration assertion: restart count

```
   process inventory preserved                           : False
     episode-api restarts moved by 3 (expected 0..2)
```

`episode-api` went 28 → 31. The three are accounted for exactly:

| restart | cause |
| --- | --- |
| 29 | the enable payload's A4, the one restart it is allowed |
| 30 | the enable payload's **A8 self-restore** after its own check failed |
| 31 | the **unconditional rollback** (call 9) |

`restore2.sh` aborted before writing anything, so it restarted nothing. No
unexplained restart occurred; the window's tolerance of `0..2` simply did not
model its own recovery chain. `episode-worker` stayed `online` with restarts 1
throughout, and `episode-voice-worker` was absent the whole time. Because this
assertion did not pass, the window took its designed conservative branch — it
left the failsafe armed and declared the state an unresolved incident — which
is what §9 closes.

## §8.7 What the window did **not** do

- **No dialogue was placed.** `initial edit_revision` and
  `final edit_revision` are both empty; `placement item_id` is empty. The
  window stopped at `token in memory`, before any placement step.
- **No Save Draft.** `POST /versions : NOT PERFORMED (unauthorized)`.
- **No E2.** `E2 : NOT PERFORMED (unauthorized)`.
- **Playback remains NOT TESTED.** The Editor was never opened in a browser;
  no audio was played; §6 stands.
- Nothing was deployed, no migration ran, no database write was made.

## §8.8 A measurement worth keeping: the failsafe mechanism works

PHASE 5 armed two transient probe units at +90s, the laptop detached, and the
journal was read back on a fresh connection (calls 4 and 5): the timer fired
**with no client attached**, ran **as root**, and the unit itself confirmed the
wrapper's own sha256 `8ff73bda534a97345e1b0cb44c1c9639c450f1983b702516f9450a5cff640823`.
The unattended restoration path is therefore proven on the box, independently
of whether it was ever needed.

## §8.9 Residue left on the box, deliberately

| path | state |
| --- | --- |
| `/root/d5b-e1-twogate-failsafe.sh` | present, `root:root 700`, 3448 bytes — **not** deleted |
| `dev.env.pre-d5b-twogate` | present, this window's backup |
| `/root/d5b-e1-failsafe.sh` | retained one-gate failsafe, untouched |
| `dev.env.pre-d5b-stageA` | retained Stage A backup, untouched and never written |
| fixture rows | unchanged; no cleanup performed |

## §8.10 Status of each thing Evoni asked to be distinguished

| | |
| --- | --- |
| gates opened successfully | **YES** — both, `404` + own code → `401 AUTH_REQUIRED`, §8.3 |
| enablement validation failed | **YES** — two unsatisfiable `/proc` assertions, §8.4 |
| both gates restored | **YES** — confirmed independently, unauth and as ADMIN, §8.5 |
| timer status | armed at verification (`VERIFY-TIMER-TWOGATE-ACTIVE|active`); **closed in §9** |
| dialogue placement | **NONE** |
| Save Draft / E2 | **NEITHER PERFORMED** |
| playback | **NOT TESTED** |

The execution authorization is spent. `$AUTHORIZED_TO_RUN` is `$false` again.

# §9. Closure of the window: the timer (MEASURED, 2026-12-08)

Authorized by Evoni as Priority 1 of the recovery decision: a narrowly scoped
check of that exact timer and the established restoration baseline, then the
existing reviewed timer-clear procedure against **only**
`d5b-e1-twogate-failsafe`, with the result inspected rather than assumed, and
**without** restarting the API to obtain another confirmation.

## §9.1 What ran

`scripts/d5b/CLOSE-twogate-timer-v1.ps1` at revision `591b4566d`
(LF `eb62a1bb85a4338a383aa3e98b0c4f014ab4410fc705c47d1488b7b4247ec017`,
CRLF `9f88fbabf21dbf8a7a624c5f6e4935500e059a7e365de8148992d0ed6b8aab2f`),
`PARSE: OK`. It does not carry its own clear procedure: it extracts the
`$CLEAR` here-string **verbatim at runtime** from `E1-window-v10.ps1`
(`extracted 4097 chars`), checks its nine markers, substitutes the unit name,
and dies if the retained unit name appears anywhere in the result —
`substituted: it names d5b-e1-twogate-failsafe only; the retained unit
d5b-e1-failsafe does not appear`. Note that `d5b-e1-twogate-failsafe` does
**not** contain `d5b-e1-failsafe` as a substring, so the protection is
word-boundary anchored.

Three SSM calls: `56ee72a0-00e3-4b6c-b7df-b6210f89f3fb` (read only),
`847a763f-eadd-48c8-a532-f83fdf9c45ca` (the clear),
`c977a146-2298-4551-aaa5-89370d3c3e59` (independent confirmation, read only).

## §9.2 The baseline still held, before anything was changed

```
HEALTH|200
GATE-VS|404|VOICE_STUDIO_OFF
GATE-EE|404|EPISODE_EDIT_OFF
AUTH-GUARD|401
DEVENV-FP|f4840e3b60bb419d8c1420c5ab010d0a11818138f4ab1e022e7cfd6e9db58612
DEVENV-LINES|19
DEVENV-STAT|ubuntu:ubuntu|600
FLAG-VS|0   FLAG-EE|0   FLAG-VS-APP|0   FLAG-EE-APP|0
BACKUP-RETAINED|yes   FAILSAFE-RETAINED|yes
NOW|2026-12-08 15:08:47 UTC
```

## §9.3 **The timer never fired**

```
T-LOADSTATE|loaded
T-ACTIVE|active
S-ACTIVE|inactive
T-NEXT-MONO|1month 2d 11h 2min 37.542026s
T-LAST-TRIGGER|
S-RESULT|success
S-NEXECS|0
JRNL|-- No entries --
```

It was caught **15:08:47 UTC against a 15:51:50 UTC expiry**, with about 43
minutes to spare. The evidence that it had not run is the **conjunction** of an
empty `LastTriggerUSec`, `NExecs 0` and an empty journal. `S-RESULT|success` is
**not** evidence of anything: `success` is the default a systemd unit carries
before it has ever run, and reading it as "it ran and succeeded" would have been
a wrong conclusion in the one direction that matters here.

`RETAINED-T-ACTIVE|inactive` confirms the retained one-gate timer was not armed,
as §7 required.

## §9.4 The clear, and its independent confirmation

```
CLEAR-STOP-RC|0
CLEAR-LOADSTATE|not-found|rc=0
CLEAR-TIMER-ACTIVE|inactive|rc=3
CLEAR-SERVICE-ACTIVE|inactive|rc=3
CLEAR-NEXT-MONO|infinity|rc=0
CLEAR-ARMED-COUNT|0|rc=0
retained file: -rwx------ 1 root root 3448 Dec  8 14:48 /root/d5b-e1-twogate-failsafe.sh
CLEAR-DONE
```

and, on a separate read-only call afterwards:

```
AFTER-T-LOADSTATE|not-found    AFTER-T-ACTIVE|inactive    AFTER-S-ACTIVE|inactive
AFTER-T-NEXT-MONO|infinity     AFTER-T-NEXT-REAL|         AFTER-T-LISTED|0|rc=0
AFTER-RETAINED-LISTED|0        AFTER-RETAINED-ACTIVE|inactive
AFTER-RETAINED-FILE|yes        AFTER-TWOGATE-FILE|yes
AFTER-GATE-VS|404|VOICE_STUDIO_OFF
AFTER-GATE-EE|404|EPISODE_EDIT_OFF
AFTER-HEALTH|200
```

`not-found` is the strong answer: the transient unit is gone from systemd
altogether, not merely idle. `is-active` alone could not have settled this,
because it returns `inactive` for a unit that has never existed. `infinity` for
the next monotonic activation and 0 timers listed mean **nothing is pending**.

`episode-api` was **not** restarted by this script, as instructed — the gate
confirmations are fresh HTTP reads of the already-running process.

**WINDOW CLOSED.** Timer inactive, nothing pending, both gates disabled, both
failsafe files retained on purpose.

# §10. The corrected procedure, prepared offline and NOT executed

Prepared under Priority 2 of the recovery decision at `9a21e0511`. Nothing in
this section has been run against the box.

1. **`/proc`-derived flag values are gone from the enablement acceptance
   conditions.** The two unsatisfiable tests of §8.4 are deleted.
2. **Enablement evidence is the confirmed HTTP transition through the
   feature-gate middleware**, asserted per gate as the **pair** `404` + that
   gate's own code while shut and `401 AUTH_REQUIRED` once open. Neither half
   alone proves anything. What was *written* is asserted separately against
   dev.env at the file level (`grep -c '^VOICE_STUDIO=on$' -eq 1`).
3. **`/proc` is informational in every recovery path**, in the payload bodies
   and in `E1-window-v10.ps1`, where `$procCorroborates` is now labelled as
   structurally unable to fail and carries no weight in any verdict.
4. **Both independent post-restoration HTTP checks are preserved**; the restore
   body dropped only its two vacuous `test -z` lines, and the rollback dropped
   `-a -z "$PVS" -a -z "$PEE"` from its compound test.
5. **Restart accounting now counts what the window actually did.** `Max` rises
   for every call that *could* have restarted `episode-api` (a lost response is
   not proof of no effect) and `Min` only for a call whose own output proves it
   got past the restart; a delta outside `[Min..Max]` is reported as
   **UNEXPLAINED**. Simulated against §8.6, the window as it ran accounts for
   `3..3` against an observed delta of 3; the old fixed `0..2` flagged it. A
   clean window accounts for `2..2`; a lost enable response for `1..3`; an
   enable that aborts on a precondition for `0..0`, so any restart at all is
   then flagged.
6. **Payload hashes recomputed**, and verified end to end out of the committed
   file — each wrapper decompresses to its body byte for byte and its embedded
   `EXP` matches:

   | body | sha256 |
   | --- | --- |
   | `twogate-enable.sh` | `093bbd27e431c62bace77b6a680b38b83c7dc999a68393a3e34b342fc94e5054` |
   | `twogate-restore.sh` | `53e8760c9e402ecaf4af12011ae01a84ee90eeb25a66a69f770a69d433726ac4` |
   | `twogate-rollback.sh` | `7b0f5742888f1d1b22b691d6ff523a57892551a9de6d8658a801a7189bbc0e17` |

7. **Every backup, failsafe, worker and single-write restriction is
   preserved**, unchanged, and still asserted by the R- and W-cases of
   `test-twogate-payloads.ps1`.

## §10.1 Three further defects, found by matching rather than reading

Checking the window's assertions **against** the payload bodies — instead of
reading either — found three stale one-gate marker names left behind when the
two-gate bodies were written:

| `E1-window-v10.ps1` asserted | the body prints | what it would have done |
| --- | --- | --- |
| `STAGEA-RESULT=OPEN-AWAITING-TOKEN-TESTS` | `TWOGATE-RESULT=BOTH-OPEN-AWAITING-TOKEN-TESTS` | declared a **successful** enable a failure and rolled it back |
| `RESTORE-RESULT=DISABLED-CONFIRMED` (restore2) | `RESTORE2-RESULT=DISABLED-CONFIRMED` | never recognised a successful fail-closed restore; always fell through to the unconditional rollback |
| `RESTORE-RESULT=DISABLED-CONFIRMED` (rollback) | `RESTORE2-RESULT=DISABLED-CONFIRMED` | never set `$disabled` from the payload's own report |

All three were masked in §8 because the enable payload exited non-zero earlier
and the restoration verdict is computed from the independent HTTP checks rather
than from `$disabled`. The first would have cost the **next** window.

## §10.2 Controls

`scripts/d5b/test-twogate-payloads.ps1`: **P5 inverted** — no `/proc` value may
be an acceptance condition in any body — with **P5n**, a positive control that
replays both real defects (`test "$PVS" = on || OK=0` and
`if test -z "$PVS" -a -z "$PEE"; then`) and requires P5 to reject them. **P6**
asserts all four halves of the per-gate transition; **P7** the file-level write;
**P8** is the negative control proving the transition evidence **cannot** pass
with both gates shut while remaining satisfiable with both open; **P9** both
independent restoration checks. **M1–M5** assert marker-name agreement between
the window and the bodies, the new restart accounting, and the `/proc`
demotion. Every new assertion was mutation-tested offline: each key literal was
deleted in turn and the corresponding predicate was required to fail (15 of 15
caught, 0 missed).

## §10.3 The standing pattern, again

Every defect in this programme was found by **running, hashing, matching or
counting** — never by reading. The `/proc` regression was invisible in review
and cost an attended window. Its mirror in the restore bodies was worse: it
**passed vacuously**, which is a wrong PASS rather than a visible failure, and
it had been doing so since the one-gate revision. The three marker mismatches
were in plain text in both files and were found only by comparing them
mechanically.

`$AUTHORIZED_TO_RUN` is `$false`. No gate is enabled, no timer is armed, no
SSM call was made for §10, nothing is deployed, and this document stays in
`docs/drafts/`: it is not filed, not merged, and mints no audit record.

Phase 1C remains **NO-GO**.

# §11. The second window's preflight refusal, and the artefact relocation (MEASURED, 2026-12-08)

## §11.1 The second attended window refused at preflight

Authorized by Evoni, "SECOND ATTENDED E1 WINDOW AUTHORIZATION" (2026-12-08),
against revision `96ed98954`. Armed at `f77083bbf` — one boolean and a dated
note, the only non-comment line in the diff — after five validations on the
laptop: `Get-FileHash` `6E98DDB9…2D9834D5`, `PARSE: OK`, payload suite 80/0,
decision suite 71/0, `AUTHORIZED_TO_RUN : $true`.

It stopped in the preflight, on one read-only SSM call
`b9c82502-5f85-4eeb-b8bd-2a16b010f013`:

```
BACKUP-NEW|yes
FAILSAFE-NEW|yes
   retained E1 backup : refused -- dev.env.pre-d5b-twogate already exists:
                        refusing to overwrite an unexplained file
```

**Both of this window's own artefact names were already occupied by the FIRST
window's retained residue** (§8.9). The refusal is correct: the preflight will
not overwrite an unexplained file at either of its own names, and the enable
payload carries the same refusal independently (`test ! -e "$B" || fail`), so
it was blocked twice over. It died on the backup; the failsafe file was the
next check (`:1179`).

**Nothing was changed on the box**: no dev.env write, no gate enabled, no timer
armed, no failsafe written. Everything else in the preflight was clean — both
routes 404 with their own codes, all four flag counts 0, dev.env 19 lines /
`ubuntu:ubuntu|600` / `f4840e3b…`, `episode-api online/31`,
`episode-worker online/1`, `VOICEWORKER-ONLINE|0`, HEAD `5cb75678…`.

This was a preparation failure on the agent's side, not a defect in the box or
the procedure: §8.9 recorded both artefacts as deliberately retained, and the
readiness note for the second window flagged the fixture-line constraint but
not this one. The preflight caught what the review did not.

## §11.2 Evoni's decision

"E1 Artifact Collision Decision" (2026-12-08): DECISION 1 **YES** to the
conditional **rename**, not deletion. DECISION 2: the second-window
authorization **remains open** because preflight stopped before any gate
enablement, timer arming, environment write or dialogue placement — but
execution is **PAUSED** until the collision is resolved and verified. Step 1:
disarm immediately, and *"do not rely on existing artifact names to prevent
execution."*

Why rename rather than rename-in-code: the backup name is **hardcoded in the
reviewed enable payload** (`twogate-enable.sh:13`, `B=$C/dev.env.pre-d5b-twogate`),
so changing it in code would change a reviewed payload and its hash, which her
condition 4 forbids. Freeing the names on the box leaves every payload, hash,
assertion and recovery path untouched.

## §11.3 Disarmed — Step 1

`f56588928`. One boolean, the only non-comment line in the diff:
`-$AUTHORIZED_TO_RUN = $true` / `+$AUTHORIZED_TO_RUN = $false`.

## §11.4 The relocation — Steps 2 to 4

`scripts/d5b/RELOCATE-w1-v1.ps1` at `8d6fde165`, CRLF
`A49A00A77893B834B7B999A72B303115B4118D8387C4A026E77824192DF62F6F`,
`PARSE: OK`. Three SSM calls:

| # | role | CommandId | status |
| --- | --- | --- | --- |
| 1 | the two artefacts, the baseline and both timers (read only) | `477c8eba-f834-4440-96c6-2ea9801d6b5c` | Success |
| 2 | rename the two colliding artefacts to `.w1` | `0afaf0b3-f268-435c-bc7d-aaac0ff6b9cf` | Success |
| 3 | independent confirmation after the rename (read only) | `2ae67df1-4050-4bf0-88d0-ee866ca9252e` | Success |

**All eleven Step 2 conditions PASS.** The three that matter most:

```
DEVENV-SHA|f4840e3b60bb419d8c1420c5ab010d0a11818138f4ab1e022e7cfd6e9db58612
SRC-B-SHA|f4840e3b60bb419d8c1420c5ab010d0a11818138f4ab1e022e7cfd6e9db58612
RETAINED-B-SHA|f4840e3b60bb419d8c1420c5ab010d0a11818138f4ab1e022e7cfd6e9db58612
```

The two-gate backup is **byte-identical** to the live dev.env — measured as a
plain whole-file sha256, not inferred from the filtered fingerprint — and so is
the retained Stage A backup. All three are the same 643 bytes. Nothing of value
could be lost by renaming it.

Both failsafe units were **gone, not merely idle**: `LoadState not-found`,
timer and service `inactive`, `NextElapseUSecMonotonic infinity`, realtime
empty, `LastTriggerUSec` empty, 0 listed — for the two-gate *and* the retained
unit. A timer is treated as quiet only when all of those agree, because
`is-active` alone returns `inactive` for a unit that never existed.

The rename itself (call 2), raw:

```
PRE-B|f4840e3b…|ubuntu:ubuntu|600|643
PRE-F|8ff73bda534a97345e1b0cb44c1c9639c450f1983b702516f9450a5cff640823|root:root|700|3448
MOVE-RC|0|0
POST-B-EXISTS|yes   POST-F-EXISTS|yes
OLD-B-FREE|yes      OLD-F-FREE|yes
POST-B|f4840e3b…|ubuntu:ubuntu|600|643
POST-F|8ff73bda…|root:root|700|3448
MTIME-B|2026-12-08 11:33:21.683087554 +0000
MTIME-F|2026-12-08 14:48:59.583428945 +0000
MOVE-RESULT=RELOCATED-CONFIRMED
```

sha256, owner, mode, size **and mtime** are identical on both sides of each
rename, which is what a rename within one directory must produce; the payload
aborts if any differs. `8ff73bda…` is the same wrapper hash the timer probe
confirmed on the box during the first window (§8.8).

| from | to |
| --- | --- |
| `/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate` | `…/dev.env.pre-d5b-twogate.w1` |
| `/root/d5b-e1-twogate-failsafe.sh` | `/root/d5b-e1-twogate-failsafe.sh.w1` |

Step 4, on a separate read-only call: `SRC-B-EXISTS|no`, `SRC-F2-EXISTS|no`
(both original names free), `DST-BW-EXISTS|yes`, `DST-F2W-EXISTS|yes`,
dev.env `19 / ubuntu:ubuntu|600 / f4840e3b…` unchanged, `APPENV-SHA|8083256607…`
unchanged, `GATE-VS|404|VOICE_STUDIO_OFF`, `GATE-EE|404|EPISODE_EDIT_OFF`,
`AUTH-GUARD|401`, `/health 200`, both timers still quiet, `PROBE-LISTED|0`,
`PM2INV|episode-api|online|31`, `PM2INV|episode-worker|online|1`,
`VOICEWORKER-ONLINE|0`, `WORKER-SAYS-DISABLED|1`,
`REVISION|5cb756789dad23383dd8001dc4ec8132340bd0b2`.

`episode-api` restarts stayed at **31** across all three calls: the relocation
restarted nothing. **Both retained Stage A artefacts are untouched**
(`ubuntu:ubuntu|600|643` and `root:root|700|2428`). Nothing was deleted; both
relocated files remain on the box under `.w1`.

## §11.5 Three defects in the relocation script, all caught before they acted

The script refused twice before it succeeded. Each refusal was its own
interlock or verdict logic rejecting a defect in its own payload, and **no run
changed anything on the box** until every condition passed.

| run | refusal | cause |
| --- | --- | --- |
| 1 (`da9874a8`) | `NOT CONFIRMED: installed revision unchanged`, `REVISION|` empty | the probe named an invented repository path `/home/ubuntu/episode-control`; the reviewed payloads use `A=$H/episode-metadata` |
| 2 (`e0e4cd89`) | `BLOCKED: $B is not assigned the authorized literal` | the file is CRLF in a Windows working tree, and in .NET multiline mode `$` matches only before `\n`, so `^B=<literal>$` cannot match a line ending `<literal>\r\n` |

The second had a **silent** twin: the rule meant to catch a retargeted `.w1`
destination is `^BW=(\S*)$`, which under CRLF never matched, so its `foreach`
body never ran — and a pattern that never matches reads as "nothing forbidden
found". A visible refusal cost one run; that one was checking nothing at all.
The offline mirror had passed because the agent's checkout is LF and the
laptop's is CRLF, so the mirror was not faithful to the bytes the rule sees; it
now runs every anchored rule against both line endings.

A third defect was found by recollection rather than by a run, and closed
before the second attempt: every `as()` call is now allowlisted as a **whole
command**, because checking the first word is not enough —
`git -C '<path>' checkout main` does not contain the substring `git checkout`.
This is the identical hole found earlier in `BASELINE-probe-v2` and the fix was
not carried across when this script was written. Five negative controls now
prove the rule fires on a `git checkout`, a `git reset` smuggled through single
quotes, a `pm2 restart`, an `rm -rf /` and a piped shell.

## §11.6 Status

The collision is resolved and verified. Both of the second window's artefact
names are free; both relocated files are preserved under `.w1` with unchanged
content and metadata; the box is otherwise exactly as §9 left it.

`$AUTHORIZED_TO_RUN` is `$false` (`f56588928`). The second-window
authorization **remains open but PAUSED**, pending Evoni's review of this
relocation evidence; re-arming needs her word. No payload, hash, assertion,
recovery path, feature-gate rule, test threshold or fixture was changed. No
gate enabled, no timer armed, no Save Draft, no E2, no generation, no deploy.
This document stays in `docs/drafts/`.

Phase 1C remains **NO-GO**.

# §12. The resumed second attended window (MEASURED, 2026-12-08)

Authorized by Evoni, "Resume Second Attended E1 Window" (2026-12-08), on her
acceptance of the §11 relocation evidence. Re-armed at `c338d5443` (CRLF
`371391AE…8AAB29BC`), after `PARSE: OK`, payload suite 80/0, decision suite
71/0, `AUTHORIZED_TO_RUN : $true`. Disarmed after closure at `c88142e98`.

Failsafe armed **16:55:00 UTC**, expiry **17:55:00 UTC**. Ten SSM calls:

| # | role | CommandId | status |
| --- | --- | --- | --- |
| 1 | P1–P4, F1–F3, systemd, installed revision (read only) | `9e004933-242c-49d8-a4e2-f73c0836eacb` | Success |
| 2 | S1–S5 fixture state (read only) | `e2d11c55-0a50-45f4-9493-9d35fdaeecd1` | Success |
| 3 | write the failsafe wrapper | `e32ad02f-27c2-4937-bccc-61f591f9ba7f` | Success |
| 4 | arm two transient probe units at +90s | `b1024db8-da01-4f1e-b7ae-8830b25ed4fa` | Success |
| 5 | read the probe journal on a fresh connection | `ed8f2e26-e45d-4478-8302-ad8ef1ea9530` | Success |
| 6 | arm `d5b-e1-twogate-failsafe` at +60 min | `fd913a97-3233-4a69-a5c8-dea9f2b7fd65` | Success |
| 7 | **enable both gates** | `295f4e86-6c97-478d-9228-eda22319e5d4` | **Success, rc 0** |
| 8 | `restore2.sh` (fail-closed, pre-state asserted) | `c662df46-a259-4b2f-b08e-8855aad9f12f` | **Success, rc 0** |
| 9 | verify both gates disabled, inventory, flags, health | `634a76ed-8d80-4492-b47e-dc2c76d232d5` | Success |
| 10 | clear the failsafe (every assertion passed) | `41a924f5-09d2-49a2-b0b4-42229e79b2f7` | Success |

## §12.1 The collision is gone, and the preflight says so

```
BACKUP-RETAINED|yes   BACKUP-NEW|no
FAILSAFE-RETAINED|yes FAILSAFE-NEW|no
   retained E1 backup   : confirmed -- dev.env.pre-d5b-stageA preserved, dev.env.pre-d5b-twogate free
   retained E1 failsafe : confirmed -- retained failsafe untouched
```

The whole preflight passed for the first time in the two-gate programme: P1–P4,
F1–F3, S1–S5. The fixture is intact — one approval **IN FORCE**
(`cee9ba74-e998-4df9-b3d8-7a017f469660`), candidate live, revision latest,
association current, source sha256 matching, `script_seq` 2 vs 2, 0
reconfirmations, `S4 existing dialogue placements for beat 1 line 0: 0`.

## §12.2 **The revision-2 correction worked.** The enable payload passed its own acceptance block

```
TWOGATE-RESULT=BOTH-OPEN-AWAITING-TOKEN-TESTS
SCRIPT-RC=0
```

This is what §8 could never produce. Raw, from the payload:

```
   voice-studio gate before: 404 VOICE_STUDIO_OFF
   episode-edit gate before: 404 EPISODE_EDIT_OFF
   dev.env VOICE_STUDIO: 1 line(s), value 'on'
   dev.env EPISODE_EDIT: 1 line(s), value 'on'
   dev.env lines: 21 now, 19 in the backup (expect +2)
   pm2: episode-api online restarts 32          (was 31)
   episode-api pid after: 372840 (was 370886)
== A6 BOTH gates after, with no token, and the RUNNING process environment
   /voice-studio/:ep/studio no token: 401 AUTH_REQUIRED
   /episodes/:ep/edit no token:       401 AUTH_REQUIRED
   running process VOICE_STUDIO='' EPISODE_EDIT='' (INFORMATIONAL: dotenv
   sets these in memory at runtime, so /proc cannot show them)
```

Both gates transitioned, one dev.env write, one restart, `/proc` empty and
correctly carrying no weight. The three marker-name fixes of §10.1 also proved
out: v10 recognised `TWOGATE-RESULT=BOTH-OPEN-AWAITING-TOKEN-TESTS` and later
`RESTORE2-RESULT=DISABLED-CONFIRMED`, both of which it would have missed before.

## §12.3 What failed: the ADMIN access token was rejected

```
   voice-studio/:ep/playable : HTTP 401 code=AUTH_INVALID_TOKEN
   episodes/:ep/edit         : HTTP 401 code=AUTH_INVALID_TOKEN
   verdict : unconfirmed -- neither gate confirmed open, but the enable
             command WAS sent: treat BOTH as possibly enabled and restore
```

`AUTH_INVALID_TOKEN` is not `AUTH_REQUIRED`. Per
`src/middleware/auth.js:560-648`, `requireAuth` emits `AUTH_REQUIRED` when
there is no Authorization header, `AUTH_INVALID_FORMAT` when the header is not
`Bearer <token>`, `AUTH_SERVICE_UNAVAILABLE` (503) when Cognito or JWKS cannot
be reached, and **`AUTH_INVALID_TOKEN` when the header was well formed and the
verifier rejected the token** — "invalid or expired".

So the request reached `requireAuth`, which is itself further proof the gates
were open; the **credential** was not accepted. The token was 1155 characters,
the same length as the one the §8 window used at 14:52 UTC, and this one was
pasted at about 16:56 UTC — consistent with an access token reused past its
lifetime, though its issue time was not measured and that remains inference,
not evidence.

Nothing about the gates, the box, the fixture or the procedure misbehaved. The
window stopped exactly where it should: `EnableVerdict` returned
**unconfirmed** rather than refused — an uncertain measurement must never read
as "the gate was not enabled" — and the restoration ran on `FlagAttempted`.

## §12.4 Restoration: complete, and every assertion passed

`restore2.sh` ran properly this time rather than aborting, because the
pre-state was genuinely a clean two-gate-open state:

```
   dev.env VOICE_STUDIO: 1 line(s), value 'on'   app.env: 0 line(s)
   dev.env EPISODE_EDIT: 1 line(s), value 'on'   app.env: 0 line(s)
   voice-studio gate now: 401 AUTH_REQUIRED
   episode-edit gate now: 401 AUTH_REQUIRED
== R2 remove BOTH flag lines in ONE edit
   lines: 19 now, 19 in the two-gate backup
   diff against the two-gate backup (NOTHING expected):
     (end of diff)
== R3 restart episode-api ONLY          pm2: episode-api online restarts 33
== R4 verify BOTH gates restored
AFTER-VS|404|VOICE_STUDIO_OFF
AFTER-EE|404|EPISODE_EDIT_OFF
RESTORE2-RESULT=DISABLED-CONFIRMED
```

Independent verification (call 9) and the assertion block:

| assertion | result |
| --- | --- |
| restoration verdict | **confirmed** — both gates closed and dev.env byte-identical to the baseline |
| unauth `/studio` = 404 + `VOICE_STUDIO_OFF` | True |
| unauth `/edit` = 404 + `EPISODE_EDIT_OFF` | True |
| AUTHORITATIVE: both routes as served, unauth **and ADMIN** | True |
| dev.env unchanged apart from the flag lines | True — 19 → 19, `ubuntu:ubuntu|600`, `f4840e3b…` → `f4840e3b…` |
| app.env | `8083256607…` before and after, UNCHANGED |
| `episode-api` healthy | True |
| **process inventory preserved** | **True — restarts +2, accounted for (window accounts for 2..2)** |
| `episode-voice-worker` absent or offline | True |
| `episode-worker` reports generation disabled | True |
| retained backup and failsafe present | True |
| probe units collected | True |

**The corrected restart accounting's first live measurement.** It printed its
own working: `enable payload: restarted episode-api (confirmed, 1)` and
`restore2.sh: restarted episode-api (confirmed, 1)`. The old fixed `0..2`
tolerance would also have passed 2, but by luck rather than by accounting;
§8's chain of 3 is what it could not model.

Because every assertion passed, the window **cleared its own failsafe** (call
10) instead of leaving it armed: `CLEAR-STOP-RC|0`,
`CLEAR-LOADSTATE|not-found`, timer and service `inactive`,
`CLEAR-NEXT-MONO|infinity`, `CLEAR-ARMED-COUNT|0`. No separate closure step was
needed, unlike §9. Note that the FINAL REPORT's
`VERIFY-TIMER-TWOGATE-ACTIVE|active` line is the value measured at call 9,
*before* the clear; call 10 is the final state.

## §12.5 The failsafe mechanism, re-proven on the new wrapper

The probe fired with no client attached and confirmed the wrapper's own
sha256 — this time `05d4dc1d80c1ca5d2be5e1d5ba708efb4132657f2d4ba215cfd9c2f3f1d2561c`,
which differs from §8.8's `8ff73bda…` because the wrapper carries the revised
rollback payload hash `7b0f5742…`. The journal shows both the 14:51 entries
from the first window and the 16:54 entries from this one, so the read was
genuinely of the unit's own history.

## §12.6 What did not happen

- **No dialogue was placed.** `initial edit_revision` and `final edit_revision`
  empty, `placement item_id` empty. The window stopped at
  `enable payload applied`, before the operator step; the Editor was never
  opened in a browser.
- `POST /versions : NOT PERFORMED`. `E2 : NOT PERFORMED`.
- **Playback remains NOT TESTED.** §6 stands.
- No deploy, no migration, no database write, no fixture change, no deletion.

## §12.7 Status, and the one thing a retry needs

The procedure is now proven end to end **up to the token**: preflight, fixture,
failsafe wrapper, timer probe, arming, both gates opening, enablement evidence
accepted by the payload's own acceptance block, full restoration with every
assertion passing, and automatic failsafe clearance. The only unproven step
remaining is the one this window was for — the manual placement and audible
playback — and it was blocked by a rejected credential, not by code.

A retry needs **a fresh ADMIN access token and nothing else in any script**.

Two things to settle before any next attempt:

1. **The artefact collision will recur.** This window again left
   `dev.env.pre-d5b-twogate` and `/root/d5b-e1-twogate-failsafe.sh` (3984
   bytes) on the box, so the preflight will refuse again exactly as in §11.1.
   `RELOCATE-w1-v1.ps1` hardcodes the `.w1` destinations, which are now
   occupied, so a next relocation needs `.w2` destinations — a change to that
   script's four path constants only, touching no payload or hash.
2. **The token is checked too late.** It is pasted *after* the failsafe is
   armed and used *after* both gates are enabled, so a bad credential costs an
   arming, an enable and two restarts. Validating it against an already
   existing authenticated route that is not behind either gate — the same
   `/api/v1/shows` the preflight already probes for its 401 guard — before
   PHASE 6 would have stopped this window before it touched anything. That is
   a change to `E1-window-v10.ps1` and is **not** prepared: it needs Evoni's
   authorization.

`$AUTHORIZED_TO_RUN` is `$false` (`c88142e98`). The resumed authorization is
spent and was explicitly not authorization for a third window. This document
stays in `docs/drafts/`.

Phase 1C remains **NO-GO**.

---

# §13 Early credential precheck, and the `.w2` artefact preservation — prepared offline

Authorized by Evoni, **"E1 Token Precheck and Artifact Preservation"**
(2026-12-08): Priority 1, *offline preparation only* of an early token
precheck; Priority 2, a controlled relocation to `.w2`; Priority 3, this
record. `$AUTHORIZED_TO_RUN` stays `$false` throughout. No SSM call was made
for Priority 1.

## §13.1 The inspection Evoni required, and what it overturned

> "Inspect the existing `GET /api/v1/shows` route to determine exactly what a
> successful response proves."

It proves **less than §12.7 item 2 assumed**. `src/routes/shows.js:128` is

```js
router.get('/', requireAuth, async (req, res) => {
```

— `requireAuth` **alone**, with no `authorize([...])`. A 200 from it therefore
proves that the verifier accepted the token and proves **nothing whatever**
about ADMIN membership. §12.7 item 2 named that route as the precheck; that
recommendation was wrong on the authorization half, and the instruction's own
condition — *"Do not treat any authenticated 200 response as proof of ADMIN
membership without supporting source evidence"* — is what the inspection
confirms rather than contradicts. The correction is recorded here rather than
by editing §12.7.

Three further facts from source, all at the deployed pin
`5cb756789dad23383dd8001dc4ec8132340bd0b2`:

1. **`requireAuth` cannot be degraded.** `src/middleware/auth.js:621`:
   *"requireAuth is strict — no degradeOnInfraFailure option."* That option
   exists only on `optionalAuth` (`auth.js:310-311, 436-441`), where an
   infrastructure failure may set `req.user = null` and call `next()`. There is
   therefore **no path** on which an unverified request reaches a
   `requireAuth` handler, which is what makes a 200 mean something.
2. **`authorize(['ADMIN'])` is the authoritative group test.**
   `auth.js:509-531` reads `req.user.groups`, which `requireAuth` fills from
   the **verified** token claims (`auth.js:601-607`,
   `groups: decoded['cognito:groups'] || decoded.groups || []`), and refuses a
   non-member with **403 `AUTH_GROUP_REQUIRED`**. It is the same mechanism the
   window's later ADMIN requests depend on, which is why it is the right thing
   to precheck.
3. **`/shows` has a third outcome.** Its handler can answer **503**
   `{error:'Show model not loaded'}` while models initialize — emitted *after*
   `requireAuth` passed, so that 503 is a service answer and not an
   authentication answer. A precheck that read 503 as a credential failure
   would be wrong.

## §13.2 The probe chosen, and why

`GET /api/v1/admin/rate-limit-refusals` — `src/routes/admin.js:53`, mounted at
`src/app.js:742`:

```js
router.get('/rate-limit-refusals', requireAuth, authorize(['ADMIN']), (req, res) => {
```

It is read-only in the strongest sense available: a **synchronous** handler
reading only this process's in-memory refusals list. No database, no fixture,
no write, and no rate limiter of its own (`queryLimiter` in that file is not
applied to it). It is present at the deployed pin, verified with
`git cat-file`. A 200 from it is the authoritative confirmation that the token
is accepted **and** carries ADMIN.

## §13.3 Where it runs

`E1-window-v10.ps1` previously read the token *after* PHASE 6 armed the
failsafe and used it *after* both gates were enabled — which is how §12 spent
one arming, one `dev.env` write and two `episode-api` restarts on an expired
credential. The token read has been **moved** (not copied; asserted by test
AP17) to immediately after `Step 'fixture state confirmed'`, which is:

* before **PHASE 6**, the failsafe arming;
* before **PHASE 5**, the probe timer — so before *any* timer arming;
* before **PHASE 4**, the wrapper file — so before *any* write to the box;
* before the `try {` that opens the restoring region — so before any
  environment change of any kind.

A refusal there therefore costs nothing and needs no restoration: the `Die`
leaves the box exactly as PHASES 0-3 measured it. The ordering is asserted
textually by test AP16 against the four phase markers and the `try` comment,
so a future reorder fails offline.

The later authenticated checks are **unchanged**: A1-A6, the placement checks
and the ADMIN-side restoration confirmation all still run, against the same
in-memory header.

## §13.4 The decision table

`AuthPrecheckVerdict` lives inside the `GATE-DECISIONS` region, so
`test-twogate-decisions.ps1` extracts and executes the shipped text. It is
pure: two measured `(status, code)` pairs in, one verdict out.

| ADMIN probe | meaning | state |
|---|---|---|
| 200 | token verified **and** ADMIN claim present | **confirmed** |
| 401 `AUTH_INVALID_TOKEN` | the verifier rejected the token as invalid or expired | refused |
| 403 `AUTH_GROUP_REQUIRED` | verified, but no ADMIN group in the claims | refused |
| 401 `AUTH_REQUIRED` / `AUTH_INVALID_FORMAT` | our own header never arrived, or is malformed | refused |
| 503 `AUTH_SERVICE_UNAVAILABLE` | Cognito/JWKS unreachable | unconfirmed |
| 500 `AUTH_CONFIG_MISSING` | authentication misconfigured on the box | unconfirmed |
| 404 | the probe route is not served by the deployed revision | unconfirmed |
| 0, or anything else | no credential verdict was given | unconfirmed |

Only **confirmed** lets the window continue. The two failing states are kept
apart on purpose: *refused* is a verdict on the credential, *unconfirmed* is
not, and the script prints different guidance for each. A `/shows` 200 is
never allowed to rescue a non-200 ADMIN answer; and where the ADMIN probe says
200 while `/shows` reports 401, 403 or `AUTH_SERVICE_UNAVAILABLE`, the pairing
is impossible and reads **unconfirmed** rather than confirmed.

The token is never printed (only its length), never written to disk, and
`Scrub()` already redacts `Bearer` material from everything the script prints.
No application authentication code was touched.

## §13.5 Controls, with no live credential

Eighteen new cases, `AP1`-`AP18`, in `test-twogate-decisions.ps1`. Every input
is a synthetic `(status, code)` pair of exactly the shape `TryApi` returns:

* **AP1** positive control — ADMIN 200 with `/shows` 200 is confirmed.
* **AP2** the **expired-token** outcome, the pair §12.3 actually measured:
  401 `AUTH_INVALID_TOKEN` is *refused* and names the code.
* **AP3** the **non-ADMIN** outcome: 403 `AUTH_GROUP_REQUIRED` is *refused*
  even though `/shows` returned 200 — the condition Evoni named.
* **AP4/AP5** service unavailability and misconfiguration are *unconfirmed*,
  not refused.
* **AP6** our own header defects are refusals.
* **AP7/AP8** no answer, and an undeployed probe route, are *unconfirmed*.
* **AP9** a `/shows` 503 (models initializing) does not block a good ADMIN 200.
* **AP10** the three impossible pairings are *unconfirmed*.
* **AP11** property: for **every** non-200 ADMIN answer, a `/shows` 200 never
  confirms.
* **AP12** property over a 14 x 6 x 5 matrix: `Ok` is true only when the ADMIN
  probe returned 200, `Ok` and `State` never disagree, and every verdict
  carries a reason.
* **AP13** rejection and unavailability never share a state.
* **AP14** codes are compared **case-sensitively** (`-ceq`): `auth_group_required`
  is not read as the known code.
* **AP15** no verdict text can carry `Bearer`, a JWT prefix or a URL.
* **AP16/AP17/AP18** the placement, the single token read, and that a failed
  precheck actually stops the window.

The AP cases mirror in Python as well, with the `-like` wildcard semantics
reproduced — which caught one real defect before shipping: `Says $v
"authorize(['ADMIN'])"` can never match, because PowerShell `-like` reads
`['ADMIN']` as a character class, not literal text. The assertion was silently
unfalsifiable in exactly the way §10.3 describes. It is now
`Says $v 'returned 200 through requireAuth'`.

## §13.6 Priority 2 — `RELOCATE-w2-v1.ps1`, prepared, not yet run

`RELOCATE-w1-v1.ps1` (§11.4) with the two destinations moved from `.w1` to
`.w2` and four conditions added. Sources and destinations:

| | source | destination |
|---|---|---|
| backup | `/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate` | `…dev.env.pre-d5b-twogate.w2` |
| failsafe | `/root/d5b-e1-twogate-failsafe.sh` | `/root/d5b-e1-twogate-failsafe.sh.w2` |

The `.w1` preconditions are kept verbatim: both gates disabled as served,
`dev.env` at the established baseline (`f4840e3b…`, 19 lines,
`ubuntu:ubuntu|600`), the two-gate backup byte-identical to `dev.env`,
`app.env` unchanged, both failsafe units neither live nor pending, both
retained Stage A artefacts present, both sources present with hash, owner and
mode read, both `.w2` destinations **absent**, and the installed revision
unchanged. Added:

1. **The `.w1` pair is itself retained now.** It is asserted present and
   readable before the rename, and its hash *and* metadata are asserted
   unchanged afterwards — judged against what this same script measured on the
   earlier call, not against any remembered constant. `.w1` is also added to
   the interlock's retained-artefact guard list.
2. **The failsafe source is asserted to be the second window's wrapper byte
   for byte**, sha `05d4dc1d80c1ca5d2be5e1d5ba708efb4132657f2d4ba215cfd9c2f3f1d2561c`,
   3984 bytes. That value is **derived, not remembered**: the wrapper's bytes
   *are* the `UNCOND2_CMD` constant at `E1-window-v10.ps1:1125` (PHASE 4 writes
   it with `printf %s <base64> | base64 -d`), so its sha256 follows from the
   shipped text — and it computes to exactly what §12 measured as
   `WRAPPER-SHA|`.
3. **No destination may be a `.w1` path**, and all four paths are asserted
   pairwise distinct.
4. The closure verdict now also requires `.w1` preservation.

The interlock is unchanged in substance and still refuses everything but the
two authorized renames and the read-only verbs. Its Python mirror was re-run
against the `.w2` script, including the CRLF controls that cost §11.5 a run:
each of the four literal-assignment rules is proven to match **after**
normalization and to **miss before** it, so the normalization is load-bearing
and tested. 0 failures.

## §13.7 Laptop verification of the revision at `343a8bf05`

| check | result |
|---|---|
| `E1-window-v10.ps1` SHA-256 (CRLF) | `F3CE956F79C379C975035DFE34E8DD7C97B30A0F3446212C7AD0314F2F5F4664` — as predicted |
| `test-twogate-decisions.ps1` SHA-256 | `A4D9B385693257D29B9FC6773D42EBBE93A24A49D6BE41839F7B77C405C6D292` — as predicted |
| `RELOCATE-w2-v1.ps1` SHA-256 | `3E8F5C53EB04BE802F69B168B69D4076DF4F59F8036F807F2A7443C457830446` — as predicted |
| PowerShell 5.1 parse, both scripts | `PARSE: OK` |
| `test-twogate-decisions.ps1` | **passed 89, failed 0** (71 existing + 18 AP) |
| `test-twogate-payloads.ps1` | **passed 80, failed 0**; `AUTHORIZED_TO_RUN : $false` |

All eleven GATE-DECISIONS functions extracted, the region still asserted pure,
and `A1` still finds exactly one `$AUTHORIZED_TO_RUN` literal, set to `$false`.

## §13.8 The `.w2` relocation — **performed and confirmed**, 2026-12-08 17:26-17:27 UTC

Three SSM calls, two of them read-only:

| step | command id |
|---|---|
| 2 — read-only inspection | `61566495-9c0d-4183-a9aa-4c6f9879d0f5` |
| 3 — the two renames | `e2e88237-36b5-40e2-bb96-5e29821d6147` |
| 4 — independent confirmation | `9d7e728f-96b4-4717-b34e-781f113823e6` |

**All fourteen Step 2 conditions PASS**, the eleven carried over from `.w1`
plus the three added here. Measured, not assumed:

- Both gates disabled as served, unauthenticated: `GATE-VS|404|VOICE_STUDIO_OFF`,
  `GATE-EE|404|EPISODE_EDIT_OFF`, `/health 200`, `AUTH-GUARD|401`.
- `dev.env` at the established baseline: `f4840e3b…`, 19 lines,
  `ubuntu:ubuntu|600`; all four flag counts 0; `app.env` `8083256607b4…`.
- The two-gate backup byte-identical to `dev.env` **and** to the retained
  Stage A backup — all three `f4840e3b…`, 643 bytes.
- Both failsafe units `not-found` / `inactive` / `infinity`, listed 0,
  `LastTrigger` empty, no probe unit.
- Installed revision `5cb756789dad23383dd8001dc4ec8132340bd0b2`, unchanged.
- `episode-api` restarts **33 before and 33 after** — the relocation restarted
  nothing. (31 at the `.w1` relocation, +2 from the §12 window: the chain
  accounts for every one.)

**The derived wrapper hash was right.** §13.6 pinned the failsafe source at
`05d4dc1d80c1ca5d2be5e1d5ba708efb4132657f2d4ba215cfd9c2f3f1d2561c`, 3984
bytes, computed from the `UNCOND2_CMD` constant rather than remembered. The
box measured `SRC-F2-SHA|05d4dc1d…` and `SRC-F2-META|root:root|700|3984`. That
condition passed on a value no human typed from memory.

**The three windows' wrappers are genuinely different files**, which is why
preserving each matters rather than deleting any:

| artefact | sha256 | size | owner/mode |
|---|---|---|---|
| Stage A `/root/d5b-e1-failsafe.sh` | *(not re-hashed; preserved)* | 2428 | `root:root 700` |
| `.w1` (first two-gate window, revision 1) | `8ff73bda534a97345e1b0cb44c1c9639c450f1983b702516f9450a5cff640823` | 3448 | `root:root 700` |
| `.w2` (second window, revision 2) | `05d4dc1d80c1ca5d2be5e1d5ba708efb4132657f2d4ba215cfd9c2f3f1d2561c` | 3984 | `root:root 700` |

**The renames changed no byte.** `PRE-B` equals `POST-B` and `PRE-F` equals
`POST-F` on sha256, owner, mode *and* size, and both mtimes are identical
across the move (`2026-12-08 14:53:00.483193003 +0000` for the backup,
`16:52:06.233216953 +0000` for the failsafe). `MOVE-RC|0|0`,
`OLD-B-FREE|yes`, `OLD-F-FREE|yes`, `MOVE-RESULT=RELOCATED-CONFIRMED`.

**`.w1` preserved, proven against this script's own earlier measurement** and
not against any constant: backup `f4840e3b…` before and after, failsafe
`8ff73bda…` before and after, metadata identical,
`.w1 pair preserved unchanged : True`. Both Stage A artefacts still present
and unchanged in metadata. `episode-worker` online with 1 restart,
`episode-voice-worker` absent, `WORKER-SAYS-DISABLED|1`.

Step 4 confirms both old names are free (`SRC-B-EXISTS|no`,
`SRC-F2-EXISTS|no`, hashes `absent`) and both `.w2` names present, with
`dev.env`, `app.env`, the gates, the timers, the workers and the revision all
unchanged. Verdict: **RELOCATION CONFIRMED**.

## §13.9 Status

Priority 1 is prepared and verified **offline only** — nothing was armed,
enabled, written or deployed for it, and no SSM call was made on its account.
Priority 2 is **done**: the next window's two artefact names are free, with
three generations of artefacts preserved side by side under no name, `.w1` and
`.w2`. Priority 3 is this section.

`$AUTHORIZED_TO_RUN` remains `$false`. No E1 execution, no Save Draft, no
`POST /versions`, no E2, no voice generation, no fixture change, no
application-code change, no deployment. This document stays in
`docs/drafts/`.

What a next attended window would need: **a fresh ADMIN access token and
nothing else in any script** — and it would now be proved, or refused, before
the window writes anything at all.

Phase 1C remains **NO-GO**.

---

# §14 The attended window of 2026-12-08 17:3x-17:4x UTC — the precheck worked; **the placement did not happen**

Authorized by Evoni, **"Prime Studios — E1 Attended Test Authorization"**
(2026-12-08), armed at `8be9a2aa4`, disarmed at `e3bff026c`.

## §14.1 The headline, stated plainly

**E1 is still unproven.** The operator answered `n` at the placement step, so
**no dialogue was placed** and **audible playback was NOT tested**. Nothing in
this window licenses a claim about the Editor's placement or playback
behaviour.

What *was* proven is the thing this window was prepared for: the credential is
now validated **before** the box is touched.

## §14.2 Pre-arming verification on the laptop

`E1-window-v10.ps1` SHA-256 `38B660AAA5130B9EEFA48645E935D2FF6254C8C76DD347E4B72C2B25A3F9569D`
as predicted, `PARSE: OK`, **89/0** decision tests, **80/0** payload tests with
`AUTHORIZED_TO_RUN : $true` and `A5` passing.

`A5` passing is not incidental. My first spelling of the authorization note ran
past the 1600 characters `A5` inspects above the constant, and the only other
occurrence of the word was lowercase, which `-cnotmatch 'AUTHORIZED'` rejects.
**The armed script would have failed its own arming-gate test.** The Python
mirror caught it before the commit; the note now ends with a one-line
`AUTHORIZED, armed: Evoni, …, 2026-12-08.` immediately above the constant.
Fourth entry in the §10.3 pattern: found by running a check, not by reading.

## §14.3 **The early precheck did its job**

```
== PRECHECK  the token is accepted AND carries ADMIN (before anything is written)
   GET /shows                      -> 200 (2xx)
       requireAuth ONLY: acceptance by the verifier, NOT ADMIN membership
   GET /admin/rate-limit-refusals -> 200 (2xx)
       requireAuth + authorize(['ADMIN']): the authorization decision
  REC: token precheck: confirmed -- ADMIN confirmed: the ADMIN-protected GET
       returned 200 through requireAuth + authorize(['ADMIN']); GET /shows answered 200
  ok: ADMIN credential confirmed before any write
```

It ran **after** PHASES 0-3 and **before** PHASE 4, exactly where §13.3 placed
it: no wrapper file, no probe timer, no failsafe, no `dev.env` change, no
restart had happened. Token length 1155, never printed. Had this token been
stale like §12's, the window would have ended there having written nothing —
against §12's cost of one arming, one `dev.env` write and two restarts.

The design point held under live conditions: `/shows` answered **200**, which
on its own proves only that the verifier accepted the token. ADMIN was decided
by the `authorize(['ADMIN'])` route, as Evoni required.

## §14.4 The ten SSM calls

| # | purpose | command id |
|---|---|---|
| 1 | P1-P4, F1-F3, systemd, revision (read only) | `0286efac-e76b-42f2-9917-95be56eb0b09` |
| 2 | S1-S5 fixture state (read only) | `ff6da96f-1585-471e-bc13-efbd3f55cd0b` |
| 3 | write the failsafe wrapper | `8973c97c-58ce-4466-80e4-3f9c10b3efee` |
| 4 | arm two transient probe units | `cba8e44d-ad8b-4b97-9d06-3433ddeb1356` |
| 5 | read the probe journal | `cde50cf1-6823-4c24-ae0d-d252f80b048f` |
| 6 | arm the 60-minute failsafe | `70cb0a87-f5c5-4172-a464-61f983f34677` |
| 7 | enable both gates | `b27c7335-c577-422f-b4f0-adaf62d46ecd` |
| 8 | `restore2.sh` | `28641a36-2717-4242-9f71-bcef22d644a3` |
| 9 | verify restoration | `7cb303c1-…-23a73d3c987d` — **partially transcribed**; the full id is in the operator's console output, which is authoritative. It is not reproduced in full here rather than guess the middle groups. |
| 10 | clear the failsafe | `f06d42f1-4e0f-44c2-b136-49510a1aaa39` |

## §14.5 Enablement — third successful two-gate open

One `dev.env` write, one restart, the payload's own acceptance block satisfied:
`TWOGATE-RESULT=BOTH-OPEN-AWAITING-TOKEN-TESTS`, `SCRIPT-RC=0`. Both gates
transitioned from `404` + their own codes to `401 AUTH_REQUIRED` unauthenticated,
and answered `200` as ADMIN. `episode-api` 33 → 34, pid 373063 → 374315.
`app.env` sha `8083256607b4…` identical before and after. `episode-worker`
online with 1 restart throughout; `episode-voice-worker` absent;
`GENERATION_WORKER_ENABLED` and `VOICE_FROM_FOOTAGE` absent from both files.

The failsafe was armed 17:39:39 UTC, expiring 18:39:39 UTC, with
`PROBE-UNITS|0` at arming. The probe journal shows both the previous window's
16:54:21 entries and this window's 17:38:31 entries — the probe units are
transient and the journal retains both; that is not an anomaly.

## §14.6 What the API reported with the gates open

- **A1** `GET /voice-studio/:ep/playable`: `script_revision sr1-2c235705c772…`,
  **1 playable take, 0 held**, approval `cee9ba74-…`, source
  `2f7450bb-…` / sha256 `72ec9529…` matching the window-5 record, `audio_url`
  signed `X-Amz-Expires=900` (present, not printed).
- **A2** `GET /episodes/:ep/edit`: `edit_revision 0`, 0 timeline items, **0
  dialogue placements**, 1 `voiceTakes` entry with `playable=True`,
  `state=current`, empty `reason`, beat 1 line 0.
- **A3** `GET /episodes/:ep/edit/findings`: `ready=False`, blocking 15,
  warning 0 — fourteen `scene_missing` (beats 1-14) plus
  **`dialogue_unplaced` for beat 1 line 0**, and no `dialogue_take_not_current`.
  The `scene_missing` findings are expected on this synthetic episode and are
  not asserted on.

So the system's own answer, up to the moment of placement, was that the
approved take was playable and the line was waiting to be placed. The script
stopped at the operator prompt; **no `POST /dialogue` was ever issued.**

## §14.7 Two lines of the final report that must not be misread

The template prints, unconditionally:

```
   placement item_id      : 
   placement retained     : yes (authorized; for a future E2)
   soft-delete route      : DELETE .../edit/dialogue/
   final edit_revision    : 
```

`placement retained : yes` is a **standing statement of policy** — that a
placement, if made, is not cleaned up — and not a measurement that one exists.
`item_id`, `final edit_revision` and the soft-delete id are empty because the
script stopped before any placement or any second read. The measured facts are
S4's `0` placements beforehand and no `POST` in the transcript. **No row was
written.** This wording should be tightened before a next window so the report
cannot be read as recording a placement that did not occur.

## §14.8 Restoration — complete, every assertion passed

`RESTORE2-RESULT=DISABLED-CONFIRMED`, `SCRIPT-RC=0`.

- Both flag lines removed in one in-place edit; `dev.env` **19 lines, diff
  against the two-gate backup empty**, owner/mode `ubuntu:ubuntu 600`,
  fingerprint `f4840e3b…` → `f4840e3b…`.
- `episode-api` restarted once more, 34 → 35, pid 374315 → 374547.
- Both gates independently confirmed shut over HTTP: `AFTER-VS|404|VOICE_STUDIO_OFF`,
  `AFTER-EE|404|EPISODE_EDIT_OFF`, unauthenticated **and** as ADMIN, plus
  `/voice-studio/status` 404 and the `/api/v1/shows` 401 guard.
- `app.env` unchanged. `episode-worker` online/1, `episode-voice-worker`
  absent, worker still reports generation disabled.
- **Restart accounting: `+2, accounted for (window accounts for 2..2)`**, with
  its working printed: the enable payload's restart and `restore2.sh`'s. 33 at
  preflight, 35 at verification.
- The `/proc` line is labelled informational and is explicitly noted as unable
  to fail — the §8.4 regression stays fixed.

**The failsafe cleared itself**, because every restoration assertion passed:
`CLEAR-LOADSTATE|not-found`, timer and service `inactive`,
`CLEAR-NEXT-MONO|infinity`, `CLEAR-ARMED-COUNT|0`, with the wrapper file
retained (`-rwx------ root root 3984`). No timer is live or pending.

## §14.9 Residue and status

Left on the box, deliberately: `dev.env.pre-d5b-twogate` and
`/root/d5b-e1-twogate-failsafe.sh` (3984 bytes, sha `05d4dc1d…`) — so the
collision will recur on any next attempt and a `.w3` relocation would be
needed, `RELOCATE-w2-v1.ps1` being the template. `.w1`, `.w2` and both Stage A
artefacts are untouched.

NOT PERFORMED: the dialogue placement, audible playback, Save Draft /
`POST /versions`, E2, voice generation, any fixture change, any deployment.

`$AUTHORIZED_TO_RUN` is `$false` (`e3bff026c`), disarmed immediately after
closure. This authorization is spent and expressly covers no further attempt.

## §14.10 The one thing this window cannot tell us

The script records the operator's answer, not the reason for it. Why the
placement did not happen — the tile absent, the lane not accepting the drop,
an error in the Editor, a deliberate stop, or something else — is **not
measured anywhere in this transcript** and must not be inferred. Until it is
stated, the defect (if any) is unlocated, and no fix, and no further window,
should be designed on a guess.

Phase 1C remains **NO-GO**.

---

# §15 "Missing Voice UI" — read-only audit of the existing Editor

Requested by Evoni, **"Prime Studios — Missing Voice UI Investigation"**
(2026-12-08): she could not see a Voice tab in the Episode Editor during the
§14 window. Read-only trace of the React components, routes, feature gates and
data flow. No application code changed, no gate enabled, no E1 retry,
`$AUTHORIZED_TO_RUN` still `$false`.

**The three files that matter are byte-identical at the deployed pin
`5cb75678` and at HEAD** (`frontend/src/pages/EpisodeEditor.jsx`,
`frontend/src/lib/editTimeline.js`,
`frontend/src/components/Episodes/EpisodeEditTab.jsx`), so what is read below
is what was served.

## §15.1 There is no Voice tab in the Editor, and there never was — by design

`AssetBrowser.jsx:36-44` declares the Editor catalogue's tabs, exactly seven:

```js
const TABS = [
  { key: 'assets', label: 'Assets' },
  { key: 'work', label: 'Existing work' },
  { key: 'scenes', label: 'Scenes' },
  { key: 'audio', label: 'Audio' },
  { key: 'graphics', label: 'Graphics' },
  { key: 'text', label: 'Text' },
  { key: 'transitions', label: 'Transitions' },
];
```

"Voice" is a pill on the **episode page**, not the Editor:
`utils/episodeTabs.js:46` — `{ key: 'voice', label: 'Voice', group: 'Make',
gate: 'voiceStudio' }` — which renders `<VoiceStudio episodeId embedded />` at
`EpisodeDetail.jsx:1454`. Voice Studio is where takes are recorded and
approved; the Editor is where an approved take is placed. Two places, two
names.

## §15.2 Where the Editor renders an approved take

Both from `episodeEditApi.takes` → `GET /api/v1/voice-studio/:ep/playable`
(`lib/episodeEditApi.js:119-125`), merged with the `/edit` payload's
`voiceTakes` for URL resolution (`EpisodeEditor.jsx:135-158`):

1. **Assets tab** (`AssetBrowser.jsx:196-205`) — the default tab
   (`useState('assets')`, `:121`) with the default **All** chip
   (`useState('all')`): an audio tile, name `Beat {beat} · line {index + 1}`,
   meta **"Approved take"**, a duration badge, an `AudioLines` icon.
2. **Audio tab** (`:235-253`) — under the heading **"Dialogue: approved
   takes"**, as a list row.

Both lists are `takeList`, filtered only by Beat Focus
(`focusBeat == null || t.beat_number === focusBeat`, `:134`). Beat Focus is
`useState(null)` and is not persisted, so it was off.

## §15.3 Yes, the UI hides voice controls when a gate is off — inconsistently

| gate | what the UI does | where |
|---|---|---|
| `EPISODE_EDIT` off | the whole Editor shows **"The episode edit is switched off"**, naming `EPISODE_EDIT` | `EpisodeEditor.jsx:649-660` |
| `VOICE_STUDIO` off | `takes()` maps the 404 to `{ available: false }`; the **Audio tab** says "Voice Studio is switched off here, so there are no approved takes to show" | `episodeEditApi.js:122`, `AssetBrowser.jsx:238` |
| `VOICE_STUDIO` off | the **Assets tab** says **nothing at all** and shows the chip `Audio (0)` | `AssetBrowser.jsx:182-206` |
| `VOICE_STUDIO` off | the episode page's **Voice pill is removed entirely** by `gatedTab` | `episodeTabs.js:111-114`, `EpisodeDetail.jsx:1330` |

## §15.4 Why the take was not visible — the verified mechanism

Two once-only reads, **neither of which re-probes when a gate flips
mid-session**:

**(a) The gate answer is cached for the life of the browser tab.**
`lib/voiceStudioApi.js:32-40`:

```js
export function voiceStudioMode() {
  modeOnce ||= api.get('/api/v1/voice-studio/status').then(
    (r) => (r?.data?.data?.on === true ? 'on' : 'off'),
    (err) => { if (err?.response?.status === 404) return 'off';
               console.error(...); modeOnce = null; return 'unknown'; });
  return modeOnce;
}
```

`modeOnce` is a module-level promise, documented at `:25` as *"asked once per
page load"*. A definite `'off'` is cached **permanently** for that tab — only
the failure path (`'unknown'`) clears it. `EpisodeDetail.jsx:139-144` asks
once, in an effect keyed on `[admin]`, and `voiceStudio` then stays `false`.
`gatedTab` therefore strips the Voice pill.

`VOICE_STUDIO` is off except inside a window. The window's own measurements
place the flip at **17:40 UTC**. Any tab that had loaded the app before then —
and the operator step's own wording invites exactly that, "sign in as ADMIN in
that browser if prompted" — had `'off'` cached and **could not show the Voice
pill without a full page reload**. That is precisely the symptom reported.

**(b) The Editor's own reads also fire once, on mount.** `useRead(...)` at
`EpisodeEditor.jsx:121-126`. An Editor opened before enablement gets
`edit.error` → the "switched off" page, and `takes` → `available: false`. It
does not re-read when the gate opens.

So the browser was answering from **before** the gates were enabled. What was
missing was a reload *after* enablement — and the operator step never said to
reload an app that was already open. **That gap is mine, not the
application's.**

## §15.5 What was found: one defect, one state limitation, one labelling gap

1. **Verified defect — a failed take read is silent on the default tab.**
   `AssetBrowser.jsx:239` renders `takes.error` **only inside the Audio tab**.
   The Assets tab renders `rawClips.error` (`:191`) but never `takes.error`, so
   a `/playable` read that failed for any reason other than 404 leaves the
   default tab showing the chip **`Audio (0)`** and no message. The UI asserts
   *zero takes* where the truth is *unknown* — the §10.3 pattern, in the UI.
   No test covers it (`takes.error` appears in exactly two places in
   `frontend/src`, neither a test).
2. **Verified state limitation — the permanent `'off'` cache** of §15.4(a).
   Correct for a flag that never changes while a page is open; wrong for an
   attended window whose whole purpose is to flip it. It is deliberate and
   documented, so it is a limitation rather than a bug, but it is the thing
   that hid the pill.
3. **Labelling and navigation.** Nothing in the Editor is called "Voice". The
   take is a tile under **Assets**, filed under the **Audio** chip and the
   **Audio** tab, labelled "Approved take". The Editor's own empty state links
   to `?tab=voice` (`:240`), so it knows the word and never uses it as a label.
   A person told to find a voice take will look for "Voice".

**Not a defect — permissions.** `canEdit = Boolean(edit.data) && admin` with
`admin = isAdmin(user)` (`EpisodeEditor.jsx:216-220`), and `isAdmin` tests
Cognito groups (`utils/authGroups.js:19-25`), matching `authorize()` in
`src/middleware/auth.js`. Worth knowing for a retry: `Placeable` with
`editable` false still **renders the tile** but with no drag and no `+` button
(`AssetBrowser.jsx:98-111`). A non-ADMIN browser session therefore looks like
"I can see it but cannot place it", which is a different symptom from the one
reported.

## §15.6 Voice Studio and the Editor use the same data, correctly

Both read `GET /api/v1/voice-studio/:ep/playable` — `voiceStudioApi.playable`
(`voiceStudioApi.js:50`) and `episodeEditApi.takes` (`episodeEditApi.js:119`)
— and key on `approval_id`. The Editor additionally re-checks the take against
the `/edit` payload before writing (`EpisodeEditor.jsx:383-386`):

```js
const take = edit.data.edit.voiceTakes?.[asset.id];
if (!take || !take.playable) {
  editor.say({ kind: 'error', text: `${asset.label}: this take is not the current approved one any more. …` });
  return;
}
```

and the `fromEdit` merge (`:139-150`) adds a take with no URL only for the one
recognised reason, `BUCKET_NOT_CONFIGURED`, with eligibility left to the
server. No duplication, no second source of truth, no divergent key.

## §15.7 Answers

- **Exact UI location**: `/episodes/addd05f8-0b80-43a9-a242-d6bcd9522154/editor`
  → **left media panel** → **Assets** tab (already selected) → **All** chip
  (already selected) → the audio tile **"Beat 1 · line 1"** with the meta
  **"Approved take"**. The same take is also under the **Audio** tab, below
  **"Dialogue: approved takes"**. There is nothing to find under a "Voice" tab
  in the Editor, and nothing is missing because there isn't one.
- **What should have been visible during the test**: the filter chips reading
  `Audio (1)`; one audio tile with a duration badge and an `AudioLines` icon;
  the tile draggable with a `+` button titled "Place Beat 1 · line 1 at the
  playhead"; a **Dialogue** lane in the timeline to drop it on. On the episode
  page, a **Voice** pill under **Make** — but only in a tab loaded *after*
  17:40 UTC.
- **Working as designed, or a defect?** The missing Voice tab in the Editor is
  **as designed**. What stopped the test was the §15.4 caching and
  mount-once reads, compounded by an operator step that did not say to reload.
  Separately there is **one verified defect** (§15.5 item 1) which did not
  cause this but would hide a take silently in future.
- **Smallest recommended correction** — in order of size, none of it
  application code:
  1. **Procedure, zero code**: the operator step should open the Editor *after*
     enablement, in a **hard-reloaded or fresh tab**, and should name the exact
     tile ("Assets tab → All → the tile reading *Beat 1 · line 1 / Approved
     take*") rather than "the Dialogue tile". That alone would have unblocked
     §14. It is a change to `scripts/d5b/E1-window-v10.ps1`'s printed text, not
     to the application, and it is **not made here**.
  2. **Smallest code change, if one is wanted later**: one line in
     `AssetBrowser.jsx`'s Assets tab mirroring `:239`, so a failed `takes` read
     is reported there instead of reading as `Audio (0)`, with a test. That is
     application code and is **not made here**.

Nothing about the gate design, the data flow or the two pages' division of
labour needs changing, and no second Voice tab should be created.

Phase 1C remains **NO-GO**.

---

## §16 The approved offline correction (Evoni, "Voice UI Audit Decision", 2026-12-08)

Evoni accepted §15 at `526f0029f` and approved one offline, operator-facing correction. No Voice
tab was created, no system duplicated, no application code touched, no gate enabled, no fixture
changed, and no further E1 execution authorized. `AUTHORIZED_TO_RUN` stays `$false`.
Committed at `1d67774d4`.

### §16.1 The operator step now names the places the take actually renders

The old step read "In the left panel find the Dialogue tile" and "Open: …/editor (sign in as ADMIN
if prompted)". §15 established that neither sentence describes the Editor: there is no Voice tab,
and the take renders as a tile in **Assets → All** ("Beat 1 · line 1" / meta "Approved take") and
as a row in **Audio** under "Dialogue: approved takes". The step now carries Evoni's seven numbered
instructions, including the one that cost the last window: open a **NEW** browser tab, because
`voiceStudioApi.js` caches a definite `'off'` for the life of a tab and the Editor's reads fire
once on mount, so a tab that was open before enablement keeps answering "off" however the operator
navigates (§15.4).

### §16.2 Three symptom gates before the placement question

The last window ended with a bare `n` and no located cause (§14.10). Three `Read-Host` gates now
precede the placement question — did the Editor load, is the tile visible, are the DIALOGUE lane
**and** a placement control both present — and each records a free-text symptom through `Scrub()`
and stops. Every answer but `y` still hard-stops, as before. Nothing else about the window's
gating, recovery, payloads, hashes or thresholds changed.

### §16.3 The report can no longer claim a placement it did not measure

§14.7 recorded that the final report printed "placement retained : yes" beside an empty
`item_id` and a soft-delete URL ending in nothing, in a window that placed nothing. Those four
lines are now gated on `$placementProven = (Measured $script:ItemId) -and (Measured $script:RevAfter)`
— the two values A6 validates with `NeedUuid`/`NeedInt` and sets only when exactly one placement
was found. Otherwise each prints `NOT PERFORMED`, with its reason.

### §16.4 Evidence

`test-twogate-decisions.ps1` goes from 89 to **93** cases: OP1 (the instructions name the new tab
and both real locations, and no Voice tab), OP2 (the three gates precede the placement question),
OP3 (each gate compares against `'y'`, records the symptom, scrubs it and dies), OP4 (the report
lines are gated on the two measured values, "retained : yes" exists exactly once, and the unproven
branch prints four `NOT PERFORMED` lines). Each was mutation-checked offline against the shipped
file: unconditional report lines, the Audio location dropped from the instructions, a symptom
recorded unscrubbed, and the lane/control gate moved after the placement question are all caught.
Windows SHA-256 (CRLF, what `Get-FileHash` shows) at `1d67774d4`:
`E1-window-v10.ps1` = `2252F5F89E9F89E3C6C7E65955477193A01DB3E58E6835E4AC9100AE398AB54B`,
`test-twogate-decisions.ps1` = `E692E2457428BD959C400C76671E50DBC40114E43FD8FAB432C8B885B7553F70`.
The PowerShell 5.1 parse and the two test runs are the laptop's to produce; this session has no
PowerShell and does not claim them.

### §16.5 Separately recommended, not implemented

A minimal proposal for showing `takes.error` in the Editor's default Assets view, instead of
printing `Audio (0)` and "No media here yet" on a read that failed, is filed beside this draft as
`docs/drafts/AssetBrowser_TakesError_AssetsView_Proposal_DRAFT_2026-12-08.md`. It is two lines in
`AssetBrowser.jsx` and awaits Evoni's separate approval. Nothing of it is implemented.

### §16.6 Still owed before any future window

A `.w3` relocation: the last window again left `dev.env.pre-d5b-twogate` and
`/root/d5b-e1-twogate-failsafe.sh` on the box.

### §16.7 Correction to §16.4 — two of the four new cases were broken, and the laptop found it

§16.4 above predicted `passed 93, failed 0`. The laptop returned **`passed 91, failed 2`** at
`50c48369f`. OP1 and OP4 passed; **OP2 and OP3 were defective tests**, not defects in the window
script, which was untouched and whose Windows SHA-256 matched the prediction exactly
(`2252F5F8…`), parsed (`PARSE: OK`), and whose payload suite was `80/80` with
`AUTHORIZED_TO_RUN : $false`.

The cause: both cases built their search strings as
`@("$" + "loaded = Read-Host", "$" + "seen = Read-Host", …)`. **PowerShell binds `+` across a comma
list**, so `"$"` was added to an *array* and stringified into one element —
`$loaded = Read-Host $seen = Read-Host $ctrl = Read-Host` — which appears nowhere in the file. OP2
threw on its first iteration; OP3's `IndexOf` returned `-1` and `Substring(-1, 700)` threw a .NET
error. Fixed at `458d67fc4` with single-quoted literals, which interpolate nothing and need no
concatenation, plus a named throw in place of each possible `-1` and one extra OP2 assertion that
the placement question still names the Dialogue lane.

**Why the offline mirror did not catch it.** The Python mirror of these four cases passed, and
would pass again: Python has no such precedence rule. A mirror proves what an assertion *means*;
it cannot prove that PowerShell parses it as written. That distinction has now cost two cases, and
the lexer used in this session gained a rule for this exact shape. The standing conclusion of this
programme holds and is reinforced: nothing is proven until it is run where it will run.

Revision `458d67fc4`, Windows SHA-256 (CRLF): `test-twogate-decisions.ps1` =
`067E533325B67A2EA15BB6455C1AD2E22B1D5B79E50EBDDCFB745BA240CE48A2`; `E1-window-v10.ps1` unchanged
at `2252F5F89E9F89E3C6C7E65955477193A01DB3E58E6835E4AC9100AE398AB54B`. The `93/0` claim stands
only once the laptop prints it.

### §16.8 Measured: the evidence §16.4 claimed, now produced on the laptop

At `b73a25c67`, 2026-12-08, Windows PowerShell 5.1:

- `Get-FileHash` — `test-twogate-decisions.ps1` =
  `067E533325B67A2EA15BB6455C1AD2E22B1D5B79E50EBDDCFB745BA240CE48A2`, and
  `E1-window-v10.ps1` = `2252F5F89E9F89E3C6C7E65955477193A01DB3E58E6835E4AC9100AE398AB54B`, the
  same value as before the test fix: the window script was not touched by it.
- `test-twogate-decisions.ps1` → **`passed 93, failed 0`**. Extraction unchanged: GATE-DECISIONS
  17054 chars, all 11 functions present, region pure. OP1-OP4 all pass.
- `test-twogate-payloads.ps1` → `passed 80, failed 0` at `50c48369f`, with
  `AUTHORIZED_TO_RUN : $false` and the three payload hashes still
  `093bbd27…` / `53e8760c…` / `7b0f5742…`; the fix touched no payload, so it was not re-run.
- `PARSE: OK` on `E1-window-v10.ps1` at the same hash.

The operator-instruction correction and the conditional report lines are therefore verified to the
same standard as the rest of the window: hashed, parsed, run, and mutation-checked. What is **not**
verified, and cannot be without another attended window, is that the corrected instructions lead an
operator to a visible tile, a placement and audible playback. That remains unproven and unauthorized.

---

## §17 AssetBrowser fix and `.w3` preparation (Evoni, 2026-12-08)

Evoni accepted the verified operator correction at `dacdbf8b2` and authorized two things: §2 of
the AssetBrowser proposal, and offline preparation of a `.w3` relocation. `AUTHORIZED_TO_RUN`
stays `$false`; no gate, timer, fixture, voice generation, Save Draft, E2, deployment or merge.

### §17.1 The Assets tab no longer asserts an absence it did not verify — `63b67e4e5`

Two lines in `frontend/src/components/EpisodeEditor/AssetBrowser.jsx`, inside the
`tab === 'assets'` branch only: `takes.error` renders through the existing error presentation
(`tle-empty tle-error`, `role="alert"`, `data-testid="tle-takes-unverified"`) and names the count
it contradicts, and `!takes.error` joins the confirmed-empty condition so "No media here yet"
withdraws while the read is unverified. Unchanged: `counts`, `takeList`, filtering, the
approved-take tile and its meta, `Placeable`, drag-and-drop, the Audio tab, every API and every
read. No Voice tab; no second data-fetching system; nothing in `src/`.

**Evidence.** `AssetBrowserTakesUnverified.test.jsx`, six scenarios, run with the precedent
Graphics suite: `Tests 15 passed (15)`. `npx vite build`: `built in 18.84s`. Both mutations of
proposal §4 were run against the real component: dropping `!takes.error` kills scenarios 2 and 6;
removing the error line kills 1 and 6; the file was restored byte-identical. The six scenarios are
**not** accompanied by in-file copies of the two conditions — a condition asserted beside itself
passes whatever the component does, so an earlier draft of that block was removed rather than
shipped. ESLint cannot parse JSX under this repo's root flat config (it errors the same way on
untouched lines of the same file), so the vitest run and the production build are the gates here.

### §17.2 `RELOCATE-w3-v1.ps1`, prepared and not run — `44e729c0a`

`RELOCATE-w2-v1.ps1` with the destinations moved to `.w3` and the `.w2` pair added to the retained
set, so **four** artefacts are now preserved rather than two. Each pair is asserted present and
readable before the rename and unchanged afterwards against this script's own pre-move measurement
(`$w1Kept -and $w2Kept`, both in the closing verdict); the interlock refuses any `mv` naming
either pair or the Stage A artefacts on exact word boundaries; the distinctness condition covers
all six paths and refuses a `.w1` or `.w2` destination. The pinned wrapper sha is **derived**: the
failsafe's bytes are the `$UNCOND2_CMD` constant in `E1-window-v10.ps1`, cited by name because the
line moved from 1125 to 1169 since the `.w2` run, re-derived today as 3984 bytes /
`05d4dc1d…2561c` — equal to the `.w2` value because the third window ran the same payload. If a
future window changes that constant, the pin must be re-derived from it, never carried forward.

**One real defect, found in preparation.** The MOVE payload's own `BW=` and `F2W=` were still
`.w2`. The interlock asserts those lines equal `$DST_B`/`$DST_F`, so the run would have been
refused rather than renaming onto an existing artefact — fail-closed, but the script would have
been unusable. Found by listing every remaining `.w2` occurrence and classifying each, not by
reading the diff.

**Evidence.** 88 offline checks, 0 failures: `bash -n` on both payloads; the 51 forbidden
substrings; the redirection, `rm`, `curl`, `systemctl` and `mv` rules; the four authorized
literals; both retained pairs' `READ` assignments and all twelve keyed echoes; the
CRLF-then-normalise pass with its negative control that the same rule misses without
normalisation; and the pinned sha and size read **out of the script** and compared to the
derivation, so a wrong constant fails even if its literal text was never listed. Six mutations
were run against the shipped file and all caught: MOVE destinations left at `.w2` (6 failures),
the `.w2` pair dropped from the interlock, `$w2Kept` dropped from the verdict, a one-nibble sha
drift, a size drift, and a third rename smuggled into MOVE; the file was restored byte-identical
after each. Windows SHA-256 (CRLF): `7316AB8B751B2D3B85F724328EF01D62E231FDF5D8419CCD7855D5B449DF7A04`.

**Not run.** No SSM call was made. The PowerShell 5.1 parse is the laptop's to produce; this
session has no PowerShell and claims none. Phase 1C remains NO-GO.

### §17.3 `.w3` parse evidence, and what remains before it may run

At `15c9647f4`, Windows PowerShell 5.1: `PARSE: OK` on `scripts\d5b\RELOCATE-w3-v1.ps1`. With the
88 offline checks and the six caught mutations in §17.2, the preparation Evoni authorized is
complete: names, line endings, hashes, permissions, negative controls and failure behaviour are
all validated, and the script parses in the shell that will run it.

**It has not been run, and running it is a separate decision.** When it is authorized, the order
is: `Get-FileHash` against
`7316AB8B751B2D3B85F724328EF01D62E231FDF5D8419CCD7855D5B449DF7A04` (CRLF), then the script, which
makes three SSM calls — read-only, the two renames, read-only — and prints `MOVE-RESULT=` and a
closing verdict. Two things to check in its output rather than assume: that the `.w1` AND `.w2`
pairs each read `preserved unchanged : True`, and that the failsafe source hashed to
`05d4dc1d…2561c` before the move. If the third window's wrapper differs from that value, the
`$UNCOND2_CMD` constant changed and the pin must be re-derived before the relocation proceeds.

A relocation is a precondition for any future attended window, not a step of one: it frees the two
names the next window's preflight would otherwise refuse to overwrite. It arms nothing and enables
nothing. `AUTHORIZED_TO_RUN` stays `$false` and Phase 1C remains NO-GO.

### §17.4 The `.w3` relocation, run and confirmed — 2026-12-08 19:14 UTC

Authorized by Evoni in that session ("Run the .w3 relocation against the server now") and run by
her on the laptop at script hash `7316AB8B751B2D3B85F724328EF01D62E231FDF5D8419CCD7855D5B449DF7A04`,
the value this session predicted. This cloud session could not run it: `aws sts
get-caller-identity` answered `InvalidClientTokenId`, and the container has no PowerShell, so
re-implementing the three payloads in bash would have substituted an unvalidated procedure for the
validated one. It was not attempted.

SSM command ids: `1a3de171-62e6-4739-89e2-7f4e537efbd9` (read),
`9e8b0904-4e68-4ff0-b9ea-c5e57190cbbc` (the two renames),
`5798c1de-bd74-4e56-85d6-cf14cc340505` (independent confirmation). All three `Status=Success`.

**All 15 Step 2 conditions PASS**, then `MOVE-RESULT=RELOCATED-CONFIRMED`, then
`RELOCATION CONFIRMED`. The measurements:

- **A rename, not a copy.** `PRE-B`/`POST-B` and `PRE-F`/`POST-F` carry identical sha, owner, mode
  and size, and the mtimes survive unchanged — backup `2026-12-08 16:56:18.772908554 +0000`,
  failsafe `2026-12-08 17:36:46.676176448 +0000`. `OLD-B-FREE|yes`, `OLD-F-FREE|yes`,
  `DST-BW-EXISTS|yes`, `DST-F2W-EXISTS|yes`.
- **The pin held.** `SRC-F2-SHA|05d4dc1d…2561c`, size 3984, equal to the derivation from the
  shipped `$UNCOND2_CMD`. The third window wrote the same wrapper as the second, exactly as
  predicted, so no re-derivation was needed.
- **All four retained artefacts untouched.** `.w1 pair preserved unchanged : True` (failsafe
  `8ff73bda…0823`, 3448 bytes — the older wrapper) and `.w2 pair preserved unchanged : True`
  (`05d4dc1d…2561c`, 3984). Stage A present at `ubuntu:ubuntu|600|643` and `root:root|700|2428`.
- **Nothing else moved.** dev.env fingerprint and whole-file sha both `f4840e3b…8612`, 19 lines,
  `ubuntu:ubuntu|600`; app.env `8083256607…2dd33`; both gates `404` with their own codes
  unauthenticated; both timers `not-found` / `inactive` / `infinity`, listed 0; revision
  `5cb756789dad23383dd8001dc4ec8132340bd0b2`; `episode-worker` online, `VOICEWORKER-ONLINE|0`,
  `WORKER-SAYS-DISABLED|1`.
- **Restart accounting.** `episode-api` restarts read **35** both before and after this
  relocation, so it restarted nothing. The `.w2` run measured 33; the +2 since then is the third
  attended window's own enable and restore, which that window accounted for and reported as
  "+2, accounted for (window accounts for 2..2)". Nothing is unexplained.

**The two names are now free**, so a future window's preflight will no longer refuse to overwrite
them. `AUTHORIZED_TO_RUN` stays `$false`; no gate, timer, fixture or deployment was touched by
this, and no E1 window is authorized by it. Phase 1C remains NO-GO.

**Housekeeping noted, not acted on.** Three two-gate backups now sit beside Stage A — `.w1`, `.w2`,
`.w3` — and all four hash to `f4840e3b…8612`, i.e. they are identical copies of the baseline
dev.env, which is what proves no window ever left a flag set. Deleting the older ones is
irreversible and gated, and nothing needs it. The standing cost is one relocation per window; the
durable fix would be for the window's own closure to move its residue aside, which is a design
change to the restore path and needs its own ruling.

### §17.5 Accepted, and the archival improvement deferred

Evoni accepted the `.w3` evidence at `3a770e524` ("Prime Studios — .w3 Relocation Accepted",
2026-12-08) and ruled:

- **Historical artefacts are not to be deleted.** `.w1`, `.w2`, `.w3` and both Stage A artefacts
  stay on the box. Nothing in this programme may remove them.
- **Automatic artefact archival is NOT to be implemented, and the existing recovery paths are not
  to be modified.** The improvement sketched at the end of §17.4 — the window's own closure moving
  its residue aside instead of leaving the two names occupied — is **DEFERRED until after E1**. It
  is recorded here as an idea and nowhere else; no payload, restore path or failsafe wrapper
  carries any part of it. The standing cost stays as it is: one prepared relocation per window.

The environment is at baseline: both gates disabled, no timer armed, both original artefact names
free, dev.env `f4840e3b…8612` / 19 lines / `ubuntu:ubuntu|600`, app.env `8083256607…2dd33`,
revision `5cb756789dad23383dd8001dc4ec8132340bd0b2`.

---

## §18 Preparing the next execution authorization

The objective is unchanged and still unproven: **place one existing approved synthetic dialogue
take in the existing Episode Editor and hear it play.** Three windows have been spent; none has
reached a placement. `AUTHORIZED_TO_RUN` stays `$false` through all of this preparation
(`E1-window-v10.ps1:288`).

### §18.1 What is ready, and measured

| Prerequisite | State | Evidence |
|---|---|---|
| Window script | `E1-window-v10.ps1`, CRLF `2252F5F8…B54B` | `PARSE: OK`; decisions 93/0; payloads 80/0 (§16.8) |
| Operator instructions | corrected: NEW tab, Assets → All, the tile, the Audio heading, the lane and the control | §16.1, OP1-OP4 |
| Symptom capture | three gates ahead of the placement question, each recording and stopping | §16.2, OP2/OP3 |
| Final report | cannot claim a placement it did not measure | §16.3, OP4 |
| Early ADMIN precheck | proven live before any write, timer or restart | §14, AP1-AP18 |
| Artefact names | both free | §17.4 |
| Gates / timers / baseline | off, none armed, at baseline | §17.4, §17.5 |
| Payload hashes | `093bbd27…` / `53e8760c…` / `7b0f5742…` unchanged | payload suite 80/0 |

### §18.2 What is NOT in the deployed revision, deliberately

The box runs `5cb756789dad…`. The AssetBrowser correction of §17.1 is committed on
`claude/exciting-sagan-r17gjr` and is **neither merged nor deployed**, per Evoni's restriction. The
Editor in the next window therefore behaves exactly as it did in the third window. That is
acceptable and changes nothing about the objective: the correction only speaks when the takes read
*fails*, and in the third window that read succeeded (one approved playable take, zero held). If
it fails in the next window, the operator will see `Audio (0)` with no explanation — and the
symptom gates of §16.2 will capture that instead of a bare `n`.

### §18.3 What the next authorization needs to say

The window itself needs no new code. What it needs is the same four things her third authorization
carried, and nothing more:

1. **Arm** `AUTHORIZED_TO_RUN` to `$true` in a tracked commit with a dated note beside the
   constant — inside A5's 1600-character window, and case-sensitively containing `AUTHORIZED`,
   `Evoni` and the date, or the armed script fails its own arming-gate test (the defect caught at
   §13).
2. **Verify** before running: the Windows SHA-256, `PARSE: OK`, decisions 93/0, payloads 80/0 with
   `AUTHORIZED_TO_RUN : $true` and A5 passing.
3. **A fresh ADMIN token.** The mandatory early precheck then confirms acceptance and ADMIN
   membership before any timer, gate change, environment write or restart, and stops without side
   effects on anything refused, unavailable, contradictory or unconfirmed.
4. **Scope**, unchanged from the third authorization: one attended window, both gates temporarily
   enabled, the 60-minute failsafe with its 10-minute margin, exactly one placement on the DIALOGUE
   lane, audible playback of "Testing media delivery.", then restore and independently verify, then
   return `AUTHORIZED_TO_RUN` to `$false` in a separate commit.

### §18.4 Known before it starts

- **A `.w4` relocation will be needed afterwards.** The window writes
  `dev.env.pre-d5b-twogate` and `/root/d5b-e1-twogate-failsafe.sh` again, and the archival
  improvement is deferred, so the names will be occupied again at closure. `RELOCATE-w3-v1.ps1` is
  the template; the `.w3` pair joins the retained set, the wrapper pin is re-derived from
  `$UNCOND2_CMD`, and the destinations become `.w4`.
- **The tab cache is the known hazard.** `voiceStudioMode()` caches a definite `'off'` for the
  life of a browser tab (§15.4). The corrected step says to use a new tab; a tab opened before
  enablement will still fail, and that failure is now captured as a symptom rather than a mystery.
- **What three windows have cost, and why.** Window one: a `/proc`-derived acceptance condition.
  Window two: an expired token, spent after one arming, one write and two restarts — which is why
  the precheck now runs first. Window three: an Editor opened in a stale tab, with instructions
  that named a panel the Editor does not have. Each defect was found by running, hashing, matching
  or counting; none was found by reading.

Phase 1C remains NO-GO. No deployment, E2, voice generation, Save Draft, fixture change or
application-code change is authorized by anything in §18.

---

## §19 The fourth attended window: stopped at the browser, nothing placed

Authorized by Evoni, "Fourth Attended E1 Window Authorization", 2026-12-08. Armed at `211a35e99`,
run from the laptop at CRLF `9C839316C377A9C396D780F3AD5158EC392F5D064D40EAC61DDFFFA4AF607B03`
with `PARSE: OK`, decisions **93/0** and payloads **80/0** (`AUTHORIZED_TO_RUN : $true`, A5
passing). Disarmed immediately after closure at `d8108f85f`.

**Result: NO placement, NO playback test. E1 is still unproven.** The window stopped at the FIRST
of the three symptom gates added under §16.2: the Editor did not load, and the recorded symptom is
**"sign-in page, redirected away from /editor"**.

Everything before the operator step passed, and this is the first window in which all of it did:

| Phase | Measurement |
|---|---|
| 0 | caller `arn:aws:iam::637423256673:user/evoni-admin`, `us-east-1`, SSM `Online 3.3.4793.0`; CRLF normalised to LF for every payload |
| 1 | all three payload hashes VERIFIED: `093bbd27…`, `53e8760c…`, `7b0f5742…`; all differ from the three originals |
| 2-3 | `/health` 200, both gates 404 with their own codes, both flags absent from dev.env and app.env, Stage A backup present and the two-gate name free, dev.env `ubuntu:ubuntu|600` 19 lines fp `f4840e3b…`, HEAD `5cb75678…`; `episode-api` online restarts **35**, `episode-worker` online 1, voice worker absent |
| fixture | one approval IN FORCE (`cee9ba74…`), candidate live, revision latest, association current, source `2f7450bb…` sha `72ec9529…`, zero existing placements, script_seq 2 vs 2, 0 reconfirmations |
| **precheck** | `GET /shows` **200**; `GET /admin/rate-limit-refusals` **200** → `confirmed`, before any write, timer or restart. Token held in memory only, length reported, never printed |
| 4 | wrapper written `root:root 700`, own sha `05d4dc1d…2561c`, carries payload hash `7b0f5742…`, parses |
| 5 | both probe units fired at 19:32:31 UTC **with no client attached**, ran as root, and the timer itself re-hashed the wrapper to `05d4dc1d…` |
| 6 | failsafe armed 19:33:38 UTC, expiry 20:33:38 UTC; probe units remaining 0, failsafe units listed 1 |
| enable | one dev.env change (19 → 21 lines, both flags `on`, owner/mode untouched), ONE `episode-api` restart (**35 → 36**, pid 374547 → 376083), app.env sha unchanged, `TWOGATE-RESULT=BOTH-OPEN-AWAITING-TOKEN-TESTS`, `SCRIPT-RC=0`; both routes then 200 as ADMIN |
| A1 | `script_revision sr1-2c235705…`, **1 playable take**, 0 held; `approval_id cee9ba74…`, source and sha256 match, `audio_url` signed `X-Amz-Expires=900`, not printed |
| A2 | `edit_revision 0`, 0 timeline items, **0 dialogue placements**, 1 voiceTake `playable=True state=current` |
| A3 | `ready=False`, blocking 15, including `dialogue_unplaced` beat 1 line 0; no `dialogue_take_not_current` |

SSM command ids, in order, as the window printed them: `fd16de33-9f0f-49ae-bea2-2281cd25630b`
(reads), `1b8b61e8-5182-4a4e-a09b-6e5d22c7d0d0` (fixture), `e1f716ec-969c-42b0-8e75-15507a51f47b`
(wrapper), `ad90bfc9-c9ea-4ca4-8231-5adee4b2b69c` (probe arm),
`9666e6b3-4100-469b-9d4d-a2e2ee1df111` (probe read), `e917a788-2da0-4a06-81a8-bf1cdea646d8`
(failsafe arm), `8412c721-4525-4fc9-b8a5-40bfe5b2dac1` (enable).

**Restoration: VERIFIED from raw output — see §19.1.** (This paragraph was written before that
output was available and is kept as written, because what it refused to do is the point.)
*Then:* reported by Evoni as complete — both gates disabled and the failsafe cleared — and
its raw block is NOT yet in this session's hands. The window's own output is authoritative and
the ids of the restore, verification and timer-clear calls are in it. Until that tail is pasted,
this section records the restoration as *her report*, not as verified evidence, and the
`§7`-style checklist (both gates 404 with their own codes unauthenticated and as ADMIN, dev.env
fingerprint and line count, unchanged app.env, workers preserved, restart accounting within
2..2, `ARMED-COUNT|0`) stands **owed**. That distinction is the whole point of this register: a
restoration is confirmed by its measurements, not by a summary of them.

What this window bought, for all that it placed nothing: the §16.2 symptom gates worked exactly as
intended. The third window ended with a bare `n` and no located cause; this one ended with a
one-line symptom precise enough to audit, and nothing was placed on the way out.

---

## §20 Read-only audit: the browser's own sign-in, and why `/editor` bounced

Evoni, "Fourth E1 Window Browser Authentication Audit", 2026-12-08, Priority 2. Read-only: no
application code changed, nothing deployed, no gate enabled, no window run. Measured against
`d8108f85f`; the deployed revision is `5cb756789dad…`, and nothing in §17.1 or later is on it.

### §20.1 The two credentials are unrelated, and only one of them was ever proven

| | The window's ADMIN token | The browser's session |
|---|---|---|
| Where it came from | pasted into PowerShell, `-AsSecureString` | `POST /api/v1/auth/login` in that browser (`services/authService.js:15-28`) |
| Where it lives | PowerShell memory for the length of the run | `localStorage`: `authToken`, `refreshToken`, `user` (`authService.js:26-28`) |
| Who sends it | the window's own `TryApi` calls | `apiClient`'s request interceptor (`services/api.js:19-21`) |
| What the precheck proved | that THIS token is accepted and carries ADMIN | **nothing** |

The precheck's two 200s (§19) prove the verifier accepted the pasted token and that
`authorize(['ADMIN'])` passed for it. They say nothing whatever about whether the browser holds a
valid `authToken`, and the two never touch. The gates, too, are server-side: both routes answered
200 to the window. **A browser that is not signed in sees exactly the same bounce whether the gates
are open or shut.** That is the first thing this symptom establishes, and it means the symptom is
not evidence of anything wrong with the gates, the take, the fixture or the Editor's own code.

### §20.2 What the app does with `/episodes/:id/editor` when the browser is signed out

1. `AuthContext` seeds `isAuthenticated` from `!!localStorage.getItem('authToken')`
   (`contexts/AuthContext.jsx:21-25`) and re-checks once on mount (`:29-47`) via
   `authService.isAuthenticated()`, which is **`!!getToken()`** and nothing more
   (`authService.js:82-84`) — no expiry is decoded, so a long-dead token still reads as
   "authenticated".
2. With no token, `AppContent` renders a **separate signed-out route tree** holding only `/`,
   `/pulse-recap`, `/shop-the-look`, `/login` and the teleprompter remote (`App.jsx:301-310`).
   `/episodes/:episodeId/editor` exists only in the authenticated tree (`App.jsx:436`), so it
   simply is not a route for a signed-out visitor.
3. An effect then replaces the URL: `isPreAuthPath('/episodes/…/editor')` is false
   (`lib/preAuthPaths.js:14`, `EXACT = ['/', '/login', REMOTE_PATH]`), so
   `navigate('/', { replace: true })` runs (`App.jsx:267-273`) — deliberate, per Evoni's
   2026-11-15 ruling that the studio's pages are not for signed-out visitors.
4. `ProtectedRoute` has the same effect where it is used: `<Navigate to="/login" replace />`
   (`App.jsx:200-207`).
5. And if the browser DOES hold a stale token, the Editor mounts, its reads 401, the single-flight
   refresh runs, and a refusal of the refresh token (401/400) ends the session:
   `wipeSessionAndRedirect()` clears the three keys and does
   `window.location.href = '/login'` (`utils/authSession.js:84-91`; reached from
   `services/api.js:141-142` and `:114`/`:120`/`:130`, and from `utils/authedFetch.js:72`).

**Not one of those five paths records where the visitor was going.** `navigate('/')` passes no
state, `<Navigate to="/login">` passes no state, and a `window.location.href` assignment discards
router state by construction.

### §20.3 The verdict: expected behaviour AND a verified defect, in that order

**Expected:** being sent away from `/editor` while signed out is the designed behaviour, ruled on
2026-11-15 and implemented in `preAuthPaths.js`. Nothing is broken about the redirect itself.

**Verified defect, separate and real:** after signing in, the app sends the user to `/` and not to
the page they asked for. `App.jsx:255-261` navigates to `/` whenever an authenticated user is on
`/login`, unconditionally — there is no `from`, no `next`, no stored path, and `pages/Login.jsx:43-47`
deliberately leaves navigation to that effect ("Navigation will happen automatically via
AppContent"). So the Editor URL cannot survive a sign-in: the operator must paste it again by hand.
That is what made this window unrunnable even though every server-side precondition was right, and
it is untested — no test in `frontend/src` asserts a return-to-URL, because there is no such
behaviour to assert.

**Which of the two paths Evoni hit is not yet determined, and I will not guess.** The discriminators
are read-only and cheap: path (3) leaves the browser on `/` (the public landing, with its own sign-in
link) and logs `[AppContent] User not authenticated, redirecting to landing...`; path (5) leaves the
browser on `/login` and logs `authSession: refresh …` or an `apiClient` warning first. Her symptom
says "sign-in page", which fits (5) exactly and fits (3) only if she then clicked through to sign in.

### §20.4 A new tab is NOT different from a refresh, for authentication

`localStorage` is per-origin and shared by every tab of the same browser profile, and both a new
tab and a refresh re-read the same three keys on mount (`AuthContext.jsx:21-25`). So the §16.1
instruction to use a NEW tab neither creates nor loses a session — its reason was the Voice Studio
gate cache (§15.4), a module-level promise that lives per page load, and that reason stands. What
*does* produce a signed-out tab is a **different browser, a different profile, or a private /
incognito window**, each of which has its own `localStorage`. If the "new tab" was a private
window, the bounce is fully explained by §20.2 path (3) with nothing else wrong.

### §20.5 ADMIN in the browser is a third thing again, and it is checked client-side

`isAdmin(user)` reads `user.groups` from the stored `user` object (`utils/authGroups.js:19-25`,
`pages/EpisodeEditor.jsx:216-219`), which the login response wrote from the server's own
`req.user` (`src/routes/auth.js:353-358`) — server-derived claims, not anything the client chose,
so the `groups: ['USER','EDITOR']` in the login request body (`authService.js:18-19`) cannot grant
anything. Consequence for the next window: if the browser signs in as an account whose verified
groups lack ADMIN, the Editor loads **read-only** — `canEdit` false, the `+` placement control
absent, and a `Read only: editing needs an admin account.` notice at `EpisodeEditor.jsx:732-733`.
The server would refuse the write anyway (`AUTH_GROUP_REQUIRED`, which the client passes through
without a redirect, `api.js:103`). So step 6 of the operator instructions — "with no + and no drag
you are not being treated as ADMIN in that browser" — is exactly the right check, and it is the
next thing that can stop a window after sign-in is sorted.

### §20.6 Priority 3: the smallest correction

**Now, with no code change — operator instructions for the next window.** In ONE ordinary
(non-private) browser profile:

1. Before the window begins, open `https://dev.primepisodes.com/login` and sign in with the
   **ADMIN** account.
2. Confirm you land on the studio home — not the public landing — and that the account is the
   admin one.
3. Leave that tab open and the window running. When the script reaches the operator step, open a
   NEW tab **in that same profile** (for the gate cache, §15.4) and paste the Editor URL there.
4. If you are ever bounced to `/login` mid-window, the browser session expired: sign in again in
   that tab, then paste the Editor URL again. Nothing about the gates changed.
5. Never use a private/incognito window for this: it has its own empty `localStorage`.

**Proposed fix, NOT implemented, for separate approval.** Remember the requested path and honour it
after sign-in. Smallest version, one file, about six lines, no new auth system and no route change:
in the signed-out redirect (`App.jsx:267-273`) write `location.pathname + location.search` to a
single `sessionStorage` key before `navigate('/')`; in the post-login effect (`App.jsx:255-261`)
read that key, clear it, and navigate there instead of `/` when it holds a non-pre-auth path.
`sessionStorage` rather than router state because `wipeSessionAndRedirect` leaves by
`window.location.href`, which no router state survives. It would need tests for: a signed-out visit
to `/editor` storing the path; sign-in landing on it; a stored `/login` or `/` never overriding the
normal home landing; a stale key not hijacking a later ordinary sign-in; and the wipe path storing
nothing it should not. Mutation checks would remove the store and the read in turn.

Phase 1C remains NO-GO. Nothing here is implemented, deployed or merged.

### §19.1 The restoration, verified from the raw SSM output

Evoni supplied the three command ids and read them back with
`aws ssm get-command-invocation`. The assertions below are taken from that raw output, not from a
summary of it, as she directed.

**Restore — `3103ee37-65ae-413e-9643-206c8b708a42`.** Payload wrapper verified against its reviewed
hash (`expected`/`actual` both `53e8760c…26ac4`), then `VERIFY-OK -- executing`.

- R1 pre-state, clean two-gate-open: installed `5cb75678…`; two-gate backup present
  `ubuntu:ubuntu 600`; **retained Stage A backup present and `ubuntu:ubuntu 600`**; `dev.env`
  VOICE_STUDIO 1 line `on` / app.env 0, EPISODE_EDIT 1 line `on` / app.env 0; app.env sha
  `8083256607…2dd33`; `episode-api` pid 376083; both gates `401 AUTH_REQUIRED` (open, so auth now
  decides).
- R2, one edit: both flag lines gone (`0` and `0`), owner/mode still `ubuntu:ubuntu 600`,
  **19 lines now against 19 in the backup**, and the diff against that backup printed
  **nothing** — `(end of diff)`. dev.env is byte-identical to what the window backed up.
- R3, one restart of `episode-api` only: restarts **37**, pid 376320 (was 376083);
  `episode-worker` online restarts 1, process count 2, `episode-voice-worker` **absent**.
- R4: `/health` 200 healthy connected production, bound `127.0.0.1:3002`;
  `/voice-studio/:ep/studio` **404 VOICE_STUDIO_OFF**, `/episodes/:ep/edit` **404
  EPISODE_EDIT_OFF**, `/voice-studio/status` 404 VOICE_STUDIO_OFF, the 401 guard on
  `/api/v1/shows` 401; `GENERATION_WORKER_ENABLED` and `VOICE_FROM_FOOTAGE` 0 in both files;
  worker log says disabled; app.env sha unchanged, printed as `app.env UNCHANGED`.
  **`RESTORE2-RESULT=DISABLED-CONFIRMED`, `SCRIPT-RC=0`.**

**Verify, independently — `891dc76a-0fd9-4528-8243-2bbb07615b22`.** `AFTER-DEV-VS|0`,
`AFTER-DEV-EE|0`, `AFTER-APP-VS|0`, `AFTER-APP-EE|0`; `DEVENV-STAT|ubuntu:ubuntu|600`;
`DEVENV-LINES|19`; `DEVENV-FP|f4840e3b60bb419d8c1420c5ab010d0a11818138f4ab1e022e7cfd6e9db58612` —
the established baseline, unchanged; `AFTER-BACKUP-RETAINED|yes`, `AFTER-FAILSAFE-RETAINED|yes`;
`/health` 200; `PM2INV|episode-api|online|37`, `PM2INV|episode-worker|online|1`,
`VOICEWORKER-ONLINE|0`, `WORKER-SAYS-DISABLED|1`; both gates 404 with their own codes, and
`VERIFY-GATE=DISABLED-CONFIRMED` / `VERIFY-GATE-EE=DISABLED-CONFIRMED`. The two-gate failsafe timer
was still listed and `active` at this point (`VERIFY-TIMER-TWOGATE|1`, `…-ACTIVE|active`), which is
the expected order: the timer is cleared in the next call, not this one. Retained one-gate timer 0,
probe units 0.

**Clear — `9d1dd0b0-f22b-4b1f-9d8f-be426af97408`.** `CLEAR-STOP-RC|0`,
`CLEAR-LOADSTATE|not-found`, `CLEAR-TIMER-ACTIVE|inactive`, `CLEAR-SERVICE-ACTIVE|inactive`,
`CLEAR-NEXT-MONO|infinity`, `CLEAR-NEXT-REAL|` (empty), **`CLEAR-ARMED-COUNT|0`**. The wrapper file
is retained, not deleted: `-rwx------ 1 root root 3984 Dec  8 19:30
/root/d5b-e1-twogate-failsafe.sh`.

**Restart accounting, closed:** 35 at preflight → 36 at enable → **37** at restore. +2 in all,
inside the window's accounted 2..2. No other process restarted; `episode-voice-worker` never
appeared.

**The failsafe never fired.** It was armed 19:33:38 UTC for 20:33:38 UTC and was stopped by the
clear call while still `active`, with its unit then `not-found` and nothing pending.

**Still not in this session's hands, and no longer load-bearing:** the window's own closing report,
which is printed locally rather than by SSM. It would show the `NOT PERFORMED` placement lines
(§16.3) and the gate checks repeated as ADMIN. Every gate, file, worker, timer and restart
assertion is independently confirmed above without it, so §19's restoration record is now
**evidence, not report**. The `NOT PERFORMED` lines are proven by OP4 and by the fact that
`$script:ItemId` is only ever set after a measured single placement, which did not happen.

**Consequence, as predicted (§18.4):** both artefact names are occupied again — the 3984-byte
wrapper at `/root/d5b-e1-twogate-failsafe.sh` and the two-gate backup the restore output records as
"still present". A **`.w4` relocation is owed before any further window**, prepared the way `.w3`
was, with the `.w3` pair joining the retained set and the wrapper pin re-derived from
`$UNCOND2_CMD`.

## §21 The `.w4` relocation, prepared offline

Evoni, "Fourth E1 Restoration Accepted and .w4 Preparation Approved" (2026-12-08), Priority 2:
prepare the `.w4` relocation **offline only**, using the reviewed `.w3` procedure as the reference.
`scripts/d5b/RELOCATE-w4-v1.ps1`, 777 lines. **No SSM call was made and nothing on the server was
touched in preparing it.**

### §21.1 What it is

`RELOCATE-w3-v1.ps1` with the two destinations moved from `.w3` to `.w4`, the `.w3` pair added to
the retained set, the wrapper pin re-derived, two new conditions and one rewritten one. Each of
Evoni's bullets, and where it lives:

| Her requirement | Where it is met |
|---|---|
| Preserve both original Stage A artefacts | `$RETAINED_BACKUP` / `$RETAINED_FAILSAFE`; read before, asserted present, named in the interlock's forbidden-rename list |
| Preserve `.w1`, `.w2` and `.w3` pairs unchanged | three `Cond`s before the move; `$w1Kept -and $w2Kept -and $w3Kept` in the closing verdict, each judged against **this run's own** pre-move hash and metadata, not a remembered constant |
| Exact `.w4` destination names | `$DST_B` / `$DST_F`, re-asserted as literals inside the move payload (`^BW=<literal>$`) |
| Fail if either destination is occupied | `Cond 'both .w4 destinations do NOT exist'` in PowerShell, **and again** `test ! -e "$BW" || stop` inside the payload, which aborts with `MOVE-RESULT=ABORTED-NO-CHANGE` |
| Derive and verify the failsafe hash from `$UNCOND2_CMD` | `$REC_F4_SHA` / `$REC_F4_SIZE`, re-derived below; compared to the measured source in a `Cond` |
| Live backup matches the restored `dev.env` baseline | **new** `Cond 'the live backup IS the restored dev.env baseline, byte for byte'` |
| Both gates disabled, no live or pending failsafe | `Cond 'both feature gates disabled'` (404 + each gate's own code) and `TimerQuiet` on both units, which treats an unreadable value as NOT CONFIRMED, never as quiet |
| Preserve hashes, ownership, permissions, sizes, mtimes | the payload records `sha256`, `%U:%G|%a|%s` and `%y` before and after each rename and `stop`s on any difference |
| LF/CRLF tests, positive and negative controls, mutation checks | §21.3 |

### §21.2 The two new assertions, and why

**The live backup must BE the restored baseline.** The `.w3` version proved the backup was
byte-identical to `dev.env`; it did not prove *which file that is*. The new condition requires the
backup's plain `sha256` to equal `$REC_FP` = `f4840e3b…8612` — the value §19.1 verified from the
restore's own empty diff — and requires both flag counts in `dev.env` to be `0`, because that
equality holds only while the flag-stripped fingerprint is taken over the whole file. A relocation
attempted with a gate still open now fails here instead of silently filing a half-open `dev.env` as
the baseline.

**Distinctness is counted, not spelled out.** The `.w3` script wrote fourteen `-cne` comparisons by
hand for six paths. Twelve paths need sixty-six, which is exactly how a missing one hides. The
`.w4` script sorts the twelve constants `-CaseSensitive -Unique` and requires twelve distinct
strings, asserts separately that no destination equals a retained path, and asserts that the two
**sources carry no `.wN` suffix at all** — so a half-edited copy of this script cannot rename a
retained artefact even if someone edits a destination into a source.

**The wrapper pin, re-derived on 2026-12-08, not remembered.** `E1-window-v10.ps1` PHASE 4 writes
the wrapper as `$b64 = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes($UNCOND_CMD))`
piped through `printf %s … | base64 -d`, so the file's bytes **are** the ASCII bytes of
`$UNCOND2_CMD` and `sha256` of that constant is the file's `sha256` by construction. Re-derived
from the shipped constant:

```
size  : 3984
sha256: 05d4dc1d80c1ca5d2be5e1d5ba708efb4132657f2d4ba215cfd9c2f3f1d2561c
```

Unchanged from the `.w2` and `.w3` runs, because the third and fourth windows ran the same payload,
and corroborated independently by the fourth window's own clear call, which listed the retained
file as `-rwx------ 1 root root 3984 Dec  8 19:30`. The constant is cited by **name**, never by
line: it has now moved three times (1125 → 1169 → 1246). The mirror reads the pin **out of** the
script and compares it to the derivation, so a wrong constant fails even if its literal text was
never listed in a test.

### §21.3 Offline evidence

`check_relocate_w4.py` mirrors the interlock and the assessment and runs from the repo root.
**153 checks, 0 failures.** It covers: both payloads parsing under `bash -n`; all 48 forbidden
substrings against both payloads; the redirection, `rm`, `curl`, `systemctl`-read-only and
whole-command `as()` rules; exactly two renames in the move payload and none in the read-only one;
each of the four path literals anchored; all eight retained names forbidden as rename targets;
every `stop` guard present in the payload; all six retained `.wN` reads emitted, grabbed before
and after, and compared to this run's own measurements; the pin derived; the baseline condition;
twelve distinct path constants; and that no other file in the repository references the script.

**LF/CRLF.** The file is LF here and CRLF in the Windows tree (`.gitattributes` has `* text=auto`).
The mirror asserts the script normalises `` `r`n `` and `` `r `` to `` `n `` before every rule and that
the SSM sender strips CR before sending, then proves the point both ways: a CRLF copy of the move
payload still parses as shell and still matches every anchored path rule **after** normalisation,
and **without** it defeats all four at once. That is the bug that cost a run of the `.w2` script and
was silent in one rule.

**Mutation checks: 22 applied to the real script, 22 caught.**

```
CAUGHT   a destination retargeted at the .w3 artefact
CAUGHT   the MOVE payload still writing .w3
CAUGHT   a MOVE destination pointed at dev.env itself
CAUGHT   a third rename smuggled into MOVE
CAUGHT   a copy added to the read-only payload
CAUGHT   a restart added to the read-only payload
CAUGHT   an rm of a real file added to MOVE
CAUGHT   the destination-absent guard removed
CAUGHT   the hash-preservation check removed
CAUGHT   the mtime-preservation check removed
CAUGHT   the wrapper pin drifted by one nibble
CAUGHT   the wrapper size wrong
CAUGHT   the baseline fingerprint drifted
CAUGHT   the .w3 pair dropped from the retained set
CAUGHT   the .w3 reads dropped from the payload
CAUGHT   the .w3 preservation dropped from the closing verdict
CAUGHT   the .w3 pair removed from the interlock forbid list
CAUGHT   the restored-baseline condition weakened to ignore the flags
CAUGHT   the line-ending normalisation removed
CAUGHT   the CR strip removed from the SSM sender
CAUGHT   distinctness no longer counted
CAUGHT   a duplicate path constant

mutations: 22, missed: 0
```

Four of those twenty-two first came back `SKIP(ambiguous 2)` rather than caught: their anchor text
appears **twice** in the script, because the confirmation call is built as
`$AFTER = $READ.Replace('echo READ-DONE', 'echo AFTER-DONE')` and the move payload repeats the same
four path assignments the read payload makes. An ambiguous mutation proves nothing, so each was
re-anchored on text unique to the payload it belongs to and then re-run. Recorded because a skipped
mutation that reads as a pass is the same failure as a test that asserts a copy of itself beside
itself (§17.1).

`pslint.py`: *balanced; no PS7-only syntax; all strings and here-strings closed; ASCII only.*

### §21.4 What is still owed, and what is not claimed

- **`PARSE: OK` is NOT claimed.** No PowerShell runs in this session. Only
  `powershell -ExecutionPolicy Bypass -File scripts\d5b\ps-parse-check.ps1 scripts\d5b\RELOCATE-w4-v1.ps1`
  on the laptop proves PowerShell 5.1 parses what is written here, and the `.w2` run is the standing
  reason that matters.
- **Nothing has been run against the server.** The destinations are **expected** to be absent and
  the sources **expected** to be present, from the fourth window's own restore and clear output —
  expected, not measured. The script measures all four itself and refuses on any surprise.
- Windows `Get-FileHash` for `RELOCATE-w4-v1.ps1` (CRLF):
  `9AEE45FFEF2E3EBA36020D81CC0F8B28073FF0BF0D9B0EAEF011C822624E4CC9`.
- `$AUTHORIZED_TO_RUN = $false` at `E1-window-v10.ps1:324`, unchanged by this work.

### §21.5 Laptop verification of the updated instructions and the prepared script

Evoni, Priority 1, run on the Windows laptop on 2026-12-08. All six items, with her raw output.

`git pull --ff-only` fast-forwarded **`211a35e99..b85b8647b`** — from the armed fourth-window
revision straight past the disarm, so the tree now holds the disarmed guard. Four files, 1246
insertions, `RELOCATE-w4-v1.ps1` created.

`Get-FileHash -Algorithm SHA256`, all three exactly as predicted from this session's LF copies:

```
E1-window-v10.ps1           E506400861F1BDCFB42A673CA027975FF068191B22757E2736D48827D038BDA0
test-twogate-decisions.ps1  68FFEFDE1191F2A9D47A95653F0D766CC8DFD684C868BACD9E6AECB161A43BE7
RELOCATE-w4-v1.ps1          9AEE45FFEF2E3EBA36020D81CC0F8B28073FF0BF0D9B0EAEF011C822624E4CC9
```

`PARSE: OK` on `E1-window-v10.ps1` **and** on `RELOCATE-w4-v1.ps1` — the first time real
PowerShell 5.1 has parsed the `.w4` script. §21.4's "not claimed" is now claimed, by measurement.

`test-twogate-decisions.ps1`: extraction 17054 chars, all 11 functions present, region pure of I/O;
**`passed 94, failed 0`**, with `OP5 the browser prerequisites are stated before anything is
measured, and the redirect destination is captured` present and passing. The 93/0 run recorded
earlier was against the pre-pull revision and is superseded.

**On item 6, `AUTHORIZED_TO_RUN=false`.** The decisions suite does not print that banner — the
payload suite does, and it was correctly not re-run, being untouched. The guard is confirmed by
something stronger than a printed line: `E506400861…D038BDA0` is the hash of the **whole**
`E1-window-v10.ps1`, the file committed with `$AUTHORIZED_TO_RUN = $false` at line 324. A matching
whole-file hash proves every byte of the file, the guard assignment among them; a banner proves only
that one line was read. If the printed line is wanted for the record,
`powershell -ExecutionPolicy Bypass -File scripts\d5b\test-twogate-payloads.ps1` prints it with 80/0.

**Still owed before any `.w4` run:** nothing offline. The script has not been run against the
server, and is not authorized to be.

### §21.6 The payload suite, re-run for the printed guard line

Evoni ran `test-twogate-payloads.ps1` on 2026-12-08 against the same
`E506400861…D038BDA0` revision: **`passed 80, failed 0`**, with `A5 if armed, the authorization is
recorded next to the constant` passing and the banner printing

```
   AUTHORIZED_TO_RUN  : $false
```

So Priority 1 item 6 is now satisfied twice over: by the whole-file hash (§21.5) and by the
printed line. The suite was untouched by the operator-instruction commit, and 80/0 is unchanged
from the fourth window's own pre-run.

**It also corroborates the `.w4` wrapper pin from a second direction.** Its extraction line reads

```
   UNCOND2_CMD  : 3984 chars   hash 7b0f5742888f1d1b22b691d6ff523a57892551a9de6d8658a801a7189bbc0e17
```

The **3984** is the measurement: real PowerShell, reading the shipped constant, counts the same
3984 characters this session derived for `$REC_F4_SIZE`, and the fourth window's clear call listed
the file on the box at 3984 bytes. Three independent routes to one number.

The two hashes on that line and in `$REC_F4_SHA` are **different things, and must not be
conflated**: `7b0f5742…0e17` is the hash of the `stageA-restore.sh` body that the wrapper decodes
and verifies at fire time, carried as its own `EXP=` constant (which is why `D4 the wrapper EXP=
equals the reviewed constant` passes). `05d4dc1d…2561c` is the hash of the wrapper file itself —
the 3984 bytes. The `.w3` script's own comment records this distinction, and the `.w4` header now
spells out the write path that makes it true.

**Phase 1C remains NO-GO.** The objective is unchanged: one approved synthetic dialogue take placed
in the existing Episode Editor, with audible playback and verified restoration.

## §22 The `.w4` relocation, run and confirmed

Evoni, "Run the .w4 relocation against the server now" (2026-12-08). This session has no valid AWS
credentials — `aws sts get-caller-identity` returns `InvalidClientTokenId`, measured again before
answering — and no PowerShell, so she ran it on the laptop. Three SSM calls,
**`75d9d6af-c11e-47bb-8c24-f2ba58ca5818`**, **`e6af20ca-6ddf-4533-914a-82acc12e2858`**,
**`335afa2a-8433-4747-b2fa-728cc5dfe102`**, 20:35:21 → 20:35:43 UTC. Verified below from the raw
output of each, not from the script's own closing report.

### §22.1 STEP 2, the read-only inspection: sixteen of sixteen

Every condition `PASS`. The measurements behind them:

- Gates shut, each with its own code: `GATE-VS|404|VOICE_STUDIO_OFF`, `GATE-EE|404|EPISODE_EDIT_OFF`,
  `/health 200`, auth guard 401. All four flag counts `0`, in `dev.env` and `app.env` both.
- `dev.env` at the baseline: `DEVENV-FP|f4840e3b…8612`, 19 lines, `ubuntu:ubuntu|600`, and its
  plain whole-file `DEVENV-SHA` the **same** `f4840e3b…` — the equality §21.2 predicted holds only
  while the flag lines are absent, now observed.
- **The new condition fired on real values and passed:** `SRC-B-SHA|f4840e3b…` equals `$REC_FP`
  with `VS=0 EE=0`. The live backup is not merely identical to `dev.env`; it is the file §19.1
  verified from the restore's empty diff.
- **The wrapper pin, corroborated from a third route:** `SRC-F2-SHA|05d4dc1d…2561c`,
  `root:root|700|3984`, mtime `2026-12-08 19:30:45`. That is the hash derived offline from
  `$UNCOND2_CMD`, the 3984 the payload suite counted in the constant, and the `3984 Dec  8 19:30`
  the fourth window's clear call listed — three independent routes, now a fourth: the file itself.
- Both destinations absent: `DST-BW-EXISTS|no`, `DST-F2W-EXISTS|no`. §21.4's "expected, not
  measured" is now measured.
- All six retained `.wN` artefacts present and readable, with `.w1`'s failsafe at
  `8ff73bda…0823` / **3448** bytes and `.w2`/`.w3`'s at `05d4dc1d…` / 3984 — the first window ran
  an earlier payload, which is why its wrapper differs, and the difference being visible is the
  point. Stage A: backup 643 bytes, failsafe 2428.
- Both failsafe units `LoadState|not-found`, `inactive`, next-elapse `infinity`, `listed|0`, and
  no probe unit. Nothing live, nothing pending, no unit even loaded.
- `episode-api` restarts **37**, `episode-worker` 1, voice worker 0, worker log says disabled,
  revision `5cb75678…`.

### §22.2 STEP 3, the two renames, and nothing else

```
PRE-B|f4840e3b…8612|ubuntu:ubuntu|600|643      POST-B|f4840e3b…8612|ubuntu:ubuntu|600|643
PRE-F|05d4dc1d…2561c|root:root|700|3984        POST-F|05d4dc1d…2561c|root:root|700|3984
MOVE-RC|0|0   POST-B-EXISTS|yes  POST-F-EXISTS|yes  OLD-B-FREE|yes  OLD-F-FREE|yes
MTIME-B|2026-12-08 17:42:28.407217879 +0000    MTIME-F|2026-12-08 19:30:45.590028193 +0000
MOVE-RESULT=RELOCATED-CONFIRMED
```

Hash, owner, mode and size identical across both renames, and **mtime preserved to the
nanosecond** — the same `.407217879` and `.590028193` the pre-move read recorded. The backup's
17:42:28 is when the fourth window's enable payload created it; that provenance survives the move.

### §22.3 STEP 4, the independent confirmation

Old names free (`SRC-B-EXISTS|no`, `SRC-F2-EXISTS|no`, both hashes `absent`), new names present
(`DST-BW-EXISTS|yes`, `DST-F2W-EXISTS|yes`). `dev.env` fingerprint, whole-file sha, line count and
owner/mode unchanged; `app.env` `8083256607…2dd33` unchanged; both gates still 404 with their own
codes; both timers still `not-found` / `inactive` / `infinity` / `listed 0`; `episode-api` restarts
still **37** and `episode-worker` 1, so **nothing restarted**; revision unchanged.

All three retained pairs identical before and after, compared against this run's own pre-move
measurements rather than any remembered value: `.w1 pair preserved unchanged : True`,
`.w2 … : True`, `.w3 … : True`. Stage A unchanged at 643 and 2428 bytes.

### §22.4 One limit, stated rather than glossed

The independent call confirms the destinations **exist** and the old names are free; it does not
re-hash the destinations. The hash, mode, size and mtime preservation is proven by the move call
itself, which measured each file before and after within the one payload and would have `stop`ped
on any difference. That is measured evidence, not an inference — a rename within a directory cannot
alter bytes — but it rests on one call rather than two, and the `.w3` run had the same shape. If a
future relocation wants the stronger form, the confirmation payload should hash the `.wN`
destinations too.

### §22.5 Consequence

Both artefact names are free: a further attended window's preflight will no longer refuse. Five
identical copies of the same 19-line `dev.env` now exist (`.w1`–`.w4` and Stage A, each
`f4840e3b…` / 643 bytes) alongside four failsafe wrappers. That accumulation is the archival
improvement Evoni ruled **deferred until after E1** ("do not delete historical artifacts; do not
implement automatic artifact archival"), and it stays deferred.

`AUTHORIZED_TO_RUN = $false`, untouched by this script, which arms nothing.
**Phase 1C remains NO-GO:** the objective is still one approved synthetic dialogue take placed in
the existing Episode Editor, with audible playback and verified restoration.

## §23 The fifth window, and the gate that spent it

Armed at `120f99ab1`, hash `07010EF2…8944` confirmed on the laptop, `PARSE: OK`, decisions 94/0,
payloads 80/0 with `AUTHORIZED_TO_RUN : $true`. Disarmed at `c9a5a7fcb`.

### §23.1 What the window measured before it stopped

Everything up to the operator step passed, and further than any window before it.

- Caller `arn:aws:iam::637423256673:user/evoni-admin`, SSM `Online`, three payloads decompressed
  and `VERIFIED` against their reviewed hashes.
- Preflight: both gates 404 with their own codes, all four flag counts 0, `dev.env`
  `f4840e3b…8612` / 19 lines / `ubuntu:ubuntu|600`, **both `.w4`-freed names free again**
  (`BACKUP-NEW|no`, `FAILSAFE-NEW|no` — the relocation of §22 doing its job), `episode-api` 37.
- Fixture: one approval in force, candidate live, revision latest, association current, source
  sha256 `72ec9529…ebf9`, zero existing placements, `edit_revision` no row.
- **Precheck CONFIRMED ADMIN before anything was written:** `GET /shows` 200 and
  `GET /admin/rate-limit-refusals` 200 through `requireAuth + authorize(['ADMIN'])`.
- Wrapper written, `root:root 700`, parses, own sha256 `05d4dc1d…2561c` — **and then confirmed by
  the timer probe itself**, which fired at 20:46:56 with no client attached and logged that same
  hash. A fifth independent route to the number §21.2 derived offline.
- Failsafe armed 20:48:09 UTC for 21:48:09. Both gates opened on **one** `dev.env` change and
  **one** `episode-api` restart, 37 → 38, pid 376320 → 377640, `app.env UNCHANGED`,
  `TWOGATE-RESULT=BOTH-OPEN-AWAITING-TOKEN-TESTS`, both routes 200 as ADMIN.
- A1: one playable take, held 0, approval `cee9ba74…`, source and sha256 matching, signed 900s.
  A2: `edit_revision 0`, 0 timeline items, 0 dialogue placements, the take `playable=True
  state=current`. A3: `dialogue_unplaced` for beat 1 line 0, 15 blocking / 0 warnings.
- **The browser reached the Editor.** The fourth window's sign-in defect did not recur: the
  prerequisites block worked. The operator's screenshot shows the editor URL, the timeline, the
  media panel, the tile `Beat 1 · line 1` / `Approved take`, `All (1)`, `Audio (1)`, and in the
  header `Edit revision 0` and `15 blocking · 0 warnings` — matching A2 and A3 exactly, which is
  independent corroboration that the browser was on the same episode in the same state.

Steps 1 to 4 of the seven passed. Steps 5, 6 and 7 are **unverified**: nothing was placed and
playback was never tested.

### §23.2 Why it stopped: a defect in my own gate, not in the system

The operator typed **`yy`** at the first symptom gate. The gate read `if ($loaded -ne 'y')`, so a
double keystroke took the failure branch, and the window died with a recorded "the Editor did not
load" — **which is false**. It had loaded. An attended window was spent on a keystroke, and the
amendment came within one typed line of recording a browser symptom that never happened.

The defect is precise, and it is mine: **one comparison carried two different meanings.** "The
operator reports a failure" and "the operator's answer was not understood" were the same branch.
They must never be. All six operator gates had it — the three symptom gates and the three original
placement questions.

### §23.3 The fix

A single helper, `AskYN($prompt, $MaxTries)`, now reads every y/n gate:

- `y`, `Y`, `yes`, `YES`, with any surrounding whitespace → `'y'`.
- `n`, `N`, `no`, `NO`, likewise → `'n'`.
- **Anything else, including empty, re-asks.** It is not an answer.
- After `$MaxTries` (3) unreadable answers it `Die`s with a message that says in words it is
  **"NOT a reported failure"** and that **"NOTHING was placed"**, so no transcript can ever be read
  as a browser symptom when it was a keyboard one.

It fails closed: it cannot return `'y'` without the operator typing yes. All six gates call it and
compare `-cne 'y'`. The three symptom prompts and the token prompt stay `Read-Host`, because they
are free text, not y/n — five call sites remain, and the mirror asserts exactly that number.

### §23.4 Evidence, and what is not yet proven

Two new cases in the decision suite, **94 → 96**:

- **OP6**, textual: every one of the six gates is read through `AskYN`, none reads a raw
  `Read-Host`, no `(y/n)` question anywhere is asked with a bare `Read-Host`, and `AskYN` itself
  reads exactly once per attempt and fails closed.
- **OP7**, behavioural — it extracts the **real** function from the shipped file, shadows
  `Read-Host` and `Die` with local functions (a function outranks a cmdlet in PowerShell command
  resolution) and runs it against a queue of answers. It asserts all eight yes-forms, all five
  no-forms, that **`yy` re-asks rather than meaning no**, that seven other junk answers re-ask,
  that three unreadable answers stop the window with the distinguishable message, and that it can
  never return yes without a yes being typed.

`check_askyn.py`: **43 checks, 0 failures, 7 of 7 mutations caught** — including yes widened to
`StartsWith('y')`, no widened back to `-cne 'y'` (the original defect, reintroduced), the trim and
lower dropped, the give-up turned into a silent `'n'`, a gate put back on a raw `Read-Host`, a
comparison loosened back to `-ne`, and the distinguishing words removed. pslint clean on both files.

**Not proven here:** OP7's behaviour. No PowerShell runs in this session, so the *mirror* proves
the decision table is written as intended and only the laptop proves PowerShell executes it that
way. That distinction is the whole reason OP7 exists as a PowerShell case and not as another
Python assertion.

### §23.5 A second defect, found while fixing the first

Three of my offline mirrors — `check_op.py`, `check_op5.py`, `check_precheck.py` — had **no
`sys.exit`**. They printed their failures and returned 0. My own sweep reported them as `OK` on the
exit code, so `check_op` had been reporting `OK` while failing 16 assertions, and `check_op5` while
failing 3. Both were stale against text that had moved; neither said so in a way I was reading.

Worse, both took a slice at a missing anchor (`T.find(...)` returning `-1`), which yields an empty
string and turns every assertion below it into a silent pass. That is the same failure shape as the
interlock rule whose pattern never matched (§13) and the in-file "mutation checks" that asserted
copies of themselves (§17.1) — the third time this programme has produced a check that cannot fail.

All three now exit non-zero, a missing anchor is itself an assertion, and the sweep reads output
rather than exit codes. Recorded because the finding is about the method, not the file.

### §23.6 State

`AUTHORIZED_TO_RUN = $false` at line 363. Laptop hashes to verify after a pull:

```
E1-window-v10.ps1           8C561DFBB67C8408F056E6FF56D4566EBC61721C91F0F928E0373D14214084A6
test-twogate-decisions.ps1  0895F323C8A1CDA73A4ACB26E9E7CE80BBBAA4F822B41F03D6B05B7AEC7C9A68
```

Expect `PARSE: OK` and **96/0**; the payload suite is untouched at 80/0. A **`.w5` relocation is
owed** before any sixth window: both names are occupied again by this window's backup and its
3984-byte wrapper. **Phase 1C remains NO-GO.**

### §23.7 The fix, verified on the laptop

Evoni, 2026-12-08, after pulling `c8fbdf425`. Both hashes exact —
`E1-window-v10.ps1` `8C561DFB…84A6`, `test-twogate-decisions.ps1` `0895F323…9A68` — `PARSE: OK`,
and **`passed 96, failed 0`**, with both new cases present:

```
  pass OP6 every y/n gate is read through AskYN, and no gate reads one raw
  pass OP7 AskYN behaviour: only yes is yes, only no is no, anything else re-asks
```

**OP7 is the one that counts.** It ran the real `AskYN`, extracted from the shipped file with
`Read-Host` and `Die` shadowed, against `yy`, `''`, `' '`, `nn`, `yep`, `ok`, `Y!`, `1`, all eight
yes-forms and all five no-forms. §23.4 said the mirror proved only that the decision table was
*written* as intended and that PowerShell executing it that way needed the laptop. It does.

The typo that spent the fifth window cannot spend a sixth: `yy` now re-asks, and three unreadable
answers stop the window with a message that cannot be mistaken for a browser symptom.

**Still owed, and still the gap:** the fifth window's own closure block. The `Die` at the first
gate runs the restoring `try{}`, so both gates were closed, verified and the failsafe cleared — but
that output has not reached this session, so window five's restoration is **inference, not
evidence**, which is precisely what §19.1 exists to prevent. Either the console text from
`== SSM: restore` onward, or the three SSM command ids, closes it.

## §24 The `.w5` relocation, prepared offline

`scripts/d5b/RELOCATE-w5-v1.ps1`, 806 lines, CRLF sha256
`98C5881CB7F43276F68F824A79274DB1ED31200CE9D21F1F837E82BFA26F6212`. Prepared from the reviewed
`.w4` procedure. **No SSM call was made and nothing on the server was touched.**

Destinations moved from `.w4` to `.w5`; the `.w4` pair joins the retained set, making **four**
retained `.wN` pairs plus Stage A — **fourteen paths**, still counted rather than compared by hand
(pairwise would now be ninety-one comparisons). Eighteen conditions. The interlock refuses any
`mv` naming any of the ten retained names.

**The wrapper pin, re-derived again:** 3984 bytes, `05d4dc1d…2561c`, from the `$UNCOND2_CMD`
constant, cited by name because the line keeps moving — 1125, 1169, 1246, now **1316**. The fifth
window corroborated the value a fifth time from a new direction: its PHASE 5 probe timer fired with
no client attached and logged that sha256 for the file itself.

### §24.1 This run also closes an open gap

The fifth window's closure never reached this session, so its restoration is inference (§23.7).
`.w5`'s STEP 2 measures on the box exactly what that block would have shown: both gates 404 with
their own codes, all four flag counts 0, `dev.env` at `f4840e3b…8612` with 19 lines and
`ubuntu:ubuntu|600`, `app.env` at `8083256607…2dd33`, both failsafe units neither live nor pending,
the retained artefacts, and the worker inventory.

Two honest limits on that. It does **not** show the `episode-api` restart count the window itself
would have reported, so **restart accounting for window five stays open** — the enable took it 37
→ 38, and a clean restoration should read 39. The read does report `PM2INV`, so the number will be
visible and can be reconciled then; it just is not the window's own accounting. And if the
restoration did *not* happen, every one of those conditions fails, the script refuses without
touching anything, and that refusal is the first real evidence of a problem rather than a surprise
during a sixth window.

### §24.2 Offline evidence

`check_relocate_w5.py`: **171 checks, 0 failures** — both payloads parse under `bash -n`; the
forbidden-substring, redirection, `rm`, `curl`, `systemctl`-read-only and whole-command `as()`
rules; exactly two renames in the move payload and none in the read-only one; all ten retained
names forbidden as rename targets; every `stop` guard present; all eight retained `.wN` reads
emitted, grabbed before and after and compared to this run's own measurements; the pin derived;
the restored-baseline condition; fourteen distinct path constants; and no code path referencing
the script.

**Mutations: 23 applied to the real script, 23 caught** — including the pin drifted one nibble, a
destination retargeted at the `.w4` artefact, the `.w4` pair dropped from the fourteen-path set,
the retained-set entry removed, the interlock forbid entry removed, the normalisation removed and
the restored-baseline condition weakened to ignore the flags. Three mutations first came back
`SKIP(ambiguous 0)` because the `.w4`→`.w5` translation had mangled their anchors; they were
re-anchored by hand and re-run, recorded for the same reason as §21.3.

LF and CRLF both exercised; `pslint` clean.

**Not claimed:** `PARSE: OK`. No PowerShell runs in this session —
`powershell -ExecutionPolicy Bypass -File scripts\d5b\ps-parse-check.ps1 scripts\d5b\RELOCATE-w5-v1.ps1`
on the laptop is the only thing that proves PowerShell 5.1 parses it.

`AUTHORIZED_TO_RUN = $false`, untouched. Phase 1C remains NO-GO.

## §25 The `.w5` relocation, run and confirmed — and the fifth window's restoration with it

Laptop, 2026-12-08. Hash `98C5881C…6212` confirmed, `PARSE: OK`, then three SSM calls:
**`496232d3-835b-4e2b-8b22-8626797908e4`**, **`5f5fd116-a8c5-450c-9d8c-ac79c686533b`**,
**`e1af0aad-a9f8-4427-afe2-22242f1d20fe`**, 22:06:56 → 22:07:18 UTC. Verified below from the raw
output of each.

### §25.1 The relocation

**Eighteen of eighteen conditions `PASS`.** Sources present, both `.w5` destinations absent, all
four retained `.wN` pairs and both Stage A artefacts present and readable, fourteen distinct paths,
the wrapper pin matched at `05d4dc1d…2561c` / 3984.

STEP 3: `MOVE-RC|0|0`, both old names free, both new names present, hash, owner, mode and size
identical across each rename, mtime preserved to the nanosecond
(`19:37:02.814138707`, `20:44:56.536768510`), `MOVE-RESULT=RELOCATED-CONFIRMED`.

STEP 4, independently: old names `absent`, new names present, `dev.env` and `app.env` unchanged,
both gates still 404 with their own codes, both timers still `not-found`, and all four retained
pairs identical to this run's own pre-move measurements — `.w1` through `.w4` each
`preserved unchanged : True`.

### §25.2 The fifth window's restoration is now EVIDENCE, not inference

This is what §24.1 said the run would settle, and it did. Measured on the box at 22:06:56, well
after the window:

- `GATE-VS|404|VOICE_STUDIO_OFF` and `GATE-EE|404|EPISODE_EDIT_OFF` — both gates shut, each with
  its own code, so this is the gate and not a coincidental 404.
- `FLAG-VS|0 FLAG-EE|0 FLAG-VS-APP|0 FLAG-EE-APP|0` — both flag lines gone from both files.
- `DEVENV-FP|f4840e3b…8612`, `DEVENV-LINES|19`, `DEVENV-STAT|ubuntu:ubuntu|600`, and the plain
  whole-file `DEVENV-SHA` equal to it: `dev.env` is byte-for-byte the filed baseline.
- `SRC-B-SHA` equal to the same value — the window's own backup was byte-identical to what it
  restored, which is the condition that would have failed had the restore been partial.
- `APPENV-SHA|8083256607…2dd33` — unchanged.
- `PM2INV|episode-worker|online|1`, `VOICEWORKER-ONLINE|0`, `WORKER-SAYS-DISABLED|1` — the worker
  preserved, no voice worker, generation still off. `REVISION|5cb75678…` unchanged.
- Both failsafe units `LoadState|not-found`, `inactive`, next-elapse `infinity`, `listed|0`.

### §25.3 The restart accounting closes, and proves the failsafe never fired

§24.1 left this open and named the number to expect. The box reports **`PM2INV|episode-api|online|39`**.

```
37  preflight, before anything            (window five, PHASE 0)
38  the enable: one dev.env change, one restart
39  the restore, run by the Die at the first symptom gate
```

Exactly the predicted 39, and it carries a second conclusion that no file state could give: **the
failsafe never fired.** Had it expired at 21:48:09 UTC its wrapper would have run the unconditional
rollback, which restarts `episode-api` itself — the count would read **40**. It reads 39, measured
at 22:06, eighteen minutes past that expiry. So the timer was *cleared*, not *spent*. The empty
`T-LAST-TWOGATE` agrees, and `--collect` removes a transient unit either way, so the restart count
is the assertion that actually distinguishes the two cases.

An incidental consistency worth recording, because it looked wrong at first glance: the relocated
backup's mtime is **19:37:02**, nearly an hour before the fifth window ran. That is correct. The
enable payload copies with `cp -p`, which preserves the source's mtime, so the backup carries
`dev.env`'s own modification time — set by the *fourth* window's restore. The wrapper's
**20:44:56** is PHASE 4 writing it, minutes before the probe at 20:46:56 and the arming at
20:48:09. Both timestamps corroborate the window's timeline rather than contradicting it.

### §25.4 State

Both artefact names are free. Five `.wN` pairs and the Stage A pair are retained, nothing deleted:
six copies of the same 643-byte `dev.env` (`f4840e3b…`) and six failsafe wrappers, of which `.w1`
is the older 3448-byte payload and the rest the current 3984. Automatic archival stays **deferred
until after E1** by Evoni's ruling.

Nothing is now owed from the fifth window. `AUTHORIZED_TO_RUN = $false`. **Phase 1C remains
NO-GO:** steps 5, 6 and 7 — the placement control, the single placement, and
`"Testing media delivery."` audible — have still never been reached.

## §26 The sixth window: the gate asked for something invisible by design

Authorized by Evoni, "Sixth Attended E1 Window Authorization", 2026-12-08. Armed in
`d62845ae3`; the preceding commit `53f0a4a6b` added the screenshot requirement and the
absent-control checklist to the operator step, and `OP1b` to the decision suite, taking it
from 96 to 97. The deviation from the authorized count was declared before the run.

Laptop verification before the run: `E1-window-v10.ps1` =
`4AE4B3D46D2A424C3EEA6AE373356AC5F7BE8767F1AE1124F29E2CC47A702CC9`,
`test-twogate-decisions.ps1` =
`26933C21AC6D06D0E0C647811580CF01AEE13DF390112724A978897436B5A2DE`, `PARSE: OK`,
**97 passed 0 failed** (including `OP1b`, `OP6`, `OP7`), **80 passed 0 failed**,
`AUTHORIZED_TO_RUN : $true`.

### §26.1 What the window measured

Everything up to and including A3 passed, as in the fifth window: ADMIN confirmed by the
precheck before any write; the probe timer fired with no client attached and logged the
wrapper's own sha256; the failsafe armed 22:41:53 UTC for 23:41:53 UTC; both gates opened on
one `dev.env` change and one restart (39 → 40); A1 returned the approved take signed, `held=0`;
A2 `edit_revision=0`, 0 placements, 1 voiceTake `playable=True state=current`; A3
`blocking=15 warning=0` with `dialogue_unplaced` present for beat 1 line 0.

The operator then answered **n** at the placement-control gate. Nothing was placed. The
symptom recorded verbatim:

> control missing: Audio tab lists the take under DIALOGUE: APPROVED TAKES as a plain row
> with no + and no drag, the timeline has Scene / Lala & guest / Prime PIP and no DIALOGUE
> lane, the strip reads View only - not saved, and the header now reads Edit revision 1 with
> 15 blocking and 1 warning where it read revision 0 and 0 warnings before

Two screenshots were taken, one per media tab.

### §26.2 Three of those four observations are explained by the deployed source

The deployed pin is `5cb756789dad23383dd8001dc4ec8132340bd0b2`. Against that commit,
`frontend/src/pages/EpisodeEditor.jsx`, `frontend/src/lib/editorModel.js` and
`frontend/src/components/EpisodeEditor/EditorTimeline.jsx` are byte-identical to this branch;
`AssetBrowser.jsx` differs, but its `Placeable` component and its Audio-tab take row are
identical in both. So the following reads describe what was actually running.

**"No + and no drag" is the normal appearance of a working control.** In
`frontend/src/pages/EpisodeEditor.css`, `.tle-tile-place` is declared `opacity: 0`, and
reaches `opacity: 1` only through `.tle-tile.is-placeable:hover`,
`.tle-list-row.is-placeable:hover`, `.tle-tile-place:focus-visible`, or
`@media (hover: none)`. The `+` is **invisible at rest by design**. A screenshot taken
without the pointer over the tile shows no `+` whether the editor is working or not.
Drag is likewise invisible: `draggable` is an attribute, not a glyph.

**The Dialogue lane was below the fold.** `LANES` in `editorModel.js` holds eleven lanes in
a fixed order, `dialogue` fifth, and `EditorTimeline.jsx` renders `{LANES.map(...)}`
unconditionally — no lane is hidden for being empty. The operator saw `scene`, `performer`,
`prime`: the first three, in order, with the panel cut off below. Prime VO is fourth and
Dialogue fifth.

**"View only · not saved" is not a permission warning.** It is the corner caption of the lane
header column in `EditorTimeline.jsx:118`, whose own `title` reads "Eye, speaker and lock are
view settings in this browser: not saved to the episode, never in the export". It describes
the three view toggles beside each lane name. It says nothing about write access. *This
reading was suggested to the operator mid-window by the cloud session and was wrong; it is
corrected here.*

### §26.3 The browser was ADMIN, and that is measurable from the screenshots

`EpisodeEditor.jsx:732` renders `Read only: editing needs an admin account.`
(`data-testid="editor-read-only"`) whenever `edit.data && !admin`. The edit data was plainly
present — the header printed the revision and the finding counts, and the panel listed the
take. **That banner is absent from both screenshots.** Therefore `admin` was true.

With `admin` true, `canEdit = Boolean(edit.data) && admin` is true, and
`editable = canEdit && !editor.busy`. `Placeable` withdraws the control on
`if (!asset || !editable)`; `assetOfTake` is an object literal and is never null. So the only
state in which the control is genuinely absent is `editor.busy` — a write in flight.

By the second screenshot `editable` was demonstrably true: Undo is enabled there, and Undo is
`disabled={!editable || !editor.canUndo}`.

### §26.4 What is still unexplained

> **CORRECTED 2026-12-09 by §28.** The reasoning in this section is wrong. The write WAS
> the authorized dialogue placement: `DLG-LIVE|1`, created 23:06:53 by the ADMIN account.
> The inference that a placement must drop blocking from 15 to 14 did not account for the
> findings a placement CREATES on an edit with no scene clips. Read §28 before this.

Between the two screenshots the header moved from `Draft` / `Edit revision 0` /
`15 blocking · 0 warnings` to `Saved · 06:06 PM` / `Edit revision 1` /
`15 blocking · 1 warning`, and Undo became enabled. **The window performed no write.** Its
final report records `final edit_revision: NOT PERFORMED (nothing was placed)`.

It was not the authorized placement: a dialogue placement clears `dialogue_unplaced` and
would have taken blocking from 15 to 14. Blocking held at 15 and a warning appeared that was
not there at A3. Something in the Editor wrote to the edit on its own. What it wrote is not
measured and is **not** inferred here. Settling it needs one read-only SQL pass against the
edit rows for episode `addd05f8-0b80-43a9-a242-d6bcd9522154` — the gate being shut does not
hide the rows from SQL — and that is Evoni's to authorize.

### §26.5 Restoration, verified from the raw output

| check | measured |
|---|---|
| both gates closed, own codes, unauthenticated | `404 VOICE_STUDIO_OFF`, `404 EPISODE_EDIT_OFF` |
| both gates closed, as ADMIN | `VS 404 VOICE_STUDIO_OFF; EE 404 EPISODE_EDIT_OFF` |
| `dev.env` baseline | fp `f4840e3b…8612`, 19 lines, `ubuntu:ubuntu|600` — unchanged |
| diff against the window's backup | empty |
| `app.env` | `8083256607…2dd33` before and after, UNCHANGED |
| workers | `episode-worker online/1`; `episode-voice-worker` absent; worker log says disabled |
| API restarts | 39 → 41, `+2`, accounted: enable 1, restore 1 |
| retained Stage A backup and one-gate failsafe | present, never written |
| failsafe | `loadstate not-found`, timer and service `inactive`, armed count 0 |

The restart count again carries the proof that the failsafe never fired: a fired rollback
would have restarted `episode-api` a third time, reading 42. It read 41, and the clear
confirmed `CLEAR-ARMED-COUNT|0`.

### §26.6 The finding of this window

> **CORRECTED 2026-12-09 by §28.** The instrumentation defects below are real and stand.
> The conclusion that "the sixth window did not measure a product defect" is right for the
> wrong reason: the window did not fail at all. It placed the take. Read §28.

The sixth window did not measure a product defect. It measured **two more defects in the
instrumentation**, of the same family as the `yy` gate that spent the fifth:

1. The operator step asks the operator to confirm "a + button on it". That button is
   `opacity: 0` until hover. The gate therefore **cannot distinguish a working editor from a
   broken one**, and a conscientious operator reading it literally must answer `n` on a
   healthy system.
2. The gate asks the operator to confirm a lane that is fifth of eleven in a column that does
   not fit the viewport, without telling them to scroll.

`OP1b`, added for this very window, made both worse: it put six precise absent-control
questions on screen and no instruction to hover or scroll first.

The pattern holds. Every defect in this programme has been found by running, hashing,
matching or counting. Three windows have now been spent on gates that were written by reading
the intent of a check rather than measuring what the check could actually observe.

A seventh window is not the next step. The next step is a gate that cannot be satisfied by
appearance: the operator hovers the tile, or focuses it with Tab, and the window asks for the
control's own accessible name — `Place Beat 1 · line 1 at the playhead`, which
`Placeable` sets from `aria-label` and which no amount of CSS can hide from the operator who
is looking at the right thing. That, with an instruction to scroll the lane column to
Dialogue, is a preparation task, not a window.

`AUTHORIZED_TO_RUN = $false`. **Phase 1C remains NO-GO:** steps 5, 6 and 7 — the placement
control exercised, the single placement, and `"Testing media delivery."` audible — have still
never been reached.

## §27 The read-only investigation, the corrected operator step, and `.w6`

Authorized by Evoni, "Sixth E1 Window Findings and Next Authorization", 2026-12-08.
Three priorities, all prepared offline. No window, no gate, no deployment; `AUTHORIZED_TO_RUN`
stays `$false`.

### §27.1 Priority 1 — `scripts/d5b/INVESTIGATE-rev1-v1.ps1`

One SSM payload, SELECT-only, answering the five questions the authorization names. It uses
the window's own `psql -X -Atq` idiom and its own SSM sender; no new diagnostic system.

**The interlock.** The payload is two languages in one file — SQL inside `q "..."` and shell
around it — and a single regex over the whole text can judge neither: `created_at >= '...'`
is not a shell redirection and `deleted_at` is not a `DELETE`. So the SQL is lifted out first
and the two halves are judged separately. Every extracted statement must begin with `SELECT`
or `WITH` and carry none of 24 write verbs; the shell remainder is checked against 20
forbidden patterns; `psql` must be in the reviewed `-X -Atq` form and never `-f`.

**A hole found and closed while testing it.** The first version counted `q "` call sites. A
statement passed as `q 'UPDATE ...'` is a perfectly good call to the same function and a
`q "` counter never sees it — the mutation `a statement hidden by single quotes` was NOT
refused. The interlock now counts **every** invocation, `(?<![\w-])q\s+(\S)`, requires the
count to equal the number of double-quoted statements, and refuses any invocation whose first
character is not `"`. This is the same defect as the gate that spent the fifth window and the
gates that spent the sixth: a check that cannot see its own subject.

Offline verification, `check_inv.py`: **67 checks, 0 failed** — the shipped payload is
accepted, all nine edit tables are covered, each of the twelve keyed answers is emitted, and
**23 mutations are refused** (UPDATE, DELETE, INSERT, TRUNCATE, DROP, ALTER, `FOR UPDATE`,
VACUUM, a redirection, an append, `rm`, `mv`, `cp`, `chmod`, `systemctl`, `pm2`,
`systemd-run`, `curl`, `sed -i`, `psql -f`, psql without the reviewed flags, the
single-quote smuggle, a carriage return) with three positive controls still accepted.

**What it cannot answer, stated in the script itself.** The box runs `NODE_ENV=production`
(A5 measured it), and `src/app.js` mounts its per-request logger only when `NODE_ENV` is not
production — so no request line, no IP, no user agent exists for the write.
`src/routes/episodeEditRoutes.js` calls no audit logger, so `activity_logs` holds no entry
for an edit write on any deployment. Both are queried anyway, because their emptiness is
evidence that must be measured rather than assumed. What the schema *does* carry is the actor
and the time, written by the bump itself: `withWrite()` runs
`UPDATE episode_edit_state SET edit_revision = edit_revision + 1, updated_by = :userId,
updated_at = NOW()`. Every answer has an `UNKNOWN` branch, and the script never attributes
the write to the Editor, to Undo/Redo or to anything else on the strength of plausibility.

### §27.2 Priority 2 — the operator step now matches the interface

The sixth window asked the operator to confirm a `+` the deployed CSS draws at `opacity: 0`
until hover, and a lane fifth of eleven below the fold. Both are replaced:

- **Scroll.** The eleven lanes are named in order, `Dialogue` fifth, with "Seeing only
  Scene / Lala & guests / Prime PIP means you have not scrolled yet. It does NOT mean the
  lane is missing."
- **Hover or Tab.** "AN ABSENT + AT REST IS THE NORMAL APPEARANCE OF A WORKING CONTROL",
  with where the `+` sits on a tile, on a list row, and under keyboard focus.
- **Name, not look.** The hovered tooltip reads `Place at the playhead`; the full accessible
  name is `Place Beat 1 · line 1 at the playhead`, the button's `aria-label`. **The two
  differ, and the step says so** — the tooltip is the short form. The exact name needs the
  Accessibility pane; the operator is told to say which of the two they confirmed.
- **The caption correction.** `View only · not saved` is the lane-header column caption for
  the eye/speaker/lock toggles and says nothing about write access; the real notice is
  `Read only: editing needs an admin account`.
- **The screenshot** must show the control **while hovered or focused**: "A screenshot of the
  tile at rest proves nothing either way."

The single lane-and-control gate is split into three — `$dlane` (after scrolling), `$ctrl`
(hover or keyboard) and `$cname` (the control names itself) — so a failure says which.
Five symptom gates now precede the placement question, all through `AskYN`.

**Decision suite: 97 → 98.** `OP1b` rewritten against the new instructions (24 phrases, the
lane order, four orderings, still print-only); new **`OP1c`**, twelve negative controls that
mutate the real block and require each to be caught, with a positive control first so the
predicate cannot certify itself. `OP2`, `OP3` and `OP6` re-anchored on the five gates.

**A latent defect found in `OP1`.** It read a fixed 4000 characters from the banner. The new
block is 8258 long and pushed `DIALOGUE lane` (offset 4221) and `placement control` (5588)
outside that window — `OP1` would have failed on a correct file. It is now bounded by the
block's own closing banner, as `OP1b` already was. That is the third fixed-window defect in
this programme.

Offline: `check_op1b.py` **137 checks, 0 failed**; `check_askyn.py` 43; `check_a1a5.py`,
`check_op.py`, `check_op5.py`, `check_rev2.py`, `check_verdicts.py`, `check_precheck.py` all
clean; pslint clean on both files.

### §27.3 Priority 3 — `scripts/d5b/RELOCATE-w6-v1.ps1`

`RELOCATE-w5-v1.ps1` with the destinations moved to `.w6` and the `.w5` pair added to the
retained set: **five retained `.wN` pairs plus Stage A, sixteen paths**, distinctness counted
rather than compared by hand (pairwise would now need 120 clauses). The `.w5` pair is read
before the rename, asserted present and readable as its own condition, and asserted unchanged
afterwards — sha, owner, mode, size and mtime — against what this script measured beforehand,
never a remembered constant. Unlike the `.w5` run this one closes no open gap: §26.5 already
records the sixth window's restoration, and STEP 2 re-measures the same conditions
independently a day later, refusing without touching anything if any now disagrees.

Offline: `check_relocate_w6.py` **171 checks, 0 failed**; `mut_w6.py` **26 mutations, 26
caught**.

**The mutation harness was certifying itself, and that was caught.** Adapted from `.w5`, it
still pointed at the `.w5` mirror, so every `.w6` mutation came back "caught" by the same
irrelevant rule. It now (a) runs a **positive control** first and refuses to report anything
if the mirror rejects the unmutated script, and (b) takes a **second baseline at the temp
path** the mutations use, because some of the mirror's checks are about the repository around
the file and read differently from a temp directory. A mutation counts as caught only if it
*adds* a failure that baseline does not already have. Before this, three mutations were
passing on an unrelated failure.

### §27.4 What is owed

The three scripts are offline work. Nothing has been run against the server: the
investigation, like every other measurement in this programme, runs from the Windows laptop.

`AUTHORIZED_TO_RUN = $false`. **Phase 1C remains NO-GO.**

### §27.5 Laptop verification of all three preparations (2026-12-09)

| check | result |
|---|---|
| `test-twogate-decisions.ps1` | **98 passed, 0 failed**, including `OP1b` rewritten and `OP1c` |
| `test-twogate-payloads.ps1` | **80 passed, 0 failed**, `AUTHORIZED_TO_RUN : $false` |
| `ps-parse-check.ps1` on all four scripts | `PARSE: OK` for `INVESTIGATE-rev1-v1.ps1`, `RELOCATE-w6-v1.ps1`, `E1-window-v10.ps1`, `test-twogate-decisions.ps1` |
| `INVESTIGATE-rev1-v1.ps1` | ran read-only against the box; see §28 |

**A usability trap worth recording.** `ps-parse-check.ps1` declares `param([string[]]$Path)`,
but PowerShell's `-File` does not parse its arguments as expressions: a positional list binds
only its first element, and a comma-separated list arrives as ONE string. Both failure modes
were hit, two runs apart. Neither passed vacuously — the first refused the extra positional
argument and the second reported `MISSING <the whole string>` and exited non-zero, which is
the behaviour §24 relied on when a file was absent. Several files at once need `-Command`:

```
powershell -ExecutionPolicy Bypass -Command "& scripts\d5b\ps-parse-check.ps1 -Path a.ps1,b.ps1"
```

`RELOCATE-w6-v1.ps1` has now parsed; before that run it was the one script in this batch that
had never been through the real PowerShell parser, only the offline linter, which is not the
same thing.

## §28 The placement happened. The sixth window succeeded and reported itself as a failure.

The Priority 1 investigation ran from the laptop on 2026-12-09 against the development
episode, SELECT-only, and answered all five questions. The answer is not the one §26
expected.

### §28.1 What the rows say

```
STATE|1|1468d4c8-6081-703a-662d-0a5a0f1593da|2026-12-08 23:06:53|2026-12-08 23:06:53
DLG-LIVE|1
DLG-EVER|1
DLGROW|f56e0518-9d86-40a1-8239-e3509dbe08fb|1468d4c8-...|2026-12-08 23:06:53|live|beat 1 line 0|approval cee9ba74-e998-4df9-b3d8-7a017f469660
KIND|dialogue_placement|user|ever 1|live 1
VERSIONS|0
```

**A dialogue placement exists.** One, live, never soft-deleted, `kind=dialogue_placement`,
`origin=user`, beat 1 line 0, carrying approval `cee9ba74-...` — the exact approved take the
fixture was built around. It was created at **23:06:53 UTC** by
`1468d4c8-6081-703a-662d-0a5a0f1593da`, and `episode_edit_state.updated_by` carries the same
id at the same second. Exactly two rows in the nine edit tables were touched in the read
window: the state row and that placement. `edit_versions` is **0** — Save Draft was not
pressed. Every other table is empty.

That is the single authorized `POST /dialogue`, performed by the operator's ADMIN browser
session, at the moment the header in her second screenshot changed to `Saved · 06:06 PM`
(18:06 local = 23:06 UTC).

### §28.2 Why §26.4 got it wrong

§26.4 argued: "It was not the authorized placement: a placement clears `dialogue_unplaced`
and would have taken blocking from 15 to 14. Blocking held at 15."

The premise is right and the conclusion does not follow, because a placement on an edit with
**no scene clips** creates findings of its own. From `src/utils/editTimeline.js`:

| finding | severity | line | why it fires here |
|---|---|---|---|
| `dialogue_unplaced` | blocking | 567 | **clears** — the line is now placed |
| `dialogue_beyond_edit` | blocking | 551 | `d.end` 3000ms > `timeline.duration` 0: the edit has no scene clips, so it has no length |
| `dialogue_outside_beat` | warning | 555 | every beat is zero-length, so `d.end > beat.end` |

14 × `scene_missing` + `dialogue_beyond_edit` = **15 blocking**; `dialogue_outside_beat` =
**1 warning**. That is exactly the header the screenshot showed. The counts did not merely
fail to disprove a placement — they are the *signature* of a successful one on this fixture.

I read the counts, reasoned from them, and reported the result as unexplained. The rows were
there to be read on the day. This is the same error the programme keeps punishing: a
conclusion drawn from reading rather than from measuring.

### §28.3 What this changes

- **Step 5 of Phase 1C is DONE.** One approved synthetic take is placed on the Dialogue lane
  of the existing Editor, by hand, by an ADMIN, through the authorized route. Measured.
- **Exactly one placement exists, and a second is impossible.** The unique index
  `timeline_items_dialogue_line` on `(episode_id, line_beat, line_index)
  WHERE kind = 'dialogue_placement' AND deleted_at IS NULL` (migration
  `20261028100000`) refuses a second live placement for that line at the database. The
  "place exactly once" instruction is enforced by the schema, not only by the operator.
- **Step 7 — audible playback — has still never been tested.** That is now the ONLY
  outstanding step. It needs no placement, no write and no fixture change: open the Editor
  with the gates on, press play, listen.
- **The window's own final report is wrong** where it says
  `placement retained: NOT PERFORMED (nothing was placed, so nothing is retained)`. It
  derived that from the operator's `n`, which was an answer about a control's *appearance*,
  not about whether a placement had occurred. A gate that asks what the operator can see
  cannot report what the server did. The window should read `edit_revision` back after the
  operator step whatever the gates answered, and a later preparation should make it do so.
- **The placement is live and stays.** Cleanup is prohibited by the current authorization,
  and it should not happen anyway: it is the evidence, and it makes the next window smaller.

### §28.4 What is still UNKNOWN, and stays UNKNOWN

Which browser interaction produced the write — a drag onto the lane, or the `+` at the
playhead — is **not** established and is not inferred here. Both call the same route. There
is no HTTP request log on this deployment (`NODE_ENV=production`, and `src/app.js` mounts its
per-request logger only when it is not production) and no audit entry
(`episodeEditRoutes.js` calls no audit logger; `ACT-WIN|0` confirms the table is empty for
the whole window). The actor and the timestamp are known; the gesture is not.

Nor is it known whether the operator saw the clip land in the lane. She was looking at the
Audio tab list row when she answered.

### §28.5 The operator-step correction is still right, and still needed

Nothing in §27.2 is withdrawn. The `+` really is drawn at `opacity: 0` until hover, the
Dialogue lane really is fifth of eleven below the fold, and `View only · not saved` really is
not a permission warning. Those instructions are what stop the next operator reporting a
working editor as broken — which is precisely what happened here, after the placement had
already succeeded.

`AUTHORIZED_TO_RUN = $false`. **Phase 1C remains NO-GO on one step only:**
`"Testing media delivery."` has never been heard.

## §29 The playback feasibility audit: the placement cannot be heard, and the reason is not the gate

Read-only source audit, requested 2026-12-09. No server was contacted, no database was
read, no file outside `docs/drafts/` was changed, and the live placement
(`f56e0518-9d86-40a1-8239-e3509dbe08fb`) was not touched. `AUTHORIZED_TO_RUN = $false`.

### §29.1 What was audited, and against what

Every file in the playback path was first confirmed **byte-identical to the deployed pin**
`5cb756789dad23383dd8001dc4ec8132340bd0b2`, so the finding is about what is running on the
box, not about the branch:

```
$ PIN=5cb756789dad23383dd8001dc4ec8132340bd0b2
$ for f in frontend/src/lib/previewPlan.js frontend/src/lib/editTimeline.js \
           frontend/src/lib/editorModel.js frontend/src/pages/EpisodeEditor.jsx \
           frontend/src/components/EpisodeEditor/usePreviewPlayback.js \
           frontend/src/components/EpisodeEditor/EditorPreview.jsx; do
    if git diff --quiet $PIN -- "$f"; then echo "SAME-AS-PIN  $f"; else echo "DIFFERS      $f"; fi
  done
SAME-AS-PIN  frontend/src/lib/previewPlan.js
SAME-AS-PIN  frontend/src/lib/editTimeline.js
SAME-AS-PIN  frontend/src/lib/editorModel.js
SAME-AS-PIN  frontend/src/pages/EpisodeEditor.jsx
SAME-AS-PIN  frontend/src/components/EpisodeEditor/usePreviewPlayback.js
SAME-AS-PIN  frontend/src/components/EpisodeEditor/EditorPreview.jsx
```

### §29.2 The four questions

| Question | Answer |
| --- | --- |
| 1. Start playback using the existing Play control? | **No** |
| 2. Advance the playhead through the dialogue interval? | **No** |
| 3. Load the approved audio source? | **No** — the URL is never requested |
| 4. Produce audible output without a scene clip? | **No** |

All four fail for one root cause, through three independent blockers. The presence of the
dialogue placement does **not** guarantee playback, and on this fixture it guarantees the
opposite.

### §29.3 The root cause: the edit's duration comes only from scene clips

`beatTimeline(edit)` (`frontend/src/lib/editTimeline.js:85-107`) builds the clock by walking
the fourteen beats and accumulating `t` from `edit.sceneClips` alone. Dialogue placements,
audio items and Prime segments contribute nothing to it:

```js
function beatTimeline(edit) {
  const byBeat = new Map(BEATS.map((b) => [b, []]));
  for (const c of edit.sceneClips || []) if (byBeat.has(c.beat_number)) byBeat.get(c.beat_number).push(c);
  let t = 0;
  ...
  return { beats, duration: t };
}
```

The synthetic episode has **no scene clips**, so `duration` is **0**, every beat has
`start === end === 0`, and that zero is carried to the player unchanged:
`editorModel.js:166` returns `duration: timeline.duration`, and `EpisodeEditor.jsx:263-264`
passes `duration: model?.duration || 0` into `usePreviewPlayback`.

This is independently corroborated by the sixth window's own A3 reading. The blocking
finding `dialogue_beyond_edit` fires only when `d.end > timeline.duration`
(`editTimeline.js:548-549`). It fired. A 3000 ms placement is beyond an edit whose duration
is 0.

### §29.4 Blocker 1 (binding): the mix drops the placement before any player sees it

This is the blocker that matters, and it is upstream of the transport.

`mixPlan` (`editTimeline.js:348-402`) passes every event through `cut` → `trim` with
`end = timeline.duration`:

```js
const end = timeline.duration;
const trim = (ev, from, to) => {
  if (ev.timeline_start_ms >= to || ev.timeline_end_ms <= from) return null;
  ...
```

With `end = 0`, `to = 0` and the placement's `timeline_start_ms = 0`, the first condition
`0 >= 0` is **true**, so `trim` returns `null` and the event is not pushed to `dialogue`.
`mix.dialogue` is empty. There is no `timeline_start_ms` for which this does not happen:
every event starts at or after 0, and `to` is 0.

The consequence runs the whole length of the chain:

- `soundsAt` (`EpisodeEditor.jsx:254`) is `mixAt(mix, t, media, { mutedLanes })`, which maps
  over `mix.commentary ∪ mix.dialogue ∪ mix.audio` (`previewPlan.js:168-186`). With all
  three empty it returns `[]`.
- `applySounds` (`usePreviewPlayback.js:92-111`) iterates that list. An empty list means
  `elementFor(s)` is never called.
- `elementFor` is the **only** place an `<audio>` element is created and the only place
  `el.src` is assigned (`usePreviewPlayback.js:57-89`). `EditorPreview.jsx` contains no
  audio element and no reference to audio at all — a grep for `audio|Audio|elementFor`
  returns nothing. Every sound on this page flows through that one Map.

So the approved take's signed URL is **never requested**. That answers question 3 as a
matter of fact, not of volume or of muting: `eventSource`'s dialogue branch
(`previewPlan.js:146-161`) is never reached, and neither of its two "why there is no file"
messages is reached either. The audio path is not failing — it is not entered.

Worth separating, because it would otherwise look like the suspect: the signed URL itself is
**not** gate-dependent. `loadEdit` signs every take's `s3_key` on every read with no feature
check (`src/services/episodeEditService.js:519-556`). If the mix carried the event, the URL
would be there.

### §29.5 Blocker 2: the Play control returns before it starts anything

```js
const play = useCallback(() => {
  if (!(latest.current.duration > 0)) return;
  ...
}, [startAt]);
```

`usePreviewPlayback.js:149-150`. With `duration === 0` the guard is taken and `play()` is a
no-op: no clock, no `startAt`, no `applySounds`. The space bar and the Play button both go
through `toggle` (line 169) to this same function. Question 1 is answered here.

### §29.6 Blocker 3: the clock would end on its first frame

Even if the transport were entered by another path, `tick`
(`usePreviewPlayback.js:118-135`) reads:

```js
const end = latest.current.duration;
if (t >= end) { c.playing = false; setPlaying(false); setPlayhead(end); applySounds(end, false); c.frame = null; return; }
```

With `end === 0`, the first evaluated frame has `t = 0 >= 0` and the loop stops immediately,
setting the playhead back to 0. The playhead cannot traverse `[0, 3000)`. Question 2.

**One path does bypass the guard, and still produces silence.** `faster` (the `L` key,
`usePreviewPlayback.js:171-176`) calls `startAt` directly with no duration check. Pressing
`L` would set `c.playing = true` and call `applySounds(0, true)` — but with `soundsAt`
returning `[]` that call does nothing, and the next frame ends the clock by §29.6. This is
recorded so that it is not mistaken for a route to audible output: it is not one. It would
produce a brief flicker of the Playing state and no sound.

### §29.7 No operator procedure is prepared, and why

Her instruction was conditional: *"If playback is supported, prepare a minimal
playback-only operator procedure."* It is not supported. Preparing the procedure would have
produced a seventh attended window that spends two gates and a restoration to demonstrate a
no-op — the same class of error as the sixth window, which asked an operator to confirm
something the code draws invisibly. Nothing is prepared.

The gate is **not** the blocker, and this must not be misread. `GET /episodes/:ep/edit` is
behind `EPISODE_EDIT` (`episodeEditRoutes.js:57`), so a window is still required to open the
Editor at all — but opening it would now provably yield silence. A window is necessary and
not sufficient. Spending one before the data is fixed cannot succeed.

### §29.8 The smallest permitted next step

Nothing below is being done. Each needs Evoni's separate yes.

**Recommended first, because it spends no window and touches no server, fixture or
application code:** an offline proof in the existing frontend Vitest suites
(`previewPlan.test.js`, `usePreviewPlayback.test.js` already exist and already build these
shapes directly) establishing both halves — that with zero scene clips the mix drops the
placement and `play()` no-ops, and that with one scene clip the placement survives `cut`,
`play()` starts, the playhead crosses `[0, 3000)`, and `elementFor` requests the take's URL.
This is new *test* code, not application code, and it is why it is listed as needing her yes
rather than being done here. It converts the recommendation below from an argument into a
measurement before any window is risked.

**Then, the minimum data change:** add **one** scene clip to beat 1 of the synthetic episode
with `duration_ms >= 3000`. That single row sets `timeline.duration` to that value, which
clears all three blockers at once: `trim` keeps the event, the `play()` guard passes, `tick`
has somewhere to run, and the blocking finding `dialogue_beyond_edit` clears with it.

Two properties of that change are worth stating, because they keep it small:

- **No media upload is needed.** `duration_ms` is a column on the scene-clip row itself;
  `beatTimeline` reads it without resolving the source. If `source_id` names nothing,
  `framePlan` (`previewPlan.js:60-80`) yields `url: null, name: 'Missing angle'` and does not
  throw. The monitor would show no picture; the dialogue would still be heard. Audible
  playback does not require a visible scene.
- **Playback is not gated on findings.** `usePreviewPlayback` receives only
  `duration, playhead, setPlayhead, soundsAt, masterVolume, onFailed`. The remaining
  `scene_missing` findings on the other thirteen beats block Save Draft and the render; they
  do not block the transport.

It is reversible by soft-deleting that one clip, and it is a **fixture change**, which she
has not authorized.

**Only then** a playback-only seventh window, prepared against measured behaviour rather
than against an assumption.

**Not recommended:** changing `beatTimeline` to derive duration from dialogue placements as
well. It is an application-code change to the function every beat time, coverage finding,
anchor resolution and render timing is computed from, in service of one test. The fixture is
the smaller target.

### §29.9 Position

Phase 1C remains **NO-GO**. Step 5 (placement) is done and measured (§28). Step 6 (audible
playback) is now known to be **impossible on the fixture as it stands**, for a reason in the
data rather than in the Editor, the gate, the approval or the signed URL. `.w6` remains
prepared and unauthorized. `AUTHORIZED_TO_RUN = $false`.

## §30 The offline playback proof, and what one scene clip would actually cost

Authorized 2026-12-09, "Phase 1C Playback Blocker Decision": Priority 1 offline Vitest
tests, Priority 2 a read-only fixture feasibility audit. No application behaviour, database
fixture, production file or deployment was changed. The live placement
(`f56e0518-9d86-40a1-8239-e3509dbe08fb`) was not touched. `AUTHORIZED_TO_RUN = $false`.

### §30.1 The tests, and the one claim that was wrong

`frontend/src/components/EpisodeEditor/previewPlayback.zeroDuration.test.js`, 36 tests, all
passing. Every module under test is the shipped one — `editTimeline`, `editorModel`,
`previewPlan`, `usePreviewPlayback` — each confirmed byte-identical to the deployed pin in
§29.1. Nothing is stubbed but the clock, the frame scheduler and the audio elements, which
`usePreviewPlayback` already takes as injected dependencies (`usePreviewPlayback.js:38-41`).
The data is synthetic and in memory.

```
$ cd frontend && npx vitest run src/components/EpisodeEditor/previewPlayback.zeroDuration.test.js
 ✓ src/components/EpisodeEditor/previewPlayback.zeroDuration.test.js  (36 tests) 59ms
 Test Files  1 passed (1)
      Tests  36 passed (36)
```

The seven authorized proofs, each measured:

| | Proof | Result |
| --- | --- | --- |
| P1 | zero scene clips produce timeline duration 0 | all 14 beats `start === end === 0`; `buildTimeline` carries the same 0 |
| P2 | the placement is removed from the mix at duration 0 | `mix.dialogue` is `[]`, and so are `commentary` and `audio` |
| P3 | normal Play does not start at duration 0 | no clock, no frame queued, no playhead movement, **no audio element ever created** |
| P4 | a 3000 ms scene clip creates a usable interval | duration 3000, beat 1 `[0, 3000)`, the clip resolving to real media |
| P5 | the placement survives the trim when covered | one event, `0..3000`, source `0..3000`, approval and association intact |
| P6 | the playhead advances through the interval | 1000, 2000, 2500 in whole frames, stopping exactly at 3000 |
| P7 | the audio path receives the approved URL | one element, the approved URL, `preload: 'auto'`, played at 0 dB × 0.5 preview volume, following the clock and paused after |

**One prediction in this section was wrong and is left as measured.** I wrote the findings
test expecting 15 blocking / 1 warning to become **13** blocking / 0 warnings. It is **14**.
Giving beat 1 a length creates a Prime coverage requirement that a zero-length beat never
had: `coverageFindings` skips any beat where `beat.end <= beat.start`
(`editTimeline.js:452`), so `prime_footage_missing` could not fire before and does now. One
blocking finding is **traded, not removed**. The first half of that same assertion —
15 blocking, 1 warning, 14 `scene_missing` on the scene-less edit — reproduces §28's measured
header exactly, which is what establishes that this synthetic edit is the real one's shape.

Two traps were found by writing the tests rather than by reasoning about them:

- **A locked beat length defeats the clip.** `beatTimeline` ends a locked beat at its stored
  length "whatever its scene clips". A beat 1 locked at 1000 ms cuts a 3000 ms clip to 1000,
  the placement stays truncated and `dialogue_beyond_edit` keeps blocking. The locked length
  has to be read **before** anything is placed.
- **`prime_footage_missing` is conditional.** It is raised only where `modeOf` is not
  `gameplay_only`, and `modeOf` defaults to `required` (`editTimeline.js:72`). Which beat 1
  is on the real episode is a database fact, not a source fact.

### §30.2 The negative controls, and the mutation harness

Seven proofs that all pass on the first run are worth nothing on their own. Every proof
carries a control that would otherwise let it pass for the wrong reason:

- **NC2, the important one.** P2 must show the placement is dropped by the **trim**, not
  because the take is unusable. So `placedDialogue` is asserted first: `problem` null, no
  `error`, `bad_range` false, span `0..3000`, length 3000 — a perfectly good placement — and
  `mixPlan` drops it anyway.
- NC3 / NC4: an unplayable take, and a take reassigned to another line, are dropped **even
  when the interval covers them**, so NC2's drop is specifically the trim.
- NC5: the same transport plays normally at duration 3000, so P3 is not a broken hook.
- NC6: below the take's length the placement is truncated, not dropped, and still blocks.
- NC7a: a muted lane still loads the file but never plays it — "an element exists" is not
  "it is audible".
- NC7b / NC7c: a take with no signed URL is listed with its own reason and loads nothing, and
  the missing-bucket marker gives its own sentence. "No URL" is a different fact from "not
  entered" (§29.4), and both are checked so P7 cannot be read as proving more than it does.

The mutation harness patches one line of a shipped module, runs the suite, and restores from
git in a `finally`. It runs a **positive control first** — the unmutated tree must pass, or
every "caught" below would be meaningless, which is exactly how `mut_w6.py` certified itself
earlier in this programme — and ends by asserting `git status --porcelain` is empty for all
three modules.

```
=== POSITIVE CONTROL: unmutated tree must PASS ===
      Tests  36 passed (36)
positive control: PASS

CAUGHT  M1  beatTimeline invents a duration when there is nothing to measure
CAUGHT  M2  trim keeps an event that starts exactly at the end of a 0-length edit
CAUGHT  M3  the Play guard admits duration 0
CAUGHT  M4  the clock runs past the end instead of stopping on it
CAUGHT  M5  a sound stays active for ever once it has started
CAUGHT  M6  eventSource invents a URL for a take that has none
CAUGHT  M7  applySounds builds an element for a sound with no file
CAUGHT  M8  a muted lane is played anyway
CAUGHT  M9  dialogue_beyond_edit stops firing for a placement past the end
CAUGHT  M10 placedDialogue ignores an unplayable take
CAUGHT  M11 a locked beat length stops cutting its clips
CAUGHT  M12 modeOf treats every beat as gameplay_only, so Prime is never required

after restoration, git status for the three modules: ''
CAUGHT: 12   MISSED: 0   of 12
```

M2 is the binding blocker's mutation. Its failures land where they should, and they are real
assertion failures, not collection errors:

```
 ❯ ... > P2 the mix drops the placement at duration 0 > mix.dialogue is empty, and so is the whole mix
 ❯ ... > P2 ... > NC2 the take is playable and the span resolves: the drop is the trim, not the take
 ❯ ... > P2 ... > no sound is listed at any time in the window, so nothing can play
 ❯ ... > P3 ... > no audio element is ever created, so the approved URL is never requested
 ❯ ... > P3 ... > L bypasses the guard and still produces no sound, and the clock ends at once
 ❯ ... > P4 one scene clip creates the interval > a 0 ms clip leaves the placement dropped
AssertionError: expected [ { kind: 'dialogue', …(15) } ] to deeply equal []
      Tests  6 failed | 26 passed (32)
```

The harness also refused a mutation of its own rather than reporting a false catch: M9's
first anchor (`if (d.end > timeline.duration) {`) does not exist — the real line is
`if (d.start < 0 || d.end > timeline.duration) {` — and the patcher stopped with
`ANCHOR NOT UNIQUE: 0 occurrences` instead of silently passing.

Neighbouring suites and the build are unaffected: `previewPlan`, `editTimeline`,
`editorModel`, `usePreviewPlayback` and `previewPlanOverlays` give 49 passed (5 files), and
`npx vite build` succeeds. ESLint is **not run** on `frontend/`: there is no
`eslint.config.js` there and ESLint 9 refuses the legacy format. That is pre-existing and
unrelated to this change.

### §30.3 Playback with one scene clip is feasible

Yes, subject to two database facts named in §30.5. All four §29 questions reverse: Play
starts, the playhead crosses `[0, 3000)`, the approved take's signed URL reaches an audio
element, and it plays at its level — with **no scene picture required**, because
`beatTimeline` reads `duration_ms` off the clip row and never resolves the source.

### §30.4 The minimum fixture change, measured from the route

The one authorized path is `POST /api/v1/episodes/:id/edit/scene-clips`
(`episodeEditRoutes.js:122`), `requireAuth + authorize(['ADMIN'])`, behind the `EPISODE_EDIT`
gate (`episodeEditRoutes.js:57`), `If-Match` the current edit revision. It calls
`placeSceneClip` → `sceneSource` (`episodeEditService.js:705-730, 749-782`).

For `source_kind: 'angle_still'` the route requires **all** of:

| Precondition | Failure |
| --- | --- |
| the angle exists, `deleted_at` null | 404 `NOT_FOUND` |
| its scene set's `deleted_at` null | 404 `NOT_FOUND` |
| a **live** `scene_set_episodes` row links that set to **this** episode | 409 `ANGLE_NOT_LINKED` |
| the angle's `still_image_url` is not null | 409 `NO_STILL` |

and the minimum body is exactly:

```
{ beat_number: 1, source_kind: 'angle_still', source_id: <scene_angles.id>, duration_ms: <take length> }
```

`duration_ms` is **required** for a still: there is no source range to derive it from
(`episodeEditService.js:757`). `source_in_ms` and `source_out_ms` are **refused** for a still
(400 `BAD_RANGE`, `sceneRange` line 734). `position` and `index` are optional; omitted, the
clip goes last in the beat.

`angle_still` is the smallest of the three kinds by some distance. `angle_video` needs
`probeAngleVideo`, which needs ffprobe on the box — **PRE-1 is still open**. `raw_clip`
needs a Lala or guest take on this episode with a measured length.

### §30.5 What only the database can answer, and the probe that asks it

`scripts/d5b/PROBE-sceneasset-v1.ps1` (502 lines, SELECT-only, one SSM payload, 26
statements, every one a `SELECT`). It is **prepared, not run**: this session has no working
AWS credentials.

It answers: whether any scene set is linked to this episode; which angles pass all four
preconditions; the `angle_video` and `raw_clip` alternatives; **beat 1's locked length and
`prime_mode`** (the two traps of §30.1); the take's own length, measured as `placedDialogue`
measures it rather than assumed to be 3000; the live column list of `episode_scene_clips`;
the current edit revision a placement would send as `If-Match`; and that the §28 placement is
still the one live row, with its `created_at` unchanged.

It reuses the §27 interlock verbatim — every `q` invocation counted, each required to be
double-quoted, each statement required to start with `SELECT` or `WITH`, the shell judged
separately with the SQL blanked out. `check_probe.py` re-implements that interlock in Python
and runs the script's real payload through it, behind **ten negative controls that must each
be refused**:

```
=== negative controls (each MUST be refused) ===
  refused      a single-quoted q call the old counter could not see  ->  25 q-invocations but 24 double-quoted statements
  refused      an INSERT inside a double-quoted statement  ->  statement 1 does not begin with SELECT or WITH
  refused      a statement that does not start with SELECT or WITH  ->  TABLE episode_scene_clips
  refused      a DELETE FROM  ->  statement 25 does not begin with SELECT or WITH
  refused      a FOR UPDATE lock  ->  statement 25 matches forbidden SQL \bUPDATE\b
  refused      a shell redirection that writes a file  ->  shell matches forbidden >\s*/
  refused      a pm2 restart smuggled into the shell  ->  shell matches forbidden \bpm2\b
  refused      psql -f instead of -c  ->  psql -f
  refused      the psql form changed away from the reviewed one  ->  psql is not the reviewed -X -Atq form
  refused      a carriage return in the payload  ->  carriage return

=== the real payload ===
  PASSES the interlock: 26 statements, every one a SELECT

FAILURES: 0
```

Writing it caught a defect that would have failed on the laptop: the first draft read the
take's trim `FROM voice_approvals`, a table that does not exist. The real source is
`line_voice_approvals` joined to `line_voice_candidate_revisions`,
`line_voice_candidates` and `voice_source_assets` — the query `voiceTakesFor` itself uses
(`episodeEditService.js:472-479`). Every table the probe names was then checked against
`src/migrations/`, and every column against the production code that reads it.

### §30.6 What the insertion would and would not touch

Measured, not assumed:

- **The edit revision** advances by exactly one. `placeSceneClip` runs inside `withEdit`,
  whose only other write stamps `edit_revision`, `updated_by` and `updated_at` on the one
  `episode_edit_state` row (`episodeEditService.js:228-229`). Nothing else in the edit moves.
- **Script revisions: unaffected.** `episode_scene_clips` and `sceneClips` appear in **no
  service but `episodeEditService.js`**. A scene clip is not script content.
- **Take eligibility: unaffected.** Approvals are pinned to the script revision, the script
  seq and the line context hash (`voiceStudioService.js:629-634`). None of the three reads
  the edit, so no scene clip can change a take's state.
- **Approval validity: unaffected**, for the same reason.
- **The existing placement: untouched.** `placeSceneClip` inserts into
  `episode_scene_clips` and reads nothing from `timeline_items`. The unique index
  (`timeline_items_dialogue_line`) is not involved, and no second placement is created or
  needed.
- **Findings:** `dialogue_beyond_edit` clears, one `scene_missing` clears,
  `prime_footage_missing` appears unless beat 1 is `gameplay_only`. Net 15 blocking / 1
  warning → **14 blocking / 0 warnings** (13 if `gameplay_only`). Findings do **not** gate
  playback — P3, P6 and P7 above run with 14 of them outstanding — but they do gate Save
  Draft and the render, neither of which is authorized.

### §30.7 Risks to the approved take

| Risk | Assessment |
| --- | --- |
| the placement row being modified or removed | None. Nothing in `placeSceneClip` writes `timeline_items`. |
| the approval being superseded or invalidated | None. The edit is not an input to approval state. |
| a second placement being created | Impossible. The unique index permits one live placement per `(episode, beat, line)`, and nothing here places dialogue. |
| the take's audio URL changing | It is signed on every read and never stored (`episodeEditService.js:519-556`); a new signature is normal, not a change to the take. |
| a wrong `If-Match` | Refused with 409 `EDIT_CHANGED` and **nothing is saved** (`withEdit` line 224-226). A stale revision is safe, not destructive. |
| the clip landing in the wrong beat or position | Recoverable by the soft delete in §30.8. |

The real exposure is not to the take. It is that **a seventh window is still required**: the
Editor itself is behind `EPISODE_EDIT`, so the gates must be opened and restored again, and
every restoration risk recorded in §25 and §26.5 applies unchanged.

### §30.8 The rollback procedure, for review only

Not authorized, not run. Recorded so the cost of the proposal is visible.

```
DELETE /api/v1/episodes/addd05f8-0b80-43a9-a242-d6bcd9522154/edit/scene-clips/<clip id>
  requireAuth + authorize(['ADMIN']), If-Match the then-current edit revision
```

`removeRow` (`episodeEditService.js:1292-1303`) is a **soft delete**: it sets `deleted_at`
and `updated_at` on that one row and nothing else. `liveRows` reads only
`deleted_at IS NULL`, so the edit returns to duration 0 and the §29 state exactly. The row
itself remains for the register. The revision advances again (2 → 3); a revision number
never goes backwards and is not expected to.

It touches no `timeline_items` row, so the placement survives the rollback as it survives the
insertion. If the route cannot be reached, the equivalent is a single scoped
soft-delete of that one clip id — which is a production write and would need its own named,
targeted yes under F-Tools-5 §4, not this section.

### §30.9 Position

Phase 1C remains **NO-GO**. Playback is feasible with one scene clip, proved offline against
the shipped code with 36 tests and 12 caught mutations. Nothing has been placed, linked,
uploaded or deployed. `.w6` remains prepared and unauthorized. `AUTHORIZED_TO_RUN = $false`.

Three things are needed before a seventh window could be proposed, in this order: the probe
run on the laptop (it needs only a yes to run a read-only script); beat 1's locked length and
`prime_mode` read from its output; and then one scene clip placed through the authorized
route — a fixture change, which is Evoni's to authorize and no one else's.

## §31 The probe ran. There is no asset to use, and the blocker has moved.

`PROBE-sceneasset-v1.ps1`, run by Evoni on the laptop, 2026-12-09.
`Status=Success ResponseCode=0`, `PROBE-DONE` reached, caller
`arn:aws:iam::637423256673:user/evoni-admin`, SSM agent Online.
Nothing was written.

### §31.1 The placement is intact, and the take is exactly 3000 ms

```
STATE|1|1468d4c8-6081-703a-662d-0a5a0f1593da|2026-12-08 23:06:53
DLG-LIVE|1
DLGROW|f56e0518-9d86-40a1-8239-e3509dbe08fb|beat 1|line 0|approval cee9ba74-e998-4df9-b3d8-7a017f469660|2026-12-08 23:06:53|live
DLG-ANCHOR|beat_start|beat 1|offset 0
TAKE|in 0|out 3000|source 3000|beat 1|line 0|superseded no
TAKE-LEN|3000
```

The §28 placement is live, with its `created_at` unchanged, and it is still the one live
dialogue placement. The take's length is **3000 ms exactly**, measured as `placedDialogue`
measures it (`least(out_ms, coalesce(source_duration_ms, out_ms)) - in_ms`) rather than
assumed — the figure §29 and §30 used was right. The approval is not superseded. The one
live index `timeline_items_dialogue_line` is still present.

`CLIPS-LIVE|0`, `CLIPS-EVER|0`: §29's premise holds. The edit revision is **1**, so a
placement would send `If-Match: 1` and the revision would become 2.

### §31.2 The schema confirms §30.4's minimum fields, from the live database

```
COL|episode_id|uuid|null NO          COL|source_id|uuid|null NO
COL|beat_number|smallint|null NO     COL|duration_ms|integer|null NO
COL|position|integer|null NO         COL|source_in_ms|integer|null YES
COL|source_kind|character varying|null NO
```

Six NOT NULL columns without a default, exactly the set §30.4 derived from the route, and
`source_in_ms` / `source_out_ms` nullable as a still requires. `position` is NOT NULL but
`placeSceneClip` computes it when the body omits it, so it is not a body field.

### §31.3 The finding that changes the plan: nothing is linked

```
SETS-LINKED|0
STILL-OK|0
VIDEO-OK|0
RAW-OK|0
SETS-UNLINKED-WITH-STILLS|5
```

**No scene set is linked to this episode.** `scene_set_episodes` holds no live row for it,
so every angle in the database fails `sceneSource`'s third precondition and
`POST /edit/scene-clips` would answer **409 `ANGLE_NOT_LINKED`** for all of them. There are
no `angle_video` candidates and no Lala or guest raw clips either. Five live sets elsewhere
do have still images.

So §30.4's proposal — one `angle_still` through the authorized route — **cannot be executed as
written.** The blocker has moved one step upstream: not the derivation of the duration, which
§30 settled, but the absence of any asset this episode is permitted to draw from.

### §31.4 Beat 1 has no production row, which settles both traps

```
BEAT-ROWS|0
BEAT1-LOCK|
BEAT1-MODE|
```

v1 reported both as UNKNOWN. That was **weaker than the evidence allowed**, and it is
corrected here. `editFrom` fills `beatDurations` and `beatModes` **only** from
`episode_beat_production` rows (`episodeEditService.js:431-434`). With no rows:

- `lockedLength` returns null for every beat, so **no locked length can cut the clip**. The
  first trap of §30.1 does not apply: a 3000 ms clip would last 3000 ms.
- `modeOf` returns its default `'required'` (`editTimeline.js:72`), so
  **`prime_footage_missing` will appear**. The second trap does apply, and the arithmetic is
  the one §30.1 measured: 15 blocking / 1 warning becomes **14 blocking / 0 warnings**.

### §31.5 Two defects in v1, and v2

Both were visible in v1's own output and neither changed an answer.

**The enum could not be coalesced with a string.** Q6's detail statement died:

```
ERROR:  invalid input value for enum enum_scene_angles_generation_status: "-"
LINE 1: ...)::text||'|status '||coalesce(a.generation_status,'-') FROM ...
```

`generation_status` is an enum; `coalesce(..., '-')` is invalid. `STILL-OK|0` came from a
**separate** statement that succeeded, so the zero is real and not an artefact of the error.
Had the count been non-zero, the rows naming the angles would have been lost. Fixed with an
explicit `::text` cast.

**The no-row case read as UNKNOWN** rather than as the measured fact of §31.4.

`PROBE-sceneasset-v2.ps1` (605 lines, 31 statements, every one a `SELECT`) fixes both and
asks the question v1 did not: **which set could be linked, and would the link route accept
it.** `test-probe-interlock.py` now also checks the enum cast and the no-row branches, and
those two checks were verified to fail when the v1 defect is reintroduced — a check that
cannot fail proves nothing.

### §31.6 The link route, and its four refusals

The only authorized way to link a set is `PUT /api/v1/episodes/:episodeId/locations`
(`episodes.js:1687`), `requireAuth + authorize(['ADMIN'])`. Two things about it matter:

- **It is not behind the `EPISODE_EDIT` gate.** It sits on the episodes router, so linking
  needs **no window**. Only the scene-clip placement and the playback afterwards do.
- **It replaces the whole list.** `applyLocations` soft-deletes every link not resent
  (`episodeLocationsService.js:191-194`) before inserting. With `LOC-LIVE = 0` nothing can be
  lost here, but on any episode that already has locations every one of them must be resent
  or it is dropped. That is why v2 reads and prints them.

Its refusals, measured from the code:

| Refusal | Condition |
| --- | --- |
| 409 `EPISODE_ACCEPTED` | `episodes.evaluation_status = 'accepted'` (line 291) |
| `"<name>" belongs to another show` | a non-event set whose `show_id` differs from the episode's (`assertUsable`, line 99) |
| 404 `SCENE_SET_NOT_FOUND` | the set is soft-deleted |
| validation | `role` must be `event`, `home`, `closet` or `extra`; an `extra` needs a name of at most 80 characters |

v2 reads the episode's `show_id` and `evaluation_status`, and for each unlinked set with
stills whether `show_id` is null or matches — the `assertUsable` predicate itself — plus the
still-bearing angles inside the acceptable ones, so a specific angle id can be named rather
than guessed.

### §31.7 The smallest permitted next step

Run v2. It is read-only, needs no gate and no window, and it is the only thing standing
between this finding and a concrete proposal:

```
powershell -ExecutionPolicy Bypass -File scripts\d5b\PROBE-sceneasset-v2.ps1
```

If it reports a usable set, the chain to audible playback becomes **three** authorized steps,
each needing its own yes and none of them taken here:

1. `PUT /episodes/:id/locations` with one `extra` location naming that set. ADMIN, no gate,
   no window. Rollback: the same PUT with `locations: []`, which soft-deletes the one link.
2. `POST /episodes/:id/edit/scene-clips` with `{ beat_number: 1, source_kind: 'angle_still',
   source_id: <angle>, duration_ms: 3000 }`, inside a window. Rollback: the soft delete of
   §30.8.
3. Playback, then the gate restoration of §25 and §26.5, unchanged.

If it reports **no** usable set — all five belonging to another show — then every remaining
route creates a scene asset rather than reusing one, and that is a larger decision than this
authorization covers. It would be reported, not taken.

The missing-source alternative of §30.7 is unchanged and still not recommended: the route
refuses it, so it exists only as a direct INSERT outside every authorized path.

### §31.8 Position

Phase 1C remains **NO-GO**. Playback is feasible in code (§30) and currently impossible in
data: there is no linked scene set, so there is no asset the Editor would accept. Nothing was
placed, linked, uploaded or deployed. `.w6` remains prepared and unauthorized.
`AUTHORIZED_TO_RUN = $false`.

## §32 Every set with a still belongs to another show. The reuse option is closed.

`PROBE-sceneasset-v2.ps1`, run by Evoni on the laptop, 2026-12-09.
`Status=Success ResponseCode=0`, `PROBE-DONE` reached. Nothing was written.

### §32.1 Both v1 defects are confirmed fixed

Q6 ran clean — no `invalid input value for enum` line anywhere in the output — and the beat
verdicts now read as the measured facts of §31.4 rather than as UNKNOWN:

```
beat 1 has no locked length (no beat_production row at all) YES  a clip of 3000 ms would last 3000 ms
beat 1 prime_mode (no row: modeOf defaults)                 FOUND  required -- so 15/1 becomes 14 blocking / 0 warnings
```

The placement is still live and unchanged, still the only one, and the take is still
3000 ms with `superseded no`.

### §32.2 The answer: nothing is usable

```
EPISODE|7ddd08ce-d21b-410b-af63-f00c63b4c991|(null)|1
LOC-LIVE|0
CAND|8bfd4031-...|Lala's bedroom                       |show 9bd0655f-...|HOME_BASE      |stills 3|usable false
CAND|6c437cb4-...|Lala's home                          |show 9bd0655f-...|HOME_BASE      |stills 1|usable false
CAND|5a82a3c8-...|STUDIO BY SABLE's Studio             |show 9bd0655f-...|EVENT_LOCATION |stills 4|usable false
CAND|ca7f427c-...|Sable Okonkwo-Reyes's Place of work  |show 9bd0655f-...|OTHER          |stills 3|usable false
CAND|d4335867-...|The honey Table                      |show 9bd0655f-...|EVENT_LOCATION |stills 6|usable false
```

The synthetic episode is on show **`7ddd08ce`**. All five live sets holding a still image are
on show **`9bd0655f`**. `assertUsable` refuses a non-event set whose `show_id` differs from
the episode's (`episodeLocationsService.js:99`), so every one answers
`"<name>" belongs to another show`. `Q9d` returned no rows at all, which is the consistent
result: its filter is the same predicate, and nothing satisfies it.

Two facts that would have mattered are both favourable and both now moot: the episode's
`evaluation_status` is null, so `PUT /locations` would not answer 409 `EPISODE_ACCEPTED`; and
`LOC-LIVE` is 0, so a locations save would replace an empty list and lose nothing.

**This closes the reuse option.** §31.7 said that if all five belonged to another show, every
remaining route would create a scene asset rather than reuse one, and that this would be
reported rather than taken. That is what has happened.

### §32.3 The event-role hole, recorded and refused

There is one way the five sets could be reached, and it should be written down precisely so
that no one rediscovers it later and mistakes it for a clever shortcut:

```js
if (l.role !== 'event' && set.show_id && String(set.show_id) !== String(showId)) {
  throw new EpisodeLocationsError(`"${set.name}" belongs to another show`);
}
```

`episodeLocationsService.js:99`. **The `event` role is exempt from the show check.** A set
from any show can be linked to this episode as its event location.

It is not proposed. Submitting an event location sends `saveEpisodeLocations` down the Place
finalizer path: it locks the event row and every episode linked to it, and rewrites the
episode's event Place (`episodeLocationsService.js:308-321`). That is production meaning,
not a test fixture — the episode would be recorded as happening somewhere it does not happen.
A playback test must not be bought with a false production fact.

Whether the exemption is correct as a design is a separate question and not one this audit
was asked. It is noted here as an open observation, not a finding.

### §32.4 What remains, and what it costs

None of this is taken. Each needs its own authorization.

| Option | What it writes | Assessment |
| --- | --- | --- |
| **A. Another episode already has both** | nothing | If some episode already holds a live scene clip and a live dialogue placement, audible playback needs **no write at all** — a window and the Play control. Not yet measured. |
| **B. Another episode has a clock** | one placement | The same write class already made once (§28), on an episode that already has a duration. Not yet measured. |
| **C. A still on a set already in scope** | one still, one link | Smaller than creating a set, if show `7ddd08ce` has a set with angles but no still. Not yet measured. |
| **D. Create a set, an angle and a still** | a set, an angle, an image | The scene generation pipeline, with its AI image cost. Largest. |
| **E. The event role** | the episode's event Place | §32.3. Refused. |
| **F. A direct INSERT of a sourceless clip** | one row, no route | §30.7. Refused. |

A, B and C are all cheaper than D, and **none of the three has been measured**. That is the
gap this section closes next.

### §32.5 `PROBE-playable-episode-v3.ps1`

Prepared, not run. 396 lines, SELECT-only, one SSM payload, **17 statements, every one a
`SELECT`**. It asks A, B and C in one read:

- **R2/R3** — every episode holding **both** a live scene clip and a live dialogue placement,
  and for each, every ingredient of its edit: the scene clips, the beat production rows, the
  placements with their anchors and offsets, and each named take's trim and `s3_key`
  presence. The point of reading the ingredients rather than a verdict is that the prediction
  can then be made by `beatTimeline` and `mixPlan` **themselves**, offline, with the same
  harness §30 already built — not by the script's own arithmetic.
- **R4** — episodes with clips but no placement, with a count of their approvals in force, so
  it is visible whether such an episode has a take to place at all.
- **R5/R6** — live sets on the synthetic episode's **own** show, with their angle and still
  counts, which distinguishes "a set needs a still" from "a set must be created"; and live
  sets with `show_id` null, which `assertUsable` accepts for any show.
- **R7** — the §28 placement, confirmed still live by the same read.

It says in its own output that an episode it finds **is not a recommendation**: it cannot tell
a fixture from real production content, so it prints the show, the number and the status and
leaves the decision to Evoni.

`test-probe-interlock.py` was generalised to sweep every `PROBE-*.ps1` beside it, with the
ten negative controls applied to each and per-script structure checks keyed by filename.
v1 is listed as **superseded**: it has been run and its output is in §31, so it is not
corrected in place — the register's rule for a merged artifact applied to a spent script.

```
########## PROBE-playable-episode-v3.ps1 ##########
  -- negative controls (each MUST be refused)
     refused      a single-quoted q call the old counter could not see  ->  18 q-invocations but 17 double-quoted statements
     refused      a write verb inside a double-quoted statement
     refused      a statement that does not start with SELECT or WITH
     refused      a row-removing statement
     refused      a row lock
     refused      a shell redirection that writes a file
     refused      a pm2 restart smuggled into the shell
     refused      psql -f instead of -c
     refused      the psql form changed away from the reviewed one
     refused      a carriage return in the payload
  -- the real payload PASSES: 17 statements, every one a SELECT
  -- structure: 15 ok, 0 FAIL

########## PROBE-sceneasset-v1.ps1 ##########
  SKIPPED, superseded: run 2026-12-09, recorded in draft section 31 ...

########## PROBE-sceneasset-v2.ps1 ##########
  -- the real payload PASSES: 31 statements, every one a SELECT
  -- structure: 18 ok, 0 FAIL

FAILURES: 0
```

### §32.6 Position

Phase 1C remains **NO-GO**. The code supports playback (§30, 36 tests, 12 caught mutations).
The synthetic episode's data does not, and cannot be made to without a write that either
creates a scene asset or falsifies a production fact. Whether any **other** episode already
holds what playback needs is unmeasured, and is the one remaining question that costs
nothing to ask.

Nothing was placed, linked, uploaded or deployed. `.w6` remains prepared and unauthorized.
`AUTHORIZED_TO_RUN = $false`.

## §33 No scene clip exists anywhere. One path remains, and it is cheaper than §32.4 said.

`PROBE-playable-episode-v3.ps1`, run by Evoni on the laptop, 2026-12-09.
`Status=Success ResponseCode=0`, `PROBE3-DONE` reached. Nothing was written. The §28
placement is confirmed live, `created_at` still `2026-12-08 23:06:53`.

### §33.1 The measurement

```
ANY-CLIPS|0              EP-BOTH|0            OWN-SHOW|7ddd08ce-...
ANY-PLACE|1              EP-CLIPS-ONLY|0      OWN-SETS|0        NULL-SHOW-SETS|0
```

**No episode in this database holds a single live scene clip.** Not one, anywhere. And there
is exactly **one** live dialogue placement in the whole deployment: ours.

Options A, B and C of §32.4 are therefore all closed at once:

- **A** (an episode holding both) — `EP-BOTH = 0`. No episode can be played without a write.
- **B** (an episode with a clock, needing one placement) — `EP-CLIPS-ONLY = 0`. There is no
  clock anywhere to borrow.
- **C** (a still on a set already in scope) — closed harder than expected. `OWN-SETS = 0`:
  show `7ddd08ce` has **no scene sets at all**, so this is not "a set needs a still" but
  "there is no set". `NULL-SHOW-SETS = 0` closes the show-less fallback too.

A second fact falls out of `ANY-CLIPS = 0` and is worth recording in its own right:
**`placeSceneClip` has never run against real data on this deployment.** The scene lane of
the Timeline Editor has never been used here. Whatever window places the first clip will be
exercising that route for the first time in production, and that is a risk of its own, named
in §33.4.

### §33.2 A correction: §32.4 overstated what option D costs

§32.4 listed D as "create a set, an angle and a still — the scene generation pipeline, with
its AI image cost. Largest." **That is wrong for the path that matters**, and the error was
mine: I read the generation routes and not the upload route beside them.

`POST /scene-sets/:id/angles/:angleId/upload` (`sceneSetRoutes.js:1921`) is
`requireAuth + authorize(['ADMIN'])` and — unlike every `generate-*`, `regenerate`,
`analyze` and `auto-refine` route in that file — carries **no `aiRateLimiter`**. It takes a
multipart image, does one S3 `PutObject`, and sets:

```js
await angle.update({ still_image_url: imageUrl, generation_status: 'complete' });
```

So a still can be **uploaded**, not generated. There is no AI call, no model, no token spend
and nothing for `aiCostTracker` to gate. The picture is irrelevant to an audio test: what
`sceneSource` checks is that `still_image_url` is not null, and what `beatTimeline` reads is
`duration_ms` off the clip row. Any small image satisfies both.

### §33.3 The one remaining path, concretely

Not authorized, not taken, and each step would need its own yes. Written out so the cost is
visible rather than estimated.

| | Route | Body / effect |
| --- | --- | --- |
| 1 | `POST /api/v1/scene-sets` | `{ name, scene_type, show_id: '7ddd08ce-...', episode_ids: ['addd05f8-...'] }`. `name` and `scene_type` are required; `scene_type` is one of `HOME_BASE`, `CLOSET`, `EVENT_LOCATION`, `TRANSITION`, `OTHER` (`sceneSetRoutes.js:162`). `episode_ids` is ADMIN-only (403 `AUTH_GROUP_REQUIRED` otherwise) and **links the set to the episode in the same call**, so the separate `PUT /locations` of §31.6 is not needed. |
| 2 | `POST /api/v1/scene-sets/:id/angles` | `{ angle_name, angle_label }`, both required. ADMIN. No AI. |
| 3 | `POST /api/v1/scene-sets/:id/angles/:angleId/upload` | one small image, multipart. ADMIN. One S3 `PutObject`; sets `still_image_url` and `generation_status: 'complete'`. **No AI.** |
| 4 | `POST /api/v1/episodes/addd05f8-.../edit/scene-clips` | `{ beat_number: 1, source_kind: 'angle_still', source_id: <the angle>, duration_ms: 3000 }`, `If-Match: 1`. **Inside a window** — this is the only step behind `EPISODE_EDIT`. |
| 5 | — | Play, confirm audible, restore both gates per §25 and §26.5. |

Steps 1–3 need **no window**: they are on the scene-sets router, not behind `EPISODE_EDIT`.
Only step 4 does.

**Rollback**, all through authorized ADMIN routes:

```
DELETE /api/v1/episodes/addd05f8-.../edit/scene-clips/<clip id>   (soft delete, §30.8)
DELETE /api/v1/scene-sets/:id/episodes/addd05f8-...               (sceneSetRoutes.js:2930)
DELETE /api/v1/scene-sets/:id/angles/:angleId                     (sceneSetRoutes.js:1902)
DELETE /api/v1/scene-sets/:id                                     (sceneSetRoutes.js:1027)
```

One thing does **not** roll back: the uploaded S3 object. Deleting an S3 object is gated
under F-Tools-5 §4 and would need its own named yes; a single orphaned dev image is the
cheapest possible residue and is better left than argued about. It should be recorded, not
quietly ignored.

### §33.4 Risks, stated before the proposal is weighed

| Risk | Assessment |
| --- | --- |
| **the scene-clip route has never run here** | `ANY-CLIPS = 0`. Step 4 would be its first real use on this deployment. The window must expect a route failure as a normal outcome, not as evidence that playback is impossible — that is precisely the mistake the sixth window made (§28). |
| four new production rows | A set, an angle, a link and a clip, on an episode and a show whose purpose is synthetic. All four reversible. |
| one S3 object | Not reversible without a gated action. |
| the approved take | Untouched throughout. Nothing in steps 1–4 writes `timeline_items`, and the unique index is not involved (§30.7). |
| the edit revision | 1 → 2 on step 4, and 2 → 3 on its rollback. Revisions do not go backwards; that is expected. |
| the gates | Step 4 needs a seventh window, with every restoration risk of §25 and §26.5 unchanged. |

### §33.5 The alternative worth naming

The §30 suite already proves the playback chain against the shipped modules — the mix keeps
the event, the transport starts, the playhead crosses the interval, the approved URL reaches
an audio element at the right level and time — with twelve mutations all caught. What it does
not prove is that a human **heard** it in a browser.

That last step could also be taken against a local instance rather than the deployed box: the
laptop runs the repo, and a seeded local edit would let the audio be heard in a real browser
with **zero** production writes and no window. It is a weaker claim about *this deployment*,
which is what the register exists to validate, so it is not offered as a substitute. It is
offered as the cheaper way to separate two questions that have been fused since §29: whether
the audio chain works at all, and whether this box's data lets it run.

### §33.6 Position

Phase 1C remains **NO-GO**, and the reason is now fully measured rather than inferred:

- The code supports playback (§30: 36 tests, 12 caught mutations, all against the deployed
  pin).
- The data does not, anywhere in the deployment (§31, §32, §33.1).
- Every reuse path is closed (A, B, C measured as zero; E and F refused on principle).
- The one remaining path is four writes and a window, with **no AI cost** — a correction to
  §32.4 — and one unrecoverable S3 object.

Nothing was placed, linked, uploaded or deployed. `.w6` remains prepared and unauthorized.
`AUTHORIZED_TO_RUN = $false`. The next move is Evoni's: authorize the four writes, take the
local route of §33.5, or stop here with the offline proof on record.

## §34 The bounded execution plan for the four-write fixture. Prepared, not run.

Evoni, "Prime Studios -- Phase 1C Minimal Scene Fixture Decision", 2026-12-09:
option 1 accepted, the four-write design approved, and execution explicitly
withheld -- "this message does not authorize executing the writes yet. Prepare
the exact sequence for review." Nothing in this section has been run. No row
was created, no set linked, no object uploaded, no gate opened.
`AUTHORIZED_TO_RUN = $false`. Phase 1C remains NO-GO.

She also set the standard this section has to meet: "Do not infer that a route
is safe merely because source inspection shows it exists." §34.2 is the answer
to that instruction, and it is the reason this plan does not begin with a write.

Every claim below is against the deployed pin
`5cb756789dad23383dd8001dc4ec8132340bd0b2`, confirmed with
`git diff --quiet <pin> -- <file>` for `sceneSetRoutes.js`,
`episodeEditService.js`, `episodeEditRoutes.js`, `generationClaimService.js`
and `assetBucket.js`: all five are byte-identical to the box.

### §34.1 Two prerequisites nobody has measured, and either one makes all four writes pointless

Reading the upload path end to end turned up two conditions this programme has
never measured. They are not refinements. If either fails, **all four writes can
succeed and the playback is still silent** -- which is precisely the outcome the
sixth window produced for a different reason, and precisely what her
"do not infer" instruction is guarding against.

**(1) An S3 bucket must be set on the server, and the two paths read different
chains.** The still upload resolves its bucket as
`S3_PRIMARY_BUCKET || AWS_S3_BUCKET || S3_BUCKET_NAME` (`sceneSetRoutes.js:104`).
The take's signed URL resolves it as
`AWS_S3_BUCKET || S3_PRIMARY_BUCKET || S3_ASSET_BUCKET` (`assetBucket.js:14`).
The precedence is inverted between them. Consequences:

- If no name is set, step 3 sends `PutObject` with `Bucket: undefined`, and
  separately `takeSigner` (`episodeEditService.js:519-536`) returns
  `{ audio_url: null, audio_unavailable: 'BUCKET_NOT_CONFIGURED' }`, which
  `eventSource` (`previewPlan.js:146-161`) renders as "Audio playback is
  unavailable: the server's media bucket is not configured." Silence.
- If both of the first two names are set to **different** buckets, the still is
  written to one and the audio is signed out of the other. Each step looks
  healthy in isolation and the rollback target is not the bucket you would guess.

**(2) The take's audio object must actually exist in S3, and nothing in the
application checks.** `rawClipMedia.signedUrl` (line 82) presigns a
`GetObjectCommand` and returns the URL; it never reads the object. The source
says so itself, at `previewPlan.js:140-142`: "Neither sentence claims the stored
object was checked -- nothing in this path reads S3." So a take row carrying an
`s3_key` yields a perfectly well-formed signed URL for an object that may not be
there. The `<audio>` element 404s, `applySounds` has no error path for that, and
the Editor shows a playing playhead over silence with nothing wrong on screen.

The approved take was produced in the historical Voice Studio work. Whether its
object is still in the bucket -- or was ever written -- is unmeasured. This is
the single most decisive unknown remaining in Phase 1C, and it is cheaper to
measure than to discover after spending a window.

### §34.2 `scripts/d5b/PROBE-preflight-v4.ps1` -- prepared, read-only, to run FIRST

A plan whose prerequisites are unmeasured is not an executable plan. The
pre-flight is therefore part of the sequence, not an optional extra, and it is
read-only: 16 statements, every one a `SELECT`, plus exactly one
`aws s3api head-object`. It creates, links, uploads and deletes nothing, and it
contains no assignment to the window guard.

What it measures:

| | |
|---|---|
| R1 | `edit_revision` **as of execution time** -- the value step 4 must send |
| R2 | the §28 placement still live, id **and** `created_at` both unchanged |
| R3 | the take: not superseded, its length, its content type, and `KEYLEN` |
| R4 | clips still 0, linked sets still 0, beat 1 not locked short, the show |
| R5 | both bucket chains, from `dev.env` **and** from `/proc/<pid>/environ`, and whether they agree |
| R6 | **`head-object` on the take's object** -- the check the application does not do |

Four deliberate restraints:

- **The take's `s3_key` is never printed.** It is held in a shell variable, and
  only its length is reported, as `KEYLEN`. Consistent with the E1 windows,
  which read no `s3_key` into the console either.
- **No bucket name is printed.** Only whether each chain resolves, and whether
  the two resolve to the same bucket. The interlock harness enforces this: a
  check rejects any `echo` that interpolates either resolved bucket variable.
- **A 403 is not an absence.** R6 reports `ABSENT-OR-REFUSED` and refuses to
  choose between them; the box's instance role may simply not be allowed to HEAD
  the object. The raw line is printed so the distinction is hers to make.
- **`/proc` records the exec-time environment only.** A variable set by pm2
  after exec, or a `dev.env` edit without a restart, appears in one line and not
  the other. The script says so and prints both.

Harness result, `python3 -I scripts/d5b/test-probe-interlock.py`:

```
########## PROBE-preflight-v4.ps1 ##########
  -- negative controls (each MUST be refused)
     refused      a single-quoted q call the old counter could not see
     refused      a write verb inside a double-quoted statement
     refused      a statement that does not start with SELECT or WITH
     refused      a row-removing statement
     refused      a row lock
     refused      a shell redirection that writes a file
     refused      a pm2 restart smuggled into the shell
     refused      psql -f instead of -c
     refused      the psql form changed away from the reviewed one
     refused      a carriage return in the payload
  -- the real payload PASSES: 16 statements, every one a SELECT
  -- structure
     ok    (8 COMMON checks)
     ok    the revision is read at execution time, not carried from section 28
     ok    the take's object existence is actually checked
     ok    a refusal is distinguished from an absence
     ok    both bucket chains are measured, not just one
     ok    the take's s3_key is never echoed, only its length
     ok    no bucket name is printed, only whether a chain resolves
     ok    the exec-time limit of /proc environ is stated
     ok    a public-read failure on the still is separated from audibility
     ok    the placement's created_at is checked, not just its id
     ok    a locked beat 1 shorter than the take is reported NO
     ok    the script says it must be run BEFORE the writes are decided

FAILURES: 0
```

**Three defects the harness caught in this script before Evoni could run it**,
recorded because "it passed" is not evidence and because each was mine:

1. A per-file check I wrote as `... is False or True` -- an expression that is
   true for every input. A check that cannot fail, the exact defect class this
   programme exists to catch, written by me into the harness that exists to
   catch it. Replaced with a real assertion over the script's `echo` lines, and
   the reason is recorded in a comment beside it rather than silently fixed.
2. `grep -q "^$V="` in the payload. The interlock's statement pattern has no
   lookbehind while its invocation pattern does, so the quiet-flag spelling
   collided with the `q` helper's name and read as a 17th, uncounted SQL
   statement. Replaced with `grep -c` and a comparison. **The interlock was
   right and was not loosened.**
3. The comment I then wrote to explain (2) quoted the offending spelling as an
   example, and was itself refused -- the interlock reads the whole payload,
   comments included. Correct behaviour; the comment was reworded instead.

A fourth, smaller one: `2>/dev/null` on the `pgrep` call tripped the
redirect-into-an-absolute-path rule. Removed; `pgrep` writes nothing to stderr
when it finds no match.

The script has **not** been parse-checked, because this session has no
PowerShell. `scripts/d5b/ps-parse-check.ps1` on the laptop is the gate for that,
and it must read `PARSE: OK` before the script is run.

### §34.3 Her ten pre-write questions, answered

**1. Exact show and episode identifiers.**

| | |
|---|---|
| episode | `addd05f8-0b80-43a9-a242-d6bcd9522154` (number 1, `evaluation_status` null) |
| show | `7ddd08ce-d21b-410b-af63-f00c63b4c991` |
| approval (the take) | `cee9ba74-e998-4df9-b3d8-7a017f469660` (in 0, out 3000, source 3000, beat 1, line 0) |
| placement (must survive) | `f56e0518-9d86-40a1-8239-e3509dbe08fb`, created `2026-12-08 23:06:53` |
| instance / region | `i-016395bb5f7a51a0b` / `us-east-1` |

The show id matters for step 1: `episodesError` (`sceneSetRoutes.js:204-209`)
refuses with "An episode belongs to another show" unless the episode's
`show_id` equals the set's resolved show. Passing `show_id` explicitly makes
`resolveSetShowId` return it, so the two agree by construction.

**2. Existing route validation requirements.**

*Step 1, `POST /api/v1/scene-sets`* (`sceneSetRoutes.js:477-594`): `name` and
`scene_type` are required (400 otherwise); `scene_type` must be one of
`HOME_BASE, CLOSET, EVENT_LOCATION, TRANSITION, OTHER` (`:162`); `name` is 255
characters at most and cannot be blank (`fieldsError`, `:178-198`); `show_id`
must be an existing, not-deleted show; `episode_ids` must be a valid id list and
every episode must belong to the resolved show. The set is created with
`generation_status: 'pending'`, and each `episode_ids` entry is linked via
`SceneSetEpisode.findOrCreate` in the same call (`:578-586`).

*Step 2, `POST /api/v1/scene-sets/:id/angles`* (`:1742-1792`): `angle_name` and
`angle_label` both required (400 otherwise); `angle_kind` optional and
constrained to `ANGLE_KINDS` when given; the angle is created with
`generation_status: 'pending'`.

*Step 3, `POST /api/v1/scene-sets/:id/angles/:angleId/upload*`
(`:1921-1960`): both path ids must be UUIDs; the angle must belong to that set
(404 otherwise); `refuseWhileGenerating` answers 409 `ALREADY_GENERATING` only
when `generation_status === 'generating'` **and** the claim is fresh
(`generationClaimService.js:34-38`) -- a `pending` angle is not live, so a
freshly created angle is not refused; at least one file must arrive on field
`image` or `images` (400 "No image file provided"); the key is
`scene-sets/<setId>/angles/<angleId>/still-<epoch>.<ext>`; on success
`still_image_url` is set and `generation_status` becomes `'complete'`.
**No `aiRateLimiter` on this route** -- unlike every `generate*`/`analyze` route
in the file. No AI call, no model, no token spend.

*Step 4, `POST /api/v1/episodes/:episodeId/edit/scene-clips*`
(`episodeEditRoutes.js:122` to `episodeEditService.placeSceneClip`, `:749-782`):
`beat_number` via `beatOf`; `sceneSource` (`:705-730`) requires the angle to
exist, neither it nor its set soft-deleted, the set **linked to this episode**
(409 `ANGLE_NOT_LINKED`) and `still_image_url` non-null (409 `NO_STILL`);
`sceneRange` (`:732-741`) refuses any `source_in_ms`/`source_out_ms` on a still
(400 `BAD_RANGE`); `duration_ms` is required for a still and must be at least 1;
`position` defaults to `max(position)+1` within the beat, and a taken position is
409 `POSITION_TAKEN`.

The link `sceneSource` checks is `scene_set_episodes`, which is exactly the
table `episode_ids` writes. **`PUT /episodes/:id/locations` is not needed and is
not in this plan** -- and that is the structural difference from the event-role
path refused in §32: `episode_locations` is untouched, so no production fact
about the episode's Place is rewritten to buy a playback test.

**3. Permitted image type and size.** `image/jpeg`, `image/png` or `image/webp`
only -- anything else is rejected by the `fileFilter` with "Only JPEG, PNG, and
WebP images are allowed". Maximum **10 MB** (`limits: { fileSize: 10 * 1024 * 1024 }`,
`:108-115`). Storage is `memoryStorage`, so the file is held in the API
process's memory before the single `PutObject`. Refusals come back as 400/413
rather than 500 (`uploadOrRefuse`, `:118-124`). Field name `image` (max 1) or
`images` (max 20); the route takes `uploaded[0]`.

Recommendation: a **1x1 or 8x8 PNG of one to two kilobytes**. The picture is
irrelevant to the test -- `sceneSource` only checks the URL is non-null, and
`beatTimeline` takes its length from the clip row's `duration_ms`, never from
the image. A tiny file minimises the one thing that does not roll back.

**4. Authentication and ADMIN requirements.**

| Step | Middleware | Note |
|---|---|---|
| 1 | `requireAuth` only | **but** `episode_ids` is ADMIN-gated: 403 `AUTH_GROUP_REQUIRED` with `fields: ['episode_ids']` if not ADMIN (`:500-509`). Refused whole and before anything is made. |
| 2 | `requireAuth, authorize(['ADMIN'])` | |
| 3 | `requireAuth, authorize(['ADMIN'])` | |
| 4 | `requireAuth, authorize(['ADMIN'])` | **plus** `EPISODE_EDIT=on` (`episodeEditRoutes.js:57-62`), or every route answers 404 `EPISODE_EDIT_OFF`. |

So **steps 1-3 need no window**; only step 4 does. The token is an ADMIN access
token, read with `-AsSecureString` and held in memory only, as in the E1 windows
-- never written to a file, never echoed, never committed.

**5. Whether the existing approved take remains current.** As last measured
(`PROBE-sceneasset-v2.ps1`, 2026-12-08): not superseded, `TAKE-LEN|3000`, beat 1,
line 0. That is a measurement from yesterday, not a fact about today, so R3
re-reads it at execution time. Two things could change it: a new approval for
the same line supersedes this one (`voiceTakesFor` reads `superseded_at` and
`summary()`'s `playable`), and the Editor itself refuses to place a take whose
`playable` is false (`EpisodeEditor.jsx:383-386`). Neither has been touched by
anything in §30-§33.

**What is genuinely open is not its currency but its file** -- see §34.1(2) and
R6. A current, unsuperseded, correctly-ranged approval whose S3 object is gone
plays nothing, and reports nothing wrong.

**6. Expected `edit_revision` and If-Match behaviour. A correction:**
**there is no If-Match header in this codebase.** `grep -rn "If-Match\|if-match\|ifMatch" src/ frontend/src/` returns nothing. I used "If-Match" loosely in §33 and in `PROBE-sceneasset-v2.ps1`'s own comment; the mechanism is real but it is not an HTTP header, and anyone executing from that wording would have sent a header the server never reads and had the write refused for a missing revision instead.

The real mechanism is a **body field**:

- `base(req)` reads `req.body.edit_revision` (`episodeEditRoutes.js:95`).
- `revisionOf` (`episodeEditService.js:184-189`) refuses absent/empty with 409
  `EDIT_REVISION_REQUIRED` and a non-digit string with 400 `BAD_REVISION`.
- `withEdit` (`:211-232`) opens a transaction, checks the episode, ensures the
  `episode_edit_state` row, re-reads it `FOR UPDATE`, and compares. A mismatch
  is 409 `EDIT_CHANGED` carrying `current_revision`.
- On success the revision advances by exactly one and `updated_by`/`updated_at`
  are stamped. The response carries the new `edit_revision`.

Expected values: **1** as measured on 2026-12-08, re-read by R1, sent as
`"edit_revision": "1"` in step 4's body, and **2** afterwards. Steps 1-3 write to
`scene_sets`, `scene_angles` and `scene_set_episodes` and go nowhere near
`withEdit`, so they do not move it. A guessed value is how a 409 happens; R1
exists so it is not guessed.

**7. How each successful write will be verified.**

| Step | Expected | Read-back |
|---|---|---|
| 1 | 201, `data.id`, `data.show_id` = the show | one row in `scene_set_episodes` for (set, episode), `deleted_at` null |
| 2 | 201, `data.id`, `data.scene_set_id` = the set, `generation_status` `pending` | the angle row, `still_image_url` null |
| 3 | 200, `data.still_image_url` non-null, `generation_status` `complete` | the angle row again; and `head-object` on the new key, the same check R6 makes of the take |
| 4 | 200, `data.scene_clip_id`, `data.edit_revision` = 2 | the clip row: `beat_number` 1, `source_kind` `angle_still`, `duration_ms` 3000, `source_in_ms`/`source_out_ms` null, `deleted_at` null |

Then, and only then, the playback check itself: `GET .../edit` and confirm
`duration` is 3000 rather than 0, and `GET .../mix` and confirm the dialogue
event is present with a non-null URL. Those two reads settle the §29 blockers
without touching anything.

**8. How partial completion will be handled without deleting evidence.**
Forward-only, and stop at the first result that is not explained -- the E1
discipline. Specifically: **no cleanup during the attempt.** Whatever exists
stays, with its id written down. A set with no angle, or an angle with no still,
is harmless: it is unreferenced by any edit, invisible to the Editor, and costs
nothing. Rollback, if wanted at all, is a separate decision made afterwards with
the record in front of her, not a reflex in the middle of a failure. The
artifacts of each step (the ids, the raw responses, the read-backs) are the
evidence of where it stopped, and deleting them to tidy up would destroy exactly
what makes the next attempt cheaper.

**9. S3 object retention and cost.** One object, at
`scene-sets/<setId>/angles/<angleId>/still-<epoch>.<ext>`, in whichever bucket
the upload chain resolves (R5). At the recommended 1-2 KB: S3 Standard storage
is about $0.023 per GB-month, so roughly **$0.00000005 per month** -- five
hundred-millionths of a cent; one PUT request is about $0.000005. The cost is
not the point.

**Retention is the point: this object does not roll back.** Deleting an S3
object is on CLAUDE.md's gated list, so it stays until Evoni separately
authorizes a delete. The four scene-set delete routes soft-delete database rows
and do not remove stored objects. So the honest statement is: the three database
writes are reversible by authorized ADMIN deletes; **the uploaded object is
permanent until a separate yes.** One orphaned development image, recorded
rather than glossed.

**10. Whether the scene clip will be visible to normal development users.** Two
different answers, and the distinction is why her TEST labelling matters:

- **The scene set and its angle: yes, to any signed-in account.**
  `GET /api/v1/scene-sets` is `requireAuth` only (`:267`) -- not ADMIN. The set
  carries `show_id` `7ddd08ce`, so it appears in that show's Scene Sets list for
  any signed-in user, alongside real production sets.
- **The scene clip: no.** It exists only inside the episode edit, and every
  `/edit/*` route is ADMIN **and** behind `EPISODE_EDIT`. With the gate shut --
  its normal state -- the clip is unreachable, including to ADMIN.

So the only thing a normal development user can see is the set and the angle,
which is precisely what the TEST name is for. Proposed:
`name: "TEST -- Phase 1C playback fixture (do not use in production)"`,
`scene_type: "OTHER"` (asserting nothing about the show's world), and
`notes` recording the date, the authorization and that it exists only to give
the timeline a non-zero duration.

### §34.4 A material constraint her spec exposes: the Editor's UI cannot produce 3000 ms

Her design requires `duration_ms = 3000`. **The Editor's own UI cannot do that
in one write.** `EpisodeEditor.jsx:398`:

```js
if (asset.source_kind === 'angle_still') body.duration_ms = 5000;
```

A still placed by dragging it onto a beat is **hardcoded to 5000 ms**. There is
no length prompt on that path. So:

- **Placing through the UI** gives a 5000 ms clip, then needs a second write to
  trim it (`updateSceneClip`, a `PATCH`, which takes the edit lock again and
  advances the revision to 3). Two writes, revision 3, and a clip that was
  briefly 5000.
- **Placing through the route directly** with `duration_ms: 3000` gives exactly
  what she specified in one write, revision 2.

The plan therefore uses the route directly for step 4 -- which is the route she
named. Recorded because it is a difference between her spec and what the
shipped UI does, and she should know it is the reason step 4 is an HTTP call
rather than a drag.

Worth stating plainly: **a 5000 ms clip would also produce audible playback.**
The dialogue occupies 0-3000, `mixPlan`'s trim window would be 0-5000, and the
event survives it whole. It would simply not match her stated fixture, and would
leave 2000 ms of silent tail. The 3000 ms version is the tighter fixture and the
one specified; nothing about audibility turns on the difference.

### §34.5 The exact sequence, for approval

Pre-flight, read-only, no window:

```
powershell -ExecutionPolicy Bypass -File scripts\d5b\ps-parse-check.ps1 scripts\d5b\PROBE-preflight-v4.ps1
powershell -ExecutionPolicy Bypass -File scripts\d5b\PROBE-preflight-v4.ps1
```

**Decision point.** If R6 reports the take's object absent, or R5 reports no
asset-bucket chain, **stop.** The four writes would spend an S3 object and a
window proving something already known to be impossible, and the real finding
would be the missing object. If C1-C9 all read YES, the writes are worth making.

Steps 1-3, ADMIN, **no window required**:

```
POST /api/v1/scene-sets
{ "name": "TEST -- Phase 1C playback fixture (do not use in production)",
  "scene_type": "OTHER",
  "show_id": "7ddd08ce-d21b-410b-af63-f00c63b4c991",
  "episode_ids": ["addd05f8-0b80-43a9-a242-d6bcd9522154"],
  "notes": "Phase 1C playback fixture, Evoni 2026-12-09. Exists only to give the timeline a non-zero duration. Not production content." }
  -> 201, data.id = <SET>
```

```
POST /api/v1/scene-sets/<SET>/angles
{ "angle_name": "TEST still", "angle_label": "TEST still" }
  -> 201, data.id = <ANGLE>, generation_status "pending"
```

```
POST /api/v1/scene-sets/<SET>/angles/<ANGLE>/upload
  multipart/form-data, field "image", a 1-2 KB PNG
  -> 200, data.still_image_url non-null, generation_status "complete"
```

Step 4, ADMIN **and** `EPISODE_EDIT=on` -- the only step needing a window, and
not authorized by her message:

```
POST /api/v1/episodes/addd05f8-0b80-43a9-a242-d6bcd9522154/edit/scene-clips
{ "beat_number": 1,
  "source_kind": "angle_still",
  "source_id": "<ANGLE>",
  "duration_ms": 3000,
  "edit_revision": "<the value R1 measured>" }
  -> 200, data.scene_clip_id, data.edit_revision = 2
```

Note what step 4 must **not** carry: no `source_in_ms`, no `source_out_ms`
(400 `BAD_RANGE` on a still), and no `If-Match` header -- `edit_revision` is a
body field (§34.3.6).

That window needs to cover only step 4 and the two verification reads
(`GET .../edit`, `GET .../mix`). It does not need Voice Studio, it places no
dialogue, and it saves no version. It is a materially smaller window than the
six that preceded it, and it is still a window, and still hers to authorize
separately.

### §34.6 Her success criteria, and how each is checked

| Criterion | Check | Predicted |
|---|---|---|
| one scene clip covering 0-3000 ms | the clip row; `GET .../edit` `duration` | 3000, from `beatTimeline` |
| one existing, unchanged approved dialogue placement | R2 before, the same read after: id and `created_at` identical | unchanged -- nothing in the sequence writes `timeline_items` |
| a nonzero playable timeline | `GET .../edit` `duration` | 0 becomes 3000 |
| the dialogue event included in the audio mix | `GET .../mix`; the event present with a non-null URL | included -- proven offline in §30 (P5, P7) |
| no additional dialogue placements | count of live `dialogue_placement` rows | stays 1 |
| no Save Draft, no new edit version | `POST /versions` is never called | `episode_edit_versions` unchanged |

Findings move as the offline suite measured (§30.1): **15 blocking and 1 warning
become 14 blocking and 0 warning.** One blocking finding is traded rather than
removed -- giving beat 1 a length creates a `prime_footage_missing` requirement
it could not have at zero length, because `coverageFindings` skips beats where
`beat.end <= beat.start`. That prediction was wrong when I first wrote it (I
predicted 13) and is recorded as measured.

### §34.7 Position

The plan is complete and bounded, and it is not ready to run, for one reason
that is not about authorization: **two of its prerequisites are unmeasured, and
either one would make all four writes pointless.** `PROBE-preflight-v4.ps1`
measures both, read-only, in a single SSM call, with every negative control
refused by the harness.

My recommendation is to run the pre-flight and nothing else. If R6 finds the
take's object, the four writes are worth the one permanent S3 object and a
small, playback-only window. If it does not, the finding is that the approved
take has no file -- and that is a more important fact about Phase 1C than
anything the four writes would have shown, obtained for the price of one
read-only command.

Nothing was created, linked, uploaded, deleted or deployed. `.w6` remains
prepared and unauthorized. No seventh E1 window was run.
`AUTHORIZED_TO_RUN = $false`. Phase 1C remains NO-GO pending audible playback.

## §35 The pre-flight ran. Nine conditions, nine passes, and the take's file is really there.

Evoni, "Prime Studios -- Phase 1C S3 and Fixture Preflight Authorization",
2026-12-09: one execution of the existing `PROBE-preflight-v4.ps1` against the
development environment, read-only, with six required evidence items and an
explicit instruction not to proceed to fixture creation on a clean pass.

Run on the laptop at `67ba95bdf`, `PARSE: OK`, caller
`arn:aws:iam::637423256673:user/evoni-admin`, instance `i-016395bb5f7a51a0b`
`Online`, `Status=Success ResponseCode=0`, end marker `PREFLIGHT-DONE` reached.
One SSM command, `CommandId 41f2df2e-9cf7-42d4-a00f-b3a768799ffb`. Raw output:

```
R1 ---- the revision step 4 must send, read at execution time
STATE-ROWS|1
REVISION|1
R2 ---- the section 28 placement is live and unchanged
DLG-LIVE|1
DLG-ID|f56e0518-9d86-40a1-8239-e3509dbe08fb
DLG-AT|2026-12-08 23:06:53
R3 ---- the approved take: still current, and the object it names
TAKE-ROWS|1
TAKE-SUPERSEDED|no
TAKE-LEN|3000
TAKE-CTYPE|audio/wav
KEYLEN|128
R4 ---- the fixture's starting state, re-measured today
CLIPS-LIVE|0
SETS-LINKED|0
BEAT-ROWS|0
BEAT1-LOCKED|none
EP-SHOW|7ddd08ce-d21b-410b-af63-f00c63b4c991|(null)
R5 ---- the S3 bucket settings: the still upload and the take's URL read DIFFERENT chains
DEVENV|AWS_S3_BUCKET|SET
DEVENV|S3_PRIMARY_BUCKET|UNSET
DEVENV|S3_ASSET_BUCKET|UNSET
DEVENV|S3_BUCKET_NAME|UNSET
UPLOAD-BUCKET|RESOLVED
ASSET-BUCKET|RESOLVED
BUCKETS-SAME|YES
PROC|UNREADABLE|the episode-api pid or its environ could not be read
R6 ---- does the take's object actually exist? The Editor never checks this
HEAD|EXISTS|264678      audio/wav
PREFLIGHT-DONE
```

```
   C1 the revision step 4 must send        FOUND  edit_revision = 1 (send exactly this, as a body field)
   C2 the section 28 placement, intact     YES  one live placement, id and created_at both unchanged
   C3 the approved take, still current     YES  not superseded; 3000 ms, which fills the 3000 ms interval
   C4 starting state matches section 30    YES  no live scene clip, no linked scene set
   C5 beat 1 is not locked short           YES  no episode_beat_production row at all, so no locked length and modeOf defaults to required
   C6 the still upload has a bucket        YES  the upload chain resolves, so PutObject has a target
   C7 the take URL has a bucket            YES  the asset chain resolves, so takeSigner can presign
   C8 both paths use the same bucket       YES  the still and the audio live in one bucket
   C9 the take audio object exists in S3   YES  head-object found it; audible playback is possible
```

### §35.1 Her six evidence items, answered against the measurement

**1. Bucket variables configured; do the two paths resolve to the same bucket?**
`AWS_S3_BUCKET` is **SET**; `S3_PRIMARY_BUCKET`, `S3_ASSET_BUCKET` and
`S3_BUCKET_NAME` are all **UNSET**. Both chains resolve, and
`BUCKETS-SAME|YES`. No bucket name was printed, as required.

This is better than a coincidence, and it is worth saying why. Exactly one of
the four names is set, and that one name -- `AWS_S3_BUCKET` -- appears in
**both** chains:

```
upload  S3_PRIMARY_BUCKET || AWS_S3_BUCKET || S3_BUCKET_NAME   -> second term
audio   AWS_S3_BUCKET || S3_PRIMARY_BUCKET || S3_ASSET_BUCKET  -> first term
```

So the inverted precedence that §34.1(1) warned about **cannot bite on this
configuration**, whichever order the chains are read in. The divergence risk
needs two of the names set to different buckets; here only one is set at all.
The hazard was real and is not present.

**2. Does the approved audio object exist and is it accessible?** Yes.
`head-object` returned `264678  audio/wav`: the object is present in the
resolved bucket, the call was permitted, and its content type matches the
`voice_source_assets` row's `audio/wav`.

**3. The three-way distinction.** **`OBJECT_PRESENT`.**
Not `OBJECT_ABSENT`, not `ACCESS_REFUSED_OR_UNKNOWN`. The distinction does not
have to be inferred from an error string, because there was no error: the call
succeeded and returned the object's length and type, which only a successful
`HeadObject` does.

**4. Placement live, approval current, `edit_revision` is 1.** All three.
`DLG-LIVE|1` with `DLG-ID` and `DLG-AT` both matching the §28 record exactly
(`f56e0518-9d86-40a1-8239-e3509dbe08fb`, `2026-12-08 23:06:53`);
`TAKE-SUPERSEDED|no` with `TAKE-LEN|3000`; and **`REVISION|1`**, which is the
value her plan requires and the value step 4 must send as a body field.

**5. The target show's scene-set and angle prerequisites, nothing created.**
`SETS-LINKED|0` -- no scene set is linked to the episode, so every angle in the
database still fails `ANGLE_NOT_LINKED`. `CLIPS-LIVE|0` and `BEAT-ROWS|0`
confirm the §30 starting state. `EP-SHOW` re-confirms show
`7ddd08ce-d21b-410b-af63-f00c63b4c991` with `evaluation_status` null, so
`saveEpisodeLocations`' accepted-episode refusal is not in play. That the show
has **zero** scene sets of its own was measured by `PROBE-playable-episode-v3`
(`OWN-SETS|0`) and was not re-read here.

**6. No environment flags, workers or failsafe timers changed.** None were.
This remains an attestation about the payload's content rather than a
before-and-after reading of the flags, and it is backed offline: no write verb,
no `pm2`, no `systemctl`, no redirect into a file, no assignment to the window
guard, and ten negative controls each refused by
`scripts/d5b/test-probe-interlock.py`. The script's own closing line, printed
above, is `This script wrote nothing. No row, no object, no gate, no file.`

### §35.2 The object's byte count independently corroborates the take's length

`TAKE-LEN|3000` is a database measurement: `out_ms - in_ms` across
`line_voice_approvals` and `line_voice_candidate_revisions`. `264678` bytes is a
fact about the stored object, read from S3 by a different mechanism entirely.
They agree:

```
264678 - 44 (WAV header)  = 264634 payload bytes
264634 / 88200 bytes/sec  = 3.0004 seconds
exactly 3000 ms would be    264644 bytes  ->  34 bytes of difference
```

88,200 bytes per second is 44.1 kHz, 16-bit, mono. The 34-byte excess is the
size of a small extra chunk, which a WAV writer routinely adds. Two caveats kept
honest: other format combinations give the same byte rate (22.05 kHz 16-bit
stereo, for one), so this corroborates the **duration** and does not determine
the format; and a byte count is not a decode.

But as a cross-check it is worth having. The database says the take is 3000 ms.
The object in the bucket is 3.0004 seconds of audio at a standard rate. Nothing
about this take is a stub, a placeholder or a zero-length file -- which is
exactly the failure mode §34.1(2) was written to catch, and it is now ruled out
by measurement rather than by assumption.

### §35.3 What `PROC|UNREADABLE` costs, and why it does not change the verdict

The `pgrep`/`/proc` corroboration did not come back: the episode-api pid was not
found or its `environ` was not readable. The self-match hazard flagged before
execution (the payload contains the literal string `episode-api`) did not
materialise -- it read nothing at all rather than reading the wrong thing, which
is the safer of the two failures.

No verdict depends on it. C6, C7, C8 and C9 are all computed from the values
sourced out of `dev.env`, and `grep -c "^PROC"` over the script's verdict
section finds nothing: `PROC` feeds no condition. This is the position E1-v10
took of the same technique -- `/proc` "CORROBORATES and never" decides.

**What is genuinely left unconfirmed by it**, stated plainly: `dev.env` holds
`AWS_S3_BUCKET`, but the *running* API process was not read, so if that process
was exec'd before the variable was added to `dev.env` it would not have it, and
`takeSigner` would still return null with `BUCKET_NOT_CONFIGURED`.

That gap is already closed by the shape of the plan, without a window and
without a new probe. **Step 3 is itself the measurement.** The upload route
resolves `S3_BUCKET` at module load **inside the running process**
(`sceneSetRoutes.js:104`), so if the live API lacks the variable, step 3's
`PutObject` fails and says so -- at a reversible, no-window, no-AI step, before
anything is spent. The sequence as written already tests the one condition the
pre-flight could not confirm, at the cheapest point in the order. No reordering
is needed.

### §35.4 Position

Every prerequisite the four-write fixture depends on is now measured, and all
nine pass. The two conditions §34.1 raised -- the inverted bucket chains and the
possibly-missing audio object -- are both resolved favourably, the first
structurally (only one name is set, and it is in both chains) and the second by
a successful `HeadObject` whose byte count independently corroborates the take's
3000 ms.

What remains unproven is narrow and unchanged from §34: that a browser fetches
the signed URL and the audio decodes. Neither is measurable without the clip and
the gate, and neither is in doubt for a 3.0-second `audio/wav` object that is
demonstrably present.

Per her instruction, **nothing follows automatically from this pass.** Fixture
creation is not begun. No set, angle, still or clip exists that did not exist
before; no flag, worker or timer was touched; no gate was opened.
`AUTHORIZED_TO_RUN = $false`. `.w6` remains prepared and unauthorized. No
seventh E1 window was run. Phase 1C remains NO-GO pending audible playback.

## §36 The three authorized writes, prepared as one script. Not yet run.

Evoni, "Prime Studios -- Phase 1C Scene Fixture Authorization", 2026-12-09,
accepting §35 at `7dcbc5c95`: "I authorize ONLY steps 1-3 of the existing
section 34.5 fixture plan, using the existing development environment and
existing ADMIN routes." Step 4 is excluded by name. `.w6` and the E1 window
are excluded. `AUTHORIZED_TO_RUN` must remain false.

`scripts/d5b/FIXTURE-steps123-v1.ps1`, 568 lines, is that sequence. It has
**not** been run: these are HTTP writes needing her ADMIN token, which only
exists on the laptop, and this session has neither PowerShell nor a token.

### §36.1 The two guards are different things, and both are respected

Her sentence "AUTHORIZED_TO_RUN must remain false" names the **E1 window**
guard in `E1-window-v10.ps1`, which arms a gate enablement and an API restart.
That file is untouched and still reads `$AUTHORIZED_TO_RUN = $false`; nothing
in the new script assigns to it, and the guard harness asserts that over the
script's *executable* lines.

This script opens no gate, restarts nothing and places no clip, so it is not
that window. Its own guard is `$FIXTURE_AUTHORIZED`, armed for one run under
the authorization quoted above. Spelling that out rather than quietly reusing
a name she had just told me to leave alone.

### §36.2 The write interlock, and the proof that it refuses

Three POST paths, nothing else:

```
^/scene-sets$
^/scene-sets/<uuid>/angles$
^/scene-sets/<uuid>/angles/<uuid>/upload$
```

Any other method is refused. Any path naming `/edit`, `scene-clips`,
`dialogue`, `versions`, `locations` or `/episodes/` is refused by name. Both
write functions call the guard before issuing anything, and the script
**self-tests the guard at startup**: one positive control that must be
permitted and nine negative controls that must each be refused, including
step 4's own path. A single permitted negative control aborts the run before
the token is even read.

`scripts/d5b/test-fixture-guard.py` checks this offline. It **parses
`$ALLOWED` and `$FORBIDDEN_WORDS` out of the `.ps1` source** rather than
holding copies, so widening the allowlist in the script changes what the
harness tests:

```
  -- parsed from the script: 3 allowed patterns, 6 forbidden words
  -- negative controls (each MUST be refused)
     ok    24 of 24 refused
  -- positive controls (each MUST be permitted)
     ok    3 of 3 permitted -- the guard is not simply refusing everything
  -- structure
     ok    (25 checks)

FAILURES: 0
```

The positive controls are not decoration. A guard that refuses everything
passes every negative control and is useless; those three assertions are what
distinguish a working guard from a broken-shut one.

**Six mutations of the script, all caught:**

```
M0 unmutated                                      -> exit 0
M1 allowlist anchor removed                       -> exit 1
M2 method check disabled                          -> exit 1
M3 forbidden words gutted                         -> exit 1
M4 uuid pattern loosened to .*                    -> exit 1
M5 case-sensitivity dropped (-cne to -ne)         -> exit 1
M6 a write call renamed, breaking the count       -> exit 1
M7 restored                                       -> exit 0
```

**M2 and M3 were MISSED on the first run, and both misses were informative.**

M2 -- disabling the method guard -- was invisible because the harness parses
the allowlist out of the source but **transcribes** the method comparison, and
a transcription cannot catch a change to the thing it transcribes. Fixed by
asserting the guard's own line, case-sensitive operator included.

M3 -- gutting the forbidden-word list -- changed no decision, because the
three-pattern allowlist already refuses everything outside it. That is an
**equivalent mutant, not a missed defect**: the word list is defence in depth
and buys a named refusal instead of a generic one. Asserted structurally,
which is the only way to assert something that changes no outcome. Worth
recording as a distinction, because "the mutation was not caught" and "the
mutation does nothing" are different findings and only one is a problem.

### §36.3 Four defects found in my own work before it could be run

1. **A malformed conditional in the guard itself**:
   `if ([string]$path).Contains($w)` -- unbalanced parentheses, which would
   have been a parse error in the one function whose job is refusing writes.
   Corrected to `if (([string]$path).Contains($w))`.
2. **No TLS pin.** Windows PowerShell 5.1 can still default to TLS 1.0, which
   the API refuses. `E1-window-v10.ps1` sets `SecurityProtocol = Tls12` at its
   line 108 for exactly this reason and I had omitted it; every request would
   have failed at the handshake. Added, with the citation. One line covers
   both `Invoke-RestMethod` and `System.Net.Http`.
3. **A structure check that matched my own prose.** The no-assignment check
   fired on the header sentence documenting that `E1-window-v10.ps1` still
   reads `$AUTHORIZED_TO_RUN = $false`. The check was about executable code all
   along, so it now reads the script with comment lines stripped. The same
   confusion of prose for code once had a documentation sentence refused as an
   unscoped `UPDATE`.
4. **A check that matched a string literal.** The no-retry-loop check,
   written as `/\b(for|while|do)\b.*retry/i`, fired on the operator guidance
   text "do not retry blind and do not improvise" inside a `Write-Host`.
   Narrowed to loop constructs, which is what a retry loop actually is, and
   paired with the existing "exactly three writes are issued" assertion.

Both (3) and (4) were corrections to the **checks' reach**, not relaxations of
what they forbid, and the reasoning for each is recorded in a comment beside
it rather than silently applied.

### §36.4 Her pre-execution requirements, and where each is met

| Requirement | Where |
|---|---|
| verify the exact target show and episode | PHASE 0b asserts both are UUIDs and prints them; and step 1's own `episodesError` (`sceneSetRoutes.js:204-209`) refuses live if the episode is absent or belongs to another show -- a route-level check that fails closed, not an assumption |
| verify current authentication | PHASE 2b, the reviewed two-route precheck (`GET /shows` for acceptance, `GET /admin/rate-limit-refusals` for ADMIN), copied verbatim from `E1-window-v10.ps1:881-930`. Only `confirmed` continues; 401 is `refused`, anything else is `unconfirmed`, and both stop before any write |
| absence of duplicate TEST scene resources | PHASE 3 lists the show's sets (`?scope=show&show_id=`) and stops if any name contains TEST. **An unreadable list is a stop, not "no duplicates"** |
| the §34 validation requirements and image rules | the payloads are the §34.5 literals; the image is `image/png`, 72 bytes, one of the three permitted types and far inside the 10 MB limit |

The image is an embedded base64 literal, written to a temp file at run time,
with its **sha256 asserted before the upload**
(`b4f60d0c2af23b9c5f74aca9c81cd536dea7378ec55783208e63dc904d2a6481`), so the
bytes that go up are the reviewed bytes. An 8x8 solid grey PNG. Nothing is
downloaded and no AI is called; the harness asserts both.

### §36.5 Verification after each write

| Write | Verified by |
|---|---|
| 1 | the response's `data.id` and `data.show_id`, then `GET /scene-sets/:id` -- which returns `episodes`, `angles` and `show` -- asserting **exactly one** linked episode, that it is the target, and that the new set has zero angles |
| 2 | the response's `scene_set_id`, then the same read asserting exactly one angle, that it is the one just created, and that its still is still absent |
| 3 | the response's `generation_status` and non-null still, then the same read again, then a **HEAD against the stored URL** to answer whether it is reachable through the existing media delivery path |

On the HEAD: 200 is readable; **403 is reported as the bucket blocking public
reads, with the explicit note that it does not affect audibility** --
`sceneSource` only checks the URL is non-null and `beatTimeline` takes its
length from the clip row; 404 is flagged as needing investigation before step 4
is ever considered; a failed request is `UNKNOWN` rather than a verdict.

### §36.6 Secret discipline

Her instruction: do not expose bucket names, storage keys, signed URLs, tokens
or credentials. **The still's URL contains the bucket name, so it is never
printed.** `UrlShape()` is the only function that touches it and returns
present/absent, the character count, whether it is HTTPS, and the file
extension -- no substring of the URL itself. The harness asserts that no
`Note` or `Write-Host` interpolates the URL except through `UrlShape`, and
that `UrlShape` contains no `Substring`.

The token is read with `-AsSecureString`, converted in memory, held in one
header and cleared in `finally`; only its length is reported. `Scrub()` strips
bearer tokens, `PGPASSWORD` and S3 signature and credential query parameters
from everything written to the console.

### §36.7 Partial failure

The first failure stops the run. Whatever was created stays, and a **PARTIAL
STATE block prints on both the success and the failure path** -- set id, angle
id, and whether the image was uploaded, with the S3 object marked `RETAINED as
evidence, no deletion authorized`. There is no retry, no duplicate, no
deletion and no database access of any kind: the script speaks only HTTP to
the existing routes. The harness asserts there is no `while`/`do` loop, no
`psql`, no SSM, and no removal of any created resource.

### §36.8 What the script cannot verify, stated rather than glossed

The dialogue placement and the edit revision live behind `EPISODE_EDIT`, so no
route available to this script can read them. Nothing in these three writes
touches `timeline_items` -- they write `scene_sets`, `scene_angles` and
`scene_set_episodes` only -- but **"cannot be touched by this code" is an
argument, not a measurement.** The script says so in its own closing output.

The measurement is `PROBE-preflight-v4.ps1` re-run afterwards: R1 confirms the
revision is still 1, R2 confirms the placement is live with its id and
`created_at` unchanged. That is read-only and already reviewed, and it needs
its own authorization since the last one covered a single execution.

### §36.9 Position

Prepared, harnessed, mutation-tested, and not run. Steps 1-3 require no window
and no AI. Step 4 is excluded by her authorization and refused by name in the
script's own interlock.

Not yet done, and required before the run: the laptop's parse check. This
session has no PowerShell, so `scripts/d5b/ps-parse-check.ps1` must read
`PARSE: OK` first -- the more so after finding an unbalanced-parenthesis
defect in the guard function.

`AUTHORIZED_TO_RUN = $false`. `.w6` prepared and unauthorized. No seventh E1
window. Phase 1C remains NO-GO until the existing dialogue can be played
audibly and the development environment safely restored.

## §37 The three writes ran and succeeded. The fixture exists.

Evoni ran `FIXTURE-steps123-v1.ps1` on the laptop at `b42dc953b`, `PARSE: OK`,
under her "Phase 1C Scene Fixture Authorization" of 2026-12-09. The write
interlock self-tested first (1 positive control permitted, 9 of 9 negative
controls refused, including step 4's own path by name), then the ADMIN
credential was confirmed against both precheck routes, then the duplicate
check, then the three writes. All three succeeded and all three verified.

### §37.1 The created resources

| | |
|---|---|
| scene set | `ed303567-3fa3-42f2-8151-7ab13a350661` |
| angle | `5c4a661f-5aea-4c72-8c7a-0d0c5f21cb0d` |
| still | one S3 object, 72 bytes, `image/png`, sha256 `b4f60d0c2af23b9c5f74aca9c81cd536dea7378ec55783208e63dc904d2a6481`, **RETAINED** |

Name `TEST -- Phase 1C playback fixture (do not use in production)`,
`scene_type` `OTHER`, show `7ddd08ce-d21b-410b-af63-f00c63b4c991`.

### §37.2 Verification, as measured

**Write 1.** `success=True`, `generation_status pending`, `show_id` equal to the
target show. Read back through `GET /scene-sets/:id`: `episodes` = **1**, that
one link being `addd05f8-0b80-43a9-a242-d6bcd9522154` (episode number 1), and
`angles` = 0. Linked to the intended synthetic episode and to nothing else.

**Write 2.** `success=True`, `scene_set_id` equal to the set just created,
`generation_status pending`, `still_image_url` absent. Read back: exactly one
angle on the set, and it is the one created.

**Write 3.** `HTTP 200`, `success=True`, `generation_status complete`,
`still_image_url` present. Read back the same. The URL was never printed: only
its shape, `present, 181 characters, https=yes, extension=png`.

The pre-write duplicate check measured `the show's scene sets: 0`, which agrees
exactly with §35's `OWN-SETS|0` and confirms nothing had changed since.

### §37.3 Step 3 closed the gap §35.3 left open

`PROBE-preflight-v4.ps1` could not read the running API process's environment
(`PROC|UNREADABLE`), so whether the **live process** had the bucket variable
was unconfirmed -- only `dev.env` had been read. §35.3 said the gap would be
closed by the shape of the plan rather than by a new probe, because the upload
route resolves `S3_BUCKET` at module load inside the running process
(`sceneSetRoutes.js:104`), so a missing variable would make step 3 fail.

**Step 3 returned 200 with a stored URL, so the running process has the
bucket and can write to S3.** The prediction held and the gap is closed by a
write that had to happen anyway, at no extra cost and with no window.

### §37.4 One real finding: the still is stored at a URL that is not publicly readable

`HEAD` against the stored URL returned **403**. The bucket does not serve
unauthenticated reads.

This is not a cosmetic footnote, so it is worth being precise about what it
does and does not mean.

**What it does mean.** The upload route stores a **plain, unsigned** public S3
URL (`sceneSetRoutes.js:1951`: `https://<bucket>.s3.<region>.amazonaws.com/<key>`),
and the Editor uses that string **directly**. The angle reaches the browser
through `GET /scene-sets` into `mediaIndex` (`EpisodeEditor.jsx:136-159`), and
`framePlan` reads it raw (`previewPlan.js:73`:
`url: a ? (a.still_image_url || a.thumbnail_url || null) : null`). Nothing
presigns it. So the `<img>` will 403 and the frame will not render.

**And nothing in the application will say so.** `framePlan` reports
`name: 'Missing angle'` only when the source does not *resolve*; here it
resolves to a non-null URL that happens to be unfetchable, so no "missing"
state is reached. `coverageFindings` raises `scene_missing` from the absence of
a clip, not from an unreachable picture, so no finding appears either. The
Editor will show a blank or broken frame and report nothing wrong -- which is
exactly the kind of silent state this programme keeps running into, and a
future reviewer could easily misread it as the fixture having failed.

**What it does not mean.** It does not affect audibility, and that is not an
assumption:

- `sceneSource` checks only that `still_image_url` is non-null
  (`episodeEditService.js:714`), so **step 4 would still succeed**.
- `beatTimeline` takes the clip's length from `duration_ms` on the clip row,
  never from the image, so the timeline would still become 3000 ms.
- the audio comes from the take's presigned URL through `takeSigner`, an
  entirely separate path, whose object §35 measured as present.

**Scope, honestly stated.** This says something about the product beyond this
fixture: any still stored by this route is stored as a public URL in a bucket
that refuses public reads, so no such still is renderable without a presign or
a public-read policy. Whether the five existing still-bearing sets on show
`9bd0655f` render is **unmeasured** -- they may have been written when the
bucket policy differed, or by a different path. Recorded as an observation for
a separate read, not as a Phase 1C finding and not acted on here.

### §37.5 The script is now disarmed

`$FIXTURE_AUTHORIZED` is set back to `$false` with a SPENT banner naming the
run and the three ids. A second invocation would create a duplicate scene set
on a live show, and re-arming it is Evoni's decision rather than a session's.
`test-fixture-guard.py` now asserts that a script declaring itself SPENT is
disarmed, so this is kept by the harness and not by a memory of intent.
`FAILURES: 0` with that check in place.

### §37.6 Unresolved risks

1. **The still is not renderable (§37.4), and nothing reports it.** Harmless
   to audibility, misleading to a reviewer. If it matters, the fix is a product
   decision -- presign the still on read, or allow public reads on that prefix
   -- and neither is authorized or proposed here.
2. **The S3 object is retained and cannot be removed** without a separate
   explicit yes, per CLAUDE.md. One orphaned 72-byte development image.
3. **The dialogue placement and the edit revision are still unverified by
   measurement.** Nothing in these three writes touches `timeline_items` --
   they wrote `scene_sets`, `scene_angles` and `scene_set_episodes` only -- but
   that remains an argument rather than a measurement. `PROBE-preflight-v4.ps1`
   re-run is the measurement (R1 revision still 1, R2 placement live, id and
   `created_at` unchanged). Read-only, already reviewed, and needing its own
   authorization since the last one covered a single execution.
4. **`placeSceneClip` has still never run against real data on this
   deployment** (§33). Whatever runs step 4 exercises that route for the first
   time in production, so a route failure there must be read as a route
   failure, not as evidence that playback is impossible.
5. **The TEST set is visible to any signed-in account** in show `7ddd08ce`'s
   Scene Sets list, because `GET /scene-sets` is `requireAuth` only
   (`sceneSetRoutes.js:267`). That is why it is named as it is.

### §37.7 Position

The fixture exists and is correct: one TEST scene set linked only to the
synthetic episode, one angle under it, one stored still. Every prerequisite
step 4 needs is now in place -- the angle is linked, so `ANGLE_NOT_LINKED` no
longer applies, and `still_image_url` is non-null, so `NO_STILL` no longer
applies.

Step 4 was not attempted and is not authorized. It is the only remaining write
and the only one needing a window, and it would need `edit_revision` re-read
immediately beforehand rather than assumed to still be 1.

`AUTHORIZED_TO_RUN = $false`. `FIXTURE_AUTHORIZED` disarmed. `.w6` prepared and
unauthorized. No seventh E1 window. No gate opened, no restart, no AI call, no
deletion, no Save Draft. Phase 1C remains NO-GO until the existing dialogue can
be played audibly and the development environment safely restored.

## §38 The image-delivery defect, recorded; and the verification v4 could not give

Evoni, "Phase 1C section 37 Acceptance and Next Preflight", 2026-12-09,
accepting §37 at `30063ee7e`. Three priorities. Nothing has been run this turn:
no probe, no write, no gate.

### §38.1 Priority 1: v4 cannot answer three of her eight items

She authorized "one read-only rerun of `PROBE-preflight-v4.ps1`" and then
listed eight things to verify. **Three of them v4 cannot measure.** Not a
judgement -- a grep of v4 returns zero hits for `edit_versions`, zero for
`VOICE_STUDIO` and zero for `app.env`.

| Her item | v4 | |
|---|---|---|
| 1 placement live and unchanged | R2 | full |
| 2 approval still current | R3 | full |
| 3 revision measured, not assumed | R1 | full |
| 4 no additional placements **or edit versions** | R2 | **half**: counts placements, never reads the versions table |
| 5 set and angle linked correctly | R4 | **partial**: counts linked sets; a count of 1 does not say which set, nor that the angle belongs to it |
| 6 no scene clip inserted | R4 | full |
| 7 audio object still accessible | R6 | full |
| 8 both gates disabled, workers/timers as expected | -- | **none**: v4 reads four bucket variables and nothing else |

Running v4 and reporting against her list would have meant answering three
items from a script with no measurement behind them. So the script was
extended rather than the report padded.

**`scripts/d5b/PROBE-preflight-v5.ps1`** is v4 plus R7-R10, with R1-R6
unchanged -- the rerun she authorized is contained in it whole, and nothing was
dropped:

- **R7** `edit_versions` for this episode, live and total, plus the
  deployment-wide count. Her item 4's second half.
- **R8** the §37 fixture **by id**: the set live on the target show and named
  TEST; its links, asserting one to the episode and **zero to anything else**;
  the angle live, in that set, the set's only angle, and carrying a stored
  still. Her item 5, by identity rather than by count.
- **R9** `VOICE_STUDIO` and `EPISODE_EDIT` from **both** `dev.env` and
  `app.env`, plus the sourced values. An unreadable file reports UNREADABLE and
  is explicitly **not** read as the flag being absent.
- **R10** the four reserved failsafe script names, the node process count and
  a process summary.

Harness, `python3 -I scripts/d5b/test-probe-interlock.py`: 10 of 10 negative
controls refused, the real payload passes with **33 statements, every one a
SELECT**, 8 COMMON checks and 10 new per-file checks, `FAILURES: 0`.

**One limit, stated in the script's own output rather than left to be
discovered.** The read-only interlock refuses the service-control binaries by
name. That is correct and was **not loosened to make item 8 easier**, so no
transient restoration unit's state is read. What is read instead: that no
failsafe script exists at any of the four names the E1 windows reserve, which
is real evidence, because the E1 window has never run and so never wrote one.
File absence at four reserved names is not the same as reading a unit's state,
and `UNIT-STATE|NOT-READ` says so. A reading of the unit would need a
separately reviewed command, not this script.

**A correction carried in:** §34.6 named the versions table
`episode_edit_versions`. It is **`edit_versions`**
(`episodeEditService.js:1336`, `:1347`). v5 uses the right name; the wrong one
would have produced an error rather than a false zero, but it would have been
read as a failed probe rather than as my typo.

### §38.2 Priority 2: the image-delivery defect, recorded and not fixed

Her instruction: document the behaviour, do not fix it during Phase 1C, do not
make the bucket public or relax its policy, do not replace or delete the image,
and preserve it for a scoped application-code review after E1. Recorded here;
nothing was changed.

**The behaviour, as measured on 2026-12-09.**

1. **The upload succeeds and the URL is stored.** `POST
   /scene-sets/:id/angles/:angleId/upload` returned 200 with
   `generation_status: 'complete'` and a `still_image_url` of 181 characters
   (§37.2). The object is in the bucket: the same run proved the live API can
   write to S3 (§37.3).
2. **The stored URL is raw and unsigned.** `sceneSetRoutes.js:1951` builds
   `https://<bucket>.s3.<region>.amazonaws.com/<key>` by string construction.
   No presign, no expiry, no signature.
3. **An unauthenticated read of it returns 403.** Measured by HEAD in §37.
   The bucket does not serve public reads -- which is the correct posture for
   a bucket holding production media, and is not the defect.
4. **The Editor uses that URL directly.** The angle reaches the browser
   through `GET /scene-sets` into `mediaIndex`
   (`EpisodeEditor.jsx:136-159`), and `framePlan` reads it raw
   (`previewPlan.js:73`:
   `url: a ? (a.still_image_url || a.thumbnail_url || null) : null`).
   Nothing between the database and the `<img>` presigns it.
5. **The result is a blank preview with no corresponding finding.** This is
   the part worth the record. `framePlan` reports `name: 'Missing angle'` only
   when the source fails to **resolve**; here it resolves to a non-null string
   that happens to be unfetchable, so no missing-source state is ever reached.
   `coverageFindings` raises `scene_missing` from the **absence of a clip**,
   not from an unreachable picture, so no blocking or warning finding appears
   either. The Editor shows an empty frame and reports that everything is
   fine.

**Why it does not block the playback test**, each by reference and not by
assumption:

- `sceneSource` tests only that `still_image_url` is non-null
  (`episodeEditService.js:714`), so the scene clip can still be placed.
- `beatTimeline` takes the clip's length from `duration_ms` on the clip row.
  The image is never measured.
- the dialogue audio comes from `takeSigner` through `rawClipMedia.signedUrl`
  -- a presigned GET on a different path, whose object §35 measured present at
  264,678 bytes.

So the fixture is sound for an **audio** test and will look broken on screen.
That combination is exactly what a reviewer could misread, which is why it is
written down before anyone looks at the Editor.

**Scope, honestly bounded.** Any still stored by this route is stored as a
public URL in a bucket that refuses public reads, so no such still is
renderable without a presign or a public-read policy. Whether the five existing
still-bearing sets on show `9bd0655f` render is **unmeasured** -- they may
predate the current bucket policy, or have been written by a different path.
That question belongs to the post-E1 review, not here.

**Not done, deliberately:** no bucket policy touched, no presign added, no
code changed, the image not replaced and not deleted. Carried forward as an
open item for a scoped application-code review after E1.

### §38.3 Priority 3: the scene-clip payload, and the revision that must be read

The exact body, against `placeSceneClip` (`episodeEditService.js:749-782`):

```
POST /api/v1/episodes/addd05f8-0b80-43a9-a242-d6bcd9522154/edit/scene-clips
{ "beat_number": 1,
  "source_kind": "angle_still",
  "source_id": "5c4a661f-5aea-4c72-8c7a-0d0c5f21cb0d",
  "duration_ms": 3000,
  "edit_revision": "<the value C1 reads back -- NOT a remembered 1>" }
```

Field by field:

- `source_id` is the **angle** id from §37, not the set id. `sceneSource`
  looks the angle up and checks its set's link to this episode.
- `source_kind` `angle_still` makes `source_duration_ms` null and requires
  `duration_ms` explicitly, which is why 3000 can be set exactly.
- **no `source_in_ms`, no `source_out_ms`**: `sceneRange` refuses either on a
  still with 400 `BAD_RANGE` (`:733`).
- **no `If-Match` header.** There is none in this codebase (§34.6);
  `edit_revision` is a body field read by `base(req)`
  (`episodeEditRoutes.js:95`).
- `position` omitted, so it defaults to `max(position)+1` within the beat,
  which is 0 for the first clip.
- `index` omitted.

**On the revision: her instruction is right and it is not a formality.**
§35 measured 1, and §37's three writes went to `scene_sets`, `scene_angles`
and `scene_set_episodes`, none of which passes through `withEdit`, so 1 is
what I expect. But `revisionOf` refuses an absent value with 409
`EDIT_REVISION_REQUIRED` and `withEdit` refuses a stale one with 409
`EDIT_CHANGED` under `FOR UPDATE` -- so a remembered value that has moved
produces a refusal that looks like a route failure on a route that has never
run here before (§37.6 item 4). The value goes in from C1 of the same sitting,
not from this document.

Both of step 4's former blockers are now gone: the angle's set is linked, so
`ANGLE_NOT_LINKED` no longer applies, and `still_image_url` is non-null, so
`NO_STILL` no longer applies. The 403 does not reach either check.

### §38.4 Position

Nothing was run, written, enabled or changed this turn. `v5` is prepared,
harnessed and unrun; it has not been parse-checked, because this session has no
PowerShell, so `ps-parse-check.ps1` must read `PARSE: OK` first.

`AUTHORIZED_TO_RUN = $false`. `FIXTURE_AUTHORIZED` disarmed, with the harness
asserting it stays that way. `.w6` prepared and unauthorized. No seventh E1
window. No scene clip. The §28 placement untouched. Phase 1C remains NO-GO
pending audible playback.

## §39 v5 ran. Nothing is wrong with the box. Three things were wrong with my script.

Evoni, "section 38 v5 Read-Only Preflight Authorization", 2026-12-09: one
read-only execution, conditional on laptop verification. Every Step 1 gate
passed before the run:

- `git pull --ff-only` to **`d5a244508`**;
- SHA-256 **`3497F416…5278`**, the CRLF value of the two I filed, so the file
  on disk is the reviewed source;
- `PARSE: OK`;
- the harness at **`FAILURES: 0`**, with v5's ten negative controls each
  refused and `the real payload PASSES: 33 statements, every one a SELECT`.

Then one SSM command, `beb12989-fd05-488e-948a-098855586f05`,
`Status=Success ResponseCode=0`, `PREFLIGHT-DONE` reached.

### §39.1 Her Step 2 list, as measured

| Her item | Measured | |
|---|---|---|
| exactly one live placement, `f56e0518…` | `DLG-LIVE\|1`, `DLG-ID` and `DLG-AT 2026-12-08 23:06:53` both unchanged | **VERIFIED** |
| approval remains current | `TAKE-SUPERSEDED\|no`, `TAKE-LEN\|3000`, `audio/wav` | **VERIFIED** |
| actual persisted `edit_revision` | **`REVISION\|1`** | **VERIFIED** |
| zero edit versions, no duplicate placements | `VER-ALL\|0`, `VER-LIVE\|0`, `VER-ANY\|0` (none anywhere in the deployment); one placement | **VERIFIED** |
| set `ed303567…` on the intended show, linked only to the episode | `SET-ROWS\|1`, `SET-NAMED-TEST\|1`, `LINK-ROWS\|1`, `LINK-TO-EP\|1`, **`LINK-OTHER\|0`**; the **show** did not read back | link **VERIFIED**; show **NOT VERIFIED** (§39.2) |
| angle `5c4a661f…` in that set, still retained | `ANG-ROWS\|1`, `ANG-IN-SET\|1`, `ANG-COUNT\|1`, `ANG-STATUS\|complete`, `ANG-HAS-STILL\|1`, `ANG-STILL-LEN\|181` | **VERIFIED** |
| no live scene clip | `CLIPS-LIVE\|0` | **VERIFIED** |
| audio object accessible | `HEAD\|EXISTS\|264678  audio/wav` | **VERIFIED** |
| both gates disabled | `GATE\|dev.env\|VOICE_STUDIO\|0`, `…\|EPISODE_EDIT\|0`, same for `app.env`, and both `GATE-SOURCED` UNSET | **VERIFIED** |
| worker inventory unchanged | `NODE-PROCS\|2` only | **NOT VERIFIED** (§39.3) |
| reserved failsafe paths absent | three PRESENT, `.w6` ABSENT | **expected state** (§39.4) |

`SETS-LINKED|1` and `SETS-LINKED-NOW|1`: the episode has exactly one linked
scene set, the §37 fixture, and nothing else.

**No discrepancy was found on the box.** Every number that describes the
deployment is either what §35 and §37 predicted or what her authorization
created. The three `NO` verdicts are all mine.

### §39.2 Defect one: `max()` has no uuid overload, so C11 compared nothing

```
SET-SHOW|ERROR:  function max(uuid) does not exist
LINE 1: SELECT coalesce(max(show_id)::text,'(none)') FROM scene_sets...
```

I wrote `coalesce(max(show_id)::text, …)`, putting the cast **outside** the
aggregate. `DLG-ID` in the same payload has it **inside** — `max(id::text)` —
and worked. So C11 compared an empty string against the expected show and
reported `NO`.

**The set's show is therefore NOT VERIFIED by this run.** §37 recorded write 1
answering `show_id 7ddd08ce…` and `GET /scene-sets/:id` reading the same back,
which is real prior evidence from a different mechanism — but it is not this
run's measurement, and her instruction is explicit that unreadable evidence
reports NOT VERIFIED. It does.

Two mitigations worth noting: the statement **errored rather than returning a
false value**, so nothing wrong was believed; and the error did not corrupt the
parse of the following lines, which all read back cleanly.

### §39.3 Defect two: C4 contradicted C14 about the same number

```
C4  starting state matches section 30   NO   clips=0 sets=1
C14 the episode has exactly one linked set   YES   the fixture, and nothing else
```

C4 came across from v4 verbatim, where it asserted the §30 **starting** state:
no clip **and** no linked set. §37 linked a set deliberately, under her
authorization. So C4 reported `NO` for precisely the state she had asked for,
while C14 — which I added to the same file — called the same number correct.
Two checks in one script disagreeing about one integer, and I shipped both.

The box is right and the check was stale. In v6, C4 is about the scene clip
only, which is the part that must still be zero; the linked-set count is
C14's job.

### §39.4 Defect three: a false premise, in the one place I should have known better

```
C16 no restoration failsafe script exists   NO
    /root/d5b-e1-failsafe.sh, /root/d5b-e1-twogate-failsafe.sh,
    /root/d5b-e1-twogate-failsafe.sh.w1
```

I wrote C16 to expect all four names absent, on the stated premise that *"the
E1 window has never run"*. **That premise is false, and this register says so
in my own words.** Six windows ran. All three present files are expected:

- `/root/d5b-e1-failsafe.sh` is the Stage A artefact, marked in
  `E1-window-v10.ps1:143-150` as **"PRESERVED, NEVER WRITTEN"** — it is
  supposed to be there and later windows refuse to touch it;
- `/root/d5b-e1-twogate-failsafe.sh` is residue the second window is recorded
  as leaving behind (`E1-window-v10.ps1:190`);
- `.w1` is the first window's residue, preserved deliberately (`:202`).

And `.w6` **ABSENT** is the reading that actually carries information: it is
what "no relocation was run" looks like on disk, which is exactly right.

**On the distinction she drew.** She told me not to equate absent failsafe
scripts with independently verified inactive timers. My C16 made the same
conflation in the opposite direction — it treated *present files* as a
discrepancy, when a script on disk is not an armed timer either. §25 recorded
both failsafe units independently as `LoadState|not-found`, `inactive`,
next-elapse `infinity`, `listed|0`. What is missing today is a **fresh**
reading of the units, not any reading ever; v6 still refuses to produce one
with a forbidden binary and still says `UNIT-STATE|NOT-READ`.

### §39.5 Worker inventory: NOT VERIFIED, and v6 narrows the gap honestly

The recorded baseline (§25) is `PM2INV|episode-api|online|39` plus
`PM2INV|episode-worker|online|1`. That shape comes from the process-manager
binary, which the read-only interlock refuses by name and which was **not**
loosened. v5 reported only `NODE-PROCS|2`, which is consistent with two node
processes — api and worker — and says nothing about restarts.

So **restart counts are NOT VERIFIED, and will stay so in any version of this
script.** v6 adds R11, each node process's elapsed run time via `ps` alone: a
process up longer than the §37 writes is direct evidence no restart followed
them. A weaker claim than the counts, labelled as weaker, and C17 reports
`UNKNOWN` rather than YES if the youngest process is too young to settle it.

`PROC-LIST` was truncated by its own `head -n 6` before reaching node, so it
shows postgres, kworker, sh, nginx and the probe's own `sort`. Not a defect,
but not informative either.

### §39.6 `PROBE-preflight-v6.ps1`: three fixes and one addition

1. `max(show_id::text)`, the cast inside the aggregate. Also applied to
   `scene_type` and `generation_status`, both enums, which `max()` cannot take
   either.
2. C4 narrowed to the scene clip.
3. C16 rewritten against the **recorded** artefact baseline — three named
   paths expected PRESENT, `.w6` expected ABSENT — with a per-path mismatch
   report.
4. R11 / C17, elapsed run time as restart evidence.

Harness: 10 of 10 negative controls refused, `33 statements, every one a
SELECT`, 8 COMMON and 10 new per-file checks, `FAILURES: 0`. v5 is marked
SUPERSEDED in the sweep with its three defects named, so it is not corrected
in place.

**A fifth instance of one recurring defect class, and the harness now carries
the fix.** Four checks in this programme have failed on a script's own header
prose rather than its code: the sentence documenting
`$AUTHORIZED_TO_RUN = $false`; the operator text "do not retry blind"; and
twice over a v6 header that **quotes the broken SQL it announces as fixed**.
Rather than repair each one again, `test-probe-interlock.py` now has
`payload_of()` — the heredoc alone, no PowerShell, no header — and `flat()`,
which collapses whitespace so a check still matches a line-wrapped comment.
Checks about SQL now read the SQL by default.

**And one check I had to narrow because it was wrong, not because it was
inconvenient.** "No `max(col)::text` anywhere" flagged
`max(edit_revision)::text` and `max(duration_ms)::text`. Both are **valid** —
numeric columns — and both returned correct values in the v5 run (`REVISION|1`,
`BEAT1-LOCKED|none`). That was a style rule wearing a correctness rule's
clothes, and obeying it would have meant editing two working statements. The
real rule is narrow: `max()` has no overload for uuid or enum, so those
columns need the inner cast. The reasoning is recorded beside the check.

### §39.7 Position

Her Step 3 said not to proceed automatically on a clean pass, and it was not a
clean pass. **The box is clean**; the script was not. Nothing follows from this
turn.

Carried forward: the set's show is NOT VERIFIED until v6 reads it; restart
counts are unreadable by any version of this probe; the unit state wants a
fresh, separately reviewed reading if she wants one.

`REVISION|1` is the measured value step 4 would send — and it still must be
re-read in the same sitting as any such write rather than taken from this
document.

Nothing was written, enabled, restarted or deployed. No scene clip. The §28
placement untouched and verified so. `AUTHORIZED_TO_RUN = $false`.
`FIXTURE_AUTHORIZED` disarmed. `.w6` prepared and unauthorized, and measured
absent on disk. No seventh E1 window. Phase 1C remains NO-GO pending audible
playback.

---

## §40 — v6 ran: every required item measured, and the one item v5 left open is closed

Authorization: "Prime Studios — Final Preflight v6 Authorization", Evoni,
2026-12-09. One read-only execution of `PROBE-preflight-v6.ps1`, conditional on
four pre-execution gates.

### §40.1 The four gates, measured before execution

| Gate | Required | Measured |
|---|---|---|
| revision | `059eefb6d` | `059eefb6d`, fast-forward from `d5a244508` |
| SHA-256 | `14D2E0B3…FBD1` (CRLF) | `14D2E0B3B2D9C3EE425E27853454AF5168F05DBBC5A33599D509438E3F4C1EB8` |
| PS 5.1 parse | `PARSE: OK` | `PARSE: OK  scripts\d5b\PROBE-preflight-v6.ps1` |
| interlock harness | `FAILURES: 0`, 10/10 refused, 33 SELECT-only | `FAILURES: 0`; 10 negative controls refused; "the real payload PASSES: 33 statements, every one a SELECT" |

v3, v1 and v5 printed `SKIPPED, superseded` with their defects named; v4 and v2
were checked in full and passed.

### §40.2 Her required results, each against its measurement

| Required | Verdict | Measurement |
|---|---|---|
| One live dialogue placement, original id and approval | VERIFIED | `DLG-LIVE\|1`, `DLG-ID\|f56e0518-9d86-40a1-8239-e3509dbe08fb`, `DLG-AT\|2026-12-08 23:06:53` — id and created_at both unchanged from §28 |
| Approval current, 3000 ms | VERIFIED | `TAKE-ROWS\|1`, `TAKE-SUPERSEDED\|no`, `TAKE-LEN\|3000`, `TAKE-CTYPE\|audio/wav`, `KEYLEN\|128` |
| `edit_revision = 1`, measured live | VERIFIED | `STATE-ROWS\|1`, `REVISION\|1` — read at execution time, not carried |
| Zero edit versions | VERIFIED | `VER-ALL\|0`, `VER-LIVE\|0`, `VER-ANY\|0` (deployment-wide zero, so Save Draft has never run anywhere) |
| Correct scene set and show association, by id | VERIFIED | `SET-ROWS\|1`, `SET-SHOW\|7ddd08ce-d21b-410b-af63-f00c63b4c991`, `SET-TYPE\|OTHER`, `SET-NAMED-TEST\|1` |
| Exactly one episode link, no unrelated links | VERIFIED | `LINK-ROWS\|1`, `LINK-TO-EP\|1`, `LINK-OTHER\|0`, `SETS-LINKED-NOW\|1` |
| Correct angle and stored still | VERIFIED | `ANG-ROWS\|1`, `ANG-IN-SET\|1`, `ANG-COUNT\|1`, `ANG-STATUS\|complete`, `ANG-HAS-STILL\|1`, `ANG-STILL-LEN\|181` |
| Zero live scene clips | VERIFIED | `CLIPS-LIVE\|0`; beat 1 unlocked (`BEAT-ROWS\|0`, `BEAT1-LOCKED\|none`) |
| Audio object accessible in S3 | VERIFIED | `HEAD\|EXISTS\|264678  audio/wav` |
| Both gate flags absent | VERIFIED | `GATE\|dev.env\|VOICE_STUDIO\|0`, `GATE\|dev.env\|EPISODE_EDIT\|0`, both again in `app.env`, and `GATE-SOURCED\|…\|UNSET` for both |
| No unexpected change to the fixture | VERIFIED | every id above matches §37 exactly; nothing new appeared |

Buckets: `DEVENV\|AWS_S3_BUCKET\|SET` with the other three `UNSET`;
`UPLOAD-BUCKET\|RESOLVED`, `ASSET-BUCKET\|RESOLVED`, `BUCKETS-SAME\|YES`.
`PROC\|UNREADABLE` again — unchanged, and no longer load-bearing: §37 step 3's
200 already proved the running process's upload bucket.

**The item v5 left open is closed.** v5 reported
`SET-SHOW|ERROR: function max(uuid) does not exist` — my defect, the cast
outside the aggregate. v6 casts inside (`max(show_id::text)`) and returns
`7ddd08ce-d21b-410b-af63-f00c63b4c991`, the target show. The association is now
verified by id in the database, not inferred from §37's HTTP read-back.

The three v5 defects are all fixed and confirmed by this run: C4 reports
`YES  0 live scene clips (linked sets: 1 -- see C14)` instead of contradicting
C14; C16 judges the four reserved failsafe paths against the recorded artefact
baseline and reports `YES  the three preserved artefacts present, .w6 absent --
no relocation ran`.

### §40.3 Worker state and uptime — reported separately, and one over-claim withdrawn

Measured, by `ps` alone:

```
NODE-PROCS|2
NODE-UP|164632
NODE-UP|50052
NODE-UP-COUNT|0
UNIT-STATE|NOT-READ
```

Two node processes exist (`pgrep -c node` → 2) and their elapsed run times are
**45.7 hours** and **13.9 hours**.

**`NODE-UP-COUNT|0` is wrong, and it is my defect.** `ps -eo comm= | grep -c
'^node$'` anchors against a column `ps` pads, so the anchors never match; the
`awk` form on the line above splits fields and matched twice, as did `pgrep`.
Two independent measurements say 2 and the anchored count says 0, so the count
is the thing that is broken, not the box. Nothing downstream depends on it
except C17's wording.

**C17's printed verdict over-claims and is withdrawn.** It read
`YES  0 node processes, the youngest up 13.9 hours -- longer ago than the
section 37 writes`. Two problems, both mine:

1. "0 node processes" is the defective count above, printed inside a sentence
   that then describes the age of processes it has just said do not exist.
2. The clause "longer ago than the section 37 writes" is not a comparison the
   script makes. The code is `if ($minUp -gt 7200)` — a fixed two-hour
   threshold. The §37 write timestamps were never read back, so nothing in this
   run establishes that the youngest process predates them.

So: **the elapsed times are VERIFIED; "no restart since the §37 writes" is NOT
VERIFIED.** What is honestly supported is narrower — two node processes are
running, the youngest for 13.9 hours, and neither has restarted within the last
13.9 hours.

**Restart counts remain NOT VERIFIED, in every version.** The §25 baseline
(`PM2INV|episode-api|online|39`, `PM2INV|episode-worker|online|1`) comes from the
process-manager binary this interlock refuses by name, and that was not loosened.
Elapsed time is a weaker claim and is not the same claim.

**No inactive-timer claim is made in either direction.** `UNIT-STATE|NOT-READ`.
File presence or absence at the four reserved names is evidence about what was
written to disk; it is not a reading of a unit's state. A unit reading needs a
separately reviewed command.

### §40.4 Limits carried forward, unchanged

- `/proc` environ records the exec-time environment only; read `DEVENV` and
  `PROC` together.
- `head-object` proves the object is there now. It does not prove the browser
  can fetch the signed URL, nor that the audio decodes. The 3.0004 s byte-rate
  corroboration in §35.2 stands and is still not a decode.
- The still is served as a plain public S3 URL, not a presigned one, and an
  unauthenticated fetch returns 403 (§38.2, her Priority 2 — recorded, not
  fixed). Audibility is unaffected: `sceneSource` checks only that the URL is
  non-null and `beatTimeline` reads `duration_ms` off the clip row.
- Whether the five existing still-bearing sets on show `9bd0655f` render is
  still unmeasured.

### §40.5 State at the close of §40

Nothing was written, enabled, restarted or deployed. No scene clip. The §28
placement untouched and verified so. `AUTHORIZED_TO_RUN = $false`;
`FIXTURE_AUTHORIZED` disarmed; `.w6` prepared, unauthorized and measured absent;
no seventh E1 window. `REVISION|1` is the value a step 4 would send and must
still be re-read in the same sitting as that write rather than taken from this
document. Phase 1C remains NO-GO pending audible playback.

Per her instruction, the probe is not extended or rewritten again: it executed
safely and no material prerequisite she listed remains unverified. The two
defects in §40.3 are recorded here rather than patched into a v7.

---

## §41 — The final E1 procedure, prepared offline

Authorization: "Prime Studios — Phase 1C Final Playback Preparation", Evoni,
2026-12-09, accepting §40 at `7c2851230`. Priority 1 asks for the procedure
prepared offline; Priority 2 for failure safety; Priority 3 for the `.w6`
relocation kept and not executed. Nothing was run this turn: no probe, no
write, no gate, no relocation.

Every source line cited below was re-verified byte-identical to the deployed
pin `5cb756789dad23383dd8001dc4ec8132340bd0b2` this turn:
`episodeEditRoutes.js`, `episodeEditService.js`, `editTimeline.js`, `app.js`,
`sceneSetRoutes.js`, `auth.js`, `admin.js`, and on the frontend side
`previewPlan.js`, `EpisodeEditor.jsx`.

### §41.1 The shape of the thing: her eight objectives are not eight steps

Objectives 3–8 all sit **behind `EPISODE_EDIT=on`**. The router 404s every
route under `/api/v1/episodes/:episodeId/edit` unless the gate is on
(`episodeEditRoutes.js:58-63`), and the editor's playable-takes read needs
`VOICE_STUDIO` as well. So the final procedure is **one attended two-gate
window** — a seventh — with the scene-clip POST and the playback in its
operator pause, exactly where the sixth window put the dialogue POST.

That is why her own Restrictions ("No seventh E1 window", "No gate
enablement") and her objectives 3–8 are not in conflict: this section is the
procedure for a window she has not yet authorized.

Order, and nothing out of it:

| # | Step | Where |
|---|---|---|
| A | `.w6` relocation (frees two colliding artefact names) | separate script, already written, **not executed** |
| B | independent verification that both failsafe timers are inactive | **a new reviewed script is needed — see §41.8** |
| C | window opens: both gates on, one `dev.env` write, one `episode-api` restart, failsafe armed | `E1-window-v11` (v10 with a different operator pause) |
| D | objective 1: placement unchanged | measured in the window's pre-pause reads |
| E | objective 2: read `edit_revision` through the server | `GET …/edit` |
| F | objective 3: the one POST | operator pause |
| G | objectives 4, 5: verify clip and placement through the server | `GET …/edit`, `GET …/findings` |
| H | objectives 6, 7: duration non-zero, dialogue in the mix, audible | `GET …/mix`, then the browser |
| I | objective 8: both gates restored, independently verified | window's restoration phase |

### §41.2 Objective 3: the one write, unchanged from §38.3

```
POST /api/v1/episodes/addd05f8-0b80-43a9-a242-d6bcd9522154/edit/scene-clips
{ "beat_number": 1,
  "source_kind": "angle_still",
  "source_id": "5c4a661f-5aea-4c72-8c7a-0d0c5f21cb0d",
  "duration_ms": 3000,
  "edit_revision": "<the value step E reads back>" }
```

`requireAuth` + `authorize(['ADMIN'])` (`episodeEditRoutes.js:56`, `:122`).
No `aiRateLimiter` on this route.

**The concurrency value goes in the body, as she says.** `base(req)` reads
`req.body.edit_revision` (`episodeEditRoutes.js:95`); `revisionOf`
(`episodeEditService.js:184-189`) refuses an absent value with 409
`EDIT_REVISION_REQUIRED` and a non-numeric one with 400 `BAD_REVISION`;
`withEdit` (`:211-232`) compares it against `episode_edit_state` under
`FOR UPDATE` and answers 409 `EDIT_CHANGED` with `current_revision` on a
mismatch. **There is no `If-Match` header anywhere in this codebase.** The
§34.5 table at draft line 4117 still says `If-Match: 1`; that row is
superseded and must not be executed from.

Field discipline, each against the code:

- `source_id` is the **angle**, not the set. `sceneSource` (`:705-721`) looks
  the angle up, refuses a deleted angle or set with 404, refuses an unlinked
  set with 409 `ANGLE_NOT_LINKED`, and refuses a still-less angle with 409
  `NO_STILL`.
- `source_kind: 'angle_still'` returns `source_duration_ms: null`, so
  `duration_ms` must be sent explicitly (`:759`) — which is why 3000 can be
  set exactly rather than inherited from a source range.
- **`source_in_ms` and `source_out_ms` must be absent.** `sceneRange`
  (`:733-735`) answers 400 `BAD_RANGE` if either is present on a still.
- `position` and `index` omitted: `position` then defaults to
  `COALESCE(max(position)+1, 0)` within beat 1, which is **0**, and with
  `CLIPS-LIVE|0` measured there is nothing to collide with. (`POSITION_TAKEN`
  is the 409 if it ever did.)
- On success the route returns `{ scene_clip_id, source_duration_ms: null,
  edit_revision: "2" }` — `withEdit` advances the revision by exactly one and
  returns the new value.

### §41.3 Objectives 1 and 2: the gates before the write, with expected values

Read through the server inside the window, immediately before the POST — not
carried from this document.

| Gate | Read | Must be |
|---|---|---|
| placement unchanged | `GET …/edit` | exactly one `dialogue_placement`, id `f56e0518-9d86-40a1-8239-e3509dbe08fb`, `created_at 2026-12-08 23:06:53` |
| its anchor | the same read | `beat_start`, beat 1, `offset_ms` 0 (§31.1, `DLG-ANCHOR|beat_start|beat 1|offset 0`) |
| the take | the same read | approval `cee9ba74-…`, `in 0`, `out 3000`, `source_duration_ms 3000`, not superseded |
| no clip yet | the same read | `sceneClips` empty |
| the revision | the same read | whatever it says. **Send that.** |
| the angle | `GET …/sources` or the set read | angle `5c4a661f-…`, still present, set linked to this episode |

**The anchor is a prerequisite, not a detail.** `mixPlan` trims every event to
`[0, timeline.duration]` (`editTimeline.js:351-356`, `:363`). With the anchor
at `beat_start` beat 1 offset 0 the dialogue resolves to t=0
(`resolveAnchor`, `:112-115`) and a 3000 ms clip on beat 1 covers it exactly,
end to end. **If the anchor or the offset is anything else, stop.** A dialogue
event starting after 0 would be partly or wholly trimmed away by a 3000 ms
timeline, and "Testing media delivery." would be cut off or silent — a failure
that would look like a playback defect and would in fact be a planning error.
Do not improvise a longer clip to cover it; report and stop.

### §41.4 Objective 2 restated: why reading the revision is not a formality

§35, §39 and §40 each measured `REVISION|1`, and §37's three writes went to
`scene_sets`, `scene_angles` and `scene_set_episodes`, none of which passes
through `withEdit`. So 1 is what I expect. It is still read again, because a
stale remembered value produces a 409 on a route that has never been
exercised here, and a 409 at that moment is indistinguishable at a glance
from the route itself refusing.

### §41.5 Priority 2: failure safety

**The POST is issued once.** Not twice, under any outcome.

**The revision is itself the duplicate guard, and this is worth stating
precisely.** If the first POST landed, the revision is 2; a second POST
carrying 1 answers 409 `EDIT_CHANGED` and writes nothing. So a blind retry
cannot create a second clip *with the same body*. That is a property of the
code, not a reason to retry — a retry re-sent after re-reading the revision
**would** create a second clip, and nothing in the route prevents two clips
in beat 1 at different positions.

**On a timeout or an ambiguous response: read, do not act.** The state is
unambiguous from two numbers:

| `edit_revision` | live clips in beat 1 | Reading | Action |
|---|---|---|---|
| 1 | 0 | the write never landed | stop and report; a re-issue is a **new** authorization |
| 2 | 1 | the write landed; the response was lost in transit | proceed to §41.6 verification |
| 2 | 0 | revision moved without a clip | **stop.** Nothing in this procedure does that. Report. |
| 1 | ≥1 | a clip without a revision advance | **stop.** Same. |
| ≥3 | any | something else wrote to this edit | **stop.** Report. |

`withEdit` wraps the insert and the revision bump in one transaction
(`:220-231`), so rows 3 and 4 should be unreachable; they are listed because
"should be unreachable" is a prediction, and the point of a table is to
measure rather than predict.

**If the clip exists but playback fails:** the clip is preserved. No delete,
no `PATCH`, no second clip, no second placement, no database repair. What is
reported is the symptom as the app gives it — see §41.7 for the three
symptoms worth distinguishing.

**Nothing is deleted at any point.** No S3 object, no row, no artefact. The
test set, angle, still and audio object all stay.

### §41.6 Objectives 4 and 5: verification through the server

`GET …/edit` — the clip row and the placement in one read:

- `sceneClips` has exactly **one** entry: `beat_number` 1, `position` 0,
  `source_kind` `angle_still`, `source_id` the §37 angle, `duration_ms` 3000,
  `source_in_ms` and `source_out_ms` **null**, `source_duration_ms` null.
- the `dialogue_placement` item is **still** id `f56e0518-…` with
  `created_at 2026-12-08 23:06:53`, and is still the only one.
- `edit_revision` is 2.

`GET …/findings` — `reviewReadiness` (`episodeEditService.js:1425-1484`):

- **no `scene_source_missing`** for the new clip. The check requires the angle
  live, its set linked, and `still_image_url` non-null (`:1442-1447`) — all
  three measured in §40. Note it checks the URL is *non-null*, not that it
  fetches; see §41.7.
- `line_audio_unapproved` **is expected** for every other spoken non-Prime
  line in the synthetic script (`:1466-1472`), so `ready` will be `false`.
  That is correct behaviour and **not a playback blocker**: nothing in the
  preview path consults `ready`.

### §41.7 Objectives 6 and 7: non-zero duration, the dialogue in the mix, and audible

`GET …/mix` is the server's own answer to objectives 6 and the mix half of 7:

- `mix.duration_ms` = **3000**. It was 0 before, because `beatTimeline`
  (`editTimeline.js:87-108`) sums clip lengths and there were none.
- `mix.dialogue` has **exactly one event**: `timeline_start_ms` 0,
  `timeline_end_ms` 3000, with `approval_id` `cee9ba74-…` and the take's
  `s3_key`. Before the clip it was empty, because `cut()` trims every event
  to `[0, duration]` and a zero-length timeline trims all of them away.
- `mix.commentary` and `mix.audio` stay empty.

Then the browser. **Why a server read is not enough for objective 7:** the
sound is a real `<audio>` element fetching a presigned URL, and only pressing
play proves it decodes and is heard.

Three things the operator should know before pressing play, so a known defect
is not misread as a failure:

1. **The picture will very probably be blank.** §38.2: the upload route stores
   a raw unsigned public S3 URL (`sceneSetRoutes.js:1951`), an unauthenticated
   fetch returns 403 (measured in §37), and `framePlan` uses the URL directly
   with no presign (`previewPlan.js:73`). **Audibility is unaffected** —
   `sceneSource` checks only that the URL is non-null (`:714`), `beatTimeline`
   reads `duration_ms` off the clip row, and the dialogue audio comes from a
   separate presigned path. A blank frame with audible speech is **a pass** for
   objective 7. Her Priority 2 of 2026-12-09 recorded this and barred fixing it
   in Phase 1C; nothing here fixes it.
2. **The play control is a no-op at duration 0** (`usePreviewPlayback.js:150`,
   `if (!(latest.current.duration > 0)) return;`). If play does nothing at
   all, the clip is not on the edit — check `GET …/mix` again rather than
   pressing harder.
3. **Signed URLs live 15 minutes** (`rawClipMedia.js:73`,
   `SIGNED_URL_SECONDS = 15 * 60`). A long pause between the edit read and
   pressing play can expire the URL; the symptom is that one sound marked
   `failed`, and `onFailed` re-reads the edit (`EpisodeEditor.jsx:268`), which
   re-signs. Self-healing, but it will look like a failure for a moment.

The three playback symptoms worth distinguishing, if it does fail:

| Symptom | Where it comes from | Means |
|---|---|---|
| the sound listed with `missing: "Audio playback is unavailable: the server's media bucket is not configured."` | `previewPlan.js` `DIALOGUE_BUCKET_NOT_CONFIGURED` | the running process has no bucket — contradicts §40's `BUCKETS-SAME\|YES` |
| the sound listed with `missing: "The approved take's file is missing"` | the same function, the other branch | no `audio_url` was signed — a read failed, or the take is not playable |
| the sound present with a URL but marked `failed` | `usePreviewPlayback` per-key failure | the fetch or decode failed: expired URL, 403, or a file that is not decodable audio |

The third is the one §35.2's byte-rate arithmetic (3.0004 s at 44.1 kHz /
16-bit / mono) addresses but does not close: a byte count is not a decode.

**Browser sign-in is its own credential.** §20: the SPA's session is unrelated
to the API Bearer token, and `/episodes/:id/editor` bounces when the browser
is signed out. The operator must be signed into the SPA **as ADMIN in the
browser** before the window opens — not only holding a working API token.

### §41.8 Objective 8, and the verification she requires before any window

Restoration is the window script's own final phase, unchanged from v10: both
gates cleared from `dev.env`, one restart, the backup and the failsafe
accounted, restart accounting asserted against an accounted range, and the
failsafe cleared automatically on success. v10's own unconditional rollback
(`$HASH_UNCOND2 = '7b0f5742…'`) clears **both** gates and asserts nothing
about the pre-state, so it also covers a partial enablement — the one-gate
rollback (`144407e5…`) is deliberately not used, because it would leave
`EPISODE_EDIT` set while reporting a confirmed disable.

Independent verification of restoration, after the script says so: both gates
absent from `dev.env` **and** `app.env`, and absent from the running process's
environment — the two reads §40 already performs (`GATE|…|0` ×4 and
`GATE-SOURCED|…|UNSET`).

**Her Priority 3 requirement is not yet satisfiable, and this is the first
material blocker.** She requires "independent verification of inactive
failsafe timers before any subsequent E1 window". §40 could not give it:
`UNIT-STATE|NOT-READ`, because the read-only interlock refuses the
service-control binaries by name and that was not loosened. File presence at
the four reserved paths is evidence about what was written to disk; it is not
a reading of a unit's state, and §39's C16 made exactly that conflation in
reverse.

What would satisfy it is a **separate, separately reviewed, read-only
service-query script** — not an extension of `PROBE-preflight-v6.ps1`, which
she has told me not to extend and which is now retired (§41.10). Its
interlock would have to differ from the probe's in exactly one respect:
permit `systemctl show` and `systemctl list-timers` while refusing
`start|stop|enable|disable|restart|mask|unmask|daemon-reload` and `pm2`, and
assert that every invocation is one of the two permitted read verbs. It would
read `LoadState`, `ActiveState`, `UnitFileState` and `NextElapseUSecRealtime`
for `d5b-e1-failsafe`, `d5b-e1-twogate-failsafe`, `d5b-e1-probe-id` and
`d5b-e1-probe-sha`. **I have not written it.** It is named here for her review
first, because she asked for blockers returned rather than tooling built past
the point she stopped at.

### §41.9 Priority 3: the `.w6` relocation, kept and not executed

`scripts/d5b/RELOCATE-w6-v1.ps1` is unchanged. It renames two colliding
artefact names and deletes nothing:

```
/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate  ->  …twogate.w6
/root/d5b-e1-twogate-failsafe.sh                          ->  ….sh.w6
```

Its STEP 2 asserts the sources exist and both `.w6` destinations do not, and
its guard refuses any `mv` but those two exact pairs (`:271`, `:277`, `:298`).
§40 measured `/root/d5b-e1-twogate-failsafe.sh` **PRESENT** and
`…sh.w6` **ABSENT**, which is the failsafe half of that precondition; the
`dev.env` backup half is **not** something §40 measured, and the script
measures it itself in STEP 2.

**One gap worth her attention, stated rather than glossed.** Unlike
`E1-window-v10.ps1` (`$AUTHORIZED_TO_RUN = $false`, line 395) and
`FIXTURE-steps123-v1.ps1` (`$FIXTURE_AUTHORIZED = $false`, line 92), the
relocation script has **no arming constant**. Its only control is that nobody
invokes it: run it and it relocates. Her instruction is to keep the
established procedure and its existing safety controls, so I have changed
nothing. If she wants the same disarm-by-default property the other two
write-capable scripts have, that is one constant and one guard clause, and it
is hers to ask for.

### §41.10 The two v6 defects recorded, and the unreliable verdicts retired

Per her instruction. `PROBE-preflight-v6.ps1` is **retired**: it is now in the
harness's superseded table with both defects named, so the sweep skips it and
nobody re-runs it or reads its two bad lines as evidence.

| Retired | Why | Standing |
|---|---|---|
| `NODE-UP-COUNT` | `grep -c '^node$'` anchors against a column `ps` pads, so it read 0 while `awk` and `pgrep` both measured 2 | retired. The process count stands at **2**, on the two measurements that agree |
| C17 "no restart since the fixture writes" | printed "0 node processes" from the defective count, and its clause about the §37 writes describes a comparison the code never makes (`if ($minUp -gt 7200)`, a fixed threshold; the write timestamps were never read) | **verdict withdrawn.** What stands is the measurement: two node processes, the youngest up 13.9 hours, neither restarted within that window |

Restart **counts** remain NOT VERIFIED in every version: the §25 baseline comes
from the process-manager binary the read-only interlock refuses, and that was
not loosened. Elapsed time is the weaker claim and is not the same claim.

### §41.11 Material blockers, in the order they bite

1. **No independent reading of the failsafe timers' unit state.** §41.8. Her
   own precondition for any next window. Needs a new reviewed script; named,
   not written.
2. **No seventh E1 window is authorized**, and objectives 3–8 cannot be
   reached without one: `EPISODE_EDIT` gates every route involved
   (`episodeEditRoutes.js:58-63`).
3. **The `.w6` relocation has not run**, and the sixth window left both of its
   own artefact names occupied, so a seventh window's preflight would refuse
   on the collision.
4. **A fresh ADMIN Bearer token is required at window time.** The sixth window
   reached `BOTH-OPEN-AWAITING-TOKEN-TESTS` and then stopped on 401
   `AUTH_INVALID_TOKEN`: a well-formed Bearer the verifier rejected. §37's
   fixture run used a working token of length 1155. A token minted early and
   used late is the single most likely way to spend a window for nothing.
5. **An ADMIN browser session is required, separately from the token.** §20.
   Objective 7 is a browser act.
6. **The blank picture is expected** (§38.2) and must be pre-declared, or a
   successful audible playback will read as a failure.
7. **`ready` will be `false`** from `line_audio_unapproved` on the script's
   other lines. Correct behaviour; not a playback blocker (§41.6).
8. **Not measured, carried forward:** whether the five existing still-bearing
   sets on show `9bd0655f` render; whether the audio decodes (a byte count is
   not a decode); `ffprobe` on the box (PRE-1), which blocks the
   `angle_video` path and nothing here.

### §41.12 State at the close of §41

Nothing run. `AUTHORIZED_TO_RUN = $false`; `FIXTURE_AUTHORIZED` disarmed;
`PROBE-preflight-v6.ps1` retired; `.w6` prepared, authorized earlier, **not
executed**, with the arming gap in §41.9 named. No gate enabled, no restart,
no seventh window, no Save Draft, no E2, no AI or voice generation, no
deployment, no application-code change, no S3 policy change, no deletion. The
§28 placement untouched. `REVISION|1` is the last measured value and must
still be re-read inside the window rather than taken from this document.
Phase 1C remains NO-GO pending audible playback and safe restoration.

---

## §42 — The relocation guard, the timer measurement, and the ten-step sequence

Authorization: "Prime Studios — §41 Accepted, Final Safety Preparation",
Evoni, 2026-12-09, accepting §41 at `8397d3294`. Three priorities, all
offline. **Nothing reached the server this turn**: no SSM call, no probe, no
write, no gate, no relocation, no PowerShell execution of any kind.

### §42.1 Priority 1: the dated execution guard on `RELOCATE-w6-v1.ps1`

§41.9 recorded the gap: unlike `E1-window-v10.ps1`
(`$AUTHORIZED_TO_RUN = $false`) and `FIXTURE-steps123-v1.ps1`
(`$FIXTURE_AUTHORIZED = $false`), the relocation script had **no arming
constant**. Its only control was that nobody invoked it.

Three constants, committed disarmed:

```powershell
$RELOCATION_AUTHORIZED = $false
$RELOCATION_AUTH_DATE  = ''
$RELOCATION_AUTH_NOTE  = ''
```

and one function, `AssertArmed`, called as the **first statement of `Ssm`** —
before the interlock, before the payload is written to a temp file, before any
`aws` invocation:

```powershell
function Ssm($label, $payload, $allowMove) {
  AssertArmed $label
  [void](Interlock $payload $allowMove)
```

It refuses unless **all three** hold:

| Constant | Requirement | Why that form |
|---|---|---|
| `$RELOCATION_AUTHORIZED` | exactly `$true`, and of type `[bool]` | `-isnot [bool]` first, so the string `'true'` or the integer `1` refuses rather than arming by truthiness |
| `$RELOCATION_AUTH_DATE` | `YYYY-MM-DD`, a real calendar date, today or yesterday | **this is what "dated" buys.** An arming expires on its own, so a script armed in one sitting cannot be run weeks later by someone who has forgotten it is armed. Yesterday is allowed so a sitting that crosses midnight is not refused |
| `$RELOCATION_AUTH_NOTE` | non-empty, non-whitespace | an arming must name whose authorization it is; an unattributed arming is not permission |

An unparseable, future or stale date refuses. **A malformed authorization is
never read as permission** — the failure direction matters more than the
check.

**Why the guard sits inside `Ssm` and not at the top of the script.** Every
`aws` invocation in the file is inside `Ssm` (lines 314-325 pre-edit, all four
of them), so one guard there dominates all server reach. A guard at the top
would be equivalent today and would silently stop being equivalent the first
time someone added a quick `aws sts get-caller-identity` to a preflight. The
test asserts the dominance rather than trusting it.

**Consequence, stated plainly: a disarmed script cannot do the read-only
STEP 2 either.** That is what her instruction asks for — "before the script
can perform any server operation" — and it is what drives §42.4.

Preserved untouched, and measured so rather than asserted: the `$READ` and
`$MOVE` payloads (sha256 pinned in the test), the four rename paths, the two
retained Stage A paths, `$MV_OK`'s two authorized renames, the recorded
`dev.env` fingerprint and installed revision, the interlock's forbidden-token
list, the read-only `systemctl` verb allowlist, STEP 4's independent
confirmation, and all sixteen path assertions.

One incidental correction: the `USAGE` line named
`RELOCATE-w5-v1.ps1`, a copy-paste from the script it was derived from. An
operator following it would have run the wrong window's relocation. Fixed to
`RELOCATE-w6-v1.ps1`.

### §42.2 Priority 1: the tests, and what they prove

`scripts/d5b/test-relocate-guard.py`, new. **63 checks, 0 failures.** Three
families, because no one of them is sufficient:

**Reachability** — structural, over the real source. A re-implementation
cannot prove where a guard is called from; only the file's shape can.

```
ok    AssertArmed is the FIRST statement of Ssm
ok    the guard runs before the interlock
ok    the guard runs before the temp-file write
ok    the guard runs before the first aws invocation
ok    the file has at least one aws invocation to reason about
ok    every aws invocation is inside Ssm
ok    no aws invocation hides in a payload here-string
```

The fifth line is there deliberately: if the file ever had no `aws`
invocation, "every one is inside `Ssm`" would pass vacuously. That is the
defect class this programme keeps finding, so it is designed out rather than
watched for.

**Decision** — the guard's logic re-implemented from literals **read out of
the script's own source** (its date pattern and its maximum age are parsed
from `AssertArmed`, not retyped), then exercised:

```
15 negative controls, every one refused:
   disarmed with no date and no note        -> not armed
   $false with a valid date and note added  -> not armed
   the string 'true' instead of $true       -> not armed
   the integer 1 instead of $true           -> not armed
   armed, no date / a word / 09-12-2026 / 2026-12-9  -> date is not YYYY-MM-DD
   armed, 2026-02-30                        -> date is not a real calendar date
   armed, tomorrow / next year              -> date is in the future
   armed, two days old / last month         -> authorization has expired
   armed and dated today, note empty / whitespace -> no authorization is named
2 positive controls, both permitted:
   armed, dated today, authorization named
   armed, dated yesterday (a sitting that crossed midnight)
```

plus the control that joins the re-implementation to reality: **the file as
committed refuses**, fed the literals the file actually holds.

**Preservation** — the two payload hashes
(`READ 90854ce4…51a02`, `MOVE 34d137a5…eedff`), the six path literals,
`$MV_OK`'s two renames, the baseline fingerprint, the installed revision,
the read-only verb allowlist, the twelve forbidden `systemctl`/`systemd`
spellings, STEP 4's derivation, the count of `Ssm` call sites (3), and ascii.

Existing offline tests, re-run unchanged:

```
test-probe-interlock.py     FAILURES: 0
test-fixture-guard.py       FAILURES: 0
test-playback-mutations.py  CAUGHT: 12   MISSED: 0   of 12
test-clear-payload.sh       passed 20, failed 0
test-relocate-guard.py      CHECKS: 63   FAILURES: 0
```

**Owed to the laptop:** `PARSE: OK` from
`ps-parse-check.ps1 -Path scripts\d5b\RELOCATE-w6-v1.ps1`. There is no
PowerShell in this cloud container, so the parse is **NOT VERIFIED** here and
must be measured before the file is trusted to run. The guard adds
`[datetime]::TryParseExact` with a `[ref]`, a `-isnot [bool]` test and an `if`
subexpression inside an interpolated string — all PS 5.1 constructs, none of
them exotic, and none of them proven until that check runs.

### §42.3 Priority 2: the reuse finding — the commands already exist, reviewed

Her four required measurements are already in `RELOCATE-w6-v1.ps1`'s
`$READ` payload, inside a `tq()` shell function applied to both units, and
already behind an interlock that permits only read-only `systemctl` verbs.

| Her requirement | The existing command | Line |
|---|---|---|
| timer not armed or pending | `systemctl show -p LoadState --value $1.timer` | 438 |
| | `systemctl is-active $1.timer` | 439 |
| | `systemctl list-timers --all --no-pager \| grep -c $1` | 444 |
| service unit not active | `systemctl is-active $1.service` | 440 |
| no next scheduled activation | `systemctl show -p NextElapseUSecMonotonic --value $1.timer` | 441 |
| | `systemctl show -p NextElapseUSecRealtime --value $1.timer` | 442 |
| (corroborating) | `systemctl show -p LastTriggerUSec --value $1.timer` | 443 |
| no relevant probe timer pending | `systemctl list-timers --all --no-pager \| grep -c 'd5b-e1-probe'` | 521 |

Both units are read: `d5b-e1-twogate-failsafe` and the retained
`d5b-e1-failsafe`.

The verdict logic is `TimerQuiet` (line 606), and it is already correct in the
way that matters: it refuses to read `inactive` alone as quiet, because
`inactive` is also what a unit that never existed reports, so `LoadState` and
both `NextElapse` values are read too, and an **unreadable** value returns
`NOT CONFIRMED` rather than passing. Its verdicts are asserted as
preconditions at lines 651-652, before STEP 3 can run.

The interlock that bounds all of this (line 202) is **separate from the
probe's SQL/S3 interlock and nothing here loosens either**. It names the
read-only verbs explicitly —
`is-active|is-enabled|is-failed|list-timers|show|cat|status` (line 246) — and
forbids `stop`, `start`, `restart`, `enable`, `disable`, `mask`, `unmask`,
`daemon-reload`, `kill`, `reset-failed`, `set-` and `systemd-run` by name. It
also resolves the verb correctly past options, after an earlier spelling read
`-p` as the verb and would have refused this script's own valid payload.

`CLOSE-twogate-timer-v1.ps1` holds the same measurements for the two-gate
unit plus its journal and recorded `Result`, but it is **write-capable** (it
clears a timer when its conditions hold), so it is not a candidate for a
read-only measurement.

### §42.4 Priority 2: a new wrapper is **avoidable**, and here is the surface anyway

Her instruction permits a new wrapper only "if unavoidable". It is not, and
the reasoning is short:

The `.w6` relocation must happen **before** the seventh window regardless
(§41.11, blocker 3). Its STEP 2 is read-only, performs exactly the eight
measurements above, and **asserts the two timer verdicts as preconditions**
before any rename. So when she arms the guard for the relocation, the required
measurement arrives as part of that run, independently verified, on a separate
SSM call from the rename, and with STEP 4 repeating the whole read afterwards.

A standalone wrapper would therefore be a second script reaching the box for
data the relocation produces minutes later. **My recommendation is not to
build it.** The only thing it buys is *decoupling* — the measurement before
she decides on the relocation rather than as part of it.

If she wants that decoupling, the wrapper is `PROBE-timers-v1.ps1` and this is
its exact surface, for her review. **It is not written.**

- **Command surface, complete.** Transport: `aws sts get-caller-identity`,
  `aws ssm describe-instance-information`, `aws ssm send-command`,
  `aws ssm get-command-invocation` — the same four every script here uses, and
  no other AWS verb. Payload: the eight `systemctl` reads above, copied
  **verbatim** from lines 438-444 and 521, plus `date -u` and an end marker.
  Nothing else. No `psql`, no `aws` inside the payload, no `pm2`, no `curl`,
  no file read, no redirection, no `mv`, no `rm`.
- **Interlock.** `RELOCATE-w6-v1.ps1`'s `Interlock`, lifted unchanged, minus
  the `$allowMove` branch — a wrapper with no rename has no authorized `mv`,
  so `$MV_OK` becomes the empty set and every `mv` refuses.
- **Verdicts.** `TimerQuiet` lifted unchanged, and — unlike today — a `Cond`
  over `PROBE-LISTED` as well (see §42.5).
- **Tests.** The interlock's existing negative controls, plus: every payload
  statement begins with a permitted read-only verb; the payload names no
  write verb in any of the twelve forbidden spellings; `TimerQuiet` returns
  `NOT CONFIRMED` for an unreadable value, `FAIL` for a pending
  `NextElapse`, `FAIL` for an active service, and `PASS` only for the
  measured quiet case — each as a control with a crafted transcript, so the
  verdict function is exercised rather than transcribed.
- **Restrictions.** Read-only; no arming constant needed because it cannot
  write, but the same dated guard is cheap and would be included; one
  execution per authorization; it would not be run this turn.

### §42.5 Priority 2: one real gap — a measurement that gates nothing

`PROBE-LISTED` (line 521) is **printed and never asserted.** No `Cond` reads
it; the twenty-odd conditions at lines 639-714 cover the gates, the baseline,
the artefacts, the sources, the destinations and both failsafe timers, but not
the probe timers.

So her fourth requirement — "no relevant probe timer pending" — is **measured
but not gated** by the existing script. A human reading the output would see
the number; nothing stops the run if it is non-zero.

I have **not** added the assertion. Her Priority 1 says to preserve the
existing verification behaviour, and adding a `Cond` changes it. It is one
line of the same shape as its neighbours, and it is hers to ask for:

```powershell
Cond 'no d5b-e1-probe timer is listed' (Yn (Measured $probeListed) ($probeListed -ceq '0')) "listed: $probeListed"
```

### §42.6 Priority 3: the ten-step sequence, recorded

Her sequence, each step tied to what measures it. This supersedes nothing in
§41; it orders it.

| # | Step | How it is satisfied |
|---|---|---|
| 1 | fresh ADMIN token immediately before the early precheck | the window's existing early credential precheck against `/admin/rate-limit-refusals` (`admin.js:53`, `requireAuth + authorize(['ADMIN'])`, synchronous, reads only in-memory refusals). **Minted at that moment**, not earlier: the sixth window died on 401 `AUTH_INVALID_TOKEN` with a well-formed Bearer |
| 2 | browser independently authenticated as ADMIN | §20: the SPA session is a separate credential from the API token, and `/episodes/:id/editor` bounces when signed out. Verified in the browser before the window opens |
| 3 | placement and its anchor confirmed | `GET …/edit`: one `dialogue_placement`, id `f56e0518-…`, `created_at 2026-12-08 23:06:53`, anchor `beat_start` beat 1 offset 0. **A different anchor stops the window** (§41.3): `mixPlan` trims to `[0, duration]`, so a later start would be cut off by a 3000 ms timeline |
| 4 | `edit_revision` read immediately before the POST | the same `GET …/edit`, in the same sitting. Not carried from any document |
| 5 | exactly one POST, existing angle, `duration_ms` 3000, revision in the **body** | §41.2. `base(req)` reads `req.body.edit_revision` (`episodeEditRoutes.js:95`); there is no `If-Match` header in this codebase |
| 6 | read back the clip and the placement | `GET …/edit`: one `sceneClips` entry at beat 1 position 0, `source_in_ms`/`source_out_ms` null, `duration_ms` 3000; the placement still the only one, id and `created_at` unchanged; `edit_revision` 2 |
| 7 | server mix includes the dialogue across 0–3000 ms | `GET …/mix`: `duration_ms` 3000, exactly one `mix.dialogue` event with `timeline_start_ms` 0 and `timeline_end_ms` 3000 |
| 8 | open the Editor, audibly test "Testing media delivery." | the browser. **The blank picture is expected** (§38.2) and is not an audio failure: `sceneSource` checks only that the still URL is non-null (`:714`), and the dialogue audio comes from a separate presigned path. If the voice URL has expired, the existing reload behaviour re-signs it (`onFailed: reloadAll`, `EpisodeEditor.jsx:268`; 15-minute lifetime, `rawClipMedia.js:73`) — **no new take, no source change** |
| 9 | restore both gates and verify environment, workers, restart accounting and timer clearance | the window's own restoration phase, unchanged (§41.8), plus the independent reads. **Restart accounting is readable**: see below |
| 10 | disarm the execution script in a separate tracked commit | the established pattern — `E1-window-v10.ps1`'s own header records exactly this for the sixth window |

**Restart accounting (step 9) is no longer a standing limitation.** The
relocation script's `$READ` payload already emits
`PM2INV|<name>|<status>|<restart_time>` (line 527) through the reviewed
whole-command allowlist `^pm2 jlist$` (line 198) — the exact form of the §25
baseline, `episode-api|online|39` and `episode-worker|online|1`, restart
counts included. The probe's interlock refuses `pm2` by name and stays
refusing it; a *different*, already-reviewed script reads it with a
read-only verb. Nothing was loosened to reach this.

Ambiguity and retry discipline for step 5 are unchanged from §41.5: one POST;
on a timeout or an ambiguous response read server state and do not retry; if
the clip already exists, do not insert another; preserve everything.

### §42.7 Blockers, revised

Resolved this turn:

1. ~~Timer-state verification needs a new general-purpose tool.~~ **Resolved
   by reuse.** The commands, the interlock and the verdict logic all exist,
   reviewed, in `RELOCATE-w6-v1.ps1` STEP 2, and gate the relocation itself.
2. ~~Restart counts are unreadable.~~ **Resolved by reuse** — `pm2 jlist`
   through that script's reviewed allowlist (§42.6).
3. ~~The relocation script has no arming constant.~~ **Closed** (§42.1).

Open:

1. **`PARSE: OK` is owed** for the edited `RELOCATE-w6-v1.ps1`. No PowerShell
   in this container; NOT VERIFIED here.
2. **`PROBE-LISTED` gates nothing** (§42.5). Her fourth requirement is
   measured but not asserted. One line, hers to authorize.
3. **The relocation has not run**, so the timer measurement has not been
   taken. It arrives with the relocation, which needs the guard armed for
   that date.
4. **No seventh window is authorized**, and objectives 3–8 of §41 are
   unreachable without one.
5. **A fresh ADMIN token at window time**, and **an ADMIN browser session**,
   are separate prerequisites and both are the operator's (§42.6, steps 1-2).
6. **The blank picture is expected** and must be pre-declared.
7. **`findings.ready` will be `false`** from `line_audio_unapproved` on the
   script's other lines — correct behaviour, not a playback blocker.
8. **Not measured, carried forward:** whether the audio decodes (a byte count
   is not a decode); whether the five still-bearing sets on show `9bd0655f`
   render; `ffprobe` on the box (PRE-1), which blocks the `angle_video` path
   and nothing here.

### §42.8 State at the close of §42

`AUTHORIZED_TO_RUN = $false`. `FIXTURE_AUTHORIZED` disarmed.
`RELOCATION_AUTHORIZED = $false` with no date and no note.
`PROBE-preflight-v6.ps1` retired. No scene-clip write, no relocation, no
seventh window, no gate enablement, no application-code change, no
deployment, no Save Draft, no E2, no AI or voice generation. No artefact
cleaned up or deleted — every `.w1`–`.w5` pair, both Stage A artefacts and
all three preserved failsafe files stay exactly as they are. The §28
placement untouched. Phase 1C remains NO-GO pending audible playback and safe
restoration.

---

## §43 — `PARSE: OK` measured; and a line of mine that was pasted at a prompt

### §43.1 The guarded relocation script parses under PowerShell 5.1

§42.7 blocker 1 is **closed by measurement**, on the laptop, 2026-12-09:

```
powershell -ExecutionPolicy Bypass -File scripts\d5b\ps-parse-check.ps1 -Path scripts\d5b\RELOCATE-w6-v1.ps1
PARSE: OK      scripts\d5b\RELOCATE-w6-v1.ps1

PARSE: OK (every file above parsed with zero errors)
```

Pinned to the exact file that parsed, at revision `935eb577d`:

| | |
|---|---|
| git blob | `757467713046ca03d84d351737ab34cc0b8fe917` |
| sha256, LF | `0C5B92FC236484A9F0FDE4D1F06345D70EF886E07E510478A4B578778E16BEB2` |
| sha256, CRLF | `10F0D68F92F7B72E27C78559D562C6CF3CE80A1C62EB42A8BF03F1E4C882A597` |
| lines | 903 |

So the three PS 5.1 constructs the guard introduced — `[datetime]::TryParseExact`
with a `[ref]`, the `-isnot [bool]` test, and an `if` subexpression inside an
interpolated string — all parse. **Any edit to this file retires that
evidence**, including the one-line change §42.5 proposes.

### §43.2 A line of mine was pasted at a prompt, and nothing happened

The `Cond` line in §42.5 was presented in a shell-style fence, which read as
something to run. It is not: it is **source to paste into the script**, where
`Cond`, `Yn`, `Measured` and `$probeListed` are all defined. Run at a
PowerShell prompt it resolves none of them:

```
Measured : The term 'Measured' is not recognized as the name of a cmdlet, function,
script file, or operable program.
```

That is a command-not-found at the prompt. No SSM call, no AWS call, no file
written, no server reach, nothing changed — the failure happened before any
argument was evaluated. My presentation was the defect; the record notes it
so the transcript is not later read as an attempted write.

Correctly placed, the proposed assertion would sit beside its neighbours at
lines 639-714, with `$probeListed` read where the other `Grab1` captures are,
as `Grab1 $r.Out 'PROBE-LISTED\|(\d+)'`. **It is still not authorized and not
applied**: §42.5 recorded that adding it changes the verification behaviour
Evoni asked to preserve, and applying it would also retire §43.1's parse
evidence.

### §43.3 State

Unchanged from §42.8. `RELOCATION_AUTHORIZED = $false`, no date, no note.
`AUTHORIZED_TO_RUN = $false`. `FIXTURE_AUTHORIZED` disarmed.
`PROBE-preflight-v6.ps1` retired. No relocation, no seventh window, no gate,
no scene-clip write, no deletion of any artefact. Phase 1C remains NO-GO
pending audible playback and safe restoration.

---

## §44 — `PROBE-LISTED` made an enforced precondition

Authorization: "Prime Studios — §43 Accepted, Final .w6 Safety Correction",
Evoni, 2026-12-09, accepting §43 at `d45366489`. One focused offline
correction. **No SSM execution, no relocation, no gate, no scene-clip POST,
no seventh window, no application-code change, no deployment.**

### §44.1 The correction: 18 lines, two of them load-bearing

§42.5 found the defect: the existing read-only timer response emits
`PROBE-LISTED` at the end of the STEP 2 payload, and **no condition read it**,
so a pending probe timer would not have stopped the rename. The measurement
was advisory.

Two additions, using the script's existing `Grab1`, `Measured`, `Yn` and
`Cond` helpers and the existing read-only response:

```powershell
$probeListed = Grab1 $r.Out 'PROBE-LISTED\|([^\r\n]*)'
```

```powershell
Cond 'no d5b-e1-probe timer is listed' `
       (Yn ((Measured $probeListed) -and (([string]$probeListed).Trim() -cmatch '^\d+$')) `
           (([string]$probeListed).Trim() -ceq '0')) `
       "listed: '$probeListed'"
```

**Why the capture takes the whole field.** The obvious spelling,
`PROBE-LISTED\|(\d+)`, would have matched the leading digit of `0junk` and
passed it as zero — a malformed value read as the safe one, which is the
failure direction that matters. Captured whole, a non-numeric value is
malformed, and malformed fails closed.

**Why validity is `Yn`'s first argument.** A missing or non-numeric value is
`NOT CONFIRMED`, not `FAIL`. The run stops either way — the existing gate
treats every verdict but `PASS` the same — but the verdict then says whether
the measurement was absent or whether a timer was genuinely listed. That
distinction is the one §39's C16 and §40's C17 were corrected for.

**Why this is enforcement and not advice.** The condition is registered
before the existing gate, which is unchanged:

```powershell
$bad = @($cond | Where-Object { $_.V -cne 'PASS' })
if ($bad.Count -gt 0) { ... exit 3 }
```

`exit 3` precedes the construction of the `$MOVE` payload, so neither artefact
can be renamed unless the probe-timer count was read and read as zero.

Nothing else changed: the `$READ` and `$MOVE` payloads are byte-identical
(hashes below), as are the four rename paths, the two retained Stage A paths,
`$MV_OK`, the recorded `dev.env` fingerprint and installed revision, the
metadata and hash checks, `TimerQuiet` and both its conditions, the sixteen
path assertions, STEP 4's independent confirmation and the recovery
behaviour.

### §44.2 Verification, her six items

**1. PowerShell 5.1 parsing — owed to the laptop.** No PowerShell in this
container. The command is handed over; the result is **NOT VERIFIED** until it
is pasted.

**2. The existing relocation offline checks, re-run:**

```
test-relocate-guard.py      CHECKS: 84   FAILURES: 0
test-probe-interlock.py     FAILURES: 0
test-fixture-guard.py       FAILURES: 0
test-playback-mutations.py  CAUGHT: 12   MISSED: 0   of 12
test-clear-payload.sh       passed 20, failed 0
```

**3. `PROBE-LISTED` = 0, nonzero, missing and malformed.** Eleven controls,
fed to the pattern read out of the script's own source, through a faithful
re-implementation of `Grab1` + `Yn`:

```
PASS           zero: no probe timer listed
FAIL           nonzero: one probe timer listed            (no rename)
FAIL           nonzero: two probe timers listed           (no rename)
NOT CONFIRMED  missing: the line is absent entirely       (no rename)
NOT CONFIRMED  missing: the field is empty                (no rename)
NOT CONFIRMED  missing: the field is whitespace           (no rename)
NOT CONFIRMED  malformed: a word                          (no rename)
NOT CONFIRMED  malformed: an error message                (no rename)
NOT CONFIRMED  malformed: a digit with trailing junk      (no rename)
NOT CONFIRMED  malformed: negative                        (no rename)
FAIL           malformed: a leading-zero count            (no rename)
ok    only the measured-zero case permits the rename
```

The last line is the assertion that matters: of eleven inputs, exactly one
permits the rename. Plus nine structure checks — the capture is whole-field
and not `(\d+)`, the payload still emits the value, the condition tests both
numeric and zero, validity is `Yn`'s first argument, the condition is
registered before the gate, and the gate still precedes `$MOVE`.

**4. The disarmed script cannot reach SSM.** The reachability and decision
families re-ran unchanged on the corrected file:

```
ok    $RELOCATION_AUTHORIZED is committed as $false
ok    AssertArmed is the FIRST statement of Ssm
ok    the guard runs before the interlock
ok    the guard runs before the temp-file write
ok    the guard runs before the first aws invocation
ok    every aws invocation is inside Ssm
ok    the file AS COMMITTED refuses
15 negative controls refused, 2 positive controls permitted
```

**5. The new file hash and revision:**

| | |
|---|---|
| git blob | `3f8faaa4cd505b614b605fd9440da2a1c888ecf3` |
| sha256, LF | `CDB77966253E566CECDC0C16C07B4CD077A456D250C6DC86775F704132FAB544` |
| sha256, CRLF | `7DA3BAE83CEBBF3B5CBB3B630448C53BCCE9E036E3B387DBB3C12FBE46C702E2` |
| lines | 921 (was 903) |
| `$READ` payload | `90854ce4f2e6e1edcacace84490be59168efb6f3e9eb5379b055f23426651a02` — unchanged |
| `$MOVE` payload | `34d137a59ec6d4d70144a1e8af675fa374db920ff1bf3a9bf0ad1694230eedff` — unchanged |

**6. The earlier evidence is retired.** §43.1's `PARSE: OK` and its hashes
(blob `757467713046…`, LF `0C5B92FC…BEB2`, CRLF `10F0D68F…A597`, 903 lines)
describe a file that no longer exists in the tree. **They are retired and must
not be cited for the current file.** §43.1 predicted exactly this; the parse
must be measured again against blob `3f8faaa4cd50…`.

### §44.3 Her presentation instruction, recorded

"Do not put script-internal PowerShell expressions into user-facing shell
command blocks." Noted and in force. §42.5 presented a `Cond` line in a
shell-style fence; it was pasted at a prompt and failed with
command-not-found (§43.2). From here, script-internal expressions appear only
as `powershell`-labelled source, never as a command to run, and only real
commands go in a runnable block.

### §44.4 State

`RELOCATION_AUTHORIZED = $false`, no date, no note.
`AUTHORIZED_TO_RUN = $false`. `FIXTURE_AUTHORIZED` disarmed.
`PROBE-preflight-v6.ps1` retired. No relocation executed, no seventh window,
no gate enablement, no scene-clip write, no Save Draft, no E2, no voice or AI
generation, no deployment, no artefact deleted. The §28 placement untouched.
Phase 1C remains NO-GO.

**One open item from this turn:** the parse check on the corrected file.

---

## §45 — The corrected relocation script verified on the laptop

The one item §44.4 left open is closed by measurement, 2026-12-09, against
revision `d9a09b3a2`.

```
git pull --ff-only
Updating 059eefb6d..d9a09b3a2
Fast-forward

Get-FileHash -Path scripts\d5b\RELOCATE-w6-v1.ps1 -Algorithm SHA256
SHA256   7DA3BAE83CEBBF3B5CBB3B630448C53BCCE9E036E3B387DBB3C12FBE46C702E2

powershell -ExecutionPolicy Bypass -File scripts\d5b\ps-parse-check.ps1 -Path scripts\d5b\RELOCATE-w6-v1.ps1
PARSE: OK      scripts\d5b\RELOCATE-w6-v1.ps1
PARSE: OK (every file above parsed with zero errors)

python -I scripts\d5b\test-relocate-guard.py
CHECKS: 84
FAILURES: 0
```

The hash is the predicted CRLF value, so the parse is tied to the exact file
in the tree: blob `3f8faaa4cd505b614b605fd9440da2a1c888ecf3`, LF sha256
`CDB77966…B544`, 921 lines. §43.1's evidence stays retired.

The harness ran on her PowerShell 5.1 working tree, where the file is CRLF,
and returned the same 84 checks and 0 failures as on the LF tree — which is
the point of the normalisation at the top of both the harness and the
script's own interlock, after a CRLF-versus-LF anchoring defect once cost a
run of this script (recorded in `Interlock`'s own comment).

All eleven `PROBE-LISTED` controls behaved as designed on her machine, with
exactly one permitting the rename. The guard remains disarmed and the file as
committed refuses.

**Verified, and bounded honestly:** the script parses, its offline checks
pass, and it cannot reach SSM while disarmed. That is not evidence about the
box. No probe timer has been measured on the server — the relocation has not
run, so `PROBE-LISTED` has no real value yet. The condition is now one that
*can* fail; whether it passes is for the run.

### §45.1 State

`RELOCATION_AUTHORIZED = $false`, no date, no note.
`AUTHORIZED_TO_RUN = $false`. `FIXTURE_AUTHORIZED` disarmed.
`PROBE-preflight-v6.ps1` retired. Nothing run on the server this turn or the
last: no SSM call, no relocation, no gate, no scene-clip POST, no seventh
window, no deployment, no application-code change, no artefact deleted. The
§28 placement untouched. Phase 1C remains NO-GO pending audible playback and
safe restoration.

Next, in order, each needing its own authorization: arm and run the `.w6`
relocation (which also takes the timer measurement and the PM2 restart
accounting); then the seventh window to §41's and §42.6's sequence.

---

## §46 — `.w6` relocation: armed, and verified armed

Authorization: "Prime Studios — .w6 Relocation Execution Authorization",
Evoni, 2026-12-09, accepting §45 at `066c933a3`. ONE execution of the existing
`RELOCATE-w6-v1.ps1`, subject to STEP 2's preconditions. **Nothing has been
executed at the time of writing**: the script is armed in the tree and the run
is hers to make. This section records the arming and the offline verification;
its successor records the run.

### §46.1 Step 1: the arming, as two commits

**`c802cb042`, the harness.** Her step 1 requires the verification repeated
"against the exact armed file", so the harness had to be runnable against an
armed file rather than only against the disarmed default. The committed-state
family is now two-state — four checks either way, each labelled with the state
it belongs to, so the difference appears in the output instead of hiding
behind an unchanged total:

| State | The four checks |
|---|---|
| DISARMED | flag is `$false`; date empty; note empty; the file as committed **refuses** |
| ARMED | flag is exactly `$true`; date is a real `YYYY-MM-DD`, today or yesterday; note names a dated authorization; the file as committed **permits** |

The fourth armed check is **deliberately inverted and says so** — the point of
arming is that the guard permits. Both armed date checks use the **real current
date**, not the frozen date the decision controls use, so an arming that has
gone stale fails in the harness before anyone runs the script. That is what
the expiry in the guard is for.

**The total is 84 in both states.** Her instruction was to explain and verify a
change in the count rather than assume the earlier one applies: the count did
not change, and the four checks that differ are named above and labelled
`ARMED:` in the output. Nothing was removed to keep the number the same.

**`735d61c20`, the arming — authorization changes only, three lines:**

```powershell
$RELOCATION_AUTHORIZED = $true
$RELOCATION_AUTH_DATE  = '2026-12-09'
$RELOCATION_AUTH_NOTE  = 'Evoni, .w6 Relocation Execution Authorization, 2026-12-09: ONE execution of the reviewed w6 relocation'
```

The whole diff of that commit is those three lines. The relocation payloads,
target paths, hashes, preconditions and recovery behaviour are untouched.

**The arming expires on its own.** Valid for execution on **2026-12-09 or
2026-12-10**; from 2026-12-11 the guard refuses with "the authorization dated
'2026-12-09' is N days old and has expired", and a re-arm for the day of
execution is required. The harness reports it too.

### §46.2 Step 1: verification against the exact armed file

Offline, in the cloud container, at `735d61c20`:

```
test-relocate-guard.py      CHECKS: 84   FAILURES: 0
test-probe-interlock.py     FAILURES: 0
test-fixture-guard.py       FAILURES: 0
test-clear-payload.sh       passed 20, failed 0
```

with the committed-state family reading:

```
  -- the committed state is ARMED
     ok    the guard constant exists at all
     ok    ARMED: $RELOCATION_AUTHORIZED is exactly $true
     ok    ARMED: $RELOCATION_AUTH_DATE is a real date, today or yesterday
     ok    ARMED: $RELOCATION_AUTH_NOTE names a dated authorization
     ok    nothing else in the file assigns the three constants
     ...
     ok    ARMED: the file AS COMMITTED permits, today
```

All eleven `PROBE-LISTED` controls passed unchanged — zero `PASS`, one and two
`FAIL`, absent / empty / whitespace / a word / an error message / trailing
junk / negative all `NOT CONFIRMED`, a leading-zero count `FAIL` — with
exactly one of eleven permitting the rename. The reachability family passed
unchanged: `AssertArmed` is still the first statement of `Ssm`, still ahead of
the interlock, the temp-file write and every `aws` invocation, and every `aws`
invocation is still inside `Ssm`.

The armed file, for the record:

| | |
|---|---|
| git blob | `4afcb12bbf68f8eb5ff8632a3015389fe23312e3` |
| sha256, LF | `36C5B803E6EE9D0A4D49ED54508A33BE444816A3013AE22E37297D008DEFF855` |
| sha256, CRLF | `1F992E7BA12E651CE9C0B880EA8E0DF9E0C899AB14DFE641CA961C2798F5A645` |
| lines | 921 |
| `$READ` payload | `90854ce4…51a02` — unchanged since §42 |
| `$MOVE` payload | `34d137a5…eedff` — unchanged since §42 |

**§45's and §44.2's hash evidence is retired** for this file: blob
`3f8faaa4cd50…` / CRLF `7DA3BAE8…702E2` describe the disarmed file and must
not be cited for the armed one. `PARSE: OK` must be measured again against
blob `4afcb12bbf68…`; there is no PowerShell in this container, so it is
**NOT VERIFIED** here.

### §46.3 What STEP 2 will assert before either rename

Her step 2 list, mapped to the conditions already in the script. Any verdict
but `PASS` prints the failing conditions and exits 3 **before** the `$MOVE`
payload is built, so a miss cannot reach a rename.

| Her precondition | The condition |
|---|---|
| both gates disabled | `both feature gates disabled` (each asked separately, unauthenticated) |
| `dev.env` matches the baseline | `dev.env at the established baseline` (fingerprint `f4840e3b…`, 19 lines, `ubuntu:ubuntu\|600`) |
| `app.env` unchanged | `app.env unchanged` (sha `8083256607…`) |
| both sources present | `both rename sources exist` |
| both `.w6` destinations absent | `both .w6 destinations do NOT exist` |
| `.w1`–`.w5` and Stage A preserved | five `both .wN artefacts … present and readable` conditions, plus `both retained Stage A artefacts preserved`, plus the sixteen-path distinctness assertion |
| worker inventory and restart count measured | `PM2INV\|<name>\|<status>\|<restart_time>` through the reviewed `^pm2 jlist$` allowlist, with `VOICEWORKER-ONLINE` and `WORKER-SAYS-DISABLED` |
| both failsafe timers inactive, nothing pending | `two-gate timer inactive, nothing pending` and `retained one-gate timer inactive, nothing pending`, via `TimerQuiet` over `LoadState`, both `is-active`, both `NextElapse` and `list-timers` |
| **no probe timer pending** | `no d5b-e1-probe timer is listed` — **new in §44**, numeric and zero, missing or malformed failing closed |
| source hashes, metadata, wrapper pin | `both sources: hash, owner and permissions read`, `the live backup IS the restored dev.env baseline, byte for byte`, `the failsafe source is the fifth window wrapper, byte for byte`, `installed revision unchanged` |

**This is the first run in which the probe-timer condition can stop
anything.** Its value on the box has never been measured against a gate; §42.5
found it printed and ungated, and §44 made it a precondition. If it is
non-zero, missing or malformed, the run stops with no rename — and that is the
correct outcome, not a defect in the script.

### §46.4 State

`RELOCATION_AUTHORIZED = $true`, dated 2026-12-09, note set — **armed, not
run.** `AUTHORIZED_TO_RUN = $false`. `FIXTURE_AUTHORIZED` disarmed.
`PROBE-preflight-v6.ps1` retired. No SSM call made, no rename, no gate
enablement, no scene-clip write, no change to the §28 placement, no Save
Draft, no E2, no voice or AI generation, no deployment, no application-code
change, no S3 policy change, no artefact deleted. Phase 1C remains NO-GO.

Owed before execution: `PARSE: OK` and the SHA-256 against blob
`4afcb12bbf68…` on the laptop. Owed immediately after closure: the disarming
commit.

---

## §47 — The `.w6` relocation ran, and closed clean

Authorization: "Prime Studios — .w6 Relocation Execution Authorization",
Evoni, 2026-12-09. Executed once on the laptop, 2026-12-09, box time
**14:01:08 → 14:01:29 UTC**, against the armed revision `735d61c20`
(blob `4afcb12bbf68…`, CRLF `1F992E7B…A645`, `PARSE: OK`, harness 84/0 ARMED).

The guard announced itself before each of the three calls:

```
armed: Evoni, .w6 Relocation Execution Authorization, 2026-12-09: ONE execution
of the reviewed w6 relocation (dated 2026-12-09, today)
```

### §47.1 The three SSM command ids, preserved

| Step | Command id | Status |
|---|---|---|
| STEP 2, read only | `386feb0a-ab6e-4970-a9bd-61737ca4a60a` | Success |
| STEP 3, the two renames | `1bea50e0-1d11-4441-b62f-8cb20ec625d9` | Success |
| STEP 4, read only | `502cd095-0674-46f7-badb-7a1f8c038e3a` | Success |

### §47.2 STEP 2: twenty conditions, all PASS

Her step 2 list, each against its measurement. Nothing was `NOT CONFIRMED`.

| Precondition | Measured |
|---|---|
| both gates disabled | `GATE-VS\|404\|VOICE_STUDIO_OFF`, `GATE-EE\|404\|EPISODE_EDIT_OFF`, `/health` 200, `AUTH-GUARD\|401`; `FLAG-VS\|0` `FLAG-EE\|0` in `dev.env` and `FLAG-VS-APP\|0` `FLAG-EE-APP\|0` in `app.env` |
| `dev.env` at the baseline | `DEVENV-FP\|f4840e3b…b58612`, `DEVENV-LINES\|19`, `DEVENV-STAT\|ubuntu:ubuntu\|600` |
| `app.env` unchanged | `APPENV-SHA\|8083256607…2dd33` |
| both sources present | `SRC-B-EXISTS\|yes` `ubuntu:ubuntu\|600\|643`, `SRC-F2-EXISTS\|yes` `root:root\|700\|3984` |
| both `.w6` destinations absent | `DST-BW-EXISTS\|no`, `DST-F2W-EXISTS\|no` |
| `.w1`–`.w5` and Stage A preserved | five pairs present and readable; Stage A backup `643` and failsafe `2428` |
| worker inventory and restart count | `PM2INV\|episode-api\|online\|41`, `PM2INV\|episode-worker\|online\|1`, `VOICEWORKER-ONLINE\|0`, `WORKER-SAYS-DISABLED\|1` |
| both failsafe timers inactive, nothing pending | both units `LoadState not-found`, `is-active inactive`, service `inactive`, `NextElapseUSecMonotonic infinity`, `listed 0` |
| **no probe timer pending** | `PROBE-LISTED\|0` — `PASS no d5b-e1-probe timer is listed, listed: '0'` |
| source hashes, metadata, wrapper pin | backup `f4840e3b…b58612`; failsafe `05d4dc1d…2561c` size 3984, matching the fifth-window wrapper pin exactly; `REVISION\|5cb756789dad…bd0b2` unchanged |

**The new condition did its job on its first outing.** §42.5 found
`PROBE-LISTED` printed and ungated; §44 made it a precondition; this run is
the first in which it could have stopped anything. It measured `0` and passed.
Had it been non-zero, missing or malformed the run would have exited 3 with no
rename.

**The timer evidence is stronger than "inactive".** Both units report
`LoadState not-found` — they **do not exist on the box**, which is a different
and stronger fact than a loaded unit sitting idle. `NextElapseUSecRealtime`
and `LastTriggerUSec` came back empty, which is what a non-existent unit
reports; `TimerQuiet` does not read an empty value as quiet, and the `PASS`
rests on `not-found` plus `inactive` plus monotonic `infinity` plus `listed 0`.

**This satisfies the requirement Evoni set in §41's Priority 3** — "independent
verification of inactive failsafe timers before any subsequent E1 window" —
and it satisfies it the way §42.3 predicted: by reusing already-reviewed
read-only commands, on a separate read-only call, with the verdicts asserted
as preconditions. §40's `UNIT-STATE|NOT-READ` is superseded by measurement.

### §47.3 STEP 3: exactly two renames, nothing else

```
PRE-B|f4840e3b…b58612|ubuntu:ubuntu|600|643
PRE-F|05d4dc1d…2561c|root:root|700|3984
MOVE-RC|0|0
POST-B-EXISTS|yes       POST-F-EXISTS|yes
OLD-B-FREE|yes          OLD-F-FREE|yes
POST-B|f4840e3b…b58612|ubuntu:ubuntu|600|643
POST-F|05d4dc1d…2561c|root:root|700|3984
MTIME-B|2026-12-08 21:24:54.975646448 +0000
MTIME-F|2026-12-08 22:39:01.891780316 +0000
MOVE-RESULT=RELOCATED-CONFIRMED
```

Two `mv`, both rc 0. Her step 3 list, item by item:

| Required | Measured |
|---|---|
| exactly two successful renames | `MOVE-RC\|0\|0`, `MOVE-RESULT=RELOCATED-CONFIRMED` |
| original filenames free | `OLD-B-FREE\|yes`, `OLD-F-FREE\|yes`, and independently in STEP 4: `SRC-B-EXISTS\|no`, `SRC-F2-EXISTS\|no`, `SRC-B-SHA\|absent` |
| both `.w6` destinations present | `POST-*-EXISTS\|yes`, and independently `DST-BW-EXISTS\|yes`, `DST-F2W-EXISTS\|yes` |
| sha256 preserved | backup `f4840e3b…b58612` → identical; failsafe `05d4dc1d…2561c` → identical |
| owner, permissions, size preserved | `ubuntu:ubuntu\|600\|643` → identical; `root:root\|700\|3984` → identical |
| **mtime preserved** | `2026-12-08 21:24:54.975646448 +0000` and `2026-12-08 22:39:01.891780316 +0000`, identical to `SRC-B-MTIME` and `SRC-F2-MTIME` **to the nanosecond** — a same-filesystem rename, not a copy |
| historical artefacts unchanged | all five `.wN` pairs `preserved unchanged : True`, before and after sha identical; both Stage A artefacts present with unchanged owner, mode and size |
| `dev.env` and `app.env` unchanged | `f4840e3b…b58612` / 19 / `ubuntu:ubuntu\|600` and `8083256607…2dd33`, identical in STEP 2 and STEP 4 |
| both gates still disabled | `404\|VOICE_STUDIO_OFF`, `404\|EPISODE_EDIT_OFF`, all four flag lines `0`, after as before |
| timers still inactive, nothing pending | both units `not-found` / `inactive` / `infinity` / `listed 0`, and `PROBE-LISTED\|0`, after as before |
| worker inventory preserved | `episode-api online`, `episode-worker online 1`, `VOICEWORKER-ONLINE 0`, `WORKER-SAYS-DISABLED 1`, after as before |
| no unexplained API restarts | `41` in STEP 2 and `41` in STEP 4, 21 seconds apart — **no restart during this run** — and 41 is the accounted figure: see §47.4 |

Nothing was deleted. No `rm` of any artefact; the relocation is renames only,
and the interlock permits exactly the two authorized `mv` pairs.

### §47.4 A correction to my own citations: the restart baseline is 41, not 39

I have repeatedly called `PM2INV|episode-api|online|39` "the recorded
baseline" — in §40.3, §42.6 and §41's limitation notes. **That figure was
already superseded in this register.** §25 measured 39; the sixth window then
restarted `episode-api` twice, once to enable and once to restore, and this
draft recorded the result at the time: *"API restarts | 39 → 41, `+2`,
accounted: enable 1, restore 1"*, with the note that a third restart would
have read 42 and it read 41.

So the standing accounted figure was **41**, and today's reading is 41.
There is no unexplained restart, and there never was a discrepancy — I was
quoting a stale number. It changed no decision, because restart counts were
`NOT VERIFIED` in every probe and nothing was concluded from them; but the
number I quoted was wrong and the register already held the right one.

**Restart counts are now VERIFIED by measurement:** `episode-api online 41`,
`episode-worker online 1`, read twice through the reviewed `^pm2 jlist$`
allowlist. The probe's SQL/S3 interlock still refuses `pm2` and was not
loosened; a different, already-reviewed script read it.

### §47.5 One cosmetic defect in the closure banner

The success banner prints:

> the .w1 to .w4 pairs and both Stage A artefacts untouched

It should read `.w1 to .w5`. The script **checks** all five pairs — the
condition is named `both .w5 artefacts from the fifth window are present and
readable` and it passed, and the closure block printed `.w5 pair preserved
unchanged : True`. Only the summary sentence undercounts. Text only, no effect
on any assertion; **not corrected**, because this authorization covers the
relocation and its closure, and the file is now disarmed and byte-identical to
the revision that carries `PARSE: OK`.

### §47.6 Closure: disarmed, and back to the parsed bytes

`a11a320db` returns the three constants to their default — authorization
changes only. The harness returns to its DISARMED family at 84 checks, 0
failures.

The disarmed file is **byte-identical to the file §45 verified**:

| | |
|---|---|
| git blob | `3f8faaa4cd505b614b605fd9440da2a1c888ecf3` |
| sha256, LF | `CDB77966253E566CECDC0C16C07B4CD077A456D250C6DC86775F704132FAB544` |
| sha256, CRLF | `7DA3BAE83CEBBF3B5CBB3B630448C53BCCE9E036E3B387DBB3C12FBE46C702E2` |

So the arm-and-disarm round trip returned the script exactly to its reviewed
bytes, and §45's `PARSE: OK` applies to the current file again. **No new parse
check is owed.** §46's armed-file evidence (blob `4afcb12bbf68…`, CRLF
`1F992E7B…A645`) is retired with the spent authorization.

### §47.7 What this closes, and what it does not

Closed:

- **§41.11 blocker 3** — both colliding artefact names are free. A seventh
  window's preflight will no longer refuse on the collision.
- **§41.11 blocker 1 / §42.7 open item 3** — the failsafe timers' unit state
  is independently measured: both units `not-found`, nothing pending.
- **§42.7 open item 2** — `PROBE-LISTED` now gates, and gated.
- **The restart-count limitation**, carried since §25 — measured, 41.

Not closed, and not touched:

- **No seventh window is authorized.** `AUTHORIZED_TO_RUN = $false`, and this
  script does not re-arm it; the banner says so.
- A fresh ADMIN token at window time, and a separate ADMIN browser session.
- The blank picture (§38.2) must be pre-declared.
- `findings.ready` will be `false` from `line_audio_unapproved` — correct
  behaviour, not a playback blocker.
- Unmeasured: whether the audio decodes; the five still-bearing sets on show
  `9bd0655f`; `ffprobe` on the box (PRE-1, `angle_video` only).

**The timer measurement has a shelf life.** It says both units did not exist
at 14:01:29 UTC on 2026-12-09. A seventh window arms a failsafe of its own, so
this reading is evidence about the box **before** that window, which is exactly
what her precondition asked for — but it is not a standing fact, and a later
window needs its own reading rather than a citation of this one.

### §47.8 State

`RELOCATION_AUTHORIZED = $false`, no date, no note — spent and disarmed.
`AUTHORIZED_TO_RUN = $false`. `FIXTURE_AUTHORIZED` disarmed.
`PROBE-preflight-v6.ps1` retired. Both gates disabled, `dev.env` and
`app.env` at their baselines, no timer live or pending, the installed revision
still `5cb756789dad…bd0b2`. No gate enabled, no scene clip, no change to the
§28 placement, no Save Draft, no E2, no voice or AI generation, no deployment,
no application-code change, no S3 policy change, **no artefact deleted** —
every `.w1`–`.w6` pair and both Stage A artefacts are on the box.
Phase 1C remains NO-GO pending audible playback and safe restoration.

---

## 48. The seventh E1 window: prepared and armed, offline (2026-12-09)

Authorization: Evoni, **"Seventh E1 Playback Window Authorization"**,
2026-12-09, accepting §47 at `20f40a9e8` and its disarm at `a11a320db`. ONE
attended, development-only window: preserve the approved dialogue placement,
insert exactly one 3000 ms scene clip, verify the mix, hear *"Testing media
delivery."* in the Episode Editor, restore both gates and verify the
environment.

### 48.1 Why one scene clip is the whole fix

The placement has existed since `2026-12-08 23:06:53` (§28) and is still
silent. The reason is measured, not inferred, and it is one line of the
deployed code:

| where | what it does |
|---|---|
| `src/utils/editTimeline.js:351-363` | `mixPlan` trims **every** event to `[0, timeline.duration]` |
| `src/utils/editTimeline.js:87-108` | `beatTimeline` takes a beat's length from the **sum of its clips' durations** |
| `src/utils/editTimeline.js:550-551` | `dialogue_beyond_edit`, blocking, when `d.end > timeline.duration` |
| `frontend/src/hooks/usePreviewPlayback.js:150` | `if (!(latest.current.duration > 0)) return;` — the play control is a no-op |

The edit has no scene clip, so `timeline.duration` is **0**, so the dialogue
event (0–3000 ms) is trimmed to nothing and `mix.dialogue` comes back
**empty**. One 3000 ms clip on beat 1 gives beat 1 the span `[0, 3000)` and
the edit a duration of 3000, and the event survives the trim exactly: `d.end
3000 > 3000` is false. `dialogue_outside_beat` does not fire either, because
the beat ends at 3000 too.

All four files verified byte-identical to the deployed pin
`5cb756789dad23383dd8001dc4ec8132340bd0b2` at the time of writing
(`git diff --quiet 5cb7567… -- <file>`).

### 48.2 The before/after pair this window turns on

| finding | severity | before the write | after the write |
|---|---|---|---|
| `dialogue_beyond_edit` (ref = the placement, `edit_ms` 0) | blocking | **present** (A3 asserts it) | **gone** (A5 asserts it) |
| `scene_missing` beat 1 | blocking | **present** (A3) | **gone** (A5) |
| `scene_missing` beats 2–14 | blocking | 13 of them | 13 of them, expected, **not asserted on** |
| `dialogue_outside_beat` | warning | n/a (the beat has no span) | 0 expected, recorded either way |
| `scene_source_missing` | blocking | absent | **must stay absent** (A5) |

A3 additionally refuses to proceed if the dialogue runs **past** 3000 ms
(`to_ms -gt $CLIP_MS`), because then the finding would survive the write and
A5 would stop the window *after* it. §38.2's recorded value is `to_ms` 3000,
so the measurement is made where stopping is free.

### 48.3 `E1-window-v11.ps1` — a surgical patch of the reviewed v10

v11 is `E1-window-v10.ps1` copied and patched, so the whole reviewed E1 safety
framework comes through unchanged. **Proved, not asserted:** three of the four
SSM payloads are byte-identical to v10 (sha256 compared in the suite), the
three two-gate payload hashes are the same literals, and the entire
restoration `finally` block is byte-identical apart from its own summary hunk
— the suite strips the same anchored hunk from both files and compares the
remainder, so it holds neither text and any other drift shows up.

| step | v10 | v11 |
|---|---|---|
| arming | `$AUTHORIZED_TO_RUN` alone | **dated guard**: flag exactly `$true`, `$AUTH_DATE` a real `YYYY-MM-DD` that is today or yesterday, `$AUTH_NOTE` non-empty. One `$script:ArmingFault` feeds the single existing stop condition |
| S4 (SQL) | asserted **0** dialogue placements | asserted **exactly 1**, that it is `f56e0518…`, anchor `beat_start\|1\|0`, and **0** live scene clips on the episode and on beat 1 |
| A2 (`/edit`) | asserted 0 placements | asserts the placement's id, approval, association, line, `anchor_kind`, `anchor_beat`, `offset_ms`, and 0 live scene clips |
| A3 (findings) | expected `dialogue_unplaced` | expects `dialogue_beyond_edit` + `scene_missing` beat 1; **refuses** `dialogue_unplaced` |
| the one write | an operator click in the Editor | **A4**, the script's own single POST |
| A6 | one placement, revision +1 | the clip read back field by field, **plus** the placement re-asserted against the same literals A2 used, plus `SceneClipVerdict` |
| A5 | `dialogue_unplaced` cleared | both blocking findings cleared, no `scene_source_missing` |
| — | — | **A8, new**: `GET /edit/mix` → `duration_ms` 3000 and exactly one dialogue event `0`→`3000` |
| operator | place the line, then listen | **listen only**, transport question asked first |
| summary | printed a dialogue soft-delete route | **no deletion route at all**, for either artefact |

### 48.4 The write, and why it cannot happen twice

```
POST /api/v1/episodes/addd05f8-0b80-43a9-a242-d6bcd9522154/edit/scene-clips
{ "beat_number": 1, "source_kind": "angle_still",
  "source_id": "5c4a661f-5aea-4c72-8c7a-0d0c5f21cb0d",
  "duration_ms": 3000, "edit_revision": "<read immediately before>" }
```

`source_in_ms` / `source_out_ms` are **absent**: `sceneRange` refuses either
for an `angle_still` with 400 `BAD_RANGE` (`episodeEditService.js:733-735`).
`duration_ms` is **explicit** because `source_duration_ms` is null, so
`int(body.duration_ms ?? undefined)` is the only length the row can get
(`:756-757`). `position` is omitted, so it becomes
`COALESCE(max(position)+1, 0)` = **0** (`:762-765`). `edit_revision` is in the
**JSON body** — `base(req)` reads `req.body.edit_revision`
(`episodeEditRoutes.js:95`), `revisionOf` accepts a decimal string
(`episodeEditService.js:183-188`). **There is no `If-Match` header anywhere in
this codebase**; the §34.5 table at draft line 4117 is superseded, and v11
carries no such header (checked in the suite over the code with its own
commentary stripped).

`WriteCheck` runs before the request is built and before it is sent, and it
**spends the one-shot budget itself, as its last act**. So an ambiguous answer
— no HTTP status, or a 5xx — has already spent it: a second call dies instead
of writing. On a non-2xx answer the script reads `GET /edit` and records
whether the clip landed; it never retries. A recovered 4xx with a code is
treated as a definite refusal, because every failure path in `placeSceneClip`
is inside the transaction.

### 48.5 Offline verification, in this container

```
python -I scripts/d5b/test-sceneclip-window.py   CHECKS: 191  FAILURES: 0
python -I scripts/d5b/test-relocate-guard.py     CHECKS:  84  FAILURES: 0
python -I scripts/d5b/test-probe-interlock.py    FAILURES: 0
python -I scripts/d5b/test-fixture-guard.py      FAILURES: 0
python -I scripts/d5b/test-playback-mutations.py CAUGHT: 12  MISSED: 0  of 12
node scripts/validate-routes.js                  exit 0
bash scripts/lint-silent-catches.sh              exit 0  (no new silent handlers)
node scripts/check-root-junk.js                  exit 0
bash scripts/audit-cost-exposure.sh              exit 0
```

`test-sceneclip-window.py` is new. Three families: **reachability**, checked
structurally over the real source (all three `Invoke-RestMethod` sites
accounted for and inside `Api`/`TryApi`/`ApiPostOnce`; `OnlyGet` first in
both GET helpers; `WriteCheck` before the request hashtable *and* before the
send; one call site; no `DELETE`/`PATCH`/`PUT`, no `/versions`, no
`edit/dialogue`, no upload, no generation path); **decisions**, re-implemented
in Python from the literals parsed out of the PowerShell and exercised over
truth tables that include the failing cases (15 arming cases, 12 verdict
cases, 8 A3 cases, 6 A5 cases, 10 A8 cases); **preservation**, the byte
comparisons against v10 described in §48.3.

The arming family runs **four checks either way** and prints which state it
found, so the total is 191 armed and 191 disarmed. A change in the count
would be a defect to explain, not a number to accept.

### 48.6 What is NOT verified here, and is owed from the laptop

**PowerShell 5.1 `PARSE: OK` and the executable SHA-256.** This container has
no PowerShell; an attempt to download one was refused by the session's own
guard, and PowerShell 7 would not be authoritative for 5.1 in any case. The
new PowerShell was instead reviewed for 5.1 parse hazards by hand, and the
three nested-double-quote interpolations it originally contained were
rewritten as plain statements rather than relied on. v11 adds **no**
`$(if …)` subexpression of its own; the two in the file are v10's, already
proven to parse.

A parse error is fail-closed: PowerShell parses the whole file before
executing any of it, so an armed script that does not parse runs nothing.

### 48.7 Commits and hashes

| | |
|---|---|
| prepared, disarmed | `050729b4e` |
| **armed** | `a70ce2a66` |
| git blob (armed) | `a04207060ce98776a51aed77d50defd6816d1670` |
| sha256, **LF** (as committed) | `2215815B5CBCBC3580027FEFAFEB67E3400EA4BCBEBE90E72C3C85283B119AA0` |
| sha256, **CRLF** (as checked out on Windows) | `147FAC63ED0DABF35D42F86E53F24EF20E4813B5B9EFAE59BF5E2DAAD23AFCF8` |
| lines | 3155 |
| `$AUTH_DATE` | `2026-12-09` — **this arming expires after 2026-12-10** |

`.gitattributes` carries `* text=auto`, so `Get-FileHash` on the laptop will
report the **CRLF** value. Both are recorded, as §46 recorded both for
`RELOCATE-w6-v1.ps1`.

### 48.8 State at the time of writing

No gate enabled. No scene clip. The §28 placement untouched. No Save Draft, no
E2, no voice or AI generation, no deployment, no application-code change, no
S3 policy change, nothing deleted. Both `.w6`-freed artefact names
(`dev.env.pre-d5b-twogate`, `/root/d5b-e1-twogate-failsafe.sh`) are free as of
§47. Phase 1C remains **NO-GO** pending audible playback and safe restoration.

### 48.9 The four pre-execution gates, measured on the laptop (2026-12-09)

Her "Before execution" items 3 and 4. Raw output, not a summary of it.

**Gate 1, the armed file is in the tree.** `git pull` to `4d007ab8e`, then a
second `git pull` **aborted** on `scripts/d5b/parse-check.ps1`: a checker of
the same name already existed in the working tree. `4d36adb90` therefore never
landed on the laptop, and the file was removed from the branch again at
`b0310890c`. Writing it was redundant — the operator's own checker is the tool
that produced `PARSE: OK` for `RELOCATE-w6-v1.ps1`, and it does more. Nothing
about `E1-window-v11.ps1` is affected: it is byte-identical to the armed
revision `a70ce2a66` at `4d36adb90` and at `b0310890c` (`git diff --quiet`).

**Gate 2, the exact executable SHA-256.**

```
147FAC63ED0DABF35D42F86E53F24EF20E4813B5B9EFAE59BF5E2DAAD23AFCF8
```

matching §48.7's recorded CRLF value exactly.

**Gate 3, PowerShell 5.1 parsing**, using the operator's own checker:

```
file   : C:\Users\12483\Projects\Episode-Canonical-Control-Record-1\scripts\d5b\E1-window-v11.ps1
sha256 : 147fac63ed0dabf35d42f86e53f24ef20e4813b5b9efae59bf5e2daad23afcf8
host   : PowerShell 5.1.26100.10248
tokens : 15917
errors : 0
PARSE: OK
PS7-ONLY SYNTAX: none found
PS6+ PARAM SCAN: done
```

The hash on the parse line is the armed file's, so the thing that parsed is
the thing that will run — the two measurements are not independent claims
about two possibly different files. `PS7-ONLY SYNTAX: none found` closes the
one hazard this container could not test for: the three nested
double-quote interpolations v11 originally carried were rewritten as plain
statements (§48.6), and v11 adds no `$(if …)` subexpression of its own.

**Gate 4, the offline suite against the armed file:**

```
  -- the committed state is ARMED
  PASS  ARMED: the flag is exactly $true
  PASS  ARMED: the date is a real YYYY-MM-DD, today or yesterday
  PASS  ARMED: the note names a dated authorization
  PASS  ARMED: the date in the note matches $AUTH_DATE
CHECKS: 191
FAILURES: 0
```

191 armed, 191 disarmed, as designed: the count did not change, so there is
nothing to explain. All three families passed in full, including the family 3
byte comparisons (`SSM payload 0 / 2 / 3 byte-identical to v10`, `the
restoration block is byte-identical to v10 apart from its summary hunk`) and
the 51 negative controls in family 2.

Her items 5, 6 and 7 are not separate commands: PHASE 1 of the run re-reads
both failsafe units, the probe timers, the worker inventory, the deployed
revision, `dev.env` and `app.env` and halts on any mismatch; the script
prompts for the fresh ADMIN token and the early precheck proves it before
anything is written; the browser sign-in is the operator's to confirm.

Nothing has been executed. No gate enabled, no scene clip, the §28 placement
untouched. Phase 1C remains **NO-GO**.

### 48.10 The seventh window, attempt 1: stopped at the credential precheck (2026-12-09)

The window ran and **stopped before anything was written**. The early ADMIN
credential precheck (added under "E1 Token Precheck and Artifact
Preservation", 2026-12-08, and the control the fourth window's sign-in failure
bought) refused the pasted token:

```
   GET /shows                      -> 401 AUTH_INVALID_TOKEN
       requireAuth ONLY: acceptance by the verifier, NOT ADMIN membership
   GET /admin/rate-limit-refusals -> 401 AUTH_INVALID_TOKEN
       requireAuth + authorize(['ADMIN']): the authorization decision
  CREDENTIAL PRECHECK REFUSED
```

**Both** probes returned `401 AUTH_INVALID_TOKEN`, which is the verifier
rejecting the token, not `authorize(['ADMIN'])` refusing it: a valid non-ADMIN
token gives 200 on `/shows` and 403 on `/admin/rate-limit-refusals`. So the
verdict is on the credential alone. Token length 1155, held in memory only,
never echoed, never logged, and gone when the process ended. The stop is
*before* the `try`/`finally`, so no restoration was owed and none ran.

**Not performed:** no wrapper file, no timer armed, no `dev.env` change, no
API restart, no gate opened, no scene clip, no change to the §28 placement.

#### What this attempt nevertheless measured

The whole read-only preflight ran first, and it is evidence:

| measurement | value |
|---|---|
| installed revision on the box | `5cb756789dad23383dd8001dc4ec8132340bd0b2` — the pin every §48 source citation was checked against |
| `episode-api` | `online`, restarts **41** — the §47 figure, unchanged; no unexplained restart |
| `episode-worker` | `online`, restarts 1; voice worker online 0, log says disabled |
| `dev.env` | 19 lines, `ubuntu:ubuntu|600`, fingerprint `f4840e3b…58612` — the baseline |
| `app.env` | both gate flags absent |
| both gates, before | `404 VOICE_STUDIO_OFF`, `404 EPISODE_EDIT_OFF`, 401 guard 401 |
| `.w6`-freed names | `BACKUP-NEW|no`, `FAILSAFE-NEW|no`; both retained artefacts present — her "before execution" item 4, confirmed on the box |
| three payload hashes | `093bbd27…5054`, `53e8760c…6ac4`, `7b0f5742…c0e17` all VERIFIED, all differing from the three originals |

**And v11's inverted preflight passed on its first outing**, which is the part
that had never been exercised against the real fixture:

```
S4 existing dialogue placements for beat 1 line 0: 1
S4 all live dialogue placements on this episode: 1
S4 the live placement id: f56e0518-9d86-40a1-8239-e3509dbe08fb
S4 the live placement anchor: beat_start|1|0
S4 live scene clips on this episode: 0
S4 live scene clips on beat 1: 0
S5 edit_revision: 1
```

One further measurement closes the one assumption §48.2 flagged. S3 reports
the source asset's duration:

```
S3 source asset:
   2f7450bb-b051-4fd0-95c8-c130b9facf15 72ec9529…ebf9 3000
```

**3000 ms exactly.** So the dialogue event ends at 3000 and the authorized
clip is 3000 long, and `dialogue_beyond_edit` clears on `d.end > duration`
being `3000 > 3000` = false. That had been taken from §38.2's recorded
`to_ms`; it is now measured from the asset row as well. A6's belt-and-braces
check (`to_ms -gt $CLIP_MS` stops the window *before* the write) therefore has
nothing to fire on, which is the outcome it was written for.

#### The remedy

A current ADMIN **access** token, minted immediately before the paste. The
browser keeps it in `localStorage.authToken` and renews it with
`POST /api/v1/auth/refresh` using `localStorage.refreshToken`
(`frontend/src/utils/authSession.js:36-65`, `src/routes/auth.js:202-226`; both
verified unchanged against the pin). The response contract is exactly
`{ accessToken, expiresIn, tokenType }` — never an id token, and the refresh
token does not rotate, so one refresh costs nothing.

Minting it in the signed-in dev tab's own console removes two failure classes
at once: it cannot be stale, and it cannot be a token from another origin or
another user pool, which would present as this same `AUTH_INVALID_TOKEN`.

The arming is still valid (`$AUTH_DATE` `2026-12-09`), the armed hash is
unchanged, and everything this attempt did was read-only, so the window is
simply re-run. Phase 1C remains **NO-GO**.

### 48.11 The seventh window: RAN AND PASSED. Audible playback confirmed (2026-12-09)

Attempt 2, after a fresh sign-in (§48.12). The window completed every step and
closed clean.

> **`"Testing media delivery."` was AUDIBLE in the Episode Editor, on the first
> play, with no reload.**

That is the objective Phase 1C has been NO-GO on since the fourth window.

#### The credential

Attempt 1's token and the re-minted one were both refused with
`401 AUTH_INVALID_TOKEN`, and the **browser itself** was refused the same way
on the same route — so this was never the paste, the console or the script.
The token was a well-formed RS256 **access** token, 1155 chars, untrimmed,
`kid` present. The cause was the refresh-token lineage: a token minted through
`POST /auth/refresh` from a `localStorage.refreshToken` of unknown vintage is
refused, while a token minted through a fresh `/login` is accepted. **Signing
out and signing in again fixed it**, and the precheck then confirmed ADMIN:

```
   GET /shows                      -> 200 (2xx)
   GET /admin/rate-limit-refusals -> 200 (2xx)
```

Why that pair is the right test: `/shows` is `requireAuth` ALONE, so a 200
proves only that the verifier accepted the token; `/admin/rate-limit-refusals`
is `requireAuth + authorize(['ADMIN'])`, so its 200 is the authorization
decision. Both 200 = accepted AND ADMIN, decided by the application's own
middleware, before anything was written.

#### The window

| step | measured |
|---|---|
| failsafe wrapper | `/root/d5b-e1-twogate-failsafe.sh`, `root:root 700`, parses, sha256 `05d4dc1d…561c` |
| timer probe | fired at `15:10:31 UTC` **with no client attached**, ran as `root`, and the timer *itself* printed the wrapper's sha256 — the mechanism proved, not assumed |
| failsafe armed | `15:11:18 UTC`, expiring `16:11:18 UTC` |
| enable | payload hash `093bbd27…5054` VERIFIED before execution; **one** `dev.env` change (19 → 21 lines, owner/mode untouched), **one** `episode-api` restart (41 → 42), `app.env` sha256 unchanged |
| both gates | open, 200 to an authenticated ADMIN on both routes |
| A1 | 1 playable take, **0 held**, signed `X-Amz-Expires=900` |
| A2 | `edit_revision` **1**, 1 timeline item, **1** dialogue placement, **0** live scene clips |
| A3 | blocking **15**, warning **1** |
| **A4** | **ONE** POST, HTTP 200, `scene_clip_id` `8fd5401b-a118-4a5c-a4c1-05bb8e7e1012`, `edit_revision` 1 → 2, **writes used 1 of 1** |
| A6 | 1 clip: beat 1, position **0**, `angle_still` of angle `5c4a661f…`, `duration_ms` 3000, **no source range**; the placement unchanged on all seven fields; delta **1**; verdict `confirmed` |
| A5 | blocking **14**, warning **0** |
| A8 | `duration_ms` **3000**; **exactly 1** dialogue event, timeline `0-3000ms`, source `0-3000ms` |
| A7 | the approval still current and playable |
| operator | Editor loaded; **playhead advanced**; **AUDIBLE on the first play**; picture blank (§38.2) |

#### The findings, accounted for exactly

| | before (A3) | after (A5) |
|---|---|---|
| `scene_missing` | 14 (every beat) | **13** (beat 1 cleared) |
| `dialogue_beyond_edit` | 1, `from_ms` 0 `to_ms` 3000 **`edit_ms` 0** | **0** |
| `prime_footage_missing` | 0 | **1**, beat 1 |
| `dialogue_outside_beat` (warning) | 1 | **0** |
| **blocking / warning** | **15 / 1** | **14 / 0** |

`edit_ms 0` is §48.1 confirmed from the server: the edit genuinely had no
length, which is why `mixPlan` trimmed the dialogue to nothing and why the
Editor was silent.

The one finding that was *not* predicted is `prime_footage_missing` on beat 1,
and it has the same cause as the fix. `coverageFindings` skips any beat where
`beat.end <= beat.start` (`src/utils/editTimeline.js:453`, verified unchanged
against the pin). Beat 1 had **zero length**, so the Prime coverage check was
dormant — the identical condition that was trimming the dialogue away. Giving
beat 1 a 3000 ms span switched the sound on and this check on together. It
names no artefact of this window; it says beat 1 is Prime-Required and no
Prime segment covers `0–3000ms`, which is true of this synthetic fixture and
always was. It is none of the codes A5 gates on, and A5 passed.

#### Restoration, verified independently

```
RESTORE2-RESULT=DISABLED-CONFIRMED
VERIFY-GATE=DISABLED-CONFIRMED      VERIFY-GATE-EE=DISABLED-CONFIRMED
```

| assertion | result |
|---|---|
| both gates closed, unauthenticated | `404 VOICE_STUDIO_OFF`, `404 EPISODE_EDIT_OFF` |
| both gates closed **as ADMIN** | `404 VOICE_STUDIO_OFF`, `404 EPISODE_EDIT_OFF` |
| `dev.env` | 19 lines, `ubuntu:ubuntu|600`, fingerprint `f4840e3b…58612` — identical to the baseline; `diff` against the backup empty |
| `app.env` | sha256 `8083256607…2ed33` before **and** after: UNCHANGED |
| restart accounting | 41 → **43**, +2, **both accounted**: enable 1, restore 1 |
| worker inventory | `episode-worker` online/1 preserved; voice worker absent; generation still disabled |
| failsafe | cleared: `LoadState not-found`, timer and service `inactive`, next-elapse `infinity`, **armed count 0** |
| probe units | 0 remaining |
| retained artefacts | `dev.env.pre-d5b-stageA` and `/root/d5b-e1-failsafe.sh` untouched; this window's wrapper retained, nothing deleted |

#### Two cosmetic defects of mine, recorded and deliberately not patched

Two display strings carry a stray trailing backslash, from the patch idiom I
used to build v11:

```
   placement             : f56e0518-… anchor=beat_start beat=1 offset_ms=0\
   POST /dialogue         : NOT PERFORMED (no additional dialogue placement is authorized)\
```

In a PowerShell double-quoted string `\` is literal and the following `"`
closes the string, so both parsed and printed correctly apart from the stray
character. They are output only: no assertion, payload, hash, path or verdict
reads them, and neither changed any decision in this run. v11 is spent, so
they are left as they are, on the precedent of the `.w1 to .w4` banner in
`RELOCATE-w6-v1.ps1`: a cosmetic defect on a spent script is recorded, not
edited.

#### What exists now, and what does not

**Preserved:** the approved dialogue placement `f56e0518-9d86-40a1-8239-e3509dbe08fb`
(unchanged), the new scene clip `8fd5401b-a118-4a5c-a4c1-05bb8e7e1012`, every
fixture artefact, both retained Stage A artefacts, this window's wrapper and
backup. `edit_revision` is **2**.

**Not performed:** no second clip, no additional dialogue placement, no media
upload, no AI or voice generation, no Save Draft / `POST /versions`, no E2, no
deployment or application-code change, no database repair, no cleanup, no
deletion of anything, no S3 policy change. Writes issued: **1 of 1
authorized**.

The installed revision throughout was `5cb756789dad23383dd8001dc4ec8132340bd0b2`,
the pin every source citation in §48 was checked against.
