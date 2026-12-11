'use strict';

/**
 * The episode edit's clock, layout and mix, worked out from its rows (Timeline
 * C1, Evoni, 2026-10-28; design Revision 6, R2.2, R4.2, R5.1, R5.6). Pure: no
 * database, no clock, no randomness, so the server, the C2 editor and the D1
 * render read the same answer from the same rows.
 *
 * The clock: beats 1-14 in order. A beat with a stored length
 * (edit.beatDurations[beat], the beat production's duration_ms) lasts
 * exactly that, whatever its scene clips: they fill it in position order and
 * are cut at its end, so replacing, trimming, splitting or removing a clip
 * never moves anything after it (Evoni, 2026-10-28). Clips short of the
 * length leave a gap (scene_gap), clips past it are cut (scene_overruns_beat);
 * neither changes the clock. A beat without one is in draft timing: it lasts
 * as long as its clips (each clip's own duration_ms). A beat with no clip is
 * the finding scene_missing (and, in draft timing, has no length).
 * Everything else is placed by an anchor plus an offset:
 *   beat_start  the beat's start (anchor_beat)
 *   edit_start  the edit's start: an absolute time
 *   line_start  a line's time, from edit.lineTimes[anchor_ref] (teleprompter
 *               marks; never estimated: until mapped, line_timing_unknown)
 *   item_start  a timeline item's own resolved time (anchor_ref)
 *
 * Dialogue: only dialogue placements play (timeline items of kind
 * dialogue_placement, placed by hand from a beat's start or the edit's start).
 * Each names its line association and approval; it plays only while that
 * approval is the current, playable one for that association and line
 * (edit.voiceTakes, from Voice Studio), for the approved revision's trim, and
 * never another take in its place. An approved line with no placement is
 * dialogue_unplaced.
 *
 * Prime: one take, one clock (R2.2). A segment plays its source from
 * source_in_ms, placed at its anchor; the commentary is a sub-range of the
 * same source, so at edit time t both read source_in_ms + (t - placement).
 * Hiding the PIP (visibility rules) draws no picture but never touches the
 * commentary; muting never hides the picture (R5.1 E). Coverage of a
 * required beat counts placed video, whatever the visibility or the mute.
 *
 * Shapes (what episodeEditService.loadEdit builds; tests build them directly):
 *   edit = { fps, beatModes: { [beat]: 'required' | 'gameplay_only' },
 *            beatDurations: { [beat]: ms }, sceneClips, segments (current
 *            only), pip, visibility (in order), items (dialogue placements
 *            included), audioItems, lineTimes,
 *            voiceTakes: { [approval_id]: { playable, state, reason,
 *              association_id, beat_number, line_index, in_ms, out_ms,
 *              source_duration_ms, gain_db, fade_in_ms, fade_out_ms, normalise,
 *              source_asset_id, s3_key } } (every playable approval, and each
 *              approval a placement names) }
 * Times are integer milliseconds; layout is pixels at 1920x1080.
 */

const FRAME_W = 1920;
const FRAME_H = 1080;
const BEATS = Array.from({ length: 14 }, (_, i) => i + 1);
const PIP_WIDTH = Math.round(FRAME_W * 0.28);
const PIP_HEIGHT = Math.round((PIP_WIDTH * 9) / 16);
const PIP_MARGIN = 40;
/** The PIP's default place: bottom right, 28 % of the frame's width (design R4.3). */
const DEFAULT_LAYOUT = Object.freeze({ x: FRAME_W - PIP_WIDTH - PIP_MARGIN, y: FRAME_H - PIP_HEIGHT - PIP_MARGIN, w: PIP_WIDTH, h: PIP_HEIGHT });
/** A gap longer than one frame at 30 fps is a coverage finding (R5.1). */
const GAP_TOLERANCE_MS = 33;

// The frame grid (render manifest, Evoni, 2026-11-16): 30 frames a second. A frame's time is
// whole ms; the working preview's snapToFrame (frontend previewPlan) gives the same answers.
const FPS = 30;
/** The frame nearest to an edit time. */
const frameOf = (ms) => Math.round(((Number(ms) || 0) * FPS) / 1000);
/** A frame's edit time, in whole ms. */
const frameTime = (frame) => Math.round((frame * 1000) / FPS);
/** An edit time snapped to the nearest frame. */
const snapToFrame = (ms) => frameTime(frameOf(ms));

