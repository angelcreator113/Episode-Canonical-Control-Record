#!/usr/bin/env bash
# Preflight for a dev deploy or rollback: is it safe to install this commit?
# Read-only. It stops nothing, deletes nothing and writes nothing. Run as root
# on the dev box, BEFORE the dev app is stopped and before either application
# tree (live, rollback) is touched. deploy-dev-box.sh calls it first; a refusal
# there leaves the installed app running exactly as it was (Evoni, 2026-11-13).
#
#   sudo REF=<full sha> MIGRATIONS_FILE=<path> bash preflight-dev-deploy.sh
#
#   MIGRATIONS_FILE   the migration file names of the commit to install, one
#                     per line (the runner writes it from that commit's
#                     src/migrations). Empty lines are ignored.
#
# 1. Disk: at least MIN_FREE_MIB (default 2048) free on /. An install adds one
#    application tree, about 700 MiB (measured on 2026-11-11 and 2026-11-12:
#    1.1 G free before, 414 M and 404 M after), while the live tree and the
#    rollback tree both stay in place until the swap. The rest is margin for
#    npm, logs and the database.
# 2. Memory: at least MIN_MEM_MIB (default 2800) of RAM + swap, the
#    installer's own guard, asked here before anything is stopped.
# 3. Schema: every migration the LOCAL database has applied must be a file of
#    this commit. A database ahead of the code (a rollback across a
#    migration) is refused: the older code would run against a schema it does
#    not know. Migrations this commit has and the database lacks are counted;
#    the installer applies them before the swap. A ledger that cannot be read
#    is a refusal, never "compatible". Names are compared exactly, in the
#    repository's two conventions (an 8- or 14-digit prefix); a name in
#    neither, applied or in the commit, is a refusal. The one exception is
#    RETIRED_APPLIED below: nine exact names, reported and set aside.
#
# Exit 0: safe to go on. 1: refused (one PREFLIGHT REFUSED line per reason).
# 2: bad arguments, or a database that is not local.
# Prints numbers and migration file names. Never a credential or a hostname.
set -uo pipefail
set +x

REF="${REF:-}"
MIGRATIONS_FILE="${MIGRATIONS_FILE:-}"
APP_USER="${APP_USER:-ubuntu}"
CONF="${CONF:-/home/${APP_USER}/.config/episode-dev}"
MIN_FREE_MIB="${MIN_FREE_MIB:-2048}"
MIN_MEM_MIB="${MIN_MEM_MIB:-2800}"
MEMINFO="${MEMINFO:-/proc/meminfo}"

# The repository's two migration file-name conventions (measured on main,
# 2026-11-21: 403 files with a 14-digit prefix, 3 with an 8-digit one).
NAME_RE='^([0-9]{8}|[0-9]{14})-[A-Za-z0-9_.-]+\.js$'

# Applied names that no selectable commit has (Evoni, 2026-11-21). The dev
# database is a copy of production's, and its ledger keeps nine names from
# before 2026-11-11, the first commit this workflow can install: files that
# were re-timestamped, or that lived in a tree that no longer runs. Read from
# the dev ledger on 2026-11-21 (415 rows: 406 are files on main, these 9 are
# not). None is a file in any selectable commit, so setting them aside cannot
# hide a difference between two of those commits. Exact names only: no
# prefix, pattern or near match. Any other applied name the commit lacks is
# still a refusal, and so is a commit that has one of these as a file.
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

if ! [[ "$REF" =~ ^[0-9a-f]{40}$ ]]; then echo "PREFLIGHT REFUSED: REF must be a full 40-character commit sha. Nothing was changed."; exit 2; fi
if [ -z "$MIGRATIONS_FILE" ] || [ ! -f "$MIGRATIONS_FILE" ]; then echo "PREFLIGHT REFUSED: MIGRATIONS_FILE is missing. Nothing was changed."; exit 2; fi
for n in "$MIN_FREE_MIB" "$MIN_MEM_MIB"; do
  [[ "$n" =~ ^[0-9]+$ ]] || { echo "PREFLIGHT REFUSED: a threshold is not a whole number. Nothing was changed."; exit 2; }
