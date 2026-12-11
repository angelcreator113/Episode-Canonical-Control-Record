/**
 * Voice Studio: making a take from a clip's prepared footage audio (Evoni,
 * 2026-12-09). The page offers only a source the server has verified, the
 * take is made from that source with NOTHING uploaded again, and a trim
 * suggested by the clip's own beat markers fills the existing form in without
 * saving or approving anything by itself.
 */
import { vi, beforeEach, afterEach, test, expect, describe } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

vi.mock('../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn() },
}));

import api from '../services/api';
import VoiceStudio from './VoiceStudio';

const EP = '22222222-2222-4222-8222-222222222222';
const BASE = `/api/v1/voice-studio/${EP}`;
const FOOTAGE = `/api/v1/voice-footage/${EP}/status`;
const REV = 'sr1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const SRC = '33333333-3333-4333-8333-333333333333';
const CLIP = '44444444-4444-4444-8444-444444444444';

const line = (beat, i, speaker, words, extra = {}) => ({
  beat_number: beat, line_index: i, occurrence: 1, speaker_key: speaker,
  speaker_written: speaker ? speaker[0].toUpperCase() + speaker.slice(1) : null,
  delivery_note: null, words, prime: false, context_hash: `ctx-${beat}-${i}`, spoken: Boolean(speaker), ...extra,
});

const baseView = () => ({
  episode: { id: EP, title: 'The Gala', episode_number: 12 },
  script_revision: REV, script_seq: '7', can_edit: true,
  beats: [{ beat_number: 2, duplicate: false, usable: true, lines: [line(2, 0, 'lala', 'Closet time.')] }],
  takes: [],
  summary: { approvals: [] },
});

const readyJob = (over = {}) => ({
  [CLIP]: {
    status: 'succeeded', attempt: 1, error: null, needs_action: false, waiting_for_retry: false,
    source_id: SRC, source_kind: 'extracted', provenance: 'extracted', source_duration_ms: 600000,
    clip_label: 'Closet walk-through', beat_number: 2, end_beat_number: 3,
    beat_marks: [{ beat: 1, t: 0 }, { beat: 2, t: 12.5 }, { beat: 3, t: 40 }], marks_supported: true,
    ...over,
  },
});

let view;
let footage;

const renderAt = (search = '') => render(
  <MemoryRouter initialEntries={[`/episodes/${EP}/voice${search}`]}>
    <Routes><Route path="/episodes/:episodeId/voice" element={<VoiceStudio />} /></Routes>
  </MemoryRouter>,
);
const posted = (suffix) => vi.mocked(api.post).mock.calls.filter(([url]) => url === `${BASE}${suffix}`);

