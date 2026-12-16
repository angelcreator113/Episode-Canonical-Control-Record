'use strict';

/**
 * The file work for raw clips (episode_raw_clips; rawClipsService): reading
 * a clip's length and size (ffprobe), its thumbnail, S3 storage, and green
 * removal (ffmpeg chromakey → WebM with alpha).
 *
 * Green removal runs on this server, in the background, one clip at a time,
 * at low CPU priority, so uploads return at once and the site stays quick.
 * No outside service and no per-clip cost. ffmpeg and ffprobe are found on
 * PATH, or at FFMPEG_PATH / FFPROBE_PATH.
 *
 * Files never pass through memory whole: uploads arrive on disk (multer)
 * and stream to S3. A job reads the original where it is: the upload's own
 * temp file if it is still here, otherwise straight from S3 through a link
 * on this machine (rawClipSource), with no copy on this disk (P0; Evoni,
 * 2026-10-30: a 956 MB 4K original filled the disk). Before it starts, a
 * job checks there is room for the cut-out (roomToKey), and each run writes
 * its own cut-out file, so a failed run or a re-key never replaces one that
 * worked.
 * A teleprompter take goes to S3 in parts instead (rawClipMultipart), with
 * no copy on this disk.
 *
 * The temp folder is swept on start and then hourly (sweepTmp): files older
 * than six hours go, except any a green-removal job is still using
 * (Evoni, 2026-10-27: a full disk stopped a take from saving).
 */

const { spawn } = require('child_process');
const fs = require('fs');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');
const { pipeline } = require('stream/promises');
const { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const clips = require('./rawClipsService');
const { openSource } = require('./rawClipSource');
const { KeyNoRoomError, friendlyKeyError } = require('./rawClipErrors');
const diag = require('./rawClipDiagnostics');

// The build this ran as, IF the deploy puts one in the environment. It does
// not today, so this is null in practice and the record says so rather than
// inferring a version from a filename and git history (Phase A, 2026-12-16).
// What is recorded instead is the recipe the run actually used: see
// rawClipDiagnostics.recipeOf.
const PIPELINE_VERSION = process.env.APP_GIT_SHA || process.env.GIT_COMMIT_SHA || null;

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';
/**
 * The cut-out alpha check (Stage 1, Evoni, 2026-12-12). 'report' samples the
 * finished cut-out's alpha and writes the verdict to the log; it never
 * changes what is accepted or stored. Off unless asked for, so a deploy that
 * carries this code behaves exactly as before until it is switched on, and
 * switching it back off is the whole rollback. There is deliberately no
 * enforcing mode: that needs its own approval.
 */
const ALPHA_CHECK = String(process.env.CUTOUT_ALPHA_CHECK || 'off').toLowerCase();
const { ASSET_BUCKET: BUCKET, requireAssetBucket, isApprovedBucket, UNAPPROVED_BUCKET_MESSAGE } = require('./assetBucket');
const REGION = process.env.AWS_REGION || 'us-east-1';
// Four hours (was two until 2026-10-31, when 4481.mp4, 3:04 of 4K, ran past
// it on the t3.small). rawClipErrors says the same number.
const JOB_TIMEOUT_MS = 4 * 60 * 60 * 1000;
const TMP_DIR = path.join(os.tmpdir(), 'raw-clips');
const TMP_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const SWEEP_EVERY_MS = 60 * 60 * 1000;
// Temp files a queued or running job still needs (sweepTmp leaves them alone).
const inUse = new Set();

let s3Client = null;
const getS3 = () => {
  if (!s3Client) {
    const config = { region: REGION };
    if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
      config.credentials = { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY };
    }
    s3Client = new S3Client(config);
  }
  return s3Client;
};

const publicUrl = (key) => `https://${BUCKET}.s3.${REGION}.amazonaws.com/${key}`;

// The default life of a signed link. Fifteen minutes because one voice take can
// be ten (voiceStudioService MAX_SECONDS), so a shorter default would expire
// part-way through a legal take. Callers that want another life pass one:
// rawClipMultipart.readLink keeps its own ten minutes, which is for ffprobe and
// ffmpeg rather than for a listener.
const SIGNED_URL_SECONDS = 15 * 60;

// A video is fetched in ranges across the whole of its playback, so its link
// has to outlive the clip and not just the moment Play is pressed: a signature
// that dies part-way answers 403 to the next range request, mid-play. So a
// clip's own length sets the life of its link, with a margin for seeking and
// buffering, floored at the shared default and capped at an hour (Evoni,
// 2026-12-11: duration-based, capped at 60 minutes). The cap is what bounds
// the credential -- a take longer than the cap is refreshed by the reader
// rather than signed for longer -- and the audio and multipart lives above are
// deliberately left alone.
const VIDEO_URL_MAX_SECONDS = 60 * 60;
const VIDEO_URL_MARGIN_SECONDS = 5 * 60;

/**
 * How long one clip's video link should live, from the clip's own measured
 * length. A length that is missing, zero or not a number falls back to the
 * shared default rather than guessing: an unmeasured clip is not a long one.
 */
function videoUrlSeconds(durationSeconds) {
  const seconds = Number(durationSeconds);
  if (!Number.isFinite(seconds) || seconds <= 0) return SIGNED_URL_SECONDS;
  const wanted = Math.ceil(seconds) + VIDEO_URL_MARGIN_SECONDS;
  return Math.min(VIDEO_URL_MAX_SECONDS, Math.max(SIGNED_URL_SECONDS, wanted));
}

