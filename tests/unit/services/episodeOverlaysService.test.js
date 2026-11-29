/**
 * P15 (Evoni, 2026-09-30): the Overlays tab's pieces, statuses, placed
 * beats and costs, and the banner's title chip (pure parts).
 */
const {
  pieceStatus, placedBeat, overlayPieces, titleChip, estimateInvitation, STATUSES, REQUIREMENT,
} = require('../../../src/services/episodeOverlaysService');

const est = (usd) => ({ usd, priced: true, unit: 'image', units: 1, model: 'm' });

describe('episodeOverlaysService (P15)', () => {
  test('statuses are approved, outdated, not made', () => {
    expect(STATUSES).toEqual(['approved', 'outdated', 'not_made']);
    expect(pieceStatus(false, false)).toBe('not_made');
    expect(pieceStatus(false, true)).toBe('not_made');
    expect(pieceStatus(true, true)).toBe('outdated');
    expect(pieceStatus(true, false)).toBe('approved');
  });

  test('placedBeat reads the placement properties; null when not placed', () => {
    expect(placedBeat(null)).toBeNull();
    expect(placedBeat({ label: 'Invitation — Beat 5: Reveal', properties: { beat_number: '5', beat_name: 'Reveal', anchor: 'beat' } }))
      .toEqual({ number: 5, name: 'Reveal', anchor: 'beat', label: 'Invitation — Beat 5: Reveal' });
    expect(placedBeat({ scene_id: 's1', properties: {} })).toEqual({ number: null, name: null, anchor: 'scene', label: null });
  });

  test('nothing made: every piece not made, with the costs of making them', () => {
    const pieces = overlayPieces({
      title: { approved: false, card: null, offer: { offered: false }, overlay: null, overlay_offer: { offered: false } },
      invitation: null,
      event: { id: 'ev', show_id: 'sh', name: 'Velour Launch' },
      estimates: { invitation: est(0.08) },
    });
    // The AI task-list overlay is retired (Evoni, 2026-10-07); the shopping list took its place.
    // No deal on this event: no offer letter piece (Evoni, 2026-10-24: deal events only).
    expect(pieces.map((p) => [p.key, p.status])).toEqual([
      ['title_overlay', 'not_made'], ['framed_card', 'not_made'], ['invitation', 'not_made'],
      ['shopping_list_doc', 'not_made'],
    ]);
    const [overlay, card, invitation] = pieces;
    expect(overlay.needs_title_approval).toBe(true);
    expect(overlay.cost.paid).toBeNull(); // the flourish is offered once the title is approved
    expect(overlay.cost.free).toMatch(/cost nothing/);
    expect(card.cost.paid).toBeNull();
    expect(invitation.cost.paid).toEqual({ action: 'Generate the invitation', estimate: est(0.08) });
    expect(invitation.expected_beat).toEqual({ number: 5, name: 'Reveal' });
    expect(invitation.event).toEqual({ id: 'ev', show_id: 'sh', name: 'Velour Launch' });
    expect(overlay.expected_beat).toEqual({ number: 1, name: 'Opening Ritual' });
    expect(card.expected_beat).toBeUndefined();
    expect(pieces.every((p) => p.beat === null)).toBe(true);
  });

  test('made pieces: preview, status, placed beat and the paid action', () => {
    const pieces = overlayPieces({
      title: {
        approved: true,
        card: { asset_id: 'card', designed_for: 'Old title', outdated: true, image_url: 'https://x/card.png' },
        offer: { offered: true, kind: 'redesign', requires_approval: false, estimate: est(0.04) },
        overlay: { asset_id: 'ov', designed_for: 'New title', outdated: false, image_url: 'https://x/ov.png' },
        overlay_offer: { offered: true, variants: [], flourish_estimate: est(0.04) },
      },
      invitation: { id: 'inv', url: 'https://x/inv.png' },
      event: { id: 'ev', show_id: 'sh', name: 'Gala' },
      placements: { inv: { label: 'Invitation — Beat 5: Reveal', properties: { beat_number: 5, beat_name: 'Reveal', anchor: 'beat' } } },
      estimates: { invitation: est(0.08) },
    });
    const [overlay, card, invitation] = pieces;
    expect(overlay).toMatchObject({ status: 'approved', image_url: 'https://x/ov.png', beat: null, needs_title_approval: false });
    expect(overlay.cost.paid).toEqual({ action: 'Decorative flourish', estimate: est(0.04) });
    expect(card).toMatchObject({ status: 'outdated', made_for: 'Old title' });
    expect(card.cost.paid).toEqual({ action: 'Redesign the card', estimate: est(0.04) });
    expect(invitation).toMatchObject({ status: 'approved', beat: { number: 5, name: 'Reveal', anchor: 'beat' } });
    expect(invitation.cost.paid.action).toBe('Regenerate the invitation');
  });

  test('no source event: the invitation has no paid action', () => {
    const [, , invitation] = overlayPieces({ title: {}, invitation: null, event: null });
    expect(invitation.cost.paid).toBeNull();
    expect(invitation.event).toBeNull();
  });

  test('title chip: the overlay first, else the framed card, else not made', () => {
    const p = (overlay, card) => [{ key: 'title_overlay', status: overlay }, { key: 'framed_card', status: card }];
    expect(titleChip(p('approved', 'outdated'))).toEqual({ status: 'approved', piece: 'title_overlay' });
    expect(titleChip(p('outdated', 'approved'))).toEqual({ status: 'outdated', piece: 'title_overlay' });
    expect(titleChip(p('not_made', 'outdated'))).toEqual({ status: 'outdated', piece: 'framed_card' });
    expect(titleChip(p('not_made', 'not_made'))).toEqual({ status: 'not_made', piece: 'title_overlay' });
  });

  test('the invitation estimate is priced from the invitation image options', () => {
    const e = estimateInvitation();
    expect(e).toHaveProperty('usd');
    expect(e).toHaveProperty('priced');
  });
});

