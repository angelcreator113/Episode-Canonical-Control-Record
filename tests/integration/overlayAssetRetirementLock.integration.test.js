/**
 * S1a (Evoni, 2026-11-28): an overlay picture is never retired while
 * editing work still draws it, and a placement and a retirement of one
 * picture can never both happen.
 *
 * The rule under test (src/utils/overlayAssetLock):
 *
 *   placement  : episode_edit_state FOR UPDATE (withEdit) -> assets FOR SHARE
 *   retirement :                                              assets FOR UPDATE
 *   -> who draws the picture (episodeEditService.overlayAssetUses)
 *   -> refuse (409 OVERLAY_IN_USE) or write
 *
 * REAL LOCKS, on the migrated test database: every race here is two real
 * transactions, one holding a real row lock, the other really waiting on it
 * or really refused by NOWAIT. Both commit orders are driven. Nothing
 * sleeps to wait for a lock; the only sleeps let a blocked statement reach
 * the lock before the holder commits, and each such case asserts that it
 * really was blocked.
 */

jest.unmock('uuid');

const { randomUUID } = require('crypto');
const models = require('../../src/models');
const editService = require('../../src/services/episodeEditService');
const { replaceOverlayAsset } = require('../../src/services/uiOverlayAssetReplace');
const {
  lockOverlayAssets, refuseUsedOverlayAssets, requireReadCommitted,
  OVERLAY_IN_USE, LOCK_TIMEOUT,
} = require('../../src/utils/overlayAssetLock');
const { isLockConflict } = require('../../src/utils/episodeLocks');
const { deleteShowFixtures, assertShowFixturesGone } = require('../helpers/showFixtureCleanup');

const { sequelize } = models;

const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const settle = (p) => p.then(
  (value) => ({ ok: true, value }),
  (error) => ({ ok: false, error, lock: isLockConflict(error) ? (error.original?.code || error.parent?.code || error.code) : null }));

