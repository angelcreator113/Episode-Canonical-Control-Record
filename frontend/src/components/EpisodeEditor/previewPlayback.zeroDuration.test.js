/**
 * Phase 1C playback feasibility (draft amendment §29, §30): why one approved
 * dialogue placement on a scene-less edit cannot be heard, and what the
 * smallest change to that edit would have to be.
 *
 * Every module here is the shipped one. Nothing is stubbed but the clock, the
 * frame scheduler and the audio elements, which usePreviewPlayback already
 * takes as injected dependencies. The data is synthetic and in memory: no
 * fixture, no database, no server.
 *
 * The seven proofs Evoni authorized (2026-12-09) are labelled P1..P7. The
 * negative controls are labelled NC1..NC6 and exist because each proof would
 * otherwise pass for the wrong reason -- most of all P2, which must show the
 * placement is dropped by the TRIM and not because the take is unplayable.
 */
import { describe, test, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useState } from 'react';
import { beatTimeline, mixPlan, placedDialogue, editFindings } from '../../lib/editTimeline';
import { mediaIndex, buildTimeline } from '../../lib/editorModel';
import { mixAt } from '../../lib/previewPlan';
import usePreviewPlayback from './usePreviewPlayback';

// ---------------------------------------------------------------------------
// The synthetic edit: the shape of the development episode as §28 measured it.
// One live dialogue_placement, beat 1, line 0, its approval current and
// playable, a 3000 ms take -- and no scene clips at all.
// ---------------------------------------------------------------------------

const APPROVAL = 'ap1';
const AUDIO_URL = 'https://cdn.example/approved-take.webm';

const PLACEMENT = {
  id: 'd1', kind: 'dialogue_placement',
  anchor_kind: 'beat_start', anchor_beat: 1, anchor_ref: null, offset_ms: 0,
  voice_association_id: 'as1', voice_approval_id: APPROVAL,
  line_beat: 1, line_index: 0, values: {},
};

const TAKE = {
  playable: true, state: 'current', association_id: 'as1', beat_number: 1, line_index: 0,
  in_ms: 0, out_ms: 3000, source_duration_ms: 3000,
  gain_db: 0, fade_in_ms: 0, fade_out_ms: 0, normalise: false,
};

/** The edit with no scene clips: what is on the box today. */
const sceneless = (over = {}) => ({
  fps: 30, beatModes: {}, beatDurations: {},
  sceneClips: [],
  segments: [],
  pip: { id: 'p', default_layout: null, default_visible: true, use_cutout: true },
  visibility: [],
  items: [PLACEMENT],
  audioItems: [],
  lineTimes: {},
  voiceTakes: { [APPROVAL]: TAKE },
  ...over,
});

/** The same edit with exactly one scene clip of `ms` on beat 1. */
const withScene = (ms, over = {}) => sceneless({
  sceneClips: [{
    id: 'c1', beat_number: 1, position: 0,
    source_kind: 'angle_still', source_id: 'a1',
    source_in_ms: 0, source_out_ms: ms, source_duration_ms: null, duration_ms: ms,
  }],
  ...over,
});

const MEDIA = mediaIndex({
  sceneSets: [{ id: 'set1', name: 'Closet', angles: [{ id: 'a1', angle_label: 'Wide', still_image_url: 'https://cdn.example/a1.jpg' }] }],
  takes: [{ approval_id: APPROVAL, audio_url: AUDIO_URL }],
});

const dialogueOf = (edit) => mixPlan(edit).dialogue;

// ---------------------------------------------------------------------------
// The player harness, injected exactly as the shipped hook allows.
// ---------------------------------------------------------------------------

function fakeAudio() {
  const el = {
    paused: true, currentTime: 0, volume: 1, playbackRate: 1, src: '', dataset: {}, preload: '',
    play: vi.fn(() => { el.paused = false; return Promise.resolve(); }),
    pause: vi.fn(() => { el.paused = true; }),
    addEventListener: vi.fn(), removeAttribute: vi.fn(),
  };
  return el;
}

function setup({ duration, sounds = () => [], masterVolume = 0.5 } = {}) {
  let wall = 0;
  const frames = [];
  const made = [];
  const hook = renderHook(() => {
    const [playhead, setPlayhead] = useState(0);
    const player = usePreviewPlayback({
      duration, playhead, setPlayhead, soundsAt: sounds, masterVolume,
      now: () => wall,
      raf: (fn) => { frames.push(fn); return frames.length; },
      cancelRaf: () => { frames.length = 0; },
      makeAudio: () => { const a = fakeAudio(); made.push(a); return a; },
    });
    return { playhead, player };
  });
  const advance = (ms) => act(() => {
    wall += ms;
    const run = frames.splice(0);
    for (const fn of run) fn();
  });
  return { hook, advance, made, pending: () => frames.length };
}

