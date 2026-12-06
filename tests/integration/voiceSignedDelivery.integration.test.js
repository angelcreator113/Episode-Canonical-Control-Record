'use strict';

/**
 * D5b signed delivery, end to end on the legacy voice-clip path (Postgres).
 *
 * Voice audio lives in a private bucket. What a client is given is a
 * short-lived presigned GET computed on every read; what the database keeps is
 * the key, and the `url` column it has carried since migration
 * 20261020120000 (TEXT NOT NULL), still holding its unsigned value. The two
 * must not be confused: a signed link in a row would be a stored credential
 * that expires, and the NOT NULL column cannot simply be abandoned.
 *
 * So this suite holds the column and the payload apart:
 *   - the row keeps a non-null, UNSIGNED url and its s3_key (T5, T6);
 *   - the payload carries a signed url and no s3_key;
 *   - an unauthorized request is refused WITHOUT the signer being called at
 *     all, so nothing is signed for a caller who may not have it.
 *
 * Nothing contacts AWS: rawClipMedia is mocked, the signer included.
 */

jest.mock('uuid', () => ({ v4: () => require('crypto').randomUUID() }));
jest.mock('../../src/services/rawClipMedia', () => {
  const actual = jest.requireActual('../../src/services/rawClipMedia');
  return {
    ...actual,
    uploadFile: jest.fn(async (_p, key) => `https://s3.example/${key}`),
    removeFile: jest.fn(async () => {}),
    signedUrl: jest.fn(async (key) => `https://s3.example/${key}?X-Amz-Signature=stub&X-Amz-Expires=900`),
  };
});

const crypto = require('crypto');
const request = require('supertest');
const app = require('../../src/app');
const TokenService = require('../../src/services/tokenService');
const models = require('../../src/models');
const media = require('../../src/services/rawClipMedia');

const { sequelize } = models;
const shouldSkip =
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL?.includes('amazonaws.com') ||
  !process.env.DATABASE_URL?.includes('episode_metadata_test');

const uuid = () => crypto.randomUUID();
const run = (sql, replacements = {}) => sequelize.query(sql, { replacements });
const rows = async (sql, replacements = {}) => (await run(sql, replacements))[0];
const AUDIO = Buffer.from('not really audio');
// The query parameter a presigned GET carries, named once so the assertions can
// say "signed" and "not signed" without a real signature anywhere near them.
const SIG = 'X-Amz-Signature';

