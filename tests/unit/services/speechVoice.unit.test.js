/**
 * Speech voice identity, the checks only (PR1, Evoni 2026-12-04). No
 * database, no network, no provider: buildBinding is pure.
 *
 * What these prove: a voice is never chosen by its display name, the server
 * owns confirmed_by/confirmed_at, and an unsupported provider, model or
 * setting is refused rather than stored.
 */
const {
  buildBinding, readBinding, SpeechVoiceError, DEFAULT_MODEL, MODELS, PROVIDERS,
} = require('../../../src/utils/speechVoice');

const ACTOR = 'evoni@primestudios.dev';
const VOICE = 'JBFqnCBsd6RMkjVDRZzb';
const ok = { provider: 'elevenlabs', voice_id: VOICE, voice_name: 'Lala — Soft & Dramatic v1' };
const build = (body, opts = {}) => buildBinding(body, { actor: ACTOR, ...opts });
const codeOf = (body, opts = {}) => {
  try {
    build(body, opts);
    return null;
  } catch (err) {
    if (!(err instanceof SpeechVoiceError)) throw err;
    return err.code;
  }
};

describe('speech voice identity', () => {
  test('a confirmed binding keeps the id, the name and the default model', () => {
    const now = new Date('2026-12-04T10:00:00.000Z');
    expect(build(ok, { now })).toEqual({
      provider: 'elevenlabs',
      voice_id: VOICE,
      voice_name: 'Lala — Soft & Dramatic v1',
      model_id: DEFAULT_MODEL,
      settings: {},
      confirmed_by: ACTOR,
      confirmed_at: '2026-12-04T10:00:00.000Z',
    });
    expect(DEFAULT_MODEL).toBe('eleven_multilingual_sts_v2');
  });

  test('the provider voice id is required: a display name alone is refused', () => {
    expect(codeOf({ provider: 'elevenlabs', voice_name: 'Lala — Soft & Dramatic v1' })).toBe('NO_VOICE_ID');
    expect(codeOf({ provider: 'elevenlabs', voice_id: '   ' })).toBe('NO_VOICE_ID');
    // No name is ever turned into an id.
    expect(codeOf({ provider: 'elevenlabs', voice_name: 'Rachel' })).toBe('NO_VOICE_ID');
  });

  test('a malformed voice id is refused', () => {
    for (const id of ['has space', 'has-dash', 'has_underscore', 'a'.repeat(65), 'quote"', '../etc']) {
      expect(codeOf({ ...ok, voice_id: id })).toBe('BAD_VOICE_ID');
    }
    // 64 characters is the gateway's own limit and is accepted.
    expect(build({ ...ok, voice_id: 'a'.repeat(64) }).voice_id).toBe('a'.repeat(64));
  });

  test('only a supported provider is accepted, case and spacing forgiven', () => {
    expect(build({ ...ok, provider: '  ElevenLabs ' }).provider).toBe('elevenlabs');
    expect(codeOf({ ...ok, provider: 'openai' })).toBe('BAD_PROVIDER');
    expect(codeOf({ ...ok, provider: '' })).toBe('NO_PROVIDER');
    expect(codeOf({ voice_id: VOICE })).toBe('NO_PROVIDER');
    expect(PROVIDERS).toEqual(['elevenlabs']);
  });

  test('only the two documented Voice Changer models are accepted', () => {
    for (const model of MODELS) expect(build({ ...ok, model_id: model }).model_id).toBe(model);
    expect(MODELS).toEqual(['eleven_multilingual_sts_v2', 'eleven_english_sts_v2']);
    // A text-to-speech model is not a voice-changer model.
    expect(codeOf({ ...ok, model_id: 'eleven_turbo_v2' })).toBe('BAD_MODEL');
    expect(codeOf({ ...ok, model_id: 'made_up' })).toBe('BAD_MODEL');
    // Absent means the recommended default, not a refusal.
    expect(build({ ...ok, model_id: null }).model_id).toBe(DEFAULT_MODEL);
  });

  test('supported settings pass; unknown keys and out-of-range values are refused', () => {
    const settings = { stability: 0.5, similarity_boost: 0.75, style: 0, use_speaker_boost: true };
    expect(build({ ...ok, settings }).settings).toEqual(settings);
    expect(build({ ...ok }).settings).toEqual({});
    expect(codeOf({ ...ok, settings: { speed: 1.2 } })).toBe('BAD_SETTINGS');
    expect(codeOf({ ...ok, settings: { stability: 1.5 } })).toBe('BAD_SETTINGS');
    expect(codeOf({ ...ok, settings: { stability: -0.1 } })).toBe('BAD_SETTINGS');
    expect(codeOf({ ...ok, settings: { stability: '0.5' } })).toBe('BAD_SETTINGS');
    expect(codeOf({ ...ok, settings: { use_speaker_boost: 'yes' } })).toBe('BAD_SETTINGS');
    expect(codeOf({ ...ok, settings: [] })).toBe('BAD_SETTINGS');
  });

  test('the server owns confirmed_by and confirmed_at; a request cannot send them', () => {
    expect(codeOf({ ...ok, confirmed_by: 'someone-else@example.com' })).toBe('SERVER_OWNED_FIELD');
    expect(codeOf({ ...ok, confirmed_at: '1999-01-01T00:00:00.000Z' })).toBe('SERVER_OWNED_FIELD');
    // They come from the actor and the clock, not the body.
    const binding = build(ok, { now: new Date('2026-12-04T11:22:33.000Z') });
    expect(binding.confirmed_by).toBe(ACTOR);
    expect(binding.confirmed_at).toBe('2026-12-04T11:22:33.000Z');
  });

  test('an unidentified administrator cannot confirm a binding', () => {
    expect(() => buildBinding(ok, { actor: null })).toThrow(SpeechVoiceError);
    expect(codeOf(ok, { actor: '' })).toBe('NO_ACTOR');
  });

  test('a body that is not an object is refused', () => {
    for (const body of [null, undefined, 'elevenlabs', 7, []]) expect(codeOf(body)).toBe('BAD_BODY');
  });

  test('voice_name is optional, trimmed, and never required for an identity', () => {
    expect(build({ provider: 'elevenlabs', voice_id: VOICE }).voice_name).toBeNull();
    expect(build({ ...ok, voice_name: '  Lala  ' }).voice_name).toBe('Lala');
    expect(build({ ...ok, voice_name: '   ' }).voice_name).toBeNull();
    expect(codeOf({ ...ok, voice_name: 'x'.repeat(201) })).toBe('BAD_VOICE_NAME');
    expect(codeOf({ ...ok, voice_name: 42 })).toBe('BAD_VOICE_NAME');
  });

  test('readBinding: a stored binding comes back, anything without an id reads as none', () => {
    const binding = build(ok);
    expect(readBinding(binding)).toBe(binding);
    for (const stored of [null, undefined, {}, { provider: 'elevenlabs' }, 'x', []]) {
      expect(readBinding(stored)).toBeNull();
    }
  });
});
