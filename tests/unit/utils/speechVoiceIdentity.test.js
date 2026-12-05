/**
 * Who a script's speaker is (Voice Identity Phase 1; Evoni, 2026-12-05).
 *
 * The matcher is pure, so every rule is provable here with no database: the
 * show boundary applied before ambiguity, exact key matching and nothing
 * looser, a stored id that is never replaced by another match, and an
 * acknowledgement that cannot be moved to a different choice.
 *
 * Lala's production identity is used as the reference case (verified by
 * Evoni, 2026-12-05): id f34fe29e-0149-4356-a4ea-8a53c2625142, key `lala`,
 * registry LalaVerse, show 9bd0655f-0426-4da4-95b8-44cdfd608b2b, one
 * same-key live character in that show, speech_voice null. It appears only
 * as test data; no application file names it.
 */

const fs = require('fs');
const path = require('path');
const ident = require('../../../src/utils/speechVoiceIdentity');

const SHOW = '9bd0655f-0426-4da4-95b8-44cdfd608b2b';
const OTHER_SHOW = '11111111-2222-3333-4444-555555555555';
const LALA = 'f34fe29e-0149-4356-a4ea-8a53c2625142';
const LALAVERSE = '0ed07537-2cc0-45f9-9b11-bf0b9fd0031c';
const BRANDS = '156e9f39-df83-46fb-a082-2db405615302';

const character = (over = {}) => ({
  id: LALA,
  character_key: 'lala',
  display_name: 'Lala',
  speech_voice: null,
  registry_id: LALAVERSE,
  registry_title: 'LalaVerse',
  registry_show_id: SHOW,
  character_deleted_at: null,
  registry_deleted_at: null,
  ...over,
});

const BINDING = {
  provider: 'elevenlabs', voice_id: 'Abc123', voice_name: 'Lala — Soft & Dramatic v1',
  model_id: 'eleven_multilingual_sts_v2', settings: {}, confirmed_by: 'a@b.dev', confirmed_at: '2026-12-05T00:00:00.000Z',
};

const match = (over = {}) => ident.matchSpeaker({ speakerKey: 'lala', showId: SHOW, candidates: [character()], ...over });

describe('matchSpeaker: the show is the boundary, applied before ambiguity', () => {
  test('exactly one live in-show character with the key resolves, and returns the UUID', () => {
    const r = match();
    expect(r.status).toBe('resolved');
    expect(r.resolved.registry_character_id).toBe(LALA);
    expect(r.resolved.character_key).toBe('lala');
    expect(r.resolved.display_name).toBe('Lala');
    expect(r.resolved.registry_title).toBe('LalaVerse');
    expect(r.options).toEqual([]);
  });

  test("two registries of one show sharing a key is ambiguity, and lists both — never the first", () => {
    const second = character({ id: '99999999-0149-4356-a4ea-8a53c2625142', registry_id: BRANDS, registry_title: 'The LalaVerse Brands', display_name: 'Lala (brand)' });
    const r = match({ candidates: [character(), second] });
    expect(r.status).toBe('ambiguous');
    expect(r.resolved).toBeNull();
    expect(r.options.map((o) => o.registry_character_id).sort()).toEqual([LALA, second.id].sort());
  });

  test('the order the candidates arrive in changes nothing', () => {
    const second = character({ id: '99999999-0149-4356-a4ea-8a53c2625142', registry_id: BRANDS });
    const a = match({ candidates: [character(), second] });
    const b = match({ candidates: [second, character()] });
    expect(a.status).toBe('ambiguous');
    expect(b.status).toBe('ambiguous');
    expect(a.options.map((o) => o.registry_character_id).sort()).toEqual(b.options.map((o) => o.registry_character_id).sort());
  });

  test('three in one show are all offered', () => {
    const more = ['aaaaaaaa-0149-4356-a4ea-8a53c2625142', 'bbbbbbbb-0149-4356-a4ea-8a53c2625142'].map((id) => character({ id }));
    expect(match({ candidates: [character(), ...more] }).options).toHaveLength(3);
  });

  test("a same-key character of another show neither resolves nor creates ambiguity here", () => {
    const elsewhere = character({ id: '77777777-0149-4356-a4ea-8a53c2625142', registry_show_id: OTHER_SHOW, display_name: 'Lala elsewhere' });
    const r = match({ candidates: [character(), elsewhere] });
    expect(r.status).toBe('resolved');
    expect(r.resolved.registry_character_id).toBe(LALA);
    expect(r.options).toEqual([]);
  });

  test('the only match being in another show, or in a show-less registry, is not found', () => {
    expect(match({ candidates: [character({ registry_show_id: OTHER_SHOW })] }).status).toBe('not_found');
    expect(match({ candidates: [character({ registry_show_id: null })] }).status).toBe('not_found');
  });

  test('an episode with no show looks nothing up at all', () => {
    for (const showId of [null, undefined, '', 'not-a-uuid']) {
      const r = match({ showId, candidates: [character({ registry_show_id: showId })] });
      expect(r.status).toBe('no_show_scope');
      expect(r.resolved).toBeNull();
    }
  });

  test('a soft-deleted character, or one whose registry is soft-deleted, is not a candidate', () => {
    expect(match({ candidates: [character({ character_deleted_at: new Date().toISOString() })] }).status).toBe('not_found');
    expect(match({ candidates: [character({ registry_deleted_at: new Date().toISOString() })] }).status).toBe('not_found');
  });

  test('a deleted twin leaves the live one resolving', () => {
    const dead = character({ id: '88888888-0149-4356-a4ea-8a53c2625142', character_deleted_at: new Date().toISOString() });
    expect(match({ candidates: [character(), dead] }).resolved.registry_character_id).toBe(LALA);
  });

  test('no candidates, and an empty speaker, are not found', () => {
    expect(match({ candidates: [] }).status).toBe('not_found');
    expect(match({ speakerKey: '' }).status).toBe('not_found');
    expect(match({ speakerKey: null }).status).toBe('not_found');
  });
});

