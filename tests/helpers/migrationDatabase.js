'use strict';

/**
 * The disposable database the destructive migration suites use, and the
 * guards around it (#3966; Evoni, 2026-12-01).
 *
 * THREE test files roll a migration back AND drop tables in the database
 * every other integration suite is using, so a rollback that refused halfway
 * -- as the edit-tables migration rightly does while a protected table holds
 * rows -- left tables dropped and never recreated, and every later file in
 * the run failed for reasons that looked like product bugs. The fix is
 * isolation: those three run against a database of their own.
 *
 * Three, not eight. Eight files were suspected and all eight were read
 * (2026-12-01); five cannot damage a shared database and were deliberately
 * left where they are. jest.config.js names each of the eight and says which
 * group it is in and why, so the boundary is not re-derived from a filename.
 *
 * Nothing here relaxes a guard. The migration's own refusal to drop a
 * populated protected table is untouched; this only changes WHICH database
 * the suite talks to, and the disposable one starts empty so the refusal is
 * simply not provoked by other suites' fixtures.
 */

/**
 * The one database the destructive suites may touch. Exact, never a prefix.
 *
 * The name deliberately keeps `episode_metadata_test` as its prefix: all
 * three suites skip themselves unless DATABASE_URL contains that string
 * (their own pre-existing guard against ever running outside a test
 * database). A name like `episode_metadata_migrations_test` would make them
 * all silently skip -- a green run proving nothing -- so the prefix stays and
 * every check here compares the FULL name with ===, never a prefix.
 */
const MIGRATION_DB_NAME = 'episode_metadata_test_migrations';

/** The database ordinary suites use, which must never be dropped from here. */
const ORDINARY_DB_NAMES = Object.freeze([
  'episode_metadata_test',
  'episode_metadata_test_fresh',
]);

const LOOPBACK = Object.freeze(['localhost', '127.0.0.1', '::1', 'postgres', 'db']);

