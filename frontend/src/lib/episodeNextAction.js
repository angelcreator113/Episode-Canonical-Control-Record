/**
 * An episode's production checklist at a glance, and the next action it
 * points to. Moved here unchanged from components/Show/ShowOverview (which
 * still exports both), so a page can use them without importing Producer
 * Mode's Overview.
 */
import { nextStep } from './episodeOverview';
import { hasScript } from './episodeScriptFacts';
import { CHECKLIST_SECTIONS, computeSectionState, checklistFixTarget } from '../components/Episodes/EpisodeProductionChecklist';

/** The checklist's sections that report a state (a section may still set unavailableReason). */
const LIVE_SECTIONS = CHECKLIST_SECTIONS.filter((sec) => !sec.unavailableReason);

/**
 * The checklist at a glance: items done of all items, and each section's
 * state with a short label: "Complete", "Not started" when nothing in it is
 * done, else its required items done ("0 of 1" while only optional items
 * are), or all its items for a section with none required. first_missing is
 * the first required item still open (for the card's fix link).
 *
 * `unreadableIds` (optional) is lib/episodeShell's checklistReadability
 * record of the checks whose answer could not be READ — for a signed-in
 * non-admin, the catalog-backed ones (Evoni, 2026-12-20). Given it:
 *   - first_missing names the first open item that CAN be read, so the card
 *     never sends someone to do a thing they cannot verify;
 *   - open_readable says whether the section has any such item at all.
 * Without it both behave exactly as before and open_readable is null, so
 * every existing caller is unchanged. No count here depends on it: done and
 * total are the same items over the same denominator either way.
 */
export function checklistSummary(checks, { unreadableIds = null } = {}) {
  const unreadable = unreadableIds ? new Set(unreadableIds) : null;
  const items = LIVE_SECTIONS.flatMap((sec) => sec.items);
  const done = items.filter((item) => checks[item.id]).length;
  const sections = LIVE_SECTIONS.map((sec) => {
    const { state } = computeSectionState(sec, checks);
    const required = sec.items.filter((item) => item.required);
    const counted = required.length ? required : sec.items;
    const n = counted.filter((item) => checks[item.id]).length;
    const label = state === 'complete' ? 'Complete' : state === 'needs_setup' ? 'Not started' : `${n} of ${counted.length}`;
    const open = (required.length ? required : sec.items).filter((item) => !checks[item.id]);
    const readableOpen = unreadable ? open.filter((item) => !unreadable.has(item.id)) : open;
    const firstMissing = (unreadable ? readableOpen[0] : open[0]) || null;
    return {
      id: sec.id, title: sec.label, state, label,
      first_missing: firstMissing?.id || null,
      open_readable: unreadable ? readableOpen.length > 0 : null,
    };
  });
  return { done, total: items.length, sections };
}

/**
 * The card's primary action, from what is already known: the next step the
 * Episode Overview would name (lib/episodeOverview nextStep) and, while
 * production is under way, the first checklist section still open. An
 * episode that is not in production, or whose checks have not answered,
 * gets the plain "Open Episode".
 * { label, href, why }.
 *
 * `checksRead` (optional) is lib/episodeShell's checklistReadability record
 * — done, incomplete, unreadable, unreadableIds — handed in by the caller
 * that already worked it out. With it, a check that could not be READ is not
 * counted as work LEFT (nextStep does that wording, not this file), and no
 * section is offered that this account cannot verify. Without it everything
 * behaves exactly as before (Evoni, 2026-12-20).
 */
export function primaryAction({ episode, showId, summary = null, producing = true, checksRead = null }) {
  const base = `/episodes/${episode.id}`;
  const open = { key: 'open', label: 'Open Episode', href: `${base}?tab=overview`, why: null };
  if (!producing) return open;
  if (!hasScript(episode)) {
    const step = nextStep({ hasScript: false });
    return { key: step.key, label: step.action, href: `${base}?tab=${step.tab}`, why: 'This episode has no script yet.' };
  }
  if (!summary) return open;
  const step = nextStep({ hasScript: true, checks: { done: summary.done, total: summary.total }, checksRead });
  if (step.key === 'results') return { key: step.key, label: step.action, href: `${base}?tab=${step.tab}`, why: step.why };
  // Nothing readable is open, but something could not be read: the step is
  // already "Finish verifying production" and its own action is the whole
  // answer. No section is named — none can be completed from here, and
  // offering one would recommend work that may well be done.
  if (checksRead && checksRead.incomplete === 0 && checksRead.unreadable > 0) {
    return { key: step.key, label: step.action, href: `${base}?tab=${step.tab}`, why: step.why };
  }
  // A section whose only open items could not be read is passed over: it is
  // not known to need work. open_readable is null without a readability
  // record, so this is the same find as before for every other caller.
  const sec = summary.sections.find((x) => x.state !== 'complete' && x.open_readable !== false) || null;
  if (!sec) return { key: step.key, label: 'Open Checklist', href: `${base}?tab=checklist`, why: step.why };
  const target = sec.first_missing ? checklistFixTarget(sec.first_missing, { episode, showId }) : null;
  return { key: step.key, section: sec.id, label: `Continue: ${sec.title}`, href: target?.href || `${base}?tab=checklist`, why: step.why };
}
