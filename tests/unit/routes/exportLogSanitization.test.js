// ============================================================================
// Export logs name nothing that identifies the material — and the protected
// export stream keeps its transport exactly as it was.
//
// A log line is a record that outlives the request. A bucket, a storage key, a
// file name, a signed URL or a provider's own error message written into one is
// the protected reference itself, written down somewhere nobody is auditing --
// and an export file name is whatever the job recorded, not a fixed string.
//
// Seven sites are corrected (D8-2D O2, extended by D8-2E §7 and D8-2I §4):
// the presigned download log, the presigning failure, the streaming log, the
// metadata-read failure, the stream failure, the download handler's catch, and
// the file handler's OUTER catch. Each test below drives the real handler to
// reach one of them and reads back everything the console was given.
//
// The outer catch is reached on purpose, by a controlled failure of the
// getObject stream construction -- NOT by the Unicode filename defect below,
// which reaches the same catch for an unrelated reason and would make this
// suite pass without proving anything about logging.
//
// Provider error CODES are omitted, not allowlisted: nothing establishes that
// every code an SDK can emit is free of context.
//
// Mocked: the queue, the database handle, S3 and aws-sdk. No real storage, no
// real signing, no provider call, no media binary detection and no media
// execution. Supertest binds an ephemeral loopback listener and speaks real
// HTTP to it, and the stream below is an in-process Node readable.
// ============================================================================

const express = require('express');
const request = require('supertest');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
// The guard's own registry and state, exactly as tests/unit/services/rawClipSource.test.js
// uses them from a Jest suite. No Vitest adapter is involved.
const { trustTestServer } = require('../../networkGuard/registry');
const guardCore = require('../../networkGuard/core');
const SELF = 'tests/unit/routes/exportLogSanitization.test.js';

// What must never appear in a log line.
const BUCKET = 'prime-studios-secret-bucket';
// The episodes.id column is a UUID, so a real stored job carries a UUID here --
// the decimal '4242' this fixture used before is not an episode identifier and
// cannot exercise the episode-specific namespace (D8-7F). The DECIMAL EXPORT
// JOB identifier contract is independent and is kept as it was in section 13.
const EPISODE = '7f1c2b4e-9d3a-4c15-8e6f-0a1b2c3d4e5f';
// The namespace the ONLY producer writes to: videoRenderer's uploadToS3 builds
// `exports/${episodeId}/${timestamp}.mp4`. The shared storage authorization
// decision signs nothing outside THAT EPISODE's own namespace (D8-7F), so a
// fixture outside it is refused rather than signed.
const KEY = `exports/${EPISODE}/1766620800000-lala-s01e01-final-cut.mp4`;
// ASCII-safe, because the paths below must actually be reached. A non-ASCII
// name cannot be put in Content-Disposition by the current implementation at
// all -- see the KNOWN DEFECT section at the end, which keeps that coverage.
const FILE_NAME = 'Lala S01E01 final cut.mp4';
const UNICODE_FILE_NAME = 'Lala S01E01 — final cut.mp4';   // em dash, U+2014
// A provider's own words, planted so the outer catch can be checked for them.
const PROVIDER_DETAIL = 'ProviderSaidSomethingDetailedAboutTheBucket';
const RAW_URL = `https://${BUCKET}.s3.amazonaws.com/${KEY}`;
const SIGNED = `https://${BUCKET}.s3.amazonaws.com/${KEY}?X-Amz-Signature=deadbeef`;
const BODY = Buffer.from('an export file, not really a video');
const SECRETS = [BUCKET, KEY, FILE_NAME, UNICODE_FILE_NAME, PROVIDER_DETAIL, 'X-Amz-Signature', 'deadbeef'];

// The shared decision authorizes only the EXPLICITLY CONFIGURED export bucket,
// read from the existing variables per request. The fixture bucket is made the
// configured one for this suite, and restored afterwards, so the success paths
// below are reached and an unapproved bucket is a deliberate case rather than
// an accident of this machine's configuration.
const REAL_EXPORT_BUCKET_ENV = {
  S3_PROCESSED_VIDEOS_BUCKET: process.env.S3_PROCESSED_VIDEOS_BUCKET,
  S3_PRIMARY_BUCKET: process.env.S3_PRIMARY_BUCKET,
};
beforeAll(() => {
  process.env.S3_PROCESSED_VIDEOS_BUCKET = BUCKET;
  delete process.env.S3_PRIMARY_BUCKET;
});
afterAll(() => {
  for (const [k, v] of Object.entries(REAL_EXPORT_BUCKET_ENV)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const mockJob = { value: null };
const mockPresign = jest.fn(async () => SIGNED);
const mockHeadObject = jest.fn(() => ({ promise: async () => ({ ContentLength: BODY.length }) }));
const mockGetObjectArgs = [];
const mockCreateReadStream = jest.fn(() => Readable.from([BODY]));

// Authenticated ADMIN by default, exactly as before; the two flags let a single
// test take that away. These doubles mirror the real middleware's ANSWERS so the
// route's own ordering can be exercised -- they are not the real implementation
// and prove nothing about src/middleware/auth.js itself.
const mockAuthState = { user: { id: 'u1' }, admin: true };
jest.mock('../../../src/middleware/auth', () => ({
  requireAuth: (req, res, next) => {
    if (!mockAuthState.user) return res.status(401).json({ error: 'Unauthorized' });
    req.user = mockAuthState.user;
    return next();
  },
  authorize: () => (req, res, next) => (
    mockAuthState.admin ? next() : res.status(403).json({ error: 'Forbidden' })
  ),
}));
jest.mock('../../../src/models', () => ({ sequelize: { query: jest.fn(async () => [[]]) } }));
jest.mock('../../../src/config/database', () => ({}));
jest.mock('../../../src/queues/videoQueue', () => ({
  // The real module exports isQueueEnabled; the gate in export.js and the
  // guard in videoRenderer.js both call it, so the double must provide it.
  isQueueEnabled: jest.fn(() => true),
  addExportJob: jest.fn(async () => ({ id: 'job-1' })),
  getExportJob: jest.fn(async () => mockJob.value),
  getQueueStats: jest.fn(async () => ({})),
  cancelExportJob: jest.fn(async () => true),
  videoQueue: {
    getJobs: jest.fn(async () => []),
    // The list route calls these four, not getJobs. Before they existed the
    // route threw on the first call and every list test reached the same fixed
    // 500 - which is why the list-failure test below now rejects one of THESE.
    getWaiting: jest.fn(async () => []),
    getActive: jest.fn(async () => []),
    getCompleted: jest.fn(async () => []),
    getFailed: jest.fn(async () => []),
  },
}));
// The POST route calls this before anything else it logs; mocked so its
// refusal log (site 1 of 8) can be reached without a scene fixture.
const mockSyncBeatScenes = jest.fn(async () => ({ outcome: 'ok', warnings: [] }));
jest.mock('../../../src/services/beatScenesService', () => ({
  syncBeatScenesQuietly: (...a) => mockSyncBeatScenes(...a),
}));
jest.mock('../../../src/services/S3Service', () => ({ getPreSignedUrl: (...a) => mockPresign(...a) }));
jest.mock('aws-sdk', () => ({
  S3: jest.fn(() => ({
    headObject: (...a) => mockHeadObject(...a),
    getObject: (args) => { mockGetObjectArgs.push(args); return { createReadStream: (...a) => mockCreateReadStream(...a) }; },
  })),
  config: { update: jest.fn() },
}));

const queue = require('../../../src/queues/videoQueue');
const models = require('../../../src/models');

const app = express();
app.use(express.json());
app.use('/api/v1', require('../../../src/routes/export'));

/** Everything the console was told, as one searchable string. */
let spies;
const consoleText = () => spies
  .flatMap((spy) => spy.mock.calls)
  .map((args) => args.map((a) => {
    if (a instanceof Error) return `${a.name}: ${a.message}\n${a.stack}`;
    if (typeof a === 'object' && a !== null) { try { return JSON.stringify(a); } catch (e) { return String(a); } }
    return String(a);
  }).join(' '))
  .join('\n');

/**
 * The POST route's reads, answered by WHAT THEY ASK FOR rather than by the
 * order they arrive in: scene_plans is tested before scenes, because the
 * omitted-beats query joins scenes as well. Each test below overrides one
 * branch of this, so none of them depends on a call sequence.
 */
const EPISODE_ROW = { id: 4242, title: 'Ep', episode_number: 1, show_id: 1 };
const SCENE_ROW = { id: 9, title: 'A scene', scene_number: 1, duration_seconds: 5 };
const postReads = { omitted: [], timeline: [] };
const answerQuery = async (sql) => {
  const text = String(sql);
  if (text.includes('FROM episodes')) return [[EPISODE_ROW]];
  if (text.includes('FROM scene_plans')) return [postReads.omitted];
  if (text.includes('FROM timeline_data')) {
    if (postReads.timeline === 'throw') throw new Error(`relation timeline_data does not exist: ${PROVIDER_DETAIL}`);
    return [postReads.timeline];
  }
  if (text.includes('FROM scenes')) return [[SCENE_ROW]];
  return [[]];
};

const exportBody = { platform: 'youtube', quality: '1080p', format: 'mp4' };

const completedJob = (fileName = FILE_NAME) => ({
  id: 'job-1',
  // A real job carries the episode identifier the worker built its key from;
  // the authorization decision requires it and never falls back to the general
  // exports/ namespace without it.
  data: { format: 'mp4', episodeId: EPISODE },
  returnvalue: { s3Url: RAW_URL, fileName, episodeId: EPISODE },
  getState: async () => 'completed',
});

/** A readable that fails instead of producing anything. */
const failingStream = (err) => {
  const s = new Readable({ read() { this.destroy(err); } });
  return s;
};

beforeEach(() => {
  mockAuthState.user = { id: 'u1' };
  mockAuthState.admin = true;
  mockJob.value = completedJob();
  mockGetObjectArgs.length = 0;
  mockSyncBeatScenes.mockReset().mockResolvedValue({ outcome: 'ok', warnings: [] });
  postReads.omitted = [];
  postReads.timeline = [];
  models.sequelize.query.mockReset().mockImplementation(answerQuery);
  queue.addExportJob.mockReset().mockResolvedValue({ id: 'job-1' });
  mockPresign.mockReset().mockResolvedValue(SIGNED);
  mockHeadObject.mockReset().mockImplementation(() => ({ promise: async () => ({ ContentLength: BODY.length }) }));
  mockCreateReadStream.mockReset().mockImplementation(() => Readable.from([BODY]));
  spies = [
    jest.spyOn(console, 'log').mockImplementation(() => {}),
    jest.spyOn(console, 'warn').mockImplementation(() => {}),
    jest.spyOn(console, 'error').mockImplementation(() => {}),
  ];
});
afterEach(() => { spies.forEach((s) => s.mockRestore()); });

/** The one assertion every logging case shares. */
const expectNothingIdentifying = () => {
  const text = consoleText();
  SECRETS.forEach((secret) => { expect(text).not.toContain(secret); });
};

describe('1 — the presigned-download log', () => {
  test('says a URL was generated and names neither the bucket nor the key', async () => {
    await request(app).get('/api/v1/export/download/job-1');

    expect(consoleText()).toContain('Generated a presigned download URL');
    expectNothingIdentifying();
  });

  test('the answer itself is unchanged -- the signed URL still reaches the caller', async () => {
    const res = await request(app).get('/api/v1/export/download/job-1');

    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).toContain('X-Amz-Signature');   // the answer, not the log
    expect(mockPresign).toHaveBeenCalledTimes(1);
  });
});

describe('2 — the presigning failure', () => {
  test('reports the failure without the provider`s message or code', async () => {
    const err = new Error(`Access Denied for ${BUCKET}/${KEY}`);
    err.code = 'AccessDenied';
    mockPresign.mockRejectedValue(err);

    await request(app).get('/api/v1/export/download/job-1');

    const text = consoleText();
    // CHANGED (D8-3C §8): the fallback is gone, so the fixed diagnostic is the
    // new one. What this test is FOR -- the provider's words staying out of the
    // record -- is unchanged.
    expect(text).toContain('The download link could not be signed');
    expect(text).not.toContain('AccessDenied');
    expect(text).not.toContain('Access Denied');
    expectNothingIdentifying();
  });
});

describe('3 — the streaming log', () => {
  test('says a file is being streamed and names neither the key nor the file name', async () => {
    await request(app).get('/api/v1/export/file/job-1');

    expect(consoleText()).toContain('Streaming an export file (download)');
    expectNothingIdentifying();
  });

  test('a preview is still distinguished from a download -- a fixed choice of two words', async () => {
    await request(app).get('/api/v1/export/file/job-1?preview=true');

    expect(consoleText()).toContain('Streaming an export file (preview)');
    expectNothingIdentifying();
  });
});

describe('4 — the metadata-read failure', () => {
  test('reports it without the provider`s message, and the stream still goes out', async () => {
    const err = new Error(`NoSuchKey: ${KEY}`);
    err.code = 'NoSuchKey';
    mockHeadObject.mockImplementation(() => ({ promise: async () => { throw err; } }));

    const res = await request(app).get('/api/v1/export/file/job-1');

    const text = consoleText();
    expect(text).toContain('Could not read the export object metadata');
    expect(text).not.toContain('NoSuchKey');
    expectNothingIdentifying();
    // The answer still carries the bytes, just without a Content-Length.
    expect(res.status).toBe(200);
    expect(res.headers['content-length']).toBeUndefined();
  });
});

describe('5 — the stream failure', () => {
  test('reports it without the provider`s message', async () => {
    const err = new Error(`SlowDown while reading ${BUCKET}/${KEY}`);
    err.code = 'SlowDown';
    mockCreateReadStream.mockImplementation(() => failingStream(err));

    await request(app).get('/api/v1/export/file/job-1').catch(() => {});

    const text = consoleText();
    expect(text).toContain('The export file stream failed');
    expect(text).not.toContain('SlowDown');
    expectNothingIdentifying();
  });
});

describe('6 — the download handler`s catch (D8-2E §7)', () => {
  test('reports a failure without the error object, its message, its stack or its code', async () => {
    const err = new Error(`boom reading ${BUCKET}/${KEY} as ${FILE_NAME}`);
    err.code = 'InternalError';
    mockJob.value = {
      id: 'job-1',
      data: { format: 'mp4' },
      returnvalue: { s3Url: RAW_URL, fileName: FILE_NAME },
      getState: async () => { throw err; },          // reached inside the try
    };

    const res = await request(app).get('/api/v1/export/download/job-1');

    const text = consoleText();
    expect(text).toContain('Could not produce a download URL for an export job');
    expect(text).not.toContain('InternalError');
    expect(text).not.toContain('boom reading');
    expect(text).not.toContain('at Object');                     // no stack frames
    expectNothingIdentifying();

    // CORRECTED (D8-3A §4). The comment that stood here claimed the response
    // contract kept error.message, and that was obsolete from the moment D8-2V
    // §10 sanitized it: the status and the FIELD NAMES are untouched, the
    // message VALUE is now fixed text. Asserted exactly, not as "some message".
    expect(res.status).toBe(500);
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toEqual({
      error: 'Failed to get download URL',
      message: 'The download link could not be produced.',
    });
    // The thrown exception reaches neither the caller nor the record.
    const payload = JSON.stringify(res.body);
    expect(payload).not.toContain('boom reading');
    expect(payload).not.toContain('InternalError');
    expect(payload).not.toContain(BUCKET);
    expect(payload).not.toContain(KEY);
    expect(payload).not.toContain(FILE_NAME);
  });
});

// ============================================================================
// The protected export stream: the header is declared, and nothing else about
// the transport moved (D8-2D O4, reconciled under D8-2E §8).
// ============================================================================
describe('the inline export stream', () => {
  test('a successful stream carries the header, the length, the type and an attachment name', async () => {
    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['content-length']).toBe(String(BODY.length));
    expect(res.headers['content-type']).toBe('video/mp4');
    expect(res.headers['content-disposition']).toContain('attachment');
    expect(res.headers['content-disposition']).toContain(FILE_NAME);
    expect(res.body).toEqual(BODY);                       // the bytes, unchanged
  });

  test('?preview=true is inline, and still carries the header', async () => {
    const res = await request(app).get('/api/v1/export/file/job-1?preview=true');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['content-disposition']).toBe('inline');
    expect(res.headers['content-type']).toBe('video/mp4');
    expect(res.body).toEqual(BODY);
  });

  test('the header is on the answer BEFORE a single byte of the body is sent', async () => {
    // If the header were set after piping began, a stream that fails before any
    // data would answer without it. This drives exactly that case.
    mockCreateReadStream.mockImplementation(() => failingStream(new Error('gone')));

    const res = await request(app).get('/api/v1/export/file/job-1').catch((e) => e.response || e);

    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  test('the transport is unchanged: one getObject, streamed, with no range handling', async () => {
    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(mockCreateReadStream).toHaveBeenCalledTimes(1);
    expect(mockGetObjectArgs).toHaveLength(1);
    expect(mockGetObjectArgs[0]).toEqual({ Bucket: BUCKET, Key: KEY });
    // There was no partial-content behaviour before this change and there is
    // none now: nothing advertises ranges and nothing answers 206.
    expect(res.headers['accept-ranges']).toBeUndefined();
    expect(res.status).not.toBe(206);
  });

  test('a Range request is answered exactly as it was before -- whole, not 206', async () => {
    const res = await request(app).get('/api/v1/export/file/job-1').set('Range', 'bytes=0-10');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['content-range']).toBeUndefined();
  });
});

describe('7 — the file handler`s outer catch (D8-2I §4)', () => {
  test('a failure before the stream is reported with fixed text and nothing else', async () => {
    // A controlled failure INSIDE the outer try, after the headers are set and
    // before any byte is written: constructing the read stream throws. The
    // filename is ASCII-safe, so this is not the Unicode defect.
    const boom = new Error(PROVIDER_DETAIL);
    boom.code = 'AccessDenied';
    mockCreateReadStream.mockImplementation(() => { throw boom; });

    const res = await request(app).get('/api/v1/export/file/job-1');

    // PROOF THE PATH WAS REACHED, not merely that nothing was logged:
    expect(mockCreateReadStream).toHaveBeenCalledTimes(1);   // the throw happened here
    expect(res.status).toBe(500);                            // the outer catch answered
    const text = consoleText();
    expect(text).toContain('Could not stream an export file');

    // …and the record it leaves names nothing.
    expect(text).not.toContain(PROVIDER_DETAIL);
    expect(text).not.toContain('AccessDenied');
    expect(text).not.toContain('Error:');
    expect(text).not.toContain('at Object');                 // no stack
    expectNothingIdentifying();
  });

  test('the response contract is now a JSON error, and says nothing identifying', async () => {
    // WAS THE DEFECT, NOW THE FIX (D8-2M §4 recorded it; D8-2V §8 corrects it).
    // The handler sets Content-Type to the export's media type before the
    // failure, and res.json() does not replace a Content-Type already set, so
    // this body used to ship declared `video/mp4; charset=utf-8` with the
    // provider's own words inside it. The handler now states the JSON type and
    // drops the Content-Disposition that named a file this body is not.
    const boom = new Error(PROVIDER_DETAIL);
    boom.code = 'AccessDenied';
    mockCreateReadStream.mockImplementation(() => { throw boom; });

    const res = await request(app).get('/api/v1/export/file/job-1');

    // PROOF THE PATH WAS REACHED, not merely that the status looks right:
    expect(mockCreateReadStream).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(500);

    // Asserted in full, not by substring or pattern.
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    // The file header that no longer describes this body is gone.
    expect(res.headers['content-disposition']).toBeUndefined();
    // …and no-store is still on it.
    expect(res.headers['cache-control']).toBe('private, no-store');

    // Parsed as JSON, because that is now what it declares.
    expect(res.body).toEqual({
      error: 'Failed to stream file',
      message: 'The export file could not be streamed.',
    });
    // res.json() sets the length itself (express/lib/response.js:187), so the
    // length belongs to the JSON body and not to the file it replaced.
    expect(res.headers['content-length']).toBe(String(Buffer.byteLength(JSON.stringify(res.body))));
    expect(Number(res.headers['content-length'])).not.toBe(BODY.length);

    // The PAYLOAD no longer carries the provider's words either.
    expect(JSON.stringify(res.body)).not.toContain(PROVIDER_DETAIL);
    expect(JSON.stringify(res.body)).not.toContain('AccessDenied');

    // The corrected LOG is still fixed text and still names nothing.
    const text = consoleText();
    expect(text).toContain('Could not stream an export file');
    expect(text).not.toContain(PROVIDER_DETAIL);
    expect(text).not.toContain('AccessDenied');
    expect(text).not.toContain('Error:');
    expect(text).not.toContain('at Object');
    expectNothingIdentifying();
  });

  // POLICY CHANGE (D8-7F), not a relaxation. This case previously expected 500
  // with 'Could not parse S3 URL', from the file route's OWN inline `new URL`
  // catch. That inline parser is gone: both retrieval routes now consume one
  // storage authorization decision, and an unusable stored reference is the
  // same answer on both -- the existing 404 contract, with neutral text. The
  // JSON-after-file-headers behaviour, the absent Content-Disposition, the
  // no-store header and the sanitization are unchanged and still asserted.
  test('a URL that cannot be PARSED answers JSON too, with no file headers', async () => {
    mockJob.value = { ...completedJob(), returnvalue: { s3Url: 'not-a-url-at-all', fileName: FILE_NAME } };

    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.headers['content-disposition']).toBeUndefined();
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toEqual({ error: 'Download not available', message: 'This export has no download available.' });
    // Neither route may instruct a re-render for a reference it cannot use.
    expect(JSON.stringify(res.body)).not.toMatch(/again/i);
    expect(mockCreateReadStream).toHaveBeenCalledTimes(0);
    expectNothingIdentifying();
  });

  // POLICY CHANGE (D8-7F). This previously expected 500 with 'Could not
  // determine S3 bucket/key', the file route's own extraction branch. With one
  // shared decision there is no second answer to distinguish: an unsupported
  // host is an unusable reference, the same 404 the download route gives. What
  // this case still establishes, and what it was really for, is that NOTHING is
  // retrieved -- zero createReadStream calls, asserted below.
  test('a URL that parses but yields no bucket or key is refused before any retrieval', async () => {
    // Source: the handler sets bucket and key only for a hostname ending
    // '.s3.amazonaws.com' or starting 's3.' and ending '.amazonaws.com'. A
    // hostname matching neither leaves BOTH undefined, so `new URL(...)` does
    // not throw and the `if (!bucket || !key)` branch answers. The host is a
    // reserved .invalid name (RFC 2606) and nothing retrieves, resolves or
    // signs anything: the handler returns before any storage call, which the
    // zero createReadStream calls below establish.
    mockJob.value = {
      ...completedJob(),
      returnvalue: { s3Url: 'https://exports.example.invalid/ep.mp4', fileName: FILE_NAME },
    };

    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.headers['content-disposition']).toBeUndefined();
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toEqual({ error: 'Download not available', message: 'This export has no download available.' });
    expect(mockCreateReadStream).toHaveBeenCalledTimes(0);
    expectNothingIdentifying();
  });
});

