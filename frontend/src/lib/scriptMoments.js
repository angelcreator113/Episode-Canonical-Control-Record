/**
 * What is on screen in a script beat (Evoni, 2026-10-09: "when I'm writing my
 * script I'm not able to inject things from lala's phone … I also need to
 * know when and which overlays will be showing on screen"; Task #2789).
 *
 * A script says what the screen does with a UI line, `[UI:VERB Target]`, the
 * grammar the script skeleton, the script parser (src/utils/scriptBeatParser)
 * and the ScriptEditor already use: `[UI:OPEN closet]`, `[UI:CLICK MailIcon]`,
 * `[UI:DISPLAY InviteLetterOverlay]`. The Script tab reads each one as a
 * moment and finds what it names among the episode's Lala's Phone screens
 * (GET /ui-overlays/:showId?episode_id=) and its overlays (GET
 * /episodes/:id/overlays), so the line shows that screen's picture.
 */

import { headerNumber, BEAT_SPLIT, HAS_BEAT_HEADER, normalizeBeatHeaders } from './beatLabelNumber';
import { speakerLine } from './scriptSpeaker';
import { isCutsceneBeat, CUTSCENE_UNTIL } from './scriptShowRules';

// `[ui:open closet]` is a moment too (Script tab re-audit, 2026-10-15: it was
// hidden on the tab, yet counted in the runtime and the export).
const UI_LINE = /^\s*\[UI:\s*([A-Za-z_]+)\s*(.*?)\s*\]\s*$/i;

/** The UI line's verb and target, or null for any other line. */
export function parseMoment(line) {
  const m = String(line || '').match(UI_LINE);
  if (!m) return null;
  return { verb: m[1].toUpperCase(), target: m[2] };
}

/** A key compared the way the server compares overlay names (timelinePlacementService.normalizeOverlayKey). */
export const normKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// The verbs the pickers write, and how every verb reads on the card.
export const PHONE_VERBS = [
  { verb: 'OPEN', label: 'Opens' },
  { verb: 'CLICK', label: 'Taps' },
  { verb: 'SCROLL', label: 'Scrolls' },
  { verb: 'CLOSE', label: 'Closes' },
];
// The phone itself, not one of its screens (Evoni, 2026-10-09: "I have no
// way of the script knowing when the actual phone will be on screen";
// Task #2797): [UI:SHOW phone] brings it up, [UI:HIDE phone] takes it away.
export const PHONE_KEY = 'phone';
const PHONE_NAMES = new Set(['phone', 'thephone', 'lalasphone', 'lalaphone', 'phonedevice']);
export const PHONE_NAME = "Lala's phone";
export const DEVICE_VERBS = [{ verb: 'SHOW', label: 'Comes on screen' }, { verb: 'HIDE', label: 'Goes away' }];
const DEVICE_ON = new Set(['SHOW', 'DISPLAY', 'OPEN']);
/** How a moment of the phone itself reads: "Comes on screen", "Goes away". */
export const deviceLabel = (verb) => (DEVICE_ON.has(String(verb || '').toUpperCase()) ? 'Comes on screen' : 'Goes away');

// An overlay stays on screen from Shows until Hides (Task #2793).
export const OVERLAY_VERBS = [{ verb: 'DISPLAY', label: 'Shows' }, { verb: 'HIDE', label: 'Hides' }];
const VERB_LABELS = {
  OPEN: 'Opens', CLICK: 'Taps', TAP: 'Taps', SCROLL: 'Scrolls', DISPLAY: 'Shows', SHOW: 'Shows',
  CLOSE: 'Closes', HIDE: 'Hides', REMOVE: 'Hides', TYPE: 'Types', CHECK: 'Checks', CHECK_ITEM: 'Checks', NOTIFY: 'Notifies', SWIPE: 'Swipes',
  NOTIFICATION: 'Notification:', SELECT: 'Selects', HOVER: 'Hovers on', PULSE: 'Pulses', VOICE_ACTIVATE: 'Voice-activates',
};
/**
 * Whether the verb is one the show writes (Script tab audit 6, 2026-10-24):
 * `[UI: Lala opens closet]` reads as verb LALA, which is not a verb, so the
 * export prints that tag's words as written instead of "Lala lala the …".
 */
export const isKnownVerb = (verb) => {
  const v = String(verb || '').toUpperCase();
  return Object.prototype.hasOwnProperty.call(VERB_LABELS, v) || Object.prototype.hasOwnProperty.call(MESSAGE_VERBS, v) || v === 'VOICEACTIVATE';
};
export const verbLabel = (verb) => VERB_LABELS[String(verb || '').toUpperCase()]
  || String(verb || '').toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

// The generators' targets carry generic words ("InviteLetterOverlay",
// "MailPanel", "LoginWindow"); without them the name is what to look for.
const GENERIC = new Set(['overlay', 'letter', 'panel', 'window', 'screen', 'icon', 'items', 'item', 'category', 'app']);
function targetStem(target) {
  const words = String(target || '').replace(/\s+x\d+$/i, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).filter(Boolean);
  const kept = words.filter((w) => !GENERIC.has(w.toLowerCase()));
  return normKey((kept.length ? kept : words).join(''));
}
const sharedStart = (a, b) => { let n = 0; while (n < a.length && a[n] === b[n]) n += 1; return n; };

