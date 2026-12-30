/**
 * D8-10C — the export binding lifecycle, end to end, with nothing real outside
 * the three implementations under test.
 *
 * Creation (D8-10A), processing (D8-9C) and retrieval authorization (D8-9A) have
 * each been validated ALONE. Nothing had ever run them as a chain, so the
 * agreement between them rested on reading three files side by side. Here the
 * ACTUAL addExportJob produces the job record, the ACTUAL worker processor
 * consumes exactly that record, and the ACTUAL authorizeExportObject judges
 * exactly the completion record the worker returned. No step hands the next a
 * reconstructed fixture.
 *
 * One Bull double serves both ends of the chain: its `add` captures what creation
 * really queued, and its `process` captures the real processor the worker really
 * registered. Everything beyond the three implementations -- Bull, Redis config,
 * S3, canvas, FFmpeg, HTTP asset fetches and the socket emitters -- is a double,
 * reusing the conventions already established in
 * tests/unit/queues/exportJobCreation.test.js and
 * tests/unit/workers/videoRendererJobArgs.test.js.
 *
 * NOT established here: real Bull persistence or retry, queue survival across a
 * restart, stalled-lock recovery, distributed-worker concurrency, real S3, real
 * signing, and the real mounted HTTP and socket transports. See the boundary
 * section at the end of this file.
 */
const os = require('os');
const path = require('path');
const fsSync = require('fs');
const crypto = require('crypto');

// Presence as well as value, so absence is restored as absence.
const SAVED_ENV = {};
for (const key of ['EXPORT_TEMP_DIR', 'S3_PROCESSED_VIDEOS_BUCKET', 'S3_PRIMARY_BUCKET']) {
  SAVED_ENV[key] = Object.prototype.hasOwnProperty.call(process.env, key)
    ? { present: true, value: process.env[key] }
    : { present: false };
}

// Created BY THIS EXECUTION and held by path, never read back from the mutable
// environment variable. The worker reads EXPORT_TEMP_DIR once, at module load,
// so this must be set before the requires below.
const TEMP_ROOT = fsSync.mkdtempSync(path.join(os.tmpdir(), 'export-lifecycle-'));
process.env.EXPORT_TEMP_DIR = TEMP_ROOT;
process.env.S3_PROCESSED_VIDEOS_BUCKET = 'prime-exports-fixture';
delete process.env.S3_PRIMARY_BUCKET;

const listWorkspaces = () => (fsSync.existsSync(TEMP_ROOT) ? fsSync.readdirSync(TEMP_ROOT) : []);
const clearWorkspaces = () => {
  for (const entry of listWorkspaces()) {
    fsSync.rmSync(path.join(TEMP_ROOT, entry), { recursive: true, force: true });
  }
};

afterAll(() => {
  fsSync.rmSync(TEMP_ROOT, { recursive: true, force: true });
  for (const [key, saved] of Object.entries(SAVED_ENV)) {
    if (saved.present) process.env[key] = saved.value;
    else delete process.env[key];
  }
});

// --- the one double that serves both ends of the chain ----------------------

const added = [];
const mockAdd = jest.fn(async (name, data, opts) => {
  added.push({ name, data, opts });
  return { id: '41', data };
});
const mockProcess = jest.fn();
jest.mock('bull', () => jest.fn().mockImplementation(() => ({
  on: jest.fn(),
  add: (...a) => mockAdd(...a),
  process: (...a) => mockProcess(...a),
})));
jest.mock('../../../src/config/redis', () => ({ redisConfig: {} }));
// tests/setup.js mocks the queue module for every suite, and the WORKER requires
// that same path. jest.requireActual would fix only this file's own require, so
// the worker would still have received the global double and registered its
// processor on a mock that is never constructed. Unmocking fixes both.
jest.unmock('../../../src/queues/videoQueue');

// --- the worker's external collaborators ------------------------------------

