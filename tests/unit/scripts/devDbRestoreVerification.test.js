/**
 * Permanent regression coverage for scripts/dev-db/restore-local-db.sh.
 *
 * TWO KINDS OF ASSERTION, KEPT APART.
 *
 *   EXECUTED. The input contract and the two refusals that fire before any
 *   utility runs -- the live-database guard and the cutover guard -- are
 *   executed for real with bash, with inert stand-ins on PATH. These cases need
 *   no fixture because the script refuses before it reads anything.
 *
 *   STRUCTURAL. Verdicts 3 to 6 are asserted from the source, and are labelled
 *   as such. Reaching them in a test would mean getting past verdict 1's digest
 *   check and verdict 2's archive parse, which is what the standalone recovery
 *   harness does with a full synthetic checkpoint, and what the real disposable
 *   PostgreSQL 16.15 validation did against a server. That evidence is not
 *   reproduced here and is not superseded by this file.
 *
 * THIS SUITE RESTORES NOTHING. It is not a database restoration test, it does
 * not establish that any archive can be restored, and it must not be described
 * as either. No real utility is invoked. The script itself is never delivered to
 * the dev box by the deploy path, and nothing here changes that.
 *
 * Defects this protects against:
 *   - A verification run pointed at the live development database.
 *   - A verification turning into a cutover.
 *   - Verdict 5 passing over zero tables -- the false pass that a real run
 *     produced when the generated counts query had been broken by shell
 *     expansion, reporting "restored tables=0" and PASSED in the same breath.
 *   - A count, constraint or ledger difference being reported but not refused.
 *   - Verdict 6 claiming compatibility when no revision was nominated.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../../..');
const SCRIPT = path.join(ROOT, 'scripts/dev-db/restore-local-db.sh');
const SRC = fs.readFileSync(SCRIPT, 'utf8');
const CODE = SRC.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');

const REQUIRED = [
  'CHECKPOINT_RUN_DIR', 'RESTORE_TARGET', 'LIVE_DATABASE', 'EXPECT_PORT',
  'TARGET_OWNER', 'EXPECT_HOST', 'AUTHORIZATION_REFERENCE', 'MIN_FREE_MIB',
];

let caseNo = 0;
function run(overrides) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `rst-${process.pid}-${caseNo++}-`));
  const stub = path.join(dir, 'stub');
  const pgbin = path.join(dir, 'pgbin');
  fs.mkdirSync(stub);
  fs.mkdirSync(pgbin);
  const runDir = path.join(dir, 'ckpt-run');
  fs.mkdirSync(runDir);
  const log = path.join(dir, 'calls');
  // Inert stand-ins. A case that got further than intended would record a call
  // here, and the assertions below check that none did.
  const inert = (n) => `#!/bin/sh\nprintf '${n} %s\\n' "$*" >> "${log}"\nexit 0\n`;
  for (const n of ['sudo', 'df', 'createdb', 'sync', 'stat']) {
    fs.writeFileSync(path.join(stub, n), inert(n), { mode: 0o755 });
  }
  for (const n of ['psql', 'pg_dump', 'pg_dumpall']) {
    fs.writeFileSync(path.join(pgbin, n), inert(n), { mode: 0o755 });
  }

  const env = {
    PATH: `${stub}:/usr/bin:/bin`,
    HOME: dir,
    PGBIN: pgbin,
    PG_MAJOR: '16',
    CHECKPOINT_RUN_DIR: runDir,
    RESTORE_TARGET: 'devdb_restore_check',
    LIVE_DATABASE: 'devdb',
    EXPECT_PORT: '5599',
    TARGET_OWNER: 'devowner',
    EXPECT_HOST: '/var/run/postgresql',
    AUTHORIZATION_REFERENCE: 'owner authorization, this session',
    MIN_FREE_MIB: '1024',
  };
  for (const [k, v] of Object.entries(overrides)) {
    if (v === null) delete env[k]; else env[k] = v;
  }
  const r = spawnSync('bash', [SCRIPT], { env, encoding: 'utf8', timeout: 30000 });
  return {
    status: r.status,
    out: `${r.stdout || ''}${r.stderr || ''}`,
    calls: fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [],
  };
}

describe('restore-local-db.sh: required inputs (EXECUTED)', () => {
  test.each(REQUIRED.map((v) => [v]))('%s is required, and its absence refuses', (variable) => {
    const r = run({ [variable]: null });
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/RESTORE REFUSED/);
    expect(r.out).toContain(variable);
    expect(r.out).toMatch(/Nothing was changed\./);
  });

  test('no utility ran in any of those refusals', () => {
    const r = run({ RESTORE_TARGET: null });
    expect(r.calls).toEqual([]);
  });

  test('MIN_FREE_MIB carries no default in the source', () => {
    expect(SRC).toMatch(/\$\{MIN_FREE_MIB:\?/);
    expect(CODE).not.toMatch(/MIN_FREE_MIB:-/);
  });

  test('the authorization reference is required, not inferred', () => {
    // A verification target is nominated by the owner; the script does not
    // choose one and does not proceed without the reference.
    expect(SRC).toMatch(/AUTHORIZATION_REFERENCE:\?/);
  });
});

describe('restore-local-db.sh: the live database is never the target (EXECUTED)', () => {
  test('RESTORE_TARGET equal to LIVE_DATABASE refuses with exit 2', () => {
    // TARGET_SUFFIX is checked first, so a name without it refuses for that
    // reason instead. Both names carry the suffix here so the live-name guard is
    // the one under test.
    const r = run({ RESTORE_TARGET: 'devdb_recovery_verify', LIVE_DATABASE: 'devdb_recovery_verify' });
    expect(r.status).toBe(2);
    expect(r.out).toMatch(/RESTORE_TARGET is the live development database/);
    expect(r.out).toMatch(/Nothing was changed\./);
    expect(r.calls).toEqual([]);
  });

  test('a target without the required suffix is refused first', () => {
    const r = run({ RESTORE_TARGET: 'devdb' });
    expect(r.status).toBe(2);
    expect(r.out).toMatch(/must end with _recovery_verify/);
    expect(r.calls).toEqual([]);
  });

  test.each([['postgres'], ['template0'], ['template1']])(
    'the system database %s is refused as a target',
    (name) => {
      const r = run({ RESTORE_TARGET: name });
      expect(r.status).toBe(2);
      expect(r.calls).toEqual([]);
    },
  );

  test('the live database name is carried through to the summary', () => {
    expect(SRC).toMatch(/live database that stays untouched=/);
    expect(SRC).toMatch(/was not read for/);
  });
});

describe('restore-local-db.sh: a verification is never a cutover (EXECUTED)', () => {
  test.each([['CUTOVER'], ['PROMOTE'], ['REPLACE_LIVE']])(
    '%s being set refuses the run before anything is touched',
    (variable) => {
      const r = run({ [variable]: '1' });
      expect(r.status).not.toBe(0);
      expect(r.out).toMatch(/REFUSED/);
      expect(r.calls).toEqual([]);
    },
  );

  test('the script contains no promotion, rename or replacement path', () => {
    expect(CODE).not.toMatch(/ALTER DATABASE .* RENAME/i);
    expect(CODE).not.toMatch(/\bdropdb\b/);
    expect(CODE).not.toMatch(/DROP DATABASE/i);
  });
});

describe('restore-local-db.sh: verdict 5 fails closed (STRUCTURAL)', () => {
  test('a comparison over zero tables is refused, not passed', () => {
    // The real failure: "restored tables=0" printed, and PASSED on the same run.
    expect(CODE).toMatch(/\[ "\$RESTORED_TABLES" -gt 0 \] \|\| refuse/);
    expect(CODE).toMatch(/verdict 5 cannot be established/);
  });

  test('a checkpoint with no recorded counts is refused', () => {
    expect(CODE).toMatch(/\[ -s "\$CP_CNT" \] \|\| refuse/);
    expect(CODE).toMatch(/nothing can be compared/);
  });

  test('a different number of tables is refused', () => {
    expect(CODE).toMatch(/\[ "\$RESTORED_TABLES" = "\$CP_TABLES" \] \|\| refuse/);
  });

  test('any per-table count difference is refused, not merely printed', () => {
    const block = CODE.slice(CODE.indexOf('COUNT_DIFF='), CODE.indexOf('R_CON='));
    expect(block).toMatch(/if \[ -n "\$COUNT_DIFF" \]; then/);
    expect(block).toMatch(/refuse "the restored row counts are not the counts the checkpoint recorded\."/);
  });

  test('constraint differences and NOT VALID constraints are refused', () => {
    expect(CODE).toMatch(/\[ "\$CON_DIFF_LINES" = "0" \] \|\| refuse/);
    expect(CODE).toMatch(/\[ "\$NOT_VALID" = "0" \] \|\| refuse/);
  });

  test('the verdict states its own limit: equal counts are not identical data', () => {
    expect(SRC).toMatch(/NOT PROOF OF IDENTICAL DATA/);
  });

  test('grep -c is read safely, so no-match cannot become an empty comparison', () => {
    // grep -c prints 0 and exits 1 on no match; `|| echo 0` would print twice
    // and the arithmetic comparison would then fail for the wrong reason.
    expect(CODE).toMatch(/RESTORED_TABLES="\$\{RESTORED_TABLES:-0\}"/);
    expect(CODE).toMatch(/CP_TABLES:-0/);
  });
});

describe('restore-local-db.sh: the other verdicts (STRUCTURAL)', () => {
  test('verdict 1 checks provenance and that the checkpoint is unmodified', () => {
    expect(SRC).toMatch(/VERDICT 1 \(backup creation and provenance\)/);
  });

  test('verdict 2 is archive integrity only, and says so', () => {
    expect(SRC).toMatch(/VERDICT 2 \(archive integrity\)/);
    expect(SRC).toMatch(/the archive parses and its table of contents is unchanged/);
  });

  test('a failed restoration reports FAILED and exits non-zero', () => {
    const block = CODE.slice(CODE.indexOf('RESTORE_RC'), CODE.indexOf('VERDICT 4'));
    expect(block).toMatch(/VERDICT 3 \(restoration\): FAILED/);
    expect(block).toMatch(/exit 1/);
  });

  test('a ledger mismatch is reported as MISMATCH, not smoothed over', () => {
    expect(SRC).toMatch(/VERDICT 4: MISMATCH/);
  });

  test('verdict 6 reports NOT ESTABLISHED when no revision is nominated', () => {
    expect(SRC).toMatch(/VERDICT 6: NOT ESTABLISHED/);
    expect(SRC).toMatch(/REVISION_MIGRATIONS_FILE/);
  });

  test('a restored database ahead of the revision is refused', () => {
    expect(SRC).toMatch(/VERDICT 6: the restored database is AHEAD of the nominated revision/);
  });

  test('all six verdicts are numbered and present', () => {
    for (let i = 1; i <= 6; i += 1) {
      expect(SRC).toContain(`verdict ${i} of 6`);
    }
  });
});

describe('restore-local-db.sh: the refusal contract', () => {
  test('the contract and exit codes are intact', () => {
    expect(SRC).toMatch(/refuse\(\) \{ echo "RESTORE REFUSED: \$1 Nothing was changed\."; exit "\$\{2:-1\}"; \}/);
  });

  test('every utility invocation carries the explicit connection array', () => {
    const utilityLines = CODE.split('\n').filter(
      (l) => /\$PGBIN\/(psql|pg_dump|pg_dumpall)/.test(l) && !/-x \$PGBIN/.test(l),
    );
    expect(utilityLines.length).toBeGreaterThan(0);
    for (const line of utilityLines) expect(line).toContain('${CONN[@]}');
  });
});

// ---------------------------------------------------------------------------
// Retired migration names, and verification-database isolation.
//
// Verdict 6 requires every applied migration to be a file of the nominated
// revision. The dev ledger holds 419 entries, nine of which are in no
// selectable commit, so a correct 410-name revision list would have been
// reported as "AHEAD of the nominated revision" and refused. The preflight has
// always set the same nine aside; the restore script now does too.
//
// Behavioural proof of verdict 6 over a full 419-entry ledger needs the
// standalone synthetic-checkpoint harness, which is not reproduced here: in
// this file the classification is STRUCTURAL, as verdicts 3 to 6 already are.
// ---------------------------------------------------------------------------
const PREFLIGHT = fs.readFileSync(path.join(ROOT, 'scripts/dev-db/preflight-dev-deploy.sh'), 'utf8');

/** The exact names inside a RETIRED_APPLIED=( ... ) block. */
function retiredNames(source) {
  const open = source.indexOf('RETIRED_APPLIED=(');
  if (open === -1) return null;
  const close = source.indexOf('\n)', open);
  return source
    .slice(open, close)
    .split('\n')
    .slice(1)
    .map((l) => l.trim().replace(/^"|",?$|"$/g, ''))
    .filter((l) => l.length > 0);
}

describe('restore-local-db.sh: the nine retired names (EXECUTED comparison)', () => {
  test('its list is exactly the preflight list, in the same order', () => {
    const mine = retiredNames(SRC);
    const theirs = retiredNames(PREFLIGHT);
    expect(theirs).toHaveLength(9);
    expect(mine).toEqual(theirs);
  });

  test('every name is a concrete .js filename, not a pattern', () => {
    for (const n of retiredNames(SRC)) {
      expect(n).toMatch(/^\d{14}-[a-z0-9-]+\.js$/);
      expect(n).not.toMatch(/[*?[\]]/);
    }
  });

  test('the list is code, not only a comment', () => {
    expect(CODE).toContain('RETIRED_APPLIED=(');
  });
});

describe('restore-local-db.sh: verdict 6 sets retired names aside (STRUCTURAL)', () => {
  const v6 = CODE.slice(CODE.indexOf('REVISION_MIGRATIONS_FILE:-'));

  test('it matches whole names exactly, with no pattern matching', () => {
    expect(v6).toContain('grep -qxF "$name"');
    expect(v6).toMatch(/printf '%s\\n' "\$\{RETIRED_APPLIED\[@\]\}" \| grep -qxF "\$name"/);
  });

  test('retired names are counted and reported apart from missing ones', () => {
    expect(v6).toContain('RETIRED_SEEN=$((RETIRED_SEEN + 1))');
    expect(v6).toContain('set aside as retired');
    expect(v6).toContain('applied migrations absent from the nominated revision');
  });

  test('an applied name that is neither current nor retired is still a refusal', () => {
    expect(v6).toContain('MISSING=$((MISSING + 1))');
    expect(v6).toMatch(/if \[ "\$MISSING" -gt 0 \]; then/);
    expect(v6).toContain('AHEAD of the nominated revision');
    expect(v6.slice(v6.indexOf('AHEAD of the nominated revision'))).toContain('exit 1');
  });

  test('nothing is added to the nominated revision list', () => {
    // A retired name must never be presented as a file of the revision.
    expect(CODE).not.toMatch(/>>\s*"?\$\{?REVISION_MIGRATIONS_FILE/);
  });

  test('verdict 6 is still NOT ESTABLISHED without a nominated revision', () => {
    expect(CODE).toContain('VERDICT 6: NOT ESTABLISHED');
  });
});

describe('restore-local-db.sh: the verification database is isolated (STRUCTURAL)', () => {
  test('CONNECT is revoked from PUBLIC', () => {
    expect(CODE).toContain('REVOKE CONNECT ON DATABASE');
    expect(CODE).toContain('FROM PUBLIC');
  });

  test('the revoke happens BEFORE any data is restored, and refuses if it cannot', () => {
    const revoke = CODE.indexOf('REVOKE CONNECT ON DATABASE');
    const restore = CODE.indexOf('--single-transaction');
    expect(revoke).toBeGreaterThan(-1);
    expect(restore).toBeGreaterThan(revoke);
    expect(CODE).toContain('CONNECT could not be revoked from PUBLIC');
  });

  test('restored objects keep their own owners and privileges', () => {
    // Database ownership is deliberately different; object ownership is not.
    expect(CODE).not.toContain('--no-owner');
    expect(CODE).not.toContain('--no-acl');
  });
});

describe('restore-local-db.sh: an ordinary role may not own the copy (EXECUTED)', () => {
  // A database's owner always keeps CONNECT, so revoking PUBLIC cannot shut out
  // an owner. These cases reach the check by answering the script's reads with
  // a stand-in psql; no server is contacted and nothing is created.
  let n = 0;
  function runAnswering(rolsuper, overrides = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `rst-own-${process.pid}-${n++}-`));
    const stub = path.join(dir, 'stub');
    const pgbin = path.join(dir, 'pgbin');
    fs.mkdirSync(stub); fs.mkdirSync(pgbin);
    const runDir = path.join(dir, 'ckpt-run'); fs.mkdirSync(runDir);
    const log = path.join(dir, 'calls');
    // sudo -u <user> -H <cmd...> : drop the two options and run the command.
    fs.writeFileSync(path.join(stub, 'sudo'),
      '#!/bin/sh\nwhile [ "$1" = "-u" ] || [ "$1" = "-H" ]; do [ "$1" = "-u" ] && shift 2 || shift; done\nexec "$@"\n',
      { mode: 0o755 });
    fs.writeFileSync(path.join(pgbin, 'psql'),
      `#!/bin/sh\nq="$*"\ncase "$q" in\n  *rolsuper*) echo '${rolsuper}' ;;\n  *current_setting*port*) echo 5599 ;;\n  *inet_server_addr*) echo unix ;;\n  *pg_database*) echo 0 ;;\n  *) : ;;\nesac\nexit 0\n`,
      { mode: 0o755 });
    for (const c of ['createdb', 'pg_restore']) {
      fs.writeFileSync(path.join(pgbin, c), `#!/bin/sh\nprintf '${c} %s\\n' "$*" >> "${log}"\nexit 0\n`, { mode: 0o755 });
    }
    for (const c of ['df', 'sync', 'stat']) {
      fs.writeFileSync(path.join(stub, c), `#!/bin/sh\nprintf '${c} %s\\n' "$*" >> "${log}"\nexit 0\n`, { mode: 0o755 });
    }
    const env = {
      PATH: `${stub}:/usr/bin:/bin`, HOME: dir, PGBIN: pgbin, PG_MAJOR: '16',
      CHECKPOINT_RUN_DIR: runDir, RESTORE_TARGET: 'devdb_recovery_verify',
      LIVE_DATABASE: 'devdb', EXPECT_PORT: '5599', TARGET_OWNER: 'devowner',
      EXPECT_HOST: '/var/run/postgresql',
      AUTHORIZATION_REFERENCE: 'owner authorization, this session', MIN_FREE_MIB: '1024',
      ...overrides,
    };
    const r = spawnSync('bash', [SCRIPT], { env, encoding: 'utf8', timeout: 30000 });
    return {
      status: r.status,
      out: `${r.stdout || ''}${r.stderr || ''}`,
      calls: fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [],
    };
  }

  test('a non-superuser owner is refused, and nothing is created', () => {
    const r = runAnswering('f');
    expect(r.out).toContain('always keeps CONNECT');
    expect(r.out).toContain('Nothing was');
    expect(r.calls.filter((c) => c.startsWith('createdb'))).toEqual([]);
    expect(r.calls.filter((c) => c.startsWith('pg_restore'))).toEqual([]);
    expect(r.status).not.toBe(0);
  });

  test('an owner that does not exist as a role is refused', () => {
    const r = runAnswering('');
    expect(r.out).toContain('does not exist as a role');
    expect(r.calls.filter((c) => c.startsWith('createdb'))).toEqual([]);
  });

  test('a superuser owner passes the check and stops later, on the checkpoint', () => {
    const r = runAnswering('t');
    expect(r.out).not.toContain('always keeps CONNECT');
    expect(r.out).toMatch(/checkpoint is incomplete|manifest/i);
    expect(r.calls.filter((c) => c.startsWith('pg_restore'))).toEqual([]);
  });
});
