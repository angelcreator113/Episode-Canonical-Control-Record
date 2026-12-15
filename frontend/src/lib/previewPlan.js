/**
 * The working preview's plan at edit time t (Timeline Editor redesign P2,
 * 2026-11-02; design R8.4, R8.11). Pure: from the edit's own layout
 * (layoutAt) and mix (mixPlan), and the media lists, it says which picture
 * each layer shows and where in its source, and which sounds play, from
 * where, how loud. The preview player only carries it out.
 *
 * What the working preview does not do, and says so:
 * - Gain above 0 dB plays at 0 dB (a browser element cannot amplify without
 *   reading the file's samples across origins); the render applies it.
 * - "Normalise" on a take is not applied; the render applies it.
 * - Music and SFX have no files until the library exists (R8.8): they are
 *   listed as unavailable, never replaced by another sound (spec G-2).
 * - WebKit cannot draw VP9 transparency: Prime is shown from her original
 *   video, with its background, and the preview says so. That is every browser
 *   on iPhone and iPad, not Safari alone (see noVp9Alpha).
 */
import { layoutAt, layersAt, DEFAULT_LAYOUT } from './editTimeline';

export const FPS = 30;

/** An edit time snapped to the nearest frame at 30 fps, in whole ms (R8.4.5). */
export const snapToFrame = (ms) => Math.round((Math.round((Number(ms) || 0) * FPS / 1000) * 1000) / FPS);

/** dB as a linear gain. */
export const dbToLinear = (db) => 10 ** ((Number(db) || 0) / 20);

// The one browser test in the frontend (there is deliberately no second
// detector). The question it answers is not "is this the Safari app" but "can
// this browser composite VP9 alpha", because that is what decides which file
// Lala is shown from.
//
// Every browser on iPhone and iPad is WebKit, whatever its name: Chrome
// (CriOS), Firefox (FxiOS) and Edge (EdgiOS) there are the same engine as
// Safari and have the same missing VP9 alpha (WebKit bug 275908). The earlier
// predicate excluded crios/fxios, so those browsers were handed the cut-out,
// rendered it opaque and said nothing at all -- the Safari failure, silently.
const APPLE_MOBILE = /\b(iphone|ipad|ipod|crios|fxios|edgios)\b/i;
// iPadOS Safari asks for desktop sites by default and then reports itself as
// Macintosh. A Mac with a touch screen does not exist, so touch points on a
// "Macintosh" mean an iPad (the long-standing way to tell them apart).
const touchMac = (ua, maxTouchPoints) => /macintosh/i.test(ua) && Number(maxTouchPoints) > 1;

// The file's single read of the browser object, so that adding these two
// predicates adds no further `navigator` reference for the root lint config
// (which has no browser environment) to object to.
const BROWSERLESS = Object.freeze({ userAgent: '', maxTouchPoints: 0 });
const nav = () => (typeof navigator === 'undefined' ? BROWSERLESS : navigator);

/** Whether this is an iPhone or iPad, where NO browser can show VP9 alpha. */
export const isAppleMobile = (
  ua = nav().userAgent,
  maxTouchPoints = nav().maxTouchPoints,
) => APPLE_MOBILE.test(ua) || touchMac(ua, maxTouchPoints);

/** Whether this browser cannot composite VP9 alpha (every WebKit browser). */
export const noVp9Alpha = (
  ua = nav().userAgent,
  maxTouchPoints = nav().maxTouchPoints,
) => {
  if (isAppleMobile(ua, maxTouchPoints)) return true;
  // Elsewhere only Safari itself is WebKit: Chrome, Chromium, Edge and
  // Firefox on macOS, Windows, Linux and Android all draw VP9 alpha.
  return /safari/i.test(ua) && !/chrome|chromium|android|edg\//i.test(ua);
};

/** The name this predicate has always had, kept so call sites and tests do not churn. */
export const isSafari = noVp9Alpha;

/**
 * Why transparency cannot be shown, in a person's words. Two sentences, not
 * one, because the advice differs: on a Mac another browser on the same
 * machine will do it, and on an iPhone or iPad none will, so telling an iPad
 * "use Chrome" would send Evoni to a browser that fails the same way.
 */
