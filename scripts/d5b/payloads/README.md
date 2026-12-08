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
| `twogate-enable.sh` | `d3039bd3302f32b84dd1203f7fe4dc8fd96dc84002313e60ef32e652c74e2642` | `$ENABLE2_CMD` |
| `twogate-restore.sh` | `5576211b94918be8a2aa09bd709f01f8784e5d9b58ad0ad81d76219c8fdffa4f` | `$RESTORE2_CMD` |
| `twogate-rollback.sh` | `5f818c70933b1a1ede3b97a452d7567a06a1b00e7cb225eceb503ce7cff8d37e` | `$UNCOND2_CMD` |

## Reproducing a blob from a body

The compression is deterministic (gzip level 9, `mtime=0`), so the same body
always yields the same payload. To confirm a committed payload really carries
the committed body, decompress the payload and hash it — which is exactly what
`PayloadBody` in `E1-window-v10.ps1` does, and what
`scripts/d5b/test-twogate-payloads.ps1` asserts offline.

**None of these scripts is authorized to run.** `$AUTHORIZED_TO_RUN` is
`$false` in `E1-window-v10.ps1` and execution of a two-gate window requires a
separate authorization from Evoni. Phase 1C remains NO-GO.
