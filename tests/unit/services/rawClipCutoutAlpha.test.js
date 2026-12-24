/**
 * Stage 1: the cut-out alpha safety check (Evoni, 2026-12-12), report-only.
 *
 * Duration alone cannot tell a good cut-out from one the Strong setting
 * erased: both are the right length. These tests cover the judgement, the
 * ffmpeg arguments that read the alpha at all, and every way the check can
 * fail — none of which may ever read as a pass.
 *
 * The frame fractions used below are MEASURED, from the chromakey
 * experiments of 2026-12-12 (26 frames of one recording, 1080x1920): a
 * whole-frame share of pixels at alpha >= 250 (solid) and <= 2 (clear).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const clips = require('../../../src/services/rawClipsService');
const media = require('../../../src/services/rawClipMedia');

const f = (solid, clear) => ({ solid, clear, pixels: 2073600 });

// Measured whole-frame shares, by what the frame actually is.
const REAL = {
  fullBody:   f(0.1414, 0.7068), // t61,  performer mid-distance
  fullBody2:  f(0.1521, 0.6947), // t60
  closeUp:    f(0.6614, 0.1735), // h136, subject fills 77% of frame
  distantRig: f(0.2619, 0.0950), // h180, small subject, cream rug + light stands
  steppedOut: f(0.0059, 0.2373), // h88,  near-empty plate
  emptyPlate: f(0.0061, 0.2425), // t90,  no performer at all
  strong:     f(0.0000, 0.9723), // Strong preset: 84% of the subject erased
  gentle:     f(0.1672, 0.0005), // Gentle preset: almost nothing removed
  opaque:     f(1.0000, 0.0000), // a fabricated alpha plane reads like this
  transparent:f(0.0000, 1.0000), // key colour mismatched: everything erased
};
const verdictOf = (frames) => clips.cutoutAlphaVerdict(frames, { asked: frames.length }).verdict;

describe('reading the alpha at all (the trap this check exists to avoid)', () => {
  const args = clips.cutoutAlphaArgs('/tmp/c.webm', 1.5);

  test('the libvpx-vp9 decoder is named, and before -i, or no alpha is read', () => {
    expect(args).toContain('-c:v');
    expect(args[args.indexOf('-c:v') + 1]).toBe('libvpx-vp9');
    expect(args.indexOf('-c:v')).toBeLessThan(args.indexOf('-i'));
  });

  test('format=yuva420p is never used: it ADDS an opaque plane when there is none', () => {
    expect(args.join(' ')).not.toMatch(/format=yuva420p/);
  });

  test('pix_fmt and alpha_mode are never consulted; a valid cut-out reports yuv420p', () => {
    expect(args.join(' ')).not.toMatch(/alpha_mode/);
    // -pix_fmt here is the OUTPUT of alphaextract (grey bytes), not a test of the input.
    expect(args[args.indexOf('-pix_fmt') + 1]).toBe('gray');
    expect(args.join(' ')).toContain('alphaextract');
  });

  test('scaling is nearest-neighbour: interpolation moves the counts it is measuring', () => {
    expect(args.join(' ')).toMatch(/flags=neighbor/);
  });

  test('the sampled plane is bounded in BOTH directions, not just width', () => {
    expect(args.join(' ')).toMatch(/scale=160:320:force_original_aspect_ratio=decrease/);
    expect(clips.ALPHA_SAMPLE_MAX_BYTES).toBe(160 * 320);
  });

  test('it seeks, asks for one frame, and writes to a pipe (no temp file)', () => {
    expect(args[args.indexOf('-ss') + 1]).toBe('1.5');
    expect(args[args.indexOf('-frames:v') + 1]).toBe('1');
    expect(args[args.length - 1]).toBe('pipe:1');
  });
});

describe('where it samples', () => {
  test('timestamps are spread across the clip, never at the very edges', () => {
    const t = clips.cutoutAlphaTimes(12, 6);
    expect(t).toHaveLength(6);
    expect(t[0]).toBeGreaterThan(0);
    expect(t[t.length - 1]).toBeLessThan(12);
    for (let i = 1; i < t.length; i += 1) expect(t[i]).toBeGreaterThan(t[i - 1]);
  });

  test('a cut-out with no readable length gives no timestamps', () => {
    expect(clips.cutoutAlphaTimes(0)).toEqual([]);
    expect(clips.cutoutAlphaTimes(null)).toEqual([]);
    expect(clips.cutoutAlphaTimes(undefined)).toEqual([]);
  });

  test('the sample count is bounded and fixed', () => {
    expect(clips.ALPHA_SAMPLES).toBe(6);
    expect(clips.cutoutAlphaTimes(3600)).toHaveLength(clips.ALPHA_SAMPLES);
  });
});

describe('counting one sampled plane', () => {
  test('solid and clear are counted at the stated cut-offs', () => {
    const buf = Buffer.from([255, 250, 249, 128, 3, 2, 0, 0]);
    const st = clips.alphaFrameStats(buf);
    expect(st.solid).toBeCloseTo(2 / 8);  // 255, 250
    expect(st.clear).toBeCloseTo(3 / 8);  // 2, 0, 0 - and 3, 128, 249 are neither
    expect(st.pixels).toBe(8);
  });

  test('an empty sample is not a plane of zeroes: it is nothing', () => {
    expect(clips.alphaFrameStats(Buffer.alloc(0))).toBeNull();
    expect(clips.alphaFrameStats(null)).toBeNull();
    expect(clips.alphaFrameStats(undefined)).toBeNull();
  });
});

describe('the verdict on real footage', () => {
  test('valid full-body footage', () => {
    expect(verdictOf([REAL.fullBody, REAL.fullBody2, REAL.fullBody, REAL.fullBody2])).toBe('valid');
  });

  test('valid close-ups: little background is left, and that is legitimate', () => {
    expect(REAL.closeUp.clear).toBeLessThan(0.40); // the rule I first proposed would have rejected this
    expect(verdictOf([REAL.closeUp, REAL.closeUp, REAL.closeUp])).toBe('valid');
  });

  test('a small, distant performer with the lighting rig in shot', () => {
    expect(verdictOf([REAL.distantRig, REAL.distantRig])).toBe('valid');
  });

  test('the performer steps out of frame partway through', () => {
    expect(verdictOf([REAL.fullBody, REAL.steppedOut, REAL.emptyPlate, REAL.fullBody2, REAL.fullBody, REAL.closeUp])).toBe('valid');
  });

  test('empty-scene sections throughout: uncertain, not condemned', () => {
    expect(verdictOf([REAL.emptyPlate, REAL.steppedOut])).toBe('review');
  });

  test('Strong over-keying: the subject is gone', () => {
    const v = clips.cutoutAlphaVerdict([REAL.strong, REAL.strong, REAL.strong], { asked: 3 });
    expect(v.verdict).toBe('invalid');
    expect(v.reason).toMatch(/nothing was kept/);
  });

  test('Gentle under-keying: the background is still there', () => {
    const v = clips.cutoutAlphaVerdict([REAL.gentle, REAL.gentle], { asked: 2 });
    expect(v.verdict).toBe('invalid');
    expect(v.reason).toMatch(/nothing was removed/);
  });

  test('fully opaque output', () => {
    const v = clips.cutoutAlphaVerdict([REAL.opaque, REAL.opaque], { asked: 2 });
    expect(v.verdict).toBe('invalid');
    expect(v.reason).toMatch(/nothing was removed/);
  });

  test('fully transparent output', () => {
    const v = clips.cutoutAlphaVerdict([REAL.transparent, REAL.transparent], { asked: 2 });
    expect(v.verdict).toBe('invalid');
    expect(v.reason).toMatch(/nothing was kept/);
  });
});

describe('failures spread over time, which one good frame must not excuse', () => {
  test('one good frame among many bad ones is still a bad cut-out', () => {
    const frames = [REAL.fullBody, ...Array(5).fill(REAL.strong)];
    expect(Math.max(...frames.map((x) => x.solid))).toBeGreaterThan(clips.ALPHA_MIN_SOLID_SHARE);
    expect(verdictOf(frames)).toBe('invalid'); // a rule on the best frame alone would pass this
  });

  test('alternating valid and invalid frames', () => {
    expect(verdictOf([REAL.fullBody, REAL.strong, REAL.fullBody2, REAL.strong, REAL.fullBody, REAL.strong])).toBe('invalid');
  });

  test('a clip that degrades partway through', () => {
    expect(verdictOf([REAL.fullBody, REAL.fullBody2, REAL.fullBody, REAL.strong, REAL.strong, REAL.strong])).toBe('invalid');
  });

  test('a single bad frame in an otherwise good clip is tolerated', () => {
    expect(verdictOf([REAL.fullBody, REAL.fullBody2, REAL.closeUp, REAL.fullBody, REAL.fullBody2, REAL.strong])).toBe('valid');
  });
});

describe('nothing that went wrong is ever reported as a pass', () => {
  const ok = Buffer.alloc(100, 255);
  const good = () => Buffer.concat([Buffer.alloc(30, 255), Buffer.alloc(70, 0)]);

  test('a decoder failure', async () => {
    const runner = () => Promise.reject(new Error('ffmpeg failed: Requested planes not available.'));
    const r = await media.inspectCutoutAlpha('/tmp/c.webm', 10, { runner });
    expect(r.verdict).toBe('unknown');
    expect(r.reason).toMatch(/could not be read/);
  });

  test('a sampling timeout', async () => {
    const runner = () => Promise.reject(new Error('ffmpeg failed: took too long and was stopped'));
    expect((await media.inspectCutoutAlpha('/tmp/c.webm', 10, { runner })).verdict).toBe('unknown');
  });

  test('the whole check running past its deadline', async () => {
    let t = 0;
    const now = () => { t += 30000; return t; }; // every look at the clock jumps 30 s
    const runner = () => Promise.resolve({ stdout: good() });
    const r = await media.inspectCutoutAlpha('/tmp/c.webm', 10, { runner, now });
    expect(r.verdict).toBe('unknown');
    expect(r.reason).toMatch(/ran out of time/);
  });

  test('missing alpha: a sample comes back empty', async () => {
    const runner = () => Promise.resolve({ stdout: Buffer.alloc(0) });
    const r = await media.inspectCutoutAlpha('/tmp/c.webm', 10, { runner });
    expect(r.verdict).toBe('unknown');
    expect(r.reason).toMatch(/no alpha/);
  });

  test('fabricated alpha: a plane of pure 255 is called out, never passed', async () => {
    const runner = () => Promise.resolve({ stdout: ok });
    const r = await media.inspectCutoutAlpha('/tmp/c.webm', 10, { runner });
    expect(r.verdict).toBe('invalid');
    expect(r.reason).toMatch(/nothing was removed/);
  });

  test('a cut-out whose length cannot be read', async () => {
    const runner = () => Promise.resolve({ stdout: good() });
    expect((await media.inspectCutoutAlpha('/tmp/c.webm', 0, { runner })).verdict).toBe('unknown');
  });

  test('fewer samples than were asked for', () => {
    const v = clips.cutoutAlphaVerdict([REAL.fullBody, REAL.fullBody2], { asked: 6 });
    expect(v.verdict).toBe('unknown');
    expect(v.reason).toMatch(/only 2 of 6/);
  });

  test('no samples at all', () => {
    expect(clips.cutoutAlphaVerdict([], { asked: 6 }).verdict).toBe('unknown');
  });

  test('every sample is asked for, and each is bounded', async () => {
    const seen = [];
    const runner = (cmd, args, opts) => { seen.push(opts.timeoutMs); return Promise.resolve({ stdout: good() }); };
    const r = await media.inspectCutoutAlpha('/tmp/c.webm', 12, { runner });
    expect(seen).toHaveLength(clips.ALPHA_SAMPLES);
    for (const ms of seen) expect(ms).toBeLessThanOrEqual(clips.ALPHA_SAMPLE_TIMEOUT_MS);
    expect(r.verdict).toBe('valid');
  });
});

describe('report-only: it cannot change what happens to media', () => {
  test('the check is off unless it is switched on', () => {
    // No CUTOUT_ALPHA_CHECK in the environment means the sampler never runs,
    // so a deploy carrying this code behaves exactly as it did before.
    expect(process.env.CUTOUT_ALPHA_CHECK).toBeUndefined();
    const src = fs.readFileSync(require.resolve('../../../src/services/rawClipMedia'), 'utf8');
    expect(src).toMatch(/CUTOUT_ALPHA_CHECK \|\| 'off'/);
  });

  test('there is no enforcing path: the verdict is logged and nothing reads it', () => {
    const src = fs.readFileSync(require.resolve('../../../src/services/rawClipMedia'), 'utf8');
    const at = src.indexOf("if (ALPHA_CHECK === 'report'");
    expect(at).toBeGreaterThan(-1);
    const call = src.slice(at, at + 600);
    expect(call).toMatch(/console\.log/);
    expect(call).not.toMatch(/throw|setKeyState|CutoutIncompleteError|return/);
  });

  test('the verdict is never stored, and never reaches the clip row', () => {
    const src = fs.readFileSync(require.resolve('../../../src/services/rawClipMedia'), 'utf8');
    expect(src).not.toMatch(/alpha_verdict|key_alpha|setKeyState\([^)]*verdict/);
  });

  test('no clip id, key, path or link goes into the logged line', () => {
    const src = fs.readFileSync(require.resolve('../../../src/services/rawClipMedia'), 'utf8');
    const line = src.split('\n').find((l) => l.includes('cut-out alpha check (report only'));
    expect(line).toBeTruthy();
    expect(line).not.toMatch(/clipId|cutoutKey|cutoutUrl|output|\$\{file\}/);
  });

  test('the check runs only after the existing duration check has passed', () => {
    const src = fs.readFileSync(require.resolve('../../../src/services/rawClipMedia'), 'utf8');
    expect(src.indexOf('clips.cutoutComplete(got, expected)')).toBeLessThan(src.indexOf("ALPHA_CHECK === 'report'"));
  });

  test('and before the cut-out is stored, so the existing order is untouched', () => {
    const src = fs.readFileSync(require.resolve('../../../src/services/rawClipMedia'), 'utf8');
    expect(src.indexOf("ALPHA_CHECK === 'report'")).toBeLessThan(src.indexOf('await storeCutout(output'));
  });

  test('the duration check itself is unchanged', () => {
    expect(clips.cutoutComplete(184, 184)).toBe(true);
    expect(clips.cutoutComplete(100, 184)).toBe(false);
    expect(clips.cutoutComplete(0, 184)).toBe(false);
    expect(clips.cutoutComplete(5, 0)).toBe(true);     // unknown original: not checkable
    expect(clips.cutoutComplete(183.6, 184)).toBe(true); // within half a second
  });
});


describe('the 70% threshold, at six samples', () => {
  const pass = REAL.fullBody;
  const fail = REAL.strong;
  const mix = (good) => [...Array(good).fill(pass), ...Array(6 - good).fill(fail)];

  test('six of six passing', () => expect(verdictOf(mix(6))).toBe('valid'));

  test('FIVE of six passing is 83.3%, over the line', () => {
    expect(5 / 6).toBeGreaterThanOrEqual(clips.ALPHA_MIN_PASSING_FRAMES);
    expect(verdictOf(mix(5))).toBe('valid');
  });

  test('FOUR of six passing is 66.7%, under the line', () => {
    expect(4 / 6).toBeLessThan(clips.ALPHA_MIN_PASSING_FRAMES);
    expect(verdictOf(mix(4))).toBe('invalid');
  });

  test('only the count matters, not where the bad frames fall', () => {
    // four passing is under the line however the clip is ordered
    expect(verdictOf([fail, pass, pass, fail, pass, pass])).toBe('invalid');
    expect(verdictOf([pass, pass, pass, pass, fail, fail])).toBe('invalid');
    // five passing is over it, however it is ordered
    expect(verdictOf([fail, pass, pass, pass, pass, pass])).toBe('valid');
    expect(verdictOf([pass, pass, pass, pass, pass, fail])).toBe('valid');
  });

  test('three of six and below', () => {
    expect(verdictOf(mix(3))).toBe('invalid');
    expect(verdictOf(mix(0))).toBe('invalid');
  });

  test('the ratio is of SAMPLED frames, so one bad frame weighs more in a short clip', () => {
    expect(verdictOf([pass, pass, fail])).toBe('invalid');        // 2 of 3 = 66.7%, under
    expect(verdictOf([pass, pass, pass, fail])).toBe('valid');    // 3 of 4 = 75%, over
    // which is the argument for sampling a fixed six rather than however few exist
    expect(clips.cutoutAlphaTimes(1.2)).toHaveLength(clips.ALPHA_SAMPLES);
  });
});

describe('what the runtime switch can and cannot do', () => {
  const src = () => fs.readFileSync(require.resolve('../../../src/services/rawClipMedia'), 'utf8');

  test('unset means off', () => {
    expect(process.env.CUTOUT_ALPHA_CHECK).toBeUndefined();
    expect(src()).toMatch(/CUTOUT_ALPHA_CHECK \|\| 'off'/);
  });

  test("'report' is the ONLY value that does anything: no other mode is compared anywhere", () => {
    const compares = src().match(/ALPHA_CHECK\s*(===|!==|==|!=)\s*'[^']*'/g) || [];
    expect(compares.length).toBeGreaterThan(0);
    for (const c of compares) expect(c).toMatch(/'report'/);
  });

  test('no enforcing value exists to be set by accident', () => {
    expect(src()).not.toMatch(/ALPHA_CHECK[^\n]*(enforce|strict|block|reject|fail)/i);
  });

  test('the value is lower-cased and string-coerced, so stray casing cannot surprise', () => {
    expect(src()).toMatch(/String\(process\.env\.CUTOUT_ALPHA_CHECK \|\| 'off'\)\.toLowerCase\(\)/);
  });
});

describe('every unexpected sampler failure is an explicit unknown', () => {
  const bad = async (runner) => (await media.inspectCutoutAlpha('/tmp/c.webm', 10, { runner })).verdict;

  test('the runner rejects with something that is not an Error', async () => {
    expect(await bad(() => Promise.reject('just a string'))).toBe('unknown');
  });

  test('the runner throws synchronously', async () => {
    expect(await bad(() => { throw new Error('boom'); })).toBe('unknown');
  });

  test('the runner resolves with nothing at all', async () => {
    expect(await bad(() => Promise.resolve(undefined))).toBe('unknown');
  });

  test('the runner resolves without a stdout', async () => {
    expect(await bad(() => Promise.resolve({}))).toBe('unknown');
  });

  test('a sample that is not a Buffer is a failure, never a judgement', async () => {
    // A string has .length, and its characters compare false against numbers,
    // so counting it would quietly read as "invalid" rather than "unknown".
    expect(clips.alphaFrameStats('\u00ff\u00ff\u00ff')).toBeNull();
    expect(await bad(() => Promise.resolve({ stdout: '\u00ff\u00ff\u00ff' }))).toBe('unknown');
  });

  test('a sample larger than the cap is a failure, not read into a judgement', async () => {
    const huge = Buffer.alloc(clips.ALPHA_SAMPLE_MAX_BYTES + 1, 255);
    expect(clips.alphaFrameStats(huge)).toBeNull();
    expect(await bad(() => Promise.resolve({ stdout: huge }))).toBe('unknown');
  });

  test('a sample exactly at the cap is still read', () => {
    expect(clips.alphaFrameStats(Buffer.alloc(clips.ALPHA_SAMPLE_MAX_BYTES, 0))).not.toBeNull();
  });

  test('the job being stopped ends the check at the next sample', async () => {
    let n = 0;
    const runner = () => { n += 1; return Promise.resolve({ stdout: Buffer.alloc(100, 255) }); };
    const r = await media.inspectCutoutAlpha('/tmp/c.webm', 10, { runner, shouldStop: () => n >= 2 });
    expect(r.verdict).toBe('unknown');
    expect(r.reason).toMatch(/stopped/);
    expect(n).toBe(2); // it did not run the remaining four
  });

  test('a stop that is already asked for means no sample is taken at all', async () => {
    let n = 0;
    const runner = () => { n += 1; return Promise.resolve({ stdout: Buffer.alloc(100, 0) }); };
    const r = await media.inspectCutoutAlpha('/tmp/c.webm', 10, { runner, shouldStop: () => true });
    expect(r.verdict).toBe('unknown');
    expect(n).toBe(0);
  });

  test('the call site skips the check outright when the job is already stopped', () => {
    const src = fs.readFileSync(require.resolve('../../../src/services/rawClipMedia'), 'utf8');
    expect(src).toMatch(/ALPHA_CHECK === 'report' && !controls\.cancelled/);
    expect(src).toMatch(/shouldStop: \(\) => controls\.cancelled/);
  });
});


// These drive real child processes, using node itself as the child so they run
// on every platform (Evoni, review of 54197085e).
describe("run()'s stdout cap, which the sampler asks for", () => {
  const NODE = process.execPath;
  const write = (n) => ['-e', `process.stdout.write('x'.repeat(${n}))`];

  test('a child that stays under the cap resolves normally', async () => {
    const r = await media.run(NODE, write(1000), { maxStdoutBytes: 50000, timeoutMs: 20000 });
    expect(r.stdout.length).toBe(1000);
  }, 30000);

  test('a child that goes over the cap is STOPPED, and says why', async () => {
    await expect(media.run(NODE, write(400000), { maxStdoutBytes: 1000, timeoutMs: 20000 }))
      .rejects.toThrow(/wrote more than the 1000 bytes asked for and was stopped/);
  }, 30000);

  test('the reason is the cap, not a timeout: those are different faults', async () => {
    await expect(media.run(NODE, write(400000), { maxStdoutBytes: 1000, timeoutMs: 20000 }))
      .rejects.not.toThrow(/took too long/);
  }, 30000);

  test('it is held to the cap, so a huge child cannot be buffered whole', async () => {
    // 80 MiB offered, 1 KiB allowed. If the cap were checked after collecting,
    // this test would hold 80 MiB before noticing.
    const before = process.memoryUsage().heapUsed;
    await expect(media.run(NODE, write(80 * 1024 * 1024), { maxStdoutBytes: 1024, timeoutMs: 30000 }))
      .rejects.toThrow(/wrote more than/);
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(40 * 1024 * 1024);
  }, 40000);

  test('WITHOUT a cap nothing changes, so no other ffmpeg call is affected', async () => {
    const r = await media.run(NODE, write(400000), { timeoutMs: 20000 });
    expect(r.stdout.length).toBe(400000);
  }, 30000);

  test('the cap the sampler asks for is the one its stats enforce', async () => {
    const seen = [];
    const runner = (cmd, args, opts) => { seen.push(opts); return Promise.resolve({ stdout: Buffer.alloc(10, 255) }); };
    await media.inspectCutoutAlpha('/tmp/c.webm', 10, { runner });
    expect(seen).toHaveLength(clips.ALPHA_SAMPLES);
    for (const o of seen) expect(o.maxStdoutBytes).toBe(clips.ALPHA_SAMPLE_MAX_BYTES);
  });
});

describe('the child onSpawn hands out is the live one, so a kill lands', () => {
  const NODE = process.execPath;

  test('killing it through onSpawn settles the call promptly', async () => {
    const t0 = Date.now();
    const p = media.run(NODE, ['-e', 'setTimeout(() => {}, 60000)'], {
      timeoutMs: 60000,
      onSpawn: (child) => setTimeout(() => child.kill('SIGKILL'), 50),
    });
    await expect(p).rejects.toThrow();
    // not waiting out the 60 s timeout
    expect(Date.now() - t0).toBeLessThan(10000);
  }, 30000);

  test('the sampler passes onSpawn through on every sample', async () => {
    const seen = [];
    const runner = (cmd, args, opts) => { seen.push(opts.onSpawn); return Promise.resolve({ stdout: Buffer.alloc(10, 0) }); };
    const hook = () => {};
    await media.inspectCutoutAlpha('/tmp/c.webm', 10, { runner, onSpawn: hook });
    expect(seen).toHaveLength(clips.ALPHA_SAMPLES);
    for (const h of seen) expect(h).toBe(hook);
  });
});

// ── With the real ffmpeg, where it is installed ─────────────────────────────
const ffmpegAt = process.env.FFMPEG_PATH || 'ffmpeg';
const haveFfmpeg = (() => {
  try {
    const r = spawnSync(ffmpegAt, ['-hide_banner', '-decoders'], { encoding: 'utf8' });
    return r.status === 0 && /libvpx-vp9/.test(r.stdout || '');
  } catch (e) { return false; }
})();
const withReal = haveFfmpeg ? describe : describe.skip;

withReal('against a real VP9-alpha WebM built here', () => {
  let dir;
  let webm;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cutout-alpha-'));
    webm = path.join(dir, 'c.webm');
    // A green plate with a solid magenta box on it, keyed the way the app keys.
    const r = spawnSync(ffmpegAt, ['-hide_banner', '-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=0x00B140:s=320x240:d=2:r=10',
      '-f', 'lavfi', '-i', 'color=c=magenta:s=120x120:d=2:r=10',
      '-filter_complex', '[0:v][1:v]overlay=100:60,chromakey=color=0x00B140:similarity=0.16:blend=0.08,format=yuva420p',
      '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '30',
      '-deadline', 'realtime', '-cpu-used', '8', '-auto-alt-ref', '0', webm], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`could not build the fixture: ${r.stderr}`);
  });
  afterAll(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* temp dir */ } });

  test('ffprobe calls it yuv420p, which is why pix_fmt must not be trusted', () => {
    const probe = spawnSync(process.env.FFPROBE_PATH || 'ffprobe',
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt', '-of', 'csv=p=0', webm],
      { encoding: 'utf8' });
    expect(probe.stdout.trim()).toBe('yuv420p');
  });

  test('the arguments this service builds read the real alpha', () => {
    const r = spawnSync(ffmpegAt, clips.cutoutAlphaArgs(webm, 1), { maxBuffer: 64 * 1024 * 1024 });
    expect(r.status).toBe(0);
    const st = clips.alphaFrameStats(r.stdout);
    expect(st).not.toBeNull();
    expect(st.solid).toBeGreaterThan(0.05);  // the box is kept
    expect(st.clear).toBeGreaterThan(0.50);  // the plate is gone
    expect(st.solid).toBeLessThan(0.95);     // and it is NOT a fabricated opaque plane
  });

  test('the trap: the native decoder with format=yuva420p invents a fully opaque plane', () => {
    const r = spawnSync(ffmpegAt, ['-hide_banner', '-v', 'error', '-nostdin', '-ss', '1', '-i', webm,
      '-vf', 'format=yuva420p,alphaextract,scale=160:-2:flags=neighbor',
      '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], { maxBuffer: 64 * 1024 * 1024 });
    expect(r.status).toBe(0);                       // it does not fail, which is the danger
    const st = clips.alphaFrameStats(r.stdout);
    expect(st.solid).toBe(1);                       // every pixel "kept"
    expect(clips.cutoutAlphaVerdict([st, st], { asked: 2 }).verdict).toBe('invalid');
  });
});

