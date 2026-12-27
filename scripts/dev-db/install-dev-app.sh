#!/usr/bin/env bash
# Install a given commit of this repository as the dev app on the dev box,
# wired to the box's local database. Run as root on the dev box (via SSM).
# It does not start the app (see docs/runbooks/dev-environment.md).
#
#   sudo REF=<full commit sha> DIST_TARBALL=/path/dist.tar.gz DIST_SHA256=<sha256> \
#     bash scripts/dev-db/install-dev-app.sh
#
# The frontend is built OFF the box (same commit, `npx vite build` in
# frontend/, then `tar -C dist -czf dist.tar.gz .`) and handed in as
# DIST_TARBALL. Building it on this 2 GB box exhausted memory and hung the
# instance on 2026-11-05.
#
# 1. Clones the public repository at REF into a staging folder and checks
#    the checked-out SHA equals REF.
# 2. npm ci (all dependencies: migrations need sequelize-cli; sharp and canvas
#    need their install scripts), then unpacks DIST_TARBALL into
#    frontend/dist after checking its sha256. Refuses with less than
#    MIN_MEM_MIB of RAM + swap (default 2800), and with less than
#    MIN_FREE_MIB of free disk (default 2048), before anything is removed:
#    the rollback tree is kept until the swap (Evoni, 2026-11-13).
# 3. Writes ~/.config/episode-dev/dev.env (mode 600): the preserved app
#    settings (app.env), the local database login (local-db.env),
#    DB_SSL=false, HOST=127.0.0.1 and NODE_ENV=production (app.env's own
#    NODE_ENV is ignored). The app's .env is a symlink to it.
#    Nothing in it is printed.
# 4. Applies pending migrations to the LOCAL database only
#    (scripts/dev-db/migrate-local-db.sh). If a migration fails, or anything
#    is still pending afterwards, it stops here: nothing is swapped.
# 5. Swaps the staging tree into /home/ubuntu/episode-metadata. The previous
#    tree is kept beside it as episode-metadata.prev for rollback.
#
# Refuses while episode-api or episode-worker is online. Task #3716.
set -euo pipefail
set +x

REF="${REF:?set REF to the full commit sha to install}"
REPO_URL="${REPO_URL:-https://github.com/angelcreator113/Episode-Canonical-Control-Record.git}"
APP_USER="${APP_USER:-ubuntu}"
# Overridable so the mock harness can drive this script without a real box.
HOME_DIR="${HOME_DIR:-/home/${APP_USER}}"
APP_DIR="${HOME_DIR}/episode-metadata"
STAGE="${HOME_DIR}/episode-metadata.next"
PREV="${HOME_DIR}/episode-metadata.prev"
CONF="${HOME_DIR}/.config/episode-dev"
DEV_ENV="${CONF}/dev.env"
DIST_TARBALL="${DIST_TARBALL:?set DIST_TARBALL to a frontend/dist tarball built off the box}"
DIST_SHA256="${DIST_SHA256:?set DIST_SHA256 to the sha256 of the tarball}"
MIN_MEM_MIB="${MIN_MEM_MIB:-2800}"
# One install adds a tree of about 700 MiB while the live and rollback trees
# both stay (measured 2026-11-11 and 2026-11-12); the rest is margin.
MIN_FREE_MIB="${MIN_FREE_MIB:-2048}"

step() { echo "== $*"; }
as_app() { sudo -u "$APP_USER" -H bash -lc "$1"; }
free() { df -h / | awk 'NR==2{print $4" free ("$5" used)"}'; }

[ "$(id -u)" -eq 0 ] || { echo "must run as root" >&2; exit 1; }
[[ "$REF" =~ ^[0-9a-f]{40}$ ]] || { echo "REF must be a full 40-character commit sha" >&2; exit 1; }
for f in "$CONF/app.env" "$CONF/local-db.env" "$DIST_TARBALL"; do [ -s "$f" ] || { echo "missing $f" >&2; exit 1; }; done
echo "$DIST_SHA256  $DIST_TARBALL" | sha256sum -c --quiet - || { echo "DIST_TARBALL sha256 mismatch" >&2; exit 1; }

