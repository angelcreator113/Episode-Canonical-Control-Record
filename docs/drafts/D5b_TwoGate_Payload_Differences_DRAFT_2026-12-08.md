# D5b two-gate payloads — exact behavioural differences from the originals

**Draft, review only.** Prepared under the Two-Gate Payload Preparation
Approval (Evoni, 2026-12-08). Nothing here is filed in the register and
nothing is authorized to run: `$AUTHORIZED_TO_RUN` is `$false` in
`scripts/d5b/E1-window-v10.ps1`. Phase 1C remains NO-GO.

**Source of the originals.** The reviewed `StageB-v10.ps1`, git blob
`c9d22529d882c0d0fdb2233055a4bb85c122ade1` at `cb0c49cb0`, whose LF hash
`51a5673a502040173078ca2c427ca7b6e98cf4b3bbb038479389c22d6c1ec1d2` and CRLF
hash `f622d71f62c4fb291886949f31ae059844852e2f9019e1c9eb52c514bede4d0d` match
the fifth-window amendment exactly. Each original body was decompressed and
its filed sha256 confirmed before any revision was made. Nothing was
reconstructed from memory.

Plain text of all six bodies: `scripts/d5b/payloads/`.

---

## 1. Enable — `orig-1gate-enable.sh` → `twogate-enable.sh`

`612bfbd4…ae60c50f` (87 lines) → `d3039bd3…c74e2642` (153 lines)

| Behaviour | Original | Revised |
| --- | --- | --- |
| Backup target | `dev.env.pre-d5b-stageA` | `dev.env.pre-d5b-twogate` |
| Pre-existing backup | **overwritten** by `cp -p`, unconditionally | **refuses**: `test ! -e "$B"` before anything is written |
| Retained Stage A backup | is the target | **required present**, never written; reported after |
| Backup integrity | not checked | `cmp -s "$E" "$B"` must be identical |
| Flags set | `VOICE_STUDIO=on` | `VOICE_STUDIO=on` **and** `EPISODE_EDIT=on` |
| Number of `dev.env` writes | 1 append | **1 append**, both lines in one `printf` |
| Number of restarts | 1 | **1** |
| Flag verified by | line count only | line count **and** effective value `= on`, for each flag, in `dev.env`, and absence from `app.env` |
| Running process checked | no | **yes** — `/proc/<pid>/environ` must show `on` for both |
| Gate before | `404` on `/voice-studio/:ep/studio`, status only | `404` **and** code `VOICE_STUDIO_OFF`, **plus** `404` + `EPISODE_EDIT_OFF` on `/episodes/:ep/edit` |
| Gate after | `401 AUTH_REQUIRED` on Voice Studio | `401 AUTH_REQUIRED` on **both** routes |
| `app.env` integrity | counted, not hashed | hashed before **and** after; a change fails the window |
| `VOICE_FROM_FOOTAGE` | not checked | counted in both files; non-zero fails the window |
| Self-restore on failure | strips `VOICE_STUDIO` from the backup copy | strips **both** flags, re-probes **both** routes, re-reads the process environment, and reports the retained backup still present |
| `AWS_S3_BUCKET` echo | present | **removed** — not needed, and not printed |
| Result line | `STAGEA-RESULT=` | `TWOGATE-RESULT=` |

## 2. Normal restore — `orig-1gate-restore.sh` → `twogate-restore.sh`

`27be405b…d5d726ce4` (80 lines) → `5576211b…c8fdffa4f` (116 lines)

| Behaviour | Original | Revised |
| --- | --- | --- |
| Backup read | `dev.env.pre-d5b-stageA` | `dev.env.pre-d5b-twogate`; the Stage A backup is **also required present** and never written |
| Precondition | exactly 1 `VOICE_STUDIO` line, value `on` | exactly 1 line **and** value `on`, **for each** flag; either wrong aborts with no edit |
| Precondition on `app.env` | 0 `VOICE_STUDIO` lines | 0 lines **for each** flag |
| Gate precondition | Voice Studio `401` | **both** routes `401` |
| Process precondition | not read | both flags read out of `/proc/<pid>/environ` and reported |
| Lines removed | `VOICE_STUDIO` | **both**, in one piped `grep -v` |
| Verified after | Voice Studio `404` + `VOICE_STUDIO_OFF` | **both** routes, each on its own status **and** its own code |
| Process verified after | no | **yes** — both must be **empty** in `/proc/<pid>/environ` |
| Residue note | offers to remove the Stage A backup | reports the two-gate backup as residue and states the Stage A backup was never written; **offers nothing** |
| Result line | `RESTORE-RESULT=` | `RESTORE2-RESULT=` |

