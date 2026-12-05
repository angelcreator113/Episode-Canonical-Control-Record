/**
 * Voice Studio (B2; Evoni, 2026-10-28; design read
 * docs/reads/2026-10-27-voice-studio-timeline-design.md, Revision 7):
 * the page's calls to the B1 services at /api/v1/voice-studio/:episodeId.
 * Every write sends what the page read, so a change made elsewhere since is
 * refused by the server (409) and nothing is written:
 *   - tying and approving send script_revision (the saved script the page shows);
 *   - approving sends the take's latest revision and the approval the page
 *     saw at the line (expected_approval_id, null for none);
 *   - re-confirming sends each approval with the line's context the page showed.
 * The server is the only judge of a line and an approval's state; nothing
 * here decides one.
 */
import api from '../services/api';
import { voiceExtension } from './voiceClipsApi';

const base = (episodeId) => `/api/v1/voice-studio/${encodeURIComponent(episodeId)}`;
const data = (r) => r?.data?.data;
// A request holding a recording that exists only in this tab never wipes the
// session or retries a file by itself (api.js keepSession).
const KEEP = { keepSession: true, timeout: 0 };

let modeOnce = null;
/**
 * Whether Voice Studio is switched on on this server, asked once per page
 * load: 'on' (it answers { on: true }), 'off' (a 404, or any other answer),
 * or 'unknown' (it couldn't be asked; asked again next time). The
 * Teleprompter plays nothing on 'unknown', so a failed check never falls
 * back to the old clips (B2b).
 */
export function voiceStudioMode() {
  // Only the route's own answer, { on: true }, means on.
  modeOnce ||= api.get('/api/v1/voice-studio/status').then((r) => (r?.data?.data?.on === true ? 'on' : 'off'), (err) => {
    if (err?.response?.status === 404) return 'off';
    console.error('[voiceStudio] status check failed:', err?.message);
    modeOnce = null;
    return 'unknown';
  });
  return modeOnce;
}
/** Whether Voice Studio is switched on; false when off or unreachable. */
export const voiceStudioOn = () => voiceStudioMode().then((m) => m === 'on');
/** For tests. */
export const resetVoiceStudioStatus = () => { modeOnce = null; };

export const voiceStudioApi = {
  view: (episodeId) => api.get(`${base(episodeId)}/studio`).then(data),
  history: (episodeId) => api.get(`${base(episodeId)}/approvals/history`).then(data),
  /** Current approvals only, each with its audio_url and trim, and the held ones (no audio): the one list a player reads (B2b). */
  playable: (episodeId) => api.get(`${base(episodeId)}/playable`).then(data),

  /** A recording or an uploaded file as a source. take: { blob | file, type }. */
  uploadSource: (episodeId, { blob, file, type }, kind) => {
    const form = new FormData();
    if (file) form.append('audio', file, file.name);
    else form.append('audio', blob, `voice-take${voiceExtension(type || blob?.type)}`);
    form.append('kind', kind);
    return api.post(`${base(episodeId)}/sources`, form, KEEP).then(data);
  },
  createTake: (episodeId, sourceId, label = null) =>
    api.post(`${base(episodeId)}/candidates`, { source_asset_id: sourceId, label }, KEEP).then(data),
  revise: (episodeId, candidateId, settings) =>
    api.post(`${base(episodeId)}/candidates/${candidateId}/revisions`, settings).then(data),
  /**
   * Ties a take to a line, and optionally records which Registry Character
   * the line's speaker is (Voice Identity Phase 1). registryCharacterId is
   * the character an admin chose. mismatchAck is the server's own
   * `acknowledge` object from its IDENTITY_KEY_MISMATCH refusal --
   * { registry_character_id, character_key, speaker_key }: what the admin was
   * shown, sent back unchanged. The server re-checks all three, so an
   * acknowledgement cannot apply to a different choice, and a character
   * renamed between the warning and the confirmation is warned about again.
   * Nothing here constructs that object. Omitting both leaves the server to
   * match the speaker by its exact key.
   * One take per call: a confirmation is never a bulk write.
   */
  tie: (episodeId, candidateId, { scriptRevision, beatNumber, lineIndex, registryCharacterId = null, mismatchAck = null }) =>
    api.post(`${base(episodeId)}/candidates/${candidateId}/associate`, {
      script_revision: scriptRevision,
      beat_number: beatNumber,
      line_index: lineIndex,
      ...(registryCharacterId ? { registry_character_id: registryCharacterId } : {}),
      ...(mismatchAck ? { identity_mismatch_ack: mismatchAck } : {}),
    }, KEEP).then(data),
  approve: (episodeId, candidateId, { revisionId, scriptRevision, expectedApprovalId }) =>
    api.post(`${base(episodeId)}/candidates/${candidateId}/approve`, {
      candidate_revision_id: revisionId, script_revision: scriptRevision, expected_approval_id: expectedApprovalId ?? null,
    }).then(data),
  resolve: (episodeId, approvalId, { scriptRevision, lineIndex, expectedApprovalId }) =>
    api.post(`${base(episodeId)}/approvals/${approvalId}/resolve`, {
      script_revision: scriptRevision, line_index: lineIndex, expected_approval_id: expectedApprovalId ?? null,
    }).then(data),
  revoke: (episodeId, approvalId) => api.post(`${base(episodeId)}/approvals/${approvalId}/revoke`, {}).then(data),
  reconfirm: (episodeId, scriptRevision, items) =>
    api.post(`${base(episodeId)}/reconfirm`, { script_revision: scriptRevision, items }).then(data),
  removeTake: (episodeId, candidateId) => api.delete(`${base(episodeId)}/candidates/${candidateId}`).then(data),
};

