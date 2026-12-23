/**
 * The configuration check itself: what it answers, to whom, and what it must
 * never say (Evoni, 2026-12-23).
 *
 * The real router and the real auth middleware. AssetService is a stand-in so
 * each storage case can be driven exactly; the real selection behaviour is in
 * storageConfigurationLevel4.test.js. assetBucket is real: it is pure.
 *
 * Nothing here touches a bucket, a credential, a network or any media.
 */
jest.mock('../../../src/services/AssetService', () => ({
  storageSelectionProvenance: jest.fn(() => 'a configured value'),
  compareSelectionWith: jest.fn(() => 'same selected value'),
}));
jest.mock('../../../src/models', () => ({ models: {} }));
jest.mock('../../../src/services/imageCostService', () => ({ isBudgetError: () => false }));

const express = require('express');
const request = require('supertest');
const TokenService = require('../../../src/services/tokenService');
const AssetService = require('../../../src/services/AssetService');

const app = express();
app.use(express.json());
app.use('/api/v1/assets', require('../../../src/routes/assets'));

const PATH = '/api/v1/assets/config/check';
const token = (groups) => TokenService.generateTokenPair({
  id: `cfg-${groups.join('-') || 'none'}`, email: 'cfg@test.dev', name: 'cfg', groups, role: groups[0],
}).accessToken;
const asAdmin = () => request(app).get(PATH).set('Authorization', `Bearer ${token(['ADMIN'])}`);

beforeEach(() => {
  jest.clearAllMocks();
  AssetService.storageSelectionProvenance.mockReturnValue('a configured value');
  AssetService.compareSelectionWith.mockReturnValue('same selected value');
});

describe('the configuration check stays ADMIN only', () => {
  test('anonymous is refused', async () => {
    expect((await request(app).get(PATH)).status).toBe(401);
  });

  test('an authenticated non-admin is refused', async () => {
    const res = await request(app).get(PATH).set('Authorization', `Bearer ${token(['USER'])}`);
    expect(res.status).toBe(403);
  });

  test('an admin is answered', async () => {
    expect((await asAdmin()).status).toBe(200);
  });

  test('a refusal carries no configuration at all', async () => {
    for (const res of [await request(app).get(PATH),
      await request(app).get(PATH).set('Authorization', `Bearer ${token(['USER'])}`)]) {
      expect(JSON.stringify(res.body)).not.toContain('storage');
      expect(JSON.stringify(res.body)).not.toContain('configured');
    }
  });
});

describe('protected-response behaviour is preserved', () => {
  test('the answer is private and must not be stored', async () => {
    const res = await asAdmin();
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.headers['cache-control']).toContain('private');
  });
});

describe('the existing response contract is kept', () => {
  test('the envelope and the fields consumers read are unchanged', async () => {
    const res = await asAdmin();
    expect(res.body.status).toBe('SUCCESS');
    expect(res.body.message).toBe('Configuration check');
    expect(res.body.data).toBeDefined();
    // The two fields with real consumers.
    expect(['configured', 'not set']).toContain(res.body.data.removeBgApiKey);
    expect(['configured', 'not set']).toContain(res.body.data.awsAccessKeyId);
  });

  test('SceneStudio\u2019s reading of removeBgApiKey still works', async () => {
    // Exactly what frontend/src/components/SceneStudio/SceneStudio.jsx does.
    const saved = process.env.REMOVEBG_API_KEY;
    process.env.REMOVEBG_API_KEY = 'synthetic-not-a-real-key';
    try {
      const result = { data: (await asAdmin()).body };
      const status = String(result?.data?.data?.removeBgApiKey || '').toLowerCase();
      expect(status).toBe('configured');
    } finally {
      if (saved === undefined) delete process.env.REMOVEBG_API_KEY; else process.env.REMOVEBG_API_KEY = saved;
    }
  });

  test('the two intentionally changed fields are categories, never values', async () => {
    const saved = { r: process.env.AWS_REGION, b: process.env.AWS_S3_BUCKET };
    process.env.AWS_REGION = 'synthetic-region-1';
    process.env.AWS_S3_BUCKET = 'synthetic-bucket-name';
    try {
      const res = await asAdmin();
      expect(res.body.data.awsRegion).toBe('configured');
      expect(res.body.data.s3Bucket).toBe('configured');
      expect(JSON.stringify(res.body)).not.toContain('synthetic-region-1');
      expect(JSON.stringify(res.body)).not.toContain('synthetic-bucket-name');
    } finally {
      if (saved.r === undefined) delete process.env.AWS_REGION; else process.env.AWS_REGION = saved.r;
      if (saved.b === undefined) delete process.env.AWS_S3_BUCKET; else process.env.AWS_S3_BUCKET = saved.b;
    }
  });
});

