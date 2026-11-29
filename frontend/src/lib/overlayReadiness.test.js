/**
 * E3: the readiness board's rows — asset readiness, editor usage and
 * generation capability, kept independent.
 */
import { describe, test, expect } from 'vitest';
import {
  requirementRows, brokenPlacements, readinessTotals, placementKind, scriptBeats, messageRuntime,
  READINESS, USAGE, CAPABILITY,
} from './overlayReadiness';

const screen = (id, over = {}) => ({ id, name: id, category: 'screen', generated: true, url: `https://img/${id}.png`, asset_id: `asset-${id}`, ...over });
const CAN_PLACE = { overlay: true, phone_screen: false, gameplay_action: false };

const script = (...beats) => beats.map(({ n, lines }) => `## BEAT: ${n}\n${lines.join('\n')}`).join('\n');
const rowsFor = (text, ctx = {}) => requirementRows(text, { canPlace: CAN_PLACE, ...ctx });

describe('the three dimensions stay independent', () => {
  test('a ready screen that is not placed and cannot be placed reports all three', () => {
    const home = screen('home', { is_home: true, screen_links: [{ id: 'z', target: 'closet', x: 0, y: 0, w: 10, h: 10 }] });
    const rows = rowsFor(script({ n: 2, lines: ['[UI:OPEN home]'] }), {
      on: { screens: [home, screen('closet')] },
      diagnostics: new Map([['home', { counts: { tap: 1, icon: 0, content: 0 }, issues: [], missingTarget: 0, brokenTarget: 0 }]]),
      // Read, and nothing placed: that has to be said, not implied.
      placedIds: new Set(), unresolvedIds: new Set(),
      lockedBeats: [2],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].readiness).toBe(READINESS.READY);
    expect(rows[0].usage).toBe(USAGE.NOT_PLACED);
    expect(rows[0].capability).toBe(CAPABILITY.NOT_YET);
    expect(rows[0].capability_reason).toMatch(/phone screen item yet/);
  });

  test('an overlay that is outdated can still be used in the editor', () => {
    const piece = { key: 'title_overlay', label: 'Title overlay', status: 'outdated', made_for: 'The Old Name', asset_id: 'a-1', image_url: 'u' };
    const rows = rowsFor(script({ n: 3, lines: ['[UI:DISPLAY title_overlay]'] }), {
      on: { screens: [], overlays: [piece] },
      placedIds: new Set(['a-1']), unresolvedIds: new Set(),
      lockedBeats: [3],
    });
    expect(rows[0].readiness).toBe(READINESS.OUTDATED);
    expect(rows[0].readiness_reason).toBe('Made for "The Old Name".');
    expect(rows[0].usage).toBe(USAGE.USED);
    expect(rows[0].capability).toBe(CAPABILITY.PLACEABLE);
  });

  test('a placed asset that resolves to nothing is unresolved, not "not placed"', () => {
    const piece = { key: 'invitation', label: 'Invitation', status: 'approved', asset_id: 'a-2', image_url: 'u' };
    const rows = rowsFor(script({ n: 5, lines: ['[UI:DISPLAY invitation]'] }), {
      on: { screens: [], overlays: [piece] },
      placedIds: new Set(), unresolvedIds: new Set(['a-2']),
      lockedBeats: [5],
    });
    expect(rows[0].usage).toBe(USAGE.UNRESOLVED);
  });
});

