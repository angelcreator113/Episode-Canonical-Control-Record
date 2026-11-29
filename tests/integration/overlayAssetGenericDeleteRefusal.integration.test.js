/**
 * An overlay picture is removed where it is made, never through the generic
 * asset API (G1, Evoni 2026-11-29).
 *
 * S1a made all four overlay retirement paths ask who is drawing a picture
 * before retiring it. `DELETE /api/v1/assets/:id` and
 * `POST /api/v1/assets/bulk/delete` went around that rule entirely: both
 * reach `AssetService.bulkDeleteAssets`, which calls `Asset.destroy()`, and
 * `src/models/Asset.js` is `paranoid: true` with `deletedAt: 'deleted_at'` —
 * so it retires the row exactly as the SQL paths do, with no coordination and
 * no error.
 *
 * Against real Postgres, through the app's routes. Ordinary assets delete as
 * before. The classification is read from the `assets` row, so a request that
 * spells an id another way or claims another type in its body is refused the
 * same.
 */
jest.unmock('uuid');

const request = require('supertest');
const crypto = require('crypto');
const app = require('../../src/app');
const TokenService = require('../../src/services/tokenService');
const models = require('../../src/models');
const AssetService = require('../../src/services/AssetService');
const { MANAGED_CODE, MANAGED_MESSAGE, UiOverlayManagedError } = require('../../src/utils/uiOverlayAssetProtection');

const { sequelize } = models;

const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const uuid = () => crypto.randomUUID();
const q = (sql, replacements = {}) => sequelize.query(sql, { replacements, type: sequelize.QueryTypes.SELECT });
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });

