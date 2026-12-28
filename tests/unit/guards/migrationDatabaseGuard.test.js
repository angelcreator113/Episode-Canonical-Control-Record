/**
 * The guards around the disposable migrations database (#3966; Evoni,
 * 2026-12-01), and the network guard's presence in the `default` project.
 *
 * Everything here is pure: no database is created, dropped or connected to.
 * The point is that each refusal happens BEFORE a connection is opened, so
 * these can be proven without one.
 *
 * The migrations project's own half of this lives in
 * tests/integration/migrationProjectIsolation.integration.test.js.
 */
const fs = require('fs');
const net = require('net');
const path = require('path');
const core = require('../../networkGuard/core');
const {
  MIGRATION_DB_NAME,
  ORDINARY_DB_NAMES,
  assertDisposableTarget,
  migrationDatabaseUrl,
  parseUrl,
  tableSetGuard,
} = require('../../helpers/migrationDatabase');

const url = (db, { host = '127.0.0.1', user = 'postgres' } = {}) => `postgres://${user}:pw@${host}:5432/${db}`;

describe('the disposable migrations database is named so the suites still run', () => {
  test('its name keeps the prefix the three suites test DATABASE_URL for', () => {
    // All three suites skip themselves unless DATABASE_URL contains this
    // string. A name without it would make them skip in silence, and a green
    // run would prove nothing.
    expect(MIGRATION_DB_NAME).toContain('episode_metadata_test');
    expect(MIGRATION_DB_NAME).not.toBe('episode_metadata_test');
  });

  test('migrationDatabaseUrl keeps the cluster and replaces only the database', () => {
    const out = migrationDatabaseUrl('postgres://u:p@127.0.0.1:54329/episode_metadata_test');
    const { host, port, database, user } = parseUrl(out);
    expect({ host, port, database, user }).toEqual({
      host: '127.0.0.1', port: '54329', database: MIGRATION_DB_NAME, user: 'u',
    });
  });

  test('it refuses to guess a cluster', () => {
    // Both names must be unset for this: with either one present the helper
    // rightly derives from it, which is why this assertion clears them
    // rather than relying on how the run was invoked.
    const saved = { t: process.env.TEST_DATABASE_URL, d: process.env.DATABASE_URL };
    delete process.env.TEST_DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      expect(() => migrationDatabaseUrl(null)).toThrow(/TEST_DATABASE_URL or DATABASE_URL must be set/);
    } finally {
      if (saved.t === undefined) delete process.env.TEST_DATABASE_URL; else process.env.TEST_DATABASE_URL = saved.t;
      if (saved.d === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = saved.d;
    }
  });
});

describe('assertDisposableTarget refuses before anything is connected', () => {
  const ORIGINAL = { ...process.env };
  afterEach(() => {
    for (const k of ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) delete process.env[k];
    process.env.NODE_ENV = ORIGINAL.NODE_ENV;
  });

  test('the exact disposable name is allowed', () => {
    expect(assertDisposableTarget(url(MIGRATION_DB_NAME)).database).toBe(MIGRATION_DB_NAME);
  });

  test.each(ORDINARY_DB_NAMES)('it refuses the ordinary test database %s', (db) => {
    expect(() => assertDisposableTarget(url(db))).toThrow(/only "episode_metadata_test_migrations" is disposable/);
  });

  test('a name that merely starts with the disposable name is refused: the check is ===, not a prefix', () => {
    expect(() => assertDisposableTarget(url(`${MIGRATION_DB_NAME}_2`))).toThrow(/is disposable/);
    expect(() => assertDisposableTarget(url(MIGRATION_DB_NAME.slice(0, -1)))).toThrow(/is disposable/);
  });

  test('it refuses a non-local host', () => {
    expect(() => assertDisposableTarget(url(MIGRATION_DB_NAME, { host: 'db.example.com' })))
      .toThrow(/refusing a non-local host/);
  });

  test('it refuses a target that names production or staging, host or database', () => {
    expect(() => assertDisposableTarget(url('episode_metadata_test_migrations_prod')))
      .toThrow(/is disposable/); // the name check catches it first, which is the stricter refusal
    expect(() => assertDisposableTarget(url(MIGRATION_DB_NAME, { user: 'prod_writer' })))
      .toThrow(/names production or staging/);
  });

  test.each(['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'])(
    'it refuses while %s is set, whatever the URL says',
    (key) => {
      process.env[key] = 'anything';
      expect(() => assertDisposableTarget(url(MIGRATION_DB_NAME)))
        .toThrow(new RegExp(`refusing to act while ${key} is set`));
    },
  );

  test('it refuses the wrong NODE_ENV in each direction', () => {
    process.env.NODE_ENV = 'production';
    expect(() => assertDisposableTarget(url(MIGRATION_DB_NAME), { expectEnv: 'test' }))
      .toThrow(/refusing to act with NODE_ENV=production, expected test/);
    process.env.NODE_ENV = 'test';
    // Provisioning (which may create and drop) expects development, so a
    // test-environment process cannot reach the creating path.
    expect(() => assertDisposableTarget(url(MIGRATION_DB_NAME), { expectEnv: 'development' }))
      .toThrow(/expected development/);
  });

  test('it refuses an unreadable or non-postgres connection string', () => {
    expect(() => assertDisposableTarget('not a url')).toThrow(/unreadable connection string/);
    expect(() => assertDisposableTarget('mysql://u:p@127.0.0.1/x')).toThrow(/not a postgres URL/);
    expect(() => assertDisposableTarget('')).toThrow(/no connection string given/);
  });
});

