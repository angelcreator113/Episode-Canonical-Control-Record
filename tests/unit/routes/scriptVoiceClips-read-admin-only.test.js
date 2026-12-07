/**
 * Reading an episode's voice clips is for admins (Evoni, 2026-11-22). GET
 * /api/v1/script-voice-clips/:episodeId answered any signed-in account with
 * each clip's script line (line_text) and its audio URL. It now needs a
 * sign-in in the admin group, as recording a clip already did.
 *
 * The real router, auth middleware and service; the database is a stand-in.
 * (scriptVoiceClipRoutes.test.js covers the routes' behaviour with the auth
 * middleware stood in.)
 */
const mockQuery = jest.fn();
jest.mock('../../../src/models', () => ({ sequelize: { query: (...a) => mockQuery(...a), transaction: async (fn) => fn('tx') } }));
jest.mock('../../../src/services/rawClipMedia', () => ({
  TMP_DIR: require('os').tmpdir(),
  uploadFile: jest.fn(),
  removeFile: jest.fn(),
  // A read signs a link from the clip's s3_key through this one seam. Nothing
  // here reaches S3: the module is a stand-in (D5b; Evoni, 2026-12-07).
  signedUrl: jest.fn(async (key) => `https://s3.example/${key}?X-Amz-Signature=stub&X-Amz-Expires=900`),
}));

const express = require('express');
const request = require('supertest');
const media = require('../../../src/services/rawClipMedia');
const TokenService = require('../../../src/services/tokenService');

const app = express();
app.use(express.json());
app.use('/api/v1/script-voice-clips', require('../../../src/routes/scriptVoiceClipRoutes'));

const EP = '11111111-1111-4111-8111-111111111111';
const CLIP_ID = '22222222-2222-4222-8222-222222222222';
const token = (groups) => TokenService.generateTokenPair({
  id: `clips-${groups.join('-') || 'none'}`, email: 'clips@test.dev', name: 'clips', groups, role: groups[0],
}).accessToken;
const list = (auth, ep = EP) => {
  const r = request(app).get(`/api/v1/script-voice-clips/${ep}`);
  return auth ? r.set('Authorization', `Bearer ${auth}`) : r;
};

// A live row as the table defines it: s3_key and url are both NOT NULL
// (migration 20261020120000). The url column is the unsigned one written at
// upload; the delivery url a read hands back is signed from s3_key, and the
// two are held apart below.
const KEY = 'episodes/ep/voice-clips/v1.webm';
const STORED_URL = `https://bucket/${KEY}`;
const signed = (key) => `https://s3.example/${key}?X-Amz-Signature=stub&X-Amz-Expires=900`;
const CLIP = {
  id: CLIP_ID, episode_id: EP, beat_number: 8, line_index: 0, speaker: 'Lala', line_text: 'The unpublished line.',
  s3_key: KEY, url: STORED_URL, content_type: 'audio/webm', duration_seconds: '1.50', file_size_bytes: '2048',
  created_by: 'sub-123', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
};
// The payload: every column of the row but s3_key, the numbers as numbers, and
// url replaced by the signed link.
const { s3_key: _key, ...SHOWN } = CLIP;
const PAYLOAD = { ...SHOWN, url: signed(KEY), duration_seconds: 1.5, file_size_bytes: 2048 };

beforeEach(() => {
  mockQuery.mockReset();
  media.signedUrl.mockClear();
  mockQuery.mockImplementation(async (sql) => (/^\s*SELECT/.test(sql) ? [[CLIP]] : [[]]));
});

describe('GET /api/v1/script-voice-clips/:episodeId needs a sign-in in the admin group', () => {
  test('signed out: a 401, and nothing is read', async () => {
    expect((await list(null)).status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('signed in but not an admin: a 403, and nothing is read', async () => {
    for (const groups of [['USER'], ['EDITOR'], ['VIEWER'], ['USER', 'EDITOR'], []]) {
      const res = await list(token(groups));
      expect(res.status).toBe(403);
      expect(res.body.data).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('unpublished line');
    }
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('an admin: the episode\'s live clips, by named columns, as they were', async () => {
    const res = await list(token(['ADMIN']));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: [PAYLOAD] });
    // The link is signed from the row's key; the stored column is not served
    // as the delivery url, and the key itself is not handed out.
    expect(media.signedUrl).toHaveBeenCalledWith(KEY);
    expect(res.body.data[0].url).toBe(signed(KEY));
    expect(res.body.data[0].url).not.toBe(STORED_URL);
    expect(JSON.stringify(res.body)).not.toContain(STORED_URL);
    expect(res.body.data[0].s3_key).toBeUndefined();
    const [sql, options] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/deleted_at IS NULL/);
    expect(sql).not.toMatch(/SELECT\s+\*/);
    expect(options.replacements).toEqual({ episodeId: EP });
  });

  test('an admin, an id that is not an episode\'s: still a 404', async () => {
    expect((await list(token(['ADMIN']), 'nope')).status).toBe(404);
  });

  test('a row with no s3_key is not dressed up as a playable one, and the signer is not asked', async () => {
    // s3_key has been NOT NULL since the table was created, so this row cannot
    // exist live. If one reached a read the payload must say it has no audio,
    // not fall back to the stored column.
    const { s3_key: _k, ...keyless } = CLIP;
    mockQuery.mockImplementation(async (sql) => (/^\s*SELECT/.test(sql) ? [[keyless]] : [[]]));
    const res = await list(token(['ADMIN']));
    expect(res.status).toBe(200);
    expect(res.body.data[0].url).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain(STORED_URL);
    expect(media.signedUrl).not.toHaveBeenCalled();
  });

  test('nothing in this file can reach S3: the media module is the stand-in throughout', () => {
    for (const name of ['uploadFile', 'removeFile', 'signedUrl']) {
      expect(jest.isMockFunction(media[name])).toBe(true);
    }
    expect(signed(KEY)).not.toMatch(/amazonaws\.com/);
  });
});

describe('removing a clip is as it was: its recorder may, admin or not', () => {
  test('signed out is a 401; a signed-in account that is not an admin is not refused for the group', async () => {
    const del = (auth) => {
      const r = request(app).delete(`/api/v1/script-voice-clips/${EP}/${CLIP_ID}`);
      return auth ? r.set('Authorization', `Bearer ${auth}`) : r;
    };
    expect((await del(null)).status).toBe(401);
    mockQuery.mockImplementation(async () => [[]]);
    const res = await del(token(['USER']));
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Voice clip not found');
  });
});
