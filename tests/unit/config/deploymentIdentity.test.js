/**
 * The managed development pre-start check. Every identity file here is a
 * synthetic fixture passed through an injected fs: no file is read from a real
 * server, and no real database name, role or credential appears.
 */
const { checkStartup, loadIdentity, isManagedDevelopment, identityPath, EXIT_CONFIG, MANAGED_DEVELOPMENT_FLAG } =
  require('../../../src/config/deploymentIdentity');

const FLAG = MANAGED_DEVELOPMENT_FLAG;
const ARGV = ['node', 'server.js', FLAG];

// A synthetic deployment, not a real one.
const identity = (over = {}, dbOver = {}) => ({
  deployment: 'managed-development',
  database: {
    host: '127.0.0.1', port: 5432, name: 'fixture_active', ssl: false,
    roles: { api: 'fixture_api_role', worker: 'fixture_worker_role' },
    ...dbOver,
  },
  verificationDatabase: { name: 'fixture_verification' },
  ...over,
});

const fsWith = (contents) => ({ readFileSync: () => (contents instanceof Error ? (() => { throw contents; })() : contents) });
const fsFor = (obj) => fsWith(JSON.stringify(obj));
const missingFs = { readFileSync: () => { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; } };

const envFor = (over = {}) => ({
  NODE_ENV: 'production', DB_HOST: '127.0.0.1', DB_PORT: '5432',
  DB_NAME: 'fixture_active', DB_SSL: 'false', ...over,
});

const run = (over = {}) => checkStartup({
  argv: ARGV, processRole: 'api', role: 'fixture_api_role',
  env: envFor(over.env), fs: over.fs || fsFor(identity(over.identity, over.db)), file: '/fixture/deployment-identity.json',
  ...(over.extra || {}),
});

