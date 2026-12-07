/**
 * The saved clip's refresh budget (D5b).
 *
 * A clip's `url` is a short-lived signed GET, so one that will not play may
 * simply have expired: the panel asks the page to re-read the episode's clips.
 * That ask is bounded two ways -- once per (clip, url), and at most twice per
 * clip -- and the per-clip budget goes back when the clip plays to its END,
 * which is proof the object is there. A clip that dies part-way never refills,
 * so a run of failures still terminates.
 *
 * This file exists because the budget restoration at this site shipped in
 * 4a2329f86 WITHOUT a test, on the strength of matching a pattern. Pattern
 * matching is not evidence.
 */
import { vi, describe, beforeEach, afterEach, test, expect } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

vi.mock('../../hooks/useVoiceRecorder', () => ({
  default: () => ({ status: 'idle', error: null, elapsed: 0, take: null, start: vi.fn(), stop: vi.fn(), discard: vi.fn() }),
}));
vi.mock('../../lib/voiceClipsApi', async (orig) => ({
  ...(await orig()),
  voiceClipsApi: { list: vi.fn(), save: vi.fn(), remove: vi.fn() },
}));

import VoiceRecordPanel from './VoiceRecord';

const LINE = { beatNumber: 8, lineIndex: 0, speaker: 'Lala', text: 'Gorgeous darling, truly gorgeous.' };
const clipWith = (url) => ({ id: 'v1', line_text: LINE.text, url, duration_seconds: 7.5 });

const audio = () => screen.getByTestId('vr-clip-audio');
// The panel never calls the resolver inline -- it defers to a microtask, so a
// failure has to be flushed before the ask is visible.
const boom = async () => {
  fireEvent.error(audio());
  await act(async () => { await Promise.resolve(); });
};

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

function show(onFailed, url = 'https://signed/v1-0') {
  const view = render(<VoiceRecordPanel episodeId="ep-1" line={LINE} clip={clipWith(url)} onFailed={onFailed} onClose={() => {}} />);
  const rerenderWith = (next) => view.rerender(
    <VoiceRecordPanel episodeId="ep-1" line={LINE} clip={clipWith(next)} onFailed={onFailed} onClose={() => {}} />,
  );
  return { ...view, rerenderWith };
}

describe('VoiceRecord: the saved clip refresh budget', () => {
  test('one ask per url, two per clip, then the failure line stands', async () => {
    let n = 0;
    // Each re-read signs a NEW url, which is exactly why a per-url bound alone
    // would never stop: the page would re-read for ever.
    const onFailed = vi.fn(async () => { n += 1; });
    const { rerenderWith } = show(onFailed);

    await boom();
    expect(onFailed).toHaveBeenCalledTimes(1);
    rerenderWith(`https://signed/v1-${n}`);

    await boom();
    expect(onFailed).toHaveBeenCalledTimes(2);
    rerenderWith(`https://signed/v1-${n}`);

    // Capped: a third distinct url still fails, and is not re-read for.
    await boom();
    expect(onFailed).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('vr-clip-failed').textContent).toMatch(/couldn.t be played/);
  });

  test('playing the clip through restores its budget, so a later expiry is still recoverable', async () => {
    let n = 0;
    const onFailed = vi.fn(async () => { n += 1; });
    const { rerenderWith } = show(onFailed);

    await boom();
    expect(onFailed).toHaveBeenCalledTimes(1);
    rerenderWith(`https://signed/v1-${n}`);

    // The clip now plays all the way through: the object is demonstrably
    // readable, so the earlier failure stops counting against it.
    fireEvent.ended(audio());

    // Two more asks are available again -- three in all, which could not
    // happen if the counter had survived the successful play.
    await boom();
    expect(onFailed).toHaveBeenCalledTimes(2);
    rerenderWith(`https://signed/v1-${n}`);
    await boom();
    expect(onFailed).toHaveBeenCalledTimes(3);
  });

  test('a clip that dies part-way never refills: no `ended`, so the cap still bites', async () => {
    let n = 0;
    const onFailed = vi.fn(async () => { n += 1; });
    const { rerenderWith } = show(onFailed);
    for (let i = 0; i < 5; i += 1) {
      await boom();
      rerenderWith(`https://signed/v1-${n}-${i}`);
    }
    expect(onFailed).toHaveBeenCalledTimes(2);
  });

  test('with no resolver the panel behaves as it did before D5b: the failure line, no ask', async () => {
    render(<VoiceRecordPanel episodeId="ep-1" line={LINE} clip={clipWith('https://signed/v1-0')} onClose={() => {}} />);
    fireEvent.error(screen.getByTestId('vr-clip-audio'));
    expect(screen.getByTestId('vr-clip-failed')).toBeTruthy();
  });

  test('a resolver that throws is reported as a playback failure, and is not asked again', async () => {
    const onFailed = vi.fn(async () => { throw new Error('the episode could not be re-read'); });
    const { rerenderWith } = show(onFailed);
    await boom();
    await Promise.resolve();
    await Promise.resolve();
    rerenderWith('https://signed/v1-1');
    await boom();
    expect(onFailed).toHaveBeenCalledTimes(2); // the cap, not the throw, is what stops it
    expect(screen.getByTestId('vr-clip-failed')).toBeTruthy();
  });

  test('the url never reaches the log', async () => {
    const onFailed = vi.fn(async () => null);
    show(onFailed, 'https://signed/secret?X-Amz-Signature=abc');
    await boom();
    await boom();
    const logged = console.error.mock.calls.flat().map(String).join(' ');
    expect(logged).not.toContain('X-Amz-Signature');
    expect(logged).not.toContain('signed/secret');
  });
});
