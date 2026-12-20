'use strict';

/**
 * Readiness classifiers for the existing `health` check (Diagnostics C, D, E).
 *
 * This file adds NO new check name: on-box.sh calls it from check_health, so
 * the workflow's option list, runner.sh's two case statements, on-box.sh's
 * case statement and the SSM document's allowedValues are all unchanged, and
 * no application deployment, SSM document update or IAM change is involved.
 *
 * WHY A SCHEMA, NOT JUST CARE: a diagnostic that touches a process environment
 * has leaked a secret here before (docs/audit/
 * F-Deploy-1_Incident_pm2jlist_SecretExposure_2026-06-30.md). So every line
 * this file emits is built by line(), which looks the label up in LABELS and
 * checks the value against that label's matcher. A label that is not in
 * LABELS, or a value that does not match, is replaced by a withheld notice.
 * An environment VALUE can therefore never reach the report even if a future
 * edit tries to print one: there is no code path from a value to output.
 *
 * WHAT IS DELIBERATELY NOT DONE HERE:
 *   - no executable is run because an environment variable names it;
 *   - no temporary directory is created;
 *   - nothing is deleted, pruned, swept or resized;
 *   - no worker is started, registered or reconfigured;
 *   - no queue is enumerated, replayed or cleared;
 *   - no path, filename, address or environment value is printed.
 *
 * UNKNOWN IS NOT ABSENT. Every observation that could not be taken -
 * unreadable, malformed, interrupted, timed out, or refused by permissions -
 * reports as "unknown" or "not established". A definite "absent", "not found"
 * or "0" comes only from a definite answer (ENOENT, or an empty list that was
 * really read). pathKind() is where that distinction is enforced.
 */

const PROC = '/proc';

// Directories we are willing to RUN a --version probe from. A prefix match is
// necessary but NOT sufficient: trustExecutable() canonicalises the path and
// checks ownership and writability of every component above it as well.
const TRUSTED_BIN_PREFIXES = Object.freeze(['/usr/bin/', '/usr/local/bin/', '/bin/', '/snap/bin/']);

/**
 * Storage thresholds the application already applies. These are DECLARED here
 * rather than required from the app tree, because requiring app modules on the
 * box would load Sequelize and an S3 client for a read-only check. The values
 * are asserted against their source files by the offline tests, so drift is
 * caught there and not in production.
 *
 *   uploadMarginBytes  src/routes/rawClipRoutes.js  DISK_MARGIN
 *   keyMinBytes        src/services/rawClipsService.js  KEY_MIN_BYTES
 *   keyMarginBytes     src/services/rawClipsService.js  KEY_MARGIN_BYTES
 *   keyMbPerSecond     src/services/rawClipsService.js  KEY_MB_PER_SECOND
 *   keyUnknownSeconds  src/services/rawClipsService.js  KEY_UNKNOWN_SECONDS
 *   backupKeep         scripts/deploy/workflow-deploy.sh  BACKUP_KEEP
 *
 * BOTH disk thresholds apply to the CLIP TEMPORARY filesystem, not the
 * application filesystem: rawClipRoutes.roomForUpload and rawClipMedia
 * .roomToKey each call freeBytes(media.TMP_DIR). Weighing them against the
 * application filesystem would answer a question nobody asks.
 */
const MB = 1024 * 1024;
const THRESHOLDS = Object.freeze({
  uploadMarginBytes: 200 * MB,
  keyMinBytes: 200 * MB,
  keyMarginBytes: 500 * MB,
  keyMbPerSecond: 1.2,
  keyUnknownSeconds: 600,
  backupKeep: 3,
});

/** What the application needs on disk to key a clip of this length. */
function keyRoomNeeded(durationSeconds = THRESHOLDS.keyUnknownSeconds) {
  const seconds = Number(durationSeconds) > 0 ? Number(durationSeconds) : THRESHOLDS.keyUnknownSeconds;
  return Math.max(THRESHOLDS.keyMinBytes, Math.ceil(seconds * THRESHOLDS.keyMbPerSecond * MB))
    + THRESHOLDS.keyMarginBytes;
}

// ---------------------------------------------------------------------------
// The output schema. Nothing reaches the report except through line().
// ---------------------------------------------------------------------------

