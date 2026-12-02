/**
 * Stats Panel Phase 2: the panel kept, and the comparator that decides
 * whether the kept one is still right (Evoni, 2026-11-30).
 *
 * The real captureSources, sourceFingerprint, captureInputs, renderFrom and
 * generatePanel run here. Only the two outside edges are stood in for: the
 * stats reader (lalaStats) and S3. The pictures are data: URLs, which
 * fetchImageBuffer decodes without a network call, so the real node-canvas
 * drawing runs on real PNG bytes.
 */
jest.mock('../../../src/services/lalaStats', () => ({ statsAt: jest.fn() }));
jest.mock('@aws-sdk/client-s3', () => {
  const sent = [];
  class NoSuchKey extends Error { constructor() { super('missing'); this.name = 'NoSuchKey'; } }
  const store = new Map();
  class PutObjectCommand { constructor(input) { this.input = input; this.kind = 'put'; } }
  class GetObjectCommand { constructor(input) { this.input = input; this.kind = 'get'; } }
  class S3Client {
    async send(cmd) {
      sent.push({ kind: cmd.kind, key: cmd.input.Key, ifNoneMatch: cmd.input.IfNoneMatch, cacheControl: cmd.input.CacheControl });
      if (cmd.kind === 'put') {
        // The condition is HONOURED rather than assumed: a store refuses the
        // write only when the caller asked it to. Without IfNoneMatch a real
        // bucket overwrites, so dropping the flag has to show up as a
        // behavioural failure, not merely as a missing literal.
        if (store.has(cmd.input.Key) && cmd.input.IfNoneMatch === '*') {
          const e = new Error('taken');
          e.name = 'PreconditionFailed';
          e.$metadata = { httpStatusCode: 412 };
          throw e;
        }
        store.set(cmd.input.Key, Buffer.from(cmd.input.Body));
        return {};
      }
      if (!store.has(cmd.input.Key)) throw new NoSuchKey();
      const buf = store.get(cmd.input.Key);
      return { Body: (async function* gen() { yield buf; }()) };
    }
  }
  return { S3Client, PutObjectCommand, GetObjectCommand, __sent: sent, __store: store };
});

const { createCanvas } = require('canvas');
const s3 = require('@aws-sdk/client-s3');
const { statsAt } = require('../../../src/services/lalaStats');
const svc = require('../../../src/services/statsPanelService');

const pngDataUrl = (w, h, fill) => {
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, w, h);
  return `data:image/png;base64,${c.toBuffer('image/png').toString('base64')}`;
};

// The real master is a transparent PNG: 1920 × 220 with the 1600 × 180
// design centred inside it, so there is clear space around the design. The
// fixtures match that, because the output's alpha is inherited from it.
const bandDataUrl = (fill) => {
  const c = createCanvas(1920, 220);
  const ctx = c.getContext('2d');
  ctx.fillStyle = fill;
  ctx.fillRect(160, 20, 1600, 180); // the design, with clear space around it
  return `data:image/png;base64,${c.toBuffer('image/png').toString('base64')}`;
};
const MASTER_A = bandDataUrl('#102030');
const MASTER_B = bandDataUrl('#304050');
/** A master that covers the whole frame: its output has no transparency. */
const MASTER_OPAQUE = pngDataUrl(1920, 220, '#102030');
const ICON_A = pngDataUrl(64, 64, '#B8962E');
const ICON_B = pngDataUrl(64, 64, '#2C2C2C');

const SPOTS = [
  { id: 's1', stat: 'coins', x: 5, y: 30, w: 20, h: 40, icon: 'coin_icon', color: null },
  { id: 's2', stat: 'reputation', x: 40, y: 30, w: 20, h: 40, icon: null, color: '#B8962E' },
];

/**
 * A database standing in for the real one: it holds the episode, the master,
 * the icons and the episode's pointer, answers the service's statements, and
 * is changed by its INSERT and UPDATE. Every statement is recorded with
 * whether a transaction was open, which is how the "no network while a
 * transaction is open" and lock-order checks are made.
 */
function fakeDb(overrides = {}) {
  const state = {
    episode: { id: 'ep-1', episode_number: 7 },
    master: { id: 'asset-master', url: MASTER_A, file_hash: null, updated_at: '2026-11-01T00:00:00.000Z', spots: SPOTS },
    icons: { coin_icon: { asset_id: 'asset-coin', url: ICON_A, file_hash: null, updated_at: '2026-11-01T00:00:00.000Z' } },
    pointer: { asset_id: null, fingerprint: null },
    assets: new Map(),
    inUse: [],
    ...overrides,
  };
  const log = [];
  const undo = [];
  let inTx = 0;
  const query = jest.fn(async (sql, opts = {}) => {
    log.push({
      sql: String(sql).replace(/\s+/g, ' ').trim(),
      replacements: opts.replacements,
      transaction: opts.transaction,
      inTx: inTx > 0,
    });
    const s = String(sql);
    if (s.includes('transaction_isolation')) return [[{ iso: 'read committed' }], {}];
    if (s.includes('SET LOCAL lock_timeout')) return [[], {}];
    if (s.includes('FOR NO KEY UPDATE')) return [[{ id: state.episode.id }], {}];
    if (s.includes('SELECT id, episode_number FROM episodes')) {
      return [state.episode ? [state.episode] : [], {}];
    }
    if (s.includes('FROM episodes e') && s.includes('LEFT JOIN assets a')) {
      const live = state.pointer.asset_id && state.assets.get(state.pointer.asset_id);
      return [[{
        fingerprint: state.pointer.fingerprint,
        asset_id: live && !live.deleted_at ? live.id : null,
        metadata_text: live ? live.metadata : null,
        url: live && !live.deleted_at ? live.url : null,
      }], {}];
    }
    if (s.includes("jsonb_exists(metadata, 'stats_panel')")) {
      if (!state.master) return [[], {}];
      return [[{
        id: state.master.id,
        name: state.master.name || 'UI Overlay: Stats Art',
        metadata_text: JSON.stringify({ overlay_type: 'stats_panel', stats_panel: { spots: state.master.spots } }),
        file_hash: state.master.file_hash,
        updated_at: state.master.updated_at,
        url: state.master.url,
        // What count(*) OVER () returns on the real query (#3992 part C):
        // how many live designations the show has. One unless a fixture says
        // otherwise, which is every existing test here.
        designation_count: state.master.designation_count || 1,
      }], {}];
    }
    if (s.includes("metadata->>'overlay_type' AS key")) {
      return [Object.entries(state.icons).map(([key, i]) => ({
        key, asset_id: i.asset_id, file_hash: i.file_hash, updated_at: i.updated_at, url: i.url,
      })), {}];
    }
    if (s.includes('FOR UPDATE')) {
      const ids = opts.replacements?.lockIds || [];
      return [ids.map((id) => ({ id, metadata: {}, created_at: '2026-11-01' })).sort((a, b) => String(a.id).localeCompare(String(b.id))), {}];
    }
    // Each write records how to undo itself, but ONLY when it carried the
    // transaction. A write issued without one is a separate connection that
    // has already committed, so a rollback of this transaction must not undo
    // it -- which is what makes the atomicity test mean something.
    const undoable = (fn) => { if (opts.transaction) undo.push(fn); };
    if (s.includes('INSERT INTO assets')) {
      const r = opts.replacements;
      state.assets.set(r.id, {
        id: r.id, url: r.url, metadata: r.metadata, deleted_at: null,
        file_hash: r.fileHash ?? null, content_type: r.contentType ?? null,
      });
      undoable(() => state.assets.delete(r.id));
      return [[], {}];
    }
    if (s.includes('UPDATE assets SET deleted_at')) {
      const a = state.assets.get(opts.replacements.assetId);
      if (a) {
        const was = a.deleted_at;
        a.deleted_at = 'now';
        undoable(() => { a.deleted_at = was; });
      }
      return [[], {}];
    }
    if (s.includes('UPDATE episodes SET stats_panel')) {
      const was = { ...state.pointer };
      state.pointer = {
        asset_id: 'assetId' in opts.replacements ? opts.replacements.assetId : state.pointer.asset_id,
        fingerprint: 'fingerprint' in opts.replacements ? opts.replacements.fingerprint : state.pointer.fingerprint,
      };
      undoable(() => { state.pointer = was; });
      return [[], {}];
    }
    throw new Error(`unexpected SQL: ${s.slice(0, 120)}`);
  });
  // A real rollback, so the atomicity test is not vacuous: each write that
  // carried the transaction left an undo on the log, and a throw runs them in
  // reverse. A write issued WITHOUT the transaction left none, so it survives
  // the rollback exactly as a separate connection's committed write would --
  // which is how mutation M17 (the retirement written off the transaction) is
  // caught rather than forgiven by a too-generous fake.
  const transaction = jest.fn(async (fn) => {
    inTx += 1;
    const mark = undo.length;
    const t = { id: `t${inTx}` };
    try {
      return await fn(t);
    } catch (err) {
      while (undo.length > mark) undo.pop()();
      throw err;
    } finally {
      inTx -= 1;
    }
  });
  const db = { sequelize: { query, transaction, QueryTypes: { SELECT: 'SELECT' } } };
  return { db, state, log, openTx: () => inTx > 0 };
}