(shouldSkip ? describe.skip : describe)('the generic asset API and an overlay picture', () => {
  const show = uuid();
  const tokens = {};
  const as = (who, req) => req.set('Authorization', `Bearer ${tokens[who]}`);
  const MANAGED = { success: false, error: MANAGED_MESSAGE, code: MANAGED_CODE };
  const SPELLINGS = {
    'upper case': (id) => id.toUpperCase(),
    'no hyphens': (id) => id.replace(/-/g, ''),
    'in braces': (id) => `{${id}}`,
    'groups of four': (id) => id.replace(/-/g, '').match(/.{4}/g).join('-'),
  };

  // Every kind of overlay picture, by the classification the code already
  // uses: asset_type UI_OVERLAY / DOCUMENT_OVERLAY, or asset_role under
  // UI.OVERLAY.* / UI.ICON.*. Two of these are deliberately NOT UI_OVERLAY,
  // so the role arm of the rule is exercised and not just the type arm.
  const OVERLAYS = {
    'a show overlay': { id: uuid(), type: 'UI_OVERLAY', role: 'UI.OVERLAY.NOTIFICATION' },
    'an episode title overlay': { id: uuid(), type: 'UI_OVERLAY', role: 'UI.OVERLAY.EPISODE_TITLE_TEXT' },
    'a title flourish': { id: uuid(), type: 'UI_OVERLAY', role: 'UI.OVERLAY.EPISODE_TITLE_FLOURISH' },
    'a framed title card': { id: uuid(), type: 'UI_OVERLAY', role: 'UI.OVERLAY.EPISODE_TITLE' },
    'a phone icon': { id: uuid(), type: 'UI_OVERLAY', role: 'UI.ICON.CLOSET' },
    'an invitation letter (role only)': { id: uuid(), type: 'INVITATION_LETTER', role: 'UI.OVERLAY.INVITATION' },
    'an event document overlay (type only)': { id: uuid(), type: 'DOCUMENT_OVERLAY', role: 'DOC.PANEL.ONE' },
  };
  const ordinary = uuid();
  const ordinary2 = uuid();
  const ordinaryBulk = uuid();

  // An episode with a current title design and three that are no longer it:
  // one still drawn by a live Editor item, one named only by a saved version,
  // one already retired. The rule must answer all four the same way, because
  // none of its conditions is "is this the current design".
  const episode = uuid();
  const current = uuid();
  const historicalLive = uuid();
  const historicalVersion = uuid();
  const alreadyRetired = uuid();
  const liveItem = uuid();

  const rowOf = async (id) => (await q('SELECT * FROM assets WHERE id = :id', { id }))[0];
  const insertAsset = (id, type, role, name, forEpisode = null) => run(
    `INSERT INTO assets (id, name, asset_type, asset_role, asset_group, asset_scope, category, show_id, episode_id,
       approval_status, s3_url_raw, s3_url_processed, metadata, created_at, updated_at)
     VALUES (:id, :name, :type, :role, 'EPISODE', 'SHOW', 'overlay', :show, :forEpisode, 'approved', :url, :url, '{}'::jsonb, NOW(), NOW())`,
    { id, name, type, role, show, forEpisode, url: `https://x.s3.amazonaws.com/${id}.png` }
  );

  beforeAll(async () => {
    tokens.editor = TokenService.generateTokenPair({
      id: 'test-editor-g1', email: 'g1@guards.dev', name: 'g1', groups: ['USER', 'EDITOR'], role: 'USER',
    }).accessToken;
    await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:show, :name, :slug, NOW(), NOW())',
      { show, name: `G1 ${show.slice(0, 8)}`, slug: `g1-${show.slice(0, 8)}` });
    for (const [label, o] of Object.entries(OVERLAYS)) {
      await insertAsset(o.id, o.type, o.role, `G1 ${label} ${show.slice(0, 8)}`);
    }
    await insertAsset(ordinary, 'PROMO_LALA', 'CHAR.HOST.LALA', `G1 ordinary ${show.slice(0, 8)}`);
    await insertAsset(ordinary2, 'EPISODE_FRAME', 'CHAR.HOST.LALA', `G1 ordinary two ${show.slice(0, 8)}`);
    await insertAsset(ordinaryBulk, 'EPISODE_FRAME', 'CHAR.HOST.LALA', `G1 ordinary bulk ${show.slice(0, 8)}`);

    // The episode, its current title design and three superseded ones.
    await run('INSERT INTO episodes (id, title, show_id, created_at, updated_at) VALUES (:episode, :title, :show, NOW(), NOW())',
      { episode, title: `G1 episode ${show.slice(0, 8)}`, show });
    const TEXT = 'UI.OVERLAY.EPISODE_TITLE_TEXT';
    await insertAsset(current, 'UI_OVERLAY', TEXT, `G1 current title ${show.slice(0, 8)}`, episode);
    await insertAsset(historicalLive, 'UI_OVERLAY', TEXT, `G1 historical live ${show.slice(0, 8)}`, episode);
    await insertAsset(historicalVersion, 'UI_OVERLAY', TEXT, `G1 historical version ${show.slice(0, 8)}`, episode);
    await insertAsset(alreadyRetired, 'UI_OVERLAY', TEXT, `G1 already retired ${show.slice(0, 8)}`, episode);
    await run('UPDATE episodes SET title_overlay_asset_id = :current WHERE id = :episode', { current, episode });
    await run('UPDATE assets SET deleted_at = NOW() WHERE id = :id', { id: alreadyRetired });
    // A live Editor item still draws the first superseded one.
    await run(
      `INSERT INTO timeline_items (id, episode_id, kind, anchor_kind, anchor_beat, "values", created_at, updated_at)
       VALUES (:liveItem, :episode, 'overlay', 'beat_start', 1, CAST(:values AS jsonb), NOW(), NOW())`,
      { liveItem, episode, values: JSON.stringify({ asset_id: historicalLive }) }
    );
    // A saved version names the second, with no live item of its own.
    await run(
      `INSERT INTO edit_versions (episode_id, name, snapshot, snapshot_sha256, edit_revision, script_revision, script_seq, created_by, created_at, updated_at)
       VALUES (:episode, 'G1 saved version', CAST(:snapshot AS jsonb), :hash, 1, :scriptRevision, 1, :user, NOW(), NOW())`,
      {
        episode,
        snapshot: JSON.stringify({ items: [{ kind: 'overlay', values: { asset_id: historicalVersion } }] }),
        hash: 'a'.repeat(64),
        scriptRevision: `sr1-${'b'.repeat(40)}`,
        user: uuid(),
      }
    );
  });

  afterAll(async () => {
    await run('DELETE FROM timeline_items WHERE episode_id = :episode', { episode }).catch((e) => console.error('cleanup items:', e.message));
    await run('DELETE FROM edit_versions WHERE episode_id = :episode', { episode }).catch((e) => console.error('cleanup versions:', e.message));
    await run('UPDATE episodes SET title_overlay_asset_id = NULL WHERE id = :episode', { episode }).catch((e) => console.error('cleanup stamp:', e.message));
    await run('DELETE FROM assets WHERE show_id = :show', { show }).catch((e) => console.error('cleanup assets:', e.message));
    await run('DELETE FROM episodes WHERE id = :episode', { episode }).catch((e) => console.error('cleanup episodes:', e.message));
    await run('DELETE FROM shows WHERE id = :show', { show }).catch((e) => console.error('cleanup shows:', e.message));
  });

  describe('one overlay picture, by id', () => {
    it.each(Object.entries(OVERLAYS))('DELETE /assets/:id refuses %s and leaves its row as it was', async (_label, o) => {
      const before = await rowOf(o.id);
      const res = await as('editor', request(app).delete(`/api/v1/assets/${o.id}`));
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject(MANAGED);
      // The refusal says where it is removed instead, and names no asset.
      expect(res.body.blocked_by).toEqual([{ asset_id: o.id, workflow: expect.any(String) }]);
      expect(JSON.stringify(res.body)).not.toContain('s3.amazonaws.com');
      expect(await rowOf(o.id)).toEqual(before);
    });

    it('someone not signed in is answered by the sign-in check, as before', async () => {
      const res = await request(app).delete(`/api/v1/assets/${OVERLAYS['a show overlay'].id}`);
      expect(res.status).toBe(401);
    });
  });

  describe('several at once', () => {
    it('a list of overlay pictures refuses the whole request', async () => {
      const ids = Object.values(OVERLAYS).map((o) => o.id);
      const before = await Promise.all(ids.map(rowOf));
      const res = await as('editor', request(app).post('/api/v1/assets/bulk/delete').send({ assetIds: ids }));
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject(MANAGED);
      expect(await Promise.all(ids.map(rowOf))).toEqual(before);
    });

    it('one overlay picture among ordinary assets deletes NOTHING — no partial success', async () => {
      const overlay = OVERLAYS['a title flourish'].id;
      const ids = [ordinary, overlay, ordinary2];
      const before = await Promise.all(ids.map(rowOf));
      const res = await as('editor', request(app).post('/api/v1/assets/bulk/delete').send({ assetIds: ids }));
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject(MANAGED);
      // The ordinary ones are untouched: the refusal came before the first delete.
      expect(await Promise.all(ids.map(rowOf))).toEqual(before);
      for (const id of [ordinary, ordinary2]) expect((await rowOf(id)).deleted_at).toBeNull();
    });
  });

  describe('a request that tries to get around the rule', () => {
    it.each(Object.keys(SPELLINGS))('its id written another way (%s) is refused the same', async (how) => {
      const o = OVERLAYS['an episode title overlay'];
      const before = await rowOf(o.id);
      const spelled = SPELLINGS[how](o.id);
      const single = await as('editor', request(app).delete(`/api/v1/assets/${spelled}`));
      const bulk = await as('editor', request(app).post('/api/v1/assets/bulk/delete').send({ assetIds: [spelled] }));
      // Refused by the rule, or before it by the address's own uuid check: never done.
      expect([400, 409]).toContain(single.status);
      expect([400, 409]).toContain(bulk.status);
      expect(await rowOf(o.id)).toEqual(before);
    });

    it('a body claiming the asset is an ordinary type or role changes nothing', async () => {
      const o = OVERLAYS['a framed title card'];
      const before = await rowOf(o.id);
      const single = await as('editor', request(app).delete(`/api/v1/assets/${o.id}`)
        .send({ asset_type: 'PROMO_LALA', asset_role: null, assetType: 'EPISODE_FRAME' }));
      expect(single.status).toBe(409);
      expect(single.body).toMatchObject(MANAGED);
      const bulk = await as('editor', request(app).post('/api/v1/assets/bulk/delete')
        .send({ assetIds: [o.id], asset_type: 'PROMO_LALA', assetType: 'EPISODE_FRAME' }));
      // The bulk route takes a list of ids and nothing else, so an extra field
      // is refused by its own validation (400) or by the rule (409).
      expect([400, 409]).toContain(bulk.status);
      expect(await rowOf(o.id)).toEqual(before);
    });
  });

  describe('ordinary assets are deleted exactly as before', () => {
    it('DELETE /assets/:id still deletes one', async () => {
      const res = await as('editor', request(app).delete(`/api/v1/assets/${ordinary}`));
      expect(res.status).toBe(200);
      expect((await rowOf(ordinary)).deleted_at).not.toBeNull();
    });

    it('POST /assets/bulk/delete still deletes a list of them', async () => {
      const res = await as('editor', request(app).post('/api/v1/assets/bulk/delete').send({ assetIds: [ordinaryBulk] }));
      expect(res.status).toBe(200);
      expect((await rowOf(ordinaryBulk)).deleted_at).not.toBeNull();
    });
  });

  describe('a historical overlay picture is protected exactly as the current one', () => {
    const countItems = async () => (await q(
      `SELECT count(*)::int AS n FROM timeline_items WHERE id = :liveItem AND deleted_at IS NULL`, { liveItem }))[0].n;
    const countVersions = async () => (await q(
      `SELECT count(*)::int AS n FROM edit_versions WHERE episode_id = :episode AND deleted_at IS NULL`, { episode }))[0].n;

    it('the episode\'s current title design is refused', async () => {
      const before = await rowOf(current);
      const res = await as('editor', request(app).delete(`/api/v1/assets/${current}`));
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject(MANAGED);
      expect(await rowOf(current)).toEqual(before);
    });

    it('one superseded but still drawn by a live Editor item is refused, and the item survives', async () => {
      expect(await countItems()).toBe(1);
      const before = await rowOf(historicalLive);
      // It is not the episode's current design.
      const stamp = (await q('SELECT title_overlay_asset_id AS id FROM episodes WHERE id = :episode', { episode }))[0].id;
      expect(String(stamp)).not.toBe(historicalLive);
      const res = await as('editor', request(app).delete(`/api/v1/assets/${historicalLive}`));
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject(MANAGED);
      expect(await rowOf(historicalLive)).toEqual(before);
      expect(await countItems()).toBe(1);
    });

    it('one named only by a saved version is refused, and the version survives', async () => {
      expect(await countVersions()).toBe(1);
      const before = await rowOf(historicalVersion);
      const res = await as('editor', request(app).delete(`/api/v1/assets/${historicalVersion}`));
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject(MANAGED);
      expect(await rowOf(historicalVersion)).toEqual(before);
      expect(await countVersions()).toBe(1);
    });

    it('one already retired is still refused, and its row is not touched further', async () => {
      const before = await rowOf(alreadyRetired);
      expect(before.deleted_at).not.toBeNull();
      const res = await as('editor', request(app).delete(`/api/v1/assets/${alreadyRetired}`));
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject(MANAGED);
      // Not hard-deleted, and not re-stamped with a new deleted_at.
      expect(await rowOf(alreadyRetired)).toEqual(before);
    });

    it('a bulk list mixing current, historical, retired and ordinary deletes nothing', async () => {
      const ids = [ordinary2, current, historicalLive, historicalVersion, alreadyRetired];
      const before = await Promise.all(ids.map(rowOf));
      const res = await as('editor', request(app).post('/api/v1/assets/bulk/delete').send({ assetIds: ids }));
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject(MANAGED);
      // Every protected id is named, and the ordinary one is untouched.
      expect(res.body.blocked_by.map((b) => b.asset_id).sort())
        .toEqual([current, historicalLive, historicalVersion, alreadyRetired].sort());
      expect(await Promise.all(ids.map(rowOf))).toEqual(before);
      expect((await rowOf(ordinary2)).deleted_at).toBeNull();
      expect(await countItems()).toBe(1);
      expect(await countVersions()).toBe(1);
    });
  });

  describe('the service refuses too, for a caller that never passes a route', () => {
    it('bulkDeleteAssets throws before its first delete and leaves every row alone', async () => {
      const overlay = OVERLAYS['a phone icon'].id;
      const before = [await rowOf(overlay), await rowOf(ordinary2)];
      await expect(AssetService.bulkDeleteAssets([ordinary2, overlay])).rejects.toThrow(UiOverlayManagedError);
      expect([await rowOf(overlay), await rowOf(ordinary2)]).toEqual(before);
      expect((await rowOf(ordinary2)).deleted_at).toBeNull();
    });
  });
});
