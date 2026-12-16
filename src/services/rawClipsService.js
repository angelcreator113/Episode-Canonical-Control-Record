'use strict';

/**
 * Raw clips (episode_raw_clips): the episode's raw, unedited video clips,
 * uploaded on Assets → Files (Evoni, 2026-10-17), one row per clip, naming
 * who is on camera. Raw SQL, like episode_performance_clips. Reads and
 * writes only this table, and reads episodes to check the episode exists.
 *
 * The file work (ffprobe, thumbnail, green removal, S3) is in
 * rawClipMedia.js; the pure pieces it needs (command arguments, key colour)
 * are here so they can be tested without ffmpeg.
 */

const PERFORMERS = Object.freeze(['lala', 'justawoman', 'guest']);
const KEY_STATUSES = Object.freeze(['none', 'queued', 'processing', 'done', 'failed']);
const KEY_STRENGTHS = Object.freeze(['low', 'medium', 'high']);

// is_favorite and start_line (Teleprompter batch 2; Evoni, 2026-10-20)
// arrive with 20261020090000-add-episode-raw-clips-favorite-start-line.js,
// which runs only through the Deploy workflow. Read through to_jsonb so the
// same SELECT works before and after it: has_take_fields says whether the
// columns are there, and shapeRow leaves both fields out when they are not.
const TAKE_COLUMNS = `to_jsonb(episode_raw_clips) -> 'is_favorite' AS is_favorite,
  to_jsonb(episode_raw_clips) -> 'start_line' AS start_line,
  (to_jsonb(episode_raw_clips) -> 'is_favorite') IS NOT NULL AS has_take_fields`;
const TAKE_FIELDS = Object.freeze(['is_favorite', 'start_line']);
const TAKE_FIELDS_MISSING = 'Favourites and start lines are not switched on yet: the database update that adds them (20261020090000) has not run. The take is saved; star it once the update is in.';

// beat_marks ("Record whole episode"; Evoni, 2026-10-23): a full-episode
// take's beat markers, [{ beat, t }] (t: seconds into the take), arrive with
// 20261023235900-add-episode-raw-clips-beat-marks.js. Read the same way:
// the key is in to_jsonb(row) only once the column exists (a NULL column is
// JSON null, still there), so has_beat_marks says so and shapeRow leaves
// beat_marks out until then.
const MARKS_COLUMNS = `to_jsonb(episode_raw_clips) -> 'beat_marks' AS beat_marks,
  (to_jsonb(episode_raw_clips) -> 'beat_marks') IS NOT NULL AS has_beat_marks`;
const MAX_BEAT_MARKS = 30;
const MAX_MARK_SECONDS = 36000; // ten hours
const BEAT_MARKS_MISSING = "Beat markers can't be kept yet: the database update that adds them (20261023235900) hasn't run yet. The take itself is saved.";

// end_beat_number (Evoni, 2026-10-28: "show where a video starts and
// ends"): the beat an uploaded clip with no markers ends on, so its card
// reads "Beat 1 → Beat 11". Arrives with
// 20261028120000-add-episode-raw-clips-end-beat-number.js and is read the
// same way: has_end_beat says the column is there; shapeRow leaves the field
// out until then, and a PATCH of it is a 409 that says so.
const END_BEAT_COLUMNS = `to_jsonb(episode_raw_clips) -> 'end_beat_number' AS end_beat_number,
  (to_jsonb(episode_raw_clips) -> 'end_beat_number') IS NOT NULL AS has_end_beat`;
const END_BEAT_MISSING = "The beat a clip ends on can't be saved yet: the database update that adds it (20261028120000) hasn't run yet. Everything else about the clip still works.";
const END_BEAT_RULE = 'end_beat_number must be a whole number from 1 to 14, no earlier than the beat the clip starts on, or null';

// key_diagnostics (Phase A; Evoni, 2026-12-16): what one green-removal
// attempt did - the key colour used, whether it was sampled or the fallback,
// the similarity and blend in force, geometry, frame rate, timings,
// report-only backdrop coverage and how the run ended. Arrives with
// 20261216120000-add-episode-raw-clips-key-diagnostics.js and is read the
// same way the three additive columns above are: the key is in
// to_jsonb(row) only once the column exists, so has_key_diagnostics says so
// and shapeRow leaves the field out until then.
//
// A clip with no diagnostics is a clip keyed before this existed - NOT a
// clip with a problem, and nothing may read it as one.
const DIAG_COLUMNS = `to_jsonb(episode_raw_clips) -> 'key_diagnostics' AS key_diagnostics,
  (to_jsonb(episode_raw_clips) -> 'key_diagnostics') IS NOT NULL AS has_key_diagnostics`;
const DIAGNOSTICS_MISSING = "Processing diagnostics can't be kept yet: the database update that adds them (20261216120000) hasn't run yet. The cut-out itself is saved.";

// s3_key_raw, s3_key_cutout and thumbnail_key are read with every row because
// a browser-facing URL is signed against the row's own key (playable), and the
// media work has always needed them. playable takes all three off again before
// a row leaves for a browser: a key is this server's reference, not the API's.
const COLUMNS = `id, episode_id, show_id, performer, guest_name, label, beat_number, original_filename, content_type,
  file_size_bytes, duration_seconds, width, height, url_raw, thumbnail_url,
  s3_key_raw, s3_key_cutout, thumbnail_key,
  key_status, key_strength, url_cutout, key_error, key_started_at, key_finished_at, created_at, updated_at,
  ${TAKE_COLUMNS},
  ${MARKS_COLUMNS},
  ${END_BEAT_COLUMNS},
  ${DIAG_COLUMNS}`;

// The browser-facing media on a clip row: the stored URL, the S3 key that URL
// has to agree with, and the field that says why it could not be signed. Each
// is checked on its own and none ever stands in for another (issue #4034).
const MEDIA_REFERENCES = Object.freeze([
  Object.freeze({ url: 'url_raw', key: 's3_key_raw', unavailable: 'raw_unavailable', video: true }),
  Object.freeze({ url: 'url_cutout', key: 's3_key_cutout', unavailable: 'cutout_unavailable', video: true }),
  Object.freeze({ url: 'thumbnail_url', key: 'thumbnail_key', unavailable: 'thumbnail_unavailable', video: false }),
]);
// The columns playable removes before a row leaves for a browser.
const STORED_KEY_COLUMNS = Object.freeze(MEDIA_REFERENCES.map((r) => r.key));
// Why one reference could not be signed. A code, never a key, URL or host.
const MEDIA_REFUSALS = Object.freeze({
  NOT_RECOGNISED: 'REFERENCE_NOT_RECOGNISED',
  MISMATCH: 'REFERENCE_MISMATCH',
  NOT_APPROVED: 'BUCKET_NOT_APPROVED',
  NOT_CONFIGURED: 'BUCKET_NOT_CONFIGURED',
  // Anything else that stopped a link being MADE: the signer or the resolver
  // threw. The row still goes out (approved scope item 5), so a write that
  // committed is never reported as a failure because its picture could not be
  // signed afterwards.
  //
  // LINK_NOT_SIGNED says one thing only: this server could not produce a
  // playable link just now. It does NOT say the file is missing, deleted, or
  // in need of processing again, and nothing may read it that way (Evoni,
  // 2026-12-11). Whether the FILE is there is a different question, answered
  // by cutout_stored and by the row's own keys -- never by a marker, and never
  // by whether a URL came back. A retry later may well sign the same object
  // without anything about it having changed.
  FAILED: 'LINK_NOT_SIGNED',
});

const { NO_BUCKET_MESSAGE } = require('./assetBucket');
// The one recognised "this server cannot serve media at all" failure, by its
// exact shape, as voiceStudioService and episodeEditService already read it.
const isBucketNotConfigured = (err) => err?.status === 503 && err?.message === NO_BUCKET_MESSAGE;

/**
 * The clip rows as a browser may have them: each stored media reference signed,
 * or null with a reason, and no S3 key.
 *
 * `media` is rawClipMedia, required lazily (it requires this module) and
 * injectable for tests.
 *
 * A reference is signed only when its own two halves agree. The stored URL's
 * host must name a bucket this server may sign for (assetBucket's approved
 * set, asked through rawClipMedia.bucketForStoredUrl), and the stored URL's
 * path must be the key this row holds FOR THAT SAME FIELD. Raw footage, the
 * cut-out and the thumbnail are checked one at a time; none is ever signed
 * against another's bucket or key, and nothing is substituted when one fails.
 * A row that holds a key and no URL at all takes the documented fallback --
 * the configured bucket, where this module has always put and found an object
 * whose row says nothing else.
 *
 * A reference that fails comes back null with an additive marker saying why:
 * raw_unavailable, cutout_unavailable or thumbnail_unavailable, carrying a
 * code from MEDIA_REFUSALS. Everything else about the row -- its label,
 * performer, beat, length, status and markers -- is returned either way: a
 * clip list is a producer's record of what was filmed and must not empty
 * itself because one object could not be signed. Anything that is not a
 * recognised refusal (credentials, an S3 error, a mistake of ours) is thrown,
 * and still fails the request.
 *
 * cutout_stored says whether a cut-out FILE exists -- the row holds its key --
 * which is not the same question as whether a link to it could be signed. A
 * reader deciding whether a cut-out is ready must use that flag and never the
 * URL, so that a signing problem cannot read as missing media (editTimeline's
 * mediaChoice). Rows that never pass through here, the render manifest's and
 * this server's own, do not carry the flag and are read exactly as before.
 *
 * Signing is local SigV4 over cached credentials, so a whole list costs HMACs
 * and no AWS call. One log line per call, not per row: a ten-clip episode must
 * not print one fact ten times, and the line carries no key, URL or credential.
 *
 * Nothing stored is altered and no input row is mutated: each row is copied.
 */
