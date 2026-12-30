#!/bin/bash
# restore-local-db.sh — restore a checkpoint taken by checkpoint-local-db.sh
# into an explicitly nominated VERIFICATION target, and report six separate
# verdicts about it.
#
# PHASE 1 BOUNDARY. This script has NO cutover path, enabled or disabled:
#   - it never drops, renames, replaces or empties any database;
#   - it refuses to touch the live development database by name;
#   - it refuses if the nominated target already exists, so nothing of
#     anyone's is overwritten;
#   - it deletes nothing at all.
# Putting a recovered database into service is a separate future authorization
# and is not implemented here. A later version must not add it quietly.
#
# PHASE 1 STATUS: reviewed and synthetically tested only. Never run against a
# real database, and not authorized to be.
#
# Reused from the existing scripts: PG_MAJOR / PGBIN selection and as_pg
# (refresh-dev-db.sh); the "REFUSED ... Nothing was changed." contract with
# exit codes 0 = ok, 1 = refused, 2 = bad input (preflight-dev-deploy.sh); the
# restore-beside-the-original shape that refresh-dev-db.sh already proves, with
# its cutover removed rather than reused.

set -uo pipefail
set +x

: "${CHECKPOINT_RUN_DIR:?RESTORE REFUSED: set CHECKPOINT_RUN_DIR to one checkpoint directory. Nothing was changed.}"
: "${RESTORE_TARGET:?RESTORE REFUSED: set RESTORE_TARGET to the nominated verification database. Nothing was changed.}"
: "${LIVE_DATABASE:?RESTORE REFUSED: set LIVE_DATABASE to the database that must NOT be touched. Nothing was changed.}"
: "${EXPECT_PORT:?RESTORE REFUSED: set EXPECT_PORT. Nothing was changed.}"
: "${TARGET_OWNER:?RESTORE REFUSED: set TARGET_OWNER. Nothing was changed.}"
: "${EXPECT_HOST:?RESTORE REFUSED: set EXPECT_HOST to the nominated socket directory or loopback address. Nothing was changed.}"
: "${AUTHORIZATION_REFERENCE:?RESTORE REFUSED: set AUTHORIZATION_REFERENCE to the owner authorization that nominated this target. Nothing was changed.}"
: "${MIN_FREE_MIB:?RESTORE REFUSED: set MIN_FREE_MIB (no default; unmeasured). Nothing was changed.}"

PG_MAJOR="${PG_MAJOR:-17}"
PGBIN="${PGBIN:-/usr/lib/postgresql/${PG_MAJOR}/bin}"
PG_USER="${PG_USER:-postgres}"

# The nine applied names that are in no selectable commit, copied EXACTLY from
# RETIRED_APPLIED in scripts/dev-db/preflight-dev-deploy.sh, which has set the
# same nine aside for every dev deploy since they were read on 2026-11-21. The
# dev database is a copy of production's, so its ledger keeps names from before
# the first commit this workflow can install. Verdict 6 would otherwise report
# the restored copy as AHEAD of every revision, because no revision has them.
# Exact names only: no prefix, pattern or near match, and nothing is added to
# the revision list, so a retired name is never represented as a current file.
# devDbRestoreVerification.test.js asserts this list equals the preflight's.
RETIRED_APPLIED=(
  "20260208000000-create-lala-formula.js"
  "20260306100000-create-episode-orchestration-tables.js"
  "20260307140000-create-franchise-knowledge.js"
  "20260311200000-create-story-calendar-system.js"
  "20260315000000-add-relationship-engine-columns.js"
  "20260315100000-add-expanded-world-character-columns.js"
  "20260320000000-create-scene-sets-and-angles.js"
  "20260627000000-add-base-still-url.js"
  "20260710000000-create-generation-jobs.js"
)

# The nominated target must carry this suffix. A typo then cannot land on a
# real database: it lands on nothing and the run is refused.
TARGET_SUFFIX="${TARGET_SUFFIX:-_recovery_verify}"

