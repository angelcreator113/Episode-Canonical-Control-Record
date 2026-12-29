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

// The identity file is now read through the worker's verified-file reader, so
// a fixture must present file metadata as well as contents: lstat, then an
// open, then fstat on the descriptor. Every fixture is synthetic; none of
// these tests touches a real path.
const UID = 1000;
const DEV = 1;
const INO = 2;

const statFor = (o = {}) => ({
  isFile: () => (o.kind || 'file') === 'file',
  isDirectory: () => (o.kind || 'file') === 'dir',
  isSymbolicLink: () => (o.kind || 'file') === 'symlink',
  uid: o.uid !== undefined ? o.uid : UID,
  mode: o.mode !== undefined ? o.mode : 0o640,
  dev: o.dev !== undefined ? o.dev : DEV,
  ino: o.ino !== undefined ? o.ino : INO,
  size: o.size !== undefined ? o.size : 100,
});

const errWith = (code) => { const e = new Error(code); e.code = code; return e; };

/**
 * A synthetic file. `o` may set kind, uid, mode, the directory's own uid/mode,
 * a different fstat result (substitution between check and read), or an open
 * failure. `closed` records every descriptor closed, so the tests can prove
 * cleanup on acceptance and on refusal.
 */
const fsWith = (contents, o = {}) => {
  const fake = {
    closed: [],
    opens: 0,
    position: 0,
    lstatSync(target) {
      if (!String(target).endsWith('.json')) {
        if (o.dirMissing) throw errWith('ENOENT');
        return statFor({ kind: o.dirKind || 'dir', uid: o.dirUid, mode: o.dirMode !== undefined ? o.dirMode : 0o700 });
      }
      if (o.missing) throw errWith('ENOENT');
      return statFor(o);
    },
    openSync() {
      // O_NOFOLLOW turns a symlink into ELOOP at open time.
      if (o.openError) throw errWith(o.openError);
      fake.opens += 1;
      // A newly opened file starts at its beginning. The position is reset
      // HERE and not per read, so that a second read within one open still
      // reaches end of file, while closing and reopening reads afresh. The
      // previous flag was never reset, so a fixture reused for a second
      // startup decision read zero bytes and looked like malformed content.
      fake.position = 0;
      return 7;
    },
    fstatSync() {
      return statFor({ ...o, ...(o.fstat || {}), size: contents.length });
    },
    readSync(fd, buf, offset, length) {
      // The reader calls readSync(fd, buf, total, buf.length - total, null) in
      // a loop until it gets 0, so honour both the destination offset and the
      // requested length, and advance the position by what was copied.
      const bytes = Buffer.from(contents, 'utf8');
      if (fake.position >= bytes.length) return 0;
      const end = length === undefined ? bytes.length : Math.min(bytes.length, fake.position + length);
      const n = bytes.copy(buf, offset, fake.position, end);
      fake.position += n;
      return n;
    },
    closeSync(fd) { fake.closed.push(fd); },
  };
  return fake;
};
const fsFor = (obj, o) => fsWith(JSON.stringify(obj), o);
const missingFs = fsWith('', { missing: true });

const envFor = (over = {}) => ({
  NODE_ENV: 'production', DB_HOST: '127.0.0.1', DB_PORT: '5432',
  DB_NAME: 'fixture_active', DB_SSL: 'false', DB_USER: 'fixture_api_role', ...over,
});

const run = (over = {}) => checkStartup({
  argv: ARGV, processRole: 'api', role: 'fixture_api_role', uid: UID,
  env: envFor(over.env), fs: over.fs || fsFor(identity(over.identity, over.db)), file: '/fixture/deployment-identity.json',
  ...(over.extra || {}),
});

