| **PRIME STUDIOS** **VOICE STUDIO — PHASE 1C, STAGE B FIFTH WINDOW (AMENDMENT TO THE CONSOLIDATED RECORD)** *The fifth Stage B window ran against the development box with StageB-v10 and reached the end of Phase 3 without an unexpected result. Four things previously **NOT TESTED** are now verified live: approval creation, the approval's current/playable/bound state, signed audio retrieval byte-identical to the uploaded source, and the tampered-signature negative control refused 403. The documented `409 NOT_MOVED` refusal is verified; the successful `/resolve` path remains **NOT TESTED**. Phase 4 was declined by the operator: editor visual observations are **NOT REPORTED**, and timeline playback and the render manifest remain **NOT TESTED** because the fixture cannot surface them. Cleanup was **NOT PERFORMED** — the script stopped before Phase 5. Restoration completed and was confirmed disabled, for the fifth time. Phase 1C remains NO-GO.* |
| --- |

**Document version**

v1.0. This is an **additive amendment**, written as a new file because the register is append-only. It amends nothing in place: the consolidated record `docs/audit/VoiceStudio_Phase1C_ReadinessVerification_Record_2026-12-07.md`, merged at `f2e8de34d4e8700648ac10294a208eb4b59f0fe6` (PR #4022), is **not edited and carries no banner**. **Mints nothing.**
- The FD tail, XK tail and PE tail are unchanged. Re-derived at this basis, not carried:
  - `grep -rhoE 'FD-[0-9]+' docs/audit/ | sort -t- -k2 -n | tail -1` → `FD-70`; `grep -roE 'FD-70' docs/audit/ | wc -l` → `204`
  - `grep -rhoE 'XK-[0-9]+' docs/audit/ | sort -t- -k2 -n | tail -1` → `XK-4`
  - `grep -rhoE 'PE-[0-9]+' docs/audit/ | sort -t- -k2 -n | tail -1` → `PE-69`

**Basis:** `origin/main` at `f2e8de34d4e8700648ac10294a208eb4b59f0fe6` (2026-12-07).

**Installed development application revision:** `5cb756789dad23383dd8001dc4ec8132340bd0b2` — unchanged from the consolidated record, and confirmed unchanged three times during this window: by the read-only preflight, by Stage A's `A1` pre-state, and by restoration's `R1` pre-state. **Every `file:line` below is read at that revision, which is NOT the basis and NOT any commit listed in §6.**

**Author:** Claude, with Evoni (JustAWomanInHerPrime), Prime Studios.

**Status:** additive documentation-only amendment, on Evoni's fifth-window authorization and closeout instruction of 2026-12-07. It records what was observed. It is **not** an authorization to deploy, to merge, to run cleanup, or to open a sixth window, and it does not lift Phase 1C's NO-GO.

**Standings used:** MEASURED (every result below is a pasted console observation from Evoni's session); **NOT TESTED** (used only where the thing was not exercised at all); **NOT REPORTED** (used only where the thing was exercisable but no observation was returned); RULED (§5, §7).

**Production:** untouched throughout. Every action in this window was against the development instance `i-016395bb5f7a51a0b`.

**Artifact:** `scripts/d5b/StageB-v10.ps1` at commit `cb0c49cb0233b37488bb65b4134f16eb77c3bd1f`, verified before execution by a real Windows PowerShell 5.1 parse (`host : PowerShell 5.1.26100.9818`, `tokens : 4042`, `errors : 0`, `PARSE: OK`) and by SHA-256 against the checked-out file (`f622d71f62c4fb291886949f31ae059844852e2f9019e1c9eb52c514bede4d0d`, the CRLF form of the committed LF artifact `51a5673a502040173078ca2c427ca7b6e98cf4b3bbb038479389c22d6c1ec1d2`).

---

# §1. The fixture sequence, step by step (MEASURED)

Each row is a separate result. The window stopped at no step in this section.

| Step | Outcome | Identifier / evidence |
| --- | --- | --- |
| B3 episode | reused, not created | `addd05f8-0b80-43a9-a242-d6bcd9522154` |
| B4 script save | **PASS** | `script_revision sr1-2c235705c772e6e4239d7f3fb1b7d1fbbd9ca621` |
| B5 studio read | **PASS** | `{"beat_number":1,"line_index":0,"occurrence":1,"speaker_key":"devtester","speaker_written":"DEVTESTER","delivery_note":null,"words":"Testing media delivery.","prime":false,"context_hash":"a1b55b63411ab1ce7d81126a53759eba2e8ea80c2790834fa4f2fe37581c169c","spoken":true}` |
| B6 upload | **PASS**, deduplicated | `existed: True`; key `episodes/addd05f8-.../voice/sources/72ec9529b2ed67375cf341610a7bf0215b1ddcee0aceeedb7920a2122573ebf9.wav` |
| **B7 candidate creation** | **PASS** | `79d6831a-7814-4a5e-97b6-dc2057a3e871` |
| **B8 association** | **PASS** | `ff1f1e3b-7868-4010-8fd1-719af0b4655e`; `registry_character_id` NULL, as expected for a fixture with no Registry Character |
| **B9 approval creation** | **PASS** | `cee9ba74-e998-4df9-b3d8-7a017f469660`; `superseded a previous approval:` empty, correct for a first approval |
| **B10 current / playable / bound** | **PASS** | `state=current playable=True resolution.status=bound speaker=DEVTESTER counts={"current":1}` |
| **B11 refusal** | **PASS, as documented** | `resolve on a bound approval -> HTTP 409 code=NOT_MOVED` |

B9 is the first approval created in this programme. Across windows 1–4 no approval existed; the consolidated record's §9 states `line_voice_approvals` as **none**. That is no longer the case, and §7 below records the new rows.

B5 also resolves a diagnostic defect that persisted through three windows. `line as returned: 0` in windows 2–4 was not the application returning a bare index: it was PowerShell's case-insensitive variable collision between the script's `$line` object and its `$LINE` scalar, fixed in v9. The line object is readable for the first time here, and `speaker_written` is `DEVTESTER` as the fixture intended.

## §1a. The successful `/resolve` path — **NOT TESTED**

B11 verifies the *refusal*. `409 NOT_MOVED` is the documented answer when `/resolve` is called on an approval that is already bound, and it is what the installed revision returned. The *success* path requires a line that has moved or become ambiguous between revisions; this fixture never produced one. It was **NOT TESTED** in windows 1–4 and remains **NOT TESTED** after window 5.

---

# §2. Response contracts (MEASURED)

| Assertion | Outcome | Evidence |
| --- | --- | --- |
| `/takes` strips `s3_key`, returns a signed url | **PASS** | `signed url present, s3_key absent` |
| `/playable` preserves `s3_key`, returns a signed url | **PASS** | `signed url present AND s3_key preserved`; `source_id 2f7450bb-b051-4fd0-95c8-c130b9facf15`; `sha256 72ec9529...`; `held (not playable): 0` |
| both urls carry the documented lifetime | **PASS** | `X-Amz-Expires=900` on both; algorithm present; signed |

The asymmetry is the installed contract, not a discrepancy: `voiceStudioService.js:1057` strips `s3_key` from `listTakes` via `found.map(async ({ s3_key: key, ...take }) => ...)`, while `playableApprovals` preserves it deliberately, with the reason written at `voiceStudioService.js:925-927` (the editor consumes it at `frontend/src/lib/editTimeline.js:395`). `X-Amz-Expires=900` matches `SIGNED_URL_SECONDS = 15 * 60` at `src/services/rawClipMedia.js:73`.

Identical signatures across the two routes are not a failure and were asserted as such: both are generated for the same object with the same lifetime.

---

# §3. Signed audio retrieval (MEASURED)

**PASS.**

```
retrieved bytes:  264678 (expected 264678)
retrieved sha256: 72ec9529b2ed67375cf341610a7bf0215b1ddcee0aceeedb7920a2122573ebf9
```

The byte count and the digest are both identical to the locally validated synthetic WAV. This is the first live verification of signed playback, which the consolidated record carries as **NOT TESTED** in its §6.

What this verifies is **media delivery at the API layer**: a signed url issued by the installed revision retrieves exactly the bytes that were uploaded. It does **not** verify that the audio plays in the editor; that is §4b.

---

# §4. The negative control, and Phase 4

## §4a. Tampered signature — **PASS**

```
tamper: one signature character replaced with a different value; urls differ: True
tampered signature -> HTTP 403 (403 required)
```

This is the v10 correction's first live run, and all six conditions Evoni set for it held: the replacement character differed from the original, the generated url was confirmed to differ from the valid one before the request was made, HTTP 403 was *required* rather than merely noted, no url or credential was logged, and no application code or AWS configuration was changed to obtain it. Under v9 this control could have replaced a `0` with a `0` and reported a pass on an unmodified url; it cannot now.

## §4b. Phase 4 — declined, and why the fixture cannot satisfy it

Evoni answered `n` at the Phase 4 confirmation prompt, on the finding — established read-only before she answered — that the prompt asks for confirmations this fixture structurally cannot produce. The script then stopped the API sequence and entered restoration:

```
API SEQUENCE STOPPED: STOP after 'negative control: the tampered url differed from the valid one and was refused 403':
operator reported the editor check as not satisfied
```

| Phase 4 item | Standing | Reason |
| --- | --- | --- |
| the take appears playable | **NOT REPORTED** | observable at `/episodes/:episodeId/editor`; no observation was returned |
| `dialogue_unplaced` appears | **NOT REPORTED** | observable; no observation was returned |
| no `dialogue_take_not_current` | **NOT REPORTED** | observable; no observation was returned |
| the dialogue sound plays | **NOT TESTED** | the editor plays only dialogue placed by hand (`frontend/src/lib/editTimeline.js:23-24`). Nothing was placed, and placing was outside the window's scope |
| the render manifest carries `s3_key` / `sha256` / `content_type` / `duration_ms` | **NOT TESTED** | `GET /versions/:versionId/manifest` requires a saved `edit_versions` row (`episodeEditService.js`, `versionRow`); none was created, and saving one was outside scope. The editor UI never fetches the manifest, so there was no indirect route |

The first three items are marked **NOT REPORTED**, not **NOT TESTED**: the page could have been read, and no inference about what it would have shown is recorded here. In particular, nothing in this amendment asserts what the editor displayed.

**Phase 4 is not passed, fully or partially.**

## §4c. `dialogue_unplaced` is the expected state, not a defect (RULED)

Had the editor been read, a **blocking** finding `dialogue_unplaced` was the correct expected result. `frontend/src/lib/editTimeline.js:565` pushes it at `severity: 'blocking'` for any playable approval that is not placed on the timeline, and `frontend/src/lib/editorModel.js:223` labels it *"An approved take is not placed"*. An approval existed and nothing was placed, so the finding is the application reporting the fixture's state accurately.

**It is not an application defect, a regression, or a finding against Voice Studio.** The finding Phase 4 forbids is the different one at `editTimeline.js:542`, `dialogue_take_not_current`, labelled *"A placed take is no longer the approved one"* (`editorModel.js:224`) — which cannot arise without a placement either.

## §4d. Two test-script documentation defects (not application defects)

Both are in `scripts/d5b/StageB-v10.ps1`, both cosmetic, and **no assertion in the script depends on either**:

1. **Incorrect Editor URL.** Phase 4's note reads `Open: https://dev.primepisodes.com/episodes/$EP -> Episode Editor`. That page is the episode Overview, whose tabs are Overview / Script / Production / Results and which has no Editor tab. The Episode Editor is its own route, `/episodes/:episodeId/editor` (`frontend/src/App.jsx:436`). Evoni was sent to the wrong page twice before the route was established by reading the router.
2. **Overbroad confirmation prompt.** Phase 4 asks one all-or-nothing `y/n` covering four items, two of which the fixture cannot surface at all (§4b). A prompt that cannot be answered `y` truthfully cannot distinguish "the editor is wrong" from "the fixture cannot show it", which is exactly the conflation this programme exists to prevent.

Neither is a defect in the application. Both are defects in the test script's documentation and prompt design, and both are recorded here rather than fixed, because this amendment changes no script.

---

# §5. What the window did and did not move (RULED)

Against the consolidated record's §6 (**NOT TESTED**):

| Previously **NOT TESTED** | Now |
| --- | --- |
| an approval is ever created | **verified** (B9) |
| an approval is current, playable and bound | **verified** (B10) |
| signed playback retrieves the intended bytes | **verified** (§3) |
| a tampered signature is refused | **verified** (§4a) |
| the documented `/resolve` refusal | **verified** (B11) |
| the successful `/resolve` path | **still NOT TESTED** (§1a) |
| the render manifest's dialogue source reference | **still NOT TESTED** (§4b) |
| playback in the editor | **still NOT TESTED** (§4b) |
| non-ADMIN rejection on the development box | **still NOT TESTED** — unchanged; verified in CI only, per the consolidated record's §3a |

---

# §6. Commits — kept separate from the installed revision

No commit below is deployed, and none is the installed revision `5cb756789dad23383dd8001dc4ec8132340bd0b2`.

| Commit | What it is |
| --- | --- |
| `9cfc7a203c4a6dbdb8c3072b5581b10596b55fdc` | StageB-v9 — the mandatory `expected_approval_id` fields and the case-collision fix |
| `cb0c49cb0233b37488bb65b4134f16eb77c3bd1f` | StageB-v10 — the tampered-signature negative control fails closed. **The artifact this window executed** |
| `f2e8de34d4e8700648ac10294a208eb4b59f0fe6` | the consolidated record, merged (PR #4022). The basis of this amendment |
| this amendment | documentation only |

---

# §7. Restoration, and the state of the box (MEASURED)

**Restoration completed and was confirmed disabled.** `RESTORE-RESULT=DISABLED-CONFIRMED`, `SCRIPT-RC=0`. This is the **fifth** consecutive fail-closed restoration; the consolidated record's §7 records the first four.

| Item | Observed after restoration |
| --- | --- |
| feature gate, no token | `/studio` **404 VOICE_STUDIO_OFF**; `/status` **404 VOICE_STUDIO_OFF** |
| `dev.env` | `VOICE_STUDIO lines now: 0`; 19 lines, 19 in the backup; **diff against the backup empty** |
| `dev.env` owner / mode | `ubuntu:ubuntu 600` — unchanged throughout |
| `app.env` | sha256 `8083256607b482b0f2b59eaf0c2c64a906cf81efa03ea9913f4b24494ae2dd33` before **and** after — **UNCHANGED** |
| generation worker | `GENERATION_WORKER_ENABLED lines app.env/dev.env: 0 0`; worker log says disabled; `episode-voice-worker present: False` |
| pm2 | `episode-api` online, restarts 24 → 25 (Stage A) → **26** (restore); `episode-worker` online, restarts **1** throughout |
| application health | `/health: 200 healthy connected production`; bound `127.0.0.1:3002` |
| auth guard | `401 guard /api/v1/shows: 401` |
| installed revision | `5cb756789dad23383dd8001dc4ec8132340bd0b2` at preflight, `A1` and `R1` |

Both SSM payloads were hash-verified on the box before execution (`expected: ... actual: ... VERIFY-OK -- executing`), for Stage A (`612bfbd40f0a57619ed5ba7f78c3030d61e036f6d3f4a484770e6201ae60c50f`) and for restore (`27be405bb2958ef49ea8347f00fdc9e7039565b666a35d39111f628d5d726ce4`).

## §7a. The limit of this evidence (stated, RULED)

**This section is the script's own output, hash-verified, but it is not independent verification.** An independent read-only confirmation from the agent session was offered and could not be delivered: the cloud session holds no valid AWS credentials (`aws sts get-caller-identity` → `InvalidClientTokenId`; no profiles configured). The gate state, the environment files, the worker state and the health reading above all rest on the restore payload reporting on the box it ran on. The offer should not have been made before the credentials were checked.

## §7b. Cleanup — **NOT PERFORMED**

The script stopped at the end of Phase 3. **Phase 5 was never entered.** No delete ran, soft or hard — not the show, not the episode, not the candidate. No S3 object was deleted. No gated action was reached.

## §7c. Environment residue

The Stage A backup `/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-stageA` (mode 600, owner `ubuntu`) is still present. Removing it is a delete and therefore gated under F-Tools-5; **no removal is proposed here.**

---

# §8. Fixture records, as they now stand (MEASURED)

Created by **this** window:

| Table | Identifier |
| --- | --- |
| `line_voice_candidates` | `79d6831a-7814-4a5e-97b6-dc2057a3e871` |
| `line_voice_candidate_revisions` | `597003d9-2eec-4652-ac90-3aac4a350d13` |
| `line_voice_associations` | `ff1f1e3b-7868-4010-8fd1-719af0b4655e` |
| `line_voice_approvals` | `cee9ba74-e998-4df9-b3d8-7a017f469660` — now holds the `line_voice_approvals_current` unique slot for (this episode, beat 1, line 0) |

**Pre-existing, reused, and NOT created by this window:**

| Table / object | Identifier | Why it is not new |
| --- | --- | --- |
| `shows` | `7ddd08ce-d21b-410b-af63-f00c63b4c991` | `REUSING existing show` |
| `episodes` | `addd05f8-0b80-43a9-a242-d6bcd9522154` | `REUSING existing episode` |
| `voice_source_assets` | `2f7450bb-b051-4fd0-95c8-c130b9facf15` | B6 returned `existed: True` |
| S3 object | `episodes/addd05f8-.../voice/sources/72ec9529b2ed67375cf341610a7bf0215b1ddcee0aceeedb7920a2122573ebf9.wav` | B6 returned `existed: True`; content-addressed dedup matched the object uploaded in an earlier window |

**The S3 object was not newly created in this window**, and nothing in this amendment should be read as saying it was. Its retention is as the consolidated record's §9 states it: retained indefinitely under the current cleanup policy, which deletes no S3 object, not inherently permanent.

## §8a. A reporting inaccuracy in the script's final report (test-script defect)

The script's `FINAL REPORT` lists `voice_source_assets` and `s3_object` under *"residue created by this run"*. B6's own `existed: True` contradicts that: both pre-date this window. The script's residue block overstates what it created. This is a third test-script documentation defect, alongside the two in §4d, and it is not an application defect — the dedup behaviour it misreports is the behaviour the consolidated record's §4e verifies as working.

## §8b. Residue is accumulating per window (MEASURED)

The read-only preflight before this window found rows left by window 4 where it expected none:

```
F5 line_voice_candidates: 1   expected 0
F5 line_voice_associations: 1 expected 0
F6 object as expected: yes    F6 sha256 as expected: yes
F6 active sources here: 1     F6 rows sharing it: 1
```

This window added one candidate, one revision, one association and one approval on top of that. Because cleanup has now been skipped or unreached in every window, **the fixture row count grows with each execution.** This is a property of the test fixture and its cleanup policy, not a defect in the application, and it is recorded here so that it is a known quantity before any future window is considered. No cleanup is proposed, authorized or performed by this amendment.

---

# §9. What this amendment does not say

- It does not say Phase 4 passed, in whole or in part. §4b.
- It does not say what the Episode Editor displayed. The three observable items are **NOT REPORTED**, and no inference is recorded. §4b.
- It does not say the dialogue plays in the editor. §4b.
- It does not say the render manifest was exercised. §4b.
- It does not say cleanup ran. §7b.
- It does not say the box's final state was verified independently of the script. §7a.
- It does not describe `dialogue_unplaced` as an application defect. §4c.
- It does not describe the reused show, episode, source asset or S3 object as created by this window. §8.
- It does not edit, supersede or add a banner to the consolidated record merged at `f2e8de34d`.
- It does not authorize a sixth window, a cleanup run, a merge, or a deploy. **Phase 1C remains NO-GO.**
