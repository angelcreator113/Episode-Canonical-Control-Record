/**
 * Plan B2 part 1 (Evoni, 2026-12-01): GET /ui-overlays/:showId reports every
 * live show-level stats panel designation, so the setup section can tell a
 * normal show from a legacy conflict without guessing.
 *
 * Why the existing per-type `stats_panel` field is not enough: it reports
 * only each overlay type's PRIMARY asset (phoneOverlays, the match without a
 * variant_label). So it cannot see a designation on a variant, and it cannot
 * see one on an asset whose overlay_type matches no registry row -- which is
 * exactly what legacy multiples are made of. The new inventory reads the
 * asset rows instead.
 */
jest.unmock('uuid');

const crypto = require('crypto');
const request = require('supertest');
const app = require('../../src/app');
const TokenService = require('../../src/services/tokenService');
const models = require('../../src/models');
const { statsPanelDesignations } = require('../../src/services/phoneOverlays');

const { sequelize } = models;
const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const uuid = () => crypto.randomUUID();
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const SPOTS = [
  { id: 'c', stat: 'coins', x: 10, y: 20, w: 25, h: 60, icon: null, color: null },
  { id: 'r', stat: 'reputation', x: 45, y: 20, w: 20, h: 60, icon: null, color: null },
];

// ── the pure function, no database ───────────────────────────────────────
describe('statsPanelDesignations', () => {
  const row = (over = {}) => ({
    id: uuid(), name: 'UI Overlay: stats_art', overlay_type: 'stats_art',
    url: 'https://x/a.png', episode_id: null, updated_at: '2026-12-01T10:00:00.000Z',
    metadata: { overlay_type: 'stats_art', stats_panel: { spots: SPOTS } }, ...over,
  });

  test('a row with no designation is left out', () => {
    expect(statsPanelDesignations([row({ metadata: { overlay_type: 'start_button' } })])).toEqual([]);
    expect(statsPanelDesignations([row({ metadata: null })])).toEqual([]);
    expect(statsPanelDesignations([])).toEqual([]);
    expect(statsPanelDesignations(null)).toEqual([]);
  });

  test('a designated row reports its identity, type, name, url, spot count, review flag and timestamp', () => {
    const r = row();
    expect(statsPanelDesignations([r])).toEqual([{
      asset_id: r.id, overlay_type: 'stats_art', name: 'UI Overlay: stats_art',
      url: 'https://x/a.png', spots: 2, needs_position_review: false,
      updated_at: '2026-12-01T10:00:00.000Z',
    }]);
  });

  test('the review flag is carried through', () => {
    const r = row({ metadata: { stats_panel: { spots: SPOTS, needs_position_review: true } } });
    expect(statsPanelDesignations([r])[0].needs_position_review).toBe(true);
  });

  test('an episode-level row is never reported: a designation is show-level', () => {
    expect(statsPanelDesignations([row({ episode_id: uuid() })])).toEqual([]);
  });

  test('a designation with no boxes is still reported, with a count of zero', () => {
    const r = row({ metadata: { stats_panel: { spots: [] } } });
    expect(statsPanelDesignations([r])).toHaveLength(1);
    expect(statsPanelDesignations([r])[0].spots).toBe(0);
  });

  test('every designation is reported, newest first -- not just one', () => {
    const older = row({ updated_at: '2026-11-01T00:00:00.000Z' });
    const newer = row({ updated_at: '2026-12-01T00:00:00.000Z' });
    const out = statsPanelDesignations([older, newer]);
    expect(out).toHaveLength(2);
    // Newest first, which is the order findPanel resolves in -- reported so
    // the UI can say which one generation would use, not acted on.
    expect(out.map((d) => d.updated_at)).toEqual([newer.updated_at, older.updated_at]);
  });
});