// ── Stage 3B: the statistics must describe the alpha that was saved ─────────
// scale() converts a frame it believes is limited-range. On ffmpeg 4.4.2, the
// deployed build, alphaextract hands the alpha plane on still tagged
// color_range:tv, so that conversion fires on values that were already
// 0..255: <= 16 collapses to 0 and >= 235 stretches to 255, inflating BOTH
// the solid and the clear share. Measured on the saved cut-out of 2026-12-13:
// a true 3.98% solid read as 9.18%, and on a synthetic ramp 30.39% read as
// 38.40%. Newer ffmpeg tags the plane pc and the conversion never fires, so
// these tests only REPRODUCE the defect on a build that mis-tags it. The
// assertion they make holds on every build, which is the point of keeping it.
describe('the sampled alpha statistics describe the saved alpha', () => {
  test('the scale step is pinned to full range on both sides', () => {
    const args = clips.cutoutAlphaArgs('c.webm', 1);
    const vf = args[args.indexOf('-vf') + 1];
    expect(vf).toContain('in_range=full:out_range=full');
    // and the order and the sampling it was chosen for are untouched
    expect(vf.startsWith('alphaextract,scale=')).toBe(true);
    expect(vf).toContain('flags=neighbor');
  });

  const ffmpegAt2 = process.env.FFMPEG_PATH || 'ffmpeg';
  const haveFfmpeg2 = (() => {
    try {
      const r = spawnSync(ffmpegAt2, ['-hide_banner', '-encoders'], { encoding: 'utf8' });
      return r.status === 0 && /libvpx-vp9/.test(r.stdout || '');
    } catch (e) { return false; }
  })();
  const withReal2 = haveFfmpeg2 ? describe : describe.skip;

  withReal2('against real VP9-alpha fixtures', () => {
    let dir2;
    const made = {};

    // The reference deliberately does NOT go through cutoutAlphaArgs: it reads
    // the alpha at full resolution with no scale step at all, so it cannot
    // inherit the very conversion these tests exist to catch.
    const reference = (file) => {
      const r = spawnSync(ffmpegAt2, ['-hide_banner', '-v', 'error', '-nostdin',
        '-c:v', 'libvpx-vp9', '-i', file, '-vf', 'alphaextract',
        '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'],
        { maxBuffer: 256 * 1024 * 1024 });
      if (r.status !== 0) throw new Error(`reference read failed: ${r.stderr}`);
      let solid = 0;
      let clear = 0;
      for (const a of r.stdout) {
        if (a >= clips.ALPHA_SOLID_AT_LEAST) solid += 1;
        else if (a <= clips.ALPHA_CLEAR_AT_MOST) clear += 1;
      }
      const n = r.stdout.length;
      return { solid: solid / n, clear: clear / n, partial: (n - solid - clear) / n, pixels: n };
    };

    const sampled = (file) => {
      const r = spawnSync(ffmpegAt2, clips.cutoutAlphaArgs(file, 0.1), { maxBuffer: 64 * 1024 * 1024 });
      if (r.status !== 0) throw new Error(`sample read failed: ${r.stderr}`);
      const st = clips.alphaFrameStats(r.stdout);
      if (!st) throw new Error('the sample was too large for alphaFrameStats');
      return { ...st, partial: 1 - st.solid - st.clear };
    };

    const build = (name, filterComplex) => {
      const out = path.join(dir2, `${name}.webm`);
      const r = spawnSync(ffmpegAt2, ['-hide_banner', '-v', 'error', '-y',
        '-f', 'lavfi', '-i', 'color=c=0x00B140:s=320x240:d=1:r=10',
        '-f', 'lavfi', '-i', 'color=c=magenta:s=320x240:d=1:r=10',
        '-f', 'lavfi', '-i', 'gradients=s=320x240:c0=black:c1=white:x0=0:y0=0:x1=320:y1=240:d=1:r=10',
        '-filter_complex', filterComplex,
        '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '20',
        '-deadline', 'realtime', '-cpu-used', '8', '-auto-alt-ref', '0',
        '-frames:v', '3', out], { encoding: 'buffer' });
      if (r.status !== 0) throw new Error(`could not build ${name}: ${r.stderr}`);
      made[name] = out;
    };

    const KEYED = 'chromakey=color=0x00B140:similarity=0.16:blend=0.0636,format=yuva420p';

    beforeAll(() => {
      dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-range-'));
      // a performer: a magenta block on the green plate
      build('performer', `[1:v]crop=120:120:0:0[b];[0:v][b]overlay=100:60,${KEYED}`);
      // nothing but the plate: every pixel keyed away
      build('transparent', `[0:v]${KEYED}`);
      // no green at all: every pixel kept
      build('opaque', `[1:v]${KEYED}`);
      // a lone speck, the shape an equipment-only or subject-absent frame
      // takes. 16x16 of 320x240 is 0.33% solid, which sits deliberately
      // between ALPHA_MIN_SOLID_SHARE (0.1%, below which no frame counts as
      // usable at all) and ALPHA_REVIEW_SOLID_SHARE (1%), so it lands on
      // 'review' rather than 'invalid'.
      build('speck', `[1:v]crop=16:16:0:0[b];[0:v][b]overlay=20:20,${KEYED}`);
      // an explicit 0..255 alpha ramp, so most of the plane is MID-RANGE and
      // a range conversion cannot hide in pixels that are already 0 or 255
      build('ramp', '[1:v]format=yuv420p[v];[2:v]format=gray[a];[v][a]alphamerge,format=yuva420p');
    });
    afterAll(() => { try { fs.rmSync(dir2, { recursive: true, force: true }); } catch (e) { /* temp dir */ } });

    test('the ramp fixture is genuinely mid-range, or every check below is vacuous', () => {
      const ref = reference(made.ramp);
      expect(ref.partial).toBeGreaterThan(0.25);
      expect(ref.solid).toBeLessThan(0.90);
      expect(ref.clear).toBeLessThan(0.90);
    });

    // Two points of slack: the sample is 19,200 of 76,800 pixels taken with
    // nearest-neighbour, so it is an estimate even when nothing is converted.
    // Measured slack on a correct build is under 0.4 points; the defect this
    // guards against moved the ramp by 8 points.
    const TOLERANCE = 0.02;

    test.each([
      ['performer'], ['transparent'], ['opaque'], ['speck'], ['ramp'],
    ])('%s: the sampled shares match the full-resolution reference', (name) => {
      const ref = reference(made[name]);
      const got = sampled(made[name]);
      expect(Math.abs(got.solid - ref.solid)).toBeLessThan(TOLERANCE);
      expect(Math.abs(got.clear - ref.clear)).toBeLessThan(TOLERANCE);
      expect(Math.abs(got.partial - ref.partial)).toBeLessThan(TOLERANCE);
    });

    // These say what the alpha NUMBERS are, not whether a person is in shot.
    // Stage 1 cannot tell Lala from a light stand, and no threshold would let
    // it: the speck case below asserts the measurement, never a presence.
    test('a performer cut-out keeps some and drops some', () => {
      const st = sampled(made.performer);
      expect(st.solid).toBeGreaterThan(0.05);
      expect(st.clear).toBeGreaterThan(0.50);
      expect(clips.cutoutAlphaVerdict([st, st, st], { asked: 3 }).verdict).toBe('valid');
    });

    test('a fully transparent cut-out keeps nothing and is invalid', () => {
      const st = sampled(made.transparent);
      expect(st.solid).toBe(0);
      expect(st.clear).toBeGreaterThan(0.99);
      expect(clips.cutoutAlphaVerdict([st, st, st], { asked: 3 }).verdict).toBe('invalid');
    });

    test('a fully opaque cut-out dropped nothing and is invalid', () => {
      const st = sampled(made.opaque);
      expect(st.clear).toBe(0);
      expect(st.solid).toBeGreaterThan(0.99);
      expect(clips.cutoutAlphaVerdict([st, st, st], { asked: 3 }).verdict).toBe('invalid');
    });

    test('a lone speck is measured, and the verdict only ever doubts it', () => {
      const st = sampled(made.speck);
      expect(st.solid).toBeGreaterThan(0);
      expect(st.solid).toBeLessThan(clips.ALPHA_REVIEW_SOLID_SHARE);
      // 'review' says very little was kept. It does NOT say what was kept:
      // a tripod leg and a performer of the same size read the same here.
      expect(clips.cutoutAlphaVerdict([st, st, st], { asked: 3 }).verdict).toBe('review');
    });
  });
});
