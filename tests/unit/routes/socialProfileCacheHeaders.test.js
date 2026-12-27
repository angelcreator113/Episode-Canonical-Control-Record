/* eslint-disable global-require */
/**
 * The two account-dependent social-profile reads are never written down
 * (D8-2Q/D8-2R, Evoni, 2026-12-24).
 *
 * GET /api/v1/social-profiles and GET /api/v1/social-profiles/:id both run
 * under optionalAuth and both answer the SAME URL with different content: a
 * caller who is not an ADMIN gets the nine public columns
 * (services/publicSocialProfile), an ADMIN gets the whole row -- the private
 * reality, the secret connections and the rest of the production material.
 * Neither route declared any Cache-Control at all, so a shared cache, the
 * browser's own cache or a service worker was free to keep an ADMIN answer and
 * replay it, and a refusal with it.
 *
 * `Cache-Control: private, no-store` is therefore set before optionalAuth can
 * answer, on these two routes only. This suite proves it on every route-level
 * outcome that is actually reachable, and proves what must NOT change with it:
 * the public/ADMIN filtering, the non-numeric fall-through to the routers
 * mounted after this one (app.js:1652 mirror fields, :1670 underground), the
 * identity those routers receive, and unrelated routes.
 *
 * REAL: the social-profile router, the no-store middleware, optionalAuth, the
 * public-profile filtering, HS256 token verification.
 * SYNTHETIC: the model layer (injected through app.locals.db, which the routes
 * read first), the Cognito verifiers (so no JWKS document is ever fetched),
 * the Anthropic client and the AI rate limiter.
 *
 * Offline: no database, no Redis, no AWS, no provider call, no live endpoint.
 */

// The router builds an Anthropic client and a rate limiter at module scope; the
// established mocks below keep both inert. The Cognito client id is needed
// because the verifier factory reads it when the 503 case builds a verifier.
process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'test-anthropic-key';
process.env.COGNITO_CLIENT_ID = process.env.COGNITO_CLIENT_ID || 'test-client-id';

// The Cognito verifiers, mocked exactly as tests/unit/middleware/
// auth-access-verifier-infra.test.js does: this is how the real optionalAuth is
// driven to its real infrastructure-failure answer without any network at all.
const mockIdVerify = jest.fn();
const mockAccessVerify = jest.fn();
jest.mock('aws-jwt-verify', () => ({
  CognitoJwtVerifier: {
    create: jest.fn((opts) => ({ verify: opts.tokenUse === 'id' ? mockIdVerify : mockAccessVerify })),
  },
}));

// The two established router mocks, same form as the six existing
// socialProfileRoutes suites.
jest.mock('@anthropic-ai/sdk', () => jest.fn().mockImplementation(() => ({ messages: { create: jest.fn() } })));
jest.mock('../../../src/middleware/aiRateLimiter', () => ({ aiRateLimiter: (_req, _res, next) => next() }));

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');

const profileRouter = require('../../../src/routes/socialProfileRoutes');
const { PUBLIC_PROFILE_FIELDS } = require('../../../src/services/publicSocialProfile');

const EXPECTED = 'private, no-store';
const ID = 42;

// ── the row, with real private columns as sentinels ─────────────────────────
// Public (services/publicSocialProfile PUBLIC_PROFILE_FIELDS) and private
// (models/SocialProfile) column names, so the filtering under test is the real
// contract and not a shape invented here.
const PRIVATE_SENTINELS = {
  private_reality: 'PRIVATE-REALITY-SENTINEL',
  secret_connections: [{ handle: '@SECRET-CONNECTION-SENTINEL', type: 'hidden' }],
  real_signal: 'REAL-SIGNAL-SENTINEL',
  real_platform: 'REAL-PLATFORM-SENTINEL',
  full_profile: { note: 'FULL-PROFILE-SENTINEL' },
  moment_log: ['MOMENT-LOG-SENTINEL'],
  book_relevance: ['BOOK-RELEVANCE-SENTINEL'],
  follow_motivation: 'aspiration',
  celebrity_tier: 'micro',
  lala_relevance_score: 7,
  status: 'finalized',
  series_id: 1,
  is_justawoman_record: false,
};
const PUBLIC_VALUES = {
  id: ID,
  handle: '@lala',
  platform: 'instagram',
  display_name: 'Lala',
  vibe_sentence: 'a vibe',
  public_persona: 'a persona',
  city: 'Atlanta',
  follower_tier: 'micro',
  feed_layer: 'real_world',
};
const ROW = { ...PUBLIC_VALUES, ...PRIVATE_SENTINELS };
const SENTINEL_STRINGS = [
  'PRIVATE-REALITY-SENTINEL', 'SECRET-CONNECTION-SENTINEL', 'REAL-SIGNAL-SENTINEL',
  'REAL-PLATFORM-SENTINEL', 'FULL-PROFILE-SENTINEL', 'MOMENT-LOG-SENTINEL', 'BOOK-RELEVANCE-SENTINEL',
];