step "memory guard (RAM + swap >= ${MIN_MEM_MIB} MiB)"
MEM_MIB=$(awk '/^MemTotal:/{m=$2} /^SwapTotal:/{s=$2} END{print int((m+s)/1024)}' /proc/meminfo)
echo "RAM+swap: ${MEM_MIB} MiB"
[ "$MEM_MIB" -ge "$MIN_MEM_MIB" ] || { echo "refusing: ${MEM_MIB} MiB < ${MIN_MEM_MIB} MiB; add swap first (docs/runbooks/dev-environment.md)" >&2; exit 1; }

# Before anything is removed or staged. deploy-dev-box.sh asks the same in its
# preflight, before it stops the app; this is for an install run by hand.
step "disk guard (free on / >= ${MIN_FREE_MIB} MiB)"
FREE_MIB="$(df -Pm / | awk 'NR==2{print $4}')"
echo "free: ${FREE_MIB} MiB"
[[ "$FREE_MIB" =~ ^[0-9]+$ ]] && [ "$FREE_MIB" -ge "$MIN_FREE_MIB" ] || { echo "refusing: ${FREE_MIB} MiB free < ${MIN_FREE_MIB} MiB; nothing was removed or installed (docs/runbooks/dev-environment.md, Disk)" >&2; exit 1; }

step "dev app must be stopped"
RUNNING="$(as_app 'pm2 jlist 2>/dev/null' | python3 -c '
import json,sys
try: apps=json.load(sys.stdin)
except Exception: apps=[]
print(" ".join(a["name"] for a in apps if a["name"] in ("episode-api","episode-worker") and a["pm2_env"]["status"]=="online"))')"
[ -z "$RUNNING" ] || { echo "refusing: online: $RUNNING" >&2; exit 1; }
echo "ok; disk: $(free); node: $(as_app 'node -v'), npm: $(as_app 'npm -v')"

# The rollback tree from the previous install is KEPT until the swap (it was
# removed here first, when the disk could not hold three trees: a failed
# install then left nothing to roll back to). The disk guard above makes room
# for the staged tree beside it. Both the live and the rollback tree stay
# untouched until the swap, so a failed install leaves them as they were.

step "clone ${REF:0:12} into ${STAGE}"
rm -rf "$STAGE"
as_app "git init -q '$STAGE' && cd '$STAGE' && git remote add origin '$REPO_URL' && git fetch -q --depth 1 origin '$REF' && git -c advice.detachedHead=false checkout -q FETCH_HEAD"
GOT="$(as_app "git -C '$STAGE' rev-parse HEAD")"
[ "$GOT" = "$REF" ] || { echo "checked out $GOT, expected $REF" >&2; exit 1; }
echo "HEAD $GOT  $(as_app "git -C '$STAGE' log -1 --format=%s" | cut -c1-90)"

step "npm ci"
T0=$(date +%s)
as_app "cd '$STAGE' && npm ci --no-audit --no-fund --loglevel=error"
echo "done in $(( $(date +%s) - T0 ))s; node_modules $(du -sh "$STAGE/node_modules" | cut -f1); disk: $(free)"

step "frontend/dist from the off-box build"
rm -rf "$STAGE/frontend/dist"; install -d -o "$APP_USER" -g "$APP_USER" "$STAGE/frontend/dist"
as_app "tar -C '$STAGE/frontend/dist' -xzf '$DIST_TARBALL'"
[ -s "$STAGE/frontend/dist/index.html" ] || { echo "frontend/dist/index.html missing after unpack" >&2; exit 1; }
echo "dist $(du -sh "$STAGE/frontend/dist" | cut -f1); disk: $(free)"

