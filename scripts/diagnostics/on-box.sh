#!/usr/bin/env bash
# scripts/diagnostics/on-box.sh — the server half of the Diagnostics workflow
# (.github/workflows/diagnostics.yml; F-Tools-2, 2026-10-29).
#
# Runs on the production box only, as ubuntu, through the PrimeStudios-Diagnostics
# SSM document, which copies scripts/diagnostics/ out of a commit already on
# origin/main and runs this file with one check name from a fixed list. It reads
# and reports; it changes nothing: no pm2 restart, no git checkout, no writes to
# the app tree, the database or AWS. It never calls `aws`.
#
# It works when the API is down: the SSM agent is a separate service, and every
# item below runs on its own (a failure is reported, then the next item runs).
#
# Everything printed passes through redact.js (keys, tokens, passwords, emails,
# IPs, internal host names), and the total is capped below SSM's 24,000-character
# output limit. It never prints an .env value, `pm2 env`, `pm2 describe` or an
# unfiltered `pm2 jlist` (those carry the app's environment).
#
# Usage: on-box.sh <check> <sha>
#   health        load, memory, disk, pm2 processes, nginx, SSM agent, local /health
#   deploy-state  deployed commit vs origin/main, tree clean, unfinished-deploy marker
#   app-logs      last lines of the API's error and output logs
#   worker-logs   last lines of the worker's error and output logs
#   nginx-logs    nginx error log tail; access-log status counts and top 5xx paths
#   db            database connectivity, read-only proof, migration state
#   db-schema     table list with column counts
#   db-counts     row counts (fixed table list) and largest tables
#   db-season-integrity  Season Planning counts in three classes, from one
#                 read-only transaction; ends with an END line (dispatch only)
#   self-test     runs as ubuntu, file modes, redaction works, database refuses writes
#   archive-integrity  the extracted bundle verifies ITSELF: that the authoritative
#                 validator and the offline classifier are present, are byte for
#                 byte what the requested revision holds (the expected digests come
#                 from the box's own git object store, never from the extracted
#                 files), load, and export what their callers rely on. It opens no
#                 database connection, runs no SQL and reads no credentials file.
#   db-snapshot   the daily database snapshot (F-Tools-2 Amendment 1), in pages:
#                 on-box.sh db-snapshot <sha> <page> <run>. Page 0 builds the
#                 masked snapshot once, gzipped and base64'd, in a mode-600 file
#                 under /tmp named for the run; each page returns one slice
#                 below SSM's output limit; the last page removes the file.
# Exit: 0 ok; 1 a check reported a failure; 2 refused (bad arguments, CLAUDECODE, root).

set -uo pipefail

CHECK="${1:-}"
TARGET="${2:-}"
HERE="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="${APP_DIR:-/home/ubuntu/episode-metadata}"
LOG_DIR="${LOG_DIR:-$APP_DIR/logs}"
NGINX_LOG_DIR="${NGINX_LOG_DIR:-/var/log/nginx}"
API_APP="episode-api-prod-hotfix"
HEALTH_URL="${BOX_HEALTH_URL:-http://localhost:3000/health}"
MAX_BYTES=22000
RC=0

refuse() { printf 'REFUSED: %s\n' "$1"; exit 2; }

if [ -n "${CLAUDECODE:-}" ]; then
  refuse "CLAUDECODE is set, so this is a Claude Code session. Only the Diagnostics workflow runs this, on the box."
fi
case "$CHECK" in
  health|deploy-state|app-logs|worker-logs|nginx-logs|db|db-schema|db-counts|db-season-integrity|self-test|archive-integrity|db-snapshot) ;;
  *) refuse "unknown check '$CHECK'." ;;
esac
if ! printf '%s' "$TARGET" | grep -qE '^[0-9a-f]{40}$'; then
  refuse "the commit must be a full 40-character SHA."
fi
if [ "$(id -u)" = "0" ]; then
  refuse "run as ubuntu, not root."
fi

