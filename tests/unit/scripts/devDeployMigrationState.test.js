/**
 * Permanent regression coverage for the migration-state record that decides
 * whether a failed dev deployment may restart the previous application tree.
 *
 * HOW IT RUNS. The four state functions are lifted out of
 * scripts/dev-db/install-dev-app.sh by name and sourced into a bash shell, the
 * same technique tests/unit/scripts/devInstallerMigration.test.js uses to
 * exercise the installer's own steps without running the whole installer. They
 * are then driven through every transition. Nothing is mocked away: this is the
 * real code from the shipped file, reading and writing a real file in a
 * temporary directory. No database, no pm2, no network.
 *
 * Defects this protects against, each found by review rather than by testing:
 *   - A migration-state record missing, incomplete or unreadable being read as
 *     "no migration ran", which authorizes restarting old code against a
 *     database a migration has already moved.
 *   - The deploy directory being named after the revision, so a re-deploy of the
 *     same revision found the PREVIOUS attempt's record exactly where its own
 *     belonged -- and a stale NOT_BEGUN is the value that authorizes the
 *     restart.
 *   - A second execution of one attempt starting again on top of an uncertain or
 *     final record.
 *   - COMPLETED and FAILED sharing a numeric rank, so a failed migration could
 *     be re-recorded as finished and a finished one as failed.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../../..');
const INSTALLER = path.join(ROOT, 'scripts/dev-db/install-dev-app.sh');
const DEPLOY_BOX = path.join(ROOT, 'scripts/dev-db/deploy-dev-box.sh');
const SRC = fs.readFileSync(INSTALLER, 'utf8');
const UID = process.getuid();
const GID = process.getgid();       // the privileged group, as getegid() reports it
const APP_UID = UID + 4242;         // the application user, distinct from the privileged one
const APP_GID = GID + 4242;         // its primary group
const APP_SUPP_GID = GID + 4343;    // and a supplementary group

/** The `id` double; see devDeploySelectCommit.test.js for the same answers. */
const ID_DOUBLE = `
      if [ "$1" = "-u" ] && [ -n "$2" ]; then
        [ -z "\${ID_NO_APP_UID:-}" ] || { echo "id: '$2': no such user" >&2; exit 1; }
        echo "\${ID_APP_UID:-${APP_UID}}"; exit 0
      fi
      if [ "$1" = "-g" ] && [ -n "$2" ]; then
        [ -z "\${ID_NO_APP_GID:-}" ] || { echo "id: '$2': no such user" >&2; exit 1; }
        echo "\${ID_APP_GID:-${APP_GID}}"; exit 0
      fi
      if [ "$1" = "-G" ] && [ -n "$2" ]; then
        [ -z "\${ID_NO_APP_GROUPS:-}" ] || { echo "id: '$2': no such user" >&2; exit 1; }
        echo "\${ID_APP_GROUPS:-${APP_GID} ${APP_SUPP_GID}}"; exit 0
      fi
      if [ "$1" = "-g" ]; then echo "\${ID_PRIV_GID:-${GID}}"; exit 0; fi
      echo 0`;

/**
 * The stat double, and the ownership rows it answers from. Duplicated in each
 * deployment harness rather than shared through a fourth file, which is out of
 * the authorized scope. It answers for listed paths and ONLY those: a path
 * inside the fixture root that is not listed fails loudly, and a path outside
 * it goes to the real stat, so symlink, existence and containment conditions
 * keep using the real filesystem. The predicate under test is untouched --
 * what is modelled is the filesystem it reads, never its verdict. This
 * establishes nothing about a real deployment filesystem.
 */
const STAT_DOUBLE = `
      REAL=/usr/bin/stat; [ -x "$REAL" ] || REAL=/bin/stat
      fmt=""
      if [ "$1" = "-c" ]; then fmt="$2"; shift 2; fi
      target="$1"
      if [ -n "\${FS_META_MAP:-}" ] && [ -f "\${FS_META_MAP}" ]; then
        line="$(awk -F'\\t' -v p="$target" '$1==p{print; exit}' "\${FS_META_MAP}")"
        if [ -n "$line" ]; then
          case "$fmt" in
            '%u') printf '%s\\n' "$(printf '%s' "$line" | cut -f2)" ;;
            '%G') printf '%s\\n' "$(printf '%s' "$line" | cut -f3)" ;;
            '%a') printf '%s\\n' "$(printf '%s' "$line" | cut -f4)" ;;
            '%g') printf '%s\\n' "$(printf '%s' "$line" | cut -f5)" ;;
            *) echo "fs-meta fixture: unsupported format '$fmt' for $target" >&2; exit 64 ;;
          esac
          exit 0
        fi
        case "$target" in
          "\${FS_META_ROOT}"|"\${FS_META_ROOT}"/*)
            echo "fs-meta fixture: unexpected metadata request for $target" >&2; exit 64 ;;
        esac
      fi
      exec "$REAL" \${fmt:+-c "$fmt"} "$target"`;

