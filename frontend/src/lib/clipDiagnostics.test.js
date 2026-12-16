import { describe, test, expect } from 'vitest';
import {
  processingDuration, keyColourMethod, foregroundProtection,
  processingSummary, technicalRows, paceRows,
  COVERAGE_WORDING, TERMINATION_WORDING,
} from './clipDiagnostics';

/**
 * Phase A, the clip card's wording (Evoni, 2026-12-16, section 5):
 * "Do not display a green pass state for unavailable or unmeasured quality
 * information. Do not claim that a clip's background removal is visually
 * perfect based only on border sampling."
 *
 * Everything a reading comes from is a 16x16 border ring of one frame, so
 * these tests are mostly about what the card must NOT say.
 */

const diagnostics = (over = {}) => ({
  schema: 1,
  attempt_id: 'a1',
  key_color: '0x00B140',
  sampled_key_color: '0x619F6E',
  sample_accepted: false,
  fallback_used: true,
  fallback_reason: 'sampled_colour_too_close_to_neutral',
  effective_similarity: 0.16,
  effective_blend: 0.0636,
  source_dimensions: [1080, 1920],
  processing_dimensions: [1080, 1920],
  source_fps: 29.97,
  output_fps: 29.97,
  startup_seconds: 12.5,
  elapsed_seconds: 320.18,
  active_seconds: 300,
  throughput_video_seconds_per_second: 0.028,
  termination: 'completed',
  coverage: {
    verdict: 'coverage_ok',
    eligible_samples: 60,
    mean_distance: 53.6,
    median_distance: 53.6,
    max_distance: 53.6,
    p95_distance: 53.6,
    clearing_radius_d0: 57.7,
    beyond_d0_count: 0,
    beyond_d0_percent: 0,
    affected_regions: 0,
    coverage_margin: 4.1,
    neutral_protection_margin: 2.85,
  },
  ...over,
});

describe('a clip with nothing recorded', () => {
  test('shows no card at all, rather than a pass', () => {
    expect(processingSummary(null)).toBeNull();
    expect(processingSummary({})).toBeNull();
    expect(processingSummary({ key_diagnostics: null })).toBeNull();
    expect(processingSummary({ key_status: 'done' })).toBeNull();
  });

  test('is not treated as a clip with a problem either', () => {
    // A clip keyed before Phase A existed. Silence is the correct answer:
    // nothing was measured, so nothing is claimed in either direction.
    expect(processingSummary({ key_status: 'done', url_cutout: 'u' })).toBeNull();
    expect(technicalRows(null)).toEqual([]);
    expect(paceRows(null)).toEqual([]);
  });

  test('a diagnostics value this code did not write is ignored', () => {
    for (const bad of [[1, 2], 'text', 42, true]) {
      expect(processingSummary({ key_diagnostics: bad })).toBeNull();
    }
  });
});

describe('what the card never claims', () => {
  test('no wording says the background was removed cleanly or perfectly', () => {
    const all = [
      ...Object.values(COVERAGE_WORDING).map((v) => v.text),
      ...Object.values(TERMINATION_WORDING).map((v) => v.text),
    ];
    for (const text of all) {
      expect(text).not.toMatch(/perfect|flawless|clean cut|fully removed/i);
    }
  });

  test('no wording says a recording was lost', () => {
    // A failed run never touches the original. Saying otherwise would be the
    // most alarming thing the card could get wrong.
    for (const v of Object.values(TERMINATION_WORDING)) {
      expect(v.text).not.toMatch(/\blost\b|\bdeleted\b|\bgone\b|\boverwritten\b/i);
    }
  });

  test('the good reading is scoped to the sampled edge', () => {
    expect(COVERAGE_WORDING.coverage_ok.text).toMatch(/sampled edge/);
    expect(COVERAGE_WORDING.coverage_ok.tone).toBe('ok');
  });

  test('an unmeasured backdrop is never a pass', () => {
    expect(COVERAGE_WORDING.insufficient_evidence.tone).toBe('unknown');
    expect(COVERAGE_WORDING.insufficient_evidence.tone).not.toBe('ok');
    const s = processingSummary({ key_diagnostics: diagnostics({ coverage: { verdict: 'insufficient_evidence' } }) });
    expect(s.tone).not.toBe('ok');
    expect(s.reviewRecommended).toBe(true);
  });

  test('a projected timeout says the four hours had not elapsed', () => {
    const s = processingSummary({ key_diagnostics: diagnostics({ termination: 'projected_timeout' }) });
    expect(s.headline).toMatch(/stopped early/);
    expect(s.headline).toMatch(/had not elapsed/);
    expect(TERMINATION_WORDING.actual_timeout.text).toMatch(/full four hours/);
    expect(s.headline).not.toBe(TERMINATION_WORDING.actual_timeout.text);
  });
});

