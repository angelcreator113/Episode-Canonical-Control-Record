'use strict';

/**
 * Pre-start check for the managed development deployment.
 *
 * WHAT SELECTS IT. Not the absence of a file, and not NODE_ENV: the dev box
 * and production both run NODE_ENV=production, and a missing file cannot tell
 * them apart. The selector is an explicit process argument that only
 * ecosystem.dev.config.js passes, so loading .env cannot add or remove it and
 * production processes never carry it. Where the argument is absent this
 * module allows startup unchanged: ordinary local development, the isolated
 * test run and every existing production process are untouched.
 *
 * WHAT IT CHECKS. On the managed development path an external identity file is
 * mandatory and declares the expected local host, port, database name, SSL
 * setting and the role each process may use. Missing, malformed, contradictory
 * or mismatching: refuse. The file lives outside the replaceable application
 * tree, in the directory the existing scripts already treat as authoritative
 * (install-dev-app.sh:44, preflight-dev-deploy.sh:40), so it survives a tree
 * swap, a rollback and a pm2 resurrect.
 *
 * WHAT IT DOES NOT ESTABLISH. Static configuration conformity only. It does
 * not establish the identity of the database that answers, the absence of a
 * forwarded port, or infrastructure isolation. A declared role is a name in a
 * file, not proof. Actual database identity verification is separate.
 *
 * It builds no client and requires nothing that does: fs and path only,
 * through the shared resolver, which is itself free of service imports.
 */

const fsDefault = require('fs');
const os = require('os');
const path = require('path');
const { resolveAll, resolveEffectiveRole } = require('./resolveDbConfig');
// The existing trusted holder for the worker's login (Issue #3714). Required
// here rather than re-read: config/sequelize.js:141 consults exactly this, so
// what is checked is what the ORM will consume. It is a pure in-memory holder
// with no imports of its own, so it adds nothing to this module's reach, and
// only the user NAME is ever read from it.
const { getDbCredentials } = require('./dbCredentials');

/** Shared with workerStartup.js, which re-exports it; PM2 stop_exit_codes. */
const EXIT_CONFIG = 78;

const MANAGED_DEVELOPMENT_FLAG = '--managed-development';
const IDENTITY_FILENAME = 'deployment-identity.json';
const LOCAL_HOSTS = ['127.0.0.1', 'localhost'];
const ROLES = ['api', 'worker'];

function isManagedDevelopment(argv = process.argv) {
  return Array.isArray(argv) && argv.includes(MANAGED_DEVELOPMENT_FLAG);
}

/**
 * The identity file's path. EPISODE_DEV_CONF is read only to let a test point
 * at a fixture directory; it cannot weaken the check, because a path that
 * holds no valid file refuses.
 */
function identityPath(env = process.env, homedir = os.homedir()) {
  const conf = String(env.EPISODE_DEV_CONF || '').trim()
    || path.join(homedir, '.config', 'episode-dev');
  return path.join(conf, IDENTITY_FILENAME);
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/** Read and validate the file's shape. Never returns its contents on failure. */
function loadIdentity(opts = {}) {
  const fs = opts.fs || fsDefault;
  const file = opts.file || identityPath(opts.env, opts.homedir);

  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    return { ok: false, reason: 'the deployment identity file is missing or unreadable' };
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return { ok: false, reason: 'the deployment identity file is not valid JSON' };
  }

  if (!isPlainObject(parsed) || parsed.deployment !== 'managed-development') {
    return { ok: false, reason: 'the deployment identity file does not declare the managed development deployment' };
  }

  const db = parsed.database;
  if (!isPlainObject(db)) {
    return { ok: false, reason: 'the deployment identity file declares no database section' };
  }
  if (typeof db.host !== 'string' || !LOCAL_HOSTS.includes(db.host)) {
    return { ok: false, reason: 'the declared database host is missing or is not a local host' };
  }
  if (!Number.isInteger(db.port)) {
    return { ok: false, reason: 'the declared database port is missing or is not a whole number' };
  }
  if (typeof db.name !== 'string' || db.name.trim() === '') {
    return { ok: false, reason: 'the declared database name is missing' };
  }
  if (typeof db.ssl !== 'boolean') {
    return { ok: false, reason: 'the declared database SSL setting is missing or is not a boolean' };
  }
  if (!isPlainObject(db.roles) || ROLES.some((r) => typeof db.roles[r] !== 'string' || db.roles[r].trim() === '')) {
    return { ok: false, reason: 'the declared database roles are missing: one is required for each process' };
  }

  // The verification database is a different database, used for authorized
  // rehearsal and recovery verification. Declaring its name here is what lets
  // this check refuse when a process would start against it by mistake.
  const verification = parsed.verificationDatabase;
  if (verification !== undefined) {
    if (!isPlainObject(verification) || typeof verification.name !== 'string' || verification.name.trim() === '') {
      return { ok: false, reason: 'the declared verification database section is malformed' };
    }
    if (verification.name === db.name) {
      return { ok: false, reason: 'the identity file declares the same name for the active development and verification databases' };
    }
  }

  return { ok: true, identity: parsed };
}