/** Ownership and permissions for a store and every ancestor up to `/`. */
const fsRows = (rootDir, store, over = {}) => {
  const rows = {
    '/': [UID, 'root', '755'],
    '/tmp': [UID, 'root', '755'],
    [rootDir]: [UID, 'root', '755'],
    [store]: [UID, 'root', '700'],
    ...Object.fromEntries(['delivered', 'staged', 'staged.new', 'current', 'previous']
      .map((n) => [path.join(store, n), [UID, 'root', '600']])),
    ...over,
  };
  let cur = path.dirname(rootDir);
  while (cur !== '/' && cur !== path.dirname(cur)) {
    if (!rows[cur]) rows[cur] = [UID, 'root', '755'];
    cur = path.dirname(cur);
  }
  return Object.entries(rows)
    .map(([k, v]) => [k, v[0], v[1], v[2], v.length > 3 ? v[3] : GID].join('\t')).join('\n') + '\n';
};

const BOX = fs.readFileSync(DEPLOY_BOX, 'utf8');

const REF = 'aaaaaaaabbbbbbbbccccccccddddddddeeeeeeee';
const FUNCTIONS = ['allowed_transition', 'recorded_field', 'recorded_state', 'recovery_state'];

// Each function closes with a brace in the first column, so the range extraction
// cannot run past its end into the next one.
function extract() {
  const expr = FUNCTIONS.map((f) => `/^${f}()/,/^}$/p`).join(';');
  const r = spawnSync('sed', ['-n', expr, INSTALLER], { encoding: 'utf8' });
  expect(r.status).toBe(0);
  for (const f of FUNCTIONS) expect(r.stdout).toContain(`${f}()`);
  return r.stdout;
}

const EXTRACTED = extract();

let caseNo = 0;
/**
 * Drive the real recovery_state() with a given recorded file and a requested
 * state. `recorded` is null for no file at all.
 */
function transition({ recorded, want, execId = 'exec-1', attempt = '9001-1', ref = REF }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `mst-${process.pid}-${caseNo++}-`));
  const stateFile = path.join(dir, 'migration-state.txt');
  if (recorded !== null && recorded !== undefined) fs.writeFileSync(stateFile, recorded);
  const script = `set -uo pipefail
REF='${ref}'
DEPLOY_ATTEMPT_ID='${attempt}'
EXECUTION_ID='${execId}'
RECOVERY_STATE_FILE='${stateFile}'
CHECKPOINT_ID='ckpt-1'
${EXTRACTED}
recovery_state '${want}'
`;
  const r = spawnSync('bash', ['-c', script], { encoding: 'utf8', timeout: 20000 });
  return {
    status: r.status,
    out: `${r.stdout || ''}${r.stderr || ''}`,
    file: fs.existsSync(stateFile) ? fs.readFileSync(stateFile, 'utf8') : null,
  };
}

const record = (state, { attempt = '9001-1', execId = 'exec-1', ref = REF, complete = true } = {}) =>
  `deploy_ref=${ref}\nattempt_id=${attempt}\nexecution_id=${execId}\nmigration_state=${state}\n`
  + (complete ? 'record_complete=1\n' : '');

describe('migration state: permitted transitions', () => {
  test.each([
    ['NOT_BEGUN', 'NOT_BEGUN'],
    ['NOT_BEGUN', 'BEGUN'],
    ['BEGUN', 'COMPLETED'],
    ['BEGUN', 'FAILED'],
  ])('%s to %s is allowed and is written', (from, to) => {
    const r = transition({ recorded: record(from), want: to });
    expect(r.status).toBe(0);
    expect(r.out).toContain(`recovery state: ${to}`);
    expect(r.file).toContain(`migration_state=${to}`);
    expect(r.file).toContain('record_complete=1');
  });

  test('the first write needs no prior record', () => {
    const r = transition({ recorded: null, want: 'NOT_BEGUN' });
    expect(r.status).toBe(0);
    expect(r.file).toContain('migration_state=NOT_BEGUN');
  });
});

describe('migration state: terminal states are not interchangeable', () => {
  test.each([
    ['FAILED', 'COMPLETED'],
    ['COMPLETED', 'FAILED'],
    ['COMPLETED', 'COMPLETED'],
    ['FAILED', 'FAILED'],
    ['COMPLETED', 'NOT_BEGUN'],
    ['FAILED', 'NOT_BEGUN'],
    ['COMPLETED', 'BEGUN'],
    ['FAILED', 'BEGUN'],
    ['BEGUN', 'BEGUN'],
    ['BEGUN', 'NOT_BEGUN'],
  ])('%s to %s is refused and the record is unchanged', (from, to) => {
    const before = record(from);
    const r = transition({ recorded: before, want: to });
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/not a permitted transition/);
    expect(r.out).toMatch(/Nothing was migrated or changed/);
    expect(r.file).toBe(before);
  });

  test('transitions are named, not ranked: no numeric rank survives', () => {
    // COMPLETED and FAILED shared rank 2, which made them interchangeable.
    expect(SRC).not.toMatch(/state_rank/);
    expect(SRC).toMatch(/^allowed_transition\(\) \{/m);
    expect(SRC).toMatch(/NOT_BEGUN:NOT_BEGUN\|NOT_BEGUN:BEGUN\|BEGUN:COMPLETED\|BEGUN:FAILED/);
  });
});

