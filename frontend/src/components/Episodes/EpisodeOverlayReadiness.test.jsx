/**
 * E3: the Episode Overlays readiness board.
 *
 * The join's own rules are pinned in lib/overlayReadiness.test.js. This file
 * is about the board: that it reads the three dimensions from the real
 * endpoints, shows detail only where it is relevant, keeps broken placements
 * independent of the cues, and writes nothing.
 */
import React from 'react';
import { vi, describe, beforeEach, test, expect } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
import api from '../../services/api';
import EpisodeOverlayReadiness from './EpisodeOverlayReadiness';

const SHOW = 'show-1';
const EP = 'ep-1';

const screenRow = (id, over = {}) => ({
  id, name: id, category: 'screen', generated: true, url: `https://img/${id}.png`, asset_id: `asset-${id}`, ...over,
});

const beat = (n, ...lines) => `## BEAT: ${n}\n${lines.join('\n')}`;

/**
 * A response that arrives on a later tick, as a real one does. The board's
 * first CI run failed because these resolved inside the first paint, so the
 * tests never saw the sequence a producer sees. Keeping them deferred is the
 * regression guard: a board that answers before it has read anything fails
 * here (Evoni, 2026-11-29).
 */
const later = (value) => new Promise((resolve) => setTimeout(() => resolve(value), 0));

/** Every endpoint the board reads; anything unnamed answers empty. */
function wire({ screens = [], pieces = [], sources = {} } = {}) {
  api.get.mockImplementation((url) => {
    if (url.startsWith(`/api/v1/ui-overlays/${SHOW}?episode_id=`)) return later({ data: { success: true, data: screens } });
    if (url === `/api/v1/ui-overlays/${SHOW}/frame`) return later({ data: { frame_url: null } });
    if (url === `/api/v1/episodes/${EP}/overlays`) return later({ data: { success: true, data: { pieces, wardrobe: [] } } });
    if (url === `/api/v1/episodes/${EP}/edit/sources`) return later({ data: { success: true, data: { images: [], images_unresolved: [], can_place: { overlay: true, phone_screen: false, gameplay_action: false }, ...sources } } });
    return later({ data: { success: true, data: [] } });
  });
}

const board = (episode) => render(
  <MemoryRouter><EpisodeOverlayReadiness episode={episode} showId={SHOW} /></MemoryRouter>,
);

beforeEach(() => { vi.clearAllMocks(); });

describe('it never answers before it has read (the CI failure of 2026-11-29)', () => {
  test('while the context is unread it says so, and claims no readiness at all', async () => {
    wire({ screens: [screenRow('home', { is_home: true })] });
    board({ id: EP, script_content: beat(2, '[UI:OPEN home]'), script_locked_beats: [2] });

    // First paint: the script is in hand but nothing has been resolved against.
    // It used to render the cue here and call it Missing, then take it back.
    expect(screen.getByTestId('eor-loading')).toBeTruthy();
    expect(screen.queryByTestId('eor-row-2-0')).toBeNull();

    // Then the real answer, once.
    const row = await screen.findByTestId('eor-row-2-0');
    expect(within(row).getByTestId('eor-readiness-2-0').textContent).toBe('Ready');
    expect(screen.queryByTestId('eor-loading')).toBeNull();
  });

  test('no cue is ever shown as Missing while the screens are still loading', async () => {
    wire({ screens: [screenRow('closet', { is_home: true })] });
    board({ id: EP, script_content: beat(8, '[UI:OPEN closet]'), script_locked_beats: [8] });

    // Watch every render until it settles: "Missing" must never appear.
    const seen = [];
    await waitFor(() => {
      const chip = screen.queryByTestId('eor-readiness-8-0');
      if (chip) seen.push(chip.textContent);
      expect(chip?.textContent).toBe('Ready');
    });
    expect(seen).not.toContain('Missing');
  });

  test('placement is never claimed before the editor has answered', async () => {
    const pieces = [{ key: 'title_overlay', label: 'Title overlay', status: 'approved', asset_id: 'a-1', image_url: 'u' }];
    wire({ pieces, sources: { images: [{ id: 'a-1' }] } });
    board({ id: EP, script_content: beat(3, '[UI:DISPLAY title_overlay]'), script_locked_beats: [3] });

    const seen = [];
    await waitFor(() => {
      const chip = screen.queryByTestId('eor-usage-3-0');
      if (chip) seen.push(chip.textContent);
      expect(chip?.textContent).toBe('Used in Editor');
    });
    // It may say it does not know; it may not say "Not placed" and be wrong.
    expect(seen).not.toContain('Not placed');
  });
});

