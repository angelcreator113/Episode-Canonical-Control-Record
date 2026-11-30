/**
 * The Episode Overlays readiness board's rows (E3, Evoni, 2026-11-29).
 *
 * A join, and nothing else. Every fact here is computed by the system that
 * owns it, and this file only puts them side by side:
 *
 *   what the script asks for   lib/scriptMoments (parseMoment, resolveMoment,
 *                              messageOf, phoneUpAtBeat) -- the same reader
 *                              the Script tab uses, no second parser
 *   is a screen ready          lib/phoneScreenDiagnostics + screenCardStatus
 *   is an overlay ready        episodeOverlaysService's own piece status
 *   is it in the edit          /edit/sources images and images_unresolved
 *   can it be placed at all    /edit/sources can_place
 *   is the beat approved       episodes.script_locked_beats
 *
 * Three dimensions, kept apart on purpose. A cue can be Ready, Not placed
 * and Not yet available at once -- approved artwork, linked zones, and an
 * edit that cannot hold that kind of item yet. Collapsing them would have to
 * lie about one of the three.
 *
 * Read-only and pure: no I/O, no clock, no randomness. It never rewrites a
 * script line, never chooses between tied matches and never touches the
 * edit. Resolving a fuzzy cue is the producer's own act on the Script tab,
 * through its normal save; nothing is remembered here or anywhere else,
 * because once the line names the thing's stable key the match is exact.
 */

import { normalizeBeatHeaders, BEAT_SPLIT, HAS_BEAT_HEADER, headerNumber } from './beatLabelNumber';
import { parseMoment, resolveMoment, messageOf, phoneUpAtBeat } from './scriptMoments';
import { isCutsceneBeat } from './scriptShowRules';
import { screenCardStatus } from './phoneHubSummary';

/**
 * Is the artwork this cue needs there, and current?
 *
 * UNVERIFIABLE is the honest answer when the source that would have supplied
 * the match never answered (Evoni, 2026-11-29): nothing matched, but that is
 * because the read failed, not because the artwork is absent. A cue that DID
 * resolve keeps its own verified readiness even when another source failed,
 * so a partial outage never discards what was actually read.
 */
export const READINESS = Object.freeze({
  READY: 'ready',
  MISSING: 'missing',
  OUTDATED: 'outdated',
  NEEDS_REVIEW: 'needs_review',
  UNVERIFIABLE: 'unverifiable',
});

/**
 * Is it in the episode's live edit?
 *
 * UNKNOWN is not a nicety: without the editor's own read there is no way to
 * tell a cue that is genuinely unplaced from one whose placement simply has
 * not been read yet, and reporting the second as NOT_PLACED is a false
 * negative a producer would act on (Evoni, 2026-11-29). Pass `placedIds` or
 * `unresolvedIds` as null to say "not read", and every row reads UNKNOWN.
 */
export const USAGE = Object.freeze({
  USED: 'used',
  UNRESOLVED: 'unresolved',     // placed, and resolves to nothing: the render draws nothing
  NOT_PLACED: 'not_placed',     // read, and genuinely not on the timeline
  CHECKING: 'checking',         // the editor's sources are still being read
  UNAVAILABLE: 'unavailable',   // the editor's sources could not be read
});

/**
 * Can the edit hold an item of this kind at all?
 *
 *   PLACEABLE   the editor's own rules say yes.
 *   NOT_YET     it genuinely cannot, and that is known without asking the
 *               editor: a cutscene has no phone in it, a message has no edit
 *               kind at all, or the editor answered and said no (Gate 2b).
 *   UNKNOWN     the editor's rules have not been read yet, or the read
 *               failed. Not the same as "it cannot" (#3972, 2026-11-30):
 *               `canPlace` is empty before /edit/sources answers, so every
 *               cue used to fall into the Gate 2b branch and claim a limit
 *               from a source that never replied -- beside its own
 *               "Editor usage: checking" chip. Readiness has UNVERIFIABLE
 *               and usage has CHECKING and UNAVAILABLE for exactly this;
 *               capability had no such state and asserted instead.
 */
export const CAPABILITY = Object.freeze({ PLACEABLE: 'placeable', NOT_YET: 'not_yet_available', UNKNOWN: 'unknown' });

const MESSAGE_KINDS = new Set(['notify', 'dm', 'post']);
// episodeOverlaysService's words, mapped onto this board's.
const PIECE_READINESS = { approved: READINESS.READY, outdated: READINESS.OUTDATED, not_made: READINESS.MISSING };