const mockCanvases = [];
jest.mock('canvas', () => ({
  createCanvas: (width, height) => {
    mockCanvases.push({ width, height });
    const ctx = new Proxy({}, {
      get: (target, prop) => {
        if (prop in target) return target[prop];
        if (prop === 'createLinearGradient') return () => ({ addColorStop: () => {} });
        return () => {};
      },
      set: (target, prop, value) => { target[prop] = value; return true; },
    });
    return { getContext: () => ctx, toBuffer: () => Buffer.from('png') };
  },
  loadImage: async () => ({ width: 100, height: 100 }),
}));
const mockFfmpegOutputs = [];
jest.mock('fluent-ffmpeg', () => () => {
  const handlers = {};
  const command = {
    input: () => command,
    inputOptions: () => command,
    outputOptions: () => command,
    on: (event, fn) => { handlers[event] = fn; return command; },
    save: (out) => {
      mockFfmpegOutputs.push(out);
      require('fs').writeFileSync(out, 'mp4');
      setImmediate(() => handlers.end && handlers.end());
    },
  };
  return command;
});
jest.mock('axios', () => ({ get: async () => ({ data: Buffer.from('img') }) }));
const mockUpload = jest.fn((params) => ({
  promise: async () => ({ Location: `https://${params.Bucket}.s3.amazonaws.com/${params.Key}` }),
}));
jest.mock('../../../src/config/aws', () => ({ s3: { upload: (...a) => mockUpload(...a) } }));
jest.mock('../../../src/sockets', () => ({
  emitExportProgress: jest.fn(), emitExportComplete: jest.fn(), emitExportFailed: jest.fn(),
}));

// --- the three implementations under test, loaded for real ------------------

const queue = require('../../../src/queues/videoQueue');
require('../../../src/workers/videoRenderer');
const processor = mockProcess.mock.calls[0][2];
const { authorizeExportObject, REFUSALS } = require('../../../src/services/exportStorageAuthorization');
const sockets = require('../../../src/sockets');

const BUCKET = 'prime-exports-fixture';
const EPISODE = '2f9a7c1d-4b6e-4a28-9f03-5c7d1e8b4a62';
const OTHER_EPISODE = '3e8b1a0c-7d62-4f19-9a45-1b2c3d4e5f60';
const USER = 'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const SCENE = {
  id: 'scene-1', title: 'Arrival', scene_number: 1, duration_seconds: 4,
  background_url: 'https://s3.example/bg.png',
  characters: [{ id: 'lala', imageUrl: 'https://s3.example/lala.png', position: { x: '50%', y: '50%' } }],
  ui_elements: [],
};

const SETTINGS = Object.freeze({
  scenes: [SCENE], userId: USER, platform: 'youtube',
  resolution: '1920x1080', quality: 'high', format: 'mp4',
});

// The ACTUAL creation function. What it queued is what comes back -- the test
// never writes bindingVersion, exportInstanceId or the episode namespace itself.
const createExport = async (over = {}) => {
  await queue.addExportJob({ episodeId: EPISODE, ...SETTINGS, ...over });
  return added[added.length - 1].data;
};

// The Bull job interface the processor needs. The harness supplies the id,
// progress and attempt metadata; it supplies NO binding evidence.
const jobFrom = (data, over = {}) => ({
  id: '41', data, opts: {}, attemptsMade: 0, progress: () => {}, ...over,
});

const env = () => ({ S3_PROCESSED_VIDEOS_BUCKET: BUCKET });
const uploadedKeys = () => mockUpload.mock.calls.map((c) => c[0].Key);
const outputDirs = () => mockFfmpegOutputs.map((out) => path.dirname(out));

beforeEach(() => {
  added.length = 0;
  mockAdd.mockReset();
  mockAdd.mockImplementation(async (name, data, opts) => {
    added.push({ name, data, opts });
    return { id: '41', data };
  });
  mockUpload.mockClear();
  mockCanvases.length = 0;
  mockFfmpegOutputs.length = 0;
  sockets.emitExportComplete.mockClear();
  sockets.emitExportFailed.mockClear();
  sockets.emitExportProgress.mockClear();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  // A known baseline, asserted rather than assumed.
  expect(listWorkspaces()).toHaveLength(0);
});
afterEach(() => {
  // Mocks first, so cleanup runs against the real fs.
  jest.restoreAllMocks();
  clearWorkspaces();
});

// --- the harness itself -----------------------------------------------------

describe('0 — the harness loads the real implementations', () => {
  test('the real queue module is under test, not the global double', async () => {
    // The global mock in tests/setup.js exports no BINDING_VERSION_1 and refuses
    // nothing; if it had leaked in, this suite would be testing a stub.
    expect(queue.BINDING_VERSION_1).toBe(1);
    await expect(queue.addExportJob({ episodeId: EPISODE, ...SETTINGS }, { jobId: '41' }))
      .rejects.toMatchObject({ code: 'EXPORT_JOB_ID_UNASSIGNABLE' });
    expect(typeof processor).toBe('function');
    expect(mockProcess.mock.calls[0][0]).toBe('export-video');
  });
});

