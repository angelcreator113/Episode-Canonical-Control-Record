/**
 * Plan B1 (Evoni, 2026-12-01): the show's stats panel master is not retired
 * while it holds the designation. Against the test database, through the
 * real routes.
 *
 * The hole #3983 recorded: `refuseUsedOverlayAssets` asks who *draws* a
 * picture -- a live overlay item, a saved version -- and that question has
 * nothing to say about a master nobody has placed yet. So a designated
 * master that had never been put on a timeline could be deleted outright,
 * and so could its overlay type, taking the designation and every configured
 * number box with it.
 *
 * Both retirement paths now refuse it: DELETE /:showId/asset/:assetId and
 * DELETE /:showId/types/:typeId.
 */
jest.unmock('uuid');

const mockS3Send = jest.fn(async () => ({}));
jest.mock('@aws-sdk/client-s3', () => {
  const actual = jest.requireActual('@aws-sdk/client-s3');
  return { ...actual, S3Client: jest.fn(() => ({ send: mockS3Send })) };
});

const crypto = require('crypto');
const request = require('supertest');
const app = require('../../src/app');
const TokenService = require('../../src/services/tokenService');
const models = require('../../src/models');
const stats = require('../../src/services/statsPanelService');
const {
  refuseDesignatedPanelAssets, PanelMasterDesignatedError, PANEL_MASTER_DESIGNATED,
  isPanelMasterDesignated, asOverlayRetirementError,
} = require('../../src/utils/overlayAssetLock');

const { sequelize } = models;
const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const uuid = () => crypto.randomUUID();
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const rows = async (sql, replacements = {}) => (await run(sql, replacements))[0];

const SPOTS = [
  { id: 'c', stat: 'coins', x: 10, y: 20, w: 25, h: 60, icon: null, color: null },
  { id: 'r', stat: 'reputation', x: 45, y: 20, w: 20, h: 60, icon: null, color: null },
];

// ── the guard as a unit, no database ──────────────────────────────────────
describe('refuseDesignatedPanelAssets', () => {
  const row = (id, meta) => ({ id, metadata: meta });

  test('rows with no designation pass through, and it returns nothing', () => {
    expect(refuseDesignatedPanelAssets([
      row('a', { overlay_type: 'start_button' }),
      row('b', null),
      row('c', { overlay_type: 'chat', content_zones: [] }),
    ])).toEqual([]);
    expect(refuseDesignatedPanelAssets([])).toEqual([]);
    expect(refuseDesignatedPanelAssets(null)).toEqual([]);
  });

  test('a designated row is refused, with the code, the 409 and the asset named', () => {
    try {
      refuseDesignatedPanelAssets([row('a', { stats_panel: { spots: SPOTS } })], { what: 'This picture' });
      throw new Error('expected a refusal');
    } catch (err) {
      expect(err).toBeInstanceOf(PanelMasterDesignatedError);
      expect(err.code).toBe(PANEL_MASTER_DESIGNATED);
      expect(err.status).toBe(409);
      expect(err.blocked_by).toEqual([{ kind: 'stats_panel_master', asset_id: 'a', spots: 2 }]);
      // Requirement 3: the message says what to do.
      expect(err.message).toMatch(/No longer the stats panel/);
      expect(err.message).toMatch(/2 number boxes/);
      expect(err.message).toMatch(/Nothing was changed/);
    }
  });

  test('metadata as a JSON string is read the same as an object', () => {
    // A caller selecting metadata::text gets a string; jsonb gives an object.
    expect(() => refuseDesignatedPanelAssets([row('a', JSON.stringify({ stats_panel: { spots: [] } }))]))
      .toThrow(PanelMasterDesignatedError);
    expect(refuseDesignatedPanelAssets([row('a', 'not json at all')])).toEqual([]);
  });

  test('requirement 10: EVERY live designation is reported, not the newest', () => {
    try {
      refuseDesignatedPanelAssets([
        row('a', { stats_panel: { spots: SPOTS } }),
        row('b', { overlay_type: 'x' }),
        row('c', { stats_panel: { spots: [SPOTS[0]] } }),
      ]);
      throw new Error('expected a refusal');
    } catch (err) {
      expect(err.blocked_by.map((b) => b.asset_id)).toEqual(['a', 'c']);
      expect(err.message).toMatch(/3 number boxes/);
    }
  });

  test('a designation with no boxes still refuses, and says so without a count', () => {
    try {
      refuseDesignatedPanelAssets([row('a', { stats_panel: { spots: [] } })]);
      throw new Error('expected a refusal');
    } catch (err) {
      expect(err.code).toBe(PANEL_MASTER_DESIGNATED);
      expect(err.message).not.toMatch(/number box/);
    }
  });

  test('the route-level mapper passes the refusal through unchanged', () => {
    const err = new PanelMasterDesignatedError('x', []);
    expect(asOverlayRetirementError(err)).toBe(err);
    expect(isPanelMasterDesignated(err)).toBe(true);
    expect(isPanelMasterDesignated(new Error('other'))).toBe(false);
  });
});