describe('matchSpeaker: exact normalised keys, and nothing looser', () => {
  test.each(['lala', 'Lala', 'LALA', '  lala  '])('%p matches the key `lala`', (speakerKey) => {
    expect(match({ speakerKey }).status).toBe('resolved');
  });

  test('a slug is not coerced: `mrs. dubois` does not match `mrs-dubois`', () => {
    const c = character({ character_key: 'mrs-dubois', display_name: 'Mrs. Dubois' });
    expect(match({ speakerKey: 'mrs. dubois', candidates: [c] }).status).toBe('not_found');
    expect(match({ speakerKey: 'mrs-dubois', candidates: [c] }).status).toBe('resolved');
  });

  test('a display name, selected name, handle or alias is never matched on', () => {
    const c = character({ character_key: 'lv-lala-01', display_name: 'Lala', selected_name: 'Lala', handle: 'lala', aliases: ['Lala'] });
    expect(match({ speakerKey: 'lala', candidates: [c] }).status).toBe('not_found');
  });

  test('a first name does not stand in for anyone', () => {
    expect(match({ speakerKey: 'kelli', candidates: [character({ character_key: 'kelli-ann', display_name: 'Kelli Ann' })] }).status).toBe('not_found');
  });

  test('`guest` has no special case', () => {
    expect(match({ speakerKey: 'guest' }).status).toBe('not_found');
  });

  test('no character is special: `lala` resolves only because a row carries that key', () => {
    expect(match({ candidates: [character({ character_key: 'someone-else' })] }).status).toBe('not_found');
  });
});

describe('matchSpeaker: identity is not voice readiness', () => {
  test('a character with no speech voice still resolves, and reports it', () => {
    const r = match();
    expect(r.status).toBe('resolved');
    expect(r.resolved.voice_configured).toBe(false);
  });

  test('a stored binding with no voice_id does not count as configured', () => {
    for (const speech_voice of [{}, { voice_name: 'Lala' }, null, 'nonsense']) {
      expect(match({ candidates: [character({ speech_voice })] }).resolved.voice_configured).toBe(false);
    }
  });

  test('a real binding reads as configured', () => {
    expect(match({ candidates: [character({ speech_voice: BINDING })] }).resolved.voice_configured).toBe(true);
  });
});