step "dev.env (local database; loopback; values not printed)"
umask 077
{
  echo "# Generated by scripts/dev-db/install-dev-app.sh (Task #3716). Do not commit."
  grep -vE '^(#|$|DB_|DATABASE_URL|HOST=|NODE_ENV=)' "$CONF/app.env"
  sed -n 's/^LOCAL_DB_HOST=/DB_HOST=/p; s/^LOCAL_DB_PORT=/DB_PORT=/p; s/^LOCAL_DB_NAME=/DB_NAME=/p; s/^LOCAL_DB_USER=/DB_USER=/p; s/^LOCAL_DB_PASSWORD=/DB_PASSWORD=/p' "$CONF/local-db.env"
  echo "DB_SSL=false"
  echo "HOST=127.0.0.1"
  # Always production, here and not only in the pm2 env: src/routes/memories/*.js
  # re-read .env with override when ANTHROPIC_API_KEY is unset (as on this
  # box), which replaces whatever pm2 set. Any other value makes the API
  # return stack traces and skip the login rate limit.
  echo "NODE_ENV=production"
} > "$DEV_ENV"
chown "$APP_USER:$APP_USER" "$DEV_ENV"; chmod 600 "$DEV_ENV"
as_app "ln -sfn '$DEV_ENV' '$STAGE/.env' && mkdir -p '$STAGE/logs' '$STAGE/exports-temp'"
echo "keys: $(sed -nE 's/^([A-Z_]+)=.*/\1/p' "$DEV_ENV" | tr '\n' ' ')"
echo "DB_HOST=$(sed -n 's/^DB_HOST=//p' "$DEV_ENV")  DB_NAME=$(sed -n 's/^DB_NAME=//p' "$DEV_ENV")  DB_USER=$(sed -n 's/^DB_USER=//p' "$DEV_ENV")"

# --- Recovery state, recorded for deploy-dev-box.sh ------------------------
# Machine-readable and deployment-scoped. deploy-dev-box.sh decides from this
# whether restarting the PREVIOUS tree is safe, so it must never be inferred
# from log text. Five states, matching the five things that can be true:
#   NOT_BEGUN  migration execution has not started
#   BEGUN      migration execution has started and has not reported an outcome
#   COMPLETED  migration execution finished successfully
#   FAILED     migration execution reported failure
#   (absent or unparseable) -> the reader treats it as UNKNOWN
# BEGUN is written and flushed BEFORE db:migrate runs, so a kill, a reboot or an
# OOM between the two leaves BEGUN behind, not silence. An absent record is
# never read as "migration never began": it is UNKNOWN, which fails closed.
# Which transitions are allowed, named one by one. A numeric rank is not enough:
# FAILED and COMPLETED would share a rank, and neither may become the other —
# a failed migration cannot be re-recorded as finished, and a finished one
# cannot be re-recorded as failed. Both are terminal.
#   NOT_BEGUN -> NOT_BEGUN   re-recorded once the checkpoint id is known
#   NOT_BEGUN -> BEGUN       migration is about to execute
#   BEGUN     -> COMPLETED   it finished
#   BEGUN     -> FAILED      it did not
#   COMPLETED -> (nothing)   terminal
#   FAILED    -> (nothing)   terminal
allowed_transition() {
  case "$1:$2" in
    NOT_BEGUN:NOT_BEGUN|NOT_BEGUN:BEGUN|BEGUN:COMPLETED|BEGUN:FAILED) return 0 ;;
    *) return 1 ;;
  esac
}

# This execution's own identifier: a pid and a timestamp, not a secret. Two runs
# of the same deployment attempt are not the same execution, and the second must
# not quietly take over the first one's record.
EXECUTION_ID="${EXECUTION_ID:-$$-$(date -u +%s)}"

recorded_field() {
  local f="${RECOVERY_STATE_FILE:-}"
  [ -n "$f" ] && [ -r "$f" ] || return 0
  sed -n "s/^$1=//p" "$f" | tail -1
}

