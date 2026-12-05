'use strict';

/**
 * A character's SPEECH voice identity: which provider voice says their lines
 * out loud (Evoni's Voice Identity PR1 authorization, 2026-12-04).
 *
 * NOT a writing voice. Four fields in this codebase already mean writing
 * style, and none of them is this one:
 *   - registry_characters.voice_signature        (JSONB; dialogue patterns)
 *   - registry_characters.demographic_voice_signature (TEXT)
 *   - pulse_voices                               (a posting voice profile)
 *   - character_voice_lines / voice_rules / voice_signals (learned prose voice)
 * This module is only about sound, and the column is named speech_voice so
 * the two can never be confused at a glance.
 *
 * What it does NOT do: no provider call, no voice listing, no conversion, no
 * audio. Storing an identity here changes no existing audio, no take, no
 * approval and no episode. It is a name Prime Studios keeps on a character.
 *
 * Why the voice id must be given explicitly (Evoni, 2026-12-04): a display
 * name is not an identity. Two voices can share a name, a voice can be
 * renamed, and a cloned voice can be recreated with the same name and a
 * different id. So a binding is refused unless it carries the actual
 * provider voice id, whatever name accompanies it. voice_name is stored only
 * so a later rename is detectable; it is never used to choose a voice.
 *
 * Supported values are deliberately narrow, and taken from the provider's
 * published contract read on 2026-12-04:
 *   - the voice id shape matches the pattern the egress gateway's provider
 *     operation allowlist (operationCatalog) uses for that path parameter,
 *     [A-Za-z0-9]{1,64}, so a value accepted here cannot be refused there.
 *     Named, not required: nothing in this module loads that allowlist, and
 *     the guard test that keeps the gateway core unreferenced is the reason
 *     this comment names no path under it;
 *   - the two models are the Voice Changer models ElevenLabs documents.
 *     eleven_multilingual_sts_v2 is the documented recommendation ("often
 *     outperforms eleven_english_sts_v2 even for English content");
 *     eleven_english_sts_v2 "only supports English".
 *   - the four settings keys are ElevenLabs' voice_settings fields.
 * Anything else is refused rather than stored, so an unsupported value
 * cannot sit in the database waiting to fail much later.
 *
 * confirmed_by and confirmed_at are never read from the request: the route
 * derives them from the authenticated ADMIN and the server clock.
 */

const PROVIDERS = Object.freeze(['elevenlabs']);
const MODELS = Object.freeze(['eleven_multilingual_sts_v2', 'eleven_english_sts_v2']);
const DEFAULT_MODEL = 'eleven_multilingual_sts_v2';
const VOICE_ID_RE = /^[A-Za-z0-9]{1,64}$/;
const NAME_MAX = 200;

/** Settings we accept, with their check. Unknown keys are refused. */
const SETTINGS = Object.freeze({
  stability: 'unit',
  similarity_boost: 'unit',
  style: 'unit',
  use_speaker_boost: 'boolean',
});

/** Fields the server owns; a request that sends one is refused, never silently overridden. */
const SERVER_OWNED = Object.freeze(['confirmed_by', 'confirmed_at']);

class SpeechVoiceError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const bad = (code, message) => { throw new SpeechVoiceError(code, message); };
const isUnit = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function readSettings(raw) {
  if (raw === undefined || raw === null) return {};
  if (!isPlainObject(raw)) bad('BAD_SETTINGS', 'settings must be an object');
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    const kind = SETTINGS[key];
    if (!kind) {
      bad('BAD_SETTINGS', `settings.${key} is not a supported setting. Supported: ${Object.keys(SETTINGS).join(', ')}`);
    }
    if (kind === 'unit' && !isUnit(value)) bad('BAD_SETTINGS', `settings.${key} must be a number between 0 and 1`);
    if (kind === 'boolean' && typeof value !== 'boolean') bad('BAD_SETTINGS', `settings.${key} must be true or false`);
    out[key] = value;
  }
  return out;
}

/**
 * Validate a binding and return the row to store.
 *
 * body: { provider, voice_id, voice_name?, model_id?, settings? }
 * actor: the authenticated ADMIN; now: the server clock.
 * Throws SpeechVoiceError; never returns a partially valid binding.
 */
function buildBinding(body, { actor, now = new Date() } = {}) {
  if (!isPlainObject(body)) bad('BAD_BODY', 'A speech voice must be an object');
  if (!actor) bad('NO_ACTOR', 'The signed-in administrator could not be identified');

  for (const field of SERVER_OWNED) {
    if (body[field] !== undefined) {
      bad('SERVER_OWNED_FIELD', `${field} is set by the server and cannot be sent`);
    }
  }

  const provider = typeof body.provider === 'string' ? body.provider.trim().toLowerCase() : '';
  if (!provider) bad('NO_PROVIDER', `provider is required. Supported: ${PROVIDERS.join(', ')}`);
  if (!PROVIDERS.includes(provider)) bad('BAD_PROVIDER', `${provider} is not a supported provider. Supported: ${PROVIDERS.join(', ')}`);

  // The identity itself. A name never stands in for it.
  const voiceId = typeof body.voice_id === 'string' ? body.voice_id.trim() : '';
  if (!voiceId) {
    bad('NO_VOICE_ID', 'voice_id is required: the provider\'s own voice id. A voice is never chosen by its display name.');
  }
  if (!VOICE_ID_RE.test(voiceId)) bad('BAD_VOICE_ID', 'voice_id must be 1 to 64 letters and digits');

  let voiceName = null;
  if (body.voice_name !== undefined && body.voice_name !== null) {
    if (typeof body.voice_name !== 'string') bad('BAD_VOICE_NAME', 'voice_name must be text');
    voiceName = body.voice_name.trim() || null;
    if (voiceName && voiceName.length > NAME_MAX) bad('BAD_VOICE_NAME', `voice_name can be at most ${NAME_MAX} characters`);
  }

  const modelId = body.model_id === undefined || body.model_id === null || body.model_id === ''
    ? DEFAULT_MODEL
    : String(body.model_id).trim();
  if (!MODELS.includes(modelId)) bad('BAD_MODEL', `${modelId} is not a supported voice model. Supported: ${MODELS.join(', ')}`);

  return {
    provider,
    voice_id: voiceId,
    voice_name: voiceName,
    model_id: modelId,
    settings: readSettings(body.settings),
    confirmed_by: actor,
    confirmed_at: now.toISOString(),
  };
}

/** What a GET returns: the stored binding, or null when a character has none. */
const readBinding = (stored) => (isPlainObject(stored) && stored.voice_id ? stored : null);

module.exports = {
  SpeechVoiceError, buildBinding, readBinding,
  PROVIDERS, MODELS, DEFAULT_MODEL, SETTINGS, SERVER_OWNED, VOICE_ID_RE,
};
