#!/usr/bin/env bash
# Deploy one commit to the dev box: stop the dev app, install the commit
# (install-dev-app.sh), start it, verify it, save. Run as root on the dev box.
# deploy-dev.yml calls it through SSM; it can also be run by hand:
#
#   sudo REF=<full sha> DIST_TARBALL=<path> DIST_SHA256=<sha256> \
#     MIGRATIONS_FILE=<path> INSTALLER=/path/install-dev-app.sh \
#     PREFLIGHT=/path/preflight-dev-deploy.sh bash deploy-dev-box.sh
#
# Before anything is stopped it runs the read-only preflight
# (preflight-dev-deploy.sh: free disk, memory, and that the local database is
# not ahead of the commit). A refused preflight exits 1 with the dev app still
# running and both application trees as they were (Evoni, 2026-11-13).
#
# Verification after start (all must hold, or the previous tree is put back
# and restarted):
#   * :3002 is bound to 127.0.0.1 only (the dev API is never public);
#   * GET /health is 200 with "database":"connected" and
#     "environment":"production" (ecosystem.dev.config.js pins it for the API:
#     any other value exposes stack traces and switches off the login limit);
#   * GET /api/v1/shows without a token is refused (401/403): auth is enforced.
# It never touches nginx, the security group, or any secret. Task #3716.
set -euo pipefail
set +x

REF="${REF:?}"; DIST_TARBALL="${DIST_TARBALL:?}"; DIST_SHA256="${DIST_SHA256:?}"
INSTALLER="${INSTALLER:-/home/ubuntu/dev-db/bin/install-dev-app.sh}"
PREFLIGHT="${PREFLIGHT:-/home/ubuntu/dev-db/bin/preflight-dev-deploy.sh}"
MIGRATIONS_FILE="${MIGRATIONS_FILE:?set MIGRATIONS_FILE to the list of migration files of the commit}"
APP_USER="${APP_USER:-ubuntu}"
# Overridable so the mock harness can drive this script without a real box.
APP_DIR="${APP_DIR:-/home/${APP_USER}/episode-metadata}"
PREV="${PREV:-${APP_DIR}.prev}"
# The owner-configured isolation revision floor, passed through to the
# installer. Checked for shape here, before anything is stopped, so a missing
# or malformed floor costs nothing: the dev app keeps running. Whether a
# revision actually descends from it is decided where the object graph is --
# the selector on the runner, and the installer in the staged tree.
ISOLATION_FLOOR_SHA="${ISOLATION_FLOOR_SHA:?set ISOLATION_FLOOR_SHA to the owner-configured isolation revision floor}"
# The selector's CI verification, delivered and digest-checked by the caller
# and handed to the installer. Required here so a deploy without it refuses
# before the dev app is stopped rather than after.
ELIGIBILITY_EVIDENCE="${ELIGIBILITY_EVIDENCE:?set ELIGIBILITY_EVIDENCE to the delivered eligibility evidence file}"
# Must agree with REQUIRED_JOBS in select-deploy-commit.sh and REQUIRED_CHECKS
# in install-dev-app.sh; a test asserts the three files agree.
ELIGIBILITY_DIR="${ELIGIBILITY_DIR:?set ELIGIBILITY_DIR to the root-owned directory the eligibility record is kept in}"
PREV_RECORD="${ELIGIBILITY_DIR}/previous"
# The digest the workflow computed for the delivered evidence. Required: the
# protected copy below is checked against it, so the evidence cannot be
# swapped between the delivery directory's own verification and the read.
ELIGIBILITY_SHA256="${ELIGIBILITY_SHA256:?set ELIGIBILITY_SHA256 to the delivered evidence digest}"
REQUIRED_CHECKS=("Tests" "Route Validation" "Cost Exposure Audit")
EXPECT_WORKFLOW=".github/workflows/validate.yml"
EXPECT_EVENT="push"
EXPECT_BRANCH="main"

step() { echo "== $*"; }
pm2u() { sudo -u "$APP_USER" -H bash -lc "$1"; }

# The group the protected evidence copy must belong to, resolved NUMERICALLY
# and separately -- see install-dev-app.sh for why the password-database form
# was wrong. The effective group is not assumed to be the intended privileged
# group: it is accepted only once established numeric and established not to
# be the application user's group.
# The application's numeric identity: resolved once, and REQUIRED to resolve.
# An unresolvable identity cannot establish that the application is excluded,
# so it refuses rather than skipping the exclusion. The group list covers the
# primary AND supplementary groups.
APP_UID_N=""
APP_GID_N=""
APP_GIDS=""
resolve_app_identity() {
  local u g gs one
  [ -z "$APP_UID_N" ] || return 0
  u="$(id -u "$APP_USER" 2>/dev/null || true)"
  case "$u" in
    ''|*[!0-9]*) echo "   identity: the application user '${APP_USER}' has no resolvable numeric uid (got '${u:-}')"; return 1 ;;
  esac
  g="$(id -g "$APP_USER" 2>/dev/null || true)"
  case "$g" in
    ''|*[!0-9]*) echo "   identity: the application user '${APP_USER}' has no resolvable numeric primary gid (got '${g:-}')"; return 1 ;;
  esac
  gs="$(id -G "$APP_USER" 2>/dev/null || true)"
  [ -n "$gs" ] || { echo "   identity: the application user '${APP_USER}' has no resolvable group list"; return 1; }
  for one in $gs; do
    case "$one" in
      ''|*[!0-9]*) echo "   identity: the application user '${APP_USER}' has a non-numeric group list ('${gs}')"; return 1 ;;
    esac
  done
  case " $gs " in *" $g "*) ;; *) gs="$g $gs" ;; esac
  APP_UID_N="$u"; APP_GID_N="$g"; APP_GIDS="$gs"
  return 0
}

