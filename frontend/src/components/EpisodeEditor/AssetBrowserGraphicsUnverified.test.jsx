/**
 * The Graphics tab when a list could not be checked (Evoni, 2026-11-30):
 * a failed read must read as unverified, never as a confirmed empty list.
 *
 * The browser's existing loading / error / empty slots carry it; there is no
 * new readiness engine and no second catalogue. What is proved here:
 *
 *   - loading says loading, and claims nothing about what is there;
 *   - a successful empty list keeps the confirmed-empty wording;
 *   - a failed list replaces that wording with "could not be checked, so this
 *     list may be incomplete", and offers the same read again;
 *   - nothing unverified becomes placeable;
 *   - a retry that succeeds clears it.
 */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AssetBrowser from './AssetBrowser';

const NO_LIST = { loading: false, error: null, data: [] };
const show = (graphics) => render(
  <MemoryRouter>
    <AssetBrowser
      episodeId="ep-1"
      rawClips={NO_LIST}
      sceneSets={NO_LIST}
      takes={{ ...NO_LIST, available: true, takes: [], held: [] }}
      sources={{ ...NO_LIST, data: { plan: [], images: [], summary: {} } }}
      graphics={graphics}
      editable
      onPlace={vi.fn()}
    />
  </MemoryRouter>,
);
const openGraphics = () => fireEvent.click(screen.getByRole('tab', { name: 'Graphics' }));
const PANEL = { asset_id: 'a-panel', url: 'https://cdn/p.png', label: 'Stats panel', meta: 'Episode · stats panel' };

beforeEach(() => { vi.clearAllMocks(); });

describe('the Graphics tab and an unchecked list', () => {
  test('loading: it says so and claims nothing about what is there', () => {
    show({ loading: true, error: null, data: [], unverified: [] });
    openGraphics();
    expect(screen.getByText(/Reading the episode's graphics/i)).toBeTruthy();
    expect(screen.queryByText(/No approved graphics yet/i)).toBeNull();
    expect(screen.queryByTestId('tle-graphics-unverified')).toBeNull();
  });

  test('loading then success, with a panel: it is offered and nothing is unverified', () => {
    show({ loading: false, error: null, data: [PANEL], unverified: [] });
    openGraphics();
    expect(screen.queryByTestId('tle-graphics-unverified')).toBeNull();
    expect(screen.queryByText(/No approved graphics yet/i)).toBeNull();
    expect(screen.getByRole('button', { name: /Place Stats panel at the playhead/i })).toBeTruthy();
  });

  test('a successful empty list keeps the confirmed-empty wording', () => {
    show({ loading: false, error: null, data: [], unverified: [] });
    openGraphics();
    expect(screen.getByText(/No approved graphics yet/i)).toBeTruthy();
    expect(screen.queryByTestId('tle-graphics-unverified')).toBeNull();
  });

  test('loading then failure: unverified, and the confirmed-empty wording is withheld', () => {
    show({ loading: false, error: null, data: [], unverified: ['the stats panel'], onRetry: vi.fn() });
    openGraphics();
    const said = screen.getByTestId('tle-graphics-unverified');
    expect(said.textContent).toMatch(/the stats panel could not be checked/i);
    expect(said.textContent).toMatch(/may be incomplete/i);
    expect(said.textContent).toMatch(/Nothing was changed/i);
    // The empty list is NOT presented as a confirmed absence.
    expect(screen.queryByText(/No approved graphics yet/i)).toBeNull();
  });

  test('nothing unverified is placeable: no tile is invented for it', () => {
    show({ loading: false, error: null, data: [], unverified: ['the stats panel'], onRetry: vi.fn() });
    openGraphics();
    expect(screen.queryByRole('button', { name: /Place Stats panel/i })).toBeNull();
    expect(screen.queryByText('Stats panel')).toBeNull();
  });

  test('a failure alongside the other lists: they are still offered', () => {
    const title = { asset_id: 'a-title', url: 'https://cdn/t.png', label: 'Title overlay', meta: 'Episode' };
    show({ loading: false, error: null, data: [title], unverified: ['the stats panel'], onRetry: vi.fn() });
    openGraphics();
    expect(screen.getByTestId('tle-graphics-unverified')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Place Title overlay at the playhead/i })).toBeTruthy();
  });

  test('retry uses the existing read, and a success clears the notice', () => {
    const onRetry = vi.fn();
    const { unmount } = show({ loading: false, error: null, data: [], unverified: ['the stats panel'], onRetry });
    openGraphics();
    fireEvent.click(screen.getByTestId('tle-graphics-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    unmount();
    // The same read, now succeeding: the notice is gone and the panel is there.
    show({ loading: false, error: null, data: [PANEL], unverified: [] });
    openGraphics();
    expect(screen.queryByTestId('tle-graphics-unverified')).toBeNull();
    expect(screen.getByRole('button', { name: /Place Stats panel at the playhead/i })).toBeTruthy();
  });

  test('with no retry to offer, the notice still stands on its own', () => {
    show({ loading: false, error: null, data: [], unverified: ['the stats panel'] });
    openGraphics();
    expect(screen.getByTestId('tle-graphics-unverified')).toBeTruthy();
    expect(screen.queryByTestId('tle-graphics-retry')).toBeNull();
  });

  test('a whole-catalogue error is still its own message, not the unverified one', () => {
    show({ loading: false, error: 'the server went away', data: [], unverified: [] });
    openGraphics();
    expect(screen.getByText(/The graphics could not be read: the server went away/i)).toBeTruthy();
    expect(screen.queryByText(/No approved graphics yet/i)).toBeNull();
  });
});
