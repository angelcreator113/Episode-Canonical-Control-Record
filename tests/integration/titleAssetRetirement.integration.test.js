/**
 * S1c: an episode's title artwork is never retired while editing work still
 * draws it (Evoni, 2026-11-29).
 *
 * Through the real service functions — saveTitleOverlay, addTitleFlourish,
 * deleteTitleOverlay, designTitleCard, deleteTitleCard — against the test
 * database, with only the paid image call and the flourish download stubbed
 * and no S3 bucket, exactly as the existing title suites run them. A test that
 * re-implemented the lock/ask/write sequence inline would prove the rule and
 * not that these paths are wired to it; that was S1a's one surviving mutation
 * and it is not repeated here. The routes get their own small block at the
 * end: the app allows about 60 writes a minute from one address, which is far
 * fewer than these cases need.
 *
 * The two halves are deliberately asymmetric (Evoni, decisions 1, 2 and 5):
 *
 *   replacement  always permitted. A predecessor editing work still draws is
 *                KEPT — live, resolvable, un-stamped — and reported.
 *   deletion     all or nothing. If the lettering OR any flourish, current or
 *                superseded, is still drawn, the WHOLE deletion is refused and
 *                not one row is retired.
 */
jest.unmock('uuid');

const { Sequelize } = require('sequelize');
const request = require('supertest');
const crypto = require('crypto');
const axios = require('axios');
const app = require('../../src/app');
const TokenService = require('../../src/services/tokenService');
const models = require('../../src/models');
const imageGen = require('../../src/services/imageGenerationService');
const editService = require('../../src/services/episodeEditService');
const overlayService = require('../../src/services/episodeTitleOverlayService');
const cardService = require('../../src/services/episodeTitleCardService');
const titleLock = require('../../src/utils/episodeTitleAssetLock');
const migration = require('../../src/migrations/20261001200000-add-episode-title-overlay');

const { sequelize } = models;

const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const TEXT = 'UI.OVERLAY.EPISODE_TITLE_TEXT';
const FLOURISH = 'UI.OVERLAY.EPISODE_TITLE_FLOURISH';
const CARD = 'UI.OVERLAY.EPISODE_TITLE';
const uuid = () => crypto.randomUUID();
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const sel = (sql, replacements = {}) => sequelize.query(sql, { replacements, type: sequelize.QueryTypes.SELECT });
const one = async (sql, replacements = {}) => (await sel(sql, replacements))[0];

