/* eslint-disable global-require */
/**
 * The asset download presigner is the owner's alone
 *
 * Ruling (Evoni, 2026-12-18, the emergency asset-presigner correction):
 * GET /api/v1/assets/:id/download/:type carried the optional sign-in guard and
 * refused nobody, and AssetService.generateDownloadUrl checked nothing either,
 * so anyone at all could take an id from the listing and be handed a signed
 * GetObject for the original production file. A presigned link delegates
 * limited, time-bounded access under the signing principal's permissions, so
 * no bucket policy stood between that caller and the object.
 *
 * This suite drives the REAL assets router through supertest with the REAL
 * authorize() middleware and the REAL AssetService, and it drives the REAL
 * requireAuth for the header-shape refusals. Only the identity (for the group
 * cases), the model layer and the signer are synthetic.
 *
 * For every refusal it checks the five things a refusal has to be worth:
 *
 *   1. no signed link was minted           (the signer was never called)
 *   2. no asset was read                   (the model was never queried)
 *   3. none of the four sentinels came back (no key, URL, link or file name)
 *   4. the status and the code are the ones the ruling names
 *   5. nothing private reached the log either
 *
 * Offline: no AWS, no database, no live endpoint. The repository's own network
 * guard is asserted to have recorded nothing while the suite ran.
 */

// The bucket this service signs against, fixed before anything reads it, so the
// stored-reference cases below can name it and name a different one.
process.env.AWS_S3_BUCKET = 'test-asset-bucket';
const BUCKET = 'test-asset-bucket';
const OTHER_BUCKET = 'someone-elses-bucket';

const express = require('express');
const request = require('supertest');

// ── sentinels a refusal must never return ───────────────────────────────────
const RAW_KEY = 'raw/2026/lala-closet-unreleased.mp4';
const PROCESSED_KEY = 'processed/2026/lala-closet-unreleased.mp4';
const SECRET_SIGNED = `https://${BUCKET}.s3.amazonaws.com/signed/XXXX?X-Amz-Signature=deadbeef`;
const SECRET_FILE = 'lala-closet-unreleased.mp4';
const url = (bucket, key) => `https://${bucket}.s3.amazonaws.com/${key}`;

// ── counting doubles ────────────────────────────────────────────────────────
const mockSign = jest.fn(async () => SECRET_SIGNED);
const mockFindByPk = jest.fn();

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

// Only the two models this route's chain touches are needed; everything else
// the service file pulls in is answered with a counting double so nothing
// reaches a database.
const stubModel = () => ({
  findAll: jest.fn(async () => []),
  findByPk: jest.fn(async () => null),
  findOne: jest.fn(async () => null),
  count: jest.fn(async () => 0),
  create: jest.fn(async () => ({})),
  update: jest.fn(async () => [0]),
  destroy: jest.fn(async () => 0),
});

jest.mock('../../../src/models', () => {
  const target = {
    sequelize: { query: async () => [], QueryTypes: { SELECT: 'SELECT' } },
    Sequelize: { Op: {} },
  };
  const proxy = new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      if (typeof prop !== 'string') return undefined;
      if (prop === 'models') { t.models = proxy; return proxy; }
      if (prop === 'Asset') {
        t.Asset = { ...stubModel(), findByPk: (...a) => mockFindByPk(...a) };
        return t.Asset;
      }
      t[prop] = stubModel();
      return t[prop];
    },
  });
  return proxy;
});

// The identity. authorize() and userInGroup stay REAL — the service's own
// check uses userInGroup, so mocking it would be mocking the thing under test.
// requireAuth is replaced by a header-driven stand-in for the group cases; a
// separate describe at the end drives the real one.
let mockUseSynthetic = true;
jest.mock('../../../src/middleware/auth', () => {
  const actual = jest.requireActual('../../../src/middleware/auth');
  const fake = (req, res, next) => {
    const h = req.headers['x-test-groups'];
    if (h === undefined) {
      return res.status(401).json({ error: 'Authorization required', code: 'AUTH_REQUIRED' });
    }
    req.user = { id: 'u1', email: 'owner@example.com', groups: h ? h.split(',') : [] };
    return next();
  };
  return {
    ...actual,
    requireAuth: (req, res, next) => (mockUseSynthetic ? fake(req, res, next) : actual.requireAuth(req, res, next)),
  };
});

const AssetService = require('../../../src/services/AssetService');
const assetsRouter = require('../../../src/routes/assets');
const imageProcessingRouter = require('../../../src/routes/imageProcessing');
const networkGuard = require('../../networkGuard/core');

// Both mounts, in the order src/app.js uses them (lines 812 then 815), so the
// ordering between the two routers is what the app actually serves.
const app = express();
app.use(express.json());
app.use('/api/v1/assets', assetsRouter);
app.use('/api/v1/assets', imageProcessingRouter);

const ID = '11111111-1111-4111-8111-111111111111';
const SENTINELS = [RAW_KEY, PROCESSED_KEY, SECRET_SIGNED, SECRET_FILE];

const row = (fields) => ({
  id: ID,
  asset_type: 'EPISODE_VIDEO',
  file_name: SECRET_FILE,
  name: SECRET_FILE,
  s3_key_raw: null,
  s3_key_processed: null,
  s3_url_raw: null,
  s3_url_processed: null,
  ...fields,
  toJSON() { return { ...this }; },
});

/** A row whose raw and processed objects are properly distinct. */
const healthyRow = () => row({
  s3_key_raw: RAW_KEY,
  s3_key_processed: PROCESSED_KEY,
  s3_url_raw: url(BUCKET, RAW_KEY),
  s3_url_processed: url(BUCKET, PROCESSED_KEY),
});

const get = (variant, groups, id = ID) => {
  const req = request(app).get(`/api/v1/assets/${id}/download/${variant}`);
  return groups === undefined ? req : req.set('x-test-groups', groups);
};

const noLeak = (res) => {
  const body = JSON.stringify(res.body) + String(res.text || '');
  for (const sentinel of SENTINELS) expect(body).not.toContain(sentinel);
};

