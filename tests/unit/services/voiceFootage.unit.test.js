/**
 * Voice from footage, V2 (Evoni, 2026-10-30): the pure pieces, without a
 * database. Failures are sorted into transient (retried) and permanent
 * (wait for Prepare Voice), in plain words; extraction reads only the
 * sound; the disk check sizes the audio, not the video; only Lala's lane
 * is eligible; the worker records a running job as interrupted when it is
 * stopped, and records each result through the job service only.
 */
const jobs = require('../../../src/services/voiceFootageJobs');
const extract = require('../../../src/services/voiceFootageExtract');
const worker = require('../../../src/workers/voiceFootageWorker');

describe('eligibility and the flag', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env.VOICE_FROM_FOOTAGE = saved.VOICE_FROM_FOOTAGE; process.env.VOICE_STUDIO = saved.VOICE_STUDIO; });

  test("only Lala's lane, for now; JustAWoman and Guest are not prepared", () => {
    expect(jobs.footageExtractionEnabledFor('lala')).toBe(true);
    expect(jobs.footageExtractionEnabledFor('LALA')).toBe(true);
    expect(jobs.footageExtractionEnabledFor('justawoman')).toBe(false);
    expect(jobs.footageExtractionEnabledFor('guest')).toBe(false);
    expect(jobs.footageExtractionEnabledFor(null)).toBe(false);
  });

  test('on only with VOICE_FROM_FOOTAGE=on and VOICE_STUDIO=on (off by default)', () => {
    process.env.VOICE_FROM_FOOTAGE = ''; process.env.VOICE_STUDIO = 'on';
    expect(jobs.enabled()).toBe(false);
    process.env.VOICE_FROM_FOOTAGE = 'on'; process.env.VOICE_STUDIO = '';
    expect(jobs.enabled()).toBe(false);
    process.env.VOICE_FROM_FOOTAGE = 'ON'; process.env.VOICE_STUDIO = 'on';
    expect(jobs.enabled()).toBe(true);
    process.env.VOICE_FROM_FOOTAGE = 'true';
    expect(jobs.enabled()).toBe(false);
  });

  test('a clip is keyed by itself and its original, so one original is prepared once', () => {
    expect(jobs.extractKey({ id: 'c1', s3_key_raw: 'episodes/e/raw-clips/c1/original.mp4' })).toBe('extract:c1:episodes/e/raw-clips/c1/original.mp4');
  });
});

describe('extraction pieces', () => {
  test('ffmpeg takes the first audio stream only: mono 48 kHz FLAC, no video', () => {
    const args = extract.extractArgs('http://127.0.0.1:1/x', '/tmp/o.flac', ['-reconnect', '1']);
    expect(args).toEqual(['-hide_banner', '-y', '-reconnect', '1', '-i', 'http://127.0.0.1:1/x', '-vn', '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-c:a', 'flac', '/tmp/o.flac']);
  });

  test('the disk check sizes the sound, not the 4K video: 4481.mp4 (3:04) needs about 550 MB', () => {
    const mbOf = (n) => Math.round(n / (1024 * 1024));
    expect(mbOf(extract.audioRoomNeeded(184))).toBe(550);
    expect(mbOf(extract.audioRoomNeeded(10))).toBe(550); // the 50 MB floor plus the 500 MB kept free
    expect(mbOf(extract.audioRoomNeeded(3600))).toBe(1220);
    expect(extract.audioRoomNeeded(null)).toBe(extract.audioRoomNeeded(600));
  });

  test('failures sorted: storage and network trouble is retried; the rest waits for Prepare Voice; plain words', () => {
    const c = (err) => extract.classify(err);
    const retried = [
      Object.assign(new Error('reset'), { code: 'ECONNRESET' }),
      Object.assign(new Error('x'), { $metadata: { httpStatusCode: 503 } }),
      new Error('ffmpeg failed: Error opening input: Server returned 500 Internal Server Error'),
      Object.assign(new Error('pool'), { name: 'SequelizeConnectionError' }),
    ];
    for (const e of retried) expect(c(e)).toMatchObject({ code: 'STORAGE_TROUBLE', retryable: true });
    expect(c(new Error('ENOSPC: no space left on device'))).toMatchObject({ code: 'NO_ROOM', retryable: false });
    expect(c(Object.assign(new Error('nf'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } }))).toMatchObject({ code: 'ORIGINAL_MISSING', retryable: false });
    expect(c(new Error('ffmpeg failed: took too long and was stopped'))).toMatchObject({ code: 'TIMEOUT', retryable: false });
    expect(c(new Error('ffmpeg is not installed on the server'))).toMatchObject({ code: 'NO_FFMPEG', retryable: false });
    expect(c(new Error('ffmpeg failed: Invalid data found when processing input'))).toMatchObject({ code: 'EXTRACT_FAILED', retryable: false });
    const own = new jobs.FootageJobError('NO_AUDIO', 'This clip has no sound, so there is no voice to prepare.');
    expect(c(own)).toBe(own);
    for (const e of [...retried, new Error('ENOSPC'), new Error('weird')]) expect(c(e).message).not.toMatch(/ENOSPC|ECONNRESET|Sequelize|ffmpeg failed/);
  });
});