/** The kinds of refusal a page offers "Reload" for: what it read is out of date. */
const STALE = new Set(['SCRIPT_CHANGED', 'SCRIPT_REVISION_REQUIRED', 'APPROVAL_CHANGED', 'NOT_LATEST_REVISION', 'SEGMENT_REPLACED']);

const MESSAGES = {
  SCRIPT_CHANGED: 'The script was saved since this page loaded, so nothing was changed. Reload to see the lines as they are now.',
  SCRIPT_REVISION_REQUIRED: 'This page is out of date, so nothing was changed. Reload, then try again.',
  APPROVAL_CHANGED: 'Another approval was made for this line since this page loaded, so nothing was changed. Reload to see it before approving.',
  NOT_LATEST_REVISION: "This take's trim or level was changed since this page loaded, so nothing was approved. Reload and approve its current version.",
  LINE_HAS_UNRESOLVED_APPROVAL: 'This line holds an approval whose line moved or is ambiguous. Confirm where that one belongs, or withdraw it, first.',
  NOT_ASSOCIATED: 'Tie the take to its line before approving it.',
  NOT_BOUND: "This take's line changed, so it was not approved. Tie it to the line again.",
  PRIME_LINE: "Prime's lines use her own take, not a voice take.",
  NOT_DIALOGUE: 'Only spoken lines take a voice take.',
  DUPLICATE_BEAT: 'The script has two beats with this number, so lines in it cannot be tied safely. Fix the beat numbers in the Script tab.',
  NO_SUCH_LINE: 'That line is no longer in the script. Reload.',
  BAD_TYPE: "That file type can't be used. Use an audio file (.m4a, .mp3, .wav, .webm, .ogg, .opus, .aac).",
  NO_AUDIO: 'That file has no audio in it.',
  UNREADABLE: "That file isn't audio the server can read.",
  NO_DURATION: 'That file has no length the server can read.',
  TOO_LONG: 'That take is too long (10 minutes at most).',
  NO_FILE: 'No audio was sent. Try again.',
  VOICE_STUDIO_OFF: "Voice Studio isn't switched on here.",
  AUTH_GROUP_REQUIRED: 'Voice Studio is for admins only. Sign in with an admin account to record, review or approve takes.',
  NOT_FOUND: 'That take or approval is no longer there. Reload.',
  // Who a speaker is (Voice Identity Phase 1).
  IDENTITY_ALREADY_SET: "This take's speaker is already recorded, so nothing was changed. Reload to see it.",
  BAD_CHARACTER_ID: 'That is not a character, so nothing was recorded.',
  CHARACTER_NOT_FOUND: 'That character could not be found, so nothing was recorded. Reload.',
  CHARACTER_DELETED: 'That character has been deleted, so nothing was recorded.',
  CHARACTER_OUT_OF_SHOW: "That character is not in this episode's show, so nothing was recorded.",
  // A failed lookup, not an answer about any character: never shown as "no
  // such character" (Evoni's review of PR #4017, finding 3).
  IDENTITY_LOOKUP_FAILED: 'The characters could not be read just now, so nothing was recorded. Try again in a moment.',
};

/**
 * What to tell the person, from a failed request: { message, code, stale,
 * offline, sessionExpired }. Unknown codes show the server's own words.
 */
export function explainError(err, fallback = 'Something went wrong. Nothing was changed.') {
  const res = err?.response;
  const body = res?.data || {};
  const code = body.code || null;
  if (err?.sessionExpired) {
    return { code: 'SESSION', message: 'Your sign-in ended. Sign in again in another tab, then try again here: what you recorded is still on this page.', stale: false, offline: false, sessionExpired: true };
  }
  if (!res) {
    return { code: 'OFFLINE', message: "Couldn't reach the server, so nothing was saved. Check the connection and try again: what you recorded is still on this page.", stale: false, offline: true, sessionExpired: false };
  }
  if (res.status === 413) return { code: 'TOO_BIG', message: 'That file is too big to upload.', stale: false, offline: false, sessionExpired: false };
  let message = MESSAGES[code] || body.error || fallback;
  // The server's words name why the line no longer binds (moved, words changed…).
  if (code === 'NOT_BOUND' && body.error) message = `${body.error} Nothing was approved.`;
  return { code, message, stale: STALE.has(code), offline: false, sessionExpired: false };
}
