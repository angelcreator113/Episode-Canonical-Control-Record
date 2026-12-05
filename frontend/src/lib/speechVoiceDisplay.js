/**
 * speechVoiceDisplay — how a character's stored SPEECH voice reads on the page.
 *
 * The data comes from registry_characters.speech_voice (PR #4015) and is
 * already on the character the profile page fetches, so nothing here calls
 * anything. No provider is contacted from this file or from the card that
 * uses it.
 *
 * NOT a writing voice. voice_signature, demographic_voice_signature,
 * pulse_voices and the learned voice rules are all writing style; this is
 * sound only: which provider voice says a character's lines out loud.
 *
 * The labels mirror src/utils/speechVoice.js so the card shows exactly what
 * the server will accept. If that validator changes, these change with it.
 */

export const PROVIDER_LABELS = { elevenlabs: 'ElevenLabs' };

export const MODELS = ['eleven_multilingual_sts_v2', 'eleven_english_sts_v2'];
export const DEFAULT_MODEL = 'eleven_multilingual_sts_v2';
export const MODEL_LABELS = {
  eleven_multilingual_sts_v2: 'Multilingual v2',
  eleven_english_sts_v2: 'English v2',
};

// src/utils/speechVoice.js VOICE_ID_RE. The server is the guard; this only
// saves a round trip and says the same thing in the same words.
export const VOICE_ID_RE = /^[A-Za-z0-9]{1,64}$/;
export const NO_VOICE_ID = "A voice ID is required: the provider's own ID. A voice is never chosen by its display name.";
export const BAD_VOICE_ID = 'A voice ID is 1 to 64 letters and digits.';

/**
 * Settings the server accepts, in the order they read best.
 *
 * `unit` is a number from 0 to 1 anywhere in that range: the server checks
 * `v >= 0 && v <= 1` and nothing finer, so the form must not refuse 0.33.
 *
 * `tristate` is speaker boost (Evoni, 2026-12-05). The server accepts true
 * and false, and an omitted setting is neither: it leaves the choice to the
 * provider. Those are three different outcomes, so the form carries three
 * values — '' for the provider's default, 'true' and 'false' for a choice
 * made here — and only an explicit choice is sent.
 */
export const SETTING_ROWS = [
  ['stability', 'stability', 'unit'],
  ['similarity_boost', 'similarity', 'unit'],
  ['style', 'style', 'unit'],
  ['use_speaker_boost', 'speaker boost', 'tristate'],
];

/** The three answers for a tristate setting, as the form holds them. */
export const TRISTATE = [
  ['', 'Provider default'],
  ['true', 'On'],
  ['false', 'Off'],
];

/** A stored value to a form value: undefined and null mean the provider decides. */
export const tristateOf = (value) => (value === undefined || value === null ? '' : String(Boolean(value)));

/** The stored binding, or null when the character has none. Mirrors readBinding on the server. */
export function bindingOf(character) {
  const stored = character?.speech_voice;
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return null;
  return stored.voice_id ? stored : null;
}

export const providerLabel = (provider) => PROVIDER_LABELS[provider] || provider || '—';
export const modelLabel = (model) => MODEL_LABELS[model] || model || '—';

/** "stability 0.5 · similarity 0.8 · speaker boost on", or the provider's own defaults. */
export function settingsLine(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return 'Provider defaults';
  const parts = [];
  for (const [key, label, kind] of SETTING_ROWS) {
    const value = settings[key];
    if (value === undefined || value === null) continue;
    parts.push(kind === 'tristate' ? `${label} ${value ? 'on' : 'off'}` : `${label} ${value}`);
  }
  return parts.length ? parts.join(' · ') : 'Provider defaults';
}

export const dateLine = (iso) => {
  const at = iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime())) return null;
  return at.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

export const CONFIRMED_NOTE = 'Entered by an admin. Not checked against ElevenLabs — no provider call has been made.';

/**
 * How the voice ID came to be here — and what the page may therefore call it.
 *
 * `confirmed` is an admin typing an ID they read at the provider. That is all
 * the stored binding can ever say today: it carries confirmed_by and
 * confirmed_at, which record WHO typed it and WHEN, not that the provider
 * acknowledged the voice exists.
 *
 * `provider_verified` is reserved for a later, separately authorized stage
 * that performs a read-only voice lookup and records it as
 * speech_voice.verification.provider_checked_at. Nothing writes that field:
 * the server's buildBinding composes its output from a fixed field list and
 * drops anything else, so until that stage lands this returns `confirmed`
 * for every binding the server can store. The branch exists so the two can
 * never be conflated by accident, and the card never says "verified" of an
 * identity only a person vouched for.
 */
