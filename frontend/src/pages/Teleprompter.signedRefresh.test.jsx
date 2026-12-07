/**
 * The teleprompter's legacy voice-clip refresh budget (D5b).
 *
 * A clip's url is a short-lived signed GET. When one will not play the reader
 * re-reads the episode's clips through the same authorized GET it already
 * uses, bounded once per (clip, url) and at most twice per clip -- and the
 * per-clip budget goes back when a clip plays to its END, so a clip that has
 * demonstrably played can still be recovered when its link expires later.
 *
 * Every re-read signs a NEW url, which is the whole reason a per-url bound
 * alone is not a bound: the mock below hands out a different url each time,
 * exactly as the server would.
 *
 * This file exists because the budget restoration at this site shipped in
 * 4a2329f86 with no test of its own.
 */
import { vi, describe, beforeEach, afterEach, test, expect } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

vi.mock('../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,QR') } }));

import api from '../services/api';
import TeleprompterReader, { SETTINGS_KEY } from '../components/Teleprompter/TeleprompterReader';

const SCRIPT = [
  '## BEAT: 8 · Transformation Loop',
  'Lala: "Gorgeous darling, truly gorgeous."',
  'JustAWoman: "This is the one."',
].join('\n');
const source = { kind: 'script', scriptText: SCRIPT, episodeId: 'ep-1', title: 'Ep 3' };
const CLIPS = '/api/v1/script-voice-clips/ep-1';

let audios;
class FakeAudio {
  constructor(src) {
    this.src = src; this.paused = true; this.listeners = {}; this.currentTime = 0; this.readyState = 1;
    this.play = vi.fn(async () => { this.paused = false; });
    this.pause = vi.fn(() => { this.paused = true; });
    audios.push(this);
  }
  addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn); }
  removeEventListener(name, fn) { this.listeners[name] = (this.listeners[name] || []).filter((f) => f !== fn); }
  emit(name) { (this.listeners[name] || []).forEach((f) => f()); }
}

// How many times the episode's clips have been read, and the url served now.
let reads;
const clipNow = () => ({
  id: 'v1', episode_id: 'ep-1', beat_number: 8, line_index: 0, speaker: 'Lala',
  line_text: 'Gorgeous darling, truly gorgeous.', url: `https://signed/v1-${reads}`, duration_seconds: 7.5,
});

beforeEach(() => {
  Object.values(api).forEach((fn) => fn?.mockReset?.());
  audios = [];
  reads = 0;
  // Each read signs a new url, as every real read does.
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === CLIPS) { reads += 1; return { data: { data: [clipNow()] } }; }
    return { data: { data: [] } };
  });
  vi.mocked(api.post).mockResolvedValue({ data: { data: {} } });
  vi.mocked(api.put).mockResolvedValue({ data: { data: {} } });
  vi.mocked(api.delete).mockResolvedValue({ data: { data: {} } });
  try { window.localStorage.clear(); } catch (err) { console.error(err); }
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ countdown: false }));
  window.Audio = FakeAudio;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); delete window.Audio; });

const readsOf = () => vi.mocked(api.get).mock.calls.filter(([u]) => u === CLIPS).length;
const current = () => audios[audios.length - 1];
// A failure, then the re-read and the element it builds, settled.
const failNow = async () => {
  const before = audios.length;
  act(() => current().emit('error'));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  await waitFor(() => expect(audios.length === before || audios.length > before).toBe(true));
};

async function startPlaying() {
  render(<TeleprompterReader source={source} startBeat={8} onClose={() => {}} />);
  await waitFor(() => expect(screen.getByTestId('stp-voice-toggle')).toBeTruthy());
  await waitFor(() => expect(readsOf()).toBe(1));
  fireEvent.click(screen.getByTestId('stp-play'));
  await waitFor(() => expect(audios.length).toBe(1));
  expect(audios[0].src).toBe('https://signed/v1-1');
}

describe('Teleprompter legacy clips: the signed-url refresh budget', () => {
  test('a clip that will not play is re-read once per url, and at most twice per clip', async () => {
    await startPlaying();

    await failNow();
    await waitFor(() => expect(readsOf()).toBe(2)); // the expiry is recovered
    await waitFor(() => expect(current().src).toBe('https://signed/v1-2'));

    await failNow();
    await waitFor(() => expect(readsOf()).toBe(3));

    // Capped: a third failure asks for nothing more, however new the url is.
    await failNow();
    await failNow();
    expect(readsOf()).toBe(3);
  });

  test('a clip that played to its end has its budget restored, so a later expiry is still recoverable', async () => {
    await startPlaying();

    await failNow();
    await waitFor(() => expect(readsOf()).toBe(2));

    // It then plays all the way through: proof the object is readable.
    act(() => current().emit('ended'));
    await act(async () => { await Promise.resolve(); });

    // Two more re-reads are available again — three in all, which could not
    // happen had the counter survived the successful play.
    await failNow();
    await waitFor(() => expect(readsOf()).toBe(3));
    await failNow();
    await waitFor(() => expect(readsOf()).toBe(4));
  });

  test('a signed url never reaches the log when a clip fails', async () => {
    await startPlaying();
    await failNow();
    await failNow();
    await failNow();
    const logged = console.error.mock.calls.flat().map(String).join(' ');
    expect(logged).not.toContain('signed/v1');
  });
});
