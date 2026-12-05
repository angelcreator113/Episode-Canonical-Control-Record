/**
 * Speech voice identity, end to end (PR1, Evoni 2026-12-04): which provider
 * voice says a character's lines out loud, stored on her Character Registry
 * record.
 *
 * What this proves:
 * - permissions: ADMIN writes, a signed-in non-admin cannot, a stranger cannot;
 * - validation: the provider's own voice id is required and a display name is
 *   never turned into one; an unsupported provider, model or setting is refused;
 * - the server owns confirmed_by and confirmed_at;
 * - persistence, and that a character who has never had one reads as null;
 * - existing characters still save normally, and the general character PUT
 *   cannot set a speech voice;
 * - NOT RETROACTIVE: confirming or changing a voice leaves every other
 *   character, every writing-style field, and the Voice Studio tables
 *   (sources, takes, approvals) exactly as they were.
 *
 * No provider is contacted: PR1 has no transport. The network guard that runs
 * with the suite is the check on that.
 */
const request = require('supertest');
const crypto = require('crypto');
const app = require('../../src/app');
const TokenService = require('../../src/services/tokenService');
const models = require('../../src/models');

const { sequelize } = models;

const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const VOICE = 'JBFqnCBsd6RMkjVDRZzb';
const OTHER_VOICE = '21m00Tcm4TlvDq8ikWAM';