// ── the model double ────────────────────────────────────────────────────────
// It ignores `attributes` on purpose and always returns the whole row: the
// cut is made by the REAL publicSocialProfile, so the same double produces the
// public answer and the ADMIN answer, and the difference is the thing proven.
// SocialProfileFollower and RegistryCharacter are deliberately absent: both
// call sites guard on them (routes :1248/:1322/:3368, registryLink :56).
let db;
const makeDb = () => ({
  SocialProfile: {
    findAndCountAll: jest.fn(async () => ({ count: 1, rows: [ROW] })),
    findAll: jest.fn(async () => [{ status: 'finalized', count: '1' }]),
    findByPk: jest.fn(async (id) => (String(id) === String(ID) ? ROW : null)),
  },
  sequelize: { fn: (...a) => ({ fn: a }), col: (...a) => ({ col: a }) },
});

// ── the app, mounted exactly as src/app.js mounts these routers ─────────────
// app.js:1576 social profiles, :1652 mirror fields, :1670 underground -- the
// last two on the SAME path, which is what the non-numeric fall-through
// reaches. They are STUBS here: they record what they were handed. A stub
// proves the fall-through and the identity handed on; it does NOT establish
// end-to-end acceptance of the real underground or mirror-field routers.
let downstream;
const makeApp = () => {
  const app = express();
  app.use(express.json());
  app.locals.db = db;
  app.use('/api/v1/social-profiles', profileRouter);

  const after = express.Router();
  const record = (name) => (req, res) => {
    // The identity EXACTLY as the real optionalAuth produced it. Nothing is
    // defaulted, filled in or inferred here: `groups` and `raw.groups` are
    // read off req.user as they are, so the assertions below inspect the real
    // middleware's output and not a shape invented by this stub. MISSING is a
    // marker distinct from null, so "no identity attached at all" can never be
    // mistaken for the anonymous identity.
    downstream.push({
      name,
      path: req.path,
      user: req.user === undefined ? 'MISSING' : (req.user === null ? null : {
        id: req.user.id,
        email: req.user.email,
        groups: req.user.groups,
        rawGroups: req.user.raw ? req.user.raw.groups : 'NO-RAW',
        source: req.user.source,
      }),
    });
    return res.json({ downstream: name });
  };
  after.get('/underground', record('underground'));            // undergroundRoutes:128
  after.get('/feed', record('feed'));                          // undergroundRoutes:70
  after.get('/mirror/self-portrait', record('self-portrait')); // mirrorFieldRoutes:117
  app.use('/api/v1/social-profiles', after);

  app.get('/api/v1/unrelated', (req, res) => res.json({ ok: true }));
  return app;
};
let app;

// ── tokens: real HS256, verified by the real tokenService ───────────────────
const SECRET = process.env.JWT_SECRET;
const signed = (claims, options = {}) => jwt.sign(
  { sub: 'u1', email: 'someone@example.invalid', type: 'access', ...claims },
  SECRET,
  { algorithm: 'HS256', ...options },
);
const ADMIN = () => signed({ groups: ['ADMIN'] }, { expiresIn: '1h' });
const VIEWER = () => signed({ groups: ['viewer'] }, { expiresIn: '1h' });
const EXPIRED = () => signed({ groups: ['ADMIN'] }, { expiresIn: '-1h' });
const FORGED = () => jwt.sign(
  { sub: 'u1', email: 'someone@example.invalid', type: 'access', groups: ['ADMIN'] },
  'not-the-secret-this-app-uses-but-long-enough-anyway',
  { algorithm: 'HS256', expiresIn: '1h' },
);

