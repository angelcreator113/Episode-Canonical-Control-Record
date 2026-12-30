#!/bin/bash
# checkpoint-local-db.sh — take a verified recovery checkpoint of the dev box's
# LOCAL PostgreSQL database, so a deployment that applies migrations has
# something to recover to. Read-only against the database: it never writes to,
# clears, drops or renames anything, never stops or signals a process, and
# DELETES NOTHING — no pruning, no cleanup, no temporary-file removal.
# Retention and deletion are a separate, unapproved procedure.
#
# PHASE 1: reviewed and synthetically tested only. Not wired into any
# deployment path and not yet run against a real database.
#
# Reused from the existing scripts, unchanged in spirit:
#   - PG_MAJOR / PGBIN binary selection and the as_pg helper (refresh-dev-db.sh)
#   - the "REFUSED ... Nothing was changed." contract and the exit codes
#     0 = ok, 1 = refused, 2 = bad input (preflight-dev-deploy.sh)
#   - the print discipline: step names, counts, sizes and object names only;
#     never a credential, a hostname or a row of data (refresh-dev-db.sh header)
#
# DELIBERATELY NOT inherited from refresh-dev-db.sh, because that script builds
# a working copy while this one builds a recovery point:
#   - --exclude-table=public.data_correction_log : a checkpoint excludes nothing.
#   - --no-owner --no-acl : recovery must put ownership and privileges back, so
#     the dump keeps both.
#   - CLEAR_TABLES truncation of session/token tables : a checkpoint clears
#     nothing; those rows are part of the state being preserved.
# Any exclusion added later needs its own justification and approval.
#
# Role passwords are never exported: the globals file is written with
# --no-role-passwords, so it carries role names, attributes, memberships and
# grants but no password hashes. Restoring a login therefore still needs the
# existing credential files, which this checkpoint does not contain.

set -uo pipefail
set +x

# ------------------------------------------------------------------ inputs
# The capacity thresholds have NO defaults on purpose: a guessed number is not
# a fail-closed control, and no measurement has been taken on the dev box.
: "${CHECKPOINT_DIR:?CHECKPOINT REFUSED: set CHECKPOINT_DIR. Nothing was changed.}"
: "${EXPECT_DATABASE:?CHECKPOINT REFUSED: set EXPECT_DATABASE. Nothing was changed.}"
: "${EXPECT_PORT:?CHECKPOINT REFUSED: set EXPECT_PORT. Nothing was changed.}"
: "${EXPECT_DATABASE_OID:?CHECKPOINT REFUSED: set EXPECT_DATABASE_OID. Nothing was changed.}"
: "${EXPECT_OWNER:?CHECKPOINT REFUSED: set EXPECT_OWNER. Nothing was changed.}"
: "${APP_DIR:?CHECKPOINT REFUSED: set APP_DIR. Nothing was changed.}"
: "${EXPECT_HOST:?CHECKPOINT REFUSED: set EXPECT_HOST to the nominated socket directory or loopback address. Nothing was changed.}"
: "${MIN_FREE_MIB:?CHECKPOINT REFUSED: set MIN_FREE_MIB (no default; unmeasured). Nothing was changed.}"
: "${SIZE_FACTOR_PCT:?CHECKPOINT REFUSED: set SIZE_FACTOR_PCT (no default; unmeasured). Nothing was changed.}"

PG_MAJOR="${PG_MAJOR:-17}"
PGBIN="${PGBIN:-/usr/lib/postgresql/${PG_MAJOR}/bin}"
PREV_DIR="${PREV_DIR:-${APP_DIR}.prev}"
PG_USER="${PG_USER:-postgres}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"

refuse() { echo "CHECKPOINT REFUSED: $1 Nothing was changed."; exit "${2:-1}"; }
step()   { echo "== $*"; }
as_pg()  { sudo -u "$PG_USER" -H "$@"; }
# -X ignores ~/.psqlrc; ON_ERROR_STOP turns a failed probe into a refusal
# rather than an empty string that a later test would read as a mismatch.
# Every utility is given its host and port EXPLICITLY. Without them libpq falls
# back to a compiled-in socket directory and port 5432, so a run aimed at one
# cluster can silently reach another. The PG* variables that would supply them
# implicitly are refused below, so these flags are the only source.
CONN=(--host="$EXPECT_HOST" --port="$EXPECT_PORT")
q() { as_pg "$PGBIN/psql" "${CONN[@]}" -X -v ON_ERROR_STOP=1 -Atq -d "$EXPECT_DATABASE" -c "$1"; }

