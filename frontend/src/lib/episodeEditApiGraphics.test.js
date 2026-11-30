/**
 * episodeEditApi.graphics (Phase 3 part A): the three lists that own the
 * episode's pictures, composed into the one catalogue.
 *
 * The point of these is the failure behaviour. Each read falls back on its
 * own so one list going down does not empty the others, and the stats
 * panel's failure is REPORTED rather than swallowed: it returns
 * { items, unverified }, where `unverified` names the lists that could not
 * be checked. A successful "no panel" leaves `unverified` empty; a failed
 * read never does. Either way no entry is offered, so nothing unverified is
 * placeable (Evoni, 2026-11-30).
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
  const BASE = [['/ui-overlays/', OVERLAYS], ['/overlays', PIECES]];

  test('it reads all three lists and offers each picture once, nothing unverified', async () => {
    api.get.mockImplementation(route([['/stats-panel/episode/', STATE()], ...BASE]));
    const out = await episodeEditApi.graphics('ep-1', 'show-1');
    expect(out.items.map((g) => g.asset_id)).toEqual(['a-title', 'a-panel', 'a-msg']);
    expect(out.unverified).toEqual([]);
    // The stats panel is asked for by episode, on its own endpoint.
    expect(api.get).toHaveBeenCalledWith('/api/v1/ui-overlays/show-1/stats-panel/episode/ep-1/state');
  });

  test('an outdated panel is offered and says so, and is not unverified', async () => {
    api.get.mockImplementation(route([['/stats-panel/episode/', STATE({ state: 'outdated', current: false })], ...BASE]));
    const out = await episodeEditApi.graphics('ep-1', 'show-1');
    expect(out.items.find((g) => g.asset_id === 'a-panel').meta).toBe('Episode · stats panel · outdated');
    expect(out.unverified).toEqual([]);
  });

  test('a panel state that cannot be read does not empty the other lists', async () => {
    api.get.mockImplementation(route([['/stats-panel/episode/', () => Promise.reject(new Error('gateway timeout'))], ...BASE]));
    const out = await episodeEditApi.graphics('ep-1', 'show-1');
    expect(out.items.map((g) => g.asset_id)).toEqual(['a-title', 'a-msg']);
  });

  // The correction Evoni required: a successful "no panel" and a failed read
  // offer the same nothing, but they are NOT the same fact. One is confirmed
  // empty; the other is unverified and says so.
  test('a successful "no panel" is confirmed empty: nothing unverified', async () => {
    api.get.mockImplementation(route([['/stats-panel/episode/', STATE({ state: 'missing', current: false, panel: null })], ...BASE]));
    const out = await episodeEditApi.graphics('ep-1', 'show-1');
    expect(out.items.some((g) => g.label === 'Stats panel')).toBe(false);
    expect(out.unverified).toEqual([]);
  });

  test('a failed state read is reported as unverified, and still offers no entry', async () => {
    api.get.mockImplementation(route([['/stats-panel/episode/', () => Promise.reject(new Error('down'))], ...BASE]));
    const out = await episodeEditApi.graphics('ep-1', 'show-1');
    expect(out.unverified).toEqual(['the stats panel']);
    // Nothing invented, and nothing unverified made placeable.
    expect(out.items.some((g) => g.label === 'Stats panel')).toBe(false);
  });

  test('the two are distinguishable at the seam, which is the whole point', async () => {
    api.get.mockImplementation(route([['/stats-panel/episode/', () => Promise.reject(new Error('down'))], ...BASE]));
    const failed = await episodeEditApi.graphics('ep-1', 'show-1');
    api.get.mockImplementation(route([['/stats-panel/episode/', STATE({ state: 'missing', current: false, panel: null })], ...BASE]));
    const absent = await episodeEditApi.graphics('ep-1', 'show-1');
    expect(failed.items).toEqual(absent.items);   // same nothing to place
    expect(failed.unverified).not.toEqual(absent.unverified); // different fact
  });

  test('a reply that cannot be read is treated as no panel, not as unverified', async () => {
    // The request SUCCEEDED; the body simply carries no panel. That is a
    // confirmed answer from the server, not a failure to reach it.
    api.get.mockImplementation(route([['/stats-panel/episode/', { data: { data: null } }], ...BASE]));
    const out = await episodeEditApi.graphics('ep-1', 'show-1');
    expect(out.unverified).toEqual([]);
    expect(out.items.some((g) => g.label === 'Stats panel')).toBe(false);
  });

  test('the episode pieces going down leaves the panel and the show images', async () => {
    api.get.mockImplementation(route([
      ['/stats-panel/episode/', STATE()],
      ['/ui-overlays/', OVERLAYS],
      ['/overlays', () => Promise.reject(new Error('boom'))],
    ]));
    const out = await episodeEditApi.graphics('ep-1', 'show-1');
    expect(out.items.map((g) => g.asset_id)).toEqual(['a-panel', 'a-msg']);
  });

  test('with no show there is no panel read, no show images, and nothing unverified', async () => {
    api.get.mockImplementation(route([['/overlays', PIECES]]));
    const out = await episodeEditApi.graphics('ep-1', null);
    expect(out.items.map((g) => g.asset_id)).toEqual(['a-title']);
    expect(out.unverified).toEqual([]);
    for (const call of api.get.mock.calls) expect(call[0]).not.toContain('stats-panel');
  });

  test('recovery after a retry: the same read, now succeeding, clears unverified', async () => {
    api.get.mockImplementation(route([['/stats-panel/episode/', () => Promise.reject(new Error('down'))], ...BASE]));
    const first = await episodeEditApi.graphics('ep-1', 'show-1');
    expect(first.unverified).toEqual(['the stats panel']);
    api.get.mockImplementation(route([['/stats-panel/episode/', STATE()], ...BASE]));
    const again = await episodeEditApi.graphics('ep-1', 'show-1');
    expect(again.unverified).toEqual([]);
    expect(again.items.map((g) => g.asset_id)).toEqual(['a-title', 'a-panel', 'a-msg']);
  });
});
