/**
 * The trim form's precision, and the whole-source approval safeguard that
 * depends on it (Evoni, 2026-12-10, after the D5b attended run).
 *
 * What D5b found: the form's time fields were tenths-of-a-second wide
 * (step="0.01") and the loaded value was rounded to two places, so a source
 * of 7988 ms could not be expressed at all. Out showed 7.99 — ABOVE the
 * source's own length — which both the input's max and the server's
 * BAD_RANGE check refuse, so the form could not be submitted unchanged; and
 * 7.988 could not be typed, so a trimmed take could never be returned to the
 * exact whole-source range. The whole-source restriction was therefore
 * unreachable once left, and `wholeSource` (in_ms 0 and out_ms === the
 * source's length) could not be re-entered.
 *
 * These hold the seven behaviours Evoni listed, against the real component:
 *  1. millisecond durations, 7.988 s included, survive the round trip;
 *  2. what is submitted is in_ms/out_ms, as integers, for the server to check;
 *  3. an unchanged whole-source range is still whole-source after a save;
 *  4. saving unchanged never clears the safeguard;
 *  5. a new revision does not carry a previous revision's attestation;
 *  6. a genuinely shorter trim approves without a statement, as before;
 *  7. returning to the exact full range needs a fresh statement.
 *
 * No jest-dom matchers and no user-event: neither is set up in this project,
 * so this reads textContent and fires events directly, as the other component
 * tests here do.
 */
import React from 'react';
import { vi, describe, beforeEach, test, expect } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

vi.mock('../../hooks/useVoiceRecorder', () => ({
  default: () => ({ status: 'idle', take: null, error: null, elapsed: 0, start: vi.fn(), stop: vi.fn(), discard: vi.fn() }),
}));

vi.mock('../../hooks/useTakeSave', () => ({
  default: () => ({ busy: false, pending: null, save: vi.fn(), clear: vi.fn() }),
}));

vi.mock('../../lib/voiceStudioApi', () => ({
  voiceStudioApi: { revise: vi.fn(), approve: vi.fn(), remove: vi.fn() },
  explainError: (err, fallback) => ({ code: null, message: fallback }),
}));

import { voiceStudioApi } from '../../lib/voiceStudioApi';
import LineDetail from './LineDetail';

const SOURCE_MS = 7988; // the D5b fixture: not a whole number of hundredths

const audition = { playingId: null, play: vi.fn(), stop: vi.fn() };

const take = (over = {}) => ({
  id: 'take-1',
  revision_id: 'rev-1',
  revision_no: 1,
  source_kind: 'extracted',
  source_id: 'src-1',
  source_duration_ms: SOURCE_MS,
  in_ms: 0,
  out_ms: SOURCE_MS,
  gain_db: 0,
  fade_in_ms: 0,
  fade_out_ms: 0,
  normalise: false,
  audio_url: 'https://example.invalid/a.flac',
  audio_unavailable: false,
  playable: true,
  ...over,
});

const line = (takes) => ({
  spoken: true,
  words: "Fashion. Attention. Money. They're offering me two out of three.",
  speaker_key: 'lala',
  speaker_written: 'Lala',
  beat_number: 14,
  line_index: 5,
  occurrence: 1,
  context_hash: 'ctx-1',
  inForce: null,
  takes,
});

const draw = (takes) => render(
  <LineDetail
    episodeId="ep-1"
    line={line(takes)}
    beat={{ usable: true, duplicate: false }}
    scriptRevision="sr1-aaaa"
    canEdit
    audition={audition}
    onChanged={vi.fn()}
    onMessage={vi.fn()}
  />,
);

const approveBtn = () => screen.getByTestId('vs-approve');
const wholeSourceNotice = () => screen.queryByTestId('vs-whole-source');
const ack = () => screen.getByTestId('vs-whole-source-ack');
const openTrim = () => fireEvent.click(screen.getByRole('button', { name: /Trim and level/i }));
const outField = () => screen.getByLabelText(/Out \(s\)/i);
const inField = () => screen.getByLabelText(/In \(s\)/i);
const save = () => fireEvent.click(screen.getByText(/Save as a new version/i));

beforeEach(() => {
  vi.clearAllMocks();
  voiceStudioApi.revise.mockResolvedValue({});
  voiceStudioApi.approve.mockResolvedValue({});
  cleanup();
});

