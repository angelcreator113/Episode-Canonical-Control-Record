/**
 * Deploy to Development: a chosen commit, and a preflight before anything is
 * touched (Evoni, 2026-11-13).
 *
 *   1. scripts/dev-db/select-deploy-commit.sh, run for real in a scratch git
 *      repository with a stand-in gh: which commit a run installs, and which
 *      selections are refused.
 *   2. scripts/dev-db/preflight-dev-deploy.sh, run for real with stand-in df
 *      and psql: free disk, memory, and a database that is ahead of the commit.
 *      It changes nothing.
 *   3. deploy-dev-box.sh, run for real with a stand-in sudo: a refused
 *      preflight stops nothing.
 *   4. install-dev-app.sh: the disk guard comes before anything is removed, and
 *      the rollback tree is kept until the swap.
 *   5. .github/workflows/deploy-dev.yml, parsed: the same instance, role,
 *      environment and bucket prefix; the input is read in one place only.
 *
 * No database, no network, no root, no AWS.
 */
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const path = require('path');
const yaml = require('js-yaml');
const { spawnSync } = require('child_process');

const UID = process.getuid();
const GID = process.getgid();       // the privileged group, as getegid() reports it
const APP_UID = UID + 4242;         // the application user, distinct from the privileged one
const APP_GID = GID + 4242;         // and its group, likewise distinct
const APP_SUPP_GID = GID + 4343;    // a supplementary group of the application user
// A group that is neither the privileged group nor any application group. It
// exists so the PRIVILEGED-RECORD-group decision can be reached: the record
// directory must satisfy the directory predicates first, and those refuse any
// application group -- including the privileged group itself once a case puts
// it into the application's set. Explicitly enumerated per path below; it is
// never a default, and it changes no ownership operation.
const NON_APP_GID = GID + 5454;

/**
 * The stat double. It answers for paths the fixture lists and ONLY those: a
 * path inside the fixture root that is not listed fails loudly, and a path
 * outside it is answered by the real stat, so path, symlink, existence and
 * containment conditions keep using the real filesystem. The predicate it
 * feeds is untouched -- what is modelled is the filesystem, not the verdict.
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

/**
 * The `id` double. It answers the four lookups the ownership policy makes:
 * the application user's uid, primary gid and full group list, and the
 * privileged user's own uid and gid. Each application answer can be
 * suppressed or corrupted through the environment, so a RESOLUTION FAILURE
 * is a condition a case can model -- which is the whole point, since a
 * failed lookup used to make the exclusions inert.
 *
 * `id -u` reports 0 because the installer requires root; `id -g` reports
 * this process's real group, so a numeric chown to it is a no-op the test
 * process is permitted to make. The double never performs or fakes an
 * ownership CHANGE: chown and chmod are the real commands throughout.
 */
const idDouble = (dir) => bin(dir, 'id', `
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
    echo 0`);


/**
 * A minimal ustar writer. The harness builds GENUINE gzip archives -- the old
 * fixture was the string 'not-really-a-tarball', which every installer run
 * silently took down the fail-open branch -- and it builds them byte by byte
 * because that is the only way to produce a symlink, a hard link, a device
 * node, a duplicate path or a control-character name to order.
 *
 * `type`: '0' regular, '5' directory, '2' symlink, '1' hard link, '3' char
 * device, '4' block device, '6' fifo.
 */
const tarBytes = (members) => Buffer.concat(members.flatMap(({ name, body = '', type = '0', link = '', mode = 0o644 }) => {
  const h = Buffer.alloc(512);
  const put = (off, len, str) => h.write(String(str).slice(0, len - 1), off, 'binary');
  const oct = (off, len, n) => h.write(n.toString(8).padStart(len - 1, '0'), off, 'binary');
  put(0, 100, name);
  oct(100, 8, mode);
  oct(108, 8, 0);
  oct(116, 8, 0);
  oct(124, 12, Buffer.byteLength(body, 'binary'));
  oct(136, 12, 0);
  h.write('        ', 148, 'binary');     // checksum field as spaces while summing
  h.write(type, 156, 'binary');
  put(157, 100, link);
  h.write('ustar\0', 257, 'binary');
  h.write('00', 263, 'binary');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'binary');
  const data = Buffer.from(body, 'binary');
  const pad = Buffer.alloc((512 - (data.length % 512)) % 512);
  return [h, data, pad];
}).concat([Buffer.alloc(1024)]));   // two zero blocks end the archive

const tarGz = (members) => zlib.gzipSync(tarBytes(members));

/** The archive a real frontend build produces: a root entry, then content. */
const VALID_DIST = [
  { name: './', type: '5', mode: 0o755 },
  { name: './index.html', body: '<!doctype html><title>lala</title>' },
  { name: './assets/', type: '5', mode: 0o755 },
  { name: './assets/app.js', body: 'console.log(1)' },
];

/** Ownership and permissions for a store and every ancestor up to `/`. */
const fsRows = (tmpDir, store, over = {}) => {
  // path -> [uid, group name, octal mode, gid]. The gid column is what the
  // ownership-assignment read-back compares against the resolved privileged
  // group; it defaults to this process's own, which is what a successful
  // numeric chown to (EUID, getegid()) leaves behind.
  const rows = {
    '/': [UID, 'root', '755'],
    '/tmp': [UID, 'root', '755'],
    [tmpDir]: [UID, 'root', '755'],
    [store]: [UID, 'root', '700'],
    // The delivery directory and the protected extraction directory inside it,
    // both walked by path_is_protected. They are siblings of the eligibility
    // store, not ancestors of it, so a case can make one application-reachable
    // without tripping the unrelated eligibility walk first. Named one by one
    // like the rest: an unlisted path inside the root still refuses.
    [path.join(tmpDir, 'delivery')]: [UID, 'root', '700'],
    [path.join(tmpDir, 'delivery', 'dist-unpack')]: [UID, 'root', '700'],
    // The archive file itself: archive_preconditions reads its owner and mode
    // before the digest, so it is modelled by name like everything else.
    [path.join(tmpDir, 'delivery', 'dist.tar.gz')]: [UID, 'root', '600'],
    // Named one by one, including delivered.new -- the file the orchestrator
    // assigns and reads back. Any path NOT in this list is still refused: no
    // wildcard, no default privileged metadata, no blanket double.
    ...Object.fromEntries(['delivered', 'delivered.new', 'staged', 'staged.new', 'current', 'previous']
      .map((n) => [path.join(store, n), [UID, 'root', '600']])),
    ...over,
  };
  let cur = path.dirname(tmpDir);
  while (cur !== '/' && cur !== path.dirname(cur)) {
    if (!rows[cur]) rows[cur] = [UID, 'root', '755'];
    cur = path.dirname(cur);
  }
  return Object.entries(rows)
    .map(([k, v]) => [k, v[0], v[1], v[2], v.length > 3 ? v[3] : GID].join('\t')).join('\n') + '\n';
};

