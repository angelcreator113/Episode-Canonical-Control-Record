/**
 * Voice Studio audition: playback over short-lived signed links (D5b).
 *
 * A take's audio_url is a presigned GET that expires, so a link can die while
 * the page is open. The hook asks its resolver for a fresh one and replays from
 * where it stopped -- and the refresh is BOUNDED, which is the part worth
 * testing: an expired link is recoverable, but a missing or forbidden object
 * fails every time, and every read signs a NEW url, so a bound on the url alone
 * would never trip and the page would re-read for ever.
 *
 * window.Audio is replaced by a fake whose onerror this test fires by hand;
 * nothing is loaded and no network is touched.
 */
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import useAudition from './useAudition';

let made = [];
const OriginalAudio = window.Audio;

function FakeAudio() {
  const a = {
    src: '', currentTime: 0, readyState: 1,
    ontimeupdate: null, onended: null, onerror: null, onloadedmetadata: null,
    play: vi.fn(() => Promise.resolve()),
    pause: vi.fn(),
    load: vi.fn(),
  };
  made.push(a);
  return a;
}

beforeEach(() => {
  made = [];
  window.Audio = FakeAudio;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  window.Audio = OriginalAudio;
  vi.restoreAllMocks();
});

// The hook reuses one element, so `made[0]` is the player throughout.
const el = () => made[0];
// Fire the element's error handler, if it still has one: stop() clears it, so a
// stopped player has no handler left to fire -- which is itself the proof that
// nothing is retrying. Calling this again is a no-op rather than a crash.
const fail = async () => {
  await act(async () => {
    if (typeof el().onerror === 'function') el().onerror();
    await Promise.resolve();
  });
};

