/**
 * Phase A §4 (Evoni, 2026-12-16): a diagnostics failure must not reach the
 * media job. The job either made a cut-out and stored it, or it did not, and
 * nothing about measuring the run may change that answer, duplicate work,
 * block the queue or leave a promise unhandled.
 *
 * End to end through the real queue, with the same stand-in tools
 * rawClipMedia.keyClip.test.js uses: ffmpeg and ffprobe are small scripts, S3
 * is a stand-in, the database is a stand-in that applies setKeyState's
 * UPDATEs and records every statement. Nothing leaves the machine and no
 * footage is involved.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');

const saved = { ...process.env };
function restoreEnv() {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
}

const fake = { seconds: '184.0', out: '184.0', err: '', sample: 'green', sleep: '' };
const writeFake = () => fs.writeFileSync(path.join(work, 'fake.env'),
  `FAKE_SECONDS='${fake.seconds}'\nFAKE_OUT_SECONDS='${fake.out}'\nFAKE_FFMPEG_ERR='${fake.err}'\nFAKE_SAMPLE='${fake.sample}'\nFAKE_SLEEP='${fake.sleep}'\nFAKE_LOG='${path.join(work, 'ffmpeg.log')}'\n`);

let work;

beforeAll(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'rawclip-diag-'));
  const ffprobe = path.join(work, 'fake-ffprobe');
  const ffmpeg = path.join(work, 'fake-ffmpeg');
  fs.writeFileSync(ffprobe, `#!/bin/sh
. "${path.join(work, 'fake.env')}"
for a; do last="$a"; done
case "$last" in *.webm) d=$(cat "$last") ;; *) d="$FAKE_SECONDS" ;; esac
echo "{\\"format\\":{\\"duration\\":\\"$d\\"},\\"streams\\":[{\\"codec_type\\":\\"video\\",\\"width\\":1080,\\"height\\":1920,\\"avg_frame_rate\\":\\"30/1\\"}]}"
`);
  // The frame sample answers 256 green pixels, or nothing at all when
  // FAKE_SAMPLE is 'empty' - the case where there is no evidence to measure.
  fs.writeFileSync(ffmpeg, `#!/bin/sh
. "${path.join(work, 'fake.env')}"
for a; do last="$a"; done
echo "$*" >> "$FAKE_LOG"
if [ "$last" = "pipe:1" ]; then
  if [ "$FAKE_SAMPLE" = "empty" ]; then exit 0; fi
  i=0; while [ $i -lt 256 ]; do printf '\\000\\261\\100'; i=$((i+1)); done; exit 0
fi
if [ -n "$FAKE_SLEEP" ]; then sleep "$FAKE_SLEEP"; fi
if [ -n "$FAKE_FFMPEG_ERR" ]; then echo "$FAKE_FFMPEG_ERR" >&2; exit 1; fi
printf '%s' "$FAKE_OUT_SECONDS" > "$last"
`);
  fs.chmodSync(ffprobe, 0o755);
  fs.chmodSync(ffmpeg, 0o755);
});
afterAll(() => {
  restoreEnv();
  fs.rmSync(work, { recursive: true, force: true });
});

let media;
let diag;
let sent;
let db;
let unhandled;

/** A stand-in database for one clip row. diagFails: what the diagnostics write does. */
function fakeDb({ diagFails = null, row = {} } = {}) {
  const state = {
    id: 'c1', key_status: 'none', s3_key_cutout: null, url_cutout: null, key_error: null,
    key_started_at: null, width: 1080, height: 1920,
    has_key_diagnostics: true, key_diagnostics: null, ...row,
  };
  const statements = [];
  return {
    state,
    statements,
    sequelize: {
      query: async (sql, { replacements = {} } = {}) => {
        statements.push({ sql, replacements });
        if (/SET key_diagnostics/.test(sql)) {
          if (diagFails) throw diagFails;
          state.key_diagnostics = JSON.parse(replacements.diag);
          return [[{ id: state.id }]];
        }
        if (/UPDATE episode_raw_clips SET key_status/.test(sql)) {
          state.key_status = replacements.status;
          if (/key_started_at = NOW\(\)/.test(sql)) state.key_started_at = '2026-12-16T10:00:00.000Z';
          if (/s3_key_cutout = :cutoutKey/.test(sql)) { state.s3_key_cutout = replacements.cutoutKey; state.url_cutout = replacements.cutoutUrl; }
          if (/key_error = :error/.test(sql)) state.key_error = replacements.error;
          if (/key_error = NULL/.test(sql)) state.key_error = null;
        }
        return [[{ ...state }]];
      },
    },
  };
}