// --- the primary chain ------------------------------------------------------

describe('1 — one genuine chain through creation, processing and authorization', () => {
  test('a created export is processed and its own completion record is authorized', async () => {
    // 1 -- the ACTUAL creation function states the requirement.
    const data = await createExport();
    expect(data.bindingVersion).toBe(1);
    expect(data.exportInstanceId).toMatch(UUID_V4);
    expect(data.episodeId).toBe(EPISODE);

    // 2 and 3 -- the ACTUAL worker consumes exactly that record.
    const result = await processor(jobFrom(data));
    expect(result.success).toBe(true);
    expect(result.exportInstanceId).toBe(data.exportInstanceId);
    expect(result.episodeId).toBe(data.episodeId);

    // 4 and 5 -- its own execution workspace and its own upload identifier,
    // neither of them the logical instance.
    expect(mockFfmpegOutputs).toHaveLength(1);
    const executionDir = path.basename(outputDirs()[0]);
    expect(executionDir).toMatch(UUID_V4);
    expect(executionDir).not.toBe(data.exportInstanceId);

    // 6 -- the upload collaborator received the version 1 object key.
    expect(mockUpload).toHaveBeenCalledTimes(1);
    const uploadedKey = uploadedKeys()[0];
    const prefix = `exports/${EPISODE}/${data.exportInstanceId}/`;
    expect(uploadedKey.startsWith(prefix)).toBe(true);
    const uploadId = uploadedKey.slice(prefix.length, -'.mp4'.length);
    expect(uploadId).toMatch(UUID_V4);
    expect(uploadId).not.toBe(executionDir);
    expect(uploadId).not.toBe(data.exportInstanceId);
    expect(mockUpload.mock.calls[0][0].Bucket).toBe(BUCKET);

    // 7, 8 and 9 -- the completion record retains the evidence, agrees with the
    // key actually uploaded, and its reference names that exact object.
    expect(result.objectKey).toBe(uploadedKey);
    expect(result.videoUrl).toBe(`https://${BUCKET}.s3.amazonaws.com/${uploadedKey}`);

    // 10 and 11 -- the ACTUAL authorizer, given the ACTUAL records.
    const authorized = authorizeExportObject({ data, returnvalue: result }, env());
    expect(authorized.ok).toBe(true);
    expect(authorized.bucket).toBe(BUCKET);
    expect(authorized.key).toBe(uploadedKey);
    expect(authorized.key).toBe(mockUpload.mock.calls[0][0].Key);
  });

  test('the object the authorizer judges is the worker return value itself', async () => {
    const data = await createExport();
    const result = await processor(jobFrom(data));

    // Identity, not equality: no fixture stands in for the completion record.
    const job = { data, returnvalue: result };
    expect(job.returnvalue).toBe(result);
    expect(job.data).toBe(data);
    expect(authorizeExportObject(job, env()).ok).toBe(true);
    // And the workspace was cleaned by the invocation that owned it.
    expect(listWorkspaces()).toHaveLength(0);
  });
});

// --- the same logical instance, processed again ------------------------------

describe('2 — repeated processing of one created record', () => {
  test('the logical instance survives while each invocation stays separate', async () => {
    const data = await createExport();

    const first = await processor(jobFrom(data));
    const second = await processor(jobFrom(data));

    // The stored requirement is untouched by processing.
    expect(data.bindingVersion).toBe(1);
    expect(first.exportInstanceId).toBe(data.exportInstanceId);
    expect(second.exportInstanceId).toBe(data.exportInstanceId);

    // Distinct execution workspaces and distinct uploads, in this scenario.
    expect(new Set(outputDirs()).size).toBe(2);
    expect(uploadedKeys()).toHaveLength(2);
    expect(uploadedKeys()[0]).not.toBe(uploadedKeys()[1]);
    expect(first.objectKey).not.toBe(second.objectKey);

    // Each record agrees with its own upload, and each is accepted against the
    // ORIGINAL creation requirement -- the same `data` object both times.
    expect(first.objectKey).toBe(uploadedKeys()[0]);
    expect(second.objectKey).toBe(uploadedKeys()[1]);
    const a = authorizeExportObject({ data, returnvalue: first }, env());
    const b = authorizeExportObject({ data, returnvalue: second }, env());
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    expect(a.key).toBe(first.objectKey);
    expect(b.key).toBe(second.objectKey);

    // Each invocation removed only what it owned.
    expect(listWorkspaces()).toHaveLength(0);
  });
});

// --- two exports of the same episode -----------------------------------------