/**
 * One line for every refusal a call made: which codes, how often, and -- for a
 * genuine signing failure -- the field, the clip it belongs to, and the error's
 * kind and HTTP status, which is what makes a real fault diagnosable (expired
 * credentials read as CredentialsProviderError, a denied object as AccessDenied
 * with 403, a stubbed client as TypeError).
 *
 * What it never carries, whatever the error held: a bucket name, an object key,
 * a stored or signed URL, a credential, or the error's own message, since an
 * SDK error routinely carries the first four inside the last (F-Tools-5 Sec 5,
 * issue #4034). A clip id is the row's own id, which the operator already sees;
 * it is not a key, and on its own it does not compose one.
 */
function describeRefusals(faults, rows) {
  const counts = new Map();
  for (const f of faults) counts.set(f.code, (counts.get(f.code) || 0) + 1);
  const kinds = [...counts].map(([code, n]) => (n > 1 ? `${code} x${n}` : code)).join(', ');
  const signing = faults.find((f) => f.code === MEDIA_REFUSALS.FAILED && f.name);
  const detail = signing
    ? `; ${signing.field} of clip ${signing.clip} raised ${signing.name}${signing.status == null ? '' : ` (${signing.status})`}`
    : '';
  return `${faults.length} media link(s) across ${rows} clip row(s) could not be made: ${kinds}${detail}`;
}

async function playable(rows, { media = null } = {}) {
  if (rows == null) return rows;
  const single = !Array.isArray(rows);
  const list = (single ? [rows] : rows).filter((row) => row && typeof row === 'object');
  const s3 = media || require('./rawClipMedia');
  // Every refusal this call made, reported as ONE line at the end (below), so
  // a list of fifty clips cannot print a hundred and fifty.
  const faults = [];
  const refused = (code, ref, row, err = null) => {
    faults.push({
      code,
      field: ref.url,
      clip: row.id == null ? null : String(row.id),
      name: err?.name || null,
      status: err?.$metadata?.httpStatusCode ?? err?.status ?? null,
    });
    return code;
  };

  const signRow = async (row) => {
    const out = { ...row, cutout_stored: Boolean(row.s3_key_cutout) };
    for (const ref of MEDIA_REFERENCES) {
      const stored = row[ref.url];
      const key = row[ref.key];
      // Nothing stored for this field at all: the row's own null, not a
      // refusal -- a clip with no cut-out has no cut-out. A URL with no key
      // beside it is different: there is nothing to check it against, so it
      // is refused like any other reference that does not check out, rather
      // than quietly emptied.
      if (key == null || key === '') {
        out[ref.url] = null;
        if (stored != null && stored !== '') out[ref.unavailable] = refused(MEDIA_REFUSALS.MISMATCH, ref, row);
        continue;
      }
      // One field's link is never allowed to fail the whole answer: this read
      // serves the clip's metadata, and the row is the result of a write that
      // has already committed by the time anything is signed. So every fault
      // here -- a resolver that throws, a signer that throws, a bucket that is
      // not configured -- becomes a refusal on THIS field and nothing more
      // (approved scope item 5). Nothing is substituted: the field goes out
      // null with a marker beside it.
      let refusal = null;
      let fault = null;
      try {
        let bucket = null;
        if (stored == null || stored === '') {
          bucket = s3.bucketForStoredUrl(null);
        } else {
          // Two questions, both answered by the resolver that owns them
          // (rawClipMedia, over assetBucket's approved set), so this file holds
          // no second copy of what may be signed for: what does the host say,
          // and may this server sign for it?
          const named = s3.bucketFromStoredUrl(stored);
          const approved = named === null ? null : s3.bucketForStoredUrl(stored);
          if (named === null) refusal = MEDIA_REFUSALS.NOT_RECOGNISED;
          else if (approved === null) refusal = MEDIA_REFUSALS.NOT_APPROVED;
          else if (s3.keyFromStoredUrl(stored) !== key) refusal = MEDIA_REFUSALS.MISMATCH;
          else bucket = approved;
        }
        if (refusal === null) {
          const expiresIn = ref.video ? s3.videoUrlSeconds(row.duration_seconds) : s3.SIGNED_URL_SECONDS;
          out[ref.url] = await s3.signedUrl(key, expiresIn, bucket);
          continue;
        }
      } catch (err) {
        if (isBucketNotConfigured(err)) refusal = MEDIA_REFUSALS.NOT_CONFIGURED;
        else { refusal = MEDIA_REFUSALS.FAILED; fault = err; }
      }
      out[ref.url] = null;
      out[ref.unavailable] = refused(refusal, ref, row, fault);
    }
    for (const column of STORED_KEY_COLUMNS) delete out[column];
    return out;
  };

  const signed = await Promise.all(list.map(signRow));
  if (faults.length) console.error(`[RawClips] ${describeRefusals(faults, list.length)}`);
  return single ? (signed[0] ?? null) : signed;
}

// A job still queued or processing this long after its last update was cut
// off (the server restarted mid-job); list marks it failed so Retry shows.
const STALE_HOURS = 3;
const STALE_MESSAGE = 'Stopped before it finished (the server restarted). The original and any earlier cut-out are unchanged. Press Retry.';
// Stopped with the Stop button (Evoni, 2026-10-31).
const CANCELLED_MESSAGE = 'Stopped. The original and any earlier cut-out are unchanged. Press Retry to start again.';

const { lockEpisodes, isLockConflict } = require('../utils/episodeLocks');

class RawClipError extends Error {
  constructor(status, message, code = null) {
    super(message);
    this.status = status;
    // A refusal's own code (e.g. CLIP_EPISODE_DELETED), sent with the 409.
    if (code) this.code = code;
  }
}

/** A1.3-0 (C1): the take was attached to an episode deleted while it uploaded. */
const CLIP_EPISODE_DELETED = 'CLIP_EPISODE_DELETED';

/** A take that something still uses is not removed (Evoni, 2026-11-12). */
const CLIP_IN_USE = 'CLIP_IN_USE';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A row as the API sends it: is_favorite (boolean) and start_line (a whole
 * number or null) only when those columns exist; beat_marks (an array, or
 * null) and end_beat_number (a whole number, or null) only when their
 * columns exist; has_take_fields, has_beat_marks and has_end_beat never.
 */
function shapeRow(row) {
  if (!row || typeof row !== 'object') return row;
  let out = row;
  if ('has_take_fields' in out) {
    const { has_take_fields: has, is_favorite: fav, start_line: line, ...rest } = out;
    out = has ? { ...rest, is_favorite: fav === true || fav === 'true', start_line: line == null ? null : Number(line) } : rest;
  }
  if ('has_beat_marks' in out) {
    const { has_beat_marks: hasMarks, beat_marks: marks, ...rest } = out;
    out = hasMarks ? { ...rest, beat_marks: Array.isArray(marks) ? marks : null } : rest;
  }
  if ('has_end_beat' in out) {
    const { has_end_beat: hasEnd, end_beat_number: end, ...rest } = out;
    const n = end == null ? null : Number(end);
    out = hasEnd ? { ...rest, end_beat_number: Number.isInteger(n) ? n : null } : rest;
  }
  if ('has_key_diagnostics' in out) {
    const { has_key_diagnostics: hasDiag, key_diagnostics: diag, ...rest } = out;
    // A plain object or nothing. An array or a scalar in the column is data
    // this code did not write, so it is dropped rather than passed on.
    const ok = hasDiag && diag && typeof diag === 'object' && !Array.isArray(diag);
    out = hasDiag ? { ...rest, key_diagnostics: ok ? diag : null } : rest;
  }
  return out;
}

// Postgres 42703: undefined_column. A PATCH of is_favorite / start_line
// before the migration has run is a 409 with a plain message, not a 500.
const missingTakeColumn = (err) => {
  const code = err?.original?.code || err?.parent?.code || err?.code;
  const text = String(err?.original?.message || err?.message || '');
  return (code === '42703' || /column .* does not exist/i.test(text)) && TAKE_FIELDS.some((f) => text.includes(f));
};

// The same for beat_marks before 20261023235900 has run.
const missingMarksColumn = (err) => {
  const code = err?.original?.code || err?.parent?.code || err?.code;
  const text = String(err?.original?.message || err?.message || '');
  return (code === '42703' || /column .* does not exist/i.test(text)) && text.includes('beat_marks');
};

// The same for end_beat_number before 20261028120000 has run.
const missingEndBeatColumn = (err) => {
  const code = err?.original?.code || err?.parent?.code || err?.code;
  const text = String(err?.original?.message || err?.message || '');
  return (code === '42703' || /column .* does not exist/i.test(text)) && text.includes('end_beat_number');
};

/** A beat number 1-14, null for null or '', or undefined when it is anything else. */
const readBeat = (value) => {
  if (value === null || value === '') return null;
  if (typeof value !== 'number' && typeof value !== 'string') return undefined;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 14 ? n : undefined;
};

const cleanText = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

const MARKS_RULE = `beat_marks must be a list of at most ${MAX_BEAT_MARKS} { beat, t } markers: beat a whole number from 1 to 14 (each beat once), t seconds from 0 to ${MAX_MARK_SECONDS}`;

/**
 * A full-episode take's beat markers: null, or a list (or its JSON text, as
 * a multipart form sends it) of at most 30 { beat, t }, beat 1-14 once each,
 * t seconds from 0 to 36000. Returns them sorted by time (then beat), t to
 * one decimal; anything else is a 400.
 */
