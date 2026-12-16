/**
 * Phase A (Evoni, 2026-12-16): green-removal diagnostics.
 *
 * The chroma numbers here are NOT this file's invention. rawClipsService
 * records five flip points MEASURED against ffmpeg 4.4.2 by keying a solid
 * patch and finding the similarity at which it goes fully transparent (see
 * CHROMA_LIMITED_RANGE there, and rawClipKeyColorGuard.test.js). That flip is
 * the key colour's own chroma distance, so those five values are independent
 * ground truth for any model that claims to predict what chromakey does.
 *
 * The investigation that produced Phase A found that vf_chromakey converts
 * the key colour with its OWN macros, which carry NO 224/255 limited-range
 * factor - the earlier analysis had used the *_CCIR macros, which do, and
 * that single mistake moved the key colour about 5 chroma units and predicted
 * a neutral-transparency defect that does not exist at the default colour.
 * These tests pin the corrected conversion against the measured values so the
 * same mistake cannot return.
 *
 * Everything here is synthetic. No footage, no fixture file, no ffmpeg.
 */

const diag = require('../../../src/services/rawClipDiagnostics');
const clips = require('../../../src/services/rawClipsService');
const errors = require('../../../src/services/rawClipErrors');

// colour     -> distance MEASURED from ffmpeg 4.4.2 (rawClipsService header)
const MEASURED = {
  '0x00B140': 0.232, // the default
  '0x65A86F': 0.094, // the washed-out kind of sample the guard refuses
  '0x3BB143': 0.170,
  '0x00FF00': 0.378,
  '0x2E8B57': 0.120,
};

// Synthetic backdrop samples, all green-dominant so pickKeyColor and
// backgroundCoverage both accept them.
const SCREEN = [0, 177, 64]; // sits exactly on DEFAULT_KEY_COLOR: distance 0
const SAFE_SCREEN = [20, 190, 80]; // 0x14BE50: a sample that clears the guard
const WASHED = [100, 140, 100]; // still green, but 63.6 units out - beyond d0
const SAMPLED_619 = [0x61, 0x9F, 0x6E]; // clip 51773057's sampled average

// A size x size rgb24 frame from a per-pixel function. Only the border ring
// is ever read, so the interior is free.
const frameOf = (fn, size = 16) => {
  const buf = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const [r, g, b] = fn(x, y, size);
      const i = (y * size + x) * 3;
      buf[i] = r; buf[i + 1] = g; buf[i + 2] = b;
    }
  }
  return buf;
};
const solid = (rgb, size = 16) => frameOf(() => rgb, size);

// A frame of `base` with `odd` placed at the given clockwise ring positions.
const ringFrame = (positions, odd = WASHED, base = SCREEN) => {
  const ring = diag.borderRing(16);
  const marked = new Set(positions.map((k) => ring[k].join(',')));
  return frameOf((x, y) => (marked.has(`${y},${x}`) ? odd : base));
};

describe('the corrected ffmpeg chroma conversion', () => {
  test('reproduces every measured ffmpeg flip point within 0.001', () => {
    for (const [color, measured] of Object.entries(MEASURED)) {
      expect(Math.abs(diag.ffmpegChromaDistance(color) - measured)).toBeLessThan(0.001);
    }
  });

  test('is far closer to ffmpeg than keyChromaDistance, which it does not replace', () => {
    // keyChromaDistance stays as it is: keyColorIsSafe is calibrated against
    // it and Phase A does not touch that gate. But it is not a predictor of
    // alpha, and this is the measured gap.
    const errs = Object.entries(MEASURED).map(([c, m]) => ({
      mine: Math.abs(diag.ffmpegChromaDistance(c) - m),
      repo: Math.abs(clips.keyChromaDistance(c) - m),
    }));
    expect(Math.max(...errs.map((e) => e.mine))).toBeLessThan(0.001);
    expect(Math.max(...errs.map((e) => e.repo))).toBeGreaterThan(0.01);
  });

  test('puts DEFAULT_KEY_COLOR at ffmpeg’s own chroma point, not the CCIR one', () => {
    // The CCIR macros (which carry 224/255) put it near (105, 58).
    // vf_chromakey does not use them. Getting this wrong was the whole of the
    // earlier error.
    expect(diag.chromaPointOfKey(clips.DEFAULT_KEY_COLOR)).toEqual({ u: 101, v: 49 });
  });

  test('refuses an unreadable colour instead of calling it neutral', () => {
    // 0 would read as "sits exactly on neutral", which is the most dangerous
    // possible answer: it would make every pixel look safe.
    for (const bad of ['', null, undefined, 'green', '0x12', '#00B140', '0xGGGGGG']) {
      expect(diag.ffmpegChromaDistance(bad)).toBeNull();
      expect(diag.chromaPointOfKey(bad)).toBeNull();
    }
  });
});

