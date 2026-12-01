/**
 * A fixture, not part of any run: `fixture.test.js` is outside both projects'
 * testMatch, and tests/unit/guards/schemaGuardReporting.test.js runs it in a
 * child Jest and reads the output.
 *
 * It exists to answer one question with evidence instead of belief: when a
 * test fails AND the suite then leaves the schema broken, are BOTH reported,
 * or does the teardown error replace the test's own? (#3966 acceptance
 * check 8.)
 */
const { tableSetGuard } = require('../migrationDatabase');

// The table list shrinks between the snapshot and the check, exactly as it
// does when a rollback refuses partway through. No database: a stub client
// answers the one query tableSetGuard makes.
let tables = ['kept_table', 'dropped_table'];
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://u:p@127.0.0.1:5432/stub';
const connect = () => ({
  connect: async () => {},
  end: async () => {},
  query: async () => ({ rows: tables.map((t) => ({ table_name: t })) }),
});

const schemaGuard = tableSetGuard({ label: 'FIXTURE_SUITE', connect });
schemaGuard.snapshot();

test('FIXTURE_ORIGINAL_FAILURE', () => {
  tables = ['kept_table']; // the suite drops a table and does not restore it
  expect('the product answer').toBe('FIXTURE_WRONG_ANSWER');
});

schemaGuard.check();
