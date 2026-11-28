/**
 * The four facts, on the page (A1; Evoni, 2026-11-28):
 *
 *   EXISTS      every screen row, picture or not
 *   DISPLAYABLE what the runtime can draw — the Map needs no picture
 *   REACHABLE   what the zones wire up, crossing screens with no picture
 *   PREVIEWABLE what Start-on may offer, whether or not anything links there
 *
 * A zone pointing at a screen that is really there but has no picture yet is
 * not a zone pointing at a missing screen, and is not told to make one.
 */
import React from 'react';
import { vi, describe, beforeEach, afterEach, test, expect } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';

vi.mock('../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn() },
}));
vi.mock('../components/ScreenContentRenderer', () => ({ default: () => null }));
vi.mock('../components/phone/PhoneMapView', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, default: () => null };
});
vi.mock('../components/ScreenLinkEditor', () => ({ default: () => <div data-testid="view-zones" /> }));
vi.mock('../components/ContentZoneEditor', () => ({ default: () => <div data-testid="view-content" /> }));
vi.mock('../components/phone-editor/AIProposalReview', () => ({ default: () => null }));

import api from '../services/api';
import UIOverlaysTab from './UIOverlaysTab';

const SHOW = 's-1';
const scr = (over) => ({ category: 'phone', generated: true, show_id: SHOW, screen_links: [], ...over });

// Home → Alerts (exists, no picture) → Basket.
const HOME = scr({
  id: 'home', name: 'Homepage', is_home: true, url: 'https://x/home.png', asset_id: 'a-home',
  screen_links: [{ id: 'z-a', x: 8, y: 14, w: 12, h: 9, target: 'alerts', label: 'Alerts' }],
});
const ALERTS = scr({
  id: 'alerts', name: 'Alerts', generated: false, url: null, asset_id: 'a-alerts',
  screen_links: [{ id: 'z-b', x: 8, y: 30, w: 12, h: 9, target: 'basket', label: 'Basket' }],
});
const BASKET = scr({ id: 'basket', name: 'Basket', url: 'https://x/basket.png', asset_id: 'a-basket' });
// A Map screen with nothing uploaded: the runtime draws it anyway.
const MAP = scr({ id: 'map', name: 'Map', generated: false, url: null, asset_id: 'a-map' });

const answer = (rows) => {
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === `/api/v1/ui-overlays/${SHOW}`) return { data: { success: true, data: rows } };
    return { data: { success: true, data: [], missions: [] } };
  });
};