// A Cognito-shaped token, so detectTokenAlgorithm sends it to the verifiers
// that are mocked above, and a FetchError from them is a real infra failure.
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const COGNITO_TOKEN = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64({ sub: 's', token_use: 'access' })}.sig`;
const fetchError = () => {
  const e = new Error('Response time-out (after 3000 ms.)');
  e.name = 'FetchError';
  return e;
};

const LIST = '/api/v1/social-profiles';
const PROFILE = `/api/v1/social-profiles/${ID}`;

let logs;
beforeEach(() => {
  db = makeDb();
  downstream = [];
  app = makeApp();
  mockIdVerify.mockReset();
  mockAccessVerify.mockReset();
  logs = [
    jest.spyOn(console, 'error').mockImplementation(() => {}),
    jest.spyOn(console, 'log').mockImplementation(() => {}),
    jest.spyOn(console, 'warn').mockImplementation(() => {}),
  ];
});
afterEach(() => { logs.forEach((s) => s.mockRestore()); });

// ───────────────────────────────────────────────────────────────────────────
describe('1 — a successful read of either route is never stored', () => {
  test('the list, anonymous', async () => {
    const res = await request(app).get(LIST);
    expect([res.status, res.headers['cache-control']]).toEqual([200, EXPECTED]);
    expect(Object.keys(res.body).sort()).toEqual(['pagination', 'profiles']);
    expect(res.body.profiles).toHaveLength(1);
  });

  test('the list, signed in but not an ADMIN', async () => {
    const res = await request(app).get(LIST).set('Authorization', `Bearer ${VIEWER()}`);
    expect([res.status, res.headers['cache-control']]).toEqual([200, EXPECTED]);
    expect(Object.keys(res.body).sort()).toEqual(['pagination', 'profiles']);
  });

  test('the list, an ADMIN', async () => {
    const res = await request(app).get(LIST).set('Authorization', `Bearer ${ADMIN()}`);
    expect([res.status, res.headers['cache-control']]).toEqual([200, EXPECTED]);
    // The ADMIN shape is the existing one, not the public one. All five keys,
    // exactly: crossoverCount is returned by the basis revision too
    // (c43e523ab src/routes/socialProfileRoutes.js:1395), so it is part of the
    // existing contract and not something the cache-header correction added.
    expect(Object.keys(res.body).sort()).toEqual([
      'crossoverCount',
      'displayCounts',
      'pagination',
      'profiles',
      'statusCounts',
    ]);
  });

  test('one profile, anonymous', async () => {
    const res = await request(app).get(PROFILE);
    expect([res.status, res.headers['cache-control']]).toEqual([200, EXPECTED]);
    expect(Object.keys(res.body)).toEqual(['profile']);
  });

  test('one profile, signed in but not an ADMIN', async () => {
    const res = await request(app).get(PROFILE).set('Authorization', `Bearer ${VIEWER()}`);
    expect([res.status, res.headers['cache-control']]).toEqual([200, EXPECTED]);
    expect(Object.keys(res.body)).toEqual(['profile']);
  });

  test('one profile, an ADMIN', async () => {
    const res = await request(app).get(PROFILE).set('Authorization', `Bearer ${ADMIN()}`);
    expect([res.status, res.headers['cache-control']]).toEqual([200, EXPECTED]);
    expect(Object.keys(res.body)).toEqual(['profile']);
  });
});

describe('2 — the existing authorization outcomes carry it too', () => {
  test('a forged token on the list: the existing answer, not stored', async () => {
    const res = await request(app).get(LIST).set('Authorization', `Bearer ${FORGED()}`);
    expect(res.headers['cache-control']).toBe(EXPECTED);
    // optionalAuth does not refuse a bad token: it answers as the public read.
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['pagination', 'profiles']);
  });

  test('a forged token on one profile: the existing answer, not stored', async () => {
    const res = await request(app).get(PROFILE).set('Authorization', `Bearer ${FORGED()}`);
    expect(res.headers['cache-control']).toBe(EXPECTED);
    expect(res.status).toBe(200);
  });

  test('an expired token on the list: the existing answer, not stored', async () => {
    const res = await request(app).get(LIST).set('Authorization', `Bearer ${EXPIRED()}`);
    expect(res.headers['cache-control']).toBe(EXPECTED);
    expect(res.status).toBe(200);
  });

  test('an expired token on one profile: the existing answer, not stored', async () => {
    const res = await request(app).get(PROFILE).set('Authorization', `Bearer ${EXPIRED()}`);
    expect(res.headers['cache-control']).toBe(EXPECTED);
    expect(res.status).toBe(200);
  });

  test('a forged or expired token is NOT read as an ADMIN', async () => {
    // The point of the two above: the answer is the PUBLIC one, so a cached
    // copy of it would not have been an ADMIN answer -- but a cached public
    // answer replayed to an admin is still wrong, which is why it is no-store.
    const forged = await request(app).get(LIST).set('Authorization', `Bearer ${FORGED()}`);
    expect(JSON.stringify(forged.body)).not.toContain('PRIVATE-REALITY-SENTINEL');
    const expired = await request(app).get(PROFILE).set('Authorization', `Bearer ${EXPIRED()}`);
    expect(JSON.stringify(expired.body)).not.toContain('PRIVATE-REALITY-SENTINEL');
  });

  test('the REAL optionalAuth infrastructure-failure 503 on the list, already not stored', async () => {
    mockIdVerify.mockRejectedValue(fetchError());
    mockAccessVerify.mockRejectedValue(fetchError());
    const res = await request(app).get(LIST).set('Authorization', `Bearer ${COGNITO_TOKEN}`);
    expect([res.status, res.headers['cache-control']]).toEqual([503, EXPECTED]);
    expect(res.body.code).toBe('AUTH_SERVICE_UNAVAILABLE');
    // It answered before the handler: nothing was read.
    expect(db.SocialProfile.findAndCountAll).not.toHaveBeenCalled();
  });

  test('the REAL optionalAuth infrastructure-failure 503 on one profile, already not stored', async () => {
    mockIdVerify.mockRejectedValue(fetchError());
    mockAccessVerify.mockRejectedValue(fetchError());
    const res = await request(app).get(PROFILE).set('Authorization', `Bearer ${COGNITO_TOKEN}`);
    expect([res.status, res.headers['cache-control']]).toEqual([503, EXPECTED]);
    expect(res.body.code).toBe('AUTH_SERVICE_UNAVAILABLE');
    expect(db.SocialProfile.findByPk).not.toHaveBeenCalled();
  });
});

describe('3 — the existing error answers carry it as well', () => {
  test('a profile that is not there: the existing 404, not stored', async () => {
    const res = await request(app).get('/api/v1/social-profiles/99999');
    expect([res.status, res.headers['cache-control']]).toEqual([404, EXPECTED]);
    expect(res.body).toEqual({ error: 'Not found' });
  });

  test('a list read that fails inside the handler: the existing 500, not stored', async () => {
    db.SocialProfile.findAndCountAll.mockRejectedValue(new Error('column does not exist'));
    const res = await request(app).get(LIST);
    expect([res.status, res.headers['cache-control']]).toEqual([500, EXPECTED]);
    expect(res.body).toEqual({ error: 'The profiles could not be read.' });
  });

  test('a profile read that fails inside the handler: the existing 500, not stored', async () => {
    db.SocialProfile.findByPk.mockRejectedValue(new Error('column does not exist'));
    const res = await request(app).get(PROFILE);
    expect([res.status, res.headers['cache-control']]).toEqual([500, EXPECTED]);
    expect(res.body).toEqual({ error: 'The profile could not be read.' });
  });
});

describe('4 — what is public and what is an ADMIN\u2019s, unchanged', () => {
  test('the list: a non-ADMIN gets the nine public columns and none of the private ones', async () => {
    const res = await request(app).get(LIST).set('Authorization', `Bearer ${VIEWER()}`);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.profiles[0]).sort()).toEqual([...PUBLIC_PROFILE_FIELDS].sort());
    const body = JSON.stringify(res.body);
    for (const sentinel of SENTINEL_STRINGS) expect(body).not.toContain(sentinel);
  });

  test('the list: an ADMIN still gets the whole row', async () => {
    const res = await request(app).get(LIST).set('Authorization', `Bearer ${ADMIN()}`);
    expect(res.status).toBe(200);
    const body = JSON.stringify(res.body);
    for (const sentinel of SENTINEL_STRINGS) expect(body).toContain(sentinel);
  });

  test('one profile: a non-ADMIN gets the nine public columns only', async () => {
    const res = await request(app).get(PROFILE).set('Authorization', `Bearer ${VIEWER()}`);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.profile).sort()).toEqual([...PUBLIC_PROFILE_FIELDS].sort());
    const body = JSON.stringify(res.body);
    for (const sentinel of SENTINEL_STRINGS) expect(body).not.toContain(sentinel);
  });

  test('one profile: an ADMIN still gets the whole row', async () => {
    const res = await request(app).get(PROFILE).set('Authorization', `Bearer ${ADMIN()}`);
    expect(res.status).toBe(200);
    const body = JSON.stringify(res.body);
    for (const sentinel of SENTINEL_STRINGS) expect(body).toContain(sentinel);
  });

  test('anonymous is a non-ADMIN read, on both', async () => {
    const list = await request(app).get(LIST);
    expect(Object.keys(list.body.profiles[0]).sort()).toEqual([...PUBLIC_PROFILE_FIELDS].sort());
    const one = await request(app).get(PROFILE);
    expect(Object.keys(one.body.profile).sort()).toEqual([...PUBLIC_PROFILE_FIELDS].sort());
  });
});

describe('5 — a non-numeric id still falls through, and carries no new header', () => {
  const NON_NUMERIC = [
    ['underground', '/api/v1/social-profiles/underground'],
    ['feed', '/api/v1/social-profiles/feed'],
    ['self-portrait', '/api/v1/social-profiles/mirror/self-portrait'],
  ];

  test.each(NON_NUMERIC)('%s reaches the router mounted after this one, unstamped', async (name, path) => {
    const res = await request(app).get(path);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ downstream: name });
    // THE POINT: the new policy is this router's own, not the shared mount's.
    expect(res.headers['cache-control']).toBeUndefined();
    expect(downstream.map((d) => d.name)).toEqual([name]);
  });

  test('optionalAuth still runs first: the downstream router gets the identity', async () => {
    const res = await request(app).get('/api/v1/social-profiles/underground')
      .set('Authorization', `Bearer ${ADMIN()}`);
    expect(res.status).toBe(200);
    expect(downstream).toHaveLength(1);
    // CHARACTERIZED, not changed (auth.js:409 `groups: decoded['cognito:groups']
    // || []`, :414 `raw: decoded`): a locally signed token carries its groups at
    // the top level, so the NORMALIZED array is empty and the claim itself
    // survives under raw. publicSocialProfile:52 reads both, which is why the
    // ADMIN reads above succeed. The role is therefore still carried to the
    // routers mounted after this one -- under raw, not under groups.
    expect(downstream[0].user).toEqual({
      id: 'u1',
      email: 'someone@example.invalid',
      groups: [],
      rawGroups: ['ADMIN'],
      source: 'local-hs256',
    });
    expect(res.headers['cache-control']).toBeUndefined();
  });

  test('a non-ADMIN identity is handed on as it is', async () => {
    await request(app).get('/api/v1/social-profiles/underground')
      .set('Authorization', `Bearer ${VIEWER()}`);
    expect(downstream[0].user).toEqual({
      id: 'u1',
      email: 'someone@example.invalid',
      groups: [],
      rawGroups: ['viewer'],
      source: 'local-hs256',
    });
    // The ADMIN/non-ADMIN distinction is preserved through the fall-through,
    // and it lives in raw: same normalized groups, different claims.
    await request(app).get('/api/v1/social-profiles/underground')
      .set('Authorization', `Bearer ${ADMIN()}`);
    expect(downstream).toHaveLength(2);
    expect(downstream[0].user.rawGroups).not.toEqual(downstream[1].user.rawGroups);
    expect(downstream.map((d) => d.user.rawGroups)).toEqual([['viewer'], ['ADMIN']]);
    expect(downstream.map((d) => d.user.groups)).toEqual([[], []]);
  });

  test('anonymous stays anonymous downstream', async () => {
    // auth.js:391 on a request with no Authorization header, and :439 on the
    // degraded infra path: req.user is null, not absent.
    await request(app).get('/api/v1/social-profiles/underground');
    expect(downstream[0].user).toBeNull();
    expect(downstream[0].user).not.toBe('MISSING');
  });

  test('CHARACTERIZED, not changed: an infra failure on a non-numeric id 503s before the fall-through', async () => {
    // Existing behaviour, recorded because the new pre-middleware sits beside
    // it: optionalAuth answers first, so the downstream router never runs --
    // and because the id is not numeric, no cache header is set on that 503.
    mockIdVerify.mockRejectedValue(fetchError());
    mockAccessVerify.mockRejectedValue(fetchError());
    const res = await request(app).get('/api/v1/social-profiles/underground')
      .set('Authorization', `Bearer ${COGNITO_TOKEN}`);
    expect(res.status).toBe(503);
    expect(downstream).toEqual([]);
    expect(res.headers['cache-control']).toBeUndefined();
  });
});

describe('6 — nothing else gained a cache policy', () => {
  test('an unrelated route on the same app is untouched', async () => {
    const res = await request(app).get('/api/v1/unrelated');
    expect([res.status, res.headers['cache-control']]).toEqual([200, undefined]);
  });

  test('a write to this router is untouched: the policy is on reads', async () => {
    // POST / exists on this router; it is not a read and must not be stamped.
    const res = await request(app).post(LIST).send({});
    expect(res.headers['cache-control']).toBeUndefined();
  });

  test('a HEAD of the list is the GET route, so it declares the same thing', async () => {
    const res = await request(app).head(LIST);
    expect([res.status, res.headers['cache-control']]).toEqual([200, EXPECTED]);
  });
});
