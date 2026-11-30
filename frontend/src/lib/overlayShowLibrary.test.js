/**
 * The show library and the episode's cue board (Evoni, 2026-11-30).
 *
 * The reported defect: a show already had eight ready overlays, and a cue
 * naming the Start button read **Missing**. The cause was not discovery and
 * not matching — both worked. `onScreenContext` mapped show overlays to
 * { key, label, image_url } only, and `overlayReadiness` then scored them
 * with the EPISODE-PIECE vocabulary, whose lookup ended in
 * `|| READINESS.MISSING`. An absent `status` FIELD became a missing ASSET.
 * The same mapping dropped `asset_id`, so a show overlay could never read as
 * placed either.
 *
 * These are the twelve acceptance proofs, with the negative controls that
 * keep each from passing for the wrong reason.
 */
import { describe, test, expect } from 'vitest';
import { requirementRows, readinessTotals, showLibraryRows, READINESS, USAGE, CAPABILITY } from './overlayReadiness';
import { resolveMoment, parseMoment } from './scriptMoments';

/** A show-wide production overlay, as onScreenContext now maps it. */
const showAsset = (over = {}) => ({
  key: 'start_button',
  label: 'Start button',
  image_url: 'https://cdn/start.png',
  asset_id: 'a-start',
  category: 'production',
  scope: 'show',
  available: true,
  is_panel_master: false,
  is_episode_override: false,
  ...over,
});

/** An episode piece, as it has always been mapped. */
const piece = (over = {}) => ({ key: 'title_overlay', label: 'Title overlay', status: 'approved', asset_id: 'a-title', image_url: 'https://cdn/t.png', ...over });

const SCRIPT = [
  '## Beat 1 — Opening',
  '[UI:DISPLAY Start button]',
].join('\n');

const ctx = (overlays, extra = {}) => ({ screens: [], icons: [], overlays, failed: {}, ...extra });
const rowsFor = (script, overlays, opts = {}) => requirementRows(script, {
  on: ctx(overlays),
  placedIds: new Set(),
  unresolvedIds: new Set(),
  usageState: 'ready',
  canPlace: { overlay: true },
  lockedBeats: [1],
  ...opts,
});

describe('1-2. a ready show overlay is Ready; an unmade one is Missing', () => {
  test('ready: the show has the picture, so the cue is satisfied', () => {
    const [row] = rowsFor(SCRIPT, [showAsset()]);
    expect(row.readiness).toBe(READINESS.READY);
    expect(row.scope).toBe('show');
    expect(row.in_show_library).toBe(true);
  });

  test('negative control: it has NO episode-piece status, and still is not Missing', () => {
    const asset = showAsset();
    expect(asset.status).toBeUndefined();
    expect(rowsFor(SCRIPT, [asset])[0].readiness).toBe(READINESS.READY);
  });

  test('unmade: in the library, but no picture yet — genuinely Missing', () => {
    const [row] = rowsFor(SCRIPT, [showAsset({ available: false, image_url: null })]);
    expect(row.readiness).toBe(READINESS.MISSING);
    expect(row.readiness_reason).toMatch(/in its library, but its picture has not been made yet/i);
  });

  test('a cue naming nothing the show or episode has is still Missing', () => {
    const [row] = rowsFor('## Beat 1\n[UI:DISPLAY Nonexistent thing]', [showAsset()]);
    expect(row.readiness).toBe(READINESS.MISSING);
  });
});

