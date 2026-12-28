/**
 * Production system audit (2026-10-26, §A9): the export route queued
 * `platform` as a key and the timeline as `timelineData`; the worker read
 * `platform.width/height` and `timeline`. These tests take the job exactly
 * as the route queues it and run it through the worker's own processor,
 * with the canvas, FFmpeg, S3 and sockets faked.
 *
 * They show the chosen size and the timeline reach the worker. They do not
 * show export parity: the worker still draws one still per scene, with no
 * audio, and the Timeline editor's keyframes (no sceneId/elementId) still
 * draw as no transform (last test).
 */
const os = require('os');
const path = require('path');
const fsSync = require('fs');
const express = require('express');
const request = require('supertest');

// D8-9C -- capture PRESENCE as well as value, so absence is restored as absence
// rather than as the string "undefined". Jest ordinarily gives each test file its
// own module registry, and cross-file leakage has NOT been demonstrated here;
// explicit restoration is required regardless, because this file mutates shared
// process state that outlives its registry.
const SAVED_ENV = {};
for (const key of ['EXPORT_TEMP_DIR', 'S3_PROCESSED_VIDEOS_BUCKET', 'S3_PRIMARY_BUCKET']) {
  SAVED_ENV[key] = Object.prototype.hasOwnProperty.call(process.env, key)
    ? { present: true, value: process.env[key] }
    : { present: false };
}

// D8-9F -- the root is created BY THIS EXECUTION and held by path, so teardown
// never depends on the environment variable still carrying it, and never touches
// anything this execution did not create. Nothing outside TEMP_ROOT is removed.
const TEMP_ROOT = fsSync.mkdtempSync(path.join(os.tmpdir(), 'export-args-'));
process.env.EXPORT_TEMP_DIR = TEMP_ROOT;

const listWorkspaces = () => (fsSync.existsSync(TEMP_ROOT) ? fsSync.readdirSync(TEMP_ROOT) : []);
// Empties the OWNED root between tests, leaving the root itself in place. A test
// that deliberately defeats the worker's cleanup (below) therefore cannot carry a
// workspace into the next test, and no test depends on the order it runs in.
const clearWorkspaces = () => {
  for (const entry of listWorkspaces()) {
    fsSync.rmSync(path.join(TEMP_ROOT, entry), { recursive: true, force: true });
  }
};
// D8-9A: the worker no longer carries an implicit development-bucket fallback,
// so the export bucket must be configured for the processor to run at all.
process.env.S3_PROCESSED_VIDEOS_BUCKET = 'prime-exports-fixture';
// The FALLBACK variable is cleared, so the cases that remove the selected value
// really do reach "no configuration" instead of silently selecting a value some
// other suite left behind. Its original presence is restored below.
delete process.env.S3_PRIMARY_BUCKET;

afterAll(() => {
  // D8-9F -- the owned root goes before the variable is restored, so the path is
  // still known here. This replaces the teardown that used to sit inside the
  // first describe, where it removed the root while later describes still needed
  // it and left them depending on the worker recreating it.
  fsSync.rmSync(TEMP_ROOT, { recursive: true, force: true });
  // No value is printed: presence is restored, and a restored value is assigned
  // without being logged or asserted on.
  for (const [key, saved] of Object.entries(SAVED_ENV)) {
    if (saved.present) process.env[key] = saved.value;
    else delete process.env[key];
  }
});

// --- the route's collaborators ---------------------------------------------
const mockAddExportJob = jest.fn(async () => ({ id: 'job-1' }));
const mockProcess = jest.fn();
jest.mock('../../../src/queues/videoQueue', () => ({
  // The real module exports isQueueEnabled; the gate in export.js and the
  // guard in videoRenderer.js both call it, so the double must provide it.
  isQueueEnabled: jest.fn(() => true),
  addExportJob: (...a) => mockAddExportJob(...a),
  getExportJob: jest.fn(),
  getQueueStats: jest.fn(),
  cancelExportJob: jest.fn(),
  videoQueue: { process: (...a) => mockProcess(...a) },
}));
const mockQuery = jest.fn();
jest.mock('../../../src/models', () => ({ sequelize: { query: (...a) => mockQuery(...a) } }));
jest.mock('../../../src/config/database', () => ({}));
jest.mock('../../../src/services/S3Service', () => ({}));
jest.mock('../../../src/services/beatScenesService', () => ({ syncBeatScenesQuietly: jest.fn(async () => {}) }));

// --- the worker's collaborators --------------------------------------------
const mockCanvases = [];
const mockAlphas = [];
jest.mock('canvas', () => ({
  createCanvas: (width, height) => {
    mockCanvases.push({ width, height });
    const ctx = new Proxy({}, {
      get: (target, prop) => {
        if (prop in target) return target[prop];
        if (prop === 'createLinearGradient') return () => ({ addColorStop: () => {} });
        return () => {};
      },
      set: (target, prop, value) => {
        if (prop === 'globalAlpha') mockAlphas.push(value);
        target[prop] = value;
        return true;
      },
    });
    return { getContext: () => ctx, toBuffer: () => Buffer.from('png') };
  },
  loadImage: async (file) => {
    const name = String(file).split(/[\\/]/).pop();
    mockLoadImage.seen.push(name);
    if (mockLoadImage.basename !== null && name === mockLoadImage.basename) {
      mockLoadImage.delivered.push({ name, message: mockLoadImage.message });
      throw new Error(mockLoadImage.message);
    }
    return { width: 100, height: 100 };
  },
}));
const mockFfmpegOptions = [];
const mockFfmpegOutputs = [];
// D8-11B -- opt-in failure injection for the FFmpeg double. Inert unless a case
// sets `active`, so every pre-existing case keeps its previous behaviour.
const mockFfmpegFailure = { active: false, message: '', path: '' };
// D8-11D's drawing injections used jest.spyOn(canvas, 'loadImage'), which could
// never reach the worker: videoRenderer.js destructures loadImage at module
// load, so it holds the function VALUE and never re-reads the module property.
// D8-11E A proved that at runtime -- both positive controls failed. The double's
// loadImage is a plain arrow function, not a jest.fn, so it is not configurable
// through its own identity either. This records observations and failure
// intent in state the double itself consults, which is the reference the worker
// actually calls. Inert while `basename` is null, so every other case is
// unaffected. Exact basename matching, not substring.
const mockLoadImage = { basename: null, message: '', seen: [], delivered: [] };
jest.mock('fluent-ffmpeg', () => () => {
  const handlers = {};
  const command = {
    input: () => command,
    inputOptions: () => command,
    outputOptions: (opts) => { mockFfmpegOptions.push(opts); return command; },
    on: (event, fn) => { handlers[event] = fn; return command; },
    // D8-9C records the real output path, so a test can see which workspace an
    // invocation actually rendered into.
    save: (out) => {
      mockFfmpegOutputs.push(out);
      require('fs').writeFileSync(out, 'mp4');
      if (mockFfmpegFailure.active) {
        const err = new Error(mockFfmpegFailure.message);
        err.path = mockFfmpegFailure.path;
        setImmediate(() => handlers.error && handlers.error(err));
        return;
      }
      setImmediate(() => handlers.end && handlers.end());
    },
  };
  return command;
});
jest.mock('axios', () => ({ get: async () => ({ data: Buffer.from('img') }) }));
const mockUpload = jest.fn((params) => ({
  promise: async () => ({
    Location: `https://${params.Bucket}.s3.amazonaws.com/${params.Key}`,
  }),
}));
jest.mock('../../../src/config/aws', () => ({
  s3: { upload: (...a) => mockUpload(...a) },
}));
jest.mock('../../../src/sockets', () => ({
  emitExportProgress: jest.fn(), emitExportComplete: jest.fn(), emitExportFailed: jest.fn(),
}));

const exportRoutes = require('../../../src/routes/export');
require('../../../src/workers/videoRenderer');
const processor = mockProcess.mock.calls[0][2];

const SCENE = {
  id: 'scene-1', title: 'Arrival', scene_number: 1, duration_seconds: 4,
  background_url: 'https://s3.example/bg.png',
  characters: [{ id: 'lala', imageUrl: 'https://s3.example/lala.png', position: { x: '50%', y: '50%' } }],
  ui_elements: [],
};

// D8-9C -- a UUID episode. The shared authorization contract requires one
// (step 6, EPISODE_UUID), and since this round the worker screens its own
// prospective completion record through that same contract, so the previous
// synthetic 'ep-1' could no longer stand in for a real episode identifier.
const EPISODE = '2f9a7c1d-4b6e-4a28-9f03-5c7d1e8b4a62';

function answerRouteQueries(timelineRow) {
  mockQuery.mockImplementation(async (sql) => {
    if (/FROM episodes/.test(sql)) return [[{ id: EPISODE, title: 'Episode 1', episode_number: 1, show_id: 'show-1' }]];
    if (/FROM scenes/.test(sql)) return [[SCENE]];
    if (/FROM timeline_data/.test(sql)) return [[timelineRow]];
    return [[]];
  });
}

async function queueThroughRoute(body) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1', exportRoutes);
  // Export is admin only in every environment since SEC-6 (2026-10-29).
  const admin = require('../../../src/services/tokenService').generateTokenPair({ id: 'export-admin', email: 'admin@example.invalid', name: 'export', groups: ['ADMIN'], role: 'ADMIN' }).accessToken;
  const res = await request(app).post(`/api/v1/episodes/${EPISODE}/export`).set('Authorization', `Bearer ${admin}`).send(body);
  expect(res.status).toBeLessThan(300);
  return mockAddExportJob.mock.calls.at(-1)[0];
}

const fakeJob = (data) => ({ id: 'job-1', data, opts: {}, attemptsMade: 0, progress: () => {} });

// D8-13B -- the protected rejection the worker now hands Bull, in place of the
// original thrown value. Written out rather than imported: the worker does not
// export its construction, and a suite that imported the production constant
// could not fail when that constant changed.
const PROTECTED_MESSAGE = (code) => `The export encountered a processing error. (${code})`;
const PROTECTED_STACK = 'Error: The export encountered a processing error.';

/**
 * Inspect the PROTECTED rejection, never the original.
 *
 * Only the protected value's own properties are read here, so a hostile getter
 * on the original is not invoked to prove its own absence. `code` is asserted
 * explicitly, and `message`/`stack` are compared whole rather than searched, so
 * a leaked value, a wrong sentence or an `undefined` all fail.
 */