describe('unverified placement is not "not placed"', () => {
  const on = { screens: [screen('closet', { is_home: true })], overlays: [] };
  const diagnostics = new Map([['closet', { counts: { tap: 0, icon: 0, content: 0 }, issues: [], missingTarget: 0, brokenTarget: 0 }]]);
  const text = script({ n: 8, lines: ['[UI:OPEN closet]'] });

  test('while the editor is being read, usage is CHECKING and readiness still answers', () => {
    // null, not an empty Set: the sources have not been read.
    const rows = rowsFor(text, { on, diagnostics, lockedBeats: [8] });
    expect(rows[0].usage).toBe(USAGE.CHECKING);
    expect(rows[0].readiness).toBe(READINESS.READY);   // readiness does not depend on the editor
  });

  test('a FAILED editor read is UNAVAILABLE, and distinct from checking', () => {
    const rows = rowsFor(text, { on, diagnostics, usageState: 'failed', lockedBeats: [8] });
    expect(rows[0].usage).toBe(USAGE.UNAVAILABLE);
    expect(USAGE.UNAVAILABLE).not.toBe(USAGE.CHECKING);
    expect(rows[0].readiness).toBe(READINESS.READY);
  });

  test('a failed editor read is never NOT_PLACED, even with both sets present', () => {
    const rows = rowsFor(text, {
      on, diagnostics, usageState: 'failed',
      placedIds: new Set(), unresolvedIds: new Set(), lockedBeats: [8],
    });
    expect(rows[0].usage).toBe(USAGE.UNAVAILABLE);
  });

  test('with the editor read and nothing placed, usage is NOT_PLACED', () => {
    const rows = rowsFor(text, { on, diagnostics, placedIds: new Set(), unresolvedIds: new Set(), lockedBeats: [8] });
    expect(rows[0].usage).toBe(USAGE.NOT_PLACED);
  });

  test('one set without the other is still unread, not half-known', () => {
    expect(rowsFor(text, { on, diagnostics, placedIds: new Set(), lockedBeats: [8] })[0].usage).toBe(USAGE.CHECKING);
    expect(rowsFor(text, { on, diagnostics, unresolvedIds: new Set(), lockedBeats: [8] })[0].usage).toBe(USAGE.CHECKING);
  });

  test('a cue that names no asset at all is NOT_PLACED, not unknown', () => {
    // A message names nothing to place; that is a verified answer.
    const rows = rowsFor(script({ n: 4, lines: ['[UI:NOTIFY Sable: Here]'] }), {
      on: { screens: [screen('mail', { content_zones: [{ content_type: 'notifications' }] })] },
      placedIds: new Set(), unresolvedIds: new Set(), lockedBeats: [4],
    });
    expect(rows[0].usage).toBe(USAGE.NOT_PLACED);
  });

  test('the totals count how many placements are unverified', () => {
    const rows = rowsFor(text, { on, diagnostics, lockedBeats: [8] });
    expect(readinessTotals(rows).approved.usage_unverified).toBe(1);
  });
});

describe('a failed artwork read is never a Missing result', () => {
  const text = script({ n: 8, lines: ['[UI:OPEN closet]'] });
  const FAILED = { screens: true, overlays: false, frame: false };

  test('nothing matched because the read failed: Unable to verify, not Missing', () => {
    const rows = rowsFor(text, { on: { screens: [], overlays: [] }, failedSources: FAILED, lockedBeats: [8] });
    expect(rows[0].readiness).toBe(READINESS.UNVERIFIABLE);
    expect(rows[0].readiness).not.toBe(READINESS.MISSING);
    expect(rows[0].readiness_reason).toMatch(/could not be read/);
  });

  test('nothing matched and every read succeeded: genuinely Missing', () => {
    const rows = rowsFor(text, { on: { screens: [], overlays: [] }, failedSources: { screens: false, overlays: false, frame: false }, lockedBeats: [8] });
    expect(rows[0].readiness).toBe(READINESS.MISSING);
  });

  test('partial success keeps what WAS read: the piece that loaded is still verified', () => {
    // The screens read failed; the episode's overlays read succeeded.
    const on = { screens: [], overlays: [{ key: 'invitation', label: 'Invitation', status: 'approved', asset_id: 'a-1', image_url: 'u' }] };
    const both = script({ n: 5, lines: ['[UI:DISPLAY invitation]'] }, { n: 8, lines: ['[UI:OPEN closet]'] });
    const rows = rowsFor(both, { on, failedSources: FAILED, lockedBeats: [5, 8] });
    expect(rows[0].readiness).toBe(READINESS.READY);          // read, and verified
    expect(rows[1].readiness).toBe(READINESS.UNVERIFIABLE);   // its source never answered
  });

  test('a cue that resolved keeps its readiness even though another source failed', () => {
    const on = { screens: [screen('closet', { is_home: true })], overlays: [] };
    const diagnostics = new Map([['closet', { counts: { tap: 0, icon: 0, content: 0 }, issues: [], missingTarget: 0, brokenTarget: 0 }]]);
    const rows = rowsFor(text, { on, diagnostics, failedSources: { screens: false, overlays: true, frame: false }, lockedBeats: [8] });
    expect(rows[0].readiness).toBe(READINESS.READY);
  });

  test('the totals count the unverifiable rows apart from the missing ones', () => {
    const rows = rowsFor(text, { on: { screens: [], overlays: [] }, failedSources: FAILED, lockedBeats: [8] });
    const t = readinessTotals(rows).approved;
    expect(t.unverifiable).toBe(1);
    expect(t.missing).toBe(0);
  });
});

