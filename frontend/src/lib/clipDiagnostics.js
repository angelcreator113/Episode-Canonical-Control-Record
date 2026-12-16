/**
 * Reading a clip's processing diagnostics for the footage tab (Phase A;
 * Evoni, 2026-12-16). Pure: takes the clip row the API already sends and
 * answers what the card should say. No fetching, no state.
 *
 * Three rules this file exists to keep:
 *
 * 1. NO GREEN PASS FOR WHAT WAS NOT MEASURED. A clip keyed before Phase A
 *    has no diagnostics at all, and a run can end without measuring
 *    coverage. Neither is a pass: summary() returns null for the first
 *    (the card shows nothing) and tone 'unknown' for the second.
 * 2. NO CLAIM OF A PERFECT CUT-OUT. Every reading comes from a 16x16 border
 *    ring of ONE frame. It cannot see the frame interior, anything later in
 *    the recording, or residue smaller than one averaging cell, so the
 *    wording says "at the sampled edge" and never that the background was
 *    removed cleanly.
 * 3. A PROJECTED TIMEOUT IS NOT AN ACTUAL TIMEOUT, and nothing here says a
 *    recording was lost: a failed run never touches the original.
 */

// Verdict -> what the card says. tone drives colour only; the words carry
// the meaning. 'unknown' is deliberately not a pass and not a failure.
const COVERAGE = {
  coverage_ok: { tone: 'ok', text: 'Background coverage good at the sampled edge' },
  isolated_outlier: { tone: 'info', text: 'One backdrop point outside the clearing range' },
  multiple_elevated_samples: { tone: 'warn', text: 'Uneven backdrop lighting' },
  concentrated_regional_concern: { tone: 'warn', text: 'Part of the backdrop outside the clearing range' },
  broad_coverage_concern: { tone: 'warn', text: 'Backdrop may not key cleanly' },
  unreliable_sampling: { tone: 'warn', text: 'Backdrop sample unreliable — something else was in the sampled edge' },
  insufficient_evidence: { tone: 'unknown', text: 'Background coverage not measured' },
};

const TERMINATION = {
  completed: { tone: 'ok', text: 'The green was removed.' },
  actual_timeout: { tone: 'warn', text: 'Ran for the full four hours and was stopped.' },
  projected_timeout: { tone: 'warn', text: 'Was going too slowly to finish in time, so it was stopped early — the four hours had not elapsed.' },
  stalled: { tone: 'warn', text: 'Stopped reporting progress, so it was stopped.' },
  resource_exhaustion: { tone: 'warn', text: 'The server ran out of room.' },
  source_access_failure: { tone: 'warn', text: 'The original could not be read from storage.' },
  encoding_failure: { tone: 'warn', text: 'The video tool failed.' },
  upload_failure: { tone: 'warn', text: 'The cut-out was made but could not be saved.' },
  incomplete_output: { tone: 'warn', text: 'The cut-out came out incomplete, so it was not kept.' },
  cancelled: { tone: 'info', text: 'Stopped by request.' },
  unknown_failure: { tone: 'warn', text: 'Removing the green failed.' },
};

const FALLBACK_REASON = {
  not_enough_green_in_border: 'the sampled edge was not green enough to measure',
  sampled_colour_too_close_to_neutral: 'the sampled colour was too close to neutral and would have erased the performer',
};

const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);

/** A duration in words: "3 min 14 s", "12 s". */
export function processingDuration(seconds) {
  const s = num(seconds);
  if (s == null || s < 0) return null;
  if (s < 90) return `${Math.round(s)} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${Math.round(s - m * 60)} s`;
  const h = Math.floor(m / 60);
  return `${h} h ${m - h * 60} min`;
}

/** How the key colour was chosen, in words; null when it was not recorded. */
export function keyColourMethod(d) {
  if (!d || d.sample_accepted == null) return null;
  if (d.sample_accepted) return { tone: 'ok', text: 'Key colour sampled from this recording' };
  const why = FALLBACK_REASON[d.fallback_reason] || 'the sample was refused';
  return { tone: 'info', text: `Standard green used — ${why}` };
}

/**
 * Whether a neutral foreground pixel keeps full opacity at the settings used.
 * Negative margin means it does not, which is the case worth flagging.
 */