describe('3 — one episode, two export instances', () => {
  const loadExport = async () => {
    const data = await createExport();
    const result = await processor(jobFrom(data));
    return { data, result };
  };

  test('both exports authorize their own object', async () => {
    const A = await loadExport();
    const B = await loadExport();

    expect(A.data.exportInstanceId).not.toBe(B.data.exportInstanceId);
    expect(A.data.episodeId).toBe(B.data.episodeId);

    // Positive controls: neither fixture is generally invalid.
    expect(authorizeExportObject({ data: A.data, returnvalue: A.result }, env()).ok).toBe(true);
    expect(authorizeExportObject({ data: B.data, returnvalue: B.result }, env()).ok).toBe(true);
  });

  test('neither export can be satisfied by the other export object', async () => {
    const A = await loadExport();
    const B = await loadExport();

    const AB = authorizeExportObject({ data: A.data, returnvalue: B.result }, env());
    const BA = authorizeExportObject({ data: B.data, returnvalue: A.result }, env());
    expect(AB.ok).toBe(false);
    expect(AB.code).toBe(REFUSALS.REFERENCE_CONFLICT);
    expect(BA.ok).toBe(false);
    expect(BA.code).toBe(REFUSALS.REFERENCE_CONFLICT);
  });

  test('the shared episode alone does not authorize the other object', async () => {
    const A = await loadExport();
    const B = await loadExport();

    // With B's own instance field removed, the only thing the two records still
    // share is the episode. The namespace rule refuses on the key alone.
    const stripped = { ...B.result };
    delete stripped.exportInstanceId;
    const refused = authorizeExportObject({ data: A.data, returnvalue: stripped }, env());
    expect(refused.ok).toBe(false);
    expect(refused.code).toBe(REFUSALS.NAMESPACE_MISMATCH);
  });
});

// --- one controlled conflict at a time ---------------------------------------

describe('4 — conflicting completion evidence against a real record', () => {
  let data;
  let result;
  let key;

  beforeEach(async () => {
    data = await createExport();
    result = await processor(jobFrom(data));
    key = result.objectKey;
  });

  test('the unmodified control is accepted', () => {
    expect(authorizeExportObject({ data, returnvalue: result }, env()).ok).toBe(true);
  });

  test.each([
    ['a conflicting logical instance',
      () => ({ d: data, r: { ...result, exportInstanceId: 'f0e1d2c3-b4a5-4968-9a7b-6c5d4e3f2a1b' } }),
      'REFERENCE_CONFLICT'],
    ['a conflicting episode',
      () => ({ d: data, r: { ...result, episodeId: OTHER_EPISODE } }),
      'EPISODE_DISAGREEMENT'],
    ['a completion key that disagrees with the reference',
      () => ({ d: data, r: { ...result, objectKey: `${key}x` } }),
      'COMPLETION_KEY_MISMATCH'],
    ['no completion key at all',
      () => { const r = { ...result }; delete r.objectKey; return { d: data, r }; },
      'COMPLETION_KEY_MISSING'],
    ['no stored reference at all',
      () => { const r = { ...result }; delete r.videoUrl; return { d: data, r }; },
      'REFERENCE_MISSING'],
    ['a reference under another field name only',
      () => { const r = { ...result, downloadUrl: result.videoUrl }; delete r.videoUrl; return { d: data, r }; },
      'COMPLETION_URL_MISSING'],
    ['two references that disagree',
      () => ({ d: data, r: { ...result, downloadUrl: `https://${BUCKET}.s3.amazonaws.com/${key}2` } }),
      'REFERENCE_CONFLICT'],
    ['a non-integer binding version',
      () => ({ d: { ...data, bindingVersion: 1.5 }, r: result }),
      'BINDING_VERSION_INVALID'],
    ['an unsupported binding version',
      () => ({ d: { ...data, bindingVersion: 2 }, r: result }),
      'BINDING_VERSION_UNSUPPORTED'],
    ['a requirement with no instance',
      () => { const d = { ...data }; delete d.exportInstanceId; return { d, r: result }; },
      'BINDING_INCOMPLETE'],
    ['a non-canonical instance',
      () => ({ d: { ...data, exportInstanceId: 'not-a-uuid' }, r: result }),
      'INSTANCE_INVALID'],
    ['an object outside the instance namespace',
      () => ({
        d: data,
        r: {
          ...result,
          objectKey: `exports/${EPISODE}/f0e1d2c3-b4a5-4968-9a7b-6c5d4e3f2a1b/${crypto.randomUUID()}.mp4`,
          videoUrl: `https://${BUCKET}.s3.amazonaws.com/exports/${EPISODE}/f0e1d2c3-b4a5-4968-9a7b-6c5d4e3f2a1b/${crypto.randomUUID()}.mp4`,
        },
      }),
      'NAMESPACE_MISMATCH'],
  ])('%s is refused', (_label, build, expected) => {
    const { d, r } = build();

    const refused = authorizeExportObject({ data: d, returnvalue: r }, env());

    expect(refused.ok).toBe(false);
    expect(refused.code).toBe(REFUSALS[expected]);
    // The control still passes, so the refusal is the conflict and not the fixture.
    expect(authorizeExportObject({ data, returnvalue: result }, env()).ok).toBe(true);
  });
});