const modeOf = (edit, beat) => (edit.beatModes && edit.beatModes[beat] === 'gameplay_only' ? 'gameplay_only' : 'required');
const lockedLength = (edit, beat) => {
  const ms = edit.beatDurations ? Number(edit.beatDurations[beat]) : NaN;
  return Number.isInteger(ms) && ms > 0 ? ms : null;
};
const DIALOGUE = 'dialogue_placement';
const placementsOf = (edit) => (edit.items || []).filter((i) => i.kind === DIALOGUE);

/**
 * Each beat's span on the edit clock, and each scene clip's. A beat with a
 * stored length (locked) ends there; its clips are cut at that end (cut_ms),
 * a clip wholly past it has an empty span. content_ms is the clips' own total.
 */
function beatTimeline(edit) {
  const byBeat = new Map(BEATS.map((b) => [b, []]));
  for (const c of edit.sceneClips || []) if (byBeat.has(c.beat_number)) byBeat.get(c.beat_number).push(c);
  let t = 0;
  const beats = [];
  for (const b of BEATS) {
    const clips = byBeat.get(b).slice().sort((x, y) => x.position - y.position);
    const locked = lockedLength(edit, b);
    const start = t;
    const limit = locked == null ? Infinity : start + locked;
    let at = start;
    const placed = clips.map((clip) => {
      const from = Math.min(at, limit);
      const to = Math.min(at + clip.duration_ms, limit);
      at += clip.duration_ms;
      return { clip, start: from, end: to, cut_ms: clip.duration_ms - (to - from) };
    });
    const content = at - start;
    t = locked == null ? at : limit;
    beats.push({ beat: b, start, end: t, clips: placed, mode: modeOf(edit, b), locked: locked != null, content_ms: content });
  }
  return { beats, duration: t };
}

/** { t } for an anchor plus offset, or { error } (anchor_unresolved reasons). */
function resolveAnchor(edit, timeline, a, seen = new Set()) {
  const offset = Number(a.offset_ms) || 0;
  if (a.anchor_kind === 'beat_start') {
    const beat = timeline.beats.find((b) => b.beat === a.anchor_beat);
    if (!beat) return { error: 'no_such_beat' };
    return { t: beat.start + offset };
  }
  if (a.anchor_kind === 'edit_start') return { t: offset };
  if (a.anchor_kind === 'line_start') {
    const at = edit.lineTimes ? edit.lineTimes[a.anchor_ref] : undefined;
    return Number.isFinite(at) ? { t: at + offset } : { error: 'line_timing_unknown' };
  }
  if (a.anchor_kind === 'item_start') {
    if (seen.has(a.anchor_ref)) return { error: 'anchor_cycle' };
    const item = (edit.items || []).find((i) => i.id === a.anchor_ref);
    if (!item) return { error: 'anchor_missing' };
    const next = new Set(seen).add(a.anchor_ref);
    const r = resolveAnchor(edit, timeline, item, next);
    return r.error ? r : { t: r.t + offset };
  }
  return { error: 'unknown_anchor' };
}

/** Each current segment where it is placed: video and commentary spans on the edit clock. */
function placedSegments(edit, timeline = beatTimeline(edit)) {
  return (edit.segments || []).map((seg, order) => {
    const r = resolveAnchor(edit, timeline, seg);
    if (r.error) return { seg, order, error: r.error };
    const start = r.t;
    return {
      seg,
      order,
      start,
      end: start + (seg.source_out_ms - seg.source_in_ms),
      // No commentary (a NULL range): nothing to place.
      audioStart: seg.audio_in_ms == null ? null : start + (seg.audio_in_ms - seg.source_in_ms),
      audioEnd: seg.audio_out_ms == null ? null : start + (seg.audio_out_ms - seg.source_in_ms),
    };
  });
}

/**
 * Each dialogue placement where it is placed, with its take: { item, take,
 * start, end, length, error (its anchor), problem (the take may not play:
 * { state, reason }), bad_range }. The length is the approved revision's trim
 * (in to out), never past the source's measured length.
 */
function placedDialogue(edit, timeline = beatTimeline(edit)) {
  return placementsOf(edit).map((item) => {
    const take = (edit.voiceTakes && edit.voiceTakes[item.voice_approval_id]) || null;
    let problem = null;
    if (!take) problem = { state: 'not_found', reason: null };
    else if (!take.playable) problem = { state: take.state || 'not_playable', reason: take.reason || null };
    else if (take.association_id !== item.voice_association_id || take.beat_number !== item.line_beat || take.line_index !== item.line_index) {
      problem = { state: 'association_changed', reason: 'take_reassigned' };
    }
    const length = take ? Math.min(take.out_ms, take.source_duration_ms ?? take.out_ms) - take.in_ms : null;
    const badRange = Boolean(take) && (!(length > 0) || (take.source_duration_ms != null && take.out_ms > take.source_duration_ms));
    const r = resolveAnchor(edit, timeline, item);
    if (r.error) return { item, take, error: r.error, problem, bad_range: badRange, length };
    return { item, take, start: r.t, end: length > 0 ? r.t + length : r.t, length, problem, bad_range: badRange };
  });
}
const playable = (d) => !d.error && !d.problem && !d.bad_range;

