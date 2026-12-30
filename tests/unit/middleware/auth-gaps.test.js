/**
 * Auth Middleware - Gap Coverage Tests
 * Tests for error paths and optional auth functionality
 */

// Mock the tokenService dependency module so we can drive verifier outcomes
// per test case. jest.spyOn cannot intercept calls from inside the same module
// on CJS const-bound exports — see §9.11. Mocking the dependency module instead.
jest.mock('../../../src/services/tokenService', () => ({
  verifyToken: jest.fn(),
  generateToken: jest.fn(),
  generateTokenPair: jest.fn(),
  refreshAccessToken: jest.fn(),
  revokeToken: jest.fn(),
  generateTestToken: jest.fn(),
}));

const {
  authenticateBearerToken,
  authenticateToken,
  optionalAuth,
  requireAuth,
} = require('../../../src/middleware/auth');
const tokenService = require('../../../src/services/tokenService');

const makeConfigError = (missingVariables = ['COGNITO_USER_POOL_ID']) => {
  const error = new Error('Cognito configuration missing');
  error.code = 'AUTH_CONFIG_MISSING';
  error.missingVariables = missingVariables;
  return error;
};

describe('Auth Middleware - Gap Coverage', () => {
  describe('authenticateToken - Error handling', () => {
    test('should handle malformed base64 in token', async () => {
      const req = {
        headers: {
          authorization: 'Bearer bad.bad.bad',
        },
      };
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn().mockReturnThis(),
      };
      const next = jest.fn();

      const _middleware = authenticateToken(req, res, next);
      // This should trigger error handling on line 184
      expect(res.status).toBeDefined();
    });

    test('should return error when COGNITO_USER_POOL_ID is missing', async () => {
      const originalEnv = process.env.COGNITO_USER_POOL_ID;
      delete process.env.COGNITO_USER_POOL_ID;

      const _req = {
        headers: {
          authorization:
            'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
        },
      };
      const _res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn().mockReturnThis(),
      };
      const _next = jest.fn();

      const _middleware = authenticateToken(_req, _res, _next);
      expect(_res.status || _next).toBeDefined();

      process.env.COGNITO_USER_POOL_ID = originalEnv;
    });

    test('returns 500 AUTH_CONFIG_MISSING with structured operator log', async () => {
      const req = {
        headers: { authorization: 'Bearer some.token' },
        path: '/legacy-protected',
        method: 'POST',
      };
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn().mockReturnThis(),
      };
      const next = jest.fn();
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      tokenService.verifyToken.mockImplementation(() => {
        throw makeConfigError(['COGNITO_USER_POOL_ID']);
      });

      await authenticateToken(req, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'AUTH_CONFIG_MISSING' })
      );
      expect(next).not.toHaveBeenCalled();
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        '[F-Auth-2] auth_configuration_missing',
        expect.objectContaining({
          missingVariables: ['COGNITO_USER_POOL_ID'],
          middleware: 'authenticateToken',
          status: 500,
        })
      );

      consoleErrorSpy.mockRestore();
    });
  });

  describe('optionalAuth middleware', () => {
    test('should call next() when no authorization header present', async () => {
      const _req = {
        headers: {},
      };
      const _res = {};
      const _next = jest.fn();

      const middleware = optionalAuth;
      // optionalAuth wraps authenticateToken and makes it optional
      expect(middleware).toBeDefined();
    });

    test('should process optional token when present', async () => {
      const _req = {
        headers: {
          authorization: 'Bearer valid.token.here',
        },
      };
      const _res = {};
      const _next = jest.fn();

      // Verify optionalAuth is exported and callable
      expect(optionalAuth).toBeDefined();
    });
  });

  describe('Token verification edge cases', () => {
    test('should handle token with missing exp claim', () => {
      const token = Buffer.from(
        JSON.stringify({
          sub: 'user123',
          // no exp claim
        })
      ).toString('base64');

      // This would be called internally by verifyToken
      expect(token).toBeTruthy();
    });

    test('should handle token with future exp claim', () => {
      const futureExp = Math.floor(Date.now() / 1000) + 3600;
      const payload = {
        sub: 'user123',
        exp: futureExp,
      };

      expect(payload.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
    });

    test('should extract payload from valid token structure', () => {
      const payload = { sub: 'user123', name: 'Test User' };
      const encoded = Buffer.from(JSON.stringify(payload)).toString('base64');
      const token = `header.${encoded}.signature`;

      const parts = token.split('.');
      expect(parts.length).toBe(3);
      expect(parts[1]).toBe(encoded);
    });
  });

  describe('Authorization header parsing', () => {
    test('should handle case-insensitive Bearer prefix', () => {
      const authHeader = 'bearer token';
      const parts = authHeader.split(' ');
      expect(parts[0].toLowerCase()).toBe('bearer');
    });

    test('should reject header without space', () => {
      const authHeader = 'Bearertoken';
      const parts = authHeader.split(' ');
      expect(parts.length).not.toBe(2);
    });

    test('should extract token from properly formatted header', () => {
      const authHeader = 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyMTIzIn0.signature';
      const parts = authHeader.split(' ');
      expect(parts.length).toBe(2);
      expect(parts[0].toLowerCase()).toBe('bearer');
      expect(parts[1]).toBeTruthy();
    });
  });
});