# Node 20 from nvm, as scripts/deploy/workflow-deploy.sh does. A missing node
# is reported, and the shell-only items still run.
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [ -s "$NVM_DIR/nvm.sh" ]; then
  # shellcheck disable=SC1091
  . "$NVM_DIR/nvm.sh" >/dev/null 2>&1
  nvm use 20 >/dev/null 2>&1 || echo "note: nvm could not select node 20"
fi
HAVE_NODE=0
if command -v node >/dev/null 2>&1; then HAVE_NODE=1; fi

# Masks secrets and personal data. Without node, falls back to dropping the line
# content of anything that looks sensitive, so nothing passes unmasked.
mask() {
  if [ "$HAVE_NODE" = 1 ]; then
    node "$HERE/redact.js"
  else
    sed -E \
      -e 's/(password|secret|token|key|authorization|cookie)[^ ]*[=:].*/\1=[redacted]/Ig' \
      -e 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/[email]/g' \
      -e 's/([0-9]{1,3}\.){3}[0-9]{1,3}/[ip]/g' \
      -e 's/(AKIA|ASIA)[A-Z0-9]{16}/[aws-key-id]/g' \
      -e 's/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/[jwt]/g' \
      | cut -c1-400
  fi
}

section() { printf '\n## %s\n' "$1"; }

# Tails a file, masked. Missing or unreadable files are reported, not fatal.
tail_file() {
  local file="$1" lines="$2"
  if [ ! -e "$file" ]; then echo "(missing: $file)"; return; fi
  if [ ! -r "$file" ]; then echo "(not readable by $(id -un): $file)"; return; fi
  echo "last $lines lines of $file (modified $(date -u -r "$file" '+%Y-%m-%d %H:%M UTC')):"
  tail -n "$lines" "$file" | mask
}