refuse() { echo "RESTORE REFUSED: $1 Nothing was changed."; exit "${2:-1}"; }
step()   { echo "== $*"; }
as_pg()  { sudo -u "$PG_USER" -H "$@"; }
# Explicit host and port on every utility: without them libpq would fall back
# to the default socket and port 5432, which may be another cluster entirely.
CONN=(--host="$EXPECT_HOST" --port="$EXPECT_PORT")
qd() { as_pg "$PGBIN/psql" "${CONN[@]}" -X -v ON_ERROR_STOP=1 -Atq -d "$1" -c "$2"; }

# A Phase 1 script that is asked to cut over says no, loudly.
if [ -n "${CUTOVER:-}" ] || [ -n "${PROMOTE:-}" ] || [ -n "${REPLACE_LIVE:-}" ]; then
  refuse "this script has no cutover path. Putting a recovered database into service is a separate authorization." 2
fi

# ------------------------------------------------------- target identity
step "target identity"
case "$RESTORE_TARGET" in
  *"$TARGET_SUFFIX") ;;
  *) refuse "RESTORE_TARGET must end with ${TARGET_SUFFIX}, so a mistyped name cannot be a real database." 2 ;;
esac
if [ "${RESTORE_TARGET,,}" = "${LIVE_DATABASE,,}" ]; then
  refuse "RESTORE_TARGET is the live development database." 2
fi
case "$RESTORE_TARGET" in
  postgres|template0|template1) refuse "RESTORE_TARGET is a system database." 2 ;;
esac
if ! [[ "$RESTORE_TARGET" =~ ^[a-z][a-z0-9_]{2,62}$ ]]; then
  refuse "RESTORE_TARGET is not a plain lowercase identifier." 2
fi
echo "   explicit parameters: host=${EXPECT_HOST} port=${EXPECT_PORT} (no PG* fallback is permitted)"
echo "   target=${RESTORE_TARGET}  live database that stays untouched=${LIVE_DATABASE}"
echo "   authorization reference=${AUTHORIZATION_REFERENCE}"

for v in PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGSERVICE PGSERVICEFILE \
         PGOPTIONS PGREQUIRESSL DATABASE_URL TEST_DATABASE_URL; do
  [ -z "${!v:-}" ] || refuse "$v is set, which can retarget this run." 2
done
[ -x "$PGBIN/pg_restore" ] || refuse "postgresql-client-${PG_MAJOR} is missing." 2

# See checkpoint-local-db.sh: inet_server_port() is NULL over a Unix socket.
ACT_PORT="$(qd postgres 'select current_setting($$port$$)')" || refuse "the local server could not be reached."
ACT_ADDR="$(qd postgres 'select coalesce(host(inet_server_addr()), $$unix$$)')" || refuse "the server address could not be read."
[ "$ACT_PORT" = "$EXPECT_PORT" ] || refuse "this is not the nominated port."
case "$ACT_ADDR" in 127.0.0.1|::1|unix) ;; *) refuse "the server is not local." ;; esac

# The owner of a database always keeps CONNECT on it, and that cannot be
# revoked. So an ordinary application login owning this copy would keep access
# to production-derived data however PUBLIC is treated: the verification
# database is owned by a superuser role instead, while the OBJECTS inside it
# keep the owners and privileges the checkpoint recorded, which verdicts 4, 5
# and 6 rely on. This is a deliberate difference between database ownership
# and object ownership.
OWNER_SUPER="$(qd postgres "select rolsuper::text from pg_roles where rolname = '${TARGET_OWNER}'")" || refuse "the nominated target owner could not be read."
[ -n "$OWNER_SUPER" ] || refuse "TARGET_OWNER ${TARGET_OWNER} does not exist as a role." 2
[ "$OWNER_SUPER" = "t" ] || refuse "TARGET_OWNER ${TARGET_OWNER} is an ordinary role, and a database's owner always keeps CONNECT, so it would retain access to production-derived data that revoking PUBLIC cannot remove. Nominate a superuser role, such as postgres; the restored objects keep their own owners regardless." 2