beforeEach(() => {
  Object.values(api).forEach((fn) => fn?.mockReset?.());
  view = baseView();
  footage = readyJob();
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === `${BASE}/studio`) return { data: { data: view } };
    if (url === FOOTAGE) return { data: { data: footage } };
    throw Object.assign(new Error('HTTP 404'), { response: { status: 404, data: { success: false } } });
  });
  vi.mocked(api.post).mockImplementation(async (url) => {
    if (url === `${BASE}/candidates`) return { data: { data: { candidate: { id: 'c-new' }, revision: { id: 'r-new' } } } };
    return { data: { data: {} } };
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

describe('a take from prepared footage audio', () => {
  test('the clip is offered, and choosing it makes a take from that source with no upload', async () => {
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    const picker = await screen.findByTestId('vs-prepared-clip');
    expect(within(screen.getByTestId('vs-prepared')).getByText(/Closet walk-through/)).toBeTruthy();

    fireEvent.change(picker, { target: { value: CLIP } });
    fireEvent.click(screen.getByTestId('vs-use-prepared'));

    await waitFor(() => expect(posted('/candidates')).toHaveLength(1));
    // The take names the source that already exists...
    expect(posted('/candidates')[0][1]).toMatchObject({ source_asset_id: SRC });
    // ...and nothing was uploaded: no source was created on this path.
    expect(posted('/sources')).toHaveLength(0);
    // It is tied to the line it was chosen for, through the same route as any take.
    await waitFor(() => expect(posted('/candidates/c-new/associate')).toHaveLength(1));
    expect(posted('/candidates/c-new/associate')[0][1]).toMatchObject({
      script_revision: REV, beat_number: 2, line_index: 0,
    });
  });

  test('nothing is sent until the operator chooses a clip and presses the button', async () => {
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    const button = await screen.findByTestId('vs-use-prepared');
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(posted('/candidates')).toHaveLength(0);
  });

  test('a source the server could not verify is not offered at all', async () => {
    footage = readyJob({ provenance: 'unverified', source_id: null, source_kind: 'uploaded' });
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    expect(screen.queryByTestId('vs-prepared')).toBeNull();
  });

  test('a clip whose voice is still being prepared is not offered', async () => {
    footage = readyJob({ status: 'running', provenance: null, source_id: null });
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    expect(screen.queryByTestId('vs-prepared')).toBeNull();
  });

  test('with voice from footage switched off the control is simply absent', async () => {
    // The read answers 404 when the gate is off; the page carries on without it.
    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url === `${BASE}/studio`) return { data: { data: view } };
      throw Object.assign(new Error('HTTP 404'), { response: { status: 404, data: { success: false, code: 'VOICE_FROM_FOOTAGE_OFF' } } });
    });
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    expect(screen.queryByTestId('vs-prepared')).toBeNull();
    // And the rest of the line still works: recording and uploading are there.
    expect(screen.getByTestId('vs-file')).toBeTruthy();
  });
});

describe('the suggested trim', () => {
  const extractedTake = (over = {}) => ({
    id: 't-ex', label: null, source_kind: 'extracted', source_id: SRC, source_duration_ms: 600000,
    revision_id: 'rev-ex', revision_no: 1, in_ms: 0, out_ms: 600000, gain_db: 0,
    fade_in_ms: 0, fade_out_ms: 0, normalise: false, association_id: 'as-ex', beat_number: 2, line_index: 0,
    audio_url: 'https://bucket/t-ex.flac', binding: { status: 'bound', line_index: 0 }, ...over,
  });

  test("the beat's markers fill the trim form in, and save nothing by themselves", async () => {
    view = { ...baseView(), takes: [extractedTake()] };
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    fireEvent.click(within(screen.getByTestId('vs-take-t-ex')).getByRole('button', { name: /Trim and level/ }));

    const form = await screen.findByTestId('vs-trim');
    expect(within(form).getByTestId('vs-trim-suggested').textContent).toMatch(/beat markers/);
    // Beat 2 is marked at 12.5 s and beat 3 at 40 s.
    expect(within(form).getByLabelText(/In \(s\)/).value).toBe('12.500');
    expect(within(form).getByLabelText(/Out \(s\)/).value).toBe('40.000');
    // Suggesting is not saving: no revision has been written.
    expect(posted('/candidates/t-ex/revisions')).toHaveLength(0);

    fireEvent.submit(form);
    await waitFor(() => expect(posted('/candidates/t-ex/revisions')).toHaveLength(1));
    expect(posted('/candidates/t-ex/revisions')[0][1]).toMatchObject({ in_ms: 12500, out_ms: 40000 });
  });

  test('without markers for this beat the form opens on the whole source, with no suggestion shown', async () => {
    footage = readyJob({ beat_marks: [{ beat: 1, t: 0 }] });
    view = { ...baseView(), takes: [extractedTake()] };
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    fireEvent.click(within(screen.getByTestId('vs-take-t-ex')).getByRole('button', { name: /Trim and level/ }));

    const form = await screen.findByTestId('vs-trim');
    expect(within(form).queryByTestId('vs-trim-suggested')).toBeNull();
    expect(within(form).getByLabelText(/In \(s\)/).value).toBe('0.000');
    expect(within(form).getByLabelText(/Out \(s\)/).value).toBe('600.000');
  });

  test('a take the operator has already trimmed is never overwritten by a suggestion', async () => {
    view = { ...baseView(), takes: [extractedTake({ in_ms: 1000, out_ms: 4000 })] };
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    fireEvent.click(within(screen.getByTestId('vs-take-t-ex')).getByRole('button', { name: /Trim and level/ }));

    const form = await screen.findByTestId('vs-trim');
    expect(within(form).queryByTestId('vs-trim-suggested')).toBeNull();
    expect(within(form).getByLabelText(/In \(s\)/).value).toBe('1.000');
    expect(within(form).getByLabelText(/Out \(s\)/).value).toBe('4.000');
  });

  test('an uploaded take gets no footage suggestion', async () => {
    view = { ...baseView(), takes: [extractedTake({ source_kind: 'uploaded', source_id: null })] };
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    fireEvent.click(within(screen.getByTestId('vs-take-t-ex')).getByRole('button', { name: /Trim and level/ }));
    const form = await screen.findByTestId('vs-trim');
    expect(within(form).queryByTestId('vs-trim-suggested')).toBeNull();
  });
});