/**
 * A short-lived signed GET for one stored object: the only signer in the app.
 * It is a local SigV4 computation over the cached client's credentials -- no
 * AWS call -- so signing every row of a list costs nothing but HMACs.
 *
 * Signed links are credentials. Never persist one, never log one.
 */
const signedUrl = (key, expiresIn = SIGNED_URL_SECONDS, bucket = null) => {
  if (bucket != null && !isApprovedBucket(bucket)) throw unapprovedBucket();
  return getSignedUrl(getS3(), new GetObjectCommand({ Bucket: bucket || requireAssetBucket(), Key: key }), { expiresIn });
};
const clipPrefix = (episodeId, clipId) => `episodes/${episodeId}/raw-clips/${clipId}`;

/** A bucket a caller asked for that this server may not sign for. */
function unapprovedBucket() {
  const err = new Error(UNAPPROVED_BUCKET_MESSAGE);
  err.status = 400;
  return err;
}

/**
 * The bucket named inside a stored asset URL, or null when the string is not
 * one this reader recognises.
 *
 * It recognises exactly what publicUrl writes, and nothing else: an https
 * URL whose host is `<bucket>.s3.amazonaws.com` or
 * `<bucket>.s3.<region>.amazonaws.com`, with no port, no userinfo, and no
 * query or fragment. Path-style URLs (`s3.<region>.amazonaws.com/<bucket>/`),
 * CloudFront hosts and anything else are not recognised -- not because they
 * could not be parsed, but because a stored value this reader does not
 * already write is a value nobody has checked.
 *
 * A stored URL carrying a query string is refused rather than read: the
 * footage contract stores unsigned URLs, so a signature in a row would mean
 * a credential had been persisted, and reading it as data would hide that.
 *
 * This answers what the host says. It does not say the bucket may be signed
 * for; bucketForStoredUrl does.
 */
const S3_VIRTUAL_HOST = /^([a-z0-9][a-z0-9.-]{1,61}[a-z0-9])\.s3(?:\.([a-z0-9-]{1,32}))?\.amazonaws\.com$/;

function bucketFromStoredUrl(stored) {
  if (typeof stored !== 'string' || stored === '') return null;
  let parsed;
  try { parsed = new URL(stored); } catch { return null; }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port) return null;
  if (parsed.search || parsed.hash) return null;
  const match = S3_VIRTUAL_HOST.exec(parsed.hostname);
  return match ? match[1] : null;
}

/**
 * The bucket to sign one stored object against, or null to sign nothing.
 *
 * - A recognised URL naming an approved bucket: that bucket, so a clip
 *   uploaded before the server's bucket changed is still found where it is.
 * - A recognised URL naming a bucket that is not approved: null. The row is
 *   not permission (assetBucket APPROVED_BUCKETS).
 * - A URL this reader does not recognise: null. Unknown shapes fail safe.
 * - No stored URL at all (null, undefined or ''): the configured bucket,
 *   which is where this module has always put and found an object whose row
 *   says nothing else. With no bucket configured that throws the same 503
 *   requireAssetBucket has always thrown.
 *
 * Nothing stored is altered: the URL is read, never rewritten, and the key is
 * the caller's own.
 */
function bucketForStoredUrl(stored) {
  if (stored == null || stored === '') return requireAssetBucket();
  const named = bucketFromStoredUrl(stored);
  if (named === null) return null;
  return isApprovedBucket(named) ? named : null;
}

/**
 * The object key a stored asset URL names, or null when the string is not one
 * this reader recognises.
 *
 * publicUrl writes the key into the path verbatim, so the path IS the key. The
 * URL parser percent-encodes some characters as it parses, so the path is
 * decoded back before it is returned; a malformed escape is refused rather
 * than guessed at. Only a URL bucketFromStoredUrl already recognises is read,
 * so the host has been checked before the path is.
 *
 * This answers what the URL says. It does not say the key is the row's own:
 * the caller compares it with the key it holds (rawClipsService.playable).
 */
