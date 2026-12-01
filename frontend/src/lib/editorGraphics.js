/**
 * The pictures the editor offers for placing (Gate 2b PR 1b; Evoni,
 * 2026-11-28): the episode's own on-screen pieces and the show's reusable
 * overlay images, each from the list that already owns it.
 *
 *   GET /episodes/:id/overlays        the title overlay, the framed card,
 *                                     the invitation and the event's
 *                                     documents (episodeOverlaysService)
 *   GET /ui-overlays/:showId?episode_id=   the Phone Hub's screens and
 *                                     icons, with this episode's overrides
 *                                     already merged in (phoneOverlays)
 *   GET .../stats-panel/episode/:id/state  the episode's current generated
 *                                     stats panel (Phase 3, statsPanelService)
 *
 * Nothing is uploaded, generated or designed here, and no list is invented:
 * the Phone Hub stays the owner of phone design and content, Production ›
 * Overlays stays the owner of the episode's pieces, and the Stats Panel stays
 * the owner of its own generation. Each source is read from the list that
 * already owns it and composed here; none of them is managed from here.
 *
 * Two rules the lists make necessary:
 *   - the same picture can arrive from both (an episode's title overlay is
 *     itself a UI_OVERLAY row), so entries are deduped by `asset_id`, the
 *     first list winning the label it is named by;
 *   - an overlay's variants are pictures too, so each is offered beside its
 *     main image.
 *
 * This is a CATALOGUE for discovery. What is already placed on the timeline
 * is resolved by GET /edit/sources (`images`), which answers for pictures
 * no catalogue shows — a show screen an episode override replaced, say.
 */

/** A picture a producer can place: { asset_id, url, label, meta }. */
const entry = (assetId, url, label, meta) => ({ asset_id: String(assetId), url: url || null, label: label || 'Graphic', meta });

/** The episode's own pieces, in the order the overlays tab lists them. */
export function episodePieceGraphics(pieces = []) {
  return (pieces || [])
    .filter((p) => p && p.asset_id && p.status !== 'not_made')
    .map((p) => entry(p.asset_id, p.image_url, p.label || 'Overlay', p.status === 'outdated' ? 'Episode · outdated' : 'Episode'));
}

/**
 * The show's overlay images: each screen's main picture and its variants.
 * `is_episode_override` marks a screen this episode has its own version of,
 * which the list has already resolved for us.
 */
export function showOverlayGraphics(overlays = []) {
  const out = [];
  for (const o of overlays || []) {
    if (!o) continue;
    const scope = o.is_episode_override ? 'Episode override' : 'Show';
    const kind = o.category === 'phone_icon' ? 'icon' : 'screen';
    if (o.asset_id) out.push(entry(o.asset_id, o.url, o.name || o.id, `${scope} · phone ${kind}`));
    for (const v of o.variants || []) {
      if (v && v.asset_id && v.asset_id !== o.asset_id) {
        out.push(entry(v.asset_id, v.url, `${o.name || o.id} · ${v.variant_label || 'Variant'}`, `${scope} · phone ${kind}`));
      }
    }
  }
  return out;
}

/**
 * The episode's generated stats panel (Phase 3; Evoni, 2026-11-30), from the
 * state its own endpoint already answers:
 *
 *   GET /ui-overlays/:showId/stats-panel/episode/:episodeId/state
 *     → { state: 'missing' | 'current' | 'outdated', panel: { asset_id, url } | null }
 *
 * Not a third list to manage: one more source into this same catalogue,
 * fetched beside the other two and deduped with them. The panel is
 * deliberately NOT routed through the episode's pieces, because those are the
 * fixed Episode Overlays artwork inventory and the stats panel is counted by
 * its own system, not that one (episodeOverlays.artworkInventory).
 *
 * Only the episode's CURRENT panel is offered: the state follows the
 * episode's pointer, so an older panel kept because editing work still uses
 * it is never put forward as the one to place. It stays resolvable where it
 * is already placed, which is GET /edit/sources' job, not a catalogue's.
 *
 * `missing` and a state that could not be read both give no entry — there is
 * nothing to place either way. The difference between them matters to the
 * producer, not to this list, and is told in the Stats Panel's own panel.
 */
export function statsPanelGraphics(state) {
  const panel = state && state.panel;
  if (!panel || !panel.asset_id || !panel.url) return [];
  const outdated = state.state === 'outdated';
  // The catalogue is where a panel gets picked up and placed, so it must not
  // offer source freshness as approval (Evoni, 2026-12-01, requirement 5).
  // An unreviewed panel is still listed and still placeable -- nothing is
  // blocked -- but it says what it is.
  const unreviewed = state.positions_reviewed === false;
  const note = outdated ? 'Episode · stats panel · outdated'
    : unreviewed ? 'Episode · stats panel · number positions not checked'
      : 'Episode · stats panel';
  return [entry(panel.asset_id, panel.url, 'Stats panel',
    outdated && unreviewed ? `${note} · number positions not checked` : note)];
}

/**
 * The catalogue: the episode's pieces first, then its stats panel, then the
 * show's images, each picture once. A picture with no image address is left
 * out — there is nothing to place or to draw.
 */
export function graphicsCatalogue({ pieces = [], overlays = [], statsPanel = null } = {}) {
  const seen = new Set();
  const out = [];
  for (const g of [...episodePieceGraphics(pieces), ...statsPanelGraphics(statsPanel), ...showOverlayGraphics(overlays)]) {
    if (!g.url || seen.has(g.asset_id)) continue;
    seen.add(g.asset_id);
    out.push(g);
  }
  return out;
}