/**
 * What a moment shows: { kind: 'phone' | 'overlay', name, url } for the phone
 * screen or overlay its target names, else null. A target matches by key or
 * name ignoring case and punctuation; failing that, by its name without the
 * generic words, contained in a key or sharing its first five letters
 * ("InviteLetterOverlay" finds the Invitation), the closest match first.
 */
export function resolveMoment(moment, on = {}, { at = null } = {}) {
  const { screens = [], overlays = [], icons: allIcons = [] } = on;
  // Two icons with one name (a Back on each screen): the one on the screen
  // showing, `at`, first (Script page audit, 2026-10-19).
  const icons = at ? [...allIcons.filter((i) => i?.on === at), ...allIcons.filter((i) => i?.on !== at)] : allIcons;
  if (!moment) return null;
  // A notification, a DM or a post (Task #2885) names no screen: it is what
  // the phone shows, with who and the words from the line itself.
  const message = messageOf(moment);
  if (message) return message;
  // "ClosetItems x5" names ClosetItems.
  const target = normKey(String(moment.target || '').replace(/\s+x\d+$/i, ''));
  if (!target) return null;
  if (PHONE_NAMES.has(target)) return { kind: 'device', name: PHONE_NAME, url: on.phoneFrame || null };
  const stem = targetStem(moment.target);
  // A tap is on an icon first (Task #2801); any other verb finds a screen or
  // an overlay first, and an icon after them.
  // `key` and `assetId` travel with each option (E3): the readiness board
  // needs the thing's own stable key, and the asset id the edit would name.
  const iconOptions = icons.map((i) => ({ kind: 'icon', keys: [i.key, i.name], name: i.name, url: i.url, icon: i, key: i.key, assetId: i.asset_id || null }));
  const others = [
    ...screens.map((s) => ({ kind: 'phone', keys: [s.id, s.name], name: s.name || s.id, url: s.url || null, key: s.id, assetId: s.asset_id || null })),
    ...overlays.map((o) => ({ kind: 'overlay', keys: [o.key, o.label], name: o.label || o.key, url: o.image_url || null, key: o.key, assetId: o.asset_id || null })),
  ];
  const options = (TAP_VERBS.has(moment.verb) ? [...iconOptions, ...others] : [...others, ...iconOptions])
    .map((o) => ({ ...o, keys: o.keys.map(normKey).filter(Boolean) }));
  // E3 (Evoni, 2026-11-29): how it matched, reported alongside what it found.
  // `match` is 'exact' when the cue names the thing's own stable key or its
  // name outright, 'fuzzy' when it was reached by the stem rules below.
  // `ambiguous` is true when more than one thing matched equally well: the
  // old code took the first and said nothing, so a tie was invisible. The
  // fields are additive -- every earlier caller reads the same kind, name
  // and url it always did.
  const found = (o, match, candidates = []) => ({
    ...(o.kind === 'icon'
      ? { kind: 'icon', name: o.name, url: o.url, opens: o.icon.opensName, on: o.icon.onName }
      : { kind: o.kind, name: o.name, url: o.url }),
    key: o.key ?? null,
    asset_id: o.assetId ?? null,
    match,
    ...(candidates.length > 1 ? { ambiguous: true, candidates: candidates.map((c) => c.name) } : {}),
  });
  const exacts = options.filter((o) => o.keys.includes(target));
  if (exacts.length) return found(exacts[0], 'exact', exacts);
  const score = (k) => {
    if (k.length < 4 || stem.length < 4) return 0;
    if (k === stem) return 1000;
    if (stem.includes(k) || k.includes(stem)) return 500 + Math.min(k.length, stem.length);
    const shared = sharedStart(k, stem);
    return shared >= 5 ? shared : 0;
  };
  const scored = options
    .flatMap((o) => o.keys.map((k) => ({ o, s: score(k) })))
    .filter((c) => c.s > 0)
    .sort((a, b) => b.s - a.s);
  if (!scored.length) return null;
  // The options that share the best score, each counted once.
  const best = scored[0].s;
  const tied = [];
  for (const c of scored) { if (c.s === best && !tied.includes(c.o)) tied.push(c.o); }
  return found(scored[0].o, 'fuzzy', tied);
}

const TAP_VERBS = new Set(['CLICK', 'TAP', 'SELECT']);

/**
 * Notification, DM and Post moments (Task #2885), written
 * `[UI:NOTIFY Sender: words]`, `[UI:DM Partner: words]`, `[UI:POST words]`
 * (src/utils/scriptBeatParser reads the same). Returns { kind, name, who,
 * text, url: null } or null for any other verb.
 */
