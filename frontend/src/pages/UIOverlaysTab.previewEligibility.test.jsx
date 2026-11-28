/**
 * A1b — Preview hidden-screen eligibility (Evoni, 2026-11-28).
 *
 * VERIFIED VISIBILITY SEMANTICS, which these cases rest on. "Removed" is a
 * producer's own view preference, kept in this browser under
 * `phone_hub_hidden:<showId>` and written by nothing but UIOverlaysTab's
 * handleHideScreen. There is no server field, no API call, and the only
 * readers are UIOverlaysTab and PhoneHub. So hiding a screen:
 *   - excludes it from the show-level hub's lists and from its Preview;
 *   - does NOT exclude it from gameplay — EpisodeDetail drives the real
 *     play-through (its `playthrough={phone.playthrough}`) off its own
 *     `phone.overlays` and never reads this key;
 *   - does NOT exclude it from the episode's Lala's Phone tab, which has its
 *     own eligibility rule (playablePhoneScreens).
 * Narrowing Preview therefore changes the producer's preview and nothing
 * else. No new visibility rule is introduced here.
 *
 * Before A1b, Preview was handed every overlay, so when its own eligibility
 * list was empty PhonePreviewMode fell back to a row of its own — drawing a
 * hidden screen and letting a tap walk into more of them.
 */
import React from 'react';
import { vi, describe, beforeEach, afterEach, test, expect } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';

vi.mock('../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn() },
}));
vi.mock('../components/ScreenContentRenderer', () => ({ default: () => null }));
vi.mock('../components/ScreenLinkEditor', () => ({ default: () => <div data-testid="view-zones" /> }));
vi.mock('../components/ContentZoneEditor', () => ({ default: () => <div data-testid="view-content" /> }));

import api from '../services/api';
import UIOverlaysTab from './UIOverlaysTab';

const SHOW = 's-1';
const scr = (o) => ({ category: 'phone', generated: true, show_id: SHOW, screen_links: [], ...o });

const SECRET = scr({ id: 'secret', name: 'Secret', url: 'https://x/secret.png', asset_id: 'a-secret' });
const HOME = scr({
  id: 'home', name: 'Homepage', is_home: true, url: 'https://x/home.png', asset_id: 'a-home',
  screen_links: [{ id: 'z-s', x: 10, y: 10, w: 20, h: 20, target: 'secret', label: 'to secret' }],
});
const BASKET = scr({ id: 'basket', name: 'Basket', url: 'https://x/basket.png', asset_id: 'a-basket' });
// A Map screen draws the world map and needs no upload of its own.
const MAP = scr({ id: 'map', name: 'Map', generated: false, url: null, asset_id: 'a-map' });
// An icon: PhonePreviewMode reads the icons its zones draw from the same prop.
const ICON = { id: 'call_icon', name: 'Call', category: 'phone_icon', generated: true, url: 'https://x/call.png', asset_id: 'a-call' };

const hide = (...ids) => localStorage.setItem(`phone_hub_hidden:${SHOW}`, JSON.stringify(ids));
const answer = (rows) => vi.mocked(api.get).mockImplementation(async (url) => {
  if (url === `/api/v1/ui-overlays/${SHOW}`) return { data: { success: true, data: rows } };
  return { data: { success: true, data: [], missions: [] } };
});

const draw = () => render(<UIOverlaysTab showId={SHOW} />);
const openPreview = async () => fireEvent.click(await screen.findByRole('button', { name: /^Preview$/ }));
const phone = () => document.querySelector('.phone-preview-stage__phone');
const drawn = () => phone()?.querySelector('img')?.getAttribute('alt') ?? null;
const startSelect = () => {
  const label = screen.queryByText(/Start on/i);
  return label ? within(label.closest('label')).getByRole('combobox') : null;
};
const options = () => Array.from(startSelect()?.querySelectorAll('option') ?? []).map(o => o.textContent);

beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); });
afterEach(() => { cleanup(); localStorage.clear(); });

describe('a hidden Home', () => {
  test('is neither offered nor drawn; the next eligible screen is', async () => {
    hide('home');
    answer([HOME, BASKET, ICON]);
    draw();
    await openPreview();
    await waitFor(() => expect(drawn()).toBe('Basket'));
    expect(options()).toEqual(['Basket']);
    expect(drawn()).not.toBe('Homepage');
  });
});