describe('the worker loop (job service stubbed)', () => {
  const job = { id: 'j1', raw_clip_id: 'c1', attempt: 1 };
  let spies;
  beforeEach(() => {
    spies = {
      claim: jest.spyOn(jobs, 'claimNext'),
      succeed: jest.spyOn(jobs, 'succeed').mockResolvedValue({ ...job, status: 'succeeded' }),
      fail: jest.spyOn(jobs, 'fail').mockImplementation(async (s, id, w, err) => ({ job: { ...job, status: 'failed', error_code: err.code, retryable: err.retryable } })),
      log: jest.spyOn(console, 'log').mockImplementation(() => {}),
      error: jest.spyOn(console, 'error').mockImplementation(() => {}),
    };
  });
  afterEach(() => jest.restoreAllMocks());

  test('nothing due: nothing runs', async () => {
    spies.claim.mockResolvedValue(null);
    const run = jest.fn();
    expect(await worker.runOnce({ sequelize: {}, workerId: 'w', run })).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  test('a job that works is recorded as succeeded with its source', async () => {
    spies.claim.mockResolvedValue(job);
    const out = await worker.runOnce({ sequelize: {}, workerId: 'w', run: async () => ({ source: { id: 's1' }, existed: false }) });
    expect(spies.succeed).toHaveBeenCalledWith({}, 'j1', 'w', 's1');
    expect(out.status).toBe('succeeded');
  });

  test('a raw error is sorted before it is recorded: storage trouble is retryable, the raw text is only logged', async () => {
    spies.claim.mockResolvedValue(job);
    const out = await worker.runOnce({ sequelize: {}, workerId: 'w', run: async () => { throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }); } });
    expect(spies.fail.mock.calls[0][3]).toMatchObject({ code: 'STORAGE_TROUBLE', retryable: true });
    expect(out).toMatchObject({ status: 'failed', retryable: true });
    expect(spies.error).toHaveBeenCalledWith(expect.stringContaining('clip c1 failed (STORAGE_TROUBLE, will retry)'), 'ECONNRESET', 'socket hang up');
  });

  test('stopped mid-job: the running job is recorded as interrupted (retried as a new attempt), and nothing more is claimed', async () => {
    let release;
    spies.claim.mockResolvedValueOnce(job);
    const running = worker.runOnce({ sequelize: {}, workerId: 'w', run: () => new Promise((r) => { release = r; }) });
    await new Promise((r) => setImmediate(r));
    await worker.stop({}, 'SIGTERM');
    expect(spies.fail).toHaveBeenCalledWith({}, 'j1', 'w', expect.objectContaining({ code: 'INTERRUPTED', retryable: true }));
    release({ source: { id: 's1' } });
    await running;
  });
});

/**
 * The fail-closed provenance rule (Evoni, 2026-12-09). The status response
 * offers a clip's prepared audio to Voice Studio only when the stored source
 * really is that clip's extracted sound. Several of the inconsistent rows
 * below cannot be inserted at all -- voice_source_assets' own
 * voice_source_extracted constraint forbids them -- so the rule is proven
 * against the function directly rather than against a fixture. No constraint
 * is relaxed to make a test possible.
 */