describe('the alpha ramp', () => {
  test('d0 and d1 follow similarity and blend at the deployed settings', () => {
    const { d0, d1 } = diag.rampRadii(0.16, clips.KEY_BLEND);
    expect(d0).toBeCloseTo(57.70, 1);
    expect(d1).toBeCloseTo(80.64, 1);
  });

  test('uses the 255^2 * 2 normalisation, not 255^2', () => {
    // Under the other convention d1 would be 114.05. The free-parameter fit on
    // the stored matte of clip 51773057 recovered a blend of 0.0624 against
    // the deployed 0.0636, which excludes the alternative by a factor of
    // sqrt(2).
    expect(diag.CHROMA_NORM).toBeCloseTo(360.624, 2);
    expect(diag.rampRadii(0.16, 0.0636).d1).toBeCloseTo(80.64, 1);
    expect(diag.rampRadii(0.16, 0.0636).d1).not.toBeCloseTo(114.05, 1);
  });

  test('alpha is 0 inside d0, 255 beyond d1, and rises in between', () => {
    const { d0, d1 } = diag.rampRadii(0.16, 0.0636);
    expect(diag.alphaAtDistance(d0 - 10, 0.16, 0.0636)).toBe(0);
    expect(diag.alphaAtDistance(d1 + 10, 0.16, 0.0636)).toBe(255);
    const mid = diag.alphaAtDistance((d0 + d1) / 2, 0.16, 0.0636);
    expect(mid).toBeGreaterThan(100);
    expect(mid).toBeLessThan(160);
  });

  test('answers null rather than 0 when the settings cannot be read', () => {
    // Number(null) is 0, so a missing similarity would otherwise read as
    // "clears nothing" and yield a confident, wrong verdict.
    expect(diag.rampRadii(null, 0.0636)).toBeNull();
    expect(diag.rampRadii(0.16, undefined)).toBeNull();
    expect(diag.alphaAtDistance(60, null, 0.0636)).toBeNull();
  });
});

describe('neutral foreground protection', () => {
  const neutralDistance = (color) => diag.chromaDistance(diag.NEUTRAL, diag.chromaPointOfKey(color));

  test('a neutral pixel keeps full opacity at the default colour and Normal', () => {
    // The earlier analysis predicted alpha 176 here and called it a defect.
    // It was wrong twice over: the colour used was the default, not a sampled
    // vivid green, and under the real arithmetic neutral sits beyond d1.
    const d = neutralDistance(clips.DEFAULT_KEY_COLOR);
    expect(d).toBeCloseTo(83.49, 1);
    expect(d).toBeGreaterThan(diag.rampRadii(0.16, clips.KEY_BLEND).d1);
    expect(diag.alphaAtDistance(d, 0.16, clips.KEY_BLEND)).toBe(255);
  });

  test('holds at Gentle too, and is reported as a margin rather than assumed', () => {
    expect(diag.alphaAtDistance(neutralDistance(clips.DEFAULT_KEY_COLOR), 0.1, clips.KEY_BLEND)).toBe(255);
    const got = diag.backgroundCoverage({
      rgb: solid(SCREEN), keyColor: clips.DEFAULT_KEY_COLOR, similarity: 0.16, blend: clips.KEY_BLEND,
    });
    expect(got.neutral_protection_margin).toBeCloseTo(2.85, 1);
    expect(got.neutral_alpha_estimate).toBe(255);
  });

  test('does NOT hold at Strong, which the fallback colour is not safe for', () => {
    // Recorded, not fixed: 0x00B140's measured distance 0.232 is below
    // Strong's similarity 0.24, so at Strong the backdrop colour itself falls
    // inside the fully-transparent zone. Phase A reports this; it changes
    // nothing about it.
    expect(diag.alphaAtDistance(neutralDistance(clips.DEFAULT_KEY_COLOR), 0.24, clips.KEY_BLEND)).toBeLessThan(255);
    expect(clips.keyColorIsSafe(clips.DEFAULT_KEY_COLOR, 0.24)).toBe(false);
  });
});