describe('every eligible screen hidden', () => {
  test('Preview says there is nothing to play through, and draws no phone', async () => {
    hide('home', 'secret');
    answer([HOME, SECRET, ICON]);
    draw();
    await openPreview();
    const empty = await screen.findByTestId('phone-preview-empty');
    expect(empty.textContent).toContain('There is nothing to play through yet');
    // It names the reason — removed, not missing pictures — and offers the way back.
    expect(empty.textContent).toMatch(/removed from this phone/);
    expect(within(empty).getByRole('button', { name: 'Show removed screens in Build' })).toBeTruthy();
    expect(phone()).toBeNull();
  });

  test('nothing removed, just nothing drawable: it asks for a picture instead', async () => {
    answer([scr({ id: 'a', name: 'Alerts', generated: false, url: null })]);
    draw();
    await openPreview();
    const empty = await screen.findByTestId('phone-preview-empty');
    expect(empty.textContent).toMatch(/The one screen here needs a picture/);
    expect(empty.textContent).toMatch(/The Map draws itself/);
    expect(empty.textContent).not.toMatch(/removed from this phone/);
    expect(within(empty).getByRole('button', { name: 'Go to Build' })).toBeTruthy();
    expect(within(empty).queryByRole('button', { name: 'Show removed screens in Build' })).toBeNull();
  });

  test('no screens at all: it says that, and does not talk about pictures it cannot ask for', async () => {
    answer([ICON]);                       // an icon is not a screen
    draw();
    await openPreview();
    const empty = await screen.findByTestId('phone-preview-empty');
    expect(empty.textContent).toMatch(/This phone has no screens yet/);
    expect(empty.textContent).not.toMatch(/removed from this phone/);
  });
});

describe('mixed: some screens removed, the rest without a picture', () => {
  // The old copy branched on hiddenScreens.length alone, so this read as
  // "All 1 screens are removed" while a visible screen sat there needing a
  // picture (Evoni's review of #3958).
  test('it states both, and claims neither of the whole', async () => {
    hide('home');
    answer([HOME, scr({ id: 'a', name: 'Alerts', generated: false, url: null }), ICON]);
    draw();
    await openPreview();
    const empty = await screen.findByTestId('phone-preview-empty');
    expect(empty.textContent).toMatch(/1 screen is removed from this phone/);
    expect(empty.textContent).toMatch(/the one that is left needs a picture/);
    // It must NOT say every screen is removed, nor that nothing is removed.
    expect(empty.textContent).not.toMatch(/All 1 screens|The only screen is removed/);
    // Both ways out are offered, because either would help.
    expect(within(empty).getByRole('button', { name: 'Show removed screens in Build' })).toBeTruthy();
    expect(within(empty).getByRole('button', { name: 'Go to Build' })).toBeTruthy();
  });

  test('plural on both sides reads correctly', async () => {
    hide('home', 'basket');
    answer([HOME, BASKET,
      scr({ id: 'a', name: 'Alerts', generated: false, url: null }),
      scr({ id: 'b', name: 'Bills', generated: false, url: null })]);
    draw();
    await openPreview();
    const empty = await screen.findByTestId('phone-preview-empty');
    expect(empty.textContent).toMatch(/2 screens are removed from this phone/);
    expect(empty.textContent).toMatch(/the 2 that are left need a picture/);
  });
});

describe('a stale removed id', () => {
  // Removing a screen leaves its id in this browser's list; deleting the
  // screen later leaves the id behind. A stale id is not a screen and must
  // not be counted as one.
  test('an id for a screen that no longer exists is not counted as removed', async () => {
    hide('gone-long-ago');
    answer([scr({ id: 'a', name: 'Alerts', generated: false, url: null })]);
    draw();
    await openPreview();
    const empty = await screen.findByTestId('phone-preview-empty');
    // One visible screen needing a picture — nothing removed.
    expect(empty.textContent).toMatch(/The one screen here needs a picture/);
    expect(empty.textContent).not.toMatch(/removed from this phone/);
    expect(within(empty).queryByRole('button', { name: 'Show removed screens in Build' })).toBeNull();
  });

  test('a stale id alongside a real removal counts only the real one', async () => {
    hide('home', 'gone-long-ago');
    answer([HOME, scr({ id: 'a', name: 'Alerts', generated: false, url: null })]);
    draw();
    await openPreview();
    const empty = await screen.findByTestId('phone-preview-empty');
    expect(empty.textContent).toMatch(/1 screen is removed from this phone/);
    expect(empty.textContent).not.toMatch(/2 screens are removed/);
  });
});