// Finding 1 (Evoni, 2026-12-09). A prepared source is the sound of a WHOLE
// clip, which may hold several lines. An extracted take that is still the
// whole source has not been narrowed to this line at all, so Approve waits
// for her to say she checked the range -- or for a trim, which ends the
// whole-source state by itself. Uploaded and recorded takes are untouched.
describe('a whole-clip extracted take is not approved by accident', () => {
  const extracted = (over = {}) => ({
    id: 't-ex', label: null, source_kind: 'extracted', source_duration_ms: 600000,
    revision_id: 'rev-t-ex', revision_no: 1, in_ms: 0, out_ms: 600000, gain_db: 0,
    fade_in_ms: 0, fade_out_ms: 0, normalise: false, association_id: 'as-t-ex',
    beat_number: 2, line_index: 0, audio_url: 'https://bucket/t-ex.flac',
    binding: { status: 'bound', line_index: 0 }, ...over,
  });
  const withTake = (take) => { view = { ...baseView(), takes: [take] }; };

  test('the whole-clip notice names the line and the range, and Approve is held back', async () => {
    withTake(extracted());
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');

    const notice = await screen.findByTestId('vs-whole-source');
    // The length of the whole clip, and the line it would be approved for.
    expect(notice.textContent).toMatch(/whole prepared clip/i);
    expect(notice.textContent).toMatch(/10:00\.0/);
    expect(notice.textContent).toMatch(/beat 2, line 1/);
    expect(notice.textContent).toMatch(/Closet time\./);

    expect(screen.getByTestId('vs-approve').disabled).toBe(true);
    fireEvent.click(screen.getByTestId('vs-approve'));
    expect(posted('/candidates/t-ex/approve')).toHaveLength(0);
  });

  test('saying the range was checked is what releases Approve, and nothing is approved until pressed', async () => {
    withTake(extracted());
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');

    fireEvent.click(await screen.findByTestId('vs-whole-source-ack'));
    expect(screen.getByTestId('vs-approve').disabled).toBe(false);
    // Ticking the box approves nothing by itself.
    expect(posted('/candidates/t-ex/approve')).toHaveLength(0);

    fireEvent.click(screen.getByTestId('vs-approve'));
    await waitFor(() => expect(posted('/candidates/t-ex/approve')).toHaveLength(1));
  });

  test('un-ticking it holds Approve back again', async () => {
    withTake(extracted());
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    const ack = await screen.findByTestId('vs-whole-source-ack');
    fireEvent.click(ack);
    expect(screen.getByTestId('vs-approve').disabled).toBe(false);
    fireEvent.click(ack);
    expect(screen.getByTestId('vs-approve').disabled).toBe(true);
  });

  test('a trimmed extracted take needs no statement: the notice is gone and Approve is live', async () => {
    withTake(extracted({ in_ms: 12500, out_ms: 40000 }));
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    expect(screen.queryByTestId('vs-whole-source')).toBeNull();
    expect(screen.getByTestId('vs-approve').disabled).toBe(false);
  });

  test('an uploaded take at its full length is untouched by this', async () => {
    withTake(extracted({ id: 't-up', source_kind: 'uploaded', revision_id: 'rev-t-up', original_filename: 'lala.wav' }));
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    expect(screen.queryByTestId('vs-whole-source')).toBeNull();
    expect(screen.getByTestId('vs-approve').disabled).toBe(false);
  });

  test('a recorded take at its full length is untouched by this', async () => {
    withTake(extracted({ id: 't-rec', source_kind: 'recorded', revision_id: 'rev-t-rec', source_duration_ms: 3000, out_ms: 3000 }));
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    expect(screen.queryByTestId('vs-whole-source')).toBeNull();
    expect(screen.getByTestId('vs-approve').disabled).toBe(false);
  });

  test('a take with no measured source length is not called a whole clip', async () => {
    withTake(extracted({ source_duration_ms: 0, out_ms: 0 }));
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    expect(screen.queryByTestId('vs-whole-source')).toBeNull();
  });
});

