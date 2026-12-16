'use strict';

/**
 * Raw-clip upload failures in plain words (Evoni, 2026-10-27: a saved take
 * failed with "ENOSPC: no space left on device, write"). Evoni never sees a
 * system code; the raw error is logged by the caller. friendlyError(err)
 * answers { status, message } for the response.
 *
 *   ENOSPC / EDQUOT (the server's disk is full)      507
 *   S3 refused or could not be reached               502 / 503
 *   an upload the server no longer knows (expired)   404
 *   anything else without its own status             500
 *
 * An error that already carries a status (RawClipError and the like) keeps
 * its own message: those are written in plain words where they are thrown.
 */

const NO_ROOM = 'The server ran out of room while saving this take. Your take is still safe on this phone — tap Retry later.';
const STORAGE_REFUSED = 'The video storage did not accept the take. Your take is still safe on this phone — tap Retry later.';
const STORAGE_UNREACHABLE = 'The server could not reach the video storage just now. Your take is still safe on this phone — tap Retry in a minute.';
const UPLOAD_GONE = 'This upload was too old to finish, so it will start again. Tap Retry.';
const SOMETHING_WRONG = 'Something went wrong on the server while saving. Your take is still safe on this phone — tap Retry.';

const DISK_CODES = new Set(['ENOSPC', 'EDQUOT']);
const NETWORK_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'ENETUNREACH', 'EHOSTUNREACH', 'ESOCKETTIMEDOUT']);
const NETWORK_NAMES = new Set(['TimeoutError', 'RequestTimeout', 'RequestTimeoutException', 'NetworkingError']);
const UPLOAD_GONE_NAMES = new Set(['NoSuchUpload']);

/** Whether the error is the disk being full (by code, or by its message). */
const isDiskFull = (err) => !!err && (DISK_CODES.has(err.code) || /\b(ENOSPC|EDQUOT)\b|No space left on device|Disk quota exceeded/i.test(String(err.message || '')));

/** Whether it came from the S3 client (it carries $metadata, or an S3 fault). */
const isS3Error = (err) => !!err && (typeof err.$metadata === 'object' || err.$fault === 'client' || err.$fault === 'server');

/** { status, message } for the response; the caller logs the raw error. */
function friendlyError(err) {
  if (!err) return { status: 500, message: SOMETHING_WRONG };
  if (isDiskFull(err)) return { status: 507, message: NO_ROOM };
  if (err.status && Number.isInteger(err.status)) return { status: err.status, message: err.message };
  if (UPLOAD_GONE_NAMES.has(err.name) || UPLOAD_GONE_NAMES.has(err.Code)) return { status: 404, message: UPLOAD_GONE };
  if (NETWORK_CODES.has(err.code) || NETWORK_NAMES.has(err.name)) return { status: 503, message: STORAGE_UNREACHABLE };
  if (isS3Error(err)) {
    const http = Number(err.$metadata?.httpStatusCode);
    return { status: http >= 500 || err.$fault === 'server' ? 503 : 502, message: http >= 500 ? STORAGE_UNREACHABLE : STORAGE_REFUSED };
  }
  return { status: 500, message: SOMETHING_WRONG };
}

// ── Green removal (P0; Evoni, 2026-10-30) ──────────────────────────────────
// What the clip card shows when removing the green fails. Each says what was
// kept: a failed run never touches the original, and an earlier cut-out stays
// the one shown (rawClipMedia writes each run to its own file).

const mb = (bytes) => Math.max(1, Math.round(Number(bytes) / (1024 * 1024)));
const kept = (hadCutout) => (hadCutout
  ? 'Nothing was changed: the original and the earlier cut-out are as they were.'
  : 'Nothing was changed: the original is as it was.');

/** The disk is too full to start: needs and free in bytes. */
const keyNoRoom = (needs, free, hadCutout) => `Not enough space on the server to remove the green (needs about ${mb(needs)} MB, ${mb(free)} MB free). ${kept(hadCutout)} Space has to be freed on the server before Retry will work.`;

/** Thrown when the free-space check before green removal fails (status 507). */
class KeyNoRoomError extends Error {
  constructor(needs, free, hadCutout) {
    super(keyNoRoom(needs, free, hadCutout));
    this.status = 507;
    this.needs = needs;
    this.free = free;
  }
}

const isNotFound = (err) => !!err && (err.name === 'NoSuchKey' || err.name === 'NotFound' || Number(err.$metadata?.httpStatusCode) === 404);

/**
 * A green removal stopped early by the pace check (rawClipsService
 * keyPaceVerdict). projectedSeconds: how long it was on pace to take, or
 * null when it made no progress at all. Hours are rounded up to the half
 * hour, so a run stopped at 90% of the limit never reads as under it.
 */
function keyTooSlow(projectedSeconds, hadCutout) {
  if (!(Number(projectedSeconds) > 0)) {
    return `Removing the green made no progress in ten minutes, so it was stopped. ${kept(hadCutout)}`;
  }
  const hours = Math.ceil(Number(projectedSeconds) / 1800) / 2;
  const vsLimit = hours > 4 ? 'longer than' : 'too close to';
  return `At this pace removing the green would take about ${hours} hours, ${vsLimit} the four-hour limit, so it was stopped. ${kept(hadCutout)}`;
}