# Nothing is replaced: if the target exists, this run stops.
EXISTS="$(qd postgres "select count(*) from pg_database where datname = '${RESTORE_TARGET}'")" || refuse "the database list could not be read."
[ "$EXISTS" = "0" ] || refuse "${RESTORE_TARGET} already exists. This script never replaces a database; choose an unused name or have the existing one removed by the owner."

# --------------------------------------------- 1. the source checkpoint
step "verdict 1 of 6 — the source checkpoint"
MANIFEST="${CHECKPOINT_RUN_DIR}/manifest.txt"
DUMP="${CHECKPOINT_RUN_DIR}/database.dump"
GLOBALS="${CHECKPOINT_RUN_DIR}/globals-no-passwords.sql"
for f in "$MANIFEST" "$DUMP" "$GLOBALS"; do
  [ -s "$f" ] || refuse "the checkpoint is incomplete: $(basename "$f") is missing or empty." 2
done
M_SHA="$(sed -n 's/^dump_sha256=//p' "$MANIFEST")"
M_BYTES="$(sed -n 's/^dump_bytes=//p' "$MANIFEST")"
M_TOC="$(sed -n 's/^toc_entries=//p' "$MANIFEST")"
M_DB="$(sed -n 's/^database=//p' "$MANIFEST" | head -1)"
M_MAJOR="$(sed -n 's/^server_major=//p' "$MANIFEST")"
M_REV="$(sed -n 's/^running_revision=//p' "$MANIFEST")"
M_PREV_REV="$(sed -n 's/^previous_tree_revision=//p' "$MANIFEST")"
[ -n "$M_SHA" ] && [ -n "$M_BYTES" ] || refuse "the manifest does not record the archive's digest and size." 2
A_SHA="$(sha256sum "$DUMP" | cut -d' ' -f1)"
A_BYTES="$(stat -c %s "$DUMP")"
echo "   manifest database=${M_DB} major=${M_MAJOR} revision=${M_REV}"
echo "   archive bytes recorded=${M_BYTES} actual=${A_BYTES}"
echo "   archive sha256 recorded=${M_SHA:0:16} actual=${A_SHA:0:16}"
[ "$A_BYTES" = "$M_BYTES" ] || refuse "the archive's size does not match the manifest."
[ "$A_SHA" = "$M_SHA" ] || refuse "the archive's sha256 does not match the manifest. The checkpoint has changed since it was taken."
if grep -qiE "PASSWORD +'?(md5|SCRAM-SHA-256)" "$GLOBALS"; then
  refuse "the globals file contains a password hash. It must not be restored or kept."
fi
echo "   VERDICT 1 (backup creation and provenance): the checkpoint is complete and unmodified since it was taken."

# ------------------------------------------------- 2. archive integrity
step "verdict 2 of 6 — archive integrity"
LIST="${CHECKPOINT_RUN_DIR}/archive-toc-reread.txt"
as_pg "$PGBIN/pg_restore" --list "$DUMP" > "$LIST" 2>"${CHECKPOINT_RUN_DIR}/archive-toc-reread.err"
LIST_RC=$?
TOC_NOW="$(grep -cE '^[0-9]+;' "$LIST" 2>/dev/null || echo 0)"
echo "   list exit ${LIST_RC}; toc entries now=${TOC_NOW} recorded=${M_TOC}"
[ "$LIST_RC" -eq 0 ] || refuse "the archive's table of contents cannot be read."
[ "$TOC_NOW" = "$M_TOC" ] || refuse "the archive's table of contents has a different number of entries than the manifest records."
echo "   VERDICT 2 (archive integrity): the archive parses and its table of contents is unchanged."
echo "   NOTE: a readable table of contents is metadata only. It is not evidence"
echo "         that the archive's data pages are correct, and it is not proof of"
echo "         identical data."

