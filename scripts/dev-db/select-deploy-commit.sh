#!/usr/bin/env bash
# Which commit does this Deploy to Development run install? Runs on the
# GitHub runner, in a full checkout (fetch-depth 0). Read-only.
#
#   COMMIT      the workflow's `commit` input: empty, or a full 40-character sha
#   HEAD_SHA    the commit the workflow was dispatched on (github.sha)
#   REF_NAME    the ref it was dispatched on (github.ref)
#   REPO        owner/name (for the checks lookup)
#   MAIN_REF    default origin/main
#   ISOLATION_FLOOR_SHA  the owner-configured isolation revision floor
#
# ONE contract, both ways in. Whether the revision comes from the COMMIT input
# (explicit=true) or from the commit the run was dispatched on
# (explicit=false), it must satisfy every one of these, checked by the same
# code:
#   * a complete, lowercase, 40-character sha;
#   * dispatched on main, so main's own workflow, environment rules and on-box
#     scripts are the ones that run;
#   * the revision exists and is on main (an ancestor of MAIN_REF, or its tip);
#   * a valid owner-configured isolation floor, on main, that the revision
#     descends from (or is);
#   * main's CI passed its required checks for exactly that revision, in ONE
#     qualifying Validate run on a push to main. Nothing is re-run in its place.
#
# The dispatched-commit path used to short-circuit before all of this: no CI
# lookup, no main relationship, no floor. A deploy of a revision nobody's CI
# had passed was one empty input away, and that is the gap this closes. There
# is one CI implementation, ci_verified(), and both paths call it.
#
# A COMMIT (a redeploy or a rollback to a commit already verified;
# Evoni, 2026-11-13) is accepted only when all of these hold:
#   * it is a full lowercase 40-character sha;
#   * the workflow was dispatched on main, so main's own workflow, environment
#     rules and on-box scripts are the ones that run;
#   * the commit exists and is on main (an ancestor of MAIN_REF, or its tip);
#   * main's CI passed its required checks for exactly that commit: one
#     Validate run on a push to main whose Tests, Route Validation and Cost
#     Exposure Audit jobs all succeeded. Nothing is re-run in its place.
# Schema compatibility is decided on the box, against the database itself
# (scripts/dev-db/preflight-dev-deploy.sh); this prints only what main has
# that the commit does not.
#
# Writes sha=<40 hex> and explicit=true|false to $GITHUB_OUTPUT.
# Exit 0 accepted; 1 refused, with one SELECT REFUSED line.
set -uo pipefail
set +x

COMMIT="${COMMIT:-}"
HEAD_SHA="${HEAD_SHA:?}"
REF_NAME="${REF_NAME:-}"
REPO="${REPO:-}"
MAIN_REF="${MAIN_REF:-origin/main}"
FLOOR="${ISOLATION_FLOOR_SHA:-}"
OUT="${GITHUB_OUTPUT:-/dev/null}"
REQUIRED_JOBS=("Tests" "Route Validation" "Cost Exposure Audit")
VALIDATE_WORKFLOW=".github/workflows/validate.yml"
VALIDATE_EVENT="push"
VALIDATE_BRANCH="main"
# Filled in by ci_verified() for the qualifying run, and written to
# $GITHUB_OUTPUT so the workflow can deliver it to the box as evidence of the
# verification THIS job performed. Nothing downstream re-derives it.
QUALIFYING_RUN=""
QUALIFYING_CONCLUSIONS=""

refuse() { echo "SELECT REFUSED: $*"; exit 1; }

# The isolation revision floor. A revision is eligible only if it is the floor
# or descends from it. Checked against git's own object graph in this full
# checkout; an absent, malformed, unknown or off-main floor refuses, and so
# does an ancestry question git cannot answer. A revision that cannot be shown
# eligible is not deployed.
#
# Normal and squash merges differ here, and the difference is deliberate. This
# repository squash-merges, so every accepted change is its own commit on main
# and descent from the floor is exactly "at or after the floor on main". A
# normal merge can also place on main a commit that does NOT descend from the
# floor -- one on a branch forked before the floor and merged after it. Such a
# commit is reachable from main yet does not carry the floor's controls, so it
# is refused. Reachability is not descent, and only descent is accepted.
check_floor() {
  local sel="$1"
  [ -n "$FLOOR" ] || refuse "ISOLATION_FLOOR_SHA is not configured, so no revision can be shown to carry the isolation controls. Nothing was deployed."
  [[ "$FLOOR" =~ ^[0-9a-f]{40}$ ]] || refuse "ISOLATION_FLOOR_SHA must be a full, lowercase, 40-character sha. Nothing was deployed."
  git cat-file -e "${FLOOR}^{commit}" 2>/dev/null || refuse "the isolation floor ${FLOOR:0:12} is not a commit in this repository, so eligibility cannot be established. Nothing was deployed."
  git merge-base --is-ancestor "$FLOOR" "$MAIN_REF" 2>/dev/null || refuse "the isolation floor ${FLOOR:0:12} is not on main, so it does not identify a merged revision. Nothing was deployed."
  git merge-base --is-ancestor "$FLOOR" "$sel" 2>/dev/null || refuse "${sel:0:12} does not descend from the isolation floor ${FLOOR:0:12}. Nothing was deployed."
  echo "Isolation floor ${FLOOR:0:12}: ${sel:0:12} is the floor or descends from it."
}

