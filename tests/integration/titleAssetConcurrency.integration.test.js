/**
 * S1c, the concurrency half (Evoni, 2026-11-29). Real PostgreSQL, real
 * transactions on separate connections, the real service functions.
 *
 * Three things are proved here, each of which was measured before it was
 * designed rather than reasoned about:
 *
 *  1. The episode-level gate is necessary. S1a's lock is on the asset rows,
 *     which serializes nothing when an episode has no title artwork yet: two
 *     concurrent first designs each lock an empty set, each sweep misses the
 *     other, and both stamp — leaving a live row the episode does not name.
 *     Without the gate that reproduced; with it, it does not.
 *
 *  2. The gate is compatible with the editor. It is FOR NO KEY UPDATE, and the
 *     editor's insert of a timeline row takes FOR KEY SHARE on the episode
 *     through its foreign key. Those two do not conflict, so the only
 *     contention between a title path and the editor is the asset row itself —
 *     bounded, and a lost race is a retryable 409, never a deadlock.
 *
 *  3. A saved version cannot begin drawing artwork in the window between the
 *     reference check and the commit, because every edit write holds the
 *     edit's own lock row while a version save holds it shared.
 *
 * `[real lock]` cases use `NOWAIT` probes and `pg_stat_activity` to show that
 * a statement really blocked, rather than inferring it from timing.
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
const titleLock = require('../../src/utils/episodeTitleAssetLock');
const { isLockConflict } = require('../../src/utils/episodeLocks');
const migration = require('../../src/migrations/20261001200000-add-episode-title-overlay');

const { sequelize } = models;

const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const TEXT = 'UI.OVERLAY.EPISODE_TITLE_TEXT';
const FLOURISH = 'UI.OVERLAY.EPISODE_TITLE_FLOURISH';
const uuid = () => crypto.randomUUID();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (sql, replacements = {}, transaction) => sequelize.query(sql, { replacements, transaction });
const sel = (sql, replacements = {}) => sequelize.query(sql, { replacements, type: sequelize.QueryTypes.SELECT });
const one = async (sql, replacements = {}) => (await sel(sql, replacements))[0];
const settle = (p) => p.then(
  (value) => ({ ok: true, value }),
  (error) => ({
    ok: false, error, code: error?.code,
    lock: isLockConflict(error) ? (error.original?.code || error.parent?.code || error.code) : null,
  }));

(shouldSkip ? describe.skip : describe)('S1c: concurrent title operations', () => {
  const shows = [];            // created and not yet swept
  const createdShows = [];     // every show this suite made; never pruned
  const createdEpisodes = [];  // every episode this suite made; never pruned
  const cleanupErrors = [];    // recorded, not logged: console is mocked here
  const savedEnv = {};
  const open = [];

  beforeAll(async () => {
    await migration.up(sequelize.getQueryInterface(), Sequelize);
    for (const k of ['S3_PRIMARY_BUCKET', 'AWS_S3_BUCKET']) { savedEnv[k] = process.env[k]; delete process.env[k]; }
  });

  afterEach(async () => {
    while (open.length) {
      // eslint-disable-next-line no-await-in-loop
      await open.pop()().catch(() => {});
    }
    jest.restoreAllMocks();
  });

  /**
   * One round's fixtures, removed as soon as the round is done.
   *
   * The 200-round case would otherwise leave 200 shows and episodes behind,
   * and a cleanup loop whose first failed statement aborts the rest strands
   * the whole run's fixtures in a shared database, where every suite after it
   * inherits them. Measured the hard way: a day of runs left 1007 shows and
   * 1491 episodes in the local test database, and `addItem` then began
   * refusing with the C1b gate in suites that had nothing to do with this one.
   *
   * So: every statement is attempted even after one fails, each failure is
   * RECORDED rather than logged (console is mocked here, so a logged error
   * would vanish), and afterAll asserts two separate things — that no cleanup
   * statement failed, and that no record this suite created survives. The two
   * are kept apart so a report says which happened.
   *
   * `created*` are never pruned, so the accounting still holds when a round
   * throws before its own sweep: the show stays on `shows` for afterAll to
   * sweep, and the leak check still covers its ids either way.
   */
  const ZERO = Object.freeze({
    shows: 0, episodes: 0, world_events: 0, assets: 0, timeline_items: 0, edit_versions: 0, episode_edit_state: 0,
  });

  /** What of ours is still in the database — scoped to ids this suite made. */
  async function ownedRows(showIds = createdShows, episodeIds = createdEpisodes) {
    const s = showIds.length ? showIds : ['00000000-0000-0000-0000-000000000000'];
    const e = episodeIds.length ? episodeIds : ['00000000-0000-0000-0000-000000000000'];
    const [row] = await sel(`SELECT
        (SELECT count(*) FROM shows WHERE id IN (:s))::int AS shows,
        (SELECT count(*) FROM episodes WHERE id IN (:e))::int AS episodes,
        (SELECT count(*) FROM world_events WHERE show_id IN (:s))::int AS world_events,
        (SELECT count(*) FROM assets WHERE show_id IN (:s) OR episode_id IN (:e))::int AS assets,
        (SELECT count(*) FROM timeline_items WHERE episode_id IN (:e))::int AS timeline_items,
        (SELECT count(*) FROM edit_versions WHERE episode_id IN (:e))::int AS edit_versions,
        (SELECT count(*) FROM episode_edit_state WHERE episode_id IN (:e))::int AS episode_edit_state`,
    { s, e });
    return row;
  }

  async function sweep(show) {
    const steps = [
      'DELETE FROM timeline_items WHERE episode_id IN (SELECT id FROM episodes WHERE show_id = :show)',
      'DELETE FROM edit_versions WHERE episode_id IN (SELECT id FROM episodes WHERE show_id = :show)',
      'DELETE FROM episode_edit_state WHERE episode_id IN (SELECT id FROM episodes WHERE show_id = :show)',
      'UPDATE episodes SET title_overlay_asset_id = NULL, title_card_asset_id = NULL WHERE show_id = :show',
      'DELETE FROM assets WHERE show_id = :show',
      'DELETE FROM world_events WHERE show_id = :show',
      'DELETE FROM episodes WHERE show_id = :show',
      'DELETE FROM shows WHERE id = :show',
    ];
    for (const sql of steps) {
      // Attempt every step; record what failed instead of stopping or hiding it.
      // eslint-disable-next-line no-await-in-loop
      await run(sql, { show }).catch((e) => cleanupErrors.push(`${sql.split(' WHERE')[0]}: ${e.message}`));
    }
    const at = shows.indexOf(show);
    if (at >= 0) shows.splice(at, 1);
  }

  afterAll(async () => {
    for (const k of Object.keys(savedEnv)) { if (savedEnv[k] !== undefined) process.env[k] = savedEnv[k]; }
    for (const show of [...shows]) {
      // eslint-disable-next-line no-await-in-loop
      await sweep(show);
    }
    // Two separate failures, deliberately: a statement that could not run, and
    // a record that outlived the suite.
    expect(cleanupErrors).toEqual([]);
    expect(await ownedRows()).toEqual(ZERO);
  });

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(imageGen, 'generateImageUrl').mockImplementation(async () => `https://img.test/${uuid()}.png`);
    jest.spyOn(axios, 'get').mockResolvedValue({ data: ornamentPng() });
  });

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
    createdShows.push(ids.show);
    createdEpisodes.push(ids.ep);
    await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:show, :name, :slug, NOW(), NOW())',
      { ...ids, name: `S1cC ${ids.show.slice(0, 8)}`, slug: `s1cc-${ids.show.slice(0, 8)}` });
    await run(`INSERT INTO episodes (id, show_id, title, episode_number, status, created_at, updated_at)
               VALUES (:ep, :show, 'Gala Night', 3, 'draft', NOW(), NOW())`, ids);
    await run(`INSERT INTO world_events (id, show_id, name, status, used_in_episode_id, prestige, theme, color_palette, created_at, updated_at)
               VALUES (:event, :show, 'Velvet Gala', 'used', :ep, 9, 'soft glam', CAST('["blush"]' AS jsonb), NOW(), NOW())`, ids);
    await cardService.approveTitle(models, ids.ep, { expectedTitle: 'Gala Night' });
    return ids;
  }

  const saveOverlay = (ids, body = {}) => overlayService.saveTitleOverlay(models, ids.ep, body);
  const addFlourish = (ids) => overlayService.addTitleFlourish(models, ids.ep);
  const deleteOverlay = (ids) => overlayService.deleteTitleOverlay(models, ids.ep);

  const liveRows = (ids, role) => sel(
    'SELECT id FROM assets WHERE episode_id = :ep AND asset_role = :role AND deleted_at IS NULL', { ep: ids.ep, role });
  const stamps = (ids) => one(`SELECT title_overlay_asset_id AS text,
      title_overlay_style->'flourish'->>'asset_id' AS flourish FROM episodes WHERE id = :ep`, { ep: ids.ep });

  /**
   * The state S1c must never leave: a live title row of this episode that the
   * episode does not name AND that nothing draws. A predecessor kept because
   * editing work still draws it is also live and un-named — that is decision
   * 2, not an orphan — so it does not count here. Without the last clause this
   * helper reports correct retention as a defect, which is how it was first
   * written and what the editor-versus-title round then tripped over.
   */
  async function abandoned(ids) {
    const s = await stamps(ids);
    const named = new Set([s.text, s.flourish].filter(Boolean).map(String));
    const rows = await sel(`SELECT id, asset_role FROM assets
      WHERE episode_id = :ep AND asset_role IN (:roles) AND deleted_at IS NULL`,
    { ep: ids.ep, roles: [TEXT, FLOURISH] });
    const out = [];
    for (const r of rows) {
      if (named.has(String(r.id))) continue;
      // eslint-disable-next-line no-await-in-loop
      const uses = await editService.overlayAssetUses(sequelize, String(r.id));
      if (uses.length === 0) out.push(String(r.id));
    }
    return out;
  }

  /** [real lock] Another transaction holding the asset row. */
  async function holdAsset(assetId, how = 'FOR SHARE') {
    const holder = await sequelize.transaction();
    open.push(async () => { if (!holder.finished) await holder.rollback(); });
    await run(`SELECT id FROM assets WHERE id = :assetId ${how}`, { assetId }, holder);
    return holder;
  }

  /** [real lock] Whether the lock can be had right now (NOWAIT, rolled back at once). */
  async function canLock(sql, replacements) {
    const t = await sequelize.transaction();
    try {
      await run(`${sql} NOWAIT`, replacements, t);
      return true;
    } catch (err) {
      if (isLockConflict(err)) return false;
      throw err;
    } finally { await t.rollback(); }
  }

  const waitingOnLock = async () => (await one(
    "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'")).n;

  async function editState(ids) {
    await run('INSERT INTO episode_edit_state (episode_id) VALUES (:ep) ON CONFLICT (episode_id) DO NOTHING', { ep: ids.ep });
    return (await one('SELECT edit_revision::text AS r FROM episode_edit_state WHERE episode_id = :ep', { ep: ids.ep })).r;
  }

  const place = (ids, assetId, revision) => editService.addItem(sequelize, {
    episodeId: ids.ep,
    editRevision: revision,
    userId: 'test-s1c',
    body: { kind: 'overlay', anchor_kind: 'edit_start', offset_ms: 0, duration_ms: 2000, values: { asset_id: assetId } },
  });

  // ------------------------------------------------- two of the same operation

  it('two concurrent FIRST designs: one stamp, one live row, nothing abandoned', async () => {
    const ids = await seed();
    // The empty initial set is the case the asset lock alone cannot serialize.
    expect(await liveRows(ids, TEXT)).toEqual([]);

    const [a, b] = await Promise.all([
      settle(saveOverlay(ids, { variant: 'classic' })),
      settle(saveOverlay(ids, { variant: 'italic' })),
    ]);
    // Both are legitimate requests: either both succeed or one loses the race
    // and is told to retry. Neither may half-happen.
    for (const r of [a, b]) {
      if (!r.ok) expect([409, 'OVERLAY_IN_USE', undefined]).toContain(r.error.status ?? undefined);
    }
    expect([a, b].filter((r) => r.ok).length).toBeGreaterThanOrEqual(1);

    const s = await stamps(ids);
    expect(s.text).not.toBeNull();
    expect((await liveRows(ids, TEXT)).map((r) => String(r.id))).toEqual([String(s.text)]);
    expect(await abandoned(ids)).toEqual([]);
  });

  it('two concurrent restyles over an existing design: one stamp, nothing abandoned', async () => {
    const ids = await seed();
    const first = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
    expect(first).toBeTruthy();

    const [a, b] = await Promise.all([
      settle(saveOverlay(ids, { variant: 'italic' })),
      settle(saveOverlay(ids, { variant: 'engraved' })),
    ]);
    expect([a, b].filter((r) => r.ok).length).toBeGreaterThanOrEqual(1);
    const s = await stamps(ids);
    expect((await liveRows(ids, TEXT)).map((r) => String(r.id))).toEqual([String(s.text)]);
    expect(await abandoned(ids)).toEqual([]);
  });

  it('two concurrent flourish generations: one live ornament, and the episode names it', async () => {
    const ids = await seed();
    await saveOverlay(ids, { variant: 'classic' });

    const [a, b] = await Promise.all([settle(addFlourish(ids)), settle(addFlourish(ids))]);
    expect([a, b].filter((r) => r.ok).length).toBeGreaterThanOrEqual(1);

    const s = await stamps(ids);
    expect(s.flourish).not.toBeNull();
    expect((await liveRows(ids, FLOURISH)).map((r) => String(r.id))).toEqual([String(s.flourish)]);
    expect(await abandoned(ids)).toEqual([]);
  });

  it('replacement against deletion, both orders: the end state is always consistent', async () => {
    for (const deleteFirst of [false, true]) {
      // eslint-disable-next-line no-await-in-loop
      const ids = await seed();
      // eslint-disable-next-line no-await-in-loop
      await saveOverlay(ids, { variant: 'classic' });
      const calls = deleteFirst
        ? [settle(deleteOverlay(ids)), settle(saveOverlay(ids, { variant: 'italic' }))]
        : [settle(saveOverlay(ids, { variant: 'italic' })), settle(deleteOverlay(ids))];
      // eslint-disable-next-line no-await-in-loop
      await Promise.all(calls);
      // eslint-disable-next-line no-await-in-loop
      const s = await stamps(ids);
      // eslint-disable-next-line no-await-in-loop
      const liveText = (await liveRows(ids, TEXT)).map((r) => String(r.id));
      // Either the deletion won (no stamp, nothing live) or the replacement
      // did (one stamp naming the one live row). Never a stamp with no row.
      if (s.text === null) expect(liveText).toEqual([]);
      else expect(liveText).toEqual([String(s.text)]);
      // eslint-disable-next-line no-await-in-loop
      expect(await abandoned(ids)).toEqual([]);
    }
  });

  // ------------------------------------------------------- against the editor

  it('[real lock] a title replacement waits for the editor, then keeps what it placed', async () => {
    const ids = await seed();
    const assetId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
    // The editor holds the picture, as addItem does inside its transaction.
    const editing = await holdAsset(assetId, 'FOR SHARE');
    expect(await canLock('SELECT id FROM assets WHERE id = :assetId FOR UPDATE', { assetId })).toBe(false);

    const replacing = settle(saveOverlay(ids, { variant: 'italic' }));
    await sleep(400);
    expect(await waitingOnLock()).toBeGreaterThan(0);                 // it really blocked
    expect(await settle(Promise.race([replacing, sleep(1).then(() => 'pending')]))).toMatchObject({ value: 'pending' });

    // The editor commits a reference while the replacement waits.
    const itemId = uuid();
    await run(`INSERT INTO timeline_items (id, episode_id, kind, "values", anchor_kind, anchor_beat, offset_ms, duration_ms, created_at, updated_at)
               VALUES (:itemId, :ep, 'overlay', CAST(:values AS jsonb), 'beat_start', 1, 0, 1000, NOW(), NOW())`,
    { itemId, ep: ids.ep, values: JSON.stringify({ asset_id: assetId }) }, editing);
    await editing.commit();

    const r = await replacing;
    expect(r.ok).toBe(true);
    // READ COMMITTED: after the wait it sees the reference committed meanwhile,
    // so the predecessor is kept rather than retired beneath that edit.
    expect(r.value.retained.map((x) => x.asset_id)).toEqual([assetId]);
    expect((await one('SELECT deleted_at FROM assets WHERE id = :assetId', { assetId })).deleted_at).toBeNull();
  });

  it('[real lock] the editor can place while a title transaction holds the episode gate', async () => {
    const ids = await seed();
    const assetId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
    const revision = await editState(ids);

    // A title transaction holding only the gate, as every title path does first.
    const gating = await sequelize.transaction();
    open.push(async () => { if (!gating.finished) await gating.rollback(); });
    await titleLock.gateEpisode(sequelize, ids.ep, gating);

    // The editor's own placement must not be blocked by it: its insert takes
    // FOR KEY SHARE on the episode, which NO KEY UPDATE does not conflict with.
    const placed = await settle(place(ids, assetId, revision));
    expect(placed.ok).toBe(true);        // not blocked, and not a lock error
    expect(placed.value).toBeTruthy();
    await gating.rollback();
  });

  /**
   * 200 randomised rounds of ONE pairing: the editor placing a picture against
   * a title replacement, in both submission orders. That is corroboration, not
   * the argument — randomness cannot establish deadlock-freedom, and this loop
   * does NOT cover the other three title paths, title-against-title races, or
   * the version save. Those have deterministic cases of their own above, and
   * the actual basis is structural: the editor holds its own edit lock row and
   * then the asset, a title path takes the asset and never that row, so only
   * one side of the pair ever holds two locks and no cycle can form. The last
   * test in this file pins that property in the source.
   */
  it('no deadlock between the editor and a title replacement, either order, over 200 rounds', async () => {
    const deadlocks = [];
    for (let round = 0; round < 200; round += 1) {
      // eslint-disable-next-line no-await-in-loop
      const ids = await seed();
      // eslint-disable-next-line no-await-in-loop
      const assetId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
      // eslint-disable-next-line no-await-in-loop
      const revision = await editState(ids);
      const editorFirst = round % 2 === 0;
      const calls = editorFirst
        ? [settle(place(ids, assetId, revision)), settle(saveOverlay(ids, { variant: 'italic' }))]
        : [settle(saveOverlay(ids, { variant: 'italic' })), settle(place(ids, assetId, revision))];
      // eslint-disable-next-line no-await-in-loop
      const results = await Promise.all(calls);
      for (const r of results) {
        if (r.lock === '40P01') deadlocks.push({ round, editorFirst });
      }
      // eslint-disable-next-line no-await-in-loop
      expect(await abandoned(ids)).toEqual([]);
      // eslint-disable-next-line no-await-in-loop
      await sweep(ids.show);     // 200 rounds must not leave 200 shows behind
    }
    expect(deadlocks).toEqual([]);
  }, 300000);

  it('a lost race is a retryable 409 and writes nothing', async () => {
    const ids = await seed();
    const assetId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
    const before = await one('SELECT * FROM assets WHERE id = :assetId', { assetId });
    // Hold the row past the bounded wait. LOCK_TIMEOUT is 10s, so shorten it
    // for the test by holding and asking with the service's own bound.
    const holder = await holdAsset(assetId, 'FOR UPDATE');

    const r = await settle(deleteOverlay(ids));
    expect(r.ok).toBe(false);
    const mapped = titleLock.asOverlayRetirementError(r.error);
    expect(mapped.status).toBe(409);
    // Nothing was written: the picture and the stamp are as they were.
    expect(await one('SELECT * FROM assets WHERE id = :assetId', { assetId })).toEqual(before);
    expect(String((await stamps(ids)).text)).toBe(String(assetId));
    await holder.rollback();
  }, 30000);

  // ------------------------------------------------------- the version save

  it('[real lock] a version save cannot begin drawing artwork behind a retirement', async () => {
    const ids = await seed();
    const assetId = (await saveOverlay(ids, { variant: 'classic' })).asset_id;
    const revision = await editState(ids);
    await place(ids, assetId, revision);

    // A version save in flight: it holds the edit's own lock row shared and
    // reads the live rows, which name the picture.
    const saving = await sequelize.transaction();
    open.push(async () => { if (!saving.finished) await saving.rollback(); });
    await run('SELECT edit_revision FROM episode_edit_state WHERE episode_id = :ep FOR SHARE', { ep: ids.ep }, saving);

    // While it is open, the item cannot be removed: every edit write takes the
    // same row FOR UPDATE. So the retirement cannot be made to miss it.
    expect(await canLock('SELECT episode_id FROM episode_edit_state WHERE episode_id = :ep FOR UPDATE', { ep: ids.ep })).toBe(false);

    // And the retirement, asked now, sees the live reference and refuses.
    const r = await settle(deleteOverlay(ids));
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe('OVERLAY_IN_USE');
    expect((await one('SELECT deleted_at FROM assets WHERE id = :assetId', { assetId })).deleted_at).toBeNull();
    await saving.rollback();
  });

  it('a round that fails midway still leaves nothing of itself behind', async () => {
    const ids = await seed();
    await saveOverlay(ids, { variant: 'classic' });
    await editState(ids);
    expect((await ownedRows([ids.show], [ids.ep])).assets).toBeGreaterThan(0);

    // A round throwing before it reaches its own sweep, as a failed assertion
    // inside the 200-round loop does.
    let threw = false;
    try { expect(1).toBe(2); } catch { threw = true; }
    expect(threw).toBe(true);

    // The accounting survives it: the show is still pending for afterAll, and
    // its ids are still in the ledgers whether it was swept or not.
    expect(shows).toContain(ids.show);
    expect(createdShows).toContain(ids.show);
    expect(createdEpisodes).toContain(ids.ep);

    // And sweeping it now clears every table, with no cleanup error.
    await sweep(ids.show);
    expect(cleanupErrors).toEqual([]);
    expect(await ownedRows([ids.show], [ids.ep])).toEqual(ZERO);
    expect(shows).not.toContain(ids.show);
  });

  it('a title transaction never takes the edit lock row, so the pair has no cycle', () => {
    const fs = require('fs');
    const path = require('path');
    const root = path.join(__dirname, '../..');
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const f of ['src/utils/episodeTitleAssetLock.js',
      'src/services/episodeTitleOverlayService.js',
      'src/services/episodeTitleCardService.js']) {
      const code = strip(fs.readFileSync(path.join(root, f), 'utf8'));
      expect({ file: f, takesEditLock: /lockEdit\s*\(|episode_edit_state/.test(code) })
        .toEqual({ file: f, takesEditLock: false });
    }
  });
});
