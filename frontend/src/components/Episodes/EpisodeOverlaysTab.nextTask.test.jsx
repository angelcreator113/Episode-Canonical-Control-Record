/**
 * E4: the Episode Overlays page hierarchy (Evoni, 2026-11-29).
 *
 * Three things are under test, and the first is the one that caused this work:
 *
 *   1. The contradiction. All five inventory pieces approved, and a cue in an
 *      approved beat not on the timeline. The head used to read "all made",
 *      which a producer reads as "this episode is ready" — while the render
 *      would draw nothing for that cue. Both measures must now be named, and
 *      the page must not claim readiness from the inventory alone.
 *   2. The order. What the script asks for comes directly below the head, and
 *      there is exactly one board — moved, not copied.
 *   3. The callback contract. E3 owns the calculation and hands it up; it must
 *      not loop, and it must never leave one episode's numbers on screen for
 *      another.
 */
import React from 'react';
import { vi, describe, beforeEach, test, expect } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), request: vi.fn() },
}));

import api from '../../services/api';
import EpisodeOverlaysTab from './EpisodeOverlaysTab';
import EpisodeOverlayReadiness from './EpisodeOverlayReadiness';

const ok = (data) => Promise.resolve({ data: { success: true, data } });
const beat = (n, line) => `## BEAT: ${n}\n${line}`;

/** Every one of the five pieces approved: the inventory says nothing is left. */
const ALL_APPROVED = [
  { key: 'title_overlay', label: 'Title overlay', status: 'approved', image_url: 'u', asset_id: 'a-title' },
  { key: 'framed_card', label: 'Full-screen framed card', status: 'approved', image_url: 'u', asset_id: 'a-card' },
  { key: 'invitation', label: 'Invitation', status: 'approved', image_url: 'u', asset_id: 'a-inv', event: { id: 'ev-1', show_id: 'sh-1', name: 'Velvet Gala' } },
  { key: 'shopping_list_doc', label: 'Shopping list', status: 'approved', image_url: 'u', asset_id: 'a-shop' },
  { key: 'offer_letter_doc', label: 'Offer letter', status: 'approved', image_url: 'u', asset_id: 'a-offer' },
];

const CAN_PLACE = { overlay: true, phone_screen: false, gameplay_action: false };

function routes({ pieces = ALL_APPROVED, images = [], unresolved = [], event = null } = {}) {
  api.get.mockImplementation((url) => {
    if (url === '/api/v1/episodes/ep-1/overlays') {
      return ok({ episode_id: 'ep-1', show_id: 'sh-1', pieces, wardrobe: [], event });
    }
    if (url === '/api/v1/episodes/ep-1/edit/sources') {
      return ok({ images, images_unresolved: unresolved, can_place: CAN_PLACE });
    }
    if (url === '/api/v1/episodes/ep-1/title-card') {
      return ok({ title: 'Gala Night', approved: true, card: null, overlay: null, offer: { offered: false }, overlay_offer: { offered: false } });
    }
    if (url === '/api/v1/ui-overlays/sh-1/frame') return Promise.resolve({ data: { frame_url: null } });
    if (url.startsWith('/api/v1/ui-overlays/sh-1')) return ok([]);
    return ok([]);
  });
}

const EPISODE = { id: 'ep-1', title: 'Gala Night', script_content: beat(3, '[UI:DISPLAY title_overlay]'), script_locked_beats: [3] };

const renderTab = (episode = EPISODE) => render(
  <MemoryRouter>
    <EpisodeOverlaysTab episode={episode} showId="sh-1" />
  </MemoryRouter>,
);

beforeEach(() => { vi.clearAllMocks(); });