is_app_group() {
  case " ${APP_GIDS} " in *" $1 "*) return 0 ;; esac
  return 1
}

# The privileged group, on the same authority as the installer's: the
# effective user this runs as under SSM AWS-RunShellScript, whose own primary
# group is what the filesystem policy establishes. Checked, never assumed.
privileged_gid() {
  local gid
  resolve_app_identity || return 1
  gid="$(id -g 2>/dev/null || true)"
  case "$gid" in
    ''|*[!0-9]*) echo "   ownership: the privileged group id could not be resolved numerically (got '${gid:-}')"; return 1 ;;
  esac
  ! is_app_group "$gid" \
    || { echo "   ownership: the privileged group (gid ${gid}) is one of the application user's groups"; return 1; }
  printf '%s' "$gid"
}

# Assign owner and group numerically, then read back owner, group and mode.
# The digest is re-verified afterwards, but a digest establishes CONTENT, not
# who may rewrite it -- so ownership is established here, by looking, and the
# caller stops the deployment if it was not.
assign_privileged_record() {
  local f="$1" gid owner group mode
  gid="$(privileged_gid)" || return 1
  # '+' forces numeric interpretation of each operand; without it a name wins.
  chown -- "+${EUID}:+${gid}" "$f" || { echo "   ownership: could not assign +${EUID}:+${gid} to '$f'"; return 1; }
  chmod 600 -- "$f" || { echo "   ownership: could not set mode 600 on '$f'"; return 1; }
  owner="$(stat -c '%u' "$f" 2>/dev/null || true)"
  group="$(stat -c '%g' "$f" 2>/dev/null || true)"
  mode="$(stat -c '%a' "$f" 2>/dev/null || true)"
  [ "$owner" = "$EUID" ] || { echo "   ownership: '$f' is owned by uid ${owner:-unknown}, not the privileged user"; return 1; }
  [ "$group" = "$gid" ] || { echo "   ownership: '$f' is in group ${group:-unknown}, not the privileged group ${gid}"; return 1; }
  [ "$mode" = "600" ] || { echo "   ownership: '$f' has mode ${mode:-unknown}, not 600"; return 1; }
  [ "$owner" != "$APP_UID_N" ] || { echo "   ownership: '$f' is owned by the application user"; return 1; }
  ! is_app_group "$group" || { echo "   ownership: '$f' is in an application group (gid ${group})"; return 1; }
  return 0
}
start_apps() { pm2u "cd '$APP_DIR' && pm2 startOrRestart ecosystem.dev.config.js --only episode-api,episode-worker --update-env 2>&1 | grep -E '\[PM2\]' | tail -4"; }

verify() {
  local i bound code body
  for i in $(seq 1 45); do curl -s -m 2 -o /dev/null http://127.0.0.1:3002/health && break; sleep 2; done
  bound="$(ss -ltn | awk '$4 ~ /:3002$/{print $4}' | sort -u | tr '\n' ' ')"
  echo "   :3002 bound on: ${bound:-nothing}"
  [ "$bound" = "127.0.0.1:3002 " ] || { echo "   FAIL: not loopback-only"; return 1; }
  body="$(curl -s -m 10 http://127.0.0.1:3002/health || true)"
  echo "$body" | python3 -c 'import json,sys; d=json.load(sys.stdin); print("   /health:", d.get("status"), "| database:", d.get("database"), "| environment:", d.get("environment")); sys.exit(0 if d.get("status")=="healthy" and d.get("database")=="connected" and d.get("environment")=="production" else 1)' \
    || { echo "   FAIL: /health not healthy+connected, or the API is not running as production"; return 1; }
  code="$(curl -s -m 10 -o /dev/null -w '%{http_code}' http://127.0.0.1:3002/api/v1/shows)"
  echo "   GET /api/v1/shows without a token -> $code"
  case "$code" in 401|403) ;; *) echo "   FAIL: an authenticated route answered without a token"; return 1;; esac
}