# Main's CI for exactly one revision: ONE qualifying Validate run on a push to
# main with every required job green in that same run. Two runs that each
# passed part of the set are not enough, and nothing is re-run in its place.
# This is the only implementation; both selection paths call it.
ci_verified() {
  local sha="$1" passed=false run_ids id jobs ok name conclusion acc
  run_ids="$(gh api "repos/${REPO}/actions/runs?head_sha=${sha}&branch=${VALIDATE_BRANCH}&event=${VALIDATE_EVENT}&per_page=100" \
    --jq ".workflow_runs[] | select(.path == \"${VALIDATE_WORKFLOW}\") | .id" 2>/dev/null || true)"
  for id in $run_ids; do
    jobs="$(gh api "repos/${REPO}/actions/runs/${id}/jobs?per_page=100" --jq '.jobs[] | "\(.name)\t\(.conclusion)"' 2>/dev/null || true)"
    ok=true; acc=""
    for name in "${REQUIRED_JOBS[@]}"; do
      conclusion="$(printf '%s\n' "$jobs" | awk -F'\t' -v n="$name" '$1 == n {print $2}' | sort -u | tr '\n' ' ' | sed 's/ $//')"
      echo "Validate run ${id}: ${name}: ${conclusion:-none}"
      [ "$conclusion" = "success" ] || ok=false
      acc="${acc}${acc:+,}${name}=${conclusion:-none}"
    done
    if [ "$ok" = "true" ]; then passed=true; QUALIFYING_RUN="$id"; QUALIFYING_CONCLUSIONS="$acc"; fi
  done
  [ -n "$run_ids" ] || echo "No Validate ${VALIDATE_EVENT} run on ${VALIDATE_BRANCH} for ${sha:0:12}."
  [ "$passed" = "true" ]
}

# The whole contract, for whichever revision is being selected. Same order,
# same refusals, same messages, whether the revision was named in the input or
# dispatched: there is no second, laxer path.
eligible() {
  local sha="$1"
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || refuse "the revision must be a full, lowercase, 40-character sha. Nothing was deployed."
  [ "$REF_NAME" = "refs/heads/main" ] || refuse "a revision is deployed only from a run dispatched on main. Nothing was deployed."
  git cat-file -e "${sha}^{commit}" 2>/dev/null || refuse "${sha:0:12} is not a commit in this repository. Nothing was deployed."
  git merge-base --is-ancestor "$sha" "$MAIN_REF" 2>/dev/null || refuse "${sha:0:12} is not on main. Nothing was deployed."
  echo "Selected revision: ${sha}  $(git log -1 --format='%ad %s' --date=short "$sha" | cut -c1-100)"
  check_floor "$sha"
  ci_verified "$sha" || refuse "main's CI did not pass ${REQUIRED_JOBS[*]} for ${sha:0:12} in one qualifying run. Only a revision CI verified on main is deployed, whether it was named or dispatched. Nothing was deployed."
}

# The accepted revision and the evidence of the verification just performed.
# The workflow delivers these to the box; the installer checks them rather
# than certifying itself that CI passed.
emit() {
  local sha="$1" explicit="$2" newer
  newer="$(git diff --name-only --diff-filter=A "$sha" "$MAIN_REF" -- src/migrations 2>/dev/null | grep -c . || true)"
  if [ "$newer" -gt 0 ]; then
    echo "Note: main has ${newer} migration file(s) that ${sha:0:12} does not. If the dev database has applied any of them, the on-box preflight refuses this commit."
  fi
  { echo "sha=${sha}"
    echo "explicit=${explicit}"
    echo "isolation_floor=${FLOOR}"
    echo "validation_workflow=${VALIDATE_WORKFLOW}"
    echo "validation_event=${VALIDATE_EVENT}"
    echo "validation_branch=${VALIDATE_BRANCH}"
    echo "validation_run_id=${QUALIFYING_RUN}"
    echo "validated_head=${sha}"
    echo "required_checks=${QUALIFYING_CONCLUSIONS}"; } >> "$OUT"
  echo "Accepted: ${sha:0:12} is on main, descends from ${FLOOR:0:12}, and Validate run ${QUALIFYING_RUN} passed ${REQUIRED_JOBS[*]} for it."
}

[[ "$HEAD_SHA" =~ ^[0-9a-f]{40}$ ]] || refuse "the dispatched commit is not a full sha."

if [ -z "$COMMIT" ]; then
  echo "No commit selected: deploying the dispatched commit ${HEAD_SHA:0:12}, under the same contract."
  eligible "$HEAD_SHA"
  emit "$HEAD_SHA" false
  exit 0
fi

eligible "$COMMIT"
emit "$COMMIT" true