/** The real mix, read the way EpisodeEditor.jsx reads it. */
const soundsFrom = (edit, media = MEDIA, mutedLanes = {}) => {
  const mix = mixPlan(edit);
  return (t) => mixAt(mix, t, media, { mutedLanes });
};

// ===========================================================================
// P1 -- zero scene clips produce timeline duration 0
// ===========================================================================

describe('P1 the edit clock is built from scene clips alone', () => {
  test('no scene clips: duration is 0 and every beat is empty', () => {
    const tl = beatTimeline(sceneless());
    expect(tl.duration).toBe(0);
    expect(tl.beats).toHaveLength(14);
    for (const b of tl.beats) {
      expect(b.start).toBe(0);
      expect(b.end).toBe(0);
    }
  });

  test('the dialogue placement contributes nothing to the clock', () => {
    // Same edit, placement removed: the duration does not move.
    expect(beatTimeline(sceneless({ items: [] })).duration).toBe(0);
    expect(beatTimeline(sceneless()).duration).toBe(0);
  });

  test('the model the Editor passes to the player carries that same 0', () => {
    // EpisodeEditor.jsx: duration: model?.duration || 0.
    expect(buildTimeline(sceneless(), MEDIA).duration).toBe(0);
  });

  // NC1: the duration is 0 because there is nothing to measure, not because
  // beatTimeline cannot measure. One clip and it moves.
  test('NC1 one scene clip of 4000 ms gives duration 4000', () => {
    expect(beatTimeline(withScene(4000)).duration).toBe(4000);
    expect(buildTimeline(withScene(4000), MEDIA).duration).toBe(4000);
  });
});

// ===========================================================================
// P2 -- the placement is removed from the mix when duration is 0
// ===========================================================================

describe('P2 the mix drops the placement at duration 0', () => {
  test('mix.dialogue is empty, and so is the whole mix', () => {
    const mix = mixPlan(sceneless());
    expect(mix.duration_ms).toBe(0);
    expect(mix.dialogue).toEqual([]);
    expect(mix.commentary).toEqual([]);
    expect(mix.audio).toEqual([]);
  });

  // NC2, and the point of this whole file: the drop is the TRIM. The take is
  // current, playable, correctly associated and correctly ranged -- the
  // placement resolves to a real 0..3000 span and is still dropped.
  test('NC2 the take is playable and the span resolves: the drop is the trim, not the take', () => {
    const [d] = placedDialogue(sceneless());
    expect(d.problem).toBeNull();
    expect(d.error).toBeUndefined();
    expect(d.bad_range).toBe(false);
    expect(d.start).toBe(0);
    expect(d.end).toBe(3000);
    expect(d.length).toBe(3000);
    // ... and yet:
    expect(dialogueOf(sceneless())).toEqual([]);
  });

  test('NC3 an unplayable take is dropped even when the interval covers it', () => {
    const edit = withScene(3000, { voiceTakes: { [APPROVAL]: { ...TAKE, playable: false, state: 'superseded' } } });
    const [d] = placedDialogue(edit);
    expect(d.problem).toEqual({ state: 'superseded', reason: null });
    expect(dialogueOf(edit)).toEqual([]);
  });

  test('NC4 a take reassigned to another line is dropped even when the interval covers it', () => {
    const edit = withScene(3000, { voiceTakes: { [APPROVAL]: { ...TAKE, line_index: 7 } } });
    const [d] = placedDialogue(edit);
    expect(d.problem).toEqual({ state: 'association_changed', reason: 'take_reassigned' });
    expect(dialogueOf(edit)).toEqual([]);
  });

  test('no sound is listed at any time in the window, so nothing can play', () => {
    const at = soundsFrom(sceneless());
    for (const t of [0, 1, 1500, 2999, 3000]) expect(at(t)).toEqual([]);
  });
});

// ===========================================================================
// P3 -- normal Play does not start with duration 0
// ===========================================================================

