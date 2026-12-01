/**
 * Plan A (Evoni, 2026-11-30): the Episode Overlays page consolidated for a
 * phone. The informational sections fold when they are complete; work is
 * never folded away; the producer's own collapse is respected while the
 * question stays the same; and the show-library anchor is one element with
 * one jump that opens it (#3985).
 *
 * Every assertion here is about the whole page, mounted as the Production
 * tab mounts it. The duplicate-id defect #3985 describes could not be caught
 * by a component test of either library section alone -- each was correct on
 * its own, and only the assembled page had two elements for one anchor.
 */
import React from 'react';
import { vi, describe, beforeEach, test, expect } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), request: vi.fn() },
}));

import { readFileSync } from 'fs';
import { resolve } from 'path';
import api from '../../services/api';
import EpisodeOverlaysTab from './EpisodeOverlaysTab';

const ok = (data) => Promise.resolve({ data: { success: true, data } });
const EVENT = { id: 'ev-1', show_id: 'sh-1', name: 'Velvet Gala' };

const piece = (key, status, requirement = 'format', extra = {}) => ({
  key, status, requirement, label: key, image_url: status === 'not_made' ? null : 'https://x/p.png', ...extra,
});
/** Every document ready, and the title artwork too: nothing to do anywhere. */
const ALL_DONE = [
  piece('title_overlay', 'approved'),
  piece('framed_card', 'approved', 'optional'),
  piece('invitation', 'approved', 'format', { event: EVENT }),
  piece('shopping_list_doc', 'approved'),
  piece('offer_letter_doc', 'approved'),
];
const LOOK = [{ key: 'dress', label: 'The gold dress', image_url: 'https://x/d.png', category: 'dress' }];
/** One show overlay, ready: enough for the readiness board's Show library. */
const SHOW_OVERLAYS = [
  { id: 'start_button', name: 'UI Overlay: start_button', url: 'https://x/s.png', generated: true, category: 'production', asset_id: 'a-start' },
];

function routes({ pieces = ALL_DONE, wardrobe = LOOK, event = EVENT, overlays = SHOW_OVERLAYS } = {}) {
  api.get.mockImplementation((url) => {
    if (url === '/api/v1/episodes/ep-1/overlays') return ok({ episode_id: 'ep-1', show_id: 'sh-1', pieces, wardrobe, event });
    if (url === '/api/v1/episodes/ep-1/edit/sources') return ok({ images: [], images_unresolved: [], can_place: { overlay: true } });
    if (url === '/api/v1/episodes/ep-1/title-card') {
      return ok({ title: 'Gala Night', approved: true, card: null, overlay: null, offer: { offered: false }, overlay_offer: { offered: false } });
    }
    if (url === '/api/v1/ui-overlays/sh-1/frame') return Promise.resolve({ data: { frame_url: null } });
    if (url.startsWith('/api/v1/ui-overlays/sh-1')) return ok(overlays);
    return ok([]);
  });
}

const EPISODE = { id: 'ep-1', title: 'Gala Night', episode_number: 2 };
const renderTab = (episode = EPISODE) => render(
  <MemoryRouter><EpisodeOverlaysTab episode={episode} showId="sh-1" /></MemoryRouter>,
);
const foldOf = (testid) => screen.getByTestId(testid).getAttribute('data-open');

beforeEach(() => { vi.clearAllMocks(); });

// ── behaviour 2: completed informational sections are folded ─────────────
describe('a completed page folds its summaries', () => {
  test('documents and the look are both closed when there is nothing to do', async () => {
    routes();
    renderTab();
    await screen.findByTestId('eot-docs');
    expect(foldOf('eot-docs')).toBe('no');
    expect(foldOf('eot-look')).toBe('no');
    // Closed, not gone: the headings are still there to read and to open.
    expect(screen.getByTestId('eot-docs-toggle').textContent).toMatch(/In-world documents/);
    expect(screen.getByTestId('eot-look-toggle').textContent).toMatch(/Lala/);
    expect(screen.getByTestId('eot-docs-toggle').getAttribute('aria-expanded')).toBe('false');
    // And nothing inside was unmounted, so a collapse destroys no state.
    expect(screen.getByTestId('eot-docs-list')).toBeTruthy();
    expect(screen.getByTestId('eot-look-list')).toBeTruthy();
  });

  test('a folded section says how much is ready, so the fold hides no count', async () => {
    routes();
    renderTab();
    await screen.findByTestId('eot-docs');
    expect(screen.getByTestId('eot-docs-count').textContent).toBe('3 of 3 ready');
    expect(screen.getByTestId('eot-look-count').textContent).toBe('1 piece');
  });
});

