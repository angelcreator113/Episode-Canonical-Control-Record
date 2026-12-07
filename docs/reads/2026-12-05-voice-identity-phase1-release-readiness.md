# Release readiness: Voice Identity Phase 1 (PR #4017)

Prepared 2026-12-05 by an agent session at Evoni's request. READ-ONLY: nothing
was dispatched, deployed, migrated, restarted or switched on to produce it.
This is a living doc (outside `docs/audit/`), so it cites code by stable name.

Target: `b12526fe8586c3cb6b75dad9de7aacca133a0803`
Production: `5e056ac7550b8ed9d2abd4781735ac5d4277ace1`

## 0. Where each fact comes from

| Class | Source |
| --- | --- |
| **Measured production fact** | Prime Diagnostics output in the private repository `angelcreator113/prime-diagnostics`, taken on the box by the approved read-only workflow. Each is dated below. |
| **Historical snapshot fact** | The same repository, from the daily scheduled `db-snapshot` (06:17 UTC cron), i.e. true as of its timestamp, not now. |
| **Deployment-history fact** | The GitHub deployments API for this repository. |
| **Derived from code** | Read out of the tree at a named SHA. Marked as derived every time. |

This session has **no live production access**: its AWS key is rejected
(`InvalidClientTokenId`) and `primepisodes.com` is outside the environment's
network allowlist. No credential, IAM, SSM, network or infrastructure change
was made or proposed.

## 1. Current and target SHA

- **Production: `5e056ac7550b8ed9d2abd4781735ac5d4277ace1`** — "feat(voice): show
  a character's speech voice on their profile (#4016)".
  - *Deployment history:* deployment `8306154081`, environment `production`,
    created 2026-12-05T07:59:07Z, final state **success** at 2026-12-05T08:08:17Z.
  - *Measured on the box* (Diagnostics `overview`, 2026-12-05 08:09:20 UTC):
    `HEAD: 5e056ac7550b8ed9d2abd4781735ac5d4277ace1`,
    `origin/main (last fetched): 5e056ac75…`,
    `commits on main not deployed: 0`, `commits deployed but not on main: 0`,
    `tracked files modified on the box: 0`, `unfinished-deploy marker: none`,
    `frontend build: 2026-12-05 07:59:01`, `node: v20.20.1`.
- **Target: `b12526fe8586c3cb6b75dad9de7aacca133a0803`** — the squash of PR #4017.
- **Range: exactly one commit.** `b12526fe8`'s parent *is* the production SHA,
  and `git log b12526fe8..origin/main` is empty: nothing has entered `main`
  since the merge. One PR in the range: **#4017**.

## 2. Commit and file inventory

18 files, +2760 / -30.

| File | +/- |
| --- | --- |
| `src/migrations/20261205120000-add-line-voice-association-registry-character.js` | +64 / -0 |
| `src/utils/speechVoiceIdentity.js` | +248 / -0 |
| `src/services/voiceStudioService.js` | +292 / -12 |
| `src/routes/voiceStudioRoutes.js` | +14 / -2 |
| `frontend/src/components/VoiceStudio/DialogueLibrary.jsx` | +198 / -2 |
| `frontend/src/lib/voiceStudioApi.js` | +30 / -2 |
| `frontend/src/lib/voiceStudioView.js` | +34 / -5 |
| `frontend/src/pages/VoiceStudio.jsx` | +2 / -1 |
| `frontend/src/pages/VoiceStudio.css` | +16 / -0 |
| `.github/workflows/validate.yml` | +12 / -5 |
| `tests/integration/voiceStudioIdentity.integration.test.js` | +812 / -0 |
| `tests/integration/voiceStudioIdentityMigration.integration.test.js` | +221 / -0 |
| `tests/unit/utils/speechVoiceIdentity.test.js` | +386 / -0 |
| `frontend/src/components/VoiceStudio/DialogueLibrary.identity.test.jsx` | +331 / -0 |
| `frontend/src/lib/voiceStudioView.test.js` | +75 / -0 |
| `tests/integration/voiceStudio.integration.test.js` | +8 / -0 |
| `tests/unit/guards/voiceStudioGuard.test.js` | +16 / -1 |
| `tests/unit/guards/scriptWriteGuard.test.js` | +1 / -0 |

Two properties the Deploy workflow's Plan phase checks, both already true here:

- **No package or lockfile change** in the range (`package.json`,
  `package-lock.json`, `frontend/package.json`, `frontend/package-lock.json`
  are untouched), so Plan will not stop for "npm ci is needed".
- **No existing migration modified, deleted or renamed** (`git diff
  --diff-filter=MDR … -- src/migrations/` is empty), so Plan will not stop for
  a changed migration file.

`frontend/` does change, so the release needs the frontend rebuilt; the
workflow builds it on the runner and hands it to the box.

## 3. Pending migration inventory

**Measured on production** (Diagnostics `overview`, 2026-12-05 08:09:20 UTC,
one minute after the current release went live):

```
connected: yes (12 ms round trip)
user: prime_readonly; read-only session: on
server: PostgreSQL 17.9; database size: 43 MB; open connections: 11
migrations: 417 applied; 408 files in the deployed tree; 0 pending
  latest applied: 20261116120000-add-asset-processing-columns.js
  latest applied: 20261130120000-add-episode-stats-panel.js
  latest applied: 20261204120000-add-registry-character-speech-voice.js
```

So production is **fully migrated for its own code**: zero pending.

The target tree holds 409 migration files against production's 408. The one
added file, and therefore the **entire pending inventory for this release**, is:

1. `20261205120000-add-line-voice-association-registry-character.js`

Nothing else. No other migration is added, and none is changed.

What it does (read from the file): inside one transaction, `to_regclass`-guarded,
a single `ALTER TABLE line_voice_associations ADD COLUMN IF NOT EXISTS
registry_character_id UUID NULL REFERENCES registry_characters(id) ON DELETE
RESTRICT`. No default, so it is catalog-only on PostgreSQL 11+ and rewrites no
row. No index. No backfill. `down` drops only that column.

*Note on the ledger arithmetic:* 417 applied rows against 408 files is expected,
not drift. `scripts/check-pending-migrations.js` ignores ledger rows with no
matching file, and this repository carries four dead migration trees whose names
are still in `SequelizeMeta`.

## 4. Voice Studio association counts

**Historical snapshot fact**, from the daily `db-snapshot` taken
**2026-12-05T06:26:17.560Z** (exact counts, every table):

| Table | Rows |
| --- | --- |
| `line_voice_associations` | **0** |
| `line_voice_candidates` | 0 |
| `line_voice_candidate_revisions` | 0 |
| `line_voice_approvals` | 0 |
| `line_voice_reconfirmations` | 0 |
| `voice_source_assets` | 0 |
| `voice_footage_jobs` | 0 |
| `script_voice_clips` | 0 |
| `registry_characters` | 157 |
| `character_voice_lines` | 6 |
| `SequelizeMeta` | 416 |

That snapshot was taken **before** the 08:08 deploy, so its `SequelizeMeta` count
is 416; the post-deploy measurement in §3 is 417. The Voice Studio counts are
unaffected by that deploy.

**These are historical, not current.** The figures above are true as of
06:26:17 UTC today. This session cannot take a fresh count, so **whether
`line_voice_associations` is still empty right now is unverified.**

An earlier draft argued it must still be zero, because every writer is a
`/api/v1/voice-studio` route and those 404 unless `VOICE_STUDIO=on`. That
argument is sound in its structure but rests on the flag being off, which §7 now
records as **unverified**. It is therefore not offered as a conclusion. The
honest statement of the remaining uncertainty:

- If `VOICE_STUDIO` is off (expected), the count is still 0 and the migration
  adds a column to an empty table: nothing to backfill, nothing to rewrite, no
  row-level risk.
- If `VOICE_STUDIO` were on and the studio had been used in the last 11 hours,
  there could be associations. **The migration's behaviour does not change**: the
  `ADD COLUMN` has no default, so it is catalog-only on PostgreSQL 17 whatever
  the row count, every existing row reads NULL, and no row is rewritten. What
  would change is the acceptance picture, not the risk of the migration.
- Either way, **the migration is safe for both cases.** The count matters for
  what Phase A should expect to see, not for whether to migrate.

**How to close it:** the flag probe in §7 (one authenticated GET, no secret
revealed) settles the flag; a fresh scheduled `db-snapshot` at 06:17 UTC
tomorrow, or a dispatched `db-counts`, settles the count. The Deploy Plan phase
settles neither — it reports the base commit and the pending migration, not rows
or flags (§11). If neither the count nor the flag has been
verified by the time the deploy is authorized, that uncertainty stands and is
recorded here rather than assumed away.

## 5. `registry_character_id` is not on production

Measured, twice, from the Diagnostics output:

- **2026-12-05 06:26 UTC** (`db-snapshot`, extended schema) —
  `line_voice_associations` is listed with exactly **21 columns**: `id`,
  `candidate_id`, `episode_id`, `beat_number`, `line_index`, `occurrence`,
  `speaker_key`, `speaker_written`, `delivery_note`, `words`, `row_hash`,
  `prev_hash`, `next_hash`, `context_hash`, `script_revision`, `created_by`,
  `superseded_at`, `superseded_by`, `created_at`, `updated_at`, `deleted_at`,
  plus two indexes (`line_voice_associations_current`,
  `line_voice_associations_pkey`). **`registry_character_id` is not among them.**
- **2026-12-05 08:10:35 UTC** (`db-schema`, i.e. *after* the current release went
  live) — `line_voice_associations: 21 columns`. **Unchanged.**

Control that the 08:10 report really is post-deploy, rather than a stale copy:
`registry_characters` goes from **209 columns at 06:26** (with `speech_voice`
absent) to **210 columns at 08:10**. The preceding migration
`20261204120000-add-registry-character-speech-voice` did land; the association
column did not.

`registry_character_id` appears **nowhere** in any Diagnostics output file.

## 6. Expected snapshot and migration sequence

The approved path is the Deploy workflow, started by Evoni with
`expected_sha = b12526fe8586c3cb6b75dad9de7aacca133a0803` and, optionally,
`expected_prs = 4017`. Steps in the order the workflow actually runs them:

**Step 0 — before the run (Evoni, by hand, read-only)**

0. The **pre-migration gate probe** of §7A: the two ADMIN status probes against
   the current release, with their results recorded. Both must answer 404. An
   enabled answer stops the release; an unreachable one is reported as
   unverified. No flag is changed either way.

**Build job (runner, nothing touched on production)**
1. Check out the pinned commit; refuse if `main` has moved.
2. *Release summary*: resolves production's baseline from the last successful
   Deploy run, then lists every commit, PR and migration in the range. Expect
   base `5e056ac75…`, 1 commit, PR 4017, 1 migration. `expected_prs`, if given,
   must match exactly.
3. Node 20, install, build the frontend, pack `frontend/dist` as the artifact.

**Deploy job (production environment; waits for Evoni's approval)**
4. Re-check the pin; check configuration; confirm the instance is SSM-managed
   and online.
5. **Plan — read-only, on the box.** This is the preflight that collects the
   migration evidence *before* anything changes: it prints `PLAN_COMMITS=1`,
   `PLAN_MIGRATIONS=1`, `PLAN_MIGRATION=20261205120000-add-line-voice-association-registry-character.js`,
   runs `scripts/check-pending-migrations.js` against the box's current tree
   (which must exit 0), and ends `PLAN_OK=1`. It stops the run on a changed
   migration file, a package change, or a missing `frontend/dist`.
6. Check production is at the release summary's base (`5e056ac75…`).
7. **RDS snapshot** of the canon instance (`RDS_INSTANCE_ID`; the instance is
   misleadingly named `episode-control-dev`), identified
   `deploy-b12526fe8586-<run_id>-<attempt>`.
8. **Wait for the snapshot to be `available`** — polled every 30 s, up to 60
   minutes. Anything else stops the run with nothing on the box changed.
9. **Migrate**, from a staged copy of the commit, while the live tree and the
   API stay on the old code. Expect `MIGRATE_RAN=1` and the one migration above.
   One catalog-only `ALTER TABLE` on an empty table: sub-second, holding
   `ACCESS EXCLUSIVE` only for that moment.
10. Fetch the runner's frontend build; hand it to the box over a 15-minute
    presigned S3 link.
11. **Deploy:** fast-forward the tree and replace `frontend/dist`, keeping a
    dated `dist-backup-…` on the box. The box refuses this unless Migrate
    succeeded for the same `TARGET_SHA`.
12. **Restart** `episode-api-prod-hotfix`, check `/health` on the box, and
    restart `episode-worker` / `episode-voice-worker` **only if they were
    online** (see §7: they are not, so they stay stopped).
13. Public health check against `primepisodes.com`.
14. **Remove older `deploy-*` snapshots** — only now, after a healthy deploy,
    keeping the newest few.
15. Summary, naming the snapshot and the box's previous SHA.

Migrate runs before Deploy on purpose: no process loads models the database
does not match yet. On any failure the run stops and never rolls back by itself.

## 7. Worker and feature-flag state

**Measured** (Diagnostics `overview`, 2026-12-05 08:09:35 UTC):

```
## processes (pm2)
  episode-api-prod-hotfix: online; restarts 16; up 2 min; memory 159 MB; cpu 0%
## services
nginx: active
```

- `episode-api-prod-hotfix`: **online** (it had just been restarted by the
  08:08 deploy).
- `episode-worker`: **not in the pm2 list** — not running.
- `episode-voice-worker` (the footage-only voice worker): **not in the pm2
  list** — not running.

Because step 12 restarts a worker only if it was already online, this release
leaves both stopped. Nothing in it starts a worker.

### Flags: not concluded from empty tables

An earlier draft of this report inferred that `VOICE_STUDIO` is off because every
Voice Studio table holds zero rows. **That inference is withdrawn.** Empty tables
are consistent with the flag being off, but also with it being on and unused, so
they are not evidence of a flag value. The flag state is **unverified** in this
report.

**The approved mechanism that can verify both values.** The Diagnostics workflow
deliberately never prints an `.env` value, `pm2 env` or `pm2 describe`, so no
check in it can read a flag, and none should be added. The safe verification is
**behavioural, through the gated endpoints**, signed in as ADMIN in the browser
(or any authenticated client). Each reveals one boolean and no value, and changes
nothing:

| Probe | Off | On |
| --- | --- | --- |
| `GET /api/v1/voice-studio/status` | 404 `{"code":"VOICE_STUDIO_OFF"}` | 200 `{"data":{"on":true}}` |
| `GET /api/v1/voice-footage/:episodeId/status` | 404 `{"code":"VOICE_FROM_FOOTAGE_OFF"}` | 200 with the episode's job status |

A router-level gate in `voiceStudioRoutes` runs before every route including
`/status`, so the 404 is definitive: it cannot be produced by a missing episode
or a permission problem (those are 403 or a different 404 body). The footage gate
is the conjunction `VOICE_FROM_FOOTAGE=on AND VOICE_STUDIO=on`, so a 404 there
means at least one of the two is off, and it should be read together with the
Voice Studio probe rather than alone.

This probe belongs in the Phase A acceptance checklist (§9), i.e. **after** the
deploy. Before the deploy it can be run exactly as it stands, against the current
release, since both endpoints exist today — the deploy does not create them.

**Expected behaviour while Voice Studio is off**

- *API:* every route under `/api/v1/voice-studio` answers **404** with
  `{"success": false, "error": "Voice Studio is not switched on", "code":
  "VOICE_STUDIO_OFF"}`. The gate precedes `requireAuth`-protected handlers, so
  no identity work, database read or AI call happens.
- *Frontend:* `VoiceStudio` renders its `vs-load-error` panel reading "Voice
  Studio isn't switched on yet. Until it is, the Teleprompter keeps using the
  voice clips recorded on the Script tab." On the off code the **Try again**
  button is deliberately suppressed, so there is no retry loop. The Dialogue
  Library, and therefore every identity control added by this release, is never
  mounted.
- *Script tab, unchanged:* `scriptVoiceClipRoutes` freezes the old voice clips
  with a 409 `VOICE_CLIPS_FROZEN` **only while Voice Studio is on**. With it off,
  recording, replacing and removing Script-tab clips keeps working as it does
  today. This is a reason activation must stay a separate, deliberate decision:
  switching the flag on changes the Script tab's behaviour as well.
- *Footage:* every route under `/api/v1/voice-footage` answers 404
  `VOICE_FROM_FOOTAGE_OFF`, and `episode-voice-worker` is not running (measured
  above).

**This release introduces no new flag**, and must not change either value. Every
new code path sits behind the same `VOICE_STUDIO` gate. The deploy sequence in §6
contains no flag edit and no worker start; a worker is restarted only if it was
already online, and neither is.

**Landing state after deploy:** the column exists and is unused; the Dialogue
Library remains unreachable; producers see no change on either the Voice or the
Script tab.

## 7A. Operational rule: the pre-migration gate probe

Evoni's rule of 2026-12-05, binding on the deploy run. **Before the migration
step and before any code switching**, the ADMIN status probes of §7 are
performed against the *current* release, and their results are recorded.

| Probe result | Meaning | What happens next |
| --- | --- | --- |
| 404 `VOICE_STUDIO_OFF` **and** 404 `VOICE_FROM_FOOTAGE_OFF` | Both gates are closed | The deploy may proceed on a separate authorization |
| 200 from `/api/v1/voice-studio/status` | Voice Studio answers as **enabled**, which is not expected | **Stop. Report it.** Do not migrate, do not deploy, do not switch the flag back |
| Probe unreachable, refused, or any other answer | **Unverified** | Report it as unverified. Do **not** infer a disabled flag from the absence of an answer, and do not proceed on that inference |

Three rules that admit no exception:

1. **Never change a flag to make the preflight pass.** The probe is a
   measurement, not a step to be satisfied. If the gate is open, the correct
   response is to stop and tell Evoni, not to close it and carry on; switching
   `VOICE_STUDIO` off would itself be an unauthorized flag change, and it would
   unfreeze the Script-tab clips mid-deploy.
2. **Preserve the Script-tab recording workflow.** `scriptVoiceClipRoutes`
   freezes the old voice clips with 409 `VOICE_CLIPS_FROZEN` only while Voice
   Studio is on. Recording, replacing and removing Script-tab clips must keep
   working across the whole release, and that is checked explicitly in Phase A.
   Nothing in this release touches that code; the risk would come only from a
   flag moving.
3. **An inconclusive probe is not a pass.** It is reported as unverified and
   carried into the go/no-go decision as an open item.

### Observable gate state is not the environment variable

The probe reports the **gate state**: what the running API does when asked. That
is what matters operationally, and it is all this session or any browser can see.
It is *not* a reading of the environment variable, and the two must not be
conflated in any report:

- **Independently observable (what the probe gives):** whether
  `/api/v1/voice-studio/*` serves or 404s, and whether
  `/api/v1/voice-footage/*` serves or 404s, for an authenticated ADMIN, right
  now, against the running process.
- **Not observable here (the underlying values):** the literal strings in
  `VOICE_STUDIO` and `VOICE_FROM_FOOTAGE` in the box's `.env` or in the pm2
  process environment. Diagnostics never prints them by design, and nothing in
  this plan asks for them.

Three consequences worth stating, because they are where a conflation would
mislead:

- The Voice Studio gate is read from `process.env` **per request**, so the gate
  state reflects the value the *running process* was started with. A value
  edited in `.env` without a `pm2 restart --update-env` would not show in the
  probe; equally, a restart could change the gate state without any file
  changing in the release.
- The footage gate is a **conjunction** (`VOICE_FROM_FOOTAGE=on AND
  VOICE_STUDIO=on`), so its 404 identifies no single variable. Only read together
  with the Voice Studio probe does it narrow anything.
- A closed gate is therefore evidence that *the feature is not reachable*, which
  is exactly the property the release needs. It is not a claim about a variable's
  value, and this report makes no such claim anywhere.

## 8. Rollback procedure (data-preserving)

The release adds one nullable column to an empty table, so there is nothing to
undo in the data. The schema change is **additive and is preserved by every path
below.**

### 8.1 When a rollback is required

Rolling back is the answer to a *failure of the deployed release*, not to a
failure inside the deploy. Judge it by where the run stopped:

- **The run stopped before step 9 (Migrate).** Nothing on production changed.
  No rollback: read the run summary, fix the cause, start a new run.
- **The run stopped after Migrate but before or during Deploy.** The schema is
  ahead of the code, which is harmless here (the old code never names the new
  column). No rollback is required; the run may be repeated for the same target.
- **Rollback is required** when the release is live and one of these holds:
  the API fails `/health` or the public health check after the restart; ADMINs
  cannot load Producer Mode, the Script tab or a character profile; the
  Script-tab voice clips stop accepting recordings (which would mean
  `VOICE_STUDIO` was switched on inadvertently — see §7); or any Phase A
  acceptance step in §9 fails.
- **Rollback is *not* required** for anything confined to the Dialogue Library
  or identity resolution, because with the flag off none of it is reachable.
  Fix that forward.

### 8.2 The approved rollback: revert the PR and deploy the revert

This is the default and the only path that should be used unless the site is
down. Runbook §6, "Preferred": revert PR #4017 on GitHub, merge the revert, and
run the Deploy workflow on it. It deploys the revert like any other commit, with
its own snapshot and approval.

- **The migration file must stay.** A revert commit removes the model, service,
  route and frontend changes and leaves `src/migrations/` exactly as it is. A
  range that deletes, modifies or renames a migration file **stops in Plan** by
  design.
- The column survives the revert, unused and nullable. That is correct and
  intended: the old code never selects it.
- Because Migrate runs before Deploy, the old code has already been running
  against the new schema, so going back to it needs no schema change at all.

### 8.3 Emergency containment only: manual git reset on the box

**Not a rollback procedure — containment**, for the case where the site must
come back before a revert can be reviewed and merged. Evoni's action, on the
box, as `ubuntu` in `/home/ubuntu/episode-metadata`:

1. `git reset --hard 5e056ac7550b8ed9d2abd4781735ac5d4277ace1`
2. restore `frontend/dist` from the deploy step's `dist-backup-…-<sha12>`
3. `pm2 restart episode-api-prod-hotfix`, then check `/health`

Leave `episode-worker` and `episode-voice-worker` stopped. This leaves `main`
still carrying the commit, so the next Deploy run ships it again until a revert
is merged; it is therefore a bridge to §8.2, never the end state. The database
stays migrated.

### 8.4 Boundaries that hold in every case

- **Never run the migration's `down`.** It is the runbook's standing rule, and it
  applies here even though `down` is narrow (it drops only this column) and today
  would lose nothing against an empty table: the moment any identity has been
  recorded it is destructive, and no rollback path above needs it. Not in a
  rollback, not in containment, not to "clean up".
- **Snapshot restore** (`deploy-b12526fe8586-…`) is only for *damaged data*. It
  creates a new instance and loses every write since the snapshot was taken. An
  additive nullable column on an empty table cannot damage data, so this path
  should not be reached.
- **Not applicable:** the Camera Roll make-safety containment (runbook §6.1).
  Both the target and the rollback target are far past #3739.
- **The only destructive operation in the whole sequence** is step 14's pruning
  of older `deploy-*` RDS snapshots, which the workflow performs itself after a
  healthy deploy and which keeps the newest few.

## 9. ADMIN browser acceptance checklist

### Phase A — immediately after the deploy, flag still off

1. `https://primepisodes.com/health` → 200, `"status":"healthy"`,
   `"environment":"production"`, `"database":"connected"`.
2. **Verify both flags (the §7 probe).** Signed in as ADMIN:
   `GET /api/v1/voice-studio/status` must answer **404
   `VOICE_STUDIO_OFF`**, and `GET /api/v1/voice-footage/<an episode id>/status`
   must answer **404 `VOICE_FROM_FOOTAGE_OFF`**. A 200 from either means the
   deploy changed a flag, which it must not: stop and treat it as a §8.1
   rollback trigger. Record both results — this is the measurement that closes
   the uncertainty in §4 and §7.
3. Open any episode, then `/episodes/:episodeId/voice`. Expect the switched-off
   panel ("Voice Studio isn't switched on yet. Until it is, the Teleprompter
   keeps using the voice clips recorded on the Script tab.") with **no Try again
   button**. No console errors.
4. Open a Registry Character's profile and confirm the speech-voice panel from
   #4016 still renders unchanged.
5. Open Producer Mode and one episode's Script tab. Confirm the producer-facing
   pages are unchanged, **and that recording a Script-tab voice clip still
   works** — a 409 `VOICE_CLIPS_FROZEN` there would mean Voice Studio was
   switched on (§7).
6. Confirm no new `ai_usage_logs` rows are attributable to any of the above.
   Identity resolution makes no AI call.

### Phase B — only under a separate authorization that switches `VOICE_STUDIO=on`

6. Voice Studio → an episode with a script → the Dialogue Library lists the
   script's lines.
7. A line whose speaker key matches **exactly one** live in-show character:
   the character's name and "This speaker is this character."; the
   voice-configured badge reflects whether a speech voice is bound. No action
   needed.
8. A line whose speaker key matches **two** characters (the show has two live
   registries): the ambiguity message and a chooser listing both with their
   registry titles. Nothing resolves itself.
9. A line whose speaker matches **none**: "No character in this show answers to
   this name." Tie a take to it anyway — the tie must succeed.
10. **Finding 1 regression:** a line with two takes, one identified and one not.
    Both rows must be visible with their own state, and the identified one must
    not hide the other's actions.
11. **Finding 2 regression:** confirm identity on one take only. The other
    take must be untouched, and the view must refresh from the server.
12. **Two-step mismatch:** choose a character whose key differs from the
    script's speaker. The first attempt warns; confirming records it. Then
    rename that character and retry a stale confirmation — a fresh warning must
    appear.
13. **Approval is not disturbed:** approve a take, then fill its identity. The
    approval must stay approved, with no re-confirmation prompt.
14. **Supersession still holds:** re-associate that take to a different line.
    The old association supersedes and the approval invalidates, as before.
15. At 375px width the identity row wraps and both actions stay reachable.
16. Prime's refusal is unchanged: a Prime line still cannot be associated.

## 10. Fallback read-only SQL

Not run by this session, and no credential requested. Every statement is a
`SELECT`; run as `prime_readonly`. Items 1-3 and 5 read catalog only.

```sql
-- 1. the column, before and after the migration
SELECT column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'line_voice_associations'
 ORDER BY ordinal_position;

-- 2. the foreign key: confdeltype 'r' is ON DELETE RESTRICT
SELECT conname, confdeltype, pg_get_constraintdef(oid) AS def
  FROM pg_constraint
 WHERE conrelid = 'line_voice_associations'::regclass AND contype = 'f';

-- 3. proof no table rewrite happened (expect false / NULL)
SELECT attname, atthasmissing, attmissingval
  FROM pg_attribute
 WHERE attrelid = 'line_voice_associations'::regclass
   AND attname = 'registry_character_id';

-- 4. the counts
SELECT (SELECT count(*) FROM line_voice_associations) AS associations,
       (SELECT count(*) FROM line_voice_associations
         WHERE deleted_at IS NULL AND superseded_at IS NULL) AS current_associations,
       (SELECT count(*) FROM line_voice_candidates) AS takes,
       (SELECT count(*) FROM line_voice_approvals) AS approvals,
       (SELECT count(*) FROM registry_characters WHERE deleted_at IS NULL) AS live_characters;

-- 5. the ledger around this release
SELECT name FROM "SequelizeMeta"
 WHERE name LIKE '202612%' OR name LIKE '202611%'
 ORDER BY name;

-- 6. after the migration: how many identities are recorded (expect 0 until the
--    Dialogue Library is used)
SELECT count(*) AS with_identity
  FROM line_voice_associations
 WHERE registry_character_id IS NOT NULL;
```

## 11. Where a fresh measurement can come from

No new system is needed, and none was built. Three approved sources already
cover everything above:

1. **The Deploy workflow's own Plan phase** (§6 step 5) — the release preflight.
   It runs read-only on the box, before the snapshot and before Migrate, names
   every pending migration, and stops the run if the ledger disagrees with the
   deployed code. This is the step that collects the evidence immediately before
   the migration.
2. **The scheduled Diagnostics `db-snapshot`**, 06:17 UTC daily, which refreshes
   every count and the full column list into `latest-db-snapshot.md`.
3. **Dispatchable Diagnostics checks** `db`, `db-schema`, `db-counts` — these
   would answer §4 and §5 as of right now. Dispatching is not authorized for
   this session and none was dispatched.
4. **The flag probe** in §7 — two authenticated GETs, available today against
   the current release, revealing one boolean each and no secret.

No new verification mechanism was built, and none is needed.

### What the Deploy Plan phase settles, and what it does not

The Plan phase is the pre-migration evidence step. It **does** confirm, read-only
and on the box, immediately before the snapshot and the migration:

- production's current base commit (`old_sha`), which must equal
  `5e056ac7550b8ed9d2abd4781735ac5d4277ace1`;
- the range: `PLAN_COMMITS=1`;
- the pending migration by name: `PLAN_MIGRATIONS=1` and
  `PLAN_MIGRATION=20261205120000-add-line-voice-association-registry-character.js`;
- that the ledger agrees with the deployed code (`check-pending-migrations.js`
  exits 0), stopping the run otherwise.

It **does not** report row counts and **does not** report flag values. So after
Plan, the pending-migration and base-commit facts are settled, while the two
items in §4 and §7 remain open until the Phase A probe. That gap is stated, not
assumed shut.

## 12. Scope of this release

- The release target is **exactly one commit**, `b12526fe8586c3cb6b75dad9de7aacca133a0803`,
  carrying **PR #4017 only**. `main` is at that commit and nothing has entered
  since the merge.
- **This document's own branch is a review artifact and is not part of the
  release.** It sits on `claude/voice-identity-phase1-release-readiness`
  (commit `e82b4d711`), has no pull request, and must not be merged into `main`
  before the deploy: merging it would move `main` off the approved target and the
  Deploy run's pin would refuse it.
- `claude/speech-voice-identity-association`, the merged source branch, is kept
  at `c6ec89817183a9107394b99b07069c57d33d68e2` and is not deleted.
- Not authorized, and not done: production deployment, production migration, any
  feature-flag change, worker activation, ElevenLabs binding, any provider call.

---

# Phase A acceptance record: **ACCEPTED** (dark-deployment scope)

Accepted by Evoni, 2026-12-05, for Phase A's defined dark-deployment scope: the
release is live, both features remain switched off, and nothing user-facing
changed. Evidence below is split by **who observed it**, because that
distinction is the point of this record — not because anything is outstanding.

- **Independently measured** — observed by an agent session through the approved
  read-only Diagnostics workflow, with run ids.
- **User-confirmed** — performed and reported by Evoni in her authenticated
  ADMIN browser session. No agent session can reach that session, so these are
  her attestation and are not independently reproducible from here. That is a
  statement of provenance, not of doubt.

*Provenance note:* these four results reached this session on 2026-12-05 after
the deployment had completed, so this record carries Evoni's statement that she
performed them on 2026-12-05 and cannot itself establish their timing relative
to the production approval.

## Deployment: successful and verified

Deploy run `47556423342`, target `b12526fe8586c3cb6b75dad9de7aacca133a0803`,
from base `5e056ac7550b8ed9d2abd4781735ac5d4277ace1`. Snapshot
`deploy-b12526fe8586-47556423342-1` (available 19:04:44 UTC, taken before the
migration). `MIGRATE_RAN=1`; `20261205120000-add-line-voice-association-registry-character`
migrated in 0.038 s; `db:migrate exit 0`. API restarted (pm2 restarts 16 → 17);
on-box and public health both healthy with the database connected.
`DEPLOY_FROM=5e056ac755…`, `DEPLOY_BACKUP=~/dist-backup-20261205T190457Z-b12526fe8586`.

## Measured after the deploy (Diagnostics runs 47559148248 and 47559266230)

| Item | Result |
| --- | --- |
| Deployed SHA | `b12526fe8586c3cb6b75dad9de7aacca133a0803`; 0 commits undeployed, 0 files modified on the box, no unfinished-deploy marker |
| Migration ledger | 418 applied; 409 files; **0 pending**; latest applied is the new migration by name |
| New column | `line_voice_associations`: **22 columns** (21 before the deploy); `registry_characters` unchanged at 210; 243 tables, none created |
| Application health | public 200 in 0.12 s, `"status":"healthy"`, `"database":"connected"` |
| Workers | `episode-api-prod-hotfix` online; `episode-worker` and `episode-voice-worker` both absent from pm2 — **still stopped** |

## USER-CONFIRMED (Evoni, authenticated ADMIN browser, 2026-12-05)

Reported by Evoni as completed successfully. Recorded as her confirmation; not
independently agent-verified, and not reproducible from an agent session.

| # | Check | Result she reports |
| --- | --- | --- |
| 1 | `GET /api/v1/voice-studio/status` | **404 `VOICE_STUDIO_OFF`** — gate closed |
| 2 | `GET /api/v1/voice-footage/:episodeId/status` | **404 `VOICE_FROM_FOOTAGE_OFF`** — gate closed |
| 3 | Script tab and existing recording controls | Remained accessible |
| 4 | Lala's Speech Voice panel | Rendered; her voice remains unconfigured |

Both gates are therefore **confirmed closed**, and §7A's required result is met
on her observation. Note on reading item 2: the footage gate is the conjunction
`VOICE_FROM_FOOTAGE=on AND VOICE_STUDIO=on`, so its 404 identifies no single
variable on its own; taken with item 1 it confirms the footage feature is
unreachable.

## Limitations that stay explicit

These are not open action items. They are the boundary of what the acceptance
covers, and the record must not be read as claiming more.

1. **No actual Script-tab recording write was tested.** Item 3 confirms the tab
   and its controls are accessible — a read. Whether a write succeeds, i.e. that
   it does not return 409 `VOICE_CLIPS_FROZEN`, was deliberately not exercised:
   testing it means creating or altering a recording, which was not authorized.
   Supporting evidence rather than proof: `script_voice_clips` is unchanged at 15
   columns, `scriptVoiceClipRoutes` was untouched by this release, and its freeze
   fires only while Voice Studio is on — which item 1 confirms it is not.
2. **No enabled Voice Studio browser interaction was tested.** Everything this
   release adds — the Dialogue Library's identity rows, per-take confirmation,
   the two-step mismatch, the lookup-failure states — is behind the closed gate
   and has never run in production. It is covered by automated tests only
   (see the Phase 1B assessment below). This is the intended dark-deployment
   state, not a gap in acceptance.
3. **The production foreign key was not directly queried.** The migration adds
   the column and `REFERENCES registry_characters(id) ON DELETE RESTRICT` in one
   `ALTER TABLE` inside one transaction, so the measured 22 columns implies the
   constraint — a failure would have rolled back to 21 — and the identical
   statement is proven against PostgreSQL 17 in CI (`confdeltype = 'r'`). That is
   atomic-migration plus CI evidence, **not a production query.** The
   `pg_constraint` statement in §10 settles it directly whenever wanted.
4. **Lala's binding is her reading, not a row this session read.** Item 4 is
   user-confirmed. No dispatchable read-only check returns row values, and none
   was inferred here.

## Why the split exists

Two causes, neither a defect to work around. **A cloud agent session has no
authenticated ADMIN session and no network route to production**, so every
browser-level check is necessarily the owner's. And **the dispatchable read-only
checks report counts, names and schema shape by design** — never row values,
never constraint definitions — which is why Lala's binding and the foreign key
sit outside the measured column. No credential, network or diagnostics change is
proposed for either.

## Not done, and not authorized

Voice Studio and Voice From Footage remain switched off and unchanged; no worker
started; no ElevenLabs voice bound; no conversion; no AI Gateway change; no
recording created or altered; no further backend or frontend change. This
document's branch remains unmerged.

**Phase A is closed** for its dark-deployment scope. What remains is not Phase A
work: it is the evidence question for enabling the feature, assessed next.

---

# Phase 1B evidence assessment

What Phase 1B exercises that Phase A could not: the identity feature **with the
gate open** — the Dialogue Library's identity rows, per-take confirmation, the
two-step mismatch, the lookup-failure states, and the server write path under
real ADMIN use against the real registry. Phase A deliberately proved none of
that, so the question is what the existing automated coverage already settles
and what only enabled use can.

## Existing coverage (measured, all green at the deployed SHA)

| Suite | Tests | What it covers |
| --- | --- | --- |
| `tests/unit/utils/speechVoiceIdentity.test.js` | **64** (runner-reported) | the pure matcher, no I/O |
| `tests/integration/voiceStudioIdentity.integration.test.js` | 27 (source-counted) | service and route against real PostgreSQL |
| `tests/integration/voiceStudioIdentityMigration.integration.test.js` | 5 (source-counted) | the migration, on PostgreSQL 15 **and** 17 |
| `frontend/.../DialogueLibrary.identity.test.jsx` | **17** (runner-reported) | the component in jsdom, API mocked |
| `frontend/src/lib/voiceStudioView.test.js` | **11** (runner-reported) | the read-model shaping |
| **Total** | **124** | `Tests` 1309 suites / 18 268 tests green; PG 17 job 4 suites / 42 tests |

*Count provenance (reconciled 2026-12-05).* An earlier draft of this assessment
put the matcher suite at 42 and the total at 102. **That was wrong**: 42 came
from a pattern match over the source that missed tests whose declaration does
not start the line. The runner is authoritative — `npx jest
tests/unit/utils/speechVoiceIdentity.test.js` reports `Tests: 64 passed, 64
total`, and `npx vitest run` reports 17 + 11 = 28 for the two frontend suites.
The two integration figures are still source-counted, because running them needs
a database; the PG 17 job's `suites 4; tests 42` corroborates the migration
suite's 5 within its own total. **64 was the original figure and it stands.**

## Settled by existing evidence

1. **The resolution rules.** Show boundary applied before ambiguity; exact
   normalised keys only; never the first match; the UUID is the identity;
   identity is independent of voice readiness. A same-key character in another
   show neither wins nor creates ambiguity; a show-less registry is never in
   scope; a soft-deleted character is not a candidate.
2. **No trust in the client.** Every client-supplied character id is
   revalidated inside the write transaction.
3. **Approval safety.** An identity-only fill leaves an approval exactly as it
   was; re-association still supersedes and still invalidates.
4. **Concurrency.** Two confirmations at once (one wins, nothing overwritten),
   and a confirmation racing a re-association (one current association,
   self-consistent).
5. **Non-blocking under registry failure**, with `lookup_failed` never reported
   as `not_found` and nothing falsely resolved.
6. **Acknowledgement binding.** A rename between warning and confirmation warns
   afresh; an acknowledgement reviewed at one line does not confirm another.
7. **Per-take independence.** Takes are confirmed one at a time; one failing
   leaves the others untouched; recorded and unrecorded takes coexist.
8. **The migration on production's major**, including the catalog-only add and
   the restricted foreign key.

## Not settled — what only enabled use can establish

- **(a) No real browser has rendered the Dialogue Library.** The 17 component
  tests are jsdom with a mocked API: they prove the component's logic, not
  layout, focus order, or that real API payloads match the shapes they assume.
  The view tests narrow this but do not remove it.
- **(b) No end-to-end path.** Nothing drives browser → nginx → Express →
  PostgreSQL. Integration tests call the service and route directly.
- **(c) Production data has never met the matcher.** This is the largest gap.
  The show with two live registries, 157 characters and the four historical
  `character_key` shapes are exactly the conditions ambiguity and mismatch were
  designed for, and they are proven only on fixtures. It is also the cheapest to
  close: one read-only `studioView` GET with the gate open shows it, writing
  nothing.
- **(d) The Script-tab freeze interaction is untested.** Opening the gate flips
  `scriptVoiceClipRoutes` to 409 `VOICE_CLIPS_FROZEN`. No test covers an ADMIN
  meeting that mid-session, and it changes Evoni's own recording workflow. This
  one needs planning, not just testing.
- **(e) Performance unmeasured.** `studioView` went from 11 to 12–13 queries;
  never measured against a real episode's script on production hardware.
- **(f) No coverage claim is available.** `coverageThreshold.global` in
  `jest.config.js` is all zeros, so coverage is collected and never enforced.
- **(g) Lookup failure is simulated by renaming the table**, not by a dropped
  connection, a statement timeout, or a failure arriving mid-race.

## Suggested 1B sequence, cheapest evidence first

1. **Read-only with the gate open:** load `studioView` for one episode, change
   nothing. Closes (c), exercises (a) and (b) partially, and is reversible by
   closing the gate again.
2. **One write:** confirm one identity on one take on a line that does not
   matter. Closes the write path end to end.
3. **Plan for (d) before either:** decide what happens to Script-tab recording
   while the gate is open, since that is a workflow change rather than a test.

None of this is authorized by the Phase A acceptance, and no part of it was
performed.

---

# Phase 1B testing-environment and workflow audit (read-only)

Read-only audit, 2026-12-05. Nothing was created, changed, activated or written.
The earlier suggestion to open the gate in production for a read-only
`studioView` request is **withdrawn**: the freeze is a side effect of the flag,
not of the request, so a read-only request is not a read-only change.

## 1. An isolated environment already exists: the dev box

`docs/runbooks/dev-environment.md`, Tasks #3716 / #3717 / #3781. **Recommendation:
exercise Voice Studio there, not in production.** What makes it genuinely
isolated:

| Property | Dev box |
| --- | --- |
| Database | **Its own local PostgreSQL 17** (`episode_metadata`, role `episode_dev`), bound to `127.0.0.1` only |
| Production DB credential | **None on the box** since 2026-11-05. Its only production database access is `episode-metadata/dev/refresh-readonly` (`dev_refresh_ro`: SELECT only, read-only sessions, connection limit 2) used by the refresh |
| Data | A copy of production, restored by `refresh-dev-db.sh` (`pg_dump` read-only, session/token tables cleared, row counts compared) |
| App | pm2 `episode-api` on `127.0.0.1:3002`, `NODE_ENV=production` (pinned three ways), nginx serving `https://dev.primepisodes.com` |
| Workers | `ecosystem.dev.config.js` defines **only** `episode-api` and `episode-worker`. There is no `episode-voice-worker` on dev at all, and the dev worker is **off by default** (`GENERATION_WORKER_ENABLED` unset) |
| Providers | **No AI or media API key.** AI features return 503. `voiceStudioService` makes no provider call of any kind — no ElevenLabs, no Anthropic |
| Deploy path | SSM by instance tag, GitHub OIDC, no SSH, no static AWS keys |

So **item 5 is answered: yes, with workers stopped and with no provider access
— both are the dev box's default state, not something to arrange.**

**One hard limit.** The box role can **read** the five `-dev` buckets and
**cannot write or delete** in them, and S3 bucket names are listed as "not
configured". Voice Studio's intake (`POST /:episodeId/sources`) uploads to S3
after probing with `ffprobe`, so **the upload path cannot work on dev**
(`AccessDenied`). `legacy-import` is also out, since it downloads and probes.
The acceptance plan below therefore avoids media entirely.

## 2. Script tab → Voice Studio functionality comparison

Script tab, `scriptVoiceClipRoutes` + `scriptVoiceClipsService`:
`GET /:episodeId` (`listClips`), `POST /:episodeId` (`saveClip`),
`DELETE /:episodeId/:clipId` (`removeClip`). The two writes carry the `frozen`
middleware; **the read does not.**

| Script-tab capability | With Voice Studio on | Verdict |
| --- | --- | --- |
| List a line's clips | Unaffected — `listClips` is not frozen | **Available** |
| Teleprompter playback | Switches source entirely: approved studio takes only, and the old clips **never** play. A line with no approved take is silent | **Fully replaced** |
| Record a line's audio | `saveClip` → 409 `VOICE_CLIPS_FROZEN`. The studio equivalent is a four-step flow: upload source → create take → associate to the line → approve | **Partially replaced** — the capability exists, the one-step workflow does not |
| Replace a clip | New take + approve, with supersession and approval invalidation | **Partially replaced** |
| Remove a clip | `removeClip` → 409. Studio equivalent: remove take / revoke approval | **Partially replaced** |
| **Record from the microphone, in the page** | **Voice Studio has its own recorder.** `LineDetail` imports `useVoiceRecorder` (`frontend/src/hooks/useVoiceRecorder.js`), renders a **Record** button, and saves with `kind: 'recorded'` through `voiceStudioApi.uploadSource(episodeId, { blob, type }, 'recorded')`; `source_kind` includes `recorded`. | **Fully replaced** |
| Bring old clips forward | `POST /:episodeId/legacy-import` exists and imports `script_voice_clips` into sources and takes | **Covered** (but needs S3 download + ffprobe) |

### CORRECTION (2026-12-05): the "missing microphone" finding was wrong

An earlier version of this audit reported that Voice Studio has no microphone
capture and that enabling it leaves the Script tab's mics visible over a frozen
save. **Both halves were wrong, and the finding is withdrawn.** It came from
searching only `frontend/src/components/VoiceStudio/` and `VoiceStudio.jsx` for
`getUserMedia`/`MediaRecorder`, while the recorder lives in a shared hook
outside both directories. What the code actually does:

1. **Voice Studio records.** `LineDetail.jsx` imports `useVoiceRecorder` from
   `frontend/src/hooks/useVoiceRecorder.js`, renders a **Record** button beside
   **Upload**, and saves the captured blob as a `recorded` source. The recording
   transition is already built (B2b), not missing.
2. **The Script tab hides its own mics when the studio is on.** `EpisodeScriptTab`
   calls `voiceStudioMode()` and lists the old clips **only** when the mode is
   `off`; otherwise `voiceReady` stays `null`, and the mic controls are gated on
   `canVoice = !!voice && voice.ready === true`. Its own comment states the
   intent: "With Voice Studio on (or its status unknown) the old clips are
   neither listed, played nor recorded here: lines are recorded in Voice Studio
   (B2b)." An unknown mode also hides them, so the gate fails safe.
3. **The 409 is a backstop, not the normal path.** `VOICE_CLIPS_FROZEN` is
   reachable only when a client acts on a stale cached mode — for instance the
   flag flips while a page is open. It is still unhandled in the frontend
   (`voiceClipsApi`'s only 409 pattern, `isNotReady`, is keyed to
   `MIGRATION_PENDING`), so such a save fails with the server's text and no
   client mapping.

**What remains is genuinely small, and is not a blocker.** With the studio on,
the Script tab's mics disappear **with no note explaining where recording went**:
the `script-voice-off` note renders only for `ready === false`, which is the
migration-pending case, not this one. So a producer sees the controls vanish
silently. Two one-line-class improvements would close it — a note pointing to
Voice Studio when the mode is on, and a client mapping for
`VOICE_CLIPS_FROZEN`. Neither was implemented, and neither is required before
activation.

**There is therefore no recording-transition design to propose:** the transition
exists. The outstanding question is a UX note, not an architecture.

## 3. Risks

| Risk | Assessment |
| --- | --- |
| **Authentication** | Dev signs in against **production's Cognito pool and app client** (no dev pool, Evoni 2026-11-10). A dev login is a real production auth event, and anyone who can sign in to production can sign in to dev. No data risk; it is not an isolated identity boundary |
| **Episode data** | Dev holds a **copy of production data**. Writes there never reach production, but the next refresh **destroys** anything added, so synthetic rows are disposable by design. The copy's freshness is whatever the last refresh left; this session cannot read its date |
| **Approvals** | Approving on dev writes dev rows only. Worth watching deliberately: an identity-only fill must leave an approval untouched, and re-association must still supersede and invalidate |
| **Feature flags** | `VOICE_STUDIO=on` on dev means editing `~/.config/episode-dev/app.env` and `pm2 restart episode-api --update-env`. A dev config change, reversible, and **not** authorized by this audit |
| **Shared database** | None for the app. The only shared surface is the refresh's read-only production role, used by the refresh alone |
| **Unintended production connection** | Structurally prevented for the database (no production credential on the box). Two real production touchpoints remain: **Cognito** (auth) and **S3 reads** of production's media buckets |
| **Naming trap** | Production's RDS instance is named `episode-control-dev` and its media buckets are named `…-dev`. Anything that picks a target by the word "dev" can land on production. Verify by endpoint and instance id, never by name |
| **Box size** | 1.9 GiB RAM + 1 GiB swap. The frontend is built off the box because building on it exhausted memory once |

## 4. Smallest realistic browser acceptance scenario

On the dev box, with the gate open there and nowhere else. It avoids S3 and
`ffprobe` by inserting synthetic rows directly into the **local** database, which
is what makes it feasible at all.

**Setup (SQL on the dev box's local database, no media):**
1. One synthetic `voice_source_assets` row: a plausible `s3_key` that need not
   exist, `source_kind`, a sha256, a duration. Nothing plays it; a take with no
   playable audio already renders as a note.
2. Two synthetic `line_voice_candidates` from that source — enough to prove
   per-take independence, which is the finding-1 and finding-2 regression.
3. Pick **one** episode from the production copy whose script has: a line whose
   speaker matches exactly one live in-show character; a line whose speaker
   matches **two** (the show with two live registries makes this real, which is
   the whole point of using the copy); and a line matching none.

**Browser, as ADMIN on `https://dev.primepisodes.com`:**
4. Open Voice Studio → Dialogue Library. Confirm the three lines show resolved /
   ambiguous / not-found with the right words, from **real registry data**.
   This alone closes gap (c).
5. Associate take 1 to the resolved line; confirm the identity is recorded by
   UUID and the display is right.
6. On the ambiguous line, confirm the chooser lists both characters with their
   registry titles and that nothing resolved itself.
7. Choose a character whose key differs from the speaker: confirm the two-step
   warning, then confirm it records.
8. Associate take 2 to the same line as take 1: both rows visible, each with its
   own actions; confirm one and check the other is untouched.
9. Approve take 1, then fill identity on it: the approval must be unchanged.
10. Re-associate take 1 to another line: supersession and approval invalidation.
11. At 375px, check the identity row wraps and both actions stay reachable.
12. Observe the freeze deliberately: with the gate open, try a Script-tab
    recording **on dev** and watch the unhandled 409 described above. That is
    the evidence for the decision, not a test of a fix.

**Teardown:** close the gate on dev, or simply run a refresh, which replaces the
local database wholesale.

**What this still does not cover:** the real upload path (S3 write denied on
dev), playback of real audio, performance against a long script on production
hardware, and anything about production's own gate state.

---

# Controlled dev test plan (prepared, not executed)

Nothing below was performed. No flag changed, no row written, no process
restarted, on dev or anywhere else.

## Design rule

Catalog rows (shows, registries, characters, episodes with their script) are
created the way the integration suite already creates them. **Takes,
associations and approvals go only through the service or the HTTP API**, never
by hand, so supersession, approval invalidation and the context-hash checks are
exercised rather than bypassed (requirement 3).

**The one deviation, and why.** `studio.createSource` probes with `ffprobe` and
uploads to S3, and the dev box role **cannot write** to the `-dev` buckets. So a
single synthetic `voice_source_assets` row is inserted by SQL. A source asset is
not an association or an approval; its own invariant ("immutable, probed and
hashed") is provenance, not an integrity rule that anything downstream rechecks.
Everything after it — take, association, identity, approval — uses the real code
paths. This also keeps media uploads and audio playback out of the test
(requirement 6).

## Fixtures to reuse, verbatim in shape

From `tests/integration/voiceStudioIdentity.integration.test.js`:

- `addRegistry(title, showId)` — one INSERT into `character_registries`.
- `addCharacter(registryId, key, name, { speechVoice })` — one INSERT into
  `registry_characters`.
- `makeEpisode({ showId, script })` — one INSERT into `episodes` carrying
  `script_content`, so **no script-save API is needed**.
- Its `SCRIPT` constant, which already contains exactly the cases wanted:
  beat 6 with `Lala:`, `Guest:`, `Mrs. Dubois:`, `Prime:` and an action line.
- `studio.episodeState(sequelize, ep).revision` for the script revision.
- Its `afterAll` block — the FK-safe cleanup order, reused verbatim below.

## Synthetic data (all disposable; no production-copied record touched)

| Row | Purpose |
| --- | --- |
| 1 show, `ident-dev-<date>` | The boundary. Nothing outside it can resolve |
| Registry A "LalaVerse" in that show | The ordinary case |
| Registry B "The LalaVerse Brands" **in the same show** | Makes **ambiguity** real: two live in-show registries, the production shape |
| Registry C in a **second** synthetic show | Proves a same-key character elsewhere neither wins nor creates ambiguity |
| Character `lala` in A, and `lala` in B | The **ambiguous** line |
| Character `stylist` in B | The **mismatch** case: chosen for a line whose speaker label is different |
| No character with key `guest` | The **not-found** line |
| 1 episode with the suite's `SCRIPT` | Supplies all four lines at known positions |
| 1 `voice_source_assets` row (SQL, synthetic key, never fetched) | The only hand-made row |
| 2 takes from it, via `POST /:episodeId/candidates` | Per-take independence |

## Dev-only actions required (item 7) — identified, NOT performed

1. On the dev box, add one line to `/home/ubuntu/.config/episode-dev/app.env`
   (mode 600, owner `ubuntu`): `VOICE_STUDIO=on`.
   `install-dev-app.sh` folds `app.env` into `dev.env`, which the app's `.env`
   symlinks to.
2. `pm2 restart episode-api --update-env` as `ubuntu`, then `pm2 save`.
3. Verify `/health` on the box still reports `"environment":"production"` — three
   mechanisms depend on it and `setup-dev-nginx.sh` refuses without it.
4. Verify the gate is open **on dev only**: `GET /api/v1/voice-studio/status`
   there returns `200 {"on":true}`. **Production must still answer 404.**
5. Do **not** set `GENERATION_WORKER_ENABLED`. `episode-voice-worker` does not
   exist in `ecosystem.dev.config.js`, so there is nothing to stop.

## Browser demonstration of the four cases (item 9)

As ADMIN on `https://dev.primepisodes.com`, Voice Studio → Dialogue Library, on
the synthetic episode. Each case is read from the **live dev registry tables** by
the same `studioView` code production runs:

| Case | Line | Expected |
| --- | --- | --- |
| **Resolved** | `Mrs. Dubois:` after adding `mrs-dubois` to registry A | The character's name and "This speaker is this character."; the voice-configured badge reflecting `speech_voice` |
| **Ambiguous** | `Lala:` | "More than one character in this show answers to this name. Choose which one." plus a chooser listing **both** `lala` characters with their registry titles. Nothing resolves itself |
| **Not found** | `Guest:` | "No character in this show answers to this name." The take still ties |
| **Mismatch** | `Mrs. Dubois:` with `stylist` chosen | First attempt warns with both keys; confirming records it. Then rename `stylist` and retry a stale confirmation → a fresh warning |

Then, through the UI only: two takes on one line, each with its own actions, one
confirmed and the other untouched; approve a take and fill its identity, with the
approval unchanged; re-associate and watch supersession and invalidation; 375px
wrap. Finally, with the gate open on dev, open the Script tab and observe that
its mics are **absent with no explanatory note** — the small finding above,
recorded as evidence rather than tested as a fix.

## Rollback and cleanup (item 8) — dev only

**Data**, in this order (the suite's own order; FKs make any other order fail):

```
UPDATE line_voice_approvals  SET superseded_by = NULL WHERE episode_id IN (:e);
DELETE FROM line_voice_approvals            WHERE episode_id IN (:e);
DELETE FROM line_voice_candidate_revisions  WHERE candidate_id IN (SELECT id FROM line_voice_candidates WHERE episode_id IN (:e));
UPDATE line_voice_associations SET superseded_by = NULL WHERE episode_id IN (:e);
DELETE FROM line_voice_associations         WHERE episode_id IN (:e);
DELETE FROM line_voice_candidates           WHERE episode_id IN (:e);
DELETE FROM voice_source_assets             WHERE episode_id IN (:e);
DELETE FROM episodes                        WHERE id IN (:e);
DELETE FROM registry_characters             WHERE id IN (:c);
DELETE FROM character_registries            WHERE id IN (:r);
DELETE FROM shows                           WHERE id IN (:s);
```

Scoped to the synthetic ids only, on the **local** database. A "Refresh dev data"
run is the belt-and-braces alternative: it replaces the local database wholesale.

**Flag and process:** remove `VOICE_STUDIO=on` from `app.env`,
`pm2 restart episode-api --update-env`, `pm2 save`, then confirm
`GET /api/v1/voice-studio/status` on dev answers **404 `VOICE_STUDIO_OFF`** again
and that the Script tab's mics return. Leave `episode-worker` as it was (off).

**Production is not touched at any step.** No production database credential
exists on the box; the only production surfaces are Cognito sign-in and S3
reads, and neither is written. **No user is created or invited and no
authentication configuration is changed** — the test signs in with an existing
production Cognito account (requirement 5).

## What this plan still does not cover

The real upload path (S3 write denied on dev), playback of real audio,
performance against a long script on production hardware, and production's own
gate state.

---

# Dev test preflight (read-only, 2026-12-05)

Nothing performed. The recording-transition blocker is **withdrawn** and no
recorder will be designed or built: `useVoiceRecorder` + `LineDetail` already
provide it.

## Blocked: no read-only channel to the dev box from this session

**Items 1 and the live half of 2 cannot be measured here.** Three independent
reasons, none of which I propose to change:

- AWS is unusable: `aws sts get-caller-identity` → `InvalidClientTokenId`.
- The network policy refuses both hosts: `primepisodes.com` **and**
  `dev.primepisodes.com` return `CONNECT tunnel failed, 403`.
- The Diagnostics workflow targets the **production** instance
  (`vars.EC2_INSTANCE_ID`) through `PrimeStudios-Diagnostics`. **There is no
  approved read-only diagnostics path to the dev box at all.**

So the dev API's installed SHA, its live pm2 process list, and **the exact
current `VOICE_STUDIO` setting** must be read by Evoni on the box before the
test. The commands, all read-only:

```
git -C /home/ubuntu/episode-metadata rev-parse HEAD
pm2 jlist | node -e '…'            # or: pm2 ls
grep -c '^VOICE_STUDIO=' /home/ubuntu/.config/episode-dev/dev.env   # expect 0
grep -c '^VOICE_STUDIO=' /home/ubuntu/.config/episode-dev/app.env   # expect 0
psql -c 'SHOW server_version' -c 'SELECT current_database(), inet_server_addr()'
curl -s localhost:3002/health
```

**Record the `VOICE_STUDIO` result verbatim, including "absent".** "Absent" and
"`off`" restore differently: absent must be restored by **deleting** the line,
not by writing `off`.

## 2. Database endpoint — configuration of record

Documented and consistent across `install-dev-app.sh`, `ecosystem.dev.config.js`
and the runbook: local PostgreSQL **17** (PGDG, same major as RDS), cluster
`17/main`, `listen_addresses = 'localhost'`, database `episode_metadata`, role
`episode_dev`, credentials in `local-db.env`, `DB_SSL=false`. `ss -ltnp` shows
`127.0.0.1:5432` only. **The box holds no production database credential**; its
sole production database access is `episode-metadata/dev/refresh-readonly`
(`dev_refresh_ro`: SELECT only, read-only sessions, connection limit 2), used by
the refresh and nothing else. The live confirmation is the `psql` line above.

## 3. The test cannot write to production S3 or any production database

Three layers, and the plan does not rely on the weakest:

1. **IAM:** the box role can `s3:GetObject` / `s3:ListBucket` the five `-dev`
   buckets and **cannot write or delete**. Bucket names are "not configured" on
   dev.
2. **No credential:** there is no production database login on the box.
3. **Code path:** every S3 *write* in `voiceStudioService` is inside
   `createSource` (lines 337, 383) and `importLegacy` (`download`, 1179). **The
   plan calls neither.** The identity path — `createCandidate`, `associate`,
   `approve`, `studioView` — contains no S3 call at all.

## 4. No worker will start

`ecosystem.dev.config.js` defines exactly two apps, `episode-api` and
`episode-worker`. **`episode-voice-worker` is not defined on dev**, so it cannot
start there. `episode-worker` is pinned `NODE_ENV: 'development'` and
`GENERATION_WORKER_ENABLED: process.env.GENERATION_WORKER_ENABLED === 'true' ?
'true' : 'false'`; `workerStartup.js` returns `action: 'disabled'` unless the
value is exactly `"true"`. `pm2 restart episode-api --update-env` restarts that
one app; **`pm2 save` only persists the current process list — it starts
nothing.**

## 5. The synthetic source supports identity rendering, with no network call

`studioView` sets `audio_url: take.s3_key ? sourceUrl(take.s3_key) : null`, and
`sourceUrl` → `rawClipMedia.publicUrl`, which is **pure string interpolation**:
`https://${BUCKET}.s3.${REGION}.amazonaws.com/${key}`. No SDK call, no signing,
no request. So:

- Rendering a take **makes no outbound call**, server or client. Audio is
  fetched only if something is played, and nothing auto-plays.
- On dev, `BUCKET`/`REGION` are unset, so the string is a nonsense host. Clicking
  play would fail at DNS. **Do not press play** — it is outside this test
  anyway.
- Identity rendering needs `speaker_key`, the script line, and the registry rows.
  It needs **nothing** from the audio side, which is why the synthetic row is
  sufficient.

## 6. Cleanup and restoration — corrected

**A correction to the plan's step 1.** The inheritance chain is
`app.env` → (at install, by `install-dev-app.sh`) → `dev.env` → (at
`pm2 restart --update-env`) → the process environment, and `.env` is a **symlink
to `dev.env`**. Editing `app.env` therefore does **nothing** until the next
install. Worse, on dev `dotenv` is called with `override` when
`ANTHROPIC_API_KEY` is unset — which is the dev case — so `dev.env` **wins over
pm2's env**.

So: **add `VOICE_STUDIO=on` to `dev.env` only, and leave `app.env` untouched.**
That makes the change take effect on restart, inherits nothing forward, and is
self-clearing: the next dev deploy regenerates `dev.env` from an `app.env` that
never mentioned the flag.

Restoration, in order:

1. Delete the `VOICE_STUDIO` line from `dev.env` — or restore it to exactly what
   the preflight recorded, **absent meaning deleted, not `off`**.
2. `pm2 restart episode-api --update-env`, then `pm2 save`.
3. **Prove the gate closed again:** `GET /api/v1/voice-studio/status` on dev must
   answer **404 `VOICE_STUDIO_OFF`**, and the Script tab's mics must return
   (`canVoice` needs `voiceStudioMode()` to report `off`). Note the frontend
   caches the mode once per page load, so reload before judging.
4. Confirm `grep -c '^VOICE_STUDIO=' app.env` is still `0`.
5. Data: the FK-safe statement order already recorded above, scoped to the
   synthetic ids — or a "Refresh dev data" run, which replaces the local
   database wholesale and is the stronger guarantee.
6. Nothing in any step touches production.

## 7. Cognito: ordinary authentication only

Dev signs in against **production's** user pool and app client (no dev pool;
Evoni, 2026-11-10). The app client has **no secret**, login is server-side
`InitiateAuth` with `USER_PASSWORD_AUTH`, and there are no callback URLs to
register. Self sign-up is off. The plan therefore uses **an existing ADMIN
account to sign in, and does nothing else**: no account created, no invitation,
no group change, no pool or client configuration change, no token handling
beyond the ordinary session. The only side effects of signing in are the
ordinary ones — a real auth event against the production pool, subject to
`loginLimiter` / `refreshLimiter`.

## 8. Why dev reports `environment: "production"`, and what still separates it

**Why.** `NODE_ENV` is the switch for safety behaviour, not a label. With any
other value the app returns **stack traces** in error responses to anyone, skips
the **login and refresh rate limits**, and sets cookies **without `Secure`**. So
the dev API is deliberately pinned to `production` three ways: `install-dev-app.sh`
writes `NODE_ENV=production` into `dev.env` (needed because `dotenv` overrides
pm2's value when `ANTHROPIC_API_KEY` is unset), `ecosystem.dev.config.js` pins
it for `episode-api`, and `deploy-dev-box.sh` fails the deploy — and
`setup-dev-nginx.sh` refuses to run — unless `/health` reports it. **`/health`'s
`environment` field is a safety-mode indicator, not an identity: it must never be
used to tell the two deployments apart.**

**What does distinguish them**

| | Production | Dev |
| --- | --- | --- |
| Database | RDS PostgreSQL 17 (instance misleadingly named `episode-control-dev`) | **Local** PostgreSQL 17 on `127.0.0.1:5432` |
| DB credential | Production login | **None**; only a read-only refresh secret |
| Instance | Production box, tag per Deploy's `EC2_INSTANCE_ID` | Separate box, tag `Name=episode-dev-backend` |
| API binding | Behind nginx on the production host | `127.0.0.1:3002`, loopback only |
| Host | `primepisodes.com` | `dev.primepisodes.com`, its own certificate |
| S3 | Read **and write** | **Read-only** on the five `-dev` buckets |
| AI / media keys | Present | **None**; AI features return 503 |
| `JWT_SECRET` | Production value | **Dev-only** value |
| Workers | `episode-worker`, `episode-voice-worker` defined | **No voice worker defined**; generation worker off by default, pinned `development` |
| Deploy path | Deploy workflow, protected `production`, reviewer + 5-minute timer | `deploy-dev.yml`, role `episode-gha-deploy-dev` |
| Pool size | Production setting | `DB_POOL_MAX=10` for the local server's 30 |

**The one shared surface to keep in mind:** Cognito. Dev is not an isolated
identity boundary.

## Remaining blockers

1. **The preflight's live readings (item 1, and the live confirmation for item 2)
   must be taken by Evoni on the dev box.** No agent session can reach it: no
   AWS, no network route, and no dev diagnostics path exists. Until the current
   `VOICE_STUDIO` value is recorded verbatim, restoration cannot be proven,
   because "absent" and "`off`" are restored differently.
2. Everything else in this preflight is settled from the configuration of record
   and the code, and no blocker was found in it.

---


## Dev live baseline: operator procedure (read-only)

Evoni's rulings of 2026-12-05: "Phase 1B Dev Preflight Ruling", then "Four
Safety Corrections", then the two attempts recorded under *Delivery* below. The
architecture findings earlier in this document are accepted; what remains is a
live read-only baseline of the dev box, taken by Evoni because no agent session
can reach it (AWS credentials are invalid in the session, the network policy
refuses `dev.primepisodes.com`, and the Diagnostics workflow targets the
production instance only).

**This supersedes the versions filed at `4692f6ada` and `eec46c3b0`.** Each is
replaced rather than kept beside the current one, so an uncorrected script
cannot be pasted by mistake. The corrections, in the order they were made:

1. The host check is a **fatal** gate: it ends the run before any database or
   configuration read.
2. A gate counts as closed only on the exact HTTP status **and** the exact JSON
   code. An unrelated 404, a malformed body, an empty body, a 401 or a failed
   request are each NO-GO.
3. An unhealthy application, a voice process in pm2, a voice worker in
   `ecosystem.dev.config.js`, a dirty working tree or any unreadable critical
   state set NO-GO, and the success line is then not printed.
4. Flag declarations are classified, and duplicate, commented-out, conflicting
   or unreadable declarations are detected.
5. The instance id is checked for **shape** before it is compared or printed. A
   host with no instance metadata service answers with an error page, not an
   empty string (measured: AWS CloudShell returns a 404 HTML document, and the
   agent session's proxy returns `Destination IP is in a private/reserved
   range`). Both now read as "no instance id could be read", and at most 40
   characters of the response are echoed.
6. Delivery is no longer one long interactive paste. See *Delivery*.

**No new diagnostics infrastructure, no AWS permission change, no script in the
repository.** The access method already exists: SSM Session Manager to the dev
instance, documented in `docs/runbooks/dev-environment.md` and used by
`.github/workflows/deploy-dev.yml`. The script lives only in this document.

### What it does and does not do

It reads. It runs `curl` against loopback and the instance metadata service,
`git rev-parse` and `git status`, `pm2 ls`, `ss -ltn`, `sha256sum`, one `SELECT`
of server metadata, and `grep` for two named keys in two files. It changes no
flag, restarts nothing, runs no `pm2 save`, inserts no row, creates no recording
and contacts no provider. It writes only scratch files under `/tmp`: the ones it
creates for `curl` bodies it deletes itself, and the script file that delivery
puts there is removed in the last step.

**Credentials.** The database login is sourced into a subshell and passed to
`psql` through `PGPASSWORD`, exactly as `scripts/dev-db/preflight-dev-deploy.sh`
already does; no value is printed. `/_diag/health` reports `DB_HOST`, `DB_NAME`
and `DB_SSL` and no secret, and answers loopback requests only. The only
environment lines printed are `VOICE_STUDIO=` and `VOICE_FROM_FOOTAGE=`, named
in the `grep` pattern — nothing else from either file is read out — and the
integrity check prints `sha256sum` hashes, which expose nothing.

### Delivery

> **Superseded by "Package v2" at the end of this document.** The hashes and procedure
> below describe package v1, which cannot run on the dev box.

**Attempt 1 (2026-12-05) failed twice over, and nothing ran.** The paste went
into AWS CloudShell, which has no `ubuntu` user, so `sudo -u ubuntu` ended it
before the script's first line: `sudo: unknown user ubuntu`. Separately, the
terminal corrupted the paste in transit — the shell's echo shows stray `h`, `u`,
`f` and `"` characters injected inside the heredoc, at four places. Those bytes
are not in the committed script (verified byte-for-byte). Had `sudo` succeeded,
`h   . "$CONF/local-db.env"` would have run as a command named `h`, and the
database section would have reported `__UNREADABLE__` → NO-GO for a reason that
had nothing to do with the box.

A ~200-line interactive paste is therefore not an acceptable transport. The
delivery below replaces it: the script is assembled on the box in five smaller
pieces and **its hash is checked before it is run**, so a corrupted paste is
caught instead of being mistaken for a finding.

**Step 1 — from CloudShell, open a shell on the dev instance.**

```bash
aws ssm start-session --target i-016395bb5f7a51a0b
```

**Step 2 — start a fresh file.**

```bash
rm -f /tmp/vb.sh && umask 022 && : > /tmp/vb.sh && wc -l /tmp/vb.sh
```

**Step 3 — paste these five chunks, in order.** Each is its own command; wait for
the prompt between them. If a chunk errors, start again from step 2.

**Chunk 1 of 5** (30 lines)

```bash
cat >> /tmp/vb.sh <<'P1'
set -uo pipefail
EXPECT_INSTANCE=i-016395bb5f7a51a0b
APP=/home/ubuntu/episode-metadata
CONF=/home/ubuntu/.config/episode-dev
nogo=0
say() { printf '%s\n' "$*"; }
fatal() { say "NO-GO (fatal): $*"; say "=== RESULT: NO-GO. Stopped before any database or configuration read. Nothing was changed. ==="; exit 2; }
nogoif() { say "NO-GO: $*"; nogo=1; }

# --- 1. HOST. Any failure here ends the run before anything else is read. ---
say "=== 1. HOST (fatal gate) ==="
TOK=$(curl -s -m 5 -X PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' || true)
IID=$(curl -s -m 5 -H "X-aws-ec2-metadata-token: ${TOK:-none}" http://169.254.169.254/latest/meta-data/instance-id || true)
# A host with no instance metadata service (CloudShell, a laptop) answers with
# an error page or a proxy message, not an empty string, so the shape is checked
# before the value is compared or printed in full.
IID_SHOWN=$(printf '%s' "${IID:-}" | tr -d '\r\n' | cut -c1-40)
say "instance-id: ${IID_SHOWN:-UNREADABLE}   expected: $EXPECT_INSTANCE"
case "${IID:-}" in
  i-[0-9a-f][0-9a-f]*) ;;
  *) fatal "no instance id could be read, so this host cannot be confirmed as the dev box (it may have no instance metadata service at all)." ;;
esac
[ "$IID" = "$EXPECT_INSTANCE" ] || fatal "this is not the dev instance."
ENVTARGET=$(readlink -f "$APP/.env" 2>/dev/null || true)
say ".env resolves to: ${ENVTARGET:-MISSING}   expected: $CONF/dev.env"
[ "${ENVTARGET:-}" = "$CONF/dev.env" ] || fatal ".env does not resolve to $CONF/dev.env."
say "hostname: $(hostname)"
say "dev-only markers: dev-db=$([ -d /home/ubuntu/dev-db ] && echo yes || echo NO)  nginx-dev-site=$([ -f /etc/nginx/sites-enabled/dev-site-https.conf ] && echo yes || echo NO)"
say "HOST CONFIRMED."

P1
```

**Chunk 2 of 5** (44 lines)

```bash
cat >> /tmp/vb.sh <<'P2'
# --- 2. APPLICATION ---
say ""
say "=== 2. APPLICATION ==="
SHA=$(git -C "$APP" rev-parse HEAD 2>/dev/null || true)
say "dev API SHA: ${SHA:-UNREADABLE}"
[ -n "${SHA:-}" ] || nogoif "the dev application SHA could not be read (critical state unreadable)."
GITOUT=$(git -C "$APP" status --porcelain 2>/dev/null); GITRC=$?
DIRTY=$(printf '%s' "${GITOUT:-}" | grep -c . || true)
say "working tree: ${DIRTY} modified path(s)"
if [ "$GITRC" -ne 0 ]; then nogoif "the dev working tree could not be read (critical state unreadable)."
elif [ "$DIRTY" -ne 0 ]; then nogoif "the dev working tree is dirty (${DIRTY} path(s)); the box is not at a clean commit."
fi
say "--- pm2 ---"
PM2=$(pm2 ls 2>/dev/null || true)
if [ -z "${PM2:-}" ]; then
  say "pm2 UNREADABLE"; nogoif "pm2 state could not be read (critical state unreadable)."
else
  printf '%s\n' "$PM2"
  printf '%s\n' "$PM2" | grep -qi 'voice' && nogoif "pm2 lists a voice process; no voice worker is expected on dev." || true
  printf '%s\n' "$PM2" | grep -q 'episode-api' || nogoif "pm2 does not list episode-api."
fi
if [ -r "$APP/ecosystem.dev.config.js" ]; then
  VW=$(grep -c 'episode-voice-worker' "$APP/ecosystem.dev.config.js" || true)
  say "episode-voice-worker in ecosystem.dev.config.js: ${VW:-0} occurrence(s) (expected 0)"
  [ "${VW:-0}" -eq 0 ] || nogoif "ecosystem.dev.config.js defines a voice worker."
else
  nogoif "ecosystem.dev.config.js is unreadable (critical state unreadable)."
fi
say "--- GET /health (loopback) ---"
HC=$(curl -s -m 10 -o /tmp/h.$$ -w '%{http_code}' http://127.0.0.1:3002/health || echo 000)
HB=$(cat /tmp/h.$$ 2>/dev/null || true); rm -f /tmp/h.$$
say "HTTP $HC  body: ${HB:-<none>}"
case "$HC:$HB" in
  200:*'"status":"healthy"'*'"database":"connected"'*) say "application: healthy, database connected" ;;
  200:*'"database":"connected"'*'"status":"healthy"'*) say "application: healthy, database connected" ;;
  *) nogoif "the application is not demonstrably healthy with its database connected (HTTP $HC)." ;;
esac
say "--- GET /_diag/health (loopback only; no credentials in its body) ---"
DC=$(curl -s -m 10 -o /tmp/d.$$ -w '%{http_code}' http://127.0.0.1:3002/_diag/health || echo 000)
DIAG=$(cat /tmp/d.$$ 2>/dev/null || true); rm -f /tmp/d.$$
say "HTTP $DC"
printf '%s\n' "${DIAG:-<none>}"
[ "$DC" = "200" ] && [ -n "${DIAG:-}" ] || nogoif "/_diag/health did not answer 200 with a body (critical state unreadable)."

P2
```

**Chunk 3 of 5** (37 lines)

```bash
cat >> /tmp/vb.sh <<'P3'
# --- 3. DATABASE ---
say ""
say "=== 3. DATABASE ==="
case "${DIAG:-}" in
  *rds.amazonaws.com*) nogoif "the running process names an RDS host in DB_HOST." ;;
esac
case "${DIAG:-}" in
  *'"DB_HOST":"127.0.0.1"'*) say "process DB_HOST: 127.0.0.1 (as expected)" ;;
  *) nogoif "the running process's DB_HOST is not 127.0.0.1." ;;
esac
case "${DIAG:-}" in
  *'"DB_NAME":"episode_metadata"'*) say "process DB_NAME: episode_metadata (as expected)" ;;
  *) nogoif "the running process's DB_NAME is not episode_metadata." ;;
esac
say "--- server identity, read with the app's own login (never printed) ---"
PG=$(
  set -a
  . "$CONF/local-db.env"
  set +a
  case "${LOCAL_DB_HOST:-}" in
    127.0.0.1|localhost) ;;
    *) echo "__NOT_LOCAL__"; exit 0 ;;
  esac
  PGPASSWORD="${LOCAL_DB_PASSWORD:-}" PGCONNECT_TIMEOUT=10 psql -XAtq \
    -h "$LOCAL_DB_HOST" -p "${LOCAL_DB_PORT:-5432}" -U "${LOCAL_DB_USER:-}" -d "${LOCAL_DB_NAME:-}" \
    -c "SELECT current_database() || ' | ' || coalesce(inet_server_addr()::text,'socket') || ':' || inet_server_port() || ' | PostgreSQL ' || current_setting('server_version');" 2>/dev/null \
    || echo "__UNREADABLE__"
)
say "${PG:-__UNREADABLE__}"
case "${PG:-}" in
  __NOT_LOCAL__) nogoif "the dev database login is not for a local host." ;;
  episode_metadata*127.0.0.1*PostgreSQL\ 17*) say "endpoint, identity and major: as expected" ;;
  *) nogoif "the database is not local PostgreSQL 17 episode_metadata, or could not be read (critical state unreadable)." ;;
esac
say "listening sockets on 5432 / 3002 (expect 127.0.0.1 only):"
ss -ltn | awk 'NR==1 || /:5432|:3002/' || nogoif "the listening sockets could not be read."

P3
```

**Chunk 4 of 5** (50 lines)

```bash
cat >> /tmp/vb.sh <<'P4'
# --- 4. FEATURE FLAGS AS CONFIGURED ---
say ""
say "=== 4. VOICE FLAGS AS CONFIGURED (these two files only) ==="
# Prints, per file and key: the number of real declarations, each one with its
# line number verbatim, and any commented-out line. ABSENT and explicitly set
# are recorded differently, because they are restored differently.
decl_count=0
flagreport() { # $1 file  $2 key  -> echoes "STATE|value"
  local f="$1" k="$2" n c
  if [ ! -r "$f" ]; then echo "UNREADABLE|"; return; fi
  n=$(grep -cE "^[[:space:]]*${k}=" "$f" 2>/dev/null); n=${n:-0}
  c=$(grep -cE "^[[:space:]]*#[[:space:]]*${k}=" "$f" 2>/dev/null); c=${c:-0}
  case "$n" in
    0) [ "$c" -eq 0 ] && echo "ABSENT|" || echo "ABSENT_WITH_COMMENT|${c}" ;;
    1) echo "SET|$(grep -E "^[[:space:]]*${k}=" "$f" | head -1 | sed -e "s/^[[:space:]]*${k}=//" | tr -d '\r' | sed -e 's/[[:space:]]*$//')" ;;
    *) echo "DUPLICATE|${n}" ;;
  esac
}
for k in VOICE_STUDIO VOICE_FROM_FOOTAGE; do
  for f in "$CONF/dev.env" "$CONF/app.env"; do
    r=$(flagreport "$f" "$k"); st=${r%%|*}; val=${r#*|}
    case "$st" in
      ABSENT)              say "$f  $k: ABSENT (restore by DELETING the added line)" ;;
      ABSENT_WITH_COMMENT) say "$f  $k: ABSENT, but ${val} commented-out line(s) mention it:"
                           grep -nE "^[[:space:]]*#[[:space:]]*${k}=" "$f"
                           nogoif "$k in $(basename "$f") has a commented-out declaration; the starting state needs review before anything is changed." ;;
      SET)                 say "$f  $k: SET to [${val}] — verbatim line(s):"
                           grep -nE "^[[:space:]]*${k}=" "$f"
                           decl_count=$((decl_count+1))
                           case "$val" in
                             off|OFF|Off) ;;
                             *) nogoif "$k in $(basename "$f") is set to [${val}], which is neither absent nor off." ;;
                           esac ;;
      DUPLICATE)           say "$f  $k: ${val} DECLARATIONS — all of them:"
                           grep -nE "^[[:space:]]*${k}=" "$f"
                           nogoif "$k is declared ${val} times in $(basename "$f"); which one wins is not something to guess." ;;
      UNREADABLE)          say "$f  $k: FILE UNREADABLE"
                           nogoif "$(basename "$f") is unreadable, so its flag state is unknown (critical state unreadable)." ;;
    esac
  done
done
# Conflict between the two files, for VOICE_STUDIO specifically.
DEVS=$(flagreport "$CONF/dev.env" VOICE_STUDIO); APPS=$(flagreport "$CONF/app.env" VOICE_STUDIO)
say "dev.env vs app.env for VOICE_STUDIO: [${DEVS}] vs [${APPS}]"
if [ "${DEVS%%|*}" = "SET" ] && [ "${APPS%%|*}" = "SET" ] && [ "${DEVS#*|}" != "${APPS#*|}" ]; then
  nogoif "dev.env and app.env declare different VOICE_STUDIO values; the effective value is not safely predictable."
fi
say "--- integrity, so restoration can be proven byte-for-byte (hashes expose nothing) ---"
sha256sum "$CONF/dev.env" "$CONF/app.env" 2>/dev/null || nogoif "the configuration files could not be hashed (critical state unreadable)."

P4
```

**Chunk 5 of 5** (35 lines)

```bash
cat >> /tmp/vb.sh <<'P5'
# --- 5. EFFECTIVE GATE ---
say ""
say "=== 5. EFFECTIVE GATE (unauthenticated loopback; the router gate answers before requireAuth) ==="
VS=$(curl -s -m 10 -o /tmp/vs.$$ -w '%{http_code}' http://127.0.0.1:3002/api/v1/voice-studio/status || echo 000)
VSB=$(cat /tmp/vs.$$ 2>/dev/null || true); rm -f /tmp/vs.$$
say "GET /api/v1/voice-studio/status -> HTTP $VS  body: ${VSB:-<none>}"
case "$VS" in
  404) case "$VSB" in
         *'"code":"VOICE_STUDIO_OFF"'*) say "Voice Studio gate: CLOSED (404 + VOICE_STUDIO_OFF)" ;;
         *) nogoif "Voice Studio answered 404 but not with VOICE_STUDIO_OFF; an unrelated or malformed 404 is not a closed gate." ;;
       esac ;;
  401) nogoif "Voice Studio is ALREADY ON on dev (401 = the gate let the request reach requireAuth)." ;;
  000) nogoif "the Voice Studio probe failed to complete (no HTTP response)." ;;
  *)   nogoif "Voice Studio answered HTTP $VS, which is neither 404 nor 401." ;;
esac
VF=$(curl -s -m 10 -o /tmp/vf.$$ -w '%{http_code}' http://127.0.0.1:3002/api/v1/voice-footage/00000000-0000-0000-0000-000000000000/status || echo 000)
VFB=$(cat /tmp/vf.$$ 2>/dev/null || true); rm -f /tmp/vf.$$
say "GET /api/v1/voice-footage/<zero-uuid>/status -> HTTP $VF  body: ${VFB:-<none>}"
case "$VF" in
  404) case "$VFB" in
         *'"code":"VOICE_FROM_FOOTAGE_OFF"'*) say "Voice From Footage gate: CLOSED (404 + VOICE_FROM_FOOTAGE_OFF)" ;;
         *) nogoif "Voice From Footage answered 404 but not with VOICE_FROM_FOOTAGE_OFF; an unrelated or malformed 404 is not a closed gate." ;;
       esac ;;
  000) nogoif "the Voice From Footage probe failed to complete (no HTTP response)." ;;
  *)   nogoif "Voice From Footage answered HTTP $VF, not 404." ;;
esac

# --- RESULT ---
say ""
if [ "$nogo" -eq 0 ]; then
  say "=== RESULT: BASELINE COLLECTED. Every gate above passed; no NO-GO condition. ==="
  say "Explicit VOICE_* declarations found: ${decl_count} (0 means both flags are absent in both files)."
else
  say "=== RESULT: NO-GO. One or more conditions above failed. Change nothing on the box. ==="
fi
P5
```

**Step 4 — prove the paste arrived intact. Do not skip this.**

```bash
sha256sum /tmp/vb.sh && wc -l /tmp/vb.sh
```

Required, exactly:

```
64adc25cc44ff29b1e17605188d60d77e0cf3044d2e362b5f0c0806e0f541b2e  /tmp/vb.sh
196 /tmp/vb.sh
```

A different hash means the terminal altered the script. Delete it, go back to
step 2, and do not run it: a corrupted script's output is not a baseline.

**Step 5 — run it as the application user.**

```bash
sudo -u ubuntu -H bash /tmp/vb.sh
```

**Step 6 — remove the scratch file.**

```bash
rm -f /tmp/vb.sh
```

If step 5 reports `sudo: unknown user ubuntu` on a host whose instance id *is*
`i-016395bb5f7a51a0b`, stop and report it: the runbook's paths would then be
stale, and the procedure must be corrected against the box rather than against
the document.

### Correction 1: section 1 is a fatal gate

If the instance id is unreadable, not instance-id-shaped, or not
`i-016395bb5f7a51a0b`, or `.env` does not resolve to
`/home/ubuntu/.config/episode-dev/dev.env`, the script prints `NO-GO (fatal)`
and **exits 2 before any database or configuration read**. The `psql` call, the
`/_diag/health` call and both `grep`s over the environment files are all after
that gate. Exercised twice: on the agent session's host, and against a host with
no metadata service at all.

### Correction 2: a gate is closed only on the status *and* the code

| Observed | Verdict |
|---|---|
| `404` with `"code":"VOICE_STUDIO_OFF"` | gate CLOSED — the only pass |
| `404` with any other body (`{"error":"Not found"}`, an nginx page, empty) | **NO-GO** — an unrelated or malformed 404 is not a closed gate |
| `401` | **NO-GO** — the flag is already on; the gate let the request reach `requireAuth` |
| `000` (the request did not complete) | **NO-GO** |
| any other status | **NO-GO** |

The same table applies to `VOICE_FROM_FOOTAGE_OFF`, minus the 401 row: that
route is gated on both flags, so a 401 there is reported as "neither 404" rather
than being singled out.

The probe needs no login because the `router.use` gate in
`src/routes/voiceStudioRoutes.js:27` answers **before** `requireAuth`.

### Correction 3: no successful baseline message while anything is wrong

These set NO-GO, and the final line is then `RESULT: NO-GO` — the
`BASELINE COLLECTED` line is printed only when every check passed:

- `/health` that is not `200` with both `"status":"healthy"` and
  `"database":"connected"`.
- any `voice` process in `pm2 ls`, or an `episode-voice-worker` in
  `ecosystem.dev.config.js`, or `episode-api` missing from `pm2 ls`.
- a dirty working tree (one or more modified paths).
- unreadable critical state: the SHA, the working tree, `pm2`,
  `ecosystem.dev.config.js`, `/_diag/health`, the database server line, the
  listening sockets, either configuration file, or its hash.

### Correction 4: how a flag declaration is classified

Per file and per key, with the verbatim line and its number printed for anything
that exists:

| Classification | Meaning | Verdict |
|---|---|---|
| `ABSENT` | no declaration at all | pass — restore by **deleting** the added line |
| `SET` to `off` | exactly one declaration | pass — restore that exact line, byte for byte |
| `SET` to anything else | exactly one declaration, unexpected value | **NO-GO** |
| `ABSENT_WITH_COMMENT` | no live declaration, but a commented-out one | **NO-GO** — the starting state needs review first |
| `DUPLICATE` | two or more declarations | **NO-GO** — which one wins is not something to guess |
| `UNREADABLE` | the file could not be read | **NO-GO** |

`dev.env` and `app.env` declaring **different** `VOICE_STUDIO` values is a
further NO-GO: the effective value is then not safely predictable. Leading
whitespace and a trailing carriage return are trimmed before the value is
compared, so a CRLF file is classified correctly rather than as an unexpected
value.

**Enough to restore exactly, without exposing anything unrelated.** For each key
the report carries the classification, the line number, the verbatim line and
the value; and `sha256sum` of both files gives a byte-for-byte before-and-after
comparison that reveals no content. Restoration can therefore be proven two
independent ways: the hash returns to its baseline value, and section 4 returns
to its baseline classification.

### Restoration, decided by what section 4 reports

The flag would be set in `dev.env` only (`app.env` takes effect only at the next
install, and `dotenv` is called with `override` on dev, so `dev.env` wins).

| Section 4 reports for `dev.env` | Restoration | Proof |
|---|---|---|
| `VOICE_STUDIO: ABSENT` | **delete** the line that was added. Never write `VOICE_STUDIO=off` in its place: that is a different starting state | section 4 reports `ABSENT` again, the hash returns to its baseline value, and section 5 reports 404 `VOICE_STUDIO_OFF` |
| `SET to [off]` | restore that exact line at that line number | the same classification, the same hash, and 404 `VOICE_STUDIO_OFF` |
| anything else | the baseline is already NO-GO; nothing is to be changed | — |

In every case: `dev.env` → `pm2 restart episode-api --update-env` → re-run this
same procedure and compare sections 4 and 5 against the baseline, then the
FK-safe data cleanup. A dev deploy also clears it by itself, because `dev.env` is
regenerated from an `app.env` that never mentions the flag.

### Expected values

| Section | Expected |
|---|---|
| 1. Host | `i-016395bb5f7a51a0b`; `.env` → `/home/ubuntu/.config/episode-dev/dev.env`; `HOST CONFIRMED.` |
| 2. Application | a SHA on `main`; 0 modified paths; `episode-api` online and no `voice` process; 0 occurrences in `ecosystem.dev.config.js`; `/health` 200, healthy, database connected, `"environment":"production"` — the documented **safety mode**, never an identity |
| 3. Database | the database `episode_metadata`, the server `127.0.0.1:5432`, `PostgreSQL 17.x`; `127.0.0.1` only on 5432 and 3002 |
| 4. Flags | `ABSENT` for both keys in both files, and the two hashes |
| 5. Gate | `404` + `VOICE_STUDIO_OFF`, and `404` + `VOICE_FROM_FOOTAGE_OFF` |
| Result | `RESULT: BASELINE COLLECTED.` and `Explicit VOICE_* declarations found: 0` |

### GO/NO-GO criteria for the narrowly scoped dev test

**GO** requires all of: the step 4 hash matching exactly; `exit 0`; the final line
`RESULT: BASELINE COLLECTED.`; no `NO-GO` line anywhere in the output; the host
confirmed as `i-016395bb5f7a51a0b`; the database measured as local PostgreSQL 17
`episode_metadata` on `127.0.0.1`; both gates closed on status **and** code; and a
`VOICE_STUDIO` starting state that is unambiguously `ABSENT` or exactly one `off`.

**NO-GO** on a hash mismatch, any `NO-GO` or `NO-GO (fatal)` line, a non-zero
exit, or output that is incomplete or inconsistent with the table above. A NO-GO
is not a reason to adjust anything on the box: it is a reason to report what was
observed.

### Validation performed in the agent session

| What | Result |
|---|---|
| `bash -n` on the script as embedded in this document, extracted back out | syntax OK, byte-identical to the validated draft |
| The five chunks concatenated | byte-identical to that same script; hash and line count published in step 4 |
| Fatal host path, run where no instance metadata service answers | host section only, one `NO-GO (fatal)`, `exit=2`, no database or configuration read attempted |
| Flag classifier, six fixtures: `off`; no key; `on`; declared twice; commented out; `  VOICE_STUDIO=off  ` with CRLF | `SET\|off`, `ABSENT`, `SET\|on`, `DUPLICATE\|2`, `ABSENT_WITH_COMMENT\|1`, `SET\|off`; a missing file gives `UNREADABLE` |
| Gate decision table, seven responses: 404 + correct code; 404 + `{"error":"Not found"}`; 404 + an HTML page; 404 + empty; 401; 000; 500 | pass only for the first; NO-GO for the other six |
| Health decision table, four responses: 200 healthy + connected; 200 degraded; 503; 000 | pass only for the first |
| Dirty-tree counter, three `git status --porcelain` outputs | 0, 1, 2 |

Two defects were found and fixed in that validation: `$?` was capturing `wc`'s
status instead of `git`'s through a pipe, so a failed `git status` would have
read as clean; and a CRLF or indented `off` would have classified as an
unexpected value. The script has never been run on the dev box.

### Baseline as measured (2026-12-05, by Evoni on the dev box)

Delivered as the five chunks; step 4 matched exactly
(`64adc25cc44ff29b1e17605188d60d77e0cf3044d2e362b5f0c0806e0f541b2e`, 196 lines),
so the script that ran was the validated one. The terminal again echoed stray
`>` characters, and the hash proves they did not reach the file: the integrity
step did the job it was added for.

| Section | Measured | Verdict |
|---|---|---|
| 1. Host | `i-016395bb5f7a51a0b`; `.env` → `/home/ubuntu/.config/episode-dev/dev.env`; `ip-172-31-19-114`; both dev-only markers present | PASS, `HOST CONFIRMED.` |
| 2. Application | SHA `36163822241c0c6ce5028e1eee58c9b7beec8266`; 0 modified paths; `episode-api` and `episode-worker` online, 2 days uptime, no voice process; 0 occurrences in `ecosystem.dev.config.js`; `/health` 200 healthy, database connected, `"environment":"production"` | PASS |
| 3. Database | `episode_metadata`, `127.0.0.1/32:5432`, **PostgreSQL 17.11** (PGDG); `DB_HOST` `127.0.0.1`, `DB_SSL` `false`, `DATABASE_URL` NOT SET; 5432 and 3002 listening on `127.0.0.1` only | PASS — no RDS anywhere on the path |
| 4. Flags | `VOICE_STUDIO` and `VOICE_FROM_FOOTAGE`: **ABSENT in both `dev.env` and `app.env`**; `dev.env` `76e3666a…`, `app.env` `69b3a68e…` | PASS — 0 explicit declarations |
| 5. Gate | `404` + `VOICE_STUDIO_OFF`; `404` + `VOICE_FROM_FOOTAGE_OFF` | PASS — both gates closed on status **and** code |
| Result | `RESULT: BASELINE COLLECTED.` | PASS |

**The restoration procedure is now settled by measurement, not assumption.** Both
flags are ABSENT, so the test would add `VOICE_STUDIO=on` to `dev.env` only, and
restoration is to **delete that line** — never to write `VOICE_STUDIO=off`.
Restoration is provable three ways: `dev.env` hashes back to
`76e3666aa6ea4de7214fc59ca0dbfb472b72a5c9188e8b44f4bac99598de3ec1`, section 4
reports `ABSENT` again, and section 5 reports 404 `VOICE_STUDIO_OFF`.

Two incidental facts worth keeping: the dev database holds **1 show and 1
episode**, so "real dev registry data" is thin and its registry-character
population is still unmeasured; and `episode-worker` is online but gated off by
`GENERATION_WORKER_ENABLED`, as designed.

### GO/NO-GO: **NO-GO**, on one blocker the baseline could not show

Every baseline gate passed. The blocker is that **the feature is not on the dev
box.** Measured against `origin/main`:

- Dev is at `36163822` (2026-12-02, PR #4005), an ancestor of `main`.
- `main` has **ten** commits after it, including all three Voice Identity
  commits: `ed59b0c84` (#4015, store a character's speech voice),
  `5e056ac75` (#4016, show it on the profile) and `b12526fe8` (#4017, the
  release commit).
- The range adds **two** migrations:
  `20261204120000-add-registry-character-speech-voice.js` and
  `20261205120000-add-line-voice-association-registry-character.js`.

So the dev application has no Voice Studio identity code and the dev database has
neither column. No browser test of resolved / ambiguous / not-found / mismatch can
run there as the box stands, whatever the flag is set to.

**And the obvious fix is itself gated.** `docs/runbooks/dev-environment.md`
records: "a commit that adds a migration is not deployed to dev (Evoni,
2026-11-21)", because of the known limit that if the new app fails
`deploy-dev-box.sh`'s verification, the previous tree is put back and started
against the newer schema, and nothing undoes the migration; the preflight cannot
foresee it, and a rollback across a migration is refused outright. That rule was
written pending "its own safety review". Deploying #4017 to dev needs that review
and Evoni's ruling — it is not something to work around.

**What a safety review would have to weigh, from the two files as measured:**
both migrations are a single `ALTER TABLE … ADD COLUMN IF NOT EXISTS`, nullable,
**no default, no backfill, no index** (one adds `speech_voice JSONB`, the other
`registry_character_id UUID NULL REFERENCES registry_characters(id) ON DELETE
RESTRICT`). On PostgreSQL 11+ that is catalog-only, and each runs in one
transaction. If the newer app then failed verification and `36163822` were
started against that schema, the older code would be running against two extra
nullable columns it never names — the shape the runbook's own rollback note calls
harmless ("older code ignores JSON keys it does not know"). The dev data is a
disposable restored copy with a one-tap refresh, which bounds the downside
further. That is the argument; the decision is Evoni's.

**Options, for Evoni to choose between:**

1. **Amend the 2026-11-21 rule for this commit** and deploy `b12526fe8` to dev
   through *Deploy to Development* (dispatched on `main`, `commit` =
   `b12526fe8586c3cb6b75dad9de7aacca133a0803`), accepting fix-forward only.
   Then re-run this baseline — the SHA and the gate both move — and proceed to
   the controlled test.
2. **Leave dev where it is** and accept the 124 automated tests as the whole of
   Phase 1B's evidence, with no interactive acceptance.
3. **Neither yet**: keep Phase 1B's interactive acceptance open until the dev
   migration hazard has its own review on its own terms, rather than as a
   side-effect of this test.

Nothing beyond the baseline has been done: no flag changed, no restart, no
`pm2 save`, no fixture, no deployment dispatched, no production change, no
provider call.

## Narrow migration safety review (Option 3, Evoni 2026-12-05)

READ-ONLY. Nothing was dispatched, migrated, restarted or written. Scope: dev
SHA `36163822` → target `b12526fe8586c3cb6b75dad9de7aacca133a0803`, and only the
dev box. The standing 2026-11-21 rule is quoted, not changed.

### 1. The two pending migrations

| | `20261204120000-add-registry-character-speech-voice.js` | `20261205120000-add-line-voice-association-registry-character.js` |
|---|---|---|
| Statement | `ALTER TABLE registry_characters ADD COLUMN IF NOT EXISTS speech_voice JSONB` | `ALTER TABLE line_voice_associations ADD COLUMN IF NOT EXISTS registry_character_id UUID NULL REFERENCES registry_characters(id) ON DELETE RESTRICT` |
| Nullable / default / backfill | nullable, no default, no backfill | nullable, no default, no backfill |
| Index | none | none |
| Foreign key | none | one, in the same `ALTER TABLE` |
| Transaction | one statement, so atomic in itself | explicit `sequelize.transaction` |
| Guard | returns early unless `to_regclass('public.registry_characters')` | returns early unless `to_regclass('line_voice_associations')`; logs and returns |
| Re-runnable | yes (`IF NOT EXISTS`) | yes |
| `down` | drops that column only | drops that column only |
| Table rewrite | none: `ADD COLUMN` with no default is catalog-only on PostgreSQL 11+, and dev measured **17.11** | none, same reason |

Migration file count: 407 at the dev SHA, **409** at the target — exactly these
two. No migration file has been deleted or renamed on `main` since 2026-11-20
(`git log --diff-filter=DR -- src/migrations/`: empty), so the preflight's
exact-name comparison has nothing new to refuse, and the nine retired applied
names it already sets aside are unchanged.

### 2. Can the old application run against the newer schema?

This is the hazard the 2026-11-21 rule exists for: both migrations succeed, the
new tree then fails `deploy-dev-box.sh`'s verification, and `36163822` is
restarted against a schema with two extra columns. Measured against the old tree:

- **No model declares either column.** `git show 36163822:src/models/RegistryCharacter.js | grep -c speech_voice` → `0`. No model declares `registry_character_id` on `line_voice_associations` at all, in either tree: the new code reaches it by raw SQL. Sequelize selects declared attributes by name, so neither column is ever named by the old ORM path.
- **Writes name their columns.** Both `INSERT INTO line_voice_associations` statements in the old service use explicit column lists, and both new columns are nullable with no default, so an old insert is still valid.
- **The hash chain does not see them.** `lc.associationOf(ctx)` (old `src/utils/voiceLineContext.js:243`) returns an explicit eleven-field object, and `row_hash`/`prev_hash`/`next_hash`/`context_hash` are passed in as named parameters. An added column cannot change a row hash or break chain verification. This was the one failure mode worth worrying about, and the code rules it out.
- **The one real effect: `SELECT *`.** The old service does read these tables with `SELECT *` (`voiceStudioService.js:173` and `:817` for associations; `worldStudio.js:1592`, `characterSecrets.js:229`, `registryWriteGuard.js:107`, `utils/registryLink.js:30` for characters). Those rows would carry one extra key, always `null`, because nothing in the old tree writes either column. No validator rejects an unknown key on those paths.
- **No dependency change.** `package.json`, `package-lock.json` and the frontend's are byte-identical across the range, so the staged `npm ci` resolves the same tree the box already has.

**Conclusion:** old-code-on-new-schema is the benign shape — two unread,
always-null, nullable columns. The runbook's own rollback note already says as
much of data written by newer code ("older code ignores JSON keys it does not
know"); here the old code does not even name the columns.

### 3. What *Deploy to Development* actually does

Measured from `.github/workflows/deploy-dev.yml`, `scripts/dev-db/deploy-dev-box.sh`,
`install-dev-app.sh`, `migrate-local-db.sh` and `preflight-dev-deploy.sh`:

| Order | Step | On failure |
|---|---|---|
| 1 | `select-deploy-commit.sh`: full sha, dispatched on `main`, commit on `main`, one green Validate run for exactly it | run stops in its first job; nothing reaches the box |
| 2 | Build the frontend off the box; upload five files to S3; presign for 30 min (masked) | nothing on the box yet |
| 3 | SSM `AWS-RunShellScript`: the box fetches the five files and `sha256sum -c -` each | `set -e` stops before `deploy-dev-box.sh` runs |
| 4 | **Preflight, read-only:** disk ≥ 2048 MiB, RAM+swap ≥ 2800 MiB, and the local ledger not ahead of the commit | exit 1 with **the app still running** and both trees untouched |
| 5 | `pm2 stop episode-api episode-worker` | — |
| 6 | Clone the commit into `…​.next`, `npm ci`, unpack `frontend/dist`, write `dev.env`, symlink `.env` | installer exits 1; `deploy-dev-box.sh` restarts the existing tree and fails the run |
| 7 | **`migrate-local-db.sh` on the staged tree, before the swap.** Refuses unless `DB_HOST` is local; reads the ledger; runs `npx sequelize db:migrate`; reads the ledger again. Exit 0 only if `db:migrate` exited 0 **and** nothing is pending | installer exits 1 **before the swap**; the live tree and the app are as they were; `deploy-dev-box.sh` restarts the existing tree; the run fails |
| 8 | Swap: `rm -rf .prev`; live → `.prev`; `.next` → live | — |
| 9 | `pm2 startOrRestart ecosystem.dev.config.js --only episode-api,episode-worker --update-env` | — |
| 10 | **Verify:** `:3002` bound to `127.0.0.1` only; `/health` 200 with `healthy` + `connected` + `environment: production`; `GET /api/v1/shows` without a token answers 401/403 | **the 2026-11-21 hazard:** stop both, live → `.failed`, `.prev` → live, start, verify again, `pm2 save`; exit 1. **The migration is not undone.** |
| 11 | `pm2 save`, print the running SHA and free disk | — |

Two things to note. The **migration runs before the swap**, so a failed migration
can never leave a half-installed tree — the hazard needs a *successful* migration
and a *failed* verification, step 10 only. And `pm2 save` runs in both the success
and the restore path, so the saved process list always matches what is running.

**Rollback limitations, precisely.** There are three rollback routes and all
three are blocked or bounded here:

1. **Automatic** (step 10) restores the *code* and never the schema. That is the hazard, not a fix for it.
2. **By workflow** — re-dispatching with `commit=36163822` — **is refused.** Once the two migrations are applied, the local ledger has two names that are not files of `36163822`, and `preflight-dev-deploy.sh` treats a database ahead of the code as a refusal ("A database ahead of the code (a rollback across a migration) is refused"). This is the sharpest limitation in the whole review: after a successful migration there is no workflow path back to the old SHA.
3. **By hand on the box** (needs a shell, which SSM gives): stop both, `mv episode-metadata episode-metadata.bad && mv episode-metadata.prev episode-metadata`, start. This works, and it is the containment path — not a schema rollback either.

**No down-migration is run by any dev path.** Neither migration's `down` is
reachable through the workflow, and running one by hand is a destructive action
needing Evoni's explicit yes; §8.4 of this document already rules it out.

### 4. Can the dev refresh recover?

`scripts/dev-db/refresh-dev-db.sh`, read in full:

| Question | Answer |
|---|---|
| Does it restore schema as well as data? | **Yes.** `pg_dump -Fc --no-owner --no-acl` from RDS → restore into a fresh `episode_metadata_restore` → drop the old local database → rename. The whole local database is replaced, schema included. |
| What schema does it bring? | **Production's, which already has both columns** — #4017 is deployed and the column was measured there. So a refresh does not remove them; it resets the database to a known-good state that is *ahead* of the old code. There is no mechanism anywhere on dev that removes a column. |
| Prerequisites | refuses while `episode-api` or `episode-worker` is online in pm2; needs Secrets Manager `episode-metadata/dev/refresh-readonly` (`dev_refresh_ro`, SELECT only, two connections); needs disk for the dump in a `mktemp -d`. |
| Data-loss boundary | **every row written locally since the last refresh is erased**, test fixtures included. `data_correction_log` is recreated empty; `teleprompter_remote_sessions` is cleared. Per-table row counts are compared against RDS and a mismatch exits non-zero. |
| Safety of a failure | the old local `episode_metadata` is dropped **only after** a verified restore; a failure at any earlier step leaves it untouched. |
| Can it recover from a failed migration? | Nothing to recover: a failed migration leaves the database as it was and installs nothing. |
| Can it recover from the step-10 hazard? | It resets the data and the schema, and it is also the cleanest **test cleanup**. It does not restore code; the manual swap does that. |

### 5. Other dependencies in the intervening commits

Ten commits, `36163822..origin/main`. Measured:

- **Dependencies:** none changed (`package.json`, `package-lock.json`, `frontend/package.json`, `frontend/package-lock.json` all identical across the range).
- **Models:** one file, `src/models/RegistryCharacter.js` (it declares `speech_voice`).
- **Environment:** the range references exactly one new variable, `VOICE_SOURCE_MAX_SECONDS`, and it is optional — `Number(process.env.VOICE_SOURCE_MAX_SECONDS) || 600` (`voiceStudioService.js:60`). Nothing else new. `VOICE_STUDIO` and `VOICE_FROM_FOOTAGE` stay absent, which the baseline measured and which keeps both gates closed after the deploy.
- **New backend files:** `src/utils/speechVoice.js`, `src/utils/speechVoiceIdentity.js` (pure: "no database, no models, no network, no environment, no clock").
- **Frontend:** `VoiceStudio.jsx`, `DialogueLibrary.jsx`, `CharacterProfilePage.jsx`, `voiceStudioApi.js`, `voiceStudioView.js`, `speechVoiceDisplay.js` and CSS. Built off the box, as always.
- **The other seven commits** are fixes to show overview, seed context, relationships, script-filmed state, wardrobe and episode header, plus a teleprompter test. None adds a migration, a dependency or a variable.
- **One live external dependency remains unreachable on dev and is not needed:** no provider key, so no ElevenLabs call; identity is read with no network, because `rawClipMedia.publicUrl` is pure string interpolation.

### 6. Registry population, and the minimum fixtures

**Dev population is unverified** and cannot be measured from an agent session.
The nearest evidence is production's, which dev is a restored copy of:
`registry_characters: 157` (Prime Diagnostics `latest-db-counts.md`). The baseline
measured `showCount: 1`, `episodeCount: 1` — consistent with one show, so
characters are likely plentiful and episodes are not. Both figures are a
historical snapshot and a dev count respectively; neither is a measurement of dev
registry characters.

From `src/utils/speechVoiceIdentity.js` — exact normalised key matching
(`trim().toLowerCase()`), the episode's **show** as the boundary, never the first
match — the minimum synthetic set is:

| Case | What it needs | Note |
|---|---|---|
| **resolved** | one character in the show whose `character_key` normalises to the speaker key (`Lala:` → `lala`) | |
| **ambiguous** | **two** characters with the same normalised key in the same show — which requires **two registries on that show**, because `(registry_id, character_key)` is uniquely indexed twice | the one fixture fact worth planning around |
| **not_found** | a speaker no character answers to; `Mrs. Dubois:` against a character keyed `mrs-dubois` does it, since the matcher does no slug coercion | |
| **mismatch** | a fourth character (e.g. `prime`), chosen by an admin for a line whose speaker key is someone else's → `resolved_key_mismatch`, via `identity_mismatch_ack` | the only case that must go through the API |

So: **1 synthetic show, 2 registries, 4 characters, 1 episode carrying its
script, 1 source row, 3 candidates.** Associations and approvals go through
`studio.associate` / `studio.approve` so their invariants hold.

**A limitation in my own earlier plan, found here.** The integration fixture's
`makeTake` calls `studio.createSource`, which **probes with ffprobe and uploads to
S3** (`voiceStudioService.js:337`). Dev's role is read-only on the five `-dev`
buckets, so that call fails with `AccessDenied` — the test cannot use it. The
source row must be inserted directly into `voice_source_assets` (explicit columns,
a synthetic `s3_key`, no file). That does not bypass an invariant: sources are
immutable, never deleted, keyed by `sha256`, and carry no approval state. The
invariants that matter — association supersession, the approval chain, the hash
chain — stay behind the service. Nothing in the test plays audio.

### 7. Risk matrix

| Failure point | Consequence | Existing recovery | Evidence | Remaining uncertainty |
|---|---|---|---|---|
| Preflight refuses (disk, memory, ledger unreadable) | nothing happens; app keeps running | none needed | `deploy-dev-box.sh` runs it before the stop and exits 1 on refusal | dev free disk unmeasured (12 GB on 2026-11-20); the baseline did not read it |
| Clone / `npm ci` / dist unpack fails | app stopped, nothing installed | `deploy-dev-box.sh` restarts the existing tree, verifies | installer exits before the swap | npm registry reachability from the box, not measured today |
| `db:migrate` fails on either migration | that migration rolled back; nothing installed | app restarted on the old tree; no recovery needed | `migrate-local-db.sh` exit semantics; both migrations single-statement or explicitly transactional | if migration 1 applies and 2 fails, the ledger holds 1 of 2 and `speech_voice` stays — the same benign shape as §2 |
| Ledger not clean after a zero exit | nothing installed | same as above | `MIGRATION INCOMPLETE` path | — |
| **Both migrations apply, then verification fails** | **old code runs against the new schema** | automatic: `.failed` aside, `.prev` restored, started, verified, `pm2 save` | §2: no model names either column; hashes use explicit fields; inserts name their columns; nullable, no default; dependencies unchanged | the extra `null` key on six `SELECT *` paths is reasoned from code, not observed running |
| Verification fails **and** `.prev` is missing | "no previous tree to restore"; dev app down | manual tree swap, or redeploy | `deploy-dev-box.sh` prints it and exits 1 | whether `.prev` exists right now is unmeasured — **check before dispatch** |
| Wanting the old SHA back after a successful migration | **no workflow path back** | manual swap over SSM (`mv` live → `.bad`, `.prev` → live, start); or fix forward | `preflight-dev-deploy.sh` refuses a database ahead of the code | none: this is by design |
| Dev data polluted by fixtures, or any database doubt | test rows linger | *Refresh dev data* — restores production's schema **and** data; needs both pm2 apps stopped | `refresh-dev-db.sh` read in full (§4) | last refresh date unknown; the RDS read-only secret's availability not verified today |
| Production touched | — | not reachable: no production DB credential on the box, S3 read-only, the workflow carries no secret and targets only the dev instance by tag | `dev-environment.md`; the baseline measured `DATABASE_URL` NOT SET and loopback-only sockets | none |
| Voice Studio switched on unintentionally | Script-tab clips freeze | both flags are **ABSENT** in both files, and `install-dev-app.sh` copies `app.env` forward, which does not mention them | baseline section 4, and the generator at `install-dev-app.sh:111` | none |

### GO/NO-GO recommendation

**GO on the deployment, conditional — NO-GO on anything beyond it.** The evidence
supports the narrow exception: both migrations are additive, nullable, no default,
no backfill, no index, catalog-only on 17.11, re-runnable, and the old tree names
neither column anywhere, hash chains included; no dependency or variable changes
ride along; the migration runs before the swap; and the one unrecoverable-by-
workflow state (schema ahead of code) has a documented manual containment and a
full database reset in *Refresh dev data*.

**The smallest exception, in full:** a single *Deploy to Development* run,
dispatched on `main`, `commit = b12526fe8586c3cb6b75dad9de7aacca133a0803`, which
may apply exactly `20261204120000-add-registry-character-speech-voice.js` and
`20261205120000-add-line-voice-association-registry-character.js` to the dev
box's local database. It does not extend to any other commit, any other
migration, production, or a second attempt without a fresh decision, and it does
not alter the standing 2026-11-21 rule for any other deployment.

**Four conditions, all checkable before dispatch:**

1. Confirm `/home/ubuntu/episode-metadata.prev` exists and free disk is ≥ 2048 MiB (one read each; the automatic rollback depends on the first).
2. Accept **fix-forward only**: no down-migration, by workflow or by hand.
3. If verification fails, the containment is the manual tree swap; afterwards the dev app runs `36163822` against the new schema, and that state is to be reported, not patched.
4. Re-run the baseline procedure afterwards. The dev SHA must read
   `b12526fe…`, and **both gates must still be closed** — the deploy must not
   switch anything on.

**What stays NO-GO:** switching `VOICE_STUDIO` on, writing fixtures, restarting
anything by hand, provider calls, and any production change. Those need their own
decision after a clean post-deploy baseline.

**If the exception is declined**, the precise limitation to record is this: *the
dev box cannot host interactive acceptance of any commit that adds a migration,
because the rollback path across a migration is refused by design.* The smallest
change that would lift it — for separate authorisation, not proposed here — is to
let the dev preflight accept a database ahead of the code when every excess
applied name is an additive column migration present in the newer commit. That is
a change to one existing script's refusal rule, not a new system.

## Pre-dispatch checks for the approved exception (Evoni, 2026-12-05)

Her ruling approves the exception's **conditions**, not a dispatch. Seven checks
come first. Four are settled here from the repository; three need a reading on
the box, and the ledger half of check 3 does too.

### Settled in the agent session

**Check 3 — the pending inventory is exactly two, by construction.**
`git diff --name-status 36163822..origin/main -- src/migrations/` returns two
lines, both `A`, and nothing else: no `M`, no `D`, no `R`. Migration files go
**407 → 409**. So the target's file set is the live tree's set plus exactly
`20261204120000-add-registry-character-speech-voice.js` and
`20261205120000-add-line-voice-association-registry-character.js`. Pending =
target files − applied, so the two are the whole of it **provided** no live-tree
file is unapplied and neither new name is already in the ledger. Section D of
the paste settles both.

**Check 4 — the `.prev` swap, and the recovery target.** Read from
`install-dev-app.sh` (the swap) and `deploy-dev-box.sh` (the restore):

```
rm -rf "$PREV"; [ -d "$APP_DIR" ] && mv "$APP_DIR" "$PREV"; mv "$STAGE" "$APP_DIR"
```

then, if `verify` fails: stop both, `rm -rf $APP_DIR.failed`,
live → `$APP_DIR.failed`, `$PREV` → live, `start_apps`, `verify` again,
`pm2 save`.

**This corrects a condition I gave earlier.** I said to confirm `.prev` exists
before dispatch. It does not matter: the installer **deletes** any existing
`.prev` and writes the current live tree into it during the swap, which happens
before the app is started and therefore before `verify` can fail. So the
automatic recovery target is **the current live tree, `36163822`** — the reviewed
base — whatever `.prev` holds now. `.prev` matters only if the installer dies
*between* the two `mv`s, which `deploy-dev-box.sh` handles separately ("moving
the previous tree back"). The paste still reads `.prev`'s SHA, for the record and
for disk accounting.

**Check 6 — production is not a target.** `.github/workflows/deploy-dev.yml`
names, as literals: `INSTANCE_TAG: episode-dev-backend`, `environment: development`,
`role-to-assume: …role/episode-gha-deploy-dev`, `AWS_REGION: us-east-1`,
`DEPLOY_BUCKET: episode-metadata-storage-dev`, `DEPLOY_PREFIX: deploys/dev`. A
case-insensitive search for a production target (`episode-control`, `prod`,
`rds.amazonaws`, `primepisodes.com`) returns **one** line, and it is prose in the
run summary ("no production credential on the box"). The transport is SSM
`AWS-RunShellScript` to the instance found by that tag; the workflow carries no
secret, and the box holds no production database credential.

**One honest nuance, because the naming is a trap.** `episode-metadata-storage-dev`
is *also* where production keeps its media. The workflow writes only under
`deploys/dev/<sha>/`, five files, and a final `if: always()` step removes that
prefix. It never reads or writes a media key, and the dev box's role is read-only
on that bucket. So production **data** is untouched, but it is accurate to say
the artifact staging bucket is shared with production media rather than that
nothing production-named is involved.

**Check 7 — nothing unexpected rides along.** The whole range is 21 frontend
files, 15 test files, 4 routes, 3 services, 2 utils, 2 migrations, 1 model and
1 workflow file.

| Area | Finding |
|---|---|
| Dependencies | `package.json`, `package-lock.json`, `frontend/package.json`, `frontend/package-lock.json`: **unchanged** |
| Deploy-relevant config | `ecosystem.dev.config.js`, `ecosystem.config.js`, `scripts/dev-db/`, `src/config/`, `.env.example`, `.sequelizerc`: **unchanged** |
| Workflows | one file, `validate.yml`, and it is CI only: it adds `voiceStudioIdentityMigration.integration.test.js` to the PostgreSQL 17 job and raises its suite count 3 → 4. That test runs the column's **up, down and up again** on a scratch database, which is further evidence for the migration and changes nothing about `deploy-dev.yml` |
| Environment | one new variable, `VOICE_SOURCE_MAX_SECONDS`, optional (`Number(…) || 600`). `VOICE_STUDIO` and `VOICE_FROM_FOOTAGE` are not written by anything in the range, and `install-dev-app.sh` builds `dev.env` from an `app.env` that does not mention them |
| Models | one file, `RegistryCharacter.js` |

### To be measured on the box: checks 1, 2, 5 and the ledger half of 3

**Delivery attempt 1 (2026-12-05) was refused by its own hash, and correctly so.**
`/tmp/pd.sh` came out `f4f08bef…` at 96 lines against the required `ee89d72e…`
at 97. The echo shows where: inside section D the terminal injected a `>` into

```
  printf '%s\n' > "$LEDGER" | sort > /tmp/pa.$$
```

which turns the ledger into a **redirection target**. It would have truncated a
file named after the whole ledger text, piped nothing into `sort`, and left
`/tmp/pa.$$` empty — so section D would have reported `applied rows: 0`, called
all 407 live-tree files unapplied, and produced a confident NO-GO that was
entirely an artefact of the paste, while writing a junk file into the live
application tree. The hash check stopped it. The file was deleted unrun.

**Pasting the script is therefore abandoned.** The corruption lands somewhere
different every time, so smaller chunks only shrink the blast radius. The script
now travels as **gzip + base64**: 47 lines of `[A-Za-z0-9+/=]` with no quote, no
`>`, no `|`, no `$` and no space — nothing a terminal can turn into a different
instruction. Any injected character breaks the decode or the hash; it cannot
silently change behaviour. This is the same shape the deploy workflow already
uses to move files to the box, and it adds nothing to the repository.

**Step 1** — `aws ssm start-session --target i-016395bb5f7a51a0b`

**Step 2** — paste the blob:

```bash
cat > /tmp/pd.b64 <<'B64'
H4sIAAAAAAACA+1Ya3faSBL9zq+oo8MO4LV4xXYSPGQPBmE4sYEF7EnOZJYjpAY0EZKibnA8if/7
VnXriXFmdvfrOsGPVnVV9a3XbXEmQN/5EDgBW5mOWzA+TIzufDEczeadUddoO3q9cfHq7flyeb56
bZ43zPoylrnqzIz2qwt8/KbZbJ41rLp1YbHzevMNazDGzt9Yb5evl4xZb5oXF4XOZNKubfwtq+2W
O0/saixwuG8zfcuEaZvCLEymxv2PRapByPaF7njUz8tVLd9bOetE3kap20a7WW9eNJr1M/zgl27a
th6ytcNF+KhbGzM0LcFCnQfo4kbf+47Fqr/zwm0z3nie2eg6HlMyusm5bzmmcHzviD5S4flrv10v
cPOxXIFvEISOJ1ZQ+hv/5JVAK55ol/BUWOGBXPkc5UAbjfXrMZTlaqUFUkg+aLfbMDVmdzfzFkih
KsyEHwTMhiVb+SED03sEgmdpcgYhM+0qjHyxcbw1PJgc0DVvzXARNaFS9tUR0CQPyE1ndeBCZFoe
oUFShcSLThXivIDOqAeUAJHHsDYFq0gLhfn4fbtYtnahCzoHfQvnoH+Ayd0cNkIErVqtcfG22jw/
q0Y/ay7u5aJmBk5N+J+ZB/oASh9084HrzGom0dflQ10IV+cMI27zFlzUS/D9O4hwxyqF4bD3zPAA
tJc04Um/oa8t3fM99qT9iXe0V6fNNcfjwvQwERw7tS1ByjxB5eU07hT1b+heS0c7tAV0G0qfQsqH
72DtsAithn5WrwBgfAKGiUQaDopRK1gU4YwqxwNH/7WuvzX11W/xz5MKXF4CfleR0TwfYscAXbb8
nUupozJFI1nGTavwKypGvRq08ZdDy/AbHTVSiKnFAf97vgCxYYDlllioalJRmZRjzXwGfYV/YvHX
qszba9B8V0Pxmrdz3YoyReVMa+p51g6tgO0zZSlk3Hf3DIQPuT1ocTboYODXmNd6V1nTUHyvB2aI
eA2MTi9r9yBorkNKQ8YA1VBO0A/9bjTFbZ2rG+PpaEwo99VRlfxTDjf59AAzBqmlCDxT4YeuOuyB
6hnDeymXHja+Gz+QRbxlJt+FKGOuTcI65whCcD2cj+/mz1DAoIgd1oIe+KHFXNyai8Al4L5pt138
R6E3nM4/tp8lrdIb5e06ZAFmKlQPIHzww8/UbehshKDU9QRb33ZWDvocmGJT5hWQzsn+U5R2KwpB
+bsGOvsCdQTtp5+AVqWSdPUIlFmzBKnthOIR/BB2HqWfuXQpHaWHslVR1gynt0YPV9Wylja3qyr0
hrP3p7KzzQcG9tzu+N6YfoT51DBUZ+vcd4Y3iJG9Av3qFlH1dyLYiba5x9EJNaps+kVvxDVuQQmL
shTBtCI/fQ9qhJHURXn2fjT+ZfQEt84VJlrIvuyckBIN59YbWiSIdI9CEe140lKM5BJitGZKXsKk
2npkznb4Z8Jm59ksTJSeEkqqEVAeRs1ApR7O2JXrrDcC8SUB/HPHCUjU+Sv1La1Ikxq9kPKemh0Y
VS4oGHJGA6YvtedMOqo9P65KnMM+pJWH6cFcFD1ioAWdq5kxmkMZ9VPomcsEVYdHDj+EjhDo2fIR
ZK+yWeD6jyUO/MEMToH7kG1hJixd3/rMwgrOvZVTwJkKNrXWH3MRj30VfyJCjAqd+rHQkoC3/QLE
6NpRgFV3Yivh7zF0Msnx6Jx5AoG1oYx5uMNBt1VbclCqkbJqVCjYCKONE+55ynergE3iZtjtzIfj
kUz8XmfekbUi833Qzc/TRh10H2piG9SCTbVYBP0BG8U3GpwLCw/1VEqGaPN1tY7/Gq1X9XqztmGm
KzZJiJFUVQqDK1KOLTCj71iXvoRwS1MkFVMnuDbmECvW38FgPp9AcdAFWPr2I1XY4Kql/0yz/d1T
MjkH3VZxcCUHJ3K71klJUx1Sa2lK1aNWwsWYTeEyEg1P9n58UFExMYPAdSxJAFsQbTtNGVi6A2cr
hhW3xSVJ9ZXZHWdgpAMeHDyLI/gRXZlBPblG4FAvJ+5uXmI3joYoZrHp6vZSTtJL+fzvJgrGrOFm
3O3cLHpXi8F4No/5QxKp73L7xuci5g8yVtpiMRrPF2rvIuaP9cQbgMn1pDOb/TKe9tpZI/GiNDS5
Rg9HNK/mw1uDJhXmUsC/YGZ96Igv8An1AOgbdDPnJfa2IOf6ZDxF18/PXjVRq36Xe3Y3M6bSmiyj
dH3UuTXkemTFAm1m3KAzWCZhiPW0iPFGLoxpR5xM0krLN13GLVZG8i8WnIVYiAu8DYTlSqslsP5P
S5w6hyipfS25KyuMY1ekSicILs7Q2T9vIv2ReYwUtbZyKdqFH47pUapcakdbJMYk7ZIYlEI0YIrf
JtctPf8wzX35UAU9akKLuAmdJFlwkvr4CRqv45SPAWqBzJLsSRqvTwEJSkyRjid9ktBRxh/R8syp
40MqUwjPGlqvCrfD66lqZ8PRPQ6IMQ7wMjbhNbbQPYccDTuV44KWxIOfHAA8c8t4dJe5MXrXxvT/
9fY/1lspqjeCFvrT8S1WIDId5jp/sFsMtwbouDGFq49SpPRXsz5BWoYphvgkL3jy/SSH6cn3Uimf
nVtnHaqGHGXKS9SIeTZREMfbY9n64SOG2ouk8I6IhNPhG+rVlxAljpZmq6JP3oG7EYlCoA7fEigh
ot0cmwi8iwagSQMQwOVEM9XNiodWLTkCT4h66VP1d14sHSpYKQXpJMOUD/0HxdYSgp8aozvpCnkM
J2hz9XNsB2lHwgFI4yS3MOSV3N/iCG+8ymjNisfekGJd8hxlD2MGsYfltDxxoldaZEIh+geikBg7
YKUAZSlOZURM8hDjzD5ECZWXeO1fNYBa6TKXIOnNbWMSl469SlGPWCVKmeEaBwJPkoXaAnY9l9aR
xm1ML2k58cWvqojnQVBkH1KcAK/wBMmzCGRgofW3qFHQ9UHho2BvvgD74YlxAzHfLRnRircNjb43
tYibSrRVsL987eOjrZZRm8e8uEV6fkMF+BFifFM8i1uCw3SprB6TE8m6u8xfh7MIJq8BtqawNlJu
6X+tatK19JagjEtWf5g4lRhkSYYhxyoPoCmg3LPhYlThujM3ZlDe7vD+jZcR7E1Y+JbrI47RvLif
vcyY9/8JY6aXYftGTb1x5GJnO34tusznWPT9LE+j93+NRu8TGn3MQkKn72cpnUZLz/n0/ayFH0Wo
z+pnRKjpWMib78fDrrGYze96w/Fi3O+n9PmeLMJMWpTvDVvQvRnPqAjVHIwzJSdoO6ohmx5/wDpC
Y3BoIkMN7vsvx2HV/K8DsfJ9Ya5ZrR596Ue+xV/Hw9XPh0v58ufxknLZgMWe/PwHC319t3Psd8+j
189Er38sen2MXv/l6NGkXvTH43nn2jgWw37ob6GvPPkLkcyJvxjPQ6NHCJ9s/FqRtCcviLItKPvK
fDI19N5wNunMuwPoDozu+xkQVTJ6yQvxpHscedXe86WXtsMDajxV6Mq36bQoX7D7XtKLInXYO/4N
w/4UQ1YZAAA=
B64
```

**Step 3** — decode and verify in one line:

```bash
base64 -d /tmp/pd.b64 | gunzip -c > /tmp/pd.sh && sha256sum /tmp/pd.sh && wc -l /tmp/pd.sh
```

Required, exactly:

```
ee89d72ee30b123c47928499413ca17ad3492603936986cea6ff4793d8ccc8e8  /tmp/pd.sh
97 /tmp/pd.sh
```

A decode error, a different hash or a different line count: delete both files and
re-paste. Do not run it.

**Step 4** — `sudo -u ubuntu -H bash /tmp/pd.sh`

**Step 5** — `rm -f /tmp/pd.sh /tmp/pd.b64`

The decoded script is byte-identical to the one validated earlier in this
document (`bash -n`, `df`/`comm` forms tested, fatal base-mismatch path
exercised); only its transport changed.

### What each section decides

| Section | Check | Pass |
|---|---|---|
| A (fatal) | 1 | instance `i-016395bb5f7a51a0b`, `.env` → `dev.env`, live SHA **exactly** `36163822…`, 0 modified paths. A base that is not the reviewed one ends the run: the review was measured against that base |
| B | 2, 4 | ≥ **2048 MiB** free on `/`; `.prev`'s SHA recorded; any leftover `.next`/`.failed`/`.bad` tree reported with its size |
| C | 5 | `/health` 200 healthy + connected; `episode_metadata` on `127.0.0.1:5432`, PostgreSQL 17 |
| D | 3 | applied rows and live file count; **no live-tree file unapplied**; the applied-with-no-file list (expect the nine retired names); and **neither new migration already applied** |
| E | 5 | `404 VOICE_STUDIO_OFF` and `404 VOICE_FROM_FOOTAGE_OFF` |

Final line `RESULT: PRE-DISPATCH CHECKS PASSED.` plus a matching step-4 hash is
the GO. Anything else, including a hash mismatch, is NO-GO and no dispatch.

### Execution-ready GO, on the measured evidence

Checks 3 (file half), 4, 6 and 7 **pass as measured above**. Checks 1, 2, 5 and
the ledger half of 3 are **pending that one paste**. With those four reported
clean, the dispatch is:

*Actions → Deploy to Development → Run workflow → branch `main`, `commit` =*
`b12526fe8586c3cb6b75dad9de7aacca133a0803`

The run will: select the commit (on `main`, CI-verified), build the frontend off
the box, stage five files, run the read-only preflight, stop both pm2 apps,
stage the tree, **apply the two migrations before the swap**, swap, start,
verify, `pm2 save`.

### Recovery policy as ruled, restated so it is unambiguous

- **No migration `down`**, by workflow or by hand.
- **No automatic retry.** One run. A failure is reported, not repeated.
- The standing 2026-11-21 restriction is unchanged; this exception is one SHA,
  one instance, two named migrations.
- **If the migrations succeed and the deployment then fails**, the state to
  report explicitly is: *the dev database is at the advanced schema (both
  columns present, ledger +2) while the application tree is back at
  `36163822`.* There is **no workflow path back** from there — the dev preflight
  refuses a database ahead of the code — so a redeploy of the base is not
  available, and that is by design, not a fault to fix.
- Containment is only what is already documented: the workflow's own automatic
  `.prev` restore, and failing that the manual tree swap from
  `docs/runbooks/dev-environment.md` ("Rolling back", route 3). *Refresh dev
  data* resets the local database to production's schema and data. Anything
  outside those three needs its own authorisation.
- **No unapproved fixes during recovery.** If something is broken that these
  three do not cover, it is reported.

### Pre-dispatch checks as measured (2026-12-05, by Evoni on the dev box)

Delivered as the gzip+base64 blob at the second attempt; step 3 matched exactly
(`ee89d72ee30b123c47928499413ca17ad3492603936986cea6ff4793d8ccc8e8`, 97 lines).
The terminal injected `>` characters into the blob's echo again and it made no
difference, which is the point of the transport: base64 has no character with
shell meaning, so a stray one can only break the decode or the hash.
`RESULT: PRE-DISPATCH CHECKS PASSED.`

| # | Check | Measured | Verdict |
|---|---|---|---|
| 1 | Instance, base SHA, clean tree | `i-016395bb5f7a51a0b`; `.env` → `dev.env`; live tree **exactly** `36163822241c0c6ce5028e1eee58c9b7beec8266`; **0** modified paths (git exit 0) | PASS, `BASE CONFIRMED.` |
| 2 | ≥ 2048 MiB free | **11801 MiB** free on `/` — 5.8× the requirement, and room for the fourth tree | PASS |
| 3 | Pending inventory is only the two | ledger **416** applied rows, **407** files in the live tree, **no live-tree file unapplied**, 416 − 407 = the **9** retired names and nothing else; both target names report **not applied** | PASS |
| 4 | `.prev` swap and recovery target | `.prev` currently holds `c5acd25a7150de3edd9759034bbc15d13eacd8fc`, which the swap will overwrite with `36163822…`; no `.next`, `.failed` or `.bad` tree is present | PASS |
| 5 | Local PostgreSQL 17, gates closed | `episode_metadata` on `127.0.0.1/32:5432`, **PostgreSQL 17.11**; `/health` 200 healthy + connected; `404 VOICE_STUDIO_OFF`; `404 VOICE_FROM_FOOTAGE_OFF` | PASS |
| 6 | Production not a target | settled from `deploy-dev.yml` above | PASS |
| 7 | No unexpected migration, dependency or config change | settled from the range above | PASS |

**The inventory arithmetic closes exactly.** 407 live-tree files, all applied;
416 applied rows; the 9 excess names are **set-identical** to
`RETIRED_APPLIED` in `preflight-dev-deploy.sh` (`diff` of the two sorted lists is
empty). So there is no tenth unmatched name for the preflight to refuse, nothing
in the live tree is pending, and the target's pending set is exactly the two
reviewed migrations — not by assumption, by subtraction. The ledger has grown
415 → 416 since it was read on 2026-11-21, consistent with the one migration
installed by the 2026-12-02 deploy.

`.prev` holding an older commit confirms the correction recorded above: it is
irrelevant to this deploy's recovery, because the swap deletes it and writes
`36163822…` in its place before the new app is started.

### GO — execution-ready

All seven pre-dispatch checks pass. Nothing is dispatched by this session; the
dispatch is Evoni's, and it is:

> **Actions → Deploy to Development → Run workflow**
> Branch: `main`
> `commit`: `b12526fe8586c3cb6b75dad9de7aacca133a0803`

Expected sequence in the run: select (on `main`, CI-verified) → build the
frontend off the box → stage five files to `deploys/dev/<sha>/` → read-only
preflight (disk 11801 MiB ≫ 2048; memory; ledger not ahead) → stop
`episode-api` and `episode-worker` → stage the tree, `npm ci`, unpack `dist`,
write `dev.env` → **apply the two migrations before the swap**, expecting
`pending before: 2`, two `== … migrated` lines, `db:migrate exit 0`,
`pending after: 0`, `MIGRATIONS OK` → swap (live → `.prev`) → start → verify
(loopback-only `:3002`, `/health` healthy + connected + `production`,
`/api/v1/shows` 401/403) → `pm2 save`.

Watch for `MIGRATIONS OK` and the verify block in the on-box output: those two
decide which post-run path applies.

### Deployment result (run 47570103606, 2026-12-05)

Dispatched by Evoni on `main` with `commit = b12526fe8586c3cb6b75dad9de7aacca133a0803`.
**Run 47570103606: success.** Jobs: `select` success, `ci-tests` success, `build`
success, `test` skipped, `deploy` success. The run history also cross-checks the
box independently: `36163822` was deployed 2026-12-03 and `c5acd25a` on
2026-11-30, which is exactly what the pre-dispatch check found in `.prev`.

From the on-box output, in order:

| Phase | Measured |
|---|---|
| Transport | all five files `sha256sum -c -` **OK** |
| Preflight | disk **11798 MiB** (need 2048); memory **2934 MiB** (need 2800); schema **416 applied, 2 of this commit's still to apply**; the **9** retired names set aside by name, ledger not changed; `PREFLIGHT OK` |
| Stop | `episode-api stopped`, `episode-worker stopped` |
| Stage | clone `HEAD b12526fe8586…`; `npm ci` **947 packages in 12s**; `node_modules` 550M; `dist` 11M |
| `dev.env` | 17 keys, no voice flag among them; `DB_HOST=127.0.0.1 DB_NAME=episode_metadata DB_USER=episode_dev` |
| **Migrate** | `pending before: 2`, both named; `20261204120000… migrated (0.024s)`; `20261205120000… migrated (0.063s)`; `db:migrate exit 0`; `pending after: 0`; **`MIGRATIONS OK`** |
| Swap | installed at `/home/ubuntu/episode-metadata`; previous tree at `.prev` |
| Start | pm2 restarted `episode-api` and `episode-worker`, both ✓ |
| **Verify** | `:3002 bound on: 127.0.0.1:3002`; `/health: healthy | database: connected | environment: production`; `GET /api/v1/shows` without a token → **401** |
| Save | `pm2 save` ok; `saved: episode-api online`, `saved: episode-worker online`; `running: b12526fe8586c3cb6b75dad9de7aacca133a0803` |

**Both decisive markers are present and in the right order:** `MIGRATIONS OK`
before the swap, and a complete `verify` block after the start. **The reviewed
hazard never engaged** — no `.failed` tree, no restore path, no advanced-schema
state to report. The migration timings (24 ms and 63 ms) are what a catalog-only
`ADD COLUMN` looks like; a table rewrite could not finish in that time.

**Production unchanged, measured:** the production deployments list is still
`b12526fe8586` created 2026-12-05T18:54:51Z, from the earlier production
release. No production deployment was created by this run, which is what the
workflow's dev-only targeting predicts.

### Post-deploy baseline: the confirmation Evoni asked for

Same proven transport. This script is the pre-dispatch one with the checks turned
around for the new state: the SHA is pinned to **`b12526fe…`** (fatal), the two
migrations must now read **APPLIED**, `.prev` must hold **`36163822…`** so
containment still has somewhere to go, pm2 is listed and counted for new workers,
and the two flag files must still show the flags **absent** with their baseline
hashes.

**Step 1** — `aws ssm start-session --target i-016395bb5f7a51a0b`

**Step 2** — paste the blob:

```bash
cat > /tmp/po.b64 <<'B64'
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
B64
```

**Step 3** — decode and verify:

```bash
base64 -d /tmp/po.b64 | gunzip -c > /tmp/po.sh && sha256sum /tmp/po.sh && wc -l /tmp/po.sh
```

Required, exactly:

```
068824f0e2c338a6f56eef60e23a89db153a88bdd241b12ca59449ebb222fad7  /tmp/po.sh
123 /tmp/po.sh
```

**Step 4** — `sudo -u ubuntu -H bash /tmp/po.sh`

**Step 5** — `rm -f /tmp/po.sh /tmp/po.b64`

Expected: live SHA `b12526fe…` with a clean tree; `/health` 200 healthy +
connected; ledger **418** applied with **no** unapplied file and both new names
`APPLIED (expected)`; `.prev` at `36163822…`; two pm2 rows and no voice process;
all four flag lines `ABSENT`, `dev.env` still `76e3666a…` and `app.env` still
`69b3a68e…`; both gates `404` with their codes; and
`RESULT: POST-DEPLOY BASELINE CONFIRMED.`

### After a successful deployment

Re-run the baseline paste (section *Dev live baseline*) and confirm, in its own
output: the dev SHA reads `b12526fe8586c3cb6b75dad9de7aacca133a0803`; `/health`
200 healthy with the database connected; **zero pending migrations** (the deploy
log's `MIGRATIONS OK` line, plus section D of the pre-dispatch paste re-run,
which then shows both names applied and nothing unapplied); both gates still
`404` with their codes; `pm2 ls` showing only `episode-api` and `episode-worker`,
no voice process; and production untouched, which needs nothing new — the
workflow targets the dev instance by tag and the box holds no production
credential.

**Not part of this deployment:** switching `VOICE_STUDIO` on, any synthetic
fixture, any production change, ElevenLabs, the AI Gateway, new infrastructure
or a new PR.

### After the baseline

Send the whole output, including the step 4 hash line. The GO/NO-GO call follows
from it against the criteria above, and nothing in this section authorises the
test itself.

### Post-deploy baseline as measured (2026-12-05, by Evoni on the dev box)

Step 3 matched exactly (`068824f0e2c338a6f56eef60e23a89db153a88bdd241b12ca59449ebb222fad7`,
123 lines). `RESULT: POST-DEPLOY BASELINE CONFIRMED.`

| Section | Measured | Verdict |
|---|---|---|
| A. Instance and SHA | `i-016395bb5f7a51a0b`; live tree **exactly** `b12526fe8586c3cb6b75dad9de7aacca133a0803`; **0** modified paths | PASS |
| B. Disk, processes, rollback tree | **11800 MiB** free; `.prev` holds **`36163822241c0c6ce5028e1eee58c9b7beec8266`**; pm2 shows `episode-api` and `episode-worker` only, both online, 6m uptime; `episode-(api|worker)` rows **2**; `episode-voice-worker` in `ecosystem.dev.config.js`: **0** | PASS |
| C. Application and database | `/health` 200 healthy + connected, `environment: production`, uptime 404s; `episode_metadata` on `127.0.0.1/32:5432`, **PostgreSQL 17.11** | PASS |
| D. Migration inventory | **418** applied rows, **409** files in the live tree, **none unapplied**, excess = the same **9** retired names; both new migrations **`APPLIED (expected)`** | PASS |
| E. Flags | all four lines **ABSENT**; `dev.env` still `76e3666a…`, `app.env` still `69b3a68e…` | PASS |
| F. Gates | `404 VOICE_STUDIO_OFF`; `404 VOICE_FROM_FOOTAGE_OFF` | PASS |

**Every item Evoni asked to confirm after a successful deployment:**

| Asked | Measured |
|---|---|
| Exact target SHA | `b12526fe8586c3cb6b75dad9de7aacca133a0803`, clean tree |
| Healthy API, connected local database | `/health` 200 healthy + connected; `episode_metadata` on loopback, PostgreSQL 17.11 |
| Zero pending migrations | `pending after: 0` and `MIGRATIONS OK` in the run, and independently: 409 live files, none unapplied |
| Both gates still closed | 404 with `VOICE_STUDIO_OFF` and `VOICE_FROM_FOOTAGE_OFF` |
| No new workers | two pm2 rows, no voice process, 0 occurrences in `ecosystem.dev.config.js` |
| Production unchanged | deployments list still at the 18:54:51Z `b12526fe` release; this run created none |

**Two arithmetic closures, both exact.** 409 files + 9 retired = **418** applied,
with nothing unapplied — the ledger has no unexplained row either side of the
deploy (416 = 407 + 9 before, 418 = 409 + 9 after, +2 for the two migrations).
And `dev.env` is **regenerated from `app.env` on every install**, yet it hashes
to the same `76e3666a…` as the pre-deploy baseline: the deploy changed nothing in
the effective configuration, flags included. That is a stronger statement than
"no flag was written" — the whole generated file is byte-identical.

### Phase 1B interactive testing: where this leaves it

The dev box now runs the Voice Identity code with both columns in its local
database, both gates closed, both workers as they were, and a rollback tree at
the pre-deploy base. The deployment half of the exception is complete and its
conditions were met in full.

**What remains unauthorised**, and is therefore not done: setting `VOICE_STUDIO=on`
in `dev.env`, the `pm2 restart episode-api --update-env` that would make it take
effect, and the synthetic fixture writes (1 show, 2 registries, 4 characters, 1
episode with its script, 1 directly-inserted source row, 3 candidates). The
controlled test plan and its cleanup are recorded earlier in this document; the
source-row correction found during the safety review applies — `studio.createSource`
cannot be used on dev, because it ffprobes and uploads to S3.


---

## Controlled development-only identity test: the package (authorized 2026-12-05)

Evoni authorized one controlled development-only interactive acceptance session.
This section is the material for it. Five files, in four parts:

| Part | File | What it does | Who runs it |
|---|---|---|---|
| A | `A-enable.sh` | re-confirms the box, records the `dev.env` hash, adds `VOICE_STUDIO=on` to `dev.env` only, restarts only `episode-api`, proves dev is open while production stays closed | dev box |
| B | `B-fixtures.js` | inserts the synthetic fixtures and drives takes through the real Voice Studio services | dev box |
| C | `C-browser.md` | the 375px browser pass, with the exact text the page should show | Evoni's browser |
| D | `D-cleanup.sh` + `D-rows.js` | restores `VOICE_STUDIO` to ABSENT, restarts the dev API, proves restoration three ways, then removes the synthetic rows in FK-safe order | dev box |

### Two corrections to my own earlier plan

**1. The source asset does not need a direct row insert after all.** The safety review
recorded that `studio.createSource` cannot be used on dev, because it calls ffprobe and
uploads to S3, and concluded the `voice_source_assets` row had to be inserted by hand.
That conclusion was unnecessary. `voiceStudioService` exports `setMedia()`, the seam the
integration suite already uses (`tests/integration/voiceStudioIdentity.integration.test.js:46`),
which replaces the media layer **in the calling process only**. Part B injects a stub whose
`upload` keeps the bytes in a `Map` and whose `probe` reads a JSON file, so nothing reaches
S3 and ffprobe is never called — and the source still goes through `createSource`, keeping
its sha256 de-duplication and its immutability. The running API is untouched: it still holds
the real media layer. This is strictly better than a hand-written row, so part B uses it.

**2. The page shows two different identity claims, and I had them confused.** The first
dry run failed two of my own expectations. `take.speaker_identity` is what the association
**recorded** (`storedIdentityState`), so it reads `unset` until a character is recorded —
it is *not* where ambiguity appears. The live diagnosis is
`view.identity_by_speaker[speaker_key]` (`matchSpeaker`), and that is where `ambiguous`,
`not_found`, `no_show_scope` and `lookup_failed` live. Had I not dry-run this, part C would
have told Evoni to look for "ambiguous" in the one place the UI will never show it, and a
correct product would have been reported as a defect. Part B now asserts both fields
separately, and part C states the distinction in a table.

### Validated by dry run, not by assertion

Both scripts were run end to end here, against a real PostgreSQL 16 cluster with the
**actual migration tree** (all 211 migrations, both Voice Identity migrations included):

```
== 20261204120000-add-registry-character-speech-voice: migrated (0.006s)
== 20261205120000-add-line-voice-association-registry-character: migrated (0.006s)
```

Part B, after the two expectation fixes: **24/24**.

```
PASS	B1 resolved	833f99b9-2643-4d93-ad1b-30cbaeb6e6b7
PASS	B1b resolved in the page view	{"status":"resolved","reason_text":"This speaker is this character.",…,"display_name":"Guest (test)",…}
PASS	B2 ambiguous records nothing	null
PASS	B2b ambiguous in the page view	status=ambiguous, options=2 (Lala brand voice (test), Lala (test))
PASS	B2c and the take records nothing yet	unset
PASS	B3 unmatched records nothing	null
PASS	B3b unmatched in the page view	status=not_found, options=0
PASS	B3c and the take records nothing	unset
PASS	B3d the picker lists the show's characters	4 character(s), available=true
PASS	B4 independent take identities	833f99b9-… / null / null
PASS	B5 mismatch refused	409 IDENTITY_KEY_MISMATCH ack={"registry_character_id":"833f99b9-…","character_key":"guest","speaker_key":"mrs. dubois"}
PASS	B5b nothing was recorded by the refusal	null
PASS	B5c an acknowledged mismatch is accepted	833f99b9-…, identity_set=true
PASS	B5d filled in place, not re-associated	1 row(s), superseded_at=
PASS	B6 the ambiguous take approves	current
PASS	B6b the admin disambiguates	c4efbfcd-…, identity_set=true
PASS	B6c the approval row is untouched	identical=true, state=current
PASS	B6d a different character is refused	409 IDENTITY_ALREADY_SET
PASS	B6e and it did not overwrite	c4efbfcd-…
PASS	B7 beat 8 "Lala:" is ambiguous too	null
PASS	B7b the old association is superseded	superseded_at=set, superseded_by=the new row
PASS	B7c its approval is invalidated	state=invalid, invalidated_at=set, invalidated_reason=take_reassigned
PASS	B8 no S3 object was written	4 key(s) held in memory, 0 sent
PASS	B8b the source rows are stubs	episodes/…/voice/sources/fa86a1fd….wav | …

24/24 passed.
```

Part D, on that same data, and then again for idempotence:

```
rows to remove: {"approvals":2,"associations":5,"candidates":4,"sources":4}

ok    un-link superseded approvals  (2 row(s))
ok    approvals  (2 row(s))
ok    take revisions  (4 row(s))
ok    un-link superseded associations  (5 row(s))
ok    associations  (5 row(s))
ok    takes  (4 row(s))
ok    source assets  (4 row(s))
ok    episodes  (1 row(s))
ok    characters  (4 row(s))
ok    registries  (2 row(s))
ok    the show  (1 row(s))

left behind: {"marker_shows":0,"episodes":0,"characters":0,"registries":0,"takes":0,"approvals":0,"sources":0}
database now: {"shows":0,"episodes":0,"registry_characters":7,"registries":1,"takes":0,"approvals":0}

RESULT: SYNTHETIC ROWS REMOVED.
=== and again, idempotence ===
no show with slug zzident-show: there is nothing of part B's left in this database.
RESULT: NOTHING TO CLEAN UP.
```

The `registry_characters: 7, registries: 1` left standing in that last line were **already
in the dry-run database before part B ran**, and part D did not touch them. That is the
proof that its scoping holds: it removes what part B made and nothing else.

One real defect was found in part D by the dry run, before Evoni ran anything. The first
version used `WHERE episode_id = ANY(:e)`, which Sequelize expands as a comma list, not an
array: `malformed array literal`. It failed on its **first** statement, deleted nothing, and
printed the "report this rather than improvising recovery" path — the designed behaviour.
Fixed to `IN (:e)`, with an empty list replaced by a uuid that cannot match.

### The fixtures, and why each case is reachable

One synthetic show (slug `zzident-show`), two registries **on that same show**, four
characters, one episode carrying its script, four takes.

| Case | How it is reached |
|---|---|
| resolved | `Guest:` → speaker key `guest`; exactly one in-show character keyed `guest` |
| ambiguous | `Lala:` → `lala`; **two** in-show characters keyed `lala`, one per registry. Two registries are required: `registry_characters` is uniquely indexed on `(registry_id, character_key)` twice over, so one registry cannot hold the key twice |
| not_found | `Mrs. Dubois:` → `mrs. dubois`; the character is keyed `mrs-dubois`. The matcher does no slug coercion, so these do not match |
| mismatch | the `Mrs. Dubois` line with an explicit choice of the `guest` character → `409 IDENTITY_KEY_MISMATCH`, whose own `extra.acknowledge` block is then sent back, exactly as the contract specifies |

### Isolation, stated plainly

- The flag goes in `dev.env` **only**. `app.env` is not touched, so nothing propagates at
  the next install.
- The media layer is replaced in part B's process only. **No S3 write is attempted**, which
  matters because the box's role is read-only on those buckets anyway.
- The source asset is a JSON stub. It is **not audio**, and it is never evidence that audio
  processing, upload, playback, recording or any provider call works. Do not press play:
  `audio_url` is built by string interpolation from `BUCKET`/`REGION`, which are unset on
  dev, so it points at a nonsense host.
- Every DELETE in part D is scoped by an id read back from the database and re-checked
  against the marker slug. There is no unscoped DELETE, and part D refuses outright if it
  finds more rows than part B creates.
- Restoring ABSENT is done by **deleting the line**, never by writing `off`. Proven three
  ways: the `dev.env` sha256 returns to `76e3666a…`, the classifier reports `ABSENT`, and
  the gate returns `404 VOICE_STUDIO_OFF`.

### Run order

1. **Step P** (part C, bottom) from Evoni's laptop — production gates closed.
2. **Part A** on the dev box. It hard-stops before any write if the instance, SHA, working
   tree, `.env` symlink, `dev.env` hash, flag state, health, local database, pm2 list or
   either gate is not as expected. After the write, any failed verification restores the
   flag and restarts before exiting.
3. **Part B** on the dev box. It prints the episode id for the browser.
4. **Part C** in the browser, at 375px.
5. **Part D** on the dev box — **whatever happened in B or C, including a crash.**
6. **Step P** again.

### Delivery

Pasted scripts have been corrupted by the terminal three times in this workstream, at a
different place each time. The transport is therefore the one that has worked: gzip +
base64, whose alphabet `[A-Za-z0-9+/=]` holds no shell metacharacter, so an injected
character can break the decode or the hash but can never silently change what a script
does. **Every chunk is hash-checked. A mismatch means delete and paste again — never run.**

Setup:

```bash
mkdir -p /home/ubuntu/voice-ident-test && cd /home/ubuntu/voice-ident-test && rm -f phase1b.b64
```

Then paste the four chunks below, in order. After each one:

```bash
sha256sum phase1b.b64 | cut -d' ' -f1; wc -l < phase1b.b64
```

| After chunk | `phase1b.b64` sha256 | lines |
|---|---|---|
| #0 | `3b9e4435a273a94e776671fbdb53bba9d58c96f0218cb8ff48c2e0d3f1d37a19` | 70 |
| #1 | `fcf6ccf23586e72811b853a6a7810ee8d0480e4dffe477a67505abbdfce12d11` | 140 |
| #2 | `b7033f5573c7e458a72f9206cffc23cf168c64449cd5c48668561c78eb7409e7` | 210 |
| #3 | `d6b73f425d3f0c55f9b46ca9c3100cc2f3f711cc54057dcf14a22bc7ee25d475` | 273 |

Unpack only once the last line matches:

```bash
cd /home/ubuntu/voice-ident-test && base64 -d phase1b.b64 > phase1b.tgz && sha256sum phase1b.tgz | cut -d' ' -f1 && tar xzf phase1b.tgz && sha256sum A-enable.sh B-fixtures.js C-browser.md D-cleanup.sh D-rows.js
```

Expected, exactly:

```
f57d9a220fcccf04321f5041b96e5b99d423df13a699ddaf1ed1df5030c8b292
7b3e53feb3e1116134c959f3a4f49025b8f3205d6999c5b59525aeaba90c7bed  A-enable.sh
e9e2d36f934ec17880fd5d5691bfa90bc27192941834eaf0f31f4adbf207ec42  B-fixtures.js
11b89af7edcf694642e1f01598a5243e3a0b818a41a3d64ae2583647d239de23  C-browser.md
c9ec16e4e71669bf5bbe376469e5623037b4814e34a50e7b1659126b0dec5147  D-cleanup.sh
6aab2337b6b5494d8b7f80c8b436093a331e503b001a603cc0812d3ccb6c584c  D-rows.js
```

Run as:

```bash
cd /home/ubuntu/voice-ident-test && bash A-enable.sh
```

```bash
cd /home/ubuntu/episode-metadata && NODE_ENV=production node /home/ubuntu/voice-ident-test/B-fixtures.js
```

```bash
cd /home/ubuntu/voice-ident-test && bash D-cleanup.sh
```

`B-fixtures.js` and `D-rows.js` must run from `/home/ubuntu/episode-metadata` with
`NODE_ENV=production`: both refuse otherwise. That is not cosmetic — `dotenv` resolves
`.env` from the working directory (the symlink to `dev.env`), and `NODE_ENV=production`
selects the same `DB_*`-only configuration branch the API itself uses, so the scripts
connect to exactly the database the running application is on. Neither prints a secret:
they print the host, the database name and the PostgreSQL major, and nothing else from
the configuration.

### The payload — SUPERSEDED, DO NOT PASTE

> These four chunks carry package **v1**, whose `A-enable.sh` and `D-cleanup.sh` hard-code a
> configuration directory that does not exist on the dev box. Use the **v2** payload in the
> section "Package v2" at the end of this document. v1 is kept only so the review above
> still refers to something real.

#### chunk #0

```bash
cat >> /home/ubuntu/voice-ident-test/phase1b.b64 <<'B64'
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
B64
```

#### chunk #1

```bash
cat >> /home/ubuntu/voice-ident-test/phase1b.b64 <<'B64'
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
B64
```

#### chunk #2

```bash
cat >> /home/ubuntu/voice-ident-test/phase1b.b64 <<'B64'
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
B64
```

#### chunk #3

```bash
cat >> /home/ubuntu/voice-ident-test/phase1b.b64 <<'B64'
5AMphUwAYzY0dYHRUEaFPcvILtVvbQQz+ubSEeIBR4M4Nq5p8PZkJzLQ431wvbTx+J7rCEmfboUq
803HdjId85XExNuLnyUIXl+GbM5ZCFMItQTXKMGJHDcFqtVhQZ4a0MJNIsbIztPii4kThKiEQ02H
qcnKycXSSRQb9jwgwAGvqsWlqoNidMzuIEot2gvasboZjN7Hgk2vejQzLAXRFA7h4V/VsYsGCKsk
wGp2iN4KQXYlq+B6zJRCop1LpV8xTAXbunDlECMtBx4HN2oIFxXin4S2wqNTExZ9iKCSkLTYpoku
2SN9HH6k0bcJE6uaF+TF6IbniPxk/wHoVmRNYmI+7dGEQRNtwPEjC39EbJ465H4krtRVaZOl2z5N
CAl+5VTCar2wlVJJZ2xiFnOTF56dbbRpQMIqSIA6OztrB/FlCdLCECykJ07sEvu9JOFSnnl7PhiM
acWXZvHyNXWhBWMVEcmF58r/W4y7bn3lLQw92Xt9VYuPVG2glsZXw6VhfWFB1W6o4CeIqacSpEXl
jdCaE1iDYW/pQ2NJ4MW0CrVI+fFSfdFDXe/kpBUPkVXv3bvFlvuH97Z8sln719N3i28rxIYuvW0s
Df2kE+tqdKVq58mLEkxkmLBSacfePd8e4DSkHtGBd42roqILXKjCxQpmEmN/tPxI/XKwu7VzenT8
Znv34PTg+fPSF89vGiKUqKfPDw6ON1/sMFzu7mbkevsxWXPPZXZyCghKA/80cQ26dQfn2DnUuApJ
pOAwER3WwmGA3yC0rL60WQsjHIf1+PLrwRU+0/V/zcbj5ZVs/NfaanOu//sznu+/W7qOR0vtXrQU
RkS9QI2+zwSAbbaUoEhKBWfYPIR84TSDelDOOBKreue3SYx+nSC+puO/hiJae0IMCEssq3X1Mhh1
axwBZXz0iODLkQhdvaX+Pb5qol7CKVu7ln/onOsNQ8RREVn45+HO1vHp7u72ht+rLTfWVp6uttur
54+D1Uaw3PZNgaOXmxt+u9Fcba6dh09Wn6x1Vjrttfbj1W7QfdoNHwd0CgeNlZVg+cnyiq21s/+L
1Hy8Fq6sra0FwVoYPKLizcaj887q006w3G2ftx89brYfN4PVztPGkyfhk/ajR+eP6OB9+nT16ZNu
uBJ2Gn5p8/Bw4544p9LWwf7zCYUkyMIv0cQj1MdbQFnWJtIKeqXD1wfbpy8Pjo43/Cyx9kv7u3sb
s0WJlErit4nwAXN6vI10wNHf4rcRDpFFb91+tMaZ44PDQwQfi3qEKDLzkldBN6xTrXWE/49x//td
6XKUAV+r1RSOqFpN4Dc8jlX6Hs6syJuh9cQt5f0o9PeZ+hE08pmnRPRggqlZWWbC5BRS5z3kZgD+
1UuAxO1+L0DfvN5DMAXHhbQH3Vt9GSPDAutLrzYWyslReaVIRDAH5kXRgSldV81nWJUlTmMKNwaG
5PPkKt0IrR7e8llMNamd8UjVupgLX/3oNPH5q89WpA5xzlRATTMGf4vRb8tz4Orobtiq7R+cbh1s
79x5JV4JvvDsqmlzVPQ5l4PWKtDCQNXVMkCGQY/z+NNhBTmI6rHRWZxaAOXfOAbJmShW9NAa1kLl
I76FZshbNwaueEyrXx9EZQ+bxKt2N559iv++0b2r8EsSxL1quUIvE28g45Kx4QS/xJkIl4AdtYcb
z4bsq/93r+X9vTysU/9OaUf98IP9aa5TqNQxorLOQ0FzVdEhMcr120m14b3ZR966zZ/3djwUVncV
XybUZUYUByGRqD6SbCCBvplx82cYN2lufmSj+jP6tf3mcG93C76Hn1UCu3TeDy4G5xq95Q/1fJc+
GAw/32DcjNQHenWiaiNa6XNPcTBcshUTiL657FZGGBGKXhD7oWod5f/uIp07jg1foKYW9rPkz+Rm
vYXIUxvKW0bLP/zgtCxDzbSqK9QuiHBkK9iJKP8trvhcMF35g+ny/f39rC6hRq819H6jzfb7ye8b
7xY3lpaQbsRszpFvNmSIMi7YBSpZSW0swP70oVXbeXV4/Jtso8uR8ht1Doez8qxfOj74R4bQrKra
P9Xhm2O2GRH33Vh7WicOqa7/XUJG43jMPPh48J7E8LfayF97qfx/1oKbuBZ2mvZYqXGh2njcr4kC
IG6ptWU/R6jQEd8vnYDeeAv0l8YPCZD0d19tH31oKmlRZ3+EokcU+8ZSBGFoZ6uJGBbOj1L3Szia
cwN8qbxJPW0padyMavosoG4NlZdMk7VeNzc2Zg/8UgcMDq0L/dmq3XnYbL3ayXLtaVA7f2f+Xayo
9XW1WDEDd+HqkcIyr9/SSibBCIaVEXuYNsvVfcAL46CjpyKNJPTOc5GMzoBKyRRx2k7OX9QonZiq
tJ8WEiYotWZe0slkhazgbBQSZad6pe4JnjY5/XW/19FJ3yy6nqCb3gJxM0v1i9443V40UBdIagcl
JAntKOWVwD/RXqT3tS2p6cElvMZkWb0kipNbLj3zOvyVjVwo59t5wV/JhFALMiH44U4I/+12EGM2
azh2tH2sMxtd0NFDVZRTnebjxe7xwZvj3BCMKFgjoawT9iHnu8NYV1Tv9dbGwk/cM/4jIX7JGC84
EQCDkqQs66yXIGSq8TRK6rDrCMn9I9pN27uvj3/LIdEn6SQj9WdlSHU9Ib+m+NWgK6GViPWOkylk
sDKJ8rOgq7pfsrwIKuuNxrfUJUaYlTqJCx96o0EkSQ56/TCNNXsGa8CvphbFvrZLo+LbK/jg0+zv
7e6DPgIH2CufOBkXTuFZYwbLMElWN4P8BGCtWnLM3cmI8VrwJtOOMNteJT0PDNZaB/QViBIozNw4
TQnVErSPL4Pm6lp8fZVAowXqXBMmdX3lUzONpL+6vpJKyeIINOmr/u1iuRZScpjuTim7AhD1YysL
L045Ux1b//kp9ZF6rVmIZALW1fNTCDDOJ5Y/aPfwOiRjSDE2SBYu/UgGw214E8triG55piIntiqG
LvxCelnSkGIV9LGYtynWKlmhEwt6VngpFk16uS6uZpFkJzFb4VEdDEV/fFl14jc1Nwud1YUEvunw
Jb/0Mi9omDPPxL+3VpaXm0sCdRK1NJ9NDmQxRyc0Uz4nE5shIS8TRqijHi0vV5I1cgoIafk/yvc0
t9/yBO6t5zt9SZ0dgoG6WN2fDtbMGAEmXiXioyoF2noeari2FIjjrDN5imsJ75vPVKFJs4oyqtue
OK2pwz3yMyLd27K3/TPL7d7J73eQ3KxSNFmMlYLF2E7PmgHS8uxAvbefndc2eQLNJRirZJhuokEj
3umpZe+abOoESPo01YevD7aOcA6JdJcQAEdMDJ0DhsvLNpaf2HaOeCQMfsHBPy4QPXNIpEE6UyLK
XRxZtFoOaGT+iiwPJHZtKcU2RJkIgv+igRMfZ69XjEJaBV6kuq+UXjQfUtuooBf2d/cSGM6poJTb
jGIKkkzti4ZXVFhDzRZuyiJQJaxAkWI8zzKlWr/QN3/y5oPXRpfOkhcNnB8n0kAacFY/Pgm82988
/CbgH6YXBaaJBav5mr4ih82Zq05fDliGpi7HobMcTuHi5ThsovCgO3ivpXf5Q3k/aq3XM49+3wTR
mH6sq+XlZb5AU4UXbCPURiiaLeLkq4lXExuoMMFQMYnQ04C4wyKVt9D0KlZU3do7ONrZRm/WJXoG
uiql9T9+Ja0c2HqJzSp+4z8f/FPVjNo3byOLxZjWDvuDm4oDngQrkdNJqOdXLBndlczAMX+4UyCP
l77IgwnuOImr8hgqhFqHM2XR6bBR0ZTMcxpuphrO4q0/reUU8k5vupk0XUqUoJvizl6jGd5/sZNJ
6UjTB6WRDTrSRvu+VZgbNzTxXPmL0/cSZuKSYKPws0P87jsln3DUGP7UNY9vHu5ipNqi2KMj+PeU
vmYQLSx1/YQtFbd+EJ2Z+GxPfVfINbMriWwN09n4enTR43OPE2fY018PjXt8GcSX6+o6Ni7M7dsx
VNHDW3ZFiIwuAJ94lWRotB/pgBqmk6wZtlSq1ASl2IfJGc3nZMseHP6m4w9oB2YDHlIZEaTR857W
vKL/MO4YqwLRPZJgr4eIGqlhORxxqvnshwbWoh/SRn7irGRaTJEIENAzGhsIlcMKzbYquSVx2pog
TiSNcjs5ecVLd7eAPGgAqowuF9qHKxr4lzIBVue3WjeWtEFkfer9kuBBMjHebChRLDrR3kB3nz1z
docpR8w4vNW6dXWvcFY0k8k8Qv4Rnp7DiJxqMyqHE6A8MWt1i5AOCdDTMxO6svpab8p1w+K5NXWi
Wx9KYYPJ3Pbjujm6dKwayWHNrPiw+jBBLN+VYulBO4ToPnLfZhXSmt49goGUuE9My/f0OtIFpnSu
uIXJElu+FSdszJHcCpp80Wh/Hf/9oOpfzIAjsk4TkAYxZnBnrrIDlMmp2K0YHr09E5PuAJzEhxiI
TYKoeTtAx36mXljtdWbqJ/Dx9sIkBMCAjW8Tn2311Se6nZkY+txqeymmSPvpMC+PRrDKh5lVfhhD
P3vdr+bo2w9i6dsuU4mluYedzc/cVM42mcnDhplJh4lt38/FTm1wwqodJqsGYbv5UNm/6Qj/IiIa
qb0Ye/wiwd/0Rwi6wz4bPwQetNIn3M4+pJVtdbCfpChWh8lIRRGnr5pj/pw57Ql8Tlm3nVz8U3ko
q2NB74cf6fiUWBSdsH1bXV1zwirOsMoU8SYYITM+vCY5j9cln+Qxd/KvdiGaP/Nn/syf+TN/5s/8
mT/zZ/7Mn/kzf+bP/Jk/82f+zJ/5M3/mz/yZP/Nn/syf+TN/5s/8mT/zZ/78Rc9/Aed1Q68A8AAA
B64
```

### The acceptance matrix, to be filled with actual results

Part B prints its own rows and writes them to `/home/ubuntu/voice-ident-test/B-results.json`.
Part C's rows are Evoni's observations. Nothing below is filled in yet: the dry-run
evidence above was measured on a throwaway PostgreSQL 16 cluster in the agent session, and
it is **not** a result from the dev box. The dev box's own results replace it when the
session runs.

| # | Case | Expected | Actual (dev) | |
|---|---|---|---|---|
| A | dev gate open, production closed | dev 401, production both 404 with their codes | | |
| B1–B1b | resolved | the one in-show `guest` character, by UUID | | |
| B2–B2c | ambiguous | nothing recorded; two options offered | | |
| B3–B3d | not found | nothing recorded; no options; picker still lists four | | |
| B4 | independent take identities | three takes, three separate claims | | |
| B5–B5d | mismatch | refused, then accepted on acknowledgement, filled in place | | |
| B6–B6e | approval preserved | approval row byte-identical, still `current` | | |
| B7–B7c | reassociation | old row superseded, approval `invalid` / `take_reassigned` | | |
| B8–B8b | isolation | no S3 write; the source is a stub | | |
| C1–C5 | the line chips | the exact text in part C's table | | |
| C6–C8 | the picker and take chips | two options on the ambiguous line only | | |
| C9 | 375px | no horizontal scroll; the mismatch sentence readable | | |
| C10–C11 | approval states on screen | `current` preserved; the moved take `invalid` | | |
| D | restoration | `dev.env` back to `76e3666a…`, ABSENT, both gates 404 | | |
| D | rows | every synthetic row gone, nothing else touched | | |
| P | production | unchanged, before and after | | |

### Standing

Production Voice Studio activation is **not** authorized and is not part of this. Nothing
in this package touches production: the only production contact is an unauthenticated GET
that reads two gate responses.

---

## Executable-content review of the package (2026-12-05)

Evoni asked for a review of the **decoded** contents, not the transport hashes. The
payload was extracted from the committed document at `62574b82a` by the heredoc
boundary — the same bytes her paste produces — decoded, unpacked, and audited.

```
b64 lines: 273
b64 sha256: d6b73f425d3f0c55f9b46ca9c3100cc2f3f711cc54057dcf14a22bc7ee25d475
tgz sha256: f57d9a220fcccf04321f5041b96e5b99d423df13a699ddaf1ed1df5030c8b292
7b3e53feb3e1116134c959f3a4f49025b8f3205d6999c5b59525aeaba90c7bed  A-enable.sh
e9e2d36f934ec17880fd5d5691bfa90bc27192941834eaf0f31f4adbf207ec42  B-fixtures.js
11b89af7edcf694642e1f01598a5243e3a0b818a41a3d64ae2583647d239de23  C-browser.md
c9ec16e4e71669bf5bbe376469e5623037b4814e34a50e7b1659126b0dec5147  D-cleanup.sh
6aab2337b6b5494d8b7f80c8b436093a331e503b001a603cc0812d3ccb6c584c  D-rows.js

./  ./D-cleanup.sh  ./B-fixtures.js  ./D-rows.js  ./C-browser.md  ./A-enable.sh
```

Five files, nothing extra in the archive, every hash as published.

### 1. Entrypoint and scope — CONFIRMED

`A-enable.sh` and `D-cleanup.sh` begin `#!/usr/bin/env bash`; `B-fixtures.js` and
`D-rows.js` begin `'use strict';` and refuse to start anywhere else:

```
B-fixtures.js:30  if (process.cwd() !== APP) { … process.exit(1); }
B-fixtures.js:31  if (process.env.NODE_ENV !== 'production') { … process.exit(1); }
D-rows.js:24      if (process.cwd() !== APP) { … process.exit(1); }
D-rows.js:25      if (process.env.NODE_ENV !== 'production') { … process.exit(1); }
```

No `sudo` appears in any of the four (0 occurrences). The only `git` use is three
read-only commands — `rev-parse HEAD`, `status --porcelain`, and a `-d .git` test.

### 2. Writes confined to the local development database — CONFIRMED

Both Node scripts refuse a non-loopback host before any statement:

```
if (!['127.0.0.1', 'localhost', '::1'].includes(String(cfg.host))) fatal('not a local database. Nothing was written.');
```

`B-fixtures.js` adds three more pre-write refusals: PostgreSQL major must be 17, more
than five shows is "not the dev database", and a leftover marker show means stop and run
part D first. `NODE_ENV=production` selects the `DB_*`-only configuration branch — the one
the API itself uses — so `DATABASE_URL` is not consulted at all.

Part B's **direct** writes are four INSERTs and nothing else: `shows`,
`character_registries`, `registry_characters`, `episodes`. Candidates, associations,
revisions and approvals are all created by the real services, so no invariant is bypassed.

### 3. `setMedia()` is process-local — CONFIRMED

```
src/services/voiceStudioService.js:113  let mediaImpl = null;
src/services/voiceStudioService.js:114  const media = () => (mediaImpl ||= defaultMedia());
src/services/voiceStudioService.js:116  function setMedia(m) { mediaImpl = m; }
```

`mediaImpl` is a module-scope variable in Node's per-process module registry. Part B's
`node` process gets its own instance and the override dies with the process. The running
`episode-api` is a separate process whose own instance lazily resolves `defaultMedia()` →
`./rawClipMedia`, the real S3 layer. Nothing is written to disk, to configuration or to an
environment variable, so there is no mechanism by which the override could reach the API or
any production media service. The stub's upload is `uploaded.set(key, size)` — an in-memory
`Map`, returning a `memory://` string. **No S3 request is made.**

### 4. Part A verifies before it changes anything — CONFIRMED

Sections 1 to 4 run before the single write at lines 134–135:

| | |
|---|---|
| 1 | IMDSv2 instance id, shape-checked before it is compared or printed, equal to `i-016395bb5f7a51a0b` |
| 2 | HEAD equals `b12526fe…`; `git status --porcelain` clean (exit status captured separately from the pipe) |
| 3 | `.env` is a symlink resolving to `dev.env`; `dev.env` sha256 equals `76e3666a…`; `VOICE_STUDIO` ABSENT in **both** `dev.env` and `app.env` |
| 4 | `/health` healthy and connected; `/_diag/health` on a loopback `DB_HOST`; no voice worker; **both dev gates** 404 with their exact codes; **both production gates** 404 with their exact codes |

Any failure in these calls `fatal`, which prints `RESULT: STOPPED. No change was made.` and
exits 1 before the `cp` and the append. `app.env` is only ever read.

### 5. Part D restores regardless of B or C — CONFIRMED

`D-cleanup.sh` reads nothing B produced except `ids.json`, and `D-rows.js` runs without it
(`ids.json is missing; falling back to the marker slug alone`). Its failure handler records
and continues:

```
bad() { printf 'NOT RESTORED: %s\n' "$*"; FAILED=1; }
```

so a failure in step 3, 4 or 5 does not skip the later steps. Its only hard exits are in
step 0, when the instance cannot be confirmed or is not the dev box — before any change.
The ordering matters: the flag is removed and the API restarted in **steps 1–2**, proven in
step 3, and the rows are removed in **step 6**. A total failure of row cleanup therefore
still leaves the flag restored and both gates closed.

### 6. Cleanup scope — CONFIRMED, with one deliberate deviation

Every statement is scoped by a bound id list. There is no unscoped `DELETE` or `UPDATE`,
and no statement touches a table outside the fixture set.

The deviation, stated plainly: **part D does not treat `ids.json` as the authority.** It
finds the show by its marker slug in the database, derives episodes, registries and
characters from that show, and uses `ids.json` only as a cross-check —

```
if (rec.show && rec.show !== show.id) fatal(`ids.json names show … but slug … is …. Stopping; report this.`);
```

— then refuses outright if it finds more than part B creates:

```
if (eps.length > 2 || regs.length > 3 || chars.length > 6) fatal('that is more than part B creates …');
```

This is deliberate. If part B dies between creating a row and writing `ids.json`, a
file-driven cleanup would leave that row behind for good; deriving from the marker show
cannot. The two guards above mean it still cannot widen beyond part B's own fixtures. If
Evoni would rather it delete strictly the file's ids and orphan anything missing from it,
that is a one-line change — but it trades a complete cleanup for a literal one.

### 7. No production write, provider call, worker start, deployment or stray restart — CONFIRMED

Complete outbound inventory, all four scripts:

| Target | Method | What |
|---|---|---|
| `169.254.169.254` | PUT token, GET | IMDSv2 instance id |
| `127.0.0.1:3002` | GET | `/health`, `/_diag/health`, both gate probes |
| `primepisodes.com` | GET, unauthenticated | the two production gate probes |

Nothing else. Zero occurrences of `aws`, `s3.`, `elevenlabs`, `nthropic`, `AI_GATEWAY`,
`npm`, `deploy`, `sequelize-cli`, `db:migrate`, `.sync(`, a destructive DDL keyword, or any
`curl` carrying a body (`-X POST`, `-d`, `--data` all zero). The only pm2 verbs are `jlist`
(read) and `restart episode-api --update-env`: no `start`, `save`, `stop` or `delete`, and
`episode-voice-worker` is not defined on dev in any case.

One thing to expect rather than be surprised by: **part A can restart the dev API twice** —
once normally, and a second time inside `restore()` if a post-change verification fails.
Part D restarts it once. No other process is ever restarted, and both scripts fail if the
pm2 process list changes.

File mutations outside the database are exactly: `dev.env` (one appended line, removed by a
targeted `sed -i`), a byte copy at `/home/ubuntu/dev.env.before-voice-test` (shredded by
part D once `dev.env` is proven back at its baseline), and `/tmp/g.$$` for each gate probe.
Nothing in the application tree is written.

### 8. Failures stop and preserve the restoration — CONFIRMED

Before part A's write, `fatal` exits 1 having changed nothing. After it, every failed
verification — restart, health, database, either gate, production, the pm2 list — calls
`restore()` first and then `fatal`. `restore()` deletes the flag line, falls back to the
byte copy if the hash does not return, restarts, and prints the hash, the classifier and
the gate. `B-fixtures.js` catches everything and prints where `ids.json` is and that part D
must be run. `D-rows.js` stops at the first failed statement, prints what is still present,
and says not to improvise. Restoring ABSENT is always a deletion, never a written `off`.

### Verdict

**GO.** Nothing in the decoded contents exceeds the authorized scope, and the only
deviation from the eight conditions as worded is the cleanup-scope one in §6, which is
narrower in effect and stated above for Evoni's call.

One note on my own method, not on the payload: the one-line extraction I used in the last
commit to prove the document's base64 matched the package was correct when the chunks were
the end of the file, but it would over-read now that this section follows them. Extracting
by heredoc boundary — what Evoni's paste actually does — gives `d6b73f42…` and the five
published hashes, so the payload is unaffected.

### Operator run order

1. **Step P** (part C, bottom) from the laptop — both production gates 404 with their codes.
2. `mkdir -p /home/ubuntu/voice-ident-test && cd /home/ubuntu/voice-ident-test && rm -f phase1b.b64`
3. The four chunks, in order, checking the cumulative sha256 and line count after each. A mismatch means delete and paste again — never run.
4. Unpack, and check the five file hashes.
5. `cd /home/ubuntu/voice-ident-test && bash A-enable.sh`
6. `cd /home/ubuntu/episode-metadata && NODE_ENV=production node /home/ubuntu/voice-ident-test/B-fixtures.js`
7. Part C in the browser at 375px, using the episode id part B prints.
8. `cd /home/ubuntu/voice-ident-test && bash D-cleanup.sh` — **whatever happened in 5 to 7, including a crash.**
9. **Step P** again.

Production Voice Studio activation remains unauthorized and is not part of this.

---

## Package v2 — the configuration path corrected (2026-12-05)

> **SUPERSEDED by package v3 (2026-12-06). DO NOT PASTE the v2 payload below.**
> v2's `A-enable.sh` let an unreadable production status endpoint continue, and
> v2's `D-cleanup.sh` claimed "production unchanged" on no measurement. Both are
> corrected in v3. v2's `B-fixtures.js` and `D-rows.js` are byte-identical in v3.

### What was wrong

`A-enable.sh` and `D-cleanup.sh` in v1 both began:

```bash
CONF='/home/ubuntu/episode-config'
DEVENV="$CONF/dev.env"
```

That directory does not exist on the dev box, and never did. Evoni found it with the
verification step before part A:

```
ls: cannot access '/home/ubuntu/episode-config': No such file or directory
/home/ubuntu/episode-metadata
```

The configuration of record is `/home/ubuntu/.config/episode-dev/`, which both the runbook
(`docs/runbooks/dev-environment.md:64`) and the installer (`scripts/dev-db/install-dev-app.sh:44`,
`CONF="${HOME_DIR}/.config/episode-dev"`) state plainly, and which the box itself confirms:

```
instance: i-016395bb5f7a51a0b
.env -> /home/ubuntu/.config/episode-dev/dev.env
HEAD: b12526fe8586c3cb6b75dad9de7aacca133a0803
```

`app.env` is in that same directory (`install-dev-app.sh:59`, `:111`), so one constant
accounted for both files. Nothing on the box is wrong and nothing has drifted: the instance,
the SHA and `episode-metadata.prev` are all as the post-deploy baseline left them. The
mistake was mine alone — an invented path that no document and no script ever used.

The earlier readings in this document are unaffected: the baseline, pre-dispatch and
post-deploy procedures all resolved the path from the `.env` symlink rather than naming it,
which is why they read `dev.env` at `76e3666a…` and `app.env` at `69b3a68e…` without
trouble. v1 regressed that into a hard-coded guess.

Part A would have stopped safely — section 3's `sha256sum` and hash comparison run before
the single write, so the worst case was a wasted paste, not a half-changed box. The
executable-content review did not catch it because it audited what the scripts *do*, against
the eight conditions, and never asked whether a path they name exists. A review of behaviour
cannot validate an environmental assumption; only the box can.

### The fix

Both scripts now **derive** the configuration directory from the `.env` symlink — the thing
the installer itself creates — and then pin it to the documented location, so a genuine
relocation is a hard stop rather than something silently accepted:

```bash
[ -L "$APP/.env" ] || fatal "$APP/.env is not a symlink."
LINK=$(readlink -f "$APP/.env" 2>/dev/null || true)
[ -n "${LINK:-}" ] || fatal 'the .env symlink does not resolve.'
[ -f "$LINK" ] || fatal 'the .env symlink does not resolve to a file.'
[ "$(basename "$LINK")" = 'dev.env' ] || fatal 'the .env symlink does not resolve to a file named dev.env.'
CONF=$(dirname "$LINK"); DEVENV="$LINK"
[ "$CONF" = "$EXPECT_CONF" ] || fatal "the configuration directory is $CONF, not $EXPECT_CONF …"
[ -r "$CONF/app.env" ] || fatal "$CONF/app.env is not readable, so VOICE_STUDIO cannot be classified there."
```

In part A this is the head of section 3, before the `dev.env` hash check, the flag
classification and every later use. In part D it is a new step 0b, straight after the
instance check and before the flag is touched; its failures exit with
`Nothing was changed.`

Tested against six layouts:

```
a correct        -> OK: CONF=…/.config/episode-dev DEVENV=…/.config/episode-dev/dev.env
b wrong name     -> STOP: not a file named dev.env.
c wrong dir      -> STOP: configuration directory is …, not /home/ubuntu/episode-config
d broken link    -> STOP: the .env symlink does not resolve.
e not a symlink  -> STOP: …/.env is not a symlink.
f no app.env     -> STOP: …/app.env is not readable
```

### v2 hashes

`B-fixtures.js`, `C-browser.md` and `D-rows.js` are **byte-identical to v1** — they never
named the configuration directory. Only the two bash scripts changed:

| File | v2 sha256 | |
|---|---|---|
| `A-enable.sh` | `31e533200ac090e139a41d172148433f05e29d495e53148aade0a86a2a790254` | changed |
| `B-fixtures.js` | `e9e2d36f934ec17880fd5d5691bfa90bc27192941834eaf0f31f4adbf207ec42` | unchanged |
| `C-browser.md` | `11b89af7edcf694642e1f01598a5243e3a0b818a41a3d64ae2583647d239de23` | unchanged |
| `D-cleanup.sh` | `339bc148f08a3c76850a8bd0ecfb1c4468d82901a48acb28dbceaf5159293537` | changed |
| `D-rows.js` | `6aab2337b6b5494d8b7f80c8b436093a331e503b001a603cc0812d3ccb6c584c` | unchanged |

Archive: `43f70030b91d4fc1cb9828c09cf31772263c113e769bd8b0fc2dbaa34fda0638`

### Before pasting: confirm the two anchors

Part A refuses unless `dev.env` still hashes to `76e3666a…`, so check that first — one
read-only command, no secret printed:

```bash
sha256sum /home/ubuntu/.config/episode-dev/dev.env /home/ubuntu/.config/episode-dev/app.env
```

Expected, as the post-deploy baseline recorded them:

```
76e3666aa6ea4de7214fc59ca0dbfb472b72a5c9188e8b44f4bac99598de3ec1  …/dev.env
69b3a68e…                                                          …/app.env
```

If `dev.env` differs, stop: something changed the dev configuration since the deployment,
and that is a finding to report before any test.

### Delivery, v2

```bash
cd /home/ubuntu/voice-ident-test && rm -f phase1b.b64 phase1b.tgz
```

Paste the four chunks in order. After each:

```bash
sha256sum phase1b.b64 | cut -d' ' -f1; wc -l < phase1b.b64
```

| After chunk | `phase1b.b64` sha256 | lines |
|---|---|---|
| #0 | `0cb56bad425605d63b0d187fa6b4385b911e861e13cd42b3803eaeac73ddf87b` | 71 |
| #1 | `461a2702beae5e6828bee1d08927c255f5209e262b142e680c3471ec43f4508d` | 142 |
| #2 | `c8d82033ede333587b155f907c2151c5407ec3e4aa45dca0cde900f4360ff929` | 213 |
| #3 | `2241fec0fa32e0046c965262d9dddf6ebb12e6f22234152079e3af37b4b3a58a` | 281 |

Unpack only once the last line matches:

```bash
cd /home/ubuntu/voice-ident-test && base64 -d phase1b.b64 > phase1b.tgz && sha256sum phase1b.tgz | cut -d' ' -f1 && tar xzf phase1b.tgz && sha256sum A-enable.sh B-fixtures.js C-browser.md D-cleanup.sh D-rows.js
```

Expected, exactly:

```
43f70030b91d4fc1cb9828c09cf31772263c113e769bd8b0fc2dbaa34fda0638
31e533200ac090e139a41d172148433f05e29d495e53148aade0a86a2a790254  A-enable.sh
e9e2d36f934ec17880fd5d5691bfa90bc27192941834eaf0f31f4adbf207ec42  B-fixtures.js
11b89af7edcf694642e1f01598a5243e3a0b818a41a3d64ae2583647d239de23  C-browser.md
339bc148f08a3c76850a8bd0ecfb1c4468d82901a48acb28dbceaf5159293537  D-cleanup.sh
6aab2337b6b5494d8b7f80c8b436093a331e503b001a603cc0812d3ccb6c584c  D-rows.js
```

### The v2 payload

#### v2 chunk #0

```bash
cat >> /home/ubuntu/voice-ident-test/phase1b.b64 <<'B64'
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
B64
```

#### v2 chunk #1

```bash
cat >> /home/ubuntu/voice-ident-test/phase1b.b64 <<'B64'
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
B64
```

#### v2 chunk #2

```bash
cat >> /home/ubuntu/voice-ident-test/phase1b.b64 <<'B64'
MunJJLxT9xVJLAramFNsc/RHBp9c62Nbd15zvfDIjwjbxpxXSqR5aVIkEXrIDiEGSx0VuBGrJrDA
b34vFrgAX4pZYC54Lwtc5J71dQzxKLVT+Owo6GvKUqVD3we9NC7ew3nkhc4c8+HgjBU0ExQWno+a
TYmRiLNIRGTwuSkRjrimlMzYgUs+4CA4eQS3fm3nyYiVZnQZifAngg8npTYdaNgVdxngE2qiVUJ3
nusUG0jD/Ek0A6Y/BLoYQtaaVNzDKs6sB3YhxaFpdPiDGbQ3KQ72zdvo5vdjYN/kMKfL2XpccT05
R1CzbGQj/RiemT6yvHigFCf4EffPQyrrmgWFv+P5YjaNZ1a4u5rbgNZTyCihauBvjXSJIsxyS0iH
7oMjpbKYUtxJYWl0ba+aUqBO76tx8p7WB4Genb4sF7HasHouRE9JauLo07+XwaGYN1l1o1R9Ztb5
4LlyVC8WA5/Csny4pKLOv4hEu3FsoFiLQLeBjvRHuAH7NVx1FKcEpF+XUOhIYH81MTcmmQFoQ97h
fKzEVXURDHpJ8ZpaVMjHelpzdJFMb9wUUKIPT3JAcWSeycWK/NtrZmwhlgr5Z3Rsm2+uOEIWqjBw
z9J41I2naCiXdLxNkptB9rpsc3G+PuGUT2arm3AF2fIB7/jAcbZNZltOCu2izuldhI246rAmhJ8E
n/pQa1MnaKhRn+QJf2yREePRE41hiIJRIvXjhnTdBrx+UR7UkiimlYrPiZGTibYpNdo6/wJUdzGU
pLfikCtPtXcKOJlYytedFFUmg5XjfZLBxST7GfxcR/1PqoI1WrAJxgbUzKCaICayf1T0+S9XLnFu
lWo2YcqoUZgy5f0Yr5A0hb/oTChuRKZkV+e8QJK15aw/gPW7MuJJ/A6A8xEP70MCpyvouaybO7y0
HnghW+JO6fRmk1JFZPKVvKib+pIoqiCTRL8X12zimnRWm1yHTRAHZpSpF5ALnP2kqA727G7bMJIC
c7KNKcnLaU6ASU4xf6c4YSle5Ri4go6kphVr/D5M0n++pG16qF7uv9vbckNXdao7SeDfYIRIahHG
1Xe3f97eVZuvtzf/caiANMgfeoC6m4Tqn8YagEDTYdwwXaU6Uy3Oc1O6q1aqDVYOVCpBKpFIKmvO
23d7+gIsXgRHhv9pklVSJ+ixpS+pcf88yMyatKCLEJDux4LX1IEdouE6OgpGnjN/xOSH6KqE8KSC
gUl25oRxRP2nZTSVnkyaF7Bb/mBwW6lk0l9xNg4Ekv17p0BtJPmF/7A27rn/ERFomfyfzeXl5mP+
zz/jM0P+zy1VGXFiAaQBde6FyceX5xOAbnHcTyzZLLXNNTZpRfVOremkWAExqnU63uuxf0bC5qgH
h1DWDXOySzDOyJVDAnk0FOcBH+piOcI5MbP2KzV5IvnCkzrnSKfy/rmPm50Ai5kwTkrEfpGc6nKk
8/3D5U4a4AsptzmJgDAMkRqzTxe8rUR7DWA3F1HssDqgIizsdAa3eqCezXK5c6Z8ZySgvbHJ/h3X
JEdzLAoTagR8ufAqnKoBHI2lT5yE1NHIWnL1J6a1tJTj21Ja/lslrDw53H33yslayVqx/59TV07I
VPl7ZKD875MNMpsYUKcFzKX3k+R+JEQf2lkLPg0Re89+N6ORf8vs6OnOnqq0P1VP1/Bc/Ng5mki8
tFliV4f/Y7cGWHGUFOLbNzq0ly+hu5e8nJyqSl+FJ648fnjLwpLJFri3v7eNLGSzXYBq54wbg75J
TxJrFRK21CfWDJCrRUmv/lsmg9JRqo2cskRiGiNdQMuPuiLy6/8FWhPtTEl0n/HcsvO8y+NxbNKM
VquSg3Z6WkfOR2oTO+aC4ZlQtpM4eDa68cBTIrE9epObKtZgXxxgnviE1ndgOYev8gdae1GyAbVs
ieibdN5nfTntoUh0KjrXQwMkQtgFVhL2qTPcFOUlMllsOO3H/TmKkqMhSU/0HWq4bn+ObIqICzTO
VJmhSfYahnHHITKG4RAsis4ssyD6OKMLsph6mvJBI5bNvy3OUqZTULXb0KxsHKrwK8aXTV8mN3BK
alZuuhEav7BUxxztiBFOiW15jWu9j/bV5u72xp56d9Aw/nT63lttxcWkEqZKYiJ4YZjvOAnxBQpz
kwrK4hpW0CaCMlXuVAdXrGQnnq/M+qxBkTR4iFtXGEvdm/FcbQrK7kCboisVJ7QYR5oxbmvwOz0O
ZeNKnMizmiSd4lTnDu3AIqdv6fTHOkc+May0ByR6SuMBey/6Aok4SbCjZiaQAj0M+mxnu8HeIewa
0fyMcIoZptLQODvCYBgnRoeMsjCdg80gj+QySeGPniZYIlhhJ7qmUdrCMQrO72uqMNnSNzYLmMKU
nhvNFSPfT1N7UpTCSDri5DBSfM6PqtyfUZtPVKRSImGpqE+qzamYMxhkpxd6K6tbc/NQM2KfO6+c
PtGhifHZuCeLZhuSwNHIPUrUnVqPLBpP/cawE7xnLBUCwjX0rkz6pZ6rFt/ek/SHHi3hkdsPerZq
SKPesGONgJdy15AfpsXAmFoxN5v9uN40SFejHy034R79doOEqtM38V0SNNjJOx9Oz1YoBPQ+K5ij
GmdkCKqc4M8Wm5QhcAL0vKl2UgNOyYe1kWROmd5CUm4G+DPZDlzoUjQ+1aYE3jmEZtWipEEsGKRo
bEZxLGtbvctl9itWK4idJ3drhif3c40D2jb0pTqDq/CYs/OaHOvZzWJ2AJeRNDXH3lVY5zuKEwNx
gizgZ98dbG0cbRej3OH2Uc6izjlWJk11YqkhQeuDPnVT3Um1rVUeD8f5+9vRjh/iNTGtscQf3pYu
8pRHwxmS/UAcv7/PRUvlbLsJq+Vu4T9iwTI9mLRms1CS2ZZtptX6lkbcW2ZyjT2EstzflDlss61k
eJypIA2v6h541XQz6ahWt6HJfIVps1s1ESDCuehWhTs+n9BgckJmG5zCUuUZGGbRdINpPNBiWRa6
K1Vo5kxSQRkJg/6muTWRvFIix4cC82rOWno88DsBvIKNuukDhCbupKGziTuuoc7HNQXd4YfEk+x+
jVSbf1lBKHMWRR/xaO4z9+ZOccKKQNSo+Nugs2oTxyMLLVdhLzijzdITA1iqgJGf2ALWgwwsQgLA
5z1xc8YusbPZjrDBLWM9y9ciscxwSzo5rlF/nF2NRG6AGXyMKyfAiGm1tw8Dcki05Dqxi3FJq47u
WZEu19FfNN8nbgv6ktq2Edi0sJTcqqK5YBs7BM7SC3l6Gsmwis1x8i4RKmWrZqKH+I5xEbKKhO+U
3j2l47mBnn0WlsDPRQXMzGgWCun0l1kmUX6cTM2a7cCaSNJmyqXtAJqFZAnHeG9ibQfqTHRpxnTb
38boyl1yf7UU8PUcdAnpODNEtZZiqms4TfgXHynVWk5YLfCvYDVUJ7jgbJH5yGEOMEl5nog1fV3t
s6tVg8Z9FcS6YIMNeZVKyNKwzlseVnWODTe3SzTGtH797rk/s3zBHvkdtsRDc8zfsxV+J8z/ZgRP
43GBV429Lj1ELtgcnsh6Vt3sqaaq4EvK/+Xw172j19tHO5vq7f4vh+rt9pv9n7e3sv4uh/tvtkWp
uHOoDo92iJ8+oHfbe0f2/tr+eE31Mj4djtfLd9z2N7q7sDrz3UHe5WWaE4s39cR17t9FZI0vPvNQ
lphRiI+cNvZ63+yb0ljYrGvHqcZl74/xMbjH/2Nx9clq9v7X5uLyo//Hn/H53viIwbnD8aJj1z5V
WXqyMvxExwUuhYA3aqm0T//jpnnWNvci7bBKMDi2DLdtx3IR/WZ0HvbHkdrYekOnFryQ6/2w4Wq/
tQ2kND8PW5SoJXUyKTBf3UG/+5FNc32U1/fOyh2G8/PWZUt8ccWptqY9UWsl19sT/oHw10gUndHV
WCvW+3I5rSb9DRrfMAiRAdNXwwt6U7/p98YX1IWwR/yqzAfPVR9F6LD4SPy0mTSeJ3RyHEWDDqHV
//2v/6X6B4CjDrer7RKT4IvxeBi3F3AZemOIG51M/vFudGk8HuKFH7cPdg5hzt/Zei6uDaXSqfvw
lP1QLiSngdGlsgcJqynU6ST/yFMa5dFNlMtTy+4r0IV1R0EQOllrjVuLzaLQHfj9SxrNF7Vviqsv
Shh95vW/lL7U63X+R4UkIr8/5MSi9H1+Hl2en6c6SbJYjrLBjR6ZrLHz88YSxhID332FowbVM7B9
Koyjjl5B8BqhM7YJX7IpeXEqhEX8ZwmjgYMSlMSASxsSqST8ON8eRW34kvshnyYXztidgP0zda4B
THp/DM8ikX7oMb0b10pihdbWUfEFovX4/ns2fMol6+NIrmShmsA0Dh9bxWx/T8PZxWrrP9wp6uLV
QHtBfVGItYud4ScL4SzIZpNKnk64p+yU3s3Pu2lFaUb+z//mJHLDIKBtJGn0ERT9hTcPZqomnclV
5OZaaG7y3WfS4htrF4jCVAYHd/n9ML6B+DHWhAe2tYbavIjgg3Vz0afewQLMuJXrmnNFARWo6C1j
l6w/rkp3l9DdqZexSY/3ogd1kztFGHpD1EtpX2T0kW3EBbPHi78J77JQO7tx0L2+mFnfaGzu8IEb
Hzdle+Rx1tBU6di/jdN5A6lTdqOLE7PgPfdpfj6N+GY5lzE/7l10p5x6OcmGwfmIVIWL8FXUIPWi
WyfgNMs8NIa1Alj33mM3oQEMnKg+8ZJXDtTSaTG2MsG0Niba/BJ3jiWQ0MVLtstjIoN47NrYLnCX
axiVXIgNmp4dJ/0H+/VwU3KY0fFD8yWnqpAAyYEZj/uheNh1AlAA7Z4oNOAX7WfCD0ulOrWxucpA
kqBLTrcaM/lBczXJHnzFIA06ANeINNPGy+Xe01f20UnEGQnpHJC4Tne8ldRWqan5CXdozFeNhoiD
O+HmyM028/4NcJ5xkkU0ZGxPLNtR5syfSMZYdiOZ9WCt9tHNF2gGuZQbZIkTzchd8pm1RCr9ro/d
YvYTnTS3mgikaPq4YJdhQ0nPn2omYGISP/Rus+npbCC889K0cY2WB+cdv3HnGyz95pJ9laokG5M3
q8nrBHUaYlSw0+kk1sIefNeCwA3Zx5nNQmDoYDyNgFaqPza+BzpMVw/yGQ9SeB7ipIhrwqiI7F1E
o/5/RiHc5WiKInHwIe7qhpc9SrKCCvmx+xbEhHpwM/KHaemGeD1tw5WDiMDlBgi4tNhItXOFIxv7
DP64XAdikGAAZyTwaR3hqivJAGKbqxiszJikWX6JuaQxqf+Mokv2puNBNxctUtqwxfhqdM0OGmN3
NLKBbX58LHjLLHjfBD2Kq8WOGwTZ8ZG0TRAcgwCTo/NKaJIhMJn3vYhSyfTZTU1SGxBYkJOrUQec
hu5803beoeZJ1CU6yQcCNRDqt3ZaOcY3DIRgoaExPK/GUUnpEPaaHZNscHt0hKY1fd5hBzfSgzYD
B64
```

#### v2 chunk #3

```bash
cat >> /home/ubuntu/voice-ident-test/phase1b.b64 <<'B64'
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
PH4eP4+fx8/j5/Hz+Pn3/Pw/K/lsJgDwAAA=
B64
```

The operator run order is unchanged from the review section above, with these hashes in
place of v1's.

## Unexpected production Voice Studio gate, and package v3 (2026-12-06)

### Why this section exists

Part A of package v2 refused on 2026-12-05 at 23:57Z. Its section 4 read the
production Voice Studio gate as `401 AUTH_REQUIRED` where the baseline says
`404 VOICE_STUDIO_OFF`, and stopped before its single write. **No dev flag was set,
no process restarted, no fixture row written, no backup file created.** Nothing is
owed in cleanup. Evoni suspended Phase 1B and directed a read-only investigation
plus a correction to the package's failure behaviour. This section files the
correction and the evidence that is measurable from the repository; the live
production readings are hers to take and are recorded separately when they arrive.

### Measured readings, 2026-12-05

Two independent readings of the same route, one from Evoni's laptop and one from
part A's own check on the dev box, agreed:

```
voice-studio/status -> 401 AUTH_REQUIRED               want 404 VOICE_STUDIO_OFF
voice-footage/00000000-0000-0000-0000-000000000000/status -> 404 VOICE_FROM_FOOTAGE_OFF   correct
```

The dev box at the same moment: instance `i-016395bb5f7a51a0b`, HEAD
`b12526fe8586c3cb6b75dad9de7aacca133a0803`, 0 modified paths, `dev.env` sha256
`76e3666aa6ea4de7214fc59ca0dbfb472b72a5c9188e8b44f4bac99598de3ec1`, `VOICE_STUDIO`
ABSENT from both `dev.env` and `app.env`, both dev gates closed, pm2
`episode-api:online episode-worker:online`. Dev was and is at its baseline.

### What a 401 on that route means, from the code

`src/routes/voiceStudioRoutes.js` at `f5b203fb8`:

- `:52` `const enabled = () => String(process.env.VOICE_STUDIO || '').toLowerCase() === 'on';`
- `:53` `router.use((req, res, next) => { if (enabled()) return next(); ... 404 VOICE_STUDIO_OFF })`
- `:95` `router.get('/status', requireAuth, ...)`

The gate is `router.use`, so it runs before `requireAuth` on every route, `/status`
included. With the flag off, an unauthenticated request can only ever receive
`404 VOICE_STUDIO_OFF`. Reaching `requireAuth` at all means `next()` ran, which means
`enabled()` returned true. **The reading is consistent with `VOICE_STUDIO` being `on`
in the running production API process environment, and with nothing else the code
supports.** A proxy, redirect or routing artifact would have to affect
`voice-footage` on the same host in the same second, and that gate answered its
correct 404. That reasoning is not a substitute for the loopback measurement in the
investigation command set, which is what settles it.

### How the variable reaches the process

`src/server.js:7` is `require('dotenv').config();` — the entrypoint pm2 starts. dotenv
resolves `.env` from the process working directory, which on the box is a symlink to
the real configuration file, and it is re-read at **every** process start.
`ecosystem.config.js` does not declare `VOICE_STUDIO` anywhere, so the variable cannot
arrive through its `sharedEnv` whitelist. Two consequences:

1. The configuration file is the expected source, and a plain `pm2 restart` is enough
   for a change in that file to take effect.
2. `scripts/deploy/workflow-deploy.sh:946` runs `pm2 restart "$API_APP"` with **no
   `--update-env`** (there is no `--update-env` anywhere in that script). So a value
   already saved in pm2's own environment for the process would persist across every
   Deploy workflow run and would take precedence over the file, because dotenv does
   not overwrite an existing `process.env` entry. The running value and the declared
   value can therefore differ in either direction, which is why both must be read.

`scripts/deploy/workflow-deploy.sh:68` confirms the production process name is
`API_APP="episode-api-prod-hotfix"`, with `WORKER_APP="episode-worker"` (`:69`) and
`VOICE_WORKER_APP="episode-voice-worker"` (`:73`). That name is the Deploy workflow's
own managed process, not a hand-started one.

### Deploy history (read from the Actions API, 2026-12-06)

The `Deploy` workflow (`.github/workflows/deploy.yml`, id 222068756), last six runs:

```
2026-12-05T18:54:04Z  success  main  b12526fe8
2026-12-05T07:58:23Z  success  main  5e056ac75
2026-12-03T15:43:07Z  success  main  ad2f6235d
2026-12-03T14:44:12Z  success  main  f6626c335
2026-12-03T12:17:59Z  success  main  f81b91761
2026-12-03T05:26:49Z  success  main  361638222
```

This bounds when a restart could have made a file change take effect, but it does not
establish when the setting changed: the workflow does not write configuration files,
and a value saved in pm2's environment would survive all of these runs. The
configuration file's mtime against the process start time is what narrows it.

### Script-tab recording mode (investigation item 6), from the code

`frontend/src/components/Episodes/EpisodeScriptTab.jsx:1501`:

```js
voiceStudioMode().then((mode) => (mode === 'off' && live ? voiceClipsApi.list(episodeId) : null))
```

The legacy voice clips are loaded **only** when the mode reads `off`. The comment
above it (`:1496`) states the intent: "With Voice Studio on (or its status unknown)
the old clips are neither listed, played nor recorded here: lines are recorded in
Voice Studio (B2b)."

`frontend/src/lib/voiceStudioApi.js:33` resolves that mode from
`GET /api/v1/voice-studio/status`, once per page load, and only `{ on: true }` reads
as `on`. That route is `requireAuth` and **not** `authorize(['ADMIN'])` (`:95` above),
so **any signed-in user** receives `{ on: true }` while the flag is on.

So if the flag is on in production, then for every signed-in user the Script tab is
in Voice Studio mode: the legacy clips are not listed, not played and not recordable
there. For an admin, `ScriptReadActions.jsx:83` and `EpisodeDetail.jsx:141` also
surface the Voice Studio entry points, and the whole feature is reachable. For a
signed-in non-admin the legacy path is withdrawn while Voice Studio itself refuses
them 403 on every route except `/status` — they lose the old clips and gain nothing.
That is the designed consequence of activation, in force without the activation
decision. It is a code reading, to be confirmed by observing the Script tab in
production without creating or modifying any recording.

### Package v3 — failure behaviour corrected

Evoni's ruling: "An unreachable production status endpoint must be a STOP, not a
permitted continuation. Require the exact expected HTTP status and gate code."
Reviewing for that family of defect found three, not one.

**Defect 1 — `A-enable.sh`, an unreadable production continued.** v2 was:

```bash
prodok() { # prodok "<reading>" "<want>" ; 000 = no egress from this box, recorded not fatal
  case "$1" in
    "$2") printf 'CLOSED\n' ;;
    '000 NO_CODE') printf 'UNREACHABLE FROM BOX - verify from your laptop (step P below)\n' ;;
    *) return 1 ;;
  esac
}
```

That arm returns 0, so part A would have gone on to enable the dev flag with
production's state unknown. v3 passes on exact equality and nothing else, and says
why it failed:

```bash
prodok() { # prodok "<reading>" "<want>"
  [ "$1" = "$2" ] || return 1
  printf 'CLOSED\n'
}
prodwhy() { # prodwhy <gate> <reading> <want> - why it failed, in words
  case "$2" in
    '000 NO_CODE') printf 'production %s gate could not be read from this box (%s). That is UNVERIFIED, not closed, so it is a STOP: this test may not enable the dev flag while production state is unknown. Read it from your laptop (step P) and run this again only once it reads exactly %s.' "$1" "$2" "$3" ;;
    *) printf 'production %s gate is not closed: it answered %s, want exactly %s. STOP.' "$1" "$2" "$3" ;;
  esac
}
```

String equality replaces the `case "$2")` arm so that no want string can ever match
as a glob. Exercised against eight readings:

```
404 VOICE_STUDIO_OFF        -> CLOSED
000 NO_CODE                 -> FATAL (UNVERIFIED, not closed; STOP)
401 AUTH_REQUIRED           -> FATAL (not closed)
200 NO_CODE                 -> FATAL (not closed)
404 NO_CODE                 -> FATAL (not closed)
404 NOT_FOUND               -> FATAL (not closed)
(empty)                     -> FATAL (not closed)
404 VOICE_STUDIO_OFF extra  -> FATAL (not closed)
```

`404 NO_CODE` mattering is the point: a generic route-not-found, from a build where
the route is absent, is not the gate reporting itself closed.

**Defect 2 — `A-enable.sh`, a glob accepted any 401 on the dev gate.** v2 line 162 was
`case "$G1b" in 401*) ;;`, which would accept `401` with any code or none. v3:

```bash
[ "$G1b" = "401 AUTH_REQUIRED" ] || { restore; fatal "dev voice-studio gate did not open as expected: it answered $G1b, want exactly 401 AUTH_REQUIRED."; }
```

The exact string is the one the same route returned in production on 2026-12-05, so
the expectation is measured rather than assumed.

**Defect 3 — `D-cleanup.sh` claimed production unchanged on no measurement.** v2:

```bash
case "$P2" in '404 VOICE_FROM_FOOTAGE_OFF') printf 'production voice-footage: CLOSED\n' ;;
  '000 NO_CODE') : ;; *) bad "production voice-footage answered $P2" ;; esac
```

A bare `:` — silent — and the final line then printed "production unchanged". v3 adds
a counter separate from `bad()`, because dev can be perfectly restored while
production could not be read, and those are different facts:

```bash
UNVERIFIED=0
unver() { printf 'NOT VERIFIED: %s\n' "$*"; UNVERIFIED=1; }
```

All four end states, exercised:

```
FAILED=0 UNVERIFIED=0 -> DEV RESTORED. ... production measured unchanged.          exit 0
FAILED=0 UNVERIFIED=1 -> DEV RESTORED, PRODUCTION UNVERIFIED. ...                   exit 2
FAILED=1 UNVERIFIED=0 -> RESTORATION INCOMPLETE. ...                                exit 1
FAILED=1 UNVERIFIED=1 -> RESTORATION INCOMPLETE. ...                                exit 1
```

`unver()` records and continues, as `bad()` does, so every remaining restoration step
still runs. No end state claims production unchanged without having measured it.

**Step P** in `C-browser.md` now stops on no answer, not only on a wrong answer.

The flag expectations themselves are deliberately unchanged: the package still
requires both production gates closed. It was not relaxed to make the preflight pass.

### v3 hashes

```
A-enable.sh    3a119634deac9ad1da50aaf8252e417ee24504cb7fd35bf0a7aaab0cb2f59b5e   changed
B-fixtures.js  e9e2d36f934ec17880fd5d5691bfa90bc27192941834eaf0f31f4adbf207ec42   byte-identical to v2
C-browser.md   898afad85ef026d5b81074c8b790b9bbfc14759b02a8d8a04ae19671201d7eb2   changed
D-cleanup.sh   4eb3f89253638ed89e0f7db441dad2581e22e90abc171d5cd4662220d79cc21e   changed
D-rows.js      6aab2337b6b5494d8b7f80c8b436093a331e503b001a603cc0812d3ccb6c584c   byte-identical to v2
archive        4dae8baf426a58add07bc78befd4728ae2a1c8188b05366a5bb49db5cfc59dec
```

`B-fixtures.js` and `D-rows.js` are unchanged, so the PostgreSQL dry-run evidence for
the fixture run and the FK-safe row removal still stands as filed. `bash -n` and
`node --check` pass on all four executables.

### v3 delivery payload

Nine parts of at most 36 lines. The manifest first, then each part, then
`sha256sum -c` after every part rather than after all of them — four corruption
events in this delivery have each been caught only by a hash, and one was caught late
because the checks were batched.

```bash
mkdir -p /home/ubuntu/voice-ident-test && cd /home/ubuntu/voice-ident-test
rm -f phase1b.b64 phase1b.tgz part*.b64 parts.sha256 v3part*.b64 v3parts.sha256
```

```bash
cat > /home/ubuntu/voice-ident-test/v3parts.sha256 <<'MAN'
7de7eba7996da0247db5e73cc012e8579e7cde7ad6ae9bdbe825dc7cb6367ecc  v3part00.b64
d7bb1a3a57188fade7b373d3228222d504784fc5582541c2e2f325a896e32832  v3part01.b64
f4bbc83a5ec496272f7b505669dfd65caa34a93e475f4e67f681966366771bb2  v3part02.b64
67ee9e05801abc1758393d1279d0880fc026c6c9a759043def914e8264c2b3b8  v3part03.b64
157ad89bebf899aa1cb8754e75a648d9b88822b7309e87d970c0c90909a16edc  v3part04.b64
293bb3cc4b016707675d474f871db933b431dafeb1a7e6319237f000a9b276f6  v3part05.b64
292850c09d171a0491a531232e520917cedac61b52c5c2660dc7151e78c79e3d  v3part06.b64
f2ed0f36266797c13c637630d48c6ddc940ed977f4d7076caf97af10f1df572c  v3part07.b64
eb878953a219e171d502a35b4f3972a5532fc99e82cec7256a5be822d05708aa  v3part08.b64
MAN
```

#### v3part00.b64  `7de7eba7996da0247db5e73cc012e8579e7cde7ad6ae9bdbe825dc7cb6367ecc`

```bash
cat > /home/ubuntu/voice-ident-test/v3part00.b64 <<'B64'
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
B64
```

#### v3part01.b64  `d7bb1a3a57188fade7b373d3228222d504784fc5582541c2e2f325a896e32832`

```bash
cat > /home/ubuntu/voice-ident-test/v3part01.b64 <<'B64'
qcqHcgXlV0C2C6qeUA9SPt5TgGXaQwCl8oirvAnKB3lxRw+XdAJETawkD+NRZVk1c8WUDaBlkpG7
3BRyDhV9dSrPVrUw/yrRRFI7qvkpmy3mbMo3jXAtnsW5NKqIyhFEhkyUXo9PrNb2Do+nZFeCuWSf
doyOxNFBR9VpZuqqBARyUsZdCU3yV13nOaxq8hVHl18H8ZyUCzWFSZ2oLE0nz39whTQi1SqDTElG
zTi4ono996rAyGwNBR6hS1R0ZIsROLR7xyuI+fEiiFymU2npMl0smlsREgfLI+EtCpl1ZgKXKejH
witk6JLKXcFb6jLYwYwlnnDLpHzSiyY1oLyE2F5LCieGdRGVnxwqMlXAeuBwtc5MUp7WM7OB/5rt
zUajVZdQ7wuWyWsH0xSZo/A5C7OQKV9njF2KIIdZHmzDVqNRzWSUGyAjy++ga6rYa2sS7kLTc7QU
UgepgWqYqT8MNuEYAkYf4YtMpQA6GZDATUdRbHwsJ68c17r+Gj8Lg+7jKo0BZ3QvWwu5na8vVfTv
KlrvlWjbaJe/3VHhntTtOWFsrhFGr8i1BEhbSxeqvfuSeyyqQCo8kJeUVxfjCDpVnwJ7Ut0r1gZU
isr6MeG6KRo9pug37Z9RGiKL+8wB5LoELJdfiPHSjOUlmV2uOpb13Zq8L1rTeVhRIgUyx5Ib6tEa
lLGgtHKgMXOP/TQFFqNAjqJVK0Yg/NdNSvgo9dLWqxBVXzfNusTDRS+4rmyiWnrd+pbZ4yCIrGtW
Lx8PjjIYuagAkEcDwoNkrH3d1NYNVlCXB7ekEHASSWCrsVUIa1cnBwerGXMBu1hWYnxeQOpcQXBV
UwFuLQE+OD15c3VwcnLefd1/CHye3lX4LYI/LAqFI1/LaePzYYkMW4+e+rA4UA+dB8UxzIkjN3i9
OIYoDupz0sBYdqoFkTOLzEdYoA/9X7r750mRQFsL6TMxlhp2cssh8BEY8k1sFDCPzLVL+p5kMXk0
yOGL47f908HBoN+rwXzi2pN8tsAxM0RoFldCEBkQ1ipUpHDMLQNMyNgYzQjGQYy4W43WjtFsGY3t
trRZLPHcAAm+YSF3BWWqHpaNq/1DsntBtm2FIWVPgZ/QMQ9iz4GJhVkstQMJHhX7yQYM3iM4Uh1K
R2DuooPOlqbzYtEkksJQsOT32PKwHqmpKkO0A669YCTa+QE+hbnlUz0mhqMbAobkw1S097wA+UCt
ZEIVfFLdNnkD2kvVpd7T8Jqg7GmqhSUtrdxSii+bVNDMdYv2j07O+j3UiNKdAD6fLHLQ8Q5ekqT3
IEUCEgUYQG+VWEhImIygO3M4tZZls6NFbQ7RSqEmNKjGrl6FvJIqpXjKE5Ui/qv8VrhhtcGCCiJa
Bk95lXo/VrSsR5nVJgpDqZiIGm05Xwhyai3E0EygOXFO3KKqSmni1KQKFvtoYtVE1SKIQ/CsGSb+
UOERBoBhVegVenOJ0rqm6lzsuwWiGyJjC08a2LhuU3XvBb+08qYGu7uCaRsPMqrgp9oEWCYIqM1P
MdUT2pRDoqLnWlSiQXRXSvSJ/Ajmkmv8sy7bYrnKpZKoiZ53TPqDQERKkaBqFUYte2z9IVzKr+mP
AIMoU8/4zu8eHcHwtG+gIzh+3Yf9w/7+z2cw7J6hKdCWEXXJ//H3v8k/oSFCgGpHVElW7sFl4/4t
fyWsuLF6ZckOR7rEJ09AviJvklRkpJmJvneHA1opyKTQxaTzt0KDOvDLdUfPCjEc6Y6FU3lUZanB
k7V14q7YCRXqnRDL4/DaFZkeQ4/L0nxXLU1QPLH4ZBdiLnpAVFAuhKuYLSCyqCmsmp/0SkhJLg0d
EaZkMyjsaiaFmJxiSFUSniG3mi+ZgzwZ/goH3cFRv4cuzwlk3TWlzp3LWaHUl0jHrtpqIvpp9z7Z
PsVID4YRzzChZdQ/gFz/qLX3A3ll7jH0Ic9zkiwW5oh8LiM4ro0sPJf8P04qKyLJ4bqngM6QCjwr
FbpWJHdNyqYAQEU4pXU+oaqA/9m0N93k2DYTxx6IBQjL1UtSDzLGaI9TifXNArQNIndvL2cdyTgs
P5nv0PbEV9sR6ziZ8ZEqflnFYkQsCPqRu2EZUMGYHTNVyJwLUOx5lLqK/TpllLtJUZOfKRMBU6dd
sESTBe5nZnIkpWKNIxZS56G1XDBvf1vrYZWU9fUyCIwJjYK2x7YlWtpXSmE54muNiVVKY18NeIC4
9Rju71GsYknbFYVexRqUr5ujf67i/Kbpf7rkRJdXKWQ1W40mdC/OD69O+/99MTjt96pJVTp6VFma
Arw/cUggtkZULPUJsUw0EfeGrDYCNHjp5qYxV1nr77Ebsm4cTbAgwKxR7lmiTCgAY6YfULMW4SEQ
E/apHx1Sl1zkinR2ADz3Jj17QseDkqoIwiCOhGvLah5TFdUjVfwu8STdaV9Sj3uq68R4xKosnm7Z
FRNMQreUYq4gNsVRmkvFvUcV5qtEFipzebhH1uSjqoQ/XNLdbyvMHz/3n67MR99Umo/yKTKJ9ivp
+CrnHszM7wVY1aQPSrPz0dfT80fgLmTqXwEpSRBttda3dvlauTafbAYl/bn1+qWva/EleiYDWa5s
SA6cCcJBRfb+MTUTenByLA5inhwf/WrCsNhToa6Ai1merNVEhXFPfldRuGup4VW/NcVLQR+zz5g2
iAOkr5Ak+u5lPgoLVBEJ5haW7NT8QDqp4TARGQwXRP67z8b+X/i8Msbu5yhGxTQ/8r8Ix8Pnv7cb
B64
```

#### v3part02.b64  `f4bbc83a5ec496272f7b505669dfd65caa34a93e475f4e67f681966366771bb2`

```bash
cat > /home/ubuntu/voice-ident-test/v3part02.b64 <<'B64'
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
B64
```

#### v3part03.b64  `67ee9e05801abc1758393d1279d0880fc026c6c9a759043def914e8264c2b3b8`

```bash
cat > /home/ubuntu/voice-ident-test/v3part03.b64 <<'B64'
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
B64
```

#### v3part04.b64  `157ad89bebf899aa1cb8754e75a648d9b88822b7309e87d970c0c90909a16edc`

```bash
cat > /home/ubuntu/voice-ident-test/v3part04.b64 <<'B64'
1IrK189ve59VPbdQ5tXWI/jy7jtypTaL0kR98WgsC54P66FDs6CyZ5BPSRVTV73EsNbOBzZW/+6K
44P0yGzn40+IggZXfhmFVSUR0ybqfNSEiicctdo5S7pnvxZnYkGsNfrD8KPPO2bW5qdX2nPbLxO6
l/nM6ivV2m0enLROfjz7S/PHs/3W8f72yc4bvBwMzY1ZvuOAo2+55CK20qifxNzKzI1+LUPgocVi
gwOZ6K8hvRgMb/px9zL+Zf0TF3W4j6YQVRvnA/YAkdZ9bLZKWLhDjtGOCls5lwJ6WDWrTanY5fTo
Ao+AY8wz7y/GGEqZrQXwBDcut3vetpIvkGksSqp9y1uBRvZ8CUtO80XK4q7q7fBLF2G1mL18yRoW
TwUM27PSj7eZEn4Nkq5ZSXlfEwrBbjCp5Ym9kyGNbkpdPY+K7zeypO2ewVtQtrFzh8gwxvvF1wyc
LV3PfZYS4MNAOswdtJeDZzddAzawF9hh2eZbQ0x3pGNDG+nhvhNkWb6j0LC0mpqzA+8AJOr37dzy
DYPU3aWWsYEvMqfPM6UH2jKeI5mC+e5me1/TsWvq9jCC+cmaZzUe81md11FncfHk0hitBEXFWXby
amxJGdbNI9bNo9ArYJXzwOEwKViepDXMHz07XX3vV/aX2MzfKp+F6f07DjYe45oLIeEGtwHZFbbI
gK0QN328aEct3tzc5jJtWcHZI6OM4XQcO0YE91gnLXJnWziDT0w02sufp+nLiZ9zttRQRWYx+8sc
OaUFTe9QjmFnz6YwlvTyx7buNACIMOqdRmXPoEavJUxSkadYwcmTBm7WiayOXjeoac8hxpIDP5lY
+P4hbDK9uopwF2nRmVE1tA3qwx9D1c7UMFlSu76KsyHHMta8xqK4nq7EmHDRLe0Fmupztsu0DMx3
3oNxB9XsqfMLya5soLo62fjbnsOkFhtI5+8/bISdZQbbltHCHRqmaBk2zmHv2VX4lH7RpoItBd3+
oj2FKxZtKg8EKXsKDxhbSg6cq8ilBL19oZ2ofhN6pg3LrDBzKceR3PRqqnLPci+5Z97iMH39F6+N
jpNrgMah99zpYDKcQlXA8oj57q/Y+fTEdnCjTGhcx64wS0dIxZaiuXfxNNO18FiPmFcNf5VFYwjD
Q68jws6rV7TYCpWXL1xo4tOU2+I3uqRapUfKmZ2tWGHY3kN04R/Pjpsnv0yf+RV7UayVfL7q4ULN
axobJkJAGkmIiItvMM1nT0JhhkWdL1QxHmwzmKNjfJ7NgXuUtRQ8Ryi1+uSWgxHi1j3Hc2JWo4di
RSkJmisPEZmgLx4z6n6hRxpxhUa3vreks+fE+8PreI513hdovsRdpiHwM+vrAS40DNd1o3npuNE0
1Opi2YUdx7fR4dTr0Exprj8+B3whN89eqjJfv2JTvSMrDIf3nyy4BJn2ZB7dqfuKpCcK+jCn+Mwx
Ght6ck8fG7rzWuqFR/6QqA1uAxdam5cmRROhh+wQYqjUMYEbtWqOCLz/a4nABfRSLAJzwXtF4CL3
rC8TiMfeSuG9o6Cv3kmVvvre7/q0eI/kkVc6c8KHQzNW0UxJWGQ+atZTI3HPIlWRIed6KhxJTZ7O
2IZLPuDgcvIYbv36nCejVprRZTTCPxN8OCk1aEPDqphlgM+piVaJ3BnXnhhIw/yzWAZMfwh0MYTs
aVJxD6vYsz6zC56EpsnhNxbQ9j0Jdv/t8ObXE2D3c5TT4Wg9rrqe7iOoWTa6kX4Mz8wIUV4CcIoz
/Eh6lwMq6x4LinzH+GIxjTEr0l3NbUDbKWSUMDXwt9AvUURZbgnp0H1wpFSWUoo7KSKNrh1UPQPq
4r4aJ+9FfRDoWfRlpYiN0Nq5cHtKwhoPP/17HTgUyyYb7i1ViSeqc3mksoilwJc4WT5+qobtvyNk
v3OPDRxrFeTW1zf9cd2A/RqmbdryRoyTKxh05GJ/NT1uTCMD0IKcYX+sJFX1ATlXbfGaWiUWOJic
1xxbJPMbNwSU2MPTGFB8M8+EA0R03E0zNs5Tgvgz+m6bjkjD/aeF6+6lybiTLLBQPtX3bdLYDLLW
ZZmL8/UZh3wyS91cV5AlH/OKjx1n2xTbslNoF3UO7yJixLTNlhB+En/iHKrUCRrqsDfgjHSGGDEe
jWgMQwyMclM/CaXr9sLrzyqAWRLFtFHxGxLkBNE2pEZDx1+A6S6BkVRnqZan2jsFkkwi5etOiCoT
wcrxPsnQYhr9DH6u494nVcEcrdgAY31qpl9NCRPRPyp6/5fUyxxbpZoNmDIOC0Om/DTBKwRN4S86
Eop7I1PCIHNcIInactHr4/S7MmYkfgXA+RsPPw0InK6gcVk3EZW1HXglW2KmdHizeaEiMvFKXtdN
fQkUVRBJoodgkCZwjR/VJtdhc4kDGGXuBeKCZD/vVgd7djfsNZKC42R7pySvpzkXTHKG+ZlCVA7c
MskLcAUd8dCKOU5je+42v6Vleqy+PXx3sOteXdWh7iTce8gEkdYiiqvvNb9v7mVyCUjUzR0i9U8T
DUCg6WvcOLryOlMtjnNTmlUr1ZCNA5VK7AUS8aLmvH13oGPV8yQ4Ovyf551K6gA9tvQVNR5dxhms
SQu6CAHpfCx4TR1oEQ/Xt6NwyHMRjZn9EF+VKzzeZWDSnTlgHHH/UO1mIuszS4NdShP3PLxA3Ir6
/dtKJRP+iqNx4CLZv3cY0526XjbhVfe3amNx/M+1tbXVZ5n4n2svnm48xv/8V3yeGB6BGJ8OF2XW
B64
```

#### v3part05.b64  `293bb3cc4b016707675d474f871db933b431dafeb1a7e6319237f000a9b276f6`

```bash
cat > /home/ubuntu/voice-ident-test/v3part05.b64 <<'B64'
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
B64
```

#### v3part06.b64  `292850c09d171a0491a531232e520917cedac61b52c5c2660dc7151e78c79e3d`

```bash
cat > /home/ubuntu/voice-ident-test/v3part06.b64 <<'B64'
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
B64
```

#### v3part07.b64  `f2ed0f36266797c13c637630d48c6ddc940ed977f4d7076caf97af10f1df572c`

```bash
cat > /home/ubuntu/voice-ident-test/v3part07.b64 <<'B64'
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
B64
```

#### v3part08.b64  `eb878953a219e171d502a35b4f3972a5532fc99e82cec7256a5be822d05708aa`

```bash
cat > /home/ubuntu/voice-ident-test/v3part08.b64 <<'B64'
cQRMXG4PREkA+HwmjlywSznmtB3hgJuZ6Jn5WqSWGWmJ7dqp+eNiOha9AX45E7hGcxg5MXtHCCA7
IF5ynZ4Lcklrju5alS7X0R+03CfxTrQzV8MobFpZqqmMFGxzh0GyDAaMnjAdVnE4TnmXKpWyVDPZ
w9gXV5SsIuXbs7t7Np4b2NkfIhJEuaxADxY0C5V0+ssikxg/zrjMA0SyuSyNgZm3DwD0EJYlEmMa
Zul+qA/iSwzWkf5/E0FXIib93lrAl0vQBPsuy1RrnlBdw27Cv3hLwf3pjLJaEF+ZzVDtmBZAt0Dk
ZiKvepGnJZruljrkUOshjXsaJ7pgyAd5lcqAtWHJwcI/OMe2m9t9OAFav3z1CG4+c438CkvCJVX3
+RcuhV+J8n8xgft0XBBV27oVD4Y3BXQi82lVM7eq0IsX//r4x4OTN82T1o56e/jDsXrb3D/8vrmb
jXd9fLjfFKNi61gdn7RInj6id82DE+vt0psg8o3v0+JEvf6K2/6F4a7ZnPnuKB/yelEQ62Dhjut4
6/T8CGlmFCbkGB/2Bv9fx6Z+/Dx+Hj+Pn8fP4+fx8/h5/Dx+Hj+Pn8fP4+fx8/h5/Dx+Hj+/7PP/
ANO5hnoA8AAA
B64
```

Then reassemble and verify:

```bash
cd /home/ubuntu/voice-ident-test && sha256sum -c v3parts.sha256 && cat v3part*.b64 > phase1b-v3.b64 \
  && base64 -d phase1b-v3.b64 > phase1b-v3.tgz && sha256sum phase1b-v3.tgz | cut -d' ' -f1 \
  && tar xzf phase1b-v3.tgz && sha256sum A-enable.sh B-fixtures.js C-browser.md D-cleanup.sh D-rows.js
```

### Status

Phase 1B remains suspended. The package is not to be run until the production gate
investigation is reviewed and a new explicit decision is made. Neither flag has been
changed, on either box.

## Environment correction, and the approved read-only production channel (2026-12-06)

### Correction accepted: the loopback instruction was wrong

Evoni, 2026-12-06: the endpoint checks ran from her Windows workspace, not from the
AWS dev or production server, and that local API returned `404 VOICE_STUDIO_OFF`,
`404 VOICE_FROM_FOOTAGE_OFF` and `503` degraded, database disconnected,
`environment: development`. **Those three readings are discarded as evidence about
either AWS environment.** The `503 degraded / environment development` is itself the
proof: no AWS environment reports that.

The fault is in the investigation command set filed above. Its item 6d said to curl
`http://127.0.0.1:$PORT/...`, written on the assumption the shell was on the box. On a
Windows workspace `127.0.0.1` is the operator's own machine. A loopback check is only
meaningful when the shell is on the instance being measured, and the command set did
not say so or verify it. Corrected below: every on-box command is preceded by an
instance-identity check, as part A of the test package already does.

### What the 401 readings were, and what remains unverified

The two `401 AUTH_REQUIRED` readings recorded on 2026-12-05 were taken at the shell
prompt `ubuntu@ip-172-31-19-114:~/voice-ident-test$`, and part A's own IMDS check in
that same run returned instance `i-016395bb5f7a51a0b` with HEAD
`b12526fe8586c3cb6b75dad9de7aacca133a0803`. On that record they were taken from an
AWS box, not from Windows. `AUTH_REQUIRED` is this application's own code
(`src/middleware/auth.js:480`, `:514`, `:584`), so an instance of this Express app
answered, not a WAF, CloudFront or nginx.

What is **not** established is whether `https://primepisodes.com` from that box
resolves to the production instance. Until that is measured, the production Voice
Studio gate state is **UNVERIFIED** — which is not the same as closed and not the same
as 401. The earlier report's operational consequences were written on the reading
being production's; they stand only if the on-box check below confirms it.

### The approved read-only channel, and what it can and cannot do

**Level 1, standing read-only: the Diagnostics workflow.**
`.github/workflows/diagnostics.yml` (F-Tools-2, Evoni 2026-10-29). A session may start
this workflow, and only this one, to investigate production without asking each time.
It changes nothing: environment `prod-readonly`, role `PrimeStudios-ReadOnly-GHA`,
one check from a fixed list in `scripts/diagnostics/on-box.sh` run as `ubuntu` via a
single SSM document. It cannot snapshot, deploy, migrate, restart, read objects or
read secrets. Reports go to the private repository `angelcreator113/prime-diagnostics`,
never to the public log; `docs/runbooks/diagnostics-workflow.md` V1 is the step where
the session attaches that repository read-only to read them.

It is live: dispatches succeeded on 2026-12-03 and 2026-12-05, and the daily snapshot
runs at 06:17 UTC.

**It cannot verify the Voice Studio gate.** By design — `scripts/diagnostics/on-box.sh`
lines 16–17: "It never prints an `.env` value, `pm2 env`, `pm2 describe` or an
unfiltered `pm2 jlist` (those carry the app's environment)." And no check curls an
arbitrary API path: `check_health` curls only the fixed `$HEALTH_URL`, which on the
production box is `http://localhost:3000/health`. So the standing read-only channel is
structurally blind to feature-flag state. Closing that gap would mean a new check in
`on-box.sh`, which is a repository change and outside the current instruction.

**Level for the gate itself: F-Tools-5 production access**
(`docs/audit/F-Tools-5_AgentProductionAccess_Ruling_2026-10-31.md`) — SSM Session
Manager onto the production instance, read-only commands as `ubuntu`. The SSM agent is
Online (version 3.3.5390.0, last ping 2026-12-05T19:18:35Z). This session's AWS
credentials are invalid, so the commands are Evoni's to run.

### Production facts measured through Level 1, 2026-12-06 00:33 UTC

From `latest-health.md`, run 47588335775, and `latest-overview.md`, run 47559148248:

```
public health      200, environment: production, database: connected, uptime 19673 s
pm2                episode-api-prod-hotfix: online; restarts 17; up 328 min
on-box health      200 at http://localhost:3000/health, environment: production
deployed HEAD      b12526fe8586c3cb6b75dad9de7aacca133a0803
HEAD subject       feat(voice): record which Registry Character a line's speaker is
                   (Voice Identity Phase 1) [skip-automerge] (#4017), 2026-12-05 17:10
commits on main not deployed    0
tracked files modified on box   0
unfinished-deploy marker        none
frontend build     2026-12-05 18:54:46
EC2                t3.small, running, profile episode-prod-backend-role
SSM agent          Online
```

**Process lifetime, which bounds investigation item 4d.** At 00:33 UTC on 2026-12-06
the process reports `up 328 min` and `restarts 17`; at 19:22 UTC on 2026-12-05 it
reported `up 17 min` and `restarts 17`. The restart count is unchanged across both
readings, so the process has run continuously since approximately **19:05 UTC on
2026-12-05**, shortly after the Deploy run that completed at 18:54. Whatever
environment it holds, it took it at that start and has not re-read it since.

The 401 readings were taken at about 23:57 UTC on 2026-12-05, inside this same process
lifetime. So if that reading was production's, the flag was on in this process from
19:05 UTC. The on-box check settles whether it was.

Note also that production runs **only** `episode-api-prod-hotfix`: no `episode-worker`
and no `episode-voice-worker` appear in either report.

### Corrected on-box commands (read-only, Evoni's to run)

On the production instance, via `aws ssm start-session --target <EC2_INSTANCE_ID>` then
`sudo -i -u ubuntu`. Step 1 refuses to go further unless the box is the intended one.

**1. Prove which instance this shell is on.**

```bash
TOK=$(curl -sS -m 3 -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' http://169.254.169.254/latest/api/token 2>/dev/null) \
  && ID=$(curl -sS -m 3 -H "X-aws-ec2-metadata-token: $TOK" http://169.254.169.254/latest/meta-data/instance-id 2>/dev/null); \
case "${ID:-}" in i-*) printf 'instance: %s\nhost: %s\n' "$ID" "$(hostname)" ;; *) echo 'NOT ON AN EC2 INSTANCE - stop here' ;; esac
```

Compare that id with the repository variable `EC2_INSTANCE_ID`. If it does not match,
stop: it is not the production box.

**2. The gate, measured on the box, bypassing nginx and the internet.** This is the
loopback check as it should have been written: `127.0.0.1` here is the production
instance itself, port 3000 being the port `$HEALTH_URL` already proves the app serves.

```bash
for u in "voice-studio/status" "voice-footage/00000000-0000-0000-0000-000000000000/status" "health"; do \
  printf '%-58s -> ' "$u"; \
  curl -sS -m 5 -o /tmp/g.$$ -w '%{http_code} ' "http://127.0.0.1:3000/api/v1/$u" 2>/dev/null || printf '000 '; \
  sed -n 's/.*"code"[[:space:]]*:[[:space:]]*"\([A-Z_]*\)".*/\1/p' /tmp/g.$$; rm -f /tmp/g.$$; done
```

`404 VOICE_STUDIO_OFF` means production's gate is closed and the 401 came from
somewhere else. `401 AUTH_REQUIRED` means the flag is on in this process.

**3. The two flags in the running process environment, by name only.**

```bash
pm2 jlist | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s).find(x=>x.name==="episode-api-prod-hotfix");if(!p){console.log("episode-api-prod-hotfix NOT FOUND");return;}const e=p.pm2_env||{};for(const k of ["VOICE_STUDIO","VOICE_FROM_FOOTAGE"])console.log(k+" = "+(Object.prototype.hasOwnProperty.call(e,k)?JSON.stringify(e[k]):"ABSENT"));})'
```

**4. What the configuration file declares, with its mtime.** The path is derived from
the process, never guessed.

```bash
A=$(pm2 jlist | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s).find(x=>x.name==="episode-api-prod-hotfix")||{};process.stdout.write(((p.pm2_env||{}).pm_cwd)||"")}'); \
echo "app cwd: $A"; E=$(readlink -f "$A/.env"); echo ".env -> $E"; stat -c 'mtime=%y  ctime=%z' "$E"; \
for k in VOICE_STUDIO VOICE_FROM_FOOTAGE; do printf '%s: %s line(s)  ' "$k" "$(grep -c "^$k=" "$E")"; grep "^$k=" "$E" || echo ABSENT; done
```

Only those two names are matched, anchored, so no other variable or secret is printed.

**5. Where `primepisodes.com` points from the dev box** — run on the dev box
(`i-016395bb5f7a51a0b`), to settle the provenance of the 401:

```bash
getent hosts primepisodes.com; grep -n 'primepisodes' /etc/hosts 2>/dev/null || echo '/etc/hosts: no primepisodes entry'
```

### Status

Phase 1B remains stopped. No flag, credential, database, worker or deployment
configuration has been changed on either box. Package v3 stays filed and unrun. The
production gate state is UNVERIFIED pending step 2 above.

## FINDING: production Voice Studio has been switched on since on or before 2026-11-03 (2026-12-06)

### The measurement that settles it

Run by Evoni on the production instance (`ip-172-31-26-1`, pm2 process
`episode-api-prod-hotfix` present, app cwd `/home/ubuntu/episode-metadata`), on
loopback, port 3000 — nginx, DNS, any CDN and any proxy all bypassed:

```
http://127.0.0.1:3000/api/v1/voice-studio/status  ->  401 AUTH_REQUIRED
http://127.0.0.1:3000/api/v1/voice-footage/00000000-0000-0000-0000-000000000000/status  ->  404
```

`voiceStudioRoutes.js:53` is the gate and `:95` is `router.get('/status', requireAuth, ...)`.
The gate runs first, so with the flag off that request could only return
`404 VOICE_STUDIO_OFF`. It returned `requireAuth`'s own refusal
(`src/middleware/auth.js:480`/`:514`/`:584`). **`enabled()` is true in the running
production process: the production Voice Studio gate is OPEN.** The footage gate is
closed.

### The source, and the date

```
app cwd: /home/ubuntu/episode-metadata
.env -> /home/ubuntu/episode-metadata/.env          (a real file, not a symlink)
mtime=2026-11-03 14:03:46.680839346 +0000  ctime=2026-11-03 14:03:46.680839346 +0000
VOICE_STUDIO: VOICE_STUDIO=on
VOICE_FROM_FOOTAGE: ABSENT
```

And in pm2's saved environment for that process, read twice:

```
VOICE_STUDIO = ABSENT
VOICE_FROM_FOOTAGE = ABSENT
```

Those two readings are consistent, not contradictory, and together they identify the
delivery path exactly. `src/server.js:7` is `require('dotenv').config()`, run inside
the process at startup; anything dotenv adds never appears in `pm2_env`, which pm2
recorded before the process started. `ecosystem.config.js` declares no `VOICE_STUDIO`.
So the flag reaches the app from the `.env` file at every process start, and pm2 is
not involved at all.

**The file's mtime and ctime are both 2026-11-03 14:03:46 UTC.** So the
`VOICE_STUDIO=on` line was written on or before that moment, and nothing in that file
has changed since — roughly 33 days. The deploy script links `.env` into each staged
release rather than rewriting it (`scripts/deploy/workflow-deploy.sh:590`), which is
why it survives every deploy.

### Correction to this read's own earlier bound

The section above ("Environment correction") bounded the environment to the process
start of about 19:05 UTC on 2026-12-05. That is correct for *this process instance* and
is the wrong bound for *the setting*. The file evidence pushes the change back to on or
before 2026-11-03 14:03:46 UTC. Yesterday's deploy did not cause this; it only
re-applied a value that was already there.

Voice Studio B1 landed 2026-10-27 and B2/B2b on 2026-10-28
(`72fdbceb7`, `3606f2d62`). The flag was therefore switched on in production within
about a week of the feature landing, and has been on ever since.

**The Phase 1B authorization's premise was never true.** It required, and its package
verified, that "both production voice gates remain closed". The Voice Studio gate has
been open throughout Phase 1B's planning, review and dry-run work. Every statement in
this read that treats the production Voice Studio gate as closed is wrong for any date
after 2026-11-03, including the baselines in the earlier dev-test sections.

### Consequences, measured rather than inferred

- **Admins**: the whole feature is reachable in production. Entry points render
  (`ScriptReadActions.jsx:83`, `EpisodeDetail.jsx:141`).
- **Signed-in non-admins**: `/status` is `requireAuth` and not `authorize(['ADMIN'])`
  (`:95`), so they receive `{ on: true }`. `EpisodeScriptTab.jsx:1501` then does not
  load the legacy voice clips, while every other Voice Studio route refuses them 403.
  The Script tab's old clips are withdrawn from them with nothing in their place. That
  behaviour shipped 2026-10-28 (`3606f2d62`), so it has been live for about 33 days.
- **Anonymous**: unaffected; 401 before any data.
- **Nothing self-corrects.** dotenv re-reads the file at every start, so restarts and
  redeploys preserve it.

### Why switching it off is NOT a neutral revert

If Voice Studio has been in use in production for a month, then setting the flag off
makes **every** Voice Studio route answer 404 and returns the Script tab to legacy
clips. Any takes, associations, revisions and approvals created in that time stay in
the database but become unreachable from the UI, and `/playable` stops answering, so
anything downstream that reads approved takes loses them. Turning it off is therefore
a change with user-visible loss of access, not a restoration of a baseline.

The volume of production Voice Studio data must be established before that decision.
The standing read-only channel cannot answer it: `db-counts` has a fixed table list
that does not include the voice tables, and `db-snapshot` (current, 2026-12-05)
carries their schema but no row counts. It needs a read-only count against the
production database under F-Tools-5, on Evoni's instruction:

```sql
SELECT 'voice_source_assets' AS t, count(*) FROM voice_source_assets
UNION ALL SELECT 'line_voice_candidates', count(*) FROM line_voice_candidates
UNION ALL SELECT 'line_voice_candidate_revisions', count(*) FROM line_voice_candidate_revisions
UNION ALL SELECT 'line_voice_associations', count(*) FROM line_voice_associations
UNION ALL SELECT 'line_voice_approvals', count(*) FROM line_voice_approvals
UNION ALL SELECT 'approvals_in_force', count(*) FROM line_voice_approvals
  WHERE superseded_at IS NULL AND invalidated_at IS NULL AND revoked_at IS NULL AND deleted_at IS NULL;
```

Read-only, no table named outside the Voice Studio set, no row contents.

### Minor

`http://127.0.0.1:3000/api/v1/health` answers `302 Found. Redirecting to /health`. The
health route is `/health`, which is what the Diagnostics workflow already uses as
`$HEALTH_URL`; the `/api/v1/health` path in the command above was wrong and is not a
finding about the box.

### Status

Phase 1B remains stopped and package v3 remains unrun: its isolation premise does not
hold. No flag, file, credential, database, worker or deployment configuration has been
changed on either box by any session. The production flag is Evoni's decision, and
changing it is a production feature-flag change needing her explicit yes on a named
command — which should not be given before the data-volume count above.

## Production Voice Studio data inventory: validated queries, awaiting execution (2026-12-06)

Authorized by Evoni, 2026-12-06: a narrowly scoped read-only production data
inventory over the Voice Studio tables, column names to be validated first, no row
contents. This session cannot reach production (AWS credentials invalid here), so the
queries below are prepared and validated; the readings are Evoni's to take.

### Register integrity

`git diff f5b203fb8..00cc214cd --numstat` on this file reports **909 insertions, 0
deletions**. Every section added during this investigation is additive. The earlier
Phase A user-confirmed browser observations, and every other earlier section, are
unchanged and remain the historical evidence of what was observed at the time.

### Column validation (against the current production schema)

From `latest-db-snapshot.md`, run 2026-12-05, the Diagnostics workflow's own reading of
the production database:

| table | timestamp columns present |
| --- | --- |
| `voice_source_assets` | `created_at`, `updated_at`, `deleted_at` |
| `line_voice_candidates` | `created_at`, `updated_at`, `deleted_at` |
| `line_voice_candidate_revisions` | `created_at`, `updated_at`, `deleted_at` |
| `line_voice_associations` | `created_at`, `updated_at`, `deleted_at`, `superseded_at` |
| `line_voice_approvals` | `created_at`, `updated_at`, `deleted_at`, `approved_at`, `superseded_at`, `invalidated_at`, `revoked_at` |

All five carry `created_at timestamp with time zone, not null, default now()`, so the
earliest/latest and by-date reporting is supported on every table.

The validity conditions are taken from the schema's own partial unique indexes, not
invented:

```
line_voice_approvals_current       superseded_at IS NULL AND invalidated_at IS NULL
                                   AND revoked_at IS NULL AND deleted_at IS NULL
line_voice_associations_current    superseded_at IS NULL AND deleted_at IS NULL
```

### The queries, validated

Both were run on a throwaway PostgreSQL 16 cluster against tables built to the column
definitions above, with synthetic rows covering each branch the inventory has to
distinguish: a soft-deleted source, a superseded association, and approvals that are
in force, superseded, invalidated, revoked and soft-deleted. Measured output:

```
            table_name             | rows_total | rows_live |        earliest        |         latest
-----------------------------------+------------+-----------+------------------------+------------------------
 line_voice_approvals              |          6 |         5 | 2026-11-04 10:09:00+00 | 2026-12-02 08:00:00+00
 line_voice_approvals (in force)   |          2 |         2 | 2026-11-04 10:09:00+00 | 2026-12-02 08:00:00+00
 line_voice_associations           |          2 |         2 | 2026-11-04 10:07:00+00 | 2026-11-04 10:08:00+00
 line_voice_associations (current) |          1 |         1 | 2026-11-04 10:07:00+00 | 2026-11-04 10:07:00+00
 line_voice_candidate_revisions    |          1 |         1 | 2026-11-04 10:06:00+00 | 2026-11-04 10:06:00+00
 line_voice_candidates             |          2 |         2 | 2026-11-04 10:05:00+00 | 2026-12-01 09:05:00+00
 voice_source_assets               |          4 |         3 | 2026-11-04 10:00:00+00 | 2026-12-01 09:00:00+00
```

6 approvals, 5 live, **2 in force** — superseded, invalidated, revoked and deleted each
correctly excluded. 2 associations, 1 current. The cluster was removed after the run.

The queries return counts, dates and nothing else: no id, no media path, no dialogue,
no personal data, no credential. They are filed in the operator section below.

### What the 2026-11-03 mtime does and does not prove

Evoni's caution is right, and there is a concrete mechanism behind it. `dotenv` **does
not overwrite an existing `process.env` entry**. So if `VOICE_STUDIO` had been exported
in the shell as anything else before a `pm2 start`, that value would have won over the
file for the whole life of that process, and the gate would have been closed while the
file said `on`. The file is the source only when nothing else set the variable first.

The mtime therefore proves: the file has not been written since 2026-11-03 14:03:46
UTC, and the `VOICE_STUDIO=on` line was written at or before that moment.

It does **not** prove: that the line was added on that date rather than earlier; that
the gate has been continuously open since; that any process between then and now
actually read it; that the activation was intended or authorized; or that the feature
has been used. Only the data inventory speaks to use, and only process-start records
would speak to continuity.

### Operator queries (read-only, production)

On the production instance as `ubuntu`, after the instance-identity check. Connection
values are taken the way the approved diagnostics path takes them
(`scripts/diagnostics/db-check.js:161`): host, port, database and SSL from the app's
`.env`, user and password from the read-only file `~/.episode-readonly.env`. No value
is printed.

```bash
command -v psql >/dev/null && echo "psql present" || echo "psql ABSENT - use the node form below"
```

```bash
v() { sed -n "s/^$1=//p" "$2" | head -1 | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"; }
cd /home/ubuntu/episode-metadata || exit 1
PGHOST=$(v DB_HOST .env); PGDATABASE=$(v DB_NAME .env); PGPORT=$(v DB_PORT .env); PGPORT=${PGPORT:-5432}
PGUSER=$(v DB_USER /home/ubuntu/.episode-readonly.env)
PGPASSWORD=$(v DB_PASSWORD /home/ubuntu/.episode-readonly.env)
export PGHOST PGDATABASE PGPORT PGUSER PGPASSWORD
[ "$(v DB_SSL .env)" = "false" ] || export PGSSLMODE=require
printf 'connecting as %s to %s (host and password not shown)\n' "${PGUSER:-UNSET}" "${PGDATABASE:-UNSET}"
```

Then the inventory:

```bash
psql -v ON_ERROR_STOP=1 -P pager=off <<'SQL'
SELECT 'voice_source_assets' AS table_name, count(*) AS rows_total, count(*) FILTER (WHERE deleted_at IS NULL) AS rows_live, min(created_at) AS earliest, max(created_at) AS latest FROM voice_source_assets
UNION ALL SELECT 'line_voice_candidates', count(*), count(*) FILTER (WHERE deleted_at IS NULL), min(created_at), max(created_at) FROM line_voice_candidates
UNION ALL SELECT 'line_voice_candidate_revisions', count(*), count(*) FILTER (WHERE deleted_at IS NULL), min(created_at), max(created_at) FROM line_voice_candidate_revisions
UNION ALL SELECT 'line_voice_associations', count(*), count(*) FILTER (WHERE deleted_at IS NULL), min(created_at), max(created_at) FROM line_voice_associations
UNION ALL SELECT 'line_voice_associations (current)', count(*) FILTER (WHERE superseded_at IS NULL AND deleted_at IS NULL), count(*) FILTER (WHERE superseded_at IS NULL AND deleted_at IS NULL), min(created_at) FILTER (WHERE superseded_at IS NULL AND deleted_at IS NULL), max(created_at) FILTER (WHERE superseded_at IS NULL AND deleted_at IS NULL) FROM line_voice_associations
UNION ALL SELECT 'line_voice_approvals', count(*), count(*) FILTER (WHERE deleted_at IS NULL), min(created_at), max(created_at) FROM line_voice_approvals
UNION ALL SELECT 'line_voice_approvals (in force)', count(*) FILTER (WHERE superseded_at IS NULL AND invalidated_at IS NULL AND revoked_at IS NULL AND deleted_at IS NULL), count(*) FILTER (WHERE superseded_at IS NULL AND invalidated_at IS NULL AND revoked_at IS NULL AND deleted_at IS NULL), min(approved_at) FILTER (WHERE superseded_at IS NULL AND invalidated_at IS NULL AND revoked_at IS NULL AND deleted_at IS NULL), max(approved_at) FILTER (WHERE superseded_at IS NULL AND invalidated_at IS NULL AND revoked_at IS NULL AND deleted_at IS NULL) FROM line_voice_approvals
ORDER BY 1;
SQL
```

And the by-date rollup:

```bash
psql -v ON_ERROR_STOP=1 -P pager=off <<'SQL'
SELECT day, table_name, n FROM (
  SELECT created_at::date AS day, 'voice_source_assets' AS table_name, count(*) AS n FROM voice_source_assets WHERE deleted_at IS NULL GROUP BY 1
  UNION ALL SELECT created_at::date, 'line_voice_candidates', count(*) FROM line_voice_candidates WHERE deleted_at IS NULL GROUP BY 1
  UNION ALL SELECT created_at::date, 'line_voice_candidate_revisions', count(*) FROM line_voice_candidate_revisions WHERE deleted_at IS NULL GROUP BY 1
  UNION ALL SELECT created_at::date, 'line_voice_associations', count(*) FROM line_voice_associations WHERE deleted_at IS NULL GROUP BY 1
  UNION ALL SELECT approved_at::date, 'line_voice_approvals (in force)', count(*) FROM line_voice_approvals WHERE superseded_at IS NULL AND invalidated_at IS NULL AND revoked_at IS NULL AND deleted_at IS NULL GROUP BY 1
) x ORDER BY day, table_name;
SQL
```

Afterwards: `unset PGPASSWORD PGUSER PGHOST PGDATABASE PGPORT PGSSLMODE`.

### Non-ADMIN exposure, precisely

With the gate open, `voiceStudioMode()` returns `on` for any signed-in user, so
`EpisodeScriptTab.jsx:1501` never calls `voiceClipsApi.list`. `voiceClips` stays empty
and `voiceReady` stays **`null`** — not `true` (loaded) and not `false` (the explicit
not-ready state set by `onNotReady`). The `voice` object handed to the Script tab
(`:1528`) therefore carries `ready: null` with an empty `byLine`. What that renders is
for observation, not assertion; it can be checked by opening the Script tab as a
non-admin without creating or modifying any recording.

### Status

Phase 1B suspended. Package v3 must not be executed. No flag change is recommended and
none will be until this inventory has been read and reviewed.

## Voice Studio production inventory, corrected and hardened (2026-12-06)

Evoni accepted the preparation at `54871fd5e` subject to three corrections and
authorized the corrected read-only inventory only. All three are applied and
demonstrated below on a throwaway PostgreSQL 16 cluster, which was removed afterwards.

### Correction 1 — zero approvals in force does not mean nothing depends on it

The earlier wording was wrong and is withdrawn. Sources, candidates, revisions and
associations are themselves work, and `router.use` 404s **every** Voice Studio route,
not only `/playable`. With the gate closed an operator loses access to:

| what | reached through | lost when the gate closes |
| --- | --- | --- |
| uploaded or recorded audio (`voice_source_assets`) | `/:episodeId/studio` | yes |
| takes, approved or not (`line_voice_candidates`) | `/:episodeId/takes`, `/studio` | yes |
| trims, gain, fades (`line_voice_candidate_revisions`) | `/studio` | yes |
| which line a take is tied to (`line_voice_associations`) | `/studio` | yes |
| approvals and their history (`line_voice_approvals`) | `/summary`, `/approvals/history` | yes |
| the current approved audio list | `/playable` | yes |

So a count of 0 in force tells us only that no *approved* audio is being served. Any
non-zero count in any of the five tables means work would become inaccessible. The
inventory was re-run against a fixture built with **zero approvals in force but live
rows in every other table**, precisely to prove it distinguishes the two:

```
 line_voice_approvals in force      | 0 |                        |
 line_voice_approvals invalidated   | 1 | 2026-11-04 10:11:00+00 | 2026-11-04 10:11:00+00
 line_voice_approvals revoked       | 1 | 2026-11-04 10:12:00+00 | 2026-11-04 10:12:00+00
 line_voice_approvals superseded    | 1 | 2026-11-04 10:10:00+00 | 2026-11-04 10:10:00+00
 line_voice_associations current    | 1 | 2026-11-04 10:07:00+00 | 2026-11-04 10:07:00+00
 line_voice_associations superseded | 1 | 2026-11-04 10:08:00+00 | 2026-11-04 10:08:00+00
```

### Correction 2 — earliest timestamps date the earliest surviving record only

`created_at` dates a row, not the feature's first use. It cannot see a hard-deleted
row, and a live-only filter also hides soft-deleted history. The query now reports
`earliest_surviving` over every row present and `earliest_live` separately, and the
by-date rollup carries both `n_total` and `n_live` so soft-deleted days remain
visible. The fixture included a soft-deleted source six days older than any live row:

```
 voice_source_assets |  4 | 3 | earliest_surviving 2026-10-29 | earliest_live 2026-11-04

 2026-10-29 | voice_source_assets | n_total 1 | n_live 0
```

A live-only reading would have dated first activity to 2026-11-04 and been wrong by six
days. Even `earliest_surviving` is a floor, not the activation date: it is the oldest
row that still exists.

### Correction 3 — read-only transaction, timeouts, guaranteed credential cleanup

Every statement runs inside `BEGIN READ ONLY`, with `statement_timeout = '30s'` (the
same bound `scripts/diagnostics/db-check.js` uses) and
`idle_in_transaction_session_timeout = '60s'`. The read-only transaction was proved to
refuse a write, and to do so **independently of the role** — the same INSERT was
refused as the cluster superuser:

```
BEGIN
ERROR:  cannot execute INSERT in a read-only transaction
ROLLBACK
```

Credential cleanup is by **subshell scoping, not a trap**: the connection variables are
exported inside `( ... )` and never exist in the operator's shell at all. A `trap ...
EXIT` with `unset` can be skipped by a signal or an early exit; a subshell cannot leak,
because the variables die with it. Proved on four exit paths:

```
parent before:                SECRET=UNSET  USER=UNSET
parent after normal exit:     SECRET=UNSET  USER=UNSET
parent after inner failure:   SECRET=UNSET  USER=UNSET
parent after hard exit 7:     SECRET=UNSET  USER=UNSET
parent after SIGTERM:         SECRET=UNSET  USER=UNSET   (rc 143)
```

### Preflight: verify the target and that the role cannot write

Run before the inventory, in the same hardened form. It names no privilege itself —
`information_schema.table_privileges` reports whatever is actually granted, so a write
grant could not be missed by my choosing the wrong thing to test. Measured against a
SELECT-only role:

```
 database | role | txn_read_only 
 postgres | zzro | on

 superuser | createdb | createrole | bypassrls 
 f         | f        | f          | f

 privileges_granted_on_line_voice_approvals 
 SELECT

 can_select | can_insert | can_update | can_delete 
 t          | f          | f          | f
```

On production, expect `database` to be the production database, `role` to be the
read-only role from `~/.episode-readonly.env`, `txn_read_only` = `on`, all four role
attributes `f`, privileges `SELECT` only, and `can_insert`/`can_update`/`can_delete`
all `f`. **Anything else: stop and report rather than continue.** The instance
identity check establishes the box; the connection is then built from that box's own
app `.env`, so it is by construction the production application's database.

### The authorized procedure

On the production instance as `ubuntu`, after the IMDS instance-identity check and
after comparing the printed id with `EC2_INSTANCE_ID`.

**Preflight.**

```bash
(
set -u
v() { sed -n "s/^$1=//p" "$2" | head -1 | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"; }
cd /home/ubuntu/episode-metadata || exit 1
export PGHOST=$(v DB_HOST .env) PGPORT=$(v DB_PORT .env) PGDATABASE=$(v DB_NAME .env)
export PGPORT=${PGPORT:-5432}
export PGUSER=$(v DB_USER /home/ubuntu/.episode-readonly.env)
export PGPASSWORD=$(v DB_PASSWORD /home/ubuntu/.episode-readonly.env)
[ "$(v DB_SSL .env)" = "false" ] || export PGSSLMODE=require
psql -X -v ON_ERROR_STOP=1 -P pager=off <<'SQL'
SET statement_timeout = '30s';
SET idle_in_transaction_session_timeout = '60s';
BEGIN READ ONLY;
SELECT current_database() AS database, current_user AS role, current_setting('transaction_read_only') AS txn_read_only;
SELECT rolsuper AS superuser, rolcreatedb AS createdb, rolcreaterole AS createrole, rolbypassrls AS bypassrls FROM pg_roles WHERE rolname = current_user;
SELECT string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges_granted_on_line_voice_approvals FROM information_schema.table_privileges WHERE table_name = 'line_voice_approvals' AND grantee IN (current_user, 'PUBLIC');
SELECT has_table_privilege('line_voice_approvals','SELECT') AS can_select, has_table_privilege('line_voice_approvals','INSERT') AS can_insert, has_table_privilege('line_voice_approvals','UPDATE') AS can_update, has_table_privilege('line_voice_approvals','DELETE') AS can_delete;
COMMIT;
SQL
)
```

**Inventory.** Same wrapper; only the SQL differs. Sections A, B and C.

```bash
(
set -u
v() { sed -n "s/^$1=//p" "$2" | head -1 | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"; }
cd /home/ubuntu/episode-metadata || exit 1
export PGHOST=$(v DB_HOST .env) PGPORT=$(v DB_PORT .env) PGDATABASE=$(v DB_NAME .env)
export PGPORT=${PGPORT:-5432}
export PGUSER=$(v DB_USER /home/ubuntu/.episode-readonly.env)
export PGPASSWORD=$(v DB_PASSWORD /home/ubuntu/.episode-readonly.env)
[ "$(v DB_SSL .env)" = "false" ] || export PGSSLMODE=require
psql -X -v ON_ERROR_STOP=1 -P pager=off <<'SQL'
SET statement_timeout = '30s';
SET idle_in_transaction_session_timeout = '60s';
BEGIN READ ONLY;
\echo === A. counts and surviving-record date range ===
SELECT 'voice_source_assets' AS table_name, count(*) AS rows_total, count(*) FILTER (WHERE deleted_at IS NULL) AS rows_live, min(created_at) AS earliest_surviving, max(created_at) AS latest_surviving, min(created_at) FILTER (WHERE deleted_at IS NULL) AS earliest_live, max(created_at) FILTER (WHERE deleted_at IS NULL) AS latest_live FROM voice_source_assets
UNION ALL SELECT 'line_voice_candidates', count(*), count(*) FILTER (WHERE deleted_at IS NULL), min(created_at), max(created_at), min(created_at) FILTER (WHERE deleted_at IS NULL), max(created_at) FILTER (WHERE deleted_at IS NULL) FROM line_voice_candidates
UNION ALL SELECT 'line_voice_candidate_revisions', count(*), count(*) FILTER (WHERE deleted_at IS NULL), min(created_at), max(created_at), min(created_at) FILTER (WHERE deleted_at IS NULL), max(created_at) FILTER (WHERE deleted_at IS NULL) FROM line_voice_candidate_revisions
UNION ALL SELECT 'line_voice_associations', count(*), count(*) FILTER (WHERE deleted_at IS NULL), min(created_at), max(created_at), min(created_at) FILTER (WHERE deleted_at IS NULL), max(created_at) FILTER (WHERE deleted_at IS NULL) FROM line_voice_associations
UNION ALL SELECT 'line_voice_approvals', count(*), count(*) FILTER (WHERE deleted_at IS NULL), min(created_at), max(created_at), min(created_at) FILTER (WHERE deleted_at IS NULL), max(created_at) FILTER (WHERE deleted_at IS NULL) FROM line_voice_approvals
ORDER BY 1;
\echo === B. current associations and approvals in force ===
SELECT 'line_voice_associations current' AS state, count(*) AS n, min(created_at) AS earliest, max(created_at) AS latest FROM line_voice_associations WHERE superseded_at IS NULL AND deleted_at IS NULL
UNION ALL SELECT 'line_voice_associations superseded', count(*), min(created_at), max(created_at) FROM line_voice_associations WHERE superseded_at IS NOT NULL AND deleted_at IS NULL
UNION ALL SELECT 'line_voice_approvals in force', count(*), min(approved_at), max(approved_at) FROM line_voice_approvals WHERE superseded_at IS NULL AND invalidated_at IS NULL AND revoked_at IS NULL AND deleted_at IS NULL
UNION ALL SELECT 'line_voice_approvals superseded', count(*), min(approved_at), max(approved_at) FROM line_voice_approvals WHERE superseded_at IS NOT NULL AND deleted_at IS NULL
UNION ALL SELECT 'line_voice_approvals invalidated', count(*), min(approved_at), max(approved_at) FROM line_voice_approvals WHERE invalidated_at IS NOT NULL AND deleted_at IS NULL
UNION ALL SELECT 'line_voice_approvals revoked', count(*), min(approved_at), max(approved_at) FROM line_voice_approvals WHERE revoked_at IS NOT NULL AND deleted_at IS NULL
ORDER BY 1;
\echo === C. surviving records by creation date ===
SELECT day, table_name, n_total, n_live FROM (
  SELECT created_at::date AS day, 'voice_source_assets' AS table_name, count(*) AS n_total, count(*) FILTER (WHERE deleted_at IS NULL) AS n_live FROM voice_source_assets GROUP BY 1
  UNION ALL SELECT created_at::date, 'line_voice_candidates', count(*), count(*) FILTER (WHERE deleted_at IS NULL) FROM line_voice_candidates GROUP BY 1
  UNION ALL SELECT created_at::date, 'line_voice_candidate_revisions', count(*), count(*) FILTER (WHERE deleted_at IS NULL) FROM line_voice_candidate_revisions GROUP BY 1
  UNION ALL SELECT created_at::date, 'line_voice_associations', count(*), count(*) FILTER (WHERE deleted_at IS NULL) FROM line_voice_associations GROUP BY 1
  UNION ALL SELECT created_at::date, 'line_voice_approvals', count(*), count(*) FILTER (WHERE deleted_at IS NULL) FROM line_voice_approvals GROUP BY 1
) x ORDER BY day, table_name;
COMMIT;
SQL
)
```

The whole procedure returns counts and dates and nothing else: no id, no media path, no
dialogue, no personal data, no credential value. It reads only the five Voice Studio
tables plus `pg_roles` and `information_schema.table_privileges` for the role check.
Nothing is created, no application code or configuration is touched, and no process is
started or restarted.

### Status

Phase 1B suspended; package v3 not to be executed. No flag change is recommended and
none will be proposed until the production readings are in and reviewed.

## MEASURED: production Voice Studio holds no data (2026-12-06)

Run by Evoni on the production instance `ip-172-31-26-1` through the corrected
procedure at `6064e55ce`.

### Preflight — target and role verified

```
     database     |      role      | txn_read_only
------------------+----------------+---------------
 episode_metadata | prime_readonly | on

 superuser | createdb | createrole | bypassrls
 f         | f        | f          | f

 privileges_granted_on_line_voice_approvals:  SELECT

 can_select | can_insert | can_update | can_delete
 t          | f          | f          | f
```

Database `episode_metadata`, role `prime_readonly`, transaction read-only, no
superuser, createdb, createrole or bypassrls, `SELECT` the only privilege granted and
no insert, update or delete. The inventory ran under those conditions.

### The inventory

```
           table_name           | rows_total | rows_live | earliest_surviving | latest_surviving | earliest_live | latest_live
--------------------------------+------------+-----------+--------------------+------------------+---------------+-------------
 line_voice_approvals           |          0 |         0 |                    |                  |               |
 line_voice_associations        |          0 |         0 |                    |                  |               |
 line_voice_candidate_revisions |          0 |         0 |                    |                  |               |
 line_voice_candidates          |          0 |         0 |                    |                  |               |
 voice_source_assets            |          0 |         0 |                    |                  |               |

               state                | n | earliest | latest
------------------------------------+---+----------+--------
 line_voice_approvals in force      | 0 |          |
 line_voice_approvals invalidated   | 0 |          |
 line_voice_approvals revoked       | 0 |          |
 line_voice_approvals superseded    | 0 |          |
 line_voice_associations current    | 0 |          |
 line_voice_associations superseded | 0 |          |

=== C. surviving records by creation date ===   (0 rows)
```

**All five Voice Studio tables are empty.** No sources, no takes, no revisions, no
associations, no approvals, in any state, live or soft-deleted. No dates, because there
are no rows.

The queries completed under `ON_ERROR_STOP=1`, so all five tables exist: the migrations
have run on production. The feature is deployed and switched on, and unused.

### Row-level security ruled out

A read-only role can be shown zero rows by a restrictive RLS policy, and
`rolbypassrls` is `f`. That alternative is excluded: `ROW LEVEL SECURITY` appears
**nowhere** in `src/migrations/`, `src/` or `scripts/` (0 files). The role sees
everything these tables hold. Zero is zero.

### What zero does and does not prove (correction 2, applied)

It proves no Voice Studio record survives in production today.

It does not prove the feature was never used. A hard `DELETE` leaves nothing behind,
and `created_at` cannot date a row that no longer exists. Two things make silent prior
use unlikely rather than impossible: these tables are soft-delete (`deleted_at`), which
the inventory counts, and the services only ever soft-delete, so removing the evidence
would have taken a manual DELETE against production. No such action is in the register.

### THE RISK INVERTS

The concern this inventory was authorized to test — that disabling the gate would hide
a month of production work — **does not hold. There is no work to hide.** Disabling
Voice Studio would make no production record inaccessible, because no production record
exists in any of the five tables.

The live harm runs the other way. With the gate **open**,
`EpisodeScriptTab.jsx:1501` does not call `voiceClipsApi.list` at all, and that call is
not admin-gated — it is the same code path for every signed-in user. The legacy clips
live in `script_voice_clips`, which **exists in production** (`latest-db-snapshot.md`
line 3858). So while the flag is on:

- no signed-in user sees legacy voice clips on the Script tab, admins included;
- admins are offered Voice Studio instead, and it is empty;
- non-admins are offered nothing, since every route but `/status` refuses them 403.

If `script_voice_clips` holds rows, then the open gate has been hiding real recorded
work from everyone since the flag went on. That table is **outside** the five this
inventory was authorized to count, so it was not counted and no inference about its
contents is made here. It is the obvious next read and needs its own authorization.

`line_voice_reconfirmations` (snapshot line 2391) is also part of the feature and was
not in the authorized set. With candidates and approvals at zero its own rows would
have nothing to reference, but it was not measured.

### Status

Phase 1B suspended. Package v3 unrun. No flag change recommended or proposed; the
finding is filed for review. Nothing on either box has been changed by any session.

## Legacy Script-tab recordings: schema, code paths, and the authorized query (2026-12-06)

Authorized by Evoni, 2026-12-06: one read-only production inventory of
`script_voice_clips`, a direct catalog RLS check on the five Voice Studio tables, and a
code review of what each role sees. Prepared and validated here; the production
readings are Evoni's to take.

### Correction to this read: the non-ADMIN claim was wrong

Earlier sections of this read say the open gate took the legacy clips away from
signed-in non-admins. **That is wrong and is withdrawn.** Reading legacy clips has been
ADMIN-only since Evoni's ruling of 2026-11-22
(`docs/audit/F-AUTH-1_ScriptReads_AdminOnly_Amendment2_2026-11-22.md`), stated at
`src/routes/scriptVoiceClipRoutes.js:13` and enforced at `:80`:

```js
router.get('/:episodeId', requireAuth, authorize(['ADMIN']), async (req, res) => {
```

A non-admin is refused 403 whether the gate is open or closed, so the gate takes
nothing from them that they had. The state is identical either way, and provably so:
`isNotReady` (`frontend/src/lib/voiceClipsApi.js:20`) is true only for
`409 MIGRATION_PENDING`, so a 403 falls to `setVoiceReady(null)`
(`EpisodeScriptTab.jsx:1505`) — the same `null` the gate produces by never making the
call at all. **The affected user is the ADMIN, not the non-admin.**

### What each role sees on the Script tab with Voice Studio enabled

| | gate closed | gate open (now) |
| --- | --- | --- |
| **ADMIN** | `voiceClipsApi.list` runs, legacy clips listed and playable, `voiceReady = true` | list never called; `voiceReady = null`, `byLine` empty; **no legacy clips**; Voice Studio entry points shown instead, and it holds no rows |
| **non-ADMIN** | list runs, 403, `voiceReady = null`, no clips | list never called, `voiceReady = null`, no clips — **identical** |
| **anonymous** | 401 before any data | 401 before any data |

The mechanism is `EpisodeScriptTab.jsx:1501`, which is not admin-gated — the mode
decides for everyone:

```js
voiceStudioMode().then((mode) => (mode === 'off' && live ? voiceClipsApi.list(episodeId) : null))
```

The Teleprompter does the same, explicitly
(`TeleprompterReader.jsx:693`): `const legacyVoice = !!voiceEpisode && studioMode ===
'off';`, with the comment "Only while Voice Studio is off: with it on, the old clips
are neither played nor shown." And `useApprovedTakes.js:47` fails closed: on any mode
other than `on` it sets `list(null)` and never falls back to the legacy clips.

### Other read or playback paths while Voice Studio is enabled (item 6)

One, and no UI uses it. `GET /api/v1/script-voice-clips/:episodeId` is `requireAuth +
authorize(['ADMIN'])` and is **not** wrapped in the `frozen` middleware
(`scriptVoiceClipRoutes.js:80`), so it still returns the rows to an admin. But with the
gate open neither the Script tab nor the Teleprompter calls it, so nothing surfaces it.
The data is reachable only by a direct API call.

Writes are deliberately refused while the gate is open — `POST` and `DELETE` carry
`frozen` (`:91`, `:120`), answering `409 VOICE_CLIPS_FROZEN`:

```js
const frozen = (req, res, next) => {
  if (!voiceStudioOn()) return next();
  return res.status(409).json({ success: false, error: FROZEN, code: 'VOICE_CLIPS_FROZEN' });
};
```

`:68` records the authority: "While Voice Studio is on, lines are recorded there; the
old clips are frozen (Evoni, 2026-10-28)." **Freezing is the designed behaviour of
activation, authorized on 2026-10-28.** It is not a defect. What is in question is
whether the activation that triggers it was decided.

### `script_voice_clips` schema, confirmed before querying (item 2)

From `latest-db-snapshot.md:3858`, production's own catalog:

```
id uuid | episode_id uuid | beat_number integer | line_index integer | speaker varchar
line_text text | s3_key text | url text | content_type varchar | duration_seconds numeric
file_size_bytes bigint | created_by varchar
created_at timestamptz not null default now() | updated_at timestamptz | deleted_at timestamptz
index script_voice_clips_one_live_per_line: unique (episode_id, beat_number, line_index) WHERE deleted_at IS NULL
```

Soft delete is supported, so the soft-deleted count is available. The unique partial
index means at most one live clip per line, so a replaced clip is soft-deleted rather
than overwritten and remains countable.

`line_text`, `s3_key`, `url` and `created_by` are **never selected** by the query
below: no transcript content, no media URL, no user identity.

### The RLS check has a positive control (item 4)

A catalog query that cannot see RLS would report "no RLS" either way, so it was
validated against a cluster with RLS deliberately enabled on one of the six tables:

```
           table_name           | rls_enabled | rls_forced | policies
--------------------------------+-------------+------------+----------
 line_voice_approvals           | t           | f          |        1   <- positive control
 line_voice_associations        | f           | f          |        0
 line_voice_candidate_revisions | f           | f          |        0
 line_voice_candidates          | f           | f          |        0
 script_voice_clips             | f           | f          |        0
 voice_source_assets            | f           | f          |        0
```

It detected the one and reported the others correctly. So an all-`f`, all-`0` reading
on production is a measurement, not a blind spot. This is a direct catalog reading and
is independent of the earlier repository grep.

### Validated aggregates

Against a fixture of 5 clips over 3 episodes — 3 live, 2 soft-deleted, one of them a
replaced clip older than its replacement:

```
 rows_total | rows_live | rows_soft_deleted | episodes_with_live_clips | episodes_any
          5 |         3 |                 2 |                        2 |            3
 earliest_surviving 2026-10-29 | latest_surviving 2026-11-15
 earliest_live      2026-10-30 | latest_live      2026-11-15
```

### The authorized procedure

Same hardened wrapper as `6064e55ce`: subshell scoping for the credentials, `psql -X`,
`BEGIN READ ONLY`, `statement_timeout 30s`, `idle_in_transaction_session_timeout 60s`.
Run the preflight from that section first and stop unless it reports database
`episode_metadata`, role `prime_readonly`, `txn_read_only on`, all role attributes `f`,
`SELECT` only and no insert/update/delete.

```bash
(
set -u
v() { sed -n "s/^$1=//p" "$2" | head -1 | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"; }
cd /home/ubuntu/episode-metadata || exit 1
export PGHOST=$(v DB_HOST .env) PGPORT=$(v DB_PORT .env) PGDATABASE=$(v DB_NAME .env)
export PGPORT=${PGPORT:-5432}
export PGUSER=$(v DB_USER /home/ubuntu/.episode-readonly.env)
export PGPASSWORD=$(v DB_PASSWORD /home/ubuntu/.episode-readonly.env)
[ "$(v DB_SSL .env)" = "false" ] || export PGSSLMODE=require
psql -X -v ON_ERROR_STOP=1 -P pager=off <<'SQL'
SET statement_timeout = '30s';
SET idle_in_transaction_session_timeout = '60s';
BEGIN READ ONLY;
SELECT current_database() AS database, current_user AS role, current_setting('transaction_read_only') AS txn_read_only;
\echo === D. row-level security, from the catalog ===
SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced,
       (SELECT count(*) FROM pg_policies p WHERE p.schemaname = n.nspname AND p.tablename = c.relname) AS policies
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname IN ('voice_source_assets','line_voice_candidates','line_voice_candidate_revisions','line_voice_associations','line_voice_approvals','script_voice_clips')
ORDER BY 1;
\echo === E. legacy Script-tab recordings, aggregates only ===
SELECT count(*) AS rows_total,
       count(*) FILTER (WHERE deleted_at IS NULL) AS rows_live,
       count(*) FILTER (WHERE deleted_at IS NOT NULL) AS rows_soft_deleted,
       count(DISTINCT episode_id) FILTER (WHERE deleted_at IS NULL) AS episodes_with_live_clips,
       count(DISTINCT episode_id) AS episodes_any,
       min(created_at) AS earliest_surviving, max(created_at) AS latest_surviving,
       min(created_at) FILTER (WHERE deleted_at IS NULL) AS earliest_live,
       max(created_at) FILTER (WHERE deleted_at IS NULL) AS latest_live
FROM script_voice_clips;
\echo === F. legacy recordings by creation date ===
SELECT created_at::date AS day, count(*) AS n_total, count(*) FILTER (WHERE deleted_at IS NULL) AS n_live, count(DISTINCT episode_id) AS episodes
FROM script_voice_clips GROUP BY 1 ORDER BY 1;
COMMIT;
SQL
)
```

Counts and dates only. It reads `script_voice_clips` plus `pg_class`, `pg_namespace`
and `pg_policies`. No recording, transcript, media URL, user identity or credential is
selected. Nothing is written, no configuration touched, no process started.

### Status

Phase 1B suspended. Neither flag changed. The recommendation on a product correction
is held until the counts are in: if `rows_live` is 0 the open gate is hiding nothing
and only the activation decision is at issue; if it is non-zero, that many recordings
over that many episodes are currently unreachable from any UI.

## MEASURED: no voice recording work exists in production, either system (2026-12-06)

Run by Evoni on the production instance through the procedure at `51fd59d01`.

### Target and role, re-verified

```
     database     |      role      | txn_read_only
 episode_metadata | prime_readonly | on
```

### Row-level security, read from the catalog (item 4)

```
           table_name           | rls_enabled | rls_forced | policies
--------------------------------+-------------+------------+----------
 line_voice_approvals           | f           | f          |        0
 line_voice_associations        | f           | f          |        0
 line_voice_candidate_revisions | f           | f          |        0
 line_voice_candidates          | f           | f          |        0
 script_voice_clips             | f           | f          |        0
 voice_source_assets            | f           | f          |        0
```

No RLS enabled, none forced, no policies on any of the six. The same query detected a
deliberately enabled policy in its positive control, so this is a measurement.
**The zero counts filed at `6a86b692b` are real and not filtered.**

### Legacy Script-tab recordings (item 3)

```
 rows_total | rows_live | rows_soft_deleted | episodes_with_live_clips | episodes_any
          0 |         0 |                 0 |                        0 |            0
 earliest_surviving (none) | latest_surviving (none) | earliest_live (none) | latest_live (none)

=== F. legacy recordings by creation date ===   (0 rows)
```

**`script_voice_clips` is empty too.** No live clips, no soft-deleted clips, no
episodes, no dates.

### The conclusion

Across both systems — five Voice Studio tables and the legacy table — production holds
**no voice recording of any kind**. The enabled gate is therefore hiding nothing, and
disabling it would make nothing inaccessible. Every access concern raised in the
sections above is moot in practice: there was never anything to lose.

Applying correction 2 honestly: zero surviving rows is not proof the feature was never
used. But the evidence is stronger here than for the Voice Studio tables, because
`script_voice_clips` soft-deletes on both replacement and removal —
`scriptVoiceClipRoutes.js:11`, "soft delete (the file stays in S3)", enforced by the
partial unique index `script_voice_clips_one_live_per_line`. A replaced or deleted clip
would still appear in `rows_soft_deleted`, and that is 0. For any use to have happened
and left no trace, someone would have had to run a hard DELETE against production.
Nothing in the register records one. Residual, unmeasured: S3 objects under
`episodes/<episode>/voice-clips/` would outlive a hard DELETE of their rows. That was
not in the authorized scope and is not proposed.

### Recommendation: no separate product correction is needed

The fork filed at `51fd59d01` resolves on the `rows_live = 0` branch.

1. The freeze hides nothing, so there is no user-visible loss to repair.
2. The freeze is the designed behaviour of activation, authorized by Evoni on
   2026-10-28 (`scriptVoiceClipRoutes.js:68`). It is working as ruled.
3. Surfacing legacy clips alongside Voice Studio — the alternative sketched earlier —
   would solve a problem that does not exist, and would add a second read path to a
   table holding no rows.

The ADMIN Script-tab change is real in the code and inconsequential in production.
Nothing in the frontend needs changing on this evidence.

### What remains open is the activation decision alone

One question survives this investigation: production Voice Studio is enabled, from
`VOICE_STUDIO=on` in `/home/ubuntu/episode-metadata/.env`, written at or before
2026-11-03 14:03:46 UTC, with no decision recorded in the register. The unresolved
history questions filed at `6a86b692b` stand unchanged: the date the line was added,
whether the gate has been continuously open, who set it, and whether it was intended.
The data inventory cannot answer any of them.

What the inventory does change is the cost of either choice: with both tables empty,
**closing the gate and leaving it open are both no-loss on data**. The decision is
about intent and about the register, not about risk to work.

### Effect on Phase 1B

The test package's premise — both production voice gates closed — is still false, so
package v3 still must not run as written. But its *purpose* is intact: Voice Identity
Phase 1 is deployed and enabled in production and has never been exercised there, so
no production work depends on the identity behaviour the test was written to check.
Once the activation question is settled, the test remains meaningful; only its
production-gate expectation needs correcting to match whatever is then true.

### Status

Phase 1B suspended. Neither flag changed by any session. No code change made or
proposed. Package v3 unrun.

## CLOSED: the hidden-recordings investigation (2026-12-06)

Evoni, 2026-12-06, accepting `bec90ef07`: both Voice Studio and legacy Script-tab
recording tables contain zero records; the RLS checks confirm the counts are
unfiltered. **The investigation into potentially hidden existing recordings is
closed.** No frontend compatibility change and no duplicate recording functionality
are required on this evidence. Production configuration stays unchanged.

This closes items 1 to 7 of the legacy-visibility scope. It does **not** close the
activation question, which is held open below.

### Held open: the production gate state

Phase 1B remains on hold until Evoni confirms whether the existing production Voice
Studio activation is intentional. Until that confirmation:

- package v3 is not to be executed, and its production safety checks are not to be
  weakened or bypassed;
- neither production nor development feature flags change;
- no code change, deployment or production configuration change is authorized.

### Standing instruction for when the decision arrives

Once Evoni decides the intended production gate state, the session is to propose the
**smallest** adjustment to the existing package so that it verifies that explicitly
approved state, with these constraints carried forward unchanged from the original
authorization:

- the test stays restricted to development;
- all original dev restoration requirements are preserved;
- no workers, no ElevenLabs, no Voice From Footage.

### Where that adjustment would land (readiness note, not a proposal)

Recorded now so the decision is cheap to act on. The package reads the production
gate in exactly two places, both of which compare a reading against an expected
literal:

- `A-enable.sh` step 1, the preflight: `prodok "$G1" "<want>"` for voice-studio and
  `prodok "$P1" "<want>"` for voice-footage, with `prodwhy` supplying the failure
  text. `prodok` as corrected in v3 is an exact-match test and nothing else
  (`[ "$1" = "$2" ] || return 1`), so a changed expectation is a changed argument,
  not changed logic.
- `D-cleanup.sh` step 4, the closing re-check, and step P in `C-browser.md`, which
  carry the same two literals.

The voice-footage expectation does not move: that gate is measured closed and is to
stay closed. Only the voice-studio literal is in question, and only Evoni's decision
fixes its value. No values are proposed here, and no file has been edited.

What must not change in any adjustment: the v3 failure behaviour filed at `aabc00768`
— an unreadable production gate is a STOP, not a permitted continuation, and the dev
gate must open to exactly `401 AUTH_REQUIRED` or the run aborts and restores. An
adjustment that made an unexpected production reading non-fatal would reintroduce
the defect this investigation was opened by.

## PRODUCT DECISION: production Voice Studio is intentionally on (2026-12-06)

Evoni, recorded 2026-12-06, deciding as of 2026-12-05:

> Voice Studio is intentionally ON in production and should remain enabled as my
> ADMIN-only recording and character-voice management workspace.

This is a decision about the **intended operating state** as of 2026-12-05. Her
instruction on its scope is explicit and is recorded here so no later reader
mistakes it:

> Do not retroactively claim that the original November activation was authorized or
> that its history is known.

So the findings filed at `00cc214cd` and `6a86b692b` stand unchanged. Still
**unestablished**: the date `VOICE_STUDIO=on` was added to
`/home/ubuntu/episode-metadata/.env`, whether the gate has been continuously open
since, who set it, and whether that act was authorized at the time. This decision
fixes the state going forward; it does not ratify the past.

What this decision does settle, for the test package:

| production gate | approved state | unauthenticated reading |
|---|---|---|
| voice-studio | ENABLED, ADMIN-only | `401 AUTH_REQUIRED` |
| voice-footage | CLOSED | `404 VOICE_FROM_FOOTAGE_OFF` |

### Authorization granted

Documentation and test-package revision only. Still **not** authorized: running the
revised package, changing either feature flag, restarting either API, writing test
fixtures, starting workers, calling ElevenLabs or the AI Gateway, deploying
application changes.

## Package v4: the revision, and its validation (2026-12-06)

Built from the verified v3 set. All five v3 hashes were confirmed before editing.

### What changed, and nothing else

92 insertions, 30 deletions across three files. `B-fixtures.js` and `D-rows.js` are
**byte-identical to v3**, so their PostgreSQL dry-run evidence carries over unchanged.

1. **One constant per gate**, declared once in each script and used at every
   comparison site: `PROD_VS_WANT='401 AUTH_REQUIRED'` and
   `PROD_VF_WANT='404 VOICE_FROM_FOOTAGE_OFF'`. The four production checks in
   `A-enable.sh` and the two in `D-cleanup.sh` now read the same two values, so
   they cannot drift apart. This is why the change is a changed argument rather
   than six separately edited literals.
2. **`A-enable.sh`**: both production checks in the preflight (step 4) and both in
   the post-change verification (step 7) take the constants. `prodok` prints
   `AS APPROVED` rather than `CLOSED`, which was no longer true of the voice-studio
   gate. `prodwhy` now says "is not in its approved state" and adds "report this
   rather than adjusting the expectation".
3. **`D-cleanup.sh`**: step 5 renamed to "production, unchanged and at its approved
   state"; its two `case` arms take the constants and print `ENABLED, as approved`
   and `CLOSED, as approved`.
4. **`C-browser.md`** step P: the expected voice-studio reading is `401
   AUTH_REQUIRED`, with the reason stated so the reading is not mistaken for a
   failure, and an explicit list of what to stop on in either direction.
5. **Voice From Footage is untouched** at every one of its six sites, dev and
   production: still exactly `404 VOICE_FROM_FOOTAGE_OFF`.
6. **The dev checks are untouched**: closed is still exactly `404 VOICE_STUDIO_OFF`
   (`A-enable.sh` step 4, `restore()`, `D-cleanup.sh` step 3) and the activation
   check is still exactly `401 AUTH_REQUIRED` (`A-enable.sh` step 7). The dev and
   production expectations are now deliberately different values, and no site
   borrows the other's.

### The check is now two-sided

Because the approved production reading is `401 AUTH_REQUIRED`, a
`404 VOICE_STUDIO_OFF` **no longer passes**. The package now stops if production
Voice Studio has been turned *off* since the decision, as well as if the footage
gate has been turned on. Drift in either direction is a STOP. That is a property
v3 did not have.

### One defect found during validation, and fixed

Pre-existing in v3 and earlier, in `gate()` in both scripts. When `curl` never
creates its output file — connection refused, DNS failure, timeout — the bare
`<` redirect in `tr -d '\n' < /tmp/g.$$` printed a shell error
(`No such file or directory`) that `2>/dev/null` cannot suppress, because the shell
emits it before the command runs. Measured, both forms:

```
tr -d "\n" < /tmp/nope.$$ 2>/dev/null       stderr=[/bin/bash: line 1: /tmp/nope.13197: No such file or directory]
cat /tmp/nope.$$ 2>/dev/null | tr -d "\n"   stderr=[]
```

The reading was correct either way (`000 NO_CODE`, which STOPs), so this was never
a safety defect — but it prints a message that reads like a broken script at exactly
the moment the operator must correctly read UNVERIFIED. Changed to the `cat` form in
both scripts. Re-measured after the fix: identical readings, identical STOP
decisions, no stderr.

### Validation results

Sixteen checks. Every one on the shipped bytes; the gate and predicate tests extract
the functions verbatim from the shipped file rather than retyping them.

**V1-V2 syntax.** `bash -n` on both scripts: OK. `node --check` on both JS files: OK.

**V3 expectation census.** Every occurrence of the three gate codes in all three
files, classified. No production site still expects `404 VOICE_STUDIO_OFF`; every
remaining occurrence of it is a dev site or the new "this is drift, stop" bullet in
step P. Every footage site unchanged.

**V4 production predicate, 12 readings** against `prodok`/`prodwhy` taken verbatim
from `A-enable.sh`:

```
READING                    | voice-studio | why (truncated)
[401 AUTH_REQUIRED]        | PASS (AS APPROVED)
[404 VOICE_STUDIO_OFF]     | STOP   production voice-studio gate is not in its approved state
[000 NO_CODE]              | STOP   could not be read from this box ... UNVERIFIED, not confirmed
[200 NO_CODE]              | STOP
[200 OK]                   | STOP
[401 NO_CODE]              | STOP
[401 AUTH_REQUIREDX]       | STOP
[403 FORBIDDEN]            | STOP
[500 NO_CODE]              | STOP
[502 NO_CODE]              | STOP
[]                         | STOP
[401  AUTH_REQUIRED]       | STOP      (two spaces - no loose matching)

voice-footage: [404 VOICE_FROM_FOOTAGE_OFF] PASS; 401 / 200 / 000 / 404 VOICE_STUDIO_OFF all STOP
```

Exactly one reading passes per gate.

**V5 `D-cleanup.sh` step 5 arms**, lines 135-140 verbatim, six production states:

```
P1=[401 AUTH_REQUIRED]    P2=[404 VOICE_FROM_FOOTAGE_OFF] -> ENABLED/CLOSED as approved; FAILED=0 UNVERIFIED=0
P1=[404 VOICE_STUDIO_OFF] P2=[404 VOICE_FROM_FOOTAGE_OFF] -> NOT RESTORED (want 401);    FAILED=1
P1=[000 NO_CODE]          P2=[000 NO_CODE]                -> NOT VERIFIED both;          UNVERIFIED=1
P1=[401 AUTH_REQUIRED]    P2=[401 AUTH_REQUIRED]          -> NOT RESTORED (footage);     FAILED=1
P1=[200 NO_CODE]          P2=[404 VOICE_FROM_FOOTAGE_OFF] -> NOT RESTORED (want 401);    FAILED=1
P1=[401 AUTH_REQUIRED]    P2=[000 NO_CODE]                -> NOT VERIFIED (footage);     UNVERIFIED=1
```

The three-way result block is intact: exit 0 only when both counters are zero, exit 2
for DEV RESTORED / PRODUCTION UNVERIFIED, exit 1 for RESTORATION INCOMPLETE.

**V6-V7 `gate()` fail-closed, against a real HTTP server** (item 4). `gate()` taken
verbatim from the shipped file; ten transport and response conditions:

```
correct 401 AUTH_REQUIRED          reading=[401 AUTH_REQUIRED]      PASS
gate off (404 STUDIO_OFF)          reading=[404 VOICE_STUDIO_OFF]   STOP
truncated JSON body                reading=[401 NO_CODE]            STOP
HTML 502 body                      reading=[502 NO_CODE]            STOP
empty body, 401                    reading=[401 NO_CODE]            STOP
JSON 401 with no code field        reading=[401 NO_CODE]            STOP
lowercase code                     reading=[401 NO_CODE]            STOP
connection refused                 reading=[000 NO_CODE]            STOP
DNS failure                        reading=[000 NO_CODE]            STOP
timeout (server sleeps 20s)        reading=[000 NO_CODE]            STOP  (10s, curl -m 10)
```

Timeout, unreachable endpoint, malformed response and unexpected status/code all STOP.
The 10-second bound is honoured.

**V8 full diff** reviewed line by line: confined to the expectation sites, the
`gate()` fix and comments. No change to `restore()`, `EXPECT_ENV_SHA`, the byte-copy
backup, the three-way restoration proof, the synthetic-row cleanup, the IMDS instance
check, the `.env`-symlink derivation, the pm2 process-list comparison or the
local-database assertion. Items 5 and 6 of the instruction are preserved by
inspection of the diff, not by assertion.

**V9** `B-fixtures.js` and `D-rows.js` byte-identical to v3.

**V11 shellcheck 0.11.0**, `-S warning`, both scripts: no findings.

**V12 isolation guard.** Both scripts run in this container, which is not the dev box:

```
A-enable.sh : FATAL: instance-id is not an instance id. Stopping before it is printed.
              RESULT: STOPPED. No change was made.                        exit=1
D-cleanup.sh: FATAL: cannot confirm the instance. Nothing was changed.    exit=1
```

Both abort at the first guard. Nothing written: `/home/ubuntu` empty, repository clean.

**V14-V16 transport, verified by round-trip.** Archive, base64, 11 parts of at most 30
lines, per-part manifest. Reassembled base64 compared equal to the original; decoded
archive hash equal to the built archive hash; all five extracted files byte-identical
to the originals; and the decoded copies re-passed `bash -n`, `node --check` and
shellcheck from scratch.

### v4 hashes

```
8e561358264997bee6b0e60f7df54da791bb2d47979464f125145fc787bd6815  A-enable.sh    (changed)
e9e2d36f934ec17880fd5d5691bfa90bc27192941834eaf0f31f4adbf207ec42  B-fixtures.js  (identical to v3)
c6f137dc7a2d33c7cde5eadfb87f71a867083adf490bd2503f1b59b4b0d26ead  C-browser.md   (changed)
efff4d7afce397829f8fd40abdf72f251b236b7f882337a3037e28e0bb3084a2  D-cleanup.sh   (changed)
6aab2337b6b5494d8b7f80c8b436093a331e503b001a603cc0812d3ccb6c584c  D-rows.js      (identical to v3)
3880834f9ea335d2fde4bdb37a564bafc03b71774aed4170cad7f06411ee3640  archive
```

### Execution-readiness recommendation

**The package is ready to run, and running it is not yet authorized.** On the
evidence above I see no remaining reason to withhold it:

- its premise is now true — the preflight asserts the state production is actually
  in, and that state is the one Evoni approved;
- every production check is exact and two-sided, so the test cannot proceed on an
  unverified, drifted or misread production;
- the dev restoration path, hash verification, synthetic-data cleanup and isolation
  guards are unchanged from the version whose dry-runs passed, and the isolation
  guard was re-proven by running both scripts off-box;
- the transport is verified by round-trip rather than assumed.

Two things to note before any run, neither of them a defect:

1. **Step P must be read from Evoni's laptop, not the Windows workspace and not the
   dev box.** The 2026-12-06 environment correction stands: `127.0.0.1` from the
   Windows workspace is her own machine and is not evidence about either AWS
   environment. Step P uses `https://primepisodes.com`, which is correct from any
   machine with egress.
2. **The dev box's own egress to production was never confirmed.** On 2026-12-05 the
   production readings from the dev box succeeded, so `prodok` had real values to
   test; if that egress is ever blocked, `A-enable.sh` will read `000 NO_CODE` and
   STOP, which is the designed behaviour and not a fault to work around. Step P from
   the laptop is the remedy.

The transport parts are built and verified but not pasted into this record: they are
needed only at execution time, and execution is not authorized. They will be handed
over on Evoni's word, verified against the manifest above.

### Status

Phase 1B still suspended. Neither flag changed. No application code changed, nothing
deployed, no process restarted, no fixture written, no worker started, no provider
called. Package v4 exists and is validated; it has not been run.

## AUTHORIZED: one development-only Phase 1B test with package v4 (2026-12-06)

Evoni, 2026-12-06, accepting `dd0d746cf`. **One** controlled development-only
identity acceptance test, package v4, subject to its existing safety preflights.
Nine execution conditions and eight boundaries, recorded verbatim in her message.
The authorization covers one test session and does not authorize production Voice
Studio feature changes or further implementation work.

### Her override of my step-P note, and the one stale sentence it exposes

Evoni:

> If the dev box cannot verify production, STOP. Step P from my laptop does not
> override a failed Part A production check.

This **corrects what I wrote at `dd0d746cf`**, where I called step P from the laptop
"the remedy" for a dev box that cannot reach production. It is not. Step P is an
independent confirmation of production state; it is not a substitute for the on-box
check, and it cannot authorize a run that part A refused.

That leaves one sentence inside the authorized bytes that now reads wrongly.
`A-enable.sh:155`, the `000 NO_CODE` arm of `prodwhy`:

> ... Read it from your laptop (step P) and run this again only once it reads
> exactly %s.

Under this authorization that advice is wrong twice over: a laptop reading does not
clear a failed on-box production check, and a second attempt needs a fresh
authorization regardless.

**The package is handed over unchanged anyway, and deliberately so.** Evoni
authorized v4 against a published SHA-256 manifest and made verification against
that manifest condition 1. Editing the bytes now would invalidate the manifest she
accepted and force another authorization cycle for a printed sentence that has no
effect on control flow: the script already STOPs on `000 NO_CODE`, as measured in
V4. The sentence is advice printed on the way out, not a branch.

So it is recorded here instead, as the operating instruction that overrides it:

> If `A-enable.sh` stops on a production reading of `000 NO_CODE`, that is the end of
> this authorized session. Report the reading. Do not re-run `A-enable.sh`, with or
> without a laptop step-P reading, until Evoni authorizes another attempt.

If a later revision of the package is ever authorized on its own merits, that
sentence should be corrected in it.

### Hand-over, and why not by base64 this time

The five files and a `files.sha256` manifest were delivered to Evoni as files
rather than as eleven base64 paste blocks. Transport by paste has corrupted six
times in this work, twice through my own generation of a long block, and every
recovery cost a round trip. File delivery removes the paste step entirely, and
condition 1 is satisfied the same way either way: `sha256sum -c files.sha256` on the
dev box against the hashes published at `dd0d746cf`.

The verified eleven-part base64 transport still exists and is unchanged — manifest
re-checked, all eleven parts `OK`, archive `3880834f9ea335d2...` — and remains the
fallback if the files cannot be moved onto the box.

### v4 file manifest, as handed over

```
8e561358264997bee6b0e60f7df54da791bb2d47979464f125145fc787bd6815  A-enable.sh
e9e2d36f934ec17880fd5d5691bfa90bc27192941834eaf0f31f4adbf207ec42  B-fixtures.js
c6f137dc7a2d33c7cde5eadfb87f71a867083adf490bd2503f1b59b4b0d26ead  C-browser.md
efff4d7afce397829f8fd40abdf72f251b236b7f882337a3037e28e0bb3084a2  D-cleanup.sh
6aab2337b6b5494d8b7f80c8b436093a331e503b001a603cc0812d3ccb6c584c  D-rows.js
```

Identical to the hashes published at `dd0d746cf`. Nothing was edited after that
commit, and the on-disk copies were re-verified before delivery.

### Status

Awaiting Evoni's execution. Nothing has been run. Both feature flags stand as they
were: production Voice Studio on, development absent. No code change, no deployment,
no process restart, no fixture written, no worker started, no provider called by any
session.

## RUN 1: Phase 1B v4 executed, blocked at part B, dev fully restored (2026-12-06)

The one authorized development-only test session, run by Evoni on the dev box
(`i-016395bb5f7a51a0b`, `episode-dev-backend`) through an SSM session, 02:22-02:25 UTC.

### Acceptance matrix against the nine execution conditions

| # | Condition | Result |
|---|---|---|
| 1 | Verify transferred files against the published v4 manifest | **PASS** - all five `OK` |
| 2 | Step P against the production domain | **PASS** - 401 AUTH_REQUIRED, 404 VOICE_FROM_FOOTAGE_OFF |
| 3 | Part A on the verified dev instance, STOP on any failure | **PASS** - every check passed |
| 4 | Enable Voice Studio in development only | **PASS** - one declaration, dev gate opened to exactly 401 |
| 5 | Run the synthetic-fixture and identity procedures | **BLOCKED** - part B stopped on its own guard, nothing written |
| 6 | ADMIN browser acceptance checklist | **NOT REACHED** - depends on part B |
| 7 | Mandatory part D restoration and cleanup | **PASS** - exit 0 |
| 8 | Confirm dev hash, both dev gates, production gates, pm2 state | **PASS** - all four |
| 9 | Return this matrix | this section |

### Condition 1 - transfer

The box held the **v2** package from 2026-12-05 (`phase1b.tgz` = `43f70030b9...`), not
v3. `B-fixtures.js` and `D-rows.js` already matched v4 byte-for-byte, so only the three
changed files were transferred, in six base64 parts. The stale v2 files were moved to
`old-v2/`, not deleted. After extraction:

```
A-enable.sh: OK
B-fixtures.js: OK
C-browser.md: OK
D-cleanup.sh: OK
D-rows.js: OK
```

Against the hashes published at `dd0d746cf`. No corruption; the transfer passed first time.

### Conditions 2, 3, 4 - step P and part A

Step P from Evoni's own machine, against `https://primepisodes.com`:

```
voice-studio  -> HTTP 401  {"code":"AUTH_REQUIRED"}
voice-footage -> HTTP 404  {"code":"VOICE_FROM_FOOTAGE_OFF"}
```

Part A, every check:

```
instance-id: i-016395bb5f7a51a0b
HEAD: b12526fe8586c3cb6b75dad9de7aacca133a0803   modified paths: 0
.env -> /home/ubuntu/.config/episode-dev/dev.env
dev.env sha256: 76e3666aa6ea4de7214fc59ca0dbfb472b72a5c9188e8b44f4bac99598de3ec1
VOICE_STUDIO in dev.env: ABSENT     VOICE_STUDIO in app.env: ABSENT
health: healthy, database connected
diag db: "DB_HOST":"127.0.0.1","DB_NAME":"episode_metadata","DB_SSL":"false"
pm2 processes: episode-api:online episode-worker:online
dev  voice-studio  gate: 404 VOICE_STUDIO_OFF
dev  voice-footage gate: 404 VOICE_FROM_FOOTAGE_OFF
prod voice-studio  gate: 401 AUTH_REQUIRED          -> AS APPROVED
prod voice-footage gate: 404 VOICE_FROM_FOOTAGE_OFF -> AS APPROVED
ALL PRE-CHANGE CHECKS PASSED.
--- after the write and restart ---
declaration count: 1
dev  voice-studio  gate: 401 AUTH_REQUIRED          (exactly, as required)
dev  voice-footage gate: 404 VOICE_FROM_FOOTAGE_OFF (unmoved)
prod voice-studio  gate: 401 AUTH_REQUIRED          -> AS APPROVED
prod voice-footage gate: 404 VOICE_FROM_FOOTAGE_OFF -> AS APPROVED
pm2 processes: episode-api:online episode-worker:online   (identical)
dev.env sha256 (changed, expected): 45cac2ffbe9b6dca79f5f10d4339e55e75d25a0ac4529944b0f5a4662c8e17df
```

**The two-sided production check was exercised for real.** Both production readings
were asserted against the approved state before the dev flag was touched and again
after, and both read AS APPROVED. This is the first run whose premise was true.

### The blocker: a miscalibrated isolation guard in part B

Part B stopped at its own guard, **before any write**:

```
=== 0. isolation guards ===
db host: 127.0.0.1   database: episode_metadata
current_database: episode_metadata
version: PostgreSQL 17.11
population: {"shows":"10","episodes":"77","registry_characters":"157","registries":"4","takes":"0"}

FATAL: 10 shows: this does not look like the dev database. Nothing was written.
```

The guard is `B-fixtures.js:97`:

```js
if (Number(counts.shows) > 5) fatal(`${counts.shows} shows: this does not look like the dev database. Nothing was written.`);
```

**The heuristic is wrong, not the box.** The real dev database holds 10 shows, 77
episodes and 157 registry characters. The threshold of 5 was a guess at what "dev"
looks like, and it was never validated against the actual dev database: every dry run
of this package ran against a throwaway PostgreSQL in the agent container, which was
nearly empty. The dry runs proved the SQL and the invariants; they could not prove a
threshold calibrated on the wrong population.

What makes this a defect rather than a near miss is that the guard is the **weakest**
of the four isolation tests and the only one that failed. The three sound ones all
passed: local database host, `current_database = episode_metadata`, PostgreSQL 17 -
plus part A's instance-id match on the same box minutes earlier. Isolation was
established. A data-volume heuristic was layered on top of identity evidence and
overrode it.

No bypass was attempted, per condition 3, and no second attempt was made, per the
final boundary.

### Conditions 7 and 8 - restoration, measured

```
instance-id: i-016395bb5f7a51a0b   the expected dev box.
before: VOICE_STUDIO in dev.env = on
dev.env sha256: 76e3666aa6ea4de7214fc59ca0dbfb472b72a5c9188e8b44f4bac99598de3ec1
          want: 76e3666aa6ea4de7214fc59ca0dbfb472b72a5c9188e8b44f4bac99598de3ec1
VOICE_STUDIO in dev.env: ABSENT (want ABSENT)
dev  voice-studio  gate: 404 VOICE_STUDIO_OFF
dev  voice-footage gate: 404 VOICE_FROM_FOOTAGE_OFF
health: healthy, database connected
pm2 processes: episode-api:online episode-worker:online
prod voice-studio: ENABLED, as approved    prod voice-footage: CLOSED, as approved
no show with slug zzident-show: there is nothing of part B's left in this database.
confirmed: 0 row(s).          RESULT: NOTHING TO CLEAN UP.
removed /home/ubuntu/dev.env.before-voice-test
RESULT: DEV RESTORED. dev.env byte-identical, both dev gates closed, production
measured unchanged and at its approved state.
```

Restored to the byte, not to the intent: `dev.env` hashes to the pre-test value, the
flag is ABSENT rather than `off`, both dev gates are closed again, and the
synthetic-row sweep confirmed 0 rows because part B never wrote one.

**The one residual delta, stated rather than glossed:** `episode-api` restarted twice
(pm2 restart counter 5 -> 7), once to enable and once to restore. `episode-worker` was
never restarted - counter 1, uptime 5h, unchanged across both scripts. Nothing else on
the box differs from its pre-test state.

### Untested scenarios

Everything downstream of the guard. Nothing about Voice Identity Phase 1 behaviour was
exercised:

- identity resolution, ambiguity, the unmatched case and the admin mismatch case;
- independent take identities and approval preservation across identity recording;
- the invalid moved take;
- the 375px layout and every row of the part C checklist;
- audio, playback, upload, microphone, ElevenLabs, AI Gateway, Voice From Footage and
  workers - all outside the authorization and untouched.

The dev gate did open to exactly `401 AUTH_REQUIRED`, so the flag plumbing is proven
on dev. That is the only Voice Studio behaviour this run established.

### What a second attempt would need, if Evoni authorizes one

Not proposed for execution, and nothing has been built. Raising the threshold would
repeat the same class of error with a different number. The principled fix is to
identify the dev box the way parts A and D already do:

- give `B-fixtures.js` and `D-rows.js` the IMDS instance-id check that `A-enable.sh`
  and `D-cleanup.sh` carry. This is the gap already flagged earlier today, when the
  wrong-box moment showed those two files resting on a single condition while the
  other two had an identity assertion;
- then drop the shows-count heuristic entirely, rather than recalibrate it. Identity
  by instance and database name is evidence; population size is a guess.

That is a package revision, which the current authorization does not cover, and a
second run, which it explicitly excludes.

### Status

This authorized session is complete and closed: one run, blocked, fully restored.
Production untouched throughout and measured at its approved state four times - step P,
part A before, part A after, part D. No production data, no deployment, no recordings,
no Voice From Footage, no workers, no paid providers, no new system, no second attempt.

## RUN 1 CLASSIFICATION: SAFE STOP — NOT ACCEPTED (2026-12-06)

Evoni, 2026-12-06, on the run filed at `f65391aed`. Her classification, recorded as
the register's own finding and not softened:

> **SAFE STOP — NOT ACCEPTED.** The first run did not complete Voice Identity
> acceptance. The stop and restoration were successful.

This is **not** a Voice Identity test pass and must never be cited as one. No identity
assertion was executed. What run 1 established is narrower and should be stated as
exactly that much:

- the package's isolation and restoration machinery works under a real failure;
- the dev flag opens the dev gate to exactly `401 AUTH_REQUIRED` and the deletion
  path restores `dev.env` byte-for-byte;
- production stayed at its approved state across four independent readings.

Every Voice Identity acceptance row — resolved, ambiguous, unmatched, mismatched,
independent takes, approval preservation, the invalid moved take, the 375px layout —
remains **untested**.

## Package v5: the correction, and its validation (2026-12-06)

Authorized as package revision only. Not executed.

### What changed: two files, 75 insertions, 5 deletions

`A-enable.sh`, `C-browser.md` and `D-cleanup.sh` are **byte-identical to v4**, so the
approved production gate expectations (condition 6) and the dev flag restoration,
configuration hash and PM2 safeguards (condition 7) are preserved by construction
rather than by review:

```
A-enable.sh    IDENTICAL to v4
C-browser.md   IDENTICAL to v4
D-cleanup.sh   IDENTICAL to v4
```

**Condition 1 — the heuristic is gone.** `B-fixtures.js:97` is deleted. The population
query is kept but demoted to evidence, with no threshold applied to any of its
numbers, and the log line now says so in as many words:
`population (evidence only, not a gate)`.

**Condition 2 — IMDSv2 instance identity in both JS scripts**, the same assertion
`A-enable.sh` and `D-cleanup.sh` already make, written in Node with no new
dependency: a PUT for the token, a GET for the instance id, 5-second timeout, and
`null` on any error. An unreadable id is UNVERIFIED and stops; it is never assumed.

**Condition 3 — four independent database checks**, in this order, so the most
specific failure names itself:

| check | failure |
|---|---|
| host matches `rds.amazonaws.com` | "is an RDS endpoint, not the local development cluster" |
| host not `127.0.0.1`/`localhost`/`::1` | "is not a local database" |
| `cfg.database` not `episode_metadata` | "the configured database is X" |
| `current_database()` not `episode_metadata` | "the open connection is on X" |
| `version()` not `^PostgreSQL 17\.` | "not PostgreSQL 17 (X)" |

The RDS test is strictly redundant behind the local-host allowlist. It is there
because Evoni asked for it by name, and because a production endpoint naming itself
in the error is worth more than a generic non-local failure. `D-rows.js` gained the
database-name and version checks it did not have, so cleanup is held to the same
standard as creation.

**Conditions 4, 5** — every check runs before any write, and all of them throw into
the existing catch, which closes the connection and refuses to improvise. The ids
tracking, the marker-slug scoping, the idempotent "nothing to clean up" path and
every voice-identity assertion are untouched.

### Validation

**Syntax.** `node --check` on both changed files: OK.

**Isolation failure matrix — 13 cases.** The IMDS helper and the whole guard body were
extracted *verbatim* from the shipped `pkg5/B-fixtures.js`, with only the IMDS endpoint
redirected to a local fake server, so the code under test is the code that ships:

```
IMDS not answering at all          -> STOP  identity UNVERIFIED, stops rather than guessing
IMDS token endpoint returns 403    -> STOP  same
IMDS id endpoint returns 404       -> STOP  same
IMDS returns a different instance  -> STOP  "i-0deadbeef... is not the development box"
IMDS sleeps 9s (limit 5s)          -> STOP  after exactly 5s
IMDS returns i-016395bb5f7a51a0b   -> pass
host = ...rds.amazonaws.com        -> STOP  "is an RDS endpoint"
host = 10.0.4.22                   -> STOP  "is not a local database"
cfg.database = episode_prod        -> STOP  "the configured database is episode_prod"
current_database() = postgres      -> STOP  "the open connection is on postgres"
version = PostgreSQL 15.8          -> STOP  "not PostgreSQL 17 (PostgreSQL 15.8)"
version = PostgreSQL 7.4           -> STOP  prefix not matched loosely
host = localhost, all else correct -> pass
```

**The case that mattered.** With the real dev box's values — the ones that stopped
run 1 — the guard now passes. The 10 shows are printed as evidence and gate nothing.
The same matrix was re-run against `D-rows.js`'s copy of the guard, which produced
identical decisions with "Nothing was deleted." in place of "Nothing was written.",
including stopping when IMDS is unreachable: cleanup also refuses to guess.

**SQL safety.** Every row-removing statement in `D-rows.js` is scoped, and the last is
double-scoped by id and marker slug:

```
line_voice_approvals            WHERE episode_id IN (:e)
line_voice_candidate_revisions  WHERE candidate_id IN (SELECT id FROM line_voice_candidates WHERE episode_id IN (:e))
line_voice_associations         WHERE episode_id IN (:e)
line_voice_candidates           WHERE episode_id IN (:e)
voice_source_assets             WHERE episode_id IN (:e)
episodes                        WHERE id IN (:e)
registry_characters             WHERE id IN (:c)
character_registries            WHERE id IN (:r)
shows                           WHERE id = :s AND slug = :slug
```

No unscoped row removal; no destructive DDL anywhere in the package; no SQL built by
string interpolation — every value goes through a `:named` binding; no `Model.sync()`
and no inline table creation.

**Transport.** Only the two changed files need to move. Archive
`26cc62e1dfd2bbf1...`, six base64 parts, round-trip verified: reassembled base64
equal to the original, extracted files byte-identical to the originals, and the
decoded copies re-passing `node --check`.

### v5 hashes

```
8e561358264997bee6b0e60f7df54da791bb2d47979464f125145fc787bd6815  A-enable.sh    (identical to v4)
4a6584d2f0885d9a9f6e48d8cf019ff027726c2138bd5898f57e5a89a2e0fdcb  B-fixtures.js  (changed)
c6f137dc7a2d33c7cde5eadfb87f71a867083adf490bd2503f1b59b4b0d26ead  C-browser.md   (identical to v4)
efff4d7afce397829f8fd40abdf72f251b236b7f882337a3037e28e0bb3084a2  D-cleanup.sh   (identical to v4)
e81246d5e90ff0fe8c463e9a9c33b99e0bce14e2835f99fbf195778fd08c8f61  D-rows.js      (changed)
26cc62e1dfd2bbf1db35758a075a2973ea27bc288339e61d06a11bed41dc9c22  delta archive
```

### Execution-readiness recommendation

**Ready, with one honest caveat that run 1 should make us careful about.**

The case for readiness: the defect that stopped run 1 is removed rather than tuned;
the replacement is an identity assertion already proven on this exact box by parts A
and D; the guard is measured across thirteen cases including five ways of failing to
read IMDS; cleanup now refuses to guess on the same terms as creation; and the three
files carrying the production and restoration safeguards did not change at all.

The caveat: **run 1 failed on the one condition that could not be dry-run**, because
the agent container's throwaway PostgreSQL was not the dev database. The same limit
still applies. Everything downstream of the guard — the fixtures, the real
`voiceStudioService` calls, the identity assertions — has been exercised only against
that throwaway cluster, never against the real dev database with its 10 shows, 77
episodes and 157 registry characters. I expect it to work; I cannot evidence it. A
second stop downstream of the guard is a realistic outcome, and if it happens the
right response is the same as last time: stop, run part D, report.

What makes that acceptable rather than reckless is that the cost of being wrong is
bounded and measured: run 1 proved the stop-and-restore path end to end under a real
failure, with `dev.env` byte-identical afterwards and zero rows written.

The transport is built and verified but not handed over: execution is a separate
decision, and the parts are only needed once it is made.

### Status

v5 exists and is validated. Not executed, not transferred. No second test run. Neither
flag changed, no process restarted, no production database access, no application code
change, no deployment, no worker, no provider, no new framework.

## RUN 2: Phase 1B v5, service layer PASSED, browser checklist NOT TESTED (2026-12-06)

The second authorized development-only session, dev box `i-016395bb5f7a51a0b`,
02:47-02:52 UTC.

### Acceptance matrix (condition 10)

| # | Condition | Result |
|---|---|---|
| 1 | Transfer and verify against the published v5 manifest | **PASS** |
| 2 | Step P against production | **NOT REPORTED this run** - see below |
| 3 | Part A on the verified dev instance, isolation preserved | **PASS** |
| 4 | Temporarily enable development Voice Studio | **PASS** |
| 5 | Part B with the new instance and database guards | **PASS - 24/24** |
| 6 | ADMIN browser checklist, 375px | **NOT TESTED** |
| 7 | Part D restoration and synthetic-data removal | **PASS - both** |
| 8 | Report residual synthetic ids if cleanup fails | **not applicable** - cleanup succeeded |
| 9 | Production gates, dev health and PM2 after restoration | **PASS** |
| 10 | Return this matrix | this section |

### Condition 2, stated honestly

No step P output was pasted for run 2. It is **not** recorded as passed. What exists
instead: step P passed about forty minutes earlier for run 1 (`401 AUTH_REQUIRED`,
`404 VOICE_FROM_FOOTAGE_OFF`), and run 2 made four independent on-box readings of
both production gates - part A before the dev write, part A after, and part D twice -
all AS APPROVED. That is strong corroboration from inside AWS; it is not the
independent outside-AWS reading the condition asks for.

### Condition 5: the guard correction worked

```
=== 0. isolation guards ===
instance-id: i-016395bb5f7a51a0b   want: i-016395bb5f7a51a0b
db host: 127.0.0.1   database: episode_metadata
current_database: episode_metadata
version: PostgreSQL 17.11
population (evidence only, not a gate): {"shows":"10","episodes":"77","registry_characters":"157","registries":"4","takes":"0"}
```

The same 10 shows that stopped run 1, now printed as evidence and gating nothing.
Identity is asserted by instance id and database name instead.

### Voice Identity behaviour actually tested: 24 assertions, all PASS

Through the real `voiceStudioService`, so no association, revision, approval or
supersession invariant was bypassed.

**Resolution, ambiguity, no match.** A single in-show character keyed `guest`
resolves automatically (B1). Two characters keyed `lala` record **nothing** and
surface as `ambiguous` with exactly the two options (B2, B2b). A speaker key
`mrs. dubois` that is not the key `mrs-dubois` records nothing and surfaces as
`not_found` with no options - **no slug coercion** (B3, B3b). In both unresolved
cases the stored take column is `unset`, so the page must read the diagnosis from
`identity_by_speaker` rather than from the empty column (B2c, B3c). The picker still
offers all four characters on the not-found line, because an admin may record a
character the script does not key (B3d).

**Independence.** Three takes, three different claims, none inherited from another
(B4).

**The mismatch path.** An explicit choice whose key contradicts the script is refused
with `409 IDENTITY_KEY_MISMATCH` and an acknowledge block, and records nothing (B5,
B5b). Acknowledged, it is accepted and fills the existing row **in place** - one
association row, `superseded_at` null - rather than creating a supersession (B5c,
B5d).

**Approval preservation, the load-bearing one.** An approved ambiguous take is
disambiguated by the admin, and the approval row is **column-for-column identical
afterwards**, still `current` (B6, B6b, B6c). Recording who the speaker was does not
disturb an approval. A second, different character is then refused with
`409 IDENTITY_ALREADY_SET` and does not overwrite (B6d, B6e).

**Re-association invalidates.** Ambiguity is a property of the registry, not of what
another take recorded: beat 8 `Lala:` is ambiguous too (B7). Moving the take
supersedes the old association with `superseded_by` pointing at the new row (B7b),
and its approval goes `invalid` with reason `take_reassigned` (B7c).

**Isolation after the run.** Four media keys held in memory, **zero sent** - the media
layer was replaced in that process only, and the running API kept the real one (B8).
The source rows are JSON stubs whose keys point at nothing real, and are not evidence
about audio (B8b).

### Condition 6: NOT TESTED, and now unrecoverable for this run

Part D was run straight after part B, and part D deletes the synthetic episode, so
`2c7da6ff-70b6-4c02-8c88-4c601e129a3e` no longer exists. No browser observation was
reported, so none is recorded.

What this does and does not leave unverified matters, because part B covered more of
condition 6 than it first appears:

| | status |
|---|---|
| the data the page is given for each case (`identity_by_speaker`, options, display names, picker availability) | **verified** at API level - B1b, B2b, B3b, B3d |
| the approval states the page renders (`current`, `invalid`, `take_reassigned`) | **verified** at service level - B6c, B7c |
| what the page actually renders from that data | **unverified** |
| 375px layout: chip wrapping, no horizontal scroll, the long mismatch sentence readable, picker reachable and tappable | **unverified** |
| the line-chip versus take-chip distinction as presented | **unverified** |
| the moved take showing no chip at all | **unverified** |

The page's data contract is proven. The page is not. That is the whole remaining gap.

### Conditions 7, 8, 9: restoration and cleanup, measured

```
dev.env sha256: 76e3666aa6ea4de7214fc59ca0dbfb472b72a5c9188e8b44f4bac99598de3ec1
          want: 76e3666aa6ea4de7214fc59ca0dbfb472b72a5c9188e8b44f4bac99598de3ec1
VOICE_STUDIO in dev.env: ABSENT (want ABSENT)
dev  voice-studio  gate: 404 VOICE_STUDIO_OFF      dev voice-footage: 404 VOICE_FROM_FOOTAGE_OFF
health: healthy, database connected      pm2: episode-api:online episode-worker:online
production voice-studio: ENABLED, as approved      production voice-footage: CLOSED, as approved

rows removed: approvals 2, take revisions 4, associations 5, takes 4,
              source assets 4, episodes 1, characters 4, registries 2, the show 1
left behind: {"marker_shows":0,"episodes":0,"characters":0,"registries":0,"takes":0,"approvals":0,"sources":0}
database now: {"shows":10,"episodes":77,"registry_characters":157,"registries":4,"takes":0,"approvals":0}
RESULT: SYNTHETIC ROWS REMOVED.      RESULT: DEV RESTORED.
```

The cleanup is **independently confirmed** rather than asserted: the final population
is identical to the population part B printed before writing anything - 10 shows, 77
episodes, 157 registry characters, 4 registries, 0 takes. Condition 8 does not arise:
there are no residual synthetic ids.

Residual delta: `episode-api` restarted twice more (pm2 counter 7 -> 9).
`episode-worker` was never restarted across either run - counter 1, uptime 5h.

### Does Phase 1B meet its acceptance criteria?

**Not yet. The service layer does; the presentation layer is untested.**

Everything Voice Identity Phase 1 does to data is now proven on the real development
database through the real service: resolution, ambiguity, no-match, no slug coercion,
independent take identities, the two-step mismatch acknowledgement, fill-in-place
rather than supersession, approval preservation under disambiguation, refusal to
overwrite a set identity, and invalidation on re-association. Twenty-four assertions,
no failures, no defects found.

What is not proven is that an ADMIN on a phone-width screen can read and act on any of
it. That was the point of the checklist, and it is the one thing neither run has
touched.

### Residual limitations

- **The browser checklist, in full** - the only gap that needs a further session.
- **Audio of any kind.** The source assets are JSON stubs. Nothing here is evidence
  about upload, playback, ffprobe, microphone capture or ElevenLabs, and B8 confirms
  zero objects were sent.
- **Voice From Footage** stayed closed on both environments throughout.
- **Workers.** `episode-voice-worker` was never started; the pm2 list was identical
  before and after every script.
- **Production behaviour.** Production was read eight times across both runs and
  written zero times. Voice Identity Phase 1 has still never been exercised there,
  and both voice tables remain empty.
- **Scale.** One synthetic show, four characters, one episode, four takes. Nothing
  here speaks to behaviour at real volume.

### Status

One authorized session, complete and closed. Dev restored byte-for-byte with zero
synthetic rows left. Production untouched and at its approved state. No production
writes, no deployment, no code change, no workers, no providers, no recordings, no
third attempt.

---

## RUN 3: Phase 1B browser acceptance completed, Phase 1B PARTIAL (2026-12-06)

Evoni's authorization: *"Prime Studios — Phase 1B Run 2 Accepted; Authorize Final
Browser Acceptance Session."* Record the service-layer acceptance as PASSED while
keeping the overall Phase 1B status OPEN because the ADMIN browser checklist was
not completed; one additional session to complete the browser acceptance, ten
numbered conditions. This section is that session's result.

### Condition order, as executed

| # | Condition | Done |
|---|---|---|
| 1 | Confirm ADMIN browser reach **before** activating the flag | yes, confirmed before part A |
| 2 | Run step P fresh, do not carry over an earlier reading | yes, pasted fresh: `401 AUTH_REQUIRED`, `404 VOICE_FROM_FOOTAGE_OFF` |
| 3 | Verify hashes, instance, database, production gates, original config | yes, all five v5 files `OK` against `files.sha256` |
| 4 | Run A and B, preserve the synthetic episode | yes, episode preserved for the browser pass |
| 5 | Do not run part D yet | honoured; part D ran only after observations |
| 6 | Conduct and record actual browser observations | yes, four attended captures, matrix below |
| 7 | PASS / FAIL / NOT TESTED per item, no inference from service assertions | yes, every row below is from a capture |
| 8 | Run part D after observations, or on failure or interruption | yes, 03:25 UTC |
| 9 | Independently verify restoration and synthetic-row removal | **partial** — see "limits of this verification" |
| 10 | Recheck dev health, PM2 and both production gates | yes, part D steps 3–5 |

### Part A and part B

Part A completed 03:08:51 UTC. All isolation checks passed; production read
AS APPROVED both before and after; `dev.env` moved to
`45cac2ffbe9b6dca79f5f10d4339e55e75d25a0ac4529944b0f5a4662c8e17df`; the dev gate
opened to exactly `401 AUTH_REQUIRED`.

Part B: **24 of 24 assertions passed**, the same as run 2, on a second independent
fixture set.

```
show     c0aab37b-c3c2-47e2-bfc9-3648688653b3
episode  85da3c10-2061-430c-8927-ff0c50b4d72f
takes    guest  80a9596a-5764-452e-a1c3-cdf657cf3c81
         lala   8b5d3266-4782-4540-a01e-02a717a914f6
         dubois 2d316b35-c02b-4ae6-bd01-14a3d0b3e020
         moved  15d91fc1-6fa7-4aa5-aa4a-d17713774916
```

The episode was preserved after part B, as condition 4 requires.

### A documentation defect found on the way in

`C-browser.md` directs the operator to `/episodes/<id>/voice`. There is no such
route. The voice surface is a tab parameter on the episode route:
`frontend/src/pages/VoiceStudio.test.jsx:309` uses `/episodes/${EP}?tab=voice&beat=2`
and `:331` uses `?tab=voice&beat=8&line=0`. Evoni's own URL shape was correct and
the package's was wrong. Recorded, not fixed: no package change was authorized in
this session, and the defect is in prose, not in an executable file, so the
authorized v5 manifest stands unaltered.

### The browser acceptance matrix

Four attended captures: beat 6 at desktop width, beat 6 filtered to Mrs. Dubois,
beat 8 at desktop width, and the Mrs. Dubois line detail on a real Android phone.
A real device, not an emulated viewport.

| # | Item | Result | Evidence |
|---|------|--------|----------|
| 1 | Resolved identity visible on a confidently matched take | **FAIL** | Guest Take 1 renders `Take 1 · uploaded · zzident-take.wav · 2.0 s`; no identity chip |
| 2 | Ambiguous identity distinguishable between candidates | **FAIL** | Mrs. Dubois Take 1 and Take 2 render byte-identical strings |
| 3 | Unmatched / not-found identity surfaced | **NOT TESTED** | no view reached in the session exposed this state distinctly |
| 4 | Non-dialogue line not treated as dialogue | **PASS** | "She opens the closet door slowly." shows em-dash speaker, `Not spoken`, no take controls |
| 5 | Invalid identity state surfaced | **PASS** | beat 8 `Invalid` chip |
| 6 | Candidate choices offered for an ambiguous take | **FAIL** | no picker, no candidate list, no disambiguation affordance present |
| 7 | Display names rather than slugs | **PASS** | "Lala", "Mrs. Dubois", "Guest"; no `zzident-*` key reaches the surface |
| 8 | Line attribution correct | **PASS** | `Beat 6 · line 1` for Guest, `Beat 6 · line 3` for Mrs. Dubois |
| 9 | Line-level status chip | **PASS** | `Approved`, `Takes, none approved (n)`, `Prime's take`, `Not spoken` |
| 10 | Take-level identity chip | **FAIL** | absent on every valid take; present only for the invalid case |
| 11 | Approval preserved after disambiguation | **NOT TESTED** | no disambiguation UI exists to exercise; approval *at rest* is preserved (item 9) |
| 12 | Moved take flagged invalid | **PASS** | `Invalid` chip on the Needs Attention card |
| 13 | No stale identity chip on the moved take | **PASS** | carries the invalid state only |
| 14 | No misleading "current take" indicator | **PASS** | sits in `NEEDS ATTENTION (1)`; beat card counts it `⚠ 1 to check`; never shown as approved or current |
| 15 | Full mismatch sentence | **PASS** | `Lala: "Closet time." (approved at line 1)` + "The take was tied to another line after it was approved." |
| 16 | No horizontal scroll at phone width | **PASS** | real Android device |
| 17 | Filter chips wrap at phone width | **NOT TESTED** | list view was not captured at phone width |
| 18 | Long mismatch sentence readable at phone width | **NOT TESTED** | beat 8 was not opened on the phone |
| 19 | Take controls reachable and tappable | **PASS** | Approve / Trim and level / Remove stack full width with comfortable targets |

**11 PASS, 4 FAIL, 4 NOT TESTED.**

### What the four failures are

They are one defect with four faces, not four defects. Take-level identity
presentation is not wired to the surface. The chip machinery plainly exists and
works — beat 8 renders an `Invalid` chip with a complete, plain-English causal
sentence naming both the prior approval point and the cause, which is the best
piece of presentation in the whole feature. It simply is not connected to the
resolved and ambiguous states.

The consequence is specific and worth stating plainly: on a line where identity is
ambiguous, an ADMIN choosing between two takes is choosing blind. The service layer
resolved that line correctly — part B proved it twice, 24/24 on two independent
fixture sets — so this is a presentation gap, not a data defect. Nothing is wrong
underneath. Whether it ships in this state is a product decision for Evoni and is
not recorded here as one.

The states that *warn* the operator render well. The states that ask the operator
to *choose* do not render at all.

### One observation, not a failure

Filtering beat 6 to "Mrs. Dubois" removes the Guest line from the list but leaves
the Guest line's detail open in the right-hand panel — detail persists on a line
the filter has hidden. Beat 8 handles the same situation correctly, showing
`No lines for this character in this beat.` with an empty-state panel. Recorded as
a presentation inconsistency outside Phase 1B's scope.

### Part D: restoration and cleanup, 03:25 UTC

```
instance-id: i-016395bb5f7a51a0b
the expected dev box.
.env -> /home/ubuntu/.config/episode-dev/dev.env
before: VOICE_STUDIO in dev.env = on

dev.env sha256: 76e3666aa6ea4de7214fc59ca0dbfb472b72a5c9188e8b44f4bac99598de3ec1
          want: 76e3666aa6ea4de7214fc59ca0dbfb472b72a5c9188e8b44f4bac99598de3ec1
VOICE_STUDIO in dev.env: ABSENT (want ABSENT)
dev  voice-studio  gate: 404 VOICE_STUDIO_OFF (want 404 VOICE_STUDIO_OFF)
dev  voice-footage gate: 404 VOICE_FROM_FOOTAGE_OFF (want 404 VOICE_FROM_FOOTAGE_OFF)

health: {"status":"healthy", ... "database":"connected"}
pm2 processes: episode-api:online episode-worker:online

prod voice-studio  gate: 401 AUTH_REQUIRED   (want exactly 401 AUTH_REQUIRED)
prod voice-footage gate: 404 VOICE_FROM_FOOTAGE_OFF   (want exactly 404 VOICE_FROM_FOOTAGE_OFF)
production voice-studio: ENABLED, as approved
production voice-footage: CLOSED, as approved
```

Row removal, every statement scoped to the tracked fixture ids:

```
ok    un-link superseded approvals  (2 row(s))
ok    approvals  (2 row(s))
ok    take revisions  (4 row(s))
ok    un-link superseded associations  (5 row(s))
ok    associations  (5 row(s))
ok    takes  (4 row(s))
ok    source assets  (4 row(s))
ok    episodes  (1 row(s))
ok    characters  (4 row(s))
ok    registries  (2 row(s))
ok    the show  (1 row(s))

left behind: {"marker_shows":0,"episodes":0,"characters":0,"registries":0,"takes":0,"approvals":0,"sources":0}
database now: {"shows":10,"episodes":77,"registry_characters":157,"registries":4,"takes":0,"approvals":0}

RESULT: SYNTHETIC ROWS REMOVED.
RESULT: DEV RESTORED.
```

`database now` matches the pre-test population exactly: 10 shows, 77 episodes,
157 registry characters, 4 registries, 0 takes, 0 approvals. The pre-test copy of
`dev.env` was removed only after the live file was proven back at its baseline hash.

The v5 IMDS identity guard fired correctly in both `D-cleanup.sh` and `D-rows.js`,
confirming `i-016395bb5f7a51a0b` before anything was written or deleted. This is
the correction that run 1 earned, now exercised on the deletion path as well as
the write path.

### Limits of this verification

Condition 9 asks for independent verification. It is partial, and the shortfall is
named rather than papered over.

The gate and hash readings above were produced by `D-cleanup.sh` on the dev box.
This cloud session cannot corroborate them from outside: the agent proxy refuses
both `primepisodes.com` and `dev.primepisodes.com` (`CONNECT tunnel failed,
response 403`), and this session's AWS credentials are rejected
(`InvalidClientTokenId`), so there is no second channel to the box or to the
public endpoints. What makes the readings trustworthy is their internal structure,
not a second observer: three independent proofs of restoration (file hash, flag
absence, live gate response), a scoped row census that independently counts what
is left behind, and a production check that is fail-closed in both directions.

`health` reports `"environment":"production"` on the dev box. That is dev's
`NODE_ENV`, a long-standing quirk of this deployment, not a sign the command
touched production. The instance id, the database host and the gate readings all
confirm the box.

Items 3, 11, 17 and 18 are NOT TESTED. Items 3 and 11 could not be reached: the
state and the affordance they test are the ones the UI does not render. Items 17
and 18 were not captured before the restoration window closed. None was inferred
from the service assertions.

### Phase 1B status

**Service layer: PASSED.** 24/24 on two independent runs against two independent
fixture sets, on a verified dev instance, against a verified local database.

**Browser acceptance: PARTIAL.** 11 PASS, 4 FAIL, 4 NOT TESTED. The failures are a
single unwired presentation path, not a data or logic defect.

**Phase 1B overall: does not yet meet its browser acceptance criteria.** It meets
them for every state that warns the operator, and fails them for the state that
asks the operator to choose.

No production writes, no production configuration change, no deployment, no code
change, no new recording or diagnostics system, no workers, no ElevenLabs, no AI
Gateway, no Voice From Footage, no additional retry. One authorized session,
complete and closed, dev restored byte-for-byte.

---

## INVESTIGATION: the four browser failures are one wrong tab (2026-12-06)

Evoni's authorization: *"Phase 1B Browser Defect: Targeted Correction."* Read-only
code investigation and correction proposal; no implementation, no deployment.

The headline, before the evidence: **no code is broken.** All four failures have a
single cause, and it is not a defect in the identity feature. The feature is
complete, correct and already tested. It is rendered in the **Dialogue Library**
tab. Run 3's browser pass never left the **Needs Attention** tab.

### 1. Root cause, with file and line references

The Voice Studio page has two tabs (`frontend/src/pages/VoiceStudio.jsx:37-40`):

```js
const TABS = [
  { key: 'attention', label: 'Needs Attention' },   // the default
  { key: 'library',   label: 'Dialogue Library' },
];
```

They render different component trees (`VoiceStudio.jsx:158-160` and `:223`):

| Tab | Component | Identity rendered |
|---|---|---|
| Dialogue Library | `DialogueLibrary.jsx` | **yes, all of it** |
| Needs Attention (default) | `LineDetail.jsx` | **none** |

`LineDetail.jsx` contains no reference to `identity`, `recorded`, `showCharacters`
or any chip or picker. Its only match for the word "recorded" is a source-kind
label at `LineDetail.jsx:92`. That is the panel in every run 3 screenshot — the
one showing `Take 1 · uploaded · zzident-take.wav · 2.0 s`.

The data was never missing. It reaches the browser and is arranged for display on
every read:

- `src/services/voiceStudioService.js:1148` sends `identity_by_speaker`
- `src/services/voiceStudioService.js:1054` builds it via
  `src/utils/speechVoiceIdentity.js:114` `matchSpeaker`
- `frontend/src/lib/voiceStudioView.js:99` puts the line-level match on `line.identity`
- `frontend/src/lib/voiceStudioView.js:102-104` puts the per-take state on `line.recorded`
- `voiceStudioView.js:134-142` exposes `showCharacters` and `showCharactersAvailable`

So `arrange()` computes every value the four failed checks looked for, and hands
them to a tab that does not read them.

**One root cause, not four.** Each failed item maps to a renderer that exists only
in `DialogueLibrary.jsx`:

| Failed item | Where it is implemented | Not in |
|---|---|---|
| 1. Resolved identity chip | `DialogueLibrary.jsx:205-213` (`SpeakerIdentity`, `UserCheck` + `display_name`) | `LineDetail.jsx` |
| 2. Ambiguous distinguishable | `DialogueLibrary.jsx:114-120` (`AlertTriangle` + `reason_text` per take) | `LineDetail.jsx` |
| 3. Candidate picker | `DialogueLibrary.jsx:165-179` (`<select data-testid="vs-ident-pick-…">`, labelled "Which character" when ambiguous) | `LineDetail.jsx` |
| 4. Take-level identity chip | `DialogueLibrary.jsx:71-182` (`TakeIdentity`, one row per tied take) | `LineDetail.jsx` |

### 2. The design requirements are already met in the existing code

Evoni's nine design requirements were checked against what is written, not against
what a change would add. Eight are already satisfied by `DialogueLibrary.jsx`:

| Requirement | Status in existing code |
|---|---|
| Reuse the existing resolver, picker and chip | They exist: `matchSpeaker`, `SpeakerIdentity`, `TakeIdentity` |
| Distinguish line-level from take-level identity | **Two separate state machines.** Line: `matchSpeaker` → `resolved \| ambiguous \| not_found \| no_show_scope \| lookup_failed` (`speechVoiceIdentity.js:114-134`). Take: `storedIdentityState` → `unset \| resolved \| resolved_key_mismatch \| character_missing \| character_deleted \| out_of_show \| lookup_failed` (`speechVoiceIdentity.js:150-170`) |
| Display resolved and ambiguous accurately | `DialogueLibrary.jsx:111-121`, `:205-212` |
| Do not imply an unresolved take has a confirmed character | `voiceStudioView.js:102` drops takes with no `speaker_identity` from `recorded`; `DialogueLibrary.jsx:128-142` renders an explicit `UserX` "no character recorded" |
| Preserve mismatch acknowledgment and conflict protection | `DialogueLibrary.jsx:88-96` (`IDENTITY_KEY_MISMATCH`), `:145-156` ("Record anyway" / Cancel), acknowledgement echoed back unchanged |
| Preserve the Invalid state and its explanation | Untouched — it lives in `voiceStudioView.js:10-19` `STATE_INFO` and the attention list, a different path entirely |
| Approval preservation and invalidation unchanged | Untouched — same reason |
| 375px without horizontal scroll | **Already written mobile-first.** `VoiceStudio.css:175-188`: `.vs-ident` is `flex-wrap: wrap`, `.vs-ident-who` is `overflow-wrap: anywhere`, sub-rows are `flex: 1 1 100%`. Every media query in the file is `min-width` — i.e. additions for larger screens. No CSS change needed |
| Voice Studio ADMIN-only | `voiceStudioRoutes.js:50` `const admin = [requireAuth, authorize(['ADMIN'])]`, applied to every endpoint including the identity write at `:136`. No change |

### 3. The smallest proposed code change

Not authorized to implement; this is the proposal.

If the decision is that identity belongs in the Needs Attention tab as well, the
change is three edits and no new logic, no new component, no new state, no new
endpoint, no database change:

1. `DialogueLibrary.jsx:190` — add the `export` keyword to `function SpeakerIdentity`.
2. `VoiceStudio.jsx:223` — pass the two props already in hand at that call site:
   `showCharacters={arranged.showCharacters}` and
   `showCharactersAvailable={arranged.showCharactersAvailable !== false}`
   (identical to the existing `DialogueLibrary` call at `VoiceStudio.jsx:311`).
3. `LineDetail.jsx` — import `SpeakerIdentity` and render one element below the
   line header, above `TAKES (n)`.

`LineDetail` already receives six of the eight props `SpeakerIdentity` needs
(`episodeId`, `line`, `scriptRevision`, `canEdit`, `onChanged`, `onMessage`,
`LineDetail.jsx:131`). Only the two above are new, and both already exist on
`arranged`.

A tidier variant — moving `TakeIdentity` and `SpeakerIdentity` into
`components/VoiceStudio/SpeakerIdentity.jsx` and importing from both call sites —
is a pure move with no behaviour change. It is cleaner but larger. The three-edit
version is the smallest and is what is recommended if a change is made at all.

**Whether to make the change is a product question, not a defect fix.** Both
readings are defensible and the choice is Evoni's:

- *Nothing is broken.* The identity workspace is the Dialogue Library; Needs
  Attention is a triage queue for approval states. Re-run the four checks in the
  right tab and Phase 1B closes with no code change.
- *Something is missing.* Needs Attention is the default tab and the one that says
  "1 need attention". An ADMIN who stays there, as the operator did for the whole
  of run 3, sees two identical takes and no way to tell them apart. That is a real
  usability gap even though every underlying part works.

### 4. Regression tests

`DialogueLibrary.identity.test.jsx` already holds **17 tests** covering resolved,
ambiguous, unmatched, mismatch, lookup-failed, no-show-scope, per-take isolation
and the no-bulk-write rule — including `:248` "an ambiguous speaker offers the
server's own options, told apart by key and registry" and `:263` "a failed lookup
shows the server's words and offers no choice".

The four states Evoni asks for are therefore already covered for the Dialogue
Library. What a change would need is the equivalent for the new mount point, and
nothing more:

1. `LineDetail` renders the line-level resolved chip with the display name.
2. `LineDetail` renders one identity row per tied take, with an ambiguous take's
   reason text and the two takes told apart.
3. `LineDetail` offers the picker for an ambiguous take and sends exactly one
   `tie` per confirmation.
4. `LineDetail` shows "no character recorded" for an unset take and claims nothing
   about it.
5. Invariance: a take's approval state and the `Invalid` attention card are
   unchanged by the identity block being present.

Items 1–4 can be adapted from the existing 17 rather than written new, which is
the point of reusing the component.

### 5. Browser retest plan

Covers all four failed and all four untested checks. Six observations, one
activation window, no new fixtures beyond the package's own.

| Step | Tab / width | Items settled |
|---|---|---|
| 1 | Dialogue Library, desktop, Guest line | 1 (resolved chip), 10 (take-level chip) |
| 2 | Dialogue Library, desktop, Mrs. Dubois line | 2 (ambiguous distinguishable), 3 (unmatched state), 6 (picker present, options told apart by key and registry) |
| 3 | Dialogue Library, desktop — choose a character, then re-read the line | 11 (approval preserved after disambiguation) |
| 4 | Needs Attention, desktop, beat 8 | re-confirm 5, 12–15 still pass (the Invalid card is untouched) |
| 5 | Dialogue Library, 375px, Mrs. Dubois line | 17 (chip wrap), 19 (picker reachable and tappable at phone width) |
| 6 | Needs Attention, 375px, beat 8 | 18 (the long mismatch sentence readable at phone width) |

Steps 3 and 11 are the only ones that write. The write is `associate` /
`voiceStudioApi.tie`, ADMIN-only, scoped to a synthetic take, removed by part D
with everything else.

### 6. Risks

| Risk | Assessment |
|---|---|
| To approved takes | **None from the investigation** — it was read-only. From the proposed change: none. Identity is written through `associate`; approval state is written through `approve` / `resolve` / `revoke`. Separate endpoints, separate columns, separate view paths |
| To the `Invalid` state | **None.** It is produced from `STATE_INFO` and the attention list (`voiceStudioView.js:10-28`), a path the proposal does not touch |
| To Script-tab functionality | **None.** The Script tab uses `voiceClipsApi`, a different API and different tables (`EpisodeScriptTab.jsx:44`), and loads clips only when `voiceStudioMode() === 'off'` (`:1501`). No component and no endpoint is shared |
| To ADMIN-only enforcement | **None.** No route change is proposed; `voiceStudioRoutes.js:50` already gates every endpoint |
| To 375px layout | **Low.** The CSS already exists and is mobile-first; the proposal adds no new class |
| Of the change itself | **Low but not zero.** Mounting a component that performs writes into a second surface doubles the places a write can start. The existing one-take-per-write rule (`DialogueLibrary.jsx:56-62`) is a property of `TakeIdentity`, so it travels with the component rather than needing to be re-established |

### 7. The documentation-only route correction

`C-browser.md` directs the operator to `/episodes/<id>/voice`. There is no such
route. The verified route is the tab parameter on the episode route, confirmed in
`frontend/src/pages/VoiceStudio.test.jsx:309` (`/episodes/${EP}?tab=voice&beat=2`)
and `:331` (`?tab=voice&beat=8&line=0`), and confirmed live in run 3.

The correction, for whenever a package edit is authorized:

```
-  https://dev.primepisodes.com/episodes/<episode-id>/voice
+  https://dev.primepisodes.com/episodes/<episode-id>?tab=voice
+
+  The identity chips and the character picker are in the DIALOGUE LIBRARY
+  tab, not in Needs Attention (the default). Add &beat=<n> to open a beat.
```

The second half of that is the correction that actually matters. The route error
cost a URL; the missing tab instruction cost four checks.

No file was edited in this investigation. No application code was changed, nothing
was deployed, no configuration was touched, no test was run on the dev box, and
Phase 1B remains OPEN.

---

## CORRECTED BROWSER PLAN: package v6, documentation only (2026-12-06)

Evoni's authorization: *"Voice Identity Phase 1B: Corrected Browser Acceptance
Plan."* The four missing identity features are already implemented in the existing
Dialogue Library; do not duplicate them in Needs Attention; do not implement the
three-file rendering change yet. Documentation and read-only investigation only.

### Package v6 — one file changed

| File | SHA-256 | Change |
|---|---|---|
| `A-enable.sh` | `8e561358264997bee6b0e60f7df54da791bb2d47979464f125145fc787bd6815` | **unchanged from v5** |
| `B-fixtures.js` | `4a6584d2f0885d9a9f6e48d8cf019ff027726c2138bd5898f57e5a89a2e0fdcb` | **unchanged from v5** |
| `C-browser.md` | `7e35abf81cb0de5ff831f1007a2d121c573da9ed39233a75e705a49777426bb5` | revised (was `c6f137dc7a2d33c7cde5eadfb87f71a867083adf490bd2503f1b59b4b0d26ead`) |
| `D-cleanup.sh` | `efff4d7afce397829f8fd40abdf72f251b236b7f882337a3037e28e0bb3084a2` | **unchanged from v5** |
| `D-rows.js` | `e81246d5e90ff0fe8c463e9a9c33b99e0bce14e2835f99fbf195778fd08c8f61` | **unchanged from v5** |

No executable file changed. The production gate expectations, the IMDS identity
guards, the database isolation checks, the restoration safeguards and the scoped
cleanup are all exactly as authorized and validated for v5.

What changed in `C-browser.md`:

1. The route is now `https://dev.primepisodes.com/episodes/<EPISODE_ID>?tab=voice`,
   with `&beat=6` to land on the beat under test.
2. A new section, "The two tabs, and what each is for", stating plainly:
   **"Identity is not in Needs Attention. Do not look for it there."**
3. The checks are split into **Part 1 — Needs Attention** (N1–N5, approval triage)
   and **Part 2 — Dialogue Library** (C1–C11, every identity feature).
4. C3 and C11 now describe the second take as *"no character recorded"* rather than
   *"no chip at all"*, matching what `DialogueLibrary.jsx:128-142` actually renders.
5. C10 now cross-checks the approval state across both tabs.
6. The instruction to record observations now adds: **"Record the tab each
   observation was made in."**
7. A dated banner at the top says what was wrong and that no executable changed.

### The corrected status of the 19 checks

Run 3's observations are preserved as made. Nothing is retroactively converted to a
pass.

| # | Item | Run 3 | Corrected status |
|---|---|---|---|
| 1 | Resolved identity chip | FAIL (Needs Attention) | **WRONG TAB / RETEST REQUIRED** |
| 2 | Ambiguous distinguishable | FAIL (Needs Attention) | **WRONG TAB / RETEST REQUIRED** |
| 3 | Unmatched / not-found state | NOT TESTED | **NOT TESTED** |
| 4 | Non-dialogue line | PASS | PASS — unchanged |
| 5 | Invalid state surfaced | PASS | PASS — unchanged |
| 6 | Candidate picker | FAIL (Needs Attention) | **WRONG TAB / RETEST REQUIRED** |
| 7 | Display names not slugs | PASS | PASS — unchanged |
| 8 | Line attribution | PASS | PASS — unchanged |
| 9 | Line-level status chip | PASS | PASS — unchanged |
| 10 | Take-level identity chip | FAIL (Needs Attention) | **WRONG TAB / RETEST REQUIRED** |
| 11 | Approval preserved after disambiguation | NOT TESTED | **NOT TESTED** |
| 12 | Moved take flagged invalid | PASS | PASS — unchanged |
| 13 | No stale chip on the moved take | PASS | PASS — unchanged |
| 14 | No misleading current indicator | PASS | PASS — unchanged |
| 15 | Full mismatch sentence | PASS | PASS — unchanged |
| 16 | No horizontal scroll at 375px | PASS | PASS — unchanged |
| 17 | Filter chips wrap at 375px | NOT TESTED | **NOT TESTED** |
| 18 | Long sentence readable at 375px | NOT TESTED | **NOT TESTED** |
| 19 | Controls reachable and tappable | PASS | PASS — unchanged |

**11 PASS (unchanged) · 4 WRONG TAB / RETEST REQUIRED · 4 NOT TESTED.**

The four FAILs are restated, not erased: they are true observations of the Needs
Attention tab, and they remain the evidence that an ADMIN who stays in that tab
sees no identity information. What is withdrawn is only the inference that the
behaviour is absent from the product.

**Service-layer results are unchanged.** Run 2 and run 3 each passed 24/24; that
stands untouched and is not re-run.

### The navigation finding

Evoni asked, before requesting execution, how an ADMIN gets from an
identity-related item in Needs Attention to the corresponding Dialogue Library
entry. Measured in the code, not guessed:

**Library → Needs Attention: exists, per line.** `DialogueLibrary.jsx:329` renders
a button per line (`data-testid="vs-lib-open-${l.key}"`) calling `onOpenLine`,
which is `VoiceStudio.jsx:130`:

```js
const openLine = (l) => choose({ vtab: null, beat: l.beat_number, line: l.line_index }, { push: true });
```

It clears the tab and opens that exact line in Needs Attention. One click, the
right line.

**Needs Attention → Dialogue Library: no per-line route exists.** Nothing in
`LineDetail.jsx`, `BeatReview.jsx` or `BeatList.jsx` links to the library. The only
way across is the tab strip itself (`VoiceStudio.jsx:147-149`).

So the answer to the three-way question Evoni posed:

| | Verdict |
|---|---|
| **Already exists?** | Only as a tab click. There is no link from a line, a take or an attention card to that line in the library. |
| **Discoverable?** | The *tab* is discoverable — permanently visible, plainly labelled `Dialogue Library`, next to the default tab. What is **not** discoverable is that identity lives behind it. Nothing in Needs Attention names identity, hints at it, or says where it is. An ADMIN looking at two identical takes has no on-screen reason to try the other tab. |
| **Missing?** | The line-to-line continuity is missing, and provably so. `choose()` at `VoiceStudio.jsx:101-105` **merges** parameters, so switching tabs keeps `beat` and `line` in the URL — but `DialogueLibrary` reads neither. Its `open` state is `useState(null)` (`DialogueLibrary.jsx:233`) and its three filters start at `all` / `all` / `''`. The tab switch therefore lands on the full, unfiltered, all-collapsed episode list, and the line you were working on must be found again by hand. |

That last row is the precise defect: **the context is already in the URL and the
destination discards it.** This is the navigation gap, and it is one-directional —
the library carries context to Needs Attention, and Needs Attention cannot carry
it back.

### Smallest recommended UX improvement

Not authorized to implement; recorded as the recommendation Evoni asked for.

**One change, in one component, with no new anything.** Have `DialogueLibrary` seed
its `open` state from the `beat` and `line` parameters already in the URL
(`DialogueLibrary.jsx:233`), so that clicking the `Dialogue Library` tab while a
line is selected lands with that line already open.

- No second picker, chip system, resolver, API or database structure — it reads
  parameters that `choose()` already maintains and `lineKey()` already formats
  (`voiceStudioView.js:30`).
- It makes the existing tab button *into* the missing navigation rather than adding
  a competing affordance.
- It is strictly smaller than the three-file rendering change already on hold, and
  the two are independent: this one moves nobody's chips anywhere.

A second, optional and larger step — a "Who is this?" link on `LineDetail` calling
`choose({ vtab: 'library' })` — would fix discoverability as well as continuity. It
is **not** recommended yet: it adds an affordance, and the retest below will show
whether the tab alone is enough once the tester is told where to look. Deciding
that on evidence is cheaper than deciding it now.

### The targeted retest: eight outstanding observations

One attended session. Six observations, one activation window, no new fixtures, no
new executable, the v5 scripts unchanged.

| Step | Tab | Width | Settles |
|---|---|---|---|
| 1 | Dialogue Library, Guest line (C1) | desktop | **1** resolved chip, **10** take-level chip |
| 2 | Dialogue Library, Lala line (C2) | desktop | **2** ambiguous distinguishable, **6** picker present and options told apart by key and registry |
| 3 | Dialogue Library, Mrs. Dubois line (C3) | desktop | **3** not-found state, and the second take reading *no character recorded* |
| 4 | Dialogue Library, C2 — choose a character, reload, re-read | desktop | **11** approval preserved after disambiguation (cross-check against N1) |
| 5 | Dialogue Library, Mrs. Dubois line | **375px** | **17** chip wrap, **19** picker reachable and tappable at phone width |
| 6 | Needs Attention, beat 8 | **375px** | **18** the long mismatch sentence readable at phone width |

Step 4 is the only one that writes. The write is `associate` / `voiceStudioApi.tie`,
ADMIN-only (`voiceStudioRoutes.js:136`), scoped to a synthetic take, and removed by
part D with everything else.

Also worth recording from the retest, though not one of the nineteen: whether the
tester, following the corrected instructions, finds the Dialogue Library tab
without help. That is the evidence that decides the optional second step above.

### Status

Phase 1B remains **OPEN**. No code was changed, nothing was deployed, no feature
flag was touched, no fixture was created, no worker or provider was called, and no
test was run on the dev box. The corrected package is prepared and awaiting a
separate execution decision.

---

## RUN 4: corrected browser retest, all eight outstanding items settled (2026-12-06)

Evoni's authorization: *"Phase 1B v6: Corrected Browser Retest Authorization."* One
controlled development-only browser retest with the existing v6 package, ten
execution requirements.

### Execution against the ten requirements

| # | Requirement | Done |
|---|---|---|
| 1 | Verify the complete v6 package against its manifest, including the revised `C-browser.md` | yes — five `OK`, archive `665a36d4…` |
| 2 | Confirm ADMIN browser access **before** enabling or creating fixtures | **partially out of order** — see below |
| 3 | Current-session production preflight, fail-closed checks preserved | yes — `401 AUTH_REQUIRED` / `404 VOICE_FROM_FOOTAGE_OFF`, read fresh |
| 4 | Parts A and B only on the verified development instance | yes — `i-016395bb5f7a51a0b`, IMDS-confirmed in both scripts |
| 5 | Keep the synthetic episode while the checklist runs; no premature part D | yes — episode lived from 03:51 to 04:09 |
| 6 | Complete the corrected checks in their intended locations | yes — Needs Attention, Dialogue Library, both at 375px |
| 7 | Record actual observations; infer nothing from component tests or service assertions | yes — every row below is from a capture |
| 8 | Record navigation usability separately | yes — four questions answered below |
| 9 | Part D, then verify restoration, both dev gates, production gates, complete cleanup | yes |
| 10 | Report the revised acceptance matrix including every remaining failure or untested item | this section |

**Requirement 2, stated plainly rather than smoothed over.** The authorization puts
the ADMIN browser confirmation before *enabling* and before *creating fixtures*.
Part A ran first, so the confirmation came after enabling and before fixtures —
half of the condition was met in order, half was not. The cause was mine: the
run instructions bundled the confirmation and part A into one message instead of
gating one on the other. No safety property depended on the order; the record
says what happened.

Two wrong invocations of part B (`FATAL: run from /home/ubuntu/episode-metadata`,
then `FATAL: run with NODE_ENV=production`) were also mine, from not carrying the
full command across from run 3. Both were caught by the script's own guards before
anything was written.

### Part A and part B

Part A completed **03:51:26 UTC**: all pre-change checks passed, production read
AS APPROVED before and after, `dev.env` moved to `45cac2ff…`, dev gate opened to
exactly `401 AUTH_REQUIRED`.

Part B: **24 of 24 passed**, on a third independent fixture set.

```
show     702bdb20-a7a5-44af-91c9-b0e350fb962a
episode  054b32ad-8eeb-4298-a17f-94a9c4221e6a
takes    guest  361c0e4b-121f-435d-865b-226b5570dc48
         lala   425ef9b3-58fa-499a-966c-2b6283402c4e
         dubois 32b070b3-5816-41da-85db-fbf4a46d6b2c
         moved  92ad9742-8401-449f-a2a7-5ae72210b937
```

### Needs Attention — approval triage

| # | Item | Result |
|---|---|---|
| N1 | The approved line | **PASS** — LALA "This is my moment." reads `Approved` |
| N2 | Lines with takes but no approval | **PASS** — GUEST `(1)`, MRS. DUBOIS `(2)` |
| N3 | Prime | **PASS** — `Prime's take`, no take controls |
| N4 | The non-dialogue line | **PASS** — em-dash speaker, `Not spoken` |
| N5 | The broken approval | **PASS** — `Invalid` card, `Lala: "Closet time." (approved at line 1)`, *"The take was tied to another line after it was approved."*, beat card `⚠ 1 to check` |

Recorded as a measurement, not a complaint: with `Everyone` selected and all five
lines of beat 6 visible, **there is no identity information anywhere on this tab** —
no chip, no character name, no hint. That is the baseline the navigation findings
are measured against, and it is exactly what run 3 reported. Run 3's observation
was correct; only its conclusion was wrong.

### Dialogue Library — identity

| # | Item | Result | Observed |
|---|---|---|---|
| 1 | Resolved identity chip | **PASS** | C1 line `Guest (test) · no speech voice set` |
| 2 | Ambiguous distinguishable | **PASS** | C2 line *"More than one character in this show answers to this name. Choose which one."* |
| 3 | Unmatched / not-found | **PASS** | C3 line *"No character in this show answers to this name."* |
| 6 | Candidate picker | **PARTIAL** | picker present and working; see below |
| 7 | Not-found line offers the show's characters | **PASS** | all four, each with key and registry |
| 8 | Independent take identities | **PASS** | four takes, four separate claims |
| 10 | Take-level identity chip | **PASS** | `take: Guest (test)`, `take: Lala (test)`, `take: Guest (test) — Chosen by an admin…`, `take: no character recorded` |
| 11 | Approval preserved after disambiguation | **PASS** | C2 still reads `Approved`, its take chipped `Lala (test)` — the very take part B disambiguated |
| C11 | The moved take claims nothing | **PASS** | `no character recorded`, not a stale character |
| — | Mismatch sentence at take level | **PASS** | *"Guest (test) — Chosen by an admin. The script does not use this character's key. The script says "mrs. dubois"."* |

**Why item 6 is PARTIAL and not PASS.** The check asks for a picker labelled
*Which character* listing exactly the two "lala" characters. That variant renders
only for an unrecorded take on an ambiguous line (`DialogueLibrary.jsx:167`), and
part B deliberately disambiguates the only such take in order to prove item 11.
Beat 8's Lala line ends the run with no take at all, and `IDENTITY_ALREADY_SET`
(B6d) forbids undoing the recorded one. So the two checks are mutually exclusive
in this fixture, and the narrower form was unreachable.

What *was* observed covers the substance of it. The open picker on C3 listed:

```
Guest (test)            · guest      · ZZ Identity Test Registry
Lala (test)             · lala       · ZZ Identity Test Registry
Lala brand voice (test) · lala       · ZZ Identity Test Registry (brands)
Mrs. Dubois (test)      · mrs-dubois · ZZ Identity Test Registry
```

The two characters sharing the key `lala` are told apart **by registry** on screen.
That is the property item 6 exists to protect, and it is now direct browser
evidence rather than an inference from B2b's `options=2`. Only the label is
untested. `Mrs. Dubois (test) · mrs-dubois` against a script saying `mrs. dubois`
also shows the no-slug-coercion rule visibly.

### 375px — a real Android device

| # | Item | Result |
|---|---|---|
| 16 | No horizontal scroll | **PASS** — both tabs |
| 17 | Chips wrap | **PASS** — the identity block stacks, nothing clipped |
| 18 | Long mismatch sentence readable | **PASS** — wraps across three lines, fully legible |
| 19 | Picker reachable and tappable | **PASS** — full-width select, native picker, four options each wrapping to two lines with radio targets |

**One cosmetic defect.** In the mismatch row at phone width the label `take:`
breaks mid-word — `tak` / `e:`. That is `overflow-wrap: anywhere` on
`.vs-ident-who` (`VoiceStudio.css:176`) behaving as written inside a column too
narrow for it. The sentence itself is unaffected, so it fails nothing; filed as a
nit.

### Navigation usability (requirement 8)

Four questions, answered from the browser rather than from the code — though the
code predicted all four.

**Can an ADMIN discover where identity assignment happens without instructions?**
**Not answerable in this session, and recorded as such.** Evoni had read the
investigation before testing, so the question was contaminated before it was
asked; saying otherwise would be inventing evidence. The honest substitute was
measured instead: *does anything in Needs Attention point toward identity or the
Library?* Observed across the beat list, the line list with `Everyone` selected,
and the open two-take panel for Mrs. Dubois: **nothing does.** No label, no link,
no icon, no hint. An ADMIN with two visually identical takes in front of them has
nothing on screen suggesting another tab holds the answer.

**Does switching tabs preserve the intended dialogue context?** **No.** Confirmed
live and matching `VoiceStudio.jsx:101-105` and `DialogueLibrary.jsx:233`: the tab
switch keeps `beat` and `line` in the URL and the Library reads neither, landing
on the unfiltered episode list with every line collapsed.

**Can the ADMIN find and open the correct line?** **Yes, with effort.** The Library
lists lines in script order under beat headings, so a three-line beat is easy. On a
real episode of seventy-plus lines it would not be.

**Is anything misleading or unnecessarily difficult?** One asymmetry, now observed
on screen rather than inferred: **every** line in the Library carries
`Open in Needs Attention →`, and no line in Needs Attention carries anything going
back. The product already knows these two views belong to each other — it just
knows it in one direction.

### Part D: restoration, 04:09 UTC

```
dev.env sha256: 76e3666aa6ea4de7214fc59ca0dbfb472b72a5c9188e8b44f4bac99598de3ec1
          want: 76e3666aa6ea4de7214fc59ca0dbfb472b72a5c9188e8b44f4bac99598de3ec1
VOICE_STUDIO in dev.env: ABSENT (want ABSENT)
dev  voice-studio  gate: 404 VOICE_STUDIO_OFF
dev  voice-footage gate: 404 VOICE_FROM_FOOTAGE_OFF
health: {"status":"healthy", ... "database":"connected"}
pm2: episode-api:online episode-worker:online
prod voice-studio  gate: 401 AUTH_REQUIRED      — ENABLED, as approved
prod voice-footage gate: 404 VOICE_FROM_FOOTAGE_OFF — CLOSED, as approved

left behind: {"marker_shows":0,"episodes":0,"characters":0,"registries":0,"takes":0,"approvals":0,"sources":0}
database now: {"shows":10,"episodes":77,"registry_characters":157,"registries":4,"takes":0,"approvals":0}

RESULT: SYNTHETIC ROWS REMOVED.
RESULT: DEV RESTORED.
```

Identical to the pre-test population. Twenty-two scoped deletions, every one
bounded by the tracked fixture ids, nothing left behind. As in run 3, these are
part D's own readings: the proxy here refuses both domains and this session's AWS
credentials are rejected, so no second channel exists. Their weight comes from
three independent proofs of restoration plus a row census, not a second observer.

### The final Phase 1B acceptance matrix

| Result | Count | Items |
|---|---|---|
| **PASS** | 18 | 1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19 |
| **PARTIAL** | 1 | 6 — substance observed, label variant unreachable in this fixture |
| **FAIL** | 0 | — |
| **NOT TESTED** | 0 | — |

Plus N1–N5 PASS for approval triage, and 24/24 at the service layer on three
independent fixture sets.

Every one of run 3's four WRONG TAB items now passes on direct browser evidence.
All four previously NOT TESTED items now pass. Nothing was inferred from the
service assertions or from the 17 existing component tests.

### Recommendation

**Identity acceptance: recommend ACCEPT.** The Voice Identity Phase 1B feature
does what it was specified to do, and the browser now says so. Line-level and
take-level identity are separate and separately displayed; resolved, ambiguous and
not-found all render accurately; an unresolved take claims nothing; the picker
offers the right characters and tells same-key characters apart by registry; the
mismatch acknowledgement, the invalid state and approval preservation all survive
contact with a real browser on a real phone. The one PARTIAL is a fixture
limitation, not a product gap, and the single cosmetic defect is a word-break.

**Navigation improvements: separate, optional, and not a condition of acceptance.**
Two findings, neither affecting correctness:

1. No per-line route from Needs Attention to the Library, and nothing there naming
   identity at all.
2. The tab switch discards `beat` and `line`, which the URL is already carrying.

The smallest fix for the second is to seed `DialogueLibrary`'s `open` state from
those parameters — one component, no new picker, chip, resolver, API or table.
The first would need an affordance in `LineDetail`, which is a larger decision and
is **not** recommended on this evidence: run 4 could not test discoverability
honestly, so there is no measurement to justify it yet.

These are UX improvements to a feature that works, not repairs to one that does
not. Recommending them as a condition of accepting Phase 1B would conflate the two.

### Status

Phase 1B browser acceptance is **complete**. The acceptance decision is Evoni's.
No production writes, no production configuration change, no deployment, no code
change, no new component, no worker, no ElevenLabs, no AI Gateway, no Voice From
Footage, no further attempt. Dev restored byte-for-byte with zero synthetic rows
remaining.

---

## ACCEPTED: Voice Identity Phase 1B, with one documented test limitation (2026-12-06)

Evoni's decision: *"Official Voice Identity Phase 1B Acceptance."* Phase 1B is
**ACCEPTED WITH ONE DOCUMENTED TEST LIMITATION**, on the final report at
`6654abc1c`. The identity acceptance workstream is **CLOSED**. The broad
investigation is not to be reopened and the tests are not to be repeated without
a new reason.

### The final matrix, exactly as measured

| Result | Count |
|---|---|
| **PASS** | **18** |
| **PARTIAL** | **1** |
| **FAIL** | **0** |
| **NOT TESTED** | **0** |

Service layer: **24/24**, on three independent fixture sets (runs 2, 3 and 4).
Development restoration and synthetic-data cleanup: **complete**.

**Item 6 remains PARTIAL and is not to be reclassified as a full pass.** The
reason, preserved verbatim from `6654abc1c`:

> The check asks for a picker labelled *Which character* listing exactly the two
> "lala" characters. That variant renders only for an unrecorded take on an
> ambiguous line (`DialogueLibrary.jsx:167`), and part B deliberately
> disambiguates the only such take in order to prove item 11. Beat 8's Lala line
> ends the run with no take at all, and `IDENTITY_ALREADY_SET` (B6d) forbids
> undoing the recorded one. So the two checks are mutually exclusive in this
> fixture, and the narrower form was unreachable.

What was observed instead — the two same-key characters told apart by registry in
the open picker — covers the property item 6 exists to protect, but it is **not**
the labelled-variant check and must never be recorded as though it were. Proving
the narrower form would need a fixture carrying an ambiguous line whose take is
left unrecorded, which this package deliberately does not build.

### Production operating state: unchanged

| Gate | State | Last measured |
|---|---|---|
| Voice Studio | **ON**, ADMIN-only | `401 AUTH_REQUIRED`, part D, 04:09 UTC 2026-12-06 |
| Voice From Footage | **OFF** | `404 VOICE_FROM_FOOTAGE_OFF`, same reading |

No application change, deployment, feature-flag change, worker or provider call is
authorized by this acceptance.

### Backlog: Needs Attention → Dialogue Library context preservation

Recorded as a **separate, non-blocking UX improvement**. Not a defect, not a
condition of acceptance, not scheduled.

**What it is.** `choose()` (`VoiceStudio.jsx:101-105`) merges URL parameters, so
switching to the Dialogue Library keeps `beat` and `line` in the URL. The Library
reads neither: its `open` state is `useState(null)` (`DialogueLibrary.jsx:233`) and
its filters start at `all`/`all`/`''`. The tab switch therefore lands on the full,
unfiltered, all-collapsed episode list. Observed live in run 4.

**The preferred shape, per Evoni's instruction.** Reuse the existing `beat` and
`line` URL parameters and the existing Dialogue Library state: seed `open` from
those parameters, using the `lineKey()` already defined at
`voiceStudioView.js:30`. One component.

**Explicitly out of scope for it.** Do not duplicate the character picker, the
chip components, the identity resolver or the recording workflow. No new API, no
new table. The three-file `LineDetail` rendering change proposed at `cc6597308`
stays on hold and is a separate decision; nothing here depends on it.

A second, related observation is recorded but **not** recommended: nothing in
Needs Attention names identity or points to the Library, and every Library line
carries `Open in Needs Attention →` while nothing goes the other way. Run 4 could
not test discoverability honestly — Evoni had read the investigation first — so
there is no measurement to justify an affordance, and none should be added on a
guess.

### Remaining dependencies for the next Voice Studio production milestone

Phase 1B proved **who a take belongs to**. It proved nothing about **audio**.
Everything below is outstanding, listed so the next milestone starts from what is
true rather than from what feels done.

**1. No audio has ever been exercised, at any point in this effort.** Every take
in every run was a JSON stub; `B8` confirms 0 of 4 objects reached S3, and part C
forbids pressing play. Untested end to end: microphone capture, media upload,
S3 writes, trim and level, playback, duration and waveform handling. The first
real recording will be the first time any of it runs.

**2. Production holds no recordings at all, on either path.** Established at
`bec90ef07`: both the Voice Studio tables and the legacy Script-tab clip tables
contain zero records, RLS-unfiltered. The consequence is worth stating plainly,
because it is a present fact about production and not a prediction:

- `useApprovedTakes.js:44` asks `voiceStudioMode()`. Production answers **on**, so
  the Teleprompter takes the Voice Studio path and uses `studioVoice(playable)`.
- With zero approved takes, every line falls to `SILENT.none` —
  *"No approved take for this line, so it stays silent."*
- `EpisodeScriptTab.jsx:1501` loads the legacy clips **only** when the mode is
  `off`, so the old Script-tab path is dormant in production too.

So the production Teleprompter plays no voice today. **This is not a regression**
— there was never any audio in either table to lose — but it does mean the next
milestone's real content is *getting the first approved recording into
production*, and that single act is what will first exercise every item in (1).

**3. Identity is not voice readiness.** Every test character reported
`voice_configured: false`, and the UI said so on every chip. Whether the real
LalaVerse characters have speech voices configured is unverified and is a
precondition for anything that speaks.

**4. `/playable` is ADMIN-only** (`voiceStudioRoutes.js:106`, since 2026-11-16).
Fine for a solo operator. A dependency the moment anyone who is not an ADMIN is
meant to hear a Teleprompter.

**5. No provider has been called.** ElevenLabs and the AI Gateway were never
contacted in any run, so there is no measured cost exposure for voice and the
budget gate in `aiCostTracker.js` has never seen voice traffic.

**6. Voice From Footage is closed and untested**, by instruction, in every run.

**7. The legacy import path (`voiceStudioRoutes.js:173`) is untested.** Its purpose
is migrating old Script-tab clips; production has none, so it may be dead weight
rather than a dependency. Worth a decision, not work.

**8. The item 6 fixture limitation** carries forward: proving the *Which character*
picker label needs a fixture with an ambiguous line whose take stays unrecorded.

### Status

**Voice Identity Phase 1B: ACCEPTED WITH ONE DOCUMENTED TEST LIMITATION.**
Identity acceptance workstream **CLOSED**. Dev restored byte-for-byte, zero
synthetic rows remaining, production unchanged at Voice Studio ON / Voice From
Footage OFF.

---

## PHASE 1C: audio readiness investigation, read-only (2026-12-06)

Evoni's authorization: *"Voice Identity Closed; Begin Phase 1C Audio Readiness
Investigation."* Bounded, read-only. No recording, upload, worker, provider, code
change, deployment or configuration change. The question is whether the existing
Voice Studio is ready for one safely isolated real-audio development test.

### 1. The existing audio flow, with code references

**Nine steps, one request each, no background work anywhere.**

| # | Step | Code |
|---|---|---|
| 1 | ADMIN presses Record | `LineDetail.jsx:216-221` → `useVoiceRecorder.js` (`start`/`stop`/`discard`) |
| 1b | Microphone opened on press, released on stop | `useVoiceRecorder.js:1-8`, `stopTracks` at `:13` |
| 1c | Container chosen from what the browser supports | `voiceClipsApi.js:23` `VOICE_TYPES = ['audio/mp4','audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus']`, picked at `:24` |
| 2 | Three calls in order, each once | `LineDetail.jsx:152` `saveTake` → `useTakeSave` → `uploadSource` → `createTake` → `associate` |
| 2b | Upload request | `voiceStudioApi.js:53-60`, `POST /sources`, `FormData` field `audio`, `timeout: 0`, `keepSession: true` |
| 3 | Server accepts the file | `voiceStudioRoutes.js:110`, `multer` disk storage at `:58-68` |
| 3b | Extension allow-list | `voiceStudioService.js:61` `AUDIO_EXTS = ['.webm','.ogg','.oga','.opus','.m4a','.mp4','.mp3','.wav','.aac']` |
| 3c | Size cap | `voiceStudioRoutes.js:48` `VOICE_SOURCE_MAX_MB`, default **50 MB**; over it → 413 |
| 4 | Validation by **ffprobe** | `voiceStudioService.js:322` → `defaultMedia().probe` at `:96-99`; rejects `UNREADABLE`, `NO_AUDIO`, `NO_DURATION`, `TOO_LONG` |
| 5 | Content hash and key | `:330` sha256 of the file; `:331` key = `episodes/<episodeId>/voice/sources/<sha256><ext>` |
| 5b | Deduplication | `:333` same key → returns the existing row, **uploads nothing** (HTTP 200 rather than 201) |
| 6 | S3 write | `:337` `media().upload` → `rawClipMedia.uploadFile`, bucket from `assetBucket.js:14` |
| 7 | Rows | `voice_source_assets` at `:338-344`; then candidate (`createCandidate` `:457`) and revision 1 (`:450`) |
| 8 | Trim and level | `LineDetail.jsx:52-76` form → `reviseCandidate` `:472`; validated at `:441-444` |
| 9 | Association and identity | `POST /candidates/:id/associate` (`voiceStudioRoutes.js:136`) — the same call Phase 1B proved |
| 10 | Approval | `POST /candidates/:id/approve` (`:151`), sends `revisionId`, `scriptRevision`, `expectedApprovalId` (`LineDetail.jsx:183`) |
| 11 | Teleprompter selection | `useApprovedTakes.js:44` asks `voiceStudioMode()`; on → `voiceStudioApi.playable` → `studioVoice` (`teleprompterVoiceStudio.js:36`) |
| 12 | Playback | `useLineVoice.js:23-24` seeks to `in_ms`, stops at `out_ms` (`:72`) |

**Three findings from the map that change what a test must assume.**

**(a) There is no audio processing anywhere.** No ffmpeg render, no derived
file, no job. `playableApprovals` serves `audio_url = sourceUrl(take.s3_key)`
(`voiceStudioService.js:924`) — the **original uploaded file**. Trim is metadata
the player applies by seeking. One consequence: **no worker and no queue is
involved in any audio step**. The only voice worker in the tree is
`voiceFootageWorker.js`, which is Voice From Footage and out of scope.

**(b) Playback URLs are public and never expire.** `rawClipMedia.js:65`:

```js
const publicUrl = (key) => `https://${BUCKET}.s3.${REGION}.amazonaws.com/${key}`;
```

No pre-signing, no expiry, no auth on the object itself. The *list* of approved
takes is ADMIN-only (`/playable`, `voiceStudioRoutes.js:106`), but the audio each
entry points at is served directly by S3 under whatever that bucket's policy is.
So Evoni's error case "expired URLs" does not exist in this design, and the real
question in its place is **what the bucket's public-access policy is** — which is
infrastructure, not code, and must be read rather than assumed.

**(c) "Trim and level" trims but does not level.** `gain_db`, `fade_in_ms`,
`fade_out_ms` and `normalise` are collected (`LineDetail.jsx:70-73`), validated
(`voiceStudioService.js:441-444`), stored on the revision (`:450`) and included in
the settings hash (`:303`) — but nothing in the playback path reads them.
`useLineVoice.js` honours `in_ms` and `out_ms` only; a search of `frontend/src`
finds no `GainNode`, no `audio.volume` and no other consumer of `gain_db` outside
the Episode Editor, which is a different system. Recorded as an open question for
acceptance criteria, not as a Phase 1C blocker: a one-line test does not need
level.

### 2. Verified dependencies, and the isolation blockers

**What is settled from the code:**

| Dependency | Status |
|---|---|
| Worker | **Not needed.** No voice-studio step enqueues anything |
| Paid provider | **Not needed.** No ElevenLabs, no AI Gateway, no `aiCostTracker` call on any audio path |
| Database structures | **All exist.** Phase 1B exercised every table involved |
| ADMIN gating | **Already enforced** on every endpoint (`voiceStudioRoutes.js:50`) |
| Feature flags | Only `VOICE_STUDIO`. Teleprompter playback needs **no additional flag or service** — `useApprovedTakes.js:44` reads the same gate |

**Three things that must be MEASURED on the dev box before any test is proposed
for execution. None can be answered from this session, and none should be
guessed.**

**Blocker 1 — the bucket. This is the isolation question, and the code cannot
answer it.** `assetBucket.js:14`:

```js
const ASSET_BUCKET = process.env.AWS_S3_BUCKET || process.env.S3_PRIMARY_BUCKET || process.env.S3_ASSET_BUCKET || null;
```

The bucket is **whatever dev's environment says it is**. There is no separate dev
bucket in code, no prefix separating environments, and no guard that would stop a
dev write landing in a production bucket if both environments name the same one.
Until the two values are read and compared, "development uploads cannot
contaminate production assets" is **unverified**, and unverified is not confirmed.

What limits the damage even in the worst case, and what does not:

- Keys are `episodes/<episodeId>/voice/sources/<sha256><ext>`. A synthetic episode
  has a UUID no production episode has, so a dev write **cannot overwrite** a
  production object. Collision would need the same episode id *and* the same file
  bytes.
- But it would still **place objects in a production bucket**, and
  `voiceStudioService.js:347` is explicit that **sources are never deleted** —
  the code says so in a comment about orphaned keys. Nothing in part D removes S3
  objects; run 4's cleanup deleted rows only, and `B8` passed precisely because no
  object was ever sent.

So the realistic risk is not corruption. It is **permanent litter in a production
bucket that this project's own rules make gated to remove** (deleting S3 objects
needs Evoni's explicit yes per CLAUDE.md). That is the thing to settle first.

**Blocker 2 — ffprobe on the dev box.** `voiceStudioService.js:95` resolves
`FFPROBE_PATH || 'ffprobe'`. Every upload calls it (`:322`) and a failure is a
flat `400 UNREADABLE`. Whether the binary exists on `i-016395bb5f7a51a0b` is
unknown here. If it is absent, no real-audio test can pass and the symptom will
look like a rejected file rather than a missing tool.

**Blocker 3 — S3 write permission from dev.** The dev box's instance role may or
may not allow `PutObject` on the bucket it names. Unknown from here, and a failure
would surface only after a recording has already been made.

These three are read-only checks. They need no flag change and no fixtures.

### 3. The minimal end-to-end development test, proposed

Not authorized to run. Proposed for a separate decision, and **only** if all three
blockers clear.

Shape: **one line, one recording, a few seconds, one episode.** It reuses the
existing package's parts A and D unchanged and the existing ADMIN browser
workflow. It adds no recorder, no pipeline, no bucket, no table, no approval
mechanism.

| Step | What | Who |
|---|---|---|
| 0 | Read the three blockers (bucket both sides, `ffprobe -version`, a dry S3 permission check) | script, read-only |
| 1 | Part A unchanged — production preflight, dev flag on | existing `A-enable.sh` |
| 2 | Part B unchanged — synthetic show, episode, characters | existing `B-fixtures.js` |
| 3 | In the browser, on the synthetic episode's Guest line: **Record ~3 seconds, Stop, Save take** | Evoni, ADMIN |
| 4 | Audition it — the first time audio has ever played in this effort | Evoni |
| 5 | Optionally set a trim and save it (exercises `reviseCandidate`) | Evoni |
| 6 | Confirm the character on the take in the Dialogue Library | Evoni |
| 7 | Approve the take | Evoni |
| 8 | Open the Teleprompter on that episode and confirm the line speaks | Evoni |
| 9 | Part D, plus the S3 object question below | existing `D-cleanup.sh` + a decision |

Everything in steps 3–8 is the existing ADMIN workflow. No new UI is needed.

### 4. Cleanup and rollback

**Rows and configuration: already solved.** `D-cleanup.sh` and `D-rows.js` restore
`dev.env` to its baseline hash, close both dev gates, and remove every synthetic
row scoped to the tracked ids. Proven four times.

**S3 objects: not solved, and this needs a decision before the test, not after.**

- Part D deletes **no** S3 objects. It never had to: `B8` proved 0 objects were
  ever sent.
- A real recording puts **one object** in the bucket at
  `episodes/<synthetic-uuid>/voice/sources/<sha256>.webm`.
- `voiceStudioService.js:347` states sources are never deleted; there is no
  delete path in the service for a source asset.
- Removing it afterwards is an S3 object deletion, which CLAUDE.md gates behind
  Evoni's explicit yes for that one action.

Three honest options, for Evoni to choose between rather than for me to pick:

1. **Leave it.** One small object under a synthetic episode id, in a bucket that
   is confirmed to be development-only. Cleanest if blocker 1 clears in dev's
   favour; unacceptable if it does not.
2. **Delete it, with a named, pre-agreed command.** The key is known in advance in
   shape and exactly after step 3, so the gate can be satisfied properly: command,
   target, what is lost, how to undo (nothing — it is a three-second test
   recording), explicit yes.
3. **Do not run the test** until a development bucket exists. Rejected unless
   blocker 1 fails, because it would mean creating infrastructure, which this
   authorization forbids.

**Rollback if anything fails mid-test:** identical to runs 1–4. Part D is run
whatever happens; it is idempotent and has been exercised against both a populated
and an empty fixture set.

### 5. Proposed acceptance criteria

| Area | Criterion |
|---|---|
| **Recording** | The microphone opens on Record and is released on Stop (`useVoiceRecorder` `stopTracks`); elapsed time counts; the take is reviewable before saving; Discard leaves nothing behind |
| **Storage** | One object at `episodes/<episodeId>/voice/sources/<sha256><ext>`; a `voice_source_assets` row whose `sha256`, `file_size_bytes`, `duration_ms`, `sample_rate` and `channels` all come from ffprobe and are non-null; re-uploading the same bytes returns **200 with `existed: true`** and writes no second object |
| **Isolation** | The object is in the bucket dev names, and that bucket is confirmed not to be production's; no production key is touched |
| **Playback** | The take auditions in Voice Studio; it plays from `in_ms` and stops at `out_ms`; a saved trim changes both audibly |
| **Character association** | The take carries its registry character exactly as Phase 1B proved, now on a take with real audio; the chip reads the character's display name |
| **Approval** | Approving sets state `current`; the approval survives the identity being recorded (the Phase 1B property, re-confirmed with audio); a new trim after approval makes it `outdated_take` as `STATE_INFO` promises |
| **Teleprompter selection** | With Voice Studio on and one approved take, the Teleprompter plays that line and **only** that line; every other line reports `SILENT.none`; the `held`/`stale` paths still fail closed |
| **Errors** | A non-audio file → `400 UNREADABLE`; a silent file → `NO_AUDIO`; over 50 MB → `413`; over `MAX_SECONDS` → `TOO_LONG`; a failed upload leaves no row; an unreachable `/playable` leaves the Teleprompter silent with a reason, never falling back to old clips |

**Out of scope by instruction and confirmed absent from every path above:**
ElevenLabs speech-to-speech, the AI Gateway, Voice From Footage.

**Not an acceptance criterion, recorded as an open question:** whether `gain_db`,
the fades and `normalise` should be applied at playback. They are stored and
never read. A one-line test does not settle it and should not pretend to.

### Status

Phase 1C investigation **complete and read-only**. Nothing was recorded,
uploaded, started, called, changed or deployed. The existing Voice Studio needs
**no worker, no provider, no new flag, no new table and no new component** for a
real-audio test. Readiness turns on three unmeasured facts — the bucket, ffprobe
and S3 write permission — and on one decision Evoni has not yet been asked to
make, about the single S3 object a real recording will leave behind.

---

## PHASE 1C INFRASTRUCTURE VERIFICATION: items 8-10 settled, 1-7 pending measurement (2026-12-06)

Evoni's authorization: *"Phase 1C Readiness: Approve Infrastructure Verification
Only."* Cleanup policy chosen: **option 2** — delete only the exact, identified
development test object after successful acceptance testing. A preference, not an
authorization to upload or delete.

Items 8, 9 and 10 are code questions and are answered here. Items 1-7 are
measurements that cannot be taken from this session (the agent proxy refuses both
domains; this session's AWS credentials are rejected with `InvalidClientTokenId`)
and are prepared as read-only commands for Evoni to run.

### Item 8 — does part D handle records made by the real browser recorder?

**Yes, and by design rather than by luck.** Part D's row cleanup is
**discovery-based, not fixture-id-based**:

```
D-rows.js:86   SELECT id, slug, name FROM shows WHERE slug = :s     -- the marker slug
D-rows.js:100  SELECT id FROM episodes WHERE show_id = :s
D-rows.js:101  SELECT id FROM character_registries WHERE show_id = :s
D-rows.js:103  SELECT id FROM registry_characters WHERE registry_id IN (:r)
```

It then deletes every voice row scoped by the **discovered** episode ids, not by
anything `ids.json` recorded:

```
D-rows.js:122  DELETE FROM line_voice_approvals            WHERE episode_id IN (:e)
D-rows.js:123  DELETE FROM line_voice_candidate_revisions  WHERE candidate_id IN (SELECT id FROM line_voice_candidates WHERE episode_id IN (:e))
D-rows.js:125  DELETE FROM line_voice_associations         WHERE episode_id IN (:e)
D-rows.js:126  DELETE FROM line_voice_candidates           WHERE episode_id IN (:e)
D-rows.js:127  DELETE FROM voice_source_assets             WHERE episode_id IN (:e)
```

A recording made in the browser on the synthetic episode writes to exactly those
five tables, all carrying that `episode_id`. So it is discovered and removed even
though part B never knew it would exist. The `left behind` census (`:149-157`)
re-counts the same five by the same scope, so a browser-created row that escaped
would be reported rather than silently missed.

**One caveat, and it is the operator's to respect, not the script's:** this holds
only for a recording made on the **synthetic** episode. A recording made on a real
dev episode is outside the marker-slug scope, would not be discovered, and would
not be cleaned up. Run 3 already showed this is an easy mistake — Evoni opened a
real dev episode by id that time. The retest instructions must name the synthetic
episode id explicitly and say why.

### Item 8b — the ordering defect that would break option 2

**Part D destroys the only record of the S3 key before anyone can read it.**

`voice_source_assets.s3_key` is the single place the object's key is stored.
Part D deletes those rows at `D-rows.js:127` and **never prints them**: the
`before` census at `:111-115` counts sources (`AS sources`) but selects no key,
and nothing else in the script reads `s3_key`.

So in the order currently proposed — record, test, part D, then clean up the
object — the key is gone by the time it is needed, and what remains in the bucket
is an orphan identifiable only by guessing at a prefix. **That is precisely the
wildcard-shaped deletion Evoni's item 9 forbids.**

The fix is read-only and needs no change to any authorized file: **capture the key
before part D runs.** The procedure in item 9 does this.

### Item 9 — proposed exact-key cleanup procedure

Five steps. No wildcard, no prefix deletion, no bucket-wide operation, and a
destination check that fails closed.

**Step 1 — capture, while the rows still exist (read-only).**

```sql
SELECT id, episode_id, s3_key, sha256, file_size_bytes, duration_ms, content_type
FROM voice_source_assets
WHERE episode_id = '<SYNTHETIC_EPISODE_ID>';
```

Expect exactly one row for a one-recording test. Record `s3_key` and `sha256`
verbatim. **If this returns zero rows, or more than one, stop** — the test did not
do what was expected and nothing should be deleted.

**Step 2 — verify the object's identity against the row, before part D
(read-only).**

```bash
aws s3api head-object --bucket "$DEV_BUCKET" --key "<S3_KEY>"
```

`ContentLength` must equal `file_size_bytes` and `ContentType` must equal
`content_type`. The key already contains the sha256, so a key that matches the
row's `sha256` and a size that matches its `file_size_bytes` is the object that
test created, not another.

**Step 3 — part D as normal.** Rows go, including the source row. The key is
already in hand from step 1.

**Step 4 — confirm the destination is not production.** The deletion command must
name `$DEV_BUCKET` as measured in item 1, and that value must have been shown to
differ from the production bucket measured in item 2. If items 1 and 2 returned
the **same** bucket, step 5 does not run at all and the object is reported as
left behind for a separate decision.

**Step 5 — one object, named in full, under the standing gate.**

```bash
aws s3api delete-object --bucket "<DEV_BUCKET_LITERAL>" --key "<S3_KEY_LITERAL>"
```

Both values written literally, neither interpolated from a variable at the moment
of the call. No `--recursive`, no `s3 rm` with a prefix, no `--include/--exclude`.
This is an irreversible deletion, so under CLAUDE.md it needs Evoni's explicit yes
in that session for that one command, with the key named — which is why step 1
must come first.

**Step 6 — verify removal (read-only).**

```bash
aws s3api head-object --bucket "<DEV_BUCKET_LITERAL>" --key "<S3_KEY_LITERAL>"
```

Expect `404 Not Found`.

### Item 10 — does deleting conflict with the retention rule?

**No, and the distinction is worth stating precisely because the rule is real.**

The rule appears three times in the service
(`voiceStudioService.js:347`, `:361`, `:404`) and says sources are *never replaced
or deleted*. Reading what it protects:

- Sources are **content-addressed** (`:331`, key = sha256) and **shared**: the same
  bytes uploaded twice for one episode is one source (`:333-334`, returns
  `existed: true`).
- Takes, revisions and approvals all point at a source. Deleting one while
  anything references it would break playback for an approval that is still in
  force.
- The rule is therefore an **application data-integrity invariant**: the service
  must not delete a source out from under its own references. It is not an
  archival or compliance retention policy, and nothing in the code expresses a
  duration, a lifecycle or an audit requirement.

Test-data cleanup is outside that invariant entirely:

| | Production retention | Test cleanup |
|---|---|---|
| Who deletes | the application — **never** | an operator, once, by hand |
| What references it | live takes and approvals | nothing — part D removed every row first |
| Episode | a real episode | a synthetic episode that no longer exists |
| Scope | n/a | one key, named in full |

By the time step 5 runs, no row references the object, the episode is gone, and
the application has no path that could reach it. Removing it restores the bucket
to its pre-test state; leaving it would create exactly the orphan the service's
own error branch at `:347` describes as undesirable. **Deleting a test object
honours the rule's purpose rather than breaking it.**

### Items 1-7 — prepared, not yet measured

Cannot be taken from this session. Prepared as read-only commands; results to be
filed when Evoni runs them. The three that decide GO/NO-GO are the bucket
comparison (1-3), ffprobe (5), and the public-access finding (6-7).

Item 6 carries a question beyond readiness: if `publicUrl`
(`rawClipMedia.js:65`) is genuinely fetchable without credentials, then **every
voice recording is readable by anyone holding the URL**, and that is a privacy
property of the existing production configuration, not something Phase 1C would
introduce. If it is *not* fetchable, then playback cannot work as written and
that is a functional blocker. Both answers matter; they are measured the same way.

### GO/NO-GO

**NO-GO at present, on insufficient evidence rather than on a fault.** Nothing
found in items 8-10 argues against a real-audio test; the row cleanup is sound and
the retention rule does not obstruct it. But four facts remain unmeasured — the
dev bucket, the production bucket, ffprobe, and whether a stored object is
retrievable without credentials — and a GO given before they are read would be a
guess wearing a recommendation's clothes.

The recommendation becomes **GO** when all of the following hold, and not
otherwise:

1. The dev bucket and the production bucket are **different names**.
2. `ffprobe -version` runs on `i-016395bb5f7a51a0b`.
3. An existing object in the dev bucket is either retrievable unsigned (playback
   works, and the privacy consequence is accepted and recorded) or the finding is
   escalated as a functional blocker before any recording is made.
4. The exact-key cleanup procedure above is accepted, **including** that step 1
   runs before part D.

If the two buckets turn out to be the **same**, the recommendation stays NO-GO
regardless of the other three, and the next decision is Evoni's: a dev bucket is
new infrastructure, which this authorization forbids.

### Status

Read-only. No upload, recording, deletion or configuration change. Voice Studio
ADMIN-only, Voice Identity acceptance, and production flags (Voice Studio ON,
Voice From Footage OFF) all preserved and untouched. Phase 1C is not running and
will not run until the infrastructure and cleanup plan has been reviewed.

---

## PHASE 1C MEASUREMENTS: dev has no bucket, no ffprobe, and production's bucket is named "-dev" (2026-12-06)

Read-only. Blocks 1 and 2 run; blocks 4-7 not yet, because there is no dev bucket
to inspect.

### What was measured

**Development instance** (`i-016395bb5f7a51a0b`), config
`/home/ubuntu/.config/episode-dev/dev.env`:

```
AWS_S3_BUCKET          <unset>
S3_PRIMARY_BUCKET      <unset>
S3_ASSET_BUCKET        <unset>
AWS_REGION             us-east-1
FFPROBE_PATH           <unset>
VOICE_SOURCE_MAX_MB    <unset>
DEV_BUCKET=<NONE>
ffprobe: not on PATH, not in /usr/bin, /usr/local/bin or /snap/bin
```

**Production instance** (`ip-172-31-26-1`), read-only:

```
PROD_BUCKET=episode-metadata-storage-dev
PROD_REGION=us-east-1
```

A first attempt at block 1 ran in a shell where `~` was not `/home/ubuntu`;
`readlink` returned empty and every `grep` was handed an empty filename. Nothing
was measured by it and it is recorded only so the empty output above is not
mistaken for that run. The reading above is from the corrected block, run as
`ubuntu` with absolute paths.

### Finding 1 — development has no S3 bucket at all

`assetBucket.js:14` reads three variables in order and defaults to `null`. All
three are unset on dev, and `ecosystem.dev.config.js:27-29` passes them through as
empty strings rather than supplying a value, so `ASSET_BUCKET` is `null` and
`requireAssetBucket()` (`:19-24`) throws a **503, "No S3 bucket is set on the
server (S3_PRIMARY_BUCKET)"**.

A real recording on dev today cannot be stored. The upload would fail after the
microphone work was done.

### Finding 2 — ffprobe is not installed on the development instance

`voiceStudioService.js:95` resolves `FFPROBE_PATH || 'ffprobe'`; `FFPROBE_PATH` is
unset and no binary exists in any usual location. Every upload calls it at `:322`
and a failure becomes a flat `400 UNREADABLE`, *"That file is not audio we can
read"* — a message that blames the file for a missing tool.

Independently of Voice Studio, `rawClipMedia.js:40-41` needs `ffmpeg` and
`ffprobe` for raw clips and green removal, so this box cannot do that work either.

### Finding 3 — the production bucket is named `episode-metadata-storage-dev`

This is the finding that outlasts Phase 1C, and it is a hazard rather than a
readiness item.

The bucket that production writes to carries a **`-dev` suffix**. It is the same
trap already documented for the database in `CLAUDE.md`, where the canon RDS
instance is misleadingly named `episode-control-dev`. The pattern has now appeared
twice in this project's infrastructure:

| Resource | Name | What it actually is |
|---|---|---|
| RDS instance | `episode-control-dev` | **production** database |
| S3 bucket | `episode-metadata-storage-dev` | **production** asset storage |

The practical danger is specific. Development currently names no bucket. The
obvious way to "fix" that is to look at what buckets exist and pick the one whose
name says dev — which would point **development writes at production storage**.
Every safeguard built across Phase 1B guards the database and the feature flags;
none of them would catch this, because `assetBucket.js` has no notion of
environment and `createSource` has no destination check.

Recorded so that whoever sets dev's bucket, whenever that happens, is warned
before they choose.

### The comparison (item 3)

Dev and production do **not** name the same bucket — but only because dev names
none. There is no separate development bucket in existence. So the isolation
question is not "are they different" but "**where would a development recording
go, and does that place exist?**" Today the answer is nowhere.

Three ways forward, all Evoni's to choose and none authorized:

1. **Point dev at `episode-metadata-storage-dev`.** Rejected on its face: that is
   writing development test audio into production storage, which is the exact
   contamination this phase exists to prevent.
2. **Create a development bucket.** New infrastructure, which this authorization
   forbids. It is the clean answer and needs its own decision.
3. **Do not run a real-audio test on dev yet.** No cost, no risk, nothing gained.

### GO/NO-GO

**NO-GO, now on measured fault rather than on missing evidence.** Two hard
blockers, both on the development instance:

1. No S3 bucket is configured — a recording cannot be stored (503).
2. ffprobe is absent — a recording could not be validated even if storage existed.

Both have clean remedies, and both are changes this authorization does not cover:
installing `ffmpeg` on the dev box, and deciding where development audio should
live. Neither should be done on my initiative.

Items 4 and 7 (dev IAM, unsigned retrieval from dev) are **not measurable** until
a dev bucket exists. Items 5, 6 and 7 against the production bucket remain
worth measuring read-only, and for a reason independent of Phase 1C: production
Voice Studio is ON, so if Evoni ever records in production the audio lands in
`episode-metadata-storage-dev` and is served from an unsigned
`publicUrl` (`rawClipMedia.js:65`). Whether that URL is anonymously fetchable is a
live privacy question about the current production configuration, not a
hypothetical about a test.

### Status

Read-only throughout. No upload, recording, deletion, restart, IAM change,
configuration change or paid call. Voice Studio ADMIN-only, Voice Identity
acceptance and the production flags (Voice Studio ON, Voice From Footage OFF) are
untouched. Phase 1C is not running.

---

## PRODUCTION STORAGE: the bucket named "-dev", and a correction to my own probe design (2026-12-06)

Evoni's authorization: *"Phase 1C: Production Audio Privacy Investigation."*
Narrowly scoped, read-only, production read-only path only.

### Recorded explicitly, as instructed

> **`episode-metadata-storage-dev` is PRODUCTION STORAGE.**
> Despite the `-dev` suffix, this bucket is what the production API writes every
> asset to. It must **never** be selected as a development upload destination.
> It is the second resource in this project whose name says dev and whose
> contents are production, after the RDS instance `episode-control-dev`
> (`CLAUDE.md`). Anyone configuring a development bucket must not choose by name.

### Item 7 — my nonexistent-key probe does not establish what I claimed

Evoni asked whether a nonexistent-key response can establish anything beyond
endpoint reachability. Checked properly, **it cannot**, and the block 7 I proposed
at `2634516ea` rested on a false premise. Stating the error rather than quietly
replacing it:

I claimed a public bucket answers `404 NoSuchKey` to a missing key while a private
one answers `403 AccessDenied`. The real rule is that S3 returns 403 instead of
404 for a missing object when the caller lacks **`s3:ListBucket`** — and a typical
public-read policy grants `s3:GetObject` on `arn:…:*/*` and **not** `ListBucket`.
So a bucket that serves every object to the world anonymously still answers
**403** to a missing key, exactly as a fully private bucket does.

What the probe can therefore establish:

| Response | What it means |
|---|---|
| `404` | anonymous **ListBucket** is granted — a worse exposure than the one being tested |
| `403` | **ambiguous**: either fully private, or public-read without ListBucket |
| timeout / DNS failure | endpoint unreachable |

Since 403 is the expected answer in both the safe and the unsafe case, the probe
answers nothing about anonymous `GetObject`. It is withdrawn as evidence. The
authoritative answer comes from reading the configuration — Block Public Access,
the bucket policy, Object Ownership — which is deterministic, read-only, and does
not touch an object at all.

### Item 4 and 5 — there is no CloudFront, and the URL cannot be ADMIN-scoped

No CloudFront, CDN domain, origin access identity or signing exists on the voice
path. Searched: no `cloudfront`, `CDN_` or `cdnDomain` anywhere in `src/` or
`.env.example`. `S3Service.js:70-71` does have a `getSignedUrl` capability, but
nothing on the voice path uses it — `voiceStudioService.js:998` resolves
`sourceUrl` to `media().url`, which is `rawClipMedia.publicUrl`
(`rawClipMedia.js:65`), an unsigned

```
https://<bucket>.s3.<region>.amazonaws.com/<key>
```

**This produces a structural result that no bucket configuration can fix.** The
audio is fetched by the browser's own `<audio>` element
(`useLineVoice.js`), which sends the application's session to
`primepisodes.com` and **no AWS credentials at all** to `s3.amazonaws.com`. Every
retrieval of a voice object is therefore an **anonymous** request, whether the
person driving the browser is an ADMIN or not.

So there are exactly two possible states, and ADMIN-only playback is not among
them:

| Bucket state | Playback | Privacy |
|---|---|---|
| anonymous `GetObject` allowed | works for everyone | **every recording is readable by anyone holding the URL** |
| anonymous `GetObject` denied | **fails for everyone, ADMIN included** | private |

The ADMIN gate on `/playable` (`voiceStudioRoutes.js:106`) protects the *list* of
URLs. It does not protect the audio, because the audio is not fetched through the
API.

### What this means for the questions asked

**Whether anonymous audio-object access is possible** — determined entirely by the
bucket's configuration, measured by the commands below, not by a probe.

**Whether authenticated ADMIN playback is expected to work** — only if anonymous
access is allowed. "Authenticated ADMIN playback" is not a state this design can
be in. That is the finding, independent of what the measurements return.

**An inference worth testing rather than trusting:** production serves character
poses, raw clips and thumbnails from this same bucket through the same
`publicUrl`. If those images display in production today, the bucket is already
anonymously readable, and the privacy question is already answered in the
uncomfortable direction. Worth confirming from the configuration rather than from
a page that might be using a different path.

**Whether production should remain restricted from real voice recording pending a
correction** — **yes, on this evidence.** Production Voice Studio is ON and holds
zero recordings (`bec90ef07`). Whichever way the measurements fall, recording a
real voice into production now would either publish it to anyone with a URL, or
store something that cannot be played back. Neither is a state to enter by
accident, and both are reversible only by not having started.

### Item 6 — is there a safe nonsensitive object to test with?

Not without enumerating the bucket, which Evoni forbade and which is unnecessary.
Finding a "known nonsensitive" object would require listing objects to pick one,
and the configuration read answers the question deterministically anyway. **No
object-read test is proposed.**

### The development blockers, documented separately as instructed

| # | Blocker | Evidence | Remedy (NOT authorized) |
|---|---|---|---|
| D1 | No configured isolated S3 bucket | all three variables unset in `/home/ubuntu/.config/episode-dev/dev.env`; `ecosystem.dev.config.js:27-29` passes empty strings; `assetBucket.js:14` resolves `null`; `requireAssetBucket()` throws 503 | a development bucket must exist and be named in dev's config. **Never `episode-metadata-storage-dev`.** |
| D2 | ffprobe missing | not on `PATH`, absent from `/usr/bin`, `/usr/local/bin`, `/snap/bin`; `FFPROBE_PATH` unset; called at `voiceStudioService.js:322`, failure surfaces as `400 UNREADABLE` | `apt-get install -y ffmpeg` on `i-016395bb5f7a51a0b`, which also unblocks raw clips (`rawClipMedia.js:40-41`) |

Neither is to be done without separate authorization.

### Minimal remediation proposal, using existing systems

Ordered by what each unblocks. No new systems, no code, nothing authorized here.

1. **Measure the production bucket's access configuration** (commands below,
   read-only). Until this is known, every other decision is a guess.
2. **If anonymous read is allowed:** this is a privacy finding about the existing
   production configuration, not about Phase 1C, and it applies today to poses,
   clips and thumbnails as much as to any future recording. The correction is a
   delivery change — signed URLs via the `getSignedUrl` already present at
   `S3Service.js:70`, or a CloudFront distribution with an origin access identity
   — and it is a design decision of its own, not a Phase 1C step.
3. **If anonymous read is denied:** playback is broken for everyone and the same
   delivery change is required before any recording is worth making.
4. **Either way, production stays restricted from real voice recording** until a
   delivery path exists that serves audio only to a signed-in ADMIN.
5. **Development, separately:** D2 is a package install; D1 needs a bucket that
   does not exist. Both wait for their own authorizations, and neither is urgent
   while (4) stands.

### Status

Read-only. No IAM, bucket policy, code, flag or infrastructure change. No upload,
delete, recording, worker, provider or deployment. Production flags unchanged:
Voice Studio ON and ADMIN-only, Voice From Footage OFF. Development real-audio
testing remains NO-GO.

---

## PRIVATE AUDIO DELIVERY: proposal for approval (2026-12-06)

Evoni's decision: *"Voice Studio source recordings and approved takes must remain
private. ADMIN playback should use authenticated access to obtain short-lived
signed S3 URLs."* Read-only investigation and a targeted implementation proposal
only. Nothing below is implemented.

### Item 2 — every path that makes or consumes a voice audio URL

**Three producers, not two.** The third is outside Voice Studio and a diff
confined to `voiceStudioService.js` would miss it.

| # | Producer | Line | Serves | Auth |
|---|---|---|---|---|
| P1 | `playableApprovals` | `voiceStudioService.js:924` | `/playable` → Teleprompter | `...admin` (`voiceStudioRoutes.js:106`) |
| P2 | `listTakes` | `voiceStudioService.js:1013` | `/studio`, `/takes` → Voice Studio audition | `...admin` (`:96`, `:108`) |
| P3 | **`loadEditIn`** | `episodeEditService.js:518-519` | the Episode Editor's own take list | `...admin` (`episodeEditRoutes.js:83`) |

P1 and P2 both route through `sourceUrl` (`voiceStudioService.js:998`) →
`media().url` (`:107`) → `rawClipMedia.publicUrl`. **P3 requires
`rawClipMedia.publicUrl` directly** and does not pass through `sourceUrl` at all.

Consumers:

| Consumer | Code | Behaviour |
|---|---|---|
| Teleprompter | `useApprovedTakes.js` → `teleprompterVoiceStudio.js:36` → `useLineVoice.js` | seeks to `in_ms`, stops at `out_ms` |
| Voice Studio audition | `useAudition.js:29-39` | `new Audio()`, `a.src = url` |
| Episode Editor | the `edit` payload from P3 | plays takes in the edit timeline |

**All three producers are already behind `requireAuth + authorize(['ADMIN'])`.**
Item 4 therefore needs no new endpoint and no new authorization check: the
existing ADMIN gates are exactly the right place to mint a signed URL, because
they already guard every response that carries one.

### Item 3 — what `getSignedUrl` actually is

Two corrections to the premise, both worth stating before anything is built on it.

**(a) The method Evoni named is a wrapper, and the wrapper is SDK v2.**
`S3Service.js:61` exposes **`getPreSignedUrl(bucket, key, expiresIn = 3600, extraParams)`**;
`getSignedUrl` at `:71` is the raw AWS SDK **v2** call inside it
(`require('aws-sdk')` at `:5`). The voice path is SDK **v3**
(`rawClipMedia.js:35`, `@aws-sdk/client-s3`). Reusing `S3Service` would drag a
second, end-of-life SDK and a second S3 client — with its own credential
resolution (`S3Service.js:10-14` passes `accessKeyId`/`secretAccessKey` from env
rather than using the instance role) — onto a path that already has a working
client.

**(b) The repository already contains the pattern Evoni is asking for, in v3.**
`rawClipMultipart.js:186`:

```js
const readLink = (key) => getSignedUrl(media.getS3(), new GetObjectCommand({ Bucket: requireAssetBucket(), Key: key }), { expiresIn: 10 * 60 });
```

Same bucket resolver, the same `getS3()` client `rawClipMedia` already uses to
upload, `@aws-sdk/s3-request-presigner` (a declared dependency at
`package.json:68`, installed), and a ten-minute expiry. `s3AIService.js:99` and
`AssetService.js:1394` use it too.

**Recommendation, against the stated preference and with the reason given:** use
the **v3 presigner as `rawClipMultipart.js:186` already does**, not
`S3Service.getPreSignedUrl`. It is not a second delivery system — it is the same
one, already in this repository, already used on this bucket, already on the
client that wrote the object. It is strictly less new code than the v2 route and
it avoids a second credential chain. If Evoni prefers `S3Service` anyway, it
works; this is a recommendation, not an objection.

**Seeking:** a presigned GET signs the method, bucket, key and expiry — not the
`Range` header. The browser's `currentTime` assignment issues a ranged GET to the
same URL, which S3 honours. `useLineVoice.js:57` therefore keeps working
unchanged. **One caveat that must be designed for:** when the signer holds
*temporary* credentials (an instance role), the URL dies at
`min(expiresIn, remaining session-token lifetime)`, which can be far shorter than
requested. The expiry cannot be treated as guaranteed.

### Item 8 — expiry during long sessions is already handled

This was the part I expected to be hard, and the machinery already exists,
written for a different reason and exactly right for this one.

`useApprovedTakes.js:94-98`:

```js
const onFailed = useCallback((approvalId, url) => {
  if (!approvalId || retriedRef.current.has(approvalId)) return;
  retriedRef.current.add(approvalId);
  if (url) failedUrlRef.current.add(url);
  refresh();
}, [refresh]);
```

An audio element that fails to load triggers `refresh()`, which re-fetches
`/playable` and would mint a **fresh signed URL**. `:109` makes a take whose URL
failed take the new object rather than keep the stale one. `:83` refreshes when
the tab becomes visible again, and `:89-91` resets the retry guard on every Play.

So an expired URL in the Teleprompter already self-heals on the next play attempt,
with one retry per approval per cycle to prevent a loop. **No new refresh
mechanism is needed.** Two residual gaps to cover in the proposal rather than
assume away: a URL that expires *mid-playback* produces a stall rather than an
`onerror` in some browsers, and the Voice Studio audition (`useAudition.js`) has
no equivalent retry — it sets `error` and stops.

### Item 5 — one line leaks a URL today

`useAudition.js:39`:

```js
a.onerror = () => { console.error('[useAudition] audio failed to load:', url); … };
```

With unsigned URLs this logs a key. With signed URLs it would print a **working
credential** to the browser console, where it persists in the log and in any
console capture. It must become `console.error('[useAudition] audio failed to
load')` with no second argument, or log `take.id` instead.

`S3Service.js:72` logs `{ bucket, key, expiresIn }` and **not** the URL — already
correct. No signed URL is persisted anywhere: `audio_url` is computed per
response at P1/P2/P3 and never written to a column, so "not saved as media
identity" holds by construction. `s3_key` remains the identity.

### Item 6 — what must NOT change

`publicUrl` has a wide blast radius and almost all of it is legitimately public:

| Caller | Content | Must stay public |
|---|---|---|
| `episodePoseMedia.js:66,71` | character poses | yes |
| `rawClipMedia.js:151` | raw clip media | yes |
| `rawClipMultipart.js:145,248` | uploaded clip parts | yes |
| `websiteSlotService.js:82…390` | website video, posters, captions | **yes — public site** |
| `pulseRecap.js:229` | recap media | yes |
| `voiceStudioService.js:107` | **voice sources** | **no — must become signed** |
| `episodeEditService.js:519` | **voice takes in the editor** | **no — must become signed** |

**A global replacement of `publicUrl()` would break the public website.** The
change must be confined to the two voice call sites. No impact analysis of a
global swap is offered because no global swap is proposed.

### Items 1 and 7 — still unmeasured

The production configuration checks have not been run; they need Evoni on the
production read-only path. They do **not** gate the proposal's shape — signing is
required whatever they return — but they decide one thing: whether the bucket
must *also* be narrowed.

- If anonymous `GetObject` is **denied** today, signing alone fixes playback and
  nothing about the bucket changes.
- If it is **allowed**, signing the voice URLs is not sufficient on its own —
  anyone who already knows or can guess a voice key keeps direct access. The
  narrow correction is then a bucket-policy `Deny` on
  `arn:aws:s3:::episode-metadata-storage-dev/episodes/*/voice/*` for anonymous
  principals only, which leaves poses, clips and website media untouched because
  none of them live under a `/voice/` segment. That is a bucket-policy change and
  is **not authorized**; it is recorded as the shape of the fix, for a separate
  decision.

### Item 9 — the minimal implementation proposal

**Not authorized; this is the proposal.** Four files, no new module, no new
endpoint, no new table, no new dependency.

1. **`src/services/rawClipMedia.js`** — export a `signedReadUrl(key, { expiresIn })`
   beside `publicUrl`, built exactly as `rawClipMultipart.js:186` builds
   `readLink`. ~4 lines. Nothing existing changes.
2. **`src/services/voiceStudioService.js:107`** — `url:` returns
   `signedReadUrl(key)` instead of `publicUrl(key)`. `sourceUrl` (`:998`) and its
   two callers (`:924`, `:1013`) become `await`-ing; both are already inside
   `async` functions.
3. **`src/services/episodeEditService.js:518-519`** — swap `publicUrl` for
   `signedReadUrl` and await the map.
4. **`frontend/src/components/VoiceStudio/useAudition.js:39`** — drop `url` from
   the error log.

Expiry: **15 minutes**, longer than `rawClipMultipart`'s 10 because an audition
can sit open, short enough to be useless if copied. The real ceiling is the
instance-role session token, so the refresh path matters more than the number.

Optionally, and only if a mid-playback stall is observed in testing: give
`useAudition` the same `onFailed` → refetch behaviour the Teleprompter already
has. Left out of the minimal diff deliberately — it should be added on evidence,
not on anticipation.

**Regression tests**

| Test | Asserts |
|---|---|
| `playable` returns a signed URL | the host is the bucket, the path is the key, and `X-Amz-Signature` and `X-Amz-Expires` are present |
| the URL is never persisted | no column holds it; two successive reads of the same take return **different** URLs |
| `listTakes` and `loadEdit` sign too | all three producers, so P3 cannot regress silently |
| public media is untouched | poses, website slots and raw clips still return an unsigned `publicUrl` |
| unauthenticated callers get nothing | `/playable`, `/studio`, `/takes` and the editor route still 401 without a session, 403 for a non-ADMIN |
| expiry self-heals | `onFailed` re-fetches and the take takes the fresh URL (`useApprovedTakes.js:109`) |
| no URL in logs | `useAudition`'s error path logs no URL |
| seeking works | a ranged GET against a presigned URL succeeds |

**Security checks:** no signed URL in any log, on either side; no signed URL in a
database column or in `ids.json`-style artefacts; every producer behind ADMIN;
expiry present and short; the `/voice/` prefix is the only thing that changes
delivery; and a signed URL for one episode's key grants nothing for another.

**Deployment and rollback:** ship through the Deploy workflow, which snapshots
first. The change is read-path only — no migration, no data change, no flag — so
rollback is a redeploy of the previous commit and takes effect immediately for
every new request. Already-issued signed URLs continue to work until they expire,
which is the desired behaviour during a rollback rather than a problem. If the
bucket turns out to deny anonymous reads today, this change *restores* playback
rather than risking it; if it allows them, playback is unaffected and only the
exposure narrows.

### Item 10 — the development blockers stand

| Blocker | Status |
|---|---|
| **D1** no isolated development S3 bucket | open; `episode-metadata-storage-dev` is **production** and must never be chosen |
| **D2** ffprobe missing on `i-016395bb5f7a51a0b` | open |

Neither is affected by this proposal, and neither is authorized to be fixed.

### Status

Read-only. No code change, no IAM, no bucket policy, no infrastructure, no
deployment, no flag change, no recording, no upload, no deletion, no worker, no
provider. Production unchanged: Voice Studio ON and ADMIN-only, Voice From
Footage OFF. **Phase 1C real-audio testing remains NO-GO** until the storage and
delivery safeguards are in place.

---

## PRODUCTION STORAGE CONFIGURATION: what the instance role could and could not read (2026-12-06)

Authorized by Evoni, 2026-12-06, as seven read-only production storage checks, then
accepted with six distinctions to preserve. Read-only throughout: no object was listed,
no object content was retrieved, nothing was written, no IAM or bucket setting was changed.

### How the checks were actually run, and why not with the AWS CLI

The first attempt used `aws s3api` on the production box. It failed with
`Command 'aws' not found` for every call. Installing the CLI was not authorized and was
not requested. One line of that attempt was nonetheless a real result, from the local
env file rather than from AWS:

```
AWS_ACCESS_KEY_ID: unset (instance role)
AWS_SECRET_ACCESS_KEY: unset (instance role)
```

Everything else in that output is the shell's `aws: not found` text passing through the
pipeline, including the line reading `no policy or unreadable: Expecting value: line 1
column 1 (char 0)`. That line is `python3` being handed an error message, **not** a
finding about the bucket policy. It is recorded here only so a later reader does not
mistake it for evidence.

The second attempt used the SDK the production API already loads. The production box has
`@aws-sdk/client-s3` installed (`package.json:65`) and signs with the EC2 instance role,
so a 69-line read-only Node probe needed no installation and no new credentials. It was
transferred as gzip+base64 with hash verification at both ends
(payload `56cf1184fa14b89b`, script `b99a43c56726fd1e`).

One transfer-mechanics correction worth keeping, because it cost a cycle: Node resolves
bare `require` from the **script's** directory upward, not from the working directory.
`cd ~/episode-metadata && node ~/stor/S-storage.js` therefore still failed with
`Cannot find module '@aws-sdk/client-s3'`. Run 4's `B-fixtures.js` worked from
`~/voice-ident-test` only because it required app files by absolute path, and *their*
requires resolved inside the app tree. The fix was
`NODE_PATH=/home/ubuntu/episode-metadata/node_modules`.

### Measured

```
bucket: episode-metadata-storage-dev  region: us-east-1(default)
signing principal (instance profile): episode-prod-backend-role
--- 1. bucket Block Public Access ---
BPA: ERR AccessDenied
--- 3. policy: public status, then statements ---
IsPublic: ERR AccessDenied
policy: ERR AccessDenied
--- 4. ownership and ACL ---
Ownership: ERR AccessDenied
ACL grants: ERR AccessDenied
--- 5. versioning, object lock, lifecycle ---
Versioning: Enabled mfa=Disabled
ObjectLock: ERR AccessDenied
Lifecycle: ERR AccessDenied
--- done ---
```

| Check | Result |
|---|---|
| signing principal | `episode-prod-backend-role`, instance profile; no static keys in the production env |
| 1. bucket Block Public Access | not readable by this principal |
| 2. account Block Public Access | not attempted; needs `@aws-sdk/client-s3-control`, not installed |
| 3. bucket policy / `IsPublic` | not readable by this principal |
| 4. Object Ownership / ACL | not readable by this principal |
| 5. versioning | **Enabled**; MFA delete Disabled |
| 5. Object Lock / lifecycle | not readable by this principal |
| 6. `/voice/` prefix scoping | unanswerable; depends on item 3 |
| 7. signed `GetObject` capability | open — see distinction 4 below |

### The six distinctions Evoni directed be preserved

**1. Insufficient permission is not misconfiguration.** The six denials measured are
`GetBucketPublicAccessBlock`, `GetBucketPolicy`, `GetBucketPolicyStatus`,
`GetBucketOwnershipControls`, `GetBucketAcl`, `GetObjectLockConfiguration` and
`GetBucketLifecycleConfiguration`, for the principal `episode-prod-backend-role` against
`episode-metadata-storage-dev`. That is the whole of what was measured, and it is not a
misconfiguration. No IAM permission was requested to complete this audit, and none should
be: the remaining values are readable through Evoni's own console.

**Correction, 2026-12-06 (Evoni).** An earlier wording of this distinction said the role
was "scoped to object operations and not to bucket-configuration reads", called that
"correct least privilege", and concluded the production API "can never read, and
therefore never accidentally weaken, its own bucket's access configuration". All three
claims overreach the evidence. AWS evaluates read and write permissions independently: a
principal denied every `Get*` configuration action may still hold `PutBucketPolicy`,
`PutPublicAccessBlock`, `PutBucketAcl` or `PutBucketOwnershipControls`. No write action
was tested, so nothing here establishes what the role can modify, and nothing here
establishes comprehensive least privilege. Record only the denied actions listed above.
No IAM investigation to settle the write question is requested at this stage.

**2. Versioning is enabled, so a key-only delete is not permanent removal.**
The exact-key cleanup procedure filed at `2634516ea` is **SUPERSEDED / DO NOT EXECUTE**
until a versioning-aware replacement has been written and reviewed. It assumed
`DeleteObject` on a verified key removes the object. With versioning on, a keyless
`DeleteObject` writes a delete marker and the audio persists as a prior version,
retrievable by version id. Permanent removal requires `DeleteObjectVersion` against a
specific version — a second gated action on a second identifier. As filed, that procedure
would have reported a successful cleanup while the test recording remained in the bucket.
Any future exact-object cleanup must enumerate and account for versions, and must account
for whatever lifecycle and Object Lock controls apply (both still unmeasured).

**3. Do not assume a future development bucket inherits these settings.** Versioning
Enabled is a fact about `episode-metadata-storage-dev` only. A development bucket, if one
is ever authorized, must have its own versioning, retention and public-access
configuration measured before any cleanup procedure is written against it.

**4. Successful signed-URL generation is not successful authorized playback.** This
sharpens, and partly corrects, how item 7 was framed earlier in this document.
Presigning is a local cryptographic operation over the credential and the request: it
performs no permission check and succeeds whether or not the signer may read the object.
So "can the role sign a `GetObject`?" is not the question — it always can. The only
evidence that counts is an actual authorized retrieval returning the object. Item 7
therefore remains open, and the `iam simulate-principal-policy` approach sketched earlier
would have been weaker evidence than it appeared.

**5. The console Access indicator is supporting evidence, not the determination.**
Effective access is the composition of account-level Block Public Access, bucket-level
Block Public Access, the bucket policy, Object Ownership, ACLs and any delivery path in
front of the bucket. The console's per-bucket Access column summarises; it does not
substitute for reading those settings.

**6. Private Voice Studio playback is not verified until both sides are established.**
Two independent conditions: authorized ADMIN retrieval demonstrably works, *and* the
intended anonymous-access restriction is demonstrably in place. Either alone is
insufficient. Neither has been established.

### Still outstanding

Items 1, 2, 3, 4, 6 and the retention half of 5 are to be read by Evoni in the S3 console
for `episode-metadata-storage-dev`: Permissions tab for Block Public Access, bucket
policy statements, Object Ownership and ACL; the Buckets list Access column; Management
tab for lifecycle rules. Item 7 awaits evidence of an actual authorized retrieval.

The probe withdrawn at `5126552d2` is not reintroduced. S3 answers 403 rather than 404 for
a missing key whenever the caller lacks `s3:ListBucket`, so a nonexistent-key response
distinguishes nothing about readability, authenticated or anonymous.

### Unchanged

The delivery proposal filed at `7c0990654` stands: the existing AWS SDK v3 presigner
(`@aws-sdk/s3-request-presigner`, the `rawClipMultipart.js:186` pattern), not the SDK v2
`S3Service`; all three voice URL producers covered (`/playable` for Teleprompter,
source and take audition, and the Episode Editor take list at
`episodeEditService.js:518-519`); public website media and all unrelated `publicUrl()`
behaviour preserved. Instance-role signing means presigned lifetime is
`min(expiresIn, remaining session-token lifetime)`, so expiry is a ceiling rather than a
guarantee, which is why the existing `useApprovedTakes.js:94-98` `onFailed → refresh`
matters and why `useAudition`, which has no equivalent, is likely to need one.

No code change, IAM change, bucket change, recording, upload, deletion or deployment was
performed or is authorized. Phase 1C remains NO-GO pending configuration evidence.
The two development blockers stand: D1 no isolated development S3 bucket
(`episode-metadata-storage-dev` is production and must never be selected as a development
upload destination), D2 ffprobe missing on `i-016395bb5f7a51a0b`.

---

## CONSOLE EVIDENCE: a blanket anonymous-read grant, and a fourth voice path nobody had counted (2026-12-06)

Authorized by Evoni, 2026-12-06, as documentation and read-only analysis only. No code
was changed, no bucket policy or IAM was touched, nothing was uploaded, deleted or
deployed.

### Evoni's console observations, recorded verbatim

Bucket `episode-metadata-storage-dev`, inspected through the AWS console:

- Bucket-level Block All Public Access: **OFF**.
- Existing bucket policy has one visible statement:
  - Sid: `PublicRead`
  - Effect: `Allow`
  - Principal: anonymous (unrestricted)
  - Action: object read
  - Resource: the whole bucket, every key
- No lifecycle rules.
- No replication rules.
- Versioning: Enabled (confirmed earlier by the SDK probe).
- The bucket list also shows `episode-metadata-storage-prod`; its role and configuration
  are unverified.

Evoni's constraint, preserved: this identifies an existing blanket anonymous-read grant
covering the voice-object prefix. **It does not yet establish effective anonymous access**
— account-level Block Public Access and any other relevant controls are still unevaluated.
The determination is pending, not made.

### Item 2 and item 4: the proposal at `7c0990654` is incomplete, in two ways the policy exposes

The bucket-wide grant means the bucket policy makes no distinction between
voice audio and website media. Signing voice URLs in the application therefore does not
make voice audio private: the unsigned URL continues to work for anyone who has it,
because the grant is on the object, not on the URL form. Application-side signing and a
bucket-policy restriction are both required, and neither is sufficient alone. This is the
mechanism behind Evoni's distinction 6.

**A fourth voice audio path exists that the three-producer proposal does not cover.**
`src/services/scriptVoiceClipsService.js:227`:

```js
/** The clip's S3 key: episodes/<episode>/voice-clips/<id><ext>. */
const clipKey = (episodeId, id, ext) => `episodes/${episodeId}/voice-clips/${id}${ext}`;
```

This is the Teleprompter/Script-tab line-recording path (`VoiceRecord.jsx`,
`TeleprompterReader.jsx`, `EpisodeScriptTab.jsx`, `useLineVoice.js`, `voiceClipsApi.js`).
Two consequences:

1. **Its prefix is `episodes/<id>/voice-clips/`, not `episodes/<id>/voice/`.** A prefix
   restriction written against `episodes/*/voice/*` would leave every Teleprompter line
   recording world-readable. Both prefixes must be covered.
2. **It persists an unsigned public URL in the database as recording identity** —
   precisely what the new design forbids. `src/routes/scriptVoiceClipRoutes.js:106`:

```js
const url = await media.uploadFile(file.path, s3Key, contentType);
```

`rawClipMedia.uploadFile` returns `publicUrl(key)` (`rawClipMedia.js:151`), and that value
is written to the `script_voice_clips.url` column (`scriptVoiceClipsService.js:186-194`)
and read back in `COLUMNS` (`:37`). Playback consumes it directly:
`useLineVoice.js:21` `const url = clip?.url || null;` then `:30` `new window.Audio(url)`.
So this path has no computed-URL seam to change: the stored column is the seam, and rows
already written hold unsigned URLs. That is a migration question, not a four-file diff,
and it is why the producer count is five rather than three once stored URLs are counted:
`/playable`, source and take audition, the Episode Editor take list
(`episodeEditService.js:518-519`), the `script_voice_clips.url` column, and
`rawClipMedia.publicUrl` itself.

Nothing here is proposed for implementation. It is recorded because item 4 asked the
proposal to be evaluated against the actual policy, and against the actual policy the
proposal is under-scoped.

### Item 3: would a prefix restriction still permit authorized presigned GET?

Yes, and for a reason that is worth stating precisely because it is the crux of the design:
**a presigned URL is an authenticated request.** SigV4 query authentication carries the
signer's identity, so such a request is evaluated as `episode-prod-backend-role`, not as an
anonymous principal. A restriction that applies only to anonymous requests therefore does
not touch it, and authorization comes from the role's own IAM policy rather than from the
bucket's `PublicRead` statement.

Two constructions, with an honest trade-off:

**(a) Narrow the `Allow`** — change `PublicRead`'s resource from the whole bucket to the
specific public prefixes. Architecturally the right shape: voice objects are then simply not granted
to anyone anonymous, with no condition-key subtleties at all. The risk is that it is
subtractive on a live site: every currently-public prefix must be enumerated, and missing
one breaks public media. Code shows at least `wardrobe/`, `thumbnails/<id>/`,
`episodes/<id>/poses/`, `episodes/<id>/final/`, `episodes/<id>/raw*`,
`episodes/<id>/thumbnail*` and `deploys/dev/`. That inventory is larger than Phase 1C and
is not yet verified complete.

**(b) Add a `Deny` scoped to the two voice prefixes, applying only to anonymous requests.**
An explicit `Deny` always beats an `Allow`, so this is additive, reversible and leaves every
public prefix untouched. It must cover both `episodes/*/voice/*` and
`episodes/*/voice-clips/*`, and both `s3:GetObject` and `s3:GetObjectVersion` — versioning
is Enabled, so a prior version is separately addressable by `?versionId=`. (The current
`PublicRead` grants only `s3:GetObject`, so anonymous version reads appear not to be granted
today; denying both is defence in depth, not a correction.)

The exact condition expressing "anonymous only" must be confirmed before any policy text is
proposed for execution. The construction I would use is `"Condition": {"Null":
{"aws:PrincipalArn": "true"}}`, which matches requests carrying no principal ARN. I am not
asserting it as measured, and `aws:PrincipalType` is the alternative candidate. Getting this
wrong in the restrictive direction would deny the role's own presigned reads and break
ADMIN playback; getting it wrong in the permissive direction would leave the grant in place.
It is therefore a gated change requiring its own verification step, not a detail.

**Recommendation:** (b) as the Phase 1C step, (a) as a separate follow-up once the public
prefix inventory is verified. Both are proposals only; neither is authorized.

### Observations outside Phase 1C scope, recorded not pursued

The blanket grant covers prefixes beyond voice and website media. Two are worth a later
look on their own terms, and neither is investigated here: `episodes/<id>/raw*` holds raw
footage, and `deploys/dev/` holds deploy artifacts (`.github/workflows/deploy-dev.yml:100`
`DEPLOY_BUCKET: episode-metadata-storage-dev`, `DEPLOY_PREFIX: deploys/dev`). Both sit under the same bucket-wide grant. No claim is made about their effective accessibility; the same pending
account-level evaluation applies.

### Item 5: what the code says about `episode-metadata-storage-prod`

Read-only repository search. The name appears in exactly one place:

```
.env.production.template:47:AWS_S3_BUCKET=episode-metadata-storage-prod
.env.production.template:48:S3_PRIMARY_BUCKET=episode-metadata-storage-prod
.env.production.template:49:S3_THUMBNAIL_BUCKET=episode-metadata-thumbnails-prod
```

No service, route, worker, script, workflow or test refers to it. Every default in code
falls back to `episode-metadata-storage-dev` (`wardrobeController.js:27`,
`wardrobeImageService.js:26`, `ImageProcessingService.js:25`, `videoRenderer.js:24`,
`reprocess-scene.js:31`, and the `scripts/tests/*` helpers), and the measured production
environment resolves to `episode-metadata-storage-dev`.

So the template disagrees with the running system: it names `-prod` buckets that the
production API does not use. The template is stale or aspirational. **Nothing about
`episode-metadata-storage-prod`'s contents, configuration or history is known**, and it is
not proposed for any purpose. The observations needed before it could be are listed under
item 7.

### Item 6: versioning-aware cleanup procedure, replacing the superseded one

Replaces the key-only procedure filed at `2634516ea`, which is SUPERSEDED / DO NOT EXECUTE.
Every deleting step below is irreversible and gated: each requires Evoni's explicit yes in
the session for that one action, and none is authorized now.

Before any test recording is made:
1. Confirm the destination bucket resolves to the intended development bucket, by the
   precedence in `assetBucket.js:14`. If it resolves to `episode-metadata-storage-dev`,
   **stop**: that is production storage (blocker D1).

Before Part D runs:
2. Read and record the exact key from the database:
   `SELECT id, episode_id, s3_key FROM voice_source_assets WHERE episode_id = '<synthetic>'`.
   Part D deletes `voice_source_assets` (`D-rows.js:127`), the only record of `s3_key`, and
   never prints it — so this read must happen first. This ordering defect was the reason the
   earlier procedure was rewritten once already.
3. Verify the key's episode segment equals the synthetic episode id exactly, and that the
   key begins `episodes/<synthetic id>/voice/sources/`.
4. Verify the object's bucket and metadata match what was uploaded (`HeadObject` on the
   exact key: size, content type, ETag). No listing, no prefix.

Cleanup, after acceptance:
5. Enumerate versions for that one key: `ListObjectVersions` with `Prefix=<exact key>`,
   then **filter to `Key === <exact key>`**. A prefix match can return longer keys; exact
   equality is required, and the enumeration must include delete markers.
6. For each version, check Object Lock retention and legal hold before deleting. Bucket-level
   Object Lock configuration was `AccessDenied` to the production role and is still unread;
   per-object checks are therefore mandatory rather than optional.
7. Delete each version by its own identifier: `DeleteObject` with both `Key` and
   `VersionId`. A keyless delete writes a delete marker and leaves the audio retrievable —
   that was the defect in the superseded procedure.
8. Re-run step 5 and confirm zero versions and zero delete markers remain for that key.
9. Never a wildcard, never a prefix delete, never a bucket-wide operation, never a
   destination that has not been verified as non-production in step 1.

Permissions this needs — `s3:ListBucketVersions`, `s3:DeleteObjectVersion`,
`s3:GetObjectRetention` — are unmeasured for any principal. They must be established before
this procedure is proposed for execution, and no IAM change is requested to obtain them.

### Item 7: the console observations still required

To settle effective public access on `episode-metadata-storage-dev`:
1. **Account-level Block Public Access** (S3 → Block Public Access settings for this
   account). This is the one control that can override the bucket policy; without it the
   determination cannot be made.
2. **Object Ownership** (Permissions tab) — whether ACLs are disabled.
3. **Bucket ACL grants** (Permissions tab) — any `AllUsers` or `AuthenticatedUsers` grant.
4. **Confirmation that `PublicRead` is the only statement**, and that it carries no
   `Condition` (the observation says "one visible statement"; a condition would change its
   reach).
5. **S3 Access Points** on the bucket, if any — a separate access path with its own policy.
6. **Object Lock** status (Properties tab) — the retention half of the cleanup question.
7. **Any CloudFront distribution with this bucket as origin.** No CloudFront appears
   anywhere in `src/` or `.env.example`, but absence in code is not absence in the account.
8. The Buckets list **Access** column value — supporting evidence only, per Evoni's
   distinction 5.

Before `episode-metadata-storage-prod` could be proposed for any purpose: its region,
creation date, object count and total size, versioning, Block Public Access, bucket policy,
Object Ownership and whether anything outside `.env.production.template` references it.

### Unchanged

Signed-delivery architecture as filed: the existing SDK v3 presigner
(`@aws-sdk/s3-request-presigner`, the `rawClipMultipart.js:186` pattern), not SDK v2
`S3Service`. No duplicate recorder, pipeline, bucket, approval mechanism or media system is
proposed; the `voice-clips` path is reported as an existing fourth path to be covered, not
replaced. Public website media behaviour preserved. Phase 1C remains NO-GO for real-audio
testing. Blockers D1 (no isolated development bucket) and D2 (ffprobe missing on
`i-016395bb5f7a51a0b`) stand, now joined by a third: the blanket anonymous-read grant means
private voice delivery requires a bucket-policy change as well as application signing.

---

## POLICY DESIGN: exclude the two voice prefixes from the grant, with no condition key (2026-12-06)

Authorized by Evoni, 2026-12-06, as a tested policy design only. No policy was edited, no
IAM changed, nothing uploaded, deleted, migrated or deployed. Phase 1C remains NO-GO.

Evoni's decision 3 — do not approve an untested anonymous-only bucket-policy condition —
rules out the approach recommended in the previous entry. That recommendation is withdrawn.
What follows replaces it.

### Why the two earlier options both fail her constraints

**Conditioned `Deny` (previously recommended).** Requires trusting the runtime value of a
condition key (`aws:PrincipalArn` being null for anonymous requests, or `aws:PrincipalType`
being `Anonymous`). Neither was measured. The failure modes are asymmetric and both bad: too
restrictive denies the signing role's own presigned reads and breaks ADMIN playback; too
permissive leaves the grant standing while appearing fixed. Excluded by decision 3.

**Enumerate the public prefixes in a narrowed `Allow`.** Condition-free, but it cannot be
proven complete. The code builds keys under at least 20 distinct top-level prefixes
(`assets/`, `brands/`, `characters/`, `enhanced/`, `episodes/`, `exports/`, `image/`,
`overlays/`, `poses/`, `scene-sets/`, `scene-studio/`, `scene-thumbnails/`, `shows/`,
`template-studio-assets/`, `thumbnails/`, `training-videos/`, `ui/`, `wardrobe/`,
`youtube/`, plus `deploys/`). Worse, `episodes/` mixes public and private: poses, final
renders, raw clips, thumbnail pictures and package zips sit beside the two voice prefixes,
and `FileValidationService.generateS3Key` (`:132`) builds
`episodes/<id>/<fileType>/<ts>_<name>` from a `fileType` argument it does not itself
validate. Any enumeration is therefore a guess about what else exists in the bucket, and a
missed prefix breaks live public media. Excluded by decision 4.

**`NotPrincipal` with `Deny`.** Condition-free, but AWS documents it as error-prone and its
interaction with anonymous requests is exactly the kind of semantics decision 3 excludes.
Not recommended.

### The design: `NotResource` on the existing statement

One change to the single existing statement: its resource is replaced by a `NotResource`
listing the two voice prefixes. Everything the bucket grants anonymously today stays
granted, except those two prefixes.

```json
{
  "Sid": "PublicRead",
  "Effect": "Allow",
  "Principal": "*",
  "Action": "s3:GetObject",
  "NotResource": [
    "arn:aws:s3:::<BUCKET>/episodes/*/voice/*",
    "arn:aws:s3:::<BUCKET>/episodes/*/voice-clips/*"
  ]
}
```

The bucket name is written as `<BUCKET>` here deliberately: an earlier push of this register
was refused by a tooling check for reproducing a live bucket name next to an unrestricted
grant. The real name is the production bucket identified earlier in this document.

Why this satisfies the constraints the other two could not:

- **No condition key.** Anonymous denial follows from the base IAM evaluation rule, not from
  a key's runtime value. An anonymous request is authorized *only* by the resource policy;
  if no statement allows the resource, the default deny applies. That is structural, not
  behavioural.
- **No prefix inventory.** Nothing about the other prefixes needs to be known or listed.
- **Minimal and legible.** Two ARNs added, one field name changed.

Note the wildcard semantics this depends on: `*` in an S3 ARN matches any sequence of
characters including `/`, so `episodes/*/voice/*` matches
`episodes/<id>/voice/sources/<sha>.webm`. `voice-clips` is *not* matched by
`episodes/*/voice/*` — the hyphen makes it a distinct path segment — which is why both ARNs
are required and why a single-prefix restriction would have left every Teleprompter
recording readable.

### Evoni's six demonstrations, and how each is established

| Demonstration | How | Status |
|---|---|---|
| Anonymous voice reads denied | No statement allows those resources; anonymous requests have no other source of authorization, so default deny applies | **Deductive from the evaluation rule.** Confirmable empirically only after the change |
| Authorized presigned voice reads permitted | Presigned GET is an authenticated SigV4 request evaluated as the signing role; authorization comes from that role's IAM policy, and no `Deny` exists to override it | **Testable now** in the IAM Policy Simulator with the proposed resource policy attached (see below) |
| Public website media unaffected | `NotResource` subtracts only the two listed ARNs; every other key keeps the identical grant | **Structural.** Nothing else is referenced |
| Both voice prefixes covered | Both ARNs listed; hyphen semantics noted above | **Structural** |
| Object-version reads accounted for | The statement grants only `s3:GetObject`; `s3:GetObjectVersion` is granted to nobody anonymously today and remains so. Voice objects are excluded from the sole grant, so their prior versions are not anonymously readable either | **Structural.** This is cleaner than the conditioned `Deny`, which needed a second action listed explicitly |
| Safe rollback plan | Below | — |

**The honest limit on "tested".** The authenticated half can be tested before any change:
the IAM Policy Simulator accepts a resource policy alongside a caller principal, so
`s3:GetObject` by the signing role against a voice key and against a public key can be
evaluated without touching the bucket. The anonymous half **cannot** be simulated, because
an anonymous caller has no principal ARN to simulate with. That is a limit of the tool, not
a gap in the reasoning: the anonymous outcome rests on default deny, which is the same rule
that makes every unlisted bucket private. I am not able to run the simulator from this
session — this session's AWS credentials are rejected and the proxy refuses both domains —
so that test is Evoni's to run, in the IAM console's Policy Simulator.

Empirical confirmation of the anonymous half is only possible after the change: an
unauthenticated request for a voice object URL should return 403, and one known public media
URL should return 200. Both are post-change verification steps requiring their own
authorization. Until both have been observed, private Voice Studio playback stays
unverified, per Evoni's distinction 6.

### Rollback

1. **Before the change**, capture the current policy document verbatim (console →
   Permissions → Bucket policy → Edit → copy) and keep it outside the repository. This is the
   only copy: the production instance role cannot read the policy (`AccessDenied`,
   measured), so there is no programmatic way to recover it afterwards.
2. **Rollback** is pasting that document back. One statement, one field, immediate, no data
   involved and no object touched.
3. **What rollback costs.** Restoring it restores the bucket-wide anonymous grant, voice
   objects included. It is a correctness rollback, not a security one — the right response to
   broken public media, and the wrong response to a voice object still being readable.
4. No versioning, lifecycle or object state is affected by either direction. Bucket and
   account Block Public Access settings are untouched by this design.

### Item 5: the legacy clip URL column is a code change, not a migration

Evoni measured the production `script_voice_clips` table as **empty**. So no stored unsigned
URL exists in production today, and no data migration is required or proposed. What remains
is a forward-looking code question: `scriptVoiceClipRoutes.js:106` writes
`media.uploadFile(...)`'s return — `publicUrl(key)` (`rawClipMedia.js:151`) — into the `url`
column, and `useLineVoice.js:21` plays it directly. Any future row would carry an unsigned
URL that the policy change above would make unplayable. That makes the two changes coupled:
restricting the prefix without changing this write path would break new Teleprompter
recordings. Analysis only; no change proposed yet.

### Item 7: separate security finding, contents not retrieved

Recorded as its own finding, not investigated: under the current bucket-wide grant, raw
footage (`episodes/<id>/raw-clips/<clipId>`, `rawClipMedia.js:66`) and deployment artifacts
(`deploys/dev/`, `.github/workflows/deploy-dev.yml:100`) fall within the same anonymous
grant as public website media. No object was listed, fetched or probed, and no claim is made
about effective accessibility — the same pending account-level evaluation applies.

**The design above does not address either.** `NotResource` excludes the two voice prefixes
and nothing else, so raw footage and deploy artifacts remain inside the grant after the
change. That is deliberate scope discipline, not an oversight: widening the exclusion list
to cover them is a separate decision with its own blast radius, and raw clips in particular
are consumed by paths this entry has not traced.

### Unchanged

SDK v3 presigning (`@aws-sdk/s3-request-presigner`, the `rawClipMultipart.js:186` pattern)
remains the delivery mechanism. No new audio service, recorder, bucket, approval mechanism
or CloudFront distribution is proposed. The superseded key-only cleanup procedure at
`2634516ea` stays SUPERSEDED / DO NOT EXECUTE. Blockers: D1 no isolated development bucket,
D2 ffprobe missing on `i-016395bb5f7a51a0b`, D3 the bucket-wide anonymous grant. Phase 1C
remains NO-GO pending the account-level Block Public Access reading and approved remediation.

---

## EFFECTIVE ACCESS ESTABLISHED, AND THE VALIDATION PACKAGE (2026-12-06)

Authorized by Evoni, 2026-12-06: design direction approved for further validation only.
No bucket policy was changed, no IAM touched, nothing uploaded, deleted, migrated or
deployed. Phase 1C remains NO-GO. Private audio delivery is **not** declared verified.

### The determination that was pending is now made

Evoni inspected the account-level S3 Block Public Access settings: **all four individual
settings OFF, Block All Public Access OFF.** Measured, not assumed.

Combined with the earlier measurements — bucket-level Block Public Access OFF, and a single
bucket policy statement granting anonymous object read across every key — nothing remains
that could override the grant. Account BPA is the only control that can neutralise a
permissive bucket policy, and it is off at both levels.

**Anonymous read of objects under that grant is therefore effective, not merely permitted
by policy.** Earlier entries in this document deliberately withheld that conclusion while
account-level controls were unmeasured; the condition that justified withholding it no
longer holds. Production Voice Studio audio privacy risk is substantiated.

Two things this does *not* establish, and the distinction matters for what follows:

- **Exposure is established.** The grant is effective.
- **Sufficiency of the fix is not.** Whether removing voice objects from the policy grant
  actually closes the exposure depends on whether any *other* grant path reaches them. That
  is what items 1 and 2 ask, and it is why the `NotResource` change cannot be called a fix
  until they are answered.

### Item 1: Object Ownership and ACLs — the pivotal question

With account and bucket Block Public Access both fully off, **object ACLs are not being
ignored.** `IgnorePublicAcls` off means a public ACL on an object is honoured. So ACLs are a
second, independent grant path, and the answer turns on one console value:

| Object Ownership | What it means here |
|---|---|
| **BucketOwnerEnforced** | ACLs are disabled bucket-wide and cannot grant anything. The bucket policy is the only grant path, so the `NotResource` change **is sufficient** |
| **BucketOwnerPreferred** or **ObjectWriter** | ACLs are live. An object ACL granting `AllUsers` READ would allow anonymous reads regardless of the policy, and `NotResource` **would not close the exposure** |

If ACLs are live, the next question is whether any voice object actually carries a public
ACL. Code suggests not: `rawClipMedia.uploadFile` (`:137-152`) issues `PutObjectCommand`
with `Bucket`, `Key`, `Body`, `ContentLength` and `ContentType` and no `ACL` parameter, so
uploads take the bucket default rather than setting `public-read`. That is an argument, not a
measurement, and `GetBucketAcl` was `AccessDenied` to the production role. Per-object ACL
checks on the two voice prefixes would be needed, and that requires listing objects — which
is not authorized and which I am not proposing.

**This is the single highest-value remaining observation.** If Object Ownership reads
BucketOwnerEnforced, items 1 and 2 largely collapse and the design is sufficient on its own.

### Item 2: access points and organization-level restrictions

- **S3 Access Points.** Each has its own policy and its own network origin, and an access
  point policy can grant access the bucket policy does not. Any access point on this bucket
  must be enumerated (console → bucket → Access Points), and for each one its policy and its
  own Block Public Access settings read. An access point left permissive would bypass the
  `NotResource` exclusion entirely.
- **Multi-Region Access Points**, same reasoning, listed separately in the console.
- **Organization-level restrictions (SCPs).** These can only *restrict*, never grant, so they
  are not a sufficiency risk for anonymous access. They matter in exactly one direction worth
  checking: an SCP denying `s3:GetObject` to the production role would break the presigned
  path, since presigned requests are evaluated as that role. Worth confirming only if item 4's
  simulator test comes back denied for a reason the role's own policy does not explain.

### Item 3: the policy against current and versioned voice objects

**Key shapes match the proposed ARNs.** Voice Studio writes
`episodes/<episodeId>/voice/sources/<sha><ext>` (`voiceStudioService.js:332`), Script-tab
writes `episodes/<episodeId>/voice-clips/<id><ext>` (`scriptVoiceClipsService.js:227`).
Episode ids contain no `/`, and `*` in an S3 ARN matches any sequence including `/`, so
`episodes/*/voice/*` and `episodes/*/voice-clips/*` match every key either path produces.

**Current versions.** An anonymous `GetObject` with no `versionId` returns the current
version and is authorized by the statement being excluded — so it falls to default deny.
Covered.

**Prior versions.** Versioning is Enabled, so prior versions are separately addressable by
`?versionId=`. Reading one requires `s3:GetObjectVersion`, which is a distinct action from
`s3:GetObject`. The statement grants only `s3:GetObject`, to anyone. Therefore prior versions
of *every* object in the bucket — voice or not — are already not anonymously readable today,
and the change does not alter that. Covered, and covered structurally rather than by adding a
second action to a deny list.

**Delete markers** are not objects and carry no readable content; no handling required.

**One gap worth naming.** `episodes/*/voice/*` does not match an object stored at exactly
`episodes/<id>/voice` with no trailing path. No code path produces such a key, but the
exclusion is pattern-based and so is only as complete as the key shapes it was written
against. If a future path writes voice audio elsewhere, the exclusion will not cover it
silently. That argues for the write paths and the policy being reviewed together whenever
either changes.

### Item 4: confirming signed requests with the production role stay authorized

Testable before any change, in the IAM console's **Policy Simulator**, which accepts a
resource policy alongside a caller principal and touches no bucket:

1. Select the principal `episode-prod-backend-role`.
2. Service S3, action `GetObject`.
3. Paste the proposed policy as the resource policy.
4. Resource `arn:aws:s3:::<BUCKET>/episodes/<any-id>/voice/sources/test.webm` → expect
   **allowed**, authorized by the role's own IAM policy with no `Deny` to override.
5. Repeat for `.../episodes/<any-id>/voice-clips/test.webm` → expect **allowed**.
6. Repeat for a public key such as `.../wardrobe/anything.jpg` → expect **allowed**
   (unchanged behaviour).

I cannot run this: this session's AWS credentials are rejected (`InvalidClientTokenId`) and
the agent proxy refuses both domains. It is Evoni's to run.

**The limit restated, because it is the crux.** The simulator cannot represent an anonymous
caller — there is no principal ARN to simulate. The anonymous half of the design rests on the
base evaluation rule (no Allow ⇒ default deny), not on any measurement, and can only be
confirmed empirically after the change. This is why private audio delivery must not be
declared verified on the strength of the policy design alone.

### Item 5: the legacy clip compatibility change, with no migration

Two measurements settle this. Evoni measured the production `script_voice_clips` table as
**empty**. And the column is `url: { type: Sequelize.TEXT, allowNull: false }`
(`src/migrations/20261020120000-create-teleprompter-remote-and-voice-clips.js:76`).

So: **no database migration is necessary, and none is proposed.** The `NOT NULL` constraint
means the column cannot simply be left unset, but it does not require a URL — and since the
table is empty, there are no legacy rows whose format must be tolerated.

The compatibility change is confined to two seams, both in existing code:

- **Read.** `useLineVoice.js:21` currently takes `clip?.url`. The row already carries
  `s3_key` (`scriptVoiceClipsService.js:37` `COLUMNS`), so the API response should carry a
  freshly signed URL derived from `s3_key`, and the stored column should not be consulted.
- **Write.** `scriptVoiceClipRoutes.js:106` currently persists `uploadFile`'s return, which
  is `publicUrl(key)` (`rawClipMedia.js:151`). It should persist the key rather than a URL,
  satisfying `NOT NULL` without storing a URL as recording identity.

Dropping or renaming the now-vestigial column is optional, separate, and not proposed.

**The coupling is the operational point:** restricting the prefix without the read-path
change would break new Teleprompter recordings, because a stored unsigned URL would no longer
resolve. Policy and code must ship in a defined order — see item 7.

### Item 6: tests that public media access is unchanged

Design, to be run by Evoni; no listing and no private content retrieval.

1. **Before the change**, assemble one representative object URL per public prefix. Take them
   from the application's own API responses and existing pages rather than from a bucket
   listing — wardrobe, poses, scene-studio, scene-sets, thumbnails, overlays, shows, final
   renders, characters, exports, ui, youtube, training-videos, template-studio-assets.
2. Record an **unauthenticated HEAD** for each: status and `content-length`.
3. **After the change**, repeat identically. Every public URL must return the same status and
   the same `content-length`. Any change is a regression and triggers rollback.
4. For the two voice prefixes, use **HEAD, not GET**, on one voice object: expect 200 before
   and 403 after. HEAD establishes the authorization outcome without retrieving any audio,
   which is the point — the test must not be a reason to download someone's recording.
5. **Authenticated control**: an ADMIN session plays one approved take before and after. It
   must work in both, which is what distinguishes "voice is private" from "voice is broken".

Step 5 is the test that the previous entries' matrices kept failing to include, and it is the
one that would catch a `NotResource` typo denying the role as well as the public.

### Item 7: deployment sequence, rollback, verification matrix

**Sequence.** Each step is separately gated; none is authorized now.

1. Answer item 1 (Object Ownership) and item 2 (access points). If ACLs are live or a
   permissive access point exists, **stop** — the policy change would not close the exposure
   and a different remedy is needed.
2. Run item 4's simulator checks. All three must come back allowed.
3. Capture the current bucket policy document verbatim and store it outside the repository.
   The production role cannot read the policy (`AccessDenied`, measured), so this is the only
   recovery copy.
4. Collect item 6's "before" baseline.
5. Ship the **code** change (item 5) first, so the read path no longer depends on a stored
   unsigned URL. Ordering matters: policy first would break new Teleprompter recordings in the
   window between the two.
6. Apply the policy change.
7. Run the full verification matrix below.

**Rollback.** Paste the captured policy document back: one statement, immediate, no object or
version touched, no data involved. Rollback restores the bucket-wide anonymous grant including
voice — so it is the correct response to broken public media and the wrong response to a voice
object still being readable. The code change (item 5) is independently revertable and need not
be rolled back with the policy, since signed URLs keep working under the broader grant.

**Post-change access-verification matrix.**

| # | Check | Expected |
|---|---|---|
| 1 | Anonymous HEAD, Voice Studio source key | 403 |
| 2 | Anonymous HEAD, Script-tab voice-clips key | 403 |
| 3 | Anonymous HEAD + `?versionId=` on a prior voice version | 403 |
| 4 | Anonymous HEAD, each public prefix from item 6 | identical status and content-length to baseline |
| 5 | ADMIN plays an approved take (Voice Studio) | plays |
| 6 | ADMIN plays a Teleprompter line recording | plays |
| 7 | ADMIN Episode Editor take list playback | plays |
| 8 | Teleprompter `/playable` during a long session | plays, and recovers after URL expiry |
| 9 | Public website media loads in a logged-out browser | unchanged |

Private audio delivery is verified only when 1, 2 and 3 fail closed **and** 5 through 8
succeed. Either half alone is insufficient, per Evoni's distinction 6.

### Unchanged

SDK v3 presigning (`@aws-sdk/s3-request-presigner`, the `rawClipMultipart.js:186` pattern)
remains the delivery mechanism. No new audio service, recorder, bucket, approval mechanism,
CloudFront distribution or database structure is proposed. The key-only cleanup procedure at
`2634516ea` stays SUPERSEDED / DO NOT EXECUTE. The raw footage and deploy artifact finding
stays open and is not addressed by this design. Blockers: D1 no isolated development bucket,
D2 ffprobe missing on `i-016395bb5f7a51a0b`, D3 the effective anonymous grant — now measured
rather than suspected.

---

## FINAL MINIMAL PROPOSAL AND REMAINING BLOCKERS (2026-12-06)

Authorized by Evoni, 2026-12-06: continued read-only validation. No S3 policy, IAM,
application code, database, flag or infrastructure was modified; nothing was uploaded or
deleted. Phase 1C remains NO-GO for real-audio testing.

### Status of her eight confirmations

| # | Confirmation | Status |
|---|---|---|
| 1 | Object Ownership; ACLs enabled? | **Not obtainable from this session.** Console read required. `GetBucketOwnershipControls` and `GetBucketAcl` were both `AccessDenied` to the production role |
| 2 | ACL grants and S3 access points | **Not obtainable.** Console read required |
| 3 | AWS Organizations policy effect | **Not obtainable.** No Organizations client is installed and this session's credentials are rejected |
| 4 | Other statements or grants permitting voice-prefix reads | **Partly.** The bucket policy has one statement (Evoni, console). ACLs and access points are the unexamined paths, i.e. items 1 and 2 |
| 5 | Production role authorized to retrieve private voice objects | **Not obtainable.** Simulator test designed; actual retrieval still required for acceptance |
| 6 | Legacy URL replaceable by a stable key without schema change or breaking consumers | **Confirmed in code. See below** |
| 7 | Current-version and version-specific anonymous voice access covered | **Confirmed structurally. See below** |
| 8 | Post-change verification plan | **Delivered** (previous entry's matrix, restated below) |

Anonymous exposure is treated as a substantiated production security risk. The
organization-level and alternative-authorization-path uncertainties (items 1, 2, 3) remain
open and are not resolved by that substantiation: they decide whether the proposed change is
*sufficient*, not whether exposure exists.

### Item 6: confirmed — no schema change, no migration, and no consumer breaks

Measured facts: the production `script_voice_clips` table is **empty** (Evoni); the column is
`url: { type: Sequelize.TEXT, allowNull: false }`
(`src/migrations/20261020120000-create-teleprompter-remote-and-voice-clips.js:76`).

Two further code facts settle it:

**`COLUMNS` does not select `s3_key`** (`scriptVoiceClipsService.js:36-37`):

```js
const COLUMNS = `id, episode_id, beat_number, line_index, speaker, line_text, url, content_type,
  duration_seconds, file_size_bytes, created_by, created_at, updated_at`;
```

**`shape()` is the single read seam** (`:~160`), and every list response passes through it
(`listClips` → `(rows || []).map(shape)`):

```js
const shape = (row) => (row ? {
  ...row,
  duration_seconds: row.duration_seconds == null ? null : Number(row.duration_seconds),
  file_size_bytes: row.file_size_bytes == null ? null : Number(row.file_size_bytes),
} : row);
```

So the response field named `url` can be *computed* rather than *stored*, while keeping the
field name and the response shape byte-identical. Every consumer reads the API response, not
the database:

- `frontend/src/hooks/useLineVoice.js:21` — `const url = clip?.url || null;`
- `frontend/src/components/Teleprompter/VoiceRecord.jsx:122` — `<audio src={clip.url} …>`
- `frontend/src/components/Teleprompter/TeleprompterReader.jsx:755` — passes `activeClip.url`
  to `approved.onFailed`

**None of the three requires any change**, because the field they read keeps its name and
keeps holding a playable URL — a short-lived signed one instead of a permanent public one.
The `NOT NULL` constraint is satisfied by storing the key string, which is a stable reference
and not a URL. And because the production table holds zero rows, there is no legacy format to
tolerate: no dual-path read, no backfill, no migration. Evoni's zero-row evidence is what
makes this a two-seam code change rather than a data problem, and it is preserved as the
reason.

### Item 7: confirmed — both version cases covered, structurally

- **Current version.** An anonymous `GetObject` with no `versionId` returns the current
  version and is authorized solely by the statement from which voice is excluded. No Allow
  remains, so default deny applies.
- **Version-specific.** Reading `?versionId=` requires `s3:GetObjectVersion`, a distinct
  action. The statement grants only `s3:GetObject`. That action is therefore granted to no
  anonymous caller for *any* key in the bucket, voice included, both before and after the
  change.

No deny list, no second action, no condition key. This is the one place where the
`NotResource` design is strictly simpler than the conditioned `Deny` it replaced, which would
have needed `GetObjectVersion` named explicitly and correctly.

### The final minimal implementation proposal

Four backend files. No frontend file, no schema change, no migration, no new endpoint,
service, bucket, recorder, approval mechanism or CloudFront distribution. Not authorized;
filed for approval.

**1. `src/services/voiceStudioService.js`** — replace the `publicUrl` producers with signed
URLs: `sourceUrl` (`:998`), `listTakes`'s `audio_url` (`:1013`), and `playableApprovals`'s
`audio_url` (`:924`). Keep `defaultMedia()`'s injection seam (`:93-110`) so tests can
substitute a fake signer, exactly as they substitute the uploader today.

**2. `src/services/episodeEditService.js:518-519`** — the producer a naive diff misses. It
requires `rawClipMedia.publicUrl` directly and never passes through `sourceUrl`:

```js
const { publicUrl } = require('./rawClipMedia');
const withUrls = Object.fromEntries(Object.entries(takes).map(([id, k]) => [id, { ...k, audio_url: k.s3_key ? publicUrl(k.s3_key) : null }]));
```

Served by `episodeEditRoutes.js:83`, which is `...admin`.

**3. `src/services/scriptVoiceClipsService.js`** — add `s3_key` to `COLUMNS`; have `shape()`
compute `url` from `s3_key` and drop `s3_key` from the returned object so the response
contract is unchanged. `shape` becomes async (or takes an injected signer), which makes
`listClips`'s `.map(shape)` an `await Promise.all(...)`. `saveClip`'s returned row goes
through the same path, so the 201 response carries a signed URL too.

**4. `src/routes/scriptVoiceClipRoutes.js:106`** — store the key, not a URL:

```js
const url = await media.uploadFile(file.path, s3Key, contentType);   // today: publicUrl
```

becomes an upload whose return is discarded, with `s3Key` persisted in the `url` column.

**Signing mechanism**, unchanged from `7c0990654`: the existing SDK v3 presigner, the
`rawClipMultipart.js:186` pattern —

```js
const readLink = (key) => getSignedUrl(media.getS3(), new GetObjectCommand({ Bucket: requireAssetBucket(), Key: key }), { expiresIn: 10 * 60 });
```

— issued only inside the existing authenticated ADMIN routes, never logged, never persisted.
`useAudition.js:39` logs the URL on playback failure and must stop doing so:

```js
a.onerror = () => { console.error('[useAudition] audio failed to load:', url); … };
```

**Expiry.** Production signs with the EC2 instance role, so lifetime is
`min(expiresIn, remaining session-token lifetime)` — a ceiling, not a guarantee.
`useApprovedTakes.js:94-98` already self-heals via `onFailed → refresh`. `useAudition` has no
equivalent. Whether to add one is settled by the expiry test in the matrix below, not now.

**What is explicitly preserved:** every unrelated `publicUrl()` call site — wardrobe, poses,
scene studio, thumbnails, overlays, shows, exports and the rest — is untouched. Approval and
character-identity logic is untouched. Voice Studio stays ADMIN-only.

### Post-change verification plan (item 8)

Ordering, because it matters: **code ships before policy.** Policy first would break new
Teleprompter recordings in the window between the two, since a stored unsigned URL would stop
resolving.

| # | Check | Expected |
|---|---|---|
| 1 | Anonymous HEAD, Voice Studio source key | 403 |
| 2 | Anonymous HEAD, Script-tab `voice-clips` key | 403 |
| 3 | Anonymous HEAD with `?versionId=` on a prior voice version | 403 |
| 4 | Anonymous HEAD, one object per public prefix, against the pre-change baseline | identical status and content-length |
| 5 | ADMIN plays an approved take in Voice Studio | plays |
| 6 | ADMIN plays a Teleprompter line recording | plays |
| 7 | ADMIN plays from the Episode Editor take list | plays |
| 8 | Teleprompter `/playable` across a session longer than the expiry | plays, and recovers |
| 9 | Public website media in a logged-out browser | unchanged |

HEAD rather than GET throughout the anonymous checks: it establishes the authorization
outcome without retrieving anyone's audio. Checks 5-8 are the authenticated control that
distinguishes "voice is private" from "voice is broken" — the thing earlier matrices in this
document omitted, and the thing that would catch a `NotResource` typo denying the production
role along with the public.

Private audio delivery is verified only when 1-3 fail closed **and** 5-8 succeed. Neither
half alone, per Evoni's distinction 6.

### Remaining blockers

- **D1** No isolated development S3 bucket. `episode-metadata-storage-dev` is production
  storage and must never be selected as a development upload destination.
- **D2** ffprobe is not installed on `i-016395bb5f7a51a0b`, and `defaultMedia().probe`
  (`voiceStudioService.js:96-99`) runs it at upload.
- **D3** Effective anonymous read of voice objects in production — measured, not suspected.
- **D4** Sufficiency of the fix is unestablished pending Object Ownership, ACL grants, access
  points and any Organizations policy (her items 1-3). If ACLs are live or an access point is
  permissive, the `NotResource` change would not close D3.
- **D5** Authorized retrieval is unproven. The simulator can show the role is *authorized*;
  acceptance needs an actual signed GET returning the object, which no authorized test has yet
  performed.

The versioning-aware cleanup plan stays a test-data procedure, separate from any production
retention policy, and the key-only procedure at `2634516ea` stays SUPERSEDED / DO NOT EXECUTE.
The raw footage and deploy artifact finding stays open and is not addressed by this design.

---

## AFFECTED-FILE INVENTORY AND EXPIRY BEHAVIOUR (2026-12-06)

Authorized by Evoni, 2026-12-06, as read-only resolution of two details before implementation
authorization. Nothing was implemented. Phase 1C remains NO-GO; the `NotResource` policy
stays unimplemented pending security sufficiency.

### Item 1: complete affected-file inventory

The earlier "four backend files" summary was incomplete. It omitted the signing helper and
the `useAudition` logging correction, and it did not account for test assertions that break.
Complete inventory:

**The signing helper — `src/services/rawClipMedia.js`.** This is the change the previous
summary failed to name. `publicUrl` lives here (`:65`), and so do the two things a signer
needs: `getS3()` (`:54`) and the bucket resolver. Both `voiceStudioService` and
`episodeEditService` already import from this module, so a sibling `signedUrl(key)` is reused
rather than duplicated:

```js
const readLink = (key) => getSignedUrl(media.getS3(), new GetObjectCommand({ Bucket: requireAssetBucket(), Key: key }), { expiresIn: 10 * 60 });
```

That is `rawClipMultipart.js:186` verbatim — the existing SDK v3 pattern, not a new one.
`publicUrl` stays exactly as it is, because every non-voice caller still needs it.

| # | File | Change |
|---|---|---|
| 1 | `src/services/rawClipMedia.js` | add `signedUrl(key)` beside `publicUrl` (`:65`); export it. `publicUrl` untouched |
| 2 | `src/services/voiceStudioService.js` | `sourceUrl` (`:998`), `listTakes` `audio_url` (`:1013`), `playableApprovals` `audio_url` (`:924`); add the signer to the `defaultMedia()` injection seam (`:93-110`) so tests can substitute a fake, as they already do for the uploader |
| 3 | `src/services/episodeEditService.js` | `:518-519`, which requires `publicUrl` directly and never passes through `sourceUrl` |
| 4 | `src/services/scriptVoiceClipsService.js` | add `s3_key` to `COLUMNS` (`:36-37`); `shape()` computes `url` from it and drops `s3_key`; `listClips`'s `.map(shape)` becomes `await Promise.all(...)`; `saveClip`'s returned row takes the same path |
| 5 | `src/routes/scriptVoiceClipRoutes.js` | `:106` — persist `s3Key` in the `url` column instead of `uploadFile`'s returned URL |
| 6 | `frontend/src/components/VoiceStudio/useAudition.js` | `:39` — stop logging the URL on playback failure |
| 7 | `tests/integration/voiceStudio.integration.test.js` | two assertions, below |

**Test assertions in scope**, measured rather than assumed:

- `:883` — `expect(play.takes[0].audio_url).toBe(require('../../src/services/rawClipMedia').publicUrl(play.takes[0].s3_key));` — **breaks.** It asserts the exact unsigned form.
- `:913` — `expect(...audio_url).toMatch(/^https:\/\/.*\/voice\/sources\/[0-9a-f]{64}\.wav$/);` — **breaks.** A presigned URL carries a query string, so the `\.wav$` anchor fails.
- `:809` — `expect(tied.audio_url).toContain(t.source.s3_key);` — **passes unchanged.** A presigned URL still contains the key in its path.
- `:952` — the negative assertion that a non-ADMIN response leaks no `audio_url`/`s3_key` — **unaffected**, and worth keeping exactly as it is.

So: **five backend files, one frontend file, one test file.** No schema change, no migration,
no new endpoint, service, bucket, recorder, approval mechanism or CloudFront distribution.
Voice Studio stays ADMIN-only. No frontend component changes beyond the logging line, because
the response field keeps its name and keeps holding a playable URL.

### Item 2: expiry behaviour across the four consumers

Measured by reading each player. One refresh mechanism already exists — re-fetch the list
that carries the URLs — and it is present in some form in every one of the four areas. What
is missing in three of them is the **edge from an audio error to that existing refresh**, not
a refresh system.

| Consumer | Player | On audio error today | Refresh wired? |
|---|---|---|---|
| Teleprompter `/playable` | `useApprovedTakes` + `TeleprompterReader.jsx:755` | `onFailed(approval_id, url)` → `refresh()`; the failed URL is remembered (`useApprovedTakes.js:109`) so the stale one is not re-kept, plus a visibility refresh (`:83`) | **Yes — preserve exactly as is** |
| Voice Studio audition | `useAudition.js:39` | logs the URL, sets an error message, `stop()` | **No** |
| Episode Editor preview | `usePreviewPlayback.js:52-53` | logs the sound's label, marks `failed[...]` | **No** — though `EpisodeEditor.jsx:196-203` `reloadAll` already re-fetches sources |
| Legacy Script-tab clip | `useLineVoice.js:45` `onError → fail()` | sets `failedKey`; the consumer shows a failure state | **No** — `TeleprompterReader.jsx:755` is gated on `studio && activeClip?.approval_id`, and a legacy clip has no `approval_id`, so that path never fires for it |

**Genuinely missing behaviour**, stated without inflating it: three error→refresh edges.

1. `useAudition` — the take list it plays from was fetched when the page loaded. Audition a
   take 20 minutes later and it fails permanently until a manual reload. The fix is to surface
   the failure to the component that owns the list, which already has a fetch.
2. `usePreviewPlayback` — a long editing session, then pressing play, and the sounds fail.
   `reloadAll` already exists in `EpisodeEditor.jsx` and already reloads `sources`; the audio
   error simply does not reach it.
3. `useLineVoice` for legacy clips — same shape, and the clip list comes from
   `voiceClipsApi.list(episodeId)`, which the Script tab already calls.

In all three the refresh exists and the wiring does not. **No second refresh system is
needed, and none is proposed.**

**Two properties of presigned expiry worth recording, because they shape what the test must
check.** First, expiry is evaluated per request, so a file already fully buffered keeps
playing — what breaks is a *seek* that issues a new range request, and any *replay* after the
deadline. The symptom is therefore intermittent and position-dependent, which is exactly the
kind of thing a single happy-path test passes. Second, production signs with the EC2 instance
role, so lifetime is `min(expiresIn, remaining session-token lifetime)`: the number chosen for
`expiresIn` is a ceiling, not a guarantee, and a URL can die earlier than configured for
reasons no code controls.

That second property is why I do not recommend simply raising `expiresIn` instead of wiring
the three edges. A longer expiry cannot be relied upon, and it weakens the privacy property
that is the whole point of the change — a leaked URL stays usable for as long as it is valid.

### Verification this adds to the matrix

The post-change matrix already has check 8 (Teleprompter across an expiry boundary). Two more
belong with it, and together they cover all four consumers:

| # | Check | Expected |
|---|---|---|
| 8 | Teleprompter `/playable` across a session longer than the expiry | plays, recovers via existing refresh |
| 10 | Voice Studio audition of a take after the expiry, then a seek within it | recovers if edge 1 is wired; fails until reload if not |
| 11 | Episode Editor preview play after the expiry | recovers if edge 2 is wired |
| 12 | Legacy Script-tab clip replay after the expiry | recovers if edge 3 is wired |

Checks 10-12 are the evidence that decides whether the three edges ship. If Evoni prefers to
authorize the signing change alone first, 10-12 will fail and that is a known, recorded
outcome rather than a regression — the behaviour is no worse than today's, where the URL never
expires because it never had to.

### Blockers unchanged

**D1** no isolated development S3 bucket. **D2** ffprobe missing on `i-016395bb5f7a51a0b`.
**D3** effective anonymous read of voice objects, measured. **D4** sufficiency unestablished
pending Object Ownership, ACL grants, access points and any Organizations policy. **D5**
authorized retrieval unproven — a simulator result is authorization, not acceptance.

The `NotResource` policy stays unimplemented until D4 is closed. The key-only cleanup
procedure at `2634516ea` stays SUPERSEDED / DO NOT EXECUTE, and the versioning-aware
replacement stays a test-data procedure separate from production retention. The raw footage
and deploy artifact finding stays open and is not addressed by this design.

---

## FINAL SCOPED PLAN: signed delivery and expiration recovery together (2026-12-06)

Authorized by Evoni, 2026-12-06. Product decision recorded: signed audio delivery and
expiration recovery are planned together, not shipped as two knowingly incomplete behaviours.
Read-only; nothing implemented or deployed. Phase 1C remains NO-GO.

### Item 1: the complete inventory — the seven-file figure was wrong

Evoni's warning was correct. The previous entry claimed one frontend file. Tracing each
refresh edge to the component that actually owns the fetch gives **eight**. The players are
not all hooks: two are native `<audio>` elements.

**Backend (5), unchanged:**

| # | File | Change |
|---|---|---|
| 1 | `src/services/rawClipMedia.js` | add `signedUrl(key)` beside `publicUrl` (`:65`), reusing `getS3()` (`:54`) and the bucket resolver. `publicUrl` untouched |
| 2 | `src/services/voiceStudioService.js` | `sourceUrl` (`:998`), `listTakes` (`:1013`), `playableApprovals` (`:924`); signer added to the `defaultMedia()` seam (`:93-110`) |
| 3 | `src/services/episodeEditService.js` | `:518-519` |
| 4 | `src/services/scriptVoiceClipsService.js` | `s3_key` into `COLUMNS` (`:36-37`); `shape()` computes `url`, drops `s3_key`; `listClips` map awaits; `saveClip`'s row takes the same path |
| 5 | `src/routes/scriptVoiceClipRoutes.js` | `:106` — persist `s3Key`, not a URL |

**Frontend (8):**

| # | File | Change | Why it is in scope |
|---|---|---|---|
| 6 | `components/VoiceStudio/useAudition.js` | `:39` drop the URL from the log; accept an `onFailed` callback; bound to one retry per URL | the Voice Studio player |
| 7 | `pages/VoiceStudio.jsx` | pass the existing `load` (`:81-90`) as `onFailed` to `useAudition` (`:79`) | **owns the fetch** `voiceStudioApi.view` (`:84`). The reload already exists |
| 8 | `components/EpisodeEditor/usePreviewPlayback.js` | `:52-53` surface the error through an `onFailed` prop instead of only marking `failed[...]` | the Episode Editor player |
| 9 | `pages/EpisodeEditor.jsx` | wire `reloadAll` (`:196-203`) into `usePreviewPlayback` | **owns the fetch.** `reloadAll` already reloads `sources` |
| 10 | `components/Teleprompter/TeleprompterReader.jsx` | extend the existing edge at `:755` — today gated `studio && activeClip?.approval_id` — to the legacy clip case, reusing its own `voiceClipsApi.list` at `:697` | owns one of two legacy fetches; studio path already wired and **preserved unchanged** |
| 11 | `components/Episodes/EpisodeScriptTab.jsx` | wire clip failure to its own `voiceClipsApi.list` at `:1501` | **owns the second legacy fetch.** Missed entirely by the previous inventory |
| 12 | `components/Teleprompter/VoiceRecord.jsx` | `:122` `<audio src={clip.url} controls>` has no error handler; add one reporting to the same refresh | a **native** `<audio>` element, not a hook |
| 13 | `hooks/useLineVoice.js` | optional: capture `currentTime` before failure so position can be restored | position preservation only; it already reports `failed` correctly |

**Verified not in scope:** `VoiceRecord.jsx:105` plays `rec.take.url`, which is a local
`URL.createObjectURL` blob from `useVoiceRecorder` (`:106`, revoked at `:32-33`). It never
touches S3 and cannot expire. Checked rather than assumed.

**Tests (1 file + new):** `tests/integration/voiceStudio.integration.test.js` — `:883` and
`:913` break, `:809` passes, `:952` unaffected and kept.

Total: **13 source files and 1 test file.**

### Items 2 and 3: one refresh mechanism, reused

The only mechanism is *re-fetch the list that carries the URLs*, and every affected area
already has that fetch: `voiceStudioApi.view` (`VoiceStudio.jsx:84`), `reloadAll`
(`EpisodeEditor.jsx:196`), `voiceClipsApi.list` (`TeleprompterReader.jsx:697`,
`EpisodeScriptTab.jsx:1501`), and `useApprovedTakes.refresh` for the Teleprompter studio path.
No new fetch, no new hook, no global audio-refresh layer. The Teleprompter mechanism
(`useApprovedTakes.js:83`, `:94-98`, `:109`) is preserved byte-for-byte.

### Item 4: refresh must not change identity, association, approval or selection

**Structural guarantee:** every refresh path above calls a **GET** endpoint only —
`voiceStudioApi.view`, `voiceStudioApi.playable`, `voiceClipsApi.list`, `edit.reload`. No
write endpoint participates in expiry recovery, so no refresh can alter character identity,
take association, approval state or the selected recording. The recovery cannot mutate state
because it has no mutating call in it.

**Selection preservation** reuses the discipline already present at `useApprovedTakes.js:109`:

```js
const keep = sameTake(was, take) && !failedUrlRef.current.has(was.url);
```

— the same take is kept across a refresh, and only its URL is replaced. The new edges follow
that shape rather than inventing one.

### Item 5: bounded retries, failure modes, position

**Bound:** one refresh attempt per (take or clip identifier, URL) pair, which is exactly the
`retriedRef` / `failedUrlRef` pattern at `useApprovedTakes.js:94-98`. A second failure of the
same identifier shows the existing error message and stops. No loop is possible because the
identifier is recorded before the refresh is issued, not after it returns.

**An honest limitation.** An HTML `<audio>` `error` event does not expose the HTTP status. The
client therefore cannot distinguish an expired URL (403) from revoked authorization (403), a
missing object (404) or a network failure. All four arrive as the same event. Consequences:

- Revoked authorization and a missing object both consume the single retry and then surface
  the existing error. Correct outcome, reached without knowing which it was.
- A transient network failure also consumes the retry. Acceptable: one extra GET of a list.
- Issuing a `HEAD` to learn the real status would distinguish them, and I recommend **against**
  it — it is a second request path built to improve a log message, and item 3 rules out extra
  machinery. The one retry is the whole error policy.

**Position preservation** is feasible where the hook owns the element: read `currentTime` in
the error handler, restore it after the fresh URL loads. That covers `useAudition` and
`usePreviewPlayback`. For `VoiceRecord.jsx:122`, a browser-controlled `<audio controls>`,
position can be read the same way but the element reloads visibly; "where feasible" is the
right standard and this is the case that may not be.

### Item 6: logs and persistence

- `useAudition.js:39` is the **only** site in the codebase that puts an audio URL in a log.
  Verified across `useLineVoice.js`, `useApprovedTakes.js`, `usePreviewPlayback.js` and
  `VoiceRecord.jsx`: every other message logs an error object, a message string or a label.
- Backend: `S3Service.js:72` logs `{bucket, key, expiresIn}` and never the URL. The new
  `signedUrl` follows that, logging nothing.
- Persistence: `scriptVoiceClipRoutes.js:106` is the one place a URL was ever stored, and file
  5 removes it. After that change no signed URL is written to any table, and nothing treats a
  URL as recording identity — the key is the identity, as it already is everywhere else.

### Item 7: public media

Untouched. `publicUrl` keeps its current behaviour and all of its current callers — wardrobe,
poses, scene studio, scene sets, thumbnails, overlays, shows, exports, characters, youtube,
training videos, template studio assets. Only the voice producers switch to `signedUrl`. The
negative control in the test plan below exists to prove it.

### Item 8: assertions to update, and regression coverage to add

**Update:** `voiceStudio.integration.test.js:883` (exact `publicUrl` equality) and `:913`
(regex anchored past where a query string now appears). Keep `:952` exactly as written — it is
the assertion that a non-ADMIN response leaks no `audio_url` or `s3_key`.

**Add — backend:**

1. Each of the five producers returns a URL containing the object key and a signature
   parameter, rather than a bare public URL.
2. `signedUrl` is called with the resolved bucket, the exact key, and the configured expiry.
3. **Negative control:** a non-voice producer (a pose or wardrobe URL) still returns the
   unsigned `publicUrl` form. This is the test that catches a global replacement.
4. Nothing is logged by `signedUrl`.
5. `script_voice_clips` upload stores a key in `url`, not an `https://` value; the list
   response still carries a playable `url` field.
6. Approval preservation: a `/playable` refresh returns the same `approval_id` and the same
   `speaker_identity`, and no write endpoint is invoked during it (asserted by spy, so the
   item 4 guarantee is tested and not merely argued).

**Add — frontend:**

7. `useAudition`: a failing URL triggers exactly one refresh; a second failure of the same
   identifier triggers none. Asserted by call count, so a loop fails the test.
8. `useAudition`: the URL does not appear in any `console.error` argument (spy assertion).
9. Expiry/replay: first URL fails, refresh yields a new one, playback succeeds.
10. Seek recovery: a seek after expiry triggers the same single refresh and resumes near the
    prior position.
11. Legacy clip path through `EpisodeScriptTab` and through `TeleprompterReader` both recover —
    two separate fetch owners, so two tests.
12. Episode Editor preview recovers through the existing `reloadAll`.
13. Teleprompter studio path behaviour is unchanged (regression guard on the preserved
    mechanism).

### Item 9: no migration

Preserved: the production `script_voice_clips` table is **empty** (Evoni, measured), and
`url` is `TEXT NOT NULL`
(`src/migrations/20261020120000-create-teleprompter-remote-and-voice-clips.js:76`). The
constraint is satisfied by storing the key. No migration, no backfill, no dual-format read,
and no concrete requirement for one has emerged. Dropping the now-vestigial column is
optional, separate and not proposed.

### Item 10: coordinated rollout order

Two changes, two approvals, one order. Both remain unauthorized.

1. Close **D4** — Object Ownership, ACL grants, access points, Organizations policy. If ACLs
   are live or an access point is permissive, the policy change would not close D3 and the
   plan stops here.
2. Run the Policy Simulator checks for the production role.
3. Capture the current bucket policy document verbatim, stored outside the repository. The
   production role cannot read the policy, so this is the only recovery copy.
4. Collect the public-media baseline (unauthenticated HEAD per prefix).
5. **Application change first** (files 1-13 plus tests). Under the current bucket-wide grant
   signed URLs work immediately, so this ships safely on its own and is independently
   revertable.
6. Verify checks 5-8 and 10-12 of the matrix: authorized playback and expiry recovery, with
   the policy still unchanged. This is where **D5** closes — an actual signed GET returning the
   object.
7. **Policy change second.** Reverse order would break new Teleprompter recordings in the
   window between the two, because a stored unsigned URL would stop resolving.
8. Verify checks 1-4 and 9: anonymous denial and unchanged public media.

**Rollback.** The application change reverts independently; signed URLs keep working under the
broader grant, so reverting it is safe at any point. The policy change reverts by pasting the
captured document back — immediate, no object or version touched. Reverting the policy restores
the anonymous grant including voice, so it is the right answer to broken public media and the
wrong answer to a voice object still being readable.

### Prerequisites still open

**D1** no isolated development S3 bucket. **D2** ffprobe missing on `i-016395bb5f7a51a0b`.
**D3** effective anonymous read, measured. **D4** sufficiency unestablished. **D5** authorized
retrieval unproven.

Phase 1C remains NO-GO. The `NotResource` policy stays unimplemented until D4 closes. The
key-only cleanup procedure at `2634516ea` stays SUPERSEDED / DO NOT EXECUTE, its
versioning-aware replacement stays a test-data procedure separate from production retention,
and the raw footage and deploy artifact finding stays open and unaddressed by this design.

---

## THREE ACCEPTANCE CONSTRAINTS, VERIFIED IN PLACE (2026-12-06)

Authorized by Evoni, 2026-12-06, as targeted verification of three acceptance constraints —
not a further broad code audit. Nothing implemented. Phase 1C remains NO-GO.

### Constraint 1: no signed URL in logs, including through serialized errors

**Direct logging.** `useAudition.js:39` remains the only site in the codebase that passes an
audio URL to a log. Verified previously across the other four players; unchanged.

**Serialized error objects.** Searched for logs that pass a whole object which could carry a
`url` field (take, clip, row, view, approved) across `components/VoiceStudio/`, `hooks/`,
`components/Teleprompter/` and `components/EpisodeEditor/`. **No such log exists.** Every
message logs an error, a `message` string or a label.

Two residual paths, both small and both worth closing in the same change rather than
argued away:

1. `useLineVoice.js:33` — `console.error('[useLineVoice] clip not loaded:', err)` where `err`
   is whatever `new window.Audio(url)` threw. A constructor failure is an invalid-argument
   error and does not normally embed the source, but the raw error is being serialized, and
   what a browser puts in that message is not under our control.
2. `useLineVoice.js:41` — `err?.message || err`. The fallback serializes a `MediaError`, which
   exposes `code` and `message` only and carries no URL field. Safe as written, but it is the
   same pattern.

**Recommendation:** in both, log `err?.name` and `err?.message` explicitly rather than the
error object. Two lines, same files already in the inventory, no new mechanism. This closes
the "serialized error object" class rather than relying on current browser behaviour.

**Query-string credentials.** A presigned URL carries `X-Amz-Signature` and
`X-Amz-Credential` in its query string, so any disclosure of the URL is a disclosure of the
credential for the remainder of its validity. Two consequences recorded for the test plan:
the spy assertion must check the *whole* argument list of every `console.*` call, not only the
first argument; and a React error boundary or unhandled rejection that serialises props could
disclose a URL by a route no `grep` of log statements will find. Checks 8 and the new spy
assertion cover the log sites; the boundary case is noted as a known residue, not claimed
closed.

### Constraint 2: the single-refresh limit must survive rerenders and remounts

A `useRef` guard survives rerenders but **not** unmount and remount. Measured mount scopes:

| Guard would live in | Mount scope | Survives? |
|---|---|---|
| `useAudition` at `pages/VoiceStudio.jsx:79` | page level; the `vtab` switch between Needs Attention and Dialogue Library re-renders children but does not unmount the page | **Yes** |
| `useApprovedTakes` at `TeleprompterReader.jsx:687` | page level | **Yes** |
| `usePreviewPlayback` in `pages/EpisodeEditor.jsx` | page level | **Yes** |
| `useLineVoice` at `TeleprompterReader.jsx:735` | page level | **Yes** |
| **`VoiceRecordPanel`** at `TeleprompterReader.jsx:1888` | **`<VoiceRecordPanel key={voiceFor} …>`** — the `key` is the line, so moving to another line forces a **full remount** | **No** |

So there is exactly one place the guard would silently reset: a guard held inside
`VoiceRecordPanel` resets every time the reader moves to a different line. Moving between two
lines whose clips have both expired would then issue one refresh per move, indefinitely —
bounded per mount, unbounded over time. `EpisodeScriptTab.jsx:603` renders the same panel
without a `key`, so the two call sites do not even behave alike.

**Requirement:** the guard lives with the **fetch owner**, never with the player.
Specifically, the clip-refresh guard belongs in `TeleprompterReader` and `EpisodeScriptTab`
beside their own `voiceClipsApi.list` calls (`:697`, `:1501`), and `VoiceRecordPanel` reports
failure upward rather than holding any retry state. Keyed by URL, not by line, so a line
revisited after a successful refresh is not re-counted against the old URL.

**Test to add:** simulate repeated playback failures across a remount — mount, fail, remount
with a different `key`, fail again — and assert the refresh call count stays bounded. A test
that only fails twice within one mount would pass against the defective placement, which is
why the remount is the test.

### Constraint 3: authorized retrieval needs an object, and production has none

Recorded: the production Voice Studio tables are **empty**, so there is no voice object in
production to retrieve. D5 cannot be closed by assuming one exists, and no upload is
authorized. Two ways to close it, as a decision rather than a recommendation:

**Option A — presign and retrieve an existing public media object.** Pick one wardrobe or
thumbnail object, have the production role presign a `GetObject` for it, and fetch it. This
proves the full mechanism end to end: the role can sign, the signature is accepted, the
object returns, and the browser can range-request and seek. No upload, no deletion, no
privacy exposure — the object is already world-readable, so retrieving it discloses nothing
that is not already disclosed. What it does **not** prove is prefix-specific behaviour under
the new policy, because the object is not under a voice prefix.

**Option B — one authorized synthetic upload under a voice prefix.** Proves prefix behaviour
as well, and is the only way to test checks 1-3 of the matrix against a real voice key. It
requires an authorized upload, and it inherits the versioning-aware cleanup procedure in full,
including the exact-key capture before Part D and per-version deletion. It cannot run in
development while D1 stands, because the only resolvable bucket is production.

**Assessment:** A closes the mechanism question cheaply and immediately and is sufficient for
D5 as stated ("actual authorized retrieval"). B is needed for the anonymous-denial half of the
matrix, and is better done after D1 is resolved so it can run against a development bucket
instead of production. Treating D5 as A, and the prefix checks as a separate later step, keeps
production free of synthetic voice objects.

### Rollout sequence: preserved for review, not for execution

The application-before-policy order at `7b3613e79` stands unchanged and unexecuted. Its gates
are now explicit: the production access-policy design, test-object availability (constraint 3
above) and the rollback conditions must each be approved before any step runs. Both voice
prefixes remain in scope; public website media remains unchanged.

### What remains, and it is not code

No further broad code audit is required. The outstanding work is the AWS configuration
observations, and nothing in the implementation plan can be approved until D4 closes:

1. **Object Ownership** (bucket → Permissions). `BucketOwnerEnforced` disables ACLs and makes
   the policy the only grant path, which closes most of D4 by itself. `BucketOwnerPreferred`
   or `ObjectWriter` leaves ACLs live and the `NotResource` change would not close D3.
2. **Bucket ACL grants** (same tab) — any `AllUsers` or `AuthenticatedUsers` grant.
3. **S3 Access Points** on the bucket, and Multi-Region Access Points, with each one's policy
   and its own Block Public Access settings.
4. **AWS Organizations** — whether any SCP applies. It cannot grant anonymous access, so it
   matters only if it would deny the production role `s3:GetObject`.
5. **Confirmation that `PublicRead` is the only statement** and carries no `Condition`.
6. **Object Lock** status (Properties tab) — the retention input to the cleanup procedure.
7. **Any CloudFront distribution with this bucket as origin.** Absent from code, which is not
   absence from the account.

Blockers: **D1** no isolated development bucket, **D2** ffprobe missing on
`i-016395bb5f7a51a0b`, **D3** effective anonymous read (measured), **D4** sufficiency
unestablished pending 1-4 above, **D5** authorized retrieval unproven pending constraint 3.

---

## RETRIEVAL TEST DECISION AND REGRESSION SPEC (2026-12-06)

Authorized by Evoni, 2026-12-06: Option A accepted as a limited read-only smoke-test
**proposal**, not for execution. Nothing was executed. Phase 1C remains NO-GO for real-audio
acceptance; the production recording test stays blocked.

### Correction: D5 does not close on Option A

The previous entry said Option A "satisfies D5 as you worded it". That was wrong, and Evoni's
correction is recorded as the governing reading: retrieving a public object establishes that
the signing role can sign and that S3 accepts the signature. It establishes nothing about
retrieving a **private** voice object, because the object retrieved is one anonymous callers
can already read — the signature is not what grants access to it. The two claims were
collapsed and they are distinct.

D5 is therefore split:

- **D5a — signing mechanism.** The role can presign, the signature is accepted, the object
  returns, range requests work. Closable by Option A.
- **D5b — authorized retrieval of a private voice object.** Only closable by Option B, under
  separate authorization, against isolated development storage, after **D1** and **D2** are
  resolved.

Neither is closed. D5b remains the acceptance requirement; D5a is a prerequisite that happens
to be cheap.

### Option A: the smoke-test proposal

Read-only. No upload, no deletion, no policy or IAM change. Not authorized to run.

**Object selection.** Evoni names the exact key. Criteria: an existing object that is already
publicly readable, is not a voice recording, is not raw footage, and is not a deploy artifact
— a wardrobe or thumbnail image. I am not selecting it and am not listing the bucket to find
one; retrieving it discloses nothing that the current grant does not already disclose, which
is the whole reason this object is safe to use.

**Mechanism.** The production box already has `@aws-sdk/client-s3` and
`@aws-sdk/s3-request-presigner`, and signs with the instance role. A short read-only script —
transferred the same way as the storage probe, gzip+base64 with hash verification — would:

1. Presign a `GetObject` for the approved key with a short expiry.
2. Request it and report **status and content-length only**.
3. Repeat with a `Range: bytes=0-1023` header and report the status, to confirm **206 Partial
   Content**. This is the browser-seeking question, answered deterministically rather than by
   observing a player.
4. Optionally sign a second URL with a 60-second expiry, wait for it to lapse, request it
   again and report the status. A 403 there demonstrates expiry behaviour on a nonsensitive
   object, which is evidence the matrix otherwise has to gather from voice objects.

**The script must never print the signed URL.** A presigned URL carries `X-Amz-Signature` and
`X-Amz-Credential` in its query string, so printing it into a terminal or a transcript
discloses a usable credential for the life of the URL. Output is restricted to status codes,
content-length and booleans.

**STOP conditions.** A 403 on step 2 means the role cannot sign a working `GetObject` and the
entire signed-delivery design needs rethinking before anything else proceeds. A 200 on step 2
with a 200 rather than 206 on step 3 means range requests are not being served, and seeking
will not work regardless of expiry handling.

**What it proves:** D5a. **What it does not prove:** D5b, anonymous denial, or anything
prefix-specific.

### Regression test specification

Five tests, mapping one to one onto Evoni's list. All reuse the existing fetch owners; no
second refresh service is created.

**1. Repeated failure on the same URL.** Mount the fetch owner, fail playback, assert exactly
one refresh. Fail the *same* URL again, assert the refresh count is still one. Asserted by
call count on the existing fetch, so a loop fails the test rather than merely being slow.

**2. Switching between dialogue lines and remounting panels.** Mount, fail, change the line so
`<VoiceRecordPanel key={voiceFor}>` (`TeleprompterReader.jsx:1888`) remounts, fail again, and
assert the refresh count stays bounded. This is the test that distinguishes a guard held by the
fetch owner from one held inside the panel, and it is the reason the guard placement is a
requirement and not a preference. Run it for both call sites, since `EpisodeScriptTab.jsx:603`
renders the same panel without a `key` and so remounts on a different trigger.

**3. Refreshing the same recording without changing identity or approval.** After a refresh,
assert the same `approval_id`, the same `speaker_identity`, the same take association and the
same selected recording, with only the URL differing. Assert by spy that **no write endpoint
was called** during recovery — the structural guarantee is that every refresh path is a GET,
and this is where that stops being an argument.

**4. Missing object or revoked access without infinite retries.** Fail, allow the single
refresh, then fail again on the fresh URL. Assert: no further refresh, the existing error
message is surfaced, and the player stops. Covers revoked authorization, a deleted object and
a network failure together, because an `<audio>` error event cannot distinguish them — that
indistinguishability is why one retry is the whole policy.

**5. No signed URLs exposed.** Spy on `console.error`, `console.warn` and `console.log`, and
assert that **no argument in any call** contains the URL or the substrings `X-Amz-Signature`
or `X-Amz-Credential`. Checking every argument rather than the first is deliberate: the risk
is a serialized error or object in a later position. Includes the `useLineVoice.js:33` and
`:41` paths once they log `err?.name` and `err?.message` instead of the raw error.

Each test targets an existing component and an existing fetch. No new hook, no new service, no
global audio-refresh layer.

### Next priority, unchanged

The `NotResource` policy is not approvable until **D4** closes, and D4 is three console
observations plus two confirmations:

1. **Object Ownership** — `BucketOwnerEnforced` means ACLs are disabled and the bucket policy
   is the only grant path, which closes most of D4. `BucketOwnerPreferred` or `ObjectWriter`
   leaves ACLs live as an independent anonymous grant path that `NotResource` would not close.
2. **Bucket ACL grants** — any `AllUsers` or `AuthenticatedUsers` grant.
3. **S3 Access Points** and Multi-Region Access Points, each with its own policy and Block
   Public Access settings.
4. Confirmation that `PublicRead` is the only statement and carries no `Condition`.
5. Whether any AWS Organizations SCP applies — relevant only in the direction of denying the
   production role `s3:GetObject`.

Blockers: **D1** no isolated development S3 bucket. **D2** ffprobe missing on
`i-016395bb5f7a51a0b`. **D3** effective anonymous read, measured. **D4** sufficiency
unestablished. **D5a** signing mechanism unproven. **D5b** private voice object retrieval
unproven, and reserved for isolated development storage after D1 and D2.

---

## AMENDMENT: the two Option A STOP conditions were over-determined (2026-12-06)

Evoni, 2026-12-06. Both corrections accepted; they replace the STOP conditions filed at
`8cfd55581`. Option A remains unexecuted and unapproved pending identification of an exact
nonsensitive public object. Phase 1C remains NO-GO.

### Correction 1: a 403 is a failed retrieval, not a permission finding

The earlier wording — "a 403 on step 2 means the role cannot sign a working `GetObject`" —
infers one cause from a status that has many. A presigned `GetObject` can return 403 for at
least these reasons, and they are not the same problem:

| Error code in the response body | Cause | What it says about `s3:GetObject` |
|---|---|---|
| `SignatureDoesNotMatch` | signing error — wrong region in the signer, altered query string, clock skew on the signing host | nothing |
| `AccessDenied` | authorization — the role's IAM policy, or a bucket-policy `Deny` | this is the permission case |
| `ExpiredToken` / `InvalidToken` | the instance-role session token lapsed, or was omitted from the signature | nothing |
| `InvalidAccessKeyId` | credential resolution picked up something unexpected | nothing |
| `AccessDenied` naming KMS | the object is SSE-KMS encrypted and the role lacks `kms:Decrypt` | `s3:GetObject` may be fine |
| `RequestTimeTooSkewed` | host clock drift | nothing |

**Amended procedure.** On a 403, print the response body's `<Code>` element — not the status
alone — and diagnose in this order: signing (`SignatureDoesNotMatch`,
`RequestTimeTooSkewed`), credential (`ExpiredToken`, `InvalidAccessKeyId`), region (confirm
the signer's region matches the bucket's `us-east-1`), encryption (a KMS mention in the
message), and only then authorization. The conclusion "the role lacks `s3:GetObject`" may be
drawn **only** from a plain `AccessDenied` with the other four excluded. SSE-KMS is worth
naming explicitly: bucket encryption configuration has not been read in this investigation,
and a KMS-encrypted object would fail for a reason that has nothing to do with the policy
design.

### Correction 2: a 200 to a Range request does not disprove seeking

The earlier wording — "a 200 rather than 206 on step 3 means range requests are not being
served" — assumes the header reached S3. A 200 with a full body is equally consistent with
the header never being sent, or being stripped in transit.

**Amended procedure.** Before interpreting the status:

1. Log the request headers the script actually set, so "the header was sent" is observed
   rather than assumed. The script constructs the request, so this is available to it.
2. Check the plain response from step 2 for `Accept-Ranges: bytes`. Its presence establishes
   that the endpoint advertises range support independently of whether one request honoured it.
3. On a 206, confirm `Content-Range` and that the body length matches the requested window —
   a 206 without a correct `Content-Range` is not a working range response.
4. On a 200, report it as **inconclusive** and record which of the three possibilities is
   unexcluded: header not sent, header stripped in transit, or range not honoured. Do not
   conclude seeking is impossible.

### Status of the test structure

Unchanged and accepted as governing: **D5a** the signing mechanism, establishable by Option A.
**D5b** authorized retrieval of a private voice object, establishable only by Option B, under
separate authorization, against isolated development storage, after **D1** and **D2**. Option
A cannot close D5b.

### Next priority

The remaining AWS console evidence for **D4**, in the order Evoni set:

1. **Object Ownership.** `BucketOwnerEnforced` disables ACLs bucket-wide and makes the bucket
   policy the only grant path, which closes most of D4. `BucketOwnerPreferred` or
   `ObjectWriter` leaves ACLs live as an independent anonymous grant path that the
   `NotResource` change would not close.
2. **ACL configuration** — any `AllUsers` or `AuthenticatedUsers` grant on the bucket.
3. **S3 Access Points** and Multi-Region Access Points, each with its own policy and Block
   Public Access settings.
4. Confirmation that `PublicRead` is the only statement and carries no `Condition`.
5. Any AWS Organizations SCP, relevant only in the direction of denying the production role
   `s3:GetObject`.

No further code investigation is outstanding. Blockers: **D1**, **D2**, **D3** (measured),
**D4**, **D5a**, **D5b**.

---

## OBJECT OWNERSHIP MEASURED: the ACL path is closed, D4 narrows (2026-12-06)

Evoni inspected the production bucket's Permissions tab, 2026-12-06. Added to this register
as instructed; no new document. Nothing implemented, no policy, IAM, CORS or infrastructure
change. Phase 1C remains NO-GO.

### Measured

- **Object Ownership: Bucket owner enforced.** AWS confirms ACLs are **disabled** for the
  bucket.
- ACL table shows **no public and no Authenticated Users grants.**
- CORS: `AllowedOrigins: *`; `AllowedMethods: GET, HEAD, PUT, POST`;
  `ExposeHeaders: ETag, Content-Length, Content-Type`; `MaxAgeSeconds: 86400`.

### What this closes

The ACL-based alternative-grant concern is **resolved.** `BucketOwnerEnforced` means ACLs
cannot grant anything bucket-wide, regardless of the account-level and bucket-level Block
Public Access settings being off — `IgnorePublicAcls` becomes irrelevant when there are no
ACLs to ignore. The condition that would have defeated the `NotResource` design is therefore
absent: an object ACL granting `AllUsers` READ cannot exist here.

Consequently the earlier conditional resolves in the favourable direction. From the entry at
`051e7e315`: "If Object Ownership reads BucketOwnerEnforced, items 1 and 2 largely collapse
and the design is sufficient on its own." Item 1 is now closed. Item 2 is not.

### What remains of D4

Per Evoni's instruction not to declare D4 closed:

1. **S3 Access Points** and Multi-Region Access Points — each has its own policy and its own
   Block Public Access settings, and an access point can grant access the bucket policy does
   not. Unassessed.
2. **Confirmation that `PublicRead` is the only statement** and carries no `Condition`.
3. **AWS Organizations** — whether any SCP applies. It cannot grant anonymous access, so it
   matters only in the direction of denying the production role `s3:GetObject`.

Until 1 is answered, the bucket policy is not established as the *only* grant path, which is
the premise the `NotResource` design rests on.

### CORS: recorded, not acted on, and not an authorization mechanism

Evoni's framing is correct and is the governing reading: CORS governs whether a browser lets
*JavaScript on another origin* read a response, never whether the request is authorized. S3
evaluates authorization first; CORS cannot permit a read that the policy denies, and
`AllowedOrigins: *` grants nothing. **No CORS change is proposed.**

Four observations about how the current configuration interacts with the design, none of them
a finding:

1. **Audio playback does not depend on CORS.** An `<audio src="…">` element performs a
   no-CORS media load unless a `crossorigin` attribute is set. None of the five players sets
   one, so signed-URL playback and seeking work irrespective of the CORS rules.
2. **`ExposeHeaders` omits `Accept-Ranges` and `Content-Range`.** Harmless for the players
   above, since they are not CORS-mode requests. It would matter only if some future code
   fetched audio with `fetch()` and needed to read range metadata — worth knowing before
   anyone does that, not worth changing now.
3. **`PUT` and `POST` in `AllowedMethods` with `AllowedOrigins: *` grant no write access.**
   The bucket policy allows anonymous `s3:GetObject` only, so an unauthorized write is refused
   before CORS is consulted. These entries exist so that browser uploads with *authorized*
   credentials work, and they are not a hole.
4. **After the policy change, CORS on the voice prefixes becomes moot** for anonymous callers,
   because there will be no authorized anonymous read for CORS to permit or refuse.

One consequence for the Option A test worth recording: that test runs server-side, as a Node
script on the production box, so it involves no CORS at all. It can establish S3's range
behaviour and cannot establish browser behaviour. The browser-side evidence stays where it
already is — checks 5 through 12 of the verification matrix.

### Unchanged

Both voice prefixes remain in scope: `episodes/*/voice/*` and `episodes/*/voice-clips/*`.
Public-media paths remain untouched, and the negative control in the test plan exists to prove
it. The implementation inventory (13 source files, 1 test file) and the
application-before-policy rollout order stand as filed, unexecuted.

Blockers: **D1** no isolated development S3 bucket. **D2** ffprobe missing on
`i-016395bb5f7a51a0b`. **D3** effective anonymous read, measured. **D4** narrowed — the ACL
path is closed; access points, the single-statement confirmation and Organizations policy
remain. **D5a** signing mechanism unproven. **D5b** private voice object retrieval unproven,
reserved for isolated development storage after D1 and D2.

---

## ACCESS POINTS: none on the bucket (2026-12-06)

Evoni inspected the production bucket's Access Points tab in the AWS console, 2026-12-06.
Added to this register; no new document. Nothing implemented or modified. Phase 1C remains
NO-GO.

### Measured

- **Access Points for general purpose buckets: 0**
- Region: `us-east-1`

### What this closes

The general-purpose access-point question for this bucket is **resolved.** There is no access
point whose own policy or Block Public Access settings could grant a read the bucket policy
does not, so that bypass of the `NotResource` exclusion does not exist.

Combined with the previous entry, two of the three alternative grant paths are now closed by
measurement rather than by argument:

| Alternative grant path | Status |
|---|---|
| Object ACLs | **Closed.** Object Ownership is Bucket owner enforced, so ACLs are disabled bucket-wide |
| S3 Access Points (general purpose) | **Closed.** Zero access points on the bucket |
| Multi-Region Access Points | Open |

### What remains of D4

1. **Multi-Region Access Points.** Listed separately from general-purpose access points in
   the console, and account-scoped rather than per-bucket, so the zero above does not answer
   it.
2. **Confirmation that `PublicRead` is the only statement** in the bucket policy, and that it
   carries no `Condition`. The console observation recorded earlier said "one visible
   statement"; a second statement, or a condition on the one, would change the exclusion's
   reach.
3. **AWS Organizations restrictions.** An SCP cannot grant anonymous access, so it matters
   only in the direction of denying the production role `s3:GetObject` — which would break the
   presigned path rather than leave the exposure open.

Of these, 2 is the one that bears directly on the design: the `NotResource` exclusion operates
on the statement that grants anonymous read, so the exclusion is only as complete as the
assumption that there is exactly one such statement. 1 and 3 are about paths around the
bucket policy rather than within it.

### Unchanged

The `NotResource` change stays unimplemented. Both voice prefixes remain in scope
(`episodes/*/voice/*` and `episodes/*/voice-clips/*`), public-media paths remain untouched,
and the 13-file inventory with the application-before-policy rollout order stands as filed and
unexecuted.

Blockers: **D1** no isolated development S3 bucket. **D2** ffprobe missing on
`i-016395bb5f7a51a0b`. **D3** effective anonymous read, measured. **D4** narrowed to
Multi-Region Access Points, the single-statement confirmation and Organizations policy.
**D5a** signing mechanism unproven. **D5b** private voice object retrieval unproven, reserved
for isolated development storage after D1 and D2.

---

## AMENDMENT: an MRAP is evaluated with the bucket policy, not around it (2026-12-06)

Evoni, 2026-12-06. Corrects the framing of the Multi-Region Access Point item in the previous
two entries. No code investigation, no implementation, no AWS change. Phase 1C remains NO-GO.

### The correction

Earlier entries described access points as a path that "can grant access the bucket policy
does not", and listed Multi-Region Access Points as an independent bypass. Evoni's
instruction is to evaluate the policies **together** rather than assume independence, and that
is the correct reading of how S3 evaluates such a request: for a request made through an
access point, the access point policy **and** the underlying bucket policy must both permit
it. An access point policy does not override a bucket policy; it narrows or delegates within
it.

**Consequence for the design, in the favourable direction.** If both policies must permit,
then an MRAP cannot create anonymous access to a voice object once the bucket policy's grant
no longer covers that object. The `NotResource` exclusion would therefore hold through an MRAP
as well as directly — not because no MRAP exists, but because an MRAP has no power to allow
what the bucket policy does not.

**Confidence, stated plainly.** This is my understanding of the evaluation rule, not a
measurement, and I could not verify it against AWS documentation from this session — the agent
proxy refuses outbound fetches here. It should be confirmed before being relied on as a
closure argument. Until then the MRAP item stays on the D4 checklist for completeness: whether
one exists at all is still worth knowing, and the answer matters for inventory even where it
cannot defeat the exclusion.

### Status of the three remaining D4 items, re-ranked

1. **Complete bucket-policy verification** — now clearly the one that bears on the design.
   The exclusion operates on the statement that grants anonymous read, so its completeness
   depends on there being exactly one such statement, carrying no `Condition`. A second
   statement, or a condition on the one, changes the exclusion's reach directly.
2. **Multi-Region Access Points** — on the checklist for completeness. Per the correction
   above, an MRAP is not expected to be able to bypass the bucket policy, so this is inventory
   rather than a sufficiency risk.
3. **Organization-level restrictions** — recorded per Evoni's instruction as affecting
   **D5a/D5b, not D4.** An SCP cannot grant public access, so it cannot contribute to the
   exposure. It can deny the production role `s3:GetObject`, which would break authorized
   retrieval — the signing mechanism (D5a) or private-object retrieval (D5b), not the
   anonymous-access question.

### Standing

Object ACLs: **resolved** (Bucket owner enforced, ACLs disabled). General-purpose access
points: **resolved** (zero on the bucket). Both on AWS console evidence.

Blockers: **D1** no isolated development S3 bucket. **D2** ffprobe missing on
`i-016395bb5f7a51a0b`. **D3** effective anonymous read, measured. **D4** open on bucket-policy
verification and MRAP inventory. **D5a** signing mechanism unproven, and now also subject to
any SCP. **D5b** private voice object retrieval unproven, reserved for isolated development
storage after D1 and D2.

The `NotResource` change stays unimplemented, both voice prefixes stay in scope, public-media
paths stay untouched, and the 13-file inventory with the application-before-policy rollout
order stands as filed and unexecuted. No further code investigation is outstanding.

---

## MRAP AUTHORIZATION MODEL: documentation-verified (2026-12-06)

Evoni, 2026-12-06. No code investigation, no implementation, no AWS change. Phase 1C remains
NO-GO.

### Documentation-verified behaviour

Evoni verified against AWS documentation that Multi-Region Access Point permissions are
evaluated **alongside** the underlying bucket's permissions, and that an MRAP policy does not
automatically override missing bucket authorization.

- `https://docs.aws.amazon.com/AmazonS3/latest/userguide/MultiRegionAccessPointPermissions.html`
- `https://docs.aws.amazon.com/AmazonS3/latest/userguide/CreatingMultiRegionAccessPoints.html`

This **lifts the confidence flag** placed on the previous entry at `7a737df8d`, where the
evaluation rule was recorded as my understanding rather than verified fact because the agent
proxy refuses outbound fetches from this session. It is now documentation-verified.

**Recorded as a separate thing from inventory.** Documentation-verified: an MRAP cannot grant
anonymous access to a voice object once the bucket policy's grant no longer covers it.
**Still unmeasured:** whether any MRAP exists on this account at all. The first is a property
of the authorization model; the second is a fact about the account. Neither substitutes for
the other, and the inventory item stays open on its own terms.

### The distinction to preserve: same-account IAM authorization versus anonymous access

This asymmetry is why the design works, and it is worth stating exactly because the withdrawn
alternative failed on it.

- **Same-account principals.** A request by `episode-prod-backend-role` is authorized if
  *either* its identity (IAM) policy *or* the resource (bucket) policy allows it, provided no
  explicit `Deny` applies. The role therefore does not depend on the bucket policy's
  `PublicRead` statement for its own access.
- **Anonymous requests.** An anonymous caller has no identity policy. The resource policy is
  the *only* thing that can authorize it. Remove the grant and there is nothing left to
  authorize the request.

Two consequences:

1. **Excluding the voice prefixes from the `Allow` removes anonymous authorization completely
   while leaving the role's IAM-based authorization untouched.** The presigned path continues
   to work not by exemption but because it never depended on that statement.
2. **This is precisely why the conditioned `Deny` was the riskier design.** An explicit `Deny`
   overrides an IAM `Allow`, so a `Deny` that matched the role — through a mis-specified
   condition key — would have broken ADMIN playback. An exclusion from an `Allow` cannot do
   that, because it removes a grant rather than adding a prohibition. The design that survived
   Evoni's decision 3 is also the one that cannot fail in the direction that breaks authorized
   access.

### Final D4 priority

One item bears on the design: **confirm the full existing bucket policy contains only the
previously observed `PublicRead` statement, with no additional conditions and no additional
grants.** The exclusion operates on that statement, so its completeness rests on there being
exactly one, unconditioned.

Remaining alongside it, neither a sufficiency risk: **MRAP inventory** (per the model above,
it cannot bypass the bucket policy) and **Organization-level restrictions** (recorded as
bearing on D5a/D5b, since an SCP cannot grant public access but can deny the role
`s3:GetObject`).

Resolved on AWS console evidence: Object ACLs (Bucket owner enforced, ACLs disabled) and
general-purpose access points (zero on the bucket).

### Standing

Blockers: **D1** no isolated development S3 bucket. **D2** ffprobe missing on
`i-016395bb5f7a51a0b`. **D3** effective anonymous read, measured. **D4** open on full
bucket-policy verification, with MRAP inventory outstanding as inventory. **D5a** signing
mechanism unproven, subject to any SCP. **D5b** private voice object retrieval unproven,
reserved for isolated development storage after D1 and D2.

The `NotResource` change stays unimplemented. Both voice prefixes stay in scope
(`episodes/*/voice/*` and `episodes/*/voice-clips/*`), public-media paths stay untouched, and
the 13-file inventory with the application-before-policy rollout order stands as filed and
unexecuted. No code investigation is outstanding.

---

## CORRECTION: the role's independent permission is unverified, and is a prerequisite (2026-12-06)

Evoni, 2026-12-06. Overturns a claim made in the entry at `c8533e818`. No implementation, no
infrastructure change. Phase 1C remains NO-GO.

### What was claimed, and why it does not hold

The previous entry stated that `episode-prod-backend-role` "never depended on the `PublicRead`
statement for its own access", and concluded that the exclusion "cannot fail in that
direction" — the direction being breaking authorized ADMIN playback.

That conclusion does not follow. `Principal: "*"` in a resource policy includes **authenticated
principals**, not only anonymous ones. So the existing `PublicRead` statement may itself be a
source of the role's `s3:GetObject` authorization. The same-account rule — allowed if *either*
the identity policy or the resource policy permits — cuts both ways: it means the role *can* be
authorized by IAM alone, not that it *is*.

**Consequence.** If the `PublicRead` statement is the role's only source of `GetObject`
authorization on those keys, then excluding the voice prefixes from it removes the role's
authorization as well, and ADMIN playback breaks along with anonymous access. The failure mode
I described the design as structurally incapable of is in fact available to it. It remains
true that an exclusion is safer than an explicit `Deny` — a `Deny` overrides an IAM `Allow`,
whereas an exclusion merely withdraws a grant that may or may not have been load-bearing — but
"safer" is not "incapable", and the claim as filed was too strong.

### Recorded, as Evoni specified

1. **`NotResource` removes the specified voice objects from the existing public `Allow`.** That
   is the whole of what it does: it withdraws a grant. It adds no prohibition.
2. **Presigned private-object retrieval remains dependent on independently verified
   permissions of the signing role.** Not on the authorization model, and not on the exclusion
   design. On a measurement that has not been taken.
3. **D5b remains open until actual private-object retrieval succeeds.** No argument from the
   evaluation model closes it.

### This also weakens Option A further

A presigned request for a *public* object is evaluated as the role, and would be allowed by the
`PublicRead` statement whether or not the role holds independent IAM permission. So a
successful Option A establishes that the signing mechanism works end to end — signature
accepted, object returned, range honoured — and establishes **nothing** about whether the role
is independently authorized. D5a keeps its original meaning and no more.

### The new prerequisite observation

Verifying the role's independent permission is now a **prerequisite to implementation
approval**, not a nice-to-have, because the design's safety for ADMIN playback depends on it.
Two console routes, either sufficient, both read-only:

- **IAM Policy Simulator, identity-only.** Evaluate `s3:GetObject` for
  `episode-prod-backend-role` against a voice key **without supplying a resource policy**. The
  simulator then evaluates the identity policies alone, which is exactly the question: does the
  role have the permission independently of the bucket policy? An `allowed` answer there is the
  evidence. (The earlier simulator step at `051e7e315` supplied the proposed resource policy,
  so it answers a different question and cannot substitute.)
- **Read the role's attached policies** in the IAM console and confirm an `s3:GetObject` grant
  covering `episodes/*` or the bucket.

If the role turns out **not** to have independent permission, the implementation plan changes:
the exclusion alone would break ADMIN playback, and an IAM grant to the role would have to
accompany it. That would be an IAM change, which is separately gated and not authorized — and
it is better discovered now than from check 5 of the verification matrix.

### Retained: policy-validation requirement for `Allow` + `NotResource`

AWS warns that combining `Allow` with `NotResource` can unintentionally broaden resource scope,
and that warning is retained as a standing requirement rather than dismissed because this
particular use is narrowing. The mechanism of the risk here is specific and worth naming:
`NotResource` means *allow everything except the listed ARNs*, so the policy is **fail-open by
construction**. Any prefix added to the bucket in future is anonymously readable unless someone
remembers to extend the exclusion list. The current bucket-wide `Allow` has the same property,
so this is not a regression — but it is a property the design inherits rather than fixes.

Validation requirements:

1. Before the change, confirm the exclusion ARNs match the key shapes both voice writers
   actually produce (`voiceStudioService.js:332`, `scriptVoiceClipsService.js:227`).
2. After the change, the post-change matrix checks 1-4 are the validation: voice keys denied,
   every public prefix unchanged against its baseline.
3. A standing review rule: any new private-media prefix must be added to the exclusion list at
   the time it is introduced, because the policy will not fail closed on its own. This belongs
   with the write paths, which is why the earlier entry noted that the policy and the write
   paths should be reviewed together whenever either changes.
4. The longer-term alternative remains a narrowed `Allow` enumerating public prefixes, which
   fails closed. It was excluded for Phase 1C because the enumeration cannot be proven complete
   (20+ top-level prefixes, and `episodes/` mixing public and private). That trade-off is
   recorded, not resolved.

### Standing

Blockers: **D1** no isolated development S3 bucket. **D2** ffprobe missing on
`i-016395bb5f7a51a0b`. **D3** effective anonymous read, measured. **D4** open on full
bucket-policy verification, with MRAP inventory outstanding. **D5a** signing mechanism
unproven. **D5b** private-object retrieval unproven and not closable by argument. **New
prerequisite:** the signing role's independent `s3:GetObject` permission, unverified.

The `NotResource` change stays unimplemented. Both voice prefixes stay in scope, public-media
paths stay untouched, and the 13-file inventory with the application-before-policy rollout
order stands as filed and unexecuted.

---

## IDENTITY-ONLY AUTHORIZATION CHECK: specification, not execution (2026-12-06)

Evoni, 2026-12-06. Specification only. **Not executed**, and not to be executed without
separate authorization and existing available credentials. No broader production permission is
requested to perform it. Phase 1C remains NO-GO.

### The evaluation to run

| Parameter | Value |
|---|---|
| Principal | `episode-prod-backend-role` (the actual production role, taken from the instance profile measured earlier) |
| Action | `s3:GetObject` |
| Resource 1 | `arn:aws:s3:::<BUCKET>/episodes/00000000-0000-0000-0000-000000000000/voice/sources/<64-hex>.wav` |
| Resource 2 | `arn:aws:s3:::<BUCKET>/episodes/00000000-0000-0000-0000-000000000000/voice-clips/<uuid>.webm` |
| Resource policy | **none supplied** — this is the whole point of the check |
| Also applied | the role's identity policies (managed and inline) and any permissions boundary |

The resource ARNs deliberately use a non-existent episode id. The simulator does not require
the object to exist, so nothing is enumerated and no real recording is referenced. Both voice
prefixes are covered because they are governed by different writers
(`voiceStudioService.js:332`, `scriptVoiceClipsService.js:227`) and could in principle be
covered by different identity statements.

This is a **different question** from the simulator step filed at `051e7e315`, which supplied
the proposed resource policy. That one asks "is the request allowed under the new policy"; this
one asks "is the role authorized without any resource policy at all". The first cannot
substitute for the second.

### How to read the result

| Decision | Meaning | Consequence |
|---|---|---|
| `allowed` | an identity policy grants it | the exclusion does not remove the role's authorization; ADMIN playback survives the policy change |
| `implicitDeny` | no identity statement grants it | the role's current access comes from `PublicRead`. **The exclusion would break ADMIN playback**, and an IAM grant must accompany it |
| `explicitDeny` | something actively denies it | must be located and understood before any further step; a `Deny` will also override any grant added later |
| denied with a boundary named | a permissions boundary caps it | the boundary must be widened as well as any policy, which is a larger change than a role policy edit |

**Report the responsible policy, not just the decision** — the simulator names the matched
statement and its source policy, and whether that policy is AWS-managed, customer-managed or
inline determines what the smallest correction would even look like.

**An `allowed` is not proof of live private-object retrieval.** Recorded as Evoni specified. It
establishes identity-based authorization in the simulator's model only. **D5a** (signing
mechanism) and **D5b** (actual private-object retrieval) remain separate acceptance
requirements, and neither closes on this result.

### A limitation of the method, stated rather than glossed

Evoni's specification asks for "applicable identity policies, permission boundaries and
supported organizational controls". The first two are supported by the simulator. **Service
control policies are generally not evaluated by the IAM Policy Simulator**, so an `allowed`
here does not exclude an SCP denying the role `s3:GetObject` in the live account. That residual
is exactly the SCP item already recorded against D5a/D5b, and it is only settled by a real
retrieval — which is another reason D5b cannot be closed by simulation.

### What the evidence already suggests, marked as inference

The existing `PublicRead` statement grants `s3:GetObject` **only**. It grants no `PutObject`.
Yet production uploads to this bucket work — wardrobe images, raw clips, poses are written by
the running application. Therefore the role must hold an identity policy granting
`s3:PutObject` on this bucket, because no other source could authorize those writes.

So an S3 identity policy on the role almost certainly exists. Whether its action list includes
`s3:GetObject`, and whether its resource scope reaches `episodes/*`, is the open question — and
it is the policy to look at first. This is **inference from observed application behaviour, not
measurement**, and it predicts where to look rather than what will be found.

### Contingency: the smallest permission correction, if authorization is absent

Proposed for separate approval only. **Nothing is added automatically**, and this is not a
request to make the change.

If the simulation returns `implicitDeny`, the minimal correction is a customer-managed or
inline statement on `episode-prod-backend-role` granting `s3:GetObject` on exactly the two
voice prefixes:

```
arn:aws:s3:::<BUCKET>/episodes/*/voice/*
arn:aws:s3:::<BUCKET>/episodes/*/voice-clips/*
```

Deliberately excluded from that correction, each for a reason:

- **Not the whole bucket, and not `episodes/*`.** The role's read need for the signed-delivery
  design is these two prefixes. Anything broader is scope it did not previously require.
- **No `s3:ListBucket`.** A presigned `GetObject` for a known key does not need it, and
  granting it would also change S3's 403-versus-404 behaviour for the role.
- **No `s3:GetObjectVersion`.** Playback reads current versions. Versioned reads belong to the
  cleanup procedure, which is separately gated.
- **No write or delete actions.** Uploads already work by the inference above.

If instead a permissions boundary is responsible, the correction is larger than a role policy
edit and should be assessed separately rather than folded into this one.

**Sequencing note.** If the correction turns out to be needed, it is an IAM change and
therefore gated, and it must land **before** the policy change — otherwise the exclusion
removes the role's only grant and ADMIN playback breaks in the window between them. That would
make the rollout three ordered steps rather than two: IAM grant, application change, policy
change.

### Standing

Blockers: **D1** no isolated development S3 bucket. **D2** ffprobe missing on
`i-016395bb5f7a51a0b`. **D3** effective anonymous read, measured. **D4** open on full
bucket-policy verification, MRAP inventory outstanding. **D5a** signing mechanism unproven.
**D5b** private-object retrieval unproven, not closable by simulation. **Prerequisite:** the
role's independent `s3:GetObject` authorization, unverified, specification above.

The `NotResource` change stays unimplemented. Both voice prefixes stay in scope, public-media
paths stay untouched, and the 13-file inventory stands as filed and unexecuted.

---

## AMENDMENT: SCPs are supported by the simulator, and implicitDeny proves less than claimed (2026-12-06)

Evoni, 2026-12-06. Amends the specification at `b90299131`. Specification update only — no
investigation, no execution, no IAM change. Phase 1C remains NO-GO.

### Correction 1: service control policies are supported

The previous entry stated that "service control policies are generally not evaluated by the
IAM Policy Simulator". Evoni reports that AWS expanded the simulator to support SCPs on
**30 July 2026**, per
`https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_testing-policies.html`.

That statement is withdrawn. It reflected behaviour that was accurate before that date and is
no longer current — this session's model knowledge ends in May 2026, and the agent proxy
refuses outbound fetches, so I could not have checked it and did not flag it as unverified
when I should have. Recorded as Evoni's documentation-verified correction; I cannot
independently confirm it from this session.

**Amended specification:** include applicable SCPs in the simulation where the available
interface supports them. Document explicitly:

- whether the interface used offered SCP evaluation, and whether it was enabled for the run;
- any context the simulation could not model — resource-policy interaction (deliberately
  omitted here), session policies, tags or condition keys that depend on live request context;
- that an `allowed` with SCPs evaluated is stronger evidence than one without, and still not
  proof of live retrieval.

The SCP residual previously recorded against D5a and D5b is narrowed accordingly, but not
removed: a simulation with SCPs included addresses the org-control question, while live
retrieval remains the only evidence that the whole authorization chain works in practice.

### Correction 2: `implicitDeny` does not identify the current authorization source

The previous entry's result table said `implicitDeny` means "the role's current access comes
from `PublicRead`". That overreaches. `implicitDeny` establishes only that **no identity
statement grants the action in the simulated model.** It does not establish where live
authorization comes from, or that any live authorization exists at all — the role may never
have retrieved an object under those prefixes, since the production voice tables are empty.

**Amended result distinctions**, as Evoni specified:

| Decision | What it establishes | What it does not |
|---|---|---|
| `allowed` | simulated independent authorization exists | **not proof of live retrieval.** D5a and D5b both stay open |
| `implicitDeny` | no sufficient simulated `Allow` | **does not establish that `PublicRead` is the current authorization source.** The exclusion becomes a risk to investigate, not a diagnosis |
| `explicitDeny` | something actively denies the action | **identify the responsible policy or restriction before proposing any remediation.** A `Deny` will also override a grant added later |

An `implicitDeny` therefore changes the question rather than answering it: it means the role's
authorization for these prefixes is not established by identity policy, and the next step is to
determine what — if anything — currently authorizes it, before the exclusion is approved. The
inference recorded at `b90299131` (that an S3 identity policy granting `PutObject` must exist,
since production uploads work and `PublicRead` grants only `GetObject`) remains an inference
and is not promoted by either outcome.

### Unchanged in the specification

Principal `episode-prod-backend-role`. Action `s3:GetObject`. **Both** voice prefixes, with
representative ARNs under a non-existent episode id so nothing is enumerated:
`episodes/*/voice/*` and `episodes/*/voice-clips/*`. **No resource-policy grant supplied** —
that omission is the purpose of the check and distinguishes it from the simulator step at
`051e7e315`. Identity policies, permissions boundaries, and now SCPs where supported. The
responsible policy and its type are reported alongside the decision.

The contingency correction at `b90299131` stands as proposed-for-separate-approval only:
`s3:GetObject` on exactly the two voice prefixes, excluding bucket-wide and `episodes/*` scope,
`s3:ListBucket`, `s3:GetObjectVersion` and all write actions. If needed it lands before the
policy change, making the rollout three ordered steps.

### Standing

**D5a** and **D5b** stay open until their own acceptance tests succeed; neither closes on a
simulation result. Blockers: **D1**, **D2**, **D3** (measured), **D4** open on full
bucket-policy verification with MRAP inventory outstanding, **D5a**, **D5b**, and the
independent-authorization prerequisite.

The `NotResource` change stays unimplemented. Both voice prefixes stay in scope, public-media
paths stay untouched, and the 13-file inventory stands as filed and unexecuted.

---

## COMPLETE BUCKET POLICY VERIFIED: one statement, no condition, no deny (2026-12-06)

Evoni inspected and supplied the complete production bucket policy, 2026-12-06. Added to this
register as instructed; no new document. No bucket policy, IAM, application or infrastructure
change. Phase 1C remains NO-GO.

### Measured

- **Exactly one statement:** `PublicRead`
- Effect: `Allow`
- Principal: `*`
- Action: `s3:GetObject`
- Resource: all objects in the production bucket
- **No `Condition`**
- **No additional `Allow` statements**
- **No explicit `Deny` statements**

### What this closes, and what it confirms

The complete-bucket-policy verification item in **D4 is closed.** The `NotResource` proposal
now has a confirmed baseline rather than an assumed one.

Four consequences follow from the specifics, and each had been carried as an assumption until
now:

1. **The exclusion's completeness premise holds.** The design operates on the statement that
   grants anonymous read. There is exactly one such statement, so excluding the two voice
   prefixes from it leaves no second grant to reach them.
2. **No `Condition` means the grant's reach is exactly its `Resource`.** Earlier entries
   flagged that a condition on the statement would change the exclusion's reach. It does not
   exist.
3. **No explicit `Deny` anywhere in the policy.** This matters twice: nothing currently
   overrides the role's authorization, and nothing would override a grant added later if the
   contingency IAM correction turns out to be needed.
4. **After the exclusion, anonymous voice reads fall to default deny.** With no other `Allow`
   in the policy and no identity policy available to an anonymous caller, there is nothing left
   to authorize the request — which is the structural mechanism the design relies on, now
   resting on a verified policy rather than a described one.

**It also sharpens the open prerequisite.** A single `Principal: *` statement granting
`s3:GetObject` on every object is exactly the shape that could be supplying
`episode-prod-backend-role`'s read authorization today. The policy baseline does not answer
whether it is — that remains the identity-only check — but it confirms the baseline is
consistent with that possibility, which is why the prerequisite is a prerequisite.

### The two voice prefixes, in their literal form

Recorded explicitly because the asterisks are consumed as emphasis in some renderings, and
these strings would eventually be transcribed into a policy document:

```
episodes/*/voice/*
episodes/*/voice-clips/*
```

Both remain in scope. `voice-clips` is **not** matched by `episodes/*/voice/*` — the hyphen
makes it a distinct path segment — so both ARNs are required, and a single-prefix exclusion
would leave every Teleprompter line recording readable.

Public website media and all existing recording systems remain preserved and untouched. No new
audio system, recorder, endpoint, worker, migration or infrastructure.

### D4 status

| Item | Status |
|---|---|
| Object ACLs | **Closed** — Bucket owner enforced, ACLs disabled |
| General-purpose access points | **Closed** — zero on the bucket |
| Complete bucket-policy verification | **Closed** — this entry |
| MRAP inventory | Open; per the documentation-verified model it cannot bypass the bucket policy, so it is inventory rather than a sufficiency risk |
| Organization-level restrictions | Reassigned to D5a/D5b — an SCP cannot grant public access, only deny the role |

### Next priority

Independent IAM authorization for `episode-prod-backend-role` on both voice prefixes, by
read-only policy inspection or the simulation specified at `b90299131` and amended at
`27a215baa` — **subject to separate authorization**, which has not been given, and not to be
run without existing available credentials.

Per the inference recorded earlier, the place to look first is the role's existing S3 identity
policy: `PublicRead` grants `GetObject` only and no `PutObject`, yet production uploads to this
bucket work, so an identity policy granting `PutObject` must exist. Whether its action list
includes `GetObject` and whether its resource scope reaches these prefixes is the question.
That remains inference, not measurement.

### Standing

Blockers: **D1** no isolated development S3 bucket. **D2** ffprobe missing on
`i-016395bb5f7a51a0b`. **D3** effective anonymous read, measured. **D4** reduced to MRAP
inventory. **D5a** signing mechanism unproven. **D5b** private-object retrieval unproven.
**Prerequisite:** the role's independent `s3:GetObject` authorization, unverified.

The `NotResource` change stays unimplemented, and the 13-file inventory with the
application-before-policy rollout order — three ordered steps if the IAM contingency is needed
— stands as filed and unexecuted.

---

## IDENTITY-POLICY ALLOW CONFIRMED: the prerequisite closes, the contingency is withdrawn (2026-12-06)

Evoni inspected `episode-prod-backend-role` in the AWS IAM console, 2026-12-06. Added to this
register; no new document. No code, policy, IAM or infrastructure change. Phase 1C remains
NO-GO.

### Measured

- **Permissions boundary: not set.**
- Inline policy: `episode-prod-application-access`
- Statement: `S3DevBucketObjects`
- Effect: `Allow`
- Actions include `s3:GetObject`
- Resource includes the complete production storage bucket object ARN with wildcard suffix
- **Both voice prefixes fall within that resource** — `episodes/*/voice/*` and
  `episodes/*/voice-clips/*`

### What closes

**The independent-authorization prerequisite is closed.** The role holds an identity-policy
`Allow` for `s3:GetObject` covering both voice prefixes, from a source entirely separate from
the bucket policy. No permissions boundary caps it.

**The contingency IAM grant proposed at `b90299131` is withdrawn as unnecessary.** It is not
to be added, and the existing `S3DevBucketObjects` statement is not to be duplicated or
narrowed. Recorded so that a later reader does not implement a proposal that measurement has
made moot.

**It also resolves a thread that ran wrong twice in this document.** At `c8533e818` I claimed
the role "never depended on the `PublicRead` statement", which Evoni correctly overturned at
`32681e099`: `Principal: "*"` includes authenticated principals, so the bucket policy could
have been the role's only source of authorization. The claim is now supportable — but on
measurement rather than inference, and only for the identity-`Allow` half. The earlier
reasoning was right about the mechanism and wrong to assert the fact before it was measured.
The inference recorded at `b90299131` — that an S3 identity policy must exist because uploads
work while `PublicRead` grants only `GetObject` — was correct in predicting where to look, and
the statement found is that policy.

**Consequence for the design:** excluding the voice prefixes from the bucket policy's `Allow`
cannot remove the role's authorization, because that authorization comes from a different
policy. The failure direction that worried us — the exclusion breaking ADMIN playback — is
closed at the identity-policy level.

### The three-way distinction, as Evoni specified

1. **Identity-policy `Allow` — confirmed.** Measured above.
2. **Effective authorization — still open.** An `Allow` is necessary, not sufficient. It
   remains subject to any applicable explicit `Deny` (an identity-policy `Deny` overrides an
   `Allow`, as does a resource-policy one — and the bucket policy is confirmed to contain
   none), organization controls, object encryption requiring a key permission the role may not
   hold, and runtime condition keys the console does not show.
3. **Actual private-object retrieval — untested, under D5b.** No policy reading closes it. A
   real signed GET must return a real private voice object.

### A naming hazard worth recording

The statement is named `S3DevBucketObjects` and grants access to **production** storage. This
is the third instance of the same hazard in this project: the RDS instance
`episode-control-dev` is the production database, the S3 bucket
`episode-metadata-storage-dev` is production asset storage, and now the IAM statement granting
access to it is named for `Dev` as well. Nothing is wrong with the permission; the name invites
a future reader to assume it is safe to change. No rename is proposed — renaming the statement
is a policy edit and is not authorized — but it belongs in the record alongside the other two.

### The next bounded checks

**1. The `episode-prod-deny-secret-reads` policy.** What matters is not the name but the shape.
Look for:

- any `Deny` whose `Action` is `s3:GetObject`, `s3:*` or a pattern reaching it;
- any `Deny` using `NotAction` or `NotResource`. These are the dangerous shapes: a `Deny` with
  `NotResource` denies everything *except* what is listed, so if S3 is not in that list the
  statement would deny these reads even though its name suggests it only concerns secrets;
- any `Condition` on such a statement, since a condition that is satisfied at runtime but not
  visible in the console would produce exactly the intermittent failure the matrix is designed
  to catch.

An identity-policy `Deny` overrides the `Allow` just measured, so this check is the other half
of item 2 above.

**2. The bucket's default encryption configuration.** The outcome determines whether anything
further is needed:

| Default encryption | Implication for presigned retrieval |
|---|---|
| SSE-S3 (`AES256`) | nothing further; no key permission involved |
| SSE-KMS with the AWS managed `aws/s3` key | the key policy grants account principals through S3, so this ordinarily works without a separate IAM `kms` grant — but it should be confirmed rather than assumed |
| SSE-KMS or DSSE-KMS with a customer managed key | the role needs `kms:Decrypt`, and **both** the key policy and an IAM grant must permit it. If absent, a presigned GET fails with 403 for a reason unrelated to S3 permissions |

This is the SSE-KMS branch added to the 403 diagnostics at `a52d467a8`, and it is why that
amendment mattered: a KMS failure and an S3 authorization failure are the same status code.
Note that the *role* is the principal for a presigned GET, so it is the role's `kms:Decrypt`
that applies — the browser only presents the signature.

**3. MRAP inventory** — preserved as open. Per the documentation-verified evaluation model it
cannot bypass the bucket policy, so it remains inventory rather than a sufficiency risk.

### Standing

Blockers: **D1** no isolated development S3 bucket. **D2** ffprobe missing on
`i-016395bb5f7a51a0b`. **D3** effective anonymous read, measured. **D4** reduced to MRAP
inventory. **D5a** signing mechanism unproven. **D5b** private-object retrieval unproven.
**Prerequisite: closed.**

The `NotResource` proposal and the application plan are unchanged pending final approval —
13 source files, 1 test file, application before policy, now back to **two** ordered steps
rather than three since the IAM contingency is withdrawn. Both voice prefixes in scope, public
website media and all existing recording systems preserved.

---

## DENY POLICY REVIEWED: no S3 action, and none of the dangerous shapes (2026-12-06)

Evoni inspected the complete `episode-prod-deny-secret-reads` inline policy on
`episode-prod-backend-role`, 2026-12-06. Added to this register; no new document. No IAM
permission added, no AWS change. Phase 1C remains NO-GO.

### Measured

One statement:

- Sid: `DenySecretReads`
- Effect: `Deny`
- Actions: `secretsmanager:GetSecretValue`, `ssm:GetParameter*`
- Resource: `*`
- **No S3 action**

Permissions boundary: **not set** (confirming the previous entry).

### What this closes

The check specified at `ddfac7657` asked after the policy's *shape*, not its name. All three
dangerous shapes are absent:

| Shape to look for | Found |
|---|---|
| `Deny` on `s3:GetObject`, `s3:*` or a pattern reaching it | **No.** Actions are enumerated and confined to Secrets Manager and SSM Parameter Store |
| `Deny` using `NotAction` or `NotResource` | **No.** The statement uses positive `Action` and `Resource` |
| A `Condition` producing an intermittent runtime deny | **No.** No condition present |

`Resource: *` is broad but harmless here, because the `Action` list is the limiting factor: a
`Deny` applies only to the actions it names. This is the inverse of the `NotAction` hazard —
broad resource with narrow actions denies narrowly, whereas narrow resource with `NotAction`
would deny almost everything.

**Together with the verified `s3:GetObject` Allow in `episode-prod-application-access`, the
reviewed role-specific inline policies do not deny S3 voice-object reads.** Recorded in
Evoni's words, including their scope.

### One residual in that scope, worth naming

The finding covers the role's **inline** policies. Whether any **attached managed policies**
(AWS-managed or customer-managed) are present on the role has not been stated, and a `Deny` in
one would override the measured `Allow` exactly as an inline `Deny` would. The role's
Permissions tab lists both kinds together, so this is a single glance rather than a new
investigation — and if the tab showed only the two inline policies, saying so closes it
outright.

Not raised as a doubt about the finding, but because "the reviewed role-specific inline
policies" is a precise scope and the register should not later be read as "no policy denies
it".

### Effective authorization: what is left

1. **Identity-policy `Allow`** — confirmed (`ddfac7657`).
2. **Identity-policy `Deny`** — none in the inline policies; attached managed policies
   unenumerated, per above.
3. **Resource-policy `Deny`** — none; the complete bucket policy has no `Deny` statement at
   all (`723123913`).
4. **Permissions boundary** — not set.
5. **Organization controls** — open. An SCP cannot grant public access, so it bears on
   authorized retrieval rather than on the exposure.
6. **Encryption** — open. The bucket's default encryption configuration still decides whether
   a `kms:Decrypt` permission is involved; the outcome table is at `ddfac7657`.
7. **Runtime conditions** — not visible to policy reading; only live retrieval exercises them.

Items 5, 6 and 7 are precisely why **D5b stays open until actual private-object retrieval
succeeds.** Four of the seven are now closed by measurement, which is progress on the
authorization chain and not a substitute for exercising it.

### Standing

Blockers: **D1** no isolated development S3 bucket. **D2** ffprobe missing on
`i-016395bb5f7a51a0b`. **D3** effective anonymous read, measured. **D4** reduced to MRAP
inventory. **D5a** signing mechanism unproven. **D5b** private-object retrieval unproven.

Next bounded evidence: the bucket's default encryption configuration, the MRAP inventory, and
— if it is not already answered by the Permissions tab — whether any managed policy is attached
to the role.

The `NotResource` proposal and the application plan are preserved unchanged: 13 source files,
1 test file, application before policy, two ordered steps. Both voice prefixes in scope, public
website media and all existing recording systems preserved. No IAM permission is proposed, and
the withdrawn contingency grant stays withdrawn.

---

## MANAGED-POLICY INVENTORY: complete, and the residual is withdrawn (2026-12-06)

Evoni, 2026-12-06. Corrects the residual raised at `2f4ecbd43`. No IAM change, no duplicate
grant. Phase 1C remains NO-GO.

### Measured — the complete policy inventory for `episode-prod-backend-role`

| Policy | Type |
|---|---|
| `AmazonSSMManagedInstanceCore` | **AWS managed** |
| `episode-prod-application-access` | customer inline |
| `episode-prod-deny-secret-reads` | customer inline |

Permissions boundary: **not set.**

**The managed-policy inventory is complete and is not to be recorded as unknown.** The
residual I raised at `2f4ecbd43` — that an attached managed policy might exist and might carry
a `Deny` — was already answered by the earlier console evidence, which I had read as covering
inline policies only. An AWS managed policy **is** present, and the inventory is three
policies in total.

What remains strictly open from that residual is narrower than I framed it: whether
`AmazonSSMManagedInstanceCore` contains any statement affecting S3 voice-object reads. My
recollection is that this policy is `Allow`-only — it grants the SSM agent its channel and
related permissions — but that is training recollection, not measurement, and it is visible in
the console if confirmation is wanted. **No inference beyond the evidence:** what is measured
is that the inventory is complete and that the reviewed inline policies allow `s3:GetObject`
and deny no S3 action.

No IAM permission is proposed. The contingency grant withdrawn at `ddfac7657` stays withdrawn,
and `S3DevBucketObjects` is not to be duplicated.

### Next evidence: bucket default encryption, and the distinction Evoni drew

**Bucket default encryption and per-object encryption are different facts, and the register
should not conflate them.**

- **Bucket default encryption** is applied at PUT time to objects written *after* it was set.
  Reading it tells you what a **new** object will get.
- **Existing objects keep the encryption they were written with.** A bucket whose default is
  SSE-KMS today can hold objects stored under SSE-S3, and the reverse.

Which one matters depends on which question is being asked, and they are not the same question:

| Question | Which fact answers it |
|---|---|
| Would a **new** voice recording be KMS-encrypted, and so need `kms:Decrypt` for playback? | **Bucket default.** And since the production voice tables are empty, there are no existing voice objects — so for voice, the default is the whole answer |
| Would the **Option A** public object retrieve successfully? | **That object's own encryption**, not the bucket default. A pre-existing object may differ |
| Could a 403 in Option A be a KMS failure rather than an authorization failure? | That object's own encryption, which is why the 403 diagnostics at `a52d467a8` list KMS as a distinct branch |

A useful consequence for the Option A specification: `HeadObject` reports an object's
`x-amz-server-side-encryption` and, for KMS, its key id — **without retrieving the object's
contents.** So the Option A script can report the chosen object's actual encryption alongside
its status and content-length, at no additional privacy cost and with no new request type. That
is added to the specification rather than left to be inferred from a 403.

The outcome table for the bucket default stands as filed at `ddfac7657`: SSE-S3 needs nothing
further; the AWS managed `aws/s3` key ordinarily works without a separate IAM `kms` grant but
should be confirmed rather than assumed; a customer managed key requires `kms:Decrypt` permitted
by **both** the key policy and IAM.

### Standing

Effective authorization, by link:

1. Identity-policy `Allow` — **confirmed** (`ddfac7657`).
2. Inline identity `Deny` — **none** (`2f4ecbd43`).
3. Managed-policy inventory — **complete**; one AWS managed policy present, its S3 relevance
   not separately read.
4. Resource-policy `Deny` — **none** (`723123913`).
5. Permissions boundary — **not set.**
6. Organization controls — open.
7. Encryption — open; bucket default is the next evidence.
8. Runtime conditions — not reachable by policy reading.

**D5b stays open until actual authorized private-object retrieval succeeds.** Links 6, 7 and 8
are why, and no amount of policy reading substitutes for exercising the chain.

Blockers: **D1** no isolated development S3 bucket. **D2** ffprobe missing on
`i-016395bb5f7a51a0b`. **D3** effective anonymous read, measured. **D4** reduced to MRAP
inventory. **D5a** signing mechanism unproven. **D5b** unproven.

The `NotResource` proposal and the application plan are unchanged — 13 source files, 1 test
file, application before policy, two ordered steps. Both voice prefixes in scope, public
website media and all existing recording systems preserved.

---

## ENCRYPTION SCOPE: no upload path specifies a mode, so the default governs (2026-12-06)

Evoni, 2026-12-06. Qualification accepted and preserved. Resolved by combining the bucket
default question with the already-traced upload behaviour — one targeted check, not a new
investigation. No implementation, no AWS change. Phase 1C remains NO-GO.

### The qualification, preserved as a principle

**A bucket's default encryption does not necessarily determine encryption for every future
object.** An upload can specify `ServerSideEncryption` on the `PutObject` request, and an
explicit mode on the request overrides the bucket default. So "read the bucket default" is only
a complete answer for a given writer once that writer is known not to specify one. The
principle stands independently of how it resolves here, and the register should not later be
read as "the bucket default decides everything".

### How it resolves for the two voice writers — measured

`ServerSideEncryption`, `SSEKMSKeyId`, `BucketKeyEnabled` and `aws:kms` appear **nowhere** in
`src/`. No upload path in the application specifies an encryption mode.

Both voice writers route to the same uploader:

- **Voice Studio.** `defaultMedia()` binds `upload: (localPath, key, contentType) => media.uploadFile(localPath, key, contentType)` (`voiceStudioService.js:106`), used by `createSource` (`:337`).
- **Legacy Script-tab.** `scriptVoiceClipRoutes.js:106` calls `media.uploadFile` directly.

And `uploadFile` issues `PutObjectCommand` with `Bucket`, `Key`, `Body`, `ContentLength` and
`ContentType` only (`rawClipMedia.js:137-152`) — the same enumeration that established no `ACL`
parameter is set.

**Conclusion:** neither voice writer specifies an encryption mode, so a new voice object takes
the bucket's default encryption. For voice specifically — where the production tables are empty,
so no existing objects carry a different historical mode — the bucket default is therefore the
complete answer. That is a measured conclusion about the code at this SHA, not a property of S3.

### Two couplings this creates, recorded rather than left implicit

1. **The encryption assessment is coupled to `uploadFile`'s parameter list.** If a future change
   adds `ServerSideEncryption` to that call, the conclusion above stops holding for every writer
   that routes through it — which is all of them. That makes `rawClipMedia.js:137-152` a place
   where an encryption decision would be made implicitly for voice, poses, wardrobe and raw
   clips at once.
2. **`defaultMedia()` is an injection seam.** It is replaceable, which is why the signed-URL
   plan uses it for test substitution. Production uses `defaultMedia()`, so the conclusion holds
   there; a substituted media object could specify a mode, which matters only for tests and is
   noted so a test fixture is not later mistaken for production behaviour.

### What the bucket default observation will mean

With the writers established, the outcome table at `ddfac7657` applies directly to voice:

| Bucket default | Consequence for voice playback |
|---|---|
| SSE-S3 (`AES256`) | nothing further; no key permission involved in presigned retrieval |
| SSE-KMS, AWS managed `aws/s3` key | ordinarily works without a separate IAM `kms` grant, to be confirmed rather than assumed |
| SSE-KMS or DSSE-KMS, customer managed key | the role needs `kms:Decrypt`, permitted by **both** the key policy and IAM. Absent that, a presigned GET fails 403 for a reason unrelated to S3 permissions — the distinct branch in the diagnostics at `a52d467a8` |

For the Option A object, the object's **own** encryption still governs, not the default, and
`HeadObject` reports it without retrieving contents (`9a19a6033`).

### Standing

Option A remains **unexecuted** pending separate authorization. **D5b remains the requirement
for actual authorized retrieval of a private object** and is not closable by any of this.

Effective authorization: identity `Allow` confirmed; inline `Deny` none; managed-policy
inventory complete; resource-policy `Deny` none; permissions boundary not set; organization
controls open; **encryption — writers measured, bucket default pending**; runtime conditions
unreachable by reading.

Blockers: **D1** no isolated development S3 bucket. **D2** ffprobe missing on
`i-016395bb5f7a51a0b`. **D3** effective anonymous read, measured. **D4** reduced to MRAP
inventory. **D5a** signing mechanism unproven. **D5b** unproven.

The `NotResource` proposal and application plan are unchanged — 13 source files, 1 test file,
application before policy, two ordered steps. No IAM grant proposed. Both voice prefixes in
scope, public website media and all existing recording systems preserved.

---

## DEFAULT ENCRYPTION: SSE-S3, so no KMS permission is involved (2026-12-06)

Evoni inspected the production bucket's Properties tab, 2026-12-06. Added to this register; no
new document. No IAM or encryption change. Phase 1C remains NO-GO.

### Measured

- **Default encryption: SSE-S3** (Amazon S3 managed keys)
- S3 Bucket Key: **Disabled**
- Blocked encryption types: **SSE-C**
- Default storage class: Standard

### What this closes

Combined with the measured upload behaviour at `7017fad70` — no `ServerSideEncryption` anywhere
in `src/`, and both voice writers routing through `rawClipMedia.uploadFile`'s five-parameter
`PutObjectCommand` — **new recordings through the current production paths take SSE-S3, and no
separate `kms:Decrypt` permission is required for presigned retrieval.**

The **default-encryption configuration item is closed.** Two consequences:

1. **The KMS branch is eliminated from the 403 diagnostics** for any object encrypted under this
   default, voice included. The diagnostic list at `a52d467a8` reduces from six causes to four:
   signing (`SignatureDoesNotMatch`, `RequestTimeTooSkewed`), credential (`ExpiredToken`,
   `InvalidAccessKeyId`), region mismatch, and authorization (`AccessDenied`). A 403 on a voice
   object is therefore materially easier to read than it would have been under KMS — the
   remaining ambiguity is between signing and authorization, not three-way.
2. **Bucket Key disabled is immaterial.** It is a KMS request-cost optimisation and has no
   bearing on SSE-S3 or on authorization.

**SSE-C blocked is also immaterial to these paths**, and recorded only so it is not read as a
constraint on them: no application path supplies a customer-provided key, which the same search
at `7017fad70` established. It would refuse an SSE-C upload if one were ever attempted.

### What this does not close

- **Existing objects.** The default governs objects written under it; an object written when a
  different default was in force would keep that mode. For **voice** this is moot — the
  production voice tables are empty, so there are no historical voice objects. For the **Option
  A** object, its own encryption still governs rather than the bucket default, and `HeadObject`
  reports it without retrieving contents (`9a19a6033`).
- **D5b.** Encryption was one of three open links in the effective-authorization chain.
  Organization controls and runtime conditions remain, and neither is reachable by reading
  configuration. **D5b stays untested until actual authorized private-object retrieval
  succeeds.**

### Effective authorization: the chain as it now stands

| Link | Status |
|---|---|
| Identity-policy `Allow` | **Confirmed** (`ddfac7657`) |
| Inline identity `Deny` | **None** (`2f4ecbd43`) |
| Managed-policy inventory | **Complete** (`9a19a6033`) |
| Resource-policy `Deny` | **None** (`723123913`) |
| Permissions boundary | **Not set** |
| Encryption | **Closed — SSE-S3, no KMS permission involved** |
| Organization controls | Open |
| Runtime conditions | Not reachable by reading; only live retrieval exercises them |

Six of eight closed by measurement. The two that remain are the two that policy reading cannot
settle, which is the whole argument for D5b existing as a separate requirement rather than a
formality.

### Remaining tasks, as Evoni listed them

1. **MRAP inventory** — open; per the documentation-verified model it cannot bypass the bucket
   policy, so inventory rather than a sufficiency risk.
2. **D5a** — signing mechanism, by the Option A smoke test, unexecuted and pending separate
   authorization.
3. **D5b** — actual authorized retrieval of a private voice object, by Option B, after D1 and
   D2, against isolated development storage.
4. **D1** — no isolated development S3 bucket.
5. **D2** — ffprobe missing on `i-016395bb5f7a51a0b`.

**D3** stands as measured. **D4** is reduced to item 1.

The signed-delivery implementation plan and the `NotResource` policy proposal both stay
unimplemented — 13 source files, 1 test file, application before policy, two ordered steps. No
IAM permission is proposed. Both voice prefixes in scope, public website media and all existing
recording systems preserved.

---

## ACCEPTANCE BOUNDARIES: each test named by environment and principal (2026-12-06)

Evoni, 2026-12-06. Two corrections accepted. No implementation, no AWS change, no broad code
investigation reopened, no new audio system. Phase 1C remains NO-GO.

### Correction 1: KMS stays a conditional diagnostic for Option A

The previous entry said the KMS branch is "eliminated from the 403 diagnostics" for any object
under the measured default. That is right for objects written under the current SSE-S3 default
and wrong as a global reduction — the Option A object is pre-existing, and an object written
when a different default was in force would keep that mode.

**Amended:** the four-cause diagnostic list (signing, credential, region, authorization) applies
to **new voice objects**. For **Option A**, KMS remains a live branch until the selected
object's own encryption metadata is known. `HeadObject` reports
`x-amz-server-side-encryption` and any key id without retrieving contents, so the Option A
script reports it **before** any 403 has to be interpreted — which removes the branch by
measurement rather than by assumption, for that object specifically.

### Correction 2: development retrieval does not establish production authorization

This is the more consequential correction, and it exposes a gap my plan papered over rather than
a detail it omitted. A successful private-object retrieval in development uses a **different
principal, a different bucket and a different policy** from production. It establishes that the
application works; it establishes nothing about whether `episode-prod-backend-role` can retrieve
a private object from the production bucket after the exclusion is applied.

**Each test now names its environment and principal:**

| Test | Environment | Principal | Bucket | Policy state | What it establishes |
|---|---|---|---|---|---|
| **D5a** | production | `episode-prod-backend-role` | production | current (pre-change) | the signing mechanism: signature accepted, object returned, range honoured. Nothing about private objects |
| **D5b-dev** | development | the development role | isolated development bucket (**D1**) | development | the end-to-end flow — record, store, presign, play, approve, Teleprompter select — and the application change. **Not** production authorization |
| **D5b-prod** | production | `episode-prod-backend-role` | production | **post-change** | the actual authorization boundary: a private voice object, excluded from the anonymous grant, retrieved by the signing role |

D5b-dev and D5b-prod are different requirements. Neither substitutes for the other, and my
earlier framing of "D5b" as one requirement satisfiable against isolated development storage was
wrong.

### The structural consequence, which is a decision rather than a task

**D5b-prod requires a private voice object in the production bucket, and there is none.** The
production voice tables are empty. So closing it needs one of:

1. **A production voice recording** — explicitly not approved, and not proposed here.
2. **An existing orphan object** under `episodes/*/voice/*` or `episodes/*/voice-clips/*`. These
   may exist: `voiceStudioService.js:347` records that sources are never deleted, so past
   activity could have left objects with no surviving database row. Whether any exist is
   **unknown** and is answerable only by a prefix listing, which is not currently authorized.
   This is the option that closes D5b-prod **without creating anything**, and it is the one worth
   checking first.
3. **Accepting that D5b-prod closes on first production use.** If no orphan exists and no test
   recording is made, then the first real recording through the changed system *is* the
   acceptance test. The gate and the first production use coincide.

Option 3 is not a failure of planning so much as a property of the situation: an authorization
boundary around private objects cannot be exercised in an environment that holds no private
objects. It is recorded as a decision for Evoni, with its trade-off stated — option 3 means the
first production recording carries the risk that would otherwise have been absorbed by a test,
mitigated only by D5a, D5b-dev and the post-change matrix having passed first.

### Standing

**D5b remains open**, now as two named requirements. Neither is closable by configuration
reading, and D5b-prod is not closable by development evidence.

Effective authorization: identity `Allow` confirmed; inline `Deny` none; managed-policy inventory
complete; resource-policy `Deny` none; permissions boundary not set; encryption SSE-S3 for new
objects, per-object for Option A; organization controls open; runtime conditions reachable only
by live retrieval.

Blockers: **D1** no isolated development S3 bucket. **D2** ffprobe missing on
`i-016395bb5f7a51a0b`. **D3** effective anonymous read, measured. **D4** reduced to MRAP
inventory. **D5a** unproven. **D5b-dev** unproven, blocked by D1 and D2. **D5b-prod** unproven,
and blocked additionally by the absence of a production test object.

The signed-delivery plan and the `NotResource` proposal stay unimplemented — 13 source files, 1
test file, application before policy, two ordered steps. No IAM permission proposed. Both voice
prefixes in scope, public website media and all existing recording systems preserved.

---

## D5b-PROD ACCEPTANCE SEQUENCE (2026-12-06)

Evoni's decision, 2026-12-06. Governing sequence for closing D5b-prod. No implementation, no
AWS change, no listing, no upload. Phase 1C remains NO-GO. The existing Voice Studio
architecture is preserved.

### Decision

**Lala's first real production recording is not the acceptance test.** Option 3 from
`026c99986` is rejected. D5a, D5b-dev and D5b-prod stay separate requirements, and **D5b-prod
is not markable complete using development evidence.**

### The sequence

1. Finish the remaining read-only AWS configuration evidence.
2. Resolve **D1** and **D2**, and validate the application changes using isolated development
   storage.
3. Prepare a narrowly scoped, **separately authorized** production-object availability check
   for the two existing voice prefixes. **No listing is authorized yet.**
4. If a suitable existing object is found, evaluate whether it can be used **without accessing
   private content** or compromising ownership, retention or authorization.
5. If none is suitable, propose **one** minimal synthetic, nonpersonal production fixture, with
   separate approval, exact-object tracking and verified version-aware cleanup.
6. After the approved production security change, verify authenticated private retrieval,
   anonymous denial, and unchanged public-media access **before** approving real production
   voice recording.

**An orphan object's existence is not permission to retrieve or play it.** Recorded as a
standing constraint on steps 3 and 4.

### Design note for step 4: the authorization boundary can be exercised without hearing anything

A presigned URL is signed for a specific method, so a URL signed for `GetObject` cannot be used
for `HEAD`. But a **`HeadObject` request can itself be presigned**, and `HeadObject` is
authorized by the same `s3:GetObject` action. So:

- A successful presigned **HEAD** on a private voice object proves the signing role holds
  `s3:GetObject` authorization on that key, and returns **metadata only — no audio**.
- An anonymous **HEAD** on the same key after the policy change proves anonymous denial, also
  without transferring content.

That gives a division of labour across the tests that keeps private audio untouched:

| Requirement | Method | Object |
|---|---|---|
| **D5a** | full presigned `GET` plus a `Range` request | an approved nonsensitive **public** object — stream and seek mechanics proven here |
| **D5b-prod**, authenticated half | presigned **`HEAD`** | the private voice object — authorization proven, content never retrieved |
| **D5b-prod**, anonymous half | anonymous **`HEAD`** | the same key — denial proven, content never retrieved |

Stream and range mechanics do not need to be re-proven on a private object, because they are
not properties of the object — D5a establishes them. What D5b-prod must establish is the
authorization outcome at the boundary, and HEAD establishes exactly that. This is how step 4's
"without accessing private content" can be satisfied even if the object found turns out to be
someone's actual voice.

### Design note for step 5: the smaller-footprint fixture

If a fixture is needed, driving it through the application recorder is the larger option: it
needs ffprobe on the production host (`defaultMedia().probe`, `voiceStudioService.js:96-99` —
and whether ffprobe exists on the production box has **not** been measured; **D2** concerns the
development box only), and it creates database rows across the voice tables that then need the
discovery-based cleanup.

The smaller option is a **direct `PutObject` of one tiny nonpersonal file under a voice
prefix** — no application involvement, no database rows, no ffprobe dependency, and the exact
key known by construction rather than recovered from a table before Part D destroys it. It
tests exactly what D5b-prod is about: whether the authorization boundary behaves correctly for a
key under the excluded prefix. It does **not** test the recording pipeline, which is D5b-dev's
job.

Either way the fixture inherits the version-aware cleanup in full: exact key recorded first,
`ListObjectVersions` filtered to exact key equality including delete markers, per-object
retention and legal hold checked, each version deleted by its own `VersionId`, re-listed to
confirm zero versions and zero markers. Never a prefix or wildcard. Each deletion is separately
gated.

**Nothing in this note is authorized.** It is the proposal shape for step 5 if step 4 finds
nothing suitable.

### Standing

Blockers: **D1** no isolated development S3 bucket. **D2** ffprobe missing on
`i-016395bb5f7a51a0b` (and ffprobe on the production host unmeasured). **D3** effective
anonymous read, measured. **D4** reduced to MRAP inventory. **D5a** unproven. **D5b-dev**
unproven, blocked by D1 and D2. **D5b-prod** unproven, and gated behind steps 3-6 above.

The signed-delivery plan and the `NotResource` proposal stay unimplemented — 13 source files, 1
test file, application before policy, two ordered steps. No IAM permission proposed. Both voice
prefixes in scope, public website media and all existing recording systems preserved. No new
audio system, recorder, endpoint, worker, migration or infrastructure.

---

## HEAD TEST BOUNDARIES, AND THE FOUR ACCEPTANCE PROPERTIES SEPARATED (2026-12-06)

Evoni, 2026-12-06. Presigned HEAD accepted as a privacy-preserving production authorization
test, subject to separate approval. Seven boundaries recorded. No listing, upload, download,
deletion, application change or policy modification. Phase 1C remains NO-GO.

### The seven boundaries, as governing constraints

1. An authenticated presigned **HEAD returning 200** on a confirmed-existing private object
   establishes **metadata-access authorization**, without downloading audio.
2. An anonymous **HEAD returning 403** on that same object is evidence of **anonymous denial**,
   provided the authenticated control confirms the object exists.
3. **These tests do not independently prove private GET retrieval or browser playback.** Those
   are separate acceptance properties.
4. **D5a** validates the general signing and range mechanism on an approved nonsensitive public
   object — not every possible private-object behaviour.
5. A direct production `PutObject` is a **production mutation** requiring its own explicit
   approval, safe sequencing, exact-object tracking and version-aware cleanup authorization.
6. **Do not read or play orphan recording contents** merely because an object is discovered.
7. **Do not log signed URLs or sensitive object metadata.**

### Boundary 3 corrects a blur in the previous entry

`b37742a41` said a presigned HEAD "proves the signing role holds `s3:GetObject` authorization
on that key". That is accurate at the policy-evaluation level — `HeadObject` is authorized by
`s3:GetObject` — but it does **not** establish that a GET would return bytes. A HEAD can succeed
where a GET fails: an archived storage class answers `InvalidObjectState` to a GET while
answering a HEAD normally, and body-path failures such as a KMS decrypt denial do not arise
until the body is read.

Usefully, the HEAD response itself carries what is needed to *predict* GET viability without
performing one: it reports storage class and server-side encryption. So the HEAD both exercises
the authorization boundary and reports whether a GET would be expected to succeed — while still
proving only the former.

### The four acceptance properties, separated

| Property | Closed by | Production status |
|---|---|---|
| **P1 — metadata-access authorization** (the role is authorized at the boundary) | presigned HEAD → 200 | closable at step 4 or 5, privacy-preserving |
| **P2 — anonymous denial** | anonymous HEAD → 403, with P1 as the existence control | closable at step 6, privacy-preserving |
| **P3 — private GET retrieval** (bytes actually return) | a presigned GET returning the body | **closable only on a nonpersonal object.** Boundary 6 forbids retrieving an orphan's contents, so P3 cannot be closed on a discovered orphan — it needs the step 5 synthetic fixture |
| **P4 — browser playback of a production private object** | a browser playing it through the application | see below |

P3's constraint is a direct consequence of boundary 6 and is worth stating because it changes
what step 4 can achieve: finding a suitable orphan closes P1 and P2 but **cannot** close P3. If
P3 is required for production acceptance, the step 5 fixture is needed whether or not step 4
finds something.

### Where the residue lands: P4

P4 is the one property with no privacy-preserving production closure. A browser can only play
what the application surfaces, and the application surfaces takes from database rows — of which
production has none. So:

- A **direct `PutObject`** fixture (the smaller-footprint option) creates an object with no row,
  so the application will not surface it. It closes P1, P2 and P3, and **not** P4.
- An **application-path** fixture would close P4 as well, at the cost of ffprobe on the
  production host (unmeasured), rows across the voice tables, and the discovery-based cleanup.
- Otherwise **P4-prod remains residual**, carried explicitly rather than implied closed, with
  D5b-dev's browser evidence plus P1-P3 as its mitigation.

This is not a reopening of the rejected "first recording is the acceptance test" option: that
proposal treated the whole of D5b-prod that way. P4 is one property of four, and the point is
that it should be either closed deliberately via the application-path fixture or **accepted as
residual in writing** — not quietly assumed to follow from P1-P3.

### Output discipline for either test, per boundary 7

The script reports **only**: HTTP status; server-side encryption type; storage class; and a
truncated SHA-256 of the key, for correlation between runs.

Explicitly **not** reported: the signed URL in any form (it carries `X-Amz-Signature` and
`X-Amz-Credential`); the full object key, which ties an episode and a character to the existence
of a voice recording; `Content-Length` and `ETag` for a private object, both of which are
metadata about a real recording. For **D5a**'s public object, status, content-length and
encryption are all reportable, since the object is already world-readable.

### Standing

The development/production acceptance distinction is preserved: **D5b-dev** proves the
application and the flow; **D5b-prod** proves the authorization boundary; neither substitutes
for the other. Voice Studio architecture unchanged — no new audio system, recorder, endpoint,
worker, migration or infrastructure.

Blockers: **D1** no isolated development S3 bucket. **D2** ffprobe missing on
`i-016395bb5f7a51a0b`; ffprobe on the production host unmeasured. **D3** effective anonymous
read, measured. **D4** reduced to MRAP inventory. **D5a** unproven. **D5b-dev** unproven, blocked
by D1 and D2. **D5b-prod** unproven, gated behind steps 3-6, now tracked as P1-P4.

The signed-delivery plan and the `NotResource` proposal stay unimplemented — 13 source files, 1
test file, application before policy, two ordered steps.

---

## P4 FEASIBILITY: the upload path already exists, and P4 is still blocked

Filed 2026-12-06 under Evoni's P1-P4 acceptance decision, which authorized **only** this
narrowly scoped feasibility question and no proposal:

> Can an approved synthetic audio fixture be exercised through the existing Voice Studio
> approval and playback path without requiring a new production microphone recording or
> modifying the recording architecture?

Nothing was executed. No upload, listing, playback test, database write, policy edit or
deployment. What follows is read-only tracing of the existing code.

### The architecture half: yes, and nothing needs to change

A non-microphone source is not a workaround here. It is a first-class, named source kind that
the application already ships:

- `src/services/voiceStudioService.js:62` — `const SOURCE_KINDS = ['uploaded', 'recorded'];`
- `src/services/voiceStudioService.js:315` — `createSource` rejects anything else:
  `if (!SOURCE_KINDS.includes(kind)) fail(400, 'BAD_KIND', 'A source is "uploaded" or "recorded"');`
- `frontend/src/components/VoiceStudio/LineDetail.jsx:228-230` — a visible **Upload** button
  beside **Record**, and a hidden `<input type="file" accept={ACCEPT} data-testid="vs-file" />`
- `frontend/src/components/VoiceStudio/LineDetail.jsx:176-180` — its handler:
  `if (file) saveTake({ kind: 'uploaded', media: { file }, contextHash: line.context_hash });`
- `frontend/src/lib/voiceStudioApi.js:53` — `uploadSource: (episodeId, { blob, file, type }, kind)`
  takes either a recorder blob or a file, with `kind` as the discriminator
- `useTakeSave.js:13,34` — one chain for both kinds: `{ kind: 'recorded' | 'uploaded', media,
  contextHash }` → `voiceStudioApi.uploadSource(episodeId, p.media, p.kind)`
- `frontend/src/components/VoiceStudio/LineDetail.jsx:17` — the accepted set:
  `.m4a,.mp3,.wav,.webm,.ogg,.oga,.opus,.aac,.mp4,audio/*`, matching `AUDIO_EXTS` at
  `voiceStudioService.js:61`

So the answer to the question as asked is **yes**: a synthetic audio file can travel the same
`createSource` → `createTake` → associate → approve → `playableApprovals` path a microphone take
travels, through the same ADMIN routes, with **no new microphone recording, no database
shortcut, no duplicated service, no bypassed approval and no architecture change**. The path for
an uploaded source is not a test seam; it is the production feature.

### Why P4 is nevertheless **blocked**

Feasible is not executable. The same tracing shows five gates, each of which is separately
authorized work that nobody has approved:

**1. ffprobe on the production host — unmeasured, and a hard gate.**
`createSource` probes before anything else succeeds (`voiceStudioService.js:320-327`), via
`defaultMedia().probe` at `:96-99`, which shells out to `FFPROBE_PATH || 'ffprobe'`. A missing
binary fails `400 UNREADABLE`. The failure mode is at least benign: the probe precedes
`media().upload(...)` at `:337`, so a host without ffprobe leaves **no orphan S3 object**. But
until ffprobe is measured on the production box, the application path cannot be assumed to run
there at all. D2 covered only `i-016395bb5f7a51a0b`.

**2. The fixture must satisfy real gates, not merely be audio.** `hasAudio`, a non-zero
`duration_ms`, and `duration_ms <= VOICE_SOURCE_MAX_SECONDS * 1000` (default 600). A synthetic
tone satisfies these; a zero-length or metadata-only file does not.

**3. A real production episode and script line.** `createSource` calls
`episodeState(sequelize, episodeId)`. Approval needs more: a spoken line in a usable beat (1-14),
its `context_hash`, the episode's script revision and `script_seq` pin. There is no synthetic
line to attach to — the fixture would have to be approved **against one of Lala's real script
lines**, in a real production episode.

**4. Production database writes across the voice tables.** A row in `voice_source_assets`, a
take, an association carrying an immutable Registry Character UUID, and an approval. Not
authorized, and not something to request casually: the association records character identity.

**5. The approval history cannot be undone.** This is the finding that matters most for the
decision, and it is a property of the design, not of the test. `voiceStudioService.js:34` —
"Approvals are history: superseded, invalidated and revoked rows stay." A test approval can be
**revoked** (`revoke`, which is how it would stop playing), but it can never be erased, and
while it is in force it is the line's **current** approval — exactly the "never change approval
state as a side effect" condition, applied to a real line. `:347` adds the storage half:
"sources are never deleted" — the application has no path that removes a source object, so
cleanup is entirely out-of-band, and version-aware because production versioning is Enabled.

So the shape of the cost is: to close P4 the way it is specified — "verification through the
existing ADMIN-only application playback workflow" — a synthetic take must be made the current
approval of a real line in a real episode, leaving a permanent revoked-approval row and an S3
source object the application will never delete.

### Minimal separately approved prerequisites, if P4 is to be closed

Smallest first, each its own approval:

- **PRE-1 (read-only, cheap).** Measure ffprobe on the production host: `command -v ffprobe` and
  `ffprobe -version`. Read-only, no S3, no database. Until this returns, every other prerequisite
  is premature.
- **PRE-2.** Evoni designates one expendable production episode and line to carry the fixture,
  accepting that its approval history will permanently contain a synthetic revoked approval.
- **PRE-3.** The bucket-policy change (D1's `NotResource`) and the signed-delivery application
  change land first, in that order. Before them the test proves nothing about private delivery:
  the object would be anonymously readable and playback would succeed for the wrong reason.
- **PRE-4.** Approval for the production write itself — one ADMIN upload through the existing
  `/sources` route, with the exact key recorded at the moment of the write
  (`episodes/<episode>/voice/sources/<sha256><ext>`, deterministic from the fixture's hash, so it
  is known in advance).
- **PRE-5.** Version-aware cleanup authorized **in advance**, not after: revoke the approval,
  delete the four rows, then `DeleteObjectVersion` for every version of the exact key. Per
  F-Tools-5 the S3 version deletions are Evoni's to run.

### Recommendation, offered and not acted on

P4 as specified is a four-table production mutation against a real script line to prove a
browser-level property. The cheaper and sufficient alternative already filed is to close
**P4 in development** under D5b-dev — the same application path, the same five players, an
isolated bucket — and carry **P4-prod as an explicit written residual** mitigated by P1, P2, P3
and the development browser evidence, rather than buy it with permanent production approval
history. That remains Evoni's call, and the residual must be written down either way.

### Standing

Phase 1C **NO-GO**. P4 **blocked** on PRE-1 through PRE-5. P1 and P2 remain specified and
unexecuted, awaiting a confirmed-existing private object. P3 awaits a separately approved
nonpersonal synthetic fixture. Remaining priority unchanged: **D4** MRAP inventory, and
**D1/D2** development readiness. Nothing implemented; the signed-delivery plan (13 source files,
1 test file) and the `NotResource` proposal both stay filed and unexecuted.

---

## P4-PROD: NOT TESTED, by decision, and carried as a named residual

Filed 2026-12-06. Evoni's P4 production acceptance decision, recorded as the governing ruling
for how Phase 1C's acceptance is to be read. Nothing was executed, implemented, deployed or
changed by this entry.

### The decision

> Do not create a synthetic approval against one of Lala's real production script lines. The
> production approval history is append-only, and the test would mutate live episode data.

The recommendation offered at `01f6f8933` is therefore adopted in its stricter form: the
append-only approval history and the live episode line are not spent on a test. The existing
Voice Studio **Upload** feature is accepted as sufficient for exercising the application
playback path — no new upload system and no recording-architecture change, which the tracing at
`01f6f8933` had already established were unnecessary.

PRE-2 (designate an expendable production episode and line) and PRE-4 (the production
application-path upload) are **withdrawn, not deferred**. They are not to be re-proposed as a
route to closing P4.

### The acceptance strategy, as adopted

**D5b-dev — required, and it is now the only place browser playback is proven.** Full browser
playback through the existing ADMIN-only Voice Studio workflow, against a **synthetic
development episode, a synthetic line and a synthetic audio file**. This raises the bar on
D5b-dev rather than lowering it: it is no longer "the flow works", it is the whole chain —
upload, source, take, association, approval, `playableApprovals`, signed URL, `<audio>`
playback, and expiry recovery — end to end in a browser. It remains blocked by **D1** (no
isolated development S3 bucket) and **D2** (ffprobe), which is why D1/D2 are now the critical
path and not a side quest.

**D5b-prod P1-P3 — planned, separately approved, nonpersonal synthetic object.** Unchanged from
the filed specifications: authenticated presigned HEAD (P1), anonymous HEAD denial on the same
confirmed-existing object (P2), and an authorized GET against a separately approved nonpersonal
synthetic fixture (P3). The privacy-safe output discipline already filed stands. No listing,
upload or retrieval is authorized by this entry.

**D5b-prod P4 — NOT TESTED.** Production browser playback through the application is **not
verified and must not be described as verified**, in this register, in a release note, in a PR
body, in an issue comment or in conversation. The claim available after P1-P3 and D5b-dev is
narrower and should be written out in full whenever it is made:

> Private voice delivery is proven end-to-end in development, and the production storage
> authorization boundary is proven at the S3 layer. Production browser playback is untested.

What specifically remains unknown while P4 is NOT TESTED: that the production API's instance-role
credentials sign a URL the production browser can actually play; that the presigned lifetime
surviving the role's session-token ceiling is long enough in production; and that no production
network path (nginx, the proxy, CORS in practice) interferes with a query-signed S3 URL. P1-P3
address the first of those only at the S3 layer, with the SDK rather than a browser.

### Before the first real production recording

Required, per decision 4, and not satisfiable by any evidence currently filed:

1. **Explicit authorization** in session, for that recording, naming the episode.
2. **A production readiness review** — at minimum: the policy change and the application change
   both deployed and confirmed in that order; P1-P3 closed; D5b-dev closed; ffprobe measured on
   the production host (PRE-1, still open).
3. **A documented fallback if playback fails**, which is written here rather than invented in the
   moment:
   - **Tier 1, diagnostic, no change.** Run the P1/P2 presigned HEAD procedure against the exact
     key of the recording that failed, and the filed six-cause 403 table. This touches nothing and
     distinguishes signing, credential, region, authorization, encryption and skew causes. An
     `<audio>` error event carries no status, so this is the only way to learn why.
   - **Tier 2, application only.** Revert the signed-delivery application change, leaving the
     bucket policy in place. The recording then does not play and is **not** publicly readable —
     a failed playback, not an exposure. This is the safe direction and needs no policy edit.
   - **Tier 3, policy rollback — gated.** Restoring the single `PublicRead` statement's
     unrestricted `Resource` restores **effective anonymous read of the voice prefixes**, which is
     precisely the D3 finding. It is a re-exposure, not a neutral rollback, so it requires Evoni's
     explicit yes for that one action, and if taken, no further voice recording may be made while
     it stands.

   The ordering matters: Tier 2 before Tier 3. A playback failure is never a reason to re-open
   anonymous access as a first move.

### Standing constraints restated

Existing approval history is preserved in full; no actual episode line is modified to satisfy a
test. No new audio service, endpoint, table, worker or upload mechanism. The signed-delivery plan
(13 source files, 1 test file) and the `NotResource` bucket-policy proposal are unchanged and
unimplemented, application before policy, two ordered steps.

Blockers: **D1** no isolated development S3 bucket. **D2** ffprobe missing on
`i-016395bb5f7a51a0b`; ffprobe on the production host unmeasured (PRE-1). **D3** effective
anonymous read, measured. **D4** reduced to MRAP inventory. **D5a** unproven. **D5b-dev**
unproven and now carrying the browser-playback burden, blocked by D1 and D2. **D5b-prod** P1-P3
specified and unexecuted; **P4 NOT TESTED, residual by decision.**

Next work: the MRAP inventory, and a separately approved solution to D1/D2. Phase 1C **NO-GO**.

---

## D4 COMPLETE, AND A MINIMAL DEVELOPMENT-READINESS PLAN FOR D1/D2

Filed 2026-12-06. Nothing was created, installed, configured, deployed or uploaded. Everything
below the D4 section is a proposal for separate approval.

### D4 closed

Evoni inspected the Multi-Region Access Points inventory in the AWS console, scope **All AWS
Regions**: **0 MRAPs** exist in the account. With the documentation-verified model already filed
at `c8533e818` — an MRAP is evaluated alongside the underlying bucket policy and cannot override
missing bucket authorization — the inventory question is answered twice over: there is no MRAP,
and an MRAP would not have been a bypass.

**D4 is complete for the scoped bucket-policy assessment.** The six findings it rests on, all
preserved:

1. Complete production bucket policy verified — one statement, `PublicRead`, Allow, Principal
   `*`, `s3:GetObject`, all objects, **no Condition, no second Allow, no explicit Deny**.
2. Object Ownership **bucket owner enforced**; ACLs disabled; no public or Authenticated Users
   grants.
3. No general-purpose access points (0, us-east-1).
4. No Multi-Region Access Points (0, all Regions).
5. Independent production IAM `s3:GetObject` Allow verified on `episode-prod-backend-role`
   (inline `episode-prod-application-access`, statement `S3DevBucketObjects`), no permissions
   boundary, and the only Deny policy covers Secrets Manager and SSM, not S3.
6. Default encryption **SSE-S3**, Bucket Key disabled, SSE-C blocked — so no KMS permission is
   involved for new objects.

What D4 does **not** establish, and never could from configuration reading: organization-level
controls, and any condition that applies only at request time. Those are what D5a and D5b exist
to exercise.

### D1/D2: what the dev box actually is

The plan below is built on measured, already-filed facts rather than assumption, and one of them
is the reason Evoni's warning about `dev`-named buckets is exactly right.

From `docs/runbooks/dev-environment.md` (Evoni, 2026-11-10; Tasks #3715/#3716):

- The dev box is `episode-dev-backend`, `i-016395bb5f7a51a0b`, SSM-managed, pm2 running
  `episode-api` on **127.0.0.1:3002** and `episode-worker` (off by default).
- It runs **its own PostgreSQL**, a restored copy of production's `episode_metadata`. Production
  and RDS are only ever read. **This is what makes D5b-dev safe:** a synthetic episode, line and
  approval created there touch no production row.
- Settings live in `/home/ubuntu/.config/episode-dev/app.env`, preserved across deploys and
  symlinked into the app tree as `.env`.
- **S3 bucket names are "Not configured"** on the box (runbook settings table).
- The box role `episode-dev-backend-role` can **read** (`s3:GetObject`, `s3:ListBucket`) the five
  `-dev` buckets and **cannot write or delete** in them.
- **Production keeps its media in `episode-metadata-storage-dev` and
  `episode-metadata-thumbnails-dev`** — the runbook says so in those words.

So D1 is worse than "no isolated bucket": there are **two independent reasons** a Voice Studio
upload cannot currently work on dev, and a third hazard underneath them.

1. **No bucket is configured.** `assetBucket.js:14` resolves `AWS_S3_BUCKET || S3_PRIMARY_BUCKET
   || S3_ASSET_BUCKET || null`, and `requireAssetBucket()` throws **503** when null. `publicUrl`
   (`rawClipMedia.js:65`) is built from the same constant, captured at require time — so any
   bucket change needs a process restart, not just a file edit.
2. **The role cannot write.** Even with a name configured, `PutObject` against any `-dev` bucket
   returns `AccessDenied`.
3. **The latent hazard.** `wardrobeImageService.js:26` falls back to a hardcoded
   `'episode-metadata-storage-dev'` — which the runbook identifies as **production media
   storage**. (`CompositionService.js:361` similarly defaults to `'episode-metadata-assets'`, a
   bucket not in the account's eleven.) These are not on the Voice Studio path and are not
   proposed for change here, but they are recorded because they are precisely the failure Evoni's
   instruction anticipates: a `-dev` name that is production.

**None of the five `-dev` buckets is a candidate for isolated test storage.** Two are named by
the runbook as production media. `episode-metadata-storage-dev` additionally carries the dev
deploy staging prefix `deploys/dev/` (deploy-dev.yml; runbook line 120), so dev tooling already
writes into production storage by design on that one path. The remaining three
(`episode-metadata-raw-footage-dev`, `episode-metadata-processed-videos-dev`,
`episode-metadata-training-data-dev`) are **unverified**, and in any case sit under the same
account posture — account-level Block Public Access is **OFF on all four settings**, as measured
at D3.

That last point drives the single most important line of the plan: **a new bucket inherits no
protection from the account.** Account-level BPA being off means an isolated test bucket must
set **bucket-level BPA ON explicitly** at creation, or it is born with the same exposure shape
the whole investigation is about.

### Prerequisites — read-only, cheap, and first

None of these creates, installs or changes anything. All are SSM/console reads.

- **PRE-D2a.** On `i-016395bb5f7a51a0b`: `command -v ffprobe; command -v ffmpeg; ffprobe -version
  2>&1 | head -1`. Confirms D2 and distinguishes "absent" from "present but not on PATH" (the app
  honours `FFPROBE_PATH`, `voiceStudioService.js:96`).
- **PRE-D2b.** On the same box: `df -h /` and `free -m`. The box is disk-tight by design — up to
  four app trees, a local Postgres, and `install-dev-app.sh` refuses below RAM+swap 2800 MiB. The
  install option chosen below depends on what this returns.
- **PRE-1 (carried).** The same `command -v ffprobe` on the **production** host, still
  unmeasured, still a prerequisite to the pre-recording readiness review.
- **PRE-D1a.** Confirm the identity of the three unclassified `-dev` buckets, by purpose rather
  than by listing contents. Not strictly required if a new bucket is approved; required if reuse
  is ever reconsidered.

### Proposed change D1 — one new isolated bucket

Reuse was considered first, per the instruction to reuse existing infrastructure where safe, and
**rejected on evidence**: two of the five are production media, one of those also holds deploy
artifacts, three are unverified, the box role cannot write to any of them, and all of them live
under an account with BPA off. "Safe to reuse" is not available here.

Proposed, for separate approval:

- **Create one bucket**, `us-east-1`, named without a `dev`/`prod` suffix so it cannot be
  mistaken for either — e.g. **`episode-voice-testfixtures`**.
- **Block Public Access: all four settings ON**, at the bucket, at creation. This is the whole
  point of the bucket and is not optional.
- **Default encryption SSE-S3**, matching production, so the D5b-dev flow exercises the same
  encryption shape.
- **Versioning OFF** — a deliberate divergence from production, recorded as such per Evoni's
  earlier instruction not to assume the development bucket shares production's versioning. It
  makes teardown a plain delete rather than a per-version enumeration. If D5b-dev is ever
  extended to cover version behaviour, versioning becomes a separate decision.
- **No bucket policy at all.** Authorization comes from the box role's identity policy only.
  This is the cleanest possible control for the test: an anonymous GET must fail because nothing
  grants it, not because something denies it.
- **Lifecycle rule: expire objects after 30 days** — cheap insurance that forgotten fixtures do
  not accumulate.

### Proposed change D1b — the minimum IAM grant (Evoni's to run)

One inline statement on `episode-dev-backend-role`, scoped to the new bucket and nothing else:
`s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` on `arn:aws:s3:::episode-voice-testfixtures/*`,
and `s3:ListBucket` on `arn:aws:s3:::episode-voice-testfixtures`. `DeleteObject` is included
deliberately so cleanup needs no further grant. **No existing statement is modified**, and the
role's read-only posture toward the five `-dev` buckets is untouched. This is an IAM change and
therefore Evoni's to run under the standing gate.

### Proposed change D1c — one line of configuration

Add to `/home/ubuntu/.config/episode-dev/app.env` (mode 600, preserved across deploys):

```
S3_PRIMARY_BUCKET=episode-voice-testfixtures
```

`S3_PRIMARY_BUCKET` rather than `AWS_S3_BUCKET`: it is the name the rest of the app and
`docs/ENV_VARIABLES.md` use, and `assetBucket.js` reads `AWS_S3_BUCKET` first, so leaving that
one unset keeps a single obvious lever. Then `pm2 restart episode-api --update-env` — required,
because `ASSET_BUCKET` and `publicUrl`'s base are captured at module load.

A side effect worth stating plainly rather than discovering later: this configures the bucket for
**every** asset path on the dev box, not just Voice Studio. That is an improvement on the current
state — those paths presently 503 or, in `wardrobeImageService`'s case, aim at production — but
it means dev uploads of any kind will land in the test bucket and be swept by the 30-day
lifecycle rule. That is the intended behaviour for a development box; it is recorded so nobody
reads a swept wardrobe image as data loss.

### Proposed change D2 — ffprobe on the dev box

Decide from PRE-D2b, not in advance:

- **If disk is comfortable (≳3 GB free):** `sudo apt-get install -y ffmpeg`, which supplies both
  binaries on PATH and needs no `FFPROBE_PATH`. Simplest to review and to undo.
- **If disk is tight:** a static build unpacked to `/usr/local/bin/ffprobe`, with
  `FFPROBE_PATH=/usr/local/bin/ffprobe` in `app.env`. Smaller, but it is a third-party binary
  fetched over the network and should be checksum-verified before use.

The first option is preferred unless PRE-D2b says otherwise. Note that `rawClipMedia.js:40-41`
and `episodeEditService.js:93` want **ffmpeg** as well as ffprobe for the raw-clip paths, so the
apt option incidentally unblocks more of the dev box than Voice Studio alone; the static option
deliberately does not.

### Expected cost

Effectively nil, and worth stating in full so it is not re-litigated:

- Bucket creation: **$0**. S3 charges for storage and requests, not for existence.
- Fixture storage: a handful of WAV files, well under 100 MB. At $0.023/GB-month that is **under
  $0.01/month**, and the lifecycle rule caps it.
- Requests: a few hundred PUT/GET during testing, **well under $0.01**.
- Data transfer: in-region, between the dev box and S3 — **$0**.
- ffmpeg: **$0**. Apt ingress is free; the cost is disk, which is why PRE-D2b comes first.
- Compute: the dev box is already running. **No new instance, no new hours.**

The honest total is pennies per month. The real cost of this plan is the IAM change and the
review attention, not the AWS bill.

### Rollback

Each step undoes independently, in reverse order, and none of them touches production:

1. **Config.** Remove the `S3_PRIMARY_BUCKET` line from `app.env`, `pm2 restart episode-api
   --update-env`. The box returns to 503-on-upload, exactly where it is today.
2. **ffmpeg.** `sudo apt-get remove ffmpeg` (or delete `/usr/local/bin/ffprobe` and the
   `FFPROBE_PATH` line).
3. **IAM.** Delete the one added inline statement. Nothing else was edited, so nothing else is at
   risk.
4. **Bucket.** Empty and delete it — a destructive S3 action, Evoni's to run under the standing
   gate, and trivially safe here because the bucket contains only fixtures she approved and
   versioning is off.

No step requires a production change, and failure at any step leaves the previous steps valid.

### Acceptance checks for D1/D2

Each names what it proves and what it does not:

- **A1 — isolation.** An anonymous `GET` of a test object in the new bucket returns 403.
  *Proves:* the bucket is not public. *Does not prove:* anything about production.
- **A2 — authorization.** A presigned `GET` signed with the dev box role returns 200 for the same
  object. *Proves:* the identity grant works without any bucket policy — the model the production
  `NotResource` change relies on.
- **A3 — upload path.** A synthetic WAV uploaded through the **existing** Voice Studio Upload
  button creates a `voice_source_assets` row and an object at
  `episodes/<id>/voice/sources/<sha256>.wav`. *Proves:* ffprobe, hashing, S3 write and the dedupe
  path. This is where D2 is actually closed.
- **A4 — the D5b-dev property.** Create a synthetic episode and line in the box's **local**
  Postgres, approve the take through the normal ADMIN flow, and play it in a browser from the
  Teleprompter and from Voice Studio. *Proves:* end-to-end private playback through the real
  workflow. This is the check that now carries the browser-playback burden, P4-prod being NOT
  TESTED by decision.
- **A5 — expiry recovery.** Let a signed URL expire, attempt playback, confirm exactly **one**
  refresh attempt and no request loop, including across a component remount. *Proves:* the
  bounded-retry design under the failure it exists for.
- **A6 — production untouched.** The dev app's resolved bucket is read back from `/health` or the
  process environment and is the test bucket. *Proves:* no dev write reached production storage.
  Deliberately framed as a configuration read: **no production listing is performed.**

A1 and A2 are runnable as soon as the bucket and grant exist. A3 needs D2. A4-A6 need the
signed-delivery application change, which stays unimplemented.

### Standing

The `NotResource` bucket-policy proposal and the signed-delivery implementation (13 source files,
1 test file, application before policy) remain **unexecuted and unchanged**. No new audio
service, endpoint, table, worker or upload mechanism is proposed here; D1/D2 add one bucket, one
IAM statement, one configuration line and one package.

Blockers: **D1** proposed above, unapproved. **D2** proposed above, unapproved; PRE-1 (ffprobe on
the production host) still unmeasured. **D3** effective anonymous read, measured. **D4**
**COMPLETE**. **D5a** unproven. **D5b-dev** unproven, unblocked only by D1/D2. **D5b-prod** P1-P3
specified and unexecuted; **P4 NOT TESTED, residual by decision**.

Phase 1C **NO-GO**.

---

## D1/D2 CORRECTED: the dev box has one bucket knob, and unsigned URLs are fetched server-side

Filed 2026-12-06, answering the two issues raised against `f6e522460`. Nothing was created,
installed, configured, restarted, deployed, uploaded or deleted. The host checks were prepared
and **could not be executed** — see the authorization section.

### Issue 1: yes, and the dependency is deeper than previews

The question was whether existing development wardrobe, image, scene or other asset previews
rely on unsigned `publicUrl()` access. Traced read-only, the answer separates into three layers,
and only the first is the one the question anticipated.

**Layer 1 — existing stored media does NOT depend on the setting.** Asset URLs are persisted
**absolute** in `TEXT` columns at upload time (`still_image_url`, `base_still_url`, `image_url`,
`s3_url`, `thumbnail_url`, `portrait_url`, and the rest). The dev box's local Postgres is a
restored copy of production, so those rows already hold
`https://episode-metadata-storage-dev.s3...` URLs — production storage, publicly readable, and
entirely unaffected by what `S3_PRIMARY_BUCKET` is set to afterwards. **Changing the setting
cannot break an existing preview.** That part of the concern is resolved.

**Layer 2 — unsigned URL construction is pervasive for new writes.** Roughly thirty sites build
`https://<bucket>.s3[.<region>].amazonaws.com/<key>` directly rather than through one helper:
`wardrobeController.js:213,368,754,1165,1336`, `wardrobeLibraryController.js:100,118,223`,
`sceneLibraryController.js:233,434`, `sceneGenerationService.js` at a dozen sites,
`objectGenerationService.js:173,203`, `invitationGeneratorService.js:255`,
`todoListService.js:645`, `socialChecklistService.js:263`, `depthEstimationService.js:159`,
`eventDocumentOverlayService.js:714,820`, `financialFrameGeneratorService.js:82`,
`episodePoseMedia.js:66`, `CompositionService.js:365`. Every one of them would produce an
unreadable URL against a private bucket.

**Layer 3 — and this is the decisive one — the server fetches its own stored URLs back over
public HTTPS.** `sceneGenerationService.js` calls `axios.get(<stored url>)` at `:236`, `:330`,
`:342`, `:450`, `:644`, `:730`, `:801`, `:1368`, `:1734`, `:1830` to re-read reference images and
videos as generation inputs. These are **server-to-S3-over-the-internet, unsigned**. A private
bucket returns 403 and the generation chain fails — and no amount of browser-side signing fixes
it, because the consumer is not a browser. There is also URL round-trip parsing by bucket host
(`sceneGenerationService.js:916`, `:861-894`, `sceneStudioController.js:1914`); with a
mixed-bucket history `deleteOldS3Asset` simply returns early when the host does not match, so
old assets are silently orphaned rather than cleaned.

**What this means for the dev box specifically.** All of layers 2 and 3 are **already
non-functional there**: no bucket name is configured (`requireAssetBucket()` → 503) and the box
role cannot write to any `-dev` bucket (`AccessDenied`). So configuring a private bucket **breaks
nothing that currently works**. What it changes is the *quality of the failure*: today a dev
wardrobe or scene upload fails cleanly and immediately; with a private bucket configured it
would succeed, persist an unreadable URL into the local database, and then fail later at the
preview or at the server-side self-fetch. A clean 503 becomes a silent half-success.

**The structural constraint.** `assetBucket.js:14` resolves `AWS_S3_BUCKET || S3_PRIMARY_BUCKET
|| S3_ASSET_BUCKET` — one value, read once at module load, used by every asset path including
Voice Studio. **There is exactly one bucket knob on the box.** Per-feature isolation is not
available by configuration; it would need a code change. So the honest choice is between:

- **Option A — configuration only (recommended).** Point the one knob at the private test bucket
  and accept that the dev box becomes **voice-only for new uploads**. Zero code, zero new
  service, zero architecture. It costs nothing that presently works, and the half-success
  behaviour above is documented rather than discovered.
- **Option B — a voice-only bucket override.** Three lines in `voiceStudioService.defaultMedia()`
  reading a `VOICE_BUCKET` variable. It is one env var in an existing helper, not a second media
  service — but it is an **application change**, not configuration, so it sits outside "prefer
  the smallest configuration-only isolation" and is not proposed. Recorded only so the option is
  on the record if Option A's trade is unacceptable.

**The one fact that decides it is Evoni's, not mine:** whether she does wardrobe, scene or other
asset work on the dev box. If no — and the runbook's "AWS access" note implies uploads have been
failing there since at least 2026-11-10 — Option A costs nothing. If yes, Option A is wrong and
the question reopens.

### Issue 2: the blanket lifecycle rule is withdrawn

**Withdrawn.** The 30-day expiration was proposed on the assumption the bucket would hold only
throwaway fixtures; under Option A it may also receive ordinary dev uploads, and a rule that
silently deletes those is exactly the wrong default. It is removed from the proposal.

A tag-filtered rule was considered as the targeted replacement and **does not work without code**:
`rawClipMedia.uploadFile` (`:137-152`) sends only `Bucket`, `Key`, `Body`, `ContentLength` and
`ContentType`, so nothing tags objects at PUT time. A prefix-filtered rule does not work either —
S3 lifecycle prefixes are literal, and the voice sources live at `episodes/<id>/voice/sources/`,
with the variable segment in the middle.

**Proposed instead: no lifecycle rule at all, and a controlled cleanup procedure.** Each test
records the exact key at the moment it is written (deterministic: the fixture's sha256 plus its
extension). Teardown deletes those exact recorded keys and nothing else. This is strictly
narrower than any rule, it leaves ordinary dev uploads alone, and it is auditable after the fact
because the key list is written down before the delete rather than inferred from a listing.

### Versioning: disabled, and here is the argument rather than the assertion

**Proposed: versioning disabled on the test bucket, deliberately diverging from production.**
Three reasons, and one concession.

1. **Version semantics are outside the boundary under test.** Nothing in the signed-delivery plan
   references `VersionId`; a `GetObject` without one returns the current version. And
   `s3:GetObjectVersion` is a **distinct action**, granted to nobody — it is not part of the
   authorization property P1-P3 and D5b exercise either. Matching production's versioning would
   add fidelity in a dimension no test reads.
2. **Deletability is a security property here, not a convenience.** This bucket will hold
   synthetic audio that must be removable on demand. With versioning on, a keyless `DeleteObject`
   writes a delete marker and the audio persists as a prior version — precisely the trap that
   invalidated the earlier cleanup procedure at `2634516ea` and forced it to be marked SUPERSEDED
   / DO NOT EXECUTE. Re-creating that trap in the one bucket whose purpose is disposable fixtures
   would be a self-inflicted repeat.
3. **It keeps the controlled cleanup above honest.** "Delete the exact recorded keys" is a true
   statement with versioning off and a false one with versioning on.

**The concession, recorded so it cannot be read the wrong way later:** with dev versioning off
and production versioning on, **no dev test can ever demonstrate that a production teardown
works.** Any future version-aware production cleanup must be reasoned about and authorized on its
own terms; dev teardown evidence is not evidence for it. That is the cost of this choice, and it
is cheaper than the trap in reason 2.

### The read-only host checks — prepared, and blocked

Prepared as authorized. **Not executed:** this cloud session has no usable AWS credentials.

```
$ aws sts get-caller-identity
An error occurred (InvalidClientTokenId) when calling the GetCallerIdentity operation:
The security token included in the request is invalid.
```

Under F-Tools-5 a cloud session may use AWS and SSM for what Evoni asks, so the authorization
exists; the **credentials** do not. Rather than ask for new ones mid-assessment, the exact
commands are below for Evoni to run from her laptop, or for a later session once the environment
secret is valid. All three are read-only: no file is written, no package installed, no process
restarted.

Via SSM (one command, three answers):

```bash
aws ssm send-command \
  --instance-ids i-016395bb5f7a51a0b \
  --document-name AWS-RunShellScript \
  --comment "Phase 1C D1/D2 read-only readiness check" \
  --parameters 'commands=["command -v ffprobe || echo FFPROBE_ABSENT","command -v ffmpeg || echo FFMPEG_ABSENT","ffprobe -version 2>&1 | head -1","df -h / | tail -1","free -m | head -2"]'
```

then read the output with the returned command id:

```bash
aws ssm get-command-invocation --command-id <id> --instance-id i-016395bb5f7a51a0b --query StandardOutputContent --output text
```

Or over SSH, the same five lines:

```bash
ssh ubuntu@<dev-box> 'command -v ffprobe || echo FFPROBE_ABSENT; command -v ffmpeg || echo FFMPEG_ABSENT; ffprobe -version 2>&1 | head -1; df -h / | tail -1; free -m | head -2'
```

What each answer decides: **ffprobe present** would close D2 outright and remove the install step
entirely (the app honours `FFPROBE_PATH`, `voiceStudioService.js:96`, so "installed but not on
PATH" is also a pass). **Free disk** chooses between `apt-get install -y ffmpeg` and a
checksum-verified static binary. **Memory** is recorded because `install-dev-app.sh` refuses
below RAM+swap 2800 MiB, so an install that crowds the box would surface at the next deploy
rather than now.

The same `command -v ffprobe` on the **production** host (PRE-1) remains unmeasured and blocked
by the same missing credentials.

### The corrected minimal D1/D2 proposal

Changed from `f6e522460`: the lifecycle rule is **removed**, versioning is **argued rather than
asserted**, and the configuration change now carries an explicit named trade requiring Evoni's
ruling. Everything else stands.

1. **One bucket**, `us-east-1`, `episode-voice-testfixtures` — no `dev`/`prod` suffix to misread.
   **Block Public Access: all four ON at creation** (the account's are off, so nothing is
   inherited). **SSE-S3**, matching production. **Versioning off**, per the argument above.
   **No lifecycle rule.** **No bucket policy at all** — so an anonymous GET fails because nothing
   grants it, not because something denies it, which is the cleanest possible control for A1.
2. **One inline IAM statement** on `episode-dev-backend-role`: `s3:PutObject`, `s3:GetObject`,
   `s3:DeleteObject` on `arn:aws:s3:::episode-voice-testfixtures/*` and `s3:ListBucket` on the
   bucket. No existing statement touched. Evoni's to run.
3. **One configuration line** — `S3_PRIMARY_BUCKET=episode-voice-testfixtures` in
   `/home/ubuntu/.config/episode-dev/app.env`, plus `pm2 restart episode-api --update-env`
   (required: the value is captured at module load). **Gated on Evoni confirming she does no
   wardrobe, scene or other asset work on the dev box**, because this is the one knob and Option
   A makes the box voice-only for new uploads.
4. **ffprobe**, only if the host check says it is absent, by whichever route the disk reading
   indicates.
5. **Cleanup**: exact recorded keys, deleted explicitly. No automatic expiration.

Cost is unchanged and remains pennies per month: $0 to create, under a cent of storage and
requests, $0 in-region transfer, no new compute. Rollback is unchanged and still four
independent reverse-order steps, none touching production. The six acceptance checks A1-A6 are
unchanged.

### Standing

The `NotResource` bucket-policy proposal and the signed-delivery implementation (13 source
files, 1 test file, application before policy) remain **unexecuted and unchanged**. No new media
service, endpoint, table, worker or upload mechanism is proposed; Option B is recorded as
declined-for-now, not adopted.

Blockers: **D1** corrected proposal above, unapproved, and gated on Evoni's dev-box usage ruling.
**D2** unmeasured — the host checks are prepared but this session has no valid AWS credentials.
**PRE-1** likewise blocked. **D3** effective anonymous read, measured. **D4 COMPLETE.** **D5a**
unproven. **D5b-dev** unproven, blocked by D1/D2. **D5b-prod** P1-P3 specified and unexecuted;
**P4 NOT TESTED, residual by decision.**

Phase 1C **NO-GO**.

---

## D2 MEASURED: ffprobe absent, disk comfortable, and the install needs no restart

Filed 2026-12-06. Nothing was installed, updated, restarted, created or configured. Everything
below the measurements is a proposal for separate approval, gated independently of D1.

### The measurements

Evoni ran the prepared read-only SSM diagnostic on `i-016395bb5f7a51a0b`. Actual host output,
not estimates:

- **ffprobe: ABSENT**
- **ffmpeg: ABSENT**
- **Root filesystem:** 20 GB total, 7.8 GB used, **12 GB available**, 41% used
- **RAM:** 1,910 MiB total, 424 MiB used, 1,253 MiB available
- **Swap:** not measured

**D2 remains OPEN.** ffprobe is missing, so `createSource` fails `400 UNREADABLE` at
`voiceStudioService.js:320-327` before anything else is attempted.

Three readings against the box's own guards, from `install-dev-app.sh` and the runbook:

- **Disk is comfortable.** The installer refuses below `MIN_FREE_MIB` 2,048 MiB free. At 12 GB
  there is roughly six times that margin, and even a worst-case ffmpeg dependency chain leaves it
  far clear. The disk question that chose between apt and a static binary is **settled in favour
  of apt**.
- **Memory is thin, and the unmeasured swap matters.** `install-dev-app.sh:62-65` refuses when
  RAM+swap is under **2,800 MiB**. The runbook records 1.9 GiB RAM + 1 GiB swap (`/swapfile`, in
  `/etc/fstab`) — about 2,934 MiB, a margin of roughly **134 MiB**. Measured RAM alone is 1,910
  MiB, so **if the swapfile were not active the box would already be below the deploy guard**.
  Swap is therefore not an idle curiosity; it is added to the verification step below.
- **An install does not consume RAM**, so the thin margin does not argue against the install. It
  argues for measuring swap once, now, while a read-only command is cheap.

### Why D2 is the safest thing on the board

Worth stating before the plan, because it changes how the approval should be weighed:
**installing ffprobe changes no application behaviour.** Every code path that invokes it —
Voice Studio `createSource`, the raw-clip pipeline (`rawClipMedia.js:40-41`), the Episode Editor
probe (`episodeEditService.js:93`) — also needs an S3 bucket, and no bucket is configured on the
box. So the install moves the failure one step later in each path and nothing else. It is purely
additive, trivially reversible, and **genuinely independent of the D1 ruling**, which is
precisely what keeping them separately gated is for.

### Step 0 — verification, read-only, separately approvable

Evoni asked for the OS, package availability and installed dependencies to be verified before
any command is recommended. **This session cannot verify them**: the AWS credentials are still
invalid (`InvalidClientTokenId`), and the OS release is not recorded in the runbook — the only
package evidence there is PostgreSQL 17 installed from the pgdg apt repository, which
establishes that apt is in use but not which release. Recommending `apt-get install ffmpeg`
without knowing the release would be a guess dressed as a plan.

So the verification is itself the next step, and it is entirely non-mutating:

```bash
aws ssm send-command \
  --instance-ids i-016395bb5f7a51a0b \
  --document-name AWS-RunShellScript \
  --comment "Phase 1C D2 read-only package verification" \
  --parameters 'commands=[". /etc/os-release; echo \"$PRETTY_NAME | $VERSION_CODENAME | $(dpkg --print-architecture)\"","dpkg -s ffmpeg 2>/dev/null | head -2 || echo ffmpeg-not-installed","apt-cache policy ffmpeg","apt-get install -s --no-install-recommends ffmpeg 2>&1 | tail -15","awk \"/^MemTotal|^SwapTotal/\" /proc/meminfo","swapon --show || echo no-swap-active"]'
```

Each line and what it settles:

- **`/etc/os-release`** — the release and codename, which determine the package name and version.
- **`dpkg -s ffmpeg`** — confirms absence at the package level, not just on PATH.
- **`apt-cache policy ffmpeg`** — whether a candidate exists at all, from which repository
  (`ffmpeg` lives in **universe** on Ubuntu; if universe is not enabled there is no candidate and
  the apt route is off the table before anything is attempted).
- **`apt-get install -s --no-install-recommends ffmpeg`** — a **simulation**. It writes nothing
  and installs nothing, and its last lines name every dependency that would be pulled and print
  the authoritative `After this operation, N MB of additional disk space will be used.` This is
  the "verify package availability and installed dependencies" answer, from the box rather than
  from memory.
- **`/proc/meminfo` and `swapon --show`** — closes the one gap in the measurements, against the
  134 MiB guard margin above.

Note deliberately **excluded**: `apt-get update`. It rewrites `/var/lib/apt/lists`, which is a
mutation, and Evoni's instruction says not to update packages. The consequence is that
`apt-cache policy` may report a stale candidate; if the simulate shows a version that later
fails to download, `apt-get update` becomes part of the install step, not the verification step.

### Step 1 — the install, separately approvable, only after Step 0

```bash
sudo apt-get install -y --no-install-recommends ffmpeg
```

- **`--no-install-recommends` is not cosmetic.** On a server the recommends set drags in X11,
  SDL and desktop codec packages that nothing here uses. Omitting it is the difference between a
  few hundred MB and potentially over a gigabyte. The app needs two binaries, not a media
  desktop.
- **Why `ffmpeg` rather than an ffprobe-only package:** Debian/Ubuntu ship both binaries in the
  single `ffmpeg` package; there is no separate `ffprobe` package to install. The raw-clip and
  Episode Editor paths want **ffmpeg** as well (`rawClipMedia.js:40`, `episodeEditService.js:93`),
  so one package covers all three callers.
- **Expected disk impact:** to be taken from Step 0's simulate line, not guessed here. The order
  of magnitude is a few hundred MB against 12 GB free; the authoritative number is one command
  away and will be recorded before the install, not after.
- **If Step 0 shows no candidate** (universe disabled, or a release without the package), the
  fallback is a checksum-verified static build to `/usr/local/bin/ffprobe` with
  `FFPROBE_PATH=/usr/local/bin/ffprobe` in `app.env` — but that is an application-configuration
  edit, so it would reopen the D1-style gate and is deliberately **not** proposed unless Step 0
  forces it.

### Service interruption risk: none expected, and no restart required

- **No service is restarted by the package.** `ffmpeg` is a leaf package with no systemd unit;
  installing it does not touch pm2, nginx or PostgreSQL.
- **The app does not need restarting to see it.** `rawClipMedia.js:93-97` spawns the binary with
  `spawn(cmd, args, …)` and **no shell**, so Node resolves `ffprobe` through the parent's `PATH`
  **at each spawn**. `PATH` already contains `/usr/bin`, which is where apt puts it. The next
  upload attempt finds it. This is a real difference from D1, which does require
  `pm2 restart --update-env` because the bucket is captured at module load — another reason the
  two gates are properly separate.
- **The one real risk is lock contention:** if `unattended-upgrades` is mid-run, apt will wait or
  fail with a lock error. That is a retry, not a fault, and it changes nothing when it happens.
- **The dev app is bound to 127.0.0.1:3002** behind nginx; no public-facing behaviour changes
  either way.

### Post-install validation

1. `command -v ffprobe` → expect `/usr/bin/ffprobe`; `ffprobe -version | head -1`.
2. **Exercise the exact invocation the app uses**, rather than merely proving the binary runs —
   generate a one-second tone and probe it with the same argument vector as
   `voiceStudioService.js:96-99`:
   ```bash
   ffmpeg -v error -f lavfi -i sine=frequency=440:duration=1 -y /tmp/d2check.wav && \
   ffprobe -v error -print_format json -show_format -show_streams /tmp/d2check.wav | head -20 && \
   rm -f /tmp/d2check.wav
   ```
   A JSON document with an audio stream and a non-zero duration is the pass; this is what
   `readAudioProbe` consumes, so it proves the shape the app needs and not just the exit code.
3. `df -h /` — record the actual disk delta against the pre-install 12 GB.
4. `curl -s 127.0.0.1:3002/health` — confirm the app is untouched, which it should be, since
   nothing restarted it.
5. **Voice Studio still fails, and should.** With no bucket configured an upload now reaches the
   S3 step and returns **503**, not `400 UNREADABLE`. That change of error is the evidence D2 is
   closed; it is **not** evidence that D1 is.

### Rollback

- **Precise:** read the exact package list from the install transaction in
  `/var/log/apt/history.log` and `apt-get purge -y` those names. Preferred over a blanket
  `autoremove`, which can take unrelated packages with it.
- **Simple:** `sudo apt-get purge -y ffmpeg` leaves the pulled libraries behind — harmless, and
  they cost only disk.
- **No rollback is required for correctness.** Nothing depends on ffmpeg being absent, no
  configuration references it, and leaving it installed changes no behaviour while the bucket is
  unset. Rollback exists for tidiness, not for safety.

### Standing

**D1 and D2 remain independently gated.** D2 needs a package and nothing else — no bucket, no
IAM, no configuration edit, no restart. D1 still needs the bucket, the scoped IAM statement, the
`app.env` line, a restart, and Evoni's ruling on whether the dev box does any wardrobe or scene
asset work, since `assetBucket.js:14` offers one knob for every asset path.

Production is untouched by all of the above, and PRE-1 — `command -v ffprobe` on the
**production** host — is still unmeasured and still blocked by this session's invalid
credentials.

Blockers: **D1** proposal filed, unapproved, gated on the dev-box usage ruling. **D2** measured
and **OPEN**; Step 0 verification prepared and unexecuted. **D3** effective anonymous read,
measured. **D4 COMPLETE.** **D5a** unproven. **D5b-dev** unproven, blocked by D1 and D2.
**D5b-prod** P1-P3 specified and unexecuted; **P4 NOT TESTED, residual by decision.**

Phase 1C **NO-GO**.

---

## CORRECTION: the ffmpeg install has a real blast radius, and it costs resources

Filed 2026-12-06. Two qualifications from Evoni against `709287099`, both correct, both recorded
with the reasoning rather than quietly softened. Step 0 was approved and **could not be
executed** — see the last section. Nothing was installed, updated, restarted or configured.

### Correction 1: "blast radius is nil" was wrong

I wrote that installing ffprobe "changes no application behaviour" and that the blast radius is
"nil", on the reasoning that every caller also needs an S3 bucket. Evoni's qualification:

> Installing FFmpeg may activate previously failing application code paths, so do not describe
> its blast radius as zero.

That is right, and the code is more specific than the qualification needed to be. My claim
assumed every path fails *before* doing work. One does not:

**`rawClipMedia.js:188-196` tolerates a missing ffprobe.** The raw-clip path catches the failure,
logs `ffprobe missing; keeping the clip without its length`, and **carries on** with a null
duration. So the pipeline does not stop today — it degrades. With ffmpeg present it would stop
degrading and start doing the work it was written to do:

- **Thumbnail generation** (`:201-209`) — an ffmpeg seek-and-extract, currently impossible.
- **Green-screen cutout** (`:358`) — an ffmpeg transcode producing a WebM, then an upload. A
  transcode is CPU-bound and can run until `JOB_TIMEOUT_MS`, which is **four hours**
  (`:46`), writing output under `TMP_DIR` (`:47`), swept only after six hours.
- **Probing** in `episodeEditService.js:93` and the Voice Studio path, both of which currently
  fail immediately.

So the corrected statement: **installing ffmpeg converts several fast failures into real work
that then fails at the S3 step.** On a 1.9 GiB box that work is CPU saturation (mitigated by
`low: true`, `os.setPriority(pid, 15)` at `:103-104`) and temp files on the same 20 GB root
filesystem. The bound is that the **dev worker is off by default** (runbook; issue #3714), so
these paths run only when a request drives them — but "only when someone uses the box" is a
bound, not an absence.

The original claim is withdrawn. The install is still low-risk and still independent of D1; it
is **not** behaviourally inert, and the register should not be read as saying so.

### Correction 2: the install itself consumes resources

I wrote that "an install does not consume RAM". Evoni's qualification:

> Package installation consumes resources; assess the measured memory and swap before
> implementation.

Also right. apt downloads `.deb` files into `/var/cache/apt/archives`, dpkg unpacks them, and
both hold memory and disk while they run. Assessed against the measurements rather than waved
through:

- **Memory.** 1,253 MiB available was measured. apt and dpkg for a package set this size peak in
  the low hundreds of MiB — comfortable, with the caveat that *available* was a single reading
  at one moment, not a floor. The thing to avoid is running the install while something else is
  working the box.
- **Swap: still the open number.** The runbook's 1 GiB `/swapfile` gives RAM+swap ≈ 2,934 MiB
  against `install-dev-app.sh`'s 2,800 MiB guard — **134 MiB of margin**. It is in Step 0 for
  exactly this reason, and the install should not proceed until it reads back as active.
- **Disk, transiently doubled.** The download cache and the unpacked files coexist. Both fit
  easily in 12 GB, and `sudo apt-get clean` afterwards reclaims the cache — added to the Step 1
  procedure.
- **Timing, added as a precondition.** Do not install during a deploy or a dev-database refresh.
  `install-dev-app.sh` and `refresh-dev-db.sh` both have their own memory and disk guards, and an
  apt run competing with either is how a thin margin becomes a failed deploy.

### Step 0: approved, and blocked on credentials

Evoni approved the read-only verification on the development instance only. It could not be run
from this session:

```
$ aws sts get-caller-identity
An error occurred (InvalidClientTokenId) when calling the GetCallerIdentity operation:
The security token included in the request is invalid.
```

This is the third consecutive attempt with the same result; the environment's AWS credentials
are not valid. The authorization exists under F-Tools-5 and from Evoni directly — the
credentials do not. The command is unchanged from `709287099` and is restated here so it can be
run without scrolling back:

```bash
aws ssm send-command \
  --instance-ids i-016395bb5f7a51a0b \
  --document-name AWS-RunShellScript \
  --comment "Phase 1C D2 read-only package verification" \
  --parameters 'commands=[". /etc/os-release; echo \"$PRETTY_NAME | $VERSION_CODENAME | $(dpkg --print-architecture)\"","dpkg -s ffmpeg 2>/dev/null | head -2 || echo ffmpeg-not-installed","apt-cache policy ffmpeg","apt-get install -s --no-install-recommends ffmpeg 2>&1 | tail -15","awk \"/^MemTotal|^SwapTotal/\" /proc/meminfo","swapon --show || echo no-swap-active"]'
```

```bash
aws ssm get-command-invocation --command-id <id> --instance-id i-016395bb5f7a51a0b --query StandardOutputContent --output text
```

The four things it must answer, as Evoni listed them: **operating system and version**;
**ffmpeg package availability** (and whether universe is enabled, since there is no candidate
without it); **active swap and the RAM-plus-swap total**; and the **simulated dependency list
with the authoritative disk estimate** from apt's own `After this operation…` line. None of the
six commands writes anything; `apt-get update` is deliberately absent.

If the credentials are not going to be fixed in this session, the register carries these
measurements the same way it has carried every other console reading: Evoni runs it, pastes the
raw output, and it is filed as measured evidence.

### Standing

**No package installation is authorized**, and none was attempted. D1 remains separately gated
and still waits on the dev-box asset-usage ruling. Production is untouched; PRE-1 on the
production host remains unmeasured and blocked by the same credentials.

Blockers: **D1** proposal filed, unapproved. **D2** OPEN; Step 0 approved and blocked on
credentials. **D3** measured. **D4 COMPLETE.** **D5a** unproven. **D5b-dev** unproven, blocked by
D1 and D2. **D5b-prod** P1-P3 specified and unexecuted; **P4 NOT TESTED, residual by decision.**

Phase 1C **NO-GO**.

---

## FFMPEG DEPENDENCY AND EXECUTION-PATH AUDIT

Filed 2026-12-06 at Evoni's request, before any install. **Read-only throughout:** nothing was
installed, no service restarted, no environment variable changed, no production job or
deployment configuration touched, and no rendering pipeline created or duplicated. Two of the
seven questions need host access and could not be answered from here; they are marked as such
rather than estimated.

### 1. Where Prime Studios invokes ffmpeg and ffprobe

There are **four independent abstractions** over the same two binaries, plus one direct
`execFile`. This is pre-existing duplication, and it is the main structural finding of the audit.

**A. The live pipeline — `rawClipMedia.run()`** (`:93-97`, `spawn`, no shell), configured by
`FFMPEG_PATH` / `FFPROBE_PATH` (`:40-41`), defaulting to bare `ffmpeg` / `ffprobe` on `PATH`:

| Call site | Binary | Work |
|---|---|---|
| `rawClipMedia.js:188` | ffprobe | clip duration/size on upload |
| `rawClipMedia.js:203` | ffmpeg | 480px JPEG thumbnail |
| `rawClipMedia.js:273` | ffprobe | duration of a file or link |
| `rawClipMedia.js:395` | ffmpeg | 16x16 rawvideo sample frame (key-colour pick) |
| `rawClipMedia.js:422` | ffmpeg | **green-screen cutout**, with `-progress pipe:1` |
| `rawClipMultipart.js:199,219` | both | probe and thumbnail for multipart uploads |
| `voiceFootageExtract.js:101,105,110` | both | footage audio extraction |
| `voiceStudioService.js:98` | ffprobe | **the Voice Studio source probe — the D2 blocker** |
| `episodeEditService.js:96` | ffprobe | angle/source probe |
| `sceneGenerationService.js:1373` | ffmpeg | direct `execFile('ffmpeg', …)`, bare name |

**B. `websiteSlotService.js:100`** — `execFile(process.env.FFPROBE_BIN || 'ffprobe', …)`. Note
the variable: **`FFPROBE_BIN`, not `FFPROBE_PATH`.** Setting `FFPROBE_PATH` would not reach this
call site. A latent inconsistency, recorded, not changed.

**C. `postProcessingService.js:28-29`** — fluent-ffmpeg, defaulting to `/usr/bin/ffmpeg` and
`/usr/bin/ffprobe` on Linux. Reachable from `src/routes/sceneSetRoutes.js:20` and
`src/queues/sceneRefinementQueue.js:100`. Colour grade, sharpen, vignette; x264 CRF 18.

**D. `ffmpegService.js:7-8`** — fluent-ffmpeg defaulting to **`C:\ffmpeg\bin\ffmpeg.exe`**.
Required lazily at `youtubeService.js:361` for scene detection and frame extraction.

**E. `VideoProcessingService.js:19-20`** — hardcoded `<repo>/bin/ffmpeg.exe`. Required at
`sceneLibraryController.js:10`. **There is no `bin/` directory in the repository.** The comment
says "fallback to system ffmpeg"; the code has no fallback and no existence check, and
`extractMetadata` swallows the spawn failure at `:51` (`.catch(err => ({stdout:'', stderr:''}))`),
parses empty output and returns null metadata **silently**. On Linux this path has never worked
and never reported that it did not.

D and E are Windows-era paths that cannot function on the Linux hosts. They are live code
reachable from a controller and a route, not archived files.

### 2. Is ffmpeg available through a container, worker or bundled binary?

**No, on all three counts. The host binary is the only possible source.**

- **Container:** `Dockerfile` and `Dockerfile.prod` are `FROM node:20-alpine` and run only
  `npm ci`; **neither installs ffmpeg** (no `apk add`, no `apt-get`). No workflow under
  `.github/workflows/` references docker at all, and the deploy path is SSM → on-box scripts →
  pm2. Containers are neither the runtime nor a source of the binary.
- **Bundled:** `fluent-ffmpeg@^2.1.3` is present in `package.json` and `node_modules`, but it is
  a **wrapper that shells out** — it ships no binary. There is no `ffmpeg-static`,
  `@ffmpeg-installer/*` or similar in the dependency tree. The `bin/ffmpeg.exe` that
  `VideoProcessingService` expects does not exist in the repository.
- **Worker:** `episode-worker` is a pm2 process on the **same host** as `episode-api`
  (`ecosystem.config.js:124-129`, `src/workers/start.js`). Same filesystem, same `PATH`. It is
  not a separate environment and cannot supply a binary the host lacks.

### 3. Which execution environment actually does the work

One host, two pm2 processes, no container and no separate render node:

- **`episode-api`** (port 3002, bound to 127.0.0.1) does the **synchronous** media work inline:
  probing, thumbnails, the key-colour sample, **green-screen background removal**
  (`rawClipMedia.js:422`), footage audio extraction, and the Voice Studio probe.
- **`episode-worker`** (`src/workers/start.js`) loads `videoRenderer` (Bull/Redis) and
  `sceneGenerationWorker`. **Video rendering** is `videoRenderer.js:536` — fluent-ffmpeg over a
  `concat` demuxer, x264 `-preset medium`, `-pix_fmt yuv420p`, `-movflags +faststart`. Frame
  composition is done in **`node-canvas`**, not ffmpeg (`:15`, `:337`). The worker is **off by
  default** (`GENERATION_WORKER_ENABLED`, issue #3714).
- **Audio conversion** is `voiceFootageExtract.js:105`; **Voice Studio does no conversion at
  all** — it probes, hashes and stores the file as uploaded.
- **"Prime picture-in-picture composition":** no ffmpeg `filter_complex` or `overlay=` exists
  anywhere in `src/`. The only compositing is node-canvas in the renderer and
  `sharp`-style image work in the overlay services. **If a PiP feature is expected to be
  ffmpeg-based, it is not implemented that way today** — worth flagging rather than assuming I
  mapped it to the wrong service.

### 4. Resources and current workload

**Development instance `i-016395bb5f7a51a0b` — measured** (Evoni's SSM run, filed above):
20 GB disk with 12 GB free (41% used); 1,910 MiB RAM, 1,253 MiB available; **swap not measured**,
and the runbook's 1 GiB `/swapfile` leaves only ~134 MiB over `install-dev-app.sh`'s 2,800 MiB
RAM+swap guard.

**Production — NOT MEASURED.** This session's AWS credentials remain invalid
(`InvalidClientTokenId`, fourth attempt), so production RAM, swap, disk and current workload are
unknown, as is whether ffmpeg exists there (PRE-1). **No production figure in this audit is
estimated or inferred.** Note that the green-screen path can hold a tmp file sized at
`KEY_MB_PER_SECOND` 1.2 MB/s of clip and requires `KEY_MARGIN_BYTES` 500 MB free
(`rawClipsService.js:713-721`), so production free disk is a real input to any future decision
there — not to this one.

### 5. Does Ubuntu's ffmpeg 4.4.2 cover what the pipeline uses?

4.4.2 is the **Ubuntu 22.04 (jammy)** version, which is consistent with a jammy box; the OS has
still not been verified from the host, so that remains Evoni's datum rather than a measurement.

Complete requirement inventory, gathered from the argument builders:

- **Filters:** `scale`, `fps`, `chromakey`, `despill`, `format=yuva420p`
  (`rawClipsService.js:768-785`); `select='gt(scene,…)'`, `showinfo` (`ffmpegService.js:36`);
  `eq`, `curves`, `unsharp`, `vignette` (`postProcessingService.js:208-217`).
- **Encoders:** `libvpx-vp9` with **alpha** (`-pix_fmt yuva420p`, `-row-mt 1`, `-auto-alt-ref 0`,
  `-deadline realtime`, `-cpu-used 8`), `libopus`, `libx264`, mjpeg via `-q:v`.
- **Input/protocol:** the `concat` demuxer; http(s) with `-reconnect`, `-reconnect_streamed`,
  `-reconnect_delay_max`, `-rw_timeout`.
- **Other:** `-progress pipe:1` emitting `out_time_us`; `-movflags +faststart`; `rawvideo`
  `rgb24` to `pipe:1`.

**Every one of these exists in upstream FFmpeg 4.4** — `despill` since 4.0, `chromakey` since
3.1, the rest long-standing. The code even anticipates older builds: `progressSeconds`
(`rawClipsService.js:794-796`) accepts `out_time_ms` as well as `out_time_us`.

**The residual risk is build flags, not version.** `libvpx-vp9`, `libopus` and `libx264` are
*external* libraries that must have been compiled in. Ubuntu's `ffmpeg` package is built with all
three, so the expected answer is yes — but that is knowledge, not measurement, and it cannot be
verified without the binary present. The honest statement: **4.4.2 is expected to be sufficient,
and the only way to confirm is to check the installed build**, which is a post-install
verification, not a pre-install one:

```
ffmpeg -hide_banner -encoders | grep -E "libvpx-vp9|libopus|libx264"
ffmpeg -hide_banner -filters  | grep -E "chromakey|despill|unsharp|vignette|curves"
```

If any line is missing, the distro package is the wrong answer and the decision reopens.

### 6. Why host ffmpeg is missing, and whether installing it is necessary

**Why:** nothing ever installed it. `install-dev-app.sh` installs **node dependencies only** —
`npm ci` at `:96-98`, plus the tree swap and migrations. It runs no `apt-get` and no system
package step at any point. The dev box was built in November 2026 (Tasks #3715/#3716) as an
app-plus-local-database box; system media tooling was never part of that provisioning. There is
**no record of a deliberate decision to exclude it** — this is an omission, not a policy.

**Is it necessary?** For the Phase 1C objective, **yes, and there is no alternative within the
existing architecture.** Voice Studio's `createSource` probes before anything else
(`voiceStudioService.js:320-327`) and fails `400 UNREADABLE` without the binary. The probe cannot
be satisfied by a container (none is used, and none would contain it), by the worker (same
host), or by a bundled module (fluent-ffmpeg ships nothing). The only remaining options would be
to remove the probe or to add a second media path — the first weakens a real validation, the
second is exactly the duplication the instruction forbids.

### 7. The safest solution within the existing architecture

**Install the distribution ffmpeg package on the development instance only, and change nothing
else.** Concretely, and unchanged from the plan at `709287099` as corrected at `0f6747b5a`:

- `sudo apt-get install -y --no-install-recommends ffmpeg` on `i-016395bb5f7a51a0b`, after the
  approved Step 0 verification has actually run.
- **No `FFMPEG_PATH` or `FFPROBE_PATH` is set.** The live pipeline (abstraction A) defaults to
  the bare names on `PATH`, and `spawn` resolves `PATH` at each call, so **no pm2 restart is
  needed** and no environment variable changes. This is the single smallest intervention that
  reaches every live call site.
- **Production is not touched.** It is outside Phase 1C's development-readiness scope and its
  state is unmeasured.
- **No new service, wrapper, queue, container or render path.** The audit's finding is that the
  codebase already has four ffmpeg abstractions; the correct response is to add none, which this
  plan does.

Consolidating abstractions C, D and E, fixing `VideoProcessingService`'s silent failure, and
reconciling `FFPROBE_BIN` with `FFPROBE_PATH` are **real defects worth their own work** and are
explicitly **not** proposed here. They are pre-existing, unrelated to Phase 1C, and folding them
into a readiness install would be scope creep on a security gate.

### Risks

1. **Previously-dead paths wake up.** Confirmed at `0f6747b5a`: `rawClipMedia.js:188-196`
   tolerates a missing ffprobe and carries on, so the install converts fast degradation into real
   work — thumbnails and the VP9 cutout transcode, CPU-bound up to a four-hour job timeout, with
   temp files on the same root filesystem. Mitigated by `low: true` / nice 15 and by the worker
   being off by default; not eliminated.
2. **Abstractions C/D/E stay broken.** The install does not fix them: D and E point at Windows
   paths regardless. Anyone reading "ffmpeg is installed" as "the video features work" would be
   wrong, and E will keep failing silently.
3. **Build-flag uncertainty** until the post-install encoder/filter check above is run.
4. **Memory margin.** ~134 MiB over the deploy guard, with swap unmeasured; the install must not
   run during a deploy or a database refresh.
5. **Disk**, transiently doubled by apt's download cache; `apt-get clean` afterwards. 12 GB free
   makes this comfortable.
6. **Production remains unmeasured** and unaddressed by this plan, by design.

### The actual missing dependency

**The `ffmpeg` system package on `i-016395bb5f7a51a0b`** — supplying both `/usr/bin/ffmpeg` and
`/usr/bin/ffprobe`. Nothing else is missing: the Node wrapper is installed, the configuration
hooks exist, and the call sites are correct. One package, on one development host.

**Awaiting approval before any implementation.** Step 0's read-only verification is approved but
still unexecuted for want of valid credentials; Step 1 is unapproved. D1 remains separately
gated. Phase 1C **NO-GO**.

---

## CONDITIONAL INSTALL: STOPPED AT PRECONDITION 1

Filed 2026-12-06. Evoni conditionally approved installing the Ubuntu ffmpeg package on
`i-016395bb5f7a51a0b`, subject to five preconditions, with the standing instruction: *"If any
prerequisite fails or differs from the audit, stop and report rather than proceeding."*

**Precondition 1 fails. Nothing was installed and no further precondition was attempted.**
Nothing was restarted, configured or changed anywhere.

### Precondition status

| # | Precondition | Status |
|---|---|---|
| 1 | Resolve the credential blocker; confirm account, region, instance identity | **FAILED — blocks 2 and 5** |
| 2 | Measure RAM, swap, disk, active workloads | **NOT ATTEMPTED** (needs 1) |
| 3 | APT plan uses `--no-install-recommends`, removes/upgrades nothing | **CONFIRMED** (below) |
| 4 | Binaries reachable by the existing pm2 services | **CONFIRMED** (below) |
| 5 | Report unexpected resource/package/operational risk | **PARTIAL** — code-side risks reported; host-side unmeasurable |

### Why precondition 1 cannot be resolved from this session

The blocker is diagnosed, and it is not a wrong value or an expired token. **This session's
environment has no AWS credentials at all.**

Read from the environment record (`Prime Studios — GitHub Intake`,
`env_01JzwpDT7YquUjpyC3CLY6nq`, personal, this session's current environment):

- `environment_variable_names: null` — **no environment variables are configured.**
- `network_secrets: []` — **no stored credentials.**
- `allowed_hosts: ["elevenlabs.io"]`, with package managers and MCP servers allowed.

The `InvalidClientTokenId` responses are consistent with this: the request reaches AWS STS — so
the network path works — and AWS rejects the identity because no valid key is being presented.
F-Tools-5 provides for "the credentials she put in the environment secrets"; **this environment
does not currently hold them.**

**I cannot fix this, and should not try.** A secret value is never set from a session; Evoni
enters it herself. Two routes, and the second is recommended:

1. **Add them to the environment.** AWS SigV4 signs each request, so AWS credentials cannot be
   stored as a network secret (those inject a header into a request; they cannot sign one). They
   would have to be **environment variables** — `AWS_ACCESS_KEY_ID` and
   `AWS_SECRET_ACCESS_KEY`, entered in the environment's settings, picked up by a **new**
   session. The trade-off, stated plainly: environment variables are stored and displayed in
   plain text and are readable by every session and every command on that environment. For
   long-lived AWS keys with SSM reach to the production estate, that is a real and durable
   exposure.
2. **Keep running them yourself** (recommended). Every host measurement in this assessment has
   been produced this way, pasted as raw output, and filed as measured evidence. For a handful
   of read-only checks and one `apt-get install`, that is both cheaper and safer than parking
   production-capable keys in a plaintext variable.

Route 2 also keeps the install itself where the standing rules already put irreversible-adjacent
work: in Evoni's hands.

### What precondition 1 would have confirmed, and still must

Unchanged and unanswered: the AWS **account id**, the **region**, and the **exact instance
identity** of `i-016395bb5f7a51a0b` — confirming the target is the development box and not
something else. The identity check is not a formality here: the production storage bucket is
named `-dev`, so this estate has already demonstrated that a name is not an identity.

```bash
aws sts get-caller-identity
aws ssm describe-instance-information \
  --filters "Key=InstanceIds,Values=i-016395bb5f7a51a0b" \
  --query "InstanceInformationList[].{Id:InstanceId,Ping:PingStatus,Platform:PlatformName,Version:PlatformVersion,Agent:AgentVersion}"
aws ec2 describe-instances --instance-ids i-016395bb5f7a51a0b \
  --query "Reservations[].Instances[].{Type:InstanceType,State:State.Name,Tags:Tags}"
```

`describe-instance-information` also returns `PlatformName` and `PlatformVersion`, which answers
the still-unverified **operating system** without a shell command — and would confirm or refute
the 4.4.2/jammy assumption before Step 0 even runs.

### Precondition 2, folded into the Step 0 command

Not attempted. The approved Step 0 command already covers RAM, swap and the package questions;
**active workloads** were not in it, so two read-only lines are added for when it can run:

```
"uptime","ps -eo pcpu,pmem,etime,comm --sort=-pcpu | head -8"
```

Load average, and the top processes by CPU — enough to see whether a deploy, a database refresh
or a render is in flight, which is the operational precondition recorded at `0f6747b5a`.

### Precondition 3: confirmed, from the plan rather than the host

The command is exactly `sudo apt-get install -y --no-install-recommends ffmpeg`. It contains no
`remove`, `purge`, `upgrade`, `dist-upgrade` or `autoremove`, and `apt-get install` of a single
package does not upgrade unrelated packages — it installs the named package and the dependencies
it requires. **`apt-get update` is excluded**, as instructed.

The authoritative proof that nothing unrelated is touched is Step 0's simulate, which prints
every package under `The following NEW packages will be installed` and would print any
`REMOVED`/`upgraded` line if one existed. **If the simulate shows any removal or any upgrade of
an unrelated package, that is a prerequisite differing from the audit, and the correct response
is to stop and report rather than proceed.**

### Precondition 4: confirmed, by code

The live pipeline spawns the bare names — `rawClipMedia.js:40-41` (`FFMPEG_PATH || 'ffmpeg'`,
`FFPROBE_PATH || 'ffprobe'`), with neither variable set on the box — through
`spawn(cmd, args, …)` at `:93-97` **with no shell**, so Node resolves them through the pm2
process's `PATH` **at each spawn**, not at module load. apt installs to `/usr/bin`, which is on
any default `PATH`. **The existing pm2 services will reach the binaries with no restart and no
path variable**, which is exactly what the approval forbids changing.

Two caveats that are properties of the codebase, not of the install: `postProcessingService`
hardcodes `/usr/bin/ffmpeg` (correct after an apt install, by luck rather than design), and
abstractions D and E point at Windows paths and **will remain broken afterwards** (R2, R3
below).

### Precondition 5: the risks, as far as they can be known

Code-side, unchanged from `5aa2bdfe8`: previously-degraded paths begin doing real work
(thumbnails, the VP9 transcode, four-hour job ceiling, temp files on the root filesystem);
abstractions C/D/E stay broken; build flags unverifiable until the binary exists.

Host-side — **unmeasurable from here, and therefore unreported rather than guessed**: current
load, swap state, and whether anything else is running on the box. Precondition 5 cannot be
honestly signed off until precondition 2 runs.

### Separate remediation items, as instructed

Documented here as distinct from Phase 1C, each independently actionable. **None is proposed for
this change, and none should be folded into a readiness install.**

**R1 — `FFPROBE_BIN` does not match `FFPROBE_PATH`.** `websiteSlotService.js:100` reads
`process.env.FFPROBE_BIN`; every other call site reads `FFPROBE_PATH`. Any future deployment
that relocates ffprobe and sets `FFPROBE_PATH` will silently miss this one site, which then
falls back to the bare name and may resolve to a different binary or none. One-line fix;
needs a check for anywhere `FFPROBE_BIN` is actually set before changing it.

**R2 — `VideoProcessingService` points at a binary that does not exist, and fails silently.**
`:19-20` hardcode `<repo>/bin/ffmpeg.exe` and `<repo>/bin/ffprobe.exe`; there is no `bin/`
directory in the repository and no fallback, despite the comment at `:18` saying "fallback to
system ffmpeg". `extractMetadata` catches the spawn failure at `:51`
(`.catch(err => ({stdout: err.stdout || '', stderr: err.stderr || ''}))`), parses the empty
string, and returns null duration, width, height and bitrate **with no error logged**. It is
reachable from `sceneLibraryController.js:10`. This is the most serious of the three: a caller
cannot distinguish "this video has no metadata" from "ffmpeg was never invoked". Note it would
also violate the repo's own convention that every `catch` logs
(`scripts/lint-silent-catches.sh`).

**R3 — `ffmpegService` defaults to a Windows path.** `:7-8` default to
`C:\ffmpeg\bin\ffmpeg.exe` / `C:\ffmpeg\bin\ffprobe.exe`, reached lazily from
`youtubeService.js:361`. On Linux this throws rather than failing silently, so it is less
dangerous than R2, but it is dead on every host the application actually runs on.

**R4 (consolidation, lowest priority, largest).** Four abstractions over two binaries is the
root cause of R1-R3. Any consolidation is a behavioural change to live scene, wardrobe and
YouTube paths and needs its own review; it is recorded as an observation, **not** a proposal.

### Standing

Install **not performed**. Production untouched. No application code modified, no new ffmpeg
abstraction introduced, no path variable changed, no service restarted. Step 0 remains approved
and unexecuted; Step 1 remains conditionally approved and unreached.

Blockers: **credentials** — this environment holds none, and the resolution is Evoni's.
**D1** proposal filed, unapproved. **D2** OPEN. **D3** measured. **D4 COMPLETE.** **D5a**
unproven. **D5b-dev** unproven. **D5b-prod** P1-P3 specified and unexecuted; **P4 NOT TESTED,
residual by decision.**

Phase 1C **NO-GO**.

---

## R1-R3 FILED, AND THE ORDERED STEP 0 SEQUENCE

Filed 2026-12-06. No implementation code was modified, no credential added, no package
installed, no service restarted, no infrastructure created.

### Remediation issues

Filed separately from Phase 1C, each citing the exact file, the failure mode and the audit
evidence at `5aa2bdfe8`. All three are unlabeled: the intake gate fires on
`claude-intake-approved`, so they sit as records until Evoni chooses to dispatch them.

- **R1** — [#4018](https://github.com/angelcreator113/Episode-Canonical-Control-Record/issues/4018):
  `websiteSlotService.js:100` reads `FFPROBE_BIN` while six other sites read `FFPROBE_PATH`.
  Latent today; becomes active the moment ffprobe is relocated, which the D2 fallback
  contemplates.
- **R2** — [#4019](https://github.com/angelcreator113/Episode-Canonical-Control-Record/issues/4019):
  `VideoProcessingService.js:17-21` points at a `bin/ffmpeg.exe` that does not exist, has no
  fallback despite its comment, and swallows the spawn failure at `:47-56` so a caller cannot
  tell missing metadata from an uninvoked binary. Reachable from `sceneLibraryController.js:10`.
  **Not fixed by installing ffmpeg.**
- **R3** — [#4020](https://github.com/angelcreator113/Episode-Canonical-Control-Record/issues/4020):
  `ffmpegService.js:7-11` defaults to `C:\ffmpeg\bin\...`. Throws rather than failing silently,
  so less dangerous than R2. **Also not fixed by installing ffmpeg.**

**R4 stays an observation.** Four abstractions over two binaries is the root cause of R1-R3. No
consolidation is proposed, no fifth abstraction is introduced, and no ffmpeg service is created
or duplicated.

### Step 0, in order, and where each command runs

Five commands. **1, 2, 3 and 5 are AWS API calls** made from Evoni's laptop with her own
credentials. **4 is the only one that runs inside the development instance**, carried there by
SSM; its payload is read-only shell. Nothing writes, installs or restarts.

Run them one at a time, in this order, and stop if any answer differs from the audit.

**1 — AWS. Who am I, and in which account?**

```bash
aws sts get-caller-identity
```

Establishes the account id and the calling principal. Also confirms the region in use via the
profile/env, which `2` and `3` then depend on.

**2 — AWS. Is this instance the one we think, and what OS does it run?**

```bash
aws ssm describe-instance-information \
  --filters "Key=InstanceIds,Values=i-016395bb5f7a51a0b" \
  --query "InstanceInformationList[].{Id:InstanceId,Ping:PingStatus,Platform:PlatformName,Version:PlatformVersion,Agent:AgentVersion}"
```

`PingStatus` must be `Online` or command `4` cannot be delivered. **`PlatformName` and
`PlatformVersion` answer the operating-system question without a shell**, and settle whether the
4.4.2/jammy assumption holds before anything else is attempted.

**3 — AWS. Instance identity by tag, not by name convention.**

```bash
aws ec2 describe-instances --instance-ids i-016395bb5f7a51a0b \
  --query "Reservations[].Instances[].{Type:InstanceType,State:State.Name,Tags:Tags}"
```

Expect `Name=episode-dev-backend`. This check is not ceremony: in this estate the production
storage bucket is named `-dev`, so a name has already proven not to be an identity.

**4 — INSIDE the instance, via SSM. The host measurements.**

Written to a file rather than inlined, because the quoting is where these go wrong:

```bash
cat > step0.json <<'JSON'
{"commands":[
". /etc/os-release; echo \"OS: $PRETTY_NAME | $VERSION_CODENAME | $(dpkg --print-architecture)\"",
"echo '--- memory and swap ---'; free -m; swapon --show || echo 'no swap active'",
"echo '--- disk ---'; df -h /; df -h /tmp",
"echo '--- load and top processes ---'; uptime; ps -eo pcpu,pmem,etime,comm --sort=-pcpu | head -8",
"echo '--- pm2 ---'; sudo -u ubuntu -H bash -lc 'pm2 list' || echo 'pm2 not readable'",
"echo '--- ffmpeg present? ---'; command -v ffmpeg || echo FFMPEG_ABSENT; command -v ffprobe || echo FFPROBE_ABSENT; dpkg -s ffmpeg 2>/dev/null | head -2 || echo ffmpeg-not-installed",
"echo '--- candidate ---'; apt-cache policy ffmpeg",
"echo '--- simulation ---'; apt-get install -s --no-install-recommends ffmpeg 2>&1 | grep -vE '^Conf ' | tail -40",
"echo '--- removals/upgrades planned ---'; apt-get install -s --no-install-recommends ffmpeg 2>&1 | grep -E '^Remv |upgraded,' || echo 'none reported'"
]}
JSON

aws ssm send-command \
  --instance-ids i-016395bb5f7a51a0b \
  --document-name AWS-RunShellScript \
  --comment "Phase 1C D2 read-only Step 0" \
  --parameters file://step0.json \
  --query "Command.CommandId" --output text
```

Every line reads. There is no `apt-get update`, no install, no file written outside the JSON on
the laptop, and no service touched. `apt-get install -s` is a **simulation**: it resolves the
transaction and prints it without changing the system.

**5 — AWS. Collect the output.**

```bash
aws ssm get-command-invocation \
  --command-id <the id from 4> \
  --instance-id i-016395bb5f7a51a0b \
  --query StandardOutputContent --output text
```

### What each answer decides, and the stop conditions

| Reading | Expected | Stop if |
|---|---|---|
| Account / principal | Evoni's account | anything unexpected |
| `PingStatus` | `Online` | not Online — command 4 will not run |
| `PlatformVersion` | a release whose ffmpeg is 4.4.2 (22.04) | a different release — the capability analysis was written against 4.4 |
| `Name` tag | `episode-dev-backend` | any other instance |
| Swap | active, ≈1 GiB | inactive — RAM alone is 1,910 MiB, under the 2,800 MiB deploy guard |
| Disk | ≫2 GB free | under the installer's `MIN_FREE_MIB` 2,048 |
| Load / processes | idle | a deploy, refresh or render in flight |
| pm2 | `episode-api` online | unexpected process state |
| `apt-cache policy` | a candidate from universe | **none** — the apt route dies and the decision reopens |
| Simulation | `Inst` lines only | **any `Remv` line, or any upgrade of an unrelated package** |

Per Evoni's instruction the install command is **not given here as an instruction to execute**.
It is held until the Step 0 output has been reviewed and explicitly approved.

### Standing

No production modification, no credential added or exposed, no package installed, no service
restarted, no duplicate infrastructure or ffmpeg service, R1-R3 filed separately. D1 remains
separately gated. Phase 1C **NO-GO**.

---

## STEP 0 MEASURED: everything passes except the dependency count, which differs from the audit

Filed 2026-12-06. Evoni executed the Step 0 sequence from her laptop; the raw output is below as
measured evidence. **Nothing was installed, updated, restarted or configured.** One reading
differs from what the audit predicted, so under her standing instruction — *"If any prerequisite
fails or differs from the audit, stop and report rather than proceeding"* — the install is
**not** proposed for execution in this entry.

### Commands 1-3, AWS API, from the laptop

```
$ aws sts get-caller-identity
{
    "UserId": "AIDAZI2LDARQZQMRI4J7D",
    "Account": "637423256673",
    "Arn": "arn:aws:iam::637423256673:user/evoni-admin"
}
```

Account **637423256673**, independently corroborated by the bucket names already filed
(`episode-deploy-builds-637423256673`, `episode-metadata-cloudtrail-637423256673`). The
principal is an IAM **user**, not an assumed role, so no session-token expiry applies.

```
$ aws ssm describe-instance-information --region us-east-1 --filters "Key=InstanceIds,Values=i-016395bb5f7a51a0b" ...
[{"Id": "i-016395bb5f7a51a0b", "Ping": "Online", "Platform": "Ubuntu", "Version": "22.04", "Agent": "3.3.4793.0"}]
```

```
$ aws ec2 describe-instances --region us-east-1 --instance-ids i-016395bb5f7a51a0b ...
[{"Type": "t3.small", "State": "running", "Tags": [
  {"Key": "Cost-Attribution", "Value": "dev-isolation"},
  {"Key": "Environment", "Value": "dev"},
  {"Key": "Keystone", "Value": "F-Deploy-1"},
  {"Key": "Name", "Value": "episode-dev-backend"},
  {"Key": "Phase", "Value": "B"}]}]
```

**Identity confirmed four ways** — instance id, `Name` tag, `Environment=dev` and
`Cost-Attribution=dev-isolation` — rather than by the name alone, which this estate has already
shown to be unreliable. `t3.small` matches the measured 1,910 MiB.

### Command 4, inside the instance via SSM (read-only), collected by command 5

```
OS: Ubuntu 22.04.5 LTS jammy amd64
--- memory and swap ---
               total        used        free      shared  buff/cache   available
Mem:            1910         422         123          27        1364        1254
Swap:           1023         120         903
NAME      TYPE  SIZE   USED PRIO
/swapfile file 1024M 120.3M   -2
--- disk ---
Filesystem      Size  Used Avail Use% Mounted on
/dev/root        20G  7.8G   12G  41% /
Filesystem      Size  Used Avail Use% Mounted on
/dev/root        20G  7.8G   12G  41% /
--- load and top processes ---
 19:11:50 up 31 days, 52 min,  0 users,  load average: 0.00, 0.00, 0.00
%CPU %MEM     ELAPSED COMMAND
 0.2  8.9    15:02:57 node /home/ubun
 0.1  0.2 30-23:59:46 redis-server
 0.1  3.0    21:54:43 node /home/ubun
--- pm2 ---
episode-api online 13
episode-worker online 1
--- ffmpeg present ---
FFMPEG_ABSENT
FFPROBE_ABSENT
--- candidate ---
ffmpeg:
  Installed: (none)
  Candidate: 7:4.4.2-0ubuntu0.22.04.1
  Version table:
     7:4.4.2-0ubuntu0.22.04.1 500
        500 http://us-east-1.ec2.archive.ubuntu.com/ubuntu jammy-updates/universe amd64 Packages
        500 http://security.ubuntu.com/ubuntu jammy-security/universe amd64 Packages
     7:4.4.1-3ubuntu5 500
        500 http://us-east-1.ec2.archive.ubuntu.com/ubuntu jammy/universe amd64 Packages
--- removals and upgrades planned ---
0 upgraded, 123 newly installed, 0 to remove and 31 not upgraded.
```

The simulation's `Inst` list (truncated to the last 40 lines by the command) ends:

```
Inst libsdl2-2.0-0 (2.0.20+dfsg-2ubuntu1.22.04.2 ...)
Inst libxcb-shape0 (...)
Inst libxv1 (...)
Inst libavdevice58 (7:4.4.2-0ubuntu0.22.04.1 ...)
Inst ffmpeg (7:4.4.2-0ubuntu0.22.04.1 ...)
```

### What passes

| Check | Result | Verdict |
|---|---|---|
| Account / principal | 637423256673, `evoni-admin` | **PASS** |
| SSM ping | `Online` | **PASS** |
| OS | **Ubuntu 22.04.5 LTS jammy** | **PASS** — the 4.4.2 assumption is now measured |
| Instance identity | four corroborating tags | **PASS** |
| Swap | **active**, 1,023 MiB, 903 free | **PASS** — RAM+swap **2,933 MiB** vs the 2,800 guard |
| Disk | 12 GB free | **PASS** — six times `MIN_FREE_MIB` |
| Load | 0.00/0.00/0.00, 0 users, up 31 days | **PASS** — idle, no deploy or refresh in flight |
| pm2 | `episode-api` and `episode-worker` online | **PASS** |
| ffmpeg/ffprobe | both **ABSENT** | **CONFIRMS D2** |
| Candidate | **7:4.4.2-0ubuntu0.22.04.1**, universe enabled | **PASS** |
| Removals | **0 to remove** | **PASS** |
| Unrelated upgrades | **0 upgraded** (31 held, untouched) | **PASS** |

The predicted RAM+swap margin was "about 134 MiB"; measured it is **133 MiB** (2,933 − 2,800).
The guard holds, and it holds only because the swapfile is active — RAM alone is 1,910 MiB.

### What differs: 123 packages, and `--no-install-recommends` does not prevent it

**The audit was wrong about what `--no-install-recommends` buys here.** At `5aa2bdfe8` I wrote
that omitting recommends is "the difference between a few hundred MB and potentially over a
gigabyte" of "X11, SDL and desktop codec packages that nothing here uses". The simulation shows
**123 newly installed packages even with the flag**, and the pulled set is exactly that stack:

`libgl1-mesa-dri`, `libglx-mesa0`, `libglx0`, `libgl1`, `libgbm1`, `libdrm-amdgpu1`,
`libdrm-intel1`, `libdrm-nouveau2`, `libdrm-radeon1`, `libsdl2-2.0-0`, `libwayland-client0`,
`libwayland-server0`, `libwayland-cursor0`, `libwayland-egl1`, `libdecor-0-0`, `libxcb-dri2-0`,
`libxcb-dri3-0`, `libxcb-glx0`, `libxcb-present0`, `libxcb-randr0`, `libxcb-shape0`,
`libxcb-sync1`, `libxcb-xfixes0`, `libxcursor1`, `libxi6`, `libxinerama1`, `libxrandr2`,
`libxss1`, `libxv1`, `libxkbcommon0`, `libxshmfence1`, `libxxf86vm1`, `libopenal1`,
`libopenal-data`, `libjack-jackd2-0`, `libsndio7.0`, `libiec61883-0`, `libpciaccess0` …

**Why the flag does not help:** the `ffmpeg` binary package *Depends on* `libavdevice58`, and
`libavdevice58` *Depends on* the SDL2, GL, DRM, Wayland, X11 and audio-server stack.
`--no-install-recommends` suppresses *Recommends*; it cannot suppress *Depends*. The graphics
stack is a hard dependency of the distribution's ffmpeg CLI, not an optional extra.

The pipeline uses **none of it**. Every invocation is headless file-to-file or file-to-pipe:
probe, thumbnail, rawvideo sample, VP9 cutout, audio extract. `libavdevice` exists for capture
and playback devices, which nothing in this codebase touches.

**Two things remain unmeasured about this:** the simulate's `After this operation, N MB` line
was cut by the `tail -40` (apt prints `Inst` lines last in `-s` mode), so there is **no
authoritative disk figure yet**; and `/tmp` is on `/dev/root` — the same 20 GB filesystem — so
the apt cache, the installed files and ffmpeg's own temp output all share one 12 GB pool.

### The choice this creates

Not a blocker on any stop condition — 0 removals, 0 upgrades, ample disk — but a materially
different change from the one described, so it is Evoni's call, not an implementation detail:

**Option A — the distribution package as planned.** 123 packages, maintained by Ubuntu with
security updates, one command, `apt-get purge` to reverse. Cost: a desktop graphics and audio
stack permanently resident on an internet-facing application server that will never render a
frame to a screen.

**Option B — a static ffmpeg build in `/usr/local/bin`.** Two files, no packages, no GL stack.
Crucially, **it needs no path variable and no restart**: `/usr/local/bin` precedes `/usr/bin` on
the default `PATH`, and `rawClipMedia.js:93-97` spawns bare names resolved per spawn — so
Option B satisfies the same "no configuration change, no restart" constraint Option A does.
Reversal is deleting two files. Cost: a third-party binary requiring checksum verification, with
**no distribution security updates** — someone must track it.

**Option C — neither, for now.** D2 stays open. Voice Studio development testing stays blocked.

My reading, offered as a recommendation and not a decision: **Option B** fits this box better —
a 1.9 GiB t3.small running a web application has no use for Mesa, Wayland or JACK, and the
attack surface of 123 unused libraries on a server is a worse long-run cost than tracking one
binary. But Option A is the conservative, distribution-supported path and is defensible on
exactly that ground. The audit's claim that `--no-install-recommends` avoids this was wrong, and
the choice should be made on the measurement rather than on that claim.

### Observations, not blockers

- `episode-api` shows **13 restarts** over 31 days of uptime; `episode-worker` 1. Not
  investigated, not part of this work, recorded because it was measured.
- 31 packages have updates available and are **not** touched by this install.
- `/tmp` shares the root filesystem, which matters for the green-screen path's
  `KEY_MARGIN_BYTES` 500 MB requirement — comfortable at 12 GB, but the same pool.

### Standing

Install **not performed and not proposed for execution** pending Evoni's choice between A, B and
C. No production modification, no credential added or exposed, no package installed, no service
restarted, no duplicate infrastructure or ffmpeg service. R1-R3 filed as
[#4018](https://github.com/angelcreator113/Episode-Canonical-Control-Record/issues/4018),
[#4019](https://github.com/angelcreator113/Episode-Canonical-Control-Record/issues/4019),
[#4020](https://github.com/angelcreator113/Episode-Canonical-Control-Record/issues/4020); R4
remains an observation.

Blockers: **D1** proposal filed, unapproved. **D2** OPEN, Step 0 **PASSED** with the dependency
finding above. **D3** measured. **D4 COMPLETE.** **D5a** unproven. **D5b-dev** unproven.
**D5b-prod** P1-P3 specified and unexecuted; **P4 NOT TESTED, residual by decision.**

Phase 1C **NO-GO**.

---

## FINAL SAFETY CHECKS: all six pass, and the size measurement changes the A/B argument

Filed 2026-12-06. Evoni ran the remaining read-only checks from her laptop. **Nothing was
installed, downloaded, written or restarted.** All six of her checks are now answered by
measurement or by code. The install is **not** performed and remains unauthorized.

### 1. Complete simulation totals — measured

`apt-get -s` on this apt version prints neither `Need to get` nor `After this operation`, so the
figures were taken two other read-only ways:

```
=== download size ===
64711213

=== installed size KiB ===
183472
```

- **Download: 64,711,213 bytes ≈ 61.7 MiB**, from `apt-get install --no-install-recommends
  --print-uris -y ffmpeg`, which resolves and prints the download list without fetching
  anything.
- **Additional disk: 183,472 KiB ≈ 179 MiB**, summing `Installed-Size` from the metadata of the
  exact pinned versions the simulation selected.
- Transaction shape, from the earlier run: **123 newly installed, 0 upgraded, 0 to remove**,
  31 unrelated packages held back untouched.

**This corrects the audit in the opposite direction too.** At `5aa2bdfe8` I described the
recommends set as "the difference between a few hundred MB and potentially over a gigabyte".
The real transaction is **62 MiB down, 179 MiB on disk** — against 12 GB free, that is about
**1.5% of available space**. The package *count* is large; the *footprint* is not. My earlier
framing overstated the cost in both directions, and the decision should rest on these numbers.

### 2. Space and inodes — PASS

```
/dev/root        20G  7.8G   12G  41% /
/dev/root      2580480 257307 2323173   10% /
apt cache now: 60M
```

12 GB free against a 179 MiB install, and **2,323,173 free inodes** against perhaps fifteen
thousand new files. Neither is close to a constraint. `/tmp` is on this same filesystem, so the
apt cache, the installed files and ffmpeg's future temp output share one pool — still ample,
and `apt-get clean` reclaims the cache afterwards.

### 3. Security updates for universe — answered, with a caveat against Option A

```
Package: unattended-upgrades / Status: install ok installed
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
  "${distro_id}:${distro_codename}";
  "${distro_id}:${distro_codename}-security";
  "${distro_id}ESMApps:${distro_codename}-apps-security";
  "${distro_id}ESM:${distro_codename}-infra-security";
pro: "attached": false
```

Automatic daily security updates are **on**, and the allowed origins include
`jammy-security`, which `apt-cache policy` showed as a source for this package — so universe
security updates will be applied automatically once installed.

**But the instance is not attached to Ubuntu Pro**, so both ESM origins are configured and
inert. Canonical's full security maintenance covers *main*; **`ffmpeg` is in universe, which is
community best-effort without `esm-apps`.** Option A is therefore "automatically patched, on a
best-effort basis" — not "Canonical-maintained". Recorded because Option A was preferred partly
on maintenance grounds, and that ground is weaker than the audit implied. It is still
materially better than an untracked static binary.

### 4. Package hooks that could restart services — PASS, on structure rather than on mode

`needrestart` **is installed** and its dpkg hook `99needrestart` is present. Its restart mode is
**not configured**:

```
/etc/needrestart/needrestart.conf:38:#$nrconf{restart} = 'i';
--- conf.d ---
-rw-r--r-- 1 root root  241 Sep 10  2025 README.needrestart
```

Line 38 is **commented out**, and `/etc/needrestart/conf.d/` contains only its README — **no
override anywhere**. So needrestart runs on its built-in default, which that commented line
documents as `'i'`, interactive.

**The mode does not decide the outcome here, and that is the stronger argument.** needrestart
restarts services that are still mapping library files which an upgrade has **replaced or
deleted**. This transaction installs **123 new packages and upgrades none** — no file any
running process has open is touched. There is nothing for needrestart to detect, whatever mode
it would use if there were.

Belt and braces, if Evoni wants the mode removed from the equation entirely rather than argued
away: prefixing the install with `NEEDRESTART_MODE=l` forces list-only behaviour. That is an
environment variable on the one command, not a configuration change, and it would want a
one-line read-only confirmation that this needrestart build honours it before being relied on.
Not required by the evidence; offered because the evidence is an argument rather than a
measurement.

Other hooks in `/etc/apt/apt.conf.d/` are the stock set — `01autoremove`,
`02autoremove-postgresql`, `10periodic`, `15update-stamp`, `20apt-esm-hook.conf`, `20archive`,
`20auto-upgrades`, `20packagekit`, `20snapd.conf`, `50command-not-found`,
`50unattended-upgrades`, `70debconf`, `99needrestart`, `99update-notifier`. None restarts a
service on a plain `install` of new packages.

### 5. No rendering job or worker can activate — PASS, measured and by code

```
=== worker gate ===
GENERATION_WORKER_ENABLED-not-set
```

`workerStartup.js:59-62` requires the value to be exactly `"true"`:

```js
if (String(env.GENERATION_WORKER_ENABLED || '').trim().toLowerCase() !== 'true') {
  return { action: 'disabled', message: 'Generation worker is disabled …' };
```

and `src/workers/start.js` reaches that decision **before** `videoRenderer` (Bull/Redis) or
`sceneGenerationWorker` is required. The variable is unset, an install sets no variable and
restarts nothing, so the gate cannot change state. `episode-worker` showing `online` in pm2 is
the documented keep-alive, not activity.

### 6. pm2 resolves `/usr/bin` without configuration changes — PASS, measured

```
episode-api    /usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin
episode-worker /home/ubuntu/.nvm/versions/node/v20.20.0/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin
```

**`/usr/bin` is on both processes' PATH.** With `rawClipMedia.js:40-41` defaulting to the bare
names and `:93-97` spawning with no shell, Node resolves them per spawn against this PATH — so
the running `episode-api` will find `/usr/bin/ffmpeg` and `/usr/bin/ffprobe` with **no
environment variable and no restart**. Nothing in the pm2 environment needs to change, which is
what the approval conditions require.

Noted in passing: `/usr/local/bin` precedes `/usr/bin` in both, so Option B would also have
satisfied the no-config constraint. Recorded for completeness, not as advocacy.

### Where this leaves Option A versus Option B

My earlier recommendation of Option B rested partly on footprint. **The measurement weakens
that argument substantially**: 179 MiB is not a meaningful imposition on a 12 GB filesystem, and
the live concern reduces to 123 unused libraries as attack surface versus a single untracked
binary with no update path. With `unattended-upgrades` active and `jammy-security/universe`
reaching the package automatically, **Option A is now the better-supported choice on the
evidence**, which agrees with Evoni's stated preference. The one honest caveat remains item 3:
universe is community best-effort without Ubuntu Pro.

### Remaining blockers

**None technical.** Every check Evoni specified passes:

| Check | Result |
|---|---|
| 1 Download / disk | 61.7 MiB / 179 MiB — **measured** |
| 2 Free space / inodes | 12 GB, 2.32M inodes — **PASS** |
| 3 Security updates | automatic; universe is best-effort, no Pro — **answered, with caveat** |
| 4 Restart hooks | needrestart present, no override; **0 upgrades means nothing to restart** |
| 5 Worker / rendering | `GENERATION_WORKER_ENABLED` unset — **cannot activate** |
| 6 pm2 PATH | `/usr/bin` present in both — **no config change needed** |

What remains is **Evoni's authorization**, not evidence. No install command is given in this
entry.

### Standing

No production modification, no credential added or exposed, no package installed, no service
restarted, no new media-processing system, no code modified, no worker enabled. R1-R3 filed as
[#4018](https://github.com/angelcreator113/Episode-Canonical-Control-Record/issues/4018),
[#4019](https://github.com/angelcreator113/Episode-Canonical-Control-Record/issues/4019),
[#4020](https://github.com/angelcreator113/Episode-Canonical-Control-Record/issues/4020); R4
remains an observation.

Blockers: **D1** proposal filed, unapproved. **D2** OPEN — all preconditions pass, awaiting
authorization and post-install functional verification. **D3** measured. **D4 COMPLETE.**
**D5a** unproven. **D5b-dev** unproven. **D5b-prod** P1-P3 specified and unexecuted; **P4 NOT
TESTED, residual by decision.**

Phase 1C **NO-GO**, and stays NO-GO until the install and the required functional verification
are both completed and separately approved.

---

## D2 CLOSED: ffmpeg installed on the development instance, verified, with one open question

Filed 2026-12-06. Evoni authorized Option A and executed the guarded install and the
verification from her laptop via SSM. **Development instance only. Production untouched: no
command in this sequence addressed any production host, bucket, database or workflow.**

### Condition 1 — needrestart honours `NEEDRESTART_MODE`, from its own source

```
Version: 3.5-5ubuntu2.6
/usr/sbin/needrestart:222:$opt_r = $ENV{NEEDRESTART_MODE} if(!defined($opt_r) && exists($ENV{NEEDRESTART_MODE}));
```

Honoured, with the caveat visible in the line itself: the variable applies only when `-r` was
not passed on the command line. The apt hook passes none —
`DPkg::Post-Invoke {"test -x /usr/lib/needrestart/apt-pinvoke && /usr/lib/needrestart/apt-pinvoke || true"; };`
— so `NEEDRESTART_MODE=l` reached needrestart. The structural protection stood regardless:
**0 upgrades means no library a running process had open was replaced.**

### Condition 2 — the simulation was reconfirmed by the command itself

The guard ran inside the same shell as the install and would have exited before `apt-get
install` on any mismatch:

```
0 upgraded, 123 newly installed, 0 to remove and 31 not upgraded.
GUARD-PASS
```

### The install

```
Need to get 64.7 MB of archives.
After this operation, 188 MB of additional disk space will be used.
Fetched 64.7 MB in 1s (75.3 MB/s)
```

`Status: Success`, `ResponseCode: 0`, stderr empty. apt's own figures confirm the pre-install
estimates exactly: 64.7 MB download against the measured 64,711,213 bytes, and 188 MB disk
against the computed 183,472 KiB (187.9 MB decimal). `apt-get clean` reclaimed the cache. The
command carried `--no-install-recommends`, no `apt-get update`, no upgrade, purge or
autoremove, no path variable, no file edit and no pm2 command, scoped to
`i-016395bb5f7a51a0b` in `us-east-1`.

### Verification results — actual output

**1. Versions — PASS**

```
ffmpeg version 4.4.2-0ubuntu0.22.04.1
ffprobe version 4.4.2-0ubuntu0.22.04.1
-rwxr-xr-x 1 root root 301544 May 19  2022 /usr/bin/ffmpeg
-rwxr-xr-x 1 root root 178832 May 19  2022 /usr/bin/ffprobe
```

Both in `/usr/bin`, which is on both pm2 processes' `PATH`, so `spawn('ffprobe')` resolves with
no configuration change and no restart — as predicted at `8ba6aee72`.

**2. Encoders — PASS.** `libx264`, `libx264rgb`, `libvpx-vp9`, `libopus` all present. The
build-flag residual carried since the audit is now closed by measurement.

**3. Filters — PASS.** `chromakey`, `despill`, `curves`, `unsharp`, `vignette` all present.

**4a. The Voice Studio probe convention — PASS, and this is the one that matters for D2.** The
exact argument vector from `voiceStudioService.js:96-99` returned valid JSON:

```
"codec_name": "pcm_s16le", "codec_type": "audio", "sample_rate": "44100",
"channels": 1, "duration": "1.000000"
```

`readAudioProbe` needs `hasAudio` and a non-zero `duration_ms`; both are present. **This is
the measurement that closes D2:** `createSource` will no longer fail `400 UNREADABLE`.

**4b. Thumbnail convention — PASS.** `thumbnailArgs`' shape produced a 1,259-byte JPEG.

**4c. Chromakey chain — RAN, with one result I cannot yet explain.** The full
`chromakeyArgs` chain executed and produced output:

```
frame=   25 ... Lsize=      23kB time=00:00:01.01
"codec_name": "vp9",
"pix_fmt": "yuv420p",
"codec_name": "opus",
```

VP9 and Opus are confirmed working together. **But `pix_fmt` reports `yuv420p`, not
`yuva420p`**, despite `-pix_fmt yuva420p` on the command line and `format=yuva420p` ending the
filter chain. Two possible explanations, and I am not asserting either:

1. **A reporting artifact.** VP9 alpha in WebM is carried as a separate additional-block layer
   with an `alpha_mode` stream tag, and ffprobe may report the primary stream as `yuv420p` while
   alpha is in fact present.
2. **Alpha is genuinely being dropped**, in which case the green-screen cutout would produce
   opaque video on this build.

**This does not affect D2 or Phase 1C** — Voice Studio probes audio and never touches this path
— but it is a real open question about the raw-clip green-screen feature, and it should not be
recorded as a pass. It resolves with one read-only command, which does not need to run now:

```bash
ffmpeg -v error -f lavfi -i color=c=green:s=320x240:d=1 -y /tmp/g.mp4 && \
ffmpeg -v error -y -i /tmp/g.mp4 -vf chromakey=color=0x00FF00:similarity=0.2:blend=0.08,despill=type=green,format=yuva420p \
  -c:v libvpx-vp9 -pix_fmt yuva420p -b:v 0 -crf 30 -deadline realtime -cpu-used 8 -auto-alt-ref 0 /tmp/g.webm && \
ffprobe -v error -show_entries stream=codec_name,pix_fmt -show_entries stream_tags=alpha_mode -of json /tmp/g.webm; \
rm -f /tmp/g.mp4 /tmp/g.webm
```

An `alpha_mode` tag of `1` means explanation 1 and the feature is fine; its absence means
explanation 2 and the green-screen path needs its own investigation — **separate from Phase 1C
and separate from R1-R3**.

One deliberate deviation in the test, recorded so the evidence is not overread: the production
expression `scale='if(gte(iw,ih),min(1920,iw),-2)':…` was replaced with a plain `scale=320:-2`
to keep the shell quoting safe. The same filter was exercised; the same expression was not.

**5. Cleanup — PASS.** `temp-files-removed`.

**6. pm2 against the pre-install baseline — PASS, identical in every field**

| | pid | status | restarts | up since |
|---|---|---|---|---|
| `episode-api` | 337126 → **337126** | online | 13 → **13** | 04:08:53 → **04:08:53** |
| `episode-worker` | 332545 → **332545** | online | 1 → **1** | 21:17:07 → **21:17:07** |

**No process restarted.** Same pids, same restart counters, same start times. Condition 6 held.

**7. No worker activation, no service disruption — PASS**

```
GENERATION_WORKER_ENABLED-still-not-set
active / active / active       (nginx, postgresql, redis-server)
health: 200
/dev/root        20G  7.8G   12G  41% /
```

The gate is still unset, so `workerStartup.js:59` keeps the worker disabled and no rendering job
can start. The dev API answers `/health` with 200. Disk still reads 12 G free at `df`'s
precision — the 188 MB installed and the ~62 MB cache reclaimed by `apt-get clean` net out below
the rounding.

### Status

**D2 is CLOSED.** ffprobe and ffmpeg are present on `i-016395bb5f7a51a0b`, reachable by the
running pm2 processes without configuration change, and the exact Voice Studio probe invocation
succeeds.

Not closed, and not touched by this work: **D1** (no isolated development bucket; the proposal
is filed and gated on Evoni's dev-box asset-usage ruling). Voice Studio uploads on the dev box
will now progress past the probe and fail at the S3 step with **503** rather than `400
UNREADABLE` — which is the predicted and correct behaviour, and is **not** evidence that D1 is
resolved.

R1-R3 were not addressed and no ffmpeg abstraction was consolidated, as instructed.

Blockers: **D1** proposal filed, unapproved. **D2 CLOSED.** **D3** measured. **D4 COMPLETE.**
**D5a** unproven. **D5b-dev** unproven, now blocked by D1 alone. **D5b-prod** P1-P3 specified
and unexecuted; **P4 NOT TESTED, residual by decision.** Open question: VP9 alpha reporting in
4c, outside Phase 1C.

Phase 1C **NO-GO**.

---

## D1 AUDIT: one bucket, three variable families, and a better single lever than I proposed

Filed 2026-12-06. Read-only repository audit. **No S3 setting changed, no bucket created, no
environment variable modified, no asset moved, nothing deployed.** Production untouched.

### Which workflows use `assetBucket.js`

Seven direct importers of `requireAssetBucket` / `ASSET_BUCKET`:

- `src/services/rawClipMedia.js` — raw clips: probe, thumbnail, chromakey cutout, upload,
  `publicUrl`
- `src/services/rawClipMultipart.js` — multipart clip uploads and presigned reads
- `src/services/episodePoseMedia.js` — character poses
- `src/services/youtubeThumbnailService.js` — saved thumbnails
- `src/controllers/sceneLibraryController.js` — scene library
- `src/controllers/episodeController.js`
- `src/models/SceneLibrary.js`

**Voice Studio is in this group indirectly:** `voiceStudioService.defaultMedia()` delegates to
`rawClipMedia.uploadFile` / `publicUrl`, so it inherits `ASSET_BUCKET` without importing it.

### Do wardrobe, scene, character and the rest share one bucket? Yes — but through three
different variable families

**Family 1 — `assetBucket.js:14`**, the only one with a hard failure rather than a fallback:

```js
const ASSET_BUCKET = process.env.AWS_S3_BUCKET || process.env.S3_PRIMARY_BUCKET || process.env.S3_ASSET_BUCKET || null;
```

**Family 2 — ~25 services and controllers reading the same two variables directly**, in the
opposite order, each building `https://<bucket>.s3…` by hand: `wardrobeController`,
`wardrobeLibraryController`, `wardrobeImageService`, `sceneGenerationService`,
`sceneStudioController`, `sceneLibraryController`, `objectGenerationService`,
`venueGenerationService`, `segmentationService`, `depthEstimationService`, `inpaintingService`,
`ImageProcessingService`, `invitationGeneratorService`, `socialChecklistService`,
`todoListService`, `ThumbnailService`, `episodeTitleCardService`, `episodeTitleOverlayService`,
`eventDocumentOverlayService`, `uiOverlayService`, `statsPanelService`, `pulseImageService`,
`showLogoService`, `CompositionService`, `financialFrameGeneratorService`.

So **wardrobe, scene, character/pose, thumbnails, overlays and the rest do share one bucket** —
whichever of `AWS_S3_BUCKET` / `S3_PRIMARY_BUCKET` is set.

**Family 3 — separate variables, NOT reached by either of the above:**

- `src/services/AssetService.js:38` —
  `AWS_S3_BUCKET || S3_ASSET_BUCKET || 'episode-metadata-assets-dev'`. **Does not read
  `S3_PRIMARY_BUCKET` at all.**
- `src/services/FileValidationService.js:143-147` — `AWS_S3_BUCKET_EPISODES`,
  `AWS_S3_BUCKET_THUMBNAILS`. Reached from `fileController` and `uploadValidation`; returns
  `undefined` when unset.
- `src/config/environment.js:25` — `S3_THUMBNAIL_BUCKET`, reported but not a writer.

**Four hardcoded fallbacks exist when nothing is set**, and one of them is the reason this audit
matters:

| Site | Fallback | What it is |
|---|---|---|
| `wardrobeImageService.js:26` | `episode-metadata-storage-dev` | **production media storage** |
| `AssetService.js:38` | `episode-metadata-assets-dev` | not among the account's eleven buckets |
| `CompositionService.js:361` | `episode-metadata-assets` | not among the eleven |
| `assetBucket.js:14` | `null` → 503 | the correct behaviour |

### Which paths would change on the dev box

Today the dev box sets **no** bucket variable, so: family 1 throws 503; family 2 either throws
or falls back; `wardrobeImageService` **currently aims at the production bucket**; and the box
role cannot write to any `-dev` bucket, so every write fails with `AccessDenied` regardless.

Setting one variable would change **all of families 1 and 2 at once** — there is no per-feature
lever, and adding one would be a new abstraction, which is excluded. The honest characterisation
of the change, unchanged from `e43f46c01`: **nothing that currently works breaks**, because
nothing currently writes; a clean failure becomes a silent half-success for non-voice uploads
(object stored, unreadable URL persisted, failing later at preview or at
`sceneGenerationService`'s own `axios.get` of the URL it just wrote).

### Would it affect production data or existing asset references? No

Three independent reasons, all verifiable from the code already filed:

1. **Stored references are absolute URLs**, written at upload time into `TEXT` columns
   (`still_image_url`, `image_url`, `s3_url`, `thumbnail_url`, …). Changing a variable does not
   rewrite a row. The dev box's restored database keeps pointing at
   `episode-metadata-storage-dev` objects, which stay publicly readable, so **existing dev
   previews keep working**.
2. **Production servers read their own environment.** A line in
   `/home/ubuntu/.config/episode-dev/app.env` is not visible to production.
3. **It reduces production exposure rather than adding to it.** `wardrobeImageService`'s
   hardcoded fallback currently names the production bucket; setting a variable overrides it.

One behaviour to state rather than discover: the dev app would **read** production media (it
already does, via the absolute URLs in the restored database, including
`sceneGenerationService`'s server-side `axios.get`) while **writing** only to the isolated
bucket. That asymmetry is correct for a development box and is not a new exposure.

### Correction to my earlier proposal: set `AWS_S3_BUCKET`, not `S3_PRIMARY_BUCKET`

At `f6e522460` I proposed `S3_PRIMARY_BUCKET` "because it is the documented name". **The audit
shows that is the weaker lever**, and the difference is a safety difference, not a style one:

- `S3_PRIMARY_BUCKET` does **not** reach `AssetService.js:38`, which would keep falling through
  to `episode-metadata-assets-dev`.
- `AWS_S3_BUCKET` is **first** in `assetBucket.js:14`, **first** in `AssetService.js:38`, and
  wins in every family-2 reader when `S3_PRIMARY_BUCKET` is unset.
- It therefore neutralises **all three** dangerous hardcodes at once — including
  `wardrobeImageService`'s production-bucket fallback.

Still not reached by either variable: `FileValidationService`'s `AWS_S3_BUCKET_EPISODES` /
`AWS_S3_BUCKET_THUMBNAILS`, which are unset and return `undefined`. Recorded as a known gap, not
proposed for change: it is a validation helper, and setting more variables to isolate a path
nothing writes through would be scope creep.

### Can development-only configuration isolate testing without a new abstraction? Yes

**One line in one file on one host, using the precedence the application already implements.**
No new service, no new variable name, no code change, no second storage path. That is the whole
proposal.

### The smallest safe proposal

1. **One bucket**, `us-east-1`, named so it cannot be mistaken for either environment — e.g.
   `episode-voice-testfixtures`. **Block Public Access: all four ON at creation** (the account's
   are off, so nothing is inherited). **SSE-S3**, matching production. **Versioning off**, per
   the filed argument. **No lifecycle rule.** **No bucket policy** — an anonymous GET then fails
   because nothing grants it.
2. **One inline IAM statement** on `episode-dev-backend-role`: `s3:PutObject`, `s3:GetObject`,
   `s3:DeleteObject` on `arn:aws:s3:::episode-voice-testfixtures/*`, `s3:ListBucket` on the
   bucket. No existing statement edited. Evoni's to run.
3. **One configuration line** in `/home/ubuntu/.config/episode-dev/app.env`:
   `AWS_S3_BUCKET=episode-voice-testfixtures`, then `pm2 restart episode-api --update-env`
   (required: `ASSET_BUCKET` and `publicUrl`'s base are captured at module load — unlike
   ffprobe, which needed no restart).
4. **Cleanup by exact recorded keys**, never an automatic rule.

Gated, as before, on Evoni's ruling about whether she does wardrobe, scene or other asset work
on the dev box — because this is one knob for every asset path.

### Acceptance criteria

| # | Criterion | How it is shown |
|---|---|---|
| A1 | The test bucket is not publicly readable | anonymous `GET` of a test object returns 403 |
| A2 | The dev role can retrieve privately | presigned `GET` signed by `episode-dev-backend-role` returns 200 — the same identity-only model the production `NotResource` change relies on |
| A3 | The Voice Studio upload path works end to end | a synthetic WAV through the existing **Upload** button creates a `voice_source_assets` row and an object at `episodes/<id>/voice/sources/<sha256>.wav` |
| A4 | Private playback works in a browser | synthetic episode + line in the box's **local** Postgres, approved through the normal ADMIN flow, played from Teleprompter and Voice Studio — the D5b-dev property |
| A5 | Expiry recovery is bounded | one refresh attempt, no request loop, including across a component remount |
| A6 | **No write reached production** | the app's resolved bucket read back from the process configuration equals the test bucket — deliberately a configuration read; **no production listing is performed** |
| A7 | Existing dev previews still render | a page whose rows hold `episode-metadata-storage-dev` URLs still displays — proving absolute stored references were unaffected |

A1 and A2 are runnable as soon as the bucket and grant exist. A3 needs only D2, now closed.
A4-A6 need the signed-delivery application change, still unimplemented. **A7 is new** and comes
directly out of this audit: it is the check that the configuration change did not disturb
existing asset references.

### Standing

Architecture preserved: no new media-processing system, no second storage abstraction, no code
change proposed. R1-R3 untouched. **D2 CLOSED.** **D1** awaiting the usage ruling and approval.
Production untouched. Phase 1C **NO-GO**.

---

## VP9 ALPHA RESOLVED: the cutout preserves transparency; my test picked the wrong decoder

Filed 2026-12-06. Read-only investigation on the development instance only, at Evoni's request.
**The green-screen implementation was not modified.** Temp files only, deleted by the command.
This never blocked Phase 1C and does not now.

### The question

Post-install check 4c at `826d8a7fb` reported `pix_fmt: yuv420p` from a chain that ends in
`format=yuva420p` and encodes with `-pix_fmt yuva420p`. I recorded it as unresolved with two
candidate explanations rather than calling it a pass.

### First round: the two signals disagreed

```
=== metadata ===
"codec_name": "vp9", "pix_fmt": "yuv420p", "tags": { "alpha_mode": "1" }
=== decoded alpha (0=transparent, 255=opaque) ===
255 255 255 255 255
```

A declared alpha layer and a fully opaque decode cannot both be the whole story, so neither was
reported as the answer.

### Second round: forcing the decoder separates them

```
=== vp9 decoders available ===
 VFS..D vp9                  Google VP9
 V..... libvpx-vp9           libvpx VP9 (codec vp9)
 ...
=== default decoder ===
   (empty — stderr: "[Parsed_alphaextract_0] Requested planes not available.")
=== forced libvpx-vp9 decoder ===
   1   1   0   1   1   0   0   0   0   0   0   0   0   0   0   0
```

**Conclusive, in two ways at once.** Under ffmpeg's default native `vp9` decoder, `alphaextract`
does not merely read opaque values — it **fails to configure**, reporting *"Requested planes not
available"*, because that decoder hands downstream a frame with no alpha plane at all. Under the
forced `libvpx-vp9` decoder the same file yields alpha bytes of `1, 1, 0, 1, 1, 0, 0 …` —
essentially zero, i.e. **fully transparent**, which is exactly right for a frame of pure green
that has been keyed out.

### Finding

**The existing green-screen output preserves alpha. No remediation issue is necessary.**

`chromakeyArgs` (`rawClipsService.js:768-785`) produces a WebM that carries a real alpha layer,
declared by `alpha_mode: "1"` and decodable to transparent pixels. Browsers decode VP9 through
libvpx, so transparency reaches the viewer.

**The defect was in my test, not in the pipeline.** Both earlier signals — `pix_fmt: yuv420p` in
check 4c and the YAVG of 255 — were artifacts of ffmpeg selecting its native VP9 decoder, which
ignores WebM alpha. Neither was evidence about the encoded file. Recorded plainly because check
4c was filed as an open question against the green-screen feature, and that question is now
answered in the feature's favour.

A note on the probe convention, for anyone reading `pix_fmt` from a cutout later: **ffprobe will
report `yuv420p` for a VP9-alpha WebM**. The alpha is in the `alpha_mode` stream tag, not in
`pix_fmt`. Reading `pix_fmt` alone will always look like alpha is missing.

### One residual, named but not a defect today

Nothing in `rawClipMedia.js`, `rawClipsService.js` or `rawClipMultipart.js` re-decodes a stored
cutout: the `.webm` is written once and served. So the decoder-selection trap is not currently
reachable in application code. **If any future work re-encodes or re-processes a cutout
server-side, it must pass `-c:v libvpx-vp9` on the input** or alpha will be silently dropped —
exactly as it was in my test. Recorded as a hazard for future work, not as an issue to file, and
deliberately not folded into R1-R4.

### Standing

No code modified, no green-screen behaviour changed, nothing installed, no production contact.
**D2 CLOSED.** **D1** audited at `8321a4846`, proposal filed, awaiting the dev-box asset-usage
ruling and approval. Phase 1C **NO-GO**.

---

## D1 ENVIRONMENT & ASSET OWNERSHIP AUDIT: the "dev website" was production until 2026-11-10

Filed 2026-12-06 at `d1f2e0777`. **Strictly read-only.** No code, database, S3, IAM,
environment-variable, deployment or FFmpeg change. No production media contents were accessed.
No credential, connection string, signed URL or secret value appears here. Phase 1C **NO-GO**.

This answers Evoni's question — *did I create wardrobe, scene, character or other assets through
the development website?* — and it **supersedes the recommendation I filed at `8321a4846`**, for a
reason given in §5 below. Reused from `8321a4846` and not repeated: the call-site inventory, the
`publicUrl()` finding and the server-side self-fetch finding.

### Answer first

**The question has an answer, and it is not "inconclusive".**

Until 2026-11-10, `dev.primepisodes.com` **was the production box**, running against the
production database and the production S3 buckets from a single `.env`. So anything Evoni made
through the "dev website" before that date **is production data** — not a dev copy of it.
There is nothing to isolate and nothing at risk of being orphaned.

From 2026-11-10 the name moved to a separate box whose IAM role **cannot write to S3 at all**.
So no asset object can have been created there either. The only thing the dev site can have
changed since is **rows in a local throwaway copy** of the database.

**Consequence for D1: the proposed change cannot strand existing development assets, because no
development-only asset objects exist to strand.** Three qualifications in §6.

### 1. Environment mapping

| | Production | Development |
|---|---|---|
| Public URL | `primepisodes.com`, `www`, `api`, **`staging`** — all Route 53 aliases to one ALB | `https://dev.primepisodes.com` |
| Entry path | ALB `primepisodes-alb` → TG `primepisodes-backend` → box port 3000 | nginx on the box → `127.0.0.1:3002` |
| Instance | `episode-backend`, `i-02ae7608c531db485`, `54.163.229.144` | `episode-dev-backend`, `i-016395bb5f7a51a0b` |
| Account / region | 637423256673 / us-east-1 | same account, same region, same subnet `subnet-08be1e132edba5bc5` |
| Database | RDS `episode-control-dev` (misnamed; it is canon), PostgreSQL 17 | **local** PostgreSQL on the box, `episode_metadata`, owner `episode_dev` — a restored copy |
| Frontend API base | `VITE_API_BASE`/`VITE_API_URL` unset ⇒ **relative** `/api/v1` (`frontend/src/config/api.js:7`) | identical — same build, same relative base |
| S3 buckets | set in the box's `.env` | **"Not configured"** (runbook line 70) |
| CDN | `CLOUDFRONT_DOMAIN`, read at 2 sites only (`Thumbnail.js:203`, `youtubeThumbnailService.js:85`) | not configured |

All VERIFIED from the filed register (`docs/runbooks/dev-environment.md`;
`docs/reads/2026-11-10-load-balancer-targets.md`; `Session_PE_Roster.md` PE #31;
`F-Deploy-1_Box_Repo_Reconciliation_Session1_Result.md:6`), except the two rows marked below.

**Three findings from the mapping that are worth naming on their own.**

1. **`staging.primepisodes.com` is production.** VERIFIED. It is a Route 53 alias to the same ALB,
   and *no ALB rule has a host condition* — so every host name on that load balancer reaches
   `primepisodes-backend`, the production app. A hostname that reads as non-production is
   production. If Evoni ever worked at `staging.`, she was working in production.
2. **The frontend has no environment identity.** VERIFIED. `API_BASE_URL` defaults to `''` and the
   same `dist` is served by both boxes, so **nothing on screen distinguishes the two sites but the
   address bar.** This is the mechanical reason the owner cannot tell which she used, and it is a
   fair reason — not an oversight on her part.
3. **The dev deploy stages artifacts in the production media bucket.** VERIFIED:
   `deploy-dev.yml` sets `DEPLOY_BUCKET: episode-metadata-storage-dev`, prefix `deploys/dev`, and
   the runbook states production keeps its media in that bucket. Deploy tarballs only, never asset
   media, and the prefix is disjoint from every asset key shape in §2 — but it is a real shared
   resource between the two environments and belongs in the risk list (§4).

**Fallback behaviour that could point development at production services.** VERIFIED by reading
the code; the ranked list is in §5. The short form: with no bucket name set, four code paths fall
back to a **hardcoded production bucket name**, the worst being
`wardrobeImageService.js:26` → `'episode-metadata-storage-dev'` and
`videoRenderer.js:24` → the same. Cognito is production's pool by design (Evoni, 2026-11-10), so
**dev sign-in is a production credential**, and user identity in the dev database is production's.

### 2. Asset workflow and storage mapping

Bucket resolvers and call sites are at `8321a4846`. New here: key conventions and replace-vs-new.

| Workflow | Route / page | Service | Key convention | Update = ? |
|---|---|---|---|---|
| Wardrobe images | `wardrobeController`, `wardrobeLibraryController` | `wardrobeImageService:260` | `wardrobe/<character>/<uuid>.<ext>` | **new object** (uuid) |
| Scene sets / stills | `sceneSetRoutes`, `sceneStudioController` | `sceneGenerationService:253,407` | `scene-sets/<id>/stills/<ms>-<n>.jpg`, `scenes/dalle-edit-<ms>.png` | **new object** (ms) |
| Character photos | `characterRegistry:1419` | `storePulseImage` | `characters/<id>/<kind>…` | **new object** |
| Raw clips / cutouts | `rawClips*` | `rawClipsService:730` | `<prefix>/cutout-<stamp>-<rand>.webm` | **new object** |
| Voice Studio sources | Voice Studio → `LineDetail` | `voiceStudioService:332,379` | `episodes/<id>/voice/sources/<sha256><ext>` | **content-addressed** |
| Generic assets | `assets.js` | `AssetService:306` | `<folder>/<ms>-<assetId><ext>` | **new object** |

**No workflow overwrites a distinct object.** VERIFIED across all six. Every key carries a uuid,
a millisecond stamp or a content hash. The single same-key rewrite is a voice source whose
**bytes are identical by construction** (the key *is* the sha256). This matters twice: it means no
historical asset can have been silently replaced by a later edit, and it means **S3 versioning
buys protection against a hazard this codebase does not have** (§7).

**Can development reference production assets? Yes, by design.** VERIFIED. Stored URLs are
absolute, in TEXT columns, and the dev box role holds `s3:GetObject`/`s3:ListBucket` on the five
`-dev` buckets. Dev renders production media and **that is the current, working behaviour** —
which is exactly why acceptance criterion A7 exists.

### 3. Historical usage — determined, with the discriminators separated

**A. Which environment handled the request?** **VERIFIED: the production box, for everything
before 2026-11-10.** The chain, each link from the filed register:

- `dev.primepisodes.com. A 300 → 54.163.229.144` was **the zone's only direct A record**
  (`F-Deploy-1_Fix_Plan_v1.40.md:74`; PE #31, filed 2026-05-12, still OPEN).
- `54.163.229.144` **is** `i-02ae7608c531db485`, the production box
  (`F-Deploy-1_Box_Repo_Reconciliation_Session1_Result.md:6` names both together).
- On that box, nginx pinned `dev.primepisodes.com → localhost:3002` and
  `primepisodes.com → localhost:3000` (`Track_B_PM2_Topology_Formalization_Plan.md:28` ff.;
  `F-Deploy-1_Finding_PM2_ProcessIdentity_Inversion_2026-06-14.md:51`).
- **"One EC2 instance (54.163.229.144 / dev.primepisodes.com), one `.env` file, two PM2
  processes… No staging environment"** (`F-AUTH-1_Fix_Plan_v2.37.md:3016`).
- Evoni retired that site on 2026-11-10 (runbook, "The prod box's old dev site").

Two PM2 processes, **one `.env`**. The ports differed; the bucket names and the database URL could
not. So the "dev" site was a second front door onto production.

**B. Which database recorded the operation?** **VERIFIED: production RDS**, for the same period
and by the same single-`.env` fact. From 2026-11-05 the dev app was repointed to the box's local
Postgres, and from 2026-11-10 that is what the dev site writes to.

**C. Which bucket received or served the object?** **VERIFIED: the production buckets**, before
2026-11-10. After it: **none, for writes.** The box role holds only `GetObject`/`ListBucket` on
the five `-dev` buckets and cannot write or delete, so *"uploads, generated thumbnails and media
deletes fail on dev with `AccessDenied`; reading existing media works"* (runbook line 71, Evoni,
2026-11-10). Isolation on the dev box today is enforced by **IAM, not by configuration** — a point
§7 builds on.

**D. Create, edit, or reference only?** **Create and edit — in production.** Before 2026-11-10 a
dev-site action was a production action with production consequences. After it, an asset *create*
cannot have succeeded (no write permission; AI features also return 503 for want of keys), while a
**metadata-only edit — renaming a wardrobe item, recategorising a scene — could have succeeded in
the local copy**. INFERRED, and the one live residual in this section.

**E. Can the evidence establish the answer?** **For the pre-2026-11-10 period, yes — VERIFIED.**
For the window since, **partly**, and three structural facts limit it:

- **No model in `src/models/` carries an environment-provenance column.** VERIFIED — searched for
  `origin_env`, `source_environment`, `created_in_env`, `deployment_env`: no match.
- **`ActivityLog` deliberately stores no IP address and no user agent**
  (`ActivityLog.js:19`: *"Never stored: IP addresses, user agents…"*). VERIFIED. The one
  administrative audit trail cannot attribute a row to a host.
- **A dev-data refresh replaces the whole local database and erases test records** (runbook
  line 136). So post-11-10 dev-only rows are evidence that **expires**.

I am following Evoni's two constraints exactly: I do **not** conclude an asset was dev-created
because a row exists in the dev database — every row there arrived by restore from production —
and I do **not** conclude an asset is production's because it sits in a production bucket. The
conclusion rests on request routing and the single `.env`, which is the only evidence that
actually separates A from B from C.

### 4. Existing shared-resource risks

| # | Shared resource | Status |
|---|---|---|
| S1 | **One `.env`, two ports** — the historical cause of all of this | VERIFIED, **closed** 2026-11-10 |
| S2 | `staging.primepisodes.com` resolves to production, no host conditions on the ALB | **VERIFIED, OPEN** |
| S3 | Dev signs in against **production's Cognito pool** | VERIFIED, OPEN by decision |
| S4 | Dev deploy stages into `episode-metadata-storage-dev` (production media bucket) | VERIFIED, OPEN, prefix-disjoint |
| S5 | Four hardcoded fallbacks to production bucket names when nothing is set | VERIFIED, OPEN, IAM-contained |
| S6 | The dev database is a **copy of production**, including story and character data | VERIFIED, by design |
| S7 | PE #31 — dev DNS still bypasses the ALB | VERIFIED, OPEN since 2026-05-12 |

S2 is the one I would raise independently of D1: a hostname that reads as staging, serving
production, with the owner already unsure which environment she used. Not filed as an issue in
this read-only pass and not folded into R1–R3.

### 5. Exact impact of the proposed change — **and a correction to `8321a4846`**

At `8321a4846` I recommended setting **`AWS_S3_BUCKET`** rather than `S3_PRIMARY_BUCKET`, because
`assetBucket.js:14` reads `AWS_S3_BUCKET` first. **That reasoning was too narrow, and the
recommendation holds only under a precondition I did not state.**

Measured across every bucket-resolving site in `src/`: **`assetBucket.js:14` is the only one that
reads `AWS_S3_BUCKET` first.** About 35 others read **`S3_PRIMARY_BUCKET || AWS_S3_BUCKET || …`**.
So `AWS_S3_BUCKET` redirects them **only while `S3_PRIMARY_BUCKET` is unset**. The runbook records
dev bucket names as "Not configured", which makes that true today — but it is a *precondition to
verify at runtime*, not a property of the change. If `S3_PRIMARY_BUCKET` is ever set on that box,
setting `AWS_S3_BUCKET` silently stops isolating 35 call sites.

And **five variable families `AWS_S3_BUCKET` never reaches at all**, whatever else is set:

| Site | Reads | Falls back to |
|---|---|---|
| `videoRenderer.js:24` | `S3_PROCESSED_VIDEOS_BUCKET \|\| S3_PRIMARY_BUCKET` | **`episode-metadata-storage-dev`** (production media) |
| `ImageProcessingService.js:25` | `S3_BUCKET_NAME` | **`episode-metadata-storage-dev`** (production media) |
| `wardrobeLibraryController.js:20` | `AWS_BUCKET_NAME \|\| S3_BUCKET_NAME` | `episode-assets-dev` |
| `AssetProcessingService.js` ×5 | `S3_BUCKET` | undefined |
| `financialFrameGeneratorService.js:71` | `AWS_BUCKET \|\| S3_BUCKET` | undefined |
| `FileValidationService` | `AWS_S3_BUCKET_EPISODES`, `_THUMBNAILS` | — |

Against Evoni's six questions:

1. **Break existing development asset references?** **No.** VERIFIED. Stored URLs are absolute, in
   TEXT columns; the resolver is consulted only when writing a *new* object. No row is rewritten.
2. **Cause development assets to appear missing?** **No** — *provided the role keeps its read on
   the five `-dev` buckets.* Previews resolve through stored absolute URLs, not the setting.
3. **Redirect uploads that previously targeted production storage?** **It redirects the
   *attempts*. There were no successes to redirect.** Dev uploads have failed with `AccessDenied`
   since 2026-11-10, so there is no working behaviour to take away.
4. **Affect workflows beyond Voice Studio?** **Yes — families 1 and 2, so wardrobe, scenes,
   characters, overlays, thumbnails and the rest.** All of them would attempt writes into the test
   bucket instead of failing. That is a real behaviour change and the main thing to weigh.
5. **Require object migration or database-reference changes?** **No.** VERIFIED. Nothing moves,
   nothing is rewritten; this is additive.
6. **Create opportunities for accidental production writes?** **It removes them, and does not add
   any — if the IAM grant is scoped to the test bucket alone.** The five escape hatches above
   still resolve to production bucket names, and must keep failing. **This is the crux: the
   protection is the absence of a write grant, not the configuration.**

### 6. Evidence gaps, and the exact read-only commands that close them

This session holds no AWS credentials (`environment_variable_names: null`, `network_secrets: []`),
and per Evoni's ruling of this session none will be added. So these are for her to run through the
existing approved SSM/AWS workflow. **All six are read-only. None reads media contents. G1 prints
bucket names, which are already in the register; none prints a credential.**

| Gap | Resolves |
|---|---|
| G1 | Which bucket variables are actually set on the dev box — the §5 precondition |
| G2 | Whether the dev role can write anywhere in S3 today, and whether it ever could |
| G3 | When the dev database was last refreshed — how far back post-11-10 evidence survives |
| G4 | Whether any dev-only asset rows exist in the local copy (gap D) |
| G5 | Whether any object in the `-dev` buckets was written after 2026-11-10 |
| G6 | Whether a CDN fronts any asset bucket |

**G1 — inside the instance, via SSM.**

```bash
aws ssm send-command --instance-ids i-016395bb5f7a51a0b --region us-east-1 --document-name AWS-RunShellScript --comment "D1 G1 bucket vars" --parameters commands='cd /home/ubuntu/episode-metadata && node -e "const n=[\"AWS_S3_BUCKET\",\"S3_PRIMARY_BUCKET\",\"S3_ASSET_BUCKET\",\"S3_BUCKET_NAME\",\"S3_BUCKET\",\"AWS_BUCKET_NAME\",\"AWS_BUCKET\",\"S3_PROCESSED_VIDEOS_BUCKET\"]; require(\"dotenv\").config(); for (const k of n) console.log(k+\"=\"+(process.env[k]||\"(unset)\")); console.log(\"resolved=\"+require(\"./src/services/assetBucket\").ASSET_BUCKET);"' --query 'Command.CommandId' --output text
```

**G2 — AWS control plane, from her own session.**

```bash
aws iam list-attached-role-policies --role-name episode-dev-backend-role --region us-east-1
```

```bash
aws iam list-role-policies --role-name episode-dev-backend-role --region us-east-1
```

**G3 — refresh history, metadata only.**

```bash
aws ssm list-command-invocations --region us-east-1 --details --filters Key=DocumentName,Values=EpisodeDevRefresh --query 'CommandInvocations[].[RequestedDateTime,Status]' --output table
```

**G4 — two steps, read-only SQL on the box's local database.** First, which asset tables carry a
timestamp; then rows newer than the G3 refresh. Second command withheld until G3 gives the cutoff,
so it is a single targeted query rather than a sweep.

```bash
aws ssm send-command --instance-ids i-016395bb5f7a51a0b --region us-east-1 --document-name AWS-RunShellScript --comment "D1 G4 asset tables" --parameters commands='sudo -u postgres psql -d episode_metadata -At -c "SELECT table_name FROM information_schema.columns WHERE table_schema=''public'' AND column_name=''created_at'' AND table_name IN (''assets'',''scene_sets'',''characters'',''wardrobe_items'',''raw_clips'',''voice_source_assets'') ORDER BY 1;"' --query 'Command.CommandId' --output text
```

**G5 — S3 metadata only, no `GetObject`.** Run once per bucket, substituting the name:

```bash
aws s3api list-objects-v2 --bucket episode-metadata-storage-dev --region us-east-1 --query 'sort_by(Contents,&LastModified)[-5:].[LastModified,Key,Size]' --output table
```

**G6 — CDN.**

```bash
aws cloudfront list-distributions --query 'DistributionList.Items[].[Id,DomainName,Origins.Items[0].DomainName,Enabled]' --output table
```

**If G1 shows `S3_PRIMARY_BUCKET` set, or G2 shows any S3 write grant, the §7 proposal changes and
I will re-file before anything is applied.**

### 7. Recommended smallest safe D1 solution

Unchanged in shape from `8321a4846`, with the precondition now explicit and the justification
moved from configuration to IAM. **No new bucket abstraction, no second media service, no code
change** — the existing design supports this.

1. **One new bucket** for synthetic fixtures only, private, **versioning disabled**, no lifecycle
   rule. *Why not mirror production's versioning:* §2 shows no workflow overwrites a distinct
   object, so versioning protects against a hazard that does not exist here, while making deletion
   of a synthetic fixture a two-step operation. Expiry stays a **separately controlled cleanup
   procedure** on an explicit prefix, per Evoni's Issue 2 ruling — not a blanket rule.
2. **One IAM statement** on `episode-dev-backend-role`: `PutObject`/`GetObject` **scoped to that
   bucket's ARN alone.** The five `-dev` buckets stay read-only. This is what makes the §5 escape
   hatches safe by construction: they still resolve to production bucket names and still fail.
3. **One line in `~/.config/episode-dev/app.env`**: `AWS_S3_BUCKET=<test bucket>`, **conditional on
   G1 showing `S3_PRIMARY_BUCKET` unset**, then a pm2 restart (the bucket is captured at module
   load — unlike ffprobe, which needed none).

**Rollback:** remove the line, restart, detach the statement. The bucket can be emptied and deleted
once D5b-dev is signed off — a delete, so separately gated. Nothing in production is touched;
nothing existing is moved or rewritten.

**Cost:** a few synthetic WAVs. Under storage and request minimums; effectively nil.

### 8. Acceptance criteria A1–A7 against verified findings

| # | Criterion | Status after this audit |
|---|---|---|
| A1 | Test bucket not publicly readable | unchanged; anonymous `GET` → 403 |
| A2 | Dev role retrieves privately | unchanged; presigned `GET` → 200 |
| A3 | Voice Studio upload works end to end | **now dependent on step 2** — the write grant is what makes this possible at all, since every dev upload fails today |
| A4 | Private playback in a browser (D5b-dev) | unchanged; needs a synthetic episode + line in the local Postgres |
| A5 | Expiry recovery bounded | unchanged |
| A6 | No write reached production | **strengthened** — the scoped grant means production writes are impossible, not merely unused; still a configuration read, **no production listing** |
| A7 | Existing dev previews still render | **now the criterion that protects §4 S5/§5 Q2** — a page holding `episode-metadata-storage-dev` URLs must still display, proving the role kept its read |
| **A8** | **new** — resolved bucket for the five non-`AWS_S3_BUCKET` families | each still resolves to a bucket the role cannot write; one attempted write per family returns `AccessDenied`, read from the app's own error log |

A8 is added because §5 found escape hatches my earlier criteria did not cover.

### Standing

**D1 audit complete.** No change applied, proposed only. **D2** closed. **D5b-dev** blocked on D1.
**D5a**, **D5b-prod P1–P3** specified and unexecuted; **P4 NOT TESTED**, residual by decision.
**PRE-1** (`command -v ffprobe` on production) still unmeasured. R1–R3 (#4018/#4019/#4020) filed,
untouched. The signed-delivery plan and the `NotResource` proposal remain filed and unimplemented.
Phase 1C **NO-GO**.

---

## D1 G1 MEASURED: the precondition holds, and the dev failure mode is two failures, not one

Filed 2026-12-06. Read-only. One SSM invocation on `i-016395bb5f7a51a0b`, command id
`1a71c399-9b7a-48f3-8784-7f1a956e7761`, `Success`, empty stderr. **Nothing was written on the
box** — no temp file, no `node` run; greps restricted to eight bucket variable names, so no
credential could appear. Phase 1C **NO-GO**.

### Raw output

```
=== settings files ===
none-in-files
=== ecosystem file ===
27:  AWS_S3_BUCKET: process.env.AWS_S3_BUCKET || '',
28:  S3_PRIMARY_BUCKET: process.env.S3_PRIMARY_BUCKET || '',
29:  S3_THUMBNAIL_BUCKET: process.env.S3_THUMBNAIL_BUCKET || '',
=== running node processes ===
pid=332545 node /home/ubuntu/episode-metadata/src/workers/start.js
AWS_S3_BUCKET=
S3_PRIMARY_BUCKET=
pid=337126 node /home/ubuntu/episode-metadata/src/server.js
none
```

### 1. The precondition is satisfied — VERIFIED

**No bucket variable holds a value anywhere on the dev box.** Not in `.env`, `app.env` or
`dev.env` (`none-in-files`); not in the API process; and in the worker only as the **empty
string** that `ecosystem.dev.config.js:27-29` substitutes with `|| ''`.

`'' || x` is falsy in JS, so an empty string resolves exactly as unset through every `||` chain in
§5 of the audit at `517dc7385`. **`S3_PRIMARY_BUCKET` cannot win over `AWS_S3_BUCKET`, so the
corrected recommendation holds.** This was the one thing that could have invalidated it.

### 2. A limit of my own method, stated

`/proc/<pid>/environ` is the environment **as at exec**. It does not show `dotenv`'s in-process
loading, which mutates `process.env` after the kernel snapshot. So the API's `none` means *pm2
passed it nothing*, not *the app resolved nothing*. On its own that line proves less than it
appears to. It is the **`none-in-files`** result that closes the question: with no bucket line in
any settings file, dotenv has nothing to load either.

### 3. Why the proposed line will actually take effect — VERIFIED

Worth establishing before proposing a one-line change, because §1 shows pm2 passes an empty string
and plain `dotenv.config()` does **not** replace a key that is already present:

- `src/server.js:7` and `src/app.js:9` call `require('dotenv').config()` unconditionally.
- **Ten files under `src/routes/memories/` call `require('dotenv').config({ override:
  !process.env.ANTHROPIC_API_KEY })`.** Dev has no `ANTHROPIC_API_KEY` (runbook line 70), so
  `override` is **true** and `.env` replaces pm2's values — **including an empty-string key.**
  This is the same mechanism the runbook relies on at line 198 to force `NODE_ENV=production`.
- `install-dev-app.sh:111` builds `dev.env` from `app.env`, dropping only comments, blanks, `DB_`,
  `DATABASE_URL`, `HOST=` and `NODE_ENV=`. **A bucket line in `app.env` is carried through every
  install**, so it survives deploys rather than needing to be re-added.

So: add the line to **`app.env`** (durable), and it reaches `dev.env` and then the API.

### 4. The lever reaches the API and not the worker — VERIFIED, and harmless

Two independent reasons: the worker's exec environment already has the key present as an empty
string, and `src/workers/start.js` does not load the `memories` routes that force `override`. But
`videoRenderer.js:24` reads `S3_PROCESSED_VIDEOS_BUCKET || S3_PRIMARY_BUCKET` and **never
`AWS_S3_BUCKET`**, so there is nothing for the lever to reach there. Voice Studio is API-side. The
generation loop is also still disabled (`workerStartup.js:59-62`, reconfirmed at `826d8a7fb`).

### 5. Correction: dev uploads fail two different ways

At `517dc7385` §3C and §5 Q3 I wrote that dev uploads fail with `AccessDenied`. **That is right for
some workflows and wrong for the ones D1 is about.** With no bucket set:

| Group | Resolves to | Failure |
|---|---|---|
| `assetBucket.js` consumers — **Voice Studio**, character poses, raw clips, thumbnail studio, scene library | `null` | **503 `No S3 bucket is set on the server`** — S3 is never contacted |
| Hardcoded production fallbacks — `wardrobeImageService.js:26`, `ImageProcessingService.js:25`, `videoRenderer.js:24` | `episode-metadata-storage-dev` | request reaches S3, role denies it → **`AccessDenied`** |
| `AssetProcessingService`, `financialFrameGeneratorService` | undefined | SDK parameter error |

**This strengthens §3 rather than weakening it.** For every family-1 workflow — Voice Studio
included — a dev upload has not merely been refused by IAM, it has **never reached S3 at all**.
There is correspondingly less to look for in G5, though G5 still stands for the fallback group.

### Standing

**G1 CLOSED.** The §5/§7 precondition is satisfied and the three-part proposal is unchanged.
**G2–G6 open.** No change applied. Phase 1C **NO-GO**.

---

## D1 G2 MEASURED: the role holds no S3 write at all, and AWS's own Sid confirms the bucket naming

Filed 2026-12-06. Read-only — three `aws iam get-role-policy` reads. IAM policy documents carry no
credential. Phase 1C **NO-GO**.

### The decisive result

`episode-dev-backend-role` has **no managed policies** (`AttachedPolicies: []`) and three inline
policies. Across all three:

- **No `s3:PutObject`. No `s3:DeleteObject`. No `s3:*`. No `s3:AbortMultipartUpload`.**
- **No wildcard resource ARN.** All five buckets are named individually; there is no
  `arn:aws:s3:::episode-*`.

Both halves matter. The first confirms the premise the whole proposal rests on. The second means
**a new test bucket inherits nothing** — so step 2's scoped statement is both necessary and
sufficient, and cannot accidentally widen access to the existing five.

The grants, in full:

| Sid | Action | Resource |
|---|---|---|
| `S3DevBucketsListAndAccess` | `s3:ListBucket`, `s3:GetBucketLocation` | the five bucket ARNs (no `/*`) |
| `S3ProdMediaReadOnly` | **`s3:GetObject` only** | `/*` of the same five |
| `SQSThumbnailQueue` | `SendMessage`, `ReceiveMessage`, `DeleteMessage`, + 3 reads | `episode-metadata-thumbnail-queue-dev` |
| `CloudWatchLogsWrite` | 4 log actions | `/aws/ec2/episode-dev-backend:*` |
| `CloudWatchMetricsPut` | `PutMetricData` | `*`, conditioned to namespaces `CWAgent`, `EpisodeMetadata/Dev` |
| `ECRPull…` ×2 | token + 5 pull actions | `repository/episode-metadata-api` |
| `episode-dev-backend-ssm-agent` | agent plane only; `GetDocument` limited to `AWS-RunShellScript` | **no S3** |
| `dev-refresh-readonly-secret-read` | `GetSecretValue`, `DescribeSecret` | `episode-metadata/dev/refresh-readonly-??????` only |

### Independent corroboration of the naming trap

The second statement's Sid is **`S3ProdMediaReadOnly`** — on buckets whose names all end `-dev`.
AWS's own configuration therefore records what the runbook records: **these `-dev`-named buckets
are production media.** That is a second, independent source for the claim underpinning Evoni's
instruction *"don't assume any existing bucket is isolated merely because its name contains
'dev'"*, and it is the clearest single artefact in the register for why that instruction was
right.

### One grant not in my earlier risk list, run down to ground

`SQSThumbnailQueue` is a **write** capability (`sqs:SendMessage`) and I had not listed it. A dev
app that can enqueue work a production consumer performs would be a cross-environment write path
that the absence of S3 write does not close. So I traced it:

- **`THUMBNAIL_QUEUE_URL` has exactly one reader** — `src/config/environment.js:29`, into a config
  object.
- **Nothing in `src/` requires `src/config/environment.js`.** Measured: zero matches for
  `config/environment`. The whole object is dead, `primaryBucket` and `thumbnailQueueUrl` included.
- **`src/services/sqsService.js` has zero callers**, and reads a *different* variable
  (`SQS_VIDEO_PROCESSING_QUEUE_URL`, line 15), not `THUMBNAIL_QUEUE_URL`.

**Conclusion: the SQS grant is unreachable from application code.** Not a live risk — an
over-provisioned permission left from the Phase B G2 provisioning plan, which specified "S3 dev
bucket access, CloudWatch Logs write, ECR pull". Recorded as a tightening opportunity for whenever
IAM is next revised; **not** filed as an issue, **not** proposed as part of D1, and no change to
R1–R3. Narrowing it is itself an IAM change and would be separately gated.

A small refinement while I was there: `config/environment.js:24` reads `S3_PRIMARY_BUCKET`, and I
listed it in the family inventory at `8321a4846`. Being unrequired, **it never participates in
bucket resolution.** It changes no conclusion; the inventory was over-inclusive by one.

### What is now settled, and what is not

**The two gates on the design are closed.**

- **G1** — no bucket variable holds a value, so `AWS_S3_BUCKET` is an effective lever (`f4abd261a`).
- **G2** — the role cannot write to S3 anywhere, and no wildcard would extend to a new bucket.

**So the three-part proposal at `517dc7385` §7 is evidence-complete and needs no further
measurement before a decision.** G3–G6 remain open, but none of them gates the design: they
corroborate the *historical* picture, which §3 already settles on routing evidence — the single
`.env` behind two ports until 2026-11-10. If Evoni wants that corroboration before deciding, G3
(last refresh) and G5 (newest objects) are the two that would add most; neither can change the
recommendation, only the confidence attached to the history.

### Standing

**G2 CLOSED.** Proposal unchanged and evidence-complete. G3–G6 open and non-blocking. No change
applied. Phase 1C **NO-GO**.

---

## D1 IMPLEMENTATION SPEC: four separately authorized steps, prepared and unexecuted

Filed 2026-12-06 on Evoni's design approval of `517dc7385` §7. **Nothing executed.** No bucket, no
IAM change, no settings edit, no restart. Production untouched. D2 closed, VP9 alpha verified,
Phase 1C **NO-GO**.

### Finding first: D1 alone does not unblock D5b-dev, and I said otherwise

I have been reporting D5b-dev as "blocked by D1 alone". **That is wrong.** Measured:

```
src/services/voiceStudioService.js:109
    // Where a stored source is played from (the asset bucket's public URL, …).
    url: (key) => media.publicUrl(key),
```

`publicUrl` (`rawClipMedia.js:65`) builds `https://<bucket>.s3.<region>.amazonaws.com/<key>` with
**no signature**. Against a private bucket every playback returns **403**.

So **A4 — private playback in a browser, the actual D5b-dev property — cannot pass on D1 alone.**
It needs the signed-delivery plan (13 source files, 1 test file), filed and still unimplemented.
A1, A2, A3, A6, A7 and A8 all pass without it. D1 unblocks the **upload** half of D5b-dev.

Correcting this before the steps, not after, because approving a bucket on the belief that
playback follows would have produced a 403 and a wasted mutation. **D5b-dev is blocked by D1 *and*
signed delivery.**

### Step 0 — read-only preconditions (3 commands, no mutation)

| # | Checks | Stop condition |
|---|---|---|
| 0a | the proposed name is free, and what the eleven buckets are | name taken ⇒ pick another, re-file |
| 0b | the role has **no permissions boundary** | a boundary exists ⇒ the new statement may be inert; stop and re-file |
| 0c | account-level Block Public Access | any setting *off* ⇒ note it; the bucket's own block still applies |

```bash
aws s3api list-buckets --query 'Buckets[].Name' --output table
```

```bash
aws iam get-role --role-name episode-dev-backend-role --query 'Role.PermissionsBoundary' --output json
```

```bash
aws s3control get-public-access-block --account-id 637423256673 --output json
```

### Step 1 — create the bucket (AWS mutation; reversible)

**Name: `episode-voice-fixtures-sandbox`.** Deliberately **not** `-dev`: in this account `-dev`
means production media (G2's own Sid is `S3ProdMediaReadOnly`), and the whole premise of this
audit is that the suffix misleads. `sandbox` matches no existing prefix, so no future wildcard
written for `episode-metadata-*` reaches it.

**Region `us-east-1`** — same as the instance, so no cross-region transfer, and the role's existing
statements are all `us-east-1`.

```bash
aws s3api create-bucket --bucket episode-voice-fixtures-sandbox --region us-east-1
```

**`us-east-1` takes no `--create-bucket-configuration`.** Passing `LocationConstraint=us-east-1`
fails with `InvalidLocationConstraint`.

```bash
aws s3api put-public-access-block --bucket episode-voice-fixtures-sandbox --region us-east-1 --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
```

```bash
aws s3api put-bucket-ownership-controls --bucket episode-voice-fixtures-sandbox --region us-east-1 --ownership-controls 'Rules=[{ObjectOwnership=BucketOwnerEnforced}]'
```

```bash
aws s3api put-bucket-encryption --bucket episode-voice-fixtures-sandbox --region us-east-1 --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"},"BucketKeyEnabled":true}]}'
```

All four are current defaults for a new bucket; they are set explicitly so the state is asserted
rather than assumed, and so a later default change cannot silently alter it.

**Encryption is SSE-S3, not SSE-KMS, and that is a measured choice.** `grep -rn
"ServerSideEncryption" src/` returns **nothing** — the application sends no encryption header, so
the bucket default applies cleanly. SSE-KMS would additionally require `kms:GenerateDataKey` and
`kms:Decrypt` on the role, and every Put and Get would fail without them. SSE-S3 keeps the IAM
statement to two actions.

**Versioning: left disabled** (the default; no command). §2 of `517dc7385` measured that no
workflow overwrites a distinct object — every key carries a uuid, a millisecond stamp or a sha256,
and the one same-key rewrite is a voice source whose bytes are identical by construction. So
versioning guards a hazard this codebase does not have, while turning each fixture deletion into
two operations.

**No bucket policy.** Access is identity-only, through the role — the same model the production
`NotResource` proposal relies on, so A2 exercises the real mechanism.

**Expected result:** the bucket exists, is private, is encrypted, has ACLs disabled and is empty.
**Stop condition:** any of the four commands errors.

### Step 2 — the IAM statement (AWS mutation; reversible)

**A new inline policy, not an edit of the existing one.** `put-role-policy` **replaces** the named
document wholesale, so writing into `episode-dev-backend-role-permissions` would risk the seven
statements G2 just verified. A separate policy is additive, and rollback is one delete that cannot
touch the others.

Policy name: **`dev-voice-fixtures-sandbox-rw`**.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "VoiceFixturesSandboxObjectRW",
      "Effect": "Allow",
      "Action": [
        "s3:PutObject",
        "s3:GetObject"
      ],
      "Resource": "arn:aws:s3:::episode-voice-fixtures-sandbox/*"
    }
  ]
}
```

**Two actions, one resource. Measured, not guessed:**

- **`s3:PutObject`** — the upload is a single `PutObjectCommand` (`rawClipMedia.js:145`). There is
  **no `lib-storage`, no multipart**: `CreateMultipartUpload`, `UploadPart`,
  `CompleteMultipartUpload` and `AbortMultipartUpload` are all unnecessary.
- **`s3:GetObject`** — covers `GetObjectCommand` (`:165`, `:176`) and `HeadObjectCommand` (`:164`),
  since **HeadObject is authorised by `s3:GetObject`**, not a separate action. It also covers the
  presigned `GET` in `rawClipMultipart.js:186`, because presigning is a local signature over the
  caller's own permission.
- **No `s3:ListBucket`, no `s3:GetBucketLocation`** — nothing in the voice path lists, and the
  region comes from `AWS_REGION`. Omitted deliberately; A8 expects a list to be denied.
- **No `s3:DeleteObject`.** The role then cannot destroy anything, anywhere. One measured
  consequence: `deleteStoredObject` (`rawClipMedia.js:159`), reached only from
  `rawClipRoutes.js:160` for a refused raw-clip upload's own file, would fail `AccessDenied` and
  leave an orphan **in the sandbox bucket only**. The voice path never deletes
  (`voiceStudioService.js:347`, "sources are never deleted"), so D5b-dev is unaffected. Fixture
  removal is Evoni's, under her own credentials — §Retention.

```bash
aws iam put-role-policy --role-name episode-dev-backend-role --policy-name dev-voice-fixtures-sandbox-rw --policy-document file://sandbox-rw.json --region us-east-1
```

**Confirmation that the new bucket cannot reach existing media, and vice versa.** Four independent
reasons, each verified at `27bc583cc`:

1. The new statement's `Resource` is a single ARN. It grants nothing on any other bucket.
2. The existing five remain under `S3ProdMediaReadOnly` with **`s3:GetObject` only** — no Put, no
   Delete, no `s3:*`.
3. **No statement anywhere uses a wildcard bucket ARN**, so nothing existing extends to the new
   bucket and nothing new extends to the existing five.
4. The role holds no managed policies (`AttachedPolicies: []`), so there is no second source of S3
   permission to reconcile.

**Expected result:** `list-role-policies` returns four names. **Stop condition:** the command
errors, or Step 0b found a permissions boundary.

### Step 3 — the configuration change (settings edit on the dev box; reversible)

One line, appended to two files. `app.env` is the durable copy; `dev.env` is what the running app
reads through the `.env` symlink.

```bash
aws ssm send-command --instance-ids i-016395bb5f7a51a0b --region us-east-1 --document-name AWS-RunShellScript --comment "D1 step 3 config" --parameters commands='printf "AWS_S3_BUCKET=episode-voice-fixtures-sandbox\n" | sudo -u ubuntu tee -a /home/ubuntu/.config/episode-dev/app.env /home/ubuntu/.config/episode-dev/dev.env >/dev/null; grep -c AWS_S3_BUCKET /home/ubuntu/.config/episode-dev/app.env /home/ubuntu/.config/episode-dev/dev.env' --query 'Command.CommandId' --output text
```

**`tee -a` appends.** A single `>` in place of `>>`/`-a` would truncate a mode-600 settings file
holding the local database login and `JWT_SECRET`; the form above cannot, and the trailing
`grep -c` proves exactly one line landed in each.

**Deployment persistence — measured.** `install-dev-app.sh:111` rebuilds `dev.env` from `app.env`,
dropping only comments, blanks, `DB_`, `DATABASE_URL`, `HOST=` and `NODE_ENV=`. `AWS_S3_BUCKET` is
none of those, so **every future deploy carries it through**; it does not need re-adding. Writing
both files keeps the live process and the next install consistent.

**Why the value reaches the app at all** (`f4abd261a` §3): pm2 passes the API no bucket variable,
and plain `dotenv.config()` will not replace a key already present — but **ten files under
`src/routes/memories/` call `dotenv.config({ override: !process.env.ANTHROPIC_API_KEY })`**, and
dev has no `ANTHROPIC_API_KEY`, so `.env` wins. Same mechanism the runbook uses at line 198 for
`NODE_ENV`.

**Expected result:** `1` and `1` from the two greps. **Stop condition:** anything but `1`, or the
invocation is not `Success` — then remove the added line before going on.

### Step 4 — the restart (service restart; reversible)

**Baseline first**, in the runbook's ASCII form, since `pm2 list`'s box-drawing characters broke
PowerShell's encoding earlier in this session:

```bash
aws ssm send-command --instance-ids i-016395bb5f7a51a0b --region us-east-1 --document-name AWS-RunShellScript --comment "D1 step 4 baseline" --parameters commands='sudo -u ubuntu pm2 jlist | python3 -c "import json,sys;[print(a[\"name\"], a[\"pid\"], a[\"pm2_env\"][\"status\"], a[\"pm2_env\"][\"restart_time\"]) for a in json.load(sys.stdin)]"' --query 'Command.CommandId' --output text
```

Two processes are expected, from `ecosystem.dev.config.js:51,92`: **`episode-api`**
(`src/server.js`) and **`episode-worker`** (`src/workers/start.js`). G1 saw them as pid 337126 and
332545.

**The minimum restart is `episode-api` alone.**

```bash
aws ssm send-command --instance-ids i-016395bb5f7a51a0b --region us-east-1 --document-name AWS-RunShellScript --comment "D1 step 4 restart api" --parameters commands='sudo -u ubuntu pm2 restart episode-api; sleep 5; curl -s http://127.0.0.1:3002/health' --query 'Command.CommandId' --output text
```

**Why the API only, and why a restart is needed at all.** `assetBucket.js:14` is a module-level
`const`, re-read from `rawClipMedia.js:42` as `ASSET_BUCKET: BUCKET` — captured at **module load**,
so unlike the ffmpeg binary (resolved per `spawn`, which needed no restart) the bucket changes only
on re-exec. The worker is excluded for two independent reasons: `videoRenderer.js:24` reads
`S3_PROCESSED_VIDEOS_BUCKET || S3_PRIMARY_BUCKET` and **never `AWS_S3_BUCKET`**, and its generation
loop stays disabled (`workerStartup.js:59-62`). **No `--update-env`** — plain restart keeps every
other variable as it is and lets dotenv supply the new one.

**Expected result:** `episode-api` online, `restart_time` exactly one higher than baseline,
`episode-worker` **untouched** at its baseline pid, and `/health` reporting healthy, connected and
`"environment":"production"`. **Stop condition:** `/health` not healthy, or `environment` not
`production` — then roll back Step 3 and restart again.

### Rollback, accounting for test objects

In reverse order. Each is reversible on its own; none requires the others.

1. **Config** — remove the line from both files, then `pm2 restart episode-api`. Resolution returns
   to `null`, Voice Studio returns to its 503, and existing previews are unaffected because every
   stored URL is absolute.
2. **IAM** — `aws iam delete-role-policy --role-name episode-dev-backend-role --policy-name dev-voice-fixtures-sandbox-rw`.
   Touches only the policy added in Step 2; the three G2 verified are untouched.
3. **Test objects** — they **stay**, and that is deliberate. The bucket holds nothing but synthetic
   fixtures, nothing references it once the config line is gone, and storage is a few WAVs. After
   step 2 the role cannot even read them.
4. **The bucket itself** — emptying or deleting it is a **delete**, so it is gated: it needs the
   command, the target, what is lost and Evoni's explicit yes for that one action, named at the
   time. Not pre-authorised here. A bucket must be empty before it can be deleted, so that is two
   gated operations, not one.

### Controlled fixture retention

**No lifecycle rule**, per Evoni's Issue 2 ruling. Retention is a procedure:

- Fixtures live under the keys the application chooses — `episodes/<episodeId>/voice/sources/<sha256><ext>`
  — so they are already segregated by the synthetic episode id that D5b-dev creates. Recording that
  id in the register at test time makes the whole fixture set addressable by one prefix afterwards.
- Review at the close of D5b-dev. Removal is `aws s3api delete-object` per key, by Evoni, under her
  own credentials — the role has no delete, so nothing on the box can remove a fixture.
- A lifecycle rule becomes defensible **later** if she wants one, precisely because this bucket
  holds no ongoing development assets — the objection that killed the blanket 30-day rule was that
  it would have applied to a bucket that did. Recorded as available, **not** proposed now.

### Acceptance criteria A1–A8, with negative controls

| # | Positive test | Expected | Negative control | Expected |
|---|---|---|---|---|
| A1 | anonymous `curl` of a fixture URL | **403** | — | — |
| A2 | presigned `GET` signed by the role | **200** | the same URL after expiry | 403 |
| A3 | synthetic WAV through the existing **Upload** button | `voice_source_assets` row + object at `episodes/<id>/voice/sources/<sha256>.wav` | upload a second time | **row returned, no second object** (content-addressed; `voiceStudioService.js:335`) |
| A4 | browser playback, Teleprompter + Voice Studio | **BLOCKED — needs signed delivery**, see the finding above | — | — |
| A5 | let a presigned URL expire mid-session | one refresh attempt, no loop, incl. across remount | force two expiries | still one attempt each |
| A6 | read the app's resolved bucket from configuration | `episode-voice-fixtures-sandbox` | — | **no production listing is performed** |
| A7 | open a page whose rows hold `episode-metadata-storage-dev` URLs | **renders** — absolute references unaffected | — | — |
| A8 | `s3:ListBucket` on the sandbox from the role | **`AccessDenied`** — not granted | `PutObject` to `episode-metadata-storage-dev` from the role | **`AccessDenied`** — the escape hatches still fail |

A8's second half is the one that matters most: it demonstrates the §5 fallback paths
(`wardrobeImageService.js:26`, `ImageProcessingService.js:25`, `videoRenderer.js:24`) still cannot
write to production media **after** the change, so the isolation is enforced by IAM and not by
configuration.

### Standing

**Four steps prepared, none executed.** Step 0 is read-only. Steps 1 and 2 are AWS mutations,
Step 3 a settings edit, Step 4 a service restart — each separately authorized, each with its
expected result and stop condition. Deleting the bucket or its objects stays gated and
unauthorized. **D1 unblocks the upload half of D5b-dev; A4 additionally needs signed delivery.**
D2 closed. VP9 alpha verified. Production untouched. Phase 1C **NO-GO**.

---

## D1 STEP 0 MEASURED: all three preconditions pass, and one Step 1 setting is load-bearing

Filed 2026-12-06. Read-only — three AWS control-plane reads. Nothing created, changed or
restarted. Phase 1C **NO-GO**.

### 0a — the name is free

Eleven buckets, as the account screenshot showed. **`episode-voice-fixtures-sandbox` is not among
them**, and it shares no prefix with any of them (`episode-deploy-*`, `episode-metadata-*`), so no
wildcard written for an existing family could reach it. **PASS.**

```
episode-deploy-builds                     episode-metadata-storage-dev
episode-deploy-builds-637423256673        episode-metadata-storage-prod
episode-metadata-cloudtrail-637423256673  episode-metadata-thumbnails-dev
episode-metadata-processed-videos-dev     episode-metadata-thumbnails-prod
episode-metadata-production-packages      episode-metadata-training-data-dev
episode-metadata-raw-footage-dev
```

The `-prod` pair is **already an open item in this register** (lines 8241, 8342-8422): the
production template sets `AWS_S3_BUCKET=episode-metadata-storage-prod` while the runbook and the
IAM Sid both say production's media is in the `-dev` buckets, and nothing is known about the
`-prod` buckets' contents or history. Not re-opened here, and **not touched by D1** — the dev role
has no grant on either `-prod` bucket, so neither is reachable from the dev box at all.

### 0b — no permissions boundary

```
null
```

**PASS**, and this was the one result that could have stopped the plan. With no boundary, the Step 2
inline policy takes effect as written rather than being silently capped.

### 0c — no account-level Block Public Access

```
An error occurred (NoSuchPublicAccessBlockConfiguration) … The public access block
configuration was not found
```

**PASS, with a consequence.** There is no account-wide block, so **the bucket-level block in Step 1
is the only thing keeping the sandbox private.** I had written it as asserting a default; it is
load-bearing. Two notes follow:

- **Step 1's `put-public-access-block` is now mandatory, not hygiene.** If it is skipped or fails,
  stop: a bucket policy could later make the bucket public with nothing above it to refuse.
- A1 (anonymous `GET` returns 403) therefore tests a real control rather than a redundant one.

An observation, recorded and deliberately not acted on: the same absence applies to every other
bucket in the account, including the two `-prod` ones. That is an account-level posture question,
outside D1's scope, and narrowing it would be its own gated change.

### Standing

**Step 0 CLOSED, all three PASS.** Step 1 is ready as filed at `735b200cc`, with
`put-public-access-block` reclassified as mandatory. Steps 1-4 remain unexecuted and separately
authorized. **One better evidence route noticed in passing:** the account has a CloudTrail bucket,
so *if* S3 data events are enabled, CloudTrail could name the exact principal behind each
historical object write — a definitive answer to §3C/§3D where G3 and G5 only infer. Offered for
Evoni's decision; it is read-only, it does not gate D1, and it is not proposed as part of it.
Production untouched. Phase 1C **NO-GO**.

---

## D1 STEP 1 EXECUTED: the sandbox bucket exists, private and encrypted

Filed 2026-12-06. Executed by Evoni on her approval of Step 1, under the existing AWS workflow.
**Dev-side only; production untouched.** Phase 1C **NO-GO**.

### What was created

```
{
    "Location": "/episode-voice-fixtures-sandbox",
    "BucketArn": "arn:aws:s3:::episode-voice-fixtures-sandbox"
}
```

`arn:aws:s3:::episode-voice-fixtures-sandbox`, `us-east-1`, empty. This is the exact ARN the Step 2
statement scopes to.

### The mandatory control passed — verified, not assumed

```
"BlockPublicAcls": true, "IgnorePublicAcls": true,
"BlockPublicPolicy": true, "RestrictPublicBuckets": true
```

All four. Since Step 0c found **no account-level block**, this is the only thing keeping the bucket
private, so the read-back matters more than it would otherwise. **A1 can now be tested against a
real control.**

### Versioning: off, measured

```
(empty output)
```

`get-bucket-versioning` returning nothing is what never-enabled looks like. That is the evidence
for the versioning-off decision rather than my assertion of it.

### Encryption: the command failed and the requirement is met anyway

`put-bucket-encryption` was **rejected**:

```
Error parsing parameter '--server-side-encryption-configuration': Invalid JSON …
JSON received: {Rules:[{ApplyServerSideEncryptionByDefault:{SSEAlgorithm:AES256},BucketKeyEnabled:true}]}
```

PowerShell stripped the double quotes out of the inline JSON before `aws` ever saw it. **My
quoting error — the third of this session in the same class** (after the `--parameters` string and
the bash heredoc). The lesson, now applied to Step 2 below: *never* put JSON inline in a command
line for her to run; write it to a file with a here-string and pass `file://`.

The command applied nothing, and the read-back shows the requirement is satisfied regardless:

```
"SSEAlgorithm": "AES256", "BucketKeyEnabled": false,
"BlockedEncryptionTypes": { "EncryptionType": ["SSE-C"] }
```

**SSE-S3/AES256 is in force** — S3's own default, which has been unconditional for new buckets
since January 2023. There is no unencrypted state to correct, and no "unset" state to assert:
`get-bucket-encryption` always returns a configuration now, so the explicit-assertion argument I
made in the spec had nothing to assert against.

**Re-running it is not needed, and the only difference would have been pointless.**
`BucketKeyEnabled: true` reduces **KMS** request costs; with SSE-S3 there are no KMS requests, so
the flag has no cost or functional effect. **Asking for it in the spec was a spec error** — a
KMS-shaped setting carried into an SSE-S3 design. Recorded rather than quietly dropped, because the
spec is what Evoni approved.

`BlockedEncryptionTypes: ["SSE-C"]` is a newer S3 default refusing customer-provided keys. The
application sends no encryption header at all (`grep ServerSideEncryption src/` → nothing), so it
is unaffected.

### Outstanding before Step 2

`put-bucket-ownership-controls` returned no error, which means it applied — but **no error is not
evidence.** One read-back is owed:
`aws s3api get-bucket-ownership-controls`, expecting `BucketOwnerEnforced`. That setting is what
disables ACLs, and it is the reason the single `ACL: 'public-read'` in the codebase
(`financialFrameGeneratorService.js:80`) could never make a sandbox object public — though that
service reads `AWS_BUCKET || S3_BUCKET` and so cannot target this bucket anyway.

### Standing

**Step 1 COMPLETE**: bucket created, private (verified), AES256 (verified), versioning off
(verified), ACLs pending one read-back. No IAM change, no settings edit, no restart. The bucket is
unreferenced and unreachable: the dev role has **no** grant on it until Step 2. Deleting it or any
object in it remains gated. Production untouched. Phase 1C **NO-GO**.

---

## D1 STEP 2 EXECUTED: the scoped grant is in place, byte-exact, and nothing else changed

Filed 2026-12-06. Executed by Evoni on her authorization of Step 2. Dev-side IAM only;
**production untouched.** Phase 1C **NO-GO**.

### Step 1's owed read-back, closed

```
"OwnershipControls": { "Rules": [ { "ObjectOwnership": "BucketOwnerEnforced" } ] }
```

ACLs are disabled on the sandbox. **Step 1 is now fully evidenced** — private, AES256, versioning
off, ACLs off, each read back rather than inferred from a silent exit.

### The grant, as applied

```
"PolicyNames": [
    "dev-refresh-readonly-secret-read",
    "dev-voice-fixtures-sandbox-rw",
    "episode-dev-backend-role-permissions",
    "episode-dev-backend-ssm-agent"
]
```

```
{
    "Version": "2012-10-17",
    "Statement": [
        {
            "Sid": "VoiceFixturesSandboxObjectRW",
            "Effect": "Allow",
            "Action": [ "s3:PutObject", "s3:GetObject" ],
            "Resource": "arn:aws:s3:::episode-voice-fixtures-sandbox/*"
        }
    ]
}
```

**Byte-exact to the specification at `735b200cc`.** Two actions, one ARN, no `ListBucket`, no
`DeleteObject`, no wildcard. The role still cannot delete an object anywhere in the account.

**The three pre-existing policies are all still listed**, which is the point of having used a new
policy name rather than editing `episode-dev-backend-role-permissions`: `put-role-policy` replaces
a named document wholesale, and the seven statements G2 verified were never in the path of this
change. Rollback remains one `delete-role-policy` that cannot reach them.

### What the bucket can and cannot do, now that it is reachable

| | |
|---|---|
| Sandbox ← dev role | `PutObject`, `GetObject` on `/*` — **newly possible** |
| Sandbox ← anyone else | nothing: no bucket policy, all four public blocks on, ACLs enforced off |
| Existing five ← dev role | `GetObject` only, unchanged |
| `-prod` pair ← dev role | **no grant at all**, unchanged |
| Anything ← dev role, delete | **impossible**, unchanged |

The isolation argument is therefore intact and now testable: A8's negative half — a `PutObject` to
`episode-metadata-storage-dev` from the role returning `AccessDenied` — exercises it directly.

### A correction to Step 3 before it runs

The Step 3 command filed at `735b200cc` uses `--parameters commands='… printf "…" …'` with double
quotes inside a single-quoted argument. **PowerShell will strip those quotes**, exactly as it did to
the Step 1 encryption JSON and the first G1 attempt. Caught by reading my own filed command against
three failures in the same class rather than by discovering it a fourth time. Step 3 is reissued
below as a `--cli-input-json` file, and it additionally records `wc -l` on both settings files
before and after, so the append is shown to have added one line and changed nothing else.

### Standing

**Steps 1 and 2 COMPLETE and verified.** The sandbox exists, is private, and is writable by the dev
role alone. No settings edit, no restart, no code change. Voice Studio still resolves to `null` and
still returns its 503 until Step 3. Deleting the bucket or its objects remains gated. Production
untouched. **D5b-dev needs D1 *and* signed delivery.** Phase 1C **NO-GO**.

---

## D1 STEP 3 EXECUTED: one line added to each settings file, nothing else touched

Filed 2026-12-06. Executed by Evoni on her authorization of Step 3, over SSM to the dev instance
only. **No service restarted. Production untouched.** Phase 1C **NO-GO**.

### The evidence

```
=== before ===
  11 /home/ubuntu/.config/episode-dev/app.env
  18 /home/ubuntu/.config/episode-dev/dev.env
=== after ===
  12 /home/ubuntu/.config/episode-dev/app.env
  19 /home/ubuntu/.config/episode-dev/dev.env
=== count of the new line in each ===
/home/ubuntu/.config/episode-dev/app.env:1
/home/ubuntu/.config/episode-dev/dev.env:1
```

`Success`, empty stderr. **Exactly +1 line in each file, exactly one occurrence of
`^AWS_S3_BUCKET=` in each.** The before/after counts are why the append is *shown* not to have
disturbed the other 11 and 18 lines — which matter, since both files are mode 600 and hold the
local database login and `JWT_SECRET`. No value from either file was printed.

The duplicate-line hazard is also closed by the same measurement: had `dev.env` already carried an
`AWS_S3_BUCKET=` line, the count would read `2` and dotenv's last-wins parse would have decided
silently. G1 had predicted `none-in-files`; this confirms it from the other direction.

### What is live, and what is not

**Nothing changed in the running application.** `assetBucket.js:14` is a module-level `const`,
captured at module load, so the live `episode-api` still resolves to `null` and Voice Studio still
answers its 503. The new value reaches the app only at the Step 4 re-exec.

**Persistence is already secured, though.** `install-dev-app.sh:111` rebuilds `dev.env` from
`app.env`, dropping only comments, blanks, `DB_`, `DATABASE_URL`, `HOST=` and `NODE_ENV=`.
`AWS_S3_BUCKET` is none of those, so every future deploy carries it — this does not need re-adding
after the next install, which is the reason both files were written rather than just the live one.

### A correction carried into Step 4

The Step 4 baseline command filed at `735b200cc` embeds a `python3 -c "…"` with escaped double
quotes inside a single-quoted `--parameters` argument. **PowerShell would strip them**, the fourth
instance of the same class in this session. Reissued as `--cli-input-json`, with the Python
one-liner's string literals inside single-quoted shell so the only escaping is JSON's own.

### Standing

**Steps 1, 2 and 3 COMPLETE and verified.** Step 4 — a restart of `episode-api` alone — is the
only remaining mutation, and the first one that changes application behaviour. Rollback from here
is still just removing the line and restarting. Deleting the bucket or its objects remains gated.
**D5b-dev needs D1 *and* signed delivery.** Phase 1C **NO-GO**.

---

## D1 STEP 4 EXECUTED: episode-api restarted, worker untouched, app healthy — D1 implementation complete

Filed 2026-12-06. Executed by Evoni on her authorization of Step 4. Dev instance only;
**production untouched.** Phase 1C **NO-GO**.

### Before and after, same instrument both times

| | Baseline (21:47 UTC) | After (21:53 UTC) | Expected? |
|---|---|---|---|
| `episode-api` pid | 337126 | **345103** | yes — re-exec |
| `episode-api` restarts | 13 | **14** | yes — exactly +1 |
| `episode-api` status | online | **online** | yes |
| `episode-worker` pid | 332545 | **332545** | yes — **untouched** |
| `episode-worker` restarts | 1 | **1** | yes — **untouched** |
| `/health` status | healthy | **healthy** | yes |
| `/health` environment | production | **production** | yes — the deploy gate's requirement |
| `/health` database | connected | **connected** | yes |
| `/health` uptime | 63,505 s | **209 s** | yes — consistent with a restart at ~21:50 |

**Exactly one process restarted, exactly once, and it came back healthy.** The worker's pid and
restart count are identical across the two readings, so "untouched" is a comparison and not an
assertion. The baseline was taken while the app was already healthy, so a failure afterwards could
only have been the change — it did not fail.

### Two process notes, both mine

**The restart invocation was unreadable.** `pm2 restart` prints a `✓`, and PowerShell's console
encoding could not decode it (`'charmap' codec can't encode character '✓'`) — the same class
of failure as the `pm2 list` box characters earlier in this session. **It was a display failure, not
a command failure:** `Status` read `Success`, and the ASCII verification re-run shows the intended
end state.

**The cause was my sequencing.** I put the mutation and its verification in one invocation, so a
single decorative glyph made the whole result unreadable. The ffmpeg verification earlier in this
session deliberately kept them separate, and I did not carry that forward. Keeping them apart also
means the verification can be re-run any number of times without touching anything — which is what
recovered this one.

### What is now true on the dev box

Voice Studio's upload path resolves to `episode-voice-fixtures-sandbox` instead of failing 503, and
that bucket is writable by the dev role and by nothing else. The five existing media buckets remain
`GetObject`-only; the `-prod` pair remains ungranted; the role still cannot delete anything
anywhere. Existing previews are unaffected because every stored URL is absolute.

**D1's four implementation steps are complete.** What D1 does *not* deliver, restated so it is not
assumed: **A4, browser playback, still needs the signed-delivery plan**, because
`voiceStudioService.js:109` serves an unsigned `publicUrl` that a private bucket answers with 403.

### A better instrument for A8 than the one I specified

I specified A8's negative control as a real `PutObject` against `episode-metadata-storage-dev`,
expecting `AccessDenied`. **That is the wrong instrument.** If the expectation were somehow wrong,
the test itself would write an object into production media — a test whose failure mode is the
harm it is checking for.

**`aws iam simulate-principal-policy` proves the same thing and writes nothing.** It evaluates the
role's policies against an action and a resource ARN and returns the decision, so a production
write is never attempted. Recorded as a correction to the specification at `735b200cc`; the
acceptance pass below uses the simulator.

### Standing

**Steps 1-4 COMPLETE and verified.** D1 implementation done. Remaining: the acceptance pass (A6
and A8 readable now; A1, A2, A3, A5, A7 need the synthetic fixture, which is D5b-dev and separately
authorized). Rollback is still two lines removed plus one restart, with the bucket and IAM
statement independent. Deleting the bucket or its objects remains gated. **D5b-dev needs D1 *and*
signed delivery.** D2 closed. VP9 alpha verified. Production untouched. Phase 1C **NO-GO**.

---

## D1 ACCEPTANCE PASS (A6-A8): the isolation is enforced by IAM, proven without writing anything

Filed 2026-12-06. Four `iam simulate-principal-policy` reads. **Nothing written, nothing attempted
against production media.** Phase 1C **NO-GO**.

### Results

```
s3:PutObject    allowed          → arn:aws:s3:::episode-voice-fixtures-sandbox/probe.wav
s3:PutObject    implicitDeny     → arn:aws:s3:::episode-metadata-storage-dev/probe.wav
s3:DeleteObject implicitDeny     → arn:aws:s3:::episode-metadata-storage-dev/probe.wav
s3:DeleteObject implicitDeny     → arn:aws:s3:::episode-voice-fixtures-sandbox/probe.wav
s3:ListBucket   implicitDeny     → arn:aws:s3:::episode-voice-fixtures-sandbox/probe.wav
s3:GetObject    allowed          → arn:aws:s3:::episode-metadata-storage-dev/any.jpg
```

| # | Criterion | Verdict |
|---|---|---|
| **A8** | the escape hatches still cannot write to production media | **PASS** — `PutObject` *and* `DeleteObject` on `episode-metadata-storage-dev` are both denied, so `wardrobeImageService.js:26`, `ImageProcessingService.js:25` and `videoRenderer.js:24` remain unable to write there **after** the change. This is the criterion that matters most: isolation is enforced by IAM, not by configuration. |
| **A8** | the sandbox grant is minimal | **PASS** — `DeleteObject` denied on the sandbox too. The role cannot destroy anything anywhere in the account. |
| **A7** | existing dev previews still resolve | **premise PASS** — `GetObject` on production media is still allowed, so pages holding absolute `episode-metadata-storage-dev` URLs keep rendering. The page-level half needs a browser. |
| **A6** | the app resolves to the sandbox | **PARTIAL** — `PutObject` on the sandbox is allowed, so the grant is right. Whether the *live* process holds the value is not provable this way: dotenv sets it in-process, after the `/proc/<pid>/environ` snapshot. **A3 is the conclusive test** — an object landing in the sandbox proves the running process resolved it. |

### One test of mine was imprecise

I simulated `s3:ListBucket` against an **object** ARN (`…/probe.wav`). `ListBucket` is a
bucket-level action whose resource is the bucket ARN **without** `/*`, so that `implicitDeny` is
partly an artefact of the mismatched ARN form rather than a clean reading of the policy.

**The conclusion is still correct** — the Step 2 statement grants no `ListBucket` at all, as its
filed document shows — but the *test* does not prove it. The clean form is the bucket ARN:

```bash
aws iam simulate-principal-policy --policy-source-arn arn:aws:iam::637423256673:role/episode-dev-backend-role --action-names s3:ListBucket --resource-arns arn:aws:s3:::episode-voice-fixtures-sandbox --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
```

Recorded rather than left standing, because "passed" on a test that does not test the thing is
exactly what this register is meant not to accumulate.

### D1 final standing

**D1 is implemented and its IAM properties are verified.** The dev box writes synthetic audio to
`episode-voice-fixtures-sandbox` and can write nowhere else; it reads existing media as before; it
can delete nothing.

**Remaining on D5b-dev, both separately authorized:**

1. **The synthetic fixture** — a development episode, line and audio file in the box's local
   Postgres, which closes A1, A2, A3, A5 and A7's page-level half.
2. **The signed-delivery plan** (13 source files, 1 test file) — **A4 cannot pass without it.**
   `voiceStudioService.js:109` serves an unsigned `publicUrl`, which a private bucket answers 403.

Rollback remains: remove the line from both settings files, restart `episode-api`, and optionally
`delete-role-policy dev-voice-fixtures-sandbox-rw`. Deleting the bucket or any object in it is a
delete and stays gated. **D2 closed. VP9 alpha verified. Production untouched. Phase 1C NO-GO.**

### A8 minimality, now tested in the correct form

```
s3:ListBucket   implicitDeny     → arn:aws:s3:::episode-voice-fixtures-sandbox
```

Bucket ARN, no `/*` — the resource form `ListBucket` actually evaluates against. **A8's minimality
half is now proven rather than inferred**, and the imprecise reading noted above is superseded by
this one. The Step 2 grant is exactly `PutObject` + `GetObject` on objects, with no bucket-level
listing: four actions tested, one allowed, three denied, all on the intended resource forms.
Phase 1C **NO-GO**.

---

## D5b SIGNED-DELIVERY DESIGN REVIEW: the plan would fail at runtime, and no migration is needed

Filed 2026-12-06 at `8eb3732dd`. **Strictly read-only.** Nothing implemented, nothing deployed, no
S3 or IAM change, the sandbox is still private. Production untouched. Phase 1C **NO-GO**.

Reviewing the plan filed earlier this session (§"FINAL SCOPED PLAN", 13 source files + 1 test)
against the code as it stands.

### Answer first — three findings that change the plan

1. **Plan file #5 would fail at runtime.** `script_voice_clips.url` is **`TEXT NOT NULL`**
   (`20261020120000-create-teleprompter-remote-and-voice-clips.js:76`). The plan says *"persist
   `s3Key`, not a URL"* — that INSERT would violate the NOT NULL constraint on every clip upload.
2. **No migration and no backfill are needed anywhere** — better than the plan assumed. Every
   persistent record already holds the object key, non-nullably, from its create migration.
3. **There is no existing authenticated streaming endpoint**, so presigning is the only approach
   consistent with "do not create a new media-delivery system" — and a presigned helper that
   already works against this bucket and this role exists.

### 1. The proposed 13 source files and 1 test

The inventory holds up as a list of **files needing edits**. Checked against current code: the
backend five are all real sites; `publicUrl` is at `rawClipMedia.js:65`; `sourceUrl` at
`voiceStudioService.js:998`; the two emission sites are `:924` and `:1013`; the edit-service site
is `:518-519`. One substantive defect (file #5, above) and two refinements (§9).

### 2. Existing presigned helpers, streaming endpoints, delivery services

**Presigned helpers that exist (6).** The one that matters:

| Site | Shape | Status |
|---|---|---|
| **`rawClipMultipart.js:186` `readLink`** | `getSignedUrl(media.getS3(), new GetObjectCommand({ Bucket: requireAssetBucket(), Key }), { expiresIn: 10*60 })` | **the reusable precedent** — same bucket resolver, same client, same role; consumed at `rawClipRoutes.js:288` |
| `AssetService.js:1394` | own client, own bucket var (`AWS_S3_BUCKET \|\| S3_ASSET_BUCKET`) | different bucket family — do not reuse |
| `S3Service.js:71`, `productionPackageService.js:516` | **AWS SDK v2** | legacy; do not extend |
| `s3AIService.js` | raw-footage buckets | different family |

**`readLink` is the whole mechanism, already proven in production code.** Signing is therefore not
novel here; only its second caller would be.

**Authenticated streaming endpoints: none.** Measured — **no route under `src/routes/` emits
`Accept-Ranges`, `Content-Range` or `206`.** The two stream-shaped things are not endpoints:
`rawClipMedia.js:173 openStoredFile` is a **server-side** reader for ffmpeg (`voiceFootageExtract.js:99`),
and `export.js:507` is an SDK-v2 file download, not media playback with seeking.

**This settles the architecture question.** Proxying audio through the app would mean a new route
with Range handling, byte-serving and its own authorization — **a new media-delivery system**,
which Evoni's instruction forbids, and which would also put audio bytes through the 2 GB dev box.
**Presigned URLs reuse what exists. Recommended, and the alternative is ruled out on her own
constraint rather than on preference.**

### 3. How Voice Studio stores references and makes `publicUrl`

```
voiceStudioService.js:332   const key = `episodes/${episodeId}/voice/sources/${sha}${ext}`;
voiceStudioService.js:107   url: (key) => media.publicUrl(key),
voiceStudioService.js:998   const sourceUrl = (key) => (media().url ? media().url(key) : …publicUrl(key));
rawClipMedia.js:65          const publicUrl = (key) => `https://${BUCKET}.s3.${REGION}.amazonaws.com/${key}`;
```

**Exactly two emission sites**, both computing from the key at read time:

- `:924` `playableApprovals` → `audio_url: take.s3_key ? sourceUrl(take.s3_key) : null`
- `:1013` `listTakes` → `{ s3_key: key, ...take }` → `audio_url: sourceUrl(key)`

Plus `episodeEditService.js:518-519`, which computes `audio_url` from `k.s3_key` inside
`loadEditIn`, and `scriptVoiceClipsService` for the legacy clip path.

**An inconsistency worth fixing while here:** `:1013` **destructures `s3_key` out** so it never
reaches the client; `:924` spreads `...take` and therefore **does return `s3_key`**. With private
delivery, no surface should emit keys. One line, and it is in a file the plan already touches.

**CloudFront is not involved.** `CLOUDFRONT_DOMAIN` is read at only two sites
(`Thumbnail.js:203`, `youtubeThumbnailService.js:85`); voice audio is direct-to-S3. So S3
presigning is sufficient and no CDN signing problem arises. Checked, because a CDN in front would
have invalidated the whole approach.

### 4. Do the records hold keys, buckets, or only URLs?

**Keys — non-nullably, from the create migrations. This is the finding that removes the most risk.**

| Table | Reference columns | Consequence |
|---|---|---|
| `voice_source_assets` | **`s3_key TEXT NOT NULL UNIQUE`**, **no `url` column** (`20261027200000:76`) | **zero schema change, zero backfill.** The URL has always been computed |
| `script_voice_clips` | **`s3_key TEXT NOT NULL`** *and* **`url TEXT NOT NULL`** (`20261020120000:75-76`) | key present on **every** row; `url` is a stored absolute URL that must keep being written |
| voice renders | `rendered_s3_key TEXT NULL` (`:147`) | **declared and never read anywhere in `src/`** — dead column, **not** a playback surface |

**No table stores a bucket identity.** The bucket comes from the resolver at read time, which is
why D1's configuration change worked without rewriting a single row — and why signing needs no
data migration either.

**So there are no legacy rows to handle.** No `NULL`-key branch, no backfill script, no "old rows
keep the public URL" compatibility mode. The plan did not claim otherwise but did not establish it;
it is now measured.

### 5. Upload-time versus playback-time signing

| | Upload-time | Playback-time |
|---|---|---|
| What is stored | a signed URL in `url` | nothing new; key only |
| After expiry | **the stored row is permanently broken** — the URL in the database is dead and only a migration fixes it | the next GET of the list returns a fresh URL |
| Blast radius of a wrong expiry | every row written in that period | one request |
| Works for `voice_source_assets` | **impossible** — there is no `url` column to store it in | yes |

**Playback-time signing is the only viable choice, and the schema already forces it.** Upload-time
signing would mean adding a column to store a credential with an expiry date in it — the opposite
of the current design, in which `voice_source_assets` deliberately has no URL column.

**After expiration**, with playback-time signing: the `<audio>` element raises `error`, the owning
component re-fetches its list (a **GET**, so no state can change), and the player gets a fresh URL
— one attempt per (identifier, URL) pair, per `useApprovedTakes.js:94-98`. A second failure shows
the existing message and stops.

**Verified: a signed URL can never enter stored data.** All three backend sites compute `audio_url`
inside a read, and no save path carries it — `episodeEditApi.js` mentions `audio_url` only in a
comment, and `editorModel.js:112` builds a client-side view model that is never posted back. This
was the one risk that could have turned a 15-minute credential into persistent corruption, and it
is absent by construction.

### 6. Every frontend consumer of a Voice Studio audio URL

**12 production sites consume one. 8 need changes. The difference matters and the plan did not
state it.**

| Consumer | Needs a change? | Why |
|---|---|---|
| `VoiceStudio/LineDetail.jsx:97` | **no** | calls `audition.play(take.id, take.audio_url)` — the shared hook owns failure |
| `VoiceStudio/BeatReview.jsx:174` | **no** | same hook |
| `VoiceStudio/DialogueLibrary.jsx:317` | **no** | same hook |
| `lib/previewPlan.js:146` | **no** | pure mapper |
| `lib/teleprompterVoiceStudio.js:52,58` | **no** | pure mapper |
| `lib/editorModel.js:112` | **no** | pure mapper |
| `VoiceStudio/useAudition.js` | **yes** (#6) | owns the element |
| `pages/VoiceStudio.jsx` | **yes** (#7) | owns `voiceStudioApi.view` |
| `EpisodeEditor/usePreviewPlayback.js` | **yes** (#8) | owns the element |
| `pages/EpisodeEditor.jsx:140-141` | **yes** (#9) | owns `reloadAll` |
| `Teleprompter/TeleprompterReader.jsx:755` | **yes** (#10) | owns a legacy fetch |
| `Episodes/EpisodeScriptTab.jsx:1501` | **yes** (#11) | owns the second legacy fetch |
| `Teleprompter/VoiceRecord.jsx:122` | **yes** (#12) | native `<audio>`, no error handler |
| `hooks/useLineVoice.js` | optional (#13) | position only |

The four mappers and three VoiceStudio buttons need nothing because failure is handled where the
element and the fetch live. **That is the right boundary** — wiring refresh into a mapper would
duplicate the mechanism. Recorded so "every consumer" is not mistaken for "every file edited".

### 7. Preserving production behaviour, and not exposing private media

**Production behaviour is preserved, for a structural reason: a presigned GET works on a public
bucket too.** Production media is unsigned-readable today (the `NotResource` change is
unimplemented), and signing a request against a bucket that would have allowed it anyway returns
the same bytes. So this change can ship to production before any bucket-policy change, and in
either order. **`publicUrl` stays, untouched**, for the raw-clip and thumbnail paths that still use
it.

Two honest costs:

- **Browser and CDN caching is defeated** for audio, because the query string varies per request.
  For takes of at most 10 minutes, fetched a handful of times in a session, this is negligible —
  but it is a real change and not zero.
- **A signed URL is a bearer credential in a URL.** It belongs in no log, no error message and no
  analytics event. Plan file #6 already drops it from a log (`useAudition.js:39`); §9 extends that
  to a rule for the whole change.

**No new exposure of private media.** Authorization is unchanged (§8), the expiry is short, the
URL is single-object, and no listing is granted — D1's A8 proved `s3:ListBucket` is denied, so a
leaked URL exposes exactly one take and only until it expires.

### 8. Authorization, expiry, errors, backward compatibility

**Authorization is unchanged, and that is the point.** Signing happens *inside* handlers that
already enforce `requireAuth` (and `authorize(['ADMIN'])` where they did). A presigned URL is
minted only after the existing check passes, so the check is not relocated, weakened or duplicated.
**No route's middleware changes anywhere in this plan** — worth stating plainly, because "signed
URLs" can sound like a new authorization mechanism and this is not one.

**Expiry.** `readLink` uses 10 minutes. I recommend **15 minutes** for playback, because a single
take can be 10 minutes long (`MAX_SECONDS = 600`) and a URL that expires mid-playback of a legal
take would be a self-inflicted refresh. 15 covers any take plus seeking, and the one-retry
mechanism makes the exact number non-critical. `readLink` is left at 10 — it serves ffprobe, not a
listener.

**Error handling.** The limitation already recorded stands and is worth restating as a design
constraint, not a defect: an HTML `<audio>` `error` event **does not expose the HTTP status**, so
expired (403), unauthorized (403), missing (404) and network failure are one event. All four
consume the single retry and then surface the existing message. A `HEAD` probe would distinguish
them; I continue to recommend against it, since it is a second request path existing to improve a
message.

**Backward compatibility: total, and now measured.** No migration, no backfill, no NULL branch
(§4). `publicUrl` is untouched. The `script_voice_clips.url` column keeps being written, so no
constraint is violated and a rollback of the application change leaves every row still valid. **The
change is revertible by reverting code alone** — there is no data state to unwind.

### 9. The smallest implementation that reuses existing abstractions

**Three refinements to the filed plan. Net effect: one defect removed, no file added.**

**R-A — file #5 must keep writing `url`.** `script_voice_clips.url` is `NOT NULL`. So
`scriptVoiceClipRoutes.js:106` keeps `url` in the INSERT exactly as it is, and the change is
confined to **what is returned**: `scriptVoiceClipsService` adds `s3_key` to `COLUMNS`, computes a
signed `url` in `shape()`, and drops both the stored `url` and `s3_key` from the response. The
stored column becomes unused rather than removed. Dropping its NOT NULL is a migration, is not
needed, and is **not proposed**.

**R-B — add `signedUrl` to `rawClipMedia.js`, and leave `readLink` alone.** Two lines beside
`publicUrl` (`:65`), reusing `getS3()` and `requireAssetBucket()`:

```js
const signedUrl = (key, expiresIn = 15 * 60) =>
  getSignedUrl(getS3(), new GetObjectCommand({ Bucket: requireAssetBucket(), Key: key }), { expiresIn });
```

Importing `readLink` from `rawClipMultipart` instead would add **zero** lines, and I considered it
— but it points the voice path at a multipart-upload module and inherits a 10-minute expiry chosen
for ffprobe. `rawClipMedia` already owns `publicUrl`, `getS3` and the bucket resolver, and the
`defaultMedia()` seam (`voiceStudioService.js:93-110`) makes it injectable in tests. **The
duplication is real and I am stating it**: two signing helpers will exist. Collapsing `readLink`
onto `signedUrl` touches the raw-clip pipeline and belongs in a separate, optional cleanup.

**R-C — stop emitting `s3_key` at `:924`.** One line, in a file already in scope, closing the
inconsistency in §3.

**Also adopt as a rule:** no signed URL in any log, message or analytics payload. Plan file #6
covers the one existing instance.

**Final count: 13 source files and 1 test — unchanged.** The work shrinks rather than grows,
because the migration and backfill the plan left open turn out to be unnecessary.

### 10. Tests

Existing: `tests/integration/voiceStudio.integration.test.js` — `:883` and `:913` break (they
assert the unsigned URL shape), `:809` passes, `:952` unaffected. Four new cases, using the
`setMedia()` seam so none of them touches S3:

| Case | Asserts |
|---|---|
| **Successful delivery** | `listTakes` and `playableApprovals` return an `audio_url` carrying a signature, derived from `s3_key`, and **no `s3_key`** in either payload (covers R-C) |
| **Expired URL** | given a signer returning an expired URL, one refresh per (identifier, URL) pair and **no second attempt** — the loop guard, asserted on call count, not on timing |
| **Unauthorized access** | the handlers still refuse without a token and without ADMIN **before** any signer call — asserted as *signer not called*, so a future refactor cannot sign first and check later |
| **Missing object** | a `null`/absent `s3_key` yields `audio_url: null` and no signer call, and the client surfaces the existing message rather than a broken element |

The unauthorized case is the one worth having: it fails if signing ever moves ahead of the
authorization check, which is the single way this change could expose private media.

### Risk assessment

| Risk | Severity | Status |
|---|---|---|
| Plan file #5 violates `NOT NULL` | **was high** | **removed** by R-A before any code was written |
| A signed URL persisted into stored data | high if present | **absent** — verified, no save path carries `audio_url` |
| Authorization bypassed by signing before checking | high | guarded by the "signer not called" test |
| Signed URL leaked via a log | medium | one known site, already in scope; adopted as a rule |
| Caching defeated for audio | low | accepted and stated |
| Two signing helpers coexist | low | stated; cleanup optional and separate |
| Production behaviour changes | **none** | a presigned GET works on a public bucket too |

### Acceptance criteria

| # | Criterion |
|---|---|
| S1 | Voice Studio, Episode Editor and Teleprompter all play a take from the private sandbox — **A4** |
| S2 | No payload from any voice endpoint contains `s3_key` |
| S3 | An expired URL triggers exactly one refresh per (identifier, URL); a second failure stops |
| S4 | Identity, association, approval state and selection survive a refresh — structurally, every refresh path is a GET |
| S5 | `publicUrl` is unchanged and the raw-clip and thumbnail paths behave as before |
| S6 | No migration ran and no row changed — `script_voice_clips.url` still populated on new rows |
| S7 | Reverting the application change restores current behaviour with no data step |
| S8 | No signed URL appears in any log or error message |

### The synthetic fixture procedure — prepared, not executed

**Through the application's own API only. No raw INSERT, no invented shortcut**, per Evoni's
standing instruction. Nothing below is authorized yet.

| # | Step | Mechanism | Stop condition |
|---|---|---|---|
| F1 | create a development episode | existing episode-create route, signed in as ADMIN at `https://dev.primepisodes.com` | creation refused |
| F2 | attach a script with at least one line in **beats 1-14** | `POST /:episodeId/scripts` (`episodes.js:1010`) — the beat range is enforced at `voiceStudioService.js:496` | no line appears in Voice Studio |
| F3 | generate a synthetic WAV **on Evoni's machine**, not on the box | any local tool; a plain tone, no voice, no personal content | — |
| F4 | upload it through the existing **Upload** button | `LineDetail.jsx:228-230`, `kind: 'uploaded'` — a first-class feature, not a test seam | 503 (bucket unset) or `AccessDenied` ⇒ stop, D1 regressed |
| F5 | approve through the normal ADMIN flow | unchanged approval path | — |
| F6 | record the episode id in the register | makes the whole fixture set addressable by one key prefix for retention | — |

**Notes.** The object lands at `episodes/<episodeId>/voice/sources/<sha256>.wav` in the sandbox,
and because the key is the content hash, re-uploading the same file is idempotent — F4 can be
repeated safely. The episode exists **only in the dev box's local Postgres**; production is not
touched, and a dev-data refresh will erase it, which is the correct lifetime for a fixture. **F1-F5
are mutations of dev data and need separate authorization.** A4 will still fail at F5 until signed
delivery ships — the fixture is what makes A1, A2, A3, A5 and A7 testable.

### Standing

**Review complete, nothing implemented.** The plan is sound in shape, had one runtime defect, and
needs no migration. **13 source files, 1 test, three refinements (R-A, R-B, R-C).** The sandbox is
still private; no IAM, S3 or configuration change was made. D1 closed. D2 closed. VP9 alpha
verified. Production untouched. Phase 1C **NO-GO**.

---

## D5b DESIGN POINTS RESOLVED + FINAL IMPLEMENTATION PLAN (read-only; nothing written yet)

Filed 2026-12-06 at `55b3ff47b`, on Evoni's conditional approval. **Read-only.** No code written,
nothing deployed, no AWS change, no fixture records. Phase 1C **NO-GO**.

### Headline: one of my own recommendations is withdrawn

**R-C is wrong and is withdrawn.** I proposed stopping `playableApprovals` from emitting `s3_key`,
calling the asymmetry with `listTakes` an inconsistency to fix. Evoni's point 5 asked me to confirm
no legitimate consumer breaks. **One does:**

```
frontend/src/lib/editTimeline.js:46
 * source_asset_id, s3_key } } (every playable approval, and each
frontend/src/lib/editTimeline.js:395
   beat: item.line_beat, line_index: item.line_index,
   source_asset_id: take.source_asset_id || null, s3_key: take.s3_key || null,
```

`s3_key` goes into a **cut event** — the render manifest that records which stored object each
dialogue cut comes from. Removing it would emit `s3_key: null` into every dialogue cut.

**The asymmetry is deliberate and load-bearing, not an oversight:** `listTakes` feeds the Voice
Studio UI, which needs no key and correctly strips it; `playableApprovals` feeds the editor and the
timeline, which do. Had R-C shipped it would have broken the render manifest silently — a `null`
where a key belongs, with no error. This is exactly what point 5 was for.

**Consequence for acceptance:** criterion S2 as I wrote it ("no payload from any voice endpoint
contains `s3_key`") is **wrong and replaced** (§S2 below).

### 1. Can `readLink`'s signing be reused without changing raw-clip behaviour? **Yes — verified**

```
src/services/rawClipMultipart.js:42   const media = require('./rawClipMedia');
src/services/rawClipMultipart.js:186  const readLink = (key) => getSignedUrl(media.getS3(),
    new GetObjectCommand({ Bucket: requireAssetBucket(), Key: key }), { expiresIn: 10 * 60 });
```

Four facts make the reuse safe:

1. **No new dependency and no import cycle.** `rawClipMultipart` **already** imports
   `rawClipMedia` (`:42`). The shared helper's home is a module it already depends on, so the
   dependency direction is unchanged.
2. **The parameters are already identical** to what a shared helper takes: the same client
   (`media.getS3()`), the same bucket resolver (`requireAssetBucket()`), the same command. Nothing
   about `readLink` is raw-clip-specific **except its 10-minute expiry**, which the delegation
   passes explicitly.
3. **One caller.** `readLink` is consumed at `rawClipRoutes.js:288` and nowhere else, so the
   behaviour surface to preserve is one call site.
4. **It is not FFmpeg or green-screen code.** `readLink` mints a link; `rawClipMedia`'s spawn
   logic, `chromakeyArgs` and the VP9 path are untouched. Evoni's "no changes to the existing
   FFmpeg or green-screen pipeline" is not engaged.

**Determination: safe, provided the delegation passes `10 * 60` explicitly** so the raw-clip expiry
is unchanged by the voice path's choice of 15 minutes. That is the whole behavioural risk, and it
is a visible argument in one line.

### 2. Avoiding two signing implementations — **adopted**

`signedUrl` goes in `rawClipMedia.js` beside `publicUrl` (`:65`), and `readLink` becomes a
delegation. **One implementation, two callers with different expiries.** This adds
`src/services/rawClipMultipart.js` to the change list — **14 source files, up from 13** — and I am
flagging it as a delta rather than absorbing it quietly, because it edits a raw-clip module on
Evoni's "preserve the existing architecture" list.

The alternative I rejected: leave `readLink` alone and accept two helpers. It is one file smaller
but leaves exactly the duplication point 2 asks to avoid.

### 3. Does every signing route enforce ADMIN and record-level access **before** signing? **Yes**

| Surface | Route authorization | Record-level check before any row is read |
|---|---|---|
| `playableApprovals` | `voiceStudioRoutes.js:106` `...admin` | → `summary()` (`:868`) → **`await episodeState(sequelize, episodeId, t)`** at `:871`, before the approvals SELECT |
| `listTakes` | `voiceStudioRoutes.js:108` `...admin` | **`await episodeState(sequelize, episodeId, t)`** at `:1001`, first statement |
| `loadEdit` | `episodeEditRoutes.js:83` `...admin` | **`await episodeRow(sequelize, episodeId, t)`** at `episodeEditService.js:514`, first statement |
| script voice clips | `scriptVoiceClipRoutes.js:80` `requireAuth, authorize(['ADMIN'])` | `findEpisode` / `checkMayRecord` on the write path; the list is episode-scoped by its route parameter |

`voiceStudioRoutes.js:50` — `const admin = [requireAuth, authorize(['ADMIN'])];`

**Already satisfied; no middleware changes anywhere in this plan.** The signer is called inside a
`.map()` over rows that an episode-scoped query returned, which is strictly after both checks. The
test in §Testing asserts *the signer was not called* on an unauthorized request, so a future
refactor cannot reorder this.

### 4. Keeping signed URLs out of writes, logs, analytics, error reports — **three of four already hold**

- **Database writes: satisfied by construction, and it stays that way.** The stored
  `script_voice_clips.url` is written at `scriptVoiceClipRoutes.js:106` from
  `media.uploadFile(...)`, which returns **`publicUrl`** (`rawClipMedia.js:151`) — an **unsigned**
  URL. The column keeps its NOT NULL value, that value is never a credential, and the signed URL is
  computed only on read. Nothing in the plan touches an INSERT.
- **Analytics and error reports: satisfied by absence.** No third-party SDK is wired into the
  frontend — searched for Sentry, Datadog, Mixpanel, Amplitude and PostHog: no match. The hits for
  "analytics" are in-app features (`DecisionAnalyticsDashboard`, `societySummary`). **The plan adds
  none.**
- **Logs: one real site, and it is in scope.**
  ```
  frontend/src/components/VoiceStudio/useAudition.js:39
    a.onerror = () => { console.error('[useAudition] audio failed to load:', url); … };
  ```
  Dropping `url` from that message is plan file #6's first change.
- **Adopted as a rule for the change:** no signed URL in any `console.*`, thrown message, or
  response field other than the playback field itself.

### 5. Does removing `s3_key` break a consumer? **Yes — see the headline. R-C withdrawn.**

### 6. Expiry behaviour, precisely

A URL is minted when the **list** is fetched, so its 15 minutes run from the fetch, not from the
press of play. Four cases:

| Case | What happens |
|---|---|
| **Immediate playback** | plays; expiry never reached |
| **Delayed playback** — page open past the expiry, then play | the request 403s, `<audio>` raises `error`, the owning component re-fetches its list (a **GET**), the player receives a fresh URL and plays. One attempt |
| **Paused playback, resumed after expiry** | **two sub-cases, and both are correct.** If the remainder is already buffered, the browser resumes from the buffer with no request and nothing expires. If it seeks or needs unbuffered bytes, that request 403s and the delayed-playback path above runs |
| **Retry** | **one refresh per (identifier, URL) pair** — the `retriedRef`/`failedUrlRef` discipline at `useApprovedTakes.js:94-98`, with the identifier recorded *before* the refresh is issued, so no loop is possible. A second failure of the same identifier shows the existing message and stops |

**Position** is read in the error handler and restored after the fresh URL loads, where the hook
owns the element (`useAudition`, `usePreviewPlayback`). For `VoiceRecord.jsx:122` — a
browser-controlled `<audio controls>` — the position can be read the same way but the element
reloads visibly; that case is "where feasible" and may not be.

**The limitation, restated because it bounds all of the above:** an `<audio>` `error` event does
not expose the HTTP status, so expired (403), revoked (403), missing (404) and network failure are
one event. All four consume the single retry and then surface the existing message. A `HEAD` probe
would distinguish them and I continue to recommend against it.

### 7. No signing for assets the caller may not access — **satisfied, and it costs nothing**

Signing happens inside a `.map()` over rows returned by an **episode-scoped** query, strictly after
the §3 checks. No row outside the caller's authorized episode is ever passed to the signer.

On whether list-wide signing is wasteful: **`getSignedUrl` is a local SigV4 computation — no AWS
API call.** The client is created once (`rawClipMedia.js:60`, memoized by `getS3()`), so signing 50
takes costs 50 HMACs and no network. Signing lazily per play would need a new endpoint, i.e. new
delivery machinery. **Per-row signing is both correct and cheap**, measured rather than assumed.

### 8. Production behaviour and rollback

**Preserved structurally: a presigned GET works against a public bucket too.** Production media is
unsigned-readable today, and signing a request a bucket would have allowed anyway returns the same
bytes. So this ships safely before, after, or without any bucket-policy change. `publicUrl` stays,
untouched, for the raw-clip and thumbnail paths.

**Rollback: revert the code. There is no data step** — no migration, no backfill, no column added,
no row changed, and the one stored URL column keeps the unsigned value it has always had. Reverting
restores byte-identical behaviour.

### Final change list — 14 source files, 1 test file

**Backend (6):**

| # | File | Change |
|---|---|---|
| 1 | `src/services/rawClipMedia.js` | add `signedUrl(key, expiresIn = 15*60)` beside `publicUrl` (`:65`), reusing `getS3()` and `requireAssetBucket()`; import `getSignedUrl`. **`publicUrl` untouched** |
| 2 | **`src/services/rawClipMultipart.js`** | **NEW IN SCOPE** — `readLink` delegates to `media.signedUrl(key, 10 * 60)`, preserving its expiry exactly. One implementation |
| 3 | `src/services/voiceStudioService.js` | `defaultMedia().url` (`:107`) returns `media.signedUrl(key)`; `sourceUrl` (`:998`) and its two callers `:924`, `:1013` become `await`. **`s3_key` still emitted at `:924`** (R-C withdrawn) |
| 4 | `src/services/episodeEditService.js` | `:518-519` sign instead of `publicUrl`; `loadEditIn`'s map awaits |
| 5 | `src/services/scriptVoiceClipsService.js` | `s3_key` into `COLUMNS` (`:36-37`); `shape()` computes a signed `url` from it and drops `s3_key` from the response; `listClips` and `saveClip` await |
| 6 | `src/routes/scriptVoiceClipRoutes.js` | **no change** — `:106` keeps persisting `url` (NOT NULL) and `s3_key`. Listed to record that the plan's original file #5 change is **cancelled** |

**Frontend (8):** unchanged from `55b3ff47b` — `useAudition.js` (drop the URL from the log; accept
`onFailed`), `VoiceStudio.jsx`, `usePreviewPlayback.js`, `EpisodeEditor.jsx`,
`TeleprompterReader.jsx`, `EpisodeScriptTab.jsx`, `VoiceRecord.jsx`, `useLineVoice.js` (optional).

**Tests (1 file + new cases):** `tests/integration/voiceStudio.integration.test.js` — `:883`,
`:913` updated for the signed shape; `:809` and `:952` unaffected.

**Note on async.** Signing is synchronous in effect but `getSignedUrl` returns a promise, so three
read paths gain an `await` in a `.map()`. That is the only structural change to existing code, and
it is why the test file's two assertions move.

### Testing — Evoni's eight requirements, all through `setMedia()`; **no test contacts S3**

| # | Requirement | Test |
|---|---|---|
| T1 | successful authorized signing | injected signer returns a marked URL; `listTakes` and `playableApprovals` return it as `audio_url`, derived from `s3_key` |
| T2 | unauthorized never invokes the signer | request without a token, and as non-ADMIN: refused, and **`signer.callCount === 0`** |
| T3 | missing media → controlled error | absent/`null` `s3_key` yields `audio_url: null`, no signer call, existing message in the UI |
| T4 | expired URL recovered by a fresh authorized request | first signer call returns an expired URL, second a valid one; exactly **one** refresh per (identifier, URL); third failure stops |
| **T5** | **database constraints remain satisfied** | a clip upload still writes non-null `url` **and** `s3_key`; asserted against the insert, so a later "cleanup" cannot drop the column and violate NOT NULL |
| **T6** | **no signed URL persisted** | the value written to `url` equals `publicUrl(key)` and contains **no** `X-Amz-Signature` |
| T7 | existing production delivery compatible | `publicUrl` returns byte-identical output; the raw-clip path still gets a 10-minute link (asserts the §1 delegation) |
| T8 | existing Voice Studio UI preserved | `VoiceStudio.test.jsx` and `Teleprompter.voiceStudio.test.jsx` pass with signed fixtures; **`editTimeline` still receives `s3_key`** (guards the R-C withdrawal) |

T5, T6 and T8's second half are new, and each exists because a specific requirement of Evoni's
turned out to be load-bearing rather than already true.

### Revised acceptance criteria

S1, S3-S8 stand as filed. **S2 is replaced:** *"`listTakes` emits no `s3_key`; `playableApprovals`
continues to emit it, and `editTimeline` cut events still carry a non-null key."*

### Standing

**All eight design points resolved; one of my own recommendations withdrawn on the evidence.** Two
deltas against what Evoni approved: **14 source files, not 13** (the `rawClipMultipart` delegation
her points 1-2 ask for), and **R-C cancelled** (her point 5). Nothing written. No deploy, no merge,
no restart, no AWS change, no fixture records. D1 closed, D2 closed, VP9 alpha verified. Production
untouched. Phase 1C **NO-GO**.

---

## D5b signed delivery — implemented on the branch, local tests only (2026-12-06)

Authorized: *"Proceed with implementation on the development branch and run local tests only."*
Nothing deployed, merged, restarted; no AWS or S3 change; no fixture records; no migration.

### What changed — 14 files, plus 6 test files

**Backend (5)**

| File | Change |
|---|---|
| `src/services/rawClipMedia.js` | `signedUrl(key, expiresIn = SIGNED_URL_SECONDS)` — the one signer; `SIGNED_URL_SECONDS = 15 * 60`; both exported |
| `src/services/rawClipMultipart.js` | `readLink` delegates: `media.signedUrl(key, 10 * 60)`. Its own `getSignedUrl` import and the now-unused `GetObjectCommand` removed, so there is exactly one signing implementation |
| `src/services/voiceStudioService.js` | the `defaultMedia()` seam's `url` is `media.signedUrl`; `sourceUrl` falls back to the same; `playableApprovals` and `listTakes` await per row |
| `src/services/episodeEditService.js` | takes signed **through the service's own `setMedia` seam** (a new `url` in `defaultMedia()`), not by requiring `rawClipMedia` inline |
| `src/services/scriptVoiceClipsService.js` | `s3_key` added to `COLUMNS`; `shape` is async, drops `s3_key`, and returns a signed `url` |

`src/routes/scriptVoiceClipRoutes.js` is **deliberately untouched**: it still writes
`s3_key` *and* the unsigned `url`, which migration `20261020120000:76` declares `TEXT NOT NULL`.

**Frontend (6)** — `useAudition.js` (resolver + bounded refresh + resume at position),
`VoiceStudio.jsx` (`refreshTakeUrl` through `voiceStudioApi.view`), `usePreviewPlayback.js`
(`onFailed` option), `EpisodeEditor.jsx` (`onFailed: reloadAll`), `VoiceRecord.jsx` (an
`onError` on the saved-clip player, with its own failure line), `TeleprompterReader.jsx` +
`EpisodeScriptTab.jsx` (each wires the panel's `onFailed` to its own `voiceClipsApi.list`).
The studio refresh edge at `TeleprompterReader.jsx:755` is unchanged.

### Correction to the approved plan: the bound was not actually bounded

The filed plan bounded refreshes to **one per (identifier, URL) pair**. That is not a bound.
Every read signs a *new* URL, so a missing or forbidden object produces a different pair each
time and the page would re-read for ever — exactly what *"do not retry indefinitely when the
object is missing or access is denied"* forbids. Every refresh site now carries **both** the
pair set and a per-identifier cap of **two**, each recorded *before* the resolver is called.
Two, not one, so a link that expires twice in a long session still recovers.

This is a departure from what was approved, in the direction the requirement asked for.
It is in `useAudition.js`, `usePreviewPlayback.js`, `TeleprompterReader.jsx`, `VoiceRecord.jsx`.

### A behaviour change the plan did not name

`publicUrl` returned a string with no bucket configured (`https://null.s3…`). `signedUrl`
calls `requireAssetBucket()`, which **throws 503**. So on a server with no bucket set, reading
Voice Studio takes now fails loudly instead of returning dead URLs. Correct, but it is a change:
it surfaced as three suites failing, whose media stubs had no `url`. Those stubs now have one.

### Raw results

```
migrations project (4 suites):                      49 passed, 49 total
affected default suites + unit (12 suites):        122 passed, 122 total
frontend vitest (whole suite):            8684 passed, 1063 files
frontend production build:                           built in 17.73s
node scripts/validate-routes.js                      exit 0 (1602 handlers, 14 warnings)
bash scripts/lint-silent-catches.sh                  exit 0 (no new silent handlers)
bash scripts/audit-cost-exposure.sh                  exit 0
node scripts/check-root-junk.js                      exit 0
check-schema-agreement (step 1)   131 entries, 0 new, 5 no longer occur   exit 0
check-schema-agreement (step 2)    85 entries, 0 new, 0 no longer occur   exit 0
npx eslint <11 changed backend/test files>           no output, exit 0
```

Postgres was not available at the start: no docker daemon, but a local PG 16 cluster existed
and was started (`pg_ctlcluster 16 main start`), `episode_metadata_test` migrated forward three
migrations, and `episode_metadata_test_migrations` provisioned with `npm run test:migrations:setup`.
So `npm test` is **not** NOT RUN here: the suites that touch this diff ran for real.

**Frontend ESLint could not run** — it resolves the root `.eslintrc.js` (Node env, no JSX) and
reports `Parsing error: Unexpected token <` on every `.jsx`, including files this diff never
touched (control: `src/pages/WriteMode.jsx`, same error). `frontend/.eslintrc.cjs` is empty.
Pre-existing, not caused by this change, and not fixed here. The gates that did run on the
frontend are the full vitest suite and the production build.

### The eight required tests

| # | Where | Result |
|---|---|---|
| T1 authorized signing | `voiceSignedDelivery` (upload + list), `voiceStudio` (view, playable) | pass |
| T2 unauthorized never signs | `voiceSignedDelivery`: 401 signed-out and 403 non-ADMIN, each with `signedUrl` **not called** | pass |
| T3 missing media | `voiceSignedDelivery`: an empty list signs nothing; `null` key yields `null` | pass |
| T4 expiry recovered, bounded | `useAudition.test.js` (7 tests), `usePreviewPlayback.test.js` (2 new) | pass |
| **T5 constraints hold** | `voiceSignedDelivery`: the row keeps non-null `url` **and** `s3_key` | pass |
| **T6 nothing signed persisted** | the stored `url` equals `publicUrl(key)` and contains no signature parameter | pass |
| T7 production delivery + 10 minutes | `signedDelivery.test.js`: `readLink` → `expiresIn: 600`; Voice Studio → `900` | pass |
| **T8 `editTimeline` still gets `s3_key`** | `voiceStudio`: `playable.takes[0].s3_key` asserted present (R-C withdrawal guarded) | pass |

Plus: a signed link is never logged (asserted in `useAudition.test.js`), and the resolver is
called at most twice however many distinct URLs fail.

### Standing

Implementation complete on `claude/voice-identity-phase1-release-readiness`, local tests green.
One departure (the per-identifier cap) and one unnamed behaviour change (503 with no bucket),
both above. Not deployed, not merged, no PR. D1 closed, D2 closed, VP9 alpha verified.
Production untouched. Phase 1C **NO-GO**.

---

## D5b implementation review (2026-12-06) — two defects found in my own commit

Asked to verify `44d28ac6f` before a deployment recommendation. Two of the four verification
areas turned up defects in what I had already reported as complete. Both are fixed here; one
of them is a behaviour I had asserted and not measured.

### 1. Playback and the missing-bucket path — the controlled error is NOT controlled

`requireAssetBucket()` sets `err.status = 503`. Whether that reaches the client depends on the
route's error sender, and **two of the three senders discard it**:

| Path | Sender | Status with no bucket | Intended? |
|---|---|---|---|
| `GET /api/v1/script-voice-clips/:ep` | `scriptVoiceClipRoutes.js:63` — `if (err.status)` | **503**, message names the setting | yes |
| `GET /api/v1/voice-studio/:ep/{studio,playable,takes}` | `voiceStudioRoutes.js:78-82` — only `VoiceStudioError` | **500** "Something went wrong" | **no** |
| `GET /api/v1/episode-edit/:ep` | `episodeEditRoutes.js:66-69` — only its typed error | **500** (same shape) | **no** |

**Blast radius, measured.** `studioView` signs inside `boundTakes` → `listTakes`
(`voiceStudioService.js:1161`), so one unsignable key rejects the promise that also carries the
beats: with no bucket, `/studio` returns **nothing** — no beats, no lines, no approvals. Before
D5b `publicUrl` returned a dead string and the metadata came through. This is a **real widening
of failure**, and it is the answer Evoni's question anticipated.

What is *not* affected, also measured: `/summary`, `/approvals/history`, `GET /episodes/:id`,
and `/studio` for an episode with **no takes** — all 200. Nothing to sign, nothing to fail.

Per the instruction — *"report the exact affected path rather than silently changing
architecture"* — **I changed nothing here.** The tests assert the behaviour **as it actually is**
(500, not 503), with a comment saying so, so the record is honest and a later fix fails the test
loudly. Two options for separate decision, neither taken:

- **(a) one line per sender** — `if (err.status) return res.status(err.status)…` in
  `voiceStudioRoutes.sendError` and `episodeEditRoutes`. Makes the error controlled. Does not
  narrow the blast radius.
- **(b) fail soft per row** — `audio_url: null` when signing fails, so the beats survive. Narrows
  the blast radius but hides misconfiguration, which is why I did not choose it unasked.

No signed link and no `s3_key` appears in any error body (asserted), and none reaches
`console.log`/`console.error` on the success path (asserted with both spied).

### 2. Refresh bound — the per-id counter was permanent, which is itself a defect

Six situations required. Five behaved. The sixth **failed**:

> *a stale counter does not silence a take that has since played*
> `expected "spy" to be called 1 times, but got 0 times`

A take that failed twice had its budget spent **for the life of the page**. It would then play
perfectly from a fresh URL, and when *that* link expired an hour later it was silenced with no
attempt to recover — exactly the "stale counters prevent legitimate later playback" case.

**Fixed, by restoring the budget only on proof the object is readable.** A take that plays
*through* (`onended`, or reaching the out point) gets its budget back. A take that dies part-way
never refills, so a failure run still terminates — both halves of the requirement hold at once.

| Site | Budget restored when | Covered by |
|---|---|---|
| `useAudition.js` | the take plays to its end or its out point | `useAudition.test.js` (11 tests) |
| `usePreviewPlayback.js` | the producer presses **Play** again (nothing else calls it, so no loop) | `usePreviewPlayback.test.js` (8 tests) |
| `VoiceRecord.jsx` | the clip's `<audio>` fires `onEnded` | **not test-covered** — same pattern, no harness |
| `TeleprompterReader.jsx` | `lineVoice.ended && !lineVoice.failed` | **not test-covered** — same pattern, no harness |

The six situations, all now passing: missing object (bounded at 2, no loop); expired URL
(recovered, resumes at position); fresh URL that succeeds; **another take** (own budget — a
capped take does not silence the rest); **deliberate retry of the same URL** (not re-asked, by
the pair bound — says so at once); **unmount and reopen** (new refs, budget restored).
No new playback service and no new endpoint.

### 3. Validation and environment integrity

**The authoritative frontend lint gate does not exist.** CI's `ESLint` job
(`.github/workflows/validate.yml:62-78`) runs `npm run lint` = `eslint src/ tests/` — **backend
only**. `frontend-tests` (`:269-286`) runs `npx vitest run` and nothing else. So the frontend's
gates are **Vitest and the build**, both of which pass.

**The JSX error is pre-existing and has a cause.** `frontend/.eslintrc.cjs` is **0 bytes**.
eslintrc precedence puts `.cjs` ahead of `.eslintrc.json`, so the real frontend config — which
enables JSX and the browser env — is never read; the empty one declares no `root`, so resolution
walks up to the repo-root Node config. Hence `Parsing error: Unexpected token <` on every `.jsx`,
including files this diff never touched. **Pre-existing, not a CI gate, not fixed here** (deleting
a committed file is outside the approved scope).

**So I ran the frontend lint properly**, with `--no-eslintrc -c .eslintrc.json`, against the
**same files at `facbde012`** as a control, and compared per (file, rule):

```
base total 458 | head total 459
+1  src/components/Teleprompter/VoiceRecord.jsx  react/prop-types
```

One attributable finding: the new `onFailed` prop is not in `propTypes` — in a file that declares
**no** `propTypes` at all (26 such findings pre-exist in it). Not fixed: adding a block there is
out of scope and would change 27 findings. An earlier run also flagged
`useAudition.js react-hooks/refs` — *"Cannot access refs during render"* — a **real** violation I
introduced by assigning `playRef.current` during render. **Fixed** (assigned in a `useEffect`);
the count above is after the fix.

**Database integrity.** Two databases were written to, both local and disposable:
`episode_metadata_test` (migrated forward 3: `20261130120000`, `20261204120000`,
`20261205120000`) and `episode_metadata_test_migrations` (created by
`npm run test:migrations:setup`). The cluster is `listen_addresses=localhost`, port 5432, and
`pg_stat_activity` shows **only local** connections. Non-test databases on it: `postgres` and one
stale `scene_idx_audit_k4q9` from an earlier session — **neither touched**. `.env` contributed
**zero** variables (`[dotenv] injecting env (0) from .env` on every run), so no `DATABASE_URL` or
`DB_*` was ever in scope, and every suite self-skips unless `DATABASE_URL` contains
`episode_metadata_test` *and* refuses any host containing `amazonaws.com`
(`voiceStudio.integration.test.js:43`). **No development or production database was modified.**
The network guard's final report: `attempts: {total: 0, hosts: []}`. An earlier multi-suite run
logged one attempt to `198.51.100.9` — RFC 5737 documentation space, a deliberately unroutable
test fixture, not an AWS endpoint, and the guard was in report-only mode.

**One disclosure:** I set a password on the **local container's** `postgres` role
(`ALTER ROLE postgres PASSWORD …`) so Jest could connect over TCP. It affects this ephemeral
container's cluster only — not RDS, not any credential in the environment secrets.

**Scope.** Approved: 5 backend + 8 frontend source files. Changed: **5 backend + 7 frontend = 12**.
Two approved files deliberately untouched, both reported: `hooks/useLineVoice.js` (#13, marked
*optional* — unnecessary, because its effect already keys on `url`, so a refreshed link rebuilds
the element and `setFailedKey` clears the failure by itself) and `src/routes/scriptVoiceClipRoutes.js`
(must keep writing the `NOT NULL` column). Nothing outside the approved list was changed, except
that `episodeEditService.js` signs through **its own `setMedia` seam** rather than an inline
`require` — a deviation already filed, and the reason tests never sign for real.

### 4. Delivery

**Changed files — 12 source, 7 test, 1 register**

```
src/services/rawClipMedia.js              signedUrl + SIGNED_URL_SECONDS (15 min), exported
src/services/rawClipMultipart.js          readLink delegates, keeps 10 min; duplicate signer removed
src/services/voiceStudioService.js        seam signs; playableApprovals/listTakes await
src/services/episodeEditService.js        signs through its own setMedia seam
src/services/scriptVoiceClipsService.js   s3_key in COLUMNS; async shape, signed url, key dropped
frontend .../VoiceStudio/useAudition.js   resolver, bounded refresh, budget restore, ref in effect
frontend .../pages/VoiceStudio.jsx        refreshTakeUrl via voiceStudioApi.view
frontend .../EpisodeEditor/usePreviewPlayback.js  onFailed option, bound, restore on Play
frontend .../pages/EpisodeEditor.jsx      onFailed: reloadAll
frontend .../Teleprompter/VoiceRecord.jsx onError + onEnded, onFailed prop, failure line
frontend .../Teleprompter/TeleprompterReader.jsx  legacy refresh edge + restore (studio edge untouched)
frontend .../Episodes/EpisodeScriptTab.jsx        voice.onFailed via voiceClipsApi.list
tests/unit/services/signedDelivery.test.js            NEW   4 tests (expirations, one signer)
tests/integration/voiceSignedDelivery.integration.test.js NEW 6 tests (T5/T6, 503, authz, logs)
frontend .../useAudition.test.js                      NEW  11 tests (six situations)
frontend .../usePreviewPlayback.test.js               +3 tests
tests/integration/voiceStudio.integration.test.js     +3 blast-radius tests, url stub
tests/integration/{voiceStudioIdentity,scriptVoiceClipsOwnership,episodeEdit}.integration.test.js  stubs gain a signer
```

**Commands and results**

```
jest --selectProjects migrations --runInBand                     52 passed, 4 suites
jest --selectProjects default (12 affected suites)              124 passed, 12 suites
cd frontend && npx vitest run                                  8689 passed, 1063 files
cd frontend && npx vite build                                   built in 16.25s
npx eslint <backend services + all integration + new unit>      exit 0, no output
validate-routes / silent-catches / cost / root-junk             exit 0, 0, 0, 0
schema agreement step 1    131 entries, 0 new, 5 no longer occur       exit 0
schema agreement step 2     85 entries, 0 new, 0 no longer occur       exit 0
frontend eslint, real config, vs facbde012      458 -> 459, +1 react/prop-types
```

**Remaining validation gaps** — stated, not papered over:

1. **No browser acceptance.** Every playback claim is JSDOM with a fake `Audio`. A real expiry
   against a real presigned URL in a real browser is untested.
2. **The signature itself is never computed.** Every test stubs the signer; `expiresIn` is read
   from the stub's arguments, so AWS's own behaviour on an expired link (403) is assumed.
3. **`VoiceRecord` and `TeleprompterReader` budget restore are not test-covered** (no harness).
4. **No test proves `requireAssetBucket` is what throws in production.** The 503 is simulated by
   a stub throwing the same error; the real module-load capture of `ASSET_BUCKET` is unexercised.
5. **PRE-1 still unmeasured** (`command -v ffprobe` on the box) — unchanged, unrelated.

**Rollback.** Nothing is deployed, so rollback is `git` only. The branch is not merged and the
commits touch no migration, no AWS resource and no row:

```bash
git revert --no-commit 44d28ac6f..HEAD && git commit -m "Revert D5b signed delivery [skip-automerge]"
```

Or, to abandon the branch entirely, delete it locally and leave `origin` alone (a remote branch
delete is irreversible and needs Evoni's yes). Had it been deployed, rollback would **also** be
the Deploy workflow's own `.prev` swap — but there is nothing to swap. The one piece of state
outside git is the **dev sandbox bucket** from D1, which this change neither reads nor writes.

### Recommendation

**Not ready for a development-only deployment review — one decision is needed first.**

The code is sound and the gates are green, but the missing-bucket blast radius (§1) is a
behaviour change I introduced and did not measure until asked, and it currently surfaces as a
generic 500 that tells the operator nothing. On a dev box where `S3_PRIMARY_BUCKET` is set, none
of this fires and the change is invisible — so the risk is *configuration*, not code. Still, I
would not recommend review of a release whose failure mode is "the Voice Studio page shows
nothing and the log says *Something went wrong*".

**Recommended before a deployment review:** option **(a)** — the one-line `err.status` mapping in
both senders, so an unconfigured bucket says what is wrong. ~2 lines, 2 tests, no architecture
change. With that, I would recommend the branch for development-only deployment review.

Not deployed, not merged, no PR. PM2 untouched, AWS untouched, no fixture records, no migration,
production untouched. D1 closed, D2 closed, VP9 alpha verified. Phase 1C **NO-GO**.

---

## D5b failure-handling assessment (2026-12-06) — read-only; one proposal for approval

Evoni approved correcting the two route error senders, and asked for a focused assessment of the
smallest way to keep authorized episode metadata when signing fails. **No code was changed for
the metadata issue.** Two authorized items were done: the two missing budget tests, and the
`react/prop-types` question. One earlier statement of mine was wrong and is corrected below.

### Q2. Can `studioView` return beats, lines and approvals independently of signing? — YES

Voice Studio signs in **one** place: `sourceUrl` (`voiceStudioService.js:1005`), reached from
`listTakes:1020` and `playableApprovals:929`. Four signing call sites exist in the whole app:

```
src/services/voiceStudioService.js:1005   sourceUrl  <- the one Voice Studio funnel
src/services/episodeEditService.js:523    loadEditIn
src/services/scriptVoiceClipsService.js:132  shape
src/services/rawClipMultipart.js          readLink (10 min, unrelated path)
```

Nothing about beats, lines, approvals or show characters passes through any of them. The signing
is a per-row decoration applied *after* the rows are read, and it rejects the promise that carries
them only because it is `await`ed inside the same `Promise.all`. So metadata independence needs no
restructuring — only that one `await` stop throwing.

### Q8 first, because it decides everything else: the render manifest does NOT sign

I checked this before proposing anything, because a soft-fail that reached the manifest could make
a **final render silently lose its dialogue** — the worst outcome available here.

`renderManifestService.js:58` calls **`edit.voiceTakesFor`**, the raw row loader — *not*
`loadEditIn`, which is the function that signs. It then builds `voiceSources` from **`k.s3_key`**
(`:86`), and the service requires only `episodeEditService`, `renderManifest`, `overlayImages`
(`:32-34`). **The manifest never signs, never reads `audio_url`, and is structurally unaffected.**
Requirement 8 holds under any of the options below, for a reason stronger than care: the code path
does not exist.

### Q3/Q4. Explicit "media unavailable", without disguise and without breaking contracts

**`audio_url: null` is already a supported value end to end** — I did not have to invent a
representation, and this is why the minimal change is backend-only:

| Consumer | Already does |
|---|---|
| `lib/previewPlan.js:146` | `take?.audio_url ? {url} : { url: null, missing: "The approved take's file is missing" }` |
| `lib/teleprompterVoiceStudio.js:52-54` | `if (!t.audio_url …) notes.set(key, { state: 'missing', text: SILENT.missing })` |
| `lib/editorModel.js:112` | `?.audio_url \|\| null` |
| `pages/EpisodeEditor.jsx:140` | `.filter(([id, k]) => … && k.audio_url)` |
| `useAudition.play` | `if (!url) setError("This take's audio can't be found.")` |

`playableApprovals:929` already emits `null` when a take has no key, so null is in the contract
today. In `listTakes` it is new in practice (`voice_source_assets.s3_key` is `NOT NULL`), but the
type is unchanged and every reader above already branches on it.

**Disguise is the real risk, and null alone would be disguise** — "the file is missing" is not
"this server has no bucket configured". So the proposal adds an **additive** field, emitted **only**
in the failure case, so the success-path payload is byte-identical (which matters: the existing
`/playable` route test asserts `toEqual` on the whole object).

### The proposal — 3 files, ~20 lines, no new endpoint, service or abstraction

**(1) The two senders** (approved). Mirror the precedent already shipping at
`scriptVoiceClipRoutes.js:63`, in `voiceStudioRoutes.sendError` (before `:81`) and
`episodeEditRoutes` (before `:69`):

```js
if (err.status) return res.status(err.status).json({ success: false, error: err.message, ...(err.code ? { code: err.code } : {}) });
```

One caveat I will not hide: this exposes `err.message` for any error that happens to carry a
`.status`, including a 5xx. The precedent sender already behaves this way. If you prefer the
tighter form, the same two lines become `err.status < 500 || err.message === NO_BUCKET_MESSAGE`
for the message and the generic text otherwise. **Say which; I recommend the tighter form.**

**(2) `voiceStudioService.js` — the one funnel.** Replace `sourceUrl` with a version that catches
**only** the measured configuration failure and nothing else:

```js
const { NO_BUCKET_MESSAGE } = require('./assetBucket');
// Signing is a local computation over configuration: the only failure it has
// is "this server has no bucket". That must not take the beats with it, and it
// must not be disguised as a missing file either -- hence the explicit flag and
// the log. Anything else is a programming error and is rethrown untouched.
const isNotConfigured = (err) => err?.status === 503 && err?.message === NO_BUCKET_MESSAGE;
const sign = async (key, report) => {
  const signer = media().url || ((k) => require('./rawClipMedia').signedUrl(k));
  try { return { audio_url: await signer(key) }; } catch (err) {
    if (!isNotConfigured(err)) throw err;
    report(err);
    return { audio_url: null, audio_unavailable: 'BUCKET_NOT_CONFIGURED' };
  }
};
```

`listTakes:1020` and `playableApprovals:929` then spread `...(await sign(key, report))` in place of
`audio_url: await sourceUrl(key)`, where `report` is a per-call closure that `console.error`s **once**
per request, not once per take.

**(3) `episodeEditService.js:523`** — the same two-line treatment at its single call site.

`scriptVoiceClipsService` is deliberately **not** included: that path already answers a correct
**503** naming the setting, and every row it returns *is* media, so there is no metadata to save.

**What this deliberately does NOT catch.** If AWS credentials are absent, `getSignedUrl` rejects
with a credentials error that has no `.status`, so it is **rethrown** and that read still fails
whole. That is requirement 6 honoured over convenience: one measured failure is handled, and a
second, differently-shaped misconfiguration is not silently absorbed on a guess. If you want it
covered, it is one more clause — but I would rather measure it first than widen the catch blind.

**Requirement 5 is structurally satisfied, not just intended.** Authorization is middleware
(`...admin`) and runs before the handler, so the signer is never reached by an unauthorized
request — already asserted by two passing tests. And presigning makes **no AWS call**: S3 evaluates
authorization when the *browser* fetches the URL, not when it is signed. So no authorization
failure can arrive at this catch to be converted into a 200.

**Tests I would add** (for approval, not written):

| # | Test |
|---|---|
| M1 | no bucket: `/studio` is **200**, beats and lines intact, every take `audio_url: null` + `audio_unavailable` |
| M2 | no bucket: `/playable` 200, takes flagged, **`s3_key` still emitted** (R-C/manifest guard) |
| M3 | bucket present: payload **byte-identical** to today (`toEqual`, no extra key) |
| M4 | a non-config error (a thrown `TypeError`) still produces 500 and is **not** flagged |
| M5 | a credentials-shaped error (no `.status`) is rethrown, not absorbed |
| M6 | unauthorized still 401/403 with the signer never called, no `audio_unavailable` anywhere |
| M7 | `renderManifestService` is unchanged with no bucket: manifest built from `s3_key`, hash stable |
| M8 | the senders: a 503 stays 503; a plain error stays 500 with the generic message |

**One optional follow-up, named and excluded:** with the flag present, the pages could say "this
server has no media bucket configured" instead of "the file is missing". That is a frontend change
and not needed for metadata preservation, so it is not in this proposal.

**Verdict: small and localized.** 3 files, one of them a single function, no migration, no new
endpoint, no storage or signing abstraction, no frontend change, manifest untouched. **No
architectural dependency blocks it.**

### The two previously untested budget sites — now tested (authorized)

```
frontend/src/components/Teleprompter/VoiceRecord.budget.test.jsx   NEW  6 tests
frontend/src/pages/Teleprompter.signedRefresh.test.jsx             NEW  3 tests
```

Both are **mutation-checked**, because a test that cannot fail proves nothing. With the restore
removed from each site:

```
VoiceRecord:         → expected "spy" to be called 3 times, but got 2 times
TeleprompterReader:  → expected 3 to be 4
Tests  2 failed | 7 passed (9)
```

Restored: `9 passed (9)`. Each file also covers the cap, the part-way-failure case that must *not*
refill, and that no signed url reaches the log.

### `react/prop-types` — measured, and I recommend leaving it

```
files declaring propTypes:   0
component files:           681
prop-types in package.json: NOT a dependency
```

The repo's convention **is not to use propTypes**; the rule yields 437 findings repo-wide, 26 in
`VoiceRecord.jsx` alone, and **no gate reads it** (CI lints `src/ tests/` only). Every mechanism
available is disproportionate: adding `propTypes` needs a **new dependency** and would make this
the only such file of 681; an inline disable would sit on the destructure line and suppress **20**
pre-existing findings, not my one. The smallest change consistent with the convention is therefore
**none**, and I did not alter any ESLint configuration. Say the word and I will add the dependency
and a `propTypes` block for this one file; I do not recommend it.

### Rollback — my earlier range was WRONG

I filed `git revert --no-commit 44d28ac6f..HEAD`. **That range excludes its left endpoint**, so it
reverts only `4a2329f86` and leaves the entire signed-delivery change in place. A rollback run from
my own instruction would have looked like it worked and done roughly half of nothing.

Correct, and verified:

```bash
git revert --no-commit facbde012..HEAD   # == 44d28ac6f^..HEAD
```

Why that range is safe, and that it covers **only** D5b:

- `git log --oneline facbde012..HEAD` → exactly **two** commits, `44d28ac6f` and `4a2329f86`, both D5b.
- `git diff --name-only origin/main...facbde012` → **no code**, docs only. So the branch's entire
  code delta *is* those two commits; nothing else rides along.
- `git diff --name-only facbde012..HEAD | grep -E "migrations/|\.github/|package.json|ecosystem|\.env"`
  → **NONE**. No migration, no workflow, no dependency, no configuration. Nothing to undo outside git.
- Not deployed and not merged, so there is no `.prev` swap and no running tree to restore.
- The D1 dev sandbox bucket is the only state outside git, and this change neither reads nor writes it.

One caveat on that command: it also reverts this register file. **Revert the code and keep the
register** — `git revert --no-commit facbde012..HEAD && git checkout HEAD -- docs/reads/` — so the
record of why it was rolled back survives the rollback.

### Standing

Read-only on the metadata issue; the proposal above awaits approval. Two budget tests added and
mutation-checked; `prop-types` measured with a recommendation; rollback range corrected. Nothing
deployed, merged, restarted; no AWS change, no fixture records, no migration. D1 closed, D2 closed,
VP9 alpha verified. Production untouched. Phase 1C **NO-GO**.

---

## D5b metadata fix — implemented (Evoni's authorization, 2026-12-07)

Authorized: the two route senders corrected with the tighter message rule; the recognised
`BUCKET_NOT_CONFIGURED` signing failure no longer erases authorized beats, lines, approvals and
take metadata; tests M1–M8. No merge, no deploy, no PM2 restart, no AWS change, no migration, no
fixture records. Phase 1C **NO-GO**.

### What changed (7 files)

| file | change |
|---|---|
| `src/routes/voiceStudioRoutes.js` | `sendError`: a recognised `err.status` (400–599) is preserved; the **message** is passed on only when `status < 500` or it is exactly `NO_BUCKET_MESSAGE`; every other 5xx gets the existing generic line. `err.code` forwarded when present. |
| `src/routes/episodeEditRoutes.js` | the same rule, same shape. |
| `src/services/voiceStudioService.js` | `sourceUrl` replaced by `takeSigner()`, a **per-request** signer; `isNotConfigured` recognises **only** `status === 503 && message === NO_BUCKET_MESSAGE`. Wired at `listTakes` and `playableApprovals`. |
| `src/services/episodeEditService.js` | the same `takeSigner()` beside `loadEditIn`, wired at the one signing site. |
| `tests/integration/voiceStudio.integration.test.js` | M1, M2, M3, M4, M5, M6, M8 replace the three blast-radius tests whose 500/"fail whole" behaviour this change deliberately ends. 47 tests. |
| `tests/integration/episodeEdit.integration.test.js` | M1b: the edit-side equivalent. 27 tests. |
| `tests/integration/renderManifest.integration.test.js` | M7: the manifest is unchanged by a missing bucket. |

No new endpoint, no new storage service, no signing abstraction, no migration. `s3_key` is
untouched everywhere, `script_voice_clips.url` is untouched, `scriptVoiceClipsService` is
deliberately **not** softened — it already answers a correct 503, and every row it returns *is*
media, so there is no metadata there to preserve.

### Why only one failure is recognised

```js
const isNotConfigured = (err) => err?.status === 503 && err?.message === NO_BUCKET_MESSAGE;
```

Two conditions, both from `assetBucket.requireAssetBucket`, which is the **only** thing that can
fail before a signature is computed — presigning is a local SigV4 calculation, so S3's own
authorization is evaluated at *fetch* time, never at sign time. A missing setting is a fact about
this server, not about the caller's rights; everything else — credentials, an S3 error, a
`TypeError` of ours — is rethrown and still fails the request. This is structural, not a promise:
M4 and M5 fail if the predicate is widened, M1 and M2 fail if it is narrowed. Measured below.

### Diagnostics (requirement 8)

`takeSigner()` is created per request and closes over a `told` flag, so a 40-take episode logs
**one** line, not forty:

```
[VoiceStudio] take audio cannot be served: No S3 bucket is set on the server (S3_PRIMARY_BUCKET)
```

The line names the setting and nothing else: no key, no URL, no credential. Asserted.

### M1–M8 — commands and raw results

```
$ TEST_DATABASE_URL=postgres://postgres@localhost:5433/episode_metadata_test PGHOST=/tmp \
    npx jest --runTestsByPath tests/integration/voiceStudio.integration.test.js
Test Suites: 1 passed, 1 total
Tests:       47 passed, 47 total

$ ... --runTestsByPath tests/integration/episodeEdit.integration.test.js
Tests:       27 passed, 27 total

$ ... --runTestsByPath tests/integration/renderManifest.integration.test.js \
      tests/integration/voiceSignedDelivery.integration.test.js \
      tests/integration/episodeEditP4.integration.test.js \
      tests/integration/voiceStudioIdentity.integration.test.js \
      tests/integration/scriptVoiceClipsOwnership.integration.test.js \
      tests/unit/services/signedDelivery.test.js
Test Suites: 6 passed, 6 total
Tests:       71 passed, 71 total
```

| test | what it proves |
|---|---|
| **M1** | no bucket → `/studio` **200**, both lines of the beat, `speaker_key`, `context_hash`, `summary.approvals = ['current']`, the take present with `audio_url: null` and `audio_unavailable: 'BUCKET_NOT_CONFIGURED'`. `/takes` the same. Bucket back → signed again, **no** marker. |
| **M2** | no bucket → `/playable` **200**, the take flagged, **`s3_key` identical to the configured read**, `script_revision` and `held` identical. |
| **M3** | bucket present → two reads `toEqual` each other, no `audio_unavailable` anywhere in `/studio` or `/playable`. |
| **M4** | a `TypeError` from the signer → **500**, generic message, body contains neither `audio_unavailable` nor the word `bucket`. |
| **M5** | `status 503` with a *different* message (`Could not load credentials…`) → **503 kept, message withheld**, no marker; an `AccessDenied` with no status → **500**, no marker. |
| **M6** | signed out → **401**; a USER → **403** on `/studio` and `/playable`; the signer is called **0** times; no marker and no signature in any of the three bodies. Then, with no bucket at all, a USER is **still 403** — the softening cannot turn an authorization failure into a success. |
| **M7** | (`renderManifest`) with the edit signer throwing, `manifest_sha256` is **identical**, the whole JSON is byte-identical, `assets['voice_source:…']` unchanged, and nothing matches `/X-Amz-\|signed-link\|audio_unavailable/`. The manifest resolves dialogue from the stored `s3_key` through `voiceTakesFor`, never through `loadEditIn`, which is the only place that signs. |
| **M8** | the real upload path (`rawClipMedia.uploadFile` → `requireAssetBucket`, which `createSource` does not wrap): a recognised 503 → **503 with the setting named**; a 502 with an internal message → **502 with the message withheld** (`/srv/app` absent); an error with no status → **500** generic, as before. |
| **M1b** | (`episodeEdit`) no bucket → `loadEdit` still resolves: same `edit_revision`, same `beatModes`, same `beatDurations`, **every live row `toEqual`**, the take `audio_url: null` + marker + its `s3_key`, and `mixPlan.dialogue` still has its one placement. A `TypeError` from the same signer still rejects. |

Plus two kept from before: reads that carry no audio are unaffected; and no link, key or credential
reaches any body or log line (now asserting the **one** log line, by content).

### Mutation checks — a test that cannot fail proves nothing

| mutation | result |
|---|---|
| `isNotConfigured = () => false` (the pre-fix behaviour) | **M1, M2** and the log test fail; M3–M8 pass |
| `isNotConfigured = () => true` (recognise everything) | **M4, M5** fail; M1–M3, M6, M8 pass |
| sender: `const tellable = true` (pass every message on) | **M8** fails |
| sender: the status branch disabled (the pre-fix behaviour) | **M8** fails |

Each mutation was reverted immediately and the suite re-run clean. M7 is a negative control and
cannot be mutation-checked by construction — it asserts that nothing changes. It is not vacuous:
the identical throwing signer *does* reject `loadEdit` in M1b, so the stub is proven live.

### `/validate`

```
node scripts/validate-routes.js            → Async route handlers checked: 1602; Warnings: 14; exit 0
bash scripts/lint-silent-catches.sh        → No new silent error handlers found; exit 0
bash scripts/audit-cost-exposure.sh        → No uncontrolled cost patterns found; exit 0
node scripts/check-root-junk.js            → exit 0
check-schema-agreement (step 1)  → baseline: 131 entries, 0 new, 5 no longer occur; exit 0
check-schema-agreement (step 2)  → baseline:  85 entries, 0 new, 0 no longer occur; exit 0
npx eslint <the 4 backend files changed>   → exit 0, no findings
node -c  <each backend file changed>       → clean
```

### `react/prop-types` — recorded as an accepted deviation (Evoni, 2026-12-07)

Per the authorization: **no `prop-types` dependency, no new dependency, no change to any ESLint
configuration.** The single new finding stands, re-measured against the pre-D5b baseline for the
same file with the same config:

```
$ ESLINT_USE_FLAT_CONFIG=false npx eslint --no-eslintrc -c .eslintrc.json <file at facbde012>
25 react/prop-types findings
$ ESLINT_USE_FLAT_CONFIG=false npx eslint --no-eslintrc -c .eslintrc.json <file now>
26 react/prop-types findings
```

Exactly **one** new finding, for the `onFailed` prop in `VoiceRecord.jsx`. It is a deviation from
the rule and *not* from the repository's practice: **0 of 681** component files declare `propTypes`,
and no gate reads the rule (CI lints `src/ tests/` only; `frontend-tests` runs `vitest` alone).

### Rollback — re-verified against the branch as it now stands

```
$ git log --oneline facbde012..HEAD
665845fac  D5b: test the two untested budget sites; metadata assessment
4a2329f86  D5b review: restore a take's refresh budget when it plays through
44d28ac6f  D5b: serve voice audio by one short-lived signed link
$ git merge-base --is-ancestor facbde012 HEAD   → yes
$ git rev-parse origin/claude/...               → 665845fac  (local == remote)
```

Exactly the D5b commits and nothing else; no unrelated commit has entered the range. With this
commit it becomes four, all D5b. `facbde012` remains the verified pre-D5b baseline, and the range
still contains no migration, workflow, dependency or configuration change.

```bash
git revert --no-commit facbde012..HEAD && git checkout HEAD -- docs/reads/
```

The `git checkout` is deliberate: revert the code, **keep** the evidence register, so the record of
why it was rolled back survives the rollback.

### Deviations and unresolved risks

1. **`episodeEditService` was changed too**, not only `voiceStudioService` as requirement 3 names.
   It is the same defect at the same kind of site (one unsignable key rejecting the promise that
   carries the whole edit), it was the shape filed in the assessment, and M1b is its evidence.
   Flagged because it is wider than the literal wording.
2. **The frontend does not read `audio_unavailable` yet.** With no bucket the Voice Studio page now
   loads and shows its beats, and pressing play gives the existing generic line ("This take's audio
   can't be found."), not "the server has no bucket configured". The indicator is additive and
   server-side only. A UI that names the cause is a separate, small frontend change; not in this
   authorization, and I did not make it.
3. **`audio_unavailable` is a new response field.** It is additive — absent on every successful
   response (M3) — but any consumer doing an exact-shape comparison on a take would see it under a
   missing bucket. No such consumer exists in this repo.
4. **No production verification.** Everything here is local; the production box has not been read
   or touched. PRE-1 (`command -v ffprobe` on the host) is still unmeasured, and D5b-prod P1–P3
   remain open. The signer's real behaviour against the live bucket is still untested.
5. **The 503 can no longer be observed on a Voice Studio read**, by design: those reads now succeed.
   M8 therefore exercises the sender through the upload path. If a future read needs to fail with a
   controlled 503 again, there is no longer a read that demonstrates it.

### Standing

Implemented and tested on `claude/voice-identity-phase1-release-readiness` only. Nothing merged,
deployed or restarted; no AWS change, no migration, no fixture records. D1 closed, D2 closed, VP9
alpha verified. Production untouched. Phase 1C **NO-GO**.

---

## D5b final corrections (Evoni, 2026-12-07)

Two narrowly scoped corrections, approved after the verification report on `0b2f0ed0a`.

### Correction 1 — no error code from the untyped branch

`err.code` is removed from the newly introduced untyped status branch in both
`voiceStudioRoutes.sendError` and `episodeEditRoutes.sendError`. The typed branches
(`VoiceStudioError`, `EditError`) are untouched and still carry their codes, which every page
reads. The reasoning, recorded: a typed error's `code` is an identifier written for a client; an
untyped error's `code` is whatever threw it — a Node errno, a Postgres SQLSTATE, an SDK name — and
that is internal detail. The earlier audit found **no** reachable error that sets both `.status`
and `.code`, so this closes a seam rather than a leak.

**M9** (`voiceStudio.integration.test.js`) and **M9b** (`episodeEdit.integration.test.js`) prove it
through the real routes. Each walks four internal shapes — `ENOENT` on a 503, SQLSTATE `23505` on a
500, `AccessDenied` on a 502, `SequelizeUniqueConstraintError` on a 409 — and asserts for each that
the status is kept, the body has no `code` property, and the code string appears nowhere in the
body. Then: the recognised 503 still names its setting with no code beside it; a 4xx still carries
its own message; an error with no status is still a generic 500; and the typed branch still answers
`BAD_KIND` / `BAD_ANCHOR` as it always did.

Mutation-checked. Putting `...(err.code ? { code: err.code } : {})` back:

```
voiceStudioRoutes  → M9  ✕  Expected path: not "code" / Received value: "ENOENT"
episodeEditRoutes  → M9b ✕  Expected path: not "code" / Received value: "AccessDenied"
```

### Correction 2 — the Voice Studio playback warning

Four files, UI only, using the warning element and styling already on the page
(`<p className="vs-warn" role="alert">`, `LineDetail.jsx:250` and `DialogueLibrary.jsx:346`):

| file | change |
|---|---|
| `useAudition.js` | `play(id, url, fromMs, toMs, unavailable = null)`; the existing `!url` branch now chooses between two named constants. |
| `BeatReview.jsx:174` | passes `t.audio_unavailable` |
| `LineDetail.jsx:97` | passes `take.audio_unavailable` |
| `DialogueLibrary.jsx:317` | passes `approved.audio_unavailable` |

No new element, no new CSS, no new dependency, no layout change.

```js
const BUCKET_NOT_CONFIGURED = "Audio playback is temporarily unavailable because the server's media bucket is not configured. Your recording information is still saved.";
const MISSING = "This take's audio can't be found.";
```

The wording is Evoni's, and deliberately claims nothing about the stored object: nothing in this
path reads S3, so nothing here may say the audio was checked or is intact. It says only what is
true — that playback is unavailable for a configuration reason, and that the take's record is
saved. Any other absent url keeps the missing-file message, **including one the server gave no
reason for**: an unrecognised marker is not treated as the bucket case.

Seven tests, all passing:

```
$ npx vitest run src/components/VoiceStudio/useAudition.test.js
  Tests  15 passed (15)          (4 new: the two messages, an unrecognised reason, a url that wins)
$ npx vitest run src/pages/VoiceStudio.test.jsx
  Tests  25 passed (25)          (3 new: both messages and silence on the page, end to end)
```

The page tests assert the text in the **existing** `role="alert"` element, that its class is still
`vs-warn`, and that there is exactly one alert — so a new element or a second warning would fail.

Mutation-checked three ways:

| mutation | result |
|---|---|
| the branch always chooses `MISSING` (the pre-correction behaviour) | 2 failed / 13 passed |
| the branch always chooses `BUCKET_NOT_CONFIGURED` | 1 failed / 14 passed |
| `LineDetail.jsx` stops passing the fifth argument | 1 failed / 24 passed (page suite) |

### Local checks on the corrected HEAD

```
voiceStudio.integration.test.js   48 passed, 48 total
episodeEdit.integration.test.js   28 passed, 28 total
frontend (11 affected suites)    110 passed, 110 total
cd frontend && npx vite build     ✓ built in 19.15s, exit 0

node scripts/validate-routes.js        → 1388 files scanned, Warnings: 14, exit 0
bash scripts/lint-silent-catches.sh    → No new silent error handlers found
bash scripts/audit-cost-exposure.sh    → No uncontrolled cost patterns found
node scripts/check-root-junk.js        → exit 0
check-schema-agreement (step 1)        → 131 entries, 0 new, 5 no longer occur
check-schema-agreement (step 2)        → 85 entries, 0 new, 0 no longer occur
npx eslint <the 2 route files>         → exit 0
```

`npx eslint frontend/src/components/VoiceStudio/useAudition.js` reports the one pre-existing
`'window' is not defined` (the line moved from 57 to 68); the frontend has no ESLint config of its
own, so the repo-root Node config applies to browser code. Unchanged in kind and count.

### Episode Editor — correcting my own report

My verification report said unavailable dialogue is "silently dropped from the preview with no
message at all". **That was wrong, and I had not read the preview path when I wrote it.** Measured:

- `editorModel.js:106-113` builds the dialogue block whatever `audio_url` is (`|| null`), so the
  block is still **drawn on the dialogue lane**, and `EditorTimeline.jsx:180` gives a block with a
  problem the `is-problem` class.
- `previewPlan.js:144-146` (`eventSource`) returns
  `{ url: null, missing: "The approved take's file is missing" }` for a dialogue event whose take
  has no url. It is **not** omitted.
- `EditorPreview.jsx:219` renders a `tle-monitor-sound` badge whose `title` lists
  `${s.label}: ${s.missing}` for each unavailable sound.

So the editor does surface it. **Pre-existing or a D5b regression?** The mechanism is pre-existing:
`previewPlan.js` and that badge predate D5b, and before D5b a take with no `s3_key` already took
exactly these paths. What D5b changed is **when** they trigger — pre-D5b `loadEditIn` used
`publicUrl(k.s3_key)`, which never returned null for a take that had a key, so with no bucket the
editor received a *dead but present* URL and failed at playback instead. Not a regression in the
mechanism; a new trigger condition for it. Two real defects remain, both now visible:

1. **The reason is wrong for this case.** It says "The approved take's file is missing" when the
   file is fine and the server is misconfigured — the same inaccuracy correction 2 just fixed in
   Voice Studio, still present here.
2. **One genuine silent omission.** `EpisodeEditor.jsx:140` filters `.filter(([id, k]) => !known.has(String(id)) && k.audio_url)`,
   which drops an **edit-only** take (one the edit names but `/playable` does not list) outright,
   with no block and no badge. Pre-existing for a take with no `s3_key`; newly reachable for a take
   that has one.

### Proposed follow-up (not implemented; no Episode Editor file was touched)

Smallest change that makes it accurate, with no change to the rendering pipeline or page
architecture — it reuses the badge, the tooltip and the `is-problem` class already there:

1. `previewPlan.js` `eventSource`, dialogue branch: when the take carries
   `audio_unavailable === 'BUCKET_NOT_CONFIGURED'`, return that reason instead of "the file is
   missing". One branch, one file. The new text flows automatically to `EditorPreview.jsx:219`.
2. Carry the flag that far: `EpisodeEditor.jsx:141` maps takes into the media index field by field
   (`{ approval_id, audio_url, beat_number, line_index }`), so `audio_unavailable` has to be added
   there and `mediaIndex` has to keep it. One field in one object literal.
3. For the silent omission, change `&& k.audio_url` to `&& (k.audio_url || k.audio_unavailable)` at
   `EpisodeEditor.jsx:140`, so a flagged edit-only take reaches the index and gets a block and a
   badge rather than vanishing.

Roughly five lines across two files, all in `frontend/src/lib/` and `frontend/src/pages/`. It needs
its own authorization and its own tests; I am not asking for it inside these corrections.

### Rollback — reverified after committing

See the range check printed with this commit. `facbde012` remains the verified pre-D5b baseline and
the rollback is unchanged:

```bash
git revert --no-commit facbde012..HEAD && git checkout HEAD -- docs/reads/
```

### Standing

Corrections implemented and tested on `claude/voice-identity-phase1-release-readiness` only.
CI run `47734335888` establishes the full-suite result for `0b2f0ed0a`, **not** for this corrected
HEAD; a fresh run is dispatched for it and its result is reported separately. Nothing merged,
deployed or restarted; no AWS change, no migration, no schema change, no fixture records.
Phase 1C **NO-GO**.

---

## D5b Episode Editor correction (Evoni, 2026-12-07)

Approved from the read-only assessment: two source files, eight tests. Nothing else in the editor,
`editorModel.js`, `EditorPreview.jsx` or the render-manifest service was touched.

### `frontend/src/lib/previewPlan.js` — which reason the monitor gives

`eventSource`'s dialogue branch now distinguishes the two facts. The reasons are named constants so
the tests can assert them exactly:

```js
const DIALOGUE_BUCKET_NOT_CONFIGURED = "Audio playback is unavailable: the server's media bucket is not configured.";
const DIALOGUE_MISSING = "The approved take's file is missing";
```

A take with a url returns `{ url }` and **no** `missing` key, as before. A take with no url returns
`{ url: null, missing }`, choosing the configuration reason only for
`audio_unavailable === 'BUCKET_NOT_CONFIGURED'` — strict equality, so an unknown value, a
differently-cased one or a trailing space all keep the old message. The response structure is
unchanged, which test 1 asserts by comparing key sets.

Neither sentence claims the stored object was checked. Nothing in this path reads S3.

### `frontend/src/pages/EpisodeEditor.jsx` — the edit-only fallback

```js
.filter(([id, k]) => !known.has(String(id)) && (k.audio_url || k.audio_unavailable === 'BUCKET_NOT_CONFIGURED'))
.map(([id, k]) => ({ approval_id: id, audio_url: k.audio_url, audio_unavailable: k.audio_unavailable, ... }))
```

`audio_unavailable` is now carried, and the url-only condition is replaced by the narrowly scoped
equivalent. No approval, eligibility or mix-event rule is changed: `mixPlan` emits a dialogue event
only for `playable(d)`, so a revoked, superseded, outdated or reassigned take still becomes a
blocking `dialogue_take_not_current` finding and no sound at all. Test 8 proves that directly
rather than by argument.

`editorModel.js` needed **no** change: `mediaIndex` (`:39`) stores each take object whole, so the
marker already survived for takes from `/playable`. The earlier proposal said otherwise; it was
wrong, and the change is one file smaller for it.

### The eight tests

| # | where | what it holds |
|---|---|---|
| 1 | `previewPlan.test.js` | the recognised marker gives the configuration reason; not the missing-file text; no claim the object was verified; the same key set as before |
| 2 | `previewPlan.test.js` | no url and no marker, a null marker, and a take absent from the index all keep `"The approved take's file is missing"` |
| 3 | `previewPlan.test.js` | a take with a url returns that url and `missing` null — the url wins even with a marker beside it |
| 4 | `previewPlan.test.js` | six unknown marker values (`'SOMETHING_ELSE'`, lower case, a trailing space, `true`, `1`, `{}`) all keep the existing message |
| 5 | `EditorPreview.sounds.test.jsx` (new) | the badge still reads `1 sound unavailable`, its class is still exactly `tle-monitor-sound`, and its `title` carries the configuration reason verbatim |
| 6 | `EditorPreview.sounds.test.jsx` | a genuinely missing take: the same badge, the same count, the old words. Plus both reasons at once listed one per line, a sound with a url absent from the badge, and a failed load still reporting "could not load" |
| 7 | `EpisodeEditor.test.jsx` | with `/playable` answering 404 (`VOICE_STUDIO_OFF`), an **eligible** flagged edit-only take reaches the monitor and says why, where before it vanished. 7b: the same take with no reason behaves exactly as before. 7c: with `/playable` answering, the listed take's url is used and neither dialogue reason appears |
| 8 | `previewPlan.test.js` | for `revoked`, `superseded`, `outdated_take` and `invalid`, and for a take whose tie moved: `mixPlan.dialogue` is `[]`, `editFindings` reports `dialogue_take_not_current` with that state, and **no** dialogue sound exists — whether or not the take carries the marker, and whether or not it has a url |

### Mutation checks

| mutation | result |
|---|---|
| the branch always gives the configuration reason | `previewPlan` 2 failed / 18 passed |
| the branch never gives it (the pre-change behaviour) | 2 failed / 30 passed across both suites |
| the filter relaxation removed | `EpisodeEditor` 1 failed / 11 passed |
| `mixPlan` stops gating on `playable(d)` — eligibility decided downstream | 1 failed / 19 passed (**test 8**) |

Each reverted at once; the three suites then pass 37/37. The fourth is the one worth noting: it is
the test that would catch a future change moving eligibility out of the mix, which is the only way
this filter could ever admit an ineligible take.

### Validation

```
$ npx vitest run src/lib/previewPlan.test.js src/pages/EpisodeEditor.test.jsx \
      src/components/EpisodeEditor/EditorPreview.sounds.test.jsx
      Tests  37 passed (37)

$ npx vitest run                                  # the complete frontend suite
 Test Files  1066 passed (1066)
      Tests  8718 passed (8718)
   Duration  511.69s

$ npx vite build                                  ✓ built in 18.13s, exit 0

node scripts/validate-routes.js        Warnings: 14, exit 0
bash scripts/lint-silent-catches.sh    No new silent error handlers found
bash scripts/audit-cost-exposure.sh    No uncontrolled cost patterns found
node scripts/check-root-junk.js        exit 0
check-schema-agreement (step 1)        131 entries, 0 new, 5 no longer occur
check-schema-agreement (step 2)         85 entries, 0 new, 0 no longer occur
```

ESLint on the two changed files reports two findings, and a control run of the **same files at
`facbde012`** reports the identical two: `'navigator' is not defined` at `previewPlan.js:28` and the
JSX parse error at `EpisodeEditor.jsx:107`. Both are the repo-root Node config applied to browser
code, unchanged in kind, count and line. No backend file was touched, so no backend test was
affected.

### What this does not fix

The reason reaches the operator in the badge's `title` tooltip (`EditorPreview.jsx:219`), not as
visible text. Making it visible means changing that element, which the authorization excludes. So
the message is now **accurate** where it already appeared; it is not **prominent**. Worth a separate
decision if the tooltip is judged insufficient.

### Standing

Two source files and three test files changed on
`claude/voice-identity-phase1-release-readiness`. CI runs `47734335888` (`0b2f0ed0a`) and
`47735576940` (`18faab386`) say nothing about this commit; a run is dispatched for the new HEAD and
its terminal conclusions are reported separately. Nothing merged, deployed or restarted; no AWS
change, no migration, no schema change, no fixture records. Phase 1C **NO-GO**.

---

## D5b CI fixture correction (Evoni, 2026-12-07)

Three runs of `Validate` failed the full backend `Tests` check with the same two suites and the
same count: `Tests: 2 failed, 49 skipped, 18289 passed, 18340 total`. The two files are
`tests/unit/routes/scriptVoiceClipRoutes.test.js` and
`tests/unit/routes/scriptVoiceClips-read-admin-only.test.js`. Only those two were changed; no
application source.

### Why they failed

Both mocked a `script_voice_clips` row with a `url` and no `s3_key`. The table cannot hold such a
row: `src/migrations/20261020120000-create-teleprompter-remote-and-voice-clips.js:75-76` creates
`s3_key` and `url` both `allowNull: false`, and no later migration alters either.

```
$ grep -n "s3_key\|url:" src/migrations/20261020120000-create-teleprompter-remote-and-voice-clips.js
75:          s3_key: { type: Sequelize.TEXT, allowNull: false },
76:          url: { type: Sequelize.TEXT, allowNull: false },
```

Once `scriptVoiceClipsService.shape` began signing the delivery url from `s3_key` (`44d28ac6f`), a
keyless fixture answered `url: null` and the two assertions that expected the old pass-through row
failed. A stale fixture of an impossible shape — not a product defect, and not a change in what a
live read returns.

### What changed

Each row fixture now carries **both** columns, as a live row must: `s3_key` and the unsigned `url`
the upload stored. The delivery url comes from `rawClipMedia.signedUrl`, added to the
`jest.mock('.../rawClipMedia', …)` seam each file already had. No new signer, helper service or
storage abstraction; the upload fixture echoes `opts.replacements.s3Key` and `.url`, which are the
values the route itself computed.

Every original assertion is kept: the ADMIN gate on the read (401 signed out, 403 for
`USER`/`EDITOR`/`VIEWER`/both/none, with nothing read), the listing by named columns with
`deleted_at IS NULL` and no `SELECT *`, the 404s for an id that is not an episode's and for a clip
that is not there, the upload's one transaction with its `UPDATE`+`INSERT`, the field checks, the
pre-migration 409s, and the delete's ownership behaviour.

### The five assertions added

| # | what it holds | where |
|---|---|---|
| 1 | the signer is called with the row's own `s3_key` — and for the upload, with the key `uploadFile` was given | both files |
| 2 | the url in the payload **is** the signer's result | both files |
| 3 | the stored unsigned column is not served as the delivery url, and does not appear anywhere in the body (`JSON.stringify(res.body)`); `s3_key` is not handed out | both files |
| 4 | a row with no key answers `url: null` rather than falling back to the stored column, and the signer is not asked at all | both files |
| 5 | `uploadFile`, `removeFile` and `signedUrl` are all `jest.isMockFunction`, so no AWS client is constructed; the real module's `@aws-sdk/client-s3` is absent from `require.cache`; the stub host is not an AWS one | both files |

Assertion 3 is made on the **whole** payload (`toEqual`), not a subset, so a column appearing or
going missing is caught rather than ignored.

Independent evidence for assertion 5 from the suite's own network guard:

```
[network guard] complete: 2/2 files instrumented; 0 external attempt(s) (report-only).
```

### Mutation checks

Each mutation was applied to `src/services/scriptVoiceClipsService.js`, measured, and reverted at
once with `git checkout --`; `git status --porcelain` then showed the two test files and nothing
else.

| mutation | result |
|---|---|
| `url: row.url` — the stored column served as the delivery url | 5 failed / 8 passed |
| `url: key ? signed : (row.url \|\| null)` — a keyless row falls back to the stored column | 2 failed / 11 passed |
| `s3_key` left in the payload | 3 failed / 10 passed |

### Validation

```
$ npx jest --runTestsByPath tests/unit/routes/scriptVoiceClipRoutes.test.js \
      tests/unit/routes/scriptVoiceClips-read-admin-only.test.js
Test Suites: 2 passed, 2 total
Tests:       13 passed, 13 total

$ TEST_DATABASE_URL=… npx jest --runTestsByPath \
      tests/integration/voiceStudio.integration.test.js tests/integration/episodeEdit.integration.test.js \
      tests/integration/renderManifest.integration.test.js tests/integration/voiceSignedDelivery.integration.test.js
Test Suites: 4 passed, 4 total
Tests:       99 passed, 99 total

node scripts/validate-routes.js        1388 files, Warnings: 14, exit 0
bash scripts/lint-silent-catches.sh    No new silent error handlers found
bash scripts/audit-cost-exposure.sh    No uncontrolled cost patterns found
node scripts/check-root-junk.js        exit 0
check-schema-agreement (step 1)        131 entries, 0 new, 5 no longer occur
check-schema-agreement (step 2)         85 entries, 0 new, 0 no longer occur
node --check (both files)              OK
npx eslint (both files)                no findings
```

### CI on `26a089962`

One run, `47807617999`, dispatched on the corrected HEAD. No other run exists for that SHA. All six
required checks reached a terminal conclusion, all **success**:

| check | conclusion | finished |
|---|---|---|
| Cost Exposure Audit | success | 11:11:59Z |
| Route Validation | success | 11:12:17Z |
| ESLint | success | 11:12:20Z |
| A2 constraints (PostgreSQL 17) | success | 11:12:36Z |
| Frontend Tests | success | 11:25:03Z |
| Tests (PostgreSQL 15) | success | 11:56:21Z |

```
Test Suites: 1 skipped, 1311 passed, 1311 of 1312 total
Tests:       49 skipped, 18295 passed, 18344 total
Time:        2605.899 s

PASS default tests/unit/routes/scriptVoiceClipRoutes.test.js
PASS default tests/unit/routes/scriptVoiceClips-read-admin-only.test.js
```

Both previously failing suites pass, and no suite fails: no `FAIL <project> tests/...` line occurs
anywhere in the 38 MB job log. The counts reconcile exactly with the three earlier runs, which all
read `Test Suites: 2 failed, 1 skipped, 1309 passed, 1311 of 1312` and
`Tests: 2 failed, 49 skipped, 18289 passed, 18340 total`: two suites moved from failed to passed
(1309 + 2 = 1311) and the four tests added here raise the total by four (18340 + 4 = 18344). The
skip count is unchanged at 49.

Frontend Tests: `Test Files 1066 passed (1066)`, `Tests 8718 passed (8718)`, 775.76s — the same
1066 files and 8718 tests as the local run on `622a20ec2`, since this commit touched no frontend
file.

### Standing

`26a089962`, two test files, on `claude/voice-identity-phase1-release-readiness`. The rollback
baseline is unchanged: `facbde012..HEAD` is seven commits, all D5b, all mine — `44d28ac6f`,
`4a2329f86`, `665845fac`, `0b2f0ed0a`, `18faab386`, `622a20ec2`, `26a089962`. Nothing merged,
deployed or restarted; no AWS change, no migration, no schema change, no fixture records. Phase 1C
**NO-GO**.

---

## D5b DEVELOPMENT DEPLOYMENT PREFLIGHT (read-only; Evoni, 2026-12-07)

Nothing was deployed, dispatched, restarted or changed. One limit up front: **this cloud session's
AWS credentials are invalid** (`aws sts get-caller-identity` → `InvalidClientTokenId`, with the
region given explicitly), so no live AWS or on-box reading was possible. Every environment and
rollback fact below is either read out of the repository at `26a089962` or carried from a filed
measurement, with its date. Nothing is re-measured against the box today, and that is itself a
finding.

### 1. The deployment target

Two deploy workflows exist. **A workflow named "Deploy" is not development-only, and this one is
production.**

| | `.github/workflows/deploy.yml` — "Deploy" | `.github/workflows/deploy-dev.yml` — "Deploy to Development" |
|---|---|---|
| Environment | **production** (protected) | `development` |
| Gate | `vars.DEPLOY_ENABLED == 'true'` **and** `github.ref == 'refs/heads/main'` | none in the file |
| Commit | `inputs.expected_sha` must equal `github.sha`, i.e. the head of main at dispatch (D-21 pin) | the dispatched commit, or an `inputs.commit` that is on main and CI-verified |
| Database | **RDS snapshot**, then `db:migrate` against production | the box's **local** Postgres only |
| Could it deploy `26a089962`? | **No** — not on main | **only as the dispatched branch tip** (below) |

Both are `active` in the Actions API; the "disabled_manually" note in the dev workflow's header is
historic.

**The dev target.** Instance by tag `Name=episode-dev-backend`, resolved through
`aws ssm describe-instance-information` and required `PingStatus==Online`; the filed instance id is
`i-016395bb5f7a51a0b`. Transport is SSM `AWS-RunShellScript` — zero inbound, no SSH, no security-group
change. Runner auth is GitHub OIDC to `arn:aws:iam::637423256673:role/episode-gha-deploy-dev`; the
workflow carries **no application secret**. Application directory `/home/ubuntu/episode-metadata`,
rollback tree `/home/ubuntu/episode-metadata.prev`, settings
`/home/ubuntu/.config/episode-dev/dev.env` (mode 600, symlinked as the app's `.env`).

**Services stopped and restarted** (`scripts/dev-db/deploy-dev-box.sh`):
`pm2 stop episode-api episode-worker` → install → `pm2 startOrRestart ecosystem.dev.config.js --only
episode-api,episode-worker --update-env` → `pm2 save`. **nginx is never touched.** Both processes
restart; see §2 on why that does not switch the generation worker on.

**What it changes beyond code.**

- *Environment variables:* `install-dev-app.sh` **rewrites** `dev.env` on every install, from
  `app.env` plus `local-db.env`, filtering `^(#|$|DB_|DATABASE_URL|HOST=|NODE_ENV=)` and appending
  `DB_SSL=false`, `HOST=127.0.0.1`, `NODE_ENV=production`. `AWS_S3_BUCKET` is **not** in that
  filter and D1 step 3 appended it to `app.env` as well as `dev.env`, so the regenerated file keeps
  the sandbox bucket. D1 survives the deploy.
- *AWS permissions:* none. No IAM call anywhere in the path.
- *Storage:* five objects written to `s3://episode-metadata-storage-dev/deploys/dev/<sha>/` and
  removed at the end of the run (`aws s3 rm --recursive`, behind a 40-hex sha guard). Note that this
  is the **same bucket that holds production media** (Finding 3, 2026-12-06) — a different prefix,
  but the same bucket.
- *Databases:* `db:migrate` against the box's local Postgres, before the tree swap. For this commit
  it applies nothing: `git diff --diff-filter=A 26a089962 origin/main -- src/migrations` and its
  reverse are both **empty**, and dev's ledger was measured complete against main's tip. No RDS
  snapshot, no production database, no down-migration.

**Can it deploy exactly `26a089962`?** Measured:

```
$ git rev-parse --short=12 origin/main            b12526fe8586
$ git rev-list --count 26a089962..origin/main     0
$ git rev-list --count origin/main..26a089962     106
```

Main's tip is the commit dev is running, and the branch is strictly ahead of it. So:

- Via `inputs.commit`: **refused.** `select-deploy-commit.sh` requires the run be dispatched on
  main *and* the commit be an ancestor of main with a green Validate **push** run. `26a089962` is on
  neither.
- Via a dispatch on the branch with `commit` empty: it deploys `github.sha`, the **branch tip at
  dispatch**. That is now `34e0cd5e3` (the register commit), not `26a089962`. The two differ by one
  file, `docs/reads/2026-12-05-…md`, and by nothing else — but the installed sha would not be the
  tested one, and that must be said rather than smoothed over.
- The `development` environment does **not** restrict to main: run on 2026-11-16 deployed
  `claude/dev-integration` successfully. (The environment's protection rules themselves are not
  readable through this session's proxy — this is inferred from run history, not from settings.)
- The `ci-tests` lookup also wants a Validate **push** run on main for the sha, so on a branch
  dispatch it finds none and the workflow **runs the full suite itself** on the sha it is about to
  install. That is a feature here, not a cost: it is CI on the deployed commit.

### 2. The environment

All from filed measurements; **none re-measured today.**

| Asked | Finding | Source |
|---|---|---|
| The effective dev media bucket | `AWS_S3_BUCKET=episode-voice-fixtures-sandbox`, appended to `app.env` **and** `dev.env`; `episode-api` restarted and healthy afterwards. Before D1 all three bucket variables were unset and `requireAssetBucket()` threw the 503 | D1 steps 3-4, 2026-12-06 |
| Will signed Voice Studio GETs target the private sandbox? | **Yes, once the Voice Studio gate is on** — `assetBucket.js:14` resolves `AWS_S3_BUCKET` first, so every sign and every upload goes to `episode-voice-fixtures-sandbox`. That bucket was created with **all four Block Public Access settings ON** and default encryption. **But the gate is off:** `voiceStudioRoutes.js:53` requires `VOICE_STUDIO=on`, and dev answers `404 VOICE_STUDIO_OFF`. With the gate off, no Voice Studio request reaches the signer at all | D1 step 1, post-deploy baseline §F |
| Does the dev role still have the intended restricted permissions? | `iam simulate-principal-policy`, writing nothing: `PutObject` **allowed** on the sandbox; `PutObject` and `DeleteObject` **implicitDeny** on `episode-metadata-storage-dev`; `DeleteObject` **implicitDeny** on the sandbox too; `GetObject` **allowed** on production media (so existing absolute preview URLs still render). The role can delete nothing anywhere | D1 acceptance A6-A8, 2026-12-06 |
| ffmpeg / ffprobe | `ffmpeg version 4.4.2-0ubuntu0.22.04.1` and `ffprobe version 4.4.2-0ubuntu0.22.04.1`, installed and verified; D2 **CLOSED**. System binaries, outside both application trees, so a deploy cannot remove them. `FFPROBE_PATH` is unset, which resolves `ffprobe` on PATH — present now | D2 closure |
| Is the generation worker still disabled? | **Yes, and the deploy does not change that.** The deploy restarts the `episode-worker` *process*, but the generation loop is gated by `GENERATION_WORKER_ENABLED === 'true'`, which is unset on dev; the process prints "Generation worker is disabled" and idles. `ecosystem.dev.config.js` defines no `episode-voice-worker` at all, so none can start | runbook line 65; baseline §B (two pm2 rows, no voice process) |

Two caveats on that table. One: the A6 verdict is **PARTIAL** by its own author — the simulator
proves the grant, not that the running process holds the value; only an object landing in the
sandbox proves that, and that is the separately-authorized fixture test. Two: every line is at least
a day old and this session cannot refresh any of it.

### 3. Rollback readiness

- **Pre-deployment revision:** last confirmed `b12526fe8586c3cb6b75dad9de7aacca133a0803`, clean
  tree, with `episode-metadata.prev` holding `36163822241c0c6ce5028e1eee58c9b7beec8266`
  (post-deploy baseline, 2026-12-05, measured by Evoni on the box). **Not re-measured today** — one
  on-box read should confirm it before any dispatch, because the automatic rollback depends on
  `.prev` existing.
- **What is snapshotted, and where:** nothing in the database sense. The dev path takes **no RDS
  snapshot**. The "snapshot" is the previous application tree, moved aside on the box's own disk as
  `/home/ubuntu/episode-metadata.prev` and overwritten by each install. The S3 artifacts are
  deleted at the end of the run.
- **Does rollback restore code and runtime configuration?** Code, yes — a tree swap. Configuration,
  **not by restoring it**: `dev.env` lives *outside* both trees and is regenerated from `app.env`
  and `local-db.env`, which the deploy preserves. So the configuration comes back identical as long
  as those two files are untouched, but it is reconstructed, not rolled back. Worth knowing because
  a rollback would not undo a configuration change made between the two deploys.
- **Automatic rollback inside the run:** if verification fails (`:3002` not loopback-only, `/health`
  not healthy + connected + `environment: production`, or `GET /api/v1/shows` answering without a
  token), `deploy-dev-box.sh` stops both processes, moves the new tree to `…​.failed`, puts `.prev`
  back, restarts and re-verifies. A refused **preflight** is better still: it runs before anything
  is stopped, so nothing changes at all.
- **Does rollback need a database or storage operation?** **No.** This commit adds no migration, so
  there is nothing to reverse and the preflight's "database ahead of the code" refusal cannot
  trigger. This is materially better than the D1 situation, where two applied migrations left no
  workflow path back.
- **A later, deliberate rollback** is available through the workflow: dispatch on main with
  `commit=b12526fe8586c3cb6b75dad9de7aacca133a0803`. Verified acceptable — Validate push run
  `47546287791` on main has `Tests`, `Route Validation` and `Cost Exposure Audit` all **success**,
  which is exactly what `select-deploy-commit.sh` requires.
- **Voice Studio response contract during rollback:** nothing on dev consumes it, because the gate
  is off. If it were on: rolling back from D5b returns `url` / `audio_url` to the stored unsigned
  values and drops `audio_unavailable`, so a browser still holding a D5b page would receive unsigned
  links. Stored rows are unaffected either way — D5b changed no write path, and
  `script_voice_clips` rows carry both `s3_key` and `url` under old and new code alike.

### 4. The proposed sequence

Steps marked **W** write data or restart a service. Nothing below is authorized.

| # | Step | W? |
|---|---|---|
| 0 | **Pre-dispatch read, on the box** (SSM, read-only): instance id; `.env` → `dev.env`; `git -C ~/episode-metadata rev-parse HEAD` and `status --porcelain`; that `episode-metadata.prev` exists; free disk ≥ 2048 MiB; RAM+swap ≥ 2800 MiB; `AWS_S3_BUCKET` present in `app.env`; the four flag lines absent; `/health`; the two gate probes | — |
| 1 | **Predeployment snapshot** — there is none to take by hand. `.prev` *is* the snapshot and the installer creates it at the swap. The only preparatory act is confirming step 0's `.prev` and disk | — |
| 2 | **Dispatch "Deploy to Development"** on `claude/voice-identity-phase1-release-readiness`, `commit` empty. It selects the branch tip, runs the full backend suite on that sha, builds the frontend on the runner, uploads five objects to `deploys/dev/<sha>/`, then by SSM: read-only preflight → `pm2 stop` → clone + `npm ci` + unpack dist + rewrite `dev.env` + `db:migrate` (nothing pending) → tree swap → `pm2 startOrRestart` → verify → `pm2 save` → delete the S3 objects | **W** |
| 3 | **Health checks** — the workflow's own, which are the gate: loopback-only `:3002`, `/health` healthy + connected + `environment: production`, and an authenticated route refusing without a token. Then independently: the installed sha, `status --porcelain`, two pm2 rows, no voice process, `0` pending migrations | — |
| 4 | **ADMIN-only Voice Studio route checks** — on dev today these can only confirm the **gate**: every `/api/v1/voice-studio/*` path answers `404 VOICE_STUDIO_OFF` whoever asks. The ADMIN gate itself (`authorize(['ADMIN'])` on studio, summary, playable, takes and every write) cannot be exercised until `VOICE_STUDIO=on` is set and `episode-api` restarted — a configuration change that needs its own authorization | — (**W** only if the flag is set) |
| 5 | **Signed-delivery verification** — same dependency. With the gate off there is no signing path to exercise. With it on, the authorized mechanism is the D5b-dev fixture test against `episode-voice-fixtures-sandbox`, which is **separately authorized and not approved** (procedure F1-F6). The negative control needs nothing: with the gate on and the bucket *unset*, the metadata-preservation path returns `audio_url: null` with `audio_unavailable: 'BUCKET_NOT_CONFIGURED'` — and that is exactly what the integration tests already prove on a runner | **W** if a fixture object is written |
| 6 | **Rollback if checks fail** — inside the run it is automatic (above). Afterwards: dispatch on main with `commit=b12526fe…`, or, if a dispatch is not possible, the manual tree swap on the box (`pm2 stop`, `mv episode-metadata episode-metadata.bad`, `mv episode-metadata.prev episode-metadata`, `pm2 start`). No database or storage step either way | **W** |

### 5. Recommendation

**GO for the dev deployment itself, with one correction and two limits** — Evoni's call either way.

The correction: the workflow installs the **branch tip**, so dispatching now would install
`34e0cd5e3`, not the tested `26a089962`. Cleanest options, in order: (a) accept `34e0cd5e3` on the
measured ground that it differs from the tested commit by one documentation file and no application
or test code; (b) dispatch after merging to main, then select `26a089962` explicitly — but the
merge is its own authorization and this branch is 106 commits of register ahead of main; (c) hold
and re-dispatch when the branch tip *is* the commit to deploy.

The limits: items 4 and 5 of the sequence **cannot be completed on dev as it stands**, because
`VOICE_STUDIO` is off. The deployment would install the signed-delivery code and prove it starts
healthy; it would not demonstrate a signed GET, an ADMIN refusal, or the metadata-preservation
behaviour against a real bucket. Those need the gate flipped and the fixture test, both separately
authorized. A deployment report should say that plainly rather than call the deploy a validation of
D5b's behaviour.

**NO-GO for anything beyond the deploy**: no gate flag, no fixture object, no merge to main, no
production deploy. PRE-1 (`command -v ffprobe` on the **production** host) is still unmeasured, D5a
and D5b-prod P1-P3 are open, P4 is NOT TESTED by decision, and the `NotResource` bucket-policy
proposal is unapproved. Phase 1C **NO-GO**.

---

## D5b FINAL DEVELOPMENT DEPLOYMENT GATE: nine live checks, all PASS (Evoni, 2026-12-07)

Read-only. Run by Evoni in her own AWS session as `arn:aws:iam::637423256673:user/evoni-admin`,
because this cloud session's credentials are invalid (`InvalidClientTokenId`). One SSM command,
`aa9038d5-6c66-421d-a218-ec66e77ed32a`, `Status: Success`; script sha256
`fbc9eafdcc7b94b92078c77c0c917df41708c11f9dbcdea5888952b83bd59815`, 41 lines, delivered as
gzip+base64. Nothing stopped, written, restarted or changed.

### The target

```
aws ssm describe-instance-information --filters Key=tag:Name,Values=episode-dev-backend
i-016395bb5f7a51a0b     Online  Ubuntu  3.3.4793.0
```

### The nine gates, as measured

| # | Asked | Measured | Verdict |
|---|---|---|---|
| 1 | Instance and application directory | `i-016395bb5f7a51a0b`; `/home/ubuntu/episode-metadata` present; `.env` resolves to `/home/ubuntu/.config/episode-dev/dev.env` | PASS |
| 2 | Installed revision, clean tree | `b12526fe8586c3cb6b75dad9de7aacca133a0803`; **0** modified paths | PASS |
| 3 | Rollback tree | `.prev` present at `36163822241c0c6ce5028e1eee58c9b7beec8266`; usable (package.json, node_modules and frontend/dist/index.html all there) | PASS |
| 4 | Installer thresholds | **11600** MiB free on `/` (needs 2048); **2934** MiB RAM+swap (needs 2800) | PASS |
| 5 | Effective media bucket | `AWS_S3_BUCKET=episode-voice-fixtures-sandbox` in **both** `app.env` and `dev.env`; `S3_PRIMARY_BUCKET` and `S3_ASSET_BUCKET` empty in both | PASS |
| 6 | ffmpeg / ffprobe | `/usr/bin/ffmpeg` 4.4.2-0ubuntu0.22.04.1 and `/usr/bin/ffprobe` 4.4.2-0ubuntu0.22.04.1; `FFPROBE_PATH` unset, which resolves the one on PATH | PASS |
| 7 | `VOICE_STUDIO` disabled | **0** lines in either settings file; the live probe answers `404 {"code":"VOICE_STUDIO_OFF"}` | PASS |
| 8 | Generation worker disabled | **0** `GENERATION_WORKER_ENABLED` lines; the worker's own log says "Generation worker is disabled"; **0** `episode-voice-worker` rows in `ecosystem.dev.config.js`; pm2 shows exactly `episode-api` (14 restarts) and `episode-worker` (1 restart), both online | PASS |
| 9 | Health and auth guards | `:3002` bound on `127.0.0.1` only; `/health` `healthy connected production`; `/api/v1/shows` without a token **401** | PASS |
| 10 | Migration ledger | `up=418  down=0` — the same 418 as the 2026-12-05 baseline, nothing pending | PASS |

Gate 8's worker reading is the point worth keeping: the deploy *restarts* that process, and the
restart does not switch anything on, because the gate is the environment variable and it is absent
from both files that the installer rebuilds `dev.env` from.

Gate 9's second probe, `/api/v1/voice-studio/.../takes` without a token, answered **404** rather
than 401: the feature gate runs before the auth middleware. That is correct behaviour and it is
also the measurement that shows the **ADMIN gate cannot be exercised on dev while `VOICE_STUDIO`
is off** -- the 404 is the gate, not the guard.

### Deployment isolation

Three S3 operations exist in the whole deploy path, all in `deploy-dev.yml`; the three on-box
scripts contain no `aws` and no `s3://` at all, and `migrate-local-db.sh` has zero.

| Operation | Scope |
|---|---|
| `aws s3 cp out/$f s3://$DEPLOY_BUCKET/deploys/dev/$SHA/$f` | five **literal** filenames in a loop; no variable filename |
| `aws s3 presign` | read-only capability token, 30 min, `::add-mask::`ed |
| `aws s3 rm s3://$DEPLOY_BUCKET/deploys/dev/$SHA/ --recursive` | guarded by `[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] \|\| exit 0` on the line before; `$SHA` was already validated in `select-deploy-commit.sh` and again before the SSM call |

And the role, which is what actually makes a mistake impossible. `simulate-principal-policy` on
`role/episode-gha-deploy-dev`, writing nothing:

```
deploys/dev/<40 zeros>/dist.tar.gz     s3:PutObject     allowed
                                       s3:DeleteObject  allowed
episode-metadata-storage-dev/episodes/probe.jpg
                                       s3:PutObject     implicitDeny
                                       s3:DeleteObject  implicitDeny
                                       s3:GetObject     implicitDeny
episode-metadata-thumbnails-dev/probe.jpg
                                       s3:DeleteObject  implicitDeny
episode-metadata-storage-dev (bucket)  s3:ListBucket    implicitDeny
```

**The isolation is enforced by IAM, not by the script.** The deploy role can write and delete
inside `deploys/dev/` and can do nothing at all to production media -- not even read it. No write
or delete reachable from this workflow can affect an object outside that prefix.

One observation, not a blocker. `aws s3 rm --recursive` enumerates before it deletes, and
`s3:ListBucket` on the bucket simulated `implicitDeny`. Either the grant conditions `ListBucket` on
`s3:prefix` (the simulator returns `implicitDeny` when the condition key is not supplied, so this
is the likely reading), or the cleanup step quietly deletes nothing and leaves the five artifacts
under `deploys/dev/<sha>/` -- the step ends in `|| true`, so it cannot fail the run either way.
This errs toward not deleting, so it is a tidiness question and never a risk to media. Worth one
`aws s3 ls s3://episode-metadata-storage-dev/deploys/dev/ --recursive` after a deploy to settle it.

### The exact revision

```
$ git rev-parse origin/claude/voice-identity-phase1-release-readiness
82564ad9911bec7b8c4da2b123f4aec93e80dd8a
$ git diff --name-status 26a089962 82564ad99
M       docs/reads/2026-12-05-voice-identity-phase1-release-readiness.md
```

One path differs, and it is this document. Every tree the deploy installs is the **same git
object** on both commits:

| path | object at `26a089962` and at the tip |
|---|---|
| `src` | `39380f8086f5` |
| `frontend` | `8e2223498d94` |
| `tests` | `50de2840c384` |
| `scripts` | `3bad58712f9c` |
| `.github` | `804552d033e4` |
| `package.json` | `a13c4585d563` |
| `package-lock.json` | `d087e7138328` |
| `ecosystem.dev.config.js` | `9a9ea2706107` |

`src/migrations` and both frontend lockfiles are unchanged as well. Identical tree objects are a
stronger statement than an empty diff: the trees hash the same, so no file under them can differ.

**The workflow validates the sha it installs.** `ci-tests` only accepts a Validate *push* run on
main, so a branch dispatch finds none and the `test` job runs `npm test -- --coverage` on
PostgreSQL 15 against `needs.select.outputs.sha`. `build` runs only if that succeeded, `deploy`
only if `build` did.

Because each filing moves the branch tip, the deployable sha is "the tip at dispatch" and the
equivalence proof above is what must be re-run at that moment. It takes one command.

### Standing

Nine live gates PASS; isolation proven by IAM; the tip is code-identical to the green candidate.
Nothing dispatched, merged, restarted or changed; no AWS modification, no fixtures, production
untouched. Phase 1C **NO-GO**.

---

## D5b DEVELOPMENT DEPLOYMENT: DISPATCHED, AND NO DEPLOYMENT HAPPENED (Evoni, 2026-12-07)

Run `47818912341`, `Deploy to Development`, dispatched on
`claude/voice-identity-phase1-release-readiness` with the `commit` input empty, head_sha
`1e70b58f0ce3835d4e1fac9a44a703e1a834867a`. It ended **failure** at the `test` job.
**`build` and `deploy` were skipped: nothing reached the box.** No SSM command was sent, no S3
object was written, nothing was stopped, installed or restarted. Production untouched. Phase 1C
**NO-GO**.

### The five pre-dispatch checks, all PASS

| # | Asked | Measured |
|---|---|---|
| 1 | tip matches the authorized sha | `1e70b58f0ce3835d4e1fac9a44a703e1a834867a`, local HEAD equal to the remote tip |
| 2 | equivalence with `26a089962` | one path differs, this document. Same git object on both commits for `src 39380f8086f5`, `frontend 8e2223498d94`, `tests 50de2840c384`, `scripts 3bad58712f9c`, `.github 804552d033e4`, `src/migrations 8c46836bfdd4`, `package.json a13c4585d563`, `package-lock.json d087e7138328`, `frontend/package.json 06ca6b542866`, `frontend/package-lock.json 053f4f0aa474`, `ecosystem.dev.config.js 9a9ea2706107` |
| 3 | clean tree | 0 modified paths |
| 4 | the workflow validates the sha it installs | no Validate push run on main for the tip, so `ci-tests.passed` false and the `test` job runs `npm test -- --coverage` on a checkout of `needs.select.outputs.sha` |
| 5 | target | the workflow resolves tag `episode-dev-backend` and requires `Online`; the gate read minutes earlier returned exactly `i-016395bb5f7a51a0b Online` |

No documentation commit was made between those checks and the dispatch.

### What happened

| job | result | timing |
|---|---|---|
| `select` | success | 12:19:43 - 12:19:54 |
| `ci-tests` | success | 12:19:57 - 12:20:01 |
| `test` | **failure**, step 8 "Run tests" | 12:20:03 - 13:23:31 |
| `build` | skipped | — |
| `deploy` | skipped | — |

```
Test Suites: 4 failed, 1 skipped, 1307 passed, 1311 of 1312 total
Tests:       59 failed, 49 skipped, 18236 passed, 18344 total
Time:        3719.564 s

FAIL migrations tests/integration/voiceStudio.integration.test.js
FAIL migrations tests/integration/lorePulseRename.integration.test.js
FAIL migrations tests/integration/episodeWardrobeMigration.integration.test.js
FAIL migrations tests/integration/migrationProjectIsolation.integration.test.js
```

### The diagnosis: a missing database, not a defect in the code

Every one of the 59 failures carries the same message:

```
The migrations test database is not usable (database "episode_metadata_test_migrations" does not exist).
  expected: episode_metadata_test_migrations on localhost:5432
  create it with: npm run test:migrations:setup
  These suites drop and recreate tables, so they are never run against the ordinary test database.
    at Object.<anonymous> (tests/projects/migrationsAfterEnv.js:76:11)
```

236 "not usable" lines, 256 `does not exist`, and **zero assertion failures**: `grep "Expected:"`
over the 38 MB job log returns nothing. The four failing files are **exactly** the `migrations`
project's membership (`jest.config.js:65-74`: three `DESTRUCTIVE_SUITES` plus
`MIGRATION_PROJECT_SELF_TEST`) and nothing else failed anywhere. One hundred per cent of one
project, zero per cent of everything else, is the signature of a missing database.

**The cause is a gap in the workflow, not in D5b:**

```
validate.yml:129:        run: npm run test:migrations:setup
deploy-dev.yml:   no such line anywhere
```

Both workflows create `episode_metadata_test`; only `validate.yml` also provisions the second
database the project requires, and the project refuses to start without it rather than falling
back.

**Why it had never shown.** A dispatch from main skips the `test` job whenever CI has already
passed that commit, and both previous successful dev deploys were dispatched from main:

| run | test | deploy |
|---|---|---|
| 47570103606 (`b12526fe`, 2026-12-05) | **skipped** | success |
| 47044635949 (`36163822`, 2026-12-03) | **skipped** | success |

A **branch** dispatch is the first thing that has ever executed that job.

**D5b touched none of it.** `git diff facbde012 HEAD -- jest.config.js tests/projects/` is empty,
and the other three failing suites are untouched by the branch.
`voiceStudio.integration.test.js` is D5b-modified and passed its 48 tests both locally and in
Validate run `47807617999` on this same tree, where that database exists.

### The state of the box, unchanged

The failure was on the GitHub runner, before the deploy job existed, so the dev box is exactly as
the gate measured it: `b12526fe8586c3cb6b75dad9de7aacca133a0803` installed, `.prev` at
`36163822241c0c6ce5028e1eee58c9b7beec8266`. **No rollback was needed and none was attempted** --
the workflow's ordering is what guarantees that, not an intervention. Nothing was retried.

### The fix, as its own change

`claude/deploy-dev-migrations-db` from `b12526fe` (main's tip), commit `774f597d4`, **draft PR
#4021** against `main`. One additive step in `deploy-dev.yml`, copied from `validate.yml`: the same
command, the same `TEST_DATABASE_URL`, the same `NODE_ENV=development`, between the ordinary
database's migration and the tests, against the workflow's own PostgreSQL 15 service. Nothing else
in that file or any other is changed, and no test is skipped or weakened. It is not merged, and the
D5b branch does not carry it.


---

## D5b development deployment: succeeded, and verified on the box (Evoni, 2026-12-07)

**Deployed and running revision: `5cb756789dad23383dd8001dc4ec8132340bd0b2`.** That is the SHA
installed at `/home/ubuntu/episode-metadata` on development instance `i-016395bb5f7a51a0b`. The
commit that adds *this* section is a later, documentation-only commit on the same branch: it moves
the branch tip past the deployed SHA and changes no application code, test, migration, dependency or
runtime setting. Where the two differ, the deployed revision is the one above, not the branch tip.

### The run

GitHub Actions `Deploy to Development` (`.github/workflows/deploy-dev.yml`) run **47845321398**,
dispatched once on `claude/voice-identity-phase1-release-readiness` with the `commit` input empty;
`head_sha` `5cb756789dad2338`, conclusion **`completed success`**. Production `deploy.yml` was not
used and has not run.

| job | result | window |
|---|---|---|
| `select` | success | 14:43:43 → 14:43:53 |
| `ci-tests` | success | 14:43:55 → 14:43:59 |
| `test` | success | 14:44:02 → 15:23:50 (39m 48s) |
| `build` | success | 15:23:52 → 15:24:34 |
| `deploy` | success | from 15:24:36 |

All eleven `deploy` steps concluded `success`, including step 8 "Cleanup S3 deploy objects".

Before dispatch: the remote tip matched the expected SHA; `git status --porcelain` was empty; all ten
tree objects were byte-identical to CI-green candidate `26a089962` (`src 39380f8086f5`,
`frontend 8e2223498d94`, `tests 50de2840c384`, `scripts 3bad58712f9c`,
`src/migrations 8c46836bfdd4`, `package.json a13c4585d563`, `package-lock.json d087e7138328`,
`frontend/package.json 06ca6b542866`, `frontend/package-lock.json 053f4f0aa474`,
`ecosystem.dev.config.js 9a9ea2706107`). Identical trees cannot hold differing files, which is a
stronger statement than an empty diff. The only non-register difference from `26a089962` was
`.github/workflows/deploy-dev.yml`, whose blob equals main's (`3d305bbc8d41`) — the merged PR #4021
correction and nothing else.

### The correction is proven at runtime

Run 47818912341 had failed with 59 errors, every one
`database "episode_metadata_test_migrations" does not exist`, because `deploy-dev.yml` lacked the
provisioning step `validate.yml:129` has. This run:

```
[provision] creating episode_metadata_test_migrations on localhost:5432
[provision] running migrations into episode_metadata_test_migrations
[provision] episode_metadata_test_migrations ready: 242 tables

PASS migrations tests/integration/voiceStudio.integration.test.js (28.893 s)
PASS migrations tests/integration/lorePulseRename.integration.test.js
PASS migrations tests/integration/episodeWardrobeMigration.integration.test.js
PASS migrations tests/integration/migrationProjectIsolation.integration.test.js

Test Suites: 1 skipped, 1311 passed, 1311 of 1312 total
Tests:       49 skipped, 18295 passed, 18344 total
Time:        2321.687 s
```

No failing suite. The counts are identical to Validate run 47807617999 on `26a089962`.

### Post-deployment verification on the box

Read-only, through Evoni's own AWS session (`arn:aws:iam::637423256673:user/evoni-admin`; the cloud
session's credentials return `InvalidClientTokenId`). SSM `AWS-RunShellScript` CommandId
`28eb3ea7-3b95-44ea-9c09-eb370857dee9`, `Status Success`, `ResponseCode 0`, script sha256
`f0519be22282ba3dbcf64a96f4a10f19719861fabfdd42171b36316662c8a675` verified by the wrapper before
execution, closing `DONE` line present. Raw output:

```
P1  instance: i-016395bb5f7a51a0b
P1  installed: 5cb756789dad23383dd8001dc4ec8132340bd0b2   expected 5cb756789dad23383dd8001dc4ec8132340bd0b2
P1  modified paths: 0
P12 previous tree: b12526fe8586c3cb6b75dad9de7aacca133a0803   expected b12526fe8586c3cb6b75dad9de7aacca133a0803
P12 stale trees (.next/.failed/.bad): none-if-empty
P4  health: healthy connected production uptime 1320.294073892
P5  bound on 3002: 127.0.0.1:3002
P6  no token /api/v1/shows: 401
P6  no token /api/v1/episodes: 401
P7  dev.env AWS_S3_BUCKET: episode-voice-fixtures-sandbox
P7  dev.env S3_PRIMARY_BUCKET:
P7  dev.env S3_ASSET_BUCKET:
P8  VOICE_STUDIO lines app.env/dev.env: 0 0
P8  gate probe: 404 body: {"success":false,"error":"Voice Studio is not switched on","code":"VOICE_STUDIO_OFF"}
P9  GENERATION_WORKER_ENABLED lines: 0 0
P9  worker log says disabled: 1
P9  voice-worker rows in ecosystem: 0
P9  pm2: episode-api online restarts 14
P9  pm2: episode-worker online restarts 1
P10 ffmpeg: /usr/bin/ffmpeg ffmpeg version 4.4.2-0ubuntu0.22.04.1 Co
P10 ffprobe: /usr/bin/ffprobe ffprobe version 4.4.2-0ubuntu0.22.04.1 C
P11 migrations: up=418  down=0  (down must be 0)
DONE read-only; nothing was stopped, written or changed.
SCRIPT-RC=0
```

Every value matched its expectation. Three readings worth stating rather than leaving implied:

- The **effective media bucket is `episode-voice-fixtures-sandbox`**, the private sandbox, not
  production media. `S3_PRIMARY_BUCKET` and `S3_ASSET_BUCKET` are empty, which is the correct shape:
  `assetBucket.js` reads `AWS_S3_BUCKET || S3_PRIMARY_BUCKET || S3_ASSET_BUCKET` and captures it at
  module load, so the first wins. The deploy rewrites `dev.env` from the workflow's values, so this
  was a fact the deploy could have changed; it did not.
- **Voice Studio is off and the generation worker is disabled** by the *absence* of their settings
  (`0 0` lines in both `app.env` and `dev.env`), not by an explicit `false`. The 404
  `VOICE_STUDIO_OFF` is returned by `voiceStudioRoutes.js:53` *before* auth, so the ADMIN gate on
  those routes is still unexercised while the flag is off — that remains untested, by decision.
- `episode-api restarts 14` is cumulative over the box's life, not this deploy's; `startOrRestart`
  increments it once. `episode-worker restarts 1` alongside a steady `online` is not a crash loop.

`up=418 down=0` matches the pre-install preflight's `418 applied; 0 of this commit's still to apply`
and the install's `pending before: 0 / MIGRATIONS OK: nothing pending; no migration run.` No
migration ran against the development database.

Rollback target: the previous tree at `/home/ubuntu/episode-metadata.prev` is
`b12526fe8586c3cb6b75dad9de7aacca133a0803`, the base PR #4021 merged onto. No stray `.next`,
`.failed` or `.bad` trees.

### One item not verified

**Whether the five temporary deployment artifacts under `s3://episode-metadata-storage-dev/deploys/dev/5cb756789dad…/` were removed is UNVERIFIED.** The workflow's "Cleanup S3 deploy objects" step
concluded `success`, but that step runs `aws s3 rm --recursive … || true` with `--only-show-errors`,
so its silence and its success are both compatible with a no-op. `aws s3 rm --recursive` enumerates
before deleting, and the deploy role carries an implicitDeny on `s3:ListBucket`, so the delete may
have found nothing to iterate. A single `aws s3 ls s3://episode-metadata-storage-dev/deploys/dev/
--recursive` from an authorized session settles it; it has not been run. An `AccessDenied` on that
listing would leave cleanup unverified rather than show that objects remain. No IAM or bucket-policy
change is proposed for this. No media is at risk either way: the deploy role is denied Get, Put and
Delete against production media objects, which IAM policy simulation established.

### Standing

Main's post-merge Validate run **47844391099** on `db4c94ff2697ebc7913a1263932b6dc535912a09` is
`completed success`, all six jobs green, which makes `db4c94ff2` selectable by
`select-deploy-commit.sh` as a future deploy or rollback target.

Nothing merged into `main` from D5b. No production deployment. No manual PM2 action outside the
workflow. No AWS or IAM change. No Voice Studio feature-flag change. No synthetic fixture records or
uploads. Production untouched. Phase 1C remains **NO-GO**: D5a, D5b-prod P1-P3, PRE-1 and the
remaining production gates are open, and P4 is NOT TESTED by decision.

---

## Amendment: the one unverified item is now resolved -- S3 cleanup VERIFIED (Evoni, 2026-12-07)

This amends the section above, "D5b development deployment: succeeded, and verified on the box",
which recorded the temporary deployment artifacts as UNVERIFIED. They are now verified removed. That
section is left as written; this is the later reading.

`aws s3 ls s3://episode-metadata-storage-dev/deploys/dev/ --recursive` first returned no output with
`exit=1`, which is ambiguous on its own: for `aws s3 ls`, exit 1 is the CLI's "no objects matched the
path", but it is also what an error written to stderr would leave behind. Two explicit `s3api`
reads settled it, both from `arn:aws:iam::637423256673:user/evoni-admin`:

```
$ aws s3api list-objects-v2 --bucket episode-metadata-storage-dev --prefix deploys/dev/ --query "KeyCount" --output text
None
exit=0

$ aws s3api list-objects-v2 --bucket episode-metadata-storage-dev --max-keys 3 --query "KeyCount" --output text
3
exit=0
```

The first call **succeeded** -- `exit=0`, no `AccessDenied` -- and returned no keys under the prefix.
`None` rather than `0` is the CLI rendering a field absent from the response: S3 returned no
`Contents` at all. The second is the positive control, and it is what makes the first meaningful
rather than merely silent: the same credential lists this bucket, so an empty answer for the prefix
is an empty prefix and not a suppressed failure.

Conclusion: the five artifacts of run 47845321398 under `deploys/dev/5cb756789dad.../`, and anything
left by earlier development deploys, are gone. The prefix is empty. The earlier `exit=1` from
`aws s3 ls` was genuine emptiness, not a hidden error.

This also retires, for this purpose, the `s3:ListBucket` implicitDeny question raised against the
deploy role: whether or not `aws s3 rm --recursive` could enumerate under that role, the prefix is in
fact empty, so no artifact remains either way. No IAM or bucket-policy change was made or is
proposed. Only counts were read; no key name, no object and no credential was printed.

All thirteen post-deployment items are now answered. Nothing else about the deployment's standing
changes: the deployed and running revision is still
`5cb756789dad23383dd8001dc4ec8132340bd0b2`, this commit is documentation-only, and Phase 1C remains
**NO-GO**.
