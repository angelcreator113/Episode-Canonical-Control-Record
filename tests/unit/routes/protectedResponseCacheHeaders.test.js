// ============================================================================
// Protected production answers declare `private, no-store` -- on the answer
// that carries the rows AND on the answers that refuse.
//
// WHY THIS FILE EXISTS. Before this, a header set inside a success helper, or
// on a single route, left the refusals bare: an authentication refusal, an
// authorization refusal, a feature gate's 404 and a handler's error all name
// an episode, a book or a job in their path, and one of them could be written
// down by a cache while the answer with the rows in it could not.
//
// WHAT IS BEING PROVED IS ORDERING. The shared middleware has to run before
// the router-level feature gate, before requireAuth, before authorize and
// before the handler -- so each case below drives the router to answer from a
// different one of those, and asserts the header is still there. A test that
// only checked a success answer would pass with the middleware mounted last.
//
// Mocked: models, every service, the queue, S3 and aws-sdk. No database, no
// storage, no signing, no media binary, no provider call. Supertest binds an
// ephemeral loopback listener and speaks real HTTP to it.
// ============================================================================

process.env.AWS_S3_BUCKET = process.env.AWS_S3_BUCKET || 'test-bucket';
process.env.VOICE_STUDIO = 'on';
process.env.EPISODE_EDIT = 'on';

const express = require('express');
const request = require('supertest');

/** Which account the guards should see. Switched per test. */
const mockAuth = { mode: 'admin' };
/** Whether the feature gates are on. Switched per test. */
const mockFootageEnabled = { value: true };

jest.mock('../../../src/middleware/auth', () => ({
  requireAuth: (req, res, next) => {
    if (mockAuth.mode === 'anonymous') {
      return res.status(401).json({ success: false, error: 'Authentication required', code: 'AUTH_REQUIRED' });
    }
    req.user = { id: 'u1', email: 'owner@example.invalid' };
    return next();
  },
  authorize: () => (req, res, next) => {
    if (mockAuth.mode !== 'admin') {
      return res.status(403).json({ success: false, error: 'Forbidden', code: 'AUTH_ROLE_REQUIRED' });
    }
    return next();
  },
}));

const mockQuery = jest.fn(async () => [[]]);
jest.mock('../../../src/models', () => ({
  sequelize: { query: (...a) => mockQuery(...a), transaction: async (fn) => fn('tx') },
}));

jest.mock('../../../src/services/voiceStudioService', () => ({
  studio: jest.fn(async () => ({})),
  summary: jest.fn(async () => ({})),
  playableApprovals: jest.fn(async () => []),
  takes: jest.fn(async () => []),
  approvalHistory: jest.fn(async () => []),
}));
jest.mock('../../../src/services/episodeEditService', () => ({
  EditError: class EditError extends Error {},
  layout: jest.fn(async () => ({})),
  findings: jest.fn(async () => ([])),
  sources: jest.fn(async () => ([])),
  versions: jest.fn(async () => ([])),
  mix: jest.fn(async () => ({})),
}));
jest.mock('../../../src/services/voiceFootageJobs', () => ({
  enabled: () => mockFootageEnabled.value,
  statusForEpisode: jest.fn(async () => ([])),
  onClipUploaded: jest.fn(async () => null),
}));
jest.mock('../../../src/services/rawClipsService', () => ({ playable: jest.fn(async (d) => d) }));
jest.mock('../../../src/services/scriptVoiceClipsService', () => ({ listForEpisode: jest.fn(async () => ([])) }));
jest.mock('../../../src/services/rawClipMedia', () => ({
  TMP_DIR: '/tmp/raw-clips-test',
  signedUrl: jest.fn(async () => 'https://signed.test/x?sig=test'),
}));
jest.mock('../../../src/services/assetBucket', () => ({ NO_BUCKET_MESSAGE: 'no bucket', assetBucket: () => 'test-bucket' }));