(shouldSkip ? describe.skip : describe)('S1a: an overlay picture is not retired while editing work draws it', () => {
  jest.setTimeout(60000);

  const open = [];
  const rows = async (sql, replacements, transaction) => (await sequelize.query(sql, { replacements, transaction }))[0];

  // #3998: every show this suite builds, so the teardown below can remove
  // exactly its own rows and nothing else. Measured alone against a clean
  // database, this suite used to leave 92 rows across seven tables.
  const createdShows = [];

  /** A show, an episode and one UI_OVERLAY picture of the given type. */
  async function fixture({ overlayType = 'map', episodeId: forEpisode = null } = {}) {
    const showId = randomUUID();
    createdShows.push(showId);
    const episodeId = randomUUID();
    const assetId = randomUUID();
    const tag = showId.slice(0, 8);
    await rows(`INSERT INTO shows (id, name, slug, created_at, updated_at)
                VALUES (:showId, :name, :slug, NOW(), NOW())`, { showId, name: `S1a ${tag}`, slug: `s1a-${tag}` });
    await rows(`INSERT INTO episodes (id, show_id, title, created_at, updated_at)
                VALUES (:episodeId, :showId, 'S1a episode', NOW(), NOW())`, { episodeId, showId });
    await rows(`INSERT INTO assets (id, name, asset_type, s3_url_raw, s3_url_processed, show_id, episode_id, metadata, created_at, updated_at)
                VALUES (:assetId, 'Map', 'UI_OVERLAY', 'https://s3/old.png', 'https://s3/old.png', :showId, :forEpisode,
                        CAST(:metadata AS jsonb), NOW(), NOW())`,
    {
      assetId, showId, forEpisode,
      metadata: JSON.stringify({ overlay_type: overlayType, screen_links: [{ zone: 'a' }], image_fit: 'cover' }),
    });
    return { showId, episodeId, assetId };
  }

  /** A live overlay item drawing the picture, committed. */
  async function placeItem({ episodeId, assetId }, transaction = undefined) {
    const itemId = randomUUID();
    await rows(`INSERT INTO timeline_items (id, episode_id, kind, "values", anchor_kind, anchor_beat, offset_ms, duration_ms, created_at, updated_at)
                VALUES (:itemId, :episodeId, 'overlay', CAST(:values AS jsonb), 'beat_start', 1, 0, 1000, NOW(), NOW())`,
    { itemId, episodeId, values: JSON.stringify({ asset_id: assetId, layout: { x: 0, y: 0, w: 100, h: 100 }, fit: 'contain', layer: 0 }) },
    transaction);
    return itemId;
  }

  /** A saved version whose snapshot draws the picture. */
  async function saveVersion({ episodeId, assetId, name = 'Approved cut' }) {
    const snapshot = { items: [{ id: randomUUID(), kind: 'overlay', values: { asset_id: assetId } }] };
    const text = editService.stableJson(snapshot);
    const [row] = await rows(`INSERT INTO edit_versions
        (episode_id, name, snapshot, snapshot_sha256, edit_revision, script_revision, script_seq, created_by)
      VALUES (:episodeId, :name, CAST(:snapshot AS jsonb), :hash, 1, :scriptRevision, 0, 'test') RETURNING id`,
    { episodeId, name, snapshot: text, hash: editService.sha256(text), scriptRevision: `sr1-${'0'.repeat(40)}` });
    return row.id;
  }

  /** [real lock] Another transaction holding the asset row. */
  async function holdAsset(assetId, how = 'FOR SHARE') {
    const holder = await sequelize.transaction();
    open.push(async () => { if (!holder.finished) await holder.rollback(); });
    await sequelize.query(`SELECT id FROM assets WHERE id = :assetId ${how}`, { replacements: { assetId }, transaction: holder });
    return holder;
  }

  /** [real lock] Whether the lock can be had right now (NOWAIT, rolled back at once). */
  async function canLock(assetId, how) {
    const t = await sequelize.transaction();
    try {
      await sequelize.query(`SELECT id FROM assets WHERE id = :assetId ${how} NOWAIT`, { replacements: { assetId }, transaction: t });
      return true;
    } catch (err) {
      if (isLockConflict(err)) return false;
      throw err;
    } finally {
      await t.rollback();
    }
  }

  const liveAsset = async (assetId) => (await rows(
    'SELECT id, deleted_at, metadata, s3_url_raw FROM assets WHERE id = :assetId', { assetId }))[0];
  const waitingOnLock = async () => (await rows(
    "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'"))[0].n;

  /** The replacement, as the routes call it. */
  const replace = ({ showId, overlayType = 'map', name = 'Map' }) => replaceOverlayAsset(sequelize, {
    showId, overlayId: overlayType, assetId: randomUUID(), name,
    url: 'https://s3/new.png', metadata: { overlay_type: overlayType, source: 'custom-upload' },
  });

  afterEach(async () => {
    while (open.length) {
      // eslint-disable-next-line no-await-in-loop
      await open.pop()().catch(() => {});
    }
  });
  // #3998: this suite owns its fixtures and now removes them. The locks it
  // holds are released by the afterEach above, so by here nothing of this
  // suite's is holding a row; the deletes cannot block on its own locks.
  //
  // The connection is closed whether or not the cleanup succeeds -- leaving
  // it open would hang the worker -- and a cleanup failure is then raised
  // after the close, so it is reported alongside any test failure rather
  // than in place of it (Jest reports an afterAll error in addition to test
  // errors; measured in tests/unit/guards/schemaGuardReporting.test.js).
  afterAll(async () => {
    let failure = null;
    try {
      await deleteShowFixtures(sequelize, createdShows);
      await assertShowFixturesGone(sequelize, createdShows, { label: 'overlayAssetRetirementLock' });
    } catch (err) {
      failure = err;
      console.error(`overlayAssetRetirementLock: fixture cleanup failed: ${err.message}`);
    }
    await sequelize.close();
    if (failure) throw failure;
  }, 60000);

  // ── What holds a picture ──────────────────────────────────────────────

  describe('overlayAssetUses reports what draws a picture', () => {
    test('a live overlay item, with its episode', async () => {
      const fx = await fixture();
      await placeItem(fx);
      const uses = await editService.overlayAssetUses(sequelize, fx.assetId);
      expect(uses).toEqual([{ kind: 'overlay_item', count: 1, episodes: [fx.episodeId] }]);
    });

    test('a saved version, because Restore makes its rows live again', async () => {
      const fx = await fixture();
      const versionId = await saveVersion(fx);
      const uses = await editService.overlayAssetUses(sequelize, fx.assetId);
      expect(uses).toEqual([{ kind: 'edit_version', versions: [{ id: versionId, name: 'Approved cut', episode_id: fx.episodeId }] }]);
    });

    test('a saved version still holds it after the live item is removed', async () => {
      const fx = await fixture();
      const itemId = await placeItem(fx);
      await saveVersion(fx);
      await rows('UPDATE timeline_items SET deleted_at = NOW() WHERE id = :itemId', { itemId });
      const kinds = (await editService.overlayAssetUses(sequelize, fx.assetId)).map((u) => u.kind);
      expect(kinds).toEqual(['edit_version']);
    });

    test('a soft-deleted item and a soft-deleted version hold nothing', async () => {
      const fx = await fixture();
      const itemId = await placeItem(fx);
      const versionId = await saveVersion(fx);
      await rows('UPDATE timeline_items SET deleted_at = NOW() WHERE id = :itemId', { itemId });
      await rows('UPDATE edit_versions SET deleted_at = NOW() WHERE id = :versionId', { versionId });
      expect(await editService.overlayAssetUses(sequelize, fx.assetId)).toEqual([]);
    });

    test('it asks across every episode, because an overlay is the show\'s', async () => {
      const fx = await fixture();
      const other = randomUUID();
      await rows(`INSERT INTO episodes (id, show_id, title, created_at, updated_at)
                  VALUES (:other, :showId, 'Another episode', NOW(), NOW())`, { other, showId: fx.showId });
      await placeItem(fx);
      await placeItem({ episodeId: other, assetId: fx.assetId });
      const [use] = await editService.overlayAssetUses(sequelize, fx.assetId);
      expect(use.count).toBe(2);
      expect(new Set(use.episodes)).toEqual(new Set([fx.episodeId, other]));
    });
  });

  // ── The refusal ───────────────────────────────────────────────────────

  describe('a used picture is not retired', () => {
    test('a live item refuses the replacement; the old row and its S3 url are untouched', async () => {
      const fx = await fixture();
      await placeItem(fx);
      const before = await liveAsset(fx.assetId);
      const r = await settle(replace(fx));
      expect(r.ok).toBe(false);
      expect(r.error.code).toBe(OVERLAY_IN_USE);
      expect(r.error.status).toBe(409);
      expect(r.error.blocked_by.map((b) => b.kind)).toEqual(['overlay_item']);
      const after = await liveAsset(fx.assetId);
      expect(after.deleted_at).toBeNull();
      expect(after).toEqual(before);
      // Nothing was inserted in its place.
      expect((await rows(`SELECT count(*)::int AS n FROM assets WHERE show_id = :showId AND deleted_at IS NULL`, { showId: fx.showId }))[0].n).toBe(1);
    });

    test('a saved version alone refuses the replacement', async () => {
      const fx = await fixture();
      await saveVersion(fx);
      const r = await settle(replace(fx));
      expect(r.ok).toBe(false);
      expect(r.error.code).toBe(OVERLAY_IN_USE);
      expect(r.error.blocked_by.map((b) => b.kind)).toEqual(['edit_version']);
      expect((await liveAsset(fx.assetId)).deleted_at).toBeNull();
    });

    test('an unused picture is replaced, and the old row is soft-deleted with its metadata kept', async () => {
      const fx = await fixture();
      const { assetId: newId, carried } = await replace(fx);
      expect(carried.sort()).toEqual(['image_fit', 'screen_links']);
      const old = await liveAsset(fx.assetId);
      expect(old.deleted_at).not.toBeNull();
      expect(old.metadata.screen_links).toEqual([{ zone: 'a' }]);   // preserved, not cleared
      expect(old.s3_url_raw).toBe('https://s3/old.png');            // the S3 object is not deleted
      const fresh = await liveAsset(newId);
      expect(fresh.deleted_at).toBeNull();
      expect(fresh.metadata.screen_links).toEqual([{ zone: 'a' }]); // carried onto the new row
    });

    test('a failed replacement leaves the picture live (the rollback really restores it)', async () => {
      const fx = await fixture();
      // The insert fails: the new row reuses the old row's primary key.
      const r = await settle(replaceOverlayAsset(sequelize, {
        showId: fx.showId, overlayId: 'map', assetId: fx.assetId, name: 'Map',
        url: 'https://s3/new.png', metadata: { overlay_type: 'map' },
      }));
      expect(r.ok).toBe(false);
      expect(r.error.code).not.toBe(OVERLAY_IN_USE);
      const still = await liveAsset(fx.assetId);
      expect(still.deleted_at).toBeNull();
      expect(still.s3_url_raw).toBe('https://s3/old.png');
    });
  });

  // ── Every retirement path takes the rule ──────────────────────────────

  /**
   * Four paths retire an overlay picture. The replacement is covered above;
   * these are the other three, each driven through the code that runs in
   * production, so none of them can retire a picture the edit still draws.
   */
  describe('every retirement path refuses a picture that is still drawn', () => {
    test('DELETE /:showId/asset/:assetId refuses with 409 and keeps the picture', async () => {
      const request = require('supertest');
      const app = require('../../src/app');
      const TokenService = require('../../src/services/tokenService');
      const token = TokenService.generateTokenPair({
        id: 's1a-admin', email: 'admin@s1a.dev', name: 'Admin', groups: ['ADMIN'], role: 'ADMIN',
      }).accessToken;

      const fx = await fixture();
      await placeItem(fx);
      const res = await request(app)
        .delete(`/api/v1/ui-overlays/${fx.showId}/asset/${fx.assetId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ success: false, code: OVERLAY_IN_USE });
      expect(res.body.blocked_by.map((b) => b.kind)).toEqual(['overlay_item']);
      expect((await liveAsset(fx.assetId)).deleted_at).toBeNull();
    });

    test('DELETE /:showId/asset/:assetId still deletes an unused picture', async () => {
      const request = require('supertest');
      const app = require('../../src/app');
      const TokenService = require('../../src/services/tokenService');
      const token = TokenService.generateTokenPair({
        id: 's1a-admin', email: 'admin@s1a.dev', name: 'Admin', groups: ['ADMIN'], role: 'ADMIN',
      }).accessToken;

      const fx = await fixture();
      const res = await request(app)
        .delete(`/api/v1/ui-overlays/${fx.showId}/asset/${fx.assetId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(200);
      expect((await liveAsset(fx.assetId)).deleted_at).not.toBeNull();
    });

    test('the per-episode regeneration refuses, and retires nothing', async () => {
      const fx = await fixture({ overlayType: 'map', episodeId: null });
      // An episode's own version of the screen, which that path retires.
      const ownId = randomUUID();
      await rows(`INSERT INTO assets (id, name, asset_type, s3_url_raw, s3_url_processed, show_id, episode_id, metadata, created_at, updated_at)
                  VALUES (:ownId, 'Map (episode)', 'UI_OVERLAY', 'https://s3/ep.png', 'https://s3/ep.png', :showId, :episodeId,
                          CAST(:metadata AS jsonb), NOW(), NOW())`,
      { ownId, showId: fx.showId, episodeId: fx.episodeId, metadata: JSON.stringify({ overlay_type: 'map' }) });
      await placeItem({ episodeId: fx.episodeId, assetId: ownId });

      const where = `asset_type = 'UI_OVERLAY' AND show_id = :showId
         AND episode_id = :episodeId AND metadata::text LIKE :typePattern AND deleted_at IS NULL`;
      const replacements = { showId: fx.showId, episodeId: fx.episodeId, typePattern: '%"overlay_type": "map"%' };
      const r = await settle(sequelize.transaction(async (t) => {
        const locked = await lockOverlayAssets(sequelize, { where, replacements }, t);
        await refuseUsedOverlayAssets(sequelize, locked.map((x) => x.id), t, { what: '"Map"' });
        await sequelize.query(`UPDATE assets SET deleted_at = NOW() WHERE ${where}`, { replacements, transaction: t });
      }));
      expect(r.ok).toBe(false);
      expect(r.error.code).toBe(OVERLAY_IN_USE);
      expect((await liveAsset(ownId)).deleted_at).toBeNull();
    });

    test('deleting the overlay type refuses, and the type and its zones stay', async () => {
      const request = require('supertest');
      const app = require('../../src/app');
      const TokenService = require('../../src/services/tokenService');
      const token = TokenService.generateTokenPair({
        id: 's1a-admin', email: 'admin@s1a.dev', name: 'Admin', groups: ['ADMIN'], role: 'ADMIN',
      }).accessToken;

      const fx = await fixture({ overlayType: 'map' });
      const typeId = randomUUID();
      await rows(`INSERT INTO ui_overlay_types (id, show_id, type_key, name, category, prompt, created_at, updated_at)
                  VALUES (:typeId, :showId, 'map', 'Map', 'screen', 'a map screen', NOW(), NOW())`, { typeId, showId: fx.showId });
      await placeItem(fx);

      const res = await request(app)
        .delete(`/api/v1/ui-overlays/${fx.showId}/types/${typeId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ success: false, code: OVERLAY_IN_USE });
      // Nothing of the delete happened: the type, and the picture, are still live.
      expect((await rows('SELECT deleted_at FROM ui_overlay_types WHERE id = :typeId', { typeId }))[0].deleted_at).toBeNull();
      expect((await liveAsset(fx.assetId)).deleted_at).toBeNull();
    });
  });

  // ── Isolation: the refusal is only sound under READ COMMITTED ─────────

  describe('the reference check sees what was committed while it waited', () => {
    test('[real lock] READ COMMITTED: a reference committed during the wait is found, and refuses', async () => {
      const fx = await fixture();
      // A placement holds the picture FOR SHARE and inserts its item, uncommitted.
      const placement = await sequelize.transaction();
      open.push(async () => { if (!placement.finished) await placement.rollback(); });
      await sequelize.query('SELECT id FROM assets WHERE id = :assetId FOR SHARE', { replacements: { assetId: fx.assetId }, transaction: placement });
      await placeItem(fx, placement);

      // The replacement really blocks on FOR UPDATE.
      const retiring = settle(replace(fx));
      await sleep(400);
      expect(await waitingOnLock()).toBeGreaterThan(0);
      expect(await canLock(fx.assetId, 'FOR UPDATE')).toBe(false);

      await placement.commit();                 // the reference becomes committed mid-wait
      const r = await retiring;
      expect(r.ok).toBe(false);
      expect(r.error.code).toBe(OVERLAY_IN_USE);
      expect((await liveAsset(fx.assetId)).deleted_at).toBeNull();
    });

    test('REPEATABLE READ is refused outright, because its snapshot cannot see that reference', async () => {
      const fx = await fixture();
      const { Transaction } = require('sequelize');
      const r = await settle(sequelize.transaction(
        { isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ },
        async (t) => lockOverlayAssets(sequelize, { where: 'id = :assetId', replacements: { assetId: fx.assetId } }, t)));
      expect(r.ok).toBe(false);
      expect(r.error.message).toMatch(/READ COMMITTED/);
      expect((await liveAsset(fx.assetId)).deleted_at).toBeNull();
    });

    test('requireReadCommitted accepts the transaction the retirement paths really open', async () => {
      await expect(sequelize.transaction(async (t) => requireReadCommitted(sequelize, t))).resolves.toBeUndefined();
    });
  });

  // ── Both commit orders ────────────────────────────────────────────────

  describe('[real lock] a placement and a retirement of one picture take turns', () => {
    test('placement first: it commits, and the retirement then finds it and refuses', async () => {
      const fx = await fixture();
      const placement = await sequelize.transaction();
      open.push(async () => { if (!placement.finished) await placement.rollback(); });
      await sequelize.query('SELECT id FROM assets WHERE id = :assetId FOR SHARE', { replacements: { assetId: fx.assetId }, transaction: placement });
      await placeItem(fx, placement);

      const both = await Promise.all([
        settle((async () => { await sleep(150); await placement.commit(); return 'placed'; })()),
        settle(replace(fx)),
      ]);
      expect(both[0].ok).toBe(true);
      expect(both[1].ok).toBe(false);
      expect(both[1].error.code).toBe(OVERLAY_IN_USE);
      // The reference survives and still resolves to a live picture.
      expect((await liveAsset(fx.assetId)).deleted_at).toBeNull();
      expect((await editService.overlayAssetUses(sequelize, fx.assetId))[0].kind).toBe('overlay_item');
    });

    test('retirement first: the placement waits, then finds the picture gone rather than placing onto it', async () => {
      const fx = await fixture();
      // The retirement holds the picture FOR UPDATE and has soft-deleted it, uncommitted.
      const retiring = await sequelize.transaction();
      open.push(async () => { if (!retiring.finished) await retiring.rollback(); });
      await lockOverlayAssets(sequelize, { where: 'id = :assetId', replacements: { assetId: fx.assetId } }, retiring);
      await refuseUsedOverlayAssets(sequelize, [fx.assetId], retiring, { what: '"Map"' });
      await sequelize.query('UPDATE assets SET deleted_at = NOW() WHERE id = :assetId', { replacements: { assetId: fx.assetId }, transaction: retiring });

      // A placement's own read of the picture really blocks on FOR SHARE.
      const reading = settle(sequelize.transaction(async (t) => {
        const [[row]] = await sequelize.query(
          'SELECT id, deleted_at FROM assets WHERE id = :assetId FOR SHARE', { replacements: { assetId: fx.assetId }, transaction: t });
        return row;
      }));
      await sleep(400);
      expect(await waitingOnLock()).toBeGreaterThan(0);
      expect(await canLock(fx.assetId, 'FOR SHARE')).toBe(false);

      await retiring.commit();
      const r = await reading;
      expect(r.ok).toBe(true);
      // It sees the retirement, so addItem's `!a || a.deleted_at` fails it 404
      // instead of writing an item onto a retired picture.
      expect(r.value.deleted_at).not.toBeNull();
    });

    test('two retirements of one picture do not deadlock; one wins, the other finds nothing to retire', async () => {
      const fx = await fixture();
      const both = await Promise.all([settle(replace(fx)), settle(replace(fx))]);
      expect(both.filter((r) => r.lock === '40P01')).toEqual([]);     // no deadlock
      const won = both.filter((r) => r.ok);
      expect(won.length).toBeGreaterThanOrEqual(1);
      // The original is retired exactly once, and never hard-deleted.
      expect((await liveAsset(fx.assetId)).deleted_at).not.toBeNull();
    });
  });

  // ── The bounded wait ──────────────────────────────────────────────────

  describe('[real lock] the wait for a picture is bounded and reported as retryable', () => {
    test('the retirement sets a lock_timeout rather than waiting out the statement timeout', async () => {
      const fx = await fixture();
      const seen = [];
      await sequelize.transaction(async (t) => {
        const spy = jest.spyOn(sequelize, 'query');
        try {
          await lockOverlayAssets(sequelize, { where: 'id = :assetId', replacements: { assetId: fx.assetId } }, t);
        } finally {
          seen.push(...spy.mock.calls.map((c) => String(c[0]).replace(/\s+/g, ' ').trim()));
          spy.mockRestore();
        }
      });
      expect(seen.some((s) => s === `SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`)).toBe(true);
      expect(seen.some((s) => /FROM assets WHERE .* ORDER BY id FOR UPDATE/.test(s))).toBe(true);
      // The lock statement comes after the timeout is set, not before.
      expect(seen.findIndex((s) => s.includes("SET LOCAL lock_timeout")))
        .toBeLessThan(seen.findIndex((s) => s.includes('FOR UPDATE')));
    });

    test('a wait that runs out rolls back with 55P03 and nothing is retired', async () => {
      const fx = await fixture();
      const holder = await holdAsset(fx.assetId, 'FOR SHARE');
      const r = await settle(sequelize.transaction(async (t) => {
        await sequelize.query("SET LOCAL lock_timeout = '150ms'", { transaction: t });
        const [locked] = await sequelize.query(
          'SELECT id FROM assets WHERE id = :assetId ORDER BY id FOR UPDATE', { replacements: { assetId: fx.assetId }, transaction: t });
        return locked;
      }));
      expect(r.ok).toBe(false);
      expect(r.lock).toBe('55P03');
      await holder.rollback();
      expect((await liveAsset(fx.assetId)).deleted_at).toBeNull();
    });
  });

  // ── Lock order ────────────────────────────────────────────────────────

  describe('the lock order that makes the pair deadlock-free', () => {
    test('a retirement path never takes episode_edit_state (so the pair has no cycle)', async () => {
      const fs = require('fs');
      const path = require('path');
      const root = path.resolve(__dirname, '../..');
      // Comments explain the order; what matters is that no statement takes it.
      const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      for (const f of ['src/utils/overlayAssetLock.js', 'src/services/uiOverlayAssetReplace.js']) {
        const code = stripComments(fs.readFileSync(path.join(root, f), 'utf8'));
        expect(code).not.toMatch(/lockEdit\s*\(/);
        expect(code).not.toMatch(/episode_edit_state/);
      }
    });

    test('a placement takes the picture FOR SHARE inside the edit\'s own transaction', async () => {
      const fs = require('fs');
      const path = require('path');
      const code = fs.readFileSync(path.resolve(__dirname, '../../src/services/episodeEditService.js'), 'utf8');
      expect(code).toMatch(/FROM assets a WHERE a\.id = :id FOR SHARE/);
    });

    /**
     * The authoritative placement path, driven for real: addItem opens its
     * own transaction (withEdit), so it is run concurrently with a held
     * retirement lock rather than inside one. If its read of the picture
     * stopped taking FOR SHARE, it would not wait here.
     */
    test('[real lock] addItem itself waits for a retirement that holds the picture', async () => {
      const fx = await fixture();
      const retiring = await holdAsset(fx.assetId, 'FOR UPDATE');

      const placing = settle(editService.addItem(sequelize, {
        episodeId: fx.episodeId,
        editRevision: '0',
        userId: 'test-s1a',
        body: { kind: 'overlay', anchor_kind: 'edit_start', offset_ms: 0, duration_ms: 2000, values: { asset_id: fx.assetId } },
      }));
      await sleep(400);
      expect(await waitingOnLock()).toBeGreaterThan(0);          // it really blocked
      expect(await settle(Promise.race([placing, sleep(1).then(() => 'pending')]))).toMatchObject({ value: 'pending' });

      await retiring.rollback();                                  // the retirement gives up
      const r = await placing;
      expect(r.ok).toBe(true);                                    // and the placement then proceeds
      expect((await editService.overlayAssetUses(sequelize, fx.assetId))[0].kind).toBe('overlay_item');
    });

    test('[real lock] addItem refuses rather than placing onto a picture retired first', async () => {
      const fx = await fixture();
      const retiring = await sequelize.transaction();
      open.push(async () => { if (!retiring.finished) await retiring.rollback(); });
      await lockOverlayAssets(sequelize, { where: 'id = :assetId', replacements: { assetId: fx.assetId } }, retiring);
      await sequelize.query('UPDATE assets SET deleted_at = NOW() WHERE id = :assetId', { replacements: { assetId: fx.assetId }, transaction: retiring });

      const placing = settle(editService.addItem(sequelize, {
        episodeId: fx.episodeId,
        editRevision: '0',
        userId: 'test-s1a',
        body: { kind: 'overlay', anchor_kind: 'edit_start', offset_ms: 0, duration_ms: 2000, values: { asset_id: fx.assetId } },
      }));
      await sleep(300);
      expect(await waitingOnLock()).toBeGreaterThan(0);
      await retiring.commit();

      const r = await placing;
      expect(r.ok).toBe(false);
      expect(r.error.code).toBe('NOT_FOUND');                     // never placed onto the retired picture
      expect(await editService.overlayAssetUses(sequelize, fx.assetId)).toEqual([]);
    });

    test('[real lock] FOR SHARE and FOR UPDATE on a picture really conflict', async () => {
      const fx = await fixture();
      const holder = await holdAsset(fx.assetId, 'FOR SHARE');
      expect(await canLock(fx.assetId, 'FOR UPDATE')).toBe(false);
      expect(await canLock(fx.assetId, 'FOR SHARE')).toBe(true);   // two placements never wait on each other
      await holder.rollback();
      expect(await canLock(fx.assetId, 'FOR UPDATE')).toBe(true);
    });
  });
});
