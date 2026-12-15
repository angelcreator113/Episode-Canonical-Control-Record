/**
 * Production → Files → Footage: the clip player on a browser that cannot composite VP9
 * alpha (Safari transparency, Phase 1).
 *
 * The behaviour under test is the honesty of the player, not the codec: the
 * cut-out exists, the browser cannot draw it transparently, so the original
 * plays, the player SAYS the cut-out is saved but cannot be shown here, and
 * the checkerboard -- which means "the background behind this is gone" -- is
 * not painted over opaque footage.
 *
 * The real user-agent predicate is exercised, not a mock, so these cases fail
 * if the browser policy regresses.
 */
import { vi, describe, beforeEach, afterEach, test, expect } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../lib/rawClipsApi', async () => {
  const actual = await vi.importActual('../../lib/rawClipsApi');
  return {
    ...actual,
    rawClipsApi: { list: vi.fn(), upload: vi.fn(), update: vi.fn(), removeGreen: vi.fn(), remove: vi.fn(), beats: vi.fn() },
  };
});

import { rawClipsApi } from '../../lib/rawClipsApi';
import EpisodeRawFootageTab from './EpisodeRawFootageTab';

const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const IOS_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1';
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';

const KEYED = {
  id: 'c1', performer: 'lala', label: 'Closet take 1', duration_seconds: 10,
  url_raw: 'https://x/c1.mp4', url_cutout: 'https://x/c1.webm',
  key_status: 'done', key_strength: 'medium',
};

let realUa;
let realTouch;
const asBrowser = (ua, maxTouchPoints = 0) => {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true });
  Object.defineProperty(window.navigator, 'maxTouchPoints', { value: maxTouchPoints, configurable: true });
};

beforeEach(() => {
  realUa = window.navigator.userAgent;
  realTouch = window.navigator.maxTouchPoints;
  rawClipsApi.list.mockResolvedValue([KEYED]);
  rawClipsApi.beats.mockResolvedValue([]);
});

afterEach(() => {
  asBrowser(realUa, realTouch);
  vi.clearAllMocks();
});

const openPlayer = async () => {
  render(<EpisodeRawFootageTab episode={{ id: 'ep-1' }} />);
  await waitFor(() => expect(screen.getByLabelText('Play Closet take 1')).toBeTruthy());
  fireEvent.click(screen.getByLabelText('Play Closet take 1'));
};

describe.each([
  ['iPadOS Safari', IPAD, 0, /no browser on iPhone or iPad/i],
  ['iOS Chrome (CriOS)', IOS_CHROME, 0, /no browser on iPhone or iPad/i],
  ['macOS Safari', MAC_SAFARI, 0, /Use Chrome or Edge/],
])('%s: the cut-out is saved but cannot be drawn transparently', (_name, ua, touch, advice) => {
  beforeEach(() => asBrowser(ua, touch));

  test('the original plays, not the cut-out', async () => {
    await openPlayer();
    expect(screen.getByTestId('erf-video').getAttribute('src')).toBe('https://x/c1.mp4');
  });

  test('it says the cut-out is saved, and gives advice that is true on this device', async () => {
    await openPlayer();
    const note = screen.getByTestId('erf-no-alpha').textContent;
    expect(note).toMatch(/saved/);
    expect(note).toMatch(advice);
    expect(note).not.toMatch(/missing|isn't ready|not ready/i);
  });

  test('"Background removed" cannot be selected, so opaque footage is never labelled as keyed', async () => {
    await openPlayer();
    const cutoutBtn = screen.getByRole('button', { name: 'Background removed' });
    expect(cutoutBtn.disabled).toBe(true);
    fireEvent.click(cutoutBtn);
    expect(screen.getByTestId('erf-video').getAttribute('src')).toBe('https://x/c1.mp4');
  });

  test('Original stays available and selected', async () => {
    await openPlayer();
    const original = screen.getByRole('button', { name: 'Original' });
    expect(original.disabled).toBe(false);
    expect(original.getAttribute('aria-pressed')).toBe('true');
  });

  test('the transparency checkerboard is not painted over opaque footage', async () => {
    await openPlayer();
    expect(screen.getByTestId('erf-video').parentElement.className).not.toContain('is-checker');
  });

  test('the reason is reachable from the disabled control, not only announced', async () => {
    await openPlayer();
    const cutoutBtn = screen.getByRole('button', { name: 'Background removed' });
    const noteId = cutoutBtn.getAttribute('aria-describedby');
    expect(noteId).toBe('erf-no-alpha');
    const note = document.getElementById(noteId);
    expect(note).toBeTruthy();
    expect(note.getAttribute('role')).toBe('status');
    expect(note.textContent).toMatch(/saved/);
    expect(cutoutBtn.getAttribute('title')).toMatch(/saved/);
  });
});

describe.each([
  ['Android Chrome', ANDROID_CHROME],
])('%s: the existing VP9 path is untouched', (_name, ua) => {
  beforeEach(() => asBrowser(ua, 0));

  test('the cut-out plays by default, with the checkerboard, and no note', async () => {
    await openPlayer();
    const video = screen.getByTestId('erf-video');
    expect(video.getAttribute('src')).toBe('https://x/c1.webm');
    expect(video.parentElement.className).toContain('is-checker');
    expect(screen.queryByTestId('erf-no-alpha')).toBeNull();
    expect(screen.getByRole('button', { name: 'Background removed' }).disabled).toBe(false);
  });

  test('no compatibility description is attached where none is needed', async () => {
    await openPlayer();
    expect(screen.getByRole('button', { name: 'Background removed' }).getAttribute('aria-describedby')).toBeNull();
    expect(screen.getByTestId('erf-video').getAttribute('aria-describedby')).toBeNull();
  });

  test('toggling to Original still works', async () => {
    await openPlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Original' }));
    expect(screen.getByTestId('erf-video').getAttribute('src')).toBe('https://x/c1.mp4');
  });
});