// --- historical records and partial upgrades ---------------------------------

describe('5 — legacy compatibility and mixed-version records', () => {
  // HISTORICAL-RECORD SIMULATION. The creation function now always states a
  // version 1 requirement, so a record without one can no longer be produced by
  // it. The job DATA here is therefore built explicitly -- but the key, the
  // completion record and the refusal are still produced by the real worker and
  // the real authorizer.
  const legacyData = () => ({ episodeId: EPISODE, ...SETTINGS });

  test('a record that carried no requirement keeps the existing compatibility', async () => {
    const data = legacyData();
    expect('bindingVersion' in data).toBe(false);

    const result = await processor(jobFrom(data));

    // The worker takes the legacy branch: no binding evidence, legacy key shape.
    expect(result.objectKey).toBeUndefined();
    expect(result.exportInstanceId).toBeUndefined();
    expect(uploadedKeys()[0].startsWith(`exports/${EPISODE}/`)).toBe(true);

    const authorized = authorizeExportObject({ data, returnvalue: result }, env());
    expect(authorized.ok).toBe(true);
    expect(authorized.key).toBe(uploadedKeys()[0]);
  });

  test('a version 1 requirement is not satisfied by legacy-only evidence', async () => {
    // A real version 1 creation record, paired with a completion record produced
    // under the legacy branch: the object exists, but not in this instance's
    // namespace and with no completion key.
    const v1 = await createExport();
    const legacy = await processor(jobFrom(legacyData()));

    const refused = authorizeExportObject({ data: v1, returnvalue: legacy }, env());
    expect(refused.ok).toBe(false);
    expect(refused.code).toBe(REFUSALS.NAMESPACE_MISMATCH);
  });

  test.each([
    ['a version with no instance', (d) => { const x = { ...d }; delete x.exportInstanceId; return x; }],
    ['an instance with no version', (d) => { const x = { ...d }; delete x.bindingVersion; return x; }],
  ])('%s does not quietly fall back to legacy compatibility', async (_label, mangle) => {
    const data = await createExport();
    const result = await processor(jobFrom(data));

    const refused = authorizeExportObject({ data: mangle(data), returnvalue: result }, env());

    expect(refused.ok).toBe(false);
    expect(refused.code).toBe(REFUSALS.BINDING_INCOMPLETE);
  });
});

// --- transport boundaries, stated rather than assumed -------------------------

describe('6 — what this suite does and does not say about transports', () => {
  test('the worker notification carries the full reference; minimization is the transport layer', async () => {
    const data = await createExport();
    const result = await processor(jobFrom(data));

    // MEASURED: what the worker hands the emitter. It is the whole stored
    // reference, which names the bucket, the episode, the instance and the
    // upload -- which is why D8-11I stopped handing it to a notification that
    // discarded it, while leaving the internal record untouched.
    expect(sockets.emitExportComplete).toHaveBeenCalledTimes(1);
    const completeCall = sockets.emitExportComplete.mock.calls[0];
    // D8-11I: the notification carries the job identifier alone. The storage
    // reference it used to carry lives on in the INTERNAL record below, which is
    // what the shared authorizer screened and what retrieval needs.
    expect(completeCall).toHaveLength(1);
    expect(completeCall[0]).toBe('41');
    expect(result.videoUrl).toContain(result.objectKey);

    // What that does NOT establish: this is a MOCKED emitter. What the real
    // mounted socket implementation delivers to a client, and what the real HTTP
    // download and file routes return, are covered by their own accepted
    // records (D8-9E A), not by this suite. Integrated transport acceptance
    // across the real socket server and the real mounted routes remains open.
    expect(sockets.emitExportFailed).not.toHaveBeenCalled();
  });
});
