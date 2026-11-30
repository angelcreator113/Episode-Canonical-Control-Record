/**
 * Assets → Overlays and the stats panel (Task 3164): an overlay with a
 * picture can be the panel's art; its card opens the panel editor, and a
 * saved panel is marked on its card. The Sizes help gives the panel's size.
 */
import { vi, beforeEach, test, expect } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

import api from '../services/api';
import ProductionOverlaysTab from './ProductionOverlaysTab';

const OVERLAYS = [
  { id: 'stats_art', name: 'Stats Art', category: 'production', generated: true, url: 'https://x/art.png', asset_id: 'a-art', stats_panel: null },
  { id: 'coin_icon', name: 'Coin icon', category: 'production', generated: true, url: 'https://x/coin.png', asset_id: 'a-coin', stats_panel: null },
  { id: 'lower_third', name: 'Lower Third', category: 'production', generated: false, url: null, asset_id: null },
];

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === '/api/v1/ui-overlays/show-1') return { data: { success: true, data: OVERLAYS } };
    return { data: { success: true, data: {} } };
  });
  vi.mocked(api.put).mockImplementation(async (url, body) => ({ data: { success: true, data: { asset_id: 'a-art', spots: body.spots } } }));
});

test('"Use as stats panel" opens the editor; a saved panel is marked on its card', async () => {
  render(<ProductionOverlaysTab showId="show-1" />);
  const button = await screen.findByTestId('sol-panel-stats_art');
  expect(button.textContent).toContain('Use as stats panel');
  expect(screen.queryByTestId('sol-panel-lower_third')).toBeNull();   // no picture, no panel
  fireEvent.click(button);
  expect(screen.getByTestId('stats-panel-editor')).toBeTruthy();
  fireEvent.click(screen.getByTestId('stats-panel-add'));
  fireEvent.click(screen.getByTestId('stats-panel-save'));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith('/api/v1/ui-overlays/show-1/stats-panel/a-art', { spots: [expect.objectContaining({ stat: 'coins' })] }));
  await waitFor(() => expect(screen.queryByTestId('stats-panel-editor')).toBeNull());
  expect(screen.getByTestId('sol-panel-stats_art').textContent).toContain('Stats panel');
  expect(screen.getByTestId('sol-panel-stats_art').className).toContain('is-panel');
});

test('the Sizes help gives the stats panel master', async () => {
  render(<ProductionOverlaysTab showId="show-1" />);
  fireEvent.click(await screen.findByTestId('sol-sizes-toggle'));
  expect(screen.getByTestId('sol-sizes').textContent).toMatch(/Stats panel: 1920 × 220 px, transparent, the 1600 × 180 design centred/);
});

// ── 11 · the action is absent for unrelated artwork (Evoni, 2026-11-30) ─────
//
// The reported problem: with the show's Stats Panel already set up, "Use as
// stats panel" still appeared on the Start button, the Login screen, the
// cursors, the Show Main Title and the Exit button. A show has one master,
// so once it is set the action belongs to that card alone; elsewhere it was
// only ever a way to take the designation by mis-click. The server enforces
// the same rule (PANEL_ALREADY_SET), so this is not the only guard.
const SHOW_WITH_MASTER = [
  { id: 'stats_art', name: 'Stats panel', category: 'production', generated: true, url: 'https://x/art.png', asset_id: 'a-art', stats_panel: { spots: [{ id: 's1', stat: 'coins', x: 10, y: 20, w: 20, h: 50 }] } },
  { id: 'start_button', name: 'Start button', category: 'production', generated: true, url: 'https://x/start.png', asset_id: 'a-start', stats_panel: null },
  { id: 'show_main_title', name: 'Show Main Title', category: 'production', generated: true, url: 'https://x/title.png', asset_id: 'a-title', stats_panel: null },
  { id: 'login_screen', name: 'Login screen', category: 'production', generated: true, url: 'https://x/login.png', asset_id: 'a-login', stats_panel: null },
  { id: 'mouse_cursor', name: 'Mouse Cursor', category: 'production', generated: true, url: 'https://x/cur.png', asset_id: 'a-cur', stats_panel: null },
  { id: 'grabbing_hand', name: 'Grabbing Hand cursor', category: 'production', generated: true, url: 'https://x/grab.png', asset_id: 'a-grab', stats_panel: null },
  { id: 'exit_button', name: 'Exit button', category: 'production', generated: true, url: 'https://x/exit.png', asset_id: 'a-exit', stats_panel: null },
];

const withMaster = () => {
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === '/api/v1/ui-overlays/show-1') return { data: { success: true, data: SHOW_WITH_MASTER } };
    return { data: { success: true, data: {} } };
  });
};

test('with the panel art set, the action is absent from every unrelated overlay', async () => {
  withMaster();
  render(<ProductionOverlaysTab showId="show-1" />);
  // It stays on the card that holds the designation, and reads as held.
  const held = await screen.findByTestId('sol-panel-stats_art');
  expect(held.textContent).toContain('Stats panel');
  expect(held.textContent).not.toContain('Use as stats panel');
  // And is gone from each of the overlays Evoni named.
  for (const key of ['start_button', 'show_main_title', 'login_screen', 'mouse_cursor', 'grabbing_hand', 'exit_button']) {
    expect(screen.queryByTestId(`sol-panel-${key}`)).toBeNull();
  }
  // Those cards are still there with their other actions: nothing else hidden.
  expect(screen.getByTestId('sol-upload-start_button')).toBeTruthy();
});

test('legitimate configuration still works: the holder opens its editor and saves', async () => {
  withMaster();
  render(<ProductionOverlaysTab showId="show-1" />);
  fireEvent.click(await screen.findByTestId('sol-panel-stats_art'));
  expect(screen.getByTestId('stats-panel-editor')).toBeTruthy();
  fireEvent.click(screen.getByTestId('stats-panel-add'));
  fireEvent.click(screen.getByTestId('stats-panel-save'));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith('/api/v1/ui-overlays/show-1/stats-panel/a-art', expect.objectContaining({ spots: expect.any(Array) })));
});

test('with NO master set, the action is still offered so a show can be configured', async () => {
  // The existing fixture: nothing holds it, so every card with a picture may.
  render(<ProductionOverlaysTab showId="show-1" />);
  expect(await screen.findByTestId('sol-panel-stats_art')).toBeTruthy();
  expect(screen.getByTestId('sol-panel-coin_icon')).toBeTruthy();
  // Still never on artwork with no picture.
  expect(screen.queryByTestId('sol-panel-lower_third')).toBeNull();
});