describe('background coverage: what the sample says', () => {
  const cover = (rgb, opts = {}) => diag.backgroundCoverage({
    rgb, size: 16, keyColor: clips.DEFAULT_KEY_COLOR, similarity: 0.16, blend: clips.KEY_BLEND, ...opts,
  });

  test('an accepted sampled colour is measured against itself, not the default', () => {
    const f = solid(SAFE_SCREEN);
    const selected = clips.pickKeyColor(f, { similarity: 0.16 });
    expect(selected).toBe('0x14BE50');
    expect(selected).not.toBe(clips.DEFAULT_KEY_COLOR);
    const got = cover(f, { keyColor: selected });
    expect(got.key_color).toBe(selected);
    expect(got.eligible_samples).toBe(60);
    expect(got.verdict).toBe('coverage_ok');
  });

  test('the fallback colour is evaluated too, which is the case it exists for', () => {
    // A washed-out border is refused by keyColorIsSafe, so DEFAULT_KEY_COLOR
    // is used - a colour chosen with no reference to this backdrop at all.
    // Coverage must still report on it.
    const f = solid(SAMPLED_619);
    expect(clips.pickKeyColor(f, { similarity: 0.16 })).toBe(clips.DEFAULT_KEY_COLOR);
    const got = cover(f);
    expect(got.key_color).toBe(clips.DEFAULT_KEY_COLOR);
    expect(got.eligible_samples).toBe(60);
  });

  test('a backdrop beyond the clearing radius is reported as a broad concern', () => {
    const got = cover(solid(WASHED));
    expect(got.max_distance).toBeCloseTo(63.56, 1);
    expect(got.coverage_margin).toBeLessThan(0);
    expect(got.beyond_d0_count).toBe(60);
    expect(got.verdict).toBe('broad_coverage_concern');
  });

  test('one odd point reads as an isolated outlier, never as a failure', () => {
    const got = cover(ringFrame([10]));
    expect(got.beyond_d0_count).toBe(1);
    expect(got.affected_regions).toBe(1);
    expect(got.largest_affected_run).toBe(1);
    expect(got.verdict).toBe('isolated_outlier');
  });

  test('scattered odd points read as multiple elevated samples', () => {
    const got = cover(ringFrame([5, 25, 45]));
    expect(got.beyond_d0_count).toBe(3);
    expect(got.largest_affected_run).toBe(1);
    expect(got.verdict).toBe('multiple_elevated_samples');
  });

  test('neighbouring odd points read as one region, not three samples', () => {
    // A shadowed backdrop fold is contiguous. Reading the ring in clockwise
    // order is what makes that visible.
    const got = cover(ringFrame([20, 21, 22]));
    expect(got.affected_regions).toBe(1);
    expect(got.largest_affected_run).toBe(3);
    expect(got.verdict).toBe('concentrated_regional_concern');
  });

  test('a region that wraps the top-left corner is still one region', () => {
    const got = cover(ringFrame([0, 1, 58, 59]));
    expect(got.beyond_d0_count).toBe(4);
    expect(got.affected_regions).toBe(1);
    expect(got.largest_affected_run).toBe(4);
  });

  test('too few green points is insufficient evidence, and never a pass', () => {
    // Under a quarter of the ring green: pickKeyColor will not sample it, and
    // neither will this. The one thing that must never happen is a pass.
    const f = solid([128, 128, 128]);
    const got = cover(f);
    expect(got.verdict).toBe('insufficient_evidence');
    expect(got.eligible_samples).toBe(0);
    expect(clips.pickKeyColor(f, { similarity: 0.16 })).toBe(clips.DEFAULT_KEY_COLOR);
  });

  test('a part-green border is reported as unreliable sampling', () => {
    // Enough green to sample, but much of the edge is something else - the
    // performer, a stand, a prop. The sample cannot be trusted and says so.
    const ring = diag.borderRing(16);
    const green = new Set(ring.slice(0, 22).map(([y, x]) => `${y},${x}`));
    const got = cover(frameOf((x, y) => (green.has(`${y},${x}`) ? SCREEN : [150, 140, 145])));
    expect(got.eligible_samples).toBe(22);
    expect(got.verdict).toBe('unreliable_sampling');
  });

  test('a non-green intrusion is detected but not identified', () => {
    // The performer in the sampled edge and a non-green prop in the sampled
    // edge have the SAME signature: eligible samples drop. The report must not
    // claim to know which.
    const ring = diag.borderRing(16);
    const green = new Set(ring.slice(0, 25).map(([y, x]) => `${y},${x}`));
    const subject = frameOf((x, y) => (green.has(`${y},${x}`) ? SCREEN : [205, 170, 150]));
    const prop = frameOf((x, y) => (green.has(`${y},${x}`) ? SCREEN : [40, 40, 45]));
    expect(cover(subject).verdict).toBe(cover(prop).verdict);
    expect(cover(subject).verdict).toBe('unreliable_sampling');
  });

  test('reports every measurement the design asks for', () => {
    const got = cover(solid(SCREEN));
    for (const k of ['eligible_samples', 'eligible_share', 'mean_distance', 'median_distance',
      'max_distance', 'p95_distance', 'beyond_d0_count', 'beyond_d0_percent', 'affected_regions',
      'largest_affected_run', 'coverage_margin', 'neutral_protection_margin',
      'clearing_radius_d0', 'full_keep_radius_d1', 'verdict', 'reason']) {
      expect(got).toHaveProperty(k);
    }
  });

  test('is explicit that it measured only a border ring of one frame', () => {
    expect(cover(solid(SCREEN)).measured_from).toMatch(/border ring of one sampled frame/);
    expect(cover(solid(SCREEN)).thresholds).toBe(diag.COVERAGE_THRESHOLDS);
  });

  test('cannot be read as a pass when the key settings are unreadable', () => {
    for (const bad of [{ keyColor: 'nonsense' }, { similarity: null }, { blend: null }]) {
      expect(cover(solid(SCREEN), bad).verdict).toBe('insufficient_evidence');
    }
    expect(diag.backgroundCoverage({}).verdict).toBe('insufficient_evidence');
    expect(diag.backgroundCoverage({ rgb: Buffer.alloc(10) }).verdict).toBe('insufficient_evidence');
  });

  test('uses exactly the samples pickKeyColor averages', () => {
    // If these two ever disagree, coverage would be measured over a different
    // set of pixels from the colour it is judging.
    expect(diag.GREEN_MARGIN).toBe(30);
    expect(diag.isGreenSample(...SCREEN)).toBe(true);
    expect(diag.isGreenSample(...WASHED)).toBe(true);
    expect(diag.isGreenSample(128, 128, 128)).toBe(false);
    expect(diag.borderRing(16)).toHaveLength(60);
  });
});