describe('E4: the contradiction the two counts used to hide', () => {
  test('all five pieces approved, but an approved beat\'s cue is not placed', async () => {
    // Nothing is on the timeline, and the read finishes, so the cue's
    // placement is a verified "not placed" rather than an unknown.
    routes({ images: [], unresolved: [] });
    renderTab();

    // The inventory is complete, and says so as an inventory — not as a verdict.
    const inventory = await screen.findByTestId('eot-still-needed');
    expect(inventory.textContent).toBe('Artwork: 5 of 5 made');
    expect(inventory.textContent).not.toMatch(/all made/i);

    // And the page says, in the same breath, that a cue is not placed.
    const cues = await screen.findByTestId('eot-cue-total');
    expect(cues.textContent).toMatch(/Script cues: 1 of 1 ready in approved beats/);
    expect(cues.textContent).toMatch(/1 not placed/);

    // The next task names it and routes to where placing happens.
    const next = await screen.findByTestId('eot-next-task');
    expect(next.textContent).toMatch(/put on the timeline/);
    expect(next.textContent).toMatch(/Title overlay/);
    expect(next.textContent).toMatch(/beat 3/);
    expect(within(next).getByRole('link', { name: /Place it in the Video Editor/ }).getAttribute('href'))
      .toBe('/?tab=edit');
  });

  test('nothing is claimed ready while the page has not read the cue', async () => {
    // No script, so the board has no rows: the head must not invent a cue
    // total, and there is no task.
    routes();
    renderTab({ id: 'ep-1', title: 'Gala Night', script_content: '', script_locked_beats: [] });
    await screen.findByTestId('eot-still-needed');
    await waitFor(() => expect(screen.queryByTestId('eot-cue-checking')).toBeNull());
    expect(screen.queryByTestId('eot-cue-total')).toBeNull();
    expect(screen.queryByTestId('eot-next-task')).toBeNull();
  });

  test('every piece approved and the cue placed: no task at all', async () => {
    routes({ images: [{ id: 'a-title' }] });
    renderTab();
    const cues = await screen.findByTestId('eot-cue-total');
    expect(cues.textContent).toMatch(/1 of 1 ready/);
    expect(cues.textContent).not.toMatch(/not placed/);
    expect(screen.queryByTestId('eot-next-task')).toBeNull();
  });

  test('placement that has not been read is never reported as ready-and-done', async () => {
    // The Editor's own read never answers. Readiness is still answerable, but
    // the head must not let "1 of 1 ready in approved beats" stand alone, or
    // it reads as complete while nothing is known about the timeline.
    api.get.mockImplementation((url) => {
      if (url === '/api/v1/episodes/ep-1/overlays') {
        return ok({ episode_id: 'ep-1', show_id: 'sh-1', pieces: ALL_APPROVED, wardrobe: [], event: null });
      }
      if (url === '/api/v1/episodes/ep-1/edit/sources') return new Promise(() => {});
      if (url.endsWith('/title-card')) {
        return ok({ title: 'Gala Night', approved: true, card: null, overlay: null, offer: { offered: false }, overlay_offer: { offered: false } });
      }
      if (url === '/api/v1/ui-overlays/sh-1/frame') return Promise.resolve({ data: { frame_url: null } });
      if (url.startsWith('/api/v1/ui-overlays/sh-1')) return ok([]);
      return ok([]);
    });
    renderTab();
    const cues = await screen.findByTestId('eot-cue-total');
    expect(cues.textContent).toMatch(/placement unknown for 1/);
    expect(screen.queryByTestId('eot-next-task')).toBeNull();
  });

  test('#3972: an unread editor source reads "not yet checked", never "not yet available"', async () => {
    // The Editor's own read never answers. Capability is therefore unknown,
    // not limited, and the head must not report a Gate 2b limit it cannot
    // know -- that was the defect: the row said "Editor usage: checking" and
    // "Not yet available" at the same moment.
    api.get.mockImplementation((url) => {
      if (url === '/api/v1/episodes/ep-1/overlays') {
        return ok({ episode_id: 'ep-1', show_id: 'sh-1', pieces: ALL_APPROVED, wardrobe: [], event: null });
      }
      if (url === '/api/v1/episodes/ep-1/edit/sources') return new Promise(() => {});
      if (url.endsWith('/title-card')) {
        return ok({ title: 'Gala Night', approved: true, card: null, overlay: null, offer: { offered: false }, overlay_offer: { offered: false } });
      }
      if (url === '/api/v1/ui-overlays/sh-1/frame') return Promise.resolve({ data: { frame_url: null } });
      if (url.startsWith('/api/v1/ui-overlays/sh-1')) return ok([]);
      return ok([]);
    });
    renderTab();
    const cues = await screen.findByTestId('eot-cue-total');
    expect(cues.textContent).toMatch(/not yet checked/);
    expect(cues.textContent).not.toMatch(/not yet available/);
    expect(cues.textContent).toMatch(/placement unknown for/);
    expect(screen.queryByTestId('eot-next-task')).toBeNull();
  });

  test('a cue the edit cannot hold is reported but never offered as a task', async () => {
    // A phone cue: can_place.phone_screen is false, so capability is "not yet
    // available". It is counted and shown, and it is not work to chase.
    routes();
    renderTab({ id: 'ep-1', script_content: beat(3, '[UI:OPEN closet]'), script_locked_beats: [3] });
    const cues = await screen.findByTestId('eot-cue-total');
    expect(cues.textContent).toMatch(/not yet available/);
    expect(screen.queryByTestId('eot-next-task')).toBeNull();
  });
});

