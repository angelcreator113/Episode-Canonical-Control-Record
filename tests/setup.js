/**
 * Global test setup and teardown
 * Initializes test environment, mocks, and utilities
 */

// Setup test environment
process.env.NODE_ENV = 'test';
if (!process.env.TEST_DATABASE_URL) {
  console.warn('TEST_DATABASE_URL is not set — DB-backed test suites will fail or skip; DB-free suites will still run.');
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
process.env.LOG_LEVEL = 'error';
process.env.AWS_REGION = 'us-east-1';
process.env.COGNITO_USER_POOL_ID = 'us-east-1_test123';
process.env.JWT_SECRET = 'test-secret-key-that-is-at-least-32-characters-long-for-security';
process.env.TOKEN_ISSUER = 'episode-metadata-api';
process.env.TOKEN_AUDIENCE = 'episode-metadata-app';

// Mock uuid for deterministic test values (uuid v9 is CJS-compatible)
jest.mock('uuid', () => ({
  v4: jest.fn(() => 'test-uuid-' + Math.random().toString(36).substr(2, 9)),
  v1: jest.fn(() => 'test-uuid-v1'),
  v5: jest.fn(() => 'test-uuid-v5'),
  validate: jest.fn(() => true),
  NIL: '00000000-0000-0000-0000-000000000000',
}));

// Mock Bull / videoQueue to prevent Redis connections in tests
jest.mock('../src/queues/videoQueue', () => {
  const mockQueue = {
    on: jest.fn(),
    process: jest.fn(),
    add: jest.fn().mockResolvedValue({ id: 'mock-job-1' }),
    close: jest.fn().mockResolvedValue(),
    getWaitingCount: jest.fn().mockResolvedValue(0),
    getActiveCount: jest.fn().mockResolvedValue(0),
    getCompletedCount: jest.fn().mockResolvedValue(0),
    getFailedCount: jest.fn().mockResolvedValue(0),
    getDelayedCount: jest.fn().mockResolvedValue(0),
    getJob: jest.fn().mockResolvedValue(null),
    clean: jest.fn().mockResolvedValue(),
  };
  return {
    videoQueue: mockQueue,
    // The real module's default: QUEUE_ENABLED = VIDEO_QUEUE_ENABLED !== 'false'
    // (src/queues/videoQueue.js:54), i.e. true. The double stands in for an
    // ENABLED queue backed by mockQueue, so callers reach the same branch they
    // would in production. src/routes/queue-monitor.js:12 destructures this and
    // calls it at module scope: without it the load threw "isQueueEnabled is
    // not a function". That route does not load under these doubles either way
    // -- its Bull Board adapter rejects a non-Bull queue, as it did on main --
    // so this entry restores the interface, not the route.
    isQueueEnabled: jest.fn(() => true),
    addExportJob: jest.fn().mockResolvedValue({ id: 'mock-job-1' }),
    getQueueStats: jest.fn().mockResolvedValue({ waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 }),
    getExportJob: jest.fn().mockResolvedValue(null),
    cancelExportJob: jest.fn().mockResolvedValue(),
    cleanOldJobs: jest.fn().mockResolvedValue(),
    closeQueue: jest.fn().mockResolvedValue(),
  };
});

// Mock Bull / sceneRefinementQueue for the same reason as videoQueue above: the
// real module builds its Bull clients at load (src/queues/sceneRefinementQueue.js:102)
// whenever SCENE_REFINEMENT_QUEUE_ENABLED is not 'false', which it is not in CI,
// so every test file that reaches src/routes/sceneSetRoutes.js opened Redis
// sockets. The double stands in for an ENABLED queue, matching the real
// default, so callers take the same branch they would in production.
//
// Tests that need the real module opt out the established way -- jest.requireActual,
// inside jest.isolateModules where the once-at-load flag must be re-read -- exactly
// as tests/unit/queues/exportJobCreation.test.js and videoQueueStartupControl.test.js
// already do for videoQueue. The suites that do so keep covering the disabled
// behaviour this double does not represent: sceneRefinementQueueStartupControl,
// sceneRefinementQueueClaims and p2bSceneSetAdmin. redisStartupProbe reads the
// source as text and is unaffected by a module double.
jest.mock('../src/queues/sceneRefinementQueue', () => {
  // Exactly the Bull surface the real module touches, and no more.
  const mockRefinementQueue = {
    on: jest.fn(),
    process: jest.fn(),
    add: jest.fn().mockResolvedValue({ id: 'mock-refinement-1' }),
    close: jest.fn().mockResolvedValue(),
    getWaitingCount: jest.fn().mockResolvedValue(0),
    getActiveCount: jest.fn().mockResolvedValue(0),
    getCompletedCount: jest.fn().mockResolvedValue(0),
    getFailedCount: jest.fn().mockResolvedValue(0),
    getDelayedCount: jest.fn().mockResolvedValue(0),
    getJob: jest.fn().mockResolvedValue(null),
  };
  return {
    refinementQueue: mockRefinementQueue,
    // The real default: QUEUE_ENABLED = SCENE_REFINEMENT_QUEUE_ENABLED !== 'false'
    // (sceneRefinementQueue.js:54), i.e. true.
    isQueueEnabled: jest.fn(() => true),
    // Enabled returns true; false is the real module's DISABLED answer (:159-161)
    // and must not be what an enabled double reports.
    registerWorker: jest.fn(() => true),
    // A fresh enqueue: the route reads job.id, and job.duplicate only when set
    // (src/routes/sceneSetRoutes.js:2283-2294).
    addRefinementJob: jest.fn().mockResolvedValue({ id: 'mock-refinement-1' }),
    // null is the real "nothing was needed" answer for an ENABLED queue (:336-337).
    // Disabled it throws instead, which is why that path stays with the real module.
    autoRefineIfNeeded: jest.fn().mockResolvedValue(null),
    // The real shape of an enabled, empty queue (:364-371). Disabled, the real
    // module throws rather than reporting zeros -- "unavailable, not zeros".
    getQueueStats: jest.fn().mockResolvedValue({ waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 }),
    getRefinementJob: jest.fn().mockResolvedValue(null),
    closeQueue: jest.fn().mockResolvedValue(),
    MAX_REFINEMENT_PASSES: 3,
    QUALITY_THRESHOLD: 70,
  };
});

// PARTIAL double of the Redis configuration. The real module is kept for
// everything that decides or describes -- redisConfig and its retryStrategy,
// and redisConsumersEnabled, which is the live reading of the three controls --
// and only the three operations that can build a client, open a connection or
// schedule a real reconnect are replaced. Requiring the real module is safe:
// it creates nothing at load (src/config/redis.js:65, redisClient = null; a
// client exists only once getRedisClient() is called).
//
// This is TEST ISOLATION, not a fix for the production client lifecycle:
// getRedisClient() is still ungated in production and still arms a reconnect
// strategy there.
//
// testRedisConnection resolves FALSE by default, because unavailable is what
// CI actually is -- no Redis service is started for the Tests job. It is a
// jest.fn, so a suite that needs the connected case sets it explicitly:
//   require('../src/config/redis').testRedisConnection.mockResolvedValue(true)
// and the disabled case is unchanged, since redisConsumersEnabled is real.
// Nothing here reports a successful connection that did not happen.
//
// Six suites declare their own factory for this module (startupBanner,
// videoQueueStartupControl, sceneRefinementQueueStartupControl,
// sceneRefinementQueueClaims, exportJobCreation, exportBindingLifecycle); a
// file-level jest.mock takes precedence over this one, so they are untouched.
// tests/unit/config/redisStartupProbe.test.js exercises the real implementation
// explicitly through jest.requireActual, with the redis transport already
// mocked above its own first load.
jest.mock('../src/config/redis', () => {
  const actual = jest.requireActual('../src/config/redis');
  // Exactly the client surface the consumers touch, all inert.
  const mockRedisClient = {
    isOpen: false,
    connect: jest.fn().mockResolvedValue(undefined),
    quit: jest.fn().mockResolvedValue(undefined),
    ping: jest.fn().mockResolvedValue('PONG'),
    on: jest.fn(),
    once: jest.fn(),
    removeListener: jest.fn(),
    get: jest.fn().mockResolvedValue(null),   // a cache miss, the degraded path
    setEx: jest.fn().mockResolvedValue('OK'),
  };
  return {
    ...actual,
    getRedisClient: jest.fn(() => mockRedisClient),
    testRedisConnection: jest.fn().mockResolvedValue(false),
    closeRedis: jest.fn().mockResolvedValue(undefined),
  };
});

// Mock AWS SDK before any imports
jest.mock('aws-sdk', () => ({
  CognitoIdentityServiceProvider: jest.fn(() => ({
    getSigningCertificate: jest.fn().mockReturnValue({
      promise: jest.fn().mockResolvedValue({
        Certificate: `-----BEGIN CERTIFICATE-----
MIIDXTCCAkWgAwIBAgIJAKvvNVYNwznTMA0GCSqGSIb3DQEBCwUAMEUxCzAJBgNV
BAYTAkFVMRMwEQYDVQQIDApTb21lLVN0YXRlMSEwHwYDVQQKDBhJbnRlcm5ldCBX
aWRnaXRzIFB0eSBMdGQwHhcNMjMwMTAxMDAwMDAwWhcNMjQwMTAxMDAwMDAwWjBF
MQswCQYDVQQGEwJBVTETMBEGA1UECAwKU29tZS1TdGF0ZTEhMB8GA1UECgwYSW50
ZXJuZXQgV2lkZ2l0cyBQdHkgTHRkMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIB
CgKCAQEA2a2rwplb2eaLJZz4vvvB3l5dJC0vZqM5VCcTuBQYbC9xR3t5V4cQzZqy
-----END CERTIFICATE-----`,
      }),
    }),
  })),
  S3: jest.fn(() => ({
    getSignedUrl: jest.fn((op, params, cb) => cb(null, 'https://mock-s3-url')),
  })),
  SQS: jest.fn(() => ({
    sendMessage: jest.fn().mockReturnValue({
      promise: jest.fn().mockResolvedValue({ MessageId: 'mock-id' }),
    }),
  })),
  SecretsManager: jest.fn(() => ({
    getSecretValue: jest.fn().mockReturnValue({
      promise: jest.fn().mockResolvedValue({
        SecretString: JSON.stringify({ user_pool_id: 'us-east-1_test123' }),
      }),
    }),
  })),
}));

// Custom matchers
expect.extend({
  toBeValidUUID(received) {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const pass = uuidRegex.test(received);
    return {
      pass,
      message: () => `expected ${received} to be a valid UUID`,
    };
  },
  toHaveHttpStatus(response, expectedStatus) {
    const pass = response.statusCode === expectedStatus || response.status === expectedStatus;
    return {
      pass,
      message: () => `expected response to have status ${expectedStatus}`,
    };
  },
  toBeAuthError(received) {
    const pass = received.message && received.message.includes('auth');
    return {
      pass,
      message: () => `expected ${received.message} to be an auth error`,
    };
  },
});

// Import tokenService for proper token generation
const { generateToken } = require('../src/services/tokenService');

// Global test utilities
global.testUtils = {
  /**
   * Generate mock JWT token with custom claims
   * Now uses real tokenService to create properly signed tokens
   */
  generateMockToken: (userId = 'test-user', groups = ['viewer'], expiry = null) => {
    const user = {
      id: userId,
      email: `${userId}@test.com`,
      groups: groups,
      role: groups.includes('admin') ? 'ADMIN' : groups.includes('editor') ? 'EDITOR' : 'USER',
    };
    
    // If expiry is provided and it's in the past, create an expired token
    if (expiry && expiry < Date.now()) {
      // Create a token with very short expiry
      const oldEnv = process.env.JWT_EXPIRY;
      process.env.JWT_EXPIRY = '1ms';
      const token = generateToken(user);
      process.env.JWT_EXPIRY = oldEnv;
      return token;
    }
    
    return generateToken(user);
  },

  /**
   * Create mock request object
   */
  createMockRequest: (overrides = {}) => ({
    headers: {},
    query: {},
    params: {},
    body: {},
    user: null,
    ip: '127.0.0.1',
    get: jest.fn(),
    ...overrides,
  }),

  /**
   * Create mock response object
   */
  createMockResponse: () => {
    const res = {
      statusCode: 200,
      _data: null,
      status: jest.fn(function (code) {
        this.statusCode = code;
        return this;
      }),
      json: jest.fn(function (data) {
        this._data = data;
        return this;
      }),
      send: jest.fn(function (data) {
        this._data = data;
        return this;
      }),
    };
    return res;
  },

  /**
   * Create mock next function
   */
  createMockNext: () => jest.fn(),

  /**
   * Sample Episode data for testing
   */
  sampleEpisode: () => ({
    showName: 'Styling Adventures w Lala',
    seasonNumber: 1,
    episodeNumber: 1,
    episodeTitle: 'The Beginning',
    airDate: new Date('2024-01-01'),
    plotSummary: 'Test episode',
    director: 'Test Director',
    writer: 'Test Writer',
    durationMinutes: 30,
    rating: 8.5,
    genre: 'Comedy',
    processingStatus: 'pending',
  }),

  /**
   * Sample Thumbnail data
   */
  sampleThumbnail: () => ({
    episodeId: 1,
    s3Bucket: 'test-bucket',
    s3Key: 'test/thumbnail.jpg',
    fileSizeBytes: 102400,
    mimeType: 'image/jpeg',
    widthPixels: 1280,
    heightPixels: 720,
    thumbnailType: 'primary',
    qualityRating: 'high',
  }),

  /**
   * Sample Metadata
   */
  sampleMetadata: () => ({
    episodeId: 1,
    extractedText: 'Test transcript',
    tags: ['comedy', 'fashion'],
    categories: ['entertainment'],
    processingDurationSeconds: 120,
  }),

  /**
   * Sample ProcessingQueue job
   */
  sampleJob: () => ({
    episodeId: 1,
    jobType: 'thumbnail_generation',
    status: 'pending',
    jobConfig: { quality: 'high' },
  }),
};

// Global test timeout
jest.setTimeout(15000);

// Suppress console during tests if needed
if (process.env.SUPPRESS_LOGS === 'true') {
  global.console = {
    ...console,
    log: jest.fn(),
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  };
}
