// ============================================================================
// seedContext's approved-story-records read must not select
// episodes.episode_title (PR-A2, after #4009).
//
// Production's `episodes` table has no `episode_title` column. The migration
// that declares it, src/migrations/20240101000001-create-episodes.js, was
// recorded as applied WITHOUT running, so the column is in the migration tree
// and not in the database; docs/MIGRATION_DRIFT_READ.md records the
// mechanism. `COALESCE(e.episode_title, e.title) AS title` therefore raised
//   column e.episode_title does not exist
// inside PostgreSQL and threw this read, exactly as it did in
// src/routes/relationships.js until #4009 corrected it. This is the second
// and last SQL reference to that column in src/.
//
// WHY THIS IS A STATIC GUARD, as in #4009's.
// The test database is built from the migration tree, so it HAS
// episodes.episode_title — which is why neither instance was ever caught by
// a test. Reproducing production's drift would mean dropping a column from
// the shared test database, which the migration-isolation ruling forbids. So
// the guard reads the source: it is the only check that can fail when the
// drifted column comes back here.
//
// This file reads nothing but src/services/seedContext.js. It does not
// depend on any other file being in any particular state, so correcting a
// drifted reference elsewhere can never turn it red.
// ============================================================================
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const SERVICE = path.join(ROOT, 'src', 'services', 'seedContext.js');
const TEXT = fs.readFileSync(SERVICE, 'utf8');

/**
 * A SQL reference to a column of `episodes` through a table alias, e.g.
 * `e.episode_title`, as opposed to naming an output column (`AS title`) or
 * reading a property off a result row (`r.title`). SQL comments are stripped
 * first, so the explanation above the query — which necessarily names the
 * column — is not mistaken for a reference to it.
 */
const withoutSqlComments = (s) => s.replace(/--[^\n]*/g, '');
const drifted = /(?:^|[\s(,])e\.episode_title\b/;

/** The approved-story-records query: from its function to the end of its SQL. */
const recordsQuery = () => {
  const at = TEXT.indexOf('function records(');
  expect(at).toBeGreaterThan(-1);
  const end = TEXT.indexOf('ORDER BY r.approved_at DESC', at);
  expect(end).toBeGreaterThan(at);
  return TEXT.slice(at, end);
};

describe('the approved-story-records read does not select the drifted episodes.episode_title', () => {
  test('it takes the episode title from episodes.title', () => {
    expect(recordsQuery()).toContain('e.title AS title');
  });

  test('it makes no reference to e.episode_title', () => {
    expect(withoutSqlComments(recordsQuery())).not.toMatch(drifted);
  });

  // Controls: the predicate must actually reject the line that was there and
  // accept the line that replaces it, or the two tests above would pass on
  // anything.
  test('the guard rejects the query as it was before this fix', () => {
    const before = "e.episode_number, COALESCE(e.episode_title, e.title) AS title";
    expect(withoutSqlComments(before)).toMatch(drifted);
  });

  test('the guard accepts the query as it is now', () => {
    const after = 'e.episode_number, e.title AS title';
    expect(withoutSqlComments(after)).not.toMatch(drifted);
  });
});

describe('the response structure is unchanged', () => {
  // The alias stays `title`, so the mapper below the query keeps reading
  // r.title and every caller keeps the same shape. Pinned, because changing
  // the alias would be a silent contract change rather than a bug fix.
  test('the query still aliases the title as `title`', () => {
    expect(recordsQuery()).toMatch(/\bAS title\b/);
  });

  test('the mapper still builds episode as { id, number, title }', () => {
    expect(TEXT).toContain('episode: { id: String(r.episode_id), number: r.episode_number == null ? null : Number(r.episode_number), title: r.title || null }');
  });
});
