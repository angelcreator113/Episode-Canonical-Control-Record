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
# 1. Clones the public repository at REF into a staging folder, checks the
#    checked-out SHA equals REF, and checks REF descends from the
#    owner-configured isolation revision floor before anything else happens.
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
# The owner-configured isolation revision floor. No default and no inference:
# an installer that cannot be told the floor cannot establish eligibility.
FLOOR="${ISOLATION_FLOOR_SHA:?set ISOLATION_FLOOR_SHA to the owner-configured isolation revision floor}"
# How far back the staged clone may be deepened looking for the floor, and in
# what steps. Bounded on purpose: an unbounded deepen is a full-history clone
# on a 2 GB box, and an unanswerable ancestry question must end in a refusal
# rather than in an ever-growing fetch.
FLOOR_DEEPEN_STEP="${FLOOR_DEEPEN_STEP:-50}"
FLOOR_DEEPEN_ROUNDS="${FLOOR_DEEPEN_ROUNDS:-10}"
# Overridable so the harness can drive the bound itself, but clamped, so that
# an override cannot turn a bounded search into an unbounded one. Lowering it
# only makes the search refuse sooner, which is the safe direction.
#
# What the clamp bounds, exactly: the NUMBER OF DEEPENING REQUESTS this script
# will make (at most 20) and the commit count asked for in each (at most 200).
# It is not a bound on objects or bytes transferred. How much a deepening
# request actually fetches depends on the commit graph -- merges, branch
# fan-in, tree and blob churn between the commits it reaches -- so on an
# arbitrary history the same 20 rounds of 200 can mean very different
# transfers. No transfer size, disk use or peak memory has been measured here,
# and none is claimed.
[[ "$FLOOR_DEEPEN_STEP" =~ ^[0-9]+$ ]] && [ "$FLOOR_DEEPEN_STEP" -ge 1 ] && [ "$FLOOR_DEEPEN_STEP" -le 200 ] \
  || { echo "FLOOR_DEEPEN_STEP must be 1..200" >&2; exit 1; }
[[ "$FLOOR_DEEPEN_ROUNDS" =~ ^[0-9]+$ ]] && [ "$FLOOR_DEEPEN_ROUNDS" -ge 1 ] && [ "$FLOOR_DEEPEN_ROUNDS" -le 20 ] \
  || { echo "FLOOR_DEEPEN_ROUNDS must be 1..20" >&2; exit 1; }
# The CI verification the selector performed, delivered by the workflow over
# the same sha256-verified channel as this script. Required: the installer
# does not certify that CI passed, it checks what it was given.
ELIGIBILITY_EVIDENCE="${ELIGIBILITY_EVIDENCE:?set ELIGIBILITY_EVIDENCE to the delivered eligibility evidence file}"
# The exact check set, workflow, event and branch the evidence must name. These
# must agree with REQUIRED_JOBS, VALIDATE_WORKFLOW, VALIDATE_EVENT and
# VALIDATE_BRANCH in scripts/dev-db/select-deploy-commit.sh, and a test asserts
# the three files agree. A nonempty list of arbitrary passing checks is NOT a
# pass: the named checks are the deployment contract, and a substitution is a
# different contract wearing the same shape.
REQUIRED_CHECKS=("Tests" "Route Validation" "Cost Exposure Audit")
EXPECT_WORKFLOW=".github/workflows/validate.yml"
EXPECT_EVENT="push"
EXPECT_BRANCH="main"
# An execution identity is required here too, not only in the orchestrator. The
# installer cannot tell a delivered evidence file from a hand-written one by
# inspecting it; what it can do is refuse unless the evidence names the attempt
# it was invoked for. An unsupported manual invocation that cannot produce
# matching evidence therefore refuses rather than approving itself.
DEPLOY_ATTEMPT_ID="${DEPLOY_ATTEMPT_ID:?set DEPLOY_ATTEMPT_ID to the authorized deployment attempt this install belongs to}"
# Where the eligibility record is kept. NOT beside the tree: ${HOME_DIR} belongs
# to the application user, and a file in a directory you own can be unlinked and
# replaced whatever its own mode says -- so a record kept there is a record the
# application runtime can rewrite. This is an owner-provisioned directory with
# no default, validated below before anything is written to it.
ELIGIBILITY_DIR="${ELIGIBILITY_DIR:?set ELIGIBILITY_DIR to the root-owned directory the eligibility record is kept in}"
# And the delivered evidence must be read from inside it. The SSM delivery
# directory is chowned to the application user so the app can read the
# tarball, which makes every file in it replaceable by the application
# runtime -- so the orchestrator copies the digest-verified evidence into the
# protected directory first, and this is the only path accepted here. An
# installer handed an application-writable file refuses instead of reading it.
EVIDENCE_EXPECTED="${ELIGIBILITY_DIR}/delivered"

# The evidence directory, and every directory above it, must be beyond the
# application user's reach. Ownership and the write bits are both checked, at
# every level: a root-owned directory inside a user-writable one is not
# protected, because the parent's owner can replace it wholesale. Mode alone is
# never enough, and a symlink anywhere on the path is refused outright rather
# than resolved, because what it points at can change after the check.
#
# This does not protect against root, or against another privileged operator:
# nothing here can, and nothing here claims to. What it establishes is that the
# ORDINARY APPLICATION RUNTIME -- the unprivileged user the API and worker run
# as -- cannot modify, unlink or replace the record.
# ── The application's numeric identity ─────────────────────────────────────
#
# Resolved once, numerically, and required to resolve. Previously an
# unresolvable application identity made the exclusions INERT: the comparison
# was skipped and the record was accepted anyway. A lookup that cannot
# establish who the application is cannot establish that the application is
# excluded, so it refuses.
#
# The group list covers the primary group AND the supplementary groups: a
# record in any group the application belongs to is a record the application
# can be given.
APP_UID_N=""
APP_GID_N=""
APP_GIDS=""
resolve_app_identity() {
  local u g gs one
  [ -z "$APP_UID_N" ] || return 0
  u="$(id -u "$APP_USER" 2>/dev/null || true)"
  case "$u" in
    ''|*[!0-9]*) echo "IDENTITY REFUSED: the application user '${APP_USER}' has no resolvable numeric uid (got '${u:-}')" >&2; return 1 ;;
  esac
  g="$(id -g "$APP_USER" 2>/dev/null || true)"
  case "$g" in
    ''|*[!0-9]*) echo "IDENTITY REFUSED: the application user '${APP_USER}' has no resolvable numeric primary gid (got '${g:-}')" >&2; return 1 ;;
  esac
  gs="$(id -G "$APP_USER" 2>/dev/null || true)"
  [ -n "$gs" ] || { echo "IDENTITY REFUSED: the application user '${APP_USER}' has no resolvable group list" >&2; return 1; }
  for one in $gs; do
    case "$one" in
      ''|*[!0-9]*) echo "IDENTITY REFUSED: the application user '${APP_USER}' has a non-numeric group list ('${gs}')" >&2; return 1 ;;
    esac
  done
  # The primary group is always part of the set, whatever `id -G` reported.
  case " $gs " in *" $g "*) ;; *) gs="$g $gs" ;; esac
  APP_UID_N="$u"; APP_GID_N="$g"; APP_GIDS="$gs"
  return 0
}