describe('the compact summary', () => {
  test('leads with the failure when a run did not complete', () => {
    const s = processingSummary({ key_diagnostics: diagnostics({ termination: 'encoding_failure' }) });
    expect(s.headline).toBe(TERMINATION_WORDING.encoding_failure.text);
    expect(s.tone).toBe('warn');
  });

  test('leads with the coverage reading when a run completed', () => {
    const s = processingSummary({ key_diagnostics: diagnostics() });
    expect(s.headline).toBe(COVERAGE_WORDING.coverage_ok.text);
  });

  test('a refused sample stays a note rather than becoming the headline', () => {
    // The guard working as designed. Most clips fall back, and leading every
    // one of them with the fallback would bury the quality reading.
    const s = processingSummary({ key_diagnostics: diagnostics() });
    expect(s.notes.map((n) => n.text).join(' ')).toMatch(/Standard green used/);
    expect(s.headline).not.toMatch(/Standard green used/);
  });

  test('takes the worst tone of its readings, not the best', () => {
    const s = processingSummary({
      key_diagnostics: diagnostics({
        coverage: { verdict: 'broad_coverage_concern', neutral_protection_margin: 2.85 },
      }),
    });
    expect(s.tone).toBe('warn');
    expect(s.headline).toBe(COVERAGE_WORDING.broad_coverage_concern.text);
  });

  test('a clear backdrop with a foreground risk leads with the risk', () => {
    // The reassuring reading must not be the headline while the card is
    // coloured as a warning.
    const s = processingSummary({
      key_diagnostics: diagnostics({
        coverage: { verdict: 'coverage_ok', neutral_protection_margin: -4.19 },
      }),
    });
    expect(s.tone).toBe('warn');
    expect(s.headline).toMatch(/Foreground opacity risk/);
    expect(s.notes.map((n) => n.text)).toContain(COVERAGE_WORDING.coverage_ok.text);
  });

  test('never says the same sentence twice', () => {
    for (const verdict of Object.keys(COVERAGE_WORDING)) {
      const s = processingSummary({
        key_diagnostics: diagnostics({ coverage: { verdict, neutral_protection_margin: 2.85 } }),
      });
      expect(s.notes.map((n) => n.text)).not.toContain(s.headline);
    }
  });

  test('recommends a look when the standard green was used and coverage was not clear', () => {
    const clear = processingSummary({ key_diagnostics: diagnostics() });
    expect(clear.reviewRecommended).toBe(false);
    const unclear = processingSummary({
      key_diagnostics: diagnostics({
        coverage: { verdict: 'isolated_outlier', neutral_protection_margin: 2.85 },
      }),
    });
    expect(unclear.reviewRecommended).toBe(true);
  });

  test('says how the key colour was chosen, and why if it was refused', () => {
    const refused = keyColourMethod(diagnostics());
    expect(refused.text).toMatch(/Standard green used/);
    expect(refused.text).toMatch(/would have erased the performer/);
    const accepted = keyColourMethod(diagnostics({ sample_accepted: true, fallback_used: false }));
    expect(accepted.text).toMatch(/sampled from this recording/);
    expect(accepted.tone).toBe('ok');
    // Not recorded at all: say nothing.
    expect(keyColourMethod(diagnostics({ sample_accepted: null }))).toBeNull();
    expect(keyColourMethod(null)).toBeNull();
  });

  test('flags a negative foreground margin and stays quiet when unmeasured', () => {
    expect(foregroundProtection(diagnostics()).tone).toBe('ok');
    const risky = foregroundProtection(diagnostics({
      coverage: { verdict: 'coverage_ok', neutral_protection_margin: -4.2 },
    }));
    expect(risky.tone).toBe('warn');
    expect(risky.text).toMatch(/Foreground opacity risk/);
    expect(foregroundProtection(diagnostics({ coverage: { verdict: 'coverage_ok' } }))).toBeNull();
    expect(foregroundProtection(null)).toBeNull();
  });
});

