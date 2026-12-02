// ============================================================================
// The scripts-only package exemption in scripts/deploy/workflow-deploy.sh
// (Evoni, PR-1 authorization).
//
// The Deploy workflow's plan and migrate phases refuse any range that touches
// a package file, because the workflow never runs `npm ci`. That refusal was a
// plain path diff, so it also fired for a package.json whose only difference
// is its "scripts" block -- which cannot need an install, and which production
// never reads at all (pm2 starts src/server.js with node; the migrate phase
// calls sequelize-cli directly; no deploy script runs npm).
//
// `scripts_only_package_change` is the narrow, fail-closed exemption. These
// tests exercise its BEHAVIOUR by extracting the function from the shell
// script and sourcing it into a harness, against throwaway git repositories.
// Nothing here touches a host, AWS, a database or the real deploy path.
//
// workflow-deploy.sh ends with `"phase_$PHASE"`, so it cannot be sourced
// whole; the sentinel comments around the helper are what the extraction
// keys on, and a test below fails loudly if they are ever removed.
// ============================================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'deploy', 'workflow-deploy.sh');
const TEXT = fs.readFileSync(SCRIPT, 'utf8');

const OPEN = '# >>> scripts-only package exemption (do not remove these sentinels: tested) >>>';
const CLOSE = '# <<< scripts-only package exemption <<<';

/** The helper's own text, between the sentinels. */
function helperText() {
  const a = TEXT.indexOf(OPEN);
  const b = TEXT.indexOf(CLOSE);
  if (a < 0 || b < 0 || b < a) {
    throw new Error('the scripts-only exemption sentinels are missing from workflow-deploy.sh');
  }
  return TEXT.slice(a, b + CLOSE.length);
}

/** Runs a bash snippet with the helper in scope. Returns { status, stdout }. */
function bash(snippet, { cwd, env } = {}) {
  const file = path.join(tmpRoot, `snippet-${snippetSeq++}.sh`);
  fs.writeFileSync(file, `set -uo pipefail\n${helperText()}\n${snippet}\n`);
  try {
    const stdout = execFileSync('bash', [file], {
      cwd: cwd || ROOT,
      env: { ...process.env, ...(env || {}) },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout };
  } catch (err) {
    return { status: err.status === undefined ? 1 : err.status, stdout: String(err.stdout || '') };
  }
}

let tmpRoot;
let snippetSeq = 0;

beforeAll(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-pkg-exempt-'));
});

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// A throwaway repository: one baseline commit, then one mutated commit.
// ---------------------------------------------------------------------------
const BASE_PKG = {
  name: 'app',
  version: '1.0.0',
  engines: { node: '20' },
  scripts: {
    prepare: 'git config core.hooksPath .githooks',
    test: 'jest',
    a: 'x',
  },
  dependencies: { express: '^5.0.0' },
  devDependencies: { jest: '^29.7.0' },
};

const git = (repo, args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** A repo whose HEAD is the baseline. Returns { repo, base }. */
function makeRepo() {
  const repo = fs.mkdtempSync(path.join(tmpRoot, 'repo-'));
  git(repo, ['init', '-q', '.']);
  git(repo, ['config', 'user.email', 'test@example.invalid']);
  git(repo, ['config', 'user.name', 'test']);
  git(repo, ['config', 'commit.gpgsign', 'false']);
  writeBase(repo);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-qm', 'base']);
  return { repo, base: git(repo, ['rev-parse', 'HEAD']).trim() };
}

function writeBase(repo) {
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify(BASE_PKG));
  fs.writeFileSync(path.join(repo, 'package-lock.json'), 'lock-v1');
  fs.mkdirSync(path.join(repo, 'frontend'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'frontend', 'package.json'), JSON.stringify({ name: 'fe' }));
}

/**
 * Applies `mutate` to a fresh baseline tree, commits it, and runs the helper
 * with the given changed-file list. Returns the helper's exit status:
 * 0 = exemption allowed (the phase continues), 1 = refused (the phase dies).
 */
