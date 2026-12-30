/**
 * D8-10A — creation-time export instance binding.
 *
 * The worker and the shared retrieval authorizer have required a stored version 1
 * binding since D8-9A, but nothing CREATED one: addExportJob queued job data with
 * no bindingVersion and no exportInstanceId, so every new job fell through to the
 * conditional legacy path. These tests cover the creation boundary itself.
 *
 * Nothing real is constructed. Bull is a double, Redis configuration is a stub,
 * and the queue module is loaded with jest.requireActual because tests/setup.js
 * replaces the whole queue module globally -- this suite needs the real one.
 */
const added = [];
const mockAdd = jest.fn(async (name, data, opts) => {
  added.push({ name, data, opts });
  return { id: '41', data };
});
jest.mock('bull', () => jest.fn().mockImplementation(() => ({
  on: jest.fn(),
  process: jest.fn(),
  add: (...a) => mockAdd(...a),
})));
jest.mock('../../../src/config/redis', () => ({ redisConfig: {} }));

const crypto = require('crypto');
// Not require(): tests/setup.js mocks this module for every suite.
const queue = jest.requireActual('../../../src/queues/videoQueue');

// Canonical lowercase version 4: the variant nibble is 8, 9, a or b.
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const DATA = Object.freeze({
  episodeId: '7f1c2b4e-9d3a-4c15-8e6f-0a1b2c3d4e5f',
  compositionId: 'comp-9',
  format: 'mp4',
  resolution: '1920x1080',
  quality: 'high',
  userId: 'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f',
  platform: { platform: 'youtube', width: 1920, height: 1080 },
  timelineData: null,
});

const lastJob = () => added[added.length - 1];