// Export: the queue, the database handle, S3 and the SDK are all replaced.
jest.mock('../../../src/queues/videoQueue', () => ({
  // The real module exports isQueueEnabled; the gate in export.js and the
  // guard in videoRenderer.js both call it, so the double must provide it.
  isQueueEnabled: jest.fn(() => true),
  addExportJob: jest.fn(async () => ({ id: 'job-1' })),
  getExportJob: jest.fn(async () => null),
  getQueueStats: jest.fn(async () => ({})),
  cancelExportJob: jest.fn(async () => true),
  videoQueue: { getJobs: jest.fn(async () => []) },
}));
jest.mock('../../../src/config/database', () => ({}));
jest.mock('../../../src/services/S3Service', () => ({ getPreSignedUrl: jest.fn(async () => 'https://signed.test/export?sig=test') }));
jest.mock('aws-sdk', () => ({
  S3: jest.fn(() => ({
    headObject: () => ({ promise: async () => ({ ContentLength: 10 }) }),
    getObject: () => ({ createReadStream: () => { throw new Error('no storage in a unit test'); } }),
  })),
  config: { update: jest.fn() },
}));

const EXPECTED = 'private, no-store';
const EP = '22222222-2222-4222-8222-222222222222';
const BOOK = '44444444-4444-4444-8444-444444444444';
const VERSION = '33333333-3333-4333-8333-333333333333';

/** One app per router, mounted exactly where src/app.js mounts it. */
const mount = (mountPath, routerPath) => {
  const app = express();
  app.use(express.json());
  app.use(mountPath, require(routerPath));
  return app;
};

const APPS = {
  'episode-clips': () => mount('/api/v1/episode-clips', '../../../src/routes/rawClipRoutes'),
  'voice-studio': () => mount('/api/v1/voice-studio', '../../../src/routes/voiceStudioRoutes'),
  'voice-footage': () => mount('/api/v1/voice-footage', '../../../src/routes/voiceFootageRoutes'),
  'script-voice-clips': () => mount('/api/v1/script-voice-clips', '../../../src/routes/scriptVoiceClipRoutes'),
  'episode-edit': () => mount('/api/v1/episodes/:episodeId/edit', '../../../src/routes/episodeEditRoutes'),
  export: () => mount('/api/v1', '../../../src/routes/export'),
  manuscript: () => mount('/api/v1/export', '../../../src/routes/manuscript-export'),
};

/**
 * EVERY protected GET outside the asset catalog -- all 24 of them, reconciled
 * against src/app.js's mounts, plus one query variant of the export stream.
 * The asset catalog's ten are covered by their own existing suites.
 */
const PROTECTED_GETS = [
  ['episode-clips', `/api/v1/episode-clips/${EP}`],
  ['voice-studio', '/api/v1/voice-studio/status'],
  ['voice-studio', `/api/v1/voice-studio/${EP}/studio`],
  ['voice-studio', `/api/v1/voice-studio/${EP}/summary`],
  ['voice-studio', `/api/v1/voice-studio/${EP}/playable`],
  ['voice-studio', `/api/v1/voice-studio/${EP}/approvals/history`],
  ['voice-studio', `/api/v1/voice-studio/${EP}/takes`],
  ['voice-footage', `/api/v1/voice-footage/${EP}/status`],
  ['script-voice-clips', `/api/v1/script-voice-clips/${EP}`],
  ['episode-edit', `/api/v1/episodes/${EP}/edit`],
  ['episode-edit', `/api/v1/episodes/${EP}/edit/layout`],
  ['episode-edit', `/api/v1/episodes/${EP}/edit/mix`],
  ['episode-edit', `/api/v1/episodes/${EP}/edit/findings`],
  ['episode-edit', `/api/v1/episodes/${EP}/edit/sources`],
  ['episode-edit', `/api/v1/episodes/${EP}/edit/versions`],
  ['episode-edit', `/api/v1/episodes/${EP}/edit/versions/${VERSION}`],
  ['episode-edit', `/api/v1/episodes/${EP}/edit/versions/${VERSION}/manifest`],
  ['export', '/api/v1/export/status/job-1'],
  ['export', '/api/v1/exports'],
  ['export', '/api/v1/export/download/job-1'],
  ['export', '/api/v1/export/file/job-1'],
  ['export', '/api/v1/export/file/job-1?preview=true'],
  ['manuscript', `/api/v1/export/book/${BOOK}/meta`],
  ['manuscript', `/api/v1/export/book/${BOOK}/docx`],
  ['manuscript', `/api/v1/export/book/${BOOK}/pdf`],
];

beforeEach(() => {
  mockAuth.mode = 'admin';
  mockFootageEnabled.value = true;
  mockQuery.mockClear();
});