/** Whether the PIP is shown at t: the default, then each applying rule in order (the last wins). */
function visibleAt(edit, timeline, t) {
  let visible = !(edit.pip && edit.pip.default_visible === false);
  for (const rule of edit.visibility || []) {
    let from;
    let to;
    if (rule.scope === 'beat') {
      const beat = timeline.beats.find((b) => b.beat === rule.beat_number);
      if (!beat) continue;
      from = beat.start;
      to = beat.end;
    } else {
      const s = resolveAnchor(edit, timeline, rule);
      const e = resolveAnchor(edit, timeline, { anchor_kind: rule.end_anchor_kind, anchor_beat: rule.end_anchor_beat, anchor_ref: rule.end_anchor_ref, offset_ms: rule.end_offset_ms });
      if (s.error || e.error) continue;
      from = s.t;
      to = e.t;
    }
    if (t >= from && t < to) visible = rule.visible !== false;
  }
  return visible;
}

const covering = (placed, t) => placed.filter((p) => !p.error && t >= p.start && t < p.end);
// Of overlapping segments, the one placed latest (then the one listed last) is drawn.
const topmost = (list) => list.slice().sort((a, b) => (a.start - b.start) || (a.order - b.order)).pop() || null;

/**
 * What the frame shows at edit time t: the beat, the scene clip and its source
 * time (a video held on its last frame past its source), and the PIP (null when
 * hidden or not covered). `prime_missing` marks a required beat with no
 * footage at t (the working preview's banner; nothing is drawn in its place).
 */
function layoutAt(edit, t, timeline = beatTimeline(edit), placed = placedSegments(edit, timeline)) {
  const beat = timeline.beats.find((b) => t >= b.start && t < b.end) || null;
  let scene = null;
  if (beat) {
    const span = beat.clips.find((c) => t >= c.start && t < c.end);
    if (span) {
      const { clip } = span;
      if (clip.source_kind === 'angle_still') {
        scene = { clip_id: clip.id, source_kind: clip.source_kind, source_id: clip.source_id, source_time_ms: null, held: false };
      } else {
        const want = clip.source_in_ms + (t - span.start);
        scene = { clip_id: clip.id, source_kind: clip.source_kind, source_id: clip.source_id, source_time_ms: Math.min(want, clip.source_out_ms), held: want > clip.source_out_ms };
      }
    }
  }
  const top = topmost(covering(placed, t));
  let pip = null;
  if (top && visibleAt(edit, timeline, t)) {
    pip = {
      segment_id: top.seg.id,
      raw_clip_id: top.seg.raw_clip_id,
      source_time_ms: top.seg.source_in_ms + (t - top.start),
      layout: { ...DEFAULT_LAYOUT, ...((edit.pip && edit.pip.default_layout) || {}), ...(top.seg.layout || {}) },
      cutout: Boolean(edit.pip && edit.pip.use_cutout),
    };
  }
  return {
    t,
    beat: beat ? beat.beat : null,
    scene,
    pip,
    prime_missing: Boolean(beat && beat.mode === 'required' && !top),
    // Inside a beat with no scene clip at t (a locked beat's gap, or no clip): nothing is drawn there.
    scene_gap: Boolean(beat && !scene),
  };
}

// ── C1b (Gate 2a, 2026-11-02; design R8.2, R8.3.1; rulings D3, D4, D5) ─────────

const LASTING_KINDS = ['performer_clip', 'caption'];

/** Each item of `kind` that lasts, where it is placed: [{ item, order, start, end }] (unresolved ones left out). */
function itemSpans(edit, timeline, kind) {
  const out = [];
  (edit.items || []).forEach((item, order) => {
    if (item.kind !== kind || !(item.duration_ms > 0)) return;
    const r = resolveAnchor(edit, timeline, item);
    if (!r.error) out.push({ item, order, start: r.t, end: r.t + item.duration_ms });
  });
  return out;
}

/**
 * The visual mode at t (R8.2): the beat's default (gameplay unless the beat
 * says cinematic), changed by each visual_mode item placed in that beat at or
 * before t (the latest wins; a tie goes to the one listed last). It holds
 * until the next change or the beat's end; the next beat starts in its own
 * default. It moves no time. null outside every beat.
 */