// `[UI:NOTIFICATION …]`, as the script skeleton writes it, is a notification
// (Script page audit 3, 2026-10-19: it opened the Mail screen in the phone check).
export const MESSAGE_VERBS = { NOTIFY: 'notify', DM: 'dm', POST: 'post', NOTIFICATION: 'notify' };
export function messageOf(moment) {
  const kind = MESSAGE_VERBS[String(moment?.verb || '').toUpperCase()];
  if (!kind) return null;
  const target = String(moment.target || '').trim();
  // `[UI:DM : words]` has no sender, so a colon in the words stays in them.
  const at = kind === 'post' ? -1 : target.indexOf(':');
  const who = at > 0 ? target.slice(0, at).trim() : null;
  const text = (at >= 0 ? target.slice(at + 1) : target).trim();
  const name = kind === 'post' ? 'Lala posts' : kind === 'dm' ? `DM${who ? ` with ${who}` : ''}` : `Notification${who ? ` from ${who}` : ''}`;
  return { kind, name, who, text, url: null };
}
/** The line a chip writes: `[UI:NOTIFY who: words]`, `[UI:DM who: words]`, `[UI:POST words]`. */
export function messageLine(kind, who, text) {
  const verb = Object.keys(MESSAGE_VERBS).find((v) => MESSAGE_VERBS[v] === kind);
  const words = String(text || '').replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim();
  const sender = String(who || '').replace(/[[\]:]/g, '').trim();
  if (!verb || !words) return null;
  if (kind === 'post') return `[UI:${verb} ${words}]`;
  // No sender: the words follow a bare colon, so "Meet at 5:30" stays whole
  // (Script tab audit, 2026-10-15).
  return sender ? `[UI:${verb} ${sender}: ${words}]` : `[UI:${verb} : ${words}]`;
}

/**
 * The icons on Lala's phone (Evoni, 2026-10-09: "instead of lala's phone
 * screens showing I think we need to show the icons because we have the icons
 * that then link to the screen … some of them are one steps and some of them
 * are two steps"; Task #2801). Each screen's tap zones (screen_links, the
 * Phone Hub's icons) open another screen: the zone's navigate action, else
 * its target, as the phone runs it (src/services/phoneRuntime actionsForZone).
 * Walking from the home screen (is_home) one tap at a time gives every icon
 * the taps that reach it: an icon on the home screen, or pinned there to
 * every screen (persistent), is one tap; an icon inside Mail is Mail's tap,
 * then its own.
 *
 * Returns [{ key, name, url, on, onName, opens, opensName, path }] in the
 * order a tap reaches them; path is the icons' keys from home, this one last.
 * `iconArt` is the icon library (the list route's phone_icon overlays), for
 * each zone's current picture.
 */
export function phoneIcons(screens = [], iconArt = []) {
  const byId = new Map(screens.map((s) => [s.id, s]));
  const nameOf = (id) => byId.get(id)?.name || id || null;
  const linksOf = (s) => (s?.screen_links || s?.metadata?.screen_links || []).filter((z) => z && typeof z === 'object');
  const opensOf = (z) => {
    const nav = Array.isArray(z.actions) ? z.actions.find((a) => a?.type === 'navigate' && a.target) : null;
    return nav ? nav.target : (z.target || null);
  };
  const artOf = (z) => {
    const art = z.icon_overlay_id ? iconArt.find((i) => i.id === z.icon_overlay_id) : null;
    return art?.url || z.icon_url || (Array.isArray(z.icon_urls) ? z.icon_urls[0] : null) || null;
  };
  const home = screens.find((s) => s.is_home) || null;
  const icons = [];
  const seenKey = new Set();
  const add = (z, screen, pathBefore) => {
    const name = String(z.label || iconArt.find((i) => i.id === z.icon_overlay_id)?.name || nameOf(opensOf(z)) || '').trim();
    if (!name) return null;
    let key = z.icon_overlay_id || normKey(name) || z.id;
    if (seenKey.has(key)) key = `${key}_${normKey(screen?.name || screen?.id || '')}`;
    if (seenKey.has(key)) return null;
    seenKey.add(key);
    const icon = {
      key, name, url: artOf(z), on: screen ? screen.id : null, onName: screen ? (z.persistent && screen === home ? 'Every screen' : nameOf(screen.id)) : null,
      opens: opensOf(z), opensName: nameOf(opensOf(z)), path: [...pathBefore, key],
    };
    icons.push(icon);
    return icon;
  };
  // Breadth first from home: the fewest taps to each screen.
  const pathTo = new Map();
  const queue = [];
  if (home) { pathTo.set(home.id, []); queue.push(home.id); }
  while (queue.length) {
    const id = queue.shift();
    const screen = byId.get(id);
    for (const z of linksOf(screen)) {
      const icon = add(z, screen, pathTo.get(id));
      const next = icon?.opens;
      if (next && byId.has(next) && !pathTo.has(next)) { pathTo.set(next, icon.path); queue.push(next); }
    }
  }
  // Icons on screens no tap from home reaches: their own tap only.
  for (const screen of screens) {
    if (pathTo.has(screen.id)) continue;
    for (const z of linksOf(screen)) add(z, screen, []);
  }
  return icons;
}

const OFF_VERBS = new Set(['HIDE', 'REMOVE', 'CLOSE']);

/**
 * What is on screen through a beat (Evoni, 2026-10-09: "some beats use
 * multiple overlays and Lala's phone between lines within a beat. And certain
 * overlays help build the full scene"; Task #2793). Walking the beat's lines
 * in order: a moment that shows something puts it on screen, Hides / Closes
 * takes it off, and Lala's phone is one screen at a time. Returns, per line
 * index, the names on screen with that line's moment (itself excluded), and
 * every screen or overlay the beat uses, in order of first appearance.
 *
 * The phone itself (Task #2797) carries from beat to beat: phoneUp says
 * whether it is on screen as the beat starts, phoneUpAtEnd whether it still
 * is when the beat ends. Taking it away takes its screens with it, and a
 * phone screen opened while it is not on screen is listed in phoneDownAt.
 */
