/**
 * The Dialogue Library's speaker identity (Voice Identity Phase 1; Evoni,
 * 2026-12-05, revised after her review of PR #4017): the one write this
 * otherwise read-only component has.
 *
 * What these prove:
 *  - the character is reported, never decided here: every state comes from
 *    the server's `identity` on the line and `speaker_identity` on each take;
 *  - ONE ROW PER TIED TAKE (finding 1): a recorded take and an unrecorded
 *    one on the same line are both shown, and the recorded one does not
 *    suppress the other's actions;
 *  - ONE TAKE PER WRITE (finding 2): each row sends one request for its own
 *    take; there is no bulk loop, and every attempt that was not a mismatch
 *    warning ends in a reload, so a stale conflict cannot leave the page
 *    showing something the server does not have;
 *  - a key mismatch is not an error: the warning appears, and "Record
 *    anyway" sends the server's own acknowledgement object back unchanged,
 *    so it cannot land on another choice or on a renamed character;
 *  - a failed lookup is not "no such character" (finding 3): no choice is
 *    offered and the server's words are shown.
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
const take = (id, { associated = true, identity = { status: 'unset', registry_character_id: null } } = {}) => ({
  id, association_id: associated ? `as-${id}` : null, label: id, in_ms: 0, out_ms: 2000, speaker_identity: identity,
});
const resolvedTake = (id, name = 'Lala', extra = {}) => take(id, {
  identity: { status: 'resolved', registry_character_id: LALA, display_name: name, voice_configured: true, reason_text: null, ...extra },
});
const line = (over = {}) => ({
  key: '6:0', beat_number: 6, line_index: 0, speaker_key: 'lala', speaker_written: 'Lala', words: 'This is my moment.',
  spoken: true, prime: false, status: 'takes', approval: null, takes: [take('t1')], identity: null, recorded: [], ...over,
});
const arranged = (l, showCharacters = [], showCharactersAvailable = true) => ({
  beats: [{ beat_number: 6, lines: [l] }],
  speakers: [{ key: l.speaker_key, name: l.speaker_written || l.speaker_key }],
  showCharacters,
  showCharactersAvailable,
  unassigned: [],
  totals: {},
});
const STATUS_LABEL = { approved: 'Approved', review: 'Needs review', outdated: 'Outdated', takes: 'Takes', none: 'No take', prime: 'Prime', action: 'Action' };
const RESOLVED = { status: 'resolved', resolved: character(LALA, 'lala', 'Lala'), reason_text: null };
const NOT_FOUND = { status: 'not_found', reason_text: 'No character in this show answers to this name.' };

const show = (l, { showCharacters = [], showCharactersAvailable = true, canEdit = true } = {}) => {
  const onChanged = vi.fn();
  const onMessage = vi.fn();
  render(
    <DialogueLibrary
      episodeId="ep-1"
      arranged={arranged(l, showCharacters, showCharactersAvailable)}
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
const row = (takeId) => screen.getByTestId(`vs-ident-take-6:0-${takeId}`).textContent;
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
  test('the line says what the script’s speaker resolves to, and each tied take has its own row', () => {
    show(line({ identity: RESOLVED, takes: [resolvedTake('done'), take('todo'), take('loose', { associated: false })] }));

    expect(state()).toContain('Lala');
    expect(row('done')).toContain('Lala');
    expect(row('todo')).toContain('no character recorded');
    // A take tied to no line has no identity row here.
    expect(maybe('vs-ident-take-6:0-loose')).toBeNull();
  });

  // Finding 1: a recorded take used to suppress the whole block.
  test('a recorded take does not hide another take’s state or its actions', async () => {
    const { onChanged } = show(line({
      identity: RESOLVED,
      takes: [resolvedTake('done'), take('todo-a'), take('todo-b')],
    }));

    // The recorded one is shown and offers nothing.
    expect(row('done')).toContain('Lala');
    expect(maybe('vs-ident-confirm-6:0-done')).toBeNull();
    // Both unrecorded ones are shown AND offer their own confirmation.
    expect(maybe('vs-ident-confirm-6:0-todo-a')).not.toBeNull();
    expect(maybe('vs-ident-confirm-6:0-todo-b')).not.toBeNull();

    // Confirming one sends one request, for that take only.
    fireEvent.click(screen.getByTestId('vs-ident-confirm-6:0-todo-b'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(voiceStudioApi.tie).toHaveBeenCalledTimes(1);
    expect(voiceStudioApi.tie).toHaveBeenCalledWith('ep-1', 'todo-b', {
      scriptRevision: 'sr1-abc', beatNumber: 6, lineIndex: 0, registryCharacterId: LALA, mismatchAck: null,
    });
  });

  test('an unresolved line still shows every take, and each can be settled on its own', async () => {
    const { onChanged } = show(
      line({ speaker_key: 'mrs. dubois', speaker_written: 'Mrs. Dubois', identity: NOT_FOUND, takes: [take('a'), take('b')] }),
      { showCharacters: [character(LALA, 'lala', 'Lala'), character(STYLIST, 'the-stylist', 'The Stylist')] },
    );

    expect(state()).toContain('No character in this show answers');
    expect(screen.getByTestId('vs-ident-use-6:0-a').disabled).toBe(true);
    expect(screen.getByTestId('vs-ident-use-6:0-b').disabled).toBe(true);

    // One take's picker does not move the other's.
    fireEvent.change(screen.getByTestId('vs-ident-pick-6:0-a'), { target: { value: STYLIST } });
    expect(screen.getByTestId('vs-ident-use-6:0-a').disabled).toBe(false);
    expect(screen.getByTestId('vs-ident-use-6:0-b').disabled).toBe(true);

    fireEvent.click(screen.getByTestId('vs-ident-use-6:0-a'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(voiceStudioApi.tie).toHaveBeenCalledTimes(1);
    expect(voiceStudioApi.tie.mock.calls[0][1]).toBe('a');
    expect(voiceStudioApi.tie.mock.calls[0][2]).toMatchObject({ registryCharacterId: STYLIST, mismatchAck: null });
  });

  // Finding 2: the old component looped over every pending take in one click.
  test('one take fails and the others are never sent: there is no bulk write', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    voiceStudioApi.tie.mockRejectedValueOnce({ response: { status: 409, data: { code: 'IDENTITY_ALREADY_SET', error: 'already recorded' } } });
    const { onChanged, onMessage } = show(line({ identity: RESOLVED, takes: [take('a'), take('b'), take('c')] }));

    fireEvent.click(screen.getByTestId('vs-ident-confirm-6:0-a'));
    await waitFor(() => expect(onMessage).toHaveBeenCalledWith(expect.objectContaining({ code: 'IDENTITY_ALREADY_SET' })));
    expect(voiceStudioApi.tie).toHaveBeenCalledTimes(1);
    expect(voiceStudioApi.tie.mock.calls[0][1]).toBe('a');
    // A stale conflict reloads, so the page shows what the server has.
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    spy.mockRestore();
  });

  test('a key mismatch is a confirmation, not an error, and carries the acknowledgement the server asked for', async () => {
    const acknowledge = { registry_character_id: STYLIST, character_key: 'the-stylist', speaker_key: 'mrs. dubois' };
    voiceStudioApi.tie.mockRejectedValueOnce({
      response: { status: 409, data: { code: 'IDENTITY_KEY_MISMATCH', acknowledge_with: STYLIST, acknowledge, character_key: 'the-stylist', display_name: 'The Stylist', registry_title: 'LalaVerse', speaker_key: 'mrs. dubois' } },
    });
    const { onMessage, onChanged } = show(
      line({ speaker_key: 'mrs. dubois', speaker_written: 'Mrs. Dubois', identity: NOT_FOUND }),
      { showCharacters: [character(STYLIST, 'the-stylist', 'The Stylist')] },
    );

    fireEvent.change(screen.getByTestId('vs-ident-pick-6:0-t1'), { target: { value: STYLIST } });
    fireEvent.click(screen.getByTestId('vs-ident-use-6:0-t1'));

    const warning = await screen.findByTestId('vs-ident-ack-6:0-t1');
    expect(warning.textContent).toContain('The script says “mrs. dubois”');
    expect(warning.textContent).toContain('The Stylist’s key is “the-stylist”');
    // The refusal was not reported as a failure, and nothing was reloaded:
    // nothing was written, so the page keeps the warning.
    expect(onMessage).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('vs-ident-ack-yes-6:0-t1'));
    await waitFor(() => expect(voiceStudioApi.tie).toHaveBeenCalledTimes(2));
    // The server's own object, sent back unchanged: the character, its key
    // and the speaker label, all as reviewed. Nothing is rebuilt here.
    expect(voiceStudioApi.tie.mock.calls[1][2].registryCharacterId).toBe(STYLIST);
    expect(voiceStudioApi.tie.mock.calls[1][2].mismatchAck).toMatchObject(acknowledge);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  test('a mismatch warning belongs to its own take', async () => {
    voiceStudioApi.tie.mockRejectedValueOnce({
      response: { status: 409, data: { code: 'IDENTITY_KEY_MISMATCH', acknowledge: { registry_character_id: STYLIST, character_key: 'the-stylist', speaker_key: 'mrs. dubois' }, character_key: 'the-stylist', display_name: 'The Stylist', speaker_key: 'mrs. dubois' } },
    });
    show(
      line({ speaker_key: 'mrs. dubois', identity: NOT_FOUND, takes: [take('a'), take('b')] }),
      { showCharacters: [character(STYLIST, 'the-stylist', 'The Stylist')] },
    );

    fireEvent.change(screen.getByTestId('vs-ident-pick-6:0-a'), { target: { value: STYLIST } });
    fireEvent.click(screen.getByTestId('vs-ident-use-6:0-a'));

    await screen.findByTestId('vs-ident-ack-6:0-a');
    // The other take is untouched: no warning, and its own picker still works.
    expect(maybe('vs-ident-ack-6:0-b')).toBeNull();
    expect(maybe('vs-ident-use-6:0-b')).not.toBeNull();
  });

  test('cancelling a mismatch sends nothing more and reloads nothing', async () => {
    voiceStudioApi.tie.mockRejectedValueOnce({
      response: { status: 409, data: { code: 'IDENTITY_KEY_MISMATCH', acknowledge: { registry_character_id: STYLIST, character_key: 'the-stylist', speaker_key: 'mrs. dubois' }, character_key: 'the-stylist', display_name: 'The Stylist', speaker_key: 'mrs. dubois' } },
    });
    const { onChanged } = show(
      line({ speaker_key: 'mrs. dubois', identity: NOT_FOUND }),
      { showCharacters: [character(STYLIST, 'the-stylist', 'The Stylist')] },
    );

    fireEvent.change(screen.getByTestId('vs-ident-pick-6:0-t1'), { target: { value: STYLIST } });
    fireEvent.click(screen.getByTestId('vs-ident-use-6:0-t1'));
    fireEvent.click(await screen.findByTestId('vs-ident-ack-no-6:0-t1'));

    expect(maybe('vs-ident-ack-6:0-t1')).toBeNull();
    expect(voiceStudioApi.tie).toHaveBeenCalledTimes(1);
    expect(onChanged).not.toHaveBeenCalled();
  });

  test('a mismatch refusal without an acknowledgement to send back is reported, not silently retried', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    voiceStudioApi.tie.mockRejectedValueOnce({ response: { status: 409, data: { code: 'IDENTITY_KEY_MISMATCH', error: 'the script does not use that key' } } });
    const { onMessage } = show(line({ identity: RESOLVED }));

    fireEvent.click(screen.getByTestId('vs-ident-confirm-6:0-t1'));
    await waitFor(() => expect(onMessage).toHaveBeenCalledWith(expect.objectContaining({ code: 'IDENTITY_KEY_MISMATCH' })));
    expect(maybe('vs-ident-ack-6:0-t1')).toBeNull();
    expect(voiceStudioApi.tie).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  test('an ambiguous speaker offers the server’s own options, told apart by key and registry', () => {
    show(line({
      identity: {
        status: 'ambiguous',
        reason_text: 'More than one character in this show answers to this name.',
        options: [character(LALA, 'lala', 'Lala'), character(BRAND, 'lala', 'Lala', { registry_title: 'The LalaVerse Brands' })],
      },
    }), { showCharacters: [character(STYLIST, 'the-stylist', 'The Stylist')] });

    const labels = [...screen.getByTestId('vs-ident-pick-6:0-t1').querySelectorAll('option')].map((o) => o.textContent);
    // The server's options, not the whole show: the stylist is not offered.
    expect(labels).toEqual(['Not chosen', 'Lala · lala · LalaVerse', 'Lala · lala · The LalaVerse Brands']);
  });

  // Finding 3: an empty list because the read failed is not a list of none.
  test('a failed lookup shows the server’s words and offers no choice', () => {
    show(
      line({ identity: { status: 'lookup_failed', reason_text: 'The show’s characters could not be read just now, so who this speaker is was not looked up. Reload.' } }),
      { showCharacters: [], showCharactersAvailable: false },
    );

    expect(state()).toContain('could not be read');
    expect(maybe('vs-ident-pick-6:0-t1')).toBeNull();
    expect(maybe('vs-ident-confirm-6:0-t1')).toBeNull();
    expect(row('t1')).toContain('no character recorded');
  });

  test('a recorded take whose character could not be read says so, and claims nothing about it', () => {
    show(line({
      identity: { status: 'lookup_failed', reason_text: 'The characters could not be read.' },
      takes: [take('t1', { identity: { status: 'lookup_failed', registry_character_id: LALA, display_name: null, voice_configured: false, reason_text: 'The characters could not be read just now. Reload.' } })],
    }), { showCharacters: [], showCharactersAvailable: false });

    expect(row('t1')).toContain('could not be read');
    // No name is invented for a character that was never read.
    expect(row('t1')).not.toContain('Lala');
  });

  test('an unresolved speaker offers no choice when the show’s list could not be read, even with stale options in hand', () => {
    show(line({ identity: NOT_FOUND }), { showCharacters: [character(LALA, 'lala', 'Lala')], showCharactersAvailable: false });
    expect(maybe('vs-ident-pick-6:0-t1')).toBeNull();
    expect(maybe('vs-ident-use-6:0-t1')).toBeNull();
  });

  test('a recorded character whose key no longer agrees keeps saying so, per take', () => {
    show(line({
      identity: { status: 'ambiguous', reason_text: 'More than one answers to it.', options: [] },
      takes: [take('t1', { identity: { status: 'resolved_key_mismatch', registry_character_id: LALA, display_name: 'Lala', voice_configured: false, reason_text: 'Chosen by an admin. The script does not use this character’s key.' } })],
    }));

    expect(row('t1')).toContain('does not use this character');
    expect(row('t1')).toContain('The script says “lala”.');
  });

  test('a resolved character with no speech voice says so: identity is not voice readiness', () => {
    show(line({ identity: RESOLVED, takes: [resolvedTake('done', 'Lala', { voice_configured: false })] }));
    expect(state()).toContain('no speech voice set');
    expect(row('done')).toContain('no speech voice set');
  });

  test('without edit rights every take’s state is still shown, and nothing is offered', () => {
    show(line({ identity: RESOLVED, takes: [resolvedTake('done'), take('todo')] }), { canEdit: false });
    expect(row('done')).toContain('Lala');
    expect(row('todo')).toContain('no character recorded');
    expect(maybe('vs-ident-confirm-6:0-todo')).toBeNull();
    expect(maybe('vs-ident-pick-6:0-todo')).toBeNull();
  });

  test('with no take tied to the line there is nothing to record it on', () => {
    show(line({ identity: RESOLVED, takes: [take('loose', { associated: false })] }));
    expect(maybe('vs-ident-take-6:0-loose')).toBeNull();
    expect(screen.getByTestId('vs-ident-6:0').textContent).toContain('Tie a take to this line to record it.');
  });

  test('an episode with no show asks for nothing: there is no scope to choose in', () => {
    show(
      line({ identity: { status: 'no_show_scope', reason_text: 'This episode is not in a show, so its characters cannot be looked up.' } }),
      { showCharacters: [character(LALA, 'lala', 'Lala')] },
    );
    expect(state()).toContain('not in a show');
    expect(maybe('vs-ident-pick-6:0-t1')).toBeNull();
    expect(maybe('vs-ident-confirm-6:0-t1')).toBeNull();
  });
});