export function foregroundProtection(d) {
  const m = num(d?.coverage?.neutral_protection_margin);
  if (m == null) return null;
  if (m < 0) return { tone: 'warn', text: 'Foreground opacity risk — neutral tones may go partly transparent' };
  return { tone: 'ok', text: 'Neutral foreground tones protected' };
}


/**
 * C, in the four-way split: what the inspection of the FINISHED CUT-OUT
 * found. A is the backdrop estimate from one frame of the source (coverage
 * above), B is how the run went, C is this, and D - someone looking at it -
 * is not in the system at all and is never implied by any of them.
 *
 * Two rules this function exists to keep:
 *
 *  - A check that did not run is not a pass. Disabled reads neutrally and
 *    plainly, with no colour and no warning, because a switch being off is
 *    not a problem with the clip and a warning on every card would be noise.
 *  - A passing check is not visual acceptance. It means a few sampled frames
 *    each had some pixels fully kept and some fully see-through, measured
 *    small. It says nothing about hair, edges, shadows or spill, and the
 *    wording never suggests it does.
 */
export function cutoutInspection(d) {
  const a = d?.alpha;
  if (!a || typeof a !== 'object' || Array.isArray(a)) return null;
  if (a.state === 'disabled') {
    return { tone: 'unknown', text: 'Finished cut-out inspection was not run', quiet: true };
  }
  if (a.state === 'not_reached') return null;       // there was no cut-out to look at
  if (a.state === 'error') {
    return { tone: 'unknown', text: 'The finished cut-out could not be inspected' };
  }
  if (a.state !== 'attempted') return null;
  switch (a.verdict) {
    case 'valid':
      return { tone: 'ok', text: 'Finished cut-out inspected: parts kept, parts see-through' };
    case 'review':
      return { tone: 'info', text: 'Very little was kept — Lala may not be in the sampled frames' };
    case 'invalid':
      return { tone: 'warn', text: 'The finished cut-out does not look keyed' };
    case 'unknown':
    default:
      return { tone: 'unknown', text: 'The finished cut-out could not be inspected' };
  }
}

/** The inspection's own numbers, for the expandable. Never a judgement. */
export function alphaRows(d) {
  const a = d?.alpha;
  if (!a || typeof a !== 'object' || Array.isArray(a) || a.state !== 'attempted') return [];
  const rows = [];
  const pct = (v) => (num(v) == null ? null : `${(Number(v) * 100).toFixed(2)}%`);
  const sampled = num(a.frames_sampled);
  const requested = num(a.frames_requested);
  const passing = num(a.frames_passing);
  if (sampled != null) {
    rows.push({
      label: 'Frames checked',
      value: `${sampled}${requested != null ? ` of ${requested}` : ''}${passing != null ? `, ${passing} usable` : ''}`,
    });
  }
  if (pct(a.max_solid_share)) rows.push({ label: 'Most kept in a frame', value: pct(a.max_solid_share) });
  if (pct(a.max_clear_share)) rows.push({ label: 'Most see-through', value: pct(a.max_clear_share) });
  if (Array.isArray(a.frames) && a.frames.length) {
    rows.push({
      label: 'Kept per frame',
      value: a.frames.map((f) => pct(f.solid)).filter(Boolean).join('  '),
    });
    rows.push({
      label: 'See-through per frame',
      value: a.frames.map((f) => pct(f.clear)).filter(Boolean).join('  '),
    });
  }
  const t = a.thresholds;
  if (t) {
    const bits = [pct(t.min_clear_share), pct(t.min_solid_share), pct(t.min_passing_frames)].filter(Boolean);
    if (bits.length === 3) {
      rows.push({ label: 'Judged against', value: `${bits[0]} see-through, ${bits[1]} kept, ${bits[2]} of frames` });
    }
  }
  if (Array.isArray(a.sample_geometry) && a.sample_geometry.length === 2) {
    rows.push({ label: 'Sampled at', value: `${a.sample_geometry[0]}x${a.sample_geometry[1]}` });
  }
  if (a.verdict) rows.push({ label: 'Verdict', value: a.verdict });
  if (a.reason) rows.push({ label: 'Why', value: String(a.reason) });
  return rows;
}

/**
 * The compact summary for a clip card, or null when there is nothing
 * recorded to show. Never invents a pass.
 */