for v in EXPECT_PORT EXPECT_DATABASE_OID MIN_FREE_MIB SIZE_FACTOR_PCT; do
  if ! [[ "${!v}" =~ ^[0-9]+$ ]]; then refuse "$v is not a whole number." 2; fi
done
[ -x "$PGBIN/pg_dump" ] || refuse "postgresql-client-${PG_MAJOR} is missing." 2
[ -d "$APP_DIR" ] || refuse "APP_DIR does not exist." 2
[ -d "$CHECKPOINT_DIR" ] || refuse "CHECKPOINT_DIR does not exist. Create it first, with the reviewed owner and mode." 2

# A stray PG* variable can silently retarget every probe below, so the run is
# refused rather than quietly pointed somewhere else.
for v in PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGSERVICE PGSERVICEFILE \
         PGOPTIONS PGREQUIRESSL DATABASE_URL TEST_DATABASE_URL; do
  [ -z "${!v:-}" ] || refuse "$v is set, which can retarget this run." 2
done

# --------------------------------------------------- 1. target verification
step "target verification"
echo "   explicit parameters: host=${EXPECT_HOST} port=${EXPECT_PORT} (no PG* fallback is permitted)"
ACT_DB="$(q 'select current_database()')" || refuse "the database could not be reached."
# current_setting('port') is the port the SERVER listens on, and it is readable
# over a Unix socket as well as over TCP. inet_server_port() is NULL on a socket
# connection, which is how the postgres account normally connects, so using it
# here would refuse every socket run.
ACT_PORT="$(q 'select current_setting($$port$$)')" || refuse "the server port could not be read."
ACT_ADDR="$(q 'select coalesce(host(inet_server_addr()), $$unix$$)')" || refuse "the server address could not be read."
ACT_OID="$(q 'select oid::text from pg_database where datname = current_database()')" || refuse "the database oid could not be read."
ACT_OWNER="$(q 'select pg_get_userbyid(datdba) from pg_database where datname = current_database()')" || refuse "the database owner could not be read."
ACT_MAJOR="$(q 'select split_part(current_setting($$server_version$$), $$.$$, 1)')" || refuse "the server version could not be read."
echo "   database=${ACT_DB} port=${ACT_PORT} address=${ACT_ADDR} oid=${ACT_OID} owner=${ACT_OWNER} major=${ACT_MAJOR}"
[ "$ACT_DB" = "$EXPECT_DATABASE" ] || refuse "this is not the nominated database."
[ "$ACT_PORT" = "$EXPECT_PORT" ] || refuse "this is not the nominated port."
case "$ACT_ADDR" in 127.0.0.1|::1|unix) ;; *) refuse "the server is not local." ;; esac
[ "$ACT_OID" = "$EXPECT_DATABASE_OID" ] || refuse "the database oid does not match the nominated database."
[ "$ACT_OWNER" = "$EXPECT_OWNER" ] || refuse "the database owner does not match."
[ "$ACT_MAJOR" = "$PG_MAJOR" ] || refuse "the server major version is not ${PG_MAJOR}, so these client binaries are the wrong ones."

# ------------------------------------------------------- 2. other writers
# Stopping episode-api and episode-worker does NOT by itself make the database
# quiescent. cron, an interactive psql, a refresh run, another pm2 app, a
# forgotten tunnel or any other client can still be attached and writing. This
# script stops, signals and terminates nothing: it refuses while another
# session is attached and leaves the decision to the caller.
step "other sessions on the target"
OTHERS="$(q "select count(*) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()")" || refuse "the session list could not be read."
echo "   other sessions attached: ${OTHERS}"
if [ "$OTHERS" != "0" ]; then
  # Plain single quotes, not dollar quoting: this string is double-quoted by the
  # shell, which expands $$ to its own pid — it did, and it broke this listing.
  q "select '   attached: ' || coalesce(nullif(application_name, ''), '(no application_name)') || ' state=' || coalesce(state, 'unknown') from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()" || true
  refuse "${OTHERS} other session(s) are attached, so a consistent checkpoint cannot be asserted. Nothing was stopped or terminated."
fi

