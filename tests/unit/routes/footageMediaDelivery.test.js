// ============================================================================
// UNIT TESTS — footage media delivery (D8 Phase 4)
// ============================================================================
// Covers the authorization and signing behaviour of the two footage read
// routes and the read-time reference resolution behind them:
//   - authentication and ADMIN authorization sit ahead of retrieval/signing
//   - footage stays scoped to the requested episode
//   - historical keys and stored absolute URLs resolve without record rewrites
//   - unrecognised, unapproved and unconfigured references fail closed
//   - signed URLs are never logged, persisted, or served from a cache
// Every dependency is mocked: no AWS request, database connection or Redis
// attempt. The repository network guard instruments this file like any other.

jest.mock('../../../src/models', () => ({
  Scene: { findAll: jest.fn() },
  Episode: {},
  sequelize: { query: jest.fn().mockResolvedValue([[]]) },
}));
jest.mock('../../../src/services/s3AIService', () => ({}));
jest.mock('../../../src/utils/logger', () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn() }));
jest.mock('../../../src/services/episodeReadFields', () => ({ EPISODE_NESTED_FIELDS: [] }));
jest.mock('../../../src/utils/documentPresentationAssets', () => ({
  isDocumentPresentation: () => false, refuseDocumentPresentation: () => {},
}));
jest.mock('../../../src/middleware/auth', () => ({
  requireAuth: function requireAuth(req, res, next) { next(); },
  authorize: (roles) => {
    const fn = function authorize(req, res, next) { next(); };
    fn.roles = roles;
    return fn;
  },
}));
jest.mock('../../../src/services/rawClipMedia', () => ({
  SIGNED_URL_SECONDS: 900,
  bucketFromStoredUrl: jest.fn(),
  bucketForStoredUrl: jest.fn(),
  keyFromStoredUrl: jest.fn(),
  signedUrl: jest.fn(),
}));

const media = require('../../../src/services/rawClipMedia');
const logger = require('../../../src/utils/logger');
const { Scene } = require('../../../src/models');
const router = require('../../../src/routes/footage');

const SIGNED = 'https://b.s3.us-east-1.amazonaws.com/k?X-Amz-Signature=TESTONLY';
const FOOTAGE_BUCKET = 'episode-metadata-raw-footage-dev';

const layerFor = (method, path) => router.stack.find(
  (l) => l.route && l.route.path === path && l.route.methods[method]
);
const chainOf = (method, path) => layerFor(method, path).route.stack.map((h) => h.handle);
const handlerOf = (method, path) => { const c = chainOf(method, path); return c[c.length - 1]; };

const row = (over) => {
  const data = { id: 's1', episode_id: 'e1', scene_number: 1, raw_footage_s3_key: null, ...over };
  return { ...data, get: () => ({ ...data }), update: jest.fn(), save: jest.fn() };
};

