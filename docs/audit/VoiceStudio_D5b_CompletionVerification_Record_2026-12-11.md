| **PRIME STUDIOS** **VOICE STUDIO — D5b COMPLETION VERIFICATION AND APPROVAL DEVIATION RECORD** *The D5b attended browser retest ran against the development box on 2026-12-11 at commit `8bf181a94507e4f529b9fb171e1e5e6e55eb774f` (PR #4028, deployed by workflow run `48782539076`). All seven behaviours Evoni listed PASSED in her own ADMIN browser session. Two approval rows were created during the windows: one at 13:05:14Z by a press **outside** the authorized test boundary, which superseded the original approval `0174609b`; one at 13:13:10Z by a press Evoni **separately authorized** to restore Take A, which superseded `93bf6520`. The in-force approval is now `d10b14ed`; it carries the same take, revision, association, beat, line, context hash and script pins as `0174609b`, so what is heard on that line is unchanged. **`0174609b` is superseded and is NOT in force.** Feature gates and both environment files were restored and confirmed; `dev.env` is byte-identical to the baseline and `app.env` is unchanged. **The database was NOT restored to its pre-test state:** four Take B revisions and two approval rows were added, the original approval remains superseded, and the live dialogue placement `325a3c24` still names the superseded `0174609b`, which blocks render of that edit until it is re-pointed. **D5b behaviour verification: PASSED. Timeline re-point: OWED, NOT PERFORMED. Database writes, feature activation and deployment: NOT AUTHORIZED.*** |
| --- |

**Document version**

v1.0. This is an **additive record**, written as a new file because the register is append-only. It amends nothing in place: `docs/audit/VoiceStudio_Phase1C_ReadinessVerification_Record_2026-12-07.md`, `docs/audit/VoiceStudio_Phase1C_StageB_Window5_Amendment_2026-12-07.md` and `docs/audit/VoiceStudio_Phase1C_E1_Acceptance_Record_2026-12-09.md` are **not edited and carry no banner**. **Mints nothing.**
- The FD tail, XK tail and PE tail are unchanged. Re-derived at this basis, not carried:
  - `grep -rhoE 'FD-[0-9]+' docs/audit/ | sort -t- -k2 -n | tail -1` → `FD-70`; `grep -roE 'FD-70' docs/audit/ | wc -l` → `209`, re-derived **before this file was added**. The grep and its echoed result on this line are themselves two literal occurrences, so the same command re-run once this file has landed reads `211`. The tail is unchanged either way; the count is stated so the difference is explained rather than read as a new finding.
  - `grep -rhoE 'XK-[0-9]+' docs/audit/ | sort -t- -k2 -n | tail -1` → `XK-4`
  - `grep -rhoE 'PE-[0-9]+' docs/audit/ | sort -t- -k2 -n | tail -1` → `PE-69`

**Basis:** `origin/main` at `8bf181a94507e4f529b9fb171e1e5e6e55eb774f` (committed 2026-12-11 04:21:32 UTC, authored 2026-12-10).

**Installed development application revision:** `8bf181a94507e4f529b9fb171e1e5e6e55eb774f` — the same commit as the basis, deployed to development during this session by workflow run `48782539076` (2026-12-11 12:27:30Z → 12:30:02Z, conclusion `success`), with the commit supplied explicitly on dispatch at Evoni's instruction. Every `file:line` below is read at that revision.

**Author:** Claude, with Evoni (JustAWomanInHerPrime), Prime Studios.

**Status:** additive documentation-only record, written on Evoni's **"D5b Completion Record and Timeline Reference Review"** instruction of 2026-12-11. It records what was observed, the deviation that occurred, and what remains owed. It creates **no** policy, governance or architectural decision, and it is **not** an authorization to write to any database, to re-point the timeline placement, to open any feature gate, to start any worker, or to deploy. §10 states that boundary.

**Standings used:** MEASURED (every database result below is pasted raw `psql` output from a read-only `SELECT` over SSM against the development box); OBSERVED (what Evoni saw and reported in her own browser session); RULED (§10); **NOT TESTED**; **NOT PERFORMED**.

**Production:** untouched throughout. Every action in these windows was against the development instance `i-016395bb5f7a51a0b` in `us-east-1`. The production instance `i-02ae7608c531db485` was not addressed by any command.

**Fixture:** episode `8b9301a6-2d99-45a7-8488-4fe40504dd55`, beat 14, `line_index` **5**. The Voice Studio UI labels this **line 6**: the UI is 1-based and the column is 0-based. **One line was involved, not two.** Take A = candidate `86de74f7`; Take B = candidate `38c16d97`. Both draw on source `2a25e82c`, measured length **7988 ms** — the length that could not be expressed in the trim form before PR #4028.

---

# §1. What was authorized, and in what order (OBSERVED)

Four instructions from Evoni bounded this work. They are recorded here because the deviation in §4 is a deviation from the second of them.

1. **"D5b Voice Studio Attended Retest"**, 2026-12-11. Approved the seven-behaviour retest on Take B subject to ten boundaries, including: *"Enable only `VOICE_STUDIO=on` for the attended test"*; *"Keep `VOICE_FROM_FOOTAGE` and `EPISODE_EDIT` disabled"*; *"Do not start any extraction or generation worker"*; **"Do not press Approve, Revoke or Delete"**; **"Do not modify Take A or its in-force approval"**; *"Limit permanent revision creation to the planned Take B test sequence"*; *"If a test behaves unexpectedly, stop the browser sequence and restore the gate rather than improvising a repair."*
2. **"reopen the gate so I can restore the approval on Take 1"**, 2026-12-11, after the deviation. This authorized the second approval press.
3. **"run the two untested behaviours in a short window"**, 2026-12-11. This authorized the third window.
4. **"D5b Completion Record and Timeline Reference Review"**, 2026-12-11. The instruction this record is written under.

Three gate windows were opened and closed under those instructions. Each was preceded by a `dev.env` backup and followed by a restoration check; each had an interruption-recovery timer armed beforehand and deleted after a clean close. No timer remains armed.

# §2. The seven behaviours (OBSERVED, with MEASURED corroboration)

All seven passed. The numbering is the list carried in `frontend/src/components/VoiceStudio/LineDetail.trim.test.jsx:16`–`:22`, which is the canonical statement of what D5b was retesting.

| # | Behaviour | Result | Corroboration in the database |
|---|---|---|---|
| 1 | Millisecond durations, 7.988 s included, survive the round trip | PASS | Take B rev 4 stored `out_ms = 7988` exactly, after `7.988` was typed into the form — the value that was unreachable before #4028 |
| 2 | What is submitted is `in_ms`/`out_ms`, as integers, for the server to check | PASS | revs 4–7 all hold integer `in_ms`/`out_ms`; none was refused with `BAD_RANGE` |
| 3 | An unchanged whole-source range is still whole-source after a save | PASS | rev 5 (0–7988) was saved from rev 4 (0–7988); `whole_source` remained true |
| 4 | Saving unchanged never clears the safeguard | PASS | the whole-source notice was still shown on rev 5, and `Approve instead` was greyed |
| 5 | A new revision does not carry a previous revision's attestation | PASS | the tick cleared and Approve greyed on the move to rev 5. Evoni, in session: *"yes it cleared and greyed out before i re-ticked it"* |
| 6 | A genuinely shorter trim approves without a statement, as before | PASS | rev 6 (0–7987) → `whole_source` false, notice gone, Approve enabled with the box unticked |
| 7 | Returning to the exact full range needs a fresh statement | PASS | rev 4 (0–7988) raised the notice and held Approve disabled until the box was ticked |

The safeguard's mechanism, read at the installed revision: `frontend/src/components/VoiceStudio/LineDetail.jsx` computes `wholeSource` from the loaded take (`in_ms === 0` and `out_ms === source_duration_ms`) and gates Approve on `attestedNow`, which is `attested != null && take.revision_id != null && attested === take.revision_id`. The attestation is React state holding the `revision_id` it was made about and is **never persisted**, which is why behaviour 5 holds without any database column.

Four permanent Take B revisions were created, as planned, and no more (MEASURED):

```
rev 4 | 003ecc2d | 0–7988 | whole_source t | hash 2cd0792373fe1460 | 2026-12-11 12:55:56Z
rev 5 | de460903 | 0–7988 | whole_source t | hash 2cd0792373fe1460 | 2026-12-11 13:21:30Z
rev 6 | c1979d7b | 0–7987 | whole_source f | hash 202875fcc5e4f45e | 2026-12-11 13:22:55Z
rev 7 | b43de129 | 0–7980 | whole_source f | hash 35a981cc21c77b0e | 2026-12-11 13:23:24Z
```

rev 7's content hash equals rev 3's, the Take B revision current before the test, so Take B was returned to the range it held at baseline. Take A was not edited and still carries six revisions, of which `037f0203` (0–7980) is revision 6, the latest.

# §3. The two browser approval actions (OBSERVED; timestamps MEASURED)

Both approvals were created by presses in Evoni's own authenticated ADMIN browser session. The agent session has no application login and pressed nothing; its only database access in these windows was read-only `SELECT`.

| # | Time (UTC) | Press | Row created | Row superseded | Authorization |
|---|---|---|---|---|---|
| 1 | **2026-12-11 13:05:14.244455Z** | `Approve instead` on Take B, at rev 4 | `93bf6520` | `0174609b` | **None. Outside the authorized set** (§4) |
| 2 | **2026-12-11 13:13:10.174746Z** | `Approve instead` on Take A | `d10b14ed` | `93bf6520` | Evoni, *"reopen the gate so I can restore the approval on Take 1"* |

# §4. The deviation from the no-Approve boundary (OBSERVED)

The instruction of §1.1 said **"Do not press Approve, Revoke or Delete"** and **"Do not modify Take A or its in-force approval."** The press at 13:05:14Z did both: it was an Approve, and it superseded Take A's in-force approval.

What followed, per the same instruction's *"stop the browser sequence and restore the gate rather than improvising a repair"*:

- the browser sequence was stopped at that point;
- the resulting state was captured by read-only query;
- the `VOICE_STUDIO` gate was closed and confirmed closed;
- **no repair was attempted.** Re-approving Take A was explicitly declined as an unauthorized approval change, and was performed only in the later window Evoni authorized (§3, press 2).

Two facts bound how this deviation should be read, both MEASURED at the installed revision:

1. **The safeguard under test did not fail.** Approve was disabled on the whole-source revision until the attestation was given, exactly as behaviours 4, 5 and 7 require. The press succeeded only after the operator ticked the box, which is the designed path.
2. **`approve()` does not refuse a second approval on an occupied line; it supersedes.** `src/services/voiceStudioService.js:766` onwards stamps `superseded_at`/`superseded_by` on what was in force and inserts the new row, and the unique partial index `line_voice_approvals_current` on `(episode_id, beat_number, line_index)` keeps exactly one in force. A different path, `resolveApproval` at `src/services/voiceStudioService.js:853`, does refuse with `409 LINE_ALREADY_APPROVED`. This record states that asymmetry as an observed fact and proposes no change to it.

No approval row was deleted at any point. The table remains append-only: `deleted`, `revoked` and `invalidated` counts across `line_voice_approvals` are all **0** (MEASURED).

# §5. The approval supersession chain (MEASURED)

```
0174609b-335a-43b8-ba14-7ead1fcf8dd0   superseded_at 2026-12-11 13:05:14Z   superseded_by 93bf6520
93bf6520-935c-432e-aecc-c9ba82d31ab1   superseded_at 2026-12-11 13:13:10Z   superseded_by d10b14ed
d10b14ed-c094-4a34-833d-3252b3361efa   IN FORCE
```

`0174609b` was approved 2026-12-10 17:13:04Z and is **superseded. It is not in force.** `93bf6520` sat on Take B (candidate `38c16d97`, revision `003ecc2d`) and is superseded. The chain is complete and self-describing: every link carries both its timestamp and the id that replaced it, so the history of the line is readable from the table alone.

Episode-wide and database-wide, two approvals are in force, one per fixture episode — the same shape as at baseline:

```
cee9ba74 | episode addd05f8 | beat  1 | line_index 0 | 2026-12-07 21:38:23Z
d10b14ed | episode 8b9301a6 | beat 14 | line_index 5 | 2026-12-11 13:13:10Z
```

# §6. Effective audio equivalence after restoration (MEASURED)

`d10b14ed` was compared with `0174609b` field by field. Every value that decides what is heard is identical:

| Field | Identical? |
|---|---|
| `candidate_id` — Take A `86de74f7` | yes |
| `candidate_revision_id` — `037f0203`, trim 0–7980 | yes |
| `association_id` — `b1921791` | yes |
| `beat_number` 14, `line_index` 5, `occurrence` 1 | yes |
| `approved_context_hash` | yes |
| `approved_context` | yes |
| `pinned_script_revision`, `pinned_script_seq` | yes |
| `approved_by` | yes |

Only the row `id` and `approved_at` differ. **The same take, the same revision and the same trim are approved on that line as before the test, so playback of the line itself is unchanged.** This is an equivalence of effect, not a restoration of the row: §5 stands.

# §7. The stale `timeline_items.voice_approval_id` dependency (MEASURED)

Three foreign keys reference `line_voice_approvals(id)`, all `ON DELETE RESTRICT`:

```
line_voice_approvals.superseded_by      (self-reference; 2 rows, the chain in §5)
line_voice_reconfirmations.approval_id  (0 rows in the whole database)
timeline_items.voice_approval_id        (2 rows carry a value, of 4 timeline_items)
```

The third is the open consequence. Timeline item **`325a3c24`** — a **live** `dialogue_placement` on the fixture episode, `line_beat` 14, `line_index` 5, created 2026-12-10 17:25:40Z, never touched since — still names **`0174609b`**, the superseded original. Its `voice_association_id` (`b1921791`) is still correct, but the Episode Edit timeline resolves dialogue by **approval id**, not by association:

- `src/utils/editTimeline.js:161` — `const take = (edit.voiceTakes && edit.voiceTakes[item.voice_approval_id]) || null;`
- `src/utils/editTimeline.js:392` — *"Dialogue: only the named, current approval plays; nothing stands in for it."*
- `src/services/voiceStudioService.js:661` — a superseded approval evaluates to `state: 'superseded'`
- `src/services/voiceStudioService.js:77` — `const isPlayable = (state) => state === 'current';`

`src/services/episodeEditService.js:469` deliberately unions the approvals a placement *names* into `voiceTakesFor`, whatever their state, so the stale pin resolves to a take entry with `playable: false, state: 'superseded'` rather than vanishing. The consequences, by the code as installed:

1. **`mixPlan` skips the placement** (`src/utils/editTimeline.js:393`, `if (!playable(d)) continue;`). That line would be **silent** in a render or preview of this edit.
2. **`editFindings` emits a blocking finding** `dialogue_take_not_current` (`src/utils/editTimeline.js:543`–`:546`) carrying `approval_id: 0174609b` and `current_approval_id: d10b14ed`, so the editor names both the stale pin and its replacement.

The drift is therefore detected, blocking and fully diagnosable — it cannot silently ship — but the placement must be re-pointed before this edit renders. It is invisible today because `EPISODE_EDIT` is off (`src/routes/episodeEditRoutes.js:22`–`:25`, every route answers `404 EPISODE_EDIT_OFF`). **NOT PERFORMED** (§9.1).

No other column anywhere in the schema holds a raw approval id. A scan of `information_schema.columns` for names matching `%approval%` returned `line_voice_reconfirmations.approval_id` and `timeline_items.voice_approval_id` as the only uuid columns; the remaining matches (`assets.approval_status`, `episode_wardrobe.approval_status`, `thumbnail_compositions.approval_status`, `timeline_items.approval`, `data_correction_log.approval_ref`) are status or free-text columns, not references.

# §8. Restored gates and environment checks — and what was NOT restored (MEASURED)

**Restored and confirmed.** The gate was closed at 2026-12-11 13:24:56Z, verified `RESTORE-RESULT=DISABLED-CONFIRMED`:

```
commit   8bf181a94507e4f529b9fb171e1e5e6e55eb774f
dev.env  f4840e3b60bb419d8c1420c5ab010d0a11818138f4ab1e022e7cfd6e9db58612  (byte-identical to the baseline)
         diff against the pre-test backup: CLEAN;  VOICE_STUDIO occurrences in file: 0
app.env  8083256607b482b0f2b59eaf0c2c64a906cf81efa03ea9913f4b24494ae2dd33  (unchanged, this session and all prior windows)
gates    VOICE_STUDIO · VOICE_FROM_FOOTAGE · EPISODE_EDIT  all 404
         (VOICE_STUDIO_OFF / VOICE_FROM_FOOTAGE_OFF / EPISODE_EDIT_OFF), on the API and the public site
health   healthy · connected · environment production
port     :3002 loopback only
pm2      live and saved process list = episode-api + episode-worker;  voiceFootageWorker NOT present
backups  9 × dev.env.pre-d5b-*  retained
```

No worker was started. No IAM, credential, schema, infrastructure or production change was made. The migration ledger is unchanged at **418** applied.

**NOT restored.** The database was **not** returned to its pre-test state, and this record does not claim that it was. All 461 `created_at`/`updated_at` columns in the public schema were swept for rows written after the 12:40Z pre-test baseline. The complete set of changes is:

```
line_voice_candidate_revisions  created_at  4    (Take B revs 4–7)
line_voice_candidate_revisions  updated_at  4
line_voice_approvals            created_at  2    (93bf6520, d10b14ed)
line_voice_approvals            updated_at  3    (those two, plus 0174609b's supersede stamp)
```

Nothing else in the database was written. Standing differences from the pre-test state are therefore:

1. four additional Take B revisions (rev 4–7) that did not exist before;
2. two additional approval rows (`93bf6520`, `d10b14ed`);
3. the original approval `0174609b` superseded rather than in force;
4. the live dialogue placement `325a3c24` still naming the superseded `0174609b` (§7).

Table counts: sources 2, candidates 4, associations 4, revisions 15, approvals 4, reconfirmations 0. No soft-delete, revocation or invalidation anywhere in the voice tables (all seven counts zero). Source `2a25e82c` is untouched — `updated_at` still 2026-12-10 14:08:39Z, sha16 `1def8f4bd0f08ddc`.

# §9. Remaining remediation requirements (OWED)

1. **Re-point dialogue placement `325a3c24` from `0174609b` to `d10b14ed`.** Required before the fixture episode's edit can render or preview that line (§7). A read-only review of the supported path and of a narrowly scoped SQL alternative was carried out on Evoni's instruction of 2026-12-11 and reported to her for review; **no correction was performed, and none is authorized by this record.** The preconditions the supported path enforces were verified read-only and all hold: `037f0203` is Take A's latest live revision (6 of 6); association `b1921791` is in force at beat 14 / `line_index` 5 / occurrence 1; candidate `86de74f7` is live; exactly one live dialogue placement occupies that line; `episode_edit_state.edit_revision` is **8**; **no `edit_versions` snapshot exists for this episode (0 rows)**, so there is no stored version to restore to.
2. **Non-ADMIN rejection of Voice Studio routes remains CI-only.** Carried forward unchanged from `VoiceStudio_Phase1C_ReadinessVerification_Record_2026-12-07.md` §3a. D5b did not exercise it live either. **NOT TESTED.**
3. **Phase 1C fixture residue persists** — episode `addd05f8`, source `2f7450bb` — as recorded in that record's §9. No cleanup was performed.
4. **One copy correction in `frontend/src/components/VoiceStudio/LineDetail.jsx` is owed and is tracked separately**, on Evoni's instruction of 2026-12-11 that it not be bundled into this documentation change. The sentence concerned describes when the whole-source notice clears; D5b showed the described behaviour and the actual behaviour differ (behaviours 3, 4 and 5 of §2). **No application code is changed by this record.**

# §10. Boundary (RULED)

This record is documentation only. It records what was measured and observed, and the deviation that occurred. It creates no policy, governance or architectural decision, and it supersedes nothing.

It is **not** an authorization to: write to any database, including the re-point in §9.1; alter, revoke, delete or recreate any approval; open `VOICE_STUDIO`, `VOICE_FROM_FOOTAGE`, `EPISODE_EDIT` or any other feature gate; start any worker; deploy to development or production; change IAM, credentials, schema or infrastructure; create any new subsystem, endpoint, service or approval mechanism; or merge the pull request that carries this file.

**D5b behaviour verification: PASSED (seven of seven).**
**Timeline re-point (§9.1): OWED, NOT PERFORMED.**
**Database writes · feature activation · deployment: NOT AUTHORIZED.**
