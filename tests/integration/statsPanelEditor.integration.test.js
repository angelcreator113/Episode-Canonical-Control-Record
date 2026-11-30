/**
 * The generated stats panel and the Video Editor, together (Phase 3; Evoni,
 * 2026-11-30), against the test database and the real Editor, asset,
 * snapshot and manifest paths.
 *
 * The ten proofs Evoni asked for, in her order. 1, 9 and 10 also have their
 * own front-end tests (editorGraphics, episodeEditApiGraphics,
 * StatsPanelState); what is proved here is the server's half of each.
 *
 *   1  a current panel is what the catalogue's source reports
 *   2  absent, outdated, retired and wrongly-owned panels are all safe
 *   3  addItem places it as kind = 'overlay'
 *   4  updateItem substitutes it and keeps timing, anchor, layout, fit, layer
 *   5  another episode's panel is refused
 *   6  save and restore keep the historical asset id
 *   7  an older panel a saved version names stays resolvable after a newer one
 *   8  the manifest resolves the PNG with its hash and its transparency
 *   9  an outdated panel changes no placement by itself
 *  10  a failed state read is not a confirmed absence
 *
 * S3 is the only thing stood in for: the store is a map, so the generator's
 * content-addressed write runs for real without leaving the machine. The
 * database, the Editor and the manifest are the real ones.
 */
jest.unmock('uuid');

jest.mock('@aws-sdk/client-s3', () => {
  const store = new Map();
  class NoSuchKey extends Error { constructor() { super('missing'); this.name = 'NoSuchKey'; this.$metadata = { httpStatusCode: 404 }; } }
  class PutObjectCommand { constructor(input) { this.input = input; this.kind = 'put'; } }
  class GetObjectCommand { constructor(input) { this.input = input; this.kind = 'get'; } }
  class S3Client {
    async send(cmd) {
      if (cmd.kind === 'put') {
        if (store.has(cmd.input.Key) && cmd.input.IfNoneMatch === '*') {
          const e = new Error('taken'); e.name = 'PreconditionFailed'; e.$metadata = { httpStatusCode: 412 }; throw e;
        }
        store.set(cmd.input.Key, Buffer.from(cmd.input.Body));
        return {};
      }
      if (!store.has(cmd.input.Key)) throw new NoSuchKey();
      const buf = store.get(cmd.input.Key);
      return { Body: (async function* gen() { yield buf; }()) };
    }
  }
  return { S3Client, PutObjectCommand, GetObjectCommand, __store: store };
});

const crypto = require('crypto');
const Sequelize = require('sequelize');
const models = require('../../src/models');
const svc = require('../../src/services/episodeEditService');
const stats = require('../../src/services/statsPanelService');
const { manifestOf } = require('../../src/services/renderManifestService');
const c1b = require('../../src/migrations/20261102120000-add-episode-edit-c1b-kinds');

const { sequelize } = models;
const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const uuid = () => crypto.randomUUID();
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const rows = async (sql, replacements = {}) => (await run(sql, replacements))[0];
const EDIT_TABLES = ['edit_versions', 'timeline_audio_items', 'timeline_items', 'episode_pip_visibility',
  'episode_pip_settings', 'episode_prime_segments', 'episode_scene_clips', 'episode_beat_production', 'episode_edit_state'];

/** A band like the real master: the design, with clear space around it, so the drawing keeps its alpha. */
function bandDataUrl(fill, w = 192, h = 22) {
  const { createCanvas } = require('canvas');
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = fill;
  ctx.fillRect(Math.round(w * 0.08), Math.round(h * 0.09), Math.round(w * 0.84), Math.round(h * 0.82));
  return `data:image/png;base64,${c.toBuffer('image/png').toString('base64')}`;
}

const SPOTS = [
  { id: 'c', stat: 'coins', x: 10, y: 20, w: 25, h: 60, icon: 'coin_icon', color: '#FFFFFF' },
  { id: 'r', stat: 'reputation', x: 45, y: 20, w: 20, h: 60, icon: null, color: null },
];

