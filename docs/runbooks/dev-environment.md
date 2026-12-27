# Dev environment: local Postgres with a copy of production data

The dev box (`episode-dev-backend`, `i-016395bb5f7a51a0b`) runs its own PostgreSQL holding a restored copy of production's `episode_metadata`. Production and RDS are only ever read. Set up under Task #3715 (2026-11-05).

Task #3716 (2026-11-05) pointed the dev app at this database, removed every stored production credential from the box, and installed current `main`. A one-tap refresh workflow is Task #3717. Task #3781 (2026-11-10) reopened the app at `https://dev.primepisodes.com` behind nginx and TLS, signing in against production's Cognito pool: see *Dev app* and *The public dev site* below.

## What is on the box

| Thing | Where |
|---|---|
| PostgreSQL 17 (PGDG build, same major as RDS 17.x) | cluster `17/main`, port 5432, `listen_addresses = 'localhost'` (bound to `127.0.0.1` only) |
| Box-specific settings | `/etc/postgresql/17/main/conf.d/10-dev-box.conf` (written by `install-local-postgres.sh`) |
| Apt source | `/etc/apt/sources.list.d/pgdg.list`, key `/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc` (fingerprint `B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8`) |
| Local database | `episode_metadata`, owned by local role `episode_dev` |
| Local credentials | `/home/ubuntu/.config/episode-dev/local-db.env` (mode 600, owner `ubuntu`): `LOCAL_DB_HOST`, `LOCAL_DB_PORT`, `LOCAL_DB_NAME`, `LOCAL_DB_USER`, `LOCAL_DB_PASSWORD`. The password is random, generated on the box, and never printed. |
| Scripts | `/home/ubuntu/dev-db/bin/` (copies of `scripts/dev-db/*.sh`), plus `/home/ubuntu/dev-db/migrations/20261104170000-create-data-correction-log.js` |

Nothing listens on a public interface. `ss -ltnp` shows `127.0.0.1:5432` only, and `ufw` is inactive, so the bind address is the protection. The security group was not changed.

## Scripts

### `scripts/dev-db/install-local-postgres.sh` (root, idempotent)

Adds the PGDG apt source, installs `postgresql-17` and `postgresql-client-17`, writes the localhost-only config, and creates the `episode_dev` role and the credential file. The password reaches `psql` as a variable on stdin, never on a command line.

```bash
sudo bash /home/ubuntu/dev-db/bin/install-local-postgres.sh
```

### `scripts/dev-db/refresh-dev-db.sh` (root)

