/**
 * The scene stage on a browser that cannot composite VP9 alpha (Safari
 * transparency, Phase 1).
 *
 * `.esw-player video.is-cutout` paints a checkerboard, which tells the viewer
 * the background behind the video is gone. It was keyed off the mere
 * existence of url_cutout, so on every WebKit browser it appeared behind a
 * video rendering fully opaque with its background still in it. These cases
 * hold the class to the file that is actually playing.
 */
import { describe, test, expect } from 'vitest';
import { clipPlayback, clipSource, COMPAT_NOTE } from './EpisodeSceneWorkspace';

const KEYED = { id: 'k', url_cutout: 'https://x/t1.webm', url_raw: 'https://x/t1.mp4' };
const RAW_ONLY = { id: 'r', url_raw: 'https://x/t2.mp4' };
const CUTOUT_ONLY = { id: 'c', url_cutout: 'https://x/t3.webm' };

describe('a browser that CAN composite VP9 alpha — the existing path, unchanged', () => {
  test('the cut-out plays and the checkerboard is honest', () => {
    expect(clipPlayback(KEYED, { noAlpha: false })).toEqual({ url: 'https://x/t1.webm', cutout: true, fallback: false });
  });

  test('a clip with no cut-out plays its original, with no checkerboard', () => {
    expect(clipPlayback(RAW_ONLY, { noAlpha: false })).toEqual({ url: 'https://x/t2.mp4', cutout: false, fallback: false });
  });
});

describe('a browser that CANNOT composite VP9 alpha', () => {
  test('the original plays instead, and no transparency is claimed', () => {
    expect(clipPlayback(KEYED, { noAlpha: true })).toEqual({ url: 'https://x/t1.mp4', cutout: false, fallback: true });
  });

  test('a clip with ONLY a cut-out still plays it, but never claims transparency', () => {
    // Nothing else exists to show, so the file is still served; the flag is
    // what stops the checkerboard lying about it.
    expect(clipPlayback(CUTOUT_ONLY, { noAlpha: true })).toEqual({ url: 'https://x/t3.webm', cutout: false, fallback: false });
  });

  test('no clip at all', () => {
    expect(clipPlayback(null, { noAlpha: true })).toEqual({ url: null, cutout: false, fallback: false });
  });
});

describe('clipSource keeps its old contract for callers that want only a URL', () => {
  test('cut-out first where it can be composited', () => {
    expect(clipSource(KEYED, { noAlpha: false })).toBe('https://x/t1.webm');
    expect(clipSource(RAW_ONLY, { noAlpha: false })).toBe('https://x/t2.mp4');
    expect(clipSource(null, { noAlpha: false })).toBeNull();
  });

  test('original first where it cannot', () => {
    expect(clipSource(KEYED, { noAlpha: true })).toBe('https://x/t1.mp4');
  });
});


describe('the compatibility note is shown exactly when it is true', () => {
  const shows = (clip, noAlpha) => clipPlayback(clip, { noAlpha }).fallback;

  test('shown: a cut-out is saved and the original is standing in for it', () => {
    expect(shows(KEYED, true)).toBe(true);
  });

  test('NOT shown where transparent playback works', () => {
    expect(shows(KEYED, false)).toBe(false);
  });

  test('NOT shown when the clip has no cut-out at all', () => {
    expect(shows(RAW_ONLY, true)).toBe(false);
    expect(shows(RAW_ONLY, false)).toBe(false);
  });

  test('NOT shown with no clip', () => {
    expect(shows(null, true)).toBe(false);
  });

  test('NOT shown when the cut-out is the only file, because the original is not on screen', () => {
    // The note says "the original video is shown instead"; here it is not.
    expect(shows(CUTOUT_ONLY, true)).toBe(false);
  });

  test('the wording says saved, never missing or unfinished', () => {
    expect(COMPAT_NOTE).toMatch(/is saved/);
    expect(COMPAT_NOTE).not.toMatch(/missing|unfinished|failed|not ready/i);
  });
});