describe('matching', () => {
  const on = {
    screens: [screen('closet', { name: 'Closet' })],
    overlays: [{ key: 'invitation', label: 'Invitation', status: 'approved', asset_id: 'a-1', image_url: 'u' }],
  };

  test('a cue naming the stable key is exact, and may be Ready', () => {
    const rows = rowsFor(script({ n: 8, lines: ['[UI:OPEN closet]'] }), { on, lockedBeats: [8] });
    expect(rows[0].resolved.match).toBe('exact');
    expect(rows[0].resolved.key).toBe('closet');
  });

  test('a loose match is Needs review, never assigned silently', () => {
    const rows = rowsFor(script({ n: 5, lines: ['[UI:DISPLAY InviteLetterOverlay]'] }), { on, lockedBeats: [5] });
    expect(rows[0].resolved.match).toBe('fuzzy');
    expect(rows[0].resolved.name).toBe('Invitation');
    expect(rows[0].readiness).toBe(READINESS.NEEDS_REVIEW);
    expect(rows[0].readiness_reason).toMatch(/matched loosely/);
  });

  test('a tie is Needs review and names the candidates', () => {
    const tied = {
      screens: [screen('closet'), screen('closet_two', { name: 'closet' })],
      overlays: [],
    };
    const rows = rowsFor(script({ n: 8, lines: ['[UI:OPEN closet]'] }), { on: tied, lockedBeats: [8] });
    expect(rows[0].resolved.ambiguous).toBe(true);
    expect(rows[0].readiness).toBe(READINESS.NEEDS_REVIEW);
    expect(rows[0].readiness_reason).toMatch(/could be/);
  });

  test('a cue naming nothing on the phone is Missing, and says what it looked for', () => {
    const rows = rowsFor(script({ n: 8, lines: ['[UI:OPEN Nowhere]'] }), { on, lockedBeats: [8] });
    expect(rows[0].resolved).toBeNull();
    expect(rows[0].readiness).toBe(READINESS.MISSING);
    expect(rows[0].readiness_reason).toMatch(/"Nowhere"/);
  });
});

describe('phone screen readiness comes from the Phone Hub', () => {
  test('a screen with a picture but an unlinked zone is not Ready', () => {
    const home = screen('home', { is_home: true, screen_links: [{ id: 'z', target: null, x: 0, y: 0, w: 10, h: 10 }] });
    const rows = rowsFor(script({ n: 2, lines: ['[UI:OPEN home]'] }), {
      on: { screens: [home] },
      diagnostics: new Map([['home', { counts: { tap: 1, icon: 0, content: 0 }, issues: ['1 zone is missing a target'], missingTarget: 1, brokenTarget: 0 }]]),
      lockedBeats: [2],
    });
    expect(rows[0].readiness).toBe(READINESS.NEEDS_REVIEW);
    expect(rows[0].screen_status.ready).toBe(false);
    expect(rows[0].readiness_reason).toMatch(/no destination/);
  });
});

describe('messages: content, runtime and placement are three facts', () => {
  const withZone = screen('mail', { content_zones: [{ id: 'c', content_type: 'notifications' }] });

  test('a populated notification with a renderer is Ready in content but never placeable', () => {
    const rows = rowsFor(script({ n: 4, lines: ['[UI:NOTIFY Sable: Your invitation is here]'] }), {
      on: { screens: [withZone] }, lockedBeats: [4],
    });
    expect(rows[0].readiness).toBe(READINESS.READY);
    expect(rows[0].message.runtime).toEqual({ ok: true, on: 'mail' });
    expect(rows[0].placement_kind).toBeNull();
    expect(rows[0].capability).toBe(CAPABILITY.NOT_YET);
    expect(rows[0].capability_reason).toMatch(/no item kind/);
  });

  test('a notification with no words is Needs review', () => {
    const rows = rowsFor(script({ n: 4, lines: ['[UI:NOTIFY Sable:]'] }), { on: { screens: [withZone] }, lockedBeats: [4] });
    expect(rows[0].readiness).toBe(READINESS.NEEDS_REVIEW);
    expect(rows[0].readiness_reason).toMatch(/no words/);
  });

  test('a notification with no sender is Needs review; a post needs none', () => {
    const noSender = rowsFor(script({ n: 4, lines: ['[UI:NOTIFY Your invitation is here]'] }), { on: { screens: [withZone] }, lockedBeats: [4] });
    expect(noSender[0].readiness).toBe(READINESS.NEEDS_REVIEW);
    expect(noSender[0].readiness_reason).toMatch(/no sender/);

    const post = rowsFor(script({ n: 4, lines: ['[UI:POST Looking up at the skyline]'] }), { on: { screens: [withZone] }, lockedBeats: [4] });
    expect(post[0].readiness).toBe(READINESS.READY);
  });

  test('with no screen that shows messages, content is fine but there is nowhere to draw it', () => {
    const rows = rowsFor(script({ n: 4, lines: ['[UI:NOTIFY Sable: Here it is]'] }), {
      on: { screens: [screen('mail')] }, lockedBeats: [4],
    });
    expect(rows[0].readiness).toBe(READINESS.READY);           // the words are there
    expect(rows[0].message.runtime.ok).toBe(false);
    expect(rows[0].capability_reason).toMatch(/content zone/);
  });

  test('messageRuntime looks for the right zone type per kind', () => {
    expect(messageRuntime('dm', [screen('m', { content_zones: [{ content_type: 'dm_thread' }] })]).ok).toBe(true);
    expect(messageRuntime('dm', [screen('m', { content_zones: [{ content_type: 'notifications' }] })]).ok).toBe(false);
    expect(messageRuntime('post', [screen('f', { content_zones: [{ content_type: 'feed_posts' }] })]).ok).toBe(true);
  });
});

