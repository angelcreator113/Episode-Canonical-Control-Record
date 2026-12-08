# D5b E1 Two-Gate Window — Execution-Readiness Checklist (read-only)

Prepared 2026-12-08 at the request of Evoni, under "final read-only execution-readiness
checklist only". Nothing in this document was produced by touching the box. No SSM call,
no AWS call, no HTTP call to dev was made to produce it. The script was not modified.

Recommendation is at the end: **GO, conditional**, for separate authorization.

---

## 1. Exact reviewed script revision and hashes

Repository `angelcreator113/Episode-Canonical-Control-Record`, branch
`claude/exciting-sagan-r17gjr`, HEAD **`0aef56db7`**, working tree clean.

| file | SHA-256 (LF, as committed) | SHA-256 (CRLF, as checked out on Windows) |
|---|---|---|
| `scripts/d5b/E1-window-v10.ps1` | `1dc311130ab6b87d25c92da4c0aee064634f74f378e3eec69cd9211d10e1dfb4` | `ff6150fef904ce440351e7a4ab2ecc909b83ec2d06713a454c2e9458ad6b0bc5` |
| `scripts/d5b/test-twogate-payloads.ps1` | `7b1445612d3c45b8132e374ed5b4622dd8559a030f8d37472c01af5e889fa2b5` | `ea14d3d5da8ac1d37a820e57ee112ab0cdb3e853f3519b6ab32ca3d01525d80b` |
| `scripts/d5b/test-twogate-decisions.ps1` | `d3e293d2b665008d70af7d181e5f3af8aadc74c8e6cac149fc54bd9c31769dec` | `8b0ef5cff3c33b287ee2ba0d2d72a21e47752c5c1acc3d4652e97fbc83927ac5` |

`.gitattributes` carries `* text=auto`, so the laptop working copy is the CRLF column.
Both are given so the file can be verified on either side.

Payload bodies (plain text under `scripts/d5b/payloads/`, the reviewable form of the three
compressed payloads embedded in v10):

| body | SHA-256 | lines |
|---|---|---|
| `twogate-enable.sh` | `d3039bd3302f32b84dd1203f7fe4dc8fd96dc84002313e60ef32e652c74e2642` | 153 |
| `twogate-restore.sh` | `5576211b94918be8a2aa09bd709f01f8784e5d9b58ad0ad81d76219c8fdffa4f` | 116 |
| `twogate-rollback.sh` | `5f818c70933b1a1ede3b97a452d7567a06a1b00e7cb225eceb503ce7cff8d37e` | 79 |

Immutable one-gate baseline, preserved and never edited:
`orig-1gate-enable.sh` `612bfbd4…ae60c50f`, `orig-1gate-restore.sh` `27be405b…d5d726ce4`,
`orig-1gate-rollback.sh` `144407e5…ba3a7b365`. Source of the originals: blob
`c9d22529d882c0d0fdb2233055a4bb85c122ade1`, `StageB-v10.ps1` at commit `cb0c49cb0`.

Offline standing, measured on your Windows PowerShell 5.1:

- `ps-parse-check.ps1` → `PARSE: OK` on v10 and on both test scripts.
- `test-twogate-decisions.ps1` → **passed 71, failed 0**.
- `test-twogate-payloads.ps1` → **passed 67, failed 0**.

## 2. The execution guard remains false

`scripts/d5b/E1-window-v10.ps1:152`

```powershell
$AUTHORIZED_TO_RUN = $false
```

Exactly one occurrence in the file. Verified read-only that it precedes everything that
could reach outward: no `Read-Host`, `Invoke-WebRequest`, `Invoke-RestMethod`, `aws ssm`
or `SsmSafe ` call appears before line 152. Run as it stands, the script prints its refusal
and `exit 2` before the token prompt and before any call to the box.

Flipping it is a separate, explicit act and is not part of this checklist.

## 3. Current development baseline and process inventory

**This is a prior measurement, not a fresh read.** It is the filed read-only probe of
2026-12-08, taken earlier in this programme. I have made no SSM call since, and did not
make one for this checklist.