(shouldSkip ? describe.skip : describe)('D5b signed delivery: voice clips (Postgres)', () => {
  const show = uuid();
  const episodes = [];
  const token = (id, groups) => TokenService.generateTokenPair({ id, email: `${id}@d5b.dev`, name: id, groups, role: groups[0] }).accessToken;
  let admin;
  let viewer;

  beforeAll(async () => {
    await run('INSERT INTO shows (id, name, slug, created_at, updated_at) VALUES (:id, :n, :n, NOW(), NOW())', { id: show, n: `d5b-${show.slice(0, 8)}` });
    admin = token('test-d5b-admin', ['ADMIN']);
    viewer = token('test-d5b-viewer', ['USER']);
  });

  afterAll(async () => {
    if (episodes.length) {
      await run('DELETE FROM script_voice_clips WHERE episode_id IN (:e)', { e: episodes });
      await run('DELETE FROM episodes WHERE id IN (:e)', { e: episodes });
    }
    await run('DELETE FROM shows WHERE id = :show', { show });
    await sequelize.close();
  });

  beforeEach(() => { media.uploadFile.mockClear(); media.signedUrl.mockClear(); });

  const makeEpisode = async () => {
    const ep = uuid();
    episodes.push(ep);
    await run(`INSERT INTO episodes (id, show_id, title, episode_number, status, script_content, script_locked_beats, created_at, updated_at)
      VALUES (:ep, :show, 'D5b', :n, 'draft', '', '[]'::jsonb, NOW(), NOW())`, { ep, show, n: 7500 + episodes.length });
    return ep;
  };
  const upload = (ep, tok, line = 0) => {
    let r = request(app).post(`/api/v1/script-voice-clips/${ep}`);
    if (tok) r = r.set('Authorization', `Bearer ${tok}`);
    return r.field('beat_number', '3').field('line_index', String(line)).field('speaker', 'Lala').field('line_text', 'Gorgeous.')
      .attach('audio', AUDIO, { filename: 'voice.webm', contentType: 'audio/webm' });
  };
  const stored = (ep) => rows('SELECT id, s3_key, url FROM script_voice_clips WHERE episode_id = :ep AND deleted_at IS NULL', { ep });

  test('T5/T6 an upload keeps a non-null, unsigned url and its s3_key in the row, and answers with a signed url and no key', async () => {
    const ep = await makeEpisode();
    const made = await upload(ep, admin);
    expect(made.status).toBe(201);

    // The row: both columns present, and the url column is NOT a signed link.
    const [row] = await stored(ep);
    expect(row.s3_key).toBe(`episodes/${ep}/voice-clips/${row.id}.webm`);
    expect(row.url).toBe(`https://s3.example/${row.s3_key}`);
    expect(row.url).not.toContain(SIG);
    expect(row.url).not.toBeNull();

    // The payload: a signed link, computed from the key, and no key of its own.
    const clip = made.body.data ? made.body.data.clip || made.body.data : made.body.clip;
    expect(clip.url).toBe(`https://s3.example/${row.s3_key}?${SIG}=stub&X-Amz-Expires=900`);
    expect(clip).not.toHaveProperty('s3_key');
    expect(media.signedUrl).toHaveBeenCalledWith(row.s3_key);
  });

  test('every read signs afresh: listing the episode asks the signer again, and never returns the stored url', async () => {
    const ep = await makeEpisode();
    expect((await upload(ep, admin)).status).toBe(201);
    const [row] = await stored(ep);
    media.signedUrl.mockClear();

    const list = await request(app).get(`/api/v1/script-voice-clips/${ep}`).set('Authorization', `Bearer ${admin}`);
    expect(list.status).toBe(200);
    const clips = list.body.data?.clips || list.body.data || list.body.clips;
    expect(clips).toHaveLength(1);
    expect(clips[0].url).toContain(`${SIG}=stub`);
    expect(clips[0]).not.toHaveProperty('s3_key');
    expect(media.signedUrl).toHaveBeenCalledTimes(1);
    expect(media.signedUrl).toHaveBeenCalledWith(row.s3_key);
    // The row is untouched by reading it: still the unsigned url.
    expect((await stored(ep))[0].url).toBe(row.url);
  });

  test('nothing is signed for a caller who may not read: a signed-out list is 401 and the signer is never called', async () => {
    const ep = await makeEpisode();
    expect((await upload(ep, admin)).status).toBe(201);
    media.signedUrl.mockClear();

    const out = await request(app).get(`/api/v1/script-voice-clips/${ep}`);
    expect(out.status).toBe(401);
    expect(JSON.stringify(out.body)).not.toContain(SIG);
    expect(media.signedUrl).not.toHaveBeenCalled();
  });

  test('an unavailable bucket: the clip path DOES give the intended controlled 503, with the setting named and no link in it', async () => {
    const ep = await makeEpisode();
    expect((await upload(ep, admin)).status).toBe(201);
    const [row] = await stored(ep);

    // What requireAssetBucket throws when no bucket is configured.
    media.signedUrl.mockImplementationOnce(async () => {
      const e = new Error('No S3 bucket is set on the server (S3_PRIMARY_BUCKET)');
      e.status = 503;
      throw e;
    });
    const res = await request(app).get(`/api/v1/script-voice-clips/${ep}`).set('Authorization', `Bearer ${admin}`);

    // scriptVoiceClipRoutes.js:63 honours err.status, so this path answers 503
    // -- unlike the Voice Studio and episode-edit routes, which flatten it to
    // 500 because their senders only map their own typed errors.
    expect(res.status).toBe(503);
    expect(res.body.error).toContain('No S3 bucket is set');
    const body = JSON.stringify(res.body);
    expect(body).not.toContain(SIG);
    expect(body).not.toContain(row.s3_key);

    // Nothing was written, and the row still holds its unsigned url.
    expect((await stored(ep))[0].url).toBe(row.url);
  });

  test('no signed link reaches the application log on the success path', async () => {
    const spyErr = jest.spyOn(console, 'error').mockImplementation(() => {});
    const spyLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const ep = await makeEpisode();
      expect((await upload(ep, admin)).status).toBe(201);
      const list = await request(app).get(`/api/v1/script-voice-clips/${ep}`).set('Authorization', `Bearer ${admin}`);
      expect(list.status).toBe(200);
      const written = [...spyErr.mock.calls, ...spyLog.mock.calls].flat().map(String).join(' ');
      expect(written).not.toContain(SIG);
    } finally { spyErr.mockRestore(); spyLog.mockRestore(); }
  });

  test('a non-admin is refused before anything is signed, and an unknown episode signs nothing', async () => {
    const ep = await makeEpisode();
    expect((await upload(ep, admin)).status).toBe(201);
    media.signedUrl.mockClear();

    // Listing is an ADMIN's (scriptVoiceClipRoutes.js:80, requireAuth +
    // authorize(['ADMIN'])). The group check runs as middleware, so it is
    // settled before the handler reads a row, and nothing is signed.
    const asViewer = await request(app).get(`/api/v1/script-voice-clips/${ep}`).set('Authorization', `Bearer ${viewer}`);
    expect(asViewer.status).toBe(403);
    expect(JSON.stringify(asViewer.body)).not.toContain(SIG);
    expect(media.signedUrl).not.toHaveBeenCalled();

    media.signedUrl.mockClear();
    // An episode with no clips answers with an empty list (this route does not
    // check the episode exists), and an empty list signs nothing: the signer is
    // called once per row, never once per request.
    const missing = await request(app).get(`/api/v1/script-voice-clips/${uuid()}`).set('Authorization', `Bearer ${admin}`);
    expect(missing.status).toBe(200);
    expect(missing.body.data?.clips || missing.body.data || missing.body.clips).toEqual([]);
    expect(media.signedUrl).not.toHaveBeenCalled();
  });
});