const draw = () => render(<UIOverlaysTab showId={SHOW} />);
const openStage = async (name) => {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${name}$`) }));
};

beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); });
afterEach(() => { cleanup(); localStorage.clear(); });

describe('a destination that exists but has no picture', () => {
  test('is not called a missing screen, and is named as needing a picture', async () => {
    answer([HOME, ALERTS, BASKET]);
    draw();
    await openStage('Map');
    const blocked = await screen.findByTestId('phone-map-blocked');
    // The screen is there — it needs a picture, not making.
    expect(blocked.textContent).toContain('Alerts');
    expect(blocked.textContent).toContain('no picture yet');
    expect(blocked.textContent).not.toMatch(/isn't on the phone|missing destination/i);
  });

  test('Basket is not reported as an orphan: Alerts links to it', async () => {
    answer([HOME, ALERTS, BASKET]);
    draw();
    await openStage('Map');
    await screen.findByTestId('phone-map-blocked');
    expect(screen.queryByTestId('phone-map-unreachable')).toBeNull();
    // ...and the Map does not claim the journey works.
    expect(screen.queryByTestId('phone-map-all-good')).toBeNull();
  });
});

describe("Connect's things-to-check names the two destinations apart", () => {
  // The home screen is the one the device already shows, so Connect opens on it.
  const openConnectOnHome = async () => {
    draw();
    await waitFor(() => expect(document.querySelector('.ph-device-name')?.textContent).toBe('Homepage'));
    await openStage('Connect');
    await waitFor(() => expect(document.querySelector('.zones-health')).toBeTruthy());
    return document.querySelector('.zones-health');
  };

  test('a destination that is on the phone but has no picture asks for the picture', async () => {
    answer([HOME, ALERTS, BASKET]);
    await openConnectOnHome();
    const health = document.querySelector('.zones-health');
    expect(health.textContent).toContain('no picture yet');
    expect(health.textContent).toContain('Alerts');
    // It is NOT called a screen that isn't on the phone: it is on the phone.
    expect(health.textContent).not.toMatch(/isn't on the phone/);
    // And it is counted among the things to check, not merely mentioned.
    expect(document.querySelector('.zones-health__label').textContent).toMatch(/^1 thing to check$/);
  });

  test("a destination that is not on the phone at all says exactly that", async () => {
    const GONE = scr({
      id: 'home', name: 'Homepage', is_home: true, url: 'https://x/home.png', asset_id: 'a-home',
      screen_links: [{ id: 'z-x', x: 8, y: 14, w: 12, h: 9, target: 'nowhere-at-all', label: 'Ghost' }],
    });
    answer([GONE, BASKET]);
    await openConnectOnHome();
    const health = document.querySelector('.zones-health');
    expect(health.textContent).toMatch(/isn't on the phone|broken target/i);
    expect(health.textContent).not.toContain('no picture yet');
  });
});

describe('Start-on offers what the phone can draw', () => {
  test('a Map screen with no picture is offered; a screen with no picture is not', async () => {
    answer([HOME, ALERTS, BASKET, MAP]);
    draw();
    await openStage('Preview');
    const start = await screen.findByLabelText(/Start on/i).catch(() => null)
      || within(await screen.findByText(/Start on/i).then(n => n.closest('label'))).getByRole('combobox');
    const names = Array.from(start.querySelectorAll('option')).map(o => o.textContent);
    expect(names).toContain('Map');          // drawable without a picture
    expect(names).toContain('Homepage');
    expect(names).toContain('Basket');
    expect(names).not.toContain('Alerts');   // nothing to draw
  });

  test('a screen nothing links to can still be opened deliberately', async () => {
    // Basket is wired from Alerts; Lonely is wired from nothing at all.
    const LONELY = scr({ id: 'lonely', name: 'Lonely', url: 'https://x/lonely.png', asset_id: 'a-lonely' });
    answer([HOME, LONELY]);
    draw();
    await openStage('Preview');
    const label = await screen.findByText(/Start on/i);
    const select = within(label.closest('label')).getByRole('combobox');
    expect(Array.from(select.querySelectorAll('option')).map(o => o.textContent)).toContain('Lonely');
  });
});

/**
 * Where the Preview starts (Evoni's review of #3957): one rule over the same
 * eligible list Start-on offers, so the phone never starts on a screen the
 * list does not contain — nor on nothing while the list has one.
 *
 * These read the PHONE, not the <select>: a select whose value matches no
 * option falls back to the first option in the DOM, so its value cannot tell
 * previewStart apart from null.
 */
describe('the Preview start screen', () => {
  const phone = () => document.querySelector('.phone-preview-stage__phone');
  const startSelect = async () => {
    const label = await screen.findByText(/Start on/i);
    return within(label.closest('label')).getByRole('combobox');
  };
  const options = (sel) => Array.from(sel.querySelectorAll('option')).map(o => o.textContent);

  test('a Map screen with no artwork, the only eligible screen, is where it starts', async () => {
    answer([MAP]);
    draw();
    await openStage('Preview');
    expect(options(await startSelect())).toEqual(['Map']);
    // The Map draws (PhoneMapView is stubbed to null here), so the phone
    // asks for neither a screen nor a picture.
    expect(phone().textContent).not.toMatch(/Select a screen|Not generated/);
  });

  test('a hidden Home is not the start, even while it is the selected screen', async () => {
    // The hub seeds activeScreen from the home screen without consulting the
    // hidden list, so this is the case where the two could disagree.
    localStorage.setItem(`phone_hub_hidden:${SHOW}`, JSON.stringify(['home']));
    answer([HOME, BASKET]);
    draw();
    await openStage('Preview');
    expect(options(await startSelect())).toEqual(['Basket']);
    await waitFor(() => expect(phone().querySelector('img')?.getAttribute('alt')).toBe('Basket'));
  });

  test('a screen marked generated with no URL is never the start', async () => {
    const HALF = scr({ id: 'half', name: 'Half', generated: true, url: null, asset_id: 'a-half' });
    answer([HALF, MAP]);
    draw();
    await openStage('Preview');
    expect(options(await startSelect())).toEqual(['Map']);
    // Starting on Half would draw nothing and say so.
    expect(phone().textContent).not.toMatch(/Not generated/);
  });

  test('no eligible screen at all: nothing is offered, and nothing is drawn', async () => {
    answer([ALERTS]);                        // exists, no picture, not the Map
    draw();
    await openStage('Preview');
    expect(options(await startSelect())).toEqual([]);
    // previewStart is null. PhonePreviewMode then falls back to a screen of
    // its own (its line 45: initialScreen || screens.find(isScreen)), so the
    // phone still mounts — on a screen it cannot draw, and it says so. That
    // internal fallback is Preview's own, untouched here; what this pins is
    // that nothing drawable is claimed.
    await waitFor(() => expect(phone().textContent).toMatch(/Not generated yet/));
    expect(phone().querySelector('img')).toBeNull();
  });

  test('picking an eligible screen starts there, and picking it again restarts it', async () => {
    answer([HOME, BASKET]);
    draw();
    await openStage('Preview');
    const sel = await startSelect();
    expect(options(sel)).toEqual(['Homepage', 'Basket']);   // home sorts first
    await waitFor(() => expect(phone().querySelector('img')?.getAttribute('alt')).toBe('Homepage'));
    fireEvent.change(sel, { target: { value: 'basket' } });
    await waitFor(() => expect(phone().querySelector('img')?.getAttribute('alt')).toBe('Basket'));
    // The existing restart behaviour: the phone is keyed on the pick, so the
    // same pick again remounts it rather than doing nothing.
    const before = phone().firstElementChild;
    fireEvent.change(sel, { target: { value: 'basket' } });
    await waitFor(() => expect(phone().firstElementChild).not.toBe(before));
  });
});

describe('the Build grid', () => {
  test('shows a screen with no picture, and says it needs one', async () => {
    answer([HOME, ALERTS, BASKET]);
    draw();
    await waitFor(() => expect(screen.getAllByTestId('screen-card-status').length).toBeGreaterThan(0));
    // Its card is there (it EXISTS) and its status asks for the picture.
    const statuses = screen.getAllByTestId('screen-card-status').map(n => n.textContent);
    expect(statuses.some(t => /No image/.test(t))).toBe(true);
    // Homepage and Basket have theirs, so only one card asks.
    expect(statuses.filter(t => /No image/.test(t))).toHaveLength(1);
  });
});