# ------------------------------------------------------------ 3. capacity
# The requirement covers the dump AND a later temporary restoration beside the
# original database, because verifying a checkpoint needs both at once.
step "capacity"
DB_MIB="$(q 'select (pg_database_size(current_database()) / 1024 / 1024)::bigint')" || refuse "the database size could not be read."
FREE_MIB="$(df -Pm "$CHECKPOINT_DIR" 2>/dev/null | awk 'NR==2{print $4}')"
if ! [[ "$FREE_MIB" =~ ^[0-9]+$ ]]; then refuse "free space on the checkpoint filesystem could not be read."; fi
NEED_MIB=$(( DB_MIB * SIZE_FACTOR_PCT / 100 ))
[ "$NEED_MIB" -ge "$MIN_FREE_MIB" ] || NEED_MIB="$MIN_FREE_MIB"
echo "   database=${DB_MIB} MiB  free=${FREE_MIB} MiB  need=${NEED_MIB} MiB (${SIZE_FACTOR_PCT}% of the database, floor ${MIN_FREE_MIB} MiB)"
[ "$FREE_MIB" -ge "$NEED_MIB" ] || refuse "${FREE_MIB} MiB free is under the ${NEED_MIB} MiB that a checkpoint plus a temporary restoration needs. Nothing was pruned: this script deletes nothing."

# ---------------------------------------------- 4. one consistent snapshot
# The manifest's counts, migration ledger, sequence values and extension list
# must describe the SAME state as the dump, not a later one. A psql session is
# held open on a REPEATABLE READ READ ONLY transaction; its exported snapshot
# id is handed to pg_dump with --snapshot, and every manifest query runs inside
# that same transaction. One state, read twice.
# The pid keeps two checkpoints taken in the same second from colliding, and
# keeps this script from ever writing into a directory it did not create.
OUT="${CHECKPOINT_DIR}/${STAMP}-$$"
[ -e "$OUT" ] && refuse "${OUT} already exists."
install -d -m 700 -o "$PG_USER" -g "$PG_USER" "$OUT" || refuse "the checkpoint directory could not be created."
CTL="${OUT}/control.fifo"
SESS="${OUT}/session.log"
DUMP="${OUT}/database.dump"
GLOBALS="${OUT}/globals-no-passwords.sql"
MANIFEST="${OUT}/manifest.txt"
mkfifo -m 600 "$CTL" || refuse "the control fifo could not be created."

step "exporting a repeatable-read snapshot"
as_pg "$PGBIN/psql" "${CONN[@]}" -X -v ON_ERROR_STOP=1 -Atq -d "$EXPECT_DATABASE" -f - < "$CTL" > "$SESS" 2>&1 &
SESSION_PID=$!
exec 9> "$CTL"
printf '%s\n' 'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;' >&9
printf '%s\n' 'SELECT pg_export_snapshot();' >&9
SNAP=""
for _ in $(seq 1 50); do
  # A snapshot id looks like 00000003-0000001F-1: two hex fields and a counter.
  SNAP="$(grep -m1 -oE '^[0-9A-Fa-f]+-[0-9A-Fa-f]+-[0-9]+$' "$SESS" 2>/dev/null | head -1)"
  [ -n "$SNAP" ] && break
  sleep 0.2
done
[ -n "$SNAP" ] || refuse "no snapshot id was exported, so a consistent checkpoint cannot be taken."
echo "   snapshot exported; the holding session is pid ${SESSION_PID} (the id is a session handle and is not logged)"

# ---------------------------------------------------------------- 5. dump
# Custom format, compressed, with ownership and privileges KEPT, nothing
# excluded, pinned to the exported snapshot. --no-sync is not used: a recovery
# point is flushed to disk before it is called one.
step "pg_dump (custom format, owners and privileges kept, nothing excluded)"
as_pg "$PGBIN/pg_dump" "${CONN[@]}" --format=custom --snapshot="$SNAP" --file="$DUMP" --dbname="$EXPECT_DATABASE"
DUMP_RC=$?
echo "   pg_dump exit ${DUMP_RC}"
[ "$DUMP_RC" -eq 0 ] || refuse "pg_dump failed, so there is no checkpoint. The incomplete directory is left at ${OUT} for inspection and is NOT a recovery point."

