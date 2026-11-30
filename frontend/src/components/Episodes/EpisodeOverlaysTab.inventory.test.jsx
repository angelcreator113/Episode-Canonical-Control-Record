/**
 * The artwork inventory on the Episode Overlays page (Evoni, 2026-11-29).
 *
 * The count says how much of the artwork this episode can have is made. An
 * optional piece nobody made, and a piece the episode cannot have, are left
 * out — before this, such an episode read "1 still needed" for ever with no
 * action that could satisfy it.
 */
import React from 'react';
import { vi, describe, beforeEach, test, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), request: vi.fn() },
}));

import api from '../../services/api';
import EpisodeOverlaysTab from './EpisodeOverlaysTab';

const ok = (data) => Promise.resolve({ data: { success: true, data } });
const piece = (key, label, status, requirement, extra = {}) => ({
  key, label, status, requirement, image_url: status === 'not_made' ? null : 'u',
  asset_id: status === 'not_made' ? null : `a-${key}`, cost: { free: 'Costs nothing.' }, ...extra,
});
const EVENT = { id: 'ev-1', show_id: 'sh-1', name: 'Rooftop Session' };

function routes(pieces, event = null) {
  api.get.mockImplementation((url) => {
    if (url === '/api/v1/episodes/ep-1/overlays') return ok({ episode_id: 'ep-1', show_id: 'sh-1', pieces, wardrobe: [], event });
    if (url === '/api/v1/episodes/ep-1/title-card') {
      return ok({ title: 'Gala Night', approved: true, card: null, overlay: null, offer: { offered: false }, overlay_offer: { offered: false } });
    }
    if (url === '/api/v1/episodes/ep-1/edit/sources') return ok({ images: [], images_unresolved: [], can_place: { overlay: true } });
    if (url === '/api/v1/ui-overlays/sh-1/frame') return Promise.resolve({ data: { frame_url: null } });
    if (url.startsWith('/api/v1/ui-overlays/sh-1')) return ok([]);
    if (url.endsWith('/documents')) return ok({ shopping_list: null, offer_letter: null, offer_eligible: false, offer_terms: [] });
    return ok([]);
  });
}

const renderTab = () => render(
  <MemoryRouter><EpisodeOverlaysTab episode={{ id: 'ep-1', title: 'Gala Night' }} showId="sh-1" /></MemoryRouter>,
);

const inventory = async () => (await screen.findByTestId('eot-still-needed')).textContent;

beforeEach(() => { vi.clearAllMocks(); });

describe('the artwork inventory count', () => {
  test('no event: the lettering is the only applicable piece', async () => {
    routes([
      piece('title_overlay', 'Title overlay', 'approved', 'format'),
      piece('framed_card', 'Full-screen framed card', 'not_made', 'optional'),
      piece('invitation', 'Invitation', 'not_made', 'not_applicable'),
    ]);
    renderTab();
    // Not "1 of 3" and not "2 still needed": neither the unmade optional card
    // nor the impossible invitation is a gap this episode could close.
    expect(await inventory()).toBe('Artwork: 1 of 1 made');
  });

  test('an ordinary event: the invitation and shopping list count', async () => {
    routes([
      piece('title_overlay', 'Title overlay', 'approved', 'format'),
      piece('framed_card', 'Full-screen framed card', 'not_made', 'optional'),
      piece('invitation', 'Invitation', 'approved', 'format', { event: EVENT }),
      piece('shopping_list_doc', 'Shopping list', 'not_made', 'format'),
    ], EVENT);
    renderTab();
    expect(await inventory()).toBe('Artwork: 2 of 3 made');
  });

  test('a deal event: the offer letter counts too', async () => {
    routes([
      piece('title_overlay', 'Title overlay', 'approved', 'format'),
      piece('framed_card', 'Full-screen framed card', 'not_made', 'optional'),
      piece('invitation', 'Invitation', 'approved', 'format', { event: EVENT }),
      piece('shopping_list_doc', 'Shopping list', 'approved', 'format'),
      piece('offer_letter_doc', 'Offer letter', 'not_made', 'format'),
    ], EVENT);
    renderTab();
    expect(await inventory()).toBe('Artwork: 3 of 4 made');
  });

  test('an optional card that was made counts, and reaching 5 of 5 is possible', async () => {
    routes([
      piece('title_overlay', 'Title overlay', 'approved', 'format'),
      piece('framed_card', 'Full-screen framed card', 'approved', 'optional'),
      piece('invitation', 'Invitation', 'approved', 'format', { event: EVENT }),
      piece('shopping_list_doc', 'Shopping list', 'approved', 'format'),
    ], EVENT);
    renderTab();
    expect(await inventory()).toBe('Artwork: 4 of 4 made');
  });

  test('an outdated optional card still counts, and still asks for attention', async () => {
    routes([
      piece('title_overlay', 'Title overlay', 'approved', 'format'),
      piece('framed_card', 'Full-screen framed card', 'outdated', 'optional', { made_for: 'An Older Title' }),
    ]);
    renderTab();
    expect(await inventory()).toBe('Artwork: 1 of 2 made');
    expect(screen.getByTestId('eot-status-framed_card').textContent).toBe('Outdated');
  });

  test('only the card is approved and the lettering is absent', async () => {
    routes([
      piece('title_overlay', 'Title overlay', 'not_made', 'format'),
      piece('framed_card', 'Full-screen framed card', 'approved', 'optional'),
    ]);
    renderTab();
    // The card does not stand in for the lettering here: the format asks for
    // the lettering and it is missing, so the inventory says 1 of 2.
    expect(await inventory()).toBe('Artwork: 1 of 2 made');
    expect(screen.getByTestId('eot-status-title_overlay').textContent).toBe('Not made');
    expect(screen.getByTestId('eot-status-framed_card').textContent).toBe('Approved');
  });

  test('the card is titled by the label the server sends, which now says optional', async () => {
    // episodeOverlaysService sends 'Full-screen title card (optional)'; the
    // page renders that string, so the two are asserted together: the
    // service test pins the wording, this pins that the page shows it.
    routes([piece('framed_card', 'Full-screen title card (optional)', 'approved', 'optional')]);
    renderTab();
    const card = await screen.findByTestId('eot-piece-framed_card');
    expect(card.querySelector('.eot-piece-title').textContent).toBe('Full-screen title card (optional)');
  });

  test('the count names what it measures', async () => {
    routes([piece('title_overlay', 'Title overlay', 'approved', 'format')]);
    renderTab();
    const el = await screen.findByTestId('eot-still-needed');
    expect(el.getAttribute('title')).toMatch(/does not count what the script asks for/);
  });
});
