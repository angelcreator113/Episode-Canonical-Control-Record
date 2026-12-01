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
 *                 be in. Every one is shown; none is chosen.
 */
import { useState } from 'react';
import { AlertTriangle, Gauge, ImageOff, Loader2, Plus, Trash2 } from 'lucide-react';
import { statsPanelApi } from '../../lib/statsPanel';

/**
 * Which designation the backend would resolve to, and whether that can be
 * said at all.
 *
 * findPanel orders by `updated_at DESC LIMIT 1` with no tiebreaker
 * (statsPanelService, traced in issue 3992), so two designations sharing an
 * `updated_at` are ordered arbitrarily by PostgreSQL: the winner is not
 * determined, not merely hard to guess. On a tie this says so instead of
 * naming one, because naming one would be a guess presented as a fact.
 */
export function effectiveMaster(designations = []) {
  const list = (designations || []).filter(Boolean);
  if (!list.length) return { master: null, ambiguous: false };
  if (list.length === 1) return { master: list[0], ambiguous: false };
  const tie = String(list[0].updated_at || '') === String(list[1].updated_at || '');
  return { master: tie ? null : list[0], ambiguous: tie };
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
  // Which designations can have their boxes edited here: the ones whose asset
  // is in the show's overlay list, because that row carries the actual spots.
  // The inventory reports only a COUNT, so a designation sitting on a variant
  // or on artwork whose type is in no registry row has no spots to hand the
  // editor -- opening it would save an empty list and wipe the boxes. Such a
  // row is shown and can be cleared, and says why it cannot be edited here.
  const editable = new Set(editableAssetIds);
  const [picking, setPicking] = useState(false);
  const [clearing, setClearing] = useState(null);   // the designation awaiting confirmation
  const [busy, setBusy] = useState(false);

  const { master, ambiguous } = effectiveMaster(designations);
  const conflict = designations.length > 1;
  const pickable = pickableArtwork(overlays);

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
          <span className="sps-row-meta" data-testid={`sps-not-editable-${d.asset_id}`}>
            this picture is not one of the library cards above, so its number boxes cannot be changed on this screen.
            They are kept exactly as they are, and it is still the show&apos;s panel. There is nowhere else in the app
            that edits them today (noted as a follow-up); nothing needs doing unless you want to change them.
          </span>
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
          {ambiguous ? (
            <p className="sps-warn" data-testid="sps-ambiguous">
              Both were last changed at the same moment, so which one an episode uses cannot be told from here. Clear
              the ones you do not want; the one left is the one that will be used.
            </p>
          ) : (
            <p className="sps-conflict-note" data-testid="sps-conflict-note">
              Episodes currently use <strong>{nameOf(master)}</strong>, the most recently changed. Clear the others to
              settle it.
            </p>
          )}
          <p className="sps-conflict-note">
            Clearing only removes the mark. The picture stays in the library, and so do its number boxes until you
            change them.
          </p>
        </div>
      )}

      {/* ── the designations themselves ───────────────────────────────── */}
      {designations.length > 0 && (
        <ul className="sps-list">
          {designations.map((d) => row(d, { isEffective: !ambiguous && master?.asset_id === d.asset_id }))}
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
