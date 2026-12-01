/**
 * #3966 acceptance check 8: a suite that both fails a test AND leaves the
 * schema broken must report both. A teardown error that quietly replaced the
 * test's own error would hide the product bug behind a housekeeping message.
 *
 * Measured, not assumed: a child Jest runs
 * tests/helpers/fixtures/schemaGuardReporting.fixture.test.js, whose test
 * fails and whose tableSetGuard check then finds a table missing, and this
 * reads the output.
 */
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../../..');
const FIXTURE = 'tests/helpers/fixtures/schemaGuardReporting.fixture.test.js';

describe('a broken schema is reported alongside the real failure, not instead of it', () => {
  let out;

  beforeAll(() => {
    // A child Jest with its own minimal config: the fixture must not inherit
    // this repo's projects, setup files or network guard.
    const res = spawnSync(
      process.execPath,
      [
        path.join(ROOT, 'node_modules/jest/bin/jest.js'),
        '--config', JSON.stringify({
          testEnvironment: 'node',
          rootDir: ROOT,
          testMatch: [`<rootDir>/${FIXTURE}`],
        }),
        '--coverage=false',
        '--runInBand',
      ],
      { cwd: ROOT, encoding: 'utf8', timeout: 120000 },
    );
    out = `${res.stdout || ''}${res.stderr || ''}`;
    expect(res.status).not.toBe(0); // the fixture is meant to fail
  }, 180000);

  test('the original test failure is reported', () => {
    expect(out).toContain('FIXTURE_ORIGINAL_FAILURE');
    expect(out).toContain('FIXTURE_WRONG_ANSWER');
  });

  test('the incomplete schema is reported too, naming the table and the suite', () => {
    expect(out).toContain('FIXTURE_SUITE');
    expect(out).toContain('dropped_table');
    expect(out).toMatch(/dropped 1 table\(s\) and did not recreate them/);
  });

  test('and it says where the fault belongs, so it is not chased in a later suite', () => {
    expect(out).toContain('#3966');
    expect(out).toMatch(/Reported here, in the suite responsible/);
  });
});
