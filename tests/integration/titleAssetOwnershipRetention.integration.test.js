/**
 * S1c, two things the behaviour suite asserts only indirectly (Evoni,
 * 2026-11-29):
 *
 *  1. Ownership, including legacy data. Some episodes have no show at all, so
 *     the rule cannot simply compare `assets.show_id` with the episode's: that
 *     would quietly drop a legitimate legacy row out of both the lock set and
 *     the retirement set. It compares them as "not distinct", which treats two
 *     nulls as the same owner and anything it cannot establish as foreign —
 *     inspected, reported, never retired. All four combinations are exercised,
 *     plus another episode of the SAME show, which the episode scoping keeps
 *     out of the lock set entirely.
 *
 *  2. What a retained predecessor is still good for. "Live" is not the claim —
 *     the claim is that the edit drawing it still resolves it. So this goes
 *     through the Editor's own source resolution (editSourcesService.existingWork
 *     and overlayImages.imageRowsFor, which is the manifest's rule), the real
 *     addItem and the real createVersion, and checks the saved version's
 *     checksum byte for byte before and after.
 */
jest.unmock('uuid');

const { Sequelize } = require('sequelize');
const crypto = require('crypto');
const axios = require('axios');
const models = require('../../src/models');
const imageGen = require('../../src/services/imageGenerationService');
const editService = require('../../src/services/episodeEditService');
const overlayService = require('../../src/services/episodeTitleOverlayService');
const cardService = require('../../src/services/episodeTitleCardService');
const { existingWork } = require('../../src/services/editSourcesService');
const { imageRowsFor } = require('../../src/services/overlayImages');
const migration = require('../../src/migrations/20261001200000-add-episode-title-overlay');

const { sequelize } = models;

const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const TEXT = 'UI.OVERLAY.EPISODE_TITLE_TEXT';
const uuid = () => crypto.randomUUID();
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const sel = (sql, replacements = {}) => sequelize.query(sql, { replacements, type: sequelize.QueryTypes.SELECT });
const one = async (sql, replacements = {}) => (await sel(sql, replacements))[0];