describe('the ring', () => {
  test('is the border, clockwise, with no repeats', () => {
    const ring = diag.borderRing(16);
    expect(ring).toHaveLength(16 * 4 - 4);
    expect(new Set(ring.map(([y, x]) => `${y},${x}`)).size).toBe(ring.length);
    expect(ring[0]).toEqual([0, 0]);
    expect(ring[15]).toEqual([0, 15]);
    for (const [y, x] of ring) expect(y === 0 || y === 15 || x === 0 || x === 15).toBe(true);
  });

  test('counts a run that wraps the join as one run', () => {
    expect(diag.cyclicRuns([true, false, false, true, true])).toEqual([3]);
    expect(diag.cyclicRuns([true, true, false, true, false, false])).toEqual([2, 1]);
    expect(diag.cyclicRuns([true, true, true])).toEqual([3]);
    expect(diag.cyclicRuns([false, false])).toEqual([]);
    expect(diag.cyclicRuns([])).toEqual([]);
  });
});

describe('how a run ended', () => {
  const T = diag.TERMINATION;
  const err = (props) => Object.assign(new Error(props.message || 'x'), props);

  test('separates a projected timeout from an actual one', () => {
    // The whole point of A3. A run stopped on its projection has NOT used four
    // hours, and reporting it as a timeout would be false.
    expect(diag.terminationReason(err({ code: 'KEY_TOO_SLOW', projectedSeconds: 13300 }))).toBe(T.PROJECTED_TIMEOUT);
    expect(diag.terminationReason(err({ message: 'it took too long and was stopped' }))).toBe(T.ACTUAL_TIMEOUT);
    expect(T.PROJECTED_TIMEOUT).not.toBe(T.ACTUAL_TIMEOUT);
  });

  test('a pace stop with no progress at all is a stall, not a slow run', () => {
    expect(diag.terminationReason(err({ code: 'KEY_TOO_SLOW', projectedSeconds: null }))).toBe(T.STALLED);
    expect(diag.terminationReason(err({ code: 'KEY_TOO_SLOW', projectedSeconds: 0 }))).toBe(T.STALLED);
  });

  test('names each of the other outcomes', () => {
    expect(diag.terminationReason(null)).toBe(T.COMPLETED);
    expect(diag.terminationReason(err({ code: 'ENOSPC' }))).toBe(T.RESOURCE_EXHAUSTION);
    expect(diag.terminationReason(err({ status: 507 }))).toBe(T.RESOURCE_EXHAUSTION);
    expect(diag.terminationReason(err({ message: 'No space left on device' }))).toBe(T.RESOURCE_EXHAUSTION);
    expect(diag.terminationReason(err({ stage: 'store' }))).toBe(T.UPLOAD_FAILURE);
    expect(diag.terminationReason(err({ code: 'CUTOUT_INCOMPLETE' }))).toBe(T.INCOMPLETE_OUTPUT);
    expect(diag.terminationReason(err({ name: 'NoSuchKey' }))).toBe(T.SOURCE_ACCESS_FAILURE);
    expect(diag.terminationReason(err({ code: 'ECONNRESET' }))).toBe(T.SOURCE_ACCESS_FAILURE);
    expect(diag.terminationReason(err({ $metadata: { httpStatusCode: 503 } }))).toBe(T.SOURCE_ACCESS_FAILURE);
    expect(diag.terminationReason(err({ message: 'green removal stopped by request' }))).toBe(T.CANCELLED);
    expect(diag.terminationReason(err({ message: 'ffmpeg exited with code 137' }))).toBe(T.ENCODING_FAILURE);
    expect(diag.terminationReason(err({ message: 'something nobody wrote a branch for' }))).toBe(T.UNKNOWN_FAILURE);
  });

  test('the queue, not the error, decides a run was cancelled', () => {
    expect(diag.terminationReason(err({ code: 'KEY_TOO_SLOW', projectedSeconds: 9 }), { cancelled: true })).toBe(T.CANCELLED);
    expect(diag.terminationReason(null, { cancelled: true })).toBe(T.CANCELLED);
  });

  test('reads the same error shapes friendlyKeyError reads', () => {
    // If these ever diverge the card's words and its code would disagree about
    // what happened.
    const slow = err({ code: 'KEY_TOO_SLOW', projectedSeconds: 13300 });
    expect(diag.terminationReason(slow)).toBe(T.PROJECTED_TIMEOUT);
    expect(errors.friendlyKeyError(slow, { hadCutout: false })).toMatch(/At this pace/);
    const incomplete = err({ code: 'CUTOUT_INCOMPLETE' });
    expect(diag.terminationReason(incomplete)).toBe(T.INCOMPLETE_OUTPUT);
    expect(errors.friendlyKeyError(incomplete, { hadCutout: false })).toMatch(/could not be read to the end/);
  });

  test('every code has a human-readable summary', () => {
    for (const code of Object.values(T)) {
      expect(errors.TERMINATION_SUMMARY).toHaveProperty(code);
      expect(errors.terminationSummary(code).length).toBeGreaterThan(0);
    }
    // A projected timeout must not be worded as though the four hours had
    // elapsed - that is the one thing A3 exists to keep apart.
    expect(errors.terminationSummary(T.PROJECTED_TIMEOUT)).toMatch(/stopped early/i);
    expect(errors.terminationSummary(T.PROJECTED_TIMEOUT)).not.toMatch(/four hours/i);
    expect(errors.terminationSummary(T.ACTUAL_TIMEOUT)).toMatch(/full four hours/i);
    expect(errors.terminationSummary(T.ACTUAL_TIMEOUT)).not.toBe(errors.terminationSummary(T.PROJECTED_TIMEOUT));
    // And nothing anywhere may suggest the recording itself was lost.
    for (const code of Object.values(T)) {
      expect(errors.terminationSummary(code)).not.toMatch(/\blost\b|\bdeleted\b|\bgone\b/i);
    }
  });

  test('the pace projection records the budget beside the limit', () => {
    const p = diag.paceProjection({
      projectedSeconds: 13300, elapsedSeconds: 394.056, doneSeconds: 4.2,
      totalSeconds: 184.26, limitMs: 4 * 60 * 60 * 1000, share: clips.KEY_PACE_SHARE,
    });
    expect(clips.KEY_PACE_SHARE).toBe(0.9);
    expect(p.projection_budget_seconds).toBe(12960);
    expect(p.absolute_limit_seconds).toBe(14400);
    expect(p.projected_seconds).toBe(13300);
    // 13300 is past the 12960 budget but well inside the 14400 limit: the run
    // was stopped on its projection, which is exactly the distinction A3 keeps.
    expect(p.projected_seconds).toBeGreaterThan(p.projection_budget_seconds);
    expect(p.projected_seconds).toBeLessThan(p.absolute_limit_seconds);
    // A reader must not assume a trailing window exists; there is none.
    expect(p.observation).toMatch(/no trailing window/);
  });

  test('the projected-timeout detail says budget and limit, not elapsed time', () => {
    const text = errors.projectedTimeoutDetail({
      projected_seconds: 13300, elapsed_seconds: 394.1, observed_video_seconds: 4.2,
      total_video_seconds: 184.26, projection_budget_seconds: 12960, absolute_limit_seconds: 14400,
    });
    expect(text).toMatch(/3\.6-hour pace budget/);
    expect(text).toMatch(/4-hour limit/);
    // The existing wording is untouched: other surfaces depend on it.
    expect(errors.keyTooSlow(13300, false)).toMatch(/too close to the four-hour limit/);
  });
});