const expectProtectedShape = (rejection) => {
  expect(rejection).toBeInstanceOf(Error);
  expect(typeof rejection.code).toBe('string');
  expect(rejection.code).not.toBe('');
  // Self-consistent rather than code-guessing, for a case whose classification
  // is not the point: the sentence is the fixed one, qualified by whatever the
  // guarded reader validated.
  expect(rejection.message).toBe(PROTECTED_MESSAGE(rejection.code));
  expect(rejection.stack).toBe(PROTECTED_STACK);
  // Nothing of the original survives: Error's own names are exactly these three
  // plus the code this round adds. `message` and `stack` are NON-ENUMERABLE, so
  // getOwnPropertyNames is used rather than Object.keys or JSON serialization.
  expect(new Set(Object.getOwnPropertyNames(rejection)))
    .toEqual(new Set(['stack', 'message', 'code']));
  expect('cause' in rejection).toBe(false);
  return rejection;
};

/** The same, with the exact classification pinned. */
const expectProtected = (rejection, code) => {
  expectProtectedShape(rejection);
  expect(rejection.code).toBe(code);
  expect(rejection.message).toBe(PROTECTED_MESSAGE(code));
  return rejection;
};

/** The rejection itself, so it can be inspected without a matcher reading it. */
const rejectionOf = async (promise) => {
  let caught;
  let settled = false;
  try {
    await promise;
    settled = true;
  } catch (thrown) {
    caught = thrown;
  }
  // POSITIVE CONTROL -- a resolved promise must never read as a protected failure.
  expect(settled).toBe(false);
  return caught;
};

describe('export route → video worker arguments', () => {
  beforeEach(() => {
    mockAddExportJob.mockClear();
    mockCanvases.length = 0;
    mockAlphas.length = 0;
    mockFfmpegOptions.length = 0;
    mockFfmpegOutputs.length = 0;
    mockUpload.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    // D8-9F -- a known baseline, asserted rather than assumed: contamination from
    // an earlier test surfaces here instead of being absorbed silently.
    expect(listWorkspaces()).toHaveLength(0);
  });
  afterEach(() => {
    // Mocks first: a test may have replaced fs.promises.rm, and the cleanup below
    // must run against the real one.
    jest.restoreAllMocks();
    clearWorkspaces();
  });

  test('the route still queues a platform key, a resolution and timelineData', async () => {
    answerRouteQueries({ keyframes: [] });
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });
    expect(data.platform).toBe('youtube');
    expect(data.resolution).toBe('1280x720');
    expect(data.timelineData).toEqual({ keyframes: [] });
  });

  test('the chosen size reaches the frames and the FFmpeg output', async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });
    const result = await processor(fakeJob(data));

    expect(mockCanvases).toEqual([{ width: 1280, height: 720 }]);
    expect(mockFfmpegOptions[0]).toEqual(expect.arrayContaining(['-s', '1280x720']));
    expect(result.platform).toBe('youtube');
  });

  test('a size the encoder would refuse reaches FFmpeg made even (twitter, quality not a preset)', async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'twitter', quality: 'web', format: 'mp4' });
    expect(data.resolution).toBe('1200x675');
    await processor(fakeJob(data));

    expect(mockCanvases).toEqual([{ width: 1200, height: 674 }]);
    expect(mockFfmpegOptions[0]).toEqual(expect.arrayContaining(['-s', '1200x674']));
  });

  test('the timeline reaches the renderer: a worker-shaped keyframe changes the drawing', async () => {
    answerRouteQueries({ keyframes: [{ sceneId: 'scene-1', elementId: 'lala', time: 0, opacity: 0.4 }] });
    const data = await queueThroughRoute({ platform: 'youtube', quality: '1080p', format: 'mp4' });
    await processor(fakeJob(data));

    expect(mockAlphas).toContain(0.4);
  });

  test('not parity: the Timeline editor\'s keyframes still draw as no transform', async () => {
    // TimelineEditor saves { id, time, properties: {...} } with no sceneId/elementId.
    answerRouteQueries({ keyframes: [{ id: 'k1', time: 0, properties: { opacity: 0.4 } }] });
    const data = await queueThroughRoute({ platform: 'youtube', quality: '1080p', format: 'mp4' });
    await processor(fakeJob(data));

    expect(mockAlphas).not.toContain(0.4);
    expect(mockAlphas).toContain(1);
  });
});

