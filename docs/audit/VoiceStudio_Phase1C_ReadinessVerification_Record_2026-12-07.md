| **PRIME STUDIOS** **VOICE STUDIO — PHASE 1C READINESS VERIFICATION, STAGE A AND STAGE B WINDOWS 1–4 (CONSOLIDATED RECORD)** *Stage A switched the development Voice Studio gate on and restored it. Four Stage B functional windows ran against the development box; each stopped at the first unexpected result and each restored the disabled flag, confirmed. All four stops were defects in the test fixture, not in the application: an incomplete script-save request, a speaker label the script parser does not accept, camelCase request fields where the routes read snake_case, and an omitted mandatory `expected_approval_id`. ADMIN authorization is verified live; non-ADMIN rejection is verified in CI and is **NOT TESTED** live. The multipart upload, the content-addressed S3 key and identical-byte source deduplication are verified live. Signed-playback and render-manifest runtime verification are **NOT TESTED**. The successful `/resolve` path is **NOT TESTED**. Phase 1C remains NO-GO.* |
| --- |

**Document version**

v1.0. This is an additive consolidated record, written as a new file because the register is append-only. **Mints nothing.**
- The FD tail, XK tail and PE tail are unchanged. Re-derived at the basis, not carried:
  - `grep -rhoE 'FD-[0-9]+' docs/audit/ | sort -t- -k2 -n | tail -1` → `FD-70`; `grep -roE 'FD-70' docs/audit/ | wc -l` → `202`
  - `grep -rhoE 'XK-[0-9]+' docs/audit/ | sort -t- -k2 -n | tail -1` → `XK-4`
  - `grep -rhoE 'PE-[0-9]+' docs/audit/ | sort -t- -k2 -n | tail -1` → `PE-69`
- No earlier register file is edited, and no banner is added to one.
- This is the first register file naming Voice Studio: at the basis, `grep -rl "VOICE_STUDIO\|Voice Studio\|Voice Identity" docs/audit/` returns nothing.

**Basis:** `origin/main` at `db4c94ff2697ebc7913a1263932b6dc535912a09` (2026-12-07).

**Installed development application revision:** `5cb756789dad23383dd8001dc4ec8132340bd0b2`. **Every `file:line` in this document is read at that revision, which is NOT the basis and NOT any commit listed in §8.** It was confirmed unchanged by the read-only pre-flight before each of the four windows, and after the fourth.

**Author:** Claude, with Evoni (JustAWomanInHerPrime), Prime Studios.

**Status:** consolidated documentation-only record, on Evoni's authorizations of 2026-12-07 (the v4, v5, v6 and v7-review authorizations, and the register-amendment instruction of the same date). It records what was observed. It is **not** an authorization to deploy, to merge, or to open another testing window, and it does not lift Phase 1C's NO-GO.

