/* eslint-disable global-require */
/**
 * The private catalog is never written down (Evoni, 2026-12-19).
 *
 * The nine ADMIN-only asset reads answer with someone's private catalog, the
 * stored storage addresses in it, or a signed download address. None of that
 * may be kept by a shared cache, the browser's own cache or a service worker,
 * and neither may a REFUSAL: a cached 401 or 403 that is replayed later is as
 * much of a leak as a cached answer, and a cached refusal would also be served
 * to the admin who is allowed.
 *
 * So `Cache-Control: private, no-store` is set by the FIRST middleware on each
 * route, ahead of requireAuth and authorize. This suite proves it on all five
 * outcomes: an admin's answer, an anonymous 401, a bad-token 401, a non-admin
 * 403, and a read that fails inside the handler (500).
 *
 * It drives the REAL assets router through supertest with the REAL requireAuth,
 * the REAL authorize() and REAL HS256 tokens, so no verifier reaches for a JWKS
 * document. Only the model layer and the signer are synthetic. Offline: no AWS,
 * no database, no live endpoint.
 */

process.env.AWS_S3_BUCKET = 'test-asset-bucket';

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');

const mockSign = jest.fn(async () => 'https://example.invalid/signed?X-Amz-Signature=deadbeef');
const mockQuery = jest.fn(async () => [[]]);

// This suite loads the real assets router, which requires imageCostService,
// which requires aiCostTracker at module scope (inside a top-level try). That
// module auto-runs applyPatch(): it patches the Anthropic client, logs a
// banner and schedules a spend refresh that then calls AIUsageLog.sum on the
// mocked model layer. None of that belongs in an asset-authorization test.
// Same form as tests/unit/services/eventFillMissingService.test.js:10.
// TEST-ONLY: production AI cost tracking is untouched.
jest.mock('../../../src/services/aiCostTracker', () => ({}));

jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: (...a) => mockSign(...a),
}));

const readers = {};
const stubModel = (name) => {
  const m = {
    findAll: jest.fn(async () => []),
    findByPk: jest.fn(async () => null),
    findOne: jest.fn(async () => null),
    count: jest.fn(async () => 0),
    findAndCountAll: jest.fn(async () => ({ rows: [], count: 0 })),
  };
  readers[name] = m;
  return m;
};

jest.mock('../../../src/models', () => {
  const target = {
    sequelize: { query: (...a) => mockQuery(...a), QueryTypes: { SELECT: 'SELECT' } },
    Sequelize: { Op: {} },
  };
  const proxy = new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      if (typeof prop !== 'string') return undefined;
      if (prop === 'models') { t.models = proxy; return proxy; }
      t[prop] = stubModel(prop);
      return t[prop];
    },
  });
  return proxy;
});

const assetsRouter = require('../../../src/routes/assets');

const app = express();
app.use(express.json());
app.use('/api/v1/assets', assetsRouter);

const ID = '11111111-1111-4111-8111-111111111111';
const SECRET = process.env.JWT_SECRET;
const signed = (claims, options = {}) => jwt.sign(
  { sub: 'u1', email: 'someone@example.com', type: 'access', ...claims },
  SECRET,
  { algorithm: 'HS256', ...options }
);
const ADMIN = () => signed({ groups: ['ADMIN'] }, { expiresIn: '1h' });
const VIEWER = () => signed({ groups: ['viewer'] }, { expiresIn: '1h' });

/** The eight catalog reads, the download route, and the config read. */
const PROTECTED = [
  ['GET /', () => request(app).get('/api/v1/assets')],
  ['GET /eligible', () => request(app).get('/api/v1/assets/eligible?role=BG.MAIN')],
  ['GET /by-folder', () => request(app).get('/api/v1/assets/by-folder?folders=LALA')],
  ['GET /approved/:type', () => request(app).get('/api/v1/assets/approved/PROMO_LALA')],
  ['GET /pending', () => request(app).get('/api/v1/assets/pending')],
  ['GET /labels', () => request(app).get('/api/v1/assets/labels')],
  ['GET /:id', () => request(app).get(`/api/v1/assets/${ID}`)],
  ['GET /:id/usage', () => request(app).get(`/api/v1/assets/${ID}/usage`)],
  ['GET /:id/download/:type', () => request(app).get(`/api/v1/assets/${ID}/download/raw`)],
  ['GET /config/check', () => request(app).get('/api/v1/assets/config/check')],
];

