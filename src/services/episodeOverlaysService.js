'use strict';

/**
 * The episode's on-screen pieces, in one place (P15, Evoni 2026-09-30;
 * docs/EVENT_EPISODE_FLOW.md §8(w)).
 *
 * Production's Overlays tab lists every on-screen piece the episode owns:
 * the title overlay and the full-screen framed card (P11 as amended), the
 * event's invitation (P10) and its shopping list and career plan. The
 * task-list overlay (P14) is retired (Evoni, 2026-10-07: "retire the ai
 * made task list overlay"); the shopping list took its place. Each piece
 * carries its preview, its status (approved, outdated, not made), the beat
 * it is placed on, and the cost of its paid action. This service only
 * reads; each piece's actions stay with its own service and route.
 *
 * Status:
 *   - not_made  — no current piece;
 *   - outdated  — made for content that has since changed (the title, a
 *                 document); the invitation has no saved outdated state;
 *   - approved  — made for the current, approved content.
 * Placed beat: the piece's live timeline_placements row (episodeBeatPlacement
 * writes beat_number/beat_name into its properties); null when not placed.
 * Overlays are kept off beats for now (episodeBeatPlacement, Evoni
 * 2026-10-07); placements made before still show.
 *
 * The event's shopping list and career plan are pieces too (Evoni,
 * 2026-10-07: "add the document overlays to the episode's list"): each is
 * drawn as an image when approved (eventDocumentOverlayService), approved
 * while its overlay matches the approved version, outdated once edited,
 * not made until then. Listed only when an event started the episode.
 */

const imageGen = require('./imageGenerationService');
const { getTitleCardState } = require('./episodeTitleCardService');
const { TITLE_OVERLAY_BEAT } = require('./episodeTitleOverlayService');
const { loadEpisodeInvitationOverlay, INVITATION_BEAT } = require('./episodeInvitationOverlayService');
const { readDocuments } = require('./eventDocumentsService');
const { overlayState } = require('./eventDocumentOverlayService');

// The invitation's background is generated with these options
// (invitationGeneratorService INVITATION_IMAGE_OPTIONS); its regenerate is priced from them.
const INVITATION_OPTIONS = Object.freeze({ size: 'portrait', quality: 'hd', useCase: 'invitation' });

const STATUSES = Object.freeze(['approved', 'outdated', 'not_made']);

function estimateInvitation() {
  const e = imageGen.estimateGenerationCost(INVITATION_OPTIONS);
  return { usd: e.usd, priced: e.priced, unit: e.unit, units: e.units, model: e.model };
}

/** approved / outdated / not_made for a piece with an image and an outdated flag. */
function pieceStatus(made, outdated) {
  if (!made) return 'not_made';
  return outdated ? 'outdated' : 'approved';
}

/** A placement row's beat, or null. */
function placedBeat(placement) {
  if (!placement) return null;
  const props = placement.properties || {};
  const number = props.beat_number == null ? null : Number(props.beat_number);
  return {
    number: Number.isFinite(number) ? number : null,
    name: props.beat_name || null,
    anchor: props.anchor || (placement.scene_id ? 'scene' : null),
    label: placement.label || null,
  };
}

/**
 * The pieces, from the states each service already returns (pure): the
 * episode's title overlay, framed card and invitation, then the event's two
 * documents (documentPieces).
 * @param {object} input
 * @param {object} input.title       — getTitleCardState (with overlay, overlay_offer)
 * @param {object|null} input.invitation — loadEpisodeInvitationOverlay, or null
 * @param {object|null} input.event  — the event that started the episode {id, show_id, name, canon_consequences}
 * @param {object} input.placements  — { [asset_id]: timeline_placements row }
 * @param {object} input.estimates   — { invitation } image estimate
 */
/**
 * What kind of claim this episode has on a piece (Evoni, 2026-11-29). It says
 * nothing about whether the piece is made -- that is `status` -- and nothing
 * about whether the script asks for it, which is the readiness board's own
 * answer from the script and must not be restated here.
 *
 *   format           the 14-beat format calls for it in every episode that
 *                    can have it: the title lettering (beat 1) and, when an
 *                    event started the episode, its invitation (beat 5).
 *   optional         the producer may choose it; nothing asks for it. The
 *                    full-screen title card is the only one today: no beat
 *                    names it, and titleChip already treats it as an
 *                    alternative to the lettering rather than an addition.
 *   not_applicable   this episode cannot have it at all. An invitation with
 *                    no event is the case: there is no event to invite her
 *                    to, so it can never be made.
 *
 * Why it exists: counting an optional piece that was never made, or a piece
 * the episode cannot have, left those episodes reading "one still needed"
 * for ever, with no action that could ever satisfy it.
 */