# Read this execution's recorded state, or nothing. A record belonging to
# another revision, another attempt or another execution is not this one's.
recorded_state() {
  local f="${RECOVERY_STATE_FILE:-}"
  [ -n "$f" ] && [ -r "$f" ] || return 0
  [ "$(recorded_field record_complete)" = "1" ] || return 0
  [ "$(recorded_field deploy_ref)" = "$REF" ] || return 0
  [ "$(recorded_field attempt_id)" = "${DEPLOY_ATTEMPT_ID:-}" ] || return 0
  [ "$(recorded_field execution_id)" = "$EXECUTION_ID" ] || return 0
  recorded_field migration_state
}

recovery_state() {
  [ -n "${RECOVERY_STATE_FILE:-}" ] || return 0
  local want="$1" have other; have="$(recorded_state)"
  if [ -z "$have" ]; then
    # Nothing of this execution's is on record. If a record exists at all it is
    # another execution's, and starting again does not entitle this one to write
    # over it — least of all over a terminal or uncertain state.
    if [ -r "$RECOVERY_STATE_FILE" ]; then
      other="$(recorded_field migration_state)"
      case "$other" in
        BEGUN|FAILED|COMPLETED)
          echo "== RECOVERY STATE REFUSED: a record from another execution of this deployment attempt says ${other}. That is uncertain or final, and this execution will not write over it. Nothing was migrated or changed." >&2
          exit 1 ;;
      esac
    fi
  elif ! allowed_transition "$have" "$want"; then
    echo "== RECOVERY STATE REFUSED: ${have} to ${want} is not a permitted transition. Nothing was migrated or changed." >&2
    exit 1
  fi
  # record_complete is written last, inside the same temporary file, and the
  # file is moved into place atomically. A write cut short therefore leaves
  # either the previous record or an incomplete one that reads as UNKNOWN; it
  # can never leave a plausible-looking NOT_BEGUN behind.
  { printf 'deploy_ref=%s\n' "$REF"
    printf 'attempt_id=%s\n' "${DEPLOY_ATTEMPT_ID:-unset}"
    printf 'execution_id=%s\n' "$EXECUTION_ID"
    printf 'checkpoint_id=%s\n' "${CHECKPOINT_ID:-none}"
    printf 'migration_state=%s\n' "$want"
    printf 'recorded_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf 'record_complete=1\n'
  } > "${RECOVERY_STATE_FILE}.new"
  chmod 600 "${RECOVERY_STATE_FILE}.new" 2>/dev/null || true
  sync "${RECOVERY_STATE_FILE}.new" 2>/dev/null || sync || true
  mv -f "${RECOVERY_STATE_FILE}.new" "$RECOVERY_STATE_FILE"
  sync "$RECOVERY_STATE_FILE" 2>/dev/null || sync || true
  echo "   recovery state: ${want} (attempt ${DEPLOY_ATTEMPT_ID:-unset})"
}