describe('redaction', () => {
  // Built from fragments so no literal signed link exists in this file.
  const scheme = `htt${'ps://'}`;
  const signed = `${scheme}bucket.s3.amazonaws.com/episodes/abc/raw-clips/def/original.mp4?X-Amz-Sig${'nature'}=deadbeef`;

  test('never lets a signed link through', () => {
    const out = diag.redactDetail(`read failed on ${signed}`);
    expect(out).not.toMatch(/X-Amz/i);
    expect(out).not.toMatch(/amazonaws/i);
    expect(out).not.toMatch(/deadbeef/);
    expect(out).toContain('[redacted]');
  });

  test('never lets a credential, token or private path through', () => {
    const cases = [
      [`key ${'AKIA'}IOSFODNN7EXAMPLE`, 'AKIAIOSFODNN7EXAMPLE'],
      [`auth ${'eyJ'}hbGciOiJIUzI1NiJ9.payload.sig`, 'hbGciOiJIUzI1NiJ9'],
      ['Bearer abc.def-ghi', 'abc.def-ghi'],
      ['could not open /episodes/9f2/raw-clips/aa/original.mp4', 'raw-clips/aa'],
      ['session_token=AQoDYXdzEJr', 'AQoDYXdzEJr'],
      ['aws_secret_access_key=wJalrXUtnFEMI', 'wJalrXUtnFEMI'],
    ];
    for (const [input, leak] of cases) {
      const out = diag.redactDetail(input);
      expect(out).toContain('[redacted]');
      expect(out).not.toContain(leak);
    }
  });

  test('leaves an ordinary error readable', () => {
    expect(diag.redactDetail('ffmpeg exited with code 137')).toBe('ffmpeg exited with code 137');
    expect(diag.redactDetail('No space left on device')).toBe('No space left on device');
    expect(diag.redactDetail(null)).toBeNull();
  });

  test('is bounded, so one huge error cannot fill the column', () => {
    expect(diag.redactDetail('x'.repeat(5000)).length).toBeLessThanOrEqual(400);
  });
});