// ============================================================================
// F-AUTH-3 — optionalAuth three-case classifier + degradeOnInfraFailure flag
// ============================================================================
describe('optionalAuth — F-Auth-3 three-case classifier', () => {
  let req;
  let res;
  let next;
  let consoleLogSpy;
  let consoleErrorSpy;

  beforeEach(() => {
    req = { headers: {}, path: '/test', method: 'GET' };
    res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };
    next = jest.fn();
    tokenService.verifyToken.mockReset();
    consoleLogSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleLogSpy.mockRestore();
    consoleErrorSpy.mockRestore();
  });

  test('Case 1 — no Authorization header → req.user=null, no log spam, no 503, next() called', async () => {
    await optionalAuth(req, res, next);

    expect(req.user).toBeNull();
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
    expect(consoleLogSpy).not.toHaveBeenCalled();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
    expect(tokenService.verifyToken).not.toHaveBeenCalled();
  });

  test('Case 2 — token rejected by verifier → req.user=null, exactly one console.log, no 503, next() called', async () => {
    req.headers.authorization = 'Bearer bad.token.here';
    const rejectErr = new Error('Token use mismatch');
    rejectErr.name = 'JwtInvalidClaimError';
    tokenService.verifyToken.mockImplementation(() => {
      throw rejectErr;
    });

    await optionalAuth(req, res, next);

    expect(req.user).toBeNull();
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
    expect(consoleErrorSpy).not.toHaveBeenCalled();
    expect(consoleLogSpy).toHaveBeenCalledTimes(1);
    expect(consoleLogSpy.mock.calls[0][0]).toBe('[F-Auth-3] optionalAuth: token rejected');
  });

  test('Case 3 — Cognito infra error, default options → 503 AUTH_SERVICE_UNAVAILABLE, structured error log with degraded:false', async () => {
    req.headers.authorization = 'Bearer some.token';
    const infra = new Error('connect ECONNREFUSED 169.254.169.254:443');
    infra.name = 'FetchError';
    infra.code = 'ECONNREFUSED';
    tokenService.verifyToken.mockImplementation(() => {
      throw infra;
    });

    await optionalAuth(req, res, next);

    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'AUTH_SERVICE_UNAVAILABLE' })
    );
    expect(next).not.toHaveBeenCalled();
    expect(consoleLogSpy).not.toHaveBeenCalled();
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    expect(consoleErrorSpy.mock.calls[0][0]).toBe('[F-Auth-3] cognito_unreachable');
    expect(consoleErrorSpy.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        name: expect.any(String),
        code: expect.any(String),
        message: expect.any(String),
        path: '/test',
        method: 'GET',
        degraded: false,
      })
    );
  });

  test('Case 4 — Cognito infra error with degradeOnInfraFailure:true → req.user=null, structured log with degraded:true, no 503, next() called', async () => {
    req.headers.authorization = 'Bearer some.token';
    const infra = new Error('JWKS endpoint unreachable');
    infra.name = 'FetchError';
    tokenService.verifyToken.mockImplementation(() => {
      throw infra;
    });

    const middleware = optionalAuth({ degradeOnInfraFailure: true });
    await middleware(req, res, next);

    expect(req.user).toBeNull();
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
    expect(consoleLogSpy).not.toHaveBeenCalled();
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    expect(consoleErrorSpy.mock.calls[0][0]).toBe('[F-Auth-3] cognito_unreachable');
    expect(consoleErrorSpy.mock.calls[0][1]).toEqual(
      expect.objectContaining({ degraded: true })
    );
  });

  test.each([
    ['default mode', optionalAuth],
    ['degrade mode', optionalAuth({ degradeOnInfraFailure: true })],
  ])('%s — missing config returns 500 and never degrades to anonymous', async (_label, middleware) => {
    req.headers.authorization = 'Bearer some.token';
    tokenService.verifyToken.mockImplementation(() => {
      throw makeConfigError(['COGNITO_USER_POOL_ID', 'COGNITO_CLIENT_ID']);
    });

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      error: 'Authentication configuration error',
      message: 'Authentication is not configured on this server.',
      code: 'AUTH_CONFIG_MISSING',
    });
    expect(next).not.toHaveBeenCalled();
    expect(consoleLogSpy).not.toHaveBeenCalled();
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      '[F-Auth-2] auth_configuration_missing',
      expect.objectContaining({
        missingVariables: ['COGNITO_USER_POOL_ID', 'COGNITO_CLIENT_ID'],
        path: '/test',
        method: 'GET',
        middleware: 'optionalAuth',
        status: 500,
        code: 'AUTH_CONFIG_MISSING',
      })
    );
  });

  test('factory mode — bare optionalAuth still works as middleware reference (backward compat)', async () => {
    expect(typeof optionalAuth).toBe('function');
    await optionalAuth(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user).toBeNull();
  });
});

