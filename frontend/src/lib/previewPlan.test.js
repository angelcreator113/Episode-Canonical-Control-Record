/** The working preview's plan (Timeline Editor redesign P2): pictures and sounds at t, from the edit. */
import { describe, test, expect } from 'vitest';
import { mixPlan, editFindings, DEFAULT_LAYOUT } from './editTimeline';
import { mediaIndex } from './editorModel';
import {
  snapToFrame, dbToLinear, isSafari, primeVideo, performerVideo, framePlan, eventVolume, mixAt,
} from './previewPlan';

const FIXTURE = {
  rawClips: [
    { id: 'r1', performer: 'justawoman', label: 'Prime take', url_raw: 'https://cdn/r1.mp4', url_cutout: 'https://cdn/r1-cutout.webm', thumbnail_url: 'https://cdn/r1.jpg' },
    { id: 'r2', performer: 'lala', label: 'Lala walk', url_raw: 'https://cdn/r2.mp4', thumbnail_url: 'https://cdn/r2.jpg' },
  ],
  sceneSets: [{ id: 'set1', name: 'Closet', angles: [
    { id: 'a1', angle_label: 'Wide', still_image_url: 'https://cdn/a1.jpg' },
    { id: 'a2', angle_label: 'Window', still_image_url: 'https://cdn/a2.jpg', video_clip_url: 'https://cdn/a2.mp4' },
  ] }],
  takes: [{ approval_id: 'ap1', audio_url: 'https://cdn/ap1.webm' }],
};
const media = mediaIndex(FIXTURE);

const EDIT = {
  fps: 30, beatModes: {}, beatDurations: {},
  sceneClips: [
    { id: 'c1', beat_number: 1, position: 0, source_kind: 'angle_still', source_id: 'a1', source_in_ms: 0, source_out_ms: 4000, source_duration_ms: null, duration_ms: 4000 },
    { id: 'c2', beat_number: 1, position: 1, source_kind: 'angle_video', source_id: 'a2', source_in_ms: 1000, source_out_ms: 3000, source_duration_ms: 5000, duration_ms: 4000 },
    { id: 'c3', beat_number: 2, position: 0, source_kind: 'raw_clip', source_id: 'r2', source_in_ms: 500, source_out_ms: 5500, source_duration_ms: 6000, duration_ms: 5000 },
  ],
  segments: [{ id: 's1', raw_clip_id: 'r1', source_in_ms: 10000, source_out_ms: 22000, anchor_kind: 'edit_start', anchor_beat: null, anchor_ref: null, offset_ms: 1000,
    layout: null, audio_in_ms: 11000, audio_out_ms: 20000, audio_gain_db: -6, audio_muted: false, audio_fade_in_ms: 1000, audio_fade_out_ms: 0, status: 'draft' }],
  pip: { id: 'p', default_layout: null, default_visible: true, use_cutout: true },
  visibility: [],
  items: [{ id: 'd1', kind: 'dialogue_placement', anchor_kind: 'beat_start', anchor_beat: 1, anchor_ref: null, offset_ms: 2000,
    voice_association_id: 'as1', voice_approval_id: 'ap1', line_beat: 1, line_index: 2, values: {} }],
  audioItems: [{ id: 'm1', track: 'music', asset_ref: 'Bed', slot: null, source_in_ms: 0, source_out_ms: 13000, anchor_kind: 'edit_start', anchor_beat: null, anchor_ref: null, offset_ms: 0, gain_db: 6, fade_in_ms: 0, fade_out_ms: 0, duck_under_dialogue_db: null }],
  lineTimes: {},
  voiceTakes: { ap1: { playable: true, state: 'current', association_id: 'as1', beat_number: 1, line_index: 2, in_ms: 200, out_ms: 1700, source_duration_ms: 2000, gain_db: 0, fade_in_ms: 0, fade_out_ms: 0, normalise: true } },
};