const BEFORE = { coins: 450, reputation: 2, influence: 1, stress: 3, scale: 10, followers: null };
const AFTER = { coins: 650, reputation: 3, influence: 2, stress: 2, scale: 10, followers: null };

beforeEach(() => {
  jest.clearAllMocks();
  s3.__sent.length = 0;
  s3.__store.clear();
  process.env.S3_PRIMARY_BUCKET = 'test-bucket';
  statsAt.mockImplementation(async (_db, _show, at) => (at % 10 === 7 ? { ...AFTER } : { ...BEFORE }));
  jest.spyOn(require('../../../src/services/episodeEditService'), 'overlayAssetUses')
    .mockImplementation(async () => []);
});

// ── The comparator ──────────────────────────────────────────────────────────
//
// Decision 1: database-visible source identity, and NOT assets.file_hash --
// uiOverlayService never fills that column in, so it is null for every master
// and icon. These are the negative controls Evoni asked for: each proves the
// change is still seen when both compared file_hash values are null.
describe('the comparator sees a source change with file_hash null on both sides', () => {
  const fp = async (db) => svc.sourceFingerprint(await svc.captureSources(db, 'show-1', 'ep-1', '1080p'));

  test('the master regenerated: a new file at a new url, both hashes null', async () => {
    const a = fakeDb();
    const b = fakeDb({ master: { id: 'asset-master', url: MASTER_B, file_hash: null, updated_at: '2026-11-01T00:00:00.000Z', spots: SPOTS } });
    expect(a.state.master.file_hash).toBeNull();
    expect(b.state.master.file_hash).toBeNull();
    expect(await fp(a.db)).not.toBe(await fp(b.db));
  });

  test('the master re-saved in place: the same url, a later updated_at, both hashes null', async () => {
    const a = fakeDb();
    const b = fakeDb({ master: { id: 'asset-master', url: MASTER_A, file_hash: null, updated_at: '2026-11-20T00:00:00.000Z', spots: SPOTS } });
    expect(await fp(a.db)).not.toBe(await fp(b.db));
  });

  test('the master replaced by a different row: a new asset id, both hashes null', async () => {
    const a = fakeDb();
    const b = fakeDb({ master: { id: 'asset-master-2', url: MASTER_A, file_hash: null, updated_at: '2026-11-01T00:00:00.000Z', spots: SPOTS } });
    expect(await fp(a.db)).not.toBe(await fp(b.db));
  });

  test('an icon regenerated: a new url, both hashes null', async () => {
    const a = fakeDb();
    const b = fakeDb({ icons: { coin_icon: { asset_id: 'asset-coin', url: ICON_B, file_hash: null, updated_at: '2026-11-01T00:00:00.000Z' } } });
    expect(a.state.icons.coin_icon.file_hash).toBeNull();
    expect(b.state.icons.coin_icon.file_hash).toBeNull();
    expect(await fp(a.db)).not.toBe(await fp(b.db));
  });

  test('an icon re-saved in place: a later updated_at, both hashes null', async () => {
    const a = fakeDb();
    const b = fakeDb({ icons: { coin_icon: { asset_id: 'asset-coin', url: ICON_A, file_hash: null, updated_at: '2026-11-25T00:00:00.000Z' } } });
    expect(await fp(a.db)).not.toBe(await fp(b.db));
  });

  test('two readings with nothing changed are the same fingerprint', async () => {
    expect(await fp(fakeDb().db)).toBe(await fp(fakeDb().db));
  });

  test('the numbers changed, the artwork untouched', async () => {
    const a = await fp(fakeDb().db);
    statsAt.mockImplementation(async (_db, _show, at) => (at % 10 === 7 ? { ...AFTER, coins: 999 } : { ...BEFORE }));
    expect(await fp(fakeDb().db)).not.toBe(a);
  });

  test('a stat with no spot on the master still counts: the full reading, not only what is drawn', async () => {
    const a = await fp(fakeDb().db);
    // `influence` has no spot in SPOTS, so nothing drawn changes.
    statsAt.mockImplementation(async (_db, _show, at) => (at % 10 === 7 ? { ...AFTER, influence: 9 } : { ...BEFORE }));
    expect(await fp(fakeDb().db)).not.toBe(a);
  });

  test('the spots moved on the master', async () => {
    const a = fakeDb();
    const moved = [{ ...SPOTS[0], x: 55 }, SPOTS[1]];
    const b = fakeDb({ master: { ...a.state.master, spots: moved } });
    expect(await fp(a.db)).not.toBe(await fp(b.db));
  });

  test('the size is part of it, so 4K and 1080p never match', async () => {
    const { db } = fakeDb();
    const at1080 = svc.sourceFingerprint(await svc.captureSources(db, 'show-1', 'ep-1', '1080p'));
    const at4k = svc.sourceFingerprint(await svc.captureSources(db, 'show-1', 'ep-1', '4k'));
    expect(at1080).not.toBe(at4k);
  });
});

// ── The boundary Phase 1 set ────────────────────────────────────────────────
describe('captureSources is the database half, and only that', () => {
  test('it opens no transaction and fetches no picture', async () => {
    const { db, log } = fakeDb();
    const sources = await svc.captureSources(db, 'show-1', 'ep-1', '1080p');
    expect(db.sequelize.transaction).not.toHaveBeenCalled();
    expect(log.every((c) => !c.inTx)).toBe(true);
    // No bytes: that is captureInputs' job.
    expect(sources.master).toBeUndefined();
    expect(sources.iconBytes).toBeUndefined();
  });

  test('its reading carries exactly what the comparator compares', async () => {
    const { db } = fakeDb();
    const s = await svc.captureSources(db, 'show-1', 'ep-1', '1080p');
    expect(s.panel).toMatchObject({ asset_id: expect.any(String), url: expect.any(String), updated_at: expect.any(String) });
    expect(s.panel.spots).toEqual(SPOTS);
    expect(s.icons.coin_icon).toMatchObject({ asset_id: 'asset-coin', url: ICON_A, updated_at: expect.any(String) });
    expect(s.before).toBeTruthy();
    expect(s.after).toBeTruthy();
  });

  test('captureInputs is that same reading plus the bytes, and agrees on the fingerprint', async () => {
    const { db } = fakeDb();
    const sources = await svc.captureSources(db, 'show-1', 'ep-1', '1080p');
    const inputs = await svc.captureInputs(db, 'show-1', 'ep-1', '1080p');
    expect(inputs.source_fingerprint).toBe(svc.sourceFingerprint(sources));
    expect(inputs.master.sha256).toEqual(expect.any(String));
    expect(inputs.iconBytes.coin_icon.sha256).toEqual(expect.any(String));
  });
});

