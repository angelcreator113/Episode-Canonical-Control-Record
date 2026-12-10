/**
 * The monitor's unavailable-sound badge (D5b; Evoni, 2026-12-07).
 *
 * A sound with no url is counted and named in the badge's tooltip, whatever
 * the reason. These tests hold that element still while previewPlan changes
 * the WORDS: a take the server could not sign because it has no media bucket
 * is not a missing recording, and the badge must say which it is without
 * changing its count, its class or its shape.
 *
 * EditorPreview itself is not touched by that change -- that is the point of
 * testing it here: the reason is passed in, and this file proves the element
 * carries whatever it is given.
 */
import React from 'react';
import { describe, test, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import EditorPreview from './EditorPreview';

const frame = () => ({
  t: 500, beat: 1, scene: null, performers: [], pip: null, captions: [], overlays: [],
  mode: 'gameplay', prime_missing: false, scene_gap: false,
});
const sound = (over = {}) => ({
  key: 'dialogue:d1', lane: 'dialogue', kind: 'dialogue', label: 'Beat 1 · line 3',
  url: null, active: true, source_time_ms: 0, volume: 1, clipped: false, missing: null, muted: false,
  failed: false, ...over,
});
const draw = (sounds) => render(
  <EditorPreview
    frame={frame()} duration={6000} selectedId={null} onSelect={() => {}}
    hidden={{}} locked={{}} editable playing={false} rate={1} onToggle={() => {}}
    volume={1} onVolume={() => {}} muted={false} onMute={() => {}}
    sounds={sounds} failedVideo={{}} onVideoFailed={() => {}} onPrevEdit={() => {}} onNextEdit={() => {}}
  />,
);
const badge = () => document.querySelector('.tle-monitor-sound');

const BUCKET = "Audio playback is unavailable: the server's media bucket is not configured.";
const MISSING = "The approved take's file is missing";

describe('the unavailable-sound badge', () => {
  test('5 a sound unavailable for the configuration reason: the badge still counts it and the tooltip says why', () => {
    draw([sound({ missing: BUCKET })]);
    const b = badge();
    expect(b).toBeTruthy();
    // The count and the wording of the badge itself are untouched.
    expect(b.textContent).toBe('1 sound unavailable');
    expect(b.className).toBe('tle-monitor-sound');
    // The reason is carried through verbatim, and does not call it missing.
    expect(b.getAttribute('title')).toBe(`Beat 1 · line 3: ${BUCKET}`);
    expect(b.getAttribute('title')).not.toMatch(/file is missing/);
  });

  test('6 a genuinely missing take: the same badge, the same count, the old words', () => {
    draw([sound({ missing: MISSING })]);
    expect(badge().textContent).toBe('1 sound unavailable');
    expect(badge().getAttribute('title')).toBe(`Beat 1 · line 3: ${MISSING}`);
  });

  test('both reasons at once are listed one per line, and the count is the number of sounds', () => {
    draw([
      sound({ key: 'a', label: 'Beat 1 · line 1', missing: BUCKET }),
      sound({ key: 'b', label: 'Beat 2 · line 1', missing: MISSING }),
    ]);
    expect(badge().textContent).toBe('2 sounds unavailable');
    expect(badge().getAttribute('title').split('\n')).toEqual([
      `Beat 1 · line 1: ${BUCKET}`,
      `Beat 2 · line 1: ${MISSING}`,
    ]);
  });

  test('a sound that has its url is not in the badge at all, and with none there is no badge', () => {
    draw([sound({ url: 'https://cdn/ap1.webm', missing: null })]);
    expect(badge()).toBeNull();
    draw([]);
    expect(badge()).toBeNull();
  });

  test('a sound that failed to load still reports loading, not a reason it was never given', () => {
    draw([sound({ url: 'https://cdn/ap1.webm', failed: true, missing: null })]);
    expect(badge().getAttribute('title')).toBe('Beat 1 · line 3: could not load');
  });
});