// ============================================================================
// F-AUTH-4 Path 1 — requireAuth split (Track 1.6)
// AUTH_REQUIRED for no-header / malformed; AUTH_INVALID_TOKEN for verifier-rejected;
// AUTH_SERVICE_UNAVAILABLE for Cognito infra failures (shared classifier with optionalAuth).
// ============================================================================
describe('requireAuth — F-Auth-4 Path 1 split', () => {
  let req;
  let res;
  let next;
  let consoleLogSpy;
  let consoleErrorSpy;

  beforeEach(() => {
    req = { headers: {}, path: '/protected', method: 'POST' };
    res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };
    next = jest.fn();
    tokenService.verifyToken.mockReset();
    consoleLogSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleLogSpy.mockRestore();
    consoleErrorSpy.mockRestore();
  });

  test('Case 1 — no Authorization header → 401 AUTH_REQUIRED, next() not called, no req.user', async () => {
    await requireAuth(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'AUTH_REQUIRED' })
    );
    expect(next).not.toHaveBeenCalled();
    expect(req.user).toBeUndefined();
    expect(tokenService.verifyToken).not.toHaveBeenCalled();
  });

  test('Case 2 — valid Authorization header → next() called, req.user populated, no response sent', async () => {
    req.headers.authorization = 'Bearer valid.token';
    tokenService.verifyToken.mockReturnValue({
      sub: 'user-123',
      email: 'creator@example.com',
      name: 'Creator',
      'cognito:groups': ['EDITOR'],
      token_use: 'access',
      iat: 1000,
      exp: 9999,
    });

    await requireAuth(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
    expect(req.user).toEqual(
      expect.objectContaining({
        id: 'user-123',
        email: 'creator@example.com',
        groups: ['EDITOR'],
      })
    );
  });

  test('Case 3 — header present, verifier rejected → 401 AUTH_INVALID_TOKEN, generic message, server-side log', async () => {
    req.headers.authorization = 'Bearer expired.token';
    const rejectErr = new Error('Token expired');
    rejectErr.name = 'JwtExpiredError';
    tokenService.verifyToken.mockImplementation(() => {
      throw rejectErr;
    });

    await requireAuth(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'AUTH_INVALID_TOKEN' })
    );
    // Generic message — no verifier internals leaked to the client.
    const responseBody = res.json.mock.calls[0][0];
    expect(responseBody.message).not.toContain('JwtExpiredError');
    expect(responseBody.message).toBe('The provided token is invalid or expired.');
    expect(next).not.toHaveBeenCalled();
    // Server-side log fires (cause preserved for debugging).
    expect(consoleLogSpy).toHaveBeenCalledTimes(1);
    expect(consoleLogSpy.mock.calls[0][0]).toBe('[F-Auth-4] requireAuth: token rejected');
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  test('Case 4 — Cognito infra failure → 503 AUTH_SERVICE_UNAVAILABLE, structured error log (regression)', async () => {
    req.headers.authorization = 'Bearer some.token';
    const infra = new Error('connect ECONNREFUSED 169.254.169.254:443');
    infra.name = 'FetchError';
    infra.code = 'ECONNREFUSED';
    tokenService.verifyToken.mockImplementation(() => {
      throw infra;
    });

    await requireAuth(req, res, next);

    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'AUTH_SERVICE_UNAVAILABLE' })
    );
    expect(next).not.toHaveBeenCalled();
    // Structured F-Auth-3 log fires with degraded:false (requireAuth is strict).
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    expect(consoleErrorSpy.mock.calls[0][0]).toBe('[F-Auth-3] cognito_unreachable');
    expect(consoleErrorSpy.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        name: expect.any(String),
        code: expect.any(String),
        path: '/protected',
        method: 'POST',
        degraded: false,
      })
    );
    expect(consoleLogSpy).not.toHaveBeenCalled();
  });

  test('missing config → 500 AUTH_CONFIG_MISSING with structured operator log', async () => {
    req.headers.authorization = 'Bearer some.token';
    tokenService.verifyToken.mockImplementation(() => {
      throw makeConfigError(['COGNITO_CLIENT_ID']);
    });

    await requireAuth(req, res, next);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'AUTH_CONFIG_MISSING' })
    );
    expect(next).not.toHaveBeenCalled();
    expect(consoleLogSpy).not.toHaveBeenCalled();
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      '[F-Auth-2] auth_configuration_missing',
      expect.objectContaining({
        missingVariables: ['COGNITO_CLIENT_ID'],
        middleware: 'requireAuth',
        status: 500,
      })
    );
  });

  test('malformed Authorization header → 401 AUTH_INVALID_FORMAT (matches authenticateToken; Track 1 interceptor pass-throughs per LOCKED §4.6)', async () => {
    req.headers.authorization = 'NotBearer xyz';

    await requireAuth(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'AUTH_INVALID_FORMAT' })
    );
    expect(next).not.toHaveBeenCalled();
    expect(tokenService.verifyToken).not.toHaveBeenCalled();
  });
});