const ROOT = path.resolve(__dirname, '../../..');
const SELECT = path.join(ROOT, 'scripts/dev-db/select-deploy-commit.sh');
const PREFLIGHT = path.join(ROOT, 'scripts/dev-db/preflight-dev-deploy.sh');
const DEPLOY_BOX = path.join(ROOT, 'scripts/dev-db/deploy-dev-box.sh');
const INSTALLER = path.join(ROOT, 'scripts/dev-db/install-dev-app.sh');
const WORKFLOW = path.join(ROOT, '.github/workflows/deploy-dev.yml');

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-deploy-select-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const sh = (cwd, cmd, env = {}) => {
  const r = spawnSync('bash', ['-c', cmd], { cwd, env: { ...process.env, ...env }, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd}: ${r.stderr}`);
  return r.stdout.trim();
};
const bin = (dir, name, body) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
};
/** Every file under a directory with its content, to show that nothing changed. */
const snapshot = (dir) => {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else out[path.relative(dir, p)] = fs.readFileSync(p, 'utf8');
    }
  };
  walk(dir);
  return out;
};

// ── 1. Which commit ────────────────────────────────────────────────────────
describe('select-deploy-commit.sh: which commit a run installs', () => {
  const ALL_GREEN = { Tests: 'success', 'Route Validation': 'success', 'Cost Exposure Audit': 'success', ESLint: 'failure' };
  let repo; let state; let c1; let c2; let c3; let side;

  beforeEach(() => {
    repo = path.join(tmp, 'repo');
    state = path.join(tmp, 'gh-state');
    fs.mkdirSync(repo); fs.mkdirSync(state);
    const git = (cmd) => sh(repo, `git -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false ${cmd}`);
    git('init -q -b main');
    fs.mkdirSync(path.join(repo, 'src/migrations'), { recursive: true });
    const commit = (name, file) => { fs.writeFileSync(path.join(repo, file), name); git('add -A'); git(`commit -q -m ${name}`); return git('rev-parse HEAD'); };
    c1 = commit('one', 'src/migrations/20260101000000-a.js');
    c2 = commit('two', 'README');
    c3 = commit('three', 'src/migrations/20260201000000-b.js');
    git('checkout -q -b side'); side = commit('side', 'side.txt'); git('checkout -q main');
    // A stand-in gh: `api …runs?head_sha=<sha>…` prints that sha's run ids; `api …runs/<id>/jobs…` prints "name<TAB>conclusion".
    bin(path.join(tmp, 'bin'), 'gh', `
      echo "gh $*" >> "${state}/calls"
      url="$2"
      case "$url" in
        *"/jobs"*) id="$(printf '%s' "$url" | sed -E 's#.*/runs/([0-9]+)/jobs.*#\\1#')"; cat "${state}/jobs-$id" 2>/dev/null || true ;;
        *"runs?head_sha="*) sha="$(printf '%s' "$url" | sed -E 's#.*head_sha=([0-9a-f]+).*#\\1#')"; cat "${state}/runs-$sha" 2>/dev/null || true ;;
      esac`);
  });

  const ci = (sha, runs) => {
    fs.writeFileSync(path.join(state, `runs-${sha}`), `${Object.keys(runs).join('\n')}\n`);
    for (const [id, jobs] of Object.entries(runs)) {
      fs.writeFileSync(path.join(state, `jobs-${id}`), `${Object.entries(jobs).map(([n, c]) => `${n}\t${c}`).join('\n')}\n`);
    }
  };
  // ISOLATION_FLOOR_SHA is required by the script. The default here is the
  // oldest commit in the fixture repository, so every case written before the
  // floor existed keeps its original meaning: each of c1, c2, c3 and side
  // descends from c1, and c1 is itself the floor.
  const select = ({ commit = '', ref = 'refs/heads/main', head = c3, floor = c1 } = {}) => {
    const outFile = path.join(tmp, `out-${Math.random().toString(36).slice(2)}`);
    fs.writeFileSync(outFile, '');
    const r = spawnSync('bash', [SELECT], {
      cwd: repo, encoding: 'utf8',
      env: { ...process.env, PATH: `${path.join(tmp, 'bin')}:${process.env.PATH}`, COMMIT: commit, HEAD_SHA: head, REF_NAME: ref, REPO: 'o/r', MAIN_REF: 'main', GITHUB_OUTPUT: outFile, ISOLATION_FLOOR_SHA: floor },
    });
    // GitHub splits an output line at the FIRST '=' only; required_checks
    // carries further '=' characters in its value, and splitting on each one
    // silently truncated it to "Tests".
    const outputs = Object.fromEntries(fs.readFileSync(outFile, 'utf8').split('\n').filter(Boolean)
      .map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)]; }));
    return { status: r.status, out: `${r.stdout}${r.stderr}`, outputs };
  };
  const ghCalls = () => (fs.existsSync(path.join(state, 'calls')) ? fs.readFileSync(path.join(state, 'calls'), 'utf8') : '');

  test('no commit given: the dispatched commit is selected, under the SAME contract', () => {
    ci(c3, { 103: ALL_GREEN });
    const r = select({ head: c3 });
    expect(r.status).toBe(0);
    expect(r.outputs).toMatchObject({ sha: c3, explicit: 'false', validation_run_id: '103', validated_head: c3 });
    // The CI lookup now happens on this path too: it used to short-circuit
    // before any of it, which let an unverified dispatched commit deploy.
    expect(ghCalls()).toContain(`head_sha=${c3}`);
  });

  test('a dispatched commit with no qualifying CI run is refused, not deployed', () => {
    const r = select({ head: c2 });
    expect(r.status).toBe(1);
    expect(r.out).toContain(`No Validate push run on main for ${c2.slice(0, 12)}.`);
    expect(r.out).toContain("main's CI did not pass");
    expect(r.outputs).toEqual({});
  });

  test('a dispatched commit outside the authorized main relationship is refused', () => {
    ci(side, { 9: ALL_GREEN });
    // Dispatched on a branch, not main.
    const offRef = select({ head: side, ref: 'refs/heads/some-branch' });
    expect(offRef.status).toBe(1);
    expect(offRef.out).toContain('a revision is deployed only from a run dispatched on main');
    expect(offRef.outputs).toEqual({});
    // Dispatched on main, but the commit itself is not on main.
    const offMain = select({ head: side });
    expect(offMain.status).toBe(1);
    expect(offMain.out).toContain(`${side.slice(0, 12)} is not on main`);
    expect(offMain.outputs).toEqual({});
  });

  test('both selection paths apply one contract, with one CI implementation', () => {
    const text = fs.readFileSync(SELECT, 'utf8');
    // One definition of each, and the implicit path calls them rather than
    // carrying a second, laxer copy.
    expect((text.match(/^ci_verified\(\) \{/gm) || []).length).toBe(1);
    expect((text.match(/^eligible\(\) \{/gm) || []).length).toBe(1);
    expect((text.match(/eligible "\$HEAD_SHA"/g) || []).length).toBe(1);
    expect((text.match(/eligible "\$COMMIT"/g) || []).length).toBe(1);
    // And the same refusals reach both: a floor failure on the dispatched path.
    ci(c1, { 101: ALL_GREEN });
    expect(select({ head: c1, floor: c3 }).out).toContain('does not descend from the isolation floor');
  });

  test('an earlier commit on main that CI verified is accepted: this is the rollback', () => {
    ci(c1, { 101: ALL_GREEN });
    const r = select({ commit: c1 });
    expect(r.status).toBe(0);
    expect(r.outputs).toMatchObject({ sha: c1, explicit: 'true', isolation_floor: c1, validation_run_id: '101', validated_head: c1 });
    expect(r.outputs.required_checks).toBe('Tests=success,Route Validation=success,Cost Exposure Audit=success');
    expect(r.out).toContain(`Accepted: ${c1.slice(0, 12)} is on main, descends from ${c1.slice(0, 12)}, and Validate run 101 passed`);
    // Main has a migration this commit does not: said here, decided on the box.
    expect(r.out).toContain(`Note: main has 1 migration file(s) that ${c1.slice(0, 12)} does not.`);
  });

  test("main's tip is accepted too (a redeploy), with no migration note", () => {
    ci(c3, { 103: ALL_GREEN });
    const r = select({ commit: c3 });
    expect(r.status).toBe(0);
    expect(r.outputs.sha).toBe(c3);
    expect(r.out).not.toContain('Note: main has');
  });

  test.each([
    ['a short sha', () => c1.slice(0, 12)],
    ['an uppercase sha', () => c1.toUpperCase()],
    ['a branch name', () => 'main'],
    ['a sha with a command after it', () => `${c1}; touch ${path.join(tmp, 'pwned')}`],
    ['a command substitution', () => '$(touch pwned)'],
  ])('%s is refused before anything is looked up', (_n, value) => {
    ci(c1, { 101: ALL_GREEN });
    const r = select({ commit: value() });
    expect(r.status).toBe(1);
    expect(r.out).toContain('SELECT REFUSED: the revision must be a full, lowercase, 40-character sha.');
    expect(r.outputs).toEqual({});
    expect(ghCalls()).toBe('');
    expect(fs.existsSync(path.join(tmp, 'pwned'))).toBe(false);
    expect(fs.existsSync(path.join(repo, 'pwned'))).toBe(false);
  });

  test('a selected commit is refused unless the run was dispatched on main', () => {
    ci(c1, { 101: ALL_GREEN });
    const r = select({ commit: c1, ref: 'refs/heads/side' });
    expect(r.status).toBe(1);
    expect(r.out).toContain('SELECT REFUSED: a revision is deployed only from a run dispatched on main.');
    expect(r.outputs).toEqual({});
  });

  test('a commit that is not in the repository, or not on main, is refused', () => {
    const unknown = 'f'.repeat(40);
    ci(unknown, { 1: ALL_GREEN }); ci(side, { 2: ALL_GREEN });
    expect(select({ commit: unknown }).out).toContain('is not a commit in this repository');
    const offMain = select({ commit: side });
    expect(offMain.status).toBe(1);
    expect(offMain.out).toContain(`SELECT REFUSED: ${side.slice(0, 12)} is not on main.`);
    expect(offMain.outputs).toEqual({});
    expect(ghCalls()).toBe('');
  });

  test('a commit CI never ran for on main is refused: nothing is re-run in its place', () => {
    const r = select({ commit: c2 });
    expect(r.status).toBe(1);
    expect(r.out).toContain(`No Validate push run on main for ${c2.slice(0, 12)}.`);
    expect(r.out).toContain("SELECT REFUSED: main's CI did not pass Tests Route Validation Cost Exposure Audit");
    expect(r.out).toContain('in one qualifying run');
    expect(r.outputs).toEqual({});
  });

  test.each([
    ['Tests failed', { ...ALL_GREEN, Tests: 'failure' }],
    ['Route Validation was cancelled', { ...ALL_GREEN, 'Route Validation': 'cancelled' }],
    ['Cost Exposure Audit is missing', { Tests: 'success', 'Route Validation': 'success' }],
    ['Tests is still running', { ...ALL_GREEN, Tests: 'null' }],
  ])('a required check that did not succeed (%s) is a refusal', (_n, jobs) => {
    ci(c1, { 101: jobs });
    const r = select({ commit: c1 });
    expect(r.status).toBe(1);
    expect(r.outputs).toEqual({});
  });

  test('the three checks must be green in the same run: two runs that each passed part are not enough', () => {
    ci(c1, { 101: { ...ALL_GREEN, Tests: 'failure' }, 102: { ...ALL_GREEN, 'Route Validation': 'failure' } });
    expect(select({ commit: c1 }).status).toBe(1);
    ci(c1, { 101: { ...ALL_GREEN, Tests: 'failure' }, 102: ALL_GREEN });
    expect(select({ commit: c1 }).status).toBe(0);
  });

  // ── The isolation revision floor ─────────────────────────────────────────
  // A revision is eligible only if it is the floor or descends from it. The
  // fixture history is c1 -> c2 -> c3 on main, with `side` branched off c3.
  // Every assertion below is on a real run of the shipped script against a
  // real git repository: the ancestry is git's answer, not a stand-in's.
  describe('the isolation revision floor', () => {
    test('an unconfigured floor refuses, and nothing is selected', () => {
      ci(c3, { 103: ALL_GREEN });
      const r = select({ commit: c3, floor: '' });
      expect(r.status).toBe(1);
      expect(r.out).toContain('ISOLATION_FLOOR_SHA is not configured');
      expect(r.out).toContain('Nothing was deployed.');
      expect(r.outputs).toEqual({});
    });

    test.each([
      ['a short sha', 'abc1234'],
      ['an uppercase sha', 'A'.repeat(40)],
      ['41 characters', 'a'.repeat(41)],
      ['a branch name', 'main'],
      ['whitespace', '  '],
      ['a padded sha', ` ${'a'.repeat(40)}`],
    ])('a malformed floor refuses: %s', (_label, floor) => {
      ci(c3, { 103: ALL_GREEN });
      const r = select({ commit: c3, floor });
      expect(r.status).toBe(1);
      expect(r.out).toMatch(/ISOLATION_FLOOR_SHA (is not configured|must be a full, lowercase, 40-character sha)/);
      expect(r.outputs).toEqual({});
    });

    test('a well-formed floor that is not a commit here refuses rather than passing', () => {
      ci(c3, { 103: ALL_GREEN });
      const r = select({ commit: c3, floor: 'f'.repeat(40) });
      expect(r.status).toBe(1);
      expect(r.out).toContain('is not a commit in this repository');
      expect(r.out).toContain('eligibility cannot be established');
      expect(r.outputs).toEqual({});
    });

    test('a floor that is not on main refuses: it identifies no merged revision', () => {
      ci(c3, { 103: ALL_GREEN });
      const r = select({ commit: c3, floor: side });
      expect(r.status).toBe(1);
      expect(r.out).toContain('is not on main');
      expect(r.outputs).toEqual({});
    });

    test('a revision older than the floor is refused even with every check green', () => {
      ci(c1, { 101: ALL_GREEN });
      const r = select({ commit: c1, floor: c3 });
      expect(r.status).toBe(1);
      expect(r.out).toContain(`${c1.slice(0, 12)} does not descend from the isolation floor ${c3.slice(0, 12)}`);
      expect(r.outputs).toEqual({});
    });

    test('a descendant of the floor is accepted, and so is the floor itself', () => {
      ci(c3, { 103: ALL_GREEN });
      const descendant = select({ commit: c3, floor: c1 });
      expect(descendant.status).toBe(0);
      expect(descendant.outputs.sha).toBe(c3);
      expect(descendant.out).toContain(`Isolation floor ${c1.slice(0, 12)}: ${c3.slice(0, 12)} is the floor or descends from it.`);

      const itself = select({ commit: c3, floor: c3 });
      expect(itself.status).toBe(0);
      expect(itself.outputs.sha).toBe(c3);
    });

    test('the floor does not stand in for CI: a green floor check with no CI run still refuses', () => {
      const r = select({ commit: c2, floor: c1 });
      expect(r.status).toBe(1);
      expect(r.out).toContain(`Isolation floor ${c1.slice(0, 12)}: ${c2.slice(0, 12)} is the floor or descends from it.`);
      expect(r.out).toContain("main's CI did not pass");
      expect(r.outputs).toEqual({});
    });

    test('the dispatched-commit path is gated too, so an unconfigured floor deploys nothing', () => {
      const refused = select({ floor: '' });
      expect(refused.status).toBe(1);
      expect(refused.outputs).toEqual({});
      // And a dispatched commit that does not descend from the floor.
      const offFloor = select({ head: c1, floor: c3 });
      expect(offFloor.status).toBe(1);
      expect(offFloor.out).toContain('does not descend from the isolation floor');
      expect(offFloor.outputs).toEqual({});
      // And an eligible dispatched commit is accepted, now with its CI run.
      ci(c3, { 103: ALL_GREEN });
      const ok = select({ head: c3, floor: c1 });
      expect(ok.status).toBe(0);
      expect(ok.outputs).toMatchObject({ sha: c3, explicit: 'false', isolation_floor: c1 });
    });
  });
});

// ── 2. Preflight ───────────────────────────────────────────────────────────
describe('preflight-dev-deploy.sh: safe to install? (read-only)', () => {
  const REF = 'a'.repeat(40);
  const APPLIED = ['20260101000000-a.js', '20260201000000-b.js'];

  function setup({ freeMib = 4096, memKb = [2000000, 1048576], applied = APPLIED, files = APPLIED, host = '127.0.0.1', psql = 'ok' } = {}) {
    const home = path.join(tmp, 'box');
    const conf = path.join(home, 'conf');
    fs.mkdirSync(conf, { recursive: true });
    fs.writeFileSync(path.join(conf, 'local-db.env'), `LOCAL_DB_HOST=${host}\nLOCAL_DB_PORT=5432\nLOCAL_DB_NAME=episode_metadata\nLOCAL_DB_USER=episode_dev\nLOCAL_DB_PASSWORD=not-a-real-password\n`);
    fs.writeFileSync(path.join(home, 'meminfo'), `MemTotal:       ${memKb[0]} kB\nSwapTotal:      ${memKb[1]} kB\n`);
    fs.writeFileSync(path.join(home, 'migrations.txt'), `${files.join('\n')}\n`);
    for (const [name, marker] of [['episode-metadata', 'LIVE'], ['episode-metadata.prev', 'ROLLBACK']]) {
      fs.mkdirSync(path.join(home, name)); fs.writeFileSync(path.join(home, name, 'marker'), marker);
    }
    const b = path.join(home, 'bin');
    bin(b, 'df', `echo "Filesystem 1048576-blocks Used Available Capacity Mounted on"; echo "/dev/root 7941 3000 ${freeMib} 50% /"`);
    bin(b, 'psql', psql === 'ok'
      ? `echo "psql host=$(echo "$*" | sed -E 's/.*-h ([^ ]+).*/\\1/')" >> "${home}/psql-calls"; printf '%s\\n' ${applied.map((a) => `'${a}'`).join(' ')}`
      : `echo "psql called" >> "${home}/psql-calls"; echo "psql: error: connection refused" >&2; exit 2`);
    return { home, conf, b };
  }
  /**
   * The recovery prerequisites preflight-dev-deploy.sh:176-262 requires when,
   * and only when, a migration would run. Every value is required there by
   * design ("a guessed threshold is not a fail-closed control"), so a
   * migration-bearing case has to supply them or be refused. Deterministic
   * synthetic values, in this test's own temporary directory: nothing here
   * touches a real checkpoint, database or box.
   */
  function recoveryEnv(home) {
    const dir = path.join(home, 'checkpoints');
    fs.mkdirSync(dir, { recursive: true });
    fs.chmodSync(dir, 0o700);
    const script = path.join(home, 'checkpoint-local-db.sh');
    fs.writeFileSync(script, '#!/usr/bin/env bash\n# synthetic stand-in for the reviewed checkpoint script\nexit 0\n');
    const verified = path.join(home, 'verified');
    fs.mkdirSync(verified, { recursive: true });
    fs.writeFileSync(path.join(verified, 'manifest.txt'), 'synthetic manifest: one line, non-empty\n');
    return {
      CHECKPOINT_DIR: dir,
      CHECKPOINT_OWNER: os.userInfo().username,
      CHECKPOINT_SCRIPT: script,
      CHECKPOINT_SCRIPT_SHA256: crypto.createHash('sha256').update(fs.readFileSync(script)).digest('hex'),
      CHECKPOINT_MIN_FREE_MIB: '1',
      CHECKPOINT_SIZE_FACTOR_PCT: '25',
      EXPECT_DATABASE: 'synthetic_test_db',
      EXPECT_DATABASE_OID: '16384',
      EXPECT_DB_OWNER: 'synthetic_owner',
      EXPECT_DB_PORT: '5432',
      EXPECT_DB_HOST: '127.0.0.1',
      RECOVERY_STATE_FILE: path.join(home, 'recovery-state'),
      VERIFIED_CHECKPOINT_DIR: verified,
      VERIFIED_CHECKPOINT_AUTHORIZATION: 'synthetic-test-authorization',
    };
  }

  function run(box, env = {}) {
    const r = spawnSync('bash', [PREFLIGHT], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${box.b}:${process.env.PATH}`, REF, MIGRATIONS_FILE: path.join(box.home, 'migrations.txt'), CONF: box.conf, MEMINFO: path.join(box.home, 'meminfo'), ...env },
    });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  }

  test('enough disk and memory, and a database the commit knows: OK, and nothing on the box changed', () => {
    const box = setup();
    const before = snapshot(box.home);
    const r = run(box);
    expect(r.status).toBe(0);
    expect(r.out).toContain('disk: 4096 MiB free on / (need 2048)');
    expect(r.out).toContain('schema: 2 applied; 0 of this commit\'s still to apply');
    expect(r.out).toContain(`PREFLIGHT OK for ${REF.slice(0, 12)}`);
    const after = snapshot(box.home);
    delete after['psql-calls'];
    expect(after).toEqual(before);
  });

  test('the default threshold is 2048 MiB: one below is refused, exactly 2048 passes', () => {
    expect(run(setup({ freeMib: 2048 })).status).toBe(0);
    fs.rmSync(path.join(tmp, 'box'), { recursive: true });
    const low = run(setup({ freeMib: 2047 }));
    expect(low.status).toBe(1);
    expect(low.out).toContain('PREFLIGHT REFUSED: 2047 MiB free is under the 2048 MiB an install needs.');
    expect(low.out).toContain('nothing was stopped, deleted or installed');
  });

  test("the box as it was on 2026-11-12 (404 MiB free) is refused", () => {
    const r = run(setup({ freeMib: 404 }));
    expect(r.status).toBe(1);
    expect(r.out).toContain('404 MiB free is under the 2048 MiB');
  });

  test('too little RAM + swap is refused', () => {
    const r = run(setup({ memKb: [1900000, 0] }));
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/PREFLIGHT REFUSED: 1855 MiB of RAM \+ swap is under 2800 MiB/);
  });

  test('a rollback across a migration: the database is ahead of the commit, refused with the file names', () => {
    const box = setup({ applied: [...APPLIED, '20261111230000-converge-activity-logs.js'], files: APPLIED });
    const before = snapshot(box.home);
    const r = run(box);
    expect(r.status).toBe(1);
    expect(r.out).toContain(`PREFLIGHT REFUSED: the database has 1 migration(s) that ${REF.slice(0, 12)} does not have.`);
    expect(r.out).toContain('applied, not in this commit: 20261111230000-converge-activity-logs.js');
    const after = snapshot(box.home);
    delete after['psql-calls'];
    expect(after).toEqual(before);
  });

  test('a forward deploy with migrations still to apply is not a refusal: they are counted for the installer', () => {
    const box = setup({ applied: APPLIED, files: [...APPLIED, '20991231235959-new.js'] });
    const r = run(box, recoveryEnv(box.home));
    expect(r.status).toBe(0);
    expect(r.out).toContain("schema: 2 applied; 1 of this commit's still to apply");
  });

  // ── Name conventions, and the nine retired names (Evoni, 2026-11-21) ──
  const EIGHT = '20260206-add-scene-footage-links.js';
  const RETIRED = [
    '20260208000000-create-lala-formula.js',
    '20260306100000-create-episode-orchestration-tables.js',
    '20260307140000-create-franchise-knowledge.js',
    '20260311200000-create-story-calendar-system.js',
    '20260315000000-add-relationship-engine-columns.js',
    '20260315100000-add-expanded-world-character-columns.js',
    '20260320000000-create-scene-sets-and-angles.js',
    '20260627000000-add-base-still-url.js',
    '20260710000000-create-generation-jobs.js',
  ];
  const repoMigrations = () => fs.readdirSync(path.join(ROOT, 'src/migrations')).filter((f) => f.endsWith('.js')).sort();

  test('an applied migration with an 8-digit prefix is recognised when the commit has it', () => {
    const r = run(setup({ applied: [...APPLIED, EIGHT], files: [...APPLIED, EIGHT] }));
    expect(r.status).toBe(0);
    expect(r.out).toContain("schema: 3 applied; 0 of this commit's still to apply");
    expect(r.out).not.toContain('not recognised');
  });

  test('an older commit without that applied 8-digit migration is refused, by name', () => {
    const r = run(setup({ applied: [...APPLIED, EIGHT], files: APPLIED }));
    expect(r.status).toBe(1);
    expect(r.out).toContain(`PREFLIGHT REFUSED: the database has 1 migration(s) that ${REF.slice(0, 12)} does not have.`);
    expect(r.out).toContain(`applied, not in this commit: ${EIGHT}`);
  });

  test('pending migrations are counted in both conventions', () => {
    const box = setup({ applied: APPLIED, files: [...APPLIED, EIGHT, '20991231235959-new.js'] });
    const r = run(box, recoveryEnv(box.home));
    expect(r.status).toBe(0);
    expect(r.out).toContain("schema: 2 applied; 2 of this commit's still to apply");
  });

  test('a migration-bearing deploy with no recovery configuration is refused', () => {
    const box = setup({ applied: APPLIED, files: [...APPLIED, '20991231235959-new.js'] });
    const r = run(box);                       // deliberately without recoveryEnv
    expect(r.status).toBe(1);
    expect(r.out).toContain('recovery prerequisites (1 migration(s) would run)');
    expect(r.out).toMatch(/PREFLIGHT REFUSED: \w+ is not configured, and this deploy would run a migration/);
    expect(r.out).toContain(`PREFLIGHT FAILED for ${REF.slice(0, 12)}`);
  });

  test('one missing recovery value is enough to refuse it', () => {
    const box = setup({ applied: APPLIED, files: [...APPLIED, '20991231235959-new.js'] });
    const env = recoveryEnv(box.home);
    delete env.CHECKPOINT_OWNER;
    const r = run(box, { ...env, CHECKPOINT_OWNER: '' });
    expect(r.status).toBe(1);
    expect(r.out).toContain('CHECKPOINT_OWNER is not configured, and this deploy would run a migration');
  });

  test('a deploy with nothing to migrate checks no recovery prerequisite at all', () => {
    const r = run(setup());                   // PENDING = 0, no recovery values
    expect(r.status).toBe(0);
    expect(r.out).not.toContain('recovery prerequisites');
    expect(r.out).not.toContain('is not configured');
    expect(r.out).toContain(`PREFLIGHT OK for ${REF.slice(0, 12)}`);
  });

  test.each([
    ['a 13-digit prefix', '1739041800000-add-game-show-features.js'],
    ['no prefix', '-create-lala-formula.js'],
    ['a placeholder prefix', 'YYYYMMDDHHMMSS-update-assets-table.js'],
    ['no .js', '20260201000000-b'],
    ['a trailing space', '20260301000000-c.js '],
    ['another extension', '20260301000000-c.cjs'],
  ])('an applied name with %s cannot be compared, so it is refused, never skipped', (_, odd) => {
    // The commit has every well-formed name, so only the odd one can refuse.
    const r = run(setup({ applied: [...APPLIED, odd], files: APPLIED }));
    expect(r.status).toBe(1);
    expect(r.out).toContain('PREFLIGHT REFUSED: the database has 1 applied migration name(s) in neither naming convention');
    expect(r.out).toContain(`applied, not recognised: ${odd.slice(0, 120)}`);
    expect(r.out).not.toContain('PREFLIGHT OK');
  });

  test('a name without .js is not treated as its .js twin: the ledger is compared as it is', () => {
    const r = run(setup({ applied: ['20260101000000-a.js', '20260201000000-b'], files: APPLIED }));
    expect(r.status).toBe(1);
    expect(r.out).toContain('applied, not recognised: 20260201000000-b');
  });

  test('a file name of the commit in neither convention is refused too', () => {
    const r = run(setup({ applied: APPLIED, files: [...APPLIED, 'create-something.js'] }));
    expect(r.status).toBe(1);
    expect(r.out).toContain('migration file name(s) in neither naming convention');
    expect(r.out).toContain('in this commit, not recognised: create-something.js');
  });

  test('the nine retired names, applied and in no commit, are each reported and set aside', () => {
    const box = setup({ applied: [...APPLIED, ...RETIRED], files: APPLIED });
    const before = snapshot(box.home);
    const r = run(box);
    expect(r.status).toBe(0);
    expect(r.out).toContain('retired: 9 applied name(s) from before the selectable commits, set aside');
    for (const name of RETIRED) expect(r.out).toContain(`retired, set aside: ${name}`);
    expect(r.out).toContain(`PREFLIGHT OK for ${REF.slice(0, 12)}`);
    const after = snapshot(box.home);
    delete after['psql-calls'];
    expect(after).toEqual(before);
  });

  test('the script lists exactly those nine, as whole names', () => {
    const text = fs.readFileSync(PREFLIGHT, 'utf8');
    const block = text.slice(text.indexOf('RETIRED_APPLIED=('), text.indexOf('\n)\n', text.indexOf('RETIRED_APPLIED=(')));
    const listed = [...block.matchAll(/^\s+"([^"]+)"$/gm)].map((m) => m[1]);
    expect(listed.sort()).toEqual([...RETIRED].sort());
    expect(block).not.toMatch(/[*?[\]]/);
  });

  test.each([
    ['a different timestamp, same description', '20260208000001-create-lala-formula.js'],
    ['the same timestamp, another description', '20260710000000-create-generation-job.js'],
    ['a retired name as a prefix', '20260627000000-add-base-still-url.js.js'],
    ['one of the 16 retired names that are not on the list', '20260315200000-create-page-content.js'],
  ])('a near match is not set aside (%s): refused as a migration the commit lacks', (_, near) => {
    const r = run(setup({ applied: [...APPLIED, ...RETIRED, near], files: APPLIED }));
    expect(r.status).toBe(1);
    expect(r.out).toContain(`applied, not in this commit: ${near}`);
    expect(r.out).not.toContain(`retired, set aside: ${near}`);
  });

  test('a retired name does not excuse another applied migration the commit lacks', () => {
    const r = run(setup({ applied: [...APPLIED, ...RETIRED, '20261111230000-converge-activity-logs.js'], files: APPLIED }));
    expect(r.status).toBe(1);
    expect(r.out).toContain('applied, not in this commit: 20261111230000-converge-activity-logs.js');
    expect(r.out).toContain(`PREFLIGHT REFUSED: the database has 1 migration(s) that ${REF.slice(0, 12)} does not have.`);
  });

  test('a commit that has a retired name as a file is refused for review, applied or not', () => {
    const back = RETIRED[7];
    for (const applied of [[...APPLIED, back], APPLIED]) {
      fs.rmSync(path.join(tmp, 'box'), { recursive: true, force: true });
      const r = run(setup({ applied, files: [...APPLIED, back] }));
      expect(r.status).toBe(1);
      expect(r.out).toContain('migration file(s) named on the retired list. The list must be reviewed');
      expect(r.out).toContain(`retired name, present in this commit: ${back}`);
    }
  });

  test('none of the nine is a migration file of this repository, and every file is in one of the two conventions', () => {
    const files = repoMigrations();
    expect(files.filter((f) => RETIRED.includes(f))).toEqual([]);
    expect(files.filter((f) => !/^([0-9]{8}|[0-9]{14})-[A-Za-z0-9_.-]+\.js$/.test(f))).toEqual([]);
    expect(files.filter((f) => /^[0-9]{8}-/.test(f)).length).toBeGreaterThan(0);
  });

  test("the dev ledger as measured on 2026-11-21 (this repository's files plus the nine) passes with nothing pending", () => {
    const files = repoMigrations();
    const home = path.join(tmp, 'box');
    const box = setup({ applied: ['placeholder'], files });
    // Too many names for a command line: the stand-in psql prints a file.
    fs.writeFileSync(path.join(home, 'ledger.txt'), `${[...files, ...RETIRED].sort().join('\n')}\n`);
    bin(box.b, 'psql', `cat "${home}/ledger.txt"`);
    const r = run(box);
    expect(r.status).toBe(0);
    expect(r.out).toContain(`schema: ${files.length + 9} applied; 0 of this commit's still to apply`);
    expect(r.out).toContain('retired: 9 applied name(s)');
  });

  test('a ledger that cannot be read is never "compatible"', () => {
    const r = run(setup({ psql: 'fail' }));
    expect(r.status).toBe(1);
    expect(r.out).toContain("PREFLIGHT REFUSED: the local database's migration ledger could not be read");
    expect(r.out).not.toContain('connection refused');
  });

  test('every failing reason is reported in one run', () => {
    const r = run(setup({ freeMib: 100, memKb: [1000000, 0], applied: [...APPLIED, '20991231235959-new.js'] }));
    expect(r.status).toBe(1);
    expect(r.out.match(/PREFLIGHT REFUSED/g)).toHaveLength(3);
  });

  test('a database login that is not local is refused before anything is read', () => {
    const box = setup({ host: 'canon.cluster.example' });
    const r = run(box);
    expect(r.status).toBe(2);
    expect(r.out).toContain('PREFLIGHT REFUSED: the database login is not for a local database.');
    expect(fs.existsSync(path.join(box.home, 'psql-calls'))).toBe(false);
    expect(r.out).not.toContain('canon.cluster.example');
  });

  test('bad arguments: no sha, no migrations file, an empty one, a threshold that is not a number', () => {
    const box = setup();
    expect(run(box, { REF: 'main' }).status).toBe(2);
    expect(run(box, { MIGRATIONS_FILE: path.join(box.home, 'missing.txt') }).status).toBe(2);
    expect(run(box, { MIN_FREE_MIB: 'lots' }).status).toBe(2);
    fs.writeFileSync(path.join(box.home, 'migrations.txt'), '\n');
    const empty = run(box);
    expect(empty.status).toBe(1);
    expect(empty.out).toContain('MIGRATIONS_FILE names no migration file');
  });

  test('it prints numbers and file names: never the password or the database host', () => {
    const r = run(setup());
    expect(r.out).not.toContain('not-a-real-password');
    expect(r.out).not.toContain('127.0.0.1');
    expect(r.out).not.toContain('episode_dev');
  });
});

