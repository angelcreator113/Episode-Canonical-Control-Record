/**
 * Stats Panel setup, on the show's Overlays page (Plan B2, Evoni
 * 2026-12-01). The one place the panel's artwork is chosen, its numbers are
 * placed, and its designation is cleared.
 *
 * Before this, "Use as stats panel" sat on every overlay card, so the
 * designation was a property a producer discovered by clicking around. It is
 * now a deliberate setup step with its own section, and the card action is
 * gone.
 *
 * Nothing here is new machinery: the artwork comes from the show's existing
 * overlay library, the boxes are placed in the existing StatsPanelEditor,
 * and saving and clearing both go through the existing
 * PUT /ui-overlays/:showId/stats-panel/:assetId. No upload system, no
 * registry, no second editor.
 *
 * Five states, from the authoritative `stats_panel_designations` inventory
 * the list endpoint reports:
 *
 *   none          nothing designated: a picker over the show's artwork.
 *   one           the master, its preview, its boxes, its review state.
 *   empty library nothing to pick: points at the page's own New overlay.
 *   needs review  the art was replaced under the boxes (issue 3983).
 *   conflict      more than one live designation, which only legacy data can
 *                 be in. Every one is shown, the one episodes actually use is
 *                 marked, and nothing is cleared for the producer.
 *
 * Every designation can have its number boxes edited, including one on a
 * variant or on artwork whose overlay_type is in no registry row (#3993).
 * Those are not among the page's overlay cards, so their row is read on
 * demand from GET /stats-panel/:assetId and the SAME editor opens with the
 * saved boxes. No second editor, and the inventory entry itself never opens
 * one.
 */
import { useState } from 'react';
import { AlertTriangle, Gauge, ImageOff, Loader2, Plus, Trash2 } from 'lucide-react';
import { statsPanelApi } from '../../lib/statsPanel';

/**
 * Which designation the backend would resolve to.
 *
 * findPanel is `ORDER BY updated_at DESC, id DESC LIMIT 1`
 * (statsPanelService, #3992), and `stats_panel_designations` arrives sorted
 * the same way, so the first entry IS the master an episode is generated
 * from -- including when two timestamps are exactly equal, because the id
 * settles it on both sides.
 *
 * There is no ambiguous case left to report. Before #3992 the backend had no
 * tiebreaker, so a tie genuinely could not be resolved from here and this
 * said so; now it can, and saying "undeterminable" would be false. The
 * conflict itself is still shown: more than one live designation is still
 * something the producer should settle, and nothing clears one for them.
 */
export function effectiveMaster(designations = []) {
  const list = (designations || []).filter(Boolean);
  return { master: list.length ? list[0] : null };
}

/**
 * The show's artwork a producer may designate: anything in the library with
 * a live picture, by name.
 *
 * It takes no account of what is already designated, deliberately. The picker
 * is offered only while the show has NO designation -- a show with one has
 * its master's own row instead, and a show with a conflict is offered no new
 * setup action at all, so a second designation cannot be added from here. A
 * filter for already-designated artwork would be a branch nothing could
 * reach, and an unreachable branch claims a protection it does not provide.
 */
export function pickableArtwork(overlays = []) {
  return (overlays || [])
    .filter((o) => o && o.url && o.asset_id)
    .sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));
}

const nameOf = (o) => String(o?.name || o?.id || '').replace(/^UI Overlay:\s*/i, '');

