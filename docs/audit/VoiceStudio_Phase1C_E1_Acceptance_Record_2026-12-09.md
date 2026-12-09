| **PRIME STUDIOS** **VOICE STUDIO — PHASE 1C, E1 FINAL ACCEPTANCE (PROMOTION OF THE DRAFT §48 RESULTS)** *The seventh E1 window ran against the development box on 2026-12-09 with `E1-window-v11.ps1` and completed every step. One 3000 ms scene clip was placed on beat 1 by a single authorized `POST`; `edit_revision` advanced 1 → 2; the approved dialogue placement was re-asserted unchanged on all seven fields; the server mix went from an empty dialogue list to `duration_ms 3000` with exactly one dialogue event spanning 0–3000 ms; and the operator heard **"Testing media delivery."** in the existing Episode Editor on the first play, with no reload. Both feature gates were restored and confirmed disabled unauthenticated **and** as ADMIN; `dev.env` is byte-identical to the baseline; `app.env` is unchanged; all execution guards are disarmed. **Evoni formally ACCEPTED Phase 1C E1 as PASSED on 2026-12-09 and lifted the E1 NO-GO. E1 status: GO — VALIDATED. Broader Phase 1C rollout: NOT AUTHORIZED.*** |
| --- |

**Document version**

v1.0. This is an **additive record**, written as a new file because the register is append-only. It amends nothing in place: the consolidated record `docs/audit/VoiceStudio_Phase1C_ReadinessVerification_Record_2026-12-07.md` (merged at `f2e8de34d4e8700648ac10294a208eb4b59f0fe6`, PR #4022) and the fifth-window amendment `docs/audit/VoiceStudio_Phase1C_StageB_Window5_Amendment_2026-12-07.md` (merged at `836ee83d5`, PR #4023) are **not edited and carry no banner**. **Mints nothing.**
- The FD tail, XK tail and PE tail are unchanged. Re-derived at this basis, not carried:
  - `grep -rhoE 'FD-[0-9]+' docs/audit/ | sort -t- -k2 -n | tail -1` → `FD-70`; `grep -roE 'FD-70' docs/audit/ | wc -l` → `206`, re-derived **before this file was added**. The grep and its echoed result on this line are themselves two literal occurrences, so the same command re-run once this file has landed reads `208`. The tail is unchanged either way; the count is stated so the difference is explained rather than read as a new finding.
  - `grep -rhoE 'XK-[0-9]+' docs/audit/ | sort -t- -k2 -n | tail -1` → `XK-4`
  - `grep -rhoE 'PE-[0-9]+' docs/audit/ | sort -t- -k2 -n | tail -1` → `PE-69`

**Basis:** `origin/main` at `9277efcac167214309a1be05b3486272a8781ecc` (committed 2026-12-08 00:40 UTC, authored 2026-12-07).

**Installed development application revision:** `5cb756789dad23383dd8001dc4ec8132340bd0b2` — unchanged from the consolidated record, and confirmed unchanged **three times during this window**: by the read-only preflight (`HEAD:`), by the enable payload's `A1` pre-state (`installed:`), and by restoration's `R1` pre-state (`installed:`). **Every `file:line` below is read at that revision, which is NOT the basis and NOT any commit listed in §10.**

**Author:** Claude, with Evoni (JustAWomanInHerPrime), Prime Studios.

**Status:** additive documentation-only record, promoted on Evoni's **"Phase 1C E1 Final Acceptance"** instruction of 2026-12-09. It records what was observed and the acceptance she declared on it. It is **not** an authorization to deploy, to merge application code, to run cleanup, to open an eighth window, to execute E2, or to begin broader Phase 1C rollout. §9 states that boundary.

**Standings used:** MEASURED (every result below is a pasted console observation from Evoni's session); ACCEPTED (§1, Evoni's own words); RULED (§8, §9); **NOT TESTED**; **NOT PERFORMED**.

**Production:** untouched throughout. Every action in this window was against the development instance `i-016395bb5f7a51a0b` in `us-east-1`, by `arn:aws:iam::637423256673:user/evoni-admin`.

**Artifact:** `scripts/d5b/E1-window-v11.ps1`, armed at commit `a70ce2a66`, verified before execution by a real Windows PowerShell 5.1 parse (`host : PowerShell 5.1.26100.10248`, `tokens : 15917`, `errors : 0`, `PARSE: OK`, `PS7-ONLY SYNTAX: none found`) and by SHA-256 against the checked-out file (`147FAC63ED0DABF35D42F86E53F24EF20E4813B5B9EFAE59BF5E2DAAD23AFCF8`, the CRLF form of the committed LF artifact `2215815B5CBCBC3580027FEFAFEB67E3400EA4BCBEBE90E72C3C85283B119AA0`). The parse check and the hash were printed by the **same** invocation, so the file that parsed is the file that ran. Disarmed afterwards at `514e09462` (LF `aaef1cad199f4a6cb73ca5e11d0cbefad033ad62d6fe10b947adfcfee837ba0e`, CRLF `B18CC21E16CB29C764CCA80DE9D48682D6C90972C54E3CC2173341404492DBAD`).

---

# §1. The acceptance (ACCEPTED)

Evoni, **"Prime Studios — Phase 1C E1 Final Acceptance"**, 2026-12-09, in her own words:

> I formally ACCEPT Phase 1C E1 as PASSED.
> The previous E1 NO-GO restriction is lifted based on:
>
> * One approved synthetic dialogue placement.
> * One 3000ms scene clip.
> * Edit revision 1 → 2.
> * One dialogue event covering 0–3000ms.
> * Audible playback of "Testing media delivery." in the existing Episode Editor.
> * Independent restoration verification.
> * Both feature gates disabled after testing.
> * All execution guards disarmed.

Each of those eight items is evidenced below: §2 (placement and clip), §2 (`edit_revision`), §4 (the dialogue event), §4a (audible playback), §6 and §7 (restoration and gates), §8d (guards disarmed).

---

# §2. The one authorized write (MEASURED)

| Assertion | Outcome | Evidence |
| --- | --- | --- |
| exactly one write issued | **PASS** | `writes used=1 of 1`; the script's interlock permits one `POST` to one literal path and spends the budget *before* the request is sent |
| HTTP | **PASS** | `HTTP : 200 code=(2xx) ambiguous=False` |
| scene clip created | **PASS** | `scene_clip_id 8fd5401b-a118-4a5c-a4c1-05bb8e7e1012` |
| `edit_revision` | **PASS** | `1 -> 2  delta=1` |
| clip shape, read back from the server | **PASS** | `beat=1 pos=0 kind=angle_still src=5c4a661f-5aea-4c72-8c7a-0d0c5f21cb0d dur=3000 in= out=` |
| no source range on an `angle_still` | **PASS** | `source_in_ms` and `source_out_ms` both null; sending either is refused 400 `BAD_RANGE` (`episodeEditService.js:733-735`) |
| the approved placement unchanged | **PASS** | `f56e0518-9d86-40a1-8239-e3509dbe08fb` — id, `voice_approval_id`, `voice_association_id`, `line_beat`, `line_index`, `anchor_kind`, `anchor_beat`, `offset_ms` all re-asserted against literals |
| single-write verdict | **PASS** | `confirmed -- exactly one scene clip, the one placement intact, and one revision` |

**The payload, exactly as sent:**

```
beat_number=1  source_kind=angle_still  source_id=5c4a661f-5aea-4c72-8c7a-0d0c5f21cb0d
duration_ms=3000  edit_revision=1
source_in_ms / source_out_ms / position / index ABSENT by design; no If-Match header
```

`edit_revision` was read **immediately before** the write (`edit_revision now : 1 (A2 read 1)`) and sent **in the JSON body**, where `base(req)` reads it (`episodeEditRoutes.js:95`) and `revisionOf` validates it (`episodeEditService.js:183-188`). **There is no `If-Match` header anywhere in this codebase**; any earlier draft text describing one is superseded. `position` was omitted and resolved to `0` by `COALESCE(max(position)+1, 0)` on a beat with no clips (`episodeEditService.js:762-765`), as measured.

---

# §3. Why the clip was the fix, and the findings either side of it (MEASURED)

The dialogue placement has existed since `2026-12-08 23:06:53` and was **silent**. The cause is one rule in the deployed code: `mixPlan` cuts every event to `[0, timeline.duration]` (`src/utils/editTimeline.js:351-363`), and `beatTimeline` takes a beat's length from the sum of its clips' durations (`:87-108`). With no scene clip the edit had **no length**, so the dialogue event was trimmed to nothing. The Editor's play control is a no-op in the same state (`frontend/src/components/EpisodeEditor/usePreviewPlayback.js:150`, `if (!(latest.current.duration > 0)) return;`).

The server confirmed that diagnosis before the write, rather than it being inferred:

```
dialogue_beyond_edit : from_ms=0 to_ms=3000 edit_ms=0
```

`edit_ms 0` is the edit's own measured duration.

| Finding | Before the write | After the write |
| --- | --- | --- |
| `scene_missing` | **14** — one per beat | **13** — beat 1 cleared |
| `dialogue_beyond_edit` (blocking) | **1**, `from_ms 0`, `to_ms 3000`, `edit_ms 0` | **0** |
| `prime_footage_missing` (blocking) | 0 | **1**, beat 1 — see §8c |
| `dialogue_outside_beat` (warning) | **1** | **0** |
| **counts** | **blocking 15 / warning 1** | **blocking 14 / warning 0** |

`dialogue_outside_beat` cleared without being targeted, because the 3000 ms clip makes beat 1 exactly as long as the dialogue: `d.end 3000 > beat.end 3000` is false.

---

# §4. The playback mix (MEASURED)

**PASS.**

```
duration_ms          : 3000
dialogue events      : 1   commentary: 0   audio: 0
  dialogue f56e0518-9d86-40a1-8239-e3509dbe08fb 0-3000ms source 0-3000ms approval=cee9ba74-...
```

`GET /episodes/:ep/edit/mix` reports the edit's duration as **3000 ms** and carries **exactly one** dialogue event, naming the approved placement and the approved approval, spanning the whole timeline on both clocks. This is the server stating that the sound exists; it is the measurement that was empty before the write.

## §4a. Audible playback in the existing Episode Editor (MEASURED)

**PASS.** The operator opened a new tab in the same authenticated ADMIN browser profile, went to `https://dev.primepisodes.com/episodes/addd05f8-0b80-43a9-a242-d6bcd9522154/editor`, and reported, in order:

| Question | Answer |
| --- | --- |
| Did the **Editor** load (timeline and left media panel on screen)? | **y** |
| When you pressed play, did the **PLAYHEAD advance** along the timeline? | **y** |
| Was **"Testing media delivery."** AUDIBLE during those three seconds? | **y** — audible on the **first play**, no reload needed |
| For the record only: was the picture blank or black? | **y** — see §8a |

The transport question is asked **before** the audio question by design, so "the playhead did not move" and "the playhead moved but nothing was heard" are recorded as different symptoms and are never conflated. Both were affirmative, so neither failure path was taken.

This is the first audible playback in the programme. The consolidated record carries editor playback as **NOT TESTED**; the fourth, fifth and sixth windows all ended before it. It is now **MEASURED**.

---

# §5. The state the window found, and the gates it opened (MEASURED)

| Item | Observed at preflight |
| --- | --- |
| installed revision | `5cb756789dad23383dd8001dc4ec8132340bd0b2` |
| `/health` | `200 healthy connected`; bound `127.0.0.1:3002` |
| pm2 | `episode-api` online, restarts **41**; `episode-worker` online, restarts **1**; voice worker online **0** |
| `dev.env` | 19 lines, `ubuntu:ubuntu|600`, fingerprint `f4840e3b60bb419d8c1420c5ab010d0a11818138f4ab1e022e7cfd6e9db58612` |
| `app.env` | both gate flags absent; sha256 `8083256607b482b0f2b59eaf0c2c64a906cf81efa03ea9913f4b24494ae2dd33` |
| both gates, unauthenticated | `404 VOICE_STUDIO_OFF`, `404 EPISODE_EDIT_OFF` |
| retained Stage A artefacts | `dev.env.pre-d5b-stageA` present, `/root/d5b-e1-failsafe.sh` present; both window-specific names **free** |
| fixture (SQL) | one approval IN FORCE; **one** live dialogue placement `f56e0518-…`, anchor `beat_start|1|0`; **zero** live scene clips on the episode and on beat 1; `edit_revision 1` |
| source asset | `2f7450bb-b051-4fd0-95c8-c130b9facf15`, sha256 `72ec9529…ebf9`, duration **3000 ms** |

The source asset's **3000 ms** duration is why a 3000 ms clip exactly covers the dialogue, and is measured from the row rather than taken from an earlier record.

**Credential precheck, before anything was written:**

```
GET /shows                      -> 200 (2xx)     requireAuth ONLY
GET /admin/rate-limit-refusals -> 200 (2xx)     requireAuth + authorize(['ADMIN'])
```

Both 200 means the token was accepted by the verifier **and** carries ADMIN, decided by the application's own middleware. The pair is the discriminator: `/shows` alone would not prove ADMIN membership.

**Failsafe, proved before it was relied on:** the wrapper `/root/d5b-e1-twogate-failsafe.sh` was written `root:root 700`, parsed, sha256 `05d4dc1d80c1ca5d2be5e1d5ba708efb4132657f2d4ba215cfd9c2f3f1d2561c`. Two transient probe units then fired at `15:10:31 UTC` **with no client attached to the box**, ran as `root`, and the timer *itself* printed the wrapper's sha256 — so the mechanism was verified, not assumed. The real failsafe was armed at `15:11:18 UTC` to expire `16:11:18 UTC`.

**Enablement:** payload hash `093bbd27…5054` verified on the box before execution (`VERIFY-OK -- executing`); **one** `dev.env` change (19 → 21 lines, owner and mode untouched); **one** `episode-api` restart (41 → 42); `app.env` sha256 unchanged. Both gates then returned **200** to an authenticated ADMIN on both routes.

---

# §6. SSM command IDs (MEASURED)

Every action against the box in the accepted run, in order. Each returned `Status=Success ResponseCode=0`.

| # | Command ID | What it did |
| --- | --- | --- |
| 1 | `454313f8-cef9-4b38-921a-74797a0b12d4` | P1–P4, F1–F3, systemd, installed revision — **read only** |
| 2 | `45572dda-4083-4a2b-a073-b93827794fe1` | S1–S5 fixture state — **read only** |
| 3 | `675b1ad5-46cb-416b-aec2-e9ac99a46974` | write the failsafe wrapper, verify permissions and parse |
| 4 | `4916c6e3-5abd-453e-b184-da2975d0f5bb` | arm two transient probe units at +90 s |
| 5 | `f99d31d3-de30-41cf-9783-114419ad90de` | read the probe journal on a fresh connection |
| 6 | `ae43f1f7-0777-4230-8ec2-8ba33708c53c` | arm the 60-minute restoration failsafe |
| 7 | `73a57552-684e-463f-90c0-469153636289` | **enable** both gates: one `dev.env` change, one restart |
| 8 | `5a5c566f-dcb3-4b57-a3a5-bc3649dff4c2` | **restore**: remove both flag lines, restart |
| 9 | `4c099d4a-e6c8-403d-b389-0e5f8c14fb52` | **verify** restoration independently of the restore payload |
| 10 | `dd7e8046-9544-49cd-aad0-7568075e92e5` | clear the failsafe, every assertion having passed |

A prior attempt stopped at the credential precheck and wrote nothing; its two read-only command IDs were `1677baa4-a6c0-480f-9be4-9b63ed09a131` and `2dd717d2-38d1-449d-911a-5379a22c2b26` (§10a).

---

# §7. Restoration (MEASURED)

**Restoration completed and was confirmed disabled.** `RESTORE2-RESULT=DISABLED-CONFIRMED`, `SCRIPT-RC=0`, then independently re-read: `VERIFY-GATE=DISABLED-CONFIRMED`, `VERIFY-GATE-EE=DISABLED-CONFIRMED`.

| Item | Observed after restoration |
| --- | --- |
| both gates, no token | `/studio` **404 VOICE_STUDIO_OFF**; `/edit` **404 EPISODE_EDIT_OFF**; `/status` **404 VOICE_STUDIO_OFF** |
| both gates, **as ADMIN** | **404 VOICE_STUDIO_OFF**, **404 EPISODE_EDIT_OFF** — confirmed |
| `dev.env` | both flag lines removed; **19 lines**, fingerprint `f4840e3b…58612`, owner/mode `ubuntu:ubuntu|600`; **diff against the backup empty** |
| `app.env` | sha256 `8083256607…2ed33` before **and** after — **UNCHANGED** |
| pm2 | `episode-api` online, restarts 41 → 42 (enable) → **43** (restore); `episode-worker` online, restarts **1** throughout |
| restart accounting | **+2, both accounted**: `enable payload: restarted episode-api (confirmed, 1)`; `restore2.sh: restarted episode-api (confirmed, 1)` |
| generation | `GENERATION_WORKER_ENABLED` and `VOICE_FROM_FOOTAGE` 0 lines in both files; worker log says disabled; voice worker absent |
| application health | `/health: 200 healthy connected production`; bound `127.0.0.1:3002`; `401 guard /api/v1/shows: 401` |
| failsafe | cleared: `CLEAR-LOADSTATE|not-found`, timer and service `inactive`, next-elapse `infinity`, **`CLEAR-ARMED-COUNT|0`** |
| probe units | `VERIFY-TIMER-PROBE|0` — none left armed |
| retained artefacts | `AFTER-BACKUP-RETAINED|yes`, `AFTER-FAILSAFE-RETAINED|yes` — untouched |

Both SSM payloads were hash-verified on the box before execution (`expected: … actual: … VERIFY-OK -- executing`): enable `093bbd27…5054`, restore `53e8760c…6ac4`.

## §7a. Why this restoration is independently verified, unlike window 5's

The fifth-window amendment's §7a records that its restoration evidence was the restore payload reporting on the box it ran on, with no independent confirmation. **That limitation does not apply here.** Command 9 (`4c099d4a-…`) is a **separate SSM invocation with its own payload**, sent after the restore payload had exited, which re-reads the gates, `dev.env`, `app.env`, the pm2 inventory, the timers and health from scratch. The gates were additionally confirmed **as ADMIN** through the API from the operator's session — a third, out-of-band path that does not go through SSM at all. The agent session still holds no AWS credentials, so none of this was read by the agent directly; it was read by two independent payloads and one authenticated HTTP path, all pasted verbatim.

## §7b. Cleanup — **NOT PERFORMED**

No delete ran, soft or hard. No S3 object was deleted. No fixture row was removed. The closing summary deliberately prints **no** deletion route for either artefact: both are the deliverable. `deletion : NOT PERFORMED and NOT OFFERED`.

## §7c. Environment residue

Retained and untouched: `/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-stageA`, `/root/d5b-e1-failsafe.sh`. Created by this window and retained: `/home/ubuntu/.config/episode-dev/dev.env.pre-d5b-twogate`, `/root/d5b-e1-twogate-failsafe.sh` (`-rwx------ root root 3984`). Removing any of them is a delete and therefore gated under F-Tools-5; **no removal is proposed here.**

---

# §8. The fixture as it now stands, and the limitations carried forward

## §8a. Fixture records (MEASURED)

**Created by this window:**

| Table | Identifier |
| --- | --- |
| `episode_scene_clips` | **`8fd5401b-a118-4a5c-a4c1-05bb8e7e1012`** — beat 1, position 0, `angle_still`, `duration_ms` 3000, no source range |

**Pre-existing, reused, and NOT created by this window:**

| Table / object | Identifier |
| --- | --- |
| `shows` | `7ddd08ce-d21b-410b-af63-f00c63b4c991` |
| `episodes` | `addd05f8-0b80-43a9-a242-d6bcd9522154` |
| `timeline_items` (dialogue placement) | **`f56e0518-9d86-40a1-8239-e3509dbe08fb`** — created 2026-12-08 23:06:53, **unchanged by this window** |
| `line_voice_approvals` | `cee9ba74-e998-4df9-b3d8-7a017f469660` — still current and playable after the write (`A7`) |
| `line_voice_associations` | `ff1f1e3b-7868-4010-8fd1-719af0b4655e` |
| `voice_source_assets` | `2f7450bb-b051-4fd0-95c8-c130b9facf15`, sha256 `72ec9529…ebf9`, 3000 ms |
| scene angle | `5c4a661f-5aea-4c72-8c7a-0d0c5f21cb0d` |
| script revision | `sr1-2c235705c772e6e4239d7f3fb1b7d1fbbd9ca621`, `script_seq` 2 |

**`edit_revision` now stands at `2`.**

## §8b. The known image-delivery limitation (MEASURED, carried forward)

**The scene still does not render; the frame is blank or black. This is expected, it is not an audio fault, and it did not affect the acceptance.**

The upload route stores a **plain, unsigned** public S3 URL built by string construction (`src/routes/sceneSetRoutes.js:1950`) — no presign, no expiry, no signature. The bucket does not serve public reads, so an unauthenticated fetch of that URL returns **403**, measured by `HEAD`. The Editor consumes the URL raw: the angle reaches the browser through `GET /scene-sets` into `mediaIndex` (`frontend/src/pages/EpisodeEditor.jsx:136-159`) and `framePlan` reads it directly (`frontend/src/lib/previewPlan.js:73`). So the `<img>` 403s and the frame does not render.

The bucket refusing public reads is the **correct** posture for a bucket holding production media and is not the defect. The operator confirmed the blank frame for the record (§4a), and the audio verdict is independent of it. **This limitation is unresolved and is not addressed by this record.** It is a picture-delivery matter, not a Voice Studio one.

## §8c. The expected `prime_footage_missing` finding (MEASURED, RULED not a regression)

One blocking finding appeared that did not exist before the write: **`prime_footage_missing`, beat 1.**

**It is expected, and it has the same cause as the fix.** `coverageFindings` skips any beat where `beat.end <= beat.start` (`src/utils/editTimeline.js:454`, verified unchanged against the installed revision):

```js
if (beat.mode !== 'required' || beat.end <= beat.start) continue;
```

Beat 1 had **zero length**, so the Prime coverage check was dormant — the identical condition that was causing `mixPlan` to trim the dialogue away. Giving beat 1 a 3000 ms span switched the sound on and this check on together.

It names **no artefact this window created**. It states that beat 1 is Prime-Required and no Prime segment covers `0–3000 ms`, which is true of this synthetic fixture and always was; the fixture has never had a Prime segment. It is none of the codes the window's assertions gate on, and every one of those assertions passed. **It is not an application defect and not a regression**, and no remedy is proposed here.

## §8d. All execution guards disarmed (MEASURED)

| Script | State | Commit |
| --- | --- | --- |
| `scripts/d5b/E1-window-v11.ps1` | `$AUTHORIZED_TO_RUN = $false`, `$AUTH_DATE` and `$AUTH_NOTE` empty, SPENT banner in place | `514e09462` |
| `scripts/d5b/E1-window-v10.ps1` | `$AUTHORIZED_TO_RUN = $false` (never armed) | — |
| `scripts/d5b/RELOCATE-w6-v1.ps1` | `$RELOCATION_AUTHORIZED = $false` | `a11a320db` |
| `scripts/d5b/FIXTURE-steps123-v1.ps1` | SPENT, disarmed | — |

v11's guard additionally required a date that is today or yesterday, so the arming would have expired on its own after 2026-12-10 even had it not been closed. The disarmed file passes its offline suite at **191 checks, 0 failures** — the same total as armed, by design, so a change in the count would be a defect to explain rather than a number to accept.

---

# §9. E1 acceptance is not broader Phase 1C rollout authorization (RULED)

Evoni's acceptance is scoped, in her words: **"E1 status: GO — VALIDATED. Broader rollout: NOT AUTHORIZED."** The distinction is recorded here so it cannot be read away later.

**What E1 acceptance covers.** That the installed development revision, with both feature gates open, can place a scene clip through the reviewed API, keep an approved dialogue placement intact across that write, build a mix that carries the dialogue across the whole timeline, and deliver it as **audible sound** in the existing Episode Editor — and that the environment can be returned to its baseline and independently verified afterwards. All of it on **one synthetic fixture**, on **one development instance**, with **one** 3000 ms line.

**What it does not cover, and what remains unauthorized:**

| Not authorized | Standing |
| --- | --- |
| a further E1 window | **NOT AUTHORIZED** |
| E2, in any form | **NOT PERFORMED**, **NOT AUTHORIZED** |
| enabling either feature gate outside an authorized window | **NOT AUTHORIZED** |
| `POST /versions` / Save Draft | **NOT PERFORMED**, **NOT AUTHORIZED** |
| voice generation, ElevenLabs conversion, any AI generation | **NOT PERFORMED**, **NOT AUTHORIZED** |
| new media uploads or fixture changes | **NOT PERFORMED**, **NOT AUTHORIZED** |
| cleanup or deletion of any artefact | **NOT PERFORMED**, **NOT AUTHORIZED** |
| deployment or application-code change | **NOT PERFORMED**, **NOT AUTHORIZED** |
| S3 policy change | **NOT PERFORMED**, **NOT AUTHORIZED** |
| any action against **production** | untouched; **NOT AUTHORIZED** |

**What is still NOT TESTED**, and is not made true by this acceptance: the successful `/resolve` path; playback of more than one dialogue line; playback with Prime commentary or audio items present (both were 0 in this mix); the render manifest; any non-synthetic content; any behaviour on production.

---

# §10. Provenance

The measurements promoted here are recorded in full, with complete console transcripts, in the working draft **`docs/drafts/VoiceStudio_Phase1C_E1_TwoGate_Amendment_DRAFT_2026-12-08.md`**. The draft is **retained and not deleted**, per Evoni's instruction to keep the draft and historical evidence available.

**It is retained on the development branch and is NOT merged into `main`.** Keeping it there rather than promoting it wholesale is deliberate: the register takes the promoted record, not the working transcript. The consequence is stated plainly so no later reader is misled — **that path does not resolve on `main`**, and the draft cannot be opened from a checkout of the merged register. It is reachable only at these pinned coordinates:

| Coordinate | Value |
| --- | --- |
| repository path | `docs/drafts/VoiceStudio_Phase1C_E1_TwoGate_Amendment_DRAFT_2026-12-08.md` |
| branch | `claude/exciting-sagan-r17gjr` |
| commit that last wrote the draft | **`cf4973019aa6430ad410b28a5362ae4ee2b3e59c`** — verified to contain the file at that path |
| branch tip when this record was promoted | `149627d254aa7e3a85e67a17a1ba2f18146a0e93` — also verified to contain it |
| the draft's content, pinned | 7364 lines, 416738 bytes, sha256 `511de405a1e15aa3a9958ec8cc7a4d967fb7bb7c7502cfd4265a1663f9f45063` |

The content hash is given as well as the commit because a commit's reachability depends on its branch surviving, while the hash identifies the bytes whatever becomes of the branch. Both were verified by reading the blob out of `cf4973019` directly, not inferred from the working tree.

**The sixth-window records and the `.w6` relocation remain unpromoted into this canonical audit register.** They exist only in that draft, at those coordinates. §10c states that gap and what is not being done about it here; this paragraph does not soften it. **Those missing historical promotions do not invalidate the seventh-window E1 acceptance recorded above**, because every claim here that depends on the sixth window's one product — the dialogue placement `f56e0518-…` — is independently measured in this window at `S4` (the database row), `A2` (the API read) and `A6` (field-by-field re-assertion against literals). Nothing in this record is evidenced by the draft alone.

| Draft section | Content | Commit |
| --- | --- | --- |
| §48 | the window prepared and armed; why one clip is the fix; the v10→v11 patch table | `4d007ab8e` |
| §48.9 | the four pre-execution gates, measured on the laptop | `a95a4253d` |
| §48.10 | the attempt that stopped at the credential precheck | `76c7a4aae` |
| §48.11 | **the window ran and PASSED; audible playback** | `cf4973019` |
| — | `E1-window-v11.ps1` prepared, disarmed | `050729b4e` |
| — | armed | `a70ce2a66` |
| — | disarmed, SPENT | `514e09462` |

The offline suite `scripts/d5b/test-sceneclip-window.py` (191 checks) is retained in the repository; it proves structurally that the write was reachable exactly once, re-implements each decision from the literals parsed out of the PowerShell and exercises them over truth tables including the failing cases, and compares byte for byte everything v11 was not authorized to change against the reviewed `E1-window-v10.ps1`.

## §10a. The credential failure before the accepted run, and a limit on its evidence

The accepted run was preceded by at least one attempt that stopped at the credential precheck with `401 AUTH_INVALID_TOKEN` on **both** probes, having written nothing. The cause was established by measurement, not inference: the **browser itself** was refused on the same route with the same code, so neither the console paste nor the script was ever at fault. A token minted through `POST /api/v1/auth/refresh` from a stored `refreshToken` of unknown vintage was refused; a token minted through a fresh `/login` was accepted. **Signing out and signing in again resolved it.** The token was in every case a well-formed RS256 **access** token of 1155 characters with no stray whitespace.

**A limit on this particular evidence:** two pasted transcripts of refused attempts carry **identical** SSM command IDs (`1677baa4-…`, `2dd717d2-…`), which cannot be true of two distinct SSM invocations. The transcripts therefore evidence **at least one** refused attempt, not necessarily two; the likeliest explanation is that the same scrollback was pasted twice. Nothing downstream depends on the count, and nothing was written in any refused attempt.

## §10b. Two cosmetic defects in the accepted artifact (test-script defects)

Two display strings in `E1-window-v11.ps1` carry a stray trailing backslash, visible in the transcript as `offset_ms=0\` and `POST /dialogue … (no additional dialogue placement is authorized)\`. In a PowerShell double-quoted string `\` is literal and the following `"` closes the string, so both parsed and printed correctly apart from the stray character. They are **output only**: no assertion, payload, hash, path or verdict reads them, and neither changed any decision. They are the agent's defects, introduced by the patch idiom used to build v11 from v10. The file is spent and was not edited to correct them, on the same principle as the `.w1 to .w4` banner in `RELOCATE-w6-v1.ps1`: a cosmetic defect on a spent script is recorded, not edited.

## §10c. A gap in the register's own chain (stated)

The creation of the dialogue placement `f56e0518-…` by the **sixth** window on 2026-12-08, and the `.w6` relocation that preceded this window, are recorded **only in the working draft**, not in this register. This record depends on that placement existing and being the approved one, and verifies both independently at `S4`, `A2` and `A6` — by database row, by API read, and by field-by-field re-assertion — so nothing here rests on the unpromoted draft. **It is nonetheless a gap**, and promoting the sixth window and the relocation is the natural companion to this record. **No such promotion is proposed or performed here**, and none is authorized by this document.

---

# §11. What this record does not say

- It does not say broader Phase 1C rollout is authorized. **It is not.** §9.
- It does not say an eighth E1 window, or E2, is authorized. Neither is.
- It does not say the scene still renders. It does not; the frame is blank and the cause is §8b, which remains unresolved.
- It does not say `prime_footage_missing` is a defect or a regression. It is neither. §8c.
- It does not say playback was tested with more than one line, with Prime commentary, or with audio items. The mix carried `dialogue=1 commentary=0 audio=0`.
- It does not say the render manifest was exercised. **NOT TESTED.**
- It does not say cleanup ran, or that anything was deleted. §7b.
- It does not say any fixture row or S3 object was created by this window other than the one scene clip. §8a.
- It does not describe the box's state as read by the agent: the agent holds no AWS credentials. It was read by two independent SSM payloads and one authenticated HTTP path. §7a.
- It does not edit, supersede or add a banner to the consolidated record merged at `f2e8de34d`, or to the fifth-window amendment merged at `836ee83d5`.
- It does not promote the sixth window or the `.w6` relocation. §10c.
- It does not authorize a deploy, a merge of application code, or any action against production.
