'use strict';

/**
 * The `migrations` Jest project's own setup (#3966; Evoni, 2026-12-01).
 *
 * THREE test files roll real migrations back and drop tables. Until now they
 * did that in the same database every other integration suite was using, so
 * one refused rollback left the schema short of tables and the rest of the
 * run failed for reasons that looked like product bugs. Those three now run
 * against a disposable database of their own, and this file is what points
 * them at it.
 *
 * Three, not eight: eight were suspected, all eight were read, and five
 * cannot damage a shared database -- four drive the migration through a
 * recorder standing in for queryInterface with no connection at all, and
 * activityLogsMigration creates and drops a scratch database of its own.
 * jest.config.js lists all eight with the reason for each.
 *
 * This file is the LAST entry in the project's `setupFilesAfterEnv`, after
 * tests/setup.js -- which is the file that maps TEST_DATABASE_URL onto
 * DATABASE_URL. Overriding earlier would be overwritten by it. Both names
 * are set, because src/config/sequelize.js prefers TEST_DATABASE_URL and
 * src/config/database.js reads DATABASE_URL.
 *
 * Jest requires every `setupFilesAfterEnv` entry before it requires the test
 * file, so this runs before the suite's own `require('../../src/models')`
 * and the models connect to the disposable database, not the ordinary one.
 *
 * It never falls back. If the disposable database is missing the project
 * fails with the command that creates it; silently using the ordinary test
 * database is the very fault this change exists to remove.
 */

const { MIGRATION_DB_NAME, assertDisposableTarget, migrationDatabaseUrl, parseUrl } = require('../helpers/migrationDatabase');

const ordinary = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || null;
if (!ordinary) {
  throw new Error(
    'The migrations Jest project needs TEST_DATABASE_URL (or DATABASE_URL) set, to know which cluster to '
    + `put ${MIGRATION_DB_NAME} on.`,
  );
}

const target = migrationDatabaseUrl(ordinary);
// Runtime safety: NODE_ENV must be test, the database must be exactly the
// disposable one, the host local, and no production DB_* variable present.
assertDisposableTarget(target, { expectEnv: 'test' });

process.env.TEST_DATABASE_URL = target;
process.env.DATABASE_URL = target;
process.env.MIGRATION_TEST_DB = MIGRATION_DB_NAME;

// A suite that wants to be sure reads this instead of re-deriving the URL.
global.__MIGRATION_TEST_DB__ = MIGRATION_DB_NAME;

beforeAll(async () => {
  // The assertion above proves the target is allowed. This proves it EXISTS,
  // before a suite starts dropping tables, and says how to create it rather
  // than falling back to the database other suites are using.
  const { Client } = require('pg');
  const client = new Client({ connectionString: target });
  try {
    await client.connect();
    const { rows } = await client.query('SELECT current_database() AS db');
    if (rows[0].db !== MIGRATION_DB_NAME) {
      throw new Error(`connected to "${rows[0].db}" instead of "${MIGRATION_DB_NAME}"`);
    }
    const { rows: tables } = await client.query(
      "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'",
    );
    if (tables[0].n === 0) {
      throw new Error(`"${MIGRATION_DB_NAME}" exists but has no tables: its migrations have not been run`);
    }
  } catch (err) {
    const { host, port } = parseUrl(target);
    throw new Error(
      `The migrations test database is not usable (${err.message}).\n`
      + `  expected: ${MIGRATION_DB_NAME} on ${host}:${port}\n`
      + '  create it with: npm run test:migrations:setup\n'
      + '  These suites drop and recreate tables, so they are never run against the ordinary test database.',
    );
  } finally {
    try {
      await client.end();
    } catch (err) {
      // The check above has already decided pass or fail; a failure to close
      // this one-off connection is worth printing but must not replace it.
      console.error(`[migrations project] could not close the probe connection: ${err.message}`);
    }
  }
}, 60000);