describe('the stored record', () => {
  const base = {
    attemptId: 'a1', strength: 'medium', selectedKeyColor: '0x00B140',
    sampledKeyColor: '0x619F6E', sampleAccepted: false, fallbackUsed: true,
    fallbackReason: 'sampled_colour_too_close_to_neutral',
    similarity: 0.16, blend: 0.0636,
    sourceWidth: 1080, sourceHeight: 1920, outputWidth: 1080, outputHeight: 1920,
    sourceFps: 29.97, outputFps: 29.97,
    startedAt: '2026-12-16T10:00:00.000Z', finishedAt: '2026-12-16T10:05:20.000Z',
    startupSeconds: 12.5, elapsedSeconds: 320.18, activeSeconds: 300, processedVideoSeconds: 8.41,
    termination: 'completed',
  };

  test('records what was measured, and says so', () => {
    const d = diag.buildKeyDiagnostics(base);
    expect(d.schema).toBe(diag.DIAGNOSTICS_SCHEMA);
    expect(d.key_color).toBe('0x00B140');
    expect(d.sampled_key_color).toBe('0x619F6E');
    expect(d.sample_accepted).toBe(false);
    expect(d.fallback_used).toBe(true);
    expect(d.fallback_reason).toBe('sampled_colour_too_close_to_neutral');
    expect(d.effective_similarity).toBe(0.16);
    expect(d.effective_blend).toBe(0.0636);
    expect(d.recorded).toMatch(/measured during this attempt/);
  });

  test('keeps active encoding time separate from total elapsed time', () => {
    // Elapsed includes startup, the alpha check and the upload. Using it as
    // throughput would understate the encoder, which is the confusion behind
    // the historical 19.4x and 160.8x figures.
    const d = diag.buildKeyDiagnostics(base);
    expect(d.elapsed_seconds).toBe(320.18);
    expect(d.active_seconds).toBe(300);
    expect(d.startup_seconds).toBe(12.5);
    expect(d.processed_video_seconds).toBe(8.41);
    expect(d.throughput_video_seconds_per_second).toBeCloseTo(0.028, 3);
  });

  test('leaves throughput null rather than guessing when nothing was measured', () => {
    const d = diag.buildKeyDiagnostics({ ...base, activeSeconds: null, processedVideoSeconds: null });
    expect(d.throughput_video_seconds_per_second).toBeNull();
    expect(d.active_seconds).toBeNull();
    // Elapsed time is still recorded; it is just not throughput.
    expect(d.elapsed_seconds).toBe(320.18);
  });

  test('leaves display geometry null when the rotation was never read', () => {
    // A clip stored as 3840x2160 may decode portrait. Recording "unknown" is
    // correct; guessing would be worse than silence.
    const d = diag.buildKeyDiagnostics(base);
    expect(d.display_dimensions).toBeNull();
    expect(d.rotation_degrees).toBeNull();
    expect(d.source_dimensions).toEqual([1080, 1920]);
    expect(d.processing_dimensions).toEqual([1080, 1920]);
  });

  test('keeps a bounded tail of earlier attempts across a retry', () => {
    let prev = null;
    for (let i = 1; i <= 7; i += 1) {
      prev = diag.buildKeyDiagnostics({ ...base, attemptId: `a${i}` }, prev);
    }
    expect(prev.attempt_id).toBe('a7');
    expect(prev.prior_attempts).toHaveLength(diag.KEEP_PRIOR_ATTEMPTS);
    expect(prev.prior_attempts.map((a) => a.attempt_id)).toEqual(['a6', 'a5', 'a4']);
    // The tail is summaries, not whole records: the column cannot grow without
    // limit, and there is no attempt ledger elsewhere to defer to.
    for (const a of prev.prior_attempts) {
      expect(Object.keys(a).sort()).toEqual([...diag.PRIOR_FIELDS].sort());
      expect(a).not.toHaveProperty('prior_attempts');
    }
  });

  test('the first attempt carries no history at all', () => {
    expect(diag.buildKeyDiagnostics(base).prior_attempts).toBeUndefined();
  });

  test('a retry after a failure keeps what the failure said', () => {
    const failed = diag.buildKeyDiagnostics({
      ...base, attemptId: 'f1', termination: diag.TERMINATION.PROJECTED_TIMEOUT,
      coverage: { verdict: 'broad_coverage_concern' },
    });
    const retried = diag.buildKeyDiagnostics({ ...base, attemptId: 'f2' }, failed);
    expect(retried.prior_attempts[0].termination).toBe(diag.TERMINATION.PROJECTED_TIMEOUT);
    expect(retried.prior_attempts[0].coverage_verdict).toBe('broad_coverage_concern');
    expect(retried.termination).toBe('completed');
  });

  test('does not add a prior entry for a re-run of the same attempt', () => {
    const first = diag.buildKeyDiagnostics({ ...base, attemptId: 'same' });
    const again = diag.buildKeyDiagnostics({ ...base, attemptId: 'same' }, first);
    expect(again.prior_attempts).toBeUndefined();
  });

  test('accepts a previous record it did not write', () => {
    for (const prev of [null, undefined, {}, { schema: 0 }, { prior_attempts: 'not an array' }, 'string']) {
      expect(() => diag.buildKeyDiagnostics(base, prev)).not.toThrow();
    }
  });

  test('redacts the detail it stores', () => {
    const d = diag.buildKeyDiagnostics({
      ...base, detail: `failed on ${`htt${'ps://'}`}h/episodes/a/raw-clips/b/original.mp4`,
    });
    expect(d.detail).not.toMatch(/raw-clips/);
    expect(d.detail).toContain('[redacted]');
  });

  test('records no build identifier rather than inferring one', () => {
    // There is no commit sha in the environment today. A filename plus git
    // history is historical evidence, not a recorded version, and must not be
    // presented as one.
    expect(diag.buildKeyDiagnostics(base).pipeline_version).toBeNull();
    expect(diag.buildKeyDiagnostics({ ...base, pipelineVersion: 'abc1234' }).pipeline_version).toBe('abc1234');
  });
});

