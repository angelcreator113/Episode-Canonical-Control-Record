// ============================================================================
// GET /api/v1/relationships/:relId/events must not select
// episodes.episode_title (post-deploy audit, 2026-12-03).
//
// Production's `episodes` table has no `episode_title` column. The migration
// that declares it, src/migrations/20240101000001-create-episodes.js, was
// recorded as applied WITHOUT running: the table was first created by
// sequelize.sync(), and scripts/bootstrap-sequelize-meta.js inserts every
// known migration name when SequelizeMeta is empty and `episodes` exists
// (docs/MIGRATION_DRIFT_READ.md, the mechanism at §61). So the column exists
// in the migration tree and not in the database, and
// `COALESCE(e.episode_title, e.title)` raised
//   column e.episode_title does not exist
// inside PostgreSQL. The handler caught it and answered
// 500 { error: err.message } for every relationship, which is what the
// Story Timeline showed as a load error.
//
// WHY THIS IS A STATIC GUARD AND NOT AN INTEGRATION TEST.
// The test database is built from the migration tree, so it DOES have
// episodes.episode_title. The existing integration coverage
// (tests/integration/relationshipsPage.integration.test.js, "GET /:id/events:
// the story so far…") therefore passed on the broken query: its fixture sets
// only `title`, so COALESCE fell through to it and returned the right value.
// That suite still passes after the fix and is what proves the response
// contract is unchanged. Reproducing production's drift would mean dropping a
// column from the shared test database, which the migration-isolation ruling
// forbids. So the guard reads the source instead: it is the only check that
// can fail when the drifted column comes back.
// ============================================================================
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const ROUTE = path.join(ROOT, 'src', 'routes', 'relationships.js');
const TEXT = fs.readFileSync(ROUTE, 'utf8');

/**
 * A SQL reference to a column of `episodes` through a table alias, e.g.
 * `e.episode_title`, as opposed to reading a property off a result row
 * (`row.episode_title`) or naming an output column (`AS episode_title`).
 * Comments are stripped first, so the explanation above the query — which
 * necessarily names the column — is not mistaken for a reference to it.
 */
const withoutSqlComments = (s) => s.replace(/--[^\n]*/g, '');
const drifted = /(?:^|[\s(,])e\.episode_title\b/;

describe('the events query does not select the drifted episodes.episode_title', () => {
  /** The /events handler's own text, from its route to the end of its query. */
  const eventsQuery = () => {
    const at = TEXT.indexOf("router.get('/:relId/events'");
    expect(at).toBeGreaterThan(-1);
    const end = TEXT.indexOf('ORDER BY re.created_at ASC', at);
    expect(end).toBeGreaterThan(at);
    return TEXT.slice(at, end);
  };

  test('it takes the episode title from episodes.title', () => {
    expect(eventsQuery()).toContain('e.title AS episode_title');
  });

  test('it makes no reference to e.episode_title', () => {
    expect(withoutSqlComments(eventsQuery())).not.toMatch(drifted);
  });

  // The control: the predicate above must actually reject the line that was
  // deployed, or the two tests before it would pass on anything.
  test('the guard rejects the query as it was before this fix', () => {
    const before = 'e.id AS episode_id, e.episode_number, COALESCE(e.episode_title, e.title) AS episode_title';
    expect(withoutSqlComments(before)).toMatch(drifted);
  });

  test('the guard accepts the query as it is now', () => {
    const after = 'e.id AS episode_id, e.episode_number, e.title AS episode_title';
    expect(withoutSqlComments(after)).not.toMatch(drifted);
  });
});

// ---------------------------------------------------------------------------
// The same defect, anywhere else in src/. Pinned rather than asserted empty,
// because one other instance exists and is deliberately NOT fixed here: this
// PR is scoped to the relationships query. src/services/seedContext.js is
// reported for a separate decision. If this list changes — a new instance
// appears, or seedContext is fixed — this test fails and the pin is updated
// in the same change, so neither can happen silently.
// ---------------------------------------------------------------------------
describe('every SQL reference to the drifted column is accounted for', () => {
  const KNOWN_REMAINING = ['src/services/seedContext.js'];

  const sqlFilesUnder = (dir) => {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'migrations' || entry.name === 'node_modules') continue;
        out.push(...sqlFilesUnder(full));
      } else if (entry.name.endsWith('.js')) {
        out.push(full);
      }
    }
    return out;
  };

  test('only the known remaining files reference e.episode_title', () => {
    const found = [];
    for (const file of sqlFilesUnder(path.join(ROOT, 'src'))) {
      if (drifted.test(withoutSqlComments(fs.readFileSync(file, 'utf8')))) {
        found.push(path.relative(ROOT, file).split(path.sep).join('/'));
      }
    }
    expect(found.sort()).toEqual(KNOWN_REMAINING.slice().sort());
  });
});
