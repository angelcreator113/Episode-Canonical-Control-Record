/* Development preview for Phase A's processing-quality line (Evoni,
   2026-12-16, section 5: "Provide a visual mock-up or development screenshot
   of the proposed integration for review"). Renders the REAL component with
   the real stylesheet; the clip rows are synthetic. Not part of the app and
   not linked from anywhere. */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { ProcessingQuality } from '../components/Episodes/EpisodeRawFootageTab';
import '../styles/design-tokens.css';
import '../components/Episodes/EpisodeRawFootageTab.css';

const coverage = (over = {}) => ({
  verdict: 'coverage_ok', eligible_samples: 60,
  mean_distance: 53.6, median_distance: 53.6, max_distance: 53.6, p95_distance: 53.6,
  clearing_radius_d0: 57.7, full_keep_radius_d1: 80.636,
  beyond_d0_count: 0, beyond_d0_percent: 0, affected_regions: 0, largest_affected_run: 0,
  coverage_margin: 4.1, neutral_protection_margin: 2.851, neutral_alpha_estimate: 255,
  ...over,
});

const base = {
  schema: 1, pipeline_version: null, attempt_id: '6b1f0a94', key_strength: 'medium',
  key_color: '0x00B140', sampled_key_color: '0x619F6E', sample_accepted: false,
  fallback_used: true, fallback_reason: 'sampled_colour_too_close_to_neutral',
  effective_similarity: 0.16, effective_blend: 0.0636,
  source_dimensions: [1080, 1920], processing_dimensions: [1080, 1920],
  source_fps: 29.97, output_fps: 29.97,
  startup_seconds: 2.4, elapsed_seconds: 320.18, active_seconds: 300.2,
  processed_video_seconds: 8.41, throughput_video_seconds_per_second: 0.028,
  recipe: { fingerprint: '2f778488d994' },
  termination: 'completed', coverage: coverage(),
};

const CASES = [
  {
    title: 'A — backdrop clear at the sampled edge, key colour sampled from the recording',
    clip: { key_status: 'done', key_diagnostics: { ...base, sample_accepted: true, fallback_used: false, sampled_key_color: '0x14BE50', key_color: '0x14BE50' } },
  },
  {
    title: 'B — standard green used because the sample was refused (clip 51773057’s case)',
    clip: { key_status: 'done', key_diagnostics: { ...base } },
  },
  {
    title: 'C — one backdrop point outside the clearing range',
    clip: { key_status: 'done', key_diagnostics: { ...base, coverage: coverage({ verdict: 'isolated_outlier', max_distance: 61.9, beyond_d0_count: 1, beyond_d0_percent: 1.67, affected_regions: 1, largest_affected_run: 1, coverage_margin: -4.2 }) } },
  },
  {
    title: 'D — part of the backdrop outside the clearing range',
    clip: { key_status: 'done', key_diagnostics: { ...base, coverage: coverage({ verdict: 'concentrated_regional_concern', mean_distance: 56.2, max_distance: 63.6, p95_distance: 63.1, beyond_d0_count: 3, beyond_d0_percent: 5, affected_regions: 1, largest_affected_run: 3, coverage_margin: -5.9 }) } },
  },
  {
    title: 'E — nothing measurable at the edge: not a pass, not a failure',
    clip: { key_status: 'done', key_diagnostics: { ...base, coverage: { verdict: 'insufficient_evidence', eligible_samples: 4, reason: 'under a quarter of the border was green' } } },
  },
  {
    title: 'F — foreground opacity risk (negative neutral margin)',
    clip: { key_status: 'done', key_diagnostics: { ...base, key_strength: 'high', effective_similarity: 0.24, coverage: coverage({ neutral_protection_margin: -4.19, neutral_alpha_estimate: 190.6 }) } },
  },
  {
    title: 'G — stopped on its projected pace, not on the four-hour limit (4481.mp4’s case)',
    clip: {
      key_status: 'failed',
      key_error: 'At this pace removing the green would take about 4 hours, too close to the four-hour limit, so it was stopped. Nothing was changed: the original is as it was.',
      key_diagnostics: {
        ...base, termination: 'projected_timeout', coverage: coverage({ verdict: 'insufficient_evidence', eligible_samples: 0 }),
        source_dimensions: [3840, 2160], processing_dimensions: [1920, 1080],
        elapsed_seconds: 394.056, active_seconds: 380.1, processed_video_seconds: 4.2,
        throughput_video_seconds_per_second: 0.011,
        pace: {
          projected_seconds: 13300, elapsed_seconds: 394.1, observed_video_seconds: 4.2,
          total_video_seconds: 184.26, projection_budget_seconds: 12960, absolute_limit_seconds: 14400,
          observation: 'cumulative ratio at the check, no trailing window',
        },
      },
    },
  },
  {
    title: 'H — a clip keyed before Phase A: the line is absent entirely (no green pass)',
    clip: { key_status: 'done' },
  },
];

function Preview() {
  return (
    <div className="erf" style={{ maxWidth: 420, padding: 16, background: 'var(--lala-parchment)', fontFamily: "'DM Mono', ui-monospace, monospace" }}>
      <h1 style={{ fontSize: 15, margin: '0 0 4px' }}>Footage card — processing quality line</h1>
      <p style={{ fontSize: 11, margin: '0 0 14px', opacity: 0.7 }}>
        Phase A preview. Real component, real stylesheet, synthetic clip rows. Shown at the
        card width it occupies inside Production → Files → Footage.
      </p>
      {CASES.map(({ title, clip }) => (
        <section key={title} style={{ marginBottom: 14 }}>
          <p style={{ fontSize: 11, fontWeight: 700, margin: '0 0 2px' }}>{title}</p>
          <div className="erf-clip" style={{ display: 'block', padding: 8 }}>
            <p style={{ margin: 0, fontSize: 12, fontWeight: 700 }}>Beat 3 · take 1 · lala-4481.mp4</p>
            {clip.key_error && <p className="erf-error">{clip.key_error}</p>}
            <ProcessingQuality clip={clip} />
            {clip.key_diagnostics == null && (
              <p style={{ margin: '6px 0 0', fontSize: 11, fontStyle: 'italic', opacity: 0.55 }}>
                (nothing rendered here — by design)
              </p>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

createRoot(document.getElementById('root')).render(<Preview />);
