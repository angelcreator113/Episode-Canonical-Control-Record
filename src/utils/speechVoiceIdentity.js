'use strict';

/**
 * Which Registry Character a script's speaker is (Voice Identity Phase 1;
 * Evoni, 2026-12-05). Pure: no database, no models, no network, no
 * environment, no clock. Every candidate record is handed in by the caller,
 * which owns all database access.
 *
 * The rules, as ruled:
 * - **Exact normalised key matching only.** trim().toLowerCase() on both
 *   sides and nothing else. No slug coercion, no alias, no Feed handle, no
 *   display-name match, no first-name fallback, and no special case for any
 *   character. `mrs. dubois` does not match `mrs-dubois`.
 * - **The episode's show is the boundary.** The caller scopes `candidates`
 *   to that show; this module refuses a candidate that is out of scope or
 *   deleted even so. A character in another show therefore cannot create
 *   ambiguity here and can never be selected.
 * - **Never the first match.** Two matches are ambiguity for a person to
 *   settle, not something to resolve by recency or order.
 * - **The UUID is the identity.** A key or a name is a lookup hint and is
 *   never a reference to anything.
 * - **Identity is not voice readiness.** A character resolves whether or not
 *   they have a speech voice; `voice_configured` only reports which.
 *
 * Nothing here decides an HTTP status. The service maps a code to its own
 * fail(); the read path shows the status as words.
 */

const { readBinding } = require('./speechVoice');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a speaker resolves to against the show's live characters. */
const MATCH_STATUSES = Object.freeze(['resolved', 'ambiguous', 'not_found', 'no_show_scope', 'lookup_failed']);

/** What an association's already-stored identity is now, read against live data. */
const STORED_STATUSES = Object.freeze([
  'unset', 'resolved', 'resolved_key_mismatch', 'character_deleted', 'out_of_show', 'character_missing', 'lookup_failed',
]);

/** Why a selection was refused. The service turns these into its own failures. */
const SELECTION_CODES = Object.freeze([
  'IDENTITY_LOOKUP_FAILED', 'BAD_CHARACTER_ID', 'CHARACTER_NOT_FOUND', 'CHARACTER_DELETED', 'CHARACTER_OUT_OF_SHOW',
  'IDENTITY_KEY_MISMATCH',
]);

const REASONS = Object.freeze({
  resolved: 'This speaker is this character.',
  resolved_key_mismatch: 'Chosen by an admin. The script does not use this character\'s key.',
  ambiguous: 'More than one character in this show answers to this name. Choose which one.',
  not_found: 'No character in this show answers to this name.',
  no_show_scope: 'This episode is not in a show, so its characters cannot be looked up.',
  character_deleted: 'The character recorded here has been deleted.',
  out_of_show: 'The character recorded here is no longer in this episode\'s show.',
  character_missing: 'The character recorded here no longer exists.',
  unset: 'No character is recorded for this speaker yet.',
  // Not an answer about any character: the characters could not be read at
  // all. Never shown as "no character answers to this name", because that
  // would read as a fact about the registry when it is a fact about the
  // database being unreachable (Evoni's review of PR #4017, finding 3).
  lookup_failed: 'The show\'s characters could not be read just now, so who this speaker is was not looked up. Reload.',
});

/** A key or a speaker label, as it is compared: trimmed and lower case. Never used as a reference. */
const normaliseKey = (value) => String(value ?? '').trim().toLowerCase();

const isUuid = (value) => typeof value === 'string' && UUID_RE.test(value.trim());
const sameUuid = (a, b) => isUuid(a) && isUuid(b) && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether a character has a usable speech voice. Display only; it never decides identity. */
const voiceConfigured = (character) => Boolean(character && readBinding(character.speech_voice));

/** Neither the character nor its registry is soft-deleted. */
const isLive = (c) => Boolean(c) && c.character_deleted_at == null && c.registry_deleted_at == null;

/** The character's registry belongs to this show. A show-less registry is never in scope. */
const inShow = (c, showId) => Boolean(c) && isUuid(showId) && String(c.registry_show_id || '') === String(showId);

/** What a caller is told about one character: the UUID, plus hints. */
function shape(character) {
  return {
    registry_character_id: character.id,
    character_key: character.character_key,
    display_name: character.display_name,
    registry_id: character.registry_id,
    registry_title: character.registry_title ?? null,
    voice_configured: voiceConfigured(character),
  };
}

/**
 * The speaker's character, from the show's live characters.
 *
 * { speakerKey, showId, candidates } — candidates are plain records:
 * { id, character_key, display_name, speech_voice, registry_id,
 *   registry_title, registry_show_id, character_deleted_at, registry_deleted_at }.
 *
 * `candidatesAvailable` is false when the caller could not READ the
 * candidates (a failed query), as opposed to reading them and finding none.
 * The two must never be confused: an unreachable database is not a fact
 * about the registry, so it resolves to `lookup_failed`, never `not_found`,
 * and never to a character (Evoni's review of PR #4017, finding 3).
 *
 * Resolves { status, reason_text, resolved, options }:
 *   resolved          exactly one live in-show character has this key
 *   ambiguous         more than one does; `options` lists every one of them
 *   not_found         none does
 *   no_show_scope     the episode has no show
 *   lookup_failed     the characters could not be read; nothing is known
 *
 * Prime and non-dialogue are not statuses here: the caller refuses those
 * before any identity is considered, exactly as it does today.
 */
