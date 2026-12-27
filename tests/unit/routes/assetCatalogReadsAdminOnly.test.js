/* eslint-disable global-require */
/**
 * The eight asset catalog reads are an administrator's
 *
 * Amendment (Evoni, 2026-12-19, ADMIN-only across the asset catalog reads):
 * CP12 §5.21's 12th instance classified these eight GETs as Tier 4 — open,
 * consuming no req.user — so any anonymous caller could enumerate the whole
 * catalog and the stored storage addresses in it. That is the listing the
 * 2026-12-18 asset-presigner ruling named: "anyone at all could take an id from
 * the listing". Each read now carries requireAuth and then authorize(['ADMIN']),
 * ahead of its own validation and before anything is read.
 *
 * This suite drives the REAL assets router through supertest with the REAL
 * requireAuth, the REAL authorize() and the REAL userInGroup, against REAL
 * HS256 tokens. Only the model layer and the signer are synthetic, and both are
 * counting doubles, so a refusal can be shown to have read nothing and signed
 * nothing rather than merely to have answered the right number.
 *
 * For every refusal it checks that:
 *   1. the status and the code are the ones the contract names;
 *   2. no asset, label or usage row was read, by ANY query path — the two model
 *      readers the chain uses, the raw sequelize.query the presentation rule
 *      uses, and findOne/count besides;
 *   3. nothing was signed (the presigner was never called);
 *   4. none of the four storage sentinels came back.
 *
 * Offline: no AWS, no database, no live endpoint. Every token is HS256, so
 * verification is local (middleware/auth detectTokenAlgorithm → verifyViaHs256)
 * and no verifier ever reaches for a JWKS document.
 */

process.env.AWS_S3_BUCKET = 'test-asset-bucket';
const BUCKET = 'test-asset-bucket';

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize'); // the real one: the route builds symbol-keyed clauses

// ── sentinels a refusal must never return ───────────────────────────────────
const RAW_KEY = 'raw/2026/unreleased.mp4';
const PROCESSED_KEY = 'processed/2026/unreleased.mp4';
const SECRET_SIGNED = `https://${BUCKET}.s3.amazonaws.com/signed/XXXX?X-Amz-Signature=deadbeef`;
const SECRET_FILE = 'unreleased.mp4';
const SENTINELS = [RAW_KEY, PROCESSED_KEY, SECRET_SIGNED, SECRET_FILE];

// ── counting doubles ────────────────────────────────────────────────────────
const mockSign = jest.fn(async () => SECRET_SIGNED);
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