// ── 3. The box script ──────────────────────────────────────────────────────
describe('deploy-dev-box.sh: a refused preflight stops nothing', () => {
  const REF = 'b'.repeat(40);
  // deploy-dev-box.sh:123 now requires DEPLOY_ATTEMPT_ID (`${VAR:?...}`): the
  // deploy directory is named after the revision, so without an identity of its
  // own a previous attempt's recovery record sits exactly where this one's goes.
  // Deterministic synthetic value; `attemptId: null` omits it, for the negative
  // case below.
  // ISOLATION_FLOOR_SHA is required by the script, and its shape is checked
  // before anything is stopped. A well-formed synthetic value keeps the cases
  // written before the floor existed meaning exactly what they meant.
  const FLOOR = 'c'.repeat(40);
  /**
   * `archive`: raw bytes for the frontend archive (default: a genuine minimal
   * one); `archiveSha`: a digest to declare instead of the file's own.
   */
  function runBox(preflightBody, { attemptId = 'test-attempt-0001', floor = FLOOR, evidence = 'present', archive, archiveSha } = {}) {
    const b = path.join(tmp, 'bin');
    const calls = path.join(tmp, 'calls');
    for (const tool of ['sudo', 'pm2', 'curl', 'ss']) bin(b, tool, `echo "${tool} $*" >> "${calls}"; exit 0`);
    bin(b, 'stat', STAT_DOUBLE);
    idDouble(b);
    const boxStore = path.join(tmp, 'box-eligibility-store');
    fs.mkdirSync(boxStore, { recursive: true, mode: 0o700 });
    fs.chmodSync(boxStore, 0o700);
    const boxMeta = path.join(tmp, 'box-fs-meta.tsv');
    fs.writeFileSync(boxMeta, fsRows(tmp, boxStore));
    const pre = path.join(tmp, 'preflight.sh');
    if (preflightBody !== null) fs.writeFileSync(pre, `#!/usr/bin/env bash\n${preflightBody}\n`, { mode: 0o755 });
    // A GENUINE archive and its real digest. The orchestrator now inspects the
    // frontend archive before it runs the preflight, so the former
    // '/nonexistent' path and 'x' digest -- harmless while nothing on this side
    // ever read the archive -- refused the run before these cases reached their
    // subject at all.
    fs.mkdirSync(path.join(tmp, 'delivery'), { recursive: true, mode: 0o700 });
    const boxTar = path.join(tmp, 'delivery', 'dist.tar.gz');
    fs.writeFileSync(boxTar, archive === undefined ? tarGz(VALID_DIST) : archive);
    const boxTarSha = archiveSha === undefined
      ? crypto.createHash('sha256').update(fs.readFileSync(boxTar)).digest('hex')
      : archiveSha;
    const installer = path.join(tmp, 'installer.sh');
    // The pre-stop inspection is delegated to the REAL installer, so the gate
    // these cases now pass through is the genuine one: not a double, not a
    // forced success, and still able to refuse. The post-stop install stays a
    // stub, because what these cases assert is that it never runs.
    fs.writeFileSync(installer, [
      '#!/usr/bin/env bash',
      'if [ -n "${ARCHIVE_CHECK_ONLY:-}" ]; then exec bash ' + JSON.stringify(INSTALLER) + ' "$@"; fi',
      `echo "installer ran" >> "${calls}"; exit 1`,
      '',
    ].join('\n'), { mode: 0o755 });
    // Evidence the pre-stop check accepts, so these cases still exercise what
    // they were written for. `evidence` overrides it for the negative cases.
    if (evidence !== null) {
      const body = typeof evidence === 'string' && evidence !== 'present' ? evidence : [
        `selected_revision=${REF}`,
        `isolation_floor=${floor}`,
        'validation_workflow=.github/workflows/validate.yml',
        'validation_event=push',
        'validation_branch=main',
        'validation_run_id=4242',
        `validated_head=${REF}`,
        'required_checks=Tests=success,Route Validation=success,Cost Exposure Audit=success',
        `deploy_attempt_id=${attemptId}`,
        'evidence_complete=1',
      ].join('\n') + '\n';
      fs.writeFileSync(path.join(tmp, 'eligibility.txt'), body);
    }
    fs.writeFileSync(path.join(tmp, 'migrations.txt'), '20260101000000-a.js\n');
    const r = spawnSync('bash', [DEPLOY_BOX], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${b}:${process.env.PATH}`, REF, DIST_TARBALL: boxTar, DIST_SHA256: boxTarSha, MIGRATIONS_FILE: path.join(tmp, 'migrations.txt'), INSTALLER: installer, PREFLIGHT: pre, APP_USER: 'tester',
          ISOLATION_FLOOR_SHA: floor,
          ...(evidence === null ? {} : {
            ELIGIBILITY_EVIDENCE: path.join(tmp, 'eligibility.txt'),
            ELIGIBILITY_SHA256: crypto.createHash('sha256')
              .update(fs.readFileSync(path.join(tmp, 'eligibility.txt'))).digest('hex'),
            ELIGIBILITY_DIR: boxStore,
            FS_META_MAP: boxMeta,
            FS_META_ROOT: tmp,
          }),
          ...(attemptId === null ? {} : { DEPLOY_ATTEMPT_ID: attemptId }) },
    });
    return { status: r.status, out: `${r.stdout}${r.stderr}`, calls: fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : '' };
  }

  test('without delivered eligibility evidence nothing runs at all', () => {
    const r = runBox('echo "PREFLIGHT OK"; exit 0', { evidence: null });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('set ELIGIBILITY_EVIDENCE to the delivered eligibility evidence file');
    expect(r.calls).toBe('');
    expect(r.out).not.toContain('== stop the dev app');
  });

  // ── Pre-stop evidence verification ─────────────────────────────────────
  // Everything judgeable without the staged tree is judged before the stop.
  test.each([
    ['an empty file', '', 'no eligibility evidence was delivered'],
    ['an incomplete record', 'selected_revision=x\n', 'incomplete, duplicated or unreadable'],
    ['another revision', `selected_revision=${'9'.repeat(40)}\nvalidated_head=${'9'.repeat(40)}\nevidence_complete=1\n`, 'is not for'],
    ['another floor', `selected_revision=${'b'.repeat(40)}\nvalidated_head=${'b'.repeat(40)}\nisolation_floor=${'7'.repeat(40)}\nevidence_complete=1\n`, 'different isolation floor'],
  ])('delivered evidence that is %s refuses BEFORE the dev app is stopped', (_label, body, expected) => {
    const r = runBox('echo "PREFLIGHT OK"; exit 0', { evidence: body });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain(expected);
    expect(r.out).toContain('The dev app was NOT stopped');
    // Nothing was run at all: no stop, no preflight, no install, no start.
    expect(r.calls).toBe('');
    expect(r.out).not.toContain('PREFLIGHT OK');
    expect(r.out).not.toContain('== stop the dev app');
  });

  test('the pre-stop check names what it cannot yet establish', () => {
    const r = runBox('echo "PREFLIGHT OK"; exit 0');
    expect(r.out).toContain('validated ' + REF.slice(0, 12));
    expect(r.out).toContain("not yet established here: the staged tree's own revision and its descent from the floor");
  });

  test('without an isolation floor nothing runs at all: the dev app is never stopped', () => {
    const r = runBox('echo "PREFLIGHT OK"; exit 0', { floor: '' });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('set ISOLATION_FLOOR_SHA to the owner-configured isolation revision floor');
    // Before the preflight, so nothing was stopped, installed or started.
    expect(r.calls).toBe('');
    expect(r.out).not.toContain('PREFLIGHT OK');
    expect(r.out).not.toContain('== stop the dev app');
  });

  test('the floor is passed through to the installer, not re-derived on the box', () => {
    const text = fs.readFileSync(DEPLOY_BOX, 'utf8');
    expect(text).toContain('ISOLATION_FLOOR_SHA="$ISOLATION_FLOOR_SHA"');
    // Required, with no default: an unset floor cannot become an empty string
    // that silently satisfies a later comparison.
    expect(text).toMatch(/ISOLATION_FLOOR_SHA="\$\{ISOLATION_FLOOR_SHA:\?/);
  });

  test('without a deployment-attempt identity nothing runs at all', () => {
    const r = runBox('echo "PREFLIGHT OK"; exit 0', { attemptId: null });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('set DEPLOY_ATTEMPT_ID to a value unique to this execution');
    // It refuses before the preflight, so nothing was stopped, installed or started.
    expect(r.calls).toBe('');
    expect(r.out).not.toContain('PREFLIGHT OK');
  });

  test('preflight refuses: exit 1, and no command that stops, installs or starts anything was run', () => {
    const r = runBox('echo "PREFLIGHT REFUSED: 404 MiB free"; exit 1');
    expect(r.status).toBe(1);
    expect(r.out).toContain('PREFLIGHT REFUSED: 404 MiB free');
    expect(r.out).toContain('the dev app was not stopped; the live and rollback trees are as they were');
    expect(r.calls).toBe('');
    expect(r.out).not.toContain('== stop the dev app');
  });

  test('the preflight script is missing: exit 1, nothing run', () => {
    const r = runBox(null);
    expect(r.status).toBe(1);
    expect(r.out).toContain('PREFLIGHT MISSING');
    expect(r.calls).toBe('');
  });

  test('the preflight gets the commit and its migration list, and only after it passes is the app stopped', () => {
    const r = runBox(`echo "preflight REF=$REF MIGRATIONS_FILE=$(basename "$MIGRATIONS_FILE")" >> "${path.join(tmp, 'calls')}"; exit 0`);
    const lines = r.calls.trim().split('\n');
    expect(lines[0]).toBe(`preflight REF=${REF} MIGRATIONS_FILE=migrations.txt`);
    expect(lines[1]).toMatch(/^sudo .*pm2 stop episode-api episode-worker/);
    // The archive was inspected BEFORE the preflight, and passing it did not
    // count as installing anything.
    expect(r.out).toContain('archive inspected before the application was stopped');
    expect(r.calls).not.toContain('installer ran');
  });

  // The gate the three cases above now pass through is genuine, and these
  // establish that it still refuses -- before the preflight, before the stop.
  test('a frontend archive whose digest does not match refuses before the preflight runs', () => {
    const r = runBox('echo "PREFLIGHT RAN" >> "' + path.join(tmp, 'calls') + '"; exit 0', { archiveSha: 'f'.repeat(64) });
    expect(r.status).toBe(1);
    expect(r.out).toContain('ARCHIVE REFUSED: the frontend archive does not match the digest the workflow computed.');
    expect(r.out).toContain('The dev app was NOT stopped.');
    expect(r.out).toContain('Nothing was installed; no recovery is needed.');
    // Nothing ran at all: not the preflight, not the installer, not pm2.
    expect(r.calls).toBe('');
    expect(r.out).not.toContain('== stop the dev app');
    expect(r.out).not.toContain('== preflight');
  });

  test('an unsafe frontend archive refuses before the preflight runs', () => {
    // A symlink member, which name filtering could not have seen. The refusal
    // comes from the real installer's inspection, reached through the
    // orchestrator's pre-stop check.
    const r = runBox('echo "PREFLIGHT RAN" >> "' + path.join(tmp, 'calls') + '"; exit 0', {
      archive: tarGz([...VALID_DIST, { name: './assets/logo.svg', type: '2', link: '/etc/hostname' }]),
    });
    expect(r.status).toBe(1);
    expect(r.out).toContain('is a symbolic link');
    expect(r.out).toContain('ARCHIVE REFUSED: the frontend archive did not pass inspection.');
    expect(r.out).toContain('The dev app was NOT stopped.');
    expect(r.calls).toBe('');
    expect(r.out).not.toContain('== stop the dev app');
  });

  test('the pre-stop inspection is the installer\'s own, not a second implementation', () => {
    // If the orchestrator carried its own parser the two could disagree about
    // what a member name is, which is the defect the single mechanism closes.
    const box = fs.readFileSync(DEPLOY_BOX, 'utf8');
    expect(box).toContain('ARCHIVE_CHECK_ONLY=1');
    expect(box).not.toContain('tarfile');
    expect(box).not.toMatch(/tar -tzf/);
  });

  test('by its text: the preflight is the first step, and MIGRATIONS_FILE is required', () => {
    const text = fs.readFileSync(DEPLOY_BOX, 'utf8');
    expect(text.indexOf('step "preflight')).toBeGreaterThan(0);
    expect(text.indexOf('step "preflight')).toBeLessThan(text.indexOf('step "stop the dev app"'));
    expect(text).toContain('MIGRATIONS_FILE="${MIGRATIONS_FILE:?');
    const r = spawnSync('bash', [DEPLOY_BOX], { encoding: 'utf8', env: { ...process.env, REF, DIST_TARBALL: 'x', DIST_SHA256: 'x', MIGRATIONS_FILE: '' } });
    expect(r.status).not.toBe(0);
  });
});

// ── 3b. The installer's own eligibility check ──────────────────────────────
// The selector checked eligibility on the runner. The installer checks it
// AGAIN, in the staged tree's own repository, and these cases drive the real
// shipped script against real git repositories to prove it. The upstream is a
// local repository reached through REPO_URL, exactly as a remote would be, so
// the ancestry is git's own answer. Nothing here touches a network, a
// database or pm2 beyond the stand-ins named below.
describe('install-dev-app.sh: the staged tree must descend from the isolation floor', () => {
  let up; let home; let f1; let f2; let f3; let tarball; let tarSha; let binDir;

  beforeEach(() => {
    up = path.join(tmp, 'upstream');
    home = path.join(tmp, 'home');
    binDir = path.join(tmp, 'ibin');
    fs.mkdirSync(up); fs.mkdirSync(home, { recursive: true });
    const git = (cmd) => sh(up, `git -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false ${cmd}`);
    git('init -q -b main');
    const commit = (name) => { fs.writeFileSync(path.join(up, name), name); git('add -A'); git(`commit -q -m ${name}`); return git('rev-parse HEAD'); };
    f1 = commit('one'); f2 = commit('two'); f3 = commit('three');
    // A fetch of an arbitrary sha needs this on the upstream side.
    sh(up, 'git config uploadpack.allowAnySHA1InWant true');

    // What the installer insists on before it clones, so that these cases
    // reach the eligibility step and not an earlier guard.
    const conf = path.join(home, '.config/episode-dev');
    fs.mkdirSync(conf, { recursive: true });
    fs.writeFileSync(path.join(conf, 'app.env'), 'X=1\n');
    fs.writeFileSync(path.join(conf, 'local-db.env'), 'Y=1\n');
    // A genuine, minimal frontend archive -- not a digest-matching non-archive.
    // The old fixture made every installer run take the fail-open branch, so
    // the member gate was never once exercised.
    fs.mkdirSync(path.join(tmp, 'delivery'), { recursive: true, mode: 0o700 });
    tarball = path.join(tmp, 'delivery', 'dist.tar.gz');
    fs.writeFileSync(tarball, tarGz(VALID_DIST));
    tarSha = crypto.createHash('sha256').update(fs.readFileSync(tarball)).digest('hex');

    // Stand-ins. `sudo` runs the command itself rather than elevating, with
    // -lc rewritten to -c so a login profile cannot replace PATH and hide
    // these; `id` reports root; `pm2` reports an empty process list.
    idDouble(binDir);  // see its definition for what it answers and why
    // Filesystem metadata for the fixture paths, and only those.
    bin(binDir, 'stat', STAT_DOUBLE);
    bin(binDir, 'pm2', 'echo "[]"');
    bin(binDir, 'node', 'echo v20.0.0');
    bin(binDir, 'npm', 'echo 10.0.0');
    // The sudo double still runs the command as this same user -- faking
    // privileged execution is not something a test may do -- but it no longer
    // CONCEALS the one boundary that matters here. With SUDO_DENY_PREFIX set it
    // refuses any command naming a path inside the protected mode-700 delivery
    // directory, which is what the real application user would hit. Narrow and
    // explicit: it models one refusal, emulates nothing else, and never reports
    // a filesystem operation as having succeeded.
    bin(binDir, 'sudo', `
      [ "$1" = "-u" ] || { echo "sudo double: expected -u, got: $*" >&2; exit 64; }
      while [ "$1" != "bash" ] && [ "$#" -gt 0 ]; do shift; done
      shift
      if [ "$1" = "-lc" ] || [ "$1" = "-c" ]; then shift; fi
      if [ -n "\${SUDO_CALLS:-}" ]; then printf '%s\\0' "$1" >> "\${SUDO_CALLS}"; fi
      if [ -n "\${SUDO_DENY_PREFIX:-}" ]; then
        case "$1" in
          *"\${SUDO_DENY_PREFIX}"*)
            echo "sudo: the application user cannot traverse \${SUDO_DENY_PREFIX} (mode 700, root-owned)" >&2
            exit 13 ;;
        esac
      fi
      exec bash -c "$1"`);
  });

  /** The live and rollback trees, so a refusal can be shown to leave them alone. */
  const liveTrees = () => {
    for (const d of ['episode-metadata', 'episode-metadata.prev']) {
      fs.mkdirSync(path.join(home, d), { recursive: true });
      fs.writeFileSync(path.join(home, d, 'MARKER'), d);
    }
    return snapshot(home);
  };

  /** The evidence file the workflow delivers, over the digest-checked channel. */
  // Written where the installer insists on reading it from: the protected
  // directory, as `delivered`. A case that wants an application-writable or
  // symlinked input passes evidencePath instead.
  const evidenceFile = (over = {}) => {
    const f = {
      selected_revision: over.ref === undefined ? f3 : over.ref,
      isolation_floor: over.floor === undefined ? f1 : over.floor,
      validation_workflow: '.github/workflows/validate.yml',
      validation_event: 'push',
      validation_branch: 'main',
      validation_run_id: '4242',
      validated_head: over.head === undefined ? (over.ref === undefined ? f3 : over.ref) : over.head,
      required_checks: 'Tests=success,Route Validation=success,Cost Exposure Audit=success',
      deploy_attempt_id: 'attempt-1',
      ...over.fields,
    };
    const body = Object.entries(f).map(([k, v]) => `${k}=${v}`).join('\n') + '\n'
      + (over.complete === false ? '' : 'evidence_complete=1\n') + (over.extra || '');
    // Delivered where the installer requires it: inside the protected
    // directory, as `delivered`, owned by whoever runs the tests.
    const d = evDir();
    const file = path.join(d, 'delivered');
    if (fs.lstatSync(file, { throwIfNoEntry: false })) fs.rmSync(file, { force: true });
    fs.writeFileSync(file, over.empty ? '' : body, { mode: 0o600 });
    return file;
  };

  // A directory the harness owns, standing in for the owner-provisioned,
  // privileged-user-owned one. Created fresh per case so a test can break it.
  // ── Synthetic filesystem metadata ────────────────────────────────────────
  //
  // The installer's ownership predicate walks every directory from the
  // evidence store up to `/` and requires each to be owned by the privileged
  // user running it and not group- or world-writable. That is satisfiable
  // only by root on a real filesystem -- `/` is root-owned and `/tmp` is
  // world-writable -- so an unprivileged test process can never reach the
  // installer's evidence step. That is a property of the production contract,
  // not a defect in it, and it is not relaxed here.
  //
  // Instead the `stat` command double answers for explicitly listed fixture
  // paths and their necessary ancestors, and ONLY those: a path inside the
  // fixture root that is not listed fails the request loudly, and a path
  // outside it is answered by the real stat. Ownership and permissions are
  // modelled separately, so a case can vary one without the other. The
  // predicate itself, and its control flow, are untouched -- what is
  // simulated is the filesystem it reads, not its verdict.
  //
  // This establishes that the predicate accepts and refuses the conditions it
  // is meant to. It establishes NOTHING about any real deployment filesystem.
  /** Write the metadata map for this fixture; `over` varies specific paths. */
  const fsMeta = (over = {}) => {
    const f = path.join(tmp, 'fs-meta.tsv');
    fs.writeFileSync(f, fsRows(tmp, path.join(tmp, 'eligibility-store'), over));
    return f;
  };

  /**
   * Every directory validate_eligibility_dir walks, in a group that is not an
   * application group and not the privileged group -- each path written out,
   * not applied by a rule. The directory gate still runs unchanged and still
   * refuses an application group; it simply has nothing to refuse here, so a
   * case can go on to the privileged-record-group decision behind it.
   *
   * The record files keep the privileged group, because that is what a
   * successful numeric chown leaves behind; only the directories move.
   */
  const dirsInNonAppGroup = (over = {}) => {
    const store = path.join(tmp, 'eligibility-store');
    return fsMeta({
      '/': [UID, 'other', '755', NON_APP_GID],
      '/tmp': [UID, 'other', '755', NON_APP_GID],
      [tmp]: [UID, 'other', '755', NON_APP_GID],
      [store]: [UID, 'other', '700', NON_APP_GID],
      ...over,
    });
  };

  const evDir = () => {
    const d = path.join(tmp, 'eligibility-store');
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    fs.chmodSync(d, 0o700);
    return d;
  };
  const recordPath = (name) => path.join(tmp, 'eligibility-store', name);

  /**
   * `dist`: raw bytes for the frontend archive; `distSha`: a digest to declare
   * instead of the file's own, for the substitution case. The archive is
   * written beside the default so the delivery directory keeps the protected
   * metadata the fixture models for it.
   */
  function runInstaller({ ref, floor, rounds = '10', step = '50', evidence, eligDir, evidencePath, meta, checkpointDir, ids = {}, dist, distSha, denyPrefix }) {
    const dp = tarball; let ds = tarSha;
    if (dist !== undefined) {
      // Overwrites the default archive at its one modelled path. Each case gets
      // a fresh tmp, so no case sees another's bytes.
      fs.writeFileSync(dp, dist);
      ds = crypto.createHash('sha256').update(fs.readFileSync(dp)).digest('hex');
    }
    if (distSha !== undefined) ds = distSha;
    const r = spawnSync('bash', [INSTALLER], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH}`,
        REF: ref,
        ISOLATION_FLOOR_SHA: floor,
        ELIGIBILITY_EVIDENCE: evidence === undefined ? evidenceFile({ ref, floor }) : evidence,
        ...(eligDir === null ? {} : { ELIGIBILITY_DIR: eligDir === undefined ? evDir() : eligDir }),
        ...(evidencePath === undefined ? {} : { ELIGIBILITY_EVIDENCE: evidencePath }),
        ...(meta === null ? {} : { FS_META_MAP: meta === undefined ? fsMeta() : meta, FS_META_ROOT: tmp }),
        REPO_URL: up,
        HOME_DIR: home,
        APP_USER: 'tester',
        DIST_TARBALL: dp,
        DIST_SHA256: ds,
        MIN_MEM_MIB: '0',
        MIN_FREE_MIB: '0',
        FLOOR_DEEPEN_ROUNDS: rounds,
        FLOOR_DEEPEN_STEP: step,
        DEPLOY_ATTEMPT_ID: 'attempt-1',
        EXECUTION_ID: 'exec-1',
        ...(checkpointDir === undefined ? {} : { CHECKPOINT_DIR: checkpointDir }),
        // The application user is barred from the protected delivery directory
        // in EVERY case, so a design that needs it to reach in there fails here.
        SUDO_CALLS: path.join(tmp, 'sudo-calls'),
        SUDO_DENY_PREFIX: denyPrefix === undefined ? path.join(tmp, 'delivery', 'dist-unpack') : denyPrefix,
        ...ids,   // ID_NO_APP_UID, ID_APP_GROUPS, ID_PRIV_GID, ... see idDouble
      },
    });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  }

  test('an unconfigured floor refuses before the root check, so nothing is inspected at all', () => {
    const before = liveTrees();
    const r = spawnSync('bash', [INSTALLER], {
      encoding: 'utf8',
      env: { ...process.env, REF: f3, REPO_URL: up, HOME_DIR: home, DIST_TARBALL: tarball, DIST_SHA256: tarSha, ISOLATION_FLOOR_SHA: '' },
    });
    expect(r.status).not.toBe(0);
    expect(`${r.stdout}${r.stderr}`).toContain('set ISOLATION_FLOOR_SHA to the owner-configured isolation revision floor');
    expect(snapshot(home)).toEqual(before);
  });

  test.each([
    ['a short sha', 'abc1234'],
    ['an uppercase sha', 'A'.repeat(40)],
    ['a branch name', 'main'],
  ])('a malformed floor refuses before the clone: %s', (_label, floor) => {
    const before = liveTrees();
    const r = runInstaller({ ref: f3, floor });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('ISOLATION_FLOOR_SHA must be a full, lowercase, 40-character commit sha');
    expect(r.out).not.toContain('== clone');
    expect(snapshot(home)).toEqual(before);
  });

  test('a staged revision that descends from the floor passes, and the evidence is written', () => {
    const r = runInstaller({ ref: f3, floor: f1 });
    expect(r.out).toContain(`== eligibility: ${f3.slice(0, 12)} must descend from the isolation floor ${f1.slice(0, 12)}`);
    expect(r.out).toContain(`${f3.slice(0, 12)} descends from ${f1.slice(0, 12)}`);
    expect(r.out).toContain('.github/workflows/validate.yml run 4242 (push on main) validated');
    const rec = fs.readFileSync(recordPath('staged'), 'utf8');
    expect(rec).toContain(`deploy_ref=${f3}`);
    expect(rec).toContain(`isolation_floor=${f1}`);
    expect(rec).toContain('attempt_id=attempt-1');
    expect(rec).toContain('execution_id=exec-1');
    // The CI verification is copied from the delivered evidence, not invented.
    expect(rec).toContain('validation_run_id=4242');
    expect(rec).toContain(`validated_head=${f3}`);
    expect(rec).toContain('required_checks=Tests=success,Route Validation=success,Cost Exposure Audit=success');
    // record_complete is written last, so its presence means the whole record is there.
    expect(rec.trim().split('\n').pop()).toBe('record_complete=1');
  });

  test('the floor itself is eligible', () => {
    const r = runInstaller({ ref: f1, floor: f1 });
    expect(r.out).toContain(`${f1.slice(0, 12)} descends from ${f1.slice(0, 12)}`);
    expect(fs.existsSync(recordPath('staged'))).toBe(true);
  });

  test('a staged revision older than the floor is refused, and no tree is swapped or recorded', () => {
    const before = liveTrees();
    const r = runInstaller({ ref: f1, floor: f3 });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain(`ELIGIBILITY REFUSED: ${f1.slice(0, 12)} could not be shown to descend from the isolation floor ${f3.slice(0, 12)}`);
    expect(r.out).toContain('is NOT installed. Nothing was migrated, checkpointed or swapped');
    expect(r.out).not.toContain('== swap trees');
    expect(fs.existsSync(recordPath('staged'))).toBe(false);
    // The live tree and the rollback tree are exactly as they were.
    expect(snapshot(home)).toEqual(before);
  });

  test('ancestry that cannot be established within the bounded rounds refuses rather than passing', () => {
    const before = liveTrees();
    const r = runInstaller({ ref: f3, floor: f1, rounds: '1', step: '1' });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('ELIGIBILITY REFUSED');
    expect(r.out).toContain('within 1 deepening round(s)');
    expect(fs.existsSync(recordPath('staged'))).toBe(false);
    expect(snapshot(home)).toEqual(before);
    // And the same revision and floor DO pass once the rounds are enough,
    // so this case is about the bound and not about the ancestry.
    expect(runInstaller({ ref: f3, floor: f1 }).out).toContain('descends from');
  });

  // ── The record's own ownership, group and mode ─────────────────────────
  describe('the eligibility record is given privileged ownership before it counts', () => {
    test('owner and group are assigned numerically, with no passwd entry needed for the effective uid', () => {
      // The whole point of the correction: the assignment resolves the group
      // on its own, from getegid(), instead of asking chown to look the
      // owner's login group up in a password database that need not have an
      // entry for this uid at all.
      const text = fs.readFileSync(INSTALLER, 'utf8');
      expect(text).toContain('gid="$(id -g 2>/dev/null || true)"');
      // Both operands explicitly numeric. The leading + forces chown to read
      // each as an id: without it chown resolves a name first, so an account
      // or group literally named "0" would take precedence over the id.
      expect(text).toContain('chown -- "+${EUID}:+${gid}" "$f"');
      // Neither older form survives in the executable lines -- not the
      // password-database colon, and not the bare unprefixed pair. Both
      // survive in the comments that explain why, so this compares code.
      const code = text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
      expect(code).not.toContain('chown "$EUID:"');
      expect(code).not.toContain('chown -- "${EUID}:${gid}"');
      // And it is a real numeric assignment the installer then reads back.
      expect(text).toContain("group=\"$(stat -c '%g' \"$f\" 2>/dev/null || true)\"");
    });

    test('the privileged group is established separately, and is never the application group', () => {
      const text = fs.readFileSync(INSTALLER, 'utf8');
      const fn = text.slice(text.indexOf('privileged_gid() {'), text.indexOf('assign_privileged_record() {'));
      // The identity is resolved before the group is accepted, and the
      // exclusion runs over the application's WHOLE group set -- primary and
      // supplementary -- not against a single primary gid as it once did.
      expect(fn).toContain('resolve_app_identity');
      expect(fn).toContain('is_app_group "$gid"');
      expect(fn).not.toContain('appgid=');
      const ident = text.slice(text.indexOf('resolve_app_identity() {'), text.indexOf('is_app_group() {'));
      expect(ident).toContain('gs="$(id -G "$APP_USER" 2>/dev/null || true)"');
      // A non-numeric or unresolvable group refuses rather than defaulting.
      expect(fn).toContain('could not be resolved numerically');
    });

    test('a successful install leaves the record owned, grouped and moded as the policy requires', () => {
      const r = runInstaller({ ref: f3, floor: f1 });
      expect(r.out).toContain('descends from');
      const rec = recordPath('staged');
      expect(fs.existsSync(rec)).toBe(true);
      const st = fs.statSync(rec);
      expect(st.uid).toBe(UID);
      expect(st.gid).toBe(GID);
      expect(st.mode & 0o777).toBe(0o600);
      expect(st.uid).not.toBe(APP_UID);
      expect(st.gid).not.toBe(APP_GID);
    });

    test('an ownership assignment that cannot be verified refuses, and no record is accepted', () => {
      // The read-back is told the file ended up owned by someone else. The
      // installer must refuse rather than rotate it into place.
      const r = runInstaller({
        ref: f3,
        floor: f1,
        meta: fsMeta({ [recordPath('staged.new')]: [APP_UID, 'root', '600'] }),
      });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('OWNERSHIP REFUSED');
      expect(r.out).toContain('not the privileged installer user');
      expect(r.out).toContain('EVIDENCE REFUSED: the eligibility record could not be given privileged ownership');
      expect(fs.existsSync(recordPath('staged'))).toBe(false);
      expect(fs.existsSync(recordPath('staged.new'))).toBe(false);
    });

    test('a record left in the wrong group refuses', () => {
      const r = runInstaller({
        ref: f3,
        floor: f1,
        meta: fsMeta({ [recordPath('staged.new')]: [UID, 'root', '600', APP_GID] }),
      });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain(`is in group ${APP_GID}, not the privileged group ${GID}`);
      expect(fs.existsSync(recordPath('staged'))).toBe(false);
    });

    test('a record left readable beyond the privileged user refuses', () => {
      const r = runInstaller({
        ref: f3,
        floor: f1,
        meta: fsMeta({ [recordPath('staged.new')]: [UID, 'root', '644'] }),
      });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('has mode 644, not 600');
      expect(fs.existsSync(recordPath('staged'))).toBe(false);
    });

    // §D -- application identity, each failure mode on its own.
    test('an unresolvable application uid refuses: the exclusion is not skipped', () => {
      const r = runInstaller({ ref: f3, floor: f1, ids: { ID_NO_APP_UID: '1' } });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain("IDENTITY REFUSED: the application user 'tester' has no resolvable numeric uid");
      expect(fs.existsSync(recordPath('staged'))).toBe(false);
    });

    test('an unresolvable application primary gid refuses', () => {
      const r = runInstaller({ ref: f3, floor: f1, ids: { ID_NO_APP_GID: '1' } });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain("has no resolvable numeric primary gid");
      expect(fs.existsSync(recordPath('staged'))).toBe(false);
    });

    test('an unresolvable supplementary group list refuses', () => {
      const r = runInstaller({ ref: f3, floor: f1, ids: { ID_NO_APP_GROUPS: '1' } });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('has no resolvable group list');
      expect(fs.existsSync(recordPath('staged'))).toBe(false);
    });

    test('a malformed group list refuses rather than being parsed loosely', () => {
      const r = runInstaller({ ref: f3, floor: f1, ids: { ID_APP_GROUPS: `${APP_GID} wheel` } });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('has a non-numeric group list');
      expect(fs.existsSync(recordPath('staged'))).toBe(false);
    });

    test('a non-numeric application uid refuses', () => {
      const r = runInstaller({ ref: f3, floor: f1, ids: { ID_APP_UID: 'tester' } });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('has no resolvable numeric uid');
    });

    test("the application's PRIMARY group cannot be the privileged group", () => {
      // D.2(2). The privileged user's own group IS the application's primary
      // group here, so privileged_gid must refuse its own getegid().
      //
      // The record directory sits in a non-application group so the directory
      // gate -- which refuses any application group, this one included -- has
      // nothing to refuse and the decision behind it is reached. The gate is
      // not disabled, weakened or bypassed: it runs and passes.
      const r = runInstaller({
        ref: f3,
        floor: f1,
        meta: dirsInNonAppGroup(),
        ids: { ID_APP_GID: String(GID), ID_APP_GROUPS: `${GID}` },
      });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain(`OWNERSHIP REFUSED: the privileged group (gid ${GID}) is one of the application user's groups`);
      // Reached the record, and refused there -- not short-circuited earlier.
      expect(r.out).toContain('== eligibility record location');
      expect(r.out).not.toContain('ELIGIBILITY REFUSED');
      expect(fs.existsSync(recordPath('staged'))).toBe(false);
    });

    test("the application's SUPPLEMENTARY group cannot be the privileged group either", () => {
      // D.2(3). The gap the name-based check missed completely: the
      // application's PRIMARY group differs from the privileged group, and the
      // application is still a member of it through a supplementary group.
      const r = runInstaller({
        ref: f3,
        floor: f1,
        meta: dirsInNonAppGroup(),
        ids: { ID_APP_GROUPS: `${APP_GID} ${GID}` },
      });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain(`OWNERSHIP REFUSED: the privileged group (gid ${GID}) is one of the application user's groups`);
      expect(r.out).toContain('== eligibility record location');
      expect(r.out).not.toContain('ELIGIBILITY REFUSED');
      expect(fs.existsSync(recordPath('staged'))).toBe(false);
    });

    test('the directory gate is still live in that configuration', () => {
      // The companion to the two above: with the SAME non-application
      // directory group, putting that group into the application's set makes
      // the gate refuse again. So the two cases above pass the gate because
      // it accepted them, not because anything switched it off.
      const r = runInstaller({
        ref: f3,
        floor: f1,
        meta: dirsInNonAppGroup(),
        ids: { ID_APP_GROUPS: `${APP_GID} ${NON_APP_GID}` },
      });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain(`is group-owned by an application group (gid ${NON_APP_GID})`);
      expect(fs.existsSync(recordPath('staged'))).toBe(false);
    });

    test('a directory in an application supplementary group refuses', () => {
      const store = path.join(tmp, 'eligibility-store');
      const r = runInstaller({
        ref: f3,
        floor: f1,
        meta: fsMeta({ [store]: [UID, 'root', '700', APP_SUPP_GID] }),
      });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain(`is group-owned by an application group (gid ${APP_SUPP_GID})`);
    });

    test('the group check does not depend on the group being NAMED like the user', () => {
      // The old check compared stat %G with $APP_USER, so it only ever fired
      // under the ubuntu:ubuntu convention. Here the application's group is
      // named nothing like the user, and the numeric check still fires.
      const store = path.join(tmp, 'eligibility-store');
      const r = runInstaller({
        ref: f3,
        floor: f1,
        meta: fsMeta({ [store]: [UID, 'webdata', '700', APP_GID] }),
      });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain(`is group-owned by an application group (gid ${APP_GID})`);
      // And the refusal is NOT the old name comparison.
      expect(r.out).not.toContain('group-owned by the application user');
    });

    test('a directory owned by the application user refuses by numeric uid', () => {
      const store = path.join(tmp, 'eligibility-store');
      const r = runInstaller({
        ref: f3,
        floor: f1,
        meta: fsMeta({ [store]: [UID, 'root', '700'] }),
        ids: { ID_APP_UID: String(UID) },
      });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('is owned by the application user');
    });

    test('the chown operands are explicitly numeric in both paths', () => {
      for (const f of [INSTALLER, DEPLOY_BOX]) {
        const text = fs.readFileSync(f, 'utf8');
        expect(text).toContain('chown -- "+${EUID}:+${gid}" "$f"');
        const code = text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
        expect(code).not.toMatch(/chown "\$EUID:"/);
        expect(code).not.toMatch(/chown -- "\$\{EUID\}:\$\{gid\}"/);
      }
    });

    test('a failed ownership assignment cleans the staged tree through clean_stage', () => {
      // §C.4: the same validated mechanism, and a diagnostic that says which
      // of removal or refusal happened -- not that nothing changed.
      const staged = path.join(home, 'episode-metadata.next');
      const r = runInstaller({
        ref: f3,
        floor: f1,
        meta: fsMeta({ [recordPath('staged.new')]: [APP_UID, 'root', '600'] }),
      });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('OWNERSHIP REFUSED');
      expect(r.out).toContain('the database was not migrated and the staged tree was not activated');
      expect(r.out).toContain('The staged tree was removed.');
      expect(r.out).not.toContain('nothing was migrated or changed');
      expect(fs.existsSync(staged)).toBe(false);
      expect(fs.existsSync(recordPath('staged'))).toBe(false);
    });

    test('a failed ownership assignment with an unsafe cleanup target keeps the protected location', () => {
      const staged = path.join(home, 'episode-metadata.next');
      const r = runInstaller({
        ref: f3,
        floor: f1,
        checkpointDir: path.join(staged, 'checkpoints'),
        meta: fsMeta({ [recordPath('staged.new')]: [APP_UID, 'root', '600'] }),
      });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('cleanup skipped');
      expect(r.out).toContain('was NOT removed -- cleanup refused it');
      expect(fs.existsSync(staged)).toBe(true);
      fs.rmSync(staged, { recursive: true, force: true });
    });

    test('the orchestrator stops rather than ignoring a failed assignment', () => {
      // It used to swallow the failure and rely on the digest. A digest
      // establishes content, not who may rewrite it.
      const text = fs.readFileSync(DEPLOY_BOX, 'utf8');
      expect(text).not.toContain('chown "$EUID:"');
      expect(text).toContain('assign_privileged_record "${ELIGIBILITY_DIR}/delivered.new"');
      expect(text).toContain('could not be given privileged ownership');
      // And the assignment is established BEFORE the copy becomes the record.
      expect(text.indexOf('assign_privileged_record "${ELIGIBILITY_DIR}/delivered.new"'))
        .toBeLessThan(text.indexOf('mv -f "${ELIGIBILITY_DIR}/delivered.new"'));
    });
  });

  // ── The delivered CI evidence ──────────────────────────────────────────
  test('no delivered evidence refuses, and the staged tree is not left behind', () => {
    // The record is where it must be, and empty: nothing was delivered. The
    // location and ownership gates are satisfied, so this reaches the
    // emptiness refusal rather than stopping short of it.
    const before = liveTrees();
    const r = runInstaller({ ref: f3, floor: f1, evidence: evidenceFile({ ref: f3, floor: f1, empty: true }) });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('EVIDENCE REFUSED: no eligibility evidence was delivered');
    expect(r.out).toContain('nothing was migrated or changed');
    expect(fs.existsSync(path.join(home, 'episode-metadata.next'))).toBe(false);
    expect(snapshot(home)).toEqual(before);
  });

  test('evidence offered from anywhere but the protected path refuses, whatever it says', () => {
    // A DIFFERENT property from the one above: the contents are valid and
    // complete, and it is refused for where it came from.
    const before = liveTrees();
    const elsewhere = path.join(tmp, 'no-such-evidence.txt');
    fs.writeFileSync(elsewhere, fs.readFileSync(evidenceFile({ ref: f3, floor: f1 }), 'utf8'), { mode: 0o600 });
    const r = runInstaller({ ref: f3, floor: f1, evidence: elsewhere });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('EVIDENCE REFUSED: eligibility evidence must be read from');
    expect(r.out).toContain('nothing was migrated or changed');
    expect(fs.existsSync(path.join(home, 'episode-metadata.next'))).toBe(false);
    expect(snapshot(home)).toEqual(before);
  });

  test.each([
    ['empty evidence', { empty: true }, 'no eligibility evidence was delivered'],
    ['an incomplete record', { complete: false }, 'the delivered evidence is incomplete, duplicated or unreadable'],
    // A duplicated completeness marker is not a marker: the field has two
    // values, so it has none, and the record is refused as unreadable.
    ['a duplicated completeness marker', { extra: 'evidence_complete=1\n' }, 'the delivered evidence is incomplete, duplicated or unreadable'],
    // A duplicated revision is the same property applied to a different
    // field. The field yields NO value, which is why the refusal names an
    // empty revision rather than either of the two that were written.
    // (the table is built before the fixture revisions exist, so the expected
    // text asserts the empty value without naming the revision)
    ['a contradictory duplicated revision', { extra: `selected_revision=${'9'.repeat(40)}\n` }, 'the evidence is for , not '],
    ['no qualifying run', { fields: { validation_run_id: '' } }, 'names no qualifying validation run'],
    ['a non-numeric run id', { fields: { validation_run_id: 'latest' } }, 'names no qualifying validation run'],
    ['no workflow', { fields: { validation_workflow: '' } }, "names validation workflow '', not .github/workflows/validate.yml"],
    ['no event', { fields: { validation_event: '' } }, "names validation event '', not push"],
    ['no branch', { fields: { validation_branch: '' } }, "names validation branch '', not main"],
    ['no check conclusions', { fields: { required_checks: '' } }, 'records no required-check conclusions'],
    // Each of these supplies the COMPLETE required set, with only the
    // intended check not a pass, so the refusal is about that check and not
    // about the size of the list. The short-list case is its own test below.
    ['a failed check', { fields: { required_checks: 'Tests=failure,Route Validation=success,Cost Exposure Audit=success' } }, "does not record exactly one 'Tests=success'"],
    ['a cancelled check', { fields: { required_checks: 'Tests=cancelled,Route Validation=success,Cost Exposure Audit=success' } }, "does not record exactly one 'Tests=success'"],
    ['a check with no conclusion', { fields: { required_checks: 'Tests=none,Route Validation=success,Cost Exposure Audit=success' } }, "does not record exactly one 'Tests=success'"],
  ])('evidence that does not establish CI refuses: %s', (_label, over, expected) => {
    const before = liveTrees();
    const r = runInstaller({ ref: f3, floor: f1, evidence: evidenceFile({ ref: f3, floor: f1, ...over }) });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain(expected);
    expect(fs.existsSync(recordPath('staged'))).toBe(false);
    expect(snapshot(home)).toEqual(before);
  });

  test('evidence for another revision, head, floor or attempt refuses', () => {
    const other = '7'.repeat(40);
    expect(runInstaller({ ref: f3, floor: f1, evidence: evidenceFile({ ref: other, floor: f1 }) }).out)
      .toContain(`the evidence is for ${other.slice(0, 12)}, not ${f3.slice(0, 12)}`);
    expect(runInstaller({ ref: f3, floor: f1, evidence: evidenceFile({ ref: f3, floor: f1, head: other }) }).out)
      .toContain(`the validated head in the evidence is ${other.slice(0, 12)}, not ${f3.slice(0, 12)}`);
    expect(runInstaller({ ref: f3, floor: f1, evidence: evidenceFile({ ref: f3, floor: f2 }) }).out)
      .toContain(`produced against floor ${f2.slice(0, 12)}, not the configured ${f1.slice(0, 12)}`);
    expect(runInstaller({ ref: f3, floor: f1, evidence: evidenceFile({ ref: f3, floor: f1, fields: { deploy_attempt_id: 'someone-elses-attempt' } }) }).out)
      .toContain("belongs to deployment attempt 'someone-elses-attempt', not attempt-1");
  });

  test.each([
    ['only an unrelated successful check', 'Lint=success', 'not the 3 this deployment requires'],
    ['three unrelated successful checks', 'Lint=success,Build=success,Docs=success', "does not record exactly one 'Tests=success'"],
    ['a substituted check', 'Tests=success,Route Validation=success,ESLint=success', "does not record exactly one 'Cost Exposure Audit=success'"],
    ['a missing check', 'Tests=success,Route Validation=success', 'not the 3 this deployment requires'],
    // Checked name by name in order, so a doubled Tests is caught at Tests --
    // the list is the right length, and still not the required set.
    ['a duplicated check', 'Tests=success,Tests=success,Route Validation=success', "does not record exactly one 'Tests=success'"],
    ['an extra check beside the three', 'Tests=success,Route Validation=success,Cost Exposure Audit=success,Lint=success', 'not the 3 this deployment requires'],
  ])('a list that is not exactly the required check set is refused: %s', (_label, checks, expected) => {
    const before = liveTrees();
    const r = runInstaller({ ref: f3, floor: f1, evidence: evidenceFile({ ref: f3, floor: f1, fields: { required_checks: checks } }) });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain(expected);
    expect(fs.existsSync(recordPath('staged'))).toBe(false);
    expect(snapshot(home)).toEqual(before);
  });

  test.each([
    ['the wrong workflow', { validation_workflow: '.github/workflows/other.yml' }, 'names validation workflow'],
    ['the wrong event', { validation_event: 'workflow_dispatch' }, 'names validation event'],
    ['the wrong branch', { validation_branch: 'dev' }, 'names validation branch'],
  ])('evidence with %s is refused', (_label, fields, expected) => {
    const r = runInstaller({ ref: f3, floor: f1, evidence: evidenceFile({ ref: f3, floor: f1, fields }) });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain(expected);
  });

  test('without an attempt identity the installer refuses rather than approving itself', () => {
    const before = liveTrees();
    const r = spawnSync('bash', [INSTALLER], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH}`,
        REF: f3,
        ISOLATION_FLOOR_SHA: f1,
        ELIGIBILITY_EVIDENCE: evidenceFile({ ref: f3, floor: f1 }),
        REPO_URL: up,
        HOME_DIR: home,
        APP_USER: 'tester',
        DIST_TARBALL: tarball,
        DIST_SHA256: tarSha,
        MIN_MEM_MIB: '0',
        MIN_FREE_MIB: '0',
      },
    });
    expect(r.status).not.toBe(0);
    expect(`${r.stdout}${r.stderr}`).toContain('set DEPLOY_ATTEMPT_ID to the authorized deployment attempt');
    expect(snapshot(home)).toEqual(before);
  });

  // §H — the build job cannot determine what is packaged as trusted code.
  describe('trusted control code is separated from the selected application', () => {
    const WF = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy-dev.yml'), 'utf8');
    const wf = () => yaml.load(WF);

    test('the build job neither checks out nor packages trusted control code', () => {
      const build = wf().jobs.build;
      const text = JSON.stringify(build);
      // No tooling checkout, no script copy, no evidence, no digest manifest.
      expect(text).not.toContain('tooling');
      expect(text).not.toContain('install-dev-app.sh');
      expect(text).not.toContain('deploy-dev-box.sh');
      expect(text).not.toContain('checkpoint-local-db.sh');
      expect(text).not.toContain('eligibility');
      expect(text).not.toContain('SHA256SUMS');
      // It uploads the frontend artifact and nothing else.
      const upload = build.steps.find((x) => x.uses && x.uses.includes('upload-artifact'));
      expect(upload.with.path).toBe('out/dist.tar.gz');
    });

    test('the deploy job obtains control code from the dispatched revision, not the selected one', () => {
      const deploy = wf().jobs.deploy;
      const checkouts = deploy.steps.filter((x) => x.uses && x.uses.includes('actions/checkout'));
      const tooling = checkouts.find((x) => x.with.path === 'tooling');
      expect(tooling.with.ref).toBe('${{ github.sha }}');
      expect(tooling.with['sparse-checkout']).toBe('scripts/dev-db');
      // The selected revision is present for its migration filenames only.
      const app = checkouts.find((x) => x.with.path === 'app');
      expect(app.with.ref).toBe('${{ needs.select.outputs.sha }}');
      expect(app.with['sparse-checkout']).toBe('src/migrations');
      // And the deploy job runs none of the application's own tooling.
      expect(deploy.steps.some((x) => x.uses && x.uses.includes('setup-node'))).toBe(false);
      for (const st of deploy.steps) {
        if (st.run) expect(st.run).not.toMatch(/(^|[^a-z])(npm|yarn|pnpm|npx) /);
      }
      // Checkouts precede the download: checkout cleans the path it targets.
      const idx = (f) => deploy.steps.findIndex(f);
      expect(idx((x) => x.with && x.with.path === 'tooling'))
        .toBeLessThan(idx((x) => x.uses && x.uses.includes('download-artifact')));
    });

    test('the eligibility evidence is constructed from the approved Select outputs', () => {
      const deploy = wf().jobs.deploy;
      const asm = deploy.steps.find((x) => x.id === 'assemble');
      // Every evidence value comes from the select job.
      for (const k of ['SEL_SHA', 'SEL_FLOOR', 'SEL_WORKFLOW', 'SEL_EVENT', 'SEL_BRANCH', 'SEL_RUN_ID', 'SEL_VALIDATED_HEAD', 'SEL_CHECKS']) {
        expect(asm.env[k]).toMatch(/^\$\{\{ needs\.select\.outputs\./);
      }
      expect(asm.run).toContain('> out/eligibility.txt');
      // ...and the digests the box verifies are computed in this job too.
      expect(asm.run).toContain('| tee SHA256SUMS');
      expect(asm.run).toContain("echo \"dist_sha=$(sha256sum out/dist.tar.gz");
      expect(WF).toContain('DIST_SHA: ${{ steps.assemble.outputs.dist_sha }}');
      expect(WF).not.toContain('needs.build.outputs');
    });

    test('unexpected artifact contents cannot substitute a trusted control file', () => {
      const asm = wf().jobs.deploy.steps.find((x) => x.id === 'assemble');
      // The artifact lands apart from the delivery set...
      const dl = wf().jobs.deploy.steps.find((x) => x.uses && x.uses.includes('download-artifact'));
      expect(dl.with.path).toBe('artifact');
      // ...anything but the tarball refuses...
      expect(asm.run).toContain('ARTIFACT REFUSED');
      expect(asm.run).toContain("! -name dist.tar.gz");
      // ...exactly one file is taken from it, by name, and never extracted...
      expect(asm.run).toContain('cp artifact/dist.tar.gz out/dist.tar.gz');
      expect(asm.run).not.toMatch(/tar .*-x/);
      // ...and the trusted scripts are copied only from the tooling checkout.
      const copies = asm.run.split('\n').filter((l) => /^\s*cp /.test(l));
      expect(copies).toHaveLength(2);
      expect(copies[1]).toContain('tooling/scripts/dev-db/');
      expect(copies[1]).not.toContain('artifact/');
      // The restore script is still not delivered. The step NAMES it, in the
      // comment that promises it is not copied, so the executable lines are
      // what must be free of it -- the same comparison the delivery test
      // makes, rather than a text search that the promise itself defeats.
      const executable = asm.run.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
      expect(executable).not.toContain('restore-local-db.sh');
      expect(asm.run).toContain('restore-local-db.sh is NOT copied');
    });
  });

  // §C — the delivered evidence INPUT, as distinct from the stored record.
  describe('the delivered evidence input must itself be protected', () => {
    test('an application-writable input path refuses', () => {
      // A file the application user could replace: in its own home, not in
      // the protected directory. Its contents are perfectly valid.
      const loose = path.join(home, 'eligibility.txt');
      fs.writeFileSync(loose, fs.readFileSync(evidenceFile({ ref: f3, floor: f1 }), 'utf8'));
      const before = liveTrees();
      const r = runInstaller({ ref: f3, floor: f1, evidencePath: loose });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('eligibility evidence must be read from');
      expect(r.out).toContain('delivered');
      expect(snapshot(home)).toEqual(before);
      fs.rmSync(loose, { force: true });
    });

    test('a symlinked input refuses rather than being followed', () => {
      // The link's target is valid evidence, kept outside the store. Passing
      // the path explicitly stops the fixture from replacing the link with a
      // real file, which is what previously made this case vacuous.
      const delivered = evidenceFile({ ref: f3, floor: f1 });
      const target = path.join(tmp, 'real-evidence.txt');
      fs.copyFileSync(delivered, target);
      fs.rmSync(delivered, { force: true });
      fs.symlinkSync(target, delivered);
      expect(fs.lstatSync(delivered).isSymbolicLink()).toBe(true);
      const r = runInstaller({ ref: f3, floor: f1, evidence: delivered });
      expect(r.status).not.toBe(0);
      // The DELIVERED-EVIDENCE refusal specifically. `is a symlink` alone
      // appears at five sites in the installer, so name the one that must
      // fire -- the input gate, by its full message and its path.
      expect(r.out).toContain(`== EVIDENCE REFUSED: ${delivered} is a symlink.`);
      // ...and prove it is not one of the other four. The directory walk
      // does not cover `delivered`, so if it had refused, it would have said
      // so before the input step was even announced.
      expect(r.out).toContain('== delivered eligibility evidence input');
      expect(r.out).not.toContain('on the path to the record is a symlink');
      expect(r.out).not.toContain(`ELIGIBILITY REFUSED: '${path.join(tmp, 'eligibility-store')}' is a symlink`);
      // The link's target was valid evidence and was NOT read: no record.
      expect(r.out).not.toContain('validated');
      expect(fs.existsSync(recordPath('staged'))).toBe(false);
      fs.rmSync(delivered, { force: true });
    });

    test('a group- or world-writable input refuses', () => {
      const f = evidenceFile({ ref: f3, floor: f1 });
      const r = runInstaller({ ref: f3, floor: f1, meta: fsMeta({ [f]: [UID, 'root', '666'] }) });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('is group- or world-writable (mode 666)');
    });

    test('an input owned by the application user refuses', () => {
      const f = evidenceFile({ ref: f3, floor: f1 });
      const r = runInstaller({ ref: f3, floor: f1, meta: fsMeta({ [f]: [APP_UID, 'root', '600'] }) });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('is not owned by the privileged installer user');
    });

    test('valid evidence in the protected location is accepted', () => {
      // The positive counterpart: correct location, ownership and mode, so
      // the installer reads it and reports what it found.
      const r = runInstaller({ ref: f3, floor: f1 });
      expect(r.out).toContain('read from the protected directory, owned by the privileged user, not group- or world-writable, not a symlink');
      expect(r.out).toContain('validate.yml run 4242 (push on main)');
      expect(r.out).toContain('Tests=success,Route Validation=success,Cost Exposure Audit=success');
    });

    test('a matching attempt id does not make application-supplied evidence an approval', () => {
      // Everything about this evidence is correct, the attempt included. It
      // is refused on where it came from, not on what it says.
      const loose = path.join(home, 'forged-but-correct.txt');
      fs.writeFileSync(loose, fs.readFileSync(evidenceFile({ ref: f3, floor: f1 }), 'utf8'));
      const r = runInstaller({ ref: f3, floor: f1, evidencePath: loose });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('eligibility evidence must be read from');
      expect(r.out).not.toContain('record_complete');
      fs.rmSync(loose, { force: true });
    });

    test('the orchestrator verifies the delivered digest and reads only its protected copy', () => {
      const box = fs.readFileSync(DEPLOY_BOX, 'utf8');
      expect(box).toContain('ELIGIBILITY_SHA256="${ELIGIBILITY_SHA256:?');
      expect(box).toContain('the delivered evidence does not match the digest the workflow computed');
      expect(box).toContain('ELIGIBILITY_EVIDENCE="${ELIGIBILITY_DIR}/delivered"');
      expect(box).toContain('the protected copy of the evidence does not match its digest');
      // The digest is checked before the copy, and the copy before the read.
      expect(box.indexOf('the delivered evidence does not match the digest'))
        .toBeLessThan(box.indexOf('ELIGIBILITY_EVIDENCE="${ELIGIBILITY_DIR}/delivered"'));
      // And the workflow supplies that digest from the deploy job's own sums.
      expect(fs.readFileSync(path.join(ROOT, '.github/workflows/deploy-dev.yml'), 'utf8'))
        .toContain("ELIGIBILITY_SHA256='$ELIG_SHA'");
    });

    // ── §D: the frontend archive ────────────────────────────────────────
    // Behavioural, against the real installer and genuine archives built byte
    // by byte. Nothing here extracts an archive outside a temporary fixture
    // tree, and no real application file or deployment path is touched.
    describe('the frontend archive is inspected and contained', () => {
      // Each negative case must reach the ARCHIVE step. A case that refused
      // earlier would prove nothing about the archive, so every one of them
      // asserts the archive label -- and the valid case below establishes that
      // the step is reachable at all with these fixtures.
      const archive = (members, over = {}) => runInstaller({ ref: f3, floor: f1, dist: tarGz(members), ...over });

      // ── the handoff, and the boundary it must respect ────────────────
      test('the staged tree receives the content under the application identity, with protected storage barred', () => {
        // SUDO_DENY_PREFIX is active here, as in every case: the application
        // user cannot name the mode-700 extraction directory. The transfer must
        // still succeed, because the content arrives on standard input.
        const dist = path.join(home, 'episode-metadata.next/frontend/dist');
        const r = archive(VALID_DIST);
        expect(r.out).not.toContain('ARCHIVE REFUSED');
        expect(r.out).not.toContain('cannot traverse');
        expect(r.out).toContain('and verified against the validated content');
        // REAL: the bytes are on disk, in the staged destination.
        expect(fs.readFileSync(path.join(dist, 'index.html'), 'utf8')).toBe('<!doctype html><title>lala</title>');
        expect(fs.readFileSync(path.join(dist, 'assets/app.js'), 'utf8')).toBe('console.log(1)');
        expect(fs.readdirSync(dist).sort()).toEqual(['assets', 'index.html']);
      });

      test('the permission model is not a no-op: a barred path really does refuse', () => {
        // Proves the double fires rather than silently permitting everything.
        // Bar a path the handoff DOES name, and the handoff must fail.
        const r = runInstaller({
          ref: f3, floor: f1, dist: tarGz(VALID_DIST),
          denyPrefix: path.join(home, 'episode-metadata.next/frontend'),
        });
        expect(r.status).not.toBe(0);
        expect(r.out).toContain('cannot traverse');
        expect(r.out).toContain('ARCHIVE REFUSED');
        expect(fs.existsSync(path.join(home, 'episode-metadata.next/frontend/dist/index.html'))).toBe(false);
      });

      test('no privileged operation touches the staged tree on the handoff path', () => {
        // The operations this correction exists to remove, asserted absent.
        const code = fs.readFileSync(INSTALLER, 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
        const handoff = code.slice(code.indexOf('step "frontend/dist from the off-box build"'), code.indexOf('step "dev.env'));
        expect(handoff).not.toMatch(/^\s*rm -rf "\$STAGE/m);
        expect(handoff).not.toMatch(/install -d [^\n]*-o /);
        expect(handoff).not.toMatch(/install -d [^\n]*-g /);
        expect(handoff).not.toMatch(/chmod -R/);
        expect(handoff).not.toMatch(/^\s*cp -a/m);
        expect(handoff).not.toMatch(/chown/);
        // Root reads nothing in the staged tree to compare the destination.
        expect(handoff).not.toMatch(/du -sh "\$STAGE/);
        // Removal, creation and reception all happen inside as_app payloads.
        expect(handoff).toMatch(/as_app "set -euo pipefail[\s\S]*?rm -rf \\"\\\$d\/dist\\"/);
        expect(handoff).toContain('| as_app "set -euo pipefail; tar -C');
      });

      test('producer failure stops the handoff', () => {
        // An empty extraction cannot happen (index.html is checked first), so
        // producer failure is established where it can be: the manifest of a
        // destroyed source cannot be taken, and the run refuses rather than
        // transferring nothing.
        const code = fs.readFileSync(INSTALLER, 'utf8');
        expect(code).toContain('|| arch_refuse "the validated content could not be summarized before the handoff."');
        // pipefail on the producing side, so `tar -c` failing fails the pipe.
        expect(code).toMatch(/^set -euo pipefail$/m);
      });

      test('receiver failure stops the handoff, and the receiver sets pipefail itself', () => {
        // sudo runs `bash -lc`, which does NOT inherit the caller's pipefail:
        // without it an inner pipeline failure would be masked.
        const code = fs.readFileSync(INSTALLER, 'utf8');
        expect(code).toContain("as_app \"set -euo pipefail; tar -C '${STAGE}/frontend/dist' -xf -");
        expect(code).toContain('|| arch_refuse "the validated frontend content could not be transferred to the staged tree."');
        expect(code).toContain('|| arch_refuse "the transferred frontend content could not be verified by the application user."');
      });

      test('a mismatched destination refuses before anything is activated', () => {
        const code = fs.readFileSync(INSTALLER, 'utf8');
        // The authority is root's manifest of its own validated extraction.
        expect(code).toContain('EXPECT_MANIFEST="$(content_manifest "$ARCHIVE_UNPACK")"');
        expect(code).toContain('[ "$GOT_MANIFEST" = "$EXPECT_MANIFEST" ]');
        expect(code).toContain('|| arch_refuse "the transferred frontend content does not match the validated archive content."');
        // And the comparison happens before the migration step.
        expect(code.indexOf('GOT_MANIFEST')).toBeLessThan(code.indexOf('step "pending migrations'));
      });

      test('an unsafe staged destination refuses, under the application identity', () => {
        const code = fs.readFileSync(INSTALLER, 'utf8');
        expect(code).toContain("the staged frontend directory is a symlink");
        expect(code).toContain("the staged frontend/dist path is a symlink");
        // Both checks are inside the unprivileged payload, not root's own shell.
        const payload = code.slice(code.indexOf('as_app "set -euo pipefail\n  d='), code.indexOf('|| arch_refuse "the staged frontend destination'));
        expect(payload).toContain('the staged frontend directory is a symlink');
        expect(payload).toContain('mkdir -p');
      });

      test('a valid frontend archive, root entry and all, is accepted, extracted and handed to the staged tree', () => {
        const dist = path.join(home, 'episode-metadata.next/frontend/dist');
        const r = archive(VALID_DIST);
        expect(r.out).toContain('extracted under root into');
        expect(r.out).toContain('2 files, 1 directories');
        expect(r.out).not.toContain('ARCHIVE REFUSED');

        // REAL: the archive was parsed, extracted and copied. These files exist
        // on disk because the installer put them there.
        expect(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'))
          .toBe('<!doctype html><title>lala</title>');
        expect(fs.readFileSync(path.join(dist, 'assets/app.js'), 'utf8')).toBe('console.log(1)');
        expect(fs.statSync(path.join(dist, 'assets')).isDirectory()).toBe(true);
        // The './' root entry became the destination itself, not a directory
        // of that name inside it.
        expect(fs.readdirSync(dist).sort()).toEqual(['assets', 'index.html']);
        // The protected extraction directory did not survive the handoff.
        expect(fs.existsSync(path.join(tmp, 'delivery', 'dist-unpack'))).toBe(false);

        // SIMULATED: the identity alone. The harness records what was actually
        // routed through `sudo -u`, so the three handoff operations can be shown
        // to have run under the application identity rather than root's shell.
        // It does not assert, and cannot assert, that a deployment host would
        // enforce that identity -- the double runs as the same user.
        // NUL-separated: two of the three payloads are multi-line, so a newline
        // separator would split one invocation into several records.
        const calls = fs.readFileSync(path.join(tmp, 'sudo-calls'), 'utf8')
          .split('\0').filter(Boolean);
        const handoffCalls = calls.filter((c) => c.includes('frontend'));
        expect(handoffCalls).toHaveLength(3);
        // Prepare, receive, verify -- each under the application identity.
        expect(handoffCalls[0]).toContain('rm -rf "$d/dist"');
        expect(handoffCalls[0]).toContain('mkdir -p "$d/dist"');
        expect(handoffCalls[1]).toContain('tar -C');
        expect(handoffCalls[1]).toContain('--no-same-owner --no-same-permissions');
        expect(handoffCalls[2]).toContain('sha256sum');
        // And NO ownership-changing operation was asked for, by anyone: not in
        // the unprivileged payloads, and not in root's own shell either.
        for (const c of calls) {
          expect(c).not.toMatch(/chown|install -d [^\n]*-[og] |chmod -R/);
        }
        expect(r.out).not.toMatch(/install -d [^\n]*-o /);
      });

      test('the extracted content carries none of the archive\'s stored modes', () => {
        // tarfile is told nothing about the stored metadata: files are created
        // 644 and directories 755 by the extractor, whatever the archive says.
        const dist = path.join(home, 'episode-metadata.next/frontend/dist');
        const r = archive([
          { name: './', type: '5', mode: 0o777 },
          { name: './index.html', body: '<!doctype html>', mode: 0o777 },
        ]);
        expect(r.out).not.toContain('ARCHIVE REFUSED');
        // Asserted as the absence of the stored mode, not as one exact value:
        // the extractor requests 0644 and the runner's umask may narrow it.
        const mode = fs.statSync(path.join(dist, 'index.html')).mode & 0o7777;
        expect(mode & 0o002).toBe(0);
        expect(mode).not.toBe(0o777);
        expect(mode & 0o111).toBe(0);
      });

      test('an unreadable archive refuses instead of reporting no unsafe members', () => {
        // THE fail-open case. `tar -tzf | grep | head || true` returned an
        // empty listing here, which the old gate read as "nothing unsafe".
        const r = archive([]);  // two zero blocks only: a well-formed EMPTY archive
        expect(r.status).not.toBe(0);
        expect(r.out).toContain('ARCHIVE REFUSED');
        expect(r.out).toContain('contains no members');
      });

      // ── §F the archive-only inspection path ──────────────────────────
      test('archive-only inspection does not require the application configuration', () => {
        // The config check used to run in the prologue, so the pre-stop check
        // refused for a reason that had nothing to do with the archive.
        const code = fs.readFileSync(INSTALLER, 'utf8');
        const only = code.indexOf('if [ -n "${ARCHIVE_CHECK_ONLY:-}" ]; then');
        const conf = code.indexOf('for f in "$CONF/app.env" "$CONF/local-db.env"; do');
        expect(only).toBeGreaterThan(-1);
        expect(conf).toBeGreaterThan(only);
        // ...and the prologue no longer names the config files at all.
        expect(code.slice(0, only)).not.toContain('$CONF/app.env');
      });

      test('archive-only inspection keeps every security prerequisite and starts nothing', () => {
        const code = fs.readFileSync(INSTALLER, 'utf8');
        const block = code.slice(code.indexOf('if [ -n "${ARCHIVE_CHECK_ONLY:-}" ]; then'),
          code.indexOf('# The normal install path keeps the configuration prerequisites'));
        // Identity, protection, digest and inspection all still apply.
        expect(block).toContain('archive_preconditions || exit 1');
        expect(block).toContain('archive_check "$DIST_TARBALL"');
        // The root assertion precedes it and is not skipped.
        expect(code.indexOf('[ "$(id -u)" -eq 0 ]')).toBeLessThan(code.indexOf('if [ -n "${ARCHIVE_CHECK_ONLY:-}" ]; then'));
        // Inspection only: nothing on this path installs, migrates or restarts.
        expect(block).not.toMatch(/pm2|npm ci|git (init|fetch)|clean_stage|migrat/i);
        expect(block).toContain('exit 0');
      });

      test('the normal install path still refuses when the application configuration is missing', () => {
        const confFile = path.join(home, '.config/episode-dev/app.env');
        fs.rmSync(confFile, { force: true });
        const r = runInstaller({ ref: f3, floor: f1 });
        expect(r.status).not.toBe(0);
        expect(r.out).toContain(`missing ${confFile}`);
      });

      // ── §E.1 protection before access ────────────────────────────────
      test.each([
        ['owned by the application user', [APP_UID, 'root', '600'], 'is not owned by the privileged installer user'],
        ['group- or world-readable', [UID, 'root', '644'], 'the delivered archive must be 600 or 400'],
        ['world-writable', [UID, 'root', '606'], 'the delivered archive must be 600 or 400'],
      ])('an archive %s refuses BEFORE its digest is read', (_label, row, expected) => {
        const r = runInstaller({
          ref: f3, floor: f1,
          meta: fsMeta({ [path.join(tmp, 'delivery', 'dist.tar.gz')]: row }),
        });
        expect(r.status).not.toBe(0);
        expect(r.out).toContain(expected);
        // The digest refusal must NOT be what fired: protection comes first.
        expect(r.out).not.toContain('does not match the digest the workflow computed');
      });

      test('the extraction location is established protected before anything is removed there', () => {
        const code = fs.readFileSync(INSTALLER, 'utf8');
        const rm = code.indexOf('rm -rf "$ARCHIVE_UNPACK"\ninstall -d -m 700');
        expect(rm).toBeGreaterThan(-1);
        expect(code.indexOf('path_is_protected "$(dirname "$ARCHIVE_UNPACK")"')).toBeLessThan(rm);
        expect(code.indexOf('[ ! -L "$ARCHIVE_UNPACK" ] || arch_refuse')).toBeLessThan(rm);
        // And the extraction directory is not readable by the application user.
        expect(code).toContain('install -d -m 700 "$ARCHIVE_UNPACK"');
      });

      test('the type, ownership and protection checks precede the digest in the source order', () => {
        const fn = fs.readFileSync(INSTALLER, 'utf8');
        const body = fn.slice(fn.indexOf('archive_preconditions() {'), fn.indexOf('\n}', fn.indexOf('archive_preconditions() {')));
        const at = (n) => body.indexOf(n);
        expect(at('[ ! -L "$f" ]')).toBeGreaterThan(-1);
        expect(at('[ ! -L "$f" ]')).toBeLessThan(at('[ -f "$f" ]'));
        expect(at('[ -f "$f" ]')).toBeLessThan(at('path_is_protected'));
        expect(at('path_is_protected')).toBeLessThan(at("stat -c '%a'"));
        expect(at("stat -c '%a'")).toBeLessThan(at('sha256sum -c --quiet -'));
      });

      // ── §E.2 / §E.3 archive root and full-stream integrity ───────────
      test('a regular-file archive root entry refuses rather than being discarded', () => {
        const r = archive([
          { name: './', type: '0', body: 'not a directory at all' },
          { name: './index.html', body: '<!doctype html>' },
        ]);
        expect(r.status).not.toBe(0);
        expect(r.out).toContain('is not an ordinary directory entry');
      });

      test('an archive terminated by only one zero block refuses', () => {
        // Half the required terminator: tarfile reads the members happily.
        const whole = tarBytes(VALID_DIST);
        const short = whole.subarray(0, whole.length - 512);
        const r = runInstaller({ ref: f3, floor: f1, dist: zlib.gzipSync(short) });
        expect(r.status).not.toBe(0);
        expect(r.out).toContain('is not terminated by two zero blocks');
      });

      test('non-zero content appended after the end of the archive refuses', () => {
        // The digest matches its own file, so only format validation can see
        // this -- which is exactly why a digest is not archive validation.
        const padded = Buffer.concat([tarBytes(VALID_DIST), Buffer.alloc(512), Buffer.from('APPENDED'.padEnd(512, 'x'))]);
        const r = runInstaller({ ref: f3, floor: f1, dist: zlib.gzipSync(padded) });
        expect(r.status).not.toBe(0);
        expect(r.out).toContain('unsupported trailing content after the end of the archive');
      });

      test('a corrupt gzip trailer refuses even though every member reads cleanly', () => {
        // The members and the end marker are intact; only the CRC/ISIZE at the
        // very end is wrong. getmembers() never reaches it.
        const gz = Buffer.from(zlib.gzipSync(tarBytes(VALID_DIST)));
        gz[gz.length - 5] = gz[gz.length - 5] ^ 0xff;
        const r = runInstaller({ ref: f3, floor: f1, dist: gz });
        expect(r.status).not.toBe(0);
        expect(r.out).toContain('is not a complete, valid gzip stream');
      });

      test('a matching digest does not stand in for archive validation', () => {
        // Byte-identical to what was delivered, and still refused on format.
        const gz = Buffer.from(zlib.gzipSync(tarBytes(VALID_DIST)));
        gz[gz.length - 1] = gz[gz.length - 1] ^ 0xff;
        const r = runInstaller({ ref: f3, floor: f1, dist: gz });
        expect(r.status).not.toBe(0);
        expect(r.out).not.toContain('does not match the digest');
        expect(r.out).toContain('ARCHIVE REFUSED');
      });

      test('a corrupt archive refuses', () => {
        const r = runInstaller({ ref: f3, floor: f1, dist: Buffer.from('not a gzip stream at all') });
        expect(r.status).not.toBe(0);
        expect(r.out).toContain('could not be read as a gzip archive');
      });

      test('a truncated archive refuses', () => {
        const whole = tarGz(VALID_DIST);
        const r = runInstaller({ ref: f3, floor: f1, dist: whole.subarray(0, Math.floor(whole.length * 0.6)) });
        expect(r.status).not.toBe(0);
        expect(r.out).toContain('ARCHIVE REFUSED');
        expect(r.out).toMatch(/could not be (read as a gzip archive|inspected to its end)|is not a complete, valid gzip stream/);
      });

      test.each([
        ['an absolute member', '/etc/cron.d/x', 'is an absolute member path'],
        ['a traversing member', '../../etc/x', 'traverses out of the archive root'],
        ['traversal in the middle', 'assets/../../../etc/x', 'traverses out of the archive root'],
      ])('%s refuses', (_label, name, expected) => {
        const r = archive([...VALID_DIST, { name, body: 'x' }]);
        expect(r.status).not.toBe(0);
        expect(r.out).toContain(expected);
        expect(fs.existsSync(path.join(home, 'episode-metadata.next/frontend/dist/index.html'))).toBe(false);
      });

      test.each([
        ['a symbolic link', '2', 'is a symbolic link'],
        ['a hard link', '1', 'is a hard link'],
        ['a character device', '3', 'is a special file'],
        ['a block device', '4', 'is a special file'],
        ['a fifo', '6', 'is a special file'],
      ])('%s member refuses by TYPE, whatever its name looks like', (_label, type, expected) => {
        // The name is entirely ordinary. Only the type is wrong, which is
        // exactly what name-only filtering could never see.
        const r = archive([...VALID_DIST, { name: './assets/logo.svg', type, link: '/etc/hostname' }]);
        expect(r.status).not.toBe(0);
        expect(r.out).toContain(expected);
        expect(r.out).toContain('./assets/logo.svg');
      });

      test('a duplicate normalized member path refuses', () => {
        const r = archive([...VALID_DIST, { name: 'assets/app.js', body: 'different' }]);
        expect(r.status).not.toBe(0);
        expect(r.out).toContain('appears more than once under the same normalized path');
      });

      test('the same path declared as both a file and a directory refuses', () => {
        const r = archive([...VALID_DIST, { name: './assets', type: '0', body: 'x' }]);
        expect(r.status).not.toBe(0);
        expect(r.out).toMatch(/declared as both a file and a directory|would be written through/);
      });

      test('a member written THROUGH a declared file refuses', () => {
        const r = archive([
          { name: './', type: '5', mode: 0o755 },
          { name: './index.html', body: '<!doctype html>' },
          { name: './thing', body: 'a file' },
          { name: './thing/inside.js', body: 'written through a file' },
        ]);
        expect(r.status).not.toBe(0);
        expect(r.out).toContain('would be written through');
      });

      test.each([
        ['a newline in the name', './as\nsets/x.js', 'control character'],
        ['a carriage return', './assets/\rx.js', 'control character'],
      ])('%s refuses rather than being split into two by a line-oriented parse', (_label, name, expected) => {
        // The old gate piped `tar -t` into grep. A name holding a newline was
        // two lines to it. Here a member name is an object, and an ambiguous
        // one is refused outright.
        const r = archive([...VALID_DIST, { name, body: 'x' }]);
        expect(r.status).not.toBe(0);
        expect(r.out).toContain(expected);
      });

      test('an archive substituted after its digest was verified refuses', () => {
        // The digest is declared from the valid archive; the bytes are not it.
        const r = runInstaller({ ref: f3, floor: f1, dist: tarGz(VALID_DIST.slice(0, 2)), distSha: tarSha });
        expect(r.status).not.toBe(0);
        expect(r.out).toContain('does not match the digest the workflow computed');
      });

    test.each([
      ['owned by the application user', { meta: () => fsMeta({ [path.join(tmp, 'delivery')]: [APP_UID, 'root', '700'] }) }, `is not owned by the privileged installer user (uid ${APP_UID})`],
      ['in an application group', { meta: () => fsMeta({ [path.join(tmp, 'delivery')]: [UID, 'root', '700', APP_GID] }) }, `is group-owned by an application group (gid ${APP_GID})`],
      ['group-writable', { meta: () => fsMeta({ [path.join(tmp, 'delivery')]: [UID, 'root', '770'] }) }, 'is group- or world-writable'],
    ])('a delivery location %s refuses before anything is extracted', (_label, over, expected) => {
      // The ancestor the application controls is the whole point of W4: the
      // archive's own directory is walked, and an application-reachable one
      // refuses whatever the archive contains.
      const r = runInstaller({
        ref: f3,
        floor: f1,
        dist: tarGz(VALID_DIST),
        meta: over.meta(),
      });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain(expected);
      expect(fs.existsSync(path.join(home, 'episode-metadata.next/frontend/dist/index.html'))).toBe(false);
    });

      test('every archive refusal reports the true state and cleans the staged tree', () => {
        const staged = path.join(home, 'episode-metadata.next');
        const r = archive([{ name: '/absolute', body: 'x' }]);
        expect(r.status).not.toBe(0);
        expect(r.out).toContain(`${f3.slice(0, 12)} is NOT installed.`);
        expect(r.out).toContain('The application was already stopped by the orchestrator');
        expect(r.out).toContain('no migration began, the live and rollback trees are unchanged, and current/previous evidence was not touched');
        expect(r.out).toContain('The staged tree was removed.');
        expect(r.out).toContain('Owner-authorized recovery is needed to start the application again.');
        expect(fs.existsSync(staged)).toBe(false);
        // current/previous are untouched: only the staged record may go.
        expect(fs.existsSync(recordPath('current'))).toBe(false);
        expect(fs.existsSync(recordPath('staged'))).toBe(false);
      });

      test('an archive refusal whose cleanup is refused keeps the protected location', () => {
        const staged = path.join(home, 'episode-metadata.next');
        const r = archive([{ name: '../escape', body: 'x' }], { checkpointDir: path.join(staged, 'checkpoints') });
        expect(r.status).not.toBe(0);
        expect(r.out).toContain('cleanup skipped');
        expect(r.out).toContain('was NOT removed -- cleanup refused it');
        expect(fs.existsSync(staged)).toBe(true);
        fs.rmSync(staged, { recursive: true, force: true });
      });

      test('the live and rollback trees survive every archive refusal', () => {
        fs.mkdirSync(path.join(home, 'episode-metadata'), { recursive: true });
        fs.writeFileSync(path.join(home, 'episode-metadata/live.txt'), 'live');
        fs.mkdirSync(path.join(home, 'episode-metadata.prev'), { recursive: true });
        fs.writeFileSync(path.join(home, 'episode-metadata.prev/prev.txt'), 'prev');
        const before = liveTrees();
        const r = archive([...VALID_DIST, { name: 'x', type: '2', link: '/etc/shadow' }]);
        expect(r.status).not.toBe(0);
        expect(r.out).toContain('is a symbolic link');
        expect(liveTrees()).toEqual(before);
      });
    });

    test('the installer never pipes its archive inspection into a filter', () => {
      // The shape that made the gate fail open, excluded from the executable
      // lines. It survives in the comment that explains it, so this is a
      // comparison of code.
      const code = fs.readFileSync(INSTALLER, 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
      expect(code).not.toMatch(/tar -tzf[^\n]*\|/);
      expect(code).not.toContain('BAD_MEMBERS=');
      expect(code).not.toMatch(/tar[^\n]*-xzf/);
      // Inspection and extraction are the same mechanism, so no second parser
      // can disagree with the extractor about what a member name is.
      expect(code).toContain('archive_check() {');
      expect(code).toContain("tarfile.open(src, \"r:gz\")");
      // ...and the validator is reached before any extraction happens.
      expect(code.indexOf('ARCHIVE_DEST')).toBeGreaterThan(-1);
    });

    test('the trusted bootstrap protects the delivery location before root runs anything from it', () => {
      // §D.10 / W4. The workflow used to verify seven files, hand the whole
      // directory to the application user, and then run two of them as root --
      // from inside that user's own home. A digest checked before the handover
      // says nothing about what is executed after it.
      const wfText = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy-dev.yml'), 'utf8');
      // Not in the application user's home any more.
      expect(wfText).not.toContain('D="/home/ubuntu/dev-db/deploy-${SHA}"');
      expect(wfText).toContain('D="${ELIGIBILITY_DIR%/}/delivery-${DEPLOY_ATTEMPT_ID}"');
      // No recursive chown to the application user, anywhere.
      expect(wfText).not.toMatch(/chown -R [^\n]*ubuntu/);
      expect(wfText).not.toMatch(/chown[^\n]*\$D'/);
      // The ancestors are established by the bootstrap itself, which is carried
      // in the SSM document and is not one of the delivered files -- a verified
      // script cannot establish its own trust boundary.
      for (const gate of [
        'DELIVERY REFUSED: ',
        'is not root-owned',
        'is group- or world-writable',
        'is a symlink',
        'already exists; this attempt id has been used',
        "install -d -m 700 -o root -g root '$D'",
      ]) expect(wfText).toContain(gate);
      // Ordering: fetch, verify, protect, then execute.
      const at = (needle) => wfText.indexOf(needle);
      expect(at("cur='$D'")).toBeLessThan(at("install -d -m 700 -o root -g root '$D'"));
      expect(at("install -d -m 700 -o root -g root '$D'")).toBeLessThan(at("curl -fsSL '$DIST_URL'"));
      expect(at("curl -fsSL '$DIST_URL'")).toBeLessThan(at('sha256sum -c'));
      expect(at('sha256sum -c')).toBeLessThan(at("chmod 600 '$D'/*"));
      expect(at("chmod 600 '$D'/*")).toBeLessThan(at("bash '$D/deploy-dev-box.sh'"));
    });

    test('the orchestrator inspects the archive before it stops the application', () => {
      // §C.5 early refusal, and it must not be a second copy of the validator.
      const box = fs.readFileSync(DEPLOY_BOX, 'utf8');
      expect(box).toContain('step "frontend archive inspection (read-only; the dev app keeps running)"');
      expect(box).toContain('ARCHIVE_CHECK_ONLY=1');
      expect(box.indexOf('ARCHIVE_CHECK_ONLY=1')).toBeLessThan(box.indexOf('step "stop the dev app"'));
      // One validator: the orchestrator calls the installer's, it does not
      // carry its own tarfile program.
      expect(box).not.toContain('tarfile');
      // An archive refusal before the stop says so, under its own label.
      expect(box).toContain('arch_stop()');
      expect(box).toContain('Nothing was installed; no recovery is needed.');
      const stop = box.slice(box.indexOf('arch_stop()'), box.indexOf('ev_stop()'));
      expect(stop).toContain('The dev app was NOT stopped.');
    });

    test('the archive is never extracted into, or copied by root through, the application tree', () => {
      const code = fs.readFileSync(INSTALLER, 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
      // Extraction goes to a protected directory beside the archive...
      expect(code).toContain('ARCHIVE_UNPACK="$(dirname "$DIST_TARBALL")/dist-unpack"');
      expect(code).toContain('path_is_protected "$ARCHIVE_UNPACK"');
      // ...which root is the only identity that can read. The application user
      // never names it: it receives the content on standard input instead, so
      // no privileged write passes through a path it controls and it never
      // traverses the protected delivery storage.
      expect(code).toContain('tar -C "$ARCHIVE_UNPACK" -cf - .');
      expect(code).toContain('| as_app "set -euo pipefail; tar -C \'${STAGE}/frontend/dist\' -xf -');
      // Every as_app payload, by anchor rather than by a brittle quote-matching
      // regex: the two multi-line ones and every single-line call site.
      const payloadAt = (anchor, end) => code.slice(code.indexOf(anchor), code.indexOf(end, code.indexOf(anchor)));
      const prepare = payloadAt('as_app "set -euo pipefail\n  d=', '|| arch_refuse "the staged frontend destination');
      const verify = payloadAt('GOT_MANIFEST="$(as_app', '|| arch_refuse "the transferred frontend content could not be verified');
      expect(prepare).toContain('rm -rf');
      expect(verify).toContain('sha256sum');
      for (const payload of [prepare, verify]) {
        expect(payload).not.toContain('ARCHIVE_UNPACK');
        expect(payload).not.toContain('dist-unpack');
      }
      // No single-line as_app call site names the protected storage either.
      expect(code.match(/as_app[^\n]*(ARCHIVE_UNPACK|dist-unpack|delivery)/g)).toBeNull();
      // Root produces the stream and never opens, removes or creates anything
      // beneath the staged tree; the unprivileged payload does all of that.
      const handoffRegion = code.slice(code.indexOf('step "frontend/dist from the off-box build"'), code.indexOf('step "dev.env'));
      expect(handoffRegion).not.toMatch(/^\s*(rm -rf|install -d|cp -a|chown|chmod -R)[^\n]*\$STAGE/m);
      expect(handoffRegion).toMatch(/as_app "set -euo pipefail[\s\S]*?rm -rf \\"\\\$d\/dist\\"/);
      // Both sides of the transfer propagate failure, and completeness is
      // checked against root's own manifest before migration or activation.
      expect(code).toContain('|| arch_refuse "the validated frontend content could not be transferred to the staged tree."');
      expect(code).toContain('EXPECT_MANIFEST="$(content_manifest "$ARCHIVE_UNPACK")"');
      expect(code).toContain('[ "$GOT_MANIFEST" = "$EXPECT_MANIFEST" ]');
      expect(code.indexOf('GOT_MANIFEST')).toBeLessThan(code.indexOf('step "pending migrations'));
      // Nothing from the archive is ever executed.
      expect(code).not.toMatch(/bash[^\n]*ARCHIVE_UNPACK/);
      expect(code).not.toMatch(/\$ARCHIVE_UNPACK[^\n]*\|\s*(bash|sh)\b/);
    });
  });

  // §C — the ownership predicate, exercised against modelled metadata.
  describe('the eligibility record location is validated before it is used', () => {
    test('valid privileged ownership and safe parent permissions is accepted', () => {
      // The one positive case: the whole ancestor chain is owned by the
      // privileged user and none of it is group- or world-writable, so the
      // installer gets past the location check to the evidence step.
      const r = runInstaller({ ref: f3, floor: f1 });
      expect(r.out).toContain('eligibility record location:');
      expect(r.out).toContain('root-owned at every level, not group- or world-writable, no symlink on the path');
      expect(r.out).not.toContain('ELIGIBILITY REFUSED');
    });

    test('incorrect leaf ownership refuses', () => {
      const store = path.join(tmp, 'eligibility-store');
      const r = runInstaller({ ref: f3, floor: f1, meta: fsMeta({ [store]: [UID + 1, 'root', '700'] }) });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('is not owned by the privileged installer user');
      expect(r.out).toContain(store);
    });

    test('incorrect parent ownership refuses', () => {
      // The leaf is correct; an ancestor is not. The walk must still refuse.
      const r = runInstaller({ ref: f3, floor: f1, meta: fsMeta({ [tmp]: [UID + 1, 'root', '755'] }) });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('is not owned by the privileged installer user');
      expect(r.out).toContain(tmp);
    });

    test('a group-writable parent refuses', () => {
      const r = runInstaller({ ref: f3, floor: f1, meta: fsMeta({ [tmp]: [UID, 'root', '775'] }) });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('is group- or world-writable (mode 775)');
    });

    test('a world-writable parent refuses', () => {
      const r = runInstaller({ ref: f3, floor: f1, meta: fsMeta({ [tmp]: [UID, 'root', '777'] }) });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('is group- or world-writable (mode 777)');
    });

    test('an evidence directory owned by the application user refuses', () => {
      const store = path.join(tmp, 'eligibility-store');
      const r = runInstaller({ ref: f3, floor: f1, meta: fsMeta({ [store]: [APP_UID, 'root', '700'] }) });
      expect(r.status).not.toBe(0);
      // Refused on ownership: the application user is not the privileged one.
      expect(r.out).toContain('ELIGIBILITY REFUSED');
      expect(r.out).toContain(store);
    });

    test('a directory in the application PRIMARY group refuses, by numeric gid', () => {
      // D.2(1): the directory-group exclusion, on its own. The group is named
      // 'tester' here only so the row is realistic; the decision is the
      // numeric gid, which is why the diagnostic quotes the gid.
      const store = path.join(tmp, 'eligibility-store');
      const r = runInstaller({ ref: f3, floor: f1, meta: fsMeta({ [store]: [UID, 'tester', '700', APP_GID] }) });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain(`ELIGIBILITY REFUSED: '${store}' is group-owned by an application group (gid ${APP_GID})`);
      // Not the old name-vs-username comparison.
      expect(r.out).not.toContain('is group-owned by the application user');
      expect(fs.existsSync(recordPath('staged'))).toBe(false);
    });

    // Path, symlink and existence conditions use the REAL filesystem: the
    // predicate reads them with bash's own test operators, not with stat.
    test('a symlinked location refuses rather than being resolved', () => {
      const real = path.join(tmp, 'real-store');
      fs.mkdirSync(real, { recursive: true, mode: 0o700 });
      const link = path.join(tmp, 'linked-store');
      if (!fs.existsSync(link)) fs.symlinkSync(real, link);
      const r = runInstaller({ ref: f3, floor: f1, eligDir: link, meta: fsMeta({ [real]: [UID, 'root', '700'], [link]: [UID, 'root', '700'] }) });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('is a symlink');
    });

    test('a record that is itself a symlink refuses', () => {
      const d = evDir();
      const rec = path.join(d, 'staged');
      fs.rmSync(rec, { force: true });
      fs.symlinkSync(path.join(tmp, 'elsewhere'), rec);
      const r = runInstaller({ ref: f3, floor: f1 });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('is a symlink');
      fs.rmSync(rec, { force: true });
    });

    test('a location that does not exist refuses: the owner provisions it', () => {
      const absent = path.join(tmp, 'absent-store');
      const r = runInstaller({ ref: f3, floor: f1, eligDir: absent, meta: fsMeta({ [absent]: [UID, 'root', '700'] }) });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('is not an existing directory');
    });

    test('an application-writable location refuses', () => {
      const before = liveTrees();
      const r = runInstaller({ ref: f3, floor: f1, eligDir: home });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain(`is inside ${home}`);
      expect(snapshot(home)).toEqual(before);
    });

    test('no location at all refuses before anything is staged', () => {
      const before = liveTrees();
      const r = runInstaller({ ref: f3, floor: f1, eligDir: null });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('set ELIGIBILITY_DIR to the root-owned directory');
      expect(snapshot(home)).toEqual(before);
    });

    test('a relative or unnormalized path refuses', () => {
      expect(runInstaller({ ref: f3, floor: f1, eligDir: 'eligibility-store' }).out)
        .toContain('is not an absolute path');
      expect(runInstaller({ ref: f3, floor: f1, eligDir: `${tmp}/eligibility-store/../eligibility-store` }).out)
        .toContain('is not a normalized path');
    });

    test('the fixture refuses to answer for an unlisted path, and the refusal fails closed', () => {
      // Two things, together: the double does not invent metadata, and the
      // predicate treats an unanswerable request as a refusal rather than as
      // a pass.
      const store = path.join(tmp, 'eligibility-store');
      const partial = path.join(tmp, 'partial-meta.tsv');
      fs.writeFileSync(partial, `/\t${UID}\troot\t755\t${GID}\n`);

      // Asked directly, it refuses and says so.
      const direct = spawnSync('stat', ['-c', '%u', store], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${binDir}:${process.env.PATH}`, FS_META_MAP: partial, FS_META_ROOT: tmp },
      });
      expect(direct.status).toBe(64);
      expect(direct.stderr).toContain(`fs-meta fixture: unexpected metadata request for ${store}`);
      expect(direct.stdout).toBe('');

      // The installer reads metadata with stderr discarded, so what reaches
      // it is an ABSENT owner -- and an absent owner is refused, not waved
      // through. That is the property this case exists to establish.
      const r = runInstaller({ ref: f3, floor: f1, meta: partial });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('ELIGIBILITY REFUSED');
      expect(r.out).toContain('is not owned by the privileged installer user (uid unknown)');
      expect(r.out).toContain(store);
      expect(fs.existsSync(recordPath('staged'))).toBe(false);
    });
  });

  test('the three files agree on the required check set, workflow, event and branch', () => {
    const sel = fs.readFileSync(SELECT, 'utf8');
    const inst = fs.readFileSync(INSTALLER, 'utf8');
    const box = fs.readFileSync(DEPLOY_BOX, 'utf8');
    const set = '("Tests" "Route Validation" "Cost Exposure Audit")';
    expect(sel).toContain(`REQUIRED_JOBS=${set}`);
    expect(inst).toContain(`REQUIRED_CHECKS=${set}`);
    expect(box).toContain(`REQUIRED_CHECKS=${set}`);
    for (const text of [inst, box]) {
      expect(text).toContain('EXPECT_WORKFLOW=".github/workflows/validate.yml"');
      expect(text).toContain('EXPECT_EVENT="push"');
      expect(text).toContain('EXPECT_BRANCH="main"');
    }
    expect(sel).toContain('VALIDATE_WORKFLOW=".github/workflows/validate.yml"');
    expect(sel).toContain('VALIDATE_EVENT="push"');
    expect(sel).toContain('VALIDATE_BRANCH="main"');
  });

  describe('staging cleanup, behaviourally', () => {
    test('the intended staging target IS removed when every safety condition holds', () => {
      // A refusal after the clone: the staged tree exists, and cleanup must
      // actually remove it. This is the positive case -- the function is not
      // merely safe, it works.
      const staged = path.join(home, 'episode-metadata.next');
      const r = runInstaller({ ref: f3, floor: f1, evidence: evidenceFile({ ref: f3, floor: f1, fields: { required_checks: 'Lint=success' } }) });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('EVIDENCE REFUSED');
      expect(r.out).not.toContain('cleanup skipped');
      expect(fs.existsSync(staged)).toBe(false);
    });

    test('an unsafe target is NOT removed: a protected path inside the staging tree', () => {
      // A checkpoint directory configured inside the staging location makes
      // the target unsafe, so the staged tree is left where it is rather
      // than taking the checkpoints with it.
      const staged = path.join(home, 'episode-metadata.next');
      const r = runInstaller({
        ref: f3,
        floor: f1,
        checkpointDir: path.join(staged, 'checkpoints'),
        evidence: evidenceFile({ ref: f3, floor: f1, fields: { required_checks: 'Lint=success' } }),
      });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('EVIDENCE REFUSED');
      expect(r.out).toContain('cleanup skipped');
      expect(r.out).toContain('is inside');
      expect(fs.existsSync(staged)).toBe(true);
      fs.rmSync(staged, { recursive: true, force: true });
    });
  });

  test('the intended staging target is eligible for cleanup', () => {
    // The negative cases below establish what cleanup refuses. This one
    // establishes that it does not refuse everything: the one directory the
    // function exists to remove must survive every safety condition.
    // Asserted against the predicate's source -- it is not executed here.
    const text = fs.readFileSync(INSTALLER, 'utf8');
    const fn = text.slice(text.indexOf('clean_stage() {'), text.indexOf('free() {'));
    // / and the home directory are named as the staging location's own
    // ancestors and exempted from the containment rule, rather than being
    // left to depend on how a glob happens to match.
    expect(fn).toContain('case "$rkeep" in\n      /|"$rk") ;;');
    // Everything else is still refused in both directions.
    expect(fn).toContain('is inside the protected path');
    expect(fn).toContain('is inside \'$target\'');
    // The target the function removes is the resolved intended location.
    expect(fn).toContain('local target="${rp}/episode-metadata.next"');
    expect(fn).toContain('rm -rf "$target"');
  });

  test('the staging cleanup can only reach the staging tree', () => {
    const text = fs.readFileSync(INSTALLER, 'utf8');
    const fn = text.slice(text.indexOf('clean_stage() {'), text.indexOf('free() {'));
    // The target is established by identity, not by how it is spelled: it
    // must BE the intended staging location, nothing on the path to it may
    // be a symlink, and its resolved parent must be the resolved home.
    expect(fn).toContain('[ "$t" = "${HOME_DIR}/episode-metadata.next" ]');
    expect(fn).toContain('[ ! -L "$parent" ]');
    expect(fn).toContain('[ "$rp" = "$rk" ]');
    for (const keep of ['"$APP_DIR"', '"$PREV"', '"$CONF"', '"$HOME_DIR"', 'CHECKPOINT_DIR', 'VERIFIED_CHECKPOINT_DIR']) {
      expect(fn).toContain(keep);
    }
    expect(fn).toMatch(/rm -rf "\$target"/);
    // And every refusal path uses it rather than removing anything directly.
    expect(text).not.toMatch(/ev_refuse\(\)[^\n]*rm -rf/);
    // What that count was reaching for: the staged tree is only ever removed
    // THROUGH clean_stage. Assert that directly -- every `rm -rf` of the
    // staging tree is inside the function, and the refusal paths call it --
    // rather than counting how many call sites happen to end a line.
    const body = text.slice(text.indexOf('clean_stage() {'), text.indexOf('free() {'));
    const outside = text.replace(body, '');
    expect(body).toMatch(/rm -rf "\$target"/);
    // Outside the function, the staging tree is removed in exactly one place
    // and for one reason: cleared immediately before the clone. Nothing else
    // removes it, and no refusal path removes it directly.
    const removals = (outside.match(/^\s*rm -rf [^\n]*$/gm) || [])
      .map((l) => l.trim())
      .filter((l) => l.includes('$STAGE') || l.includes('episode-metadata.next'));
    // One entry, not two: the privileged `rm -rf "$STAGE/frontend/dist"` and
    // its `install -d -o/-g` were removed from the handoff, which now does that
    // work under the application identity instead. The enumeration stays exact
    // -- a count or a loose pattern here would silently accept a new
    // destructive site, which is the whole point of the assertion.
    expect(removals).toEqual(['rm -rf "$STAGE"']);
    // The handoff's own removal is unprivileged, inside the as_app payload, and
    // so is deliberately not in the list above.
    expect(text).toMatch(/as_app "set -euo pipefail[\s\S]*?rm -rf \\"\\\$d\/dist\\"/);
    // The one remaining privileged removal is the clone's, and it is an OPEN
    // FINDING, not an accepted safety property: it still resolves through an
    // application-owned ancestor. It is enumerated here so that it cannot grow
    // a second sibling unnoticed.
    expect(text).toMatch(/step "clone \$\{REF:0:12\} into \$\{STAGE\}"\nrm -rf "\$STAGE"/);
    // The refusal paths that must clean up all do, by name.
    for (const site of [
      'validate_eligibility_dir "$ELIGIBILITY_DIR" || { clean_stage; exit 1; }',
      'ev_refuse() { echo "== EVIDENCE REFUSED: $*. ${REF:0:12} is NOT installed; nothing was migrated or changed." >&2; clean_stage; exit 1; }',
    ]) {
      expect(text).toContain(site);
    }
    // Including the ownership-assignment path, which previously did not.
    const own = text.slice(text.indexOf('if ! assign_privileged_record'), text.indexOf('\nsync', text.indexOf('if ! assign_privileged_record')));
    expect(own).toContain('clean_stage');
    expect(own).toContain('was NOT removed -- cleanup refused it');
    expect(own).toContain('The staged tree was removed.');
    expect(own).toContain('the database was not migrated and the staged tree was not activated');
  });

  test('the installer does not certify CI itself: the evidence is an input it requires', () => {
    const text = fs.readFileSync(INSTALLER, 'utf8');
    expect(text).toContain('ELIGIBILITY_EVIDENCE="${ELIGIBILITY_EVIDENCE:?');
    // Every CI field in the record it writes is copied from the evidence.
    for (const field of ['validation_run_id=%s', 'validated_head=%s', 'required_checks=%s']) {
      expect(text).toContain(field);
    }
    expect(text).toContain('"$EV_RUN"');
    expect(text).toContain('"$EV_CHECKS"');
    // And the evidence check sits before the recovery stage and the swap.
    expect(text.indexOf('step "eligibility evidence for')).toBeLessThan(text.indexOf('recovery_state BEGUN'));
    expect(text.indexOf('step "eligibility evidence for')).toBeLessThan(text.indexOf('step "swap trees"'));
  });

  test('the deepening bounds are clamped, so an override cannot make the fetch unbounded', () => {
    expect(runInstaller({ ref: f3, floor: f1, rounds: '999' }).out).toContain('FLOOR_DEEPEN_ROUNDS must be 1..20');
    expect(runInstaller({ ref: f3, floor: f1, step: '0' }).out).toContain('FLOOR_DEEPEN_STEP must be 1..200');
    expect(runInstaller({ ref: f3, floor: f1, step: 'all' }).out).toContain('FLOOR_DEEPEN_STEP must be 1..200');
  });

  test('a staged tree whose checkout is not the nominated revision is refused by its own identity check', () => {
    const text = fs.readFileSync(INSTALLER, 'utf8');
    expect(text).toContain('[ "$GOT" = "$REF" ] || { echo "checked out $GOT, expected $REF"');
    // And that check comes before the eligibility step, which comes before
    // the recovery stage, the migration and the swap.
    expect(text.indexOf('expected $REF')).toBeLessThan(text.indexOf('step "eligibility:'));
    expect(text.indexOf('step "eligibility:')).toBeLessThan(text.indexOf('recovery_state BEGUN'));
    expect(text.indexOf('step "eligibility:')).toBeLessThan(text.indexOf('step "swap trees"'));
  });
});