export function processingSummary(clip) {
  const d = clip?.key_diagnostics;
  // Array.isArray as well as typeof: an array passes `typeof === 'object'`,
  // and an array in this field would otherwise read as a record with nothing
  // measured, which this file renders as a quiet pass. shapeRow drops arrays
  // on the way out of the API too; this is the second lock on the same door.
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  // A record this build does not know how to read. A later pipeline may give
  // a field a different meaning, so reading it with these rules could put a
  // confident sentence on a card that the numbers do not support. The card
  // then shows what it showed before Phase A: nothing. Additions that keep
  // every existing field's meaning stay on schema 1 and are read normally.
  if (Number(d.schema) !== 1) return null;

  const coverage = COVERAGE[d.coverage?.verdict] || null;
  const termination = TERMINATION[d.termination] || null;
  const method = keyColourMethod(d);
  const foreground = foregroundProtection(d);
  const inspection = cutoutInspection(d);
  const duration = processingDuration(d.elapsed_seconds);

  // Order matters: within one tone the first of these is the one a person
  // most needs, so it becomes the headline.
  const readings = [coverage, foreground, method, inspection].filter(Boolean);
  const RANK = { warn: 3, unknown: 2, info: 1, ok: 0 };
  // `quiet` readings (a check that was simply switched off) report a fact,
  // not a concern: they stay out of the tone and out of the review prompt.
  const worst = readings.filter((n) => !n.quiet)
    .reduce((a, n) => (RANK[n.tone] > RANK[a] ? n.tone : a), 'ok');

  // Review is recommended when something was flagged, when the backdrop
  // could not be measured at all, or when the standard green was used
  // without the backdrop clearing comfortably. Never because a clip simply
  // has no diagnostics - that case returns null above.
  const reviewRecommended = worst === 'warn' || worst === 'unknown'
    || (d.fallback_used === true && d.coverage?.verdict !== 'coverage_ok');

  // A failure speaks first. Otherwise the most serious reading is the
  // headline and drops out of the list below it, so the card never says the
  // same sentence twice, and a warning tone is never paired with a reassuring
  // headline (a clear backdrop with a foreground opacity risk reads as the
  // risk, not as the backdrop).
  const failed = Boolean(termination) && d.termination !== 'completed';
  // Only something that needs attention displaces the coverage reading. A
  // refused sample is the guard working as designed, so it stays a note
  // rather than becoming the headline on every clip that falls back.
  const leadable = readings.filter((n) => !n.quiet);
  const lead = failed ? null
    : (leadable.find((n) => n.tone === 'warn' || n.tone === 'unknown') || coverage || leadable[0]);
  const headline = failed
    ? termination.text
    : (lead ? lead.text : 'Processing recorded');
  const notes = readings.filter((n) => n !== lead);

  // WHICH RUN THIS DESCRIBES. The column holds one record, replaced by each
  // attempt, and it is written at the END of a run - so while a new run is
  // queued or working, what is stored still describes the PREVIOUS one. And
  // a failed re-key leaves the earlier cut-out in place, so the saved cut-out
  // can be the work of a run these measurements are not about. Neither may be
  // presented as the current state of the clip.
  const running = clip?.key_status === 'queued' || clip?.key_status === 'processing';
  const savedCutout = Boolean(clip?.url_cutout);
  const describesSavedCutout = running ? false
    : (failed ? (savedCutout ? false : null) : savedCutout);
  const context = running
    ? 'Removing the green now — this is the previous run.'
    : (failed && savedCutout
      ? 'The saved cut-out is from an earlier run. These measurements are from the attempt that failed.'
      : null);

  return {
    // A run in flight never shows a finished tone: nothing here describes it.
    tone: running ? 'unknown' : (failed ? termination.tone : worst),
    headline,
    context,
    running,
    describesSavedCutout,
    notes: notes.map((n) => ({ tone: n.tone, text: n.text })),
    duration,
    reviewRecommended,
    termination,
    diagnostics: d,
  };
}

/**
 * The expandable technical rows. Label/value pairs only - raw measurements
 * belong behind the toggle, not in the editing view. Anything not recorded
 * is left out rather than shown as a zero.
 */