describe('E4: the page order', () => {
  test('the readiness board sits directly below the head, above the artwork and the stats', async () => {
    routes();
    renderTab();
    const section = await screen.findByTestId('eot-bybeat');
    const order = [...section.children].map((el) => el.getAttribute('data-testid') || el.className);
    const board = order.findIndex((c) => c === 'eot-readiness');
    const head = order.findIndex((c) => String(c).includes('eot-cards-head'));
    const pieces = order.findIndex((c) => String(c).includes('eot-card-list'));
    const docs = order.findIndex((c) => c === 'eot-docs');
    expect(head).toBeGreaterThanOrEqual(0);
    expect(board).toBeGreaterThan(head);
    expect(board).toBeLessThan(pieces);
    expect(board).toBeLessThan(docs);
  });

  test('there is exactly one board: it moved, it was not copied', async () => {
    routes();
    renderTab();
    await screen.findByTestId('eot-readiness');
    expect(screen.getAllByTestId('eot-readiness')).toHaveLength(1);
    expect(screen.getAllByText('What the script asks for')).toHaveLength(1);
  });

  test('E1\'s compact document previews and the jump target survive the move', async () => {
    routes({ event: { id: 'ev-1', show_id: 'sh-1', name: 'Velvet Gala' } });
    renderTab();
    const docs = await screen.findByTestId('eot-docs');
    // E1's own class on the wide layout, and the id the next task jumps to.
    expect(docs.getAttribute('id')).toBe('eot-docs');
    expect(screen.getByTestId('event-documents').className).toContain('is-wide');
    expect(document.getElementById('eot-pieces')).toBeTruthy();
  });
});

describe('E4: the callback contract', () => {
  test('a settled summary does not re-fire, so the page cannot loop', async () => {
    routes({ images: [] });
    renderTab();
    await screen.findByTestId('eot-next-task');
    // Once settled, the board's reads have each run once. A loop would show
    // up here as the episode's own endpoints being called over and over.
    const calls = () => api.get.mock.calls.filter((c) => c[0] === '/api/v1/episodes/ep-1/edit/sources').length;
    const before = calls();
    await new Promise((r) => setTimeout(r, 60));
    expect(calls()).toBe(before);
    expect(before).toBeLessThanOrEqual(2);
  });

  test('a different episode never shows the previous episode\'s numbers', async () => {
    routes({ images: [] });
    const { unmount } = renderTab();
    expect((await screen.findByTestId('eot-cue-total')).textContent).toMatch(/1 not placed/);
    unmount();

    // The second episode's script asks for nothing, so there is no cue total
    // to show. If the stale summary survived, "1 not placed" would still be
    // on screen.
    routes({ images: [] });
    renderTab({ id: 'ep-1', title: 'Gala Night', script_content: '', script_locked_beats: [] });
    await screen.findByTestId('eot-still-needed');
    await waitFor(() => expect(screen.queryByText(/not placed/)).toBeNull());
  });
});

/**
 * The board's own contract, tested on the board rather than through the page,
 * because a parent that outlives it is the case that matters: the page's head
 * and the board currently unmount together, so a test driven through the page
 * cannot tell whether the board withdraws its summary or merely vanishes with
 * the state that held it.
 */
