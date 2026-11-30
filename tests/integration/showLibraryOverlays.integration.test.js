/**
 * The show library's server half (Evoni, 2026-11-30), against the test
 * database:
 *
 *   6  the category a consumer sees comes from ui_overlay_types, the
 *      authoritative registry row, for an overlay WITH or WITHOUT an asset,
 *      and an asset's metadata still overrides it. This was already true --
 *      `...ot` carries it, and getAllOverlayTypes defaults it to 'phone' --
 *      but nothing pinned it, and a trace of mine wrongly concluded it was
 *      missing. These are the regression tests it lacked.
 *  11  the stats panel designation is single: it cannot be taken from the
 *      show's real panel art by designating unrelated artwork, while editing
 *      and clearing the one that holds it keep working.
 *  12  ownership, episode override and retirement safeguards are untouched.
 */
jest.unmock('uuid');

const crypto = require('crypto');
const models = require('../../src/models');
const { overlayStatusForShow } = require('../../src/services/phoneOverlays');
const stats = require('../../src/services/statsPanelService');

const { sequelize } = models;
const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const uuid = () => crypto.randomUUID();
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const rows = async (sql, replacements = {}) => (await run(sql, replacements))[0];

(shouldSkip ? describe.skip : describe)('The show library: category, designation and ownership (Postgres)', () => {
  const show = uuid();
  const other = uuid();
  let episode = null;

  const type = (showId, key, name, category) => run(
    `INSERT INTO ui_overlay_types (id, show_id, type_key, name, category, prompt, sort_order, created_at, updated_at)
     VALUES (gen_random_uuid(), :showId, :key, :name, :category, 'p', 1, NOW(), NOW())`,
    { showId, key, name, category },
  );
  const asset = async (showId, overlayType, { meta = {}, episodeId = null, url = 'https://example.invalid/a.png' } = {}) => {
    const id = uuid();
    await run(
      `INSERT INTO assets (id, name, asset_type, show_id, episode_id, s3_url_processed, metadata, created_at, updated_at)
       VALUES (:id, :name, 'UI_OVERLAY', :showId, :episodeId, :url, CAST(:meta AS jsonb), NOW(), NOW())`,
      { id, name: `UI Overlay: ${overlayType}`, showId, episodeId, url, meta: JSON.stringify({ overlay_type: overlayType, ...meta }) },
    );
    return id;
  };

  beforeAll(async () => {
    for (const [id, n] of [[show, 'lib-a'], [other, 'lib-b']]) {
      await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:id, :n, :n, NOW(), NOW())',
        { id, n: `${n}-${id.slice(0, 8)}` });
    }
    episode = uuid();
    await run(`INSERT INTO episodes (id, show_id, title, episode_number, status, created_at, updated_at)
      VALUES (:episode, :show, 'Lib', 9900, 'draft', NOW(), NOW())`, { episode, show });
  });

  afterAll(async () => {
    for (const id of [show, other]) {
      await run('DELETE FROM assets WHERE show_id = :id', { id });
      await run('DELETE FROM ui_overlay_types WHERE show_id = :id', { id });
      await run('DELETE FROM episodes WHERE show_id = :id', { id });
      await run('DELETE FROM shows WHERE id = :id', { id });
    }
    await sequelize.close();
  });

  // ── 6 · the authoritative category ──────────────────────────────────────
  describe('6. the category comes from the registry row', () => {
    test('a production type with NO asset still arrives as production', async () => {
      await type(show, 'exit_button', 'Exit button', 'production');
      const list = await overlayStatusForShow(models, show, null);
      const entry = list.find((o) => o.id === 'exit_button');
      expect(entry).toBeTruthy();
      expect(entry.generated).toBe(false);
      // If this ever stops holding, `isScreen` ("not an icon, not
      // production") would read it as a phone screen and the Production
      // Overlays tab (which filters category === 'production') would lose it.
      expect(entry.category).toBe('production');
    });

    test('a phone type is phone, and the registry default applies', async () => {
      await type(show, 'messages', 'Messages', 'phone');
      const list = await overlayStatusForShow(models, show, null);
      expect(list.find((o) => o.id === 'messages').category).toBe('phone');
    });

    test('an asset\'s metadata still overrides the registry, as it always did', async () => {
      await type(show, 'reassigned', 'Reassigned', 'phone');
      await asset(show, 'reassigned', { meta: { overlay_category: 'production' } });
      const list = await overlayStatusForShow(models, show, null);
      expect(list.find((o) => o.id === 'reassigned').category).toBe('production');
    });

    test('a generated production overlay carries its asset id and url for the library', async () => {
      await type(show, 'start_button', 'Start button', 'production');
      const id = await asset(show, 'start_button', { meta: { overlay_category: 'production' } });
      const entry = (await overlayStatusForShow(models, show, null)).find((o) => o.id === 'start_button');
      expect(entry).toMatchObject({ generated: true, asset_id: id, category: 'production' });
      expect(entry.url).toMatch(/^https:\/\//);
    });
  });

  // ── 11 · the designation is single ──────────────────────────────────────
  describe('11. the stats panel designation cannot be taken by unrelated artwork', () => {
    const SPOTS = [{ id: 's1', stat: 'coins', x: 10, y: 20, w: 20, h: 50, icon: null, color: null }];
    let master = null;
    let startBtn = null;

    beforeAll(async () => {
      await type(show, 'stats_art', 'Stats panel', 'production');
      master = await asset(show, 'stats_art', { meta: { overlay_category: 'production' } });
      startBtn = (await rows("SELECT id FROM assets WHERE show_id = :show AND metadata->>'overlay_type' = 'start_button'", { show }))[0].id;
    });

    test('the first designation is allowed, and legitimate editing keeps working', async () => {
      await expect(stats.saveSpots(models, show, master, SPOTS)).resolves.toMatchObject({ asset_id: master });
      // Edited again on the same art: still fine.
      await expect(stats.saveSpots(models, show, master, [...SPOTS, { id: 's2', stat: 'reputation', x: 50, y: 20, w: 20, h: 50, icon: null, color: null }]))
        .resolves.toMatchObject({ asset_id: master });
    });

    test('unrelated artwork cannot take it while the real panel art holds it', async () => {
      await expect(stats.saveSpots(models, show, startBtn, SPOTS))
        .rejects.toMatchObject({ code: 'PANEL_ALREADY_SET', status: 409 });
      // And nothing was written to it.
      const [row] = await rows('SELECT metadata FROM assets WHERE id = :id', { id: startBtn });
      expect(row.metadata.stats_panel).toBeUndefined();
    });

    test('clearing the holder, then designating another, is allowed — a deliberate move', async () => {
      await expect(stats.saveSpots(models, show, master, null)).resolves.toMatchObject({ spots: null });
      await expect(stats.saveSpots(models, show, startBtn, SPOTS)).resolves.toMatchObject({ asset_id: startBtn });
      // Put it back, so the rest of the file sees the real master.
      await stats.saveSpots(models, show, startBtn, null);
      await stats.saveSpots(models, show, master, SPOTS);
      const held = await rows("SELECT id FROM assets WHERE show_id = :show AND jsonb_exists(metadata, 'stats_panel')", { show });
      expect(held.map((r) => r.id)).toEqual([master]);
    });

    test('findPanel still finds exactly the designated art', async () => {
      const panel = await stats.findPanel(sequelize, show);
      expect(panel.asset_id).toBe(master);
      expect(panel.spots).toHaveLength(1);
    });
  });

  // ── 12 · ownership, override and retirement ─────────────────────────────
  describe('12. ownership, override and retirement safeguards are intact', () => {
    test('another show\'s overlays never appear in this show\'s library', async () => {
      await type(other, 'foreign_btn', 'Foreign button', 'production');
      await asset(other, 'foreign_btn', { meta: { overlay_category: 'production' } });
      const list = await overlayStatusForShow(models, show, null);
      expect(list.map((o) => o.id)).not.toContain('foreign_btn');
    });

    test('an episode override still wins over the show default, and is marked', async () => {
      await type(show, 'overridable', 'Overridable', 'production');
      await asset(show, 'overridable', { meta: { overlay_category: 'production' } });
      await asset(show, 'overridable', { episodeId: episode, meta: { overlay_category: 'production' }, url: 'https://example.invalid/ep.png' });
      const scoped = await overlayStatusForShow(models, show, episode);
      const entry = scoped.find((o) => o.id === 'overridable');
      expect(entry.is_episode_override).toBe(true);
      expect(entry.url).toContain('/ep.png');
      // Without an episode, the show default is what comes back.
      const showOnly = (await overlayStatusForShow(models, show, null)).find((o) => o.id === 'overridable');
      expect(showOnly.is_episode_override).toBe(false);
      expect(showOnly.url).toContain('/a.png');
    });

    test('a retired asset is not offered as library artwork', async () => {
      await type(show, 'retired_btn', 'Retired button', 'production');
      const id = await asset(show, 'retired_btn', { meta: { overlay_category: 'production' } });
      await run('UPDATE assets SET deleted_at = NOW() WHERE id = :id', { id });
      const entry = (await overlayStatusForShow(models, show, null)).find((o) => o.id === 'retired_btn');
      // The type is still registered, so it is listed -- as not generated.
      expect(entry.generated).toBe(false);
      expect(entry.asset_id).toBeNull();
      expect(entry.category).toBe('production');
    });

    test('saveSpots still refuses an asset that is not this show\'s live show-level overlay', async () => {
      // The ownership check, on its own terms. The designation has to be
      // cleared first or this would be refused by the single-designation
      // rule instead, and the test would pass without exercising ownership
      // at all.
      const held = (await rows("SELECT id FROM assets WHERE show_id = :show AND jsonb_exists(metadata, 'stats_panel')", { show }))[0];
      await stats.saveSpots(models, show, held.id, null);
      const one = [{ id: 's', stat: 'coins', x: 1, y: 1, w: 10, h: 10, icon: null, color: null }];
      const foreign = (await rows("SELECT id FROM assets WHERE show_id = :other AND metadata->>'overlay_type' = 'foreign_btn'", { other }))[0].id;

      // Another show's asset: not found for this show.
      await expect(stats.saveSpots(models, show, foreign, one)).rejects.toMatchObject({ code: 'NO_IMAGE', status: 404 });
      // An episode-scoped asset is not show-level art either.
      const epScoped = (await rows('SELECT id FROM assets WHERE episode_id = :episode LIMIT 1', { episode }))[0].id;
      await expect(stats.saveSpots(models, show, epScoped, one)).rejects.toMatchObject({ code: 'NO_IMAGE' });
      // A retired asset cannot be designated.
      const retired = (await rows("SELECT id FROM assets WHERE show_id = :show AND metadata->>'overlay_type' = 'retired_btn'", { show }))[0].id;
      await expect(stats.saveSpots(models, show, retired, one)).rejects.toMatchObject({ code: 'NO_IMAGE' });

      await stats.saveSpots(models, show, held.id, one); // put the master back
    });
  });
});
