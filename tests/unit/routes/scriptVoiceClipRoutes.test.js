// ============================================================================
// Voice clip routes (/api/v1/script-voice-clips; Teleprompter batch 3): only
// audio is taken; the file goes to S3 the raw clips' way, under
// episodes/<episode>/voice-clips/; saving soft-deletes the line's earlier
// clip in the same transaction; before the migration every route is a 409
// and no file goes to S3. Mocked: no database, no S3. The auth middleware is
// stood in here (every request is signed in, and authorize passes), so the
// admin gates are not shown by this file: the upload's is in
// scriptVoiceClipsOwnership.integration.test.js, and the list's (an ADMIN's
// since 2026-11-22) is in scriptVoiceClips-read-admin-only.test.js.
// ============================================================================
const express = require('express');
const request = require('supertest');

const mockQuery = jest.fn();
jest.mock('../../../src/models', () => ({ sequelize: { query: (...a) => mockQuery(...a), transaction: async (fn) => fn('tx') } }));
jest.mock('../../../src/middleware/auth', () => {
  const actual = jest.requireActual('../../../src/middleware/auth');
  return { ...actual, requireAuth: (req, _res, next) => { req.user = { id: 'u1' }; next(); }, authorize: () => (req, _res, next) => next() };
});
jest.mock('../../../src/services/rawClipMedia', () => {
  const os = require('os');
  const path = require('path');
  return {
    TMP_DIR: path.join(os.tmpdir(), 'voice-clips-test'),
    uploadFile: jest.fn(async (_p, key) => `https://bucket/${key}`),
    removeFile: jest.fn(async () => {}),
    signedUrl: jest.fn(async (key) => `https://s3.example/${key}?X-Amz-Signature=stub&X-Amz-Expires=900`),
  };
});

const media = require('../../../src/services/rawClipMedia');
const router = require('../../../src/routes/scriptVoiceClipRoutes');

const app = express();
app.use(express.json());
app.use('/api/v1/script-voice-clips', router);
const EP = '11111111-1111-4111-8111-111111111111';
const AUDIO = Buffer.from('not really audio');
// A clip has TWO urls and they are not interchangeable (D5b; Evoni,
// 2026-12-07). The `url` COLUMN is the unsigned one written at upload and is
// NOT NULL in the table (migration 20261020120000); what a read hands back is
// a short-lived signed GET computed from `s3_key`, through the one seam above.
// Every row fixture below therefore carries both, as a live row must, and the
// tests hold the two apart: the stored one must never be served as the
// delivery url, and a row with no key must not be dressed up as a valid one.
const KEY = `episodes/${EP}/voice-clips/v1.webm`;
const STORED_URL = `https://bucket/${KEY}`;
const signed = (key) => `https://s3.example/${key}?X-Amz-Signature=stub&X-Amz-Expires=900`;
let tableThere;

beforeEach(() => {
  mockQuery.mockReset();
  Object.values(media).forEach((fn) => fn?.mockClear?.());
  tableThere = true;
  mockQuery.mockImplementation(async (sql, opts = {}) => {
    if (/to_regclass/.test(sql)) return [[{ reg: tableThere ? 'script_voice_clips' : null }]];
    if (/FROM episodes WHERE id/.test(sql)) return [[{ id: EP }]];
    if (/^\s*UPDATE script_voice_clips SET deleted_at/.test(sql) && /line_index = :line/.test(sql)) return [[{ id: 'old-clip' }]];
    if (/^\s*INSERT INTO script_voice_clips/.test(sql)) return [[{ id: opts.replacements.id, beat_number: opts.replacements.beat, line_index: opts.replacements.line, duration_seconds: String(opts.replacements.duration), s3_key: opts.replacements.s3Key, url: opts.replacements.url }]];
    return [[]];
  });
});

const upload = (fields, file = { name: 'voice.webm', type: 'audio/webm' }) => {
  let r = request(app).post(`/api/v1/script-voice-clips/${EP}`);
  Object.entries(fields).forEach(([k, v]) => { r = r.field(k, v); });
  return file ? r.attach('audio', AUDIO, { filename: file.name, contentType: file.type }) : r;
};
const LINE = { beat_number: '8', line_index: '0', speaker: 'Lala', line_text: 'Gorgeous.', duration_seconds: '2.345' };

test('an upload goes to S3 and replaces the line’s earlier clip, in one transaction', async () => {
  const res = await upload(LINE);
  expect(res.status).toBe(201);
  expect(res.body.replaced).toBe('old-clip');
  expect(res.body.data).toMatchObject({ beat_number: 8, line_index: 0, duration_seconds: 2.35 });
  expect(media.uploadFile).toHaveBeenCalledWith(expect.any(String), expect.stringMatching(new RegExp(`^episodes/${EP}/voice-clips/[^/]+\\.webm$`)), 'audio/webm');
  // The key the file went to is the key the link is signed from, and the link
  // is what comes back -- not the unsigned column the insert stored.
  const wroteTo = media.uploadFile.mock.calls[0][1];
  expect(media.signedUrl).toHaveBeenCalledWith(wroteTo);
  expect(res.body.data.url).toBe(signed(wroteTo));
  expect(res.body.data.url).not.toBe(`https://bucket/${wroteTo}`);
  expect(res.body.data.s3_key).toBeUndefined();
  const calls = mockQuery.mock.calls.map(([sql, o]) => [sql.trim().split(/\s+/).slice(0, 3).join(' '), o.transaction]);
  expect(calls).toEqual(expect.arrayContaining([['UPDATE script_voice_clips SET', 'tx'], ['INSERT INTO script_voice_clips', 'tx']]));
  const insert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO/.test(sql))[1].replacements;
  expect(insert).toMatchObject({ speaker: 'Lala', lineText: 'Gorgeous.', createdBy: 'u1', contentType: 'audio/webm' });
  expect(media.removeFile).toHaveBeenCalled();
});