describe('migration state: a record must be this execution of this attempt', () => {
  test('an incomplete record is not trusted', () => {
    // record_complete=1 is written last, inside the temporary file, so a write
    // interrupted part-way cannot present as a finished NOT_BEGUN.
    const r = transition({ recorded: record('NOT_BEGUN', { complete: false }), want: 'BEGUN' });
    expect(r.status).toBe(0);
    expect(r.file).toContain('migration_state=BEGUN');
  });

  test.each([
    ['another revision', { ref: 'ffffffffffffffffffffffffffffffffffffffff' }],
    ['another attempt', { attempt: '9001-2' }],
    ['another execution', { execId: 'exec-2' }],
  ])("a NOT_BEGUN from %s does not count as this run's own", (_what, differ) => {
    const r = transition({ recorded: record('NOT_BEGUN', differ), want: 'NOT_BEGUN' });
    // Nothing had migrated, so this execution may proceed -- but on its own
    // record, which it writes with its own identity.
    expect(r.status).toBe(0);
    expect(r.file).toContain(`execution_id=exec-1`);
    expect(r.file).toContain('attempt_id=9001-1');
    expect(r.file).toContain(`deploy_ref=${REF}`);
  });

  test.each([['BEGUN'], ['FAILED'], ['COMPLETED']])(
    "a %s record from another execution is NOT written over",
    (state) => {
      const before = record(state, { execId: 'exec-1' });
      const r = transition({ recorded: before, want: 'NOT_BEGUN', execId: 'exec-2' });
      expect(r.status).not.toBe(0);
      expect(r.out).toMatch(/will not write over it/);
      expect(r.out).toContain(`says ${state}`);
      expect(r.out).toMatch(/Nothing was migrated or changed/);
      expect(r.file).toBe(before);
    },
  );

  test('the record carries all five identity fields', () => {
    const r = transition({ recorded: null, want: 'NOT_BEGUN' });
    for (const field of ['deploy_ref', 'attempt_id', 'execution_id', 'checkpoint_id', 'recorded_at']) {
      expect(r.file).toMatch(new RegExp(`^${field}=`, 'm'));
    }
  });

  test('the record is written atomically and flushed', () => {
    expect(SRC).toMatch(/> "\$\{RECOVERY_STATE_FILE\}\.new"/);
    expect(SRC).toMatch(/mv -f "\$\{RECOVERY_STATE_FILE\}\.new" "\$RECOVERY_STATE_FILE"/);
    expect(SRC).toMatch(/sync "\$RECOVERY_STATE_FILE"/);
    expect(SRC).toMatch(/chmod 600 "\$\{RECOVERY_STATE_FILE\}\.new"/);
  });
});