describe('navigation out of a visible screen into a hidden one', () => {
  test('the tap does not open it: the phone stays where it was', async () => {
    hide('secret');                       // Homepage is visible and links to it
    answer([HOME, SECRET, ICON]);
    draw();
    await openPreview();
    await waitFor(() => expect(drawn()).toBe('Homepage'));
    const hit = phone().querySelector('[title="to secret"]');
    expect(hit).toBeTruthy();             // the zone is still drawn
    fireEvent.click(hit);
    await new Promise((r) => setTimeout(r, 450));
    expect(drawn()).toBe('Homepage');     // and it went nowhere
    expect(drawn()).not.toBe('Secret');
  });
});

describe("the phone's own Reset and Home", () => {
  // Both read `homeScreen`, which PhonePreviewMode computes from the same
  // `screens` prop (its :49 memo, used by resetState at :174 and goHome at
  // :336). With every overlay passed in, a hidden home screen won them.
  test('Reset does not land on a hidden home screen', async () => {
    hide('home');
    answer([HOME, BASKET, ICON]);
    draw();
    await openPreview();
    await waitFor(() => expect(drawn()).toBe('Basket'));
    fireEvent.click(within(phone().closest('.phone-preview-stage')).getByTitle(/Reset/i));
    await new Promise((r) => setTimeout(r, 120));
    expect(drawn()).not.toBe('Homepage');
  });
});

describe('a Map screen with no uploaded artwork', () => {
  test('is eligible: offered, drawn, and not treated as missing', async () => {
    answer([MAP, ICON]);
    draw();
    await openPreview();
    await waitFor(() => expect(screen.queryByTestId('phone-preview-empty')).toBeNull());
    expect(options()).toEqual(['Map']);
    expect(phone()).toBeTruthy();
    expect(phone().textContent).not.toMatch(/Select a screen|Not generated/);
  });

  test('hiding it removes it like any other screen', async () => {
    hide('map');
    answer([MAP, ICON]);
    draw();
    await openPreview();
    expect(await screen.findByTestId('phone-preview-empty')).toBeTruthy();
  });
});

describe('direct Start-on selection and restart', () => {
  test('a pick starts there, and the same pick again restarts it', async () => {
    answer([HOME, BASKET, ICON]);
    draw();
    await openPreview();
    await waitFor(() => expect(drawn()).toBe('Homepage'));
    const sel = startSelect();
    fireEvent.change(sel, { target: { value: 'basket' } });
    await waitFor(() => expect(drawn()).toBe('Basket'));
    const before = phone().firstElementChild;
    fireEvent.change(sel, { target: { value: 'basket' } });
    await waitFor(() => expect(phone().firstElementChild).not.toBe(before));
    expect(drawn()).toBe('Basket');
  });
});

describe("the show's icons still reach the phone", () => {
  test('a zone placed from an icon keeps its picture', async () => {
    // Regression guard: PhonePreviewMode reads icons from the same `screens`
    // prop, so handing it only the eligible SCREENS would silently strip
    // every zone's icon image.
    const withIcon = scr({
      id: 'home', name: 'Homepage', is_home: true, url: 'https://x/home.png', asset_id: 'a-home',
      screen_links: [{ id: 'z-i', x: 10, y: 10, w: 20, h: 20, target: 'basket', icon_overlay_id: 'call_icon' }],
    });
    answer([withIcon, BASKET, ICON]);
    draw();
    await openPreview();
    await waitFor(() => expect(drawn()).toBe('Homepage'));
    const srcs = Array.from(phone().querySelectorAll('img')).map(i => i.getAttribute('src'));
    expect(srcs).toContain('https://x/call.png');
  });
});