const REQUIREMENT = Object.freeze({ FORMAT: 'format', OPTIONAL: 'optional', NOT_APPLICABLE: 'not_applicable' });

function overlayPieces({ title, invitation, event, placements = {}, estimates = {}, lookTotals = {} }) {
  const beatOf = (assetId) => (assetId ? placedBeat(placements[assetId]) : null);
  const overlay = title?.overlay || null;
  const card = title?.card || null;

  const titleOverlay = {
    key: 'title_overlay',
    label: 'Title overlay',
    requirement: REQUIREMENT.FORMAT,
    status: pieceStatus(Boolean(overlay?.asset_id), overlay?.outdated),
    image_url: overlay?.image_url || null,
    asset_id: overlay?.asset_id || null,
    made_for: overlay?.designed_for || null,
    beat: beatOf(overlay?.asset_id),
    expected_beat: TITLE_OVERLAY_BEAT ? { number: TITLE_OVERLAY_BEAT.number, name: TITLE_OVERLAY_BEAT.name } : null,
    cost: {
      free: 'Lettering styles and the backing band cost nothing.',
      paid: title?.overlay_offer?.offered ? { action: 'Decorative flourish', estimate: title.overlay_offer.flourish_estimate || null } : null,
    },
    needs_title_approval: !title?.approved,
  };

  const framedCard = {
    key: 'framed_card',
    // Optional, and its artwork is untouched by that: the key, the
    // UI.OVERLAY.EPISODE_TITLE role and every approved card stay as they are.
    requirement: REQUIREMENT.OPTIONAL,
    // The label says it is optional, because the page renders this string
    // as the card's title. The key and the UI.OVERLAY.EPISODE_TITLE role are
    // deliberately unchanged, so no artwork moves.
    label: 'Full-screen title card (optional)',
    status: pieceStatus(Boolean(card?.asset_id), card?.outdated),
    image_url: card?.image_url || null,
    asset_id: card?.asset_id || null,
    made_for: card?.designed_for || null,
    beat: beatOf(card?.asset_id),
    cost: {
      paid: title?.offer?.offered
        ? { action: title.offer.kind === 'redesign' ? 'Redesign the card' : 'Design the card', estimate: title.offer.estimate || null }
        : null,
    },
    needs_title_approval: !title?.approved,
  };

  const invitationPiece = {
    key: 'invitation',
    // With no event there is nothing to be invited to, so this episode can
    // never make one; it is not a gap the producer can close.
    requirement: event ? REQUIREMENT.FORMAT : REQUIREMENT.NOT_APPLICABLE,
    label: 'Invitation',
    status: pieceStatus(Boolean(invitation?.id), false),
    image_url: invitation?.url || null,
    asset_id: invitation?.id || null,
    beat: beatOf(invitation?.id),
    expected_beat: INVITATION_BEAT ? { number: INVITATION_BEAT.number, name: INVITATION_BEAT.name } : null,
    event: event ? { id: event.id, show_id: event.show_id, name: event.name } : null,
    cost: {
      paid: event ? { action: invitation ? 'Regenerate the invitation' : 'Generate the invitation', estimate: estimates.invitation || null } : null,
    },
  };

  return [titleOverlay, framedCard, invitationPiece, ...documentPieces(event, lookTotals, beatOf)];
}

// The offer letter is on beat 5, directly after the invitation (Evoni,
// 2026-10-24; eventDocumentsService.syncOfferLetterPlacement); the
// shopping list has no beat.
const DOCUMENT_PIECES = Object.freeze([
  { type: 'shopping_list', key: 'shopping_list_doc', label: 'Shopping list', beatNumber: null },
  { type: 'offer_letter', key: 'offer_letter_doc', label: 'Offer letter', beatNumber: 5 },
]);
const DOC_STATUS = Object.freeze({ current: 'approved', outdated: 'outdated', not_made: 'not_made' });

/**
 * The event's documents as pieces: made (free) on approval in the Event
 * Package. lookTotals.shopping_list: the list's total with the look as it is
 * now; a shopping list drawn with another total reads outdated. Pure.
 */
