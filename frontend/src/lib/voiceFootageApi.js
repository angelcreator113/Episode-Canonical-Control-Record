/**
 * Voice from footage (Voice plan V2; Evoni, 2026-10-30): the Files page's
 * calls to /api/v1/voice-footage. Admin only on the server; off (404)
 * unless VOICE_FROM_FOOTAGE=on. The work is done by the footage-only
 * worker; these only read the status and queue Prepare Voice.
 */
import api from '../services/api';

const base = (episodeId) => `/api/v1/voice-footage/${encodeURIComponent(episodeId)}`;

export const voiceFootageApi = {
  /**
   * { [clipId]: { status, attempt, error, needs_action, waiting_for_retry } },
   * or null when voice from footage is off or not for this person (404/403).
   */
  status: (episodeId) => api.get(`${base(episodeId)}/status`).then(
    (r) => r?.data?.data || {},
    (err) => {
      const code = err?.response?.status;
      if (code === 404 || code === 403 || code === 401) return null;
      throw err;
    },
  ),
  /** Prepare Voice for one clip: resolves the clip's job. */
  prepare: (episodeId, clipId) => api.post(`${base(episodeId)}/clips/${encodeURIComponent(clipId)}/prepare`).then((r) => r?.data?.data),
};

/** Lanes whose footage is prepared (Lala, for now; the server decides). */
export const voiceLane = (performer) => String(performer || '').toLowerCase() === 'lala';

/**
 * Whether a clip's prepared audio may be made into a take: the server has
 * verified its provenance and given us its source id. Anything else — a job
 * still running, a failure, or a source whose provenance did not verify — is
 * false, and the source id is not there to use.
 */
export const takeableSource = (job) => Boolean(job && job.provenance === 'extracted' && job.source_id);

/**
 * A suggested trim for a line in `beatNumber`, from the clip's OWN stored
 * beat markers, in the extracted source's milliseconds. The markers say the
 * second into the take at which each beat's heading reached the reading line,
 * so a beat's audio lies between its marker and the next one.
 *
 * Returns null — offer no suggestion — whenever the answer is not actually
 * recorded: no markers at all, the markers column not in the database yet,
 * this beat not marked, no source duration to bound the window, or a window
 * that does not come out positive. NOTHING here estimates, interpolates or
 * invents a time, and a suggestion is only ever a starting point for the
 * operator's own trim.
 */
export function suggestedTrim(job, beatNumber) {
  if (!takeableSource(job)) return null;
  const beat = Number(beatNumber);
  const duration = Number(job.source_duration_ms);
  if (!Number.isInteger(beat) || !Number.isFinite(duration) || duration <= 0) return null;
  const marks = Array.isArray(job.beat_marks) ? job.beat_marks : null;
  if (!marks || !marks.length) return null;

  const usable = marks
    .filter((m) => m && Number.isInteger(Number(m.beat)) && Number.isFinite(Number(m.t)) && Number(m.t) >= 0)
    .map((m) => ({ beat: Number(m.beat), t: Number(m.t) }))
    .sort((a, b) => a.t - b.t);
  const here = usable.find((m) => m.beat === beat);
  if (!here) return null;

  const next = usable.find((m) => m.t > here.t);
  const inMs = Math.round(here.t * 1000);
  const outMs = next ? Math.round(next.t * 1000) : duration;
  const end = Math.min(outMs, duration);
  if (!(inMs >= 0 && inMs < end)) return null;
  return { in_ms: inMs, out_ms: end, basis: 'beat_marks' };
}

/**
 * The clip card's voice line: { tone, text, canPrepare }. job: the clip's
 * latest job, or undefined when it has none.
 */
export function voiceLine(job) {
  if (!job || job.status === 'cancelled') return { tone: 'none', text: 'Voice not prepared yet', canPrepare: true };
  if (job.status === 'queued') {
    return { tone: 'wait', text: job.waiting_for_retry ? "Lala's voice: trying again shortly" : "Lala's voice: waiting for the voice worker", canPrepare: false };
  }
  if (job.status === 'running') return { tone: 'busy', text: "Preparing Lala's voice…", canPrepare: false };
  if (job.status === 'succeeded') {
    // Prepared, but the server has told us it could NOT verify that the
    // stored source is this clip's extracted audio: say so rather than
    // promise Voice Studio can use it, because it will not be offered there.
    // Only an explicit 'unverified' reads this way -- a response with no
    // provenance at all (an older server) is left to read as it always did.
    if (job.provenance === 'unverified') {
      return { tone: 'bad', canPrepare: false, text: "Voice prepared, but it can't be used as a take: its source doesn't match this clip." };
    }
    return { tone: 'ok', text: 'Voice ready for Voice Studio', canPrepare: false };
  }
  return { tone: 'bad', text: `Voice not prepared: ${job.error || 'it failed.'}`, canPrepare: true };
}