| fact | measured value |
|---|---|
| `EPISODE_EDIT` in `dev.env` / `app.env` / running `episode-api` env | count **0 / 0 / 0** |
| `VOICE_STUDIO` likewise | **0 / 0 / 0** |
| `VOICE_FROM_FOOTAGE` likewise | **0 / 0 / 0** |
| `GENERATION_WORKER_ENABLED` likewise | **0 / 0 / 0** |
| `dev.env` | 19 lines, owner/mode `ubuntu:ubuntu|600` |
| `dev.env` fingerprint | `f4840e3b60bb419d8c1420c5ab010d0a11818138f4ab1e022e7cfd6e9db58612` — identical whether the `VOICE_STUDIO` line alone or both gate lines are excluded, i.e. neither line exists |
| retained Stage A backup `dev.env.pre-d5b-stageA` | **present** |
| `episode-api` | online, pid 368662, 18 env vars, 28 restarts |
| `episode-worker` | online, 1 restart |
| `episode-voice-worker` | **absent from pm2** |
| installed revision pin asserted by `restore2.sh` | `5cb756789dad23383dd8001dc4ec8132340bd0b2` |
| classification | **CONSISTENT** with the observed 404 `EPISODE_EDIT_OFF` |

Two consequences for execution:

1. The baseline the window asserts in preflight is "both gates absent". If anything has
   changed on the box since that probe, the window will refuse at preflight rather than
   proceed — that is the designed behaviour, not a failure to plan for.
2. `restore2.sh` is **pinned** to installed revision `5cb75678`. v10 asserts the pin at
   line 1136 and dies if the installed revision has moved, because a moved revision would
   make the pinned restore abort later, at the worst moment.

If you want a fresh read before authorizing, the right step is a repeat of the same
read-only probe. I did not run one unasked; say the word and it is one SSM call that
writes nothing.

## 4. ADMIN access and Editor browser prerequisites

**Token.** `E1-window-v10.ps1:1392` — `Read-Host 'ADMIN access token (not echoed)'
-AsSecureString`, converted via BSTR and zero-freed, held in memory only, never printed,
never logged, never written. The script refuses a value shorter than 200 characters. Only
its length is echoed. You need a current ADMIN access token to hand in at that prompt.

Both HTTP helpers in v10 refuse any method other than GET (`OnlyGet`), so the script
itself cannot write through the API. The one authorized write is yours in the browser
(§6).

**Browser.** Separate from the token: you must be signed in as ADMIN in the browser you
use, because the Editor page authenticates itself. Steps the OPERATOR STEP block directs:

1. Open `https://dev.primepisodes.com/episodes/addd05f8-0b80-43a9-a242-d6bcd9522154/editor`.
2. Sign in as ADMIN **in that browser**.
3. Find the Dialogue tile labelled `Beat 1 . line 1`, meta `Approved take`.
4. Place it **once** on the **DIALOGUE** lane.
5. Confirm the lane, then play and listen for `Testing media delivery.`
6. **Do not press "Save Draft."** That is `POST /versions` and is not authorized.

Three confirmations are then prompted (lines 1555 / 1557 / 1559): was it placed in the
Dialogue lane, did it land in the DIALOGUE lane specifically, was the phrase audible.
All three are recorded as attempted-vs-confirmed; "unconfirmed" is never folded into
"refused".

A caution worth holding in mind: both gates sit **before** `requireAuth`
(`voiceStudioRoutes.js:53-57`, `episodeEditRoutes.js:57`). A 404 therefore tells you
nothing about whether your token is valid. Do not read a 404 during the window as a
sign-in problem.

## 5. The existing recovery procedure and retained artifacts

**Retained from the first E1 window — this window writes neither, and refuses at preflight
if a file already exists at either of its own names:**

- `dev.env.pre-d5b-stageA` (the Stage A environment backup)
- `/root/d5b-e1-failsafe.sh` and timer unit `d5b-e1-failsafe`

**This window's own, distinct names:**

- backup `dev.env.pre-d5b-twogate`
- failsafe `/root/d5b-e1-twogate-failsafe.sh`, timer unit `d5b-e1-twogate-failsafe`
- probe units `d5b-e1-probe-id`, `d5b-e1-probe-sha`

**Three independent recovery paths, every one of which disables BOTH gates:**

| path | what it is | where |
|---|---|---|
| normal restore | `restore2.sh`, fail-closed, asserts pre-state and the revision pin | v10:1644 |
| unconditional fallback | `stageA-restore.sh`, runs regardless of measured pre-state | v10:1648 |
| unattended failsafe | systemd timer `d5b-e1-twogate-failsafe`, built from the same unconditional body, fires at `FuseMinutes = 60` | armed in preflight |