describe('storedIdentityState: read live, never re-matched', () => {
  const state = (over = {}) => ident.storedIdentityState({
    registryCharacterId: LALA, speakerKey: 'lala', showId: SHOW, character: character(), ...over,
  });

  test('no stored id is unset', () => {
    const r = ident.storedIdentityState({ registryCharacterId: null, speakerKey: 'lala', showId: SHOW, character: null });
    expect(r.status).toBe('unset');
    expect(r.registry_character_id).toBeNull();
  });

  test('live, in show, key agreeing: resolved', () => {
    expect(state().status).toBe('resolved');
    expect(state().display_name).toBe('Lala');
  });

  test('a renamed character is still resolved, under its new name', () => {
    const r = state({ character: character({ display_name: 'Lala Prime', character_key: 'lala' }) });
    expect(r.status).toBe('resolved');
    expect(r.display_name).toBe('Lala Prime');
    expect(r.registry_character_id).toBe(LALA);
  });

  test("a key changed out from under the stored id keeps the identity and says the script disagrees", () => {
    const r = state({ character: character({ character_key: 'lala-v2' }) });
    expect(r.status).toBe('resolved_key_mismatch');
    expect(r.registry_character_id).toBe(LALA);
    expect(r.character_key).toBe('lala-v2');
  });

  test('soft-deleted, out of show and missing each say so, and keep the stored id', () => {
    expect(state({ character: character({ character_deleted_at: new Date().toISOString() }) })).toMatchObject({ status: 'character_deleted', registry_character_id: LALA });
    expect(state({ character: character({ registry_deleted_at: new Date().toISOString() }) })).toMatchObject({ status: 'character_deleted', registry_character_id: LALA });
    expect(state({ character: character({ registry_show_id: OTHER_SHOW }) })).toMatchObject({ status: 'out_of_show', registry_character_id: LALA });
    expect(state({ character: character({ registry_show_id: null }) })).toMatchObject({ status: 'out_of_show', registry_character_id: LALA });
    expect(state({ character: null })).toMatchObject({ status: 'character_missing', registry_character_id: LALA });
  });

  test('an episode with no show cannot vouch for a stored identity', () => {
    expect(state({ showId: null }).status).toBe('out_of_show');
  });

  test('a stored id that has gone invalid is never swapped for another live match', () => {
    // The stored character is deleted while a different live character of this
    // show now carries the key exactly. The state is about the stored one.
    const r = ident.storedIdentityState({
      registryCharacterId: LALA, speakerKey: 'lala', showId: SHOW,
      character: character({ character_deleted_at: new Date().toISOString() }),
    });
    expect(r.status).toBe('character_deleted');
    expect(r.registry_character_id).toBe(LALA);
    // And the matcher, asked separately, does not pretend the stored one is fine.
    const other = character({ id: '66666666-0149-4356-a4ea-8a53c2625142', display_name: 'Lala (new)' });
    expect(ident.matchSpeaker({ speakerKey: 'lala', showId: SHOW, candidates: [other] }).resolved.registry_character_id).toBe(other.id);
  });
});

// A failed read is not an answer about the registry (Evoni's review of PR
// #4017, finding 3): it must never read as "nobody answers to this name",
// and must never resolve to a character.
describe('a failed lookup is told apart from an empty one', () => {
  test('unreadable candidates are lookup_failed, whatever was handed in', () => {
    for (const candidates of [[], [character()], [character(), character({ id: OTHER_SHOW })]]) {
      const r = ident.matchSpeaker({ speakerKey: 'lala', showId: SHOW, candidates, candidatesAvailable: false });
      expect(r.status).toBe('lookup_failed');
      expect(r.resolved).toBeNull();
      expect(r.options).toEqual([]);
      expect(r.reason_text).toMatch(/could not be read/);
    }
  });

  test('an empty candidate list that WAS read is not_found, as before', () => {
    expect(match({ candidates: [] }).status).toBe('not_found');
    expect(match({ candidates: [], candidatesAvailable: true }).status).toBe('not_found');
  });

  test('a failed read outranks every other answer, including no show', () => {
    expect(ident.matchSpeaker({ speakerKey: 'lala', showId: null, candidates: [], candidatesAvailable: false }).status).toBe('lookup_failed');
    expect(ident.matchSpeaker({ speakerKey: '', showId: SHOW, candidates: [], candidatesAvailable: false }).status).toBe('lookup_failed');
  });

  test('a stored id whose character could not be read is lookup_failed, not character_missing', () => {
    const r = ident.storedIdentityState({ registryCharacterId: LALA, speakerKey: 'lala', showId: SHOW, character: null, lookupFailed: true });
    expect(r.status).toBe('lookup_failed');
    expect(r.registry_character_id).toBe(LALA);
    // Nothing is claimed about a character that was never read.
    expect(r.character_key).toBeNull();
    expect(r.display_name).toBeNull();
    expect(r.voice_configured).toBe(false);
  });

  test('with nothing stored there is nothing to look up, so a failed read is still unset', () => {
    const r = ident.storedIdentityState({ registryCharacterId: null, speakerKey: 'lala', showId: SHOW, character: null, lookupFailed: true });
    expect(r.status).toBe('unset');
  });

  test('lookup_failed is a declared status on both paths', () => {
    expect(ident.MATCH_STATUSES).toContain('lookup_failed');
    expect(ident.STORED_STATUSES).toContain('lookup_failed');
    expect(ident.SELECTION_CODES).toContain('IDENTITY_LOOKUP_FAILED');
  });
});