/** Parse a postgres URL into the parts the guards check. Throws on nonsense. */
function parseUrl(url) {
  if (!url || typeof url !== 'string') throw new Error('migrationDatabase: no connection string given');
  let u;
  try { u = new URL(url); } catch (err) { throw new Error(`migrationDatabase: unreadable connection string (${err.message})`); }
  if (!/^postgres(ql)?:$/.test(u.protocol)) throw new Error(`migrationDatabase: not a postgres URL (${u.protocol})`);
  return { host: u.hostname, port: u.port || '5432', database: decodeURIComponent(u.pathname.replace(/^\//, '')), user: u.username };
}

/**
 * Every condition that must hold before this process may create, drop or
 * migrate the disposable database. A name prefix alone is not enough
 * (Evoni's requirement 3), so each is checked and the first failure throws
 * with the reason.
 *
 * @param {string} url the target connection string
 * @param {{ expectEnv?: string }} opts `test` at runtime; provisioning runs
 *   under NODE_ENV=development because that is what `sequelize db:migrate`
 *   uses, so the caller states which it expects rather than this guessing.
 */
function assertDisposableTarget(url, { expectEnv = 'test' } = {}) {
  const { host, database, user } = parseUrl(url);

  if (process.env.NODE_ENV !== expectEnv) {
    throw new Error(`migrationDatabase: refusing to act with NODE_ENV=${process.env.NODE_ENV || '(unset)'}, expected ${expectEnv}`);
  }
  // Exact match, so neither a prefix nor a suffix of the ordinary database
  // can be mistaken for the disposable one.
  if (database !== MIGRATION_DB_NAME) {
    throw new Error(`migrationDatabase: refusing to act on database "${database}"; only "${MIGRATION_DB_NAME}" is disposable`);
  }
  if (ORDINARY_DB_NAMES.includes(database)) {
    throw new Error(`migrationDatabase: "${database}" is an ordinary test database and is never dropped from here`);
  }
  if (!LOOPBACK.includes(host)) {
    throw new Error(`migrationDatabase: refusing a non-local host "${host}"; the disposable database is local or the CI service`);
  }
  // A production credential set means this process is configured for
  // production, whatever the URL says: refuse before connecting at all.
  for (const key of ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) {
    if (process.env[key]) {
      throw new Error(`migrationDatabase: refusing to act while ${key} is set; production configuration is present in this process`);
    }
  }
  if (/prod|staging|live/i.test(database) || /prod|staging|live/i.test(host) || /prod/i.test(String(user))) {
    throw new Error('migrationDatabase: refusing a target that names production or staging');
  }
  return { host, database, user };
}

/** The disposable database's URL, derived from the cluster the tests already use. */
function migrationDatabaseUrl(fromUrl) {
  const base = fromUrl || process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  if (!base) throw new Error('migrationDatabase: TEST_DATABASE_URL or DATABASE_URL must be set to locate the cluster');
  const u = new URL(base);
  u.pathname = `/${MIGRATION_DB_NAME}`;
  return u.toString();
}

/**
 * The table-set guard the destructive suites use.
 *
 * It takes a snapshot of the public tables BEFORE the suite does anything,
 * and compares it AFTER everything the suite does, so a rollback that refused
 * halfway fails in the file responsible instead of in whichever later file
 * happens to read the missing table first -- which is exactly how #3966
 * stayed hidden.
 *
 * It opens its OWN short-lived connection from DATABASE_URL each time rather
 * than borrowing the suite's Sequelize instance. That is not fastidiousness:
 * voiceStudio closes its connection manager in its own afterAll, which runs
 * before this one, and borrowing it failed with "getConnection was called
 * after the connection manager was closed".
 *
 * Two call sites on purpose. Jest runs `beforeAll` and `afterAll` in
 * declaration order (measured on this repo's Jest, not assumed), so the
 * snapshot must be declared FIRST in the file and the check LAST, after the
 * suite's own restore has run:
 *
 *     const schemaGuard = tableSetGuard({ label: 'voiceStudio' });
 *     schemaGuard.snapshot();   // at the top of the file
 *     ...
 *     schemaGuard.check();      // at the very bottom of the file
 *
 * `check` reports a missing table as a failure of this suite, and never
 * swallows the suite's own failures: an `afterAll` error is reported in
 * addition to the test errors, not instead of them (measured in
 * tests/unit/guards/schemaGuardReporting.test.js), so a suite that failed a
 * test AND broke the schema shows both.
 *
 * @param {{ label?: string, connect?: function }} opts `connect` is for the
 *   guard's own tests, which must not need a database.
 */
function tableSetGuard({ label = 'migration suite', connect = null } = {}) {
  const state = { before: null, snapshotError: null };

  async function tableNames() {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set, so the schema cannot be checked');
    const client = connect ? connect(url) : new (require('pg').Client)({ connectionString: url });
    await client.connect();
    try {
      const { rows } = await client.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
      );
      return new Set(rows.map((r) => r.table_name));
    } finally {
      try {
        await client.end();
      } catch (err) {
        console.error(`${label}: could not close the schema-check connection: ${err.message}`);
      }
    }
  }

  return {
    /** Declare FIRST in the file. */
    snapshot() {
      beforeAll(async () => {
        try {
          state.before = await tableNames();
        } catch (err) {
          // Recorded, not thrown: the suite's own failure, if any, is the
          // more useful one, and `check` turns this into a clear message.
          state.snapshotError = err.message;
          console.error(`${label}: could not snapshot the schema before the suite: ${err.message}`);
        }
      }, 60000);
    },

    /** Declare LAST in the file, after the suite's own restore. */
    check() {
      afterAll(async () => {
        if (state.snapshotError) {
          throw new Error(`${label}: the before-snapshot failed (${state.snapshotError}), so the schema could not be checked.`);
        }
        if (!state.before) return; // the suite never started; nothing was dropped
        let after;
        try {
          after = await tableNames();
        } catch (err) {
          throw new Error(`${label}: could not check the schema after the suite (${err.message}).`);
        }
        const missing = [...state.before].filter((t) => !after.has(t)).sort();
        if (missing.length) {
          throw new Error(
            `${label}: this suite dropped ${missing.length} table(s) and did not recreate them — `
            + `${missing.join(', ')}. The migration rollback did not complete. `
            + 'Reported here, in the suite responsible, rather than in whichever suite reads those tables next (#3966).',
          );
        }
      }, 60000);
    },
  };
}

module.exports = {
  MIGRATION_DB_NAME,
  ORDINARY_DB_NAMES,
  tableSetGuard,
  assertDisposableTarget,
  migrationDatabaseUrl,
  parseUrl,
};