describe('P3 the transport refuses to start at duration 0', () => {
  test('Play is a no-op: no clock, no frame, no playhead movement', () => {
    const { hook, advance, pending } = setup({ duration: 0, sounds: soundsFrom(sceneless()) });
    act(() => hook.result.current.player.play());
    expect(hook.result.current.player.playing).toBe(false);
    expect(pending()).toBe(0);
    advance(5000);
    expect(hook.result.current.playhead).toBe(0);
    expect(hook.result.current.player.playing).toBe(false);
  });

  test('the space bar goes through the same guard', () => {
    const { hook } = setup({ duration: 0, sounds: soundsFrom(sceneless()) });
    act(() => hook.result.current.player.toggle());
    expect(hook.result.current.player.playing).toBe(false);
  });

  test('no audio element is ever created, so the approved URL is never requested', () => {
    const { hook, advance, made } = setup({ duration: 0, sounds: soundsFrom(sceneless()) });
    act(() => hook.result.current.player.play());
    advance(5000);
    act(() => hook.result.current.player.pause());
    expect(made).toEqual([]);
  });

  // The documented bypass (§29.6): L skips the guard, and is still silent.
  test('L bypasses the guard and still produces no sound, and the clock ends at once', () => {
    const { hook, advance, made } = setup({ duration: 0, sounds: soundsFrom(sceneless()) });
    act(() => hook.result.current.player.faster());
    expect(hook.result.current.player.playing).toBe(true); // the clock did start
    advance(0);
    expect(hook.result.current.player.playing).toBe(false); // and ended on its first frame
    expect(hook.result.current.playhead).toBe(0);
    expect(made).toEqual([]); // nothing was ever loaded
  });

  // NC5: the transport is not broken. The same hook plays when given a clock.
  test('NC5 the same transport plays normally at duration 3000', () => {
    const { hook, advance } = setup({ duration: 3000, sounds: soundsFrom(withScene(3000)) });
    act(() => hook.result.current.player.play());
    expect(hook.result.current.player.playing).toBe(true);
    advance(1000);
    expect(hook.result.current.playhead).toBe(1000);
  });
});

// ===========================================================================
// P4 -- a valid 3000 ms scene clip creates a usable playback interval
// ===========================================================================

