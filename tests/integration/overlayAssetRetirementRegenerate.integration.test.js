/**
 * S1a (Evoni, 2026-11-28), the per-episode regeneration path.
 *
 * generateAllOverlays retires an episode's own version of a screen before
 * inserting the new one, so it takes the same coordination rule as every
 * other retirement: the rows FOR UPDATE, then who draws them, then the
 * write. This drives the real function with only the paid image call and
 * the S3 upload stubbed, because a sibling suite that reimplemented the
 * sequence inline proved the rule without proving this path was wired to
 * it (the mutation that removed the refusal here survived that test).
 *
 * The refusal reaches the caller inside the per-overlay result, because
 * generateAllOverlays catches a save failure per overlay and reports it in
 * its results array rather than throwing; what matters for S1a is that the
 * picture is still there afterwards.
 */

jest.unmock('uuid');

const mockGenerateImageUrl = jest.fn(async () => 'https://images.invalid/new.png');
jest.mock('../../src/services/imageGenerationService', () => {
  const actual = jest.requireActual('../../src/services/imageGenerationService');
  return { ...actual, generateImageUrl: mockGenerateImageUrl };
});
jest.mock('axios', () => {
  const actual = jest.requireActual('axios');
  return { ...actual, get: jest.fn(async () => ({ data: Buffer.from('png-bytes') })), post: jest.fn() };
});
const mockS3Send = jest.fn(async () => ({}));
jest.mock('@aws-sdk/client-s3', () => {
  const actual = jest.requireActual('@aws-sdk/client-s3');
  return { ...actual, S3Client: jest.fn(() => ({ send: mockS3Send })) };
});

const { randomUUID } = require('crypto');
const models = require('../../src/models');
const editService = require('../../src/services/episodeEditService');
const { generateAllOverlays } = require('../../src/services/uiOverlayService');
const { deleteShowFixtures, assertShowFixturesGone } = require('../helpers/showFixtureCleanup');

const { sequelize } = models;

const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

(shouldSkip ? describe.skip : describe)('S1a: the per-episode regeneration refuses a picture still drawn', () => {
  jest.setTimeout(60000);

  const rows = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];

  // #3998: every show this suite builds, so the teardown below removes
  // exactly its own rows. Measured alone against a clean database, this
  // suite used to leave 10 rows across five tables.
  const createdShows = [];

  beforeAll(() => { delete process.env.REMOVEBG_API_KEY; });

  // The connection is closed whether or not the cleanup succeeds -- leaving
  // it open would hang the worker -- and a cleanup failure is raised after
  // the close, so it is reported alongside any test failure rather than in
  // place of it. This suite holds no locks of its own past a test.
  afterAll(async () => {
    let failure = null;
    try {
      await deleteShowFixtures(sequelize, createdShows);
      await assertShowFixturesGone(sequelize, createdShows, { label: 'overlayAssetRetirementRegenerate' });
    } catch (err) {
      failure = err;
      console.error(`overlayAssetRetirementRegenerate: fixture cleanup failed: ${err.message}`);
    }
    await sequelize.close();
    if (failure) throw failure;
  }, 60000);

  /** A show with one per-episode screen type, an episode, and that episode's own image of it. */
  async function fixture() {
    const showId = randomUUID();
    createdShows.push(showId);
    const episodeId = randomUUID();
    const typeId = randomUUID();
    const ownId = randomUUID();
    const tag = showId.slice(0, 8);
    await rows(`INSERT INTO shows (id, name, slug, created_at, updated_at)
                VALUES (:showId, :name, :slug, NOW(), NOW())`, { showId, name: `S1a regen ${tag}`, slug: `s1a-regen-${tag}` });
    await rows(`INSERT INTO episodes (id, show_id, title, created_at, updated_at)
                VALUES (:episodeId, :showId, 'S1a regen episode', NOW(), NOW())`, { episodeId, showId });
    await rows(`INSERT INTO ui_overlay_types (id, show_id, type_key, name, category, prompt, lifecycle, created_at, updated_at)
                VALUES (:typeId, :showId, 'closet', 'Closet', 'screen', 'a closet screen', 'per_episode', NOW(), NOW())`,
    { typeId, showId });
    await rows(`INSERT INTO assets (id, name, asset_type, s3_url_raw, s3_url_processed, show_id, episode_id, metadata, created_at, updated_at)
                VALUES (:ownId, 'Closet (episode)', 'UI_OVERLAY', 'https://s3/old.png', 'https://s3/old.png', :showId, :episodeId,
                        CAST(:metadata AS jsonb), NOW(), NOW())`,
    { ownId, showId, episodeId, metadata: JSON.stringify({ overlay_type: 'closet' }) });
    return { showId, episodeId, typeId, ownId };
  }

  async function placeItem({ episodeId, assetId }) {
    await rows(`INSERT INTO timeline_items (id, episode_id, kind, "values", anchor_kind, anchor_beat, offset_ms, duration_ms, created_at, updated_at)
                VALUES (:itemId, :episodeId, 'overlay', CAST(:values AS jsonb), 'beat_start', 1, 0, 1000, NOW(), NOW())`,
    {
      itemId: randomUUID(),
      episodeId,
      values: JSON.stringify({ asset_id: assetId, layout: { x: 0, y: 0, w: 100, h: 100 }, fit: 'contain', layer: 0 }),
    });
  }

  const liveAsset = async (assetId) => (await rows(
    'SELECT id, deleted_at, s3_url_raw FROM assets WHERE id = :assetId', { assetId }))[0];

  test('a drawn picture is not retired, and the overlay reports the refusal', async () => {
    const fx = await fixture();
    await placeItem({ episodeId: fx.episodeId, assetId: fx.ownId });

    const results = await generateAllOverlays(fx.showId, models, { episodeId: fx.episodeId, skipExisting: true });
    const closet = results.find((r) => r.overlay_type === 'closet');

    expect(closet).toBeDefined();
    expect(closet.error).toMatch(/can't be replaced or deleted/);
    expect(closet.asset_id).toBeUndefined();

    // The episode's picture is exactly as it was, and still drawn.
    const still = await liveAsset(fx.ownId);
    expect(still.deleted_at).toBeNull();
    expect(still.s3_url_raw).toBe('https://s3/old.png');
    expect((await editService.overlayAssetUses(sequelize, fx.ownId))[0].kind).toBe('overlay_item');
    // Nothing was inserted in its place.
    expect((await rows(
      `SELECT count(*)::int AS n FROM assets WHERE show_id = :showId AND asset_type = 'UI_OVERLAY' AND deleted_at IS NULL`,
      { showId: fx.showId }))[0].n).toBe(1);
  });

  test('an undrawn picture is still regenerated, and the old row is soft-deleted', async () => {
    const fx = await fixture();

    const results = await generateAllOverlays(fx.showId, models, { episodeId: fx.episodeId, skipExisting: true });
    const closet = results.find((r) => r.overlay_type === 'closet');

    expect(closet.error).toBeUndefined();
    expect(closet.asset_id).toBeTruthy();
    const old = await liveAsset(fx.ownId);
    expect(old.deleted_at).not.toBeNull();            // retired, not hard-deleted
    expect(old.s3_url_raw).toBe('https://s3/old.png'); // its S3 object is left alone
    expect((await liveAsset(closet.asset_id)).deleted_at).toBeNull();
  });
});