function run(mutate, changed) {
  const { repo, base } = makeRepo();
  writeBase(repo);
  mutate(repo);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-qm', 'target', '--allow-empty']);
  const target = git(repo, ['rev-parse', 'HEAD']).trim();
  const list = Array.isArray(changed) ? changed.join('\n') : changed;
  const res = bash(
    `scripts_only_package_change "$BASE" "$CHANGED"; echo "RC=$?"`,
    { cwd: repo, env: { BASE: base, TARGET: target, CHANGED: list } },
  );
  const m = /RC=(\d+)/.exec(res.stdout);
  if (!m) throw new Error(`the harness printed no RC line: ${res.stdout}`);
  return Number(m[1]);
}

/** Rewrites package.json through a mutator on the parsed object. */
const pkg = (fn) => (repo) => {
  const p = path.join(repo, 'package.json');
  const o = JSON.parse(fs.readFileSync(p, 'utf8'));
  fn(o);
  fs.writeFileSync(p, JSON.stringify(o));
};

const ALLOWED = 0;
const REFUSED = 1;

// ---------------------------------------------------------------------------
describe('scripts_only_package_change: allowed', () => {
  test('the two migration test scripts added by #3997 -- the change this exemption exists for', () => {
    expect(run(pkg((o) => {
      o.scripts['test:migrations:setup'] = 'node scripts/provision-migration-test-db.js';
      o.scripts['test:migrations'] = 'cross-env NODE_ENV=test jest --selectProjects migrations --runInBand';
    }), 'package.json')).toBe(ALLOWED);
  });

  test('a non-lifecycle script value changed', () => {
    expect(run(pkg((o) => { o.scripts.a = 'y'; }), 'package.json')).toBe(ALLOWED);
  });

  test('a non-lifecycle script removed', () => {
    expect(run(pkg((o) => { delete o.scripts.a; }), 'package.json')).toBe(ALLOWED);
  });

  // Evoni, PR-1: cosmetic object-key reordering is permitted while values are
  // unchanged. The comparison sorts keys at every depth, so a reorder cannot
  // be mistaken for a change -- and cannot hide one (see the refused case
  // 'reordered AND a dependency changed').
  test('pure key reordering outside scripts, values unchanged', () => {
    expect(run(pkg((o) => {
      const d = o.dependencies; delete o.dependencies; o.dependencies = d;
      const n = o.name; delete o.name; o.name = n;
      o.scripts.a = 'y';
    }), 'package.json')).toBe(ALLOWED);
  });

  test('scripts key order changed only', () => {
    expect(run(pkg((o) => {
      const s = o.scripts;
      o.scripts = { a: s.a, test: s.test, prepare: s.prepare };
    }), 'package.json')).toBe(ALLOWED);
  });
});

describe('scripts_only_package_change: refused -- dependency-bearing fields', () => {
  test('dependencies changed', () => {
    expect(run(pkg((o) => { o.dependencies.express = '^5.1.0'; }), 'package.json')).toBe(REFUSED);
  });

  test('dependency added', () => {
    expect(run(pkg((o) => { o.dependencies.lodash = '^4'; }), 'package.json')).toBe(REFUSED);
  });

  test('devDependencies changed', () => {
    expect(run(pkg((o) => { o.devDependencies.jest = '^30'; }), 'package.json')).toBe(REFUSED);
  });

  // Deny-by-default: these three fields are not in this package.json today and
  // are named nowhere in the helper. They are refused because the helper
  // deletes "scripts" and compares the whole remainder, so a field npm
  // invents later is covered without an edit here.
  test('overrides added', () => {
    expect(run(pkg((o) => { o.overrides = { a: '1' }; }), 'package.json')).toBe(REFUSED);
  });

  test('workspaces added', () => {
    expect(run(pkg((o) => { o.workspaces = ['p/*']; }), 'package.json')).toBe(REFUSED);
  });

  test('packageManager added', () => {
    expect(run(pkg((o) => { o.packageManager = 'npm@10'; }), 'package.json')).toBe(REFUSED);
  });

  test('engines changed', () => {
    expect(run(pkg((o) => { o.engines.node = '22'; }), 'package.json')).toBe(REFUSED);
  });

  test('version bumped -- any non-scripts field at all', () => {
    expect(run(pkg((o) => { o.version = '1.0.1'; }), 'package.json')).toBe(REFUSED);
  });

  test('reordered AND a dependency changed -- sorting never hides a real change', () => {
    expect(run(pkg((o) => {
      const d = o.dependencies; delete o.dependencies; o.dependencies = d;
      o.dependencies.express = '^6.0.0';
    }), 'package.json')).toBe(REFUSED);
  });
});

