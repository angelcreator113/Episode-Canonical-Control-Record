/**
 * Speech voice on the character page (Evoni, 2026-12-05): the card sits first
 * in column one of Voice & Pulse, reads the binding the page already has,
 * writes through the dedicated ADMIN endpoint from PR #4015, calls an admin's
 * confirmation a confirmation, and never claims the provider verified it.
 */
import React from 'react';
import { vi, describe, beforeEach, test, expect } from 'vitest';
import { render, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock('../config/api', () => ({ API_URL: '/api/v1' }));

import api from '../services/api';
import { SpeechVoice } from './CharacterProfilePage';

const BINDING = {
  provider: 'elevenlabs', voice_id: 'Abc123XyZ', voice_name: 'Lala — Soft & Dramatic v1',
  model_id: 'eleven_multilingual_sts_v2', settings: { stability: 0.5, similarity_boost: 0.8, use_speaker_boost: true },
  confirmed_by: 'evoni@example.com', confirmed_at: '2026-12-04T10:00:00Z',
};
const LALA = { id: 'c-lala', display_name: 'Lala', status: 'accepted' };
const BOUND = { ...LALA, speech_voice: BINDING };

// Scoped to this render's own container, so a test that mounts the card
// twice still asks about the one it means.
const show = (character, onSaved = vi.fn()) => {
  const { container } = render(<MemoryRouter><SpeechVoice character={character} onSaved={onSaved} /></MemoryRouter>);
  return within(container).getByTestId('ch-speech-voice');
};

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  vi.mocked(api.put).mockResolvedValue({ data: { success: true, speech_voice: BINDING } });
});