# Is this numeric gid one the application belongs to?
is_app_group() {
  case " ${APP_GIDS} " in *" $1 "*) return 0 ;; esac
  return 1
}

validate_eligibility_dir() {
  local d="$1" cur owner gidnum mode
  resolve_app_identity || return 1
  case "$d" in /*) ;; *) echo "ELIGIBILITY REFUSED: '$d' is not an absolute path" >&2; return 1 ;; esac
  case "$d" in *//*|*/.|*/..|*/./*|*/../*) echo "ELIGIBILITY REFUSED: '$d' is not a normalized path" >&2; return 1 ;; esac
  [ ! -L "$d" ] || { echo "ELIGIBILITY REFUSED: '$d' is a symlink" >&2; return 1; }
  [ -d "$d" ] || { echo "ELIGIBILITY REFUSED: '$d' is not an existing directory; the owner provisions it" >&2; return 1; }
  # Never inside the application user's home, however it is spelled.
  case "$d" in "$HOME_DIR"|"$HOME_DIR"/*) echo "ELIGIBILITY REFUSED: '$d' is inside ${HOME_DIR}, which the application user owns" >&2; return 1 ;; esac
  cur="$d"
  while : ; do
    [ ! -L "$cur" ] || { echo "ELIGIBILITY REFUSED: '$cur' on the path to the record is a symlink" >&2; return 1; }
    owner="$(stat -c '%u' "$cur" 2>/dev/null || true)"
    gidnum="$(stat -c '%g' "$cur" 2>/dev/null || true)"
    mode="$(stat -c '%a' "$cur" 2>/dev/null || true)"
    # Owned by the privileged user this installer runs as -- root in the
    # supported path, enforced by the root check above. Compared by uid
    # against the real effective uid, which no stubbed command can change.
    [ "$owner" = "$EUID" ] || { echo "ELIGIBILITY REFUSED: '$cur' is not owned by the privileged installer user (uid ${owner:-unknown})" >&2; return 1; }
    case "$mode" in
      *[2367]|*[2367]?) echo "ELIGIBILITY REFUSED: '$cur' is group- or world-writable (mode ${mode})" >&2; return 1 ;;
    esac
    # By numeric gid against the application's whole group set, not by
    # comparing a group NAME with the application's USERNAME -- which only
    # ever held under the convention that the two are spelled the same.
    case "$gidnum" in
      ''|*[!0-9]*) echo "ELIGIBILITY REFUSED: '$cur' has no readable numeric group (got '${gidnum:-}')" >&2; return 1 ;;
    esac
    ! is_app_group "$gidnum" \
      || { echo "ELIGIBILITY REFUSED: '$cur' is group-owned by an application group (gid ${gidnum})" >&2; return 1; }
    [ "$owner" != "$APP_UID_N" ] || { echo "ELIGIBILITY REFUSED: '$cur' is owned by the application user" >&2; return 1; }
    [ "$cur" != "/" ] || break
    cur="$(dirname "$cur")"
  done
  for n in current previous staged staged.new; do
    [ ! -L "${d}/${n}" ] || { echo "ELIGIBILITY REFUSED: ${d}/${n} is a symlink" >&2; return 1; }
  done
  return 0
}

# The group the evidence must belong to, resolved NUMERICALLY and separately.
#
# `chown "$EUID:"` asked chown to look the owner's login group up in the
# password database, so on a host where the effective uid has no passwd entry
# the whole spec is rejected and the assignment never happens. The group is
# therefore resolved here, on its own, from getegid() -- a syscall, not a
# database lookup -- and the result is checked before it is used.
#
# The effective group is NOT assumed to be the intended privileged group: it
# is accepted as that group only after it is established to be numeric and
# established NOT to be the application user's group. Where those differ the
# assignment refuses rather than guessing, because a record in the
# application's group is a record the application can be given.
# WHICH group is the privileged one, and on what authority:
#
#   - This script refuses to run unless `id -u` is 0 (see the root check
#     below), and the deployment authority that invokes it is SSM
#     AWS-RunShellScript, which runs as root. The privileged IDENTITY is
#     therefore established by the architecture, not chosen here.
#   - Every ancestor of the record directory must already be owned by that
#     same effective user ($EUID). The privileged group the filesystem policy
#     establishes is that user's own primary group, read from getegid().
#   - Nothing in the deployment authority, the workflow variables or the
#     filesystem policy names any other group. A group is therefore not
#     selected because it differs from the application's -- it is the
#     privileged user's own, and it is then CHECKED against the application's
#     whole group set.
#
# What this does NOT establish: a dedicated deployment group distinct from
# root's. That would require a new group on the box, which is outside this
# correction.
privileged_gid() {
  local gid
  resolve_app_identity || return 1
  gid="$(id -g 2>/dev/null || true)"
  case "$gid" in
    ''|*[!0-9]*) echo "OWNERSHIP REFUSED: the privileged group id could not be resolved numerically (got '${gid:-}')" >&2; return 1 ;;
  esac
  ! is_app_group "$gid" \
    || { echo "OWNERSHIP REFUSED: the privileged group (gid ${gid}) is one of the application user's groups" >&2; return 1; }
  printf '%s' "$gid"
}

# Assign owner and group numerically, then READ BACK owner, group and mode and
# refuse unless all three are what the policy requires. The assignment is not
# trusted because the command exited 0: it is established by looking.
assign_privileged_record() {
  local f="$1" gid owner group mode
  gid="$(privileged_gid)" || return 1
  # The leading '+' on each operand forces NUMERIC interpretation. Without
  # it chown resolves each operand as a NAME first, so an account or group
  # literally named "0" would take precedence over the id.
  chown -- "+${EUID}:+${gid}" "$f" || { echo "OWNERSHIP REFUSED: could not assign +${EUID}:+${gid} to '$f'" >&2; return 1; }
  chmod 600 -- "$f" || { echo "OWNERSHIP REFUSED: could not set mode 600 on '$f'" >&2; return 1; }
  owner="$(stat -c '%u' "$f" 2>/dev/null || true)"
  group="$(stat -c '%g' "$f" 2>/dev/null || true)"
  mode="$(stat -c '%a' "$f" 2>/dev/null || true)"
  [ "$owner" = "$EUID" ] || { echo "OWNERSHIP REFUSED: '$f' is owned by uid ${owner:-unknown}, not the privileged installer user" >&2; return 1; }
  [ "$group" = "$gid" ] || { echo "OWNERSHIP REFUSED: '$f' is in group ${group:-unknown}, not the privileged group ${gid}" >&2; return 1; }
  [ "$mode" = "600" ] || { echo "OWNERSHIP REFUSED: '$f' has mode ${mode:-unknown}, not 600" >&2; return 1; }
  [ "$owner" != "$APP_UID_N" ] || { echo "OWNERSHIP REFUSED: '$f' is owned by the application user" >&2; return 1; }
  ! is_app_group "$group" \
    || { echo "OWNERSHIP REFUSED: '$f' is in an application group (gid ${group})" >&2; return 1; }
  return 0
}

step() { echo "== $*"; }
as_app() { sudo -u "$APP_USER" -H bash -lc "$1"; }
# Remove the staged tree and its own temporary evidence files, and nothing
# else, ever.
#
# The target is not trusted because of how it is spelled. A suffix check and a
# string comparison against the protected paths are both defeated by the same
# things: an alias for the same directory (a trailing slash, a doubled slash,
# a /./ or a /../ segment), and a symlinked parent that makes a safe-looking
# path resolve somewhere else. So the target is established by IDENTITY:
#
#   1. It must be exactly the intended staging location, ${HOME_DIR}/episode-metadata.next.
#   2. Nothing on the path to it may be a symlink -- refused, not resolved,
#      because what a link points at can change between the check and the rm.
#   3. Its resolved parent must be the resolved HOME_DIR, so a staging path
#      reached through a relinked parent is not the staging path.
#   4. Its resolved self must not equal, contain or sit inside any protected
#      path, which catches an overlap introduced by configuration rather than
#      by spelling.
#
# A cleanup that cannot establish all four does not run. Leaving a staged tree
# behind costs disk; removing the wrong directory costs the rollback.
clean_stage() {
  local t="$STAGE" parent rp rk
  [ -n "$t" ] || { echo "cleanup skipped: no staging path" >&2; return 0; }
  [ "$t" = "${HOME_DIR}/episode-metadata.next" ] \
    || { echo "cleanup skipped: '$t' is not the intended staging location" >&2; return 0; }
  # No symlink anywhere on the path, including the target itself.
  parent="$t"
  while : ; do
    [ ! -L "$parent" ] || { echo "cleanup skipped: '$parent' on the staging path is a symlink" >&2; return 0; }
    [ "$parent" != "/" ] || break
    parent="$(dirname "$parent")"
  done
  # The resolved parent must be the resolved home directory.
  rp="$(cd "$(dirname "$t")" 2>/dev/null && pwd -P || true)"
  rk="$(cd "$HOME_DIR" 2>/dev/null && pwd -P || true)"
  [ -n "$rp" ] && [ -n "$rk" ] && [ "$rp" = "$rk" ] \
    || { echo "cleanup skipped: '$t' does not resolve inside ${HOME_DIR}" >&2; return 0; }
  # Resolved, the target must not touch a protected path in either direction.
  local target="${rp}/episode-metadata.next" keep rkeep
  for keep in "$APP_DIR" "$PREV" "$CONF" "$HOME_DIR" "${EV_DIR:-}" "${ELIGIBILITY_DIR:-}" \
              "${CHECKPOINT_DIR:-}" "${VERIFIED_CHECKPOINT_DIR:-}" /; do
    [ -n "$keep" ] || continue
    rkeep="$(cd "$keep" 2>/dev/null && pwd -P || printf '%s' "$keep")"
    # Never a protected path itself -- root and the home directory included.
    [ "$target" != "$rkeep" ] || { echo "cleanup skipped: '$target' is also a protected path" >&2; return 0; }
    # / and the home directory are the staging location's OWN ancestors: the
    # target is expected to sit beneath them, and the containment rule would
    # otherwise refuse the one directory this function exists to remove.
    # Named here rather than left to depend on how a pattern happens to match.
    case "$rkeep" in
      /|"$rk") ;;
      *) case "$target" in "$rkeep"/*) echo "cleanup skipped: '$target' is inside the protected path '$rkeep'" >&2; return 0 ;; esac ;;
    esac
    # No protected path may sit inside the target, whatever it is.
    case "$rkeep" in "$target"/*) echo "cleanup skipped: the protected path '$rkeep' is inside '$target'" >&2; return 0 ;; esac
  done
  rm -rf "$target"
  # The staging tree's own temporary evidence, by exact name. current and
  # previous are never touched here: a refusal must not disturb what the
  # rollback path reads.
  if [ -n "${EV_DIR:-}" ] && [ -d "${EV_DIR}" ] && [ ! -L "${EV_DIR}" ]; then
    rm -f "${EV_DIR}/staged" "${EV_DIR}/staged.new"
  fi
}

free() { df -h / | awk 'NR==2{print $4" free ("$5" used)"}'; }

[ "$(id -u)" -eq 0 ] || { echo "must run as root" >&2; exit 1; }
[[ "$REF" =~ ^[0-9a-f]{40}$ ]] || { echo "REF must be a full 40-character commit sha" >&2; exit 1; }
[[ "$FLOOR" =~ ^[0-9a-f]{40}$ ]] || { echo "ISOLATION_FLOOR_SHA must be a full, lowercase, 40-character commit sha" >&2; exit 1; }
[ -s "$DIST_TARBALL" ] || { echo "missing $DIST_TARBALL" >&2; exit 1; }
# The application's own configuration is checked on the normal install path, not
# here: an archive-only inspection has no business requiring it, and requiring it
# made the pre-stop check refuse for a reason that has nothing to do with the
# archive. The digest is verified inside archive_preconditions, AFTER the file's
# type, ownership, permissions and ancestors are established -- reading a file as
# root is itself an access, so it comes after the checks, not before them.

# ── The frontend archive ──────────────────────────────────────────────────
# Inspection is SEPARATE from member filtering, and a failed inspection is not
# an empty member list. The old form could not tell the two apart:
#
#   BAD="$(tar -tzf "$f" | grep -E '^/|(^|/)\.\.(/|$)' | head -5 || true)"
#
# With `set -o pipefail`, a corrupt or truncated archive makes tar fail, the
# `|| true` swallows it, BAD is empty and the gate REPORTS SUCCESS. It also saw
# only member NAMES: a symlink, a hard link or a device node whose name looked
# ordinary passed and was then created inside the tree nginx serves.
#
# Inspection and extraction are now the same mechanism -- python3's tarfile,
# already a prerequisite of these scripts -- so there is no second parser whose
# idea of a member name might differ from the extractor's. Nothing is piped and
# nothing is parsed line by line: member names are objects, so a name holding a
# newline or a quote is a name, not two lines.
#
# The archive is application content. Only what the frontend build actually
# produces is permitted: regular files and directories. Links and special files
# are refused outright rather than resolved.
archive_check() {
  local src="$1" dest="${2:-}"
  command -v python3 >/dev/null 2>&1 || { echo "ARCHIVE REFUSED: python3 is required to inspect '${src}' and is not available" >&2; return 1; }
  ARCHIVE_SRC="$src" ARCHIVE_DEST="$dest" python3 - <<'PYEOF'
import gzip, os, sys, tarfile, posixpath
src = os.environ["ARCHIVE_SRC"]
dest = os.environ.get("ARCHIVE_DEST") or ""

def refuse(msg):
    sys.stderr.write("ARCHIVE REFUSED: %s\n" % msg)
    raise SystemExit(1)

# Inspection. A corrupt, truncated, empty or non-gzip archive raises here, and
# raising is a refusal -- never an empty listing.
try:
    tf = tarfile.open(src, "r:gz")
except Exception as e:
    refuse("'%s' could not be read as a gzip archive (%s)" % (src, type(e).__name__))
try:
    try:
        members = tf.getmembers()
    except Exception as e:
        refuse("'%s' could not be inspected to its end (%s)" % (src, type(e).__name__))
    if not members:
        refuse("'%s' contains no members" % src)

    seen = {}
    keep = []
    for m in members:
        name = m.name
        # Ambiguous or unsupported names. Python surrogate-escapes bytes that are
        # not valid UTF-8; those cannot be represented safely, so they refuse.
        if not name or "\x00" in name:
            refuse("a member name is empty or contains a NUL byte")
        try:
            name.encode("utf-8")
        except UnicodeEncodeError:
            refuse("a member name is not valid UTF-8 and cannot be represented safely")
        if any(ord(c) < 32 or ord(c) == 127 for c in name):
            refuse("a member name contains a control character")
        # Absolute paths and traversal, on the normalized path.
        if name.startswith("/") or (len(name) > 1 and name[1] == ":"):
            refuse("'%s' is an absolute member path" % name)
        parts = [q for q in name.replace(os.sep, "/").split("/") if q not in ("", ".")]
        if ".." in parts:
            refuse("'%s' traverses out of the archive root" % name)
        # The build's own archive root entry. `tar -C frontend/dist -czf ... .`
        # emits "./" first; it is expected, carries nothing, and is not a member
        # to extract.
        norm = posixpath.join(*parts) if parts else ""
        if norm == "":
            if not m.isdir():
                refuse("the archive root entry '%s' is not an ordinary directory entry" % name)
            continue
        # Types. Only what a frontend build produces.
        if m.issym():
            refuse("'%s' is a symbolic link; the frontend artifact needs none" % name)
        if m.islnk():
            refuse("'%s' is a hard link; the frontend artifact needs none" % name)
        if m.ischr() or m.isblk() or m.isfifo() or m.isdev():
            refuse("'%s' is a special file" % name)
        if not (m.isreg() or m.isdir()):
            refuse("'%s' is not a regular file or a directory" % name)
        kind = "d" if m.isdir() else "f"
        if norm in seen:
            if seen[norm] == kind:
                refuse("'%s' appears more than once under the same normalized path" % norm)
            refuse("'%s' is declared as both a file and a directory" % norm)
        seen[norm] = kind
        keep.append((m, norm, kind))
    # File/directory conflicts across the whole member set, in both directions:
    # no member may be written THROUGH a path the archive also declares a file.
    for _m, norm, _kind in keep:
        anc = posixpath.dirname(norm)
        while anc:
            if seen.get(anc) == "f":
                refuse("'%s' would be written through '%s', which the archive declares a file" % (norm, anc))
            anc = posixpath.dirname(anc)

    # THE WHOLE STREAM. getmembers() stops at the end-of-archive marker, so it
    # never reaches the gzip CRC32/ISIZE trailer: a corrupt or truncated tail
    # went entirely unseen, and a matching SHA-256 says these are the bytes the
    # workflow built, not that those bytes are a well-formed archive.
    #
    # The supported policy for tar termination, stated rather than assumed: the
    # last member's data is followed by at least two 512-byte zero blocks, and
    # every byte after the last member must be NUL. Anything else -- a short
    # tail, a second concatenated archive, appended junk -- is unsupported and
    # refused. The end offset is computed from the last member rather than read
    # out of tarfile's internal position, so it does not depend on how far
    # getmembers() happened to advance.
    end = 0
    for m in members:
        if m.isreg():
            end = max(end, m.offset_data + ((m.size + 511) // 512) * 512)
        else:
            end = max(end, m.offset_data)
    seen_bytes = 0
    try:
        with gzip.open(src, "rb") as raw:
            while True:
                chunk = raw.read(1 << 20)
                if not chunk:
                    break
                start = seen_bytes
                seen_bytes += len(chunk)
                if seen_bytes <= end:
                    continue
                tail = chunk[max(0, end - start):]
                if tail.strip(b"\x00"):
                    refuse("'%s' carries unsupported trailing content after the end of the archive" % src)
    except Exception as e:
        refuse("'%s' is not a complete, valid gzip stream (%s)" % (src, type(e).__name__))
    if seen_bytes < end + 1024:
        refuse("'%s' is truncated: the archive is not terminated by two zero blocks" % src)

    if not dest:
        sys.stdout.write("%d members, all regular files or directories\n" % len(keep))
        raise SystemExit(0)

    # Extraction. Members are written one at a time, by us: no stored owner,
    # group, mode or time is ever applied, and nothing is resolved through a
    # link, because no link survived inspection. The destination is absolute and
    # every write is joined to it, so no member can escape it.
    root = os.path.realpath(dest)
    if not os.path.isdir(root):
        refuse("the extraction destination '%s' is not a directory" % dest)
    nf = nd = 0
    for m, norm, kind in keep:
        target = os.path.join(root, *norm.split("/"))
        if not (target == root or target.startswith(root + os.sep)):
            refuse("'%s' would be written outside the extraction destination" % norm)
        if kind == "d":
            os.makedirs(target, mode=0o755, exist_ok=True)
            nd += 1
            continue
        parent = os.path.dirname(target)
        os.makedirs(parent, mode=0o755, exist_ok=True)
        rf = tf.extractfile(m)
        if rf is None:
            refuse("'%s' has no readable content" % norm)
        fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o644)
        with os.fdopen(fd, "wb") as out:
            while True:
                chunk = rf.read(1 << 20)
                if not chunk:
                    break
                out.write(chunk)
        nf += 1
    sys.stdout.write("%d files, %d directories\n" % (nf, nd))
finally:
    tf.close()
PYEOF
}

# A protected extraction boundary: every ancestor root-owned, none a symlink,
# none group- or world-writable, none in an application group. The application
# user cannot redirect a path it cannot write, so this holds FOR the extraction
# rather than being rechecked after it.
path_is_protected() {
  local d="$1" cur owner gidnum mode
  resolve_app_identity || return 1
  case "$d" in /*) ;; *) echo "ARCHIVE REFUSED: '$d' is not an absolute path" >&2; return 1 ;; esac
  cur="$d"
  while : ; do
    [ ! -L "$cur" ] || { echo "ARCHIVE REFUSED: '$cur' on the extraction path is a symlink" >&2; return 1; }
    if [ -e "$cur" ]; then
      owner="$(stat -c '%u' "$cur" 2>/dev/null || true)"
      gidnum="$(stat -c '%g' "$cur" 2>/dev/null || true)"
      mode="$(stat -c '%a' "$cur" 2>/dev/null || true)"
      [ "$owner" = "$EUID" ] || { echo "ARCHIVE REFUSED: '$cur' is not owned by the privileged installer user (uid ${owner:-unknown})" >&2; return 1; }
      case "$mode" in
        *[2367]|*[2367]?) echo "ARCHIVE REFUSED: '$cur' is group- or world-writable (mode ${mode})" >&2; return 1 ;;
      esac
      case "$gidnum" in
        ''|*[!0-9]*) echo "ARCHIVE REFUSED: '$cur' has no readable numeric group (got '${gidnum:-}')" >&2; return 1 ;;
      esac
      ! is_app_group "$gidnum" \
        || { echo "ARCHIVE REFUSED: '$cur' is group-owned by an application group (gid ${gidnum})" >&2; return 1; }
      [ "$owner" != "$APP_UID_N" ] || { echo "ARCHIVE REFUSED: '$cur' is owned by the application user" >&2; return 1; }
    fi
    [ "$cur" != "/" ] || break
    cur="$(dirname "$cur")"
  done
  return 0
}

# Everything that must hold before the archive is READ as root. Ownership, type,
# permissions and ancestors first; the digest afterwards. Called twice -- once on
# the pre-stop inspection and once at the handoff -- because npm ci runs as the
# application user in between, so "it was protected earlier" is a different
# statement from "it is protected now".
archive_preconditions() {
  local f="$DIST_TARBALL" owner mode
  [ ! -L "$f" ] || { echo "ARCHIVE REFUSED: '$f' is a symlink" >&2; return 1; }
  [ -f "$f" ] || { echo "ARCHIVE REFUSED: '$f' is not a regular file" >&2; return 1; }
  path_is_protected "$(dirname "$f")" || return 1
  owner="$(stat -c '%u' "$f" 2>/dev/null || true)"
  [ "$owner" = "$EUID" ] \
    || { echo "ARCHIVE REFUSED: '$f' is not owned by the privileged installer user (uid ${owner:-unknown})" >&2; return 1; }
  resolve_app_identity || return 1
  [ "$owner" != "$APP_UID_N" ] \
    || { echo "ARCHIVE REFUSED: '$f' is owned by the application user" >&2; return 1; }
  mode="$(stat -c '%a' "$f" 2>/dev/null || true)"
  case "$mode" in
    600|400) ;;
    *) echo "ARCHIVE REFUSED: '$f' is mode ${mode:-unknown}; the delivered archive must be 600 or 400" >&2; return 1 ;;
  esac
  # Only now is it read.
  echo "$DIST_SHA256  $f" | sha256sum -c --quiet - \
    || { echo "ARCHIVE REFUSED: '$f' does not match the digest the workflow computed" >&2; return 1; }
}

# Early refusal. The orchestrator calls this BEFORE it stops the application, so
# an archive that can never be installed never costs an outage. One validator,
# called twice -- not two copies that can drift apart. The identity, protection,
# digest and inspection checks all still apply here; only the application's own
# configuration does not, and nothing on this path installs, migrates, stops or
# starts anything.
if [ -n "${ARCHIVE_CHECK_ONLY:-}" ]; then
  archive_preconditions || exit 1
  SUMMARY="$(archive_check "$DIST_TARBALL")" || exit 1
  echo "== archive inspected before the application was stopped: ${SUMMARY}"
  exit 0
fi

# The normal install path keeps the configuration prerequisites it always had.
for f in "$CONF/app.env" "$CONF/local-db.env"; do
  [ -s "$f" ] || { echo "missing $f" >&2; exit 1; }
done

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

# --- Isolation revision eligibility, re-established here ------------------
# The selector already checked this on the runner, against main's full
# history. It is checked AGAIN here, in the staged tree's own repository,
# because the installer must not take the selector's word for it: this is the
# last point before the recovery stage, the migration and the tree swap, and
# the only one that sees the tree that will actually run. The check reads
# git's object graph, not a file the staged revision supplies, so a revision
# cannot assert its own eligibility.
#
# A depth-1 fetch carries no ancestry, so the history is deepened in bounded
# steps until the floor is present and reachable. Three outcomes, and only the
# first installs: reachable (eligible); the repository is no longer shallow and
# the floor still is not an ancestor (definitively ineligible); the rounds run
# out (undetermined). Undetermined refuses -- ancestry that cannot be
# established is not eligibility.
#
# The deepening has a second purpose. It leaves the floor commit in the
# installed tree's own object store, which is what lets a later automatic
# rollback re-check this tree's eligibility locally, with no network.
step "eligibility: ${REF:0:12} must descend from the isolation floor ${FLOOR:0:12}"
ELIGIBLE=no
for _ in $(seq 1 "$FLOOR_DEEPEN_ROUNDS"); do
  if as_app "git -C '$STAGE' cat-file -e '${FLOOR}^{commit}'" 2>/dev/null \
     && as_app "git -C '$STAGE' merge-base --is-ancestor '$FLOOR' HEAD" 2>/dev/null; then
    ELIGIBLE=yes; break
  fi
  [ "$(as_app "git -C '$STAGE' rev-parse --is-shallow-repository" 2>/dev/null || echo true)" = "true" ] || break
  as_app "git -C '$STAGE' fetch -q --deepen=$FLOOR_DEEPEN_STEP origin '$REF'" 2>/dev/null || break
done
if [ "$ELIGIBLE" != yes ]; then
  echo "== ELIGIBILITY REFUSED: ${REF:0:12} could not be shown to descend from the isolation floor ${FLOOR:0:12}." >&2
  echo "   Either it predates the floor, or it was branched before it, or its ancestry could not be established within ${FLOOR_DEEPEN_ROUNDS} deepening round(s)." >&2
  echo "   ${REF:0:12} is NOT installed. Nothing was migrated, checkpointed or swapped; the live and rollback trees are as they were." >&2
  # The staged clone is removed, so a refusal leaves no partial tree occupying
  # the disk the next attempt's guard measures. Guarded: see clean_stage.
  clean_stage
  exit 1
fi
echo "   ${REF:0:12} descends from ${FLOOR:0:12} (checked in the staged tree's own repository)"

# --- The delivered CI evidence -------------------------------------------
# This is what the installer is NOT able to establish for itself: the box has
# no GitHub credential and no path to the API, so it cannot ask whether CI
# passed. What it can do is refuse to proceed unless it has been handed
# evidence that the selector did ask, and unless that evidence binds to this
# revision, this floor and this deployment attempt. A record the installer
# wrote out of its own confidence would certify nothing; this one is checked.
#
# Its integrity across the wire is the delivery channel's: the workflow
# computes the sha256 and the box verifies file against digest before this
# script runs, the same way this script itself is verified. See the report's
# trust boundary: this is verified install-time evidence of a past
# verification, NOT live CI verification by the box.
step "eligibility record location: ${ELIGIBILITY_DIR}"
validate_eligibility_dir "$ELIGIBILITY_DIR" || { clean_stage; exit 1; }
EV_DIR="$ELIGIBILITY_DIR"
echo "   root-owned at every level, not group- or world-writable, no symlink on the path"

step "delivered eligibility evidence input"
[ "$ELIGIBILITY_EVIDENCE" = "$EVIDENCE_EXPECTED" ] \
  || { echo "== EVIDENCE REFUSED: eligibility evidence must be read from ${EVIDENCE_EXPECTED}, not '${ELIGIBILITY_EVIDENCE}'. ${REF:0:12} is NOT installed; nothing was migrated or changed." >&2; clean_stage; exit 1; }
[ ! -L "$ELIGIBILITY_EVIDENCE" ] \
  || { echo "== EVIDENCE REFUSED: ${ELIGIBILITY_EVIDENCE} is a symlink." >&2; clean_stage; exit 1; }
EV_OWNER="$(stat -c '%u' "$ELIGIBILITY_EVIDENCE" 2>/dev/null || true)"
EV_MODE="$(stat -c '%a' "$ELIGIBILITY_EVIDENCE" 2>/dev/null || true)"
[ "$EV_OWNER" = "$EUID" ] \
  || { echo "== EVIDENCE REFUSED: ${ELIGIBILITY_EVIDENCE} is not owned by the privileged installer user (uid ${EV_OWNER:-unknown})." >&2; clean_stage; exit 1; }
case "$EV_MODE" in
  *[2367]|*[2367]?) echo "== EVIDENCE REFUSED: ${ELIGIBILITY_EVIDENCE} is group- or world-writable (mode ${EV_MODE})." >&2; clean_stage; exit 1 ;;
esac
echo "   read from the protected directory, owned by the privileged user, not group- or world-writable, not a symlink"

step "eligibility evidence for ${REF:0:12}"
[ -s "$ELIGIBILITY_EVIDENCE" ] || { echo "== EVIDENCE REFUSED: no eligibility evidence was delivered at ${ELIGIBILITY_EVIDENCE}. ${REF:0:12} is NOT installed; nothing was migrated or changed." >&2; clean_stage; exit 1; }
# Exactly one value per field: a duplicated or contradictory field is not a
# field, and "the last one wins" is how a contradiction becomes an approval.
ev() {
  local vals n
  vals="$(sed -n "s/^$1=//p" "$ELIGIBILITY_EVIDENCE" || true)"
  n="$(printf '%s\n' "$vals" | grep -c . || true)"
  [ "$n" = "1" ] || return 1
  printf '%s' "$vals"
}
ev_refuse() { echo "== EVIDENCE REFUSED: $*. ${REF:0:12} is NOT installed; nothing was migrated or changed." >&2; clean_stage; exit 1; }
[ "$(ev evidence_complete || true)" = "1" ] || ev_refuse "the delivered evidence is incomplete, duplicated or unreadable"
EV_REV="$(ev selected_revision || true)";      [ "$EV_REV" = "$REF" ]   || ev_refuse "the evidence is for ${EV_REV:0:12}, not ${REF:0:12}"
EV_HEAD="$(ev validated_head || true)";        [ "$EV_HEAD" = "$REF" ]  || ev_refuse "the validated head in the evidence is ${EV_HEAD:0:12}, not ${REF:0:12}"
EV_FLOOR="$(ev isolation_floor || true)";      [ "$EV_FLOOR" = "$FLOOR" ] || ev_refuse "the evidence was produced against floor ${EV_FLOOR:0:12}, not the configured ${FLOOR:0:12}"
EV_RUN="$(ev validation_run_id || true)";      [[ "$EV_RUN" =~ ^[0-9]+$ ]] || ev_refuse "the evidence names no qualifying validation run"
EV_WF="$(ev validation_workflow || true)";     [ "$EV_WF" = "$EXPECT_WORKFLOW" ]   || ev_refuse "the evidence names validation workflow '${EV_WF}', not ${EXPECT_WORKFLOW}"
EV_EVENT="$(ev validation_event || true)";     [ "$EV_EVENT" = "$EXPECT_EVENT" ]   || ev_refuse "the evidence names validation event '${EV_EVENT}', not ${EXPECT_EVENT}"
EV_BRANCH="$(ev validation_branch || true)";   [ "$EV_BRANCH" = "$EXPECT_BRANCH" ] || ev_refuse "the evidence names validation branch '${EV_BRANCH}', not ${EXPECT_BRANCH}"
EV_CHECKS="$(ev required_checks || true)";     [ -n "$EV_CHECKS" ]      || ev_refuse "the evidence records no required-check conclusions"
# The EXACT set, each exactly once, each success, and nothing else. Checked
# name by name rather than by shape: a list of unrelated passing checks, a
# substituted name, a duplicate or an extra entry are each a different claim
# from the one the deployment contract requires.
EV_COUNT="$(printf '%s\n' "$EV_CHECKS" | tr ',' '\n' | grep -c . || true)"
[ "$EV_COUNT" = "${#REQUIRED_CHECKS[@]}" ] \
  || ev_refuse "the evidence records ${EV_COUNT} check conclusion(s), not the ${#REQUIRED_CHECKS[@]} this deployment requires: ${EV_CHECKS}"
for want in "${REQUIRED_CHECKS[@]}"; do
  n="$(printf '%s\n' "$EV_CHECKS" | tr ',' '\n' | grep -cxF "${want}=success" || true)"
  [ "$n" = "1" ] || ev_refuse "the evidence does not record exactly one '${want}=success': ${EV_CHECKS}"
done
EV_ATTEMPT="$(ev deploy_attempt_id || true)"
[ -n "$EV_ATTEMPT" ] && [ "$EV_ATTEMPT" = "$DEPLOY_ATTEMPT_ID" ] \
  || ev_refuse "the evidence belongs to deployment attempt '${EV_ATTEMPT}', not ${DEPLOY_ATTEMPT_ID}"
echo "   ${EV_WF} run ${EV_RUN} (${EV_EVENT} on ${EV_BRANCH}) validated ${EV_HEAD:0:12}: ${EV_CHECKS}"

# The record beside the tree, built FROM the delivered evidence rather than
# from this script's own say-so. record_complete last, as everywhere else: a
# half-written record is not a record. It is evidence ABOUT this tree and
# never a substitute for looking at the tree -- the rollback check re-reads
# the tree's actual HEAD, its cleanliness and its ancestry as well.
{ printf 'deploy_ref=%s\n' "$REF"
  printf 'isolation_floor=%s\n' "$FLOOR"
  printf 'attempt_id=%s\n' "${DEPLOY_ATTEMPT_ID:-}"
  printf 'execution_id=%s\n' "${EXECUTION_ID:-}"
  printf 'validation_workflow=%s\n' "$EV_WF"
  printf 'validation_event=%s\n' "$EV_EVENT"
  printf 'validation_branch=%s\n' "$EV_BRANCH"
  printf 'validation_run_id=%s\n' "$EV_RUN"
  printf 'validated_head=%s\n' "$EV_HEAD"
  printf 'required_checks=%s\n' "$EV_CHECKS"
  printf 'dist_sha256=%s\n' "$DIST_SHA256"
  printf 'verified_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf 'record_complete=1\n'; } > "${EV_DIR}/staged.new"
# Root-owned, readable only by root, in a directory validated above as being
# outside the application user's reach at every level. Mode is the last layer
# here, not the only one. The assignment is established before the record is
# rotated into place: a record whose ownership could not be set is not a
# record, so the installer refuses here rather than carrying on with one the
# application might be able to reach.
if ! assign_privileged_record "${EV_DIR}/staged.new"; then
  rm -f "${EV_DIR}/staged.new"
  # The same validated cleanup every other refusal on this path uses -- not a
  # second deletion mechanism, and no protected-path exclusion relaxed. It
  # refuses rather than removing when any safety condition does not hold, so
  # the diagnostic says which of the two happened.
  clean_stage
  if [ -e "$STAGE" ]; then
    echo "== EVIDENCE REFUSED: the eligibility record could not be given privileged ownership. ${REF:0:12} is NOT installed: the database was not migrated and the staged tree was not activated. The staged tree at ${STAGE} was NOT removed -- cleanup refused it. The live and rollback trees are unchanged." >&2
  else
    echo "== EVIDENCE REFUSED: the eligibility record could not be given privileged ownership. ${REF:0:12} is NOT installed: the database was not migrated and the staged tree was not activated. The staged tree was removed. The live and rollback trees are unchanged." >&2
  fi
  exit 1
fi
sync
mv -f "${EV_DIR}/staged.new" "${EV_DIR}/staged"
sync

step "npm ci"
T0=$(date +%s)
as_app "cd '$STAGE' && npm ci --no-audit --no-fund --loglevel=error"
echo "done in $(( $(date +%s) - T0 ))s; node_modules $(du -sh "$STAGE/node_modules" | cut -f1); disk: $(free)"

step "frontend/dist from the off-box build"
# Extraction does not happen in the staged tree. $STAGE/frontend is written by
# the application user, so a destination created there can be replaced with a
# link between the moment it is made and the moment it is written -- and a check
# immediately before extraction only narrows that window, it does not close it.
#
# So the archive is extracted, as root, into a fresh directory beside it inside
# the already-protected delivery location, whose ancestors the trusted bootstrap
# established before any delivered script ran. The application user cannot write
# any part of that path, so containment holds DURING extraction and not merely
# at a checkpoint before it. The validated content is then handed to the
# application user, by the application user, into its own tree: no privileged
# write ever passes through an application-controlled path.
ARCHIVE_UNPACK="$(dirname "$DIST_TARBALL")/dist-unpack"
arch_refuse() {
  echo "== ARCHIVE REFUSED: $*" >&2
  echo "   ${REF:0:12} is NOT installed. The application was already stopped by the orchestrator; no migration began, the live and rollback trees are unchanged, and current/previous evidence was not touched." >&2
  rm -rf "$ARCHIVE_UNPACK" 2>/dev/null || true
  clean_stage
  if [ -e "$STAGE" ]; then
    echo "   The staged tree at ${STAGE} was NOT removed -- cleanup refused it. Owner-authorized recovery is needed to start the application again." >&2
  else
    echo "   The staged tree was removed. Owner-authorized recovery is needed to start the application again." >&2
  fi
  exit 1
}

# The bytes inspected must be the bytes extracted. The archive is root-owned and
# unreachable by the application user, and its digest is checked again here, at
# the last moment before it is read -- npm ci ran as the application user in
# between, so "it matched at the top of the script" is not the same statement.
archive_preconditions || arch_refuse "the frontend archive is not safe to read here."

# The extraction location is established as protected BEFORE anything is removed
# or created there: a destructive cleanup through an unprotected parent is itself
# a privileged write to a path someone else may control.
[ ! -L "$ARCHIVE_UNPACK" ] || arch_refuse "'${ARCHIVE_UNPACK}' is a symlink."
path_is_protected "$(dirname "$ARCHIVE_UNPACK")" || arch_refuse "the extraction location's parent is not protected."
rm -rf "$ARCHIVE_UNPACK"
install -d -m 700 "$ARCHIVE_UNPACK" || arch_refuse "the protected extraction directory could not be created."
path_is_protected "$ARCHIVE_UNPACK" || arch_refuse "the extraction destination is not protected."
UNPACKED="$(archive_check "$DIST_TARBALL" "$ARCHIVE_UNPACK")" || arch_refuse "the frontend archive did not pass inspection."
echo "   extracted under root into ${ARCHIVE_UNPACK}: ${UNPACKED}"

# Nothing is activated until the content is known complete.
[ -s "$ARCHIVE_UNPACK/index.html" ] || arch_refuse "index.html is missing from the extracted frontend content."

# The handoff. The application user copies the validated content into its own
# tree; root writes nothing there. The destination is remade first so a previous
# attempt cannot leave anything behind.
# THE EXPECTED CONTENT, established by root from the validated extraction before
# anything crosses the boundary. This is the authority the transfer is checked
# against; the receiving side's own listing is never the authority.
content_manifest() {
  ( cd "$1" 2>/dev/null || exit 1
    find . -mindepth 1 -printf '%y %p\n' | LC_ALL=C sort
    find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum ) | sha256sum | cut -d' ' -f1
}
EXPECT_MANIFEST="$(content_manifest "$ARCHIVE_UNPACK")" \
  || arch_refuse "the validated content could not be summarized before the handoff."

# THE HANDOFF. Every operation inside the staged tree runs under the application
# identity -- removal, creation, reception, file creation and verification -- so
# no privileged write passes through a path the application user controls. Root
# only produces a stream from content it has already validated in protected
# storage; it never opens, removes or creates anything beneath $STAGE.
#
# The application user cannot reach the protected extraction directory and does
# not need to: it reads the content from its standard input. The directory is
# mode 700 inside a 700 delivery directory, so the archive, the delivered
# scripts and the eligibility evidence all stay unreachable to it.
as_app "set -euo pipefail
  d='${STAGE}/frontend'
  [ ! -L \"\$d\" ] || { echo 'the staged frontend directory is a symlink' >&2; exit 1; }
  mkdir -p \"\$d\"
  [ ! -L \"\$d/dist\" ] || { echo 'the staged frontend/dist path is a symlink' >&2; exit 1; }
  rm -rf \"\$d/dist\"
  mkdir -p \"\$d/dist\"" \
  || arch_refuse "the staged frontend destination could not be prepared by the application user."

# A trusted-content stream, not an untrusted archive: these bytes were produced
# by root from the tree the structured parser just wrote, so nothing here parses
# attacker-supplied input. The untrusted archive is still read only by the
# parser, and only in protected storage.
tar -C "$ARCHIVE_UNPACK" -cf - . \
  | as_app "set -euo pipefail; tar -C '${STAGE}/frontend/dist' -xf - --no-same-owner --no-same-permissions" \
  || arch_refuse "the validated frontend content could not be transferred to the staged tree."

# Completeness, against root's manifest. The application user reports what it
# received; root compares that report with its own expectation and never reads
# the staged tree itself.
GOT_MANIFEST="$(as_app "set -euo pipefail
  cd '${STAGE}/frontend/dist'
  { find . -mindepth 1 -printf '%y %p\n' | LC_ALL=C sort
    find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum; } | sha256sum | cut -d' ' -f1")" \
  || arch_refuse "the transferred frontend content could not be verified by the application user."
[ "$GOT_MANIFEST" = "$EXPECT_MANIFEST" ] \
  || arch_refuse "the transferred frontend content does not match the validated archive content."
echo "   transferred to ${STAGE}/frontend/dist under ${APP_USER} and verified against the validated content"

# Measured on root's own validated copy, not on the staged tree: a privileged
# read through an application-controlled path is still a privileged access, and
# the two are byte-identical by the manifest comparison above.
DIST_SIZE="$(du -sh "$ARCHIVE_UNPACK" | cut -f1)"
rm -rf "$ARCHIVE_UNPACK"
echo "dist ${DIST_SIZE}; disk: $(free)"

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
rm -f "${EV_DIR}/previous"
# The eligibility record moves with its tree, both ways, so that what sits
# beside a tree always describes that tree and not its predecessor.
if [ -d "$APP_DIR" ]; then
  mv "$APP_DIR" "$PREV"
  if [ -f "${EV_DIR}/current" ]; then mv -f "${EV_DIR}/current" "${EV_DIR}/previous"; fi
fi
if [ -f "${EV_DIR}/staged" ]; then
  mv -f "${EV_DIR}/staged" "${EV_DIR}/current"
fi
mv "$STAGE" "$APP_DIR"
sync
as_app "ln -sfn '$DEV_ENV' '$APP_DIR/.env'"
echo "installed $(as_app "git -C '$APP_DIR' rev-parse --short=12 HEAD") at $APP_DIR; previous tree at $PREV; disk: $(free)"