# ------------------------------------------------------------- capacity
step "capacity for a temporary restored copy"
SRC_MIB="$(sed -n 's/^size_mib=//p' "$MANIFEST")"
FREE_MIB="$(df -Pm "${PGDATA_MOUNT:-/}" 2>/dev/null | awk 'NR==2{print $4}')"
if ! [[ "$FREE_MIB" =~ ^[0-9]+$ ]]; then refuse "free space could not be read."; fi
NEED_MIB="$MIN_FREE_MIB"
if [[ "$SRC_MIB" =~ ^[0-9]+$ ]] && [ "$SRC_MIB" -gt "$NEED_MIB" ]; then NEED_MIB="$SRC_MIB"; fi
echo "   source database was ${SRC_MIB} MiB; free=${FREE_MIB} MiB; need at least ${NEED_MIB} MiB"
[ "$FREE_MIB" -ge "$NEED_MIB" ] || refuse "there is not enough room for a temporary restored copy. Nothing was created and nothing was removed."

# ------------------------------------------------------- 3. restoration
step "verdict 3 of 6 — restoration into ${RESTORE_TARGET}"
as_pg "$PGBIN/createdb" "${CONN[@]}" -O "$TARGET_OWNER" "$RESTORE_TARGET" || refuse "the verification database could not be created."
echo "   created ${RESTORE_TARGET} owned by ${TARGET_OWNER}"
# Before a single row of production-derived data is restored: a new database
# inherits CONNECT for PUBLIC from template1, so without this every login role
# on the cluster, the application's included, could open it. Done here rather
# than after verification so that a FAILED or abandoned target is protected
# too -- this script removes nothing, so an unprotected one would persist.
as_pg "$PGBIN/psql" "${CONN[@]}" -X -v ON_ERROR_STOP=1 -Atq -d postgres \
  -c "REVOKE CONNECT ON DATABASE \"${RESTORE_TARGET}\" FROM PUBLIC" \
  || refuse "CONNECT could not be revoked from PUBLIC on ${RESTORE_TARGET}, so the restored copy would be reachable by ordinary roles. Nothing was restored."
echo "   CONNECT revoked from PUBLIC on ${RESTORE_TARGET}, before any data was restored"
# Owners and privileges are kept, matching the checkpoint. --exit-on-error so a
# skipped object is a failure, not a quiet gap. Single transaction so a failed
# restore leaves an empty database rather than half of one.
as_pg "$PGBIN/pg_restore" "${CONN[@]}" --exit-on-error --single-transaction --dbname="$RESTORE_TARGET" "$DUMP" > "${CHECKPOINT_RUN_DIR}/restore.log" 2>&1
RESTORE_RC=$?
echo "   restore exit ${RESTORE_RC} (log: ${CHECKPOINT_RUN_DIR}/restore.log)"
if [ "$RESTORE_RC" -ne 0 ]; then
  echo "   VERDICT 3 (restoration): FAILED. ${RESTORE_TARGET} exists and is empty or partial."
  echo "   It is left in place for inspection. This script removes nothing."
  exit 1
fi
echo "   VERDICT 3 (restoration): the archive restored with no skipped object."

# --------------------------------- 4. schema and migration-state consistency
step "verdict 4 of 6 — schema and migration state"
R_MIG="${CHECKPOINT_RUN_DIR}/restored-migrations.txt"
qd "$RESTORE_TARGET" 'select name from "SequelizeMeta" order by name' > "$R_MIG" || refuse "the restored migration ledger could not be read."
if ! diff -q "${CHECKPOINT_RUN_DIR}/migrations.txt" "$R_MIG" > /dev/null 2>&1; then
  echo "   VERDICT 4: MISMATCH between the checkpoint's ledger and the restored ledger:"
  diff "${CHECKPOINT_RUN_DIR}/migrations.txt" "$R_MIG" | head -20 | sed 's/^/     /'
  refuse "the restored migration state is not the state the checkpoint recorded."