describe('scripts_only_package_change: refused -- install and pack lifecycle hooks', () => {
  // This repository really does have a `prepare` hook, so this is not
  // hypothetical. Refusing lifecycle changes is what keeps the exemption
  // sound even if the box ever starts running npm install.
  test('prepare changed', () => {
    expect(run(pkg((o) => { o.scripts.prepare = 'echo hi'; }), 'package.json')).toBe(REFUSED);
  });

  test('prepare removed', () => {
    expect(run(pkg((o) => { delete o.scripts.prepare; }), 'package.json')).toBe(REFUSED);
  });

  test('postinstall added', () => {
    expect(run(pkg((o) => { o.scripts.postinstall = 'node p.js'; }), 'package.json')).toBe(REFUSED);
  });

  test('every install/pack hook the helper names is refused when added', () => {
    const named = /^PKG_LIFECYCLE_KEYS=\((.+)\)$/m.exec(helperText());
    expect(named).not.toBeNull();
    const keys = named[1].trim().split(/\s+/);
    // The list is the guarantee, so it is pinned rather than merely non-empty.
    expect(keys).toEqual([
      'preinstall', 'install', 'postinstall', 'prepublish', 'preprepare',
      'prepare', 'postprepare', 'prepack', 'postpack', 'prepublishOnly',
    ]);
    for (const k of keys) {
      if (k === 'prepare') continue; // already present in the baseline; covered above
      expect(run(pkg((o) => { o.scripts[k] = 'node hook.js'; }), 'package.json')).toBe(REFUSED);
    }
  });
});

describe('scripts_only_package_change: refused -- the changed-file list', () => {
  test('a lockfile alongside package.json', () => {
    expect(run((repo) => {
      pkg((o) => { o.scripts.a = 'y'; })(repo);
      fs.writeFileSync(path.join(repo, 'package-lock.json'), 'lock-v2');
    }, ['package-lock.json', 'package.json'])).toBe(REFUSED);
  });

  test('a lockfile alone', () => {
    expect(run((repo) => {
      fs.writeFileSync(path.join(repo, 'package-lock.json'), 'lock-v2');
    }, 'package-lock.json')).toBe(REFUSED);
  });

  test('frontend/package.json alongside package.json', () => {
    expect(run((repo) => {
      pkg((o) => { o.scripts.a = 'y'; })(repo);
      fs.writeFileSync(path.join(repo, 'frontend', 'package.json'), JSON.stringify({ name: 'fe2' }));
    }, ['frontend/package.json', 'package.json'])).toBe(REFUSED);
  });

  test('frontend/package.json alone', () => {
    expect(run((repo) => {
      fs.writeFileSync(path.join(repo, 'frontend', 'package.json'), JSON.stringify({ name: 'fe2' }));
    }, 'frontend/package.json')).toBe(REFUSED);
  });

  test('frontend/package-lock.json alone', () => {
    expect(run((repo) => {
      fs.writeFileSync(path.join(repo, 'frontend', 'package-lock.json'), 'fe-lock');
    }, 'frontend/package-lock.json')).toBe(REFUSED);
  });

  test('an empty changed-file list', () => {
    expect(run(pkg((o) => { o.scripts.a = 'y'; }), '')).toBe(REFUSED);
  });
});

describe('scripts_only_package_change: refused -- malformed content', () => {
  test('package.json is not JSON at the target', () => {
    expect(run((repo) => {
      fs.writeFileSync(path.join(repo, 'package.json'), '{not json');
    }, 'package.json')).toBe(REFUSED);
  });

  test('package.json is an array at the target', () => {
    expect(run((repo) => {
      fs.writeFileSync(path.join(repo, 'package.json'), '[]');
    }, 'package.json')).toBe(REFUSED);
  });

  test('scripts is not an object', () => {
    expect(run(pkg((o) => { o.scripts = 'nope'; }), 'package.json')).toBe(REFUSED);
  });

  test('a script value is not a string', () => {
    expect(run(pkg((o) => { o.scripts.a = { b: 1 }; }), 'package.json')).toBe(REFUSED);
  });
});

