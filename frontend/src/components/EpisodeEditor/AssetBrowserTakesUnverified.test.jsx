/**
 * The Assets tab when the approved takes could not be read (Evoni,
 * "AssetBrowser Fix and E1 Preparation", 2026-12-08; proposal §2).
 *
 * Assets is the tab the Editor opens on. Its chip row derives Audio (n) from
 * takeList, which is empty whether the read returned nothing or failed, so on
 * a failed read the default view printed "Audio (0)" and "No media here yet" --
 * asserting twice, in its own voice, an absence it had not verified. The Audio
 * tab already said so; this tab did not.
 *
 * The same rule as the Graphics tab (Evoni, 2026-11-30): a failed read reads as
 * unverified, never as a confirmed empty list. What is proved here:
 *
 *   - a failed takes read says so, as an alert, in the Assets tab;
 *   - the confirmed-empty wording WITHDRAWS while that read is unverified;
 *   - a successful empty read keeps that wording, unchanged from before;
 *   - a successful read still renders the approved take, its meta and its
 *     placement control;
 *   - nothing unverified becomes placeable;
 *   - the wording does not depend on being ADMIN.
 *
 * The two mutation checks of proposal §4 are run against THIS file and the real
 * component, not asserted inside it: with `!takes.error` removed from the
 * confirmed-empty condition, scenarios 2 and 6 must fail; with the error line
 * removed, scenarios 1 and 6 must fail. A copy of a condition asserted beside itself
 * would pass whatever the component does, so it is not written here. The run
 * and its raw output are recorded in the amendment draft.
 */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AssetBrowser from './AssetBrowser';

const NO_LIST = { loading: false, error: null, data: [] };
const TAKE = { approval_id: 'ap-1', beat_number: 1, line_index: 0, in_ms: 0, out_ms: 1800, audio_url: 'https://cdn/t.mp3' };

const OK_EMPTY = { loading: false, error: null, data: { available: true, takes: [], held: [] } };
const OK_ONE = { loading: false, error: null, data: { available: true, takes: [TAKE], held: [] } };
const FAILED = { loading: false, error: 'the server went away', data: null };

const show = (takes, { editable = true } = {}) => render(
  <MemoryRouter>
    <AssetBrowser
      episodeId="ep-1"
      rawClips={NO_LIST}
      sceneSets={NO_LIST}
      takes={takes}
      sources={{ ...NO_LIST, data: { plan: [], images: [], summary: {} } }}
      editable={editable}
      onPlace={vi.fn()}
    />
  </MemoryRouter>,
);

const EMPTY_WORDING = /No media here yet/i;

beforeEach(() => { vi.clearAllMocks(); });

describe('the Assets tab and an unchecked takes read', () => {
  test('1. a failed read says so, as an alert, on the tab the Editor opens on', () => {
    show(FAILED);
    const said = screen.getByTestId('tle-takes-unverified');
    expect(said.getAttribute('role')).toBe('alert');
    expect(said.textContent).toMatch(/approved takes could not be checked/i);
    expect(said.textContent).toMatch(/may be incomplete/i);
    // the count it contradicts is named, so the chip is not left to speak alone
    expect(said.textContent).toMatch(/Audio \(0\)/);
    expect(said.textContent).toMatch(/the server went away/);
  });

  test('2. the confirmed-empty wording withdraws while the read is unverified', () => {
    show(FAILED);
    expect(screen.queryByText(EMPTY_WORDING)).toBeNull();
  });

  test('3. a successful empty read keeps the confirmed-empty wording, unchanged', () => {
    show(OK_EMPTY);
    expect(screen.getByText(EMPTY_WORDING)).toBeTruthy();
    expect(screen.queryByTestId('tle-takes-unverified')).toBeNull();
  });

  test('4. a successful read renders the take, its meta and its placement control', () => {
    show(OK_ONE);
    expect(screen.queryByTestId('tle-takes-unverified')).toBeNull();
    expect(screen.queryByText(EMPTY_WORDING)).toBeNull();
    expect(screen.getByText('Beat 1 · line 1')).toBeTruthy();
    expect(screen.getByText('Approved take')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Place Beat 1 · line 1 at the playhead/i })).toBeTruthy();
    // the chip row counts it
    expect(screen.getByRole('button', { name: /^Audio \(1\)$/ })).toBeTruthy();
  });

  test('5. nothing unverified is placeable: no tile is invented for an unread take', () => {
    show(FAILED);
    expect(screen.queryByText('Beat 1 · line 1')).toBeNull();
    expect(screen.queryByText('Approved take')).toBeNull();
    expect(screen.queryByRole('button', { name: /Place Beat 1 · line 1/i })).toBeNull();
  });

  test('6. the wording does not depend on ADMIN: not editable says the same', () => {
    show(FAILED, { editable: false });
    expect(screen.getByTestId('tle-takes-unverified')).toBeTruthy();
    expect(screen.queryByText(EMPTY_WORDING)).toBeNull();
    show(OK_EMPTY, { editable: false });
    expect(screen.getByText(EMPTY_WORDING)).toBeTruthy();
    show(OK_ONE, { editable: false });
    expect(screen.getByText('Beat 1 · line 1')).toBeTruthy();
    // read-only: the tile is there, the placement control is not
    expect(screen.queryByRole('button', { name: /Place Beat 1 · line 1/i })).toBeNull();
  });
});
