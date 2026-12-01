'use strict';

/**
 * Suite-owned fixture cleanup, scoped to the shows a suite created itself
 * (#3998; Evoni, 2026-12-01).
 *
 * Two integration suites built shows, episodes, assets and editing rows and
 * never removed them: measured alone against a clean database,
 * overlayAssetRetirementLock left 92 rows across seven tables and
 * overlayAssetRetirementRegenerate left 10. Their sum is exactly what had
 * accumulated in the long-lived test database, down to the single
 * soft-deleted edit_version. That residue is what the edit-tables
 * migration's unscoped `count(*)` tripped over in #3966.
 *
 * This is NOT a cleanup framework and nothing here runs on its own. It is
 * two functions, called explicitly by the two suites that need them, in the
 * shape tests/integration/titleAssetRetirement.integration.test.js already
 * uses (that suite leaks nothing and is left alone). Eight other suites that
 * write these same tables were measured and leak nothing; they are untouched.
 *
 * SCOPE RULE: every statement is keyed on show ids the suite generated and
 * recorded. Nothing is ever matched on a name, slug, title, `created_by` or
 * `type_key` -- those are not unique, and matching on them could delete
 * another suite's, or another run's, rows.
 *
 * DELETE ORDER, read from the database rather than assumed (pg_constraint on
 * the migrated schema, 2026-12-01):
 *
 *   timeline_items.episode_id      -> episodes  ON DELETE RESTRICT
 *   edit_versions.episode_id       -> episodes  ON DELETE RESTRICT
 *   episode_edit_state.episode_id  -> episodes  ON DELETE RESTRICT
 *   assets.episode_id              -> episodes  ON DELETE SET NULL
 *   assets.show_id                 -> shows     ON DELETE SET NULL
 *   ui_overlay_types.show_id       -> shows     ON DELETE CASCADE
 *
 * So the three RESTRICT children must go before `episodes`. And `assets` is
 * SET NULL on BOTH parents, which is the trap: deleting shows or episodes
 * first does not delete its assets, it blanks their show_id and episode_id
 * and leaves them behind as orphans that no show-scoped check can even find.
 * `assets` is therefore deleted explicitly, before `episodes` and `shows`.
 * `ui_overlay_types` would cascade with `shows`, but it is deleted
 * explicitly too, so the assertion can see it go.
 *
 * `episodes` is referenced by 57 foreign keys and `shows` by 35. Eleven of
 * the ones on `episodes` are RESTRICT and all of them belong to tables
 * outside these seven. Neither suite writes any of those tables (measured),
 * so the deletes below succeed; if a suite ever starts writing one, the
 * delete fails loudly with a foreign-key error rather than silently leaving
 * rows, and `assertShowFixturesGone` would catch it regardless.
 */

/** The seven tables these suites touch, in the order they must be emptied. */
const CLEANUP_STEPS = [
  // Children of `episodes`, all ON DELETE RESTRICT: these must go first.
  { table: 'timeline_items', by: 'episode' },
  { table: 'edit_versions', by: 'episode' },
  { table: 'episode_edit_state', by: 'episode' },
  // Children of `shows`. assets is SET NULL on both parents, so it is
  // deleted here or not at all; ui_overlay_types would cascade, but is
  // deleted explicitly so the assertion can observe it.
  { table: 'ui_overlay_types', by: 'show' },
  { table: 'assets', by: 'show' },
  // The parents, last.
  { table: 'episodes', by: 'show' },
  { table: 'shows', by: 'self' },
];

const WHERE = {
  // Rows hanging off the suite's episodes, which hang off its shows.
  episode: 'episode_id IN (SELECT id FROM episodes WHERE show_id IN (:showIds))',
  show: 'show_id IN (:showIds)',
  self: 'id IN (:showIds)',
};

function assertShowIds(showIds) {
  if (!Array.isArray(showIds)) throw new Error('showFixtureCleanup: showIds must be an array');
  const bad = showIds.filter((id) => typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id));
  if (bad.length) throw new Error(`showFixtureCleanup: not show ids: ${bad.join(', ')}`);
  return [...new Set(showIds)];
}

/**
 * Delete every row these suites create, for these show ids only.
 *
 * Counts every row it removes, soft-deleted rows included: a DELETE ignores
 * `deleted_at`, and a suite that only soft-deleted its fixtures has not
 * cleaned up -- the migration guard that started all of this counts
 * soft-deleted rows too.
 *
 * @returns {Promise<Object>} rows removed per table, for the suite to log.
 */
async function deleteShowFixtures(sequelize, showIds) {
  const ids = assertShowIds(showIds);
  const removed = {};
  if (!ids.length) return removed;
  for (const { table, by } of CLEANUP_STEPS) {
    // eslint-disable-next-line no-await-in-loop
    const [, meta] = await sequelize.query(
      `DELETE FROM ${table} WHERE ${WHERE[by]}`,
      { replacements: { showIds: ids } },
    );
    const n = (meta && typeof meta.rowCount === 'number') ? meta.rowCount : 0;
    if (n) removed[table] = n;
  }
  return removed;
}

