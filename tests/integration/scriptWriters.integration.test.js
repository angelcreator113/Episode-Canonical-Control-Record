/**
 * Every script writer through the one save (architecture A1c R1, Evoni,
 * 2026-10-27; docs/reads/2026-10-27-a1c-r1-spec.md §4.1), on Postgres.
 *
 * W1  PUT  /episodes/:id                               (Save, Restore)
 * W2  PUT  /episodes/:id/script-locks                  (Approve)
 * W3  POST /episode-scripts/:episodeId/generate        (Script Writer)
 * W4  POST /episode-scripts/:scriptId/lock             (Script Writer lock)
 * W5  POST /world/:showId/events/:eventId/inject       (event tag)
 * W6  POST /world/:showId/events/:eventId/generate-episode   (draft_script)
 * W7  POST /world/:showId/events/:eventId/generate-script    (skeleton)
 * W8  POST /world/:showId/events/generate-episode-from-many  (draft_script)
 * W9  POST /episodes/:id/generate-beats                (skeleton)
 * W10 POST /episode-brief/:episodeId/generate-script   (grounded Regenerate)
 * Each also adds one to episodes.script_seq when it changes the text (i).
 *
 * Each writer: (a) writes the text it wrote before for the same input
 * (lock-keeping parity), (b) a forced failure of the version row leaves
 * text, locks and versions unchanged, (c) a row with line identities is
 * refused and nothing is written, (d) script_line_keys stays NULL on the
 * episode and every version, (e) script_voice_clips rows are identical
 * before and after, (f) a concurrent write is serialised by the row lock,
 * (g) a writer with an overwrite guard checks it under the row lock, and
 * (h) its counts-only identity-plan line names the writer and no words.
 *
 * Only the AI is stubbed (the Anthropic SDK and the grounded writer's model
 * call). The Script Writer's episode_scripts rows (W3, W4) are real rows in
 * a real table: the test database's own episode_scripts predates the
 * EpisodeScript model (its 2024 migration ran first, so the 2026-07-18 one
 * found the table there), so this suite runs that 2026-07-18 migration's
 * episode_scripts steps into a schema of its own and points the model at it.
 * Its foreign keys reach the real episodes and episode_briefs tables. The
 * episode, its versions and every other table are the real ones.
 */
jest.unmock('uuid');

const mockCreate = jest.fn();
jest.mock('@anthropic-ai/sdk', () => jest.fn().mockImplementation(() => ({ messages: { create: (...a) => mockCreate(...a) } })));
// The AI limiter counts every generator call here; the limiter itself is tested elsewhere.
jest.mock('../../src/middleware/aiRateLimiter', () => ({ aiRateLimiter: (_req, _res, next) => next() }));
const mockGrounded = jest.fn();
jest.mock('../../src/services/groundedScriptGeneratorService', () => ({
  ...jest.requireActual('../../src/services/groundedScriptGeneratorService'),
  generateGroundedScript: (...a) => mockGrounded(...a),
}));

const { Sequelize } = require('sequelize');
const request = require('supertest');
const crypto = require('crypto');
const app = require('../../src/app');
const TokenService = require('../../src/services/tokenService');
const models = require('../../src/models');
const scriptVersions = require('../../src/services/scriptVersions');
const episodeGenerator = require('../../src/services/episodeGeneratorService');
const { scriptKeepingLocks, splitScriptBeats } = require('../../src/utils/scriptBeatLocks');
const { scriptRevision } = require('../../src/utils/scriptRevision');

const { sequelize } = models;
const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const uuid = () => crypto.randomUUID();
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const rows = async (sql, replacements = {}) => (await run(sql, replacements))[0];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const beat = (n, name, body) => `## BEAT: ${n} · ${name}\n${body}`;

// The fixture: an approved beat 1, an unlocked beat 6 (the strategic
// reaction, where an event's tag goes), a beat 8.
const B1 = beat(1, 'Opening Ritual', 'Lala: "Bestie, come style me."\n(Lala twirls)');
const B2 = beat(6, 'Strategic Reaction', 'Prime: "This is the one."');
const B3 = beat(8, 'Transformation Loop', 'Lala: "Closet time."');
const FIXTURE = `${B1}\n\n${B2}\n\n${B3}`;
const LOCKS = [1];
// What a generator writes: every beat new, beat 1 included (which is kept).
const GENERATED = [
  beat(1, 'Opening Ritual', 'Lala: "A NEW OPENING THAT MUST NOT LAND."'),
  beat(6, 'Strategic Reaction', 'Prime: "New stakes."'),
  beat(8, 'Transformation Loop', 'Lala: "New closet."'),
].join('\n\n');
const EDITED = FIXTURE.replace('Closet time.', 'Closet time, edited.');
const withTag = (script, header, tag) => script.replace(`${header}\n`, `${header}\n${tag}\n`);
const SCHEMA = `a1c_r1_${crypto.randomUUID().slice(0, 8)}`;