(shouldSkip ? describe.skip : describe)('S1c: the episode title artwork and editing work', () => {
  const shows = [];
  const savedEnv = {};
  let token;

  beforeAll(async () => {
    await migration.up(sequelize.getQueryInterface(), Sequelize);
    token = TokenService.generateTokenPair({
      id: 'test-user-s1c', email: 'test@s1c.dev', name: 'S1c', groups: ['USER', 'EDITOR'], role: 'USER',
    }).accessToken;
    for (const k of ['S3_PRIMARY_BUCKET', 'AWS_S3_BUCKET']) { savedEnv[k] = process.env[k]; delete process.env[k]; }
  });

  afterAll(async () => {
    for (const k of Object.keys(savedEnv)) { if (savedEnv[k] !== undefined) process.env[k] = savedEnv[k]; }
    for (const show of shows) {
      await run('DELETE FROM timeline_items WHERE episode_id IN (SELECT id FROM episodes WHERE show_id = :show)', { show });
      await run('DELETE FROM edit_versions WHERE episode_id IN (SELECT id FROM episodes WHERE show_id = :show)', { show });
      await run('UPDATE episodes SET title_overlay_asset_id = NULL, title_card_asset_id = NULL WHERE show_id = :show', { show });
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
    // The img.test urls are placeholders and must never be fetched.
    jest.spyOn(axios, 'get').mockResolvedValue({ data: ornamentPng() });
  });
  afterEach(() => jest.restoreAllMocks());

  function ornamentPng() {
    const { createCanvas } = require('canvas');
    const c = createCanvas(400, 225);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 400, 225);
    ctx.fillStyle = '#E8C766'; ctx.fillRect(20, 100, 360, 25);
    return c.toBuffer('image/png');
  }

  async function seed() {
    const ids = { show: uuid(), ep: uuid(), event: uuid() };
    shows.push(ids.show);
    await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:show, :name, :slug, NOW(), NOW())',
      { ...ids, name: `S1c ${ids.show.slice(0, 8)}`, slug: `s1c-${ids.show.slice(0, 8)}` });
    await run(`INSERT INTO episodes (id, show_id, title, episode_number, status, created_at, updated_at)
               VALUES (:ep, :show, 'Gala Night', 3, 'draft', NOW(), NOW())`, ids);
    await run(`INSERT INTO world_events (id, show_id, name, status, used_in_episode_id, prestige, theme, color_palette, created_at, updated_at)
               VALUES (:event, :show, 'Velvet Gala', 'used', :ep, 9, 'soft glam', CAST('["blush"]' AS jsonb), NOW(), NOW())`, ids);
    await cardService.approveTitle(models, ids.ep, { expectedTitle: 'Gala Night' });
    return ids;
  }

  // The real service functions.
  const saveOverlay = (ids, body = {}) => overlayService.saveTitleOverlay(models, ids.ep, body);
  const addFlourish = (ids) => overlayService.addTitleFlourish(models, ids.ep);
  const deleteOverlay = (ids) => overlayService.deleteTitleOverlay(models, ids.ep);
  const designCard = (ids) => cardService.designTitleCard(models, ids.ep);
  const deleteCard = (ids) => cardService.deleteTitleCard(models, ids.ep);

  /** What a refused call threw, in the shape the route turns into a response. */
  async function refusal(promise) {
    try { await promise; } catch (err) {
      return { status: err.status, code: err.code, blocked_by: err.blocked_by || [], message: err.message };
    }
    throw new Error('expected a refusal, but the call succeeded');
  }

  const live = (ids, role) => sel(
    'SELECT id FROM assets WHERE episode_id = :ep AND asset_role = :role AND deleted_at IS NULL ORDER BY created_at',
    { ep: ids.ep, role });
  const liveIds = async (ids, role) => (await live(ids, role)).map((r) => r.id);
  const rowOf = (id) => one('SELECT * FROM assets WHERE id = :id', { id });
  const stamps = (ids) => one(`SELECT title_overlay_asset_id AS text, title_card_asset_id AS card,
      title_overlay_style->'flourish'->>'asset_id' AS flourish FROM episodes WHERE id = :ep`, { ep: ids.ep });

  /** A live overlay item drawing the picture, as the editor leaves one. */
  async function placeItem(ids, assetId) {
    const itemId = uuid();
    await run(`INSERT INTO timeline_items (id, episode_id, kind, "values", anchor_kind, anchor_beat, offset_ms, duration_ms, created_at, updated_at)
               VALUES (:itemId, :ep, 'overlay', CAST(:values AS jsonb), 'beat_start', 1, 0, 1000, NOW(), NOW())`,
      { itemId, ep: ids.ep, values: JSON.stringify({ asset_id: assetId, layout: { x: 0, y: 0, w: 100, h: 100 }, fit: 'contain', layer: 0 }) });
    return itemId;
  }

  /** A saved version whose snapshot draws the picture. */
  async function saveVersion(ids, assetId, name = 'Approved cut') {
    const snapshot = { items: [{ id: uuid(), kind: 'overlay', values: { asset_id: assetId } }] };
    const text = editService.stableJson(snapshot);
    const [row] = await sel(`INSERT INTO edit_versions
        (episode_id, name, snapshot, snapshot_sha256, edit_revision, script_revision, script_seq, created_by)
      VALUES (:ep, :name, CAST(:snapshot AS jsonb), :hash, 1, :scriptRevision, 0, 'test') RETURNING id`,
    { ep: ids.ep, name, snapshot: text, hash: editService.sha256(text), scriptRevision: `sr1-${'0'.repeat(40)}` });
    return row.id;
  }

  /** The invariant: every stamp is NULL or names a live asset. */
  async function stampInvariant(ids) {
    const s = await stamps(ids);
    const out = {};
    for (const [k, id] of Object.entries(s)) {
      // eslint-disable-next-line no-await-in-loop
      out[k] = id === null ? 'null' : ((await rowOf(id))?.deleted_at === null ? 'live' : 'RETIRED <<<');
    }
    return out;
  }

  // ---------------------------------------------------------------- replacement

  describe('replacement keeps a predecessor that editing work still draws', () => {
    it('a restyle over a placed overlay keeps the old lettering live and says so', async () => {
      const ids = await seed();
      const oldId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
      await placeItem(ids, oldId);

      const second = await saveOverlay(ids, { variant: 'italic' });
      expect(second.asset_id).not.toBe(oldId);

      // Kept, live and resolvable -- not retired beneath the edit drawing it.
      expect((await rowOf(oldId)).deleted_at).toBeNull();
      expect((await liveIds(ids, TEXT)).sort()).toEqual([oldId, second.asset_id].sort());
      // The episode names only the new one, so "current" stays unambiguous.
      expect((await stamps(ids)).text).toBe(second.asset_id);
      // And the producer is told, by what it is and where it is used.
      expect(second.retained).toEqual([
        { asset_id: oldId, label: expect.stringContaining('still used in editing work') },
      ]);
      expect(second.retained[0].label).toContain('no longer this episode\'s current design');
      expect(await stampInvariant(ids)).toMatchObject({ text: 'live' });
    });

    it('a predecessor named only by a saved version is kept too', async () => {
      const ids = await seed();
      const oldId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
      await saveVersion(ids, oldId);

      const second = await saveOverlay(ids, { variant: 'engraved' });
      expect((await rowOf(oldId)).deleted_at).toBeNull();
      expect(second.retained.map((r) => r.asset_id)).toEqual([oldId]);
      expect(second.retained[0].label).toMatch(/saved version/i);
    });

    it('an unreferenced predecessor is retired as before, and nothing is reported', async () => {
      const ids = await seed();
      const oldId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;

      const second = await saveOverlay(ids, { variant: 'italic' });
      expect((await rowOf(oldId)).deleted_at).not.toBeNull();
      expect(await liveIds(ids, TEXT)).toEqual([second.asset_id]);
      expect(second.retained).toEqual([]);
    });

    it('ten replacements, three of them drawn: exactly one stamp, and every kept one resolvable', async () => {
      const ids = await seed();
      const drawn = [];
      let current = null;
      for (let i = 0; i < 10; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        current = (await saveOverlay(ids, { variant: i % 2 ? 'italic' : 'classic' })).asset_id;
        // eslint-disable-next-line no-await-in-loop
        if ([2, 5, 7].includes(i)) { await placeItem(ids, current); drawn.push(current); }
      }
      expect(new Set(await liveIds(ids, TEXT))).toEqual(new Set([...drawn, current]));
      expect((await stamps(ids)).text).toBe(current);
      for (const id of drawn) {
        // eslint-disable-next-line no-await-in-loop
        expect((await rowOf(id)).deleted_at).toBeNull();
      }
      expect(await stampInvariant(ids)).toMatchObject({ text: 'live' });
    });

    it('designing a new framed card keeps a drawn predecessor and stamps the new one', async () => {
      const ids = await seed();
      const firstCard = await designCard(ids);
      await placeItem(ids, firstCard.assetId);

      const second = await designCard(ids);
      expect((await rowOf(firstCard.assetId)).deleted_at).toBeNull();
      expect(second.retained.map((r) => r.asset_id)).toEqual([firstCard.assetId]);
      expect((await stamps(ids)).card).toBe(second.assetId);
      expect(await stampInvariant(ids)).toMatchObject({ card: 'live' });
    });
  });

  // ------------------------------------------------------------------ deletion

  describe('deleting the title overlay is all or nothing', () => {
    it('refuses the whole deletion when the lettering is drawn, retiring nothing', async () => {
      const ids = await seed();
      await saveOverlay(ids, { variant: 'classic' });
      const withFlourish = await addFlourish(ids);
      const flourishId = withFlourish.style.flourish.asset_id;
      const currentText = withFlourish.asset_id;
      await placeItem(ids, currentText);

      const before = await Promise.all([currentText, flourishId].map(rowOf));
      const res = await refusal(deleteOverlay(ids));
      expect(res.status).toBe(409);
      expect(res.code).toBe('OVERLAY_IN_USE');
      expect(res.blocked_by.map((b) => b.asset_id)).toContain(currentText);
      // Not one row retired, and the stamps untouched.
      expect(await Promise.all([currentText, flourishId].map(rowOf))).toEqual(before);
      expect(await stamps(ids)).toMatchObject({ text: currentText, flourish: flourishId });
    });

    it('refuses the whole deletion when only the FLOURISH is drawn — never the text alone', async () => {
      const ids = await seed();
      await saveOverlay(ids, { variant: 'classic' });
      const withFlourish = await addFlourish(ids);
      const flourishId = withFlourish.style.flourish.asset_id;
      const textId = withFlourish.asset_id;
      await placeItem(ids, flourishId);

      const res = await refusal(deleteOverlay(ids));
      expect(res.status).toBe(409);
      expect(res.blocked_by.map((b) => b.asset_id)).toContain(flourishId);
      // The lettering survives with it: half a title is worse than none.
      expect((await rowOf(textId)).deleted_at).toBeNull();
      expect((await rowOf(flourishId)).deleted_at).toBeNull();
      expect((await stamps(ids)).text).toBe(textId);
    });

    it('refuses when a SUPERSEDED flourish is drawn, not only the current one', async () => {
      const ids = await seed();
      await saveOverlay(ids, { variant: 'classic' });
      const firstFlourish = (await addFlourish(ids)).style.flourish.asset_id;
      await placeItem(ids, firstFlourish);
      const second = await addFlourish(ids);
      // The first is kept because it is drawn, so two live ornaments exist.
      expect((await rowOf(firstFlourish)).deleted_at).toBeNull();
      expect(second.style.flourish.asset_id).not.toBe(firstFlourish);
      expect((await liveIds(ids, FLOURISH)).length).toBe(2);

      const res = await refusal(deleteOverlay(ids));
      expect(res.status).toBe(409);
      expect(res.blocked_by.map((b) => b.asset_id)).toContain(firstFlourish);
      expect((await liveIds(ids, FLOURISH)).length).toBe(2);
      expect((await liveIds(ids, TEXT)).length).toBeGreaterThanOrEqual(1);
    });

    it('refuses when a HISTORICAL lettering asset is drawn, though it is not the current design', async () => {
      const ids = await seed();
      const oldId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
      await placeItem(ids, oldId);
      const currentId = (await saveOverlay(ids, { variant: 'italic' })).asset_id;
      expect((await stamps(ids)).text).toBe(currentId);

      const res = await refusal(deleteOverlay(ids));
      expect(res.status).toBe(409);
      expect(res.blocked_by.map((b) => b.asset_id)).toEqual([oldId]);
      expect((await rowOf(currentId)).deleted_at).toBeNull();
      expect((await rowOf(oldId)).deleted_at).toBeNull();
    });

    it('refuses on a saved-version-only reference', async () => {
      const ids = await seed();
      const textId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
      await saveVersion(ids, textId, 'Locked cut');

      const res = await refusal(deleteOverlay(ids));
      expect(res.status).toBe(409);
      expect(res.message).toMatch(/saved version/i);
      expect((await rowOf(textId)).deleted_at).toBeNull();
    });

    it('deletes everything when nothing draws it, as before', async () => {
      const ids = await seed();
      await saveOverlay(ids, { variant: 'classic' });
      await addFlourish(ids);
      const res = await deleteOverlay(ids);
      expect(res.deleted).toBeGreaterThanOrEqual(2);
      expect(await live(ids, TEXT)).toEqual([]);
      expect(await live(ids, FLOURISH)).toEqual([]);
      expect(await stampInvariant(ids)).toEqual({ text: 'null', card: 'null', flourish: 'null' });
    });

    it('touches nothing of the episode that is not title artwork', async () => {
      const ids = await seed();
      // An ordinary asset of the same episode: not a title role, so no title
      // path may reach it. Without this case, a retirement widened past the
      // title roles -- ids taken from an unlocked read of the whole episode,
      // say -- would pass every other test in this file.
      const unrelated = uuid();
      await run(`INSERT INTO assets (id, name, asset_type, asset_role, asset_group, asset_scope, category,
                   show_id, episode_id, approval_status, s3_url_raw, s3_url_processed, metadata, created_at, updated_at)
                 VALUES (:id, 'A frame of the episode', 'EPISODE_FRAME', 'CHAR.HOST.LALA', 'EPISODE', 'EPISODE',
                   'overlay', :show, :ep, 'approved', :url, :url, '{}'::jsonb, NOW(), NOW())`,
      { id: unrelated, show: ids.show, ep: ids.ep, url: 'https://x.test/frame.png' });

      await saveOverlay(ids, { variant: 'classic' });
      await saveOverlay(ids, { variant: 'italic' });     // a replacement
      expect((await rowOf(unrelated)).deleted_at).toBeNull();

      await deleteOverlay(ids);                           // and a deletion
      expect((await rowOf(unrelated)).deleted_at).toBeNull();

      const card = await designCard(ids);
      await deleteCard(ids);
      expect((await rowOf(unrelated)).deleted_at).toBeNull();
      expect((await rowOf(card.assetId)).deleted_at).not.toBeNull();
    });

    it('the framed card refuses while drawn, and deletes when it is not', async () => {
      const ids = await seed();
      const card = await designCard(ids);
      const item = await placeItem(ids, card.assetId);

      const refused = await refusal(deleteCard(ids));
      expect(refused.status).toBe(409);
      expect((await rowOf(card.assetId)).deleted_at).toBeNull();
      expect((await stamps(ids)).card).toBe(card.assetId);

      await run('UPDATE timeline_items SET deleted_at = NOW() WHERE id = :item', { item });
      await deleteCard(ids);
      expect((await rowOf(card.assetId)).deleted_at).not.toBeNull();
      expect((await stamps(ids)).card).toBeNull();
    });
  });

  // ----------------------------------------------------------------- ownership

  describe('ownership: no episode loses another episode\'s artwork', () => {
    it('a drifted title_card_asset_id does not make this episode\'s delete retire it', async () => {
      const mine = await seed();
      const theirs = await seed();
      const theirCard = (await designCard(theirs)).assetId;
      // The drift: nothing stops it, because the column has no foreign key.
      await run('UPDATE episodes SET title_card_asset_id = :card WHERE id = :ep', { card: theirCard, ep: mine.ep });

      await deleteCard(mine);
      // The other episode's card is untouched, and still its own current design.
      expect((await rowOf(theirCard)).deleted_at).toBeNull();
      expect((await stamps(theirs)).card).toBe(theirCard);
      expect((await stamps(mine)).card).toBeNull();
    });

    it('a title asset of another show is inspected, never retired, and reported', async () => {
      const ids = await seed();
      const other = await seed();
      const firstId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
      // Drifted data: this episode's row, another show's show_id.
      await run('UPDATE assets SET show_id = :otherShow WHERE id = :id', { otherShow: other.show, id: firstId });

      const second = await saveOverlay(ids, { variant: 'italic' });
      expect((await rowOf(firstId)).deleted_at).toBeNull();
      expect(second.not_retired).toEqual([{ asset_id: firstId, reason: 'different_show' }]);
    });
  });

  // ------------------------------------------------- rollback and the isolation

  describe('a failure leaves the previous current design exactly as it was', () => {
    it('a failure at the stamp rolls back the new row and the retirement', async () => {
      const ids = await seed();
      const oldId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
      const before = await rowOf(oldId);

      const real = sequelize.query.bind(sequelize);
      jest.spyOn(sequelize, 'query').mockImplementation((sql, opts) => {
        if (typeof sql === 'string' && /UPDATE episodes SET title_overlay_asset_id/.test(sql)) {
          return Promise.reject(new Error('stamp failed'));
        }
        return real(sql, opts);
      });
      await expect(saveOverlay(ids, { variant: 'italic' })).rejects.toThrow('stamp failed');
      jest.restoreAllMocks();

      // The predecessor is still live and still current; no new row survived.
      expect(await rowOf(oldId)).toEqual(before);
      expect(await liveIds(ids, TEXT)).toEqual([oldId]);
      expect((await stamps(ids)).text).toBe(oldId);
    });

    it('the lock refuses outright under REPEATABLE READ, where the check would be blind', async () => {
      const ids = await seed();
      const t = await sequelize.transaction({ isolationLevel: 'REPEATABLE READ' });
      await expect(titleLock.lockTitleAssets(sequelize, { episodeId: ids.ep, roles: [TEXT] }, t))
        .rejects.toThrow(/READ COMMITTED/);
      await t.rollback();
    });
  });

  // ------------------------------------------------------ flourish atomicity

  describe('the flourish and the lettering that draws it cannot exist apart', () => {
    it('a failed redraw leaves NO flourish row behind', async () => {
      const ids = await seed();
      await saveOverlay(ids, { variant: 'classic' });
      const before = (await liveIds(ids, FLOURISH)).length;

      const real = sequelize.query.bind(sequelize);
      jest.spyOn(sequelize, 'query').mockImplementation((sql, opts) => {
        if (typeof sql === 'string' && /UPDATE episodes SET title_overlay_asset_id/.test(sql)) {
          return Promise.reject(new Error('stamp failed'));
        }
        return real(sql, opts);
      });
      await expect(addFlourish(ids)).rejects.toThrow('stamp failed');
      jest.restoreAllMocks();

      // The ornament was generated and uploaded, but no row was left for it.
      expect((await liveIds(ids, FLOURISH)).length).toBe(before);
      expect((await stamps(ids)).flourish).toBeNull();
      expect(await stampInvariant(ids)).toMatchObject({ text: 'live', flourish: 'null' });
    });

    it('a successful flourish is one live ornament, named by the episode', async () => {
      const ids = await seed();
      await saveOverlay(ids, { variant: 'classic' });
      const res = await addFlourish(ids);
      const flourishId = res.style.flourish.asset_id;
      expect(await liveIds(ids, FLOURISH)).toEqual([flourishId]);
      expect((await stamps(ids)).flourish).toBe(flourishId);
      expect(await stampInvariant(ids)).toMatchObject({ text: 'live', flourish: 'live' });
    });

    it('a second flourish retires the first when nothing draws it', async () => {
      const ids = await seed();
      await saveOverlay(ids, { variant: 'classic' });
      const firstId = (await addFlourish(ids)).style.flourish.asset_id;
      const secondId = (await addFlourish(ids)).style.flourish.asset_id;
      expect(secondId).not.toBe(firstId);
      expect((await rowOf(firstId)).deleted_at).not.toBeNull();
      expect(await liveIds(ids, FLOURISH)).toEqual([secondId]);
      expect((await stamps(ids)).flourish).toBe(secondId);
    });

    it('a restyle carries the flourish over and does not retire it', async () => {
      const ids = await seed();
      await saveOverlay(ids, { variant: 'classic' });
      const flourishId = (await addFlourish(ids)).style.flourish.asset_id;
      const restyled = await saveOverlay(ids, { variant: 'engraved' });
      expect(restyled.style.flourish.asset_id).toBe(flourishId);
      expect((await rowOf(flourishId)).deleted_at).toBeNull();
      expect((await stamps(ids)).flourish).toBe(flourishId);
    });
  });

  // -------------------------------------------------------------- the messages

  it('a refusal and a retention name no asset name or url, and claim no approval', async () => {
    const ids = await seed();
    const oldId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
    await placeItem(ids, oldId);
    const kept = await saveOverlay(ids, { variant: 'italic' });
    const refused = await refusal(deleteOverlay(ids));
    for (const payload of [kept.retained, refused.blocked_by, refused.message]) {
      const text = JSON.stringify(payload);
      expect(text).not.toContain('s3.amazonaws.com');
      expect(text).not.toContain('data:image');
      expect(text).not.toContain('— Title Overlay');
    }
    // Neither claims the artwork was approved at a revision: it says "used".
    expect(refused.message).not.toMatch(/approved at/i);
    expect(kept.retained[0].label).toMatch(/still used/);
  });

  // ------------------------------------------------------------- through a route

  describe('the routes carry it, with the 409 and its blocked_by intact', () => {
    const auth = (r) => r.set('Authorization', `Bearer ${token}`);

    it('DELETE /title-overlay answers 409 OVERLAY_IN_USE with blocked_by, and retires nothing', async () => {
      const ids = await seed();
      const textId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
      await placeItem(ids, textId);

      const res = await auth(request(app).delete(`/api/v1/episodes/${ids.ep}/title-overlay`));
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ success: false, code: 'OVERLAY_IN_USE' });
      expect(res.body.blocked_by.map((b) => b.asset_id)).toEqual([textId]);
      expect((await rowOf(textId)).deleted_at).toBeNull();
    });

    it('POST /title-overlay reports what it kept', async () => {
      const ids = await seed();
      const oldId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
      await placeItem(ids, oldId);

      const res = await auth(request(app).post(`/api/v1/episodes/${ids.ep}/title-overlay`)).send({ variant: 'italic' });
      expect(res.status).toBe(200);
      expect(res.body.data.retained.map((r) => r.asset_id)).toEqual([oldId]);
    });

    it('DELETE /title-card answers 409 while the card is drawn', async () => {
      const ids = await seed();
      const card = await designCard(ids);
      await placeItem(ids, card.assetId);

      const res = await auth(request(app).delete(`/api/v1/episodes/${ids.ep}/title-card`));
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('OVERLAY_IN_USE');
      expect((await rowOf(card.assetId)).deleted_at).toBeNull();
      expect((await liveIds(ids, CARD))).toEqual([card.assetId]);
    });
  });
});