const EXPECTED = 'private, no-store';

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockResolvedValue([[]]);
});

describe('Cache-Control on every outcome', () => {
  test.each(PROTECTED)('%s — an admin\'s answer is not stored', async (_name, send) => {
    const res = await send().set('Authorization', `Bearer ${ADMIN()}`);
    expect(res.headers['cache-control']).toBe(EXPECTED);
    // The header is there whatever the body turned out to be.
    expect(res.status).toBeGreaterThanOrEqual(200);
  });

  test.each(PROTECTED)('%s — an anonymous refusal is not stored', async (_name, send) => {
    const res = await send();
    expect([res.status, res.headers['cache-control']]).toEqual([401, EXPECTED]);
    expect(res.body.code).toBe('AUTH_REQUIRED');
  });

  test.each(PROTECTED)('%s — a refusal to a signed-in non-admin is not stored', async (_name, send) => {
    const res = await send().set('Authorization', `Bearer ${VIEWER()}`);
    expect([res.status, res.headers['cache-control']]).toEqual([403, EXPECTED]);
    expect(res.body.code).toBe('AUTH_GROUP_REQUIRED');
  });

  test.each(PROTECTED)('%s — a refusal of a forged token is not stored', async (_name, send) => {
    const forged = jwt.sign(
      { sub: 'u1', email: 'someone@example.com', type: 'access', groups: ['ADMIN'] },
      'not-the-secret-this-app-uses-but-long-enough-anyway',
      { algorithm: 'HS256', expiresIn: '1h' },
    );
    const res = await send().set('Authorization', `Bearer ${forged}`);
    expect([res.status, res.headers['cache-control']]).toEqual([401, EXPECTED]);
  });

  test('a read that fails inside the handler is not stored either', async () => {
    readers.Asset.findAll.mockRejectedValue(new Error('column EpisodeAsset.usage_type does not exist'));
    const res = await request(app).get('/api/v1/assets').set('Authorization', `Bearer ${ADMIN()}`);
    expect([res.status, res.headers['cache-control']]).toEqual([500, EXPECTED]);
    // And the server's own words are the body's business, not the header's.
    expect(res.headers['cache-control']).toBe(EXPECTED);
  });
});

describe('the header is set before authorization, not after it', () => {
  test('a refusal carries it even though the handler never ran', async () => {
    const res = await request(app).get('/api/v1/assets');
    expect(res.status).toBe(401);
    expect(res.headers['cache-control']).toBe(EXPECTED);
    // Proof the handler never ran: nothing was read and nothing was signed.
    const everyRead = Object.values(readers).flatMap((m) => Object.values(m));
    for (const fn of everyRead) expect(fn).not.toHaveBeenCalled();
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
  });

  test('every protected GET names noStore first, before requireAuth', () => {
    const src = require('fs').readFileSync(require.resolve('../../../src/routes/assets'), 'utf8');
    const guarded = src.match(/^router\.get\([^\n]*$/gm) || [];
    const protectedLines = guarded.filter((line) => line.includes("authorize(['ADMIN'])"));
    expect(protectedLines).toHaveLength(PROTECTED.length);
    for (const line of protectedLines) {
      expect(line).toMatch(/router\.get\('[^']*', noStore, requireAuth, authorize\(\['ADMIN'\]\)/);
    }
  });

  test('#4044 and the presentation protections are still in place on the download route', () => {
    const src = require('fs').readFileSync(require.resolve('../../../src/routes/assets'), 'utf8');
    expect(src).toMatch(/router\.get\('\/:id\/download\/:type', noStore, requireAuth, authorize\(\['ADMIN'\]\), validateUUIDParam\('id'\),/);
    expect(src).toMatch(/presentationHidden\(/);
    expect(src.match(/\boptionalAuth\b/g)).toBeNull();
  });
});