describe('the recorded recipe', () => {
  const argsFor = (strength, input = '/tmp/in.mp4', output = '/tmp/out.webm') => [
    '-progress', 'pipe:1', '-nostats', ...clips.chromakeyArgs(input, output, { strength }),
  ];

  test('is taken from the arguments the run really passed', () => {
    const r = diag.recipeOf(argsFor('medium'), { input: '/tmp/in.mp4', output: '/tmp/out.webm' });
    const text = r.args.join(' ');
    expect(text).toContain(`blend=${clips.KEY_BLEND}`);
    expect(text).toContain('chromakey=color=0x00B140:similarity=0.16');
    expect(text).toContain('libvpx-vp9');
    expect(r.fingerprint).toMatch(/^[0-9a-f]{12}$/);
  });

  test('changes when the recipe changes', () => {
    const fp = (s) => diag.recipeOf(argsFor(s), { input: '/tmp/in.mp4', output: '/tmp/out.webm' }).fingerprint;
    expect(fp('high')).not.toBe(fp('medium'));
    expect(fp('medium')).toBe(fp('medium'));
  });

  test('keeps no path, link or credential', () => {
    const link = `htt${'ps://'}127.0.0.1:9/only-this-file.mp4`;
    const out = '/tmp/raw-clips/ep/cutout-x.webm';
    const r = diag.recipeOf(argsFor('medium', link, out), { input: link, output: out });
    const text = r.args.join(' ');
    expect(text).not.toMatch(/127\.0\.0\.1/);
    expect(text).not.toMatch(/only-this-file/);
    expect(text).not.toMatch(/raw-clips/);
    expect(r.args).toContain('<path>');
  });

  test('answers null when there were no arguments to record', () => {
    expect(diag.recipeOf(null)).toBeNull();
    expect(diag.recipeOf('not an array')).toBeNull();
  });
});

