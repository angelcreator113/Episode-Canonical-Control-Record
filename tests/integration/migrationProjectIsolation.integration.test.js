/**
 * The `migrations` Jest project's own self-test (#3966; Evoni, 2026-12-01).
 *
 * Three suites roll real migrations back and drop tables. They used to do it
 * in the database every other integration suite was using, so one refused
 * rollback left the schema short and the rest of the run failed for reasons
 * that looked like product bugs. This file proves the isolation that fixes
 * that, from inside the project it applies to:
 *
 *   1. the project points the suites at the disposable database, not the
 *      ordinary test database;
 *   2. the network guard is installed and recording HERE too -- both projects
 *      declare setupFiles themselves, because Jest does not pass a root-level
 *      setupFiles down to a project;
 *   3. a migration that fails partway through in this project cannot change
 *      the ordinary test database at all.
 *
 * It creates and drops only a probe table of its own; no real schema table is
 * touched.
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const core = require('../networkGuard/core');
const { sequelize } = require('../../src/models');
const { MIGRATION_DB_NAME, migrationDatabaseUrl, parseUrl } = require('../helpers/migrationDatabase');

const PROBE = '_3966_isolation_probe';

const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

/** A direct connection to the ORDINARY test database, to prove it is untouched. */
function ordinaryUrl() {
  const u = new URL(process.env.DATABASE_URL);
  u.pathname = '/episode_metadata_test';
  return u.toString();
}

const tableSet = async (client) => {
  const { rows } = await client.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name",
  );
  return rows.map((r) => r.table_name);
};

(shouldSkip ? describe.skip : describe)('the migrations Jest project is isolated', () => {
  test('1. the suites in this project are pointed at the disposable database', async () => {
    expect(process.env.MIGRATION_TEST_DB).toBe(MIGRATION_DB_NAME);
    // Both names: src/config/sequelize.js prefers TEST_DATABASE_URL,
    // src/config/database.js reads DATABASE_URL.
    expect(parseUrl(process.env.DATABASE_URL).database).toBe(MIGRATION_DB_NAME);
    expect(parseUrl(process.env.TEST_DATABASE_URL).database).toBe(MIGRATION_DB_NAME);
    // And the models actually connected there, not just the environment.
    const [[{ db }]] = await sequelize.query('SELECT current_database() AS db');
    expect(db).toBe(MIGRATION_DB_NAME);
    expect(db).not.toBe('episode_metadata_test');
  });

  test('1b. the disposable URL is derived from the same cluster, never a different one', () => {
    const derived = migrationDatabaseUrl(ordinaryUrl());
    const a = parseUrl(derived);
    const b = parseUrl(process.env.DATABASE_URL);
    expect({ host: a.host, port: a.port, database: a.database }).toEqual({ host: b.host, port: b.port, database: b.database });
  });

  test('2. the network guard is installed and recording in THIS project', () => {
    const status = core.hookStatus();
    expect(Object.entries(status).filter(([, v]) => v !== true)).toEqual([]);

    const runDir = process.env.NETWORK_GUARD_RUN_DIR;
    expect(runDir).toBeTruthy();
    const eventsFile = path.join(runDir, `events-${process.pid}.jsonl`);
    const before = fs.existsSync(eventsFile) ? fs.readFileSync(eventsFile, 'utf8').length : 0;
    const net = require('net');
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
      socket.connect({ host: '198.51.100.9', port: 9, localAddress: 'not-an-ip' });
    } catch (err) {
      thrown = err;
    } finally {
      socket.destroy();
    }
    expect(thrown).not.toBeNull();
    expect(thrown.code).toBe('ERR_INVALID_IP_ADDRESS');
    const added = fs.readFileSync(eventsFile, 'utf8').slice(before)
      .split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const mine = added.filter((e) => e.host === '198.51.100.9');
    expect(mine.length).toBeGreaterThan(0);
    // Stage 3a is report-only outside a canary scope; outright rejection is
    // proven by tests/unit/guards/networkGuard.canary.test.js, the only file
    // tests/networkGuard/canary-manifest.json permits to use the canary
    // helper. What is proven here is that the guard is active in this
    // project and records what passes through it.
    expect(mine[0].action).toBe('reported');
    expect(mine[0].transport).toBe('socket');
  });

  test('3. a migration that fails partway through here cannot change the ordinary test database', async () => {
    const ordinary = new Client({ connectionString: ordinaryUrl() });
    await ordinary.connect();
    try {
      const before = await tableSet(ordinary);
      expect(before).not.toContain(PROBE);

      // The shape of the #3966 fault: create, then drop, then fail before the
      // restore. Run against this project's database.
      await sequelize.query(`CREATE TABLE ${PROBE} (id int)`);
      let thrown = null;
      try {
        await sequelize.query(`DROP TABLE ${PROBE}`);
        throw new Error('simulated: the rollback refused before the restore');
      } catch (err) {
        thrown = err;
      }
      expect(thrown.message).toMatch(/simulated/);

      // The probe was created and dropped in the disposable database...
      const [[{ gone }]] = await sequelize.query(`SELECT to_regclass('public.${PROBE}') IS NULL AS gone`);
      expect(gone).toBe(true);

      // ...and the ordinary test database is byte-for-byte the same list of
      // tables it was before, with no trace of the probe.
      const after = await tableSet(ordinary);
      expect(after).toEqual(before);
      expect(after).not.toContain(PROBE);
    } finally {
      // Leave nothing behind even if an expectation above failed.
      await sequelize.query(`DROP TABLE IF EXISTS ${PROBE}`);
      await ordinary.end();
    }
  });
});
