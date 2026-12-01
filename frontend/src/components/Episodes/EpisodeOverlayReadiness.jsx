/**
 * Episode Overlays → what the script asks for, and whether it is ready
 * (E3, Evoni, 2026-11-29).
 *
 * Read-only, and strictly so: it never rewrites a script line, never chooses
 * between tied matches and never touches the edit. Resolving a loose cue is
 * the producer's own act on the Script tab, through its normal save and
 * approval controls — this board only says which cues need it.
 *
 * Three chips per row, because the three facts are independent and a cue can
 * carry an awkward combination honestly (approved artwork, nothing placed,
 * and an edit that cannot hold that kind of item yet):
 *
 *   readiness   Ready · Missing · Outdated · Needs review
 *   usage       Used in Editor · Placed, unresolvable · Not placed
 *   capability  Placeable · Not yet available
 *
 * Detail is shown only where it is relevant (Evoni, decision 5): the match
 * on a Needs-review row, the capability reason on a Not-yet row, the screen's
 * own warnings when a screen is not ready.
 *
 * Broken placements are their own section, from /edit/sources, so a placement
 * whose cue has since been deleted stays visible.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ChevronDown, Library, Link2Off, RefreshCw } from 'lucide-react';
import api from '../../services/api';
import { statsPanelApi } from '../../lib/statsPanel';
import { loadOnScreen, anyFailed } from '../../lib/onScreenContext';
import { phoneScreenDiagnostics } from '../../lib/phoneScreenDiagnostics';
import {
  requirementRows, brokenPlacements, readinessTotals, nextActionableRow, showLibraryRows,
  READINESS, USAGE, CAPABILITY,
} from '../../lib/overlayReadiness';

const READINESS_LABEL = {
  [READINESS.READY]: 'Ready',
  [READINESS.MISSING]: 'Missing',
  [READINESS.OUTDATED]: 'Outdated',
  [READINESS.NEEDS_REVIEW]: 'Needs review',
  [READINESS.UNVERIFIABLE]: 'Unable to verify',
};
const USAGE_LABEL = {
  [USAGE.USED]: 'Used in Editor',
  [USAGE.UNRESOLVED]: 'Placed but unresolvable',
  [USAGE.NOT_PLACED]: 'Not placed',
  [USAGE.CHECKING]: 'Editor usage: checking',
  [USAGE.UNAVAILABLE]: 'Editor usage unavailable',
};
// The edit's answer, in the producer's words. CHECKING and UNAVAILABLE are
// deliberately NOT "not placed": an unread source is not an absence.
const USAGE_TEXT = {
  used: 'Placed in the edit',
  unresolved: 'Placed, but draws nothing',
  not_placed: 'Not placed',
  checking: 'Checking the edit…',
  unavailable: 'Edit could not be checked',
};
const USAGE_CHIP = {
  used: 'is-placed',
  unresolved: 'is-broken',
  not_placed: 'is-unplaced',
  checking: 'is-quiet',
  unavailable: 'is-quiet',
};

const BROKEN_REASON = {
  retired: 'the picture was retired',
  wrong_show: 'the picture belongs to another show',
  wrong_episode: 'the picture belongs to another episode',
  not_found: 'the picture no longer exists',
};

export default function EpisodeOverlayReadiness({ episode, showId, onSummary = null, openLibraryToken = 0 }) {
  const episodeId = episode?.id;
  // Readiness cannot be answered before the episode's screens and overlays are
  // read: with nothing to resolve against, every cue would look Missing. So the
  // board waits rather than showing a false answer it then takes back.
  const [onScreen, setOnScreen] = useState(null);
  // 'loading' | 'ready' | 'failed'. A failed read leaves placement
  // UNAVAILABLE, never "not placed" (Evoni, 2026-11-29).
  const [sources, setSources] = useState({ state: 'loading', data: null });
  // Retry: the page's own reload tick, as EventPackagePage and the Overlays
  // tab already use. No new client, no new endpoint, nothing stored.
  const [reloadTick, setReloadTick] = useState(0);
  // Reads in flight, so a re-read can say so. Without it a retry looked like
  // nothing happened and the retained answers read as freshly verified
  // (Evoni, 2026-11-29).
  const [inFlight, setInFlight] = useState(0);
  const refreshing = reloadTick > 0 && inFlight > 0;
  const retry = useCallback(() => setReloadTick((t) => t + 1), []);
  // A retry must not blank results that already loaded, so the context is
  // cleared only when the episode or show really changes.
  const forRef = useRef(null);

  useEffect(() => {
    if (!episodeId) return undefined;
    let cancelled = false;
    const key = `${showId}|${episodeId}`;
    if (forRef.current !== key) { forRef.current = key; setOnScreen(null); }
    setInFlight((n) => n + 1);
    loadOnScreen(api, { showId, episodeId, logTag: 'EpisodeOverlayReadiness' })
      .then((next) => { if (!cancelled) setOnScreen(next); })
      .finally(() => setInFlight((n) => n - 1));
    return () => { cancelled = true; };
  }, [episodeId, showId, reloadTick]);

  useEffect(() => {
    if (!episodeId) return undefined;
    let cancelled = false;
    // Keep a good answer on screen while re-reading it.
    setSources((prev) => (prev.state === 'ready' ? prev : { state: 'loading', data: null }));
    setInFlight((n) => n + 1);
    api.get(`/api/v1/episodes/${episodeId}/edit/sources`)
      .then((res) => { if (!cancelled) setSources({ state: 'ready', data: res.data?.data || res.data || {} }); })
      .catch((err) => {
        // The editor's own read. Without it the board still answers readiness,
        // which does not depend on it, and says placement is unavailable.
        console.error('[EpisodeOverlayReadiness] edit sources load failed:', err);
        if (!cancelled) setSources({ state: 'failed', data: null });
      })
      .finally(() => setInFlight((n) => n - 1));
    return () => { cancelled = true; };
  }, [episodeId, reloadTick]);

  // The episode's own generated stats panel (Decision 2, Evoni 2026-11-30),
  // from the endpoint the Stats Panel already owns. A cue naming the stats
  // panel is answered by THIS, not by the show's blank art. null means it was
  // not read, which the board reports as unverifiable rather than as absent.
  const [panel, setPanel] = useState(null);
  useEffect(() => {
    if (!showId || !episodeId) return undefined;
    let cancelled = false;
    setPanel(null);
    setInFlight((n) => n + 1);
    statsPanelApi.state(showId, episodeId)
      .then((d) => { if (!cancelled && d && typeof d.state === 'string') setPanel(d); })
      .catch((err) => {
        // Not an error for this board: the stats panel cue reads unverifiable.
        console.error('[EpisodeOverlayReadiness] stats panel state load failed:', err);
      })
      .finally(() => setInFlight((n) => n - 1));
    return () => { cancelled = true; };
  }, [showId, episodeId, reloadTick]);

  const diagnostics = useMemo(() => phoneScreenDiagnostics(
    [...(onScreen?.screens || []), ...(onScreen?.icons || [])],
  ), [onScreen]);

  const known = sources.state === 'ready';
  const contextFailed = anyFailed(onScreen);
  const rows = useMemo(() => (onScreen ? requirementRows(episode?.script_content || '', {
    on: onScreen,
    diagnostics,
    // null, not an empty Set, until the editor's sources are really read.
    placedIds: known ? new Set((sources.data?.images || []).map((i) => String(i.id))) : null,
    unresolvedIds: known ? new Set((sources.data?.images_unresolved || []).map((u) => String(u.id))) : null,
    usageState: sources.state,
    failedSources: onScreen.failed,
    canPlace: sources.data?.can_place || {},
    lockedBeats: Array.isArray(episode?.script_locked_beats) ? episode.script_locked_beats : [],
    generatedPanel: panel,
  }) : []), [episode?.script_content, episode?.script_locked_beats, onScreen, diagnostics, sources, known, panel]);

  const totals = useMemo(() => readinessTotals(rows), [rows]);
  const broken = useMemo(() => brokenPlacements(sources.data || {}), [sources]);
  const next = useMemo(() => nextActionableRow(rows), [rows]);
  // The show's library, from the context already loaded and the rows already
  // computed: no second read, no copy of the assets, no new catalogue.
  const library = useMemo(() => showLibraryRows(onScreen?.production || [], rows, {
    placedIds: known ? new Set((sources.data?.images || []).map((i) => String(i.id))) : null,
    unresolvedIds: known ? new Set((sources.data?.images_unresolved || []).map((u) => String(u.id))) : null,
    usageState: sources.state,
  }), [onScreen, rows, sources, known]);
  // Collapsed by default so eight entries never push the cue board down the
  // page, on a phone least of all (Evoni, 2026-11-30).
  const [libraryOpen, setLibraryOpen] = useState(false);
  // #3985: the page's "From the show library" jump landed on this section.
  // A jump to a collapsed section shows the producer a closed header, so the
  // jump opens it. The token only ever rises, and the first render is not a
  // jump, so an episode that opens on this page starts collapsed as before.
  const jumpedTo = useRef(openLibraryToken);
  if (jumpedTo.current !== openLibraryToken) {
    jumpedTo.current = openLibraryToken;
    if (!libraryOpen) setLibraryOpen(true);
  }

  // E4: the page's head says the same thing this section's own head says, so
  // the producer reads it without scrolling. readinessTotals and
  // nextActionableRow stay the only owners -- this hands the parent what they
  // already returned and computes nothing of its own.
  //
  // Three things this must not do, each one a real failure mode:
  //
  //   1. loop. The parent's handler is a new function on every one of its
  //      renders, and calling it sets the parent's state, which renders this
  //      child again. So the effect depends on a *string* of the summary, not
  //      on the object or on the handler, and reaches the handler through a
  //      ref. An unchanged summary therefore fires nothing.
  //   2. leave a stale answer up. The parent is told null the moment this
  //      unmounts or the episode changes, so a previous episode's numbers can
  //      never be read as this one's.
  //   3. speak before it has read. summary is null until onScreen has
  //      answered, and `partial` says so whenever any read failed or
  //      placement is not yet known -- the parent must not print a total as
  //      settled while this section is still saying "checking".
  const summary = useMemo(() => {
    if (!episodeId || onScreen === null) return null;
    return {
      episode_id: String(episodeId),
      cues: rows.length,
      approved_ready: totals.approved.ready,
      approved_total: totals.approved.total,
      draft_total: totals.draft.total,
      not_placed: totals.approved.not_placed,
      not_yet_available: totals.approved.not_yet_available,
      capability_unknown: totals.approved.capability_unknown,
      unverifiable: totals.approved.unverifiable,
      usage_unverified: totals.approved.usage_unverified,
      partial: contextFailed || sources.state !== 'ready',
      next: next ? {
        action: next.action,
        beat: next.row.beat,
        name: next.row.resolved?.name || next.row.target,
        kind: next.row.resolved?.kind || null,
        key: next.row.resolved?.key || null,
        // This row is answered by the episode's generated stats panel, which
        // is made in its own section rather than on the Script tab (Evoni,
        // 2026-12-01). Carried so the page can route the task there; no
        // reachable row has had this and NEEDS_REVIEW together before, so
        // nothing that routes today changes.
        needs_generated_panel: Boolean(next.row.needs_generated_panel),
      } : null,
    };
  }, [episodeId, onScreen, rows.length, totals, next, contextFailed, sources.state]);

  const onSummaryRef = useRef(onSummary);
  useEffect(() => { onSummaryRef.current = onSummary; }, [onSummary]);
  const summaryKey = summary ? JSON.stringify(summary) : '';
  useEffect(() => {
    onSummaryRef.current?.(summaryKey ? JSON.parse(summaryKey) : null);
    // Told null on unmount and whenever the episode changes, so the page can
    // never show one episode's numbers against another's.
    return () => onSummaryRef.current?.(null);
  }, [summaryKey]);

  if (!episodeId) return null;

  // `?tab=scripts` is the Script tab's own key. An earlier
  // `?tab=production.script` did not resolve at all: utils/episodeTabs
  // findEpisodeTab matches a main tab key or a sub-tab key, never a dotted
  // pair, so it fell through to the default and landed on Overview.
  const scriptHref = `?tab=scripts`;
  // The Video Editor, where a placement is made or removed. `edit` is a
  // sub-tab key, which does resolve (to production.edit).
  const editorHref = `?tab=edit`;

  return (
    <section className="eor" aria-labelledby="eor-title" data-testid="eot-readiness">
      <div className="eor-head">
        <h2 id="eor-title" className="eot-kicker">What the script asks for</h2>
        {rows.length > 0 && (
          <span className="eor-totals" data-testid="eor-totals">
            {totals.approved.ready}/{totals.approved.total} ready in approved beats
            {totals.draft.total > 0 ? ` · ${totals.draft.total} in draft beats` : ''}
          </span>
        )}
      </div>

      {onScreen === null ? (
        <p className="eot-note" data-testid="eor-loading">Checking what the script asks for…</p>
      ) : rows.length === 0 ? (
        <p className="eot-note" data-testid="eor-none">
          No on-screen cues in this episode&apos;s script yet. A cue looks like
          {' '}<code>[UI:OPEN closet]</code>, written on the <Link to={scriptHref}>Script tab</Link>.
        </p>
      ) : (
        <ul className="eor-list">
          {rows.map((r) => (
            <li
              key={`${r.beat}-${r.line_index}-${r.target}`}
              className={`eor-row is-${r.readiness}${r.draft ? ' is-draft' : ''}`}
              data-testid={`eor-row-${r.beat}-${r.line_index}`}
            >
              <span className="eor-beat">Beat {r.beat}</span>
              <span className="eor-what">
                <span className="eor-verb">{r.verb.toLowerCase()}</span>{' '}
                <span className="eor-target">{r.resolved?.name || r.target}</span>
                {r.draft && <span className="eor-draft" title="This beat is not locked on the Script tab">draft</span>}
              </span>
              <span className="eor-chips">
                <span className={`eor-chip is-${r.readiness}`} data-testid={`eor-readiness-${r.beat}-${r.line_index}`}>
                  {READINESS_LABEL[r.readiness]}
                </span>
                <span className={`eor-chip is-usage-${r.usage}`} data-testid={`eor-usage-${r.beat}-${r.line_index}`}>
                  {USAGE_LABEL[r.usage]}
                </span>
                {r.capability === CAPABILITY.NOT_YET && (
                  <span className="eor-chip is-not-yet" data-testid={`eor-capability-${r.beat}-${r.line_index}`}>
                    Not yet available
                  </span>
                )}
                {/* #3972: the editor's rules have not been read, so this says
                    so rather than claiming a Gate 2b limit it cannot know. */}
                {r.capability === CAPABILITY.UNKNOWN && (
                  <span className="eor-chip is-capability-unknown" data-testid={`eor-capability-${r.beat}-${r.line_index}`}>
                    Can it be placed: checking
                  </span>
                )}
              </span>
              {/* Detail only where it is relevant. */}
              {(r.readiness === READINESS.NEEDS_REVIEW || r.readiness === READINESS.MISSING) && r.readiness_reason && (
                <p className="eor-why" data-testid={`eor-why-${r.beat}-${r.line_index}`}>
                  {r.readiness_reason}
                  {r.resolved?.match === 'fuzzy' && (
                    <> <Link to={scriptHref}>Fix the cue on the Script tab</Link>.</>
                  )}
                </p>
              )}
              {/* E4: a cue that is ready and simply not on the timeline had no
                  way out of this page. The Editor is where placing happens. */}
              {r.readiness === READINESS.READY && r.usage === USAGE.NOT_PLACED && r.capability === CAPABILITY.PLACEABLE && (
                <p className="eor-why" data-testid={`eor-place-${r.beat}-${r.line_index}`}>
                  <Link to={editorHref}>Place it in the Video Editor</Link>.
                </p>
              )}
              {r.readiness === READINESS.OUTDATED && r.readiness_reason && (
                <p className="eor-why">{r.readiness_reason}</p>
              )}
              {(r.capability === CAPABILITY.NOT_YET || r.capability === CAPABILITY.UNKNOWN) && r.capability_reason && (
                <p className="eor-why is-quiet">{r.capability_reason}</p>
              )}
            </li>
          ))}
        </ul>
      )}

      {rows.length > 0 && contextFailed && (
        <p className="eot-note eor-failed" role="status" data-testid="eor-context-failed">
          <AlertTriangle size={13} aria-hidden="true" />
          This episode&apos;s artwork could not be read, so some cues cannot be checked. Anything
          that did load is still shown.
          <button type="button" className="eor-retry" onClick={retry} disabled={refreshing} data-testid="eor-retry-context">
            <RefreshCw size={12} aria-hidden="true" /> {refreshing ? 'Checking…' : 'Try again'}
          </button>
        </p>
      )}

      {rows.length > 0 && sources.state === 'failed' && (
        <p className="eot-note eor-failed" role="status" data-testid="eor-usage-unavailable">
          <AlertTriangle size={13} aria-hidden="true" />
          The Video Editor&apos;s sources could not be read, so this page cannot say what is placed.
          Readiness above is unaffected.
          <button type="button" className="eor-retry" onClick={retry} disabled={refreshing} data-testid="eor-retry-sources">
            <RefreshCw size={12} aria-hidden="true" /> {refreshing ? 'Checking…' : 'Try again'}
          </button>
        </p>
      )}

      {/* The show's library (Evoni, 2026-11-30): the reusable show-wide
          artwork this episode may draw on, shown ALONGSIDE its own pieces so
          a cue naming the Start button reads as "the show has this" and not
          as a deficiency. Compact and collapsed, after the cue board, so it
          never pushes the board down a phone page. Nothing here is copied:
          each row is one show asset, by its own id.

          This section owns id="eot-library", the tab's "New -> From the show
          library" jump target (#3985).

          Correcting what this comment said when #3982 added the id: it
          claimed nothing on the page carried it, so the menu option
          "scrolled nowhere". That was wrong -- EpisodeLibraryOverlays had
          carried the id since it was written and renders on the same tab, so
          the jump worked and landed there. Two elements then carried one id,
          which is invalid and leaves getElementById to document order.
          Evoni's ruling of 2026-11-30 settles it on this section; the chip
          list now carries id="eot-library-chips". The jump also has to open
          this section, which openLibraryToken does. */}
      {library.length > 0 && (
        <div id="eot-library" className={`eor-lib${libraryOpen ? ' is-open' : ''}`} data-testid="eor-library">
          <button type="button" className="eor-lib-head" onClick={() => setLibraryOpen((o) => !o)}
            aria-expanded={libraryOpen} aria-controls="eor-lib-list" data-testid="eor-library-toggle">
            <Library size={14} aria-hidden="true" />
            <span className="eor-lib-title">Show library</span>
            <span className="eor-lib-count" data-testid="eor-library-count">
              {library.length} reusable{library.filter((l) => l.referenced).length > 0
                ? `, ${library.filter((l) => l.referenced).length} this script uses` : ''}
            </span>
            <ChevronDown size={14} aria-hidden="true" className="eor-lib-chev" />
          </button>
          {libraryOpen && (
            <ul className="eor-lib-list" id="eor-lib-list">
              {library.map((l) => (
                <li key={l.key} className={`eor-lib-row${l.referenced ? ' is-used-by-script' : ''}`} data-testid={`eor-lib-${l.key}`}>
                  <span className="eor-lib-name">{l.label}</span>
                  {/* Each fact from its own source, and never one standing in
                      for another: the show has it, the script asks for it,
                      the edit uses it. A ready asset may be unplaced. */}
                  <span className={`eor-lib-chip ${l.available ? 'is-ready' : 'is-unmade'}`} data-testid={`eor-lib-have-${l.key}`}>
                    {l.available ? 'Ready in library' : 'Not made yet'}
                  </span>
                  {l.referenced && (
                    <span className="eor-lib-chip is-script" data-testid={`eor-lib-script-${l.key}`}>
                      Script uses it{l.cue_beats.length ? ` (beat ${l.cue_beats.join(', ')})` : ''}
                    </span>
                  )}
                  <span className={`eor-lib-chip ${USAGE_CHIP[l.usage] || ''}`} data-testid={`eor-lib-usage-${l.key}`}>
                    {USAGE_TEXT[l.usage]}
                  </span>
                  {l.is_panel_master && (
                    <span className="eor-lib-chip is-note" data-testid={`eor-lib-master-${l.key}`}>
                      Panel art — the episode&apos;s panel is generated
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {broken.length > 0 && (
        <div className="eor-broken" data-testid="eor-broken">
          <h3 className="eor-broken-title">
            <Link2Off size={14} aria-hidden="true" /> Broken placements in the Video Editor
          </h3>
          <p className="eot-note">
            These are on the episode&apos;s timeline and resolve to nothing, so the render draws
            nothing for them — whether or not the script still asks for them.
            {' '}<Link to={editorHref}>Swap or remove them in the Video Editor</Link>.
          </p>
          <ul className="eor-broken-list">
            {broken.map((b) => (
              <li key={b.id} data-testid={`eor-broken-${b.id}`}>
                <AlertTriangle size={13} aria-hidden="true" />
                <span className="eor-broken-name">{b.name || b.id}</span>
                <span className="eor-broken-why">{BROKEN_REASON[b.reason] || b.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