// The show's own rule (Evoni, 2026-10-16): Lala's phone is on screen from
// the moment the Start button is clicked in the Opening Ritual (beat 1) until
// she travels to the event (beat 10, Event Travel); a script does not write
// [UI:SHOW phone] for it. Clicking or showing the Start button brings it up.
export const PHONE_UP_FROM_BEAT = 2;
export const PHONE_UP_UNTIL_BEAT = 10;
const isStartButton = (moment) => /^start(button)?$/.test(normKey(moment?.target)) && ['CLICK', 'TAP', 'SELECT', 'DISPLAY', 'SHOW'].includes(moment?.verb);

/**
 * Whether the phone is on screen as a beat starts: always from beat 2 through
 * beat 10 (the show's rule above); never in the cutscene, beats 11-13 (Evoni,
 * 2026-10-19: an AI video, the characters speaking; no phone); up again in
 * beat 14, back to gameplay, after the cutscene; otherwise as the beat before
 * left it (`carried`).
 */
export function phoneUpAtBeat(beatNumber, carried = false, prevNumber = null) {
  const n = Number(beatNumber);
  if (n >= PHONE_UP_FROM_BEAT && n <= PHONE_UP_UNTIL_BEAT) return true;
  if (isCutsceneBeat(n)) return false;
  if (n > CUTSCENE_UNTIL && (prevNumber === null || Number(prevNumber) <= CUTSCENE_UNTIL)) return true;
  return carried;
}

// In the cutscene (`cutscene`: beats 11-13) a phone screen, an icon tap or
// the phone coming up is listed in phoneDownAt and puts nothing on screen:
// there is no phone in the video. Overlays on the video (the stats panel)
// still show.
const CUTSCENE_PHONE_VERBS = new Set(['OPEN', 'CLICK', 'TAP', 'SCROLL', 'SWIPE', 'TYPE', 'SELECT']);
export function beatOnScreen(lines = [], on = {}, { phoneUp = false, cutscene = false } = {}) {
  if (cutscene) phoneUp = false;
  const showing = new Map(); // name -> kind, in the order they came on
  if (phoneUp) showing.set(PHONE_NAME, 'device');
  let up = phoneUp;
  const withByLine = {};
  const phoneDownAt = [];
  const used = new Map();
  lines.forEach((line, i) => {
    const moment = parseMoment(line);
    if (!moment) return;
    const shown = resolveMoment(moment, on);
    const name = shown ? shown.name : moment.target;
    if (shown && !used.has(name)) used.set(name, shown);
    // A notification, DM or post, and a screen not made yet opened, tapped
    // or scrolled, are the phone too (Script page re-audit, 2026-10-19).
    if (cutscene && (shown?.kind === 'icon' || shown?.kind === 'phone' || (shown?.kind === 'device' && DEVICE_ON.has(moment.verb)) || isStartButton(moment)
      || Object.values(MESSAGE_VERBS).includes(shown?.kind) || MESSAGE_VERBS[moment.verb] || (!shown && CUTSCENE_PHONE_VERBS.has(moment.verb)))) {
      phoneDownAt.push(i);
      withByLine[i] = [...showing.keys()];
      return;
    }
    // The Start button brings the phone up (the show's rule above).
    if (isStartButton(moment) && !up) { up = true; showing.set(PHONE_NAME, 'device'); }
    if (shown?.kind === 'icon') {
      // Tapping an icon (Task #2801) opens its screen on the phone.
      if (!up) phoneDownAt.push(i);
      if (shown.opens) {
        for (const [n, k] of showing) if (k === 'phone') showing.delete(n);
        showing.set(shown.opens, 'phone');
      }
      withByLine[i] = [...showing.keys()].filter((n) => n !== shown.opens);
      return;
    }
    if (shown?.kind === 'device') {
      up = DEVICE_ON.has(moment.verb);
      if (up) showing.set(name, 'device');
      else for (const [n, k] of showing) if (k === 'device' || k === 'phone') showing.delete(n);
    } else if (OFF_VERBS.has(moment.verb)) {
      showing.delete(name);
    } else {
      if (shown?.kind === 'phone') {
        if (!up) phoneDownAt.push(i);
        for (const [n, k] of showing) if (k === 'phone') showing.delete(n);
      }
      showing.set(name, shown?.kind || 'unknown');
    }
    withByLine[i] = [...showing.keys()].filter((n) => n !== name);
  });
  return {
    withByLine,
    phoneDownAt,
    phoneUpAtEnd: up,
    used: [...used.entries()].map(([name, s]) => ({ name, kind: s.kind, url: s.url })),
  };
}

/** The UI line a picker writes: the verb and the screen's or overlay's key. */
export function momentLine(verb, target) {
  return `[UI:${String(verb || 'OPEN').toUpperCase()} ${String(target || '').trim()}]`;
}

/**
 * What each canonical beat puts on screen (src/constants/canonicalBeats.js:
 * screen_action and surface; tests/unit/constants/frontend-script-moments
 * keeps the two in step). Shown on the beat as a hint, never written.
 */