// ──────────────────────────────────────────────────────────────────────────
// CORRECTED — a non-ASCII export filename (was D8-2H's KNOWN DEFECT, fixed by
// D8-2V §5-§7).
//
// The handler used to interpolate the job's own fileName straight into
// Content-Disposition, and Node's setHeader refuses any character above U+00FF
// with ERR_INVALID_CHAR, so an export whose stored name carried an em dash, an
// accent or any non-Latin-1 character answered 500 instead of downloading.
// utils/contentDisposition now builds the value: a printable-US-ASCII quoted
// name for every client, and the real name beside it as RFC 8187 filename*.
//
// The 500 characterization that stood here is NOT kept beside the 200 below --
// they are the same request. The measured record of the old behaviour lives in
// the D8-2H and D8-2I evidence captures.
// ──────────────────────────────────────────────────────────────────────────

describe('8 — a non-ASCII export filename now downloads', () => {
  test('the em-dash name is served, with an ASCII name and the real one beside it', async () => {
    mockJob.value = completedJob(UNICODE_FILE_NAME);

    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="Lala S01E01 - final cut.mp4"; '
      + "filename*=UTF-8''Lala%20S01E01%20%E2%80%94%20final%20cut.mp4",
    );
    expect(res.headers['content-type']).toBe('video/mp4');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['content-length']).toBe(String(BODY.length));
    expect(res.body).toEqual(BODY);
    // PROOF: the file is actually read now, where the defect never got this far.
    expect(mockCreateReadStream).toHaveBeenCalledTimes(1);
  });

  test('…and the log still names nothing identifying', async () => {
    mockJob.value = completedJob(UNICODE_FILE_NAME);

    await request(app).get('/api/v1/export/file/job-1');

    expectNothingIdentifying();
    expect(consoleText()).not.toContain('ERR_INVALID_CHAR');
  });

  test('a name with no ASCII stem falls back to the job id and the format', async () => {
    mockJob.value = completedJob('\u65e5\u672c\u8a9e.mp4');

    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="export-job-1.mp4"; '
      + "filename*=UTF-8''%E6%97%A5%E6%9C%AC%E8%AA%9E.mp4",
    );
  });

  test('a name carrying CR LF cannot add a header of its own', async () => {
    mockJob.value = completedJob('a\r\nX-Injected: 1.mp4');

    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename="aX-Injected: 1.mp4"');
    expect(res.headers['x-injected']).toBeUndefined();
  });

  test('a path in the name is reduced to its base name', async () => {
    mockJob.value = completedJob('/var/exports/secret-dir/ep.mp4');

    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.headers['content-disposition']).toBe('attachment; filename="ep.mp4"');
  });

  test('an ordinary ASCII name is byte-identical to what went out before', async () => {
    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.headers['content-disposition']).toBe(`attachment; filename="${FILE_NAME}"`);
  });

  test('the inline preview keeps its BARE header, exactly as before', async () => {
    mockJob.value = completedJob(UNICODE_FILE_NAME);

    const res = await request(app).get('/api/v1/export/file/job-1?preview=true');

    // Deliberately not `inline; filename=...`: the existing preview contract is
    // a bare value and this round does not change it (D8-2V §1.4, §7).
    expect(res.headers['content-disposition']).toBe('inline');
    expect(res.status).toBe(200);
  });
});

describe('9 — the fallback name is built from checked parts', () => {
  test('a job id that is not safe for a header is replaced, and the lookup is not', async () => {
    mockJob.value = completedJob('\u65e5\u672c\u8a9e.mp4');

    const res = await request(app).get('/api/v1/export/file/not%20a%20safe%20id');

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('filename="export-file.mp4"');
    // The id was still used to look the job up: the handler did not reject it.
    expect(queue.getExportJob).toHaveBeenCalledWith('not a safe id');
  });

  test('a format outside the supported set does not reach the fallback name', async () => {
    // D8-7H §5: override ONLY `format`. Replacing `data` wholesale dropped the
    // episode identifier, so the storage decision refused and this case stopped
    // exercising the fallback name at all.
    mockJob.value = { ...completedJob('\u65e5\u672c\u8a9e'), data: { ...completedJob().data, format: 'exe' } };

    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.headers['content-disposition']).toContain('filename="export-job-1.mp4"');
    // The existing media-type choice is untouched: an unknown format is still
    // served as octet-stream, exactly as before.
    expect(res.headers['content-type']).toBe('application/octet-stream');
  });
});