describe('D8-9A export instance binding at the producer', () => {
  const INSTANCE = '7f1c2b4e-9d3a-4c15-8e6f-0a1b2c3d4e5f';
  const OTHER_INSTANCE = '3b2a1c0d-5e6f-4a7b-9c8d-0e1f2a3b4c5d';
  const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const BUCKET = 'prime-exports-fixture';

  const bound = (data, over = {}) => ({ ...data, bindingVersion: 1, exportInstanceId: INSTANCE, ...over });
  const uploadedKeys = () => mockUpload.mock.calls.map((c) => c[0].Key);
  // D8-9C -- a workspace is no longer named after the job, so there is no
  // predictable path to look for. What an early refusal must leave behind is
  // NOTHING, so the temporary root itself is listed instead.
  const workspaces = () => listWorkspaces();

  const expectNoExpensiveWork = () => {
    expect(mockCanvases).toHaveLength(0);
    expect(mockFfmpegOptions).toHaveLength(0);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(workspaces()).toHaveLength(0);
  };

  beforeEach(() => {
    mockAddExportJob.mockClear();
    mockCanvases.length = 0;
    mockAlphas.length = 0;
    mockFfmpegOptions.length = 0;
    mockFfmpegOutputs.length = 0;
    mockUpload.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(listWorkspaces()).toHaveLength(0);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    clearWorkspaces();
  });

  // --- legacy compatibility ------------------------------------------------

  test('a requirement-free job still writes the existing legacy key', async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });
    const result = await processor(fakeJob(data));

    expect(uploadedKeys()).toHaveLength(1);
    expect(uploadedKeys()[0]).toMatch(new RegExp(`^exports/${EPISODE}/\\d+\\.mp4$`));
    expect(result.videoUrl).toContain(`https://${BUCKET}.s3.amazonaws.com/`);
  });

  test('a requirement-free job carries NO completion-only binding evidence', async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });
    const result = await processor(fakeJob(data));

    // Adding these to a legacy record is what the shared authorizer refuses.
    expect('objectKey' in result).toBe(false);
    expect('exportInstanceId' in result).toBe(false);
  });

  // --- version 1 ------------------------------------------------------------

  test('a version 1 job writes the approved exact key', async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });
    await processor(fakeJob(bound(data)));

    expect(uploadedKeys()).toHaveLength(1);
    const key = uploadedKeys()[0];
    expect(key.startsWith(`exports/${EPISODE}/${INSTANCE}/`)).toBe(true);
    expect(key.endsWith('.mp4')).toBe(true);
    const uploadId = key.slice(`exports/${EPISODE}/${INSTANCE}/`.length, -'.mp4'.length);
    expect(uploadId).toMatch(UUID_V4);
  });

  test('a version 1 upload goes to the configured bucket', async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });
    await processor(fakeJob(bound(data)));

    expect(mockUpload.mock.calls[0][0].Bucket).toBe(BUCKET);
  });

  test('a version 1 result retains the actual key that was written', async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });
    const result = await processor(fakeJob(bound(data)));

    expect(result.objectKey).toBe(uploadedKeys()[0]);
    expect(result.exportInstanceId).toBe(INSTANCE);
  });

  test('the retained key and the returned URL name the same object', async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });
    const result = await processor(fakeJob(bound(data)));

    expect(result.videoUrl).toBe(`https://${BUCKET}.s3.amazonaws.com/${result.objectKey}`);
  });

  test('repeated processing of the SAME job keeps its instance and changes the upload', async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });
    const job = fakeJob(bound(data));

    const first = await processor(job);
    const second = await processor(job);

    // This is the stalled-lock shape: one job, one attempt number, processed
    // twice. It is mocked producer behaviour, NOT an actual Bull retry or a real
    // distributed stalled-worker run, and it establishes no collision-freedom.
    expect(first.exportInstanceId).toBe(second.exportInstanceId);
    expect(first.objectKey).not.toBe(second.objectKey);
    expect(uploadedKeys()).toHaveLength(2);
    expect(new Set(uploadedKeys()).size).toBe(2);
  });

  test('a reused Bull identifier with a different instance writes a different namespace', async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });

    const a = await processor(fakeJob(bound(data)));
    const b = await processor(fakeJob(bound(data, { exportInstanceId: OTHER_INSTANCE })));

    // Same job.id ('job-1') both times: the Bull counter is reusable, which is
    // why it is not in the key.
    expect(a.objectKey.startsWith(`exports/${EPISODE}/${INSTANCE}/`)).toBe(true);
    expect(b.objectKey.startsWith(`exports/${EPISODE}/${OTHER_INSTANCE}/`)).toBe(true);
  });

  test('the upload identifier is not derived from the clock or the attempt count', async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });
    const job = { ...fakeJob(bound(data)), attemptsMade: 2 };

    // D8-9F -- this test used to assert that the identifier did not CONTAIN the
    // digit '2'. A random 32-digit hexadecimal identifier contains any given digit
    // most of the time, so the assertion was doomed by chance rather than by
    // behavior, and it said nothing about derivation either way.
    //
    // The deterministic form instead PINS every input the identifier could be
    // derived from -- the clock, the Bull job id and the attempt count -- and runs
    // the processor twice. Anything derived from those inputs would come back
    // identical. Two different identifiers under identical inputs is therefore
    // evidence of independent generation, not a coincidence.
    const FIXED_NOW = 1766620800000;
    jest.spyOn(Date, 'now').mockReturnValue(FIXED_NOW);

    await processor(job);
    await processor(job);

    const prefix = `exports/${EPISODE}/${INSTANCE}/`;
    const ids = uploadedKeys().map((key) => key.slice(prefix.length, -'.mp4'.length));
    expect(ids).toHaveLength(2);

    for (const uploadId of ids) {
      // Canonical version 4, preserved from the original assertion.
      expect(uploadId).toMatch(UUID_V4);
      // Not the Bull job identifier, which is reusable.
      expect(uploadId).not.toBe(job.id);
      expect(uploadId).not.toContain(job.id);
      // Not a serialized attempt count, and not any bare number.
      expect(uploadId).not.toBe(String(job.attemptsMade));
      expect(uploadId).not.toMatch(/^\d+$/);
      // Not derived from the clock: it was frozen for both invocations.
      expect(uploadId).not.toContain(String(FIXED_NOW));
    }

    // Separately generated per upload, under identical job and attempt inputs and
    // a frozen clock. This establishes that the identifier is not a function of
    // those inputs; it does NOT establish collision-freedom, which no finite
    // number of observations could.
    expect(ids[0]).not.toBe(ids[1]);
    expect(uploadedKeys()[0]).not.toBe(uploadedKeys()[1]);
  });

  // --- refusal before any expensive work ------------------------------------

  test('an unconfigured export bucket refuses before rendering', async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });

    const saved = process.env.S3_PROCESSED_VIDEOS_BUCKET;
    delete process.env.S3_PROCESSED_VIDEOS_BUCKET;
    try {
      await expect(processor(fakeJob(bound(data)))).rejects.toMatchObject({ code: 'CONFIG_MISSING' });
      expectNoExpensiveWork();
    } finally {
      process.env.S3_PROCESSED_VIDEOS_BUCKET = saved;
    }
  });

  test('an unusable export bucket name refuses before rendering', async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });

    const saved = process.env.S3_PROCESSED_VIDEOS_BUCKET;
    process.env.S3_PROCESSED_VIDEOS_BUCKET = 'Not A Bucket';
    try {
      await expect(processor(fakeJob(bound(data)))).rejects.toMatchObject({ code: 'CONFIG_INVALID' });
      expectNoExpensiveWork();
    } finally {
      process.env.S3_PROCESSED_VIDEOS_BUCKET = saved;
    }
  });

  test.each([
    ['an unsupported binding version', { bindingVersion: 2 }, 'BINDING_VERSION_UNSUPPORTED'],
    ['a string binding version', { bindingVersion: '1' }, 'BINDING_VERSION_INVALID'],
    ['a null binding version', { bindingVersion: null }, 'BINDING_VERSION_INVALID'],
    ['a version without an instance', { exportInstanceId: undefined }, 'BINDING_INCOMPLETE'],
    ['a noncanonical instance', { exportInstanceId: '7F1C2B4E-9D3A-4C15-8E6F-0A1B2C3D4E5F' }, 'INSTANCE_INVALID'],
    ['an instance of the wrong UUID version', { exportInstanceId: '7f1c2b4e-9d3a-1c15-8e6f-0a1b2c3d4e5f' }, 'INSTANCE_INVALID'],
  ])('%s refuses before rendering', async (_label, over, code) => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });

    await expect(processor(fakeJob(bound(data, over)))).rejects.toMatchObject({ code });
    expectNoExpensiveWork();
  });

  test('an instance identifier without a version refuses before rendering', async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });

    await expect(
      processor(fakeJob({ ...data, exportInstanceId: INSTANCE })),
    ).rejects.toMatchObject({ code: 'BINDING_INCOMPLETE' });
    expectNoExpensiveWork();
  });

  // --- nothing else was added ------------------------------------------------

  test('a version 1 export adds no queue or extra storage operations', async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });
    const queue = require('../../../src/queues/videoQueue');
    const before = queue.getExportJob.mock.calls.length;

    await processor(fakeJob(bound(data)));

    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(queue.getExportJob.mock.calls.length).toBe(before);
    expect(queue.cancelExportJob).not.toHaveBeenCalled();
  });

  test('a version 1 export preserves the existing render arguments', async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });
    const result = await processor(fakeJob(bound(data)));

    expect(mockCanvases).toEqual([{ width: 1280, height: 720 }]);
    expect(mockFfmpegOptions[0]).toEqual(expect.arrayContaining(['-s', '1280x720']));
    expect(result.platform).toBe('youtube');
    expect(result.success).toBe(true);
    expect(mockUpload.mock.calls[0][0].StorageClass).toBe('INTELLIGENT_TIERING');
    expect(mockUpload.mock.calls[0][0].ContentType).toBe('video/mp4');
  });

  // =========================================================================
  // D8-9C -- workspace isolation and producer reference validation
  // =========================================================================
  describe('D8-9C workspace isolation', () => {
    const fsp = fsSync.promises;
    const sockets = require('../../../src/sockets');

    const readyJob = async (over = {}) => {
      answerRouteQueries(null);
      const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });
      return { data, job: fakeJob(bound(data, over)) };
    };
    const outputDirs = () => mockFfmpegOutputs.map((out) => path.dirname(out));
    const failUploadOnce = () => mockUpload.mockImplementationOnce(() => ({
      promise: async () => { throw new Error('upload failed'); },
    }));

    beforeEach(() => {
      sockets.emitExportComplete.mockClear();
      sockets.emitExportFailed.mockClear();
    });

    test('two invocations of the SAME Bull job render in different workspaces', async () => {
      const { data } = await readyJob();
      await processor(fakeJob(bound(data)));
      await processor(fakeJob(bound(data)));

      // fakeJob always carries id 'job-1', so these are two executions of one job.
      expect(mockFfmpegOutputs).toHaveLength(2);
      expect(outputDirs()[0]).not.toBe(outputDirs()[1]);
    });

    test('the same attempt number does not cause workspace reuse', async () => {
      const { data } = await readyJob();
      await processor({ ...fakeJob(bound(data)), attemptsMade: 1 });
      await processor({ ...fakeJob(bound(data)), attemptsMade: 1 });

      expect(outputDirs()[0]).not.toBe(outputDirs()[1]);
    });

    test('different executions have distinct intermediate and output paths', async () => {
      const { data } = await readyJob();
      await processor(fakeJob(bound(data)));
      await processor(fakeJob(bound(data)));

      for (const out of mockFfmpegOutputs) {
        expect(path.basename(out)).toBe('output.mp4');
        expect(path.dirname(path.dirname(out))).toBe(path.resolve(process.env.EXPORT_TEMP_DIR));
      }
      expect(new Set(outputDirs()).size).toBe(2);
    });

    test('each upload takes its own execution output path', async () => {
      const { data } = await readyJob();
      await processor(fakeJob(bound(data)));
      await processor(fakeJob(bound(data)));

      expect(new Set(outputDirs()).size).toBe(mockUpload.mock.calls.length);
      expect(new Set(uploadedKeys()).size).toBe(2);
    });

    test('successful cleanup removes the owned workspace and leaves the temporary root', async () => {
      const { data } = await readyJob();
      await processor(fakeJob(bound(data)));
      await processor(fakeJob(bound(data)));

      expect(fsSync.existsSync(process.env.EXPORT_TEMP_DIR)).toBe(true);
      expect(workspaces()).toHaveLength(0);
    });

    test('failed cleanup removes the owned workspace and leaves the temporary root', async () => {
      const { job } = await readyJob();
      failUploadOnce();

      // D8-13B -- the rejection is the protected value, not the upload's own
      // error. The cleanup purpose of this case is unchanged below.
      expectProtected(await rejectionOf(processor(job)), 'UNRECOGNIZED');

      expect(fsSync.existsSync(process.env.EXPORT_TEMP_DIR)).toBe(true);
      expect(workspaces()).toHaveLength(0);
    });

    test('an early bucket refusal creates and removes nothing', async () => {
      const { job } = await readyJob();
      const rm = jest.spyOn(fsp, 'rm');
      const mkdir = jest.spyOn(fsp, 'mkdir');
      const saved = process.env.S3_PROCESSED_VIDEOS_BUCKET;
      delete process.env.S3_PROCESSED_VIDEOS_BUCKET;
      try {
        await expect(processor(job)).rejects.toMatchObject({ code: 'CONFIG_MISSING' });
      } finally {
        process.env.S3_PROCESSED_VIDEOS_BUCKET = saved;
      }

      expect(mkdir).not.toHaveBeenCalled();
      expect(rm).not.toHaveBeenCalled();
      expectNoExpensiveWork();
    });

    test('an early binding refusal creates and removes nothing', async () => {
      const { data } = await readyJob();
      const rm = jest.spyOn(fsp, 'rm');
      const mkdir = jest.spyOn(fsp, 'mkdir');

      await expect(processor(fakeJob({ ...data, bindingVersion: 2, exportInstanceId: INSTANCE })))
        .rejects.toMatchObject({ code: 'BINDING_VERSION_UNSUPPORTED' });

      expect(mkdir).not.toHaveBeenCalled();
      expect(rm).not.toHaveBeenCalled();
      expectNoExpensiveWork();
    });

    test('a workspace creation collision refuses and deletes no unowned directory', async () => {
      const { job } = await readyJob();
      // The shared root is still created; the exclusive execution directory is not.
      jest.spyOn(fsp, 'mkdir').mockImplementation(async (_dir, opts) => {
        if (opts && opts.recursive) return undefined;
        const err = new Error('already exists');
        err.code = 'EEXIST';
        throw err;
      });
      const rm = jest.spyOn(fsp, 'rm');

      await expect(processor(job)).rejects.toMatchObject({ code: 'WORKSPACE_COLLISION' });

      // Ownership was never established, so nothing is removed and the existing
      // directory -- whoever owns it -- is left alone.
      expect(rm).not.toHaveBeenCalled();
      expect(mockUpload).not.toHaveBeenCalled();
      expect(mockFfmpegOutputs).toHaveLength(0);
    });

    test('a cleanup failure does not replace the original processing failure', async () => {
      const { job } = await readyJob();
      failUploadOnce();
      const rm = jest.spyOn(fsp, 'rm').mockRejectedValue(new Error('cleanup exploded'));

      // D8-13B -- the PROTECTED representation of the processing failure
      // survives; it is still not replaced by the cleanup error, which is what
      // this case establishes.
      expectProtected(await rejectionOf(processor(job)), 'UNRECOGNIZED');

      // The cleanup really was attempted and really did fail.
      expect(rm).toHaveBeenCalled();
      // Nothing reports success.
      expect(sockets.emitExportComplete).not.toHaveBeenCalled();
      expect(sockets.emitExportFailed).toHaveBeenCalled();
      // D8-9F -- the defeated cleanup necessarily leaves the workspace behind, and
      // that is the point of the test. Restoring fs.promises.rm here hands the
      // fixture back to the harness, which empties the owned root in afterEach, so
      // this scenario can no longer contaminate the tests that follow it.
      expect(workspaces()).toHaveLength(1);
      rm.mockRestore();
    });

    test('a running sibling workspace survives another invocation running to completion', async () => {
      const { data } = await readyJob();
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      let arrived;
      const reached = new Promise((resolve) => { arrived = resolve; });

      // Deterministic synchronization, no sleep: the first invocation is held
      // inside its upload, by which point its workspace exists and holds output.
      mockUpload.mockImplementationOnce((params) => ({
        promise: async () => {
          arrived();
          await gate;
          return { Location: `https://${params.Bucket}.s3.amazonaws.com/${params.Key}` };
        },
      }));

      const slow = processor(fakeJob(bound(data)));
      let held;
      let slowResult;
      try {
        // 1 -- A has created its owned workspace and reached the blocking point.
        await reached;
        held = workspaces();
        expect(held).toHaveLength(1);
        expect(mockFfmpegOutputs).toHaveLength(1);
        const heldOutput = mockFfmpegOutputs[0];
        expect(fsSync.existsSync(heldOutput)).toBe(true);

        // 2 and 3 -- B begins while A is still held, and renders somewhere else.
        const fast = await processor(fakeJob(bound(data, { exportInstanceId: OTHER_INSTANCE })));
        expect(fast.success).toBe(true);
        expect(mockFfmpegOutputs).toHaveLength(2);
        expect(path.dirname(mockFfmpegOutputs[1])).not.toBe(path.dirname(heldOutput));
        expect(new Set(outputDirs()).size).toBe(2);

        // 6 and 7 -- B's cleanup took B's workspace and nothing else. A's
        // workspace, and the output A still has to upload, are both untouched.
        expect(workspaces().sort()).toEqual([...held].sort());
        expect(fsSync.existsSync(heldOutput)).toBe(true);

        // 8 and 9 -- A is released and completes its own lifecycle.
        release();
        slowResult = await slow;
        expect(slowResult.success).toBe(true);

        // A's held output was still usable by the mocked upload: the reference it
        // returns is the one signed for A's OWN object, under A's own instance.
        expect(mockUpload).toHaveBeenCalledTimes(2);
        expect(mockUpload.mock.calls[0][0].Key).toBe(slowResult.objectKey);
        expect(slowResult.objectKey.startsWith(`exports/${EPISODE}/${INSTANCE}/`)).toBe(true);
        expect(fast.objectKey.startsWith(`exports/${EPISODE}/${OTHER_INSTANCE}/`)).toBe(true);
        expect(slowResult.videoUrl).toContain(slowResult.objectKey);

        // 10 and 11 -- A removed its own workspace, and between them the two
        // invocations adopted or deleted nothing else.
        expect(workspaces()).toHaveLength(0);
      } finally {
        // D8-9F -- the release and the settlement are GUARANTEED, including when an
        // assertion above throws. Previously a failed assertion left the processor
        // blocked inside its upload for the rest of the run, which stranded its
        // workspace and broke later tests. The rejection is swallowed here only so
        // it cannot mask the original assertion error; the success path asserts on
        // the resolved value above.
        release();
        await slow.catch(() => {});
      }
      // 12 -- both invocation promises have settled by this point.
      expect(slowResult.success).toBe(true);
    });

    test('ordinary successful processing keeps the existing renderer and upload counts', async () => {
      const { job } = await readyJob();
      const result = await processor(job);

      expect(result.success).toBe(true);
      expect(mockCanvases).toHaveLength(1);
      expect(mockFfmpegOptions).toHaveLength(1);
      expect(mockFfmpegOutputs).toHaveLength(1);
      expect(mockUpload).toHaveBeenCalledTimes(1);
    });
  });

  describe('D8-9C producer reference validation', () => {
    const sockets = require('../../../src/sockets');
    // A canonical upload identifier for keys built by hand below. It is valid, so
    // a refusal in those cases comes from the segment under test and not from the
    // identifier itself.
    const UPLOAD_FIXTURE = 'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f';

    const readyJob = async (over = {}) => {
      answerRouteQueries(null);
      const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });
      return { data, job: fakeJob(bound(data, over)) };
    };
    // `location` may be a string, a function of the upload params, or undefined
    // for an SDK result that carries no Location at all.
    const locationOnce = (location) => mockUpload.mockImplementationOnce((params) => ({
      promise: async () => (location === undefined
        ? {}
        : { Location: typeof location === 'function' ? location(params) : location }),
    }));

    beforeEach(() => {
      sockets.emitExportComplete.mockClear();
      sockets.emitExportFailed.mockClear();
    });

    test('a regional virtual-host Location completes successfully', async () => {
      const { job } = await readyJob();
      locationOnce((p) => `https://${p.Bucket}.s3.us-east-1.amazonaws.com/${p.Key}`);

      const result = await processor(job);

      expect(result.success).toBe(true);
      expect(result.objectKey).toBe(uploadedKeys()[0]);
      expect(sockets.emitExportComplete).toHaveBeenCalledTimes(1);
    });

    test('a nonregional virtual-host Location completes successfully', async () => {
      const { job } = await readyJob();
      locationOnce((p) => `https://${p.Bucket}.s3.amazonaws.com/${p.Key}`);

      const result = await processor(job);

      expect(result.success).toBe(true);
      expect(sockets.emitExportComplete).toHaveBeenCalledTimes(1);
    });

    test('a dotted export bucket refuses BEFORE any rendering', async () => {
      const { job } = await readyJob();
      const saved = process.env.S3_PROCESSED_VIDEOS_BUCKET;
      process.env.S3_PROCESSED_VIDEOS_BUCKET = 'prime.exports';
      try {
        await expect(processor(job)).rejects.toMatchObject({ code: 'CONFIG_INVALID' });
      } finally {
        process.env.S3_PROCESSED_VIDEOS_BUCKET = saved;
      }

      expectNoExpensiveWork();
      expect(sockets.emitExportComplete).not.toHaveBeenCalled();
    });

    test('a missing Location refuses as REFERENCE_MISSING', async () => {
      const { job } = await readyJob();
      locationOnce(undefined);

      await expect(processor(job)).rejects.toMatchObject({ code: 'REFERENCE_MISSING' });
      expect(sockets.emitExportComplete).not.toHaveBeenCalled();
    });

    test('a malformed Location refuses and never completes', async () => {
      const { job } = await readyJob();
      locationOnce('not-a-url');

      // D8-13D -- the exact classification, not merely a protected shape: an
      // unparseable reference lands at authorizer step 4 (REFERENCE_UNSUPPORTED),
      // and the upload count is positive evidence that the POST-upload check was
      // the one reached, so an earlier refusal can no longer satisfy this case.
      expectProtected(await rejectionOf(processor(job)), 'REFERENCE_UNSUPPORTED');
      expect(mockUpload).toHaveBeenCalledTimes(1);
      expect(sockets.emitExportComplete).not.toHaveBeenCalled();
    });

    test('a Location naming another bucket refuses as BUCKET_UNAPPROVED', async () => {
      const { job } = await readyJob();
      locationOnce((p) => `https://someone-elses-bucket.s3.amazonaws.com/${p.Key}`);

      await expect(processor(job)).rejects.toMatchObject({ code: 'BUCKET_UNAPPROVED' });
      expect(sockets.emitExportComplete).not.toHaveBeenCalled();
    });

    test('a Location under another episode namespace refuses and never completes', async () => {
      const { job } = await readyJob();
      locationOnce((p) => `https://${p.Bucket}.s3.amazonaws.com/exports/3b2a1c0d-5e6f-4a7b-9c8d-0e1f2a3b4c5d/${INSTANCE}/${UPLOAD_FIXTURE}.mp4`);

      // D8-13D -- the record's own episodeId still AGREES, so step 7 passes; it is
      // the key's namespace that does not, so step 8a refuses with
      // NAMESPACE_MISMATCH -- not EPISODE_DISAGREEMENT, and not the worker's
      // REFERENCE_UNRETRIEVABLE, which applies only when the authorizer accepts.
      expectProtected(await rejectionOf(processor(job)), 'NAMESPACE_MISMATCH');
      expect(mockUpload).toHaveBeenCalledTimes(1);
      expect(sockets.emitExportComplete).not.toHaveBeenCalled();
    });

    test('a Location whose decoded key differs from the uploaded key refuses', async () => {
      const { job } = await readyJob();
      locationOnce((p) => `https://${p.Bucket}.s3.amazonaws.com/exports/${EPISODE}/${INSTANCE}/${UPLOAD_FIXTURE}.mp4`);

      await expect(processor(job)).rejects.toMatchObject({ code: 'COMPLETION_KEY_MISMATCH' });
      expect(sockets.emitExportComplete).not.toHaveBeenCalled();
    });

    test('a Location carrying another instance refuses and never completes', async () => {
      const { job } = await readyJob();
      locationOnce((p) => `https://${p.Bucket}.s3.amazonaws.com/exports/${EPISODE}/${OTHER_INSTANCE}/${UPLOAD_FIXTURE}.mp4`);

      // D8-13D -- the completion record names the BOUND instance, so the binding
      // classifier agrees and REFERENCE_CONFLICT does not fire; the key names
      // another instance, so step 8a refuses with NAMESPACE_MISMATCH.
      expectProtected(await rejectionOf(processor(job)), 'NAMESPACE_MISMATCH');
      expect(mockUpload).toHaveBeenCalledTimes(1);
      expect(sockets.emitExportComplete).not.toHaveBeenCalled();
    });

    test('a Location carrying an invalid upload identifier refuses and never completes', async () => {
      const { job } = await readyJob();
      locationOnce((p) => `https://${p.Bucket}.s3.amazonaws.com/exports/${EPISODE}/${INSTANCE}/not-a-uuid.mp4`);

      // D8-13D -- the namespace and the object shape are correct, so the refusal
      // is the identifier itself at step 8c: UPLOAD_INVALID, reached only after
      // the upload, which the invocation count establishes.
      expectProtected(await rejectionOf(processor(job)), 'UPLOAD_INVALID');
      expect(mockUpload).toHaveBeenCalledTimes(1);
      expect(sockets.emitExportComplete).not.toHaveBeenCalled();
    });

    test('a valid version 1 completion carries the actual key and the instance', async () => {
      const { job } = await readyJob();

      const result = await processor(job);

      expect(result.objectKey).toBe(uploadedKeys()[0]);
      expect(result.exportInstanceId).toBe(INSTANCE);
      expect(result.objectKey.startsWith('exports/')).toBe(true);
    });

    test('a valid requirement-free completion adds NO binding evidence', async () => {
      answerRouteQueries(null);
      const data = await queueThroughRoute({ platform: 'youtube', quality: '720p', format: 'mp4' });

      const result = await processor(fakeJob(data));

      expect(result.success).toBe(true);
      expect('objectKey' in result).toBe(false);
      expect('exportInstanceId' in result).toBe(false);
    });

    test('an invalid reference fails through the existing sanitized path and uploads once', async () => {
      const { job } = await readyJob();
      locationOnce('not-a-url');

      // D8-13D -- the same step-4 refusal as above, pinned rather than shape-only.
      // This case already carries its own upload-count and S3-surface assertions
      // below, so no upload assertion is added here.
      expectProtected(await rejectionOf(processor(job)), 'REFERENCE_UNSUPPORTED');

      // No successful completion notification and no successful result.
      expect(sockets.emitExportComplete).not.toHaveBeenCalled();
      // The existing failure notification is used, and it forwards no detail:
      // the socket layer discards its error argument and sends a fixed message.
      expect(sockets.emitExportFailed).toHaveBeenCalledTimes(1);
      // No second upload, no storage read, no object lookup, no presign -- and no
      // automatic deletion: the mocked SDK surface exposes `upload` alone, so
      // there is no deletion path for the worker to reach for.
      expect(mockUpload).toHaveBeenCalledTimes(1);
      expect(Object.keys(require('../../../src/config/aws').s3)).toEqual(['upload']);
    });
  });
});

