/**
 * The kept panel's state (Phase 3 part B; Evoni, 2026-11-30): the five states
 * a producer sees, and the two things this must never do -- regenerate by
 * itself, or report a confirmed absence it did not confirm.
 */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import StatsPanelState from './StatsPanelState';
import { statsPanelApi } from '../../lib/statsPanel';

vi.mock('../../lib/statsPanel', async () => {
  const real = await vi.importActual('../../lib/statsPanel');
  return { ...real, statsPanelApi: { state: vi.fn(), generate: vi.fn() } };
});

const EPISODE = { id: 'ep-1', episode_number: 7 };
const show = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>);
const panel = { asset_id: 'a-panel', url: 'https://cdn/p.png' };

const mount = (props = {}) => show(
  <StatsPanelState showId="show-1" episode={EPISODE} editorPath="/episodes/ep-1/editor" {...props} />,
);

beforeEach(() => { vi.clearAllMocks(); });

describe('the five states', () => {
  test('no panel: it says so, for the size asked about, and offers to make one', async () => {
    statsPanelApi.state.mockResolvedValue({ state: 'missing', current: false, panel: null, reason: 'No stats panel has been made for this episode yet.' });
    mount();
    await screen.findByTestId('spx-state-none');
    expect(screen.getByTestId('spx-state-none').textContent).toMatch(/No YouTube 1080p panel has been made/i);
    expect(screen.getByTestId('spx-state-make').disabled).toBe(false);
    expect(screen.getByTestId('spx-state').getAttribute('data-state')).toBe('missing');
  });

  test('current: it says the panel matches, and offers nothing to make', async () => {
    statsPanelApi.state.mockResolvedValue({ state: 'current', current: true, panel, reason: null });
    mount();
    await screen.findByTestId('spx-state-current');
    expect(screen.getByTestId('spx-state-current').textContent).toMatch(/matches its art and this episode's numbers/i);
    expect(screen.queryByTestId('spx-state-make')).toBeNull();
  });

  test('outdated: it gives the reason, and says plainly that nothing was changed', async () => {
    statsPanelApi.state.mockResolvedValue({
      state: 'outdated', current: false, panel, reason: 'The panel art, an icon or the numbers have changed since this panel was made.',
    });
    mount();
    await screen.findByTestId('spx-state-outdated');
    expect(screen.getByTestId('spx-state-outdated').textContent).toMatch(/out of date/i);
    expect(screen.getByTestId('spx-state-outdated').textContent).toMatch(/an icon or the numbers have changed/i);
    const note = screen.getByTestId('spx-state-outdated-note');
    expect(note.textContent).toMatch(/Nothing has been changed/i);
    expect(note.textContent).toMatch(/does not alter what is already placed in the edit/i);
    expect(screen.getByRole('link', { name: /Video Editor/i }).getAttribute('href')).toBe('/episodes/ep-1/editor');
  });

  test('unavailable: a failed read is NOT reported as "no panel", and offers nothing to make', async () => {
    // D10. The two must never be confused: offering to "make the panel" here
    // would invite replacing a panel we never managed to look at.
    statsPanelApi.state.mockRejectedValue(new Error('gateway timeout'));
    mount();
    await screen.findByTestId('spx-state-unavailable');
    const said = screen.getByTestId('spx-state-unavailable');
    expect(said.textContent).toMatch(/could not be checked/i);
    expect(said.textContent).toMatch(/does not mean the episode has no panel/i);
    expect(said.textContent).toMatch(/Nothing was changed/i);
    expect(screen.queryByTestId('spx-state-none')).toBeNull();
    expect(screen.queryByTestId('spx-state-make')).toBeNull();
    expect(screen.getByTestId('spx-state').getAttribute('data-state')).toBe('unavailable');
  });

  test('an unreadable reply is also "could not check", not "no panel"', async () => {
    statsPanelApi.state.mockResolvedValue({ nothing: 'useful' });
    mount();
    await screen.findByTestId('spx-state-unavailable');
    expect(screen.queryByTestId('spx-state-none')).toBeNull();
  });

  test('an older panel retained in editing work is reported after making a new one', async () => {
    statsPanelApi.state
      .mockResolvedValueOnce({ state: 'outdated', current: false, panel, reason: 'The art changed.' })
      .mockResolvedValue({ state: 'current', current: true, panel: { asset_id: 'a-panel-2', url: 'https://cdn/p2.png' }, reason: null });
    statsPanelApi.generate.mockResolvedValue({
      panel: { asset_id: 'a-panel-2' }, created: true, reused_storage: false,
      retention: ['The previous stats panel is still used in the edit, so it was kept: one placement in an episode still uses it.'],
    });
    mount();
    fireEvent.click(await screen.findByTestId('spx-state-make'));
    await screen.findByTestId('spx-state-retention');
    expect(screen.getByTestId('spx-state-retention').textContent).toMatch(/still used in the edit, so it was kept/i);
  });
});

// Requirement 3 (Evoni, 2026-12-01): "current" is the state a producer reads
// as "this one is done", so it is exactly where an unchecked layout has to be
// said out loud.
describe('positions that have not been checked (#3983)', () => {
  test('current + needs review: it still says current, AND says the positions are unchecked', async () => {
    statsPanelApi.state.mockResolvedValue({ state: 'current', current: true, positions_reviewed: false, panel, reason: null });
    mount();
    const warn = await screen.findByTestId('spx-state-review');
    expect(warn.textContent).toMatch(/number positions on this panel have not been\s+checked/i);
    expect(warn.getAttribute('role')).toBe('status');
    // The freshness answer is unchanged: both facts, side by side.
    expect(screen.getByTestId('spx-state-current')).toBeTruthy();
    // Nothing is blocked -- no generate button appears or disappears over this.
    expect(screen.queryByTestId('spx-state-make')).toBeNull();
  });

  test('current + confirmed: no such warning', async () => {
    statsPanelApi.state.mockResolvedValue({ state: 'current', current: true, positions_reviewed: true, panel, reason: null });
    mount();
    await screen.findByTestId('spx-state-current');
    expect(screen.queryByTestId('spx-state-review')).toBeNull();
  });

  test('outdated + needs review: both are said, neither hides the other', async () => {
    statsPanelApi.state.mockResolvedValue({
      state: 'outdated', current: false, positions_reviewed: false, panel, reason: 'The panel art changed.',
    });
    mount();
    expect(await screen.findByTestId('spx-state-review')).toBeTruthy();
    expect(screen.getByTestId('spx-state-outdated').textContent).toMatch(/out of date/i);
  });

  test('outdated + confirmed: only the outdated warning', async () => {
    statsPanelApi.state.mockResolvedValue({
      state: 'outdated', current: false, positions_reviewed: true, panel, reason: 'The panel art changed.',
    });
    mount();
    await screen.findByTestId('spx-state-outdated');
    expect(screen.queryByTestId('spx-state-review')).toBeNull();
  });

  test('a reply from before this field existed shows no warning', async () => {
    // Absent is not false: an older server must not make every panel look
    // unchecked.
    statsPanelApi.state.mockResolvedValue({ state: 'current', current: true, panel, reason: null });
    mount();
    await screen.findByTestId('spx-state-current');
    expect(screen.queryByTestId('spx-state-review')).toBeNull();
  });
});

describe('what it must never do', () => {
  test('it never generates on its own: only a click does that', async () => {
    statsPanelApi.state.mockResolvedValue({ state: 'outdated', current: false, panel, reason: 'The art changed.' });
    mount();
    await screen.findByTestId('spx-state-outdated');
    // Read, re-read on a size change: still no generation anywhere.
    fireEvent.click(screen.getByTestId('spx-state-size-4k'));
    await waitFor(() => expect(statsPanelApi.state).toHaveBeenCalledTimes(2));
    expect(statsPanelApi.generate).not.toHaveBeenCalled();
  });

  test('an outdated warning changes no placement: it only reads, until clicked', async () => {
    // D9. The component has no way to touch the timeline -- it calls exactly
    // two endpoints, and only one of them writes, only from the button.
    statsPanelApi.state.mockResolvedValue({ state: 'outdated', current: false, panel, reason: 'The art changed.' });
    statsPanelApi.generate.mockResolvedValue({ panel: { asset_id: 'a-panel-2' }, created: true, retention: [] });
    mount();
    await screen.findByTestId('spx-state-outdated');
    expect(statsPanelApi.generate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('spx-state-make'));
    await waitFor(() => expect(statsPanelApi.generate).toHaveBeenCalledTimes(1));
    // Generation is per show/episode/size and takes no timeline argument.
    expect(statsPanelApi.generate).toHaveBeenCalledWith('show-1', 'ep-1', '1080p');
  });

  test('the size asked about is the size generated', async () => {
    statsPanelApi.state.mockResolvedValue({ state: 'missing', current: false, panel: null, reason: 'none yet' });
    statsPanelApi.generate.mockResolvedValue({ panel: { asset_id: 'a' }, created: true, retention: [] });
    mount();
    fireEvent.click(await screen.findByTestId('spx-state-size-4k'));
    fireEvent.click(await screen.findByTestId('spx-state-make'));
    await waitFor(() => expect(statsPanelApi.generate).toHaveBeenCalledWith('show-1', 'ep-1', '4k'));
  });

  test('a conflict while making says nothing was saved, and leaves the state alone', async () => {
    statsPanelApi.state.mockResolvedValue({ state: 'outdated', current: false, panel, reason: 'The art changed.' });
    const err = new Error('The panel art, an icon or the numbers changed while this panel was being drawn.');
    err.response = { status: 409, data: { error: err.message, code: 'SOURCES_CHANGED', retryable: true } };
    statsPanelApi.generate.mockRejectedValue(err);
    mount();
    fireEvent.click(await screen.findByTestId('spx-state-make'));
    const said = await screen.findByTestId('spx-state-error');
    expect(said.textContent).toMatch(/changed while this panel was being drawn/i);
    expect(said.textContent).toMatch(/Nothing was saved/i);
    // Still outdated, still offering to try again.
    expect(screen.getByTestId('spx-state-outdated')).toBeTruthy();
    expect(screen.getByTestId('spx-state-make').disabled).toBe(false);
  });
});

// ── The correction Evoni required (2026-11-30) ──────────────────────────────
//
// A failed read must never pass for a confirmed absence, and the producer
// must be able to look again using the same request.
describe('unverified, and looking again', () => {
  test('loading says checking, and claims nothing about what is there', async () => {
    let settle;
    statsPanelApi.state.mockReturnValue(new Promise((r) => { settle = r; }));
    mount();
    expect(screen.getByTestId('spx-state-checking')).toBeTruthy();
    expect(screen.getByTestId('spx-state').getAttribute('data-state')).toBe('checking');
    // Neither answer is given while we are still asking.
    expect(screen.queryByTestId('spx-state-none')).toBeNull();
    expect(screen.queryByTestId('spx-state-unavailable')).toBeNull();
    settle({ state: 'current', current: true, panel, reason: null });
    await screen.findByTestId('spx-state-current');
  });

  test('loading then failure: unverified, with no offer to make a panel', async () => {
    let reject;
    statsPanelApi.state.mockReturnValue(new Promise((_r, rj) => { reject = rj; }));
    mount();
    expect(screen.getByTestId('spx-state-checking')).toBeTruthy();
    reject(new Error('connection reset'));
    await screen.findByTestId('spx-state-unavailable');
    expect(screen.queryByTestId('spx-state-none')).toBeNull();
    // Making one is deliberately not offered: we do not know what is there.
    expect(screen.queryByTestId('spx-state-make')).toBeNull();
    expect(screen.getByTestId('spx-state-retry')).toBeTruthy();
  });

  test('recovery after a retry: the same read, now succeeding', async () => {
    statsPanelApi.state
      .mockRejectedValueOnce(new Error('connection reset'))
      .mockResolvedValue({ state: 'current', current: true, panel, reason: null });
    mount();
    await screen.findByTestId('spx-state-unavailable');
    fireEvent.click(screen.getByTestId('spx-state-retry'));
    await screen.findByTestId('spx-state-current');
    expect(screen.queryByTestId('spx-state-unavailable')).toBeNull();
    // The same endpoint, twice: no new request path for the retry.
    expect(statsPanelApi.state).toHaveBeenCalledTimes(2);
    expect(statsPanelApi.state).toHaveBeenLastCalledWith('show-1', 'ep-1', '1080p');
    expect(statsPanelApi.generate).not.toHaveBeenCalled();
  });

  test('a retry that fails again stays unverified, and never flips to "no panel"', async () => {
    statsPanelApi.state.mockRejectedValue(new Error('still down'));
    mount();
    await screen.findByTestId('spx-state-unavailable');
    fireEvent.click(screen.getByTestId('spx-state-retry'));
    await waitFor(() => expect(statsPanelApi.state).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('spx-state-unavailable')).toBeTruthy();
    expect(screen.queryByTestId('spx-state-none')).toBeNull();
  });

  test('a confirmed "no panel" is not unverified: it offers to make one', async () => {
    statsPanelApi.state.mockResolvedValue({ state: 'missing', current: false, panel: null, reason: 'none yet' });
    mount();
    await screen.findByTestId('spx-state-none');
    expect(screen.queryByTestId('spx-state-unavailable')).toBeNull();
    expect(screen.queryByTestId('spx-state-retry')).toBeNull();
    expect(screen.getByTestId('spx-state-make')).toBeTruthy();
  });

  test('a retry never writes: it cannot generate, retire or place anything', async () => {
    statsPanelApi.state.mockRejectedValue(new Error('down'));
    mount();
    await screen.findByTestId('spx-state-unavailable');
    fireEvent.click(screen.getByTestId('spx-state-retry'));
    await waitFor(() => expect(statsPanelApi.state).toHaveBeenCalledTimes(2));
    expect(statsPanelApi.generate).not.toHaveBeenCalled();
  });
});