export default function StatsPanelSetup({
  showId, overlays = [], designations = [], editableAssetIds = [], onEdit, onChanged, flash,
}) {
  // Which designations already have a row in hand, not which ones may be
  // edited (#3993): every designation can be edited now.
  //
  // A designation whose asset is one of the show's overlay CARDS can open the
  // editor straight away, because that card row carries the real spot array.
  // One that is not -- a variant, or artwork whose overlay_type matches no
  // registry row -- has its own row read first, on demand, from
  // GET /stats-panel/:assetId. Either way the same editor opens with the same
  // saved boxes; only the number of requests differs.
  //
  // What must never open the editor is the designation INVENTORY entry
  // itself: its `spots` is a count, so the editor would start from [] and the
  // next save would wipe the configuration. That is refused in two places --
  // openOffList below checks the fetched row, and ProductionOverlaysTab's
  // onEdit refuses an inventory-shaped object.
  const editable = new Set(editableAssetIds);
  const [picking, setPicking] = useState(false);
  const [clearing, setClearing] = useState(null);   // the designation awaiting confirmation
  const [busy, setBusy] = useState(false);
  const [loadingEdit, setLoadingEdit] = useState(null);   // asset_id being fetched

  const { master } = effectiveMaster(designations);
  const conflict = designations.length > 1;
  const pickable = pickableArtwork(overlays);

  /**
   * Open the editor for a designation that is not one of the cards (#3993):
   * a variant, or artwork whose overlay_type matches no registry row.
   *
   * The inventory entry cannot open the editor -- its `spots` is a count, and
   * StatsPanelEditor would start from [] and erase the real boxes on save. So
   * the asset's own row is read first, and the editor is handed THAT. If the
   * read fails, the producer is told; the editor is never opened empty.
   */
  const openOffList = async (d) => {
    setLoadingEdit(d.asset_id);
    try {
      const row = await statsPanelApi.asset(showId, d.asset_id);
      if (!row || !Array.isArray(row?.stats_panel?.spots)) {
        // A reply without the real array is a failure, not something to open:
        // saving from it would wipe the configuration.
        throw new Error('The saved number boxes could not be read');
      }
      onEdit?.(row);
    } catch (err) {
      console.error('[StatsPanelSetup] could not load the designation for editing:', err);
      flash?.(err?.response?.data?.error || err?.message || 'Could not open the number positions', 'error');
    } finally {
      setLoadingEdit(null);
    }
  };

  /** Clear one designation. The artwork itself is untouched. */
  const clear = async (d) => {
    setBusy(true);
    try {
      await statsPanelApi.save(showId, d.asset_id, null);
      flash?.('No longer the stats panel');
      // Requirement 6: re-read the authoritative inventory rather than
      // patching a local copy, so a conflict's remaining entries and the
      // effective master are whatever the server now says.
      await onChanged?.();
      setClearing(null);
    } catch (err) {
      console.error('[StatsPanelSetup] clear failed:', err);
      flash?.(err?.response?.data?.error || 'Could not clear the stats panel', 'error');
    } finally {
      setBusy(false);
    }
  };

  const row = (d, { isEffective }) => (
    <li key={d.asset_id} className={`sps-row${isEffective ? ' is-effective' : ''}`} data-testid={`sps-master-${d.asset_id}`}>
      <span className="sps-thumb">
        {d.url ? <img src={d.url} alt={`${nameOf(d)} preview`} /> : <ImageOff size={18} aria-hidden="true" />}
      </span>
      <span className="sps-row-text">
        <strong className="sps-row-name">{nameOf(d)}</strong>
        <span className="sps-row-meta" data-testid={`sps-spots-${d.asset_id}`}>
          {d.spots === 0 ? 'no number boxes yet' : `${d.spots} number box${d.spots === 1 ? '' : 'es'}`}
        </span>
        {isEffective && conflict && (
          <span className="sps-row-tag" data-testid={`sps-effective-${d.asset_id}`}>
            the one episodes use now
          </span>
        )}
        {/* Two different absences, said in different words (Plan B2
            requirement 4). A picture that cannot be drawn is a problem with
            the artwork; a designation missing from the library list is a
            problem with where it can be edited. They can co-occur, so each
            has its own line rather than one standing in for both. */}
        {!d.url && (
          <span className="sps-warn" data-testid={`sps-no-image-${d.asset_id}`}>
            <AlertTriangle size={13} aria-hidden="true" /> this artwork has no usable picture, so no panel can be
            drawn from it until the picture is restored. Its number boxes are kept either way.
          </span>
        )}
        {d.needs_position_review && (
          <span className="sps-warn" data-testid={`sps-review-${d.asset_id}`}>
            <AlertTriangle size={13} aria-hidden="true" /> the art was replaced after these boxes were placed; open and
            save them to confirm their positions
          </span>
        )}
      </span>
      <span className="sps-row-actions">
        {editable.has(d.asset_id) ? (
          <button type="button" className="sol-btn" onClick={() => onEdit?.(d.asset_id)} disabled={busy}
            data-testid={`sps-edit-${d.asset_id}`}>
            <Gauge size={14} aria-hidden="true" /> Number positions
          </button>
        ) : (
          /* Not one of the cards -- a variant, or a type the registry does
             not list. Its boxes are read on demand and the same editor
             opens (#3993); nothing about the artwork changes. */
          <button type="button" className="sol-btn" onClick={() => openOffList(d)}
            disabled={busy || loadingEdit === d.asset_id}
            data-testid={`sps-edit-offlist-${d.asset_id}`}>
            {loadingEdit === d.asset_id
              ? <><Loader2 size={14} className="sol-spin" aria-hidden="true" /> Opening…</>
              : <><Gauge size={14} aria-hidden="true" /> Number positions</>}
          </button>
        )}
        <button type="button" className="sol-btn is-quiet" onClick={() => setClearing(d)} disabled={busy}
          data-testid={`sps-clear-${d.asset_id}`}>
          <Trash2 size={14} aria-hidden="true" /> No longer the stats panel
        </button>
      </span>
    </li>
  );

  return (
    <section className="sol-sec sps" id="sol-stats-panel" aria-labelledby="sps-title" data-testid="sps"
      data-state={conflict ? 'conflict' : designations.length === 1 ? 'configured' : 'none'}>
      <div className="sps-head">
        <h3 id="sps-title" className="sps-title"><Gauge size={16} aria-hidden="true" /> Stats panel</h3>
        <p className="sps-sub">
          The strip of Lala&apos;s numbers the audience sees. Choose the artwork once for the show, place the number
          boxes on it, and every episode&apos;s panel is drawn from them.
        </p>
      </div>

      {/* ── more than one designation: legacy data only ───────────────── */}
      {conflict && (
        <div className="sps-conflict" role="alert" data-testid="sps-conflict">
          <p className="sps-conflict-lead">
            <AlertTriangle size={14} aria-hidden="true" /> This show has {designations.length} pictures marked as the
            stats panel. Only one can be used, and nothing here has chosen for you.
          </p>
          <p className="sps-conflict-note" data-testid="sps-conflict-note">
            Episodes currently use <strong>{nameOf(master)}</strong>. Clear the others to settle it.
          </p>
          <p className="sps-conflict-note">
            Clearing only removes the mark. The picture stays in the library, and so do its number boxes until you
            change them.
          </p>
        </div>
      )}

      {/* ── the designations themselves ───────────────────────────────── */}
      {designations.length > 0 && (
        <ul className="sps-list">
          {designations.map((d) => row(d, { isEffective: master?.asset_id === d.asset_id }))}
        </ul>
      )}

      {/* ── nothing designated yet ────────────────────────────────────── */}
      {designations.length === 0 && !picking && (
        <div className="sps-none" data-testid="sps-none">
          <p>No stats panel yet.</p>
          {pickable.length > 0 ? (
            <button type="button" className="sol-btn is-primary" onClick={() => setPicking(true)} data-testid="sps-choose">
              <Plus size={15} aria-hidden="true" /> Choose the panel artwork
            </button>
          ) : (
            <p className="sps-empty-lib" data-testid="sps-empty-library">
              This show has no artwork to choose from yet. Make or upload a picture with <strong>New overlay</strong>
              {' '}above — 1920 × 220, transparent — then come back and choose it here.
            </p>
          )}
        </div>
      )}

      {/* ── the picker ────────────────────────────────────────────────── */}
      {picking && (
        <div className="sps-picker" data-testid="sps-picker">
          <p className="sps-picker-lead">
            Pick the show&apos;s panel artwork. Nothing is saved until you place the number boxes and save them, so
            closing this leaves the show exactly as it is.
          </p>
          <ul className="sps-pick-list">
            {pickable.map((o) => (
              <li key={o.asset_id}>
                <button type="button" className="sps-pick" onClick={() => { setPicking(false); onEdit?.(o.asset_id); }}
                  data-testid={`sps-pick-${o.id}`}>
                  <span className="sps-thumb"><img src={o.url} alt="" /></span>
                  <span className="sps-pick-name">{nameOf(o)}</span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="sol-btn is-quiet" onClick={() => setPicking(false)} data-testid="sps-pick-cancel">
            Cancel
          </button>
        </div>
      )}

      {/* ── clearing, confirmed ───────────────────────────────────────── */}
      {clearing && (
        <div className="sps-confirm" role="alertdialog" aria-labelledby="sps-confirm-title" data-testid="sps-confirm">
          <h4 id="sps-confirm-title" className="sps-confirm-title">
            Stop using &ldquo;{nameOf(clearing)}&rdquo; as the stats panel?
          </h4>
          <p data-testid="sps-confirm-what">
            {clearing.spots > 0
              ? `Its ${clearing.spots} number box${clearing.spots === 1 ? '' : 'es'} will be removed with the mark, and the episodes' panels cannot be made until another picture is set up.`
              : 'The mark will be removed, and the episodes\' panels cannot be made until another picture is set up.'}
            {' '}The picture itself stays in the library.
          </p>
          <div className="sps-confirm-actions">
            <button type="button" className="sol-btn is-danger" onClick={() => clear(clearing)} disabled={busy}
              data-testid="sps-confirm-yes">
              {busy ? <Loader2 size={14} className="sol-spin" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />}
              {' '}Yes, clear it
            </button>
            <button type="button" className="sol-btn is-quiet" onClick={() => setClearing(null)} disabled={busy}
              data-testid="sps-confirm-no">
              Keep it
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
