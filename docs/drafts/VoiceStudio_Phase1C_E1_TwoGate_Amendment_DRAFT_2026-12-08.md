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