describe('3-4. asset_id survives, and usage stays the edit\'s own answer', () => {
  test('the cue carries the show asset\'s id through resolution', () => {
    const shown = resolveMoment(parseMoment('[UI:DISPLAY Start button]'), ctx([showAsset()]));
    expect(shown.asset_id).toBe('a-start');
    expect(shown.key).toBe('start_button');
  });

  test('placed: the edit names it', () => {
    const [row] = rowsFor(SCRIPT, [showAsset()], { placedIds: new Set(['a-start']), unresolvedIds: new Set() });
    expect(row.usage).toBe(USAGE.USED);
    // Availability and usage are separate facts.
    expect(row.readiness).toBe(READINESS.READY);
  });

  test('unplaced: read, and genuinely not on the timeline — a ready asset may be unplaced', () => {
    const [row] = rowsFor(SCRIPT, [showAsset()], { placedIds: new Set(), unresolvedIds: new Set() });
    expect(row.usage).toBe(USAGE.NOT_PLACED);
    expect(row.readiness).toBe(READINESS.READY);
  });

  test('unknown: not read yet, and not reported as unplaced', () => {
    const [row] = rowsFor(SCRIPT, [showAsset()], { placedIds: null, unresolvedIds: null, usageState: 'loading' });
    expect(row.usage).toBe(USAGE.CHECKING);
    expect(row.usage).not.toBe(USAGE.NOT_PLACED);
  });

  test('unavailable: the edit could not be read', () => {
    const [row] = rowsFor(SCRIPT, [showAsset()], { placedIds: null, unresolvedIds: null, usageState: 'failed' });
    expect(row.usage).toBe(USAGE.UNAVAILABLE);
  });

  test('placed but resolving to nothing is its own answer', () => {
    const [row] = rowsFor(SCRIPT, [showAsset()], { placedIds: new Set(['a-start']), unresolvedIds: new Set(['a-start']) });
    expect(row.usage).toBe(USAGE.UNRESOLVED);
  });
});

describe('5. a show asset with no episode-piece status is not misclassified', () => {
  test('the show rule is used, and the piece vocabulary is not consulted', () => {
    // 'approved' / 'outdated' / 'not_made' must have no effect on a show asset.
    for (const status of [undefined, 'not_made', 'outdated', 'approved']) {
      const [row] = rowsFor(SCRIPT, [showAsset({ status })]);
      expect(row.readiness).toBe(READINESS.READY);
    }
  });

  test('an episode piece that answers without a status is unverifiable, not missing', () => {
    const script = '## Beat 1\n[UI:DISPLAY Title overlay]';
    const [row] = rowsFor(script, [piece({ status: undefined })]);
    expect(row.readiness).toBe(READINESS.UNVERIFIABLE);
    expect(row.readiness).not.toBe(READINESS.MISSING);
  });
});

describe('7. one asset serves DISPLAY, CLICK and HIDE; action support stays separate', () => {
  test('all three verbs resolve to the same single asset id', () => {
    const on = ctx([showAsset()]);
    const ids = ['[UI:DISPLAY Start button]', '[UI:CLICK Start button]', '[UI:HIDE Start button]']
      .map((line) => resolveMoment(parseMoment(line), on))
      .map((shown) => shown && shown.asset_id);
    expect(ids).toEqual(['a-start', 'a-start', 'a-start']);
  });

  test('availability does not prove the edit supports the action', () => {
    // The asset is ready and resolves, but the edit has no place for the kind.
    const [row] = rowsFor(SCRIPT, [showAsset()], { canPlace: {} });
    expect(row.readiness).toBe(READINESS.READY);
    expect(row.capability).toBe(CAPABILITY.NOT_YET);
    // And an unread editor is UNKNOWN, not a limit.
    const [unread] = rowsFor(SCRIPT, [showAsset()], { placedIds: null, unresolvedIds: null, usageState: 'loading', canPlace: {} });
    expect(unread.capability).toBe(CAPABILITY.UNKNOWN);
  });
});

describe('8. approved and draft beat totals are unchanged', () => {
  const twoBeats = ['## Beat 1 — Opening', '[UI:DISPLAY Start button]', '## Beat 2 — Later', '[UI:DISPLAY Start button]'].join('\n');

  test('only locked beats count as approved; a draft cue is never promoted', () => {
    const rows = rowsFor(twoBeats, [showAsset()], { lockedBeats: [1] });
    expect(rows.map((r) => r.draft)).toEqual([false, true]);
    const totals = readinessTotals(rows);
    expect(totals.approved.total).toBe(1);
    expect(totals.approved.ready).toBe(1);
    expect(totals.draft.total).toBe(1);
  });

  test('a ready show asset in a draft beat does not raise the approved count', () => {
    const totals = readinessTotals(rowsFor(twoBeats, [showAsset()], { lockedBeats: [] }));
    expect(totals.approved.total).toBe(0);
    expect(totals.approved.ready).toBe(0);
    expect(totals.draft.total).toBe(2);
  });
});