function matchSpeaker({ speakerKey, showId, candidates, candidatesAvailable = true } = {}) {
  const key = normaliseKey(speakerKey);
  const none = (status) => ({ status, reason_text: REASONS[status], resolved: null, options: [] });
  if (candidatesAvailable === false) return none('lookup_failed');
  if (!isUuid(showId)) return none('no_show_scope');
  if (!key) return none('not_found');

  const matches = (Array.isArray(candidates) ? candidates : [])
    .filter((c) => isLive(c) && inShow(c, showId) && normaliseKey(c.character_key) === key);

  if (!matches.length) return none('not_found');
  if (matches.length > 1) {
    return {
      status: 'ambiguous',
      reason_text: REASONS.ambiguous,
      resolved: null,
      options: matches.map(shape),
    };
  }
  return { status: 'resolved', reason_text: REASONS.resolved, resolved: shape(matches[0]), options: [] };
}

/**
 * What an association's stored identity is now.
 *
 * { registryCharacterId, speakerKey, showId, character, lookupFailed } —
 * `character` is the stored character's own live record looked up by id,
 * whatever show it is in now, or null when no row exists. Nothing here
 * replaces a stored id with another match: an identity that has gone invalid
 * says so and stays as it is.
 *
 * `lookupFailed` is true when the caller could not read the character at
 * all. A stored id then reads as `lookup_failed`, never `character_missing`:
 * "this character no longer exists" is a claim about the registry and must
 * not be made because a query failed (finding 3). With nothing stored there
 * is nothing to look up, so it stays `unset`.
 */
function storedIdentityState({ registryCharacterId, speakerKey, showId, character, lookupFailed = false } = {}) {
  const say = (status, c = null) => ({
    status,
    reason_text: REASONS[status],
    registry_character_id: registryCharacterId || null,
    character_key: c ? c.character_key : null,
    display_name: c ? c.display_name : null,
    registry_title: c ? (c.registry_title ?? null) : null,
    voice_configured: voiceConfigured(c),
  });

  if (!registryCharacterId) return say('unset');
  if (lookupFailed) return say('lookup_failed');
  if (!character) return say('character_missing');
  if (!isLive(character)) return say('character_deleted', character);
  if (!inShow(character, showId)) return say('out_of_show', character);
  if (normaliseKey(character.character_key) !== normaliseKey(speakerKey)) return say('resolved_key_mismatch', character);
  return say('resolved', character);
}

/**
 * Whether an admin's explicit choice may be recorded.
 *
 * { registryCharacterId, ack, speakerKey, showId, character } — `character`
 * is the chosen character's live record looked up by id, or null.
 *
 * `ack` is the acknowledgement of a key mismatch. It is not a flag but a
 * record of WHAT THE ADMIN WAS SHOWN: { registry_character_id,
 * character_key, speaker_key }. All three must still hold, or the warning is
 * given again (Evoni's review of PR #4017, additional verification):
 *   - the character must be the one acknowledged, so an acknowledgement
 *     cannot be replayed against a different selection;
 *   - the character's key must be the key that was in the warning, so a
 *     character renamed between the warning and the confirmation is shown
 *     afresh rather than recorded against words nobody read;
 *   - the script's speaker label must be the one that was in the warning.
 * (The line's own text and position are guarded upstream by the caller's
 * script-revision check, which refuses the whole write when the script was
 * saved since the page read it.)
 *
 * An `ack` of any other shape -- a bare id, a boolean, anything -- waives
 * nothing: it cannot carry what was reviewed, so it is treated as absent.
 * Every check below runs whether or not an acknowledgement was sent; `ack`
 * waives the mismatch warning and nothing else.
 *
 * Resolves { ok: true, mismatch } or { ok: false, code, detail }.
 */
function acknowledges(ack, { registryCharacterId, characterKey, speakerKey }) {
  if (!ack || typeof ack !== 'object' || Array.isArray(ack)) return false;
  return sameUuid(ack.registry_character_id, registryCharacterId)
    && normaliseKey(ack.character_key) === normaliseKey(characterKey)
    && normaliseKey(ack.speaker_key) === normaliseKey(speakerKey);
}

function checkSelection({ registryCharacterId, ack, speakerKey, showId, character, lookupFailed = false } = {}) {
  const no = (code, detail = null) => ({ ok: false, code, detail });
  if (!isUuid(registryCharacterId)) return no('BAD_CHARACTER_ID');
  // A failed read is not "no such character": nothing is recorded, and the
  // refusal says the lookup failed (finding 3).
  if (lookupFailed) return no('IDENTITY_LOOKUP_FAILED');
  if (!character) return no('CHARACTER_NOT_FOUND');
  if (!isLive(character)) return no('CHARACTER_DELETED');
  if (!inShow(character, showId)) return no('CHARACTER_OUT_OF_SHOW');

  const mismatch = normaliseKey(character.character_key) !== normaliseKey(speakerKey);
  if (mismatch && !acknowledges(ack, {
    registryCharacterId, characterKey: character.character_key, speakerKey,
  })) {
    return no('IDENTITY_KEY_MISMATCH', {
      speaker_key: normaliseKey(speakerKey) || null,
      character_key: character.character_key,
      display_name: character.display_name,
      registry_title: character.registry_title ?? null,
      // What a confirmation must send back, exactly as reviewed here.
      acknowledge_with: character.id,
      acknowledge: {
        registry_character_id: character.id,
        character_key: character.character_key,
        speaker_key: normaliseKey(speakerKey) || null,
      },
    });
  }
  return { ok: true, mismatch };
}

module.exports = {
  MATCH_STATUSES,
  acknowledges,
  STORED_STATUSES,
  SELECTION_CODES,
  REASONS,
  normaliseKey,
  isUuid,
  voiceConfigured,
  matchSpeaker,
  storedIdentityState,
  checkSelection,
};