// One counting double per model, kept in a registry the tests can read, so
// "nothing was read" can be asserted across every reader and not just findByPk.
const readers = {};
const stubModel = (name) => {
  const m = {
    findAll: jest.fn(async () => []),
    findByPk: jest.fn(async () => null),
    findOne: jest.fn(async () => null),
    count: jest.fn(async () => 0),
    findAndCountAll: jest.fn(async () => ({ rows: [], count: 0 })),
    create: jest.fn(async () => ({})),
    update: jest.fn(async () => [0]),
    destroy: jest.fn(async () => 0),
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
const EPISODE_ID = '22222222-2222-4222-8222-222222222222';
const LABEL_ID = '33333333-3333-4333-8333-333333333333';

// ── valid fixtures, so an admin's answer can be checked for content ─────────
// A status alone proves nothing: every one of these routes answers 200 with an
// empty list when the catalogue is empty, which is also what a silently broken
// read looks like. Each admin case below therefore names an exact status AND
// the row that must come back through it.
const ASSET_FIELDS = {
  id: ID,
  name: 'Gala look 3',
  asset_type: 'PROMO_LALA',
  approval_status: 'APPROVED',
  media_type: 'image',
  s3_key_raw: RAW_KEY,
  s3_key_processed: PROCESSED_KEY,
  s3_url_raw: `https://${BUCKET}.s3.amazonaws.com/${RAW_KEY}`,
  s3_url_processed: `https://${BUCKET}.s3.amazonaws.com/${PROCESSED_KEY}`,
  metadata: { thumbnail_url: `https://${BUCKET}.s3.amazonaws.com/thumbs/${SECRET_FILE}.png` },
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
};
const LABEL_FIELDS = { id: LABEL_ID, name: 'Gala', color: '#B8962E', description: 'Gala night looks' };
// The usage row AssetService.getAssetUsage maps. Issue 3891 keeps the real
// table from carrying the columns the model names, so the shape is pinned here.
const USAGE_FIELDS = {
  episode_id: EPISODE_ID,
  usage_type: 'overlay',
  created_at: '2026-12-02T00:00:00.000Z',
  episode: { id: EPISODE_ID, episode_number: 7, title: 'The Gala' },
};

/** A Sequelize-shaped row: the service calls toJSON() on some of these. */
const row = (fields) => ({ ...fields, toJSON: () => ({ ...fields }), get: () => ({ ...fields }) });

/** Wire every reader the eight routes use to return exactly one real row. */
const withFixtures = () => {
  readers.Asset.findAll.mockResolvedValue([row(ASSET_FIELDS)]);
  readers.Asset.findByPk.mockResolvedValue(row(ASSET_FIELDS));
  readers.AssetLabel.findAll.mockResolvedValue([row(LABEL_FIELDS)]);
  // getAssetUsage lazily requires EpisodeAsset; touching it here makes its double.
  require('../../../src/models').EpisodeAsset.findAll.mockResolvedValue([USAGE_FIELDS]);
};

// ── tokens: all HS256, so every verification is local ───────────────────────
const SECRET = process.env.JWT_SECRET;
const signed = (claims, options = {}) => jwt.sign(
  { sub: 'u1', email: 'someone@example.com', name: 'someone', type: 'access', ...claims },
  SECRET,
  { algorithm: 'HS256', ...options }
);

const TOKENS = {
  noGroups: () => signed({ groups: [] }, { expiresIn: '1h' }),
  viewer: () => signed({ groups: ['viewer'] }, { expiresIn: '1h' }),
  editor: () => signed({ groups: ['USER', 'EDITOR'] }, { expiresIn: '1h' }),
  adminPlainClaim: () => signed({ groups: ['ADMIN'] }, { expiresIn: '1h' }),
  adminCognitoClaim: () => signed({ 'cognito:groups': ['ADMIN'] }, { expiresIn: '1h' }),
  expired: () => signed({ groups: ['ADMIN'] }, { expiresIn: '-1h' }),
  badSignature: () => jwt.sign(
    { sub: 'u1', email: 'someone@example.com', type: 'access', groups: ['ADMIN'] },
    'not-the-secret-this-app-uses-but-long-enough-anyway',
    { algorithm: 'HS256', expiresIn: '1h' }
  ),
};

// ── the eight reads CP12 §5.21 called Tier 4 ────────────────────────────────
const READS = [
  ['GET /', () => request(app).get('/api/v1/assets')],
  ['GET /eligible', () => request(app).get('/api/v1/assets/eligible?role=BG.MAIN')],
  ['GET /by-folder', () => request(app).get('/api/v1/assets/by-folder?folders=LALA')],
  ['GET /approved/:type', () => request(app).get('/api/v1/assets/approved/PROMO_LALA')],
  ['GET /pending', () => request(app).get('/api/v1/assets/pending')],
  ['GET /labels', () => request(app).get('/api/v1/assets/labels')],
  ['GET /:id', () => request(app).get(`/api/v1/assets/${ID}`)],
  ['GET /:id/usage', () => request(app).get(`/api/v1/assets/${ID}/usage`)],
];

/** Every read this chain can perform, across every model and the raw query. */
const everyReader = () => {
  const calls = [];
  for (const [name, model] of Object.entries(readers)) {
    for (const fn of ['findAll', 'findByPk', 'findOne', 'count', 'findAndCountAll']) {
      if (model[fn].mock.calls.length) calls.push(`${name}.${fn}`);
    }
  }
  if (mockQuery.mock.calls.length) calls.push('sequelize.query');
  return calls;
};

const noLeak = (res) => {
  const body = JSON.stringify(res.body) + String(res.text || '');
  for (const sentinel of SENTINELS) expect(body).not.toContain(sentinel);
};

beforeEach(() => {
  mockSign.mockClear();
  mockQuery.mockClear();
  mockQuery.mockImplementation(async () => [[]]);
  for (const model of Object.values(readers)) {
    for (const fn of Object.keys(model)) model[fn].mockClear();
  }
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { jest.restoreAllMocks(); });

// ───────────────────────────────────────────────────────────────────────────
// Refusals
// ───────────────────────────────────────────────────────────────────────────

describe('no sign-in: every catalog read refuses, reads nothing and signs nothing', () => {
  test.each(READS)('%s: 401 AUTH_REQUIRED', async (_name, read) => {
    const res = await read();
    expect([res.status, res.body.code]).toEqual([401, 'AUTH_REQUIRED']);
    expect(everyReader()).toEqual([]);
    expect(mockSign).not.toHaveBeenCalled();
    noLeak(res);
  });
});

describe('a header present but unusable: the sign-in check says which, and still nothing is read', () => {
  const BAD_HEADERS = [
    ['no scheme', 'abcdef', 401, 'AUTH_INVALID_FORMAT'],
    ['wrong scheme', 'Token abcdef', 401, 'AUTH_INVALID_FORMAT'],
    ['bearer with no token', 'Bearer', 401, 'AUTH_INVALID_FORMAT'],
    ['bearer with too many parts', 'Bearer a b', 401, 'AUTH_INVALID_FORMAT'],
  ];
  test.each(BAD_HEADERS)('GET / with %s', async (_label, header, status, code) => {
    const res = await request(app).get('/api/v1/assets').set('Authorization', header);
    expect([res.status, res.body.code]).toEqual([status, code]);
    expect(everyReader()).toEqual([]);
    expect(mockSign).not.toHaveBeenCalled();
  });

  test.each(READS)('%s with an invalid signature: 401 AUTH_INVALID_TOKEN', async (_name, read) => {
    const res = await read().set('Authorization', `Bearer ${TOKENS.badSignature()}`);
    expect([res.status, res.body.code]).toEqual([401, 'AUTH_INVALID_TOKEN']);
    expect(everyReader()).toEqual([]);
    expect(mockSign).not.toHaveBeenCalled();
    noLeak(res);
  });

  test.each(READS)('%s with an expired token: 401 AUTH_INVALID_TOKEN', async (_name, read) => {
    const res = await read().set('Authorization', `Bearer ${TOKENS.expired()}`);
    expect([res.status, res.body.code]).toEqual([401, 'AUTH_INVALID_TOKEN']);
    expect(everyReader()).toEqual([]);
    expect(mockSign).not.toHaveBeenCalled();
    noLeak(res);
  });
});

describe('signed in but not an admin: 403 AUTH_GROUP_REQUIRED, nothing read, nothing signed', () => {
  const WHO = ['noGroups', 'viewer', 'editor'];
  const CASES = [];
  for (const [name, read] of READS) for (const who of WHO) CASES.push([`${name} as ${who}`, read, who]);

  test.each(CASES)('%s', async (_label, read, who) => {
    const res = await read().set('Authorization', `Bearer ${TOKENS[who]()}`);
    expect([res.status, res.body.code]).toEqual([403, 'AUTH_GROUP_REQUIRED']);
    expect(everyReader()).toEqual([]);
    expect(mockSign).not.toHaveBeenCalled();
    noLeak(res);
  });
});

describe('the guard runs before validation and before any read', () => {
  test('an id that is not a UUID is refused by the sign-in check, not by validation', async () => {
    const res = await request(app).get('/api/v1/assets/not-a-uuid');
    expect([res.status, res.body.code]).toEqual([401, 'AUTH_REQUIRED']);
    expect(res.body.details).toBeUndefined();
    expect(everyReader()).toEqual([]);
  });

  test('a non-admin asking for the presentation type is refused by the group check, not by the handler', async () => {
    const res = await request(app)
      .get('/api/v1/assets?asset_type=DOCUMENT_PRESENTATION')
      .set('Authorization', `Bearer ${TOKENS.editor()}`);
    expect([res.status, res.body.code]).toEqual([403, 'AUTH_GROUP_REQUIRED']);
    // The handler's own 401/403 for this type never runs, so its wording is absent.
    expect(JSON.stringify(res.body)).not.toContain('document presentations');
    expect(everyReader()).toEqual([]);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// An administrator is served — under either claim format
//
// Exact statuses and real content. A status below 500 is not proof: these
// routes answer 200 with an empty list for an empty catalogue, so each case
// names the envelope and the row that must come back through it.
// ───────────────────────────────────────────────────────────────────────────

describe('an administrator is served every read, in either claim format', () => {
  // [name, send() -> request, expected status, check(body)]
  const SERVED = [
    ['GET /', () => request(app).get('/api/v1/assets'), 200, (b) => {
      expect(b.status).toBe('SUCCESS');
      expect(b.count).toBe(1);
      expect(b.data).toHaveLength(1);
      expect(b.data[0]).toMatchObject({ id: ID, name: 'Gala look 3', asset_type: 'PROMO_LALA' });
      expect(b.filters).toEqual({ limit: 500, offset: 0 });
    }],
    ['GET /eligible', () => request(app).get('/api/v1/assets/eligible?role=BG.MAIN'), 200, (b) => {
      expect(b.status).toBe('SUCCESS');
      expect(b.count).toBe(1);
      expect(b.data[0].id).toBe(ID);
      expect(b.filters).toEqual({ role: 'BG.MAIN', approvalStatus: 'APPROVED' });
    }],
    ['GET /by-folder', () => request(app).get('/api/v1/assets/by-folder?folders=LALA,GUEST'), 200, (b) => {
      expect(b.status).toBe('SUCCESS');
      expect(b.count).toBe(1);
      expect(b.data[0].id).toBe(ID);
      expect(b.filters).toEqual({ folders: ['LALA', 'GUEST'], approvalStatus: 'APPROVED' });
    }],
    ['GET /approved/:type', () => request(app).get('/api/v1/assets/approved/PROMO_LALA'), 200, (b) => {
      expect(b.status).toBe('SUCCESS');
      expect(b.count).toBe(1);
      // This one goes through _formatAssetForFrontend: its aliases must be there.
      expect(b.data[0]).toMatchObject({
        id: ID, name: 'Gala look 3', asset_type: 'PROMO_LALA', type: 'PROMO_LALA',
        approval_status: 'APPROVED', media_type: 'image',
      });
      expect(b.data[0].thumbnail).toBe(ASSET_FIELDS.metadata.thumbnail_url);
    }],
    ['GET /pending', () => request(app).get('/api/v1/assets/pending'), 200, (b) => {
      expect(b.status).toBe('SUCCESS');
      expect(b.count).toBe(1);
      expect(b.data[0]).toMatchObject({ id: ID, name: 'Gala look 3' });
    }],
    ['GET /labels', () => request(app).get('/api/v1/assets/labels'), 200, (b) => {
      expect(b.status).toBe('SUCCESS');
      expect(b.count).toBe(1);
      expect(b.data[0]).toEqual(LABEL_FIELDS);
    }],
    ['GET /:id', () => request(app).get(`/api/v1/assets/${ID}`), 200, (b) => {
      expect(b.status).toBe('SUCCESS');
      expect(b.data).toMatchObject({ id: ID, name: 'Gala look 3', asset_type: 'PROMO_LALA' });
      // getAsset's two computed fields.
      expect(b.data.s3_url).toBe(ASSET_FIELDS.s3_url_raw);
      expect(b.data.thumbnail).toBe(ASSET_FIELDS.metadata.thumbnail_url);
    }],
    ['GET /:id/usage', () => request(app).get(`/api/v1/assets/${ID}/usage`), 200, (b) => {
      expect(b.status).toBe('SUCCESS');
      expect(b.count).toBe(1);
      expect(b.data).toEqual([{
        episode_id: EPISODE_ID,
        episode_number: 7,
        episode_title: 'The Gala',
        usage_type: 'overlay',
        created_at: '2026-12-02T00:00:00.000Z',
      }]);
    }],
  ];

  const CASES = [];
  for (const [name, send, status, check] of SERVED) {
    for (const who of ['adminPlainClaim', 'adminCognitoClaim']) {
      CASES.push([`${name} as ${who}`, send, status, check, who]);
    }
  }

  test.each(CASES)('%s', async (_label, send, status, check, who) => {
    withFixtures();
    const res = await send().set('Authorization', `Bearer ${TOKENS[who]()}`);
    // An unexpected 500 is never a pass, and neither is any other status.
    expect([res.status, res.body.error || null]).toEqual([status, null]);
    check(res.body);
  });

  test('all eight are answered: not one of them is quietly a refusal or a fault', async () => {
    withFixtures();
    const answers = [];
    for (const [name, send] of SERVED) {
      const res = await send().set('Authorization', `Bearer ${TOKENS.adminCognitoClaim()}`);
      answers.push([name, res.status]);
    }
    expect(answers).toEqual(SERVED.map(([name, , status]) => [name, status]));
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Issue 3891: the usage read, in controlled fixtures
//
// Against a migrations-built database this read answers 500 for EVERY id,
// because src/models/EpisodeAsset.js declares usage_type, scene_number,
// display_order and metadata while the only migration that builds the table
// (src/migrations/20260217000001-fix-wardrobe-schema-gaps.js) creates folder,
// sort_order, tags, added_at and added_by instead. That is a pre-existing
// schema mismatch below this phase's change, and it is NOT fixed here. These
// cases pin what the route must answer once the table carries the columns the
// model names, so the defect cannot be mistaken for the guard refusing.
// ───────────────────────────────────────────────────────────────────────────

describe('the usage read answers an administrator with real usages (issue 3891 fixtures)', () => {
  test('one usage: 200 with the episode it belongs to', async () => {
    withFixtures();
    const res = await request(app).get(`/api/v1/assets/${ID}/usage`)
      .set('Authorization', `Bearer ${TOKENS.adminPlainClaim()}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'SUCCESS',
      count: 1,
      data: [{
        episode_id: EPISODE_ID,
        episode_number: 7,
        episode_title: 'The Gala',
        usage_type: 'overlay',
        created_at: '2026-12-02T00:00:00.000Z',
      }],
    });
  });

  test('several usages: 200, every one of them, in the order the query returns', async () => {
    withFixtures();
    const second = {
      ...USAGE_FIELDS, episode_id: ID, created_at: '2026-12-03T00:00:00.000Z', usage_type: 'thumbnail',
      episode: { id: ID, episode_number: 8, title: 'After the Gala' },
    };
    require('../../../src/models').EpisodeAsset.findAll.mockResolvedValue([second, USAGE_FIELDS]);
    const res = await request(app).get(`/api/v1/assets/${ID}/usage`)
      .set('Authorization', `Bearer ${TOKENS.adminCognitoClaim()}`);
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(2);
    expect(res.body.data.map((u) => u.episode_number)).toEqual([8, 7]);
    expect(res.body.data.map((u) => u.usage_type)).toEqual(['thumbnail', 'overlay']);
  });

  test('no usages: 200 with an empty list, not a fault', async () => {
    withFixtures();
    require('../../../src/models').EpisodeAsset.findAll.mockResolvedValue([]);
    const res = await request(app).get(`/api/v1/assets/${ID}/usage`)
      .set('Authorization', `Bearer ${TOKENS.adminPlainClaim()}`);
    expect(res.body).toEqual({ status: 'SUCCESS', data: [], count: 0 });
    expect(res.status).toBe(200);
  });

  test('a read that fails is a 500, and a 500 is never counted as access', async () => {
    withFixtures();
    // Exactly what issue 3891 does to this read on a migrations-built database.
    require('../../../src/models').EpisodeAsset.findAll.mockRejectedValue(
      Object.assign(new Error('column EpisodeAsset.usage_type does not exist'), { name: 'SequelizeDatabaseError' })
    );
    const res = await request(app).get(`/api/v1/assets/${ID}/usage`)
      .set('Authorization', `Bearer ${TOKENS.adminPlainClaim()}`);
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Failed to get asset usage');
    // And it is not a refusal: the guard let this caller through.
    expect(res.body.code).toBeUndefined();
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Document presentations, behind the guard
// ───────────────────────────────────────────────────────────────────────────

describe('an administrator still reaches the handler for the presentation type', () => {
  test('asked for by its type, the list is built and returned rather than refused', async () => {
    withFixtures();
    const presentation = { ...ASSET_FIELDS, asset_type: 'DOCUMENT_PRESENTATION' };
    readers.Asset.findAll.mockResolvedValue([row(presentation)]);
    const res = await request(app)
      .get('/api/v1/assets?asset_type=DOCUMENT_PRESENTATION')
      .set('Authorization', `Bearer ${TOKENS.adminPlainClaim()}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('SUCCESS');
    expect(res.body.count).toBe(1);
    expect(res.body.data[0].asset_type).toBe('DOCUMENT_PRESENTATION');
    // Narrowed TO the type, and the "leave them out" clause is not added.
    const where = readers.Asset.findAll.mock.calls[0][0].where;
    expect(where.asset_type).toBe('DOCUMENT_PRESENTATION');
    expect(where[Op.and]).toBeUndefined();
  });

  test('the ordinary list still leaves presentations out', async () => {
    withFixtures();
    const res = await request(app).get('/api/v1/assets')
      .set('Authorization', `Bearer ${TOKENS.adminPlainClaim()}`);
    expect(res.status).toBe(200);
    const where = readers.Asset.findAll.mock.calls[0][0].where;
    expect(where[Op.and]).toEqual(
      expect.arrayContaining([{ asset_type: { [Op.ne]: 'DOCUMENT_PRESENTATION' } }])
    );
  });

  test('a pending list leaves presentations out too', async () => {
    withFixtures();
    const res = await request(app).get('/api/v1/assets/pending')
      .set('Authorization', `Bearer ${TOKENS.adminCognitoClaim()}`);
    expect(res.status).toBe(200);
    const where = readers.Asset.findAll.mock.calls[0][0].where;
    expect(where[Op.and]).toEqual(
      expect.arrayContaining([{ asset_type: { [Op.ne]: 'DOCUMENT_PRESENTATION' } }])
    );
  });

  test('the hiding rule still stands behind the guard on the read of one asset', async () => {
    withFixtures();
    // A non-admin never reaches the rule now, so it is exercised where it still
    // decides: an admin passes it, and isAdmin short-circuits before the query.
    const res = await request(app).get(`/api/v1/assets/${ID}`)
      .set('Authorization', `Bearer ${TOKENS.adminCognitoClaim()}`);
    expect(res.status).toBe(200);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

// ───────────────────────────────────────────────────────────────────────────
// The 2026-12-18 presigner ruling is untouched by this phase
// ───────────────────────────────────────────────────────────────────────────

describe('the signed download link is unchanged', () => {
  test.each([['no sign-in', null], ['a viewer', 'viewer'], ['an editor', 'editor']])(
    '%s is refused and nothing is signed', async (_label, who) => {
      withFixtures();
      const req = request(app).get(`/api/v1/assets/${ID}/download/raw`);
      const res = await (who ? req.set('Authorization', `Bearer ${TOKENS[who]()}`) : req);
      expect([401, 403]).toContain(res.status);
      expect(mockSign).not.toHaveBeenCalled();
      noLeak(res);
    });
});