export const noAlphaNote = (who, appleMobile) => (appleMobile
  ? `No browser on iPhone or iPad can show transparent video yet: ${who} is shown with her background.`
  : `This browser can't show transparent video: ${who} is shown with her background. Use Chrome or Edge.`);

/**
 * What a player says when the cut-out EXISTS but this browser cannot draw it
 * transparently. It never claims the file is missing or unfinished, and never
 * presents the original as though background removal were on screen.
 */
export const savedButNotTransparent = (appleMobile) => (appleMobile
  ? 'The background-removed version is saved, but no browser on iPhone or iPad can show it transparently yet. This is the original.'
  : "The background-removed version is saved, but Safari can't show it transparently. Use Chrome or Edge to see it; this is the original.");

// Why a cut-out has no link to draw it with, which is not the same as not
// having a cut-out (issue #4034). A browser's row carries cutout_stored, the
// recorded fact that the file exists, and -- when a link for it could not be
// signed -- a cutout_unavailable marker. Then the original is shown and the
// note says the cut-out cannot be served, not that green removal is
// unfinished, which would be untrue and would send the operator to re-key a
// take that is already done. Only the markers this build knows are read: any
// other value, or none, keeps the message it always gave. Neither sentence
// claims the stored file was checked -- nothing in this path reads S3, exactly
// as for a dialogue take's audio below (Evoni, 2026-12-07).
const CUTOUT_UNSERVABLE = ['BUCKET_NOT_CONFIGURED', 'BUCKET_NOT_APPROVED', 'REFERENCE_NOT_RECOGNISED', 'REFERENCE_MISMATCH', 'LINK_NOT_SIGNED'];
const unservableCutout = (clip) => clip.key_status === 'done'
  && clip.cutout_stored === true
  && CUTOUT_UNSERVABLE.includes(clip.cutout_unavailable);
const cutoutNote = (clip, who) => (unservableCutout(clip)
  ? `${who}'s cutout can't be served right now: she is shown with her background.`
  : `${who}'s cutout isn't ready yet: she is shown with her background.`);

/**
 * Which file shows Prime: her cutout when the edit asks for it and this browser
 * can draw it.
 *
 * `cutout: true` means one thing only -- the file being played is a
 * transparent cut-out AND this browser composites it. A player may draw its
 * transparency check pattern when, and only when, that flag is true; drawing
 * it from the mere existence of url_cutout claims a transparency the viewer
 * is not getting.
 *
 * METHOD C INTEGRATION POINT (Phase 3, not this change): a third outcome
 * belongs here -- a WebKit browser with a packed-alpha rendition ready would
 * return that rendition with a flag of its own, and the shared compositor
 * would draw it. Nothing in this change requests, generates, signs or plays
 * such a rendition; this is the line it will be chosen on.
 */
export function primeVideo(clip, useCutout, safari, appleMobile = false) {
  if (!clip) return { url: null, cutout: false, note: null };
  if (useCutout && clip.url_cutout && !safari) return { url: clip.url_cutout, cutout: true, note: null };
  if (useCutout && clip.url_cutout && safari) {
    return { url: clip.url_raw || null, cutout: false, note: noAlphaNote('Prime', appleMobile) };
  }
  if (useCutout && !clip.url_cutout) return { url: clip.url_raw || null, cutout: false, note: cutoutNote(clip, 'Prime') };
  return { url: clip.url_raw || null, cutout: false, note: null };
}

/**
 * Which file shows Lala or a guest over the scene (D3): their cutout once its
 * green removal is done, else their original (with its background, and a note).
 */
export function performerVideo(clip, safari, appleMobile = false) {
  if (!clip) return { url: null, cutout: false, note: null };
  if (clip.url_cutout && clip.key_status === 'done' && !safari) return { url: clip.url_cutout, cutout: true, note: null };
  const who = clip.performer === 'guest' ? (clip.guest_name || 'The guest') : 'Lala';
  if (clip.url_cutout && safari) return { url: clip.url_raw || null, cutout: false, note: noAlphaNote(who, appleMobile) };
  return { url: clip.url_raw || null, cutout: false, note: cutoutNote(clip, who) };
}