describe('10 — a stream that fails after the headers aborts the transport', () => {
  // The risk this closes: with no Content-Length (the metadata read failed) the
  // response is chunked, and ending it normally after a mid-stream failure made
  // a truncated download look complete to the client.
  //
  // The failure is triggered only once the CLIENT has the headers and a
  // non-empty body chunk in hand -- not on a server-side tick -- so the test
  // establishes what the client actually received before anything went wrong.
  // Node's own http client is used for that, because supertest resolves a
  // request as a whole and cannot report the headers and the first chunk while
  // the body is still arriving. No dependency is added: http is built in.
  let server;
  let registered = null;    // the live registry entry, captured while the listener is up
  let boundPort = null;
  let boundAddress = null;
  // The live client resources, so a failure path and the cleanup hook can
  // terminate what is still running instead of leaving it to a runner timeout.
  let active = null;
  let source;
  // Whether a listener was ever actually established. NOT the same thing as
  // server.listening, which is false both for a server that never listened and
  // for one that has since closed, and NOT implied either way by whether
  // registration succeeded.
  let everListened = false;
  // Secondary failures raised BY cleanup itself. They accumulate: a later
  // successful attempt never erases an earlier failure, and the hook reports
  // them after every cleanup operation has been attempted.
  let cleanupFailures = [];
  // Set once cleanup could not be established. The helper refuses to open
  // another listener while it is set, so one unresolved case cannot leak a
  // second real listener into the next one.
  let lifecycleBlocked = null;

  /**
   * Terminates whatever is still live. destroy() is a no-op on an already
   * destroyed stream and emits no 'error' when called without one, so this is
   * safe to call more than once and cannot itself raise an unhandled error.
   *
   * Each resource is attempted independently: a failure on one is recorded and
   * does NOT prevent the attempt on the rest.
   */
  const terminateClient = () => {
    if (!active) return;
    const attempts = [
      ['response', () => { if (active.response && !active.response.destroyed) active.response.destroy(); }],
      ['request', () => { if (active.req && !active.req.destroyed) active.req.destroy(); }],
    ];
    for (const [what, attempt] of attempts) {
      try { attempt(); } catch (err) { cleanupFailures.push(`${what}: ${err && err.message}`); }
    }
  };

  /** A source that holds the bytes until the client confirms receipt. */
  const heldSource = () => {
    source = new Readable({ read() {} });
    source.push(BODY);
    return source;
  };

  // Bounded cleanup, and the release half of the registration evidence.
  //
  // Order matters, and it is Node's own: terminate what is still live, call
  // close(), and only then force any connection that remains. A close() that
  // waits on a live connection never calls back, so the termination comes
  // first -- the runner's hook timeout is NOT the mechanism here. Every
  // destroy happens BEFORE the first assertion, so no failing expectation can
  // leave a listener, a request or the source running.
  //
  // The close callback is the OBSERVED closure. The guard removes a
  // registration from state.registry.servers on the server's own 'close'
  // event (networkGuard/core.js:481-491), so once that callback has run the
  // entry must be gone. The callback's error argument is what tells the
  // outcomes apart: absent for an observed closure, ERR_SERVER_NOT_RUNNING for
  // a server that never listened, anything else unexpected.
  afterEach(async () => {
    terminateClient();
    try {
      if (source && !source.destroyed) source.destroy();
    } catch (err) {
      cleanupFailures.push(`source: ${err && err.message}`);
    }

    let closure = 'no-server';
    let closeError = null;
    if (server) {
      closure = await new Promise((resolve) => {
        let settled = false;
        let bound = null;
        const finish = (how) => {
          if (settled) return;
          settled = true;
          if (bound) clearTimeout(bound);
          resolve(how);
        };
        bound = setTimeout(() => finish('timeout'), 4000);
        // The callback's error argument is what distinguishes the outcomes; an
        // invocation on its own proves nothing.
        server.close((err) => {
          if (!err) return finish('closed');
          if (err.code === 'ERR_SERVER_NOT_RUNNING') {
            // Expected ONLY for a server that never successfully listened.
            // For one that did listen, not-running is unexpected and must not
            // satisfy the closure assertion.
            return finish(everListened ? 'unexpected-not-running' : 'not-running');
          }
          closeError = err;
          return finish('close-error');
        });
        // After close(), as Node documents the order.
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      });
    }

    // Recorded BEFORE the assertions, so an assertion that throws still leaves
    // the helper blocked rather than letting the next case open a listener.
    // 'no-server' for a case that never used the helper: most cases in this
    // file do not, and they must not be treated as unresolved cleanup.
    const expectedClosure = server ? (everListened ? 'closed' : 'not-running') : 'no-server';
    if (closure !== expectedClosure || cleanupFailures.length > 0) {
      lifecycleBlocked = `closure=${closure} expected=${expectedClosure} cleanupFailures=${cleanupFailures.length}`;
    }

    // Every cleanup operation has now been attempted. A timeout, an unexpected
    // closure error and an unexpected not-running outcome each fail VISIBLY and
    // report the actual Node error code; none is reported as successful cleanup.
    if (server) {
      expect({ closure, code: closeError && closeError.code })
        .toEqual({ closure: expectedClosure, code: null });
      expect(server.listening).toBe(false);
    }
    // A secondary cleanup failure stays observable even when the test body has
    // already failed for its own reasons.
    expect(cleanupFailures).toEqual([]);

    if (registered !== null) {
      // Positive registration, captured WHILE the listener was live: an empty
      // final registry would prove nothing on its own. Absence of registration
      // is a different thing, and is not asserted here.
      expect(registered).toEqual({ id: 'test-server', file: SELF, port: boundPort });
      expect(boundAddress).toBe('127.0.0.1');
      expect(guardCore.getState().registry.servers.has(boundPort)).toBe(false);
    }

    // Reset only now that reporting and cleanup obligations are discharged.
    // lifecycleBlocked deliberately persists.
    registered = null;
    boundPort = null;
    boundAddress = null;
    active = null;
    server = null;
    everListened = false;
    cleanupFailures = [];
  });

  /**
   * Drives one download and reports what the CLIENT saw: the headers, the bytes
   * that arrived, and how the response ended. The source is failed from inside
   * the first non-empty data event, which is the confirmation of receipt. The
   * timer is a guard against a hang, not a synchronization device: if the test
   * is right it never fires.
   */
  const download = () => new Promise((resolve, reject) => {
    // One outcome per call. Every terminal path goes through settle() or
    // fail(), both of which are idempotent, so a late request, response or
    // source event can neither settle twice nor overwrite the first outcome.
    // An earlier case whose cleanup was not established must not be able to
    // leak a second listener into this one. Failing an assertion does not close
    // a listener, so the refusal is explicit.
    if (lifecycleBlocked) {
      return reject(new Error(`the previous case left cleanup unresolved (${lifecycleBlocked})`));
    }
    let done = false;
    let startupTimer = null;
    let transferTimer = null;
    active = { req: null, response: null };

    const stopTimers = () => {
      if (startupTimer) clearTimeout(startupTimer);
      if (transferTimer) clearTimeout(transferTimer);
      startupTimer = null;
      transferTimer = null;
    };

    // The observed outcome of a transfer. It deliberately does NOT destroy the
    // source: whether the production route destroyed it is what the tests
    // assert, and manufacturing that here would answer their question for them.
    const settle = (ending, response, chunks, error) => {
      if (done) return;
      done = true;
      stopTimers();
      resolve({
        ending,
        status: response ? response.statusCode : null,
        headers: response ? response.headers : {},
        received: Buffer.concat(chunks),
        error: error || null,
      });
    };

    // A failure of the helper itself: startup, registration, or a transfer
    // that never settled. Nothing is left running, and the ORIGINAL error is
    // the one reported even if a destroy also goes wrong.
    const fail = (err) => {
      if (done) return;
      done = true;
      stopTimers();
      // terminateClient records its own failures and never throws, so the
      // ORIGINAL error is still the rejection while a secondary cleanup failure
      // remains observable through the cleanup hook.
      terminateClient();
      reject(err);
    };

    // Startup is bounded SEPARATELY, so the established 4000 ms transfer guard
    // keeps its own meaning and duration. Both are 4000 ms; they are not the
    // same timer and do not run at the same time.
    startupTimer = setTimeout(() => fail(new Error('the test server never began listening')), 4000);

    // Attached BEFORE listen(), so an asynchronous 'error' can never be the
    // server's unhandled error event -- which would be an uncaught exception,
    // not merely a timeout.
    try {
      // Explicit loopback bind. app.listen(0) alone binds the UNSPECIFIED
      // address, which trustTestServer refuses (networkGuard/registry.js:183);
      // the port is still assigned by the operating system.
      server = app.listen(0, '127.0.0.1');
      server.once('error', (err) => fail(err));
    } catch (err) {
      // A synchronous setup failure, before any listener exists.
      return fail(err);
    }

    server.on('listening', () => {
      // A listening callback that arrives after the helper already gave up
      // must not start a request; the cleanup hook closes the server.
      if (done) return;
      if (startupTimer) { clearTimeout(startupTimer); startupTimer = null; }
      everListened = true;

      const addr = server.address();
      boundAddress = addr && addr.address;
      if (boundAddress !== '127.0.0.1' || !addr.port) {
        return fail(new Error(`the test server bound ${boundAddress}:${addr && addr.port}, not loopback`));
      }
      // Registered BEFORE any client request. trustTestServer throws when the
      // file is not listed, when no such listener exists in this process, or
      // when the bind is not loopback -- a failure is never swallowed.
      let port;
      try {
        port = trustTestServer(server);
      } catch (err) {
        return fail(err);
      }
      boundPort = port;
      const entry = guardCore.getState().registry.servers.get(port);
      registered = entry ? { id: entry.id, file: entry.file, port } : null;
      if (!registered) return fail(new Error('the listener did not register with the guard'));

      // The established transfer hang guard, unchanged in duration. It now
      // terminates the transfer instead of only rejecting, so nothing is left
      // in flight for the cleanup hook's close() to wait on.
      transferTimer = setTimeout(() => fail(new Error('the download never settled')), 4000);

      const req = http.get(
        // Explicit destination: http.get without a hostname means 'localhost',
        // whose resolution to ::1 or 127.0.0.1 is not fixed.
        { host: '127.0.0.1', port, path: '/api/v1/export/file/job-1' },
        (response) => {
          active.response = response;
          const chunks = [];
          let triggered = false;
          response.on('data', (chunk) => {
            if (done) return;
            chunks.push(chunk);
            if (!triggered && chunk.length > 0) {
              triggered = true;
              // CONFIRMED: the client holds headers and bytes. Only now does the
              // source fail -- by emitting, exactly as the AWS SDK does.
              source.emit('error', new Error(PROVIDER_DETAIL));
            }
          });
          response.on('aborted', () => settle('aborted', response, chunks));
          response.on('end', () => settle('end', response, chunks));
          response.on('error', (err) => settle('response-error', response, chunks, err));
        },
      );
      active.req = req;
      req.on('error', (err) => settle('request-error', null, [], err));
    });
  });

  test('with NO Content-Length, the client gets bytes and then an aborted transport', async () => {
    mockHeadObject.mockImplementation(() => ({ promise: async () => { throw new Error('no metadata'); } }));
    mockCreateReadStream.mockImplementation(heldSource);

    const outcome = await download();

    // 1-2: the headers arrived, and they are the file's own.
    expect(outcome.status).toBe(200);
    expect(outcome.headers['content-type']).toBe('video/mp4');
    expect(outcome.headers['content-disposition']).toContain('attachment');
    expect(outcome.headers['content-length']).toBeUndefined();   // chunked
    // 3: a non-empty body chunk arrived before the failure was triggered.
    expect(outcome.received.length).toBeGreaterThan(0);
    // 5-6: and the transport did NOT finish normally.
    expect(outcome.ending).not.toBe('end');
    expect(['aborted', 'response-error', 'request-error']).toContain(outcome.ending);
    // 7: no second answer was attempted -- the bytes are the file's, not JSON.
    expect(outcome.received.toString('utf8')).not.toContain('Failed to stream');
    expect(outcome.received.toString('utf8')).not.toContain('{');
    // 8: the source was cleaned up rather than left live.
    expect(source.destroyed).toBe(true);

    const text = consoleText();
    expect(text).toContain('The export file stream failed');
    expect(text).not.toContain(PROVIDER_DETAIL);
    expectNothingIdentifying();
  }, 15000);

  test('with a known Content-Length, it is not a complete response either', async () => {
    mockHeadObject.mockImplementation(() => ({ promise: async () => ({ ContentLength: BODY.length * 2 }) }));
    mockCreateReadStream.mockImplementation(heldSource);

    const outcome = await download();

    expect(outcome.status).toBe(200);
    expect(outcome.headers['content-length']).toBe(String(BODY.length * 2));
    expect(outcome.received.length).toBeGreaterThan(0);
    // Fewer bytes than were promised, and not a normal ending.
    expect(outcome.received.length).toBeLessThan(BODY.length * 2);
    expect(outcome.ending).not.toBe('end');
    expect(source.destroyed).toBe(true);
    expectNothingIdentifying();
  }, 15000);

  test('THE CONTROL: an untroubled stream still completes normally', async () => {
    mockCreateReadStream.mockImplementation(() => Readable.from([BODY]));

    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(BODY);
    expect(res.headers['content-length']).toBe(String(BODY.length));
  });

  test('a failure BEFORE any byte still answers JSON, not an abort', async () => {
    mockCreateReadStream.mockImplementation(() => failingStream(new Error(PROVIDER_DETAIL)));

    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.status).toBe(500);
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.headers['content-disposition']).toBeUndefined();
    expect(res.body).toEqual({ error: 'Failed to stream file from S3' });
    expectNothingIdentifying();
  });
});

