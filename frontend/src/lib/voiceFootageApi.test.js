/**
 * The Files page's voice helpers (Evoni, 2026-12-09): which prepared audio
 * may become a take, and the trim suggested from a clip's OWN beat markers.
 *
 * The point of these tests is the negative half. A suggestion is offered only
 * where the markers actually place the beat; everything else -- no markers,
 * the column absent, an unmarked beat, a malformed marker, an unverified
 * source -- returns null, because nothing here may invent a line's time.
 */
import { describe, test, expect } from 'vitest';
import { takeableSource, suggestedTrim, voiceLine } from './voiceFootageApi';

const SRC = '11111111-1111-4111-8111-111111111111';
const ok = (over = {}) => ({
  status: 'succeeded',
  provenance: 'extracted',
  source_id: SRC,
  source_kind: 'extracted',
  source_duration_ms: 600000,
  beat_marks: [{ beat: 1, t: 0 }, { beat: 2, t: 12.5 }, { beat: 3, t: 40 }],
  marks_supported: true,
  ...over,
});

describe('takeableSource', () => {
  test('only a verified extracted source with an id may be used', () => {
    expect(takeableSource(ok())).toBe(true);
    expect(takeableSource(ok({ provenance: 'unverified', source_id: null }))).toBe(false);
    expect(takeableSource(ok({ provenance: 'unverified' }))).toBe(false);
    expect(takeableSource(ok({ source_id: null }))).toBe(false);
    expect(takeableSource(ok({ provenance: null }))).toBe(false);
    expect(takeableSource(null)).toBe(false);
    expect(takeableSource(undefined)).toBe(false);
  });
});

describe('suggestedTrim', () => {
  test('a marked beat gives the window up to the next marker', () => {
    expect(suggestedTrim(ok(), 2)).toEqual({ in_ms: 12500, out_ms: 40000, basis: 'beat_marks' });
  });

  test('the last marked beat runs to the end of the source', () => {
    expect(suggestedTrim(ok(), 3)).toEqual({ in_ms: 40000, out_ms: 600000, basis: 'beat_marks' });
  });

  test('markers are read in time order, not the order they arrive in', () => {
    const job = ok({ beat_marks: [{ beat: 3, t: 40 }, { beat: 1, t: 0 }, { beat: 2, t: 12.5 }] });
    expect(suggestedTrim(job, 1)).toEqual({ in_ms: 0, out_ms: 12500, basis: 'beat_marks' });
  });

  test('the window never runs past the source', () => {
    const job = ok({ source_duration_ms: 20000 });
    expect(suggestedTrim(job, 2)).toEqual({ in_ms: 12500, out_ms: 20000, basis: 'beat_marks' });
  });

  // ── the negative half: no suggestion rather than a guess ──
  test('no markers at all: no suggestion', () => {
    expect(suggestedTrim(ok({ beat_marks: null }), 2)).toBeNull();
    expect(suggestedTrim(ok({ beat_marks: [] }), 2)).toBeNull();
  });

  test('the markers column is not in the database yet: no suggestion', () => {
    expect(suggestedTrim(ok({ marks_supported: false, beat_marks: null }), 2)).toBeNull();
  });

  test('this beat is not marked: no suggestion, and no neighbour is borrowed', () => {
    expect(suggestedTrim(ok(), 7)).toBeNull();
  });

  test('malformed markers are ignored, not repaired', () => {
    expect(suggestedTrim(ok({ beat_marks: [{ beat: 'two', t: 12.5 }] }), 2)).toBeNull();
    expect(suggestedTrim(ok({ beat_marks: [{ beat: 2, t: 'later' }] }), 2)).toBeNull();
    expect(suggestedTrim(ok({ beat_marks: [{ beat: 2, t: -5 }] }), 2)).toBeNull();
    expect(suggestedTrim(ok({ beat_marks: [null, 'x', 7] }), 2)).toBeNull();
    expect(suggestedTrim(ok({ beat_marks: 'not a list' }), 2)).toBeNull();
  });

  test('an unverified or unusable source gets no suggestion', () => {
    expect(suggestedTrim(ok({ provenance: 'unverified', source_id: null }), 2)).toBeNull();
    expect(suggestedTrim(ok({ status: 'running', provenance: null, source_id: null }), 2)).toBeNull();
  });

  test('without a usable source duration there is nothing to bound a window with', () => {
    expect(suggestedTrim(ok({ source_duration_ms: null }), 3)).toBeNull();
    expect(suggestedTrim(ok({ source_duration_ms: 0 }), 3)).toBeNull();
  });

  test('a beat marked at the very end of the source yields no empty window', () => {
    expect(suggestedTrim(ok({ source_duration_ms: 40000 }), 3)).toBeNull();
  });

  test('a beat that is not a whole number is refused', () => {
    expect(suggestedTrim(ok(), 2.5)).toBeNull();
    expect(suggestedTrim(ok(), null)).toBeNull();
  });
});

describe('voiceLine and provenance', () => {
  test('a source the server could not verify is not described as ready', () => {
    const line = voiceLine({ status: 'succeeded', provenance: 'unverified', source_kind: 'uploaded' });
    expect(line.tone).toBe('bad');
    expect(line.canPrepare).toBe(false);
    expect(line.text).toContain("can't be used as a take");
  });

  test('a verified source reads as ready', () => {
    expect(voiceLine(ok())).toMatchObject({ tone: 'ok', text: 'Voice ready for Voice Studio' });
  });

  test('a response with no provenance at all is left as it always read', () => {
    expect(voiceLine({ status: 'succeeded' })).toMatchObject({ tone: 'ok', text: 'Voice ready for Voice Studio' });
  });
});