(shouldSkip ? describe.skip : describe)('The generated stats panel in the Video Editor (Phase 3, Postgres)', () => {
  const showA = uuid();
  const showB = uuid();
  const USER = 'test-stats-phase3';
  const episodes = [];
  const extraAssets = [];
  let masterA = null;
  const flag = process.env.EPISODE_EDIT;
  const bucket = process.env.S3_PRIMARY_BUCKET;

  beforeAll(async () => {
    process.env.EPISODE_EDIT = 'on';
    process.env.S3_PRIMARY_BUCKET = 'phase3-test-bucket';
    await c1b.up(sequelize.getQueryInterface(), Sequelize);
    for (const [id, n] of [[showA, 'sp3-a'], [showB, 'sp3-b']]) {
      await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:id, :n, :n, NOW(), NOW())',
        { id, n: `${n}-${id.slice(0, 8)}` });
      // Lala's numbers, so statsAt has something to read for both shows.
      await run(`INSERT INTO character_state (id, show_id, character_key, coins, reputation, brand_trust, influence, stress, created_at, updated_at)
                 VALUES (:id, :show, 'lala', 600, 5, 3, 4, 2, NOW(), NOW())`, { id: uuid(), show: id });
      await run(`INSERT INTO financial_transactions (id, show_id, episode_id, type, category, amount, status)
                 VALUES (:id, :show, NULL, 'income', 'test', 500, 'executed')`, { id: uuid(), show: id });
    }
    masterA = await master(showA);
    await master(showB);
  });

  afterAll(async () => {
    process.env.EPISODE_EDIT = flag;
    if (bucket === undefined) delete process.env.S3_PRIMARY_BUCKET; else process.env.S3_PRIMARY_BUCKET = bucket;
    if (episodes.length) {
      const e = { e: episodes };
      for (const table of EDIT_TABLES) await run(`DELETE FROM ${table} WHERE episode_id IN (:e)`, e);
    }
    for (const show of [showA, showB]) {
      await run('DELETE FROM assets WHERE show_id = :show', { show });
      await run('DELETE FROM character_state_history WHERE show_id = :show', { show });
      await run('DELETE FROM character_state WHERE show_id = :show', { show });
      await run('DELETE FROM financial_transactions WHERE show_id = :show', { show });
      await run('DELETE FROM episodes WHERE show_id = :show', { show });
      await run('DELETE FROM shows WHERE id = :show', { show });
    }
    await sequelize.close();
  });

  /** The show's panel art and its coin icon, as Assets → Overlays leaves them. */
  async function master(show, art = '#102030') {
    const panel = uuid();
    const coin = uuid();
    await run(`INSERT INTO assets (id, name, asset_type, show_id, s3_url_processed, metadata, created_at, updated_at)
      VALUES (:panel, 'UI Overlay: Stats panel', 'UI_OVERLAY', :show, :art,
              CAST(:pmeta AS jsonb), NOW(), NOW()),
             (:coin, 'UI Overlay: Coin icon', 'UI_OVERLAY', :show, :icon,
              '{"overlay_type":"coin_icon","overlay_category":"production"}'::jsonb, NOW(), NOW())`,
    {
      panel, coin, show, art: bandDataUrl(art), icon: bandDataUrl('#B8962E', 16, 16),
      pmeta: JSON.stringify({ overlay_type: 'stats_art', overlay_category: 'production', stats_panel: { spots: SPOTS } }),
    });
    return { panel, coin };
  }

  /** An episode with an edit ready to take items, and a beat with a length. */
  const world = async (show = showA) => {
    const ep = uuid();
    episodes.push(ep);
    await run(`INSERT INTO episodes (id, show_id, title, episode_number, status, script_content, created_at, updated_at)
      VALUES (:ep, :show, 'Panel', :n, 'draft', '', NOW(), NOW())`, { ep, show, n: 9800 + episodes.length });
    await run(`INSERT INTO character_state_history (id, show_id, character_key, episode_id, source, deltas_json, state_after_json, created_at)
      VALUES (:id, :show, 'lala', :ep, 'computed', '{"reputation":1}'::jsonb, '{"reputation":3,"influence":2}'::jsonb, NOW())`,
    { id: uuid(), show, ep });
    const w = { ep, show };
    await svc.setBeatDuration(sequelize, await as(ep, { beatNumber: 1, durationMs: 4000 }));
    return w;
  };

  const rev = async (ep) => (await svc.loadEdit(sequelize, { episodeId: ep })).edit_revision;
  async function as(ep, extra = {}) { return { episodeId: ep, editRevision: await rev(ep), userId: USER, ...extra }; }
  const add = async (ep, body) => svc.addItem(sequelize, await as(ep, { body: { anchor_kind: 'edit_start', offset_ms: 0, ...body } }));
  const update = async (ep, itemId, body) => svc.updateItem(sequelize, await as(ep, { itemId, body }));
  const itemsOf = async (ep) => (await svc.loadEdit(sequelize, { episodeId: ep })).edit.items;
  const gen = (w, size = '1080p') => stats.generatePanel(models, { showId: w.show, episodeId: w.ep, size });

  // ── 1 · the catalogue's source ──────────────────────────────────────────
  test('1. a generated panel is what the catalogue reads: the episode-scoped asset, current', async () => {
    const w = await world();
    expect(await stats.panelState(models, w.show, w.ep, '1080p')).toMatchObject({ state: 'missing', current: false, panel: null });

    const made = await gen(w);
    expect(made.created).toBe(true);
    const state = await stats.panelState(models, w.show, w.ep, '1080p');
    expect(state).toMatchObject({ state: 'current', current: true });
    expect(state.panel.asset_id).toBe(made.panel.asset_id);
    expect(state.panel.url).toMatch(/^https:\/\/phase3-test-bucket\.s3\./);

    // It really is this episode's own asset, so the Editor's ownership rule
    // lets this episode place it and no other.
    const [row] = await rows('SELECT show_id, episode_id, asset_type, deleted_at FROM assets WHERE id = :id', { id: made.panel.asset_id });
    expect(row).toMatchObject({ show_id: w.show, episode_id: w.ep, asset_type: 'UI_OVERLAY', deleted_at: null });
  });

  // ── 2 · absent, outdated, retired, wrongly owned ────────────────────────
  test('2. absent, outdated and retired panels each read safely', async () => {
    const w = await world();
    // Absent.
    expect(await stats.panelState(models, w.show, w.ep, '1080p')).toMatchObject({ state: 'missing', panel: null });
    const made = await gen(w);

    // Outdated: the master is re-saved, which the comparator sees.
    await run("UPDATE assets SET s3_url_processed = :art, updated_at = NOW() WHERE id = :id", { art: bandDataUrl('#445566'), id: masterA.panel });
    const outdated = await stats.panelState(models, w.show, w.ep, '1080p');
    expect(outdated).toMatchObject({ state: 'outdated', current: false });
    expect(outdated.panel.asset_id).toBe(made.panel.asset_id);
    expect(outdated.reason).toMatch(/changed since this panel was made/i);

    // Retired: the pointer survives the row, and reads as no panel rather
    // than as a panel nobody can draw. (No foreign key, by design.)
    await run('UPDATE assets SET deleted_at = NOW() WHERE id = :id', { id: made.panel.asset_id });
    expect(await stats.panelState(models, w.show, w.ep, '1080p')).toMatchObject({ state: 'missing', panel: null });
    const [ep] = await rows('SELECT stats_panel_asset_id FROM episodes WHERE id = :ep', { ep: w.ep });
    expect(ep.stats_panel_asset_id).toBe(made.panel.asset_id);
  });

  test('2b. a panel is never read across shows or episodes', async () => {
    const a = await world(showA);
    const b = await world(showB);
    await gen(a);
    // Asking show B's episode about it finds nothing of A's.
    expect(await stats.panelState(models, b.show, b.ep, '1080p')).toMatchObject({ state: 'missing', panel: null });
    // Asking with the wrong show for A's episode is not found at all.
    await expect(stats.panelState(models, showB, a.ep, '1080p')).rejects.toMatchObject({ code: 'EPISODE_NOT_FOUND' });
  });

  // ── 3 · placed as an overlay ────────────────────────────────────────────
  test("3. addItem places the panel as kind = 'overlay'", async () => {
    const w = await world();
    const made = await gen(w);
    const r = await add(w.ep, { kind: 'overlay', duration_ms: 2000, values: { asset_id: made.panel.asset_id, layer: 3 } });
    const item = (await itemsOf(w.ep)).find((i) => i.id === r.item_id);
    expect(item.kind).toBe('overlay');
    expect(item.values.asset_id).toBe(made.panel.asset_id);
    expect(item.duration_ms).toBe(2000);
    // No new timeline kind was needed or used.
    const [k] = await rows("SELECT kind FROM timeline_items WHERE id = :id", { id: r.item_id });
    expect(k.kind).toBe('overlay');
  });

  // ── 4 · substituted, with everything else kept ──────────────────────────
  test('4. updateItem substitutes the asset and keeps timing, anchor, layout, fit and layer', async () => {
    const w = await world();
    const first = await gen(w);
    const r = await add(w.ep, {
      kind: 'overlay', duration_ms: 2500, anchor_kind: 'edit_start', offset_ms: 1200,
      values: { asset_id: first.panel.asset_id, layout: { x: 100, y: 800, w: 1720, h: 200 }, fit: 'cover', layer: 7 },
    });
    const before = (await itemsOf(w.ep)).find((i) => i.id === r.item_id);
    const [rawBefore] = await rows('SELECT anchor_kind, anchor_beat, anchor_ref, offset_ms, duration_ms FROM timeline_items WHERE id = :id', { id: r.item_id });

    // A new panel, then the substitution: only the asset is sent.
    await run("UPDATE assets SET s3_url_processed = :art, updated_at = NOW() WHERE id = :id", { art: bandDataUrl('#778899'), id: masterA.panel });
    const second = await gen(w);
    expect(second.panel.asset_id).not.toBe(first.panel.asset_id);
    await update(w.ep, r.item_id, { values: { asset_id: second.panel.asset_id } });

    const after = (await itemsOf(w.ep)).find((i) => i.id === r.item_id);
    const [rawAfter] = await rows('SELECT anchor_kind, anchor_beat, anchor_ref, offset_ms, duration_ms FROM timeline_items WHERE id = :id', { id: r.item_id });
    expect(after.values.asset_id).toBe(second.panel.asset_id);
    // Everything else is as it was, field by field.
    expect(after.values.layout).toEqual(before.values.layout);
    expect(after.values.fit).toBe('cover');
    expect(after.values.layer).toBe(7);
    expect(rawAfter).toEqual(rawBefore);
    expect(rawAfter.duration_ms).toBe(2500);
    expect(rawAfter.offset_ms).toBe(1200);
  });

  // ── 5 · another episode's asset ─────────────────────────────────────────
  test("5. another episode's panel is refused, and another show's too", async () => {
    const mine = await world(showA);
    const other = await world(showA);
    const far = await world(showB);
    const theirs = await gen(other);
    const abroad = await gen(far);

    await expect(add(mine.ep, { kind: 'overlay', duration_ms: 1000, values: { asset_id: theirs.panel.asset_id } }))
      .rejects.toMatchObject({ status: 409, code: 'WRONG_EPISODE' });
    await expect(add(mine.ep, { kind: 'overlay', duration_ms: 1000, values: { asset_id: abroad.panel.asset_id } }))
      .rejects.toMatchObject({ status: 409, code: 'WRONG_SHOW' });

    // And on a substitution, not only on the first placing.
    const ownPanel = await gen(mine);
    const r = await add(mine.ep, { kind: 'overlay', duration_ms: 1000, values: { asset_id: ownPanel.panel.asset_id } });
    await expect(update(mine.ep, r.item_id, { values: { asset_id: theirs.panel.asset_id } }))
      .rejects.toMatchObject({ status: 409, code: 'WRONG_EPISODE' });
    // The item still names its own panel: nothing was half-done.
    expect((await itemsOf(mine.ep)).find((i) => i.id === r.item_id).values.asset_id).toBe(ownPanel.panel.asset_id);
  });

  // ── 6 · saved and restored ──────────────────────────────────────────────
  test('6. saving and restoring a version keeps the historical asset id', async () => {
    const w = await world();
    const first = await gen(w);
    const r = await add(w.ep, { kind: 'overlay', duration_ms: 3000, values: { asset_id: first.panel.asset_id, layer: 2 } });
    const v = await svc.createVersion(sequelize, await as(w.ep, { name: 'with the first panel' }));

    // A newer panel, placed over the old one in the live edit.
    await run("UPDATE assets SET s3_url_processed = :art, updated_at = NOW() WHERE id = :id", { art: bandDataUrl('#aabbcc'), id: masterA.panel });
    const second = await gen(w);
    await update(w.ep, r.item_id, { values: { asset_id: second.panel.asset_id } });
    expect((await itemsOf(w.ep)).find((i) => i.id === r.item_id).values.asset_id).toBe(second.panel.asset_id);

    // The snapshot still names the first, and restoring brings it back.
    const [saved] = await rows("SELECT snapshot FROM edit_versions WHERE id = :id", { id: v.version_id });
    const snapItems = (saved.snapshot.items || []).filter((i) => i.kind === 'overlay');
    expect(snapItems.map((i) => i.values.asset_id)).toEqual([first.panel.asset_id]);

    await svc.restoreVersion(sequelize, await as(w.ep, { versionId: v.version_id }));
    expect((await itemsOf(w.ep)).find((i) => i.kind === 'overlay').values.asset_id).toBe(first.panel.asset_id);
  });

  // ── 7 · the older panel stays drawable ──────────────────────────────────
  test('7. an older panel a saved version names stays resolvable after a newer one is generated', async () => {
    const w = await world();
    const first = await gen(w);
    await add(w.ep, { kind: 'overlay', duration_ms: 3000, values: { asset_id: first.panel.asset_id } });
    await svc.createVersion(sequelize, await as(w.ep, { name: 'keeps the first panel' }));
    // Take it out of the live edit, so only the saved version names it.
    const live = (await itemsOf(w.ep)).find((i) => i.kind === 'overlay');
    await svc.removeRow(sequelize, await as(w.ep, { what: 'item', id: live.id }));

    await run("UPDATE assets SET s3_url_processed = :art, updated_at = NOW() WHERE id = :id", { art: bandDataUrl('#ccddee'), id: masterA.panel });
    const second = await gen(w);
    expect(second.created).toBe(true);
    // The saved version is what kept it: the row is still live, and said so.
    expect(second.retention.join(' ')).toMatch(/still used in the edit, so it was kept/i);
    const [old] = await rows('SELECT deleted_at FROM assets WHERE id = :id', { id: first.panel.asset_id });
    expect(old.deleted_at).toBeNull();
    // And it still resolves for drawing, by the one rule both readers use.
    const { imageRowsFor } = require('../../src/services/overlayImages');
    const resolved = await imageRowsFor(sequelize, { episodeId: w.ep, ids: [first.panel.asset_id] });
    expect(resolved.map((x) => String(x.id))).toEqual([first.panel.asset_id]);
  });

  test('7b. an unreferenced older panel is retired instead, and its file is kept', async () => {
    const w = await world();
    const first = await gen(w);
    const { __store } = require('@aws-sdk/client-s3');
    const before = __store.size;
    await run("UPDATE assets SET s3_url_processed = :art, updated_at = NOW() WHERE id = :id", { art: bandDataUrl('#eeff00'), id: masterA.panel });
    const second = await gen(w);
    const [old] = await rows('SELECT deleted_at FROM assets WHERE id = :id', { id: first.panel.asset_id });
    expect(old.deleted_at).not.toBeNull();
    expect(second.retention.join(' ')).toMatch(/retired\. Its file was not deleted/i);
    // Nothing was deleted from the store; a second object was added.
    expect(__store.size).toBe(before + 1);
  });

  // ── 8 · the manifest ────────────────────────────────────────────────────
  test('8. the manifest resolves the panel with its own hash, pinned, and knows its alpha', async () => {
    const w = await world();
    const made = await gen(w);
    const [row] = await rows('SELECT file_hash, content_type, metadata FROM assets WHERE id = :id', { id: made.panel.asset_id });
    expect(row.file_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.content_type).toBe('image/png');
    expect(row.metadata.transparent).toBe(true);
    // It is the stored PNG's own sha256, not the source fingerprint.
    const { __store } = require('@aws-sdk/client-s3');
    const key = [...__store.keys()].find((k) => k.includes(w.ep));
    expect(crypto.createHash('sha256').update(__store.get(key)).digest('hex')).toBe(row.file_hash);
    const [ep] = await rows('SELECT stats_panel_fingerprint FROM episodes WHERE id = :ep', { ep: w.ep });
    expect(row.file_hash).not.toBe(ep.stats_panel_fingerprint);

    await add(w.ep, { kind: 'overlay', duration_ms: 2000, values: { asset_id: made.panel.asset_id } });
    const saved = await svc.createVersion(sequelize, await as(w.ep, { name: 'for the manifest' }));
    const manifest = await manifestOf(sequelize, { episodeId: w.ep, versionId: saved.version_id, purpose: 'preview', range: {} });
    const asset = Object.values(manifest.assets).find((a) => a.sha256 === row.file_hash);
    expect(asset).toBeTruthy();
    expect(asset.identity).toBe('pinned');
    expect(asset.has_alpha).toBe(true);
    expect((manifest.blocking || []).filter((b) => b.code === 'asset_missing')).toEqual([]);
  });

  // ── 9 · an outdated panel changes nothing ───────────────────────────────
  test('9. an outdated panel, and even generating a new one, changes no placement', async () => {
    const w = await world();
    const first = await gen(w);
    const r = await add(w.ep, { kind: 'overlay', duration_ms: 2000, values: { asset_id: first.panel.asset_id, layer: 4 } });
    const [snapBefore] = await rows('SELECT "values", duration_ms, offset_ms, anchor_kind FROM timeline_items WHERE id = :id', { id: r.item_id });

    // The numbers move, which makes the kept panel outdated.
    await run(`INSERT INTO financial_transactions (id, show_id, episode_id, type, category, amount, status)
               VALUES (:id, :show, :ep, 'income', 'test', 777, 'executed')`, { id: uuid(), show: w.show, ep: w.ep });
    expect(await stats.panelState(models, w.show, w.ep, '1080p')).toMatchObject({ state: 'outdated' });
    // Reading the state changed nothing.
    let [now] = await rows('SELECT "values", duration_ms, offset_ms, anchor_kind FROM timeline_items WHERE id = :id', { id: r.item_id });
    expect(now).toEqual(snapBefore);

    // Nor does generating a new panel: substitution is the producer's own act.
    const second = await gen(w);
    expect(second.panel.asset_id).not.toBe(first.panel.asset_id);
    [now] = await rows('SELECT "values", duration_ms, offset_ms, anchor_kind FROM timeline_items WHERE id = :id', { id: r.item_id });
    expect(now).toEqual(snapBefore);
    expect(now.values.asset_id).toBe(first.panel.asset_id);
  });

  // ── The correction (Evoni, 2026-11-30): unverified is not absent ────────
  test('11. a failed state read places nothing and changes nothing already placed', async () => {
    const w = await world();
    const made = await gen(w);
    const r = await add(w.ep, { kind: 'overlay', duration_ms: 2000, values: { asset_id: made.panel.asset_id, layer: 5 } });
    const [before] = await rows('SELECT "values", duration_ms, offset_ms, anchor_kind, anchor_beat, anchor_ref FROM timeline_items WHERE id = :id', { id: r.item_id });
    const [epBefore] = await rows('SELECT stats_panel_asset_id, stats_panel_fingerprint FROM episodes WHERE id = :ep', { ep: w.ep });

    // The state read fails outright.
    const real = sequelize.query.bind(sequelize);
    const spy = jest.spyOn(sequelize, 'query').mockImplementation(async (sql, opts) => {
      if (String(sql).includes("jsonb_exists(metadata, 'stats_panel')")) throw new Error('connection reset');
      return real(sql, opts);
    });
    try {
      await expect(stats.panelState(models, w.show, w.ep, '1080p')).rejects.toThrow(/connection reset/);
      // A generation attempt in that state also refuses, and writes nothing.
      await expect(gen(w)).rejects.toThrow(/connection reset/);
    } finally {
      spy.mockRestore();
    }

    // The placed item is untouched, field for field, and so is the pointer.
    const [after] = await rows('SELECT "values", duration_ms, offset_ms, anchor_kind, anchor_beat, anchor_ref FROM timeline_items WHERE id = :id', { id: r.item_id });
    expect(after).toEqual(before);
    expect(after.values.asset_id).toBe(made.panel.asset_id);
    const [epAfter] = await rows('SELECT stats_panel_asset_id, stats_panel_fingerprint FROM episodes WHERE id = :ep', { ep: w.ep });
    expect(epAfter).toEqual(epBefore);
    // No panel row was invented while the state was unknown.
    const live = await rows("SELECT id FROM assets WHERE episode_id = :ep AND deleted_at IS NULL AND metadata->>'overlay_type' = 'stats_panel_generated'", { ep: w.ep });
    expect(live.map((x) => String(x.id))).toEqual([made.panel.asset_id]);
  });

  // ── 10 · a failed read is not an absence ────────────────────────────────
  test('10. a state read that fails is an error, never a confirmed missing panel', async () => {
    const w = await world();
    await gen(w);
    // The read breaks on the way to the database.
    const real = sequelize.query.bind(sequelize);
    const spy = jest.spyOn(sequelize, 'query').mockImplementation(async (sql, opts) => {
      if (String(sql).includes("jsonb_exists(metadata, 'stats_panel')")) throw new Error('connection reset');
      return real(sql, opts);
    });
    try {
      await expect(stats.panelState(models, w.show, w.ep, '1080p')).rejects.toThrow(/connection reset/);
    } finally {
      spy.mockRestore();
    }
    // It did not answer "missing", and the panel is still there afterwards.
    expect(await stats.panelState(models, w.show, w.ep, '1080p')).toMatchObject({ state: 'current', current: true });
  });
});
