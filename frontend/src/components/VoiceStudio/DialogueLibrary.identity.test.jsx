/**
 * The Dialogue Library's speaker identity (Voice Identity Phase 1; Evoni,
 * 2026-12-05): the one write this otherwise read-only component has.
 *
 * What these prove:
 *  - the character is reported, never decided here: every state comes from
 *    the server's `identity` / `recorded` on the line;
 *  - a resolved speaker offers one confirmation, and it sends that
 *    character's id with no acknowledgement;
 *  - an unresolved speaker offers a choice, and only takes already tied to
 *    the line with no character recorded are written;
 *  - a key mismatch is not reported as an error: the warning appears, and
 *    "Record anyway" sends the SAME id the server named as the
 *    acknowledgement, so it cannot land on another choice;
 *  - a line whose character is already recorded offers nothing;
 *  - without edit rights, or with no tied take, nothing is offered.
 *
 * No jest-dom matchers and no user-event: neither is set up in this project
 * (no setupFiles in vitest.config.js, and @testing-library/user-event is not
 * a dependency), so this reads textContent and fires events directly, as the
 * other component tests here do.
 */
import React from 'react';
import { vi, describe, beforeEach, test, expect } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

vi.mock('../../lib/voiceStudioApi', () => ({
  voiceStudioApi: { history: vi.fn(), tie: vi.fn() },
  explainError: (err, fallback) => ({ code: err?.response?.data?.code || null, message: err?.response?.data?.error || fallback }),
}));

import { voiceStudioApi } from '../../lib/voiceStudioApi';
import DialogueLibrary from './DialogueLibrary';

const LALA = 'f0000000-0000-4000-8000-000000000001';
const STYLIST = 'f0000000-0000-4000-8000-000000000002';
const BRAND = 'f0000000-0000-4000-8000-000000000003';

const character = (id, key, name, extra = {}) => ({
  registry_character_id: id, character_key: key, display_name: name, registry_title: 'LalaVerse', voice_configured: false, ...extra,
});
const take = (id, { associated = true, identity = { status: 'unset' } } = {}) => ({
  id, association_id: associated ? `as-${id}` : null, label: id, in_ms: 0, out_ms: 2000, speaker_identity: identity,
});
const line = (over = {}) => ({
  key: '6:0', beat_number: 6, line_index: 0, speaker_key: 'lala', speaker_written: 'Lala', words: 'This is my moment.',
  spoken: true, prime: false, status: 'takes', approval: null, takes: [take('t1')], identity: null, recorded: [], ...over,
});
const arranged = (l, showCharacters = []) => ({
  beats: [{ beat_number: 6, lines: [l] }],
  speakers: [{ key: l.speaker_key, name: l.speaker_written || l.speaker_key }],
  showCharacters,
  unassigned: [],
  totals: {},
});
const STATUS_LABEL = { approved: 'Approved', review: 'Needs review', outdated: 'Outdated', takes: 'Takes', none: 'No take', prime: 'Prime', action: 'Action' };

const show = (l, { showCharacters = [], canEdit = true } = {}) => {
  const onChanged = vi.fn();
  const onMessage = vi.fn();
  render(
    <DialogueLibrary
      episodeId="ep-1"
      arranged={arranged(l, showCharacters)}
      statusLabel={STATUS_LABEL}
      audition={{ playingId: null, play: vi.fn(), stop: vi.fn(), error: null }}
      onOpenLine={vi.fn()}
      scriptRevision="sr1-abc"
      canEdit={canEdit}
      onChanged={onChanged}
      onMessage={onMessage}
    />,
  );
  return { onChanged, onMessage };
};
const state = () => screen.getByTestId('vs-ident-state-6:0').textContent;
const maybe = (id) => screen.queryByTestId(id);

beforeEach(() => {
  cleanup();
  vi.resetAllMocks();
  // The approval history is not what these test, and a promise that settles
  // after a synchronous test would set state outside act(): it stays pending.
  voiceStudioApi.history.mockReturnValue(new Promise(() => {}));
  voiceStudioApi.tie.mockResolvedValue({});
});