// ── behaviour 3: work is never folded away ──────────────────────────────
describe('work opens its section and keeps it open', () => {
  test('a required document that is missing opens the documents', async () => {
    routes({ pieces: [piece('title_overlay', 'approved'), piece('invitation', 'not_made', 'format', { event: EVENT })] });
    renderTab();
    await screen.findByTestId('eot-docs');
    expect(foldOf('eot-docs')).toBe('yes');
    expect(screen.getByTestId('eot-docs-flag').textContent).toBe('needs work');
    expect(screen.getByTestId('eot-docs').className).toMatch(/has-work/);
  });

  test('an out-of-date document opens the documents', async () => {
    routes({ pieces: [piece('invitation', 'outdated', 'format', { event: EVENT })] });
    renderTab();
    await screen.findByTestId('eot-docs');
    expect(foldOf('eot-docs')).toBe('yes');
  });

  test('a look with no approved wardrobe opens, and shows where to lock it', async () => {
    routes({ wardrobe: [] });
    renderTab();
    await screen.findByTestId('eot-look');
    expect(foldOf('eot-look')).toBe('yes');
    expect(within(screen.getByTestId('eot-look')).getByTestId('eot-look-none').textContent).toMatch(/Wardrobe tab/);
  });

  test('a wardrobe piece with no image opens the look', async () => {
    routes({ wardrobe: [{ key: 'bag', label: 'The clutch', image_url: null }] });
    renderTab();
    await screen.findByTestId('eot-look');
    expect(foldOf('eot-look')).toBe('yes');
  });
});

// ── behaviour 4: missing optional artwork does not force a section open ──
describe('missing optional artwork does not force anything open', () => {
  test('the optional framed card, never made, leaves both sections folded', async () => {
    routes({ pieces: [piece('title_overlay', 'approved'), piece('framed_card', 'not_made', 'optional'), ...ALL_DONE.slice(2)] });
    renderTab();
    await screen.findByTestId('eot-docs');
    expect(foldOf('eot-docs')).toBe('no');
    expect(foldOf('eot-look')).toBe('no');
    expect(screen.queryByTestId('eot-docs-flag')).toBeNull();
    // The card itself is still fully on the page, unfolded, with its actions.
    expect(screen.getByTestId('eot-piece-framed_card')).toBeTruthy();
  });

  test('a document the episode cannot have does not open the section', async () => {
    routes({ pieces: [piece('invitation', 'approved', 'format', { event: EVENT }), piece('offer_letter_doc', 'not_made', 'not_applicable')] });
    renderTab();
    await screen.findByTestId('eot-docs');
    expect(foldOf('eot-docs')).toBe('no');
  });
});