describe('P4 one scene clip creates the interval', () => {
  test('3000 ms of scene gives a 0..3000 clock, and beat 1 holds it', () => {
    const tl = beatTimeline(withScene(3000));
    expect(tl.duration).toBe(3000);
    expect(tl.beats[0]).toMatchObject({ beat: 1, start: 0, end: 3000, content_ms: 3000 });
    expect(tl.beats[1]).toMatchObject({ beat: 2, start: 3000, end: 3000 });
  });

  test('the clip resolves to real media, so the interval is not a phantom', () => {
    const model = buildTimeline(withScene(3000), MEDIA);
    const scene = model.blocks.scene.find((b) => b.id === 'c1');
    expect(scene).toBeTruthy();
    expect(scene).toMatchObject({ start: 0, end: 3000 });
  });

  // The boundary that fixes "at least 3000 ms". Below the take's length the
  // placement is truncated and the edit is still blocking.
  test.each([
    [0, 'dropped'],
    [1, 'truncated'],
    [2999, 'truncated'],
    [3000, 'whole'],
    [4000, 'whole'],
  ])('a %i ms clip leaves the placement %s', (ms, outcome) => {
    const edit = ms === 0 ? sceneless() : withScene(ms);
    const [ev] = dialogueOf(edit);
    if (outcome === 'dropped') {
      expect(ev).toBeUndefined();
      return;
    }
    expect(ev).toBeTruthy();
    expect(ev.timeline_start_ms).toBe(0);
    expect(ev.timeline_end_ms).toBe(outcome === 'whole' ? 3000 : ms);
    expect(ev.source_end_ms).toBe(outcome === 'whole' ? 3000 : ms);
  });

  // What the Editor header would read afterwards. §28 measured 15 blocking and
  // 1 warning on the scene-less edit -- which the first assertion reproduces
  // exactly, so the synthetic edit here is the real one's shape.
  //
  // The second assertion was WRONG when first written (13 was predicted) and
  // is left as measured: giving beat 1 a length creates a Prime coverage
  // requirement it never had at zero length, so one blocking finding is
  // traded, not removed. Playback does not read findings (P3/P6/P7 above run
  // with 14 of them outstanding), but Save Draft and the render do.
  test('the findings move from 15 blocking / 1 warning to 14 blocking / 0 warnings', () => {
    const count = (edit) => {
      const f = editFindings(edit, MEDIA);
      return {
        blocking: f.filter((x) => x.severity === 'blocking').length,
        warning: f.filter((x) => x.severity === 'warning').length,
        sceneMissing: f.filter((x) => x.code === 'scene_missing').length,
      };
    };
    expect(count(sceneless())).toEqual({ blocking: 15, warning: 1, sceneMissing: 14 });
    expect(count(withScene(3000))).toEqual({ blocking: 14, warning: 0, sceneMissing: 13 });
  });

  test('the traded finding is prime_footage_missing on beat 1, and it is new', () => {
    const codes = (edit) => editFindings(edit, MEDIA).map((f) => f.code);
    expect(codes(sceneless())).not.toContain('prime_footage_missing');
    expect(codes(withScene(3000))).toContain('prime_footage_missing');
    const f = editFindings(withScene(3000), MEDIA).find((x) => x.code === 'prime_footage_missing');
    expect(f).toMatchObject({ severity: 'blocking', beat: 1, from_ms: 0, to_ms: 3000 });
  });

  // The trap in the proposal: a beat with a stored length lasts exactly that,
  // "whatever its scene clips" (editTimeline's own header). A locked beat 1
  // shorter than the take makes a 3000 ms clip useless, so the locked length
  // has to be read before anything is placed.
  test('a locked beat 1 cuts the clip to the locked length, however long the clip is', () => {
    const locked = (ms, clipMs) => withScene(clipMs, { beatDurations: { 1: ms } });
    expect(beatTimeline(locked(1000, 3000)).duration).toBe(1000);
    const [ev] = dialogueOf(locked(1000, 3000));
    expect(ev.timeline_end_ms).toBe(1000); // truncated, not whole
    expect(editFindings(locked(1000, 3000), MEDIA).map((f) => f.code)).toContain('dialogue_beyond_edit');
    // A locked length at or above the take is fine.
    expect(beatTimeline(locked(3000, 3000)).duration).toBe(3000);
    expect(dialogueOf(locked(3000, 3000))[0].timeline_end_ms).toBe(3000);
    // And a locked length longer than the clip leaves a gap but keeps the take whole.
    expect(beatTimeline(locked(5000, 3000)).duration).toBe(5000);
    expect(dialogueOf(locked(5000, 3000))[0].timeline_end_ms).toBe(3000);
  });

  // The other fixture-dependent outcome: prime_footage_missing is raised only
  // for a beat whose prime_mode is not gameplay_only (modeOf's default is
  // 'required'). Which beat 1 is on the real episode is a database fact.
  test('a gameplay_only beat 1 takes the new blocking finding away again', () => {
    const codes = (edit) => editFindings(edit, MEDIA).map((f) => f.code);
    expect(codes(withScene(3000, { beatModes: { 1: 'gameplay_only' } }))).not.toContain('prime_footage_missing');
    const f = editFindings(withScene(3000, { beatModes: { 1: 'gameplay_only' } }), MEDIA);
    expect(f.filter((x) => x.severity === 'blocking')).toHaveLength(13);
    // ... and the placement is still whole and still playable.
    expect(dialogueOf(withScene(3000, { beatModes: { 1: 'gameplay_only' } }))).toHaveLength(1);
  });

  test('NC6 below 3000 ms the edit still blocks on dialogue_beyond_edit; at 3000 it does not', () => {
    const codes = (edit) => editFindings(edit, MEDIA).map((f) => f.code);
    expect(codes(sceneless())).toContain('dialogue_beyond_edit');
    expect(codes(withScene(2999))).toContain('dialogue_beyond_edit');
    expect(codes(withScene(3000))).not.toContain('dialogue_beyond_edit');
    expect(codes(withScene(4000))).not.toContain('dialogue_beyond_edit');
  });
});

// ===========================================================================
// P5 -- the placement survives the trim when the interval covers it
// ===========================================================================

describe('P5 the placement survives, whole and unaltered', () => {
  test('one dialogue event, 0..3000, reading its source from the start', () => {
    const d = dialogueOf(withScene(3000));
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({
      kind: 'dialogue', item_id: 'd1', approval_id: APPROVAL, association_id: 'as1',
      beat: 1, line_index: 0,
      timeline_start_ms: 0, timeline_end_ms: 3000,
      source_start_ms: 0, source_end_ms: 3000,
      gain_db: 0, fade_in_ms: 0, fade_out_ms: 0,
    });
  });

  test('it is the only sound, and it is active across the interval and not outside it', () => {
    const at = soundsFrom(withScene(3000));
    expect(at(0)).toHaveLength(1);
    expect(at(0)[0]).toMatchObject({ kind: 'dialogue', active: true, muted: false });
    expect(at(1500)[0].active).toBe(true);
    expect(at(2999)[0].active).toBe(true);
    expect(at(3000)[0].active).toBe(false);
    expect(at(0)[0].label).toBe('Beat 1 · line 1');
  });
});