function modeAt(edit, t, timeline = beatTimeline(edit)) {
  const beat = timeline.beats.find((b) => t >= b.start && t < b.end);
  if (!beat) return null;
  let mode = (edit.beatVisualModes && edit.beatVisualModes[beat.beat] === 'cinematic') ? 'cinematic' : 'gameplay';
  let at = -Infinity;
  for (const item of edit.items || []) {
    if (item.kind !== 'visual_mode') continue;
    const r = resolveAnchor(edit, timeline, item);
    if (r.error || r.t < beat.start || r.t >= beat.end || r.t > t || r.t < at) continue;
    at = r.t;
    mode = item.values && item.values.mode === 'cinematic' ? 'cinematic' : 'gameplay';
  }
  return mode;
}

const opacityOf = (layout) => (layout && Number.isFinite(layout.opacity) ? layout.opacity : 1);
const boxOf = (layout) => ({ x: layout.x, y: layout.y, w: layout.w, h: layout.h });

/**
 * The picture at t as ordered layers, bottom to top (R8.3.1 with D3 and D4):
 * the scene; Lala's and guests' performer clips (by their layer, then the
 * order they were placed), over the scene and under Prime; Prime's PIP; then
 * captions and titles. Each layer has its kind, its source, its box in pixels
 * at FRAME_W x FRAME_H and its opacity (D5). A still picture (kind 'overlay',
 * PR 1) is last of all, by its own layer then placement order. Phone screens,
 * toasts, the cursor and stats still wait for their state model (Gate 2b).
 * layoutAt is unchanged.
 */
function layersAt(edit, t, timeline = beatTimeline(edit), placed = placedSegments(edit, timeline)) {
  const at = layoutAt(edit, t, timeline, placed);
  const layers = [];
  if (at.scene) layers.push({ kind: 'scene', ...at.scene, opacity: 1 });
  const performers = itemSpans(edit, timeline, 'performer_clip').filter((s) => t >= s.start && t < s.end)
    .sort((a, b) => ((a.item.values.layer || 0) - (b.item.values.layer || 0)) || (a.order - b.order));
  for (const s of performers) {
    const v = s.item.values;
    layers.push({
      kind: 'performer', item_id: s.item.id, raw_clip_id: v.raw_clip_id, source_time_ms: v.source_in_ms + (t - s.start),
      layout: boxOf(v.layout), opacity: opacityOf(v.layout), layer: v.layer || 0,
    });
  }
  if (at.pip) layers.push({ kind: 'pip', ...at.pip, layout: boxOf(at.pip.layout), opacity: opacityOf(at.pip.layout) });
  const captions = itemSpans(edit, timeline, 'caption').filter((s) => t >= s.start && t < s.end).sort((a, b) => a.order - b.order);
  for (const s of captions) {
    const v = s.item.values;
    layers.push({ kind: 'caption', item_id: s.item.id, text: v.text, style_key: v.style_key, layout: boxOf(v.layout), opacity: opacityOf(v.layout) });
  }
  // Still pictures last, so a title sits over everything (R8.3.1's "captions
  // and titles"). Ordered by their own layer, then by the order they were
  // placed — the rule performer clips already follow, so two overlays never
  // swap places between reads.
  const overlays = itemSpans(edit, timeline, 'overlay').filter((s) => t >= s.start && t < s.end)
    .sort((a, b) => ((a.item.values.layer || 0) - (b.item.values.layer || 0)) || (a.order - b.order));
  for (const s of overlays) {
    const v = s.item.values;
    layers.push({
      kind: 'overlay', item_id: s.item.id, asset_id: v.asset_id,
      layout: boxOf(v.layout), opacity: opacityOf(v.layout), fit: v.fit || 'contain', layer: v.layer || 0,
    });
  }
  return { t, beat: at.beat, mode: modeAt(edit, t, timeline), layers, prime_missing: at.prime_missing, scene_gap: at.scene_gap };
}

/** The source time a mix event plays at edit time t (one clock: no offset field). */
const sourceTimeAt = (event, t) => event.source_start_ms + (t - event.timeline_start_ms);