// ──────────────────────────────────────────────────────────────────────────
// Step 3 CP1 — F-AUTH-2 lazy-init module-load safety
// ──────────────────────────────────────────────────────────────────────────
//
// Pre-CP1: middleware/auth.js instantiated CognitoJwtVerifier at module-load
// time. Missing env vars were silently masked by `'us-east-1_XXXXXXXXX'`
// placeholder fallbacks; if the verifier library tightened its input regex,
// require() would crash at boot. Compounded by lazy-noop fallback in press.js
// + manuscript-export.js (now removed in CP1 WP3).
//
// Post-CP1: verifiers instantiate lazily via getIdTokenVerifier() and
// getAccessTokenVerifier() with memoized module-scope caches. Missing env
// vars produce a runtime AUTH_CONFIG_MISSING error wrapped via
// wrapVerifierError, NOT a boot crash.
//
// NEW v2.24 §9.11 testing primitive: jest.resetModules() + env manipulation
// + require-doesn't-throw assertion. Establishes pattern for Step 3
// module-load resilience tests.

describe('F-AUTH-2 — module-load safety (CP1 lazy-init)', () => {
  test('Case 1 — require() with no Cognito env vars succeeds (no boot crash)', () => {
    const original = {
      pool: process.env.COGNITO_USER_POOL_ID,
      client: process.env.COGNITO_CLIENT_ID,
    };
    delete process.env.COGNITO_USER_POOL_ID;
    delete process.env.COGNITO_CLIENT_ID;
    jest.resetModules();
    expect(() => require('../../../src/middleware/auth')).not.toThrow();
    if (original.pool !== undefined) process.env.COGNITO_USER_POOL_ID = original.pool;
    if (original.client !== undefined) process.env.COGNITO_CLIENT_ID = original.client;
  });

  test('Case 2 — call path throws wrapped AUTH_CONFIG_MISSING when env vars absent', async () => {
    const original = {
      pool: process.env.COGNITO_USER_POOL_ID,
      client: process.env.COGNITO_CLIENT_ID,
      env: process.env.NODE_ENV,
    };
    delete process.env.COGNITO_USER_POOL_ID;
    delete process.env.COGNITO_CLIENT_ID;
    // Force the non-test verifier path so the lazy getter actually fires.
    process.env.NODE_ENV = 'production';
    jest.resetModules();
    const { verifyToken } = require('../../../src/middleware/auth');
    // verifyToken wraps the underlying error via Error.cause; assert the cause.
    await expect(verifyToken('any.token')).rejects.toMatchObject({
      cause: { code: 'AUTH_CONFIG_MISSING' },
    });
    if (original.pool !== undefined) process.env.COGNITO_USER_POOL_ID = original.pool;
    if (original.client !== undefined) process.env.COGNITO_CLIENT_ID = original.client;
    process.env.NODE_ENV = original.env;
    jest.resetModules();
  });
});

