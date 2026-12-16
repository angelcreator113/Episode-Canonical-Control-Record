'use strict';

/**
 * Green-removal diagnostics (Phase A; Evoni, 2026-12-16). Pure functions
 * only: no database, no filesystem, no ffmpeg, no network. Everything here
 * is derived from values the keying job already has in hand, so nothing in
 * this file can add a media pass, change a key colour, or change what any
 * ffmpeg command does.
 *
 * Three jobs:
 *   A1  buildKeyDiagnostics - the per-attempt record stored on the clip.
 *   A2  backgroundCoverage  - report-only backdrop coverage from the 16x16
 *                             sample the job already took.
 *   A3  terminationReason   - which of the ten ways a run ended, so the
 *                             card can say "on pace to run long" instead of
 *                             implying four hours had elapsed.
 *
 * ── THE CHROMA CONVENTION ─────────────────────────────────────────────────
 *
 * ffmpeg's vf_chromakey converts the key colour with its OWN macros, which
 * carry NO 224/255 limited-range factor:
 *
 *   U = ((-FIX(0.16874)*R - FIX(0.33126)*G + FIX(0.50000)*B + 511) >> 10) + 128
 *   V = (( FIX(0.50000)*R - FIX(0.41869)*G - FIX(0.08131)*B + 511) >> 10) + 128
 *
 * and compares, over the 3x3 chroma neighbourhood,
 *
 *   diff  = mean( sqrt((du^2 + dv^2) / (2 * 255^2)) )
 *   alpha = clamp((diff - similarity) / blend, 0, 1) * 255
 *
 * rawClipsService.keyChromaDistance is a DIFFERENT model: BT.601 U/V with a
 * 224/255 factor, kept because keyColorIsSafe is calibrated against it and
 * Phase A does not change that gate. The two are not interchangeable. The
 * per-axis scalings differ (U x0.766, V x1.080 against ffmpeg's), so the
 * disagreement depends on the colour: +0.0120 at 0x00B140, -0.0002 at
 * 0x65A86F.
 *
 * Checked against the five flip points rawClipsService records as MEASURED
 * against ffmpeg 4.4.2 (see CHROMA_LIMITED_RANGE there). Those measurements
 * are independent of this file and of that file's model:
 *
 *   colour     measured   this file   keyChromaDistance
 *   0x00B140      0.232     0.23151            0.2440
 *   0x65A86F      0.094     0.09321            0.0938
 *   0x3BB143      0.170     0.16924            0.1670
 *   0x00FF00      0.378     0.37722            0.3670
 *   0x2E8B57      0.120     0.11972            0.1290
 *   worst error              0.0008            0.0120
 *
 * So this file reproduces ffmpeg's own measured behaviour about fifteen
 * times more closely. Use it for anything that predicts ALPHA. Use
 * keyChromaDistance only where the existing safety gate is being evaluated.
 */

// ── The ffmpeg conversion ─────────────────────────────────────────────────

const CHROMA_NORM = Math.sqrt(2 * 255 * 255); // 360.624...; diff's denominator
const NEUTRAL = Object.freeze({ u: 128, v: 128 });

const FIX = (x) => Math.round(x * 1024);
const F_RU = -FIX(0.16874); const F_GU = -FIX(0.33126); const F_BU = FIX(0.5);
const F_RV = FIX(0.5); const F_GV = -FIX(0.41869); const F_BV = -FIX(0.08131);

/** ffmpeg's chroma point for an 8-bit RGB triple, its integer rounding included. */
function chromaPointOfRgb(r, g, b) {
  const u = (((F_RU * r + F_GU * g + F_BU * b + 511) >> 10) + 128);
  const v = (((F_RV * r + F_GV * g + F_BV * b + 511) >> 10) + 128);
  return { u, v };
}