The failsafe is the same payload as the fallback, so the unattended path cannot drift from
the attended one. Offline cases U1–U6 assert that each path clears both gates **including
after a partial enablement** — i.e. the case where one flag was written and the other was
not.

The script stops 10 minutes before the printed failsafe expiry, by design, so the attended
restore never races the timer.

## 6. The expected single authorized timeline write

Exactly one write to the box's data is authorized for this window:

**One `POST /dialogue`** — the manual placement of the already-approved take
`cee9ba74-e998-4df9-b3d8-7a017f469660` onto the Dialogue lane of episode
`addd05f8-0b80-43a9-a242-d6bcd9522154`, performed by you in the browser, once.

Not authorized and explicitly excluded:

- `POST /versions` ("Save Draft") — **NOT PERFORMED**, printed as such in the final report
- E2 in any form — **NOT PERFORMED**
- any voice generation (`GENERATION_WORKER_ENABLED` stays absent; `episode-voice-worker`
  stays absent)
- any fixture, database, migration, application-code or deployment change
- any second placement, any placement on another lane

Offline cases W1–W4 assert that no payload starts a worker or enables generation; S1–S4
assert no payload prints credentials, signed URLs or a whole environment file.

The configuration change is **one** `dev.env` write setting both flags and **one**
`episode-api` restart — not two of each. T1–T8 assert the actual transformations
(`printf '…EPISODE_EDIT=on'`, `grep -v '^VOICE_STUDIO='`), not merely that the flag names
appear somewhere; T7 is the control proving a comment mentioning a flag does not count.

## 7. The required evidence for both-gate restoration

Restoration is **not** accepted on `/proc` inspection. The two post-restoration HTTP gate
checks are the authority, because they are the only evidence that the *running* API applied
the restored settings:

```powershell
$httpVsRestored = $gateUnauth
$httpEeRestored = ($verifyRan -and ($v.Out -match 'VERIFY-GATE-EE=DISABLED-CONFIRMED'))
$disabled       = ($httpVsRestored -and $httpEeRestored -and $gateAdminOk)
```

`$procCorroborates` is measured and reported but **excluded from the verdict**. If `/proc`
is clean and a route has not confirmed, the script prints:

> `*** /proc looks clean but a ROUTE did not confirm. The routes govern: NOT restored.`

The window only clears its timer when every one of these holds (v10:1878):

`$disabled` (both HTTP gate checks + ADMIN check) **and** `$flagsOff` **and**
`$devEnvIntact` **and** `$healthy` **and** `$invPreserved` (process inventory unchanged)
**and** `$voiceWorkerOff` **and** `$genDisabled` **and** `$rv.Ok` (revision pin) **and**
`$retainedKept` (both Stage A artifacts still present).

Timer inventory, as corrected at `0aef56db7` and now printed in the final report:

```bash
TWO=$(systemctl list-timers --all --no-pager | grep -c 'd5b-e1-twogate-failsafe\.timer')
RET=$(systemctl list-timers --all --no-pager | grep -c 'd5b-e1-failsafe\.timer')
PRB=$(systemctl list-timers --all --no-pager | grep -c 'd5b-e1-probe')
```

Unit names are substituted from `$UNIT_FAILSAFE` / `$RETAINED_UNIT`, and the script dies
if any `__PLACEHOLDER__` survives substitution. The CLEAR procedure keeps its own separate
verification, untouched. The final report prints the two-gate timer's measured count and
`is-active`, the retained one-gate timer's count, probe counts, both revisions, the
`item_id`, the retained artifacts, and the two NOT PERFORMED lines.

**What you should require to see before calling the window closed:** both gate checks
reading DISABLED-CONFIRMED, the two-gate unit **inactive** (`VERIFY-TIMER-TWOGATE-ACTIVE`
not `active`), `dev.env` fingerprint back to `f4840e3b…`, `episode-worker` still online,
`episode-voice-worker` still absent.

**Correction, Evoni 2026-12-08.** An earlier draft of this section expected
`VERIFY-TIMER-RETAINED` to read 1. That was wrong: the original E1 window reported its own
timer **cleared**, so an armed one-gate timer is not the expected state. The requirement is:

- retained **file** `/root/d5b-e1-failsafe.sh` — **present**, untouched;
- retained **timer** unit `d5b-e1-failsafe` — **not armed** (`systemctl is-active` reporting
  anything other than `active`).