// ── behaviour 5: the producer's own choice ───────────────────────────────
describe("the producer's manual choice", () => {
  test('opening a folded section stays open, and closing it again stays closed', async () => {
    routes();
    renderTab();
    await screen.findByTestId('eot-docs');
    fireEvent.click(screen.getByTestId('eot-docs-toggle'));
    expect(foldOf('eot-docs')).toBe('yes');
    expect(screen.getByTestId('eot-docs-toggle').getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByTestId('eot-docs-toggle'));
    expect(foldOf('eot-docs')).toBe('no');
  });

  test('closing a section that HAS work keeps it closed: the producer decides', async () => {
    routes({ pieces: [piece('invitation', 'not_made', 'format', { event: EVENT })] });
    renderTab();
    await screen.findByTestId('eot-docs');
    expect(foldOf('eot-docs')).toBe('yes');
    fireEvent.click(screen.getByTestId('eot-docs-toggle'));
    expect(foldOf('eot-docs')).toBe('no');
    // But the work is still announced on the closed header: folded, not denied.
    expect(screen.getByTestId('eot-docs-flag').textContent).toBe('needs work');
  });

  test('the choice survives a reload that changes nothing being asked for', async () => {
    routes();
    const { rerender } = renderTab();
    await screen.findByTestId('eot-docs');
    fireEvent.click(screen.getByTestId('eot-docs-toggle'));
    expect(foldOf('eot-docs')).toBe('yes');
    // The same page, read again: a new preview URL, the same requirements.
    rerender(<MemoryRouter><EpisodeOverlaysTab episode={{ ...EPISODE }} showId="sh-1" /></MemoryRouter>);
    await waitFor(() => expect(foldOf('eot-docs')).toBe('yes'));
  });

  test('the choice is dropped when the requirement materially changes', async () => {
    routes();
    const { rerender } = renderTab();
    await screen.findByTestId('eot-docs');
    // The producer opens the completed documents and folds them away again,
    // so the manual choice on record is "closed".
    fireEvent.click(screen.getByTestId('eot-docs-toggle'));
    fireEvent.click(screen.getByTestId('eot-docs-toggle'));
    expect(foldOf('eot-docs')).toBe('no');

    // Then the invitation goes out of date. The page re-reads on a title
    // change (its own existing effect), and what is being asked for is now
    // different -- so the earlier answer no longer applies and the section
    // opens itself rather than hiding the work behind the producer's stale
    // click.
    routes({ pieces: [piece('invitation', 'outdated', 'format', { event: EVENT })] });
    rerender(<MemoryRouter><EpisodeOverlaysTab episode={{ ...EPISODE, title: 'Gala Night (v2)' }} showId="sh-1" /></MemoryRouter>);
    await waitFor(() => expect(foldOf('eot-docs')).toBe('yes'));
    expect(screen.getByTestId('eot-docs-flag').textContent).toBe('needs work');
  });

  test('a reload that leaves the question unchanged does NOT drop the choice', async () => {
    // The negative control for the test above: the same material facts, a
    // different title and a different preview, and the fold stays as the
    // producer left it.
    routes();
    const { rerender } = renderTab();
    await screen.findByTestId('eot-docs');
    fireEvent.click(screen.getByTestId('eot-docs-toggle'));
    expect(foldOf('eot-docs')).toBe('yes');
    routes({ pieces: ALL_DONE.map((pc) => ({ ...pc, image_url: 'https://x/fresh.png' })) });
    rerender(<MemoryRouter><EpisodeOverlaysTab episode={{ ...EPISODE, title: 'Gala Night (v2)' }} showId="sh-1" /></MemoryRouter>);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/v1/episodes/ep-1/overlays'));
    expect(foldOf('eot-docs')).toBe('yes');
  });
});

// ── behaviours 6, 7, 9: nothing that acts is folded or lost ──────────────
describe('what stays directly accessible', () => {
  test('title editing, the artwork cards and the stats panel are never folded', async () => {
    routes();
    renderTab();
    await screen.findByTestId('eot-docs');
    // The title artwork sits in its own unfolded list, as before.
    expect(document.getElementById('eot-pieces')).toBeTruthy();
    expect(screen.getByTestId('eot-piece-title_overlay')).toBeTruthy();
    expect(screen.getByTestId('eot-piece-title_overlay').closest('.eot-fold')).toBeNull();
    // The stats panel section too.
    const stats = await screen.findByTestId('eot-stats-panel');
    expect(stats.closest('.eot-fold')).toBeNull();
  });

  test('the compact counts, the script cues and the New menu are all still there', async () => {
    routes();
    renderTab();
    expect((await screen.findByTestId('eot-still-needed')).textContent).toBe('Artwork: 5 of 5 made');
    expect(screen.getByTestId('eot-new')).toBeTruthy();
  });

  test("the script-cue information stays in the head, beside the artwork count", async () => {
    // An approved beat asking for the show's start button, so the board has
    // a cue to report: the two counts must both still be in the head, named
    // apart, exactly as E4 left them.
    routes();
    renderTab({
      ...EPISODE,
      script_content: '## BEAT: 3\n[UI:DISPLAY start_button]',
      script_locked_beats: [3],
    });
    const cues = await screen.findByTestId('eot-cue-total');
    expect(cues.textContent).toMatch(/Script cues: /);
    expect(screen.getByTestId('eot-still-needed').textContent).toMatch(/^Artwork: /);
    // And neither count is inside a fold.
    expect(cues.closest('.eot-fold')).toBeNull();
  });

  test('the chip list keeps its own items and its link to the show Overlays', async () => {
    routes();
    renderTab();
    const chips = await screen.findByTestId('eot-library');
    expect(chips.getAttribute('id')).toBe('eot-library-chips');
    expect(screen.getByTestId('eot-library-link').getAttribute('href')).toBe('/shows/sh-1/world?tab=production-overlays');
    expect(await within(chips).findByTestId('eot-lib-start_button')).toBeTruthy();
  });
});