/**
 * The picture at t: { beat, scene, performers, pip, captions, mode, prime_missing, scene_gap }.
 * scene: { clip_id, kind: 'image' | 'video', url, source_time_ms, held, name }.
 * pip:   { segment_id, url, cutout, note, source_time_ms, layout, name }.
 */
export function framePlan(edit, t, media, { safari = noVp9Alpha(), appleMobile = isAppleMobile() } = {}) {
  const at = layoutAt(edit, t);
  let scene = null;
  if (at.scene) {
    const clip = (edit.sceneClips || []).find((c) => c.id === at.scene.clip_id);
    if (clip) {
      if (clip.source_kind === 'raw_clip') {
        const c = media.clips.get(String(clip.source_id));
        scene = { clip_id: clip.id, kind: 'video', url: c?.url_raw || null, poster: c?.thumbnail_url || null, name: c ? (c.label || c.original_filename || 'Clip') : 'Missing raw clip' };
      } else {
        const a = media.angles.get(String(clip.source_id));
        const name = a ? [a.set_name, a.angle_label || a.angle_name].filter(Boolean).join(' · ') : 'Missing angle';
        scene = clip.source_kind === 'angle_video'
          ? { clip_id: clip.id, kind: 'video', url: a?.video_clip_url || null, poster: a?.still_image_url || a?.thumbnail_url || null, name }
          : { clip_id: clip.id, kind: 'image', url: a ? (a.still_image_url || a.thumbnail_url || null) : null, name };
      }
      scene.source_time_ms = at.scene.source_time_ms;
      scene.held = Boolean(at.scene.held);
    }
  }
  let pip = null;
  if (at.pip) {
    const c = media.clips.get(String(at.pip.raw_clip_id));
    const video = primeVideo(c, at.pip.cutout, safari, appleMobile);
    pip = {
      segment_id: at.pip.segment_id, ...video, poster: c?.thumbnail_url || null,
      source_time_ms: at.pip.source_time_ms, layout: at.pip.layout || DEFAULT_LAYOUT,
      name: c ? (c.label || c.original_filename || 'Prime take') : 'Missing Prime take',
    };
  }
  // C1b (D3, D4, D5): Lala and guests over the scene, Prime's opacity, captions on top, the visual mode.
  const layered = layersAt(edit, t);
  const performers = layered.layers.filter((l) => l.kind === 'performer').map((l) => {
    const c = media.clips.get(String(l.raw_clip_id));
    return {
      item_id: l.item_id, ...performerVideo(c, safari, appleMobile), poster: c?.thumbnail_url || null, source_time_ms: l.source_time_ms,
      layout: l.layout, opacity: l.opacity, layer: l.layer, name: c ? (c.label || c.original_filename || 'Performer take') : 'Missing take',
    };
  });
  const pipLayer = layered.layers.find((l) => l.kind === 'pip');
  if (pip && pipLayer) { pip.opacity = pipLayer.opacity; pip.layout = pipLayer.layout; }
  const captions = layered.layers.filter((l) => l.kind === 'caption').map((l) => ({ item_id: l.item_id, text: l.text, style_key: l.style_key, layout: l.layout, opacity: l.opacity }));
  // Still pictures (PR 1b), last, in the order layersAt already put them.
  // The picture itself comes from media.images, which the editor fills from
  // GET /edit/sources. That read resolves a picture by the server's one
  // rule (services/overlayImages), so the monitor shows a picture exactly
  // when the render will find one — this file still reads nothing of the
  // render's own code. `unresolved` means the edit names a picture this
  // episode may not draw; `unread` means the list could not be read at
  // all, which is not the same thing and must not be drawn as missing.
  const overlays = layered.layers.filter((l) => l.kind === 'overlay').map((l) => {
    const img = media.images?.get(String(l.asset_id)) || null;
    return {
      item_id: l.item_id, asset_id: l.asset_id, layout: l.layout, opacity: l.opacity,
      fit: l.fit === 'cover' ? 'cover' : 'contain', layer: l.layer,
      url: img?.url || null, name: img?.name || null,
      unresolved: !img && media.imagesRead !== false,
      unread: !img && media.imagesRead === false,
    };
  });
  return { t, beat: at.beat, scene, performers, pip, captions, overlays, mode: layered.mode, prime_missing: at.prime_missing, scene_gap: at.scene_gap };
}

