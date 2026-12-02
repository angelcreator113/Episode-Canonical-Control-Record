/**
 * The episode's stats panel (Task #3164): the show's panel with Lala's
 * numbers for this episode, each "before → after" (going in, and with the
 * episode's own changes), and the PNG to download for the video: 1920 × 220
 * for YouTube 1080p, 3840 × 440 for 4K. The audience sees it; Lala's Phone
 * never does. Without a panel it says where to set one up.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Download, Loader2 } from 'lucide-react';
import api from '../../services/api';
import StatsPanelPreview from './StatsPanelPreview';
import StatsPanelState from './StatsPanelState';
import { PANEL_SIZES, statsPanelApi, iconUrlsOf } from '../../lib/statsPanel';
import './StatsPanel.css';

const errorText = (err) => err?.response?.data?.error || err?.message || 'Something went wrong';

export default function EpisodeStatsPanel({ showId, episode }) {
  const episodeId = episode?.id;
  const [data, setData] = useState(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState(null);
  const [iconUrls, setIconUrls] = useState({});
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    if (!showId || !episodeId) return undefined;
    let cancelled = false;
    setData(null); setMissing(false); setError(null);
    statsPanelApi.episode(showId, episodeId)
      .then((d) => {
        if (cancelled) return;
        // A reply with no boxes is treated as no panel, never drawn half.
        if (d && Array.isArray(d.spots)) setData(d);
        else setMissing(true);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err?.response?.data?.code === 'NO_PANEL') { setMissing(true); return; }
        console.error('[EpisodeStatsPanel] load failed:', err);
        setError(errorText(err));
      });
    api.get(`/api/v1/ui-overlays/${showId}`)
      .then((r) => { if (!cancelled) setIconUrls(iconUrlsOf(r.data?.data || [])); })
      .catch((err) => console.error('[EpisodeStatsPanel] icons load failed:', err));
    return () => { cancelled = true; };
  }, [showId, episodeId]);

  const download = async (size) => {
    setBusy(size);
    setError(null);
    try {
      await statsPanelApi.download(showId, episodeId, size, episode?.episode_number);
    } catch (err) {
      console.error('[EpisodeStatsPanel] download failed:', err);
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const libraryPath = `/shows/${showId}/world?tab=production-overlays`;

  return (
    <section className="eot-section spx-episode" id="eot-stats-panel" aria-labelledby="eot-stats-title" data-testid="eot-stats-panel">
      <h3 id="eot-stats-title" className="eot-look-title">Stats panel</h3>
      {missing && (
        <p className="eot-note" data-testid="eot-stats-none">
          No stats panel yet. Set one up once for the whole show: in{' '}
          <Link to={libraryPath}>Overlays</Link>, the <strong>Stats panel</strong> section is where you choose the
          artwork (1920 × 220, transparent) and place the number boxes on it.
        </p>
      )}
      {!data && !missing && !error && <p className="eot-note">Loading the stats panel…</p>}
      {data && (
        <>
          <StatsPanelPreview url={data.panel?.url} spots={data.spots} iconUrls={iconUrls} label={`Stats panel for Episode ${episode?.episode_number ?? ''}: ${data.spots.map((s) => s.text).join(', ')}`} />
          <p className="eot-note">Lala&apos;s numbers going into this episode, then with its changes. The audience sees this panel; Lala doesn&apos;t.</p>
          {/* The art was replaced under the boxes (#3983): their positions
              were kept, not checked. Said here because the boxes are
              percentages of the master, so new art of any size can put a
              number over the wrong part of the picture. Saving the boxes
              again on the Overlays page clears this. */}
          {data.panel?.needs_position_review && (
            <p className="spx-warn" role="status" data-testid="eot-stats-review">
              <AlertTriangle size={13} aria-hidden="true" /> The panel art was replaced after these number boxes were placed,
              so their positions have not been checked against the new picture. Open the panel in
              {' '}<Link to={libraryPath}>Overlays</Link>, under <strong>Stats panel</strong>, and save the boxes to
              confirm them.
            </p>
          )}
          {/* More than one picture is marked as the stats panel (#3992 part
              C). Only legacy data can be in that state, and the episode is
              still drawn and still downloadable -- this says WHICH picture it
              used, and where to settle it. Same presentation as the review
              note above: no second management screen. */}
          {data.designation_conflict && (
            <p className="spx-warn" role="status" data-testid="eot-stats-conflict">
              <AlertTriangle size={13} aria-hidden="true" /> This show has {data.designation_count} pictures marked as
              the stats panel. This episode uses{' '}
              <strong>{data.panel?.name || 'the most recently changed one'}</strong>. To settle it, open
              {' '}<Link to={libraryPath}>Overlays</Link>, under <strong>Stats panel</strong>, and choose
              {' '}<strong>No longer the stats panel</strong> on the ones you do not want. The pictures and their
              number boxes are kept.
            </p>
          )}
          {/* Stress reads the other way (Evoni, 2026-10-25): lower is better. */}
          {data.spots.some((s) => s.stat === 'stress') && (
            <p className="eot-note" data-testid="eot-stats-stress-note">
              Stress: lower is better{(() => {
                const t = data.spots.find((s) => s.stat === 'stress')?.trend;
                return t === 'better' ? '. It fell this episode (green).' : t === 'worse' ? '. It rose this episode (rose red).' : t === 'same' ? '. It held this episode.' : '.';
              })()}
            </p>
          )}
          <div className="spx-downloads">
            {PANEL_SIZES.map((s) => (
              <button key={s.key} type="button" className="spx-btn" onClick={() => download(s.key)} disabled={!!busy} data-testid={`eot-stats-download-${s.key}`}>
                {busy === s.key ? <Loader2 size={14} aria-hidden="true" /> : <Download size={14} aria-hidden="true" />} {s.label} PNG ({s.dims})
              </button>
            ))}
          </div>
          {/* The panel kept for the edit, and whether it is still right
              (Phase 3). The download above always draws from the sources as
              they stand now; this is about the one the episode points at. */}
          <StatsPanelState showId={showId} episode={episode} editorPath={episodeId ? `/episodes/${episodeId}/editor` : null} />
        </>
      )}
      {error && <p className="spx-error" role="alert">{error}</p>}
    </section>
  );
}
