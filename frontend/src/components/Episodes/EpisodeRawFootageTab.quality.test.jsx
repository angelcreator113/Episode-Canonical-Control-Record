/* The processing-quality block on a clip card (Phase A; Evoni, 2026-12-16,
   sections 4, 7 and 8). Renders the real component. */
import React from 'react';
import { describe, test, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ProcessingQuality } from './EpisodeRawFootageTab';

const coverage = (over = {}) => ({
  verdict: 'coverage_ok', eligible_samples: 60,
  mean_distance: 72.4, median_distance: 73.1, max_distance: 79.2, p95_distance: 78.6,
  clearing_radius_d0: 57.705, full_keep_radius_d1: 80.636,
  beyond_d0_count: 0, beyond_d0_percent: 0, affected_regions: 0, largest_affected_run: 0,
  coverage_margin: 3.3, neutral_protection_margin: 9.4, neutral_alpha_estimate: 255,
  ...over,
});

const diag = (over = {}) => ({
  schema: 1, attempt_id: 'm9x4k2-7f1a', key_strength: 'medium',
  key_color: '0x14BE50', sampled_key_color: '0x14BE50', sample_accepted: true,
  fallback_used: false, fallback_reason: null,
  effective_similarity: 0.16, effective_blend: 0.0636,
  elapsed_seconds: 318.6, active_seconds: 316.2, startup_seconds: 2.4,
  termination: 'completed', coverage: coverage(), ...over,
});

describe('a record this build cannot read', () => {
  test('a later schema shows nothing rather than a sentence it cannot support', () => {
    const { container } = render(<ProcessingQuality clip={{ key_status: 'done', key_diagnostics: diag({ schema: 2 }) }} />);
    expect(container.innerHTML).toBe('');
  });

  test('a record with no schema at all shows nothing', () => {
    const d = diag(); delete d.schema;
    const { container } = render(<ProcessingQuality clip={{ key_status: 'done', key_diagnostics: d }} />);
    expect(container.innerHTML).toBe('');
  });

  test('a clip keyed before Phase A shows nothing', () => {
    const { container } = render(<ProcessingQuality clip={{ key_status: 'done', key_diagnostics: null }} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('a failed clip', () => {
  const clip = {
    key_status: 'failed', url_cutout: null,
    key_error: 'Removing the green was going too slowly to finish in time, so it was stopped early.',
    key_diagnostics: diag({ termination: 'projected_timeout', pace: { projected_seconds: 14472, budget_seconds: 12960, limit_seconds: 14400 } }),
  };

  test('does not say the same thing twice when the card already carries the message', () => {
    render(<ProcessingQuality clip={clip} errorShown />);
    expect(screen.queryByText(/going too slowly/i)).toBeNull();
    expect(screen.getByText(/It ran for/)).toBeTruthy();
  });

  test('says it itself when the card carries no message', () => {
    render(<ProcessingQuality clip={clip} />);
    expect(screen.getByText(/going too slowly/i)).toBeTruthy();
  });

  test('never says the four hours elapsed when they did not', () => {
    render(<ProcessingQuality clip={clip} />);
    const text = screen.getByTestId('erf-quality').textContent;
    expect(text).toMatch(/had not elapsed/);
    expect(text).not.toMatch(/lost|deleted|gone|overwritten/i);
  });
});

describe('the technical details', () => {
  test('are closed to begin with and open from the keyboard', () => {
    render(<ProcessingQuality clip={{ key_status: 'done', key_diagnostics: diag() }} />);
    const toggle = screen.getByTestId('erf-quality-toggle');
    expect(toggle.closest('details').open).toBe(false);
    // <summary> is focusable and takes Enter and Space without any handler of
    // ours: the check is that it is a real summary inside a real details.
    expect(toggle.tagName).toBe('SUMMARY');
    fireEvent.click(toggle);
    expect(toggle.closest('details').open).toBe(true);
  });

  test('carry no link, key or path', () => {
    render(<ProcessingQuality clip={{ key_status: 'done', key_diagnostics: diag() }} />);
    const text = screen.getByTestId('erf-quality').textContent;
    expect(text).not.toMatch(/https?:|s3:|X-Amz|\/tmp\/|episode-voice/i);
  });
});

describe('status without colour', () => {
  test('each tone brings its own icon, so the meaning is not colour alone', () => {
    const ok = render(<ProcessingQuality clip={{ key_status: 'done', key_diagnostics: diag() }} />);
    const okIcon = ok.container.querySelector('.erf-quality-head svg')?.getAttribute('class') || '';
    ok.unmount();
    const warn = render(<ProcessingQuality clip={{
      key_status: 'done',
      key_diagnostics: diag({ coverage: coverage({ verdict: 'broad_coverage_concern', beyond_d0_percent: 31.7, beyond_d0_count: 19, affected_regions: 2, coverage_margin: -16.5 }) }),
    }} />);
    const warnIcon = warn.container.querySelector('.erf-quality-head svg')?.getAttribute('class') || '';
    expect(okIcon).not.toBe('');
    expect(warnIcon).not.toBe('');
    expect(okIcon).not.toBe(warnIcon);
  });
});