check_health() {
  section "box"
  echo "time: $(date -u '+%Y-%m-%d %H:%M:%S UTC')"
  echo "uptime: $(uptime -p 2>/dev/null || uptime)"
  echo "load: $(cut -d' ' -f1-3 /proc/loadavg 2>/dev/null || echo unknown)"
  free -m 2>/dev/null | sed 's/^/  /' || echo "  memory: unknown"
  df -h / "$HOME" 2>/dev/null | sed 's/^/  /' || echo "  disk: unknown"

  section "processes (pm2)"
  if [ "$HAVE_NODE" = 1 ] && command -v pm2 >/dev/null 2>&1; then
    # Only these fields leave the box; pm2 jlist also carries each process's environment.
    pm2 jlist 2>/dev/null | node -e '
      let s = ""; process.stdin.on("data", (c) => { s += c; }).on("end", () => {
        let list = [];
        try { list = JSON.parse(s); } catch (e) { console.log("pm2 jlist did not return JSON"); return; }
        if (!list.length) console.log("no pm2 processes");
        for (const p of list) {
          const e = p.pm2_env || {};
          const up = e.pm_uptime ? Math.round((Date.now() - e.pm_uptime) / 60000) + " min" : "-";
          const mem = p.monit && p.monit.memory ? Math.round(p.monit.memory / 1048576) + " MB" : "-";
          const cpu = p.monit ? p.monit.cpu + "%" : "-";
          console.log(`  ${p.name}: ${e.status}; restarts ${e.restart_time}; up ${up}; memory ${mem}; cpu ${cpu}`);
        }
      });' || { echo "pm2 summary failed"; RC=1; }
  else
    echo "pm2 or node not on PATH for $(id -un)"; RC=1
  fi

  section "services"
  echo "nginx: $(systemctl is-active nginx 2>/dev/null || echo unknown)"
  echo "ssm agent: $(systemctl is-active snap.amazon-ssm-agent.amazon-ssm-agent 2>/dev/null || systemctl is-active amazon-ssm-agent 2>/dev/null || echo unknown)"

  section "api health (on the box, $HEALTH_URL)"
  local code body
  body="$(curl -sS -m 10 -o - -w '\n%{http_code}' "$HEALTH_URL" 2>&1)"
  code="$(printf '%s' "$body" | tail -n 1)"
  echo "http status: $code"
  printf '%s\n' "$body" | sed '$d' | head -c 1500 | mask
  case "$code" in 2*) ;; *) RC=1 ;; esac

  # Readiness: media executables, worker registration, disk headroom
  # (scripts/diagnostics/readiness.js, Diagnostics C, D and E). Appended to
  # this check, so there is no new check name: the workflow's option list,
  # runner.sh's two case statements, the case statement above and the SSM
  # document's allowedValues are all unchanged, and no application deployment,
  # SSM document update or IAM change is involved.
  #
  # It never changes RC. The health verdict stays the verdict of the checks
  # above: a readiness section that cannot be assembled reports itself as not
  # established and nothing else moves.
  #
  # Its output goes through mask() as a second net. The first net is
  # readiness.js's own output schema, which has no code path from an
  # environment value to a printed line.
  local readiness redis="not attempted"
  local -a bound=() pm2_bound=()
  if command -v timeout >/dev/null 2>&1; then
    # Wall-clock ceilings for the whole block, outside readiness.js's own
    # per-command bounds (2 version probes at 3s + 5 directory measurements at
    # 5s = 31s worst case, all inside the 35s below). -k follows SIGTERM with
    # SIGKILL after the grace, so a child that ignores SIGTERM cannot outlive
    # the bound, and GNU timeout signals the whole process group, so a
    # grandchild cannot be orphaned past it either.
    #
    # Conservative ceiling for this block, grace periods included: the Redis
    # probe runs first at 2+1 = 3s, then the pipeline, whose three stages run
    # concurrently, so it ends when node is killed at 35+5 = 40s (pm2's 5+2 = 7s
    # runs inside that). 3 + 40 = 43s, against the SSM document's 120s.
    #
    # That is this block's ceiling, NOT the check's. check_health already runs
    # commands with no bound of their own: the pm2 summary above, free, df,
    # uptime, both systemctl reads, and mask itself (node redact.js). Only the
    # curl is capped, at 10s. So 43 + 10 = 53s is the configured part of the
    # 120s; the rest belongs to commands that were never bounded. One of those
    # hanging exhausts the SSM limit whatever this block costs, and bounding
    # them is a change to the existing checks, not to this one.
    bound=(timeout -k 5 35)
    pm2_bound=(timeout -k 2 5)
    # TCP reachability only. This does NOT establish that Redis is healthy or
    # answering the Bull protocol; the report says so.
    if timeout -k 1 2 bash -c "exec 3<>/dev/tcp/127.0.0.1/${REDIS_PORT:-6379}" 2>/dev/null; then
      redis="TCP reachable"
    else
      redis="TCP not reachable"
    fi
  fi
  if [ "$HAVE_NODE" = 1 ]; then
    # `null`, not `[]`, when pm2 does not answer: an empty list would say every
    # process is absent, which is a different claim from "pm2 did not answer".
    # readiness.js reports a non-list as unknown.
    readiness="$({ "${pm2_bound[@]}" pm2 jlist 2>/dev/null || echo null; } \
      | READINESS_HOME="$HOME" READINESS_APP_DIR="$APP_DIR" READINESS_REDIS="$redis" \
        "${bound[@]}" node "$HERE/readiness.js" 2>/dev/null | mask)"
  else
    readiness=""
  fi
  if [ -n "$readiness" ]; then
    printf '%s\n' "$readiness"
  else
    section "readiness"
    echo "  observation: not established (node is not on PATH, or the readiness sections produced no output)"
  fi
}

check_deploy_state() {
  section "deployed commit"
  cd "$APP_DIR" || { echo "missing $APP_DIR"; RC=1; return; }
  echo "HEAD: $(git rev-parse HEAD 2>/dev/null) $(git log -1 --format='%cd %s' --date=format:'%Y-%m-%d %H:%M' 2>/dev/null | mask)"
  local main; main="$(git rev-parse origin/main 2>/dev/null || echo unknown)"
  echo "origin/main (last fetched): $main"
  if [ "$main" != unknown ]; then
    echo "commits on main not deployed: $(git rev-list --count HEAD..origin/main 2>/dev/null || echo unknown)"
    echo "commits deployed but not on main: $(git rev-list --count origin/main..HEAD 2>/dev/null || echo unknown)"
  fi
  local dirty; dirty="$(git status --porcelain --untracked-files=no 2>/dev/null | wc -l)"
  echo "tracked files modified on the box: $dirty"
  if [ -e "$HOME/.episode-deploy-unfinished" ]; then
    echo "unfinished-deploy marker: PRESENT (a deploy moved the tree but the restart has not completed)"; RC=1
  else
    echo "unfinished-deploy marker: none"
  fi
  echo "frontend build: $(stat -c '%y' "$APP_DIR/frontend/dist/index.html" 2>/dev/null | cut -d. -f1 || echo missing)"
  echo "node: $(node -v 2>/dev/null || echo none)"
}

