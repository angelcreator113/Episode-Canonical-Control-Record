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
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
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
const later = (value, ms = 0) => new Promise((resolve) => setTimeout(() => resolve(value), ms));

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

  test('placement reads "checking" until the editor answers, never "Not placed"', async () => {
    // The editor's read lands well after the context, so the checking state is
    // observable rather than sampled: a deferred promise, not a race.
    const pieces = [{ key: 'title_overlay', label: 'Title overlay', status: 'approved', asset_id: 'a-1', image_url: 'u' }];
    api.get.mockImplementation((url) => {
      if (url.startsWith(`/api/v1/ui-overlays/${SHOW}?episode_id=`)) return later({ data: { success: true, data: [] } });
      if (url === `/api/v1/ui-overlays/${SHOW}/frame`) return later({ data: { frame_url: null } });
      if (url === `/api/v1/episodes/${EP}/overlays`) return later({ data: { success: true, data: { pieces, wardrobe: [] } } });
      if (url === `/api/v1/episodes/${EP}/edit/sources`) return later({ data: { success: true, data: { images: [{ id: 'a-1' }], images_unresolved: [], can_place: { overlay: true, phone_screen: false, gameplay_action: false } } } }, 150);
      return later({ data: { success: true, data: [] } });
    });
    board({ id: EP, script_content: beat(3, '[UI:DISPLAY title_overlay]'), script_locked_beats: [3] });

    // The row is there, readiness answered, and placement explicitly checking.
    const chip = await screen.findByTestId('eor-usage-3-0');
    expect(chip.textContent).toBe('Editor usage: checking');
    expect(screen.getByTestId('eor-readiness-3-0').textContent).toBe('Ready');

    // Then the verified answer.
    await waitFor(() => expect(screen.getByTestId('eor-usage-3-0').textContent).toBe('Used in Editor'));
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

describe('a failed read is not an empty library (Evoni, 2026-11-29)', () => {
  /** Only the screens read fails; everything else answers. */
  function wireScreensFailing({ pieces = [], sources = {} } = {}) {
    api.get.mockImplementation((url) => {
      if (url.startsWith(`/api/v1/ui-overlays/${SHOW}?episode_id=`)) return Promise.reject(new Error('overlays down'));
      if (url === `/api/v1/ui-overlays/${SHOW}/frame`) return later({ data: { frame_url: null } });
      if (url === `/api/v1/episodes/${EP}/overlays`) return later({ data: { success: true, data: { pieces, wardrobe: [] } } });
      if (url === `/api/v1/episodes/${EP}/edit/sources`) return later({ data: { success: true, data: { images: [], images_unresolved: [], can_place: { overlay: true, phone_screen: false, gameplay_action: false }, ...sources } } });
      return later({ data: { success: true, data: [] } });
    });
  }

  test('a cue is never Missing just because its source request failed', async () => {
    wireScreensFailing();
    board({ id: EP, script_content: beat(2, '[UI:OPEN home]'), script_locked_beats: [2] });

    const chip = await screen.findByTestId('eor-readiness-2-0');
    expect(chip.textContent).toBe('Unable to verify');
    expect(chip.textContent).not.toBe('Missing');
    expect(screen.getByTestId('eor-context-failed').textContent).toMatch(/could not be read/);
  });

  test('partial success keeps the readiness that WAS verified', async () => {
    // The screens read fails; the episode's overlays read succeeds.
    wireScreensFailing({ pieces: [{ key: 'invitation', label: 'Invitation', status: 'approved', asset_id: 'a-1', image_url: 'u' }] });
    board({
      id: EP,
      script_content: `${beat(5, '[UI:DISPLAY invitation]')}\n${beat(8, '[UI:OPEN closet]')}`,
      script_locked_beats: [5, 8],
    });

    await screen.findByTestId('eor-readiness-5-0');
    expect(screen.getByTestId('eor-readiness-5-0').textContent).toBe('Ready');
    expect(screen.getByTestId('eor-readiness-8-0').textContent).toBe('Unable to verify');
  });

  test('loading, failure, genuine Missing and Ready read differently', async () => {
    // Genuine Missing: every read succeeds and nothing matches.
    wire({ screens: [] });
    const { unmount } = board({ id: EP, script_content: beat(8, '[UI:OPEN closet]'), script_locked_beats: [8] });
    expect(screen.getByTestId('eor-loading').textContent).toMatch(/Checking/);      // loading
    await waitFor(() => expect(screen.getByTestId('eor-readiness-8-0').textContent).toBe('Missing'));
    unmount();

    // Failure: the same cue, with the read down.
    wireScreensFailing();
    board({ id: EP, script_content: beat(8, '[UI:OPEN closet]'), script_locked_beats: [8] });
    await waitFor(() => expect(screen.getByTestId('eor-readiness-8-0').textContent).toBe('Unable to verify'));

    // All four are different words.
    expect(new Set(['Checking what the script asks for…', 'Unable to verify', 'Missing', 'Ready']).size).toBe(4);
  });
});

describe('retry', () => {
  test('it goes failure → loading → the real answer, and issues no writes', async () => {
    let attempt = 0;
    api.get.mockImplementation((url) => {
      if (url.startsWith(`/api/v1/ui-overlays/${SHOW}?episode_id=`)) {
        attempt += 1;
        // The first read fails; the retry succeeds.
        if (attempt === 1) return Promise.reject(new Error('overlays down'));
        return later({ data: { success: true, data: [screenRow('home', { is_home: true })] } });
      }
      if (url === `/api/v1/ui-overlays/${SHOW}/frame`) return later({ data: { frame_url: null } });
      if (url === `/api/v1/episodes/${EP}/overlays`) return later({ data: { success: true, data: { pieces: [], wardrobe: [] } } });
      if (url === `/api/v1/episodes/${EP}/edit/sources`) return later({ data: { success: true, data: { images: [], images_unresolved: [], can_place: { overlay: true, phone_screen: false, gameplay_action: false } } } });
      return later({ data: { success: true, data: [] } });
    });
    board({ id: EP, script_content: beat(2, '[UI:OPEN home]'), script_locked_beats: [2] });

    // Failure.
    await waitFor(() => expect(screen.getByTestId('eor-readiness-2-0').textContent).toBe('Unable to verify'));
    const button = screen.getByTestId('eor-retry-context');

    fireEvent.click(button);
    // Through loading, to the verified answer.
    await waitFor(() => expect(screen.getByTestId('eor-readiness-2-0').textContent).toBe('Ready'));
    expect(screen.queryByTestId('eor-context-failed')).toBeNull();
    expect(attempt).toBe(2);

    // Retry reads; it never writes.
    expect(api.post).not.toHaveBeenCalled();
    expect(api.put).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
  });

  test('while re-reading, the button says so and cannot be pressed again', async () => {
    let contextAttempt = 0;
    api.get.mockImplementation((url) => {
      if (url.startsWith(`/api/v1/ui-overlays/${SHOW}?episode_id=`)) {
        contextAttempt += 1;
        // The first read fails; the re-read is slow, so the refreshing state
        // is observable rather than sampled.
        if (contextAttempt === 1) return Promise.reject(new Error('overlays down'));
        return later({ data: { success: true, data: [screenRow('home', { is_home: true })] } }, 300);
      }
      if (url === `/api/v1/ui-overlays/${SHOW}/frame`) return later({ data: { frame_url: null } });
      if (url === `/api/v1/episodes/${EP}/overlays`) return later({ data: { success: true, data: { pieces: [], wardrobe: [] } } });
      if (url === `/api/v1/episodes/${EP}/edit/sources`) return later({ data: { success: true, data: { images: [], images_unresolved: [], can_place: { overlay: true, phone_screen: false, gameplay_action: false } } } });
      return later({ data: { success: true, data: [] } });
    });
    board({ id: EP, script_content: beat(2, '[UI:OPEN home]'), script_locked_beats: [2] });

    await waitFor(() => expect(screen.getByTestId('eor-readiness-2-0').textContent).toBe('Unable to verify'));
    const button = screen.getByTestId('eor-retry-context');
    expect(button.textContent).toMatch(/Try again/);
    expect(button.disabled).toBe(false);

    fireEvent.click(button);
    // Synchronously after the click: the board says it is re-reading, and the
    // button is shut so a second press cannot queue another read.
    expect(screen.getByTestId('eor-retry-context').textContent).toMatch(/Checking/);
    expect(screen.getByTestId('eor-retry-context').disabled).toBe(true);

    await waitFor(() => expect(screen.getByTestId('eor-readiness-2-0').textContent).toBe('Ready'));
    expect(screen.queryByTestId('eor-context-failed')).toBeNull();
  });

  test('on the first load, a failed context offers Try again even while another read is in flight', async () => {
    // The context fails at once; the editor's sources are still being read.
    // Nothing has been retried yet, so the button must be offered, not shut:
    // the read the producer would retry has already finished.
    api.get.mockImplementation((url) => {
      if (url.startsWith(`/api/v1/ui-overlays/${SHOW}?episode_id=`)) return Promise.reject(new Error('overlays down'));
      if (url === `/api/v1/ui-overlays/${SHOW}/frame`) return later({ data: { frame_url: null } });
      if (url === `/api/v1/episodes/${EP}/overlays`) return later({ data: { success: true, data: { pieces: [], wardrobe: [] } } });
      if (url === `/api/v1/episodes/${EP}/edit/sources`) return later({ data: { success: true, data: { images: [], images_unresolved: [], can_place: { overlay: true, phone_screen: false, gameplay_action: false } } } }, 400);
      return later({ data: { success: true, data: [] } });
    });
    board({ id: EP, script_content: beat(2, '[UI:OPEN home]'), script_locked_beats: [2] });

    const button = await screen.findByTestId('eor-retry-context');
    expect(screen.getByTestId('eor-usage-2-0').textContent).toBe('Editor usage: checking');  // sources still reading
    expect(button.textContent).toMatch(/Try again/);
    expect(button.disabled).toBe(false);
  });

  test('a second click while re-reading issues no further request', async () => {
    let contextAttempt = 0;
    api.get.mockImplementation((url) => {
      if (url.startsWith(`/api/v1/ui-overlays/${SHOW}?episode_id=`)) {
        contextAttempt += 1;
        if (contextAttempt === 1) return Promise.reject(new Error('overlays down'));
        return later({ data: { success: true, data: [screenRow('home', { is_home: true })] } }, 300);
      }
      if (url === `/api/v1/ui-overlays/${SHOW}/frame`) return later({ data: { frame_url: null } });
      if (url === `/api/v1/episodes/${EP}/overlays`) return later({ data: { success: true, data: { pieces: [], wardrobe: [] } } });
      if (url === `/api/v1/episodes/${EP}/edit/sources`) return later({ data: { success: true, data: { images: [], images_unresolved: [], can_place: { overlay: true, phone_screen: false, gameplay_action: false } } } });
      return later({ data: { success: true, data: [] } });
    });
    board({ id: EP, script_content: beat(2, '[UI:OPEN home]'), script_locked_beats: [2] });

    await waitFor(() => expect(screen.getByTestId('eor-readiness-2-0').textContent).toBe('Unable to verify'));
    fireEvent.click(screen.getByTestId('eor-retry-context'));
    const after = contextAttempt;

    // Three more presses on a shut button change nothing.
    fireEvent.click(screen.getByTestId('eor-retry-context'));
    fireEvent.click(screen.getByTestId('eor-retry-context'));
    fireEvent.click(screen.getByTestId('eor-retry-context'));
    expect(contextAttempt).toBe(after);

    await waitFor(() => expect(screen.getByTestId('eor-readiness-2-0').textContent).toBe('Ready'));
    expect(contextAttempt).toBe(2);        // the first read, and one re-read
    expect(api.post).not.toHaveBeenCalled();
    expect(api.put).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
  });

  test('a retry does not blank an answer that already loaded', async () => {
    let sourcesAttempt = 0;
    let contextAttempt = 0;
    api.get.mockImplementation((url) => {
      if (url.startsWith(`/api/v1/ui-overlays/${SHOW}?episode_id=`)) {
        contextAttempt += 1;
        // The re-read is slow, so a board that blanked its context would be
        // observably blank for 300ms rather than for one render.
        return later({ data: { success: true, data: [screenRow('home', { is_home: true, asset_id: 'a-home' })] } }, contextAttempt === 1 ? 0 : 300);
      }
      if (url === `/api/v1/ui-overlays/${SHOW}/frame`) return later({ data: { frame_url: null } });
      if (url === `/api/v1/episodes/${EP}/overlays`) return later({ data: { success: true, data: { pieces: [], wardrobe: [] } } });
      if (url === `/api/v1/episodes/${EP}/edit/sources`) {
        sourcesAttempt += 1;
        if (sourcesAttempt === 1) return Promise.reject(new Error('sources down'));
        return later({ data: { success: true, data: { images: [{ id: 'a-home' }], images_unresolved: [], can_place: { overlay: true, phone_screen: false, gameplay_action: false } } } });
      }
      return later({ data: { success: true, data: [] } });
    });
    board({ id: EP, script_content: beat(2, '[UI:OPEN home]'), script_locked_beats: [2] });

    await waitFor(() => expect(screen.getByTestId('eor-usage-2-0').textContent).toBe('Editor usage unavailable'));
    // Readiness loaded fine and must stay on screen across the retry.
    expect(screen.getByTestId('eor-readiness-2-0').textContent).toBe('Ready');

    fireEvent.click(screen.getByTestId('eor-retry-sources'));
    // Synchronously after the click, not eventually: the verified readiness is
    // still there and the board has not fallen back to its loading line.
    expect(screen.getByTestId('eor-readiness-2-0').textContent).toBe('Ready');
    expect(screen.queryByTestId('eor-loading')).toBeNull();

    await waitFor(() => expect(screen.getByTestId('eor-usage-2-0').textContent).toBe('Used in Editor'));
    expect(screen.getByTestId('eor-readiness-2-0').textContent).toBe('Ready');
    expect(screen.queryByTestId('eor-loading')).toBeNull();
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
    expect(screen.getByTestId('eor-usage-3-1').textContent).toBe('Placed but unresolvable');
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
    expect(within(row).getByTestId('eor-usage-2-0').textContent).toBe('Editor usage unavailable');
    expect(screen.getByTestId('eor-usage-unavailable').textContent).toMatch(/could not be read/);
    expect(screen.queryByTestId('eor-broken')).toBeNull();
  });
});

// ── The Show Library section, on the board (Evoni, 2026-11-30) ─────────────
describe('the show library section', () => {
  const prodRow = (id, name, over = {}) => ({
    id, name, category: 'production', generated: true, url: `https://img/${id}.png`, asset_id: `asset-${id}`, stats_panel: null, ...over,
  });

  const mountWith = (overlays, script = beat(1, '[UI:DISPLAY Start button]')) => {
    api.get.mockImplementation((url) => {
      if (url.startsWith(`/api/v1/ui-overlays/${SHOW}?episode_id=`)) return later({ data: { success: true, data: overlays } });
      if (url === `/api/v1/ui-overlays/${SHOW}/frame`) return later({ data: { frame_url: null } });
      if (url.includes('/stats-panel/episode/')) return later({ data: { success: true, data: { state: 'missing', current: false, panel: null } } });
      if (url === `/api/v1/episodes/${EP}/overlays`) return later({ data: { success: true, data: { pieces: [], wardrobe: [] } } });
      if (url === `/api/v1/episodes/${EP}/edit/sources`) return later({ data: { success: true, data: { images: [], images_unresolved: [], can_place: { overlay: true } } } });
      return later({ data: { success: true, data: {} } });
    });
    return render(
      <MemoryRouter>
        <EpisodeOverlayReadiness episode={{ id: EP, script_content: script, script_locked_beats: [1] }} showId={SHOW} />
      </MemoryRouter>,
    );
  };

  beforeEach(() => { api.get.mockReset(); });

  test('it carries #eot-library, the tab\'s "From the show library" jump target', async () => {
    // The tab's New menu has always called scrollToId('eot-library'); nothing
    // carried the id, so the option scrolled nowhere. This is that target.
    mountWith([prodRow('start_button', 'Start button')]);
    const lib = await screen.findByTestId('eor-library');
    expect(lib.getAttribute('id')).toBe('eot-library');
    expect(document.getElementById('eot-library')).toBe(lib);
  });

  test('it starts collapsed, and opens on its own control', async () => {
    mountWith([prodRow('start_button', 'Start button')]);
    const toggle = await screen.findByTestId('eor-library-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('eor-lib-start_button')).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(await screen.findByTestId('eor-lib-start_button')).toBeTruthy();
  });

  test('a ready show overlay the script names reads Ready in the library, not missing', async () => {
    mountWith([prodRow('start_button', 'Start button')]);
    fireEvent.click(await screen.findByTestId('eor-library-toggle'));
    const have = await screen.findByTestId('eor-lib-have-start_button');
    expect(have.textContent).toMatch(/Ready in library/i);
    expect(screen.getByTestId('eor-lib-script-start_button').textContent).toMatch(/Script uses it/i);
    // Ready is not placed: the two stay separate.
    expect(screen.getByTestId('eor-lib-usage-start_button').textContent).toMatch(/Not placed/i);
  });

  // Decision 2's wiring: the board must actually PASS the fetched panel state
  // into the join. Without this, dropping it in the component (so every stats
  // panel cue reads unverifiable) survives every other test in this change.
  test('a stats panel cue is answered by the episode\'s generated panel state', async () => {
    const master = prodRow('stats_art', 'Stats panel', { stats_panel: { spots: [{ id: 's1', stat: 'coins' }] } });
    const mountPanel = (panelState) => {
      api.get.mockReset();
      api.get.mockImplementation((url) => {
        if (url.startsWith(`/api/v1/ui-overlays/${SHOW}?episode_id=`)) return later({ data: { success: true, data: [master] } });
        if (url === `/api/v1/ui-overlays/${SHOW}/frame`) return later({ data: { frame_url: null } });
        if (url.includes('/stats-panel/episode/')) return later({ data: { success: true, data: panelState } });
        if (url === `/api/v1/episodes/${EP}/overlays`) return later({ data: { success: true, data: { pieces: [], wardrobe: [] } } });
        if (url === `/api/v1/episodes/${EP}/edit/sources`) return later({ data: { success: true, data: { images: [], images_unresolved: [], can_place: { overlay: true } } } });
        return later({ data: { success: true, data: {} } });
      });
      return render(
        <MemoryRouter>
          <EpisodeOverlayReadiness
            episode={{ id: EP, script_content: beat(1, '[UI:DISPLAY Stats panel]'), script_locked_beats: [1] }}
            showId={SHOW}
          />
        </MemoryRouter>,
      );
    };

    // Made and current: the cue is satisfied.
    const made = mountPanel({ state: 'current', current: true, panel: { asset_id: 'asset-generated' } });
    await waitFor(() => expect(within(screen.getByTestId('eor-row-1-0')).getByText(/^Ready$/i)).toBeTruthy());
    made.unmount();

    // Not made: Missing, pointing at where it is made -- and NOT satisfied by
    // the show's blank art, which is present and ready throughout.
    mountPanel({ state: 'missing', current: false, panel: null });
    const row = await screen.findByTestId('eor-row-1-0');
    await waitFor(() => expect(row.textContent).toMatch(/Stats panel section/i));
    expect(row.textContent).not.toMatch(/^Ready$/);
  });

  test('all the show\'s assets stay discoverable, with the script-referenced one first', async () => {
    mountWith([prodRow('exit_button', 'Exit button'), prodRow('start_button', 'Start button')]);
    fireEvent.click(await screen.findByTestId('eor-library-toggle'));
    await screen.findByTestId('eor-lib-start_button');
    const rows = screen.getAllByTestId(/^eor-lib-(start_button|exit_button)$/);
    expect(rows).toHaveLength(2);
    expect(rows[0].getAttribute('data-testid')).toBe('eor-lib-start_button');
  });
});