function documentPieces(event, lookTotals = {}, beatOf = () => null) {
  if (!event?.id) return [];
  const docs = readDocuments(event);
  const { CANONICAL_BEATS } = require('../constants/canonicalBeats');
  const { isOfferEvent } = require('./offerLetterService');
  return DOCUMENT_PIECES.filter(({ type }) => type !== 'offer_letter' || isOfferEvent(event)).map(({ type, key, label, beatNumber }) => {
    const doc = docs[type];
    const expected = beatNumber ? CANONICAL_BEATS.find((b) => b.number === beatNumber) : null;
    return {
      key,
      label,
      // documentPieces is reached only with an event, and the offer letter
      // only for an offer event, so a document that is here does apply.
      requirement: REQUIREMENT.FORMAT,
      status: DOC_STATUS[overlayState(doc, lookTotals[type] ?? null)],
      image_url: doc?.overlay?.url || null,
      asset_id: doc?.overlay?.asset_id || null,
      beat: beatOf(doc?.overlay?.asset_id),
      ...(expected ? { expected_beat: { number: expected.number, name: expected.name } } : {}),
      document: { type, status: doc?.status || null, version: doc?.version || null },
      event: { id: event.id, show_id: event.show_id, name: event.name },
      cost: { free: 'Drawn when the document is approved; costs nothing.' },
    };
  });
}

/**
 * The banner's title chip (P15): the title overlay's status, else the framed
 * card's when only the card was made; not_made when neither exists. Pure.
 */
function titleChip(pieces) {
  const overlay = pieces.find((p) => p.key === 'title_overlay');
  const card = pieces.find((p) => p.key === 'framed_card');
  const lead = overlay?.status !== 'not_made' ? overlay : (card?.status !== 'not_made' ? card : overlay);
  return { status: lead?.status || 'not_made', piece: lead?.key || 'title_overlay' };
}

async function loadEpisodeRow(sequelize, episodeId) {
  const [ep] = await sequelize.query(
    'SELECT id, show_id, title FROM episodes WHERE id = :episodeId AND deleted_at IS NULL LIMIT 1',
    { replacements: { episodeId }, type: sequelize.QueryTypes.SELECT }
  );
  return ep || null;
}

async function loadAnchorEvent(sequelize, episodeId) {
  const [event] = await sequelize.query(
    `SELECT id, show_id, name, canon_consequences, outfit_pieces, used_in_episode_id, deal_type, deal_components, appearance_required FROM world_events
      WHERE id = ${require('../utils/episodeEventSql').EPISODE_EVENT_ID_SQL}`,
    { replacements: { episodeId }, type: sequelize.QueryTypes.SELECT }
  );
  return event || null;
}

async function loadPlacements(sequelize, episodeId, assetIds) {
  const ids = assetIds.filter(Boolean);
  if (ids.length === 0) return {};
  let rows;
  try {
    rows = await sequelize.query(
      `SELECT asset_id, scene_id, label, properties FROM timeline_placements
        WHERE episode_id = :episodeId AND asset_id IN (:ids) AND deleted_at IS NULL
        ORDER BY created_at DESC`,
      { replacements: { episodeId, ids }, type: sequelize.QueryTypes.SELECT }
    );
  } catch (err) {
    // The pieces still list without their beats (e.g. a database without the
    // table, which only a dead migration tree creates).
    console.error('[episodeOverlays] placements read failed; beats not shown:', err.message);
    return {};
  }
  const byAsset = {};
  for (const row of rows) {
    if (byAsset[row.asset_id]) continue;
    let properties = row.properties;
    if (typeof properties === 'string') {
      try { properties = JSON.parse(properties); } catch (err) {
        console.error('[episodeOverlays] placement properties parse failed:', err.message);
        properties = {};
      }
    }
    byAsset[row.asset_id] = { ...row, properties: properties || {} };
  }
  return byAsset;
}

/** The event's saved outfit as a list (the column may come back as text). */
function outfitPiecesOf(event) {
  const raw = event?.outfit_pieces;
  if (typeof raw !== 'string') return Array.isArray(raw) ? raw : [];
  try { return JSON.parse(raw); } catch (err) {
    console.error('[episodeOverlays] outfit_pieces parse failed:', err.message);
    return [];
  }
}