`systemctl list-timers --all` lists inactive and dead units as well as armed ones, so the
`VERIFY-TIMER-RETAINED` **count says nothing about whether the timer is armed**; it is a
diagnostic only. `is-active` is the deciding measurement.

No change to `E1-window-v10.ps1` is needed for this, and none was made. The script requires
only the retained **file**: `:1129` dies if `/root/d5b-e1-failsafe.sh` is missing, and
`$retainedKept` (`:1788`) tests file existence. `$fsRet` (`:2019`, printed at `:2030`) is
reported but is not part of any gate, so it cannot wrongly pass or wrongly block the window.

## 8. Remaining risks that cannot be resolved offline

Stated plainly, because none of these is covered by the 138 passing cases.

1. **The Editor's Dialogue-tile behaviour has never been observed.**
   `GET /episodes/:ep/edit` has never returned 200 to anything. Whether the tile appears,
   whether it is draggable, whether the lane accepts it — unknown. Editor timeline playback
   remains **NOT TESTED**. This is the actual purpose of the window and also its largest
   unknown.
2. **The HTTP/`/proc` evidence chain has never run against a live box in two-gate form.**
   The precedence rule is asserted offline (V1–V12); the live responses are not.
3. **The failsafe firing path has never fired.** The arming command, the systemd unit and
   the unconditional body are asserted offline. An actual expiry has not been observed in
   two-gate form.
4. **The baseline in §3 is a prior probe, not a fresh read.** If the box moved, preflight
   refuses — which is safe, but it means a refusal at preflight is a likely outcome rather
   than an anomaly.
5. **A restart can fail.** `episode-api` has 28 restarts already. If the restart after the
   restore write does not come back healthy, the recovery paths restore the file but the
   service state is a live-operations problem, not an offline-testable one.
6. **The offline suite is worth exactly what its controls cover.** Three defects this round
   — the gzip wrapper assumption, the variable-blind `BodyWritesPath`, the one-gate timer
   grep — would each have produced a **wrong PASS, not a visible failure**. Two of them made
   other assertions pass vacuously. Every defect in this programme was found by running,
   hashing or counting; none by reading. Positive and negative controls were added for each
   (PHASE 1 positive control, R8/R9/R10, the injected V1 control), but the general lesson
   stands: a green suite is evidence about the cases it encodes and nothing more.
7. **One cosmetic inaccuracy, deliberately not fixed** (you said do not modify the script):
   `E1-window-v10.ps1:83` still comments `-StageBScript` as "Required." It is optional now
   and defaults to `''`. Behaviour is correct; the comment is stale. It should be corrected
   in the same change that flips the guard, not before.
8. **I cannot execute any of this.** No working AWS credentials, no PowerShell, no attached
   machine in this session. Execution is Route A throughout: you run it on the laptop and
   paste raw output. That also means I cannot catch a live-behaviour defect in advance — only
   read what you paste back.

---

## GO / NO-GO recommendation

**GO, conditional — for separate authorization. Phase 1C remains NO-GO.**

The offline work is complete and, as far as offline work can go, sound: the payloads are
real and hash-verified against a source recovered from git history rather than
reconstructed from memory; the three recovery paths all clear both gates, including after
a partial enablement; restoration is judged on the running API's HTTP responses rather than
on `/proc`; the retained Stage A artifacts are protected by name and by preflight refusal;
the single authorized write is bounded and the unauthorized ones are refused in code.
71/71, 67/67, `PARSE: OK`.

Conditions I recommend attaching to any execution authorization:

1. **A fresh read-only probe immediately before the window**, to confirm the §3 baseline
   still holds. One SSM call, no writes.
2. **Flip `$AUTHORIZED_TO_RUN` in a tracked commit**, with the §7 comment fix, so the
   executed revision is identifiable by hash afterwards.
3. **`FuseMinutes = 60` left as is**, and the 10-minute stop-early margin respected.
4. **Stop on the first unexplained result.** The window has three recovery paths; use one
   rather than improvising.
5. **No "Save Draft", no second placement, no E2** — regardless of what the Editor offers.

What I would *not* recommend is executing without the fresh probe, or executing from an
untracked edit of v10.

The audit amendment stays in draft at
`docs/drafts/VoiceStudio_Phase1C_E1_TwoGate_Amendment_DRAFT_2026-12-08.md`. Nothing has
been filed under `docs/audit/`.
