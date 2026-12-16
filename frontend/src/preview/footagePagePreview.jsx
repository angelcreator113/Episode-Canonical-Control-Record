/* Development preview for Phase A, section 1 (Evoni, 2026-12-16): the real
   Assets → Files → Footage tab, rendered in its surrounding page, with
   SYNTHETIC clip rows. No private footage and no production record is used:
   every clip below is made up here, and the thumbnails are drawn shapes.

   One view per URL (?view=NN) so each can be captured on its own at full
   resolution. ?w= sets the page width. Not part of the app, not linked from
   anywhere, not imported by any shipped module. */
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import api from '../services/api';
import '../styles/design-tokens.css';
import '../index.css';

// ---------------------------------------------------------------- synthetic
const thumb = (hue) => `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="320"><rect width="180" height="320" fill="hsl(${hue},45%,86%)"/><circle cx="90" cy="110" r="42" fill="hsl(${hue},35%,72%)"/><rect x="48" y="160" width="84" height="130" rx="18" fill="hsl(${hue},35%,72%)"/></svg>`,
)}`;

const coverage = (over = {}) => ({
  verdict: 'coverage_ok',
  eligible_samples: 60, sampled_positions: 60,
  mean_distance: 72.4, median_distance: 73.1, max_distance: 79.2, p95_distance: 78.6,
  min_distance: 61.0,
  clearing_radius_d0: 57.705, full_keep_radius_d1: 80.636,
  beyond_d0_count: 0, beyond_d0_percent: 0, affected_regions: 0, largest_affected_run: 0,
  coverage_margin: 3.3, neutral_protection_margin: 9.4, neutral_alpha_estimate: 255,
  ...over,
});

const diag = (over = {}) => ({
  schema: 1, pipeline_version: null,
  attempt_id: 'm9x4k2-7f1a', started_at: '2026-12-16T09:14:02.000Z',
  key_strength: 'medium', key_color: '0x14BE50', sampled_key_color: '0x14BE50',
  sample_accepted: true, fallback_used: false, fallback_reason: null,
  effective_similarity: 0.16, effective_blend: 0.0636,
  source_dimensions: [1080, 1920], processing_dimensions: [1080, 1920],
  source_fps: 29.97, output_fps: 29.97,
  startup_seconds: 2.4, elapsed_seconds: 318.6, active_seconds: 316.2,
  processed_video_seconds: 22.5, total_video_seconds: 22.5,
  throughput_video_seconds_per_second: 0.071,
  recipe: { fingerprint: '2f778488d994' },
  termination: 'completed',
  coverage: coverage(),
  ...over,
});

let n = 0;
const clip = (over = {}) => {
  n += 1;
  return {
    id: `synthetic-${n}`,
    performer: 'lala',
    original_filename: 'IMG_4482.mp4',
    label: null,
    duration_seconds: 22.5,
    file_size_bytes: 148_000_000,
    width: 1080, height: 1920,
    url_raw: 'blob:synthetic-original',
    url_cutout: 'blob:synthetic-cutout',
    thumbnail_url: thumb(150),
    key_status: 'done', key_strength: 'medium', key_error: null,
    key_diagnostics: diag(),
    beat_number: 1, end_beat_number: 3,
    created_at: '2026-12-16T09:08:00.000Z',
    ...over,
  };
};

const LONG_NAME = 'Styling-Adventures-with-Lala_S02E07_green-screen-take-04_FINAL-v3_2026-12-16.mp4';

// ------------------------------------------------------------------- views
const OK = () => clip({ original_filename: 'IMG_4482.mp4' });

const WARN = () => clip({
  original_filename: 'IMG_4475.mp4', duration_seconds: 34.5, thumbnail_url: thumb(95),
  key_diagnostics: diag({
    key_color: '0x00B140', sampled_key_color: '0x619F6E', sample_accepted: false,
    fallback_used: true, fallback_reason: 'sampled_colour_too_close_to_neutral',
    coverage: coverage({
      verdict: 'broad_coverage_concern',
      mean_distance: 58.9, median_distance: 57.0, max_distance: 71.3, p95_distance: 69.9, min_distance: 41.2,
      beyond_d0_count: 19, beyond_d0_percent: 31.7, affected_regions: 2, largest_affected_run: 12,
      coverage_margin: -16.5, neutral_protection_margin: 2.9,
    }),
  }),
});

const THIN = () => clip({
  original_filename: 'IMG_4479.mp4', duration_seconds: 184.3, thumbnail_url: thumb(20),
  key_diagnostics: diag({
    coverage: coverage({
      verdict: 'insufficient_evidence', eligible_samples: 7,
      mean_distance: null, median_distance: null, max_distance: null, p95_distance: null, min_distance: null,
      beyond_d0_count: null, beyond_d0_percent: null, affected_regions: null, largest_affected_run: null,
      coverage_margin: null, neutral_protection_margin: null, neutral_alpha_estimate: null,
    }),
  }),
});

const FALLBACK = () => clip({
  original_filename: 'IMG_4481.mp4', thumbnail_url: thumb(300),
  key_diagnostics: diag({
    key_color: '0x00B140', sampled_key_color: null, sample_accepted: false,
    fallback_used: true, fallback_reason: 'not_enough_green_in_border',
    coverage: coverage({ verdict: 'insufficient_evidence', eligible_samples: 3, mean_distance: null, median_distance: null, max_distance: null, p95_distance: null, min_distance: null, beyond_d0_count: null, beyond_d0_percent: null, affected_regions: null, largest_affected_run: null, coverage_margin: null, neutral_protection_margin: null, neutral_alpha_estimate: null }),
  }),
});

const PROJECTED = () => clip({
  original_filename: 'IMG_4480.mp4', duration_seconds: 184.3, thumbnail_url: thumb(260),
  key_status: 'failed', url_cutout: null,
  key_error: 'Removing the green was going too slowly to finish in time, so it was stopped early. The recording itself is untouched. Try a shorter clip or a lower strength.',
  key_diagnostics: diag({
    termination: 'projected_timeout',
    processed_video_seconds: 61.4, total_video_seconds: 184.3,
    elapsed_seconds: 4821.0, active_seconds: 4818.2, throughput_video_seconds_per_second: 0.0127,
    pace: { projected_seconds: 14472, budget_seconds: 12960, limit_seconds: 14400, share: 0.9 },
    detail: 'stopped at 33.3% after 1 h 20 m',
  }),
});

const ACTUAL = () => clip({
  original_filename: 'IMG_4476.mp4', duration_seconds: 240.0, thumbnail_url: thumb(200),
  key_status: 'failed', url_cutout: null,
  key_error: 'Removing the green ran for the full four hours and was stopped. The recording itself is untouched.',
  key_diagnostics: diag({
    termination: 'timeout',
    processed_video_seconds: 151.2, total_video_seconds: 240.0,
    elapsed_seconds: 14400.0, active_seconds: 14396.6, throughput_video_seconds_per_second: 0.0105,
    detail: 'stopped at 63.0% after 4 h 0 m',
  }),
});

const FAILED = () => clip({
  original_filename: 'IMG_4477.mp4', thumbnail_url: thumb(10),
  key_status: 'failed', url_cutout: null,
  key_error: "Couldn't remove the green from this recording. The recording itself is untouched.",
  key_diagnostics: diag({
    termination: 'encoding_failure',
    processed_video_seconds: 0, elapsed_seconds: 11.2, active_seconds: 8.4,
    throughput_video_seconds_per_second: null,
    detail: 'Invalid data found when processing input',
    coverage: null,
  }),
});

const PLAIN = () => clip({ original_filename: 'IMG_4483.mp4', thumbnail_url: thumb(180), key_diagnostics: null });

const RUNNING = () => clip({
  original_filename: 'IMG_4484.mp4', thumbnail_url: thumb(120),
  key_status: 'processing', url_cutout: null,
  key_diagnostics: diag({ termination: 'completed' }),
});

const VIEWS = {
  '01': { title: '1 · Existing clip card, before Phase A', clips: () => [OK()], baseline: true },
  '02': { title: '2 · Updated clip card, diagnostics collapsed', clips: () => [OK()] },
  '03': { title: '3 · Updated clip card, diagnostics expanded', clips: () => [OK()], open: true },
  '04': { title: '4 · Successful processing with adequate evidence', clips: () => [OK()], open: true },
  '05': { title: '5 · Background coverage warning', clips: () => [WARN()], open: true },
  '06': { title: '6 · Insufficient sampling evidence', clips: () => [THIN()], open: true },
  '07': { title: '7 · Default key-colour fallback', clips: () => [FALLBACK()], open: true },
  '08': { title: '8 · Projected timeout', clips: () => [PROJECTED()], open: true },
  '09': { title: '9 · Actual timeout', clips: () => [ACTUAL()], open: true },
  '10': { title: '10 · Processing failure', clips: () => [FAILED()], open: true },
  '11': { title: '11 · Existing clip with no diagnostic record', clips: () => [PLAIN()] },
  '12': { title: '12 · Processing currently in progress', clips: () => [RUNNING()] },
  '13': { title: '13 · Several clip cards together', clips: () => [OK(), WARN(), THIN(), PROJECTED(), PLAIN(), RUNNING()] },
  '14': { title: '14 · Mobile layout (375 px)', clips: () => [OK(), WARN(), clip({ original_filename: LONG_NAME, thumbnail_url: thumb(60) })] },
  '15': { title: '15 · Desktop layout (1280 px)', clips: () => [OK(), WARN(), THIN(), FAILED()] },
};

// ------------------------------------------------------------------ harness
const params = new URLSearchParams(window.location.search);
const key = params.get('view') || '02';
const view = VIEWS[key] || VIEWS['02'];
const rows = view.clips();

// The tab reads the API through the shared axios instance. Nothing here
// reaches the network: every GET is answered locally.
const EPISODE = { id: 'synthetic-episode', episode_number: 7, title: 'The Closet That Talked Back' };
api.get = async (url) => {
  if (/\/plan$/.test(url)) {
    return { data: { data: [
      { beat_number: 1, title: 'Cold open' }, { beat_number: 2, title: 'The closet' },
      { beat_number: 3, title: 'First look' }, { beat_number: 4, title: 'Cliffhanger' },
    ] } };
  }
  if (/\/status$/.test(url)) return { data: { data: {} } };
  return { data: { data: rows } };
};
api.post = async () => ({ data: { data: null } });
api.patch = async () => ({ data: { data: null } });

function Page({ Tab }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!view.open) return undefined;
    const t = setTimeout(() => {
      document.querySelectorAll('.erf-quality details').forEach((d) => { d.open = true; });
    }, 400);
    return () => clearTimeout(t);
  }, []);
  return (
    <div style={{ minHeight: '100vh', background: 'var(--lala-parchment, #FAF7F0)' }}>
      <div style={{ padding: '10px 14px', background: '#2C2C2C', color: '#FAF7F0', font: '12px/1.4 DM Mono, monospace' }}>
        SYNTHETIC DEVELOPMENT PREVIEW — {view.title}
        {view.baseline ? ' — rendered from origin/main (pre-Phase A component)' : ''}
      </div>
      <div className="episode-detail" style={{ padding: '16px 14px 60px' }}>
        <h2 style={{ font: '600 1.1rem/1.3 Lora, serif', color: 'var(--text-primary, #2C2C2C)', margin: '0 0 2px' }}>
          Episode 7 · The Closet That Talked Back
        </h2>
        <p style={{ font: '0.8rem/1.4 DM Mono, monospace', color: 'var(--text-secondary, #6b6b6b)', margin: '0 0 14px' }}>
          Assets → Files → Footage · {count} clip{count === 1 ? '' : 's'}
        </p>
        <Tab episode={EPISODE} onCount={setCount} />
      </div>
    </div>
  );
}

const mod = view.baseline
  ? import('../components/Episodes/_BaselineRawFootageTab')
  : import('../components/Episodes/EpisodeRawFootageTab');
mod.then((m) => {
  createRoot(document.getElementById('root')).render(<Page Tab={m.default} />);
});
