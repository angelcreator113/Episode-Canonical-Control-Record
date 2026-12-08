# D5b two-gate payload bodies — the reviewable source of the compressed blobs

These six files are **plain text**, so the revision can be read and reviewed.
They are not run from here. `scripts/d5b/E1-window-v10.ps1` carries each
revised body as `gzip | base64` inside a one-line payload wrapper, and PHASE 1
decompresses it on the laptop and hashes it before any SSM call.

## The three originals — immutable comparison baseline, never run by v10

Extracted from the reviewed `StageB-v10.ps1`: git blob
`c9d22529d882c0d0fdb2233055a4bb85c122ade1` at commit `cb0c49cb0`, whose own
hashes match `docs/audit/VoiceStudio_Phase1C_StageB_Window5_Amendment_2026-12-07.md`
exactly (LF `51a5673a502040173078ca2c427ca7b6e98cf4b3bbb038479389c22d6c1ec1d2`,
CRLF `f622d71f62c4fb291886949f31ae059844852e2f9019e1c9eb52c514bede4d0d`).
Each was decompressed and its filed sha256 confirmed before anything was
changed. **They are not edited and must not be.**

| file | sha256 | from |
| --- | --- | --- |
| `orig-1gate-enable.sh` | `612bfbd40f0a57619ed5ba7f78c3030d61e036f6d3f4a484770e6201ae60c50f` | `$ENABLE_CMD` |
| `orig-1gate-restore.sh` | `27be405bb2958ef49ea8347f00fdc9e7039565b666a35d39111f628d5d726ce4` | `$RESTORE_CMD` |
| `orig-1gate-rollback.sh` | `144407e5b0710282aae72d2f2a698a96fc75f47375abc33c577c234ba3a7b365` | `$UNCOND_CMD` |

## The three revised two-gate bodies

| file | sha256 | carried by |
| --- | --- | --- |
| `twogate-enable.sh` | `093bbd27e431c62bace77b6a680b38b83c7dc999a68393a3e34b342fc94e5054` | `$ENABLE2_CMD` |
| `twogate-restore.sh` | `53e8760c9e402ecaf4af12011ae01a84ee90eeb25a66a69f770a69d433726ac4` | `$RESTORE2_CMD` |
| `twogate-rollback.sh` | `7b0f5742888f1d1b22b691d6ff523a57892551a9de6d8658a801a7189bbc0e17` | `$UNCOND2_CMD` |

### Revision 2 (2026-12-08, after the first attended window) — the `/proc` regression

The first attended two-gate window opened **both** gates and then rolled itself
back, because the enable body's acceptance conditions asserted the flag values
read back out of `/proc/<pid>/environ`:

```
test "$PVS" = on || OK=0
test "$PEE" = on || OK=0
```

`src/app.js:9` is `require('dotenv').config()`. dev.env is loaded at **runtime**
into `process.env` in memory, so a flag set that way can **never** appear in
`/proc/<pid>/environ`, which records only the exec-time environment. Those two
tests were therefore **unsatisfiable**: the window was guaranteed to fail its own
enablement check no matter how well the gates opened. The three
`orig-1gate-*.sh` bodies contain no `/proc` assertion at all, so the regression
was introduced in the two-gate revision, not inherited.

The same defect had a quieter mirror in the recovery paths: `test -z "$PVS"` in
the restore body was **unfalsifiable**, so the assertion "restoration reached the
running process" passed vacuously in every run so far.

Revision 2:

1. **Enablement evidence is the HTTP transition through the feature-gate
   middleware.** Both gates sit *before* `requireAuth`
   (`voiceStudioRoutes.js:53-57`, `episodeEditRoutes.js:57`), so an
   unauthenticated probe answers `404` + that gate's own code while the gate is
   shut and `401 AUTH_REQUIRED` once it is open. Only the **pair** proves the
   middleware let the request through; a single `401` could come from any
   misrouting. What was *written* is asserted separately against the file
   (`grep -c '^VOICE_STUDIO=on$' -eq 1`).
2. **`/proc` is informational in every path.** It is still printed, with a note
   naming `src/app.js:9`, and it is consulted as evidence nowhere — in the
   bodies or in `E1-window-v10.ps1`, where `$procCorroborates` is now labelled
   as structurally unable to fail.
3. The restore body keeps **both** independent per-gate HTTP checks and drops
   the two vacuous `test -z` lines; the unconditional rollback drops
   `-a -z "$PVS" -a -z "$PEE"` from its compound test.

Three further defects were found by matching the window's assertions against
these bodies rather than reading them, all stale one-gate marker names left in
`E1-window-v10.ps1` when the two-gate bodies were written:

| v10 expected | the body prints | effect |
| --- | --- | --- |
| `STAGEA-RESULT=OPEN-AWAITING-TOKEN-TESTS` | `TWOGATE-RESULT=BOTH-OPEN-AWAITING-TOKEN-TESTS` | a **successful** enable would have been declared a failure and rolled back |
| `RESTORE-RESULT=DISABLED-CONFIRMED` (restore2) | `RESTORE2-RESULT=DISABLED-CONFIRMED` | a successful fail-closed restore was never recognised; the window always fell through to the unconditional rollback |
| `RESTORE-RESULT=DISABLED-CONFIRMED` (rollback) | `RESTORE2-RESULT=DISABLED-CONFIRMED` | `$disabled` was never set from the payload's own report |

All three were masked in the first window because the enable payload exited
non-zero earlier, and the restoration verdict is computed from the independent
HTTP checks rather than from `$disabled`.

## Reproducing a blob from a body

The compression is deterministic (gzip level 9, `mtime=0`), so the same body
always yields the same payload. To confirm a committed payload really carries
the committed body, decompress the payload and hash it — which is exactly what
`PayloadBody` in `E1-window-v10.ps1` does, and what
`scripts/d5b/test-twogate-payloads.ps1` asserts offline.

**None of these scripts is authorized to run.** `$AUTHORIZED_TO_RUN` is
`$false` in `E1-window-v10.ps1` and execution of a two-gate window requires a
separate authorization from Evoni. Phase 1C remains NO-GO.