// ── How a run ended, in plain words (Phase A; Evoni, 2026-12-16) ───────────
// One line per outcome, for the clip card. These SIT BESIDE friendlyKeyError,
// which is unchanged: every message it produces today it still produces, so
// anything matching on those strings keeps working. The codes come from
// rawClipDiagnostics.terminationReason, which reads the same error shapes
// friendlyKeyError reads, in the same order.
//
// Two rules these wordings exist to keep:
//
// 1. A PROJECTED timeout is not an actual timeout. A run stopped while on
//    pace has NOT used four hours, and saying so would be false. The guard
//    stops a run projected past 90% of the limit, so a run can be stopped
//    while still projected to finish inside it; that case says so plainly
//    rather than implying the limit was reached.
// 2. Nothing here says the recording was lost. A failed run never touches
//    the original and never replaces an earlier cut-out, so every line ends
//    with what was kept - and none of them claims a file is missing unless
//    storage actually said so.

const TERMINATION_SUMMARY = Object.freeze({
  completed: 'The green was removed.',
  actual_timeout: 'Removing the green ran for the full four hours and was stopped.',
  projected_timeout: 'Removing the green was going too slowly to finish in time, so it was stopped early.',
  stalled: 'Removing the green stopped reporting progress, so it was stopped.',
  resource_exhaustion: 'The server ran out of room while removing the green.',
  source_access_failure: 'The server could not read the original video from storage.',
  encoding_failure: 'The video tool failed while removing the green.',
  upload_failure: 'The cut-out was made, but it could not be saved to storage.',
  incomplete_output: 'The cut-out came out incomplete, so it was not kept.',
  cancelled: 'Removing the green was stopped by request.',
  unknown_failure: 'Removing the green failed.',
});

/**
 * A one-line summary for a termination code. Unknown codes fall back to the
 * neutral wording rather than inventing a cause.
 */
function terminationSummary(code) {
  return TERMINATION_SUMMARY[code] || TERMINATION_SUMMARY.unknown_failure;
}

/**
 * The detail line for a projected timeout, which must never read as though
 * the four hours had elapsed. `pace` is rawClipDiagnostics.paceProjection's
 * object; any field may be null.
 */
function projectedTimeoutDetail(pace = {}) {
  const bits = [];
  const h = (sec) => `${Math.round((Number(sec) / 3600) * 10) / 10} hours`;
  if (Number(pace.elapsed_seconds) > 0) bits.push(`it had run ${Math.round(Number(pace.elapsed_seconds) / 60)} minutes`);
  if (Number(pace.observed_video_seconds) > 0 && Number(pace.total_video_seconds) > 0) {
    bits.push(`covering ${Math.round(Number(pace.observed_video_seconds) * 10) / 10} s of ${Math.round(Number(pace.total_video_seconds))} s of video`);
  }
  if (Number(pace.projected_seconds) > 0) bits.push(`on pace for about ${h(pace.projected_seconds)} in all`);
  if (Number(pace.projection_budget_seconds) > 0 && Number(pace.absolute_limit_seconds) > 0) {
    const hyph = (sec) => `${Math.round((Number(sec) / 3600) * 10) / 10}-hour`;
    bits.push(`against a ${hyph(pace.projection_budget_seconds)} pace budget inside the ${hyph(pace.absolute_limit_seconds)} limit`);
  }
  if (!bits.length) return 'It was stopped on its projected pace, not because the time limit had been reached.';
  return `${bits.join(', ')}. It was stopped on that projection, not because the time limit had been reached.`;
}



/**
 * The plain message stored on the clip when green removal fails. The raw
 * error is logged by the caller. hadCutout: an earlier cut-out exists.
 */
function friendlyKeyError(err, { hadCutout = false } = {}) {
  const msg = String(err?.message || '');
  if (err instanceof KeyNoRoomError) return msg;
  if (err?.code === 'KEY_TOO_SLOW') return keyTooSlow(err.projectedSeconds, hadCutout);
  // The cut-out was made but storing it failed, after its retries.
  if (err?.stage === 'store') return `The cut-out was made, but it could not be saved to storage. ${kept(hadCutout)} Press Retry in a few minutes.`;
  if (isDiskFull(err)) return `The server ran out of space while removing the green. ${kept(hadCutout)} Space has to be freed on the server before Retry will work.`;
  if (/is not installed on the server/.test(msg)) return `${msg}. ${kept(hadCutout)}`;
  if (isNotFound(err)) return `The original video could not be found in storage, so the green was not removed. ${kept(hadCutout)}`;
  if (/took too long and was stopped/.test(msg)) return `Removing the green took longer than four hours and was stopped. ${kept(hadCutout)} Try Retry with a shorter clip, or ask for help.`;
  if (err?.code === 'CUTOUT_INCOMPLETE') return `The original video could not be read to the end, so the cut-out was not kept. ${kept(hadCutout)} Press Retry in a few minutes.`;
  if (NETWORK_CODES.has(err?.code) || NETWORK_NAMES.has(err?.name) || isS3Error(err)
    || /\b(Connection reset|Connection refused|Input\/output error|Server returned 4\d\d|Server returned 5\d\d|End of file)\b/i.test(msg)) {
    return `The server could not read the original video from storage, so the green was not removed. ${kept(hadCutout)} Press Retry in a few minutes.`;
  }
  return `Removing the green failed. ${kept(hadCutout)} Press Retry.`;
}

module.exports = {
  NO_ROOM, STORAGE_REFUSED, STORAGE_UNREACHABLE, UPLOAD_GONE, SOMETHING_WRONG,
  isDiskFull, isS3Error, friendlyError,
  KeyNoRoomError, keyNoRoom, keyTooSlow, friendlyKeyError,
  TERMINATION_SUMMARY, terminationSummary, projectedTimeoutDetail,
};