// The attestation is bound to the revision it was made about (Evoni,
// 2026-12-09): a statement about an earlier revision must not stand for a
// later one. Confirmed bypass before the fix: tick, trim, trim back to the
// whole source, and Approve was live with the old tick still set.
describe('the whole-source attestation is valid only for the revision it names', () => {
  const EX = {
    id: 't-ex', label: null, source_kind: 'extracted', source_duration_ms: 600000,
    gain_db: 0, fade_in_ms: 0, fade_out_ms: 0, normalise: false, association_id: 'as-t-ex',
    beat_number: 2, line_index: 0, audio_url: 'https://bucket/t-ex.flac',
    binding: { status: 'bound', line_index: 0 },
  };
  const at = (revision, inMs, outMs, over = {}) => ({
    ...EX, revision_id: revision, revision_no: 1, in_ms: inMs, out_ms: outMs, ...over,
  });

  // The server: a saved trim becomes the take's next revision, so the page
  // reloads into a take with a new revision_id.
  const serveTrims = (seed) => {
    let take = seed;
    view = { ...baseView(), takes: [take] };
    let n = 1;
    vi.mocked(api.get).mockImplementation(async (url) => {
      if (url === `${BASE}/studio`) return { data: { data: { ...baseView(), takes: [take] } } };
      if (url === FOOTAGE) return { data: { data: footage } };
      throw Object.assign(new Error('HTTP 404'), { response: { status: 404, data: { success: false } } });
    });
    vi.mocked(api.post).mockImplementation(async (url, body) => {
      if (/\/revisions$/.test(url)) {
        n += 1;
        take = { ...take, revision_id: `rev-${n}`, revision_no: n, in_ms: body.in_ms, out_ms: body.out_ms };
        return { data: { data: { revision: { id: take.revision_id } } } };
      }
      if (url === `${BASE}/candidates`) return { data: { data: { candidate: { id: 'c-new' }, revision: { id: 'r-new' } } } };
      return { data: { data: {} } };
    });
  };

  const saveTrim = async (inS, outS) => {
    fireEvent.click(screen.getByRole('button', { name: /Trim and level/ }));
    const form = await screen.findByTestId('vs-trim');
    const [inp, outp] = form.querySelectorAll('input[type="number"]');
    fireEvent.change(inp, { target: { value: String(inS) } });
    fireEvent.change(outp, { target: { value: String(outS) } });
    fireEvent.submit(form);
  };

  test('a whole-source take needs a current attestation, and one lets it be approved', async () => {
    serveTrims(at('rev-1', 0, 600000));
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    expect(screen.getByTestId('vs-approve').disabled).toBe(true);

    fireEvent.click(screen.getByTestId('vs-whole-source-ack'));
    expect(screen.getByTestId('vs-approve').disabled).toBe(false);
    fireEvent.click(screen.getByTestId('vs-approve'));
    await waitFor(() => expect(posted('/candidates/t-ex/approve')).toHaveLength(1));
    // Approved for the revision that was attested, not another.
    expect(posted('/candidates/t-ex/approve')[0][1]).toMatchObject({ candidate_revision_id: 'rev-1' });
  });

  test('saving a trim invalidates the attestation that came before it', async () => {
    serveTrims(at('rev-1', 0, 600000));
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    fireEvent.click(screen.getByTestId('vs-whole-source-ack'));
    expect(screen.getByTestId('vs-approve').disabled).toBe(false);

    await saveTrim(12.5, 40);
    // The take is a range now, so the notice goes -- and the statement with it.
    await waitFor(() => expect(screen.queryByTestId('vs-whole-source')).toBeNull());
  });

  test('returning to the full source requires a fresh attestation (the bypass)', async () => {
    serveTrims(at('rev-1', 0, 600000));
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    fireEvent.click(screen.getByTestId('vs-whole-source-ack'));

    await saveTrim(12.5, 40);
    await waitFor(() => expect(screen.queryByTestId('vs-whole-source')).toBeNull());
    await saveTrim(0, 600);

    const notice = await screen.findByTestId('vs-whole-source');
    expect(notice).toBeTruthy();
    // The old statement was about rev-1; this is a later revision.
    expect(screen.getByTestId('vs-whole-source-ack').checked).toBe(false);
    expect(screen.getByTestId('vs-approve').disabled).toBe(true);
    fireEvent.click(screen.getByTestId('vs-approve'));
    expect(posted('/candidates/t-ex/approve')).toHaveLength(0);
  });

  test('a fresh attestation on the reverted revision does release Approve', async () => {
    serveTrims(at('rev-1', 0, 600000));
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    fireEvent.click(screen.getByTestId('vs-whole-source-ack'));
    await saveTrim(12.5, 40);
    await waitFor(() => expect(screen.queryByTestId('vs-whole-source')).toBeNull());
    await saveTrim(0, 600);
    await screen.findByTestId('vs-whole-source');

    fireEvent.click(screen.getByTestId('vs-whole-source-ack'));
    expect(screen.getByTestId('vs-approve').disabled).toBe(false);
    fireEvent.click(screen.getByTestId('vs-approve'));
    await waitFor(() => expect(posted('/candidates/t-ex/approve')).toHaveLength(1));
    expect(posted('/candidates/t-ex/approve')[0][1]).toMatchObject({ candidate_revision_id: 'rev-3' });
  });

  test('a take with no revision id cannot be attested into an approval', async () => {
    serveTrims(at(null, 0, 600000));
    renderAt('?beat=2&line=0');
    await screen.findByTestId('vs-detail');
    fireEvent.click(await screen.findByTestId('vs-whole-source-ack'));
    // Nothing to bind the statement to, so it does not count.
    expect(screen.getByTestId('vs-whole-source-ack').checked).toBe(false);
    expect(screen.getByTestId('vs-approve').disabled).toBe(true);
  });

  test('uploaded and recorded takes are unaffected by any of this', async () => {
    for (const kind of ['uploaded', 'recorded']) {
      serveTrims(at('rev-1', 0, 600000, { source_kind: kind }));
      const { unmount } = renderAt('?beat=2&line=0');
      await screen.findByTestId('vs-detail');
      expect(screen.queryByTestId('vs-whole-source')).toBeNull();
      expect(screen.getByTestId('vs-approve').disabled).toBe(false);
      unmount();
    }
  });
});
