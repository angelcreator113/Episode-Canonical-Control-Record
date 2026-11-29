/**
 * E3 (Evoni, 2026-11-29): GET /edit/sources also answers with
 * `images_unresolved` — the pictures this edit names that resolve to
 * nothing — and `can_place`, the kinds the edit can hold.
 *
 * Why it exists: `images` holds what the render will draw, and
 * overlayImages.imageRowsFor drops a row that is soft-deleted, belongs to
 * another show, or belongs to another episode. Comparing a placement against
 * `images` alone therefore reports a BROKEN placement as "not placed", which
 * is the opposite of the truth: the item is there and the render will draw
 * nothing. So the unresolved ids come back on their own.
 *
 * What this proves:
 *   1 a retired picture that is still placed is unresolved, with its reason;
 *   2 another show's picture gives its id and reason and NOTHING else — no
 *     name, no url (Evoni, 2026-11-29);
 *   3 another episode's picture is unresolved, named, same show;
 *   4 an asset row that is gone entirely reads not_found;
 *   5 a healthy placement is in `images` and not in `images_unresolved`;
 *   6 the fields are always present, so nothing placed is [] and never a
 *     missing field;
 *   7 unresolved placements do not depend on the script: the episode here has
 *     no script at all and they are still reported;
 *   8 can_place: `overlay` yes once C1b has run, `phone_screen` and
 *     `gameplay_action` no, because addItem refuses them (Gate 2b);
 *   9 this read writes nothing: the edit rows and the asset rows are
 *     untouched by asking.
 */
jest.unmock('uuid');

const crypto = require('crypto');
const Sequelize = require('sequelize');
const models = require('../../src/models');
const svc = require('../../src/services/episodeEditService');
const { existingWork, placeableKinds } = require('../../src/services/editSourcesService');
const c1b = require('../../src/migrations/20261102120000-add-episode-edit-c1b-kinds');

const { sequelize } = models;
const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const uuid = () => crypto.randomUUID();
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const EDIT_TABLES = ['edit_versions', 'timeline_audio_items', 'timeline_items', 'episode_pip_visibility',
  'episode_pip_settings', 'episode_prime_segments', 'episode_scene_clips', 'episode_beat_production', 'episode_edit_state'];

