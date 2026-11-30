/**
 * The Graphics catalogue (Gate 2b PR 1b): the two lists that already own
 * the episode's and the show's pictures, offered once each.
 */
import { describe, test, expect } from 'vitest';
import { graphicsCatalogue, episodePieceGraphics, showOverlayGraphics, statsPanelGraphics } from './editorGraphics';

const piece = (over = {}) => ({ key: 'title_overlay', label: 'Title overlay', status: 'approved', asset_id: 'a-title', image_url: 'https://cdn/title.png', ...over });
const overlay = (over = {}) => ({ id: 'messages', name: 'Messages', category: 'phone', asset_id: 'a-msg', url: 'https://cdn/msg.png', variants: null, is_episode_override: false, ...over });

describe('the episode’s own pieces', () => {
  test('a made piece is offered; one that was never made is not', () => {
    expect(episodePieceGraphics([piece(), piece({ key: 'framed_card', label: 'Framed card', status: 'not_made', asset_id: null, image_url: null })]))
      .toEqual([{ asset_id: 'a-title', url: 'https://cdn/title.png', label: 'Title overlay', meta: 'Episode' }]);
  });

  test('an outdated piece is still offered, and says so', () => {
    expect(episodePieceGraphics([piece({ status: 'outdated' })])[0].meta).toBe('Episode · outdated');
  });
});

describe('the show’s overlay images', () => {
  test('a screen, its variants, and an icon', () => {
    const list = showOverlayGraphics([
      overlay({ variants: [{ asset_id: 'a-msg', url: 'https://cdn/msg.png', variant_label: 'Default' }, { asset_id: 'a-msg-2', url: 'https://cdn/msg2.png', variant_label: 'Night' }] }),
      overlay({ id: 'camera_icon', name: 'Camera Icon', category: 'phone_icon', asset_id: 'a-cam', url: 'https://cdn/cam.png' }),
    ]);
    expect(list.map((g) => [g.asset_id, g.label, g.meta])).toEqual([
      ['a-msg', 'Messages', 'Show · phone screen'],
      ['a-msg-2', 'Messages · Night', 'Show · phone screen'],
      ['a-cam', 'Camera Icon', 'Show · phone icon'],
    ]);
  });

  test("an episode's own version of a screen says so", () => {
    expect(showOverlayGraphics([overlay({ is_episode_override: true })])[0].meta).toBe('Episode override · phone screen');
  });
});

describe('the catalogue', () => {
  test('one entry per picture: the same asset in both lists is offered once, by its episode name', () => {
    // An episode's title overlay IS a UI_OVERLAY row, so it arrives twice.
    const out = graphicsCatalogue({
      pieces: [piece({ asset_id: 'shared' })],
      overlays: [overlay({ asset_id: 'shared', name: 'Title overlay (asset)' }), overlay()],
    });
    expect(out.map((g) => g.asset_id)).toEqual(['shared', 'a-msg']);
    expect(out[0].label).toBe('Title overlay');
    expect(out[0].meta).toBe('Episode');
  });

  test('a picture with no image address is not offered: there is nothing to place', () => {
    expect(graphicsCatalogue({ overlays: [overlay({ url: null })] })).toEqual([]);
  });

  test('empty lists, or none at all, give an empty catalogue', () => {
    expect(graphicsCatalogue()).toEqual([]);
    expect(graphicsCatalogue({ pieces: [], overlays: [] })).toEqual([]);
  });
});

// ── Phase 3 part A: the episode's generated stats panel ─────────────────────
//
// One more source into the SAME catalogue, from the state its own endpoint
// already answers. Requirements (Evoni, 2026-11-30): the entry must name the
// real episode-scoped asset, an older retained panel must never be offered as
// the current one, and no panel / unavailable / outdated must each read
// accurately.
const panelState = (over = {}) => ({
  state: 'current',
  current: true,
  fingerprint: 'fp-1',
  panel: { asset_id: 'a-panel', url: 'https://cdn/panel.png', fingerprint: 'fp-1', provenance: null },
  reason: null,
  ...over,
});

describe('the episode’s stats panel', () => {
  test('a current panel is offered, naming the real asset', () => {
    expect(statsPanelGraphics(panelState())).toEqual([
      { asset_id: 'a-panel', url: 'https://cdn/panel.png', label: 'Stats panel', meta: 'Episode · stats panel' },
    ]);
  });

  test('an outdated panel is still offered, and says so', () => {
    const [g] = statsPanelGraphics(panelState({ state: 'outdated', current: false, reason: 'The panel art changed.' }));
    expect(g.meta).toBe('Episode · stats panel · outdated');
    expect(g.asset_id).toBe('a-panel');
  });

  test('no panel, a state that could not be read, and a panel with no address each offer nothing', () => {
    expect(statsPanelGraphics(panelState({ state: 'missing', current: false, panel: null }))).toEqual([]);
    // A read that failed arrives as null (episodeEditApi), which is the same
    // "nothing to place" as an episode with no panel. The difference between
    // them is the producer's, and is told in the Stats Panel's own panel.
    expect(statsPanelGraphics(panelState({ panel: { asset_id: 'a-panel', url: null } }))).toEqual([]);
    expect(statsPanelGraphics(panelState({ panel: { asset_id: null, url: 'https://cdn/p.png' } }))).toEqual([]);
    expect(statsPanelGraphics(null)).toEqual([]);
    expect(statsPanelGraphics(undefined)).toEqual([]);
  });

  test('only the pointer’s panel is offered: a retained older one is not put forward', () => {
    // The state follows the episode's pointer, so whatever older panels are
    // still live because editing work uses them, exactly one is offered.
    const out = statsPanelGraphics(panelState({ panel: { asset_id: 'a-panel-2', url: 'https://cdn/panel2.png' } }));
    expect(out.map((g) => g.asset_id)).toEqual(['a-panel-2']);
  });
});

describe('the catalogue with the stats panel', () => {
  test('it sits between the episode’s pieces and the show’s images, each picture once', () => {
    const out = graphicsCatalogue({
      pieces: [piece()],
      overlays: [overlay()],
      statsPanel: panelState(),
    });
    expect(out.map((g) => g.asset_id)).toEqual(['a-title', 'a-panel', 'a-msg']);
    expect(out.find((g) => g.asset_id === 'a-panel').label).toBe('Stats panel');
  });

  test('the panel is deduped like any other picture if a list also carries it', () => {
    const out = graphicsCatalogue({
      pieces: [],
      overlays: [overlay({ asset_id: 'a-panel', name: 'Stats panel (asset)' })],
      statsPanel: panelState(),
    });
    expect(out.map((g) => g.asset_id)).toEqual(['a-panel']);
    // The stats panel source wins the label, being the one that owns it.
    expect(out[0].label).toBe('Stats panel');
  });

  test('no stats panel leaves the rest of the catalogue exactly as it was', () => {
    const without = graphicsCatalogue({ pieces: [piece()], overlays: [overlay()] });
    const withNone = graphicsCatalogue({ pieces: [piece()], overlays: [overlay()], statsPanel: null });
    const unavailable = graphicsCatalogue({ pieces: [piece()], overlays: [overlay()], statsPanel: { unavailable: true, panel: null } });
    expect(withNone).toEqual(without);
    expect(unavailable).toEqual(without);
    expect(without.map((g) => g.asset_id)).toEqual(['a-title', 'a-msg']);
  });
});
