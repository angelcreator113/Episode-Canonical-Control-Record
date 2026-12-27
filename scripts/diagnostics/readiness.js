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
  // The application SELECTS a path inside its own tree. Selecting is not
  // finding: the three words below keep the choice and the file apart, and
  // none of them implies a fallback the application does not implement.
  'project-local path selected, executable',
  'project-local path selected, not executable',
  'project-local path selected, missing',
  'unknown',
].join('|')})$`);

/**
 * Which media resolution policy the DEPLOYED application files implement.
 *
 *   established, pre-correction   every policy-defining file read matched a
 *                                 known pre-correction identity
 *   established, shared policy    ... a known shared-policy identity
 *   mixed or inconsistent         two recognized files claim different
 *                                 policies, or the file set does not match
 *                                 the policy they claim
 *   unsupported                   a file was read in full and hashed, and its
 *                                 identity is not one this diagnostic knows
 *   unknown                       the evidence could not be read
 *
 * "unsupported" and "unknown" are deliberately different: the first says the
 * evidence was obtained and is not recognized, the second says it was never
 * obtained. Neither is ever softened into an "established" verdict.
 */
const POLICY = new RegExp(`^(${[
  'established, pre-correction',
  'established, shared policy',
  'mixed or inconsistent',
  'unsupported',
  'unknown',
].join('|')})$`);

// Says, in the report itself, what the policy verdict rests on - and what it
// does not. Recognizing source bytes does NOT establish the code a running
// process has already loaded.
const POLICY_SCOPE = new RegExp(
  "^recognized application source files, not the running process's loaded modules$",
);

// Where a bare program name would be searched for. The application searches
// its OWN startup PATH; the diagnostic shell's PATH is a different thing and
// is never substituted for it.
const SEARCH_SCOPE = /^(API process startup environment|unknown)$/;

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

// --- A: storage configuration -----------------------------------------------
//
// Diagnostic A describes how the application WOULD resolve a storage bucket,
// from recognized source applied to an observed process STARTUP environment.
// It is observational only: nothing here configures storage, and the
// application remains the only thing that selects a bucket.
//
// Each dimension is independent on purpose. Equality, configuration presence,
// default selection and source recognition answer different questions, and one
// mutually exclusive verdict would let a true answer to one conceal a false
// answer to another.

// Which shared-resolver source was recognized. The two recognized revisions
// share one precedence and differ ONLY in legacy support, so the value names
// that difference rather than pretending the precedence changed.
const STORAGE_SOURCE_SHARED = new RegExp(`^(${[
  'recognized, legacy-capable',
  'recognized, pre-legacy',
  'unsupported',
  'absent',
  'unknown',
].join('|')})$`);

// The asset catalog has ONE recognized policy carried by TWO source
// identities, so recognition is reported without a policy name: two revisions
// of the same semantics are not a policy conflict.
const STORAGE_SOURCE_CATALOG = /^(recognized|unsupported|absent|unknown)$/;

// How much of the observation stands. "Inconsistent during observation" is the
// whole-observation degradation, not a per-file result.
const STORAGE_SCOPE_VERDICT = new RegExp(`^(${[
  'both resolvers recognized',
  'one resolver recognized',
  'no resolver recognized',
  'inconsistent during observation',
  'unknown',
].join('|')})$`);

// The shared resolver ends in `|| null`, so it genuinely may select nothing.
const STORAGE_SELECTION_SHARED = /^(a configured value|no selection|unknown)$/;
// The asset catalog ends in a nonempty built-in default, so "no selection" is
// not a reachable outcome for a recognized catalog policy and is absent here.
const STORAGE_SELECTION_CATALOG = /^(a configured value|its built-in default|unknown)$/;
const STORAGE_DEFAULT = /^(would be selected|not reached|unknown)$/;

// The comparison of the two hypothetical selections. "Both unset" is NOT a
// value: a recognized catalog policy always selects something.
const STORAGE_COMPARISON = new RegExp(`^(${[
  'same selected value',
  'different selected values',
  'shared resolver has no selection while the catalog selects a value',
  'unknown',
].join('|')})$`);

// Legacy support is a property of the RECOGNIZED SOURCE; the variable's
// presence and the parsed entry count are separate facts, because a set
// variable is not a nonempty list and a nonempty list is not a valid bucket.
const STORAGE_LEGACY_SUPPORT = /^(supported|not supported by this revision|unknown)$/;
const STORAGE_LEGACY_ENTRIES = new RegExp(`^(${[
  'one or more parsed',
  'none parsed',
  // The pre-legacy revision has no parser at all, which is a different
  // fact from a parser that found nothing.
  'not applicable, this revision has no parser',
  'unknown',
].join('|')})$`);

// Whether a process is an established consumer of each resolver, from the
// repository's own require graph (drift-tested offline). A process that is not
// a consumer still gets a comparison, but it is hypothetical compatibility
// evidence about that environment, never that process's storage selection.
const STORAGE_CONSUMER = new RegExp(`^(${[
  'both resolvers',
  'shared resolver only',
  'asset catalog only',
  'neither resolver',
  'unknown',
].join('|')})$`);

// Says in the report what every selection line above rests on, and what it does
// not: a startup environment is not a module-initialization value, and
// recognized source is not a loaded module.
const STORAGE_SCOPE = new RegExp(
  '^recognized application source applied to observed process startup '
  + 'environments, not module-initialization or in-memory configuration$',
);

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
  // The two workers are DIFFERENT processes with different startup
  // environments. Neither is ever inferred from the API's, or from the other's.
  'FFMPEG_PATH (generation worker process startup environment)': PRESENCE,
  'FFPROBE_PATH (generation worker process startup environment)': PRESENCE,
  'PATH (generation worker process startup environment)': PRESENCE,
  'FFMPEG_PATH (voice worker process startup environment)': PRESENCE,
  'FFPROBE_PATH (voice worker process startup environment)': PRESENCE,
  'PATH (voice worker process startup environment)': PRESENCE,
  'generation worker process environment': NOT_ESTABLISHED,
  'voice worker process environment': NOT_ESTABLISHED,
  'FFMPEG_PATH (diagnostic shell)': PRESENCE,
  'FFPROBE_PATH (diagnostic shell)': PRESENCE,
  'FFMPEG_PATH (declared in ecosystem.config.js)': PRESENCE,
  'PATH (API process startup environment)': PRESENCE,
  'PATH (diagnostic shell)': PRESENCE,
  'deployed media policy': POLICY,
  'media policy scope': POLICY_SCOPE,
  'application executable search scope': SEARCH_SCOPE,
  // One line per program per call site: each site resolves ffmpeg and ffprobe
  // from their own variables, so one line cannot speak for both.
  'rawClipMedia ffmpeg resolution': RESOLUTION,
  'rawClipMedia ffprobe resolution': RESOLUTION,
  'rawClipMultipart ffmpeg resolution': RESOLUTION,
  'rawClipMultipart ffprobe resolution': RESOLUTION,
  'episodeEditService ffprobe resolution': RESOLUTION,
  'postProcessingService ffmpeg resolution': RESOLUTION,
  'postProcessingService ffprobe resolution': RESOLUTION,
  'ffmpegService ffmpeg resolution': RESOLUTION,
  'ffmpegService ffprobe resolution': RESOLUTION,
  'VideoProcessingService ffmpeg resolution': RESOLUTION,
  'VideoProcessingService ffprobe resolution': RESOLUTION,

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


  // --- A: storage configuration
  'shared resolver source': STORAGE_SOURCE_SHARED,
  'asset catalog source': STORAGE_SOURCE_CATALOG,
  'storage observation scope': STORAGE_SCOPE_VERDICT,
  'legacy bucket support (recognized source)': STORAGE_LEGACY_SUPPORT,
  'storage selection scope': STORAGE_SCOPE,
  // API process startup environment
  'AWS_S3_BUCKET (API process startup environment)': PRESENCE,
  'S3_PRIMARY_BUCKET (API process startup environment)': PRESENCE,
  'S3_ASSET_BUCKET (API process startup environment)': PRESENCE,
  'S3_LEGACY_ASSET_BUCKETS (API process startup environment)': PRESENCE,
  'established storage consumer (API process startup environment)': STORAGE_CONSUMER,
  'shared resolver selection (API process startup environment)': STORAGE_SELECTION_SHARED,
  'asset catalog selection (API process startup environment)': STORAGE_SELECTION_CATALOG,
  'asset catalog built-in default (API process startup environment)': STORAGE_DEFAULT,
  'storage selection comparison (API process startup environment)': STORAGE_COMPARISON,
  'legacy bucket entries (API process startup environment)': STORAGE_LEGACY_ENTRIES,
  // generation worker process startup environment
  'AWS_S3_BUCKET (generation worker process startup environment)': PRESENCE,
  'S3_PRIMARY_BUCKET (generation worker process startup environment)': PRESENCE,
  'S3_ASSET_BUCKET (generation worker process startup environment)': PRESENCE,
  'S3_LEGACY_ASSET_BUCKETS (generation worker process startup environment)': PRESENCE,
  'established storage consumer (generation worker process startup environment)': STORAGE_CONSUMER,
  'shared resolver selection (generation worker process startup environment)': STORAGE_SELECTION_SHARED,
  'asset catalog selection (generation worker process startup environment)': STORAGE_SELECTION_CATALOG,
  'asset catalog built-in default (generation worker process startup environment)': STORAGE_DEFAULT,
  'storage selection comparison (generation worker process startup environment)': STORAGE_COMPARISON,
  'legacy bucket entries (generation worker process startup environment)': STORAGE_LEGACY_ENTRIES,
  // voice worker process startup environment
  'AWS_S3_BUCKET (voice worker process startup environment)': PRESENCE,
  'S3_PRIMARY_BUCKET (voice worker process startup environment)': PRESENCE,
  'S3_ASSET_BUCKET (voice worker process startup environment)': PRESENCE,
  'S3_LEGACY_ASSET_BUCKETS (voice worker process startup environment)': PRESENCE,
  'established storage consumer (voice worker process startup environment)': STORAGE_CONSUMER,
  'shared resolver selection (voice worker process startup environment)': STORAGE_SELECTION_SHARED,
  'asset catalog selection (voice worker process startup environment)': STORAGE_SELECTION_CATALOG,
  'asset catalog built-in default (voice worker process startup environment)': STORAGE_DEFAULT,
  'storage selection comparison (voice worker process startup environment)': STORAGE_COMPARISON,
  'legacy bucket entries (voice worker process startup environment)': STORAGE_LEGACY_ENTRIES,
  'generation worker storage environment': NOT_ESTABLISHED,
  'voice worker storage environment': NOT_ESTABLISHED,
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

// ---------------------------------------------------------------------------
// Which media resolution policy the deployed application implements.
//
// THE BOUNDARY. This diagnostic never requires, imports, evaluates or runs
// anything from the application checkout. It reads a fixed, small list of
// policy-defining files as BYTES, inside a byte ceiling, and compares their
// SHA-256 against a short list of identities it knows. Bytes are hashed and
// discarded; nothing read is ever parsed as code, matched for markers in
// comments, or printed.
//
// Why identity and not markers: a consumer file can keep `configureFluentFfmpeg`
// or `resolveFfmpegPath` while the resolver underneath changes completely, and
// those names also occur in comments and in code that never runs. An exact
// identity cannot be satisfied by a comment. The cost is that a future change
// to any of these four files makes the policy "unsupported" until an identity
// is added here - which is the honest answer, and the offline drift test
// (diagnostics-readiness.test.js) fails loudly so it is never a surprise in
// production.
//
// What this does NOT establish, ever: the code a running process has already
// loaded. A checkout can change after a process started, and pm2 does not
// reload a module on a file change. The report says so in its own scope line.
// ---------------------------------------------------------------------------

/** The only files whose bytes decide the verdict, relative to the app dir. */
const POLICY_SOURCES = Object.freeze([
  'src/services/ffmpegPaths.js',
  'src/services/ffmpegService.js',
  'src/services/postProcessingService.js',
  'src/services/VideoProcessingService.js',
]);

/** Byte ceilings. A file past its ceiling is never read, only rejected. */
const POLICY_LIMITS = Object.freeze({
  perFileBytes: 64 * 1024,
  aggregateBytes: 256 * 1024,
});

/**
 * sha256(file bytes) -> { source, policy }.
 *
 *   pre-correction  src/services/{ffmpegService,postProcessingService,
 *                   VideoProcessingService}.js as they stood from
 *                   04577ef8 (2026-10-16) to the T1 merge, which is the range
 *                   containing the revision last measured as deployed. All
 *                   three files are byte-identical across that range.
 *   shared policy   the same three files, plus ffmpegPaths.js, as merged by
 *                   PR #4050 (a71c37b0f).
 *
 * Kept short on purpose: this is a handful of known identities, not a registry
 * of every commit. An identity absent from here is "unsupported".
 */
const POLICY_IDENTITIES = Object.freeze({
  // pre-correction
  '0806f50d268ba6223e7e35962ccc90d86ed2a7fa98475d681f2e170b402a26cb':
    Object.freeze({ source: 'src/services/ffmpegService.js', policy: 'pre-correction' }),
  '7711aa02889295356a590e4fe85b90ea19964f995b38a4cdad69f3c0423fea06':
    Object.freeze({ source: 'src/services/postProcessingService.js', policy: 'pre-correction' }),
  '970e92c3598e012b886e7b0528c0f75806b0a7bff905f81a0f64d04be56ae2d1':
    Object.freeze({ source: 'src/services/VideoProcessingService.js', policy: 'pre-correction' }),
  // shared policy
  '119bb6cf404fff3ddc45cd2df8687bbb7d8767b1e0fe8ef4a33ee4a8cca9fe1c':
    Object.freeze({ source: 'src/services/ffmpegPaths.js', policy: 'shared policy' }),
  'ae5c8ef5ca485e674c9cc8216df68b4e1271b986e9b27391dbbb2e78a04f3f84':
    Object.freeze({ source: 'src/services/ffmpegService.js', policy: 'shared policy' }),
  '212a035da7f8d0b96a59569e27c3a7ab9ffb646291d35dc989a47f6c6a04899f':
    Object.freeze({ source: 'src/services/postProcessingService.js', policy: 'shared policy' }),
  'f1f0c8cc9e799cca6c116c089b2c66a5f8b8b8366dea2fdeada14865b3108d89':
    Object.freeze({ source: 'src/services/VideoProcessingService.js', policy: 'shared policy' }),
});

/**
 * Which of POLICY_SOURCES each policy expects to be PRESENT. Presence alone
 * never establishes a policy - the three consumer identities do that - but a
 * file set that contradicts the identities is "mixed or inconsistent" rather
 * than an established verdict. In particular, pre-correction is NOT inferred
 * from ffmpegPaths.js being absent.
 */
const POLICY_FILE_SETS = Object.freeze({
  'pre-correction': Object.freeze({ 'src/services/ffmpegPaths.js': false }),
  'shared policy': Object.freeze({ 'src/services/ffmpegPaths.js': true }),
});

// ---------------------------------------------------------------------------
// Diagnostic A: storage configuration
//
// SCOPE, stated once. This describes TWO resolvers and nothing else:
//
//   src/services/assetBucket.js   the shared resolver twelve modules import
//   src/services/AssetService.js  the asset catalog's own resolution
//
// Every other storage consumer in the tree belongs to the repository
// inventory, not to this runtime diagnostic. Nothing here establishes that all
// storage consumers agree, and nothing here is a second storage configuration
// authority: the application remains the only thing that selects a bucket.
// ---------------------------------------------------------------------------

const STORAGE_SOURCES = Object.freeze([
  'src/services/assetBucket.js',
  'src/services/AssetService.js',
]);

/**
 * Byte ceilings for the storage reads, and the COMBINED ceiling across
 * Diagnostic C and Diagnostic A. Two separately bounded reads do not by
 * themselves bound their sum, so the sum is declared here and asserted by a
 * test rather than assumed.
 */
const STORAGE_LIMITS = Object.freeze({
  perFileBytes: 64 * 1024,
  aggregateBytes: 128 * 1024,
});

const COMBINED_SOURCE_LIMITS = Object.freeze({
  files: POLICY_SOURCES.length + STORAGE_SOURCES.length,
  aggregateBytes: POLICY_LIMITS.aggregateBytes + STORAGE_LIMITS.aggregateBytes,
});

/**
 * sha256(file bytes) -> { source, policy }.
 *
 * SEVEN source identities, THREE policies. The asset catalog's four recognized
 * revisions carry the SAME resolution semantics, so all four map to one
 * policy: recognized source from different revisions is not a policy conflict
 * when the measured semantics are identical. Source-file identity and policy
 * identity are deliberately separate here.
 *
 *   assetBucket.js
 *     pre-legacy       b12526fe8 (26 lines) - the revision last measured as
 *                      deployed. No S3_LEGACY_ASSET_BUCKETS, no approved-bucket
 *                      list, no isApprovedBucket.
 *     legacy-capable   4d300ccd8 (58 lines) - the candidate. Same precedence;
 *                      adds legacy configuration and bucket approval.
 *     legacy-capable   the provenance revision (108 lines) - the SAME precedence
 *                      and the same legacy configuration and bucket approval;
 *                      the `||` chain became one selection function that also
 *                      records where the value came from. `if (value)` is the
 *                      same truthiness test, so no branch moved.
 *     legacy-capable   the shared-policy extraction (138 lines, Evoni,
 *                      2026-12-27, Route A) - the SAME precedence, the same
 *                      legacy parsing and the same approved set. The legacy
 *                      parse and the approved-set union became pure functions
 *                      over a supplied configuration object, and the module's
 *                      own constants are those functions applied to its ambient
 *                      configuration, so the values cannot diverge from them.
 *                      Measured, not asserted: a before/after comparison of
 *                      every pre-existing export across 19 synthetic
 *                      configurations was identical in all 19, and the
 *                      application's own suite passed unchanged. No branch
 *                      moved, nothing was normalized that was not normalized
 *                      before, and the approved set was not widened.
 *   AssetService.js
 *     asset catalog    b12526fe8 (1,482 lines), 4d300ccd8 (1,717 lines), the
 *                      reference-validator extraction (1,537 lines), which moved
 *                      stored-reference classification out to assetReference.js,
 *                      and the provenance revision (1,614 lines), which made the
 *                      bucket expression one selection function that records its
 *                      own provenance and added a sanitized report method.
 *                      The files differ; the bucket precedence does not. Neither
 *                      change moved selection logic, so assetReference.js is
 *                      deliberately NOT in STORAGE_SOURCES: this diagnostic
 *                      recognizes bucket SELECTION, and selection stayed here.
 *
 * EIGHT source identities, THREE policies: a new revision of a recognized file
 * whose measured selection semantics are unchanged joins its existing policy
 * rather than creating one.
 *
 * An identity absent from here is "unsupported", never "absent" and never a
 * guessed policy.
 */
const STORAGE_IDENTITIES = Object.freeze({
  'eb2129e7b35439b46d04eb533a870ad833eadc9e214c4ff7572f2937cd8389bf':
    Object.freeze({ source: 'src/services/assetBucket.js', policy: 'pre-legacy' }),
  'a0a58470951c49cc612e0da1889715f7425a8b6bae733239572d9a6e3f3fd7f8':
    Object.freeze({ source: 'src/services/assetBucket.js', policy: 'legacy-capable' }),
  '2f5fee9ccaf79c0015ee827ff01ac42731290d462a93e60532bacbbe14bd42a7':
    Object.freeze({ source: 'src/services/AssetService.js', policy: 'asset catalog' }),
  'ff8f79775cae077eed8bdde237c7864b1b891662f2e97acd8002df775cf28b8c':
    Object.freeze({ source: 'src/services/AssetService.js', policy: 'asset catalog' }),
  'd65685f6d0dbd7b50140d6ebaa78a4dcedeb92f892588e1ff59a5ee54d228b74':
    Object.freeze({ source: 'src/services/AssetService.js', policy: 'asset catalog' }),
  'a922f5d7e359f7827dcfce45311afdbd7ffe4ce3d63bac53a1ad920faed44953':
    Object.freeze({ source: 'src/services/assetBucket.js', policy: 'legacy-capable' }),
  '8b86eadc375bf9d9debb8bb9780bad8ecc081b828b7d27ea19c97c21432ecd68':
    Object.freeze({ source: 'src/services/AssetService.js', policy: 'asset catalog' }),
  'a8d6f29d005207c872fa5466b973918b6633495a3d1377b07d8fb5d9704b5d24':
    Object.freeze({ source: 'src/services/assetBucket.js', policy: 'legacy-capable' }),
});

/**
 * The resolution semantics of each recognized policy, DECLARED as data so the
 * report can describe application source it must never load.
 *
 * The precedence lists are the application's own `||` chains in order. They are
 * applied with JavaScript's own truthiness and NOTHING else: no trim, no
 * lowercase, no normalization and no bucket-name validation, because the
 * recognized application source does none of those when it selects. A value of
 * " " is truthy there and is truthy here. Diagnostic validation and application
 * selection are different concepts, and conflating them would make the
 * diagnostic describe a bucket the application would not choose.
 *
 * `catalogDefault` is source text from this repository, held here ONLY so the
 * two selections can be compared inside this process. It is never printed,
 * never hashed into output and never returned in diagnostic facts.
 */
const STORAGE_POLICY = Object.freeze({
  'pre-legacy': Object.freeze({
    sharedOrder: Object.freeze(['AWS_S3_BUCKET', 'S3_PRIMARY_BUCKET', 'S3_ASSET_BUCKET']),
    sharedDefault: null,
    legacy: false,
  }),
  'legacy-capable': Object.freeze({
    sharedOrder: Object.freeze(['AWS_S3_BUCKET', 'S3_PRIMARY_BUCKET', 'S3_ASSET_BUCKET']),
    sharedDefault: null,
    legacy: true,
  }),
  'asset catalog': Object.freeze({
    catalogOrder: Object.freeze(['AWS_S3_BUCKET', 'S3_ASSET_BUCKET']),
    catalogDefault: 'episode-metadata-assets-dev',
  }),
});

/**
 * Which processes are ESTABLISHED consumers of each resolver, from the
 * repository's own require graph. Drift-tested offline against that graph; no
 * application module is loaded to produce it.
 *
 *   API            both. Twelve modules import assetBucket; routes/assets.js
 *                  imports AssetService, and app.js mounts it.
 *   generation     neither. start.js loads videoRenderer and
 *                  sceneGenerationWorker; neither reaches either resolver.
 *   voice          the shared resolver only, through
 *                  voiceFootageExtract -> rawClipMedia -> assetBucket.
 *
 * A process that is not a consumer still gets a comparison, because its
 * startup environment is still evidence about compatibility - but the report
 * says it is not that process's storage selection.
 */
const STORAGE_CONSUMERS = Object.freeze({
  api: 'both resolvers',
  generation: 'neither resolver',
  voice: 'shared resolver only',
});

/** The one sentence every storage selection line is scoped by. */
const STORAGE_SELECTION_SCOPE = 'recognized application source applied to observed '
  + 'process startup environments, not module-initialization or in-memory configuration';

/**
 * The media executable policy, DECLARED here as data so the report can describe
 * a deployed application it must not load.
 *
 * This is a diagnostic-only description, not a second configuration authority:
 * nothing here configures, initializes or influences application media
 * processing, and the application remains the only thing that chooses an
 * executable. The offline drift test drives the REAL resolver
 * (src/services/ffmpegPaths.js) and the real pre-correction source and asserts
 * this table still describes their behaviour, exactly as the storage
 * THRESHOLDS above are asserted against their own source files.
 *
 * Per service:
 *   honoursOverride  does the service consult FFMPEG_PATH / FFPROBE_PATH
 *   projectLocal     is the default a path inside the application tree
 *   ffmpeg/ffprobe   the default for win32, linux and every other platform
 */
const POLICY_WINDOWS_FFMPEG = 'C:\\ffmpeg\\bin\\ffmpeg.exe';
const POLICY_WINDOWS_FFPROBE = 'C:\\ffmpeg\\bin\\ffprobe.exe';
const POLICY_LINUX_FFMPEG = '/usr/bin/ffmpeg';
const POLICY_LINUX_FFPROBE = '/usr/bin/ffprobe';

const SHARED_RULE = Object.freeze({
  honoursOverride: true,
  projectLocal: false,
  ffmpeg: Object.freeze({
    win32: POLICY_WINDOWS_FFMPEG, linux: POLICY_LINUX_FFMPEG, other: 'ffmpeg',
  }),
  ffprobe: Object.freeze({
    win32: POLICY_WINDOWS_FFPROBE, linux: POLICY_LINUX_FFPROBE, other: 'ffprobe',
  }),
});

const MEDIA_POLICY = Object.freeze({
  'pre-correction': Object.freeze({
    // One unconditional Windows default, on every platform.
    ffmpegService: Object.freeze({
      honoursOverride: true,
      projectLocal: false,
      ffmpeg: Object.freeze({
        win32: POLICY_WINDOWS_FFMPEG, linux: POLICY_WINDOWS_FFMPEG, other: POLICY_WINDOWS_FFMPEG,
      }),
      ffprobe: Object.freeze({
        win32: POLICY_WINDOWS_FFPROBE, linux: POLICY_WINDOWS_FFPROBE, other: POLICY_WINDOWS_FFPROBE,
      }),
    }),
    // A two-way platform test, so every non-Windows platform gets /usr/bin.
    postProcessingService: Object.freeze({
      honoursOverride: true,
      projectLocal: false,
      ffmpeg: Object.freeze({
        win32: POLICY_WINDOWS_FFMPEG, linux: POLICY_LINUX_FFMPEG, other: POLICY_LINUX_FFMPEG,
      }),
      ffprobe: Object.freeze({
        win32: POLICY_WINDOWS_FFPROBE, linux: POLICY_LINUX_FFPROBE, other: POLICY_LINUX_FFPROBE,
      }),
    }),
    // A path inside the application tree, chosen unconditionally: the override
    // is NOT consulted, and no fallback is implemented. The source comment
    // claims one; the code does not. The diagnostic follows the code.
    VideoProcessingService: Object.freeze({
      honoursOverride: false,
      projectLocal: true,
      ffmpeg: Object.freeze({ win32: 'bin/ffmpeg.exe', linux: 'bin/ffmpeg.exe', other: 'bin/ffmpeg.exe' }),
      ffprobe: Object.freeze({ win32: 'bin/ffprobe.exe', linux: 'bin/ffprobe.exe', other: 'bin/ffprobe.exe' }),
    }),
  }),
  'shared policy': Object.freeze({
    ffmpegService: SHARED_RULE,
    postProcessingService: SHARED_RULE,
    VideoProcessingService: SHARED_RULE,
  }),
});

/** A relative path this diagnostic is willing to anchor a walk through. */
function safeRelative(relative) {
  if (typeof relative !== 'string' || relative === '' || relative.startsWith('/')) return false;
  const parts = relative.split('/');
  return parts.every((part) => part !== '' && part !== '.' && part !== '..');
}

/**
 * The guard both anchored readers share: an absolute application directory, a
 * relative path with no symlink-bait component, an io that can do the anchored
 * call at all, and one mapping from its answer to a state. Only a definite
 * missing path is an absence; a refused symlink, a non-regular file and an io
 * that throws are all "could not tell".
 */
function anchored(appDir, relative, io, method, args, use) {
  if (typeof appDir !== 'string' || !appDir.startsWith('/')) return { state: 'unknown' };
  if (!safeRelative(relative)) return { state: 'unknown' };
  if (typeof io[method] !== 'function') return { state: 'unknown' };
  let out;
  try {
    out = io[method](appDir.replace(/\/+$/, ''), relative, ...args);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return { state: 'absent' };
    return { state: 'unknown' };
  }
  if (!out) return { state: 'unknown' };
  if (out.kind === 'absent') return { state: 'absent' };
  if (out.kind !== 'file') return { state: 'unknown' };
  return use(out);
}

/**
 * One policy-source file, as bytes, within its ceiling - or a reason it is not
 * available. The walk is anchored to the application directory's descriptor
 * (see openWalk), so no component below the root may be a symlink and no later
 * swap of one can redirect it. Nothing is read from a non-regular file, nothing
 * past the ceiling, and every descriptor is closed on every path.
 *
 *   { state: 'bytes', bytes, id }  read in full, identity unchanged while read
 *   { state: 'absent' }            definitely not there (ENOENT / ENOTDIR)
 *   { state: 'unknown' }           anything else: a symlinked component, a
 *                                  non-regular file, over the ceiling, changed
 *                                  or truncated during the read, unreadable, or
 *                                  an io that cannot do an anchored read
 */
function readPolicySource(appDir, relative, io, maxBytes) {
  return anchored(appDir, relative, io, 'openReadAt', [maxBytes], (out) => (
    out.bytes ? { state: 'bytes', bytes: out.bytes, id: out.id || null } : { state: 'unknown' }
  ));
}

/** The same identity, taken again without reading. */
function statPolicySource(appDir, relative, io) {
  return anchored(appDir, relative, io, 'statAt', [], (out) => (
    out.id ? { state: 'id', id: out.id } : { state: 'unknown' }
  ));
}

/** Two file identities refer to the same bytes, as far as the kernel says. */
function sameId(a, b) {
  return !!a && !!b && a.dev === b.dev && a.ino === b.ino
    && a.size === b.size && a.mtimeMs === b.mtimeMs;
}

/**
 * The verdict, and the per-file evidence behind it. Nothing read is printed:
 * the caller gets a word from POLICY and nothing else reaches the report.
 */
function recognizeMediaPolicy(appDir, io, limits = POLICY_LIMITS) {
  if (typeof io.hash !== 'function') return { policy: 'unknown', files: {} };
  const files = {};
  const ids = {};
  let budget = limits.aggregateBytes;
  let unreadable = false;
  let unsupported = false;
  const claimed = new Set();
  const present = {};

  // The application root's own identity, taken before and compared after. A
  // root re-pointed mid-inspection does not move a descriptor already held, but
  // it does mean the four files no longer describe one checkout, so the whole
  // observation degrades rather than any part of it being reported.
  let rootBefore = null;
  if (typeof io.rootId === 'function') {
    try { rootBefore = io.rootId(appDir); } catch { rootBefore = null; }
  }

  for (const relative of POLICY_SOURCES) {
    const allowance = Math.min(limits.perFileBytes, Math.max(budget, 0));
    if (allowance <= 0) { files[relative] = 'unknown'; unreadable = true; present[relative] = null; continue; }
    const read = readPolicySource(appDir, relative, io, allowance);
    if (read.state === 'absent') { files[relative] = 'absent'; present[relative] = false; continue; }
    if (read.state !== 'bytes') { files[relative] = 'unknown'; unreadable = true; present[relative] = null; continue; }
    present[relative] = true;
    ids[relative] = read.id;
    budget -= read.bytes.length;
    let digest;
    try { digest = io.hash(read.bytes); } catch { digest = null; }
    const known = digest && Object.prototype.hasOwnProperty.call(POLICY_IDENTITIES, digest)
      ? POLICY_IDENTITIES[digest] : null;
    if (!known) { files[relative] = 'unsupported'; unsupported = true; continue; }
    if (known.source !== relative) {
      // A known file's bytes under another file's name is not a policy.
      files[relative] = 'inconsistent';
      claimed.add('__inconsistent__');
      continue;
    }
    files[relative] = known.policy;
    claimed.add(known.policy);
  }

  // WHOLE-OBSERVATION CONSISTENCY. A descriptor read is stable in itself, and
  // that is all the per-file check establishes: it does not say the four files
  // still describe one checkout once the last of them has been read. A second
  // identity-only pass (no bytes, no hashing) catches a source replaced, or
  // modified in place at the same size, after it was inspected and before the
  // rest were - the exact shape a deploy mid-inspection would produce.
  //
  // This is NOT an atomic snapshot. Nothing here freezes the tree; a change is
  // DETECTED after the fact and the verdict degrades to unknown. A change that
  // begins and completes between the two observations of the same file, with
  // the identity restored, would not be seen.
  let inconsistentDuringRead = false;
  for (const relative of Object.keys(ids)) {
    const again = statPolicySource(appDir, relative, io);
    if (again.state !== 'id' || !sameId(ids[relative], again.id)) {
      files[relative] = 'unknown';
      inconsistentDuringRead = true;
    }
  }
  if (typeof io.rootId === 'function') {
    let rootAfter = null;
    try { rootAfter = io.rootId(appDir); } catch { rootAfter = null; }
    const rootSame = !!rootBefore && !!rootAfter
      && rootBefore.dev === rootAfter.dev && rootBefore.ino === rootAfter.ino;
    if (!rootSame) inconsistentDuringRead = true;
  }
  if (inconsistentDuringRead) return { policy: 'unknown', files };

  if (claimed.has('__inconsistent__') || claimed.size > 1) return { policy: 'mixed or inconsistent', files };
  if (claimed.size === 1) {
    const [policy] = [...claimed];
    const expected = POLICY_FILE_SETS[policy] || {};
    for (const [relative, shouldExist] of Object.entries(expected)) {
      if (present[relative] === null) return { policy: 'unknown', files };
      if (present[relative] !== shouldExist) return { policy: 'mixed or inconsistent', files };
    }
    // Every consumer must agree before a policy is established; one that could
    // not be read, or is not recognized, keeps the verdict off "established".
    if (unsupported) return { policy: 'unsupported', files };
    if (unreadable) return { policy: 'unknown', files };
    return { policy: `established, ${policy}`, files };
  }
  if (unsupported) return { policy: 'unsupported', files };
  return { policy: 'unknown', files };
}

/**
 * Recognizes which storage resolver source is deployed, by the same bounded,
 * descriptor-anchored mechanism Diagnostic C uses. No second filesystem reader
 * is introduced: readPolicySource / statPolicySource / sameId / io.rootId are
 * the merged ones, with their safeguards and their accepted limitations.
 *
 * Returns per-resolver verdicts, NOT one combined policy name. The two
 * resolvers are independent code: the asset catalog's semantics are the same in
 * both recognized revisions, so pairing its older source with the candidate
 * shared resolver is a revision difference and not a policy conflict. A single
 * claimed-policy set would have had to call that "mixed".
 *
 *   shared   'recognized, legacy-capable' | 'recognized, pre-legacy'
 *            | 'unsupported' | 'absent' | 'unknown'
 *   catalog  'recognized' | 'unsupported' | 'absent' | 'unknown'
 *   scope    'both resolvers recognized' | 'one resolver recognized'
 *            | 'no resolver recognized' | 'inconsistent during observation'
 *            | 'unknown'
 *
 * This is NOT an atomic snapshot and says nothing about loaded modules.
 */
function recognizeStoragePolicy(appDir, io, limits = STORAGE_LIMITS) {
  const unknown = {
    shared: 'unknown',
    catalog: 'unknown',
    scope: 'unknown',
    sharedPolicy: null,
    catalogRecognized: false,
    bytes: 0,
    reads: 0,
  };
  if (!io || typeof io.hash !== 'function') return unknown;

  const state = {};
  const ids = {};
  let budget = limits.aggregateBytes;
  let bytesRead = 0;
  let reads = 0;

  let rootBefore = null;
  if (typeof io.rootId === 'function') {
    try { rootBefore = io.rootId(appDir); } catch { rootBefore = null; }
  }

  for (const relative of STORAGE_SOURCES) {
    const allowance = Math.min(limits.perFileBytes, Math.max(budget, 0));
    if (allowance <= 0) { state[relative] = { kind: 'unknown' }; continue; }
    const read = readPolicySource(appDir, relative, io, allowance);
    if (read.state === 'absent') { state[relative] = { kind: 'absent' }; continue; }
    if (read.state !== 'bytes') { state[relative] = { kind: 'unknown' }; continue; }
    reads += 1;
    bytesRead += read.bytes.length;
    budget -= read.bytes.length;
    ids[relative] = read.id;
    let digest;
    try { digest = io.hash(read.bytes); } catch { digest = null; }
    const known = digest && Object.prototype.hasOwnProperty.call(STORAGE_IDENTITIES, digest)
      ? STORAGE_IDENTITIES[digest] : null;
    if (!known) { state[relative] = { kind: 'unsupported' }; continue; }
    if (known.source !== relative) {
      // One recognized file's bytes under the other's name is not a policy.
      state[relative] = { kind: 'inconsistent' };
      continue;
    }
    state[relative] = { kind: 'recognized', policy: known.policy };
  }

  // WHOLE-OBSERVATION CONSISTENCY, the merged mechanism: a second identity-only
  // pass, no bytes and no hashing, so a source replaced - or modified in place
  // at the same size - after it was inspected and before the other was degrades
  // the WHOLE observation instead of leaving one stale line standing. A change
  // that begins and completes between the two observations of the same file,
  // with the identity restored, would not be seen.
  let inconsistentDuringRead = false;
  for (const relative of Object.keys(ids)) {
    const again = statPolicySource(appDir, relative, io);
    if (again.state !== 'id' || !sameId(ids[relative], again.id)) inconsistentDuringRead = true;
  }
  if (typeof io.rootId === 'function') {
    let rootAfter = null;
    try { rootAfter = io.rootId(appDir); } catch { rootAfter = null; }
    const rootSame = !!rootBefore && !!rootAfter
      && rootBefore.dev === rootAfter.dev && rootBefore.ino === rootAfter.ino;
    if (!rootSame) inconsistentDuringRead = true;
  }
  if (inconsistentDuringRead) {
    return {
      shared: 'unknown',
      catalog: 'unknown',
      scope: 'inconsistent during observation',
      sharedPolicy: null,
      catalogRecognized: false,
      bytes: bytesRead,
      reads,
    };
  }

  const sharedState = state['src/services/assetBucket.js'] || { kind: 'unknown' };
  const catalogState = state['src/services/AssetService.js'] || { kind: 'unknown' };

  // 'inconsistent' is a recognition failure, not an absence: it reports as
  // unsupported, which is the "this is not a policy I can speak for" answer,
  // and is kept distinct from unknown, which is "I could not look".
  const sharedVerdict = sharedState.kind === 'recognized'
    ? `recognized, ${sharedState.policy}`
    : (sharedState.kind === 'inconsistent' ? 'unsupported' : sharedState.kind);
  const catalogVerdict = catalogState.kind === 'recognized'
    ? 'recognized'
    : (catalogState.kind === 'inconsistent' ? 'unsupported' : catalogState.kind);

  const recognizedCount = (sharedState.kind === 'recognized' ? 1 : 0)
    + (catalogState.kind === 'recognized' ? 1 : 0);
  // A partial observation is never dressed up as an established revision.
  let scope;
  if (recognizedCount === 2) scope = 'both resolvers recognized';
  else if (recognizedCount === 1) scope = 'one resolver recognized';
  else if (sharedState.kind === 'unknown' || catalogState.kind === 'unknown') scope = 'unknown';
  else scope = 'no resolver recognized';

  return {
    shared: sharedVerdict,
    catalog: catalogVerdict,
    scope,
    sharedPolicy: sharedState.kind === 'recognized' ? sharedState.policy : null,
    catalogRecognized: catalogState.kind === 'recognized',
    bytes: bytesRead,
    reads,
  };
}

/**
 * Applies one recognized precedence chain to one environment, exactly as the
 * application's `||` does: the first name whose value is present and not the
 * empty string wins, with no trim, no lowercase and no validation. Whitespace
 * is truthy in JavaScript, so whitespace wins here too.
 *
 * Returns { value, from } where `from` is 'variable', 'default' or null. The
 * value is for internal comparison only; no caller may return or print it.
 */
function selectBucket(order, env, fallback) {
  if (!env || typeof env !== 'object') return { value: null, from: null };
  for (const name of order || []) {
    if (!Object.prototype.hasOwnProperty.call(env, name)) continue;
    const raw = env[name];
    if (raw === undefined) continue;
    const str = String(raw);
    if (str === '') continue;
    return { value: str, from: 'variable' };
  }
  if (typeof fallback === 'string' && fallback !== '') return { value: fallback, from: 'default' };
  return { value: null, from: null };
}

/**
 * The recognized legacy parser's own semantics - split on commas, trim, lower
 * case, drop the empties - reporting the COUNT only. A set variable is not a
 * nonempty list: " , , " is `set` and parses to nothing. A nonempty list is
 * not a list of valid bucket names either, and nothing here claims it is.
 */
function parseLegacyEntries(raw) {
  if (raw === undefined || raw === null) return 0;
  return String(raw)
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean)
    .length;
}

/**
 * Compares the two hypothetical selections within ONE startup environment.
 *
 * "both unset" is deliberately not a possible answer: a recognized asset
 * catalog policy always ends in a nonempty built-in default, so it always
 * selects something. Whether that something was the default is a SEPARATE line,
 * so "same selected value" can never conceal a default selection, and
 * "different selected values" can never conceal missing configuration.
 */
function classifyStorageComparison(shared, catalog) {
  if (!shared || !catalog) return 'unknown';
  if (shared.value === null && catalog.value === null) return 'unknown';
  if (shared.value === null) return 'shared resolver has no selection while the catalog selects a value';
  if (catalog.value === null) return 'unknown';
  return shared.value === catalog.value ? 'same selected value' : 'different selected values';
}

/**
 * What the recognized policy makes one service resolve for one program, BEFORE
 * anything is examined on disk.
 *
 *   { kind: 'override' }                   the variable names the executable
 *   { kind: 'absolute', path }             a fixed absolute path
 *   { kind: 'windows', path }              a Windows path
 *   { kind: 'bare', name }                 searched for on the process's PATH
 *   { kind: 'project-local', relative }    a path inside the application tree
 *   { kind: 'unknown' }                    no recognized policy to speak from
 */
function mediaTarget({ policy, service, program, envValue, platform }) {
  const table = MEDIA_POLICY[String(policy || '').replace(/^established, /, '')];
  const rule = table ? table[service] : null;
  if (!rule || !rule[program]) return { kind: 'unknown' };
  if (rule.honoursOverride) {
    if (envValue === 'set') return { kind: 'override' };
    if (envValue === 'unknown') return { kind: 'unknown' };
  }
  const key = platform === 'win32' ? 'win32' : (platform === 'linux' ? 'linux' : 'other');
  if (platform !== 'win32' && platform !== 'linux' && platform !== 'darwin'
    && platform !== 'freebsd' && platform !== 'openbsd' && platform !== 'sunos'
    && platform !== 'aix' && platform !== 'android') {
    return { kind: 'unknown' };
  }
  const value = rule[program][key];
  if (rule.projectLocal) return { kind: 'project-local', relative: value };
  if (/^[A-Za-z]:\\/.test(value)) return { kind: 'windows', path: value };
  if (value.startsWith('/')) return { kind: 'absolute', path: value };
  return { kind: 'bare', name: value };
}

/**
 * One RESOLUTION word for one target. Stats and PATH searches only; nothing is
 * ever run, and an override is never quietly replaced by something else.
 */
function classifyMediaTarget(target, { platform, stat, search, appDir }) {
  if (!target || target.kind === 'unknown') return 'unknown';
  if (target.kind === 'project-local') {
    if (typeof appDir !== 'string' || !appDir.startsWith('/')) return 'unknown';
    const state = stat(`${appDir.replace(/\/+$/, '')}/${target.relative}`);
    if (state === 'executable') return 'project-local path selected, executable';
    if (state === 'present') return 'project-local path selected, not executable';
    if (state === 'absent') return 'project-local path selected, missing';
    return 'unknown';
  }
  if (target.kind === 'override') {
    return classifyMediaResolution({ envValue: 'set', platform, stat, onPath: search });
  }
  if (target.kind === 'windows') {
    return classifyMediaResolution({
      envValue: 'absent', fallback: target.path, platform, stat, onPath: search,
    });
  }
  if (target.kind === 'bare') {
    return classifyMediaResolution({
      envValue: 'absent', fallback: target.name, platform, stat, onPath: search, fallbackIsBareName: true,
    });
  }
  return classifyMediaResolution({
    envValue: 'absent', fallback: target.path, platform, stat, onPath: search,
  });
}

/**
 * The ffmpeg call sites, one line per PROGRAM per site.
 *
 * `variable` is the one the site actually reads - episodeEditService reads
 * FFPROBE_PATH and resolves ffprobe, which a single ffmpeg line cannot say -
 * and `program` is what it resolves. `service` names an entry in MEDIA_POLICY
 * for the three sites whose default changed with T1; the four direct-spawn
 * sites take a bare name in both policies, so they need no policy entry.
 */
const MEDIA_SITES = Object.freeze([
  { label: 'rawClipMedia ffmpeg resolution', program: 'ffmpeg', variable: 'FFMPEG_PATH', bare: 'ffmpeg' },
  { label: 'rawClipMedia ffprobe resolution', program: 'ffprobe', variable: 'FFPROBE_PATH', bare: 'ffprobe' },
  { label: 'rawClipMultipart ffmpeg resolution', program: 'ffmpeg', variable: 'FFMPEG_PATH', bare: 'ffmpeg' },
  { label: 'rawClipMultipart ffprobe resolution', program: 'ffprobe', variable: 'FFPROBE_PATH', bare: 'ffprobe' },
  { label: 'episodeEditService ffprobe resolution', program: 'ffprobe', variable: 'FFPROBE_PATH', bare: 'ffprobe' },
  { label: 'postProcessingService ffmpeg resolution', program: 'ffmpeg', variable: 'FFMPEG_PATH', service: 'postProcessingService' },
  { label: 'postProcessingService ffprobe resolution', program: 'ffprobe', variable: 'FFPROBE_PATH', service: 'postProcessingService' },
  { label: 'ffmpegService ffmpeg resolution', program: 'ffmpeg', variable: 'FFMPEG_PATH', service: 'ffmpegService' },
  { label: 'ffmpegService ffprobe resolution', program: 'ffprobe', variable: 'FFPROBE_PATH', service: 'ffmpegService' },
  { label: 'VideoProcessingService ffmpeg resolution', program: 'ffmpeg', variable: 'FFMPEG_PATH', service: 'VideoProcessingService' },
  // MEASURED: both recognized policies ASSIGN an ffprobe path here and neither
  // EXECUTES it - every call site runs this.ffmpegPath. The line describes a
  // resolved path, which is what "resolution" means throughout this section;
  // it is not a claim that the service runs ffprobe.
  { label: 'VideoProcessingService ffprobe resolution', program: 'ffprobe', variable: 'FFPROBE_PATH', service: 'VideoProcessingService' },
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
    const shellOnPath = f.onPath || (() => ({ path: null, certain: false }));
    const platform = f.platform || 'unknown';
    const policy = f.mediaPolicy || 'unknown';

    // THE PATH DISTINCTION. A bare name is resolved against the APPLICATION's
    // own startup PATH. When that is not observable the answer is unknown: the
    // diagnostic shell's PATH is a different search and is never put in its
    // place. f.appOnPath is null exactly when the API startup PATH is unknown.
    const appOnPath = f.appOnPath || null;
    const search = appOnPath || (() => ({ path: null, certain: false }));
    const searchScope = appOnPath ? 'API process startup environment' : 'unknown';

    const onPathWord = (name) => {
      const r = shellOnPath(name);
      if (r.path) return 'yes';
      return r.certain ? 'no' : 'unknown';
    };
    const out = [
      // What the DIAGNOSTIC SHELL can see. This is the diagnostic's own reach,
      // not the application's, and the labels say so.
      line('ffmpeg on PATH (diagnostic shell)', onPathWord('ffmpeg')),
      line('ffmpeg probe trust', f.ffmpegTrust || 'unknown'),
      line('ffmpeg version', f.ffmpegVersion || 'unknown'),
      line('ffprobe on PATH (diagnostic shell)', onPathWord('ffprobe')),
      line('ffprobe probe trust', f.ffprobeTrust || 'unknown'),
      line('ffprobe version', f.ffprobeVersion || 'unknown'),
      line('version probe scope', 'diagnostic shell'),
      line('FFMPEG_PATH (API process startup environment)', apiPresence('FFMPEG_PATH')),
      line('FFPROBE_PATH (API process startup environment)', apiPresence('FFPROBE_PATH')),
      line('PATH (API process startup environment)', apiPresence('PATH')),
    ];
    // Each worker's OWN startup environment, read from that worker's own
    // process. Never inferred from the API's, and never from the other
    // worker's: they are separate processes started on separate decisions.
    const workerBlock = (env, which, why, fallbackWhy) => {
      if (env) {
        return [
          line(`FFMPEG_PATH (${which} worker process startup environment)`, classifyEnvValue(env, 'FFMPEG_PATH')),
          line(`FFPROBE_PATH (${which} worker process startup environment)`, classifyEnvValue(env, 'FFPROBE_PATH')),
          line(`PATH (${which} worker process startup environment)`, classifyEnvValue(env, 'PATH')),
        ];
      }
      return [line(`${which} worker process environment`, `not established (${why || fallbackWhy})`)];
    };
    out.push(
      ...workerBlock(workerEnv, 'generation', f.workerEnvWhy, 'no generation worker process observed'),
      ...workerBlock(f.voiceWorkerEnv || null, 'voice', f.voiceWorkerEnvWhy, 'no voice worker process observed'),
    );
    out.push(
      line('FFMPEG_PATH (diagnostic shell)', classifyEnvValue(shellEnv, 'FFMPEG_PATH')),
      line('FFPROBE_PATH (diagnostic shell)', classifyEnvValue(shellEnv, 'FFPROBE_PATH')),
      line('PATH (diagnostic shell)', classifyEnvValue(shellEnv, 'PATH')),
      line('FFMPEG_PATH (declared in ecosystem.config.js)', f.ecosystemFfmpeg || 'unknown'),
      line('deployed media policy', policy),
      line('media policy scope',
        "recognized application source files, not the running process's loaded modules"),
      line('application executable search scope', searchScope),
    );
    for (const site of MEDIA_SITES) {
      const envValue = apiPresence(site.variable);
      const target = site.service
        ? mediaTarget({ policy, service: site.service, program: site.program, envValue, platform })
        : bareTarget(envValue, site.bare);
      out.push(line(site.label, classifyMediaTarget(target, {
        platform, stat: (pth) => stat(pth, site.variable), search, appDir: f.appDir,
      })));
    }
    return out;
  }, 'the media section could not be assembled');
}

/**
 * Diagnostic A's section.
 *
 * Six independent dimensions, never collapsed into one verdict:
 *
 *   A  which resolver source was recognized, and how much of the observation
 *      stands (three lines)
 *   B  the shared resolver's selection outcome
 *   C  the asset catalog's selection outcome
 *   D  whether the catalog's built-in default would be selected
 *   E  the comparison of B and C within the SAME startup environment
 *   F  legacy support, the legacy variable's presence, and the parsed count
 *
 * Every selection line is scoped by STORAGE_SELECTION_SCOPE: it is recognized
 * source applied to an observed STARTUP environment, which is not a
 * module-initialization value and not current in-memory configuration. For a
 * process that is not an established consumer of a resolver, the comparison is
 * compatibility evidence about that environment, not that process's storage
 * selection, and the consumer line says which.
 *
 * No bucket name, prefix, key, URL, account id, hostname or environment value
 * reaches this function's output: the selections are compared inside it and
 * only a category leaves. redact.js has no rule for bucket names, so nothing
 * here may rely on it.
 */
function renderStorage(facts) {
  return isolate(() => {
    const f = facts || {};
    const sp = f.storagePolicy || {};
    const sharedVerdict = sp.shared || 'unknown';
    const catalogVerdict = sp.catalog || 'unknown';
    const sharedPolicy = sp.sharedPolicy ? STORAGE_POLICY[sp.sharedPolicy] : null;
    const catalogPolicy = sp.catalogRecognized ? STORAGE_POLICY['asset catalog'] : null;

    const out = [
      line('shared resolver source', sharedVerdict),
      line('asset catalog source', catalogVerdict),
      line('storage observation scope', sp.scope || 'unknown'),
      line('legacy bucket support (recognized source)', (() => {
        if (!sharedPolicy) return 'unknown';
        return sharedPolicy.legacy ? 'supported' : 'not supported by this revision';
      })()),
      line('storage selection scope', STORAGE_SELECTION_SCOPE),
    ];

    // One block per process, from that process's OWN startup environment. A
    // worker's environment is never filled in from the API's, from the other
    // worker's or from the diagnostic shell's, and an environment that could
    // not be read is "unknown", never a variable reported as absent.
    const bodyFor = (env, scope, consumerKey) => {
      const presence = (n) => (env ? classifyEnvValue(env, n) : 'unknown');
      const sharedSel = sharedPolicy && env
        ? selectBucket(sharedPolicy.sharedOrder, env, sharedPolicy.sharedDefault) : null;
      const catalogSel = catalogPolicy && env
        ? selectBucket(catalogPolicy.catalogOrder, env, catalogPolicy.catalogDefault) : null;
      return [
        line(`AWS_S3_BUCKET (${scope})`, presence('AWS_S3_BUCKET')),
        line(`S3_PRIMARY_BUCKET (${scope})`, presence('S3_PRIMARY_BUCKET')),
        line(`S3_ASSET_BUCKET (${scope})`, presence('S3_ASSET_BUCKET')),
        line(`S3_LEGACY_ASSET_BUCKETS (${scope})`, presence('S3_LEGACY_ASSET_BUCKETS')),
        line(`established storage consumer (${scope})`, STORAGE_CONSUMERS[consumerKey] || 'unknown'),
        line(`shared resolver selection (${scope})`, (() => {
          if (!sharedSel) return 'unknown';
          return sharedSel.from === 'variable' ? 'a configured value' : 'no selection';
        })()),
        line(`asset catalog selection (${scope})`, (() => {
          if (!catalogSel) return 'unknown';
          if (catalogSel.from === 'variable') return 'a configured value';
          if (catalogSel.from === 'default') return 'its built-in default';
          return 'unknown';
        })()),
        // Kept separate from the comparison on purpose: a "same selected value"
        // verdict must not be able to hide the fact that the catalog got there
        // through its own development default.
        line(`asset catalog built-in default (${scope})`, (() => {
          if (!catalogSel) return 'unknown';
          return catalogSel.from === 'default' ? 'would be selected' : 'not reached';
        })()),
        line(`storage selection comparison (${scope})`, classifyStorageComparison(sharedSel, catalogSel)),
        line(`legacy bucket entries (${scope})`, (() => {
          if (!sharedPolicy) return 'unknown';
          if (!sharedPolicy.legacy) return 'not applicable, this revision has no parser';
          const p = presence('S3_LEGACY_ASSET_BUCKETS');
          if (p === 'unknown') return 'unknown';
          if (p !== 'set') return 'none parsed';
          return parseLegacyEntries(env.S3_LEGACY_ASSET_BUCKETS) > 0
            ? 'one or more parsed' : 'none parsed';
        })()),
      ];
    };

    out.push(...bodyFor(f.apiEnv || null, 'API process startup environment', 'api'));

    const workerBody = (env, which, consumerKey, why, fallbackWhy) => {
      if (env) return bodyFor(env, `${which} worker process startup environment`, consumerKey);
      return [line(`${which} worker storage environment`, `not established (${why || fallbackWhy})`)];
    };
    out.push(...workerBody(f.workerEnv || null, 'generation', 'generation',
      f.workerEnvWhy, 'no generation worker process observed'));
    out.push(...workerBody(f.voiceWorkerEnv || null, 'voice', 'voice',
      f.voiceWorkerEnvWhy, 'no voice worker process observed'));

    return out;
  }, 'the storage configuration section could not be assembled');
}

/**
 * The four direct-spawn sites: `process.env.<VAR> || '<bare name>'`, the same
 * in both recognized policies, so they are described without consulting the
 * policy table at all.
 */
function bareTarget(envValue, name) {
  if (envValue === 'set') return { kind: 'override' };
  if (envValue === 'unknown') return { kind: 'unknown' };
  return { kind: 'bare', name };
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
  const self = {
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
    // sha256 of a buffer. Hashing is pure computation on bytes already read;
    // nothing is executed, and the bytes are discarded straight afterwards.
    hash: (buf) => require('crypto').createHash('sha256').update(buf).digest('hex'),
    // ---- the policy-source read, anchored to the application directory ----
    //
    // MEASURED, and the reason this is not a path-based read: with
    // realpath(dirname) checked first and the final component opened with
    // O_NOFOLLOW, swapping an ANCESTOR directory for a symlink between the
    // check and the open still reads the attacker's file. O_NOFOLLOW protects
    // the last component only, and a pre-open realpath proves nothing about
    // the path at open time. Repeating the realpath would not close it either.
    //
    // So the walk is anchored to descriptors instead of re-resolved from the
    // path. Linux exposes an fd's directory as /proc/self/fd/<fd>, which makes
    // "open <name> relative to THIS directory" expressible without openat():
    //
    //   1. open the configured root by path, O_DIRECTORY. The root itself is
    //      taken on trust, as configuration (see the assumption below).
    //   2. open every intermediate component as /proc/self/fd/<parent>/<name>
    //      with O_DIRECTORY | O_NOFOLLOW, so a symlinked component fails
    //      (ELOOP or ENOTDIR) rather than redirecting the walk, and a later
    //      swap of that component cannot move a descriptor already held.
    //   3. open the final component the same way, plus O_NONBLOCK, so a FIFO
    //      in the file's place returns at once instead of blocking until a
    //      writer appears; fstat then rejects it as non-regular.
    //
    // ASSUMPTION, not a guarantee: the configured root path is trusted as
    // given, and /proc must be mounted. Everything below the root is anchored.
    openWalk: (appDir, relative, final) => {
      const fds = [];
      const take = (fd) => { fds.push(fd); return fd; };
      const definitelyGone = (err) => !!err && (err.code === 'ENOENT' || err.code === 'ENOTDIR');
      // O_NOFOLLOW reports a symlinked component as ELOOP or ENOTDIR, the same
      // codes a MISSING component gives. They are different answers - "I will
      // not follow this" versus "it is not there" - so the component is lstat'd
      // (through the parent's own descriptor, not the path) to tell them apart.
      // A symlink is never softened into an absence.
      const whyRefused = (parentFd, name) => {
        try {
          const st = fs.lstatSync(`/proc/self/fd/${parentFd}/${name}`);
          return st.isSymbolicLink() ? { kind: 'symlink' } : { kind: 'unreadable' };
        } catch (err) {
          return definitelyGone(err) ? { kind: 'absent' } : { kind: 'unreadable' };
        }
      };
      try {
        let parent;
        try {
          parent = take(fs.openSync(appDir, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY));
        } catch (err) {
          return definitelyGone(err) ? { kind: 'absent' } : { kind: 'unreadable' };
        }
        const parts = relative.split('/');
        const name = parts.pop();
        for (const part of parts) {
          try {
            parent = take(fs.openSync(`/proc/self/fd/${parent}/${part}`,
              fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW));
          } catch (err) {
            return whyRefused(parent, part);
          }
        }
        const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
        let fd;
        try {
          fd = take(fs.openSync(`/proc/self/fd/${parent}/${name}`, flags));
        } catch (err) {
          return whyRefused(parent, name);
        }
        return final(fd, fs);
      } finally {
        // Every descriptor, on success and on failure alike.
        for (const fd of fds.reverse()) { try { fs.closeSync(fd); } catch { /* already gone */ } }
      }
    },
    /** The root's own identity, so a root swapped mid-inspection is noticed. */
    rootId: (appDir) => {
      const st = fs.statSync(appDir);
      return { dev: st.dev, ino: st.ino };
    },
    /** Identity only - no read, no bytes. Used for the consistency re-check. */
    statAt: (appDir, relative) => self.openWalk(appDir, relative, (fd) => {
      const st = fs.fstatSync(fd);
      if (!st.isFile()) return { kind: 'nonregular' };
      return { kind: 'file', id: { dev: st.dev, ino: st.ino, size: st.size, mtimeMs: st.mtimeMs } };
    }),
    /**
     * Bounded bytes, with the identity they were read at.
     *   fstat first   a non-regular file, or one past the ceiling, is REJECTED
     *                 before a byte of it is read
     *   fstat again   size and identity re-checked on the SAME descriptor, so
     *                 a file appended to or truncated mid-read is reported
     */
    openReadAt: (appDir, relative, maxBytes) => self.openWalk(appDir, relative, (fd) => {
      const before = fs.fstatSync(fd);
      if (!before.isFile()) return { kind: 'nonregular' };
      if (before.size > maxBytes) return { kind: 'oversize' };
      const buf = Buffer.alloc(before.size);
      let read = 0;
      while (read < before.size) {
        const n = fs.readSync(fd, buf, read, before.size - read, read);
        if (n === 0) break;
        read += n;
      }
      const after = fs.fstatSync(fd);
      if (after.size !== before.size || after.ino !== before.ino
        || after.dev !== before.dev || after.mtimeMs !== before.mtimeMs) {
        return { kind: 'changed' };
      }
      if (read !== before.size) return { kind: 'truncated' };
      return {
        kind: 'file',
        bytes: buf,
        id: { dev: before.dev, ino: before.ino, size: before.size, mtimeMs: before.mtimeMs },
      };
    }),
  };
  return self;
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
function readProcEnviron(pid, io, expectInCmdline = 'node', probeRaw = null) {
  if (!Number.isInteger(pid) || pid <= 0) return { env: null, why: 'no pid in the inspected list' };
  const startAt = (() => {
    try { return parseStartTime(String(io.readFile(`${PROC}/${pid}/stat`))); } catch { return null; }
  })();
  if (!startAt) return { env: null, why: 'the process identity could not be established' };
  let env;
  let probe = false;
  try {
    const raw = io.readFile(`${PROC}/${pid}/environ`);
    // One read serves both. probeRaw lets a caller ask a yes/no question of the
    // bytes -- a relevant variable defined twice, which parseEnviron collapses --
    // before they are parsed. Its answer is coerced to a boolean, so the buffer
    // itself, and anything derived from it, cannot leave through this path.
    if (typeof probeRaw === 'function') probe = probeRaw(raw) === true;
    env = parseEnviron(raw);
  } catch {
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
  // The shape existing callers see is unchanged: `probe` appears only when a
  // caller asked for it.
  return probeRaw ? { env, why: null, probe } : { env, why: null };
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
    ? { env: null, why: 'no generation worker process observed' }
    : readProcEnviron(pm2.pids['episode-worker'], io);
  // The voice worker is a SEPARATE process, read from its own pid. Voice Studio
  // starts manually and deliberately, so its absence is ordinary and is
  // reported as such - never filled in from the API or the generation worker.
  const voiceWorker = pm2.pids['episode-voice-worker'] === undefined
    ? { env: null, why: 'no voice worker process observed' }
    : readProcEnviron(pm2.pids['episode-voice-worker'], io);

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
  // The APPLICATION's own search path, from the API process's startup
  // environment. null when that environment, or PATH inside it, is not
  // observable: the diagnostic shell's PATH is never substituted for it.
  const appPath = api.env && typeof api.env.PATH === 'string' && api.env.PATH !== ''
    ? api.env.PATH : null;
  const appOnPath = appPath === null ? null : (name) => resolveOnPath(name, appPath, io);
  // A configured executable IS examined - stat only, never run. Item 2 of the
  // brief draws exactly this line: an environment variable must not cause an
  // execution, but whether what it names is there and executable is the point
  // of Diagnostic C. The path itself never leaves this function. Each call
  // site names the variable it actually reads, so FFPROBE_PATH is never
  // answered with FFMPEG_PATH's file.
  const configured = (name) => (api.env && typeof api.env[name] === 'string' && api.env[name] !== ''
    ? api.env[name] : null);
  const stat = (p, variable = 'FFMPEG_PATH') => {
    if (p === '<configured>') {
      const value = configured(variable);
      return value ? statExecutable(value, io) : 'unknown';
    }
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
    voiceWorkerEnv: voiceWorker.env,
    voiceWorkerEnvWhy: voiceWorker.why,
    shellEnv,
    platform: io.platform(),
    stat,
    onPath,
    appOnPath,
    appDir,
    // Guarded here, not only inside recognizeMediaPolicy: gather() runs OUTSIDE
    // the per-section isolate(), so a throw from an unexpected io would take
    // the whole readiness report down rather than one line. Unknown is the
    // right answer for a recognition that could not be completed.
    mediaPolicy: (() => {
      try { return recognizeMediaPolicy(appDir, io).policy; } catch (_err) { return 'unknown'; }
    })(),
    // Diagnostic A's recognition, guarded the same way and for the same
    // reason. The returned object carries VERDICTS and counts only: no bytes,
    // no digests of configuration and no selected bucket value, so no sensitive
    // configuration is retained in the facts even though it is omitted from the
    // rendered report.
    storagePolicy: (() => {
      try { return recognizeStoragePolicy(appDir, io); } catch (_err) {
        return {
          shared: 'unknown',
          catalog: 'unknown',
          scope: 'unknown',
          sharedPolicy: null,
          catalogRecognized: false,
          bytes: 0,
          reads: 0,
        };
      }
    })(),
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
  out.push('', '## storage configuration');
  out.push(...renderStorage(facts));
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
  classifyMediaTarget,
  mediaTarget,
  bareTarget,
  recognizeMediaPolicy,
  recognizeStoragePolicy,
  selectBucket,
  parseLegacyEntries,
  classifyStorageComparison,
  readPolicySource,
  statPolicySource,
  safeRelative,
  sameId,
  MEDIA_POLICY,
  MEDIA_SITES,
  POLICY_SOURCES,
  POLICY_IDENTITIES,
  POLICY_LIMITS,
  POLICY_FILE_SETS,
  STORAGE_SOURCES,
  STORAGE_IDENTITIES,
  STORAGE_LIMITS,
  STORAGE_POLICY,
  STORAGE_CONSUMERS,
  STORAGE_SELECTION_SCOPE,
  COMBINED_SOURCE_LIMITS,
  classifyCredentialFile,
  sanitizeVersion,
  combineDiskConsumers,
  sumBytes,
  renderMedia,
  renderStorage,
  renderWorker,
  renderDisk,
  bytesToMb,
  PROC,
};