check_app_logs() {
  section "API errors"; tail_file "$LOG_DIR/error.log" 120
  section "API output"; tail_file "$LOG_DIR/out.log" 60
}

check_worker_logs() {
  section "worker errors"; tail_file "$LOG_DIR/worker-error.log" 100
  section "worker output"; tail_file "$LOG_DIR/worker-out.log" 40
}

check_nginx_logs() {
  section "nginx errors"; tail_file "$NGINX_LOG_DIR/error.log" 60
  section "nginx access (last 5000 requests)"
  local f="$NGINX_LOG_DIR/access.log"
  if [ ! -r "$f" ]; then echo "(missing or not readable: $f)"; return; fi
  # Combined log format: the status is the 9th field, the path the 7th. Query
  # strings are dropped (they can carry tokens); IPs are never printed.
  echo "status codes:"
  tail -n 5000 "$f" | awk '{print $9}' | sort | uniq -c | sort -rn | head -10 | sed 's/^/  /'
  echo "top paths returning 5xx:"
  tail -n 5000 "$f" | awk '$9 ~ /^5/ {split($7, p, "?"); print $9, p[1]}' | sort | uniq -c | sort -rn | head -10 | mask | sed 's/^/  /'
}

run_db() {
  local mode="$1"
  section "database ($mode)"
  if [ "$HAVE_NODE" != 1 ]; then echo "node is not available; cannot run the database check"; RC=1; return; fi
  APP_DIR="$APP_DIR" node "$HERE/db-check.js" "$mode" 2>&1 | mask
  local rc="${PIPESTATUS[0]}"
  if [ "$rc" != 0 ]; then RC=1; fi
}

check_self_test() {
  section "box self-test"
  if [ "$(id -un)" = "ubuntu" ]; then echo "PASS runs as ubuntu"; else echo "FAIL runs as $(id -un)"; RC=1; fi
  local ro="$HOME/.episode-readonly.env"
  if [ -e "$ro" ]; then
    local m; m="$(stat -c '%a %U' "$ro")"
    if [ "$m" = "600 ubuntu" ]; then echo "PASS $ro is 600 ubuntu"; else echo "FAIL $ro is $m (want 600 ubuntu)"; RC=1; fi
  else
    echo "FAIL $ro does not exist (setup step 3)"; RC=1
  fi
  # Fake values in the shapes the filter must catch; none may survive.
  local probe out
  probe="key AKIA$(printf 'Z%.0s' {1..16}) password=hunter2 a@b.example 10.1.2.3 eyJaaaaaaaaa.bbbbbbbbbb.cccccccccc"
  out="$(printf '%s\n' "$probe" | mask)"
  if printf '%s' "$out" | grep -qE 'AKIA|hunter2|a@b|10\.1\.2\.3|eyJ'; then
    echo "FAIL redaction let a probe value through"; RC=1
  else
    echo "PASS redaction masks keys, passwords, emails, IPs and JWTs"
  fi
  run_db self-test
}