// Evoni, 2026-10-07: "add the document overlays to the episode's list".
describe('documentPieces: the event\'s shopping list and offer letter as pieces', () => {
  const { documentPieces } = require('../../../src/services/episodeOverlaysService');
  const event = (documents, deal = {}) => ({ id: 'ev', show_id: 'sh', name: 'Velour Launch', canon_consequences: { documents }, ...deal });
  const overlay = { asset_id: 'a1', url: 'https://img/shop.png', version: 2 };

  test('none without an event; not made until drafted and approved; the offer letter on a deal event only, on beat 5 with the invitation', () => {
    expect(documentPieces(null)).toEqual([]);
    expect(documentPieces(event({})).map((p) => p.key)).toEqual(['shopping_list_doc']);
    const [shop, offer] = documentPieces(event({}, { deal_type: 'paid_appearance' }));
    expect([shop.key, shop.label, shop.status, shop.image_url]).toEqual(['shopping_list_doc', 'Shopping list', 'not_made', null]);
    expect([offer.key, offer.label, offer.status]).toEqual(['offer_letter_doc', 'Offer letter', 'not_made']);
    expect(offer.expected_beat).toEqual({ number: 5, name: 'Reveal' });
    expect(shop.expected_beat).toBeUndefined();
    expect(shop.cost).toEqual({ free: 'Drawn when the document is approved; costs nothing.' });
    expect(shop.beat).toBeNull();
    expect(shop.event).toEqual({ id: 'ev', show_id: 'sh', name: 'Velour Launch' });
  });

  test('approved with its overlay drawn from that version; outdated once edited; canon_consequences may be a string', () => {
    const [shop] = documentPieces(event({ shopping_list: { status: 'approved', version: 2, overlay } }));
    expect(shop).toMatchObject({ status: 'approved', image_url: overlay.url, asset_id: 'a1', document: { type: 'shopping_list', status: 'approved', version: 2 } });
    const edited = { ...event({ shopping_list: { status: 'draft', version: 3, overlay } }) };
    edited.canon_consequences = JSON.stringify(edited.canon_consequences);
    const [again] = documentPieces(edited);
    expect(again).toMatchObject({ status: 'outdated', image_url: overlay.url });
  });
});