describe('9. episode artwork keeps its existing readiness rules', () => {
  const script = '## Beat 1\n[UI:DISPLAY Title overlay]';
  test('approved, outdated and not_made still mean what they meant', () => {
    expect(rowsFor(script, [piece({ status: 'approved' })])[0].readiness).toBe(READINESS.READY);
    expect(rowsFor(script, [piece({ status: 'outdated' })])[0].readiness).toBe(READINESS.OUTDATED);
    expect(rowsFor(script, [piece({ status: 'not_made' })])[0].readiness).toBe(READINESS.MISSING);
  });
  test('an outdated piece still says what it was made for, and reads as episode scope', () => {
    const [row] = rowsFor(script, [piece({ status: 'outdated', made_for: 'An Older Title' })]);
    expect(row.readiness_reason).toBe('Made for "An Older Title".');
    expect(row.scope).toBe('episode');
    expect(row.in_show_library).toBeUndefined();
  });
});

describe('10. the recap cue is answered by the episode\'s generated panel', () => {
  // Decision 2 (Evoni, 2026-11-30): a cue naming the stats panel wants the
  // recap WITH this episode's numbers. The show's blank art can never
  // satisfy it, however available the artwork is; the answer comes from the
  // episode's own generated panel, by its identity and its state.
  const master = showAsset({ key: 'stats_art', label: 'Stats panel', asset_id: 'a-master', is_panel_master: true });
  const script = '## Beat 1\n[UI:DISPLAY Stats panel]';
  const withPanel = (generatedPanel, opts = {}) => rowsFor(script, [master], { generatedPanel, ...opts })[0];

  test('the blank master alone never satisfies it, whatever its availability', () => {
    for (const available of [true, false]) {
      const row = rowsFor(script, [showAsset({ key: 'stats_art', label: 'Stats panel', is_panel_master: true, available })], { generatedPanel: { state: 'missing', panel: null } })[0];
      expect(row.readiness).toBe(READINESS.MISSING);
      expect(row.readiness).not.toBe(READINESS.READY);
      expect(row.needs_generated_panel).toBe(true);
    }
  });

  test('the episode\'s panel made and current: the cue is satisfied', () => {
    const row = withPanel({ state: 'current', panel: { asset_id: 'a-gen' } });
    expect(row.readiness).toBe(READINESS.READY);
  });

  test('made but outdated: outdated, with the reason the panel gave', () => {
    const row = withPanel({ state: 'outdated', panel: { asset_id: 'a-gen' }, reason: 'An icon changed.' });
    expect(row.readiness).toBe(READINESS.OUTDATED);
    expect(row.readiness_reason).toBe('An icon changed.');
  });

  test('not made: Missing, pointing at where it is made', () => {
    const row = withPanel({ state: 'missing', panel: null });
    expect(row.readiness).toBe(READINESS.MISSING);
    expect(row.readiness_reason).toMatch(/has not been made yet/i);
    expect(row.readiness_reason).toMatch(/Stats panel section/i);
  });

  test('state unread or unreadable is unverifiable, never a confirmed absence', () => {
    expect(withPanel(null).readiness).toBe(READINESS.UNVERIFIABLE);
    expect(withPanel({ state: 'unknown-to-us', panel: null }).readiness).toBe(READINESS.UNVERIFIABLE);
    // And never Missing, which a producer would act on.
    expect(withPanel(null).readiness).not.toBe(READINESS.MISSING);
  });

  test('placement is judged on the GENERATED panel\'s id, not the art\'s', () => {
    const placed = withPanel({ state: 'current', panel: { asset_id: 'a-gen' } }, { placedIds: new Set(['a-gen']), unresolvedIds: new Set() });
    expect(placed.usage).toBe(USAGE.USED);
    // The art being placed is NOT the recap being placed.
    const artPlaced = withPanel({ state: 'current', panel: { asset_id: 'a-gen' } }, { placedIds: new Set(['a-master']), unresolvedIds: new Set() });
    expect(artPlaced.usage).toBe(USAGE.NOT_PLACED);
  });

  test('readiness and placement stay distinct: current but unplaced', () => {
    const row = withPanel({ state: 'current', panel: { asset_id: 'a-gen' } }, { placedIds: new Set(), unresolvedIds: new Set() });
    expect(row.readiness).toBe(READINESS.READY);
    expect(row.usage).toBe(USAGE.NOT_PLACED);
  });

  test('negative control: the same asset without the master flag is ordinary artwork', () => {
    const row = rowsFor(script, [showAsset({ key: 'stats_art', label: 'Stats panel', is_panel_master: false })], { generatedPanel: { state: 'missing', panel: null } })[0];
    expect(row.readiness).toBe(READINESS.READY);
    expect(row.needs_generated_panel).toBeUndefined();
  });

  test('the master is still library artwork, and says so in the library', () => {
    const [entry] = showLibraryRows([master], []);
    expect(entry.is_panel_master).toBe(true);
    expect(entry.available).toBe(true);
  });
});

