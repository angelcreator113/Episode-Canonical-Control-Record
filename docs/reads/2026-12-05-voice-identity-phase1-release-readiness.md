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

# Phase A acceptance record: **PARTIAL**

Status as accepted by Evoni, 2026-12-05. Phase A stays **PARTIAL** until the
authenticated ADMIN browser checks are completed. The next action is that manual
acceptance, not another implementation phase.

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

## The four distinctions that must not be blurred

1. **Both status probes remain UNVERIFIED.** They are verified only when their
   **actual HTTP status and gate code are observed** — `404 VOICE_STUDIO_OFF`
   from `GET /api/v1/voice-studio/status`, and `404 VOICE_FROM_FOOTAGE_OFF` from
   `GET /api/v1/voice-footage/:episodeId/status`. Nothing else substitutes: not
   empty tables, not an unchanged schema, not the absence of a worker. No agent
   session has observed them. The footage gate is the conjunction
   `VOICE_FROM_FOOTAGE=on AND VOICE_STUDIO=on`, so its 404 names no single
   variable and is read together with the first probe.
2. **Script tab: read availability is checkable without making a recording;
   write availability remains UNTESTED.** Loading the Script tab and listing a
   clip (`GET /api/v1/script-voice-clips/:episodeId`) needs no write. Whether a
   write still succeeds — that it does not return 409 `VOICE_CLIPS_FROZEN` — is
   untested, and testing it means creating or altering a recording, which is not
   authorized. `script_voice_clips` is unchanged at 15 columns and
   `scriptVoiceClipRoutes` was not touched by this release; the freeze fires only
   while Voice Studio is on, so write availability follows from distinction 1
   rather than being independently shown.
3. **The Speech Voice panel and Lala's current binding require a live
   authenticated check.** `registry_characters` is unchanged at 210 columns, so
   the `speech_voice` column is intact, but an intact column is not a rendered
   panel, and **Lala's value was not read.** No dispatchable read-only check
   returns row values. It is not inferred here.
4. **The foreign key is supported, not directly queried.** The migration adds the
   column and `REFERENCES registry_characters(id) ON DELETE RESTRICT` in one
   `ALTER TABLE` inside one transaction, so 22 columns implies the constraint — a
   failure would have rolled back to 21. The identical statement is proven
   against PostgreSQL 17 in CI (`confdeltype = 'r'`). **It was not queried in
   production.** The `pg_constraint` statement in §10 settles it directly.

## Why the incomplete items are incomplete

One cause for distinctions 1–3: **no authenticated ADMIN session and no network
route to production** from a cloud agent session. A second, deliberate one for
the row value in 3 and the constraint in 4: the dispatchable read-only checks
report counts, names and schema shape — never row values, never constraint
definitions. Neither is a defect to work around, and no credential, network or
diagnostics change is proposed.

## Not done, and not authorized

Voice Studio and Voice From Footage remain switched off and unchanged; no worker
started; no ElevenLabs voice bound; no conversion; no AI Gateway change; no
recording created or altered; no further backend or frontend change. This
document's branch remains unmerged.