function keyFromStoredUrl(stored) {
  if (bucketFromStoredUrl(stored) === null) return null;
  let parsed;
  try { parsed = new URL(stored); } catch { return null; }
  try { return decodeURIComponent(parsed.pathname.replace(/^\//, '')); } catch { return null; }
}

async function tmpPath(name) {
  await fsp.mkdir(TMP_DIR, { recursive: true });
  return path.join(TMP_DIR, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${name}`);
}

async function removeFile(file) {
  if (!file) return;
  try { await fsp.unlink(file); } catch (err) {
    if (err.code !== 'ENOENT') console.error('[rawClips] could not remove temp file', file, err.message);
  }
}

/** A plain message for a tool that could not run. */
function toolError(err, tool) {
  if (err && err.code === 'ENOENT') return new Error(`${tool} is not installed on the server`);
  return err;
}

/**
 * Runs a command; resolves { stdout (Buffer), stderr (string) }, rejects on a
 * non-zero exit with the tail of stderr. low: run at low CPU priority.
 * onLine: stdout is read line by line as it comes and passed to onLine
 * instead of being kept (ffmpeg's -progress output). onSpawn: given the
 * child process once it starts (so a job can be stopped).
 */
/**
 * Sample a finished cut-out's alpha and judge it. Bounded: a fixed number of
 * samples, each a single frame at a reduced width, a timeout on each and a
 * deadline over all of them. Nothing here throws into the job, and nothing
 * that went wrong is ever reported as a pass - a failed decode, an empty
 * sample or a deadline all come back 'unknown'.
 */
async function inspectCutoutAlpha(file, seconds, { runner = run, now = Date.now, shouldStop = null, onSpawn = null } = {}) {
  const times = clips.cutoutAlphaTimes(seconds);
  if (!times.length) return { verdict: 'unknown', reason: 'the cut-out has no readable length' };
  const until = now() + clips.ALPHA_TOTAL_TIMEOUT_MS;
  const frames = [];
  for (const at of times) {
    // Stop is the operator waiting: between samples is the first chance to
    // notice, and without this the wait for it grows by the whole deadline.
    if (shouldStop && shouldStop()) return { verdict: 'unknown', reason: 'the job was stopped' };
    const left = until - now();
    if (left <= 0) return { verdict: 'unknown', reason: 'the check ran out of time' };
    let out;
    try {
      out = await runner(FFMPEG, clips.cutoutAlphaArgs(file, at), {
        low: true,
        timeoutMs: Math.min(clips.ALPHA_SAMPLE_TIMEOUT_MS, left),
        maxStdoutBytes: clips.ALPHA_SAMPLE_MAX_BYTES,
        onSpawn,
      });
    } catch (err) {
      // ffmpeg's own words can carry the file path, so they are not repeated.
      console.error('[rawClips] a cut-out alpha sample could not be read:', err && err.name);
      return { verdict: 'unknown', reason: 'a sample could not be read' };
    }
    const stats = clips.alphaFrameStats(out && out.stdout);
    if (!stats) return { verdict: 'unknown', reason: 'a sample came back with no alpha' };
    frames.push(stats);
  }
  // The per-frame shares come back with the verdict (Phase A.1). They were
  // already computed and then dropped; carrying them changes no decision,
  // launches nothing and costs no decode. A single bad frame is invisible in
  // the maxSolid/maxClear the verdict reports, and that is what they are for.
  return { ...clips.cutoutAlphaVerdict(frames, { asked: times.length }), frames };
}

function run(cmd, args, { low = false, timeoutMs = 10 * 60 * 1000, onLine = null, onSpawn = null, maxStdoutBytes = 0 } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      reject(toolError(err, path.basename(cmd)));
      return;
    }
    if (onSpawn) onSpawn(child);
    if (low && child.pid) {
      try { os.setPriority(child.pid, 15); } catch (err) {
        console.error('[rawClips] could not lower ffmpeg priority:', err.message);
      }
    }
    const out = [];
    let outBytes = 0;
    let overran = false;
    let err = '';
    let partial = '';
    const emit = (line) => {
      try { onLine(line); } catch (e) {
        console.error(`[rawClips] could not read a line of ${path.basename(cmd)} output:`, e.message);
      }
    };
    child.stdout.on('data', (d) => {
      if (!onLine) {
        // Collected output is held in memory whole, so a caller that asks for
        // a cap gets the process stopped at the cap rather than after it.
        if (maxStdoutBytes) {
          outBytes += d.length;
          if (outBytes > maxStdoutBytes) {
            if (!overran) { overran = true; child.kill('SIGKILL'); }
            return;
          }
        }
        out.push(d);
        return;
      }
      const lines = (partial + d.toString()).split('\n');
      partial = lines.pop();
      lines.forEach(emit);
    });
    child.stderr.on('data', (d) => { err = (err + d.toString()).slice(-4000); });
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); reject(toolError(e, path.basename(cmd))); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (onLine && partial) emit(partial);
      // Checked before the exit code: the cap is why this one was killed, and
      // 'took too long' would be the wrong reason to report.
      if (overran) {
        reject(new Error(`${path.basename(cmd)} failed: wrote more than the ${maxStdoutBytes} bytes asked for and was stopped`));
        return;
      }
      if (code === 0) resolve({ stdout: Buffer.concat(out), stderr: err });
      else {
        const why = signal === 'SIGKILL' ? 'took too long and was stopped' : (err.trim().split('\n').slice(-3).join(' ') || `exit ${code}`);
        reject(new Error(`${path.basename(cmd)} failed: ${why}`));
      }
    });
  });
}

async function uploadFile(localPath, key, contentType) {
  const { size } = await fsp.stat(localPath);
  // Closed whatever S3 does: a send that fails before reading the file would
  // otherwise keep it open, and an unread stream whose file is then removed
  // would throw with nothing listening (2026-10-27).
  const body = fs.createReadStream(localPath);
  body.on('error', (err) => console.error('[rawClips] could not read the file being uploaded', localPath, err.message));
  try {
    await getS3().send(new PutObjectCommand({
      Bucket: requireAssetBucket(), Key: key, Body: body, ContentLength: size, ContentType: contentType,
    }));
  } finally {
    body.destroy();
  }
  return publicUrl(key);
}

/**
 * Deletes one stored object by its exact key (A1.3-0, C1: a refused upload's
 * own files). Never a prefix, never a listing. Deleting a key that is not
 * there succeeds (S3 answers 204), so a repeat is harmless.
 */
async function deleteStoredObject(key) {
  if (!key || typeof key !== 'string' || key.endsWith('/')) throw new Error('deleteStoredObject needs one exact key');
  await getS3().send(new DeleteObjectCommand({ Bucket: requireAssetBucket(), Key: key }));
}

const headObject = (key) => getS3().send(new HeadObjectCommand({ Bucket: requireAssetBucket(), Key: key }));
const getObject = (key, range) => getS3().send(new GetObjectCommand({ Bucket: requireAssetBucket(), Key: key, Range: range }));

/**
 * A stored file (an original) opened for ffmpeg through rawClipSource: a
 * link on this machine, read in signed parts, no copy on disk. Resolves
 * { url, size, close, stats }; close() when done. (Voice plan V2 reads a
 * clip's sound this way.)
 */
const openStoredFile = (key) => openSource({ key, headObject, getObject });

async function downloadFile(key, localPath) {
  const res = await getS3().send(new GetObjectCommand({ Bucket: requireAssetBucket(), Key: key }));
  await pipeline(res.Body, fs.createWriteStream(localPath));
}

/**
 * Reads an uploaded file: { duration_seconds, width, height, thumbPath }.
 * Throws RawClipError(400) when the file has no video stream. When ffprobe
 * or ffmpeg is missing the clip is still kept: the numbers come back null.
 */
async function inspect(localPath) {
  let probe = { duration_seconds: null, width: null, height: null, hasVideo: true };
  try {
    const { stdout } = await run(FFPROBE, clips.probeArgs(localPath), { timeoutMs: 60 * 1000 });
    probe = clips.readProbe(stdout.toString());
  } catch (err) {
    if (/not installed/.test(err.message)) {
      console.error('[rawClips] ffprobe missing; keeping the clip without its length:', err.message);
      return { duration_seconds: null, width: null, height: null, thumbPath: null };
    }
    // Logged before the 400 (Teleprompter audit 9): why ffprobe refused it.
    console.error('[rawClips] ffprobe could not read the upload:', err.message);
    throw new clips.RawClipError(400, 'That file is not a video we can read');
  }
  if (!probe.hasVideo) throw new clips.RawClipError(400, 'That file has no video in it');
  let thumbPath = await tmpPath('thumb.jpg');
  const at = probe.duration_seconds ? Math.min(1, probe.duration_seconds / 3) : 0;
  try {
    await run(FFMPEG, clips.thumbnailArgs(localPath, thumbPath, at), { timeoutMs: 60 * 1000 });
  } catch (err) {
    console.error('[rawClips] thumbnail failed:', err.message);
    await removeFile(thumbPath);
    thumbPath = null;
  }
  return { duration_seconds: probe.duration_seconds, width: probe.width, height: probe.height, thumbPath };
}

// ── The green-removal queue: one job at a time, in this process ─────────────

const queue = [];
const active = new Set();
let running = false;
// The job being worked on now: { clipId, controls: { cancelled, child } }.
let current = null;
// When this process started. A clip still queued or processing from before
// then belongs to a process that is gone (one API process, ecosystem.config.js):
// listClips marks it failed at once, so Retry shows (Evoni, 2026-10-31).
const startedAt = new Date();
// Retries for storing a finished cut-out (a failure after hours of work
// would throw it away). An object, so tests can shorten the waits.
const storeRetry = { delaysMs: [2000, 10000] };
// The pace check (clips.keyPaceVerdict): how often it runs, and the clock it
// reads. An object, so tests can check at once and move the clock.
const paceCheck = { everyMs: 30 * 1000, now: () => Date.now() };

/** Clip ids queued or running here (listClips leaves these alone). */
const activeIds = () => [...active];

/**
 * Stops a clip's green removal: a queued one leaves the queue, a running one
 * has its ffmpeg stopped (the job then fails with CANCELLED_MESSAGE).
 * Resolves 'queued', 'running', or null when the clip has no job here.
 */
function cancelKey(clipId) {
  const i = queue.findIndex((j) => j.clipId === clipId);
  if (i >= 0) {
    const [job] = queue.splice(i, 1);
    active.delete(clipId);
    if (job.localPath) {
      inUse.delete(job.localPath);
      removeFile(job.localPath).catch((err) => console.error('[rawClips] could not remove a stopped job\'s file:', err.message));
    }
    return 'queued';
  }
  if (current && current.clipId === clipId) {
    current.controls.cancelled = true;
    if (current.controls.child) current.controls.child.kill('SIGTERM');
    return 'running';
  }
  return null;
}

// The running green removal's progress, in memory only: { startedAt,
// doneSeconds, totalSeconds } by clip id while ffmpeg runs (Evoni,
// 2026-10-30). Gone when the job ends or the process restarts; the Files page
// then falls back to the time since key_started_at.
const progress = new Map();

/** { clipId: { percent, elapsed_seconds, eta_seconds } } for the jobs running now. */
function keyProgress(now = Date.now()) {
  const out = {};
  for (const [clipId, p] of progress) out[clipId] = clips.progressView(p, now);
  return out;
}

/** { seconds, fps } of a file or link by ffprobe; each null (logged) when it can't be read. */
async function probeOf(input) {
  try {
    const { stdout } = await run(FFPROBE, clips.probeArgs(input), { timeoutMs: 60 * 1000 });
    const text = stdout.toString();
    return { seconds: clips.readProbe(text).duration_seconds, fps: clips.readFrameRate(text) };
  } catch (err) {
    console.error('[rawClips] length not read:', err.message);
    return { seconds: null, fps: null };
  }
}

/** A file's or link's length in seconds by ffprobe, or null (logged) when it can't be read. */
const secondsOf = async (input) => (await probeOf(input)).seconds;

/**
 * { ok, needs, free } for green removal of a clip durationSeconds long: ok
 * when the temp disk has room for the cut-out and the margin. free is null
 * (and ok true, logged) when the disk can't be read.
 */
async function roomToKey(durationSeconds, { dir = TMP_DIR } = {}) {
  const needs = clips.keyRoomNeeded(durationSeconds);
  const free = await freeBytes(dir);
  if (free == null) {
    console.warn('[rawClips] free disk space unknown; green removal goes ahead without the check');
    return { ok: true, needs, free };
  }
  return { ok: free >= needs, needs, free };
}

/**
 * Queues green removal for a clip. localPath: the original on disk, if the
 * upload still has it (the job removes it when done); otherwise the job
 * reads the original from S3. durationSeconds sizes the disk check;
 * hadCutout (an earlier cut-out exists) words the message if it fails.
 */
function enqueueKey(sequelize, { clipId, episodeId, s3KeyRaw, strength = 'medium', localPath = null, durationSeconds = null, hadCutout = false }) {
  if (active.has(clipId)) return false;
  active.add(clipId);
  if (localPath) inUse.add(localPath);
  queue.push({ sequelize, clipId, episodeId, s3KeyRaw, strength, localPath, durationSeconds, hadCutout, controls: { cancelled: false, child: null }, report: {} });
  setImmediate(drain);
  return true;
}

async function drain() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const job = queue.shift();
      current = job;
      try {
        await keyClip(job);
      } catch (err) {
        const stopped = job.controls.cancelled;
        console.error(`[rawClips] green removal ${stopped ? 'stopped' : 'failed'} for ${job.clipId}:`, err.code || err.name || '', err.message);
        // What the run managed to learn before it failed. Built defensively:
        // a diagnostics problem must not stop the failure itself being
        // recorded, which is what the card shows.
        let diagnostics = null;
        try {
          diagnostics = finishReport(job.report || {}, {
            termination: diag.terminationReason(err, { cancelled: stopped }),
            detail: err && err.message,
            now: paceCheck.now(),
          });
        } catch (e) {
          console.error('[rawClips] processing diagnostics could not be built:', e.message);
        }
        try {
          const error = stopped ? clips.CANCELLED_MESSAGE : friendlyKeyError(err, { hadCutout: job.hadCutout });
          await clips.setKeyState(job.sequelize, job.clipId, 'failed', { error, diagnostics, attemptStartedAt: job.report?.attemptStartedAt ?? null });
        } catch (dbErr) {
          console.error('[rawClips] could not record the failure:', dbErr.message);
        }
      } finally {
        current = null;
        active.delete(job.clipId);
        if (job.localPath) inUse.delete(job.localPath);
        await removeFile(job.localPath);
      }
    }
  } finally {
    running = false;
  }
}

/**
 * Records what the 16x16 sample said, from the buffer the job already has.
 * Report only (Phase A): the colour passed in is the one pickKeyColor
 * already chose and nothing here can change it.
 *
 * The unguarded pickKeyColor call asks the existing function for the raw
 * average - the same code path, with no similarity - so the record can say
 * which of three things happened: the sample was accepted, the sample was
 * refused as too close to neutral, or the border was not green enough to
 * sample at all. The eligible count is recomputed here rather than inferred
 * from the colour, because a sampled average could in principle equal the
 * fallback.
 */
function recordSample(report, rgb, selected, strength) {
  const similarity = clips.similarityFor(strength);
  const size = 16;
  const sampled = clips.pickKeyColor(rgb, size);
  const ring = diag.borderRing(size);
  let eligible = 0;
  if (rgb && rgb.length >= size * size * 3) {
    for (const [y, x] of ring) {
      const i = (y * size + x) * 3;
      if (diag.isGreenSample(rgb[i], rgb[i + 1], rgb[i + 2])) eligible += 1;
    }
  }
  const enoughGreen = eligible >= (size * 4 - 4) / 4;
  report.selectedKeyColor = selected;
  report.sampledKeyColor = enoughGreen ? sampled : null;
  report.sampleAccepted = enoughGreen && selected === sampled;
  report.fallbackUsed = !report.sampleAccepted;
  if (report.sampleAccepted) report.fallbackReason = null;
  else if (!enoughGreen) report.fallbackReason = 'not_enough_green_in_border';
  else report.fallbackReason = 'sampled_colour_too_close_to_neutral';
  // The coverage of whichever colour will actually be used - the accepted
  // sample or the fallback. The fallback is the case this exists for: it is
  // chosen without any reference to the backdrop it is about to key.
  report.coverage = diag.backgroundCoverage({
    rgb, size, keyColor: selected, similarity, blend: clips.KEY_BLEND,
  });
}

/**
 * Turns the running report into the record stored on the clip. Pure apart
 * from reading the clock, and every caller wraps it in its own try/catch.
 */
function finishReport(report, { termination, detail = null, now = Date.now() } = {}) {
  const startedMs = report.startedAtIso ? Date.parse(report.startedAtIso) : null;
  const elapsedSeconds = startedMs ? (now - startedMs) / 1000 : null;
  const startupSeconds = (startedMs && report.firstProgressAt)
    ? (report.firstProgressAt - startedMs) / 1000 : null;
  // Only the span ffmpeg was actually reporting progress over. Elapsed time
  // includes startup, the alpha check and the upload, so it is not throughput.
  const activeSeconds = (report.firstProgressAt && report.lastProgressAt && report.lastProgressAt > report.firstProgressAt)
    ? (report.lastProgressAt - report.firstProgressAt) / 1000 : null;
  return diag.buildKeyDiagnostics({
    attemptId: report.attemptId ?? null,
    pipelineVersion: PIPELINE_VERSION,
    strength: report.strength ?? null,
    selectedKeyColor: report.selectedKeyColor ?? null,
    sampledKeyColor: report.sampledKeyColor ?? null,
    sampleAccepted: report.sampleAccepted ?? null,
    fallbackUsed: report.fallbackUsed ?? null,
    fallbackReason: report.fallbackReason ?? null,
    similarity: report.similarity ?? null,
    blend: report.blend ?? null,
    sourceWidth: report.sourceWidth ?? null,
    sourceHeight: report.sourceHeight ?? null,
    outputWidth: (diag.processingDimensions(report.sourceWidth, report.sourceHeight) || [])[0] ?? null,
    outputHeight: (diag.processingDimensions(report.sourceWidth, report.sourceHeight) || [])[1] ?? null,
    sourceFps: report.sourceFps ?? null,
    outputFps: report.outputFps ?? null,
    recipe: report.recipe ?? null,
    startedAt: report.startedAtIso ?? null,
    finishedAt: new Date(now).toISOString(),
    startupSeconds,
    elapsedSeconds,
    activeSeconds,
    processedVideoSeconds: progressDone(report),
    coverage: report.coverage ?? null,
    alpha: report.alpha ?? { state: diag.ALPHA_STATE.NOT_REACHED, reason: 'no cut-out was made' },
    termination,
    pace: report.pace ?? null,
    detail,
  }, report.previous || null);
}

/** The video seconds the run got through, as the last progress line said. */
function progressDone(report) {
  return Number.isFinite(Number(report.doneSeconds)) ? Number(report.doneSeconds) : null;
}

/** Stops a job between its steps once it has been cancelled. */
function stopIfCancelled(controls) {
  if (controls.cancelled) throw new Error('green removal stopped by request');
}

/**
 * Stores the finished cut-out, trying again after storeRetry.delaysMs when
 * storage fails. A last failure is marked stage 'store' (its own message).
 */
async function storeCutout(output, cutoutKey, controls) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      return await uploadFile(output, cutoutKey, 'video/webm');
    } catch (err) {
      const wait = storeRetry.delaysMs[attempt];
      if (wait == null || controls.cancelled) {
        err.stage = 'store';
        throw err;
      }
      console.error(`[rawClips] storing the cut-out failed (attempt ${attempt + 1}); trying again in ${wait / 1000} s:`, err.message);
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

async function keyClip({ sequelize, clipId, episodeId, s3KeyRaw, strength, localPath, durationSeconds, hadCutout, source: open = openSource, controls = { cancelled: false, child: null }, report = {} }) {
  // Phase A diagnostics. `report` is the caller's object, filled in place as
  // the run goes, so drain() can store what was learned even when keyClip
  // throws. Nothing here changes a single ffmpeg argument or any decision
  // the run makes: it only records what the run already did.
  const attemptStartedAt = paceCheck.now();
  report.attemptId = `${attemptStartedAt.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  report.startedAtIso = new Date(attemptStartedAt).toISOString();
  report.strength = strength;
  report.similarity = clips.similarityFor(strength);
  report.blend = clips.KEY_BLEND;
  report.sourceWidth = null;
  report.sourceHeight = null;
  const processingRow = await clips.setKeyState(sequelize, clipId, 'processing');
  // Whatever the column already held, so a retry keeps a bounded tail of
  // earlier attempts instead of losing them (see buildKeyDiagnostics).
  report.previous = processingRow && typeof processingRow.key_diagnostics === 'object'
    ? processingRow.key_diagnostics : null;
  // The stored dimensions, from the row that write already returned: no extra
  // probe. These are the CODED dimensions ffprobe reported at upload. The
  // DISPLAY dimensions and the rotation need the container's display matrix,
  // which nothing in this job reads, so both stay null - a clip stored as
  // 3840x2160 may well decode portrait, and guessing which would be worse
  // than recording that it is unknown.
  // The value this attempt claimed the clip with. setKeyDiagnostics writes
  // only while the row still carries it, so a slow write from this attempt
  // cannot land on top of a newer one's record.
  report.attemptStartedAt = processingRow ? (processingRow.key_started_at ?? null) : null;
  report.sourceWidth = processingRow ? (processingRow.width ?? null) : null;
  report.sourceHeight = processingRow ? (processingRow.height ?? null) : null;
  // Before anything is written: is there room for the cut-out?
  const room = await roomToKey(durationSeconds);
  if (!room.ok) {
    console.error(`[rawClips] green removal not started for ${clipId}: ${Math.round(room.free / 1048576)} MB free, about ${Math.round(room.needs / 1048576)} MB needed`);
    throw new KeyNoRoomError(room.needs, room.free, hadCutout);
  }
  let input = localPath;
  let source = null;
  const output = await tmpPath('cutout.webm');
  inUse.add(output);
  try {
    if (!input) {
      source = await open({ key: s3KeyRaw, headObject, getObject });
      input = source.url;
    }
    // The original's length, to check the cut-out against (the stored one if
    // ffprobe can't say), and its frame rate (a 60 fps clip is keyed at 30).
    const original = await probeOf(input);
    const expected = original.seconds ?? (Number(durationSeconds) > 0 ? Number(durationSeconds) : null);
    report.sourceFps = original.fps ?? null;
    report.outputFps = Number(original.fps) > clips.KEY_MAX_FPS + 0.5 ? clips.KEY_MAX_FPS : (original.fps ?? null);
    let color = clips.DEFAULT_KEY_COLOR;
    try {
      const { stdout } = await run(FFMPEG, clips.sampleFrameArgs(input, 1), { timeoutMs: 60 * 1000 });
      // The strength goes in too, so a sample too close to neutral to key
      // safely AT THIS similarity is refused in favour of chroma-key green
      // (Stage 2A, 2026-12-13).
      color = clips.pickKeyColor(stdout, { similarity: clips.similarityFor(strength) });
      // Report only, from the SAME buffer: no second sample, no extra ffmpeg
      // call, and pickKeyColor above is untouched. The unguarded call just
      // below asks the existing function the question it already answers -
      // what the average was - so the record can say whether the guard
      // refused it, which is the case the coverage check exists for.
      try {
        recordSample(report, stdout, color, strength);
      } catch (e) {
        console.error('[rawClips] processing diagnostics could not read the sample:', e.message);
      }
    } catch (err) {
      if (/not installed/.test(err.message)) throw err;
      console.error('[rawClips] could not sample the green; using chroma-key green:', err.message);
    }
    stopIfCancelled(controls);
    const p = { startedAt: paceCheck.now(), doneSeconds: null, totalSeconds: expected };
    progress.set(clipId, p);
    report.totalSeconds = expected;
    // Startup is the span before ffmpeg reports any progress at all: process
    // spawn, opening the input, the first seek, decoder init. It is charged
    // to elapsed time but produces no video, so it is recorded separately -
    // elapsed time is not throughput.
    report.firstProgressAt = null;
    report.lastProgressAt = null;
    // A run on pace to pass the time limit is stopped early (Evoni,
    // 2026-11-02), checked at most every paceCheck.everyMs: as ffmpeg
    // reports, and on a timer in case it reports nothing at all.
    let tooSlow = null;
    let lastCheck = p.startedAt;
    const checkPace = () => {
      const now = paceCheck.now();
      if (tooSlow || now - lastCheck < paceCheck.everyMs) return;
      lastCheck = now;
      const verdict = clips.keyPaceVerdict(clips.progressView(p, now), JOB_TIMEOUT_MS, p.totalSeconds);
      if (!verdict.stop) return;
      tooSlow = verdict;
      console.error(`[rawClips] green removal for ${clipId} stopped early: ${Math.round((now - p.startedAt) / 1000)} s in, ${p.doneSeconds ?? 'no'} of ${p.totalSeconds} s done, projected ${verdict.projectedSeconds ?? 'unknown'} s`);
      if (controls.child) controls.child.kill('SIGTERM');
    };
    const paceTimer = setInterval(checkPace, paceCheck.everyMs || 1000);
    if (typeof paceTimer.unref === 'function') paceTimer.unref();
    try {
      const keyArgs = ['-progress', 'pipe:1', '-nostats', ...clips.chromakeyArgs(input, output, { color, strength, sourceFps: original.fps })];
      // Exactly the arguments this run passed, with the input and output
      // dropped by value. Recorded, not inferred.
      try { report.recipe = diag.recipeOf(keyArgs, { input, output }); } catch (e) {
        console.error('[rawClips] processing diagnostics could not read the recipe:', e.message);
      }
      await run(FFMPEG, keyArgs, {
        low: true,
        timeoutMs: JOB_TIMEOUT_MS,
        onLine: (line) => {
          const s = clips.progressSeconds(line);
          if (s != null) {
            p.doneSeconds = s;
            report.doneSeconds = s;
            const at = paceCheck.now();
            if (report.firstProgressAt == null && s > 0) report.firstProgressAt = at;
            if (s > 0) report.lastProgressAt = at;
          }
          checkPace();
        },
        onSpawn: (child) => {
          controls.child = child;
          if (controls.cancelled || tooSlow) child.kill('SIGTERM');
        },
      });
    } catch (err) {
      // ffmpeg stopped by the pace check fails; that failure is the pace's.
      if (!tooSlow) throw err;
    } finally {
      clearInterval(paceTimer);
    }
    controls.child = null;
    stopIfCancelled(controls);
    // Never stored, even if ffmpeg finished as it was being stopped.
    if (tooSlow) {
      report.pace = diag.paceProjection({
        projectedSeconds: tooSlow.projectedSeconds,
        elapsedSeconds: (paceCheck.now() - p.startedAt) / 1000,
        doneSeconds: p.doneSeconds,
        totalSeconds: p.totalSeconds,
        limitMs: JOB_TIMEOUT_MS,
        share: clips.KEY_PACE_SHARE,
      });
      throw new clips.KeyTooSlowError(tooSlow.projectedSeconds);
    }
    // ffmpeg can end "successfully" with only part of the clip when its read
    // of the original breaks for good (it did in testing, with a link that
    // had expired): such a cut-out is never stored.
    if (source && source.stats.failures > 0) throw new clips.CutoutIncompleteError('the original could not be read to the end');
    const got = await secondsOf(output);
    if (!clips.cutoutComplete(got, expected)) {
      throw new clips.CutoutIncompleteError(`the cut-out is ${got ?? 'of unknown length'} s, the original ${expected} s`);
    }
    // Report only: the verdict is logged and nothing acts on it. No clip id,
    // key, path or link goes into the line (Evoni, 2026-12-12).
    // Phase A.1: the reading is kept as well as logged. Whether it RUNS, and
    // what it decides, are untouched - this only stops the answer being
    // thrown away. A gate that is off is recorded as off, never as a pass.
    report.alpha = { state: diag.ALPHA_STATE.DISABLED, reason: 'the finished cut-out check is switched off' };
    if (ALPHA_CHECK === 'report' && !controls.cancelled) {
      try {
        const look = await inspectCutoutAlpha(output, got, {
          shouldStop: () => controls.cancelled,
          // Registered the same way the keying ffmpeg is, so cancelKey can
          // stop the sampler WHILE it runs. Checking between samples alone
          // would leave a Stop waiting out the sample in hand.
          onSpawn: (child) => {
            controls.child = child;
            if (controls.cancelled) child.kill('SIGTERM');
          },
        });
        console.log(`[rawClips] cut-out alpha check (report only, nothing acted on): ${look.verdict} - ${look.reason}`);
        report.alpha = {
          state: diag.ALPHA_STATE.ATTEMPTED,
          result: look,
          requested: clips.cutoutAlphaTimes(got).length,
          geometry: [clips.ALPHA_SAMPLE_WIDTH, clips.ALPHA_SAMPLE_HEIGHT],
          thresholds: {
            minClearShare: clips.ALPHA_MIN_CLEAR_SHARE,
            minSolidShare: clips.ALPHA_MIN_SOLID_SHARE,
            minPassingFrames: clips.ALPHA_MIN_PASSING_FRAMES,
            reviewSolidShare: clips.ALPHA_REVIEW_SOLID_SHARE,
            solidAtLeast: clips.ALPHA_SOLID_AT_LEAST,
            clearAtMost: clips.ALPHA_CLEAR_AT_MOST,
          },
        };
      } catch (err) {
        console.error('[rawClips] the cut-out alpha check could not run:', err && err.name);
        // The job is unaffected; the record says the check itself failed,
        // which is not the same as the cut-out failing.
        report.alpha = { state: diag.ALPHA_STATE.ERROR, reason: 'the check could not run' };
      } finally {
        controls.child = null;
      }
      // The check is the only thing between stopIfCancelled above and
      // storeCutout below, so it closes the window it opened: a job stopped
      // while it ran is never stored, whatever the verdict said or failed to.
      stopIfCancelled(controls);
    }
    // A new file for this run; the clip moves to it only once it is stored.
    const cutoutKey = clips.cutoutKeyFor(clipPrefix(episodeId, clipId));
    const cutoutUrl = await storeCutout(output, cutoutKey, controls);
    // Built here, written with the state. A diagnostics problem cannot fail
    // this: buildKeyDiagnostics is pure, and setKeyState writes the column in
    // its own statement that swallows its own errors.
    let diagnostics = null;
    try {
      diagnostics = finishReport(report, { termination: diag.TERMINATION.COMPLETED, now: paceCheck.now() });
    } catch (e) {
      console.error('[rawClips] processing diagnostics could not be built:', e.message);
    }
    await clips.setKeyState(sequelize, clipId, 'done', { cutoutKey, cutoutUrl, diagnostics, attemptStartedAt: report.attemptStartedAt ?? null });
    if (source) console.log(`[rawClips] green removed for ${clipId}, original read from storage:`, JSON.stringify(source.stats));
  } finally {
    progress.delete(clipId);
    inUse.delete(output);
    if (source) await source.close();
    await removeFile(output);
  }
}

// ── The temp folder: old leftovers go (on start, then hourly) ───────────────

/**
 * Removes files in the temp folder older than maxAgeMs (by last change),
 * leaving alone any a job still uses. Resolves the names removed; logs them.
 * A folder that is not there yet is nothing to do.
 */
async function sweepTmp({ dir = TMP_DIR, maxAgeMs = TMP_MAX_AGE_MS, now = Date.now(), busy = inUse } = {}) {
  let names;
  try {
    names = await fsp.readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    console.error('[rawClips] temp folder not read for clean-up:', err.message);
    return [];
  }
  const removed = [];
  for (const name of names) {
    const file = path.join(dir, name);
    if (busy.has(file)) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      const st = await fsp.stat(file);
      if (!st.isFile() || now - st.mtimeMs < maxAgeMs) continue;
      // eslint-disable-next-line no-await-in-loop
      await fsp.unlink(file);
      removed.push({ name, bytes: st.size });
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('[rawClips] temp file not cleaned up:', file, err.message);
    }
  }
  if (removed.length) {
    const mb = Math.round(removed.reduce((n, r) => n + r.bytes, 0) / (1024 * 1024));
    console.log(`[rawClips] temp clean-up removed ${removed.length} file(s), ${mb} MB:`, removed.map((r) => r.name).join(', '));
  }
  return removed.map((r) => r.name);
}

let sweeper = null;
/** Sweeps now and then hourly (once per process). The timer never keeps the process up. */
function startTmpSweeper() {
  if (sweeper) return sweeper;
  const sweep = () => sweepTmp().catch((err) => console.error('[rawClips] temp clean-up failed:', err.message));
  sweep();
  sweeper = setInterval(sweep, SWEEP_EVERY_MS);
  if (typeof sweeper.unref === 'function') sweeper.unref();
  return sweeper;
}

/** Free bytes on the disk that holds dir (made if missing), or null when it can't be read. */
async function freeBytes(dir = TMP_DIR) {
  try {
    await fsp.mkdir(dir, { recursive: true });
    if (typeof fsp.statfs !== 'function') return null;
    const st = await fsp.statfs(dir);
    return Number(st.bavail) * Number(st.bsize);
  } catch (err) {
    console.error('[rawClips] free disk space not read:', err.message);
    return null;
  }
}

module.exports = {
  BUCKET, TMP_DIR, TMP_MAX_AGE_MS, FFMPEG, FFPROBE, publicUrl, signedUrl, SIGNED_URL_SECONDS, clipPrefix, tmpPath, removeFile, getS3, openStoredFile,
  bucketFromStoredUrl, bucketForStoredUrl, keyFromStoredUrl,
  VIDEO_URL_MAX_SECONDS, VIDEO_URL_MARGIN_SECONDS, videoUrlSeconds,
  run, inspectCutoutAlpha, uploadFile, downloadFile, deleteStoredObject, inspect, enqueueKey, cancelKey, activeIds, keyProgress, startedAt, storeRetry, paceCheck, roomToKey, keyClip,
  sweepTmp, startTmpSweeper, freeBytes,
};