let logged;
beforeEach(() => {
  mockUseSynthetic = true;
  mockSign.mockReset();
  mockSign.mockImplementation(async () => SECRET_SIGNED);
  mockFindByPk.mockReset();
  mockFindByPk.mockResolvedValue(healthyRow());
  logged = [];
  const keep = (...a) => { logged.push(a.map(String).join(' ')); };
  jest.spyOn(console, 'log').mockImplementation(keep);
  jest.spyOn(console, 'error').mockImplementation(keep);
  jest.spyOn(console, 'warn').mockImplementation(keep);
});
afterEach(() => { jest.restoreAllMocks(); });

// ───────────────────────────────────────────────────────────────────────────
// 1. Authorization
// ───────────────────────────────────────────────────────────────────────────

describe('who may ask for a signed download link', () => {
  const REFUSED = [
    ['anonymous (no credential)', undefined, 401, 'AUTH_REQUIRED'],
    ['authenticated, no groups', '', 403, 'AUTH_GROUP_REQUIRED'],
    ['viewer', 'viewer', 403, 'AUTH_GROUP_REQUIRED'],
    ['editor', 'editor', 403, 'AUTH_GROUP_REQUIRED'],
    ['editor and viewer together', 'editor,viewer', 403, 'AUTH_GROUP_REQUIRED'],
  ];

  describe.each(REFUSED)('%s is refused', (_role, groups, status, code) => {
    test.each(['raw', 'processed'])('for the %s variant', async (variant) => {
      const res = await get(variant, groups);

      expect(res.status).toBe(status);
      expect(res.body.code).toBe(code);
      expect(mockSign).not.toHaveBeenCalled();
      expect(mockFindByPk).not.toHaveBeenCalled();
      noLeak(res);
    });
  });

  test.each([['lowercase', 'admin'], ['uppercase', 'ADMIN'], ['mixed case', 'Admin']])(
    'an administrator named in %s keeps the raw download',
    async (_how, group) => {
      const res = await get('raw', group);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('SUCCESS');
      expect(res.body.data.downloadUrl).toBe(SECRET_SIGNED);
      expect(res.body.data.expiresIn).toBe(3600);
      expect(mockSign).toHaveBeenCalledTimes(1);
    }
  );

  test('an administrator keeps the processed download, and gets the processed object', async () => {
    const res = await get('processed', 'admin');
    expect(res.status).toBe(200);
    expect(res.body.data.downloadUrl).toBe(SECRET_SIGNED);
    expect(mockSign).toHaveBeenCalledTimes(1);
    const command = mockSign.mock.calls[0][1];
    expect(command.input.Key).toBe(PROCESSED_KEY);
    expect(command.input.Bucket).toBe(BUCKET);
  });

  test('the raw download signs the raw object, against the same bucket as ever', async () => {
    await get('raw', 'admin');
    const command = mockSign.mock.calls[0][1];
    expect(command.input.Key).toBe(RAW_KEY);
    expect(command.input.Bucket).toBe(BUCKET);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 2. Strict variant isolation
// ───────────────────────────────────────────────────────────────────────────

describe('a processed request never resolves to the original source', () => {
  const cases = [
    ['the processed key is missing', { s3_key_raw: RAW_KEY, s3_url_raw: url(BUCKET, RAW_KEY) }, 'REFERENCE_MISSING'],
    ['the processed key is empty', { s3_key_raw: RAW_KEY, s3_key_processed: '', s3_url_raw: url(BUCKET, RAW_KEY) }, 'REFERENCE_MISSING'],
    ['raw and processed name the same key', { s3_key_raw: RAW_KEY, s3_key_processed: RAW_KEY }, 'REFERENCE_MISMATCH'],
    ['the processed URL resolves to the raw key', { s3_key_raw: RAW_KEY, s3_url_processed: url(BUCKET, RAW_KEY) }, 'REFERENCE_MISMATCH'],
    ['the processed key and URL disagree', { s3_key_processed: PROCESSED_KEY, s3_url_processed: url(BUCKET, RAW_KEY) }, 'REFERENCE_MISMATCH'],
  ];

  test.each(cases)('%s — refused, nothing signed', async (_name, fields, code) => {
    mockFindByPk.mockResolvedValue(row(fields));

    const res = await get('processed', 'admin');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe(code);
    expect(mockSign).not.toHaveBeenCalled();
    noLeak(res);
  });

  test('the same row still serves its raw download: only processed is refused', async () => {
    mockFindByPk.mockResolvedValue(row({ s3_key_raw: RAW_KEY, s3_key_processed: RAW_KEY }));

    expect((await get('processed', 'admin')).status).toBe(404);
    mockSign.mockClear();

    const raw = await get('raw', 'admin');
    expect(raw.status).toBe(200);
    expect(mockSign.mock.calls[0][1].input.Key).toBe(RAW_KEY);
  });

  test('a raw request never silently reads the processed object', async () => {
    mockFindByPk.mockResolvedValue(row({ s3_key_processed: PROCESSED_KEY }));

    const res = await get('raw', 'admin');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('REFERENCE_MISSING');
    expect(mockSign).not.toHaveBeenCalled();
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 2b. Source separation when the original is recorded as a URL, not a key
//
// The first pass compared a processed reference against s3_key_raw alone, so a
// historical row holding only s3_url_raw had no established original to be
// compared with, and a processed reference naming that same object came
// through. The original is now resolved through the same parser the requested
// variant goes through, and compared on bucket and key.
// ───────────────────────────────────────────────────────────────────────────

describe('the original is established however it was recorded', () => {
  const RAW_URL_ONLY = { s3_url_raw: url(BUCKET, RAW_KEY) };

  test('raw URL only, and the processed KEY names that same object: refused', async () => {
    mockFindByPk.mockResolvedValue(row({ ...RAW_URL_ONLY, s3_key_processed: RAW_KEY }));

    const res = await get('processed', 'admin');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('REFERENCE_MISMATCH');
    expect(mockSign).not.toHaveBeenCalled();
    noLeak(res);
  });

  test('raw URL only, and the processed URL names that same object: refused', async () => {
    mockFindByPk.mockResolvedValue(row({ ...RAW_URL_ONLY, s3_url_processed: url(BUCKET, RAW_KEY) }));

    const res = await get('processed', 'admin');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('REFERENCE_MISMATCH');
    expect(mockSign).not.toHaveBeenCalled();
    noLeak(res);
  });

  test('raw URL only, written in the regional form, still establishes the original', async () => {
    mockFindByPk.mockResolvedValue(row({
      s3_url_raw: `https://${BUCKET}.s3.us-east-1.amazonaws.com/${RAW_KEY}`,
      s3_key_processed: RAW_KEY,
    }));

    const res = await get('processed', 'admin');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('REFERENCE_MISMATCH');
    expect(mockSign).not.toHaveBeenCalled();
  });

  test('raw URL only, with a genuinely distinct processed reference: served', async () => {
    mockFindByPk.mockResolvedValue(row({ ...RAW_URL_ONLY, s3_key_processed: PROCESSED_KEY }));

    const res = await get('processed', 'admin');

    expect(res.status).toBe(200);
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(mockSign.mock.calls[0][1].input.Key).toBe(PROCESSED_KEY);
    expect(mockSign.mock.calls[0][1].input.Bucket).toBe(BUCKET);
  });

  test('raw URL only, with a distinct processed URL: served', async () => {
    mockFindByPk.mockResolvedValue(row({ ...RAW_URL_ONLY, s3_url_processed: url(BUCKET, PROCESSED_KEY) }));

    const res = await get('processed', 'admin');

    expect(res.status).toBe(200);
    expect(mockSign.mock.calls[0][1].input.Key).toBe(PROCESSED_KEY);
  });

  test('the original’s key and URL disagree: separation cannot be shown, so refused', async () => {
    mockFindByPk.mockResolvedValue(row({
      s3_key_raw: RAW_KEY,
      s3_url_raw: url(BUCKET, 'raw/2026/some-other-original.mp4'),
      s3_key_processed: PROCESSED_KEY,
    }));

    const res = await get('processed', 'admin');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('REFERENCE_MISMATCH');
    expect(mockSign).not.toHaveBeenCalled();
    noLeak(res);
  });

  const unestablishedOriginals = [
    ['a path-style original URL', `https://s3.us-east-1.amazonaws.com/${BUCKET}/${RAW_KEY}`],
    ['a CloudFront original URL', `https://d111111abcdef8.cloudfront.net/${RAW_KEY}`],
    ['an original URL on another bucket', url(OTHER_BUCKET, RAW_KEY)],
    ['an original URL carrying a query string', `${url(BUCKET, RAW_KEY)}?X-Amz-Signature=deadbeef`],
    ['an original URL that is not a URL', 'raw/2026/whatever.mp4'],
  ];

  test.each(unestablishedOriginals)('%s: the original cannot be established, so processed is refused', async (_name, stored) => {
    mockFindByPk.mockResolvedValue(row({ s3_url_raw: stored, s3_key_processed: PROCESSED_KEY }));

    const res = await get('processed', 'admin');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('REFERENCE_MISMATCH');
    expect(mockSign).not.toHaveBeenCalled();
    noLeak(res);
  });

  test('an unestablished original still refuses even when the processed reference is a URL', async () => {
    mockFindByPk.mockResolvedValue(row({
      s3_url_raw: `https://d111111abcdef8.cloudfront.net/${RAW_KEY}`,
      s3_url_processed: url(BUCKET, PROCESSED_KEY),
    }));

    const res = await get('processed', 'admin');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('REFERENCE_MISMATCH');
    expect(mockSign).not.toHaveBeenCalled();
  });

  // CHANGED 2026-12-18 (Evoni's final correction): a row recording no original
  // at all used to serve its processed object, on the reasoning that there was
  // nothing to separate from. Absence is no longer separation. Establishing
  // distinct original and processed identities is mandatory, so a derivative
  // with no original identity behind it is refused.
  const noOriginalAtAll = [
    ['both original columns null', { s3_key_processed: PROCESSED_KEY }],
    ['both original columns empty strings', { s3_key_raw: '', s3_url_raw: '', s3_key_processed: PROCESSED_KEY }],
    ['a processed URL and no original', { s3_url_processed: url(BUCKET, PROCESSED_KEY) }],
    ['both processed columns agreeing, and no original', {
      s3_key_processed: PROCESSED_KEY, s3_url_processed: url(BUCKET, PROCESSED_KEY),
    }],
  ];

  test.each(noOriginalAtAll)(
    'no original identity (%s): refused, nothing signed',
    async (_name, fields) => {
      mockFindByPk.mockResolvedValue(row(fields));

      const res = await get('processed', 'admin');

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('REFERENCE_MISMATCH');
      expect(mockSign).not.toHaveBeenCalled();
      noLeak(res);
    }
  );

  test('a processed download is served only when BOTH identities are established and differ', async () => {
    // The one shape that is served: an established original, an established
    // derivative, and the two naming different objects.
    mockFindByPk.mockResolvedValue(row({ s3_key_raw: RAW_KEY, s3_key_processed: PROCESSED_KEY }));

    const res = await get('processed', 'admin');

    expect(res.status).toBe(200);
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(mockSign.mock.calls[0][1].input.Key).toBe(PROCESSED_KEY);
  });

  test('the service refuses absence as well as ambiguity and sameness', () => {
    // resolveVariantReference moved to assetReference.js, unchanged. The rule
    // is asserted where the code now is, and AssetService is asserted to hold
    // no second copy of it.
    const read = (rel) => require('fs').readFileSync(
      require('path').join(__dirname, '../../../src/services', rel), 'utf8');
    const REF = read('assetReference.js');
    const at = REF.indexOf('function resolveVariantReference');
    expect(at).toBeGreaterThan(0);
    const body = REF.slice(at, REF.indexOf('\n}', at));
    // NO_ORIGINAL is refused in resolveVariantReference, not passed over.
    expect(body).toMatch(/original === NO_ORIGINAL \|\| original === ORIGINAL_UNESTABLISHED/);
    expect(body).not.toMatch(/original !== NO_ORIGINAL/);
    expect(read('AssetService.js')).not.toMatch(/function resolveVariantReference/);
  });

  // A raw request is unaffected by any of the above: the original IS what it
  // asked for, so there is nothing to separate.
  test('a raw request is not refused by the separation rule', async () => {
    mockFindByPk.mockResolvedValue(row({ ...RAW_URL_ONLY, s3_key_processed: RAW_KEY }));

    const res = await get('raw', 'admin');

    expect(res.status).toBe(200);
    expect(mockSign.mock.calls[0][1].input.Key).toBe(RAW_KEY);
  });

  test('the original is resolved by the one parser, not a second copy of it', () => {
    const read = (rel) => require('fs').readFileSync(
      require('path').join(__dirname, '../../../src/services', rel), 'utf8');
    const REF = read('assetReference.js');
    const code = REF.split('\n').filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l)).join('\n');
    // The parsers are DEFINED here now, each exactly once, and used once by
    // variantReference; the export list names each once more.
    expect((code.match(/function keyFromStoredUrl/g) || []).length).toBe(1);
    expect((code.match(/function bucketFromStoredUrl/g) || []).length).toBe(1);
    // originalReference still goes through variantReference, not the columns.
    expect(REF).toMatch(/function originalReference\(asset, bucket\) \{[\s\S]{0,400}?variantReference\(asset, 'raw', bucket\)/);
    // And AssetService holds no copy of any of it.
    const SRC = read('AssetService.js');
    expect(SRC).not.toMatch(/function (variantReference|originalReference|keyFromStoredUrl|bucketFromStoredUrl)/);
    expect(SRC).not.toMatch(/S3_VIRTUAL_HOST/);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 3. Unsupported variants
// ───────────────────────────────────────────────────────────────────────────

describe('variants this API does not offer', () => {
  test.each(['thumbnail', 'original', 'RAW', 'Processed', 'no_bg', 'enhanced'])(
    '%s is refused before the asset is read',
    async (variant) => {
      const res = await get(variant, 'admin');

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Invalid download type');
      expect(mockFindByPk).not.toHaveBeenCalled();
      expect(mockSign).not.toHaveBeenCalled();
      noLeak(res);
    }
  );

  test('an unsupported variant is refused for a non-admin too, by the guard first', async () => {
    const res = await get('thumbnail', 'viewer');
    expect(res.status).toBe(403);
    expect(mockFindByPk).not.toHaveBeenCalled();
  });

  test('a missing variant segment is Express routing, not this route (no extra route added)', async () => {
    const res = await request(app).get(`/api/v1/assets/${ID}/download`).set('x-test-groups', 'admin');
    expect(res.status).toBe(404);
    expect(mockFindByPk).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 4. Missing, deleted and malformed assets
// ───────────────────────────────────────────────────────────────────────────

describe('assets that are not there', () => {
  test.each(['raw', 'processed'])('an id that is no asset answers 404, %s variant', async (variant) => {
    mockFindByPk.mockResolvedValue(null);

    const res = await get(variant, 'admin');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Asset not found' });
    expect(mockSign).not.toHaveBeenCalled();
  });

  test('a soft-deleted asset is answered as missing: Asset is paranoid, so findByPk does not return it', async () => {
    // paranoid: true with deletedAt 'deleted_at' (src/models/Asset.js) — a
    // deleted row never reaches this code, so the route cannot tell it from an
    // id that was never used, and says the same thing.
    mockFindByPk.mockResolvedValue(null);
    const res = await get('raw', 'admin');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Asset not found' });
  });

  test('a missing asset says exactly what the presentation rule says, so the two are alike', async () => {
    mockFindByPk.mockResolvedValue(null);
    const res = await get('raw', 'admin');
    // The presentationHidden fallback on this route answers
    // 404 { error: 'Asset not found' } for a supported variant. Identical.
    expect(res.body).toEqual({ error: 'Asset not found' });
    expect(res.body.code).toBeUndefined();
  });

  test('an id that is not a UUID is refused by validation, after the guard', async () => {
    const res = await request(app).get('/api/v1/assets/not-a-uuid/download/raw').set('x-test-groups', 'admin');
    expect(res.status).toBe(400);
    expect(mockFindByPk).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
  });

  test('an id that is not a UUID is refused by the guard first for a viewer', async () => {
    const res = await request(app).get('/api/v1/assets/not-a-uuid/download/raw').set('x-test-groups', 'viewer');
    expect(res.status).toBe(403);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 5. Storage reference validation
// ───────────────────────────────────────────────────────────────────────────

describe('storage references are validated, never guessed at', () => {
  test('neither a key nor a URL: nothing to sign', async () => {
    mockFindByPk.mockResolvedValue(row({}));
    const res = await get('raw', 'admin');
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('REFERENCE_MISSING');
    expect(mockSign).not.toHaveBeenCalled();
  });

  test('a key alone is signed, against the configured bucket', async () => {
    mockFindByPk.mockResolvedValue(row({ s3_key_raw: RAW_KEY }));
    const res = await get('raw', 'admin');
    expect(res.status).toBe(200);
    expect(mockSign.mock.calls[0][1].input.Key).toBe(RAW_KEY);
    expect(mockSign.mock.calls[0][1].input.Bucket).toBe(BUCKET);
  });

  test('a URL alone is reconstructed only when it validates, and names this bucket', async () => {
    mockFindByPk.mockResolvedValue(row({ s3_url_raw: url(BUCKET, RAW_KEY) }));
    const res = await get('raw', 'admin');
    expect(res.status).toBe(200);
    expect(mockSign.mock.calls[0][1].input.Key).toBe(RAW_KEY);
    expect(mockSign.mock.calls[0][1].input.Bucket).toBe(BUCKET);
  });

  test('a regional virtual-host URL validates too, the form this app also writes', async () => {
    mockFindByPk.mockResolvedValue(row({ s3_url_raw: `https://${BUCKET}.s3.us-east-1.amazonaws.com/${RAW_KEY}` }));
    expect((await get('raw', 'admin')).status).toBe(200);
    expect(mockSign.mock.calls[0][1].input.Key).toBe(RAW_KEY);
  });

  const unrecognised = [
    ['a path-style URL', `https://s3.us-east-1.amazonaws.com/${BUCKET}/${RAW_KEY}`],
    ['a CloudFront host', `https://d111111abcdef8.cloudfront.net/${RAW_KEY}`],
    ['plain http', `http://${BUCKET}.s3.amazonaws.com/${RAW_KEY}`],
    ['a URL carrying a query string', `${url(BUCKET, RAW_KEY)}?X-Amz-Signature=deadbeef`],
    ['a URL with a port', `https://${BUCKET}.s3.amazonaws.com:8443/${RAW_KEY}`],
    ['a URL with userinfo', `https://user:pw@${BUCKET}.s3.amazonaws.com/${RAW_KEY}`],
    ['not a URL at all', 'raw/2026/whatever.mp4'],
    ['an empty-ish string', '   '],
  ];

  test.each(unrecognised)('%s is not recognised, so nothing is signed', async (_name, stored) => {
    mockFindByPk.mockResolvedValue(row({ s3_url_raw: stored }));

    const res = await get('raw', 'admin');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('REFERENCE_NOT_RECOGNISED');
    expect(mockSign).not.toHaveBeenCalled();
    noLeak(res);
  });

  test('a URL naming a different bucket is refused, never followed', async () => {
    mockFindByPk.mockResolvedValue(row({ s3_url_raw: url(OTHER_BUCKET, RAW_KEY) }));

    const res = await get('raw', 'admin');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('REFERENCE_MISMATCH');
    expect(mockSign).not.toHaveBeenCalled();
  });

  test('a key and a URL that disagree are refused, not reconciled', async () => {
    mockFindByPk.mockResolvedValue(row({ s3_key_raw: RAW_KEY, s3_url_raw: url(BUCKET, 'raw/2026/something-else.mp4') }));

    const res = await get('raw', 'admin');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('REFERENCE_MISMATCH');
    expect(mockSign).not.toHaveBeenCalled();
  });

  test('a key with an unrecognised URL beside it is refused, not preferred', async () => {
    mockFindByPk.mockResolvedValue(row({ s3_key_raw: RAW_KEY, s3_url_raw: `https://cdn.example.com/${RAW_KEY}` }));

    const res = await get('raw', 'admin');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('REFERENCE_NOT_RECOGNISED');
    expect(mockSign).not.toHaveBeenCalled();
  });

  test("the old split('.com/')[1] would have truncated this key; it is now refused", async () => {
    // The removed fallback took the segment between the first and second
    // '.com/', so a key whose own path contains '.com/' came out truncated and
    // was signed anyway. Here the URL validates and the decoded key is whole.
    const awkward = 'raw/partners/acme.com/brief.pdf';
    mockFindByPk.mockResolvedValue(row({ s3_url_raw: url(BUCKET, awkward) }));

    const res = await get('raw', 'admin');

    expect(res.status).toBe(200);
    expect(mockSign.mock.calls[0][1].input.Key).toBe(awkward);
    // What the old code would have produced, for the record.
    expect(url(BUCKET, awkward).split('.com/')[1]).toBe('raw/partners/acme');
  });

  // The two removed fallbacks, pinned against the download chain itself — the
  // reference resolver and the presigner — rather than against the whole file.
  // AssetService has another, older `s3_key_raw || s3_key` in
  // _formatAssetForFrontend's thumbnail fallback; that is a different code path
  // behind different routes, and this emergency correction deliberately leaves
  // it alone. It is tracked with the rest of the remaining asset work.
  const downloadChain = () => {
    const read = (rel) => require('fs').readFileSync(
      require('path').join(__dirname, '../../../src/services', rel), 'utf8');
    // The chain is now two files: the moved reference rules, plus the part of
    // AssetService that still presigns. Both halves are checked, so moving the
    // code cannot move a fallback out of this test's reach.
    const REF = read('assetReference.js');
    const SRC = read('AssetService.js');
    const from = REF.indexOf('function variantReference');
    expect(from).toBeGreaterThan(0);
    const at = SRC.indexOf('async generateDownloadUrl');
    // _formatAssetForFrontend is CALLED several times earlier in the file, so
    // the method's own declaration is the boundary, taken after generateDownloadUrl.
    const to = SRC.indexOf('_formatAssetForFrontend(asset) {', at);
    expect(at).toBeGreaterThan(0);
    expect(to).toBeGreaterThan(at);
    // Comments are stripped: this test is about code, and the moved doc comment
    // names the removed `split('.com/')` in prose precisely to record its removal.
    const strip = (t) => t.split('\n').filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l)).join('\n');
    return strip(REF.slice(from)) + '\n' + strip(SRC.slice(at, to));
  };

  test("the download chain no longer splits a stored URL on '.com/'", () => {
    expect(downloadChain()).not.toMatch(/\.split\('\.com\/'\)/);
  });

  test('the download chain no longer consults the nonexistent s3_key column', () => {
    expect(downloadChain()).not.toMatch(/asset\.s3_key\b(?!_)/);
  });

  test('the download chain keeps no processed-to-raw fallback of any shape', () => {
    const chain = downloadChain();
    expect(chain).not.toMatch(/s3_key_processed \|\| asset\.s3_key_raw/);
    expect(chain).not.toMatch(/s3_url_processed \|\| asset\.s3_url_raw/);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 6. The service's own check, called directly
// ───────────────────────────────────────────────────────────────────────────

describe('generateDownloadUrl refuses a caller that carries no trusted actor', () => {
  const badActors = [
    ['no options at all', undefined],
    ['an empty options object', {}],
    ['a null actor', { actor: null }],
    ['an undefined actor', { actor: undefined }],
    ['an actor with no groups', { actor: { id: 'u1' } }],
    ['an actor whose groups are not an array', { actor: { id: 'u1', groups: 'admin' } }],
    ['a viewer', { actor: { id: 'u1', groups: ['viewer'] } }],
    ['an editor', { actor: { id: 'u1', groups: ['editor'] } }],
    ['an empty group list', { actor: { id: 'u1', groups: [] } }],
  ];

  test.each(badActors)('%s is refused, and nothing is read or signed', async (_name, options) => {
    await expect(
      options === undefined
        ? AssetService.generateDownloadUrl(ID, 'raw')
        : AssetService.generateDownloadUrl(ID, 'raw', options)
    ).rejects.toMatchObject({ code: 'DOWNLOAD_NOT_AUTHORIZED', status: 403 });

    expect(mockFindByPk).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
  });

  test('an administrator actor passed directly is served', async () => {
    const link = await AssetService.generateDownloadUrl(ID, 'raw', { actor: { id: 'u1', groups: ['admin'] } });
    expect(link).toBe(SECRET_SIGNED);
  });

  test('the variant has no default: omitting it is refused, not read as raw', async () => {
    await expect(
      AssetService.generateDownloadUrl(ID, undefined, { actor: { id: 'u1', groups: ['admin'] } })
    ).rejects.toMatchObject({ code: 'DOWNLOAD_VARIANT_NOT_SUPPORTED', status: 400 });

    expect(mockFindByPk).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
  });

  test('authorization is checked before the variant, so a bad caller learns nothing about variants', async () => {
    await expect(
      AssetService.generateDownloadUrl(ID, 'thumbnail', { actor: { id: 'u1', groups: ['viewer'] } })
    ).rejects.toMatchObject({ code: 'DOWNLOAD_NOT_AUTHORIZED' });
  });

  test('a refusal never carries a storage reference in its message', async () => {
    mockFindByPk.mockResolvedValue(row({ s3_url_raw: `https://cdn.example.com/${RAW_KEY}` }));
    const err = await AssetService.generateDownloadUrl(ID, 'raw', { actor: { id: 'u1', groups: ['admin'] } })
      .then(() => null, (e) => e);
    expect(err.code).toBe('REFERENCE_NOT_RECOGNISED');
    for (const sentinel of SENTINELS) expect(String(err.message)).not.toContain(sentinel);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 7. The client never names its own identity
// ───────────────────────────────────────────────────────────────────────────

describe('authorization context comes from the token, never from the request', () => {
  const attempts = [
    ['a body field', (r) => r.send({ actor: { groups: ['admin'] }, groups: ['admin'], role: 'ADMIN' })],
    ['a query parameter', (r) => r.query({ actor: 'admin', groups: 'admin', role: 'ADMIN' })],
    ['a header', (r) => r.set('x-user-groups', 'admin').set('x-role', 'ADMIN')],
  ];

  test.each(attempts)('%s claiming admin does not make a viewer an admin', async (_name, decorate) => {
    const res = await decorate(request(app).get(`/api/v1/assets/${ID}/download/raw`).set('x-test-groups', 'viewer'));

    expect(res.status).toBe(403);
    expect(mockSign).not.toHaveBeenCalled();
    expect(mockFindByPk).not.toHaveBeenCalled();
  });

  test.each(attempts)('%s claiming admin does not sign anything for an anonymous caller', async (_name, decorate) => {
    const res = await decorate(request(app).get(`/api/v1/assets/${ID}/download/raw`));

    expect(res.status).toBe(401);
    expect(mockSign).not.toHaveBeenCalled();
    expect(mockFindByPk).not.toHaveBeenCalled();
  });

  test('the route hands the service req.user and nothing the caller sent', () => {
    const SRC = require('fs').readFileSync(require('path').join(__dirname, '../../../src/routes/assets.js'), 'utf8');
    expect(SRC).toMatch(/generateDownloadUrl\(id, type, \{ actor: req\.user \}\)/);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 8. The real sign-in middleware
// ───────────────────────────────────────────────────────────────────────────

describe('the real requireAuth, not the stand-in', () => {
  beforeEach(() => { mockUseSynthetic = false; });

  test('no Authorization header at all: 401, nothing read, nothing signed', async () => {
    const res = await request(app).get(`/api/v1/assets/${ID}/download/raw`);

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('AUTH_REQUIRED');
    expect(mockFindByPk).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
    noLeak(res);
  });

  test.each([
    ['no scheme', 'sometoken'],
    ['the wrong scheme', 'Basic abc123'],
    ['too many parts', 'Bearer a b'],
  ])('a malformed header (%s): 401, nothing read, nothing signed', async (_name, header) => {
    const res = await request(app)
      .get(`/api/v1/assets/${ID}/download/raw`)
      .set('Authorization', header);

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('AUTH_INVALID_FORMAT');
    expect(mockFindByPk).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
    noLeak(res);
  });

  test('a token the verifier refuses: refused, nothing read, nothing signed', async () => {
    const res = await request(app)
      .get(`/api/v1/assets/${ID}/download/raw`)
      .set('Authorization', 'Bearer not.a.real.token');

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('AUTH_INVALID_TOKEN');
    expect(mockFindByPk).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
    noLeak(res);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 9. Nothing private reaches the log
// ───────────────────────────────────────────────────────────────────────────

describe('what the log is allowed to hold', () => {
  test('a refused reference logs its code, and no key, URL, link or file name', async () => {
    mockFindByPk.mockResolvedValue(row({ s3_url_raw: url(OTHER_BUCKET, RAW_KEY) }));

    await get('raw', 'admin');

    const text = logged.join('\n');
    expect(text).toContain('REFERENCE_MISMATCH');
    for (const sentinel of SENTINELS) expect(text).not.toContain(sentinel);
  });

  test('a served download logs no key and no signed link', async () => {
    await get('raw', 'admin');

    const text = logged.join('\n');
    for (const sentinel of SENTINELS) expect(text).not.toContain(sentinel);
  });

  // An unexpected failure is where an exception's own text used to reach the
  // log and the response. These errors carry every sentinel in their message,
  // the way a real SDK or database error carries the request it was making.
  const loaded = (name) => {
    const err = new Error(
      `${name} while handling ${RAW_KEY} at ${url(BUCKET, RAW_KEY)} for ${SECRET_FILE} via ${SECRET_SIGNED}`
    );
    err.name = name;
    return err;
  };

  const unexpected = [
    ['the asset read throws', (e) => mockFindByPk.mockRejectedValue(e)],
    ['the signer throws', (e) => mockSign.mockRejectedValue(e)],
  ];

  describe.each(unexpected)('%s', (_name, arrange) => {
    test.each(['Error', 'TypeError', 'CredentialsProviderError', 'S3ServiceException'])(
      'a %s leaks nothing to the response or the log',
      async (className) => {
        arrange(loaded(className));

        const res = await get('raw', 'admin');

        expect(res.status).toBe(500);
        expect(res.body).toEqual({ error: 'Failed to generate download URL' });
        noLeak(res);

        const text = logged.join('\n');
        for (const sentinel of SENTINELS) expect(text).not.toContain(sentinel);
        // The whole message is absent, not merely its sentinels.
        expect(text).not.toContain('while handling');
        expect(text).toContain('asset-download:');
      }
    );
  });

  test('an allowlisted class is named; anything else is UnknownError', async () => {
    mockFindByPk.mockRejectedValue(loaded('TypeError'));
    await get('raw', 'admin');
    expect(logged.join('\n')).toContain('class=TypeError');

    logged.length = 0;
    mockFindByPk.mockRejectedValue(loaded('S3ServiceException'));
    await get('raw', 'admin');
    expect(logged.join('\n')).toContain('class=UnknownError');
    expect(logged.join('\n')).not.toContain('S3ServiceException');
  });

  test('a thrown non-Error leaks nothing either', async () => {
    mockFindByPk.mockRejectedValue(`${RAW_KEY} ${SECRET_SIGNED}`);

    const res = await get('raw', 'admin');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to generate download URL' });
    noLeak(res);
    const text = logged.join('\n');
    for (const sentinel of SENTINELS) expect(text).not.toContain(sentinel);
    expect(text).toContain('class=UnknownError');
  });

  test('the signer failing is reported by the service with a fixed label and a class only', async () => {
    mockSign.mockRejectedValue(loaded('Error'));

    await get('processed', 'admin');

    const text = logged.join('\n');
    expect(text).toContain('asset-download: sign-failed');
    expect(text).toContain('variant=processed');
    expect(text).toContain('class=Error');
    for (const sentinel of SENTINELS) expect(text).not.toContain(sentinel);
  });

  test('neither file logs an exception message on the download path', () => {
    const fs = require('fs');
    const path = require('path');
    const service = fs.readFileSync(path.join(__dirname, '../../../src/services/AssetService.js'), 'utf8');
    const route = fs.readFileSync(path.join(__dirname, '../../../src/routes/assets.js'), 'utf8');

    const serviceStart = service.indexOf('async generateDownloadUrl');
    const serviceChain = service.slice(
      serviceStart, service.indexOf('_formatAssetForFrontend(asset) {', serviceStart)
    );
    const routeStart = route.indexOf("router.get('/:id/download/:type'");
    const routeChain = route.slice(
      routeStart, route.indexOf("router.post('/process'", routeStart)
    );
    expect(serviceChain.length).toBeGreaterThan(0);
    expect(routeChain.length).toBeGreaterThan(0);

    for (const chain of [serviceChain, routeChain]) {
      expect(chain).not.toMatch(/error\.message/);
      expect(chain).not.toMatch(/error\.stack/);
      expect(chain).not.toMatch(/console\.error\([^)]*,\s*error\b/);
      expect(chain).not.toMatch(/\bs3Key\b[^\n]*console/);
    }
    // And no log line in either chain prints a resolved key.
    expect(serviceChain).not.toMatch(/console\.(log|error|warn)\([^\n]*s3Key/);
  });

  // The three log lines interpolate exactly four things: the id, the variant,
  // a frozen refusal code and an allowlisted class word. The first two come
  // from the URL, so they are bounded by the guards that run before the
  // handler — a non-UUID id and an unknown variant are answered before any
  // console call is reached, so neither can carry a payload into the log.
  test('a log-injection payload in the variant never reaches the log', async () => {
    const payload = 'raw%0Aasset-download:%20forged%20line';
    const res = await get(payload, 'admin');

    expect(res.status).toBe(400);
    const text = logged.join('\n');
    expect(text).not.toContain('forged');
    expect(text).not.toContain('asset-download:');
  });

  test('a non-UUID id never reaches the log either', async () => {
    const res = await get('raw', 'admin', 'not-a-uuid%0Aasset-download:%20forged');

    expect(res.status).toBe(400);
    const text = logged.join('\n');
    expect(text).not.toContain('forged');
    expect(text).not.toContain('asset-download:');
    expect(mockFindByPk).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
  });

  test('the two files keep the same error-class allowlist', () => {
    const fs = require('fs');
    const path = require('path');
    const read = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8');
    const list = (src) => {
      const m = src.match(/DOWNLOAD_ERROR_CLASSES = Object\.freeze\(\[([\s\S]*?)\]\)/);
      expect(m).not.toBeNull();
      return m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean).sort();
    };
    expect(list(read('../../../src/routes/assets.js')))
      .toEqual(list(read('../../../src/services/AssetService.js')));
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 10. Mounts and middleware ordering
// ───────────────────────────────────────────────────────────────────────────

describe('both asset router mounts, and the order of the guards', () => {
  const appSrc = () => require('fs').readFileSync(require('path').join(__dirname, '../../../src/app.js'), 'utf8');

  test('src/app.js mounts assets before imageProcessing on the shared prefix', () => {
    const src = appSrc();
    const first = src.indexOf("app.use('/api/v1/assets', assetRoutes)");
    const second = src.indexOf("app.use('/api/v1/assets', imageProcessingRoutes)");
    expect(first).toBeGreaterThan(0);
    expect(second).toBeGreaterThan(first);
  });

  test('the neighbour on the shared mount is still reachable and still guarded', async () => {
    const res = await request(app).get(`/api/v1/assets/${ID}/processing-status`);
    expect(res.status).toBe(401);
    expect(mockSign).not.toHaveBeenCalled();
  });

  test('the neighbour defines no download route of its own', () => {
    const src = require('fs').readFileSync(
      require('path').join(__dirname, '../../../src/routes/imageProcessing.js'), 'utf8'
    );
    expect(src).not.toMatch(/router\.(get|post)\([^)]*download/);
  });

  test('the guard runs before validation and before the presentation rule', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '../../../src/routes/assets.js'), 'utf8');
    expect(src).toMatch(
      /router\.get\('\/:id\/download\/:type', noStore, requireAuth, authorize\(\['ADMIN'\]\), validateUUIDParam\('id'\),\s*\n\s*presentationHidden\(/
    );
  });

  // AMENDED 2026-12-19 (Evoni, ADMIN-only across the asset catalog reads).
  // This test recorded that the 2026-12-18 presigner correction was narrow:
  // it changed the download route and left the sibling reads on the optional
  // guard. A later, separate ruling has since closed those reads -- the
  // listing this correction's own note names ("anyone at all could take an id
  // from the listing") -- so the siblings now carry requireAuth and
  // authorize(['ADMIN']) too. The download route's own guard, and everything
  // else this file pins, are UNCHANGED: the test above still pins its exact
  // shape and order, so the two corrections stay distinguishable.
  test('the sibling reads now carry their own admin guard, from the later ruling', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '../../../src/routes/assets.js'), 'utf8');
    expect(src).toMatch(/router\.get\('\/:id', noStore, requireAuth, authorize\(\['ADMIN'\]\), validateUUIDParam\('id'\),/);
    expect(src).toMatch(/router\.get\('\/:id\/usage', noStore, requireAuth, authorize\(\['ADMIN'\]\), validateUUIDParam\('id'\),/);
    expect(src).toMatch(/router\.get\('\/', noStore, requireAuth, authorize\(\['ADMIN'\]\), async/);
    expect(src).toMatch(/router\.get\('\/pending', noStore, requireAuth, authorize\(\['ADMIN'\]\), async/);
    // The optional guard is gone from the file: no read can fall back to it.
    expect(src.match(/\boptionalAuth\b/g)).toBeNull();
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 11. The suite made no network call
// ───────────────────────────────────────────────────────────────────────────

describe('no external network call was made by this suite', () => {
  let before;
  beforeAll(() => {
    before = {
      events: (networkGuard.getState().events || []).length,
      hooks: networkGuard.hookStatus(),
    };
  });

  test('the repository network guard recorded nothing while this suite ran', () => {
    expect((networkGuard.getState().events || []).length).toBe(before.events);
  });

  test('every hook the guard installs is still in place', () => {
    const now = networkGuard.hookStatus();
    expect(Object.values(now).every(Boolean)).toBe(true);
    for (const key of Object.keys(before.hooks)) {
      expect(now[key]).toEqual(before.hooks[key]);
    }
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 7. The extracted reference module, as this service actually calls it
//    (D7-2: the move is behaviour-preserving only if the real call site still
//    supplies the same bucket, the same variant, in the same order, and still
//    signs nothing on a refusal.)
// ───────────────────────────────────────────────────────────────────────────

describe('the service calls the extracted reference rules correctly', () => {
  const readSvc = () => require('fs').readFileSync(
    require('path').join(__dirname, '../../../src/services/AssetService.js'), 'utf8');

  test('it passes its own selected bucket explicitly, not a literal or a re-read', () => {
    const SRC = readSvc();
    expect(SRC).toMatch(/resolveVariantReference\(asset, type, BUCKET_NAME\)/);
    // One call site, and the bucket it passes is this service's own constant.
    expect((SRC.match(/resolveVariantReference\(/g) || []).length).toBe(1);
    // BUCKET_NAME is the selection this service captured when it initialized -
    // the same two variables in the same order, with the same built-in default -
    // so the presigner still signs against this service's own bucket and never a
    // literal or a request-time re-read of the environment.
    expect(SRC).toMatch(/const BUCKET_NAME = CATALOG_BUCKET_SELECTION\.value;/);
    expect(SRC).toContain(
      "const CATALOG_BUCKET_CANDIDATES = Object.freeze(['AWS_S3_BUCKET', 'S3_ASSET_BUCKET']);",
    );
    expect(SRC).toContain("const CATALOG_BUCKET_DEFAULT = 'episode-metadata-assets-dev';");
    expect(SRC).toContain('const CATALOG_BUCKET_SELECTION = selectCatalogBucket(process.env);');
    // The environment is read once, at initialization, and nowhere else for the
    // bucket: no handler-time substitution can reach the value being signed.
    expect((SRC.match(/selectCatalogBucket\(process\.env\)/g) || []).length).toBe(1);
    // It does not reach for the shared resolver's approved set.
    expect(SRC).not.toMatch(/assetBucket|APPROVED_BUCKETS|isApprovedBucket|S3_PRIMARY_BUCKET|S3_LEGACY/);
  });

  test('it passes the requested variant through, and nothing else', () => {
    const SRC = readSvc();
    const at = SRC.indexOf('async generateDownloadUrl');
    const body = SRC.slice(at, SRC.indexOf('_formatAssetForFrontend(asset) {', at));
    expect(body).toMatch(/resolveVariantReference\(asset, type, BUCKET_NAME\)/);
    expect(body).not.toMatch(/resolveVariantReference\(asset, '(raw|processed)'/);
  });

  test('authorization still comes before retrieval, resolution and signing', () => {
    const SRC = readSvc();
    const at = SRC.indexOf('async generateDownloadUrl');
    const body = SRC.slice(at, SRC.indexOf('_formatAssetForFrontend(asset) {', at));
    const order = [
      body.indexOf("userInGroup(actor, 'admin')"),
      body.indexOf('DOWNLOAD_VARIANTS.includes(type)'),
      body.indexOf('Asset.findByPk(assetId)'),
      body.indexOf('resolveVariantReference('),
      body.indexOf('getSignedUrl('),
    ];
    for (const i of order) expect(i).toBeGreaterThan(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  test('the signed command and its expiry are unchanged', () => {
    const SRC = readSvc();
    expect(SRC).toMatch(/Bucket: BUCKET_NAME,\n\s*Key: s3Key,/);
    expect(SRC).toMatch(/ResponseContentDisposition: `attachment; filename="\$\{asset\.file_name \|\| asset\.name\}"`/);
    expect(SRC).toMatch(/expiresIn: 3600, \/\/ 1 hour/);
  });

  test('a refused reference signs nothing, for every refusal the module can raise', async () => {
    const rows = [
      ['nothing stored', {}],
      ['an unrecognised URL', { s3_url_raw: 'https://cdn.example.com/x.mp4' }],
      ['a URL naming another bucket', { s3_url_raw: url(OTHER_BUCKET, RAW_KEY) }],
      ['a key and URL that disagree', { s3_key_raw: RAW_KEY, s3_url_raw: url(BUCKET, PROCESSED_KEY) }],
    ];
    for (const [, stored] of rows) {
      mockSign.mockClear();
      mockFindByPk.mockClear();
      mockFindByPk.mockResolvedValue(row(stored));
      const res = await get('raw', 'admin');
      expect(res.status).toBe(404);
      expect(mockSign).not.toHaveBeenCalled();
      const seen = JSON.stringify(res.body);
      for (const secret of [RAW_KEY, PROCESSED_KEY, SECRET_SIGNED, SECRET_FILE, OTHER_BUCKET]) {
        expect(seen).not.toContain(secret);
      }
    }
  });

  test('a processed request with no original signs nothing', async () => {
    mockSign.mockClear();
    mockFindByPk.mockResolvedValue(row({ s3_key_processed: PROCESSED_KEY }));
    const res = await get('processed', 'admin');
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('REFERENCE_MISMATCH');
    expect(mockSign).not.toHaveBeenCalled();
  });

  test('the extracted module is the only reference authority the service loads', () => {
    const SRC = readSvc();
    expect((SRC.match(/require\('\.\/assetReference'\)/g) || []).length).toBe(1);
    // The old lazy require of the clip pipeline is gone from this service.
    expect(SRC).not.toMatch(/require\('\.\/rawClipMedia'\)/);
  });
});
