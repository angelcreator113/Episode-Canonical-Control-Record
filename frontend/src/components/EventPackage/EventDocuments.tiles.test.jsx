/**
 * E1 (Evoni, 2026-11-28): on the Episode Overlays board (layout="wide") a
 * settled document is a bounded thumbnail — its own drawn artwork where
 * there is some, a compact placeholder where there is not — and every other
 * caller keeps the full paper it renders today.
 *
 * The pixel side of E1 (the 196px tile, proportions, cropping, and the page
 * not moving as the documents land) is measured in real Chromium against the
 * real stylesheets: frontend/e2e/overlayDocTiles/run.cjs. jsdom has no
 * layout, so this file holds what jsdom can actually decide: which element
 * is rendered, for which state, in which layout.
 */
import React from 'react';
import { vi, describe, beforeEach, test, expect } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

vi.mock('../../services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));
import api from '../../services/api';
import EventDocuments from './EventDocuments';
import { resetUndoStore } from './useUndo';

const SHOP = {
  type: 'shopping_list', status: 'approved', version: 2, source: 'draft', history: [],
  items: [{ slot: 'dress', label: 'Find a statement piece' }, { slot: 'purse', label: 'Find a bag' }],
};
const OFFER = {
  type: 'offer_letter', status: 'approved', version: 1, source: 'draft', history: [], items: [],
  letter: {
    greeting: 'Dear Lala,', opening: 'Studio by Sable is pleased to offer you a partnership.',
    opportunity: 'We would love you to front the session.', next_steps: 'Reply to accept.',
    closing: 'Warm regards,', sender_name: 'Sable Moreau', sender_title: 'Founder',
  },
};
const DEAL = { offer_eligible: true, offer_terms: [], offer_terms_changed: false };
const EVENT = { id: 'ev-1', name: 'Rooftop Session', host_brand: 'Studio by Sable' };

const ART = 'https://assets.invalid/shopping-list.png';
const withArt = (doc, url = ART) => ({ ...doc, overlay: { url, version: doc.version, look_total: null } });

const reply = (data) => ({ data: { success: true, data } });
const board = (props = {}) => render(
  <EventDocuments showId="show-1" eventId="ev-1" event={EVENT} intro={false} layout="wide" {...props} />,
);
const eventPackage = (props = {}) => render(
  <EventDocuments showId="show-1" eventId="ev-1" event={EVENT} intro={false} {...props} />,
);

beforeEach(() => {
  vi.clearAllMocks();
  resetUndoStore();
  window.sessionStorage.clear();
});

describe('the Episode Overlays board shows bounded document thumbnails', () => {
  test("a document's own drawn artwork is the thumbnail, and no full paper is rendered in the tile", async () => {
    api.get.mockResolvedValue(reply({ shopping_list: withArt(SHOP), offer_letter: null, ...DEAL }));
    const { container } = board();

    const art = await screen.findByTestId('evd-thumb-art');
    expect(art.tagName).toBe('IMG');
    expect(art.getAttribute('src')).toBe(ART);
    // Named for a screen reader: the tile is the card's primary visual.
    expect(art.getAttribute('alt')).toMatch(/shopping list/i);
    // The tile is the bounded one, and holds no document paper.
    const tile = art.closest('.evd-stage');
    expect(tile.classList.contains('is-thumb')).toBe(true);
    expect(tile.querySelector('.evd-paper')).toBeNull();
    // Nothing regenerated it: the page only read the documents.
    expect(api.post).not.toHaveBeenCalled();
    expect(container.querySelectorAll('.evd-paper')).toHaveLength(0);
  });

  test('a document with no drawn artwork gets a placeholder naming it and its real state', async () => {
    api.get.mockResolvedValue(reply({ shopping_list: { ...SHOP, status: 'draft' }, offer_letter: null, ...DEAL }));
    board();

    const none = await screen.findByTestId('evd-thumb-none');
    expect(within(none).getByText('Shopping list')).toBeTruthy();
    expect(within(none).getByText('Draft')).toBeTruthy();
    // Never an unreadably scaled document in its place (decision 3).
    expect(none.closest('.evd-stage').querySelector('.evd-paper')).toBeNull();
    expect(screen.queryByTestId('evd-thumb-art')).toBeNull();
  });

  test('an approved document whose artwork is not drawn yet says so, and still reads Approved', async () => {
    api.get.mockResolvedValue(reply({ shopping_list: SHOP, offer_letter: null, ...DEAL }));
    board();

    const none = await screen.findByTestId('evd-thumb-none');
    expect(within(none).getByText('Approved')).toBeTruthy();
    expect(screen.getByTestId('evd-state-shopping_list').textContent).toBe('Approved');
  });

  test('each tile is reserved while the documents load, so the board does not grow around the producer', async () => {
    let resolve;
    api.get.mockReturnValue(new Promise((r) => { resolve = r; }));
    board();

    // Before the reply: a card per document, each with a reserved tile.
    const loading = await screen.findByTestId('evd-shopping_list-loading');
    expect(loading.querySelector('.evd-stage').classList.contains('is-thumb')).toBe(true);
    expect(screen.getByTestId('evd-offer_letter-loading')).toBeTruthy();
    expect(loading.closest('.evd-grid').getAttribute('aria-busy')).toBe('true');

    resolve(reply({ shopping_list: withArt(SHOP), offer_letter: withArt(OFFER), ...DEAL }));

    // After: the same two tiles, now with their artwork, and no busy state.
    await waitFor(() => expect(screen.getAllByTestId('evd-thumb-art')).toHaveLength(2));
    expect(screen.queryByTestId('evd-shopping_list-loading')).toBeNull();
    expect(screen.getByTestId('evd-shopping_list').closest('.evd-grid').getAttribute('aria-busy')).toBeNull();
  });

  test('editing still gets the room it has today: the editor replaces the thumbnail, not the reverse', async () => {
    api.get.mockResolvedValue(reply({ shopping_list: withArt(SHOP), offer_letter: null, ...DEAL }));
    board();

    await screen.findByTestId('evd-thumb-art');
    const card = screen.getByTestId('evd-shopping_list');
    fireEvent.click(within(card).getByRole('button', { name: /edit/i }));

    await screen.findByTestId('evd-editor-shopping_list');
    expect(screen.queryByTestId('evd-thumb-art')).toBeNull();
    expect(screen.getByTestId('evd-editor-shopping_list').closest('.evd-stage').classList.contains('is-thumb')).toBe(false);
  });
});

describe('every other caller is unchanged', () => {
  test('the Event Package still renders the full document paper, and no thumbnail', async () => {
    api.get.mockResolvedValue(reply({ shopping_list: withArt(SHOP), offer_letter: withArt(OFFER), ...DEAL }));
    const { container } = eventPackage();

    await waitFor(() => expect(container.querySelectorAll('.evd-paper').length).toBeGreaterThan(0));
    expect(screen.queryByTestId('evd-thumb-art')).toBeNull();
    expect(screen.queryByTestId('evd-thumb-none')).toBeNull();
    expect(container.querySelectorAll('.evd-stage.is-thumb')).toHaveLength(0);
  });

  test('the Event Package keeps its loading line and reserves no tiles', async () => {
    api.get.mockReturnValue(new Promise(() => {}));
    const { container } = eventPackage();

    expect(await screen.findByText('Loading documents…')).toBeTruthy();
    expect(container.querySelectorAll('.evd-stage.is-thumb')).toHaveLength(0);
    expect(screen.queryByTestId('evd-shopping_list-loading')).toBeNull();
  });

  test('approval and the overlay row are untouched by the thumbnail', async () => {
    api.get.mockResolvedValue(reply({ shopping_list: withArt(SHOP), offer_letter: null, ...DEAL }));
    board();

    await screen.findByTestId('evd-thumb-art');
    // The overlay's own row still reports the artwork beside the document.
    expect(screen.getByTestId('evd-overlay-shopping_list').textContent).toMatch(/Overlay ready/i);
    expect(screen.getByTestId('evd-state-shopping_list').textContent).toBe('Approved');
  });
});