describe('checkSelection: a client-supplied id is never trusted', () => {
  const check = (over = {}) => ident.checkSelection({
    registryCharacterId: LALA, ack: null, speakerKey: 'lala', showId: SHOW, character: character(), ...over,
  });

  test('a key-matching live in-show character is accepted with no acknowledgement', () => {
    expect(check()).toEqual({ ok: true, mismatch: false });
  });

  test.each([
    ['not a uuid', { registryCharacterId: 'lala' }, 'BAD_CHARACTER_ID'],
    ['no id', { registryCharacterId: null }, 'BAD_CHARACTER_ID'],
    ['no such row', { character: null }, 'CHARACTER_NOT_FOUND'],
    ['soft-deleted', { character: character({ character_deleted_at: new Date().toISOString() }) }, 'CHARACTER_DELETED'],
    ['registry soft-deleted', { character: character({ registry_deleted_at: new Date().toISOString() }) }, 'CHARACTER_DELETED'],
    ['another show', { character: character({ registry_show_id: OTHER_SHOW }) }, 'CHARACTER_OUT_OF_SHOW'],
    ['a show-less registry', { character: character({ registry_show_id: null }) }, 'CHARACTER_OUT_OF_SHOW'],
    ['an episode with no show', { showId: null }, 'CHARACTER_OUT_OF_SHOW'],
  ])('%s is refused with %s', (_what, over, code) => {
    expect(check(over)).toMatchObject({ ok: false, code });
  });

  test('a key that is not the script label is refused first, with both keys named', () => {
    const r = check({ character: character({ character_key: 'lala-v2', display_name: 'Lala Two' }) });
    expect(r).toMatchObject({ ok: false, code: 'IDENTITY_KEY_MISMATCH' });
    expect(r.detail).toMatchObject({ speaker_key: 'lala', character_key: 'lala-v2', display_name: 'Lala Two', acknowledge_with: LALA });
  });

  // The acknowledgement records WHAT THE ADMIN WAS SHOWN, so it stays bound
  // to that: the character, its key and the speaker label (Evoni's review of
  // PR #4017, additional verification).
  test('the acknowledgement the server asked for is the one that works', () => {
    const mismatched = character({ character_key: 'lala-v2' });
    const asked = check({ character: mismatched }).detail.acknowledge;
    expect(asked).toEqual({ registry_character_id: LALA, character_key: 'lala-v2', speaker_key: 'lala' });
    expect(check({ character: mismatched, ack: asked })).toEqual({ ok: true, mismatch: true });
  });

  test.each([
    ['for another character', { registry_character_id: '55555555-0149-4356-a4ea-8a53c2625142', character_key: 'lala-v2', speaker_key: 'lala' }],
    ['against a key the character no longer has', { registry_character_id: LALA, character_key: 'lala-v1', speaker_key: 'lala' }],
    ['against another speaker label', { registry_character_id: LALA, character_key: 'lala-v2', speaker_key: 'mrs. dubois' }],
    ['with the character left out', { character_key: 'lala-v2', speaker_key: 'lala' }],
    ['with the key left out', { registry_character_id: LALA, speaker_key: 'lala' }],
    ['with the speaker left out', { registry_character_id: LALA, character_key: 'lala-v2' }],
  ])('an acknowledgement %s is refused afresh', (_what, ack) => {
    expect(check({ character: character({ character_key: 'lala-v2' }), ack })).toMatchObject({ ok: false, code: 'IDENTITY_KEY_MISMATCH' });
  });

  test.each([['the bare id', LALA], ['a flag', true], ['words', 'yes'], ['a list', [LALA]]])
  ('%s cannot be an acknowledgement: it carries nothing that was reviewed', (_what, ack) => {
    expect(check({ character: character({ character_key: 'lala-v2' }), ack })).toMatchObject({ ok: false, code: 'IDENTITY_KEY_MISMATCH' });
  });

  test('a renamed character is warned about again, with the new key in the fresh warning', () => {
    const asked = check({ character: character({ character_key: 'lala-v2' }) }).detail.acknowledge;
    // The admin confirms, but the key changed between the warning and the click.
    const again = check({ character: character({ character_key: 'lala-v3' }), ack: asked });
    expect(again).toMatchObject({ ok: false, code: 'IDENTITY_KEY_MISMATCH' });
    expect(again.detail.acknowledge).toEqual({ registry_character_id: LALA, character_key: 'lala-v3', speaker_key: 'lala' });
  });

  test('a failed read is not a missing character, and records nothing', () => {
    expect(check({ character: null, lookupFailed: true })).toMatchObject({ ok: false, code: 'IDENTITY_LOOKUP_FAILED' });
    // Even with a row in hand, a failed read refuses rather than resolving.
    expect(check({ lookupFailed: true })).toMatchObject({ ok: false, code: 'IDENTITY_LOOKUP_FAILED' });
    // A bad id is still a bad id: that needs no read at all.
    expect(check({ registryCharacterId: 'lala', lookupFailed: true })).toMatchObject({ ok: false, code: 'BAD_CHARACTER_ID' });
  });

  test('an acknowledgement waives the mismatch warning and no validation at all', () => {
    const ack = (over) => ({ registry_character_id: LALA, character_key: over.character_key, speaker_key: 'lala' });
    const deleted = character({ character_key: 'x', character_deleted_at: new Date().toISOString() });
    const away = character({ character_key: 'x', registry_show_id: OTHER_SHOW });
    for (const over of [
      { character: deleted, ack: ack(deleted) },
      { character: away, ack: ack(away) },
      { character: null, ack: { registry_character_id: LALA, character_key: 'x', speaker_key: 'lala' } },
    ]) {
      expect(check(over).ok).toBe(false);
    }
  });
});