describe('the managed development deployment check', () => {
  test('the exit code is the one PM2 is told to stop on', () => {
    expect(EXIT_CONFIG).toBe(78);
  });

  describe('the synthetic file fixture itself', () => {
    test('each open starts at the beginning, and a repeat read within one open hits end of file', () => {
      const fs = fsWith('abcdef');
      const buf = Buffer.alloc(16);

      expect(fs.openSync()).toBe(7);
      expect(fs.readSync(7, buf, 0, 16, null)).toBe(6);
      expect(buf.subarray(0, 6).toString()).toBe('abcdef');
      // Same open, nothing left.
      expect(fs.readSync(7, buf, 6, 10, null)).toBe(0);
      fs.closeSync(7);

      // Reopened: the same bytes again, from the start.
      const second = Buffer.alloc(16);
      fs.openSync();
      expect(fs.readSync(7, second, 0, 16, null)).toBe(6);
      expect(second.subarray(0, 6).toString()).toBe('abcdef');
      fs.closeSync(7);

      expect(fs.opens).toBe(2);
      expect(fs.closed).toEqual([7, 7]);
    });

    test('a short read is resumed from where it stopped, not restarted', () => {
      const fs = fsWith('abcdef');
      const buf = Buffer.alloc(16);
      fs.openSync();
      expect(fs.readSync(7, buf, 0, 4, null)).toBe(4);
      expect(fs.readSync(7, buf, 4, 4, null)).toBe(2);
      expect(fs.readSync(7, buf, 6, 4, null)).toBe(0);
      expect(buf.subarray(0, 6).toString()).toBe('abcdef');
    });
  });

  describe('what selects it', () => {
    test('only the explicit argument selects it; nothing in the environment can', () => {
      expect(isManagedDevelopment(['node', 'server.js'])).toBe(false);
      expect(isManagedDevelopment(ARGV)).toBe(true);
      expect(isManagedDevelopment(undefined)).toBe(false);
    });

    test('without the argument startup is allowed and nothing is read', () => {
      const fs = { readFileSync: jest.fn(), lstatSync: jest.fn(), openSync: jest.fn(), fstatSync: jest.fn(), readSync: jest.fn(), closeSync: jest.fn() };
      const r = checkStartup({ argv: ['node', 'server.js'], processRole: 'api', env: envFor(), fs, uid: UID });
      expect(r.action).toBe('allow');
      // Nothing is stat-ed, opened or read when the path is not selected.
      for (const fn of Object.values(fs)) expect(fn).not.toHaveBeenCalled();
    });

    test('a production process, which carries no such argument, is unaffected', () => {
      expect(checkStartup({ argv: ['node', '/srv/app/src/server.js'], processRole: 'api',
        env: { NODE_ENV: 'production', DB_HOST: 'rds.example.test', DB_NAME: 'canon' } }).action).toBe('allow');
    });

    // The mandatory verification declaration belongs to the managed path only.
    // An unselected process is allowed even where a file that would now refuse
    // is sitting right there, because such a process never reads it.
    test('the mandatory verification declaration does not reach an unselected process', () => {
      const fs = fsFor(identity({ verificationDatabase: undefined }));
      const r = checkStartup({ argv: ['node', 'server.js'], processRole: 'api', env: envFor(), fs, uid: UID });
      expect(r.action).toBe('allow');
      expect(fs.opens).toBe(0);
      expect(fs.closed).toEqual([]);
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
      expect(r.message).toMatch(/the deployment identity file cannot be found or read \(ENOENT\)/);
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

    // The declaration is what the runtime refusal compares against, so a file
    // that omits it is not a lesser version of a valid file: it is a file with
    // no verification-database protection at all. It refuses.
    test('an omitted verification database section refuses', () => {
      const r = run({ identity: { verificationDatabase: undefined } });
      expect(r.action).toBe('refuse');
      expect(r.message).toMatch(/declares no verification database, which this deployment requires/);
    });

    test('a malformed, empty or absent verification name refuses, in each shape', () => {
      expect(run({ identity: { verificationDatabase: 'fixture_verification' } }).message)
        .toMatch(/verification database section is malformed/);
      expect(run({ identity: { verificationDatabase: null } }).message)
        .toMatch(/verification database section is malformed/);
      expect(run({ identity: { verificationDatabase: {} } }).message)
        .toMatch(/verification database section is malformed/);
      expect(run({ identity: { verificationDatabase: { name: 5432 } } }).message)
        .toMatch(/verification database section is malformed/);
      expect(run({ identity: { verificationDatabase: { name: '' } } }).message)
        .toMatch(/verification database section is malformed/);
      expect(run({ identity: { verificationDatabase: { name: '   ' } } }).message)
        .toMatch(/verification database section is malformed/);
    });

    // A padded name would satisfy a trimmed test and then match nothing in the
    // exact runtime comparison, so the refusal it exists to raise would never
    // fire. The padding itself is refused rather than quietly trimmed away.
    test('a padded verification name refuses rather than silently matching nothing', () => {
      expect(run({ identity: { verificationDatabase: { name: ' fixture_verification' } } }).message)
        .toMatch(/verification database name has leading or trailing whitespace/);
      expect(run({ identity: { verificationDatabase: { name: 'fixture_verification\t' } } }).message)
        .toMatch(/verification database name has leading or trailing whitespace/);
      // And the padded form of the ACTIVE name is caught by the same rule, so
      // it cannot be used to slip past the identical-names refusal above.
      expect(run({ identity: { verificationDatabase: { name: 'fixture_active ' } } }).message)
        .toMatch(/verification database name has leading or trailing whitespace/);
    });

    test('a well-formed declaration is still accepted, whatever the name', () => {
      expect(run().action).toBe('allow');
      expect(run({ identity: { verificationDatabase: { name: 'something_else_entirely' } } }).action).toBe('allow');
      // Extra keys beside the name are not the validator's business.
      expect(run({ identity: { verificationDatabase: { name: 'fixture_verification', note: 'owner-nominated' } } }).action)
        .toBe('allow');
    });

    test('loadIdentity returns no file contents when it refuses', () => {
      const r = loadIdentity({ fs: fsWith('{ broken'), file: '/fixture/x.json', uid: UID });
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

    // The four URL shapes are deliberately distinct, and only the first is a
    // start. A whitespace-only value is NOT an absent one: pg receives whatever
    // non-empty string it is given as a connection string.
    test('no DATABASE_URL at all is the supported managed configuration', () => {
      expect(run().action).toBe('allow');
      expect(run({ env: { DATABASE_URL: '' } }).action).toBe('allow');
    });

    test('a whitespace-only DATABASE_URL refuses', () => {
      const r = run({ env: { DATABASE_URL: '   ' } });
      expect(r.action).toBe('refuse');
      // It is refused for what it actually is: a value the pool would use and
      // cannot parse, which is why it is not reported as a supported URL.
      expect(r.message).toMatch(/resolve different databases|not supported here/);
      expect(r.message).not.toMatch(/postgres|password|@/);
    });

    test('a nonempty malformed DATABASE_URL refuses', () => {
      const r = run({ env: { DATABASE_URL: 'not-a-url' } });
      expect(r.action).toBe('refuse');
      expect(r.message).not.toMatch(/not-a-url/);
    });

    test('a role this deployment does not authorize for the process refuses', () => {
      const r = checkStartup({ argv: ARGV, uid: UID, processRole: 'api', role: 'fixture_worker_role',
        env: envFor(), fs: fsFor(identity()), file: '/fixture/x.json' });
      expect(r.message).toMatch(/role this deployment does not authorize/);
    });

    test('the API and the worker may legitimately use different roles', () => {
      const common = { argv: ARGV, uid: UID, env: envFor(), fs: fsFor(identity()), file: '/fixture/x.json' };
      expect(checkStartup({ ...common, processRole: 'api', role: 'fixture_api_role' }).action).toBe('allow');
      expect(checkStartup({ ...common, processRole: 'worker', role: 'fixture_worker_role' }).action).toBe('allow');
    });

    test('the effective role is the held login, not DB_USER, when one is held', () => {
      // config/sequelize.js:141 reads the holder first. A DB_USER that matches
      // the declared API role is therefore not enough.
      const creds = require('../../../src/config/dbCredentials');
      try {
        creds.setDbCredentials({ user: 'fixture_worker_role', password: 'unused-in-this-check' });
        const r = checkStartup({ argv: ARGV, uid: UID, processRole: 'api', env: envFor({ DB_USER: 'fixture_api_role' }),
          fs: fsFor(identity()), file: '/fixture/x.json' });
        expect(r.action).toBe('refuse');
        expect(r.message).toMatch(/role this deployment does not authorize/);
      } finally {
        creds.clearDbCredentials();
      }
    });

    test('DB_USERNAME satisfies the ORM but does not configure the pool', () => {
      // config/sequelize.js:141 falls back to DB_USERNAME, so the ORM is happy.
      // The pool reads DB_USER only, so it would be left with no user and take
      // pg's default. That must refuse, not start.
      const base = { argv: ARGV, uid: UID, processRole: 'api', fs: fsFor(identity()), file: '/fixture/x.json' };
      const noUser = envFor(); delete noUser.DB_USER;
      const r = checkStartup({ ...base, env: { ...noUser, DB_USERNAME: 'fixture_api_role' } });
      expect(r.action).toBe('refuse');
      expect(r.message).toMatch(/no database role is configured for the connection pool/);
      expect(checkStartup({ ...base, env: { ...noUser, DB_USERNAME: 'fixture_worker_role' } }).message)
        .toMatch(/role this deployment does not authorize|connection pool/);
    });

    test('an unconfigured pool role fails closed rather than passing silently', () => {
      // pg/lib/defaults.js:5 supplies process.env.USER when none is given, so
      // an absent DB_USER is not an absent consumer.
      const noUser = envFor(); delete noUser.DB_USER;
      const r = checkStartup({ argv: ARGV, uid: UID, processRole: 'api', role: 'fixture_api_role',
        env: noUser, fs: fsFor(identity()), file: '/fixture/x.json' });
      expect(r.action).toBe('refuse');
      expect(r.message).toMatch(/no database role is configured for the connection pool/);
      expect(r.message).toMatch(/operating system account/);
    });

    test('an empty-string pool role is treated as unconfigured, not as a role', () => {
      const r = checkStartup({ argv: ARGV, uid: UID, processRole: 'api', role: 'fixture_api_role',
        env: envFor({ DB_USER: '' }), fs: fsFor(identity()), file: '/fixture/x.json' });
      expect(r.action).toBe('refuse');
      expect(r.message).toMatch(/no database role is configured for the connection pool/);
    });

    test('a pool role the deployment never declared refuses even when the ORM is authorized', () => {
      const creds = require('../../../src/config/dbCredentials');
      try {
        creds.setDbCredentials({ user: 'fixture_api_role', password: 'unused-in-this-check' });
        const r = checkStartup({ argv: ARGV, uid: UID, processRole: 'api',
          env: envFor({ DB_USER: 'some_other_role' }), fs: fsFor(identity()), file: '/fixture/x.json' });
        expect(r.action).toBe('refuse');
        expect(r.message).toMatch(/pool would connect as a role this deployment does not declare/);
      } finally {
        creds.clearDbCredentials();
      }
    });

    test('either declared role is acceptable for the pool, since the two logins are configured apart', () => {
      for (const u of ['fixture_api_role', 'fixture_worker_role']) {
        expect(checkStartup({ argv: ARGV, uid: UID, processRole: 'api', role: 'fixture_api_role',
          env: envFor({ DB_USER: u }), fs: fsFor(identity()), file: '/fixture/x.json' }).action).toBe('allow');
      }
    });

    test('a process with no role configured at all refuses', () => {
      const noUser = envFor(); delete noUser.DB_USER;
      expect(checkStartup({ argv: ARGV, uid: UID, processRole: 'api', env: noUser, fs: fsFor(identity()), file: '/fixture/x.json' }).message)
        .toMatch(/no database role is configured/);
    });

    test('the worker\'s own resolved role is what is checked for the worker', () => {
      const common = { argv: ARGV, uid: UID, processRole: 'worker', env: envFor({ DB_USER: 'fixture_api_role' }), fs: fsFor(identity()), file: '/fixture/x.json' };
      expect(checkStartup({ ...common, role: 'fixture_worker_role' }).action).toBe('allow');
      expect(checkStartup({ ...common, role: 'fixture_api_role' }).message).toMatch(/role this deployment does not authorize/);
    });

    test('an unknown process role refuses rather than defaulting', () => {
      expect(checkStartup({ argv: ARGV, uid: UID, processRole: 'something', env: envFor(), fs: fsFor(identity()) }).message)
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

  describe('the identity file as an authority, not just a document', () => {
    const at = (o) => checkStartup({ argv: ARGV, uid: UID, processRole: 'api', role: 'fixture_api_role',
      env: envFor(), fs: fsFor(identity(), o), file: '/fixture/deployment-identity.json' });

    test('a correctly owned regular file with permitted metadata is accepted', () => {
      const fs = fsFor(identity(), { mode: 0o640, uid: UID });
      const r = checkStartup({ argv: ARGV, uid: UID, processRole: 'api', role: 'fixture_api_role',
        env: envFor(), fs, file: '/fixture/deployment-identity.json' });
      expect(r.action).toBe('allow');
      expect(fs.closed).toEqual([7]);
    });

    test('a missing file refuses', () => {
      expect(at({ missing: true }).message).toMatch(/cannot be found or read|missing/);
    });

    test('a symlink refuses, both before and at open', () => {
      expect(at({ kind: 'symlink' }).message).toMatch(/symlink/);
      expect(at({ openError: 'ELOOP' }).message).toMatch(/cannot be opened \(ELOOP\)/);
    });

    test('a non-regular file refuses', () => {
      expect(at({ kind: 'socket' }).message).toMatch(/not a regular file/);
    });

    test('an unexpected owner refuses', () => {
      expect(at({ uid: UID + 1 }).message).toMatch(/not owned by/);
    });

    test('unsafe permissions refuse: group- or other-writable', () => {
      expect(at({ mode: 0o660 }).message).toMatch(/must not be writable/);
      expect(at({ mode: 0o666 }).message).toMatch(/must not be writable/);
      expect(at({ mode: 0o604 }).action).toBe('allow');
    });

    test('a file substituted between the check and the read refuses', () => {
      expect(at({ fstat: { ino: INO + 1 } }).message).toMatch(/changed while it was being opened/);
    });

    test('an untrustworthy containing directory refuses', () => {
      expect(at({ dirMode: 0o777 }).message).toMatch(/directory may be written/);
      expect(at({ dirUid: UID + 1 }).message).toMatch(/directory is not owned/);
      expect(at({ dirKind: 'file' }).message).toMatch(/is not a directory/);
      expect(at({ dirMissing: true }).message).toMatch(/directory cannot be found/);
    });

    test('malformed content is refused after metadata passes, and still closes', () => {
      const fs = fsWith('{ not json', { mode: 0o640 });
      const r = checkStartup({ argv: ARGV, uid: UID, processRole: 'api', role: 'fixture_api_role',
        env: envFor(), fs, file: '/fixture/deployment-identity.json' });
      expect(r.action).toBe('refuse');
      expect(r.message).toMatch(/cannot be read as JSON|is not valid/);
      expect(fs.closed).toEqual([7]);
    });

    test('the descriptor is closed on a metadata refusal too', () => {
      const fs = fsFor(identity(), { mode: 0o666 });
      checkStartup({ argv: ARGV, uid: UID, processRole: 'api', role: 'fixture_api_role',
        env: envFor(), fs, file: '/fixture/deployment-identity.json' });
      expect(fs.closed).toEqual([7]);
      expect(fs.opens).toBe(1);
    });

    test('no refusal names the path or any file contents', () => {
      for (const o of [{ missing: true }, { kind: 'symlink' }, { uid: UID + 1 }, { mode: 0o666 }, { dirMode: 0o777 }]) {
        const m = at(o).message;
        expect(m).not.toMatch(/fixture_api_role|fixture_active|fixture_verification/);
      }
    });
  });
});