const invoke = async (method, path, req) => {
  const res = {
    headers: {}, body: null, statusCode: 200,
    set(k, v) { this.headers[k] = v; return this; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
  await handlerOf(method, path)(req, res);
  return res;
};

describe('D8 Phase 4 — footage read authorization', () => {
  test('the scene listing requires authentication and ADMIN, in that order, before the handler', () => {
    const chain = chainOf('get', '/scenes/:episodeId');
    expect(chain[0].name).toBe('requireAuth');
    expect(chain[1].name).toBe('authorize');
    expect(chain[1].roles).toEqual(['ADMIN']);
    expect(chain).toHaveLength(3);
  });

  test('the episode asset listing requires authentication and ADMIN', () => {
    const chain = chainOf('get', '/episodes/:episodeId/assets');
    expect(chain[0].name).toBe('requireAuth');
    expect(chain[1].roles).toEqual(['ADMIN']);
  });

  test('every footage route is ADMIN-only, so no read is left on authentication alone', () => {
    const unguarded = router.stack
      .filter((l) => l.route)
      .filter((l) => !l.route.stack.some((h) => h.handle.roles && h.handle.roles.includes('ADMIN')))
      .map((l) => l.route.path);
    expect(unguarded).toEqual([]);
  });
});

describe('D8 Phase 4 — read-time reference resolution', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.S3_RAW_FOOTAGE_BUCKET = FOOTAGE_BUCKET;
    media.bucketFromStoredUrl.mockReturnValue(null);
    media.signedUrl.mockResolvedValue(SIGNED);
  });
  afterEach(() => { delete process.env.S3_RAW_FOOTAGE_BUCKET; });

  test('footage is scoped to the requested episode and excludes deleted rows', async () => {
    Scene.findAll.mockResolvedValue([]);
    await invoke('get', '/scenes/:episodeId', { params: { episodeId: 'e-42' } });
    expect(Scene.findAll.mock.calls[0][0].where).toEqual({ episode_id: 'e-42', deleted_at: null });
  });

  test('a historical bare key is signed against the configured footage bucket', async () => {
    Scene.findAll.mockResolvedValue([row({ raw_footage_s3_key: 'episodes/e1/raw/clip.mp4' })]);
    const res = await invoke('get', '/scenes/:episodeId', { params: { episodeId: 'e1' } });
    expect(media.signedUrl).toHaveBeenCalledWith('episodes/e1/raw/clip.mp4', 900, FOOTAGE_BUCKET);
    expect(res.body.scenes[0].video_url).toBe(SIGNED);
    expect(res.body.scenes[0].video_unavailable).toBeNull();
  });

  test('a stored absolute URL is resolved through the approval-checked resolver', async () => {
    const stored = 'https://legacy-bucket.s3.us-east-1.amazonaws.com/old/clip.mp4';
    media.bucketFromStoredUrl.mockReturnValue('legacy-bucket');
    media.bucketForStoredUrl.mockReturnValue('legacy-bucket');
    media.keyFromStoredUrl.mockReturnValue('old/clip.mp4');
    Scene.findAll.mockResolvedValue([row({ raw_footage_s3_key: stored })]);
    const res = await invoke('get', '/scenes/:episodeId', { params: { episodeId: 'e1' } });
    expect(media.bucketForStoredUrl).toHaveBeenCalledWith(stored);
    expect(media.signedUrl).toHaveBeenCalledWith('old/clip.mp4', 900, 'legacy-bucket');
    expect(res.body.scenes[0].raw_footage_s3_key).toBe(stored);
  });

  test('a recognised URL naming an unapproved bucket fails closed before signing', async () => {
    media.bucketFromStoredUrl.mockReturnValue('other-bucket');
    media.bucketForStoredUrl.mockReturnValue(null);
    Scene.findAll.mockResolvedValue([row({ raw_footage_s3_key: 'https://other-bucket.s3.us-east-1.amazonaws.com/x' })]);
    const res = await invoke('get', '/scenes/:episodeId', { params: { episodeId: 'e1' } });
    expect(media.signedUrl).not.toHaveBeenCalled();
    expect(res.body.scenes[0].video_url).toBeNull();
    expect(res.body.scenes[0].video_unavailable).toBe('bucket-not-approved');
  });

  test.each([
    ['a CloudFront host', 'https://d111.cloudfront.net/clip.mp4'],
    ['a path-style URL', 'https://s3.us-east-1.amazonaws.com/some-bucket/clip.mp4'],
    ['a plain-http URL', 'http://episode-metadata-raw-footage-dev.s3.us-east-1.amazonaws.com/clip.mp4'],
    ['a persisted signature', 'https://b.s3.us-east-1.amazonaws.com/clip.mp4?X-Amz-Signature=abc'],
  ])('%s is refused rather than signed as a bare key', async (_label, stored) => {
    media.bucketFromStoredUrl.mockReturnValue(null);
    Scene.findAll.mockResolvedValue([row({ raw_footage_s3_key: stored })]);
    const res = await invoke('get', '/scenes/:episodeId', { params: { episodeId: 'e1' } });
    expect(media.signedUrl).not.toHaveBeenCalled();
    expect(res.body.scenes[0].video_unavailable).toBe('unrecognised-reference');
  });

  test('missing footage-bucket configuration is reported and never falls back to another bucket', async () => {
    delete process.env.S3_RAW_FOOTAGE_BUCKET;
    Scene.findAll.mockResolvedValue([row({ raw_footage_s3_key: 'clip.mp4' })]);
    const res = await invoke('get', '/scenes/:episodeId', { params: { episodeId: 'e1' } });
    expect(media.signedUrl).not.toHaveBeenCalled();
    expect(res.body.scenes[0].video_unavailable).toBe('footage-bucket-not-configured');
  });

  test('a signer refusal and a signer failure are both reported safely, without failing the listing', async () => {
    const refusal = new Error('That bucket is not one this server may sign for');
    refusal.status = 400;
    media.signedUrl.mockImplementationOnce(() => { throw refusal; });
    Scene.findAll.mockResolvedValue([row({ raw_footage_s3_key: 'clip.mp4' })]);
    let res = await invoke('get', '/scenes/:episodeId', { params: { episodeId: 'e1' } });
    expect(res.statusCode).toBe(200);
    expect(res.body.scenes[0].video_unavailable).toBe('bucket-not-approved');

    media.signedUrl.mockRejectedValueOnce(new Error('transient'));
    res = await invoke('get', '/scenes/:episodeId', { params: { episodeId: 'e1' } });
    expect(res.body.scenes[0].video_unavailable).toBe('signing-failed');
  });

  test('a scene with no stored reference is reported, not signed', async () => {
    Scene.findAll.mockResolvedValue([row({ raw_footage_s3_key: null })]);
    const res = await invoke('get', '/scenes/:episodeId', { params: { episodeId: 'e1' } });
    expect(media.signedUrl).not.toHaveBeenCalled();
    expect(res.body.scenes[0].video_unavailable).toBe('no-reference');
  });
});

describe('D8 Phase 4 — signed URLs are not logged, persisted or cached', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.S3_RAW_FOOTAGE_BUCKET = FOOTAGE_BUCKET;
    media.bucketFromStoredUrl.mockReturnValue(null);
    media.signedUrl.mockResolvedValue(SIGNED);
  });
  afterEach(() => { delete process.env.S3_RAW_FOOTAGE_BUCKET; });

  test('both protected listings forbid caching', async () => {
    Scene.findAll.mockResolvedValue([]);
    const scenes = await invoke('get', '/scenes/:episodeId', { params: { episodeId: 'e1' } });
    expect(scenes.headers['Cache-Control']).toBe('no-store');
    const assets = await invoke('get', '/episodes/:episodeId/assets', { params: { episodeId: 'e1' } });
    expect(assets.headers['Cache-Control']).toBe('no-store');
  });

  test('no signed URL reaches the log, and no record is rewritten to hold one', async () => {
    const refusal = new Error('refused'); refusal.status = 400;
    media.signedUrl.mockImplementationOnce(() => { throw refusal; });
    const scene = row({ raw_footage_s3_key: 'clip.mp4' });
    Scene.findAll.mockResolvedValue([scene]);
    await invoke('get', '/scenes/:episodeId', { params: { episodeId: 'e1' } });
    const logged = JSON.stringify(logger.error.mock.calls);
    expect(logged).not.toContain('X-Amz-Signature');
    expect(logged).not.toContain('amazonaws.com');
    expect(scene.update).not.toHaveBeenCalled();
    expect(scene.save).not.toHaveBeenCalled();
  });
});
