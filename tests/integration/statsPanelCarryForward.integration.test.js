/**
 * #3983: replacing the stats panel art must not destroy the designation
 * (Evoni, 2026-11-30), against the test database and the real replacement
 * path.
 *
 * Before this, `CARRIED_KEYS` carried four metadata keys and `stats_panel`
 * was not one of them, so regenerating or re-uploading the panel art retired
 * the asset that held the designation and inserted one without it. The show
 * lost its stats panel and every configured number box, silently.
 *
 * The ten requirements, in Evoni's order, plus the negative controls. Each
 * test takes a show of its own, because a show may hold only one designated
 * panel (the single-designation rule, PR #3982) and because `findPanel`
 * resolves "the show's panel" -- both read more honestly with one in play.
 */
jest.unmock('uuid');

const crypto = require('crypto');
const models = require('../../src/models');
const { CARRIED_KEYS, carriedFrom, replaceOverlayAsset } = require('../../src/services/uiOverlayAssetReplace');
const stats = require('../../src/services/statsPanelService');

const { sequelize } = models;
const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const uuid = () => crypto.randomUUID();
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const rows = async (sql, replacements = {}) => (await run(sql, replacements))[0];

const SPOTS = [
  { id: 'c', stat: 'coins', x: 10, y: 20, w: 25, h: 60, icon: 'coin_icon', color: '#FFFFFF' },
  { id: 'r', stat: 'reputation', x: 45, y: 20, w: 20, h: 60, icon: null, color: null },
];