# --- Pre-migration recovery stage -----------------------------------------
# Runs only when a migration would run, after the stop guard (so the database
# is as quiet as it is going to get) and before db:migrate. It creates a
# checkpoint with the reviewed script, verifies the RESULT of that creation,
# and checks the owner's standing restoration verification. It does NOT
# restore anything and does NOT establish that this checkpoint can be restored.
if [ "${RECOVERY_REQUIRED:-}" = "1" ]; then
  step "recovery checkpoint (before any migration)"
  [ -n "${DEPLOY_ATTEMPT_ID:-}" ] || { echo "== RECOVERY REFUSED: DEPLOY_ATTEMPT_ID is not set, so this execution has no identity of its own and an earlier attempt's record could be mistaken for it. Nothing was migrated or changed." >&2; exit 1; }
  if [ -n "${RECOVERY_STATE_FILE:-}" ] && [ -r "${RECOVERY_STATE_FILE:-}" ]; then
    PRIOR_ATT="$(sed -n 's/^attempt_id=//p' "$RECOVERY_STATE_FILE" | tail -1)"
    PRIOR_ST="$(sed -n 's/^migration_state=//p' "$RECOVERY_STATE_FILE" | tail -1)"
    if [ "$PRIOR_ATT" != "${DEPLOY_ATTEMPT_ID}" ]; then
      echo "   a record from attempt ${PRIOR_ATT:-unidentified} (${PRIOR_ST:-unreadable}) is present and is NOT this attempt's; it is being replaced, not trusted"
    fi
  fi
  recovery_state NOT_BEGUN

  for v in CHECKPOINT_SCRIPT CHECKPOINT_DIR CHECKPOINT_MIN_FREE_MIB \
           CHECKPOINT_SIZE_FACTOR_PCT EXPECT_DATABASE EXPECT_DATABASE_OID \
           EXPECT_DB_OWNER EXPECT_DB_PORT EXPECT_DB_HOST PG_MAJOR \
           VERIFIED_CHECKPOINT_DIR VERIFIED_CHECKPOINT_AUTHORIZATION; do
    [ -n "${!v:-}" ] || { echo "== RECOVERY REFUSED: ${v} is not configured, and a migration would run. Not installed; nothing was migrated or changed." >&2; exit 1; }
  done

  CK_OUT="$(mktemp)"; chmod 600 "$CK_OUT"
  if ! sudo -n -u postgres env -i PATH=/usr/bin:/bin \
        PGBIN="/usr/lib/postgresql/${PG_MAJOR}/bin" PG_MAJOR="$PG_MAJOR" \
        PG_USER=postgres APP_USER="$APP_USER" APP_DIR="$APP_DIR" \
        CHECKPOINT_DIR="$CHECKPOINT_DIR" \
        EXPECT_DATABASE="$EXPECT_DATABASE" EXPECT_DATABASE_OID="$EXPECT_DATABASE_OID" \
        EXPECT_OWNER="$EXPECT_DB_OWNER" EXPECT_PORT="$EXPECT_DB_PORT" \
        EXPECT_HOST="$EXPECT_DB_HOST" \
        MIN_FREE_MIB="$CHECKPOINT_MIN_FREE_MIB" SIZE_FACTOR_PCT="$CHECKPOINT_SIZE_FACTOR_PCT" \
        bash "$CHECKPOINT_SCRIPT" > "$CK_OUT" 2>&1; then
    sed 's/^/   /' "$CK_OUT"
    echo "== CHECKPOINT FAILED: no recovery point was created, so no migration was run. ${REF:0:12} is NOT installed; the live tree and the database were not changed." >&2
    exit 1
  fi
  sed 's/^/   /' "$CK_OUT"
  CKPT="$(sed -n 's/^CHECKPOINT OK: //p' "$CK_OUT" | tail -1)"
  [ -n "$CKPT" ] && [ -d "$CKPT" ] || { echo "== CHECKPOINT FAILED: the checkpoint script reported success without naming a run directory. Treating it as no checkpoint. ${REF:0:12} is NOT installed." >&2; exit 1; }
  CHECKPOINT_ID="$(basename "$CKPT")"

  step "verify the checkpoint that was just created"
  [ -s "$CKPT/manifest.txt" ] || { echo "== CHECKPOINT INVALID: ${CHECKPOINT_ID} has no manifest. ${REF:0:12} is NOT installed; nothing was migrated." >&2; exit 1; }
  M_SHA="$(sed -n 's/^dump_sha256=//p' "$CKPT/manifest.txt")"
  A_SHA="$(sha256sum "$CKPT/database.dump" 2>/dev/null | cut -d' ' -f1)"
  [ -n "$M_SHA" ] && [ "$M_SHA" = "$A_SHA" ] || { echo "== CHECKPOINT INVALID: ${CHECKPOINT_ID}'s archive does not match its own manifest. ${REF:0:12} is NOT installed; nothing was migrated." >&2; exit 1; }
  for pair in "database=$EXPECT_DATABASE" "database_oid=$EXPECT_DATABASE_OID" "port=$EXPECT_DB_PORT" "owner=$EXPECT_DB_OWNER"; do
    k="${pair%%=*}"; want="${pair#*=}"; got="$(sed -n "s/^${k}=//p" "$CKPT/manifest.txt" | head -1)"
    [ "$got" = "$want" ] || { echo "== CHECKPOINT INVALID: ${CHECKPOINT_ID} records ${k}=${got}, not ${want}. ${REF:0:12} is NOT installed; nothing was migrated." >&2; exit 1; }
  done
  # Tie the checkpoint to this deploy, so a later recovery knows which revision
  # it is the recovery point for and which tree it would be going back to.
  { printf 'deploy_ref=%s\n' "$REF"
    printf 'previous_tree_revision=%s\n' "$(as_app "git -C '$APP_DIR' rev-parse HEAD" 2>/dev/null || echo unknown)"
    printf 'associated_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  } > "$CKPT/deploy-association.txt"
  chmod 600 "$CKPT/deploy-association.txt" 2>/dev/null || true
  recovery_state NOT_BEGUN   # re-records the same state, now carrying checkpoint_id
  echo "   checkpoint ${CHECKPOINT_ID}: archive matches its manifest; identity matches the configured database; associated with ${REF:0:12}"
  echo "   INTEGRITY AND PREREQUISITES ONLY. This does NOT establish that this"
  echo "   checkpoint can be restored. A dump that was created, whose digest"
  echo "   matches and whose table of contents reads is not a restoration test."

  step "owner's restoration verification for this database"
  V_MAN="${VERIFIED_CHECKPOINT_DIR}/manifest.txt"
  [ -s "$V_MAN" ] || { echo "== RECOVERY REFUSED: no owner-verified restoration is on file at ${VERIFIED_CHECKPOINT_DIR}. Restoration cannot be verified by a deploy: it means restoring the archive, which makes a second copy of the data and a database to remove afterwards. ${REF:0:12} is NOT installed; nothing was migrated." >&2; exit 1; }
  for k in database database_oid port owner server_major; do
    a="$(sed -n "s/^${k}=//p" "$CKPT/manifest.txt" | head -1)"
    b="$(sed -n "s/^${k}=//p" "$V_MAN" | head -1)"
    [ -n "$a" ] && [ "$a" = "$b" ] || { echo "== RECOVERY REFUSED: the owner's verified restoration was of a different database (${k}: verified '${b}', this one '${a}'), so it does not cover this one. ${REF:0:12} is NOT installed; nothing was migrated." >&2; exit 1; }
  done
  echo "   verified restoration on file: ${VERIFIED_CHECKPOINT_AUTHORIZATION}"
  echo "   What this gate has and has not established, kept apart on purpose:"
  echo "     1 recovery capability, validated earlier with synthetic fixtures ... on file"
  echo "     2 restoration of THIS database, verified earlier by the owner ...... on file"
  echo "     3 integrity of the checkpoint just created .......................... verified here"
  echo "     4 restoration of THE CHECKPOINT JUST CREATED ....................... NOT ESTABLISHED"
  echo "     5 authorization to migrate ......................................... REFUSED: 4 is required and absent"
  echo "     6 authorization to perform an actual recovery ...................... NOT GIVEN; the owner's, one action at a time"
  echo "   4 is not implied by 2. Matching database identity, and however recent"
  echo "   the owner's verification is, say nothing about this archive. No deploy"
  echo "   can establish 4 without restoring it, which would put a second copy of"
  echo "   the data on this box and leave a database to remove afterwards."

  # And so the migration stops here. Items 1, 2 and 3 are real evidence, but
  # none of them is 4, and the policy this script implements does not let them
  # stand in for it. There is deliberately NO flag, environment variable or
  # argument that turns this off: an override would be the silent substitution
  # the policy forbids, wearing a different name.
  #
  # Nothing has been migrated, and nothing has been changed. The checkpoint is
  # kept exactly where it was written, named below, because it is the thing the
  # owner would verify. Deploys that carry no pending migration are unaffected;
  # this stage does not run for them.
  echo "== MIGRATION REFUSED: the checkpoint just created has not been restored, and nothing else establishes that it can be."
  echo "   Recovery point kept at: ${CHECKPOINT_ID} (under CHECKPOINT_DIR, not deleted)"
  echo "   ${REF:0:12} is NOT installed. Nothing was migrated. The database is as it was."
  echo "   To move forward, either this checkpoint is restored and verified by the"
  echo "   owner, or the owner decides, explicitly and separately, to accept"
  echo "   migrating without that evidence. This script will not decide either."
  echo "MIGRATION REFUSED: checkpoint-specific recovery evidence is absent; ${REF:0:12} is not installed and nothing was migrated" >&2
  exit 1
fi

step "pending migrations against the LOCAL database"
# Before the swap, and it must succeed: scripts/dev-db/migrate-local-db.sh
# (from the commit being installed) exits non-zero when db:migrate fails, when
# anything is still pending afterwards, or when the ledger cannot be read. The
# live tree and the running app are untouched at this point, so stopping here
# leaves them as they were; deploy-dev-box.sh restarts the existing tree and
# fails the deploy. The staged tree is kept for diagnosis until the next run.
[ -f "$STAGE/scripts/dev-db/migrate-local-db.sh" ] || { echo "== MIGRATION FAILED: ${REF:0:12} has no scripts/dev-db/migrate-local-db.sh, so its migrations cannot be checked. Not installed; the live tree was not changed." >&2; exit 1; }
# BEGUN is recorded and flushed before db:migrate starts. From here on, the
# database may have changed even if the ledger has not: a migration can run DDL
# or DML and fail before its ledger row is written, and a statement that cannot
# run in a transaction (a concurrent index, an added enum value) stays applied
# when the one after it fails. Counting applied migrations cannot tell the
# difference, so the count is not what the next stage reads.
# RECOVERY_REQUIRED is set by deploy-dev-box.sh from the preflight's
# machine-readable result: 1 when this commit has migration files the ledger
# does not. With none, sequelize has nothing to execute, so execution does not
# begin. That is the ONLY thing the pending count is used for. It is never used
# to judge, after a failure, whether the schema or the data stayed as they were.
if [ "${RECOVERY_REQUIRED:-}" = "1" ]; then recovery_state BEGUN; else recovery_state NOT_BEGUN; fi
if ! as_app "bash '$STAGE/scripts/dev-db/migrate-local-db.sh' '$STAGE' '$DEV_ENV'"; then
  recovery_state FAILED
  echo "== MIGRATION FAILED: ${REF:0:12} is NOT installed. The live tree at $APP_DIR was not changed (see the MIGRATION line above)."
  echo "   The database may have changed even if the ledger did not. The previous"
  echo "   tree is NOT restarted automatically from here; recovery is authorized"
  echo "   by the owner. Recovery point: ${CHECKPOINT_ID:-none}"
  echo "MIGRATION FAILED: ${REF:0:12} is not installed; the live tree was not changed" >&2
  exit 1
fi
if [ "${RECOVERY_REQUIRED:-}" = "1" ]; then recovery_state COMPLETED; fi

step "swap trees"
rm -rf "$PREV"
[ -d "$APP_DIR" ] && mv "$APP_DIR" "$PREV"
mv "$STAGE" "$APP_DIR"
as_app "ln -sfn '$DEV_ENV' '$APP_DIR/.env'"
echo "installed $(as_app "git -C '$APP_DIR' rev-parse --short=12 HEAD") at $APP_DIR; previous tree at $PREV; disk: $(free)"