describe('scripts_only_package_change: refused -- missing prerequisites (fails closed)', () => {
  test('an empty baseline SHA', () => {
    const { repo, base } = makeRepo();
    const res = bash('scripts_only_package_change "" "package.json"; echo "RC=$?"', {
      cwd: repo, env: { TARGET: base },
    });
    expect(res.stdout).toContain('RC=1');
  });

  test('an unset TARGET', () => {
    const { repo, base } = makeRepo();
    const res = bash('unset TARGET\nscripts_only_package_change "$BASE" "package.json"; echo "RC=$?"', {
      cwd: repo, env: { BASE: base },
    });
    expect(res.stdout).toContain('RC=1');
  });

  test('a baseline SHA that is not in the repository', () => {
    const { repo, base } = makeRepo();
    const res = bash('scripts_only_package_change "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef" "package.json"; echo "RC=$?"', {
      cwd: repo, env: { TARGET: base },
    });
    expect(res.stdout).toContain('RC=1');
  });

  test('node is unavailable', () => {
    const { repo, base } = makeRepo();
    // git is kept on PATH so the failure is attributable to node alone.
    const res = bash(
      'PATH="$(dirname "$(command -v git)")"\n'
      + 'scripts_only_package_change "$BASE" "package.json"; echo "RC=$?"',
      { cwd: repo, env: { BASE: base, TARGET: base } },
    );
    expect(res.stdout).toContain('RC=1');
  });
});