describe('the clock and levels', () => {
  test('times snap to whole frames at 30 fps', () => {
    expect(snapToFrame(0)).toBe(0);
    expect(snapToFrame(16)).toBe(0);
    expect(snapToFrame(17)).toBe(33);
    expect(snapToFrame(1000)).toBe(1000);
    expect(snapToFrame(1020)).toBe(1033);
  });
  test('dB to linear', () => {
    expect(dbToLinear(0)).toBe(1);
    expect(dbToLinear(-6)).toBeCloseTo(0.501, 3);
  });
  test('fades shape the level; a boost above 0 dB plays at 0 dB and says so', () => {
    const ev = { gain_db: 0, fade_in_ms: 1000, fade_out_ms: 1000, timeline_start_ms: 0, timeline_end_ms: 4000 };
    expect(eventVolume(ev, 0).volume).toBe(0);
    expect(eventVolume(ev, 500).volume).toBeCloseTo(0.5);
    expect(eventVolume(ev, 2000).volume).toBe(1);
    expect(eventVolume(ev, 3500).volume).toBeCloseTo(0.5);
    expect(eventVolume({ ...ev, gain_db: 6, fade_in_ms: 0, fade_out_ms: 0 }, 2000)).toEqual({ volume: 1, clipped: true });
  });
});