(shouldSkip ? describe.skip : describe)('S1c: ownership, legacy data, and what a kept predecessor is good for', () => {
  const episodes = [];
  const shows = [];
  const savedEnv = {};

  beforeAll(async () => {
    await migration.up(sequelize.getQueryInterface(), Sequelize);
    for (const k of ['S3_PRIMARY_BUCKET', 'AWS_S3_BUCKET']) { savedEnv[k] = process.env[k]; delete process.env[k]; }
  });

  afterAll(async () => {
    for (const k of Object.keys(savedEnv)) { if (savedEnv[k] !== undefined) process.env[k] = savedEnv[k]; }
    // By episode as well as by show: a legacy fixture has no show to clean by.
    for (const ep of episodes) {
      await run('DELETE FROM timeline_items WHERE episode_id = :ep', { ep });
      await run('DELETE FROM edit_versions WHERE episode_id = :ep', { ep });
      await run('DELETE FROM episode_edit_state WHERE episode_id = :ep', { ep });
      await run('UPDATE episodes SET title_overlay_asset_id = NULL, title_card_asset_id = NULL WHERE id = :ep', { ep });
      await run('DELETE FROM assets WHERE episode_id = :ep', { ep });
      await run('DELETE FROM episodes WHERE id = :ep', { ep });
    }
    for (const show of shows) {
      await run('DELETE FROM assets WHERE show_id = :show', { show });
      await run('DELETE FROM world_events WHERE show_id = :show', { show });
      await run('DELETE FROM episodes WHERE show_id = :show', { show });
      await run('DELETE FROM shows WHERE id = :show', { show });
    }
  });

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(imageGen, 'generateImageUrl').mockImplementation(async () => `https://img.test/${uuid()}.png`);
    jest.spyOn(axios, 'get').mockResolvedValue({ data: Buffer.alloc(0) });
  });
  afterEach(() => jest.restoreAllMocks());

  /** An episode, with a show unless `withShow` is false (legacy data). */
  async function seed({ withShow = true, episodeId = null } = {}) {
    const ids = { show: withShow ? uuid() : null, ep: episodeId || uuid() };
    episodes.push(ids.ep);
    if (withShow) {
      shows.push(ids.show);
      await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:show, :name, :slug, NOW(), NOW())',
        { show: ids.show, name: `S1cO ${ids.show.slice(0, 8)}`, slug: `s1co-${ids.show.slice(0, 8)}` });
    }
    await run(`INSERT INTO episodes (id, show_id, title, episode_number, status, created_at, updated_at)
               VALUES (:ep, :show, 'Gala Night', 3, 'draft', NOW(), NOW())`, { ep: ids.ep, show: ids.show });
    await cardService.approveTitle(models, ids.ep, { expectedTitle: 'Gala Night' });
    return ids;
  }

  const saveOverlay = (ids, body = {}) => overlayService.saveTitleOverlay(models, ids.ep, body);
  const rowOf = (id) => one('SELECT * FROM assets WHERE id = :id', { id });
  const liveIds = async (ep, role = TEXT) => (await sel(
    'SELECT id FROM assets WHERE episode_id = :ep AND asset_role = :role AND deleted_at IS NULL ORDER BY created_at',
    { ep, role })).map((r) => String(r.id));
  const stampOf = async (ep) => (await one('SELECT title_overlay_asset_id AS t FROM episodes WHERE id = :ep', { ep })).t;

  async function editState(ep) {
    await run('INSERT INTO episode_edit_state (episode_id) VALUES (:ep) ON CONFLICT (episode_id) DO NOTHING', { ep });
    return (await one('SELECT edit_revision::text AS r FROM episode_edit_state WHERE episode_id = :ep', { ep })).r;
  }

  // ---------------------------------------------------------------- ownership

  describe('ownership, including the legacy shape', () => {
    it('LEGACY, legitimate: an episode with no show retires its own no-show artwork', async () => {
      const ids = await seed({ withShow: false });
      const first = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
      expect((await rowOf(first)).show_id).toBeNull();

      const second = await saveOverlay(ids, { variant: 'italic' });
      // Two nulls are the same owner, so the predecessor is this episode's to
      // retire -- the rule must not treat legacy data as unverifiable.
      expect((await rowOf(first)).deleted_at).not.toBeNull();
      expect(second.not_retired).toEqual([]);
      expect(await liveIds(ids.ep)).toEqual([second.asset_id]);
      expect(String(await stampOf(ids.ep))).toBe(String(second.asset_id));
    });

    it('UNVERIFIABLE: this episode has a show, the asset does not — not retired, reported', async () => {
      const ids = await seed();
      const first = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
      await run('UPDATE assets SET show_id = NULL WHERE id = :id', { id: first });

      const second = await saveOverlay(ids, { variant: 'italic' });
      expect((await rowOf(first)).deleted_at).toBeNull();
      expect(second.not_retired).toEqual([{ asset_id: first, reason: 'different_show' }]);
      // The new design is still current and unambiguous.
      expect(String(await stampOf(ids.ep))).toBe(String(second.asset_id));
    });

    it('UNVERIFIABLE: the asset has a show, this episode does not — not retired, reported', async () => {
      const ids = await seed({ withShow: false });
      const other = await seed();
      const first = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
      await run('UPDATE assets SET show_id = :show WHERE id = :id', { show: other.show, id: first });

      const second = await saveOverlay(ids, { variant: 'italic' });
      expect((await rowOf(first)).deleted_at).toBeNull();
      expect(second.not_retired).toEqual([{ asset_id: first, reason: 'different_show' }]);
    });

    it('FOREIGN: another show\'s asset is never retired', async () => {
      const ids = await seed();
      const other = await seed();
      const first = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
      await run('UPDATE assets SET show_id = :show WHERE id = :id', { show: other.show, id: first });

      const second = await saveOverlay(ids, { variant: 'italic' });
      expect((await rowOf(first)).deleted_at).toBeNull();
      expect(second.not_retired.map((n) => n.asset_id)).toEqual([first]);
    });

    it('another episode of the SAME show is out of the lock set entirely', async () => {
      const mine = await seed();
      // A second episode of the same show, with its own title overlay.
      const sibling = { show: mine.show, ep: uuid() };
      episodes.push(sibling.ep);
      await run(`INSERT INTO episodes (id, show_id, title, episode_number, status, created_at, updated_at)
                 VALUES (:ep, :show, 'Gala Night', 4, 'draft', NOW(), NOW())`, sibling);
      await cardService.approveTitle(models, sibling.ep, { expectedTitle: 'Gala Night' });
      const siblingAsset = (await saveOverlay(sibling, { variant: 'classic' })).asset_id;

      await saveOverlay(mine, { variant: 'classic' });
      await saveOverlay(mine, { variant: 'italic' });

      // The sibling's artwork is untouched and still its own current design.
      expect((await rowOf(siblingAsset)).deleted_at).toBeNull();
      expect(String(await stampOf(sibling.ep))).toBe(String(siblingAsset));
      expect(await liveIds(sibling.ep)).toEqual([siblingAsset]);
    });
  });

  // ------------------------------------------------- the kept predecessor

  describe('a kept predecessor still resolves for the edit that draws it', () => {
    /** The real placement and the real saved version, so neither is a fixture. */
    async function placeAndSave(ids, assetId) {
      const revision = await editState(ids.ep);
      await editService.addItem(sequelize, {
        episodeId: ids.ep,
        editRevision: revision,
        userId: 'test-s1c-own',
        body: { kind: 'overlay', anchor_kind: 'edit_start', offset_ms: 0, duration_ms: 2000, values: { asset_id: assetId } },
      });
      const after = await editState(ids.ep);
      const version = await editService.createVersion(sequelize, {
        episodeId: ids.ep, editRevision: after, userId: 'test-s1c-own', name: 'Locked cut',
      });
      return version;
    }

    const resolvesInEditor = async (ep, assetId) => {
      const rows = await imageRowsFor(sequelize, { episodeId: ep, ids: [assetId] });
      const work = await existingWork(sequelize, { episodeId: ep });
      return {
        manifest: rows.length,
        editorMentions: JSON.stringify(work.images).includes(assetId),
      };
    };

    it('after a successful replacement: resolvable, still referenced, no longer current, checksum intact', async () => {
      const ids = await seed();
      const oldId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
      const version = await placeAndSave(ids, oldId);

      const before = {
        resolution: await resolvesInEditor(ids.ep, oldId),
        item: await one(`SELECT id, "values", deleted_at FROM timeline_items
          WHERE episode_id = :ep AND kind = 'overlay' AND deleted_at IS NULL`, { ep: ids.ep }),
        version: await one('SELECT id, snapshot_sha256, snapshot FROM edit_versions WHERE id = :id', { id: version.version_id }),
      };
      expect(before.resolution).toEqual({ manifest: 1, editorMentions: true });

      const second = await saveOverlay(ids, { variant: 'italic' });
      expect(second.retained.map((r) => r.asset_id)).toEqual([oldId]);

      // 1. Live and resolvable through the Editor's own resolution, not merely
      //    present as a row.
      expect(await resolvesInEditor(ids.ep, oldId)).toEqual({ manifest: 1, editorMentions: true });
      // 2. The original timeline item still names it, unchanged and live.
      const item = await one(`SELECT id, "values", deleted_at FROM timeline_items
        WHERE episode_id = :ep AND kind = 'overlay' AND deleted_at IS NULL`, { ep: ids.ep });
      expect(item).toEqual(before.item);
      expect(item.values.asset_id).toBe(oldId);
      // 3. No longer stamped as the current design.
      expect(String(await stampOf(ids.ep))).toBe(String(second.asset_id));
      expect(String(await stampOf(ids.ep))).not.toBe(String(oldId));
      // 4. The saved version is byte-identical, checksum included.
      expect(await one('SELECT id, snapshot_sha256, snapshot FROM edit_versions WHERE id = :id', { id: version.version_id }))
        .toEqual(before.version);
    });

    it('after a failed replacement: everything is exactly as it was, predecessor still current', async () => {
      const ids = await seed();
      const oldId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
      const version = await placeAndSave(ids, oldId);

      const before = {
        asset: await rowOf(oldId),
        resolution: await resolvesInEditor(ids.ep, oldId),
        item: await one(`SELECT id, "values", deleted_at FROM timeline_items
          WHERE episode_id = :ep AND kind = 'overlay' AND deleted_at IS NULL`, { ep: ids.ep }),
        version: await one('SELECT id, snapshot_sha256, snapshot FROM edit_versions WHERE id = :id', { id: version.version_id }),
        stamp: await stampOf(ids.ep),
        live: await liveIds(ids.ep),
      };

      const real = sequelize.query.bind(sequelize);
      jest.spyOn(sequelize, 'query').mockImplementation((sql, opts) => {
        if (typeof sql === 'string' && /UPDATE episodes SET title_overlay_asset_id/.test(sql)) {
          return Promise.reject(new Error('stamp failed'));
        }
        return real(sql, opts);
      });
      await expect(saveOverlay(ids, { variant: 'italic' })).rejects.toThrow('stamp failed');
      jest.restoreAllMocks();

      expect(await rowOf(oldId)).toEqual(before.asset);
      expect(await resolvesInEditor(ids.ep, oldId)).toEqual(before.resolution);
      expect(await one(`SELECT id, "values", deleted_at FROM timeline_items
        WHERE episode_id = :ep AND kind = 'overlay' AND deleted_at IS NULL`, { ep: ids.ep })).toEqual(before.item);
      expect(await one('SELECT id, snapshot_sha256, snapshot FROM edit_versions WHERE id = :id', { id: version.version_id }))
        .toEqual(before.version);
      expect(await stampOf(ids.ep)).toEqual(before.stamp);
      expect(await liveIds(ids.ep)).toEqual(before.live);
    });

    it('a retired predecessor stops resolving — which is what retention prevents', async () => {
      const ids = await seed();
      const oldId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
      // Nothing draws it, so the replacement retires it as before.
      await saveOverlay(ids, { variant: 'italic' });
      expect((await rowOf(oldId)).deleted_at).not.toBeNull();
      // And the manifest's rule no longer resolves it: this is the loss S1c
      // avoids for a predecessor an edit still draws.
      expect((await imageRowsFor(sequelize, { episodeId: ids.ep, ids: [oldId] })).length).toBe(0);
    });
  });
});