# --- Migration state, read from the installer's record --------------------
# Never parsed out of log text. A missing or unreadable record is UNKNOWN, not
# "migration never began": the installer writes NOT_BEGUN as its first recovery
# action, so silence means the installer died somewhere we cannot place.
migration_state() {
  local f="${RECOVERY_STATE_FILE:-}" v="" r="" a="" c="" e=""
  [ -n "$f" ] && [ -r "$f" ] || { echo "UNKNOWN"; return; }
  c="$(sed -n 's/^record_complete=//p' "$f" | tail -1 || true)"
  r="$(sed -n 's/^deploy_ref=//p' "$f" | tail -1 || true)"
  a="$(sed -n 's/^attempt_id=//p' "$f" | tail -1 || true)"
  v="$(sed -n 's/^migration_state=//p' "$f" | tail -1 || true)"
  # A record is this execution's only if it is complete, for this revision and
  # for this attempt. The same revision is deployed to dev more than once, and
  # an earlier attempt's NOT_BEGUN must never authorize restarting old code now.
  [ "$c" = "1" ] || { echo "UNKNOWN"; return; }
  [ -n "$r" ] && [ "$r" = "$REF" ] || { echo "UNKNOWN"; return; }
  [ -n "$a" ] && [ "$a" = "${DEPLOY_ATTEMPT_ID:-}" ] || { echo "UNKNOWN"; return; }
  e="$(sed -n 's/^execution_id=//p' "$f" | tail -1 || true)"
  [ -n "$e" ] && [ "$e" = "${EXECUTION_ID:-}" ] || { echo "UNKNOWN"; return; }
  case "$v" in
    NOT_BEGUN|BEGUN|COMPLETED|FAILED) echo "$v" ;;
    *) echo "UNKNOWN" ;;
  esac
}

# Is the previous application tree a known, unmodified, eligible revision?
# Conditions 3 to 6 of the rollback policy, read from the tree itself and from
# the eligibility record the installer wrote beside it. The record alone is
# never enough: the tree's actual HEAD, its cleanliness and its ancestry are
# re-read here, so a record that has outlived or outgrown its tree fails.
#
# A tree installed before these controls existed has no record, and its
# depth-1 clone has no floor in its object store, so it cannot be shown
# eligible and is not restarted. That is the intended outcome and not an
# oversight: a strengthened installer cannot make an older install eligible
# after the fact. Such a case reaches the existing fail-closed path.
# Exactly one value for a field, or nothing. A record with the same key twice
# and two different values is contradictory, and reading the last one is how a
# contradiction quietly becomes an approval.
prev_field() {
  local vals n
  vals="$(sed -n "s/^$1=//p" "$PREV_RECORD" || true)"
  n="$(printf '%s\n' "$vals" | grep -c . || true)"
  [ "$n" = "1" ] || return 1
  printf '%s' "$vals"
}