done
if [ ! -s "$CONF/local-db.env" ]; then echo "PREFLIGHT REFUSED: the local database login file is missing. Nothing was changed."; exit 2; fi

echo "== preflight for ${REF:0:12} (read-only)"
refused=0

# 1. Disk.
FREE_MIB="$(df -Pm / 2>/dev/null | awk 'NR==2{print $4}')"
if ! [[ "$FREE_MIB" =~ ^[0-9]+$ ]]; then
  echo "PREFLIGHT REFUSED: free disk space could not be read."; refused=1
else
  echo "   disk: ${FREE_MIB} MiB free on / (need ${MIN_FREE_MIB})"
  if [ "$FREE_MIB" -lt "$MIN_FREE_MIB" ]; then
    echo "PREFLIGHT REFUSED: ${FREE_MIB} MiB free is under the ${MIN_FREE_MIB} MiB an install needs. Free space or grow the disk first (docs/runbooks/dev-environment.md, Disk)."; refused=1
  fi
fi

# 2. Memory.
MEM_MIB="$(awk '/^MemTotal:/{m=$2} /^SwapTotal:/{s=$2} END{print int((m+s)/1024)}' "$MEMINFO" 2>/dev/null)"
if ! [[ "$MEM_MIB" =~ ^[0-9]+$ ]]; then
  echo "PREFLIGHT REFUSED: memory could not be read."; refused=1
else
  echo "   memory: ${MEM_MIB} MiB RAM + swap (need ${MIN_MEM_MIB})"
  if [ "$MEM_MIB" -lt "$MIN_MEM_MIB" ]; then
    echo "PREFLIGHT REFUSED: ${MEM_MIB} MiB of RAM + swap is under ${MIN_MEM_MIB} MiB. Add swap first."; refused=1
  fi
fi

# 3. Schema: the local database's applied migrations against this commit's files.
APPLIED="$(
  set -a
  # shellcheck disable=SC1090,SC1091
  . "$CONF/local-db.env"
  set +a
  case "${LOCAL_DB_HOST:-}" in
    127.0.0.1|localhost) ;;
    *) echo "__NOT_LOCAL__"; exit 0 ;;
  esac
  PGPASSWORD="${LOCAL_DB_PASSWORD:-}" PGCONNECT_TIMEOUT=10 psql -XAtq \
    -h "$LOCAL_DB_HOST" -p "${LOCAL_DB_PORT:-5432}" -U "${LOCAL_DB_USER:-}" -d "${LOCAL_DB_NAME:-}" \
    -c 'SELECT name FROM "SequelizeMeta" ORDER BY name' 2>/dev/null || echo "__UNREADABLE__"
)"
if [ "$APPLIED" = "__NOT_LOCAL__" ]; then
  echo "PREFLIGHT REFUSED: the database login is not for a local database. Nothing was read or changed."; exit 2
fi
if printf '%s\n' "$APPLIED" | grep -q '__UNREADABLE__'; then
  echo "PREFLIGHT REFUSED: the local database's migration ledger could not be read, so the schema cannot be checked against ${REF:0:12}."; refused=1