function readBeatMarks(value) {
  if (value === null || value === '') return null;
  let list = value;
  if (typeof list === 'string') {
    try { list = JSON.parse(list); } catch (err) {
      console.error('[rawClips] beat_marks is not JSON:', err.message);
      throw new RawClipError(400, MARKS_RULE);
    }
  }
  if (!Array.isArray(list) || list.length > MAX_BEAT_MARKS) throw new RawClipError(400, MARKS_RULE);
  const seen = new Set();
  const marks = list.map((m) => {
    if (!m || typeof m !== 'object' || Array.isArray(m)) throw new RawClipError(400, MARKS_RULE);
    const beat = typeof m.beat === 'string' && m.beat.trim() ? Number(m.beat) : m.beat;
    const t = typeof m.t === 'string' && m.t.trim() ? Number(m.t) : m.t;
    if (!Number.isInteger(beat) || beat < 1 || beat > 14 || seen.has(beat)) throw new RawClipError(400, MARKS_RULE);
    if (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || t > MAX_MARK_SECONDS) throw new RawClipError(400, MARKS_RULE);
    seen.add(beat);
    return { beat, t: Math.round(t * 10) / 10 };
  });
  return marks.sort((a, b) => a.t - b.t || a.beat - b.beat);
}

/**
 * Validates the editable fields. Returns { performer, guest_name, label,
 * beat_number, end_beat_number, is_favorite, start_line, beat_marks } (only
 * the keys given). beat_number links the clip to a scene (canonical beat
 * 1-14); null unlinks it. end_beat_number is the beat the clip ends on (1-14,
 * not before beat_number when both are sent), or null. is_favorite stars the take for its beat (a boolean); start_line is the
 * line within the beat a teleprompter take was read from (0 = the top), a
 * whole number from 0, or null. beat_marks: readBeatMarks.
 */
function readFields(body = {}, { requirePerformer = false } = {}) {
  const out = {};
  if (body.performer !== undefined || requirePerformer) {
    if (!PERFORMERS.includes(body.performer)) throw new RawClipError(400, `performer must be one of ${PERFORMERS.join(', ')}`);
    out.performer = body.performer;
  }
  if (body.guest_name !== undefined) out.guest_name = cleanText(body.guest_name, 200);
  if (body.label !== undefined) out.label = cleanText(body.label, 200);
  if (body.beat_number !== undefined) {
    if (body.beat_number === null || body.beat_number === '') out.beat_number = null;
    else {
      const beat = Number(body.beat_number);
      if (!Number.isInteger(beat) || beat < 1 || beat > 14) throw new RawClipError(400, 'beat_number must be a whole number from 1 to 14, or null');
      out.beat_number = beat;
    }
  }
  if (body.end_beat_number !== undefined) {
    const end = readBeat(body.end_beat_number);
    if (end === undefined) throw new RawClipError(400, END_BEAT_RULE);
    if (end != null && out.beat_number !== undefined) {
      if (out.beat_number == null) throw new RawClipError(400, 'Pick the beat the clip starts on before the beat it ends on');
      if (end < out.beat_number) throw new RawClipError(400, END_BEAT_RULE);
    }
    out.end_beat_number = end;
  }
  if (body.is_favorite !== undefined) {
    const v = body.is_favorite;
    if (v === true || v === 'true') out.is_favorite = true;
    else if (v === false || v === 'false') out.is_favorite = false;
    else throw new RawClipError(400, 'is_favorite must be true or false');
  }
  if (body.start_line !== undefined) {
    if (body.start_line === null || body.start_line === '') out.start_line = null;
    else {
      const line = Number(body.start_line);
      if (!Number.isInteger(line) || line < 0 || line > 100000) throw new RawClipError(400, 'start_line must be a whole number from 0, or null');
      out.start_line = line;
    }
  }
  if (body.beat_marks !== undefined) out.beat_marks = readBeatMarks(body.beat_marks);
  if (out.performer && out.performer !== 'guest') out.guest_name = null;
  return out;
}

function readStrength(value) {
  const s = value == null || value === '' ? 'medium' : value;
  if (!KEY_STRENGTHS.includes(s)) throw new RawClipError(400, `strength must be one of ${KEY_STRENGTHS.join(', ')}`);
  return s;
}

const truthy = (v) => v === true || v === 'true' || v === '1' || v === 1 || v === 'on';

async function findEpisode(sequelize, episodeId) {
  const [[episode]] = await sequelize.query(
    'SELECT id, show_id FROM episodes WHERE id = :episodeId AND deleted_at IS NULL LIMIT 1',
    { replacements: { episodeId } });
  if (!episode) throw new RawClipError(404, 'Episode not found');
  return episode;
}

/**
 * The episode's live clips, oldest first. Jobs left queued or processing
 * (and not running now: activeIds) are marked failed first: those past
 * STALE_HOURS, and, given since (when this process started), those last
 * updated before it, whose process is gone (one API process; a restart or
 * deploy killed them). Then Retry shows at once instead of hours later.
 */
async function listClips(sequelize, episodeId, { activeIds = [], since = null } = {}) {
  const startedBefore = since instanceof Date && !Number.isNaN(since.getTime());
  await sequelize.query(
    `UPDATE episode_raw_clips
        SET key_status = 'failed', key_error = :message, updated_at = NOW()
      WHERE episode_id = :episodeId AND deleted_at IS NULL
        AND key_status IN ('queued', 'processing')
        AND (updated_at < NOW() - INTERVAL '${STALE_HOURS} hours'${startedBefore ? ' OR updated_at < :since' : ''})
        ${activeIds.length ? 'AND id NOT IN (:activeIds)' : ''}`,
    { replacements: { episodeId, message: STALE_MESSAGE, activeIds, ...(startedBefore ? { since } : {}) } });
  const [rows] = await sequelize.query(
    `SELECT ${COLUMNS} FROM episode_raw_clips
      WHERE episode_id = :episodeId AND deleted_at IS NULL
      ORDER BY created_at ASC`,
    { replacements: { episodeId } });
  return (rows || []).map(shapeRow);
}

/** One live clip of the episode, with its S3 keys (for the media work), or null. */
async function getClip(sequelize, episodeId, clipId) {
  const [[row]] = await sequelize.query(
    `SELECT ${COLUMNS} FROM episode_raw_clips
      WHERE id = :clipId AND episode_id = :episodeId AND deleted_at IS NULL LIMIT 1`,
    { replacements: { episodeId, clipId } });
  return shapeRow(row) || null;
}

/** Inserts a clip row. clip: the columns, already validated. Returns the row. */
async function createClip(sequelize, clip) {
  const replacements = {
    id: clip.id, episodeId: clip.episode_id, showId: clip.show_id || null,
    performer: clip.performer, guestName: clip.guest_name || null, label: clip.label || null,
    beatNumber: clip.beat_number ?? null,
    originalFilename: clip.original_filename || null, contentType: clip.content_type || null,
    size: clip.file_size_bytes ?? null, duration: clip.duration_seconds ?? null,
    width: clip.width ?? null, height: clip.height ?? null,
    keyRaw: clip.s3_key_raw, urlRaw: clip.url_raw || null,
    thumbKey: clip.thumbnail_key || null, thumbUrl: clip.thumbnail_url || null,
    keyStatus: clip.key_status || 'none', keyStrength: clip.key_strength || 'medium',
  };
  // A1.1: the clip attaches under a share lock on its episode, so it takes
  // turns with a Start snapshot write (which locks the episode for update)
  // while two uploads to one episode never wait on each other. The S3
  // upload is long done by now: no lock is held during any transfer.
  // The clip's own id (made once per upload) is its identity: a retry with
  // the same id finds the row it already made instead of a second one, and
  // an id that belongs to a different upload is refused, never reused.
  const attach = (transaction) => attachClip(sequelize, clip, replacements, transaction);
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await sequelize.transaction(attach);
    } catch (err) {
      if (!isLockConflict(err)) throw err;
      if (attempt >= ATTACH_ATTEMPTS) {
        console.error(`[rawClips] clip ${clip.id} not attached after ${attempt} tries: ${err.message}`);
        throw new RawClipError(503, 'The episode was busy, so the clip was not saved yet. Its file is uploaded: tap Retry.');
      }
      console.warn(`[rawClips] clip ${clip.id} attach waited too long (try ${attempt}); trying again`);
      await new Promise((resolve) => setTimeout(resolve, ATTACH_BACKOFF_MS * attempt));
    }
  }
}

/**
 * Before an episode's first take (the upload's start, and again under the
 * episode lock when the take is attached): an episode with a second event
 * whose commitments are not handled yet is not filmed (409
 * UNSUPPORTED_SECONDARY_OBLIGATIONS; services/episodeSecondaryEvents). Only
 * the first take is asked: an episode already filmed keeps taking takes,
 * and an episode with one event is never refused here.
 */
async function assertFirstTakeAllowed(sequelize, episodeId, { transaction } = {}) {
  const [filmed] = await sequelize.query('SELECT 1 FROM episode_raw_clips WHERE episode_id = :episodeId LIMIT 1',
    { replacements: { episodeId }, ...(transaction ? { transaction } : {}) });
  if (filmed?.length) return;
  const secondary = require('./episodeSecondaryEvents');
  try {
    await secondary.assertNoUnsupportedSecondaryObligations(sequelize, episodeId, { transaction, doing: 'be filmed' });
  } catch (err) {
    if (secondary.isSecondaryEventError(err)) throw new RawClipError(err.status, err.message, err.code);
    throw err;
  }
}

const ATTACH_ATTEMPTS = 3;
const ATTACH_BACKOFF_MS = 250;