/**
 * What is heard: Prime's commentary (each placed, unmuted segment's audio
 * sub-range from its own take, on the take's clock), music and SFX, and
 * dialogue: each placement whose named approval is still current (the
 * approved revision's file and trim), nothing for any other. Visibility is not
 * read: hiding the PIP changes nothing here. Events are cut at the edit's
 * end, source and timeline together.
 *
 * With a range ({ start_ms, end_ms }; render manifest, Evoni, 2026-11-16) the
 * plan is cut to [start_ms, end_ms) the same way: an event wholly outside is
 * dropped, one crossing an edge is cut there. Each event then also carries
 * envelope_start_ms and envelope_end_ms, its span before the range cut it (as
 * the whole plan has it), so a fade the range cuts goes on from where it was
 * and does not start again. Without a range nothing is added.
 */
function mixPlan(edit, timeline = beatTimeline(edit), placed = placedSegments(edit, timeline), range = null) {
  const end = timeline.duration;
  const trim = (ev, from, to) => {
    if (ev.timeline_start_ms >= to || ev.timeline_end_ms <= from) return null;
    const lead = Math.max(0, from - ev.timeline_start_ms);
    const tail = Math.max(0, ev.timeline_end_ms - to);
    return { ...ev, timeline_start_ms: ev.timeline_start_ms + lead, source_start_ms: ev.source_start_ms + lead, timeline_end_ms: ev.timeline_end_ms - tail, source_end_ms: ev.source_end_ms - tail };
  };
  const from = range ? Math.max(0, Number(range.start_ms) || 0) : 0;
  const asked = range && range.end_ms != null && Number.isFinite(Number(range.end_ms)) ? Number(range.end_ms) : end;
  const to = Math.min(end, asked);
  const cut = (ev) => {
    const whole = trim(ev, 0, end);
    if (!whole || !range) return whole;
    const part = to > from ? trim(whole, from, to) : null;
    return part && { ...part, envelope_start_ms: whole.timeline_start_ms, envelope_end_ms: whole.timeline_end_ms };
  };
  const commentary = [];
  for (const p of placed) {
    if (p.error || p.seg.audio_muted || p.seg.audio_in_ms == null || p.seg.audio_out_ms == null) continue;
    const ev = cut({
      kind: 'commentary', segment_id: p.seg.id, raw_clip_id: p.seg.raw_clip_id,
      timeline_start_ms: p.audioStart, timeline_end_ms: p.audioEnd,
      source_start_ms: p.seg.audio_in_ms, source_end_ms: p.seg.audio_out_ms,
      gain_db: Number(p.seg.audio_gain_db) || 0, fade_in_ms: p.seg.audio_fade_in_ms || 0, fade_out_ms: p.seg.audio_fade_out_ms || 0,
    });
    if (ev) commentary.push(ev);
  }
  const audio = [];
  for (const a of edit.audioItems || []) {
    const r = resolveAnchor(edit, timeline, a);
    if (r.error) continue;
    const ev = cut({
      kind: a.track, item_id: a.id, asset_ref: a.asset_ref || null, slot: a.slot || null,
      timeline_start_ms: r.t, timeline_end_ms: r.t + (a.source_out_ms - a.source_in_ms),
      source_start_ms: a.source_in_ms, source_end_ms: a.source_out_ms,
      gain_db: Number(a.gain_db) || 0, fade_in_ms: a.fade_in_ms || 0, fade_out_ms: a.fade_out_ms || 0,
      duck_under_dialogue_db: a.duck_under_dialogue_db == null ? null : Number(a.duck_under_dialogue_db),
    });
    if (ev) audio.push(ev);
  }
  const dialogue = [];
  for (const d of placedDialogue(edit, timeline)) {
    if (!playable(d)) continue;
    const { item, take } = d;
    const ev = cut({
      kind: 'dialogue', item_id: item.id, approval_id: item.voice_approval_id, association_id: item.voice_association_id,
      beat: item.line_beat, line_index: item.line_index, source_asset_id: take.source_asset_id || null, s3_key: take.s3_key || null,
      timeline_start_ms: d.start, timeline_end_ms: d.end, source_start_ms: take.in_ms, source_end_ms: take.in_ms + d.length,
      gain_db: Number(take.gain_db) || 0, fade_in_ms: take.fade_in_ms || 0, fade_out_ms: take.fade_out_ms || 0, normalise: Boolean(take.normalise),
    });
    if (ev) dialogue.push(ev);
  }
  return { duration_ms: end, ...(range ? { range: { start_ms: from, end_ms: Math.max(from, to) } } : {}), commentary, audio, dialogue };
}

/**
 * Where Prime's commentary and a dialogue line are heard at once:
 * [{ commentary (segment id), dialogue (item id), start_ms, end_ms }].
 * Reported only: nothing is muted, ducked or moved.
 */