describe('asset ids line up from the cue to the editor', () => {
  test("a screen's own asset_id is what the editor reports as placed", async () => {
    // phoneOverlays gives each screen row an asset_id (its image); /edit/sources
    // reports placements by that same asset id. This pins the round trip.
    const home = screenRow('home', { is_home: true, asset_id: 'asset-home-image' });
    wire({ screens: [home], sources: { images: [{ id: 'asset-home-image' }] } });
    board({ id: EP, script_content: beat(2, '[UI:OPEN home]'), script_locked_beats: [2] });

    await waitFor(() => expect(screen.getByTestId('eor-usage-2-0').textContent).toBe('Used in Editor'));
  });

  test('a different asset id in the editor is not mistaken for this one', async () => {
    const home = screenRow('home', { is_home: true, asset_id: 'asset-home-image' });
    wire({ screens: [home], sources: { images: [{ id: 'some-other-asset' }] } });
    board({ id: EP, script_content: beat(2, '[UI:OPEN home]'), script_locked_beats: [2] });

    await waitFor(() => expect(screen.getByTestId('eor-usage-2-0').textContent).toBe('Not placed'));
  });
});

describe('the readiness board', () => {
  test('no cues: it says so and names the syntax, without inventing rows', async () => {
    wire();
    board({ id: EP, script_content: beat(8, 'LALA: hello') });
    expect(await screen.findByTestId('eor-none')).toBeTruthy();
    expect(screen.queryByTestId('eor-totals')).toBeNull();
  });

  test('a ready screen cue shows three chips, and Not yet available for an unbuilt kind', async () => {
    wire({ screens: [screenRow('home', { is_home: true })] });
    board({ id: EP, script_content: beat(2, '[UI:OPEN home]'), script_locked_beats: [2] });

    const row = await screen.findByTestId('eor-row-2-0');
    await waitFor(() => expect(within(row).getByTestId('eor-readiness-2-0').textContent).toBe('Ready'));
    expect(within(row).getByTestId('eor-usage-2-0').textContent).toBe('Not placed');
    expect(within(row).getByTestId('eor-capability-2-0').textContent).toBe('Not yet available');
    // Ready rows carry no explanation: detail only where it is relevant.
    expect(within(row).queryByTestId('eor-why-2-0')).toBeNull();
  });

  test('a loose match is Needs review, names what it matched, and points at the Script tab', async () => {
    wire({ pieces: [{ key: 'invitation', label: 'Invitation', status: 'approved', asset_id: 'a-1', image_url: 'u' }] });
    board({ id: EP, script_content: beat(5, '[UI:DISPLAY InviteLetterOverlay]'), script_locked_beats: [5] });

    const row = await screen.findByTestId('eor-row-5-0');
    expect(within(row).getByTestId('eor-readiness-5-0').textContent).toBe('Needs review');
    const why = within(row).getByTestId('eor-why-5-0');
    expect(why.textContent).toMatch(/matched loosely to "Invitation"/);
    expect(within(why).getByRole('link', { name: /Script tab/i })).toBeTruthy();
  });

  test('an unresolved cue is Missing and quotes what it looked for', async () => {
    wire();
    board({ id: EP, script_content: beat(8, '[UI:OPEN Nowhere]'), script_locked_beats: [8] });
    const row = await screen.findByTestId('eor-row-8-0');
    expect(within(row).getByTestId('eor-readiness-8-0').textContent).toBe('Missing');
    expect(within(row).getByTestId('eor-why-8-0').textContent).toMatch(/"Nowhere"/);
  });

  test('a placed overlay reads Used in Editor; an unresolved one is not called Not placed', async () => {
    const pieces = [
      { key: 'title_overlay', label: 'Title overlay', status: 'approved', asset_id: 'a-good', image_url: 'u' },
      { key: 'framed_card', label: 'Full-screen framed card', status: 'approved', asset_id: 'a-bad', image_url: 'u' },
    ];
    wire({ pieces, sources: { images: [{ id: 'a-good' }], images_unresolved: [{ id: 'a-bad', reason: 'retired', name: 'Old card' }] } });
    board({ id: EP, script_content: beat(3, '[UI:DISPLAY title_overlay]', '[UI:DISPLAY framed_card]'), script_locked_beats: [3] });

    await waitFor(() => expect(screen.getByTestId('eor-usage-3-0').textContent).toBe('Used in Editor'));
    expect(screen.getByTestId('eor-usage-3-1').textContent).toBe('Placed, unresolvable');
  });

  test('broken placements show even when no cue names them', async () => {
    wire({ sources: { images_unresolved: [
      { id: 'a-1', reason: 'retired', name: 'Old title' },
      { id: 'a-2', reason: 'wrong_show', name: null },
    ] } });
    // A script with no cues at all.
    board({ id: EP, script_content: beat(8, 'LALA: nothing here') });

    const section = await screen.findByTestId('eor-broken');
    expect(within(section).getByTestId('eor-broken-a-1').textContent).toMatch(/Old title.*retired/);
    // Another show's asset is named by id alone — no name was sent.
    expect(within(section).getByTestId('eor-broken-a-2').textContent).toMatch(/a-2.*another show/);
    expect(screen.getByTestId('eor-none')).toBeTruthy();   // and the cue list is still empty
  });

  test('a draft beat is marked, and counted apart from the approved total', async () => {
    wire({ screens: [screenRow('home', { is_home: true })] });
    board({ id: EP, script_content: `${beat(2, '[UI:OPEN home]')}\n${beat(9, '[UI:OPEN home]')}`, script_locked_beats: [2] });

    await screen.findByTestId('eor-row-2-0');
    expect(screen.getByTestId('eor-row-2-0').className).not.toMatch(/is-draft/);
    expect(screen.getByTestId('eor-row-9-0').className).toMatch(/is-draft/);
    expect(screen.getByTestId('eor-totals').textContent).toMatch(/1\/1 ready in approved beats · 1 in draft beats/);
  });

  test('the board writes nothing: every call it makes is a GET', async () => {
    wire({ screens: [screenRow('home', { is_home: true })] });
    board({ id: EP, script_content: beat(2, '[UI:OPEN home]'), script_locked_beats: [2] });
    await screen.findByTestId('eor-row-2-0');

    expect(api.post).not.toHaveBeenCalled();
    expect(api.put).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
    // And it reads the editor's sources rather than any placement table.
    expect(api.get.mock.calls.map((c) => c[0])).toContain(`/api/v1/episodes/${EP}/edit/sources`);
  });

  test("a failed sources read leaves readiness intact and claims nothing about placement", async () => {
    api.get.mockImplementation((url) => {
      if (url === `/api/v1/episodes/${EP}/edit/sources`) return Promise.reject(new Error('nope'));
      if (url.startsWith(`/api/v1/ui-overlays/${SHOW}?episode_id=`)) return later({ data: { success: true, data: [screenRow('home', { is_home: true })] } });
      if (url === `/api/v1/ui-overlays/${SHOW}/frame`) return later({ data: { frame_url: null } });
      if (url === `/api/v1/episodes/${EP}/overlays`) return later({ data: { success: true, data: { pieces: [], wardrobe: [] } } });
      return later({ data: { success: true, data: [] } });
    });
    board({ id: EP, script_content: beat(2, '[UI:OPEN home]'), script_locked_beats: [2] });

    const row = await screen.findByTestId('eor-row-2-0');
    // Readiness does not depend on the editor's sources, so it still answers.
    await waitFor(() => expect(within(row).getByTestId('eor-readiness-2-0').textContent).toBe('Ready'));
    // And placement is UNKNOWN, never the false "Not placed" it used to show.
    expect(within(row).getByTestId('eor-usage-2-0').textContent).toBe('Editor usage unknown');
    expect(screen.getByTestId('eor-usage-unknown').textContent).toMatch(/could not be read/);
    expect(screen.queryByTestId('eor-broken')).toBeNull();
  });
});
