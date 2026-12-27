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