# ----------------------------------------- 6. manifest, same transaction
step "manifest (read inside the same transaction as the dump)"
printf '%s\n' '\o '"${OUT}/counts.txt" >&9
printf '%s\n' "select relname || '=' || n_live_tup from pg_stat_user_tables order by relname;" >&9
printf '%s\n' '\o '"${OUT}/exact-counts.sql" >&9
# Doubled single quotes, never $$: this string is double-quoted by the shell,
# which expands $$ to its own pid and would silently corrupt every generated
# query into a comparison returning f, leaving nothing to compare.
printf '%s\n' "select format('select %L || ''='' || count(*)::text from %I.%I;', c.relname, n.nspname, c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r','p') and c.relpersistence = 'p' and n.nspname = 'public' order by c.relname;" >&9
# Run the generated counts INSIDE this same transaction, so the recorded counts
# are exact and describe the snapshot, not a later state.
printf '%s\n' '\o '"${OUT}/exact-counts.txt" >&9
printf '%s\n' '\i '"${OUT}/exact-counts.sql" >&9
printf '%s\n' '\o '"${OUT}/migrations.txt" >&9
printf '%s\n' 'select name from "SequelizeMeta" order by name;' >&9
printf '%s\n' '\o '"${OUT}/sequences.txt" >&9
printf '%s\n' "select schemaname || '.' || sequencename || '=' || coalesce(last_value::text, 'unset') from pg_sequences order by 1;" >&9
printf '%s\n' '\o '"${OUT}/extensions.txt" >&9
printf '%s\n' "select extname || '=' || extversion from pg_extension order by extname;" >&9
printf '%s\n' '\o '"${OUT}/identity-columns.txt" >&9
printf '%s\n' "select table_schema || '.' || table_name || '.' || column_name || '=' || is_identity from information_schema.columns where is_identity = 'YES' order by 1;" >&9
printf '%s\n' '\o '"${OUT}/constraints.txt" >&9
printf '%s\n' "select conrelid::regclass || ':' || conname || ':' || contype::text || ':valid=' || convalidated::text from pg_constraint where connamespace = 'public'::regnamespace order by 1;" >&9
printf '%s\n' '\o' >&9
printf '%s\n' 'COMMIT;' >&9
printf '%s\n' '\q' >&9
exec 9>&-
wait "$SESSION_PID"
SESSION_RC=$?
echo "   holding session exit ${SESSION_RC}"
[ "$SESSION_RC" -eq 0 ] || refuse "the holding session failed, so the manifest and the dump cannot be shown to describe the same state."

# counts.txt holds planner estimates; exact-counts.txt holds true counts taken
# inside the snapshot, and is what a restoration compares against.
EXACT_TABLES="$(grep -c '=' "${OUT}/exact-counts.txt" 2>/dev/null || true)"
echo "   exact per-table counts captured for ${EXACT_TABLES} table(s)"
[ "${EXACT_TABLES:-0}" -gt 0 ] || refuse "no exact per-table counts were captured, so a restoration would have nothing to compare against."
for f in counts.txt exact-counts.txt migrations.txt sequences.txt extensions.txt identity-columns.txt constraints.txt; do
  [ -s "${OUT}/${f}" ] || echo "   NOTE: ${f} is empty"
done

# ------------------------------------------- 7. globals, without passwords
step "globals (roles, attributes, memberships and grants; NO password hashes)"
as_pg "$PGBIN/pg_dumpall" "${CONN[@]}" --globals-only --no-role-passwords --file="$GLOBALS"
GLOBALS_RC=$?
echo "   pg_dumpall exit ${GLOBALS_RC}"
[ "$GLOBALS_RC" -eq 0 ] || refuse "the globals could not be written, so ownership and privileges would not be recoverable."
if grep -qiE "PASSWORD +'?(md5|SCRAM-SHA-256)" "$GLOBALS"; then
  refuse "the globals file contains a password hash, which must never be written to a checkpoint."
fi

# -------------------------------------------------------- 8. integrity
# A dump that cannot be read back is not a recovery point. The archive's table
# of contents is read with the listing option of the restore utility. This is a
# READ of the archive file: no database is touched by it.
step "archive integrity"
LIST="${OUT}/archive-toc.txt"
as_pg "$PGBIN/pg_restore" --list "$DUMP" > "$LIST" 2>"${OUT}/archive-toc.err"
LIST_RC=$?
TOC_ENTRIES="$(grep -cE '^[0-9]+;' "$LIST" 2>/dev/null || echo 0)"
echo "   pg_restore --list exit ${LIST_RC}; toc entries ${TOC_ENTRIES}"
[ "$LIST_RC" -eq 0 ] || refuse "the archive's table of contents could not be read, so the dump is not a usable checkpoint."
[ "$TOC_ENTRIES" -gt 0 ] || refuse "the archive's table of contents is empty."
DUMP_SHA="$(sha256sum "$DUMP" | cut -d' ' -f1)"
DUMP_BYTES="$(stat -c %s "$DUMP")"