else
  # Names are compared exactly as the ledger and the commit give them: nothing
  # is renamed, trimmed or given a missing ".js". A name in neither convention
  # cannot be compared, so it is a refusal, never skipped.
  FILES="$(grep -v '^$' "$MIGRATIONS_FILE" | LC_ALL=C sort -u || true)"
  ROWS="$(printf '%s\n' "$APPLIED" | grep -v '^$' | LC_ALL=C sort -u || true)"
  HAVE="$(printf '%s\n' "$FILES" | grep -E "$NAME_RE" || true)"
  DONE="$(printf '%s\n' "$ROWS" | grep -E "$NAME_RE" || true)"
  ODD_FILES="$(printf '%s\n' "$FILES" | grep -v '^$' | grep -vE "$NAME_RE" || true)"
  ODD_ROWS="$(printf '%s\n' "$ROWS" | grep -v '^$' | grep -vE "$NAME_RE" || true)"
  RETIRED="$(printf '%s\n' "${RETIRED_APPLIED[@]}" | LC_ALL=C sort -u)"
  if [ -z "$HAVE" ] && [ -z "$ODD_FILES" ]; then
    echo "PREFLIGHT REFUSED: MIGRATIONS_FILE names no migration file, so the schema cannot be checked."; refused=1
  else
    if [ -n "$ODD_FILES" ]; then
      echo "PREFLIGHT REFUSED: ${REF:0:12} has $(printf '%s\n' "$ODD_FILES" | grep -c .) migration file name(s) in neither naming convention (8 or 14 digits, a dash, a name, .js), so the schema cannot be compared:"
      printf '%s\n' "$ODD_FILES" | head -10 | cut -c1-120 | sed 's/^/     in this commit, not recognised: /'
      refused=1
    fi
    if [ -n "$ODD_ROWS" ]; then
      echo "PREFLIGHT REFUSED: the database has $(printf '%s\n' "$ODD_ROWS" | grep -c .) applied migration name(s) in neither naming convention, so they cannot be compared with ${REF:0:12}:"
      printf '%s\n' "$ODD_ROWS" | head -10 | cut -c1-120 | sed 's/^/     applied, not recognised: /'
      refused=1
    fi
    # A retired name is a name no selectable commit has. If this commit has
    # one, the list is out of date: stop for review instead of ignoring it.
    BACK="$(LC_ALL=C comm -12 <(printf '%s\n' "$HAVE") <(printf '%s\n' "$RETIRED") | grep . || true)"
    if [ -n "$BACK" ]; then
      echo "PREFLIGHT REFUSED: ${REF:0:12} has $(printf '%s\n' "$BACK" | grep -c .) migration file(s) named on the retired list. The list must be reviewed before this commit is installed:"
      printf '%s\n' "$BACK" | sed 's/^/     retired name, present in this commit: /'
      refused=1
    fi
    SET_ASIDE="$(LC_ALL=C comm -12 <(printf '%s\n' "$DONE") <(printf '%s\n' "$RETIRED") | grep . || true)"
    LIVE="$(LC_ALL=C comm -23 <(printf '%s\n' "$DONE") <(printf '%s\n' "$RETIRED") | grep . || true)"
    AHEAD="$(LC_ALL=C comm -23 <(printf '%s\n' "$LIVE") <(printf '%s\n' "$HAVE") | grep . || true)"
    PENDING="$(LC_ALL=C comm -13 <(printf '%s\n' "$DONE") <(printf '%s\n' "$HAVE") | grep -c . || true)"
    echo "   schema: $(printf '%s\n' "$DONE" | grep -c . || true) applied; ${PENDING} of this commit's still to apply (the installer applies them before the swap)"
    if [ -n "$SET_ASIDE" ]; then
      echo "   retired: $(printf '%s\n' "$SET_ASIDE" | grep -c .) applied name(s) from before the selectable commits, set aside (exact names; the ledger is not changed):"
      printf '%s\n' "$SET_ASIDE" | sed 's/^/     retired, set aside: /'
    fi
    if [ -n "$AHEAD" ]; then
      echo "PREFLIGHT REFUSED: the database has $(printf '%s\n' "$AHEAD" | grep -c .) migration(s) that ${REF:0:12} does not have. Installing it would run older code against a newer schema:"
      printf '%s\n' "$AHEAD" | head -10 | sed 's/^/     applied, not in this commit: /'
      refused=1
    fi
  fi
fi