async function attachClip(sequelize, clip, replacements, transaction) {
  await lockEpisodes(sequelize, [clip.episode_id], { transaction, mode: 'share' });
  // A1.3-0 (C1), in this order:
  // 1. The same upload's row already exists (a retry after its answer was
  //    lost): returned as it is, before anything else. An attached clip is
  //    never refused, and its stored file never cleaned up.
  const replay = await existingAttach(sequelize, clip, transaction);
  if (replay) return replay;
  // 2. An episode deleted while the take uploaded refuses it (409
  //    CLIP_EPISODE_DELETED); nothing is inserted. The episode row is held
  //    FOR SHARE above: a delete (FOR UPDATE) either committed before this
  //    read, and is seen, or waits until this attach commits, then finds the
  //    clip and refuses (A1.2c). An episode never becomes deleted and filmed.
  const [[episodeRow]] = await sequelize.query(
    'SELECT deleted_at FROM episodes WHERE id = :episodeId',
    { replacements: { episodeId: clip.episode_id }, transaction });
  if (!episodeRow || episodeRow.deleted_at) {
    throw new RawClipError(409, 'This episode was deleted while the take was uploading. The take was not saved.', CLIP_EPISODE_DELETED);
  }
  // 3. The first take is refused while a second event's commitments are
  //    not handled, asked here under the episode lock a new link also takes.
  await assertFirstTakeAllowed(sequelize, clip.episode_id, { transaction });
  const [[row]] = await sequelize.query(
    `INSERT INTO episode_raw_clips
       (id, episode_id, show_id, performer, guest_name, label, beat_number, original_filename, content_type,
        file_size_bytes, duration_seconds, width, height, s3_key_raw, url_raw, thumbnail_key, thumbnail_url,
        key_status, key_strength, created_at, updated_at)
     VALUES (:id, :episodeId, :showId, :performer, :guestName, :label, :beatNumber, :originalFilename, :contentType,
        :size, :duration, :width, :height, :keyRaw, :urlRaw, :thumbKey, :thumbUrl,
        :keyStatus, :keyStrength, NOW(), NOW())
     ON CONFLICT (id) DO NOTHING
     RETURNING ${COLUMNS}`,
    { replacements, transaction });
  if (row) return shapeRow(row);
  // The id was taken between step 1 and the insert: the same rule.
  const raced = await existingAttach(sequelize, clip, transaction);
  if (raced) return raced;
  console.error(`[rawClips] clip id ${clip.id} could not be inserted and has no row; nothing was saved`);
  throw new RawClipError(409, 'This upload could not be saved as a new clip. Nothing was saved: start the upload again.');
}

/**
 * The row an upload's clip id already has: returned (shaped) when it is the
 * same upload's (same episode, same original key); a refusal when the id
 * belongs to another upload or the clip was removed; null when there is none.
 */
async function existingAttach(sequelize, clip, transaction) {
  const [[existing]] = await sequelize.query(
    `SELECT ${COLUMNS}, s3_key_raw AS attached_key, deleted_at AS attached_deleted_at FROM episode_raw_clips WHERE id = :id`,
    { replacements: { id: clip.id }, transaction });
  if (!existing) return null;
  const same = String(existing.episode_id) === String(clip.episode_id) && existing.attached_key === clip.s3_key_raw;
  if (!same) {
    console.error(`[rawClips] clip id ${clip.id} belongs to another upload; nothing was saved`);
    throw new RawClipError(409, 'This upload could not be saved as a new clip. Nothing was saved: start the upload again.');
  }
  if (existing.attached_deleted_at) throw new RawClipError(409, 'This clip was removed while it was being saved. Upload it again to keep it.');
  const { attached_key: _key, attached_deleted_at: _deleted, ...kept } = existing;
  return shapeRow(kept);
}

/**
 * True when any raw clip row (removed ones too) uses this clip id or one of
 * these stored keys. A1.3-0 (C1): a refused upload's stored files are
 * deleted only when no row references them. Read-only.
 */
async function storedKeysReferenced(sequelize, { clipId, keys = [] }) {
  const list = keys.filter(Boolean);
  const [[row]] = await sequelize.query(
    `SELECT EXISTS (
       SELECT 1 FROM episode_raw_clips
        WHERE id = :clipId${list.length ? ' OR s3_key_raw IN (:keys) OR thumbnail_key IN (:keys) OR s3_key_cutout IN (:keys)' : ''}
     ) AS used`,
    { replacements: { clipId, keys: list } });
  return Boolean(row && row.used);
}

/**
 * The clip's end beat checked against its start beat when only the end is
 * sent: the start is read first. Before 20261028120000 has run, a 409.
 * Resolves false when there is no such clip.
 */
async function checkEndBeat(sequelize, episodeId, clipId, end) {
  const [[row]] = await sequelize.query(
    `SELECT beat_number, (to_jsonb(episode_raw_clips) -> 'end_beat_number') IS NOT NULL AS has_end_beat
       FROM episode_raw_clips WHERE id = :clipId AND episode_id = :episodeId AND deleted_at IS NULL LIMIT 1`,
    { replacements: { episodeId, clipId } });
  if (!row) return false;
  if (!row.has_end_beat) {
    console.error('[rawClips] end_beat_number column is missing (migration 20261028120000 not run)');
    throw new RawClipError(409, END_BEAT_MISSING);
  }
  if (end == null) return true;
  if (row.beat_number == null) throw new RawClipError(400, 'Pick the beat the clip starts on before the beat it ends on');
  if (end < Number(row.beat_number)) throw new RawClipError(400, END_BEAT_RULE);
  return true;
}

/**
 * Updates performer, guest_name, label, beat_number, end_beat_number,
 * is_favorite, start_line and beat_marks. Returns the row, or null when
 * there is no such clip. Starring a take un-stars the episode's other takes
 * for the same beat, in one transaction: one favourite per beat (Evoni,
 * 2026-10-20). A start beat moved past the clip's end beat clears the end
 * beat (the clip is then that one beat).
 */
async function updateClip(sequelize, episodeId, clipId, body = {}) {
  const fields = readFields(body);
  const keys = Object.keys(fields);
  if (!keys.length) throw new RawClipError(400, 'Nothing to change: send performer, guest_name, label, beat_number, end_beat_number, is_favorite, start_line or beat_marks');
  if ('end_beat_number' in fields && !('beat_number' in fields)) {
    if (!(await checkEndBeat(sequelize, episodeId, clipId, fields.end_beat_number))) return null;
  }
  // beat_marks is JSONB: sent as its JSON text and cast.
  const sets = keys.map((k) => (k === 'beat_marks' ? 'beat_marks = CAST(:beat_marks AS jsonb)' : `${k} = :${k}`)).join(', ');
  const values = 'beat_marks' in fields ? { ...fields, beat_marks: fields.beat_marks == null ? null : JSON.stringify(fields.beat_marks) } : fields;
  const run = async (transaction) => {
    const [rows] = await sequelize.query(
      `UPDATE episode_raw_clips SET ${sets}, updated_at = NOW()
        WHERE id = :clipId AND episode_id = :episodeId AND deleted_at IS NULL
        RETURNING ${COLUMNS}`,
      { replacements: { ...values, episodeId, clipId }, transaction });
    let row = shapeRow((rows || [])[0]) || null;
    if (row && 'beat_number' in fields && !('end_beat_number' in fields) && row.end_beat_number != null
      && (row.beat_number == null || row.end_beat_number < Number(row.beat_number))) {
      const [cleared] = await sequelize.query(
        `UPDATE episode_raw_clips SET end_beat_number = NULL, updated_at = NOW()
          WHERE id = :clipId AND episode_id = :episodeId AND deleted_at IS NULL
          RETURNING ${COLUMNS}`,
        { replacements: { episodeId, clipId }, transaction });
      row = shapeRow((cleared || [])[0]) || { ...row, end_beat_number: null };
    }
    if (row && fields.is_favorite === true && row.beat_number != null) {
      await sequelize.query(
        `UPDATE episode_raw_clips SET is_favorite = false, updated_at = NOW()
          WHERE episode_id = :episodeId AND beat_number = :beat AND id <> :clipId
            AND is_favorite = true AND deleted_at IS NULL`,
        { replacements: { episodeId, clipId, beat: row.beat_number }, transaction });
    }
    return row;
  };
  try {
    if (fields.is_favorite === true) return await sequelize.transaction((t) => run(t));
    return await run(undefined);
  } catch (err) {
    if (err instanceof RawClipError) throw err;
    if (missingEndBeatColumn(err)) {
      console.error('[rawClips] end_beat_number column is missing (migration 20261028120000 not run):', err.message);
      throw new RawClipError(409, END_BEAT_MISSING);
    }
    if (missingMarksColumn(err)) {
      console.error('[rawClips] beat_marks column is missing (migration 20261023235900 not run):', err.message);
      throw new RawClipError(409, BEAT_MARKS_MISSING);
    }
    if (missingTakeColumn(err)) {
      console.error('[rawClips] is_favorite / start_line columns are missing (migration 20261020090000 not run):', err.message);
      throw new RawClipError(409, TAKE_FIELDS_MISSING);
    }
    console.error('[rawClips] update failed:', err.message);
    throw err;
  }
}

// The take fields an upload may carry whose columns come with a migration
// (Teleprompter audit 8, 2026-10-24): start_line (20261020090000),
// beat_marks (20261023235900) and end_beat_number (20261028120000).
// beat_number has always been a column.
const UPLOAD_EXTRAS = Object.freeze(['start_line', 'beat_marks', 'end_beat_number']);

/**
 * Keeps an uploaded take's start_line, beat_marks and end_beat_number (extras: readFields
 * output), each in its own UPDATE so a column that is not there yet costs
 * only that field. Never throws: the clip is already saved, so a field the
 * database can't keep is reported, not a failed upload. Returns { row,
 * stored, notStored } (row: the clip as updated, or null when nothing was).
 */
async function storeTakeExtras(sequelize, episodeId, clipId, extras = {}) {
  const stored = [];
  const notStored = [];
  let row = null;
  for (const key of UPLOAD_EXTRAS) {
    if (extras[key] === undefined) continue;
    try {
      const next = await updateClip(sequelize, episodeId, clipId, { [key]: extras[key] });
      if (next) { row = next; stored.push(key); } else notStored.push(key);
    } catch (err) {
      if (err?.status !== 409) console.error(`[rawClips] ${key} not kept with the upload:`, err.message);
      notStored.push(key);
    }
  }
  return { row, stored, notStored };
}

/**
 * The take's length the browser measured (seconds, a multipart field), for a
 * file ffprobe can't time (a browser's WebM has no duration in its header).
 * A number above 0 and at most 36000 (ten hours), to two decimals; anything
 * else is left out (null).
 */