describe('the library itself', () => {
  const start = showAsset();
  const exitBtn = showAsset({ key: 'exit_button', label: 'Exit button', asset_id: 'a-exit' });
  const unmade = showAsset({ key: 'login_screen', label: 'Login screen', asset_id: null, available: false, image_url: null });

  test('one row per show asset, no copies, each by its own id', () => {
    const lib = showLibraryRows([start, exitBtn, unmade], []);
    expect(lib.map((l) => l.key)).toEqual(['exit_button', 'start_button', 'login_screen']);
    expect(lib.map((l) => l.asset_id)).toEqual(['a-exit', 'a-start', null]);
  });

  test('script-referenced assets come first, with their beats', () => {
    const rows = rowsFor(SCRIPT, [start, exitBtn]);
    const lib = showLibraryRows([exitBtn, start], rows, { placedIds: new Set(), unresolvedIds: new Set(), usageState: 'ready' });
    expect(lib[0].key).toBe('start_button');
    expect(lib[0].referenced).toBe(true);
    expect(lib[0].cue_beats).toEqual([1]);
    expect(lib[1].referenced).toBe(false);
  });

  test('ready versus not generated, kept apart from placement', () => {
    const lib = showLibraryRows([start, unmade], [], { placedIds: new Set(['a-start']), unresolvedIds: new Set(), usageState: 'ready' });
    const byKey = Object.fromEntries(lib.map((l) => [l.key, l]));
    expect(byKey.start_button).toMatchObject({ available: true, usage: USAGE.USED });
    expect(byKey.login_screen).toMatchObject({ available: false, usage: USAGE.NOT_PLACED });
  });

  test('availability and placement must DISAGREE where the facts disagree', () => {
    // The pair that catches usage being computed from availability instead of
    // from the edit's own ids: a ready asset nothing has placed, and an
    // unmade one whose (stale) id the edit still names.
    const readyUnplaced = showAsset({ key: 'ready_unplaced', label: 'Ready unplaced', asset_id: 'a-ru', available: true });
    const unmadePlaced = showAsset({ key: 'unmade_placed', label: 'Unmade placed', asset_id: 'a-up', available: false, image_url: null });
    const lib = showLibraryRows([readyUnplaced, unmadePlaced], [], {
      placedIds: new Set(['a-up']), unresolvedIds: new Set(), usageState: 'ready',
    });
    const byKey = Object.fromEntries(lib.map((l) => [l.key, l]));
    expect(byKey.ready_unplaced).toMatchObject({ available: true, usage: USAGE.NOT_PLACED });
    expect(byKey.unmade_placed).toMatchObject({ available: false, usage: USAGE.USED });
  });

  test('an unread edit is checking, never "not placed"', () => {
    const lib = showLibraryRows([start], [], { placedIds: null, unresolvedIds: null, usageState: 'loading' });
    expect(lib[0].usage).toBe(USAGE.CHECKING);
    const failed = showLibraryRows([start], [], { placedIds: null, unresolvedIds: null, usageState: 'failed' });
    expect(failed[0].usage).toBe(USAGE.UNAVAILABLE);
  });

  test('an episode piece never leaks into the show library', () => {
    expect(showLibraryRows([], rowsFor('## Beat 1\n[UI:DISPLAY Title overlay]', [piece()]))).toEqual([]);
  });

  test('no production overlays gives an empty library, not a crash', () => {
    expect(showLibraryRows()).toEqual([]);
    expect(showLibraryRows([], [])).toEqual([]);
    expect(showLibraryRows([null, { label: 'no key' }], [])).toEqual([]);
  });
});