// ── 4. The installer ───────────────────────────────────────────────────────
describe('install-dev-app.sh: room is checked before anything is removed, and the rollback tree is kept until the swap', () => {
  const installer = fs.readFileSync(INSTALLER, 'utf8');

  test('the rollback tree is removed in one place only, at the swap', () => {
    const removals = [...installer.matchAll(/rm -rf "\$PREV"/g)].map((m) => m.index);
    expect(removals).toHaveLength(1);
    expect(removals[0]).toBeGreaterThan(installer.indexOf('step "swap trees"'));
    expect(installer).not.toContain('free the previous rollback tree');
  });

  test('the disk guard comes after the memory guard and before the clone, the first thing that writes', () => {
    const disk = installer.indexOf('step "disk guard');
    expect(disk).toBeGreaterThan(installer.indexOf('step "memory guard'));
    expect(disk).toBeLessThan(installer.indexOf('rm -rf "$STAGE"'));
    expect(disk).toBeLessThan(installer.indexOf('step "clone'));
    expect(installer).toContain('MIN_FREE_MIB="${MIN_FREE_MIB:-2048}"');
  });

  test('the guard itself, run on scratch trees: under the threshold exits 1 and removes nothing; at it, goes on', () => {
    const from = installer.indexOf('step "disk guard');
    const guard = installer.slice(from, installer.indexOf('\n\n', from));
    const run = (freeMib) => {
      const home = path.join(tmp, `home-${freeMib}`);
      for (const name of ['episode-metadata', 'episode-metadata.prev', 'episode-metadata.next']) {
        fs.mkdirSync(path.join(home, name), { recursive: true }); fs.writeFileSync(path.join(home, name, 'marker'), name);
      }
      bin(path.join(home, 'bin'), 'df', `echo "Filesystem 1048576-blocks Used Available Capacity Mounted on"; echo "/dev/root 7941 3000 ${freeMib} 50% /"`);
      const harness = path.join(home, 'harness.sh');
      fs.writeFileSync(harness, ['set -euo pipefail', 'MIN_FREE_MIB=2048', 'step() { echo "== $*"; }', guard, 'echo "went on"'].join('\n'));
      const r = spawnSync('bash', [harness], { encoding: 'utf8', env: { ...process.env, PATH: `${path.join(home, 'bin')}:${process.env.PATH}` } });
      return { status: r.status, out: `${r.stdout}${r.stderr}`, trees: fs.readdirSync(home).filter((n) => n.startsWith('episode-metadata')).sort() };
    };
    const low = run(2047);
    expect(low.status).toBe(1);
    expect(low.out).toContain('refusing: 2047 MiB free < 2048 MiB; nothing was removed or installed');
    expect(low.out).not.toContain('went on');
    expect(low.trees).toEqual(['episode-metadata', 'episode-metadata.next', 'episode-metadata.prev']);
    expect(run(2048)).toMatchObject({ status: 0 });
  });
});

