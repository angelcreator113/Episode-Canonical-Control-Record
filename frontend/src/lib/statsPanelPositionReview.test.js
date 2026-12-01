/**
 * #3983, requirement 4 (Evoni, 2026-12-01): source-data freshness and
 * artwork-position verification are two different questions, and a panel
 * that is fresh in the first sense must not read as production-ready while
 * it fails the second.
 *
 * The four states named in the authorization, at the level of the two
 * consumers that turn `panelState` into something a producer acts on: the
 * cue board's readiness, and the Video Editor's catalogue.
 */
import { describe, test, expect } from 'vitest';
import { requirementRows, nextActionableRow, READINESS, USAGE } from './overlayReadiness';
import { statsPanelGraphics, graphicsCatalogue } from './editorGraphics';

const master = {
  key: 'stats_art', label: 'Stats panel', image_url: 'https://cdn/art.png', asset_id: 'a-master',
  category: 'production', scope: 'show', available: true, is_panel_master: true, is_episode_override: false,
};
const SCRIPT = '## Beat 1\n[UI:DISPLAY Stats panel]';
const rowFor = (generatedPanel) => requirementRows(SCRIPT, {
  on: { screens: [], icons: [], overlays: [master], failed: {} },
  placedIds: new Set(['a-gen']), unresolvedIds: new Set(), usageState: 'ready',
  canPlace: { overlay: true }, lockedBeats: [1], generatedPanel,
})[0];

/** The four combinations, as panelState now reports them. */
const CURRENT_CONFIRMED = { state: 'current', current: true, positions_reviewed: true, panel: { asset_id: 'a-gen', url: 'https://cdn/gen.png' }, reason: null };
const CURRENT_NEEDS_REVIEW = { ...CURRENT_CONFIRMED, positions_reviewed: false };
const OUTDATED_CONFIRMED = { state: 'outdated', current: false, positions_reviewed: true, panel: { asset_id: 'a-gen', url: 'https://cdn/gen.png' }, reason: 'An icon changed.' };
const OUTDATED_NEEDS_REVIEW = { ...OUTDATED_CONFIRMED, positions_reviewed: false };

describe('the cue board: the four states', () => {
  test('current + confirmed → Ready', () => {
    const row = rowFor(CURRENT_CONFIRMED);
    expect(row.readiness).toBe(READINESS.READY);
    expect(row.readiness_reason).toBeNull();
  });

  test('current + needs review → NOT Ready: it needs review', () => {
    const row = rowFor(CURRENT_NEEDS_REVIEW);
    expect(row.readiness).toBe(READINESS.NEEDS_REVIEW);
    expect(row.readiness).not.toBe(READINESS.READY);
    expect(row.readiness_reason).toMatch(/positions have not been checked/);
    // And it still says what to do about it, in the place it is done.
    expect(row.readiness_reason).toMatch(/save the boxes to confirm them/);
  });

  test('outdated + confirmed → Outdated, with the reason the panel gave and nothing about review', () => {
    const row = rowFor(OUTDATED_CONFIRMED);
    expect(row.readiness).toBe(READINESS.OUTDATED);
    expect(row.readiness_reason).toBe('An icon changed.');
    expect(row.readiness_reason).not.toMatch(/checked/);
  });

  test('outdated + needs review → Outdated, and it names both', () => {
    const row = rowFor(OUTDATED_NEEDS_REVIEW);
    // Outdated is the stronger claim: the panel has to be made again either
    // way. But remaking it from boxes nobody checked makes a fresh wrong
    // panel, so the review is named too.
    expect(row.readiness).toBe(READINESS.OUTDATED);
    expect(row.readiness_reason).toMatch(/An icon changed\./);
    expect(row.readiness_reason).toMatch(/not been checked against the new panel art/);
  });

  test('the row never reads Ready while positions are unverified, whatever the state', () => {
    for (const state of [CURRENT_NEEDS_REVIEW, OUTDATED_NEEDS_REVIEW]) {
      expect(rowFor(state).readiness).not.toBe(READINESS.READY);
    }
  });
});