(shouldSkip ? describe.skip : describe)('E3: unresolved placements and placement capability (Postgres)', () => {
  const showA = uuid();
  const showB = uuid();
  const episodes = [];
  const assets = [];
  const USER = 'test-e3-admin';
  let flag;

  const image = async ({ show = showA, episode = null, name = 'Title overlay' } = {}) => {
    const id = uuid();
    assets.push(id);
    await run(`INSERT INTO assets (id, name, asset_type, asset_role, show_id, episode_id, s3_key_raw, s3_url_raw,
        s3_url_processed, content_type, width, height, file_size_bytes, created_at, updated_at)
      VALUES (:id, :name, 'UI_OVERLAY', 'title_overlay', :show, :episode, :key, :rawUrl, :proc,
        'image/png', 1920, 1080, 4242, NOW(), NOW())`,
    { id, name, show, episode, key: `overlays/${id}.png`,
      rawUrl: `https://example.invalid/${id}-raw.png`,
      proc: `https://example.invalid/${id}-processed.png` });
    return id;
  };

  const world = async (show = showA) => {
    const ep = uuid();
    episodes.push(ep);
    await run(`INSERT INTO episodes (id, show_id, title, episode_number, status, script_content, created_at, updated_at)
      VALUES (:ep, :show, 'E3 unresolved', :n, 'draft', '', NOW(), NOW())`, { ep, show, n: 9700 + episodes.length });
    return { ep, show };
  };

  const rev = async (ep) => (await svc.loadEdit(sequelize, { episodeId: ep })).edit_revision;
  const place = async (ep, assetId) => svc.addItem(sequelize, {
    episodeId: ep, editRevision: await rev(ep), userId: USER,
    body: { kind: 'overlay', anchor_kind: 'edit_start', offset_ms: 0, duration_ms: 2000, values: { asset_id: assetId } },
  });
  const sources = (ep) => existingWork(sequelize, { episodeId: ep });

  beforeAll(async () => {
    flag = process.env.EPISODE_EDIT;
    process.env.EPISODE_EDIT = 'on';
    await c1b.up(sequelize.getQueryInterface(), Sequelize);
    for (const [id, n] of [[showA, 'e3-a'], [showB, 'e3-b']]) {
      await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:id, :n, :n, NOW(), NOW())', { id, n: `${n}-${id.slice(0, 8)}` });
    }
  });

  afterAll(async () => {
    process.env.EPISODE_EDIT = flag;
    if (episodes.length) {
      const e = { e: episodes };
      for (const table of EDIT_TABLES) await run(`DELETE FROM ${table} WHERE episode_id IN (:e)`, e);
      await run('DELETE FROM episodes WHERE id IN (:e)', e);
    }
    if (assets.length) await run('DELETE FROM assets WHERE id IN (:a)', { a: assets });
    await run('DELETE FROM shows WHERE id IN (:s)', { s: [showA, showB] });
    await sequelize.close();
  });

  // ── 1 · retired beneath a live placement ────────────────────────────────
  test('a retired picture that is still placed is unresolved, and says so', async () => {
    const w = await world();
    const a = await image({ episode: w.ep, name: 'Episode title' });
    await place(w.ep, a);
    expect((await sources(w.ep)).images.map((i) => i.id)).toEqual([a]);

    await run('UPDATE assets SET deleted_at = NOW() WHERE id = :a', { a });
    const after = await sources(w.ep);
    expect(after.images).toEqual([]);                       // the render draws nothing
    expect(after.images_unresolved).toEqual([{ id: a, reason: 'retired', name: 'Episode title' }]);
  });

  // ── 2 · another show's asset gives nothing of its own ───────────────────
  test("another show's picture is reported by id and reason only — no name, no url", async () => {
    const w = await world();
    const a = await image({ episode: w.ep, name: 'Secret other-show artwork' });
    await place(w.ep, a);
    // The asset moves to another show (how a placement really breaks).
    await run('UPDATE assets SET show_id = :showB, episode_id = NULL WHERE id = :a', { a, showB });

    const after = await sources(w.ep);
    expect(after.images).toEqual([]);
    expect(after.images_unresolved).toEqual([{ id: a, reason: 'wrong_show', name: null }]);
    // Nothing of the other show's asset leaks into the answer.
    expect(JSON.stringify(after)).not.toContain('Secret other-show artwork');
    expect(JSON.stringify(after)).not.toContain(`${a}-processed.png`);
  });

  // ── 3 · another episode's asset, same show ──────────────────────────────
  test("another episode's picture is unresolved, and may be named (same show)", async () => {
    const w = await world();
    const other = await world();
    const a = await image({ episode: null, name: 'Shared screen' });
    await place(w.ep, a);
    await run('UPDATE assets SET episode_id = :other WHERE id = :a', { a, other: other.ep });

    const after = await sources(w.ep);
    expect(after.images).toEqual([]);
    expect(after.images_unresolved).toEqual([{ id: a, reason: 'wrong_episode', name: 'Shared screen' }]);
  });

  // ── 4 · the row is gone entirely ────────────────────────────────────────
  test('a placement whose asset row no longer exists reads not_found', async () => {
    const w = await world();
    const a = await image({ episode: w.ep });
    await place(w.ep, a);
    await run('DELETE FROM assets WHERE id = :a', { a });

    const after = await sources(w.ep);
    expect(after.images_unresolved).toEqual([{ id: a, reason: 'not_found', name: null }]);
  });

  // ── 5 · a healthy placement is in one list only ─────────────────────────
  test('a healthy placement is in images and not in images_unresolved', async () => {
    const w = await world();
    const good = await image({ episode: w.ep, name: 'Good' });
    const bad = await image({ episode: w.ep, name: 'Bad' });
    await place(w.ep, good);
    await place(w.ep, bad);
    await run('UPDATE assets SET deleted_at = NOW() WHERE id = :bad', { bad });

    const after = await sources(w.ep);
    expect(after.images.map((i) => i.id)).toEqual([good]);
    expect(after.images_unresolved.map((u) => u.id)).toEqual([bad]);
  });

  // ── 6 & 7 · always present, and nothing to do with the script ───────────
  test('the fields are always present, and do not depend on the script', async () => {
    const w = await world();
    const empty = await sources(w.ep);
    expect(empty.images).toEqual([]);
    expect(empty.images_unresolved).toEqual([]);
    expect(empty.can_place).toBeDefined();

    // This episode's script_content is '' — no cue names anything — and a
    // broken placement is still reported.
    const a = await image({ episode: w.ep, name: 'Uncued' });
    await place(w.ep, a);
    await run('UPDATE assets SET deleted_at = NOW() WHERE id = :a', { a });
    const [[row]] = await run('SELECT script_content FROM episodes WHERE id = :ep', { ep: w.ep });
    expect(row.script_content).toBe('');
    expect((await sources(w.ep)).images_unresolved.map((u) => u.id)).toEqual([a]);
  });

  // ── 8 · what the edit can hold ──────────────────────────────────────────
  test('can_place says overlay yes, phone_screen and gameplay_action no (Gate 2b)', async () => {
    const w = await world();
    expect((await sources(w.ep)).can_place).toEqual({ overlay: true, phone_screen: false, gameplay_action: false });
    expect(await placeableKinds(sequelize)).toEqual({ overlay: true, phone_screen: false, gameplay_action: false });

    // And the answer matches what addItem really does.
    await expect(svc.addItem(sequelize, {
      episodeId: w.ep, editRevision: await rev(w.ep), userId: USER,
      body: { kind: 'phone_screen', anchor_kind: 'edit_start', offset_ms: 0, values: {} },
    })).rejects.toMatchObject({ code: 'KIND_NOT_BUILT' });
  });

  // ── 9 · the read writes nothing ─────────────────────────────────────────
  test('asking changes no edit row and no asset row', async () => {
    const w = await world();
    const a = await image({ episode: w.ep });
    await place(w.ep, a);
    await run('UPDATE assets SET deleted_at = NOW() WHERE id = :a', { a });

    const counts = async () => {
      const [[items]] = await run('SELECT count(*)::int AS n FROM timeline_items WHERE episode_id = :ep', { ep: w.ep });
      const [[versions]] = await run('SELECT count(*)::int AS n FROM edit_versions WHERE episode_id = :ep', { ep: w.ep });
      const [[asset]] = await run('SELECT name, show_id, episode_id, deleted_at FROM assets WHERE id = :a', { a });
      return { items: items.n, versions: versions.n, asset };
    };
    const before = await counts();
    await sources(w.ep);
    await sources(w.ep);
    expect(await counts()).toEqual(before);
  });
});
