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
// A real 1920x220 PNG as a data: URL. fetchImageBuffer decodes `data:`
// without a network call, so the REAL renderer runs on real bytes -- the
// point is to TEST the PNG route during a conflict, not to tolerate its
// failure. The unreachable https://example.invalid fixtures elsewhere in
// this suite are fine for reads that never draw.
const drawableBand = () => {
  const { createCanvas } = require('canvas');
  const c = createCanvas(1920, 220);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#102030';
  ctx.fillRect(160, 20, 1600, 180);
  return `data:image/png;base64,${c.toBuffer('image/png').toString('base64')}`;
};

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

  // ── #3992: the ordering defect, with the values Postgres actually gives ──
  //
  // These cases pass `updated_at_raw` as a Date, because that is what a raw
  // Sequelize query returns for timestamptz and what overlayStatusForShow
  // hands this function. The tests above use ISO strings, which is precisely
  // why they could not catch the defect: String(isoString) is already
  // chronological, so the fixtures hid the bug in the production path.
  const atRaw = (iso, id) => row({ id, updated_at: undefined, updated_at_raw: new Date(iso) });

  test('Sunday/Monday: ordering is chronological, not by weekday name', () => {
    // String(new Date('2026-12-06')) is "Sun Dec 06 2026 ..." and
    // String(new Date('2026-12-07')) is "Mon Dec 07 2026 ...". Compared as
    // text, "Sun" sorts above "Mon", so the OLDER row came first and the UI
    // named it as the master while findPanel resolved to the newer one.
    const sun = atRaw('2026-12-06T10:00:00.000Z', 'aaaaaaaa-0000-4000-8000-00000000su');
    const mon = atRaw('2026-12-07T10:00:00.000Z', 'aaaaaaaa-0000-4000-8000-00000000mo');
    const out = statsPanelDesignations([sun, mon]);
    expect(out.map((d) => d.asset_id)).toEqual([mon.id, sun.id]);
    expect(out[0].updated_at).toBe('2026-12-07T10:00:00.000Z');
  });

  test('800 ms apart keeps its true order and is not collapsed into a tie', () => {
    // String(Date) has one-second granularity, so these two stringified
    // identically and read as a tie that does not exist.
    const early = atRaw('2026-12-01T10:00:00.100Z', 'aaaaaaaa-0000-4000-8000-0000000ear');
    const late = atRaw('2026-12-01T10:00:00.900Z', 'aaaaaaaa-0000-4000-8000-0000000lat');
    const out = statsPanelDesignations([early, late]);
    expect(out.map((d) => d.asset_id)).toEqual([late.id, early.id]);
    expect(out[0].updated_at).not.toBe(out[1].updated_at);
    expect(out.map((d) => d.updated_at))
      .toEqual(['2026-12-01T10:00:00.900Z', '2026-12-01T10:00:00.100Z']);
  });

  test('an exact tie is settled by asset id descending, as findPanel settles it', () => {
    const same = '2026-12-01T10:00:00.000Z';
    const low = atRaw(same, 'aaaaaaaa-0000-4000-8000-00000000aa');
    const high = atRaw(same, 'aaaaaaaa-0000-4000-8000-00000000zz');
    // Both input orders give the same answer: the order is a property of the
    // rows, not of how they arrived.
    expect(statsPanelDesignations([low, high]).map((d) => d.asset_id)).toEqual([high.id, low.id]);
    expect(statsPanelDesignations([high, low]).map((d) => d.asset_id)).toEqual([high.id, low.id]);
  });

  test('timestamps are emitted as ISO-8601 with milliseconds', () => {
    const out = statsPanelDesignations([atRaw('2026-12-01T10:00:00.123Z', uuid())]);
    expect(out[0].updated_at).toBe('2026-12-01T10:00:00.123Z');
    expect(out[0].updated_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  test('a single designation is unchanged by any of this', () => {
    const only = atRaw('2026-12-01T10:00:00.000Z', uuid());
    const out = statsPanelDesignations([only]);
    expect(out).toHaveLength(1);
    expect(out[0].asset_id).toBe(only.id);
    expect(out[0].spots).toBe(SPOTS.length);
    expect(out[0].needs_position_review).toBe(false);
  });

  test('a missing or unreadable timestamp is reported, not crashed on', () => {
    expect(statsPanelDesignations([row({ updated_at: null, updated_at_raw: null })])[0].updated_at).toBeNull();
    expect(statsPanelDesignations([row({ updated_at: 'not a date', updated_at_raw: undefined })])[0].updated_at)
      .toBe('not a date');
  });
});

// ── through the route, against Postgres ─────────────────────────────────
(shouldSkip ? describe.skip : describe)('GET /ui-overlays/:showId reports the designations (Postgres)', () => {
  const tag = uuid().slice(0, 8);
  const show = uuid();
  let token;
  let episodeId;
  let guardWas;

  const asset = async (type, { designate = false, variant = null, episode = null, spots = SPOTS, url = null } = {}) => {
    const id = uuid();
    const meta = { overlay_type: type, overlay_category: 'production' };
    if (variant) meta.variant_label = variant;
    if (designate) meta.stats_panel = { spots };
    await run(
      `INSERT INTO assets (id, name, asset_type, show_id, episode_id, s3_url_processed, metadata, created_at, updated_at)
       VALUES (:id, :name, 'UI_OVERLAY', :show, :episode, :url, CAST(:meta AS jsonb), NOW(), NOW())`,
      { id, name: `UI Overlay: ${type}${variant ? ` ${variant}` : ''}`, show, episode,
        url: url || `https://example.invalid/${type}.png`, meta: JSON.stringify(meta) });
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

  // ── #3992: the route's order is the order findPanel resolves in ────────
  test('the inventory names the master findPanel resolves, including on an exact tie', async () => {
    const { findPanel } = require('../../src/services/statsPanelService');
    await type('stats_art');
    const a = await asset('stats_art', { designate: true });
    const b = await asset('stats_art', { designate: true, variant: 'alt' });

    // Different timestamps: the newer one, whichever row that is.
    await run('UPDATE assets SET updated_at = :t WHERE id = :id',
      { id: a, t: '2026-12-06T10:00:00.000Z' });     // a Sunday
    await run('UPDATE assets SET updated_at = :t WHERE id = :id',
      { id: b, t: '2026-12-07T10:00:00.000Z' });     // the Monday after
    let body = await list();
    let resolved = await findPanel(sequelize, show);
    expect(body.stats_panel_designations[0].asset_id).toBe(b);
    expect(resolved.asset_id).toBe(b);
    expect(body.stats_panel_designations[0].asset_id).toBe(resolved.asset_id);

    // 800 ms apart: still agreed, and not reported as the same moment.
    await run('UPDATE assets SET updated_at = :t WHERE id = :id',
      { id: a, t: '2026-12-01T10:00:00.100Z' });
    await run('UPDATE assets SET updated_at = :t WHERE id = :id',
      { id: b, t: '2026-12-01T10:00:00.900Z' });
    body = await list();
    resolved = await findPanel(sequelize, show);
    expect(body.stats_panel_designations[0].asset_id).toBe(b);
    expect(resolved.asset_id).toBe(b);
    expect(body.stats_panel_designations[0].updated_at)
      .not.toBe(body.stats_panel_designations[1].updated_at);

    // The exact tie: determined by id, agreed by both, and stable across
    // repeated calls -- which is what the tiebreaker exists for.
    const same = '2026-12-01T10:00:00.000Z';
    await run('UPDATE assets SET updated_at = :t WHERE show_id = :show', { show, t: same });
    const expected = [a, b].sort().reverse()[0];     // id DESC
    body = await list();
    expect(body.stats_panel_designations[0].asset_id).toBe(expected);
    for (let i = 0; i < 5; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const again = await findPanel(sequelize, show);
      expect(again.asset_id).toBe(expected);
    }
    expect(body.stats_panel_designations[0].updated_at)
      .toBe(body.stats_panel_designations[1].updated_at);
  });

  test('findPanel still serializes updated_at the old way, so no kept panel goes stale', async () => {
    // The guard for the one risk in this change. sourceFingerprint hashes
    // findPanel's `updated_at` (master: [asset_id, url, updated_at]), so
    // converting THAT to ISO as well would move every fingerprint and make
    // every existing generated panel read 'outdated' once. Only the
    // designation inventory's copy was changed. Measured alongside this:
    // panelState's fingerprint for identical data is byte-identical before
    // and after the change.
    await type('stats_art');
    const master = await asset('stats_art', { designate: true });
    await run('UPDATE assets SET updated_at = :t WHERE id = :id', { id: master, t: '2026-12-06T10:00:00.000Z' });
    const { findPanel } = require('../../src/services/statsPanelService');
    const resolved = await findPanel(sequelize, show);
    // Date.prototype.toString(), not ISO: "Sun Dec 06 2026 10:00:00 GMT+0000 (...)".
    expect(resolved.updated_at).toMatch(/^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{2} \d{4} /);
    expect(resolved.updated_at).not.toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // While the inventory's copy of the same row IS ISO.
    const body = await list();
    expect(body.stats_panel_designations[0].updated_at).toBe('2026-12-06T10:00:00.000Z');
  });

  test('a single designation resolves to itself, timestamps notwithstanding', async () => {
    await type('stats_art');
    const only = await asset('stats_art', { designate: true });
    await run('UPDATE assets SET updated_at = :t WHERE id = :id', { id: only, t: '2026-12-06T10:00:00.000Z' });
    const { findPanel } = require('../../src/services/statsPanelService');
    const body = await list();
    expect(body.stats_panel_designations.map((d) => d.asset_id)).toEqual([only]);
    expect((await findPanel(sequelize, show)).asset_id).toBe(only);
  });

  test('the number boxes and the artwork are untouched by the ordering fix', async () => {
    await type('stats_art');
    const master = await asset('stats_art', { designate: true });
    const before = await sequelize.query(
      "SELECT metadata->'stats_panel' AS panel, s3_url_processed FROM assets WHERE id = :id",
      { replacements: { id: master }, type: sequelize.QueryTypes.SELECT });
    await list();
    const { findPanel } = require('../../src/services/statsPanelService');
    const resolved = await findPanel(sequelize, show);
    const after = await sequelize.query(
      "SELECT metadata->'stats_panel' AS panel, s3_url_processed FROM assets WHERE id = :id",
      { replacements: { id: master }, type: sequelize.QueryTypes.SELECT });
    expect(after).toEqual(before);
    expect(resolved.spots).toEqual(SPOTS);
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

  // ── #3993: GET /:showId/stats-panel/:assetId, for the editor ──────────
  //
  // The inventory reports `spots` as a COUNT, so it cannot open
  // StatsPanelEditor: the editor reads stats_panel.spots, falls back to [],
  // and saveSpots replaces metadata.stats_panel wholesale -- so opening it
  // from an inventory entry would erase the boxes. This endpoint is the one
  // asset's authoritative row, read on demand, and pairs with the PUT already
  // at the same path.
  describe('the per-asset read the editor opens from', () => {
    const getAsset = (assetId, bearer = token) => request(app)
      .get(`/api/v1/ui-overlays/${show}/stats-panel/${assetId}`)
      .set('Authorization', `Bearer ${bearer}`);

    const EDITOR_FIELDS = ['id', 'asset_id', 'name', 'url', 'stats_panel', 'needs_position_review'];

    test('a designated PRIMARY master returns everything the editor needs', async () => {
      await type('stats_art');
      const master = await asset('stats_art', { designate: true });
      const res = await getAsset(master);
      expect(res.status).toBe(200);
      const d = res.body.data;
      for (const f of EDITOR_FIELDS) expect(Object.keys(d)).toContain(f);
      // The complete saved array, not a count.
      expect(d.stats_panel.spots).toEqual(SPOTS);
      expect(Array.isArray(d.stats_panel.spots)).toBe(true);
      // Both ids, because the editor uses `id` to leave the master out of its
      // own icon list and `asset_id` as the PUT target.
      expect(d.id).toBe(master);
      expect(d.asset_id).toBe(master);
      expect(d.url).toContain('stats_art.png');
      expect(d.needs_position_review).toBe(false);
    });

    test('a designated VARIANT returns its own saved boxes', async () => {
      await type('stats_art');
      await asset('stats_art');                                     // primary, undesignated
      const variant = await asset('stats_art', { designate: true, variant: 'alt' });
      const res = await getAsset(variant);
      expect(res.status).toBe(200);
      expect(res.body.data.asset_id).toBe(variant);
      expect(res.body.data.stats_panel.spots).toEqual(SPOTS);
      expect(res.body.data.variant_label).toBe('alt');
      // And the per-type field still cannot see it, which is why this exists.
      const card = (await list()).data.find((o) => o.id === 'stats_art');
      expect(card.stats_panel).toBeNull();
    });

    test('an ORPHANED-type designated master returns its own saved boxes', async () => {
      // No ui_overlay_types row for this key, so it is on no card at all.
      const orphan = await asset('legacy_panel_art', { designate: true });
      expect((await list()).data.find((o) => o.id === 'legacy_panel_art')).toBeUndefined();
      const res = await getAsset(orphan);
      expect(res.status).toBe(200);
      expect(res.body.data.asset_id).toBe(orphan);
      expect(res.body.data.stats_panel.spots).toEqual(SPOTS);
      expect(res.body.data.overlay_type).toBe('legacy_panel_art');
    });

    test('a genuinely saved EMPTY array is returned as itself: it is a valid state', async () => {
      // spotsProblem([]) passes, so a master can legitimately be designated
      // with no boxes placed yet. That must read as an empty configuration,
      // not as unreadable data.
      await type('stats_art');
      const master = await asset('stats_art', { designate: true, spots: [] });
      const res = await getAsset(master);
      expect(res.status).toBe(200);
      expect(res.body.data.stats_panel.spots).toEqual([]);
      expect(Array.isArray(res.body.data.stats_panel.spots)).toBe(true);
    });

    test.each([
      ['the spots key is missing', '{"overlay_type":"stats_art","stats_panel":{}}'],
      ['spots is null', '{"overlay_type":"stats_art","stats_panel":{"spots":null}}'],
      ['spots is a string', '{"overlay_type":"stats_art","stats_panel":{"spots":"two"}}'],
      ['spots is a number', '{"overlay_type":"stats_art","stats_panel":{"spots":4}}'],
      ['spots is an object', '{"overlay_type":"stats_art","stats_panel":{"spots":{"0":{}}}}'],
      ['stats_panel is true', '{"overlay_type":"stats_art","stats_panel":true}'],
    ])('malformed saved spots are refused, not read as empty: %s', async (_label, metaText) => {
      // The data-loss path Evoni found. Substituting [] here would let the
      // editor open on a configuration it could not actually read, and the
      // first save would write [] over whatever is stored. Only a
      // hand-written or corrupted row can be in this state: saveSpots
      // validates through spotsProblem, which rejects a non-list.
      await type('stats_art');
      const master = await asset('stats_art', { designate: true });
      await run('UPDATE assets SET metadata = CAST(:meta AS jsonb) WHERE id = :id',
        { id: master, meta: metaText });

      const res = await getAsset(master);
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('PANEL_SPOTS_UNREADABLE');
      expect(res.body.error).toMatch(/left exactly as it is/);

      // And the stored row is untouched by the attempt.
      const [[row]] = await sequelize.query('SELECT metadata::text AS meta FROM assets WHERE id = :id',
        { replacements: { id: master } });
      expect(JSON.parse(row.meta)).toEqual(JSON.parse(metaText));
    });

    test('an overlay that is NOT the stats panel is refused, so this cannot start one', async () => {
      await type('start_button');
      const plain = await asset('start_button');
      const res = await getAsset(plain);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_A_PANEL');
      // And nothing was written to it.
      const [[row]] = await sequelize.query("SELECT metadata ? 'stats_panel' AS designated FROM assets WHERE id = :id",
        { replacements: { id: plain } });
      expect(row.designated).toBe(false);
    });

    test('another show\'s asset, a retired one and an episode-level one are all 404', async () => {
      const other = uuid();
      await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:id, :n, :n, NOW(), NOW())',
        { id: other, n: `b3-other-${tag}` });
      try {
        const [[foreign]] = await sequelize.query(
          `INSERT INTO assets (id, name, asset_type, show_id, s3_url_processed, metadata, created_at, updated_at)
           VALUES (gen_random_uuid(), 'UI Overlay: stats_art', 'UI_OVERLAY', :other, 'https://x/o.png', CAST(:meta AS jsonb), NOW(), NOW())
           RETURNING id`,
          { replacements: { other, meta: JSON.stringify({ overlay_type: 'stats_art', stats_panel: { spots: SPOTS } }) } });
        expect((await getAsset(foreign.id)).status).toBe(404);
      } finally {
        await run('DELETE FROM assets WHERE show_id = :id', { id: other });
        await run('DELETE FROM shows WHERE id = :id', { id: other });
      }

      await type('stats_art');
      const retired = await asset('stats_art', { designate: true });
      await run('UPDATE assets SET deleted_at = NOW() WHERE id = :id', { id: retired });
      expect((await getAsset(retired)).status).toBe(404);

      const perEpisode = await asset('stats_art', { designate: true, episode: episodeId });
      expect((await getAsset(perEpisode)).status).toBe(404);
    });

    test('a non-uuid asset id is a 400, not a database error', async () => {
      const res = await getAsset('not-a-uuid');
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('BAD_ASSET_ID');
    });

    test('the episode routes are not shadowed by this one', async () => {
      // `/:assetId` is registered last, and "episode" is not a uuid, so
      // /stats-panel/episode/:episodeId still reaches episodePanel. Without a
      // designation that is a NO_PANEL 404 -- which is episodePanel speaking,
      // not this route.
      const res = await request(app)
        .get(`/api/v1/ui-overlays/${show}/stats-panel/episode/${episodeId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NO_PANEL');
    });

    test('a non-ADMIN is refused', async () => {
      const viewer = TokenService.generateTokenPair({
        id: `b3-viewer-${tag}`, email: 'v@b3.dev', name: 'V', groups: ['VIEWER'], role: 'VIEWER',
      }).accessToken;
      await type('stats_art');
      const master = await asset('stats_art', { designate: true });
      expect((await getAsset(master, viewer)).status).toBe(403);
      // Unauthenticated too.
      const anon = await request(app).get(`/api/v1/ui-overlays/${show}/stats-panel/${master}`);
      expect([401, 403]).toContain(anon.status);
    });

    test('reading it changes nothing: not the boxes, not the artwork, not another designation', async () => {
      await type('stats_art');
      const master = await asset('stats_art', { designate: true });
      const orphan = await asset('legacy_panel_art', { designate: true });
      const snapshot = async () => sequelize.query(
        `SELECT id, metadata::text AS meta, s3_url_processed, s3_url_raw, deleted_at
           FROM assets WHERE show_id = :show ORDER BY id`,
        { replacements: { show }, type: sequelize.QueryTypes.SELECT });
      const before = await snapshot();
      expect((await getAsset(master)).status).toBe(200);
      expect((await getAsset(orphan)).status).toBe(200);
      expect(await snapshot()).toEqual(before);
      // Still two designations: reading one did not clear or move the other.
      expect((await list()).stats_panel_designations.map((d) => d.asset_id).sort())
        .toEqual([master, orphan].sort());
    });

    test('an off-list master that is the show\'s ONLY designation opens, edits and saves', async () => {
      // The ordinary legacy case: one designation, on artwork that is not a
      // card. Open it, move a box, save it to that asset.
      const orphan = await asset('legacy_panel_art', { designate: true });
      const opened = (await getAsset(orphan)).body.data;
      expect(opened.stats_panel.spots).toEqual(SPOTS);

      const moved = opened.stats_panel.spots.map((sp) => ({ ...sp, x: sp.x + 5 }));
      const put = await request(app)
        .put(`/api/v1/ui-overlays/${show}/stats-panel/${orphan}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ spots: moved });
      expect(put.status).toBe(200);
      expect((await getAsset(orphan)).body.data.stats_panel.spots).toEqual(moved);

      // The artwork itself is untouched, and it is still the one designation.
      const [[row]] = await sequelize.query(
        'SELECT s3_url_processed, s3_url_raw, deleted_at FROM assets WHERE id = :id', { replacements: { id: orphan } });
      expect(row).toEqual({ s3_url_processed: 'https://example.invalid/legacy_panel_art.png', s3_url_raw: null, deleted_at: null });
      expect((await list()).stats_panel_designations.map((d) => d.asset_id)).toEqual([orphan]);
    });

    test('in a legacy CONFLICT, opening works but saving is still refused by the existing rule', async () => {
      // Found by a test of mine that assumed otherwise. saveSpots refuses
      // when any OTHER asset in the show holds a designation (#3982), so
      // while a show has two, neither can be saved -- including through this
      // new path. That is requirement 9 holding, not a gap in it: the
      // producer is told to clear the one they do not want first, and the
      // existing message says exactly that.
      await type('stats_art');
      const onCard = await asset('stats_art', { designate: true });
      const orphan = await asset('legacy_panel_art', { designate: true });

      // Both open and report their own real boxes.
      expect((await getAsset(onCard)).body.data.stats_panel.spots).toEqual(SPOTS);
      const opened = (await getAsset(orphan)).body.data;
      expect(opened.stats_panel.spots).toEqual(SPOTS);

      const moved = opened.stats_panel.spots.map((sp) => ({ ...sp, x: sp.x + 5 }));
      const refused = await request(app)
        .put(`/api/v1/ui-overlays/${show}/stats-panel/${orphan}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ spots: moved });
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('PANEL_ALREADY_SET');
      expect(refused.body.error).toMatch(/No longer the stats panel/);

      // Nothing moved, on either of them.
      expect((await getAsset(orphan)).body.data.stats_panel.spots).toEqual(SPOTS);
      expect((await getAsset(onCard)).body.data.stats_panel.spots).toEqual(SPOTS);

      // Clear the other, and the same save now goes through: the rule is
      // about how many are live, not about which asset is being edited.
      const cleared = await request(app)
        .put(`/api/v1/ui-overlays/${show}/stats-panel/${onCard}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ spots: null });
      expect(cleared.status).toBe(200);
      const put = await request(app)
        .put(`/api/v1/ui-overlays/${show}/stats-panel/${orphan}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ spots: moved });
      expect(put.status).toBe(200);
      expect((await getAsset(orphan)).body.data.stats_panel.spots).toEqual(moved);
    });
  });

  // ── #3992 part C: the conflict, reported and never refused ────────────
  describe('conflict reporting on the episode replies', () => {
    const { episodePanel, panelState, findPanel } = require('../../src/services/statsPanelService');
    const models = require('../../src/models');

    test('one designation: count 1, conflict false, and the effective master named', async () => {
      await type('stats_art');
      const master = await asset('stats_art', { designate: true });
      const ep = await episodePanel(models, show, episodeId);
      expect(ep.designation_count).toBe(1);
      expect(ep.designation_conflict).toBe(false);
      expect(ep.effective_master_asset_id).toBe(master);
      // panelState says the same, from the same resolution.
      const st = await panelState(models, show, episodeId, '1080p');
      expect(st.designation_count).toBe(1);
      expect(st.designation_conflict).toBe(false);
      expect(st.effective_master_asset_id).toBe(master);
    });

    test('two designations: count 2, conflict true, and the episode still reads', async () => {
      await type('stats_art');
      const a = await asset('stats_art', { designate: true });
      const b = await asset('stats_art', { designate: true, variant: 'alt' });
      const expected = (await findPanel(sequelize, show)).asset_id;
      expect([a, b]).toContain(expected);

      const ep = await episodePanel(models, show, episodeId);
      expect(ep.designation_count).toBe(2);
      expect(ep.designation_conflict).toBe(true);
      expect(ep.effective_master_asset_id).toBe(expected);
      // The episode is STILL returned: reporting, not refusing.
      expect(ep.panel.url).toBeTruthy();
      expect(ep.spots).toHaveLength(SPOTS.length);

      const st = await panelState(models, show, episodeId, '1080p');
      expect(st.designation_count).toBe(2);
      expect(st.designation_conflict).toBe(true);
      expect(st.effective_master_asset_id).toBe(expected);
      expect(st.state).toBe('missing');          // no panel made yet, as before
    });

    test('reads and PNG rendering are unaffected by a conflict', async () => {
      // Evoni, 2026-12-02: the first version of this accepted 500 for the
      // PNG, which tolerates the very failure it was meant to rule out. The
      // masters here are real drawable PNGs as data: URLs, so renderPng
      // genuinely draws and a 200 means the renderer ran during a conflict.
      const art = drawableBand();
      await type('stats_art');
      const a = await asset('stats_art', { designate: true, url: art });
      const b = await asset('stats_art', { designate: true, variant: 'alt', url: art });
      const expected = (await findPanel(sequelize, show)).asset_id;
      expect([a, b]).toContain(expected);

      const auth = (p) => request(app).get(p).set('Authorization', `Bearer ${token}`);
      const base = `/api/v1/ui-overlays/${show}/stats-panel/episode/${episodeId}`;

      const read = await auth(base);
      expect(read.status).toBe(200);
      expect(read.body.data.designation_conflict).toBe(true);
      expect(read.body.data.designation_count).toBe(2);

      const state = await auth(`${base}/state`);
      expect(state.status).toBe(200);
      expect(state.body.data.designation_count).toBe(2);
      expect(state.body.data.effective_master_asset_id).toBe(expected);

      // The PNG really renders: not 409, not 500 -- a PNG, by its signature.
      const png = await auth(`${base}/png?size=1080p`);
      expect(png.status).toBe(200);
      expect(png.headers['content-type']).toMatch(/image\/png/);
      expect(png.body.length).toBeGreaterThan(1000);
      expect(Buffer.from(png.body).slice(0, 8))
        .toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    });

    test('the same PNG route renders with ONE designation, so the conflict is not the variable', async () => {
      // The control for the test above. If a conflict broke rendering these
      // two would differ; if rendering were broken regardless, both would
      // fail and the test above would prove nothing.
      const art = drawableBand();
      await type('stats_art');
      await asset('stats_art', { designate: true, url: art });
      const one = await request(app)
        .get(`/api/v1/ui-overlays/${show}/stats-panel/episode/${episodeId}/png?size=1080p`)
        .set('Authorization', `Bearer ${token}`);
      expect(one.status).toBe(200);
      expect(one.headers['content-type']).toMatch(/image\/png/);
      expect(one.body.length).toBeGreaterThan(1000);
    });

    test('POST generate: whatever stops it here is storage, never the conflict', async () => {
      // The infrastructure limitation, separated from the behaviour under
      // test. generatePanel writes the PNG to S3, which this suite does not
      // stand in for, so a successful generation cannot be proven here. What
      // CAN be proven is that nothing conflict-related refuses it.
      //
      // Successful generation DURING a conflict is proven at the service
      // level, where the S3 stub already exists:
      // tests/unit/services/statsPanelPersistence.test.js, "a conflict does
      // not stop a panel being generated".
      const art = drawableBand();
      await type('stats_art');
      await asset('stats_art', { designate: true, url: art });
      await asset('stats_art', { designate: true, variant: 'alt', url: art });
      const res = await request(app)
        .post(`/api/v1/ui-overlays/${show}/stats-panel/episode/${episodeId}/generate?size=1080p`)
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).not.toBe(409);
      expect(res.body.code).not.toBe('PANEL_ALREADY_SET');
      if (res.status !== 200) {
        // Named by its CODE, not by keyword-matching the sentence. The real
        // message here is "No storage is configured for stats panels.", which
        // a blacklist of the words "stats panel" wrongly flagged -- my first
        // version of this assertion did exactly that. The code is the fact:
        // the generation stopped at storage, which this suite does not stand
        // in for, and not at anything to do with the designation.
        expect(res.body.code).toBe('STORAGE_NOT_CONFIGURED');
      }
    });

    test('zero designations keeps NO_PANEL, not a conflict reply', async () => {
      await type('stats_art');
      await asset('stats_art');                      // present, undesignated
      await expect(episodePanel(models, show, episodeId)).rejects.toMatchObject({ code: 'NO_PANEL', status: 404 });
      await expect(panelState(models, show, episodeId, '1080p')).rejects.toMatchObject({ code: 'NO_PANEL' });
      const res = await request(app)
        .get(`/api/v1/ui-overlays/${show}/stats-panel/episode/${episodeId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NO_PANEL');
    });

    test('retired and episode-level designations are not counted', async () => {
      await type('stats_art');
      const live = await asset('stats_art', { designate: true });
      const retired = await asset('stats_art', { designate: true, variant: 'gone' });
      await run('UPDATE assets SET deleted_at = NOW() WHERE id = :id', { id: retired });
      await asset('stats_art', { designate: true, episode: episodeId });   // episode-level

      const ep = await episodePanel(models, show, episodeId);
      expect(ep.designation_count).toBe(1);
      expect(ep.designation_conflict).toBe(false);
      expect(ep.effective_master_asset_id).toBe(live);
      // The count matches the inventory, which uses the same predicate.
      expect((await list()).stats_panel_designations).toHaveLength(1);
    });

    test('another show\'s designations are not counted', async () => {
      await type('stats_art');
      const mine = await asset('stats_art', { designate: true });
      const other = uuid();
      await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:id, :n, :n, NOW(), NOW())',
        { id: other, n: `pc-other-${tag}` });
      try {
        await run(
          `INSERT INTO assets (id, name, asset_type, show_id, s3_url_processed, metadata, created_at, updated_at)
           VALUES (gen_random_uuid(), 'UI Overlay: stats_art', 'UI_OVERLAY', :other, 'https://x/o.png', CAST(:meta AS jsonb), NOW(), NOW())`,
          { other, meta: JSON.stringify({ overlay_type: 'stats_art', stats_panel: { spots: SPOTS } }) });
        const ep = await episodePanel(models, show, episodeId);
        expect(ep.designation_count).toBe(1);
        expect(ep.effective_master_asset_id).toBe(mine);
      } finally {
        await run('DELETE FROM assets WHERE show_id = :id', { id: other });
        await run('DELETE FROM shows WHERE id = :id', { id: other });
      }
    });

    test('the effective master is the resolved MASTER, never the generated panel', async () => {
      // The identity distinction, pinned. effective_master_asset_id comes
      // from findPanel; panelState.panel.asset_id is the kept generated
      // panel; provenance.master_asset_id is the master that drew it.
      await type('stats_art');
      const master = await asset('stats_art', { designate: true });
      const gen = await asset('stats_panel_generated', { episode: episodeId });
      await run('UPDATE episodes SET stats_panel_asset_id = :gen WHERE id = :ep', { gen, ep: episodeId });

      const st = await panelState(models, show, episodeId, '1080p');
      expect(st.effective_master_asset_id).toBe(master);
      expect(st.panel?.asset_id).toBe(gen);
      expect(st.effective_master_asset_id).not.toBe(st.panel?.asset_id);
    });

    test('the count rides on ONE query: findPanel still issues a single statement', async () => {
      await type('stats_art');
      await asset('stats_art', { designate: true });
      await asset('stats_art', { designate: true, variant: 'alt' });
      const spy = jest.spyOn(sequelize, 'query');
      try {
        const panel = await findPanel(sequelize, show);
        expect(panel.designation_count).toBe(2);
        expect(spy).toHaveBeenCalledTimes(1);
      } finally {
        spy.mockRestore();
      }
    });

    /** Every asset row in the show, for proving a refusal wrote nothing. */
    const assetRows = () => sequelize.query(
      'SELECT id, metadata::text AS meta, s3_url_processed, s3_url_raw, deleted_at FROM assets WHERE show_id = :show ORDER BY id',
      { replacements: { show }, type: sequelize.QueryTypes.SELECT });

    test('the 409 is accurate with ONE existing master, which is the ordinary case', async () => {
      // Evoni, 2026-12-02. This guard fires whenever any OTHER asset holds a
      // designation, so the common case is a show with exactly one master and
      // a producer designating a second. A message asserting the show already
      // has several would be false here -- which an earlier rewording of mine
      // was.
      await type('stats_art');
      const held = await asset('stats_art', { designate: true });
      const second = await asset('stats_art', { variant: 'alt' });
      expect((await list()).stats_panel_designations).toHaveLength(1);   // exactly one, before
      const before = await assetRows();

      const res = await request(app)
        .put(`/api/v1/ui-overlays/${show}/stats-panel/${second}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ spots: SPOTS });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('PANEL_ALREADY_SET');
      // True when there is one: "another picture", not "more than one".
      expect(res.body.error).toMatch(/Another picture is already marked as the stats panel/);
      expect(res.body.error).not.toMatch(/more than one/i);
      // It names the control the producer can actually see, and says the
      // configuration survives.
      expect(res.body.error).toMatch(/No longer the stats panel/);
      expect(res.body.error).toMatch(/Overlays page/);
      expect(res.body.error).toMatch(/keeps the pictures and their number boxes/);
      // And it no longer tells them to open the other one first.
      expect(res.body.error).not.toMatch(/Open that one/);

      // Nothing moved: not the held designation, not the refused asset.
      expect(await assetRows()).toEqual(before);
      expect((await list()).stats_panel_designations.map((d) => d.asset_id)).toEqual([held]);
    });

    test('the same 409 reads correctly in a legacy conflict, and still writes nothing', async () => {
      await type('stats_art');
      const a = await asset('stats_art', { designate: true });
      const b = await asset('stats_art', { designate: true, variant: 'alt' });
      const third = await asset('stats_art', { variant: 'another' });
      expect((await list()).stats_panel_designations).toHaveLength(2);
      const before = await assetRows();

      const res = await request(app)
        .put(`/api/v1/ui-overlays/${show}/stats-panel/${third}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ spots: SPOTS });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('PANEL_ALREADY_SET');
      // "picture or pictures" covers this case without claiming a count.
      expect(res.body.error).toMatch(/the other designated picture or pictures/);
      // Both existing designations survive, and so does the refused asset.
      expect(await assetRows()).toEqual(before);
      expect((await list()).stats_panel_designations.map((d) => d.asset_id).sort()).toEqual([a, b].sort());
    });

    test('reporting a conflict writes nothing: no artwork, boxes or designation moves', async () => {
      await type('stats_art');
      await asset('stats_art', { designate: true });
      await asset('stats_art', { designate: true, variant: 'alt' });
      const snapshot = async () => sequelize.query(
        `SELECT id, metadata::text AS meta, s3_url_processed, s3_url_raw, deleted_at
           FROM assets WHERE show_id = :show ORDER BY id`,
        { replacements: { show }, type: sequelize.QueryTypes.SELECT });
      const before = await snapshot();
      await episodePanel(models, show, episodeId);
      await panelState(models, show, episodeId, '1080p');
      expect(await snapshot()).toEqual(before);
    });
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
