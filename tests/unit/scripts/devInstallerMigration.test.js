/**
 * The dev installer must not activate a commit whose migrations failed
 * (Evoni, 2026-11-11). Before this, install-dev-app.sh ran db:migrate in a
 * step whose exit status was always 0: a failed migration printed its ERROR
 * line and "pending after: 1", the trees were swapped, the app started, and
 * /health (which knows nothing about migrations) could turn the run green.
 *
 * Now the step is scripts/dev-db/migrate-local-db.sh, run on the staged tree
 * before the swap, and the installer stops when it exits non-zero.
 *
 *   1. migrate-local-db.sh itself, run for real with a stand-in ledger check
 *      and a stand-in npx: success, failure, still pending, unreadable ledger.
 *   2. The installer's own migration and swap steps, lifted from the file and
 *      run against scratch directories: a failed migration swaps nothing.
 *   3. The scripts that act on that failure, by their text.
 *
 * No database, no network, no root.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../../..');
const MIGRATE = path.join(ROOT, 'scripts/dev-db/migrate-local-db.sh');
const INSTALLER = path.join(ROOT, 'scripts/dev-db/install-dev-app.sh');
const DEPLOY_BOX = path.join(ROOT, 'scripts/dev-db/deploy-dev-box.sh');
const WORKFLOW = path.join(ROOT, '.github/workflows/deploy-dev.yml');

const PENDING_FILE = '20991231235959-a-test-migration.js';

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-installer-migration-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

/**
 * A stand-in app tree. Its ledger check reads the pending count from a state
 * file (or exits 2 when the file says "unreadable"), printing what the real
 * scripts/check-pending-migrations.js prints, target line included. Its npx
 * does what `migrate` says: 'ok' applies everything, 'fail' exits 1 with a
 * sequelize ERROR line, 'noop' exits 0 and applies nothing.
 */