// ---------------------------------------------------------------------------
describe('scripts_only_package_change leaves no temporary file behind', () => {
  const countTmp = (dir) => fs.readdirSync(dir).length;

  test('on an allowed comparison', () => {
    const { repo, base } = makeRepo();
    pkg((o) => { o.scripts.a = 'y'; })(repo);
    execFileSync('git', ['add', '-A'], { cwd: repo });
    execFileSync('git', ['commit', '-qm', 't'], { cwd: repo });
    const target = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    const own = fs.mkdtempSync(path.join(tmpRoot, 'tmpdir-ok-'));
    const res = bash('scripts_only_package_change "$BASE" "package.json"; echo "RC=$?"', {
      cwd: repo, env: { BASE: base, TARGET: target, TMPDIR: own },
    });
    expect(res.stdout).toContain('RC=0');
    expect(countTmp(own)).toBe(0);
  });

  test('on a refused comparison', () => {
    const { repo, base } = makeRepo();
    pkg((o) => { o.dependencies.express = '^9'; })(repo);
    execFileSync('git', ['add', '-A'], { cwd: repo });
    execFileSync('git', ['commit', '-qm', 't'], { cwd: repo });
    const target = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    const own = fs.mkdtempSync(path.join(tmpRoot, 'tmpdir-no-'));
    const res = bash('scripts_only_package_change "$BASE" "package.json"; echo "RC=$?"', {
      cwd: repo, env: { BASE: base, TARGET: target, TMPDIR: own },
    });
    expect(res.stdout).toContain('RC=1');
    expect(countTmp(own)).toBe(0);
  });

  test('when the baseline blob cannot be read (the early-return path)', () => {
    const { repo, base } = makeRepo();
    const own = fs.mkdtempSync(path.join(tmpRoot, 'tmpdir-early-'));
    const res = bash('scripts_only_package_change "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef" "package.json"; echo "RC=$?"', {
      cwd: repo, env: { TARGET: base, TMPDIR: own },
    });
    expect(res.stdout).toContain('RC=1');
    expect(countTmp(own)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The call sites. Both blocks are extracted from the script and run with a
// stubbed helper, so the branch logic itself is tested -- not its text.
// ---------------------------------------------------------------------------
function callSiteBlock(which) {
  const needle = which === 'plan'
    ? 'if [ -n "$packages" ] && scripts_only_package_change "$old" "$packages"; then'
    : 'if [ -n "$packages" ] && scripts_only_package_change "$live" "$packages"; then';
  const lines = TEXT.split('\n');
  const start = lines.findIndex((l) => l.trim() === needle);
  expect(start).toBeGreaterThan(-1);
  const indent = lines[start].match(/^\s*/)[0];
  const end = lines.findIndex((l, i) => i > start && l === `${indent}fi`);
  expect(end).toBeGreaterThan(start);
  return lines.slice(start, end + 1).map((l) => l.slice(indent.length)).join('\n');
}

/** Runs one call-site block with a stubbed helper and a stubbed die. */
function runCallSite(which, { packages, helperRc }) {
  const baseVar = which === 'plan' ? 'old' : 'live';
  const snippet = [
    'die() { echo "DIE:$1"; exit 9; }',
    `scripts_only_package_change() { echo "HELPER:$1:$2"; return ${helperRc}; }`,
    `${baseVar}="BASELINE_SHA"`,
    'TARGET="TARGET_SHA"',
    `packages=${JSON.stringify(packages)}`,
    callSiteBlock(which),
    'echo "CONTINUED"',
  ].join('\n');
  const file = path.join(tmpRoot, `callsite-${snippetSeq++}.sh`);
  fs.writeFileSync(file, `set -uo pipefail\n${snippet}\n`);
  try {
    return { status: 0, stdout: execFileSync('bash', [file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (err) {
    return { status: err.status, stdout: String(err.stdout || '') };
  }
}

describe.each(['plan', 'migrate'])('the %s phase call site', (which) => {
  test('passes the phase\'s own baseline and the changed-file list to the helper', () => {
    const r = runCallSite(which, { packages: 'package.json', helperRc: 0 });
    expect(r.stdout).toContain('HELPER:BASELINE_SHA:package.json');
  });

  test('continues without dying when the helper allows the change', () => {
    const r = runCallSite(which, { packages: 'package.json', helperRc: 0 });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('CONTINUED');
    expect(r.stdout).not.toContain('DIE:');
  });

  test('still dies when the helper refuses -- the exemption cannot be bypassed', () => {
    const r = runCallSite(which, { packages: 'package.json', helperRc: 1 });
    expect(r.status).toBe(9);
    expect(r.stdout).toContain('DIE:package files change');
    expect(r.stdout).not.toContain('CONTINUED');
  });

  test('still dies for a lockfile range when the helper refuses', () => {
    const r = runCallSite(which, { packages: 'package-lock.json\npackage.json', helperRc: 1 });
    expect(r.status).toBe(9);
    expect(r.stdout).toContain('DIE:package files change');
  });

  test('no package file changed: the helper is never called and nothing dies', () => {
    const r = runCallSite(which, { packages: '', helperRc: 1 });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('CONTINUED');
    expect(r.stdout).not.toContain('HELPER:');
    expect(r.stdout).not.toContain('DIE:');
  });
});

describe('the call sites read the baseline the phase actually deployed from', () => {
  test('plan takes its baseline from the box HEAD, migrate from the live tree, both full SHAs', () => {
    expect(TEXT).toMatch(/\n {2}local old\n {2}old="\$\(git rev-parse HEAD\)"\n {2}echo "PLAN_OLD_SHA=\$old"/);
    expect(TEXT).toMatch(/\n {2}live="\$\(git rev-parse HEAD\)"/);
  });

  test('TARGET is a global taken from the script\'s arguments, so the helper reads the deploy target', () => {
    expect(TEXT).toMatch(/^TARGET="\$\{2:-\}"$/m);
  });

  test('there are exactly two package-file checks, so neither phase is left unguarded', () => {
    const sites = TEXT.split('\n').filter((l) => l.includes('package-lock.json') && l.includes('git diff --name-only'));
    expect(sites).toHaveLength(2);
    const calls = TEXT.split('\n').filter((l) => /&& scripts_only_package_change /.test(l));
    expect(calls).toHaveLength(2);
  });
});

describe('the existing refusals are unchanged', () => {
  test('the plan phase message is word for word what it was', () => {
    expect(TEXT).toContain('die "package files change in this range:" $packages \\\n'
      + '      "npm ci is needed, and this workflow does not run it (Evoni\'s ruling for #2837)." \\\n'
      + '      "Nothing was changed. Deploy this range by hand (DEVELOPMENT_WORKFLOW.md §7.1)."');
  });

  test('the migrate phase message is word for word what it was', () => {
    expect(TEXT).toContain('die "package files change between the live tree and $TARGET:" $packages \\\n'
      + '        "The staged release shares the live node_modules, so it cannot migrate this range." \\\n'
      + '        "No migration was run; nothing was changed. Deploy this range by hand (DEVELOPMENT_WORKFLOW.md §7.1)."');
  });
});

describe('no package-install or npm-script execution path was added', () => {
  const deployScripts = fs.readdirSync(path.join(ROOT, 'scripts', 'deploy'))
    .filter((f) => f.endsWith('.sh'))
    .map((f) => path.join(ROOT, 'scripts', 'deploy', f));

  // The invariant is "nothing on the box installs packages, and nothing runs
  // an npm script" -- NOT "npm is never mentioned". The deploy phase does run
  // `npx vite build`, which executes the vite binary already present in the
  // live node_modules; it installs nothing and reads no "scripts" entry. That
  // line predates PR-1 and is pinned below so it cannot quietly become an
  // install.
  // Comments dropped and double-quoted string literals blanked, so the words
  // inside a message can never be mistaken for a command. What is left is the
  // part of each line the shell would execute.
  const code = (file) => fs.readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .map((l) => l.replace(/"(?:[^"\\]|\\.)*"/g, '""'));

  test('no deploy shell script installs packages or runs an npm script', () => {
    const installers = /(^|[^-\w])(npm\s+(ci|install|i|run|exec)|yarn|pnpm)(\s|$)/;
    for (const file of deployScripts) {
      const offending = code(file).filter((l) => installers.test(l));
      expect({ file: path.basename(file), offending }).toEqual({ file: path.basename(file), offending: [] });
    }
  });

  test('the only npx on the box is the pre-existing frontend build', () => {
    const uses = [];
    for (const file of deployScripts) {
      for (const l of code(file)) {
        if (/(^|[^-\w])npx\s/.test(l)) uses.push({ file: path.basename(file), line: l.trim() });
      }
    }
    expect(uses).toHaveLength(1);
    expect(uses[0].file).toBe('workflow-deploy.sh');
    expect(uses[0].line).toContain('npx vite build');
    expect(uses[0].line).not.toMatch(/npm|yarn|pnpm|install/);
  });

  test('the box still starts the API with node, not through an npm script', () => {
    const eco = fs.readFileSync(path.join(ROOT, 'ecosystem.config.js'), 'utf8');
    expect(eco).toMatch(/script:\s*'[^']*src\/server\.js'/);
    expect(eco).toMatch(/interpreter:\s*'node'/);
    expect(eco).not.toMatch(/script:\s*'npm'/);
  });
});

describe('what PR-1 must not have disturbed', () => {
  test('both migration test commands are still in package.json', () => {
    const p = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    expect(p.scripts['test:migrations:setup']).toBe('node scripts/provision-migration-test-db.js');
    expect(p.scripts['test:migrations']).toBe('cross-env NODE_ENV=test jest --selectProjects migrations --runInBand');
  });

  test('CI still provisions the disposable migrations database', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'validate.yml'), 'utf8');
    expect(wf).toContain('run: npm run test:migrations:setup');
  });

  test('the migrations Jest project still exists and is still isolated', () => {
    const cfg = require(path.join(ROOT, 'jest.config.js'));
    const names = cfg.projects.map((p) => p.displayName || p.name);
    expect(names).toContain('migrations');
    const helper = fs.readFileSync(path.join(ROOT, 'tests', 'helpers', 'migrationDatabase.js'), 'utf8');
    expect(helper).toContain('assertDisposableTarget');
    expect(helper).toContain('tableSetGuard');
  });

  test('the SSM document still delivers exactly this one script to the box', () => {
    const runbook = fs.readFileSync(path.join(ROOT, 'docs', 'runbooks', 'deploy-workflow.md'), 'utf8');
    expect(runbook).toContain('git show {{ sha }}:scripts/deploy/workflow-deploy.sh');
  });

  test('the Deploy workflow still snapshots, waits, then migrates before deploying', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'deploy.yml'), 'utf8');
    const order = [
      'name: Plan (read-only, on the box)',
      "name: Check production is at the release summary's base",
      'name: Snapshot the database',
      'name: Wait for the snapshot to be available',
      'name: Migrate (on the box, from the staged commit, if pending)',
      'name: Deploy (fast-forward and the frontend, on the box)',
      'name: Restart and health check (on the box)',
      'name: Public health check',
    ];
    const at = order.map((s) => wf.indexOf(s));
    expect(at.every((i) => i > -1)).toBe(true);
    expect(at).toEqual([...at].sort((x, y) => x - y));
  });

  test('the deploy step still runs only after migrate succeeded', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'deploy.yml'), 'utf8');
    expect(wf).toContain("if: steps.migrate.outcome == 'success'");
  });
});
