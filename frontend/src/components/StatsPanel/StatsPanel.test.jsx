/**
 * The stats panel, the audience's overlay (Task 3164): its editor on the
 * show's Overlays, and the episode's preview and downloads.
 */
import React from 'react';
import { vi, describe, beforeEach, test, expect } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../services/api', () => ({ default: { get: vi.fn(), put: vi.fn() } }));

import api from '../../services/api';
import StatsPanelEditor from './StatsPanelEditor';
import EpisodeStatsPanel from './EpisodeStatsPanel';

const ART = { id: 'stats_art', name: 'Stats panel', url: 'https://x/art.png', asset_id: 'asset-1', category: 'production', stats_panel: null };
const COIN = { id: 'coin_icon', name: 'Coin icon', url: 'https://x/coin.png', category: 'production' };
const SPOT = { id: 'c', stat: 'coins', x: 10, y: 20, w: 25, h: 60, icon: 'coin_icon', color: '#ffffff' };

beforeEach(() => {
  vi.mocked(api.get).mockReset();
  vi.mocked(api.put).mockReset();
});

describe('StatsPanelEditor', () => {
  test('add a number, pick its stat and icon, save the boxes on the art', async () => {
    vi.mocked(api.put).mockImplementation((url, body) => Promise.resolve({ data: { data: { asset_id: 'asset-1', spots: body.spots } } }));
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<StatsPanelEditor showId="show-1" overlay={ART} overlays={[ART, COIN]} onSaved={onSaved} onClose={onClose} />);
    expect(screen.queryAllByTestId('stats-panel-row')).toHaveLength(0);
    fireEvent.click(screen.getByTestId('stats-panel-add'));
    fireEvent.click(screen.getByTestId('stats-panel-add'));
    const rows = screen.getAllByTestId('stats-panel-row');
    expect(rows).toHaveLength(2);
    // The art is never offered as its own icon.
    expect(within(rows[0]).getAllByRole('option').map((o) => o.textContent)).toContain('Coin icon');
    expect(within(rows[0]).queryByRole('option', { name: 'Stats panel' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Icon 1'), { target: { value: 'coin_icon' } });
    fireEvent.change(screen.getByLabelText('Stat 2'), { target: { value: 'followers' } });
    fireEvent.click(screen.getByTestId('stats-panel-save'));
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    const [url, body] = vi.mocked(api.put).mock.calls[0];
    expect(url).toBe('/api/v1/ui-overlays/show-1/stats-panel/asset-1');
    expect(body.spots.map((s) => [s.stat, s.icon])).toEqual([['coins', 'coin_icon'], ['followers', null]]);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(ART, body.spots));
    expect(onClose).toHaveBeenCalled();
  });

  test('a box drags in percent of the art', () => {
    render(<StatsPanelEditor showId="show-1" overlay={{ ...ART, stats_panel: { spots: [SPOT] } }} overlays={[ART, COIN]} />);
    const art = screen.getByTestId('stats-panel-preview');
    art.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 100, right: 1000, bottom: 100 });
    const box = screen.getByTestId('stats-panel-spot-c');
    // jsdom's pointer events carry no coordinates, so mouse events stand in.
    const at = (type, x, y) => new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
    act(() => { box.dispatchEvent(at('pointerdown', 100, 50)); });
    act(() => { window.dispatchEvent(at('pointermove', 150, 60)); });
    act(() => { window.dispatchEvent(at('pointerup', 150, 60)); });
    expect(box.style.left).toBe('15%');
    expect(box.style.top).toBe('30%');
  });

  test('"Stop using as stats panel" makes it an ordinary overlay', async () => {
    vi.mocked(api.put).mockResolvedValue({ data: { data: { asset_id: 'asset-1', spots: null } } });
    const onSaved = vi.fn();
    render(<StatsPanelEditor showId="show-1" overlay={{ ...ART, stats_panel: { spots: [SPOT] } }} overlays={[ART, COIN]} onSaved={onSaved} onClose={() => {}} />);
    fireEvent.click(screen.getByTestId('stats-panel-stop'));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/api/v1/ui-overlays/show-1/stats-panel/asset-1', { spots: null }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'stats_art' }), null));
  });
});