describe("who a line's speaker is", () => {
  test('a resolved speaker is named, and confirming sends that id with no acknowledgement', async () => {
    const { onChanged } = show(line({
      identity: { status: 'resolved', resolved: character(LALA, 'lala', 'Lala'), reason_text: null },
    }));

    expect(state()).toContain('Lala');
    expect(state()).toContain('no speech voice set');

    fireEvent.click(screen.getByTestId('vs-ident-confirm-6:0'));
    await waitFor(() => expect(voiceStudioApi.tie).toHaveBeenCalledTimes(1));
    expect(voiceStudioApi.tie).toHaveBeenCalledWith('ep-1', 't1', {
      scriptRevision: 'sr1-abc', beatNumber: 6, lineIndex: 0, registryCharacterId: LALA, mismatchAck: null,
    });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  test('only takes tied to the line with no character recorded are written', async () => {
    show(line({
      identity: { status: 'resolved', resolved: character(LALA, 'lala', 'Lala', { voice_configured: true }), reason_text: null },
      takes: [
        take('tied-unset'),
        take('tied-already', { identity: { status: 'resolved', display_name: 'Lala', voice_configured: true } }),
        take('loose', { associated: false }),
      ],
    }));

    fireEvent.click(screen.getByTestId('vs-ident-confirm-6:0'));
    await waitFor(() => expect(voiceStudioApi.tie).toHaveBeenCalledTimes(1));
    expect(voiceStudioApi.tie.mock.calls[0][1]).toBe('tied-unset');
  });

  test('an unresolved speaker offers the show’s characters, and sends the one chosen', async () => {
    show(
      line({ speaker_key: 'mrs. dubois', speaker_written: 'Mrs. Dubois', identity: { status: 'not_found', reason_text: 'No character in this show uses “mrs. dubois”.' } }),
      { showCharacters: [character(LALA, 'lala', 'Lala'), character(STYLIST, 'the-stylist', 'The Stylist')] },
    );

    expect(state()).toContain('No character in this show uses');
    expect(maybe('vs-ident-confirm-6:0')).toBeNull();
    // Nothing is sent until a character is picked.
    expect(screen.getByTestId('vs-ident-use-6:0').disabled).toBe(true);

    fireEvent.change(screen.getByTestId('vs-ident-pick-6:0'), { target: { value: STYLIST } });
    fireEvent.click(screen.getByTestId('vs-ident-use-6:0'));
    await waitFor(() => expect(voiceStudioApi.tie).toHaveBeenCalledTimes(1));
    expect(voiceStudioApi.tie.mock.calls[0][2]).toMatchObject({ registryCharacterId: STYLIST, mismatchAck: null });
  });

  test('an ambiguous speaker is told apart by key and registry, from the server’s own options', () => {
    show(line({
      identity: {
        status: 'ambiguous',
        reason_text: 'Two characters in this show use “lala”.',
        options: [character(LALA, 'lala', 'Lala'), character(BRAND, 'lala', 'Lala', { registry_title: 'The LalaVerse Brands' })],
      },
    }), { showCharacters: [character(STYLIST, 'the-stylist', 'The Stylist')] });

    const labels = [...screen.getByTestId('vs-ident-pick-6:0').querySelectorAll('option')].map((o) => o.textContent);
    // The server's options, not the whole show: the stylist is not offered here.
    expect(labels).toEqual(['Not chosen', 'Lala · lala · LalaVerse', 'Lala · lala · The LalaVerse Brands']);
  });

  test('a key mismatch is a confirmation, not an error, and it carries the id the server named', async () => {
    voiceStudioApi.tie.mockRejectedValueOnce({
      response: { status: 409, data: { code: 'IDENTITY_KEY_MISMATCH', acknowledge_with: STYLIST, character_key: 'the-stylist', display_name: 'The Stylist', registry_title: 'LalaVerse', speaker_key: 'mrs. dubois' } },
    });
    const { onMessage, onChanged } = show(
      line({ speaker_key: 'mrs. dubois', speaker_written: 'Mrs. Dubois', identity: { status: 'not_found', reason_text: 'No character in this show uses “mrs. dubois”.' } }),
      { showCharacters: [character(STYLIST, 'the-stylist', 'The Stylist')] },
    );

    fireEvent.change(screen.getByTestId('vs-ident-pick-6:0'), { target: { value: STYLIST } });
    fireEvent.click(screen.getByTestId('vs-ident-use-6:0'));

    const warning = await screen.findByTestId('vs-ident-ack-6:0');
    expect(warning.textContent).toContain('The script says “mrs. dubois”');
    expect(warning.textContent).toContain('The Stylist’s key is “the-stylist”');
    // The refusal was not reported as a failure, and nothing was reloaded.
    expect(onMessage).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('vs-ident-ack-yes-6:0'));
    await waitFor(() => expect(voiceStudioApi.tie).toHaveBeenCalledTimes(2));
    // The acknowledgement is the id the server named, on the same choice.
    expect(voiceStudioApi.tie.mock.calls[1][2]).toMatchObject({ registryCharacterId: STYLIST, mismatchAck: STYLIST });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  test('cancelling a mismatch sends nothing more', async () => {
    voiceStudioApi.tie.mockRejectedValueOnce({
      response: { status: 409, data: { code: 'IDENTITY_KEY_MISMATCH', acknowledge_with: STYLIST, character_key: 'the-stylist', display_name: 'The Stylist', speaker_key: 'mrs. dubois' } },
    });
    show(
      line({ speaker_key: 'mrs. dubois', identity: { status: 'not_found', reason_text: 'No character.' } }),
      { showCharacters: [character(STYLIST, 'the-stylist', 'The Stylist')] },
    );

    fireEvent.change(screen.getByTestId('vs-ident-pick-6:0'), { target: { value: STYLIST } });
    fireEvent.click(screen.getByTestId('vs-ident-use-6:0'));
    fireEvent.click(await screen.findByTestId('vs-ident-ack-no-6:0'));

    expect(maybe('vs-ident-ack-6:0')).toBeNull();
    expect(voiceStudioApi.tie).toHaveBeenCalledTimes(1);
  });

  test('any other refusal is reported, and nothing is reloaded', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    voiceStudioApi.tie.mockRejectedValueOnce({ response: { status: 409, data: { code: 'IDENTITY_ALREADY_SET', error: 'already recorded' } } });
    const { onMessage, onChanged } = show(line({
      identity: { status: 'resolved', resolved: character(LALA, 'lala', 'Lala'), reason_text: null },
    }));

    fireEvent.click(screen.getByTestId('vs-ident-confirm-6:0'));
    await waitFor(() => expect(onMessage).toHaveBeenCalledWith(expect.objectContaining({ code: 'IDENTITY_ALREADY_SET' })));
    expect(maybe('vs-ident-ack-6:0')).toBeNull();
    expect(onChanged).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  test('a character already recorded is shown, and nothing is offered', () => {
    show(line({
      identity: { status: 'resolved', resolved: character(LALA, 'lala', 'Lala'), reason_text: null },
      recorded: [{ take_id: 't1', label: 't1', identity: { status: 'resolved', registry_character_id: LALA, display_name: 'Lala', voice_configured: true, reason_text: null } }],
      takes: [take('t1', { identity: { status: 'resolved', display_name: 'Lala' } })],
    }));

    expect(state()).toContain('Lala');
    expect(maybe('vs-ident-confirm-6:0')).toBeNull();
    expect(maybe('vs-ident-pick-6:0')).toBeNull();
  });

  test('a recorded character whose key no longer agrees keeps saying so', () => {
    show(line({
      identity: { status: 'ambiguous', reason_text: 'Two characters use it.', options: [] },
      recorded: [{ take_id: 't1', label: 't1', identity: { status: 'resolved_key_mismatch', registry_character_id: LALA, display_name: 'Lala', voice_configured: false, reason_text: 'Her key is “lala-v2” now.' } }],
      takes: [take('t1', { identity: { status: 'resolved_key_mismatch' } })],
    }));

    expect(state()).toContain('Her key is “lala-v2” now.');
    expect(state()).toContain('The script says “lala”.');
    expect(state()).toContain('no speech voice set');
  });

  test('without edit rights nothing is offered, however resolved the speaker is', () => {
    show(line({ identity: { status: 'resolved', resolved: character(LALA, 'lala', 'Lala'), reason_text: null } }), { canEdit: false });
    expect(state()).toContain('Lala');
    expect(maybe('vs-ident-confirm-6:0')).toBeNull();
    expect(maybe('vs-ident-pick-6:0')).toBeNull();
  });

  test('with no take tied to the line there is nothing to record it on', () => {
    show(line({
      identity: { status: 'resolved', resolved: character(LALA, 'lala', 'Lala'), reason_text: null },
      takes: [take('loose', { associated: false })],
    }));
    expect(maybe('vs-ident-confirm-6:0')).toBeNull();
    expect(screen.getByTestId('vs-ident-6:0').textContent).toContain('Tie a take to this line to record it.');
  });

  test('an episode with no show asks for nothing: there is no scope to choose in', () => {
    show(
      line({ identity: { status: 'no_show_scope', reason_text: 'This episode is not in a show, so no character can be matched.' } }),
      { showCharacters: [character(LALA, 'lala', 'Lala')] },
    );
    expect(state()).toContain('not in a show');
    expect(maybe('vs-ident-pick-6:0')).toBeNull();
    expect(maybe('vs-ident-confirm-6:0')).toBeNull();
  });
});