function readTakeSeconds(value) {
  if (value === undefined || value === null || value === '') return null;
  const s = Number(value);
  if (!Number.isFinite(s) || s <= 0 || s > MAX_MARK_SECONDS) {
    console.warn('[rawClips] take seconds left out (not 0 < s <= 36000):', String(value).slice(0, 40));
    return null;
  }
  return Math.round(s * 100) / 100;
}

/**
 * The video's width or height the browser measured (a multipart or JSON
 * field), used when ffprobe can't read the file: a whole number of pixels
 * from 1 to 16384; anything else is left out (null, logged).
 */
function readVideoSize(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 16384) {
    console.warn('[rawClips] video width/height left out (not a whole number from 1 to 16384):', String(value).slice(0, 40));
    return null;
  }
  return n;
}

/**
 * Writes one attempt's diagnostics, best effort (Phase A). Returns true when
 * the column took them, false when it is not there yet or the write failed.
 *
 * SEPARATE from the state write on purpose. A diagnostics problem - the
 * column missing, a value the driver will not serialise, anything - must
 * never turn a cut-out that was made and stored into a failed job, so this
 * is its own statement, after the state is already committed, and it
 * swallows its own errors. The job's own state is never at risk from it.
 *
 * GUARDED BY THE ATTEMPT'S OWN key_started_at. Because this lands after the
 * state commit, an older attempt could in principle write over a newer
 * attempt's record. Today it cannot: green removal runs only in the API
 * process (the worker never loads rawClipMedia), that process runs with
 * `instances: 1`, drain() works one job at a time, and enqueueKey refuses a
 * clip that is already active until after this write has returned. So
 * serialisation is what prevents it - and serialisation is a property of one
 * process, not of the database. This guard makes it a property of the write:
 * key_started_at is set by setKeyState('processing') and is the value the
 * attempt captured, so a row claimed by a later attempt (a different
 * key_started_at), reset to queued (NULL), or soft-deleted takes nothing.
 * attemptStartedAt null means the caller never reached the processing row,
 * so there is no newer attempt to collide with and the write goes ahead.
 */
async function setKeyDiagnostics(sequelize, clipId, diagnostics, attemptStartedAt = null) {
  if (!diagnostics || typeof diagnostics !== 'object' || Array.isArray(diagnostics)) return false;
  try {
    const [rows] = await sequelize.query(
      'UPDATE episode_raw_clips SET key_diagnostics = CAST(:diag AS JSONB) WHERE id = :clipId AND deleted_at IS NULL AND (CAST(:startedAt AS TIMESTAMPTZ) IS NULL OR key_started_at IS NOT DISTINCT FROM CAST(:startedAt AS TIMESTAMPTZ)) RETURNING id',
      { replacements: { clipId, diag: JSON.stringify(diagnostics), startedAt: attemptStartedAt ?? null } });
    const stored = Array.isArray(rows) && rows.length > 0;
    if (!stored && attemptStartedAt != null) {
      // The row moved on: another attempt claimed the clip, or it was
      // deleted. Not an error, and not something to retry - the newer
      // attempt's record is the one that should stand.
      console.error(`[rawClips] processing diagnostics for ${clipId} were not stored: the attempt they describe is no longer the current one`);
    }
    return stored;
  } catch (err) {
    // Includes the column not existing yet (the migration has not run).
    console.error('[rawClips] processing diagnostics were not stored:', err.message);
    return false;
  }
}

/**
 * Sets the green-removal state. extra: { strength, cutoutKey, cutoutUrl,
 * error, diagnostics, attemptStartedAt }. diagnostics is written separately
 * and best effort: see setKeyDiagnostics for why it can never fail the state
 * write, and why attemptStartedAt is what keeps an older attempt from
 * overwriting a newer one's record.
 */