**Standings used:** MEASURED (every window result below is a pasted console observation from Evoni's session, and every `file:line` is a read at the installed revision); RULED (§2, §9); **NOT TESTED** (§6, used only where the thing was not observed at all).

**Production:** untouched throughout. Every action in this record was against the development instance `i-016395bb5f7a51a0b`.

---

# §1. The gate, as installed (MEASURED)

`src/routes/voiceStudioRoutes.js:53` reads the flag:

```js
const enabled = () => String(process.env.VOICE_STUDIO || '').toLowerCase() === 'on';
```

`:54-57` refuses every route before authentication when it is off:

```js
router.use((req, res, next) => {
  if (enabled()) return next();
  return res.status(404).json({ success: false, error: 'Voice Studio is not switched on', code: 'VOICE_STUDIO_OFF' });
});
```

`:51` is the write guard, applied to every route except one: `const admin = [requireAuth, authorize(['ADMIN'])];`. `GET /status` (`:111`) is `requireAuth` only, by design.

Two properties of this follow and matter to §3: the gate answers `404`, not `403`, so a disabled Voice Studio is indistinguishable from a missing route; and because the gate runs **before** `requireAuth`, a disabled gate cannot be probed for authorization behaviour at all.

# §2. Scope of what was authorized (RULED)

Each window was authorized separately by Evoni, naming an exact commit and both the LF and Windows CRLF SHA-256 of the script. Each carried the same standing terms, which held in every window:

1. Mandatory read-only pre-flight before the flag was touched: script hash, PowerShell 5.1 parser result, local WAV, installed revision, flag state, generation-worker state, fixture uniqueness.
2. Reuse of the existing synthetic fixtures; no duplicates.
3. Fail-closed execution: stop at the first unexpected result; no automatic retry of a failed write.
4. Restoration on completion **or** failure, verified, and reported prominently if unconfirmed.
5. No production change, IAM change, Cognito change, migration, new endpoint, new worker, ElevenLabs request, hard delete or S3 delete.
6. "Only one new execution window is authorized."

Phase 1C remained NO-GO throughout, by her instruction in every authorization.

# §3. Stage A — activation and restoration (MEASURED)

Stage A switched `VOICE_STUDIO=on` on the development box through SSM, confirmed the gate opened, and restored the disabled flag.

- Activation and restoration both succeeded.
- **ADMIN authentication verified live.** An ADMIN token reached the studio routes while the flag was on.
- **Restoration confirmed:** the gate returned to `404` with `code: VOICE_STUDIO_OFF`.

## §3a. Non-ADMIN rejection — CI only (MEASURED in CI; **NOT TESTED** live)

Non-ADMIN rejection is covered in CI by `tests/integration/voiceStudio.integration.test.js`, named test at `:944` ("admins only (2026-10-28, 2026-11-16): every studio read and /playable is ADMIN; only /status answers any signed-in user"), with assertions including `:215` and `:220` (`403` on a read and a write), `:864` and `:867` (`403` for a viewer and a refused request), `:929` (`403` on `/playable` for a non-admin, per Evoni 2026-11-16) and `:859` (`401` on unsigned `/status`).

**It was NOT TESTED live, in any window.** No non-ADMIN token was ever sent to the development box. The reason is §1: the gate answers before `requireAuth`, so the probe is only meaningful while the flag is on, and no window spent any of its enabled time on it. CI coverage is not a live observation and is not recorded as one here.

# §4. Stage B — the four windows (MEASURED)

Each row is a pasted console observation from Evoni's session. **All four stops were fixture defects.** §5 states that distinction formally.

| Window | Script | Reached | Stopped at | Observed | Cause |
|---|---|---|---|---|---|
| 1 | v3 | B3 | B4 script save | `HTTP 409`, code not recovered | **Fixture.** The request omitted `script_revision`. |
| 2 | v4 | B4 | B5 studio read | `no spoken non-Prime line in the usable beat` | **Fixture.** Speaker label `D5BTESTER` contains a digit. |
| 3 | v5 | B6 | B7 candidate create | `HTTP 404 code=NOT_FOUND`, `Source not found` | **Fixture.** camelCase body fields. |
| 4 | v8 | B8 | B9 approve | `HTTP 400 code=EXPECTED_APPROVAL_REQUIRED` | **Fixture.** Mandatory `expected_approval_id` omitted. |

v6 (`c8472dcff`) and v7 (`623f9d99e`) were built and superseded before execution and **were never run**: v6's contract mismatches were found by the read-only review Evoni's v6 item 7 required, and v7's B11 fail-closed defect was found by her own review of the file. v9 (`9cfc7a203`) has **not been run**.

## §4a. Window 1 (v3) — `SCRIPT_REVISION_REQUIRED`

The fixture's `PUT /episodes/:id` carried `script_content` and no `script_revision`. `src/controllers/episodeController.js:581` and `:717` call the script save with `requireRevision: true`, and `src/services/scriptSave.js:185` refuses:

```js
if (!isRevision(revision)) refuse(409, 'SCRIPT_REVISION_REQUIRED', MESSAGES.revisionRequired, { current_revision: current });
```

The application behaved exactly as the A1c revision contract specifies. A second, separate fixture defect was exposed in the same stop: the script's error handler recovered no response body, because Windows PowerShell 5.1's `Invoke-RestMethod` has already read and closed the error stream, so the body must be taken from `$_.ErrorDetails.Message`. That is why the console printed `code=` empty. Both were corrected in v4.

## §4b. Window 2 (v4) — unrecognized speaker

The fixture's speaker label was `D5BTESTER`. `src/utils/scriptSpeaker.js:32`:

```js
const SPEAKER_LINE = /^(Me|Prime|Lala|Kelli|Guest|\p{Lu}[\p{L}'’.-]*(?: \p{Lu}[\p{L}'’.-]*)?)\s*(\([^)]*\))?\s*:\s*(.*)$/u;
```

One or two capitalised words of **letters only**. A digit is not `\p{L}`, so `D5BTESTER` did not match, `speaker_key` was null, and the line was not spoken. Measured against the installed parser: `D5BTESTER -> key=null`, `DEVTESTER -> key="devtester"`. The parser behaved as specified. Corrected in v5 by renaming the synthetic speaker to `DEVTESTER`.

## §4c. Window 3 (v5) — camelCase request fields

The fixture sent `sourceAssetId`. `src/routes/voiceStudioRoutes.js:143-146` reads snake_case from the body and converts:

```js
episodeId: req.params.episodeId, sourceAssetId: req.body?.source_asset_id, label: req.body?.label || null,
```

`source_asset_id` was therefore `undefined`, and the service refused `404 NOT_FOUND` "Source not found". The application behaved as specified. Corrected in v6 across every Voice Studio body.

**This window produced the first live verification of the media path** — recorded in §4e, because it survived the stop.

## §4d. Window 4 (v8) — `EXPECTED_APPROVAL_REQUIRED`

B7 (candidate) and B8 (association) succeeded for the first time. B9 stopped. `src/services/voiceStudioService.js:670-671`:

```js
function readExpected(value) {
  if (value === undefined) fail(400, 'EXPECTED_APPROVAL_REQUIRED', 'Say which approval this line had when the page read it (expected_approval_id, or null for none)');
```

`readExpected` is called at `:727` (`approve`) and `:783` (`resolveApproval`). The field is **mandatory**; an explicit `null` is accepted and is the correct value at a line that has never been approved. The fixture omitted it. The application behaved as specified: this is its optimistic-concurrency guard refusing a request that did not state what the caller believed it was overwriting.

## §4e. What Stage B did verify live (MEASURED)

| Verified | Evidence |
|---|---|
| Multipart upload through `POST /:episodeId/sources` | window 3 and window 4: `ok: B6 upload, key matches local sha256` |
| Content-addressed S3 key | `src/services/voiceStudioService.js:334` builds `episodes/${episodeId}/voice/sources/${sha}${ext}`; the returned key matched the locally computed SHA-256 of the WAV |
| S3 object integrity | extended pre-flight before window 4: `F6 object as expected: yes`, `F6 sha256 as expected: yes` |
| **Identical-byte source deduplication**, `existed: true` | window 4 returned `existed: True` on re-upload of the same bytes. `:337` — `if (existing) return { source: existing, existed: true };` — so no second source row and no second S3 object were created. Confirmed by pre-flight: `F6 active sources here: 1`, `F6 rows sharing it: 1` |
| Candidate creation | window 4: candidate `2996a442-bee3-4ac0-b7a4-74ff84277887` |
| Association | window 4: association `7d6125f8-9a6d-436a-88ab-a9468ee80cb9` |
| Script save under the revision contract | windows 2–4: `ok: B4 script saved`, against revision `sr1-5e9cd029b5362f7c8e3f3794d84e6c310b86394f` |
| Script parsing to one usable beat and one spoken line | windows 3–4: `ok: B5 studio read` |

# §5. Fixture defects are not application defects (the distinction, stated)

**Every one of the four stops was a defect in the test fixture.** None of the four is an application defect, a regression, or a finding against Voice Studio.

The four are not alike, and the difference must not be blurred. **Three were application-side refusals; one was a refusal by the test harness itself.**

| Window | Who refused | What was observed |
|---|---|---|
| 1 (v3), §4a | **the application** | `409 SCRIPT_REVISION_REQUIRED` from `scriptSave.js:185` |
| 3 (v5), §4c | **the application** | `404 NOT_FOUND` after `voiceStudioRoutes.js:144` read an absent `source_asset_id` |
| 4 (v8), §4d | **the application** | `400 EXPECTED_APPROVAL_REQUIRED` from `voiceStudioService.js:671` |
| 2 (v4), §4b | **the test harness** | no HTTP refusal. `GET /:episodeId/studio` **succeeded**; the script's own assertion then stopped the run with `no spoken non-Prime line in the usable beat` |

In window 2 the application returned a well-formed studio view and refused nothing. The script parser correctly declined to treat `D5BTESTER` as a speaker (§4b), which is parser behaviour working as specified, but it is **not** a refusal, a status code, or an enforced contract — the stop came from the fixture's own validation of a response it had received successfully.

Stated positively, and keeping that line intact:

- **All four windows demonstrated fail-closed execution and guaranteed restoration** (§7). In every one, the first unexpected result stopped the sequence, nothing was retried, and the gate was restored and verified.
- **Three of the four — windows 1, 3 and 4 — additionally demonstrated application-side refusal and contract enforcement**, each with the documented status and code at the line of installed code cited above.
- **Window 2 demonstrated neither application-side refusal nor contract enforcement.** It demonstrated the harness stopping itself, which is worth having, and nothing more.

So: the fixture was wrong four times; the application caught it three times, and the harness caught itself once.

The common cause of all four was the same working error on the author's part: asserting a contract from memory rather than reading it at the installed revision. The correction, from the v6 item-7 review onward, was to read first; that is what caught v6's three mismatches and v7's fail-closed defect before they ever ran. It was also incomplete the first time it was applied: the item-7 review enumerated **return shapes** and not **required request fields**, which is precisely how §4d's defect survived into a live window. A full required-field enumeration of every remaining call was done after window 4.

**No application code was changed by any of this work.** Only the test script under `scripts/d5b/` changed between windows.

# §6. NOT TESTED (stated as such, not implied)

| Item | Status | Why |
|---|---|---|
| Signed playback — retrieval of the audio bytes through a signed URL | **NOT TESTED** | No window reached B10. `src/services/rawClipMedia.js:73` sets `SIGNED_URL_SECONDS = 15 * 60`, so the expected `X-Amz-Expires=900` is a **read of the code, not an observation**. |
| Render-manifest contract — `/playable` preserving `s3_key` | **NOT TESTED** | Not reached. The contract is read at `voiceStudioService.js:925-932` (preserved, with its `frontend/src/lib/editTimeline.js:395` citation) and `:1057` (`listTakes` strips it). Read, not exercised. |
| Editor contract — `/takes` omitting `s3_key` | **NOT TESTED** | Not reached. Same reads as above. |
| Successful `/resolve` | **NOT TESTED** | Unreachable by this fixture **by design**, not by accident. `voiceStudioService.js:799` refuses unless the approval's state is `moved` or `ambiguous`; a freshly approved bound take is `current` (`:77`, `isPlayable = (state) => state === 'current'`). The success path needs a line that moved or became ambiguous after approval, which this fixture does not create. |
| `/resolve` refusing `409 NOT_MOVED` (the negative control) | **NOT TESTED** | Not reached. v8 added a terminating failure for any other response, on Evoni's v7-review instruction, so that a refusal can never be recorded as verified unless its status **and** code were observed. |
| Non-ADMIN rejection, live | **NOT TESTED** | §3a. Verified in CI only. |
| Approval creation | **NOT TESTED** | Window 4 stopped at B9. No approval row was ever created, in any window. |

# §7. Restoration — four for four (MEASURED)

Every window restored the disabled flag, and each reported it:

| Window | Result | Verification |
|---|---|---|
| 1 (v3) | `RESTORE-RESULT=DISABLED-CONFIRMED` | gate `404 VOICE_STUDIO_OFF`, health good, worker disabled |
| 2 (v4) | `RESTORE-RESULT=DISABLED-CONFIRMED` | as above |
| 3 (v5) | `RESTORE-RESULT=DISABLED-CONFIRMED` | as above |
| 4 (v8) | `RESTORE-RESULT=DISABLED-CONFIRMED` | as above; `episode-api` restarted to r24 |

In all four, `app.env` was byte-identical before and after at SHA-256 `8083256607b482b0f2b59eaf0c2c64a906cf81efa03ea9913f4b24494ae2dd33`; `dev.env` diffed clean against its backup; the gate answered `404` with `code: VOICE_STUDIO_OFF`; `episode-worker` was online; and **no `episode-voice-worker` existed at any point** — the generation worker was never started, in any window.

**Documented limitation, not a gap:** restoration runs in a PowerShell `finally{}` block, which does not run if the process is killed outright (Ctrl+C at a prompt, closing the console, `Stop-Process`, power loss). The 90-minute notification-only check-in exists for that case. This is recorded in the script header from v3 onward, at Evoni's instruction.

# §8. Commits — kept separate from the installed revision

**The installed development application revision is `5cb756789dad23383dd8001dc4ec8132340bd0b2` and appears in no list below.** It did not change during any window. None of the commits below is deployed, and none contains application code.

Script and documentation commits, on branch `claude/voice-identity-phase1-release-readiness`:

| Script | Commit | LF SHA-256 | Windows CRLF SHA-256 | Executed |
|---|---|---|---|---|
| `StageB-v3.ps1` | `421697303` | `f0524ae4c1916791eddcf5b06ebcb7b28f3abd252c8d5bdb2ab70c8d20fd5874` | `cc494e7004a43ed44f7949c240bf8954c712766a92e42a1747e6e96173f486ce` | yes (window 1) |
| `StageB-v4.ps1` | `cbfb55595` | `d8f762b4a15e62e480148ee3d28ceccf9972c99e3a2c0c1a60317a5ba5d9d530` | `2ed4d77dbb1ccb311255866ba2cc5b7ec29f6ab386c90a2305465800c7d25b6c` | yes (window 2) |
| `StageB-v5.ps1` | `afbc5553f` | `5df856aa694540cf4ee4807563b405c81aeacc4cff22e04875bb58e85fab5eed` | `1f025b9f21d03a5086e73b635eb99d5ff6390b3aaf36c35b22dd7e268ed00461` | yes (window 3) |
| `StageB-v6.ps1` | `c8472dcff` | `255340d76c49f5076e768427bb87dadc72729b17e6c7efaa7b852495b96a1a5c` | `9d65fed763c6455c84302598979de0ebdaebf51771dde6ddfb122845db6c0d26` | **no** |
| `StageB-v7.ps1` | `623f9d99e` | `f9915177…` | `ca024945…` | **no** |
| `StageB-v8.ps1` | `aa7fde793` | `079c55e06835ed393054c142eead1cf57572a682185580cd983688ca7b41cae6` | `3029f31a36345c635c7a5869f229fab09f06473f565e16c603f31f32940b8fd9` | yes (window 4) |
| `StageB-v9.ps1` | `9cfc7a203` | `e4bc6d407d095ca12b43352ae7ec6f4eeed8aad711dc5e5d6a29910c00aee3c9` | `47da73f7eed1fc43998735b7abd988bb8ba317236652f6fc25297ea6c6d019a4` | **no** |

Supporting scripts, all read-only or restore-only, each verified by hash before it was sent:

| File | SHA-256 | Role |
|---|---|---|
| `scripts/d5b/parse-check.ps1` | `70d60849908d89d9bea85b47686680d4bee63f16e18d8727eefa7f457172b6e0` | PowerShell 5.1 parser check. Builds an AST via `[System.Management.Automation.Language.Parser]::ParseFile`; **executes nothing**. |
| `scripts/d5b/fixtures.sh` | `73731d0493f5ce112a51deb926a8790590bb9abc157b2671c6c1715b4d509999` | SELECT-only fixture pre-flight. Zero write verbs. |
| `postdeploy.sh` | `f0519be22282ba3dbcf64a96f4a10f19719861fabfdd42171b36316662c8a675` | Existing health read, unchanged. |

v9's parser result, measured by Evoni on Windows PowerShell 5.1.26100.9818: `sha256 : 47da73f7eed1fc43998735b7abd988bb8ba317236652f6fc25297ea6c6d019a4`, `tokens : 3882`, `errors : 0`, `PARSE: OK`, no PS7-only syntax, no PS6+ parameters.

Every hash difference reported during this work was reproduced exactly by LF→CRLF conversion (one byte per line) and was never a content difference.

# §9. Fixture residue, as it stands (MEASURED)

Created by this work on the development database, all soft-deletable and none cleaned up, because no window reached its cleanup phase:

| Table | Row |
|---|---|
| `shows` | `7ddd08ce-d21b-410b-af63-f00c63b4c991` |
| `episodes` | `addd05f8-0b80-43a9-a242-d6bcd9522154` |
| `voice_source_assets` | `2f7450bb-b051-4fd0-95c8-c130b9facf15` |
| `line_voice_candidates` | `2996a442-bee3-4ac0-b7a4-74ff84277887` |
| `line_voice_candidate_revisions` | `a79f23d6-0177-4f79-b34f-8bd2ce394d2a` |
| `line_voice_associations` | `7d6125f8-9a6d-436a-88ab-a9468ee80cb9` |
| `line_voice_approvals` | **none** — no approval was ever created |

One S3 object exists under the fixture episode's prefix, at the content-addressed key `episodes/addd05f8-0b80-43a9-a242-d6bcd9522154/voice/sources/<sha256>.wav`, whose name is the SHA-256 of the synthetic WAV (264678 bytes). **It is retained indefinitely under the current cleanup policy**, which deletes no S3 object: the windows' cleanup phase soft-deletes database rows only (the three deletes verified soft in the last paragraph of this section), and deleting an S3 object is in any case a gated irreversible action under F-Tools-5 requiring Evoni's explicit yes for that one action. Content-addressing also makes this key the deduplication key, so removing it would undo the property verified in §4e. It was never deleted, no deletion is proposed here, and nothing in this record makes it undeletable — it persists because no policy removes it, not because it cannot be removed.

One backup file remains on the development box: `~/.config/episode-dev/dev.env.pre-d5b-stageA`. It is harmless and removable on Evoni's word.

Three cleanup deletes were verified read-only as **soft** before any window could reach them, so that the cleanup phase holds no gated action: `Show` is `paranoid: true` (`src/models/Show.js:144`), so `show.destroy()` sets `deleted_at`; `deleteEpisode` calls `episode.softDelete` with no `?hard=true`; and `removeCandidate` is an `UPDATE line_voice_candidates SET deleted_at = NOW()`.

# §10. What this record does not say

- It does not say signed playback works. §6.
- It does not say the editor or render-manifest contracts were exercised. §6.
- It does not say non-ADMIN rejection was observed on the development box. §3a.
- It does not say any approval was created. §6.
- It does not describe any of the four stops as an application defect. §5.
- It does not authorize a fifth window, a merge, or a deploy. Phase 1C remains **NO-GO**.