describe('tableSetGuard reports a missing table as this suite\'s failure', () => {
  // A stub client, so the guard's own tests need no database. The guard opens
  // its own connection from DATABASE_URL; `connect` replaces that.
  const fakeConnect = (tablesRef) => () => ({
    connect: async () => {},
    end: async () => {},
    query: async () => ({ rows: tablesRef.current.map((t) => ({ table_name: t })) }),
  });

  const ORIGINAL_URL = process.env.DATABASE_URL;
  beforeEach(() => { process.env.DATABASE_URL = 'postgres://u:p@127.0.0.1:5432/stub'; });
  afterEach(() => { process.env.DATABASE_URL = ORIGINAL_URL; });

  test('check() names every table the suite dropped and did not recreate', async () => {
    const tablesRef = { current: ['a', 'b', 'c'] };
    const hooks = captureHooks({ connect: fakeConnect(tablesRef) });
    await hooks.before();
    tablesRef.current = ['a']; // the suite dropped b and c and never put them back
    await expect(hooks.after()).rejects.toThrow(/dropped 2 table\(s\).*b, c/s);
  });

  test('check() passes when everything is back, and extra tables are not a failure', async () => {
    const tablesRef = { current: ['a', 'b'] };
    const hooks = captureHooks({ connect: fakeConnect(tablesRef) });
    await hooks.before();
    tablesRef.current = ['a', 'b', 'new_one'];
    await expect(hooks.after()).resolves.toBeUndefined();
  });

  test('a failed snapshot is reported, not swallowed into a pass', async () => {
    const breaking = () => ({
      connect: async () => { throw new Error('connection refused'); },
      end: async () => {},
      query: async () => ({ rows: [] }),
    });
    const hooks = captureHooks({ connect: breaking });
    await hooks.before();
    await expect(hooks.after()).rejects.toThrow(/the before-snapshot failed \(connection refused\)/);
  });

  test('without DATABASE_URL it refuses rather than reporting a clean schema', async () => {
    delete process.env.DATABASE_URL;
    const hooks = captureHooks({});
    await hooks.before();
    await expect(hooks.after()).rejects.toThrow(/DATABASE_URL is not set/);
  });

  /**
   * tableSetGuard registers real beforeAll/afterAll hooks, which cannot be
   * called from inside a test. So they are captured: the global hooks are
   * swapped for collectors for the length of the call.
   */
  function captureHooks(opts) {
    const hooks = {};
    const realBeforeAll = global.beforeAll;
    const realAfterAll = global.afterAll;
    global.beforeAll = (fn) => { hooks.before = fn; };
    global.afterAll = (fn) => { hooks.after = fn; };
    try {
      const g = tableSetGuard({ label: 'fixture', ...opts });
      g.snapshot();
      g.check();
    } finally {
      global.beforeAll = realBeforeAll;
      global.afterAll = realAfterAll;
    }
    return hooks;
  }
});

