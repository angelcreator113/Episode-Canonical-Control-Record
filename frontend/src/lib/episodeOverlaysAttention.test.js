/**
 * Plan A (Evoni, 2026-11-30): which informational sections ask the producer
 * for something, and what a manual collapse is an answer to. Behaviours 3,
 * 4 and 5, at the level where the rules live.
 */
import { describe, test, expect } from 'vitest';
import {
  pieceAttention, documentPieces, documentsAttention, lookAttention, sectionSignature,
} from './episodeOverlays';

const doc = (key, status, requirement) => ({ key, status, requirement });

describe('pieceAttention', () => {
  test('required work that is missing asks', () => {
    expect(pieceAttention(doc('invitation', 'not_made', 'format'))).toBe(true);
  });

  test('anything out of date asks, required or optional', () => {
    expect(pieceAttention(doc('invitation', 'outdated', 'format'))).toBe(true);
    expect(pieceAttention(doc('framed_card', 'outdated', 'optional'))).toBe(true);
  });

  test('optional artwork nobody made does NOT ask -- behaviour 4', () => {
    expect(pieceAttention(doc('framed_card', 'not_made', 'optional'))).toBe(false);
  });

  test('approved work does not ask', () => {
    expect(pieceAttention(doc('invitation', 'approved', 'format'))).toBe(false);
    expect(pieceAttention(doc('framed_card', 'approved', 'optional'))).toBe(false);
  });

  test('what the episode cannot have never asks', () => {
    expect(pieceAttention(doc('offer_letter_doc', 'not_made', 'not_applicable'))).toBe(false);
    // Not even out of date: the episode cannot have it, so there is nothing
    // to bring up to date.
    expect(pieceAttention(doc('offer_letter_doc', 'outdated', 'not_applicable'))).toBe(false);
  });

  test('a piece with no requirement is treated as required, as pieceCounts does', () => {
    expect(pieceAttention(doc('invitation', 'not_made', undefined))).toBe(true);
  });

  test('nothing at all does not ask', () => {
    expect(pieceAttention(null)).toBe(false);
    expect(pieceAttention(undefined)).toBe(false);
  });
});

describe('documentsAttention', () => {
  const title = doc('title_overlay', 'not_made', 'format');

  test('it reads only the document pieces, never the title artwork', () => {
    // The title overlay is missing and required, but it is not a document
    // and has its own always-visible card: it must not open this section.
    expect(documentsAttention([title])).toBe(false);
    expect(documentPieces([title])).toEqual([]);
  });

  test('one document asking is enough', () => {
    expect(documentsAttention([title, doc('invitation', 'approved', 'format'), doc('shopping_list_doc', 'outdated', 'format')])).toBe(true);
  });

  test('every document ready means nothing to do', () => {
    expect(documentsAttention([doc('invitation', 'approved', 'format'), doc('shopping_list_doc', 'approved', 'format')])).toBe(false);
  });

  test('an episode with no event has no document pieces and no work here', () => {
    expect(documentsAttention([])).toBe(false);
    expect(documentsAttention([title])).toBe(false);
  });
});

describe('lookAttention', () => {
  test('no approved wardrobe yet: the look is incomplete, so it asks', () => {
    expect(lookAttention([])).toBe(true);
    expect(lookAttention(null)).toBe(true);
  });

  test('a piece with no Producer Mode image asks: the Script tab has nothing to show', () => {
    expect(lookAttention([{ key: 'dress', image_url: 'https://x/d.png' }, { key: 'bag', image_url: null }])).toBe(true);
  });

  test('a complete look is a summary, so it does not ask', () => {
    expect(lookAttention([{ key: 'dress', image_url: 'https://x/d.png' }])).toBe(false);
  });
});

describe('sectionSignature -- what a manual collapse answers (behaviour 5)', () => {
  const pieces = [doc('invitation', 'approved', 'format'), doc('title_overlay', 'not_made', 'format')];
  const wardrobe = [{ key: 'dress', image_url: 'https://x/d.png' }];

  test('it is stable across reads that change nothing being asked for', () => {
    expect(sectionSignature(pieces, wardrobe)).toBe(sectionSignature([...pieces], [...wardrobe]));
  });

  test("a document's status moving changes it", () => {
    const after = [doc('invitation', 'outdated', 'format'), pieces[1]];
    expect(sectionSignature(after, wardrobe)).not.toBe(sectionSignature(pieces, wardrobe));
  });

  test("a document's requirement moving changes it", () => {
    const after = [doc('invitation', 'approved', 'optional'), pieces[1]];
    expect(sectionSignature(after, wardrobe)).not.toBe(sectionSignature(pieces, wardrobe));
  });

  test('a wardrobe piece losing its image changes it', () => {
    expect(sectionSignature(pieces, [{ key: 'dress', image_url: null }])).not.toBe(sectionSignature(pieces, wardrobe));
  });

  test('cosmetic movement does NOT change it, so a collapse survives a reload', () => {
    // A new preview, a new label, a new cost, a title piece going out of
    // date: real changes, none of them a change in what these two sections
    // are asking for.
    const noisy = [
      { ...pieces[0], image_url: 'https://x/new.png', label: 'Renamed', cost: { paid: { estimate: 9 } } },
      { ...pieces[1], status: 'outdated' },
    ];
    const noisyWardrobe = [{ ...wardrobe[0], label: 'The gold dress', category: 'dress' }];
    expect(sectionSignature(noisy, noisyWardrobe)).toBe(sectionSignature(pieces, wardrobe));
  });
});