export const EXPECTED_ON_SCREEN = {
  1: { action: 'HEADPHONES_ON', what: 'Headphones on', where: 'Host Environment' },
  2: { action: 'LOGIN', what: 'The login', where: 'Full Screen' },
  3: { action: 'WELCOME', what: 'The welcome', where: null },
  4: { action: 'MAIL_NOTIFICATION', what: 'A mail notification', where: "Lala's Phone" },
  5: { action: 'OPEN_LETTER_INVITE_OVERLAY', what: 'The invitation letter, opened', where: "Lala's Phone → Full Screen" },
  6: { action: 'LALA_VOICE_COMMAND', what: "Lala's voice command", where: "Lala's Environment" },
  7: { action: 'SIDE_QUEST', what: 'A side quest', where: "Lala's Phone" },
  8: { action: 'CLOSET_OPEN', what: 'The closet', where: "Lala's Phone" },
  9: { action: 'TODO_LIST', what: 'The to-do list', where: "Lala's Phone" },
  10: { action: 'LOCATION_ICON', what: 'The location', where: "Lala's Phone" },
  11: { action: 'ARRIVAL', what: 'Arriving', where: "Lala's Environment" },
  12: { action: 'FASHION_CHALLENGE', what: 'The fashion challenge', where: "Lala's Environment" },
  13: { action: 'STATS_UPDATE', what: 'The stats update', where: 'Full Screen' },
  // Back to gameplay after the cutscene (Script page re-audit, 2026-10-19).
  // Neutral (Script tab audit 6, 2026-10-24): the phone is optional here,
  // and the invitation may be withheld, or come in person. The action key
  // stays the canonical beat's.
  14: { action: 'FADE_OUT', what: 'Back to gameplay: how the episode ends', where: 'Full Screen' },
};

/**
 * The script's closet beat (Task #2880): the beat whose lines open the closet
 * (`[UI:OPEN Closet…]`, as the script skeleton writes it), else the beat whose
 * canonical number is the one that opens it (CLOSET_OPEN). Numbered as the
 * Script tab numbers beats (a `## BEAT: 8 · …` header or a beat's name, else
 * its place). Null
 * when the script has no beats, or no beat that opens the closet: then no
 * beat is named anywhere ("Beat 8 needs it" was written into the pages).
 */