function audioOverlaps(mix) {
  const out = [];
  for (const c of (mix && mix.commentary) || []) {
    for (const d of (mix && mix.dialogue) || []) {
      const start = Math.max(c.timeline_start_ms, d.timeline_start_ms);
      const end = Math.min(c.timeline_end_ms, d.timeline_end_ms);
      if (start < end) out.push({ commentary: c.segment_id, dialogue: d.item_id, start_ms: start, end_ms: end });
    }
  }
  return out;
}

const KEYING = ['queued', 'processing', 'failed'];
/**
 * Which file a picture layer is drawn from (render manifest, Evoni,
 * 2026-11-16): { use: 'original' | 'cutout', blocked, reason }. purpose is
 * 'final' or 'preview'; layer is 'scene', 'pip' or 'performer'; clip is the
 * take's row. A scene is always the original. Prime's PIP is her cutout when
 * the edit asks for it (useCutout) and the cutout is done. A performer is
 * their cutout once it is done; a take never sent for green removal is drawn
 * as it is, meant that way. A cutout that is wanted and not there
 * (cutout_missing) blocks a final; a preview draws the original and says so.
 */
function mediaChoice({ purpose, layer, useCutout, clip }) {
  const original = { use: 'original', blocked: false, reason: null };
  if (layer === 'scene') return original;
  const status = (clip && clip.key_status) || 'none';
  // Whether a cut-out FILE exists, which is not whether a link to it could be
  // signed. A browser's row carries cutout_stored (rawClipsService.playable)
  // and its url_cutout is a short-lived signed link that can be absent for a
  // moment -- an unapproved bucket, a reference that does not check out --
  // while the file itself is there; reading the URL here would turn a signing
  // problem into missing media and block a final render (issue #4034). Rows
  // that do not carry the flag, the render manifest's and this server's own,
  // are read exactly as before.
  const storedCutout = clip && (clip.cutout_stored === undefined
    ? Boolean(clip.url_cutout || clip.s3_key_cutout)
    : clip.cutout_stored === true);
  const ready = status === 'done' && Boolean(storedCutout);
  const missing = { use: 'original', blocked: purpose === 'final', reason: 'cutout_missing' };
  if (layer === 'pip') {
    if (!useCutout) return original;
    return ready ? { use: 'cutout', blocked: false, reason: null } : missing;
  }
  if (ready) return { use: 'cutout', blocked: false, reason: null };
  // done with no file is a cutout that is wanted and not there, like one still queued or failed.
  return KEYING.includes(status) || status === 'done' ? missing : original;
}

/** Uncovered stretches of each required beat: prime_footage_missing (R5.1). */
function coverageFindings(edit, timeline = beatTimeline(edit), placed = placedSegments(edit, timeline)) {
  const findings = [];
  const spans = placed.filter((p) => !p.error).map((p) => [p.start, p.end]).sort((a, b) => a[0] - b[0]);
  for (const beat of timeline.beats) {
    if (beat.mode !== 'required' || beat.end <= beat.start) continue;
    let at = beat.start;
    const gaps = [];
    for (const [s, e] of spans) {
      if (e <= at || s >= beat.end) continue;
      if (s > at) gaps.push([at, Math.min(s, beat.end)]);
      at = Math.max(at, e);
      if (at >= beat.end) break;
    }
    if (at < beat.end) gaps.push([at, beat.end]);
    for (const [from, to] of gaps) {
      if (to - from > GAP_TOLERANCE_MS) findings.push({ code: 'prime_footage_missing', severity: 'blocking', beat: beat.beat, from_ms: from, to_ms: to });
    }
  }
  return findings;
}

/**
 * Every finding the rows alone can show. Blocking ones stop a review-ready
 * preview and the final render; warnings are shown, and a working preview is
 * always available. The service adds what needs other tables (sources deleted
 * or changed, lines with no approved take).
 */