async function setKeyState(sequelize, clipId, status, extra = {}) {
  if (!KEY_STATUSES.includes(status)) throw new RawClipError(400, `key_status must be one of ${KEY_STATUSES.join(', ')}`);
  const sets = ['key_status = :status', 'updated_at = NOW()'];
  const replacements = { clipId, status };
  if (extra.strength) { sets.push('key_strength = :strength'); replacements.strength = extra.strength; }
  if (status === 'queued') sets.push('key_error = NULL', 'key_started_at = NULL', 'key_finished_at = NULL');
  if (status === 'processing') sets.push('key_started_at = NOW()');
  if (status === 'done') {
    sets.push('s3_key_cutout = :cutoutKey', 'url_cutout = :cutoutUrl', 'key_error = NULL', 'key_finished_at = NOW()');
    replacements.cutoutKey = extra.cutoutKey;
    replacements.cutoutUrl = extra.cutoutUrl;
  }
  if (status === 'failed') {
    sets.push('key_error = :error', 'key_finished_at = NOW()');
    replacements.error = String(extra.error || 'Green removal failed').slice(0, 1000);
  }
  const [rows] = await sequelize.query(
    `UPDATE episode_raw_clips SET ${sets.join(', ')} WHERE id = :clipId AND deleted_at IS NULL RETURNING ${COLUMNS}`,
    { replacements });
  const raw = (rows || [])[0];
  const shaped = shapeRow(raw) || null;
  if (!shaped || extra.diagnostics == null) return shaped;
  const stored = await setKeyDiagnostics(sequelize, clipId, extra.diagnostics, extra.attemptStartedAt ?? null);
  // Only reflect what the database actually took.
  return stored && 'key_diagnostics' in shaped ? { ...shaped, key_diagnostics: extra.diagnostics } : shaped;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const inBeats = (beats) => (beats && beats.length ? ` (beat${beats.length === 1 ? '' : 's'} ${beats.join(', ')})` : '');

/** blocked_by: each thing that uses a take, in a person's words. */
function describeClipUses({ edit, voice, jobs }) {
  const blockedBy = [];
  for (const use of edit) {
    if (use.kind === 'prime_segment') blockedBy.push({ kind: use.kind, count: use.count, label: `The edit uses it for ${plural(use.count, 'Prime segment', 'Prime segments')}${inBeats(use.beats)}` });
    if (use.kind === 'scene_clip') blockedBy.push({ kind: use.kind, count: use.count, label: `The edit uses it as ${plural(use.count, 'scene clip', 'scene clips')}${inBeats(use.beats)}` });
    if (use.kind === 'performer_clip') blockedBy.push({ kind: use.kind, count: use.count, label: `The edit places it on the timeline ${use.count === 1 ? 'once' : `${use.count} times`}${inBeats(use.beats)}` });
    if (use.kind === 'edit_version') {
      const names = use.versions.slice(0, 3).map((v) => `"${v.name}"`).join(', ');
      blockedBy.push({
        kind: use.kind, count: use.versions.length, versions: use.versions,
        label: `${plural(use.versions.length, 'saved version of the edit uses', 'saved versions of the edit use')} it: ${names}${use.versions.length > 3 ? ` and ${use.versions.length - 3} more` : ''}`,
      });
    }
  }
  if (voice.length) {
    const takes = voice.reduce((n, s) => n + s.takes, 0);
    const approved = voice.reduce((n, s) => n + s.approved, 0);
    const detail = approved ? `, with ${plural(approved, 'approved line', 'approved lines')}` : takes ? `, with ${plural(takes, 'take of a line', 'takes of lines')}` : '';
    blockedBy.push({ kind: 'voice_source', count: voice.length, takes, approved, label: `Its sound is a Voice Studio source${detail}` });
  }
  if (jobs.length) {
    const running = jobs.some((j) => j.status === 'running');
    blockedBy.push({ kind: 'voice_job', count: jobs.length, status: running ? 'running' : 'queued', label: `Its voice is ${running ? 'being prepared now' : 'waiting to be prepared'}` });
  }
  return blockedBy;
}

/**
 * Soft-deletes one of the episode's clips (its files stay in S3). True when
 * one was removed; false when there is no such live clip.
 *
 * A take that something still uses is kept (Evoni, 2026-11-12): refused with
 * 409 CLIP_IN_USE and blocked_by naming each use; nothing is removed,
 * detached or replaced, and no option forces it. What holds a take:
 *   - the live edit: a Prime segment, a scene clip or a timeline placement
 *     (episodeEditService.rawClipUses, by the edit's own live filters: a
 *     superseded segment does not hold it);
 *   - a saved version of the edit (it can be restored);
 *   - a Voice Studio source made from its sound (voiceStudioService);
 *   - a voice job waiting or running for it (voiceFootageJobs).
 * One transaction: the edit's lock first (episodeEditService.lockEdit, the
 * row every edit write, restore and version save takes), then the take's row
 * FOR UPDATE (a segment or a placement reads it FOR SHARE, and so does a
 * voice source as it is written), then the questions, then the delete. A
 * placement, a restore or a new source therefore lands wholly before this
 * (and holds the take) or wholly after (and finds the take gone).
 */
async function removeClip(sequelize, episodeId, clipId) {
  if (!UUID_RE.test(String(episodeId || '')) || !UUID_RE.test(String(clipId || ''))) return false;
  const editService = require('./episodeEditService');
  // No such live clip of this episode: nothing to lock or ask (and no edit
  // state is made for an episode that is not there).
  const [[there]] = await sequelize.query(
    'SELECT id FROM episode_raw_clips WHERE id = :clipId AND episode_id = :episodeId AND deleted_at IS NULL',
    { replacements: { episodeId, clipId } });
  if (!there) return false;
  return sequelize.transaction(async (transaction) => {
    await editService.lockEdit(sequelize, episodeId, transaction);
    const [[clip]] = await sequelize.query(
      'SELECT id, label FROM episode_raw_clips WHERE id = :clipId AND episode_id = :episodeId AND deleted_at IS NULL FOR UPDATE',
      { replacements: { episodeId, clipId }, transaction });
    if (!clip) return false;
    const blockedBy = describeClipUses({
      edit: await editService.rawClipUses(sequelize, { episodeId, clipId }, transaction),
      voice: await require('./voiceStudioService').rawClipVoiceUses(sequelize, { episodeId, clipId }, transaction),
      jobs: await require('./voiceFootageJobs').activeJobsForClip(sequelize, clipId, transaction),
    });
    if (blockedBy.length) {
      const err = new RawClipError(409, `"${clip.label || 'This take'}" can't be deleted. ${blockedBy.map((b) => b.label).join('. ')}. Nothing was deleted.`, CLIP_IN_USE);
      err.blocked_by = blockedBy;
      err.clip = { id: clip.id, label: clip.label || null };
      throw err;
    }
    const [rows] = await sequelize.query(
      `UPDATE episode_raw_clips SET deleted_at = NOW(), updated_at = NOW()
        WHERE id = :clipId AND episode_id = :episodeId AND deleted_at IS NULL
        RETURNING id`,
      { replacements: { episodeId, clipId }, transaction });
    return (rows || []).length > 0;
  });
}

// ── Green removal: pure pieces ─────────────────────────────────────────────

// chromakey similarity per strength (how far from the key colour still keys
// out); blend softens the edge.
const STRENGTH_SIMILARITY = Object.freeze({ low: 0.1, medium: 0.16, high: 0.24 });
const DEFAULT_KEY_COLOR = '0x00B140'; // chroma-key green

// ffmpeg's chromakey compares each pixel's chroma with the key colour's:
//   diff  = sqrt((du^2 + dv^2) / (2 * 255^2))
//   alpha = clamp((diff - similarity) / blend, 0, 1)
// So a key colour whose OWN chroma sits close to neutral keys out neutral
// pixels - white clothing, skin, a grey floor - and erases the performer. A
// sampled colour can land there, because sampleFrameArgs averages a frame
// squashed to 16x16 and averaging desaturates (Stage 2, 2026-12-13).
// 0.0636 since C5 (2026-12-13): a narrower blend shortens the transition, so
// pixels that were partly keyed become fully kept. Measured offline on the
// approved fixture at Normal, 0.08 -> 0.0636: the white pyjama region goes
// from 7.07% to 100% fully opaque (mean alpha 228.9 -> 255.0) while cleared
// background barely moves (69.72% -> 69.63%), so the opacity gained is the
// performer, not the backdrop. It costs 2.3% of filter time. The backdrop
// folds low in frame ghost slightly harder for the same reason (lower-left
// mean alpha 15.0 -> 19.0), still with no fully-opaque pixel there.
const KEY_BLEND = 0.0636; // the blend chromakeyArgs passes; named so the two cannot drift
// ffmpeg converts the key colour with limited-range chroma, so the distances it
// compares are 224/255 of the full-range BT.601 ones. Measured against ffmpeg
// 4.4.2 by keying a neutral patch and finding where it flips, this model is
// (these distances are properties of the colour and do NOT depend on the
// blend; only the resulting opacities below do)
// within 0.013 on five colours: 0x00B140 model 0.244 / measured 0.232,
// 0x65A86F 0.0938 / 0.094, 0x3BB143 0.167 / 0.170, 0x00FF00 0.367 / 0.378,
// 0x2E8B57 0.129 / 0.120.
const CHROMA_LIMITED_RANGE = 224 / 255;
// A sampled colour is used only if a perfectly neutral pixel would nominally
// keep half its opacity: diff - similarity >= blend / 2. Anchored by
// measurement, not picked: at similarity 0.16 the proven-good 0x00B140
// (distance 0.244) leaves a neutral patch 88% opaque and passes, while
// 0x65A86F (0.0938), the colour that erased the performer, measures alpha 0 at
// every strength and fails. The bound sits between the two.
//
// Two limits of that bound, both measured, neither of them something this
// code can promise:
//
// 1. The model is accurate to about 0.013, so a colour accepted right at the
//    bar can in truth sit a little below it. The margin is KEY_BLEND / 2 =
//    0.0318, so the worst case the model allows still leaves a neutral pixel
//    about 30% opaque, not half.
// 2. THE FALLBACK IS NOT HELD TO THIS BAR. DEFAULT_KEY_COLOR is the colour the
//    pipeline has always used, not one this check endorses, and at Strong it
//    does not clear the bar either (0.244 against 0.24 + 0.0318). Measured on
//    a neutral patch, 0x00B140 gives alpha 254 at Gentle and 223 at Normal but
//    0 at Strong; on the fixture that failed, Strong keyed on 0x00B140 is
//    still invalid - nothing was kept anywhere - just as Strong keyed on
//    0x65A86F was.
//
//    CHANGING THE BLEND CANNOT RESCUE STRONG, and C5 did not. 0x00B140's
//    MEASURED distance is 0.232, which is BELOW Strong's similarity of 0.24;
//    once diff <= similarity the pixel is fully transparent whatever the blend
//    is, because blend only scales the ramp above similarity. Measured on the
//    fixture at Strong, 0.08 -> 0.0636 moves whole-frame mean alpha 0.84 ->
//    1.06 and the garment region 0.30 -> 0.38, both still nothing.
//
// So this guard removes one way a cut-out is destroyed - a washed-out sample
// at Gentle or Normal - and does NOT make Strong safe. Strong is aggressive
// by design; whether it should stay that way is a decision about the product,
// not one to settle by moving this number (Stage 2A, 2026-12-13).
const KEY_SAFETY_MARGIN = KEY_BLEND / 2;

/** The similarity chromakey uses for a strength; the one place that mapping lives. */
function similarityFor(strength) {
  return STRENGTH_SIMILARITY[strength] ?? STRENGTH_SIMILARITY.medium;
}

/**
 * How far a key colour's own chroma sits from neutral, in the units ffmpeg's
 * chromakey compares against `similarity`. Returns 0 for anything unreadable,
 * so an unreadable colour is never treated as safe.
 */
function keyChromaDistance(color) {
  if (!/^0x[0-9a-f]{6}$/i.test(String(color))) return 0;
  const n = Number.parseInt(String(color).slice(2), 16);
  const red = (n >> 16) & 255;
  const green = (n >> 8) & 255;
  const blue = n & 255;
  const y = 0.299 * red + 0.587 * green + 0.114 * blue;
  const u = 0.492 * (blue - y) * CHROMA_LIMITED_RANGE;
  const v = 0.877 * (red - y) * CHROMA_LIMITED_RANGE;
  return Math.sqrt((u * u + v * v) / (2 * 255 * 255));
}

/**
 * Whether `color` clears the safety bound at `similarity`. Nominally that
 * means a neutral pixel keeps half its opacity, but see KEY_SAFETY_MARGIN
 * for the two things this does not promise: the model's ~0.013 error, and
 * that DEFAULT_KEY_COLOR - the fallback - is not held to this bound and does
 * not clear it at Strong.
 */
function keyColorIsSafe(color, similarity) {
  const bar = Number(similarity);
  if (!Number.isFinite(bar)) return false;
  return keyChromaDistance(color) >= bar + KEY_SAFETY_MARGIN;
}

/**
 * The key colour from a small RGB frame (rgb24, size x size): the average of
 * the green-dominant pixels on the frame's edge, where the screen is.
 * Falls back to chroma-key green when the edge is not green, and - when the
 * caller passes the similarity it will key at - when the average is too close
 * to neutral to key safely (keyColorIsSafe).
 */
function pickKeyColor(rgb, sizeOrOptions = 16) {
  // A caller that is about to key passes { similarity } so the safety guard
  // below can account for the strength in use; a caller that only wants the
  // sampled average passes a size, or nothing, and gets it unguarded.
  const opts = typeof sizeOrOptions === 'number' ? { size: sizeOrOptions } : (sizeOrOptions || {});
  const size = opts.size ?? 16;
  const similarity = opts.similarity ?? null;
  if (!rgb || rgb.length < size * size * 3) return DEFAULT_KEY_COLOR;
  let r = 0; let g = 0; let b = 0; let n = 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (y !== 0 && y !== size - 1 && x !== 0 && x !== size - 1) continue;
      const i = (y * size + x) * 3;
      const pr = rgb[i]; const pg = rgb[i + 1]; const pb = rgb[i + 2];
      if (pg > pr + 30 && pg > pb + 30) { r += pr; g += pg; b += pb; n += 1; }
    }
  }
  // Under a quarter of the edge green: not a green-screen frame to sample.
  if (n < (size * 4 - 4) / 4) return DEFAULT_KEY_COLOR;
  const hex = (v) => Math.round(v / n).toString(16).padStart(2, '0').toUpperCase();
  const picked = `0x${hex(r)}${hex(g)}${hex(b)}`;
  // A washed-out sample keys out the performer, so it is refused and the
  // known chroma-key green is used instead. Deterministic: same frame and
  // same strength always give the same answer. The fallback is the pipeline's
  // established colour, returned whether or not it would itself clear the bar -
  // at Strong it does not. See KEY_SAFETY_MARGIN.
  if (similarity != null && !keyColorIsSafe(picked, similarity)) return DEFAULT_KEY_COLOR;
  return picked;
}

/**
 * ffmpeg input options for a link (http/https), none for a file: reconnect
 * from the byte reached when a read breaks, and a 30-second read timeout so
 * a stalled link fails instead of waiting for the job's kill. Only options
 * ffmpeg has had for years (an older ffmpeg refuses one it doesn't know).
 */