describe('10b — the media type is read as an own property only', () => {
  const SUPPORTED = [['mp4', 'video/mp4'], ['webm', 'video/webm'], ['mov', 'video/quicktime']];

  test.each(SUPPORTED)('a supported format %s still gets its existing type', async (format, type) => {
    // D8-7H §5: `format` only; the episode identifier stays, so authorization
    // succeeds and the media type is what is actually under test.
    mockJob.value = { ...completedJob(), data: { ...completedJob().data, format } };

    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe(type);
  });

  const INHERITED = ['constructor', 'toString', 'hasOwnProperty', 'valueOf', '__proto__'];

  test.each(INHERITED)('the inherited name %s is not read as a media type', async (format) => {
    // mimeTypes[format] would resolve a function, or Object.prototype, for these
    // -- `format` is whatever the request body carried. No claim is made that
    // this was ever exploited; the own-property test simply removes it.
    // D8-7H §5: `format` only; the episode identifier stays, so authorization
    // succeeds and the media type is what is actually under test.
    mockJob.value = { ...completedJob(), data: { ...completedJob().data, format } };

    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.body).toEqual(BODY);
  });

  test('an ordinary unsupported format keeps the octet-stream answer it had', async () => {
    mockJob.value = { ...completedJob(), data: { ...completedJob().data, format: 'exe' } };

    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.headers['content-type']).toBe('application/octet-stream');
  });
});

describe('11 — the eight remaining logs say what happened and nothing else', () => {
  test('the export-status failure: fixed log, fixed message, same status and fields', async () => {
    queue.getExportJob.mockRejectedValueOnce(new Error(PROVIDER_DETAIL));

    const res = await request(app).get('/api/v1/export/status/job-1');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: 'Failed to get export status',
      message: 'The export status could not be read.',
    });
    const text = consoleText();
    expect(text).toContain('An export status could not be read');
    expect(text).not.toContain(PROVIDER_DETAIL);
    expect(text).not.toContain('at Object');
    expectNothingIdentifying();
  });

  test('the export-list failure: fixed log, fixed message', async () => {
    queue.videoQueue.getCompleted.mockRejectedValueOnce(new Error(PROVIDER_DETAIL));

    const res = await request(app).get('/api/v1/exports');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: 'Failed to list exports',
      message: 'The export list could not be read.',
    });
    const text = consoleText();
    expect(text).toContain('The export list could not be read');
    expect(text).not.toContain(PROVIDER_DETAIL);
    expect(text).not.toContain('at Object');
  });

  test('the cancel failure: fixed log, fixed message', async () => {
    queue.getExportJob.mockRejectedValueOnce(new Error(PROVIDER_DETAIL));

    const res = await request(app).delete('/api/v1/export/job-1');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: 'Failed to cancel export',
      message: 'The export could not be cancelled.',
    });
    const text = consoleText();
    expect(text).toContain('An export could not be cancelled');
    expect(text).not.toContain(PROVIDER_DETAIL);
    expect(text).not.toContain('at Object');
  });

  test('a presigning failure is FAIL-CLOSED: the stored reference is never answered', async () => {
    // CHANGED (D8-3C §1, Option B). This used to answer 200 with the stored URL.
    // A stored reference is an unsigned object URL that carries the bucket and
    // the key, and the frontend opens whatever comes back in a browser tab, so
    // the handler now refuses instead of degrading.
    mockPresign.mockRejectedValueOnce(new Error(PROVIDER_DETAIL));

    const res = await request(app).get('/api/v1/export/download/job-1');

    // The rejection really happened, and nothing retried it.
    expect(mockPresign).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(500);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toEqual({
      error: 'Failed to get download URL',
      message: 'The download link could not be produced.',
    });
    // No link of any kind, signed or stored.
    expect(res.body.downloadUrl).toBeUndefined();
    expect(Object.keys(res.body).sort()).toEqual(['error', 'message']);
    const payload = JSON.stringify(res.body);
    expect(payload).not.toContain(RAW_URL);
    expect(payload).not.toContain(BUCKET);
    expect(payload).not.toContain(KEY);
    expect(payload).not.toContain(PROVIDER_DETAIL);

    // The record says the fixed thing and nothing about the reference.
    const text = consoleText();
    expect(text).toContain('The download link could not be signed');
    expect(text).not.toContain('using the stored URL');
    expect(text).not.toContain('at Object');
    expectNothingIdentifying();
  });

  test('an export refused by the scene sync names no episode', async () => {
    mockSyncBeatScenes.mockResolvedValue({ outcome: 'failed', retryable: true, warnings: [] });

    const res = await request(app)
      .post('/api/v1/episodes/4242/export')
      .send({ platform: 'youtube', quality: '1080p', format: 'mp4' });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('RETRY');
    const text = consoleText();
    expect(text).toContain('the scene sync lost a race');
    // The id is in the ANSWER's context, not written into a log line.
    expect(text).not.toContain('4242');
  });

  test('an export refused for a beat without a scene names neither episode nor beats', async () => {
    postReads.omitted = [{ beat_number: 7, beat_name: 'the kitchen' }];

    const res = await request(app)
      .post('/api/v1/episodes/4242/export')
      .send(exportBody);

    // PROOF THE PATH WAS REACHED: the refusal is the beats one, not the sync one.
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('EXPORT_SCENES_UNVERIFIED');
    expect(res.body.beats).toEqual([7]);

    const text = consoleText();
    expect(text).toContain('a required beat has no scene');
    // The episode and the beat names stay in the ANSWER, not in a log line.
    expect(text).not.toContain('4242');
    expect(text).not.toContain('the kitchen');
    expectNothingIdentifying();
  });

  test('a timeline read that fails is noted without the exception, and the export goes on', async () => {
    postReads.timeline = 'throw';

    const res = await request(app)
      .post('/api/v1/episodes/4242/export')
      .send(exportBody);

    // PROOF: the failure was non-fatal -- the job was still queued.
    expect(res.status).toBe(202);
    expect(queue.addExportJob).toHaveBeenCalledTimes(1);
    // …and with no timeline data, which is the continuation behaviour.
    expect(queue.addExportJob.mock.calls[0][0].timelineData).toBeNull();

    const text = consoleText();
    expect(text).toContain('The timeline data could not be read');
    expect(text).not.toContain(PROVIDER_DETAIL);
    expect(text).not.toContain('relation timeline_data');
    expect(text).not.toContain('4242');
    expectNothingIdentifying();
  });

  test('an unavailable queue is reported without the driver`s own words', async () => {
    queue.addExportJob.mockRejectedValueOnce(
      new Error(`connect ECONNREFUSED 127.0.0.1:6379 ${PROVIDER_DETAIL}`),
    );

    const res = await request(app)
      .post('/api/v1/episodes/4242/export')
      .send(exportBody);

    // PROOF: the Redis-shaped failure took its own 503 branch, not the 500.
    expect(res.status).toBe(503);
    expect(res.body.error).toBe('Export service unavailable');

    const text = consoleText();
    expect(text).toContain('The export queue is unavailable');
    expect(text).not.toContain('ECONNREFUSED');
    expect(text).not.toContain('6379');
    expect(text).not.toContain(PROVIDER_DETAIL);
    expectNothingIdentifying();
  });

  test('a failure while starting an export reports neither the exception nor the episode', async () => {
    models.sequelize.query.mockRejectedValue(new Error(PROVIDER_DETAIL));   // every read fails

    const res = await request(app)
      .post('/api/v1/episodes/4242/export')
      .send({ platform: 'youtube', quality: '1080p', format: 'mp4' });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: 'Failed to start export',
      message: 'The export could not be started.',
    });
    const text = consoleText();
    expect(text).toContain('An export could not be started');
    expect(text).not.toContain(PROVIDER_DETAIL);
    expect(text).not.toContain('at Object');
    expect(text).not.toContain('4242');
  });

  // The 500 above says only that an export could not be started, which is
  // correct and which left CI unable to attribute the failure at all: the cause
  // is nowhere in the logs. A stage label closes that gap without reopening the
  // redaction: the label is chosen from a fixed list in the route, so it carries
  // nothing from the exception even when the exception carries a bucket, a key,
  // a statement, a bind parameter or a row.
  const EXPORT_START_STAGES = [
    'validate', 'episode-read', 'beat-scene-sync', 'scenes-read',
    'omitted-beats-read', 'timeline-read', 'queue-submit', 'unknown',
  ];

  test('the failure names the stage it reached, from a fixed list, and nothing else', async () => {
    models.sequelize.query.mockRejectedValue(new Error(PROVIDER_DETAIL));

    const res = await request(app)
      .post('/api/v1/episodes/4242/export')
      .send({ platform: 'youtube', quality: '1080p', format: 'mp4' });

    // The answer is byte-for-byte what it was: the diagnostic is log-only.
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: 'Failed to start export',
      message: 'The export could not be started.',
    });

    const text = consoleText();
    const m = text.match(/An export could not be started\. stage=([a-z-]+)/);
    expect(m).not.toBeNull();
    // The first read is the episode, so that is where this failure stopped.
    expect(m[1]).toBe('episode-read');
    expect(EXPORT_START_STAGES).toContain(m[1]);
    // And the label did not bring the exception with it.
    expect(text).not.toContain(PROVIDER_DETAIL);
    expect(text).not.toContain('at Object');
    expectNothingIdentifying();
  });

  test('the route holds the stage list, frozen, and reports anything else as unknown', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'routes', 'export.js'), 'utf8');
    expect(src).toMatch(/const EXPORT_START_STAGES = Object\.freeze\(\[/);
    expect(src).toMatch(/EXPORT_START_STAGES\.includes\(stage\) \? stage : 'unknown'/);
    // Every label the handler sets is on the list.
    for (const label of src.match(/stage = '([a-z-]+)'/g).map((l) => l.slice(9, -1))) {
      expect(EXPORT_START_STAGES).toContain(label);
    }
    // The log line interpolates the checked label, never the stage variable.
    expect(src).toContain('stage=${exportStartStage(stage)}');
    expect(src).not.toMatch(/could not be started\.[^`']*\$\{stage\}/);
  });
});


// ============================================================================
// 13 — THE DOWNLOAD LINK IS SIGNED OR IT IS REFUSED (D8-3C §5, §8)
//
// Option B. The handler used to answer the stored reference whenever signing
// failed, and the stored reference is an unsigned object URL carrying the
// bucket and the key -- which ExportPage then opens in a browser tab. It now
// reads the reference with the repository's own strict reader, refuses
// anything outside the one namespace its own producer writes to, and refuses
// outright when signing fails.
//
// What these tests do NOT establish: that the bucket is private, that the
// deployed worker writes the same namespace this source does, or anything
// about the real src/middleware/auth.js -- the authorization doubles here
// mirror its answers so the route's ORDERING can be exercised, nothing more.
// ============================================================================

describe('13 — the download link is signed or refused', () => {
  const jobSnapshot = () => JSON.stringify({
    id: mockJob.value.id,
    data: mockJob.value.data,
    returnvalue: mockJob.value.returnvalue,
  });

  const withStoredUrl = (url) => {
    mockJob.value = { ...completedJob(), returnvalue: { s3Url: url, fileName: FILE_NAME } };
  };

  test('a valid producer reference is signed, and the signed link is what the caller gets', async () => {
    const res = await request(app).get('/api/v1/export/download/job-1');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toEqual({
      downloadUrl: SIGNED,
      fileName: FILE_NAME,
      fileSize: null,
      format: 'mp4',
    });
    // The signer is given the bucket and the DECODED key, the existing one-hour
    // expiry and the existing disposition -- none of which this package changed.
    expect(mockPresign).toHaveBeenCalledTimes(1);
    const [bucketArg, keyArg, expiryArg, extraArg] = mockPresign.mock.calls[0];
    expect(bucketArg).toBe(BUCKET);
    expect(keyArg).toBe(KEY);
    expect(expiryArg).toBe(3600);
    expect(extraArg).toEqual({ ResponseContentDisposition: `attachment; filename="${FILE_NAME}"` });
    expectNothingIdentifying();
  });

  test('a stored reference that is not a URL at all is refused BEFORE signing', async () => {
    withStoredUrl('not-a-url-at-all');

    const res = await request(app).get('/api/v1/export/download/job-1');

    expect(res.status).toBe(404);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toEqual({
      error: 'Download not available',
      // D8-7H §6: intentional response-contract update. This is the neutral
      // message the implementation now answers; the 404, the fixed text, the
      // no-store header, the absence of an unsigned fallback and the absence of
      // any disclosure are all unchanged and still asserted exactly.
      message: 'This export has no download available.',
    });
    expect(mockPresign).toHaveBeenCalledTimes(0);
    expectNothingIdentifying();
  });

  test('a parseable NON-S3 reference is refused before signing', async () => {
    // Parses cleanly; the host is simply not one of this application's own.
    withStoredUrl('https://exports.example.invalid/ep.mp4');

    const res = await request(app).get('/api/v1/export/download/job-1');

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Download not available');
    expect(mockPresign).toHaveBeenCalledTimes(0);
    expectNothingIdentifying();
  });

  test('a non-https reference is refused before signing', async () => {
    withStoredUrl(`http://${BUCKET}.s3.amazonaws.com/${KEY}`);

    const res = await request(app).get('/api/v1/export/download/job-1');

    expect(res.status).toBe(404);
    expect(mockPresign).toHaveBeenCalledTimes(0);
  });

  test('a reference carrying its own query is refused before signing', async () => {
    // A stored string that already looks signed is still not a reference this
    // service will re-sign: the strict reader rejects any query or fragment.
    withStoredUrl(SIGNED);

    const res = await request(app).get('/api/v1/export/download/job-1');

    expect(res.status).toBe(404);
    expect(mockPresign).toHaveBeenCalledTimes(0);
    expectNothingIdentifying();
  });

  test('an object OUTSIDE the export namespace is refused before signing', async () => {
    // Right bucket, right host, wrong namespace: not an object this service's
    // own producer wrote, so it is not an object this service signs.
    withStoredUrl(`https://${BUCKET}.s3.amazonaws.com/uploads/someone-elses-file.mp4`);

    const res = await request(app).get('/api/v1/export/download/job-1');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: 'Download not available',
      // D8-7H §6: intentional response-contract update. This is the neutral
      // message the implementation now answers; the 404, the fixed text, the
      // no-store header, the absence of an unsigned fallback and the absence of
      // any disclosure are all unchanged and still asserted exactly.
      message: 'This export has no download available.',
    });
    expect(mockPresign).toHaveBeenCalledTimes(0);
    expectNothingIdentifying();
  });

  test('a regional producer endpoint is accepted and signed', async () => {
    // new AWS.S3() with a configured region emits bucket.s3.<region>.amazonaws.com.
    withStoredUrl(`https://${BUCKET}.s3.us-east-2.amazonaws.com/${KEY}`);

    const res = await request(app).get('/api/v1/export/download/job-1');

    expect(res.status).toBe(200);
    expect(mockPresign).toHaveBeenCalledTimes(1);
    expect(mockPresign.mock.calls[0][0]).toBe(BUCKET);
    expect(mockPresign.mock.calls[0][1]).toBe(KEY);
  });

  // D8-7H §7 — INTENTIONAL POLICY CHANGE, and the exact reference is worth
  // recording. This case used the raw reference
  //   https://<bucket>.s3.amazonaws.com/exports/4242/1766620800000%20a%252Bb.mp4
  // whose `%252B` is a DOUBLE-ENCODED form: one decode yields the literal
  // three characters `%2B` in the key, which is precisely the single-decode
  // behaviour it was written to demonstrate. The approved contract now refuses
  // double-encoded forms, so this exact case must require refusal.
  //
  // The refusal is on AMBIGUITY, not on a claim that the form names a different
  // object. A double-encoded sequence may legitimately represent literal
  // percent-encoded characters in the decoded key; from the reference alone,
  // which the producer meant cannot be established, so the object authorized
  // cannot be shown to be the object named. Nothing is claimed here about how
  // S3 or a browser would actually retrieve such a key.
  //
  // Its separate purpose -- proving the parser decodes exactly once -- is kept
  // by the positive case below, on a key the contract permits. Note the key
  // also carried the pre-UUID `exports/4242/` namespace, so it would be refused
  // on that ground too; the double encoding is the reason asserted here.
  test('a double-encoded key is refused, and nothing is signed', async () => {
    withStoredUrl(`https://${BUCKET}.s3.amazonaws.com/exports/${EPISODE}/1766620800000%20a%252Bb.mp4`);

    const res = await request(app).get('/api/v1/export/download/job-1');

    expect(res.status).toBe(404);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toEqual({
      error: 'Download not available',
      message: 'This export has no download available.',
    });
    expect(mockPresign).toHaveBeenCalledTimes(0);
    expectNothingIdentifying();
  });

  // The retained positive: ordinary percent encoding is NOT refused merely for
  // being percent encoding, and reaches the signer decoded exactly once.
  test('an ordinary percent-encoded key reaches the signer decoded, exactly once', async () => {
    const decodedKey = `exports/${EPISODE}/1766620800000 final cut.mp4`;
    withStoredUrl(`https://${BUCKET}.s3.amazonaws.com/exports/${EPISODE}/1766620800000%20final%20cut.mp4`);

    const res = await request(app).get('/api/v1/export/download/job-1');

    expect(res.status).toBe(200);
    expect(mockPresign).toHaveBeenCalledTimes(1);
    expect(mockPresign.mock.calls[0][0]).toBe(BUCKET);
    expect(mockPresign.mock.calls[0][1]).toBe(decodedKey);
  });

  test('an unauthenticated caller is refused, and nothing is signed', async () => {
    mockAuthState.user = null;

    const res = await request(app).get('/api/v1/export/download/job-1');

    expect(res.status).toBe(401);
    expect(mockPresign).toHaveBeenCalledTimes(0);
    expect(JSON.stringify(res.body)).not.toContain(BUCKET);
  });

  test('an authenticated NON-ADMIN caller is refused, and nothing is signed', async () => {
    mockAuthState.admin = false;

    const res = await request(app).get('/api/v1/export/download/job-1');

    expect(res.status).toBe(403);
    expect(mockPresign).toHaveBeenCalledTimes(0);
    expect(JSON.stringify(res.body)).not.toContain(BUCKET);
  });

  test('a signing failure leaves the completed export reusable: the next request signs it', async () => {
    const before = jobSnapshot();
    mockPresign.mockRejectedValueOnce(new Error(PROVIDER_DETAIL));

    const first = await request(app).get('/api/v1/export/download/job-1');
    expect(first.status).toBe(500);

    // The job is exactly as it was: nothing marked it failed or consumed it.
    expect(jobSnapshot()).toBe(before);
    expect(await mockJob.value.getState()).toBe('completed');

    // The same job, asked again, signs -- no second render was started.
    const second = await request(app).get('/api/v1/export/download/job-1');
    expect(second.status).toBe(200);
    expect(second.body.downloadUrl).toBe(SIGNED);
    expect(mockPresign).toHaveBeenCalledTimes(2);
    expect(queue.addExportJob).toHaveBeenCalledTimes(0);
    expectNothingIdentifying();
  });
});