/**
 * Count what is still there for these show ids, across all seven tables.
 * Counts ALL rows, not only live ones, so a soft-deleted leftover is a
 * leftover.
 */
async function surviving(sequelize, showIds) {
  const ids = assertShowIds(showIds);
  const left = {};
  if (!ids.length) return left;
  for (const { table, by } of CLEANUP_STEPS) {
    // eslint-disable-next-line no-await-in-loop
    const [[row]] = await sequelize.query(
      `SELECT count(*)::int AS n FROM ${table} WHERE ${WHERE[by]}`,
      { replacements: { showIds: ids } },
    );
    if (row.n) left[table] = row.n;
  }
  return left;
}

/**
 * Fail if anything the suite created is still in the database.
 *
 * This is what stops the cleanup from passing vacuously: if a future change
 * drops a table from CLEANUP_STEPS, stops recording a show id, or quietly
 * stops deleting, the suite that owns the rows fails and names them --
 * rather than some unrelated suite failing later, which is how #3966 stayed
 * hidden for so long.
 */
async function assertShowFixturesGone(sequelize, showIds, { label = 'suite' } = {}) {
  const left = await surviving(sequelize, showIds);
  const tables = Object.keys(left);
  if (tables.length) {
    const detail = tables.map((t) => `${t}: ${left[t]}`).join(', ');
    throw new Error(
      `${label}: fixture cleanup left rows behind for ${assertShowIds(showIds).length} show(s) — ${detail}. `
      + 'Soft-deleted rows count. This suite owns those rows (#3998).',
    );
  }
  return true;
}

/**
 * The only way these suites get a show id.
 *
 * `assertShowFixturesGone` can only check the ids it is handed, so a show
 * created but never registered is invisible to it — and an empty id list
 * makes it pass trivially. A separate `ids.push(showId)` next to a
 * `randomUUID()` is exactly the kind of line a later edit drops.
 *
 * So minting and registering are the same call: `shows.next()` returns a
 * fresh uuid and records it. There is no second step to forget.
 * tests/integration/showFixtureCleanup.integration.test.js also asserts
 * statically that neither suite mints a show id any other way, so
 * reintroducing `const showId = randomUUID()` fails the build rather than
 * quietly shrinking what gets cleaned up.
 */
function showIdRecorder() {
  const { randomUUID } = require('crypto');
  const ids = [];
  return {
    /** A fresh show id, recorded for teardown. */
    next() {
      const id = randomUUID();
      ids.push(id);
      return id;
    },
    ids,
  };
}

/**
 * The whole teardown for a suite that owns show fixtures: refuse an empty
 * recording, delete, assert nothing survives, and close the connection
 * whatever happened.
 *
 * Error precedence is the point of putting this in one place. The
 * connection must be closed or the Jest worker hangs, but closing must not
 * be able to hide why the cleanup failed:
 *
 *   - cleanup failed, close fine      -> the cleanup error
 *   - cleanup failed, close failed    -> the cleanup error, with the close
 *                                        failure appended to its message
 *   - cleanup fine, close failed      -> the close error
 *
 * A thrown `afterAll` error is reported by Jest in addition to any test
 * failures, not instead of them (measured in
 * tests/unit/guards/schemaGuardReporting.test.js), so the suite's own
 * failures survive this too.
 *
 * @param {{ ids: string[] }} recorder from showIdRecorder()
 */
async function teardownShowFixtures(sequelize, recorder, { label = 'suite', requireRecorded = true } = {}) {
  let failure = null;
  try {
    if (requireRecorded && !recorder.ids.length) {
      // The teardown only runs when the suite ran, so by here it must have
      // built at least one show. None recorded means the recorder stopped
      // being used, and a silent pass would be the worst outcome.
      throw new Error(
        `${label}: no show ids were recorded, so nothing could be cleaned up or checked. `
        + 'Fixtures must take their show id from showIdRecorder().next() (#3998).',
      );
    }
    await deleteShowFixtures(sequelize, recorder.ids);
    await assertShowFixturesGone(sequelize, recorder.ids, { label });
  } catch (err) {
    failure = err;
    console.error(`${label}: fixture cleanup failed: ${err.message}`);
  }
  try {
    await sequelize.close();
  } catch (closeErr) {
    console.error(`${label}: closing the connection failed: ${closeErr.message}`);
    if (!failure) throw closeErr;
    // Keep the cleanup failure as the error, so a close problem cannot
    // replace it, but say that the close failed too.
    failure.message += ` (the connection also failed to close: ${closeErr.message})`;
  }
  if (failure) throw failure;
  return true;
}

module.exports = {
  CLEANUP_STEPS,
  deleteShowFixtures,
  surviving,
  assertShowFixturesGone,
  showIdRecorder,
  teardownShowFixtures,
};