function makeTree(dir, { pending = 0, migrate = 'ok', host = '127.0.0.1' } = {}) {
  fs.mkdirSync(path.join(dir, 'scripts/dev-db'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
  fs.copyFileSync(MIGRATE, path.join(dir, 'scripts/dev-db/migrate-local-db.sh'));
  fs.writeFileSync(path.join(dir, 'state'), String(pending));
  fs.writeFileSync(path.join(dir, 'scripts/check-pending-migrations.js'), `
    const fs = require('fs'); const path = require('path');
    const state = fs.readFileSync(path.join(__dirname, '..', 'state'), 'utf8').trim();
    fs.appendFileSync(path.join(__dirname, '..', 'calls'), 'ledger NODE_ENV=' + process.env.NODE_ENV + '\\n');
    console.log('[pending-migrations] reading NODE_ENV=development -> db.internal.example:5432/episode_metadata as episode_dev');
    if (state === 'unreadable') { console.error('[pending-migrations] ERROR: could not read "SequelizeMeta": connect ECONNREFUSED'); process.exit(2); }
    const n = Number(state);
    if (n === 0) { console.log('[pending-migrations] OK: 0 pending of 404 migration files checked.'); process.exit(0); }
    console.log('[pending-migrations] ' + n + ' pending of 404 migration files checked (run order):');
    console.log('  ${PENDING_FILE}');
    console.log('[pending-migrations] FAIL: pending migrations. Do not restart.');
    process.exit(1);
  `);
  const npx = {
    ok: `echo "== ${PENDING_FILE.replace('.js', '')}: migrating ======="; echo "password=hunter2 from a careless migration"; echo "== ${PENDING_FILE.replace('.js', '')}: migrated (0.011s)"; echo 0 > "$TREE_DIR/state"; exit 0`,
    fail: `echo "== ${PENDING_FILE.replace('.js', '')}: migrating ======="; echo "ERROR: [migration] refused, nothing changed: 1 episode(s) are in more than one live season slot."; exit 1`,
    noop: 'echo "No migrations were executed, database schema was already up to date."; exit 0',
  }[migrate];
  fs.writeFileSync(path.join(dir, 'bin/npx'), `#!/usr/bin/env bash\necho "npx $* NODE_ENV=$NODE_ENV" >> "$TREE_DIR/calls"\n${npx}\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'dev.env'), `DB_HOST=${host}\nDB_NAME=episode_metadata\nNODE_ENV=production\n`);
  return dir;
}
const calls = (dir) => (fs.existsSync(path.join(dir, 'calls')) ? fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n') : []);
const envFor = (dir) => ({ ...process.env, TREE_DIR: dir, PATH: `${path.join(dir, 'bin')}:${process.env.PATH}` });
function runMigrate(dir, args) {
  const r = spawnSync('bash', [path.join(dir, 'scripts/dev-db/migrate-local-db.sh'), ...(args || [dir, path.join(dir, 'dev.env')])],
    { env: envFor(dir), encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

describe('migrate-local-db.sh: the exit code tells the truth about the migration', () => {
  test('nothing pending: exit 0, and db:migrate is not run', () => {
    const dir = makeTree(path.join(tmp, 'tree'), { pending: 0 });
    const r = runMigrate(dir);
    expect(r.status).toBe(0);
    expect(r.out).toContain('pending before: 0');
    expect(r.out).toContain('MIGRATIONS OK: nothing pending; no migration run.');
    expect(calls(dir)).toEqual(['ledger NODE_ENV=development']);
  });

  test('a successful migration: exit 0 only after the ledger reads clean again', () => {
    const dir = makeTree(path.join(tmp, 'tree'), { pending: 1, migrate: 'ok' });
    const r = runMigrate(dir);
    expect(r.status).toBe(0);
    expect(r.out).toContain('pending before: 1');
    expect(r.out).toContain(`  pending: ${PENDING_FILE}`);
    expect(r.out).toMatch(/== 20991231235959-a-test-migration: migrated \(0\.011s\)/);
    expect(r.out).toContain('db:migrate exit 0');
    expect(r.out).toContain('pending after: 0');
    expect(r.out).toContain('MIGRATIONS OK: db:migrate exited 0 and nothing is pending.');
    expect(calls(dir)).toEqual(['ledger NODE_ENV=development', 'npx sequelize db:migrate NODE_ENV=development', 'ledger NODE_ENV=development']);
  });

  test('a failed migration: exit 1, with sequelize\'s ERROR line and what is still pending', () => {
    const dir = makeTree(path.join(tmp, 'tree'), { pending: 1, migrate: 'fail' });
    const r = runMigrate(dir);
    expect(r.status).toBe(1);
    expect(r.out).toContain('ERROR: [migration] refused, nothing changed: 1 episode(s) are in more than one live season slot.');
    expect(r.out).toContain('db:migrate exit 1');
    expect(r.out).toContain('pending after: 1');
    expect(r.out).toContain('MIGRATION FAILED: db:migrate exited 1.');
    expect(r.out).not.toContain('MIGRATIONS OK');
  });

  test('db:migrate exits 0 but a file is still pending: exit 1', () => {
    const dir = makeTree(path.join(tmp, 'tree'), { pending: 1, migrate: 'noop' });
    const r = runMigrate(dir);
    expect(r.status).toBe(1);
    expect(r.out).toContain('db:migrate exit 0');
    expect(r.out).toContain('pending after: 1');
    expect(r.out).toContain(`  still pending: ${PENDING_FILE}`);
    expect(r.out).toContain('MIGRATION INCOMPLETE: db:migrate exited 0 but the ledger is not clean afterwards.');
    expect(r.out).not.toContain('MIGRATIONS OK');
  });

  test('a ledger that cannot be read is never "nothing pending": exit 1, and db:migrate is not run', () => {
    const dir = makeTree(path.join(tmp, 'tree'), { pending: 'unreadable' });
    const r = runMigrate(dir);
    expect(r.status).toBe(1);
    expect(r.out).toContain('MIGRATION FAILED: the migration ledger could not be read (check exit 2). No migration was run.');
    expect(calls(dir)).toEqual(['ledger NODE_ENV=development']);
  });

  test('a database that is not local is refused before anything is read: exit 2', () => {
    const dir = makeTree(path.join(tmp, 'tree'), { pending: 1, host: 'prod.cluster.example' });
    const r = runMigrate(dir);
    expect(r.status).toBe(2);
    expect(r.out).toContain('MIGRATION REFUSED: DB_HOST is not local.');
    expect(calls(dir)).toEqual([]);
    expect(runMigrate(dir, []).status).toBe(2);
  });

  test('the log shows file names, sequelize\'s "==" and ERROR lines and counts: no host, no other migration output', () => {
    for (const migrate of ['ok', 'fail', 'noop']) {
      const dir = makeTree(path.join(tmp, `tree-${migrate}`), { pending: 1, migrate });
      const { out } = runMigrate(dir);
      expect(out).not.toContain('db.internal.example');
      expect(out).not.toContain('hunter2');
      expect(out).not.toContain('episode_dev');
    }
  });
});

describe('install-dev-app.sh: a failed migration activates nothing', () => {
  const installer = fs.readFileSync(INSTALLER, 'utf8');
  const from = installer.indexOf('step "pending migrations against the LOCAL database"');
  const steps = installer.slice(from);
  // The sliced tail calls recovery_state (and, through it, allowed_transition,
  // recorded_field and recorded_state), which the installer defines ABOVE the
  // slice boundary. Lifting the real definitions -- rather than stubbing them --
  // exercises the contract the installer actually has: with RECOVERY_STATE_FILE
  // unset every call returns 0 at its first line, which is the installer's own
  // behaviour when no recovery record is configured, and when the file IS set
  // the real transition refusals fire (see the describe at the end of this file).
  // This block is definitions only: it ends where the pre-migration recovery
  // stage begins, so nothing in it runs on its own.
  const helpersFrom = installer.indexOf('allowed_transition() {');
  const helpersTo = installer.indexOf('# --- Pre-migration recovery stage');
  const recoveryHelpers = installer.slice(helpersFrom, helpersTo);

  /** The installer's own text from the migration step to its end, run on scratch directories. */
  function runInstallerTail({ pending, migrate, stagedRecord = 'staged-record\n', currentRecord = 'previous-live-record\n' }) {
    const home = path.join(tmp, 'home');
    // A privileged-side store, outside the application tree.
    const evStore = path.join(tmp, 'eligibility-store');
    fs.rmSync(evStore, { recursive: true, force: true });
    fs.mkdirSync(evStore, { recursive: true, mode: 0o700 });
    if (stagedRecord !== null) fs.writeFileSync(path.join(evStore, 'staged'), stagedRecord, { mode: 0o600 });
    if (currentRecord !== null) fs.writeFileSync(path.join(evStore, 'current'), currentRecord, { mode: 0o600 });
    const stage = makeTree(path.join(home, 'episode-metadata.next'), { pending, migrate });
    for (const [name, marker] of [['episode-metadata', 'LIVE'], ['episode-metadata.prev', 'ROLLBACK']]) {
      fs.mkdirSync(path.join(home, name), { recursive: true });
      fs.writeFileSync(path.join(home, name, 'marker'), marker);
    }
    const harness = path.join(tmp, 'harness.sh');
    fs.writeFileSync(harness, [
      'set -euo pipefail',
      `APP_USER=tester; HOME_DIR='${home}'; APP_DIR="$HOME_DIR/episode-metadata"; STAGE="$HOME_DIR/episode-metadata.next"; PREV="$HOME_DIR/episode-metadata.prev"`,
      `DEV_ENV="$STAGE/dev.env"; REF=${'a'.repeat(40)}`,
      // The eligibility record store the swap rotates. A real directory with
      // a real staged record, so the rotation is exercised rather than
      // stubbed: the installer refuses outright if EV_DIR is unset, which is
      // what it should do, and is why these fixtures needed updating.
      `EV_DIR='${evStore}'; ELIGIBILITY_DIR="$EV_DIR"`,
      'step() { echo "== $*"; }',
      'as_app() { bash -c "$1"; }',
      'free() { echo "n/a"; }',
      recoveryHelpers,
      steps,
    ].join('\n'));
    const r = spawnSync('bash', [harness], { env: envFor(stage), encoding: 'utf8' });
    const marker = (name) => (fs.existsSync(path.join(home, name, 'marker')) ? fs.readFileSync(path.join(home, name, 'marker'), 'utf8') : null);
    return {
      status: r.status, out: r.stdout, err: r.stderr,
      live: marker('episode-metadata'), prev: marker('episode-metadata.prev'),
      record: (name) => (fs.existsSync(path.join(evStore, name)) ? fs.readFileSync(path.join(evStore, name), 'utf8') : null),
      liveIsStage: fs.existsSync(path.join(home, 'episode-metadata', 'scripts/dev-db/migrate-local-db.sh')),
      stageKept: fs.existsSync(stage),
    };
  }

  test('the migration step is the last thing before the swap, and nothing in it forgives a failure', () => {
    expect(from).toBeGreaterThan(0);
    const step = steps.slice(0, steps.indexOf('step "swap trees"'));
    expect(steps.indexOf('step "swap trees"')).toBeGreaterThan(0);
    expect(step).toContain("if ! as_app \"bash '$STAGE/scripts/dev-db/migrate-local-db.sh' '$STAGE' '$DEV_ENV'\"; then");
    expect(step).toMatch(/exit 1\nfi\n/);
    expect(step).not.toMatch(/\|\|\s*true/);
    expect(step).not.toMatch(/npx sequelize/); // only migrate-local-db.sh runs sequelize
    expect(installer.match(/migrate-local-db\.sh' '\$STAGE'/g)).toHaveLength(1);
  });

  test('migration failure: exit 1, the live tree and the rollback tree are untouched, the staged tree is not activated', () => {
    const r = runInstallerTail({ pending: 1, migrate: 'fail' });
    expect(r.status).toBe(1);
    expect(r.live).toBe('LIVE');
    expect(r.prev).toBe('ROLLBACK');
    expect(r.liveIsStage).toBe(false);
    expect(r.stageKept).toBe(true);
    expect(r.out).toContain('ERROR: [migration] refused, nothing changed');
    expect(r.out).toContain('== MIGRATION FAILED: aaaaaaaaaaaa is NOT installed.');
    expect(r.err).toContain('MIGRATION FAILED: aaaaaaaaaaaa is not installed; the live tree was not changed');
    expect(r.out).not.toContain('== swap trees');
    // The record does not move either: what describes the live tree still does.
    expect(r.record('current')).toBe('previous-live-record\n');
    expect(r.record('staged')).toBe('staged-record\n');
    expect(r.record('previous')).toBeNull();
  });

  test('the swap refuses outright when no record store is configured', () => {
    // The strengthened installer will not swap trees without somewhere to put
    // the eligibility record. This is the prerequisite these fixtures had to
    // satisfy, asserted rather than assumed.
    const text = fs.readFileSync(INSTALLER, 'utf8');
    expect(text).toContain('ELIGIBILITY_DIR="${ELIGIBILITY_DIR:?');
    expect(steps).toContain('mv -f "${EV_DIR}/current" "${EV_DIR}/previous"');
    expect(steps).toContain('mv -f "${EV_DIR}/staged" "${EV_DIR}/current"');
  });

  test('migrations left pending: exit 1, nothing swapped', () => {
    const r = runInstallerTail({ pending: 1, migrate: 'noop' });
    expect(r.status).toBe(1);
    expect(r.live).toBe('LIVE');
    expect(r.prev).toBe('ROLLBACK');
    expect(r.out).toContain('MIGRATION INCOMPLETE');
    expect(r.out).not.toContain('== swap trees');
  });

  test('an unreadable ledger: exit 1, nothing swapped', () => {
    const r = runInstallerTail({ pending: 'unreadable', migrate: 'ok' });
    expect(r.status).toBe(1);
    expect(r.live).toBe('LIVE');
    expect(r.out).not.toContain('== swap trees');
  });

  test('successful migration: exit 0, the staged tree becomes live and the old live tree becomes the rollback tree', () => {
    const r = runInstallerTail({ pending: 1, migrate: 'ok' });
    expect(r.status).toBe(0);
    expect(r.out).toContain('MIGRATIONS OK: db:migrate exited 0 and nothing is pending.');
    expect(r.out).toContain('== swap trees');
    expect(r.liveIsStage).toBe(true);
    expect(r.prev).toBe('LIVE');
    expect(r.stageKept).toBe(false);
    expect(r.record('current')).toBe('staged-record\n');
    expect(r.record('previous')).toBe('previous-live-record\n');
  });

  test('nothing pending: exit 0 and the swap happens', () => {
    const r = runInstallerTail({ pending: 0, migrate: 'ok' });
    expect(r.status).toBe(0);
    expect(r.liveIsStage).toBe(true);
    // The record follows its tree: the staged record becomes current, and the
    // record that described the outgoing live tree becomes previous.
    expect(r.record('current')).toBe('staged-record\n');
    expect(r.record('previous')).toBe('previous-live-record\n');
    expect(r.record('staged')).toBeNull();
  });

  test('a commit without migrate-local-db.sh is not installed', () => {
    expect(steps).toContain('[ -f "$STAGE/scripts/dev-db/migrate-local-db.sh" ] || {');
  });
});

describe('what acts on the installer\'s failure (unchanged scripts, pinned)', () => {
  test('deploy-dev-box.sh: a failed install restarts the existing tree and exits 1', () => {
    const box = fs.readFileSync(DEPLOY_BOX, 'utf8');
    const failure = box.slice(box.indexOf('if ! REF="$REF"'), box.indexOf('step "start ${REF:0:12}"'));
    expect(failure).toContain('bash "$INSTALLER"; then');
    // The restart is no longer unconditional: a failed install now has to show
    // that the previous tree is still safe to start, and fails closed when the
    // database state is uncertain. The restart itself, and its `|| true` on
    // verify, are unchanged; only the message gained its reason.
    expect(failure).toContain('if ! previous_tree_is_safe; then');
    expect(failure).toMatch(/fail_closed "the install failed and the database state is not certain/);
    expect(failure).toContain('if [ -d "$APP_DIR" ]; then echo "   restarting the existing tree (migration never began)"; start_apps; verify || true; fi');
    expect(failure).toMatch(/\n {2}exit 1\nfi/);
    expect(box).toMatch(/^set -euo pipefail$/m);
  });

  test('deploy-dev.yml: the run fails unless the on-box command ended Success, and prints its output either way', () => {
    const yml = fs.readFileSync(WORKFLOW, 'utf8');
    expect(yml).toContain("bash '$D/deploy-dev-box.sh'");
    expect(yml).toMatch(/rc=\\\$\?\s+rm -rf '\$D'\s+exit \\\$rc/);
    expect(yml).toMatch(/if \[ "\$STATUS" != "Success" \]; then[\s\S]*?StandardErrorContent[\s\S]*?exit 1\s+fi/);
    expect(yml).toContain('--query "StandardOutputContent" --output text');
  });
});

// ---------------------------------------------------------------------------
// The recovery-state contract the harness above lifts. install-dev-app.sh gained
// recovery_state (defined at the top, called from the migration tail), so the
// tail no longer runs on its own: bash exited 127, "recovery_state: command not
// found", on every case. These tests pin both slice boundaries and prove the
// lifted implementation still refuses what it is meant to refuse -- a stub that
// let every transition through would pass the harness and fail here.
// ---------------------------------------------------------------------------
describe('install-dev-app.sh: the recovery-state contract the harness lifts', () => {
  const installer = fs.readFileSync(INSTALLER, 'utf8');
  const helpersFrom = installer.indexOf('allowed_transition() {');
  const helpersTo = installer.indexOf('# --- Pre-migration recovery stage');
  const helpers = installer.slice(helpersFrom, helpersTo);

  test('both slice boundaries exist, and the lifted block is definitions only', () => {
    expect(helpersFrom).toBeGreaterThan(0);
    expect(helpersTo).toBeGreaterThan(helpersFrom);
    for (const fn of ['allowed_transition()', 'recorded_field()', 'recorded_state()', 'recovery_state()']) {
      expect(helpers).toContain(fn);
    }
    // Every call site in the tail is covered by a definition in the lifted block.
    const tail = installer.slice(installer.indexOf('step "pending migrations against the LOCAL database"'));
    expect(tail).toMatch(/recovery_state /);
    expect(tail).not.toContain('recovery_state() {');
  });

  /** Runs the lifted helpers plus `script`, with a real state file. */
  function drive(script, { seed } = {}) {
    const dir = fs.mkdtempSync(path.join(tmp, 'recovery-'));
    const file = path.join(dir, 'state');
    if (seed) fs.writeFileSync(file, seed);
    const sh = path.join(dir, 'drive.sh');
    fs.writeFileSync(sh, [
      'set -uo pipefail',
      `RECOVERY_STATE_FILE='${file}'`,
      `REF=${'a'.repeat(40)}`,
      'DEPLOY_ATTEMPT_ID=attempt-1; EXECUTION_ID=exec-1',
      helpers,
      script,
    ].join('\n'));
    const r = spawnSync('bash', [sh], { encoding: 'utf8' });
    return {
      status: r.status,
      out: `${r.stdout}${r.stderr}`,
      state: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null,
    };
  }

  const record = (state) => [
    `deploy_ref=${'a'.repeat(40)}`, 'attempt_id=attempt-1', 'execution_id=exec-1',
    'checkpoint_id=none', `migration_state=${state}`, 'recorded_at=2026-12-28T00:00:00Z',
    'record_complete=1', '',
  ].join('\n');

  test('a permitted sequence is recorded', () => {
    const r = drive('recovery_state NOT_BEGUN; recovery_state BEGUN; recovery_state COMPLETED');
    expect(r.status).toBe(0);
    expect(r.state).toContain('migration_state=COMPLETED');
    expect(r.state).toContain('record_complete=1');
  });

  test('a transition outside the table is refused, and nothing is recorded over', () => {
    const r = drive('recovery_state COMPLETED; echo REACHED', { seed: record('NOT_BEGUN') });
    expect(r.status).toBe(1);
    expect(r.out).toContain('is not a permitted transition');
    expect(r.out).not.toContain('REACHED');
    expect(r.state).toContain('migration_state=NOT_BEGUN');
  });

  test("another execution's terminal record is not written over", () => {
    const seed = record('BEGUN').replace('execution_id=exec-1', 'execution_id=exec-OTHER');
    const r = drive('recovery_state NOT_BEGUN; echo REACHED', { seed });
    expect(r.status).toBe(1);
    expect(r.out).toContain('another execution');
    expect(r.out).not.toContain('REACHED');
    expect(r.state).toContain('migration_state=BEGUN');
  });

  test('with no state file configured every call is a no-op that still returns 0', () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'recovery-none-'));
    const sh = path.join(dir, 'drive.sh');
    fs.writeFileSync(sh, ['set -uo pipefail', `REF=${'a'.repeat(40)}`, 'EXECUTION_ID=exec-1',
      helpers, 'recovery_state COMPLETED; recovery_state NOT_BEGUN; echo REACHED'].join('\n'));
    const r = spawnSync('bash', [sh], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(`${r.stdout}${r.stderr}`).toContain('REACHED');
  });
});
