/**
 * The Episode Overview in the Producer Mode style (Evoni's Episode mock,
 * 2026-10-05): the next step, four tiles, the story brief and what the
 * episode carried from its event. Pure helpers over what the Overview
 * already reads: the brief (GET /episode-brief/:id), the source event's
 * planning items (utils/episodePlanning.js), the production checks
 * (loadProductionChecks) and Lala's balance (GET /world/:showId/balance).
 */

const text = (v) => (typeof v === 'string' ? v.trim() : '');

/** The brief's four creative fields: how many are set, and which are missing. */
export const BRIEF_FIELDS = [
  { key: 'episode_archetype', label: 'Archetype' },
  { key: 'designed_intent', label: 'Designed intent' },
  { key: 'narrative_purpose', label: 'Narrative purpose' },
  { key: 'forward_hook', label: 'Forward hook' },
];

export function briefState(brief) {
  if (!brief) return null;
  const missing = BRIEF_FIELDS.filter((f) => !text(brief[f.key]));
  return { complete: missing.length === 0, set: BRIEF_FIELDS.length - missing.length, total: BRIEF_FIELDS.length, missing };
}

// The mock's order, and its names: Location is "Place".
const FROM_EVENT_ORDER = ['event', 'location', 'stakes', 'cast', 'look'];
const FROM_EVENT_LABEL = { event: 'Event', location: 'Place', stakes: 'Stakes', cast: 'Cast', look: 'Look' };

/**
 * "From the event": the planning items in the mock's order, each with where
 * to finish it. Cast with none featured is finished in the Event Package.
 */
export function fromEventItems(plan) {
  if (!plan) return null;
  const byKey = new Map(plan.items.map((i) => [i.key, i]));
  const items = FROM_EVENT_ORDER.map((k) => byKey.get(k)).filter(Boolean).map((i) => {
    let fix = i.fix;
    let fixLabel = null;
    if (i.key === 'cast' && !i.done) { fix = 'package'; fixLabel = 'Choose featured attendees'; }
    else if (fix === 'package') fixLabel = 'Choose in the Event Package';
    else if (fix === 'wardrobe') fixLabel = 'Choose in Wardrobe';
    return { ...i, label: FROM_EVENT_LABEL[i.key] || i.label, fix, fixLabel };
  });
  return { items, ready: items.filter((i) => i.done).length, total: items.length };
}

/**
 * The banner's next step: generate the script while there is none, then
 * work through production; done when every check is. { title, why, action, tab }.
 */
export function nextStep({
  hasScript, brief = null, plan = null, checks = null, script = null, briefStatus = null,
  checksStatus = null, checksRead = null,
}) {
  // What is not known yet is not guessed (the Overview's loading states).
  // `script`, `briefStatus` and `checksStatus` are 'loading', 'failed' or
  // null (known, which is also what a caller that does not say gets). A
  // step with no `action` has no button: where it leads is not known yet.
  if (script === 'loading') return { key: 'checking', title: 'Checking for a script…', why: 'Your next step shows as soon as that is known.', action: null, tab: null };
  if (script === 'failed') return { key: 'unknown', title: "Couldn't check for a script", why: 'Retry above to see your next step.', action: null, tab: null };
  const look = plan?.items?.find((i) => i.key === 'look');
  // The beat is the script's closet beat (Task #2880), when it has one.
  const lookLater = look && !look.done
    ? (look.beat ? ` Lala's look can wait, but Beat ${look.beat} will need it.` : " Lala's look can wait.")
    : '';
  if (!hasScript) {
    const b = briefState(brief);
    const why = briefStatus === 'loading' ? 'Checking the brief…'
      : briefStatus === 'failed' ? "The brief couldn't be loaded."
        : b && !b.complete
          ? `The brief is missing ${b.missing.map((m) => m.label.toLowerCase()).join(', ')}; the script fills the gap and flags it.`
          : 'The brief is done.';
    return { key: 'script', title: 'Generate the script', why: `${why}${lookLater}`, action: 'Generate Script', tab: 'scripts' };
  }
  if (!checks && checksStatus === 'loading') {
    return { key: 'checking', title: 'Checking the production checklist…', why: `The script is written.${lookLater}`, action: null, tab: null };
  }
  if (!checks && checksStatus === 'failed') {
    return { key: 'production', title: 'Work through production', why: `The production checklist couldn't be checked. Open the Checklist tab to check again.${lookLater}`, action: 'Open Checklist', tab: 'checklist' };
  }
  // V-1 (Evoni, 2026-12-19): a check that could not be READ is not work LEFT.
  // The split is the loader's own (lib/episodeShell's checklistReadability:
  // done, incomplete, unreadable), handed in by the caller that already
  // worked it out — nothing is recounted here and no read is made. A caller
  // that has no such record (primaryAction, the Show Overview card) passes
  // none and keeps the plain count, exactly as before.
  const unverified = checksRead?.unreadable > 0 ? checksRead.unreadable : 0;
  const pending = unverified === 1 ? '1 check could not be verified.' : `${unverified} checks could not be verified.`;
  if (checks && checks.total > 0 && checks.done >= checks.total && !unverified) {
    return { key: 'results', title: 'Complete the episode', why: 'Every production check is done.', action: 'Open Results', tab: 'results' };
  }
  // The work left is what the loader could read and found unticked; without
  // that record it is everything unticked, as it always was.
  const left = checksRead ? checksRead.incomplete : (checks ? checks.total - checks.done : null);
  // Nothing readable is open, but something could not be read: verification
  // is pending. Never "Complete the episode", and never Results — an episode
  // is complete only when every check has actually been verified complete.
  if (left === 0 && unverified > 0) {
    return {
      key: 'production',
      title: 'Finish verifying production',
      why: `Every production check that could be read is done. ${pending} Open the Checklist tab to check again.${lookLater}`,
      action: 'Open Checklist',
      tab: 'checklist',
    };
  }
  const leftSentence = left != null
    ? `${left} production check${left === 1 ? '' : 's'} left.`
    : 'The script is written.';
  return {
    key: 'production',
    title: 'Work through production',
    why: `${leftSentence}${unverified > 0 ? ` ${pending}` : ''}${lookLater}`,
    // The button names where it goes: Production › Checklist (2026-11-12; it said "Open Production").
    action: 'Open Checklist',
    tab: 'checklist',
  };
}

/**
 * The "Coins after episode" tile from the episode's Money plan (Task #1919):
 * its projected balance (Lala's balance now, plus what is pending and
 * planned; a conditional bonus is never counted). The plan prices the
 * event's terms and the chosen look only, so the tile never carries the
 * closet or a fee nobody earned. The note says what the number is:
 *   'outfit not chosen'  no look yet, so no outfit cost is in it;
 *   'estimate'           lines are still planned or pending;
 *   nothing              settled (accepted, or nothing open).
 * `money` is the plan, null while it loads, false when it could not be read.
 */
export function coinsAfterPlan(money, { accepted = false } = {}) {
  if (money === false) return { value: '—', note: 'could not be read' };
  const p = money?.projection;
  const b = Number(p?.projected_balance);
  if (!p || !Number.isFinite(b)) return { value: '—', note: null };
  let note = null;
  if (!accepted && money.look?.pieces === 0) note = 'outfit not chosen';
  else if (!accepted && (p.open_count ?? 0) > 0) note = 'estimate';
  return { value: b.toLocaleString(), note };
}