// ── through the route, against Postgres ─────────────────────────────────
(shouldSkip ? describe.skip : describe)('GET /ui-overlays/:showId reports the designations (Postgres)', () => {
  const tag = uuid().slice(0, 8);
  const show = uuid();
  let token;
  let episodeId;
  let guardWas;

  const asset = async (type, { designate = false, variant = null, episode = null, spots = SPOTS } = {}) => {
    const id = uuid();
    const meta = { overlay_type: type, overlay_category: 'production' };
    if (variant) meta.variant_label = variant;
    if (designate) meta.stats_panel = { spots };
    await run(
      `INSERT INTO assets (id, name, asset_type, show_id, episode_id, s3_url_processed, metadata, created_at, updated_at)
       VALUES (:id, :name, 'UI_OVERLAY', :show, :episode, :url, CAST(:meta AS jsonb), NOW(), NOW())`,
      { id, name: `UI Overlay: ${type}${variant ? ` ${variant}` : ''}`, show, episode,
        url: `https://example.invalid/${type}.png`, meta: JSON.stringify(meta) });
    return id;
  };
  const type = (key) => run(
    `INSERT INTO ui_overlay_types (id, show_id, type_key, name, category, prompt, sort_order, created_at, updated_at)
     VALUES (gen_random_uuid(), :show, :key, :key, 'production', 'p', 1, NOW(), NOW())`, { show, key });
  const list = async () => {
    const res = await request(app).get(`/api/v1/ui-overlays/${show}`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    return res.body;
  };

  beforeAll(async () => {
    guardWas = process.env.ADMIN_WRITE_GUARD;
    process.env.ADMIN_WRITE_GUARD = 'off';
    token = TokenService.generateTokenPair({
      id: `b2-admin-${tag}`, email: 'a@b2.dev', name: 'A', groups: ['ADMIN'], role: 'ADMIN',
    }).accessToken;
    await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:show, :n, :n, NOW(), NOW())',
      { show, n: `b2-${tag}` });
    const [[ep]] = await sequelize.query(
      `INSERT INTO episodes (id, show_id, episode_number, title, created_at, updated_at)
       VALUES (:id, :show, 1, 'Ep', NOW(), NOW()) RETURNING id`, { replacements: { id: uuid(), show } });
    episodeId = ep.id;
  });

  beforeEach(async () => {
    await run('DELETE FROM assets WHERE show_id = :show', { show });
    await run('DELETE FROM ui_overlay_types WHERE show_id = :show', { show });
  });

  afterAll(async () => {
    if (guardWas === undefined) delete process.env.ADMIN_WRITE_GUARD; else process.env.ADMIN_WRITE_GUARD = guardWas;
    await run('DELETE FROM assets WHERE show_id = :show', { show });
    await run('DELETE FROM ui_overlay_types WHERE show_id = :show', { show });
    await run('DELETE FROM episodes WHERE show_id = :show', { show });
    await run('DELETE FROM shows WHERE id = :show', { show });
    await sequelize.close();
  });

  test('a show with no designation reports an empty array, not a missing field', async () => {
    await type('start_button');
    await asset('start_button');
    const body = await list();
    expect(body.stats_panel_designations).toEqual([]);
  });

  test('one designation is reported with its real asset id and spot count', async () => {
    await type('stats_art');
    const master = await asset('stats_art', { designate: true });
    const body = await list();
    expect(body.stats_panel_designations).toHaveLength(1);
    expect(body.stats_panel_designations[0]).toMatchObject({ asset_id: master, overlay_type: 'stats_art', spots: 2 });
    expect(body.stats_panel_designations[0].url).toContain('stats_art.png');
  });

  test('a designation on a VARIANT is reported, though the per-type field cannot see it', async () => {
    await type('stats_art');
    await asset('stats_art');                                        // primary, not designated
    const variant = await asset('stats_art', { designate: true, variant: 'alt' });
    const body = await list();
    // The inventory sees it.
    expect(body.stats_panel_designations.map((d) => d.asset_id)).toContain(variant);
    // The old per-type field does not: its primary carries no designation.
    const row = body.data.find((o) => o.id === 'stats_art');
    expect(row.stats_panel).toBeNull();
  });

  test('a designation on an asset whose type is in no registry row is reported', async () => {
    // No ui_overlay_types row for this key at all: the per-type list never
    // visits it, so only an asset-level read can find it.
    const orphan = await asset('legacy_panel_art', { designate: true });
    const body = await list();
    expect(body.stats_panel_designations.map((d) => d.asset_id)).toContain(orphan);
    expect(body.data.some((o) => o.id === 'legacy_panel_art')).toBe(false);
  });

  test('two live designations are both reported, newest first', async () => {
    await type('stats_art');
    const older = await asset('stats_art', { designate: true });
    await run("UPDATE assets SET updated_at = NOW() - interval '1 hour' WHERE id = :id", { id: older });
    const newer = await asset('legacy_panel_art', { designate: true, spots: [SPOTS[0]] });
    const body = await list();
    expect(body.stats_panel_designations.map((d) => d.asset_id)).toEqual([newer, older]);
    expect(body.stats_panel_designations.map((d) => d.spots)).toEqual([1, 2]);
  });

  test('an episode override never appears, even when the list is episode-scoped', async () => {
    await type('stats_art');
    const master = await asset('stats_art', { designate: true });
    await asset('stats_art', { designate: true, episode: episodeId });
    const res = await request(app).get(`/api/v1/ui-overlays/${show}?episode_id=${episodeId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.stats_panel_designations.map((d) => d.asset_id)).toEqual([master]);
  });

  test('another show\'s designation is never reported here', async () => {
    const other = uuid();
    await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:id, :n, :n, NOW(), NOW())',
      { id: other, n: `b2-other-${tag}` });
    try {
      await run(
        `INSERT INTO assets (id, name, asset_type, show_id, s3_url_processed, metadata, created_at, updated_at)
         VALUES (gen_random_uuid(), 'UI Overlay: stats_art', 'UI_OVERLAY', :other, 'https://x/o.png', CAST(:meta AS jsonb), NOW(), NOW())`,
        { other, meta: JSON.stringify({ overlay_type: 'stats_art', stats_panel: { spots: SPOTS } }) });
      expect((await list()).stats_panel_designations).toEqual([]);
    } finally {
      await run('DELETE FROM assets WHERE show_id = :id', { id: other });
      await run('DELETE FROM shows WHERE id = :id', { id: other });
    }
  });

  test('a retired designation is not reported', async () => {
    await type('stats_art');
    const master = await asset('stats_art', { designate: true });
    await run('UPDATE assets SET deleted_at = NOW() WHERE id = :id', { id: master });
    expect((await list()).stats_panel_designations).toEqual([]);
  });

  test('the existing response is unchanged beside it', async () => {
    await type('start_button');
    await asset('start_button');
    const body = await list();
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
    expect(typeof body.generated_count).toBe('number');
    expect(typeof body.total).toBe('number');
    expect(body.total).toBe(body.data.length);
  });
});