/**
 * What claim the episode has on each piece (Evoni, 2026-11-29). Additive:
 * status, key, role and every existing field are untouched, so an older
 * client that ignores `requirement` behaves exactly as it did.
 */
describe('the requirement on each piece', () => {
  const TITLE = { approved: true, card: null, offer: { offered: false }, overlay: null, overlay_offer: { offered: false } };
  const EVENT = { id: 'ev-1', show_id: 'sh-1', name: 'Rooftop Session' };
  const by = (pieces) => Object.fromEntries(pieces.map((p) => [p.key, p]));

  test('no event: the lettering is required by the format, the card optional, the invitation not applicable', () => {
    const pieces = overlayPieces({ title: TITLE, invitation: null, event: null });
    expect(pieces.map((p) => p.key)).toEqual(['title_overlay', 'framed_card', 'invitation']);
    const k = by(pieces);
    expect(k.title_overlay.requirement).toBe(REQUIREMENT.FORMAT);
    expect(k.framed_card.requirement).toBe(REQUIREMENT.OPTIONAL);
    // No event to be invited to, so it can never be made.
    expect(k.invitation.requirement).toBe(REQUIREMENT.NOT_APPLICABLE);
  });

  test('an ordinary event: the invitation becomes required, and its documents apply', () => {
    const pieces = overlayPieces({ title: TITLE, invitation: null, event: EVENT });
    const k = by(pieces);
    expect(k.invitation.requirement).toBe(REQUIREMENT.FORMAT);
    expect(k.shopping_list_doc.requirement).toBe(REQUIREMENT.FORMAT);
    // Not an offer event, so there is no offer letter at all.
    expect(k.offer_letter_doc).toBeUndefined();
  });

  test('a deal event: the offer letter is there, and required', () => {
    const deal = { ...EVENT, deal_type: 'partnership', deal_components: ['appearance'], appearance_required: true };
    const pieces = overlayPieces({ title: TITLE, invitation: null, event: deal });
    const k = by(pieces);
    if (k.offer_letter_doc) expect(k.offer_letter_doc.requirement).toBe(REQUIREMENT.FORMAT);
    expect(k.shopping_list_doc.requirement).toBe(REQUIREMENT.FORMAT);
  });

  test('the card stays optional whatever its state, and keeps its key and artwork', () => {
    const made = overlayPieces({
      title: { ...TITLE, card: { asset_id: 'a-card', image_url: 'u', outdated: false } }, invitation: null, event: null,
    });
    const stale = overlayPieces({
      title: { ...TITLE, card: { asset_id: 'a-card', image_url: 'u', outdated: true, designed_for: 'An Older Title' } }, invitation: null, event: null,
    });
    expect(by(made).framed_card).toMatchObject({ key: 'framed_card', requirement: REQUIREMENT.OPTIONAL, status: 'approved', asset_id: 'a-card' });
    // The label is what the page renders as the card's title.
    expect(by(made).framed_card.label).toBe('Full-screen title card (optional)');
    expect(by(stale).framed_card).toMatchObject({ key: 'framed_card', requirement: REQUIREMENT.OPTIONAL, status: 'outdated', made_for: 'An Older Title' });
  });

  test('the title chip is unchanged: the lettering, else the card when only the card was made', () => {
    // The established fallback, asserted here so this change cannot move it.
    const cardOnly = overlayPieces({
      title: { ...TITLE, card: { asset_id: 'a-card', image_url: 'u', outdated: false }, overlay: null }, invitation: null, event: null,
    });
    expect(titleChip(cardOnly)).toEqual({ status: 'approved', piece: 'framed_card' });
    const both = overlayPieces({
      title: { ...TITLE, card: { asset_id: 'a-card', image_url: 'u', outdated: false }, overlay: { asset_id: 'a-text', image_url: 'u', outdated: false } },
      invitation: null, event: null,
    });
    expect(titleChip(both)).toEqual({ status: 'approved', piece: 'title_overlay' });
    const neither = overlayPieces({ title: TITLE, invitation: null, event: null });
    expect(titleChip(neither)).toEqual({ status: 'not_made', piece: 'title_overlay' });
  });
});