1. Refuses to run if `episode-api` or `episode-worker` is online in pm2.
2. Reads the RDS connection from Secrets Manager `episode-metadata/dev/refresh-readonly` (override with `DB_SECRET_ID`) through the app's own loader, `scripts/print-db-env.js`, into the process environment only. That secret holds the read-only role `dev_refresh_ro` (`scripts/dev-db/sql/dev-refresh-ro-role.sql`, Task #3716). It has SELECT on every table and sequence except `data_correction_log`, no write privilege, read-only sessions and a connection limit of 2. The dev box role reads it through the inline policy `dev-refresh-readonly-secret-read`. Until 2026-11-05 the refresh used the application's login (`episode-metadata/dev/database`, `episode_app_dev`).
3. Runs `pg_dump -Fc --no-owner --no-acl`, which reads in a read-only transaction, excluding `public.data_correction_log`. The application role has no SELECT on that table by design (#3709). It is recreated **empty** from its own migration, and its `SequelizeMeta` row comes across in the dump.
4. Restores into a fresh `episode_metadata_restore`, as `episode_dev`.
5. Clears the session/token tables in `CLEAR_TABLES`. That is `teleprompter_remote_sessions` today: it has `token_hash` and is cleared on every restore. Auth is Cognito, so the database has no user, session or refresh-token tables. The other name matches (`session_briefs`, `therapy_pending_sessions`, `character_secrets`, the `*secret_connections` columns, the `ai_usage_logs.*_tokens` counts) are story or app data and are kept (Evoni, 2026-11-05).
6. Compares exact per-table row counts against RDS, counted right after the dump, and exits non-zero on any difference.
7. Only then drops the old local `episode_metadata` and renames the restore into place. A failure at any earlier step leaves the existing local copy untouched.

The dump file lives in a `mktemp -d` directory (mode 750, group `postgres`) and is deleted right after the restore. The script prints step names, sizes, counts and table names only, never a credential, hostname or row of data.

```bash
sudo bash /home/ubuntu/dev-db/bin/refresh-dev-db.sh
```

Over SSM, run it with `bash -c '…'` if you add pipes, because `AWS-RunShellScript` runs `sh`.

## First run (2026-11-05)

| Step | Result |
|---|---|
| RDS | 17.9, `episode_metadata` 42 MB, 236 public tables |
| Dump | 3.6 MB, 1 s |
| Restore | 4 s |
| Row counts | 235 of 235 tables match (the 236th is `data_correction_log`, recreated empty); 5814 rows on both sides |
| Cleared | `teleprompter_remote_sessions`: 0 → 0 |
| Local database | `episode_metadata`, 37 MB, owner `episode_dev` |

## Dev app

| Thing | Where / value |
|---|---|
| App tree | `/home/ubuntu/episode-metadata`, a git checkout of the installed commit (`git -C … rev-parse HEAD`). The July tarball tree is kept as `/home/ubuntu/episode-metadata.prev` for rollback. |
| Settings | `/home/ubuntu/episode-metadata/.env` is a symlink to `/home/ubuntu/.config/episode-dev/dev.env` (mode 600), written by `install-dev-app.sh`: the preserved app settings (`app.env`), the local DB login, `DB_SSL=false`, `HOST=127.0.0.1` and `NODE_ENV=production`. `ecosystem.dev.config.js` also pins the API to `NODE_ENV=production` with `DB_POOL_MAX=10`, and the worker to `development`. |
| Processes | pm2 `episode-api` (port 3002, **bound to 127.0.0.1**) and `episode-worker`, from `ecosystem.dev.config.js`; saved with `pm2 save`. **The dev worker is off by default** (issue #3714): it prints "Generation worker is disabled" and does nothing unless the dev `.env` sets `GENERATION_WORKER_ENABLED=true` (exactly `true`) and it is restarted with `pm2 restart episode-worker --update-env`. Switched on, it uses the local `episode_dev` login; the production worker's credential file is not used on the dev box. |
| Database | local `episode_metadata` as `episode_dev` over `127.0.0.1` only. The box holds no production database credential. Its only production access is `episode-metadata/dev/refresh-readonly` (read-only `dev_refresh_ro`), used by the refresh. |
| nginx | **enabled.** Sites `dev-site-http.conf` (80: certificate challenge and redirect) and `dev-site-https.conf` (443: `frontend/dist`, and `/api/` and `/health` proxied to `127.0.0.1:3002`), installed from `scripts/dev-db/nginx/` by `scripts/dev-db/setup-dev-nginx.sh`. The July site file is kept, out of use, as `/etc/nginx/sites-available/episode.retired-20261110T204009Z`. |
| Memory | 1.9 GiB RAM + 1 GiB swap (`/swapfile`, in `/etc/fstab`). |
| Cognito | `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID` and `COGNITO_REGION` in `app.env` are **production's** pool and app client (Evoni, 2026-11-10; no dev pool). The client has no secret, so the box holds none. Login is server-side `InitiateAuth` (`USER_PASSWORD_AUTH`): there are no callback URLs to register. |
| Not configured | Every AI/media API key, S3 bucket names, email. AI features return 503. `JWT_SECRET` is a dev-only value. |
| AWS access | The box role `episode-dev-backend-role` can read (`s3:GetObject`, `s3:ListBucket`) the five `-dev` buckets and cannot write or delete in them (Evoni, 2026-11-10). Production keeps its media in `episode-metadata-storage-dev` and `episode-metadata-thumbnails-dev`, so uploads, generated thumbnails and media deletes fail on dev with `AccessDenied`; reading existing media works. **Out of date in part (noted 2026-12-10):** the Voice Studio windows of 2026-12-07 uploaded a WAV through the app on this box and read it back by signed link (`docs/audit/VoiceStudio_Phase1C_ReadinessVerification_Record_2026-12-07.md` §4, `…StageB_Window5_Amendment_2026-12-07.md` §1), so the app has a bucket it can write to. Which bucket, and the role's current policy, are not recorded in this repository and have not been re-read; this row and the "Not configured" row below describe 2026-11-10 until they are. |

### Installing a commit

The frontend is **built off the box**. Building it on the box hung the 2 GB instance on 2026-11-05.

```bash
# off the box, at the commit to install
cd frontend && npm ci && npx vite build && tar -C dist -czf ../dist.tar.gz . && sha256sum ../dist.tar.gz
```

Copy the tarball to the box (e.g. `/home/ubuntu/dev-db/dist-<sha>.tar.gz`, owned by `ubuntu`), then:

```bash
sudo REF=<full sha> DIST_TARBALL=/home/ubuntu/dev-db/dist-<sha>.tar.gz DIST_SHA256=<sha256> \
  bash /home/ubuntu/dev-db/bin/install-dev-app.sh
```

The installer refuses while the app is online, with under 2.8 GiB RAM+swap, or with under 2,048 MiB of free disk (`MIN_FREE_MIB`). It applies pending migrations to the local database only, then swaps trees. `deploy-dev-box.sh` also needs `MIGRATIONS_FILE` (the commit's migration file names, one per line) for its preflight; the installer alone does not.

**A failed migration installs nothing.** The migration step is `scripts/dev-db/migrate-local-db.sh`, run on the staged tree before the swap. It reads the ledger with `scripts/check-pending-migrations.js` (the check the production Deploy workflow uses), runs `db:migrate` when files are pending, and reads the ledger again. If `db:migrate` fails, if anything is still pending, or if the ledger cannot be read, the installer exits 1 before the swap: the live tree and the running app are as they were, `deploy-dev-box.sh` restarts the existing tree, and the Deploy to Development run fails. The log has a `MIGRATION FAILED` or `MIGRATION INCOMPLETE` line and sequelize's own `ERROR` line; a good run has `MIGRATIONS OK`. A healthy `/health` says nothing about migrations.

- A migration that runs in one transaction is rolled back whole. Migrations that finished before the failing one stay applied, under the old code.
- The staged tree stays at `episode-metadata.next` until the next install removes it.
- The rollback tree (`episode-metadata.prev`) is kept until the swap (since 2026-11-13; before that it was removed at the start of every install, so a failed install left nothing to roll back to). After a failed migration both the live tree and `.prev` are as they were. Start afterwards:

```bash
sudo -u ubuntu -H bash -lc 'cd ~/episode-metadata && pm2 start ecosystem.dev.config.js --only episode-api,episode-worker && pm2 save'
ss -ltn | grep 3002   # expect 127.0.0.1:3002 only
```

Rollback: stop both, `mv episode-metadata episode-metadata.bad && mv episode-metadata.prev episode-metadata`, start.

## Deploying a chosen commit, and rolling back (2026-11-13)

*Deploy to Development* (`.github/workflows/deploy-dev.yml`) has one optional input, `commit`.

| `commit` | What is installed |
|---|---|
| empty | The commit the run was dispatched on, as before. |
| a full 40-character sha | That commit, if `scripts/dev-db/select-deploy-commit.sh` accepts it. This is the redeploy and the rollback. |

A selected commit is accepted only when all of these hold; otherwise the run stops in its first job and nothing reaches the box:

1. It is a full, lowercase, 40-character sha.
2. The run was dispatched on `main`. The workflow, its environment rules and the on-box scripts are then `main`'s, whatever commit is installed.
3. The commit is on `main`.
4. `main`'s CI passed for exactly that commit: one Validate run on a push to `main` whose Tests, Route Validation and Cost Exposure Audit jobs all succeeded. Nothing is re-run in its place.

What does not change with the input: the instance (tag `Name=episode-dev-backend`), the GitHub environment `development`, the role `episode-gha-deploy-dev`, and the staging prefix `deploys/dev/` in `episode-metadata-storage-dev`.

**Limits.** A commit from before 2026-11-11 (#3795) has no `scripts/dev-db/migrate-local-db.sh`, and the installer refuses it. The on-box scripts are always the dispatched commit's, so the installer, preflight and verification are today's.

### The preflight (before anything is stopped)

`deploy-dev-box.sh` first runs `scripts/dev-db/preflight-dev-deploy.sh`, which only reads. A refusal ends the run with the dev app still running and both trees as they were.

| Check | Refuses when |
|---|---|
| Disk | under `MIN_FREE_MIB` (2,048 MiB) free on `/` |
| Memory | under `MIN_MEM_MIB` (2,800 MiB) of RAM + swap |
| Schema | the local database has applied a migration that the commit does not have (a rollback across a migration); an applied name or a file name of the commit is in neither naming convention; the commit has a file named on the retired list; or the ledger cannot be read |

Migrations the commit has and the database lacks are not a refusal: the installer applies them before the swap, as before.

**Schema and rollback.** With no migration between the installed commit and the one selected, installing the earlier commit is a complete rollback of the code. Data the newer code wrote stays in the local database; older code ignores JSON keys it does not know. Across a migration the preflight refuses, because this workflow never runs a down-migration. The choices are to fix forward, to recover from the checkpoint the deploy took before migrating (Recovery, below), or to refresh the dev data, which replaces the whole local database and erases test records. The refresh is the last of the three, not the first: it is a working copy of production, not a recovery point.

**How names are compared** (`preflight-dev-deploy.sh`, `NAME_RE` and `RETIRED_APPLIED`). Exactly as the ledger and the commit give them: nothing is renamed, trimmed or given a missing `.js`, and the ledger is never written. Two conventions are recognised, the ones `src/migrations` uses: a 14-digit prefix (403 files on 2026-11-21) and an 8-digit prefix (3 files). A name in neither, applied or in the commit, is a refusal, never skipped.

**The nine retired names.** The dev database is a copy of production's, so its ledger keeps names from before the first commit this workflow can install (2026-11-11, PR #3795). Read on 2026-11-21 with one read-only query (`SELECT name FROM "SequelizeMeta"`; Evoni's approval of that day): 415 rows, of which 406 are the files on `main` (nothing pending), and 9 are in no selectable commit. No row lacked `.js`, none had another prefix shape, and there were no duplicates. Without an exception those nine would refuse every deploy, so the preflight sets aside exactly these names, and prints each one when it does:

| Applied name | Where it went |
|---|---|
| `20260208000000-create-lala-formula.js` | on `main` as `20260208000002-create-lala-formula.js` |
| `20260307140000-create-franchise-knowledge.js` | on `main` as `20260307210000-create-franchise-knowledge.js` |
| `20260315000000-add-relationship-engine-columns.js` | on `main` as `20260615000000-add-relationship-engine-columns.js` |
| `20260315100000-add-expanded-world-character-columns.js` | on `main` as `20260615120000-add-expanded-world-character-columns.js` |
| `20260320000000-create-scene-sets-and-angles.js` | on `main` as `20260625000000-create-scene-sets-and-angles.js` |
| `20260710000000-create-generation-jobs.js` | on `main` as `20260323000000-create-generation-jobs.js` |
| `20260311200000-create-story-calendar-system.js` | no file of that name on `main` |
| `20260306100000-create-episode-orchestration-tables.js` | no file of that name on `main`, and none found in its history |
| `20260627000000-add-base-still-url.js` | only in the root `migrations/` tree, which does not run |

What that exception does and does not show: none of the nine is a file in any selectable commit, so setting them aside cannot hide a difference between two of those commits. It does not show that the schema those nine once made is what today's code expects; the preflight never could. The match is by whole name only. Any other applied name the commit lacks is refused, including the 16 other names that have left `src/migrations` and are not in the ledger. A commit that has one of the nine as a file is refused until the list is reviewed.

**Known limit: a failed start after a migration.** The installer applies the new commit's migrations before the swap. If the new app then fails `deploy-dev-box.sh`'s verification, the previous tree is put back and started against the newer schema. Nothing undoes the migration, and the preflight cannot foresee it. Until that has had its own safety review, a commit that adds a migration is not deployed to dev (Evoni, 2026-11-21); the select step prints how many migration files `main` has that the commit lacks, and the preflight prints how many are still to apply.

### Rolling back

1. **A deploy that fails its own verification** puts the previous tree back by itself (`deploy-dev-box.sh`).
2. **By workflow:** Actions, *Deploy to Development*, Run workflow on `main`, with `commit` set to the sha to return to. The last successful deploy's sha is in that run's summary.
3. **By hand, on the box** (needs a shell): stop both, `mv episode-metadata episode-metadata.bad && mv episode-metadata.prev episode-metadata`, start (the commands are under *Installing a commit*). `.prev` holds the commit installed before the current one.

## Recovery (checkpoint before migration)

**What exists.** `checkpoint-local-db.sh` takes a recovery point of the local
database before any migration runs; `restore-local-db.sh` restores one into a
nominated verification database and reports six verdicts. Neither deletes
anything. The deploy workflow delivers and runs only the first. **The restore
script is not delivered by the workflow and is never run by a deploy**: it is
an operator capability, and running it is authorized separately, one action at
a time.

**Where the checkpoint goes.** `DEV_CHECKPOINT_DIR`, outside the application
checkout, mode 700, owned by the account the checkpoint runs as. The deploy
does not create it: the preflight refuses if it is absent, because its
ownership and mode are decisions, not defaults. A checkpoint holds every row
of the database.

**Configuration has no defaults.** `DEV_CHECKPOINT_MIN_FREE_MIB`,
`DEV_CHECKPOINT_SIZE_FACTOR_PCT`, `DEV_PG_MAJOR`, `DEV_DB_NAME`, `DEV_DB_OID`,
`DEV_DB_OWNER`, `DEV_DB_PORT`, `DEV_DB_HOST`, `DEV_CHECKPOINT_DIR`,
`DEV_CHECKPOINT_OWNER`, `DEV_VERIFIED_CHECKPOINT_DIR`,
`DEV_VERIFIED_CHECKPOINT_AUTHORIZATION`. Any one unset refuses a deploy that
would migrate. A guessed threshold is not a control, and there is deliberately
no age rule on the owner's restoration verification: how long one stays good is
your policy, not a number this script invents. An older verification is not
quietly read as covering a newer checkpoint — it never covers one, at any age.

**Each execution has its own identity.** The deploy directory is named after the
revision, and the same revision is deployed to dev more than once, so without an
attempt identity a re-run would find the previous attempt's migration-state
record exactly where its own belongs. `DEPLOY_ATTEMPT_ID` is the workflow's
`run_id-run_attempt`; the record carries it, the state file is named with it,
and a record for another revision or another attempt reads as `UNKNOWN`.

**Six things kept apart, and what follows from them.** The pre-migration gate
prints: (1) recovery capability validated with synthetic fixtures, (2)
restoration of this database verified earlier by the owner, (3) integrity of the
checkpoint just created, (4) **restoration of the checkpoint just created — not
established**, (5) authorization to migrate — **refused, because 4 is required
and absent**, (6) authorization to perform an actual recovery — not given. Four
does not follow from two: matching database identity, however recent, says
nothing about this archive.

**So, plainly: a deploy carrying a pending migration does not migrate.** It
takes the checkpoint, verifies the checkpoint's integrity, prints the six items
and stops, with the app left as it was and the checkpoint kept and named. Items
1, 2 and 3 are real evidence; none of them is 4, and this script does not let
them stand in for it. There is deliberately **no flag, variable or argument**
that turns the refusal off — an override would be the same substitution under
another name. A deploy with no pending migration is unaffected: the stage does
not run for it, and such a deploy completes as it always did.

Moving a migration forward therefore takes one of two owner decisions, neither
of which a deploy can make: restore and verify the checkpoint it just took, or
decide explicitly and separately to accept migrating without that evidence.

**One execution at a time.** Besides the attempt identity, each execution writes
its own `execution_id` (a pid and a timestamp, not a secret) into the record,
and the deploy checks it. A second run of the same attempt is a different
execution: it reads the first one's record as `UNKNOWN`, and if that record says
`BEGUN`, `FAILED` or `COMPLETED` it refuses to write over it rather than
starting again on top of it.

**Transitions are named, not ranked.** Only `NOT_BEGUN→NOT_BEGUN`,
`NOT_BEGUN→BEGUN`, `BEGUN→COMPLETED` and `BEGUN→FAILED` are permitted.
`COMPLETED` and `FAILED` are both terminal and neither can become the other: a
failed migration cannot be re-recorded as finished, nor a finished one as
failed.

**Two stages, and they are not the same check.**

1. *Preflight*, before the app is stopped: configuration present, the
   checkpoint script's sha256 is the reviewed one, the directory exists with
   the right owner and mode and is outside the checkout, there is room, and the
   owner's restoration verification is on file and inside its age limit.
2. *Pre-migration*, after the app is stopped and before `db:migrate`: the
   checkpoint is created, then its **result** is verified — manifest present,
   archive digest matching that manifest, recorded database identity matching
   the configured database — and it is associated with the deploy's revision.

**What the gate does not establish.** Neither stage establishes that a
checkpoint can be restored. A dump that was created, whose digest matches and
whose table of contents reads, is not a restoration test. The reviewed script
digests, the archive listing and the synthetic validation are evidence about
the *capability*, not about the archive taken a moment ago. The GitHub
`development` environment approval is approval to deploy; it is not approval of
a checkpoint.

**So restoration verification is yours.** The deploy requires a standing,
owner-performed restoration verification of *this* database, named in
`DEV_VERIFIED_CHECKPOINT_*`, whose recorded database, oid, port, owner and
server major must match the fresh checkpoint's. Without it, the migration is
refused — there is no bypass, and no deploy creates a second copy of the data
to test itself with.

**Migration state, and why the previous tree is not always restarted.** The
installer records one of `NOT_BEGUN`, `BEGUN`, `COMPLETED`, `FAILED` in
`migration-state.txt` in the deploy directory, flushed to disk, and
`deploy-dev-box.sh` reads that file — never the log. A missing or unreadable
record is `UNKNOWN`, which is **not** evidence that no migration ran.

Only `NOT_BEGUN` lets the previous application tree be put back and started, as
it always was. In the other four the deploy fails closed: the application is
stopped, the stop is checked and reported honestly, and **the dev app stays
offline** rather than running older code against a schema it was not written
for. The ledger is not consulted for this: a migration can run DDL or DML and
fail before its ledger row is written, and a statement that cannot run inside a
transaction stays applied when a later one fails, so counting applied
migrations cannot tell a changed database from an unchanged one.

**Recovery itself is a separate decision.** No deploy restores a database,
reverses a migration, renames or replaces a database, deletes a checkpoint or
refreshes from production. After a fail-closed stop the recovery point is named
in the log; what happens next is yours to authorize.

**Not settled yet.** PostgreSQL 17 recovery is unvalidated (validation was on
16.15). Capacity thresholds need one measurement on this box. Encryption at
rest, retention and deletion are undecided; nothing prunes.

## Disk

The root volume is 20 GB. Measured on 2026-11-20, after that day's deploy, with the live and rollback trees both present: about 12 GB free.

One application tree is about 700 MiB (`node_modules` 550 M, `dist` 10 M), measured from the deploy logs of 2026-11-11 and 2026-11-12, when the volume was about 8 GB:

| Moment, on the 8 GB volume | Free on `/` |
|---|---|
| Before a deploy, live and rollback trees present | 414 M, then 404 M (95% used) |
| After the old rollback tree was removed | 1.1 G |
| After the new tree was staged | 414 M, then 404 M |

It fitted then only because the rollback tree was deleted first, which left a failed install with nothing to roll back to.

**Threshold: 2,048 MiB free before a deploy.** An install keeps the rollback tree and adds one tree (about 700 MiB), leaving about 1.3 GiB of margin. The preflight and the installer both enforce it. At about 12 GB free it passes; at the 2026-11-12 level it refused.

Up to four trees can be on disk: live, rollback (`.prev`), one being staged (`.next`), and one kept from a failed verification (`.failed`, replaced by the next failure). If space runs short, it can be freed (npm cache, logs, a leftover `.next` or `.failed` tree), each a delete for Evoni to approve. Never remove: `episode-metadata`, `episode-metadata.prev`, `~/.config/episode-dev/`, `/home/ubuntu/dev-db/`, the PostgreSQL data directory, `/etc/letsencrypt`, the nginx site files, `~/.pm2/dump.pm2`, `/swapfile`.

## The public dev site (Task #3781, 2026-11-10)

`https://dev.primepisodes.com` is the dev box. nginx is the only public way in; the app keeps listening on `127.0.0.1:3002`.

| Thing | Value |
|---|---|
| DNS | Route 53 zone `primepisodes.com`: `dev.primepisodes.com` A record to the dev box's Elastic IP (TTL 300). Before 2026-11-10 it pointed at the prod box and returned 502. |
| Security group | `episode-dev-backend-sg`: inbound 80 and 443 from `0.0.0.0/0`, 22 from Evoni's IP. **Never 3002 or 5432.** |
| Certificate | Let's Encrypt, HTTP-01 through `/var/www/certbot`, account registered without an email address. `certbot.timer` renews it; `/etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh` reloads nginx afterwards. The self-signed certificate from July is kept at `/etc/letsencrypt/not-certbot-dev.primepisodes.com-20261110T205050Z`. |
| Reachable paths | `/` and `/assets/` from `frontend/dist`; `/api/` and `/health` from the app. Every other path gets `index.html`: the app's `/uploads`, `/ping`, `/_diag/health` and `/admin/queues` are not proxied. |
| Who can sign in | Every user of production's Cognito pool (self sign-up is off). |

### Why the API must run as production

With any other `NODE_ENV` the app returns stack traces in error responses to anyone, skips the login and refresh rate limits (`loginLimiter`, `refreshLimiter` in `src/routes/auth.js`), and sets cookies without `Secure`. Three things keep it at production:

1. `install-dev-app.sh` writes `NODE_ENV=production` into `dev.env`. The value in pm2's env is not enough by itself: the box has no `ANTHROPIC_API_KEY`, and `src/routes/memories/*.js` call dotenv with `override` when that key is unset, so `.env` replaces pm2's value during startup.
2. `ecosystem.dev.config.js` pins `NODE_ENV: 'production'` for `episode-api`.
3. `deploy-dev-box.sh` fails a deploy, and `setup-dev-nginx.sh` refuses to run, unless `/health` reports `"environment":"production"`.

The worker stays `development`: as production it refuses to start with a database password in its environment (`src/workers/workerStartup.js`).

As production the API uses the production database config. `DB_POOL_MAX=10` keeps its pool under the local PostgreSQL's 30 connections, `DB_SSL=false` keeps the main pool off TLS, and `scriptsService` connects with TLS to the same local server.

### Setting it up again

```bash
# on the box, as root, from a checkout or copy of scripts/dev-db/
bash setup-dev-nginx.sh                                    # port 80 only, or 80 + 443 when the certificate exists
ISSUE_CERT=1 CERTBOT_AGREE_TOS=yes bash setup-dev-nginx.sh # first certificate on a box with no Let's Encrypt account
```

The first certificate needs DNS pointing at the box and port 80 open. `CERTBOT_AGREE_TOS=yes` agrees to Let's Encrypt's Subscriber Agreement, which is Evoni's decision.

### Checks

```bash
# from another public address
curl -s https://dev.primepisodes.com/health                # 200, "environment":"production"
curl -s -o /dev/null -w '%{http_code}\n' https://dev.primepisodes.com/api/v1/shows   # 401 without a token
timeout 6 bash -c 'echo > /dev/tcp/<dev box address>/3002' # must fail; the same for 5432
# on the box
ss -ltn | grep -E ':(3002|5432) '                          # 127.0.0.1 only
certbot renew --dry-run --cert-name dev.primepisodes.com
```

### Closing it again

`systemctl disable --now nginx` on the box stops the public site and leaves the app running on loopback. Removing the 80 and 443 rules from the security group closes it at the network.

### The prod box's old dev site (retired 2026-11-10)

The prod box's nginx had a `dev.primepisodes.com` site in `/etc/nginx/sites-enabled/episode`. Evoni had it retired on 2026-11-10: the file was moved, whole, to `/etc/nginx/sites-available/episode.retired-dev-20261110T212130Z`, and nginx there no longer listens on 443.

That file also held the port 80 catch-all that answers 404 to any other host name. It is kept as `/etc/nginx/sites-enabled/default-404`. Keep it: without the catch-all, `episode-prod` would become the default site and answer every host name from `/var/www/html`, a frontend build from September 2026.

When the file was retired, the load balancer still had a `primepisodes-frontend` target group pointing at this port, unhealthy because of that 404. Evoni removed the group the same day and made the load balancer's port 80 listener redirect to HTTPS (`docs/reads/2026-11-10-load-balancer-targets.md`), so the load balancer no longer sends anything to the prod box's port 80. She also removed the prod box security group's inbound rules for 80 and 443 (22:02 UTC): the box accepts only 3000 from the load balancer's security group and 22 from her address, so its nginx is not reachable from outside at all.

## Refresh workflow (Task #3717)

`.github/workflows/refresh-dev-data.yml` (Actions → *Refresh dev data* → Run workflow) refreshes the local database from production in one tap. It runs the SSM document `EpisodeDevRefresh`, which takes no parameters and runs `scripts/dev-db/refresh-dev-box.sh` from the deployed tree:

1. Stop the dev app.
2. Run `refresh-dev-db.sh` (dump as `dev_refresh_ro`, restore, clear, compare, swap).
3. Start the app and verify loopback-only and healthy.
4. `pm2 save`.

**Public logs.** The repository is public. The runner never sees a credential (the box reads `episode-metadata/dev/refresh-readonly` itself), and no artifacts are uploaded. The workflow log shows only the on-box summary: step names, exit code, *tables match* / *rows match* yes/no, and how many session/token tables were cleared. The full refresh output stays on the box in `/var/log/dev-refresh/` (root, mode 600, last 10 kept).

The refresh script must be in the **deployed** tree. It ships once this lands on `main` and the dev box is redeployed.

### One-time AWS / GitHub setup (Evoni; gated)

1. **SSM document** (us-east-1), from this repository's file:

```bash
aws ssm create-document --name EpisodeDevRefresh --document-type Command --document-format JSON --content file://scripts/dev-db/ssm/EpisodeDevRefresh.json
```

   Later changes: `aws ssm update-document … --document-version '$LATEST'`, then `aws ssm update-document-default-version`.

2. **IAM role `episode-gha-refresh-dev`.** Trust: GitHub OIDC, this repository's `dev-refresh` environment only.

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Federated": "arn:aws:iam::637423256673:oidc-provider/token.actions.githubusercontent.com" },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": { "StringEquals": {
      "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
      "token.actions.githubusercontent.com:sub": "repo:angelcreator113/Episode-Canonical-Control-Record:environment:dev-refresh"
    } }
  }]
}
```

   Inline permissions. It can run **only** `EpisodeDevRefresh`, **only** on the dev box. It has no S3, no secrets and no `AWS-RunShellScript`.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "RunOnlyTheRefreshDocumentOnTheDevBox",
      "Effect": "Allow",
      "Action": "ssm:SendCommand",
      "Resource": [
        "arn:aws:ec2:us-east-1:637423256673:instance/i-016395bb5f7a51a0b",
        "arn:aws:ssm:us-east-1:637423256673:document/EpisodeDevRefresh"
      ]
    },
    {
      "Sid": "ReadCommandResultsAndFindTheBox",
      "Effect": "Allow",
      "Action": ["ssm:GetCommandInvocation", "ssm:ListCommandInvocations", "ssm:DescribeInstanceInformation"],
      "Resource": "*"
    }
  ]
}
```