describe('sourceProvenance: a source is offered only when it verifies', () => {
  const CLIP = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const EPISODE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const SOURCE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const good = (over = {}) => ({
    status: 'succeeded', raw_clip_id: CLIP, episode_id: EPISODE, output_source_id: SOURCE,
    src_kind: 'extracted', src_raw_clip_id: CLIP, src_episode_id: EPISODE,
    src_in_ms: 0, src_out_ms: 600000, src_duration_ms: 600000, src_deleted_at: null,
    ...over,
  });

  test('a sound row is offered, with its kind and duration', () => {
    expect(jobs.sourceProvenance(good())).toEqual({
      source_id: SOURCE, source_kind: 'extracted', provenance: 'extracted', source_duration_ms: 600000,
    });
  });

  test('a job that has produced nothing yet offers nothing, and is not "unverified"', () => {
    for (const j of [
      good({ status: 'queued', output_source_id: null }),
      good({ status: 'running', output_source_id: null }),
      good({ status: 'failed', output_source_id: null }),
      good({ status: 'succeeded', output_source_id: null }),
    ]) {
      expect(jobs.sourceProvenance(j)).toEqual({
        source_id: null, source_kind: null, provenance: null, source_duration_ms: null,
      });
    }
  });

  test('a source of another kind is refused, and its real kind is reported', () => {
    // The same-file case: a byte-identical upload must never pass as this
    // clip's extracted audio, because an uploaded source carries no lineage
    // and the render's placement check skips a take without one.
    const out = jobs.sourceProvenance(good({ src_kind: 'uploaded', src_raw_clip_id: null, src_in_ms: null, src_out_ms: null }));
    expect(out).toMatchObject({ source_id: null, provenance: 'unverified', source_kind: 'uploaded' });
    expect(jobs.sourceProvenance(good({ src_kind: 'recorded', src_raw_clip_id: null, src_in_ms: null, src_out_ms: null })))
      .toMatchObject({ source_id: null, provenance: 'unverified', source_kind: 'recorded' });
    expect(jobs.sourceProvenance(good({ src_kind: 'legacy', src_raw_clip_id: null, src_in_ms: null, src_out_ms: null })))
      .toMatchObject({ source_id: null, provenance: 'unverified', source_kind: 'legacy' });
  });

  test("a source of a different clip, or a different episode, is refused", () => {
    const other = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    expect(jobs.sourceProvenance(good({ src_raw_clip_id: other })))
      .toMatchObject({ source_id: null, provenance: 'unverified' });
    expect(jobs.sourceProvenance(good({ src_episode_id: other })))
      .toMatchObject({ source_id: null, provenance: 'unverified' });
  });

  test('absent lineage is refused', () => {
    expect(jobs.sourceProvenance(good({ src_raw_clip_id: null })))
      .toMatchObject({ source_id: null, provenance: 'unverified' });
  });

  test('a malformed or inverted range is refused', () => {
    for (const range of [
      { src_in_ms: null, src_out_ms: 600000 },
      { src_in_ms: 0, src_out_ms: null },
      { src_in_ms: 600000, src_out_ms: 0 },
      { src_in_ms: 500, src_out_ms: 500 },
      { src_in_ms: -1, src_out_ms: 600000 },
      { src_in_ms: 'nought', src_out_ms: 600000 },
      { src_in_ms: 1.5, src_out_ms: 600000 },
    ]) {
      expect(jobs.sourceProvenance(good(range))).toMatchObject({ source_id: null, provenance: 'unverified' });
    }
  });

  test('an unavailable source -- soft-deleted, or no row at all -- is refused', () => {
    expect(jobs.sourceProvenance(good({ src_deleted_at: new Date().toISOString() })))
      .toMatchObject({ source_id: null, provenance: 'unverified' });
    // The left join found nothing: every source column is null.
    expect(jobs.sourceProvenance(good({
      src_kind: null, src_raw_clip_id: null, src_episode_id: null, src_in_ms: null, src_out_ms: null, src_duration_ms: null,
    }))).toEqual({ source_id: null, source_kind: null, provenance: 'unverified', source_duration_ms: null });
  });
});