describe('migration state: the attempt identity comes from the workflow', () => {
  test('the installer requires DEPLOY_ATTEMPT_ID rather than inventing one', () => {
    expect(SRC).toMatch(/DEPLOY_ATTEMPT_ID/);
  });

  test('the orchestrator requires it too, and generates an execution id', () => {
    expect(BOX).toMatch(/DEPLOY_ATTEMPT_ID="\$\{DEPLOY_ATTEMPT_ID:\?/);
    expect(BOX).toMatch(/EXECUTION_ID="\$\{EXECUTION_ID:-\$\$-\$\(date -u \+%s\)\}"/);
  });

  test('the orchestrator accepts a record only for this revision, attempt and execution', () => {
    const reader = BOX.slice(BOX.indexOf('migration_state()'), BOX.indexOf('previous_tree_is_safe()'));
    expect(reader).toMatch(/record_complete/);
    expect(reader).toMatch(/deploy_ref/);
    expect(reader).toMatch(/attempt_id/);
    expect(reader).toMatch(/execution_id/);
    expect(reader).toMatch(/UNKNOWN/);
  });

  test('the previous tree is restarted only on NOT_BEGUN', () => {
    expect(BOX).toContain('previous_tree_is_safe()');
    expect(BOX).toMatch(/\[ "\$\(migration_state\)" = "NOT_BEGUN" \]/);
  });

  test('both rollback paths are gated on that check', () => {
    const gates = BOX.match(/previous_tree_is_safe/g) || [];
    // One definition and at least the two rollback call sites.
    expect(gates.length).toBeGreaterThanOrEqual(3);
  });
});

// ── The previous tree must itself be eligible ──────────────────────────────
// Conditions 3 to 6 of the rollback policy. prev_tree_is_eligible() and
// previous_tree_is_safe() are lifted out of deploy-dev-box.sh by name, the
// same technique the cases above use, and driven against REAL git working
// trees in a temporary directory, with pm2u() standing in for sudo by running
// the command itself. git's own answers decide: no stand-in supplies them.
describe('automatic rollback: the previous application tree must be eligible', () => {
  // dir_is_protected now resolves the application's numeric identity before it
  // trusts anything, so the real resolver and the real group test come across
  // with it. Lifted, not stubbed: a stub would decide the answer.
  const BOX_FUNCTIONS = ['resolve_app_identity', 'is_app_group', 'migration_state', 'prev_field', 'dir_is_protected', 'prev_tree_is_eligible', 'prev_tree_runtime_integrity', 'previous_tree_is_safe'];

  // The module-level state the extracted functions read. resolve_app_identity
  // memoizes through APP_UID_N and is_app_group reads APP_GIDS, and both are
  // initialised at the script's top level -- OUTSIDE any function, so lifting
  // function bodies alone left them unbound under `set -u` and aborted the
  // harness before any decision was reached.
  //
  // Taken from the implementation itself rather than restated here, so the
  // harness cannot drift from it: if a name is renamed, added or dropped on
  // the box, this extraction changes with it or fails loudly. Nothing is
  // assigned a value the script does not assign -- these are the real empty
  // initialisers, so an identity that fails to resolve still refuses.
  const BOX_STATE = ['APP_UID_N', 'APP_GID_N', 'APP_GIDS'];

  function extractState() {
    const expr = BOX_STATE.map((v) => `/^${v}=/p`).join(';');
    const r = spawnSync('sed', ['-n', expr, DEPLOY_BOX], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    const lines = r.stdout.trim().split('\n').filter(Boolean);
    // Exactly one top-level initialiser each, and no value invented here.
    expect(lines).toEqual(BOX_STATE.map((v) => `${v}=""`));
    return `${lines.join('\n')}\n`;
  }

  // One-line functions, which the range extraction cannot take: its `/^}$/`
  // end never matches a body that closes on its own line. Lifted whole, by
  // name, so the harness runs the box's own wrapper instead of a local
  // restatement of it -- the stub it replaces was identical today and had no
  // guarantee of staying so.
  const BOX_ONELINERS = ['record_dir_is_protected'];

  function extractOneLiners() {
    const expr = BOX_ONELINERS.map((f) => `/^${f}() {.*}$/p`).join(';');
    const r = spawnSync('sed', ['-n', expr, DEPLOY_BOX], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    const lines = r.stdout.trim().split('\n').filter(Boolean);
    expect(lines).toHaveLength(BOX_ONELINERS.length);
    for (const f of BOX_ONELINERS) expect(r.stdout).toContain(`${f}() {`);
    return `${lines.join('\n')}\n`;
  }

  function extractBox() {
    const expr = BOX_FUNCTIONS.map((f) => `/^${f}()/,/^}$/p`).join(';');
    const r = spawnSync('sed', ['-n', expr, DEPLOY_BOX], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    for (const f of BOX_FUNCTIONS) expect(r.stdout).toContain(`${f}()`);
    // State first: the initialisers must precede every dependent function.
    // The one-line wrappers come last; they only call what precedes them.
    return `${extractState()}${r.stdout}${extractOneLiners()}`;
  }
  const BOX_EXTRACTED = extractBox();

  let dir; let floor; let tip; let prev;
  const git = (cwd, cmd) => spawnSync('bash', ['-c', `git -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false ${cmd}`], { cwd, encoding: 'utf8' });
  const rev = (cwd, what = 'HEAD') => git(cwd, `rev-parse ${what}`).stdout.trim();

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), `prevtree-${process.pid}-`));
    prev = path.join(dir, 'episode-metadata.prev');
    fs.mkdirSync(prev);
    git(prev, 'init -q -b main');
    fs.writeFileSync(path.join(prev, 'a'), 'one'); git(prev, 'add -A'); git(prev, 'commit -q -m one');
    floor = rev(prev);
    fs.writeFileSync(path.join(prev, 'b'), 'two'); git(prev, 'add -A'); git(prev, 'commit -q -m two');
    tip = rev(prev);
  });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  /** The eligibility record the installer writes beside a tree. */
  const evidence = (over = {}) => {
    const f = {
      deploy_ref: tip,
      isolation_floor: floor,
      attempt_id: 'attempt-1',
      execution_id: 'exec-1',
      validation_workflow: '.github/workflows/validate.yml',
      validation_event: 'push',
      validation_branch: 'main',
      validation_run_id: '4242',
      validated_head: over.deploy_ref === undefined ? tip : over.deploy_ref,
      required_checks: 'Tests=success,Route Validation=success,Cost Exposure Audit=success',
      verified_at: '2026-12-29T00:00:00Z',
      ...over,
    };
    const complete = f.record_complete === undefined ? true : f.record_complete;
    delete f.record_complete;
    const extra = f.extra || ''; delete f.extra;
    return Object.entries(f).map(([k, v]) => `${k}=${v}`).join('\n') + '\n' + (complete ? 'record_complete=1\n' : '') + extra;
  };
  // The record lives in the privileged store, not beside the tree. The store
  // is derived from the per-case fixture root, which exists only once
  // beforeEach has run -- reading it at module scope is what broke the suite.
  const storeDir = () => path.join(dir, 'eligibility-store');
  const metaMap = (over = {}) => {
    const f = path.join(dir, 'fs-meta.tsv');
    fs.writeFileSync(f, fsRows(dir, storeDir(), over));
    return f;
  };
  const writeEvidence = (body) => {
    const store = storeDir();
    fs.mkdirSync(store, { recursive: true, mode: 0o700 });
    fs.chmodSync(store, 0o700);
    const f = path.join(store, 'previous');
    if (fs.lstatSync(f, { throwIfNoEntry: false })) fs.rmSync(f, { force: true });
    if (body !== null) fs.writeFileSync(f, body);
  };
  /** The stat double, for the ownership walk the predicate really performs. */
  const metaBin = () => {
    const b = path.join(dir, 'bin');
    fs.mkdirSync(b, { recursive: true });
    fs.writeFileSync(path.join(b, 'stat'), `#!/usr/bin/env bash\n${STAT_DOUBLE}\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(b, 'id'), `#!/usr/bin/env bash\n${ID_DOUBLE}\n`, { mode: 0o755 });
    return b;
  };

  /**
   * Run previous_tree_is_safe() for real. `state` is the migration-state record
   * body; the default is a valid NOT_BEGUN for this revision, attempt and
   * execution, so each case isolates the previous-tree conditions.
   */
  function safe({ evidenceBody = evidence(), stateBody, floorCfg, removeTree = false, dirty = false, eligDir, meta, keepRecord = false, ids = {} } = {}) {
    if (!keepRecord) writeEvidence(evidenceBody);
    const store = storeDir();
    if (dirty) fs.writeFileSync(path.join(prev, 'a'), 'edited after install');
    if (removeTree) fs.rmSync(prev, { recursive: true, force: true });
    const stateFile = path.join(dir, 'migration-state.txt');
    fs.writeFileSync(stateFile, stateBody === undefined ? record('NOT_BEGUN') : stateBody);
    const script = `set -uo pipefail
REF='${REF}'
DEPLOY_ATTEMPT_ID='9001-1'
EXECUTION_ID='exec-1'
RECOVERY_STATE_FILE='${stateFile}'
PREV='${prev}'
ISOLATION_FLOOR_SHA='${floorCfg === undefined ? floor : floorCfg}'
REQUIRED_CHECKS=("Tests" "Route Validation" "Cost Exposure Audit")
ELIGIBILITY_DIR='${eligDir === undefined ? store : eligDir}'
export PATH='${metaBin()}':"$PATH"
export FS_META_MAP='${meta === undefined ? metaMap() : meta}'
export FS_META_ROOT='${dir}'
APP_USER='tester'
${Object.entries(ids).map(([k, v]) => `export ${k}='${v}'`).join('\n')}
PREV_RECORD="$ELIGIBILITY_DIR/previous"
EXPECT_WORKFLOW='.github/workflows/validate.yml'
EXPECT_EVENT='push'
EXPECT_BRANCH='main'
# The ONE substitution, stated rather than left implicit. The box's own
# pm2u runs its argument as the application user through sudo, which an
# unprivileged harness cannot do and must not pretend to: faking privileged
# execution is exactly what these cases exist to rule out. So the command
# string is run in the harness's own identity instead.
#
# What this does NOT touch: every ownership, group and identity decision
# reads through the stat and id doubles above, never through pm2u. pm2u
# only launches the git queries that establish the previous tree's revision
# and cleanliness, and those answers come from a real repository on disk.
pm2u() { bash -c "$1"; }
${BOX_EXTRACTED}
if previous_tree_is_safe; then echo RESTART_ALLOWED; else echo RESTART_REFUSED; fi
`;
    const r = spawnSync('bash', ['-c', script], { encoding: 'utf8', timeout: 20000 });
    return { out: `${r.stdout || ''}${r.stderr || ''}` };
  }

  test('every eligibility condition satisfied, and automatic restart is STILL refused', () => {
    const r = safe();
    // Each eligibility condition passes and says so...
    expect(r.out).toContain(`previous tree: ${tip.slice(0, 12)}, tracked files unmodified, descends from ${floor.slice(0, 12)}`);
    expect(r.out).toContain('(tracked content only: ignored and generated files are not covered)');
    // ...and then runtime integrity, which nothing available establishes,
    // refuses anyway. A clean git status is not runtime integrity.
    expect(r.out).toContain('runtime integrity is NOT established');
    expect(r.out).toContain('the installed node_modules has no digest');
    expect(r.out).toContain('frontend/dist cannot be re-verified against the install-time archive digest');
    expect(r.out).toContain('This refusal restores nothing');
    expect(r.out).toContain('RESTART_REFUSED');
    expect(r.out).not.toContain('RESTART_ALLOWED');
  });

  test('automatic rollback is retained but fail-closed: no input makes it restart', () => {
    // The eligibility checks still discriminate -- they are not dead code --
    // but the predicate's answer is refusal in every case.
    expect(safe().out).toContain('RESTART_REFUSED');
    expect(safe({ dirty: true }).out).toContain('RESTART_REFUSED');
    expect(safe({ evidenceBody: null }).out).toContain('RESTART_REFUSED');
    expect(safe({ removeTree: true }).out).toContain('RESTART_REFUSED');
    expect(safe({ stateBody: record('BEGUN') }).out).toContain('RESTART_REFUSED');
    // And the refusal is the existing fail-closed path, which claims no recovery.
    expect(BOX).toContain('No database was restored, reversed, replaced or refreshed');
  });

  test.each([
    ['only an unrelated successful check', 'Lint=success', 'not the 3 required'],
    ['three unrelated successful checks', 'Lint=success,Build=success,Docs=success', "does not record exactly one 'Tests=success'"],
    ['a substituted check', 'Tests=success,Route Validation=success,ESLint=success', "does not record exactly one 'Cost Exposure Audit=success'"],
    ['a missing check', 'Tests=success,Route Validation=success', 'not the 3 required'],
    // Checked name by name in order, so a doubled Tests is caught at Tests.
    ['a duplicated check', 'Tests=success,Tests=success,Route Validation=success', "does not record exactly one 'Tests=success'"],
    ['an extra check beside the three', 'Tests=success,Route Validation=success,Cost Exposure Audit=success,Lint=success', 'not the 3 required'],
  ])('a record whose check list is not exactly the required set refuses: %s', (_label, checks, expected) => {
    const r = safe({ evidenceBody: evidence({ required_checks: checks }) });
    expect(r.out).toContain(expected);
    expect(r.out).toContain('RESTART_REFUSED');
  });

  test.each([
    ['the wrong workflow', { validation_workflow: '.github/workflows/other.yml' }],
    ['the wrong event', { validation_event: 'workflow_dispatch' }],
    ['the wrong branch', { validation_branch: 'dev' }],
  ])('a record naming %s refuses', (_label, over) => {
    const r = safe({ evidenceBody: evidence(over) });
    expect(r.out).toContain('wrong validation');
    expect(r.out).toContain('RESTART_REFUSED');
  });

  test('a previous tree that is missing refuses', () => {
    // Neither tree nor record: there is nothing to roll back TO, which is a
    // different condition from a record whose tree has gone.
    const r = safe({ removeTree: true, evidenceBody: null });
    expect(r.out).toContain(`previous tree: absent at ${prev}`);
    expect(r.out).not.toContain('the pair did not survive');
    expect(r.out).toContain('RESTART_REFUSED');
  });

  test('a previous tree whose revision cannot be established refuses', () => {
    fs.rmSync(path.join(prev, '.git'), { recursive: true, force: true });
    const r = safe();
    expect(r.out).toContain('its revision could not be established');
    expect(r.out).toContain('RESTART_REFUSED');
  });

  test('a previous tree modified after install refuses', () => {
    const r = safe({ dirty: true });
    expect(r.out).toContain(`${tip.slice(0, 12)} is modified, or its state could not be read`);
    expect(r.out).toContain('RESTART_REFUSED');
  });

  test('no eligibility evidence for the tree refuses: an older install is not restarted', () => {
    // The tree is there and clean; the record is not. An install from before
    // these controls existed is not eligible, and nothing invents a record.
    const r = safe({ evidenceBody: null });
    expect(r.out).toContain('previous tree: no eligibility record for');
    expect(r.out).toContain('RESTART_REFUSED');
  });

  test('incomplete evidence refuses, exactly as a half-written state record does', () => {
    const r = safe({ evidenceBody: evidence({ record_complete: false }) });
    expect(r.out).toContain('eligibility evidence is incomplete');
    expect(r.out).toContain('RESTART_REFUSED');
  });

  test('evidence naming a different revision refuses: the record must describe this tree', () => {
    const other = 'd'.repeat(40);
    const r = safe({ evidenceBody: evidence({ deploy_ref: other }) });
    expect(r.out).toContain(`the evidence names ${other.slice(0, 12)}, the tree is ${tip.slice(0, 12)}`);
    expect(r.out).toContain('RESTART_REFUSED');
  });

  test('evidence checked against a different floor refuses: a stale verdict is not reused', () => {
    const r = safe({ evidenceBody: evidence({ isolation_floor: 'e'.repeat(40) }) });
    expect(r.out).toContain('not the configured');
    expect(r.out).toContain('RESTART_REFUSED');
  });

  test('a previous revision that does not descend from the configured floor refuses', () => {
    // The floor is configured as the tip's own child-less sibling: a commit on
    // another branch, present in the repository but not an ancestor of HEAD.
    git(prev, 'checkout -q --detach');
    git(prev, 'checkout -q -b other');
    fs.writeFileSync(path.join(prev, 'c'), 'three'); git(prev, 'add -A'); git(prev, 'commit -q -m three');
    const offLine = rev(prev);
    git(prev, 'checkout -q main');
    const r = safe({ evidenceBody: evidence({ isolation_floor: offLine }), floorCfg: offLine });
    expect(r.out).toContain('does not descend from the isolation floor, or its ancestry cannot be established here');
    expect(r.out).toContain('RESTART_REFUSED');
  });

  test('a floor absent from the previous tree refuses: ancestry it cannot answer is not eligibility', () => {
    const absent = 'f'.repeat(40);
    const r = safe({ evidenceBody: evidence({ isolation_floor: absent }), floorCfg: absent });
    expect(r.out).toContain('or its ancestry cannot be established here');
    expect(r.out).toContain('RESTART_REFUSED');
  });

  test.each([['BEGUN'], ['COMPLETED'], ['FAILED']])(
    'a recovery state of %s refuses even when the previous tree is perfectly eligible', (state) => {
      const r = safe({ stateBody: record(state) });
      expect(r.out).toContain('RESTART_REFUSED');
    },
  );

  test('an unreadable or foreign recovery record refuses even with an eligible tree', () => {
    expect(safe({ stateBody: '' }).out).toContain('RESTART_REFUSED');
    expect(safe({ stateBody: record('NOT_BEGUN', { attempt: 'someone-else' }) }).out).toContain('RESTART_REFUSED');
    expect(safe({ stateBody: record('NOT_BEGUN', { execId: 'another-exec' }) }).out).toContain('RESTART_REFUSED');
    expect(safe({ stateBody: record('NOT_BEGUN', { ref: 'a'.repeat(40) }) }).out).toContain('RESTART_REFUSED');
  });

  test('a record with contradictory duplicated fields refuses rather than taking the last', () => {
    // A duplicated deploy_ref yields NO value for that field, so the refusal
    // names an empty recorded revision rather than either of the two written.
    const r = safe({ evidenceBody: evidence({ extra: `deploy_ref=${'9'.repeat(40)}\n` }) });
    expect(r.out).toContain('previous tree: the evidence names , the tree is');
    expect(r.out).toContain('RESTART_REFUSED');
    // And a duplicated completeness marker is refused as unreadable.
    expect(safe({ evidenceBody: evidence({ extra: 'record_complete=1\n' }) }).out)
      .toContain('its eligibility evidence is incomplete, duplicated or contradictory');
  });

  test('an empty or malformed record refuses', () => {
    // Empty and unparseable are distinct: one has no content, the other has
    // content that establishes nothing.
    expect(safe({ evidenceBody: '' }).out).toContain('previous tree: its eligibility record is empty');
    expect(safe({ evidenceBody: 'not a record at all\n' }).out)
      .toContain('its eligibility evidence is incomplete, duplicated or contradictory');
    expect(safe({ evidenceBody: '' }).out).toContain('RESTART_REFUSED');
  });

  test.each([
    ['no validated head', { validated_head: '' }, 'records no validated head matching'],
    ['a validated head for another revision', { validated_head: '8'.repeat(40) }, 'records no validated head matching'],
    ['no qualifying run', { validation_run_id: '' }, 'names no qualifying validation run'],
    ['a non-numeric run id', { validation_run_id: 'latest' }, 'names no qualifying validation run'],
    ['no check conclusions', { required_checks: '' }, 'records no required-check conclusions'],
    ['a failed check', { required_checks: 'Tests=failure,Route Validation=success,Cost Exposure Audit=success' }, "does not record exactly one 'Tests=success'"],
    ['a cancelled check', { required_checks: 'Tests=success,Route Validation=cancelled,Cost Exposure Audit=success' }, "does not record exactly one 'Route Validation=success'"],
  ])('a record without established CI verification refuses: %s', (_label, over, expected) => {
    const r = safe({ evidenceBody: evidence(over) });
    expect(r.out).toContain(expected);
    expect(r.out).toContain('RESTART_REFUSED');
  });

  test('a record present without its tree refuses: the pair did not survive', () => {
    // A valid record describing a tree that is gone. Run through the same
    // harness as every other case, so it carries the same protected store,
    // metadata fixture and required-check configuration.
    const r = safe({ removeTree: true });
    expect(r.out).toContain('an eligibility record is present but its tree is not');
    expect(r.out).toContain('RESTART_REFUSED');
  });

  test('a tree present without its record refuses, and no record is manufactured for it', () => {
    const r = safe({ evidenceBody: null });
    expect(r.out).toContain('previous tree: no eligibility record for');
    expect(r.out).toContain('RESTART_REFUSED');
    expect(fs.existsSync(`${prev}.eligibility`)).toBe(false);
    // Nothing in the predicate writes a record: it only reads.
    expect(BOX.slice(BOX.indexOf('prev_tree_is_eligible()'), BOX.indexOf('# Is it safe to put the previous')))
      .not.toMatch(/>\s*"\$\{PREV\}\.eligibility"/);
  });

  // §H — the record is only read from a location the app runtime cannot reach.
  describe('the record location is validated before the record is believed', () => {
    test('valid privileged ownership and safe parent permissions is accepted this far', () => {
      // The location check passes, so refusal comes from the runtime-integrity
      // conjunct rather than from the directory -- which is what the next
      // describe establishes. Here it proves the walk can succeed at all.
      const r = safe();
      expect(r.out).not.toContain('is not owned by the privileged user reading it');
      expect(r.out).not.toContain('group- or world-writable');
      expect(r.out).toContain('tracked files unmodified');
    });

    test('incorrect leaf ownership refuses', () => {
      const r = safe({ meta: metaMap({ [storeDir()]: [UID + 1, 'root', '700'] }) });
      expect(r.out).toContain('is not owned by the privileged user reading it');
      expect(r.out).toContain('RESTART_REFUSED');
    });

    test('incorrect parent ownership refuses', () => {
      const r = safe({ meta: metaMap({ [dir]: [UID + 1, 'root', '755'] }) });
      expect(r.out).toContain('is not owned by the privileged user reading it');
      expect(r.out).toContain('RESTART_REFUSED');
    });

    test('a group-writable parent refuses', () => {
      const r = safe({ meta: metaMap({ [dir]: [UID, 'root', '775'] }) });
      expect(r.out).toContain('group- or world-writable');
      expect(r.out).toContain('RESTART_REFUSED');
    });

    test('a world-writable parent refuses', () => {
      const r = safe({ meta: metaMap({ [dir]: [UID, 'root', '777'] }) });
      expect(r.out).toContain('group- or world-writable');
      expect(r.out).toContain('RESTART_REFUSED');
    });

    test('a store that does not exist refuses', () => {
      const absent = path.join(dir, 'absent-store');
      const r = safe({ eligDir: absent, meta: metaMap({ [absent]: [UID, 'root', '700'] }) });
      expect(r.out).toContain('the record directory does not exist');
      expect(r.out).toContain('RESTART_REFUSED');
    });

    test('a symlinked store refuses rather than being resolved', () => {
      const real = path.join(dir, 'real-prev-store');
      fs.mkdirSync(real, { recursive: true, mode: 0o700 });
      const link = path.join(dir, 'linked-prev-store');
      fs.symlinkSync(real, link);
      const r = safe({ eligDir: link, meta: metaMap({ [real]: [UID, 'root', '700'], [link]: [UID, 'root', '700'] }) });
      expect(r.out).toContain('is a symlink');
      expect(r.out).toContain('RESTART_REFUSED');
    });

    test('a record that is itself a symlink is not followed into a rollback', () => {
      // The link's target is a perfectly valid record. What must not happen
      // is that it is believed.
      writeEvidence(null);
      const target = path.join(dir, 'forged-record');
      fs.writeFileSync(target, evidence());
      fs.symlinkSync(target, path.join(storeDir(), 'previous'));
      const r = safe({ keepRecord: true });
      expect(r.out).toContain('RESTART_REFUSED');
      expect(r.out).not.toContain('RESTART_ALLOWED');
    });

    test('an unresolvable application identity refuses the restart', () => {
      // The rollback side resolves the same identity. A lookup that cannot
      // establish who the application is cannot establish that the record is
      // beyond its reach, so the restart is refused rather than allowed.
      for (const [label, ids] of [
        ['uid', { ID_NO_APP_UID: '1' }],
        ['primary gid', { ID_NO_APP_GID: '1' }],
        ['group list', { ID_NO_APP_GROUPS: '1' }],
      ]) {
        const r = safe({ ids });
        expect(`${label}: ${r.out}`).toContain('identity: the application user');
        expect(r.out).toContain('RESTART_REFUSED');
        expect(r.out).not.toContain('RESTART_ALLOWED');
      }
    });

    test('a record directory in an application group refuses, by numeric gid', () => {
      const r = safe({ meta: metaMap({ [storeDir()]: [UID, 'root', '700', APP_GID] }) });
      expect(r.out).toContain(`is group-owned by an application group (gid ${APP_GID})`);
      expect(r.out).toContain('RESTART_REFUSED');
    });

    test('a record directory in an application SUPPLEMENTARY group refuses', () => {
      const r = safe({ meta: metaMap({ [storeDir()]: [UID, 'root', '700', APP_SUPP_GID] }) });
      expect(r.out).toContain(`is group-owned by an application group (gid ${APP_SUPP_GID})`);
      expect(r.out).toContain('RESTART_REFUSED');
    });

    test('a record directory owned by the application user refuses, by numeric uid', () => {
      const r = safe({ ids: { ID_APP_UID: String(UID) } });
      expect(r.out).toContain('is owned by the application user');
      expect(r.out).toContain('RESTART_REFUSED');
    });

    test('the location is checked before the record is read', () => {
      expect(BOX.indexOf('record_dir_is_protected || return 1'))
        .toBeLessThan(BOX.indexOf('[ -r "$PREV_RECORD" ]'));
    });

    test('the fixture refuses to answer for an unlisted path, and the refusal fails closed', () => {
      const store = storeDir();
      writeEvidence(evidence());
      const partial = path.join(dir, 'partial-meta.tsv');
      fs.writeFileSync(partial, `/\t${UID}\troot\t755\t${GID}\n`);

      // Asked directly, the double refuses and says so.
      const direct = spawnSync('stat', ['-c', '%u', store], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${metaBin()}:${process.env.PATH}`, FS_META_MAP: partial, FS_META_ROOT: dir },
      });
      expect(direct.status).toBe(64);
      expect(direct.stderr).toContain(`fs-meta fixture: unexpected metadata request for ${store}`);

      // The predicate discards that stderr, so what reaches it is an absent
      // owner -- and an absent owner refuses the restart.
      const r = safe({ meta: partial, keepRecord: true });
      expect(r.out).toContain('is not owned by the privileged user reading it');
      expect(r.out).toContain('RESTART_REFUSED');
      expect(r.out).not.toContain('RESTART_ALLOWED');
    });
  });

  test('none of the four rejected signals is treated as runtime integrity', () => {
    const fn = BOX.slice(BOX.indexOf('# Runtime integrity of the previous tree'), BOX.indexOf('previous_tree_is_safe()'));
    // Each was considered and each is named as answering a different question.
    expect(fn).toContain('clean git status');
    expect(fn).toContain('install-time tarball digest');
    expect(fn).toContain('numeric CI run identifier');
    expect(fn).toContain('record completeness marker');
    // And the predicate's last word is the integrity conjunct, not eligibility.
    expect(BOX).toMatch(/prev_tree_is_eligible \|\| return 1\n {2}prev_tree_runtime_integrity/);
  });

  test('the NOT_BEGUN requirement is still the first conjunct, unchanged', () => {
    expect(BOX).toMatch(/\[ "\$\(migration_state\)" = "NOT_BEGUN" \] \|\| return 1/);
  });

  test('both automatic rollback paths use the strengthened predicate', () => {
    const gates = BOX.match(/previous_tree_is_safe/g) || [];
    expect(gates.length).toBeGreaterThanOrEqual(3);
    const install = BOX.indexOf('== install FAILED before or during the tree swap');
    const verifyFail = BOX.indexOf('verification FAILED: putting the previous tree back');
    expect(install).toBeGreaterThan(0);
    expect(verifyFail).toBeGreaterThan(install);
    // Each path consults the predicate before it moves or starts anything.
    const afterInstall = BOX.slice(install, verifyFail);
    expect(afterInstall.indexOf('previous_tree_is_safe')).toBeLessThan(afterInstall.indexOf('mv "$PREV" "$APP_DIR"'));
    const afterVerify = BOX.slice(verifyFail);
    expect(BOX.slice(0, verifyFail).lastIndexOf('previous_tree_is_safe')).toBeLessThan(verifyFail + afterVerify.indexOf('mv "$PREV" "$APP_DIR"'));
  });
});

describe('migration state: an unreadable process list fails closed', () => {
  test('the initial shutdown interprets pm2 jlist and refuses on UNREADABLE', () => {
    expect(BOX).toMatch(/UNREADABLE/);
    expect(BOX).toMatch(/pm2 jlist/);
  });

  test('a failed stop is reported as failed, not asserted as stopped', () => {
    expect(BOX).toMatch(/STOP FAILED/);
    expect(BOX).toMatch(/STILL RUNNING/);
    expect(BOX).toMatch(/STOP NOT CONFIRMED/);
    expect(BOX).toMatch(/both report status=stopped/);
  });
});
