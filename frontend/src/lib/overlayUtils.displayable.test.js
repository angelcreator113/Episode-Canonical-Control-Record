/**
 * EXISTS versus DISPLAYABLE (A1; Evoni, 2026-11-28).
 *
 * The phone draws a screen when it is the Map — which draws the World
 * Foundation map and needs no upload of its own — or when it has its
 * picture. A screen that exists without a picture is still a screen: it
 * keeps its tap zones and its connections, and only its drawing is missing.
 */
import { describe, test, expect } from 'vitest';
import { isScreen, isDisplayable, isMapScreen, isGeneratedScreen } from './overlayUtils';

const scr = (over = {}) => ({ id: 's', name: 'Closet', category: 'phone', generated: true, url: 'https://x/s.png', ...over });

describe('isMapScreen', () => {
  test('the names the runtime recognises, however they are cased or spaced', () => {
    for (const name of ['Map', 'map', '  MAP  ', 'World Map', 'world-map', 'The Map']) {
      expect(isMapScreen({ name })).toBe(true);
    }
  });

  test('a name that merely contains one of them is not the Map', () => {
    for (const name of ['Mind Map', 'Sitemap', 'Map of the city', 'Maps', '']) {
      expect(isMapScreen({ name })).toBe(false);
    }
    expect(isMapScreen(null)).toBe(false);
  });
});

describe('isDisplayable', () => {
  test('a screen with its picture is drawable', () => {
    expect(isDisplayable(scr())).toBe(true);
  });

  test('a screen that exists without a picture is NOT drawable — and is still a screen', () => {
    const noPicture = scr({ generated: false, url: null });
    expect(isDisplayable(noPicture)).toBe(false);
    expect(isScreen(noPicture)).toBe(true);          // it exists
  });

  test('the Map is drawable with no picture at all: it draws the world map', () => {
    const map = scr({ name: 'Map', generated: false, url: null });
    expect(isDisplayable(map)).toBe(true);
    expect(isGeneratedScreen(map)).toBe(false);      // and it still has no picture
  });

  test('nothing is widened beyond the Map: a half-made screen stays undrawable', () => {
    // `generated` without a URL, and a URL without `generated`, are both what
    // they were before A1 — the hub's own isGeneratedScreen rule.
    expect(isDisplayable(scr({ url: null }))).toBe(false);
    expect(isDisplayable(scr({ generated: false }))).toBe(false);
  });

  test('an icon is never a drawable screen, even one named Map', () => {
    expect(isDisplayable({ id: 'i', name: 'Map', category: 'phone_icon', generated: true, url: 'https://x/i.png' })).toBe(false);
    expect(isDisplayable({ id: 'p', name: 'Map', category: 'production', url: 'https://x/p.png' })).toBe(false);
  });

  test('nothing at all is not drawable', () => {
    expect(isDisplayable(null)).toBe(false);
    expect(isDisplayable(undefined)).toBe(false);
  });
});
