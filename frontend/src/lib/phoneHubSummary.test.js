/**
 * The Phone Hub's header tiles and phone caption (Evoni's mock, 2026-10-07):
 * counted by the screen cards' Ready rule, icons apart from screens.
 */
import { describe, test, expect } from 'vitest';
import { phoneHubTiles, screenCaption, homeScreenOf, incomingById, screenCardStatus } from './phoneHubSummary';

const scr = (id, over = {}) => ({ id, name: id, category: 'phone', generated: true, url: `https://x/${id}.png`, screen_links: [], ...over });
const HOME = scr('home', { is_home: true, screen_links: [{ id: 'z1', target: 'feed', icon_overlay_id: 'i1' }] });
const FEED = scr('feed');
const LOST = scr('lost');
const BLANK = scr('blank', { generated: false, url: null });
const ICON = { id: 'i1', name: 'Feed icon', category: 'phone_icon', generated: true, url: 'https://x/i1.png' };
const diag = new Map([
  ['home', { counts: { tap: 0, icon: 1, content: 0 }, missingTarget: 0, brokenTarget: 0 }],
  ['feed', { counts: { tap: 2, icon: 0, content: 0 }, missingTarget: 0, brokenTarget: 0 }],
  ['lost', { counts: { tap: 0, icon: 0, content: 0 }, missingTarget: 0, brokenTarget: 0 }],
]);

describe('phoneHubTiles', () => {
  test('ready counts screens by the card rule; icons are counted apart', () => {
    const tiles = phoneHubTiles([HOME, FEED, LOST, BLANK, ICON], diag);
    // home: home screen, all zones linked → ready; feed: linked from home → ready;
    // lost: nothing links here; blank: no image.
    expect(tiles).toEqual([
      { key: 'ready', value: '2/4', label: 'screens ready' },
      { key: 'screens', value: '4', label: 'screens' },
      { key: 'icons', value: '1', label: 'icon' },
    ]);
  });

  test('a zone with no destination keeps its screen out of ready', () => {
    const d = new Map(diag); d.set('home', { ...diag.get('home'), missingTarget: 1 });
    expect(phoneHubTiles([HOME, FEED], d)[0].value).toBe('1/2');
  });

  test('no rows reads 0/0', () => {
    expect(phoneHubTiles([], new Map()).map(t => t.value)).toEqual(['0/0', '0', '0']);
  });
});

describe('screenCaption', () => {
  test('tap zones and icons from the diagnostics', () => {
    expect(screenCaption(FEED, diag)).toBe('2 tap zones');
    expect(screenCaption(HOME, diag)).toBe('1 icon');
    const both = new Map([['feed', { counts: { tap: 1, icon: 3 } }]]);
    expect(screenCaption(FEED, both)).toBe('1 tap zone · 3 icons');
  });

  test('says when there is nothing yet', () => {
    expect(screenCaption(LOST, diag)).toBe('No tap zones yet');
    expect(screenCaption(BLANK, diag)).toBe('No image yet');
    expect(screenCaption(null, diag)).toBeNull();
  });
});

describe('homeScreenOf and incomingById', () => {
  test('home is the marked screen, else the first with an image', () => {
    expect(homeScreenOf([FEED, HOME]).id).toBe('home');
    expect(homeScreenOf([BLANK, FEED]).id).toBe('feed');
  });

  test('incoming counts zones that lead to each screen', () => {
    expect(incomingById([HOME, FEED]).get('feed')).toBe(1);
    expect(incomingById([HOME, FEED]).get('home')).toBeUndefined();
  });
});

test('incomingById: a screen linking to itself does not reach itself', () => {
  const reach = incomingById([
    { id: 'a', category: 'phone', screen_links: [{ id: 'z1', target: 'a' }, { id: 'z2', target: 'b' }] },
    { id: 'b', category: 'phone', screen_links: [{ id: 'z3', target: 'a' }] },
  ]);
  expect(reach.get('a')).toBe(1);
  expect(reach.get('b')).toBe(1);
});


/**
 * The four facts stay apart (A1; Evoni, 2026-11-28): a picture, what the
 * phone can draw, what links here, and what the card therefore asks for.
 */
describe('a screen the phone can draw without a picture', () => {
  const MAP = { id: 'map', name: 'Map', category: 'phone', generated: false, url: null, screen_links: [] };

  test('the card says it draws the map and asks for nothing', () => {
    const st = screenCardStatus({ hasImage: false, displayable: true, diagnostics: { counts: { tap: 0, icon: 0 } }, isHome: true });
    expect(st.lines[0]).toEqual({ key: 'image', text: '✓ Draws the map', warn: false });
    expect(st.next).toBeNull();
    expect(st.ready).toBe(true);
  });

  test('a screen with no picture that the phone cannot draw still asks for one', () => {
    const st = screenCardStatus({ hasImage: false, displayable: false, isHome: true });
    expect(st.lines[0]).toEqual({ key: 'image', text: '⚠ No image', warn: true });
    expect(st.next).toBe('image');
  });

  test('displayable defaults to hasImage, so every existing caller is unchanged', () => {
    expect(screenCardStatus({ hasImage: false, isHome: true }).next).toBe('image');
    expect(screenCardStatus({ hasImage: true, diagnostics: { counts: { tap: 1, icon: 0 } }, isHome: true }).ready).toBe(true);
  });

  test('it can be the home screen', () => {
    expect(homeScreenOf([MAP, BLANK]).id).toBe('map');
  });

  test('and it counts as ready in the header tiles', () => {
    const tiles = phoneHubTiles([MAP], new Map([['map', { counts: { tap: 0, icon: 0 }, missingTarget: 0, brokenTarget: 0 }]]));
    expect(tiles[0]).toEqual({ key: 'ready', value: '1/1', label: 'screens ready' });
  });
});

describe('incoming counts every screen that exists', () => {
  test('a zone on a screen with no picture still links to its destination', () => {
    const noPicture = { id: 'a', name: 'A', category: 'phone', generated: false, url: null, screen_links: [{ id: 'z', target: 'b' }] };
    const b = { id: 'b', name: 'B', category: 'phone', generated: true, url: 'https://x/b.png', screen_links: [] };
    expect(incomingById([noPicture, b]).get('b')).toBe(1);
  });
});