function editFindings(edit) {
  const timeline = beatTimeline(edit);
  const placed = placedSegments(edit, timeline);
  const findings = [];
  // An unresolved anchor: a line mark that is not mapped is line_timing_unknown, always blocking (never
  // estimated); any other reason blocks for what must be on screen or heard (Prime, dialogue).
  const anchorFinding = (error, ref, what, blocking) => (error === 'line_timing_unknown'
    ? { code: 'line_timing_unknown', severity: 'blocking', ref, what }
    : { code: 'anchor_unresolved', severity: blocking ? 'blocking' : 'warning', ref, what, reason: error });

  for (const beat of timeline.beats) {
    if (!beat.clips.length) findings.push({ code: 'scene_missing', severity: 'blocking', beat: beat.beat });
    for (const span of beat.clips) {
      const c = span.clip;
      const played = span.start + (c.source_kind === 'angle_still' ? Infinity : c.source_out_ms - c.source_in_ms);
      if (played < span.end) findings.push({ code: 'scene_clip_holds_last_frame', severity: 'warning', beat: beat.beat, ref: c.id, from_ms: played, to_ms: span.end });
    }
    if (beat.locked && beat.clips.length) {
      const length = beat.end - beat.start;
      if (beat.content_ms < length) {
        findings.push({ code: 'scene_gap', severity: 'blocking', beat: beat.beat, from_ms: beat.start + beat.content_ms, to_ms: beat.end, gap_ms: length - beat.content_ms });
      } else if (beat.content_ms > length) {
        findings.push({ code: 'scene_overruns_beat', severity: 'blocking', beat: beat.beat, overrun_ms: beat.content_ms - length,
          refs: beat.clips.filter((sp) => sp.cut_ms > 0).map((sp) => sp.clip.id) });
      }
    }
  }
  // A take may span many beats (a whole-episode recording): what is checked is the segment's
  // placed interval on the edit, never its source against a beat (Evoni, 2026-10-28).
  for (const p of placed) {
    if (p.error) { findings.push(anchorFinding(p.error, p.seg.id, 'segment', true)); continue; }
    if (p.start < 0) findings.push({ code: 'segment_before_edit_start', severity: 'blocking', ref: p.seg.id, from_ms: p.start, to_ms: Math.min(0, p.end) });
    if (p.end > timeline.duration) findings.push({ code: 'segment_beyond_edit_end', severity: 'blocking', ref: p.seg.id, from_ms: Math.max(timeline.duration, p.start), to_ms: p.end });
  }
  const ok = placed.filter((p) => !p.error).sort((a, b) => a.start - b.start);
  for (let i = 1; i < ok.length; i += 1) {
    if (ok[i].start < ok[i - 1].end) findings.push({ code: 'prime_segments_overlap', severity: 'warning', ref: ok[i].seg.id, from_ms: ok[i].start, to_ms: Math.min(ok[i].end, ok[i - 1].end) });
  }
  for (const item of edit.items || []) {
    if (item.kind === DIALOGUE) continue;
    const r = resolveAnchor(edit, timeline, item);
    if (r.error) findings.push(anchorFinding(r.error, item.id, 'item', false));
  }
  for (const a of edit.audioItems || []) {
    const r = resolveAnchor(edit, timeline, a);
    if (r.error) findings.push(anchorFinding(r.error, a.id, 'audio_item', false));
  }
  for (const rule of edit.visibility || []) {
    if (rule.scope !== 'range') continue;
    const s = resolveAnchor(edit, timeline, rule);
    const e = resolveAnchor(edit, timeline, { anchor_kind: rule.end_anchor_kind, anchor_beat: rule.end_anchor_beat, anchor_ref: rule.end_anchor_ref, offset_ms: rule.end_offset_ms });
    const error = s.error || e.error;
    if (error) findings.push(anchorFinding(error, rule.id, 'visibility', false));
  }

  // Dialogue: only the named, current approval plays; nothing stands in for it.
  const takes = Object.entries(edit.voiceTakes || {});
  const lineKey = (beat, index) => `${beat}:${index}`;
  const currentAt = new Map(takes.filter(([, k]) => k.playable).map(([id, k]) => [lineKey(k.beat_number, k.line_index), id]));
  const dialogue = placedDialogue(edit, timeline);
  const placedLines = new Set();
  for (const d of dialogue) {
    const { item } = d;
    placedLines.add(lineKey(item.line_beat, item.line_index));
    if (d.error) { findings.push(anchorFinding(d.error, item.id, 'dialogue', true)); continue; }
    if (d.problem) {
      const current = currentAt.get(lineKey(item.line_beat, item.line_index));
      findings.push({ code: 'dialogue_take_not_current', severity: 'blocking', ref: item.id, beat: item.line_beat, line_index: item.line_index,
        approval_id: item.voice_approval_id, state: d.problem.state, reason: d.problem.reason,
        current_approval_id: current && current !== item.voice_approval_id ? current : null });
      continue;
    }
    if (d.bad_range) { findings.push({ code: 'dialogue_take_bad_range', severity: 'blocking', ref: item.id, beat: item.line_beat, line_index: item.line_index }); continue; }
    if (d.start < 0 || d.end > timeline.duration) {
      findings.push({ code: 'dialogue_beyond_edit', severity: 'blocking', ref: item.id, beat: item.line_beat, line_index: item.line_index, from_ms: d.start, to_ms: d.end, edit_ms: timeline.duration });
    }
    const beat = timeline.beats.find((b) => b.beat === item.line_beat);
    if (beat && (d.start < beat.start || d.end > beat.end)) {
      findings.push({ code: 'dialogue_outside_beat', severity: 'warning', ref: item.id, beat: item.line_beat, line_index: item.line_index, from_ms: d.start, to_ms: d.end, beat_from_ms: beat.start, beat_to_ms: beat.end });
    }
  }
  // Overlap is reported, never refused: two voices at once can be meant.
  const heard = dialogue.filter(playable).sort((a, b) => (a.start - b.start) || String(a.item.id).localeCompare(String(b.item.id)));
  for (let i = 0; i < heard.length; i += 1) {
    for (let j = i + 1; j < heard.length && heard[j].start < heard[i].end; j += 1) {
      findings.push({ code: 'dialogue_overlap', severity: 'warning', ref: heard[j].item.id, with: heard[i].item.id, from_ms: heard[j].start, to_ms: Math.min(heard[i].end, heard[j].end) });
    }
  }
  for (const [id, k] of takes) {
    if (!k.playable || placedLines.has(lineKey(k.beat_number, k.line_index))) continue;
    findings.push({ code: 'dialogue_unplaced', severity: 'blocking', beat: k.beat_number, line_index: k.line_index, approval_id: id });
  }

  // C1b: a performer clip or a caption that runs past the edit's end is cut there.
  for (const kind of LASTING_KINDS) {
    for (const s of itemSpans(edit, timeline, kind)) {
      if (s.end > timeline.duration) findings.push({ code: 'item_beyond_edit_end', severity: 'warning', ref: s.item.id, what: kind, from_ms: Math.max(timeline.duration, s.start), to_ms: s.end });
    }
  }

  findings.push(...coverageFindings(edit, timeline, placed));
  return findings;
}