function netInputArgs(input) {
  if (!/^https?:\/\//i.test(String(input))) return [];
  return ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5', '-rw_timeout', '30000000'];
}

// Room green removal needs on the temp disk (P0; Evoni, 2026-10-30): the
// cut-out it writes, at most KEY_MB_PER_SECOND for each second of the clip
// (VP9 with alpha at 1920 is well under that), never under KEY_MIN_BYTES,
// plus KEY_MARGIN_BYTES left free for uploads and the rest of the server.
// The original is read from storage, not copied here.
const MB = 1024 * 1024;
const KEY_MB_PER_SECOND = 1.2;
const KEY_MIN_BYTES = 200 * MB;
const KEY_MARGIN_BYTES = 500 * MB;
const KEY_UNKNOWN_SECONDS = 600; // a clip whose length was never read: assume ten minutes

/** Bytes green removal needs free for a clip of durationSeconds (null: not known). */
function keyRoomNeeded(durationSeconds) {
  const seconds = Number(durationSeconds) > 0 ? Number(durationSeconds) : KEY_UNKNOWN_SECONDS;
  return Math.max(KEY_MIN_BYTES, Math.ceil(seconds * KEY_MB_PER_SECOND * MB)) + KEY_MARGIN_BYTES;
}

/**
 * The S3 key of one green-removal run's cut-out. Each run writes its own
 * file, so a run that fails, or a re-key, never replaces a cut-out that
 * worked; the clip points at the new one only once it is stored.
 */
function cutoutKeyFor(prefix, now = new Date(), rand = Math.random().toString(36).slice(2, 6)) {
  const stamp = now.toISOString().replace(/[-:.]/g, '');
  return `${prefix}/cutout-${stamp}-${rand}.webm`;
}

/** Thrown when a cut-out is shorter than its original: it is never stored. */
class CutoutIncompleteError extends Error {
  constructor(detail) {
    super(`The cut-out came out incomplete (${detail})`);
    this.code = 'CUTOUT_INCOMPLETE';
  }
}

/**
 * Whether a cut-out of gotSeconds covers an original of expectedSeconds
 * (within half a second, or 1% of a long clip). A length that can't be read
 * is not complete; an original whose length is unknown can't be checked.
 */
function cutoutComplete(gotSeconds, expectedSeconds) {
  if (!(Number(expectedSeconds) > 0)) return true;
  if (!(Number(gotSeconds) > 0)) return false;
  return Number(gotSeconds) >= Number(expectedSeconds) - Math.max(0.5, Number(expectedSeconds) * 0.01);
}

/**
 * Whether a cut-out's alpha looks like a usable cut-out at all (Stage 1,
 * Evoni, 2026-12-12). Duration alone cannot tell a good cut-out from one the
 * Strong setting erased: both are the right length.
 *
 * Reading the alpha has a trap that is silent, so it is worth stating here.
 * A cut-out is VP9 with alpha in a WebM; the alpha rides in BlockAdditional,
 * and ffprobe reports pix_fmt=yuv420p for a perfectly good one, so pix_fmt
 * and alpha_mode say nothing. Worse, `-vf format=yuva420p,alphaextract` on
 * the native decoder does not fail: format=yuva420p ADDS an opaque alpha
 * plane when the decoder gives none, so every cut-out reads back as 100%
 * solid and nothing is ever rejected. Measured 2026-12-12 on a real cut-out:
 * native + format=yuva420p gave mean alpha 255.0 (solid 100%, clear 0%);
 * `-c:v libvpx-vp9 -vf alphaextract` gave mean 41.0 (solid 4.08%, clear
 * 70.15%). The decoder must be named, which is why cutoutAlphaArgs does.
 *
 * Sampling is at a reduced width to bound memory, with flags=neighbor:
 * interpolation blends 0 and 255 into values that are neither, which moves
 * the counts. Measured on the same cut-out: full size solid 3.89% / clear
 * 71.79%, neighbour 3.88% / 71.76%, bilinear 3.24% / 70.84%.
 */
const ALPHA_SAMPLES = 6;
const ALPHA_SAMPLE_WIDTH = 160;
const ALPHA_SAMPLE_HEIGHT = 320;
/** The most one sampled plane can be, so the pipe cannot grow without bound. */
const ALPHA_SAMPLE_MAX_BYTES = ALPHA_SAMPLE_WIDTH * ALPHA_SAMPLE_HEIGHT;
const ALPHA_CLEAR_AT_MOST = 2;    // a pixel counted as fully see-through
const ALPHA_SOLID_AT_LEAST = 250; // a pixel counted as fully kept
/**
 * EXPERIMENTAL thresholds, not proven universal rules (Evoni, 2026-12-12).
 * They come from 26 frames of ONE recording, one backdrop, one lighting
 * setup. The tightest real margins measured were clear 9.50% against the 5%
 * floor and solid 0.59% against the 0.1% floor, so a tighter close-up or a
 * paler set could cross them. They are why this runs report-only.
 */
const ALPHA_MIN_CLEAR_SHARE = 0.05;
const ALPHA_MIN_SOLID_SHARE = 0.001;
const ALPHA_MIN_PASSING_FRAMES = 0.70;
const ALPHA_REVIEW_SOLID_SHARE = 0.01;
const ALPHA_SAMPLE_TIMEOUT_MS = 20000;
const ALPHA_TOTAL_TIMEOUT_MS = 60000;

/** Timestamps spread across a cut-out of `seconds`; none if it has no length. */
function cutoutAlphaTimes(seconds, samples = ALPHA_SAMPLES) {
  const d = Number(seconds);
  const n = Math.max(1, Math.floor(samples));
  if (!(d > 0)) return [];
  const out = [];
  for (let i = 0; i < n; i += 1) out.push(Math.round((d * (i + 0.5)) / n * 1000) / 1000);
  return out;
}

/**
 * ffmpeg arguments: one frame's alpha plane at `at` seconds, as raw grey
 * bytes on stdout. -c:v libvpx-vp9 names the decoder that can read the
 * alpha, and comes before -i because it applies to the input.
 */
function cutoutAlphaArgs(input, at, { width = ALPHA_SAMPLE_WIDTH, height = ALPHA_SAMPLE_HEIGHT } = {}) {
  return [
    '-hide_banner', '-v', 'error', '-nostdin',
    '-ss', String(at),
    '-c:v', 'libvpx-vp9',
    '-i', input,
    // The box bounds BOTH sides: scale=W:-2 alone bounds only the width, so a
    // very tall frame would still come back as megabytes on a pipe that is
    // read into memory whole.
    '-vf', `alphaextract,scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=neighbor`,
    '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1',
  ];
}

/** { solid, clear } as shares of one sampled alpha plane; null if it is empty. */
function alphaFrameStats(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null;
  if (buffer.length > ALPHA_SAMPLE_MAX_BYTES) return null;
  let solid = 0;
  let clear = 0;
  for (let i = 0; i < buffer.length; i += 1) {
    const a = buffer[i];
    if (a >= ALPHA_SOLID_AT_LEAST) solid += 1;
    else if (a <= ALPHA_CLEAR_AT_MOST) clear += 1;
  }
  return { solid: solid / buffer.length, clear: clear / buffer.length, pixels: buffer.length };
}

/**
 * A verdict on sampled frames: 'valid', 'invalid', 'review' (it may be a
 * stretch with nobody in shot) or 'unknown' (the check itself could not be
 * completed). 'unknown' is never a pass: a decoder that failed, a sample
 * that came back empty or a run that ran out of time all land there.
 */
function cutoutAlphaVerdict(frames, { asked = 0 } = {}) {
  if (!Array.isArray(frames) || frames.length === 0) {
    return { verdict: 'unknown', reason: 'no alpha was read' };
  }
  if (asked && frames.length < asked) {
    return { verdict: 'unknown', reason: `only ${frames.length} of ${asked} samples were read` };
  }
  const usable = frames.filter((f) => f.clear >= ALPHA_MIN_CLEAR_SHARE && f.solid >= ALPHA_MIN_SOLID_SHARE);
  const share = usable.length / frames.length;
  const maxSolid = frames.reduce((m, f) => Math.max(m, f.solid), 0);
  const maxClear = frames.reduce((m, f) => Math.max(m, f.clear), 0);
  const pct = (v) => `${(v * 100).toFixed(2)}%`;
  const detail = { frames: frames.length, passing: usable.length, maxSolid, maxClear };
  if (share < ALPHA_MIN_PASSING_FRAMES) {
    let reason;
    if (maxSolid < ALPHA_MIN_SOLID_SHARE) reason = `nothing was kept anywhere (most solid ${pct(maxSolid)})`;
    else if (maxClear < ALPHA_MIN_CLEAR_SHARE) reason = `nothing was removed anywhere (most see-through ${pct(maxClear)})`;
    else reason = `only ${usable.length} of ${frames.length} sampled frames are usable`;
    return { verdict: 'invalid', reason, detail };
  }
  if (maxSolid < ALPHA_REVIEW_SOLID_SHARE) {
    return { verdict: 'review', reason: `very little kept (most solid ${pct(maxSolid)}); nobody may be in shot`, detail };
  }
  return {
    verdict: 'valid',
    reason: `${usable.length} of ${frames.length} frames usable, most solid ${pct(maxSolid)}, most see-through ${pct(maxClear)}`,
    detail,
  };
}

// The cut-out's frame rate cap: a 60 fps phone clip is keyed at 30, half the
// work (Evoni, 2026-10-31: 4481.mp4 ran past the time limit).
const KEY_MAX_FPS = 30;

/**
 * ffmpeg arguments: input → WebM (VP9 with alpha, Opus audio), green keyed
 * out, longest side at most 1920, at most KEY_MAX_FPS frames a second when
 * sourceFps says the original has more.
 *
 * VP9 runs at its realtime speed (cpu-used 8) with crf 30: measured
 * 2026-10-31 on a 4K test clip with 2 threads, about 1.7x the frames per
 * second of the earlier good/cpu-used 4/crf 32, SSIM 0.997 against its
 * output, alpha kept. The files are about 1.9x larger.
 */
function chromakeyArgs(input, output, { color = DEFAULT_KEY_COLOR, strength = 'medium', sourceFps = null } = {}) {
  const similarity = similarityFor(strength);
  const filter = [
    "scale='if(gte(iw,ih),min(1920,iw),-2)':'if(gte(iw,ih),-2,min(1920,ih))'",
    ...(Number(sourceFps) > KEY_MAX_FPS + 0.5 ? [`fps=${KEY_MAX_FPS}`] : []),
    `chromakey=color=${color}:similarity=${similarity}:blend=${KEY_BLEND}`,
    'despill=type=green',
    'format=yuva420p',
  ].join(',');
  return [
    '-hide_banner', '-y', ...netInputArgs(input), '-i', input,
    '-vf', filter,
    '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '30',
    '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-threads', '2', '-auto-alt-ref', '0',
    '-c:a', 'libopus', '-b:a', '128k',
    output,
  ];
}

/**
 * Green removal's progress (Evoni, 2026-10-30: "no way of knowing how long
 * it will take"). ffmpeg writes key=value lines to stdout with -progress
 * pipe:1; out_time_us (out_time_ms in older builds, also microseconds) is how
 * far into the clip it has got. Returns the seconds done, or null for any
 * other line.
 */
function progressSeconds(line) {
  const m = /^out_time_(?:us|ms)=(\d+)\s*$/.exec(String(line || ''));
  return m ? Number(m[1]) / 1e6 : null;
}

/**
 * What the Files page shows for a running green removal:
 * { percent, elapsed_seconds, eta_seconds }. percent is null until ffmpeg
 * has reported and the clip's length is known; it stops at 99 until the
 * cut-out is checked and stored. The time left is the pace so far carried
 * forward, offered only once there is a pace to go on (2% and 30 s in).
 */
function progressView({ startedAt, doneSeconds = null, totalSeconds = null } = {}, now = Date.now()) {
  const elapsed = Math.max(0, Math.round((now - startedAt) / 1000));
  const fraction = doneSeconds != null && Number(doneSeconds) >= 0 && Number(totalSeconds) > 0
    ? Math.min(0.99, Number(doneSeconds) / Number(totalSeconds)) : null;
  const eta = fraction != null && fraction >= 0.02 && elapsed >= 30
    ? Math.round((elapsed * (1 - fraction)) / fraction) : null;
  return { percent: fraction == null ? null : Math.floor(fraction * 100), elapsed_seconds: elapsed, eta_seconds: eta };
}

// When a green removal is judged too slow to finish (Evoni, 2026-11-02: a
// run on pace to pass the four-hour limit should stop in minutes, not fail
// at the limit). Before KEY_PACE_MIN_SECONDS the pace is not trusted; a run
// whose time so far plus time left passes KEY_PACE_SHARE of the limit stops.
// A run that has reported nothing by KEY_NO_PROGRESS_SECONDS stops too.
const KEY_PACE_MIN_SECONDS = 5 * 60;
const KEY_NO_PROGRESS_SECONDS = 10 * 60;
const KEY_PACE_SHARE = 0.9;

/**
 * Whether a running green removal should stop because it cannot finish in
 * time. view: progressView's output. limitMs: the job's time limit.
 * totalSeconds: the clip's length (null when unknown; the no-progress rule
 * needs it, since without it percent is always null). Returns { stop,
 * projectedSeconds }: projectedSeconds is the time so far plus the time
 * left, or null when there is no pace to go on.
 */
function keyPaceVerdict(view, limitMs, totalSeconds = null) {
  const elapsed = Number(view?.elapsed_seconds) || 0;
  const eta = view?.eta_seconds;
  const projectedSeconds = eta != null && Number.isFinite(Number(eta)) ? elapsed + Number(eta) : null;
  const limitSeconds = Number(limitMs) / 1000;
  if (elapsed >= KEY_PACE_MIN_SECONDS && projectedSeconds != null && projectedSeconds > limitSeconds * KEY_PACE_SHARE) {
    return { stop: true, projectedSeconds };
  }
  const noProgress = view?.percent == null || Number(view.percent) === 0;
  if (elapsed >= KEY_NO_PROGRESS_SECONDS && Number(totalSeconds) > 0 && noProgress) {
    return { stop: true, projectedSeconds };
  }
  return { stop: false, projectedSeconds };
}

/** Thrown when a green removal is stopped because it cannot finish in time. */
class KeyTooSlowError extends Error {
  constructor(projectedSeconds = null) {
    super(projectedSeconds != null
      ? `green removal stopped early: on pace to take about ${Math.round(projectedSeconds)} s`
      : 'green removal stopped early: no progress');
    this.code = 'KEY_TOO_SLOW';
    this.projectedSeconds = projectedSeconds;
  }
}

/** ffmpeg arguments: one frame at `at` seconds, size x size, raw rgb24 to stdout (for pickKeyColor). */
function sampleFrameArgs(input, at = 1, size = 16) {
  return ['-hide_banner', ...netInputArgs(input), '-ss', String(at), '-i', input, '-frames:v', '1', '-vf', `scale=${size}:${size}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'];
}

/** ffmpeg arguments: a 480px-wide JPEG thumbnail at `at` seconds. */
function thumbnailArgs(input, output, at = 1) {
  return ['-hide_banner', '-y', '-ss', String(at), '-i', input, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', output];
}

/**
 * ffprobe arguments: the format and streams as JSON. A link (http/https)
 * also gets a 15-second read timeout, so a stalled connection fails
 * instead of waiting for the kill.
 */
function probeArgs(input) {
  const net = /^https?:\/\//i.test(String(input)) ? ['-rw_timeout', '15000000'] : [];
  return ['-v', 'error', ...net, '-print_format', 'json', '-show_format', '-show_streams', input];
}

/** { duration_seconds, width, height, hasVideo } from ffprobe's JSON output. */
function readProbe(json) {
  let data = json;
  if (typeof json === 'string') {
    try { data = JSON.parse(json); } catch (err) {
      console.error('[rawClips] ffprobe output is not JSON:', err.message);
      return { duration_seconds: null, width: null, height: null, hasVideo: false };
    }
  }
  const streams = Array.isArray(data?.streams) ? data.streams : [];
  const video = streams.find((s) => s.codec_type === 'video');
  // A fragmented MP4 or a browser's WebM can say "N/A" or 0: no length, not 0:00.
  const duration = Number(data?.format?.duration ?? video?.duration);
  const width = Number(video?.width);
  const height = Number(video?.height);
  return {
    duration_seconds: Number.isFinite(duration) && duration > 0 ? Math.round(duration * 100) / 100 : null,
    width: Number.isFinite(width) && width > 0 ? width : null,
    height: Number.isFinite(height) && height > 0 ? height : null,
    hasVideo: Boolean(video),
  };
}

/**
 * The video's frame rate from ffprobe's JSON output (avg_frame_rate, else
 * r_frame_rate, as "60000/1001" or "30"), or null when it can't be read.
 */
function readFrameRate(json) {
  let data = json;
  if (typeof json === 'string') {
    try { data = JSON.parse(json); } catch (err) {
      console.error('[rawClips] ffprobe output is not JSON:', err.message);
      return null;
    }
  }
  const video = (Array.isArray(data?.streams) ? data.streams : []).find((s) => s.codec_type === 'video');
  for (const rate of [video?.avg_frame_rate, video?.r_frame_rate]) {
    const [num, den = '1'] = String(rate ?? '').split('/');
    const fps = Number(num) / Number(den);
    if (Number.isFinite(fps) && fps > 0) return Math.round(fps * 100) / 100;
  }
  return null;
}

module.exports = {
  PERFORMERS, KEY_STATUSES, KEY_STRENGTHS, STALE_HOURS, STALE_MESSAGE, CANCELLED_MESSAGE, DEFAULT_KEY_COLOR, STRENGTH_SIMILARITY,
  TAKE_FIELDS, TAKE_FIELDS_MISSING, BEAT_MARKS_MISSING, END_BEAT_MISSING, MAX_BEAT_MARKS, MAX_MARK_SECONDS,
  MEDIA_REFERENCES, MEDIA_REFUSALS, STORED_KEY_COLUMNS, playable,
  UPLOAD_EXTRAS, RawClipError, readFields, readBeatMarks, readStrength, readTakeSeconds, readVideoSize, truthy, findEpisode, shapeRow, assertFirstTakeAllowed,
  listClips, getClip, createClip, updateClip, storeTakeExtras, setKeyState, removeClip, CLIP_IN_USE,
  KEY_MB_PER_SECOND, KEY_MIN_BYTES, KEY_MARGIN_BYTES, KEY_UNKNOWN_SECONDS, keyRoomNeeded, cutoutKeyFor, netInputArgs, CutoutIncompleteError, cutoutComplete,
  ALPHA_SAMPLES,
  ALPHA_SAMPLE_WIDTH,
  ALPHA_SAMPLE_HEIGHT,
  ALPHA_SAMPLE_MAX_BYTES,
  ALPHA_CLEAR_AT_MOST,
  ALPHA_SOLID_AT_LEAST,
  ALPHA_MIN_CLEAR_SHARE,
  ALPHA_MIN_SOLID_SHARE,
  ALPHA_MIN_PASSING_FRAMES,
  ALPHA_REVIEW_SOLID_SHARE,
  ALPHA_SAMPLE_TIMEOUT_MS,
  ALPHA_TOTAL_TIMEOUT_MS,
  cutoutAlphaTimes,
  cutoutAlphaArgs,
  alphaFrameStats,
  cutoutAlphaVerdict,
  KEY_MAX_FPS, pickKeyColor, chromakeyArgs, progressSeconds, progressView, sampleFrameArgs,
  KEY_BLEND, KEY_SAFETY_MARGIN, CHROMA_LIMITED_RANGE, similarityFor, keyChromaDistance, keyColorIsSafe,
  DIAGNOSTICS_MISSING, setKeyDiagnostics, ...require('./rawClipDiagnostics'),
  KEY_PACE_MIN_SECONDS, KEY_NO_PROGRESS_SECONDS, KEY_PACE_SHARE, keyPaceVerdict, KeyTooSlowError, thumbnailArgs, probeArgs, readProbe, readFrameRate,
  CLIP_EPISODE_DELETED, storedKeysReferenced,
};