// ===========================================================================
// P6 -- the playhead advances through the dialogue interval
// ===========================================================================

describe('P6 the playhead crosses the interval', () => {
  test('it advances in whole frames and stops at the end of the edit', () => {
    const { hook, advance } = setup({ duration: 3000, sounds: soundsFrom(withScene(3000)) });
    act(() => hook.result.current.player.play());
    advance(1000);
    expect(hook.result.current.playhead).toBe(1000);
    advance(1000);
    expect(hook.result.current.playhead).toBe(2000);
    advance(500);
    expect(hook.result.current.playhead).toBe(2500);
    advance(1000);
    expect(hook.result.current.player.playing).toBe(false);
    expect(hook.result.current.playhead).toBe(3000);
  });

  test('every sampled point inside the interval has the dialogue active', () => {
    const at = soundsFrom(withScene(3000));
    for (const t of [0, 500, 1000, 1500, 2000, 2500, 2999]) {
      expect(at(t)[0].active).toBe(true);
    }
  });
});

// ===========================================================================
// P7 -- the audio path receives the approved source URL
// ===========================================================================

describe('P7 the approved take reaches an audio element', () => {
  test('the element is created with the approved URL and played at its level', () => {
    const { hook, made } = setup({ duration: 3000, sounds: soundsFrom(withScene(3000)) });
    act(() => hook.result.current.player.play());
    expect(made).toHaveLength(1);
    const el = made[0];
    expect(el.src).toBe(AUDIO_URL);
    expect(el.preload).toBe('auto');
    expect(el.play).toHaveBeenCalledTimes(1);
    expect(el.currentTime).toBe(0);
    expect(el.volume).toBeCloseTo(0.5, 5); // 0 dB take x 0.5 preview volume
  });

  test('it follows the clock, and is paused once the interval is past', () => {
    const { hook, advance, made } = setup({ duration: 3000, sounds: soundsFrom(withScene(3000)) });
    act(() => hook.result.current.player.play());
    const el = made[0];
    advance(1000);
    expect(el.currentTime).toBeCloseTo(1, 2); // 1000 ms into the source
    advance(1000);
    expect(el.currentTime).toBeCloseTo(2, 2);
    advance(1500);
    expect(el.pause).toHaveBeenCalled();
    expect(el.paused).toBe(true);
  });

  test('exactly one element is made for the one placement, however long it plays', () => {
    const { hook, advance, made } = setup({ duration: 3000, sounds: soundsFrom(withScene(3000)) });
    act(() => hook.result.current.player.play());
    advance(500); advance(500); advance(500); advance(500);
    expect(made).toHaveLength(1);
  });

  // NC7: "an element exists" is not "it is audible", and "no URL" is a
  // different fact from "not entered" (§29.4). Both are checked here so P7
  // cannot be read as proving more than it does.
  test('NC7a a muted lane still loads the file but never plays it', () => {
    const { hook, made } = setup({ duration: 3000, sounds: soundsFrom(withScene(3000), MEDIA, { dialogue: true }) });
    act(() => hook.result.current.player.play());
    expect(made).toHaveLength(1);
    expect(made[0].src).toBe(AUDIO_URL);
    expect(made[0].play).not.toHaveBeenCalled();
  });

  test('NC7b a take with no signed URL is listed with its reason and loads nothing', () => {
    const noUrl = mediaIndex({ takes: [{ approval_id: APPROVAL, audio_url: null }] });
    const at = soundsFrom(withScene(3000), noUrl);
    expect(at(0)[0]).toMatchObject({ url: null, missing: "The approved take's file is missing" });
    const { hook, made } = setup({ duration: 3000, sounds: at });
    act(() => hook.result.current.player.play());
    expect(made).toEqual([]);
  });

  test('NC7c the missing-bucket marker gives its own sentence, not the missing-file one', () => {
    const noBucket = mediaIndex({ takes: [{ approval_id: APPROVAL, audio_url: null, audio_unavailable: 'BUCKET_NOT_CONFIGURED' }] });
    expect(soundsFrom(withScene(3000), noBucket)(0)[0].missing)
      .toBe("Audio playback is unavailable: the server's media bucket is not configured.");
  });
});
