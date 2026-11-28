/**
 * The Map stage's reading of the phone (Evoni's mockup, 2026-10-08).
 */
import { test, expect } from 'vitest';
import { phoneFlowMap } from './phoneHubSummary';

const S = (id, links = [], extra = {}) => ({ id, name: id[0].toUpperCase() + id.slice(1), category: 'phone', generated: true, url: `https://x/${id}.png`, screen_links: links, ...extra });
const Z = (id, target, extra = {}) => ({ id, target, x: 1, y: 1, w: 5, h: 5, ...extra });
const ICONS = [{ id: 'ico-closet', name: 'Closet icon', category: 'phone_icon', url: 'https://x/i.png' }];

test('taps out of home, each marked onward, end or missing; no dead ends (Task #3162)', () => {
  const map = phoneFlowMap([
    S('home', [Z('z1', 'closet', { icon_overlay_id: 'ico-closet' }), Z('z2', 'camera', { label: 'Camera' }), Z('z3', 'gone')], { is_home: true }),
    S('closet', [Z('z4', 'home'), Z('z5', 'camera')]),
    S('camera'),
  ], ICONS);
  expect(map.home.id).toBe('home');
  expect(map.taps.map((t) => [t.label, t.state, t.onward])).toEqual([['Closet', 'onward', 2], ['Camera', 'end', 0], ['Zone 3', 'missing', 0]]);
  // Camera leads nowhere, but the phone's own Back brings Lala out.
  expect(map).not.toHaveProperty('deadEnds');
});

// A1 (Evoni, 2026-11-28): a screen with no picture is still a screen. It was
// left out of this list before, which hid a real orphan; it is now reported,
// because nothing links to it either.
test('a screen nothing leads to is not reachable, with or without a picture', () => {
  const map = phoneFlowMap([
    S('home', [Z('z1', 'closet')], { is_home: true }),
    S('closet', [Z('z2', 'home')]),
    S('hair'),
    { ...S('messages'), generated: false, url: null },
  ]);
  expect(map.unreachable.map((s) => s.id)).toEqual(['hair', 'messages']);
});

test('two zones on one screen opening the same screen are named', () => {
  const map = phoneFlowMap([
    S('home', [Z('z1', 'closet', { label: 'wallet' }), Z('z2', 'closet', { label: 'closet' })], { is_home: true }),
    S('closet', [Z('z3', 'home')]),
  ]);
  expect(map.openedTwice).toEqual([{ screen: expect.objectContaining({ id: 'home' }), target: expect.objectContaining({ id: 'closet' }), labels: ['wallet', 'closet'], zoneIds: ['z1', 'z2'] }]);
});

test('a screen with no taps of its own is an end, pinned home icon or not', () => {
  const map = phoneFlowMap([
    S('home', [Z('z1', 'camera'), Z('z2', 'home', { persistent: true })], { is_home: true }),
    S('camera'),
  ]);
  expect(map.taps[0].state).toBe('end');
});

test('no home screen: nothing to map', () => {
  expect(phoneFlowMap([]).home).toBeNull();
});

test('a Back zone leads back, not onward: the screen it is on is an end', () => {
  const map = phoneFlowMap([
    S('home', [Z('z1', 'closet'), Z('z2', 'feed')], { is_home: true }),
    S('closet', [Z('z3', 'home', { label: 'Back' })]),
    S('feed', [Z('z4', 'home', { label: 'Back' }), Z('z5', 'closet')]),
  ]);
  expect(map.taps.map((t) => [t.label, t.state, t.onward])).toEqual([['Zone 1', 'end', 0], ['Zone 2', 'onward', 1]]);
});


/**
 * CONFIGURED reachability versus RUNTIME navigation (Evoni, 2026-11-28).
 * Home → A → B, where A exists but has no picture. The graph must keep the
 * connections, B must not be called an orphan, A must not be called
 * drawable, and nothing may claim the journey works.
 */
test('Home → A (no picture) → B: wired up, B is not an orphan, and the walk stops at A', () => {
  const A = { ...S('a', [Z('z2', 'b')]), generated: false, url: null };
  const map = phoneFlowMap([
    S('home', [Z('z1', 'a')], { is_home: true }),
    A,
    S('b'),
  ]);
  // 1 + 2: both exist and the configured connections are preserved, so
  // neither is reported as unreachable.
  expect(map.unreachable.map((s) => s.id)).toEqual([]);
  // 5: the journey is NOT presented as usable — the walk stops at A, and B
  // is named as stranded behind it.
  expect(map.blocked).toHaveLength(1);
  expect(map.blocked[0].screen.id).toBe('a');
  expect(map.blocked[0].behind.map((x) => x.id)).toEqual(['b']);
  expect(map.blocked[0].needs).toBe('image');
});

test('a Map screen with no picture is drawable, so the walk goes straight through it', () => {
  const MAP = { ...S('m', [Z('z2', 'b')]), name: 'Map', generated: false, url: null };
  const map = phoneFlowMap([
    S('home', [Z('z1', 'm')], { is_home: true }),
    MAP,
    S('b'),
  ]);
  expect(map.unreachable).toEqual([]);
  expect(map.blocked).toEqual([]);
});

test('a screen reachable another way too is not reported as stranded', () => {
  const A = { ...S('a', [Z('z3', 'b')]), generated: false, url: null };
  const map = phoneFlowMap([
    S('home', [Z('z1', 'a'), Z('z2', 'b')], { is_home: true }),
    A,
    S('b'),
  ]);
  expect(map.blocked).toHaveLength(1);
  expect(map.blocked[0].screen.id).toBe('a');
  expect(map.blocked[0].behind).toEqual([]);   // b is reached directly from home
});