// ── Generating ──────────────────────────────────────────────────────────────
describe('generatePanel', () => {
  test('the first call draws it, stores it under its own hash, and points the episode at it', async () => {
    const { db, state } = fakeDb();
    const out = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(out.created).toBe(true);
    expect(out.panel.url).toMatch(/^https:\/\/test-bucket\.s3\./);
    expect(state.pointer.asset_id).toBe(out.panel.asset_id);
    expect(state.pointer.fingerprint).toEqual(expect.any(String));
    const put = s3.__sent.find((c) => c.kind === 'put');
    expect(put.ifNoneMatch).toBe('*');
    expect(put.cacheControl).toMatch(/immutable/);
    // The key is the panel's own sha256, and the provenance records it.
    const prov = JSON.parse(state.assets.get(out.panel.asset_id).metadata).stats_panel_provenance;
    expect(put.key).toContain(prov.panel_sha256);
    expect(prov.source_fingerprint).toBe(state.pointer.fingerprint);
    expect(prov.master_sha256).toEqual(expect.any(String));
    expect(prov.icon_sha256.coin_icon).toEqual(expect.any(String));
  });

  test('asked again with nothing changed it writes nothing, stores nothing and draws nothing', async () => {
    const { db, state } = fakeDb();
    const first = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    s3.__sent.length = 0;
    db.sequelize.transaction.mockClear();
    const again = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(again.created).toBe(false);
    expect(again.panel.asset_id).toBe(first.panel.asset_id);
    expect(s3.__sent).toEqual([]);
    expect(db.sequelize.transaction).not.toHaveBeenCalled();
    expect(state.assets.size).toBe(1);
  });

  test('the same panel asked for at 4K is a second panel, not a reuse', async () => {
    const { db, state } = fakeDb();
    await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const wide = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '4k' });
    expect(wide.created).toBe(true);
    expect(state.assets.size).toBe(2);
  });

  test('after the master is regenerated it is made again, and the old row is retired', async () => {
    const { db, state } = fakeDb();
    const first = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    state.master.url = MASTER_B;
    const second = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(second.created).toBe(true);
    expect(second.panel.asset_id).not.toBe(first.panel.asset_id);
    expect(state.assets.get(first.panel.asset_id).deleted_at).toBe('now');
    expect(second.retention.join(' ')).toMatch(/retired\. Its file was not deleted/);
  });

  test('a previous panel the edit is using is kept, not retired', async () => {
    const { db, state } = fakeDb();
    const first = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    require('../../../src/services/episodeEditService').overlayAssetUses
      .mockImplementation(async (_s, id) => (id === first.panel.asset_id ? [{ kind: 'item' }] : []));
    state.master.url = MASTER_B;
    const second = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(state.assets.get(first.panel.asset_id).deleted_at).toBeNull();
    expect(second.retention.join(' ')).toMatch(/still used in the edit, so it was kept/);
  });

  test('no S3 object is ever deleted', async () => {
    const { db, state } = fakeDb();
    await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    state.master.url = MASTER_B;
    await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(s3.__sent.some((c) => c.kind === 'delete')).toBe(false);
    expect(s3.__store.size).toBe(2);
  });

  test('a pointer at a retired row reads as no panel and is made afresh', async () => {
    const { db, state } = fakeDb();
    const first = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    state.assets.get(first.panel.asset_id).deleted_at = 'now';
    const again = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(again.created).toBe(true);
    expect(again.panel.asset_id).not.toBe(first.panel.asset_id);
  });
});