/** Parses `0xRRGGBB` (the form chromakeyArgs passes); null for anything else. */
function parseKeyColor(color) {
  if (!/^0x[0-9a-f]{6}$/i.test(String(color))) return null;
  const n = Number.parseInt(String(color).slice(2), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/** ffmpeg's chroma point for a key colour, or null when it cannot be read. */
function chromaPointOfKey(color) {
  const rgb = parseKeyColor(color);
  return rgb ? chromaPointOfRgb(rgb.r, rgb.g, rgb.b) : null;
}

/** Distance between two chroma points, in chroma code units. */
function chromaDistance(a, b) {
  if (!a || !b) return null;
  return Math.sqrt((a.u - b.u) ** 2 + (a.v - b.v) ** 2);
}

/**
 * How far a key colour's own chroma sits from neutral, normalised the way
 * ffmpeg's `diff` is. This is the quantity rawClipsService.keyChromaDistance
 * approximates; this one matches ffmpeg's measured behaviour (see the header).
 * Returns null for an unreadable colour - never 0, which would read as
 * "sits exactly on neutral".
 */
function ffmpegChromaDistance(color) {
  const p = chromaPointOfKey(color);
  if (!p) return null;
  return chromaDistance(p, NEUTRAL) / CHROMA_NORM;
}

/**
 * The alpha ramp's two edges for a (similarity, blend) pair, in chroma code
 * units: at d0 alpha leaves 255, at d1 it reaches 0. A pixel farther from
 * the key than d1 is fully kept; nearer than d0, fully removed.
 */
function rampRadii(similarity, blend) {
  // numOrNull, not Number(): Number(null) is 0, and a missing similarity read
  // as 0 would mean "clears nothing" and produce a confident, wrong verdict.
  const s = numOrNull(similarity); const b = numOrNull(blend);
  if (s === null || b === null) return null;
  return { d0: s * CHROMA_NORM, d1: (s + b) * CHROMA_NORM };
}

/** The alpha ffmpeg would give a pixel at chroma distance `d` from the key. */
function alphaAtDistance(d, similarity, blend) {
  const r = rampRadii(similarity, blend);
  if (!r || !Number.isFinite(Number(d))) return null;
  if (Number(blend) <= 0.0001) return Number(d) > r.d0 ? 255 : 0;
  const t = (Number(d) - r.d0) / (r.d1 - r.d0);
  return Math.max(0, Math.min(1, t)) * 255;
}

// ── A2: background coverage, report only ──────────────────────────────────

// pickKeyColor's own eligibility test, repeated here so coverage is measured
// over exactly the samples the colour was averaged from. Kept as its own
// constant rather than imported, because changing one must not silently
// change the other: a test asserts they agree.
const GREEN_MARGIN = 30;
const isGreenSample = (r, g, b) => g > r + GREEN_MARGIN && g > b + GREEN_MARGIN;

/**
 * The border ring of a size x size grid, clockwise from the top-left, as
 * pixel indices. Clockwise order is what makes "adjacent" meaningful, so a
 * shadowed fold reads as one run rather than scattered samples.
 */
function borderRing(size) {
  const ring = [];
  for (let x = 0; x < size; x += 1) ring.push([0, x]);
  for (let y = 1; y < size; y += 1) ring.push([y, size - 1]);
  for (let x = size - 2; x >= 0; x -= 1) ring.push([size - 1, x]);
  for (let y = size - 2; y >= 1; y -= 1) ring.push([y, 0]);
  return ring;
}

// Provisional, report-only. None of these gates anything, and none was
// chosen from more than one recording (clip 51773057): they are starting
// points to be revisited once real-footage evidence exists.
const COVERAGE_THRESHOLDS = Object.freeze({
  // pickKeyColor's own floor: under a quarter of the ring green is not a
  // green-screen frame to sample at all.
  minEligibleShare: 0.25,
  // Below this share of the ring eligible, the sample is reported as
  // unreliable: something that is not the backdrop is sitting on the border.
  reliableEligibleShare: 0.5,
  // Above this share beyond d0, the concern is the backdrop as a whole
  // rather than a region of it.
  broadShare: 0.25,
});

function percentile(sorted, p) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i); const hi = Math.ceil(i);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/** Contiguous runs of `true` around a cyclic ring, longest first. */
function cyclicRuns(flags) {
  const n = flags.length;
  if (!n || flags.every((f) => !f) ) return [];
  if (flags.every((f) => f)) return [n];
  let start = 0;
  while (flags[start]) start += 1; // a false, so no run is split across the join
  const runs = [];
  let len = 0;
  for (let k = 0; k < n; k += 1) {
    if (flags[(start + k) % n]) { len += 1; } else if (len) { runs.push(len); len = 0; }
  }
  if (len) runs.push(len);
  return runs.sort((a, b) => b - a);
}

/**
 * Report-only backdrop coverage for the key colour a run actually used,
 * measured from the SAME 16x16 rgb24 buffer the job already sampled. No
 * extra ffmpeg call, no download, no second pass.
 *
 * Evaluates whichever colour was selected - an accepted sample or the
 * DEFAULT_KEY_COLOR fallback. The fallback is the case that matters: it is
 * chosen without any reference to the backdrop it is about to be used on.
 *
 * What this CANNOT establish, and must never be read as establishing:
 *  - full-frame matte quality. Only the 60-position border ring is seen; the
 *    other 196 cells of the grid are discarded.
 *  - anything in the frame interior.
 *  - anything about the rest of the recording: the sample is ONE frame.
 *  - residue smaller than one averaging cell (at 1080x1920 a cell covers
 *    about 67x120 source pixels, so a true single-pixel outlier is averaged
 *    away and cannot appear here at all).
 *  - a true p99: measured against full resolution on clip 51773057 the ring
 *    recovered only about 40-60% of the backdrop's spread.
 * It also converts RGB back to chroma, where the keyer reads the video's own
 * subsampled chroma planes, so these distances are close to but not
 * identical with the ones ffmpeg compared.
 */
function backgroundCoverage({ rgb, size = 16, keyColor, similarity, blend } = {}) {
  const ring = borderRing(size);
  const base = {
    schema: 1,
    key_color: keyColor ?? null,
    ring_positions: ring.length,
    eligible_samples: 0,
    thresholds: COVERAGE_THRESHOLDS,
    measured_from: '16x16 border ring of one sampled frame',
  };
  const key = chromaPointOfKey(keyColor);
  const radii = rampRadii(similarity, blend);
  if (!rgb || rgb.length < size * size * 3 || !key || !radii) {
    return { ...base, verdict: 'insufficient_evidence', reason: 'the sample, key colour or key settings could not be read' };
  }

  const distances = [];
  const eligibleFlags = ring.map(([y, x]) => {
    const i = (y * size + x) * 3;
    const r = rgb[i]; const g = rgb[i + 1]; const b = rgb[i + 2];
    if (!isGreenSample(r, g, b)) return false;
    distances.push(chromaDistance(chromaPointOfRgb(r, g, b), key));
    return true;
  });

  const eligible = distances.length;
  const eligibleShare = eligible / ring.length;
  const sorted = [...distances].sort((a, b) => a - b);
  const beyondFlags = ring.map(() => false);
  let beyond = 0;
  let di = 0;
  for (let k = 0; k < ring.length; k += 1) {
    if (!eligibleFlags[k]) continue;
    const d = distances[di]; di += 1;
    if (d > radii.d0) { beyondFlags[k] = true; beyond += 1; }
  }
  const runs = cyclicRuns(beyondFlags);

  const stats = {
    ...base,
    eligible_samples: eligible,
    eligible_share: round4(eligibleShare),
    clearing_radius_d0: round3(radii.d0),
    full_keep_radius_d1: round3(radii.d1),
    mean_distance: eligible ? round3(distances.reduce((a, b) => a + b, 0) / eligible) : null,
    median_distance: round3(percentile(sorted, 0.5)),
    max_distance: eligible ? round3(sorted[sorted.length - 1]) : null,
    p95_distance: round3(percentile(sorted, 0.95)),
    beyond_d0_count: beyond,
    beyond_d0_percent: eligible ? round2((beyond / eligible) * 100) : null,
    affected_regions: runs.length,
    largest_affected_run: runs[0] ?? 0,
    // d0 minus the farthest eligible sample: negative means a backdrop
    // sample would not be cleared at this key colour and similarity.
    coverage_margin: eligible ? round3(radii.d0 - sorted[sorted.length - 1]) : null,
    // How far a perfectly neutral pixel sits beyond d1: negative means a
    // neutral foreground pixel would lose opacity.
    neutral_protection_margin: round3(chromaDistance(NEUTRAL, key) - radii.d1),
    neutral_alpha_estimate: round1(alphaAtDistance(chromaDistance(NEUTRAL, key), similarity, blend)),
  };

  // Insufficient evidence is NEVER a pass. pickKeyColor's own floor.
  if (eligibleShare < COVERAGE_THRESHOLDS.minEligibleShare) {
    return { ...stats, verdict: 'insufficient_evidence', reason: 'under a quarter of the border was green, so there is no backdrop to measure' };
  }
  if (eligibleShare < COVERAGE_THRESHOLDS.reliableEligibleShare) {
    return { ...stats, verdict: 'unreliable_sampling', reason: 'much of the border was not green, so something other than the backdrop is in the sampled edge' };
  }
  if (!beyond) {
    return { ...stats, verdict: 'coverage_ok', reason: 'every sampled backdrop point sits inside the clearing radius' };
  }
  if (beyond / eligible > COVERAGE_THRESHOLDS.broadShare) {
    return { ...stats, verdict: 'broad_coverage_concern', reason: 'much of the sampled backdrop sits beyond the clearing radius' };
  }
  if ((runs[0] ?? 0) >= 2) {
    return { ...stats, verdict: 'concentrated_regional_concern', reason: 'neighbouring points on one part of the border sit beyond the clearing radius' };
  }
  if (beyond >= 2) {
    return { ...stats, verdict: 'multiple_elevated_samples', reason: 'separate points around the border sit beyond the clearing radius' };
  }
  return { ...stats, verdict: 'isolated_outlier', reason: 'one sampled point sits beyond the clearing radius' };
}

// ── A3: how a run ended ───────────────────────────────────────────────────

/**
 * The ten ways a run can end, as codes. 'completed' is the eleventh, for a
 * run that finished. A projected timeout is NOT an actual timeout and must
 * never be reported as one: the run was stopped while on pace, which is a
 * different thing from four hours having elapsed.
 */
const TERMINATION = Object.freeze({
  COMPLETED: 'completed',
  ACTUAL_TIMEOUT: 'actual_timeout',
  PROJECTED_TIMEOUT: 'projected_timeout',
  STALLED: 'stalled',
  RESOURCE_EXHAUSTION: 'resource_exhaustion',
  SOURCE_ACCESS_FAILURE: 'source_access_failure',
  ENCODING_FAILURE: 'encoding_failure',
  UPLOAD_FAILURE: 'upload_failure',
  INCOMPLETE_OUTPUT: 'incomplete_output',
  CANCELLED: 'cancelled',
  UNKNOWN_FAILURE: 'unknown_failure',
});

const NETWORK_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'ENETUNREACH', 'EHOSTUNREACH', 'ESOCKETTIMEDOUT']);
const NETWORK_NAMES = new Set(['TimeoutError', 'RequestTimeout', 'RequestTimeoutException', 'NetworkingError']);