fi
R_EXT="${CHECKPOINT_RUN_DIR}/restored-extensions.txt"
qd "$RESTORE_TARGET" "select extname || '=' || extversion from pg_extension order by extname" > "$R_EXT" || refuse "the restored extension list could not be read."
EXT_DIFF="$(diff "${CHECKPOINT_RUN_DIR}/extensions.txt" "$R_EXT" || true)"
if [ -n "$EXT_DIFF" ]; then
  echo "   extensions differ (a version mismatch here is a real recovery gap):"
  printf '%s\n' "$EXT_DIFF" | head -20 | sed 's/^/     /'
  refuse "the restored extension set does not match the checkpoint."
fi
R_SEQ="${CHECKPOINT_RUN_DIR}/restored-sequences.txt"
qd "$RESTORE_TARGET" "select schemaname || '.' || sequencename || '=' || coalesce(last_value::text, 'unset') from pg_sequences order by 1" > "$R_SEQ" || refuse "the restored sequence values could not be read."
SEQ_DIFF_LINES="$(diff "${CHECKPOINT_RUN_DIR}/sequences.txt" "$R_SEQ" 2>/dev/null | grep -cE '^[<>]' || true)"
echo "   migration ledger: identical;  extensions: identical;  sequence lines differing: ${SEQ_DIFF_LINES}"
[ "$SEQ_DIFF_LINES" = "0" ] || refuse "restored sequence values differ from the checkpoint, so new rows would collide or skip."
echo "   VERDICT 4 (schema and migration state): consistent with the checkpoint."

# ------------------------------- 5. records and relationships, as evidence
step "verdict 5 of 6 — records and relationships (evidence, not proof)"
R_CNT="${CHECKPOINT_RUN_DIR}/restored-exact-counts.txt"
as_pg "$PGBIN/psql" "${CONN[@]}" -X -v ON_ERROR_STOP=1 -Atq -d "$RESTORE_TARGET" -f "${CHECKPOINT_RUN_DIR}/exact-counts.sql" > "$R_CNT" || refuse "exact counts could not be read from the restored copy."
# grep -c prints 0 and exits 1 on no match, so `|| echo 0` would print twice.
RESTORED_TABLES="$(grep -c '=' "$R_CNT" 2>/dev/null || true)"
RESTORED_TABLES="${RESTORED_TABLES:-0}"
RESTORED_ROWS="$(awk -F= '{s+=$2} END{print s+0}' "$R_CNT")"
# A comparison over zero tables is not a pass. Fail closed.
CP_CNT="${CHECKPOINT_RUN_DIR}/exact-counts.txt"
[ -s "$CP_CNT" ] || refuse "the checkpoint recorded no exact counts, so nothing can be compared."
CP_TABLES="$(grep -c '=' "$CP_CNT" 2>/dev/null || true)"; CP_TABLES="${CP_TABLES:-0}"
[ "$RESTORED_TABLES" -gt 0 ] || refuse "the restored copy produced no per-table counts, so verdict 5 cannot be established."
[ "$RESTORED_TABLES" = "$CP_TABLES" ] || refuse "the restored copy has ${RESTORED_TABLES} tables where the checkpoint recorded ${CP_TABLES}."
COUNT_DIFF="$(diff <(sort "$CP_CNT") <(sort "$R_CNT") || true)"
if [ -n "$COUNT_DIFF" ]; then
  echo "   per-table counts differ between the checkpoint and the restored copy:"
  printf '%s\n' "$COUNT_DIFF" | head -20 | sed 's/^/     /'
  refuse "the restored row counts are not the counts the checkpoint recorded."