/**
 * The edit kind that would hold a resolved cue, or null when the edit has no
 * kind for it. A message has none at all -- not even a reserved one -- so it
 * can never be placed today, whatever its content says.
 */
export function placementKind(shown) {
  if (!shown) return null;
  if (shown.kind === 'overlay') return 'overlay';
  if (shown.kind === 'phone' || shown.kind === 'icon' || shown.kind === 'device') return 'phone_screen';
  return null;                               // notify, dm, post
}

/** The script's beats, numbered as the Script tab numbers them. */
export function scriptBeats(scriptText) {
  const script = normalizeBeatHeaders(scriptText || '');
  if (!HAS_BEAT_HEADER.test(script)) return [];
  return script
    .split(BEAT_SPLIT)
    .filter((s) => /^\s*##\s*BEAT:/i.test(s))
    .map((section, i) => {
      const [header, ...lines] = section.split('\n');
      const label = (header.match(/##\s*BEAT:\s*(.+)/i)?.[1] || '').trim();
      return { number: headerNumber(label) || i + 1, label, lines };
    });
}

/** A message cue's content: enough words, and a sender where the form wants one. */
function messageContent(message) {
  if (!String(message.text || '').trim()) return { ok: false, why: 'The message has no words yet.' };
  if (message.kind !== 'post' && !message.who) return { ok: false, why: 'The message names no sender.' };
  return { ok: true, why: null };
}

/**
 * Whether the phone can show a message of this kind at all: a screen the
 * phone can draw has a content zone of the matching type. The runtime draws
 * notifications, DMs and posts from a screen's content zones
 * (components/ScreenContentRenderer), never from the cue itself.
 */
const MESSAGE_ZONE_TYPES = {
  notify: ['notifications', 'feed_notifications'],
  dm: ['dm_thread', 'pulse_messages'],
  post: ['feed_posts', 'pulse_feed', 'feed_post'],
};
export function messageRuntime(kind, screens = []) {
  const wanted = MESSAGE_ZONE_TYPES[kind] || [];
  const zonesOf = (s) => s?.content_zones || s?.metadata?.content_zones || [];
  const host = screens.find((s) => zonesOf(s).some((z) => wanted.includes(z?.content_type)));
  return host ? { ok: true, on: host.name || host.id } : { ok: false, on: null };
}

/**
 * One row per `[UI:]` cue in the script.
 *
 * @param {string} scriptText
 * @param {object} ctx
 * @param {object} ctx.on            { screens, overlays, icons, phoneFrame }, as scriptMoments reads it;
 *                                   `overlays` entries may carry `status` and `asset_id` from
 *                                   episodeOverlaysService, and `screens` carry `asset_id`.
 * @param {Map}    [ctx.diagnostics] from lib/phoneScreenDiagnostics
 * @param {Set|null} [ctx.placedIds]   asset ids the live edit resolves (from /edit/sources
 *                                    images); null means the editor's sources were not read
 * @param {Set|null} [ctx.unresolvedIds] asset ids the live edit names that resolve to nothing;
 *                                    null means the same
 * @param {string}  [ctx.usageState] 'loading' | 'ready' | 'failed' — what the editor's own read
 *                                    is doing. 'loading' gives CHECKING, 'failed' gives
 *                                    UNAVAILABLE, and only 'ready' (with both sets) gives a
 *                                    verified USED / UNRESOLVED / NOT_PLACED
 * @param {object}  [ctx.failedSources] from lib/onScreenContext's `failed`: which parts of the
 *                                    artwork context did not answer
 * @param {object} [ctx.canPlace]    { overlay, phone_screen, gameplay_action } from /edit/sources
 * @param {number[]} [ctx.lockedBeats] episodes.script_locked_beats
 */
export function requirementRows(scriptText, {
  on = {},
  diagnostics = new Map(),
  placedIds = null,
  unresolvedIds = null,
  usageState = null,
  failedSources = null,
  canPlace = {},
  lockedBeats = [],
} = {}) {
  // A verified placement answer needs the read to have finished AND both id
  // sets to be there. Anything else is checking, or unavailable.
  const setsKnown = placedIds instanceof Set && unresolvedIds instanceof Set;
  const usageKnown = setsKnown && (usageState === null || usageState === 'ready');
  const contextFailed = Boolean(failedSources && Object.values(failedSources).some(Boolean));
  const locked = new Set((lockedBeats || []).map(Number));
  const screens = on.screens || [];
  const incoming = new Map();
  for (const s of screens) {
    for (const z of (s.screen_links || s.metadata?.screen_links || [])) {
      if (z?.target) incoming.set(z.target, (incoming.get(z.target) || 0) + 1);
    }
  }

  const rows = [];
  const beats = scriptBeats(scriptText);
  let carried = false;
  let prevNumber = null;

  for (const beat of beats) {
    const phoneUp = phoneUpAtBeat(beat.number, carried, prevNumber);
    const cutscene = isCutsceneBeat(beat.number);
    beat.lines.forEach((line, lineIndex) => {
      const moment = parseMoment(line);
      if (!moment) return;
      const shown = resolveMoment(moment, on);
      const kind = placementKind(shown);
      const row = {
        beat: beat.number,
        beat_label: beat.label,
        line_index: lineIndex,
        verb: moment.verb,
        target: moment.target,
        draft: !locked.has(Number(beat.number)),
        resolved: shown,
        placement_kind: kind,
      };

      // ── capability ──────────────────────────────────────────────────────
      if (cutscene && shown && (shown.kind === 'phone' || shown.kind === 'icon' || shown.kind === 'device' || MESSAGE_KINDS.has(shown.kind))) {
        row.capability = CAPABILITY.NOT_YET;
        row.capability_reason = 'The cutscene has no phone in it, so this shows nothing on screen.';
      } else if (!kind) {
        row.capability = CAPABILITY.NOT_YET;
        row.capability_reason = shown
          ? 'The edit has no item kind for this yet.'
          : 'Nothing to place until this cue names something.';
      } else if (!usageKnown) {
        // The only source-dependent branch. The two above do not consult
        // /edit/sources at all, so they keep answering while it is unread.
        row.capability = CAPABILITY.UNKNOWN;
        row.capability_reason = usageState === 'failed'
          ? 'Whether the edit can hold this could not be checked.'
          : 'Whether the edit can hold this has not been checked yet.';
      } else if (!canPlace[kind]) {
        row.capability = CAPABILITY.NOT_YET;
        // Worded so no article is needed: `kind` is "overlay" or "phone
        // screen", and the old sentence hardcoded "a", giving "a overlay".
        row.capability_reason = `The edit has no place for a ${kind.replace('_', ' ')} item yet (Gate 2b).`;
      } else {
        row.capability = CAPABILITY.PLACEABLE;
        row.capability_reason = null;
      }

      // ── readiness ───────────────────────────────────────────────────────
      if (!shown && contextFailed) {
        // Nothing matched, but a source never answered: that is not Missing.
        row.readiness = READINESS.UNVERIFIABLE;
        row.readiness_reason = "This episode's artwork could not be read, so whether it has this cannot be checked yet.";
      } else if (!shown) {
        row.readiness = READINESS.MISSING;
        row.readiness_reason = `Nothing on the phone or in this episode's overlays is called "${moment.target}".`;
      } else if (shown.ambiguous) {
        row.readiness = READINESS.NEEDS_REVIEW;
        row.readiness_reason = `"${moment.target}" could be ${shown.candidates.join(' or ')}. Choose it on the Script tab.`;
      } else if (shown.match === 'fuzzy') {
        row.readiness = READINESS.NEEDS_REVIEW;
        row.readiness_reason = `"${moment.target}" was matched loosely to "${shown.name}". Confirm it on the Script tab.`;
      } else if (MESSAGE_KINDS.has(shown.kind)) {
        const message = messageOf(moment);
        const content = messageContent(message);
        row.message = { ...message, runtime: messageRuntime(message.kind, screens) };
        row.readiness = content.ok ? READINESS.READY : READINESS.NEEDS_REVIEW;
        row.readiness_reason = content.why;
        if (content.ok && !row.message.runtime.ok) {
          // Content is fine; the phone has nowhere to draw it.
          row.capability = CAPABILITY.NOT_YET;
          row.capability_reason = 'No screen has a content zone that shows this kind of message.';
        }
      } else if (shown.kind === 'overlay') {
        const piece = (on.overlays || []).find((o) => o.key === shown.key);
        row.readiness = PIECE_READINESS[piece?.status] || READINESS.MISSING;
        row.readiness_reason = piece?.status === 'outdated' && piece.made_for
          ? `Made for "${piece.made_for}".`
          : null;
      } else if (shown.kind === 'phone') {
        const screen = screens.find((s) => s.id === shown.key);
        const status = screenCardStatus({
          hasImage: Boolean(screen?.url),
          displayable: Boolean(shown.url) || Boolean(screen?.url),
          diagnostics: diagnostics.get(shown.key),
          isHome: Boolean(screen?.is_home),
          incoming: incoming.get(shown.key) || 0,
        });
        row.screen_status = status;
        row.readiness = status.ready ? READINESS.READY : READINESS.NEEDS_REVIEW;
        row.readiness_reason = status.ready ? null : status.lines.filter((l) => l.warn).map((l) => l.text).join(' · ');
      } else {
        // An icon, or the phone itself: it resolved, so it is there.
        row.readiness = READINESS.READY;
        row.readiness_reason = null;
      }

      // ── editor usage ────────────────────────────────────────────────────
      // Not read yet, or the read failed: say so rather than claim nothing is
      // placed. A cue that names no asset at all is a different thing — there
      // is nothing to place — and reads NOT_PLACED.
      const assetId = shown?.asset_id ? String(shown.asset_id) : null;
      if (usageState === 'failed') row.usage = USAGE.UNAVAILABLE;
      else if (!usageKnown) row.usage = USAGE.CHECKING;
      else if (assetId && unresolvedIds.has(assetId)) row.usage = USAGE.UNRESOLVED;
      else if (assetId && placedIds.has(assetId)) row.usage = USAGE.USED;
      else row.usage = USAGE.NOT_PLACED;

      rows.push(row);
    });
    carried = phoneUp;
    prevNumber = beat.number;
  }
  return rows;
}

/**
 * The live edit's broken placements, on their own (E3): what /edit/sources
 * reports as unresolved, whatever the script says. A placement whose cue was
 * deleted is still broken, so this never passes through the cue rows.
 */
export function brokenPlacements(sources = {}) {
  return (sources.images_unresolved || []).map((u) => ({
    id: u.id,
    reason: u.reason,
    name: u.name || null,
  }));
}

/**
 * The counts the board shows. Draft (unlocked) beats are listed but kept out
 * of the approved totals (Evoni, 2026-11-29, decision 2).
 */
export function readinessTotals(rows = []) {
  const approved = rows.filter((r) => !r.draft);
  const count = (list, value) => list.filter((r) => r.readiness === value).length;
  return {
    approved: {
      total: approved.length,
      ready: count(approved, READINESS.READY),
      missing: count(approved, READINESS.MISSING),
      outdated: count(approved, READINESS.OUTDATED),
      needs_review: count(approved, READINESS.NEEDS_REVIEW),
      not_yet_available: approved.filter((r) => r.capability === CAPABILITY.NOT_YET).length,
      // Counted apart from not_yet_available, which now means only a real
      // limit. An unknown is not a limit (#3972).
      capability_unknown: approved.filter((r) => r.capability === CAPABILITY.UNKNOWN).length,
      unverifiable: count(approved, READINESS.UNVERIFIABLE),
      not_placed: approved.filter((r) => r.usage === USAGE.NOT_PLACED).length,
      usage_unverified: approved.filter((r) => r.usage === USAGE.CHECKING || r.usage === USAGE.UNAVAILABLE).length,
    },
    draft: { total: rows.length - approved.length },
  };
}

/**
 * The one thing to do next, chosen from the rows this module already built
 * (E4, Evoni, 2026-11-29). It computes no readiness of its own: it reads the
 * fields requirementRows set and picks one, so readiness keeps a single owner.
 *
 * What may become a task, and what may never:
 *
 *   - only a cue in an approved (locked) beat. A draft beat is the producer's
 *     own unfinished writing, not work to chase.
 *   - only a PLACEABLE cue. "Not yet available" is the edit's own limit
 *     (Gate 2b, or a message, which has no edit kind at all), so it stays
 *     informational: there is nothing the producer could do about it.
 *   - never an UNVERIFIABLE cue, and never one whose placement is still being
 *     read or could not be read. Those are unknowns, and an unknown is not a
 *     task -- suggesting one would be this board guessing, which is the whole
 *     thing E3 was built not to do. USAGE.NOT_PLACED is itself only reachable
 *     from a finished read (see the usage branch above), so asking for it is
 *     asking for a verified answer.
 *
 * Artwork before placement, because placing a picture that is wrong is wasted
 * work. Within one kind, script order -- the order the rows already carry.
 */
const ACTION_BY_READINESS = Object.freeze([READINESS.MISSING, READINESS.OUTDATED, READINESS.NEEDS_REVIEW]);

export function nextActionableRow(rows = []) {
  const live = (rows || []).filter((r) => !r.draft && r.capability === CAPABILITY.PLACEABLE);
  for (const readiness of ACTION_BY_READINESS) {
    const row = live.find((r) => r.readiness === readiness);
    if (row) return { row, action: readiness };
  }
  const unplaced = live.find((r) => r.readiness === READINESS.READY && r.usage === USAGE.NOT_PLACED);
  return unplaced ? { row: unplaced, action: USAGE.NOT_PLACED } : null;
}