describe('what the card shows', () => {
  test('no voice: it says so, offers one action, and invents no provider values', () => {
    const card = show(LALA);
    expect(within(card).getByTestId('ch-sv-empty').textContent).toBe('No speech voice set. Their lines have no provider voice yet.');
    expect(within(card).getByRole('button', { name: 'Set speech voice' })).toBeTruthy();
    // Nothing is prefilled for Lala: no ID, no provider name of a voice she may not have.
    expect(card.textContent).not.toContain('Soft & Dramatic');
    expect(card.textContent).not.toMatch(/Abc123/);
  });

  test('a voice: the five rows, from the character the page already read', () => {
    const card = show(BOUND);
    const rows = card.querySelectorAll('.ch-sv-rows li');
    expect([...rows].map((li) => li.textContent.replace(/\s+/g, ' ').trim())).toEqual([
      'Provider ElevenLabs',
      'Voice name Lala — Soft & Dramatic v1',
      'Voice ID Abc123XyZ',
      'Speech-to-speech model Multilingual v2',
      'Voice settings stability 0.5 · similarity 0.8 · speaker boost on',
    ]);
    // No request on mount: the binding came with the character.
    expect(api.get).not.toHaveBeenCalled();
  });

  test('the identity is confirmed by an admin and never called verified', () => {
    const card = show(BOUND);
    const badge = within(card).getByTestId('ch-sv-provenance');
    expect(badge.textContent).toContain('Confirmed by an admin');
    expect(badge.textContent).toContain('evoni@example.com');
    expect(card.textContent).toContain('Not checked against ElevenLabs');
    expect(card.textContent).not.toMatch(/verif/i);
  });

  test('conversion readiness is shown apart from the voice, and is not operational', () => {
    const card = show(BOUND);
    const block = within(card).getByTestId('ch-sv-readiness');
    expect(block.textContent).toContain('Conversion readiness');
    expect([...block.querySelectorAll('li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim())).toEqual([
      'Voice identity Set',
      'Speech-to-speech conversion Not available yet',
    ]);
    expect(block.textContent).toContain('does not convert audio');
  });

  test.each([['no voice', LALA], ['a voice', BOUND]])('the forward-only explanation is there with %s', (_label, character) => {
    const card = show(character);
    expect(within(card).getByTestId('ch-sv-forward-only').textContent)
      .toBe('Changing this voice does not change any recorded take, approved line or finished episode. It applies only to conversions made afterwards.');
  });
});

describe('changing the voice', () => {
  const openForm = (character = BOUND) => {
    const card = show(character);
    fireEvent.click(within(card).getByRole('button', { name: character.speech_voice ? 'Change' : 'Set speech voice' }));
    return card;
  };

  test('the save sends the provider, the id and the model, and never the provenance', async () => {
    const onSaved = vi.fn();
    const card = show(LALA, onSaved);
    fireEvent.click(within(card).getByRole('button', { name: 'Set speech voice' }));
    fireEvent.change(within(card).getByLabelText('Voice ID'), { target: { value: 'Abc123XyZ' } });
    fireEvent.change(within(card).getByLabelText('Voice name (optional)'), { target: { value: 'Lala — Soft & Dramatic v1' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save voice' }));

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    const [url, body] = api.put.mock.calls[0];
    expect(url).toBe('/api/v1/character-registry/characters/c-lala/speech-voice');
    expect(body).toEqual({
      provider: 'elevenlabs', voice_id: 'Abc123XyZ',
      voice_name: 'Lala — Soft & Dramatic v1', model_id: 'eleven_multilingual_sts_v2',
    });
    expect(body.confirmed_by).toBeUndefined();
    expect(body.confirmed_at).toBeUndefined();
    // The card takes the binding from the answer; it does not read it back.
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ speech_voice: BINDING }));
    expect(api.get).not.toHaveBeenCalled();
  });

  test('it writes the one endpoint and nothing about takes, approvals or episodes', async () => {
    const card = openForm(LALA);
    fireEvent.change(within(card).getByLabelText('Voice ID'), { target: { value: 'Zz9' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save voice' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.post).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
    for (const [url] of api.put.mock.calls) {
      expect(url).not.toMatch(/takes|approv|episode|voice-footage|line-voice/i);
    }
  });

  test('the model is a choice of the two speech-to-speech models', () => {
    const card = openForm();
    const select = within(card).getByLabelText('Speech-to-speech model');
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([
      ['eleven_multilingual_sts_v2', 'Multilingual v2'],
      ['eleven_english_sts_v2', 'English v2'],
    ]);
  });

  test('a name with no id is refused here, and nothing is sent', () => {
    const card = openForm(LALA);
    fireEvent.change(within(card).getByLabelText('Voice name (optional)'), { target: { value: 'Lala — Soft & Dramatic v1' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save voice' }));
    expect(api.put).not.toHaveBeenCalled();
    expect(within(card).getByRole('status').textContent).toContain('A voice ID is required');
  });

  test("a refusal from the server is shown in the server's own words", async () => {
    vi.mocked(api.put).mockRejectedValue({ response: { status: 400, data: { success: false, error: 'eleven_turbo_v2 is not a supported voice model. Supported: eleven_multilingual_sts_v2, eleven_english_sts_v2', code: 'BAD_MODEL' } } });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const card = openForm(LALA);
    fireEvent.change(within(card).getByLabelText('Voice ID'), { target: { value: 'Abc123' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save voice' }));
    await waitFor(() => expect(within(card).getByRole('status').textContent).toContain('is not a supported voice model'));
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  test('a write kept for an admin says so', async () => {
    vi.mocked(api.put).mockRejectedValue({ response: { status: 403, data: { code: 'AUTH_GROUP_REQUIRED', message: 'User must be in one of these groups: ADMIN' } } });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const card = openForm(LALA);
    fireEvent.change(within(card).getByLabelText('Voice ID'), { target: { value: 'Abc123' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save voice' }));
    await waitFor(() => expect(within(card).getByRole('status').textContent).toBe('Only an admin can change a speech voice.'));
    err.mockRestore();
  });

  test('Cancel leaves the stored voice alone', () => {
    const card = openForm();
    fireEvent.change(within(card).getByLabelText('Voice ID'), { target: { value: 'Different' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Cancel' }));
    expect(api.put).not.toHaveBeenCalled();
    expect(within(card).getByTestId('ch-sv-provenance').textContent).toContain('Confirmed by an admin');
    expect(card.textContent).toContain('Abc123XyZ');
  });
});

describe('voice settings follow the backend contract', () => {
  // Evoni, 2026-12-05, PR #4016 review.
  const open = (character) => {
    const card = show(character);
    fireEvent.click(within(card).getByRole('button', { name: character.speech_voice ? 'Change' : 'Set speech voice' }));
    return card;
  };

  test('speaker boost offers the provider default, on and off', () => {
    const card = open(BOUND);
    const select = within(card).getByLabelText('speaker boost');
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([
      ['', 'Provider default'],
      ['true', 'On'],
      ['false', 'Off'],
    ]);
  });

  test('a saved setting opens on its own value, so nothing is lost by editing', () => {
    const card = open(BOUND);
    expect(within(card).getByLabelText('speaker boost').value).toBe('true');
    expect(within(card).getByLabelText(/^stability/).value).toBe('0.5');
    expect(within(card).getByLabelText(/^similarity/).value).toBe('0.8');
    expect(within(card).getByLabelText(/^style/).value).toBe('');
    expect(within(card).getByLabelText('Voice ID').value).toBe('Abc123XyZ');
  });

  test('turning a saved true into an explicit off sends false', async () => {
    const card = open(BOUND);
    fireEvent.change(within(card).getByLabelText('speaker boost'), { target: { value: 'false' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save voice' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    const settings = api.put.mock.calls[0][1].settings;
    expect(settings.use_speaker_boost).toBe(false);
    expect('use_speaker_boost' in settings).toBe(true);
    // The rest of the saved settings go back untouched.
    expect(settings).toEqual({ stability: 0.5, similarity_boost: 0.8, use_speaker_boost: false });
  });

  test('choosing the provider default leaves the setting out of the body', async () => {
    const card = open(BOUND);
    fireEvent.change(within(card).getByLabelText('speaker boost'), { target: { value: '' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save voice' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    const settings = api.put.mock.calls[0][1].settings;
    expect('use_speaker_boost' in settings).toBe(false);
    expect(settings).toEqual({ stability: 0.5, similarity_boost: 0.8 });
  });

  test('the numbers accept anything the server does, including 0.33', async () => {
    const card = open(BOUND);
    const stability = within(card).getByLabelText(/^stability/);
    // The browser must not refuse a value for landing off a step grid.
    expect(stability.getAttribute('step')).toBe('any');
    expect(stability.getAttribute('min')).toBe('0');
    expect(stability.getAttribute('max')).toBe('1');
    fireEvent.change(stability, { target: { value: '0.33' } });
    fireEvent.change(within(card).getByLabelText(/^style/), { target: { value: '0.07' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save voice' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put.mock.calls[0][1].settings)
      .toEqual({ stability: 0.33, similarity_boost: 0.8, style: 0.07, use_speaker_boost: true });
  });

  test('a number outside the range is refused here, with nothing sent', () => {
    const card = open(BOUND);
    fireEvent.change(within(card).getByLabelText(/^stability/), { target: { value: '1.4' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save voice' }));
    expect(api.put).not.toHaveBeenCalled();
    expect(within(card).getByRole('status').textContent).toContain('stability must be a number between 0 and 1');
  });
});

describe('a finalized character', () => {
  // Ruling 8: `finalized` locks the two inner-life writes on the server and
  // nothing else, and it can be reverted, so a forward-only speech voice
  // change stays available — with the exception spelled out.
  const FINAL = { ...BOUND, status: 'finalized' };

  test('the voice can still be changed, and the card says what that means', async () => {
    const card = show(FINAL);
    expect(within(card).getByTestId('ch-sv-finalized').textContent)
      .toBe('This character is finalized. Their speech voice can still be changed — it affects only future conversions, never past takes.');
    fireEvent.click(within(card).getByRole('button', { name: 'Change' }));
    fireEvent.change(within(card).getByLabelText('Voice ID'), { target: { value: 'New9ID' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save voice' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
  });
});
