/**
 * episodeEditApi.graphics (Phase 3 part A): the three lists that own the
 * episode's pictures, composed into the one catalogue.
 *
 * The point of these is the failure behaviour. Each read falls back on its
 * own so one list going down does not empty the others, and the stats panel's
 * fallback is deliberately NOT "no panel": a state that could not be read
 * resolves to { unavailable: true }, so nothing downstream can report a
 * confirmed absence it never confirmed.
 */
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../services/api', () => ({ default: { get: vi.fn() } }));

const api = (await import('../services/api')).default;
const { episodeEditApi } = await import('./episodeEditApi');

const PIECES = { data: { data: { pieces: [{ key: 'title_overlay', label: 'Title overlay', status: 'approved', asset_id: 'a-title', image_url: 'https://cdn/t.png' }] } } };
const OVERLAYS = { data: { data: [{ id: 'messages', name: 'Messages', category: 'phone', asset_id: 'a-msg', url: 'https://cdn/m.png' }] } };
const STATE = (over = {}) => ({
  data: { data: { state: 'current', current: true, panel: { asset_id: 'a-panel', url: 'https://cdn/p.png' }, ...over } },
});

const route = (handlers) => (url) => {
  for (const [match, out] of handlers) {
    if (url.includes(match)) return typeof out === 'function' ? out() : Promise.resolve(out);
  }
  throw new Error(`unexpected url: ${url}`);
};

beforeEach(() => { vi.clearAllMocks(); });

describe('episodeEditApi.graphics', () => {
  test('it reads all three lists and offers each picture once', async () => {
    api.get.mockImplementation(route([
      ['/stats-panel/episode/', STATE()],
      ['/ui-overlays/', OVERLAYS],
      ['/overlays', PIECES],
    ]));
    const out = await episodeEditApi.graphics('ep-1', 'show-1');
    expect(out.map((g) => g.asset_id)).toEqual(['a-title', 'a-panel', 'a-msg']);
    // The stats panel is asked for by episode, on its own endpoint.
    expect(api.get).toHaveBeenCalledWith('/api/v1/ui-overlays/show-1/stats-panel/episode/ep-1/state');
  });

  test('an outdated panel is offered and says so', async () => {
    api.get.mockImplementation(route([
      ['/stats-panel/episode/', STATE({ state: 'outdated', current: false })],
      ['/ui-overlays/', OVERLAYS],
      ['/overlays', PIECES],
    ]));
    const out = await episodeEditApi.graphics('ep-1', 'show-1');
    expect(out.find((g) => g.asset_id === 'a-panel').meta).toBe('Episode · stats panel · outdated');
  });

  test('a panel state that cannot be read does not empty the other lists', async () => {
    api.get.mockImplementation(route([
      ['/stats-panel/episode/', () => Promise.reject(new Error('gateway timeout'))],
      ['/ui-overlays/', OVERLAYS],
      ['/overlays', PIECES],
    ]));
    const out = await episodeEditApi.graphics('ep-1', 'show-1');
    expect(out.map((g) => g.asset_id)).toEqual(['a-title', 'a-msg']);
  });

  test('a failed read and "no panel" both offer nothing, and neither invents an entry', async () => {
    // All a catalogue can say either way: there is nothing to place. The
    // producer-facing difference between the two is told by the Stats Panel's
    // own panel, which reads the state itself (StatsPanelState) -- not here.
    const base = [['/ui-overlays/', OVERLAYS], ['/overlays', PIECES]];
    api.get.mockImplementation(route([['/stats-panel/episode/', () => Promise.reject(new Error('down'))], ...base]));
    const failed = await episodeEditApi.graphics('ep-1', 'show-1');
    api.get.mockImplementation(route([['/stats-panel/episode/', STATE({ state: 'missing', current: false, panel: null })], ...base]));
    const absent = await episodeEditApi.graphics('ep-1', 'show-1');
    expect(failed).toEqual(absent);
    expect(failed.some((g) => g.label === 'Stats panel')).toBe(false);
  });

  test('the episode pieces going down leaves the panel and the show images', async () => {
    api.get.mockImplementation(route([
      ['/stats-panel/episode/', STATE()],
      ['/ui-overlays/', OVERLAYS],
      ['/overlays', () => Promise.reject(new Error('boom'))],
    ]));
    const out = await episodeEditApi.graphics('ep-1', 'show-1');
    expect(out.map((g) => g.asset_id)).toEqual(['a-panel', 'a-msg']);
  });

  test('with no show there is no panel read and no show images', async () => {
    api.get.mockImplementation(route([['/overlays', PIECES]]));
    const out = await episodeEditApi.graphics('ep-1', null);
    expect(out.map((g) => g.asset_id)).toEqual(['a-title']);
    for (const call of api.get.mock.calls) expect(call[0]).not.toContain('stats-panel');
  });
});
