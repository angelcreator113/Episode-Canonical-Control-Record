import { describe, test, expect } from 'vitest';
import { overlayRows, previewPiece, pieceNeeded, pieceCounts, artworkInventory, DOCUMENT_KEYS } from './episodeOverlays';

const PIECES = [
  { key: 'title_overlay', label: 'Title overlay', status: 'approved', image_url: 'https://x/t.png', beat: null, expected_beat: null },
  { key: 'framed_card', label: 'Full-screen framed card', status: 'outdated', image_url: 'https://x/c.png', beat: { number: 1, name: 'Opening' } },
  { key: 'invitation', label: 'Invitation', status: 'approved', image_url: 'https://x/i.png', beat: { number: 5, name: 'Reveal' } },
  { key: 'offer_letter_doc', label: 'Offer letter', status: 'not_made', image_url: null, beat: null },
];

describe('episodeOverlays (Evoni\'s Episode mock, 2026-10-06)', () => {
  test('a row per piece, in order, with its kind, text and action; no beat (2026-10-07)', () => {
    const rows = overlayRows(PIECES);
    expect(rows.map((r) => [r.key, r.kind, r.action, r.needed])).toEqual([
      ['title_overlay', 'Title', 'Edit', false],
      ['framed_card', 'Title card', 'Update', true],
      ['invitation', 'Document', 'Edit', false],
      ['offer_letter_doc', 'Document', 'Add', true],
    ]);
    expect(rows.every((r) => !('beat' in r))).toBe(true);
    expect(rows.find((r) => r.key === 'offer_letter_doc').text).toBe('Offer letter (not made yet)');
    expect(rows.find((r) => r.key === 'framed_card').text).toBe('Full-screen title card (optional) (outdated)');
    expect(pieceNeeded(PIECES[0])).toBe(false);
    expect(pieceNeeded(PIECES[1])).toBe(true);
  });

  test('the event\'s documents are rows too, as Document (2026-10-07)', () => {
    const rows = overlayRows([
      { key: 'shopping_list_doc', label: 'Shopping list', status: 'approved', image_url: 'https://x/s.png' },
      { key: 'offer_letter_doc', label: 'Offer letter', status: 'outdated', image_url: 'https://x/c.png' },
    ]);
    expect(rows.map((r) => [r.key, r.kind, r.text, r.action, r.needed])).toEqual([
      ['shopping_list_doc', 'Document', 'Shopping list', 'Edit', false],
      ['offer_letter_doc', 'Document', 'Offer letter (outdated)', 'Update', true],
    ]);
    expect(DOCUMENT_KEYS).toEqual(['invitation', 'shopping_list_doc', 'offer_letter_doc']);
  });

  test('the preview: the chosen piece with an image, else the first with one', () => {
    expect(previewPiece(PIECES, 'invitation').key).toBe('invitation');
    expect(previewPiece(PIECES, 'offer_letter_doc').key).toBe('title_overlay');
    expect(previewPiece(PIECES).key).toBe('title_overlay');
    expect(previewPiece([{ key: 'offer_letter_doc', image_url: null }])).toBeNull();
  });
});

/**
 * The artwork inventory (Evoni, 2026-11-29): how much of the artwork this
 * episode can have is made. Not a production-completion check.
 */
describe('the artwork inventory', () => {
  const piece = (key, status, requirement) => ({ key, label: key, status, requirement });

  test('an optional piece nobody made is not a gap, so it is not counted', () => {
    const pieces = [piece('title_overlay', 'approved', 'format'), piece('framed_card', 'not_made', 'optional')];
    expect(pieceCounts(pieces[1])).toBe(false);
    expect(artworkInventory(pieces)).toEqual({ total: 1, made: 1 });
  });

  test('an optional piece that exists is counted, approved or outdated', () => {
    expect(artworkInventory([piece('title_overlay', 'approved', 'format'), piece('framed_card', 'approved', 'optional')]))
      .toEqual({ total: 2, made: 2 });
    // Outdated artwork is real work that needs attention: counted, not made.
    expect(artworkInventory([piece('title_overlay', 'approved', 'format'), piece('framed_card', 'outdated', 'optional')]))
      .toEqual({ total: 2, made: 1 });
  });

  test('a piece the episode cannot have is never counted', () => {
    const pieces = [piece('title_overlay', 'approved', 'format'), piece('invitation', 'not_made', 'not_applicable')];
    expect(pieceCounts(pieces[1])).toBe(false);
    expect(artworkInventory(pieces)).toEqual({ total: 1, made: 1 });
  });

  test('a format piece counts whether or not it is made', () => {
    expect(artworkInventory([piece('title_overlay', 'not_made', 'format')])).toEqual({ total: 1, made: 0 });
  });

  test('a piece with no requirement counts, as the page did before the field existed', () => {
    expect(artworkInventory([{ key: 'title_overlay', status: 'not_made' }])).toEqual({ total: 1, made: 0 });
  });

  test('only the card is approved and the lettering is absent', () => {
    // The card counts because it exists; the lettering counts because the
    // format asks for it and it is missing. So the inventory reads 1 of 2 --
    // it does not call the episode finished on the strength of the card.
    const pieces = [piece('title_overlay', 'not_made', 'format'), piece('framed_card', 'approved', 'optional')];
    expect(artworkInventory(pieces)).toEqual({ total: 2, made: 1 });
  });

  test('the three event shapes', () => {
    const noEvent = [piece('title_overlay', 'approved', 'format'), piece('framed_card', 'not_made', 'optional'), piece('invitation', 'not_made', 'not_applicable')];
    expect(artworkInventory(noEvent)).toEqual({ total: 1, made: 1 });
    const ordinary = [...noEvent.slice(0, 2), piece('invitation', 'approved', 'format'), piece('shopping_list_doc', 'approved', 'format')];
    expect(artworkInventory(ordinary)).toEqual({ total: 3, made: 3 });
    const deal = [...ordinary, piece('offer_letter_doc', 'not_made', 'format')];
    expect(artworkInventory(deal)).toEqual({ total: 4, made: 3 });
  });

  test('overlayRows carries the requirement through without changing its other fields', () => {
    const rows = overlayRows([piece('framed_card', 'not_made', 'optional')]);
    expect(rows[0]).toMatchObject({ key: 'framed_card', requirement: 'optional', counts: false, needed: true, action: 'Add' });
  });
});