# ---------------------------------------------------------------------------
# archive-integrity (D7-9D/D7-9E, Evoni, 2026-12-23): the extracted bundle
# verifies ITSELF, before anything is trusted to run from it.
#
# Why it is its own check and not part of self-test: self-test ends in a
# database connection (run_db self-test), and this operation must be able to
# run with no database connection at all. Verifying before a connection is not
# verifying without one.
#
# Two INDEPENDENT sources of identity, which is the whole point:
#   expected -- the box's own git object store, at the requested revision
#               (git cat-file blob <sha>:<path>), the same object store the SSM
#               document already trusts for `git merge-base --is-ancestor`;
#   observed -- the file as it was extracted on disk.
# A damaged, truncated or substituted member therefore cannot vouch for itself.
# Nothing is loaded until its identity agrees, nothing is loaded whose declared
# dependencies are not the approved ones, and the classifier is not loaded at
# all unless the validator it requires has already been verified and loaded.
#
# It opens no database connection, runs no SQL, reads no credentials file, no
# .env and no storage configuration, calls no AWS API, signs nothing, touches
# no storage object, starts no worker and runs no media binary.
#
# Output is fixed categories, a 40-character revision and 16-character digest
# prefixes of PUBLIC repository files. No path, no exception text, no account
# identifier, no credential, no storage reference, no configuration value.
# ---------------------------------------------------------------------------
# EXECUTION BUDGET, inside the outer ceiling and distinct from it.
#
# These bounds cover THIS operation only: the two expected-identity git reads,
# and the one node run that inspects, reads, hashes, checks dependencies, loads
# and reports. Worst case 2*(10+2) + (20+5) = 49s.
#
# They do NOT bound the archive preparation that happens BEFORE this script
# runs -- the SSM document's own `git fetch origin main`, `git merge-base`,
# `git archive` and `tar`. That work is network-dependent and is bounded only
# by the document's 120-second timeoutSeconds. No node-side timeout reaches it.
#
# If the timeout mechanism itself is unavailable the check FAILS. It does not
# fall back to running unbounded: health accepts that degradation for a status
# report, but this operation is the gate other work would rest on.
ARCHIVE_MAX_BYTES="${ARCHIVE_MAX_BYTES:-262144}"
ARCHIVE_TIMEOUT="${ARCHIVE_TIMEOUT:-timeout}"
ARCHIVE_GIT_S="${ARCHIVE_GIT_S:-10}"
ARCHIVE_GIT_KILL_S="${ARCHIVE_GIT_KILL_S:-2}"
ARCHIVE_NODE_S="${ARCHIVE_NODE_S:-20}"
ARCHIVE_NODE_KILL_S="${ARCHIVE_NODE_KILL_S:-5}"
ARCHIVE_VALIDATOR_PATH='src/services/assetReference.js'
ARCHIVE_CLASSIFIER_PATH='scripts/diagnostics/referenceClassification.js'
# sha256 of zero bytes. sha256sum prints a digest for empty and for partial
# input alike, so this value is refused by name as well as by the pipeline
# status below: a member of this repository is never empty, and an expectation
# that cannot be read must never look like one that could.
ARCHIVE_EMPTY_SHA256='e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

# The expected sha256 of one path at the requested revision, from the object
# store. Prints NOTHING and returns non-zero unless the whole pipeline
# succeeded and produced a full digest of non-empty content, so a missing,
# unreadable or half-read object can never surface as an apparently valid
# expectation.
archive_expected_sha256() {
  local rel="$1" out
  out="$( "$ARCHIVE_TIMEOUT" -k "$ARCHIVE_GIT_KILL_S" "$ARCHIVE_GIT_S" bash -c '
      set -uo pipefail
      cd "$1" 2>/dev/null || exit 1
      git rev-parse --verify --quiet "$2:$3" >/dev/null 2>&1 || exit 1
      git cat-file blob "$2:$3" 2>/dev/null | sha256sum | cut -d" " -f1
    ' _ "$APP_DIR" "$TARGET" "$rel" )" || return 1
  [ "$out" != "$ARCHIVE_EMPTY_SHA256" ] || return 1
  printf '%s' "$out" | grep -qE '^[0-9a-f]{64}$' || return 1
  printf '%s' "$out"
}

