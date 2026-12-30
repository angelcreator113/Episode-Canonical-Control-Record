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
 * setting, the role each process may use, and the name of the verification
 * database it must not run against. Missing, malformed, contradictory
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
// One secure-file mechanism, not a second: the same lstat / O_NOFOLLOW / fstat
// / dev-ino sequence the worker's credential reader uses, extracted there so
// both callers share it. The identity document holds no secret, but it is an
// authorization authority, so its integrity is mandatory.
const { readVerifiedFile, CredentialFileError } = require('../workers/workerCredentials');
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

  // The directory that holds it must be trustworthy too: a file cannot be
  // relied on inside a directory whose group or others may replace it.
  const dir = path.dirname(file);
  try {
    const dirStat = fs.lstatSync(dir);
    const uid = opts.uid !== undefined ? opts.uid : (typeof process.getuid === 'function' ? process.getuid() : null);
    if (!dirStat.isDirectory()) return { ok: false, reason: 'the deployment configuration directory is not a directory' };
    if (uid !== null && dirStat.uid !== uid) return { ok: false, reason: 'the deployment configuration directory is not owned by the user this process runs as' };
    if ((dirStat.mode & 0o022) !== 0) return { ok: false, reason: 'the deployment configuration directory may be written by its group or by others' };
  } catch (err) {
    return { ok: false, reason: 'the deployment configuration directory cannot be found or read' };
  }

  let raw;
  try {
    raw = readVerifiedFile(file, {
      fs: opts.fs, uid: opts.uid,
      label: 'deployment identity file',
      ownerPhrase: 'the user this process runs as',
    }).toString('utf8');
  } catch (err) {
    if (err instanceof CredentialFileError) return { ok: false, reason: err.message };
    return { ok: false, reason: 'the deployment identity file could not be checked' };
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
  // this check refuse when a process would start against it by mistake, so on
  // the managed development path the declaration is MANDATORY. An identity
  // file that simply omitted it used to pass validation and leave the runtime
  // refusal further down with nothing to compare against: the protection was
  // only as good as the file the owner happened to write. Only this path is
  // affected -- production and ordinary unmanaged startup never reach here.
  const verification = parsed.verificationDatabase;
  if (verification === undefined) {
    return { ok: false, reason: 'the deployment identity file declares no verification database, which this deployment requires' };
  }
  if (!isPlainObject(verification) || typeof verification.name !== 'string' || verification.name.trim() === '') {
    return { ok: false, reason: 'the declared verification database section is malformed' };
  }
  // The runtime comparison further down is exact, against the name the ORM
  // resolves, so a padded name would be accepted here and match nothing there:
  // the refusal it exists to raise would silently never fire. Refusing the
  // padding keeps that comparison honest without normalizing anything, which
  // is also how the declared active name is treated.
  if (verification.name !== verification.name.trim()) {
    return { ok: false, reason: 'the declared verification database name has leading or trailing whitespace' };
  }
  if (verification.name === db.name) {
    return { ok: false, reason: 'the identity file declares the same name for the active development and verification databases' };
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
  // The pool is checked whatever the ORM resolved: an authorized Sequelize role
  // does not authorize a different pool role. It may legitimately be either
  // declared role, because the two consumers' logins are configured
  // separately, but it may not be one this deployment never declared.
  // Fail closed, not merely on a mismatch. With DB_USER unset the pool is given
  // no user at all (src/config/database.js leaves it to pg), and pg's own
  // defaults.js:5 then connects as process.env.USER — the operating system
  // account. A truthiness guard would skip validation in exactly that case.
  if (!roles.pool) {
    return {
      action: 'refuse',
      message: 'Refusing to start: no database role is configured for the connection pool, which would otherwise connect as the operating system account.',
    };
  }
  if (!Object.values(declared.roles).includes(roles.pool)) {
    return {
      action: 'refuse',
      message: 'Refusing to start: the connection pool would connect as a role this deployment does not declare.',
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