describe('the storage report is categories and one verdict', () => {
  test('it reports both policies and whether they agree', async () => {
    const res = await asAdmin();
    expect(res.body.data.storage).toEqual({
      catalogSelection: 'a configured value',
      sharedSelection: expect.stringMatching(/^(a configured value|no selection)$/),
      selectionComparison: 'same selected value',
      legacyBucketSupport: expect.stringMatching(/^(configured|none configured)$/),
    });
  });

  test('a difference is reported as a verdict, not as the two values', async () => {
    AssetService.compareSelectionWith.mockReturnValue('different selected values');
    const res = await asAdmin();
    expect(res.body.data.storage.selectionComparison).toBe('different selected values');
  });

  test('an absent shared selection is its own answer, not a difference', async () => {
    // The third state the existing diagnostic vocabulary already distinguishes:
    // nothing selected is not the same fact as two values that differ.
    AssetService.compareSelectionWith
      .mockReturnValue('shared resolver has no selection while the catalog selects a value');
    const res = await asAdmin();
    expect(res.body.data.storage.selectionComparison)
      .toBe('shared resolver has no selection while the catalog selects a value');
    expect(res.body.data.storage.selectionComparison).not.toBe('different selected values');
  });

  test('the verdict is never \u2018unknown\u2019 when both modules initialized', async () => {
    const res = await asAdmin();
    expect(res.body.data.storage.selectionComparison).not.toBe('unknown');
  });

  test('the verdict comes from the value comparison, not from the categories', async () => {
    // Identical categories, and still a disagreement: proof the route does not
    // decide agreement by comparing the two category strings.
    AssetService.storageSelectionProvenance.mockReturnValue('a configured value');
    AssetService.compareSelectionWith.mockReturnValue('different selected values');
    const res = await asAdmin();
    expect(res.body.data.storage.catalogSelection).toBe('a configured value');
    expect(res.body.data.storage.selectionComparison).toBe('different selected values');
    expect(AssetService.compareSelectionWith).toHaveBeenCalled();
  });

  test('every string in the answer is from the fixed allowlist', async () => {
    const res = await asAdmin();
    const ALLOWED = new Set([
      'SUCCESS', 'Configuration check', 'configured', 'not set',
      'a configured value', 'its built-in default', 'no selection',
      'same selected value', 'different selected values',
      'shared resolver has no selection while the catalog selects a value',
      'none configured',
    ]);
    const walk = (v) => {
      if (typeof v === 'string') expect(ALLOWED).toContain(v);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(res.body);
  });
});

describe('a failure says nothing it should not', () => {
  test('an exception carrying protected values is not relayed', async () => {
    const poison = 'bucket-secret-name/key/path.png https://signed.example.invalid/?X-Amz-Signature=abc';
    AssetService.storageSelectionProvenance.mockImplementation(() => { throw new Error(poison); });
    const res = await asAdmin();
    expect(res.status).toBe(500);
    expect(res.body.message).toBe('The configuration check did not complete.');
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('bucket-secret-name');
    expect(text).not.toContain('X-Amz-Signature');
    expect(text).not.toContain('signed.example.invalid');
  });

  test('a failure still carries no stack and no configuration', async () => {
    AssetService.compareSelectionWith.mockImplementation(() => { throw new Error('at /srv/app/src/services/AssetService.js:50'); });
    const res = await asAdmin();
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('AssetService.js');
    expect(res.body.stack).toBeUndefined();
    expect(res.body.data).toBeUndefined();
  });

  test('a failure is refused to a non-admin before it can happen at all', async () => {
    AssetService.storageSelectionProvenance.mockImplementation(() => { throw new Error('should not run'); });
    const res = await request(app).get(PATH).set('Authorization', `Bearer ${token(['USER'])}`);
    expect(res.status).toBe(403);
    expect(AssetService.storageSelectionProvenance).not.toHaveBeenCalled();
  });
});

describe('the newly introduced failure log carries nothing from the exception', () => {
  // This handler had NO log at the approved Basis and relayed error.message to
  // the caller. The relay is gone and a FIXED event took its place, so the catch
  // is not silent - this repository's convention - without the exception object,
  // its message, stack, cause, name, code or any other property reaching a log.
  // A server log is not exempt from the information-exposure requirements.

  // Synthetic stand-ins for each protected shape. They are deliberately NOT
  // assembled into anything resembling a real signed link: a signed link is a
  // credential, and one does not belong in a test file either. Each token is
  // distinctive enough that finding it anywhere proves a leak.
  const PROTECTED = Object.freeze({
    bucket: 'synthetic-bucket-token',
    key: 'synthetic/prefix/object-key-token.png',
    host: 'synthetic-host-token.example.invalid',
    signature: 'SYNTHETIC-SIGNATURE-TOKEN',
    credential: 'SYNTHETIC-CREDENTIAL-TOKEN',
    account: 'SYNTHETIC-ACCOUNT-TOKEN',
  });
  const poison = () => {
    const e = new Error(
      `${PROTECTED.bucket} ${PROTECTED.key} ${PROTECTED.host} ${PROTECTED.signature}`,
    );
    e.name = 'SyntheticProtectedError';
    e.code = PROTECTED.account;
    e.cause = new Error(PROTECTED.credential);
    e.bucket = PROTECTED.bucket;
    return e;
  };
  /** Every string anywhere in the captured logging arguments. */
  const captured = (spy) => JSON.stringify(spy.mock.calls, (_k, v) => (
    v instanceof Error ? { message: v.message, name: v.name, stack: v.stack } : v));

  let spy;
  beforeEach(() => { spy = jest.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { spy.mockRestore(); });

  test('exactly one fixed sanitized event, with no second argument at all', async () => {
    AssetService.storageSelectionProvenance.mockImplementation(() => { throw poison(); });
    const res = await asAdmin();

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]).toEqual(['[assets] config check failed']);
    expect(spy.mock.calls[0]).toHaveLength(1);
    // Nothing error-shaped was handed to the logger.
    expect(spy.mock.calls[0][0]).not.toBeInstanceOf(Error);
    expect(typeof spy.mock.calls[0][0]).toBe('string');

    // No protected value in ANY captured logging argument, and no exception
    // name, stack frame or source path either.
    const logged = captured(spy);
    for (const value of Object.values(PROTECTED)) expect(logged).not.toContain(value);
    for (const prop of ['SyntheticProtectedError', 'at Object', 'AssetService.js']) {
      expect(logged).not.toContain(prop);
    }

    // …nor in the response, whose status and envelope are unchanged.
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: 'Failed to check config',
      message: 'The configuration check did not complete.',
    });
    const body = JSON.stringify(res.body);
    for (const value of Object.values(PROTECTED)) expect(body).not.toContain(value);
  });

  test('the same holds when the comparison is what throws', async () => {
    AssetService.compareSelectionWith.mockImplementation(() => { throw poison(); });
    const res = await asAdmin();
    expect(spy.mock.calls).toEqual([['[assets] config check failed']]);
    const logged = captured(spy);
    for (const value of Object.values(PROTECTED)) expect(logged).not.toContain(value);
    expect(res.status).toBe(500);
    expect(res.body.message).toBe('The configuration check did not complete.');
  });

  test('a successful check logs nothing at all', async () => {
    expect((await asAdmin()).status).toBe(200);
    expect(spy).not.toHaveBeenCalled();
  });

  test('a non-admin is refused before the failing dependency can run or log', async () => {
    AssetService.storageSelectionProvenance.mockImplementation(() => { throw poison(); });
    const res = await request(app).get(PATH).set('Authorization', `Bearer ${token(['USER'])}`);
    expect(res.status).toBe(403);
    expect(AssetService.storageSelectionProvenance).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
  });
});