check_archive_integrity() {
  section "archive integrity"
  echo "requested revision: $TARGET"

  if ! command -v "$ARCHIVE_TIMEOUT" >/dev/null 2>&1; then
    echo "execution bound: unavailable (no timeout mechanism on PATH)"
    echo "archive integrity: FAIL"
    RC=1; return
  fi
  echo "execution bound: ${ARCHIVE_GIT_S}s per expected-identity read, ${ARCHIVE_NODE_S}s for inspection, hashing, dependency checks, loading and reporting"
  echo "outer bound: the document's own timeout covers archive preparation, which nothing here bounds"

  local root
  root="$(cd "$HERE/../.." 2>/dev/null && pwd)"
  if [ -z "$root" ]; then
    echo "archive root: not established"
    echo "archive integrity: FAIL"
    RC=1; return
  fi

  if [ "$HAVE_NODE" != 1 ]; then
    echo "module loading: not attempted (node is not available)"
    echo "archive integrity: FAIL"
    RC=1; return
  fi

  local want_v want_c
  want_v="$(archive_expected_sha256 "$ARCHIVE_VALIDATOR_PATH")" || want_v=""
  want_c="$(archive_expected_sha256 "$ARCHIVE_CLASSIFIER_PATH")" || want_c=""
  if [ -z "$want_v" ]; then echo "validator expected identity: unavailable"; fi
  if [ -z "$want_c" ]; then echo "classifier expected identity: unavailable"; fi

  local prog
  prog="$(cat <<'ARCHIVE_NODE'
'use strict';
// Inspects, hashes, dependency-checks and loads the two archive members this
// bundle's callers rely on. Every fact it prints is from a fixed vocabulary;
// no path, no exception text and no file content reaches the output.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.resolve(process.argv[1] || '');
const WANT = { validator: process.argv[2] || '', classifier: process.argv[3] || '' };
const maxBytes = Number(process.argv[4] || 0);

// A member, the dependencies its APPROVED content declares, and the exports its
// callers rely on. The dependency list is checked against the VERIFIED BYTES
// before the module is loaded, so an approved-looking file that pulls in
// something else is refused rather than executed and noticed afterwards.
const MEMBERS = [
  {
    name: 'validator',
    rel: 'src/services/assetReference.js',
    requires: [],
    exports: {
      resolveVariantReference: 'function', variantReference: 'function',
      originalReference: 'function', downloadRefusal: 'function',
      bucketFromStoredUrl: 'function', keyFromStoredUrl: 'function',
      VARIANT_COLUMNS: 'object', DOWNLOAD_REFUSALS: 'object',
    },
  },
  {
    name: 'classifier',
    rel: 'scripts/diagnostics/referenceClassification.js',
    requires: ['../../src/services/assetReference'],
    needs: 'validator',
    exports: {
      classifyReference: 'function', classifyRecord: 'function', summarize: 'function',
      OUTCOMES: 'object', VARIANTS: 'object', POLICY_RECOGNITION: 'object',
      EMITTABLE_CODES: 'object',
    },
  },
];

let ok = true;
const say = (line) => process.stdout.write(`${line}\n`);
const fail = (line) => { ok = false; say(line); };

// ── Archive isolation, before any member is read ──────────────────────────
// The document creates the root with `mktemp -d`, which is 0700 and owned by
// the invoking user. Anything looser would let another account alter a member
// between the hash below and the load after it, so it is refused here.
let rootOwned = false;
try {
  const st = fs.lstatSync(root);
  const mode = st.mode & 0o777;
  rootOwned = st.isDirectory() && st.uid === process.getuid() && (mode & 0o022) === 0;
  if (rootOwned) say(`archive root: private to the invoking user (mode ${mode.toString(8)})`);
  else fail('archive root: not private to the invoking user');
} catch {
  fail('archive root: not inspectable');
}

// ── Identity and declared dependencies, before anything is loaded ──────────
const verified = {};
const digest = {};
for (const m of MEMBERS) {
  if (!rootOwned) { fail(`${m.name} member: not inspected (archive root is not private)`); continue; }
  const full = path.join(root, m.rel);
  // Containment first, before any read: a member must sit inside the archive.
  if (full !== path.normalize(full) || !full.startsWith(root + path.sep)) {
    fail(`${m.name} member: outside the archive`);
    continue;
  }
  if (!/^[0-9a-f]{64}$/.test(WANT[m.name])) {
    fail(`${m.name} identity: expected identity unavailable`);
    continue;
  }
  let st;
  try { st = fs.lstatSync(full); } catch { fail(`${m.name} member: absent`); continue; }
  // lstat, not stat: a symlink is not a regular file here, so an unintended
  // link is refused instead of followed.
  if (!st.isFile()) { fail(`${m.name} member: not a regular file`); continue; }
  if (!(st.size <= maxBytes)) { fail(`${m.name} member: oversized`); continue; }
  let real;
  try { real = fs.realpathSync(full); } catch { fail(`${m.name} member: unreadable`); continue; }
  if (real !== full) { fail(`${m.name} member: resolves away from its archive path`); continue; }
  let buf;
  try { buf = fs.readFileSync(full); } catch { fail(`${m.name} member: unreadable`); continue; }
  say(`${m.name} member: present`);
  const got = crypto.createHash('sha256').update(buf).digest('hex');
  if (got !== WANT[m.name]) {
    fail(`${m.name} identity: differs from the requested revision`);
    continue;
  }
  say(`${m.name} identity: agrees with the requested revision (${got.slice(0, 16)})`);
  // The dependency graph of the APPROVED bytes, read from those bytes.
  const asked = [];
  const re = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  let hit;
  const text = buf.toString('utf8');
  while ((hit = re.exec(text)) !== null) asked.push(hit[1]);
  const unexpected = asked.filter((d) => !m.requires.includes(d));
  if (unexpected.length > 0 || asked.length !== m.requires.length) {
    fail(`${m.name} dependencies: not the approved set`);
    continue;
  }
  say(`${m.name} dependencies: the approved set (${m.requires.length})`);
  verified[m.name] = full;
  digest[m.name] = got;
}

// ── Loading, only of verified members ─────────────────────────────────────
const loadedOk = {};
for (const m of MEMBERS) {
  const full = verified[m.name];
  if (!full) { fail(`${m.name} load: not attempted (identity not established)`); continue; }
  if (m.needs && !loadedOk[m.needs]) {
    fail(`${m.name} load: not attempted (${m.needs} not loaded)`);
    continue;
  }
  let where;
  try { where = require.resolve(full); } catch { fail(`${m.name} load: not resolvable`); continue; }
  // The module actually loaded must BE the file that was just hashed.
  if (where !== full) { fail(`${m.name} load: resolves to another path`); continue; }
  let mod;
  try { mod = require(full); } catch { fail(`${m.name} load: failed`); continue; }
  say(`${m.name} load: ok`);
  loadedOk[m.name] = true;
  const absent = Object.keys(m.exports).filter((k) => typeof mod[k] !== m.exports[k]);
  if (absent.length > 0) fail(`${m.name} exports: incomplete`);
  else say(`${m.name} exports: complete`);
}

// ── The bytes that ran were the bytes that were verified ──────────────────
// DETECTIVE, not preventive: node reads the file again when it loads it, and
// nothing here can hold that read open. Re-hashing afterwards cannot stop a
// substitution inside that window, but it does stop one from passing as a
// success, which is what fail-closed requires of this check.
for (const m of MEMBERS) {
  const full = verified[m.name];
  if (!full || !loadedOk[m.name]) continue;
  let again;
  try { again = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex'); }
  catch { fail(`${m.name} content after loading: not re-readable`); continue; }
  if (again !== digest[m.name]) fail(`${m.name} content after loading: changed since it was verified`);
  else say(`${m.name} content after loading: unchanged`);
}

// ── Transitive load paths ─────────────────────────────────────────────────
// Every module in the cache must be one of the verified members. node -e has
// no entry module, so the cache holds exactly what was required above, the
// classifier's own require of the validator included. A module reached from
// the deployed tree, another checkout or node_modules would appear here. This
// is an after-the-fact observation, not a control that prevents a load.
const allowed = new Set(Object.keys(verified).map((k) => verified[k]));
const stray = Object.keys(require.cache).filter((f) => !allowed.has(f));
if (stray.length > 0) fail('module sources: a module loaded from outside the verified members');
else say('module sources: all from the verified archive members');

process.exit(ok ? 0 : 1);
ARCHIVE_NODE
)"

  if "$ARCHIVE_TIMEOUT" -k "$ARCHIVE_NODE_KILL_S" "$ARCHIVE_NODE_S" node -e "$prog" "$root" "$want_v" "$want_c" "$ARCHIVE_MAX_BYTES"; then
    echo "archive integrity: PASS (on-box; the executed document version is reported by the runner)"
  else
    echo "archive integrity: FAIL"
    RC=1
  fi
}