describe('the managed development deployment check', () => {
  test('the exit code is the one PM2 is told to stop on', () => {
    expect(EXIT_CONFIG).toBe(78);
  });

  describe('what selects it', () => {
    test('only the explicit argument selects it; nothing in the environment can', () => {
      expect(isManagedDevelopment(['node', 'server.js'])).toBe(false);
      expect(isManagedDevelopment(ARGV)).toBe(true);
      expect(isManagedDevelopment(undefined)).toBe(false);
    });

    test('without the argument startup is allowed and nothing is read', () => {
      const fs = { readFileSync: jest.fn() };
      const r = checkStartup({ argv: ['node', 'server.js'], processRole: 'api', env: envFor(), fs });
      expect(r.action).toBe('allow');
      expect(fs.readFileSync).not.toHaveBeenCalled();
    });

    test('a production process, which carries no such argument, is unaffected', () => {
      expect(checkStartup({ argv: ['node', '/srv/app/src/server.js'], processRole: 'api',
        env: { NODE_ENV: 'production', DB_HOST: 'rds.example.test', DB_NAME: 'canon' } }).action).toBe('allow');
    });

    test('the identity file is looked for outside the application tree', () => {
      expect(identityPath({}, '/home/someone')).toBe('/home/someone/.config/episode-dev/deployment-identity.json');
      expect(identityPath({ EPISODE_DEV_CONF: '/elsewhere' })).toBe('/elsewhere/deployment-identity.json');
    });
  });

  describe('the identity file itself', () => {
    test('a missing file refuses', () => {
      const r = run({ fs: missingFs });
      expect(r.action).toBe('refuse');
      expect(r.message).toMatch(/missing or unreadable/);
    });

    test('malformed JSON refuses', () => {
      expect(run({ fs: fsWith('{ not json') }).message).toMatch(/not valid JSON/);
    });

    test('a file that does not declare this deployment refuses', () => {
      expect(run({ fs: fsFor({ deployment: 'something-else' }) }).message).toMatch(/does not declare/);
    });

    test('each required field is mandatory', () => {
      expect(run({ fs: fsFor({ deployment: 'managed-development' }) }).message).toMatch(/no database section/);
      expect(run({ db: { host: undefined } }).message).toMatch(/host is missing or is not a local host/);
      expect(run({ db: { port: '5432' } }).message).toMatch(/port is missing or is not a whole number/);
      expect(run({ db: { name: '  ' } }).message).toMatch(/name is missing/);
      expect(run({ db: { ssl: 'false' } }).message).toMatch(/SSL setting is missing/);
      expect(run({ db: { roles: { api: 'only-one' } } }).message).toMatch(/roles are missing/);
    });

    test('a nonlocal declared host refuses, even in a well-formed file', () => {
      expect(run({ db: { host: 'rds.example.test' } }).message).toMatch(/not a local host/);
    });

    test('a contradictory file, naming one database as both active and verification, refuses', () => {
      expect(run({ db: { name: 'fixture_verification' }, env: { DB_NAME: 'fixture_verification' } }).message)
        .toMatch(/same name for the active development and verification/);
    });

    test('loadIdentity returns no file contents when it refuses', () => {
      const r = loadIdentity({ fs: fsWith('{ broken'), file: '/fixture/x.json' });
      expect(r.ok).toBe(false);
      expect(r.identity).toBeUndefined();
    });
  });

  describe('the effective configuration', () => {
    test('a matching configuration is allowed', () => {
      expect(run().action).toBe('allow');
    });

    test('a nonlocal effective host refuses', () => {
      expect(run({ env: { DB_HOST: 'rds.example.test' } }).message).toMatch(/effective database host does not match/);
    });

    test('a wrong port, name or SSL setting each refuse', () => {
      expect(run({ env: { DB_PORT: '6000' } }).message).toMatch(/effective database port/);
      expect(run({ env: { DB_NAME: 'fixture_other' } }).message).toMatch(/effective database name/);
      expect(run({ env: { DB_SSL: 'true' } }).message).toMatch(/effective database SSL setting/);
    });

    test('the verification database selected in place of the active one refuses by name', () => {
      const r = run({ env: { DB_NAME: 'fixture_verification' } });
      expect(r.action).toBe('refuse');
      expect(r.message).toMatch(/verification database, not the active development database/);
    });

    test('a connection URL is refused outright on this path, not interpreted', () => {
      // install-dev-app.sh:112 strips DATABASE_URL from the environment it
      // writes, so a URL here is an unsupported configuration.
      const r = run({ env: { DATABASE_URL: 'postgresql://u:p@db.example.test:6000/alpha' } });
      expect(r.action).toBe('refuse');
      expect(r.message).toMatch(/a connection URL is not supported here/);
    });

    test('a URL whose own role would match cannot evade the policy', () => {
      const r = run({ env: { DATABASE_URL: 'postgresql://fixture_api_role:p@127.0.0.1:5432/fixture_active' } });
      expect(r.action).toBe('refuse');
      expect(r.message).toMatch(/a connection URL is not supported here/);
    });

    test('a blank DATABASE_URL is not treated as a URL', () => {
      expect(run({ env: { DATABASE_URL: '   ' } }).action).toBe('allow');
    });

    test('a role this deployment does not authorize for the process refuses', () => {
      const r = checkStartup({ argv: ARGV, processRole: 'api', role: 'fixture_worker_role',
        env: envFor(), fs: fsFor(identity()), file: '/fixture/x.json' });
      expect(r.message).toMatch(/role this deployment does not authorize/);
    });

    test('the API and the worker may legitimately use different roles', () => {
      const common = { argv: ARGV, env: envFor(), fs: fsFor(identity()), file: '/fixture/x.json' };
      expect(checkStartup({ ...common, processRole: 'api', role: 'fixture_api_role' }).action).toBe('allow');
      expect(checkStartup({ ...common, processRole: 'worker', role: 'fixture_worker_role' }).action).toBe('allow');
    });

    test('the effective role is the held login, not DB_USER, when one is held', () => {
      // config/sequelize.js:141 reads the holder first. A DB_USER that matches
      // the declared API role is therefore not enough.
      const creds = require('../../../src/config/dbCredentials');
      try {
        creds.setDbCredentials({ user: 'fixture_worker_role', password: 'unused-in-this-check' });
        const r = checkStartup({ argv: ARGV, processRole: 'api', env: envFor({ DB_USER: 'fixture_api_role' }),
          fs: fsFor(identity()), file: '/fixture/x.json' });
        expect(r.action).toBe('refuse');
        expect(r.message).toMatch(/role this deployment does not authorize/);
      } finally {
        creds.clearDbCredentials();
      }
    });

    test('DB_USERNAME is honoured as the fallback the ORM itself uses', () => {
      const base = { argv: ARGV, processRole: 'api', fs: fsFor(identity()), file: '/fixture/x.json' };
      const noUser = envFor(); delete noUser.DB_USER;
      expect(checkStartup({ ...base, env: { ...noUser, DB_USERNAME: 'fixture_api_role' } }).action).toBe('allow');
      expect(checkStartup({ ...base, env: { ...noUser, DB_USERNAME: 'fixture_worker_role' } }).message)
        .toMatch(/role this deployment does not authorize/);
    });

    test('a process with no role configured at all refuses', () => {
      const noUser = envFor(); delete noUser.DB_USER;
      expect(checkStartup({ argv: ARGV, processRole: 'api', env: noUser, fs: fsFor(identity()), file: '/fixture/x.json' }).message)
        .toMatch(/no database role is configured/);
    });

    test('the worker\'s own resolved role is what is checked for the worker', () => {
      const common = { argv: ARGV, processRole: 'worker', env: envFor({ DB_USER: 'fixture_api_role' }), fs: fsFor(identity()), file: '/fixture/x.json' };
      expect(checkStartup({ ...common, role: 'fixture_worker_role' }).action).toBe('allow');
      expect(checkStartup({ ...common, role: 'fixture_api_role' }).message).toMatch(/role this deployment does not authorize/);
    });

    test('an unknown process role refuses rather than defaulting', () => {
      expect(checkStartup({ argv: ARGV, processRole: 'something', env: envFor(), fs: fsFor(identity()) }).message)
        .toMatch(/no known process role/);
    });
  });

  describe('what refusals may say', () => {
    const messages = () => [
      run({ fs: missingFs }), run({ fs: fsWith('{ broken') }), run({ env: { DB_HOST: 'rds.example.test' } }),
      run({ env: { DB_NAME: 'fixture_other' } }), run({ env: { DB_SSL: 'true' } }), run({ env: { DB_PORT: '6000' } }),
      run({ env: { DATABASE_URL: 'postgresql://u:secret@db.example.test:6000/alpha' } }),
      run({ env: (() => { const e = envFor(); delete e.DB_USER; return e; })() }),
    ].map((r) => r.message).filter(Boolean);

    test('no host, database name, role, password or connection string is quoted back', () => {
      for (const m of messages()) {
        for (const leak of ['127.0.0.1', 'localhost', 'rds.example.test', 'db.example.test', 'fixture_active',
          'fixture_other', 'fixture_verification', 'fixture_api_role', 'fixture_worker_role', 'secret', 'postgresql://', '5432', '6000']) {
          expect(m).not.toContain(leak);
        }
      }
    });

    test('every refusal says it is refusing to start', () => {
      for (const m of messages()) expect(m).toMatch(/^Refusing to start: /);
    });
  });
});