beforeEach(() => {
  jest.resetModules();
  restoreEnv();
  process.env.AWS_S3_BUCKET = 'diag-test-bucket';
  process.env.FFMPEG_PATH = path.join(work, 'fake-ffmpeg');
  process.env.FFPROBE_PATH = path.join(work, 'fake-ffprobe');
  Object.assign(fake, { seconds: '184.0', out: '184.0', err: '', sample: 'green', sleep: '' });
  writeFake();
  try { fs.unlinkSync(path.join(work, 'ffmpeg.log')); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  sent = [];
  const { S3Client } = require('@aws-sdk/client-s3');
  jest.spyOn(S3Client.prototype, 'send').mockImplementation(async (command) => {
    const name = command.constructor.name;
    sent.push({ name, key: command.input.Key });
    if (name === 'HeadObjectCommand') return { ContentLength: 20 * 1024 * 1024, ContentType: 'video/mp4' };
    if (name === 'GetObjectCommand') return { Body: Readable.from([Buffer.alloc(16)]) };
    if (name === 'PutObjectCommand') { command.input.Body.resume(); return {}; }
    throw new Error(`unexpected S3 command ${name}`);
  });
  jest.spyOn(fs.promises, 'statfs').mockImplementation(async () => ({ bavail: Math.floor((5 * 1024 ** 3) / 4096), bsize: 4096 }));
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
  // The module object rawClipMedia will require, so a spy here is the spy it uses.
  diag = require('../../../src/services/rawClipDiagnostics');
  media = require('../../../src/services/rawClipMedia');
  unhandled = [];
  process.on('unhandledRejection', onUnhandled);
});
afterEach(() => {
  process.off('unhandledRejection', onUnhandled);
  jest.restoreAllMocks();
});
const onUnhandled = (e) => unhandled.push(e);

const JOB = { clipId: 'c1', episodeId: 'ep1', s3KeyRaw: 'episodes/ep1/raw-clips/c1/original.mp4', strength: 'medium', durationSeconds: 184 };

async function key(extra = {}) {
  expect(media.enqueueKey(db.sequelize, { ...JOB, ...extra })).toBe(true);
  for (let i = 0; i < 9000 && media.activeIds().length; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((r) => setTimeout(r, 10));
  }
  expect(media.activeIds()).toEqual([]);
  return db.state;
}

const puts = () => sent.filter((c) => c.name === 'PutObjectCommand').map((c) => c.key);
const keyStateWrites = () => db.statements.filter((s) => /SET key_status/.test(s.sql)).map((s) => s.replacements.status);

describe('the migration is absent', () => {
  test('a cut-out that was made is still done, stored once, with no diagnostics', async () => {
    // PostgreSQL 42703, undefined_column: exactly what every row looks like
    // until 20261216120000 runs.
    db = fakeDb({ diagFails: Object.assign(new Error('column "key_diagnostics" does not exist'), { code: '42703' }) });
    const state = await key();
    expect(state.key_status).toBe('done');
    expect(state.s3_key_cutout).toMatch(/cutout-/);
    expect(state.key_error).toBeNull();
    expect(puts()).toHaveLength(1);
    expect(keyStateWrites()).toEqual(['processing', 'done']);
    expect(unhandled).toEqual([]);
  });

  test('a job that failed is still failed, with its own message', async () => {
    fake.err = 'Invalid data found when processing input';
    writeFake();
    db = fakeDb({ diagFails: Object.assign(new Error('column "key_diagnostics" does not exist'), { code: '42703' }) });
    const state = await key();
    expect(state.key_status).toBe('failed');
    expect(state.key_error).toEqual(expect.stringContaining('Nothing was changed'));
    expect(puts()).toHaveLength(0);
    expect(unhandled).toEqual([]);
  });
});

describe('the database rejects the diagnostics write', () => {
  test('for any other reason, the job is unaffected', async () => {
    db = fakeDb({ diagFails: new Error('connection terminated unexpectedly') });
    const state = await key();
    expect(state.key_status).toBe('done');
    expect(puts()).toHaveLength(1);
    expect(unhandled).toEqual([]);
  });

  test('the queue is free afterwards and takes the next job', async () => {
    db = fakeDb({ diagFails: new Error('nope') });
    await key();
    expect(media.activeIds()).toEqual([]);
    sent = [];
    const second = await key();
    expect(second.key_status).toBe('done');
    expect(puts()).toHaveLength(1);
  });
});

describe('the diagnostics payload is malformed', () => {
  test('a record that cannot be serialised is swallowed, not thrown', async () => {
    const clips = require('../../../src/services/rawClipsService');
    const circular = { schema: 1 };
    circular.self = circular;
    db = fakeDb();
    const out = await clips.setKeyState(db.sequelize, 'c1', 'done', {
      cutoutKey: 'k', cutoutUrl: 'u', diagnostics: circular,
    });
    expect(out.key_status).toBe('done');
    expect(out.key_diagnostics).toBeNull();
  });

  test('an array or a scalar is refused before any statement is sent', async () => {
    const clips = require('../../../src/services/rawClipsService');
    db = fakeDb();
    for (const bad of [[1, 2], 'text', 42]) {
      // eslint-disable-next-line no-await-in-loop
      expect(await clips.setKeyDiagnostics(db.sequelize, 'c1', bad)).toBe(false);
    }
    expect(db.statements).toHaveLength(0);
  });
});

describe('the diagnostic calculation itself throws', () => {
  test('while sampling the key colour, the job is unaffected', async () => {
    jest.spyOn(diag, 'backgroundCoverage').mockImplementation(() => { throw new Error('coverage exploded'); });
    db = fakeDb();
    const state = await key();
    expect(state.key_status).toBe('done');
    expect(puts()).toHaveLength(1);
    // The rest of the record is still written; only coverage is missing.
    expect(state.key_diagnostics.coverage).toBeNull();
    expect(state.key_diagnostics.key_color).toMatch(/^0x/);
    expect(unhandled).toEqual([]);
  });

  test('while building the record, the job is still done and still stored', async () => {
    jest.spyOn(diag, 'buildKeyDiagnostics').mockImplementation(() => { throw new Error('builder exploded'); });
    db = fakeDb();
    const state = await key();
    expect(state.key_status).toBe('done');
    expect(state.s3_key_cutout).toMatch(/cutout-/);
    expect(state.key_diagnostics).toBeNull();
    expect(puts()).toHaveLength(1);
    expect(unhandled).toEqual([]);
  });

  test('while building the record for a FAILED job, the failure is still recorded', async () => {
    // The dangerous direction: a diagnostics problem must not stop the
    // failure itself being written, because that message is what the card
    // shows and what Retry depends on.
    fake.err = 'Invalid data found when processing input';
    writeFake();
    jest.spyOn(diag, 'buildKeyDiagnostics').mockImplementation(() => { throw new Error('builder exploded'); });
    db = fakeDb();
    const state = await key();
    expect(state.key_status).toBe('failed');
    expect(state.key_error).toEqual(expect.stringContaining('Nothing was changed'));
    expect(unhandled).toEqual([]);
  });
});

describe('sampling evidence is unavailable', () => {
  test('an empty sample does not stop the job and is not reported as a pass', async () => {
    fake.sample = 'empty';
    writeFake();
    db = fakeDb();
    const state = await key();
    expect(state.key_status).toBe('done');
    expect(puts()).toHaveLength(1);
    // pickKeyColor falls back, and coverage says it had nothing to measure.
    expect(state.key_diagnostics.key_color).toBe(require('../../../src/services/rawClipsService').DEFAULT_KEY_COLOR);
    expect(state.key_diagnostics.fallback_used).toBe(true);
    const verdict = state.key_diagnostics.coverage?.verdict ?? null;
    expect(verdict).not.toBe('coverage_ok');
  });
});

describe('successive attempts on one clip', () => {
  // The column holds ONE record, replaced by each attempt, plus a bounded
  // tail of summaries. keyClip reads what is there when it claims the clip
  // (setKeyState 'processing' RETURNS the row) and carries it forward, so the
  // chain is built from what the database actually held, not from memory.
  test('a failure, then an interruption, then a success', async () => {
    db = fakeDb();

    // Attempt 1: ffmpeg fails.
    fake.err = 'Invalid data found when processing input';
    writeFake();
    await key();
    expect(db.state.key_status).toBe('failed');
    const first = db.state.key_diagnostics;
    expect(first.termination).toBe('encoding_failure');
    expect(first.prior_attempts).toBeUndefined();

    // Attempt 2: stopped by request while ffmpeg is running.
    fake.err = '';
    fake.sleep = '2';
    writeFake();
    expect(media.enqueueKey(db.sequelize, JOB)).toBe(true);
    for (let i = 0; i < 300 && db.state.key_status !== 'processing'; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(media.cancelKey('c1')).toBe('running');
    for (let i = 0; i < 9000 && media.activeIds().length; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 10));
    }
    const second = db.state.key_diagnostics;
    expect(db.state.key_status).toBe('failed');
    expect(second.termination).toBe('cancelled');
    expect(second.prior_attempts.map((a) => a.termination)).toEqual(['encoding_failure']);

    // Attempt 3: completes.
    fake.sleep = '';
    writeFake();
    const state = await key();
    expect(state.key_status).toBe('done');
    const third = state.key_diagnostics;
    expect(third.termination).toBe('completed');
    expect(third.prior_attempts.map((a) => a.termination)).toEqual(['cancelled', 'encoding_failure']);
    // Three different attempts, each with its own identifier.
    const ids = [third.attempt_id, ...third.prior_attempts.map((a) => a.attempt_id)];
    expect(new Set(ids).size).toBe(3);
    // The current record is the successful one, and the cut-out it describes
    // is the one now stored.
    expect(state.s3_key_cutout).toMatch(/cutout-/);
  });

  test('the tail stays bounded at three earlier attempts', async () => {
    db = fakeDb();
    fake.err = 'Invalid data found when processing input';
    writeFake();
    for (let i = 0; i < 6; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await key();
    }
    expect(db.state.key_diagnostics.prior_attempts).toHaveLength(3);
    // Newest first, and every one a terminal summary rather than a record.
    for (const a of db.state.key_diagnostics.prior_attempts) {
      expect(Object.keys(a).sort()).toEqual([...require('../../../src/services/rawClipDiagnostics').PRIOR_FIELDS].sort());
    }
  });

  test('a queued clip takes no second job while one is in flight', async () => {
    db = fakeDb();
    fake.sleep = '1';
    writeFake();
    expect(media.enqueueKey(db.sequelize, JOB)).toBe(true);
    // The guard that makes the whole chain serial: no overlapping attempt.
    expect(media.enqueueKey(db.sequelize, JOB)).toBe(false);
    for (let i = 0; i < 9000 && media.activeIds().length; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(db.state.key_status).toBe('done');
  });
});

describe('a normal run, for comparison', () => {
  test('records the attempt and writes it under the attempt’s own stamp', async () => {
    db = fakeDb();
    const state = await key();
    expect(state.key_status).toBe('done');
    expect(state.key_diagnostics.termination).toBe('completed');
    expect(state.key_diagnostics.recipe.fingerprint).toMatch(/^[0-9a-f]{12}$/);
    expect(state.key_diagnostics.recorded).toMatch(/measured during this attempt/);
    const write = db.statements.find((s) => /SET key_diagnostics/.test(s.sql));
    expect(write.replacements.startedAt).toBe('2026-12-16T10:00:00.000Z');
    expect(write.sql).toMatch(/key_started_at IS NOT DISTINCT FROM/);
  });

  test('the stored record carries no link, key or path', async () => {
    db = fakeDb();
    await key();
    const json = JSON.stringify(db.state.key_diagnostics);
    for (const forbidden of ['amazonaws', 'X-Amz', 'episodes/', 'raw-clips', 'diag-test-bucket', os.tmpdir()]) {
      expect(json).not.toContain(forbidden);
    }
  });

  test('exactly one cut-out is uploaded and the state moves once', async () => {
    db = fakeDb();
    await key();
    expect(puts()).toHaveLength(1);
    expect(keyStateWrites()).toEqual(['processing', 'done']);
    expect(sent.filter((c) => /Delete/.test(c.name))).toHaveLength(0);
  });
});