export function technicalRows(d) {
  if (!d || typeof d !== 'object') return [];
  const c = d.coverage || {};
  const rows = [
    ['Key colour used', d.key_color],
    ['Sampled colour', d.sampled_key_color],
    ['Sample accepted', d.sample_accepted == null ? null : (d.sample_accepted ? 'yes' : 'no')],
    ['Similarity / blend', num(d.effective_similarity) != null && num(d.effective_blend) != null ? `${d.effective_similarity} / ${d.effective_blend}` : null],
    ['Source size', Array.isArray(d.source_dimensions) ? d.source_dimensions.join('×') : null],
    ['Keyed at', Array.isArray(d.processing_dimensions) ? d.processing_dimensions.join('×') : null],
    ['Frame rate in / out', num(d.source_fps) != null ? `${d.source_fps} / ${d.output_fps ?? '—'}` : null],
    ['Startup', processingDuration(d.startup_seconds)],
    ['Active encoding', processingDuration(d.active_seconds)],
    ['Total elapsed', processingDuration(d.elapsed_seconds)],
    ['Video seconds per second', num(d.throughput_video_seconds_per_second)],
    ['Backdrop points measured', num(c.eligible_samples)],
    ['Distance mean / median', num(c.mean_distance) != null ? `${c.mean_distance} / ${c.median_distance}` : null],
    ['Distance max / p95', num(c.max_distance) != null ? `${c.max_distance} / ${c.p95_distance}` : null],
    ['Clearing radius', num(c.clearing_radius_d0)],
    ['Beyond clearing radius', num(c.beyond_d0_count) != null ? `${c.beyond_d0_count} (${c.beyond_d0_percent}%)` : null],
    ['Affected border regions', num(c.affected_regions)],
    ['Coverage margin', num(c.coverage_margin)],
    ['Neutral protection margin', num(c.neutral_protection_margin)],
    ['Recipe fingerprint', d.recipe?.fingerprint],
    ['Build', d.pipeline_version],
    ['Attempt', d.attempt_id],
    ['Earlier attempts kept', Array.isArray(d.prior_attempts) ? d.prior_attempts.length : null],
  ];
  return rows
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([label, value]) => ({ label, value: String(value) }));
}

/**
 * The three things the expandable must not let a reader merge (Evoni,
 * 2026-12-16): what the RECORDING looked like where it was sampled, what the
 * RUN did, and what the FINISHED CUT-OUT measured. One source of truth: the
 * rows come from technicalRows and alphaRows; this only says where each goes.
 *
 * The fourth thing - someone looking at the cut-out - is deliberately not a
 * group here. It is not a measurement and the card must never imply it.
 */
const RECORDING_ROWS = new Set([
  'Source size', 'Frame rate in / out', 'Sampled colour', 'Sample accepted',
  'Backdrop points measured', 'Distance mean / median', 'Distance max / p95',
  'Clearing radius', 'Beyond clearing radius', 'Affected border regions',
  'Coverage margin', 'Neutral protection margin',
]);

export function groupedRows(d) {
  const all = technicalRows(d);
  const recording = all.filter((r) => RECORDING_ROWS.has(r.label));
  const run = all.filter((r) => !RECORDING_ROWS.has(r.label));
  const cutout = alphaRows(d);
  const a = d?.alpha;
  // A group with no rows still has something to say when the check did not
  // run: silence would read as "nothing to report", which is not the same.
  const cutoutNote = (!a || a.state === 'not_reached') ? null
    : (a.state === 'disabled' ? 'The finished cut-out check is switched off, so nothing was measured.'
      : (a.state === 'error' ? 'The check could not run on this attempt.' : null));
  return [
    { key: 'recording', title: 'The recording, where it was sampled', rows: recording,
      note: 'A 16x16 ring on ONE frame of the original, before any green was removed.' },
    { key: 'run', title: 'The run', rows: run, note: null },
    { key: 'cutout', title: 'The finished cut-out', rows: cutout, note: cutoutNote },
  ].filter((g) => g.rows.length > 0 || g.note);
}

/** The pace rows for a run the guard stopped; empty otherwise. */
export function paceRows(d) {
  const p = d?.pace;
  if (!p || typeof p !== 'object') return [];
  return [
    ['Ran for', processingDuration(p.elapsed_seconds)],
    ['Video covered', num(p.observed_video_seconds) != null ? `${p.observed_video_seconds} s of ${p.total_video_seconds ?? '—'} s` : null],
    ['Projected total', processingDuration(p.projected_seconds)],
    ['Pace budget', processingDuration(p.projection_budget_seconds)],
    ['Absolute limit', processingDuration(p.absolute_limit_seconds)],
    ['Observation', p.observation],
  ].filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([label, value]) => ({ label, value: String(value) }));
}

export const COVERAGE_WORDING = COVERAGE;
export const TERMINATION_WORDING = TERMINATION;