test('only audio; fields are checked', async () => {
  const res = await upload(LINE, { name: 'notes.txt', type: 'text/plain' });
  expect(res.status).toBe(400);
  expect(res.body.error).toMatch(/Only audio/);
  expect((await upload({ ...LINE, beat_number: '0' })).status).toBe(400);
  expect((await upload({ ...LINE, line_index: '-1' })).status).toBe(400);
  expect((await upload({ ...LINE, speaker: ' ' })).status).toBe(400);
  expect((await upload({ ...LINE, duration_seconds: '9999' })).status).toBe(400);
  expect((await upload(LINE, null)).status).toBe(400);
  expect(media.uploadFile).not.toHaveBeenCalled();
});

test('before the migration: 409 and nothing goes to S3; the list and delete say so too', async () => {
  tableThere = false;
  const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
  const res = await upload(LINE);
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('MIGRATION_PENDING');
  expect(media.uploadFile).not.toHaveBeenCalled();
  mockQuery.mockImplementation(async () => { throw Object.assign(new Error('relation "script_voice_clips" does not exist'), { original: { code: '42P01', message: 'relation "script_voice_clips" does not exist' } }); });
  const list = await request(app).get(`/api/v1/script-voice-clips/${EP}`);
  expect(list.status).toBe(409);
  expect(list.body.error).toMatch(/database update/);
  const del = await request(app).delete(`/api/v1/script-voice-clips/${EP}/22222222-2222-4222-8222-222222222222`);
  expect(del.status).toBe(409);
  expect(spy).toHaveBeenCalled();
  spy.mockRestore();
});

test('list and delete; a bad id is a 404', async () => {
  mockQuery.mockImplementation(async (sql) => {
    if (/FOR UPDATE/.test(sql)) return [[{ id: 'v1', created_by: 'u1' }]];
    return /^\s*SELECT/.test(sql)
      ? [[{ id: 'v1', duration_seconds: '1.50', file_size_bytes: '2048', s3_key: KEY, url: STORED_URL }]]
      : [[{ id: 'v1' }]];
  });
  const list = await request(app).get(`/api/v1/script-voice-clips/${EP}`);
  // The whole payload, so a column appearing or going missing is caught: the
  // numbers are numbers, the delivery url is the signed one, and s3_key and
  // the stored column are both absent.
  expect(list.body.data).toEqual([{ id: 'v1', duration_seconds: 1.5, file_size_bytes: 2048, url: signed(KEY) }]);
  expect(media.signedUrl).toHaveBeenCalledWith(KEY);
  expect(list.body.data[0].url).not.toBe(STORED_URL);
  expect(JSON.stringify(list.body)).not.toContain(STORED_URL);
  const del = await request(app).delete(`/api/v1/script-voice-clips/${EP}/22222222-2222-4222-8222-222222222222`);
  expect(del.status).toBe(200);
  expect((await request(app).get('/api/v1/script-voice-clips/nope')).status).toBe(404);
  expect((await request(app).delete(`/api/v1/script-voice-clips/${EP}/nope`)).status).toBe(404);
});

test('a row with no s3_key is not dressed up as a playable one, and no S3 call is made', async () => {
  // The table has had s3_key NOT NULL since it was created, so this row cannot
  // exist live. If one ever reached a read, the payload must say it has no
  // audio rather than fall back to the stored column -- and the signer must not
  // be asked for a link to nothing.
  mockQuery.mockImplementation(async (sql) => (/^\s*SELECT/.test(sql)
    ? [[{ id: 'v1', duration_seconds: '1.50', file_size_bytes: '2048', url: STORED_URL }]]
    : [[]]));
  const list = await request(app).get(`/api/v1/script-voice-clips/${EP}`);
  expect(list.status).toBe(200);
  expect(list.body.data).toEqual([{ id: 'v1', duration_seconds: 1.5, file_size_bytes: 2048, url: null }]);
  expect(media.signedUrl).not.toHaveBeenCalled();
});

test('nothing in this file can reach S3: the media module is the stand-in throughout', () => {
  // The three functions the routes and service use are all jest mocks, so no
  // AWS client is constructed and no request leaves the process. The signer's
  // answers name a stub host, never an AWS one.
  for (const name of ['uploadFile', 'removeFile', 'signedUrl']) {
    expect(jest.isMockFunction(media[name])).toBe(true);
  }
  expect(signed(KEY)).not.toMatch(/amazonaws\.com/);
  expect(require.cache[require.resolve('@aws-sdk/client-s3')]).toBeUndefined();
});