3. **GitHub environment `dev-refresh`** (Settings → Environments). Deployment branches: **`main` only**. **No required reviewers** (Evoni's choice, 2026-11-05): anyone who can dispatch workflows on `main` can start a refresh, and the refresh is read-only against production.

Undo: delete the role, the SSM document (`aws ssm delete-document --name EpisodeDevRefresh`) and the environment. Nothing else depends on them.

## Dev box operations a session runs

Under `docs/audit/F-Tools-5_AgentProductionAccess_Ruling_2026-10-31.md`, a session runs these when Evoni asks. The classes are in `DEVELOPMENT_WORKFLOW.md` §7.0. One request covers the whole sequence it names; the session reports each command with its output, and puts back every setting it changed before it says it is done.

A cloud session reaches the box through SSM (`AWS-RunShellScript` on `i-016395bb5f7a51a0b`) as `claude-code-ops`, and the dev site over HTTPS. It needs a working key in the cloud environment (`DEVELOPMENT_WORKFLOW.md` §2.7) and `dev.primepisodes.com` in the environment's allowed hosts.

| Sequence (one request) | Steps | Not part of it |
|---|---|---|
| **Deploy to dev** | Dispatch *Deploy to Development* on `main` (optionally with `commit`); watch the run; `/health` on the dev site must say `"environment":"production"`; report the installed commit | A commit that adds a migration (Evoni, 2026-11-21, above) |
| **Refresh dev data** | Dispatch *Refresh dev data*; read the summary (tables match, rows match) | Any other way of replacing the local database |
| **Restart the dev app** | `pm2 restart episode-api` as `ubuntu`; `ss -ltn` shows `127.0.0.1:3002` only; `/health` | `pm2 delete`, `kill` or `flush` (gated) |
| **Dev worker test** | Record the current setting; set `GENERATION_WORKER_ENABLED=true` in the dev `.env` without printing the file; `pm2 restart episode-worker --update-env`; run the test; put the setting back; restart again; confirm the log says the worker is disabled | Leaving the worker on; `pm2 save` with the test setting in place |
| **Open and close a feature gate** | The same shape as the worker test, for a flag in `dev.env` (the Voice Studio windows of 2026-12-07 and 2026-12-09 did this by hand) | A gate left open |
| **Reload dev nginx** | `nginx -t`, then `systemctl reload nginx`; `/health` through the public name | Editing site files outside a reviewed change to `scripts/dev-db/nginx/` |
| **Read the dev database** | `SELECT` statements through `psql` on the box, as `episode_dev` | Any write. `DROP`, `TRUNCATE`, unscoped `DELETE`/`UPDATE`, `psql -f` and `dropdb` are gated by the guard and are Evoni's to run |
| **Read the box** | Process list, ports, disk, memory, the installed commit, log tails with values masked | Printing `.env`, `dev.env`, `local-db.env` or `pm2 env` (F-Tools-5 §5) |

**Never in any sequence:** printing a secret; a delete (files, trees, the local database, S3 objects); a change to the security group, the instance or its role. Each of those is its own request, and the deletes need Evoni's explicit yes for that one action.

**Uploads on dev.** The existing path works: on 2026-12-07 a WAV was uploaded through the app's own authenticated upload on this box and read back by signed link (`docs/audit/VoiceStudio_Phase1C_ReadinessVerification_Record_2026-12-07.md` §4). What a cloud session lacks is an ADMIN sign-in to the app, not an upload system or an S3 permission, and none is to be added for it (Evoni, 2026-12-10). A session has no application login, so it cannot use the app's upload routes (the Voice Studio source upload in `src/routes/voiceStudioRoutes.js`, the footage upload in `src/routes/footage.js`, the scene-set angle upload in `src/routes/sceneSetRoutes.js`). Those need an ADMIN token from Evoni's own sign-in, and a token is a secret that never goes into a conversation. `claude-code-ops` cannot write to S3 either. Uploading test media to dev stays Evoni's action, through the app.

## Checks

```bash
ss -ltnp | grep 5432                       # expect 127.0.0.1:5432 only
sudo -u postgres psql -XAtc "show listen_addresses"
sudo -u ubuntu -H bash -lc 'pm2 jlist' | python3 -c 'import json,sys;[print(p["name"],p["pm2_env"]["status"]) for p in json.load(sys.stdin)]'
```

## Undo / removal

The local database holds production data, so removing it is a delete. Local-only, it does not touch RDS.

```bash
sudo -u postgres dropdb episode_metadata
```

To remove PostgreSQL entirely: `sudo apt-get purge postgresql-17 postgresql-client-17`, `sudo rm /etc/apt/sources.list.d/pgdg.list`, then delete `/home/ubuntu/.config/episode-dev/` and `/home/ubuntu/dev-db/`.
