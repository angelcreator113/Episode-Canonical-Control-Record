| **PRIME STUDIOS** **VOICE STUDIO — PHASE 1C: THE SIXTH E1 WINDOW, THE PLACEMENT IT MADE, AND THE `.w6` RELOCATION (COMPANION RECORD)** *The sixth attended window ran on 2026-12-08 and **reported itself as a failure**. It was not one: a read-only SQL investigation on 2026-12-09 found that the single authorized dialogue placement `f56e0518-9d86-40a1-8239-e3509dbe08fb` had been created at `2026-12-08 23:06:53 UTC` by the operator's ADMIN browser session. The operator's `n` answered a question about a control's **appearance**, not about whether a placement had occurred, and three of her four observations are explained by the deployed CSS and lane order. The `.w6` relocation then ran once on 2026-12-09, renamed exactly two artefacts with every hash, owner, mode, size and mtime preserved, deleted nothing, verified both failsafe timers absent from the box, and disarmed itself. **This record is the provenance of the placement that the merged E1 Acceptance Record depends on, and it closes the chain gap that record's §10 and §10c named.*** |
| --- |

**Document version**

v1.0. An **additive companion record**, written as a new file because the register is append-only. It amends nothing in place: the consolidated record (`f2e8de34d`, PR #4022), the fifth-window amendment (`836ee83d5`, PR #4023) and the **E1 Acceptance Record** (`d2f1ab109`, PR #4025) are **not edited and carry no banner**. **Mints nothing.**
- Tails re-derived at this basis, not carried: `FD-70`, `XK-4`, `PE-69` — all unchanged.

**Basis:** `origin/main` at `d2f1ab1091e0f4c7b4d8a9fd0f311f04ed5ded5b` (2026-12-09) — the commit that merged the E1 Acceptance Record.

**Installed development application revision:** `5cb756789dad23383dd8001dc4ec8132340bd0b2`, measured unchanged in the sixth window and again by the `.w6` relocation's STEP 2 (`REVISION|5cb756789dad…bd0b2`). **Every `file:line` below is read at that revision.**

**Author:** Claude, with Evoni (JustAWomanInHerPrime), Prime Studios.

**Status:** additive documentation-only companion record, on Evoni's **"E1 Acceptance Merge Closure"** instruction of 2026-12-09. It promotes history that was recorded only in the working draft. It is **not** an authorization to deploy, to open a window, to execute E2, to run cleanup, or to begin broader Phase 1C rollout.

**Standings used:** MEASURED; CORRECTED (§2, where the draft's own first conclusion was wrong); **UNKNOWN** (§2d); **NOT RECORDED** (§7); **NOT PERFORMED**.

**Production:** untouched throughout. Every action recorded here was against the development instance `i-016395bb5f7a51a0b` in `us-east-1`.

**Source material.** This record **references** the working draft rather than reproducing it. The draft is `docs/drafts/VoiceStudio_Phase1C_E1_TwoGate_Amendment_DRAFT_2026-12-08.md`, §26 to §28 and §42 to §47. It is **retained on the development branch `claude/exciting-sagan-r17gjr` and is NOT merged into `main`**, so that path does not resolve on `main`; it is pinned at commit **`cf4973019aa6430ad410b28a5362ae4ee2b3e59c`**, sha256 `511de405a1e15aa3a9958ec8cc7a4d967fb7bb7c7502cfd4265a1663f9f45063`, 7364 lines. The same pin the E1 Acceptance Record's §10 carries.

---

# §1. The sixth attended window (MEASURED)

Authorized by Evoni, **"Sixth Attended E1 Window Authorization"**, 2026-12-08. Armed at `d62845ae3`; `53f0a4a6b` had just added the screenshot requirement and the absent-control checklist to the operator step, taking the decision suite from 96 to 97 checks — a declared deviation from the authorized count, declared **before** the run. Pre-run laptop verification: `E1-window-v10.ps1` = `4AE4B3D46D2A424C3EEA6AE373356AC5F7BE8767F1AE1124F29E2CC47A702CC9`, `PARSE: OK`, **97 passed 0 failed**, **80 passed 0 failed**, `AUTHORIZED_TO_RUN : $true`. Disarmed afterwards at `d5641ec64`. Recorded at `eb43ee3e6` (draft §26).

Everything to A3 passed:

| Step | Measured |
| --- | --- |
| credential precheck | ADMIN confirmed before any write |
| failsafe | probe timer fired with **no client attached**, logging the wrapper's own sha256; real failsafe armed `22:41:53 UTC` for `23:41:53 UTC` |
| gates | both opened on **one** `dev.env` change and **one** restart (39 → 40) |
| A1 | the approved take returned signed, `held=0` |
| A2 | `edit_revision=0`, **0 placements**, 1 voiceTake `playable=True state=current` |
| A3 | `blocking=15 warning=0`, with `dialogue_unplaced` present for beat 1 line 0 |

**The operator then answered `n` at the placement-control gate**, and the window's final report recorded `final edit_revision: NOT PERFORMED (nothing was placed)`. Her symptom, verbatim:

> control missing: Audio tab lists the take under DIALOGUE: APPROVED TAKES as a plain row with no + and no drag, the timeline has Scene / Lala & guest / Prime PIP and no DIALOGUE lane, the strip reads View only - not saved, and the header now reads Edit revision 1 with 15 blocking and 1 warning where it read revision 0 and 0 warnings before

**Three of those four observations are the deployed interface behaving correctly**, read against the installed revision:

- **"No `+` and no drag" is the normal appearance of a working control.** `.tle-tile-place` is declared `opacity: 0` in `frontend/src/pages/EpisodeEditor.css` and reaches `opacity: 1` only on hover, `:focus-visible`, or `@media (hover: none)`. The `+` is **invisible at rest by design**; drag is an attribute, not a glyph.
- **The Dialogue lane was below the fold.** `LANES` in `frontend/src/lib/editorModel.js` holds eleven lanes in fixed order with `dialogue` fifth, and `EditorTimeline.jsx` renders them all unconditionally — no lane is hidden for being empty. The operator saw the first three.
- **"View only · not saved" is not a permission warning.** It is the lane-header corner caption (`frontend/src/components/EpisodeEditor/EditorTimeline.jsx:118`), describing the three per-lane view toggles. **This was misread as a permission warning mid-window on the cloud session's suggestion, and that suggestion was wrong.**

**The browser was ADMIN, and that is measurable from the screenshots.** `EpisodeEditor.jsx:732` renders a `Read only: editing needs an admin account.` banner whenever edit data is present and `admin` is false. The edit data was plainly present — the header printed the revision and the finding counts — and **the banner is absent from both screenshots**.

Restoration was complete and verified from the raw output: both gates `404 VOICE_STUDIO_OFF` / `404 EPISODE_EDIT_OFF` unauthenticated **and** as ADMIN; `dev.env` fingerprint `f4840e3b…8612`, 19 lines, `ubuntu:ubuntu|600`, diff against the window's backup **empty**; `app.env` `8083256607…2dd33` unchanged; API restarts **39 → 41**, `+2`, accounted as enable 1 and restore 1 — a fired rollback would have read 42; failsafe cleared, `CLEAR-ARMED-COUNT|0`.

---

# §2. The placement existed (CORRECTED, then MEASURED)

**The window succeeded and reported itself as a failure.** Recorded at `0b414f3e5` (draft §28).

## §2a. What was wrong with the first conclusion

The draft's §26.4 argued that the write could not have been the authorized placement, because a placement clears `dialogue_unplaced` and would have taken blocking from 15 to 14, and blocking held at 15. **The premise is right and the conclusion does not follow**, because a placement on an edit with **no scene clips** creates findings of its own (`src/utils/editTimeline.js`):

| Finding | Severity | Line | Why it fires on this fixture |
| --- | --- | --- | --- |
| `dialogue_unplaced` | blocking | `:567` | **clears** — the line is now placed |
| `dialogue_beyond_edit` | blocking | `:551` | the dialogue's 3000 ms end exceeds `timeline.duration` **0**: no scene clips, so no length |
| `dialogue_outside_beat` | warning | `:555` | every beat is zero-length, so `d.end > beat.end` |

14 × `scene_missing` + `dialogue_beyond_edit` = **15 blocking**; `dialogue_outside_beat` = **1 warning**. That is exactly the header the second screenshot showed. **The counts are the signature of a successful placement, not evidence against one.** The error was mine, and it is the error this programme keeps punishing: a conclusion drawn from reading rather than from measuring. The draft carries newest-first correction banners on §26.4 and §26.6; **this record promotes the corrected finding, not the original one.**

## §2b. The independently verified database evidence (MEASURED)

`scripts/d5b/INVESTIGATE-rev1-v1.ps1`, added at `397b40bda`, ran from the laptop on 2026-12-09 against the development episode, **SELECT-only**, and answered all five authorized questions:

```
STATE|1|1468d4c8-6081-703a-662d-0a5a0f1593da|2026-12-08 23:06:53|2026-12-08 23:06:53
DLG-LIVE|1
DLG-EVER|1
DLGROW|f56e0518-9d86-40a1-8239-e3509dbe08fb|1468d4c8-...|2026-12-08 23:06:53|live|beat 1 line 0|approval cee9ba74-e998-4df9-b3d8-7a017f469660
KIND|dialogue_placement|user|ever 1|live 1
VERSIONS|0
```

| Established | Value |
| --- | --- |
| placements, live | **1** |
| placements, ever (including soft-deleted) | **1** — never deleted and re-made |
| the row | `f56e0518-9d86-40a1-8239-e3509dbe08fb`, `kind=dialogue_placement`, `origin=user`, beat 1 line 0 |
| the approval it carries | `cee9ba74-e998-4df9-b3d8-7a017f469660` — the exact approved take the fixture was built around |
| created | `2026-12-08 23:06:53 UTC`, by `1468d4c8-6081-703a-662d-0a5a0f1593da`; `episode_edit_state.updated_by` carries the same id at the same second |
| rows touched across the nine edit tables | **exactly two** — the state row and that placement |
| `edit_versions` | **0** — Save Draft was never pressed |

That is the single authorized `POST /dialogue`, by the operator's ADMIN browser session, at the moment her second screenshot's header changed to `Saved · 06:06 PM` (18:06 local = 23:06 UTC).

**A second live placement is impossible at the database.** The unique index `timeline_items_dialogue_line` on `(episode_id, line_beat, line_index) WHERE kind = 'dialogue_placement' AND deleted_at IS NULL` (migration `20261028100000`) refuses one. "Place exactly once" is enforced by the schema, not only by the operator.

## §2c. Why the investigation can be trusted to have been read-only

The payload is two languages in one file — SQL inside a helper, shell around it — and one regex can judge neither, so the SQL is lifted out and the halves are judged separately: every extracted statement must begin with `SELECT` or `WITH` and carry none of 24 write verbs; the shell remainder is checked against 20 forbidden patterns; `psql` must be in the reviewed `-X -Atq` form and never `-f`. **A hole was found and closed while testing it**: the first version counted only double-quoted call sites, so a statement passed in single quotes was not refused. The interlock now counts every invocation and refuses any whose first character is not `"`. Offline: **67 checks, 0 failed**, with **23 mutations refused** and three positive controls still accepted.

## §2d. What stays UNKNOWN

**Which browser gesture produced the write — a drag onto the lane, or the `+` at the playhead — is not established, and is not inferred.** Both call the same route. There is no HTTP request line (`NODE_ENV=production`, and `src/app.js` mounts its per-request logger only when `NODE_ENV` is not production) and no audit entry (`episodeEditRoutes.js` calls no audit logger; `ACT-WIN|0` measured the table empty for the whole window). The actor and the timestamp are known; the gesture is not. Nor is it known whether the operator saw the clip land — she was looking at the Audio tab list row when she answered.

**The operator-step corrections remain right and remain needed.** The `+` really is drawn at `opacity: 0` until hover, the Dialogue lane really is fifth of eleven below the fold, and `View only · not saved` really is not a permission warning. Those instructions are what stop the next operator reporting a working editor as broken — which is what happened here, *after* the placement had already succeeded.

---

# §3. The `.w6` relocation (MEASURED)

Authorized by Evoni, **".w6 Relocation Execution Authorization"**, 2026-12-09, accepting the laptop verification at `066c933a3`. Prepared at `397b40bda`; dated execution guard and timer-by-reuse at `935eb577d`; `PARSE: OK` measured at `d45366489`; `PROBE-LISTED` made an **enforced precondition** at `d9a09b3a2`; harness made two-state (84 checks in **either** state, the four differing checks labelled) at `c802cb042`; armed at `735d61c20` — a three-line diff, authorization constants only, valid for 2026-12-09 or 2026-12-10 and expiring on its own thereafter; recorded armed at `e47f8693f`. Executed **once**, box time **14:01:08 → 14:01:29 UTC** on 2026-12-09. Recorded at `20f40a9e8` (draft §47).

## §3a. The three SSM command IDs

| Step | Command ID | Status |
| --- | --- | --- |
| STEP 2, **read only** | `386feb0a-ab6e-4970-a9bd-61737ca4a60a` | Success |
| STEP 3, the two renames | `1bea50e0-1d11-4441-b62f-8cb20ec625d9` | Success |
| STEP 4, **read only** | `502cd095-0674-46f7-badb-7a1f8c038e3a` | Success |

STEP 2 asserted **twenty preconditions, all PASS**, nothing `NOT CONFIRMED`. STEP 4 is a separate read-only call that re-reads everything after the renames, so the confirmation does not come from the payload that did the work.

## §3b. The renames, and what was preserved

```
MOVE-RC|0|0            MOVE-RESULT=RELOCATED-CONFIRMED
POST-B|f4840e3b…b58612|ubuntu:ubuntu|600|643
POST-F|05d4dc1d…2561c|root:root|700|3984
OLD-B-FREE|yes         OLD-F-FREE|yes
```

| Required | Measured |
| --- | --- |
| exactly two successful renames, nothing else | two `mv`, both rc 0; the interlock permits only those two pairs |
| original filenames free | `OLD-*-FREE\|yes`, and independently in STEP 4 `SRC-B-EXISTS\|no`, `SRC-F2-EXISTS\|no`, `SRC-B-SHA\|absent` |
| both `.w6` destinations present | `POST-*-EXISTS\|yes`, independently `DST-BW-EXISTS\|yes`, `DST-F2W-EXISTS\|yes` |
| sha256 preserved | backup `f4840e3b…b58612`, failsafe `05d4dc1d…2561c` — identical before and after |
| owner, mode, size preserved | `ubuntu:ubuntu\|600\|643` and `root:root\|700\|3984` — identical |
| **mtime preserved** | `2026-12-08 21:24:54.975646448 +0000` and `2026-12-08 22:39:01.891780316 +0000` — identical **to the nanosecond**, which is a same-filesystem rename, not a copy |
| historical artefacts unchanged | all five `.w1`–`.w5` pairs `preserved unchanged : True`, hashes identical before and after; both Stage A artefacts present with unchanged owner, mode and size |

**Nothing was deleted.** No `rm` of any artefact. Every `.w1`–`.w6` pair and both Stage A artefacts are on the box.

## §3c. Closure

Disarmed at `a11a320db` — authorization constants only — returning the file **byte-identical to the revision that carries `PARSE: OK`**: git blob `3f8faaa4cd505b614b605fd9440da2a1c888ecf3`, sha256 LF `CDB77966253E566CECDC0C16C07B4CD077A456D250C6DC86775F704132FAB544`. The harness returns to its DISARMED family at 84 checks, 0 failures. **No new parse check is owed.**

**One cosmetic defect, recorded and deliberately not corrected.** The success banner prints *"the .w1 to .w4 pairs and both Stage A artefacts untouched"*; it should read `.w1 to .w5`. The script **checks** all five pairs and printed `.w5 pair preserved unchanged : True`. Text only, no assertion reads it; the file is spent and byte-identical to its parsed bytes, and that was judged worth more than the fix. This is the precedent the E1 Acceptance Record's §10b invokes for the same decision.

---

# §4. Environment baseline and timer verification (MEASURED)

Read twice in the relocation run, in STEP 2 and again in the independent STEP 4, identical both times:

| Item | Measured |
| --- | --- |
| both gates, unauthenticated | `GATE-VS\|404\|VOICE_STUDIO_OFF`, `GATE-EE\|404\|EPISODE_EDIT_OFF`; `/health` 200; `AUTH-GUARD\|401` |
| gate flags | `FLAG-VS\|0` `FLAG-EE\|0` in `dev.env`, `FLAG-VS-APP\|0` `FLAG-EE-APP\|0` in `app.env` |
| `dev.env` | `f4840e3b…b58612`, **19 lines**, `ubuntu:ubuntu\|600` |
| `app.env` | `8083256607…2dd33` |
| pm2 inventory | `episode-api online 41`, `episode-worker online 1`, `VOICEWORKER-ONLINE\|0`, `WORKER-SAYS-DISABLED\|1` |
| restarts during the run | **none** — 41 in STEP 2 and 41 in STEP 4, 21 seconds apart |
| both failsafe timers | both units `LoadState not-found` — they **do not exist on the box**, a stronger fact than a loaded unit sitting idle — plus `is-active inactive`, service `inactive`, `NextElapseUSecMonotonic infinity`, `listed 0` |
| **probe timer** | `PROBE-LISTED\|0` |
| installed revision | `5cb756789dad…bd0b2` |

**`PROBE-LISTED` gated for the first time on this run.** It had been printed and ungated; `d9a09b3a2` made it a precondition; this is the first run in which it could have stopped anything. It measured `0` and passed — a non-zero, missing or malformed value would have exited 3 with no rename.

**A correction to my own earlier citations.** I had repeatedly quoted `episode-api` restarts of **39** as "the recorded baseline" — in draft §40.3, §41 and §42.6. That figure was already superseded: the sixth window restarted the API twice, and the draft recorded `39 → 41, +2, accounted` at the time. **The standing accounted figure was 41**, and this run measured 41. There was never a discrepancy; I was quoting a stale number. It changed no decision, because restart counts were `NOT VERIFIED` in every probe and nothing was concluded from them — and they are **now VERIFIED by measurement**.

**The timer measurement has a shelf life.** It says both units did not exist at `14:01:29 UTC` on 2026-12-09. It is evidence about the box **before** the seventh window, which is what the precondition asked for — **not a standing fact.** The seventh window armed a failsafe of its own and took its own reading; a later window needs its own too.

---

# §5. How this connects to the merged E1 Acceptance Record

The acceptance record is `docs/audit/VoiceStudio_Phase1C_E1_Acceptance_Record_2026-12-09.md`, merged at **`d2f1ab1091e0f4c7b4d8a9fd0f311f04ed5ded5b`** (PR #4025), which is this record's basis.

| That record | depends on this one for |
| --- | --- |
| §8a, the placement `f56e0518-…` listed as *"created 2026-12-08 23:06:53, pre-existing, NOT created by this window"* | **§2b here** — the sixth window is where it came from, and who made it |
| §5, the preflight finding *"one live dialogue placement, anchor `beat_start\|1\|0`"* | **§2b here** — the same row, the same approval |
| §5, *"both window-specific names **free**"* | **§3b here** — the `.w6` relocation is what freed them |
| §5 and §7, the restart accounting starting from **41** | **§4 here** — and the correction that 41, not 39, was already the accounted figure |
| §5, the requirement that failsafe timers be independently verified inactive before a window | **§4 here** — both units measured `not-found`, with the shelf-life caveat intact |
| §10b, the decision to record a cosmetic defect on a spent script rather than edit it | **§3c here** — the `.w1 to .w4` banner is the precedent it cites |
| **§10c, the stated gap** — *"the sixth window... and the `.w6` relocation... are recorded only in the working draft, not in this register"* | **this record closes that gap** |

**Nothing in the acceptance record rests on this one for its evidence.** It verified the placement independently three ways — the database row at `S4`, the API read at `A2`, and field-by-field re-assertion against literals at `A6`. This record supplies the **provenance**, not the proof. Its §10c said as much, and promoting this history does not change a single measurement there.

---

# §6. What this record does not say

- It does not promote the whole draft. The draft is referenced and retained, not reproduced; §1 to §25 and §29 to §48 of it are **not** promoted here.
- It does not authorize a window, E2, a deploy, a merge of application code, cleanup, deletion, voice generation or Save Draft. None is authorized.
- It does not change, move or delete anything on the box or in the fixture. The synthetic fixture, every `.w1`–`.w6` artefact pair, both Stage A artefacts and the draft are preserved as they stand.
- It does not say which browser gesture made the placement. **UNKNOWN**, and §2d says why that cannot now be recovered.
- It does not say the sixth window's own SSM command IDs are on the record. **They are NOT RECORDED** — the draft's §26 describes the window's ten SSM calls and their measurements but preserves no command IDs, and neither does the investigation of §2b. Only the `.w6` relocation's three IDs exist to promote, and §3a holds them. I am not reconstructing the others.
- It does not say the sixth window measured a product defect. It measured two defects in **my instrumentation** — a gate asking the operator to confirm a control that CSS hides at rest, and a gate asking about a lane below the fold without saying to scroll — and then mis-reported a success as a failure on the strength of them.
- It does not edit, supersede or banner any merged audit file, and it does not create a second register.
- It does not lift anything. **E1: GO — VALIDATED. Broader Phase 1C rollout: NOT AUTHORIZED.**