// ── Revalidation inside the write transaction ───────────────────────────────
describe('the sources are checked again, inside the transaction, before the pointer is written', () => {
  test('artwork that moves while the panel is drawn is refused, and nothing is written', async () => {
    const { db, state } = fakeDb();
    // The master changes after the drawing, before the pointer is written:
    // the first FOR UPDATE inside the transaction is the moment to do it.
    let moved = false;
    const realQuery = db.sequelize.query.getMockImplementation();
    db.sequelize.query.mockImplementation(async (sql, opts) => {
      if (!moved && String(sql).includes('FOR UPDATE')) { moved = true; state.master.url = MASTER_B; }
      return realQuery(sql, opts);
    });
    await expect(svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' }))
      .rejects.toMatchObject({ code: 'SOURCES_CHANGED', status: 409 });
    expect(state.pointer.asset_id).toBeNull();
    expect(state.assets.size).toBe(0);
  });

  test('numbers that move while the panel is drawn are refused too', async () => {
    const { db, state } = fakeDb();
    let moved = false;
    const realQuery = db.sequelize.query.getMockImplementation();
    db.sequelize.query.mockImplementation(async (sql, opts) => {
      if (!moved && String(sql).includes('FOR UPDATE')) {
        moved = true;
        statsAt.mockImplementation(async (_d, _s, at) => (at % 10 === 7 ? { ...AFTER, coins: 1 } : { ...BEFORE }));
      }
      return realQuery(sql, opts);
    });
    await expect(svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' }))
      .rejects.toMatchObject({ code: 'SOURCES_CHANGED' });
    expect(state.pointer.asset_id).toBeNull();
  });

  test('a panel another request made first is kept, and this one writes no second row', async () => {
    const { db, state } = fakeDb();
    const other = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    // Make the fast path miss, as it would if the pointer were written after
    // this request read it, so the in-transaction check is the one that sees it.
    let first = true;
    const realQuery = db.sequelize.query.getMockImplementation();
    db.sequelize.query.mockImplementation(async (sql, opts) => {
      if (first && String(sql).includes('LEFT JOIN assets a') && !opts?.transaction) {
        first = false;
        return [[{ fingerprint: null, asset_id: null, metadata_text: null, url: null }], {}];
      }
      return realQuery(sql, opts);
    });
    const out = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(state.assets.size).toBe(1);
    expect(out.panel.asset_id).toBe(other.panel.asset_id);
    expect(out.created).toBe(false);
    expect(out.retention.join(' ')).toMatch(/already been made by another request/);
  });

  test('a lock timeout is a retryable conflict, not a server error', async () => {
    const { db } = fakeDb();
    const realQuery = db.sequelize.query.getMockImplementation();
    db.sequelize.query.mockImplementation(async (sql, opts) => {
      if (String(sql).includes('FOR NO KEY UPDATE')) {
        const err = new Error('canceling statement due to lock timeout');
        err.original = { code: '55P03' };
        throw err;
      }
      return realQuery(sql, opts);
    });
    await expect(svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' }))
      .rejects.toMatchObject({ name: 'RetryableConflictError', status: 409 });
  });
});

// ── The concurrency rules ───────────────────────────────────────────────────
describe('what the write transaction does and does not do', () => {
  test('no picture is fetched and no file stored while a transaction is open', async () => {
    const { db, openTx } = fakeDb();
    const seen = [];
    const realQuery = db.sequelize.query.getMockImplementation();
    db.sequelize.query.mockImplementation(async (sql, opts) => realQuery(sql, opts));
    const client = new s3.S3Client();
    const realSend = Object.getPrototypeOf(client).send;
    jest.spyOn(Object.getPrototypeOf(client), 'send').mockImplementation(async function patched(cmd) {
      seen.push(openTx());
      return realSend.call(this, cmd);
    });
    await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((wasOpen) => wasOpen === false)).toBe(true);
    jest.restoreAllMocks();
  });

  test('the episode gate is taken first, then the artwork rows, and the transaction is READ COMMITTED', async () => {
    const { db, log } = fakeDb();
    await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const inTx = log.filter((c) => c.inTx).map((c) => c.sql);
    const gate = inTx.findIndex((s) => s.includes('FOR NO KEY UPDATE'));
    const assets = inTx.findIndex((s) => s.includes('FROM assets') && s.includes('FOR UPDATE'));
    const iso = inTx.findIndex((s) => s.includes('transaction_isolation'));
    expect(gate).toBeGreaterThan(-1);
    expect(assets).toBeGreaterThan(gate);
    expect(iso).toBeGreaterThan(-1);
    expect(iso).toBeLessThan(gate);
  });

  test('the artwork rows are locked in id order, in one statement', async () => {
    const { db, log } = fakeDb();
    await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const locks = log.filter((c) => c.inTx && c.sql.includes('FROM assets') && c.sql.includes('FOR UPDATE'));
    expect(locks.length).toBeGreaterThan(0);
    for (const l of locks) expect(l.sql).toMatch(/ORDER BY id FOR UPDATE/);
  });

  test('every statement in the transaction carries it, and they never overlap', async () => {
    const { db, log } = fakeDb();
    let open = 0;
    let maxOpen = 0;
    const realQuery = db.sequelize.query.getMockImplementation();
    db.sequelize.query.mockImplementation(async (sql, opts) => {
      if (opts?.transaction) { open += 1; maxOpen = Math.max(maxOpen, open); }
      await new Promise((r) => setTimeout(r, 0));
      const out = await realQuery(sql, opts);
      if (opts?.transaction) open -= 1;
      return out;
    });
    await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(maxOpen).toBe(1);
    for (const c of log.filter((x) => x.inTx)) expect(c.transaction).toBeTruthy();
  });
});

// ── Decision 3: the retirement category asserts protection, not exemption ───
//
// Evoni, 2026-11-30: the new guard category "must assert protective behavior,
// not simply exempt the Stats Panel service from an old rule". These are the
// seven guarantees, each as behaviour rather than as a claim about the source.
describe('Decision 3: the seven retirement guarantees', () => {
  const inTxSql = (log) => log.filter((c) => c.inTx).map((c) => c.sql);

  test('1. the episode gate is acquired, on this episode, in the weak mode, before any write', async () => {
    const { db, log } = fakeDb();
    await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const sql = inTxSql(log);
    const gate = sql.findIndex((s) => /FROM episodes WHERE id = :episodeId FOR NO KEY UPDATE/.test(s));
    expect(gate).toBeGreaterThan(-1);
    // The gate is bound to this episode, and it is the weak mode: FOR UPDATE
    // on an episode row would block the editor through its foreign key.
    const gateCall = log.filter((c) => c.inTx).find((c) => /FOR NO KEY UPDATE/.test(c.sql));
    expect(gateCall.replacements).toMatchObject({ episodeId: 'ep-1' });
    expect(sql.some((s) => /FROM episodes[^;]*\bFOR UPDATE\b/.test(s))).toBe(false);
    // Nothing is written before it.
    const firstWrite = sql.findIndex((s) => /^(INSERT|UPDATE)/.test(s));
    expect(firstWrite).toBeGreaterThan(gate);
  });

  test('2. every assets row is locked in one ascending-id statement, after the gate', async () => {
    const { db, log, state } = fakeDb();
    const first = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    state.master.url = MASTER_B;
    log.length = 0; // only the replacing transaction's statements
    await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const locks = log.filter((c) => c.inTx && /FROM assets/.test(c.sql) && /FOR UPDATE/.test(c.sql));
    // One statement, not one per row and not one per purpose.
    expect(locks).toHaveLength(1);
    expect(locks[0].sql).toMatch(/ORDER BY id FOR UPDATE/);
    // It covers the master, the icon AND the predecessor being replaced.
    expect(locks[0].replacements.lockIds).toEqual(expect.arrayContaining([
      'asset-master', 'asset-coin', first.panel.asset_id,
    ]));
    // After the gate.
    const sql = inTxSql(log);
    expect(sql.findIndex((s) => /FOR UPDATE/.test(s) && /FROM assets/.test(s)))
      .toBeGreaterThan(sql.findIndex((s) => /FOR NO KEY UPDATE/.test(s)));
  });

  test('3. the in-use check asks about live edit items AND saved versions', async () => {
    const uses = require('../../../src/services/episodeEditService').overlayAssetUses;
    const { db, state } = fakeDb();
    const first = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    uses.mockClear();
    state.master.url = MASTER_B;
    await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    // It is asked, about the predecessor, on the transaction.
    expect(uses).toHaveBeenCalledWith(db.sequelize, first.panel.asset_id, expect.objectContaining({ id: expect.any(String) }));
    // And the helper it delegates to reads both places. Asserted on the real
    // implementation's SQL rather than on the mock, so the coverage claim is
    // about the code that runs in production.
    const code = require('fs').readFileSync(
      require('path').join(__dirname, '../../../src/services/episodeEditService.js'), 'utf8');
    const body = code.slice(code.indexOf('async function overlayAssetUses'));
    const fn = body.slice(0, body.indexOf('\n}'));
    expect(fn).toMatch(/LIVE\.items\.table/);            // the live edit
    expect(fn).toMatch(/FROM edit_versions v/);          // the saved versions
    expect(fn).toMatch(/jsonb_array_elements/);          // inside each snapshot
  });

  test('4. a referenced predecessor cannot be retired, live item or saved version', async () => {
    for (const use of [
      [{ kind: 'overlay_item', count: 1, episodes: ['ep-1'] }],
      [{ kind: 'edit_version', versions: [{ id: 'v1', name: 'cut 2', episode_id: 'ep-1' }] }],
    ]) {
      const { db, state } = fakeDb();
      const first = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
      require('../../../src/services/episodeEditService').overlayAssetUses
        .mockImplementation(async (_s, id) => (id === first.panel.asset_id ? use : []));
      state.master.url = MASTER_B;
      const second = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
      // Kept: the row is still live, and the new panel is still made.
      expect(state.assets.get(first.panel.asset_id).deleted_at).toBeNull();
      expect(second.created).toBe(true);
      expect(second.retention.join(' ')).toMatch(/still used in the edit, so it was kept/);
    }
  });

  test('5. an unreferenced predecessor is retired, and only that one row', async () => {
    const { db, state } = fakeDb();
    const first = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    state.master.url = MASTER_B;
    const second = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(state.assets.get(first.panel.asset_id).deleted_at).toBe('now');
    // The replacement is untouched, and nothing else was retired.
    expect(state.assets.get(second.panel.asset_id).deleted_at).toBeNull();
    const retired = [...state.assets.values()].filter((a) => a.deleted_at);
    expect(retired.map((a) => a.id)).toEqual([first.panel.asset_id]);
  });

  test('6. a placement committed while we waited for the lock protects that reference', async () => {
    // The real protection is the pair of lock modes plus READ COMMITTED: the
    // editor takes the asset row FOR SHARE under lockEdit, this path takes it
    // FOR UPDATE, so one waits for the other. Whichever order they land in:
    //
    //   placement first -> this transaction blocks on FOR UPDATE, and because
    //     it is READ COMMITTED its later in-use read sees that committed
    //     placement, so the predecessor is kept (asserted here);
    //   retirement first -> the placement blocks, then reads the row it now
    //     sees as deleted_at and refuses with 404 (asserted below, against
    //     the editor's own source).
    const { db, state } = fakeDb();
    const first = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const uses = require('../../../src/services/episodeEditService').overlayAssetUses;
    // Nothing used it when the request began; the placement commits while we
    // are inside the transaction, before the in-use read.
    let placed = false;
    uses.mockImplementation(async (_s, id) => (placed && id === first.panel.asset_id
      ? [{ kind: 'overlay_item', count: 1, episodes: ['ep-1'] }] : []));
    const realQuery = db.sequelize.query.getMockImplementation();
    db.sequelize.query.mockImplementation(async (sql, opts) => {
      if (/FROM assets/.test(String(sql)) && /FOR UPDATE/.test(String(sql))) placed = true;
      return realQuery(sql, opts);
    });
    state.master.url = MASTER_B;
    const second = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(state.assets.get(first.panel.asset_id).deleted_at).toBeNull();
    expect(second.created).toBe(true);
  });

  test('6b. the editor refuses to place a retired picture, so the reverse order is safe too', () => {
    const code = require('fs').readFileSync(
      require('path').join(__dirname, '../../../src/services/episodeEditService.js'), 'utf8');
    // The overlay arm takes the row FOR SHARE -- the mode that conflicts with
    // this path's FOR UPDATE -- and refuses a retired one.
    expect(code).toMatch(/FROM assets a WHERE a\.id = :id FOR SHARE/);
    expect(code).toMatch(/if \(!a \|\| a\.deleted_at\) fail\(404, 'NOT_FOUND', 'Overlay image not found'\)/);
  });

  test('7. a failure rolls back the pointer and the retirement together', async () => {
    const { db, state } = fakeDb();
    const first = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const before = { pointer: { ...state.pointer }, count: state.assets.size };
    state.master.url = MASTER_B;
    // The last write fails, after the predecessor has been tombstoned and the
    // new row inserted. All three must go back together.
    const realQuery = db.sequelize.query.getMockImplementation();
    db.sequelize.query.mockImplementation(async (sql, opts) => {
      if (/UPDATE episodes SET stats_panel_asset_id/.test(String(sql))) throw new Error('the write failed');
      return realQuery(sql, opts);
    });
    await expect(svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' }))
      .rejects.toThrow('the write failed');
    // The predecessor is still live, still current, and no orphan row remains.
    expect(state.assets.get(first.panel.asset_id).deleted_at).toBeNull();
    expect(state.pointer).toEqual(before.pointer);
    expect(state.assets.size).toBe(before.count);
  });
});

// ── The two acceptance checks ───────────────────────────────────────────────
describe('the acceptance checks', () => {
  test('the pointer and the fingerprint are written in one statement, inside the transaction', async () => {
    const { db, log } = fakeDb();
    await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const writes = log.filter((c) => /UPDATE episodes SET stats_panel/.test(c.sql));
    expect(writes).toHaveLength(1);
    // Both columns, one statement, so neither can be current without the other.
    expect(writes[0].sql).toMatch(/stats_panel_asset_id = :assetId, stats_panel_fingerprint = :fingerprint/);
    expect(writes[0].inTx).toBe(true);
    expect(writes[0].replacements).toMatchObject({ assetId: expect.any(String), fingerprint: expect.any(String) });
  });

  test('a retained older version never becomes current merely by staying live', async () => {
    const { db, state } = fakeDb();
    const first = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    // It stays live because the edit uses it.
    require('../../../src/services/episodeEditService').overlayAssetUses
      .mockImplementation(async (_s, id) => (id === first.panel.asset_id ? [{ kind: 'overlay_item', count: 1, episodes: ['ep-1'] }] : []));
    state.master.url = MASTER_B;
    const second = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(state.assets.get(first.panel.asset_id).deleted_at).toBeNull();
    // Two live panel rows, and the current one is the new one -- by the
    // pointer, not by liveness, and not by recency.
    const live = [...state.assets.values()].filter((a) => !a.deleted_at);
    expect(live).toHaveLength(2);
    expect(state.pointer.asset_id).toBe(second.panel.asset_id);
    const seen = await svc.currentPanel(db.sequelize, 'show-1', 'ep-1');
    expect(seen.asset_id).toBe(second.panel.asset_id);
    expect(await svc.panelState(db, 'show-1', 'ep-1', '1080p')).toMatchObject({ state: 'current' });
  });

  test('the render and the pointer carry the same fingerprint, over the same captured identities', async () => {
    const { db, state } = fakeDb();
    const inputs = await svc.captureInputs(db, 'show-1', 'ep-1', '1080p');
    const out = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    // What was drawn, what the episode now points at, and what the panel's
    // provenance records are one value.
    const prov = JSON.parse(state.assets.get(out.panel.asset_id).metadata).stats_panel_provenance;
    expect(state.pointer.fingerprint).toBe(inputs.source_fingerprint);
    expect(prov.source_fingerprint).toBe(inputs.source_fingerprint);
    // And the identities it was taken over are the ones with null file_hash.
    expect(state.master.file_hash).toBeNull();
    expect(state.icons.coin_icon.file_hash).toBeNull();
    // The byte hashes are recorded as well, and are not what the comparison used.
    expect(prov.master_sha256).toEqual(expect.any(String));
    expect(prov.master_sha256).not.toBe(prov.source_fingerprint);
  });
});

// ── Phase 3 part C: the file's identity and its alpha ───────────────────────
//
// Phase 2 left assets.file_hash null, so the render manifest could only call
// the panel `weak` -- it could not say which file a render drew. The value was
// already in hand. These prove the column now carries the PNG's own sha256
// (not the source fingerprint, which hashes database rows) and that the
// transparency the generator knows about is recorded rather than left for a
// compositor to probe.
describe('Phase 3 C: the generated panel pins its file and declares its alpha', () => {
  test('file_hash is the sha256 of the stored PNG, and is NOT the source fingerprint', async () => {
    const { db, state } = fakeDb();
    const out = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const row = state.assets.get(out.panel.asset_id);
    const prov = JSON.parse(row.metadata).stats_panel_provenance;
    const key = [...s3.__store.keys()][0];
    const actual = require('crypto').createHash('sha256').update(s3.__store.get(key)).digest('hex');
    expect(row.file_hash).toBe(actual);
    expect(row.file_hash).toBe(prov.panel_sha256);
    // The two hashes answer different questions and must not be confused.
    expect(row.file_hash).not.toBe(prov.source_fingerprint);
    expect(row.file_hash).not.toBe(state.pointer.fingerprint);
    expect(row.content_type).toBe('image/png');
  });

  test('the drawn PNG really does carry alpha, so transparent: true is not a claim', async () => {
    const { db } = fakeDb();
    const inputs = await svc.captureInputs(db, 'show-1', 'ep-1', '1080p');
    const { buffer } = await svc.renderFrom(inputs);
    // Decode it and look: at least one pixel must be less than fully opaque.
    const { loadImage, createCanvas } = require('canvas');
    const img = await loadImage(buffer);
    const c = createCanvas(img.width, img.height);
    c.getContext('2d').drawImage(img, 0, 0);
    const { data } = c.getContext('2d').getImageData(0, 0, img.width, img.height);
    let transparentPixels = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] < 255) transparentPixels += 1;
    expect(transparentPixels).toBeGreaterThan(0);
  });

  test('a master that covers the frame opaquely is recorded as NOT transparent', async () => {
    // The flag is the truth about these bytes. renderManifest trusts it from
    // this source without reading the file, so overstating it would have the
    // compositor blend an alpha channel that carries nothing.
    const { db, state } = fakeDb({
      master: { id: 'asset-master', url: MASTER_OPAQUE, file_hash: null, updated_at: '2026-11-01T00:00:00.000Z', spots: SPOTS },
    });
    const inputs = await svc.captureInputs(db, 'show-1', 'ep-1', '1080p');
    expect((await svc.renderFrom(inputs)).has_alpha).toBe(false);
    const out = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(JSON.parse(state.assets.get(out.panel.asset_id).metadata).transparent).toBe(false);
  });

  test('the metadata records it the way alphaOf requires, and alphaOf answers true', async () => {
    const { db, state } = fakeDb();
    const out = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const meta = JSON.parse(state.assets.get(out.panel.asset_id).metadata);
    expect(meta.transparent).toBe(true);
    expect(meta.source).toBe('stats-panel-generator');
    // The manifest's own rule, run on this row: a recorded source it trusts.
    const { TRANSPARENCY_RECORDED_BY } = require('../../../src/utils/renderManifest');
    if (TRANSPARENCY_RECORDED_BY) expect(TRANSPARENCY_RECORDED_BY).toContain('stats-panel-generator');
    const manifestSrc = require('fs').readFileSync(
      require('path').join(__dirname, '../../../src/utils/renderManifest.js'), 'utf8');
    expect(manifestSrc).toMatch(/TRANSPARENCY_RECORDED_BY = \[[^\]]*'stats-panel-generator'/);
  });
});

// ── Decision 2: the local storage helper's five confirmations ───────────────
describe('Decision 2: storePanelPng stays a narrow local helper', () => {
  const read = (p) => require('fs').readFileSync(require('path').join(__dirname, '../../../', p), 'utf8');

  test('it uses the existing S3 configuration conventions, not new env vars', () => {
    const code = read('src/services/statsPanelService.js');
    const helper = code.slice(code.indexOf('async function storePanelPng'));
    const body = helper.slice(0, helper.indexOf('\n}\n'));
    expect(body).toMatch(/process\.env\.S3_PRIMARY_BUCKET \|\| process\.env\.AWS_S3_BUCKET/);
    expect(body).toMatch(/process\.env\.AWS_REGION \|\| 'us-east-1'/);
    // The same names the event-document path uses; no third convention.
    const other = read('src/services/eventDocumentOverlayService.js');
    expect(other).toMatch(/process\.env\.S3_PRIMARY_BUCKET \|\| process\.env\.AWS_S3_BUCKET/);
    // And no other env var is read in the helper.
    expect(body.match(/process\.env\.\w+/g).sort()).toEqual(
      ['process.env.AWS_REGION', 'process.env.AWS_S3_BUCKET', 'process.env.S3_PRIMARY_BUCKET'],
    );
  });

  test('the key is collision-resistant: the content hash, scoped by show, episode and size', async () => {
    const one = await svc.storePanelPng(Buffer.from('panel one'), { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const two = await svc.storePanelPng(Buffer.from('panel two'), { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(one.key).not.toBe(two.key);
    expect(one.key).toContain(one.sha256);
    expect(one.key).toMatch(/^overlays\/stats-panel\/show-1\/ep-1\/1080p-[0-9a-f]{64}\.png$/);
    // Nothing in the key is a timestamp or a random value, so two uploads in
    // the same millisecond cannot collide (the defect filed as #3977).
    const again = await svc.storePanelPng(Buffer.from('panel one'), { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(again.key).toBe(one.key);
    expect(svc.storePanelPng.toString()).not.toMatch(/Date\.now|randomUUID/);
  });

  test('with no bucket, persistent generation is refused and nothing is written', async () => {
    const { db, state } = fakeDb();
    delete process.env.S3_PRIMARY_BUCKET;
    delete process.env.AWS_S3_BUCKET;
    await expect(svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' }))
      .rejects.toMatchObject({ code: 'STORAGE_NOT_CONFIGURED', status: 500 });
    expect(state.pointer.asset_id).toBeNull();
    expect(state.assets.size).toBe(0);
    expect(db.sequelize.transaction).not.toHaveBeenCalled();
  });

  test('a data URL can never reach a persisted asset row', async () => {
    const { db, state } = fakeDb();
    // The sources here ARE data URLs, which is how the drawing reads them.
    expect(state.master.url.startsWith('data:')).toBe(true);
    const out = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    // What is persisted is the stored object's https url, never the source's.
    expect(out.panel.url).toMatch(/^https:\/\//);
    for (const a of state.assets.values()) expect(a.url.startsWith('data:')).toBe(false);
    // And the helper has no data-URL fallback of the kind storePng has.
    const code = read('src/services/statsPanelService.js');
    const helper = code.slice(code.indexOf('async function storePanelPng'));
    expect(helper.slice(0, helper.indexOf('\n}\n'))).not.toMatch(/data:image\/png;base64/);
  });

  test('it duplicates no asset manager and leaves the event-document path alone', () => {
    const code = read('src/services/statsPanelService.js');
    // It does not reach into the other services' asset handling.
    expect(code).not.toMatch(/require\(['"]\.\/AssetService['"]\)/);
    expect(code).not.toMatch(/require\(['"]\.\/eventDocumentOverlayService['"]\)/);
    expect(code).not.toMatch(/require\(['"]\.\/uiOverlayAssetReplace['"]\)/);
    // Its one insert is its own panel row; it manages nothing else.
    expect(code.match(/INSERT INTO assets/g)).toHaveLength(1);
  });
});

// ── The producer's "is this still right?" ───────────────────────────────────
describe('panelState', () => {
  test('missing, then current, then outdated when the artwork moves', async () => {
    const { db, state } = fakeDb();
    expect(await svc.panelState(db, 'show-1', 'ep-1', '1080p')).toMatchObject({ state: 'missing', current: false });
    await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(await svc.panelState(db, 'show-1', 'ep-1', '1080p')).toMatchObject({ state: 'current', current: true });
    state.icons.coin_icon.url = ICON_B;
    const after = await svc.panelState(db, 'show-1', 'ep-1', '1080p');
    expect(after).toMatchObject({ state: 'outdated', current: false });
    expect(after.reason).toMatch(/changed since this panel was made/);
  });

  test('a 1080p panel is not the 4K one', async () => {
    const { db } = fakeDb();
    await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(await svc.panelState(db, 'show-1', 'ep-1', '4k')).toMatchObject({ state: 'outdated' });
  });

  test('it reads only: no transaction, no file stored', async () => {
    const { db } = fakeDb();
    await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    db.sequelize.transaction.mockClear();
    s3.__sent.length = 0;
    await svc.panelState(db, 'show-1', 'ep-1', '1080p');
    expect(db.sequelize.transaction).not.toHaveBeenCalled();
    expect(s3.__sent).toEqual([]);
  });
});

// ── Storage ─────────────────────────────────────────────────────────────────
describe('storePanelPng', () => {
  const buf = () => Buffer.from('a stats panel');

  test('the same bytes twice are one object, reused the second time', async () => {
    const a = await svc.storePanelPng(buf(), { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const b = await svc.storePanelPng(buf(), { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(b.key).toBe(a.key);
    expect(a.reused).toBe(false);
    expect(b.reused).toBe(true);
    expect(s3.__store.size).toBe(1);
  });

  test('a different file already at the key is a conflict and is not written over', async () => {
    const { sha256 } = await svc.storePanelPng(buf(), { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const key = [...s3.__store.keys()][0];
    s3.__store.set(key, Buffer.from('something else'));
    await expect(svc.storePanelPng(buf(), { showId: 'show-1', episodeId: 'ep-1', size: '1080p' }))
      .rejects.toMatchObject({ code: 'STORAGE_CONFLICT' });
    expect(s3.__store.get(key).toString()).toBe('something else');
    expect(sha256).toEqual(expect.any(String));
  });

  // The five confirmations Evoni asked for on the content-addressed write
  // (2026-11-30). The mock honours IfNoneMatch, so these are behavioural: the
  // protection is shown working, not asserted from the source.
  test('1. the one PUT is conditional on nothing being there', async () => {
    await svc.storePanelPng(buf(), { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const puts = s3.__sent.filter((c) => c.kind === 'put');
    expect(puts).toHaveLength(1);
    expect(puts[0].ifNoneMatch).toBe('*');
    expect(puts[0].cacheControl).toMatch(/immutable/);
  });

  test('2. an identical retry reuses the object and issues no write at all', async () => {
    const first = await svc.storePanelPng(buf(), { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const kept = Buffer.from(s3.__store.get(first.key));
    s3.__sent.length = 0;
    const again = await svc.storePanelPng(buf(), { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    // Looked at, never written: the object is found first and the PUT skipped.
    expect(s3.__sent.filter((c) => c.kind === 'put')).toEqual([]);
    expect(again).toMatchObject({ key: first.key, sha256: first.sha256, reused: true });
    expect(s3.__store.get(first.key).equals(kept)).toBe(true);
  });

  test('3. a writer that lands between our look and our write is never overwritten', async () => {
    // The race window: our GET misses, then someone else stores at this key,
    // then our PUT runs. The condition must refuse it.
    const mine = buf();
    const hash = require('crypto').createHash('sha256').update(mine).digest('hex');
    const key = `overlays/stats-panel/show-1/ep-1/1080p-${hash}.png`;
    const theirs = Buffer.from('a different file entirely');
    const proto = Object.getPrototypeOf(new s3.S3Client());
    const realSend = proto.send;
    let raced = false;
    jest.spyOn(proto, 'send').mockImplementation(async function patched(cmd) {
      if (!raced && cmd.kind === 'get') {
        raced = true;
        const out = await realSend.call(this, cmd).catch((e) => e);
        s3.__store.set(key, theirs); // they commit after our look
        if (out instanceof Error) throw out;
        return out;
      }
      return realSend.call(this, cmd);
    });
    // Different bytes at our key: refused, and theirs survive untouched.
    await expect(svc.storePanelPng(mine, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' }))
      .rejects.toMatchObject({ code: 'STORAGE_CONFLICT' });
    expect(s3.__store.get(key).equals(theirs)).toBe(true);
    jest.restoreAllMocks();
  });

  test('3b. two identical concurrent uploads write once and agree, and the object never changes', async () => {
    const [a, b] = await Promise.all([
      svc.storePanelPng(buf(), { showId: 'show-1', episodeId: 'ep-1', size: '1080p' }),
      svc.storePanelPng(buf(), { showId: 'show-1', episodeId: 'ep-1', size: '1080p' }),
    ]);
    expect(a.key).toBe(b.key);
    expect(a.sha256).toBe(b.sha256);
    expect(s3.__store.size).toBe(1);
    // At most one write actually landed; the loser was refused by the condition.
    expect(s3.__sent.filter((c) => c.kind === 'put').length).toBeLessThanOrEqual(2);
    expect(require('crypto').createHash('sha256').update(s3.__store.get(a.key)).digest('hex')).toBe(a.sha256);
  });

  test('3c. an object already referenced by an asset row is never rewritten', async () => {
    const { db, state } = fakeDb();
    const out = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const key = [...s3.__store.keys()][0];
    const bytes = Buffer.from(s3.__store.get(key));
    expect(state.assets.get(out.panel.asset_id).url).toContain(key);
    s3.__sent.length = 0;
    // Ask again, and ask again at the same size after a forced regeneration:
    // the referenced object's bytes must not move either way.
    await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    state.master.url = MASTER_B;
    await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(s3.__store.get(key).equals(bytes)).toBe(true);
    expect(s3.__sent.filter((c) => c.kind === 'put' && c.key === key)).toEqual([]);
  });

  test('4. the key carries the sha256 of exactly the bytes stored', async () => {
    const png = buf();
    const out = await svc.storePanelPng(png, { showId: 'show-9', episodeId: 'ep-9', size: '4k' });
    const actual = require('crypto').createHash('sha256').update(s3.__store.get(out.key)).digest('hex');
    expect(out.sha256).toBe(actual);
    expect(out.key).toBe(`overlays/stats-panel/show-9/ep-9/4k-${actual}.png`);
    expect(s3.__store.get(out.key).equals(png)).toBe(true);
    // The scope is in the key too, so one show's panel cannot land on another's.
    const other = await svc.storePanelPng(png, { showId: 'show-8', episodeId: 'ep-9', size: '4k' });
    expect(other.key).not.toBe(out.key);
    expect(other.sha256).toBe(out.sha256);
  });

  test('5. the event-document helper cannot be reused for this without changing it', () => {
    const overlays = require('../../../src/services/eventDocumentOverlayService');
    // It is exported, so "just call it" is the obvious option -- but its key
    // is hardcoded to the event-document path and its arguments are an
    // event's, so calling it would file stats panels under
    // overlays/event-documents/<eventId>/presentations/... with invented
    // eventId/type/version/presentation/index/count. The convention is
    // reusable; this function is not, without editing it.
    expect(typeof overlays.storePresentationPanel).toBe('function');
    const code = require('fs').readFileSync(
      require('path').join(__dirname, '../../../src/services/eventDocumentOverlayService.js'), 'utf8');
    const fn = code.slice(code.indexOf('async function storePresentationPanel'));
    expect(fn.slice(0, fn.indexOf('\n}\n'))).toMatch(/overlays\/event-documents\/\$\{eventId\}\/presentations\//);
    expect(overlays.storePresentationPanel.length).toBe(2); // (buffer, { eventId, ... })
  });

  test('with no bucket configured it says so instead of writing nowhere', async () => {
    delete process.env.S3_PRIMARY_BUCKET;
    delete process.env.AWS_S3_BUCKET;
    await expect(svc.storePanelPng(buf(), { showId: 'show-1', episodeId: 'ep-1', size: '1080p' }))
      .rejects.toMatchObject({ code: 'STORAGE_NOT_CONFIGURED' });
  });
});

// ── Part D: which master drew this panel (#3992) ────────────────────────────
//
// `master_sha256` recorded the master's BYTES; its identity was recorded
// nowhere. It is inside `source_fingerprint`, but only as a hash, so after
// the designation moved there was no way to tell from stored data which
// designation produced an existing panel -- and panelState's 'outdated'
// reason read as "the art changed" when nothing had.
//
// The four ids this touches are deliberately distinct, and these tests pin
// the relationships rather than restating them:
//
//   episodePanel.panel.asset_id                  the master resolved NOW
//   panelState.panel.asset_id                    the KEPT generated panel
//   episodes.stats_panel_asset_id                the KEPT generated panel
//   provenance.master_asset_id                   the master that DREW it
describe('Part D: the generated panel records which master drew it', () => {
  const provOf = (state, assetId) => JSON.parse(state.assets.get(assetId).metadata).stats_panel_provenance;

  test('a new panel names the master, and that is not the generated panel', async () => {
    const { db, state } = fakeDb();
    const out = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const prov = provOf(state, out.panel.asset_id);

    // The master that drew it, taken from the captured inputs.
    expect(prov.master_asset_id).toBe(state.master.id);
    expect(prov.master_asset_id).toBe('asset-master');

    // Not the generated asset, and not the episode's pointer -- which are
    // each other, and neither is the master.
    expect(prov.master_asset_id).not.toBe(out.panel.asset_id);
    expect(state.pointer.asset_id).toBe(out.panel.asset_id);
    expect(prov.master_asset_id).not.toBe(state.pointer.asset_id);

    // And the master's bytes are still recorded beside its identity: the two
    // answer different questions.
    expect(prov.master_sha256).toEqual(expect.any(String));
    expect(prov.master_asset_id).not.toBe(prov.master_sha256);
  });

  test('the four ids line up the way the system defines them', async () => {
    const { db, state } = fakeDb();
    const out = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const resolved = await svc.episodePanel(db, 'show-1', 'ep-1');
    const kept = await svc.panelState(db, 'show-1', 'ep-1', '1080p');

    // episodePanel reports the master resolved now.
    expect(resolved.panel.asset_id).toBe(state.master.id);
    // panelState reports the kept GENERATED panel, which is the pointer.
    expect(kept.panel.asset_id).toBe(out.panel.asset_id);
    expect(kept.panel.asset_id).toBe(state.pointer.asset_id);
    // With nothing moved, the master that drew it is the master resolved now.
    expect(provOf(state, out.panel.asset_id).master_asset_id).toBe(resolved.panel.asset_id);
    // The two families never collide.
    expect(resolved.panel.asset_id).not.toBe(kept.panel.asset_id);
  });

  test('a panel drawn from master A keeps pointing at A after the master becomes B', async () => {
    const a = fakeDb();
    const out = await svc.generatePanel(a.db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    expect(provOf(a.state, out.panel.asset_id).master_asset_id).toBe('asset-master');

    // The designation moves to different artwork, as legacy data can.
    a.state.master = { id: 'asset-master-B', url: MASTER_B, file_hash: null, updated_at: '2026-12-01T00:00:00.000Z', spots: SPOTS };

    // What is resolved now is B...
    const resolvedNow = await svc.episodePanel(a.db, 'show-1', 'ep-1');
    expect(resolvedNow.panel.asset_id).toBe('asset-master-B');
    // ...and the kept panel still records that A drew it. This is the whole
    // point: the record is of what happened, not of what would happen now.
    expect(provOf(a.state, out.panel.asset_id).master_asset_id).toBe('asset-master');

    // And the kept panel reads 'outdated', because the sources really did
    // change -- unchanged behaviour, now explicable from stored data.
    const st = await svc.panelState(a.db, 'show-1', 'ep-1', '1080p');
    expect(st.state).toBe('outdated');
  });

  test('provenance written before this field is still readable', async () => {
    const { db, state } = fakeDb();
    const out = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });

    // Strip the field, as a historical panel has it: no backfill, no
    // regeneration, and nothing may require it to be there.
    const row = state.assets.get(out.panel.asset_id);
    const meta = JSON.parse(row.metadata);
    delete meta.stats_panel_provenance.master_asset_id;
    row.metadata = JSON.stringify(meta);

    const st = await svc.panelState(db, 'show-1', 'ep-1', '1080p');
    expect(st.state).toBe('current');
    expect(st.panel.provenance.master_asset_id).toBeUndefined();
    // Every other field still reads.
    expect(st.panel.provenance.panel_sha256).toEqual(expect.any(String));
    expect(st.panel.provenance.source_fingerprint).toBe(st.fingerprint);
    expect(st.panel.provenance.positions_reviewed).toBe(true);
  });

  test('an unchanged request reuses the panel and does NOT add the field retroactively', async () => {
    const { db, state } = fakeDb();
    const first = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });

    // Make it look historical, then ask again with nothing changed.
    const row = state.assets.get(first.panel.asset_id);
    const meta = JSON.parse(row.metadata);
    delete meta.stats_panel_provenance.master_asset_id;
    row.metadata = JSON.stringify(meta);
    const metadataBefore = row.metadata;
    s3.__sent.length = 0;

    const again = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });

    // The idempotent path: the same panel, no new asset, nothing drawn or put.
    expect(again.panel.asset_id).toBe(first.panel.asset_id);
    expect(again.created).toBe(false);
    expect(s3.__sent.filter((c) => c.kind === 'put')).toEqual([]);
    // And the stored metadata is byte-identical: reuse writes nothing, so a
    // historical panel does not quietly gain the field.
    expect(state.assets.get(first.panel.asset_id).metadata).toBe(metadataBefore);
  });

  test('the fingerprint, the drawn bytes and every existing field are unchanged', async () => {
    const { db, state } = fakeDb();
    const inputs = await svc.captureInputs(db, 'show-1', 'ep-1', '1080p');
    const out = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const prov = provOf(state, out.panel.asset_id);

    // The fingerprint is the sources', computed before anything was drawn,
    // and the new field is not one of its inputs.
    expect(prov.source_fingerprint).toBe(inputs.source_fingerprint);
    expect(state.pointer.fingerprint).toBe(inputs.source_fingerprint);
    // The drawn file is still its own sha256.
    expect(state.assets.get(out.panel.asset_id).file_hash).toBe(prov.panel_sha256);
    expect(prov.panel_sha256).not.toBe(prov.source_fingerprint);
    // Every field that existed before still carries its own meaning.
    expect(Object.keys(prov).sort()).toEqual([
      'drawn_at', 'icon_sha256', 'master_asset_id', 'master_sha256',
      'panel_sha256', 'positions_reviewed', 'size', 'source_fingerprint',
    ]);
    expect(prov.size).toBe('1080p');
    expect(prov.positions_reviewed).toBe(true);
    expect(prov.icon_sha256.coin_icon).toEqual(expect.any(String));
    expect(prov.drawn_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

// ── Part C: a conflict is reported, and stops nothing (#3992) ──────────────
//
// The integration suite cannot prove a successful generation, because
// generatePanel writes the PNG to S3 and that suite does not stand S3 in.
// Here it does, and the real captureInputs, renderFrom and generatePanel run
// on real bytes -- so this is where "a conflict does not stop a panel being
// generated" can actually be shown rather than inferred.
describe('Part C: generation during a legacy designation conflict', () => {
  test('a conflict does not stop a panel being generated', async () => {
    const { db, state } = fakeDb();
    state.master.designation_count = 2;          // two live designations

    const out = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });

    // It was made, drawn and stored: the conflict refused nothing.
    expect(out.created).toBe(true);
    expect(out.panel.asset_id).toBeTruthy();
    expect(out.panel.url).toBeTruthy();
    expect(s3.__sent.some((c) => c.kind === 'put')).toBe(true);
    const row = state.assets.get(out.panel.asset_id);
    expect(row.file_hash).toEqual(expect.any(String));
    // And the episode now points at it, as it would with one designation.
    expect(state.pointer.asset_id).toBe(out.panel.asset_id);
  });

  test('the conflict is reported by every read, and the effective master is the resolved one', async () => {
    const { db, state } = fakeDb();
    state.master.designation_count = 3;

    const ep = await svc.episodePanel(db, 'show-1', 'ep-1');
    expect(ep.designation_count).toBe(3);
    expect(ep.designation_conflict).toBe(true);
    expect(ep.effective_master_asset_id).toBe(state.master.id);

    const out = await svc.generatePanel(db, { showId: 'show-1', episodeId: 'ep-1', size: '1080p' });
    const st = await svc.panelState(db, 'show-1', 'ep-1', '1080p');
    expect(st.designation_count).toBe(3);
    expect(st.designation_conflict).toBe(true);
    // The three identities stay distinct: the effective MASTER, the kept
    // GENERATED panel, and the master that drew it.
    expect(st.effective_master_asset_id).toBe(state.master.id);
    expect(st.panel.asset_id).toBe(out.panel.asset_id);
    expect(st.effective_master_asset_id).not.toBe(st.panel.asset_id);
    expect(st.panel.provenance.master_asset_id).toBe(state.master.id);
    // Freshness is unaffected by the conflict.
    expect(st.state).toBe('current');
  });

  test('one designation reports no conflict, and the PNG still renders', async () => {
    // The control: the same paths with a single designation, so a passing
    // conflict test cannot be passing for an unrelated reason.
    const { db, state } = fakeDb();
    expect(state.master.designation_count).toBeUndefined();   // defaults to 1

    const ep = await svc.episodePanel(db, 'show-1', 'ep-1');
    expect(ep.designation_count).toBe(1);
    expect(ep.designation_conflict).toBe(false);

    const png = await svc.renderPng(db, 'show-1', 'ep-1', '1080p');
    expect(png.buffer.slice(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  });

  test('the PNG renders during a conflict too, from the same bytes', async () => {
    const one = fakeDb();
    const a = await svc.renderPng(one.db, 'show-1', 'ep-1', '1080p');

    const two = fakeDb();
    two.state.master.designation_count = 2;
    const b = await svc.renderPng(two.db, 'show-1', 'ep-1', '1080p');

    // Byte for byte the same drawing: the count is reported, never drawn.
    expect(b.buffer.equals(a.buffer)).toBe(true);
  });
});
