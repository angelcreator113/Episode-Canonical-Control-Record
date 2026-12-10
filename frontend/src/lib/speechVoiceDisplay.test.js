/**
 * speechVoiceDisplay — the labels and refusals behind the Speech voice card.
 * Pure: nothing here renders, fetches or contacts a provider.
 */
import { describe, test, expect } from 'vitest';
import {
  bindingOf, speechRows, provenanceOf, readinessOf, bodyOf, formError,
  settingsLine, modelLabel, providerLabel, MODELS, DEFAULT_MODEL,
  CONVERSION_AVAILABLE, NO_VOICE_ID, BAD_VOICE_ID, TRISTATE, tristateOf,
} from './speechVoiceDisplay';

const BINDING = {
  provider: 'elevenlabs', voice_id: 'Abc123XyZ', voice_name: 'Lala — Soft & Dramatic v1',
  model_id: 'eleven_multilingual_sts_v2', settings: { stability: 0.5, use_speaker_boost: true },
  confirmed_by: 'evoni@example.com', confirmed_at: '2026-12-04T10:00:00Z',
};

describe('bindingOf', () => {
  test('a row without a voice id is no binding', () => {
    expect(bindingOf({ speech_voice: BINDING })).toEqual(BINDING);
    expect(bindingOf({ speech_voice: { provider: 'elevenlabs' } })).toBe(null);
    expect(bindingOf({ speech_voice: null })).toBe(null);
    expect(bindingOf({ speech_voice: [] })).toBe(null);
    expect(bindingOf(undefined)).toBe(null);
  });
});

describe('labels', () => {
  test('provider, model and settings read as words, not identifiers', () => {
    expect(providerLabel('elevenlabs')).toBe('ElevenLabs');
    expect(modelLabel('eleven_multilingual_sts_v2')).toBe('Multilingual v2');
    expect(modelLabel('eleven_english_sts_v2')).toBe('English v2');
    expect(settingsLine({ stability: 0.5, similarity_boost: 0.8, style: 0.3, use_speaker_boost: false }))
      .toBe('stability 0.5 · similarity 0.8 · style 0.3 · speaker boost off');
  });
  test('no settings means the provider decides, and says so', () => {
    expect(settingsLine({})).toBe('Provider defaults');
    expect(settingsLine(undefined)).toBe('Provider defaults');
  });
  test('the five rows, in order, with a missing name named as missing', () => {
    expect(speechRows(BINDING).map((r) => [r.label, r.text])).toEqual([
      ['Provider', 'ElevenLabs'],
      ['Voice name', 'Lala — Soft & Dramatic v1'],
      ['Voice ID', 'Abc123XyZ'],
      ['Speech-to-speech model', 'Multilingual v2'],
      ['Voice settings', 'stability 0.5 · speaker boost on'],
    ]);
    expect(speechRows({ ...BINDING, voice_name: null })[1].text).toBe('Not recorded');
    expect(speechRows(null)).toEqual([]);
  });
});

describe('provenance — an admin confirming is not the provider verifying', () => {
  test('a stored binding is confirmed, never verified, and says who and when', () => {
    const p = provenanceOf(BINDING);
    expect(p.level).toBe('confirmed');
    expect(p.label).toBe('Confirmed by an admin');
    expect(p.detail).toContain('evoni@example.com');
    expect(p.note).toContain('Not checked against ElevenLabs');
    expect(p.label).not.toMatch(/verif/i);
  });
  test('confirmed_by and confirmed_at alone never make it verified', () => {
    // Everything the merged server can store, including a binding that
    // carries nothing else: all of it is confirmation, not verification.
    for (const b of [BINDING, { voice_id: 'x' }, { voice_id: 'x', confirmed_by: 'a@b.c' }]) {
      expect(provenanceOf(b).level).toBe('confirmed');
    }
  });
  test('only a recorded provider check could read as verified (no code writes it today)', () => {
    const p = provenanceOf({ ...BINDING, verification: { provider_checked_at: '2026-12-05T00:00:00Z' } });
    expect(p.level).toBe('provider_verified');
  });
  test('no binding, no claim', () => {
    expect(provenanceOf(null)).toBe(null);
  });
});

describe('conversion readiness is informational', () => {
  test('a set voice does not make conversion available', () => {
    const r = readinessOf(BINDING);
    expect(CONVERSION_AVAILABLE).toBe(false);
    expect(r.available).toBe(false);
    expect(r.rows.map((x) => [x.label, x.ok, x.text])).toEqual([
      ['Voice identity', true, 'Set'],
      ['Speech-to-speech conversion', false, 'Not available yet'],
    ]);
    expect(r.note).toContain('does not convert audio');
  });
  test('with no voice, neither row is ready', () => {
    expect(readinessOf(null).rows.map((x) => x.ok)).toEqual([false, false]);
  });
});