describe('a protected GET declares `private, no-store` whoever answers it', () => {
  test.each(PROTECTED_GETS)('[%s] %s -- when nobody is signed in', async (family, path) => {
    mockAuth.mode = 'anonymous';

    const res = await request(APPS[family]()).get(path);

    expect(res.status).toBe(401);
    expect(res.headers['cache-control']).toBe(EXPECTED);
  });

  // TWO FAMILIES OF EXCEPTION, both measured rather than assumed (D8-2I §2):
  //   manuscript — these reads are the book owner's, never an ADMIN's.
  //   voice-studio/status — `requireAuth` only by construction
  //     (src/routes/voiceStudioRoutes.js: router.get('/status', requireAuth, …)).
  //     It answers one boolean, whether the studio is switched on, and the
  //     ADMIN gate sits on the content routes below it. An earlier version of
  //     this matrix applied the 403 case to it and failed for that reason;
  //     the route was right and the matrix was wrong.
  const NOT_ADMIN_ONLY = new Set(['/api/v1/voice-studio/status']);
  const ADMIN_ONLY_GETS = PROTECTED_GETS
    .filter(([family]) => family !== 'manuscript')
    .filter(([, path]) => !NOT_ADMIN_ONLY.has(path));

  test.each(ADMIN_ONLY_GETS)(
    '[%s] %s -- when the account is not an ADMIN',
    async (family, path) => {
      mockAuth.mode = 'signed-in';

      const res = await request(APPS[family]()).get(path);

      expect(res.status).toBe(403);
      expect(res.headers['cache-control']).toBe(EXPECTED);
    },
  );

  test.each(PROTECTED_GETS)('[%s] %s -- whatever the handler then does', async (family, path) => {
    const res = await request(APPS[family]()).get(path);

    // The handler's own outcome is not what this asserts -- the mocks make
    // several of these fail -- only that the header survived to the answer.
    expect(res.headers['cache-control']).toBe(EXPECTED);
  });
});

describe('the manuscript reads keep their own authorization', () => {
  test('a signed-in non-ADMIN is NOT refused: these are the book owner`s, not an administrator`s', async () => {
    mockAuth.mode = 'signed-in';

    const res = await request(APPS.manuscript()).get(`/api/v1/export/book/${BOOK}/meta`);

    expect(res.status).not.toBe(403);
    expect(res.headers['cache-control']).toBe(EXPECTED);
  });
});

describe('a router-level feature gate answers with the header too', () => {
  test('voice from footage switched off still declares it', async () => {
    mockFootageEnabled.value = false;

    const res = await request(APPS['voice-footage']()).get(`/api/v1/voice-footage/${EP}/status`);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('VOICE_FROM_FOOTAGE_OFF');
    expect(res.headers['cache-control']).toBe(EXPECTED);
  });
});

describe('the export router does not spread its header across /api/v1', () => {
  test('a request that only passes through on its way elsewhere is untouched', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/v1', require('../../../src/routes/export'));
    app.get('/api/v1/shows', (req, res) => res.json({ success: true, data: [] }));

    const res = await request(app).get('/api/v1/shows');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBeUndefined();
  });
});