describe('the expandable technical rows', () => {
  test('carry the measurements, with elapsed and active time kept apart', () => {
    const rows = technicalRows(diagnostics());
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r.value]));
    expect(byLabel['Key colour used']).toBe('0x00B140');
    expect(byLabel['Sample accepted']).toBe('no');
    expect(byLabel['Similarity / blend']).toBe('0.16 / 0.0636');
    expect(byLabel['Keyed at']).toBe('1080×1920');
    expect(byLabel['Active encoding']).toBe('5 min 0 s');
    expect(byLabel['Total elapsed']).toBe('5 min 20 s');
    expect(byLabel['Active encoding']).not.toBe(byLabel['Total elapsed']);
  });

  test('leave out what was not recorded instead of showing a zero', () => {
    const rows = technicalRows(diagnostics({ pipeline_version: null, recipe: null, source_fps: null }));
    const labels = rows.map((r) => r.label);
    expect(labels).not.toContain('Build');
    expect(labels).not.toContain('Recipe fingerprint');
    expect(labels).not.toContain('Frame rate in / out');
    // A real zero is still a measurement and stays.
    expect(labels).toContain('Beyond clearing radius');
  });

  test('carry no link, path or credential', () => {
    const rows = technicalRows(diagnostics({ recipe: { fingerprint: '2f778488d994', args: ['<path>'] } }));
    for (const { value } of rows) {
      expect(value).not.toMatch(/https?:|X-Amz|AKIA|\/tmp\/|episodes\//i);
    }
  });

  test('the pace rows show the budget and the limit as different numbers', () => {
    const rows = paceRows(diagnostics({
      termination: 'projected_timeout',
      pace: {
        projected_seconds: 13300, elapsed_seconds: 394.1, observed_video_seconds: 4.2,
        total_video_seconds: 184.26, projection_budget_seconds: 12960, absolute_limit_seconds: 14400,
        observation: 'cumulative ratio at the check, no trailing window',
      },
    }));
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r.value]));
    expect(byLabel['Ran for']).toBe('6 min 34 s');
    expect(byLabel['Projected total']).toBe('3 h 41 min');
    expect(byLabel['Pace budget']).toBe('3 h 36 min');
    expect(byLabel['Absolute limit']).toBe('4 h 0 min');
    expect(byLabel['Pace budget']).not.toBe(byLabel['Absolute limit']);
    expect(byLabel.Observation).toMatch(/no trailing window/);
  });

  test('there are no pace rows for a run the guard did not stop', () => {
    expect(paceRows(diagnostics())).toEqual([]);
  });
});

describe('durations in words', () => {
  test('read the way a person would say them', () => {
    expect(processingDuration(0)).toBe('0 s');
    expect(processingDuration(10.63)).toBe('11 s');
    expect(processingDuration(89)).toBe('89 s');
    expect(processingDuration(90)).toBe('1 min 30 s');
    expect(processingDuration(320.18)).toBe('5 min 20 s');
    expect(processingDuration(5400)).toBe('1 h 30 min');
    expect(processingDuration(14400)).toBe('4 h 0 min');
  });

  test('answer null rather than guessing', () => {
    for (const bad of [null, undefined, '', 'soon', -1, NaN]) {
      expect(processingDuration(bad)).toBeNull();
    }
  });
});
