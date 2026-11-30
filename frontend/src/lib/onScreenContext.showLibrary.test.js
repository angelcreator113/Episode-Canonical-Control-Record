/**
 * loadOnScreen's mapping of the show's production overlays (Evoni,
 * 2026-11-30).
 *
 * These exist because a mutation run proved the gap: the readiness and
 * library tests built their fixtures by hand, so re-dropping `asset_id` from
 * this mapper — the original defect — changed nothing any of them saw. The
 * identity has to be proved where it is actually produced.
 */
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../services/api', () => ({ default: { get: vi.fn() } }));
const api = (await import('../services/api')).default;
const { loadOnScreen } = await import('./onScreenContext');

const SHOW_OVERLAY = {
  id: 'start_button',
  name: 'Start button',
  category: 'production',
  generated: true,
  url: 'https://cdn/start.png',
  asset_id: 'a-start',
  stats_panel: null,
  is_episode_override: false,
};
const PHONE_SCREEN = { id: 'messages', name: 'Messages', category: 'phone', generated: true, url: 'https://cdn/m.png', asset_id: 'a-msg' };
const PIECES = { pieces: [{ key: 'title_overlay', label: 'Title overlay', status: 'approved', asset_id: 'a-title', image_url: 'https://cdn/t.png' }], wardrobe: [] };

const route = (overlays) => (url) => {
  if (url.includes('/frame')) return Promise.resolve({ data: { frame_url: null } });
  if (url.includes('/ui-overlays/')) return Promise.resolve({ data: { data: overlays } });
  if (url.includes('/overlays')) return Promise.resolve({ data: { data: PIECES } });
  throw new Error(`unexpected url: ${url}`);
};

const load = (overlays) => {
  api.get.mockImplementation(route(overlays));
  return loadOnScreen(api, { showId: 'show-1', episodeId: 'ep-1' });
};

beforeEach(() => { vi.clearAllMocks(); });

describe('a show production overlay keeps the identity readiness and usage need', () => {
  test('asset_id survives the mapping', async () => {
    const on = await load([SHOW_OVERLAY, PHONE_SCREEN]);
    const entry = on.production.find((p) => p.key === 'start_button');
    expect(entry.asset_id).toBe('a-start');
    // And it is in the overlays list the cue resolver reads.
    expect(on.overlays.find((o) => o.key === 'start_button').asset_id).toBe('a-start');
  });

  test('availability comes from the show\'s own generated+url, both required', async () => {
    expect((await load([SHOW_OVERLAY])).production[0].available).toBe(true);
    expect((await load([{ ...SHOW_OVERLAY, generated: false }])).production[0].available).toBe(false);
    expect((await load([{ ...SHOW_OVERLAY, url: null }])).production[0].available).toBe(false);
  });

  test('the category is carried through from the server, not re-derived', async () => {
    expect((await load([SHOW_OVERLAY])).production[0].category).toBe('production');
    // An entry with no category is NOT a production entry at all: isProduction
    // matches `category === 'production'`, so it is a phone screen by the
    // shared predicate. That is why this mapper needs no default -- and why
    // the server must send the registry's category (phoneOverlays), which is
    // what stopped an un-generated production overlay being read as a screen.
    const noCategory = { ...SHOW_OVERLAY };
    delete noCategory.category;
    const on = await load([noCategory]);
    expect(on.production).toEqual([]);
    expect(on.screens.map((x) => x.id)).toEqual(['start_button']);
  });

  test('scope says show, which is what picks the readiness rule', async () => {
    const on = await load([SHOW_OVERLAY]);
    expect(on.production[0].scope).toBe('show');
    // The episode's own pieces are NOT marked show-scoped.
    const title = on.overlays.find((o) => o.key === 'title_overlay');
    expect(title.scope).toBeUndefined();
  });

  test('the stats panel master is marked from its saved spots', async () => {
    const plain = await load([SHOW_OVERLAY]);
    expect(plain.production[0].is_panel_master).toBe(false);
    const master = await load([{ ...SHOW_OVERLAY, id: 'stats_art', name: 'Stats panel', stats_panel: { spots: [{ id: 's1', stat: 'coins' }] } }]);
    expect(master.production[0].is_panel_master).toBe(true);
  });

  test('an episode override is carried through', async () => {
    const on = await load([{ ...SHOW_OVERLAY, is_episode_override: true }]);
    expect(on.production[0].is_episode_override).toBe(true);
  });

  test('phone screens and icons are not put in the production list', async () => {
    const on = await load([SHOW_OVERLAY, PHONE_SCREEN, { id: 'back', name: 'Back', category: 'phone_icon', generated: true, url: 'https://cdn/b.png', asset_id: 'a-back' }]);
    expect(on.production.map((p) => p.key)).toEqual(['start_button']);
    expect(on.screens.map((s) => s.id)).toEqual(['messages']);
  });

  test('a failed show read leaves the production list empty and says so', async () => {
    api.get.mockImplementation((url) => (url.includes('/ui-overlays/') && !url.includes('/frame')
      ? Promise.reject(new Error('down')) : route([])(url)));
    const on = await loadOnScreen(api, { showId: 'show-1', episodeId: 'ep-1' });
    expect(on.production).toEqual([]);
    expect(on.failed.screens).toBe(true);
    // The episode's own pieces still arrived.
    expect(on.overlays.some((o) => o.key === 'title_overlay')).toBe(true);
  });
});