(shouldSkip ? describe.skip : describe)('#3983 the stats panel survives its art being replaced (Postgres)', () => {
  const shows = [];

  /** A show of this test's own, cleaned up afterwards. */
  const freshShow = async () => {
    const id = uuid();
    await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:id, :n, :n, NOW(), NOW())',
      { id, n: `cf-${id.slice(0, 8)}` });
    shows.push(id);
    return id;
  };

  const asset = async (showId, overlayType, { meta = {}, url = 'https://example.invalid/old.png' } = {}) => {
    const id = uuid();
    await run(
      `INSERT INTO assets (id, name, asset_type, show_id, s3_url_processed, metadata, created_at, updated_at)
       VALUES (:id, :name, 'UI_OVERLAY', :showId, :url, CAST(:meta AS jsonb), NOW(), NOW())`,
      { id, name: `UI Overlay: ${overlayType}`, showId, url, meta: JSON.stringify({ overlay_type: overlayType, overlay_category: 'production', ...meta }) },
    );
    return id;
  };
  /** A designated panel: the art, plus the producer's boxes on it. */
  const panelWithSpots = async (showId, overlayType = 'stats_art', spots = SPOTS) => {
    const id = await asset(showId, overlayType);
    await stats.saveSpots(models, showId, id, spots);
    return id;
  };
  const metaOf = async (id) => (await rows('SELECT metadata FROM assets WHERE id = :id', { id }))[0]?.metadata;
  const live = async (showId, overlayType) => (await rows(
    `SELECT id, metadata FROM assets WHERE show_id = :showId AND metadata->>'overlay_type' = :overlayType
       AND deleted_at IS NULL AND episode_id IS NULL`, { showId, overlayType }))[0];
  const designations = (showId) => rows(
    `SELECT id FROM assets WHERE show_id = :showId AND deleted_at IS NULL AND jsonb_exists(metadata, 'stats_panel')`,
    { showId });

  /**
   * The replacement, exactly as the two reachable routes call it:
   * POST /:showId/generate/:overlayType (AI regeneration) and
   * POST /:showId/upload/:overlayType (a replacement image). Both build the
   * same call; `source` is the only difference, so it is the parameter here.
   */
  const replace = (showId, overlayType, url, source = 'ui-overlay-generator') => replaceOverlayAsset(sequelize, {
    showId, overlayId: overlayType, assetId: uuid(), name: `UI Overlay: ${overlayType}`, url,
    metadata: { source, overlay_type: overlayType, overlay_category: 'production' },
  });

  afterAll(async () => {
    for (const id of shows) {
      await run('DELETE FROM assets WHERE show_id = :id', { id });
      await run('DELETE FROM shows WHERE id = :id', { id });
    }
    await sequelize.close();
  });

  // ── 1, 7, 8 · the designation and the boxes survive, by both routes ─────
  test('1/7. AI regeneration keeps the designation and every box', async () => {
    const show = await freshShow();
    const old = await panelWithSpots(show);

    await replace(show, 'stats_art', 'https://example.invalid/new.png', 'ui-overlay-generator');

    const current = await live(show, 'stats_art');
    expect(current.id).not.toBe(old);
    expect(current.metadata.stats_panel).toBeTruthy();
    expect(current.metadata.stats_panel.spots).toEqual(SPOTS);    // field for field
    expect(current.metadata.source).toBe('ui-overlay-generator');  // it IS the new asset
    // And the show has exactly one panel: the new art.
    expect(await designations(show)).toEqual([{ id: current.id }]);
  });

  test('8. a direct image upload keeps them too', async () => {
    const show = await freshShow();
    const old = await panelWithSpots(show);

    await replace(show, 'stats_art', 'https://example.invalid/uploaded.png', 'manual-upload');

    const current = await live(show, 'stats_art');
    expect(current.id).not.toBe(old);
    expect(current.metadata.source).toBe('manual-upload');
    expect(current.metadata.stats_panel.spots).toEqual(SPOTS);
    expect(await designations(show)).toEqual([{ id: current.id }]);
  });

  test('2. it rides the existing CARRIED_KEYS mechanism, beside the other four', async () => {
    expect(CARRIED_KEYS).toContain('stats_panel');
    expect(CARRIED_KEYS).toEqual(expect.arrayContaining(['screen_links', 'content_zones', 'image_fit', 'overlay_category']));
    // carriedFrom stays the plain whitelist copy it was: nothing else rides along.
    expect(carriedFrom(JSON.stringify({ stats_panel: { spots: SPOTS }, image_fit: 'cover', junk: 1 })))
      .toEqual({ stats_panel: { spots: SPOTS }, image_fit: 'cover' });
  });

  // ── 4, 5 · kept, but not passed on as verified ──────────────────────────
  test('4/5. the carried boxes are marked for the producer to review', async () => {
    const show = await freshShow();
    const old = await panelWithSpots(show);
    expect((await metaOf(old)).stats_panel.needs_position_review).toBeUndefined();

    await replace(show, 'stats_art', 'https://example.invalid/new2.png');

    const current = await live(show, 'stats_art');
    expect(current.metadata.stats_panel.needs_position_review).toBe(true);
    expect(current.metadata.stats_panel.reviewed_against_asset_id).toBe(old);
    // The boxes themselves are untouched: kept, not altered.
    expect(current.metadata.stats_panel.spots).toEqual(SPOTS);
    // And it is reported, so nothing silently claims the layout is fine.
    const panel = await stats.findPanel(sequelize, show);
    expect(panel.needs_position_review).toBe(true);
    expect(panel.spots).toEqual(SPOTS);
  });

  test('4/5. the producer re-saving the boxes clears the review mark', async () => {
    const show = await freshShow();
    await panelWithSpots(show);
    await replace(show, 'stats_art', 'https://example.invalid/new3.png');
    const current = await live(show, 'stats_art');
    expect((await stats.findPanel(sequelize, show)).needs_position_review).toBe(true);

    await stats.saveSpots(models, show, current.id, SPOTS);

    const after = await metaOf(current.id);
    expect(after.stats_panel.needs_position_review).toBeUndefined();
    expect(after.stats_panel.reviewed_against_asset_id).toBeUndefined();
    expect(after.stats_panel.spots).toEqual(SPOTS);
    expect((await stats.findPanel(sequelize, show)).needs_position_review).toBe(false);
  });

  test('5. a panel with no boxes is not marked for review: there is nothing to check', async () => {
    const show = await freshShow();
    await asset(show, 'stats_art', { meta: { stats_panel: { spots: [] } } });

    await replace(show, 'stats_art', 'https://example.invalid/new4.png');

    const current = await live(show, 'stats_art');
    expect(current.metadata.stats_panel).toEqual({ spots: [] });   // the designation kept
    expect(current.metadata.stats_panel.needs_position_review).toBeUndefined();
  });

  // ── 6 · no overlay acquires a designation it never had ──────────────────
  test('6. an unrelated overlay does not acquire stats panel metadata', async () => {
    const show = await freshShow();
    const panel = await panelWithSpots(show);
    const plain = await asset(show, 'start_button');
    expect((await metaOf(plain)).stats_panel).toBeUndefined();

    await replace(show, 'start_button', 'https://example.invalid/start2.png');

    expect((await live(show, 'start_button')).metadata.stats_panel).toBeUndefined();
    // The real panel still holds it, and it is still the only one.
    expect((await metaOf(panel)).stats_panel.spots).toEqual(SPOTS);
    expect(await designations(show)).toEqual([{ id: panel }]);
  });

  test('6. another show\'s designation is never carried across', async () => {
    const mine = await freshShow();
    const theirs = await freshShow();
    const theirPanel = await panelWithSpots(theirs, 'stats_art');
    await asset(mine, 'stats_art');   // the same overlay type, no designation

    await replace(mine, 'stats_art', 'https://example.invalid/cross2.png');

    expect((await live(mine, 'stats_art')).metadata.stats_panel).toBeUndefined();
    expect(await designations(mine)).toEqual([]);
    // The other show's panel is untouched.
    expect((await metaOf(theirPanel)).stats_panel.spots).toEqual(SPOTS);
  });

  // ── 3, 9 · the replacement lifecycle protections are unchanged ──────────
  test('3/9. a replacement that fails leaves the previous master and its boxes intact', async () => {
    const show = await freshShow();
    const old = await panelWithSpots(show);
    const before = await metaOf(old);

    // The insert fails after the retire, inside the one transaction.
    const real = sequelize.query.bind(sequelize);
    const spy = jest.spyOn(sequelize, 'query').mockImplementation(async (sql, opts) => {
      if (String(sql).includes('INSERT INTO assets')) throw new Error('storage went away');
      return real(sql, opts);
    });
    try {
      await expect(replace(show, 'stats_art', 'https://example.invalid/never.png'))
        .rejects.toThrow(/storage went away/);
    } finally {
      spy.mockRestore();
    }

    // Rolled back whole: the old asset is still live, still designated, unchanged.
    const current = await live(show, 'stats_art');
    expect(current.id).toBe(old);
    expect(await metaOf(old)).toEqual(before);
    expect((await stats.findPanel(sequelize, show)).asset_id).toBe(old);
  });

  test('3. a master the edit is using still refuses the replacement, and keeps everything', async () => {
    const show = await freshShow();
    const old = await panelWithSpots(show);
    const uses = jest.spyOn(require('../../src/services/episodeEditService'), 'overlayAssetUses')
      .mockImplementation(async (_s, id) => (id === old ? [{ kind: 'overlay_item', count: 1, episodes: ['ep'] }] : []));
    try {
      await expect(replace(show, 'stats_art', 'https://example.invalid/nope.png'))
        .rejects.toMatchObject({ code: 'OVERLAY_IN_USE' });
    } finally {
      uses.mockRestore();
    }
    const current = await live(show, 'stats_art');
    expect(current.id).toBe(old);
    expect(current.metadata.stats_panel.spots).toEqual(SPOTS);
    expect(current.metadata.stats_panel.needs_position_review).toBeUndefined(); // nothing was written
  });

  // ── 10 · generation still finds the master afterwards ───────────────────
  test('10. the designation remains findable by the generator after replacement', async () => {
    const show = await freshShow();
    const old = await panelWithSpots(show);

    await replace(show, 'stats_art', 'https://example.invalid/solo2.png');

    const panel = await stats.findPanel(sequelize, show);
    expect(panel).toBeTruthy();
    expect(panel.asset_id).not.toBe(old);
    expect(panel.spots).toEqual(SPOTS);
    expect(panel.needs_position_review).toBe(true);
    expect(panel.url).toContain('/solo2.png');   // it draws the NEW art
    // The whole point: the show still HAS a stats panel, and just one.
    expect(await designations(show)).toEqual([{ id: panel.asset_id }]);
  });

  // ── the negative control ────────────────────────────────────────────────
  test('negative control: carrying only the original four keys loses the panel', async () => {
    const show = await freshShow();
    const old = await panelWithSpots(show);
    const oldMeta = await metaOf(old);

    // What the code did before the fix, applied to this very asset.
    const theOldWay = Object.fromEntries(['screen_links', 'content_zones', 'image_fit', 'overlay_category']
      .filter((k) => oldMeta[k] != null).map((k) => [k, oldMeta[k]]));
    expect(theOldWay.stats_panel).toBeUndefined();

    // Inserted as the replacement, that metadata leaves the show with no
    // panel at all: the bug #3983 describes, reproduced.
    await run('UPDATE assets SET deleted_at = NOW() WHERE id = :old', { old });
    await run(
      `INSERT INTO assets (id, name, asset_type, show_id, s3_url_processed, metadata, created_at, updated_at)
       VALUES (:id, 'UI Overlay: stats_art', 'UI_OVERLAY', :showId, 'https://example.invalid/x.png', CAST(:meta AS jsonb), NOW(), NOW())`,
      { id: uuid(), showId: show, meta: JSON.stringify({ overlay_type: 'stats_art', ...theOldWay }) });
    expect(await designations(show)).toEqual([]);
    expect(await stats.findPanel(sequelize, show)).toBeNull();

    // Whereas carriedFrom now carries it.
    expect(carriedFrom(JSON.stringify(oldMeta)).stats_panel).toBeTruthy();
  });
  // ── requirement 4 · freshness and position review, kept apart ──────────
  describe('panelState: source freshness and position review are separate', () => {
    const SIZE = '1080p';

    /** A show with a designated panel and the numbers it needs to draw. */
    const ready = async () => {
      const show = await freshShow();
      const master = await panelWithSpots(show, 'stats_art');
      const [ep] = await rows(
        `INSERT INTO episodes (id, show_id, episode_number, title, created_at, updated_at)
         VALUES (:id, :show, 1, 'Ep', NOW(), NOW()) RETURNING id`,
        { id: uuid(), show });
      return { show, master, episodeId: ep.id };
    };

    test('a designated master nobody has replaced reports positions_reviewed true', async () => {
      const { show, episodeId } = await ready();
      const st = await stats.panelState(models, show, episodeId, SIZE);
      expect(st.positions_reviewed).toBe(true);
      // `state` is about the sources, and says nothing about review.
      expect(st.state).toBe('missing');          // no panel made for the episode yet
      expect(st.fingerprint).toEqual(expect.any(String));
    });

    test('after the art is replaced it reports positions_reviewed false, and `state` keeps its own meaning', async () => {
      const { show, episodeId } = await ready();
      const before = await stats.panelState(models, show, episodeId, SIZE);

      await replace(show, 'stats_art', 'https://example.invalid/new-art.png');

      const after = await stats.panelState(models, show, episodeId, SIZE);
      expect(after.positions_reviewed).toBe(false);
      // Requirement 1: `state` still answers source freshness only. Nothing
      // about it changed because of the review flag.
      expect(after.state).toBe(before.state);
      // And the sources DID move -- it is a different master -- so the
      // fingerprint moved with them. The two facts are independent, and both
      // are reported.
      expect(after.fingerprint).not.toBe(before.fingerprint);
    });

    test('the producer confirming the boxes flips it back, with no regeneration', async () => {
      const { show, episodeId } = await ready();
      await replace(show, 'stats_art', 'https://example.invalid/new-art2.png');
      const unreviewed = await stats.panelState(models, show, episodeId, SIZE);
      expect(unreviewed.positions_reviewed).toBe(false);

      // The existing confirmation workflow, unchanged: save the boxes again.
      const current = await live(show, 'stats_art');
      await stats.saveSpots(models, show, current.id, SPOTS);

      const confirmed = await stats.panelState(models, show, episodeId, SIZE);
      expect(confirmed.positions_reviewed).toBe(true);
      // Requirement 8: confirming boxes that did not move changes nothing a
      // panel would be drawn from, so the fingerprint is identical and no
      // episode needs making again.
      expect(confirmed.fingerprint).toBe(unreviewed.fingerprint);
      expect(confirmed.state).toBe(unreviewed.state);
    });

    test('a replacement that moves the boxes is outdated AND unreviewed, by the existing path', async () => {
      const { show, episodeId } = await ready();
      await replace(show, 'stats_art', 'https://example.invalid/new-art3.png');
      const a = await stats.panelState(models, show, episodeId, SIZE);
      // Now the producer moves a box on review: the sources change too.
      const current = await live(show, 'stats_art');
      await stats.saveSpots(models, show, current.id, [{ ...SPOTS[0], x: 55 }, SPOTS[1]]);
      const b = await stats.panelState(models, show, episodeId, SIZE);
      expect(b.positions_reviewed).toBe(true);
      expect(b.fingerprint).not.toBe(a.fingerprint);   // a panel made before would read outdated
    });

    test('the flag is per show: replacing one show\'s art does not mark another\'s', async () => {
      const mine = await ready();
      const theirs = await ready();
      await replace(mine.show, 'stats_art', 'https://example.invalid/mine.png');
      expect((await stats.panelState(models, mine.show, mine.episodeId, SIZE)).positions_reviewed).toBe(false);
      expect((await stats.panelState(models, theirs.show, theirs.episodeId, SIZE)).positions_reviewed).toBe(true);
    });
  });
});
