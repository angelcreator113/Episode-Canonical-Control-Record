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
import { AlertTriangle, Link2Off, RefreshCw } from 'lucide-react';
import api from '../../services/api';
import { loadOnScreen, anyFailed } from '../../lib/onScreenContext';
import { phoneScreenDiagnostics } from '../../lib/phoneScreenDiagnostics';
import {
  requirementRows, brokenPlacements, readinessTotals, READINESS, USAGE, CAPABILITY,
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
const BROKEN_REASON = {
  retired: 'the picture was retired',
  wrong_show: 'the picture belongs to another show',
  wrong_episode: 'the picture belongs to another episode',
  not_found: 'the picture no longer exists',
};

export default function EpisodeOverlayReadiness({ episode, showId }) {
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
  }) : []), [episode?.script_content, episode?.script_locked_beats, onScreen, diagnostics, sources, known]);

  const totals = useMemo(() => readinessTotals(rows), [rows]);
  const broken = useMemo(() => brokenPlacements(sources.data || {}), [sources]);

  if (!episodeId) return null;

  const scriptHref = `?tab=production.script`;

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
              {r.readiness === READINESS.OUTDATED && r.readiness_reason && (
                <p className="eor-why">{r.readiness_reason}</p>
              )}
              {r.capability === CAPABILITY.NOT_YET && r.capability_reason && (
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

      {broken.length > 0 && (
        <div className="eor-broken" data-testid="eor-broken">
          <h3 className="eor-broken-title">
            <Link2Off size={14} aria-hidden="true" /> Broken placements in the Video Editor
          </h3>
          <p className="eot-note">
            These are on the episode&apos;s timeline and resolve to nothing, so the render draws
            nothing for them — whether or not the script still asks for them. Swap or remove them
            in the Video Editor.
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