# 4. Recovery prerequisites. Only what can be established BEFORE a checkpoint
#    exists: configuration, the checkpoint script's identity, where the
#    checkpoint will be written, and room for it. This stage does NOT verify a
#    checkpoint and does NOT establish that anything can be restored; the
#    installer's pre-migration stage does the first, and only the owner can do
#    the second. Nothing here is checked unless this deploy would migrate.
if [ "${PENDING:-0}" -gt 0 ] 2>/dev/null; then
  echo "== recovery prerequisites (${PENDING} migration(s) would run)"
  # Every value is required. A guessed threshold is not a fail-closed control,
  # so there are no defaults here: an unset variable refuses the deploy.
  for v in CHECKPOINT_DIR CHECKPOINT_SCRIPT CHECKPOINT_SCRIPT_SHA256 \
           CHECKPOINT_MIN_FREE_MIB CHECKPOINT_SIZE_FACTOR_PCT \
           CHECKPOINT_OWNER EXPECT_DATABASE EXPECT_DATABASE_OID EXPECT_DB_OWNER \
           EXPECT_DB_PORT EXPECT_DB_HOST RECOVERY_STATE_FILE \
           VERIFIED_CHECKPOINT_DIR VERIFIED_CHECKPOINT_AUTHORIZATION; do
    if [ -z "${!v:-}" ]; then
      echo "PREFLIGHT REFUSED: ${v} is not configured, and this deploy would run a migration. Recovery configuration has no defaults: a guessed value is not a control. See docs/runbooks/dev-environment.md, Recovery."; refused=1
    fi
  done
  for n in "${CHECKPOINT_MIN_FREE_MIB:-x}" "${CHECKPOINT_SIZE_FACTOR_PCT:-x}"; do
    [[ "$n" =~ ^[0-9]+$ ]] || { echo "PREFLIGHT REFUSED: a recovery threshold is not a whole number. Nothing was changed."; refused=1; }
  done

  # The checkpoint script must be the reviewed one. The expected digest is
  # configuration, not a literal in this file, so reviewing a new version is a
  # configuration change and not an edit here.
  if [ -n "${CHECKPOINT_SCRIPT:-}" ]; then
    if [ ! -f "$CHECKPOINT_SCRIPT" ]; then
      echo "PREFLIGHT REFUSED: the checkpoint script was not delivered to ${CHECKPOINT_SCRIPT}. Nothing was changed."; refused=1
    else
      GOT="$(sha256sum "$CHECKPOINT_SCRIPT" 2>/dev/null | cut -d' ' -f1)"
      echo "   checkpoint script: ${CHECKPOINT_SCRIPT} sha256 ${GOT:0:16}"
      if [ "$GOT" != "${CHECKPOINT_SCRIPT_SHA256:-}" ]; then
        echo "PREFLIGHT REFUSED: the checkpoint script's sha256 is not the reviewed one. Nothing was changed."; refused=1
      fi
    fi
  fi

  # Where the checkpoint goes. It must be outside the application checkout, so
  # that a tree swap, a .prev move or a checkout cannot take it with them.
  if [ -n "${CHECKPOINT_DIR:-}" ]; then
    case "$CHECKPOINT_DIR" in
      /*) : ;;
      *) echo "PREFLIGHT REFUSED: CHECKPOINT_DIR must be an absolute path. Nothing was changed."; refused=1 ;;
    esac
    if [ -n "${APP_DIR:-}" ] && [ "${CHECKPOINT_DIR#"$APP_DIR"}" != "$CHECKPOINT_DIR" ]; then
      echo "PREFLIGHT REFUSED: CHECKPOINT_DIR is inside the application directory, where a tree swap would take it. Nothing was changed."; refused=1
    fi
    if [ ! -d "$CHECKPOINT_DIR" ]; then
      echo "PREFLIGHT REFUSED: ${CHECKPOINT_DIR} does not exist. It is created by the owner, with its ownership and mode, not by a deploy. Nothing was changed."; refused=1
    else
      MODE="$(stat -c %a "$CHECKPOINT_DIR" 2>/dev/null)"; OWN="$(stat -c %U "$CHECKPOINT_DIR" 2>/dev/null)"
      echo "   checkpoint directory: ${CHECKPOINT_DIR} mode ${MODE} owner ${OWN}"
      [ "$MODE" = "700" ] || { echo "PREFLIGHT REFUSED: ${CHECKPOINT_DIR} is mode ${MODE}, not 700. A recovery point holds every row of the database. Nothing was changed."; refused=1; }
      [ "$OWN" = "${CHECKPOINT_OWNER:-}" ] || { echo "PREFLIGHT REFUSED: ${CHECKPOINT_DIR} is owned by ${OWN}, not ${CHECKPOINT_OWNER:-unset}. Nothing was changed."; refused=1; }
      CK_FREE="$(df -Pm "$CHECKPOINT_DIR" 2>/dev/null | awk 'NR==2{print $4}')"
      if ! [[ "$CK_FREE" =~ ^[0-9]+$ ]]; then
        echo "PREFLIGHT REFUSED: free space for the checkpoint could not be read."; refused=1
      else
        echo "   checkpoint space: ${CK_FREE} MiB free (need ${CHECKPOINT_MIN_FREE_MIB:-unset})"
        if [ -n "${CHECKPOINT_MIN_FREE_MIB:-}" ] && [ "$CK_FREE" -lt "$CHECKPOINT_MIN_FREE_MIB" ] 2>/dev/null; then
          echo "PREFLIGHT REFUSED: ${CK_FREE} MiB free where the checkpoint goes is under ${CHECKPOINT_MIN_FREE_MIB} MiB. Nothing was changed."; refused=1
        fi
      fi
    fi
  fi

  # The owner's restoration verification. A deploy cannot establish that a
  # checkpoint restores: doing so means restoring it, which makes a second copy
  # of the data and a database to remove afterwards. So the owner does it, and
  # names what she verified. Its absence refuses the migration; it is never
  # inferred, and the environment approval on the workflow is not this.
  #
  # There is deliberately no age rule here. How long a restoration verification
  # stays good is the owner's policy, not this script's guess, and an older
  # verification is not quietly treated as covering a newer checkpoint either:
  # it never covers one, at any age.
  if [ -n "${VERIFIED_CHECKPOINT_DIR:-}" ]; then
    if [ ! -s "${VERIFIED_CHECKPOINT_DIR}/manifest.txt" ]; then
      echo "PREFLIGHT REFUSED: the owner-verified restoration named in VERIFIED_CHECKPOINT_DIR has no manifest. Nothing was changed."; refused=1
    else
      echo "   owner-verified restoration on file: ${VERIFIED_CHECKPOINT_AUTHORIZATION:-unset}"
      echo "     recorded: $(date -u -d "@$(stat -c %Y "${VERIFIED_CHECKPOINT_DIR}/manifest.txt" 2>/dev/null || echo 0)" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo unknown)"
      echo "     It is evidence that THIS DATABASE has been restored before. It is"
      echo "     not evidence about the checkpoint this deploy is about to take,"
      echo "     and it does not authorize the migration. Under current policy a"
      echo "     deploy carrying a pending migration takes its checkpoint and then"
      echo "     stops: see docs/runbooks/dev-environment.md, Recovery."
    fi
  fi
  echo "   NOTE: these are prerequisites only. They do not verify a checkpoint,"
  echo "   and they do not establish that any checkpoint can be restored."
fi

if [ "$refused" -ne 0 ]; then
  echo "PREFLIGHT FAILED for ${REF:0:12}: nothing was stopped, deleted or installed."
  exit 1
fi
# A machine-readable result for deploy-dev-box.sh. The pending count decides
# only whether migration code has anything to execute at all; it is NOT what
# decides, after a failure, whether the previous tree may restart. That comes
# from the installer's own state record.
if [ -n "${PREFLIGHT_RESULT_FILE:-}" ]; then
  { printf 'ref=%s\n' "$REF"
    printf 'pending=%s\n' "${PENDING:-unknown}"
    printf 'written_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  } > "${PREFLIGHT_RESULT_FILE}.new"
  mv -f "${PREFLIGHT_RESULT_FILE}.new" "$PREFLIGHT_RESULT_FILE"
  sync "$PREFLIGHT_RESULT_FILE" 2>/dev/null || sync || true
fi
echo "PREFLIGHT OK for ${REF:0:12}"