/**
 * Which of TERMINATION an error represents. Reads the SAME shapes
 * rawClipErrors.friendlyKeyError already reads, in the same order, so the two
 * can never disagree about what happened; it only names the outcome rather
 * than wording it. `cancelled` is passed in because the queue, not the error,
 * is what knows a run was stopped by request.
 */
function terminationReason(err, { cancelled = false } = {}) {
  if (cancelled) return TERMINATION.CANCELLED;
  if (!err) return TERMINATION.COMPLETED;
  const msg = String(err.message || '');
  if (err.status === 507 || err.code === 'ENOSPC' || err.code === 'EDQUOT'
    || /\b(ENOSPC|EDQUOT)\b|No space left on device|Disk quota exceeded/i.test(msg)) {
    return TERMINATION.RESOURCE_EXHAUSTION;
  }
  if (err.code === 'KEY_TOO_SLOW') {
    return Number(err.projectedSeconds) > 0 ? TERMINATION.PROJECTED_TIMEOUT : TERMINATION.STALLED;
  }
  if (/took too long and was stopped/.test(msg)) return TERMINATION.ACTUAL_TIMEOUT;
  if (err.stage === 'store') return TERMINATION.UPLOAD_FAILURE;
  if (err.code === 'CUTOUT_INCOMPLETE') return TERMINATION.INCOMPLETE_OUTPUT;
  if (/stopped by request/.test(msg)) return TERMINATION.CANCELLED;
  if (err.name === 'NoSuchKey' || err.name === 'NotFound' || Number(err.$metadata?.httpStatusCode) === 404
    || NETWORK_CODES.has(err.code) || NETWORK_NAMES.has(err.name)
    || typeof err.$metadata === 'object' || err.$fault === 'client' || err.$fault === 'server'
    || /\b(Connection reset|Connection refused|Input\/output error|Server returned 4\d\d|Server returned 5\d\d|End of file)\b/i.test(msg)) {
    return TERMINATION.SOURCE_ACCESS_FAILURE;
  }
  if (/\bffmpeg\b/i.test(msg) || /exited with|is not installed on the server/.test(msg)) {
    return TERMINATION.ENCODING_FAILURE;
  }
  return TERMINATION.UNKNOWN_FAILURE;
}

