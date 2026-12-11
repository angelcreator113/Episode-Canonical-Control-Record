/**
 * Issue #4034, PR 2a: an expired video link in the Episode Editor.
 *
 * A clip's url_raw / url_cutout are short-lived signed links now, so a video
 * that will not load may simply have outlived its link. The first failure asks
 * for a fresh one -- the read the editor already uses -- and a fresh link plays.
 *
 * It is bounded two ways, which is what these tests pin: the SAME link is
 * never asked about twice, and one stored object is asked for at most twice
 * however much its links differ, so a server returning identical or
 * fresh-but-unusable links cannot start a loop. A deliberate Play is the
 * retry, and the only thing that gives the budget back.
 *
 * Reads only: no test path here may send a write.
 */
import React from 'react';
import { vi, describe, beforeEach, afterEach, test, expect } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const auth = vi.hoisted(() => ({ user: { id: 'u1', groups: ['admin'] } }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

import api from '../services/api';
import EpisodeEditor from './EpisodeEditor';

const EP = 'ep-1';
const OBJECT = 'https://signed.example/episodes/ep-1/raw-clips/r2/original.mp4';
const link = (n) => `${OBJECT}?sig=${n}`;

// One performer clip on the timeline, so the preview draws a performer video.
const EDIT = {
  fps: 30,
  beatModes: {},
  beatDurations: {},
  sceneClips: [{ id: 'c1', beat_number: 1, position: 0, source_kind: 'raw_clip', source_id: 'r2', source_in_ms: 0, source_out_ms: 6000, source_duration_ms: 6000, duration_ms: 6000 }],
  segments: [],
  pip: { id: 'p1', default_layout: null, default_visible: false, use_cutout: false },
  visibility: [],
  items: [],
  audioItems: [],
  lineTimes: {},
  voiceTakes: {},
};

const ok = (data) => Promise.resolve({ data: { success: true, data } });

/** The clip list, answering with the next link each time it is read. */
function answer(links) {
  let read = 0;
  const clipReads = [];
  vi.mocked(api.get).mockImplementation((raw) => {
    const url = String(raw || '');
    if (url === `/api/v1/episodes/${EP}`) return Promise.resolve({ data: { data: { id: EP, episode_number: 3, title: 'A New Alliance', show_id: 'show-1' }, script_revision: 4 } });
    if (url === `/api/v1/episodes/${EP}/edit`) return ok({ edit_revision: 7, rows: {}, edit: EDIT });
    if (url === `/api/v1/episodes/${EP}/edit/findings`) return ok({ ready: true, edit_revision: 7, counts: { blocking: 0, warning: 0 }, findings: [] });
    if (url === `/api/v1/episode-clips/${EP}`) {
      const url_raw = links[Math.min(read, links.length - 1)];
      read += 1;
      clipReads.push(url_raw);
      return ok([{ id: 'r2', performer: 'lala', label: 'Lala twirl', duration_seconds: 6, beat_number: 1, url_raw, cutout_stored: false }]);
    }
    if (url === `/api/v1/episodes/${EP}/scene-sets`) return ok([]);
    if (url === `/api/v1/voice-studio/${EP}/playable`) return ok({ script_revision: 'x', takes: [], held: [] });
    if (url === `/api/v1/episodes/${EP}/edit/sources`) return ok({ plan: [], summary: {} });
    if (url === `/api/v1/episodes/${EP}/edit/versions`) return ok([]);
    if (url === `/api/v1/episodes/${EP}/overlays`) return ok({ pieces: [] });
    if (url.startsWith('/api/v1/ui-overlays/')) return ok([]);
    // Anything else answers empty rather than rejecting: this test is about
    // one video's link, and an unhandled rejection elsewhere would mask it.
    return ok(null);
  });
  return clipReads;
}

const renderAt = () => render(
  <MemoryRouter initialEntries={[`/episodes/${EP}/editor`]}>
    <Routes><Route path="/episodes/:episodeId/editor" element={<EpisodeEditor />} /></Routes>
  </MemoryRouter>,
);

/** The scene video the preview is drawing, once it is there. */
const sceneVideo = async (src) => waitFor(() => {
  const el = document.querySelector(`video[src="${src}"]`);
  expect(el).not.toBeNull();
  return el;
}).then(() => document.querySelector(`video[src="${src}"]`));

const clipReadCount = () => vi.mocked(api.get).mock.calls.filter(([url]) => url === `/api/v1/episode-clips/${EP}`).length;

beforeEach(() => vi.mocked(api.get).mockReset());
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('#4034 PR 2a: an expired video link recovers once, and only so often', () => {
  test('a video that fails to load is given a fresh link, and the fresh one is drawn', async () => {
    answer([link(1), link(2)]);
    renderAt();
    const el = await sceneVideo(link(1));
    expect(clipReadCount()).toBe(1);

    fireEvent.error(el);

    await waitFor(() => expect(clipReadCount()).toBe(2));
    await sceneVideo(link(2));
  });

  test('the SAME link failing twice is asked about once: an identical answer cannot loop', async () => {
    answer([link(1)]); // the server keeps handing back the same link
    renderAt();
    const el = await sceneVideo(link(1));

    fireEvent.error(el);
    await waitFor(() => expect(clipReadCount()).toBe(2));
    // The re-read returned the same link, so the element is the same one.
    const again = await sceneVideo(link(1));
    fireEvent.error(again);
    fireEvent.error(again);
    fireEvent.error(again);

    await new Promise((r) => setTimeout(r, 50));
    expect(clipReadCount()).toBe(2);
  });

  test('a run of fresh-but-unusable links stops at the bound, and the preview says so', async () => {
    answer([link(1), link(2), link(3), link(4), link(5)]);
    renderAt();

    // Every link the server hands over fails as soon as it is drawn.
    fireEvent.error(await sceneVideo(link(1)));
    fireEvent.error(await sceneVideo(link(2)));
    fireEvent.error(await sceneVideo(link(3)));

    // One read on arrival plus at most two refreshes for this one object.
    await waitFor(() => expect(screen.getByText(/the video could not load/i)).toBeTruthy());
    expect(clipReadCount()).toBe(3);

    // And nothing asks again, however often it fails from here.
    const el = document.querySelector('video');
    if (el) { fireEvent.error(el); fireEvent.error(el); }
    await new Promise((r) => setTimeout(r, 50));
    expect(clipReadCount()).toBe(3);
  });

  test('a deliberate Play gives the budget back, so a source is not silenced for the session', async () => {
    answer([link(1), link(2), link(3), link(4)]);
    renderAt();

    // Spend the budget: two refreshes, then the preview gives up.
    fireEvent.error(await sceneVideo(link(1)));
    fireEvent.error(await sceneVideo(link(2)));
    fireEvent.error(await sceneVideo(link(3)));
    await waitFor(() => expect(screen.getByText(/the video could not load/i)).toBeTruthy());
    const spent = clipReadCount();

    fireEvent.click(screen.getByLabelText('Play'));

    // The failure marks are cleared, so the preview draws the source again.
    await waitFor(() => expect(screen.queryByText(/the video could not load/i)).toBeNull());
    const el = document.querySelector('video');
    expect(el).not.toBeNull();
    fireEvent.error(el);
    await waitFor(() => expect(clipReadCount()).toBeGreaterThan(spent));
  });

  test('no write is ever sent while a video is recovering', async () => {
    answer([link(1), link(2)]);
    renderAt();
    const el = await sceneVideo(link(1));
    fireEvent.error(el);
    await waitFor(() => expect(clipReadCount()).toBe(2));
    for (const method of ['post', 'put', 'patch', 'delete']) {
      expect(vi.mocked(api[method])).not.toHaveBeenCalled();
    }
  });

  // Item 3: the refresh read ITSELF failing. The budget is already spent at
  // that point, so what matters is that the operator is told and nothing
  // retries behind her back.
  test('a refresh read that fails marks the source at once and asks no more', async () => {
    answer([link(1), link(2)]);
    renderAt();
    const el = await sceneVideo(link(1));

    // From here the clip read is refused.
    const inner = vi.mocked(api.get).getMockImplementation();
    let clipReads = 0;
    vi.mocked(api.get).mockImplementation((raw) => {
      const url = String(raw || '');
      if (url === `/api/v1/episode-clips/${EP}`) { clipReads += 1; return Promise.reject(new Error('network is down')); }
      return inner(raw);
    });

    fireEvent.error(el);

    // Told, straight away: no second error event is needed to surface it.
    await waitFor(() => expect(screen.getByText(/the video could not load/i)).toBeTruthy());
    expect(clipReads).toBe(1);

    // And it does not keep asking, however often the element complains.
    fireEvent.error(el);
    fireEvent.error(el);
    await new Promise((r) => setTimeout(r, 50));
    expect(clipReads).toBe(1);
    for (const method of ['post', 'put', 'patch', 'delete']) {
      expect(vi.mocked(api[method])).not.toHaveBeenCalled();
    }
  });

  // Item 3: only a deliberate Play returns the budget. A seek, and a pause,
  // must not -- otherwise scrubbing a broken source would reopen the loop the
  // bound exists to prevent.
  test('seeking and pausing do not give the budget back; only Play does', async () => {
    answer([link(1), link(2), link(3), link(4), link(5), link(6), link(7)]);
    renderAt();
    fireEvent.error(await sceneVideo(link(1)));
    fireEvent.error(await sceneVideo(link(2)));
    fireEvent.error(await sceneVideo(link(3)));
    await waitFor(() => expect(screen.getByText(/the video could not load/i)).toBeTruthy());
    const spent = clipReadCount();
    expect(spent).toBe(3);

    // A seek while paused moves the playhead and nothing else.
    const ruler = screen.getByTestId('editor-ruler');
    fireEvent.click(ruler, { clientX: 120 });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.getByText(/the video could not load/i)).toBeTruthy();
    expect(clipReadCount()).toBe(spent);

    // Play IS the retry: the marks clear and the source is drawn again.
    fireEvent.click(screen.getByLabelText('Play'));
    await waitFor(() => expect(screen.queryByText(/the video could not load/i)).toBeNull());

    // Pausing is not a second retry, and neither is seeking again: from that
    // one Play there are exactly two refreshes, then it gives up again.
    fireEvent.click(screen.getByLabelText('Pause'));
    fireEvent.click(ruler, { clientX: 200 });
    fireEvent.error(await sceneVideo(link(3)));
    fireEvent.error(await sceneVideo(link(4)));
    fireEvent.error(await sceneVideo(link(5)));
    await waitFor(() => expect(screen.getByText(/the video could not load/i)).toBeTruthy());
    expect(clipReadCount()).toBe(spent + 2);

    // Nothing further, however much it is scrubbed: a source given up on is
    // not drawn at all, so it cannot even raise another error to be asked
    // about -- which is the last reason no cycle is possible here.
    fireEvent.click(ruler, { clientX: 260 });
    await new Promise((r) => setTimeout(r, 50));
    expect(document.querySelector(`video[src="${link(5)}"]`)).toBeNull();
    expect(clipReadCount()).toBe(spent + 2);
    for (const method of ['post', 'put', 'patch', 'delete']) {
      expect(vi.mocked(api[method])).not.toHaveBeenCalled();
    }
  });
});