// ── 5. The workflow ────────────────────────────────────────────────────────
describe('deploy-dev.yml: same target, same credentials, one place that reads the input', () => {
  const text = fs.readFileSync(WORKFLOW, 'utf8');
  const wf = yaml.load(text);
  const on = wf.on || wf[true];
  const runBlocks = Object.values(wf.jobs).flatMap((j) => (j.steps || []).map((s) => s.run).filter(Boolean));

  test('still dispatched by hand only, with one optional input', () => {
    expect(Object.keys(on)).toEqual(['workflow_dispatch']);
    expect(Object.keys(on.workflow_dispatch.inputs)).toEqual(['commit']);
    expect(on.workflow_dispatch.inputs.commit).toMatchObject({ required: false, default: '', type: 'string' });
    expect(text).not.toMatch(/^\s*push:/m);
  });

  test('the development-only target, role, environment and staging prefix are unchanged', () => {
    expect(wf.env).toEqual({ AWS_REGION: 'us-east-1', DEPLOY_BUCKET: 'episode-metadata-storage-dev', DEPLOY_PREFIX: 'deploys/dev', INSTANCE_TAG: 'episode-dev-backend' });
    expect(wf.jobs.deploy.environment).toEqual({ name: 'development' });
    const creds = wf.jobs.deploy.steps.find((s) => String(s.uses || '').startsWith('aws-actions/configure-aws-credentials'));
    expect(creds.with).toEqual({ 'role-to-assume': 'arn:aws:iam::637423256673:role/episode-gha-deploy-dev', 'aws-region': 'us-east-1' });
    expect(text.match(/role-to-assume/g)).toHaveLength(1);
    expect(text).toContain('--filters "Key=tag:Name,Values=${INSTANCE_TAG}"');
    expect(text).toContain('--document-name "AWS-RunShellScript"');
    expect(wf.concurrency).toEqual({ group: 'deploy-dev', 'cancel-in-progress': false });
  });

  test('the input is read in exactly one place, as an environment value, never inside a shell command', () => {
    expect(text.match(/inputs\.commit/g)).toHaveLength(1);
    expect(wf.jobs.select.steps.find((s) => s.id === 'select').env.COMMIT).toBe('${{ inputs.commit }}');
    for (const run of runBlocks) {
      expect(run).not.toMatch(/\$\{\{\s*(inputs|github\.event\.inputs)\./);
      expect(run).not.toMatch(/\$\{\{\s*needs\.select\.outputs\.sha/);
    }
  });

  test('every job waits for the selection, and a refused selection deploys nothing', () => {
    expect(wf.jobs['ci-tests'].needs).toBe('select');
    for (const job of ['test', 'build', 'deploy']) {
      expect(wf.jobs[job].needs).toContain('select');
      expect(wf.jobs[job].if).toContain("needs.select.result == 'success'");
    }
    expect(wf.jobs.select.steps[0].with['fetch-depth']).toBe(0);
    expect(wf.jobs.select.steps.find((s) => s.id === 'select').run).toContain('bash scripts/dev-db/select-deploy-commit.sh');
    expect(wf.jobs.select.steps.find((s) => s.id === 'select').run).toContain('exit "${PIPESTATUS[0]}"');
  });

  test('the application is the selected commit; trusted control code is the dispatched commit, in the deploy job', () => {
    // The tooling checkout moved out of the build job: that job runs the
    // selected revision's own npm scripts, so nothing it writes is trusted.
    const buildCheckouts = wf.jobs.build.steps.filter((s) => String(s.uses || '').startsWith('actions/checkout'));
    expect(buildCheckouts).toHaveLength(1);
    expect(buildCheckouts[0].with.ref).toBe('${{ needs.select.outputs.sha }}');
    expect(JSON.stringify(wf.jobs.build)).not.toContain('tooling');

    // The deploy job takes trusted control code from the dispatched commit,
    // and the selected revision only for its migration filenames.
    const deployCheckouts = wf.jobs.deploy.steps.filter((s) => String(s.uses || '').startsWith('actions/checkout'));
    expect(deployCheckouts.find((c) => c.with.path === 'tooling').with)
      .toMatchObject({ ref: '${{ github.sha }}', 'sparse-checkout': 'scripts/dev-db' });
    expect(deployCheckouts.find((c) => c.with.path === 'app').with)
      .toMatchObject({ ref: '${{ needs.select.outputs.sha }}', 'sparse-checkout': 'src/migrations' });

    const asm = wf.jobs.deploy.steps.find((s) => s.id === 'assemble').run;
    // Six files are delivered plus the evidence: checkpoint-local-db.sh joined
    // the three on-box scripts when the pre-migration recovery stage was
    // added. All are staged from the tooling checkout, and every digest the
    // box checks is computed here, in the deploy job.
    expect(asm).toContain('cp tooling/scripts/dev-db/install-dev-app.sh tooling/scripts/dev-db/deploy-dev-box.sh tooling/scripts/dev-db/preflight-dev-deploy.sh tooling/scripts/dev-db/checkpoint-local-db.sh out/');
    expect(asm).toContain('( cd app/src/migrations && ls -1 *.js | LC_ALL=C sort ) > out/migrations.txt');
    expect(asm).toContain('sha256sum dist.tar.gz install-dev-app.sh deploy-dev-box.sh preflight-dev-deploy.sh checkpoint-local-db.sh migrations.txt eligibility.txt');

    // restore-local-db.sh stays off the box: it is the owner's to run. The
    // workflow says so in a comment, so the name does appear in the file --
    // what must not appear is a COMMAND that stages, fetches, installs or runs
    // it. Compare the executable lines only, across every run: block.
    const commands = (run) => String(run || '').split('\n')
      .filter((l) => !/^\s*#/.test(l)).join('\n');
    const everyRun = Object.values(wf.jobs)
      .flatMap((j) => j.steps || [])
      .map((st) => commands(st.run)).join('\n');
    expect(commands(asm)).not.toContain('restore-local-db.sh');
    expect(everyRun).not.toContain('restore-local-db.sh');
    expect(asm).toContain('restore-local-db.sh is NOT copied');
    expect(wf.jobs.test.steps[0].with.ref).toBe('${{ needs.select.outputs.sha }}');
    // github.sha is left in two places only: what was dispatched, and the
    // tooling checkout -- now in the deploy job rather than the build job.
    expect(text.match(/github\.sha/g)).toHaveLength(2);
  });

  test('the box verifies all seven delivered files, then runs the box script with the preflight, the checkpoint script, the migration list and the evidence', () => {
    const deploy = wf.jobs.deploy.steps.find((s) => s.name === 'Deploy via SSM RunCommand');
    expect(deploy.env.SHA).toBe('${{ needs.select.outputs.sha }}');
    expect(deploy.run).toContain('[[ "$SHA" =~ ^[0-9a-f]{40}$ ]]');

    // Every one of the seven is fetched to the box.
    for (const f of ['dist.tar.gz', 'install-dev-app.sh', 'deploy-dev-box.sh',
      'preflight-dev-deploy.sh', 'checkpoint-local-db.sh', 'migrations.txt', 'eligibility.txt']) {
      expect(deploy.run).toContain(`-o '$D/${f}'`);
    }

    // And every one of the six is checked against its own digest, in one
    // sha256sum -c -, the checkpoint script included.
    const verify = "'$DIST_SHA' '$D/dist.tar.gz' '$INST_SHA' '$D/install-dev-app.sh'"
      + " '$DEP_SHA' '$D/deploy-dev-box.sh' '$PRE_SHA' '$D/preflight-dev-deploy.sh'"
      + " '$CKPT_SHA' '$D/checkpoint-local-db.sh' '$MIG_SHA' '$D/migrations.txt'"
      + " '$ELIG_SHA' '$D/eligibility.txt'"
      + ' | sha256sum -c -';
    expect(deploy.run).toContain(verify);

    // The verification happens BEFORE the box script is run, so an unreviewed
    // checkpoint script cannot be the one that takes the recovery point.
    const invoke = "bash '$D/deploy-dev-box.sh'";
    expect(deploy.run.indexOf(verify)).toBeGreaterThan(-1);
    expect(deploy.run.indexOf(verify)).toBeLessThan(deploy.run.indexOf(invoke));

    // What the box is given: the three original paths, unchanged, plus the
    // checkpoint script and the digest the box re-checks it against.
    expect(deploy.run).toContain("MIGRATIONS_FILE='$D/migrations.txt'");
    expect(deploy.run).toContain("INSTALLER='$D/install-dev-app.sh'");
    expect(deploy.run).toContain("PREFLIGHT='$D/preflight-dev-deploy.sh'");
    expect(deploy.run).toContain("CHECKPOINT_SCRIPT='$D/checkpoint-local-db.sh'");
    expect(deploy.run).toContain("CHECKPOINT_SCRIPT_SHA256='$CKPT_SHA'");
    expect(deploy.run).toContain(invoke);
    expect(deploy.run).toContain('if [ "$STATUS" != "Success" ]; then');
    const cleanup = wf.jobs.deploy.steps.find((s) => s.name === 'Cleanup S3 deploy objects');
    expect(cleanup.run).toContain('aws s3 rm "s3://${DEPLOY_BUCKET}/${DEPLOY_PREFIX}/${SHA}/"');
  });
});
