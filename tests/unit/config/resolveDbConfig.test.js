/**
 * The one configuration-resolution contract shared by config/sequelize.js and
 * config/database.js. These cases pin the behaviour each consumer had before
 * it was extracted, including the two places where they deliberately differ:
 * production Sequelize ignores DATABASE_URL, the pg Pool never does. The
 * difference is asserted here rather than corrected, because whether it is
 * intended is a separate question.
 */
const { parseDatabaseUrl, resolvePoolTarget, resolveSequelizeTarget, resolveEffectiveRole, resolveAll } =
  require('../../../src/config/resolveDbConfig');

const URL_A = 'postgresql://someone:secret@db.example.test:6000/alpha';

describe('the shared database configuration contract', () => {
  beforeEach(() => { jest.spyOn(console, 'warn').mockImplementation(() => {}); jest.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => jest.restoreAllMocks());

  test('it builds no client of any kind', () => {
    const src = require('fs').readFileSync(require.resolve('../../../src/config/resolveDbConfig'), 'utf8');
    for (const forbidden of ["require('pg')", 'require("pg")', "require('sequelize')", "require('./redis')", 'new Pool', 'new Sequelize', 'new Bull']) {
      expect(src).not.toContain(forbidden);
    }
  });

  test('the parser keeps its own rules: a URL without a hostname or a username is rejected', () => {
    expect(parseDatabaseUrl('')).toBeNull();
    expect(parseDatabaseUrl(undefined)).toBeNull();
    expect(parseDatabaseUrl('postgresql://host-only.example.test/db')).toBeNull();
    expect(parseDatabaseUrl('not a url at all')).toBeNull();
    const ok = parseDatabaseUrl(URL_A);
    expect(ok).toMatchObject({ host: 'db.example.test', port: 6000, database: 'alpha', username: 'someone' });
  });

  test('the parser defaults a missing port to 5432, as it always did', () => {
    expect(parseDatabaseUrl('postgresql://u:p@h.example.test/beta').port).toBe(5432);
  });

  describe('production', () => {
    test('Sequelize reads the discrete settings and does NOT consult DATABASE_URL', () => {
      const t = resolveSequelizeTarget({ DB_HOST: 'rds.example.test', DB_PORT: '5432', DB_NAME: 'canon', DATABASE_URL: URL_A }, 'production');
      expect(t.host).toBe('rds.example.test');
      expect(t.database).toBe('canon');
      expect(t.source).toContain('DATABASE_URL not consulted');
    });

    test('DB_DATABASE is still accepted as an alias for DB_NAME', () => {
      expect(resolveSequelizeTarget({ DB_HOST: 'h', DB_DATABASE: 'aliased' }, 'production').database).toBe('aliased');
    });

    test('a legitimate production configuration is left alone by the contract', () => {
      const { sequelize, agree } = resolveAll({ DB_HOST: 'rds.example.test', DB_NAME: 'canon', DB_SSL: 'true' }, 'production');
      expect(sequelize.ssl).toBe(true);
      expect(agree).toBe(true);
    });
  });

  describe('the pg Pool', () => {
    test('DATABASE_URL takes precedence in every environment', () => {
      const t = resolvePoolTarget({ DATABASE_URL: URL_A, DB_HOST: 'ignored.example.test' });
      expect(t).toMatchObject({ host: 'db.example.test', port: 6000, database: 'alpha', source: 'DATABASE_URL' });
    });

    test('without a URL it keeps its own defaults, which are not Sequelize\'s', () => {
      const t = resolvePoolTarget({});
      expect(t).toMatchObject({ host: '127.0.0.1', port: 5432, database: 'episode_metadata' });
      expect(resolveSequelizeTarget({}, 'production').host).toBeNull();
    });

    test('an unparseable URL is reported as such, not silently replaced', () => {
      expect(resolvePoolTarget({ DATABASE_URL: 'postgresql://no-user.example.test/db' }).source).toContain('unparseable');
    });
  });

  describe('development and isolated tests', () => {
    test('development takes the URL first, then DB_* with its own default host', () => {
      expect(resolveSequelizeTarget({ DATABASE_URL: URL_A }, 'development').host).toBe('db.example.test');
      expect(resolveSequelizeTarget({}, 'development').host).toBe('localhost');
    });

    test('the test block prefers TEST_DATABASE_URL and falls back to DATABASE_URL', () => {
      const withTest = resolveSequelizeTarget({ TEST_DATABASE_URL: 'postgresql://u:p@t.example.test/t', DATABASE_URL: URL_A }, 'test');
      expect(withTest).toMatchObject({ host: 't.example.test', database: 't', source: 'TEST_DATABASE_URL' });
      expect(resolveSequelizeTarget({ DATABASE_URL: URL_A }, 'test').source).toBe('DATABASE_URL');
      expect(resolveSequelizeTarget({ TEST_DATABASE_URL: 'postgresql://u:p@t.example.test/t' }, 'test').ssl).toBe(false);
    });
  });

  describe('the effective role each consumer would connect as', () => {
    test('a held login wins for Sequelize, as config/sequelize.js:141 reads it first', () => {
      const r = resolveEffectiveRole({ DB_USER: 'from_settings' }, { user: 'from_holder' });
      expect(r.sequelize).toBe('from_holder');
    });

    test('without a held login it is DB_USER, then DB_USERNAME', () => {
      expect(resolveEffectiveRole({ DB_USER: 'a', DB_USERNAME: 'b' }).sequelize).toBe('a');
      expect(resolveEffectiveRole({ DB_USERNAME: 'b' }).sequelize).toBe('b');
      expect(resolveEffectiveRole({}).sequelize).toBeNull();
    });

    test('the pool takes its role from the URL when one is set, not from DB_USER', () => {
      expect(resolveEffectiveRole({ DATABASE_URL: URL_A, DB_USER: 'ignored' }).pool).toBe('someone');
      expect(resolveEffectiveRole({ DB_USER: 'from_settings' }).pool).toBe('from_settings');
    });

    test('it reads no password and returns none', () => {
      const r = resolveEffectiveRole({ DATABASE_URL: URL_A, DB_PASSWORD: 'nope' }, { user: 'u', password: 'nope' });
      expect(JSON.stringify(r)).not.toContain('nope');
      expect(JSON.stringify(r)).not.toContain('secret');
    });
  });

  describe('agreement between the two consumers', () => {
    test('a stale DATABASE_URL under production makes them select different databases', () => {
      const { sequelize, pool, agree } = resolveAll({ NODE_ENV: 'production', DB_HOST: '127.0.0.1', DB_PORT: '5432', DB_NAME: 'local', DATABASE_URL: URL_A }, 'production');
      expect(sequelize.host).toBe('127.0.0.1');
      expect(pool.host).toBe('db.example.test');
      expect(agree).toBe(false);
    });

    test('with no URL and matching settings they agree', () => {
      expect(resolveAll({ DB_HOST: '127.0.0.1', DB_PORT: '5432', DB_NAME: 'episode_metadata' }, 'production').agree).toBe(true);
    });

    test('a differing SSL setting alone is a disagreement', () => {
      const r = resolveAll({ DB_HOST: '127.0.0.1', DB_NAME: 'episode_metadata', DB_SSL: 'true' }, 'production');
      expect(r.sequelize.ssl).toBe(true);
      expect(r.pool.ssl).toBe(true);
      expect(r.agree).toBe(true);
    });
  });
});