describe('E4: the board withdraws its summary when it goes away', () => {
  const Harness = ({ mounted }) => {
    const [summary, setSummary] = React.useState('untouched');
    return (
      <MemoryRouter>
        <p data-testid="harness">{summary === null ? 'null' : JSON.stringify(summary)}</p>
        {mounted && (
          <EpisodeOverlayReadiness episode={EPISODE} showId="sh-1" onSummary={setSummary} />
        )}
      </MemoryRouter>
    );
  };

  test('an unmounting board tells the parent null, so no stale total can be read', async () => {
    routes({ images: [] });
    const { rerender } = render(<Harness mounted />);
    // It reported a real summary first.
    await waitFor(() => expect(screen.getByTestId('harness').textContent).toMatch(/"not_placed":1/));
    // Now only the board goes; the parent stays, holding whatever it was told.
    rerender(<Harness mounted={false} />);
    await waitFor(() => expect(screen.getByTestId('harness').textContent).toBe('null'));
  });
});

/**
 * A late answer from the episode the producer has already left. E3 guards both
 * of its reads with a cancelled flag; this proves the guard holds all the way
 * up to the page's head and next task, where a stale answer would now be read
 * at the top of the page rather than buried in a section.
 *
 * For the guard to be load-bearing the two episodes must disagree: ep-1 has
 * nothing placed, ep-2 has the same overlay placed. If ep-1's late read were
 * accepted, ep-2's settled "1 of 1 ready" would flip to "not placed".
 */
describe('E4: a previous episode\'s late response cannot overwrite the current one', () => {
  test('ep-1\'s sources resolve after the page has moved to ep-2', async () => {
    let releaseOne = null;
    const pending = new Promise((resolve) => { releaseOne = resolve; });
    const cue = { script_content: beat(3, '[UI:DISPLAY title_overlay]'), script_locked_beats: [3] };

    api.get.mockImplementation((url) => {
      if (url === '/api/v1/episodes/ep-1/overlays' || url === '/api/v1/episodes/ep-2/overlays') {
        return ok({ show_id: 'sh-1', pieces: ALL_APPROVED, wardrobe: [], event: null });
      }
      // ep-1: nothing placed, and it answers late.
      if (url === '/api/v1/episodes/ep-1/edit/sources') {
        return pending.then(() => ({ data: { success: true, data: { images: [], images_unresolved: [], can_place: CAN_PLACE } } }));
      }
      // ep-2: the same overlay IS placed, and it answers at once.
      if (url === '/api/v1/episodes/ep-2/edit/sources') {
        return ok({ images: [{ id: 'a-title' }], images_unresolved: [], can_place: CAN_PLACE });
      }
      if (url.endsWith('/title-card')) {
        return ok({ title: 'Gala Night', approved: true, card: null, overlay: null, offer: { offered: false }, overlay_offer: { offered: false } });
      }
      if (url === '/api/v1/ui-overlays/sh-1/frame') return Promise.resolve({ data: { frame_url: null } });
      if (url.startsWith('/api/v1/ui-overlays/sh-1')) return ok([]);
      return ok([]);
    });

    const Page = ({ episode }) => (
      <MemoryRouter><EpisodeOverlaysTab episode={episode} showId="sh-1" /></MemoryRouter>
    );
    const { rerender } = render(<Page episode={{ id: 'ep-1', title: 'Gala Night', ...cue }} />);
    await screen.findByTestId('eot-still-needed');

    // The producer moves on before ep-1's read lands. ep-2 settles: placed.
    rerender(<Page episode={{ id: 'ep-2', title: 'Gala Night', ...cue }} />);
    await waitFor(() => expect(screen.getByTestId('eot-cue-total').textContent).toMatch(/1 of 1 ready/));
    expect(screen.getByTestId('eot-cue-total').textContent).not.toMatch(/not placed/);

    // Now ep-1 finally answers, with its own, different placement.
    releaseOne();
    await pending;
    await new Promise((r) => setTimeout(r, 50));

    // ep-2's answer stands, and no task appeared from ep-1's data.
    expect(screen.getByTestId('eot-cue-total').textContent).toMatch(/1 of 1 ready/);
    expect(screen.getByTestId('eot-cue-total').textContent).not.toMatch(/not placed/);
    expect(screen.queryByTestId('eot-next-task')).toBeNull();
  });
});
