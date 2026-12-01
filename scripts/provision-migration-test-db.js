#!/usr/bin/env node
'use strict';

/**
 * Create the disposable database the `migrations` Jest project uses, and run
 * the migration chain into it (#3966; Evoni, 2026-12-01).
 *
 *   node scripts/provision-migration-test-db.js              # create if absent, then migrate
 *   node scripts/provision-migration-test-db.js --recreate   # drop it first
 *
 * Why a separate database at all: three test files roll real migrations back
 * and drop tables. Run against the database every other integration suite is
 * using, one refused rollback left the schema short of tables and the rest of
 * the run failed for reasons that looked like product bugs. Those three --
 * voiceStudio, lorePulseRename and episodeWardrobeMigration -- are the whole
 * `migrations` Jest project, alongside its self-test. Five further files were
 * examined and excluded because they cannot damage a shared database;
 * jest.config.js names all eight and gives the reason for each.
 *
 * Two different safety questions, deliberately kept apart:
 *
 *   PROVISIONING (here) runs under NODE_ENV=development, because that is the
 *   environment `sequelize db:migrate` is configured for in this repo, and it
 *   is the only step allowed to CREATE or DROP a database.
 *
 *   RUNTIME (tests/projects/migrationsAfterEnv.js) runs under NODE_ENV=test
 *   and never creates or drops anything; it only points the suites at the
 *   database and refuses to start if it is missing.
 *
 * Every guard is checked BEFORE the first connection is opened, and the
 * default is additive: without --recreate nothing is dropped. --recreate is
 * refused unless the target passes every check in
 * tests/helpers/migrationDatabase.js, which requires the exact disposable
 * name -- never a prefix, and never the ordinary test database.
 */

/* eslint-disable no-console */

const { spawnSync } = require('child_process');
const { Client } = require('pg');
const {
  MIGRATION_DB_NAME,
  assertDisposableTarget,
  migrationDatabaseUrl,
  parseUrl,
} = require('../tests/helpers/migrationDatabase');

const RECREATE = process.argv.includes('--recreate');

async function main() {
  // sequelize's own config loads dotenv; do the same so a local .env supplies
  // TEST_DATABASE_URL, and so the DB_* check below sees what migrate would.
  require('dotenv').config();

  const base = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  if (!base) {
    throw new Error('Set TEST_DATABASE_URL (or DATABASE_URL) to the test cluster first.');
  }
  const target = migrationDatabaseUrl(base);

  // Guard before connecting. NODE_ENV must be development here: this is the
  // provisioning step, and it is the only one that may create or drop.
  if (!process.env.NODE_ENV) process.env.NODE_ENV = 'development';
  assertDisposableTarget(target, { expectEnv: 'development' });

  const { host, port, database } = parseUrl(target);
  // The maintenance connection: same cluster and login, the `postgres`
  // database, because a database cannot be created from inside itself.
  const adminUrl = new URL(target);
  adminUrl.pathname = '/postgres';

  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    const { rows } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [database]);
    const exists = rows.length > 0;

    if (exists && RECREATE) {
      // Only ever this one name: assertDisposableTarget above refuses
      // anything else, including the ordinary test database.
      console.log(`[provision] dropping ${database} on ${host}:${port} (--recreate)`);
      await admin.query(`DROP DATABASE IF EXISTS "${database}"`);
    } else if (exists) {
      console.log(`[provision] ${database} already exists on ${host}:${port}; migrating it`);
    }

    if (!exists || RECREATE) {
      console.log(`[provision] creating ${database} on ${host}:${port}`);
      await admin.query(`CREATE DATABASE "${database}"`);
    }
  } finally {
    await admin.end();
  }

  // Run the one migration tree that runs (src/migrations/, per .sequelizerc).
  // Production migration files are not touched by any of this.
  console.log(`[provision] running migrations into ${database}`);
  const res = spawnSync('npx', ['sequelize', 'db:migrate'], {
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'development', DATABASE_URL: target, TEST_DATABASE_URL: target },
  });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(`sequelize db:migrate exited ${res.status}`);

  const check = new Client({ connectionString: target });
  await check.connect();
  try {
    const { rows } = await check.query(
      "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'",
    );
    console.log(`[provision] ${database} ready: ${rows[0].n} tables`);
    if (rows[0].n === 0) throw new Error('no tables after migrating: something went wrong');
  } finally {
    await check.end();
  }
}

main().catch((err) => {
  console.error(`[provision] ${err.message}`);
  console.error(`[provision] nothing was changed unless a line above says so. Target: ${MIGRATION_DB_NAME}`);
  process.exit(1);
});