describe('Prime’s video file', () => {
  const clip = { url_raw: 'raw.mp4', url_cutout: 'cut.webm' };
  test('her cutout when the edit asks for it; her original in Safari, saying why', () => {
    expect(primeVideo(clip, true, false)).toEqual({ url: 'cut.webm', cutout: true, note: null });
    expect(primeVideo(clip, true, true)).toMatchObject({ url: 'raw.mp4', cutout: false, note: expect.stringMatching(/can't show transparent video/) });
    expect(primeVideo({ url_raw: 'raw.mp4' }, true, false)).toMatchObject({ url: 'raw.mp4', note: expect.stringMatching(/cutout isn't ready/) });
    expect(primeVideo(clip, false, false)).toEqual({ url: 'raw.mp4', cutout: false, note: null });
    expect(primeVideo(null, true, false)).toEqual({ url: null, cutout: false, note: null });
  });
  test('Safari is told apart from Chrome, Edge and Firefox', () => {
    expect(isSafari('Mozilla/5.0 (Macintosh) AppleWebKit/605 (KHTML, like Gecko) Version/17.0 Safari/605.1.15')).toBe(true);
    expect(isSafari('Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36')).toBe(false);
    expect(isSafari('Mozilla/5.0 (Windows) AppleWebKit/537.36 Chrome/130 Safari/537.36 Edg/130')).toBe(false);
    expect(isSafari('Mozilla/5.0 (X11; Linux) Gecko/20100101 Firefox/131')).toBe(false);
  });
});

describe('framePlan', () => {
  test('a still scene, and Prime in her cutout where the edit places her, at her source time', () => {
    const f = framePlan(EDIT, 2000, media, { safari: false });
    expect(f.scene).toMatchObject({ clip_id: 'c1', kind: 'image', url: 'https://cdn/a1.jpg', name: 'Closet · Wide' });
    expect(f.pip).toMatchObject({ segment_id: 's1', url: 'https://cdn/r1-cutout.webm', cutout: true, source_time_ms: 11000 });
    expect(f.pip.layout).toEqual(DEFAULT_LAYOUT);
  });
  test('an angle video plays from its in point and holds its last frame past its out point', () => {
    expect(framePlan(EDIT, 4500, media, { safari: false }).scene).toMatchObject({ clip_id: 'c2', kind: 'video', url: 'https://cdn/a2.mp4', source_time_ms: 1500, held: false });
    expect(framePlan(EDIT, 7500, media, { safari: false }).scene).toMatchObject({ source_time_ms: 3000, held: true });
  });
  test('a performer clip as the scene plays its original file', () => {
    expect(framePlan(EDIT, 9000, media, { safari: false }).scene).toMatchObject({ clip_id: 'c3', kind: 'video', url: 'https://cdn/r2.mp4', source_time_ms: 1500 });
  });
  test('in Safari, Prime shows from her original file', () => {
    expect(framePlan(EDIT, 2000, media, { safari: true }).pip).toMatchObject({ url: 'https://cdn/r1.mp4', cutout: false });
  });
});

describe('C1b layers (D3, D4, D5)', () => {
  const lala = { id: 'r9', performer: 'lala', label: 'Lala twirl', url_raw: 'https://cdn/r9.mp4', url_cutout: 'https://cdn/r9-cut.webm', key_status: 'done' };
  test("Lala shows in her cutout once its key is done; else her original, saying why", () => {
    expect(performerVideo(lala, false)).toEqual({ url: 'https://cdn/r9-cut.webm', cutout: true, note: null });
    expect(performerVideo({ ...lala, key_status: 'pending' }, false)).toMatchObject({ url: 'https://cdn/r9.mp4', cutout: false, note: expect.stringMatching(/cutout isn't ready/) });
    expect(performerVideo(lala, true)).toMatchObject({ url: 'https://cdn/r9.mp4', cutout: false, note: expect.stringMatching(/transparent/) });
    expect(performerVideo({ id: 'g', performer: 'guest', guest_name: 'Maya', url_raw: 'u' }, false).note).toMatch(/^Maya's cutout/);
  });
  test('a performer over the scene at her source time, captions on top, Prime keeps her opacity', () => {
    const m = mediaIndex({ rawClips: [...media.clips.values(), lala], sceneSets: [], takes: [] });
    m.angles = media.angles;
    const edit = { ...EDIT, segments: [{ ...EDIT.segments[0], layout: { x: 1300, y: 700, w: 540, h: 304, opacity: 0.5 } }], items: [
      { id: 'p1', kind: 'performer_clip', anchor_kind: 'beat_start', anchor_beat: 1, anchor_ref: null, offset_ms: 1000, duration_ms: 2000,
        values: { raw_clip_id: 'r9', source_in_ms: 300, source_out_ms: 2300, layout: { x: 0, y: 0, w: 1920, h: 1080, opacity: 0.75 }, layer: 0 } },
      { id: 'k1', kind: 'caption', anchor_kind: 'edit_start', anchor_beat: null, anchor_ref: null, offset_ms: 0, duration_ms: 3000,
        values: { text: 'Hello', style_key: 'lower_third', layout: { x: 100, y: 900, w: 800, h: 120 } } },
    ] };
    const f = framePlan(edit, 1500, m, { safari: false });
    expect(f.performers).toEqual([expect.objectContaining({ item_id: 'p1', url: 'https://cdn/r9-cut.webm', cutout: true, source_time_ms: 800, opacity: 0.75, layout: { x: 0, y: 0, w: 1920, h: 1080 }, name: 'Lala twirl' })]);
    expect(f.captions).toEqual([{ item_id: 'k1', text: 'Hello', style_key: 'lower_third', layout: { x: 100, y: 900, w: 800, h: 120 }, opacity: 1 }]);
    expect(f.pip).toMatchObject({ opacity: 0.5, layout: { x: 1300, y: 700, w: 540, h: 304 } });
    expect(f.mode).toBe('gameplay');
    expect(framePlan(edit, 3500, m, { safari: false })).toMatchObject({ performers: [], captions: [] });
  });
});

describe('mixAt', () => {
  const mix = mixPlan(EDIT);
  const at = (t, opts) => Object.fromEntries(mixAt(mix, t, media, opts).map((s) => [s.kind, s]));

  test("Prime's commentary plays from her original file on her take's clock, faded in", () => {
    const s = at(2500).commentary;
    expect(s).toMatchObject({ url: 'https://cdn/r1.mp4', active: true, source_time_ms: 11500, lane: 'prime_vo' });
    expect(s.volume).toBeCloseTo(dbToLinear(-6) * 0.5, 3);
  });
  test('approved dialogue plays its take from its trim; normalise is noted for the render', () => {
    const s = at(2500).dialogue;
    expect(s).toMatchObject({ url: 'https://cdn/ap1.webm', active: true, source_time_ms: 700, volume: 1, label: 'Beat 1 · line 3', normalise: true });
    expect(at(4000).dialogue).toMatchObject({ active: false, volume: 0, source_time_ms: null });
  });
  test('music has no file until the library exists, and nothing plays in its place', () => {
    expect(at(1000).music).toMatchObject({ url: null, missing: expect.stringMatching(/library is pending/), clipped: true });
  });
  test('a lane muted in the preview is muted; nothing else changes', () => {
    const muted = at(2500, { mutedLanes: { dialogue: true } });
    expect(muted.dialogue.muted).toBe(true);
    expect(muted.commentary.muted).toBe(false);
  });
});

// ── D5b: why an approved take has no file (Evoni, 2026-12-07) ───────────────
//
// A take's audio_url is a short-lived signed GET. When the server has no media
// bucket configured it signs nothing and says so: audio_url null plus
// audio_unavailable 'BUCKET_NOT_CONFIGURED'. The monitor must not report that
// as a missing recording -- the recording is there; the server cannot serve it.
// Only that one marker is read, and the response shape never changes.
describe('a dialogue event with no file: which reason the monitor gives', () => {
  // The same edit throughout, so only the take's media entry differs.
  const mix = mixPlan(EDIT);
  const withTake = (take) => mixAt(mix, 2500, mediaIndex({ ...FIXTURE, takes: [take] }))
    .find((s) => s.kind === 'dialogue');

  test('1 the recognised marker gives the configuration reason, not a missing file', () => {
    const s = withTake({ approval_id: 'ap1', audio_url: null, audio_unavailable: 'BUCKET_NOT_CONFIGURED' });
    expect(s.url).toBeNull();
    expect(s.missing).toBe("Audio playback is unavailable: the server's media bucket is not configured.");
    expect(s.missing).not.toMatch(/file is missing/);
    // No claim that the object itself was looked at: nothing here reads S3.
    expect(s.missing).not.toMatch(/verified|intact|exists|confirmed|safe/i);
    // The response structure is the one it always was.
    expect(s).toMatchObject({ kind: 'dialogue', lane: 'dialogue', label: 'Beat 1 · line 3', active: true });
    expect(Object.keys(s).sort()).toEqual(Object.keys(withTake({ approval_id: 'ap1', audio_url: null })).sort());
  });

  test('2 a genuinely missing recording keeps the message it always gave', () => {
    expect(withTake({ approval_id: 'ap1', audio_url: null }).missing).toBe("The approved take's file is missing");
    expect(withTake({ approval_id: 'ap1', audio_url: null, audio_unavailable: null }).missing).toBe("The approved take's file is missing");
    // And a take the index does not hold at all is still missing, as before.
    const none = mixAt(mix, 2500, mediaIndex({ ...FIXTURE, takes: [] })).find((s) => s.kind === 'dialogue');
    expect(none.url).toBeNull();
    expect(none.missing).toBe("The approved take's file is missing");
  });

  test('3 a take that has its url is unchanged: the url, and no missing key at all', () => {
    const s = withTake({ approval_id: 'ap1', audio_url: 'https://cdn/ap1.webm' });
    expect(s.url).toBe('https://cdn/ap1.webm');
    expect(s.missing).toBeNull();
    // The url wins even if a marker is somehow set beside it.
    const both = withTake({ approval_id: 'ap1', audio_url: 'https://cdn/ap1.webm', audio_unavailable: 'BUCKET_NOT_CONFIGURED' });
    expect(both.url).toBe('https://cdn/ap1.webm');
    expect(both.missing).toBeNull();
  });

  test('4 an unknown marker gets no special handling', () => {
    for (const marker of ['SOMETHING_ELSE', 'bucket_not_configured', 'BUCKET_NOT_CONFIGURED ', true, 1, {}]) {
      expect(withTake({ approval_id: 'ap1', audio_url: null, audio_unavailable: marker }).missing)
        .toBe("The approved take's file is missing");
    }
  });

  test("8 an ineligible take never becomes a mix event, flagged or not: it is a blocking finding instead", () => {
    // Revoked, superseded, outdated, reassigned: eligibility is settled by
    // placedDialogue/mixPlan, never by what the media index holds. This must
    // hold whether or not the take carries the marker, which is exactly why
    // keeping flagged takes in the index cannot widen what plays.
    for (const state of ['revoked', 'superseded', 'outdated_take', 'invalid']) {
      const edit = { ...EDIT, voiceTakes: { ap1: { ...EDIT.voiceTakes.ap1, playable: false, state } } };
      const plan = mixPlan(edit);
      expect(plan.dialogue).toEqual([]);
      expect(editFindings(edit).map((f) => [f.code, f.state])).toContainEqual(['dialogue_take_not_current', state]);
      for (const take of [
        { approval_id: 'ap1', audio_url: 'https://cdn/ap1.webm' },
        { approval_id: 'ap1', audio_url: null, audio_unavailable: 'BUCKET_NOT_CONFIGURED' },
      ]) {
        const sounds = mixAt(plan, 2500, mediaIndex({ ...FIXTURE, takes: [take] }));
        expect(sounds.find((s) => s.kind === 'dialogue')).toBeUndefined();
      }
    }
    // A take whose tie moved is ineligible the same way.
    const moved = { ...EDIT, voiceTakes: { ap1: { ...EDIT.voiceTakes.ap1, line_index: 4 } } };
    expect(mixPlan(moved).dialogue).toEqual([]);
  });
});

// #4034 PR 2a: a cut-out's url_cutout is a short-lived signed link. When it
// could not be signed the file is still there, and the monitor must not tell
// the operator green removal is unfinished -- she would re-key a finished
// take. Neither sentence claims the stored file was checked.
describe("a cut-out that exists but has no link: which reason the monitor gives", () => {
  const unservable = (over = {}) => ({
    url_raw: 'raw.mp4', url_cutout: null, key_status: 'done',
    cutout_stored: true, cutout_unavailable: 'BUCKET_NOT_APPROVED', ...over,
  });

  test('Prime: the note says the cut-out cannot be served, and the original is drawn', () => {
    const got = primeVideo(unservable(), true, false);
    expect(got).toEqual({ url: 'raw.mp4', cutout: false, note: "Prime's cutout can't be served right now: she is shown with her background." });
  });

  test('a performer, named: the same reason', () => {
    expect(performerVideo(unservable({ performer: 'lala' }), false).note)
      .toBe("Lala's cutout can't be served right now: she is shown with her background.");
    expect(performerVideo(unservable({ performer: 'guest', guest_name: 'Maya' }), false).note)
      .toBe("Maya's cutout can't be served right now: she is shown with her background.");
  });

  test('every marker this build knows reads the same way', () => {
    for (const marker of ['BUCKET_NOT_CONFIGURED', 'BUCKET_NOT_APPROVED', 'REFERENCE_NOT_RECOGNISED', 'REFERENCE_MISMATCH', 'LINK_NOT_SIGNED']) {
      expect(primeVideo(unservable({ cutout_unavailable: marker }), true, false).note).toMatch(/can't be served/);
    }
  });

  test('a cut-out that is genuinely not there keeps the message it always gave', () => {
    // No flag at all (the server's own rows, the render manifest's).
    expect(primeVideo({ url_raw: 'raw.mp4', key_status: 'done' }, true, false).note).toMatch(/cutout isn't ready/);
    // The flag says the file is NOT stored: not a signing problem.
    expect(primeVideo(unservable({ cutout_stored: false }), true, false).note).toMatch(/cutout isn't ready/);
    // Stored, but green removal never finished: not ready is the truth.
    expect(primeVideo(unservable({ key_status: 'queued' }), true, false).note).toMatch(/cutout isn't ready/);
    // A marker this build does not know is not read.
    expect(primeVideo(unservable({ cutout_unavailable: 'SOMETHING_NEW' }), true, false).note).toMatch(/cutout isn't ready/);
    // A marker with no stored flag is not enough either.
    expect(performerVideo({ url_raw: 'raw.mp4', key_status: 'done', cutout_unavailable: 'BUCKET_NOT_APPROVED' }, false).note).toMatch(/cutout isn't ready/);
  });

  test('a link that IS signed still wins, and no note is given', () => {
    expect(primeVideo(unservable({ url_cutout: 'cut.webm', cutout_unavailable: undefined }), true, false))
      .toEqual({ url: 'cut.webm', cutout: true, note: null });
  });
});