describe('the matcher is pure', () => {
  const SOURCE = path.join(__dirname, '../../../src/utils/speechVoiceIdentity.js');
  const text = fs.readFileSync(SOURCE, 'utf8');

  test('it loads no model, no sequelize and no network, and reads no environment', () => {
    for (const forbidden of ['../models', 'sequelize', 'process.env', 'axios', 'node-fetch', 'fetch(', 'aiGateway']) {
      expect(text).not.toContain(forbidden);
    }
  });

  test('the only thing it requires is the speech-voice reader', () => {
    expect(text.match(/require\(/g) || []).toHaveLength(1);
    expect(text).toContain("require('./speechVoice')");
  });

  test('it does not hardcode any character', () => {
    expect(text.toLowerCase()).not.toContain('lala');
    expect(text).not.toContain(LALA);
  });

  test('it does not mutate what it is given', () => {
    const candidates = [Object.freeze(character())];
    Object.freeze(candidates);
    const args = Object.freeze({ speakerKey: 'lala', showId: SHOW, candidates });
    expect(() => ident.matchSpeaker(args)).not.toThrow();
    expect(() => ident.storedIdentityState(Object.freeze({ registryCharacterId: LALA, speakerKey: 'lala', showId: SHOW, character: candidates[0] }))).not.toThrow();
    expect(() => ident.checkSelection(Object.freeze({ registryCharacterId: LALA, ack: null, speakerKey: 'lala', showId: SHOW, character: candidates[0] }))).not.toThrow();
    expect(candidates[0].character_key).toBe('lala');
  });

  test('called with nothing at all it refuses instead of throwing', () => {
    expect(ident.matchSpeaker().status).toBe('no_show_scope');
    expect(ident.storedIdentityState().status).toBe('unset');
    expect(ident.checkSelection()).toMatchObject({ ok: false, code: 'BAD_CHARACTER_ID' });
  });
});