// ============================================================================
// 12 — the HTTP status and list response boundaries (S2-1B, D8-5E)
// ============================================================================
// The internal job result holds the raw unsigned storage URL, its bucket and
// its key. Neither response forwards it, and neither forwards a raw failure
// reason. Every assertion below names the EXACT response keys: checking only
// that one known URL field is gone would still permit arbitrary others.
describe('12 — the export status and list responses carry only their approved fields', () => {
  const FUTURE = {
    s3Url: RAW_URL,
    signedUrl: SIGNED,
    bucket: BUCKET,
    key: KEY,
    fileName: FILE_NAME,
    outputPath: '/var/exports/secret-dir/ep.mp4',
    videoUrl: RAW_URL,
    downloadUrl: SIGNED,
    episodeId: '4242',
    platform: 'youtube',
    success: true,
    aFutureWorkerFieldNobodyPlannedFor: PROVIDER_DETAIL,
  };

  const statusJob = (over = {}) => ({
    id: 'job-1',
    data: { platform: 'youtube', quality: '1080p', format: 'mp4', resolution: '1920x1080', userId: 'u1' },
    returnvalue: { ...FUTURE },
    failedReason: `ffmpeg exited with code 1: ${PROVIDER_DETAIL} ${RAW_URL}`,
    progress: () => 42,
    attemptsMade: 1,
    timestamp: 1766620800000,
    processedOn: 1766620801000,
    finishedOn: 1766620802000,
    getState: async () => 'completed',
    ...over,
  });

  const listJob = (over = {}) => ({ ...statusJob(), ...over });

  const STATUS_KEYS = ['attempts', 'completedAt', 'createdAt', 'error', 'jobId', 'processedAt', 'progress', 'settings', 'stage', 'state'];
  const ROW_KEYS = ['completedAt', 'createdAt', 'episodeId', 'error', 'format', 'jobId', 'platform', 'progress', 'quality', 'resolution'];

  const noSecrets = (body) => {
    const text = JSON.stringify(body);
    for (const secret of SECRETS) expect(text).not.toContain(secret);
    expect(text).not.toContain('s3Url');
    expect(text).not.toContain('aFutureWorkerFieldNobodyPlannedFor');
    expect(text).not.toContain('/var/exports');
    expect(text).not.toContain('ffmpeg');
  };

  // ---- status ------------------------------------------------------------

  test('a completed status response excludes the internal result entirely', async () => {
    const job = statusJob();
    mockJob.value = job;
    const res = await request(app).get('/api/v1/export/status/job-1');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(STATUS_KEYS);
    expect(res.body).not.toHaveProperty('result');
    noSecrets(res.body);
    // The internal result is untouched, so the download route can still use it.
    expect(job.returnvalue).toEqual(FUTURE);
  });

  test('arbitrary future result properties cannot reach the status response', async () => {
    mockJob.value = statusJob({ returnvalue: { ...FUTURE, somethingElseEntirely: PROVIDER_DETAIL } });
    const res = await request(app).get('/api/v1/export/status/job-1');
    expect(Object.keys(res.body).sort()).toEqual(STATUS_KEYS);
    expect(JSON.stringify(res.body)).not.toContain('somethingElseEntirely');
  });

  test.each([['waiting'], ['active'], ['delayed']])(
    'the %s state keeps its established meaning and exposes no failure message',
    async (state) => {
      mockJob.value = statusJob({ getState: async () => state, failedReason: PROVIDER_DETAIL });
      const res = await request(app).get('/api/v1/export/status/job-1');
      expect(res.body.state).toBe(state);
      expect(res.body.error).toBeNull();
      noSecrets(res.body);
    },
  );

  test('a failed status exposes only the fixed message', async () => {
    mockJob.value = statusJob({ getState: async () => 'failed' });
    const res = await request(app).get('/api/v1/export/status/job-1');
    expect(res.body.error).toBe('The export encountered a processing error.');
    expect(Object.keys(res.body).sort()).toEqual(STATUS_KEYS);
    noSecrets(res.body);
  });

  test('a completed job does not expose a stale failure reason', async () => {
    mockJob.value = statusJob({ failedReason: `${PROVIDER_DETAIL} ${RAW_URL}` });
    const res = await request(app).get('/api/v1/export/status/job-1');
    expect(res.body.error).toBeNull();
    noSecrets(res.body);
  });

  test('a legitimate zero progress is preserved', async () => {
    mockJob.value = statusJob({ progress: () => 0 });
    const res = await request(app).get('/api/v1/export/status/job-1');
    expect(res.body.progress).toBe(0);
  });

  test.each([
    ['a storage string', RAW_URL],
    ['a nested object', { percent: { nested: RAW_URL } }],
    ['an array', [1, 2, 3]],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['an out-of-range number', 1024],
    ['a negative number', -1],
  ])('%s falls back to the established zero progress', async (_label, value) => {
    mockJob.value = statusJob({ progress: () => value });
    const res = await request(app).get('/api/v1/export/status/job-1');
    expect(res.body.progress).toBe(0);
    noSecrets(res.body);
  });

  test.each([[0], [1], [2]])('a legitimate attempt count of %i is preserved', async (attemptsMade) => {
    mockJob.value = statusJob({ attemptsMade });
    const res = await request(app).get('/api/v1/export/status/job-1');
    expect(res.body.attempts).toBe(attemptsMade);
  });

  test('retained settings echo only this router\'s own vocabulary', async () => {
    mockJob.value = statusJob();
    const res = await request(app).get('/api/v1/export/status/job-1');
    expect(res.body.settings).toEqual({ platform: 'youtube', quality: '1080p', format: 'mp4', resolution: '1920x1080' });
  });

  test.each([
    ['arbitrary text', PROVIDER_DETAIL],
    ['a storage reference', RAW_URL],
    ['an inherited property name', 'constructor'],
    ['a non-string', { nested: true }],
  ])('%s in a stored setting is not echoed', async (_label, value) => {
    mockJob.value = statusJob({
      data: { platform: value, quality: value, format: value, resolution: value, userId: 'u1' },
    });
    const res = await request(app).get('/api/v1/export/status/job-1');
    expect(res.body.settings).toEqual({ platform: null, quality: null, format: null, resolution: null });
    noSecrets(res.body);
  });

  test('a malformed stored timestamp yields null rather than throwing', async () => {
    mockJob.value = statusJob({ timestamp: Number.NaN, processedOn: 'not-a-time', finishedOn: -1 });
    const res = await request(app).get('/api/v1/export/status/job-1');
    expect(res.status).toBe(200);
    expect(res.body.createdAt).toBeNull();
    expect(res.body.processedAt).toBeNull();
    expect(res.body.completedAt).toBeNull();
  });

  test('the HTTP stage field remains null', async () => {
    mockJob.value = statusJob({ progress: () => ({ percent: 42, stage: PROVIDER_DETAIL }) });
    const res = await request(app).get('/api/v1/export/status/job-1');
    expect(res.body.stage).toBeNull();
    noSecrets(res.body);
  });

  test('a missing job still answers 404 with its established body', async () => {
    mockJob.value = null;
    const res = await request(app).get('/api/v1/export/status/job-1');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Export job not found' });
  });

  // ---- list --------------------------------------------------------------

  const stubList = ({ waiting = [], active = [], completed = [], failed = [] }) => {
    queue.videoQueue.getWaiting.mockResolvedValueOnce(waiting);
    queue.videoQueue.getActive.mockResolvedValueOnce(active);
    queue.videoQueue.getCompleted.mockResolvedValueOnce(completed);
    queue.videoQueue.getFailed.mockResolvedValueOnce(failed);
  };

  test('the list envelope is preserved and every row excludes the internal result', async () => {
    queue.getQueueStats.mockResolvedValueOnce({ waiting: 1, active: 0, completed: 2, failed: 0, delayed: 0 });
    const job = listJob();
    stubList({ completed: [job] });
    const res = await request(app).get('/api/v1/exports');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['exports', 'queueStats', 'total']);
    expect(res.body.total).toBe(1);
    expect(res.body.queueStats).toEqual({ waiting: 1, active: 0, completed: 2, failed: 0, delayed: 0 });
    expect(Object.keys(res.body.exports[0]).sort()).toEqual(ROW_KEYS);
    expect(res.body.exports[0]).not.toHaveProperty('result');
    expect(res.body.exports[0]).not.toHaveProperty('episodeTitle');
    noSecrets(res.body);
    expect(job.returnvalue).toEqual(FUTURE);          // stored job untouched
  });

  test('episodeTitle is absent without the stored job data being changed', async () => {
    const job = listJob({ data: { ...listJob().data, episode: { title: FILE_NAME } } });
    stubList({ completed: [job] });
    const res = await request(app).get('/api/v1/exports');
    expect(res.body.exports[0]).not.toHaveProperty('episodeTitle');
    expect(job.data.episode).toEqual({ title: FILE_NAME });
    noSecrets(res.body);
  });

  test('only a row found in the failed group carries the fixed message', async () => {
    stubList({
      waiting: [listJob({ id: 'w' })],
      active: [listJob({ id: 'a' })],
      completed: [listJob({ id: 'c' })],
      failed: [listJob({ id: 'f' })],
    });
    const res = await request(app).get('/api/v1/exports');
    const byId = Object.fromEntries(res.body.exports.map((r) => [r.jobId, r.error]));
    expect(byId).toEqual({
      w: null,
      a: null,
      c: null,
      f: 'The export encountered a processing error.',
    });
    noSecrets(res.body);
  });

  test('no per-row queue-state lookup is introduced', async () => {
    const getState = jest.fn(async () => 'completed');
    stubList({ completed: [listJob({ getState })], failed: [listJob({ id: 'f', getState })] });
    // These four mocks are module-level and their CALL HISTORIES accumulate
    // across this file: jest.config.js sets no clearMocks, and the top-level
    // beforeEach resets the other doubles but not these. So the measurement is
    // a delta around this one request, not a cumulative total.
    //
    // The expected value of 1 is derived from the route itself -- a single
    // Promise.all over the four groups (src/routes/export.js:448-453) -- NOT
    // from the observed history. Two rows are returned here, so an exact 1 per
    // getter is what proves the cost does not grow with rows: a per-row read
    // would make the delta 2 or 3, and a redundant second request-level read
    // of any group would make it 2. Either way this fails.
    const calls = () => ({
      waiting: queue.videoQueue.getWaiting.mock.calls.length,
      active: queue.videoQueue.getActive.mock.calls.length,
      completed: queue.videoQueue.getCompleted.mock.calls.length,
      failed: queue.videoQueue.getFailed.mock.calls.length,
    });
    const before = calls();
    await request(app).get('/api/v1/exports');
    const after = calls();
    expect(getState).not.toHaveBeenCalled();
    expect({
      waiting: after.waiting - before.waiting,
      active: after.active - before.active,
      completed: after.completed - before.completed,
      failed: after.failed - before.failed,
    }).toEqual({ waiting: 1, active: 1, completed: 1, failed: 1 });
  });

  test('rows belonging to another user are still filtered out', async () => {
    stubList({ completed: [listJob({ id: 'mine' }), listJob({ id: 'theirs', data: { ...listJob().data, userId: 'u2' } })] });
    const res = await request(app).get('/api/v1/exports');
    expect(res.body.exports.map((r) => r.jobId)).toEqual(['mine']);
    expect(res.body.total).toBe(1);
  });

  test('the limit parameter and descending sort are preserved', async () => {
    stubList({
      completed: [
        listJob({ id: 'older', timestamp: 1766620000000 }),
        listJob({ id: 'newer', timestamp: 1766620900000 }),
      ],
    });
    const res = await request(app).get('/api/v1/exports?limit=1');
    expect(res.body.exports.map((r) => r.jobId)).toEqual(['newer']);
    expect(res.body.total).toBe(2);
  });

  test('a legitimate zero progress is preserved in a row', async () => {
    stubList({ active: [listJob({ progress: () => 0 })] });
    const res = await request(app).get('/api/v1/exports');
    expect(res.body.exports[0].progress).toBe(0);
  });

  test('a row echoes only this router\'s own setting vocabulary', async () => {
    stubList({ completed: [listJob({ data: { platform: PROVIDER_DETAIL, quality: RAW_URL, format: 'constructor', resolution: KEY, episodeId: RAW_URL, userId: 'u1' } })] });
    const res = await request(app).get('/api/v1/exports');
    expect(res.body.exports[0]).toMatchObject({ platform: null, quality: null, format: null, resolution: null, episodeId: null });
    noSecrets(res.body);
  });
});