describe('useAudition over signed links', () => {
  test('an expired link is replaced and playback resumes from where it stopped', async () => {
    const onFailed = vi.fn(async () => 'https://signed/fresh-1');
    const { result } = renderHook(() => useAudition(onFailed));

    act(() => result.current.play('take-1', 'https://signed/stale', 1000, 4000));
    expect(el().src).toBe('https://signed/stale');

    el().currentTime = 2.5; // two and a half seconds in when the link died
    await fail();

    expect(onFailed).toHaveBeenCalledWith('take-1');
    expect(el().src).toBe('https://signed/fresh-1');
    expect(el().currentTime).toBeCloseTo(2.5, 3); // resumed, not restarted
    expect(result.current.error).toBeNull();
  });

  test('a resolver that returns the same url is not retried: the error shows instead', async () => {
    const onFailed = vi.fn(async () => 'https://signed/stale');
    const { result } = renderHook(() => useAudition(onFailed));
    act(() => result.current.play('take-1', 'https://signed/stale'));
    await fail();
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(result.current.error).toMatch(/couldn.t be played/);
  });

  test('a missing object does not loop: a new url every time, and still only two refreshes', async () => {
    let n = 0;
    const onFailed = vi.fn(async () => `https://signed/gone-${++n}`); // a fresh signature each read
    const { result } = renderHook(() => useAudition(onFailed));

    act(() => result.current.play('take-1', 'https://signed/gone-0'));
    await fail(); // first failure: refreshed
    await fail(); // the replacement fails too: refreshed once more
    await fail(); // and again: the cap stops it here
    await fail();

    expect(onFailed).toHaveBeenCalledTimes(2);
    expect(result.current.error).toMatch(/couldn.t be played/);
  });

  test('a resolver that throws, or finds no url, fails cleanly and asks no more', async () => {
    const thrown = vi.fn(async () => { throw new Error('the studio could not be read'); });
    const { result: a } = renderHook(() => useAudition(thrown));
    act(() => a.current.play('take-1', 'https://signed/stale'));
    await fail();
    await fail();
    expect(thrown).toHaveBeenCalledTimes(1);
    expect(a.current.error).toMatch(/couldn.t be played/);

    made = [];
    const none = vi.fn(async () => null);
    const { result: b } = renderHook(() => useAudition(none));
    act(() => b.current.play('take-2', 'https://signed/stale'));
    await fail();
    expect(none).toHaveBeenCalledTimes(1);
    expect(b.current.error).toMatch(/couldn.t be played/);
  });

  test('with no resolver the hook behaves as it did before D5b: one error, no refresh', async () => {
    const { result } = renderHook(() => useAudition());
    act(() => result.current.play('take-1', 'https://signed/stale'));
    await fail();
    expect(result.current.error).toMatch(/couldn.t be played/);
    expect(result.current.playingId).toBeNull();
  });

  test('normal playback, pause and replay are untouched: ending stops, replaying seeks to the trim', async () => {
    const onFailed = vi.fn();
    const { result } = renderHook(() => useAudition(onFailed));

    act(() => result.current.play('take-1', 'https://signed/ok', 500, 2000));
    expect(result.current.playingId).toBe('take-1');
    expect(el().currentTime).toBeCloseTo(0.5, 3);

    // The out point stops it, as before.
    el().currentTime = 2.1;
    act(() => el().ontimeupdate());
    expect(result.current.playingId).toBeNull();
    expect(el().pause).toHaveBeenCalled();

    act(() => result.current.play('take-1', 'https://signed/ok', 500, 2000));
    expect(result.current.playingId).toBe('take-1');
    act(() => el().onended());
    expect(result.current.playingId).toBeNull();

    act(() => result.current.stop());
    expect(onFailed).not.toHaveBeenCalled();
  });

  // ── The six situations the refresh bound has to survive ───────────────────

  test('selecting another take: each take has its own budget, and one capped take does not silence the rest', async () => {
    let n = 0;
    const onFailed = vi.fn(async (id) => `https://signed/${id}-${++n}`);
    const { result } = renderHook(() => useAudition(onFailed));

    // take-1 burns its whole budget.
    act(() => result.current.play('take-1', 'https://signed/one'));
    await fail();
    await fail();
    await fail();
    expect(onFailed).toHaveBeenCalledTimes(2);

    // take-2 is a different take: its own two attempts, unaffected.
    onFailed.mockClear();
    act(() => result.current.play('take-2', 'https://signed/two'));
    await fail();
    expect(onFailed).toHaveBeenCalledWith('take-2');
    expect(onFailed).toHaveBeenCalledTimes(1);
  });

  test('a deliberate retry of the SAME url does not re-ask (the pair bound), and says so at once', async () => {
    const onFailed = vi.fn(async () => null);
    const { result } = renderHook(() => useAudition(onFailed));
    act(() => result.current.play('take-1', 'https://signed/stale'));
    await fail();
    expect(onFailed).toHaveBeenCalledTimes(1);

    // The user presses play again on the same (still stale) url.
    act(() => result.current.play('take-1', 'https://signed/stale'));
    await fail();
    expect(onFailed).toHaveBeenCalledTimes(1); // not asked again for a url already known bad
    expect(result.current.error).toMatch(/couldn.t be played/);
  });

  test('unmounting and reopening the page starts the budget over', async () => {
    let n = 0;
    const onFailed = vi.fn(async () => `https://signed/fresh-${++n}`);
    const first = renderHook(() => useAudition(onFailed));
    act(() => first.result.current.play('take-1', 'https://signed/stale'));
    await fail();
    await fail();
    await fail();
    expect(onFailed).toHaveBeenCalledTimes(2);
    first.unmount();

    // Reopened: new refs, so the same take may be recovered again.
    made = [];
    onFailed.mockClear();
    const again = renderHook(() => useAudition(onFailed));
    act(() => again.result.current.play('take-1', 'https://signed/stale-2'));
    await fail();
    expect(onFailed).toHaveBeenCalledTimes(1);
  });

  test('a stale counter does not silence a take that has since played: playing through restores its budget', async () => {
    let n = 0;
    const onFailed = vi.fn(async () => `https://signed/url-${++n}`);
    const { result } = renderHook(() => useAudition(onFailed));

    // Two failures exhaust the budget.
    act(() => result.current.play('take-1', 'https://signed/url-0', 0, 2000));
    await fail();
    await fail();
    expect(onFailed).toHaveBeenCalledTimes(2);

    // The take then plays all the way through: the object is demonstrably
    // there and readable, so the earlier failures are history.
    act(() => el().onended());
    expect(result.current.playingId).toBeNull();

    // Much later its link expires. This is legitimate later playback, and it
    // must be recoverable -- otherwise the counter has outlived its reason.
    onFailed.mockClear();
    act(() => result.current.play('take-1', 'https://signed/url-2', 0, 2000));
    await fail();
    expect(onFailed).toHaveBeenCalledTimes(1);
  });


  // ── The two no-url messages (Evoni, 2026-12-07) ───────────────────────────
  //
  // A take with no url is two different facts. The server now says which one it
  // is: audio_unavailable 'BUCKET_NOT_CONFIGURED' means this server has no media
  // bucket, not that the recording is gone. Telling the operator her take is
  // missing when it is not is the thing these tests exist to prevent.

  test('a take flagged BUCKET_NOT_CONFIGURED says playback is unavailable, not that the audio is missing', () => {
    const { result } = renderHook(() => useAudition(vi.fn()));
    act(() => result.current.play('take-1', null, 0, 2000, 'BUCKET_NOT_CONFIGURED'));
    expect(result.current.error).toBe(
      "Audio playback is temporarily unavailable because the server's media bucket is not configured. Your recording information is still saved.",
    );
    // Not the missing-file line, and no claim that the object itself was checked.
    expect(result.current.error).not.toMatch(/can.t be found/);
    expect(result.current.error).not.toMatch(/verified|intact|exists|confirmed/i);
    // Nothing was played: no element made, nothing playing.
    expect(made).toHaveLength(0);
    expect(result.current.playingId).toBeNull();
  });

  test('a genuinely absent url keeps the missing-file message, with or without an unrecognised reason', () => {
    const { result } = renderHook(() => useAudition(vi.fn()));

    act(() => result.current.play('take-1', null));
    expect(result.current.error).toBe("This take's audio can't be found.");

    // A reason the page does not recognise is not treated as the bucket case.
    act(() => result.current.play('take-1', null, 0, null, 'SOMETHING_ELSE'));
    expect(result.current.error).toBe("This take's audio can't be found.");

    act(() => result.current.play('take-1', undefined, 0, null, null));
    expect(result.current.error).toBe("This take's audio can't be found.");
    expect(made).toHaveLength(0);
  });

  test('a take that HAS a url is played as before, whatever the fifth argument says', () => {
    const onFailed = vi.fn();
    const { result } = renderHook(() => useAudition(onFailed));

    // The flag is ignored when there is something to play: the url wins.
    act(() => result.current.play('take-1', 'https://signed/ok', 500, 2000, 'BUCKET_NOT_CONFIGURED'));
    expect(result.current.playingId).toBe('take-1');
    expect(result.current.error).toBeNull();
    expect(el().src).toBe('https://signed/ok');
    expect(el().currentTime).toBeCloseTo(0.5, 3);
    expect(el().play).toHaveBeenCalled();

    // Ending still stops, and the error state is still clear.
    act(() => el().onended());
    expect(result.current.playingId).toBeNull();
    expect(result.current.error).toBeNull();
    expect(onFailed).not.toHaveBeenCalled();
  });

  test('the unavailable message is cleared by a later successful play', () => {
    const { result } = renderHook(() => useAudition(vi.fn()));
    act(() => result.current.play('take-1', null, 0, null, 'BUCKET_NOT_CONFIGURED'));
    expect(result.current.error).toMatch(/media bucket is not configured/);
    // The bucket is put back and the page re-read: the warning must not linger.
    act(() => result.current.play('take-1', 'https://signed/fresh', 0, 2000));
    expect(result.current.error).toBeNull();
    expect(result.current.playingId).toBe('take-1');
  });

  test('a signed link is never logged', async () => {
    const onFailed = vi.fn(async () => null);
    const { result } = renderHook(() => useAudition(onFailed));
    act(() => result.current.play('take-1', 'https://signed/secret?X-Amz-Signature=abc'));
    await fail();
    await fail();
    const logged = console.error.mock.calls.flat().map(String).join(' ');
    expect(logged).not.toContain('X-Amz-Signature');
    expect(logged).not.toContain('signed/secret');
  });
});
