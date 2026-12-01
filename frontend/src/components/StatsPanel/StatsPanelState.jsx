/**
 * The episode's kept stats panel, and whether it is still right (Phase 3;
 * Evoni, 2026-11-30).
 *
 * Five states, each said plainly:
 *
 *   checking     the state is being read
 *   none         no panel has been made for this episode yet
 *   current      the kept panel still matches its art and its numbers
 *   outdated     the art, an icon or the numbers moved since it was made
 *   unavailable  the state could not be read -- which is NOT "no panel", and
 *                never offers to make one, because we do not know what is
 *                there to replace
 *
 * Making a panel happens on a click and only on a click. Nothing here
 * regenerates when the numbers move, retires an older panel, or touches what
 * is already placed on the timeline: an outdated warning is information, and
 * substituting the graphic in the edit stays the producer's own action in the
 * Video Editor. That is why this says so on the screen rather than only in a
 * comment.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, HelpCircle, Loader2, RotateCw, Sparkles } from 'lucide-react';
import { PANEL_SIZES, statsPanelApi } from '../../lib/statsPanel';

const errorText = (err) => err?.response?.data?.error || err?.message || 'Something went wrong';
const isRetryable = (err) => err?.response?.status === 409;

export default function StatsPanelState({ showId, episode, editorPath }) {
  const episodeId = episode?.id;
  const [size, setSize] = useState('1080p');
  const [state, setState] = useState(null);
  const [unavailable, setUnavailable] = useState(null);
  const [busy, setBusy] = useState(false);
  const [madeError, setMadeError] = useState(null);
  const [retention, setRetention] = useState([]);
  const [retrying, setRetrying] = useState(false);

  /**
   * One read, used both on arrival and after making a panel. `alive` lets the
   * effect drop a reply that came back after the episode or size changed.
   */
  const read = useCallback((alive = () => true) => {
    if (!showId || !episodeId) return Promise.resolve();
    return statsPanelApi.state(showId, episodeId, size).then(
      (d) => {
        if (!alive()) return;
        // A reply we cannot read is not an answer about the panel.
        if (d && typeof d.state === 'string') { setState(d); setUnavailable(null); } else {
          setState(null);
          setUnavailable('The reply could not be read.');
        }
      },
      (err) => {
        if (!alive()) return;
        console.error('[StatsPanelState] state read failed:', err);
        setState(null);
        setUnavailable(errorText(err));
      },
    );
  }, [showId, episodeId, size]);

  useEffect(() => {
    let cancelled = false;
    setState(null); setUnavailable(null); setRetention([]); setMadeError(null);
    read(() => !cancelled);
    return () => { cancelled = true; };
  }, [read]);

  const make = async () => {
    setBusy(true); setMadeError(null); setRetention([]);
    try {
      const out = await statsPanelApi.generate(showId, episodeId, size);
      setRetention(Array.isArray(out?.retention) ? out.retention : []);
      await read();
    } catch (err) {
      console.error('[StatsPanelState] generate failed:', err);
      setMadeError(isRetryable(err)
        ? `${errorText(err)} Nothing was saved.`
        : errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const checking = !state && !unavailable;
  const kind = unavailable ? 'unavailable' : state?.state || null;

  return (
    <div className="spx-state" data-testid="spx-state" data-state={kind || 'checking'}>
      <div className="spx-state-head">
        <span className="spx-state-label">Kept panel</span>
        <span className="spx-state-sizes" role="group" aria-label="Which size to check">
          {PANEL_SIZES.map((s) => (
            <button key={s.key} type="button" className={`spx-size${size === s.key ? ' is-on' : ''}`}
              aria-pressed={size === s.key} onClick={() => setSize(s.key)} data-testid={`spx-state-size-${s.key}`}>
              {s.label}
            </button>
          ))}
        </span>
      </div>

      {checking && <p className="eot-note" data-testid="spx-state-checking"><Loader2 size={13} aria-hidden="true" /> Checking the kept panel…</p>}

      {kind === 'unavailable' && (
        <>
          <p className="spx-error" role="alert" data-testid="spx-state-unavailable">
            <HelpCircle size={13} aria-hidden="true" /> The kept panel could not be checked: {unavailable} This does not mean the
            episode has no panel — it means we could not find out. Nothing was changed.
          </p>
          {/* The same read again, not a new request path. Making a panel is
              deliberately NOT offered here: we do not know what is there to
              replace, so the only safe action is to look again. */}
          <button type="button" className="spx-btn" onClick={() => { setRetrying(true); read().finally(() => setRetrying(false)); }}
            disabled={retrying} data-testid="spx-state-retry">
            {retrying ? <Loader2 size={14} aria-hidden="true" /> : <RotateCw size={14} aria-hidden="true" />} {retrying ? 'Checking…' : 'Check again'}
          </button>
        </>
      )}

      {kind === 'missing' && (
        <>
          <p className="eot-note" data-testid="spx-state-none">
            No {PANEL_SIZES.find((s) => s.key === size)?.label} panel has been made for this episode yet.
          </p>
          <MakeButton onClick={make} busy={busy} label="Make the panel" />
        </>
      )}

      {kind === 'current' && (
        <p className="eot-note spx-ok" data-testid="spx-state-current">
          <CheckCircle2 size={13} aria-hidden="true" /> The kept panel matches its art and this episode&apos;s numbers.
        </p>
      )}

      {/* Source freshness is not approval (Evoni, 2026-12-01, requirement 3):
          the kept panel can be exactly what the sources would draw while the
          boxes on it have never been checked against the artwork underneath.
          Said on 'current' as well as 'outdated', because 'current' is the
          state a producer reads as "this one is done". */}
      {state?.positions_reviewed === false && (
        <p className="spx-warn" role="status" data-testid="spx-state-review">
          <AlertTriangle size={13} aria-hidden="true" /> The number positions on this panel have not been
          checked against the panel art that is under them now. Confirm them in the show&apos;s Overlays,
          then make the panel again if you move any.
        </p>
      )}
      {kind === 'outdated' && (
        <>
          <p className="spx-warn" role="status" data-testid="spx-state-outdated">
            <AlertTriangle size={13} aria-hidden="true" /> This panel is out of date. {state.reason}
          </p>
          <p className="eot-note" data-testid="spx-state-outdated-note">
            Nothing has been changed. Making a new panel does not alter what is already placed in the edit — swap it there
            yourself{editorPath ? <> in the <Link to={editorPath}>Video Editor</Link></> : null}, so a cut you have approved stays as you left it.
          </p>
          <MakeButton onClick={make} busy={busy} label="Make a new panel" />
        </>
      )}

      {retention.length > 0 && (
        <ul className="spx-retention" data-testid="spx-state-retention">
          {retention.map((note) => <li key={note} className="eot-note">{note}</li>)}
        </ul>
      )}

      {madeError && <p className="spx-error" role="alert" data-testid="spx-state-error">{madeError}</p>}
    </div>
  );
}

function MakeButton({ onClick, busy, label }) {
  return (
    <button type="button" className="spx-btn" onClick={onClick} disabled={busy} data-testid="spx-state-make">
      {busy ? <Loader2 size={14} aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />} {busy ? 'Making…' : label}
    </button>
  );
}