# The record is only worth reading if the place it sits in is still beyond the
# application runtime's reach. Checked here as well as in the installer,
# because the rollback path can run when the installer never got that far.
# Root and other privileged operators are outside what this establishes.
record_dir_is_protected() { dir_is_protected "previous tree"; }
dir_is_protected() {
  local label="$1" cur owner gidnum mode
  resolve_app_identity || return 1
  case "$ELIGIBILITY_DIR" in /*) ;; *) echo "   ${label}: the record directory is not an absolute path"; return 1 ;; esac
  [ ! -L "$ELIGIBILITY_DIR" ] || { echo "   ${label}: the record directory is a symlink"; return 1; }
  [ -d "$ELIGIBILITY_DIR" ] || { echo "   ${label}: the record directory does not exist"; return 1; }
  [ ! -L "$PREV_RECORD" ] || { echo "   ${label}: its record is a symlink"; return 1; }
  cur="$ELIGIBILITY_DIR"
  while : ; do
    [ ! -L "$cur" ] || { echo "   ${label}: '$cur' on the path to its record is a symlink"; return 1; }
    owner="$(stat -c '%u' "$cur" 2>/dev/null || true)"
    gidnum="$(stat -c '%g' "$cur" 2>/dev/null || true)"
    mode="$(stat -c '%a' "$cur" 2>/dev/null || true)"
    [ "$owner" = "$EUID" ] || { echo "   ${label}: '$cur' is not owned by the privileged user reading it"; return 1; }
    case "$mode" in *[2367]|*[2367]?) echo "   ${label}: '$cur' is group- or world-writable"; return 1 ;; esac
    # By numeric gid against the application's whole group set.
    case "$gidnum" in
      ''|*[!0-9]*) echo "   ${label}: '$cur' has no readable numeric group (got '${gidnum:-}')"; return 1 ;;
    esac
    ! is_app_group "$gidnum" || { echo "   ${label}: '$cur' is group-owned by an application group (gid ${gidnum})"; return 1; }
    [ "$owner" != "$APP_UID_N" ] || { echo "   ${label}: '$cur' is owned by the application user"; return 1; }
    [ "$cur" != "/" ] || break
    cur="$(dirname "$cur")"
  done
  return 0
}

prev_tree_is_eligible() {
  local rev rec floor_rec c n want
  # A record with no tree is not a rollback target: there is nothing to start.
  record_dir_is_protected || return 1
  if [ ! -d "$PREV" ] && [ -e "$PREV_RECORD" ]; then
    echo "   previous tree: an eligibility record is present but its tree is not; the pair did not survive"
    return 1
  fi
  [ -d "$PREV" ] || { echo "   previous tree: absent at ${PREV}"; return 1; }
  rev="$(pm2u "git -C '$PREV' rev-parse HEAD" 2>/dev/null || true)"
  [[ "$rev" =~ ^[0-9a-f]{40}$ ]] || { echo "   previous tree: its revision could not be established"; return 1; }
  # Any difference from the recorded revision is an unexplained modification.
  # An unreadable status is reported as dirty, never as clean.
  [ -z "$(pm2u "git -C '$PREV' status --porcelain" 2>/dev/null || echo unreadable)" ] \
    || { echo "   previous tree: ${rev:0:12} is modified, or its state could not be read"; return 1; }
  # A tree with no record: an install from before these controls existed, or
  # one whose record did not survive. Either way it cannot be shown eligible,
  # and no record is ever manufactured for it.
  [ -r "$PREV_RECORD" ] || { echo "   previous tree: no eligibility record for ${rev:0:12}"; return 1; }
  [ -s "$PREV_RECORD" ] || { echo "   previous tree: its eligibility record is empty"; return 1; }
  [ "$(prev_field record_complete || true)" = "1" ] \
    || { echo "   previous tree: its eligibility evidence is incomplete, duplicated or contradictory"; return 1; }
  rec="$(prev_field deploy_ref || true)"
  [ "$rec" = "$rev" ] \
    || { echo "   previous tree: the evidence names ${rec:0:12}, the tree is ${rev:0:12}"; return 1; }
  floor_rec="$(prev_field isolation_floor || true)"
  [ "$floor_rec" = "$ISOLATION_FLOOR_SHA" ] \
    || { echo "   previous tree: checked against floor ${floor_rec:0:12}, not the configured ${ISOLATION_FLOOR_SHA:0:12}"; return 1; }
  # The CI verification that was delivered when this tree was installed. Its
  # absence means the tree was installed without that evidence, which is
  # exactly the condition this check exists to catch.
  [ "$(prev_field validated_head || true)" = "$rev" ] \
    || { echo "   previous tree: its evidence records no validated head matching ${rev:0:12}"; return 1; }
  [[ "$(prev_field validation_run_id || true)" =~ ^[0-9]+$ ]] \
    || { echo "   previous tree: its evidence names no qualifying validation run"; return 1; }
  [ "$(prev_field validation_workflow || true)" = "$EXPECT_WORKFLOW" ] \
    || { echo "   previous tree: its evidence names the wrong validation workflow"; return 1; }
  [ "$(prev_field validation_event || true)" = "$EXPECT_EVENT" ] \
    || { echo "   previous tree: its evidence names the wrong validation event"; return 1; }
  [ "$(prev_field validation_branch || true)" = "$EXPECT_BRANCH" ] \
    || { echo "   previous tree: its evidence names the wrong validation branch"; return 1; }
  c="$(prev_field required_checks || true)"
  [ -n "$c" ] || { echo "   previous tree: its evidence records no required-check conclusions"; return 1; }
  # The exact set, each exactly once, each success, and nothing else.
  n="$(printf '%s\n' "$c" | tr ',' '\n' | grep -c . || true)"
  [ "$n" = "${#REQUIRED_CHECKS[@]}" ] \
    || { echo "   previous tree: its evidence records ${n} check conclusion(s), not the ${#REQUIRED_CHECKS[@]} required: ${c}"; return 1; }
  for want in "${REQUIRED_CHECKS[@]}"; do
    [ "$(printf '%s\n' "$c" | tr ',' '\n' | grep -cxF "${want}=success" || true)" = "1" ] \
      || { echo "   previous tree: its evidence does not record exactly one '${want}=success': ${c}"; return 1; }
  done
  pm2u "git -C '$PREV' merge-base --is-ancestor '$ISOLATION_FLOOR_SHA' HEAD" 2>/dev/null \
    || { echo "   previous tree: ${rev:0:12} does not descend from the isolation floor, or its ancestry cannot be established here"; return 1; }
  echo "   previous tree: ${rev:0:12}, tracked files unmodified, descends from ${ISOLATION_FLOOR_SHA:0:12}, validated by run $(prev_field validation_run_id || true)"
  echo "   (tracked content only: ignored and generated files are not covered)"
}

# Runtime integrity of the previous tree -- and the honest answer today is that
# none of the available mechanisms establishes it.
#
# What the checks above DO establish is the tracked content: git's own view of
# the revision. What runs is more than that. The installed node_modules has no
# digest of any kind. frontend/dist is unpacked from a tarball whose sha256 was
# checked at install time, but the digest is of the ARCHIVE, not of the files
# on disk afterwards, so it cannot be re-verified against them. The .env
# symlink points outside the tree entirely.
#
# So none of these is runtime integrity evidence, and this function refuses to
# treat them as such: a clean git status, an install-time tarball digest, a
# numeric CI run identifier, a record completeness marker. Each was considered
# and each answers a different question.
#
# The consequence, stated rather than hidden: AUTOMATIC application rollback is
# retained in a fail-closed condition. It is wired, it is gated by every check
# above, and it then refuses here, so no automatic restart happens. Refusing it
# recovers nothing -- it does not restore the database, reverse a migration or
# bring the service back. It only declines to start a tree whose running
# contents nobody has established. Putting a previous tree back remains the
# owner's action, under separate authorization.
#
# When an authorized tranche supplies a mechanism that does cover the runtime
# files, this is the one place that changes.
prev_tree_runtime_integrity() {
  echo "   previous tree: runtime integrity is NOT established -- the installed node_modules has no digest, and frontend/dist cannot be re-verified against the install-time archive digest."
  echo "   Automatic restart is refused for that reason alone, whatever the checks above found. This refusal restores nothing; it declines to start an unverified tree."
  return 1
}

# Is it safe to put the previous application tree back and start it?
# Only when migration execution never began. COMPLETED means the schema moved
# forward; FAILED and BEGUN mean it may have moved part-way; UNKNOWN means we
# cannot say. In all four the previous tree would run against a database it was
# not written for, so it is not started. And only when that tree is itself a
# revision this deployment would be allowed to install: an automatic rollback
# must not reach a revision a deploy could not reach.
previous_tree_is_safe() {
  [ "$(migration_state)" = "NOT_BEGUN" ] || return 1
  prev_tree_is_eligible || return 1
  prev_tree_runtime_integrity
}

# Leave the deployment off rather than up against a database state nobody has
# verified. Stops what is running, then checks that it actually stopped, and
# says so either way: "offline" is a claim that needs evidence.
fail_closed() {
  local why="$1" st; st="$(migration_state)"
  echo "== FAIL CLOSED: ${why}"
  echo "   migration state: ${st}  (recorded by the installer, not inferred)"
  case "$st" in
    COMPLETED) echo "   The schema was migrated forward. The previous tree was written for the older schema." ;;
    FAILED)    echo "   A migration failed. Earlier migrations in the same run may have applied, and a statement that cannot run in a transaction stays applied." ;;
    BEGUN)     echo "   A migration started and reported no outcome. The schema may be part-way." ;;
    UNKNOWN)   echo "   No usable state record for this revision and attempt: it is absent, incomplete, unreadable, or belongs to another revision, attempt or execution. This is NOT evidence that no migration ran." ;;
  esac
  if [ "$st" = "NOT_BEGUN" ]; then
    echo "   Migration execution never began, so the database is as the previous tree left it."
    echo "   The previous tree itself is what cannot be restarted: see the previous-tree line above."
  fi
  step "stop the application and verify it is stopped"
  pm2u "pm2 stop episode-api episode-worker >/dev/null 2>&1 || true"
  local jl; jl="$(pm2u 'pm2 jlist' 2>/dev/null || true)"
  local still
  still="$(printf '%s' "$jl" | python3 -c 'import json,sys
try: d=json.load(sys.stdin)
except Exception: print("UNREADABLE"); sys.exit(0)
bad=[p["name"] for p in d if p.get("name") in ("episode-api","episode-worker") and p.get("pm2_env",{}).get("status")!="stopped"]
print(" ".join(bad) if bad else "")' 2>/dev/null || echo UNREADABLE)"
  if [ -z "$still" ]; then
    echo "   stopped: episode-api and episode-worker both report status=stopped"
  elif [ "$still" = "UNREADABLE" ]; then
    echo "   STOP NOT CONFIRMED: pm2's process list could not be read. The application may STILL BE RUNNING against an unverified database state."
  else
    echo "   STOP FAILED: ${still} did not stop. The application is STILL RUNNING against an unverified database state."
  fi
  echo "   Recovery point: ${CHECKPOINT_ID_SEEN:-see the install log}"
  echo "   No database was restored, reversed, replaced or refreshed. Recovery is"
  echo "   authorized by the owner, one action at a time (docs/runbooks/dev-environment.md)."
  exit 1
}

# Each execution needs an identity of its own: the same revision is deployed to
# dev more than once, and the deploy directory is named after the revision, so
# without this a previous attempt's record sits exactly where this one's goes.
DEPLOY_ATTEMPT_ID="${DEPLOY_ATTEMPT_ID:?set DEPLOY_ATTEMPT_ID to a value unique to this execution (the workflow uses run_id-run_attempt)}"
# And an identifier for this execution in particular, so that a second run of
# the same attempt cannot be mistaken for this one. A pid and a timestamp, not
# a secret; it is handed to the installer and checked in what comes back.
EXECUTION_ID="${EXECUTION_ID:-$$-$(date -u +%s)}"
export DEPLOY_ATTEMPT_ID EXECUTION_ID
echo "== deployment attempt ${DEPLOY_ATTEMPT_ID} of ${REF:0:12}"

# Everything about the delivered evidence that can be judged WITHOUT the staged
# tree is judged here, before the dev app is stopped. What cannot be judged here
# is the staged tree itself -- its checked-out revision and its ancestry from
# the floor -- because the tree does not exist until the installer clones it,
# and the installer runs after the stop. The installer repeats all of this on
# its own account: it can be invoked by hand, where there is no earlier gate.
step "delivered eligibility evidence (read-only; the dev app keeps running)"
ev_box() {
  local vals n
  vals="$(sed -n "s/^$1=//p" "$ELIGIBILITY_EVIDENCE" || true)"
  n="$(printf '%s\n' "$vals" | grep -c . || true)"
  [ "$n" = "1" ] || return 1
  printf '%s' "$vals"
}
# The same truthful state line, under the label that actually applies. An
# archive refusal is not an evidence refusal, and saying so would misdescribe
# what was checked.
arch_stop() {
  echo "== ARCHIVE REFUSED: $*"
  echo "   The dev app was NOT stopped. The live and rollback trees, the database and every checkpoint are as they were."
  echo "   Nothing was installed; no recovery is needed."
  exit 1
}
ev_stop() {
  echo "== EVIDENCE REFUSED: $*"
  echo "   The dev app was NOT stopped. The live and rollback trees, the database and every checkpoint are as they were."
  exit 1
}
[ -s "$ELIGIBILITY_EVIDENCE" ] || ev_stop "no eligibility evidence was delivered at ${ELIGIBILITY_EVIDENCE}."
[ ! -L "$ELIGIBILITY_EVIDENCE" ] || ev_stop "the delivered evidence path is a symlink."
# The delivery directory belongs to the application user, so a file read from
# it is a file the application runtime can replace. Verify the digest the
# workflow computed, copy into the protected directory as root, verify it
# again there, and read only that copy from here on -- the installer accepts
# no other path. This is the owner-trusted administrative channel doing the
# protecting; it does not defend against a privileged operator who can change
# both the authority and its evidence, and it does not claim to.
dir_is_protected "delivered evidence" || ev_stop "the protected evidence directory is not usable."
echo "$ELIGIBILITY_SHA256  $ELIGIBILITY_EVIDENCE" | sha256sum -c --quiet - \
  || ev_stop "the delivered evidence does not match the digest the workflow computed."
cp -f "$ELIGIBILITY_EVIDENCE" "${ELIGIBILITY_DIR}/delivered.new" || ev_stop "the delivered evidence could not be protected."
assign_privileged_record "${ELIGIBILITY_DIR}/delivered.new" \
  || { rm -f "${ELIGIBILITY_DIR}/delivered.new"; ev_stop "the protected copy of the evidence could not be given privileged ownership."; }
sync
mv -f "${ELIGIBILITY_DIR}/delivered.new" "${ELIGIBILITY_DIR}/delivered"
sync
ELIGIBILITY_EVIDENCE="${ELIGIBILITY_DIR}/delivered"
echo "$ELIGIBILITY_SHA256  $ELIGIBILITY_EVIDENCE" | sha256sum -c --quiet - \
  || ev_stop "the protected copy of the evidence does not match its digest."
echo "   verified against the workflow's digest and copied into ${ELIGIBILITY_DIR}, root-owned, mode 600"
[ -s "$ELIGIBILITY_EVIDENCE" ] || ev_stop "the protected evidence copy is empty."
[ "$(ev_box evidence_complete || true)" = "1" ] || ev_stop "the delivered evidence is incomplete, duplicated or unreadable."
[ "$(ev_box selected_revision || true)" = "$REF" ] || ev_stop "the evidence is not for ${REF:0:12}."
[ "$(ev_box validated_head || true)" = "$REF" ] || ev_stop "the validated head in the evidence is not ${REF:0:12}."
[ "$(ev_box isolation_floor || true)" = "$ISOLATION_FLOOR_SHA" ] || ev_stop "the evidence was produced against a different isolation floor."
[ "$(ev_box validation_workflow || true)" = "$EXPECT_WORKFLOW" ] || ev_stop "the evidence names the wrong validation workflow."
[ "$(ev_box validation_event || true)" = "$EXPECT_EVENT" ] || ev_stop "the evidence names the wrong validation event."
[ "$(ev_box validation_branch || true)" = "$EXPECT_BRANCH" ] || ev_stop "the evidence names the wrong validation branch."
[[ "$(ev_box validation_run_id || true)" =~ ^[0-9]+$ ]] || ev_stop "the evidence names no qualifying validation run."
[ "$(ev_box deploy_attempt_id || true)" = "$DEPLOY_ATTEMPT_ID" ] || ev_stop "the evidence belongs to another deployment attempt."
EV_BOX_CHECKS="$(ev_box required_checks || true)"
[ -n "$EV_BOX_CHECKS" ] || ev_stop "the evidence records no required-check conclusions."
[ "$(printf '%s\n' "$EV_BOX_CHECKS" | tr ',' '\n' | grep -c . || true)" = "${#REQUIRED_CHECKS[@]}" ] \
  || ev_stop "the evidence does not record exactly the ${#REQUIRED_CHECKS[@]} required check conclusions: ${EV_BOX_CHECKS}"
for want in "${REQUIRED_CHECKS[@]}"; do
  [ "$(printf '%s\n' "$EV_BOX_CHECKS" | tr ',' '\n' | grep -cxF "${want}=success" || true)" = "1" ] \
    || ev_stop "the evidence does not record exactly one '${want}=success': ${EV_BOX_CHECKS}"
done
echo "   $(ev_box validation_workflow) run $(ev_box validation_run_id) ($(ev_box validation_event) on $(ev_box validation_branch)) validated ${REF:0:12}: ${EV_BOX_CHECKS}"
echo "   not yet established here: the staged tree's own revision and its descent from the floor (the installer, after the stop)"

# ── The frontend archive, inspected BEFORE the application is stopped ──────
# An archive that can never be installed should not cost an outage. The
# installer owns the validator -- one implementation, so the check that runs
# here and the check that runs before extraction cannot drift apart -- and in
# this mode it inspects and exits without touching anything.
step "frontend archive inspection (read-only; the dev app keeps running)"
[ ! -L "$DIST_TARBALL" ] || arch_stop "the frontend archive is a symlink."
echo "$DIST_SHA256  $DIST_TARBALL" | sha256sum -c --quiet - \
  || arch_stop "the frontend archive does not match the digest the workflow computed."
if ! ARCHIVE_CHECK_ONLY=1 REF="$REF" DIST_TARBALL="$DIST_TARBALL" DIST_SHA256="$DIST_SHA256" \
     ISOLATION_FLOOR_SHA="$ISOLATION_FLOOR_SHA" ELIGIBILITY_DIR="$ELIGIBILITY_DIR" \
     ELIGIBILITY_EVIDENCE="$ELIGIBILITY_EVIDENCE" DEPLOY_ATTEMPT_ID="$DEPLOY_ATTEMPT_ID" \
     bash "$INSTALLER"; then
  arch_stop "the frontend archive did not pass inspection."
fi

# Nothing above this line changes the box, and neither does the preflight.
step "preflight (read-only; the dev app keeps running)"
[ -f "$PREFLIGHT" ] || { echo "== PREFLIGHT MISSING: $PREFLIGHT not found. Nothing was stopped or changed."; exit 1; }
if ! REF="$REF" MIGRATIONS_FILE="$MIGRATIONS_FILE" APP_USER="$APP_USER" APP_DIR="$APP_DIR" \
     CHECKPOINT_DIR="${CHECKPOINT_DIR:-}" CHECKPOINT_SCRIPT="${CHECKPOINT_SCRIPT:-}" \
     CHECKPOINT_SCRIPT_SHA256="${CHECKPOINT_SCRIPT_SHA256:-}" CHECKPOINT_OWNER="${CHECKPOINT_OWNER:-}" \
     CHECKPOINT_MIN_FREE_MIB="${CHECKPOINT_MIN_FREE_MIB:-}" CHECKPOINT_SIZE_FACTOR_PCT="${CHECKPOINT_SIZE_FACTOR_PCT:-}" \
     EXPECT_DATABASE="${EXPECT_DATABASE:-}" EXPECT_DATABASE_OID="${EXPECT_DATABASE_OID:-}" \
     EXPECT_DB_OWNER="${EXPECT_DB_OWNER:-}" EXPECT_DB_PORT="${EXPECT_DB_PORT:-}" EXPECT_DB_HOST="${EXPECT_DB_HOST:-}" \
     RECOVERY_STATE_FILE="${RECOVERY_STATE_FILE:-}" \
     VERIFIED_CHECKPOINT_DIR="${VERIFIED_CHECKPOINT_DIR:-}" \
     VERIFIED_CHECKPOINT_AUTHORIZATION="${VERIFIED_CHECKPOINT_AUTHORIZATION:-}" \
     DEPLOY_ATTEMPT_ID="$DEPLOY_ATTEMPT_ID" EXECUTION_ID="$EXECUTION_ID" \
     PREFLIGHT_RESULT_FILE="${PREFLIGHT_RESULT_FILE:-}" \
     bash "$PREFLIGHT"; then
  echo "== preflight REFUSED ${REF:0:12}: the dev app was not stopped; the live and rollback trees are as they were"
  exit 1
fi

# Read the preflight's machine-readable result. An unreadable or absent result
# is treated as "a migration may run", not as "none will".
RECOVERY_REQUIRED=1
if [ -n "${PREFLIGHT_RESULT_FILE:-}" ] && [ -r "${PREFLIGHT_RESULT_FILE:-}" ]; then
  PF_PENDING="$(sed -n 's/^pending=//p' "$PREFLIGHT_RESULT_FILE" | tail -1)"
  if [ "$PF_PENDING" = "0" ]; then RECOVERY_REQUIRED=0; fi
  echo "   preflight result: pending=${PF_PENDING:-unreadable} -> recovery stage $([ "$RECOVERY_REQUIRED" = 1 ] && echo required || echo "not required")"
else
  echo "   preflight result: not available -> recovery stage required (fail closed)"
fi
export RECOVERY_REQUIRED

step "stop the dev app"
pm2u "pm2 stop episode-api episode-worker >/dev/null 2>&1 || true"
# The process list has to be read and understood, not just printed. An
# unreadable list is not evidence that anything stopped, and the steps after
# this one take a checkpoint of a database and then migrate it: both need the
# writers gone. So an unreadable or still-online list stops the deploy here,
# before any checkpoint or migration, and nothing is restarted to compensate.
JL="$(pm2u 'pm2 jlist' 2>/dev/null || true)"
STOPSTATE="$(printf '%s' "$JL" | python3 -c 'import json,sys
try: apps=json.load(sys.stdin)
except Exception: print("UNREADABLE"); sys.exit(0)
if not isinstance(apps,list): print("UNREADABLE"); sys.exit(0)
seen={a.get("name"):a.get("pm2_env",{}).get("status") for a in apps if isinstance(a,dict)}
for n in ("episode-api","episode-worker"):
    print("  ",n,seen.get(n,"absent"))
bad=[n for n in ("episode-api","episode-worker") if seen.get(n,"absent") not in ("stopped","absent","errored")]
print("ONLINE "+" ".join(bad) if bad else "CONFIRMED")' 2>/dev/null || echo UNREADABLE)"
printf '%s\n' "$STOPSTATE" | sed '$d'
case "$(printf '%s' "$STOPSTATE" | tail -1)" in
  CONFIRMED) echo "   stop confirmed: neither process is online" ;;
  UNREADABLE)
    echo "== FAIL CLOSED: pm2's process list could not be read, so there is no evidence the dev app stopped."
    echo "   Nothing was checkpointed, migrated, installed or restarted. The stop command was issued; whether it took effect is unknown."
    echo "   The application may STILL BE RUNNING. Check it before retrying."
    exit 1 ;;
  ONLINE*)
    echo "== FAIL CLOSED: $(printf '%s' "$STOPSTATE" | tail -1 | cut -d' ' -f2-) did not stop."
    echo "   Nothing was checkpointed, migrated, installed or restarted. A checkpoint taken while the application writes is not a consistent recovery point, and a migration against a live writer is worse."
    exit 1 ;;
esac

step "install ${REF:0:12}"
if ! REF="$REF" DIST_TARBALL="$DIST_TARBALL" DIST_SHA256="$DIST_SHA256" MIGRATIONS_FILE="$MIGRATIONS_FILE" \
     RECOVERY_REQUIRED="${RECOVERY_REQUIRED:-}" RECOVERY_STATE_FILE="${RECOVERY_STATE_FILE:-}" \
     ISOLATION_FLOOR_SHA="$ISOLATION_FLOOR_SHA" ELIGIBILITY_EVIDENCE="$ELIGIBILITY_EVIDENCE" \
     ELIGIBILITY_DIR="$ELIGIBILITY_DIR" \
     CHECKPOINT_SCRIPT="${CHECKPOINT_SCRIPT:-}" CHECKPOINT_DIR="${CHECKPOINT_DIR:-}" \
     CHECKPOINT_MIN_FREE_MIB="${CHECKPOINT_MIN_FREE_MIB:-}" CHECKPOINT_SIZE_FACTOR_PCT="${CHECKPOINT_SIZE_FACTOR_PCT:-}" \
     PG_MAJOR="${PG_MAJOR:-}" \
     EXPECT_DATABASE="${EXPECT_DATABASE:-}" EXPECT_DATABASE_OID="${EXPECT_DATABASE_OID:-}" \
     EXPECT_DB_OWNER="${EXPECT_DB_OWNER:-}" EXPECT_DB_PORT="${EXPECT_DB_PORT:-}" EXPECT_DB_HOST="${EXPECT_DB_HOST:-}" \
     VERIFIED_CHECKPOINT_DIR="${VERIFIED_CHECKPOINT_DIR:-}" \
     VERIFIED_CHECKPOINT_AUTHORIZATION="${VERIFIED_CHECKPOINT_AUTHORIZATION:-}" \
     bash "$INSTALLER"; then
  echo "== install FAILED before or during the tree swap"
  # `|| true`: with no state file at all, sed exits non-zero, and `set -e` would
  # abort the deploy here instead of reporting UNKNOWN and failing closed.
  CHECKPOINT_ID_SEEN="$(sed -n 's/^checkpoint_id=//p' "${RECOVERY_STATE_FILE:-/dev/null}" 2>/dev/null | tail -1 || true)"
  if ! previous_tree_is_safe; then
    fail_closed "the install failed and the database state is not certain, so the previous tree is NOT being started."
  fi
  # Migration execution never began, so the database is as the previous tree
  # left it. This is the one failure where putting it back is still correct.
  if [ ! -d "$APP_DIR" ] && [ -d "$PREV" ]; then echo "   moving the previous tree back"; mv "$PREV" "$APP_DIR"; fi
  if [ -d "$APP_DIR" ]; then echo "   restarting the existing tree (migration never began)"; start_apps; verify || true; fi
  exit 1
fi

step "start ${REF:0:12}"
start_apps
if ! verify; then
  # `|| true`: with no state file at all, sed exits non-zero, and `set -e` would
  # abort the deploy here instead of reporting UNKNOWN and failing closed.
  CHECKPOINT_ID_SEEN="$(sed -n 's/^checkpoint_id=//p' "${RECOVERY_STATE_FILE:-/dev/null}" 2>/dev/null | tail -1 || true)"
  if ! previous_tree_is_safe; then
    fail_closed "the new revision started but did not verify, and a migration ran, so the previous tree is NOT being put back."
  fi
  echo "== verification FAILED: putting the previous tree back (migration never began)"
  pm2u "pm2 stop episode-api episode-worker >/dev/null 2>&1 || true"
  if [ -d "$PREV" ]; then
    rm -rf "$APP_DIR.failed"; mv "$APP_DIR" "$APP_DIR.failed"; mv "$PREV" "$APP_DIR"
    start_apps
    if verify; then echo "   previous tree restored and healthy; failed tree at $APP_DIR.failed"; else echo "   previous tree restored but NOT healthy"; fi
    pm2u "pm2 save >/dev/null 2>&1 || true"
  else
    echo "   no previous tree to restore"
  fi
  exit 1
fi

step "pm2 save"
pm2u "pm2 save 2>&1 | tail -1"
python3 -c 'import json;[print("   saved:",a["name"],a.get("status")) for a in json.load(open("/home/'"$APP_USER"'/.pm2/dump.pm2"))]'
echo "   running: $(pm2u "git -C '$APP_DIR' rev-parse HEAD")"
echo "   disk: $(df -h / | awk 'NR==2{print $4" free ("$5" used)"}')"
step "done"