/**
 * Where everything sits on the clock: beats, segments, dialogue, music and
 * SFX, items and visibility ranges, keyed for timingChanges.
 */
function timingOf(edit) {
  const timeline = beatTimeline(edit);
  const at = {};
  for (const b of timeline.beats) at[`beat:${b.beat}`] = [b.start, b.end];
  for (const p of placedSegments(edit, timeline)) if (!p.error) at[`segment:${p.seg.id}`] = [p.start, p.end];
  for (const d of placedDialogue(edit, timeline)) if (!d.error) at[`dialogue:${d.item.id}`] = [d.start, d.end];
  for (const a of edit.audioItems || []) {
    const r = resolveAnchor(edit, timeline, a);
    if (!r.error) at[`${a.track}:${a.id}`] = [r.t, r.t + (a.source_out_ms - a.source_in_ms)];
  }
  for (const i of edit.items || []) {
    if (i.kind === DIALOGUE) continue;
    const r = resolveAnchor(edit, timeline, i);
    if (!r.error) at[`item:${i.id}`] = [r.t, r.t];
  }
  for (const rule of edit.visibility || []) {
    if (rule.scope !== 'range') continue;
    const s = resolveAnchor(edit, timeline, rule);
    const e = resolveAnchor(edit, timeline, { anchor_kind: rule.end_anchor_kind, anchor_beat: rule.end_anchor_beat, anchor_ref: rule.end_anchor_ref, offset_ms: rule.end_offset_ms });
    if (!s.error && !e.error) at[`visibility:${rule.id}`] = [s.t, e.t];
  }
  return { duration_ms: timeline.duration, at };
}

/** What moved between two timings: [{ key, from: [start, end], to: [start, end], delta_ms }], in key order. */
function timingChanges(before, after) {
  const keys = [...new Set([...Object.keys(before.at), ...Object.keys(after.at)])].sort();
  const out = [];
  for (const key of keys) {
    const a = before.at[key] || null;
    const b = after.at[key] || null;
    if (a && b && a[0] === b[0] && a[1] === b[1]) continue;
    out.push({ key, from: a, to: b, delta_ms: a && b ? b[0] - a[0] : null });
  }
  return out;
}

module.exports = {
  FRAME_W, FRAME_H, DEFAULT_LAYOUT, GAP_TOLERANCE_MS, BEATS,
  FPS, frameOf, frameTime, snapToFrame,
  beatTimeline, resolveAnchor, placedSegments, placedDialogue, visibleAt, layoutAt, mixPlan, sourceTimeAt, coverageFindings, editFindings,
  modeAt, layersAt, itemSpans,
  audioOverlaps, mediaChoice,
  timingOf, timingChanges,
};
