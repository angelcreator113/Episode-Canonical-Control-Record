'use strict';

/**
 * One shared configuration-resolution contract for the two database consumers
 * in this repository, so that what each of them WOULD connect to can be read
 * without building anything.
 *
 *   src/config/sequelize.js  the Sequelize ORM, loaded by src/models/index.js
 *   src/config/database.js   the pg Pool, loaded by src/db.js and others
 *
 * This module constructs no Sequelize instance, no pg Pool, no Redis client
 * and no queue, and it requires nothing that does. It is safe to load before
 * any service-dependent module.
 *
 * It deliberately does NOT resolve usernames or passwords. The production
 * Sequelize block exposes its login through lazy getters (config/sequelize.js
 * :165-166) that read a credential file when touched, and the worker holds its
 * own login in memory (src/config/dbCredentials.js). Reading either here would
 * both widen this module and put a credential where one is not needed: a
 * target is a host, a port, a database name and an SSL setting.
 *
 * The two consumers do not agree today, and this module exposes that rather
 * than hiding it: the production Sequelize block ignores DATABASE_URL on
 * purpose (config/sequelize.js:141-143), while the pg Pool honours it in every
 * environment (config/database.js:23). Whether that difference is intended is
 * a separate question; nothing here changes either behaviour.
 */

/**
 * Parse a postgres connection URL. Moved verbatim from config/sequelize.js so
 * that both consumers and this contract share one parser; its warning and
 * error wording, its rejection of a URL without a hostname or username, and
 * its port default are unchanged.
 */
function parseDatabaseUrl(url) {
  if (!url) return null;

  try {
    const parsed = new URL(url);

    if (!parsed.hostname || !parsed.username) {
      console.warn('⚠️  Invalid DATABASE_URL format');
      return null;
    }

    return {
      username: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      host: parsed.hostname,
      port: parseInt(parsed.port || '5432'),
      database: parsed.pathname.replace(/^\//, '').split('?')[0],
    };
  } catch (error) {
    console.error('❌ Error parsing DATABASE_URL:', error.message);
    return null;
  }
}

/** A URL's target without its login. */
function targetFromUrl(url) {
  const parsed = parseDatabaseUrl(url);
  if (!parsed) return null;
  return { host: parsed.host, port: parsed.port, database: parsed.database };
}

/**
 * What the pg Pool in config/database.js would connect to, by its own
 * precedence: DATABASE_URL first (:23), otherwise the discrete settings with
 * its own defaults (:30-32).
 */
function resolvePoolTarget(env = process.env) {
  const ssl = env.DB_SSL === 'true';
  const fromUrl = env.DATABASE_URL ? targetFromUrl(env.DATABASE_URL) : null;
  if (env.DATABASE_URL && fromUrl) {
    return { ...fromUrl, ssl, source: 'DATABASE_URL' };
  }
  if (env.DATABASE_URL && !fromUrl) {
    // The Pool passes the string to pg whatever this parser made of it.
    return { host: null, port: null, database: null, ssl, source: 'DATABASE_URL (unparseable)' };
  }
  return {
    host: env.DB_HOST || '127.0.0.1',
    port: parseInt(env.DB_PORT || '5432', 10),
    database: env.DB_NAME || 'episode_metadata',
    ssl,
    source: 'DB_* settings',
  };
}

/**
 * What the Sequelize block for this NODE_ENV would connect to, by that block's
 * own precedence: development (:86) and test (:120) take a URL first, while
 * production (:167-168) reads the discrete settings only.
 */
function resolveSequelizeTarget(env = process.env, nodeEnv = env.NODE_ENV) {
  const ssl = env.DB_SSL === 'true';

  if (nodeEnv === 'production') {
    return {
      host: env.DB_HOST || null,
      port: parseInt(env.DB_PORT || '5432'),
      database: env.DB_NAME || env.DB_DATABASE || null,
      ssl,
      source: 'DB_* settings (production block; DATABASE_URL not consulted)',
    };
  }

  if (nodeEnv === 'test') {
    const fromTest = targetFromUrl(env.TEST_DATABASE_URL);
    if (fromTest) return { ...fromTest, ssl: false, source: 'TEST_DATABASE_URL' };
    const fromUrl = targetFromUrl(env.DATABASE_URL);
    if (fromUrl) return { ...fromUrl, ssl: false, source: 'DATABASE_URL' };
    return {
      host: env.DB_HOST || 'localhost',
      port: parseInt(env.DB_PORT || '5432'),
      database: env.DB_NAME || env.DB_DATABASE || null,
      ssl: false,
      source: 'DB_* settings',
    };
  }

  const fromUrl = targetFromUrl(env.DATABASE_URL);
  if (fromUrl) return { ...fromUrl, ssl, source: 'DATABASE_URL' };
  return {
    host: env.DB_HOST || 'localhost',
    port: parseInt(env.DB_PORT || '5432'),
    database: env.DB_NAME || env.DB_DATABASE || null,
    ssl,
    source: 'DB_* settings',
  };
}

/**
 * The account name each consumer would actually connect as. Not a guess at
 * DB_USER: config/sequelize.js:140-144 reads the worker's held login FIRST and
 * only then DB_USER || DB_USERNAME, and the pg Pool hands pg a
 * connectionString when DATABASE_URL is set (config/database.js:23-28), so the
 * URL's own username wins there.
 *
 * `held` is passed in -- this module reads no credential source itself. Only
 * names are returned; no password is read, compared or returned anywhere here.
 */
function resolveEffectiveRole(env = process.env, held = null) {
  const urlUser = env.DATABASE_URL ? (parseDatabaseUrl(env.DATABASE_URL) || {}).username : undefined;
  return {
    sequelize: (held && held.user) || env.DB_USER || env.DB_USERNAME || null,
    pool: (env.DATABASE_URL ? urlUser : env.DB_USER) || null,
  };
}

/** Both targets, and whether they select the same database. */
function resolveAll(env = process.env, nodeEnv = env.NODE_ENV) {
  const sequelize = resolveSequelizeTarget(env, nodeEnv);
  const pool = resolvePoolTarget(env);
  const agree = sequelize.host === pool.host
    && sequelize.port === pool.port
    && sequelize.database === pool.database
    && sequelize.ssl === pool.ssl;
  return { sequelize, pool, agree };
}

module.exports = { parseDatabaseUrl, resolvePoolTarget, resolveSequelizeTarget, resolveEffectiveRole, resolveAll };
