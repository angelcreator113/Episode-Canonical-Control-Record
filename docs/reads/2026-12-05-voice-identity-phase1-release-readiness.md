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

*Derived, not measured:* the counts are still zero now. Every writer to these
tables is a `/api/v1/voice-studio` route, and all of them answer 404 unless
`VOICE_STUDIO=on` (see §7). No Voice Studio UI has ever been reachable in
production.

**Consequence for the release:** the migration adds a column to an empty table.
There is nothing to backfill, nothing to rewrite, and no row-level risk.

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

**Flags.** Diagnostics never prints the box's environment, so flag values are
not directly measurable. Derived from the code and from the data:

- `VOICE_STUDIO` is **not** `on`. `voiceStudioRoutes` answers every route with
  404 `VOICE_STUDIO_OFF` unless it is, and every Voice Studio table has zero
  rows, which could not be true of a studio that had ever been usable.
- `VOICE_FROM_FOOTAGE` gates the footage worker and its routes; untouched by
  this release, and the worker is not running.
- **This release introduces no new flag.** Every new code path sits behind the
  same `VOICE_STUDIO` gate.

**Landing state after deploy:** the column exists and is unused; the Dialogue
Library remains unreachable; producers see no change. Activation is a separate
decision.

## 8. Rollback procedure (data-preserving)

The release adds one nullable column to an empty table, so there is nothing to
undo in the data. The boundaries:

- **Preferred — revert the code, keep the schema.** Revert PR #4017 on GitHub,
  merge the revert, and run Deploy on it. The old code never selects
  `registry_character_id`, so it runs correctly against the migrated schema.
  A revert must **keep the migration file**: a range that deletes or changes one
  stops in Plan.
- **By hand on the box**, if the site must come back before a revert can be
  merged. As `ubuntu` in `/home/ubuntu/episode-metadata`:
  `git reset --hard 5e056ac7550b8ed9d2abd4781735ac5d4277ace1`, restore
  `frontend/dist` from the deploy step's `dist-backup-…`, then
  `pm2 restart episode-api-prod-hotfix` and check `/health`. Leave
  `episode-worker` and `episode-voice-worker` stopped.
- **Never run the migration's `down` as part of a rollback.** The runbook's rule,
  and it matters here even though `down` is narrow (it drops only this column):
  today the table is empty so it would lose nothing, but the moment any identity
  has been recorded it is destructive, and the code-only rollback never needs it.
- **Snapshot restore** (`deploy-b12526fe8586-…`) is only for *damaged data*. It
  creates a new instance, and it loses every write made since the snapshot was
  taken. An additive nullable column on an empty table cannot damage data, so
  this path should not be needed.
- **Not applicable:** the Camera Roll make-safety containment (runbook §6.1).
  Both the target and the rollback target are far past #3739.
- **The only destructive operation in the whole sequence** is step 14's pruning
  of older `deploy-*` RDS snapshots, which the workflow performs itself after a
  healthy deploy and which keeps the newest few.

## 9. ADMIN browser acceptance checklist

### Phase A — immediately after the deploy, flag still off

1. `https://primepisodes.com/health` → 200, `"status":"healthy"`,
   `"environment":"production"`, `"database":"connected"`.
2. Sign in as ADMIN. Open any episode, then `/episodes/:episodeId/voice`.
   Expect the switched-off state ("Voice Studio isn't switched on here.").
   No console errors.
3. Open a Registry Character's profile and confirm the speech-voice panel from
   #4016 still renders unchanged.
4. Open Producer Mode and one episode's script. Confirm nothing about the
   producer-facing pages has changed.
5. Confirm no new `ai_usage_logs` rows are attributable to any of the above.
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
