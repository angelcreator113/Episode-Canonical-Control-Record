/**
 * E3: the readiness board's rows — asset readiness, editor usage and
 * generation capability, kept independent.
 */
import { describe, test, expect } from 'vitest';
import {
  requirementRows, brokenPlacements, readinessTotals, nextActionableRow,
  placementKind, scriptBeats, messageRuntime,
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

/**
 * E4: the one next task. The selector picks from rows requirementRows already
 * built; it decides no readiness of its own, so these cases are about what it
 * is willing to call a task.
 */
describe('E4: the next actionable task', () => {
  const row = (over = {}) => ({
    beat: 3, line_index: 0, verb: 'OPEN', target: 'closet', draft: false,
    readiness: READINESS.READY, usage: USAGE.USED, capability: CAPABILITY.PLACEABLE,
    resolved: { kind: 'overlay', key: 'title_overlay', name: 'Title overlay' },
    ...over,
  });

  test('nothing to do when every approved cue is ready and placed', () => {
    expect(nextActionableRow([row(), row({ beat: 4 })])).toBeNull();
    expect(nextActionableRow([])).toBeNull();
    expect(nextActionableRow()).toBeNull();
  });

  test('artwork comes before placement, because placing the wrong picture is wasted work', () => {
    const unplaced = row({ beat: 2, usage: USAGE.NOT_PLACED });
    const missing = row({ beat: 9, readiness: READINESS.MISSING });
    const picked = nextActionableRow([unplaced, missing]);
    expect(picked.action).toBe(READINESS.MISSING);
    expect(picked.row.beat).toBe(9);
  });

  test('missing, then outdated, then needs review', () => {
    const needs = row({ beat: 1, readiness: READINESS.NEEDS_REVIEW });
    const outdated = row({ beat: 2, readiness: READINESS.OUTDATED });
    const missing = row({ beat: 3, readiness: READINESS.MISSING });
    expect(nextActionableRow([needs, outdated, missing]).action).toBe(READINESS.MISSING);
    expect(nextActionableRow([needs, outdated]).action).toBe(READINESS.OUTDATED);
    expect(nextActionableRow([needs]).action).toBe(READINESS.NEEDS_REVIEW);
  });

  test('within one kind it keeps script order', () => {
    const first = row({ beat: 4, readiness: READINESS.MISSING });
    const later = row({ beat: 11, readiness: READINESS.MISSING });
    expect(nextActionableRow([first, later]).row.beat).toBe(4);
  });

  test('a draft beat is never a task: it is the producer\'s own unfinished writing', () => {
    expect(nextActionableRow([row({ readiness: READINESS.MISSING, draft: true })])).toBeNull();
  });

  test('a cue the edit cannot hold stays informational, never a task', () => {
    expect(nextActionableRow([
      row({ readiness: READINESS.MISSING, capability: CAPABILITY.NOT_YET }),
      row({ beat: 5, usage: USAGE.NOT_PLACED, capability: CAPABILITY.NOT_YET }),
    ])).toBeNull();
  });

  test('an unknown is not a task: unable to verify, and placement still being read or unreadable', () => {
    // Artwork that never answered. Calling this Missing would be the guess E3
    // exists to refuse.
    expect(nextActionableRow([row({ readiness: READINESS.UNVERIFIABLE })])).toBeNull();
    // Ready artwork whose placement is not known either way.
    expect(nextActionableRow([row({ usage: USAGE.CHECKING })])).toBeNull();
    expect(nextActionableRow([row({ usage: USAGE.UNAVAILABLE })])).toBeNull();
    // Placed-but-unresolvable is a broken placement, reported in its own
    // section, not this cue's task.
    expect(nextActionableRow([row({ usage: USAGE.UNRESOLVED })])).toBeNull();
  });

  test('ready and genuinely not on the timeline is a task', () => {
    const picked = nextActionableRow([row({ usage: USAGE.NOT_PLACED })]);
    expect(picked.action).toBe(USAGE.NOT_PLACED);
    expect(picked.row.resolved.name).toBe('Title overlay');
  });

  test('NOT_PLACED only ever comes from a finished read, so the task is a verified one', () => {
    // Driven through requirementRows rather than asserted about it. An
    // approved overlay reads Ready, so readiness offers no task; with the id
    // sets absent its placement is CHECKING, so placement offers none either.
    const piece = { key: 'title_overlay', label: 'Title overlay', status: 'approved', asset_id: 'a-9', image_url: 'u' };
    const text = script({ n: 1, lines: ['[UI:DISPLAY title_overlay]'] });
    const checking = rowsFor(text, {
      on: { screens: [], overlays: [piece] }, lockedBeats: [1], canPlace: { overlay: true },
    });
    expect(checking[0].readiness).toBe(READINESS.READY);
    expect(checking[0].usage).toBe(USAGE.CHECKING);
    expect(nextActionableRow(checking)).toBeNull();

    // The same cue once the read has finished and it is genuinely not placed.
    const read = rowsFor(text, {
      on: { screens: [], overlays: [piece] }, lockedBeats: [1], canPlace: { overlay: true },
      placedIds: new Set(), unresolvedIds: new Set(), usageState: 'ready',
    });
    expect(read[0].usage).toBe(USAGE.NOT_PLACED);
    expect(nextActionableRow(read).action).toBe(USAGE.NOT_PLACED);
  });

  test('readinessTotals counts the not-placed cues it is now asked for', () => {
    const totals = readinessTotals([
      row({ usage: USAGE.NOT_PLACED }), row({ beat: 5, usage: USAGE.NOT_PLACED }), row({ beat: 6 }),
      row({ beat: 7, draft: true, usage: USAGE.NOT_PLACED }),
    ]);
    expect(totals.approved.not_placed).toBe(2);
    expect(totals.approved.total).toBe(3);
    expect(totals.draft.total).toBe(1);
  });
});

/**
 * #3972: capability must not be answered from a source that has not replied.
 *
 * Only one of the three capability branches consults /edit/sources. The other
 * two are facts of the script and of the edit's kinds, so they keep answering
 * while the read is outstanding — the negative controls below exist to make
 * sure the fix did not sweep them into UNKNOWN.
 */
describe('#3972: unknown capability is not a Gate 2b limit', () => {
  const piece = { key: 'title_overlay', label: 'Title overlay', status: 'approved', asset_id: 'a-1', image_url: 'u' };
  const overlayCue = (ctx) => rowsFor(script({ n: 3, lines: ['[UI:DISPLAY title_overlay]'] }), {
    on: { screens: [], overlays: [piece] }, lockedBeats: [3], ...ctx,
  });
  const READ = { placedIds: new Set(), unresolvedIds: new Set(), usageState: 'ready' };

  test('the read has not finished: UNKNOWN, and no Gate 2b claim anywhere', () => {
    const [row] = overlayCue({ canPlace: {} });
    expect(row.capability).toBe(CAPABILITY.UNKNOWN);
    expect(row.capability_reason).toBe('Whether the edit can hold this has not been checked yet.');
    expect(row.capability_reason).not.toMatch(/Gate 2b/);
    // Its own usage chip says the same thing, so the row no longer
    // contradicts itself.
    expect(row.usage).toBe(USAGE.CHECKING);
  });

  test('the read failed: UNKNOWN, worded as could not rather than has not', () => {
    const [row] = overlayCue({ canPlace: {}, usageState: 'failed' });
    expect(row.capability).toBe(CAPABILITY.UNKNOWN);
    expect(row.capability_reason).toBe('Whether the edit can hold this could not be checked.');
    expect(row.usage).toBe(USAGE.UNAVAILABLE);
  });

  test('the read finished and the edit cannot hold it: NOT_YET, with Gate 2b', () => {
    const [row] = overlayCue({ ...READ, canPlace: { overlay: false } });
    expect(row.capability).toBe(CAPABILITY.NOT_YET);
    expect(row.capability_reason).toMatch(/Gate 2b/);
  });

  test('the read finished and the edit can hold it: PLACEABLE', () => {
    const [row] = overlayCue({ ...READ, canPlace: { overlay: true } });
    expect(row.capability).toBe(CAPABILITY.PLACEABLE);
    expect(row.capability_reason).toBeNull();
  });

  test('the Gate 2b sentence reads correctly for every kind', () => {
    const [overlayRow] = overlayCue({ ...READ, canPlace: { overlay: false } });
    expect(overlayRow.capability_reason).toBe('The edit has no place for a overlay item yet (Gate 2b).');
    const [phoneRow] = rowsFor(script({ n: 3, lines: ['[UI:OPEN closet]'] }), {
      on: { screens: [screen('closet', { is_home: true })], overlays: [] },
      lockedBeats: [3], ...READ, canPlace: { phone_screen: false },
    });
    expect(phoneRow.capability_reason).toBe('The edit has no place for a phone screen item yet (Gate 2b).');
    // Neither reads "a overlay"/"a phone screen" wrongly: both are checked
    // literally above, so a regression in the article fails here.
  });

  // ── negative controls: these must NOT become UNKNOWN ──────────────────
  test('a cutscene cue stays NOT_YET with the read outstanding: the script said so, not the editor', () => {
    const [row] = rowsFor(script({ n: 11, lines: ['[UI:OPEN closet]'] }), {
      on: { screens: [screen('closet', { is_home: true })], overlays: [] }, lockedBeats: [11], canPlace: {},
    });
    expect(row.capability).toBe(CAPABILITY.NOT_YET);
    expect(row.capability_reason).toMatch(/cutscene/);
  });

  test('a cue the edit has no kind for stays NOT_YET with the read outstanding', () => {
    const [row] = rowsFor(script({ n: 3, lines: ['[UI:NOTIFY from Sable: it is on]'] }), {
      on: { screens: [], overlays: [] }, lockedBeats: [3], canPlace: {},
    });
    expect(row.capability).toBe(CAPABILITY.NOT_YET);
    expect(row.capability_reason).not.toMatch(/checked/);
  });

  test('an unknown capability never becomes a task', () => {
    const [row] = overlayCue({ canPlace: {} });
    expect(nextActionableRow([row])).toBeNull();
    // Even when its artwork is missing, which would otherwise be a task:
    // the selector requires PLACEABLE, and UNKNOWN is not it.
    expect(nextActionableRow([{ ...row, readiness: READINESS.MISSING }])).toBeNull();
  });

  test('readinessTotals counts unknowns apart from real limits', () => {
    const base = { beat: 1, line_index: 0, draft: false, readiness: READINESS.READY, usage: USAGE.USED };
    const totals = readinessTotals([
      { ...base, capability: CAPABILITY.UNKNOWN },
      { ...base, beat: 2, capability: CAPABILITY.UNKNOWN },
      { ...base, beat: 3, capability: CAPABILITY.NOT_YET },
      { ...base, beat: 4, capability: CAPABILITY.PLACEABLE },
    ]);
    expect(totals.approved.capability_unknown).toBe(2);
    expect(totals.approved.not_yet_available).toBe(1);
  });
});