## 3. Unconditional rollback — `orig-1gate-rollback.sh` → `twogate-rollback.sh`

`144407e5…ba3a7b365` (46 lines) → `5f818c70…cff8d37e` (79 lines)

This is the body the failsafe timer runs unattended, so it is the one that
matters most after a **partial enablement**.

| Behaviour | Original | Revised |
| --- | --- | --- |
| Preconditions | none beyond `dev.env` existing | **none** — deliberately unchanged, and now asserted by `UncondIsUnconditional` |
| Lines removed | every `VOICE_STUDIO` line | every `VOICE_STUDIO` **and** every `EPISODE_EDIT` line |
| Partial enablement | would leave `EPISODE_EDIT` set and still report `DISABLED-CONFIRMED` | clears whichever landed; one, both or neither |
| Confirmation | Voice Studio `404` + `VOICE_STUDIO_OFF` | **both** routes, each code, **and** both process values empty |
| Backups | diffs against the Stage A backup if present | diffs against the two-gate backup if present; reports the Stage A backup and never writes it |
| Result line | `RESTORE-RESULT=` | `RESTORE2-RESULT=` |

**Why the retained one-gate failsafe is not reused.** It executes
`144407e5…`, which clears `VOICE_STUDIO` only. If the two-gate window's timer
fired with that body, it would remove one flag, leave `EPISODE_EDIT=on`, probe
only the Voice Studio route, and print `RESTORE-RESULT=DISABLED-CONFIRMED`
with the Episode Editor still open. That is the single most dangerous reuse
available here, and `scripts/d5b/test-twogate-decisions.ps1` case TX4 exists
specifically to pin it.

---

## 4. What is identical, on purpose

- The payload wrapper shape: `set -u; EXP=<sha256>; printf … | base64 -d | gunzip > <tmp>; sha256sum; test x$GOT != x$EXP && exit 91; bash <tmp>`.
- `set -uo pipefail`, ASCII only, `as() { sudo -u ubuntu -H bash -lc … }` for every pm2 and git read.
- The instance pin `i-016395bb5f7a51a0b` and the installed-revision pin `5cb756789dad23383dd8001dc4ec8132340bd0b2`.
- `pm2 restart episode-api --update-env` as the only process action; `episode-worker` is never restarted, stopped or deleted.
- `dev.env` edited in place through `/tmp/d5b.env` so owner and mode are untouched; `app.env` never written.
- The `/health` assertion `healthy connected production`.

## 5. Where v10 itself changed

`scripts/d5b/E1-window-v10.ps1`, 1330 → 1945 lines (+678 / −63 against v9).

- **PHASE 1 corrected.** The first draft asserted flag names against the payload **wrapper**. Every flag name lives inside the gzip blob, so those assertions would have refused a correct payload at startup. PHASE 1 now decompresses each body locally, hashes it against both the wrapper's `EXP=` and the reviewed constant, and judges what the body **does** — before any SSM call, and independently of the box's own `EXP` check, which runs only after the payload has been sent.
- **New `PAYLOAD-INSPECTION` region**: 13 pure functions, no I/O, offline-tested.
- **The originals are an asserted baseline**, not a comment: all three revised hashes must differ from all three originals, and `-StageBScript` — now **optional** — re-decompresses the reviewed artifact's three payloads and requires them unchanged.
- **The payloads live in v10**, extracted through the same quote-refusing regex as v9, so `StageB-v10.ps1` is never edited.
- **`$AUTHORIZED_TO_RUN = $false`** at line 152 is the hard stop. Verified: no `Invoke-WebRequest`, `Invoke-RestMethod`, `Read-Host`, `aws ssm` or `SsmSafe` appears before it.
