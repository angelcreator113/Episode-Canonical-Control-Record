/**
 * E3: the screens' zone diagnostics, after the move out of UIOverlaysTab.
 *
 * The Phone Hub's own suites (UIOverlaysTab, PhoneHub, ConnectScreenList,
 * PhoneSetupGuide, phoneHubSummary) are the equivalence proof that the move
 * changed nothing — they pass untouched. This file pins the function's own
 * contract, so the readiness board can rely on it directly.
 */
import { describe, test, expect } from 'vitest';
import { phoneScreenDiagnostics, zonesOverlap, findZoneOverlapPairs } from './phoneScreenDiagnostics';
import { screenCardStatus } from './phoneHubSummary';

const screen = (id, over = {}) => ({ id, name: id, category: 'screen', generated: true, url: `https://img/${id}.png`, ...over });
const zone = (over = {}) => ({ id: `z-${Math.random().toString(36).slice(2, 7)}`, x: 0, y: 0, w: 10, h: 10, ...over });

describe('phoneScreenDiagnostics', () => {
  test('a screen whose zones all have a destination has no issues', () => {
    const d = phoneScreenDiagnostics([
      screen('home', { screen_links: [zone({ target: 'closet' })] }),
      screen('closet'),
    ]);
    const home = d.get('home');
    expect(home.issues).toEqual([]);
    expect(home.severity).toBe('ok');
    expect(home.missingTarget).toBe(0);
    expect(home.brokenTarget).toBe(0);
    expect(home.counts).toEqual({ tap: 1, icon: 0, content: 0 });
  });

  test('a zone with no target is counted and named', () => {
    const d = phoneScreenDiagnostics([screen('home', { screen_links: [zone({ target: null })] })]);
    const home = d.get('home');
    expect(home.missingTarget).toBe(1);
    expect(home.issues.join(' ')).toMatch(/missing a target/);
    expect(home.issueItems.some((i) => i.id === 'home-missing-target')).toBe(true);
    expect(home.severity).toBe('warn');
  });

  test('a destination that is not on the phone is a broken target, and an error', () => {
    const d = phoneScreenDiagnostics([screen('home', { screen_links: [zone({ target: 'nowhere' })] })]);
    const home = d.get('home');
    expect(home.brokenTarget).toBe(1);
    expect(home.severity).toBe('error');
    expect(home.issues.join(' ')).toMatch(/isn't on the phone/);
  });

  test('a destination that exists but has no picture is its own, softer issue', () => {
    const d = phoneScreenDiagnostics([
      screen('home', { screen_links: [zone({ target: 'closet' })] }),
      screen('closet', { generated: false, url: null }),
    ]);
    const home = d.get('home');
    // On the phone, so not broken; it just cannot be drawn yet.
    expect(home.brokenTarget).toBe(0);
    expect(home.severity).toBe('warn');
    expect(home.issues.join(' ')).toMatch(/no picture yet/);
    // And a screen with no picture is not itself diagnosed (it cannot be drawn).
    expect(d.has('closet')).toBe(false);
  });

  test('an out-of-bounds zone is an error and offers the one-click fix', () => {
    const d = phoneScreenDiagnostics([screen('home', { screen_links: [zone({ id: 'z1', target: 'home', x: 95, w: 20 })] })]);
    const home = d.get('home');
    expect(home.severity).toBe('error');
    const item = home.issueItems.find((i) => i.id === 'home-invalid-bounds');
    expect(item.fix).toEqual({ kind: 'move-inside', zoneIds: ['z1'] });
  });

  test('a content zone with no type is reported, and counted under content', () => {
    const d = phoneScreenDiagnostics([screen('home', {
      screen_links: [zone({ target: 'home' })],
      content_zones: [{ id: 'c1' }, { id: 'c2', content_type: 'notifications' }],
    })]);
    const home = d.get('home');
    expect(home.counts.content).toBe(2);
    expect(home.issues.join(' ')).toMatch(/content zone is unassigned/);
    expect(home.issueItems.find((i) => i.id === 'home-content-untyped').mode).toBe('content');
  });

  test('an icon zone counts as an icon, not a tap', () => {
    const d = phoneScreenDiagnostics([screen('home', {
      screen_links: [zone({ target: 'home', icon_url: 'https://img/i.png' }), zone({ target: 'home' })],
    })]);
    expect(d.get('home').counts).toEqual({ tap: 1, icon: 1, content: 0 });
  });

  test('unsaved Connect zones are used for the screen being edited, and only that one', () => {
    const overlays = [
      screen('home', { screen_links: [zone({ target: 'home' })] }),
      screen('mail', { screen_links: [zone({ target: 'home' })] }),
    ];
    const saved = phoneScreenDiagnostics(overlays);
    expect(saved.get('home').missingTarget).toBe(0);

    const draft = phoneScreenDiagnostics(overlays, {
      draftScreenId: 'home',
      tapZonesDraft: [zone({ target: null })],
    });
    expect(draft.get('home').missingTarget).toBe(1);   // the draft is read
    expect(draft.get('mail').missingTarget).toBe(0);   // its neighbour is not
  });

  test('a caller with no editor passes no drafts and reads every screen as saved', () => {
    const overlays = [screen('home', { screen_links: [zone({ target: 'home' })] })];
    expect(phoneScreenDiagnostics(overlays)).toEqual(phoneScreenDiagnostics(overlays, {}));
  });

  test('it feeds screenCardStatus, so an image with an unlinked zone is not Ready', () => {
    const overlays = [screen('mail', { screen_links: [zone({ target: null })] })];
    const diagnostics = phoneScreenDiagnostics(overlays).get('mail');
    const status = screenCardStatus({ hasImage: true, diagnostics, isHome: false, incoming: 1 });
    expect(status.ready).toBe(false);
    expect(status.next).toBe('links');
  });

  test('zonesOverlap and findZoneOverlapPairs moved with it', () => {
    expect(zonesOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 })).toBe(true);
    expect(zonesOverlap({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 20, w: 10, h: 10 })).toBe(false);
    expect(findZoneOverlapPairs([
      { id: 'a', x: 0, y: 0, w: 10, h: 10 },
      { id: 'b', x: 5, y: 5, w: 10, h: 10 },
      { id: 'c', x: 50, y: 50, w: 10, h: 10 },
    ])).toEqual([['a', 'b']]);
  });

  test('an overlapping pair is reported on the screen', () => {
    const d = phoneScreenDiagnostics([screen('home', {
      screen_links: [
        { id: 'a', target: 'home', x: 0, y: 0, w: 10, h: 10 },
        { id: 'b', target: 'home', x: 5, y: 5, w: 10, h: 10 },
      ],
    })]);
    const home = d.get('home');
    expect(home.issues.join(' ')).toMatch(/overlap/);
    expect(home.issueItems.find((i) => i.id === 'home-overlap').zoneId).toBe('a');
  });

  test('no screens, or only icons, gives an empty map', () => {
    expect(phoneScreenDiagnostics([]).size).toBe(0);
    expect(phoneScreenDiagnostics([{ id: 'i', category: 'phone_icon', url: 'u', generated: true }]).size).toBe(0);
  });
});
