/**
 * Connect's screen list counts what links here over EVERY screen (A1;
 * Evoni, 2026-11-28), not only the drawable ones the list shows. A zone on
 * a screen with no picture still links to its destination, so its
 * destination is not an orphan.
 */
import { describe, test, expect } from 'vitest';
import { groupConnectScreens } from './ConnectScreenList';
import { incomingById } from '../../lib/phoneHubSummary';

const scr = (over) => ({ category: 'phone', generated: true, url: 'https://x/s.png', screen_links: [], ...over });
const HOME = scr({ id: 'home', name: 'Homepage', screen_links: [{ id: 'z-a', target: 'alerts' }] });
const ALERTS = scr({ id: 'alerts', name: 'Alerts', generated: false, url: null, screen_links: [{ id: 'z-b', target: 'basket' }] });
const BASKET = scr({ id: 'basket', name: 'Basket' });

const diagnostics = new Map([
  ['home', { counts: { tap: 1, icon: 0 }, missingTarget: 0, brokenTarget: 0 }],
  ['basket', { counts: { tap: 0, icon: 0 }, missingTarget: 0, brokenTarget: 0 }],
]);

// The list shows only the screens Connect can wire — Alerts has no canvas.
const LISTED = [HOME, BASKET];

describe('groupConnectScreens', () => {
  test('without a reach map it can only see the listed screens, and calls Basket an orphan', () => {
    const groups = groupConnectScreens({ screens: LISTED, diagnostics, homeId: 'home' });
    expect(groups.needs.map((g) => [g.screen.id, g.line])).toEqual([['basket', 'Nothing links here']]);
  });

  test('given the reach over every screen, Basket is Ready: Alerts links to it', () => {
    const reach = incomingById([HOME, ALERTS, BASKET]);
    const groups = groupConnectScreens({ screens: LISTED, diagnostics, homeId: 'home', reach });
    expect(groups.needs).toEqual([]);
    expect(groups.ready.map((g) => g.screen.id)).toEqual(['home', 'basket']);
  });

  test('a zone with no destination still puts its screen in Needs you', () => {
    const d = new Map(diagnostics);
    d.set('home', { counts: { tap: 1, icon: 0 }, missingTarget: 1, brokenTarget: 0 });
    const groups = groupConnectScreens({ screens: LISTED, diagnostics: d, homeId: 'home', reach: incomingById([HOME, ALERTS, BASKET]) });
    expect(groups.needs.map((g) => [g.screen.id, g.line])).toEqual([['home', '1 zone goes nowhere']]);
  });
});