# The database snapshot, in pages (Amendment 1 §2, §4). It is masked before it
# is packed, so the base64 slices are not run through mask again (masking
# could alter them); the runner checks the whole against its sha256.
if [ "$CHECK" = "db-snapshot" ]; then
  PAGE="${3:-0}"
  RUN="${4:-0}"
  printf '%s' "$PAGE" | grep -qE '^[0-9]{1,3}$' || refuse "the page must be a number."
  printf '%s' "$RUN" | grep -qE '^[0-9]{1,20}$' || refuse "the run must be a number."
  CHUNK=18000
  SNAP="/tmp/prime-db-snapshot-$RUN.b64"
  if [ "$PAGE" = 0 ]; then
    if [ "$HAVE_NODE" != 1 ]; then echo "SNAPSHOT-ERROR node is not available"; exit 1; fi
    # Leftovers of an interrupted run are removed after an hour.
    find /tmp -maxdepth 1 -name 'prime-db-snapshot-*.b64' -mmin +60 -delete 2>/dev/null || true
    ( umask 077
      APP_DIR="$APP_DIR" node "$HERE/db-check.js" snapshot 2>&1 | node "$HERE/redact.js" | gzip -9 | base64 -w 0 >"$SNAP"
      exit "${PIPESTATUS[0]}" )
    echo "$?" >"$SNAP.rc"
  fi
  if [ ! -s "$SNAP" ]; then echo "SNAPSHOT-ERROR no snapshot for run $RUN (page 0 has not run, or the last page removed it)"; exit 1; fi
  SIZE="$(wc -c <"$SNAP")"
  PAGES=$(( (SIZE + CHUNK - 1) / CHUNK ))
  if [ "$PAGE" -ge "$PAGES" ]; then echo "SNAPSHOT-ERROR page $PAGE of $PAGES does not exist"; exit 1; fi
  echo "SNAPSHOT-PAGES $PAGES"
  echo "SNAPSHOT-SHA256 $(sha256sum "$SNAP" | cut -d' ' -f1)"
  echo "SNAPSHOT-DB-EXIT $(cat "$SNAP.rc" 2>/dev/null || echo unknown)"
  echo "SNAPSHOT-PART $PAGE"
  tail -c +$((PAGE * CHUNK + 1)) "$SNAP" | head -c "$CHUNK" | fold -w 76
  echo
  echo "SNAPSHOT-END"
  if [ "$PAGE" -eq $((PAGES - 1)) ]; then rm -f "$SNAP" "$SNAP.rc"; fi
  exit 0
fi

# The body writes to a file, not a pipe, so RC set inside it survives.
OUT_FILE="$(mktemp)"
trap 'rm -f "$OUT_FILE"' EXIT
{
  echo "# on-box check: $CHECK"
  echo "commit of the diagnostics scripts: $TARGET"
  case "$CHECK" in
    health) check_health ;;
    deploy-state) check_deploy_state ;;
    app-logs) check_app_logs ;;
    worker-logs) check_worker_logs ;;
    nginx-logs) check_nginx_logs ;;
    db) run_db db ;;
    db-schema) run_db db-schema ;;
    db-counts) run_db db-counts ;;
    db-season-integrity) run_db season-integrity ;;
    self-test) check_self_test ;;
    archive-integrity) check_archive_integrity ;;
  esac
  echo
  echo "on-box result: $([ "$RC" = 0 ] && echo ok || echo 'problems found')"
} >"$OUT_FILE" 2>&1
head -c "$MAX_BYTES" "$OUT_FILE"
if [ "$(wc -c <"$OUT_FILE")" -gt "$MAX_BYTES" ]; then printf '\n…[output cut at %s bytes]\n' "$MAX_BYTES"; fi
exit "$RC"
