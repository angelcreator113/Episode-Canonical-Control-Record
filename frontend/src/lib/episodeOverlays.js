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

/**
 * Does a piece ask the producer for something? (Plan A, Evoni 2026-11-30,
 * approved behaviours 3 and 4.)
 *
 * The two cases are deliberately different, because "not made" and "out of
 * date" are not the same claim on the producer's attention:
 *
 *   outdated         always asks. Someone made this and the episode moved
 *                    past it; that is real work waiting, whether the piece
 *                    was required or chosen. It is also why an optional
 *                    outdated piece still counts in the inventory above.
 *   not made         asks only if the piece is required. A card nobody made
 *                    is not a gap (pieceCounts says the same), so it must
 *                    never pull a section open -- behaviour 4.
 *   not_applicable   never asks: the episode cannot have it.
 *
 * A piece with no `requirement` is treated as required, matching pieceCounts.
 */
export function pieceAttention(piece) {
  if (!piece || piece.requirement === 'not_applicable') return false;
  if (piece.status === 'outdated') return true;
  if (piece.status === 'approved') return false;
  // Not made, or a status this client does not know.
  return piece.requirement !== 'optional';
}

/** The episode's document pieces, in the pieces' own order. */
export function documentPieces(pieces = []) {
  return (pieces || []).filter((p) => p && DOCUMENT_KEYS.includes(p.key));
}

/**
 * Should the documents section be open on its own account? True when any
 * document piece asks for something. An episode with no event has no
 * document pieces at all and no work to do here, so it stays closed and its
 * own note says why.
 */
export function documentsAttention(pieces = []) {
  return documentPieces(pieces).some(pieceAttention);
}

/**
 * Should Lala's look be open on its own account? The look is informational --
 * nothing here is made or approved on this tab -- so it asks for attention
 * only when it is incomplete: no approved pieces yet (the producer has not
 * locked the look), or a piece whose Producer Mode image has not been made,
 * which is the one thing that would leave the Script tab with nothing to put
 * on screen.
 */
export function lookAttention(wardrobe = []) {
  const list = (wardrobe || []).filter(Boolean);
  if (!list.length) return true;
  return list.some((w) => !w.image_url);
}

/**
 * What a section's automatic state depends on, as one string (behaviour 5).
 *
 * The producer's manual collapse is kept while this is unchanged and dropped
 * when it moves, which is what "unless the underlying requirement materially
 * changes" means in practice: closing the documents section and then having
 * an invitation go out of date re-opens it, while closing it and switching
 * size, re-reading the page or watching an unrelated count tick does not.
 * Only the facts the rules above read are in it -- a piece's label, preview
 * URL or cost moving is not a change in what is being asked for.
 */
export function sectionSignature(pieces = [], wardrobe = []) {
  const docs = documentPieces(pieces).map((p) => `${p.key}:${p.status || '?'}:${p.requirement || '?'}`);
  const look = (wardrobe || []).filter(Boolean).map((w) => `${w.key}:${w.image_url ? 'img' : 'none'}`);
  return JSON.stringify({ docs, look });
}