(shouldSkip ? describe.skip : describe)('A1c R1: every script writer through the one save', () => {
  const show = uuid();
  const episodes = [];
  let token;
  let realEpisodeScript;
  // EpisodeScript on the real table in this suite's schema (see the header).
  let ScriptRow;
  let failScriptUpdate = false;
  // Each test from its own address (app.js trusts one proxy): the write
  // limiter (60 a minute per address) is not what is under test here.
  let testNumber = 0;
  const auth = (r) => r.set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', `10.27.${Math.floor(testNumber / 250)}.${testNumber % 250 + 1}`);
  // GET /episodes/:id sends the script, its locked beats and its revision to an
  // ADMIN only (Evoni, 2026-11-22); the writes below are still this editor's.
  const asAdmin = (r) => auth(r).set('Authorization', `Bearer ${TokenService.generateTokenPair({ id: 'test-admin-a1c', email: 'admin@a1c.dev', name: 'Admin', groups: ['ADMIN'], role: 'ADMIN' }).accessToken}`);

  beforeAll(async () => {
    process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'test-key-not-used';
    token = TokenService.generateTokenPair({ id: `test-a1c-${show.slice(0, 8)}`, email: 'w@a1c.dev', name: 'Writers', groups: ['USER', 'EDITOR'], role: 'USER' }).accessToken;
    await run(`INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:id, :n, :n, NOW(), NOW())`, { id: show, n: `a1c-${show.slice(0, 8)}` });
    realEpisodeScript = models.EpisodeScript;
    await run(`CREATE SCHEMA "${SCHEMA}"`);
    // The 2026-07-18 migration's episode_scripts steps, into this schema; its feed_posts steps are skipped.
    const migration = require('../../src/migrations/20260718000000-create-episode-scripts-and-feed-posts');
    const qi = sequelize.getQueryInterface();
    const mine = (t) => (t === 'episode_scripts' ? { tableName: t, schema: SCHEMA } : null);
    // Its foreign keys go to the real tables (public), not to copies in this schema.
    const toPublic = (attrs) => Object.fromEntries(Object.entries(attrs).map(([k, a]) => [k, typeof a?.references?.model === 'string'
      ? { ...a, references: { ...a.references, model: { tableName: a.references.model, schema: 'public' } } } : a]));
    await migration.up({
      createTable: (t, attrs, o) => (mine(t) ? qi.createTable(mine(t), toPublic(attrs), o) : Promise.resolve()),
      describeTable: (t) => qi.describeTable(mine(t) || t),
      addColumn: (t, ...rest) => qi.addColumn(mine(t) || t, ...rest),
      sequelize: { query: (sql, o) => (/feed_posts/.test(sql) ? Promise.resolve([[], 0]) : sequelize.query(sql.replace(/\bON episode_scripts\b/g, `ON "${SCHEMA}".episode_scripts`), o)) },
    }, Sequelize);
    ScriptRow = realEpisodeScript.schema(SCHEMA);
    const cols = await qi.describeTable({ tableName: 'episode_scripts', schema: SCHEMA });
    for (const c of Object.keys(realEpisodeScript.getAttributes())) expect(cols).toHaveProperty(realEpisodeScript.getAttributes()[c].field || c);
  });

  afterAll(async () => {
    models.EpisodeScript = realEpisodeScript;
    await run(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`).catch((err) => console.error('[cleanup] schema:', err.message));
    const eps = (await rows(`SELECT id FROM episodes WHERE show_id = :show`, { show })).map((r) => r.id);
    if (eps.length) {
      for (const table of ['episode_script_versions', 'script_voice_clips', 'episode_spending_lines', 'episode_briefs', 'scene_plans']) {
        // eslint-disable-next-line no-await-in-loop
        await run(`DELETE FROM ${table} WHERE episode_id IN (:eps)`, { eps }).catch((err) => console.error(`[cleanup] ${table}:`, err.message));
      }
    }
    await run(`UPDATE world_events SET used_in_episode_id = NULL WHERE show_id = :show`, { show });
    if (eps.length) await run(`DELETE FROM episodes WHERE id IN (:eps)`, { eps }).catch((err) => console.error('[cleanup] episodes:', err.message));
    await run(`DELETE FROM world_events WHERE show_id = :show`, { show }).catch((err) => console.error('[cleanup] world_events:', err.message));
    await run(`DELETE FROM shows WHERE id = :show`, { show }).catch((err) => console.error('[cleanup] shows:', err.message));
  });

  beforeEach(() => {
    testNumber += 1;
    mockCreate.mockReset();
    mockCreate.mockResolvedValue({ content: [{ text: GENERATED }], usage: { input_tokens: 1, output_tokens: 1 } });
    mockGrounded.mockReset();
    mockGrounded.mockResolvedValue({ script: GENERATED });
    // The Script Writer's rows (W3, W4) in the real table in this suite's schema.
    failScriptUpdate = false;
    models.EpisodeScript = ScriptRow;
  });
  afterEach(() => { jest.restoreAllMocks(); models.EpisodeScript = realEpisodeScript; });

  // ── fixtures and reads ───────────────────────────────────────────────────
  const makeEpisode = async ({ script = FIXTURE, locks = LOCKS, title = 'Gala Night' } = {}) => {
    const ep = uuid();
    episodes.push(ep);
    await run(`INSERT INTO episodes (id, show_id, title, episode_number, status, script_content, script_locked_beats, created_at, updated_at)
               VALUES (:ep, :show, :title, :n, 'draft', :script, CAST(:locks AS jsonb), NOW(), NOW())`,
    { ep, show, title, n: episodes.length + 100, script, locks: JSON.stringify(locks) });
    await run(`INSERT INTO episode_briefs (id, episode_id, show_id, created_at, updated_at) VALUES (:id, :ep, :show, NOW(), NOW())`, { id: uuid(), ep, show });
    await addClip(ep);
    return ep;
  };
  const addClip = (ep) => run(`INSERT INTO script_voice_clips (id, episode_id, beat_number, line_index, speaker, line_text, s3_key, url, created_at, updated_at)
               VALUES (:id, :ep, 1, 0, 'Lala', 'Bestie, come style me.', :key, :url, NOW() - interval '1 day', NOW() - interval '1 day')`,
  { id: uuid(), ep, key: `voice/${ep}/1-0.webm`, url: `https://example.invalid/${ep}.webm` });
  const makeEvent = async (over = {}) => {
    const id = uuid();
    await run(`INSERT INTO world_events (id, show_id, name, status, prestige, created_at, updated_at)
               VALUES (:id, :show, :name, 'ready', 5, NOW(), NOW())`, { id, show, name: over.name || `Velour Gala ${id.slice(0, 4)}` });
    return id;
  };
  const episodeRow = async (ep) => (await rows(`SELECT script_content, script_locked_beats, script_line_keys, script_seq::text AS script_seq FROM episodes WHERE id = :ep`, { ep }))[0];
  const versionRows = (ep) => rows(`SELECT source, script_content, script_line_keys FROM episode_script_versions WHERE episode_id = :ep ORDER BY created_at DESC, id DESC`, { ep });
  const clips = (ep) => rows(`SELECT * FROM script_voice_clips WHERE episode_id = :ep ORDER BY id`, { ep });
  const revisionOf = async (ep) => (await asAdmin(request(app).get(`/api/v1/episodes/${ep}`))).body.script_revision;
  const setKeys = (ep) => run(`UPDATE episodes SET script_line_keys = CAST(:k AS jsonb) WHERE id = :ep`, { ep, k: JSON.stringify({ v: 1, text_hash: 'x', lines: [], retired: [] }) });
  // The Script Writer's rows of an episode, as stored.
  const scriptRows = (ep) => rows(`SELECT id, version, status, script_text FROM "${SCHEMA}".episode_scripts WHERE episode_id = :ep ORDER BY version`, { ep });
  const makeScriptRow = async (ep, text = GENERATED) => {
    const row = await ScriptRow.create({ episode_id: ep, show_id: show, version: (await scriptRows(ep)).length + 1, status: 'draft', script_text: text });
    return row.id;
  };
  // A Script Writer row whose status can't be saved: the lock must roll the episode back too.
  const failScriptRowUpdate = () => {
    const real = ScriptRow.prototype.update;
    return jest.spyOn(ScriptRow.prototype, 'update').mockImplementation(async function update(...args) {
      if (args[0] && args[0].status === 'locked') throw new Error('forced script row failure');
      return real.apply(this, args);
    });
  };
  const newEpisodesOf = async (before) => (await rows(`SELECT id FROM episodes WHERE show_id = :show`, { show })).map((r) => r.id).filter((id) => !before.includes(id));
  const allEpisodeIds = async () => (await rows(`SELECT id FROM episodes WHERE show_id = :show`, { show })).map((r) => r.id);

  // A version row that is written and then fails: the whole save must roll back.
  const failVersions = () => {
    const real = scriptVersions.snapshotScript;
    return jest.spyOn(scriptVersions, 'snapshotScript').mockImplementation(async (...args) => {
      await real(...args);
      throw new Error('forced version failure');
    });
  };

  // Holds the episode row (SELECT ... FOR UPDATE), writes HELD into it, and
  // commits after `ms`: a write that started meanwhile must wait, then read HELD.
  const HELD = beat(1, 'Opening Ritual', 'Lala: "Bestie, come style me."\n(Lala twirls)') + '\n\n' + beat(6, 'Strategic Reaction', 'Prime: "Written by the other tab."');
  const holdRow = async (ep, ms = 600) => {
    const t = await sequelize.transaction();
    await sequelize.query(`SELECT id FROM episodes WHERE id = :ep FOR UPDATE`, { replacements: { ep }, transaction: t });
    await sequelize.query(`UPDATE episodes SET script_content = :s WHERE id = :ep`, { replacements: { ep, s: HELD }, transaction: t });
    let released = false;
    const done = sleep(ms).then(async () => { released = true; await t.commit(); });
    return { done, released: () => released };
  };

  // ── the writers ──────────────────────────────────────────────────────────
  // Each: setup() → ctx; drive(ctx) → response; the episode it writes (ctx.ep
  // or, for W6/W8, the new one); the text it should write (parity), or null
  // when the writer's own input is not known to the test.
  // The old marker rule, for a named-header script (where it found the beat).
  const legacyInject = (script, injection) => {
    let s = script.replace(/\[EVENT:[^\]]*\]/gi, '').replace(/\[LOCATION_HINT:[^\]]*\]/gi, '');
    const marker = ['## BEAT: STAKES', '## BEAT: REVEAL', '## BEAT: INTERRUPTION'].find((m) => s.indexOf(m) >= 0);
    const at = marker ? s.indexOf('\n', s.indexOf(marker)) + 1 : 0;
    s = s.substring(0, at) + injection + s.substring(at);
    return s.trim();
  };
  const fixtureRow = { script_content: FIXTURE, script_locked_beats: LOCKS };

  const WRITERS = [
    {
      id: 'W1', existing: true, revisioned: true,
      drive: async (ctx) => auth(request(app).put(`/api/v1/episodes/${ctx.ep}`)).send({ script_content: EDITED, script_revision: ctx.revision }),
      expected: () => scriptKeepingLocks(fixtureRow, EDITED, { keepExtras: true }).script,
    },
    {
      id: 'W2', existing: true, revisioned: true,
      drive: async (ctx) => auth(request(app).put(`/api/v1/episodes/${ctx.ep}/script-locks`)).send({ locked_beats: [1, 8], script_content: EDITED, script_revision: ctx.revision }),
      expected: () => require('../../src/utils/scriptBeatLocks').keepLockedBeats(EDITED, FIXTURE, [1], { keepExtras: true }).script,
      locksAfter: [1, 8],
    },
    {
      id: 'W3', existing: true, generator: true, guarded: true,
      drive: async (ctx, body = { confirmOverwrite: true }) => auth(request(app).post(`/api/v1/episode-scripts/${ctx.ep}/generate`)).send({ showId: show, ...body }),
      // The text the Script Writer row holds, as stored, with the episode's locked beats kept.
      expected: async (_res, ctx) => scriptKeepingLocks(fixtureRow, (await scriptRows(ctx.ep)).pop().script_text).script,
    },
    {
      id: 'W4', existing: true, guarded: true, revisioned: true,
      setup: async (ctx) => { ctx.scriptId = await makeScriptRow(ctx.ep); },
      // The page sends the episode's script revision it read (A1c R1, W4).
      drive: async (ctx, body = { confirmOverwrite: true }) => auth(request(app).post(`/api/v1/episode-scripts/${ctx.scriptId}/lock`)).send({ script_revision: ctx.revision, ...body }),
      expected: () => scriptKeepingLocks(fixtureRow, GENERATED).script,
    },
    {
      id: 'W5', existing: true,
      setup: async (ctx) => { ctx.ev = await makeEvent({ name: 'Velour Gala' }); },
      drive: async (ctx) => asAdmin(request(app).post(`/api/v1/world/${show}/events/${ctx.ev}/inject`)).send({ episode_id: ctx.ep }),
      // The tag as the route built it (its response's event_tag), on the lines after beat 6's header.
      expected: (res) => withTag(FIXTURE, '## BEAT: 6 · Strategic Reaction', res.body.event_tag),
    },
    {
      id: 'W6', created: true,
      setup: async (ctx) => { ctx.ev = await makeEvent(); },
      drive: async (ctx) => asAdmin(request(app).post(`/api/v1/world/${show}/events/${ctx.ev}/generate-episode`)).send({ draft_script: true }),
      expected: null,
    },
    {
      id: 'W7', existing: true, guarded: true,
      setup: async (ctx) => { ctx.ev = await makeEvent(); },
      drive: async (ctx, body = { confirmOverwrite: true }) => auth(request(app).post(`/api/v1/world/${show}/events/${ctx.ev}/generate-script`)).send({ episode_id: ctx.ep, ...body }),
      expected: null,
    },
    {
      id: 'W8', created: true,
      setup: async (ctx) => { ctx.ev = await makeEvent(); },
      drive: async (ctx) => asAdmin(request(app).post(`/api/v1/world/${show}/events/generate-episode-from-many`)).send({ event_ids: [ctx.ev], draft_script: true }),
      expected: null,
    },
    {
      id: 'W9', existing: true, guarded: true,
      drive: async (ctx, body = { confirmOverwrite: true }) => auth(request(app).post(`/api/v1/episodes/${ctx.ep}/generate-beats`)).send(body),
      expected: null,
    },
    {
      id: 'W10', existing: true, generator: true, guarded: true,
      drive: async (ctx, body = { confirmOverwrite: true }) => auth(request(app).post(`/api/v1/episode-brief/${ctx.ep}/generate-script`)).send({ showId: show, ...body }),
      expected: () => scriptKeepingLocks(fixtureRow, GENERATED).script,
    },
  ];

  // For W6/W8 the episode is made inside the request: the real generator
  // runs, then `after(episodeId)` sets the state a check needs on it.
  const onNewEpisode = (after) => {
    const real = episodeGenerator.generateEpisodeFromEvent;
    return jest.spyOn(episodeGenerator, 'generateEpisodeFromEvent').mockImplementation(async (...args) => {
      const result = await real(...args);
      await addClip(result.episode.id);
      if (after) await after(result.episode.id);
      return result;
    });
  };

  const prepare = async (w, opts = {}) => {
    const ctx = {};
    if (w.existing) {
      ctx.ep = await makeEpisode(opts.episode || {});
      ctx.revision = await revisionOf(ctx.ep);
    }
    if (w.setup) await w.setup(ctx);
    if (w.created) {
      ctx.before = await allEpisodeIds();
      onNewEpisode(opts.after || null);
    }
    return ctx;
  };
  const episodeOf = async (w, ctx) => (w.created ? (await newEpisodesOf(ctx.before))[0] : ctx.ep);

  describe.each(WRITERS)('$id', (w) => {
    test('(a) writes the text it wrote before, locked beats kept; (d) no line identity; (e) voice clips unchanged; (h) a counts-only plan line', async () => {
      const ctx = await prepare(w);
      const clipsBefore = w.existing ? await clips(ctx.ep) : null;
      const before = w.existing ? await episodeRow(ctx.ep) : null;
      const logSpy = jest.spyOn(console, 'log');
      const res = await w.drive(ctx);
      expect([200, 201]).toContain(res.status);
      const ep = await episodeOf(w, ctx);
      const row = await episodeRow(ep);
      if (w.expected) expect(row.script_content).toBe(await w.expected(res, ctx));
      // (h) One plan line for this write: the writer, counts, no words, hashes or keys.
      const plan = logSpy.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith('[line-identity-plan]') && l.includes(`"episode":"${ep}"`));
      expect(plan).toHaveLength(1);
      const json = JSON.parse(plan[0].slice('[line-identity-plan] '.length));
      expect(json).toMatchObject({ v: 1, writer: w.id, state: 'unkeyed' });
      expect(Object.keys(json).sort()).toEqual(['episode', 'kept_exact', 'kept_group', 'lines_after', 'lines_before', 'moved', 'ms', 'new', 'removed', 'source', 'state', 'uncertain_group', 'uncertain_similar', 'v', 'writer'].sort());
      expect(plan[0]).not.toMatch(/Bestie|Lala|Prime|BEAT|Velour|ln_/);
      if (w.existing) {
        // The approved beat is word for word as it was.
        expect(splitScriptBeats(row.script_content).beats.find((b) => b.number === 1).text).toBe(B1);
        expect(row.script_content).not.toContain('A NEW OPENING THAT MUST NOT LAND');
        expect(row.script_locked_beats).toEqual(w.locksAfter || LOCKS);
        const kept = await versionRows(ep);
        expect(kept[0].script_content).toBe(FIXTURE);
        expect(await clips(ep)).toEqual(clipsBefore);
      } else {
        expect(String(row.script_content || '').trim()).not.toBe('');
        expect((await clips(ep))).toHaveLength(1);
      }
      expect(row.script_line_keys).toBeNull();
      for (const v of await versionRows(ep)) expect(v.script_line_keys).toBeNull();
      expect(res.body.script_revision ?? res.body.data?.script_revision).toBe(scriptRevision(row.script_content));
      // (i) The save number: one more when the writer changed the text, none when it did not (decisions 1 and 2).
      if (w.existing) expect(row.script_seq).toBe((BigInt(before.script_seq) + (row.script_content !== before.script_content ? 1n : 0n)).toString());
      else expect(row.script_seq).toBe('1');
    });

    test('(b) a version row that fails rolls the whole save back', async () => {
      const ctx = await prepare(w);
      failVersions();
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const res = await w.drive(ctx);
      errSpy.mockRestore(); warnSpy.mockRestore();
      const ep = await episodeOf(w, ctx);
      const row = await episodeRow(ep);
      if (w.created) {
        // The episode is made; its draft is not, and nothing says it was.
        expect(res.status).toBe(201);
        expect(res.body.script_drafted).toBe(false);
        expect(String(row.script_content || '')).toBe('');
      } else if (w.id === 'W10') {
        // Generated but not saved, as before (GATE-03): the draft comes back, saved false.
        expect(res.body).toMatchObject({ success: false, saved: false, code: 'SCRIPT_GENERATED_NOT_SAVED' });
        expect(row.script_content).toBe(FIXTURE);
      } else {
        expect(res.status).toBeGreaterThanOrEqual(400);
        expect(row.script_content).toBe(FIXTURE);
        expect(row.script_locked_beats).toEqual(LOCKS);
      }
      expect(await versionRows(ep)).toEqual([]);
      // A save rolled back takes no save number.
      expect(row.script_seq).toBe('0');
      if (w.id === 'W4') expect((await scriptRows(ctx.ep)).map((r) => r.status)).toEqual(['draft']);
      if (w.id === 'W5') expect((await rows(`SELECT used_in_episode_id FROM world_events WHERE id = :ev`, { ev: ctx.ev }))[0].used_in_episode_id).toBeNull();
    });

    test('(c) an episode with line identities is refused, and nothing is written', async () => {
      const ctx = await prepare(w, { after: setKeys });
      if (w.existing) {
        await setKeys(ctx.ep);
        // The revision now includes the keys: a client sends the one it read.
        ctx.revision = await revisionOf(ctx.ep);
      }
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const res = await w.drive(ctx);
      warnSpy.mockRestore(); errSpy.mockRestore();
      const ep = await episodeOf(w, ctx);
      const row = await episodeRow(ep);
      if (w.created) {
        expect(res.status).toBe(201);
        expect(res.body.script_drafted).toBe(false);
        expect(String(row.script_content || '')).toBe('');
      } else {
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('LINE_IDENTITY_ACTIVE');
        expect(row.script_content).toBe(FIXTURE);
      }
      expect(row.script_line_keys).toEqual({ v: 1, text_hash: 'x', lines: [], retired: [] });
      expect(await versionRows(ep)).toEqual([]);
    });

    test('(f) a write that starts while the row is held waits for it, then reads what it committed', async () => {
      let hold;
      const ctx = await prepare(w, { after: async (id) => { hold = await holdRow(id); } });
      if (w.existing) hold = await holdRow(ctx.ep);
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const pending = w.drive(ctx).then((r) => ({ r, releasedFirst: hold.released() }));
      const { r: res, releasedFirst } = await pending;
      await hold.done;
      warnSpy.mockRestore();
      // It finished only after the other transaction let the row go.
      expect(releasedFirst).toBe(true);
      const ep = await episodeOf(w, ctx);
      const row = await episodeRow(ep);
      if (w.revisioned || w.generator) {
        // It read the revision before the other write; it is refused, not written over it.
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('SCRIPT_CHANGED');
        expect(row.script_content).toBe(HELD);
        if (w.generator) expect(res.body.draft).toEqual(expect.any(String));
      } else if (w.created) {
        // The draft is checked under the lock: the script written meanwhile stays.
        expect(res.status).toBe(201);
        expect(res.body.script_drafted).toBe(false);
        expect(row.script_content).toBe(HELD);
      } else {
        // It writes after it, and keeps what the other write committed as the version.
        expect([200, 201]).toContain(res.status);
        expect((await versionRows(ep))[0].script_content).toBe(HELD);
      }
    });

    // (g) for the writers that replace a whole script (W3, W4, W7, W9, W10); W1, W2 and W5 are (f), W6 and W8 skip under the lock (f).
    if (w.guarded) test('(g) its overwrite guard is checked under the lock: a script written while it waited is not replaced', async () => {
      // Empty when the writer starts (any check before the lock passes); the
      // other transaction writes a script while holding the row.
      const ctx = await prepare(w, { episode: { script: '', locks: [] } });
      const hold = await holdRow(ctx.ep);
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const res = await w.drive(ctx, {}).then((r) => ({ r, releasedFirst: hold.released() }));
      await hold.done;
      warnSpy.mockRestore(); errSpy.mockRestore();
      expect(res.releasedFirst).toBe(true);
      expect(res.r.status).toBe(409);
      // Read from the row as it is once locked: W4's page revision no longer matches (checked
      // first); the others meet the guard (the generators' revision check would refuse it too).
      expect(res.r.body.code).toBe(w.revisioned ? 'SCRIPT_CHANGED' : 'SCRIPT_OVERWRITE_CONFIRMATION_REQUIRED');
      if (w.generator) expect(res.r.body.saved).toBe(false);
      expect((await episodeRow(ctx.ep)).script_content).toBe(HELD);
      expect(await versionRows(ctx.ep)).toEqual([]);
      if (w.id === 'W4') expect((await scriptRows(ctx.ep)).map((r) => r.status)).toEqual(['draft']);
    });
  });

  // ── writer-specific checks ───────────────────────────────────────────────
  describe('W1 and W2: the revision', () => {
    test('a write with no revision is refused, also on an empty script; a stale one is refused with the current one', async () => {
      for (const script of [FIXTURE, '']) {
        // eslint-disable-next-line no-await-in-loop
        const ep = await makeEpisode({ script, locks: [] });
        // eslint-disable-next-line no-await-in-loop
        const missing = await auth(request(app).put(`/api/v1/episodes/${ep}`)).send({ script_content: 'x' });
        expect(missing.status).toBe(409);
        expect(missing.body.code).toBe('SCRIPT_REVISION_REQUIRED');
        // eslint-disable-next-line no-await-in-loop
        expect(missing.body.current_revision).toBe(await revisionOf(ep));
        // eslint-disable-next-line no-await-in-loop
        const stale = await auth(request(app).put(`/api/v1/episodes/${ep}`)).send({ script_content: 'x', script_revision: scriptRevision('an older script') });
        expect(stale.status).toBe(409);
        expect(stale.body.code).toBe('SCRIPT_CHANGED');
        // eslint-disable-next-line no-await-in-loop
        expect((await episodeRow(ep)).script_content).toBe(script);
      }
    });

    test('a title-only update needs no revision', async () => {
      const ep = await makeEpisode();
      const res = await auth(request(app).put(`/api/v1/episodes/${ep}`)).send({ title: 'A new title' });
      expect(res.status).toBe(200);
      expect((await episodeRow(ep)).script_content).toBe(FIXTURE);
      expect(await versionRows(ep)).toEqual([]);
    });

    test('the initial-write contract: a new episode\'s create answer carries the revision its first script is saved with', async () => {
      const created = await auth(request(app).post('/api/v1/episodes')).send({ title: 'Brand New', show_id: show, season_number: 1, episode_number: 900, status: 'draft' });
      expect(created.status).toBe(201);
      const ep = created.body.data.id;
      episodes.push(ep);
      expect(created.body.script_revision).toBe(scriptRevision(''));
      // Another tab saves a script first: the creator's first write is refused, not written over it.
      const other = await auth(request(app).put(`/api/v1/episodes/${ep}`)).send({ script_content: 'OTHER TAB', script_revision: created.body.script_revision });
      expect(other.status).toBe(200);
      const late = await auth(request(app).put(`/api/v1/episodes/${ep}`)).send({ script_content: 'SKELETON', script_revision: created.body.script_revision });
      expect(late.status).toBe(409);
      expect(late.body.code).toBe('SCRIPT_CHANGED');
      expect((await episodeRow(ep)).script_content).toBe('OTHER TAB');
    });

    test('W2: a lock with no text needs the revision too, and leaves the text as it is', async () => {
      const ep = await makeEpisode();
      const missing = await auth(request(app).put(`/api/v1/episodes/${ep}/script-locks`)).send({ locked_beats: [1, 2] });
      expect(missing.status).toBe(409);
      expect(missing.body.code).toBe('SCRIPT_REVISION_REQUIRED');
      expect((await episodeRow(ep)).script_locked_beats).toEqual(LOCKS);
      const ok = await auth(request(app).put(`/api/v1/episodes/${ep}/script-locks`)).send({ locked_beats: [1, 2], script_revision: await revisionOf(ep) });
      expect(ok.status).toBe(200);
      const row = await episodeRow(ep);
      expect(row.script_locked_beats).toEqual([1, 2]);
      expect(row.script_content).toBe(FIXTURE);
      expect(ok.body.script_revision).toBe(scriptRevision(FIXTURE));
    });
  });

  describe('W1: restore authority (C9)', () => {
    const OLD = `${B1}\n\n${beat(6, 'Strategic Reaction', 'Prime: "An older take."')}\n\n${B3}`;
    const versionOf = async (ep, text) => (await rows(`SELECT id FROM episode_script_versions WHERE episode_id = :ep AND script_content = :text`, { ep, text }))[0].id;
    // An episode whose history holds `then`, now saved as `now`.
    const withHistory = async (then, now = FIXTURE, locks = LOCKS) => {
      const ep = await makeEpisode({ script: then, locks });
      expect((await auth(request(app).put(`/api/v1/episodes/${ep}`)).send({ script_content: now, script_revision: await revisionOf(ep) })).status).toBe(200);
      return { ep, vid: await versionOf(ep, then) };
    };
    const restore = async (ep, text, vid, revision) => auth(request(app).put(`/api/v1/episodes/${ep}`)).send({ script_content: text, restored_from: vid, script_revision: revision ?? await revisionOf(ep) });

    test('the server\'s copy of the version is a restore', async () => {
      const { ep, vid } = await withHistory(OLD);
      const res = await restore(ep, OLD, vid);
      expect(res.status).toBe(200);
      expect((await episodeRow(ep)).script_content).toBe(OLD);
      expect((await versionRows(ep))[0]).toMatchObject({ source: 'restore', script_content: FIXTURE });
    });

    test('the server reads the version from its own history, not from the page', async () => {
      const { ep, vid } = await withHistory(OLD);
      // The stored version is not what the page holds: the page's text is not taken as it.
      await run(`UPDATE episode_script_versions SET script_content = :t WHERE id = :vid`, { vid, t: `${B1}\n\n${beat(6, 'Strategic Reaction', 'Prime: "What the server kept."')}\n\n${B3}` });
      const res = await restore(ep, OLD, vid);
      expect(res.status).toBe(200);
      expect((await versionRows(ep))[0]).toMatchObject({ source: 'save', script_content: FIXTURE });
    });

    test('text the browser makes up cannot pass as a restore of a real version', async () => {
      const { ep, vid } = await withHistory(OLD);
      const forged = `${B1}\n\n${beat(6, 'Strategic Reaction', 'Prime: "Never in History."')}\n\n${B3}`;
      const res = await restore(ep, forged, vid);
      expect(res.status).toBe(200);
      expect((await episodeRow(ep)).script_content).toBe(forged);
      expect((await versionRows(ep)).map((v) => v.source)).toEqual(['save', 'save']);
    });

    test('a normal Save, even of a version\'s exact text, is a save: only a named version, matched on the server, is a restore', async () => {
      const { ep } = await withHistory(OLD);
      const res = await auth(request(app).put(`/api/v1/episodes/${ep}`)).send({ script_content: OLD, script_revision: await revisionOf(ep) });
      expect(res.status).toBe(200);
      expect((await episodeRow(ep)).script_content).toBe(OLD);
      expect((await versionRows(ep)).map((v) => v.source)).toEqual(['save', 'save']);
    });

    test('a version of another episode, or a made-up id, is not a restore', async () => {
      const mine = await withHistory(OLD);
      const theirs = await withHistory(OLD);
      expect((await restore(mine.ep, OLD, theirs.vid)).status).toBe(200);
      expect((await versionRows(mine.ep))[0].source).toBe('save');
      const other = await withHistory(OLD);
      expect((await restore(other.ep, OLD, uuid())).status).toBe(200);
      expect((await versionRows(other.ep))[0].source).toBe('save');
    });

    test('a version edited after it was put back is an ordinary save', async () => {
      const { ep, vid } = await withHistory(OLD);
      const edited = `${OLD}\nLala: "edited after restoring"`;
      const res = await restore(ep, edited, vid);
      expect(res.status).toBe(200);
      expect((await episodeRow(ep)).script_content).toBe(edited);
      expect((await versionRows(ep))[0]).toMatchObject({ source: 'save', script_content: FIXTURE });
    });

    test('a restore keeps the approved beat as it is now, whether the page sent it or the version\'s', async () => {
      const THEN = `${beat(1, 'Opening Ritual', 'Lala: "the opening then"')}\n\n${beat(6, 'Strategic Reaction', 'Prime: "An older take."')}\n\n${B3}`;
      for (const pageSends of ['version as it was', 'version as the page puts it back']) {
        // eslint-disable-next-line no-await-in-loop
        const { ep, vid } = await withHistory(THEN, FIXTURE, []);
        // eslint-disable-next-line no-await-in-loop
        await run(`UPDATE episodes SET script_locked_beats = '[1]'::jsonb WHERE id = :ep`, { ep });
        const text = pageSends === 'version as it was' ? THEN : THEN.replace('Lala: "the opening then"', 'Lala: "Bestie, come style me."\n(Lala twirls)');
        // eslint-disable-next-line no-await-in-loop
        const res = await restore(ep, text, vid);
        expect(res.status).toBe(200);
        // eslint-disable-next-line no-await-in-loop
        const row = await episodeRow(ep);
        expect(splitScriptBeats(row.script_content).beats.find((b) => b.number === 1).text).toBe(B1);
        expect(row.script_content).toContain('Prime: "An older take."');
        // eslint-disable-next-line no-await-in-loop
        expect((await versionRows(ep))[0]).toMatchObject({ source: 'restore', script_content: FIXTURE });
      }
    });

    test('a restore sent from an older page is refused and writes over nothing', async () => {
      const { ep, vid } = await withHistory(OLD);
      const pageRevision = await revisionOf(ep);
      // Another tab saves meanwhile.
      const NEWER = FIXTURE.replace('Closet time.', 'Closet time, from the other tab.');
      expect((await auth(request(app).put(`/api/v1/episodes/${ep}`)).send({ script_content: NEWER, script_revision: pageRevision })).status).toBe(200);
      const res = await restore(ep, OLD, vid, pageRevision);
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: 'SCRIPT_CHANGED', current_revision: scriptRevision(NEWER) });
      expect((await episodeRow(ep)).script_content).toBe(NEWER);
      expect((await versionRows(ep)).map((v) => v.source)).toEqual(['save', 'save']);
      // And with no revision at all.
      expect((await auth(request(app).put(`/api/v1/episodes/${ep}`)).send({ script_content: OLD, restored_from: vid })).body.code).toBe('SCRIPT_REVISION_REQUIRED');
      expect((await episodeRow(ep)).script_content).toBe(NEWER);
    });
  });

  describe('W3 and W10: the script changed while the new one was written (C3)', () => {
    test('W3: 409 with the draft, nothing saved to the episode, the Script Writer row kept', async () => {
      const ep = await makeEpisode();
      mockCreate.mockImplementation(async () => {
        await run(`UPDATE episodes SET script_content = 'CHANGED ELSEWHERE' WHERE id = :ep`, { ep });
        return { content: [{ text: GENERATED }], usage: {} };
      });
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const res = await auth(request(app).post(`/api/v1/episode-scripts/${ep}/generate`)).send({ showId: show, confirmOverwrite: true });
      errSpy.mockRestore();
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: 'SCRIPT_CHANGED', saved: false, draft: expect.any(String) });
      // The Script Writer row is the draft, kept as a version of its own (spec §2.2, W3).
      const [kept] = await scriptRows(ep);
      expect(res.body.data.id).toBe(kept.id);
      expect(kept.status).toBe('draft');
      expect((await episodeRow(ep)).script_content).toBe('CHANGED ELSEWHERE');
      expect(await versionRows(ep)).toEqual([]);
    });

    test('W10: 409 with the draft, nothing saved', async () => {
      const ep = await makeEpisode();
      mockGrounded.mockImplementation(async () => {
        await run(`UPDATE episodes SET script_content = 'CHANGED ELSEWHERE' WHERE id = :ep`, { ep });
        return { script: GENERATED };
      });
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const res = await auth(request(app).post(`/api/v1/episode-brief/${ep}/generate-script`)).send({ showId: show, confirmOverwrite: true });
      errSpy.mockRestore();
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: 'SCRIPT_CHANGED', saved: false, draft: scriptKeepingLocks({ script_content: 'CHANGED ELSEWHERE', script_locked_beats: LOCKS }, GENERATED).script });
      expect((await episodeRow(ep)).script_content).toBe('CHANGED ELSEWHERE');
    });

    test('W10: a beat approved while it was written keeps its approved words (lock-only does not change the revision)', async () => {
      const ep = await makeEpisode({ locks: [] });
      mockGrounded.mockImplementation(async () => {
        await run(`UPDATE episodes SET script_locked_beats = '[8]'::jsonb WHERE id = :ep`, { ep });
        return { script: GENERATED };
      });
      const res = await auth(request(app).post(`/api/v1/episode-brief/${ep}/generate-script`)).send({ showId: show, confirmOverwrite: true });
      expect(res.status).toBe(200);
      const row = await episodeRow(ep);
      expect(splitScriptBeats(row.script_content).beats.find((b) => b.number === 8).text).toBe(B3);
      expect(row.script_content).toContain('A NEW OPENING THAT MUST NOT LAND');
    });
  });

  describe('W4 and W9: the overwrite guard (C6)', () => {
    test('W9: generate-beats asks before replacing a script', async () => {
      const ep = await makeEpisode();
      const res = await auth(request(app).post(`/api/v1/episodes/${ep}/generate-beats`)).send({});
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('SCRIPT_OVERWRITE_CONFIRMATION_REQUIRED');
      expect((await episodeRow(ep)).script_content).toBe(FIXTURE);
    });
  });

  // W3 and W4 on the real episode_scripts table (this suite's schema).
  describe('W3 and W4: the Script Writer row and the episode script together', () => {
    test('W4: the row is locked and the episode script saved in one commit', async () => {
      const ep = await makeEpisode();
      const id = await makeScriptRow(ep);
      const res = await auth(request(app).post(`/api/v1/episode-scripts/${id}/lock`)).send({ confirmOverwrite: true, script_revision: await revisionOf(ep) });
      expect(res.status).toBe(200);
      expect((await scriptRows(ep)).map((r) => r.status)).toEqual(['locked']);
      expect((await episodeRow(ep)).script_content).toBe(scriptKeepingLocks(fixtureRow, GENERATED).script);
      expect((await versionRows(ep)).map((v) => [v.source, v.script_content])).toEqual([['generate', FIXTURE]]);
    });

    test('W4: a row that can\'t be locked rolls the episode script and its version back', async () => {
      const ep = await makeEpisode();
      const id = await makeScriptRow(ep);
      failScriptRowUpdate();
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const res = await auth(request(app).post(`/api/v1/episode-scripts/${id}/lock`)).send({ confirmOverwrite: true, script_revision: await revisionOf(ep) });
      errSpy.mockRestore();
      expect(res.status).toBe(500);
      expect((await scriptRows(ep)).map((r) => r.status)).toEqual(['draft']);
      expect((await episodeRow(ep)).script_content).toBe(FIXTURE);
      expect(await versionRows(ep)).toEqual([]);
    });

    test('W4: an episode save that fails leaves the row unlocked', async () => {
      const ep = await makeEpisode();
      const id = await makeScriptRow(ep);
      failVersions();
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const res = await auth(request(app).post(`/api/v1/episode-scripts/${id}/lock`)).send({ confirmOverwrite: true, script_revision: await revisionOf(ep) });
      errSpy.mockRestore();
      expect(res.status).toBe(500);
      expect((await scriptRows(ep)).map((r) => r.status)).toEqual(['draft']);
      expect((await episodeRow(ep)).script_content).toBe(FIXTURE);
    });

    test('W4: an overwrite refused leaves both as they were', async () => {
      const ep = await makeEpisode();
      const id = await makeScriptRow(ep);
      const res = await auth(request(app).post(`/api/v1/episode-scripts/${id}/lock`)).send({ script_revision: await revisionOf(ep) });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('SCRIPT_OVERWRITE_CONFIRMATION_REQUIRED');
      expect((await scriptRows(ep)).map((r) => r.status)).toEqual(['draft']);
      expect((await episodeRow(ep)).script_content).toBe(FIXTURE);
      expect(await versionRows(ep)).toEqual([]);
    });

    test('W4: a stale or missing page revision locks nothing and leaves both as they were', async () => {
      const ep = await makeEpisode();
      const id = await makeScriptRow(ep);
      const pageRevision = await revisionOf(ep);
      // A script saved to the episode after the Script Writer page opened.
      const NEWER = FIXTURE.replace('Closet time.', 'Closet time, saved in the Script tab.');
      expect((await auth(request(app).put(`/api/v1/episodes/${ep}`)).send({ script_content: NEWER, script_revision: pageRevision })).status).toBe(200);
      const stale = await auth(request(app).post(`/api/v1/episode-scripts/${id}/lock`)).send({ confirmOverwrite: true, script_revision: pageRevision });
      expect(stale.status).toBe(409);
      expect(stale.body).toMatchObject({ code: 'SCRIPT_CHANGED', current_revision: scriptRevision(NEWER) });
      const missing = await auth(request(app).post(`/api/v1/episode-scripts/${id}/lock`)).send({ confirmOverwrite: true });
      expect(missing.status).toBe(409);
      expect(missing.body.code).toBe('SCRIPT_REVISION_REQUIRED');
      expect((await scriptRows(ep)).map((r) => r.status)).toEqual(['draft']);
      expect((await episodeRow(ep)).script_content).toBe(NEWER);
      expect((await versionRows(ep)).map((v) => v.script_content)).toEqual([FIXTURE]);
      // With the current revision it locks, after the overwrite question.
      const ok = await auth(request(app).post(`/api/v1/episode-scripts/${id}/lock`)).send({ confirmOverwrite: true, script_revision: stale.body.current_revision });
      expect(ok.status).toBe(200);
      expect((await scriptRows(ep)).map((r) => r.status)).toEqual(['locked']);
    });

    test('W4: an episode with line identities refuses the lock; the row stays a draft', async () => {
      const ep = await makeEpisode();
      const id = await makeScriptRow(ep);
      await setKeys(ep);
      const res = await auth(request(app).post(`/api/v1/episode-scripts/${id}/lock`)).send({ confirmOverwrite: true, script_revision: await revisionOf(ep) });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('LINE_IDENTITY_ACTIVE');
      expect((await scriptRows(ep)).map((r) => r.status)).toEqual(['draft']);
      expect((await episodeRow(ep)).script_content).toBe(FIXTURE);
    });

    test('W3: the new row and the episode script it saved hold the same script', async () => {
      const ep = await makeEpisode();
      const res = await auth(request(app).post(`/api/v1/episode-scripts/${ep}/generate`)).send({ showId: show, confirmOverwrite: true });
      expect(res.status).toBe(200);
      const [row] = await scriptRows(ep);
      expect(row).toMatchObject({ version: 1, status: 'draft', id: res.body.data.id });
      expect((await episodeRow(ep)).script_content).toBe(scriptKeepingLocks(fixtureRow, row.script_text).script);
      expect(res.body.script_revision).toBe(scriptRevision((await episodeRow(ep)).script_content));
    });

    test('W3: an overwrite refused before writing makes no row and changes nothing', async () => {
      const ep = await makeEpisode();
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const res = await auth(request(app).post(`/api/v1/episode-scripts/${ep}/generate`)).send({ showId: show });
      warnSpy.mockRestore();
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('SCRIPT_OVERWRITE_CONFIRMATION_REQUIRED');
      expect(await scriptRows(ep)).toEqual([]);
      expect(mockCreate).not.toHaveBeenCalled();
      expect((await episodeRow(ep)).script_content).toBe(FIXTURE);
    });

    test('W3: a stale revision (the script saved while it wrote) leaves the episode as saved; the row is the unsaved draft', async () => {
      const ep = await makeEpisode();
      mockCreate.mockImplementation(async () => {
        await run(`UPDATE episodes SET script_content = 'CHANGED ELSEWHERE' WHERE id = :ep`, { ep });
        return { content: [{ text: GENERATED }], usage: {} };
      });
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const res = await auth(request(app).post(`/api/v1/episode-scripts/${ep}/generate`)).send({ showId: show, confirmOverwrite: true });
      errSpy.mockRestore();
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: 'SCRIPT_CHANGED', saved: false });
      expect((await episodeRow(ep)).script_content).toBe('CHANGED ELSEWHERE');
      expect(await versionRows(ep)).toEqual([]);
      expect((await scriptRows(ep)).map((r) => r.status)).toEqual(['draft']);
    });

    test('W3: a failed episode save leaves the episode as it was and says so; the row is kept as the draft', async () => {
      const ep = await makeEpisode();
      failVersions();
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const res = await auth(request(app).post(`/api/v1/episode-scripts/${ep}/generate`)).send({ showId: show, confirmOverwrite: true });
      errSpy.mockRestore();
      expect(res.status).toBe(500);
      expect(res.body.saved).toBe(false);
      expect(res.body.error).toContain('kept as Script v1, but could not be saved to the episode');
      expect((await episodeRow(ep)).script_content).toBe(FIXTURE);
      expect(await versionRows(ep)).toEqual([]);
      expect(await scriptRows(ep)).toHaveLength(1);
    });
  });

  describe('W5: inject keeps its beat (C4, N6)', () => {
    const inject = (ev, ep) => asAdmin(request(app).post(`/api/v1/world/${show}/events/${ev}/inject`)).send({ episode_id: ep });
    const linkOf = async (ev) => (await rows(`SELECT used_in_episode_id, times_used FROM world_events WHERE id = :ev`, { ev }))[0];
    // The skeleton writers' named headers; STAKES_INTENTION is canonical beat 6.
    const NAMED = '## BEAT: OPENING_RITUAL\nLala: "Bestie, come style me."\n\n## BEAT: STAKES_INTENTION\nPrime: "This is the one."\n\n## BEAT: TRANSFORMATION\nLala: "Closet time."';
    const refusedAndUnlinked = async (res, ep, ev, script, body) => {
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject(body);
      expect((await episodeRow(ep)).script_content).toBe(script);
      expect(await versionRows(ep)).toEqual([]);
      expect((await linkOf(ev)).used_in_episode_id).toBeNull();
    };

    test('numbered headers: the tag goes in beat 6, not at the top, and the event is linked', async () => {
      const ep = await makeEpisode();
      const ev = await makeEvent({ name: 'Velour Gala' });
      const res = await inject(ev, ep);
      expect(res.status).toBe(200);
      const row = await episodeRow(ep);
      expect(row.script_content).toBe(withTag(FIXTURE, '## BEAT: 6 · Strategic Reaction', res.body.event_tag));
      expect(row.script_content.startsWith('## BEAT: 1 · Opening Ritual')).toBe(true);
      expect(splitScriptBeats(row.script_content).beats.find((b) => b.number === 1).text).toBe(B1);
      expect((await linkOf(ev)).used_in_episode_id).toBe(ep);
      expect(res.body.script_revision).toBe(scriptRevision(row.script_content));
    });

    test('named headers: the tag goes where it always went, and the event is linked', async () => {
      const ep = await makeEpisode({ script: NAMED, locks: [1] });
      const ev = await makeEvent({ name: 'Velour Gala' });
      const res = await inject(ev, ep);
      expect(res.status).toBe(200);
      const row = await episodeRow(ep);
      expect(row.script_content).toBe(legacyInject(NAMED, `${res.body.event_tag}\n`));
      expect(splitScriptBeats(row.script_content).beats.find((b) => b.number === 6).text).toContain('[EVENT: name="Velour Gala"');
      expect((await linkOf(ev)).used_in_episode_id).toBe(ep);
    });

    test('the intended beat approved (named): refused, naming it; nothing written or linked', async () => {
      const ep = await makeEpisode({ script: NAMED, locks: [1, 6] });
      const ev = await makeEvent();
      const res = await inject(ev, ep);
      await refusedAndUnlinked(res, ep, ev, NAMED, { code: 'INJECT_BLOCKED_BY_LOCK', reason: 'intended_beat_locked', beat_number: 6, beat_label: 'STAKES_INTENTION' });
      expect(res.body.error).toContain('Beat 6 · STAKES_INTENTION is approved');
    });

    test('the intended beat approved (numbered): refused, naming it', async () => {
      const ep = await makeEpisode({ locks: [1, 6] });
      const ev = await makeEvent();
      const res = await inject(ev, ep);
      await refusedAndUnlinked(res, ep, ev, FIXTURE, { code: 'INJECT_BLOCKED_BY_LOCK', reason: 'intended_beat_locked', beat_number: 6, beat_label: '6 · Strategic Reaction' });
      expect(res.body.error).toContain('Beat 6 · Strategic Reaction is approved');
    });

    test('an old tag in an approved beat: refused, naming that beat', async () => {
      const tagged = `${beat(1, 'Opening Ritual', '[EVENT: name="Old"]\nLala: "hi"')}\n\n${B2}`;
      const ep = await makeEpisode({ script: tagged, locks: [1] });
      const ev = await makeEvent();
      await refusedAndUnlinked(await inject(ev, ep), ep, ev, tagged, { code: 'INJECT_BLOCKED_BY_LOCK', reason: 'old_tag_in_locked_beat', beat_number: 1 });
    });

    test('no intended beat (numbered headers without 4, 5, 6 or 7): refused, never placed at the top', async () => {
      const script = `${B1}\n\n${B3}`;
      const ep = await makeEpisode({ script, locks: [] });
      const ev = await makeEvent();
      await refusedAndUnlinked(await inject(ev, ep), ep, ev, script, { code: 'INJECT_NO_INTENDED_BEAT', reason: 'no_intended_beat', beat_number: null });
    });

    test('no beat headers: refused', async () => {
      const script = 'Lala: "no headers here"';
      const ep = await makeEpisode({ script, locks: [] });
      const ev = await makeEvent();
      await refusedAndUnlinked(await inject(ev, ep), ep, ev, script, { code: 'INJECT_NO_INTENDED_BEAT', reason: 'no_beat_headers' });
    });

    test('no script yet: the event is attached with no tag, the script left empty, and the answer says so', async () => {
      const ep = await makeEpisode({ script: '', locks: [] });
      const ev = await makeEvent();
      const res = await inject(ev, ep);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ success: true, attached: true, script_tagged: false, script_revision: scriptRevision('') });
      expect(res.body.message).toContain('has no script yet, so its tag was not added');
      expect((await episodeRow(ep)).script_content).toBe('');
      expect(await versionRows(ep)).toEqual([]);
      expect((await linkOf(ev)).used_in_episode_id).toBe(ep);
    });

    test('the event\'s links do not depend on its tag: a script written later, without the tag, leaves them', async () => {
      const ep = await makeEpisode({ script: '', locks: [] });
      const ev = await makeEvent();
      expect((await inject(ev, ep)).body.script_tagged).toBe(false);
      // A script saved afterwards, with no event tag in it.
      expect((await auth(request(app).put(`/api/v1/episodes/${ep}`)).send({ script_content: FIXTURE, script_revision: await revisionOf(ep) })).status).toBe(200);
      expect((await linkOf(ev)).used_in_episode_id).toBe(ep);
      expect((await episodeRow(ep)).script_content).not.toContain('[EVENT:');
      // Injecting again now places the tag in beat 6; the link stays one link.
      const again = await inject(ev, ep);
      expect(again.status).toBe(200);
      expect(again.body.script_tagged).toBe(true);
      expect((await episodeRow(ep)).script_content).toBe(withTag(FIXTURE, '## BEAT: 6 · Strategic Reaction', again.body.event_tag));
      expect((await linkOf(ev)).used_in_episode_id).toBe(ep);
    });

    test('a tagged inject says so', async () => {
      const ep = await makeEpisode();
      const res = await inject(await makeEvent(), ep);
      expect(res.body.script_tagged).toBe(true);
    });
  });

  describe('W6, W7 and W8: the response is what was saved (C8)', () => {
    test('W6: the episode in the answer has the drafted script', async () => {
      const ev = await makeEvent();
      const before = await allEpisodeIds();
      const res = await asAdmin(request(app).post(`/api/v1/world/${show}/events/${ev}/generate-episode`)).send({ draft_script: true });
      expect(res.status).toBe(201);
      const [ep] = await newEpisodesOf(before);
      const row = await episodeRow(ep);
      expect(res.body.script_drafted).toBe(true);
      expect(res.body.data.episode.script_content).toBe(row.script_content);
      expect(res.body.data.script_revision).toBe(scriptRevision(row.script_content));
    });

    test('W7: the script in the answer is the saved one, the approved beat kept', async () => {
      const ep = await makeEpisode();
      const res = await auth(request(app).post(`/api/v1/world/${show}/events/${await makeEvent()}/generate-script`)).send({ episode_id: ep, confirmOverwrite: true });
      expect(res.status).toBe(200);
      const row = await episodeRow(ep);
      expect(res.body.script).toBe(row.script_content);
      expect(splitScriptBeats(res.body.script).beats.find((b) => b.number === 1).text).toBe(B1);
      expect(res.body.line_count).toBe(row.script_content.split('\n').length);
    });

    test('W8: the answer says it drafted, with the saved script\'s revision', async () => {
      const ev = await makeEvent();
      const before = await allEpisodeIds();
      const res = await asAdmin(request(app).post(`/api/v1/world/${show}/events/generate-episode-from-many`)).send({ event_ids: [ev], draft_script: true });
      expect(res.status).toBe(201);
      const [ep] = await newEpisodesOf(before);
      const row = await episodeRow(ep);
      expect(res.body.script_drafted).toBe(true);
      expect(res.body.script_revision).toBe(scriptRevision(row.script_content));
    });
  });
  // A filmed episode's script (Evoni, 2026-11-12): generators never replace
  // it; a person's own edit needs that episode's confirmation, sent with the
  // request and stored nowhere.
  describe('a filmed episode\'s script', () => {
    const filmedEpisodes = [];
    // Filmed for the script: a row in episode_raw_clips that is not removed
    // (Evoni, 2026-12-03).
    const film = async (ep, { removed = false } = {}) => {
      filmedEpisodes.push(ep);
      const id = uuid();
      await run(`INSERT INTO episode_raw_clips (id, episode_id, show_id, performer, label, s3_key_raw, beat_number, is_favorite, deleted_at, created_at, updated_at)
                 VALUES (:id, :ep, :show, 'justawoman', 'Take 1', :key, 1, true, ${removed ? 'NOW()' : 'NULL'}, NOW(), NOW())`,
      { id, ep, show, key: `episodes/${ep}/raw-clips/${id}/original.mp4` });
      return id;
    };
    const state = async (ep) => ({
      row: await episodeRow(ep),
      versions: await versionRows(ep),
      clips: await rows('SELECT * FROM episode_raw_clips WHERE episode_id = :ep ORDER BY id', { ep }),
      briefs: await rows('SELECT * FROM episode_briefs WHERE episode_id = :ep ORDER BY id', { ep }),
    });
    afterAll(async () => {
      if (filmedEpisodes.length) await run('DELETE FROM episode_raw_clips WHERE episode_id IN (:eps)', { eps: filmedEpisodes }).catch((err) => console.error('[cleanup] episode_raw_clips:', err.message));
    });

    const GENERATORS = WRITERS.filter((w) => ['W3', 'W5', 'W7', 'W9', 'W10'].includes(w.id));

    test.each(GENERATORS)('$id: refused with FILMED_SCRIPT_PROTECTED; the script, its locks, versions, save number, footage and brief are unchanged; no model is asked', async (w) => {
      const ctx = await prepare(w);
      await film(ctx.ep);
      const before = await state(ctx.ep);
      const scriptsBefore = await scriptRows(ctx.ep);
      const res = await w.drive(ctx);
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ success: false, code: 'FILMED_SCRIPT_PROTECTED', episode_id: ctx.ep, saved: false });
      expect(res.body.error).toMatch(/filmed/);
      expect(await state(ctx.ep)).toEqual(before);
      expect(before.row.script_content).toBe(FIXTURE);
      expect(mockCreate).not.toHaveBeenCalled();
      expect(mockGrounded).not.toHaveBeenCalled();
      // The Script Writer kept no new draft, and inject linked nothing.
      expect(await scriptRows(ctx.ep)).toEqual(scriptsBefore);
      if (ctx.ev) expect((await rows('SELECT used_in_episode_id, status FROM world_events WHERE id = :ev', { ev: ctx.ev }))[0]).toEqual({ used_in_episode_id: null, status: 'ready' });
    });

    test.each(GENERATORS.filter((w) => w.guarded))('$id: no flag lifts it: confirmOverwrite and the episode\'s own confirmation together are still refused', async (w) => {
      const ctx = await prepare(w);
      await film(ctx.ep);
      const res = await w.drive(ctx, { confirmOverwrite: true, confirm_filmed_edit: ctx.ep });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('FILMED_SCRIPT_PROTECTED');
      expect((await episodeRow(ctx.ep)).script_content).toBe(FIXTURE);
    });

    test('the generators\' routes say filmed before they ask "replace the script?"', async () => {
      for (const w of GENERATORS.filter((g) => ['W3', 'W7', 'W10'].includes(g.id))) {
        // eslint-disable-next-line no-await-in-loop
        const ctx = await prepare(w);
        // eslint-disable-next-line no-await-in-loop
        await film(ctx.ep);
        // eslint-disable-next-line no-await-in-loop
        const res = await w.drive(ctx, {});
        expect([w.id, res.status, res.body.code]).toEqual([w.id, 409, 'FILMED_SCRIPT_PROTECTED']);
      }
    });

    // Evoni, 2026-12-03: filmed means footage that is not removed.
    test('every take removed: the script is no longer filmed, and the generator replaces it', async () => {
      const w = WRITERS.find((x) => x.id === 'W10');
      const ctx = await prepare(w);
      await film(ctx.ep, { removed: true });
      const res = await w.drive(ctx, { confirmOverwrite: true });
      expect(res.body.code).toBeUndefined();
      expect(res.status).toBe(200);
    });

    test('one take removed and one still there: still filmed, the generator is refused', async () => {
      const w = WRITERS.find((x) => x.id === 'W10');
      const ctx = await prepare(w);
      await film(ctx.ep, { removed: true });
      await film(ctx.ep);
      const res = await w.drive(ctx, { confirmOverwrite: true });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('FILMED_SCRIPT_PROTECTED');
      expect(mockGrounded).not.toHaveBeenCalled();
    });

    test('a filmed episode with no script yet: a generator writes its first script', async () => {
      const w = WRITERS.find((x) => x.id === 'W9');
      const ctx = await prepare(w, { episode: { script: '', locks: [] } });
      await film(ctx.ep);
      const res = await w.drive(ctx, {});
      expect(res.status).toBe(200);
      expect((await episodeRow(ctx.ep)).script_content).toMatch(/## BEAT:/);
    });

    const save = (ep, body) => auth(request(app).put(`/api/v1/episodes/${ep}`)).send(body);

    test('W1 Save: refused without the confirmation, with another episode\'s, and with true; saved with its own; the next save must bring it again', async () => {
      const ep = await makeEpisode();
      const other = await makeEpisode();
      await film(ep);
      const before = await state(ep);
      const revision = await revisionOf(ep);
      for (const confirm of [undefined, other, true, 'true']) {
        // eslint-disable-next-line no-await-in-loop
        const res = await save(ep, { script_content: EDITED, script_revision: revision, ...(confirm === undefined ? {} : { confirm_filmed_edit: confirm }) });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ success: false, code: 'FILMED_SCRIPT_CONFIRMATION_REQUIRED', episode_id: ep, current_revision: revision });
      }
      expect(await state(ep)).toEqual(before);

      const ok = await save(ep, { script_content: EDITED, script_revision: revision, confirm_filmed_edit: ep });
      expect(ok.status).toBe(200);
      expect(ok.body.ignored_fields || []).not.toContain('confirm_filmed_edit');
      const after = await state(ep);
      expect(after.row.script_content).toBe(scriptKeepingLocks(fixtureRow, EDITED, { keepExtras: true }).script);
      expect(BigInt(after.row.script_seq)).toBe(BigInt(before.row.script_seq) + 1n);
      // The script it replaced is kept as a version; footage and brief are untouched.
      expect(after.versions).toHaveLength(before.versions.length + 1);
      expect(after.versions[0]).toMatchObject({ source: 'save', script_content: FIXTURE });
      expect(after.clips).toEqual(before.clips);
      expect(after.briefs).toEqual(before.briefs);

      // Nothing was remembered on the server: the same page, saving again without it, is asked again.
      const again = await save(ep, { script_content: FIXTURE, script_revision: ok.body.script_revision });
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('FILMED_SCRIPT_CONFIRMATION_REQUIRED');
      expect((await episodeRow(ep)).script_content).toBe(after.row.script_content);
    });

    test('one episode\'s confirmation does not save another filmed episode', async () => {
      const a = await makeEpisode();
      const b = await makeEpisode();
      await film(a);
      await film(b);
      expect((await save(a, { script_content: EDITED, script_revision: await revisionOf(a), confirm_filmed_edit: a })).status).toBe(200);
      const res = await save(b, { script_content: EDITED, script_revision: await revisionOf(b), confirm_filmed_edit: a });
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: 'FILMED_SCRIPT_CONFIRMATION_REQUIRED', episode_id: b });
      expect((await episodeRow(b)).script_content).toBe(FIXTURE);
    });

    test('W1 Save of fields other than the script, and of the same script text, needs no confirmation', async () => {
      const ep = await makeEpisode();
      await film(ep);
      expect((await save(ep, { title: 'Gala Night, retitled' })).status).toBe(200);
      const same = await save(ep, { script_content: FIXTURE, script_revision: await revisionOf(ep) });
      expect(same.status).toBe(200);
      expect((await episodeRow(ep)).script_content).toBe(FIXTURE);
    });

    test('W1 Restore of an earlier version is a person\'s edit: confirmation required, then restored', async () => {
      const ep = await makeEpisode();
      await film(ep);
      const first = await save(ep, { script_content: EDITED, script_revision: await revisionOf(ep), confirm_filmed_edit: ep });
      expect(first.status).toBe(200);
      const [version] = await rows('SELECT id FROM episode_script_versions WHERE episode_id = :ep ORDER BY created_at DESC, id DESC LIMIT 1', { ep });
      const refused = await save(ep, { script_content: FIXTURE, restored_from: version.id, script_revision: first.body.script_revision });
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('FILMED_SCRIPT_CONFIRMATION_REQUIRED');
      const ok = await save(ep, { script_content: FIXTURE, restored_from: version.id, script_revision: first.body.script_revision, confirm_filmed_edit: ep });
      expect(ok.status).toBe(200);
      expect((await episodeRow(ep)).script_content).toBe(FIXTURE);
    });

    test('W2 Approve: a lock alone needs no confirmation; a lock that also changes the text does', async () => {
      const ep = await makeEpisode();
      await film(ep);
      const locks = (body) => auth(request(app).put(`/api/v1/episodes/${ep}/script-locks`)).send(body);
      const alone = await locks({ locked_beats: [1, 8], script_revision: await revisionOf(ep) });
      expect(alone.status).toBe(200);
      expect((await episodeRow(ep)).script_locked_beats).toEqual([1, 8]);
      const revision = await revisionOf(ep);
      const withText = await locks({ locked_beats: [1, 8], script_content: FIXTURE.replace('This is the one.', 'This is the one, edited.'), script_revision: revision });
      expect(withText.status).toBe(409);
      expect(withText.body.code).toBe('FILMED_SCRIPT_CONFIRMATION_REQUIRED');
      expect((await episodeRow(ep)).script_content).toBe(FIXTURE);
      const ok = await locks({ locked_beats: [1, 8], script_content: FIXTURE.replace('This is the one.', 'This is the one, edited.'), script_revision: revision, confirm_filmed_edit: ep });
      expect(ok.status).toBe(200);
      expect((await episodeRow(ep)).script_content).toContain('This is the one, edited.');
    });

    test('W4 the Script Writer\'s Lock: both questions are asked, the draft stays a draft until answered, then it is locked and saved', async () => {
      const ep = await makeEpisode();
      const other = await makeEpisode();
      await film(ep);
      const id = await makeScriptRow(ep);
      const revision = await revisionOf(ep);
      const lock = (body) => auth(request(app).post(`/api/v1/episode-scripts/${id}/lock`)).send({ script_revision: revision, ...body });
      const draft = async () => (await scriptRows(ep)).find((r) => r.id === id).status;

      const first = await lock({});
      expect([first.status, first.body.code]).toEqual([409, 'SCRIPT_OVERWRITE_CONFIRMATION_REQUIRED']);
      for (const body of [{ confirmOverwrite: true }, { confirmOverwrite: true, confirm_filmed_edit: other }, { confirm_filmed_edit: ep }]) {
        // eslint-disable-next-line no-await-in-loop
        const res = await lock(body);
        expect(res.status).toBe(409);
        expect(res.body.code).toBe(body.confirmOverwrite ? 'FILMED_SCRIPT_CONFIRMATION_REQUIRED' : 'SCRIPT_OVERWRITE_CONFIRMATION_REQUIRED');
        // eslint-disable-next-line no-await-in-loop
        expect(await draft()).toBe('draft');
      }
      expect((await episodeRow(ep)).script_content).toBe(FIXTURE);

      const ok = await lock({ confirmOverwrite: true, confirm_filmed_edit: ep });
      expect(ok.status).toBe(200);
      expect(await draft()).toBe('locked');
      expect((await episodeRow(ep)).script_content).toBe(scriptKeepingLocks(fixtureRow, GENERATED).script);
      expect((await versionRows(ep))[0]).toMatchObject({ source: 'generate', script_content: FIXTURE });
    });

    test('the two suggestion routes return text and save nothing, filmed or not (regenerate-beat, rewrite-line)', async () => {
      const ep = await makeEpisode();
      await film(ep);
      const before = await state(ep);
      mockCreate.mockResolvedValue({ content: [{ text: '## BEAT: 6 · Strategic Reaction\nPrime: "A suggested line."' }], usage: { input_tokens: 1, output_tokens: 1 } });
      mockGrounded.mockResolvedValue({ script: '## BEAT: 6 · Strategic Reaction\nPrime: "A suggested line."' });
      const beatRes = await auth(request(app).post(`/api/v1/episode-brief/${ep}/regenerate-beat`)).send({ showId: show, beatNumber: 6, script: FIXTURE });
      const lineRes = await auth(request(app).post(`/api/v1/episode-brief/${ep}/rewrite-line`)).send({ showId: show, beatNumber: 6, line: 'Prime: "This is the one."', speaker: 'Prime' });
      // Each asked its model and answered with a suggestion; neither wrote the episode.
      expect([beatRes.status, lineRes.status]).toEqual([200, 200]);
      expect(mockCreate).toHaveBeenCalled();
      expect(await state(ep)).toEqual(before);
    });

    // A first take and a generator at once take turns on the episode row
    // (the take's attach holds it FOR SHARE; the save FOR UPDATE).
    describe('a first take and a generator at the same moment', () => {
      const w9 = () => WRITERS.find((x) => x.id === 'W9');
      test('the take commits first: the generator waited for it and is refused', async () => {
        const ctx = await prepare(w9());
        filmedEpisodes.push(ctx.ep);
        const t = await sequelize.transaction();
        await sequelize.query('SELECT id FROM episodes WHERE id = :ep FOR SHARE', { replacements: { ep: ctx.ep }, transaction: t });
        await sequelize.query(`INSERT INTO episode_raw_clips (id, episode_id, show_id, performer, s3_key_raw, created_at, updated_at)
          VALUES (:id, :ep, :show, 'lala', 'k', NOW(), NOW())`, { replacements: { id: uuid(), ep: ctx.ep, show }, transaction: t });
        let committed = false;
        const pending = w9().drive(ctx).then((res) => ({ res, sawCommit: committed }));
        await sleep(500);
        committed = true;
        await t.commit();
        const { res, sawCommit } = await pending;
        expect(sawCommit).toBe(true);
        expect([res.status, res.body.code]).toEqual([409, 'FILMED_SCRIPT_PROTECTED']);
        expect((await episodeRow(ctx.ep)).script_content).toBe(FIXTURE);
      });

      test('the generator commits first: the episode was not filmed yet, so it saved; the take then attaches, and the next generator is refused', async () => {
        const ctx = await prepare(w9());
        const first = await w9().drive(ctx);
        expect(first.status).toBe(200);
        const saved = (await episodeRow(ctx.ep)).script_content;
        expect(saved).not.toBe(FIXTURE);
        await film(ctx.ep);
        const second = await w9().drive(ctx);
        expect([second.status, second.body.code]).toEqual([409, 'FILMED_SCRIPT_PROTECTED']);
        expect((await episodeRow(ctx.ep)).script_content).toBe(saved);
      });
    });
  });
});