// ============================================================================
// 13 — the refined retained-field boundaries (S2-1B, D8-5F)
// ============================================================================
// Section 12 established that the internal result never crosses the boundary.
// These establish that the fields that DO cross it carry only values the
// existing export system can actually produce.
describe('13 — retained metadata is bounded by the existing export contracts', () => {
  const baseData = { platform: 'youtube', quality: '1080p', format: 'mp4', resolution: '1920x1080', episodeId: '4242', userId: 'u1' };
  const job = (over = {}) => ({
    id: '1',
    data: { ...baseData },
    returnvalue: { s3Url: RAW_URL },
    failedReason: PROVIDER_DETAIL,
    progress: () => 42,
    attemptsMade: 0,
    timestamp: 1766620800000,
    processedOn: null,
    finishedOn: null,
    getState: async () => 'completed',
    ...over,
  });
  const status = async (over) => {
    mockJob.value = job(over);
    return request(app).get('/api/v1/export/status/1');
  };
  const listOne = async (over, group = 'completed') => {
    const groups = { waiting: [], active: [], completed: [], failed: [] };
    groups[group] = [job(over)];
    queue.videoQueue.getWaiting.mockResolvedValueOnce(groups.waiting);
    queue.videoQueue.getActive.mockResolvedValueOnce(groups.active);
    queue.videoQueue.getCompleted.mockResolvedValueOnce(groups.completed);
    queue.videoQueue.getFailed.mockResolvedValueOnce(groups.failed);
    return request(app).get('/api/v1/exports');
  };

  // ---- resolution: every value the creation workflow can store ----------
  // 1920x1080 and 1080x1920 are reachable from both maps; the full set is the
  // union of the platform defaults and the quality presets.
  test.each([
    ['3840x2160'], ['1920x1080'], ['1280x720'], ['854x480'],
    ['1080x1920'], ['1200x675'], ['1080x1080'], ['2560x1440'],
  ])('the supported resolution %s is preserved', async (resolution) => {
    const res = await status({ data: { ...baseData, resolution } });
    expect(res.body.settings.resolution).toBe(resolution);
  });

  test('the youtube fallback resolution is preserved', async () => {
    const res = await status({ data: { ...baseData, platform: 'youtube', resolution: '1920x1080' } });
    expect(res.body.settings.resolution).toBe('1920x1080');
  });

  test.each([
    ['an unsupported dimension that still matches WxH', '1234x567'],
    ['an excessively large dimension', '999999x999999'],
    ['appended text', '1920x1080; DROP'],
    ['leading whitespace', ' 1920x1080'],
    ['trailing whitespace', '1920x1080 '],
    ['internal whitespace', '1920 x 1080'],
    ['a storage reference', RAW_URL],
    ['arbitrary text', PROVIDER_DETAIL],
    ['an array', ['1920x1080']],
    ['an object', { width: 1920, height: 1080 }],
    ['an object with a conforming toString', { toString: () => '1920x1080' }],
    ['an empty string', ''],
    ['null', null],
    ['a number', 1920],
  ])('%s is reported as null rather than a valid resolution', async (_label, resolution) => {
    const res = await status({ data: { ...baseData, resolution } });
    expect(res.body.settings.resolution).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain('1920x1080');
  });

  test('a missing resolution is reported as null', async () => {
    const res = await status({ data: { platform: 'youtube', quality: '1080p', format: 'mp4', userId: 'u1' } });
    expect(res.body.settings.resolution).toBeNull();
  });

  // ---- timestamps: validity, not just finiteness ------------------------
  test('a legitimate timestamp is converted', async () => {
    const res = await status({ timestamp: 1766620800000 });
    expect(res.body.createdAt).toBe(new Date(1766620800000).toISOString());
  });

  test.each([
    ['missing', undefined],
    ['null', null],
    ['zero', 0],
    ['negative', -1],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
    ['a finite value past the supported Date range', 8.64e15 + 1],
    ['a far larger finite value', 1e20],
    ['an arbitrary string', PROVIDER_DETAIL],
    ['a numeric string', '1766620800000'],
    ['an array', [1766620800000]],
    ['an object', { then: 1766620800000 }],
  ])('a %s timestamp yields null and never a 500', async (_label, timestamp) => {
    const res = await status({ timestamp, processedOn: timestamp, finishedOn: timestamp });
    expect(res.status).toBe(200);
    expect(res.body.createdAt).toBeNull();
    expect(res.body.processedAt).toBeNull();
    expect(res.body.completedAt).toBeNull();
  });

  test('the exact upper boundary of the supported Date range is still converted', async () => {
    const res = await status({ timestamp: 8.64e15 });
    expect(res.status).toBe(200);
    expect(res.body.createdAt).toBe(new Date(8.64e15).toISOString());
  });

  test('malformed list timestamps do not turn the list into a 500', async () => {
    const res = await listOne({ timestamp: 1e20, finishedOn: Number.NaN });
    expect(res.status).toBe(200);
    expect(res.body.exports[0].createdAt).toBeNull();
    expect(res.body.exports[0].completedAt).toBeNull();
  });

  // ---- state -------------------------------------------------------------
  test.each([['completed'], ['failed'], ['delayed'], ['active'], ['waiting'], ['paused'], ['stuck']])(
    'the Bull state %s is preserved',
    async (state) => {
      const res = await status({ getState: async () => state });
      expect(res.body.state).toBe(state);
    },
  );

  test.each([
    ['arbitrary diagnostic text', PROVIDER_DETAIL],
    ['a storage reference', RAW_URL],
    ['an object', { state: 'completed' }],
    ['null', null],
  ])('%s in the state field falls back to stuck, not completed or failed', async (_label, state) => {
    const res = await status({ getState: async () => state });
    expect(res.body.state).toBe('stuck');
    expect(res.body.error).toBeNull();
    for (const secret of SECRETS) expect(JSON.stringify(res.body)).not.toContain(secret);
  });

  // ---- identifiers --------------------------------------------------------
  test.each([['1'], ['999999'], [42]])('the queue-generated job identifier %s is preserved', async (id) => {
    const res = await status({ id });
    expect(res.body.jobId).toBe(String(id));
  });

  test.each([
    ['a storage reference', RAW_URL],
    ['a path', '../../etc/passwd'],
    ['arbitrary text with spaces', PROVIDER_DETAIL + ' and more'],
    ['an over-long value', '1'.repeat(65)],
    ['an object', { id: 1 }],
    ['an empty string', ''],
  ])('%s in the job identifier is reported as null', async (_label, id) => {
    const res = await status({ id });
    expect(res.body.jobId).toBeNull();
    expect(res.status).toBe(200);
  });

  // episodes.id is a UUID column (src/models/Episode.js:17-22,
  // src/migrations/20240101000001-create-episodes.js:6-11; no later migration
  // alters it), so a legitimate episode identifier is a canonical hyphenated
  // UUID of ANY version -- the UUIDV4 default is a generator, not a column
  // constraint. The value is reported EXACTLY as stored: the response must not
  // re-case or otherwise normalize it, because the worker builds
  // `exports/<episodeId>/...` from the same raw string and a normalized report
  // would name a different namespace than the stored object.
  test.each([
    ['lower case', '7f1c2b4e-9d3a-4c15-8e6f-0a1b2c3d4e5f'],
    ['upper case', '7F1C2B4E-9D3A-4C15-8E6F-0A1B2C3D4E5F'],
    ['mixed case', '7f1C2b4E-9d3A-4c15-8E6f-0a1B2c3D4e5F'],
    ['a version 1 identifier', 'c232ab00-9414-11ec-b3c8-9f6bdeced846'],
    ['a nil identifier', '00000000-0000-0000-0000-000000000000'],
    // These two are the rows that DISTINGUISH the application pattern from the
    // installed uuid 9.0.1 validator, which accepts v1 and nil but refuses a
    // version nibble of 6-8 and any variant nibble outside [89ab]. The
    // PostgreSQL uuid column imposes neither constraint, so both are
    // legitimate stored values and must survive projection.
    ['a version 7 identifier', '018f1c2b-4e9d-7a15-8e6f-0a1b2c3d4e5f'],
    ['a non-RFC-4122 variant', '7f1c2b4e-9d3a-4c15-0e6f-0a1b2c3d4e5f'],
  ])('a legitimate episode UUID in %s survives the list response', async (_label, episodeId) => {
    const res = await listOne({ data: { ...baseData, episodeId } });
    expect(res.body.exports[0].episodeId).toBe(episodeId);
  });

  // The decimal forms this suite previously required are NOT episode
  // identifiers under that schema. The assertion is corrected, not relaxed:
  // each is now required to be refused.
  test.each([['4242'], ['1'], [7], ['1'.repeat(19)]])(
    'the decimal episode identifier %p is refused',
    async (episodeId) => {
      const res = await listOne({ data: { ...baseData, episodeId } });
      expect(res.body.exports[0].episodeId).toBeNull();
    },
  );

  // Absent and null are distinct from malformed, and all three are omitted.
  test('a missing episode identifier is reported as null', async () => {
    const { episodeId: _dropped, ...withoutEpisode } = baseData;
    const res = await listOne({ data: withoutEpisode });
    expect(res.body.exports[0].episodeId).toBeNull();
  });

  test('a null episode identifier is reported as null', async () => {
    const res = await listOne({ data: { ...baseData, episodeId: null } });
    expect(res.body.exports[0].episodeId).toBeNull();
  });

  // The job identifier contract is independent: '4242' is a legitimate EXPORT
  // JOB identifier even though it is not a legitimate episode identifier.
  test('the job identifier contract is unchanged by the episode correction', async () => {
    const res = await listOne({ data: { ...baseData, episodeId: '4242' } });
    expect(res.body.exports[0].jobId).toBe('1');
    expect(res.body.exports[0].episodeId).toBeNull();
  });

  test.each([
    ['a storage reference', RAW_URL],
    ['a path', 'exports/4242'],
    ['a hyphenated value', 'ep-4242'],
    ['arbitrary text', PROVIDER_DETAIL],
    ['an object', { id: 4242 }],
    ['an over-long digit string', '1'.repeat(20)],
    ['a UUID missing its hyphens', '7f1c2b4e9d3a4c158e6f0a1b2c3d4e5f'],
    ['a UUID with a short group', '7f1c2b4e-9d3a-4c15-8e6f-0a1b2c3d4e5'],
    ['a UUID with a long group', '7f1c2b4e-9d3a-4c15-8e6f-0a1b2c3d4e5f0'],
    ['a UUID with a non-hex character', '7f1c2b4e-9d3a-4c15-8e6f-0a1b2c3d4e5g'],
    ['a UUID in braces', '{7f1c2b4e-9d3a-4c15-8e6f-0a1b2c3d4e5f}'],
    ['a UUID with surrounding space', ' 7f1c2b4e-9d3a-4c15-8e6f-0a1b2c3d4e5f '],
    ['a UUID inside a storage key', 'exports/7f1c2b4e-9d3a-4c15-8e6f-0a1b2c3d4e5f/1.mp4'],
    ['a boolean', true],
    ['an array', ['7f1c2b4e-9d3a-4c15-8e6f-0a1b2c3d4e5f']],
    ['a UUID with a trailing newline', '7f1c2b4e-9d3a-4c15-8e6f-0a1b2c3d4e5f\n'],
    ['a UUID with a trailing carriage return', '7f1c2b4e-9d3a-4c15-8e6f-0a1b2c3d4e5f\r'],
  ])('%s in the episode identifier is reported as null', async (_label, episodeId) => {
    const res = await listOne({ data: { ...baseData, episodeId } });
    expect(res.body.exports[0].episodeId).toBeNull();
  });

  // ---- attempts -----------------------------------------------------------
  test.each([[0], [1], [3], [Number.MAX_SAFE_INTEGER]])('the attempt count %p is preserved', async (attemptsMade) => {
    const res = await status({ attemptsMade });
    expect(res.body.attempts).toBe(attemptsMade);
  });

  test.each([
    ['fractional', 1.5],
    ['negative', -1],
    ['unsafe', Number.MAX_SAFE_INTEGER + 2],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['a string', '3'],
    ['an object', { attempts: 3 }],
    ['an array', [3]],
  ])('a %s attempt count falls back to zero', async (_label, attemptsMade) => {
    const res = await status({ attemptsMade });
    expect(res.body.attempts).toBe(0);
  });

  // ---- queue statistics ---------------------------------------------------
  test('the five queue counts are selected by name and legitimate zeros preserved', async () => {
    queue.getQueueStats.mockResolvedValueOnce({
      waiting: 0, active: 0, completed: 7, failed: 0, delayed: 2,
      aFutureCounter: PROVIDER_DETAIL, bucket: BUCKET,
    });
    const res = await listOne({});
    expect(Object.keys(res.body.queueStats).sort()).toEqual(['active', 'completed', 'delayed', 'failed', 'waiting']);
    expect(res.body.queueStats).toEqual({ waiting: 0, active: 0, completed: 7, failed: 0, delayed: 2 });
    expect(JSON.stringify(res.body)).not.toContain('aFutureCounter');
    for (const secret of SECRETS) expect(JSON.stringify(res.body)).not.toContain(secret);
  });

  test.each([
    ['a non-numeric count', { waiting: PROVIDER_DETAIL, active: 1, completed: 1, failed: 1, delayed: 1 }],
    ['a negative count', { waiting: -5, active: 1, completed: 1, failed: 1, delayed: 1 }],
    ['a fractional count', { waiting: 1.5, active: 1, completed: 1, failed: 1, delayed: 1 }],
    ['an absent statistics object', undefined],
  ])('%s is bounded to zero without disturbing the envelope', async (_label, stats) => {
    queue.getQueueStats.mockResolvedValueOnce(stats);
    const res = await listOne({});
    expect(res.status).toBe(200);
    expect(res.body.queueStats.waiting).toBe(0);
    expect(Object.keys(res.body).sort()).toEqual(['exports', 'queueStats', 'total']);
  });
});