const YES_NO_UNKNOWN = /^(yes|no|unknown)$/;
const PRESENCE = /^(absent|empty|set|unknown)$/;
const DIR_PRESENCE = /^(present|absent|unknown)$/;
// A count, or unknown: an observation that could not be taken is never 0.
const COUNT = /^(0|[1-9][0-9]{0,8}|unknown)$/;
// A size, or unknown, or a definite "the directory is not there at all".
const SIZE = /^([0-9]{1,9} MB|unknown|not present)$/;
const NOT_ESTABLISHED = /^not established( \([A-Za-z0-9 ,'-]{1,80}\))?$/;

const RESOLUTION = new RegExp(`^(${[
  'trusted executable',
  'executable outside a trusted directory',
  'configured, executable',
  'configured, not executable',
  'configured, missing',
  'not found',
  'windows default on this platform, cannot resolve',
  'project-local executable',
  'system fallback',
  'unknown',
].join('|')})$`);

const TRUST = new RegExp(`^(${[
  'trusted',
  'untrusted, outside a trusted directory',
  'untrusted, a path component is writable or not root-owned',
  'not applicable, nothing resolved',
  'unknown',
].join('|')})$`);

const PROCESS_STATE = new RegExp(`^(${[
  'online', 'stopped', 'errored', 'launching', 'stopping', 'one-launch-status',
  'not in the inspected list', 'unknown',
].join('|')})$`);

const GATE = /^(on|not on|absent|empty|unknown)$/;
const FILE_META = /^(present, mode [0-7]{3,4}|present, mode unknown|absent|unreadable|unknown)$/;
// The version line's shape is pinned by provenance (see sanitizeVersion): the
// program's own name, the word "version", then one VERSION-SHAPED token - an
// optional single letter and then a digit, as every real ffmpeg build prints
// (6.1.1-3ubuntu5, n4.4.2, 4.2.7). A token that is merely inside the character
// class, such as an API key, does not pass, so the schema itself refuses one
// even if a hostile value reaches a renderer with its provenance intact.
const VERSION = /^([a-z]{1,12} version [A-Za-z]?[0-9][A-Za-z0-9._+-]{0,18}|unknown)$/;
const SCOPE = /^(diagnostic shell|API process startup environment|worker process startup environment|declared configuration)$/;
const MARGIN = /^(met|not met|unknown)$/;
// A capacity verdict may also decline to answer, which "met" must never stand
// in for.
const VERDICT = /^(met|not met|unknown|not established( \([A-Za-z0-9 ,'-]{1,80}\))?)$/;
const FREE_TEXT_CLOSED = new RegExp(`^(${[
  'TCP reachable', 'TCP not reachable', 'not attempted', 'unknown',
].join('|')})$`);

/**
 * label -> matcher for its value. A label absent from here cannot be printed.
 * Keeping the vocabulary closed is the point: adding a line means adding a
 * label and a matcher, which the tests then exercise.
 */
const LABELS = Object.freeze({
  // --- C: media executables
  'ffmpeg on PATH (diagnostic shell)': YES_NO_UNKNOWN,
  'ffprobe on PATH (diagnostic shell)': YES_NO_UNKNOWN,
  'ffmpeg probe trust': TRUST,
  'ffprobe probe trust': TRUST,
  'ffmpeg version': VERSION,
  'ffprobe version': VERSION,
  'version probe scope': SCOPE,
  'FFMPEG_PATH (API process startup environment)': PRESENCE,
  'FFPROBE_PATH (API process startup environment)': PRESENCE,
  'FFMPEG_PATH (worker process startup environment)': PRESENCE,
  'FFPROBE_PATH (worker process startup environment)': PRESENCE,
  'FFMPEG_PATH (diagnostic shell)': PRESENCE,
  'FFPROBE_PATH (diagnostic shell)': PRESENCE,
  'FFMPEG_PATH (declared in ecosystem.config.js)': PRESENCE,
  'worker process environment': NOT_ESTABLISHED,
  'rawClipMedia resolution': RESOLUTION,
  'rawClipMultipart resolution': RESOLUTION,
  'postProcessingService resolution': RESOLUTION,
  'episodeEditService resolution': RESOLUTION,
  'ffmpegService resolution': RESOLUTION,
  'VideoProcessingService resolution': RESOLUTION,

  // --- D: worker readiness
  'episode-api-prod-hotfix': PROCESS_STATE,
  'episode-worker': PROCESS_STATE,
  'episode-voice-worker': PROCESS_STATE,
  'episode-voice-worker declared in ecosystem.config.js': YES_NO_UNKNOWN,
  'GENERATION_WORKER_ENABLED (API process startup environment)': GATE,
  'VOICE_FROM_FOOTAGE (API process startup environment)': GATE,
  'VOICE_STUDIO (API process startup environment)': GATE,
  'worker credential file': FILE_META,
  'worker startup decision': NOT_ESTABLISHED,
  'Redis on the configured port': FREE_TEXT_CLOSED,
  'pending historical work': NOT_ESTABLISHED,

  // --- E: disk headroom
  'distinct filesystems among the inspected roots': COUNT,
  'available on the application filesystem': SIZE,
  'available on the clip temporary filesystem': SIZE,
  'clip temporary directory': DIR_PRESENCE,
  'clip temporary directory scope': SCOPE,
  'frontend backup directories': COUNT,
  'frontend backups total': SIZE,
  'current frontend bundle': SIZE,
  'candidate frontend build': NOT_ESTABLISHED,
  'deployment staging': SIZE,
  'clip temporary storage': SIZE,
  'export temporary storage': SIZE,
  'already occupied by the inspected consumers': SIZE,
  'incremental bytes for one deploy (lower bound)': SIZE,
  'upload margin (200 MB) on the clip filesystem': MARGIN,
  'green removal for a clip of unknown length': MARGIN,
  "one deploy's staging and backup (lower bound)": VERDICT,
  'all inspected consumers at once': VERDICT,

  // --- shared
  observation: NOT_ESTABLISHED,
});

/** Builds one report line, or a withheld notice. Never throws. */
function line(label, value) {
  const matcher = LABELS[label];
  if (!matcher) return '  (line withheld: unknown label)';
  const v = value === undefined || value === null ? '' : String(value);
  if (!matcher.test(v)) return `  (line withheld: ${label} failed its schema)`;
  return `  ${label}: ${v}`;
}

/** The one phrase a capacity verdict uses when the candidate size blocks it. */
const CANDIDATE_UNKNOWN = 'not established (the candidate build size is unknown)';

// ---------------------------------------------------------------------------
// Pure classifiers
// ---------------------------------------------------------------------------

/** absent / empty / set, matching JavaScript's own `||` precedence. */
function classifyEnvValue(env, name) {
  if (!env || typeof env !== 'object') return 'unknown';
  if (!Object.prototype.hasOwnProperty.call(env, name)) return 'absent';
  const raw = env[name];
  if (raw === undefined) return 'absent';
  return String(raw) === '' ? 'empty' : 'set';
}

/** A gate is "on" only on an exact match, as the application requires. */
function classifyGate(env, name, onValue) {
  const presence = classifyEnvValue(env, name);
  if (presence !== 'set') return presence;
  return String(env[name]).trim().toLowerCase() === onValue ? 'on' : 'not on';
}

/**
 * Parses /proc/<pid>/environ. NUL-separated KEY=VALUE. Values are returned so
 * callers can classify them; no caller may print one, and line() cannot.
 */
function parseEnviron(buffer) {
  if (buffer === null || buffer === undefined) return null;
  const text = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer);
  const env = {};
  for (const entry of text.split('\0')) {
    if (!entry) continue;
    const eq = entry.indexOf('=');
    if (eq <= 0) continue;
    env[entry.slice(0, eq)] = entry.slice(eq + 1);
  }
  return env;
}

/**
 * Field 22 of /proc/<pid>/stat - the process start time in clock ticks since
 * boot. With the pid it identifies one process RUN: a pid reused by a later
 * process cannot carry the same start time.
 *
 * Field 2 (comm) is the executable name in parentheses and may itself contain
 * spaces and parentheses, so the fields are counted from the LAST ')'.
 */
function parseStartTime(text) {
  if (typeof text !== 'string') return null;
  const close = text.lastIndexOf(')');
  if (close < 0) return null;
  const after = text.slice(close + 1).trim().split(/\s+/);
  // after[0] is field 3 (state), so field 22 (starttime) is after[19].
  const raw = after[19];
  return /^[0-9]{1,20}$/.test(raw || '') ? raw : null;
}

/** pm2 jlist -> the apps we care about, by name. Malformed input is "unknown". */
function classifyPm2List(list) {
  const known = ['episode-api-prod-hotfix', 'episode-worker', 'episode-voice-worker'];
  const out = {};
  if (!Array.isArray(list)) {
    // pm2 did not answer, or answered something that is not a list. That is
    // NOT an empty list: nothing may be reported as absent from it.
    for (const n of known) out[n] = 'unknown';
    return { states: out, pids: {}, listed: null };
  }
  for (const n of known) out[n] = 'not in the inspected list';
  const pids = {};
  for (const p of list) {
    const name = p && typeof p.name === 'string' ? p.name : null;
    if (!name || !known.includes(name)) continue;
    const status = p.pm2_env && typeof p.pm2_env.status === 'string' ? p.pm2_env.status : 'unknown';
    out[name] = PROCESS_STATE.test(status) ? status : 'unknown';
    const pid = Number(p.pid);
    if (Number.isInteger(pid) && pid > 0) pids[name] = pid;
  }
  return { states: out, pids, listed: list.length };
}

/** Does this absolute path sit under one of the trusted prefixes? */
function isTrustedBin(p) {
  return typeof p === 'string' && TRUSTED_BIN_PREFIXES.some((prefix) => p.startsWith(prefix));
}

/**
 * Whether we are willing to RUN this path for a --version probe.
 *
 * A directory prefix alone is not enough. `/usr/bin/ffmpeg` can be a symlink
 * to anything, and a writable directory anywhere above the real file lets
 * someone else decide what we execute. So:
 *
 *   1. canonicalise the path (symlinks resolved) and require the REAL path to
 *      sit under a trusted prefix, not merely the name we were handed;
 *   2. require the file and every directory above it to be owned by root;
 *   3. require none of them to be group- or world-writable.
 *
 * Anything we cannot determine is "unknown", and unknown does not get run.
 */
function trustExecutable(p, io) {
  if (typeof p !== 'string' || p === '' || !p.startsWith('/')) {
    return 'untrusted, outside a trusted directory';
  }
  let real;
  try {
    real = io.realpath(p);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
      return 'untrusted, outside a trusted directory';
    }
    return 'unknown';
  }
  if (typeof real !== 'string' || !isTrustedBin(real)) {
    return 'untrusted, outside a trusted directory';
  }
  const parts = real.split('/').filter(Boolean);
  const chain = ['/'];
  for (let i = 0; i < parts.length; i += 1) chain.push(`/${parts.slice(0, i + 1).join('/')}`);
  for (const component of chain) {
    let st;
    try { st = io.statOf(component); } catch { return 'unknown'; }
    if (!st || typeof st.mode !== 'number' || typeof st.uid !== 'number') return 'unknown';
    if (st.uid !== 0) return 'untrusted, a path component is writable or not root-owned';
    if (st.mode & 0o022) return 'untrusted, a path component is writable or not root-owned';
  }
  return 'trusted';
}

/** Mode and presence of the worker credential file. The file is never opened. */
function classifyCredentialFile(statResult) {
  if (!statResult || statResult.state === 'unknown') return 'unknown';
  if (statResult.state === 'absent') return 'absent';
  if (statResult.state === 'unreadable') return 'unreadable';
  const mode = statResult.mode;
  if (typeof mode !== 'number') return 'present, mode unknown';
  return `present, mode ${(mode & 0o7777).toString(8).padStart(3, '0')}`;
}

/**
 * A --version line, reduced to a fixed shape: "<program> version <token>".
 *
 * PROVENANCE, not just formatting. These tokens come out of a program we ran,
 * so a wrapped or compromised binary could in principle print anything the
 * character class allows - including something key-shaped. Two things bound
 * that. First, nothing is run unless trustExecutable() says the REAL path is
 * root-owned, non-writable and under a trusted prefix. Second, the shape is
 * pinned here: token 1 must be the program's own name, token 2 must be the
 * literal word "version", and token 3 must itself be version-shaped (VERSION,
 * above) and at most 20 characters. Anything else becomes "unknown".
 */
function sanitizeVersion(text, expectedName) {
  if (typeof text !== 'string' || text === '') return 'unknown';
  if (typeof expectedName !== 'string' || !/^[a-z]{1,12}$/.test(expectedName)) return 'unknown';
  const first = text.split('\n')[0];
  const tokens = first.split(/\s+/).filter(Boolean).slice(0, 3)
    .map((t) => t.replace(/[^A-Za-z0-9._+-]/g, ''))
    .filter(Boolean);
  if (tokens.length < 3) return 'unknown';
  if (tokens[0].toLowerCase() !== expectedName) return 'unknown';
  if (tokens[1].toLowerCase() !== 'version') return 'unknown';
  const out = `${expectedName} version ${tokens[2].slice(0, 20)}`;
  return VERSION.test(out) ? out : 'unknown';
}

const bytesToMb = (n) => {
  if (n === 'absent') return 'not present';
  return Number.isFinite(n) && n >= 0 ? `${Math.floor(n / MB)} MB` : 'unknown';
};

/** A total, or undefined when any part of it could not be measured. */
function sumBytes(values) {
  let total = 0;
  for (const v of values) {
    if (v === 'absent') continue;                        // not there holds nothing
    if (!Number.isFinite(v) || v < 0) return undefined;   // one unknown, no total
    total += v;
  }
  return total;
}

/**
 * The disk verdicts, weighed together rather than each on its own.
 *
 * Three things this deliberately does NOT do:
 *
 *  - It does not count the current bundle or the existing backups as part of
 *    what a deploy NEEDS. They are already on the disk, and statfs has already
 *    subtracted them from "available"; counting them again would be double
 *    counting. What a deploy needs is INCREMENTAL: one staging copy plus one
 *    new backup.
 *  - It does not claim a deploy fits. The candidate build is produced on the
 *    runner, so its size is not known here. A lower bound that does NOT fit is
 *    a sound "not met"; a lower bound that fits says nothing, and answers
 *    "not established" rather than "met".
 *  - It does not weigh the upload margin or the keying room against the
 *    application filesystem. Both apply to the clip temporary filesystem,
 *    which may or may not be the same one.
 */
function combineDiskConsumers({
  availableAppBytes, availableClipBytes, currentBundleBytes, uploadMargin, keyRoom,
}) {
  const clipKnown = Number.isFinite(availableClipBytes) && availableClipBytes >= 0;
  const appKnown = Number.isFinite(availableAppBytes) && availableAppBytes >= 0;
  const bundleKnown = Number.isFinite(currentBundleBytes) && currentBundleBytes >= 0;

  const upload = clipKnown ? (availableClipBytes >= uploadMargin ? 'met' : 'not met') : 'unknown';
  const key = clipKnown ? (availableClipBytes >= keyRoom ? 'met' : 'not met') : 'unknown';

  if (!appKnown || !bundleKnown) {
    return { upload, key, staging: 'unknown', all: 'unknown', incremental: undefined };
  }
  const incremental = currentBundleBytes * 2;
  const staging = availableAppBytes >= incremental ? CANDIDATE_UNKNOWN : 'not met';
  if (!clipKnown) return { upload, key, staging, all: 'unknown', incremental };
  // The worst case in which a deploy, an upload and a keying job coincide.
  // Each consumer is weighed against the filesystem it actually lands on, so
  // free space is never added across filesystems; "all" is the stricter of the
  // two answers, and it declines for the same reason "staging" does.
  const appFits = availableAppBytes >= incremental;
  const clipFits = availableClipBytes >= uploadMargin + keyRoom;
  const all = appFits && clipFits ? CANDIDATE_UNKNOWN : 'not met';
  return { upload, key, staging, all, incremental };
}

// ---------------------------------------------------------------------------
// Renderers. Each returns an array of lines and never throws, so one failing
// section cannot take the others down.
// ---------------------------------------------------------------------------

function isolate(fn, what) {
  try {
    const out = fn();
    return Array.isArray(out) ? out : [line('observation', `not established (${what})`)];
  } catch (_err) {
    // The exception itself is never reported: an fs or exec error carries the
    // path it failed on, and a path is not ours to print.
    return [line('observation', `not established (${what})`)];
  }
}

/** The ffmpeg call sites, and how each one resolves its executable. */
const MEDIA_SITES = Object.freeze([
  { label: 'rawClipMedia resolution', bare: 'ffmpeg' },
  { label: 'rawClipMultipart resolution', bare: 'ffmpeg' },
  { label: 'postProcessingService resolution', platformFallback: true },
  { label: 'episodeEditService resolution', bare: 'ffmpeg' },
  { label: 'ffmpegService resolution', fallback: 'C:\\ffmpeg\\bin\\ffmpeg.exe' },
]);

/** Classifies one call site's executable resolution WITHOUT running anything. */
function classifyMediaResolution({ envValue, fallback, platform, stat, onPath, fallbackIsBareName = false }) {
  if (envValue === 'set') {
    // The variable names an executable. We stat it. We never run it.
    const state = stat('<configured>');
    if (state === 'executable') return 'configured, executable';
    if (state === 'present') return 'configured, not executable';
    if (state === 'absent') return 'configured, missing';
    return 'unknown';
  }
  if (envValue === 'unknown') return 'unknown';
  if (typeof fallback === 'string' && /^[A-Za-z]:\\/.test(fallback)) {
    return platform === 'win32' ? 'unknown' : 'windows default on this platform, cannot resolve';
  }
  if (fallbackIsBareName) {
    const resolved = onPath(fallback);
    if (resolved.path) {
      return isTrustedBin(resolved.path) ? 'trusted executable' : 'executable outside a trusted directory';
    }
    return resolved.certain ? 'not found' : 'unknown';
  }
  const state = stat(fallback);
  if (state === 'executable') return isTrustedBin(fallback) ? 'trusted executable' : 'executable outside a trusted directory';
  if (state === 'present') return 'configured, not executable';
  if (state === 'absent') return 'not found';
  return 'unknown';
}

function renderMedia(facts) {
  return isolate(() => {
    const f = facts || {};
    const apiEnv = f.apiEnv || null;
    const workerEnv = f.workerEnv || null;
    const shellEnv = f.shellEnv || {};
    const apiPresence = (n) => (apiEnv ? classifyEnvValue(apiEnv, n) : 'unknown');
    const stat = f.stat || (() => 'unknown');
    const onPath = f.onPath || (() => ({ path: null, certain: false }));
    const platform = f.platform || 'unknown';
    const ffmpegEnv = apiPresence('FFMPEG_PATH');
    const site = ({ bare, fallback, platformFallback }) => classifyMediaResolution({
      envValue: ffmpegEnv,
      fallback: bare || (platformFallback
        ? (platform === 'win32' ? 'C:\\ffmpeg\\bin\\ffmpeg.exe' : '/usr/bin/ffmpeg')
        : fallback),
      platform,
      stat,
      onPath,
      fallbackIsBareName: !!bare,
    });
    const onPathWord = (name) => {
      const r = onPath(name);
      if (r.path) return 'yes';
      return r.certain ? 'no' : 'unknown';
    };
    const out = [
      line('ffmpeg on PATH (diagnostic shell)', onPathWord('ffmpeg')),
      line('ffmpeg probe trust', f.ffmpegTrust || 'unknown'),
      line('ffmpeg version', f.ffmpegVersion || 'unknown'),
      line('ffprobe on PATH (diagnostic shell)', onPathWord('ffprobe')),
      line('ffprobe probe trust', f.ffprobeTrust || 'unknown'),
      line('ffprobe version', f.ffprobeVersion || 'unknown'),
      line('version probe scope', 'diagnostic shell'),
      line('FFMPEG_PATH (API process startup environment)', ffmpegEnv),
      line('FFPROBE_PATH (API process startup environment)', apiPresence('FFPROBE_PATH')),
    ];
    // The worker's OWN startup environment, when a worker process was
    // observable. It is never inferred from the API's.
    if (workerEnv) {
      out.push(
        line('FFMPEG_PATH (worker process startup environment)', classifyEnvValue(workerEnv, 'FFMPEG_PATH')),
        line('FFPROBE_PATH (worker process startup environment)', classifyEnvValue(workerEnv, 'FFPROBE_PATH')),
      );
    } else {
      out.push(line('worker process environment',
        `not established (${f.workerEnvWhy || 'no worker process observed'})`));
    }
    out.push(
      line('FFMPEG_PATH (diagnostic shell)', classifyEnvValue(shellEnv, 'FFMPEG_PATH')),
      line('FFPROBE_PATH (diagnostic shell)', classifyEnvValue(shellEnv, 'FFPROBE_PATH')),
      line('FFMPEG_PATH (declared in ecosystem.config.js)', f.ecosystemFfmpeg || 'unknown'),
    );
    for (const s of MEDIA_SITES) out.push(line(s.label, site(s)));
    out.push(line('VideoProcessingService resolution', (() => {
      if (f.projectLocalFfmpeg === 'executable') return 'project-local executable';
      if (f.projectLocalFfmpeg === 'unknown') return 'unknown';
      const r = onPath('ffmpeg');
      if (r.path) return 'system fallback';
      return r.certain ? 'not found' : 'unknown';
    })()));
    return out;
  }, 'the media section could not be assembled');
}

function renderWorker(facts) {
  return isolate(() => {
    const f = facts || {};
    const pm2 = f.pm2 || classifyPm2List(null);
    const apiEnv = f.apiEnv || null;
    const gate = (n, on) => (apiEnv ? classifyGate(apiEnv, n, on) : 'unknown');
    return [
      line('episode-api-prod-hotfix', pm2.states['episode-api-prod-hotfix']),
      line('episode-worker', pm2.states['episode-worker']),
      line('episode-voice-worker', pm2.states['episode-voice-worker']),
      line('episode-voice-worker declared in ecosystem.config.js', f.ecosystemVoiceWorker || 'unknown'),
      line('GENERATION_WORKER_ENABLED (API process startup environment)', gate('GENERATION_WORKER_ENABLED', 'true')),
      line('VOICE_FROM_FOOTAGE (API process startup environment)', gate('VOICE_FROM_FOOTAGE', 'on')),
      line('VOICE_STUDIO (API process startup environment)', gate('VOICE_STUDIO', 'on')),
      line('worker credential file', classifyCredentialFile(f.credentialFile)),
      line('worker startup decision', 'not established (the worker environment and credential contents were not inspected)'),
      line('Redis on the configured port', f.redis || 'not attempted'),
      line('pending historical work', 'not established (no queue or table was read)'),
    ];
  }, 'the worker section could not be assembled');
}

function renderDisk(facts) {
  return isolate(() => {
    const f = facts || {};
    const sizes = f.sizes || {};
    const combined = combineDiskConsumers({
      availableAppBytes: f.availableApp,
      availableClipBytes: f.availableClipTmp,
      currentBundleBytes: sizes.currentBundle,
      uploadMargin: THRESHOLDS.uploadMarginBytes,
      keyRoom: keyRoomNeeded(),
    });
    const occupied = sumBytes([sizes.backups, sizes.currentBundle, sizes.staging, sizes.clipTmp, sizes.exportTmp]);
    return [
      // An unreadable root is NOT zero filesystems and NOT zero backups: an
      // observation that could not be taken stays unknown.
      line('distinct filesystems among the inspected roots',
        Number.isInteger(f.distinctFilesystems) && f.distinctFilesystems > 0
          ? String(f.distinctFilesystems) : 'unknown'),
      line('available on the application filesystem', bytesToMb(f.availableApp)),
      line('available on the clip temporary filesystem', bytesToMb(f.availableClipTmp)),
      line('clip temporary directory', f.clipTmpState || 'unknown'),
      line('clip temporary directory scope', f.clipTmpScope || 'diagnostic shell'),
      line('frontend backup directories',
        Number.isInteger(f.backupCount) ? String(f.backupCount) : 'unknown'),
      line('frontend backups total', bytesToMb(sizes.backups)),
      line('current frontend bundle', bytesToMb(sizes.currentBundle)),
      line('candidate frontend build', 'not established (it is built on the runner, not here)'),
      line('deployment staging', bytesToMb(sizes.staging)),
      line('clip temporary storage', bytesToMb(sizes.clipTmp)),
      line('export temporary storage', bytesToMb(sizes.exportTmp)),
      line('already occupied by the inspected consumers', bytesToMb(occupied)),
      line('incremental bytes for one deploy (lower bound)', bytesToMb(combined.incremental)),
      line('upload margin (200 MB) on the clip filesystem', combined.upload),
      line('green removal for a clip of unknown length', combined.key),
      line("one deploy's staging and backup (lower bound)", combined.staging),
      line('all inspected consumers at once', combined.all),
    ];
  }, 'the disk section could not be assembled');
}

// ---------------------------------------------------------------------------
// Gathering. Every side effect enters through `io`, so the tests drive the
// same code with synthetic inputs and no real process, file or command.
// ---------------------------------------------------------------------------

function defaultIo() {
  const fs = require('fs');
  const { execFileSync } = require('child_process');
  return {
    readFile: (p) => fs.readFileSync(p),
    statMode: (p) => fs.statSync(p).mode,
    statOf: (p) => {
      const st = fs.statSync(p);
      return { mode: st.mode, uid: st.uid, gid: st.gid, isDir: st.isDirectory() };
    },
    realpath: (p) => fs.realpathSync(p),
    isExecutable: (p) => { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } },
    readDir: (p) => fs.readdirSync(p),
    statfs: (p) => (typeof fs.statfsSync === 'function' ? fs.statfsSync(p) : null),
    deviceOf: (p) => fs.statSync(p).dev,
    // Bounded in time as well as scope: -x stays on one filesystem, -s totals,
    // and the timeout is wall-clock, which -x and -d alone are not. SIGKILL
    // rather than the default SIGTERM, so a child that ignores SIGTERM cannot
    // outlive its bound. stderr is discarded, so a failure message - which
    // carries the path it failed on - is never even read.
    run: (file, args, timeoutMs) => execFileSync(file, args, {
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      maxBuffer: 64 * 1024,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
    }),
    platform: () => process.platform,
    env: () => process.env,
  };
}

/**
 * 'file' | 'directory' | 'absent' | 'unknown'.
 *
 * THE distinction this whole file rests on: only ENOENT (and ENOTDIR, which
 * says a component of the path is not a directory, so the target cannot exist)
 * are a definite absence. EACCES, EPERM, EIO, ELOOP and anything else mean we
 * could not tell, which is "unknown", not "no". fs.existsSync cannot make this
 * distinction - it answers false for both - which is why it is not used here.
 */
function pathKind(p, io) {
  try {
    const st = io.statOf(p);
    if (!st) return 'unknown';
    return st.isDir ? 'directory' : 'file';
  } catch (err) {
    return err && (err.code === 'ENOENT' || err.code === 'ENOTDIR') ? 'absent' : 'unknown';
  }
}

const pathExists = (p, io) => {
  const kind = pathKind(p, io);
  return kind === 'file' || kind === 'directory';
};

/**
 * Resolves a bare name against PATH by access(X_OK) only - nothing is run.
 *
 * Returns { path, certain }. `certain` is false when some candidate could not
 * be examined, so "not on PATH" is reported as unknown rather than as "no".
 */
function resolveOnPath(name, pathValue, io) {
  if (typeof name !== 'string' || name === '' || name.includes('/')) {
    return { path: null, certain: true };
  }
  const dirs = String(pathValue || '').split(':').filter(Boolean);
  if (!dirs.length) return { path: null, certain: false };
  let certain = true;
  for (const dir of dirs) {
    const candidate = `${dir.replace(/\/+$/, '')}/${name}`;
    const kind = pathKind(candidate, io);
    if (kind === 'unknown') { certain = false; continue; }
    if (kind === 'absent') continue;
    try {
      if (io.isExecutable(candidate)) return { path: candidate, certain: true };
    } catch { certain = false; }
  }
  return { path: null, certain };
}

/** 'executable' | 'present' | 'absent' | 'unknown' - a stat, never a run. */
function statExecutable(p, io) {
  const kind = pathKind(p, io);
  if (kind === 'absent') return 'absent';
  if (kind === 'unknown') return 'unknown';
  try { return io.isExecutable(p) ? 'executable' : 'present'; } catch { return 'unknown'; }
}

/**
 * A --version probe: only for a path trustExecutable() vouches for, bounded in
 * time, and reduced to a fixed shape by sanitizeVersion.
 */
function probeVersion(resolvedPath, io, expectedName, timeoutMs = 3000) {
  if (trustExecutable(resolvedPath, io) !== 'trusted') return 'unknown';
  let out;
  try { out = io.run(resolvedPath, ['-version'], timeoutMs); } catch { return 'unknown'; }
  return sanitizeVersion(out, expectedName);
}

/**
 * Total kilobytes of one directory, bounded in time.
 *   number    measured
 *   'absent'  the directory is definitely not there, so it holds nothing
 *   null      could not be measured
 */
function dirKb(dir, io, timeoutMs = 5000) {
  const kind = pathKind(dir, io);
  if (kind === 'absent') return 'absent';
  if (kind === 'unknown') return null;
  try {
    const out = io.run('du', ['-sxk', dir], timeoutMs);
    const kb = Number(String(out).trim().split(/\s+/)[0]);
    return Number.isFinite(kb) ? kb : null;
  } catch { return null; }
}

/**
 * Total kilobytes of several directories in ONE bounded `du`, from its
 * grand-total line, so the number of backups does not become a number of
 * commands. One directory that cannot be examined makes the total null.
 */
function dirsKb(dirs, io, timeoutMs = 5000) {
  if (!Array.isArray(dirs)) return null;
  if (!dirs.length) return 0;
  const present = [];
  for (const d of dirs) {
    const kind = pathKind(d, io);
    if (kind === 'unknown') return null;
    if (kind !== 'absent') present.push(d);
  }
  if (!present.length) return 0;
  try {
    const out = io.run('du', ['-scxk', ...present], timeoutMs);
    const lines = String(out).trim().split('\n');
    const total = lines[lines.length - 1];
    const kb = Number(total.trim().split(/\s+/)[0]);
    return Number.isFinite(kb) ? kb : null;
  } catch { return null; }
}

const kbToBytes = (kb) => {
  if (kb === 'absent') return 'absent';
  return kb === null || kb === undefined ? undefined : kb * 1024;
};

/**
 * Reads one process's startup environment, with its identity pinned.
 *
 * LIMITATION, stated here because the report states it too: /proc/<pid>/environ
 * is the environment the kernel recorded when the process was EXECd. It is not
 * the live contents of process.env inside Node, which the process can change at
 * runtime, and `pm2 restart` without --update-env reuses a stored environment.
 * So this establishes the observable startup environment and nothing stronger.
 *
 * IDENTITY: a pid alone names a slot, not a run. The start time from
 * /proc/<pid>/stat (field 22) is read BEFORE and AFTER the environment, with
 * the command line checked in between. A pid retired and reused by another
 * process during the read therefore reports as an identity change rather than
 * as somebody else's environment.
 */
function readProcEnviron(pid, io, expectInCmdline = 'node') {
  if (!Number.isInteger(pid) || pid <= 0) return { env: null, why: 'no pid in the inspected list' };
  const startAt = (() => {
    try { return parseStartTime(String(io.readFile(`${PROC}/${pid}/stat`))); } catch { return null; }
  })();
  if (!startAt) return { env: null, why: 'the process identity could not be established' };
  let env;
  try { env = parseEnviron(io.readFile(`${PROC}/${pid}/environ`)); } catch {
    return { env: null, why: 'the process environment could not be read' };
  }
  if (!env) return { env: null, why: 'the process environment could not be read' };
  try {
    const cmdline = String(io.readFile(`${PROC}/${pid}/cmdline`));
    if (!cmdline.includes(expectInCmdline)) {
      return { env: null, why: 'the process identity changed during inspection' };
    }
  } catch {
    return { env: null, why: 'the process disappeared during inspection' };
  }
  const startAfter = (() => {
    try { return parseStartTime(String(io.readFile(`${PROC}/${pid}/stat`))); } catch { return null; }
  })();
  if (!startAfter) return { env: null, why: 'the process disappeared during inspection' };
  if (startAfter !== startAt) return { env: null, why: 'the process identity changed during inspection' };
  return { env, why: null };
}

/**
 * What the DEPLOYED ecosystem.config.js declares. The file is read as text and
 * tested only for the presence of a name: no value is extracted, nothing is
 * required, and nothing from it is printed. An unreadable file is unknown, not
 * a declaration of absence.
 */
function readEcosystemDeclarations(appDir, io) {
  let text;
  try { text = String(io.readFile(`${appDir}/ecosystem.config.js`)); } catch {
    return { ffmpeg: 'unknown', voiceWorker: 'unknown' };
  }
  return {
    ffmpeg: /\bFFMPEG_PATH\b/.test(text) ? 'set' : 'absent',
    voiceWorker: /episode-voice-worker/.test(text) ? 'yes' : 'no',
  };
}

/** Collects every fact the three renderers need. Never throws. */
function gather(pm2Text, opts = {}) {
  const io = opts.io || defaultIo();
  const home = opts.home || '/home/ubuntu';
  const appDir = opts.appDir || `${home}/episode-metadata`;
  const staging = `${home}/.episode-stage`;
  const bundle = `${appDir}/frontend/dist`;

  let pm2List = null;
  try { pm2List = JSON.parse(pm2Text); } catch { pm2List = null; }
  const pm2 = classifyPm2List(pm2List);
  const api = readProcEnviron(pm2.pids['episode-api-prod-hotfix'], io);
  const worker = pm2.pids['episode-worker'] === undefined
    ? { env: null, why: 'no worker process observed' }
    : readProcEnviron(pm2.pids['episode-worker'], io);

  const shellEnv = io.env();

  // The clip temporary directory is os.tmpdir()/raw-clips, as rawClipMedia
  // computes it, so it follows TMPDIR - the APPLICATION's TMPDIR when that is
  // observable, otherwise this shell's, and the report says which.
  const tmpRoot = api.env && typeof api.env.TMPDIR === 'string' && api.env.TMPDIR.startsWith('/')
    ? { root: api.env.TMPDIR, scope: 'API process startup environment' }
    : {
      root: typeof shellEnv.TMPDIR === 'string' && shellEnv.TMPDIR.startsWith('/') ? shellEnv.TMPDIR : '/tmp',
      scope: 'diagnostic shell',
    };
  const clipTmp = `${tmpRoot.root.replace(/\/+$/, '')}/raw-clips`;
  // EXPORT_TEMP_DIR as the worker would resolve it, when that is observable.
  const exportFrom = (worker.env && worker.env.EXPORT_TEMP_DIR) || (api.env && api.env.EXPORT_TEMP_DIR);
  const exportTmp = typeof exportFrom === 'string' && exportFrom.startsWith('/')
    ? exportFrom : `${appDir}/exports-temp`;

  const onPath = (name) => resolveOnPath(name, shellEnv.PATH, io);
  // A configured executable IS examined - stat only, never run. Item 2 of the
  // brief draws exactly this line: an environment variable must not cause an
  // execution, but whether what it names is there and executable is the point
  // of Diagnostic C. The path itself never leaves this function.
  const configuredFfmpeg = api.env && typeof api.env.FFMPEG_PATH === 'string' && api.env.FFMPEG_PATH !== ''
    ? api.env.FFMPEG_PATH : null;
  const stat = (p) => {
    if (p === '<configured>') return configuredFfmpeg ? statExecutable(configuredFfmpeg, io) : 'unknown';
    return statExecutable(p, io);
  };

  const ffmpegResolved = onPath('ffmpeg');
  const ffprobeResolved = onPath('ffprobe');
  const trustOf = (r) => (r.path ? trustExecutable(r.path, io) : 'not applicable, nothing resolved');
  const eco = readEcosystemDeclarations(appDir, io);

  // Backups: counted, and sized in one bounded du. No name is ever printed.
  let backupDirs = null;
  try {
    backupDirs = io.readDir(home).filter((n) => n.startsWith('dist-backup-')).map((n) => `${home}/${n}`);
  } catch { backupDirs = null; }
  const backupCount = backupDirs === null ? null : backupDirs.length;

  const devs = new Set();
  for (const p of [appDir, home, clipTmp, exportTmp, staging]) {
    try { if (pathExists(p, io)) devs.add(io.deviceOf(p)); } catch { /* not counted */ }
  }

  const freeOf = (p) => {
    try {
      const st = io.statfs(p);
      if (!st) return undefined;
      return Number(st.bavail) * Number(st.bsize);
    } catch { return undefined; }
  };

  const clipKind = pathKind(clipTmp, io);
  return {
    pm2,
    apiEnv: api.env,
    apiEnvWhy: api.why,
    workerEnv: worker.env,
    workerEnvWhy: worker.why,
    shellEnv,
    platform: io.platform(),
    stat,
    onPath,
    ffmpegTrust: trustOf(ffmpegResolved),
    ffprobeTrust: trustOf(ffprobeResolved),
    ffmpegVersion: ffmpegResolved.path ? probeVersion(ffmpegResolved.path, io, 'ffmpeg') : 'unknown',
    ffprobeVersion: ffprobeResolved.path ? probeVersion(ffprobeResolved.path, io, 'ffprobe') : 'unknown',
    projectLocalFfmpeg: statExecutable(`${appDir}/bin/ffmpeg.exe`, io),
    ecosystemFfmpeg: eco.ffmpeg,
    ecosystemVoiceWorker: eco.voiceWorker,
    credentialFile: (() => {
      const p = `${home}/.episode-worker-db.env`;
      const kind = pathKind(p, io);
      if (kind === 'absent') return { state: 'absent' };
      if (kind === 'unknown') return { state: 'unknown' };
      try { return { state: 'present', mode: io.statMode(p) }; } catch { return { state: 'unreadable' }; }
    })(),
    redis: opts.redis || 'not attempted',
    distinctFilesystems: devs.size,
    availableApp: freeOf(appDir),
    // Only a directory that is really there has a filesystem to report. The
    // application would CREATE this directory (freeBytes mkdirs it); this
    // diagnostic does not, so when it is missing its free space is not
    // established rather than borrowed from an ancestor.
    availableClipTmp: clipKind === 'directory' || clipKind === 'file' ? freeOf(clipTmp) : undefined,
    clipTmpState: clipKind === 'absent' ? 'absent' : (clipKind === 'unknown' ? 'unknown' : 'present'),
    clipTmpScope: tmpRoot.scope,
    backupCount,
    sizes: {
      backups: backupDirs === null ? undefined : kbToBytes(dirsKb(backupDirs, io)),
      currentBundle: kbToBytes(dirKb(bundle, io)),
      staging: kbToBytes(dirKb(staging, io)),
      clipTmp: kbToBytes(dirKb(clipTmp, io)),
      exportTmp: kbToBytes(dirKb(exportTmp, io)),
    },
  };
}

function report(pm2Text, opts = {}) {
  const facts = gather(pm2Text, opts);
  const out = [];
  out.push('', '## media executables');
  out.push(...renderMedia(facts));
  if (facts.apiEnvWhy) out.push(line('observation', `not established (${facts.apiEnvWhy})`));
  out.push('', '## worker readiness');
  out.push(...renderWorker(facts));
  out.push('', '## disk headroom');
  out.push(...renderDisk(facts));
  return out.join('\n');
}

if (require.main === module) {
  let stdin = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => { stdin += c; });
  process.stdin.on('end', () => {
    try {
      process.stdout.write(`${report(stdin, {
        home: process.env.READINESS_HOME || process.env.HOME,
        appDir: process.env.READINESS_APP_DIR,
        redis: process.env.READINESS_REDIS,
      })}\n`);
    } catch (_err) {
      // A diagnostic must not take the health check down with it.
      process.stdout.write(`${line('observation', 'not established (the readiness sections failed)')}\n`);
    }
  });
}

module.exports = {
  THRESHOLDS,
  CANDIDATE_UNKNOWN,
  gather,
  report,
  resolveOnPath,
  statExecutable,
  pathKind,
  probeVersion,
  trustExecutable,
  parseStartTime,
  dirKb,
  dirsKb,
  readProcEnviron,
  readEcosystemDeclarations,
  defaultIo,
  TRUSTED_BIN_PREFIXES,
  LABELS,
  line,
  keyRoomNeeded,
  classifyEnvValue,
  classifyGate,
  parseEnviron,
  classifyPm2List,
  isTrustedBin,
  classifyMediaResolution,
  classifyCredentialFile,
  sanitizeVersion,
  combineDiskConsumers,
  sumBytes,
  renderMedia,
  renderWorker,
  renderDisk,
  bytesToMb,
  PROC,
};