// Finding 3 (Evoni, 2026-12-09). createExtractedSource refuses, with 409
// SOURCE_KEY_TAKEN, to hand back a voice source of another kind that already
// holds this clip's content address. The key is the sha256 of the extracted
// bytes, so the refusal is permanent: the worker must not retry it, and must
// not tell her to press a button that re-reads and re-encodes the whole video
// to be refused again.
describe('classify: an impossible source-key conflict is permanent and says so', () => {
  const conflict = () => {
    const err = new Error("This clip's sound is already stored for this episode as another kind of voice source, so it was not prepared again. Nothing was changed.");
    err.status = 409;
    err.code = 'SOURCE_KEY_TAKEN';
    return err;
  };

  test('it keeps its own code and is never retryable', () => {
    const out = extract.classify(conflict());
    expect(out.code).toBe('SOURCE_KEY_TAKEN');
    expect(out.retryable).toBe(false);
  });

  test('it does not fall through to the generic "press Prepare Voice to try again"', () => {
    const out = extract.classify(conflict());
    expect(out.code).not.toBe('EXTRACT_FAILED');
    expect(out.message).not.toMatch(/to try again/i);
    expect(out.message).toMatch(/Prepare Voice will refuse it the same way/);
    expect(out.message).toMatch(/Nothing was changed/);
  });

  test('an unrelated failure still classifies as it did before', () => {
    expect(extract.classify(new Error('something else went wrong')).code).toBe('EXTRACT_FAILED');
    const storage = Object.assign(new Error('Connection reset'), { code: 'ECONNRESET' });
    expect(extract.classify(storage).retryable).toBe(true);
  });
});

// D5b (Evoni, 2026-12-10). A refused read — S3 403 AccessDenied — matched no
// branch and fell through to EXTRACT_FAILED, whose words send her to Prepare
// Voice. That button re-reads and re-encodes the whole video to be refused
// again: the permission has to change first. Permanent, like SOURCE_KEY_TAKEN,
// and the transient branch must keep its retries.
describe('classify: a refused read is a permanent permissions fault', () => {
  const denied = (shape) => {
    const err = new Error('Access Denied');
    return Object.assign(err, shape);
  };

  const SHAPES = {
    'name AccessDenied': { name: 'AccessDenied' },
    'Code AccessDenied': { Code: 'AccessDenied' },
    'code AccessDenied': { code: 'AccessDenied' },
    'http 403': { $metadata: { httpStatusCode: 403 } },
    '403 the SDK marked retryable': { $metadata: { httpStatusCode: 403 }, $retryable: { throttling: false } },
  };

  for (const [what, shape] of Object.entries(SHAPES)) {
    test(`${what} is STORAGE_DENIED and never retried`, () => {
      const out = extract.classify(denied(shape));
      expect(out.code).toBe('STORAGE_DENIED');
      expect(out.retryable).toBe(false);
    });
  }

  test('it does not send her to Prepare Voice, and says what has to change', () => {
    const out = extract.classify(denied({ name: 'AccessDenied' }));
    expect(out.code).not.toBe('EXTRACT_FAILED');
    expect(out.message).not.toMatch(/to try again/i);
    expect(out.message).toMatch(/not allowed to read/i);
    expect(out.message).toMatch(/storage permissions/i);
    expect(out.message).toMatch(/Nothing was changed/);
  });

  test('transient storage and network failures still retry, unchanged', () => {
    const transient = [
      Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
      Object.assign(new Error('slow down'), { $metadata: { httpStatusCode: 429 } }),
      Object.assign(new Error('Server returned 503'), { $metadata: { httpStatusCode: 503 } }),
    ];
    for (const e of transient) expect(extract.classify(e)).toMatchObject({ code: 'STORAGE_TROUBLE', retryable: true });
  });

  test('a missing original is still ORIGINAL_MISSING, not a permissions fault', () => {
    expect(extract.classify(denied({ name: 'NoSuchKey' })).code).toBe('ORIGINAL_MISSING');
    expect(extract.classify(denied({ $metadata: { httpStatusCode: 404 } })).code).toBe('ORIGINAL_MISSING');
  });
});