// ============================================================================
// 14 — ONE STORAGE AUTHORIZATION DECISION, CONSUMED BY BOTH RETRIEVAL ROUTES
//
// The download route used to apply the strict parser and a general `exports/`
// prefix; the file route applied neither, and called headObject and getObject
// on whatever its own inline parse produced. Both now consume the same decision
// (src/services/exportStorageAuthorization.js), so these cases run the SAME
// table against both paths and establish that a refusal reaches no signer, no
// metadata lookup and no retrieval.
//
// What these do NOT establish: that the deployed API and worker resolve the
// same bucket, anything about historical queue records, or exact job-to-object
// binding. The namespace is episode-level by design.
// ============================================================================
describe('14 — both retrieval routes consume one storage decision', () => {
  const ROUTES = [
    ['download', '/api/v1/export/download/job-1'],
    ['file', '/api/v1/export/file/job-1'],
  ];
  const stored = (over) => {
    mockJob.value = { ...completedJob(), ...over };
  };
  const queueCalls = () => queue.getExportJob.mock.calls.length;

  describe.each(ROUTES)('the %s route', (_name, path) => {
    test.each([
      ['another bucket', `https://someone-elses-bucket.s3.amazonaws.com/${KEY}`],
      ['another episode namespace', `https://${BUCKET}.s3.amazonaws.com/exports/00000000-0000-0000-0000-000000000000/1.mp4`],
      ['a misleading identifier suffix', `https://${BUCKET}.s3.amazonaws.com/exports/${EPISODE}extra/1.mp4`],
      ['no exports prefix', `https://${BUCKET}.s3.amazonaws.com/${EPISODE}/1.mp4`],
      ['the bare namespace', `https://${BUCKET}.s3.amazonaws.com/exports/${EPISODE}/`],
      ['a path-style reference', `https://s3.us-west-2.amazonaws.com/${BUCKET}/${KEY}`],
      ['an encoded backslash', `https://${BUCKET}.s3.amazonaws.com/exports/${EPISODE}/a%5Cb.mp4`],
      ['an encoded dot segment', `https://${BUCKET}.s3.amazonaws.com/exports/${EPISODE}/%2E%2E%2Fx.mp4`],
      // D8-7G §4: these two were AUTHORIZED by D8-7F and are now refused,
      // because URL parsing normalized them into a different reference than the
      // one supplied. Exercised on both routes, not only in the pure module.
      ['a literal backslash', `https://${BUCKET}.s3.amazonaws.com/exports/${EPISODE}\\1.mp4`],
      ['an encoded separator', `https://${BUCKET}.s3.amazonaws.com/exports%2F${EPISODE}%2F1.mp4`],
      ['a literal dot segment', `https://${BUCKET}.s3.amazonaws.com/exports/${EPISODE}/../x.mp4`],
      ['a padded reference', ` https://${BUCKET}.s3.amazonaws.com/${KEY} `],
      // D8-7H §4/§8: an explicitly supplied authority port, which URL
      // normalization would otherwise drop for the default port.
      ['an explicit default port', `https://${BUCKET}.s3.amazonaws.com:443/${KEY}`],
      ['an explicit non-default port', `https://${BUCKET}.s3.amazonaws.com:8443/${KEY}`],
      ['a signed reference carrying a query', SIGNED],
    ])('refuses %s with the neutral 404 and retrieves nothing', async (_label, url) => {
      stored({ returnvalue: { s3Url: url, fileName: FILE_NAME, episodeId: EPISODE } });
      const before = queueCalls();

      const res = await request(app).get(path);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'Download not available', message: 'This export has no download available.' });
      expect(JSON.stringify(res.body)).not.toMatch(/again/i);
      expect(res.headers['cache-control']).toBe('private, no-store');
      // Nothing was signed, no metadata was read, nothing was retrieved.
      expect(mockPresign).not.toHaveBeenCalled();
      expect(mockHeadObject).not.toHaveBeenCalled();
      expect(mockCreateReadStream).not.toHaveBeenCalled();
      // Exactly one job lookup, the existing one.
      expect(queueCalls() - before).toBe(1);
      expectNothingIdentifying();
    });

    test.each([
      ['conflicting references', { downloadUrl: `https://${BUCKET}.s3.amazonaws.com/exports/${EPISODE}/1.mp4`, s3Url: RAW_URL }],
      ['a non-string reference', { s3Url: { url: RAW_URL } }],
      ['a whitespace-only reference', { s3Url: '   ' }],
      ['no reference at all', {}],
    ])('refuses %s with the neutral 404', async (_label, rv) => {
      stored({ returnvalue: { ...rv, fileName: FILE_NAME, episodeId: EPISODE } });

      const res = await request(app).get(path);

      expect(res.status).toBe(404);
      expect(res.body.message).toBe('This export has no download available.');
      expect(mockPresign).not.toHaveBeenCalled();
      expect(mockHeadObject).not.toHaveBeenCalled();
      expect(mockCreateReadStream).not.toHaveBeenCalled();
      expectNothingIdentifying();
    });

    test.each([
      ['a missing episode identifier', {}],
      ['a decimal episode identifier', { episodeId: '4242' }],
      ['a malformed episode identifier', { episodeId: 'not-a-uuid' }],
    ])('refuses %s without falling back to the general exports/ namespace', async (_label, data) => {
      stored({ data: { format: 'mp4', ...data } });

      const res = await request(app).get(path);

      expect(res.status).toBe(404);
      expect(mockPresign).not.toHaveBeenCalled();
      expect(mockCreateReadStream).not.toHaveBeenCalled();
      expectNothingIdentifying();
    });

    test('refuses a case-only episode disagreement', async () => {
      stored({ returnvalue: { s3Url: RAW_URL, fileName: FILE_NAME, episodeId: EPISODE.toUpperCase() } });

      const res = await request(app).get(path);

      expect(res.status).toBe(404);
      expect(mockPresign).not.toHaveBeenCalled();
      expect(mockCreateReadStream).not.toHaveBeenCalled();
    });

    test('answers 503, not 404, when no export bucket is configured', async () => {
      const saved = process.env.S3_PROCESSED_VIDEOS_BUCKET;
      delete process.env.S3_PROCESSED_VIDEOS_BUCKET;
      try {
        const res = await request(app).get(path);

        expect(res.status).toBe(503);
        expect(res.body).toEqual({
          error: 'Export storage unavailable',
          message: 'Downloads are temporarily unavailable. Please try again later.',
        });
        // A server configuration fault must never advise rendering again.
        expect(JSON.stringify(res.body)).not.toMatch(/render|again\s+to\s+get/i);
        expect(res.headers['cache-control']).toBe('private, no-store');
        expect(mockPresign).not.toHaveBeenCalled();
        expect(mockHeadObject).not.toHaveBeenCalled();
        expect(mockCreateReadStream).not.toHaveBeenCalled();
        expectNothingIdentifying();
      } finally {
        process.env.S3_PROCESSED_VIDEOS_BUCKET = saved;
      }
    });

    test('answers 503 when the configured bucket is not a usable name', async () => {
      const saved = process.env.S3_PROCESSED_VIDEOS_BUCKET;
      process.env.S3_PROCESSED_VIDEOS_BUCKET = '   ';
      try {
        const res = await request(app).get(path);

        expect(res.status).toBe(503);
        expect(res.body.error).toBe('Export storage unavailable');
        expect(mockPresign).not.toHaveBeenCalled();
        expect(mockCreateReadStream).not.toHaveBeenCalled();
        expectNothingIdentifying();
      } finally {
        process.env.S3_PROCESSED_VIDEOS_BUCKET = saved;
      }
    });

    // D8-9C -- the dotted-bucket compatibility restriction lives in the shared
    // selector, so it reaches retrieval and the producer through ONE rule. The
    // installed SDK would address such a bucket path-style, which the strict
    // reference parser refuses, so a job could upload and never be retrievable.
    // Refusing the configuration itself is what keeps the two from disagreeing.
    test('answers 503 when the configured export bucket carries a dot', async () => {
      const saved = process.env.S3_PROCESSED_VIDEOS_BUCKET;
      process.env.S3_PROCESSED_VIDEOS_BUCKET = 'prime.exports';
      try {
        const res = await request(app).get(path);

        expect(res.status).toBe(503);
        expect(res.body.error).toBe('Export storage unavailable');
        expect(res.headers['cache-control']).toBe('private, no-store');
        expect(mockPresign).not.toHaveBeenCalled();
        expect(mockHeadObject).not.toHaveBeenCalled();
        expect(mockCreateReadStream).not.toHaveBeenCalled();
        expectNothingIdentifying();
      } finally {
        process.env.S3_PROCESSED_VIDEOS_BUCKET = saved;
      }
    });

    test('a non-completed job is still refused before the storage decision', async () => {
      stored({ getState: async () => 'active' });

      const res = await request(app).get(path);

      expect(res.status).toBe(400);
      expect(mockPresign).not.toHaveBeenCalled();
      expect(mockCreateReadStream).not.toHaveBeenCalled();
    });
  });

  test('a conforming export still signs, on the existing download contract', async () => {
    stored({});

    const res = await request(app).get('/api/v1/export/download/job-1');

    expect(res.status).toBe(200);
    expect(res.body.downloadUrl).toBe(SIGNED);
    expect(mockPresign).toHaveBeenCalledTimes(1);
    expectNothingIdentifying();
  });

  test('a conforming export still streams, on the existing file contract', async () => {
    stored({});

    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.status).toBe(200);
    expect(mockCreateReadStream).toHaveBeenCalledTimes(1);
    expectNothingIdentifying();
  });

  test('the regional virtual-host form the file route used to reject now streams', async () => {
    stored({ returnvalue: { s3Url: `https://${BUCKET}.s3.us-west-2.amazonaws.com/${KEY}`, fileName: FILE_NAME, episodeId: EPISODE } });

    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.status).toBe(200);
    expect(mockCreateReadStream).toHaveBeenCalledTimes(1);
  });
});