// ── through the routes, against Postgres ─────────────────────────────────
(shouldSkip ? describe.skip : describe)('Plan B1: the designated master survives both retirement paths (Postgres)', () => {
  const tag = uuid().slice(0, 8);
  const show = uuid();
  let token;
  let guardWas;

  const api = () => `/api/v1/ui-overlays/${show}`;
  const auth = (r) => r.set('Authorization', `Bearer ${token}`);

  /** A live show overlay of `type`, optionally designated. */
  const overlay = async (type, { designate = false, spots = SPOTS } = {}) => {
    const id = uuid();
    await run(
      `INSERT INTO assets (id, name, asset_type, show_id, s3_url_processed, metadata, created_at, updated_at)
       VALUES (:id, :name, 'UI_OVERLAY', :show, 'https://example.invalid/o.png', CAST(:meta AS jsonb), NOW(), NOW())`,
      { id, name: `UI Overlay: ${type}`, show, meta: JSON.stringify({ overlay_type: type, overlay_category: 'production' }) });
    if (designate) await stats.saveSpots(models, show, id, spots);
    return id;
  };
  const type = async (key) => {
    const id = uuid();
    await run(
      `INSERT INTO ui_overlay_types (id, show_id, type_key, name, category, prompt, sort_order, created_at, updated_at)
       VALUES (:id, :show, :key, :key, 'production', 'p', 1, NOW(), NOW())`, { id, show, key });
    return id;
  };
  const live = (id) => rows('SELECT id, metadata, deleted_at FROM assets WHERE id = :id', { id });
  const liveType = (id) => rows('SELECT id, deleted_at FROM ui_overlay_types WHERE id = :id', { id });
  const designations = () => rows(
    `SELECT id FROM assets WHERE show_id = :show AND deleted_at IS NULL AND jsonb_exists(metadata, 'stats_panel') ORDER BY id`, { show });

  beforeAll(async () => {
    guardWas = process.env.ADMIN_WRITE_GUARD;
    process.env.ADMIN_WRITE_GUARD = 'off';
    token = TokenService.generateTokenPair({
      id: `b1-admin-${tag}`, email: 'admin@b1.dev', name: 'Admin', groups: ['ADMIN'], role: 'ADMIN',
    }).accessToken;
    await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:show, :n, :n, NOW(), NOW())',
      { show, n: `b1-${tag}` });
  });

  beforeEach(async () => {
    await run('DELETE FROM assets WHERE show_id = :show', { show });
    await run('DELETE FROM ui_overlay_types WHERE show_id = :show', { show });
    jest.clearAllMocks();
  });

  afterAll(async () => {
    if (guardWas === undefined) delete process.env.ADMIN_WRITE_GUARD; else process.env.ADMIN_WRITE_GUARD = guardWas;
    await run('DELETE FROM assets WHERE show_id = :show', { show });
    await run('DELETE FROM ui_overlay_types WHERE show_id = :show', { show });
    await run('DELETE FROM shows WHERE id = :show', { show });
    await sequelize.close();
  });

  // ── requirements 1 and 4 ───────────────────────────────────────────────
  test('1/4. the asset delete refuses a designated master, with nothing placed anywhere', async () => {
    const master = await overlay('stats_art', { designate: true });

    const res = await auth(request(app).delete(`${api()}/asset/${master}`));

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PANEL_MASTER_DESIGNATED');
    expect(res.body.error).toMatch(/No longer the stats panel/);
    expect(res.body.blocked_by).toEqual([{ kind: 'stats_panel_master', asset_id: master, spots: 2 }]);
    // Still live, still designated, boxes intact.
    const [row] = await live(master);
    expect(row.deleted_at).toBeNull();
    expect(row.metadata.stats_panel.spots).toEqual(SPOTS);
    expect(await designations()).toEqual([{ id: master }]);
  });

  test('2/4. the type delete refuses while its image holds the designation, and keeps the type', async () => {
    const typeId = await type('stats_art');
    const master = await overlay('stats_art', { designate: true });

    const res = await auth(request(app).delete(`${api()}/types/${typeId}`));

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PANEL_MASTER_DESIGNATED');
    expect(res.body.error).toMatch(/"stats_art" screen/);
    // The whole transaction rolled back: the type AND the image stay.
    expect((await liveType(typeId))[0].deleted_at).toBeNull();
    const [row] = await live(master);
    expect(row.deleted_at).toBeNull();
    expect(row.metadata.stats_panel.spots).toEqual(SPOTS);
  });

  // ── requirement 5 · negative controls ─────────────────────────────────
  test('5. an overlay that is not designated still deletes, exactly as before', async () => {
    const plain = await overlay('start_button');
    const res = await auth(request(app).delete(`${api()}/asset/${plain}`));
    expect(res.status).toBe(200);
    expect((await live(plain))[0].deleted_at).not.toBeNull();
  });

  test('5. a type whose images are not designated still deletes', async () => {
    const typeId = await type('start_button');
    await overlay('start_button');
    const res = await auth(request(app).delete(`${api()}/types/${typeId}`));
    expect(res.status).toBe(200);
    expect((await liveType(typeId))[0].deleted_at).not.toBeNull();
  });

  test('5. the guard refuses only the designated image, never a sibling of the same show', async () => {
    const master = await overlay('stats_art', { designate: true });
    const sibling = await overlay('exit_button');
    expect((await auth(request(app).delete(`${api()}/asset/${sibling}`))).status).toBe(200);
    expect((await live(sibling))[0].deleted_at).not.toBeNull();
    // And the master is untouched by its sibling's deletion.
    expect((await live(master))[0].metadata.stats_panel.spots).toEqual(SPOTS);
  });

  // ── requirement 6 · clearing, then deleting ───────────────────────────
  test('6. clearing the designation is a deliberate authorized write, and then the delete succeeds', async () => {
    const master = await overlay('stats_art', { designate: true });
    // Refused first.
    expect((await auth(request(app).delete(`${api()}/asset/${master}`))).status).toBe(409);

    // "No longer the stats panel": the existing API, spots null.
    const cleared = await auth(request(app).put(`${api()}/stats-panel/${master}`)).send({ spots: null });
    expect(cleared.status).toBe(200);
    expect(await designations()).toEqual([]);

    // Now it goes.
    const res = await auth(request(app).delete(`${api()}/asset/${master}`));
    expect(res.status).toBe(200);
    expect((await live(master))[0].deleted_at).not.toBeNull();
  });

  test('6. clearing needs authorization: a non-ADMIN cannot clear to get past the guard', async () => {
    const master = await overlay('stats_art', { designate: true });
    const editor = TokenService.generateTokenPair({
      id: `b1-editor-${tag}`, email: 'e@b1.dev', name: 'E', groups: ['USER', 'EDITOR'], role: 'USER',
    }).accessToken;
    const res = await request(app).put(`${api()}/stats-panel/${master}`)
      .set('Authorization', `Bearer ${editor}`).send({ spots: null });
    expect(res.status).toBe(403);
    expect(await designations()).toEqual([{ id: master }]);
  });

  test('6. and the type delete likewise succeeds once the designation is cleared', async () => {
    const typeId = await type('stats_art');
    const master = await overlay('stats_art', { designate: true });
    expect((await auth(request(app).delete(`${api()}/types/${typeId}`))).status).toBe(409);
    await auth(request(app).put(`${api()}/stats-panel/${master}`)).send({ spots: null });
    const res = await auth(request(app).delete(`${api()}/types/${typeId}`));
    expect(res.status).toBe(200);
    expect((await liveType(typeId))[0].deleted_at).not.toBeNull();
  });

  // ── requirement 7 · the in-use guards still apply afterwards ──────────
  test('7. with the designation cleared, a picture an edit still draws is refused by the OLD guard', async () => {
    const master = await overlay('stats_art', { designate: true });
    await auth(request(app).put(`${api()}/stats-panel/${master}`)).send({ spots: null });

    const uses = jest.spyOn(require('../../src/services/episodeEditService'), 'overlayAssetUses')
      .mockImplementation(async (_s, id) => (id === master ? [{ kind: 'overlay_item', count: 1, episodes: ['ep'] }] : []));
    try {
      const res = await auth(request(app).delete(`${api()}/asset/${master}`));
      expect(res.status).toBe(409);
      // The other refusal, not this PR's: clearing the designation does not
      // open a path past the in-use check.
      expect(res.body.code).toBe('OVERLAY_IN_USE');
    } finally {
      uses.mockRestore();
    }
    expect((await live(master))[0].deleted_at).toBeNull();
  });

  test('7. a designated master that is ALSO in use is still refused (whichever answers first)', async () => {
    const master = await overlay('stats_art', { designate: true });
    const uses = jest.spyOn(require('../../src/services/episodeEditService'), 'overlayAssetUses')
      .mockImplementation(async (_s, id) => (id === master ? [{ kind: 'overlay_item', count: 1, episodes: ['ep'] }] : []));
    try {
      const res = await auth(request(app).delete(`${api()}/asset/${master}`));
      expect(res.status).toBe(409);
      expect(['OVERLAY_IN_USE', 'PANEL_MASTER_DESIGNATED']).toContain(res.body.code);
    } finally {
      uses.mockRestore();
    }
    expect((await live(master))[0].metadata.stats_panel.spots).toEqual(SPOTS);
  });

  // ── requirement 8 · replacement is untouched ──────────────────────────
  test('8. regenerating the master\'s artwork still carries the designation and marks it for review', async () => {
    const { replaceOverlayAsset } = require('../../src/services/uiOverlayAssetReplace');
    const master = await overlay('stats_art', { designate: true });

    await replaceOverlayAsset(sequelize, {
      showId: show, overlayId: 'stats_art', assetId: uuid(), name: 'UI Overlay: stats_art',
      url: 'https://example.invalid/new.png',
      metadata: { source: 'ui-overlay-generator', overlay_type: 'stats_art', overlay_category: 'production' },
    });

    // The approved carry-forward and position-review workflow, unchanged:
    // the guard refuses DELETES, it does not refuse a replacement.
    const [current] = await designations();
    expect(current.id).not.toBe(master);
    const [row] = await live(current.id);
    expect(row.metadata.stats_panel.spots).toEqual(SPOTS);
    expect(row.metadata.stats_panel.needs_position_review).toBe(true);
    // And the new master is itself protected.
    expect((await auth(request(app).delete(`${api()}/asset/${current.id}`))).status).toBe(409);
  });

  // ── requirement 9 · under the lock, and rolled back whole ─────────────
  test('9. the refusal happens before any write: the delete transaction leaves nothing behind', async () => {
    const typeId = await type('stats_art');
    const master = await overlay('stats_art', { designate: true });
    const icon = await overlay('coin_icon');
    const before = {
      assets: await rows('SELECT id, name, metadata, deleted_at FROM assets WHERE show_id = :show ORDER BY id', { show }),
      types: await rows('SELECT id, type_key, name, opens_screen, deleted_at FROM ui_overlay_types WHERE show_id = :show ORDER BY id', { show }),
    };

    expect((await auth(request(app).delete(`${api()}/types/${typeId}`))).status).toBe(409);
    expect((await auth(request(app).delete(`${api()}/asset/${master}`))).status).toBe(409);

    expect({
      assets: await rows('SELECT id, name, metadata, deleted_at FROM assets WHERE show_id = :show ORDER BY id', { show }),
      types: await rows('SELECT id, type_key, name, opens_screen, deleted_at FROM ui_overlay_types WHERE show_id = :show ORDER BY id', { show }),
    }).toEqual(before);
    expect(icon).toBeTruthy();
    expect(mockS3Send).not.toHaveBeenCalled();
  });

  test('9. a refused delete never issues the statement that would retire the artwork', async () => {
    // The data assertions above cannot see this: the throw rolls the
    // transaction back either way, so a guard placed AFTER the writes would
    // leave exactly the same rows behind. A mutation moving it after the
    // write survived every other test here, which is why this one counts
    // statements instead of rows.
    //
    // What is counted is the assets retirement -- the write that would take
    // the designation and its boxes with it. The type path does soft-delete
    // its own ui_overlay_types row before it locks the assets, because it
    // needs the RETURNING type_key to know which images to lock; that one
    // statement runs and is rolled back. That ordering is the path's own and
    // is unchanged here: an OVERLAY_IN_USE refusal has always behaved so.
    const typeId = await type('stats_art');
    const master = await overlay('stats_art', { designate: true });

    const real = sequelize.query.bind(sequelize);
    const retiringAssets = [];
    const RETIRES_ASSETS = new RegExp(['UPDATE', 'assets', 'SET', 'deleted_at'].join('\\s+'), 'i');
    const spy = jest.spyOn(sequelize, 'query').mockImplementation((sql, opts) => {
      const text = String(sql).replace(/\s+/g, ' ');
      if (RETIRES_ASSETS.test(text)) retiringAssets.push(text.slice(0, 70));
      return real(sql, opts);
    });
    try {
      expect((await auth(request(app).delete(`${api()}/asset/${master}`))).status).toBe(409);
      expect(retiringAssets).toEqual([]);
      expect((await auth(request(app).delete(`${api()}/types/${typeId}`))).status).toBe(409);
      expect(retiringAssets).toEqual([]);
    } finally {
      spy.mockRestore();
    }
    // And either way the rows are as they were -- the transaction's doing.
    expect((await live(master))[0].deleted_at).toBeNull();
    expect((await liveType(typeId))[0].deleted_at).toBeNull();
  });

  test('9. the designated state is read under the lock the write takes', async () => {
    // lockOverlayAssets selects the rows FOR UPDATE and returns their
    // metadata; the guard reads those rows rather than querying again, so
    // there is no second read for a concurrent designation to slip between.
    const src = require('fs').readFileSync(
      require('path').resolve(__dirname, '../../src/utils/overlayAssetLock.js'), 'utf8');
    expect(src).toMatch(/ORDER BY id FOR UPDATE/);
    // The guard takes rows, not a sequelize handle: it cannot issue a query.
    expect(refuseDesignatedPanelAssets.length).toBeLessThanOrEqual(2);
    const guardSrc = src.slice(src.indexOf('function refuseDesignatedPanelAssets'));
    const body = guardSrc.slice(0, guardSrc.indexOf('\n}\n'));
    expect(body).not.toMatch(/sequelize|\.query\(|await /);
  });

  // ── requirement 10 · legacy multiples ─────────────────────────────────
  test('10. two live designations in legacy data: BOTH are protected, not only the newest', async () => {
    // saveSpots enforces one designation, so this state cannot be reached
    // through the API any more -- it is written directly, as legacy data
    // would be. findPanel resolves one by updated_at DESC; the guard must
    // not protect only that one.
    const older = await overlay('stats_art_old');
    const newer = await overlay('stats_art');
    for (const id of [older, newer]) {
      await run(
        `UPDATE assets SET metadata = COALESCE(metadata, '{}'::jsonb) || CAST(:patch AS jsonb) WHERE id = :id`,
        { id, patch: JSON.stringify({ stats_panel: { spots: SPOTS } }) });
    }
    await run('UPDATE assets SET updated_at = NOW() + interval \'1 minute\' WHERE id = :id', { id: newer });
    expect((await designations()).length).toBe(2);
    // findPanel picks the newer one.
    expect((await stats.findPanel(sequelize, show)).asset_id).toBe(newer);

    // Both refuse, including the one findPanel did NOT pick.
    for (const id of [newer, older]) {
      const res = await auth(request(app).delete(`${api()}/asset/${id}`));
      expect([id, res.status, res.body.code]).toEqual([id, 409, 'PANEL_MASTER_DESIGNATED']);
    }
    expect((await designations()).length).toBe(2);
  });
});
