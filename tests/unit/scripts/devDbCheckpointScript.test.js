/**
 * Permanent regression coverage for scripts/dev-db/checkpoint-local-db.sh.
 *
 * HOW IT RUNS. The script is executed for real with bash, in the same style as
 * tests/unit/scripts/devInstallerMigration.test.js: every database utility and
 * sudo is an inert stand-in on a PATH built for the case, and each stand-in
 * records its own argv. A missing stand-in cannot fall through to a real
 * utility, because the environment is built with `env -i` and PATH is the stub
 * directory followed by /usr/bin and /bin -- and the assertions below check the
 * recorded argv, so a case that silently ran nothing would fail rather than
 * pass. No real cluster is contacted and nothing is dumped.
 *
 * THESE ARE NOT DATABASE RESTORATION TESTS. They do not restore anything, and
 * they do not establish that any archive can be restored. The script's full
 * success path, its dump, and its behaviour against a real server were validated
 * separately against a disposable PostgreSQL 16.15 cluster; that evidence stands
 * on its own and is not reproduced here. PostgreSQL 17, which the dev box and
 * production run, remains unvalidated.
 *
 * Defects this protects against, all found by the earlier validation:
 *   - A utility invoked without --host/--port, so libpq fell back to the
 *     compiled-in socket directory and port 5432 and a run aimed at one cluster
 *     could reach another.
 *   - A stray PG* or DATABASE_URL variable silently retargeting the run.
 *   - `$$` inside a double-quoted string expanding to the shell's PID, which
 *     turned the generated counts query into a boolean and let a checkpoint
 *     report zero tables and pass.
 *   - A capacity threshold acquiring a guessed default.
 *   - An identity mismatch (database, port, oid, owner, major) passing.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../../..');
const SCRIPT = path.join(ROOT, 'scripts/dev-db/checkpoint-local-db.sh');
const SRC = fs.readFileSync(SCRIPT, 'utf8');

const REQUIRED = [
  'CHECKPOINT_DIR', 'EXPECT_DATABASE', 'EXPECT_PORT', 'EXPECT_DATABASE_OID',
  'EXPECT_OWNER', 'APP_DIR', 'EXPECT_HOST', 'MIN_FREE_MIB', 'SIZE_FACTOR_PCT',
];

const RETARGETING = [
  'PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGSERVICE',
  'PGSERVICEFILE', 'PGOPTIONS', 'PGREQUIRESSL', 'DATABASE_URL', 'TEST_DATABASE_URL',
];

let caseNo = 0;
function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ckpt-${process.pid}-${caseNo++}-`));
  const stub = path.join(dir, 'stub');
  const pgbin = path.join(dir, 'pgbin');
  fs.mkdirSync(stub);
  fs.mkdirSync(pgbin);
  fs.mkdirSync(path.join(dir, 'app'));
  fs.mkdirSync(path.join(dir, 'ckpt'));
  const log = path.join(dir, 'calls');

  // Every stand-in records its argv and exits 0. Nothing reaches a real binary.
  const inert = (name) => `#!/bin/sh\nprintf '%s %s\\n' "${name}" "$*" >> "${log}"\nexit 0\n`;
  for (const name of ['sudo', 'df', 'sync', 'sha256sum', 'stat', 'du', 'id']) {
    fs.writeFileSync(path.join(stub, name), inert(name), { mode: 0o755 });
  }
  // sudo -u <user> -H <cmd> ...: record, then run the inner command so the
  // utility stand-ins below see their own argv.
  fs.writeFileSync(path.join(stub, 'sudo'),
    `#!/bin/sh\nprintf 'sudo %s\\n' "$*" >> "${log}"\n`
    + 'while [ $# -gt 0 ]; do case "$1" in -u) shift 2 ;; -H|-n) shift ;; '
    + 'env) shift; while [ $# -gt 0 ]; do case "$1" in -i|*=*) shift ;; *) break ;; esac; done ;; '
    + '*) break ;; esac; done\nexec "$@"\n',
    { mode: 0o755 });

  return { dir, stub, pgbin, log };
}

function readCalls(log) {
  return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [];
}

// A psql stand-in that answers the identity probes from a table of values, so a
// case can make exactly one of them disagree. The match fragments deliberately
// contain no `$$`: inside a shell case pattern it would expand to the stub's own
// PID, which is the defect this suite exists to catch.
function writePsql(pgbin, log, answers) {
  const lines = Object.entries(answers)
    .map(([match, value]) => `  *'${match}'*) printf '%s\\n' '${value}' ;;`)
    .join('\n');
  fs.writeFileSync(path.join(pgbin, 'psql'),
    `#!/bin/sh\nprintf 'psql %s\\n' "$*" >> "${log}"\n`
    + 'q=""\nfor a in "$@"; do case "$prev" in -c) q="$a" ;; esac; prev="$a"; done\n'
    + `case "$q" in\n${lines}\n  *) printf '\\n' ;;\nesac\nexit 0\n`,
    { mode: 0o755 });
  // The dump utilities are inert; a checkpoint case never produces a real dump.
  for (const name of ['pg_dump', 'pg_dumpall', 'psql_fallback']) {
    const p = path.join(pgbin, name);
    if (!fs.existsSync(p)) fs.writeFileSync(p, `#!/bin/sh\nprintf '${name} %s\\n' "$*" >> "${log}"\nexit 0\n`, { mode: 0o755 });
  }
}

// Ordered: the shell takes the first matching case arm, so the narrower
// fragments come before the broad current_setting one that answers the port.
const IDENTITY = {
  current_database: 'devdb',
  split_part: '16',
  inet_server_addr: 'unix',
  'oid::text': '16401',
  pg_get_userbyid: 'devowner',
  current_setting: '5599',
};

function run(env, { answers = IDENTITY } = {}) {
  const sb = sandbox();
  writePsql(sb.pgbin, sb.log, answers);
  const base = {
    PATH: `${sb.stub}:/usr/bin:/bin`,
    HOME: sb.dir,
    PGBIN: sb.pgbin,
    PG_MAJOR: '16',
    CHECKPOINT_DIR: path.join(sb.dir, 'ckpt'),
    APP_DIR: path.join(sb.dir, 'app'),
    EXPECT_DATABASE: 'devdb',
    EXPECT_PORT: '5599',
    EXPECT_DATABASE_OID: '16401',
    EXPECT_OWNER: 'devowner',
    EXPECT_HOST: '/var/run/postgresql',
    MIN_FREE_MIB: '1024',
    SIZE_FACTOR_PCT: '150',
  };
  for (const [k, v] of Object.entries(env)) {
    if (v === null) delete base[k]; else base[k] = v;
  }
  const r = spawnSync('bash', [SCRIPT], { env: base, encoding: 'utf8', timeout: 30000 });
  return { ...r, out: `${r.stdout || ''}${r.stderr || ''}`, calls: readCalls(sb.log), sb };
}

describe('checkpoint-local-db.sh: required inputs have no defaults', () => {
  test.each(REQUIRED.map((v) => [v]))('%s is required, and its absence refuses', (variable) => {
    const r = run({ [variable]: null });
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/CHECKPOINT REFUSED/);
    expect(r.out).toContain(variable);
    expect(r.out).toMatch(/Nothing was changed\./);
  });

  test('the capacity thresholds carry no default in the source', () => {
    // A guessed number is not a fail-closed control: no measurement has been
    // taken on the dev box, so these must stay required.
    expect(SRC).toMatch(/\$\{MIN_FREE_MIB:\?/);
    expect(SRC).toMatch(/\$\{SIZE_FACTOR_PCT:\?/);
    expect(SRC).not.toMatch(/MIN_FREE_MIB:-/);
    expect(SRC).not.toMatch(/SIZE_FACTOR_PCT:-/);
  });

  test.each([
    ['EXPECT_PORT', 'not-a-number'],
    ['EXPECT_DATABASE_OID', '16401x'],
    ['MIN_FREE_MIB', '1.5'],
  ])('%s must be a whole number: %p is refused with exit 2', (variable, value) => {
    const r = run({ [variable]: value });
    expect(r.status).toBe(2);
    expect(r.out).toMatch(/CHECKPOINT REFUSED/);
  });

  test('an empty value refuses as absent, through the required check', () => {
    // ${VAR:?} treats empty as null, so an empty string never reaches the
    // numeric test. It still refuses, and still changes nothing.
    const r = run({ SIZE_FACTOR_PCT: '' });
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/SIZE_FACTOR_PCT/);
    expect(r.out).toMatch(/Nothing was changed\./);
  });
});

describe('checkpoint-local-db.sh: the run cannot be retargeted', () => {
  test.each(RETARGETING.map((v) => [v]))('%s being set refuses the run', (variable) => {
    const r = run({ [variable]: 'anything' });
    expect(r.status).toBe(2);
    expect(r.out).toMatch(new RegExp(`${variable} is set, which can retarget this run`));
    expect(r.out).toMatch(/Nothing was changed\./);
  });

  test('all eleven retargeting variables are in the refusal list', () => {
    for (const v of RETARGETING) expect(SRC).toContain(v);
  });
});

describe('checkpoint-local-db.sh: explicit host and port on every utility', () => {
  test('the connection flags are built once, from the nominated host and port', () => {
    expect(SRC).toMatch(/CONN=\(--host="\$EXPECT_HOST" --port="\$EXPECT_PORT"\)/);
  });

  test('every psql invocation in the run carries --host and --port', () => {
    const r = run({});
    const psqlCalls = r.calls.filter((l) => l.startsWith('psql '));
    expect(psqlCalls.length).toBeGreaterThan(0);
    for (const call of psqlCalls) {
      expect(call).toMatch(/--host=/);
      expect(call).toMatch(/--port=/);
    }
  });

  test('no utility invocation in the source omits the connection array', () => {
    // Each utility line must carry "${CONN[@]}"; a new one added without it
    // would fall back to the compiled-in socket and 5432.
    const utilityLines = SRC.split('\n').filter(
      (l) => /\$PGBIN\/(psql|pg_dump|pg_dumpall)/.test(l)
        && !l.trim().startsWith('#')
        && !/-x\s+"?\$PGBIN/.test(l),   // [ -x "$PGBIN/pg_dump" ] tests for the binary
    );
    expect(utilityLines.length).toBeGreaterThan(0);
    for (const line of utilityLines) expect(line).toContain('${CONN[@]}');
  });
});

describe('checkpoint-local-db.sh: the generated counts query', () => {
  test('the exact-counts generator uses doubled single quotes, not shell $$', () => {
    // `$$` inside a double-quoted bash string expands to the shell's PID. When
    // it did, every generated query became a boolean, the checkpoint recorded
    // zero tables, and verdict 5 passed anyway.
    const generator = SRC.split('\n').find((l) => l.includes('exact-counts.sql'));
    expect(generator).toBeDefined();
    const genQuery = SRC.split('\n').find((l) => l.includes("format('select %L"));
    expect(genQuery).toBeDefined();
    expect(genQuery).toContain("''='' ");
    expect(genQuery).not.toMatch(/\$\$/);
  });

  test('every $$ that is part of SQL sits inside single quotes', () => {
    // Inside single quotes the shell leaves $$ alone, which is what the probe
    // queries rely on. The one deliberate exception is the run directory, where
    // $$ IS the pid on purpose -- two checkpoints in the same second collided
    // without it.
    const offenders = SRC.split('\n')
      .filter((l) => l.includes('$$') && !l.trim().startsWith('#'))
      .filter((l) => !/'[^']*\$\$/.test(l))
      .filter((l) => !l.includes('${STAMP}-$$'));
    expect(offenders).toEqual([]);
  });

  test('the run directory uses the pid deliberately, to avoid a same-second collision', () => {
    expect(SRC).toMatch(/OUT="\$\{CHECKPOINT_DIR\}\/\$\{STAMP\}-\$\$"/);
  });

  test('the attached-session listing uses plain single quotes', () => {
    const line = SRC.split('\n').find((l) => l.includes('state=') || l.includes('pg_stat_activity'));
    expect(line).toBeDefined();
    expect(line).not.toMatch(/"[^"]*\$\$/);
  });
});

describe('checkpoint-local-db.sh: identity must match', () => {
  test.each([
    ['database', { current_database: 'otherdb' }, /not the nominated database/],
    ['port', { current_setting: '5432' }, /port/i],
    ['oid', { 'oid::text': '99999' }, /oid/i],
    ['owner', { pg_get_userbyid: 'someone-else' }, /owner/i],
  ])('a mismatched %s refuses the run', (_what, override, pattern) => {
    const r = run({}, { answers: { ...IDENTITY, ...override } });
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/CHECKPOINT REFUSED/);
    expect(r.out).toMatch(pattern);
    expect(r.out).toMatch(/Nothing was changed\./);
  });

  test('an unreachable server refuses rather than continuing', () => {
    const sb = sandbox();
    fs.writeFileSync(path.join(sb.pgbin, 'psql'), '#!/bin/sh\nexit 2\n', { mode: 0o755 });
    fs.writeFileSync(path.join(sb.pgbin, 'pg_dump'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const r = spawnSync('bash', [SCRIPT], {
      env: {
        PATH: `${sb.stub}:/usr/bin:/bin`, HOME: sb.dir, PGBIN: sb.pgbin, PG_MAJOR: '16',
        CHECKPOINT_DIR: path.join(sb.dir, 'ckpt'), APP_DIR: path.join(sb.dir, 'app'),
        EXPECT_DATABASE: 'devdb', EXPECT_PORT: '5599', EXPECT_DATABASE_OID: '16401',
        EXPECT_OWNER: 'devowner', EXPECT_HOST: '/var/run/postgresql',
        MIN_FREE_MIB: '1024', SIZE_FACTOR_PCT: '150',
      },
      encoding: 'utf8', timeout: 30000,
    });
    const out = `${r.stdout || ''}${r.stderr || ''}`;
    expect(r.status).not.toBe(0);
    expect(out).toMatch(/CHECKPOINT REFUSED/);
  });
});

describe('checkpoint-local-db.sh: what a checkpoint must not do', () => {
  test('it excludes no table, clears nothing, and keeps ownership and privileges', () => {
    // Only executable lines: the header comment names these flags precisely in
    // order to record that they are NOT used, so a whole-file match would find
    // its own documentation.
    const code = SRC.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
    expect(code).not.toMatch(/--exclude-table/);
    expect(code).not.toMatch(/--no-owner\b/);
    expect(code).not.toMatch(/--no-acl/);
    expect(code).not.toMatch(/CLEAR_TABLES/);
    // And the documentation of that choice is still present.
    expect(SRC).toMatch(/a checkpoint excludes nothing/);
  });

  test('role passwords are never exported', () => {
    expect(SRC).toContain('--no-role-passwords');
  });

  test('the refusal contract and exit codes are intact', () => {
    expect(SRC).toMatch(/refuse\(\) \{ echo "CHECKPOINT REFUSED: \$1 Nothing was changed\."; exit "\$\{2:-1\}"; \}/);
  });
});