describe('requirement 1: `state` still means source freshness, and only that', () => {
  test('an unreviewed panel is still reported current by the service, and the row says so', () => {
    // The consumer must not rewrite what the service said. `state` stays
    // 'current' on the payload; it is the READINESS that changes.
    expect(CURRENT_NEEDS_REVIEW.state).toBe('current');
    expect(CURRENT_NEEDS_REVIEW.current).toBe(true);
    const row = rowFor(CURRENT_NEEDS_REVIEW);
    expect(row.needs_generated_panel).toBe(true);
    // The panel's identity is unchanged, so placement still resolves to it.
    expect(row.usage).toBe(USAGE.USED);
  });

  test('freshness and review are independent: all four combinations are distinguishable', () => {
    const seen = [CURRENT_CONFIRMED, CURRENT_NEEDS_REVIEW, OUTDATED_CONFIRMED, OUTDATED_NEEDS_REVIEW]
      .map((st) => `${rowFor(st).readiness}|${rowFor(st).readiness_reason || ''}`);
    expect(new Set(seen).size).toBe(4);
  });
});

describe('requirement 5: no consumer reads freshness alone as approval', () => {
  test('the catalogue names an unreviewed panel rather than offering it as finished', () => {
    const [g] = statsPanelGraphics(CURRENT_NEEDS_REVIEW);
    expect(g.meta).toMatch(/number positions not checked/);
    // Listed and placeable all the same: this is information, not a block.
    expect(g.asset_id).toBe('a-gen');
    expect(g.url).toBe('https://cdn/gen.png');
  });

  test('a confirmed current panel reads exactly as it did before', () => {
    const [g] = statsPanelGraphics(CURRENT_CONFIRMED);
    expect(g.meta).toBe('Episode · stats panel');
  });

  test('outdated and unreviewed says both in the catalogue too', () => {
    const [g] = statsPanelGraphics(OUTDATED_NEEDS_REVIEW);
    expect(g.meta).toMatch(/outdated/);
    expect(g.meta).toMatch(/number positions not checked/);
  });

  test('the catalogue still carries the panel once, in its place', () => {
    const cat = graphicsCatalogue({ pieces: [], overlays: [], statsPanel: CURRENT_NEEDS_REVIEW });
    expect(cat.map((g) => g.asset_id)).toEqual(['a-gen']);
  });

  test('the next task sends the producer to the panel, not to the Script tab', () => {
    const rows = [rowFor(CURRENT_NEEDS_REVIEW)];
    const next = nextActionableRow(rows);
    expect(next.action).toBe(READINESS.NEEDS_REVIEW);
    // The flag the page routes on. Without it the generic NEEDS_REVIEW route
    // would offer "Fix the cue on the Script tab", where there is nothing to
    // do -- the boxes are saved in the show's Overlays.
    expect(next.row.needs_generated_panel).toBe(true);
  });
});

describe('compatibility controls', () => {
  test('a reply with no positions_reviewed field reads as before -- Ready', () => {
    // An older server, or a cached reply from before this change. Absent is
    // not false: it must not turn every episode into a review task.
    const row = rowFor({ state: 'current', current: true, panel: { asset_id: 'a-gen', url: 'https://cdn/gen.png' } });
    expect(row.readiness).toBe(READINESS.READY);
    expect(statsPanelGraphics({ state: 'current', panel: { asset_id: 'a-gen', url: 'https://cdn/gen.png' } })[0].meta)
      .toBe('Episode · stats panel');
  });

  test('positions_reviewed: true is not treated as a review task', () => {
    expect(rowFor(CURRENT_CONFIRMED).readiness).toBe(READINESS.READY);
  });

  test('missing + needs review is still Missing: there is no panel to review yet', () => {
    const row = rowFor({ state: 'missing', current: false, positions_reviewed: false, panel: null });
    expect(row.readiness).toBe(READINESS.MISSING);
    expect(row.readiness_reason).toMatch(/has not been made yet/);
  });

  test('an unreadable state is still unverifiable, not a review task', () => {
    expect(rowFor(null).readiness).toBe(READINESS.UNVERIFIABLE);
    expect(rowFor({ state: 'weird', positions_reviewed: false }).readiness).toBe(READINESS.UNVERIFIABLE);
  });

  test('a cue that is not the stats panel is untouched by any of this', () => {
    const other = { ...master, key: 'start_button', label: 'Start button', asset_id: 'a-start', is_panel_master: false };
    const [row] = requirementRows('## Beat 1\n[UI:DISPLAY Start button]', {
      on: { screens: [], icons: [], overlays: [other], failed: {} },
      placedIds: new Set(), unresolvedIds: new Set(), usageState: 'ready',
      canPlace: { overlay: true }, lockedBeats: [1], generatedPanel: CURRENT_NEEDS_REVIEW,
    });
    expect(row.readiness).toBe(READINESS.READY);
    expect(row.needs_generated_panel).toBeUndefined();
  });
});