// ============================================================================
// D8-2E §6 — the router-level application is scoped to reads.
//
// D8-2D authorized protected GET chains. A bare router.use would also have
// changed the response headers of every POST, PUT, PATCH, DELETE and OPTIONS
// under the same mount, which is not what was authorized. noStoreProtectedReads
// narrows it to GET and HEAD -- HEAD included because Express answers a HEAD
// from the GET handler, so the two are one route and must say the same thing.
//
// It is still deliberately broader than the route list in one way, asserted
// here rather than left implicit: a GET that matches no route under the mount
// carries the header too, because its PATH is the part worth not writing down.
// ============================================================================
describe('the router-level middleware covers reads and leaves writes alone', () => {
  const MOUNTS = [
    ['episode-clips', '/api/v1/episode-clips'],
    ['voice-studio', '/api/v1/voice-studio'],
    ['voice-footage', '/api/v1/voice-footage'],
    ['script-voice-clips', '/api/v1/script-voice-clips'],
  ];

  test.each(MOUNTS)('[%s] a HEAD on a protected read declares the header', async (family, base) => {
    const path = family === 'voice-studio' ? `${base}/status` : `${base}/${EP}`;

    const res = await request(APPS[family]()).head(path);

    expect(res.headers['cache-control']).toBe(EXPECTED);
  });

  test.each(MOUNTS)('[%s] a GET that matches no route still declares it', async (family, base) => {
    const res = await request(APPS[family]()).get(`${base}/${EP}/no-such-route`);

    expect(res.headers['cache-control']).toBe(EXPECTED);
  });

  test.each(MOUNTS)('[%s] a POST that matches no route does NOT -- a write contract is untouched', async (family, base) => {
    const res = await request(APPS[family]()).post(`${base}/${EP}/no-such-route`).send({});

    expect(res.headers['cache-control']).toBeUndefined();
  });

  test.each(MOUNTS)('[%s] nor does a PUT, PATCH, DELETE or OPTIONS', async (family, base) => {
    const target = `${base}/${EP}/no-such-route`;
    const agent = APPS[family]();

    for (const method of ['put', 'patch', 'delete', 'options']) {
      // eslint-disable-next-line no-await-in-loop
      const res = await request(agent)[method](target);
      expect(res.headers['cache-control']).toBeUndefined();
    }
  });

  test('[episode-edit] the same, on the mount that carries an id in its path', async () => {
    const base = `/api/v1/episodes/${EP}/edit`;

    const read = await request(APPS['episode-edit']()).get(`${base}/no-such-route`);
    expect(read.headers['cache-control']).toBe(EXPECTED);

    const write = await request(APPS['episode-edit']()).post(`${base}/no-such-route`).send({});
    expect(write.headers['cache-control']).toBeUndefined();
  });

  test('a write that DOES match a route keeps its own response contract', async () => {
    // Driven through the real router: whatever it answers, it is not this
    // middleware's business, and the header must not appear on it.
    mockAuth.mode = 'anonymous';

    const res = await request(APPS['voice-footage']())
      .post(`/api/v1/voice-footage/${EP}/clips/33333333-3333-4333-8333-333333333333/prepare`)
      .send({});

    expect(res.headers['cache-control']).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────────────
// The Voice Studio availability flag keeps its own authorization contract.
//
// PRESERVED, NOT CHANGED (D8-2I §2). This endpoint is authenticated and not
// ADMIN-gated, and that is deliberate: a signed-in account may learn whether
// the studio is switched on. Nothing about the studio's CONTENT is reachable
// through it. No role, permission or collaborator path is introduced here --
// these tests only record the contract that already exists, and prove the
// header reaches every one of its answers.
// ──────────────────────────────────────────────────────────────────────────
describe('GET /api/v1/voice-studio/status keeps its existing contract', () => {
  const STATUS = '/api/v1/voice-studio/status';

  test('nobody signed in: the existing authentication refusal, with the header', async () => {
    mockAuth.mode = 'anonymous';

    const res = await request(APPS['voice-studio']()).get(STATUS);

    expect(res.status).toBe(401);
    expect(res.headers['cache-control']).toBe(EXPECTED);
  });

  test.each([['a signed-in non-ADMIN', 'signed-in'], ['an ADMIN', 'admin']])(
    '%s: the existing successful boolean, with the header',
    async (_who, mode) => {
      mockAuth.mode = mode;

      const res = await request(APPS['voice-studio']()).get(STATUS);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, data: { on: true } });
      expect(res.headers['cache-control']).toBe(EXPECTED);
    },
  );

  test('the answer carries no studio content of any kind', async () => {
    mockAuth.mode = 'signed-in';

    const res = await request(APPS['voice-studio']()).get(STATUS);

    // One boolean, and nothing shaped like production material: no signed URL,
    // no storage reference, no voice identity, no take, no episode.
    expect(Object.keys(res.body).sort()).toEqual(['data', 'success']);
    expect(Object.keys(res.body.data)).toEqual(['on']);
    expect(typeof res.body.data.on).toBe('boolean');

    const serialized = JSON.stringify(res.body);
    ['http', 's3', 'amazonaws', 'X-Amz', 'key', 'bucket', 'voice', 'take', 'episode', 'clip', 'url']
      .forEach((word) => { expect(serialized.toLowerCase()).not.toContain(word.toLowerCase()); });
  });
});
