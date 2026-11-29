/**
 * Production → Overlays as Evoni's Episode mock draws it (2026-10-06): a
 * preview with "Add an overlay", then the episode's overlays, each row its
 * kind, what it shows, and Edit or Add; rows still needed are dashed. Kept
 * off beats for now (Evoni, 2026-10-07), so the rows carry no beat.
 *
 * The pieces are GET /episodes/:id/overlays (episodeOverlaysService): the
 * title overlay, the framed card, the invitation and the event's shopping
 * list and offer letter (drawn when approved, Evoni 2026-10-07; the offer
 * letter, deal events only, replaced the career plan on 2026-10-24), each
 * approved, outdated or not made.
 */

const KIND = {
  title_overlay: 'Title',
  framed_card: 'Title card',
  invitation: 'Document',
  shopping_list_doc: 'Document',
  offer_letter_doc: 'Document',
};

// What each piece shows, in the mock's words.
const TEXT = {
  title_overlay: 'The episode title',
  framed_card: 'Full-screen title card (optional)',
  invitation: 'Invitation, full screen',
  shopping_list_doc: 'Shopping list',
  offer_letter_doc: 'Offer letter',
};

/** The pieces drawn from the event's documents (made in In-world documents). */
export const DOCUMENT_KEYS = Object.freeze(['invitation', 'shopping_list_doc', 'offer_letter_doc']);

/** A piece is still needed until it is approved (not made, or outdated). */
export function pieceNeeded(piece) {
  return piece?.status !== 'approved';
}

/**
 * Does this piece belong in the artwork inventory count? (Evoni, 2026-11-29.)
 *
 * The count says how much of the artwork this episode can have is made. It is
 * not a production-completion check: the script's own demands are the
 * readiness board's answer, and the phone, the PIP and the stats panel belong
 * to their own systems and are not artwork pieces at all.
 *
 *   format          always counted.
 *   optional        counted only once it exists. A card someone made is real
 *                   work and stays visible, outdated included, so it can be
 *                   brought up to date; a card nobody made is not a gap.
 *   not_applicable  never counted -- the episode cannot have it, so counting
 *                   it would ask for something no action could supply.
 *
 * A piece with no requirement (an older response, or a client reading a
 * server that predates the field) counts, which is what the page did before.
 */
export function pieceCounts(piece) {
  if (!piece) return false;
  if (piece.requirement === 'not_applicable') return false;
  if (piece.requirement === 'optional') return Boolean(piece.status && piece.status !== 'not_made');
  return true;
}

/** The inventory: how many applicable pieces there are, and how many are made. */
export function artworkInventory(pieces = []) {
  const counted = (pieces || []).filter(pieceCounts);
  return { total: counted.length, made: counted.filter((p) => !pieceNeeded(p)).length };
}

/**
 * The rows of "The episode's overlays": one per piece, in the pieces'
 * order, with its kind, what it shows and its action. No beats (Evoni,
 * 2026-10-07: "none of the overlays should be beats for now").
 */
export function overlayRows(pieces = []) {
  return (pieces || []).filter(Boolean).map((p) => {
    const note = p.status === 'outdated' ? ' (outdated)' : p.status === 'not_made' ? ' (not made yet)' : '';
    return {
      key: p.key,
      kind: KIND[p.key] || 'Overlay',
      text: `${TEXT[p.key] || p.label}${note}`,
      needed: pieceNeeded(p),
      requirement: p.requirement || null,
      counts: pieceCounts(p),
      action: p.status === 'approved' ? 'Edit' : p.status === 'outdated' ? 'Update' : 'Add',
    };
  });
}

/** The piece the preview shows: the chosen one, else the first with an image. */
export function previewPiece(pieces = [], chosenKey = null) {
  const list = (pieces || []).filter(Boolean);
  return list.find((p) => p.key === chosenKey && p.image_url)
    || list.find((p) => p.image_url)
    || null;
}