# ---------------------------------------------- 9. state outside the dump
# These are NOT in the archive. The manifest records where each one already
# lives, so a future recovery knows what it must get from somewhere else.
REV_RUNNING="$(sudo -u "${APP_USER:-ubuntu}" -H git -C "$APP_DIR" rev-parse HEAD 2>/dev/null || echo unknown)"
REV_PREV="$(sudo -u "${APP_USER:-ubuntu}" -H git -C "$PREV_DIR" rev-parse HEAD 2>/dev/null || echo none)"

step "manifest"
{
  echo "checkpoint_version=1"
  echo "taken_utc=${STAMP}"
  echo "purpose=pre-deployment recovery point for the dev box's local database"
  echo "phase=1 (validated against a disposable synthetic cluster only; not yet"
  echo "  run against the development database, and not integrated into any deploy)"
  echo
  echo "[database identity]"
  echo "database=${ACT_DB}"
  echo "oid=${ACT_OID}"
  echo "port=${ACT_PORT}"
  echo "address=${ACT_ADDR}"
  echo "owner=${ACT_OWNER}"
  echo "server_major=${ACT_MAJOR}"
  echo "size_mib=${DB_MIB}"
  echo
  echo "[application revision]"
  echo "running_revision=${REV_RUNNING}"
  echo "previous_tree_revision=${REV_PREV}"
  echo "app_dir=${APP_DIR}"
  echo "previous_tree=${PREV_DIR}"
  echo
  echo "[archive]"
  echo "format=custom"
  echo "owners_kept=yes"
  echo "privileges_kept=yes"
  echo "tables_excluded=none"
  echo "tables_cleared=none"
  echo "snapshot_pinned=yes"
  echo "dump_bytes=${DUMP_BYTES}"
  echo "dump_sha256=${DUMP_SHA}"
  echo "toc_entries=${TOC_ENTRIES}"
  echo "globals_file=globals-no-passwords.sql"
  echo "role_password_hashes=excluded"
  echo
  echo "[same-state evidence]"
  echo "counts_source=pg_stat_user_tables (ESTIMATES, not exact counts)"
  echo "exact_counts=exact-counts.txt (true counts, same transaction, ${EXACT_TABLES} tables)"
  echo "migrations=migrations.txt (SequelizeMeta, same transaction)"
  echo "sequences=sequences.txt (same transaction)"
  echo "extensions=extensions.txt (same transaction)"
  echo "identity_columns=identity-columns.txt (same transaction)"
  echo "constraints=constraints.txt (same transaction)"
  echo "consistency=the dump and every file above were read from one exported"
  echo "  REPEATABLE READ snapshot, so they describe the same state."
  echo
  echo "[NOT in this checkpoint]"
  echo "role_passwords=in the existing credential files only; never dumped"
  echo "app_env=\$CONF/dev.env and \$CONF/app.env (mode 600, generated by install-dev-app.sh)"
  echo "local_db_login=\$CONF/local-db.env (mode 600)"
  echo "application_tree=git, plus ${PREV_DIR} for the previous revision"
  echo "frontend_dist=built off-box and shipped per deploy; not in git"
  echo "pm2_state=/home/\${APP_USER}/.pm2/dump.pm2 via pm2 save"
  echo "nginx_config=the instance's own configuration; outside this checkpoint"
  echo "postgres_cluster_config=postgresql.conf and pg_hba.conf; outside this checkpoint"
  echo "wal=no continuous archiving exists, so this is a point-in-time copy only"
  echo
  echo "[what this checkpoint does NOT prove]"
  echo "Matching row counts and a readable table of contents do not prove the"
  echo "data is identical. Restoration into a nominated verification target,"
  echo "with the exact counts, the migration set, the sequences and the"
  echo "constraint inventory compared, is a separate step."
} > "$MANIFEST"
chmod 600 "$MANIFEST" "$DUMP" "$GLOBALS" "$LIST"
chown "$PG_USER:$PG_USER" "$MANIFEST" "$DUMP" "$GLOBALS" "$LIST" 2>/dev/null || true

echo "CHECKPOINT OK: ${OUT}"
echo "   dump ${DUMP_BYTES} bytes, sha256 ${DUMP_SHA}"
echo "   This is a checkpoint, not a verified recovery. Verify it by restoring"
echo "   into a nominated verification target before relying on it."
exit 0