describe('the dimensions a run keys at', () => {
  test('caps the long edge at 1920, matching the scale expression', () => {
    expect(diag.processingDimensions(3840, 2160)).toEqual([1920, 1080]);
    expect(diag.processingDimensions(2160, 3840)).toEqual([1080, 1920]);
    expect(diag.processingDimensions(1920, 1080)).toEqual([1920, 1080]);
    expect(diag.processingDimensions(640, 360)).toEqual([640, 360]);
    expect(diag.processingDimensions(720, 1280)).toEqual([720, 1280]);
  });

  test('gives both orientations the same pixel count, as the chain does', () => {
    const [a, b] = diag.processingDimensions(3840, 2160);
    const [c, d] = diag.processingDimensions(2160, 3840);
    expect(a * b).toBe(c * d);
    expect(a * b).toBe(2073600);
  });

  test('answers null when the source size is unknown', () => {
    for (const [w, h] of [[null, null], [0, 100], [100, 0], [undefined, 5]]) {
      expect(diag.processingDimensions(w, h)).toBeNull();
    }
  });
});

describe('the clip 51773057 regression case, with synthetic values only', () => {
  // The measured facts, restated as arithmetic: the 16x16 border yielded
  // 0x619F6E, whose keyChromaDistance is 0.0862 against a bar of 0.1918, so
  // the sample was REFUSED and DEFAULT_KEY_COLOR was used. The backdrop then
  // sat a median 54.34 and a p99 67.70 chroma units from that default, against
  // d0 = 57.70 - so part of the backdrop was never cleared. No footage is
  // needed to pin any of it.
  const SAMPLED = '0x619F6E';

  test('the sampled colour is refused and the default is used', () => {
    expect(clips.keyChromaDistance(SAMPLED)).toBeCloseTo(0.0862, 3);
    expect(0.16 + clips.KEY_SAFETY_MARGIN).toBeCloseTo(0.1918, 4);
    expect(clips.keyColorIsSafe(SAMPLED, 0.16)).toBe(false);
    const f = solid(SAMPLED_619);
    expect(clips.pickKeyColor(f, 16)).toBe(SAMPLED);
    expect(clips.pickKeyColor(f, { similarity: 0.16 })).toBe(clips.DEFAULT_KEY_COLOR);
  });

  test('the sampled colour’s own chroma is close to the backdrop it came from', () => {
    // 30.45 against a full-resolution median of 30.02: the ring estimates the
    // backdrop CENTRE well. What it loses is the spread.
    expect(diag.chromaDistance(diag.chromaPointOfKey(SAMPLED), diag.NEUTRAL)).toBeCloseTo(30.45, 1);
  });

  test('a mean-based check would miss the defect and a max-based one catches it', () => {
    // The measured numbers: the averaged sample sat 53.79 from the default,
    // inside d0 = 57.70, while the spread among the kept samples reached 8.07,
    // putting the farthest at 61.86 - outside it. This is why the design
    // reports the maximum and the spread, not only the mean.
    const { d0 } = diag.rampRadii(0.16, clips.KEY_BLEND);
    expect(53.79).toBeLessThan(d0);
    expect(53.79 + 8.07).toBeGreaterThan(d0);
    // And a uniform sample on its own does read as a pass - the blind spot,
    // recorded rather than papered over.
    expect(diag.backgroundCoverage({
      rgb: solid(SAMPLED_619), keyColor: clips.DEFAULT_KEY_COLOR,
      similarity: 0.16, blend: clips.KEY_BLEND,
    }).verdict).toBe('coverage_ok');
  });

  test('a spread like the measured one does fire the max-based check', () => {
    // The same backdrop centre, with a few samples carrying the measured
    // spread.
    const got = diag.backgroundCoverage({
      rgb: ringFrame([30, 31], WASHED, SAMPLED_619),
      keyColor: clips.DEFAULT_KEY_COLOR, similarity: 0.16, blend: clips.KEY_BLEND,
    });
    expect(got.max_distance).toBeGreaterThan(got.clearing_radius_d0);
    expect(got.coverage_margin).toBeLessThan(0);
    expect(got.verdict).toBe('concentrated_regional_concern');
  });

  test('neutral stays fully opaque at the default colour, as measured', () => {
    // The stored matte measured 98.37% of the silhouette interior at exactly
    // 255 and white/ivory at 99.98%. The model must agree.
    const d = diag.chromaDistance(diag.NEUTRAL, diag.chromaPointOfKey(clips.DEFAULT_KEY_COLOR));
    expect(diag.alphaAtDistance(d, 0.16, clips.KEY_BLEND)).toBe(255);
  });
});