export function provenanceOf(binding) {
  if (!binding) return null;
  const checked = binding.verification && binding.verification.provider_checked_at;
  if (checked) {
    return {
      level: 'provider_verified',
      label: 'Verified with the provider',
      detail: dateLine(checked),
      note: null,
    };
  }
  const by = binding.confirmed_by || null;
  const on = dateLine(binding.confirmed_at);
  return {
    level: 'confirmed',
    label: 'Confirmed by an admin',
    detail: [by, on].filter(Boolean).join(' · ') || null,
    note: CONFIRMED_NOTE,
  };
}

/**
 * Conversion readiness — informational, and deliberately static.
 *
 * A stored voice is an identity, not a capability. Nothing in Prime Studios
 * converts audio today: speech-to-speech conversion is unimplemented, the
 * voice footage worker is switched off, and no provider request is made from
 * anywhere in the application. So this reports the state of the work, not
 * the state of a service: it probes nothing, asks no endpoint, and must
 * never be read as a live health check.
 */
export const CONVERSION_AVAILABLE = false;
export const CONVERSION_NOTE = 'A configured voice does not convert audio. Speech-to-speech conversion is not built yet, so nothing here sends audio to ElevenLabs.';

export function readinessOf(binding) {
  return {
    available: CONVERSION_AVAILABLE,
    rows: [
      { key: 'identity', label: 'Voice identity', ok: Boolean(binding), text: binding ? 'Set' : 'Not set' },
      { key: 'conversion', label: 'Speech-to-speech conversion', ok: CONVERSION_AVAILABLE, text: 'Not available yet' },
    ],
    note: CONVERSION_NOTE,
  };
}

/** Changing the voice is forward-only. True of the server: the write touches one column. */
export const NOT_RETROACTIVE = 'Changing this voice does not change any recorded take, approved line or finished episode. It applies only to conversions made afterwards.';

/**
 * A finalized character may still have their speech voice changed.
 *
 * Verified before writing this (Evoni's ruling 8, 2026-12-05): `finalized` is
 * a reversible editing convention, not an invariant. The server enforces it
 * on exactly two endpoints, both inner life (routes/characterRegistry.js,
 * "Unlock them to change their inner life"); PUT /characters/:id, which
 * carries every authored profile field, has no finalized check at all, and
 * the status route notes that reverting from finalized is allowed. So
 * nothing prohibits a forward-only speech voice change, and the card says so
 * rather than refusing it.
 */
export const FINALIZED_NOTE = 'This character is finalized. Their speech voice can still be changed — it affects only future conversions, never past takes.';

/** What the read view shows, one row per line, in order. */
export function speechRows(binding) {
  if (!binding) return [];
  return [
    { key: 'provider', label: 'Provider', text: providerLabel(binding.provider) },
    { key: 'voice_name', label: 'Voice name', text: binding.voice_name || 'Not recorded' },
    { key: 'voice_id', label: 'Voice ID', text: binding.voice_id, mono: true },
    { key: 'model_id', label: 'Speech-to-speech model', text: modelLabel(binding.model_id) },
    { key: 'settings', label: 'Voice settings', text: settingsLine(binding.settings) },
  ];
}

/** The body for the dedicated PUT. confirmed_by and confirmed_at are the server's. */
export function bodyOf(form) {
  const settings = {};
  for (const [key, , kind] of SETTING_ROWS) {
    const raw = form[key];
    if (kind === 'tristate') {
      // '' is the provider's default and is left out entirely. 'false' is a
      // choice and is sent, because off is not the same as unspecified.
      if (raw === 'true' || raw === true) settings[key] = true;
      else if (raw === 'false' || raw === false) settings[key] = false;
      continue;
    }
    if (raw === '' || raw === undefined || raw === null) continue;
    settings[key] = Number(raw);
  }
  const body = {
    provider: 'elevenlabs',
    voice_id: (form.voice_id || '').trim(),
    model_id: form.model_id || DEFAULT_MODEL,
  };
  const name = (form.voice_name || '').trim();
  if (name) body.voice_name = name;
  if (Object.keys(settings).length) body.settings = settings;
  return body;
}

/** The same refusals the server makes, before a pointless round trip. */
export function formError(form) {
  const id = (form.voice_id || '').trim();
  if (!id) return NO_VOICE_ID;
  if (!VOICE_ID_RE.test(id)) return BAD_VOICE_ID;
  for (const [key, label, kind] of SETTING_ROWS) {
    if (kind !== 'unit') continue;
    const raw = form[key];
    if (raw === '' || raw === undefined || raw === null) continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 1) return `${label} must be a number between 0 and 1.`;
  }
  return null;
}