// The closet is the screen named Closet (Lala's Closet, Closet Screen), not
// any screen whose name starts with it (Script page audit 3, 2026-10-19:
// "Closet Sale Alert" in beat 7 was the closet).
// The same reading as lib/scriptRuleChecks isClosetScreen.
const CLOSET_PARTS = new Set(['screen', 'app', 'page', 'ui', 'tab', 'view', 'grid', 'panel', 'window', 'overlay', 'icon', 'category', 'categories', 'item', 'items', 'outfit', 'outfits', 'look', 'looks', 'rack', 'wardrobe']);
export const isClosetScreen = (target) => {
  const w = String(target || '').replace(/\s+x\d+$/i, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  while (w.length && ['lala', 'lalas', 's', 'the'].includes(w[0])) w.shift();
  return w[0] === 'closet' && w.slice(1).every((x) => CLOSET_PARTS.has(x));
};
const CLOSET_CANON = Number(Object.keys(EXPECTED_ON_SCREEN).find((n) => EXPECTED_ON_SCREEN[n].action === 'CLOSET_OPEN'));
export function closetBeat(scriptText) {
  const script = normalizeBeatHeaders(scriptText || '');
  if (!HAS_BEAT_HEADER.test(script)) return null;
  const sections = script.split(BEAT_SPLIT).filter((s) => /^\s*##\s*BEAT:/i.test(s));
  const beats = sections.map((section, i) => {
    const [header, ...lines] = section.split('\n');
    const label = (header.match(/##\s*BEAT:\s*(.+)/i)?.[1] || '').trim();
    return { number: headerNumber(label) || i + 1, lines };
  });
  const opens = beats.find((b) => b.lines.some((l) => {
    const m = parseMoment(l);
    return m && m.verb === 'OPEN' && isClosetScreen(m.target);
  }));
  if (opens) return opens.number;
  return beats.some((b) => b.number === CLOSET_CANON) ? CLOSET_CANON : null;
}

/**
 * Whether a beat has a phone moment of its own (Task #2881: the Script tab's
 * beat list marks it): a line that brings up Lala's phone, opens one of its
 * screens or taps one of its icons. A phone carried in from an earlier beat
 * is not this beat's moment.
 */
const PHONE_KINDS = new Set(['phone', 'device', 'icon', 'notify', 'dm', 'post']);
export function hasPhoneMoment(lines = [], on = {}) {
  return beatOnScreen(lines, on).used.some((u) => PHONE_KINDS.has(u.kind));
}

/**
 * Who speaks in a beat, in the order they first speak ("Me" is Prime,
 * "LALA" is Lala), by the tab's own speaker rule (lib/scriptSpeaker.js;
 * re-audit 2, 2026-10-15: `Note:` and `Location:` were people here, and
 * `Lala (V.O.)` and `Mary Jane` were missed).
 */
export function beatSpeakers(lines = []) {
  const seen = [];
  for (const line of lines) {
    const sp = speakerLine(line);
    if (!sp?.words || seen.includes(sp.speaker)) continue;
    seen.push(sp.speaker);
  }
  return seen;
}

/**
 * The open beat's phone check (Task #2884): whether each tap is a real path
 * on Lala's phone, and what the beat names that is not made yet.
 *
 * Walking the beat's lines, the phone shows one screen at a time: it starts
 * on the home screen (or where an earlier beat left it, `startAt`), a tap
 * goes to the screen its icon opens, and opening a screen by name shows it.
 * A tap is a real path when its icon sits on the screen showing, or on
 * every screen; else it names where the icon actually is. A tap on
 * something that is not an icon on the phone, and any moment whose target
 * matches no screen or overlay (or one with no picture yet), is listed as
 * not made yet. Returns { moments, taps: [{ i, name, ok, why, on, onName }], missing: [{ i, name }], endAt },
 * endAt being the screen the beat leaves the phone on (the next beat's startAt).
 *
 * Closing the screen that shows goes back to the one before it, the phone's
 * own Back, or home when there is none; the phone going away and coming
 * back starts at home (script phone paths, 2026-10-16: a [UI:CLOSE Bank
 * Page] left the check on Bank Page, so the next tap was flagged).
 */
export function phoneCheck(lines = [], on = {}, { startAt = null } = {}) {
  const screens = on.screens || [];
  const byId = new Map(screens.map((s) => [s.id, s]));
  const home = screens.find((s) => s.is_home) || null;
  const nameOf = (id) => byId.get(id)?.name || id || 'the phone';
  let at = startAt || home?.id || null;
  const trail = [];
  const go = (id) => { if (at && at !== id) trail.push(at); at = id; };
  const taps = [];
  const missing = [];
  let moments = 0;
  lines.forEach((line, i) => {
    const moment = parseMoment(line);
    if (!moment) return;
    moments += 1;
    const shown = resolveMoment(moment, on, { at });
    const target = String(moment.target || '').replace(/\s+x\d+$/i, '').trim();
    if (TAP_VERBS.has(moment.verb)) {
      if (shown?.kind !== 'icon') { missing.push({ i, name: target }); return; }
      // Of the icons with this name, the one on the screen showing, else one
      // on every screen, else the first (Script page audit, 2026-10-19: the
      // first was taken, so a Back on the screen showing was flagged).
      const named = (on.icons || []).filter((ic) => ic.name === shown.name);
      const icon = named.find((ic) => at && ic.on === at) || named.find((ic) => ic.onName === 'Every screen') || named[0] || null;
      const everywhere = icon?.onName === 'Every screen';
      const ok = !icon || everywhere || !at || icon.on === at;
      taps.push({ i, name: shown.name, ok, why: ok ? null : `${shown.name} is on ${icon.onName || nameOf(icon.on)}, but the phone shows ${nameOf(at)}`, on: icon?.on || null, onName: icon?.onName || null });
      if (icon?.opens) go(icon.opens);
      return;
    }
    if (!shown) { if (!OFF_VERBS.has(moment.verb)) missing.push({ i, name: target }); return; }
    if (shown.kind === 'device') { if (!DEVICE_ON.has(moment.verb)) { at = home?.id || null; trail.length = 0; } return; }
    if (shown.kind === 'phone') {
      const screen = screens.find((s) => (s.name || s.id) === shown.name);
      if (!screen) return;
      if (!OFF_VERBS.has(moment.verb)) go(screen.id);
      else if (screen.id === at) at = trail.pop() || home?.id || null;
      return;
    }
    if (shown.kind === 'overlay' && !shown.url && !OFF_VERBS.has(moment.verb)) missing.push({ i, name: shown.name });
  });
  return { moments, taps, missing, endAt: at };
}

/**
 * The screen the phone shows as each beat starts (its index): where the beat
 * before left it, or home (null) when the phone is down as the beat starts
 * (phoneUpAtBeat): from beat 11 it is put away, so a script bringing it back
 * starts at home, not on the screen beat 10 left (Script page audit,
 * 2026-10-19). The Script tab and the Ready to film list read it the same.
 */
export function phoneStartScreens(beats = [], on = {}) {
  const starts = [];
  let at = null;
  let up = false;
  (beats || []).forEach((b, i) => {
    const prev = i > 0 ? beats[i - 1]?.number ?? null : null;
    const upAtStart = phoneUpAtBeat(b?.number, up, prev);
    // Back from the cutscene, the phone starts at home.
    if (!upAtStart || isCutsceneBeat(prev)) at = null;
    starts[i] = at;
    const cutscene = isCutsceneBeat(b?.number);
    at = cutscene ? null : phoneCheck(b?.lines || [], on, { startAt: at }).endAt;
    up = beatOnScreen(b?.lines || [], on, { phoneUp: upAtStart, cutscene }).phoneUpAtEnd;
  });
  return starts;
}

// ── What Lala has put on, line by line (Task #3180) ──
// Evoni, 2026-10-14 (Lala's Phone phase 3, ruling 1): the beat source for the
// Shopping list's crossing off is a script cue, `[WEAR: <wardrobe id>]`,
// naming the piece by id. Older scripts' `[UI:SELECT Item <name>]` lines are
// read by name, and a name that matches no piece or several pieces of the
// look is flagged, never guessed. The server's parser reads the same cue
// (src/utils/scriptBeatParser.js, beat.tags.wear).

const WEAR_LINE = /^\s*\[WEAR:\s*([^\]\s]+)\s*\]\s*$/i;

/** The piece id a `[WEAR: id]` line names, or null for any other line. */
export function wearOf(line) {
  const m = String(line || '').match(WEAR_LINE);
  return m ? m[1] : null;
}

/** The line a picker writes for a piece. */
export const wearLine = (pieceId) => `[WEAR: ${String(pieceId || '').trim()}]`;

const nameKey = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Every wear cue in the script, in order: { beatIndex, lineIndex, via
 * ('wear' | 'select'), text, piece (the look's piece, or null), flag }.
 * flag is null when the cue names exactly one piece of the look, else
 * 'not_in_look' (a [WEAR] id the look doesn't hold), 'no_match' (a legacy
 * name no piece has) or 'several' (a legacy name several pieces share).
 * `beats` are the Script tab's beats ({ lines }); `look` the locked outfit
 * ({ id, name }).
 */
export function wearCues(beats = [], look = []) {
  const pieces = Array.isArray(look) ? look.filter(Boolean) : [];
  const byId = new Map(pieces.map((p) => [String(p.id), p]));
  const cues = [];
  (beats || []).forEach((beat, beatIndex) => {
    (beat?.lines || []).forEach((line, lineIndex) => {
      const id = wearOf(line);
      if (id) {
        const piece = byId.get(String(id)) || null;
        cues.push({ beatIndex, lineIndex, via: 'wear', text: id, piece, flag: piece ? null : 'not_in_look' });
        return;
      }
      const moment = parseMoment(line);
      if (!moment || moment.verb !== 'SELECT') return;
      const name = moment.target.replace(/^item\s+/i, '').trim();
      if (!name) return;
      const matches = pieces.filter((p) => nameKey(p.name) === nameKey(name));
      cues.push({
        beatIndex, lineIndex, via: 'select', text: name,
        piece: matches.length === 1 ? matches[0] : null,
        flag: matches.length === 1 ? null : (matches.length ? 'several' : 'no_match'),
      });
    });
  });
  return cues;
}

/** The look's pieces Lala has put on at or before a line (each once, in the order she put them on). */
export function wornAt(beats = [], beatIndex = 0, lineIndex = Infinity, look = []) {
  const seen = new Map();
  for (const c of wearCues(beats, look)) {
    if (c.beatIndex > beatIndex || (c.beatIndex === beatIndex && c.lineIndex > lineIndex)) break;
    if (c.piece && !seen.has(String(c.piece.id))) seen.set(String(c.piece.id), c.piece);
  }
  return [...seen.values()];
}

const FLAG_TEXT = {
  not_in_look: (c) => `[WEAR: ${c.text}] is not a piece of the locked look`,
  no_match: (c) => `"${c.text}" matches no piece of the look`,
  several: (c) => `"${c.text}" matches several pieces of the look; use [WEAR: id]`,
};

/**
 * The look's pieces no cue puts on (Task #3188; Evoni, 2026-10-14, ruling
 * 2): crossed off at the last getting-ready beat and flagged "in the look,
 * never equipped on screen". The server reads them the same way
 * (src/utils/scriptWear.js).
 */
export function uncuedPieces(beats = [], look = []) {
  const cued = new Set(wearCues(beats, look).filter((c) => c.piece).map((c) => String(c.piece.id)));
  return (Array.isArray(look) ? look : []).filter((p) => p && !cued.has(String(p.id)));
}

/**
 * The index of the last getting-ready beat: the closet beat (its number, as
 * closetBeat gives it), or the last beat with a wear cue if later; -1 with
 * neither, when uncued pieces count from the start.
 */
export function lastGettingReadyIndex(beats = [], look = [], closetNumber = null) {
  const closet = closetNumber == null ? -1 : beats.findIndex((b) => b.number === closetNumber);
  const lastCue = wearCues(beats, look).filter((c) => c.piece).reduce((max, c) => Math.max(max, c.beatIndex), -1);
  return Math.max(closet, lastCue);
}

/** The wear cues that name no single piece, with a line to show each: { beatIndex, lineIndex, flag, text }. */
export function wearFlags(beats = [], look = []) {
  return wearCues(beats, look)
    .filter((c) => c.flag)
    .map((c) => ({ beatIndex: c.beatIndex, lineIndex: c.lineIndex, flag: c.flag, text: FLAG_TEXT[c.flag](c) }));
}

// ── The deal checklist and the to-do mode, beat by beat (Task #3191) ──
// Evoni, 2026-10-14 (Lala's Phone phase 3, rulings 3 and 6):
// `[DELIVER: <deliverable id>]` ticks that deal item from its line. A tick
// never changes the deliverable's status; approval stays manual in Money.
// `[TODO_MODE: shopping|deal|career]` sets the list Lala's phone shows in
// its beat; otherwise the Shopping list through the closet beat and beat 9
// after it (Script page audit, 2026-10-19), the deal
// checklist at a deal whose terms are locked, else the Career list. The
// server reads them the same way (src/utils/scriptTodo.js).

const DELIVER_LINE = /^\s*\[DELIVER:\s*([^\]\s]+)\s*\]\s*$/i;
const TODO_MODE_LINE = /^\s*\[TODO_MODE:\s*([^\]\s]*)\s*\]\s*$/i;
export const TODO_MODES = ['shopping', 'deal', 'career'];
export const TODO_MODE_LABELS = { shopping: 'Shopping list', deal: 'Deal checklist', career: 'Career list' };

/** The deliverable id a `[DELIVER: id]` line names, or null for any other line. */
export function deliverOf(line) {
  const m = String(line || '').match(DELIVER_LINE);
  return m ? m[1] : null;
}

/** The line a picker writes for a deliverable. */
export const deliverLine = (deliverableId) => `[DELIVER: ${String(deliverableId || '').trim()}]`;

/** The mode a `[TODO_MODE: …]` line names (lowercase, valid or not), or null for any other line. */
export function todoModeOf(line) {
  const m = String(line || '').match(TODO_MODE_LINE);
  return m ? m[1].toLowerCase() : null;
}

/** Every [DELIVER] cue in order: { beatIndex, lineIndex, id, deliverable (the event's, or null) }. */
export function deliverCues(beats = [], deliverables = []) {
  const byId = new Map((Array.isArray(deliverables) ? deliverables : []).filter(Boolean).map((d) => [String(d.id), d]));
  const cues = [];
  (beats || []).forEach((beat, beatIndex) => {
    (beat?.lines || []).forEach((line, lineIndex) => {
      const id = deliverOf(line);
      if (id) cues.push({ beatIndex, lineIndex, id, deliverable: byId.get(String(id)) || null });
    });
  });
  return cues;
}

/** The deliverable ids ticked at or before a line (a Set). */
export function deliveredAt(beats = [], beatIndex = 0, lineIndex = Infinity, deliverables = []) {
  const ids = new Set();
  for (const c of deliverCues(beats, deliverables)) {
    if (c.beatIndex > beatIndex || (c.beatIndex === beatIndex && c.lineIndex > lineIndex)) break;
    if (c.deliverable) ids.add(String(c.deliverable.id));
  }
  return ids;
}

// The beat that reads the approved Shopping list: canonical beat 9 (TODO_LIST).
const SHOPPING_READ_BEAT = Number(Object.keys(EXPECTED_ON_SCREEN).find((n) => EXPECTED_ON_SCREEN[n].action === 'TODO_LIST'));

/** The list shown at a beat (its index): { mode, source: 'cue' | 'auto' }. `closetNumber` is closetBeat's. */
export function todoModeAt(beats = [], beatIndex = 0, { closetNumber = null, dealLocked = false } = {}) {
  let cue = null;
  for (const line of beats[beatIndex]?.lines || []) {
    const mode = todoModeOf(line);
    if (TODO_MODES.includes(mode)) cue = mode;
  }
  if (cue) return { mode: cue, source: 'cue' };
  const closet = closetNumber == null ? -1 : beats.findIndex((b) => b.number === closetNumber);
  // Through the closet beat, and canonical beat 9 after it, which reads the
  // approved Shopping list (Evoni, 2026-10-18; Script page audit, 2026-10-19:
  // beat 9 showed the career or deal list).
  if (closet >= 0 && beatIndex <= closet) return { mode: 'shopping', source: 'auto' };
  if (beats[beatIndex]?.number === SHOPPING_READ_BEAT) return { mode: 'shopping', source: 'auto' };
  return { mode: dealLocked ? 'deal' : 'career', source: 'auto' };
}

/**
 * The deal cues that do nothing, with a line to show each: a [DELIVER] id
 * that isn't one of the event's deliverables, and a [TODO_MODE] that isn't
 * shopping, deal or career. { beatIndex, lineIndex, flag, text }.
 */
// [LEARNS: <state> [id]] (Evoni, 2026-10-26): what Lala learns at that line,
// for My Little List. The server's utils/lalaKnowledge is the reader; this
// only flags a line it would ignore for its form.
export const LEARNS_STATES = ['invitation_received', 'deal_discovered', 'deal_accepted', 'opportunity_discovered', 'opportunity_accepted'];
const LEARNS_REF_STATES = new Set(['opportunity_discovered', 'opportunity_accepted']);
const LEARNS_LINE = /^\s*\[LEARNS:\s*([A-Za-z_]*)(?:\s+([^\]\s]+))?\s*\]\s*$/i;

/** [LEARNS] lines that do nothing: { beatIndex, lineIndex, flag, text }. */
export function learnsCueFlags(beats = []) {
  const flags = [];
  (beats || []).forEach((beat, beatIndex) => {
    (beat?.lines || []).forEach((line, lineIndex) => {
      const m = String(line || '').match(LEARNS_LINE);
      if (!m) return;
      const state = m[1].toLowerCase();
      if (!LEARNS_STATES.includes(state)) flags.push({ beatIndex, lineIndex, flag: 'unknown_state', text: `[LEARNS: ${m[1]}] is not one of ${LEARNS_STATES.join(', ')}` });
      else if (LEARNS_REF_STATES.has(state) && !m[2]) flags.push({ beatIndex, lineIndex, flag: 'no_reference', text: `[LEARNS: ${state}] needs the opportunity's id after it` });
      else if (!LEARNS_REF_STATES.has(state) && m[2]) flags.push({ beatIndex, lineIndex, flag: 'unexpected_reference', text: `[LEARNS: ${state}] takes no id` });
    });
  });
  return flags;
}

export function dealCueFlags(beats = [], deliverables = []) {
  const flags = deliverCues(beats, deliverables)
    .filter((c) => !c.deliverable)
    .map((c) => ({ beatIndex: c.beatIndex, lineIndex: c.lineIndex, flag: 'not_this_event', text: `[DELIVER: ${c.id}] is not a deliverable of this event` }));
  (beats || []).forEach((beat, beatIndex) => {
    (beat?.lines || []).forEach((line, lineIndex) => {
      const mode = todoModeOf(line);
      if (mode !== null && !TODO_MODES.includes(mode)) {
        flags.push({ beatIndex, lineIndex, flag: 'bad_mode', text: `[TODO_MODE: ${mode}] is not shopping, deal or career` });
      }
    });
  });
  return flags.sort((a, b) => a.beatIndex - b.beatIndex || a.lineIndex - b.lineIndex);
}