describe('the network guard is installed in the default project', () => {
  // Acceptance check 2. Both projects declare setupFiles themselves, because
  // a root-level setupFiles is NOT inherited by a project; if that were
  // wrong, the hooks below would be missing and this test would fail.
  test('every hook the guard installs is in place', () => {
    const status = core.hookStatus();
    expect(Object.keys(status).length).toBeGreaterThan(10);
    expect(Object.entries(status).filter(([, v]) => v !== true)).toEqual([]);
  });

  test('an outbound attempt to a host that is not on the allowlist is recorded', () => {
    // Observed where the guard actually writes: its run directory. The sink
    // is captured by closure when the guard is installed, so replacing
    // state.writeLine afterwards would see nothing even though the guard is
    // working — which is how this test first failed.
    const runDir = process.env.NETWORK_GUARD_RUN_DIR;
    expect(runDir).toBeTruthy();
    const eventsFile = path.join(runDir, `events-${process.pid}.jsonl`);
    const before = fs.existsSync(eventsFile) ? fs.readFileSync(eventsFile, 'utf8').length : 0;

    const socket = new net.Socket();
    let thrown = null;
    try {
      // TEST-NET-2 (RFC 5737): not routable, and not on the allowlist. The
      // destination and port are exactly as before; what is added is a
      // deliberately invalid localAddress, so that NOTHING is ever opened.
      //
      // Why that prevents a native connection: lookupAndConnect in Node's
      // lib/net.js validates localAddress as its second statement, before the
      // literal-IP connection branch and before any DNS --
      //     if (localAddress && !isIP(localAddress)) {
      //       throw new ERR_INVALID_IP_ADDRESS(localAddress);
      //     }
      // (v20.20.2, lines 1289-1291; the literal-IP branch is at 1323-1335, and
      // blob 05239dacf3e6e0378870affd67dbaa6d211d3cd0 is shared with v20.x).
      // Socket.prototype.connect calls lookupAndConnect with no try/catch, so
      // the throw is synchronous and no handle connect is reached. Note that a
      // custom `lookup` would NOT work here: options.lookup is read only after
      // the literal-IP branch, which a literal address takes.
      //
      // The guard still sees the real destination: guardedConnect calls
      // record('socket', target) BEFORE it calls through to Node
      // (tests/networkGuard/core.js:533-549), and connectTarget() reads only
      // host/hostname, port and path, so localAddress is invisible to the
      // classification. The record asserted below is therefore the guard's own,
      // produced by the real report-mode path -- this is a detection test, not
      // a transport test and not an enforcement test.
      socket.connect({ host: '198.51.100.7', port: 9, localAddress: 'not-an-ip' });
    } catch (err) {
      thrown = err;
    } finally {
      socket.destroy();
    }
    // Exactly the validation refusal. A connection that was actually attempted
    // and then refused (ECONNREFUSED, ETIMEDOUT, EHOSTUNREACH) fails this, so
    // connection refusal is never accepted as equivalent evidence.
    expect(thrown).not.toBeNull();
    expect(thrown.code).toBe('ERR_INVALID_IP_ADDRESS');

    const added = fs.readFileSync(eventsFile, 'utf8').slice(before)
      .split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const mine = added.filter((e) => e.host === '198.51.100.7');
    expect(mine.length).toBeGreaterThan(0);
    expect(mine[0].transport).toBe('socket');
    // Stage 3a is report-only outside a canary scope: the guard RECORDS the
    // attempt and lets the call proceed. Outright rejection is proven by
    // tests/unit/guards/networkGuard.canary.test.js, which is the only file
    // the canary helper permits (tests/networkGuard/canary-manifest.json).
    expect(mine[0].action).toBe('reported');
  });

  test('the project that owns this file is the default one', () => {
    // If this file were ever swept into the migrations project, DATABASE_URL
    // would have been repointed and this would fail.
    expect(path.basename(__filename)).toBe('migrationDatabaseGuard.test.js');
    expect(process.env.MIGRATION_TEST_DB).toBeUndefined();
  });
});