// ===========================================================================
// D8-11B -- the worker's log information boundary
// ===========================================================================
//
// The worker used to write the approved bucket, the exact object key, the
// returned object URL, local workspace paths and arbitrary provider error text
// into its process log. These cases hold the corrected worker to fixed,
// operation-specific messages.
//
// Every negative assertion here carries a POSITIVE CONTROL: the synthetic
// sentinel is first shown to have reached the mocked operation or error path it
// was injected into, so a case cannot pass merely because the code never ran.
// Functional outcomes are asserted separately from log content.
//
// NOT COVERED AT RUNTIME, and not worked around: the four startup log lines run
// once, when the worker module is required at the top of this file, long before
// any case can install a console spy. Capturing them would need module-reset
// behaviour that re-registers the processor and re-initializes collaborators,
// which this round does not authorize. Their correction is established by source
// inspection only and is reported as a limitation.
describe('D8-11B worker log information boundary', () => {
  const INSTANCE = '7f1c2b4e-9d3a-4c15-8e6f-0a1b2c3d4e5f';
  const BUCKET = 'prime-exports-fixture';
  // Unmistakably synthetic. Nothing here is a credential, a real identifier or
  // a real storage reference.
  const SENTINEL = 'SENTINEL-PROVIDER-TEXT-7f3a9c';
  const SENTINEL_PATH = '/sentinel/not/a/real/path/output.mp4';
  const sockets = require('../../../src/sockets');

  const bound = (data, over = {}) => ({
    ...data, bindingVersion: 1, exportInstanceId: INSTANCE, ...over,
  });
  const uploadedKeys = () => mockUpload.mock.calls.map((c) => c[0].Key);

  // Complete argument lists, every level, nothing formatted away. Arguments are
  // joined with a separator that cannot occur in a message, so a value split
  // across two arguments still cannot hide.
  let captured;
  const everythingLogged = () => []
    .concat(captured.log, captured.warn, captured.error)
    .map((args) => args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join('\u0000'))
    .join('\u0000');

  beforeEach(() => {
    captured = { log: [], warn: [], error: [] };
    mockAddExportJob.mockClear();
    mockCanvases.length = 0;
    mockAlphas.length = 0;
    mockFfmpegOptions.length = 0;
    mockFfmpegOutputs.length = 0;
    mockUpload.mockClear();
    sockets.emitExportComplete.mockClear();
    sockets.emitExportFailed.mockClear();
    jest.spyOn(console, 'log').mockImplementation((...a) => { captured.log.push(a); });
    jest.spyOn(console, 'warn').mockImplementation((...a) => { captured.warn.push(a); });
    jest.spyOn(console, 'error').mockImplementation((...a) => { captured.error.push(a); });
    expect(listWorkspaces()).toHaveLength(0);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    mockLoadImage.basename = null;
    mockLoadImage.message = '';
    mockLoadImage.seen.length = 0;
    mockLoadImage.delivered.length = 0;
    clearWorkspaces();
  });

  const runV1 = async () => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '1080p', format: 'mp4' });
    return processor(fakeJob(bound(data)));
  };

  // --- A: successful processing ------------------------------------------

  test('a successful export still completes, uploads and returns its record', async () => {
    const result = await runV1();

    expect(result.success).toBe(true);
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(mockUpload.mock.calls[0][0].Bucket).toBe(BUCKET);
    expect(uploadedKeys()[0].startsWith(`exports/${EPISODE}/${INSTANCE}/`)).toBe(true);
    expect(result.objectKey).toBe(uploadedKeys()[0]);
    expect(result.exportInstanceId).toBe(INSTANCE);
    expect(result.episodeId).toBe(EPISODE);
    expect(result.videoUrl).toBe(`https://${BUCKET}.s3.amazonaws.com/${uploadedKeys()[0]}`);
    expect(typeof result.platform).toBe('string');
  });

  test('a successful export logs no storage reference and no identifier', async () => {
    const result = await runV1();
    const key = uploadedKeys()[0];
    const uploadId = key.slice(`exports/${EPISODE}/${INSTANCE}/`.length, -'.mp4'.length);
    const workspace = path.basename(path.dirname(mockFfmpegOutputs[0]));

    // POSITIVE CONTROLS -- each value really was produced by this run.
    expect(key).toContain(INSTANCE);
    expect(result.videoUrl).toContain(BUCKET);
    expect(uploadId).toHaveLength(36);
    expect(workspace).toHaveLength(36);

    const logs = everythingLogged();
    expect(logs).not.toContain(BUCKET);
    expect(logs).not.toContain(key);
    expect(logs).not.toContain(result.videoUrl);
    expect(logs).not.toContain(INSTANCE);
    expect(logs).not.toContain(uploadId);
    expect(logs).not.toContain(workspace);
    expect(logs).not.toContain(EPISODE);
    expect(logs).not.toContain(mockFfmpegOutputs[0]);
    expect(logs).not.toContain(TEMP_ROOT);
    expect(logs).not.toContain('s3://');
    expect(logs).not.toContain('job-1');
  });

  test('worker-counted aggregates and the fixed operation distinctions survive', async () => {
    await runV1();
    const lines = captured.log.map((a) => a[0]);

    expect(lines.some((l) => l.includes('Processing started'))).toBe(true);
    expect(lines.some((l) => /Downloaded \d+ backgrounds/.test(l))).toBe(true);
    expect(lines.some((l) => /Rendered \d+ scene frames/.test(l))).toBe(true);
    expect(lines.some((l) => l.includes('FFmpeg render complete'))).toBe(true);
    expect(lines.some((l) => /Uploading [\d.]+MB to the configured export bucket/.test(l))).toBe(true);
    expect(lines.some((l) => l.includes('Upload complete'))).toBe(true);
  });

  test('completion is notified with the job identifier alone, and the record survives', async () => {
    const result = await runV1();

    // D8-11I: the discarded argument is gone. Exactly one argument, and no
    // explicitly supplied undefined second one.
    expect(sockets.emitExportComplete).toHaveBeenCalledTimes(1);
    const call = sockets.emitExportComplete.mock.calls[0];
    expect(call).toHaveLength(1);
    expect(call[0]).toBe('job-1');

    // The INTERNAL completion record is untouched -- notification minimization
    // is not record minimization.
    expect(result.success).toBe(true);
    expect(result.videoUrl).toEqual(expect.any(String));
    expect(result.objectKey).toEqual(expect.any(String));
    expect(result.exportInstanceId).toBe(INSTANCE);
    expect(result.episodeId).toBe(EPISODE);
    expect(result.platform).toBe('youtube');
  });

  // --- B: recoverable warnings --------------------------------------------



  // --- C: terminal failures -----------------------------------------------

  test('an upload failure logs no provider message and no response object', async () => {
    const providerResponse = { Error: { Code: SENTINEL, Message: SENTINEL } };
    const failure = new Error(SENTINEL);
    failure.code = 'SlowDown';
    failure.$response = providerResponse;
    mockUpload.mockImplementationOnce(() => ({ promise: async () => { throw failure; } }));

    // D8-13B -- the provider's own message no longer reaches the rejection at
    // all, so the sentinel is asserted ABSENT from it rather than present.
    const rejection = expectProtected(await rejectionOf(runV1()), 'UNRECOGNIZED');
    expect(rejection.message).not.toContain(SENTINEL);
    expect(rejection.stack).not.toContain(SENTINEL);
    expect(rejection.code).not.toBe('SlowDown');

    // POSITIVE CONTROL -- the upload really was attempted.
    expect(mockUpload).toHaveBeenCalledTimes(1);

    const logs = everythingLogged();
    expect(logs).not.toContain(SENTINEL);
    expect(logs).not.toContain('SlowDown');
    expect(logs).not.toContain(JSON.stringify(providerResponse));
    // A provider-supplied code is NOT recognized, so it reads as the fallback.
    expect(logs).toContain('UNRECOGNIZED');
  });

  test('a recognized internal refusal code is kept as safe diagnosis', async () => {
    // A real refusal from the shared authorizer: no configured export bucket.
    const saved = process.env.S3_PROCESSED_VIDEOS_BUCKET;
    delete process.env.S3_PROCESSED_VIDEOS_BUCKET;
    let rejection;
    try {
      // D8-13B -- strengthened, not weakened: this case asserted only that
      // SOMETHING was thrown, and now pins the protected representation and the
      // recognized shared-authorizer classification it carries.
      rejection = await rejectionOf(runV1());
    } finally {
      process.env.S3_PROCESSED_VIDEOS_BUCKET = saved;
    }
    expectProtected(rejection, 'CONFIG_MISSING');

    const errors = captured.error.map((a) => a[0]).join('\u0000');
    expect(errors).toContain('Processing failed');
    expect(errors).toContain('CONFIG_MISSING');
    expect(errors).not.toContain('UNRECOGNIZED');
    // POSITIVE CONTROL -- nothing was uploaded, so this really was the refusal.
    expect(mockUpload).not.toHaveBeenCalled();
  });

  test.each([
    ['a provider string code', 'AccessDenied'],
    ['an errno', 'ENOENT'],
    ['a non-string code', { nested: 'object' }],
    ['no code at all', undefined],
    ['an inherited property name', 'constructor'],
    ['an empty string', ''],
  ])('%s receives the fixed fallback', async (_label, code) => {
    const failure = new Error(SENTINEL);
    if (code !== undefined) failure.code = code;
    mockUpload.mockImplementationOnce(() => ({ promise: async () => { throw failure; } }));

    // D8-13B -- every one of these classifies as the fallback, so the protected
    // rejection carries the fallback and never the provider's own code or text.
    const rejection = expectProtected(await rejectionOf(runV1()), 'UNRECOGNIZED');
    expect(rejection.message).not.toContain(SENTINEL);
    if (typeof code === 'string' && code !== '') expect(rejection.code).not.toBe(code);

    expect(mockUpload).toHaveBeenCalledTimes(1);
    const errors = captured.error.map((a) => a[0]).join('\u0000');
    expect(errors).toContain('UNRECOGNIZED');
    expect(everythingLogged()).not.toContain(SENTINEL);
    if (typeof code === 'string' && code !== '') {
      expect(everythingLogged()).not.toContain(code);
    }
  });

  test('the protected failure replaces the original and cleanup still runs', async () => {
    const failure = new Error(SENTINEL);
    failure.code = 'SlowDown';
    mockUpload.mockImplementationOnce(() => ({ promise: async () => { throw failure; } }));

    // D8-13B supersedes the D8-11I/K identity contract HERE: the rejection is
    // the protected value, and it is asserted NOT to be the original object.
    // The historical D8-11I/K acceptance is unaffected.
    const rejection = await rejectionOf(runV1());
    expect(rejection).not.toBe(failure);
    expectProtected(rejection, 'UNRECOGNIZED');

    expect(sockets.emitExportFailed).toHaveBeenCalledTimes(1);
    const failCall = sockets.emitExportFailed.mock.calls[0];
    // D8-11I: the raw failure argument is gone -- message, provider code and
    // retriesLeft are no longer constructed at all.
    expect(failCall).toHaveLength(1);
    expect(failCall[0]).toBe('job-1');
    expect(sockets.emitExportComplete).not.toHaveBeenCalled();
    // Cleanup ownership is unchanged: the failing invocation removed its own.
    expect(listWorkspaces()).toHaveLength(0);
  });

  test('an FFmpeg failure logs neither its message nor any path', async () => {
    const ffmpeg = require('fluent-ffmpeg');
    // The double's save() resolves via handlers.end; make this one fail instead.
    const original = mockFfmpegOutputs.length;
    mockFfmpegFailure.message = SENTINEL;
    mockFfmpegFailure.path = SENTINEL_PATH;
    mockFfmpegFailure.active = true;
    let rejection;
    try {
      rejection = expectProtectedShape(await rejectionOf(runV1()));
    } finally {
      mockFfmpegFailure.active = false;
    }
    // D8-13B -- neither the encoder's message nor its path reaches the value
    // Bull would persist.
    expect(rejection.message).not.toContain(SENTINEL);
    expect(rejection.message).not.toContain(SENTINEL_PATH);
    expect(rejection.stack).not.toContain(SENTINEL);
    expect(rejection.stack).not.toContain(SENTINEL_PATH);

    expect(typeof ffmpeg).toBe('function');
    expect(mockFfmpegOutputs.length).toBeGreaterThan(original);
    const logs = everythingLogged();
    expect(logs).not.toContain(SENTINEL);
    expect(logs).not.toContain(SENTINEL_PATH);
    expect(captured.error.map((a) => a[0]).join('\u0000')).toContain('FFmpeg failed');
  });

  // --- D: diagnostic boundaries -------------------------------------------

  test.each([
    ['an object', { toString: () => 'SENTINEL-COERCED-ID' }],
    ['a crafted string', 'SENTINEL-CRAFTED-ID'],
    // 2**53 + 1: deliberately past Number.MAX_SAFE_INTEGER. Written as an
    // expression because the literal is rounded at parse time to
    // 9007199254740992 -- the same value this expression produces.
    ['a number', 2 ** 53 + 1],
  ])('a Bull job identifier that is %s never reaches the log', async (_label, id) => {
    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '1080p', format: 'mp4' });

    const result = await processor({ ...fakeJob(bound(data)), id });

    // POSITIVE CONTROL -- this identifier really was the job's.
    expect(result.success).toBe(true);
    const logs = everythingLogged();
    expect(logs).not.toContain('SENTINEL-COERCED-ID');
    expect(logs).not.toContain('SENTINEL-CRAFTED-ID');
    expect(logs).not.toContain('9007199254740993');
    expect(logs).not.toContain('[object Object]');
  });

  test('each operation keeps its existing log level', async () => {
    await runV1();
    expect(captured.log.length).toBeGreaterThan(0);
    expect(captured.error).toHaveLength(0);

    captured = { log: [], warn: [], error: [] };
    const axios = require('axios');
    const get = jest.spyOn(axios, 'get').mockRejectedValue(new Error(SENTINEL));
    await runV1();
    // Recoverable asset problems stay at warn, never error.
    expect(captured.warn.length).toBeGreaterThan(0);
    expect(captured.error).toHaveLength(0);
    get.mockRestore();

    captured = { log: [], warn: [], error: [] };
    const failure = new Error(SENTINEL);
    mockUpload.mockImplementationOnce(() => ({ promise: async () => { throw failure; } }));
    expectProtected(await rejectionOf(runV1()), 'UNRECOGNIZED');
    // A terminal failure stays at error.
    expect(captured.error.length).toBeGreaterThan(0);
  });

  // ---------------------------------------------------------------------
  // D8-11D -- the five recoverable warning paths, each injected at its own
  // operation. All three retrievals funnel through downloadFile -> axios.get,
  // so they are distinguished by URL; the two drawing paths are distinguished
  // by the downloaded filename that loadImage is handed (bg-<sceneId>,
  // char-<charId>, ui-<elId>). Each case proves its own operation ran and that
  // the sentinel reached that operation, then asserts the sentinel is absent
  // from every captured argument.
  // ---------------------------------------------------------------------

  const BG_URL = 'https://s3.example/bg.png';
  const CHAR_URL = 'https://s3.example/lala.png';
  const UI_URL = 'https://s3.example/badge.png';

  // A scene carrying one UI element, built on the worker's real schema:
  // ui_elements[].imageUrl is the retrieval field and element.id feeds elId
  // (`const elId = element.id || `ui-${scene.ui_elements.indexOf(element)}``).
  // Test-local, so the shared SCENE fixture and the historical 50 cases keep
  // their empty ui_elements exactly as before.
  const sceneWithUi = () => ({
    ...SCENE,
    ui_elements: [{ id: 'badge', imageUrl: UI_URL, position: { x: '10%', y: '10%' } }],
  });

  // Rejects only the targeted URL and records what it threw there, so the
  // sentinel's arrival at the injected boundary is proven rather than assumed.
  const injectRetrievalFailure = (axios, targetUrl, delivered) =>
    jest.spyOn(axios, 'get').mockImplementation(async (url, ...rest) => {
      if (url === targetUrl) {
        const err = new Error(SENTINEL);
        delivered.push({ url, message: err.message });
        throw err;
      }
      return { data: Buffer.from('bytes'), ...rest };
    });

  // Arms the double the worker actually calls, matched by exact basename.
  const armDrawFailure = (basename) => {
    mockLoadImage.basename = basename;
    mockLoadImage.message = SENTINEL;
  };

  test('A: background retrieval failure warns about the background alone and processing continues', async () => {
    const axios = require('axios');
    const delivered = [];
    const get = injectRetrievalFailure(axios, BG_URL, delivered);

    const result = await runV1();

    // POSITIVE CONTROL -- the background retrieval was attempted, and the
    // sentinel was delivered at that exact operation.
    expect(get.mock.calls.map(([url]) => url)).toContain(BG_URL);
    expect(delivered).toHaveLength(1);
    expect(delivered[0].url).toBe(BG_URL);
    expect(delivered[0].message).toBe(SENTINEL);

    // The background-specific warning, not merely "some warning".
    expect(captured.warn.map((a) => a[0])).toContain(
      '⚠️  [Export] A scene background could not be retrieved; continuing without it.',
    );
    // The other two retrieval warnings did not fire.
    expect(captured.warn.map((a) => a[0])).not.toContain(
      '⚠️  [Export] A character asset could not be retrieved; continuing without it.',
    );

    // Recoverable: processing continued to a complete export.
    expect(result.success).toBe(true);
    expect(result.videoUrl).toEqual(expect.any(String));
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(listWorkspaces()).toHaveLength(0);

    expect(everythingLogged()).not.toContain(SENTINEL);
    expect(everythingLogged()).not.toContain(BG_URL);
  });

  test('B: character retrieval failure warns about the character alone and processing continues', async () => {
    const axios = require('axios');
    const delivered = [];
    const get = injectRetrievalFailure(axios, CHAR_URL, delivered);

    const result = await runV1();

    // POSITIVE CONTROL -- character retrieval specifically, not a blanket
    // rejection that could equally have been the background.
    expect(get.mock.calls.map(([url]) => url)).toEqual(
      expect.arrayContaining([BG_URL, CHAR_URL]),
    );
    expect(delivered).toHaveLength(1);
    expect(delivered[0].url).toBe(CHAR_URL);
    expect(delivered[0].message).toBe(SENTINEL);

    expect(captured.warn.map((a) => a[0])).toContain(
      '⚠️  [Export] A character asset could not be retrieved; continuing without it.',
    );
    expect(captured.warn.map((a) => a[0])).not.toContain(
      '⚠️  [Export] A scene background could not be retrieved; continuing without it.',
    );

    expect(result.success).toBe(true);
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(listWorkspaces()).toHaveLength(0);

    expect(everythingLogged()).not.toContain(SENTINEL);
    expect(everythingLogged()).not.toContain(CHAR_URL);
  });

  test('C: UI asset retrieval failure warns about the UI element alone and processing continues', async () => {
    const axios = require('axios');
    const delivered = [];
    const get = injectRetrievalFailure(axios, UI_URL, delivered);

    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '1080p', format: 'mp4' });
    const withUi = { ...bound(data), scenes: [sceneWithUi()] };
    const result = await processor(fakeJob(withUi));

    // POSITIVE CONTROL -- the UI element really was retrieved, which an empty
    // ui_elements fixture could never establish.
    expect(get.mock.calls.map(([url]) => url)).toContain(UI_URL);
    expect(delivered).toHaveLength(1);
    expect(delivered[0].url).toBe(UI_URL);
    expect(delivered[0].message).toBe(SENTINEL);

    expect(captured.warn.map((a) => a[0])).toContain(
      '⚠️  [Export] A UI element asset could not be retrieved; continuing without it.',
    );
    expect(captured.warn.map((a) => a[0])).not.toContain(
      '⚠️  [Export] A character asset could not be retrieved; continuing without it.',
    );

    expect(result.success).toBe(true);
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(listWorkspaces()).toHaveLength(0);

    expect(everythingLogged()).not.toContain(SENTINEL);
    expect(everythingLogged()).not.toContain(UI_URL);
  });

  test('D: character drawing failure warns about drawing alone and rendering continues', async () => {
    // Retrievals all succeed, so downloaded.characters['lala'] is populated and
    // the drawing branch is entered -- its catch is only reachable when the
    // asset is present. The worker builds `char-${char.id}.${ext}`.
    armDrawFailure('char-lala.png');

    const result = await runV1();

    // POSITIVE CONTROL -- observed on the function the worker really calls,
    // which is exactly what D8-11E A proved a spy could not reach.
    expect(mockLoadImage.seen).toContain('char-lala.png');
    expect(mockLoadImage.delivered).toHaveLength(1);
    expect(mockLoadImage.delivered[0].name).toBe('char-lala.png');
    expect(mockLoadImage.delivered[0].message).toBe(SENTINEL);
    // Unrelated loads kept ordinary behaviour.
    expect(mockLoadImage.seen).toContain('bg-scene-1.png');

    expect(captured.warn.map((a) => a[0])).toContain(
      '⚠️  [Export] A character could not be drawn; continuing without it.',
    );
    // The retrieval warning did not satisfy this case.
    expect(captured.warn.map((a) => a[0])).not.toContain(
      '⚠️  [Export] A character asset could not be retrieved; continuing without it.',
    );

    expect(result.success).toBe(true);
    expect(mockFfmpegOutputs).toHaveLength(1);
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(listWorkspaces()).toHaveLength(0);

    expect(everythingLogged()).not.toContain(SENTINEL);
    expect(everythingLogged()).not.toContain('char-lala.png');
  });

  test('E: UI image drawing failure warns about the UI image alone and rendering continues', async () => {
    // The UI element is retrieved successfully, so downloadedAssets.uiElements
    // .badge exists and the UI drawing branch is entered. The worker builds
    // `ui-${elId}.${ext}` with elId taken from element.id.
    armDrawFailure('ui-badge.png');

    answerRouteQueries(null);
    const data = await queueThroughRoute({ platform: 'youtube', quality: '1080p', format: 'mp4' });
    const withUi = { ...bound(data), scenes: [sceneWithUi()] };
    const result = await processor(fakeJob(withUi));

    // POSITIVE CONTROL -- the UI image really reached the captured double.
    expect(mockLoadImage.seen).toContain('ui-badge.png');
    expect(mockLoadImage.delivered).toHaveLength(1);
    expect(mockLoadImage.delivered[0].name).toBe('ui-badge.png');
    expect(mockLoadImage.delivered[0].message).toBe(SENTINEL);
    expect(mockLoadImage.seen).toContain('bg-scene-1.png');

    expect(captured.warn.map((a) => a[0])).toContain(
      '⚠️  [Export] A UI element image could not be drawn; continuing without it.',
    );
    // The UI retrieval warning did not satisfy this case.
    expect(captured.warn.map((a) => a[0])).not.toContain(
      '⚠️  [Export] A UI element asset could not be retrieved; continuing without it.',
    );

    expect(result.success).toBe(true);
    expect(mockFfmpegOutputs).toHaveLength(1);
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(listWorkspaces()).toHaveLength(0);

    expect(everythingLogged()).not.toContain(SENTINEL);
    expect(everythingLogged()).not.toContain('ui-badge.png');
  });

  // ---------------------------------------------------------------------
  // D8-11D -- diagnostic non-interference at the newly introduced logging
  // boundary. readDiagnosticCode wraps the property ACCESS, because the
  // argument to safeDiagnosticCode is evaluated before that function is
  // entered.
  // ---------------------------------------------------------------------

  test('a recognized diagnostic code is still reported at the logging boundary', async () => {
    const failure = new Error(SENTINEL);
    failure.code = 'CONFIG_MISSING';
    mockUpload.mockImplementationOnce(() => ({ promise: async () => { throw failure; } }));

    const rejection = await rejectionOf(runV1());
    expect(rejection).not.toBe(failure);
    // The recognized classification is carried by the protected value too.
    expectProtected(rejection, 'CONFIG_MISSING');
    expect(rejection.message).not.toContain(SENTINEL);

    const errors = captured.error.map((a) => a[0]).join('\u0000');
    expect(errors).toContain('CONFIG_MISSING');
    expect(errors).not.toContain('UNRECOGNIZED');
    expect(everythingLogged()).not.toContain(SENTINEL);
    expect(listWorkspaces()).toHaveLength(0);
  });

  test('an unrecognized diagnostic code falls back at the logging boundary', async () => {
    const failure = new Error(SENTINEL);
    failure.code = 'SlowDown';
    mockUpload.mockImplementationOnce(() => ({ promise: async () => { throw failure; } }));

    const rejection = await rejectionOf(runV1());
    expect(rejection).not.toBe(failure);
    expectProtected(rejection, 'UNRECOGNIZED');
    expect(rejection.code).not.toBe('SlowDown');
    expect(rejection.message).not.toContain('SlowDown');

    const errors = captured.error.map((a) => a[0]).join('\u0000');
    expect(errors).toContain('UNRECOGNIZED');
    expect(errors).not.toContain('SlowDown');
    expect(everythingLogged()).not.toContain(SENTINEL);
    expect(listWorkspaces()).toHaveLength(0);
  });

  test('a code getter that throws at the diagnostic read does not prevent cleanup', async () => {
    // The getter throws on its FIRST read -- the new diagnostic logging access
    // -- and returns an ordinary value afterwards, so the later pre-existing
    // notification-argument read still succeeds. That isolates the boundary
    // this round corrected from the downstream reads it deliberately does not
    // cover. `message` stays an ordinary property throughout.
    let reads = 0;
    const failure = new Error(SENTINEL);
    Object.defineProperty(failure, 'code', {
      configurable: true,
      get() {
        reads += 1;
        if (reads === 1) throw new Error('GETTER-THREW-AT-DIAGNOSTIC-READ');
        return 'EXPORT_ERROR';
      },
    });
    mockUpload.mockImplementationOnce(() => ({ promise: async () => { throw failure; } }));

    // D8-13B -- the PROTECTED failure is rejected, still not the getter's error
    // and no longer the original. The getter's own text never appears in it.
    const rejection = await rejectionOf(runV1());
    expect(rejection).not.toBe(failure);
    expectProtected(rejection, 'UNRECOGNIZED');
    expect(rejection.message).not.toContain('GETTER-THREW-AT-DIAGNOSTIC-READ');

    // POSITIVE CONTROL -- the getter was read at the diagnostic boundary, and
    // D8-11I removed the second read: the notification no longer constructs an
    // argument, so exactly one read occurs.
    expect(reads).toBe(1);

    // The diagnostic logged the fallback rather than aborting the catch.
    expect(captured.error.map((a) => a[0]).join('\u0000')).toContain('UNRECOGNIZED');

    // Cleanup was still reached: the owned workspace is gone.
    expect(listWorkspaces()).toHaveLength(0);

    // The failure notification now carries the job identifier alone.
    const failCall = sockets.emitExportFailed.mock.calls.at(-1);
    expect(failCall).toHaveLength(1);
    expect(failCall[0]).toBe('job-1');

    expect(everythingLogged()).not.toContain('GETTER-THREW-AT-DIAGNOSTIC-READ');
    expect(everythingLogged()).not.toContain(SENTINEL);
  });


  // ---------------------------------------------------------------------
  // D8-11I -- failure shapes whose behaviour the argument removal INTENTIONALLY
  // changes. Each used to abort the catch while the notification argument was
  // being built, so no notification was sent and the accessor's error surfaced
  // in place of the original. Each is asserted at the MOCKED processor
  // rejection boundary; none of this establishes what real Bull persists.
  // ---------------------------------------------------------------------

  const failUploadWith = (failure) =>
    mockUpload.mockImplementationOnce(() => ({ promise: async () => { throw failure; } }));

  test('an ordinary error with no diagnostic code is notified with the identifier alone', async () => {
    const failure = new Error(SENTINEL);
    failUploadWith(failure);

    const rejection = await rejectionOf(runV1());
    expect(rejection).not.toBe(failure);
    expectProtected(rejection, 'UNRECOGNIZED');
    expect(rejection.message).not.toContain(SENTINEL);

    expect(mockUpload).toHaveBeenCalledTimes(1);               // POSITIVE CONTROL
    expect(captured.error.map((a) => a[0]).join('\u0000')).toContain('UNRECOGNIZED');
    const call = sockets.emitExportFailed.mock.calls[0];
    expect(sockets.emitExportFailed).toHaveBeenCalledTimes(1);
    expect(call).toHaveLength(1);
    expect(call[0]).toBe('job-1');
    expect(sockets.emitExportComplete).not.toHaveBeenCalled();
    expect(listWorkspaces()).toHaveLength(0);
    expect(everythingLogged()).not.toContain(SENTINEL);
  });

  test('a code getter that throws on every read is contained at the one diagnostic read', async () => {
    let reads = 0;
    const failure = new Error(SENTINEL);
    Object.defineProperty(failure, 'code', {
      configurable: true,
      get() { reads += 1; throw new Error('GETTER-ALWAYS-THROWS'); },
    });
    failUploadWith(failure);

    // Before D8-11I this aborted the catch at argument construction: no
    // notification, and the getter's error replaced the original. D8-13B now
    // rejects with the protected value, and the read count is still exactly one.
    const rejection = await rejectionOf(runV1());
    expect(rejection).not.toBe(failure);
    expectProtected(rejection, 'UNRECOGNIZED');
    expect(rejection.message).not.toContain('GETTER-ALWAYS-THROWS');

    expect(reads).toBe(1);                                      // POSITIVE CONTROL
    expect(captured.error.map((a) => a[0]).join('\u0000')).toContain('UNRECOGNIZED');
    expect(listWorkspaces()).toHaveLength(0);
    expect(sockets.emitExportFailed).toHaveBeenCalledTimes(1);
    expect(sockets.emitExportFailed.mock.calls[0]).toHaveLength(1);
    expect(sockets.emitExportComplete).not.toHaveBeenCalled();
    expect(everythingLogged()).not.toContain('GETTER-ALWAYS-THROWS');
  });

  test('a throwing message getter is never read through the failure path', async () => {
    let messageReads = 0;
    const failure = new Error('placeholder');
    Object.defineProperty(failure, 'message', {
      configurable: true,
      get() { messageReads += 1; throw new Error('MESSAGE-GETTER-THREW'); },
    });
    failure.code = 'CONFIG_MISSING';
    failUploadWith(failure);

    // rejectionOf catches without reading any property of the thrown value, and
    // every assertion below inspects the PROTECTED rejection instead, so the
    // hostile getter is never invoked to prove its own absence. A toThrow
    // matcher would invoke it and defeat the count.
    const rejection = await rejectionOf(runV1());
    expect(rejection).not.toBe(failure);
    expectProtected(rejection, 'CONFIG_MISSING');

    expect(messageReads).toBe(0);                               // POSITIVE CONTROL
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(captured.error.map((a) => a[0]).join('\u0000')).toContain('CONFIG_MISSING');
    expect(sockets.emitExportFailed).toHaveBeenCalledTimes(1);
    expect(sockets.emitExportFailed.mock.calls[0]).toHaveLength(1);
    expect(sockets.emitExportComplete).not.toHaveBeenCalled();
    expect(listWorkspaces()).toHaveLength(0);
    expect(everythingLogged()).not.toContain('MESSAGE-GETTER-THREW');
  });

  test.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'a bare string rejection'],
    // D8-13F -- a thrown PLAIN OBJECT: not null, not an Error, not an array and
    // not a string, carrying an unapproved diagnostic code, a synthetic message,
    // a synthetic stack and a synthetic nested original. Its literals are inline
    // because the S_* sentinels below this table are not yet initialized when
    // these rows are evaluated.
    ['a plain object', {
      code: 'SENTINEL-OBJECT-CODE-6d3f9a',
      message: 'SENTINEL-OBJECT-MESSAGE-2e8b5c',
      stack: 'Error: SENTINEL-OBJECT-MESSAGE-2e8b5c\n    at SENTINEL-OBJECT-STACK-7a1d4e (/sentinel/not/a/real/path/object.js:1:1)',
      originalError: { message: 'SENTINEL-OBJECT-NESTED-9f0c2b' },
    }],
  ])('%s becomes the protected failure at the mocked boundary and still notifies', async (_label, thrown) => {
    mockUpload.mockImplementationOnce(() => ({ promise: async () => { throw thrown; } }));

    // D8-13B -- whatever was thrown, Bull is now handed an ordinary Error with
    // the fixed sentence, so a bare string, a null and an undefined all reach
    // the queue as the same protected representation. Still asserted at the
    // MOCKED boundary only: real Bull behaviour is NOT established here.
    const rejection = await rejectionOf(runV1());
    expect(rejection).not.toBe(thrown);
    expectProtected(rejection, 'UNRECOGNIZED');
    if (typeof thrown === 'string') expect(rejection.message).not.toContain(thrown);
    // D8-13F -- a string could only leak through the message; an object carries a
    // code, a message, a stack and a nested original, and none of them may
    // survive. expectProtected above already pins the own-property set to
    // exactly stack, message and code, which is what establishes that
    // originalError and cause are absent -- not repeated here.
    if (thrown !== null && typeof thrown === 'object') {
      const surface = `${rejection.message}\u0000${rejection.stack}`;
      expect(surface).not.toContain(thrown.code);
      expect(surface).not.toContain(thrown.message);
      expect(surface).not.toContain('SENTINEL-OBJECT-STACK-7a1d4e');
      expect(surface).not.toContain(thrown.originalError.message);
      expect(everythingLogged()).not.toContain(thrown.message);
      expect(everythingLogged()).not.toContain(thrown.code);
    }

    expect(mockUpload).toHaveBeenCalledTimes(1);                // POSITIVE CONTROL
    expect(captured.error.map((a) => a[0]).join('\u0000')).toContain('UNRECOGNIZED');
    expect(sockets.emitExportFailed).toHaveBeenCalledTimes(1);
    expect(sockets.emitExportFailed.mock.calls[0]).toHaveLength(1);
    expect(sockets.emitExportComplete).not.toHaveBeenCalled();
    expect(listWorkspaces()).toHaveLength(0);
  });

  // ---------------------------------------------------------------------
  // D8-13B -- the protected rejection boundary. Only the categories the cases
  // above do not already exercise are added here: a provider STACK distinct
  // from the message, a stack ACCESSOR, a recognized WORKER refusal code, and
  // one fixture carrying every sensitive shape at once. Every sentinel below is
  // unmistakably synthetic; none is a real reference, path, URL or credential.
  // The signed-reference sentinel deliberately does NOT use a real presigned
  // parameter name: the repository guard treats that shape as a credential, and
  // a synthetic stand-in establishes the same category.
  // ---------------------------------------------------------------------

  const S_STACK = 'SENTINEL-PROVIDER-STACK-4b81e2';
  const S_KEY = 'exports/SENTINEL-NOT-AN-EPISODE/SENTINEL-NOT-AN-INSTANCE/SENTINEL.mp4';
  const S_SIGNED = 'https://sentinel-not-a-bucket.example.invalid/SENTINEL.mp4?SENTINEL-SIGNATURE-PARAM=SENTINELSIG';
  const S_PATH = '/sentinel/not/a/real/path/frames';
  const S_NESTED = 'SENTINEL-NESTED-ORIGINAL-9c0d7a';

  test('a provider stack distinct from the message reaches neither the message nor the stack', async () => {
    const failure = new Error(SENTINEL);
    failure.stack = `Error: ${SENTINEL}\n    at ${S_STACK} (${S_PATH}/renderer.js:1:1)`;
    failUploadWith(failure);

    const rejection = expectProtected(await rejectionOf(runV1()), 'UNRECOGNIZED');
    expect(rejection.stack).not.toContain(S_STACK);
    expect(rejection.stack).not.toContain(S_PATH);
    expect(rejection.stack).not.toContain(SENTINEL);
    // The assigned stack names no frame and no file at all.
    expect(rejection.stack).not.toContain('    at ');
    expect(rejection.stack).not.toContain('.js');

    expect(mockUpload).toHaveBeenCalledTimes(1);                // POSITIVE CONTROL
    expect(everythingLogged()).not.toContain(S_STACK);
    expect(listWorkspaces()).toHaveLength(0);
  });

  test.each([
    ['throwing', () => { throw new Error('STACK-GETTER-THREW'); }],
    ['observable', () => S_STACK],
  ])('a %s stack getter is never read through the failure path', async (_label, impl) => {
    let stackReads = 0;
    const failure = new Error(SENTINEL);
    Object.defineProperty(failure, 'stack', {
      configurable: true,
      get() { stackReads += 1; return impl(); },
    });
    failUploadWith(failure);

    const rejection = await rejectionOf(runV1());
    expect(rejection).not.toBe(failure);
    expectProtected(rejection, 'UNRECOGNIZED');

    // POSITIVE CONTROL -- the fixture reached the boundary, and the worker read
    // its stack zero times. Bull WOULD read it (bull/lib/job.js:590); that this
    // suite does not is what keeps the count meaningful here.
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(stackReads).toBe(0);
    expect(everythingLogged()).not.toContain('STACK-GETTER-THREW');
    expect(everythingLogged()).not.toContain(S_STACK);
    expect(listWorkspaces()).toHaveLength(0);
  });

  test('a recognized worker refusal code is carried by the protected failure', async () => {
    const failure = new Error(SENTINEL);
    failure.code = 'REFERENCE_UNRETRIEVABLE';
    failUploadWith(failure);

    // A WORKER_REFUSALS member, not a shared-authorizer one: both vocabularies
    // are honoured by the one guarded reader, and neither is duplicated.
    const rejection = expectProtected(await rejectionOf(runV1()), 'REFERENCE_UNRETRIEVABLE');
    expect(rejection.message).not.toContain(SENTINEL);

    expect(mockUpload).toHaveBeenCalledTimes(1);                // POSITIVE CONTROL
    expect(captured.error.map((a) => a[0]).join('\u0000')).toContain('REFERENCE_UNRETRIEVABLE');
    expect(listWorkspaces()).toHaveLength(0);
  });

  test('every sensitive shape at once is dropped from the protected failure', async () => {
    const nested = new Error(S_NESTED);
    const failure = new Error(`${SENTINEL} ${S_KEY} ${S_SIGNED}`);
    failure.stack = `Error: ${SENTINEL}\n    at ${S_PATH}/renderer.js:1:1`;
    failure.code = 'SENTINEL-PROVIDER-CODE';
    failure.$response = { Error: { Code: 'SENTINEL-PROVIDER-CODE', Message: SENTINEL } };
    failure.originalError = nested;
    failure.config = { url: S_SIGNED, headers: { Authorization: 'Bearer SENTINEL-NOT-A-TOKEN' } };
    failure.Key = S_KEY;
    failUploadWith(failure);

    const rejection = expectProtected(await rejectionOf(runV1()), 'UNRECOGNIZED');

    // Read the PROTECTED value only. Each sentinel is checked against both the
    // message and the assigned stack, which together are everything Bull reads.
    const exposed = `${rejection.message}\u0000${rejection.stack}`;
    for (const sentinel of [SENTINEL, S_STACK, S_KEY, S_SIGNED, S_PATH, S_NESTED,
      'SENTINEL-PROVIDER-CODE', 'SENTINEL-NOT-A-TOKEN', 'SENTINEL-SIGNATURE-PARAM']) {
      expect(exposed).not.toContain(sentinel);
    }
    // No arbitrary original property survived, by name: the own-property set is
    // asserted exactly in expectProtected, and these are named for legibility.
    for (const name of ['$response', 'originalError', 'config', 'Key', 'cause']) {
      expect(Object.prototype.hasOwnProperty.call(rejection, name)).toBe(false);
    }
    expect(rejection.originalError).toBeUndefined();

    expect(mockUpload).toHaveBeenCalledTimes(1);                // POSITIVE CONTROL
    expect(everythingLogged()).not.toContain(S_SIGNED);
    expect(everythingLogged()).not.toContain(S_KEY);
    expect(sockets.emitExportFailed).toHaveBeenCalledTimes(1);
    expect(sockets.emitExportFailed.mock.calls[0]).toHaveLength(1);
    expect(sockets.emitExportComplete).not.toHaveBeenCalled();
    expect(listWorkspaces()).toHaveLength(0);
  });

  test('progress notification arguments are unchanged by this round', async () => {
    // This describe's beforeEach clears the completion and failure doubles but
    // NOT the progress one, and the root config leaves clearMocks false, so
    // mock.calls accumulates across every case here -- including the case above
    // that deliberately supplies a toString-bearing object as the Bull job id to
    // prove the worker forwards an identifier without coercing it. Attribute the
    // calls to THIS invocation by taking a boundary first, rather than clearing
    // shared state: the earlier calls are another case's evidence, not noise.
    const progressCallStart = sockets.emitExportProgress.mock.calls.length;

    await runV1();

    const invocationProgressCalls = sockets.emitExportProgress.mock.calls.slice(progressCallStart);

    // POSITIVE CONTROL -- this invocation really did reach the progress emitter,
    // so the loop below cannot pass over an empty collection. The boundary is
    // not a filter on identifier or payload shape: every call this invocation
    // made is asserted, so a wrong one cannot hide.
    expect(invocationProgressCalls.length).toBeGreaterThan(0);

    for (const call of invocationProgressCalls) {
      expect(call).toHaveLength(2);
      expect(call[0]).toBe('job-1');
      expect(Object.keys(call[1]).sort()).toEqual(['message', 'percent', 'stage']);
    }
  });

});
