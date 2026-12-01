/**
 * The suite-owned fixture cleanup two overlay suites use (#3998; Evoni,
 * 2026-12-01), and the two properties that matter about it: it removes
 * everything the suite created, and it touches nothing else.
 *
 * The second is the one worth testing hardest. A cleanup that over-reaches
 * is worse than the leak it replaces: it would delete another suite's rows
 * mid-run and the failure would surface somewhere unrelated, which is
 * exactly the class of fault #3966 spent so long chasing. So every case here
 * builds TWO shows -- one the cleanup is told about, one it is not -- and
 * checks the second is untouched.
 */
jest.unmock('uuid');

const { randomUUID } = require('crypto');
const models = require('../../src/models');
const { CLEANUP_STEPS, deleteShowFixtures, surviving, assertShowFixturesGone } = require('../helpers/showFixtureCleanup');

const { sequelize } = models;

const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const rows = async (sql, replacements = {}) => (await run(sql, replacements))[0];

(shouldSkip ? describe.skip : describe)('#3998 suite-owned fixture cleanup', () => {
  jest.setTimeout(60000);

  const built = [];

  /**
   * One show with a row in every table the two real suites write, including
   * a soft-deleted edit_version — the shape of the residue actually found in
   * the long-lived test database.
   */
  async function buildShow(tagPrefix) {
    const showId = randomUUID();
    const episodeId = randomUUID();
    const assetId = randomUUID();
    const tag = showId.slice(0, 8);
    built.push(showId);
    await run(`INSERT INTO shows (id, name, slug, created_at, updated_at)
               VALUES (:showId, :name, :slug, NOW(), NOW())`,
    { showId, name: `${tagPrefix} ${tag}`, slug: `${tagPrefix.toLowerCase().replace(/\s+/g, '-')}-${tag}` });
    await run(`INSERT INTO episodes (id, show_id, title, created_at, updated_at)
               VALUES (:episodeId, :showId, 'cleanup fixture episode', NOW(), NOW())`, { episodeId, showId });
    await run(`INSERT INTO assets (id, name, asset_type, s3_url_raw, s3_url_processed, show_id, episode_id, metadata, created_at, updated_at)
               VALUES (:assetId, 'Map', 'UI_OVERLAY', 'https://s3/a.png', 'https://s3/a.png', :showId, :episodeId,
                       CAST(:metadata AS jsonb), NOW(), NOW())`,
    { assetId, showId, episodeId, metadata: JSON.stringify({ overlay_type: 'map' }) });
    await run(`INSERT INTO ui_overlay_types (id, show_id, type_key, name, category, prompt, lifecycle, created_at, updated_at)
               VALUES (:id, :showId, 'map', 'Map', 'screen', 'a map screen', 'permanent', NOW(), NOW())`,
    { id: randomUUID(), showId });
    await run(`INSERT INTO timeline_items (id, episode_id, kind, "values", anchor_kind, anchor_beat, offset_ms, duration_ms, created_at, updated_at)
               VALUES (:id, :episodeId, 'overlay', CAST(:values AS jsonb), 'beat_start', 1, 0, 1000, NOW(), NOW())`,
    { id: randomUUID(), episodeId, values: JSON.stringify({ asset_id: assetId }) });
    await run(`INSERT INTO episode_edit_state (id, episode_id, created_at, updated_at)
               VALUES (:id, :episodeId, NOW(), NOW())`, { id: randomUUID(), episodeId });
    // One live and one soft-deleted edit_version: a DELETE must take both,
    // and the survival check must count both. The column list matches the
    // one the real suites use -- snapshot_sha256, edit_revision,
    // script_revision and script_seq are all NOT NULL.
    const version = (deleted) => run(
      `INSERT INTO edit_versions
         (id, episode_id, name, snapshot, snapshot_sha256, edit_revision, script_revision, script_seq,
          created_by, created_at, updated_at, deleted_at)
       VALUES (:id, :episodeId, 'Approved cut', CAST('{}' AS jsonb), :hash, 1, :scriptRevision, 0,
               'test', NOW(), NOW(), ${deleted ? 'NOW()' : 'NULL'})`,
      { id: randomUUID(), episodeId, hash: 'a'.repeat(64), scriptRevision: `sr1-${'0'.repeat(40)}` });
    await version(false);
    await version(true);
    return { showId, episodeId, assetId };
  }

  afterAll(async () => {
    // This suite cleans up after itself by the same rule it is testing.
    let failure = null;
    try {
      await deleteShowFixtures(sequelize, built);
      await assertShowFixturesGone(sequelize, built, { label: 'showFixtureCleanup.integration' });
    } catch (err) {
      failure = err;
      console.error(`showFixtureCleanup.integration: cleanup failed: ${err.message}`);
    }
    await sequelize.close();
    if (failure) throw failure;
  }, 60000);

  test('all seven tables are covered, in an order the foreign keys allow', () => {
    expect(CLEANUP_STEPS.map((s) => s.table)).toEqual([
      // The three ON DELETE RESTRICT children of episodes come first...
      'timeline_items', 'edit_versions', 'episode_edit_state',
      // ...then the children of shows. assets is ON DELETE SET NULL on both
      // parents, so deleting shows or episodes first would orphan it rather
      // than remove it; it must be deleted explicitly, before them.
      'ui_overlay_types', 'assets',
      // The parents last.
      'episodes', 'shows',
    ]);
  });

  test('it removes every row the suite created, soft-deleted ones included', async () => {
    const mine = await buildShow('Cleanup mine');
    const before = await surviving(sequelize, [mine.showId]);
    // Every one of the seven tables has something to remove, so a step that
    // silently did nothing could not pass this.
    expect(Object.keys(before).sort()).toEqual(CLEANUP_STEPS.map((s) => s.table).sort());
    expect(before.edit_versions).toBe(2); // one live, one soft-deleted

    const removed = await deleteShowFixtures(sequelize, [mine.showId]);
    expect(removed.edit_versions).toBe(2);
    await expect(surviving(sequelize, [mine.showId])).resolves.toEqual({});
    await expect(assertShowFixturesGone(sequelize, [mine.showId])).resolves.toBe(true);
  });

  test('it leaves another show\'s rows completely alone', async () => {
    const mine = await buildShow('Cleanup mine');
    const theirs = await buildShow('Cleanup theirs');
    const theirsBefore = await surviving(sequelize, [theirs.showId]);

    await deleteShowFixtures(sequelize, [mine.showId]);

    // Not a count comparison: the same tables, the same numbers.
    await expect(surviving(sequelize, [theirs.showId])).resolves.toEqual(theirsBefore);
    const [{ n }] = await rows('SELECT count(*)::int AS n FROM shows WHERE id = :id', { id: theirs.showId });
    expect(n).toBe(1);
  });

  test('a row that merely shares a name, slug or type key is not touched', async () => {
    // The real suites name their shows `S1a <tag>` and their edit_versions
    // 'Approved cut', and use type_key 'map'. None of that is unique, and
    // none of it may be used to decide what to delete.
    const mine = await buildShow('S1a');
    const twin = await buildShow('S1a');
    await deleteShowFixtures(sequelize, [mine.showId]);
    const [{ n: shows }] = await rows('SELECT count(*)::int AS n FROM shows WHERE id = :id', { id: twin.showId });
    const [{ n: versions }] = await rows(
      'SELECT count(*)::int AS n FROM edit_versions WHERE episode_id = :ep', { ep: twin.episodeId });
    const [{ n: types }] = await rows(
      'SELECT count(*)::int AS n FROM ui_overlay_types WHERE show_id = :id', { id: twin.showId });
    expect({ shows, versions, types }).toEqual({ shows: 1, versions: 2, types: 1 });
  });

  test('the assertion fails, and names the tables, when the cleanup is skipped', async () => {
    // The negative control. Without this, a cleanup that quietly stopped
    // working would leave every test above passing.
    const skipped = await buildShow('Cleanup skipped');
    await expect(assertShowFixturesGone(sequelize, [skipped.showId], { label: 'NEGATIVE_CONTROL' }))
      .rejects.toThrow(/NEGATIVE_CONTROL: fixture cleanup left rows behind/);
    await expect(assertShowFixturesGone(sequelize, [skipped.showId])).rejects.toThrow(/shows: 1/);
    await expect(assertShowFixturesGone(sequelize, [skipped.showId])).rejects.toThrow(/Soft-deleted rows count/);
  });

  test('a half-done cleanup is still a failure: one skipped table is reported', async () => {
    const partial = await buildShow('Cleanup partial');
    // Everything but the edit_versions step, as a dropped step would behave.
    for (const { table, by } of CLEANUP_STEPS.filter((s) => s.table !== 'edit_versions')) {
      const where = by === 'episode'
        ? 'episode_id IN (SELECT id FROM episodes WHERE show_id IN (:ids))'
        : (by === 'show' ? 'show_id IN (:ids)' : 'id IN (:ids)');
      // episodes and shows cannot go while edit_versions still points at them
      // (ON DELETE RESTRICT), which is itself the point: a dropped step does
      // not just leave one table behind.
      // eslint-disable-next-line no-await-in-loop
      await run(`DELETE FROM ${table} WHERE ${where}`, { ids: [partial.showId] }).catch((err) => {
        expect(err.message).toMatch(/violates foreign key constraint|update or delete/i);
      });
    }
    await expect(assertShowFixturesGone(sequelize, [partial.showId], { label: 'PARTIAL' }))
      .rejects.toThrow(/edit_versions: 2/);
  });

  test('repeated cleanup is safe and an empty list does nothing', async () => {
    const mine = await buildShow('Cleanup twice');
    await deleteShowFixtures(sequelize, [mine.showId]);
    await expect(deleteShowFixtures(sequelize, [mine.showId])).resolves.toEqual({});
    await expect(deleteShowFixtures(sequelize, [])).resolves.toEqual({});
    await expect(assertShowFixturesGone(sequelize, [])).resolves.toBe(true);
  });

  test('it refuses anything that is not a show id, rather than building a loose query', async () => {
    for (const bad of [['not-a-uuid'], ["' OR 1=1 --"], [42], [null]]) {
      // eslint-disable-next-line no-await-in-loop
      await expect(deleteShowFixtures(sequelize, bad)).rejects.toThrow(/not show ids/);
    }
    await expect(deleteShowFixtures(sequelize, 'a-string')).rejects.toThrow(/must be an array/);
  });
});