describe('the cutscene, draft beats and totals', () => {
  test('a phone cue in the cutscene shows nothing, whatever its artwork says', () => {
    const rows = rowsFor(script({ n: 12, lines: ['[UI:OPEN closet]'] }), {
      on: { screens: [screen('closet')] },
      diagnostics: new Map([['closet', { counts: { tap: 0, icon: 0, content: 0 }, issues: [], missingTarget: 0, brokenTarget: 0 }]]),
      lockedBeats: [12],
    });
    expect(rows[0].capability).toBe(CAPABILITY.NOT_YET);
    expect(rows[0].capability_reason).toMatch(/cutscene/);
  });

  test('an unlocked beat is marked draft and kept out of the approved totals', () => {
    // is_home, so screenCardStatus does not ask what links here.
    const on = { screens: [screen('closet', { is_home: true })], overlays: [] };
    const text = script({ n: 8, lines: ['[UI:OPEN closet]'] }, { n: 9, lines: ['[UI:OPEN Nowhere]'] });
    const rows = rowsFor(text, { on, diagnostics: new Map([['closet', { counts: { tap: 0, icon: 0, content: 0 }, issues: [], missingTarget: 0, brokenTarget: 0 }]]), lockedBeats: [8] });

    expect(rows.map((r) => r.draft)).toEqual([false, true]);
    const totals = readinessTotals(rows);
    expect(totals.approved.total).toBe(1);
    expect(totals.approved.ready).toBe(1);
    expect(totals.approved.missing).toBe(0);   // the Missing row is a draft beat's
    expect(totals.draft.total).toBe(1);
  });
});

describe('broken placements are reported on their own', () => {
  test('they come from /edit/sources, not from the cues', () => {
    expect(brokenPlacements({
      images_unresolved: [
        { id: 'a-1', reason: 'retired', name: 'Old title' },
        { id: 'a-2', reason: 'wrong_show', name: null },
      ],
    })).toEqual([
      { id: 'a-1', reason: 'retired', name: 'Old title' },
      { id: 'a-2', reason: 'wrong_show', name: null },
    ]);
  });

  test('a broken placement survives a script with no cues at all', () => {
    const rows = rowsFor('', { on: { screens: [] } });
    expect(rows).toEqual([]);
    expect(brokenPlacements({ images_unresolved: [{ id: 'a-9', reason: 'retired', name: 'Gone' }] }))
      .toEqual([{ id: 'a-9', reason: 'retired', name: 'Gone' }]);
  });

  test('no unresolved placements is an empty list, never undefined', () => {
    expect(brokenPlacements({})).toEqual([]);
    expect(brokenPlacements({ images_unresolved: [] })).toEqual([]);
  });
});

describe('helpers', () => {
  test('placementKind maps each resolved kind, and a message to none', () => {
    expect(placementKind({ kind: 'overlay' })).toBe('overlay');
    expect(placementKind({ kind: 'phone' })).toBe('phone_screen');
    expect(placementKind({ kind: 'icon' })).toBe('phone_screen');
    expect(placementKind({ kind: 'device' })).toBe('phone_screen');
    expect(placementKind({ kind: 'notify' })).toBeNull();
    expect(placementKind(null)).toBeNull();
  });

  test('scriptBeats numbers beats as the Script tab does', () => {
    expect(scriptBeats(script({ n: 8, lines: ['x'] }, { n: 9, lines: ['y'] })).map((b) => b.number)).toEqual([8, 9]);
    expect(scriptBeats('no headers here')).toEqual([]);
  });
});