/** The lane a mix event plays on (the track-header mute keys). */
const laneOf = (ev) => (ev.kind === 'commentary' ? 'prime_vo' : ev.kind);

/**
 * The volume of a mix event at t (0..1): its gain, shaped by its fades.
 * { volume, clipped } where clipped means the stored gain is above 0 dB.
 */
export function eventVolume(ev, t) {
  const gain = dbToLinear(ev.gain_db);
  let shape = 1;
  if (ev.fade_in_ms > 0) shape = Math.min(shape, (t - ev.timeline_start_ms) / ev.fade_in_ms);
  if (ev.fade_out_ms > 0) shape = Math.min(shape, (ev.timeline_end_ms - t) / ev.fade_out_ms);
  shape = Math.max(0, Math.min(1, shape));
  return { volume: Math.max(0, Math.min(1, gain * shape)), clipped: gain > 1.0001 };
}

// Why an approved take has no file to play. Two different facts: the server
// could not sign a link because this server has no media bucket configured
// (which it reports as audio_unavailable 'BUCKET_NOT_CONFIGURED'), or the file
// is genuinely not there. Neither sentence claims the stored object was
// checked -- nothing in this path reads S3 (Evoni, 2026-12-07).
const DIALOGUE_BUCKET_NOT_CONFIGURED = "Audio playback is unavailable: the server's media bucket is not configured.";
const DIALOGUE_MISSING = "The approved take's file is missing";

/** The file a mix event plays, or why it has none. */
function eventSource(ev, media) {
  if (ev.kind === 'commentary') {
    const c = media.clips.get(String(ev.raw_clip_id));
    return c?.url_raw ? { url: c.url_raw } : { url: null, missing: "Prime's take is missing" };
  }
  if (ev.kind === 'dialogue') {
    const take = media.takes.get(String(ev.approval_id));
    if (take?.audio_url) return { url: take.audio_url };
    // Only the one recognised marker is read. Any other value -- including one
    // this build does not know -- keeps the message it always gave.
    const unavailable = take?.audio_unavailable === 'BUCKET_NOT_CONFIGURED';
    return { url: null, missing: unavailable ? DIALOGUE_BUCKET_NOT_CONFIGURED : DIALOGUE_MISSING };
  }
  return { url: null, missing: 'No file yet: the music and SFX library is pending (R8.8)' };
}

/**
 * Every sound of the mix with its state at t: [{ key, lane, kind, label,
 * url, active, source_time_ms, volume, clipped, missing, muted }]. A sound is
 * active while t is inside it; muted when its lane is muted in the preview.
 */
export function mixAt(mix, t, media, { mutedLanes = {} } = {}) {
  const events = [...(mix?.commentary || []), ...(mix?.dialogue || []), ...(mix?.audio || [])];
  return events.map((ev) => {
    const lane = laneOf(ev);
    const src = eventSource(ev, media);
    const active = t >= ev.timeline_start_ms && t < ev.timeline_end_ms;
    const { volume, clipped } = eventVolume(ev, t);
    return {
      key: `${ev.kind}:${ev.segment_id || ev.item_id}`,
      lane, kind: ev.kind,
      label: ev.kind === 'dialogue' ? `Beat ${ev.beat} · line ${Number(ev.line_index) + 1}` : (ev.asset_ref || ev.slot || ev.kind),
      url: src.url, missing: src.missing || null,
      active, muted: Boolean(mutedLanes[lane]),
      source_time_ms: active ? ev.source_start_ms + (t - ev.timeline_start_ms) : null,
      volume: active ? volume : 0, clipped,
      normalise: Boolean(ev.normalise),
    };
  });
}