/**
 * The shopping list's total with the look as it is now, for an approved list
 * whose overlay recorded the total it was drawn with; {} otherwise.
 */
async function shoppingListTotals(sequelize, event) {
  const doc = event ? readDocuments(event).shopping_list : null;
  if (!doc?.overlay?.url || doc.overlay.look_total == null) return {};
  const { shoppingListContext, shoppingLines } = require('./eventDocumentOverlayService');
  const { look } = await shoppingListContext(sequelize, { ...event, outfit_pieces: outfitPiecesOf(event) });
  return look ? { shopping_list: shoppingLines(doc, look.pieces).total } : {};
}

/**
 * The wardrobe pieces approved for the episode as overlays (Evoni,
 * 2026-10-09: "The wardrobe pieces that's approved for the episode should
 * also become overlays"; Task #2791): one per piece of the look locked in
 * the styling game (episode_wardrobe approved, as Finalize charges it), its
 * picture the background-removed image when there is one. The key names it
 * in a script's UI line, [UI:DISPLAY look_gold_drops]. Pure.
 */
function lookOverlayPieces(rows = []) {
  const used = new Set();
  return rows.map((r) => {
    const base = `look_${String(r.name || 'piece').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'piece'}`;
    let key = base;
    for (let n = 2; used.has(key); n += 1) key = `${base}_${n}`;
    used.add(key);
    return {
      key,
      label: r.name || 'Wardrobe piece',
      category: r.clothing_category || null,
      wardrobe_id: r.id,
      image_url: r.s3_url_processed || r.s3_url_regenerated || r.s3_url || r.thumbnail_url || null,
    };
  });
}

async function loadLookOverlays(sequelize, episodeId) {
  try {
    const rows = await sequelize.query(
      `SELECT w.id, w.name, w.clothing_category, w.s3_url_processed, w.s3_url_regenerated, w.s3_url, w.thumbnail_url
         FROM episode_wardrobe ew JOIN wardrobe w ON w.id = ew.wardrobe_id
        WHERE ew.episode_id = :episodeId AND ew.deleted_at IS NULL AND ew.approval_status = 'approved'
          AND w.deleted_at IS NULL AND w.parent_item_id IS NULL
        ORDER BY ew.created_at ASC, w.id ASC`,
      { replacements: { episodeId }, type: sequelize.QueryTypes.SELECT }
    );
    return lookOverlayPieces(rows);
  } catch (err) {
    // The other overlays still list without the look's pieces.
    console.error('[episodeOverlays] look pieces read failed; not shown:', err.message);
    return [];
  }
}

/** GET /episodes/:id/overlays. null when the episode does not exist. */
async function getEpisodeOverlays(models, episodeId) {
  const { sequelize } = models;
  const ep = await loadEpisodeRow(sequelize, episodeId);
  if (!ep) return null;
  const [title, invitation, event, wardrobe] = await Promise.all([
    getTitleCardState(models, episodeId),
    loadEpisodeInvitationOverlay(sequelize, { showId: ep.show_id, episodeId }),
    loadAnchorEvent(sequelize, episodeId),
    loadLookOverlays(sequelize, episodeId),
  ]);
  const placements = await loadPlacements(sequelize, episodeId, [
    title?.overlay?.asset_id, title?.card?.asset_id, invitation?.id,
    event ? readDocuments(event).offer_letter?.overlay?.asset_id : null,
  ]);
  const pieces = overlayPieces({
    title, invitation, event, placements,
    estimates: { invitation: estimateInvitation() },
    lookTotals: await shoppingListTotals(sequelize, event),
  });
  return {
    episode_id: ep.id,
    show_id: ep.show_id,
    title: { text: ep.title || '', approved: Boolean(title?.approved) },
    pieces,
    // The look's approved pieces, each an overlay (Task #2791).
    wardrobe,
    title_chip: titleChip(pieces),
    // The event its documents come from (the redesigned tab, 2026-10-07).
    event: event ? { id: event.id, show_id: event.show_id || ep.show_id, name: event.name || null } : null,
  };
}

module.exports = {
  STATUSES,
  INVITATION_OPTIONS,
  estimateInvitation,
  pieceStatus,
  placedBeat,
  overlayPieces,
  documentPieces,
  lookOverlayPieces,
  titleChip,
  REQUIREMENT,
  getEpisodeOverlays,
};
