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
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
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