/**
 * Compare the effective configuration of both consumers against the declared
 * identity. `role` is the account name the calling process would use: the API
 * passes its configured user, the worker the name from its credential file,
 * resolved by decideStartup before this runs. Names only; no password reaches
 * this function, and no value of any kind reaches a message.
 */
function checkStartup(opts = {}) {
  const argv = opts.argv || process.argv;
  if (!isManagedDevelopment(argv)) {
    return { action: 'allow', reason: 'not the managed development startup path' };
  }

  const processRole = opts.processRole;
  if (!ROLES.includes(processRole)) {
    return { action: 'refuse', message: 'Refusing to start: the startup check was given no known process role.' };
  }

  const loaded = loadIdentity(opts);
  if (!loaded.ok) {
    return { action: 'refuse', message: `Refusing to start: ${loaded.reason}.` };
  }

  const declared = loaded.identity.database;
  const env = opts.env || process.env;
  const { sequelize, agree } = resolveAll(env, env.NODE_ENV);

  // The managed development deployment is generated with the discrete settings
  // only: install-dev-app.sh:112 strips DATABASE_URL out of the environment it
  // writes and maps LOCAL_DB_* to DB_*. A URL on this path is therefore not a
  // supported configuration, and refusing it is preferable to interpreting it a
  // second time -- it is also what removes the pool's URL-username pathway from
  // the role check below. Production, ordinary local development and the test
  // run keep their existing URL handling untouched.
  if (String(env.DATABASE_URL || '').trim() !== '') {
    return {
      action: 'refuse',
      message: 'Refusing to start: this deployment is configured with the discrete database settings, so a connection URL is not supported here.',
    };
  }

  if (!agree) {
    return {
      action: 'refuse',
      message: 'Refusing to start: the ORM and the connection pool resolve different databases, so a stale DATABASE_URL or DB_* setting would send part of this process elsewhere.',
    };
  }

  const verificationName = loaded.identity.verificationDatabase
    && loaded.identity.verificationDatabase.name;
  if (verificationName && sequelize.database === verificationName) {
    return {
      action: 'refuse',
      message: 'Refusing to start: this process would run against the verification database, not the active development database.',
    };
  }

  for (const [field, effective, expected] of [
    ['host', sequelize.host, declared.host],
    ['port', sequelize.port, declared.port],
    ['name', sequelize.database, declared.name],
    ['SSL setting', sequelize.ssl, declared.ssl],
  ]) {
    if (effective !== expected) {
      return {
        action: 'refuse',
        message: `Refusing to start: the effective database ${field} does not match the one this deployment declares.`,
      };
    }
  }

  // The effective role, not DB_USER by assumption. A caller that has already
  // resolved its own login passes it (the worker, from its credential file,
  // before start.js hands that same object to the holder); otherwise it is
  // derived exactly as config/sequelize.js would derive it, holder first.
  const roles = resolveEffectiveRole(env, getDbCredentials());
  const effectiveRole = (typeof opts.role === 'string' && opts.role.trim() !== '')
    ? opts.role
    : roles.sequelize;

  if (!effectiveRole) {
    return { action: 'refuse', message: 'Refusing to start: no database role is configured for this process.' };
  }
  if (effectiveRole !== declared.roles[processRole]) {
    return {
      action: 'refuse',
      message: `Refusing to start: the ${processRole} would connect as a role this deployment does not authorize for it.`,
    };
  }
  // With no URL on this path both consumers read DB_USER, but assert it rather
  // than assume it, so a future divergence cannot pass unnoticed.
  if (roles.pool && roles.pool !== declared.roles[processRole] && opts.role === undefined) {
    return {
      action: 'refuse',
      message: `Refusing to start: the connection pool would connect as a role this deployment does not authorize for the ${processRole}.`,
    };
  }

  return { action: 'allow', reason: 'the effective configuration matches the declared managed development deployment' };
}

module.exports = {
  checkStartup,
  loadIdentity,
  isManagedDevelopment,
  identityPath,
  EXIT_CONFIG,
  MANAGED_DEVELOPMENT_FLAG,
  IDENTITY_FILENAME,
  LOCAL_HOSTS,
  ROLES,
};
