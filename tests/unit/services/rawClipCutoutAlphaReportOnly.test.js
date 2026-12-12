/**
 * Report-only, proved by behaviour rather than by reading the source
 * (Evoni, 2026-12-12, review of PR #4037).
 *
 * The question these answer is narrow: with the check switched on, and
 * whatever it finds or however it fails, does a clip still finish and store
 * exactly as it does with the check off? So each test drives the real
 * keyClip queue and compares what reached S3 and the clip row.
 *
 * ffmpeg and ffprobe are small stand-in scripts, as in
 * rawClipMedia.keyClip.test.js. They are /bin/sh, so this file runs on Linux
 * (which is where CI runs it) and is skipped on Windows.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');

const onWindows = process.platform === 'win32';
const suite = onWindows ? describe.skip : describe;

const saved = { ...process.env };
function restoreEnv() {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
}

let work;
const fake = { alpha: 'good' };
const writeFake = () => fs.writeFileSync(path.join(work, 'fake.env'),
  `FAKE_ALPHA='${fake.alpha}'\nFAKE_LOG='${path.join(work, 'ffmpeg.log')}'\n`);

suite('report-only cannot change what happens to a clip', () => {
  beforeAll(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'rawclip-alpha-'));
    const ffprobe = path.join(work, 'fake-ffprobe');
    const ffmpeg = path.join(work, 'fake-ffmpeg');
    fs.writeFileSync(ffprobe, `#!/bin/sh
for a; do last="$a"; done
case "$last" in *.webm) d=$(cat "$last") ;; *) d="184.0" ;; esac
echo "{\\"format\\":{\\"duration\\":\\"$d\\"},\\"streams\\":[{\\"codec_type\\":\\"video\\",\\"width\\":1080,\\"height\\":1920,\\"avg_frame_rate\\":\\"30/1\\"}]}"
`);
    // The alpha sample is recognised by its filter, NOT by its output being a
    // pipe: the colour sample pickKeyColor takes is a pipe too.
    fs.writeFileSync(ffmpeg, `#!/bin/sh
. "${path.join(work, 'fake.env')}"
for a; do last="$a"; done
echo "$*" >> "$FAKE_LOG"
case "$*" in
  *alphaextract*)
    if [ "$FAKE_ALPHA" = "fail" ]; then echo "Requested planes not available." >&2; exit 1; fi
    if [ "$FAKE_ALPHA" = "empty" ]; then exit 0; fi
    if [ "$FAKE_ALPHA" = "opaque" ]; then i=0; while [ $i -lt 100 ]; do printf '\\377'; i=$((i+1)); done; exit 0; fi
    i=0; while [ $i -lt 30 ]; do printf '\\377'; i=$((i+1)); done
    i=0; while [ $i -lt 70 ]; do printf '\\000'; i=$((i+1)); done
    exit 0 ;;
esac
if [ "$last" = "pipe:1" ]; then i=0; while [ $i -lt 256 ]; do printf '\\000\\261\\100'; i=$((i+1)); done; exit 0; fi
printf '184.0' > "$last"
`);
    fs.chmodSync(ffprobe, 0o755);
    fs.chmodSync(ffmpeg, 0o755);
  });
  afterAll(() => {
    restoreEnv();
    fs.rmSync(work, { recursive: true, force: true });
  });

  let media;
  let sent;
  let db;
  let logged;

  const start = (alphaCheck, alpha = 'good') => {
    jest.resetModules();
    restoreEnv();
    process.env.AWS_S3_BUCKET = 'alpha-test-bucket';
    process.env.FFMPEG_PATH = path.join(work, 'fake-ffmpeg');
    process.env.FFPROBE_PATH = path.join(work, 'fake-ffprobe');
    if (alphaCheck === undefined) delete process.env.CUTOUT_ALPHA_CHECK;
    else process.env.CUTOUT_ALPHA_CHECK = alphaCheck;
    fake.alpha = alpha;
    writeFake();
    try { fs.unlinkSync(path.join(work, 'ffmpeg.log')); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    sent = [];
    const { S3Client } = require('@aws-sdk/client-s3');
    jest.spyOn(S3Client.prototype, 'send').mockImplementation(async (command) => {
      const name = command.constructor.name;
      sent.push({ name, key: command.input.Key });
      if (name === 'HeadObjectCommand') return { ContentLength: 64 * 1024 * 1024, ContentType: 'video/mp4' };
      if (name === 'GetObjectCommand') return { Body: Readable.from([Buffer.alloc(16)]) };
      if (name === 'PutObjectCommand') { command.input.Body.resume(); return {}; }
      throw new Error(`unexpected S3 command ${name}`);
    });
    jest.spyOn(fs.promises, 'statfs').mockImplementation(async () => ({ bavail: Math.floor((5 * 1024 ** 3) / 4096), bsize: 4096 }));
    logged = [];
    jest.spyOn(console, 'log').mockImplementation((...a) => logged.push(a.join(' ')));
    jest.spyOn(console, 'error').mockImplementation((...a) => logged.push(a.join(' ')));
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    db = fakeDb();
    media = require('../../../src/services/rawClipMedia');
  };
  afterEach(() => jest.restoreAllMocks());

  function fakeDb() {
    const state = { id: 'c1', key_status: 'none', s3_key_cutout: null, url_cutout: null, key_error: null };
    const statements = [];
    return {
      state,
      statements,
      sequelize: {
        query: async (sql, { replacements = {} } = {}) => {
          statements.push({ sql, replacements });
          if (/UPDATE episode_raw_clips SET key_status/.test(sql)) {
            state.key_status = replacements.status;
            if (/s3_key_cutout = :cutoutKey/.test(sql)) { state.s3_key_cutout = replacements.cutoutKey; state.url_cutout = replacements.cutoutUrl; }
            if (/key_error = :error/.test(sql)) state.key_error = replacements.error;
            if (/key_error = NULL/.test(sql)) state.key_error = null;
          }
          return [[{ ...state }]];
        },
      },
    };
  }

  const JOB = { clipId: 'c1', episodeId: 'ep1', s3KeyRaw: 'episodes/ep1/raw-clips/c1/original.mp4', strength: 'medium', durationSeconds: 184 };
  const run = async () => {
    expect(media.enqueueKey(db.sequelize, JOB)).toBe(true);
    for (let i = 0; i < 9000 && media.activeIds().length; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(media.activeIds()).toEqual([]);
    return db.state;
  };
  const calls = () => {
    const f = path.join(work, 'ffmpeg.log');
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n') : [];
  };
  const alphaCalls = () => calls().filter((c) => /alphaextract/.test(c));
  const puts = () => sent.filter((c) => c.name === 'PutObjectCommand').map((c) => c.key);

  test('switched OFF: nothing samples the alpha, and the clip is stored', async () => {
    start(undefined);
    const state = await run();
    expect(alphaCalls()).toHaveLength(0);
    expect(calls()).toHaveLength(2);           // the colour sample, then the key
    expect(state.key_status).toBe('done');
    expect(puts()).toHaveLength(1);
  }, 30000);

  test('an UNEXPECTED value cannot switch it on, let alone enforce', async () => {
    for (const value of ['enforce', 'ENFORCE', 'true', '1', 'yes', 'on', '']) {
      // eslint-disable-next-line no-await-in-loop
      start(value);
      // eslint-disable-next-line no-await-in-loop
      const state = await run();
      expect(alphaCalls()).toHaveLength(0);
      expect(state.key_status).toBe('done');
      jest.restoreAllMocks();
    }
  }, 60000);

  test("'report': the alpha IS sampled, and the clip is stored exactly the same", async () => {
    start('report');
    const state = await run();
    expect(alphaCalls()).toHaveLength(6);
    for (const c of alphaCalls()) expect(c).toMatch(/-c:v libvpx-vp9/);
    expect(state.key_status).toBe('done');
    expect(puts()).toHaveLength(1);
    expect(state.s3_key_cutout).toMatch(/^episodes\/ep1\/raw-clips\/c1\//);
    expect(state.key_error).toBeNull();
  }, 30000);

  test('the matte is condemned as unusable: the clip is STILL stored, unchanged', async () => {
    start('report', 'opaque'); // every sample fully opaque -> 'invalid'
    const state = await run();
    expect(logged.join('\n')).toMatch(/report only.*invalid/);
    expect(state.key_status).toBe('done');
    expect(puts()).toHaveLength(1);
    expect(state.key_error).toBeNull();
  }, 30000);

  test('the sampler itself fails: the clip is STILL stored, and it reads unknown', async () => {
    start('report', 'fail');
    const state = await run();
    expect(logged.join('\n')).toMatch(/report only.*unknown/);
    expect(state.key_status).toBe('done');
    expect(puts()).toHaveLength(1);
    expect(state.key_error).toBeNull();
  }, 30000);

  test('the sampler returns nothing at all: still stored, still unknown', async () => {
    start('report', 'empty');
    const state = await run();
    expect(logged.join('\n')).toMatch(/report only.*unknown/);
    expect(state.key_status).toBe('done');
    expect(puts()).toHaveLength(1);
  }, 30000);

  test('the logged verdict names no clip, key, bucket or path', async () => {
    start('report');
    await run();
    const line = logged.find((l) => /report only/.test(l));
    expect(line).toBeTruthy();
    expect(line).not.toMatch(/c1|ep1|alpha-test-bucket|episodes\/|\.webm|http/);
  }, 30000);

  test('with the check on, the same S3 commands are sent as with it off', async () => {
    start(undefined);
    await run();
    const off = sent.map((c) => c.name);
    jest.restoreAllMocks();
    start('report');
    await run();
    const on = sent.map((c) => c.name);
    expect(on).toEqual(off);
  }, 60000);
});

if (onWindows) {
  test('this file needs /bin/sh stand-ins, so it is skipped on Windows and runs in CI', () => {
    expect(process.platform).toBe('win32');
  });
}