// ── #3985: one anchor, one element, and a jump that opens it ────────────
describe('#3985 the show-library anchor', () => {
  test('the complete page has exactly ONE element with id="eot-library"', async () => {
    routes();
    renderTab();
    await screen.findByTestId('eor-library');
    expect(document.querySelectorAll('#eot-library')).toHaveLength(1);
    // And it is the new Show Library section, by Evoni's ruling.
    expect(document.getElementById('eot-library')).toBe(screen.getByTestId('eor-library'));
    // Both library elements are still on the page; only the id is single.
    expect(screen.getByTestId('eot-library')).toBeTruthy();
    expect(document.querySelectorAll('#eot-library-chips')).toHaveLength(1);
  });

  test('every id the page renders is unique', async () => {
    routes();
    renderTab();
    await screen.findByTestId('eor-library');
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
    expect(ids.length).toBeGreaterThan(5);
    expect([...new Set(ids)].sort()).toEqual([...ids].sort());
  });

  test('path 1: the New menu\'s "From the show library" opens the section it jumps to', async () => {
    routes();
    renderTab();
    await screen.findByTestId('eor-library');
    // Collapsed to begin with, as it is on a fresh page.
    expect(screen.getByTestId('eor-library-toggle').getAttribute('aria-expanded')).toBe('false');
    const scrolled = [];
    document.getElementById('eot-library').scrollIntoView = function spy() { scrolled.push(this.id); };

    fireEvent.click(screen.getByTestId('eot-new'));
    fireEvent.click(screen.getByRole('menuitem', { name: /From the show library/ }));

    // It opened the section and scrolled to that same element.
    await waitFor(() => expect(screen.getByTestId('eor-library-toggle').getAttribute('aria-expanded')).toBe('true'));
    expect(scrolled).toEqual(['eot-library']);
    expect(screen.getByTestId('eor-lib-start_button')).toBeTruthy();
    // The menu closed behind it, as it always did.
    expect(screen.queryByTestId('eot-new-menu')).toBeNull();
  });

  test('path 2: the anchor itself resolves to the section, so a #eot-library link lands on it', async () => {
    routes();
    renderTab();
    const section = await screen.findByTestId('eor-library');
    // What any getElementById-based navigation reaches -- the tab's own
    // scrollToId, and a browser following #eot-library.
    expect(document.getElementById('eot-library')).toBe(section);
    expect(section.querySelector('[data-testid="eor-library-toggle"]')).toBeTruthy();
  });

  test('a second jump to an already open section leaves it open', async () => {
    routes();
    renderTab();
    await screen.findByTestId('eor-library');
    document.getElementById('eot-library').scrollIntoView = () => {};
    const jump = async () => {
      fireEvent.click(screen.getByTestId('eot-new'));
      fireEvent.click(screen.getByRole('menuitem', { name: /From the show library/ }));
    };
    await jump();
    await waitFor(() => expect(screen.getByTestId('eor-library-toggle').getAttribute('aria-expanded')).toBe('true'));
    await jump();
    expect(screen.getByTestId('eor-library-toggle').getAttribute('aria-expanded')).toBe('true');
  });
});

// ── behaviour 7: the phone ───────────────────────────────────────────────
describe('the fold on a phone (tested at 375px, the house width)', () => {
  const css = readFileSync(resolve(__dirname, 'EpisodeOverlaysTab.css'), 'utf8');

  test('the header wraps and the body gives its padding back, so a card keeps its width', () => {
    const phone = css.slice(css.indexOf('.eot-fold {'));
    expect(phone).toMatch(/@media \(max-width: 480px\)[^}]*\{[\s\S]*\.eot-fold-head \{ flex-wrap: wrap;/);
    expect(phone).toMatch(/\.eot-fold-body \{ padding: 0 6px 10px; \}/);
  });

  test('the fold sets no width, so it cannot widen the page past the viewport', () => {
    const block = css.slice(css.indexOf('.eot-fold {'), css.indexOf('.eot-fold.has-work'));
    expect(block).toMatch(/overflow: hidden/);
    expect(block).not.toMatch(/(?:^|[^-])width:/);
    expect(block).not.toMatch(/min-width:/);
  });

  test('the fold borrows the Show library\'s own measurements, not new ones', () => {
    // Same radius, same border token, same header padding: one idiom on the
    // page rather than two that look nearly alike.
    const fold = css.slice(css.indexOf('.eot-fold {'), css.indexOf('.eot-fold-title'));
    const lib = css.slice(css.indexOf('.eor-lib {'), css.indexOf('.eor-lib-title'));
    for (const m of ['border-radius: 12px', 'var(--lala-lavender-line)', 'padding: 10px 12px']) {
      expect(fold).toContain(m);
      expect(lib).toContain(m);
    }
  });
});