describe('EpisodeStatsPanel', () => {
  const EPISODE = { id: 'ep-2', episode_number: 2 };
  const renderPanel = () => render(<MemoryRouter><EpisodeStatsPanel showId="show-1" episode={EPISODE} /></MemoryRouter>);

  test("shows the episode's numbers before → after, each with its icon, and downloads the PNG", async () => {
    vi.mocked(api.get).mockImplementation((url) => {
      if (url === '/api/v1/ui-overlays/show-1/stats-panel/episode/ep-2') {
        return Promise.resolve({ data: { data: { panel: { url: 'https://x/art.png' }, spots: [{ ...SPOT, text: '700 → 600' }] } } });
      }
      if (url === '/api/v1/ui-overlays/show-1') return Promise.resolve({ data: { data: [ART, COIN] } });
      if (url.endsWith('/png?size=4k')) return Promise.resolve({ data: new Blob(['png']), headers: { 'content-disposition': 'attachment; filename="stats-panel-episode-02-4k.png"' } });
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    renderPanel();
    const box = await screen.findByTestId('stats-panel-spot-c');
    expect(box.textContent).toBe('700 → 600');
    await waitFor(() => expect(box.querySelector('img')?.getAttribute('src')).toBe('https://x/coin.png'));
    fireEvent.click(screen.getByTestId('eot-stats-download-4k'));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/v1/ui-overlays/show-1/stats-panel/episode/ep-2/png?size=4k', { responseType: 'blob' }));
    expect(screen.getByTestId('eot-stats-download-1080p').textContent).toContain('1920 × 220');
  });

  test('stress: lower is better, in its trend colour, and the note says which way it went', async () => {
    const STRESS = { id: 's', stat: 'stress', x: 70, y: 20, w: 20, h: 60, icon: null, color: '#7BD389', trend: 'better', text: '6/10 → 4/10' };
    vi.mocked(api.get).mockImplementation((url) => (url.includes('/stats-panel/episode/')
      ? Promise.resolve({ data: { data: { panel: { url: 'https://x/art.png' }, spots: [{ ...SPOT, text: '700 → 600' }, STRESS] } } })
      : Promise.resolve({ data: { data: [] } })));
    renderPanel();
    const box = await screen.findByTestId('stats-panel-spot-s');
    expect(box.textContent).toBe('6/10 → 4/10');
    expect(box.style.color).toBe('rgb(123, 211, 137)');
    expect(screen.getByTestId('eot-stats-stress-note').textContent).toBe('Stress: lower is better. It fell this episode (green).');
  });

  test('without a panel it says where to set one up', async () => {
    vi.mocked(api.get).mockImplementation((url) => (url.includes('/stats-panel/')
      ? Promise.reject(Object.assign(new Error('no'), { response: { data: { code: 'NO_PANEL', error: 'Set up the stats panel first' } } }))
      : Promise.resolve({ data: { data: [] } })));
    renderPanel();
    // Plan B2: setup is a section on the show's Overlays page, not a card
    // action, so the empty state points there by name.
    const none = await screen.findByTestId('eot-stats-none');
    expect(none.textContent).toMatch(/Stats panel/);
    expect(none.textContent).toMatch(/choose the\s+artwork/);
    expect(none.textContent).not.toMatch(/Use as stats panel/);
    expect(screen.queryByTestId('eot-stats-download-1080p')).toBeNull();
  });
  // #3983: the art can be regenerated or re-uploaded under the boxes. The
  // boxes are kept, but they are percentages of the master, so new art of
  // any size can put a number over the wrong part of the picture. The
  // episode says so rather than presenting the layout as checked.
  test('after the art is replaced it says the box positions have not been checked', async () => {
    vi.mocked(api.get).mockImplementation((url) => (url.includes('/stats-panel/episode/')
      ? Promise.resolve({ data: { data: { panel: { url: 'https://x/new.png', needs_position_review: true }, spots: [{ ...SPOT, text: '700 \u2192 600' }] } } })
      : Promise.resolve({ data: { data: [] } })));
    renderPanel();
    const note = await screen.findByTestId('eot-stats-review');
    expect(note.textContent).toMatch(/replaced after these number boxes were placed/);
    expect(note.getAttribute('role')).toBe('status');
    // It points at the one page where the boxes can be confirmed.
    expect(within(note).getByRole('link', { name: 'Overlays' }).getAttribute('href'))
      .toBe('/shows/show-1/world?tab=production-overlays');
    // The panel is still shown and still downloadable: this is a caution, not a block.
    expect(screen.getByTestId('stats-panel-spot-c')).toBeTruthy();
    expect(screen.getByTestId('eot-stats-download-1080p')).toBeTruthy();
  });

  // ── #3992 part C: more than one picture marked as the stats panel ──────
  test('a conflict says how many, which one is used, and where to settle it', async () => {
    vi.mocked(api.get).mockImplementation((url) => (url.includes('/stats-panel/episode/')
      ? Promise.resolve({ data: { data: {
        panel: { url: 'https://x/art.png', name: 'UI Overlay: Stats Art' },
        spots: [{ ...SPOT, text: '700 \u2192 600' }],
        designation_count: 2,
        designation_conflict: true,
        effective_master_asset_id: 'asset-1',
      } } })
      : Promise.resolve({ data: { data: [] } })));
    renderPanel();
    const note = await screen.findByTestId('eot-stats-conflict');
    expect(note.getAttribute('role')).toBe('status');
    expect(note.textContent).toMatch(/2 pictures marked as\s+the stats panel/);
    // Which artwork this episode actually used.
    expect(note.textContent).toMatch(/UI Overlay: Stats Art/);
    // Where to settle it, by the control's real name.
    expect(note.textContent).toMatch(/No longer the stats panel/);
    expect(within(note).getByRole('link', { name: 'Overlays' }).getAttribute('href'))
      .toBe('/shows/show-1/world?tab=production-overlays');
    // The configuration is kept, and nothing asks the producer to redo work.
    expect(note.textContent).toMatch(/number boxes are kept/);
    // A caution, not a block: the panel is still drawn and downloadable.
    expect(screen.getByTestId('stats-panel-spot-c')).toBeTruthy();
    expect(screen.getByTestId('eot-stats-download-1080p')).toBeTruthy();
  });

  test('no conflict, no warning — and the review note is a separate thing', async () => {
    vi.mocked(api.get).mockImplementation((url) => (url.includes('/stats-panel/episode/')
      ? Promise.resolve({ data: { data: {
        panel: { url: 'https://x/art.png', name: 'UI Overlay: Stats Art', needs_position_review: false },
        spots: [{ ...SPOT, text: '700 \u2192 600' }],
        designation_count: 1,
        designation_conflict: false,
        effective_master_asset_id: 'asset-1',
      } } })
      : Promise.resolve({ data: { data: [] } })));
    renderPanel();
    await screen.findByTestId('stats-panel-spot-c');
    expect(screen.queryByTestId('eot-stats-conflict')).toBeNull();
    expect(screen.queryByTestId('eot-stats-review')).toBeNull();
  });

  test('a reply without the conflict fields shows no warning', async () => {
    // Every existing caller and any older response: absent must read as "no
    // conflict", never as one.
    vi.mocked(api.get).mockImplementation((url) => (url.includes('/stats-panel/episode/')
      ? Promise.resolve({ data: { data: { panel: { url: 'https://x/art.png' }, spots: [{ ...SPOT, text: '700 \u2192 600' }] } } })
      : Promise.resolve({ data: { data: [] } })));
    renderPanel();
    await screen.findByTestId('stats-panel-spot-c');
    expect(screen.queryByTestId('eot-stats-conflict')).toBeNull();
  });

  test('a panel whose boxes have been confirmed shows no such notice', async () => {
    vi.mocked(api.get).mockImplementation((url) => (url.includes('/stats-panel/episode/')
      ? Promise.resolve({ data: { data: { panel: { url: 'https://x/art.png', needs_position_review: false }, spots: [{ ...SPOT, text: '700 \u2192 600' }] } } })
      : Promise.resolve({ data: { data: [] } })));
    renderPanel();
    await screen.findByTestId('stats-panel-spot-c');
    expect(screen.queryByTestId('eot-stats-review')).toBeNull();
  });
});