fi
R_CON="${CHECKPOINT_RUN_DIR}/restored-constraints.txt"
qd "$RESTORE_TARGET" "select conrelid::regclass || ':' || conname || ':' || contype::text || ':valid=' || convalidated::text from pg_constraint where connamespace = 'public'::regnamespace order by 1" > "$R_CON" || refuse "the restored constraint inventory could not be read."
CON_DIFF_LINES="$(diff "${CHECKPOINT_RUN_DIR}/constraints.txt" "$R_CON" 2>/dev/null | grep -cE '^[<>]' || true)"
NOT_VALID="$(grep -c ':valid=f$' "$R_CON" || true)"
echo "   tables compared=${RESTORED_TABLES} of ${CP_TABLES} recorded;  rows counted=${RESTORED_ROWS};  per-table counts identical"
echo "   constraint lines differing from the checkpoint=${CON_DIFF_LINES}  constraints left NOT VALID=${NOT_VALID}"
[ "$CON_DIFF_LINES" = "0" ] || refuse "the restored constraint inventory differs from the checkpoint."
[ "$NOT_VALID" = "0" ] || refuse "${NOT_VALID} constraint(s) came back NOT VALID, so relationships are not enforced in the restored copy."
echo "   VERDICT 5 (records and relationships): every per-table count matches the"
echo "   count recorded inside the checkpoint's own snapshot, the full constraint"
echo "   inventory matches, and every constraint is valid."
echo "   NOT PROOF OF IDENTICAL DATA. Equal counts and an equal constraint set"
echo "   are consistency evidence. They do not establish that column values are"
echo "   identical; only a value-level comparison would, and this script does"
echo "   not perform one."

# ------------------------------- 6. application revision compatibility
step "verdict 6 of 6 — application revision compatibility"
# The question is whether the revision that was running when the checkpoint was
# taken, and the previous tree's revision, can run against this schema. The
# comparison reuses the preflight's rule: every applied migration must be a
# file of the revision in question.
APPLIED="$(wc -l < "$R_MIG" | tr -d ' ')"
echo "   applied migrations in the restored copy: ${APPLIED}"
echo "   revision running at checkpoint time: ${M_REV}"
echo "   previous tree revision: ${M_PREV_REV}"
if [ -n "${REVISION_MIGRATIONS_FILE:-}" ] && [ -s "${REVISION_MIGRATIONS_FILE}" ]; then
  MISSING=0
  RETIRED_SEEN=0
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    grep -qxF "$name" "${REVISION_MIGRATIONS_FILE}" && continue
    # Exact match against the preflight's nine, never a pattern.
    if printf '%s\n' "${RETIRED_APPLIED[@]}" | grep -qxF "$name"; then
      echo "     applied, set aside as retired (in no selectable commit): ${name}"
      RETIRED_SEEN=$((RETIRED_SEEN + 1))
      continue
    fi
    echo "     applied but absent from the revision: ${name}"
    MISSING=$((MISSING + 1))
  done < "$R_MIG"
  echo "   applied migrations set aside as retired: ${RETIRED_SEEN} of ${#RETIRED_APPLIED[@]} known"
  echo "   applied migrations absent from the nominated revision: ${MISSING}"
  if [ "$MISSING" -gt 0 ]; then
    echo "   VERDICT 6: the restored database is AHEAD of the nominated revision."
    echo "   That revision must not be deployed against it; the preflight would"
    echo "   refuse it, and this script agrees with the preflight."
    exit 1
  fi
  echo "   VERDICT 6 (revision compatibility): every applied migration is a file"
  echo "   of the nominated revision, so that revision's code matches this schema."
else
  echo "   VERDICT 6: NOT ESTABLISHED. Set REVISION_MIGRATIONS_FILE to the"
  echo "   migration file list of the revision you intend to run, and re-run."
fi

step "summary"
echo "   verification database: ${RESTORE_TARGET} (left in place; nothing removed)"
echo "   the live development database ${LIVE_DATABASE} was not read for"
echo "   comparison, not modified, not renamed and not replaced."
echo "   This script contains no cutover path. Putting a recovered database"
echo "   into service remains a separate owner authorization."
exit 0