/**
 * What the pace guard projected, for a run it stopped. Reported so the card
 * can distinguish the projection from the absolute limit; NOTHING here
 * changes the guard, its formula, its observation period or its reserve.
 */
function paceProjection({ projectedSeconds, elapsedSeconds, doneSeconds, totalSeconds, limitMs, share }) {
  const limit = Number(limitMs) / 1000;
  return {
    projected_seconds: numOrNull(projectedSeconds),
    elapsed_seconds: round1(elapsedSeconds),
    observed_video_seconds: numOrNull(doneSeconds),
    total_video_seconds: numOrNull(totalSeconds),
    projection_budget_seconds: Number.isFinite(limit) && Number.isFinite(Number(share)) ? round1(limit * Number(share)) : null,
    absolute_limit_seconds: Number.isFinite(limit) ? limit : null,
    // The guard reads a single cumulative ratio at the moment of the check;
    // there is no trailing window. Recorded so a reader does not assume one.
    observation: 'cumulative ratio at the check, no trailing window',
  };
}

// ── Redaction ─────────────────────────────────────────────────────────────

const REDACTED = '[redacted]';
// Anything that could carry a credential, a signature or a private location.
const SENSITIVE = [
  [/https?:\/\/[^\s"']+/gi, REDACTED],                       // any URL, signed or not
  [/\b(?:AKIA|ASIA)[0-9A-Z]{8,}/g, REDACTED],                // access key ids
  [/\bX-Amz-[A-Za-z-]+=[^\s&"']+/gi, REDACTED],              // SigV4 query parts
  [/\b(?:aws_)?secret[_-]?access[_-]?key\b\S*/gi, REDACTED],
  [/\bsession[_-]?token\b\S*/gi, REDACTED],
  [/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, REDACTED],
  [/\beyJ[A-Za-z0-9._-]{10,}/g, REDACTED],                   // JWTs
  [/\bepisodes\/[0-9a-f-]{8,}\/[^\s"']*/gi, REDACTED],       // private storage paths
  [/(?:\/[A-Za-z0-9._-]+){2,}\.(?:mp4|webm|mov|m4a|jpg|jpeg|png)\b/gi, REDACTED],
];

/**
 * A detail string safe to store. Never store a presigned URL, a token, a
 * credential, a raw command line or an unredacted error: this is the only
 * way text from an error or a command reaches the diagnostics record.
 */
function redactDetail(text, { max = 400 } = {}) {
  if (text == null) return null;
  let out = String(text);
  for (const [re, to] of SENSITIVE) out = out.replace(re, to);
  out = out.replace(/\s+/g, ' ').trim();
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

// ── The recipe actually used ──────────────────────────────────────────────

const crypto = require('crypto');

/**
 * What the run's ffmpeg command actually was, with every path removed, plus a
 * short fingerprint of it.
 *
 * This exists because there is NO reliable build identifier at runtime: the
 * deploy sets no commit sha, API_VERSION is a literal 'v1', and
 * package.json's version does not move. A cut-out's FILENAME plus git history
 * does date a cut-out - that is how the 2026-10-30 pipeline change was dated -
 * but it is evidence assembled afterwards, not a recorded version, and it says
 * nothing about the colour or the settings.
 *
 * The fingerprint is: it is taken from the arguments the run really passed,
 * so it changes exactly when the recipe changes, and it would have separated
 * the 2026-10-30 encoder change and the 2026-12-13 blend change on its own.
 *
 * Nothing sensitive is kept. The input and output are dropped by value, not
 * by position, so a presigned link, a local temp path and a storage key can
 * none of them survive; what is left is filter and codec settings, which carry
 * no path, host, key or credential. Anything that still looks like a path or
 * a URL is redacted as a backstop.
 */
function recipeOf(args, { input = null, output = null } = {}) {
  if (!Array.isArray(args)) return null;
  const drop = new Set([input, output].filter(Boolean).map(String));
  const kept = [];
  for (const a of args) {
    const t = String(a);
    if (drop.has(t)) { kept.push('<path>'); continue; }
    if (/^https?:\/\//i.test(t) || /[\\/]/.test(t) === true && /\.(mp4|webm|mov|m4a|jpg|jpeg|png)$/i.test(t)) { kept.push('<path>'); continue; }
    kept.push(redactDetail(t, { max: 200 }) ?? '');
  }
  const fingerprint = crypto.createHash('sha256').update(kept.join('\u0000')).digest('hex').slice(0, 12);
  return { fingerprint, args: kept };
}

/**
 * The dimensions the filter chain will actually key at, from the scale
 * expression chromakeyArgs passes:
 *   scale='if(gte(iw,ih),min(1920,iw),-2)':'if(gte(iw,ih),-2,min(1920,ih))'
 * i.e. the long edge is capped at 1920 and the short edge follows, rounded to
 * an even number. Derived from the source dimensions the clip row already
 * holds, so it costs no probe.
 *
 * Returns null when the source dimensions are unknown - never a guess.
 */
function processingDimensions(width, height, cap = 1920) {
  const w = numOrNull(width); const h = numOrNull(height);
  if (!w || !h || w <= 0 || h <= 0) return null;
  const even = (v) => Math.max(2, Math.round(v / 2) * 2);
  if (w >= h) {
    const ow = Math.min(cap, w);
    return [ow, even((h * ow) / w)];
  }
  const oh = Math.min(cap, h);
  return [even((w * oh) / h), oh];
}

// ── A1: the per-attempt record ────────────────────────────────────────────

const DIAGNOSTICS_SCHEMA = 1;
// How many finished attempts are kept beside the current one. Bounded on
// purpose: the column must not grow without limit, and there is no attempt
// ledger anywhere else to defer to (a re-key overwrites key_status on the
// same row; only the per-run cutout-<time>-<rand>.webm name survives).
const KEEP_PRIOR_ATTEMPTS = 3;
// The fields a kept prior attempt holds. Deliberately small: enough to see
// that a retry changed something, not a second copy of the record.
const PRIOR_FIELDS = Object.freeze(['attempt_id', 'finished_at', 'termination', 'key_color', 'fallback_used', 'elapsed_seconds', 'coverage_verdict']);

function summariseAttempt(d) {
  if (!d || typeof d !== 'object') return null;
  const out = {};
  for (const f of PRIOR_FIELDS) {
    if (f === 'coverage_verdict') out[f] = d.coverage?.verdict ?? null;
    else out[f] = d[f] ?? null;
  }
  return out;
}

/**
 * The record stored on the clip for one attempt, plus a bounded tail of
 * earlier ones. `previous` is whatever the column already held, which may be
 * null (no column, or a clip keyed before Phase A) or an older schema.
 *
 * `recorded` marks what was measured directly during the run. Anything a
 * reader would otherwise have to infer - a key colour recovered from a matte,
 * a version read off a filename and git history - is NOT recorded here and
 * must not be presented as though it were: a filename plus git history is
 * historical evidence, not a recorded processing version.
 */
function buildKeyDiagnostics(input = {}, previous = null) {
  const {
    attemptId = null, pipelineVersion = null, strength = null,
    selectedKeyColor = null, sampledKeyColor = null, sampleAccepted = null,
    fallbackUsed = null, fallbackReason = null,
    similarity = null, blend = null,
    sourceWidth = null, sourceHeight = null, displayWidth = null, displayHeight = null,
    rotationDegrees = null, outputWidth = null, outputHeight = null,
    sourceFps = null, outputFps = null, recipe = null,
    startedAt = null, finishedAt = null,
    startupSeconds = null, elapsedSeconds = null,
    activeSeconds = null, processedVideoSeconds = null,
    coverage = null, alpha = null, termination = null, pace = null, detail = null,
  } = input;

  const throughput = (Number(activeSeconds) > 0 && Number(processedVideoSeconds) > 0)
    ? round4(Number(processedVideoSeconds) / Number(activeSeconds))
    : null;

  const current = {
    schema: DIAGNOSTICS_SCHEMA,
    // Null unless the deploy sets a commit sha in the environment. Nothing
    // infers one: see recipeOf for what IS directly recorded instead.
    pipeline_version: pipelineVersion,
    recipe: recipe || null,
    attempt_id: attemptId,
    key_strength: strength,
    key_color: selectedKeyColor,
    sampled_key_color: sampledKeyColor,
    sample_accepted: sampleAccepted,
    fallback_used: fallbackUsed,
    fallback_reason: fallbackReason,
    effective_similarity: numOrNull(similarity),
    effective_blend: numOrNull(blend),
    source_dimensions: dims(sourceWidth, sourceHeight),
    display_dimensions: dims(displayWidth, displayHeight),
    rotation_degrees: numOrNull(rotationDegrees),
    processing_dimensions: dims(outputWidth, outputHeight),
    source_fps: numOrNull(sourceFps),
    output_fps: numOrNull(outputFps),
    started_at: startedAt,
    finished_at: finishedAt,
    startup_seconds: round2(startupSeconds),
    elapsed_seconds: round2(elapsedSeconds),
    // Active time is the span over which ffmpeg actually reported progress.
    // Elapsed time is not the same thing and must not be used as throughput:
    // it includes startup, the alpha check and the upload.
    active_seconds: round2(activeSeconds),
    processed_video_seconds: round2(processedVideoSeconds),
    throughput_video_seconds_per_second: throughput,
    coverage: coverage || null,
    // C, in the four-way split: the only reading here taken from the OUTPUT.
    // coverage above is A, an estimate from one frame of the source.
    alpha: alphaRecord(alpha || {}),
    termination,
    pace: pace || null,
    detail: redactDetail(detail),
    // Every field above was observed during THIS run. Nothing here is
    // inferred after the fact.
    recorded: 'measured during this attempt',
  };

  const priorIn = Array.isArray(previous?.prior_attempts) ? previous.prior_attempts : [];
  const lastSummary = summariseAttempt(previous);
  const prior = (lastSummary && lastSummary.attempt_id && lastSummary.attempt_id !== attemptId
    ? [lastSummary, ...priorIn]
    : priorIn
  ).slice(0, KEEP_PRIOR_ATTEMPTS);

  return prior.length ? { ...current, prior_attempts: prior } : current;
}

// ── A.1: what the finished cut-out's alpha inspection found ───────────────

/**
 * HOW FAR THE INSPECTION GOT. This is not a verdict and never replaces one:
 * the verdict is the inspector's own word (valid / invalid / review /
 * unknown), kept verbatim. State says whether there was a verdict to have.
 *
 *   disabled    CUTOUT_ALPHA_CHECK is off, which is its default. Nothing was
 *               measured. This is NOT a pass and must never read as one.
 *   not_reached the run never produced a cut-out to inspect, because it
 *               failed, was stopped, or ended before that point.
 *   error       the inspection itself threw and was swallowed.
 *   attempted   the inspector ran and returned. Its verdict says what it
 *               found, INCLUDING 'unknown' - a decode that failed, a sample
 *               that came back empty, or a deadline. 'unknown' is not a pass.
 */
const ALPHA_STATE = Object.freeze({
  DISABLED: 'disabled',
  NOT_REACHED: 'not_reached',
  ERROR: 'error',
  ATTEMPTED: 'attempted',
});

/** The inspector's own words, so nothing here invents a verdict. */
const ALPHA_VERDICTS = Object.freeze(['valid', 'invalid', 'review', 'unknown']);

/**
 * The cut-out alpha reading, from what inspectCutoutAlpha ALREADY produced.
 *
 * WHAT THIS IS AND IS NOT. It is a measurement of the STORED CUT-OUT: how
 * much of a handful of sampled frames came back fully kept and fully
 * see-through. It is the only reading in this record that looks at the
 * output; backgroundCoverage looks at one frame of the SOURCE before keying,
 * and the rest of the record describes the run. A passing verdict says
 * parts were kept and parts were removed in the frames sampled, at a reduced
 * size, against thresholds drawn from 26 frames of ONE recording. It says
 * nothing about hair, clothing edges, shadows, fringing or spill, and it is
 * not visual acceptance. Nothing in the wording may suggest otherwise.
 *
 * NOTHING IS INVENTED. Only values the inspector really produced are kept.
 * It measures a fully-kept share and a fully-see-through share per frame; it
 * does NOT compute a mean alpha or a partial-alpha share, so neither appears
 * here - not as a null either, because a null would read as "measured and
 * missing" rather than "never measured". The thresholds travel WITH the
 * reading because they are experimental and will move, and a stored verdict
 * cannot be read later without the numbers it was judged against.
 */
function alphaRecord(input = {}) {
  const {
    state = null, result = null, reason = null, thresholds = null, geometry = null,
  } = input;
  if (!state || !Object.values(ALPHA_STATE).includes(state)) return null;

  const base = {
    state,
    verdict: null,
    reason: redactDetail(reason),
    measured_on: 'the stored cut-out',
  };
  if (state !== ALPHA_STATE.ATTEMPTED) return base;

  const verdict = ALPHA_VERDICTS.includes(result?.verdict) ? result.verdict : 'unknown';
  const detail = result && typeof result.detail === 'object' && result.detail ? result.detail : null;
  const framesIn = Array.isArray(result?.frames) ? result.frames : [];
  const frames = framesIn
    .filter((f) => f && Number.isFinite(Number(f.solid)) && Number.isFinite(Number(f.clear)))
    .map((f) => ({ solid: round4(f.solid), clear: round4(f.clear), pixels: numOrNull(f.pixels) }));

  const out = {
    ...base,
    verdict,
    // The inspector's own sentence. Redacted as a backstop: its wording is
    // built from percentages, but nothing may reach the column unchecked.
    reason: redactDetail(result?.reason ?? reason),
    frames_requested: numOrNull(input.requested),
    frames_sampled: detail ? numOrNull(detail.frames) : (frames.length || null),
    frames_passing: detail ? numOrNull(detail.passing) : null,
    max_solid_share: detail ? round4(detail.maxSolid) : null,
    max_clear_share: detail ? round4(detail.maxClear) : null,
  };
  if (frames.length) out.frames = frames;
  if (geometry && numOrNull(geometry[0]) && numOrNull(geometry[1])) {
    out.sample_geometry = [Number(geometry[0]), Number(geometry[1])];
  }
  if (thresholds && typeof thresholds === 'object') {
    out.thresholds = {
      min_clear_share: numOrNull(thresholds.minClearShare),
      min_solid_share: numOrNull(thresholds.minSolidShare),
      min_passing_frames: numOrNull(thresholds.minPassingFrames),
      review_solid_share: numOrNull(thresholds.reviewSolidShare),
      solid_at_least: numOrNull(thresholds.solidAtLeast),
      clear_at_most: numOrNull(thresholds.clearAtMost),
    };
  }
  return out;
}

// ── small helpers ─────────────────────────────────────────────────────────

const numOrNull = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
const roundTo = (v, p) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.round(Number(v) * p) / p : null);
const round1 = (v) => roundTo(v, 10);
const round2 = (v) => roundTo(v, 100);
const round3 = (v) => roundTo(v, 1000);
const round4 = (v) => roundTo(v, 10000);
const dims = (w, h) => (numOrNull(w) && numOrNull(h) ? [Number(w), Number(h)] : null);

module.exports = {
  CHROMA_NORM, NEUTRAL, GREEN_MARGIN, COVERAGE_THRESHOLDS,
  DIAGNOSTICS_SCHEMA, KEEP_PRIOR_ATTEMPTS, PRIOR_FIELDS, TERMINATION,
  chromaPointOfRgb, parseKeyColor, chromaPointOfKey, chromaDistance,
  ffmpegChromaDistance, rampRadii, alphaAtDistance,
  isGreenSample, borderRing, cyclicRuns, percentile,
  backgroundCoverage, terminationReason, paceProjection,
  recipeOf, processingDimensions,
  ALPHA_STATE, ALPHA_VERDICTS, alphaRecord,
  redactDetail, buildKeyDiagnostics, summariseAttempt,
};