beforeEach(() => {
  added.length = 0;
  // mockReset, not mockClear: a queued mockImplementationOnce would survive a
  // clear and leak into the next test, which is a test-order dependency.
  mockAdd.mockReset();
  mockAdd.mockImplementation(async (name, data, opts) => {
    added.push({ name, data, opts });
    return { id: '41', data };
  });
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

// --- server-owned creation evidence ----------------------------------------

describe('1 — server-owned creation evidence', () => {
  test('a new export job carries an integer binding version of exactly 1', async () => {
    await queue.addExportJob({ ...DATA });

    expect(lastJob().data.bindingVersion).toBe(1);
    expect(Number.isInteger(lastJob().data.bindingVersion)).toBe(true);
    // Not the string '1', and not a truthy stand-in.
    expect(typeof lastJob().data.bindingVersion).toBe('number');
    expect(queue.BINDING_VERSION_1).toBe(1);
  });

  test('a new export job carries a canonical lowercase version 4 instance identifier', async () => {
    await queue.addExportJob({ ...DATA });

    const id = lastJob().data.exportInstanceId;
    expect(typeof id).toBe('string');
    expect(id).toMatch(UUID_V4);
    expect(id).toBe(id.toLowerCase());
    expect(id).toHaveLength(36);
  });

  test('the identifier is generated exactly once per creation invocation', async () => {
    const gen = jest.spyOn(crypto, 'randomUUID');

    await queue.addExportJob({ ...DATA });

    expect(gen).toHaveBeenCalledTimes(1);
    expect(lastJob().data.exportInstanceId).toBe(gen.mock.results[0].value);
  });

  test('the identifier comes from the generator, not from any job input', async () => {
    const FIXTURE = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
    jest.spyOn(crypto, 'randomUUID').mockReturnValue(FIXTURE);

    await queue.addExportJob({ ...DATA });

    expect(lastJob().data.exportInstanceId).toBe(FIXTURE);
    // And it is none of the inputs it could have been derived from.
    expect(FIXTURE).not.toBe(DATA.episodeId);
    expect(FIXTURE).not.toBe(DATA.userId);
    expect(lastJob().data.exportInstanceId).not.toBe(lastJob().data.createdAt);
  });

  test('separate creation invocations receive distinct identifiers', async () => {
    const A = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
    const B = 'f0e1d2c3-b4a5-4968-9a7b-6c5d4e3f2a1b';
    jest.spyOn(crypto, 'randomUUID').mockReturnValueOnce(A).mockReturnValueOnce(B);

    await queue.addExportJob({ ...DATA });
    await queue.addExportJob({ ...DATA });

    expect(added).toHaveLength(2);
    expect(added[0].data.exportInstanceId).toBe(A);
    expect(added[1].data.exportInstanceId).toBe(B);
    expect(added[0].data.exportInstanceId).not.toBe(added[1].data.exportInstanceId);
  });

  test('identical episode, user, clock and settings do not force the same identifier', async () => {
    // The recorded clock value is pinned, so createdAt is byte-identical across
    // both invocations and cannot be what distinguishes them.
    const FIXED = '2026-12-25T00:00:00.000Z';
    jest.spyOn(Date.prototype, 'toISOString').mockReturnValue(FIXED);

    await queue.addExportJob({ ...DATA });
    await queue.addExportJob({ ...DATA });

    expect(added[0].data.createdAt).toBe(FIXED);
    expect(added[1].data.createdAt).toBe(added[0].data.createdAt);
    expect(added[0].data.episodeId).toBe(added[1].data.episodeId);
    expect(added[0].data.userId).toBe(added[1].data.userId);
    // Same episode, same user, same clock, same settings -- different instance.
    expect(added[0].data.exportInstanceId).not.toBe(added[1].data.exportInstanceId);
    expect(added[0].data.exportInstanceId).toMatch(UUID_V4);
    expect(added[1].data.exportInstanceId).toMatch(UUID_V4);
  });
});

// --- caller input cannot reach the stored requirement -----------------------

describe('2 — caller-owned versus server-owned', () => {
  const OWNED = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

  test.each([
    ['a plausible version', { bindingVersion: 2 }],
    ['version zero', { bindingVersion: 0 }],
    ['a string version', { bindingVersion: '1' }],
    ['a null version', { bindingVersion: null }],
    ['an object version', { bindingVersion: { v: 1 } }],
  ])('caller %s cannot override the server-owned binding version', async (_label, over) => {
    await queue.addExportJob({ ...DATA, ...over });

    expect(lastJob().data.bindingVersion).toBe(1);
  });

  test.each([
    ['another canonical identifier', { exportInstanceId: 'f0e1d2c3-b4a5-4968-9a7b-6c5d4e3f2a1b' }],
    ['an empty string', { exportInstanceId: '' }],
    ['null', { exportInstanceId: null }],
    ['a number', { exportInstanceId: 7 }],
    ['an array', { exportInstanceId: ['f0e1d2c3-b4a5-4968-9a7b-6c5d4e3f2a1b'] }],
    ['a path fragment', { exportInstanceId: '../../elsewhere' }],
  ])('caller %s cannot override the server-owned instance identifier', async (_label, over) => {
    jest.spyOn(crypto, 'randomUUID').mockReturnValue(OWNED);

    await queue.addExportJob({ ...DATA, ...over });

    expect(lastJob().data.exportInstanceId).toBe(OWNED);
  });

  test('a partial caller binding cannot produce a partial stored requirement', async () => {
    jest.spyOn(crypto, 'randomUUID').mockReturnValue(OWNED);

    // Version without an identifier, then an identifier without a version: each
    // would be an incomplete binding if caller input reached the stored record.
    await queue.addExportJob({ ...DATA, bindingVersion: 1 });
    await queue.addExportJob({ ...DATA, exportInstanceId: 'f0e1d2c3-b4a5-4968-9a7b-6c5d4e3f2a1b' });

    for (const entry of added) {
      expect(entry.data.bindingVersion).toBe(1);
      expect(entry.data.exportInstanceId).toBe(OWNED);
    }
  });

  test('a caller-chosen job identifier is refused, not honoured and not dropped', async () => {
    await expect(queue.addExportJob({ ...DATA }, { jobId: '41' }))
      .rejects.toThrow('An export job identifier is assigned by the queue, not by the caller');
    await expect(queue.addExportJob({ ...DATA }, { jobId: '41' }))
      .rejects.toMatchObject({ code: 'EXPORT_JOB_ID_UNASSIGNABLE' });
  });

  test.each([
    ['an explicit undefined', { jobId: undefined }],
    ['a numeric identifier', { jobId: 7 }],
    ['an empty identifier', { jobId: '' }],
    ['an identifier beside legitimate options', { priority: 5, jobId: 'x' }],
  ])('a caller job identifier as %s is refused and queues nothing', async (_label, opts) => {
    await expect(queue.addExportJob({ ...DATA }, opts)).rejects.toThrow(/assigned by the queue/);

    expect(mockAdd).not.toHaveBeenCalled();
    expect(added).toHaveLength(0);
  });

  test('neither the caller data object nor the caller options object is mutated', async () => {
    const data = { ...DATA, priority: 3 };
    const options = { attempts: 5, priority: 9 };
    const dataBefore = JSON.stringify(data);
    const optionsBefore = JSON.stringify(options);

    await queue.addExportJob(data, options);

    expect(JSON.stringify(data)).toBe(dataBefore);
    expect(JSON.stringify(options)).toBe(optionsBefore);
    expect('bindingVersion' in data).toBe(false);
    expect('exportInstanceId' in data).toBe(false);
    // The queued record is a separate object from the caller's.
    expect(lastJob().data).not.toBe(data);
    expect(lastJob().opts).not.toBe(options);
  });
});

// --- nothing that already worked is disturbed -------------------------------

describe('3 — existing behaviour preserved', () => {
  test('the existing job name is unchanged', async () => {
    await queue.addExportJob({ ...DATA });

    expect(lastJob().name).toBe('export-video');
    expect(mockAdd).toHaveBeenCalledTimes(1);
  });

  test('every existing job-data field is still queued, unaltered', async () => {
    await queue.addExportJob({ ...DATA });

    for (const [key, value] of Object.entries(DATA)) {
      expect(lastJob().data[key]).toEqual(value);
    }
    // Exactly the original keys plus the three server-owned ones.
    expect(Object.keys(lastJob().data).sort())
      .toEqual([...Object.keys(DATA), 'createdAt', 'bindingVersion', 'exportInstanceId'].sort());
  });

  test('the existing creation timestamp behaviour is preserved', async () => {
    await queue.addExportJob({ ...DATA });

    const { createdAt } = lastJob().data;
    expect(typeof createdAt).toBe('string');
    expect(createdAt).toBe(new Date(createdAt).toISOString());
    expect(Number.isNaN(Date.parse(createdAt))).toBe(false);
  });

  test('the existing priority derivation from job data is preserved', async () => {
    await queue.addExportJob({ ...DATA });
    expect(lastJob().opts.priority).toBe(0);

    await queue.addExportJob({ ...DATA, priority: 7 });
    expect(lastJob().opts.priority).toBe(7);
  });

  test('supported queue options still pass through, and still override priority', async () => {
    await queue.addExportJob({ ...DATA, priority: 1 }, {
      attempts: 5,
      backoff: { type: 'fixed', delay: 100 },
      priority: 9,
      delay: 250,
      removeOnComplete: false,
    });

    expect(lastJob().opts).toEqual({
      attempts: 5,
      backoff: { type: 'fixed', delay: 100 },
      priority: 9,
      delay: 250,
      removeOnComplete: false,
    });
  });

  test('the queue.add return contract is preserved', async () => {
    const returned = { id: '99', data: { marker: true } };
    mockAdd.mockImplementationOnce(async () => returned);

    const job = await queue.addExportJob({ ...DATA });

    expect(job).toBe(returned);
    expect(job.id).toBe('99');
  });

  test('a queue.add rejection still propagates unchanged', async () => {
    const failure = new Error('Redis unavailable');
    failure.code = 'ECONNREFUSED';
    mockAdd.mockImplementationOnce(async () => { throw failure; });

    await expect(queue.addExportJob({ ...DATA })).rejects.toBe(failure);
    await expect(queue.addExportJob({ ...DATA })).resolves.toBeDefined();
  });

  test('creation performs exactly one queue operation and no storage operation', async () => {
    const gen = jest.spyOn(crypto, 'randomUUID');

    await queue.addExportJob({ ...DATA });

    // One add, one identifier, nothing else: no second queue call, no extra
    // Redis round trip beyond the add itself, no storage or external request.
    expect(mockAdd).toHaveBeenCalledTimes(1);
    expect(gen).toHaveBeenCalledTimes(1);
    expect(added).toHaveLength(1);
  });

  test('the module still exports its existing helpers', async () => {
    for (const name of ['videoQueue', 'addExportJob', 'getQueueStats', 'getExportJob',
      'cancelExportJob', 'cleanOldJobs', 'closeQueue']) {
      expect(queue[name]).toBeDefined();
    }
  });
});