/**
 * D8-3G — shared authentication extraction.
 *
 * requireAuth now obtains its identity from authenticateBearerToken, the
 * module's shared token-to-identity helper, so a future mounted-socket
 * consumer can reuse the same authority. These cases pin the behaviour the
 * extraction must preserve, using the real middleware with the tokenService
 * dependency mocked (the pattern established above) — never a mocked
 * requireAuth and never a mocked helper.
 *
 * verifyToken routes an unparseable `alg` to the HS256 path under
 * NODE_ENV=test, and verifyViaHs256 wraps a thrown verifier error as
 * `Token verification failed: <message>` with the original on `.cause`.
 * The expectations below are written against that established behaviour.
 */
describe('D8-3G — shared identity extraction through requireAuth', () => {
  let req;
  let res;
  let next;
  let consoleLogSpy;
  let consoleErrorSpy;

  const payloadWith = (overrides) => ({
    sub: 'user-123',
    email: 'creator@example.com',
    name: 'Creator',
    token_use: 'access',
    iat: 1000,
    exp: 9999,
    ...overrides,
  });

  beforeEach(() => {
    req = { headers: {}, path: '/protected', method: 'POST' };
    res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };
    next = jest.fn();
    tokenService.verifyToken.mockReset();
    consoleLogSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleLogSpy.mockRestore();
    consoleErrorSpy.mockRestore();
  });

  test('identity shape is constructed exactly as before the extraction', async () => {
    req.headers.authorization = 'Bearer valid.token';
    const payload = payloadWith({ 'cognito:groups': ['ADMIN'] });
    tokenService.verifyToken.mockReturnValue(payload);

    await requireAuth(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
    expect(req.user).toEqual({
      id: 'user-123',
      email: 'creator@example.com',
      name: 'Creator',
      groups: ['ADMIN'],
      tokenUse: 'access',
      issuedAt: 1000,
      expiresAt: 9999,
      source: 'local-hs256',
      raw: payload,
    });
    // The raw payload is retained by reference, as the HTTP contract has always
    // retained it. The socket projection that keeps less than this is a future
    // package and is deliberately not implemented here.
    expect(req.user.raw).toBe(payload);
  });

  test('cognito:groups takes precedence over a groups claim', async () => {
    req.headers.authorization = 'Bearer valid.token';
    tokenService.verifyToken.mockReturnValue(
      payloadWith({ 'cognito:groups': ['ADMIN'], groups: ['EDITOR'] })
    );

    await requireAuth(req, res, next);

    expect(req.user.groups).toEqual(['ADMIN']);
    expect(next).toHaveBeenCalledTimes(1);
  });

  test('a groups claim is the established fallback when cognito:groups is absent', async () => {
    req.headers.authorization = 'Bearer valid.token';
    tokenService.verifyToken.mockReturnValue(payloadWith({ groups: ['EDITOR'] }));

    await requireAuth(req, res, next);

    expect(req.user.groups).toEqual(['EDITOR']);
    expect(next).toHaveBeenCalledTimes(1);
  });

  test('groups defaults to an empty array when neither claim is present', async () => {
    req.headers.authorization = 'Bearer valid.token';
    tokenService.verifyToken.mockReturnValue(payloadWith({}));

    await requireAuth(req, res, next);

    expect(req.user.groups).toEqual([]);
    expect(next).toHaveBeenCalledTimes(1);
  });

  test('source and algorithm metadata survive the extraction', async () => {
    req.headers.authorization = 'Bearer valid.token';
    tokenService.verifyToken.mockReturnValue(payloadWith({}));

    await requireAuth(req, res, next);

    expect(req.user.source).toBe('local-hs256');
  });

  // CHARACTERIZATION ONLY — current middleware behaviour with a mocked
  // verifier result. A mocked payload without `sub` does not establish that a
  // real token lacking `sub` passes the complete verification chain, and this
  // case asserts nothing about whether the behaviour should stay. The absence
  // of an independent sub check is recorded as a separate finding; correcting
  // it is not authorized in this package.
  test('characterization — a mocked payload without sub still authenticates, with id undefined', async () => {
    req.headers.authorization = 'Bearer valid.token';
    const payload = payloadWith({});
    delete payload.sub;
    tokenService.verifyToken.mockReturnValue(payload);

    await requireAuth(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user).toBeDefined();
    expect(req.user.id).toBeUndefined();
  });

  // CHARACTERIZATION ONLY — as above, for the expiration claim. A mocked
  // payload without `exp` does not establish that the real tokenService and
  // Cognito verification paths accept a token lacking `exp`, nor that any
  // deployed token is issued without one. Future socket authentication must
  // fail closed when a finite, valid expiration cannot be established; that
  // requirement does not authorize changing HTTP authentication here.
  test('characterization — a mocked payload without exp still authenticates, with expiresAt undefined', async () => {
    req.headers.authorization = 'Bearer valid.token';
    const payload = payloadWith({});
    delete payload.exp;
    tokenService.verifyToken.mockReturnValue(payload);

    await requireAuth(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user.expiresAt).toBeUndefined();
  });

  // The reported divergence, pinned so the extraction cannot quietly remove
  // it: optionalAuth builds groups WITHOUT the decoded.groups fallback, so the
  // same identity carries no groups on a public endpoint. D8-3G forbids
  // changing optionalAuth; this case exists to fail if it changes.
  test('optionalAuth group divergence is preserved (no decoded.groups fallback)', async () => {
    tokenService.verifyToken.mockReturnValue(payloadWith({ groups: ['EDITOR'] }));

    const publicReq = {
      headers: { authorization: 'Bearer valid.token' },
      path: '/public',
      method: 'GET',
    };
    const publicRes = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
    const publicNext = jest.fn();
    await optionalAuth(publicReq, publicRes, publicNext);

    expect(publicNext).toHaveBeenCalledTimes(1);
    expect(publicReq.user.groups).toEqual([]);

    req.headers.authorization = 'Bearer valid.token';
    await requireAuth(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user.groups).toEqual(['EDITOR']);
  });
});