// ============================================================================
// 15 — D8-9A: the version 1 export-instance binding, on both retrieval routes
// ============================================================================
describe('15 — both retrieval routes enforce the version 1 binding', () => {
  const ROUTES = [
    ['download', '/api/v1/export/download/job-1'],
    ['file', '/api/v1/export/file/job-1'],
  ];
  const INSTANCE = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
  const OTHER_INSTANCE = '11112222-3333-4444-8555-666677778888';
  const UPLOAD = 'f0e1d2c3-b4a5-4968-9a7b-6c5d4e3f2a1b';
  const V1_KEY = `exports/${EPISODE}/${INSTANCE}/${UPLOAD}.mp4`;
  const V1_URL = `https://${BUCKET}.s3.amazonaws.com/${V1_KEY}`;

  // A completed version 1 job: the requirement in job data, the evidence in the
  // return value, exactly as the compatible worker now produces it.
  const v1Job = (dataOver = {}, rvOver = {}) => ({
    ...completedJob(),
    data: { format: 'mp4', episodeId: EPISODE, bindingVersion: 1, exportInstanceId: INSTANCE, ...dataOver },
    returnvalue: { videoUrl: V1_URL, objectKey: V1_KEY, fileName: FILE_NAME, episodeId: EPISODE, ...rvOver },
  });
  const atKey = (key, dataOver = {}) =>
    v1Job(dataOver, { videoUrl: `https://${BUCKET}.s3.amazonaws.com/${key}`, objectKey: key });

  const queueCalls = () => queue.getExportJob.mock.calls.length;
  const expectRetrievedNothing = () => {
    expect(mockPresign).not.toHaveBeenCalled();
    expect(mockHeadObject).not.toHaveBeenCalled();
    expect(mockCreateReadStream).not.toHaveBeenCalled();
  };

  // D8-12B. These refusals were already exercised here; what was never asserted
  // is what the route then SAYS about them. Ten of the codes reached below had
  // no entry in the route's diagnostic map, so each logged `[Export] undefined`
  // and named no rule at all.
  //
  // The sentences are written out rather than read from the implementation: the
  // map is private to the route module, and a test that imported it would
  // assert only that a value equals itself.
  const SAID = {
    namespace: 'A stored export reference was outside its own episode namespace.',
    shape: 'A stored export reference had an object name of the wrong shape.',
    upload: 'A stored export reference carried an unusable upload identifier.',
    ambiguous: 'A stored export reference could not be read unambiguously.',
    bucket: 'A stored export reference named a bucket this service does not serve.',
    versionInvalid: 'A completed export recorded an unusable binding version.',
    versionUnsupported: 'A completed export recorded a binding version this service does not serve.',
    incomplete: 'A completed export recorded an incomplete storage binding.',
    instance: 'A completed export recorded an unusable export instance.',
    keyMissing: 'A completed export recorded no completion key for its binding.',
    keyMismatch: 'A completed export recorded a completion key that disagrees with its reference.',
    urlMissing: 'A completed export recorded no download reference for its binding.',
  };

  // The suite's beforeEach installs the console spies and its afterEach restores
  // them, so `console.warn` IS the spy here and its recorded calls belong to this
  // invocation alone -- unlike a double that outlives a case, this one needs no
  // boundary, and none is taken.
  //
  // The WHOLE argument list is asserted, not a search within it: an extra
  // warning, a wrong sentence, a leaked value or an `undefined` all fail. That
  // is also the positive control -- it cannot pass unless the refusal branch
  // actually ran and logged.
  const expectSaid = (sentence) => {
    expect(console.warn.mock.calls).toEqual([[`[Export] ${sentence}`]]);
  };

  describe.each(ROUTES)('the %s route', (_name, path) => {
    test.each([
      ['another export instance', `exports/${EPISODE}/${OTHER_INSTANCE}/${UPLOAD}.mp4`, SAID.namespace],
      ['another episode', `exports/00000000-0000-0000-0000-000000000000/${INSTANCE}/${UPLOAD}.mp4`, SAID.namespace],
      ['a misleading instance suffix', `exports/${EPISODE}/${INSTANCE}extra/${UPLOAD}.mp4`, SAID.namespace],
      ['the episode namespace alone', `exports/${EPISODE}/${UPLOAD}.mp4`, SAID.namespace],
      ['a further nested segment', `exports/${EPISODE}/${INSTANCE}/more/${UPLOAD}.mp4`, SAID.shape],
      ['a timestamp upload name', `exports/${EPISODE}/${INSTANCE}/1766620800000.mp4`, SAID.upload],
      ['an uppercase upload identifier', `exports/${EPISODE}/${INSTANCE}/F0E1D2C3-B4A5-4968-9A7B-6C5D4E3F2A1B.mp4`, SAID.upload],
      ['the wrong suffix', `exports/${EPISODE}/${INSTANCE}/${UPLOAD}.mov`, SAID.shape],
      // D8-12B. An encoded dot segment is screened off the RAW reference, ahead
      // of parsing and ahead of the bucket check, so it is the one binding
      // refusal this group did not already reach.
      ['an encoded dot segment', `exports/${EPISODE}/${INSTANCE}/${UPLOAD}%2e.mp4`, SAID.ambiguous],
    ])('refuses %s with the neutral 404, retrieves nothing and names the rule', async (_label, key, said) => {
      mockJob.value = atKey(key);
      const before = queueCalls();

      const res = await request(app).get(path);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        error: 'Download not available',
        message: 'This export has no download available.',
      });
      expect(res.headers['cache-control']).toContain('no-store');
      expectRetrievedNothing();
      expect(queueCalls()).toBe(before + 1);
      expectSaid(said);
    });

    test.each([
      ['a wrong configured bucket', () => v1Job({}, { videoUrl: `https://someone-elses-bucket.s3.amazonaws.com/${V1_KEY}` }), SAID.bucket],
      ['missing completion evidence', () => v1Job({}, { objectKey: undefined }), SAID.keyMissing],
      ['a retained key that disagrees', () => v1Job({}, { objectKey: `exports/${EPISODE}/${OTHER_INSTANCE}/${UPLOAD}.mp4` }), SAID.keyMismatch],
      ['a missing completion URL', () => ({ ...completedJob(), data: v1Job().data, returnvalue: { s3Url: V1_URL, objectKey: V1_KEY, fileName: FILE_NAME, episodeId: EPISODE } }), SAID.urlMissing],
      ['an unsupported binding version', () => v1Job({ bindingVersion: 2 }), SAID.versionUnsupported],
      ['a malformed binding version', () => v1Job({ bindingVersion: '1' }), SAID.versionInvalid],
      ['a partial requirement, version without instance', () => v1Job({ exportInstanceId: undefined }), SAID.incomplete],
      ['a partial requirement, instance without version', () => v1Job({ bindingVersion: undefined }), SAID.incomplete],
      ['a noncanonical instance identifier', () => v1Job({ exportInstanceId: INSTANCE.toUpperCase() }), SAID.instance],
      ['completion-only binding evidence', () => ({ ...completedJob(), data: { format: 'mp4', episodeId: EPISODE }, returnvalue: { videoUrl: `https://${BUCKET}.s3.amazonaws.com/${KEY}`, objectKey: KEY, fileName: FILE_NAME, episodeId: EPISODE } }), SAID.incomplete],
    ])('refuses %s with the neutral 404, retrieves nothing and names the rule', async (_label, build, said) => {
      mockJob.value = build();
      const before = queueCalls();

      const res = await request(app).get(path);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        error: 'Download not available',
        message: 'This export has no download available.',
      });
      expectRetrievedNothing();
      expect(queueCalls()).toBe(before + 1);
      expectSaid(said);
    });

    test('a failed version 1 record does not fall back to the episode-only rule', async () => {
      // This key WOULD be authorized for a requirement-free record.
      mockJob.value = atKey(KEY);

      const res = await request(app).get(path);

      expect(res.status).toBe(404);
      expectRetrievedNothing();
    });

    test('a requirement-free record is still served', async () => {
      mockJob.value = completedJob();

      const res = await request(app).get(path);

      expect(res.status).toBe(200);
    });
  });

  // --- the authorized path, per route ---------------------------------------

  test('the download route signs the exact version 1 object', async () => {
    mockJob.value = v1Job();

    const res = await request(app).get('/api/v1/export/download/job-1');

    expect(res.status).toBe(200);
    expect(mockPresign).toHaveBeenCalledTimes(1);
    // The suite's presigner double takes (bucket, key, expiry, extra).
    expect(mockPresign.mock.calls[0][0]).toBe(BUCKET);
    expect(mockPresign.mock.calls[0][1]).toBe(V1_KEY);
  });

  test('the download route returns the signed URL and no separate binding evidence', async () => {
    mockJob.value = v1Job();
    // D8-9E. As first written this test asserted that the body contained neither
    // the bucket, nor the instance, nor the version 1 key. Two of those were
    // WRONG and the other two VACUOUS, for one reason: the suite-wide presigner
    // double is `jest.fn(async () => SIGNED)`, which ignores its arguments and
    // hands back a fixed LEGACY url, so nothing asserted about that string said
    // anything about the version 1 response. An authorized virtual-host
    // presigned URL necessarily carries the bucket as its host and the object key
    // as its path, so prohibiting those was prohibiting the signed-download
    // mechanism itself.
    //
    // Scoped to this test alone -- the shared double is left exactly as it is for
    // every other case -- the signer signs what it was actually handed, so the
    // body below is the real shape. The signing query is taken from the existing
    // fixture rather than written out again.
    const SIGNING_QUERY = SIGNED.slice(SIGNED.indexOf('?'));
    const EXPECTED_SIGNED = `https://${BUCKET}.s3.amazonaws.com/${V1_KEY}${SIGNING_QUERY}`;
    mockPresign.mockImplementationOnce(
      async (bucket, key) => `https://${bucket}.s3.amazonaws.com/${key}${SIGNING_QUERY}`,
    );

    const res = await request(app).get('/api/v1/export/download/job-1');

    expect(res.status).toBe(200);

    // The URL is the signature produced for THAT object. The bucket, the episode
    // namespace, the instance and the upload identifier all appear inside it, and
    // that is the mechanism working, not an exposure.
    expect(res.body.downloadUrl).toBe(EXPECTED_SIGNED);
    expect(res.body.downloadUrl).toContain(SIGNING_QUERY);

    // Exactly the existing permitted response fields, and no others.
    expect(Object.keys(res.body).sort()).toEqual(['downloadUrl', 'fileName', 'fileSize', 'format']);

    // What minimization actually means here: no separate binding-evidence field,
    // no raw job data and no raw Bull return value beside the link.
    const body = JSON.stringify(res.body);
    for (const field of ['objectKey', 'exportInstanceId', 'bindingVersion', 'returnvalue', 'videoUrl', 's3Url']) {
      expect(body).not.toContain(field);
    }

    // No unsigned fallback: one URL in the body, and it is NOT the stored
    // reference the job carries (D8-3C Option B).
    expect(body.match(/https:\/\//g)).toHaveLength(1);
    expect(res.body.downloadUrl).not.toBe(V1_URL);
  });

  test('the file route streams the exact version 1 object', async () => {
    mockJob.value = v1Job();

    const res = await request(app).get('/api/v1/export/file/job-1');

    expect(res.status).toBe(200);
    expect(mockHeadObject).toHaveBeenCalledTimes(1);
    expect(mockHeadObject.mock.calls[0][0]).toMatchObject({ Bucket: BUCKET, Key: V1_KEY });
  });

  test('the status response carries no binding evidence', async () => {
    mockJob.value = v1Job();

    const res = await request(app).get('/api/v1/export/status/job-1');

    const body = JSON.stringify(res.body);
    expect(body).not.toContain(INSTANCE);
    expect(body).not.toContain(V1_KEY);
    expect(body).not.toContain('objectKey');
    expect(body).not.toContain('exportInstanceId');
  });
});