describe('the body sent to the server', () => {
  test('provider is fixed, blanks are omitted, numbers are numbers', () => {
    expect(bodyOf({
      voice_id: '  Abc123  ', voice_name: '  Lala  ', model_id: 'eleven_english_sts_v2',
      stability: '0.5', similarity_boost: '', style: '0', use_speaker_boost: true,
    })).toEqual({
      provider: 'elevenlabs', voice_id: 'Abc123', voice_name: 'Lala',
      model_id: 'eleven_english_sts_v2', settings: { stability: 0.5, style: 0, use_speaker_boost: true },
    });
  });
  test('an empty form still names the provider and the default model, and sends no settings', () => {
    expect(bodyOf({ voice_id: 'x', voice_name: '  ', model_id: '', use_speaker_boost: '' }))
      .toEqual({ provider: 'elevenlabs', voice_id: 'x', model_id: DEFAULT_MODEL });
    expect(MODELS).toContain(DEFAULT_MODEL);
  });
  test('the server owns the provenance: the body never carries it', () => {
    const body = bodyOf({ voice_id: 'x', confirmed_by: 'someone@else', confirmed_at: '2020-01-01' });
    expect(body.confirmed_by).toBeUndefined();
    expect(body.confirmed_at).toBeUndefined();
  });
});

describe('speaker boost: off is not the same as unspecified', () => {
  // Evoni, 2026-12-05: the server takes true and false; leaving it out hands
  // the choice to the provider. Three outcomes, so three answers.
  test('the control offers exactly the three states', () => {
    expect(TRISTATE).toEqual([['', 'Provider default'], ['true', 'On'], ['false', 'Off']]);
  });

  test('a stored value opens on the matching answer, and an absent one on the default', () => {
    expect(tristateOf(true)).toBe('true');
    expect(tristateOf(false)).toBe('false');
    expect(tristateOf(undefined)).toBe('');
    expect(tristateOf(null)).toBe('');
  });

  test('turning a saved true into an explicit false sends false, not nothing', () => {
    const body = bodyOf({ voice_id: 'x', use_speaker_boost: 'false' });
    expect(body.settings).toEqual({ use_speaker_boost: false });
    expect('use_speaker_boost' in body.settings).toBe(true);
  });

  test('choosing the provider default leaves the setting out altogether', () => {
    expect(bodyOf({ voice_id: 'x', use_speaker_boost: '' }).settings).toBeUndefined();
    // And with another setting present, the key is still absent rather than false.
    const body = bodyOf({ voice_id: 'x', stability: '0.4', use_speaker_boost: '' });
    expect(body.settings).toEqual({ stability: 0.4 });
  });

  test('explicitly on still sends true', () => {
    expect(bodyOf({ voice_id: 'x', use_speaker_boost: 'true' }).settings).toEqual({ use_speaker_boost: true });
  });

  test('the three states read differently on the card', () => {
    expect(settingsLine({ use_speaker_boost: true })).toBe('speaker boost on');
    expect(settingsLine({ use_speaker_boost: false })).toBe('speaker boost off');
    expect(settingsLine({})).toBe('Provider defaults');
  });
});

describe('the refusals the page makes before asking', () => {
  test('a name is not an identity', () => {
    expect(formError({ voice_id: '', voice_name: 'Lala — Soft & Dramatic v1' })).toBe(NO_VOICE_ID);
    expect(formError({ voice_id: '   ' })).toBe(NO_VOICE_ID);
  });
  test('a malformed id and an out-of-range setting are named', () => {
    expect(formError({ voice_id: 'has space' })).toBe(BAD_VOICE_ID);
    expect(formError({ voice_id: 'a-b' })).toBe(BAD_VOICE_ID);
    expect(formError({ voice_id: 'ok', stability: '1.5' })).toMatch(/stability must be a number between 0 and 1/);
    expect(formError({ voice_id: 'ok', style: 'x' })).toMatch(/style must be a number between 0 and 1/);
  });
  test('a plain id with no settings is fine', () => {
    expect(formError({ voice_id: 'Abc123', stability: '', similarity_boost: undefined })).toBe(null);
  });

  test('any value the server accepts is accepted here, not just round ones', () => {
    // The server checks 0 <= v <= 1 and nothing finer, so 0.33 and 0.07 are
    // valid settings and the form must not refuse them (Evoni, 2026-12-05).
    for (const v of ['0', '0.07', '0.33', '0.333333', '1']) {
      expect(formError({ voice_id: 'ok', stability: v })).toBe(null);
    }
    expect(bodyOf({ voice_id: 'ok', stability: '0.33', style: '0.07' }).settings)
      .toEqual({ stability: 0.33, style: 0.07 });
    expect(formError({ voice_id: 'ok', stability: '-0.01' })).toMatch(/between 0 and 1/);
    expect(formError({ voice_id: 'ok', stability: '1.01' })).toMatch(/between 0 and 1/);
  });
});