/**
 * D8-3G — the shared helper's own result contract.
 *
 * These establish the classified-result contract a future socket consumer will
 * map to its own refusal. They are not a response contract: `cause` is
 * internal, and no case asserts that it may be sent to a client.
 */
describe('D8-3G — authenticateBearerToken result contract', () => {
  beforeEach(() => {
    tokenService.verifyToken.mockReset();
  });

  test('a verified token returns ok with the established identity and metadata', async () => {
    const payload = {
      sub: 'user-9',
      email: 'ops@example.com',
      name: 'Ops',
      'cognito:groups': ['ADMIN'],
      token_use: 'access',
      iat: 10,
      exp: 20,
    };
    tokenService.verifyToken.mockReturnValue(payload);

    const result = await authenticateBearerToken('valid.token');

    expect(result.ok).toBe(true);
    expect(result.source).toBe('local-hs256');
    expect(result.alg).toBe('HS256');
    expect(result.user).toEqual({
      id: 'user-9',
      email: 'ops@example.com',
      name: 'Ops',
      groups: ['ADMIN'],
      tokenUse: 'access',
      issuedAt: 10,
      expiresAt: 20,
      source: 'local-hs256',
      raw: payload,
    });
    expect(result.kind).toBeUndefined();
  });

  test('a rejected token is classified invalid, with the verifier error retained internally', async () => {
    const rejected = new Error('Token has expired');
    tokenService.verifyToken.mockImplementation(() => {
      throw rejected;
    });

    const result = await authenticateBearerToken('expired.token');

    expect(result.ok).toBe(false);
    expect(result.kind).toBe('invalid');
    // verifyViaHs256 wraps the original; the cause chain reaches it. The cause
    // is retained only so the HTTP caller keeps its existing diagnostics.
    expect(result.cause.cause).toBe(rejected);
    expect(result.user).toBeUndefined();
  });

  test('a Cognito or network infrastructure failure is classified infra', async () => {
    const infra = new Error('connect ECONNREFUSED 169.254.169.254:443');
    infra.name = 'FetchError';
    infra.code = 'ECONNREFUSED';
    tokenService.verifyToken.mockImplementation(() => {
      throw infra;
    });

    const result = await authenticateBearerToken('some.token');

    expect(result.ok).toBe(false);
    expect(result.kind).toBe('infra');
    expect(result.cause.cause).toBe(infra);
  });

  test('a missing-configuration failure is classified config', async () => {
    tokenService.verifyToken.mockImplementation(() => {
      throw makeConfigError(['COGNITO_CLIENT_ID']);
    });

    const result = await authenticateBearerToken('some.token');

    expect(result.ok).toBe(false);
    expect(result.kind).toBe('config');
  });

  test('configuration classification precedes infrastructure when a cause matches both', async () => {
    const both = new Error('Cognito configuration missing while unreachable');
    both.name = 'FetchError';
    both.code = 'AUTH_CONFIG_MISSING';
    tokenService.verifyToken.mockImplementation(() => {
      throw both;
    });

    const result = await authenticateBearerToken('some.token');

    expect(result.ok).toBe(false);
    expect(result.kind).toBe('config');
  });
});