(shouldSkip ? describe.skip : describe)('speech voice identity', () => {
  const tag = crypto.randomUUID().slice(0, 8);
  const ids = { show: crypto.randomUUID(), reg: crypto.randomUUID(), lala: crypto.randomUUID(), other: crypto.randomUUID() };
  let admin;
  let editor;
  const url = (id) => `/api/v1/character-registry/characters/${id}/speech-voice`;
  const put = (body, id = ids.lala, token = admin) => request(app).put(url(id)).set('Authorization', `Bearer ${token}`).send(body);
  const get = (id = ids.lala, token = admin) => request(app).get(url(id)).set('Authorization', `Bearer ${token}`);

  /** A reading of everything this feature must never disturb. */
  const untouched = async () => {
    const [[other]] = await run('SELECT display_name, voice_signature, speech_voice, updated_at FROM registry_characters WHERE id = :other', ids);
    const [[lala]] = await run(`SELECT display_name, voice_signature, demographic_voice_signature, extra_fields
      FROM registry_characters WHERE id = :lala`, ids);
    const counts = {};
    for (const table of ['voice_source_assets', 'line_voice_candidates', 'line_voice_approvals']) {
      const [[reg]] = await run('SELECT to_regclass(:name) AS reg', { name: `public.${table}` });
      // eslint-disable-next-line no-await-in-loop
      counts[table] = reg.reg ? Number((await run(`SELECT count(*)::int AS n FROM ${table}`))[0][0].n) : 'absent';
    }
    return { other, lala, counts };
  };

  beforeAll(async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    admin = TokenService.generateTokenPair({ id: 'test-admin-voice', email: 'evoni@voice.dev', name: 'Evoni', groups: ['ADMIN'], role: 'ADMIN' }).accessToken;
    editor = TokenService.generateTokenPair({ id: 'test-editor-voice', email: 'ed@voice.dev', name: 'Ed', groups: ['USER', 'EDITOR'], role: 'USER' }).accessToken;
    await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:show, :name, :slug, NOW(), NOW())',
      { show: ids.show, name: `Voice ${tag}`, slug: `voice-${tag}` });
    await run("INSERT INTO character_registries (id, title, show_id, created_at, updated_at) VALUES (:reg, 'Voice', :show, NOW(), NOW())", ids);
    // Two characters, both created WITHOUT a speech voice, as every existing row is.
    await run(`INSERT INTO registry_characters (id, registry_id, character_key, display_name, voice_signature, demographic_voice_signature, created_at, updated_at)
      VALUES (:lala, :reg, :lalaKey, 'Lala', CAST(:sig AS jsonb), 'clipped, warm', NOW(), NOW())`,
    { ...ids, lalaKey: `lala-${tag}`, sig: JSON.stringify({ dialogue_patterns: ['trails off when hurt'] }) });
    await run(`INSERT INTO registry_characters (id, registry_id, character_key, display_name, created_at, updated_at)
      VALUES (:other, :reg, :otherKey, 'Prime', NOW(), NOW())`, { ...ids, otherKey: `prime-${tag}` });
  });

  afterAll(async () => {
    await run('DELETE FROM registry_characters WHERE registry_id = :reg', ids);
    await run('DELETE FROM character_registries WHERE id = :reg', ids);
    await run('DELETE FROM shows WHERE id = :show', ids);
    await sequelize.close();
  });

  it('a character who has never had a speech voice reads as none', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, speech_voice: null });
  });

  it('only an ADMIN may confirm one', async () => {
    expect((await request(app).put(url(ids.lala)).send({ provider: 'elevenlabs', voice_id: VOICE })).status).toBe(401);
    expect((await request(app).get(url(ids.lala))).status).toBe(401);
    expect((await put({ provider: 'elevenlabs', voice_id: VOICE }, ids.lala, editor)).status).toBe(403);
    expect((await get(ids.lala, editor)).status).toBe(403);
    // Nothing was stored by any of those.
    expect((await get()).body.speech_voice).toBeNull();
  });

  it('the provider voice id is required: a display name is never turned into one', async () => {
    const byName = await put({ provider: 'elevenlabs', voice_name: 'Lala — Soft & Dramatic v1' });
    expect(byName.status).toBe(400);
    expect(byName.body.code).toBe('NO_VOICE_ID');
    expect((await get()).body.speech_voice).toBeNull();
  });

  it('an unsupported provider, model or setting is refused, not stored', async () => {
    const cases = [
      [{ provider: 'openai', voice_id: VOICE }, 'BAD_PROVIDER'],
      [{ provider: 'elevenlabs', voice_id: VOICE, model_id: 'eleven_turbo_v2' }, 'BAD_MODEL'],
      [{ provider: 'elevenlabs', voice_id: VOICE, settings: { speed: 1.2 } }, 'BAD_SETTINGS'],
      [{ provider: 'elevenlabs', voice_id: 'not a voice id' }, 'BAD_VOICE_ID'],
      [{ provider: 'elevenlabs', voice_id: VOICE, confirmed_by: 'someone@else.dev' }, 'SERVER_OWNED_FIELD'],
      [{ provider: 'elevenlabs', voice_id: VOICE, confirmed_at: '1999-01-01T00:00:00.000Z' }, 'SERVER_OWNED_FIELD'],
    ];
    for (const [body, code] of cases) {
      // eslint-disable-next-line no-await-in-loop
      const res = await put(body);
      expect([res.status, res.body.code]).toEqual([400, code]);
    }
    expect((await get()).body.speech_voice).toBeNull();
  });

  it('an ADMIN confirms the voice; the server sets who confirmed it and when', async () => {
    const before = new Date();
    const res = await put({
      provider: 'ElevenLabs', voice_id: VOICE, voice_name: '  Lala — Soft & Dramatic v1  ',
      settings: { stability: 0.5, use_speaker_boost: true },
    });
    expect(res.status).toBe(200);
    expect(res.body.speech_voice).toMatchObject({
      provider: 'elevenlabs',
      voice_id: VOICE,
      voice_name: 'Lala — Soft & Dramatic v1',
      model_id: 'eleven_multilingual_sts_v2',
      settings: { stability: 0.5, use_speaker_boost: true },
      confirmed_by: 'evoni@voice.dev',
    });
    expect(new Date(res.body.speech_voice.confirmed_at).getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
    // It persists, and reads back the same.
    expect((await get()).body.speech_voice).toEqual(res.body.speech_voice);
  });

  it('a missing character is a 404, before and after a binding exists', async () => {
    const ghost = crypto.randomUUID();
    expect((await get(ghost)).status).toBe(404);
    expect((await put({ provider: 'elevenlabs', voice_id: VOICE }, ghost)).status).toBe(404);
  });

  it('existing characters still save normally, and the general PUT cannot set a speech voice', async () => {
    const res = await request(app)
      .put(`/api/v1/character-registry/characters/${ids.lala}`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ display_name: 'Lala', speech_voice: { provider: 'elevenlabs', voice_id: OTHER_VOICE } });
    expect(res.status).toBe(200);
    // The ordinary update worked and did NOT touch the binding: the dedicated
    // ADMIN endpoint is the only way in, so provenance is always real.
    expect((await get()).body.speech_voice.voice_id).toBe(VOICE);
  });

  it('changing the voice is not retroactive: no other row, writing field or take moves', async () => {
    const was = await untouched();
    const first = (await get()).body.speech_voice;

    const changed = await put({ provider: 'elevenlabs', voice_id: OTHER_VOICE, voice_name: 'Lala — Bright v2', model_id: 'eleven_english_sts_v2' });
    expect(changed.status).toBe(200);
    expect(changed.body.speech_voice).toMatchObject({ voice_id: OTHER_VOICE, model_id: 'eleven_english_sts_v2' });
    expect(changed.body.speech_voice.voice_id).not.toBe(first.voice_id);

    const now = await untouched();
    // The other character is byte-identical, timestamp included.
    expect(now.other).toEqual(was.other);
    expect(now.other.speech_voice).toBeNull();
    // Her writing-style voice fields are untouched: those mean prose, not sound.
    expect(now.lala).toEqual(was.lala);
    expect(now.lala.voice_signature).toEqual({ dialogue_patterns: ['trails off when hurt'] });
    expect(now.lala.demographic_voice_signature).toBe('clipped, warm');
    // No audio, take, candidate or approval was created, changed or removed.
    expect(now.counts).toEqual(was.counts);
  });
});