describe('1 + 2: millisecond durations survive the round trip and are submitted as integers', () => {
  test('a whole-source take loads its exact length, not a rounded one', () => {
    draw([take()]);
    openTrim();
    expect(outField().value).toBe('7.988');
    expect(inField().value).toBe('0.000');
  });

  test('the field admits milliseconds: its step is a thousandth, capped at the source', () => {
    draw([take()]);
    openTrim();
    expect(outField().getAttribute('step')).toBe('0.001');
    expect(inField().getAttribute('step')).toBe('0.001');
    expect(Number(outField().getAttribute('max'))).toBe(SOURCE_MS / 1000);
  });

  test('the loaded value is never above the source, so the form can be submitted unchanged', () => {
    draw([take()]);
    openTrim();
    // The old .toFixed(2) produced 7.99 here, which overflows max and the
    // server's BAD_RANGE check: the form could not be sent without editing.
    expect(Number(outField().value)).toBeLessThanOrEqual(SOURCE_MS / 1000);
  });

  test('what is sent is in_ms/out_ms as integers', async () => {
    draw([take()]);
    openTrim();
    fireEvent.change(outField(), { target: { value: '7.900' } });
    save();
    await vi.waitFor(() => expect(voiceStudioApi.revise).toHaveBeenCalled());
    const [, , settings] = voiceStudioApi.revise.mock.calls[0];
    expect(settings.in_ms).toBe(0);
    expect(settings.out_ms).toBe(7900);
    expect(Number.isInteger(settings.out_ms)).toBe(true);
  });
});

describe('3 + 4: an unchanged whole-source range stays whole-source, and the safeguard holds', () => {
  test('saving unchanged submits the source length exactly, not a rounded one', async () => {
    draw([take()]);
    openTrim();
    save();
    await vi.waitFor(() => expect(voiceStudioApi.revise).toHaveBeenCalled());
    const [, , settings] = voiceStudioApi.revise.mock.calls[0];
    expect(settings.out_ms).toBe(SOURCE_MS);
    expect(settings.in_ms).toBe(0);
  });

  test('a take still at the full range shows the notice and cannot be approved on one click', () => {
    draw([take()]);
    expect(wholeSourceNotice()).not.toBeNull();
    expect(approveBtn().disabled).toBe(true);
  });

  test('the statement enables it, and only the statement', () => {
    draw([take()]);
    expect(approveBtn().disabled).toBe(true);
    fireEvent.click(ack());
    expect(approveBtn().disabled).toBe(false);
  });
});

describe('5 + 7: a new revision does not inherit a statement', () => {
  test('a statement made on one revision does not carry to the next', () => {
    const { rerender } = draw([take({ revision_id: 'rev-1' })]);
    fireEvent.click(ack());
    expect(approveBtn().disabled).toBe(false);

    // The same take, saved again: a new revision id, still the full range.
    rerender(
      <LineDetail
        episodeId="ep-1"
        line={line([take({ revision_id: 'rev-2', revision_no: 2 })])}
        beat={{ usable: true, duplicate: false }}
        scriptRevision="sr1-aaaa"
        canEdit
        audition={audition}
        onChanged={vi.fn()}
        onMessage={vi.fn()}
      />,
    );
    expect(wholeSourceNotice()).not.toBeNull();
    expect(ack().checked).toBe(false);
    expect(approveBtn().disabled).toBe(true);
  });

  test('returning to the exact full range needs a fresh statement', () => {
    // A trimmed revision: no notice, approvable without a statement.
    const { rerender } = draw([take({ revision_id: 'rev-2', revision_no: 2, out_ms: 7900 })]);
    expect(wholeSourceNotice()).toBeNull();
    expect(approveBtn().disabled).toBe(false);

    // Back to the exact source length — reachable only with millisecond steps.
    rerender(
      <LineDetail
        episodeId="ep-1"
        line={line([take({ revision_id: 'rev-3', revision_no: 3, out_ms: SOURCE_MS })])}
        beat={{ usable: true, duplicate: false }}
        scriptRevision="sr1-aaaa"
        canEdit
        audition={audition}
        onChanged={vi.fn()}
        onMessage={vi.fn()}
      />,
    );
    expect(wholeSourceNotice()).not.toBeNull();
    expect(ack().checked).toBe(false);
    expect(approveBtn().disabled).toBe(true);
    fireEvent.click(ack());
    expect(approveBtn().disabled).toBe(false);
  });
});

describe('6: a genuinely shorter trim behaves as it did before', () => {
  test('one millisecond short of the source is not whole-source, and needs no statement', () => {
    draw([take({ revision_id: 'rev-9', out_ms: SOURCE_MS - 1 })]);
    expect(wholeSourceNotice()).toBeNull();
    expect(approveBtn().disabled).toBe(false);
  });

  test('an uploaded take is untouched by any of this', () => {
    draw([take({ source_kind: 'uploaded', out_ms: SOURCE_MS })]);
    expect(wholeSourceNotice()).toBeNull();
    expect(approveBtn().disabled).toBe(false);
  });
});
